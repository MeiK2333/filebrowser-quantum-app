import { batch, computed, List, Scroll, signal, Text, View } from "nsh";
import { AlertDialog } from "nsh/base";
import type { DownloadTask } from "fbq-downloader";
import {
  activeDownloadCount,
  cancelDownload,
  clearCompletedDownloads,
  downloadStorageStats,
  downloadTasks,
  exportDownloadedFile,
  openDownloadedExternally,
  pauseAllDownloads,
  pauseDownload,
  refreshDownloads,
  removeDownload,
  removeDownloadsBatch,
  resumeAllDownloads,
  resumeDownload,
  shareDownloadedFile,
  toLocalFileUrl,
} from "../downloads";
import {
  Badge,
  BottomSheet,
  Button,
  Card,
  CategoryThumbnail,
  Checkbox,
  EmptyState,
  IconButton,
  ModalDialog,
  MOTION,
  PressableRow,
  SegmentedTabs,
  Separator,
  SheetActionItem,
  type BadgeTone,
  type TabOption,
  type ToastTone,
} from "../ui";
import { formatBytes, formatDate, getFileCategory } from "../utils";

type DownloadFilter = "all" | "active" | "completed" | "stopped";

const FILTER_OPTIONS: readonly TabOption<DownloadFilter>[] = [
  { value: "all", label: "全部", testID: "dl-filter-all" },
  { value: "active", label: "进行中", testID: "dl-filter-active" },
  { value: "completed", label: "已完成", testID: "dl-filter-completed" },
  { value: "stopped", label: "暂停/失败", testID: "dl-filter-stopped" },
];

export interface DownloadsModalProps {
  open: () => boolean;
  authToken: () => string | null;
  onClose: () => void;
  onPreviewLocal: (task: DownloadTask, completedSiblings: DownloadTask[]) => void;
  onToast: (message: string, tone?: ToastTone) => void;
}

function statusBadgeMeta(task: DownloadTask): { label: string; tone: BadgeTone } {
  if (task.fileMissing) {
    return { label: "文件缺失", tone: "warning" };
  }
  switch (task.status) {
    case "downloading":
      return { label: "下载中", tone: "primary" };
    case "queued":
      return { label: "排队中", tone: "neutral" };
    case "paused":
      return { label: "已暂停", tone: "warning" };
    case "completed":
      return { label: "已完成", tone: "success" };
    case "failed":
      return { label: "失败", tone: "destructive" };
    case "canceled":
      return { label: "已取消", tone: "neutral" };
    default:
      return { label: task.status, tone: "neutral" };
  }
}

function progressPercent(task: DownloadTask): number | null {
  if (task.status === "completed") return 100;
  if (task.totalBytes && task.totalBytes > 0) {
    return Math.max(0, Math.min(100, Math.round((task.downloadedBytes / task.totalBytes) * 100)));
  }
  return null;
}

function formatProgressMeta(task: DownloadTask): string {
  const pct = progressPercent(task);
  if (task.status === "completed") {
    const sizeStr = formatBytes(task.totalBytes ?? task.downloadedBytes);
    const timeStr = task.completedAt ? formatDate(new Date(task.completedAt).toISOString()) : "";
    return timeStr ? `${sizeStr} · ${timeStr}` : sizeStr;
  }
  if (task.status === "downloading") {
    const downloaded = formatBytes(task.downloadedBytes);
    const total = task.totalBytes ? ` / ${formatBytes(task.totalBytes)}` : "";
    const pctStr = pct !== null ? ` (${pct}%)` : "";
    const speed = task.speedBytesPerSec > 0 ? ` · ${formatBytes(task.speedBytesPerSec)}/s` : "";
    return `${downloaded}${total}${pctStr}${speed}`;
  }
  if (task.status === "paused") {
    const downloaded = formatBytes(task.downloadedBytes);
    const total = task.totalBytes ? ` / ${formatBytes(task.totalBytes)}` : "";
    const pctStr = pct !== null ? ` (${pct}%)` : "";
    return `${downloaded}${total}${pctStr}`;
  }
  if (task.status === "queued") {
    return task.totalBytes ? `等待开始 · ${formatBytes(task.totalBytes)}` : "等待开始…";
  }
  if (task.status === "failed") {
    return task.totalBytes
      ? `${formatBytes(task.downloadedBytes)} / ${formatBytes(task.totalBytes)}`
      : formatBytes(task.downloadedBytes);
  }
  return task.totalBytes ? formatBytes(task.totalBytes) : "已取消";
}

