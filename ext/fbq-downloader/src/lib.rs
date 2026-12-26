//! Native in-app downloader module for FileBrowser Quantum (`import { Downloader } from "fbq-downloader"`).

#[cfg(target_os = "android")]
mod android;
mod engine;
mod preview;
mod thumbnail;
mod upload;

use nsh_core::prelude::*;

use crate::engine::{EnqueueParams, StorageStatsData, TaskSnapshot, global_engine};
use crate::preview::{PreviewMediaRequest, prepare_playable_media_async};
use crate::thumbnail::{ThumbnailRequest, fetch_thumbnail_async};
use crate::upload::{
    LocalUploadRequest, stat_local_file, upload_local_file_async, upload_progress_bytes,
};

/// What the nshm exports to TSX, imported from `fbq-downloader`.
#[native_module("fbq-downloader")]
fn native(registry: &mut Registry) {
    registry.module::<Downloader>();
    registry.module::<LocalFiles>();
}

/// Request options for starting an in-app download task.
#[derive(Debug, Clone, JsObject)]
pub struct EnqueueDownloadOptions {
    /// Download HTTP/HTTPS URL (without putting auth token in the query string).
    pub url: String,
    /// Optional Bearer authentication token sent in the `Authorization` header.
    pub auth_token: Option<String>,
    /// Suggested file name to save on disk (duplicates are auto-suffixed).
    pub file_name: String,
    /// Source name in FileBrowser Quantum.
    pub source: String,
    /// Remote file or directory path.
    pub remote_path: String,
    /// Display name of the connected server profile.
    pub server_name: String,
    /// Optional MIME type hint.
    pub mime_type: Option<String>,
    /// Optional expected file size in bytes.
    pub expected_size: Option<f64>,
}

/// Snapshot of a single download task.
#[derive(Debug, Clone, JsObject)]
pub struct DownloadTask {
    /// Unique task identifier.
    pub id: String,
    /// Local file name inside the downloads directory.
    pub file_name: String,
    /// Absolute path on local storage.
    pub local_path: String,
    /// Remote download URL.
    pub url: String,
    /// FileBrowser Quantum source name.
    pub source: String,
    /// Remote path in FileBrowser Quantum.
    pub remote_path: String,
    /// Display name of the server this task came from.
    pub server_name: String,
    /// Inferred or reported MIME type.
    pub mime_type: String,
    /// Current state: `"queued" | "downloading" | "paused" | "completed" | "failed" | "canceled"`.
    pub status: String,
    /// Number of bytes downloaded so far.
    pub downloaded_bytes: f64,
    /// Total file size in bytes, or `null` while unknown (e.g. streamed ZIP).
    #[prop(nullable)]
    pub total_bytes: Option<f64>,
    /// Current transfer rate in bytes per second.
    pub speed_bytes_per_sec: f64,
    /// Whether the server supports HTTP Range resumption.
    pub resumable: bool,
    /// Error message when `status` is `"failed"`.
    #[prop(nullable)]
    pub error: Option<String>,
    /// True if the task completed previously but the local file no longer exists on disk.
    pub file_missing: bool,
    /// Creation timestamp in Unix milliseconds.
    pub created_at: f64,
    /// Last update timestamp in Unix milliseconds.
    pub updated_at: f64,
    /// Completion timestamp in Unix milliseconds.
    #[prop(nullable)]
    pub completed_at: Option<f64>,
}

/// Storage statistics for the in-app downloads directory.
#[derive(Debug, Clone, JsObject)]
pub struct DownloadStorageStats {
    /// Absolute path to the app's downloads directory.
    pub downloads_dir: String,
    /// Number of completed downloaded files present on disk.
    pub completed_count: u32,
    /// Number of currently queued or downloading tasks.
    pub active_count: u32,
    /// Total bytes occupied on disk by downloaded and partial files.
    pub total_bytes: f64,
}

/// Result of a native file action (open, share).
#[derive(Debug, Clone, JsObject)]
pub struct DownloadActionResult {
    /// Whether the operation succeeded.
    pub ok: bool,
    /// Optional status detail or error message.
    #[prop(nullable)]
    pub message: Option<String>,
}

impl From<TaskSnapshot> for DownloadTask {
    fn from(snap: TaskSnapshot) -> Self {
        let r = snap.record;
        DownloadTask {
            id: r.id,
            file_name: r.file_name,
            local_path: r.local_path,
            url: r.url,
            source: r.source,
            remote_path: r.remote_path,
            server_name: r.server_name,
            mime_type: r.mime_type,
            status: r.status.as_str().to_owned(),
            downloaded_bytes: r.downloaded_bytes as f64,
            total_bytes: r.total_bytes.map(|v| v as f64),
            speed_bytes_per_sec: r.speed_bytes_per_sec as f64,
            resumable: r.resumable,
            error: r.error,
            file_missing: snap.file_missing,
            created_at: r.created_at as f64,
            updated_at: r.updated_at as f64,
            completed_at: r.completed_at.map(|v| v as f64),
        }
    }
}

