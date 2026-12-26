import { batch, effect, List, Scroll, signal, Text, View } from "nsh";
import type { FileBrowserClient } from "../api";
import type { ResourceItem, ScopeInfo } from "../types";
import {
  Banner,
  Button,
  CategoryThumbnail,
  DialogHeader,
  EmptyState,
  Icon,
  ModalDialog,
  MOTION,
  PressableRow,
  SegmentedTabs,
  Switch,
} from "../ui";
import { joinPath, normalizePath, parentPath, splitBreadcrumbs } from "../utils";

export interface FolderPickerResult {
  targetSource: string;
  targetPath: string;
  overwrite: boolean;
  rename: boolean;
}

export interface FolderPickerModalProps {
  open: () => boolean;
  mode: () => "move" | "copy" | "upload";
  itemCount: () => number;
  client: () => FileBrowserClient | null;
  scopes: () => ScopeInfo[];
  initialSource: () => string;
  initialPath: () => string;
  onCancel: () => void;
  onConfirm: (result: FolderPickerResult) => void;
}

export function FolderPickerModal(props: FolderPickerModalProps) {
  const source = signal("");
  const currentPath = signal("/");
  const folders = signal<ResourceItem[]>([]);
  const loading = signal(false);
  const error = signal<string | null>(null);
  const overwrite = signal(false);
  const autoRename = signal(true);

  let loadSeq = 0;

  const loadDir = async (src: string, path: string) => {
    const cli = props.client();
    if (!cli || !src) return;
    const seq = ++loadSeq;
    batch(() => {
      loading.set(true);
      error.set(null);
    });
    try {
      const info = await cli.getResource(src, path);
      if (seq !== loadSeq) return;
      const list = (info.folders || [])
        .map((f) => ({ ...f, isDir: true, type: "directory" }))
        .sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }),
        );
      folders.set(list);
    } catch (err) {
      if (seq !== loadSeq) return;
      batch(() => {
        error.set(err instanceof Error ? err.message : String(err));
        folders.set([]);
      });
    } finally {
      if (seq === loadSeq) {
        loading.set(false);
      }
    }
  };

  effect(() => {
    if (props.open()) {
      const s = props.initialSource();
      const p = normalizePath(props.initialPath());
      let cancelled = false;
      queueMicrotask(() => {
        if (cancelled) return;
        batch(() => {
          source.set(s);
          currentPath.set(p);
          overwrite.set(false);
          autoRename.set(true);
        });
        void loadDir(s, p);
      });
      return () => {
        cancelled = true;
      };
    }
  });

  const navigate = (nextPath: string) => {
    const norm = normalizePath(nextPath);
    currentPath.set(norm);
    void loadDir(source(), norm);
  };

  const switchSource = (nextSource: string) => {
    batch(() => {
      source.set(nextSource);
      currentPath.set("/");
    });
    void loadDir(nextSource, "/");
  };

  const actionLabel = () =>
    props.mode() === "move" ? "移动" : props.mode() === "copy" ? "复制" : "上传";

  return (
    <ModalDialog
      open={props.open()}
      variant="tall"
      accessibilityLabel={`选择${actionLabel()}目标目录`}
      testID="folder-picker-modal"
      onOpenChange={(e) => {
        if (!e.open) props.onCancel();
      }}
    >
      <DialogHeader
        title={
          props.mode() === "upload"
            ? "选择上传目录"
            : `${actionLabel()} ${props.itemCount()} 项到…`
        }
        subtitle={`${source()}:${currentPath()}`}
        onClose={props.onCancel}
      />

      {/* Source switcher pills */}
      <If when={props.scopes().length > 1}>
        <View class="border-b border-border bg-card">
          <SegmentedTabs
            variant="pills"
            accessibilityLabel="目标数据源"
            options={props.scopes().map((s) => ({ value: s.name, label: s.name }))}
            value={source()}
            onChange={(e) => switchSource(e.value)}
          />
        </View>
      </If>

      {/* Breadcrumbs */}
      <Scroll
        horizontal
        fadingEdgeLength={MOTION.scrollFadingEdge}
        class="border-b border-border bg-muted/35"
        contentClass="flex-row items-center gap-1 px-3 py-1.5"
      >
        <Each of={splitBreadcrumbs(currentPath(), source() || "/")} key={(b) => b.path}>
          {(crumb, idx) => (
            <View class="flex-row items-center gap-1">
              <If when={idx() > 0}>
                <Icon name="chevronRight" size="xs" color="muted-foreground" />
              </If>
              <Button
                variant="ghost"
                size="sm"
                label={crumb().label}
                onPress={() => navigate(crumb().path)}
                class="px-2"
              />
            </View>
          )}
        </Each>
      </Scroll>

      {/* Folder List */}
      <View class="flex-1 min-h-0">
        <If when={currentPath() !== "/"}>
          <View class="border-b border-border/60 px-2 py-1">
            <PressableRow onPress={() => navigate(parentPath(currentPath()))}>
              <View class="min-h-12 flex-row items-center gap-3 px-2 py-2">
                <View class="size-9 items-center justify-center rounded-(--radius-sm) bg-muted">
                  <Icon name="arrowUp" size="sm" color="muted-foreground" />
                </View>
                <Text class="flex-1 text-sm font-medium text-foreground">返回上一级</Text>
              </View>
            </PressableRow>
          </View>
        </If>

        <If when={Boolean(error())}>
          <View class="p-3">
            <Banner tone="destructive" message={error() ?? ""} />
          </View>
        </If>

        <List
          each={folders()}
          estimatedItemSize={56}
          keyExtractor={(item) => `${source()}:${currentPath()}/${item.name}`}
          refreshing={loading()}
          onRefresh={() => void loadDir(source(), currentPath())}
          class="flex-1"
          empty={
            <EmptyState
              icon="folder"
              title={loading() ? "正在加载目录…" : "此目录下没有子文件夹"}
            />
          }
        >
          {(item) => (
            <View class="border-b border-border/50 px-2 py-1">
              <PressableRow onPress={() => navigate(joinPath(currentPath(), item().name))}>
                <View class="min-h-12 flex-row items-center gap-3 px-2 py-2">
                  <CategoryThumbnail category="folder" size="sm" />
                  <Text class="flex-1 line-clamp-1 text-sm font-medium text-foreground">
                    {item().name}
                  </Text>
                  <Icon name="chevronRight" size="sm" color="muted-foreground" />
                </View>
              </PressableRow>
            </View>
          )}
        </List>
      </View>

      {/* Options + Confirm footer */}
      <View class="border-t border-border bg-muted/20 px-4 py-3 gap-3">
        <If when={props.mode() !== "upload"}>
          <View class="flex-row items-center justify-between gap-2">
            <Text class="text-xs text-muted-foreground">同名时覆盖目标文件</Text>
            <Switch
              checked={overwrite()}
              accessibilityLabel="同名时覆盖目标文件"
              onChange={(e) => {
                overwrite.set(e.checked);
                if (e.checked) autoRename.set(false);
              }}
            />
          </View>
        </If>

        <View class="flex-row justify-end gap-2">
          <Button variant="outline" size="md" label="取消" onPress={props.onCancel} />
          <Button
            testID="folder-picker-confirm"
            variant="primary"
            size="md"
            label={`${actionLabel()}到此处`}
            onPress={() =>
              props.onConfirm({
                targetSource: source(),
                targetPath: currentPath(),
                overwrite: overwrite(),
                rename: !overwrite() && autoRename(),
              })
            }
          />
        </View>
      </View>
    </ModalDialog>
  );
}
