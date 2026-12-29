import { batch, computed, effect, lifecycle, signal, untracked } from "nsh";
import {
  Downloader,
  LocalFiles,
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

type TasksListener = () => void;
const taskListeners = new Set<TasksListener>();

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
    for (const listener of [...taskListeners]) {
      try {
        listener();
      } catch {
        // Keep polling alive even if a listener throws.
      }
    }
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
  const clamped = Math.max(1, Math.min(10, Math.round(count) || 2));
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

export async function shareDownloadedFile(id: string): Promise<DownloadActionResult> {
  try {
    return await Downloader.shareFile(id);
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Outcome of sharing remote items as an actual local file. */
export interface RemoteFileShareResult {
  ok: boolean;
  /** True when the caller aborted the wait or the backing download was canceled. */
  canceled?: boolean;
  /** Reason shown by the caller when `ok` is false and no toast was already shown. */
  message?: string;
  /** Download task that supplied the shared file, when one was used. */
  taskId?: string;
}

export interface ShareRemoteFileOptions {
  /** Stops waiting and suppresses opening the share sheet (temporary share downloads are removed). */
  signal?: AbortSignal;
  /** Maximum time to wait for download completion in ms (default 15 minutes; 0 disables). */
  timeoutMs?: number;
}

const DEFAULT_SHARE_WAIT_TIMEOUT_MS = 15 * 60 * 1000;
const pendingRemoteShares = new Set<string>();
/** Downloads created only to back a remote share; removed once sharing ends. */
const temporaryShareTaskIds = new Set<string>();
/** Successful temp shares waiting for the app to return from the share sheet (`true` once it left). */
const deferredShareCleanups = new Map<string, boolean>();
let shareCleanupWatcherStarted = false;

/** Deletes a temporary share download, its file, and its download record. */
function cleanupTemporaryShareTask(taskId: string): void {
  deferredShareCleanups.delete(taskId);
  if (!temporaryShareTaskIds.delete(taskId)) return;
  try {
    removeDownload(taskId, true);
  } catch {
    // Best-effort cleanup; the shared result should not be masked by a failed removal.
  }
}

/** Removes a task on the next return to the foreground after its share sheet opened. */
function deferTemporaryShareCleanup(taskId: string): void {
  if (!shareCleanupWatcherStarted) {
    shareCleanupWatcherStarted = true;
    effect(() => {
      const state = lifecycle();
      if (state !== "active") {
        for (const id of deferredShareCleanups.keys()) {
          deferredShareCleanups.set(id, true);
        }
        return;
      }
      for (const [id, leftApp] of [...deferredShareCleanups]) {
        if (leftApp) untracked(() => cleanupTemporaryShareTask(id));
      }
    });
  }
  deferredShareCleanups.set(taskId, lifecycle() !== "active");
}

/** True when the task's completed local file is still present on disk. */
function localTaskFileReady(task: DownloadTask): boolean {
  if (task.status !== "completed" || task.fileMissing) return false;
  try {
    return LocalFiles.statFile(task.localPath).isFile;
  } catch {
    // Fall back to the engine's `fileMissing` flag when native stat is unavailable.
    return true;
  }
}

/**
 * Shares remote items to other apps as an actual file via the system share sheet.
 * Reuses a matching completed local download when its size still matches, otherwise
 * enqueues (or joins) a download and opens the share sheet once it finishes. Downloads
 * created solely for sharing are temporary and removed after sharing ends.
 */
export function shareRemoteResourceAsFile(
  params: {
    client: FileBrowserClient;
    serverName: string;
    source: string;
    currentPath: string;
    items: ResourceItem[];
  },
  options: ShareRemoteFileOptions = {},
): Promise<RemoteFileShareResult> {
  const { source, currentPath, items } = params;
  if (items.length === 0) {
    return Promise.resolve({ ok: false, message: "没有可分享的文件" });
  }
  if (options.signal?.aborted) {
    return Promise.resolve({ ok: false, canceled: true });
  }

  const paths = items.map((item) =>
    item.path ? item.path : joinPath(currentPath, item.name),
  );
  const remotePath =
    paths.length === 1 ? paths[0] : `${currentPath} (${paths.length} 项)`;
  const shareKey = `${source}\n${remotePath}`;

  if (pendingRemoteShares.has(shareKey)) {
    return Promise.resolve({
      ok: false,
      canceled: true,
      message: "该文件正在准备分享，请稍候",
    });
  }

  refreshDownloads();

  const singleFile = items.length === 1 && !isDirItem(items[0]);
  const localTask = _tasks().find(
    (t) =>
      t.source === source &&
      t.remotePath === remotePath &&
      !temporaryShareTaskIds.has(t.id) &&
      localTaskFileReady(t) &&
      (!singleFile ||
        t.totalBytes === null ||
        items[0].size <= 0 ||
        t.totalBytes === items[0].size),
  );
  if (localTask) {
    pendingRemoteShares.add(shareKey);
    return shareDownloadedFile(localTask.id)
      .then((res) => ({
        ok: res.ok,
        message: res.message ?? undefined,
        taskId: localTask.id,
      }))
      .finally(() => {
        pendingRemoteShares.delete(shareKey);
      });
  }

  pendingRemoteShares.add(shareKey);

  const existingIds = new Set(_tasks().map((t) => t.id));
  const task = enqueueResourcesDownload(params);
  if (!task) {
    pendingRemoteShares.delete(shareKey);
    // `enqueueResourcesDownload` already toasted the failure reason.
    return Promise.resolve({ ok: false });
  }
  const temporary = !existingIds.has(task.id);
  if (temporary) temporaryShareTaskIds.add(task.id);

  if (task.status !== "completed") {
    showToast("文件下载完成后将自动打开分享面板", "default", 3600);
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_SHARE_WAIT_TIMEOUT_MS;

  return new Promise<RemoteFileShareResult>((resolve) => {
    let settled = false;
    let timer: number | undefined;

    const detach = () => {
      if (timer !== undefined) clearTimeout(timer);
      taskListeners.delete(check);
      options.signal?.removeEventListener("abort", onAbort);
    };

    const finish = (result: RemoteFileShareResult) => {
      if (settled) return;
      settled = true;
      detach();
      pendingRemoteShares.delete(shareKey);
      if (temporary) cleanupTemporaryShareTask(task.id);
      resolve(result);
    };

    const onAbort = () => {
      finish({ ok: false, canceled: true, taskId: task.id });
    };

    const check = () => {
      if (settled) return;
      if (options.signal?.aborted) {
        onAbort();
        return;
      }
      const current = _tasks().find((t) => t.id === task.id);
      if (!current) {
        finish({
          ok: false,
          message: "下载任务已被移除，无法分享该文件",
          taskId: task.id,
        });
        return;
      }
      if (current.status === "completed") {
        if (!localTaskFileReady(current)) {
          finish({
            ok: false,
            message: "下载完成的本地文件不存在，无法分享",
            taskId: current.id,
          });
          return;
        }
        settled = true;
        detach();
        void shareDownloadedFile(current.id).then((res) => {
          pendingRemoteShares.delete(shareKey);
          if (temporary) {
            if (res.ok) deferTemporaryShareCleanup(current.id);
            else cleanupTemporaryShareTask(current.id);
          }
          resolve({
            ok: res.ok,
            message: res.message ?? undefined,
            taskId: current.id,
          });
        });
        return;
      }
      if (current.status === "canceled") {
        finish({ ok: false, canceled: true, taskId: current.id });
        return;
      }
      if (current.status === "failed") {
        // `refreshDownloads` already toasted a generic failure; only add specific detail.
        finish({
          ok: false,
          message: current.error ? `下载失败：${current.error}` : undefined,
          taskId: current.id,
        });
      }
    };

    taskListeners.add(check);
    options.signal?.addEventListener("abort", onAbort);
    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timer = setTimeout(() => {
        finish({
          ok: false,
          message: "等待下载完成超时，请重试",
          taskId: task.id,
        });
      }, timeoutMs);
    }
    check();
  });
}
