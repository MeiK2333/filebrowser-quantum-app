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
  error?: string;
  createdAt: number;
  completedAt?: number;
  retryable: boolean;
}

const _uploadTasks = signal<UploadTask[]>([]);
const _retryFiles = new Map<string, File>();
let nextUploadSeq = 1;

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
    _retryFiles.set(id, entry.file);
    return { task, file: entry.file };
  });

  _uploadTasks.update((prev) => [...created.map((c) => c.task).reverse(), ...prev]);

  let okCount = 0;
  let failCount = 0;

  for (let i = 0; i < created.length; i++) {
    const { task, file } = created[i];
    updateTask(task.id, { status: "uploading", error: undefined });
    try {
      await client.uploadFile(task.source, task.remotePath, file, {
        override: true,
        contentType: task.mimeType,
      });
      okCount += 1;
      _retryFiles.delete(task.id);
      updateTask(task.id, {
        status: "completed",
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

/** Retries a failed upload task if its original File handle is still available. */
export async function retryUploadTask(params: {
  id: string;
  client: FileBrowserClient;
  onAuthExpired: (reason: string) => void;
  onDirectoryMutated?: () => Promise<void> | void;
}): Promise<void> {
  const { id, client, onAuthExpired, onDirectoryMutated } = params;
  const task = _uploadTasks().find((t) => t.id === id);
  const file = _retryFiles.get(id);
  if (!task || !file) {
    showToast("无法重试该上传任务，请重新选择文件", "warning");
    return;
  }

  updateTask(id, { status: "uploading", error: undefined });
  try {
    await client.uploadFile(task.source, task.remotePath, file, {
      override: true,
      contentType: task.mimeType,
    });
    _retryFiles.delete(id);
    updateTask(id, {
      status: "completed",
      completedAt: Date.now(),
      retryable: false,
    });
    showToast(`已上传 ${task.fileName}`, "success");
    if (onDirectoryMutated) {
      await onDirectoryMutated();
    }
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      updateTask(id, { status: "failed", error: "登录会话已过期" });
      onAuthExpired("登录会话已过期，请重新登录。");
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    updateTask(id, { status: "failed", error: msg || "上传失败" });
    showToast(`重试上传失败：${msg}`, "error");
  }
}

/** Removes a single upload task record. */
export function removeUploadTask(id: string): void {
  _retryFiles.delete(id);
  _uploadTasks.update((list) => list.filter((t) => t.id !== id));
}

/** Clears completed and failed upload task records, keeping active tasks intact. */
export function clearFinishedUploads(): number {
  let removed = 0;
  _uploadTasks.update((list) => {
    const kept: UploadTask[] = [];
    for (const item of list) {
      if (item.status === "completed" || item.status === "failed") {
        _retryFiles.delete(item.id);
        removed += 1;
      } else {
        kept.push(item);
      }
    }
    return kept;
  });
  return removed;
}
