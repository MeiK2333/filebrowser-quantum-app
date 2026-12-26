//! Server-generated image/video thumbnails cached on local disk and loaded by `<Image>`.
//!
//! Fetches `/api/resources/preview` with `Authorization: Bearer` (never `?auth=` in the URL)
//! because NSH `<Image>` cannot attach custom HTTP headers. Only successful 2xx responses
//! whose `Content-Type` is `image/*` are persisted, so error payloads never poison the cache.

use std::{
    collections::hash_map::DefaultHasher,
    fs,
    hash::{Hash, Hasher},
    io::Read,
    path::{Path, PathBuf},
    sync::{
        Arc, Condvar, Mutex, OnceLock,
        atomic::{AtomicU64, Ordering},
    },
    task::{Poll, Waker},
    thread,
    time::Duration,
};

use crate::preview::to_file_url;

/// Keeps concurrent preview generations gentle on server FFmpeg worker slots.
const MAX_CONCURRENT_THUMBNAILS: usize = 3;
/// Upper bound for one thumbnail body so an unexpected large payload cannot exhaust memory.
const MAX_THUMBNAIL_BYTES: u64 = 16 * 1024 * 1024;
const MIN_THUMBNAIL_BYTES: usize = 16;
const CACHE_EXTS: [&str; 7] = ["jpg", "png", "webp", "gif", "bmp", "avif", "svg"];

#[derive(Debug, Clone)]
pub struct ThumbnailRequest {
    pub url: String,
    pub auth_token: Option<String>,
    pub cache_key: String,
}

#[derive(Debug, Clone)]
pub struct ThumbnailOutcome {
    pub ok: bool,
    pub file_url: Option<String>,
    pub from_cache: bool,
    pub message: Option<String>,
}

fn failure(message: String) -> ThumbnailOutcome {
    ThumbnailOutcome {
        ok: false,
        file_url: None,
        from_cache: false,
        message: Some(message),
    }
}

struct FetchThrottle {
    active: Mutex<usize>,
    available: Condvar,
}

fn fetch_throttle() -> &'static FetchThrottle {
    static THROTTLE: OnceLock<FetchThrottle> = OnceLock::new();
    THROTTLE.get_or_init(|| FetchThrottle {
        active: Mutex::new(0),
        available: Condvar::new(),
    })
}

struct Permit;

impl Drop for Permit {
    fn drop(&mut self) {
        let throttle = fetch_throttle();
        let mut active = throttle.active.lock().unwrap();
        *active = active.saturating_sub(1);
        throttle.available.notify_one();
    }
}

fn acquire_permit() -> Permit {
    let throttle = fetch_throttle();
    let mut active = throttle.active.lock().unwrap();
    while *active >= MAX_CONCURRENT_THUMBNAILS {
        active = throttle.available.wait(active).unwrap();
    }
    *active += 1;
    Permit
}

fn cache_stem(cache_key: &str) -> String {
    let mut hasher = DefaultHasher::new();
    cache_key.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

fn find_cached_file(cache_root: &Path, stem: &str) -> Option<PathBuf> {
    for ext in CACHE_EXTS {
        let candidate = cache_root.join(format!("{stem}.{ext}"));
        if fs::metadata(&candidate)
            .map(|m| m.is_file() && m.len() > 0)
            .unwrap_or(false)
        {
            return Some(candidate);
        }
    }
    None
}

fn ready_outcome(path: &Path, from_cache: bool) -> ThumbnailOutcome {
    ThumbnailOutcome {
        ok: true,
        file_url: Some(to_file_url(path)),
        from_cache,
        message: None,
    }
}

/// Maps an HTTP `Content-Type` to a file extension, rejecting anything that is not `image/*`.
fn image_extension(content_type: &str) -> Option<&'static str> {
    let mime = content_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    if !mime.starts_with("image/") {
        return None;
    }
    Some(match mime.as_str() {
        "image/png" => "png",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "image/bmp" | "image/x-bmp" => "bmp",
        "image/avif" => "avif",
        "image/svg+xml" => "svg",
        // JPEG and uncommon image subtypes are content-sniffed by platform image loaders.
        _ => "jpg",
    })
}

