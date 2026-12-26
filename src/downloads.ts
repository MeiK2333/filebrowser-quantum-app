import { batch, computed, signal } from "nsh";
import {
  Downloader,
  type DownloadActionResult,
  type DownloadStorageStats,
  type DownloadTask,
} from "fbq-downloader";
import type { FileBrowserClient } from "./api";
import type { ResourceItem } from "./types";
import { showToast } from "./ui";
import { isDirItem, joinPath } from "./utils";

const POLL_INTERVAL_MS = 250;

const _tasks = signal<DownloadTask[]>([]);
const _storageStats = signal<DownloadStorageStats | null>(null);

let pollTimer: number | undefined;
let prevStatusById = new Map<string, string>();
let hydratedOnce = false;

/** Reactive list of all in-app download tasks (newest first). */
export const downloadTasks = () => _tasks();

/** Reactive storage statistics for the app-scoped downloads directory. */
export const downloadStorageStats = () => _storageStats();

/** Count of currently queued or actively downloading tasks. */
export const activeDownloadCount = computed(
  () => _tasks().filter((t) => t.status === "queued" || t.status === "downloading").length,
);

/** Count of completed downloads present in the list. */
export const completedDownloadCount = computed(
  () => _tasks().filter((t) => t.status === "completed").length,
);

function stopPolling(): void {
  if (pollTimer !== undefined) {
    clearInterval(pollTimer);
    pollTimer = undefined;
  }
}

function ensurePolling(hasActive: boolean): void {
  if (hasActive && pollTimer === undefined) {
    pollTimer = setInterval(() => {
      refreshDownloads();
    }, POLL_INTERVAL_MS);
  } else if (!hasActive) {
    stopPolling();
  }
}

/** Pulls the latest task snapshots and storage stats from the native Rust downloader. */
export function refreshDownloads(): DownloadTask[] {
  try {
    const next = Downloader.list();
    const stats = Downloader.storageStats();

    if (hydratedOnce) {
      for (const task of next) {
        const prev = prevStatusById.get(task.id);
        if (prev && (prev === "queued" || prev === "downloading")) {
          if (task.status === "completed") {
            showToast(`下载完成：${task.fileName}`, "success");
          } else if (task.status === "failed") {
            showToast(`下载失败：${task.fileName}`, "error");
          }
        }
      }
    }

    const nextMap = new Map<string, string>();
    let hasActive = false;
    for (const t of next) {
      nextMap.set(t.id, t.status);
      if (t.status === "queued" || t.status === "downloading") {
        hasActive = true;
      }
    }
    prevStatusById = nextMap;
    hydratedOnce = true;

    batch(() => {
      _tasks.set(next);
      _storageStats.set(stats);
    });

    ensurePolling(hasActive);
    return next;
  } catch {
    stopPolling();
    return _tasks();
  }
}

/** Stops background polling (e.g. during cleanup). */
export function disposeDownloadPolling(): void {
  stopPolling();
}

/** Updates the maximum concurrent download workers in the native engine. */
export function applyMaxConcurrentDownloads(count: number): void {
  const clamped = Math.max(1, Math.min(4, Math.round(count) || 2));
  try {
    Downloader.setMaxConcurrent(clamped);
  } catch {
    // ignore if native module unavailable
  }
}

/** Converts an absolute local file path (Android/POSIX or Windows) into a `file://` URL. */
export function toLocalFileUrl(localPath: string): string {
  const normalized = localPath.replace(/\\/g, "/");
  const segments = normalized.split("/").map((seg, idx) => {
    // Keep Windows drive letter like `C:` unencoded
    if (idx === 0 && /^[a-zA-Z]:$/.test(seg)) return seg;
    return encodeURIComponent(seg);
  });
  const joined = segments.join("/");
  return joined.startsWith("/") ? `file://${joined}` : `file:///${joined}`;
}