export function DownloadsModal(props: DownloadsModalProps) {
  const filter = signal<DownloadFilter>("all");
  const selectMode = signal<boolean>(false);
  const selectedIds = signal<string[]>([]);
  const actionTask = signal<DownloadTask | null>(null);

  const handleClose = () => {
    batch(() => {
      selectMode.set(false);
      selectedIds.set([]);
      actionTask.set(null);
    });
    props.onClose();
  };

  const filteredTasks = computed<DownloadTask[]>(() => {
    const all = downloadTasks();
    const f = filter();
    if (f === "active") {
      return all.filter((t) => t.status === "queued" || t.status === "downloading");
    }
    if (f === "completed") {
      return all.filter((t) => t.status === "completed");
    }
    if (f === "stopped") {
      return all.filter(
        (t) => t.status === "paused" || t.status === "failed" || t.status === "canceled",
      );
    }
    return all;
  });

  const completedTasks = computed<DownloadTask[]>(() =>
    downloadTasks().filter((t) => t.status === "completed" && !t.fileMissing),
  );

  const hasPausedOrFailed = computed(() =>
    downloadTasks().some((t) => t.status === "paused" || t.status === "failed"),
  );

  const hasClearable = computed(() =>
    downloadTasks().some((t) => t.status === "completed" || t.status === "canceled"),
  );

  const toggleSelect = (id: string) => {
    selectedIds.update((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const setSelectAll = (checked: boolean) => {
    if (checked) {
      selectedIds.set(filteredTasks().map((t) => t.id));
    } else {
      selectedIds.set([]);
    }
  };

  const handleOpenInAppOrExternal = (task: DownloadTask) => {
    if (selectMode()) {
      toggleSelect(task.id);
      return;
    }
    if (task.status !== "completed") {
      actionTask.set(task);
      return;
    }
    if (task.fileMissing) {
      props.onToast("本地文件已被移除，可选择重新下载或删除记录", "warning");
      actionTask.set(task);
      return;
    }
    // User preference: prioritize built-in offline preview inside the app.
    props.onPreviewLocal(task, completedTasks());
  };

  const handleExternalOpen = (task: DownloadTask) => {
    const res = openDownloadedExternally(task.id);
    if (!res.ok) {
      props.onToast(res.message || "无法用其他应用打开", "warning");
    }
  };

  const handleShare = (task: DownloadTask) => {
    const res = shareDownloadedFile(task.id);
    if (!res.ok) {
      props.onToast(res.message || "无法分享该文件", "warning");
    }
  };

  const handleExport = (task: DownloadTask) => {
    const res = exportDownloadedFile(task.id);
    if (res.ok) {
      props.onToast("已导出到系统「下载/FileBrowserQuantum」目录", "success");
    } else {
      props.onToast(res.message || "导出失败", "error");
    }
  };

  const confirmDeleteSingle = async (task: DownloadTask) => {
    if (task.status === "completed" && !task.fileMissing) {
      const result = await AlertDialog.show({
        title: `删除「${task.fileName}」？`,
        description: "可选择仅移除下载列表记录，或同时删除本地已下载文件以释放空间。",
        actions: [
          { id: "cancel", label: "取消", role: "cancel" },
          { id: "record", label: "仅删记录", role: "default" },
          { id: "both", label: "删除记录和文件", role: "destructive" },
        ],
      });
      if (result.action === "both") {
        removeDownload(task.id, true);
        props.onToast(`已删除「${task.fileName}」及本地文件`);
      } else if (result.action === "record") {
        removeDownload(task.id, false);
        props.onToast(`已移除记录「${task.fileName}」`);
      }
      return;
    }

    const result = await AlertDialog.show({
      title: `删除下载任务「${task.fileName}」？`,
      description: "将移除此任务记录并清理未完成的临时文件。",
      actions: [
        { id: "cancel", label: "取消", role: "cancel" },
        { id: "delete", label: "删除", role: "destructive" },
      ],
    });
    if (result.action === "delete") {
      removeDownload(task.id, true);
      props.onToast(`已删除「${task.fileName}」`);
    }
  };

  const confirmBatchDelete = async (deleteFiles: boolean) => {
    const ids = selectedIds();
    if (ids.length === 0) return;
    const result = await AlertDialog.show({
      title: deleteFiles
        ? `删除选中的 ${ids.length} 项及本地文件？`
        : `移除选中的 ${ids.length} 条下载记录？`,
      description: deleteFiles
        ? "本地已下载文件和未完成的临时文件将被永久删除。"
        : "已下载完成的本地文件将保留在设备中，未完成的临时文件会被清理。",
      actions: [
        { id: "cancel", label: "取消", role: "cancel" },
        {
          id: "confirm",
          label: deleteFiles ? "删除记录和文件" : "仅删记录",
          role: deleteFiles ? "destructive" : "default",
        },
      ],
    });
    if (result.action !== "confirm") return;
    const count = removeDownloadsBatch(ids, deleteFiles);
    batch(() => {
      selectedIds.set([]);
      selectMode.set(false);
    });
    props.onToast(
      deleteFiles ? `已删除 ${count} 项及本地文件` : `已移除 ${count} 条记录`,
    );
  };

  const confirmClearCompleted = async () => {
    const result = await AlertDialog.show({
      title: "清空已完成与已取消任务？",
      description: "可选择仅清空记录，或同时删除所有已完成下载的本地文件。",
      actions: [
        { id: "cancel", label: "取消", role: "cancel" },
        { id: "records", label: "仅清空记录", role: "default" },
        { id: "both", label: "清空并删除文件", role: "destructive" },
      ],
    });
    if (result.action === "both") {
      const n = clearCompletedDownloads(true);
      props.onToast(`已清空 ${n} 项并释放本地空间`);
    } else if (result.action === "records") {
      const n = clearCompletedDownloads(false);
      props.onToast(`已清空 ${n} 条下载记录`);
    }
  };

  const headerSubtitle = () => {
    const stats = downloadStorageStats();
    const active = activeDownloadCount();
    if (!stats) return "应用专属下载目录";
    const parts: string[] = [];
    if (active > 0) parts.push(`进行中 ${active}`);
    parts.push(`已下载 ${stats.completedCount} 个`);
    parts.push(`占用 ${formatBytes(stats.totalBytes)}`);
    return parts.join(" · ");
  };

  const taskThumbnailUrl = (task: DownloadTask) => {
    if (task.status !== "completed" || task.fileMissing) return null;
    const cat = getFileCategory({ name: task.fileName, type: task.mimeType, isDir: false });
    if (cat === "image") {
      return toLocalFileUrl(task.localPath);
    }
    return null;
  };

  return (
    <ModalDialog
      open={props.open()}
      variant="fullscreen"
      closeOnBackdropPress={false}
      accessibilityLabel="下载管理"
      testID="downloads-modal"
      onOpenChange={(e) => {
        if (!e.open) handleClose();
      }}
    >
      <View class="flex-1 bg-background">
        {/* Top Header */}
        <View class="flex-row items-center gap-2 border-b border-border bg-card ps-2.5 pe-3 py-2.5">
          <IconButton
            testID="downloads-close-btn"
            icon="arrowLeft"
            variant="ghost"
            size="md"
            accessibilityLabel="返回"
            onPress={handleClose}
          />
          <View class="flex-1 min-w-0 gap-0.5">
            <Text role="header" class="line-clamp-1 text-base font-semibold text-foreground">
              下载管理
            </Text>
            <Text class="line-clamp-1 text-xs text-muted-foreground tabular-nums">
              {headerSubtitle()}
            </Text>
          </View>
          <If when={downloadTasks().length > 0}>
            <Button
              testID="downloads-manage-btn"
              variant={selectMode() ? "primary" : "secondary"}
              size="sm"
              label={selectMode() ? "完成" : "管理"}
              onPress={() => {
                if (selectMode()) {
                  batch(() => {
                    selectMode.set(false);
                    selectedIds.set([]);
                  });
                } else {
                  selectMode.set(true);
                }
              }}
            />
          </If>
        </View>

        {/* Filter Tabs */}
        <View class="border-b border-border bg-card px-3.5 py-2">
          <SegmentedTabs
            accessibilityLabel="下载状态筛选"
            options={FILTER_OPTIONS}
            value={filter()}
            onChange={(e) => filter.set(e.value)}
          />
        </View>

        {/* Quick Global Controls */}
        <If
          when={
            !selectMode() &&
            (activeDownloadCount() > 0 || hasPausedOrFailed() || hasClearable())
          }
        >
          <Scroll
            horizontal
            fadingEdgeLength={MOTION.scrollFadingEdge}
            class="border-b border-border bg-muted/30"
            contentClass="flex-row items-center gap-2 px-3.5 py-2"
          >
            <If when={activeDownloadCount() > 0}>
              <Button
                testID="downloads-pause-all-btn"
                variant="secondary"
                size="sm"
                leadingIcon="pause"
                label="全部暂停"
                onPress={() => {
                  const n = pauseAllDownloads();
                  if (n > 0) props.onToast(`已暂停 ${n} 个任务`);
                }}
              />
            </If>
            <If when={hasPausedOrFailed()}>
              <Button
                testID="downloads-resume-all-btn"
                variant="secondary"
                size="sm"
                leadingIcon="play"
                label="全部继续"
                onPress={() => {
                  const n = resumeAllDownloads(props.authToken());
                  if (n > 0) props.onToast(`已继续 ${n} 个任务`);
                }}
              />
            </If>
            <If when={hasClearable()}>
              <Button
                testID="downloads-clear-completed-btn"
                variant="outline"
                size="sm"
                leadingIcon="trash"
                label="清空已完成"
                onPress={() => void confirmClearCompleted()}
              />
            </If>
          </Scroll>
        </If>

        {/* Task List */}
        <List
          testID="downloads-list"
          each={filteredTasks()}
          estimatedItemSize={108}
          keyExtractor={(item) => item.id}
          class="flex-1"
          contentClass="p-3 gap-2.5"
          empty={
            <EmptyState
              icon="download"
              title={filter() === "all" ? "暂无下载任务" : "当前分类下没有任务"}
              description={
                filter() === "all"
                  ? "在文件列表或预览页点击下载后，文件将保存在应用专属目录中"
                  : undefined
              }
            />
          }
        >
          {(task) => {
            const isSelected = () => selectedIds().includes(task().id);
            const badge = () => statusBadgeMeta(task());
            const pct = () => progressPercent(task());
            const cat = () =>
              getFileCategory({
                name: task().fileName,
                type: task().mimeType,
                isDir: false,
              });
            const showBar = () =>
              task().status === "downloading" || task().status === "paused";

            return (
              <Card
                padding="sm"
                class={isSelected() ? "border-primary bg-primary/5 gap-2.5" : "gap-2.5"}
              >
                <View class="flex-row items-center gap-2.5">
                  <If when={selectMode()}>
                    <Checkbox
                      checked={isSelected()}
                      accessibilityLabel={`选择 ${task().fileName}`}
                      onChange={() => toggleSelect(task().id)}
                    />
                  </If>

                  <PressableRow
                    selected={isSelected()}
                    accessibilityLabel={task().fileName}
                    onPress={() => handleOpenInAppOrExternal(task())}
                    onLongPress={() => {
                      if (!selectMode()) {
                        batch(() => {
                          selectMode.set(true);
                          selectedIds.set([task().id]);
                        });
                      }
                    }}
                    class="flex-1"
                  >
                    <View class="flex-row items-center gap-3 py-0.5 pe-1">
                      <CategoryThumbnail
                        category={cat()}
                        previewUrl={taskThumbnailUrl(task())}
                        size="md"
                      />

                      <View class="flex-1 min-w-0 gap-1">
                        <View class="flex-row items-center gap-1.5">
                          <Text class="flex-1 line-clamp-1 text-sm font-medium text-foreground">
                            {task().fileName}
                          </Text>
                          <Badge label={badge().label} tone={badge().tone} />
                        </View>

                        <Text class="line-clamp-1 text-xs text-muted-foreground">
                          {`${task().serverName} · ${task().remotePath}`}
                        </Text>

                        <Text class="line-clamp-1 text-xs text-muted-foreground tabular-nums">
                          {formatProgressMeta(task())}
                        </Text>
                      </View>
                    </View>
                  </PressableRow>

                  <If when={!selectMode()}>
                    <IconButton
                      testID={`dl-more-${task().fileName}`}
                      icon="moreVertical"
                      variant="ghost"
                      size="sm"
                      hasPopup={true}
                      accessibilityLabel={`操作 ${task().fileName}`}
                      onPress={() => actionTask.set(task())}
                    />
                  </If>
                </View>

                {/* Progress Bar */}
                <If when={showBar()}>
                  <View class="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                    <View
                      class={
                        task().status === "paused"
                          ? "h-full rounded-full bg-warning"
                          : "h-full rounded-full bg-primary"
                      }
                      style={{ width: `${pct() ?? 35}%` }}
                    />
                  </View>
                </If>

                {/* Error Message */}
                <If when={task().status === "failed" && Boolean(task().error)}>
                  <Text class="text-xs text-destructive">{task().error ?? ""}</Text>
                </If>

                {/* Inline Quick Action Row */}
                <If when={!selectMode()}>
                  <View class="flex-row items-center justify-end gap-2">
                    <If when={task().status === "downloading" || task().status === "queued"}>
                      <Button
                        testID={`dl-pause-${task().fileName}`}
                        variant="secondary"
                        size="sm"
                        leadingIcon="pause"
                        label="暂停"
                        onPress={() => pauseDownload(task().id)}
                      />
                      <Button
                        testID={`dl-cancel-${task().fileName}`}
                        variant="ghost"
                        size="sm"
                        leadingIcon="close"
                        label="取消"
                        onPress={() => cancelDownload(task().id)}
                      />
                    </If>

                    <If
                      when={
                        task().status === "paused" ||
                        task().status === "failed" ||
                        task().status === "canceled"
                      }
                    >
                      <Button
                        testID={`dl-resume-${task().fileName}`}
                        variant="primary"
                        size="sm"
                        leadingIcon={task().status === "paused" ? "play" : "rotateCw"}
                        label={task().status === "paused" ? "继续" : "重试"}
                        onPress={() => resumeDownload(task().id, props.authToken())}
                      />
                      <Button
                        testID={`dl-delete-${task().fileName}`}
                        variant="danger-soft"
                        size="sm"
                        leadingIcon="trash"
                        label="删除"
                        onPress={() => void confirmDeleteSingle(task())}
                      />
                    </If>

                    <If when={task().status === "completed"}>
                      <If when={!task().fileMissing}>
                        <Button
                          testID={`dl-preview-${task().fileName}`}
                          variant="secondary"
                          size="sm"
                          leadingIcon="eye"
                          label="预览"
                          onPress={() => handleOpenInAppOrExternal(task())}
                        />
                        <Button
                          testID={`dl-export-${task().fileName}`}
                          variant="outline"
                          size="sm"
                          leadingIcon="download"
                          label={task().exportedUri ? "已导出" : "导出"}
                          onPress={() => handleExport(task())}
                        />
                      </If>
                      <Button
                        testID={`dl-delete-${task().fileName}`}
                        variant="danger-soft"
                        size="sm"
                        leadingIcon="trash"
                        label="删除"
                        onPress={() => void confirmDeleteSingle(task())}
                      />
                    </If>
                  </View>
                </If>
              </Card>
            );
          }}
        </List>

        {/* Multi-select Batch Delete Footer */}
        <If when={selectMode()}>
          <View
            testID="downloads-batch-bar"
            class="border-t border-border bg-card px-3.5 py-2.5 gap-2.5"
          >
            <View class="flex-row items-center justify-between gap-2">
              <Checkbox
                checked={
                  filteredTasks().length > 0 && selectedIds().length === filteredTasks().length
                }
                indeterminate={
                  selectedIds().length > 0 && selectedIds().length < filteredTasks().length
                }
                label={`已选 ${selectedIds().length} / ${filteredTasks().length} 项`}
                onChange={(e) => setSelectAll(e.checked)}
              />
              <Button
                variant="ghost"
                size="sm"
                label="取消"
                onPress={() => {
                  batch(() => {
                    selectMode.set(false);
                    selectedIds.set([]);
                  });
                }}
              />
            </View>
            <View class="flex-row gap-2">
              <Button
                testID="downloads-batch-delete-records-btn"
                variant="secondary"
                size="sm"
                disabled={selectedIds().length === 0}
                label="仅删记录"
                onPress={() => void confirmBatchDelete(false)}
                class="flex-1"
              />
              <Button
                testID="downloads-batch-delete-files-btn"
                variant="danger"
                size="sm"
                leadingIcon="trash"
                disabled={selectedIds().length === 0}
                label="删除记录和文件"
                onPress={() => void confirmBatchDelete(true)}
                class="flex-1"
              />
            </View>
          </View>
        </If>

        {/* Single Task Action Sheet */}
        <BottomSheet
          open={actionTask() !== null}
          accessibilityLabel={actionTask() ? `操作 ${actionTask()!.fileName}` : "下载任务操作"}
          testID="download-item-sheet"
          onOpenChange={(e) => {
            if (!e.open) actionTask.set(null);
          }}
        >
          <If when={actionTask()}>
            {(task) => (
              <View class="pb-5 pt-1 gap-1">
                <View class="border-b border-border pb-3 mb-1 px-3 gap-0.5">
                  <Text role="header" class="line-clamp-1 text-base font-semibold text-foreground">
                    {task().fileName}
                  </Text>
                  <Text class="line-clamp-1 text-xs text-muted-foreground">
                    {task().localPath}
                  </Text>
                </View>

                <If when={task().status === "completed" && !task().fileMissing}>
                  <SheetActionItem
                    icon="eye"
                    label="应用内预览"
                    onPress={() => {
                      const t = task();
                      actionTask.set(null);
                      props.onPreviewLocal(t, completedTasks());
                    }}
                  />
                  <SheetActionItem
                    icon="externalLink"
                    label="用其他应用打开"
                    onPress={() => {
                      const t = task();
                      actionTask.set(null);
                      handleExternalOpen(t);
                    }}
                  />
                  <SheetActionItem
                    icon="share"
                    label="分享文件"
                    onPress={() => {
                      const t = task();
                      actionTask.set(null);
                      handleShare(t);
                    }}
                  />
                  <SheetActionItem
                    icon="download"
                    label={
                      task().exportedUri
                        ? "重新导出到系统「下载」目录"
                        : "导出到系统「下载」目录"
                    }
                    onPress={() => {
                      const t = task();
                      actionTask.set(null);
                      handleExport(t);
                    }}
                  />
                </If>

                <If when={task().status === "downloading" || task().status === "queued"}>
                  <SheetActionItem
                    icon="pause"
                    label="暂停下载"
                    onPress={() => {
                      const t = task();
                      actionTask.set(null);
                      pauseDownload(t.id);
                    }}
                  />
                  <SheetActionItem
                    icon="close"
                    label="取消下载"
                    onPress={() => {
                      const t = task();
                      actionTask.set(null);
                      cancelDownload(t.id);
                    }}
                  />
                </If>

                <If
                  when={
                    task().status === "paused" ||
                    task().status === "failed" ||
                    task().status === "canceled" ||
                    task().fileMissing
                  }
                >
                  <SheetActionItem
                    icon={task().status === "paused" ? "play" : "rotateCw"}
                    label={task().status === "paused" ? "继续下载" : "重新下载"}
                    onPress={() => {
                      const t = task();
                      actionTask.set(null);
                      resumeDownload(t.id, props.authToken());
                    }}
                  />
                </If>

                <Separator class="my-1" />

                <SheetActionItem
                  testID="dl-sheet-delete-btn"
                  icon="trash"
                  tone="destructive"
                  label="删除…"
                  onPress={() => {
                    const t = task();
                    actionTask.set(null);
                    void confirmDeleteSingle(t);
                  }}
                />
              </View>
            )}
          </If>
        </BottomSheet>
      </View>
    </ModalDialog>
  );
}
