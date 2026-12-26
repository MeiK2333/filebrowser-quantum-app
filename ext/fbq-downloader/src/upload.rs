//! Streaming local-file stat & HTTP upload helpers for incoming shared media.
//!
//! Android's `ShareReceiver` copies shared `content://` streams into
//! `<appCache>/nsh-shared-files/<uuid>/<name>` (up to 256 MiB per file).
//! Reading and streaming them directly from Rust avoids both JS heap limits
//! and `fs/promises` sandbox root mismatches.

use std::{
    collections::HashMap,
    fs::{self, File},
    path::Path,
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicU64, Ordering},
    },
    task::{Poll, Waker},
    thread,
    time::Duration,
};

fn upload_progress_registry() -> &'static Mutex<HashMap<String, Arc<AtomicU64>>> {
    static REGISTRY: OnceLock<Mutex<HashMap<String, Arc<AtomicU64>>>> = OnceLock::new();
    REGISTRY.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Returns bytes read from disk for an active native upload, or `None` once it finishes.
pub fn upload_progress_bytes(progress_id: &str) -> Option<u64> {
    let registry = upload_progress_registry().lock().unwrap();
    registry.get(progress_id).map(|c| c.load(Ordering::Relaxed))
}

struct ProgressRegistration(Option<String>);

impl ProgressRegistration {
    fn register(progress_id: Option<&str>, counter: Arc<AtomicU64>) -> Self {
        match progress_id.map(str::trim).filter(|id| !id.is_empty()) {
            Some(id) => {
                upload_progress_registry()
                    .lock()
                    .unwrap()
                    .insert(id.to_owned(), counter);
                Self(Some(id.to_owned()))
            }
            None => Self(None),
        }
    }
}

impl Drop for ProgressRegistration {
    fn drop(&mut self) {
        if let Some(id) = self.0.take() {
            upload_progress_registry().lock().unwrap().remove(&id);
        }
    }
}

struct CountingReader {
    inner: File,
    counter: Arc<AtomicU64>,
}

impl std::io::Read for CountingReader {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let n = self.inner.read(buf)?;
        if n > 0 {
            self.counter.fetch_add(n as u64, Ordering::Relaxed);
        }
        Ok(n)
    }
}

#[derive(Debug, Clone)]
pub struct LocalStatData {
    pub exists: bool,
    pub is_file: bool,
    pub size: u64,
}

#[derive(Debug, Clone)]
pub struct LocalUploadRequest {
    pub local_path: String,
    pub url: String,
    pub auth_token: Option<String>,
    pub content_type: String,
    pub progress_id: Option<String>,
}

#[derive(Debug, Clone)]
pub struct LocalUploadOutcome {
    pub ok: bool,
    pub status: u16,
    pub message: Option<String>,
}

pub fn stat_local_file(path: &str) -> LocalStatData {
    match fs::metadata(Path::new(path)) {
        Ok(meta) => LocalStatData {
            exists: true,
            is_file: meta.is_file(),
            size: meta.len(),
        },
        Err(_) => LocalStatData {
            exists: false,
            is_file: false,
            size: 0,
        },
    }
}

pub fn upload_local_file_sync(req: LocalUploadRequest) -> LocalUploadOutcome {
    let path = Path::new(&req.local_path);
    let file = match File::open(path) {
        Ok(f) => f,
        Err(err) => {
            return LocalUploadOutcome {
                ok: false,
                status: 0,
                message: Some(format!("无法读取本地文件：{err}")),
            };
        }
    };
    let file_len = match file.metadata() {
        Ok(m) if m.is_file() => m.len(),
        Ok(_) => {
            return LocalUploadOutcome {
                ok: false,
                status: 0,
                message: Some("目标路径不是普通文件".to_owned()),
            };
        }
        Err(err) => {
            return LocalUploadOutcome {
                ok: false,
                status: 0,
                message: Some(format!("读取文件元信息失败：{err}")),
            };
        }
    };

    let config = ureq::config::Config::builder()
        .http_status_as_error(false)
        .timeout_connect(Some(Duration::from_secs(20)))
        .timeout_send_body(Some(Duration::from_secs(300)))
        .timeout_recv_response(Some(Duration::from_secs(60)))
        .build();
    let agent = ureq::Agent::new_with_config(config);

    let mime = if req.content_type.trim().is_empty() {
        "application/octet-stream"
    } else {
        req.content_type.trim()
    };

    let mut builder = agent
        .post(&req.url)
        .header("Content-Type", mime)
        .header("Content-Length", &file_len.to_string());
    if let Some(tok) = req.auth_token.as_deref().filter(|t| !t.trim().is_empty()) {
        builder = builder.header("Authorization", &format!("Bearer {tok}"));
    }

    let counter = Arc::new(AtomicU64::new(0));
    let _progress_guard = ProgressRegistration::register(req.progress_id.as_deref(), counter.clone());
    let body = ureq::SendBody::from_owned_reader(CountingReader { inner: file, counter });
    match builder.send(body) {
        Ok(mut resp) => {
            let status = resp.status().as_u16();
            if (200..300).contains(&status) {
                LocalUploadOutcome {
                    ok: true,
                    status,
                    message: None,
                }
            } else {
                let text = resp
                    .body_mut()
                    .read_to_string()
                    .unwrap_or_default()
                    .trim()
                    .to_owned();
                let msg = if text.is_empty() {
                    format!("HTTP {status}")
                } else {
                    extract_error_message(&text)
                };
                LocalUploadOutcome {
                    ok: false,
                    status,
                    message: Some(msg),
                }
            }
        }
        Err(err) => LocalUploadOutcome {
            ok: false,
            status: 0,
            message: Some(format!("网络上传失败：{err}")),
        },
    }
}