pub fn fetch_thumbnail_sync(
    base_dir: Option<PathBuf>,
    req: ThumbnailRequest,
) -> ThumbnailOutcome {
    let cache_root = base_dir
        .unwrap_or_else(|| std::env::temp_dir().join("filebrowser-quantum-preview"))
        .join("preview-thumbs");
    if let Err(err) = fs::create_dir_all(&cache_root) {
        return failure(format!("创建缩略图缓存目录失败：{err}"));
    }

    let stem = cache_stem(&req.cache_key);
    if let Some(path) = find_cached_file(&cache_root, &stem) {
        return ready_outcome(&path, true);
    }

    let _permit = acquire_permit();
    // Another caller may have finished this key while we waited for a fetch slot.
    if let Some(path) = find_cached_file(&cache_root, &stem) {
        return ready_outcome(&path, true);
    }

    let config = ureq::config::Config::builder()
        .http_status_as_error(false)
        .timeout_connect(Some(Duration::from_secs(10)))
        .timeout_recv_response(Some(Duration::from_secs(25)))
        .build();
    let agent = ureq::Agent::new_with_config(config);
    let mut builder = agent.get(&req.url);
    if let Some(tok) = req.auth_token.as_deref().filter(|t| !t.trim().is_empty()) {
        builder = builder.header("Authorization", &format!("Bearer {tok}"));
    }

    let mut resp = match builder.call() {
        Ok(r) => r,
        Err(err) => return failure(format!("缩略图网络请求失败：{err}")),
    };
    let status = resp.status().as_u16();
    if !(200..300).contains(&status) {
        return failure(format!("缩略图不可用 (HTTP {status})"));
    }

    let content_type = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let Some(ext) = image_extension(content_type) else {
        return failure(format!("缩略图响应不是图片 ({content_type})"));
    };

    let bytes = {
        let mut reader = resp.body_mut().as_reader().take(MAX_THUMBNAIL_BYTES + 1);
        let mut buf = Vec::new();
        if let Err(err) = reader.read_to_end(&mut buf) {
            return failure(format!("读取缩略图数据失败：{err}"));
        }
        if buf.len() as u64 > MAX_THUMBNAIL_BYTES {
            return failure("缩略图数据过大".to_owned());
        }
        buf
    };
    if bytes.len() < MIN_THUMBNAIL_BYTES {
        return failure("缩略图内容为空或不完整".to_owned());
    }

    static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let final_path = cache_root.join(format!("{stem}.{ext}"));
    let part_path = cache_root.join(format!("{stem}.{}.{}.part", std::process::id(), seq));

    if let Err(err) = fs::write(&part_path, &bytes) {
        let _ = fs::remove_file(&part_path);
        return failure(format!("写入缩略图缓存失败：{err}"));
    }
    if let Err(err) = fs::rename(&part_path, &final_path) {
        if final_path.is_file() {
            let _ = fs::remove_file(&part_path);
            return ready_outcome(&final_path, true);
        }
        let _ = fs::remove_file(&part_path);
        return failure(format!("保存缩略图缓存失败：{err}"));
    }

    for stale_ext in CACHE_EXTS {
        if stale_ext != ext {
            let _ = fs::remove_file(cache_root.join(format!("{stem}.{stale_ext}")));
        }
    }

    ready_outcome(&final_path, false)
}

