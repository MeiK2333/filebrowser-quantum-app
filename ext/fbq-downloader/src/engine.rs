//! Cross-platform streaming download engine with:
//! - Concurrent download queue (configurable 1..=4 workers)
//! - HTTP Range pause/resume via `.part` temporary files
//! - Atomic task index persistence (`tasks.json`)
//! - File collision deduplication & path sanitization
//! - Clean deletion of records, `.part` files, downloaded files, and exported URIs

use std::{
    collections::{HashMap, VecDeque},
    fs::{self, File, OpenOptions},
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicU8, AtomicU64, Ordering},
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};

#[cfg(target_os = "android")]
use crate::android;

const SIGNAL_RUNNING: u8 = 0;
const SIGNAL_PAUSE: u8 = 1;
const SIGNAL_CANCEL: u8 = 2;

const DEFAULT_MAX_CONCURRENT: usize = 2;
const CHUNK_SIZE: usize = 64 * 1024;
const INDEX_FILE_NAME: &str = "tasks.json";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TaskStatus {
    Queued,
    Downloading,
    Paused,
    Completed,
    Failed,
    Canceled,
}

impl TaskStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            TaskStatus::Queued => "queued",
            TaskStatus::Downloading => "downloading",
            TaskStatus::Paused => "paused",
            TaskStatus::Completed => "completed",
            TaskStatus::Failed => "failed",
            TaskStatus::Canceled => "canceled",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskRecord {
    pub id: String,
    pub file_name: String,
    pub local_path: String,
    pub url: String,
    pub source: String,
    pub remote_path: String,
    pub server_name: String,
    pub mime_type: String,
    pub status: TaskStatus,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub speed_bytes_per_sec: u64,
    pub resumable: bool,
    pub error: Option<String>,
    pub exported_uri: Option<String>,
    pub created_at: u64,
    pub updated_at: u64,
    pub completed_at: Option<u64>,
}

#[derive(Debug, Clone)]
pub struct TaskSnapshot {
    pub record: TaskRecord,
    pub file_missing: bool,
}

#[derive(Debug, Clone)]
pub struct EnqueueParams {
    pub url: String,
    pub auth_token: Option<String>,
    pub file_name: String,
    pub source: String,
    pub remote_path: String,
    pub server_name: String,
    pub mime_type: String,
    pub expected_size: Option<u64>,
}

#[derive(Debug, Clone)]
pub struct StorageStatsData {
    pub downloads_dir: String,
    pub completed_count: u32,
    pub active_count: u32,
    pub total_bytes: u64,
}

struct EngineInner {
    downloads_dir: PathBuf,
    max_concurrent: usize,
    tasks: HashMap<String, TaskRecord>,
    queue: VecDeque<String>,
    active_signals: HashMap<String, Arc<AtomicU8>>,
    /// Auth tokens are kept only in memory and never serialized to `tasks.json`.
    auth_tokens: HashMap<String, String>,
}

pub struct DownloadEngine {
    inner: Arc<Mutex<EngineInner>>,
}

static GLOBAL_ENGINE: OnceLock<Mutex<Option<Arc<DownloadEngine>>>> = OnceLock::new();
static NEXT_ID_SEQ: AtomicU64 = AtomicU64::new(1);

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn next_task_id() -> String {
    let ts = now_ms();
    let seq = NEXT_ID_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("dl_{ts}_{seq}")
}

/// Resolves the global singleton engine, initializing it lazily for the given NSH `data_dir`.
pub fn global_engine(data_dir: Option<PathBuf>) -> Result<Arc<DownloadEngine>, String> {
    let slot = GLOBAL_ENGINE.get_or_init(|| Mutex::new(None));
    let mut guard = slot.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(existing) = guard.as_ref() {
        return Ok(existing.clone());
    }
    let dir = resolve_downloads_dir(data_dir)?;
    let engine = DownloadEngine::new(dir)?;
    *guard = Some(engine.clone());
    Ok(engine)
}

fn resolve_downloads_dir(data_dir: Option<PathBuf>) -> Result<PathBuf, String> {
    #[cfg(target_os = "android")]
    {
        if let Some(dir) = android::downloads_dir() {
            return Ok(dir);
        }
    }

    if let Some(base) = data_dir {
        return Ok(base.join("downloads"));
    }

    Ok(std::env::temp_dir().join("filebrowser-quantum-downloads"))
}

pub fn sanitize_file_name(raw: &str) -> String {
    let trimmed = raw.trim();
    let base = trimmed
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(trimmed)
        .trim();

    let mut cleaned = String::with_capacity(base.len());
    for ch in base.chars() {
        if ch.is_control() || matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
            cleaned.push('_');
        } else {
            cleaned.push(ch);
        }
    }
    let cleaned = cleaned.trim_matches(['.', ' ']).to_owned();
    if cleaned.is_empty() {
        format!("download_{}", now_ms())
    } else {
        cleaned
    }
}

fn split_stem_ext(name: &str) -> (&str, &str) {
    if name.ends_with(".tar.gz") && name.len() > 7 {
        return (&name[..name.len() - 7], ".tar.gz");
    }
    if let Some(idx) = name.rfind('.')
        && idx > 0
        && idx < name.len() - 1
    {
        return (&name[..idx], &name[idx..]);
    }
    (name, "")
}

fn part_path_for(local_path: &Path) -> PathBuf {
    let mut os = local_path.as_os_str().to_os_string();
    os.push(".part");
    PathBuf::from(os)
}

