import { batch, computed, effect, List, signal, Text, View } from "nsh";
import type { FileBrowserClient } from "../api";
import {
  cachedThumbnailUrl,
  isThumbnailFailed,
  requestThumbnail,
} from "../thumbnails";
import {
  removeUploadTask,
  removeUploadTasksBatch,
  uploadTasks,
  type UploadTask,
} from "../uploads";
import {
  Badge,
  BottomSheet,
  Button,
  Card,
  CategoryThumbnail,
  Checkbox,
  EmptyState,
  IconButton,
  PressableRow,
  SegmentedTabs,
  SheetActionItem,
  type BadgeTone,
  type TabOption,
  type ToastTone,
} from "../ui";
import { formatBytes, formatDate, getFileCategory } from "../utils";

type UploadFilter = "all" | "active" | "completed" | "failed";

const FILTER_OPTIONS: readonly TabOption<UploadFilter>[] = [
  { value: "all", label: "全部", testID: "ul-filter-all" },
  { value: "active", label: "进行中", testID: "ul-filter-active" },
  { value: "completed", label: "已完成", testID: "ul-filter-completed" },
  { value: "failed", label: "失败", testID: "ul-filter-failed" },
];

export interface UploadsViewProps {
  client: () => FileBrowserClient;
  canCreate: () => boolean;
  onPickFiles: () => void;
  onPickImages: () => void;
  onPreviewTask: (task: UploadTask, completedSiblings: UploadTask[]) => void;
  onRetryTasks: (ids: string[]) => void;
  onSelectModeChange?: (active: boolean) => void;
  onToast: (message: string, tone?: ToastTone) => void;
}

function isSelectable(task: UploadTask): boolean {
  return task.status === "completed" || task.status === "failed";
}

function statusBadgeMeta(task: UploadTask): { label: string; tone: BadgeTone } | null {
  switch (task.status) {
    case "uploading":
      return { label: "上传中", tone: "primary" };
    case "queued":
      return { label: "排队中", tone: "neutral" };
    case "completed":
      return null;
    case "failed":
      return { label: "失败", tone: "destructive" };
  }
}

/**
 * Completed image upload tasks load their server preview via the native Bearer cache.
 * Queued, uploading, failed, and non-image tasks keep the extension label without requests.
 */
function UploadThumbnail(props: { task: () => UploadTask; client: () => FileBrowserClient }) {
  const category = () =>
    getFileCategory({
      name: props.task().fileName,
      type: props.task().mimeType,
      isDir: false,
    });

  const entry = computed(() => {
    const task = props.task();
    if (task.status !== "completed" || category() !== "image") return null;
    const cli = props.client();
    return {
      key: `upload-v1|${task.source}|${task.remotePath}|${task.size}|${task.id}`,
      url: cli.previewUrl(task.source, task.remotePath, "small"),
      token: cli.token,
    };
  });

  effect(() => {
    const e = entry();
    if (!e || isThumbnailFailed(e.key)) return;
    requestThumbnail({ key: e.key, url: e.url, authToken: e.token });
  });

  const previewUrl = () => {
    const e = entry();
    return e ? cachedThumbnailUrl(e.key) : null;
  };

  return (
    <CategoryThumbnail
      category={category()}
      name={props.task().fileName}
      previewUrl={previewUrl()}
      size="md"
      testID={`ul-thumb-${props.task().fileName}`}
    />
  );
}

