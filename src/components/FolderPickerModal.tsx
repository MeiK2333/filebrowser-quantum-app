import { effect, List, Scroll, signal, Text, View } from "nsh";
import { Button, Dialog, Switch } from "nsh/base";
import type { FileBrowserClient } from "../api";
import type { ResourceItem, ScopeInfo } from "../types";
import { joinPath, normalizePath, parentPath, splitBreadcrumbs } from "../utils";

export interface FolderPickerResult {
  targetSource: string;
  targetPath: string;
  overwrite: boolean;
  rename: boolean;
}

export interface FolderPickerModalProps {
  open: () => boolean;
  mode: () => "move" | "copy";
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

  const loadDir = async (src: string, path: string) => {
    const cli = props.client();
    if (!cli || !src) return;
    loading.set(true);
    error.set(null);
    try {
      const info = await cli.getResource(src, path);
      const list = (info.folders || [])
        .map((f) => ({ ...f, isDir: true, type: "directory" }))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
      folders.set(list);
    } catch (err) {
      error.set(err instanceof Error ? err.message : String(err));
      folders.set([]);
    } finally {
      loading.set(false);
    }
  };

  effect(() => {
    if (props.open()) {
      const s = props.initialSource();
      const p = normalizePath(props.initialPath());
      source.set(s);
      currentPath.set(p);
      overwrite.set(false);
      autoRename.set(true);
      void loadDir(s, p);
    }
  });

  const navigate = (nextPath: string) => {
    const norm = normalizePath(nextPath);
    currentPath.set(norm);
    void loadDir(source(), norm);
  };

  const switchSource = (nextSource: string) => {
    source.set(nextSource);
    currentPath.set("/");
    void loadDir(nextSource, "/");
  };

  const actionLabel = () => (props.mode() === "move" ? "移动" : "复制");