fn parse_content_range_total(header: &str) -> Option<u64> {
    // e.g. "bytes 1024-2047/4096"
    let (_, total) = header.rsplit_once('/')?;
    let total = total.trim();
    if total == "*" {
        return None;
    }
    total.parse::<u64>().ok()
}

fn parse_content_disposition_filename(header: &str) -> Option<String> {
    for part in header.split(';') {
        let part = part.trim();
        let lower = part.to_ascii_lowercase();
        if let Some(rest) = lower.strip_prefix("filename*=") {
            let orig_val = &part[part.len() - rest.len()..];
            let raw = orig_val.trim().trim_matches('"');
            let encoded = raw.split("''").nth(1).unwrap_or(raw);
            if let Some(decoded) = percent_decode(encoded)
                && !decoded.trim().is_empty()
            {
                return Some(decoded);
            }
        } else if let Some(rest) = lower.strip_prefix("filename=") {
            let orig_val = &part[part.len() - rest.len()..];
            let raw = orig_val.trim().trim_matches('"');
            if !raw.trim().is_empty() {
                return Some(raw.to_owned());
            }
        }
    }
    None
}

fn percent_decode(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok()?;
            if let Ok(val) = u8::from_str_radix(hex, 16) {
                out.push(val);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).ok()
}

fn infer_mime_from_name(name: &str) -> String {
    let ext = name
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "mov" => "video/quicktime",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "flac" => "audio/flac",
        "m4a" => "audio/mp4",
        "pdf" => "application/pdf",
        "zip" => "application/zip",
        "gz" | "tgz" => "application/gzip",
        "tar" => "application/x-tar",
        "7z" => "application/x-7z-compressed",
        "rar" => "application/vnd.rar",
        "apk" => "application/vnd.android.package-archive",
        "json" => "application/json",
        "xml" => "application/xml",
        "html" | "htm" => "text/html",
        "css" => "text/css",
        "js" | "mjs" | "cjs" => "text/javascript",
        "ts" | "tsx" | "jsx" | "rs" | "go" | "py" | "java" | "kt" | "c" | "cpp" | "h" | "md"
        | "txt" | "log" | "yaml" | "yml" | "toml" | "ini" | "sh" | "csv" => "text/plain",
        _ => "application/octet-stream",
    }
    .to_owned()
}

impl DownloadEngine {
    pub fn new(downloads_dir: PathBuf) -> Result<Arc<Self>, String> {
        fs::create_dir_all(&downloads_dir)
            .map_err(|e| format!("无法创建下载目录 {}: {e}", downloads_dir.display()))?;

        let mut tasks = load_index(&downloads_dir);
        let mut dirty = false;

        // Recover tasks that were interrupted by app exit/crash.
        for rec in tasks.values_mut() {
            rec.speed_bytes_per_sec = 0;
            if matches!(rec.status, TaskStatus::Queued | TaskStatus::Downloading) {
                rec.status = TaskStatus::Paused;
                let part = part_path_for(Path::new(&rec.local_path));
                if let Ok(meta) = fs::metadata(&part) {
                    rec.downloaded_bytes = meta.len();
                }
                rec.updated_at = now_ms();
                dirty = true;
            }
        }

        let inner = EngineInner {
            downloads_dir,
            max_concurrent: DEFAULT_MAX_CONCURRENT,
            tasks,
            queue: VecDeque::new(),
            active_signals: HashMap::new(),
            auth_tokens: HashMap::new(),
        };

        if dirty {
            persist_index(&inner);
        }

        Ok(Arc::new(Self {
            inner: Arc::new(Mutex::new(inner)),
        }))
    }

    pub fn downloads_dir(&self) -> PathBuf {
        self.inner
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .downloads_dir
            .clone()
    }