impl From<StorageStatsData> for DownloadStorageStats {
    fn from(s: StorageStatsData) -> Self {
        DownloadStorageStats {
            downloads_dir: s.downloads_dir,
            completed_count: s.completed_count,
            active_count: s.active_count,
            total_bytes: s.total_bytes as f64,
        }
    }
}

/// Native streaming download manager for FileBrowser Quantum.
#[module]
pub struct Downloader;

#[module]
impl Downloader {
    /// Enqueues a new in-app download task and returns its initial snapshot.
    pub fn enqueue(
        sys: System,
        options: EnqueueDownloadOptions,
    ) -> Result<DownloadTask, JsError> {
        let eng = global_engine(sys.data_dir).map_err(JsError::Error)?;
        let expected = options
            .expected_size
            .filter(|v| v.is_finite() && *v > 0.0)
            .map(|v| v as u64);
        let snap = eng
            .enqueue(EnqueueParams {
                url: options.url,
                auth_token: options.auth_token,
                file_name: options.file_name,
                source: options.source,
                remote_path: options.remote_path,
                server_name: options.server_name,
                mime_type: options
                    .mime_type
                    .unwrap_or_else(|| "application/octet-stream".to_owned()),
                expected_size: expected,
            })
            .map_err(JsError::Error)?;
        Ok(snap.into())
    }

    /// Returns all download tasks sorted newest-first.
    pub fn list(sys: System) -> Result<Vec<DownloadTask>, JsError> {
        let eng = global_engine(sys.data_dir).map_err(JsError::Error)?;
        Ok(eng.list().into_iter().map(DownloadTask::from).collect())
    }

    /// Pauses an active or queued download task.
    pub fn pause(sys: System, id: String) -> Result<bool, JsError> {
        let eng = global_engine(sys.data_dir).map_err(JsError::Error)?;
        eng.pause(&id).map_err(JsError::Error)
    }

    /// Resumes or retries a paused, failed, or canceled task (optionally refreshing the auth token).
    pub fn resume(
        sys: System,
        id: String,
        auth_token: Option<String>,
    ) -> Result<bool, JsError> {
        let eng = global_engine(sys.data_dir).map_err(JsError::Error)?;
        eng.resume(&id, auth_token).map_err(JsError::Error)
    }

    /// Cancels an active, queued, or paused download and removes its partial file.
    pub fn cancel(sys: System, id: String) -> Result<bool, JsError> {
        let eng = global_engine(sys.data_dir).map_err(JsError::Error)?;
        eng.cancel(&id).map_err(JsError::Error)
    }

    /// Pauses all queued and active downloads.
    pub fn pause_all(sys: System) -> Result<u32, JsError> {
        let eng = global_engine(sys.data_dir).map_err(JsError::Error)?;
        Ok(eng.pause_all())
    }

    /// Resumes all paused and failed downloads.
    pub fn resume_all(sys: System, auth_token: Option<String>) -> Result<u32, JsError> {
        let eng = global_engine(sys.data_dir).map_err(JsError::Error)?;
        Ok(eng.resume_all(auth_token))
    }

    /// Deletes a single download record and optionally removes its local file from disk.
    pub fn remove(sys: System, id: String, delete_file: bool) -> Result<bool, JsError> {
        let eng = global_engine(sys.data_dir).map_err(JsError::Error)?;
        eng.remove(&id, delete_file).map_err(JsError::Error)
    }

    /// Deletes multiple download records and optionally removes their local files from disk.
    pub fn remove_batch(
        sys: System,
        ids: Vec<String>,
        delete_files: bool,
    ) -> Result<u32, JsError> {
        let eng = global_engine(sys.data_dir).map_err(JsError::Error)?;
        Ok(eng.remove_batch(&ids, delete_files))
    }

    /// Clears all completed and canceled records, optionally deleting their local files.
    pub fn clear_completed(sys: System, delete_files: bool) -> Result<u32, JsError> {
        let eng = global_engine(sys.data_dir).map_err(JsError::Error)?;
        Ok(eng.clear_completed(delete_files))
    }

    /// Sets the maximum number of concurrent download workers (clamped to 1..=10).
    pub fn set_max_concurrent(sys: System, count: u32) -> Result<(), JsError> {
        let eng = global_engine(sys.data_dir).map_err(JsError::Error)?;
        eng.set_max_concurrent(count as usize);
        Ok(())
    }