fn extract_error_message(raw: &str) -> String {
    if let Ok(val) = serde_json::from_str::<serde_json::Value>(raw) {
        if let Some(msg) = val.get("message").and_then(|v| v.as_str())
            && !msg.trim().is_empty()
        {
            return msg.trim().to_owned();
        }
        if let Some(msg) = val.get("error").and_then(|v| v.as_str())
            && !msg.trim().is_empty()
        {
            return msg.trim().to_owned();
        }
    }
    raw.chars().take(200).collect()
}

/// Runs `upload_local_file_sync` on a background OS thread and yields its outcome as a Future.
pub fn upload_local_file_async(
    req: LocalUploadRequest,
) -> impl std::future::Future<Output = LocalUploadOutcome> {
    let slot: Arc<Mutex<(Option<LocalUploadOutcome>, Option<Waker>)>> =
        Arc::new(Mutex::new((None, None)));
    let slot_bg = Arc::clone(&slot);

    thread::spawn(move || {
        let outcome = upload_local_file_sync(req);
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
    use std::io::{Read, Write};
    use std::net::TcpListener;

    #[test]
    fn stats_and_streams_local_file_upload() {
        let dir = std::env::temp_dir().join(format!("fbq-upload-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let file_path = dir.join("sample.jpg");
        let payload = b"fake-jpeg-binary-payload-1234567890";
        fs::write(&file_path, payload).unwrap();

        let st = stat_local_file(file_path.to_str().unwrap());
        assert!(st.exists);
        assert!(st.is_file);
        assert_eq!(st.size, payload.len() as u64);

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();

        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = Vec::new();
            let mut tmp = [0u8; 1024];
            loop {
                let n = stream.read(&mut tmp).unwrap();
                if n == 0 {
                    break;
                }
                buf.extend_from_slice(&tmp[..n]);
                let text = String::from_utf8_lossy(&buf);
                if let Some(idx) = text.find("\r\n\r\n") {
                    let body_start = idx + 4;
                    if buf.len() >= body_start + payload.len() {
                        break;
                    }
                }
            }
            let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok");
            buf
        });

        let outcome = upload_local_file_sync(LocalUploadRequest {
            local_path: file_path.to_string_lossy().into_owned(),
            url: format!("http://{addr}/api/resources?source=ROMS&path=%2Fsample.jpg&override=true"),
            auth_token: Some("test-token".to_owned()),
            content_type: "image/jpeg".to_owned(),
            progress_id: Some("test-upload-progress".to_owned()),
        });
        assert!(outcome.ok, "{outcome:?}");
        assert_eq!(outcome.status, 200);
        assert!(upload_progress_bytes("test-upload-progress").is_none());

        let received = server.join().unwrap();
        let header_end = received
            .windows(4)
            .position(|w| w == b"\r\n\r\n")
            .unwrap();
        let headers = String::from_utf8_lossy(&received[..header_end]).to_ascii_lowercase();
        assert!(headers.contains("authorization: bearer test-token"));
        assert!(headers.contains("content-type: image/jpeg"));
        assert_eq!(&received[header_end + 4..], payload);

        let _ = fs::remove_dir_all(&dir);
    }
}