    pub fn set_max_concurrent(&self, n: usize) {
        let clamped = n.clamp(1, 4);
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.max_concurrent = clamped;
        }
        self.pump_queue();
    }

    pub fn enqueue(&self, params: EnqueueParams) -> Result<TaskSnapshot, String> {
        let url = params.url.trim().to_owned();
        if !(url.starts_with("http://") || url.starts_with("https://")) {
            return Err("仅支持 HTTP/HTTPS 下载链接".to_owned());
        }

        let snapshot = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let clean_name = sanitize_file_name(&params.file_name);
            let unique_name = allocate_unique_name(&inner, &clean_name);
            let local_path = inner.downloads_dir.join(&unique_name);
            let id = next_task_id();
            let now = now_ms();

            let mime = if params.mime_type.trim().is_empty()
                || params.mime_type == "application/octet-stream"
            {
                infer_mime_from_name(&unique_name)
            } else {
                params.mime_type.trim().to_owned()
            };

            let record = TaskRecord {
                id: id.clone(),
                file_name: unique_name,
                local_path: local_path.to_string_lossy().into_owned(),
                url,
                source: params.source,
                remote_path: params.remote_path,
                server_name: params.server_name,
                mime_type: mime,
                status: TaskStatus::Queued,
                downloaded_bytes: 0,
                total_bytes: params.expected_size.filter(|&v| v > 0),
                speed_bytes_per_sec: 0,
                resumable: false,
                error: None,
                exported_uri: None,
                created_at: now,
                updated_at: now,
                completed_at: None,
            };

            if let Some(tok) = params.auth_token.filter(|t| !t.trim().is_empty()) {
                inner.auth_tokens.insert(id.clone(), tok);
            }
            inner.tasks.insert(id.clone(), record.clone());
            inner.queue.push_back(id);
            persist_index(&inner);

            TaskSnapshot {
                record,
                file_missing: false,
            }
        };

        self.pump_queue();
        Ok(snapshot)
    }

    pub fn list(&self) -> Vec<TaskSnapshot> {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let mut items: Vec<TaskSnapshot> = inner
            .tasks
            .values()
            .cloned()
            .map(|record| {
                let file_missing =
                    record.status == TaskStatus::Completed && !Path::new(&record.local_path).exists();
                TaskSnapshot {
                    record,
                    file_missing,
                }
            })
            .collect();
        items.sort_by(|a, b| {
            b.record
                .created_at
                .cmp(&a.record.created_at)
                .then_with(|| b.record.id.cmp(&a.record.id))
        });
        items
    }

    pub fn get(&self, id: &str) -> Option<TaskSnapshot> {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.tasks.get(id).cloned().map(|record| {
            let file_missing =
                record.status == TaskStatus::Completed && !Path::new(&record.local_path).exists();
            TaskSnapshot {
                record,
                file_missing,
            }
        })
    }

    pub fn pause(&self, id: &str) -> Result<bool, String> {
        let changed = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let status = match inner.tasks.get(id) {
                Some(r) => r.status.clone(),
                None => return Ok(false),
            };
            match status {
                TaskStatus::Downloading => {
                    if let Some(sig) = inner.active_signals.get(id) {
                        sig.store(SIGNAL_PAUSE, Ordering::SeqCst);
                    }
                    if let Some(rec) = inner.tasks.get_mut(id) {
                        rec.status = TaskStatus::Paused;
                        rec.speed_bytes_per_sec = 0;
                        rec.updated_at = now_ms();
                    }
                    persist_index(&inner);
                    true
                }
                TaskStatus::Queued => {
                    inner.queue.retain(|q| q != id);
                    if let Some(rec) = inner.tasks.get_mut(id) {
                        rec.status = TaskStatus::Paused;
                        rec.speed_bytes_per_sec = 0;
                        rec.updated_at = now_ms();
                    }
                    persist_index(&inner);
                    true
                }
                _ => false,
            }
        };
        if changed {
            self.pump_queue();
        }
        Ok(changed)
    }

    pub fn resume(&self, id: &str, auth_token: Option<String>) -> Result<bool, String> {
        let changed = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(tok) = auth_token.filter(|t| !t.trim().is_empty()) {
                inner.auth_tokens.insert(id.to_owned(), tok);
            }
            let Some(rec) = inner.tasks.get_mut(id) else {
                return Ok(false);
            };
            match rec.status {
                TaskStatus::Paused | TaskStatus::Failed | TaskStatus::Canceled => {
                    rec.status = TaskStatus::Queued;
                    rec.error = None;
                    rec.speed_bytes_per_sec = 0;
                    rec.updated_at = now_ms();
                    if !inner.queue.iter().any(|q| q == id) {
                        inner.queue.push_back(id.to_owned());
                    }
                    persist_index(&inner);
                    true
                }
                _ => false,
            }
        };
        if changed {
            self.pump_queue();
        }
        Ok(changed)
    }

    pub fn cancel(&self, id: &str) -> Result<bool, String> {
        let mut part_to_remove: Option<PathBuf> = None;
        let changed = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let status = match inner.tasks.get(id) {
                Some(r) => r.status.clone(),
                None => return Ok(false),
            };
            match status {
                TaskStatus::Downloading => {
                    if let Some(sig) = inner.active_signals.get(id) {
                        sig.store(SIGNAL_CANCEL, Ordering::SeqCst);
                    }
                    if let Some(rec) = inner.tasks.get_mut(id) {
                        rec.status = TaskStatus::Canceled;
                        rec.speed_bytes_per_sec = 0;
                        rec.downloaded_bytes = 0;
                        rec.error = None;
                        rec.updated_at = now_ms();
                        part_to_remove = Some(part_path_for(Path::new(&rec.local_path)));
                    }
                    persist_index(&inner);
                    true
                }
                TaskStatus::Queued | TaskStatus::Paused => {
                    inner.queue.retain(|q| q != id);
                    if let Some(rec) = inner.tasks.get_mut(id) {
                        rec.status = TaskStatus::Canceled;
                        rec.speed_bytes_per_sec = 0;
                        rec.downloaded_bytes = 0;
                        rec.error = None;
                        rec.updated_at = now_ms();
                        part_to_remove = Some(part_path_for(Path::new(&rec.local_path)));
                    }
                    persist_index(&inner);
                    true
                }
                _ => false,
            }
        };
        if let Some(part) = part_to_remove {
            let _ = fs::remove_file(part);
        }
        if changed {
            self.pump_queue();
        }
        Ok(changed)
    }

    pub fn pause_all(&self) -> u32 {
        let mut count = 0u32;
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let now = now_ms();
            inner.queue.clear();
            let signals = inner.active_signals.clone();
            for (id, rec) in inner.tasks.iter_mut() {
                if matches!(rec.status, TaskStatus::Queued | TaskStatus::Downloading) {
                    if let Some(sig) = signals.get(id) {
                        sig.store(SIGNAL_PAUSE, Ordering::SeqCst);
                    }
                    rec.status = TaskStatus::Paused;
                    rec.speed_bytes_per_sec = 0;
                    rec.updated_at = now;
                    count += 1;
                }
            }
            if count > 0 {
                persist_index(&inner);
            }
        }
        count
    }

    pub fn resume_all(&self, auth_token: Option<String>) -> u32 {
        let mut count = 0u32;
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let now = now_ms();
            let mut ids: Vec<String> = inner
                .tasks
                .values()
                .filter(|r| matches!(r.status, TaskStatus::Paused | TaskStatus::Failed))
                .map(|r| r.id.clone())
                .collect();
            ids.sort();
            for id in ids {
                if let Some(tok) = auth_token.as_ref().filter(|t| !t.trim().is_empty()) {
                    inner.auth_tokens.insert(id.clone(), tok.clone());
                }
                if let Some(rec) = inner.tasks.get_mut(&id) {
                    rec.status = TaskStatus::Queued;
                    rec.error = None;
                    rec.speed_bytes_per_sec = 0;
                    rec.updated_at = now;
                    if !inner.queue.iter().any(|q| q == &id) {
                        inner.queue.push_back(id);
                    }
                    count += 1;
                }
            }
            if count > 0 {
                persist_index(&inner);
            }
        }
        if count > 0 {
            self.pump_queue();
        }
        count
    }

    pub fn remove(&self, id: &str, delete_file: bool) -> Result<bool, String> {
        let removed = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.queue.retain(|q| q != id);
            if let Some(sig) = inner.active_signals.get(id) {
                sig.store(SIGNAL_CANCEL, Ordering::SeqCst);
            }
            inner.auth_tokens.remove(id);
            let rec = inner.tasks.remove(id);
            if rec.is_some() {
                persist_index(&inner);
            }
            rec
        };

        let Some(rec) = removed else {
            return Ok(false);
        };

        // Always remove incomplete `.part` files when deleting a task.
        let local = PathBuf::from(&rec.local_path);
        let _ = fs::remove_file(part_path_for(&local));

        if delete_file {
            if local.exists() {
                let _ = fs::remove_file(&local);
            }
            #[cfg(target_os = "android")]
            if let Some(uri) = rec.exported_uri.as_deref() {
                android::delete_exported_uri(uri);
            }
        }

        self.pump_queue();
        Ok(true)
    }

    pub fn remove_batch(&self, ids: &[String], delete_files: bool) -> u32 {
        let mut removed_count = 0u32;
        for id in ids {
            if let Ok(true) = self.remove(id, delete_files) {
                removed_count += 1;
            }
        }
        removed_count
    }

    pub fn clear_completed(&self, delete_files: bool) -> u32 {
        let ids: Vec<String> = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner
                .tasks
                .values()
                .filter(|r| {
                    matches!(
                        r.status,
                        TaskStatus::Completed | TaskStatus::Canceled
                    )
                })
                .map(|r| r.id.clone())
                .collect()
        };
        self.remove_batch(&ids, delete_files)
    }

    pub fn read_text_file(&self, id: &str, max_bytes: usize) -> Result<String, String> {
        let snap = self
            .get(id)
            .ok_or_else(|| "找不到指定的下载任务".to_owned())?;
        if snap.record.status != TaskStatus::Completed {
            return Err("文件尚未下载完成".to_owned());
        }
        let path = Path::new(&snap.record.local_path);
        let meta = fs::metadata(path).map_err(|_| "本地文件不存在，可能已被删除".to_owned())?;
        if meta.len() as usize > max_bytes {
            return Err(format!(
                "文件大于 {} MB，请使用其他应用打开",
                max_bytes / (1024 * 1024)
            ));
        }
        let bytes = fs::read(path).map_err(|e| format!("读取本地文件失败：{e}"))?;
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    }

    pub fn open_file(&self, id: &str) -> Result<(), String> {
        let snap = self
            .get(id)
            .ok_or_else(|| "找不到指定的下载任务".to_owned())?;
        if snap.record.status != TaskStatus::Completed {
            return Err("文件尚未下载完成".to_owned());
        }
        let path = Path::new(&snap.record.local_path);
        if !path.exists() {
            return Err("本地文件不存在，可能已被删除".to_owned());
        }

        #[cfg(target_os = "android")]
        {
            android::open_file(path, &snap.record.mime_type)
        }

        #[cfg(not(target_os = "android"))]
        {
            let _ = path;
            Err("使用外部应用打开仅支持在 Android 设备上运行".to_owned())
        }
    }

    pub fn share_file(&self, id: &str) -> Result<(), String> {
        let snap = self
            .get(id)
            .ok_or_else(|| "找不到指定的下载任务".to_owned())?;
        if snap.record.status != TaskStatus::Completed {
            return Err("文件尚未下载完成".to_owned());
        }
        let path = Path::new(&snap.record.local_path);
        if !path.exists() {
            return Err("本地文件不存在，可能已被删除".to_owned());
        }

        #[cfg(target_os = "android")]
        {
            android::share_file(path, &snap.record.mime_type)
        }

        #[cfg(not(target_os = "android"))]
        {
            let _ = path;
            Err("系统分享仅支持在 Android 设备上运行".to_owned())
        }
    }

    pub fn export_to_public_downloads(&self, id: &str) -> Result<String, String> {
        let snap = self
            .get(id)
            .ok_or_else(|| "找不到指定的下载任务".to_owned())?;
        if snap.record.status != TaskStatus::Completed {
            return Err("文件尚未下载完成".to_owned());
        }
        let path = Path::new(&snap.record.local_path);
        if !path.exists() {
            return Err("本地文件不存在，可能已被删除".to_owned());
        }

        #[cfg(target_os = "android")]
        let exported = android::export_to_public_downloads(
            path,
            &snap.record.file_name,
            &snap.record.mime_type,
        )?;

        #[cfg(not(target_os = "android"))]
        let exported = {
            let export_dir = self.downloads_dir().join("exported");
            fs::create_dir_all(&export_dir)
                .map_err(|e| format!("创建导出目录失败：{e}"))?;
            let target = export_dir.join(&snap.record.file_name);
            fs::copy(path, &target).map_err(|e| format!("导出文件失败：{e}"))?;
            target.to_string_lossy().into_owned()
        };

        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(rec) = inner.tasks.get_mut(id) {
                rec.exported_uri = Some(exported.clone());
                rec.updated_at = now_ms();
                persist_index(&inner);
            }
        }
        Ok(exported)
    }

    pub fn storage_stats(&self) -> StorageStatsData {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let mut completed_count = 0u32;
        let mut active_count = 0u32;
        let mut total_bytes = 0u64;

        for rec in inner.tasks.values() {
            match rec.status {
                TaskStatus::Queued | TaskStatus::Downloading => {
                    active_count += 1;
                    let part = part_path_for(Path::new(&rec.local_path));
                    if let Ok(m) = fs::metadata(part) {
                        total_bytes = total_bytes.saturating_add(m.len());
                    }
                }
                TaskStatus::Completed => {
                    if let Ok(m) = fs::metadata(&rec.local_path) {
                        completed_count += 1;
                        total_bytes = total_bytes.saturating_add(m.len());
                    }
                }
                TaskStatus::Paused | TaskStatus::Failed => {
                    let part = part_path_for(Path::new(&rec.local_path));
                    if let Ok(m) = fs::metadata(part) {
                        total_bytes = total_bytes.saturating_add(m.len());
                    }
                }
                TaskStatus::Canceled => {}
            }
        }

        StorageStatsData {
            downloads_dir: inner.downloads_dir.to_string_lossy().into_owned(),
            completed_count,
            active_count,
            total_bytes,
        }
    }

    fn pump_queue(&self) {
        let mut to_spawn: Vec<(String, Arc<AtomicU8>)> = Vec::new();
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            while inner.active_signals.len() < inner.max_concurrent {
                let Some(next_id) = inner.queue.pop_front() else {
                    break;
                };
                if inner.active_signals.contains_key(&next_id) {
                    continue;
                }
                let Some(rec) = inner.tasks.get_mut(&next_id) else {
                    continue;
                };
                if rec.status != TaskStatus::Queued {
                    continue;
                }
                rec.status = TaskStatus::Downloading;
                rec.error = None;
                rec.updated_at = now_ms();
                let sig = Arc::new(AtomicU8::new(SIGNAL_RUNNING));
                inner.active_signals.insert(next_id.clone(), sig.clone());
                to_spawn.push((next_id, sig));
            }
            if !to_spawn.is_empty() {
                persist_index(&inner);
            }
        }

        for (task_id, sig) in to_spawn {
            let engine = Arc::new(DownloadEngine {
                inner: self.inner.clone(),
            });
            thread::spawn(move || {
                engine.run_worker(task_id, sig);
            });
        }
    }

    fn run_worker(&self, task_id: String, signal: Arc<AtomicU8>) {
        let outcome = self.execute_download(&task_id, &signal);

        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.active_signals.remove(&task_id);
            let sig_state = signal.load(Ordering::SeqCst);

            if let Some(rec) = inner.tasks.get_mut(&task_id) {
                rec.speed_bytes_per_sec = 0;
                rec.updated_at = now_ms();
                match outcome {
                    Ok(final_bytes) => {
                        rec.status = TaskStatus::Completed;
                        rec.downloaded_bytes = final_bytes;
                        rec.total_bytes = Some(final_bytes);
                        rec.error = None;
                        rec.completed_at = Some(now_ms());
                    }
                    Err(WorkerStop::Paused(bytes)) => {
                        rec.status = TaskStatus::Paused;
                        rec.downloaded_bytes = bytes;
                    }
                    Err(WorkerStop::Canceled) => {
                        rec.status = TaskStatus::Canceled;
                        rec.downloaded_bytes = 0;
                        let part = part_path_for(Path::new(&rec.local_path));
                        let _ = fs::remove_file(part);
                    }
                    Err(WorkerStop::Failed(msg)) => {
                        if sig_state == SIGNAL_PAUSE {
                            rec.status = TaskStatus::Paused;
                        } else if sig_state == SIGNAL_CANCEL {
                            rec.status = TaskStatus::Canceled;
                            rec.downloaded_bytes = 0;
                            let part = part_path_for(Path::new(&rec.local_path));
                            let _ = fs::remove_file(part);
                        } else {
                            rec.status = TaskStatus::Failed;
                            rec.error = Some(msg);
                        }
                    }
                }
                persist_index(&inner);
            } else if sig_state == SIGNAL_CANCEL {
                // Task was already deleted while downloading; nothing left to persist.
            }
        }

        self.pump_queue();
    }

    fn execute_download(&self, task_id: &str, signal: &AtomicU8) -> Result<u64, WorkerStop> {
        let (url, local_path, auth_token) = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let Some(rec) = inner.tasks.get(task_id) else {
                return Err(WorkerStop::Canceled);
            };
            (
                rec.url.clone(),
                PathBuf::from(&rec.local_path),
                inner.auth_tokens.get(task_id).cloned(),
            )
        };

        if let Some(parent) = local_path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| WorkerStop::Failed(format!("创建目录失败：{e}")))?;
        }

        let part_path = part_path_for(&local_path);
        let existing_len = fs::metadata(&part_path).map(|m| m.len()).unwrap_or(0);

        check_signal(signal, existing_len)?;

        let config = ureq::config::Config::builder()
            .http_status_as_error(false)
            .timeout_connect(Some(Duration::from_secs(20)))
            .timeout_recv_response(Some(Duration::from_secs(60)))
            .build();
        let agent = ureq::Agent::new_with_config(config);

        let mut req = agent.get(&url);
        if let Some(tok) = auth_token.as_deref().filter(|t| !t.trim().is_empty()) {
            req = req.header("Authorization", &format!("Bearer {tok}"));
        }
        if existing_len > 0 {
            req = req.header("Range", &format!("bytes={existing_len}-"));
        }

        let resp = req
            .call()
            .map_err(|e| WorkerStop::Failed(format!("网络请求失败：{e}")))?;
        let status = resp.status().as_u16();

        if status == 416 && existing_len > 0 {
            // Range Not Satisfiable — restart from 0 cleanly.
            let _ = fs::remove_file(&part_path);
            return self.execute_download(task_id, signal);
        }

        if status == 401 || status == 403 {
            return Err(WorkerStop::Failed(format!(
                "鉴权失败 (HTTP {status})，请重新登录后重试"
            )));
        }

        if status != 200 && status != 206 {
            return Err(WorkerStop::Failed(format!("服务器返回错误状态 HTTP {status}")));
        }

        let content_length = resp
            .headers()
            .get("content-length")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.trim().parse::<u64>().ok());

        let content_range = resp
            .headers()
            .get("content-range")
            .and_then(|v| v.to_str().ok())
            .map(|s| s.to_owned());

        let accept_ranges = resp
            .headers()
            .get("accept-ranges")
            .and_then(|v| v.to_str().ok())
            .map(|s| s.to_ascii_lowercase().contains("bytes"))
            .unwrap_or(false);

        let header_mime = resp
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.split(';').next())
            .map(|s| s.trim().to_owned());

        let header_disposition_name = resp
            .headers()
            .get("content-disposition")
            .and_then(|v| v.to_str().ok())
            .and_then(parse_content_disposition_filename);

        let is_partial = status == 206 && existing_len > 0;
        let start_offset = if is_partial { existing_len } else { 0 };
        let total_bytes = if is_partial {
            content_range
                .as_deref()
                .and_then(parse_content_range_total)
                .or_else(|| content_length.map(|cl| start_offset.saturating_add(cl)))
        } else {
            content_length
        };

        let mut file: File = if is_partial {
            let mut f = OpenOptions::new()
                .create(true)
                .write(true)
                .open(&part_path)
                .map_err(|e| WorkerStop::Failed(format!("打开临时文件失败：{e}")))?;
            f.seek(SeekFrom::Start(start_offset))
                .map_err(|e| WorkerStop::Failed(format!("定位临时文件失败：{e}")))?;
            f
        } else {
            OpenOptions::new()
                .create(true)
                .write(true)
                .truncate(true)
                .open(&part_path)
                .map_err(|e| WorkerStop::Failed(format!("创建临时文件失败：{e}")))?
        };

        // Update metadata from response headers.
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(rec) = inner.tasks.get_mut(task_id) {
                rec.downloaded_bytes = start_offset;
                if total_bytes.is_some() {
                    rec.total_bytes = total_bytes;
                }
                rec.resumable = is_partial || accept_ranges;
                if let Some(m) = header_mime
                    && !m.is_empty()
                    && m != "application/octet-stream"
                    && rec.mime_type == "application/octet-stream"
                {
                    rec.mime_type = m;
                }
                let _ = header_disposition_name; // Keep deterministic pre-allocated file path.
                rec.updated_at = now_ms();
                persist_index(&inner);
            }
        }

        let mut reader = resp.into_body().into_reader();
        let mut buf = vec![0u8; CHUNK_SIZE];
        let mut downloaded = start_offset;
        let mut window_bytes = 0u64;
        let mut window_start = Instant::now();

        loop {
            check_signal(signal, downloaded)?;

            let n = match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => n,
                Err(e) => {
                    check_signal(signal, downloaded)?;
                    return Err(WorkerStop::Failed(format!("读取下载流中断：{e}")));
                }
            };

            file.write_all(&buf[..n])
                .map_err(|e| WorkerStop::Failed(format!("写入磁盘失败：{e}")))?;
            downloaded = downloaded.saturating_add(n as u64);
            window_bytes = window_bytes.saturating_add(n as u64);

            let elapsed = window_start.elapsed();
            if elapsed >= Duration::from_millis(200) {
                let speed = ((window_bytes as f64) / elapsed.as_secs_f64()).round() as u64;
                let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(rec) = inner.tasks.get_mut(task_id) {
                    rec.downloaded_bytes = downloaded;
                    rec.speed_bytes_per_sec = speed;
                    rec.updated_at = now_ms();
                }
                window_bytes = 0;
                window_start = Instant::now();
            }
        }

        file.flush()
            .map_err(|e| WorkerStop::Failed(format!("刷新文件缓冲失败：{e}")))?;
        drop(file);

        check_signal(signal, downloaded)?;

        // Atomically move `.part` -> final destination (handle Windows rename over existing).
        if local_path.exists() {
            let _ = fs::remove_file(&local_path);
        }
        fs::rename(&part_path, &local_path)
            .map_err(|e| WorkerStop::Failed(format!("保存最终文件失败：{e}")))?;

        Ok(downloaded)
    }
}