/** Builds a clean default filename for single-file, directory, or multi-item downloads. */
export function buildDownloadFileName(items: ResourceItem[]): string {
  if (items.length === 1) {
    const first = items[0];
    return isDirItem(first) ? `${first.name}.zip` : first.name;
  }
  const lead = items[0]?.name || "files";
  return `${lead}等${items.length}项.zip`;
}

/**
 * Enqueues one or more FileBrowser Quantum items for in-app downloading.
 * Prevents accidental duplicate queuing of an identical already-active remote path.
 */
export function enqueueResourcesDownload(params: {
  client: FileBrowserClient;
  serverName: string;
  source: string;
  currentPath: string;
  items: ResourceItem[];
}): DownloadTask | null {
  const { client, serverName, source, currentPath, items } = params;
  if (items.length === 0) return null;

  const paths = items.map((item) =>
    item.path ? item.path : joinPath(currentPath, item.name),
  );
  const remotePathLabel =
    paths.length === 1 ? paths[0] : `${currentPath} (${paths.length} 项)`;
  const fileName = buildDownloadFileName(items);

  const existingActive = _tasks().find(
    (t) =>
      (t.status === "queued" || t.status === "downloading") &&
      t.source === source &&
      t.remotePath === remotePathLabel,
  );
  if (existingActive) {
    showToast(`已在下载队列中：${existingActive.fileName}`, "warning");
    return existingActive;
  }

  const singleFile = items.length === 1 && !isDirItem(items[0]);
  const url = client.downloadRequestUrl(source, paths, "zip");

  try {
    const task = Downloader.enqueue({
      url,
      authToken: client.token || null,
      fileName,
      source,
      remotePath: remotePathLabel,
      serverName,
      mimeType: singleFile ? items[0].type || "application/octet-stream" : "application/zip",
      expectedSize: singleFile && items[0].size > 0 ? items[0].size : null,
    });
    refreshDownloads();
    showToast(`已加入下载队列：${task.fileName}`, "default");
    return task;
  } catch (err) {
    showToast(
      `创建下载任务失败：${err instanceof Error ? err.message : String(err)}`,
      "error",
    );
    return null;
  }
}

export function pauseDownload(id: string): boolean {
  const ok = Downloader.pause(id);
  refreshDownloads();
  return ok;
}

export function resumeDownload(id: string, authToken?: string | null): boolean {
  const ok = Downloader.resume(id, authToken ?? null);
  refreshDownloads();
  return ok;
}

export function cancelDownload(id: string): boolean {
  const ok = Downloader.cancel(id);
  refreshDownloads();
  return ok;
}

export function pauseAllDownloads(): number {
  const count = Downloader.pauseAll();
  refreshDownloads();
  return count;
}

export function resumeAllDownloads(authToken?: string | null): number {
  const count = Downloader.resumeAll(authToken ?? null);
  refreshDownloads();
  return count;
}

export function removeDownload(id: string, deleteFile: boolean): boolean {
  const ok = Downloader.remove(id, deleteFile);
  refreshDownloads();
  return ok;
}

export function removeDownloadsBatch(ids: string[], deleteFiles: boolean): number {
  const count = Downloader.removeBatch(ids, deleteFiles);
  refreshDownloads();
  return count;
}

export function clearCompletedDownloads(deleteFiles: boolean): number {
  const count = Downloader.clearCompleted(deleteFiles);
  refreshDownloads();
  return count;
}

export function readDownloadedText(id: string, maxBytes = 2 * 1024 * 1024): string {
  return Downloader.readTextFile(id, maxBytes);
}

export function openDownloadedExternally(id: string): DownloadActionResult {
  return Downloader.openFile(id);
}

export function shareDownloadedFile(id: string): DownloadActionResult {
  return Downloader.shareFile(id);
}

export function exportDownloadedFile(id: string): DownloadActionResult {
  const res = Downloader.exportToPublicDownloads(id);
  if (res.ok) {
    refreshDownloads();
  }
  return res;
}
