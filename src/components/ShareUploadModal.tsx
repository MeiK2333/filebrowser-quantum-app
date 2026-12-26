import { LocalFiles } from "fbq-downloader";
import { batch, computed, effect, List, Scroll, signal, Text, View } from "nsh";
import { Haptics } from "nsh/mobile";
import { ApiError, type FileBrowserClient } from "../api";
import type { IncomingSharedFile } from "../store";
import type { ResourceItem, ScopeInfo } from "../types";
import {
  Banner,
  Button,
  CategoryThumbnail,
  DialogHeader,
  EmptyState,
  Icon,
  IconButton,
  ModalDialog,
  MOTION,
  PressableRow,
  SegmentedTabs,
  Switch,
  type ToastTone,
} from "../ui";
import {
  formatBytes,
  getFileCategory,
  joinPath,
  normalizePath,
  parentPath,
  splitBreadcrumbs,
} from "../utils";
import { InputDialog } from "./InputDialog";

export interface ShareUploadResult {
  targetSource: string;
  targetPath: string;
  uploadedCount: number;
}

export interface ShareUploadModalProps {
  files: () => IncomingSharedFile[];
  client: () => FileBrowserClient;
  scopes: () => ScopeInfo[];
  initialSource: () => string;
  initialPath: () => string;
  onRemoveFile: (path: string) => void;
  onCancel: () => void;
  onUploaded: (result: ShareUploadResult) => void;
  onDisconnect: (reason?: string) => void;
  onToast: (message: string, tone?: ToastTone) => void;
}