enum WorkerStop {
    Paused(u64),
    Canceled,
    Failed(String),
}

fn check_signal(signal: &AtomicU8, downloaded: u64) -> Result<(), WorkerStop> {
    match signal.load(Ordering::SeqCst) {
        SIGNAL_PAUSE => Err(WorkerStop::Paused(downloaded)),
        SIGNAL_CANCEL => Err(WorkerStop::Canceled),
        _ => Ok(()),
    }
}

fn allocate_unique_name(inner: &EngineInner, desired: &str) -> String {
    let (stem, ext) = split_stem_ext(desired);
    let mut candidate = desired.to_owned();
    let mut counter = 1u32;

    loop {
        let candidate_path = inner.downloads_dir.join(&candidate);
        let candidate_part = part_path_for(&candidate_path);
        let used_by_task = inner.tasks.values().any(|t| {
            t.file_name.eq_ignore_ascii_case(&candidate)
                && !matches!(t.status, TaskStatus::Canceled)
        });
        if !candidate_path.exists() && !candidate_part.exists() && !used_by_task {
            return candidate;
        }
        candidate = format!("{stem} ({counter}){ext}");
        counter += 1;
    }
}

fn index_path(dir: &Path) -> PathBuf {
    dir.join(INDEX_FILE_NAME)
}

