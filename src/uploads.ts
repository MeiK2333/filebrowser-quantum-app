import { LocalFiles } from "fbq-downloader";
import { computed, signal } from "nsh";
import { ApiError, type FileBrowserClient } from "./api";
import { showToast } from "./ui";
import { joinPath } from "./utils";

export type UploadTaskStatus = "queued" | "uploading" | "completed" | "failed";

export interface UploadTask {
  id: string;
  fileName: string;
  size: number;
  mimeType: string;
  source: string;
  remotePath: string;
  serverName: string;
  status: UploadTaskStatus;
  uploadedBytes?: number;
  error?: string;
  createdAt: number;
  completedAt?: number;
  retryable: boolean;
}

type RetrySource =
  | { kind: "picker"; file: File }
  | { kind: "local"; localPath: string; overwrite: boolean };

const _uploadTasks = signal<UploadTask[]>([]);
const _retrySources = new Map<string, RetrySource>();
let nextUploadSeq = 1;
const UPLOAD_PROGRESS_POLL_MS = 250;

/** Reactive list of all in-session upload tasks (newest first). */
export const uploadTasks = () => _uploadTasks();

/** Count of currently queued or actively uploading tasks. */
export const activeUploadCount = computed(
  () => _uploadTasks().filter((t) => t.status === "queued" || t.status === "uploading").length,
);

/** Count of completed uploads in the list. */
export const completedUploadCount = computed(
  () => _uploadTasks().filter((t) => t.status === "completed").length,
);

function updateTask(id: string, patch: Partial<UploadTask>): void {
  _uploadTasks.update((list) =>
    list.map((t) => (t.id === id ? { ...t, ...patch } : t)),
  );
}

/** Polls native local-file upload byte counters until the returned stop function is called. */
function startLocalUploadProgressPolling(id: string, size: number): () => void {
  const timer = setInterval(() => {
    try {
      const bytes = LocalFiles.uploadProgress(id);
      if (bytes >= 0) {
        updateTask(id, { uploadedBytes: size > 0 ? Math.min(bytes, size) : bytes });
      }
    } catch {
      // Ignore transient native module errors while polling progress
    }
  }, UPLOAD_PROGRESS_POLL_MS);
  return () => clearInterval(timer);
}

/**
 * Enqueues and uploads one or more picked files sequentially while keeping
 * reactive upload task records visible in the Uploads tab.
 */
