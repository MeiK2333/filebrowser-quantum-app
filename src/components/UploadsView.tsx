import { computed, List, signal, Text, View } from "nsh";
import { removeUploadTask, uploadTasks, type UploadTask } from "../uploads";
import {
  Badge,
  BottomSheet,
  Card,
  CategoryThumbnail,
  EmptyState,
  IconButton,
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
  canCreate: () => boolean;
  onPickFiles: () => void;
  onPickImages: () => void;
  onRetryTask: (id: string) => void;
  onToast: (message: string, tone?: ToastTone) => void;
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

export function UploadsView(props: UploadsViewProps) {
  const filter = signal<UploadFilter>("all");
  const uploadMenuOpen = signal<boolean>(false);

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
          const cat = () =>
            getFileCategory({
              name: task().fileName,
              type: task().mimeType,
              isDir: false,
            });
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
            <Card padding="sm" class="gap-2">
              <View class="flex-row items-center gap-3">
                <CategoryThumbnail category={cat()} name={task().fileName} size="md" />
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

                <If when={task().status === "failed" && task().retryable}>
                  <IconButton
                    testID={`ul-retry-${task().fileName}`}
                    icon="rotateCw"
                    variant="ghost"
                    size="sm"
                    accessibilityLabel={`重试 ${task().fileName}`}
                    onPress={() => props.onRetryTask(task().id)}
                  />
                </If>
                <If when={task().status === "completed" || task().status === "failed"}>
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
