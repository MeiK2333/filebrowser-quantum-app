import { computed, List, Scroll, signal, Text, View } from "nsh";
import {
  activeUploadCount,
  clearFinishedUploads,
  completedUploadCount,
  removeUploadTask,
  uploadTasks,
  type UploadTask,
} from "../uploads";
import {
  Badge,
  Button,
  Card,
  CategoryThumbnail,
  EmptyState,
  IconButton,
  MOTION,
  SegmentedTabs,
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
  currentSource: () => string;
  currentPath: () => string;
  canCreate: () => boolean;
  onOpenCreateMenu: () => void;
  onPickFiles: () => void;
  onPickImages: () => void;
  onRetryTask: (id: string) => void;
  onToast: (message: string, tone?: ToastTone) => void;
}

function statusBadgeMeta(task: UploadTask): { label: string; tone: BadgeTone } {
  switch (task.status) {
    case "uploading":
      return { label: "上传中", tone: "primary" };
    case "queued":
      return { label: "排队中", tone: "neutral" };
    case "completed":
      return { label: "已完成", tone: "success" };
    case "failed":
      return { label: "失败", tone: "destructive" };
  }
}

export function UploadsView(props: UploadsViewProps) {
  const filter = signal<UploadFilter>("all");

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

  const hasFinished = computed(() =>
    uploadTasks().some((t) => t.status === "completed" || t.status === "failed"),
  );

  const headerSubtitle = () => {
    const active = activeUploadCount();
    const done = completedUploadCount();
    const parts: string[] = [];
    if (active > 0) parts.push(`进行中 ${active}`);
    if (done > 0) parts.push(`已完成 ${done}`);
    const target = `${props.currentSource() || "无数据源"} ${props.currentPath()}`;
    parts.push(`目标：${target}`);
    return parts.join(" · ");
  };

  return (
    <View testID="uploads-view" class="flex-1 bg-background min-h-0">
      {/* Top Header */}
      <View class="flex-row items-center justify-between gap-2 border-b border-border bg-card ps-4 pe-2.5 py-2.5">
        <View class="flex-1 min-w-0 gap-0.5">
          <Text role="header" class="line-clamp-1 text-base font-bold text-foreground">
            上传管理
          </Text>
          <Text class="line-clamp-1 text-xs text-muted-foreground tabular-nums">
            {headerSubtitle()}
          </Text>
        </View>

        <IconButton
          testID="uploads-top-create-btn"
          icon="plus"
          variant="primary"
          size="sm"
          disabled={!props.canCreate()}
          hasPopup={true}
          accessibilityLabel="新建与上传"
          onPress={props.onOpenCreateMenu}
        />
      </View>

      {/* Filter Tabs */}
      <View class="border-b border-border bg-card px-3.5 py-2">
        <SegmentedTabs
          accessibilityLabel="上传状态筛选"
          options={FILTER_OPTIONS}
          value={filter()}
          onChange={(e) => filter.set(e.value)}
        />
      </View>

      {/* Quick Action Bar */}
      <Scroll
        horizontal
        fadingEdgeLength={MOTION.scrollFadingEdge}
        class="border-b border-border bg-muted/30"
        contentClass="flex-row items-center gap-2 px-3.5 py-2"
      >
        <Button
          testID="uploads-pick-file-btn"
          variant="primary"
          size="sm"
          leadingIcon="upload"
          disabled={!props.canCreate()}
          label="上传文件"
          onPress={props.onPickFiles}
        />
        <Button
          testID="uploads-pick-img-btn"
          variant="secondary"
          size="sm"
          leadingIcon="image"
          disabled={!props.canCreate()}
          label="上传图片"
          onPress={props.onPickImages}
        />
        <If when={hasFinished()}>
          <Button
            testID="uploads-clear-finished-btn"
            variant="outline"
            size="sm"
            leadingIcon="trash"
            label="清空记录"
            onPress={() => {
              const count = clearFinishedUploads();
              if (count > 0) props.onToast(`已清空 ${count} 条上传记录`);
            }}
          />
        </If>
      </Scroll>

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
            description={
              filter() === "all"
                ? "点击右上角「+」或上方按钮，上传文件与相册图片到当前目录"
                : undefined
            }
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
            const sizeStr = formatBytes(task().size);
            const timeSource = task().completedAt ?? task().createdAt;
            const timeStr = formatDate(new Date(timeSource).toISOString());
            return `${sizeStr} · ${timeStr}`;
          };

          return (
            <Card padding="sm" class="gap-2">
              <View class="flex-row items-center gap-3">
                <CategoryThumbnail category={cat()} size="md" />
                <View class="flex-1 min-w-0 gap-1">
                  <View class="flex-row items-center gap-1.5">
                    <Text class="flex-1 line-clamp-1 text-sm font-medium text-foreground">
                      {task().fileName}
                    </Text>
                    <Badge label={badge().label} tone={badge().tone} />
                  </View>
                  <Text class="line-clamp-1 text-xs text-muted-foreground">
                    {`${task().source} · ${task().remotePath}`}
                  </Text>
                  <Text class="line-clamp-1 text-xs text-muted-foreground tabular-nums">
                    {metaLine()}
                  </Text>
                </View>
              </View>

              <If when={task().status === "failed" && Boolean(task().error)}>
                <Text class="text-xs text-destructive">{task().error ?? ""}</Text>
              </If>

              <If when={task().status === "completed" || task().status === "failed"}>
                <View class="flex-row items-center justify-end gap-2">
                  <If when={task().status === "failed" && task().retryable}>
                    <Button
                      testID={`ul-retry-${task().fileName}`}
                      variant="primary"
                      size="sm"
                      leadingIcon="rotateCw"
                      label="重试"
                      onPress={() => props.onRetryTask(task().id)}
                    />
                  </If>
                  <Button
                    testID={`ul-remove-${task().fileName}`}
                    variant="ghost"
                    size="sm"
                    leadingIcon="trash"
                    label="移除记录"
                    onPress={() => removeUploadTask(task().id)}
                  />
                </View>
              </If>
            </Card>
          );
        }}
      </List>
    </View>
  );
}