  return (
    <Dialog
      open={props.open()}
      animation="slide"
      backdropClass="bg-black/55 items-center justify-center px-4 py-8"
      class="w-full max-w-[420px] h-[540px] rounded-2xl border border-border bg-card overflow-hidden"
      onOpenChange={(e) => {
        if (!e.open) props.onCancel();
      }}
      accessibilityLabel={`选择${actionLabel()}目标目录`}
      testID="folder-picker-modal"
    >
      {/* Header */}
      <View class="border-b border-border px-4 py-3.5 gap-1">
        <View class="flex-row items-center justify-between">
          <Text class="text-base font-semibold text-card-foreground">
            {`${actionLabel()} ${props.itemCount()} 项到…`}
          </Text>
          <Button
            onPress={props.onCancel}
            class="rounded-lg px-2.5 py-1 active:bg-muted"
          >
            <Text class="text-sm text-muted-foreground">关闭</Text>
          </Button>
        </View>
        <Text class="line-clamp-1 text-xs text-muted-foreground">
          {`${source()}:${currentPath()}`}
        </Text>
      </View>

      {/* Source pills if multiple */}
      <If when={props.scopes().length > 1}>
        <Scroll horizontal class="max-h-11 border-b border-border" contentClass="flex-row items-center gap-2 px-3 py-2">
          <Each of={props.scopes()} key={(s) => s.name}>
            {(sc) => (
              <Button
                onPress={() => switchSource(sc().name)}
                class={
                  source() === sc().name
                    ? "rounded-full bg-primary px-3 py-1"
                    : "rounded-full bg-secondary px-3 py-1"
                }
              >
                <Text
                  class={
                    source() === sc().name
                      ? "text-xs font-medium text-primary-foreground"
                      : "text-xs font-medium text-secondary-foreground"
                  }
                >
                  {sc().name}
                </Text>
              </Button>
            )}
          </Each>
        </Scroll>
      </If>

      {/* Breadcrumbs */}
      <Scroll horizontal class="max-h-10 border-b border-border bg-muted/40" contentClass="flex-row items-center gap-1 px-3 py-1.5">
        <Each of={splitBreadcrumbs(currentPath(), source() || "/")} key={(b) => b.path}>
          {(crumb, idx) => (
            <View class="flex-row items-center gap-1">
              <If when={idx() > 0}>
                <Text class="text-xs text-muted-foreground">/</Text>
              </If>
              <Button
                onPress={() => navigate(crumb().path)}
                class="rounded-md px-1.5 py-0.5 active:bg-muted"
              >
                <Text class="text-xs font-medium text-foreground">{crumb().label}</Text>
              </Button>
            </View>
          )}
        </Each>
      </Scroll>

      {/* Folder List */}
      <View class="flex-1">
        <If when={currentPath() !== "/"}>
          <Button
            onPress={() => navigate(parentPath(currentPath()))}
            class="flex-row items-center gap-3 border-b border-border/60 px-4 py-3 active:bg-muted/60"
          >
            <View class="h-8 w-8 items-center justify-center rounded-lg bg-muted">
              <Text class="text-xs font-bold text-muted-foreground">..</Text>
            </View>
            <Text class="text-sm font-medium text-foreground">返回上一级</Text>
          </Button>
        </If>

        <If when={Boolean(error())}>
          <View class="p-4">
            <Text class="text-sm text-destructive">{error() ?? ""}</Text>
          </View>
        </If>

        <List
          each={folders()}
          keyExtractor={(item) => item.name}
          refreshing={loading()}
          onRefresh={() => void loadDir(source(), currentPath())}
          class="flex-1"
          empty={
            <View class="items-center justify-center py-12 px-4">
              <Text class="text-sm text-muted-foreground">
                {loading() ? "正在加载目录…" : "此目录下没有子文件夹"}
              </Text>
            </View>
          }
        >
          {(item) => (
            <Button
              onPress={() => navigate(joinPath(currentPath(), item().name))}
              class="flex-row items-center gap-3 border-b border-border/50 px-4 py-3 active:bg-muted/60"
            >
              <View class="h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15">
                <Text class="text-[11px] font-bold text-amber-600 dark:text-amber-400">DIR</Text>
              </View>
              <Text class="flex-1 line-clamp-1 text-sm font-medium text-foreground">
                {item().name}
              </Text>
              <Text class="text-xs text-muted-foreground">{">"}</Text>
            </Button>
          )}
        </List>
      </View>

      {/* Options + Confirm footer */}
      <View class="border-t border-border bg-muted/20 px-4 py-3 gap-2.5">
        <View class="flex-row items-center justify-between">
          <Text class="text-xs text-muted-foreground">同名时覆盖目标文件</Text>
          <Switch
            checked={overwrite()}
            onChange={(e) => {
              overwrite.set(e.checked);
              if (e.checked) autoRename.set(false);
            }}
            trackClass="h-6 w-11 rounded-full bg-muted p-0.5 checked:bg-primary"
            thumbClass="h-5 w-5 rounded-full bg-background checked:translate-x-5"
          />
        </View>

        <View class="flex-row justify-end gap-2.5">
          <Button
            onPress={props.onCancel}
            class="h-10 items-center justify-center rounded-xl border border-border bg-secondary px-4 active:bg-secondary/80"
          >
            <Text class="text-sm font-medium text-secondary-foreground">取消</Text>
          </Button>
          <Button
            testID="folder-picker-confirm"
            onPress={() =>
              props.onConfirm({
                targetSource: source(),
                targetPath: currentPath(),
                overwrite: overwrite(),
                rename: !overwrite() && autoRename(),
              })
            }
            class="h-10 items-center justify-center rounded-xl bg-primary px-4 active:bg-primary/90"
          >
            <Text class="text-sm font-medium text-primary-foreground">
              {`${actionLabel()}到此处`}
            </Text>
          </Button>
        </View>
      </View>
    </Dialog>
  );
}