fn load_index(dir: &Path) -> HashMap<String, TaskRecord> {
    let path = index_path(dir);
    let Ok(raw) = fs::read_to_string(path) else {
        return HashMap::new();
    };
    let Ok(list) = serde_json::from_str::<Vec<TaskRecord>>(&raw) else {
        return HashMap::new();
    };
    list.into_iter().map(|r| (r.id.clone(), r)).collect()
}

fn persist_index(inner: &EngineInner) {
    let list: Vec<&TaskRecord> = inner.tasks.values().collect();
    let Ok(json) = serde_json::to_string_pretty(&list) else {
        return;
    };
    let tmp = inner.downloads_dir.join(format!("{INDEX_FILE_NAME}.tmp"));
    let final_path = index_path(&inner.downloads_dir);
    if fs::write(&tmp, json).is_ok() {
        if final_path.exists() {
            let _ = fs::remove_file(&final_path);
        }
        let _ = fs::rename(&tmp, &final_path);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader};
    use std::net::TcpListener;

    fn temp_test_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "fbq_dl_test_{}_{}_{}",
            tag,
            std::process::id(),
            now_ms()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn spawn_file_server(
        payload: Vec<u8>,
        support_range: bool,
        omit_content_length: bool,
        expected_auth: Option<String>,
    ) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let payload = payload.clone();
                let expected_auth = expected_auth.clone();
                thread::spawn(move || {
                    let mut reader = BufReader::new(stream.try_clone().unwrap());
                    let mut req_line = String::new();
                    if reader.read_line(&mut req_line).is_err() {
                        return;
                    }
                    let mut range_start: Option<usize> = None;
                    let mut auth_header: Option<String> = None;
                    loop {
                        let mut line = String::new();
                        if reader.read_line(&mut line).unwrap_or(0) == 0 {
                            break;
                        }
                        let trimmed = line.trim();
                        if trimmed.is_empty() {
                            break;
                        }
                        if let Some((k, v)) = trimmed.split_once(':') {
                            if k.eq_ignore_ascii_case("range") {
                                if let Some(spec) = v.trim().strip_prefix("bytes=") {
                                    if let Some(start) = spec.split('-').next() {
                                        range_start = start.parse::<usize>().ok();
                                    }
                                }
                            } else if k.eq_ignore_ascii_case("authorization") {
                                auth_header = Some(v.trim().to_owned());
                            }
                        }
                    }

                    let mut writer = stream;
                    if let Some(expected) = expected_auth {
                        if auth_header.as_deref() != Some(expected.as_str()) {
                            let _ = writer.write_all(
                                b"HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                            );
                            return;
                        }
                    }

                    if support_range
                        && let Some(start) = range_start
                        && start < payload.len()
                    {
                        let slice = &payload[start..];
                        let total = payload.len();
                        let end = total - 1;
                        let head = format!(
                            "HTTP/1.1 206 Partial Content\r\nAccept-Ranges: bytes\r\nContent-Range: bytes {start}-{end}/{total}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            slice.len()
                        );
                        let _ = writer.write_all(head.as_bytes());
                        let _ = writer.write_all(slice);
                        return;
                    }

                    if omit_content_length {
                        let head = "HTTP/1.1 200 OK\r\nContent-Type: application/zip\r\nConnection: close\r\n\r\n";
                        let _ = writer.write_all(head.as_bytes());
                        let _ = writer.write_all(&payload);
                    } else {
                        let ar = if support_range {
                            "Accept-Ranges: bytes\r\n"
                        } else {
                            ""
                        };
                        let head = format!(
                            "HTTP/1.1 200 OK\r\n{ar}Content-Length: {}\r\nConnection: close\r\n\r\n",
                            payload.len()
                        );
                        let _ = writer.write_all(head.as_bytes());
                        let _ = writer.write_all(&payload);
                    }
                });
            }
        });
        format!("http://{addr}/download")
    }

    fn wait_until_status(engine: &DownloadEngine, id: &str, want: TaskStatus) -> TaskSnapshot {
        let deadline = Instant::now() + Duration::from_secs(10);
        while Instant::now() < deadline {
            if let Some(s) = engine.get(id)
                && s.record.status == want
            {
                return s;
            }
            thread::sleep(Duration::from_millis(25));
        }
        panic!(
            "timed out waiting for status {:?}, current: {:?}",
            want,
            engine.get(id)
        );
    }

    #[test]
    fn downloads_file_with_auth_dedup_and_delete() {
        let dir = temp_test_dir("basic");
        let payload = b"Hello FileBrowser Quantum In-App Download!".to_vec();
        let url = spawn_file_server(payload.clone(), true, false, Some("Bearer secret-123".into()));

        let engine = DownloadEngine::new(dir.clone()).unwrap();
        let snap1 = engine
            .enqueue(EnqueueParams {
                url: url.clone(),
                auth_token: Some("secret-123".into()),
                file_name: "notes.txt".into(),
                source: "ROMS".into(),
                remote_path: "/notes.txt".into(),
                server_name: "NAS".into(),
                mime_type: "text/plain".into(),
                expected_size: Some(payload.len() as u64),
            })
            .unwrap();
        let done1 = wait_until_status(&engine, &snap1.record.id, TaskStatus::Completed);
        assert_eq!(done1.record.file_name, "notes.txt");
        assert_eq!(fs::read(&done1.record.local_path).unwrap(), payload);
        assert_eq!(
            engine.read_text_file(&done1.record.id, 1024 * 1024).unwrap(),
            "Hello FileBrowser Quantum In-App Download!"
        );

        // Second download of same filename should deduplicate to `notes (1).txt`.
        let snap2 = engine
            .enqueue(EnqueueParams {
                url,
                auth_token: Some("secret-123".into()),
                file_name: "notes.txt".into(),
                source: "ROMS".into(),
                remote_path: "/notes.txt".into(),
                server_name: "NAS".into(),
                mime_type: "text/plain".into(),
                expected_size: None,
            })
            .unwrap();
        let done2 = wait_until_status(&engine, &snap2.record.id, TaskStatus::Completed);
        assert_eq!(done2.record.file_name, "notes (1).txt");
        assert!(Path::new(&done2.record.local_path).exists());

        // Remove first record ONLY (keep file on disk).
        assert!(engine.remove(&done1.record.id, false).unwrap());
        assert!(Path::new(&done1.record.local_path).exists());
        assert!(engine.get(&done1.record.id).is_none());

        // Remove second record AND delete file on disk.
        assert!(engine.remove(&done2.record.id, true).unwrap());
        assert!(!Path::new(&done2.record.local_path).exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn resumes_partial_download_using_http_range() {
        let dir = temp_test_dir("range");
        let payload: Vec<u8> = (0..128 * 1024).map(|i| (i % 251) as u8).collect();
        let url = spawn_file_server(payload.clone(), true, false, None);

        // Pre-seed a paused task with half of the file in `.part` and reload engine.
        let local_path = dir.join("big.bin");
        let part_path = part_path_for(&local_path);
        fs::write(&part_path, &payload[..40_000]).unwrap();
        let seed = vec![TaskRecord {
            id: "dl_seed_1".into(),
            file_name: "big.bin".into(),
            local_path: local_path.to_string_lossy().into_owned(),
            url,
            source: "ROMS".into(),
            remote_path: "/big.bin".into(),
            server_name: "NAS".into(),
            mime_type: "application/octet-stream".into(),
            status: TaskStatus::Downloading, // Should recover to Paused on restart!
            downloaded_bytes: 0,
            total_bytes: Some(payload.len() as u64),
            speed_bytes_per_sec: 1234,
            resumable: true,
            error: None,
            exported_uri: None,
            created_at: 1,
            updated_at: 1,
            completed_at: None,
        }];
        fs::write(index_path(&dir), serde_json::to_string(&seed).unwrap()).unwrap();

        let engine = DownloadEngine::new(dir.clone()).unwrap();
        let recovered = engine.get("dl_seed_1").unwrap();
        assert_eq!(recovered.record.status, TaskStatus::Paused);
        assert_eq!(recovered.record.downloaded_bytes, 40_000);

        assert!(engine.resume("dl_seed_1", None).unwrap());
        let done = wait_until_status(&engine, "dl_seed_1", TaskStatus::Completed);
        assert_eq!(done.record.downloaded_bytes, payload.len() as u64);
        assert_eq!(fs::read(&local_path).unwrap(), payload);
        assert!(!part_path.exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn handles_streaming_download_without_content_length() {
        let dir = temp_test_dir("stream");
        let payload = vec![0x50, 0x4B, 0x03, 0x04, 1, 2, 3, 4, 5, 6, 7, 8];
        let url = spawn_file_server(payload.clone(), false, true, None);

        let engine = DownloadEngine::new(dir.clone()).unwrap();
        let snap = engine
            .enqueue(EnqueueParams {
                url,
                auth_token: None,
                file_name: "bundle.zip".into(),
                source: "ROMS".into(),
                remote_path: "/dir".into(),
                server_name: "NAS".into(),
                mime_type: "application/zip".into(),
                expected_size: None,
            })
            .unwrap();
        let done = wait_until_status(&engine, &snap.record.id, TaskStatus::Completed);
        assert_eq!(done.record.total_bytes, Some(payload.len() as u64));
        assert_eq!(fs::read(&done.record.local_path).unwrap(), payload);

        let stats = engine.storage_stats();
        assert_eq!(stats.completed_count, 1);
        assert_eq!(stats.total_bytes, payload.len() as u64);

        let _ = fs::remove_dir_all(&dir);
    }
}