export function UploadsView(props: UploadsViewProps) {
  const filter = signal<UploadFilter>("all");
  const uploadMenuOpen = signal<boolean>(false);
  const selectMode = signal<boolean>(false);
  const selectedIds = signal<string[]>([]);

  const setSelectMode = (next: boolean) => {
    batch(() => {
      selectMode.set(next);
      if (!next) selectedIds.set([]);
    });
    props.onSelectModeChange?.(next);
  };

  const enterSelectMode = (id: string) => {
    batch(() => {
      selectMode.set(true);
      selectedIds.set([id]);
    });
    props.onSelectModeChange?.(true);
  };

  const toggleSelect = (id: string) => {
    selectedIds.update((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleRowPress = (task: UploadTask) => {
    if (selectMode()) {
      if (isSelectable(task)) toggleSelect(task.id);
      return;
    }
    if (task.status !== "completed") {
      props.onToast("文件尚未上传完成，完成后可预览", "warning");
      return;
    }
    props.onPreviewTask(task, completedTasks());
  };

  const filteredTasks = computed<UploadTask[]>(() => {
    const all = uploadTasks();
    const f = filter();
    if (f === "active") {
      return all.filter((t) => t.status === "queued" || t.status === "uploading");
    }
    if (f === "completed") {
      return all.filter((t) => t.status === "completed");
    }
    if (f === "failed") {
      return all.filter((t) => t.status === "failed");
    }
    return all;
  });

  const completedTasks = computed<UploadTask[]>(() =>
    uploadTasks().filter((t) => t.status === "completed"),
  );
  const selectableFiltered = computed(() => filteredTasks().filter(isSelectable));
  const allSelected = computed(
    () =>
      selectableFiltered().length > 0 &&
      selectedIds().length === selectableFiltered().length,
  );
  const selectIndeterminate = computed(
    () => selectedIds().length > 0 && selectedIds().length < selectableFiltered().length,
  );
  const setSelectAll = (checked: boolean) => {
    selectedIds.set(checked ? selectableFiltered().map((t) => t.id) : []);
  };

  const retryableSelectedCount = computed(() => {
    const selected = new Set(selectedIds());
    return uploadTasks().filter(
      (t) => selected.has(t.id) && t.status === "failed" && t.retryable,
    ).length;
  });

  const handleBatchRemove = () => {
    const count = removeUploadTasksBatch(selectedIds());
    setSelectMode(false);
    if (count > 0) props.onToast(`已移除 ${count} 条记录`);
  };

  const handleBatchRetry = () => {
    const ids = selectedIds().filter((id) =>
      uploadTasks().some((t) => t.id === id && t.status === "failed" && t.retryable),
    );
    if (ids.length === 0) return;
    setSelectMode(false);
    props.onRetryTasks(ids);
  };

  return (
    <View testID="uploads-view" class="flex-1 bg-background min-h-0">
      {/* Filter Tabs */}
      <View class="flex-row items-center gap-2 border-b border-border bg-card px-3.5 py-2">
        <SegmentedTabs
          class="flex-1 min-w-0"
          accessibilityLabel="上传状态筛选"
          options={FILTER_OPTIONS}
          value={filter()}
          onChange={(e) => filter.set(e.value)}
        />
        <IconButton
          testID="uploads-add-btn"
          icon="plus"
          variant="secondary"
          size="sm"
          dimmed={!props.canCreate()}
          hasPopup={true}
          accessibilityLabel="上传"
          onPress={() => {
            if (!props.canCreate()) {
              props.onToast("当前账号没有可上传的数据源权限", "warning");
              return;
            }
            uploadMenuOpen.set(true);
          }}
        />
      </View>

      {/* Task List */}
      <List
        testID="uploads-list"
        each={filteredTasks()}
        estimatedItemSize={96}
        keyExtractor={(item) => item.id}
        class="flex-1"
        contentClass="p-3 gap-2.5"
        empty={
          <EmptyState
            icon="upload"
            title={filter() === "all" ? "暂无上传任务" : "当前分类下没有任务"}
          />
        }
      >
        {(task) => {
          const badge = () => statusBadgeMeta(task());
          const isSelected = () => selectedIds().includes(task().id);
          const metaLine = () => {
            if (task().status === "uploading") {
              const uploaded = Math.max(0, task().uploadedBytes ?? 0);
              return `${formatBytes(uploaded)} / ${formatBytes(task().size)} · ${progressPct()}%`;
            }
            const sizeStr = formatBytes(task().size);
            const timeSource = task().completedAt ?? task().createdAt;
            const timeStr = formatDate(new Date(timeSource).toISOString());
            return `${sizeStr} · ${timeStr}`;
          };
          const progressPct = () => {
            const size = task().size;
            if (size <= 0) return 0;
            const uploaded = Math.max(0, task().uploadedBytes ?? 0);
            return Math.min(100, Math.round((uploaded / size) * 100));
          };

          return (
            <Card
              testID={`ul-card-${task().fileName}`}
              padding="sm"
              selected={selectMode() && isSelected()}
              class="gap-2"
            >
              <View class="flex-row items-center gap-3">
                <If when={selectMode()}>
                  <Checkbox
                    testID={`ul-select-${task().fileName}`}
                    checked={isSelected()}
                    disabled={!isSelectable(task())}
                    accessibilityLabel={`选择 ${task().fileName}`}
                    onChange={() => toggleSelect(task().id)}
                  />
                </If>

                <PressableRow
                  testID={`ul-item-${task().fileName}`}
                  accessibilityLabel={task().fileName}
                  selected={selectMode() && isSelected()}
                  onPress={() => handleRowPress(task())}
                  onLongPress={() => {
                    if (!selectMode() && isSelectable(task())) enterSelectMode(task().id);
                  }}
                  class="flex-1"
                >
                  <View class="flex-row items-center gap-3">
                    <UploadThumbnail task={task} client={props.client} />
                    <View class="flex-1 min-w-0 gap-1">
                      <View class="flex-row items-center gap-1.5">
                        <Text class="flex-1 line-clamp-1 text-sm font-medium text-foreground">
                          {task().fileName}
                        </Text>
                        <If when={badge()}>
                          {(b) => <Badge label={b().label} tone={b().tone} />}
                        </If>
                      </View>
                      <Text class="line-clamp-1 text-xs text-muted-foreground tabular-nums">
                        {metaLine()}
                      </Text>
                    </View>
                  </View>
                </PressableRow>

                <If when={!selectMode() && task().status === "failed" && task().retryable}>
                  <IconButton
                    testID={`ul-retry-${task().fileName}`}
                    icon="rotateCw"
                    variant="ghost"
                    size="sm"
                    accessibilityLabel={`重试 ${task().fileName}`}
                    onPress={() => props.onRetryTasks([task().id])}
                  />
                </If>
                <If when={!selectMode() && isSelectable(task())}>
                  <IconButton
                    testID={`ul-remove-${task().fileName}`}
                    icon="trash"
                    variant="ghost"
                    size="sm"
                    accessibilityLabel={`移除记录 ${task().fileName}`}
                    onPress={() => removeUploadTask(task().id)}
                  />
                </If>
              </View>

              <If when={task().status === "uploading"}>
                <View class="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                  <View
                    class="h-full rounded-full bg-primary"
                    style={{ width: `${progressPct()}%` }}
                  />
                </View>
              </If>

              <If when={task().status === "failed" && Boolean(task().error)}>
                <Text class="text-xs text-destructive">{task().error ?? ""}</Text>
              </If>
            </Card>
          );
        }}
      </List>

      {/* Multi-select Batch Footer */}
      <If when={selectMode()}>
        <View
          testID="uploads-batch-bar"
          class="border-t border-border bg-card px-3.5 py-2.5 gap-2.5"
        >
          <View class="flex-row items-center justify-between gap-2">
            <Checkbox
              testID="uploads-select-all"
              checked={allSelected()}
              indeterminate={selectIndeterminate()}
              label={`已选 ${selectedIds().length} / ${selectableFiltered().length} 项`}
              onChange={(e) => setSelectAll(e.checked)}
            />
            <Button
              testID="uploads-batch-cancel-btn"
              variant="ghost"
              size="sm"
              label="取消"
              onPress={() => setSelectMode(false)}
            />
          </View>
          <View class="flex-row gap-2">
            <Button
              testID="uploads-batch-remove-btn"
              variant="secondary"
              size="sm"
              leadingIcon="trash"
              disabled={selectedIds().length === 0}
              label="移除记录"
              onPress={handleBatchRemove}
              class="flex-1"
            />
            <Button
              testID="uploads-batch-retry-btn"
              variant="primary"
              size="sm"
              leadingIcon="rotateCw"
              disabled={retryableSelectedCount() === 0}
              label="批量重试"
              onPress={handleBatchRetry}
              class="flex-1"
            />
          </View>
        </View>
      </If>

      {/* Upload Source Sheet */}
      <BottomSheet
        open={uploadMenuOpen()}
        accessibilityLabel="选择上传内容"
        testID="uploads-source-sheet"
        onOpenChange={(e) => uploadMenuOpen.set(e.open)}
      >
        <View class="pb-4 pt-1 gap-1">
          <SheetActionItem
            testID="uploads-menu-file-btn"
            icon="upload"
            label="从设备上传文件…"
            onPress={() => {
              uploadMenuOpen.set(false);
              props.onPickFiles();
            }}
          />
          <SheetActionItem
            testID="uploads-menu-img-btn"
            icon="image"
            label="从相册上传图片…"
            onPress={() => {
              uploadMenuOpen.set(false);
              props.onPickImages();
            }}
          />
        </View>
      </BottomSheet>
    </View>
  );
}
