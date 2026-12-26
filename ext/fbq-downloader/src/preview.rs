//! Local playable fallback for media that Android's native HTTP/extractor stack rejects.
//!
//! Some encoders (e.g. Twitter's MP4 muxer) write non-zero `ctts` flags, which Android's
//! `SampleTable` rejects with `ERROR_MALFORMED` (0 tracks -> MediaPlayer `error(1, -2147483648)`).
//! Streaming into the app cache and zeroing only those flag bytes in the local copy keeps the
//! remote file untouched and avoids loading whole videos into the JS heap (`fs/promises` caps).

use std::{
    collections::hash_map::DefaultHasher,
    fs::{self, File, OpenOptions},
    hash::{Hash, Hasher},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    task::{Poll, Waker},
    thread,
    time::Duration,
};

#[derive(Debug, Clone)]
pub struct PreviewMediaRequest {
    pub url: String,
    pub auth_token: Option<String>,
    pub cache_key: String,
    pub file_name: String,
}

#[derive(Debug, Clone)]
pub struct PreviewMediaOutcome {
    pub ok: bool,
    pub file_url: Option<String>,
    pub patched_ctts: u32,
    pub message: Option<String>,
}

fn failure(message: String) -> PreviewMediaOutcome {
    PreviewMediaOutcome {
        ok: false,
        file_url: None,
        patched_ctts: 0,
        message: Some(message),
    }
}

pub fn prepare_playable_media_sync(
    base_dir: Option<PathBuf>,
    req: PreviewMediaRequest,
) -> PreviewMediaOutcome {
    let cache_root = base_dir
        .unwrap_or_else(|| std::env::temp_dir().join("filebrowser-quantum-preview"))
        .join("preview-media");
    if let Err(err) = fs::create_dir_all(&cache_root) {
        return failure(format!("创建预览缓存目录失败：{err}"));
    }

    let mut hasher = DefaultHasher::new();
    req.cache_key.hash(&mut hasher);
    let ext: String = req
        .file_name
        .rsplit('.')
        .next()
        .unwrap_or("mp4")
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(8)
        .collect();
    let ext = if ext.is_empty() { "mp4".to_owned() } else { ext };
    let stem = format!("{:016x}", hasher.finish());
    let final_path = cache_root.join(format!("{stem}.{ext}"));
    let part_path = cache_root.join(format!("{stem}.part"));

    let cached_ready = fs::metadata(&final_path)
        .map(|m| m.is_file() && m.len() > 0)
        .unwrap_or(false);
    if !cached_ready {
        let _ = fs::remove_file(&part_path);
        if let Err(msg) = download_to_file(&req, &part_path) {
            let _ = fs::remove_file(&part_path);
            return failure(msg);
        }
    }

    let target = if cached_ready {
        &final_path
    } else {
        &part_path
    };
    let patched = match normalize_ctts_flags(target) {
        Ok(count) => count,
        Err(err) => {
            if !cached_ready {
                let _ = fs::remove_file(&part_path);
            }
            return failure(format!("处理视频封装失败：{err}"));
        }
    };

    if !cached_ready {
        let _ = fs::remove_file(&final_path);
        if let Err(err) = fs::rename(&part_path, &final_path) {
            let _ = fs::remove_file(&part_path);
            return failure(format!("保存预览缓存失败：{err}"));
        }
    }

    PreviewMediaOutcome {
        ok: true,
        file_url: Some(to_file_url(&final_path)),
        patched_ctts: patched,
        message: None,
    }
}

fn download_to_file(req: &PreviewMediaRequest, path: &Path) -> Result<(), String> {
    let config = ureq::config::Config::builder()
        .http_status_as_error(false)
        .timeout_connect(Some(Duration::from_secs(20)))
        .timeout_recv_response(Some(Duration::from_secs(60)))
        .build();
    let agent = ureq::Agent::new_with_config(config);
    let mut builder = agent.get(&req.url);
    if let Some(tok) = req.auth_token.as_deref().filter(|t| !t.trim().is_empty()) {
        builder = builder.header("Authorization", &format!("Bearer {tok}"));
    }

    let mut resp = builder
        .call()
        .map_err(|e| format!("网络请求失败：{e}"))?;
    let status = resp.status().as_u16();
    if !(200..300).contains(&status) {
        return Err(format!("下载失败 (HTTP {status})"));
    }

    let mut out = File::create(path).map_err(|e| format!("创建缓存文件失败：{e}"))?;
    let mut reader = resp.body_mut().as_reader();
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = reader
            .read(&mut buf)
            .map_err(|e| format!("下载视频流中断：{e}"))?;
        if n == 0 {
            break;
        }
        out.write_all(&buf[..n])
            .map_err(|e| format!("写入缓存失败：{e}"))?;
    }
    out.flush().map_err(|e| format!("写入缓存失败：{e}"))?;
    Ok(())
}