export async function runPickerUploads(params: {
  client: FileBrowserClient;
  serverName: string;
  source: string;
  dirPath: string;
  files: { name: string; file: File }[];
  onAuthExpired: (reason: string) => void;
  onDirectoryMutated?: () => Promise<void> | void;
}): Promise<void> {
  const { client, serverName, source, dirPath, files, onAuthExpired, onDirectoryMutated } = params;
  if (files.length === 0) return;

  const now = Date.now();
  const created: { task: UploadTask; file: File }[] = files.map((entry) => {
    const id = `up_${now}_${nextUploadSeq++}`;
    const remotePath = joinPath(dirPath, entry.name);
    const task: UploadTask = {
      id,
      fileName: entry.name,
      size: entry.file.size ?? 0,
      mimeType: entry.file.type || "application/octet-stream",
      source,
      remotePath,
      serverName,
      status: "queued",
      createdAt: now,
      retryable: true,
    };
    _retrySources.set(id, { kind: "picker", file: entry.file });
    return { task, file: entry.file };
  });

  _uploadTasks.update((prev) => [...created.map((c) => c.task).reverse(), ...prev]);

  let okCount = 0;
  let failCount = 0;

  for (let i = 0; i < created.length; i++) {
    const { task, file } = created[i];
    updateTask(task.id, { status: "uploading", uploadedBytes: 0, error: undefined });
    try {
      await client.uploadFile(task.source, task.remotePath, file, {
        override: true,
        contentType: task.mimeType,
        onUploadProgress: (loaded) =>
          updateTask(task.id, {
            uploadedBytes: task.size > 0 ? Math.min(loaded, task.size) : loaded,
          }),
      });
      okCount += 1;
      _retrySources.delete(task.id);
      updateTask(task.id, {
        status: "completed",
        uploadedBytes: task.size,
        completedAt: Date.now(),
        retryable: false,
      });
    } catch (err) {
      failCount += 1;
      if (err instanceof ApiError && err.status === 401) {
        updateTask(task.id, { status: "failed", error: "登录会话已过期" });
        // Mark remaining queued items as failed
        for (let j = i + 1; j < created.length; j++) {
          updateTask(created[j].task.id, { status: "failed", error: "登录会话已过期" });
        }
        onAuthExpired("登录会话已过期，请重新登录。");
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      updateTask(task.id, { status: "failed", error: msg || "上传失败" });
    }
  }

  if (failCount === 0) {
    showToast(`已上传 ${okCount} 个文件`, "success");
  } else {
    showToast(`上传完成：${okCount} 个已上传，${failCount} 个失败`, "warning");
  }

  if (okCount > 0 && onDirectoryMutated) {
    await onDirectoryMutated();
  }
}

export interface SharedUploadBatchResult {
  okCount: number;
  failCount: number;
  lastError: string;
  authExpired: boolean;
}

/**
 * Enqueues and streams externally shared local files via `LocalFiles.uploadFile`
 * while tracking every task in the Uploads tab (including retry support).
 */
export async function runSharedFileUploads(params: {
  client: FileBrowserClient;
  serverName: string;
  source: string;
  dirPath: string;
  overwrite: boolean;
  files: { path: string; name: string; size: number | null; mimeType: string }[];
  onFileProgress?: (index: number, total: number, name: string) => void;
  onFileSuccess?: (localPath: string) => void;
  onAuthExpired: (reason: string) => void;
}): Promise<SharedUploadBatchResult> {
  const {
    client,
    serverName,
    source,
    dirPath,
    overwrite,
    files,
    onFileProgress,
    onFileSuccess,
    onAuthExpired,
  } = params;
  if (files.length === 0) {
    return { okCount: 0, failCount: 0, lastError: "", authExpired: false };
  }

  const now = Date.now();
  const created = files.map((entry) => {
    const id = `up_${now}_${nextUploadSeq++}`;
    const remotePath = joinPath(dirPath, entry.name);
    const task: UploadTask = {
      id,
      fileName: entry.name,
      size: entry.size ?? 0,
      mimeType: entry.mimeType || "application/octet-stream",
      source,
      remotePath,
      serverName,
      status: "queued",
      createdAt: now,
      retryable: true,
    };
    _retrySources.set(id, { kind: "local", localPath: entry.path, overwrite });
    return { task, entry };
  });

  _uploadTasks.update((prev) => [...created.map((c) => c.task).reverse(), ...prev]);

  let okCount = 0;
  let failCount = 0;
  let lastError = "";

  for (let i = 0; i < created.length; i++) {
    const { task, entry } = created[i];
    onFileProgress?.(i, created.length, entry.name);
    updateTask(task.id, { status: "uploading", uploadedBytes: 0, error: undefined });
    try {
      const url = client.uploadUrl(task.source, task.remotePath, overwrite);
      const stopProgress = startLocalUploadProgressPolling(task.id, task.size);
      let res: Awaited<ReturnType<typeof LocalFiles.uploadFile>>;
      try {
        res = await LocalFiles.uploadFile({
          localPath: entry.path,
          url,
          authToken: client.token || undefined,
          contentType: task.mimeType,
          progressId: task.id,
        });
      } finally {
        stopProgress();
      }
      if (res.ok) {
        okCount += 1;
        _retrySources.delete(task.id);
        updateTask(task.id, {
          status: "completed",
          uploadedBytes: task.size,
          completedAt: Date.now(),
          retryable: false,
        });
        onFileSuccess?.(entry.path);
      } else if (res.status === 401) {
        updateTask(task.id, { status: "failed", error: "登录会话已过期" });
        for (let j = i + 1; j < created.length; j++) {
          updateTask(created[j].task.id, { status: "failed", error: "登录会话已过期" });
        }
        onAuthExpired("登录会话已过期，请重新登录。");
        return { okCount, failCount: failCount + 1, lastError: "登录会话已过期", authExpired: true };
      } else {
        failCount += 1;
        lastError = res.message || `HTTP ${res.status}`;
        updateTask(task.id, { status: "failed", error: lastError });
      }
    } catch (err) {
      failCount += 1;
      lastError = err instanceof Error ? err.message : String(err);
      updateTask(task.id, { status: "failed", error: lastError || "上传失败" });
    }
  }

  return { okCount, failCount, lastError, authExpired: false };
}

/** Retries a failed upload task if its original File handle or local path is still available. */
export async function retryUploadTask(params: {
  id: string;
  client: FileBrowserClient;
  notify?: boolean;
  onAuthExpired: (reason: string) => void;
  onDirectoryMutated?: () => Promise<void> | void;
}): Promise<"completed" | "failed" | "authExpired" | "skipped"> {
  const { id, client, notify = true, onAuthExpired, onDirectoryMutated } = params;
  const task = _uploadTasks().find((t) => t.id === id);
  const src = _retrySources.get(id);
  if (!task || !src) {
    if (notify) showToast("无法重试该上传任务，请重新选择文件", "warning");
    return "skipped";
  }

  updateTask(id, { status: "uploading", uploadedBytes: 0, error: undefined });
  try {
    if (src.kind === "picker") {
      await client.uploadFile(task.source, task.remotePath, src.file, {
        override: true,
        contentType: task.mimeType,
        onUploadProgress: (loaded) =>
          updateTask(id, {
            uploadedBytes: task.size > 0 ? Math.min(loaded, task.size) : loaded,
          }),
      });
    } else {
      const url = client.uploadUrl(task.source, task.remotePath, src.overwrite);
      const stopProgress = startLocalUploadProgressPolling(id, task.size);
      let res: Awaited<ReturnType<typeof LocalFiles.uploadFile>>;
      try {
        res = await LocalFiles.uploadFile({
          localPath: src.localPath,
          url,
          authToken: client.token || undefined,
          contentType: task.mimeType,
          progressId: id,
        });
      } finally {
        stopProgress();
      }
      if (!res.ok) {
        if (res.status === 401) {
          throw new ApiError(401, "登录会话已过期");
        }
        throw new Error(res.message || `HTTP ${res.status}`);
      }
    }
    _retrySources.delete(id);
    updateTask(id, {
      status: "completed",
      uploadedBytes: task.size,
      completedAt: Date.now(),
      retryable: false,
    });
    if (notify) showToast(`已上传 ${task.fileName}`, "success");
    if (onDirectoryMutated) {
      await onDirectoryMutated();
    }
    return "completed";
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      updateTask(id, { status: "failed", error: "登录会话已过期" });
      onAuthExpired("登录会话已过期，请重新登录。");
      return "authExpired";
    }
    const msg = err instanceof Error ? err.message : String(err);
    updateTask(id, { status: "failed", error: msg || "上传失败" });
    if (notify) showToast(`重试上传失败：${msg}`, "error");
    return "failed";
  }
}

/** Removes a single upload task record. */
export function removeUploadTask(id: string): void {
  _retrySources.delete(id);
  _uploadTasks.update((list) => list.filter((t) => t.id !== id));
}

/** Removes multiple upload task records by id and returns how many were removed. */
export function removeUploadTasksBatch(ids: string[]): number {
  if (ids.length === 0) return 0;
  const targets = new Set(ids);
  let removed = 0;
  _uploadTasks.update((list) => {
    const next = list.filter((t) => !targets.has(t.id));
    removed = list.length - next.length;
    return next;
  });
  for (const id of ids) _retrySources.delete(id);
  return removed;
}