export function ShareUploadModal(props: ShareUploadModalProps) {
  const source = signal("");
  const currentPath = signal("/");
  const folders = signal<ResourceItem[]>([]);
  const loading = signal(false);
  const error = signal<string | null>(null);
  const overwrite = signal(true);
  const uploading = signal(false);
  const uploadProgress = signal<string | null>(null);
  const mkdirOpen = signal(false);
  const mkdirBusy = signal(false);

  let loadSeq = 0;
  let wasOpen = false;

  const isOpen = computed(() => props.files().length > 0);

  const canCreateInTarget = computed(() => {
    const scope = props.scopes().find((s) => s.name === source());
    return scope ? scope.permissions.create : true;
  });

  const loadDir = async (src: string, path: string) => {
    if (!src) return;
    const seq = ++loadSeq;
    batch(() => {
      loading.set(true);
      error.set(null);
    });
    try {
      const info = await props.client().getResource(src, path);
      if (seq !== loadSeq) return;
      const list = (info.folders || [])
        .map((f) => ({ ...f, isDir: true, type: "directory" }))
        .sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }),
        );
      folders.set(list);
    } catch (err) {
      if (seq !== loadSeq) return;
      if (err instanceof ApiError && err.status === 401) {
        props.onDisconnect("登录会话已过期，请重新登录。");
        return;
      }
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
    const openNow = isOpen();
    if (openNow && !wasOpen) {
      wasOpen = true;
      const available = props.scopes();
      const preferred = props.initialSource();
      const preferredScope = available.find((s) => s.name === preferred);
      const writableFallback = available.find((s) => s.permissions.create);
      const nextSource =
        preferredScope && preferredScope.permissions.create
          ? preferredScope.name
          : (writableFallback?.name ?? preferred ?? available[0]?.name ?? "");
      const nextPath =
        nextSource === preferred ? normalizePath(props.initialPath()) : "/";
      let cancelled = false;
      queueMicrotask(() => {
        if (cancelled) return;
        batch(() => {
          source.set(nextSource);
          currentPath.set(nextPath);
          overwrite.set(true);
          uploading.set(false);
          uploadProgress.set(null);
          error.set(null);
        });
        void loadDir(nextSource, nextPath);
      });
      return () => {
        cancelled = true;
      };
    } else if (!openNow) {
      wasOpen = false;
    }
  });

  const navigate = (nextPath: string) => {
    if (uploading()) return;
    const norm = normalizePath(nextPath);
    currentPath.set(norm);
    void loadDir(source(), norm);
  };

  const switchSource = (nextSource: string) => {
    if (uploading()) return;
    batch(() => {
      source.set(nextSource);
      currentPath.set("/");
    });
    void loadDir(nextSource, "/");
  };

  const handleCreateFolder = async (name: string) => {
    mkdirBusy.set(true);
    try {
      const nextFolderPath = joinPath(currentPath(), name);
      await props.client().createDirectory(source(), nextFolderPath);
      mkdirOpen.set(false);
      props.onToast(`已创建文件夹「${name}」`, "success");
      currentPath.set(nextFolderPath);
      await loadDir(source(), nextFolderPath);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        mkdirOpen.set(false);
        props.onDisconnect("登录会话已过期，请重新登录。");
        return;
      }
      props.onToast(`创建文件夹失败：${err instanceof Error ? err.message : String(err)}`, "error");
    } finally {
      mkdirBusy.set(false);
    }
  };

  const handleUpload = async () => {
    const targetSource = source();
    const targetPath = currentPath();
    const queue = props.files();
    if (!targetSource || queue.length === 0 || uploading() || !canCreateInTarget()) return;

    batch(() => {
      uploading.set(true);
      error.set(null);
    });

    let okCount = 0;
    let failCount = 0;
    let lastError = "";

    for (let i = 0; i < queue.length; i++) {
      const entry = queue[i];
      uploadProgress.set(`正在上传 (${i + 1}/${queue.length})：${entry.name}`);
      try {
        const dest = joinPath(targetPath, entry.name);
        const url = props.client().uploadUrl(targetSource, dest, overwrite());
        const res = await LocalFiles.uploadFile({
          localPath: entry.path,
          url,
          authToken: props.client().token || undefined,
          contentType: entry.mimeType || "application/octet-stream",
        });
        if (res.ok) {
          okCount += 1;
          props.onRemoveFile(entry.path);
        } else if (res.status === 401) {
          batch(() => {
            uploading.set(false);
            uploadProgress.set(null);
          });
          props.onDisconnect("登录会话已过期，请重新登录。");
          return;
        } else {
          failCount += 1;
          lastError = res.message || `HTTP ${res.status}`;
        }
      } catch (err) {
        failCount += 1;
        lastError = err instanceof Error ? err.message : String(err);
      }
    }

    batch(() => {
      uploading.set(false);
      uploadProgress.set(null);
    });

    if (failCount === 0) {
      Haptics.notification("success");
      const loc = `${targetSource}:${targetPath}`;
      props.onToast(`已上传 ${okCount} 个文件到 ${loc}`, "success");
      props.onCancel();
      props.onUploaded({ targetSource, targetPath, uploadedCount: okCount });
    } else {
      Haptics.notification("error");
      error.set(
        `有 ${failCount} 个文件上传失败${lastError ? `：${lastError}` : ""}`,
      );
      if (okCount > 0) {
        props.onToast(`已上传 ${okCount} 个，${failCount} 个失败`, "warning");
        props.onUploaded({ targetSource, targetPath, uploadedCount: okCount });
      }
    }
  };

  return (
    <>
      <ModalDialog
        open={isOpen()}
        variant="tall"
        accessibilityLabel="上传分享文件到指定目录"
        testID="share-upload-modal"
        onOpenChange={(e) => {
          if (!e.open && !uploading()) props.onCancel();
        }}
      >
        <DialogHeader
          title={`上传分享文件 (${props.files().length})`}
          subtitle={`${source()}:${currentPath()}`}
          onClose={() => {
            if (!uploading()) props.onCancel();
          }}
        />

        {/* Shared Files Summary Strip */}
        <View class="border-b border-border bg-muted/25 px-3 py-2 gap-1.5">
          <Scroll
            class="max-h-28"
            contentClass="gap-1.5"
          >
            <Each of={props.files()} key={(f) => f.path}>
              {(item) => {
                const category = () =>
                  getFileCategory({ name: item().name, type: item().mimeType });
                return (
                  <View class="flex-row items-center gap-2 rounded-(--radius-sm) border border-border/70 bg-card px-2.5 py-1.5">
                    <CategoryThumbnail category={category()} size="sm" />
                    <View class="flex-1 min-w-0">
                      <Text class="line-clamp-1 text-xs font-medium text-foreground">
                        {item().name}
                      </Text>
                      <View class="flex-row items-center gap-1.5">
                        <Text class="text-xs text-muted-foreground">
                          {item().size !== null ? formatBytes(item().size) : "准备上传"}
                        </Text>
                      </View>
                    </View>
                    <If when={!uploading()}>
                      <IconButton
                        icon="close"
                        size="sm"
                        accessibilityLabel={`移除 ${item().name}`}
                        onPress={() => props.onRemoveFile(item().path)}
                      />
                    </If>
                  </View>
                );
              }}
            </Each>
          </Scroll>
        </View>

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

        {/* Breadcrumbs + quick mkdir */}
        <View class="flex-row items-center border-b border-border bg-muted/35 pe-2">
          <Scroll
            horizontal
            fadingEdgeLength={MOTION.scrollFadingEdge}
            class="flex-1"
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
                    disabled={uploading()}
                    onPress={() => navigate(crumb().path)}
                    class="px-2"
                  />
                </View>
              )}
            </Each>
          </Scroll>

          <IconButton
            testID="share-upload-mkdir-btn"
            icon="folderPlus"
            size="sm"
            disabled={uploading() || !canCreateInTarget()}
            accessibilityLabel="在当前目录新建文件夹"
            onPress={() => mkdirOpen.set(true)}
          />
        </View>

        {/* Upload progress / permission / error banners */}
        <If when={Boolean(uploadProgress())}>
          <Banner variant="bar" tone="info" message={uploadProgress() ?? ""} />
        </If>

        <If when={!canCreateInTarget()}>
          <View class="px-3 pt-2.5">
            <Banner tone="warning" message="当前数据源没有上传权限，请切换到有写入权限的数据源。" />
          </View>
        </If>

        <If when={Boolean(error())}>
          <View class="px-3 pt-2.5">
            <Banner tone="destructive" message={error() ?? ""} />
          </View>
        </If>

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
          <View class="flex-row items-center justify-between gap-2">
            <Text class="text-xs text-muted-foreground">同名时覆盖目标文件</Text>
            <Switch
              checked={overwrite()}
              disabled={uploading()}
              accessibilityLabel="同名时覆盖目标文件"
              onChange={(e) => overwrite.set(e.checked)}
            />
          </View>

          <View class="flex-row justify-end gap-2">
            <Button
              testID="share-upload-cancel"
              variant="outline"
              size="md"
              label="取消"
              disabled={uploading()}
              onPress={props.onCancel}
            />
            <Button
              testID="share-upload-confirm"
              variant="primary"
              size="md"
              leadingIcon="upload"
              disabled={uploading() || !canCreateInTarget() || props.files().length === 0}
              label={
                uploading()
                  ? "正在上传…"
                  : `上传 ${props.files().length} 项到此处`
              }
              onPress={() => void handleUpload()}
            />
          </View>
        </View>
      </ModalDialog>

      <InputDialog
        open={mkdirOpen}
        title={() => "新建目标文件夹"}
        confirmLabel={() => "创建"}
        placeholder={() => "输入文件夹名称"}
        initialValue={() => ""}
        busy={mkdirBusy}
        onCancel={() => mkdirOpen.set(false)}
        onConfirm={(val) => void handleCreateFolder(val)}
      />
    </>
  );
}