pub fn fetch_thumbnail_async(
    base_dir: Option<PathBuf>,
    req: ThumbnailRequest,
) -> impl std::future::Future<Output = ThumbnailOutcome> {
    let slot: Arc<Mutex<(Option<ThumbnailOutcome>, Option<Waker>)>> =
        Arc::new(Mutex::new((None, None)));
    let slot_bg = Arc::clone(&slot);

    thread::spawn(move || {
        let outcome = fetch_thumbnail_sync(base_dir, req);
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::net::{TcpListener, TcpStream};
    use std::sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        mpsc,
    };

    struct TestServer {
        base_url: String,
        stop: Arc<AtomicBool>,
        handle: Option<thread::JoinHandle<()>>,
    }

    impl Drop for TestServer {
        fn drop(&mut self) {
            self.stop.store(true, Ordering::SeqCst);
            if let Some(h) = self.handle.take() {
                let _ = h.join();
            }
        }
    }

    fn read_request_head(stream: &mut TcpStream) -> String {
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut reader = BufReader::new(stream.try_clone().unwrap());
        let mut head = String::new();
        loop {
            let mut line = String::new();
            if reader.read_line(&mut line).unwrap_or(0) == 0 {
                break;
            }
            head.push_str(&line);
            if line == "\r\n" || line == "\n" {
                break;
            }
        }
        head
    }

    fn write_response(stream: &mut TcpStream, status_line: &str, content_type: &str, body: &[u8]) {
        let header = format!(
            "HTTP/1.1 {status_line}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        );
        let _ = stream.write_all(header.as_bytes());
        let _ = stream.write_all(body);
        let _ = stream.flush();
    }

    fn request_path(head: &str) -> &str {
        head.lines()
            .next()
            .and_then(|l| l.split_whitespace().nth(1))
            .unwrap_or("/")
    }

    fn jpeg_payload() -> Vec<u8> {
        let mut v = vec![0xFF, 0xD8, 0xFF, 0xE0];
        v.extend_from_slice(b"-fake-jpeg-thumbnail-bytes-for-cache-tests");
        v
    }

    fn png_payload() -> Vec<u8> {
        let mut v = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
        v.extend_from_slice(b"-fake-png-cover-bytes-for-cache-tests");
        v
    }

    fn spawn_server<F>(handler: F) -> TestServer
    where
        F: Fn(&str) -> (&'static str, &'static str, Vec<u8>) + Send + Sync + 'static,
    {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let addr = listener.local_addr().unwrap();
        let stop = Arc::new(AtomicBool::new(false));
        let stop_bg = Arc::clone(&stop);
        let handler = Arc::new(handler);

        let handle = thread::spawn(move || {
            while !stop_bg.load(Ordering::SeqCst) {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        stream.set_nonblocking(false).unwrap();
                        let head = read_request_head(&mut stream);
                        let (status, ct, body) = handler(&head);
                        write_response(&mut stream, status, ct, &body);
                    }
                    Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(5));
                    }
                    Err(_) => break,
                }
            }
        });

        TestServer {
            base_url: format!("http://{addr}"),
            stop,
            handle: Some(handle),
        }
    }

    fn unique_dir(tag: &str) -> PathBuf {
        static DIR_SEQ: AtomicUsize = AtomicUsize::new(0);
        let seq = DIR_SEQ.fetch_add(1, Ordering::Relaxed);
        std::env::temp_dir().join(format!("fbq-thumb-{tag}-{}-{seq}", std::process::id()))
    }

    #[test]
    fn sends_bearer_header_and_reuses_disk_cache() {
        let payload = jpeg_payload();
        let seen = Arc::new(Mutex::new(Vec::<String>::new()));
        let seen_bg = Arc::clone(&seen);
        let server = spawn_server(move |head| {
            assert!(
                !request_path(head).contains("auth="),
                "URL must not carry auth token: {}",
                request_path(head)
            );
            seen_bg.lock().unwrap().push(head.to_owned());
            ("200 OK", "image/jpeg", payload.clone())
        });

        let dir = unique_dir("cache");
        let _ = fs::remove_dir_all(&dir);
        let url = format!(
            "{}/api/resources/preview?source=ROMS&path=%2Fclip.mp4&size=small",
            server.base_url
        );

        let first = fetch_thumbnail_sync(
            Some(dir.clone()),
            ThumbnailRequest {
                url: url.clone(),
                auth_token: Some("jwt-secret-123".to_owned()),
                cache_key: "ROMS|/clip.mp4|100|m1|small".to_owned(),
            },
        );
        assert!(first.ok, "{first:?}");
        assert!(!first.from_cache);
        let file_url = first.file_url.clone().unwrap();
        assert!(file_url.starts_with("file://"));
        assert!(file_url.ends_with(".jpg"));

        // A refreshed auth token still serves the cached thumbnail without another request.
        let second = fetch_thumbnail_sync(
            Some(dir.clone()),
            ThumbnailRequest {
                url,
                auth_token: Some("refreshed-jwt".to_owned()),
                cache_key: "ROMS|/clip.mp4|100|m1|small".to_owned(),
            },
        );
        assert!(second.ok && second.from_cache, "{second:?}");
        assert_eq!(second.file_url.as_deref(), Some(file_url.as_str()));

        let heads = seen.lock().unwrap();
        assert_eq!(heads.len(), 1, "expected exactly one network request");
        let lower = heads[0].to_ascii_lowercase();
        assert!(
            lower.contains("authorization: bearer jwt-secret-123"),
            "{}",
            heads[0]
        );
        drop(heads);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_errors_and_non_images_without_caching_them() {
        let png = png_payload();
        let server = spawn_server(move |head| match request_path(head) {
            p if p.contains("mode=bad") => (
                "400 Bad Request",
                "application/json",
                b"{\"message\":\"no preview\"}".to_vec(),
            ),
            p if p.contains("mode=html") => (
                "200 OK",
                "text/html",
                b"<html>login</html>".to_vec(),
            ),
            _ => ("200 OK", "image/png", png.clone()),
        });

        let dir = unique_dir("reject");
        let _ = fs::remove_dir_all(&dir);

        let bad = fetch_thumbnail_sync(
            Some(dir.clone()),
            ThumbnailRequest {
                url: format!("{}/preview?mode=bad", server.base_url),
                auth_token: Some("tok".to_owned()),
                cache_key: "ROMS|/a.mp4|10|m|small".to_owned(),
            },
        );
        assert!(!bad.ok && bad.file_url.is_none(), "{bad:?}");
        assert!(bad.message.unwrap().contains("400"));

        let html = fetch_thumbnail_sync(
            Some(dir.clone()),
            ThumbnailRequest {
                url: format!("{}/preview?mode=html", server.base_url),
                auth_token: None,
                cache_key: "ROMS|/b.mp4|10|m|small".to_owned(),
            },
        );
        assert!(!html.ok && html.file_url.is_none(), "{html:?}");

        let entries: Vec<_> = fs::read_dir(dir.join("preview-thumbs"))
            .unwrap()
            .collect();
        assert!(entries.is_empty(), "cache dir must be empty after failures");

        // Same cache key with a now-working response succeeds and is cached as .png.
        let good = fetch_thumbnail_sync(
            Some(dir.clone()),
            ThumbnailRequest {
                url: format!("{}/preview?mode=ok", server.base_url),
                auth_token: None,
                cache_key: "ROMS|/a.mp4|10|m|small".to_owned(),
            },
        );
        assert!(good.ok && !good.from_cache, "{good:?}");
        assert!(good.file_url.as_deref().unwrap().ends_with(".png"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn caps_concurrent_network_fetches() {
        let active = Arc::new(AtomicUsize::new(0));
        let max_seen = Arc::new(AtomicUsize::new(0));
        let payload = jpeg_payload();

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let addr = listener.local_addr().unwrap();
        let stop = Arc::new(AtomicBool::new(false));
        let stop_bg = Arc::clone(&stop);
        let max_seen_bg = Arc::clone(&max_seen);

        let accept_handle = thread::spawn(move || {
            while !stop_bg.load(Ordering::SeqCst) {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        stream.set_nonblocking(false).unwrap();
                        let active = Arc::clone(&active);
                        let max_seen = Arc::clone(&max_seen_bg);
                        let payload = payload.clone();
                        thread::spawn(move || {
                            let _ = read_request_head(&mut stream);
                            let now = active.fetch_add(1, Ordering::SeqCst) + 1;
                            max_seen.fetch_max(now, Ordering::SeqCst);
                            thread::sleep(Duration::from_millis(120));
                            write_response(&mut stream, "200 OK", "image/jpeg", &payload);
                            active.fetch_sub(1, Ordering::SeqCst);
                        });
                    }
                    Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(2));
                    }
                    Err(_) => break,
                }
            }
        });

        let dir = unique_dir("limit");
        let _ = fs::remove_dir_all(&dir);
        let (tx, rx) = mpsc::channel();

        for i in 0..9 {
            let tx = tx.clone();
            let dir = dir.clone();
            let url = format!("http://{addr}/preview?item={i}");
            thread::spawn(move || {
                let res = fetch_thumbnail_sync(
                    Some(dir),
                    ThumbnailRequest {
                        url,
                        auth_token: Some("t".to_owned()),
                        cache_key: format!("limit-key-{i}"),
                    },
                );
                let _ = tx.send(res);
            });
        }
        drop(tx);

        let mut failures = Vec::new();
        for res in rx.into_iter() {
            if !res.ok {
                failures.push(res.message.unwrap_or_default());
            }
        }
        assert!(failures.is_empty(), "failed fetches: {failures:?}");
        let peak = max_seen.load(Ordering::SeqCst);
        assert!(
            peak <= MAX_CONCURRENT_THUMBNAILS && peak >= 2,
            "expected overlap capped at {MAX_CONCURRENT_THUMBNAILS}, saw {peak}"
        );

        stop.store(true, Ordering::SeqCst);
        let _ = accept_handle.join();
        let _ = fs::remove_dir_all(&dir);
    }
}