    /// Returns storage usage stats for the app's downloads directory.
    pub fn storage_stats(sys: System) -> Result<DownloadStorageStats, JsError> {
        let eng = global_engine(sys.data_dir).map_err(JsError::Error)?;
        Ok(eng.storage_stats().into())
    }

    /// Reads a completed text file from local storage for offline in-app preview.
    pub fn read_text_file(
        sys: System,
        id: String,
        max_bytes: Option<u32>,
    ) -> Result<String, JsError> {
        let eng = global_engine(sys.data_dir).map_err(JsError::Error)?;
        let limit = max_bytes.unwrap_or(2 * 1024 * 1024) as usize;
        eng.read_text_file(&id, limit).map_err(JsError::Error)
    }

    /// Opens a completed downloaded file with an external system application.
    pub fn open_file(sys: System, id: String) -> Result<DownloadActionResult, JsError> {
        let eng = global_engine(sys.data_dir).map_err(JsError::Error)?;
        match eng.open_file(&id) {
            Ok(()) => Ok(DownloadActionResult {
                ok: true,
                message: None,
            }),
            Err(msg) => Ok(DownloadActionResult {
                ok: false,
                message: Some(msg),
            }),
        }
    }

    /// Shares a completed downloaded file via the system share sheet. Resolves once the
    /// chooser has been launched from the app's UI thread (or with a failure message).
    pub fn share_file(sys: System, id: String) -> Later<DownloadActionResult> {
        let data_dir = sys.data_dir;
        Later::new(async move {
            let resolved = global_engine(data_dir).and_then(|eng| eng.shareable_file(&id));
            let (path, mime_hint) = match resolved {
                Ok(pair) => pair,
                Err(msg) => {
                    return Ok::<_, JsError>(DownloadActionResult {
                        ok: false,
                        message: Some(msg),
                    });
                }
            };

            #[cfg(target_os = "android")]
            let outcome: Result<(), String> =
                match run_on_main_thread(move || android::share_file(&path, &mime_hint)).await {
                    Ok(inner) => inner,
                    Err(err) => Err(format!("无法打开系统分享面板：{err}")),
                };

            #[cfg(not(target_os = "android"))]
            let outcome: Result<(), String> = {
                let _ = (path, mime_hint);
                Err("系统分享仅支持在 Android 设备上运行".to_owned())
            };

            Ok::<_, JsError>(match outcome {
                Ok(()) => DownloadActionResult {
                    ok: true,
                    message: None,
                },
                Err(msg) => DownloadActionResult {
                    ok: false,
                    message: Some(msg),
                },
            })
        })
    }
}

/// Metadata for a local file path (such as a file copied by Android's share sheet).
#[derive(Debug, Clone, JsObject)]
pub struct LocalFileStat {
    /// Whether the path exists on disk.
    pub exists: bool,
    /// Whether the path is a regular file.
    pub is_file: bool,
    /// File size in bytes (0 when missing).
    pub size: f64,
}

/// Options for streaming a local file to a FileBrowser Quantum upload endpoint.
#[derive(Debug, Clone, JsObject)]
pub struct UploadLocalFileOptions {
    /// Absolute local filesystem path.
    pub local_path: String,
    /// Full HTTP/HTTPS upload URL.
    pub url: String,
    /// Optional Bearer token for the `Authorization` header.
    pub auth_token: Option<String>,
    /// Optional MIME type for the `Content-Type` header.
    pub content_type: Option<String>,
    /// Optional task key for querying live byte progress via `upload_progress`.
    pub progress_id: Option<String>,
}

/// Result of a native streaming local-file upload.
#[derive(Debug, Clone, JsObject)]
pub struct LocalUploadResult {
    /// Whether the server accepted the upload (HTTP 2xx).
    pub ok: bool,
    /// HTTP status code (0 for local I/O or network errors).
    pub status: u32,
    /// Error detail when `ok` is false.
    #[prop(nullable)]
    pub message: Option<String>,
}

/// Options for preparing a cached local copy for native video/audio playback.
#[derive(Debug, Clone, JsObject)]
pub struct PreparePlayableMediaOptions {
    /// Full HTTP/HTTPS download URL (auth goes in `auth_token`, not the query string).
    pub url: String,
    /// Optional Bearer token for the `Authorization` header.
    pub auth_token: Option<String>,
    /// Stable cache key (typically source + remote path).
    pub cache_key: String,
    /// Original file name, used only to preserve a safe file extension.
    pub file_name: String,
}