fn read_exact_at(file: &mut File, offset: u64, buf: &mut [u8]) -> io::Result<()> {
    file.seek(SeekFrom::Start(offset))?;
    file.read_exact(buf)
}

/// Walks MP4 container boxes on disk and zeros the 3 `ctts` flags bytes in place when non-zero.
/// Only descends into the known container path (`moov` -> `trak` -> `mdia` -> `minf` -> `stbl`)
/// so box-like bytes inside sample data or freeform metadata are never touched.
fn normalize_ctts_flags(path: &Path) -> io::Result<u32> {
    let mut file = OpenOptions::new().read(true).write(true).open(path)?;
    let len = file.metadata()?.len();
    let mut patched = 0u32;
    walk_boxes(&mut file, 0, len, 0, false, &mut patched)?;
    file.sync_data()?;
    Ok(patched)
}

fn walk_boxes(
    file: &mut File,
    mut offset: u64,
    end: u64,
    depth: u32,
    in_moov: bool,
    patched: &mut u32,
) -> io::Result<()> {
    if depth > 10 {
        return Ok(());
    }
    while offset + 8 <= end {
        let mut hdr = [0u8; 8];
        if read_exact_at(file, offset, &mut hdr).is_err() {
            break;
        }
        let size32 = u32::from_be_bytes([hdr[0], hdr[1], hdr[2], hdr[3]]);
        let kind = [hdr[4], hdr[5], hdr[6], hdr[7]];
        let header_len: u64 = if size32 == 1 { 16 } else { 8 };
        let size: u64 = if size32 == 1 {
            let mut wide = [0u8; 8];
            if read_exact_at(file, offset + 8, &mut wide).is_err() {
                break;
            }
            u64::from_be_bytes(wide)
        } else if size32 == 0 {
            end - offset
        } else {
            u64::from(size32)
        };
        if size < header_len || offset + size > end {
            break;
        }
        let stop = offset + size;

        if kind == *b"moov" {
            walk_boxes(file, offset + header_len, stop, depth + 1, true, patched)?;
        } else if in_moov
            && (kind == *b"trak" || kind == *b"mdia" || kind == *b"minf" || kind == *b"stbl")
        {
            walk_boxes(file, offset + header_len, stop, depth + 1, true, patched)?;
        } else if in_moov && kind == *b"ctts" && size >= header_len + 4 {
            let flags_pos = offset + header_len + 1;
            let mut flags = [0u8; 3];
            if read_exact_at(file, flags_pos, &mut flags).is_ok() && flags != [0, 0, 0] {
                file.seek(SeekFrom::Start(flags_pos))?;
                file.write_all(&[0, 0, 0])?;
                *patched += 1;
            }
        }

        offset = stop;
    }
    Ok(())
}

pub(crate) fn to_file_url(path: &Path) -> String {
    let raw = path.to_string_lossy().replace('\\', "/");
    let mut encoded = String::with_capacity(raw.len() + 8);
    for byte in raw.as_bytes() {
        let b = *byte;
        if b.is_ascii_alphanumeric() || matches!(b, b'/' | b':' | b'.' | b'_' | b'-') {
            encoded.push(b as char);
        } else {
            encoded.push_str(&format!("%{b:02X}"));
        }
    }
    if encoded.starts_with('/') {
        format!("file://{encoded}")
    } else {
        format!("file:///{encoded}")
    }
}

pub fn prepare_playable_media_async(
    base_dir: Option<PathBuf>,
    req: PreviewMediaRequest,
) -> impl std::future::Future<Output = PreviewMediaOutcome> {
    let slot: Arc<Mutex<(Option<PreviewMediaOutcome>, Option<Waker>)>> =
        Arc::new(Mutex::new((None, None)));
    let slot_bg = Arc::clone(&slot);

    thread::spawn(move || {
        let outcome = prepare_playable_media_sync(base_dir, req);
        let mut guard = slot_bg.lock().unwrap();
        guard.0 = Some(outcome);
        if let Some(waker) = guard.1.take() {
            waker.wake();
        }
    });

    std::future::poll_fn(move |cx| {
        let mut guard = slot.lock().unwrap();
        if let Some(outcome) = guard.0.take() {
            Poll::Ready(outcome)
        } else {
            guard.1 = Some(cx.waker().clone());
            Poll::Pending
        }
    })
}