/// Result of preparing a local playable media copy in the app cache.
#[derive(Debug, Clone, JsObject)]
pub struct PlayableMediaResult {
    /// Whether the local copy is ready for playback.
    pub ok: bool,
    /// `file://` URL to pass to the native player when `ok` is true.
    #[prop(nullable)]
    pub file_url: Option<String>,
    /// Number of non-zero `ctts` flags fields normalized to 0 in the local copy.
    pub patched_count: u32,
    /// Error detail when `ok` is false.
    #[prop(nullable)]
    pub message: Option<String>,
}

/// Options for fetching a server-generated thumbnail with Bearer auth into the local cache.
#[derive(Debug, Clone, JsObject)]
pub struct FetchThumbnailOptions {
    /// Full HTTP/HTTPS preview URL (auth goes in `auth_token`, never in the query string).
    pub url: String,
    /// Optional Bearer token sent in the `Authorization` header.
    pub auth_token: Option<String>,
    /// Stable cache key (include source, path, size, and modified time so edits invalidate it).
    pub cache_key: String,
}

/// Result of fetching or reading a cached thumbnail from local disk.
#[derive(Debug, Clone, JsObject)]
pub struct ThumbnailResult {
    /// Whether a valid local image file is available.
    pub ok: bool,
    /// `file://` URL to pass to `<Image>` when `ok` is true.
    #[prop(nullable)]
    pub file_url: Option<String>,
    /// True when served from an existing disk cache entry without a network request.
    pub from_cache: bool,
    /// Error detail when `ok` is false.
    #[prop(nullable)]
    pub message: Option<String>,
}

/// Native local-file stat and streaming HTTP upload helpers for incoming shared files.
#[module]
pub struct LocalFiles;

#[module]
impl LocalFiles {
    /// Returns existence and byte size for a local filesystem path.
    pub fn stat_file(path: String) -> LocalFileStat {
        let st = stat_local_file(&path);
        LocalFileStat {
            exists: st.exists,
            is_file: st.is_file,
            size: st.size as f64,
        }
    }

    /// Streams a local file directly to an HTTP POST upload endpoint off the UI thread.
    pub fn upload_file(options: UploadLocalFileOptions) -> Later<LocalUploadResult> {
        let req = LocalUploadRequest {
            local_path: options.local_path,
            url: options.url,
            auth_token: options.auth_token,
            content_type: options
                .content_type
                .unwrap_or_else(|| "application/octet-stream".to_owned()),
            progress_id: options.progress_id,
        };
        Later::new(async move {
            let outcome = upload_local_file_async(req).await;
            Ok::<_, JsError>(LocalUploadResult {
                ok: outcome.ok,
                status: outcome.status as u32,
                message: outcome.message,
            })
        })
    }

    /// Returns bytes sent so far for an active native upload, or -1 when not running.
    pub fn upload_progress(progress_id: String) -> f64 {
        upload_progress_bytes(&progress_id)
            .map(|b| b as f64)
            .unwrap_or(-1.0)
    }

    /// Downloads a remote video into the app cache off the UI thread and zeroes non-compliant
    /// `ctts` flags in the local copy so Android's MPEG4 extractor can read it. Never modifies
    /// the remote file. Reuses an already prepared cache file when present.
    pub fn prepare_playable_media(
        sys: System,
        options: PreparePlayableMediaOptions,
    ) -> Later<PlayableMediaResult> {
        let base_dir = sys.paths.cache_dir.or(sys.data_dir);
        let req = PreviewMediaRequest {
            url: options.url,
            auth_token: options.auth_token,
            cache_key: options.cache_key,
            file_name: options.file_name,
        };
        Later::new(async move {
            let outcome = prepare_playable_media_async(base_dir, req).await;
            Ok::<_, JsError>(PlayableMediaResult {
                ok: outcome.ok,
                file_url: outcome.file_url,
                patched_count: outcome.patched_ctts,
                message: outcome.message,
            })
        })
    }

    /// Fetches a server preview thumbnail with `Authorization: Bearer` into the app cache and
    /// returns a `file://` URL for `<Image>`. At most 3 network fetches run concurrently so
    /// scrolling a video folder does not saturate the server's FFmpeg worker slots.
    pub fn fetch_thumbnail(
        sys: System,
        options: FetchThumbnailOptions,
    ) -> Later<ThumbnailResult> {
        let base_dir = sys.paths.cache_dir.or(sys.data_dir);
        let req = ThumbnailRequest {
            url: options.url,
            auth_token: options.auth_token,
            cache_key: options.cache_key,
        };
        Later::new(async move {
            let outcome = fetch_thumbnail_async(base_dir, req).await;
            Ok::<_, JsError>(ThumbnailResult {
                ok: outcome.ok,
                file_url: outcome.file_url,
                from_cache: outcome.from_cache,
                message: outcome.message,
            })
        })
    }
}
