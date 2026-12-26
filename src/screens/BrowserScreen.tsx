import {
  batch,
  Clipboard,
  computed,
  effect,
  keyboardFrame,
  keymap,
  List,
  openUrl,
  Picker,
  safeArea,
  Scroll,
  signal,
  Text,
  View,
} from "nsh";
import { BackHandler, Haptics } from "nsh/mobile";
import type { DownloadTask } from "fbq-downloader";
import { ApiError, type FileBrowserClient } from "../api";
import { DownloadsModal } from "../components/DownloadsModal";
import { FolderPickerModal, type FolderPickerResult } from "../components/FolderPickerModal";
import { InputDialog } from "../components/InputDialog";
import {
  PreviewModal,
  type LocalDownloadPreviewInfo,
  type PreviewTarget,
} from "../components/PreviewModal";
import { ShareModal } from "../components/ShareModal";
import { ShareUploadModal } from "../components/ShareUploadModal";
import type { IncomingSharedFile } from "../store";
import {
  activeDownloadCount,
  enqueueResourcesDownload,
  refreshDownloads,
  toLocalFileUrl,
} from "../downloads";
import type {
  AppPreferences,
  ResourceItem,
  ScopeInfo,
  SearchResult,
  ServerProfile,
  SortDir,
  SortKey,
  ThemeScheme,
  UserInfo,
} from "../types";
import {
  Badge,
  Banner,
  BottomSheet,
  Button,
  Card,
  CategoryThumbnail,
  Checkbox,
  confirmAction,
  EmptyState,
  Icon,
  IconButton,
  MOTION,
  PressableRow,
  SectionHeading,
  SegmentedTabs,
  SelectableCard,
  Separator,
  SheetActionItem,
  Switch,
  TextInput,
  UiGalleryModal,
  type TabOption,
  type ToastTone,
} from "../ui";
import {
  fileName,
  formatBytes,
  formatDate,
  getFileCategory,
  isDirItem,
  isExtractableArchive,
  joinPath,
  normalizePath,
  parentPath,
  sortResourceItems,
  splitBreadcrumbs,
} from "../utils";

export interface BrowserScreenProps {
  profile: () => ServerProfile;
  client: () => FileBrowserClient;
  user: () => UserInfo;
  preferences: () => AppPreferences;
  initialSource?: string;
  initialPath?: string;
  pendingSharedFiles?: () => IncomingSharedFile[];
  onRemoveSharedFile?: (path: string) => void;
  onClearSharedFiles?: () => void;
  onUpdatePreferences: (patch: Partial<AppPreferences>) => void;
  onLocationChange: (source: string, path: string) => void;
  onDisconnect: (reason?: string) => void;
  onToast: (message: string, tone?: ToastTone) => void;
}

type InputDialogMode =
  | null
  | { kind: "mkdir" }
  | { kind: "newfile" }
  | { kind: "rename"; item: ResourceItem }
  | { kind: "archive"; items: ResourceItem[] };

type MoveCopyPending = {
  mode: "move" | "copy";
  items: ResourceItem[];
} | null;

const SORT_OPTIONS: readonly TabOption<SortKey>[] = [
  { value: "name", label: "名称" },
  { value: "modified", label: "时间" },
  { value: "size", label: "大小" },
  { value: "type", label: "类型" },
];

const THEME_OPTIONS: readonly TabOption<ThemeScheme>[] = [
  { value: "system", label: "跟随系统" },
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
];

const CONCURRENT_DOWNLOAD_OPTIONS: readonly TabOption<"1" | "2" | "3">[] = [
  { value: "1", label: "1 个" },
  { value: "2", label: "2 个" },
  { value: "3", label: "3 个" },
];

export function BrowserScreen(props: BrowserScreenProps) {
  const scopes = computed<ScopeInfo[]>(() => props.user().scopes || []);
  const defaultSource = () => {
    const scs = scopes();
    if (props.initialSource && scs.some((s) => s.name === props.initialSource)) {
      return props.initialSource;
    }
    return scs[0]?.name ?? "";
  };

  const currentSource = signal<string>(defaultSource());
  const currentPath = signal<string>(normalizePath(props.initialPath || "/"));
  const rawItems = signal<ResourceItem[]>([]);
  const loading = signal<boolean>(false);
  const error = signal<string | null>(null);
  const uploadStatus = signal<string | null>(null);

  // Selection mode
  const selectMode = signal<boolean>(false);
  const selectedNames = signal<string[]>([]);

  // Search mode
  const searchOpen = signal<boolean>(false);
  const searchQuery = signal<string>("");
  const searchLoading = signal<boolean>(false);
  const searchResults = signal<SearchResult[]>([]);
  const searchError = signal<string | null>(null);

  // Sheets & Modals
  const actionItem = signal<ResourceItem | null>(null);
  const settingsOpen = signal<boolean>(false);
  const createMenuOpen = signal<boolean>(false);
  const downloadsOpen = signal<boolean>(false);
  const galleryOpen = signal<boolean>(false);
  const inputDialogMode = signal<InputDialogMode>(null);
  const inputBusy = signal<boolean>(false);
  const moveCopyPending = signal<MoveCopyPending>(null);
  const previewTarget = signal<PreviewTarget | null>(null);
  const shareTarget = signal<{ source: string; path: string } | null>(null);

  let loadSeq = 0;
  let searchSeq = 0;

  const currentScopeInfo = computed(
    () => scopes().find((s) => s.name === currentSource()) ?? scopes()[0],
  );
  const canCreate = computed(() => currentScopeInfo()?.permissions?.create ?? true);
  const canModify = computed(() => currentScopeInfo()?.permissions?.modify ?? true);
  const canDelete = computed(() => currentScopeInfo()?.permissions?.delete ?? true);
  const canShare = computed(() => props.user().permissions?.share ?? true);

  const visibleItems = computed<ResourceItem[]>(() => {
    const prefs = props.preferences();
    const filtered = prefs.showHidden
      ? rawItems()
      : rawItems().filter((item) => !item.hidden && !item.name.startsWith("."));
    return sortResourceItems(filtered, prefs.sortKey, prefs.sortDir);
  });

  const selectedItems = computed<ResourceItem[]>(() => {
    const set = new Set(selectedNames());
    return visibleItems().filter((i) => set.has(i.name));
  });

  const handleApiError = (err: unknown, fallback: string) => {
    if (err instanceof ApiError && err.status === 401) {
      props.onDisconnect("登录会话已过期，请重新登录。");
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    error.set(msg || fallback);
    props.onToast(msg || fallback, "error");
  };

  const loadDirectory = async (src = currentSource(), path = currentPath()) => {
    if (!src) {
      batch(() => {
        error.set("当前账号没有可访问的数据源。");
        rawItems.set([]);
      });
      return;
    }
    const seq = ++loadSeq;
    batch(() => {
      loading.set(true);
      error.set(null);
    });
    try {
      const info = await props.client().getResource(src, path);
      if (seq !== loadSeq) return;
      const folders: ResourceItem[] = (info.folders || []).map((f) => ({
        ...f,
        isDir: true,
        type: "directory",
        source: src,
      }));
      const files: ResourceItem[] = (info.files || []).map((f) => ({
        ...f,
        isDir: false,
        source: src,
      }));
      rawItems.set([...folders, ...files]);
      props.onLocationChange(src, normalizePath(path));
    } catch (err) {
      if (seq !== loadSeq) return;
      handleApiError(err, "加载目录失败");
    } finally {
      if (seq === loadSeq) {
        loading.set(false);
      }
    }
  };

  effect(() => {
    const src = currentSource();
    const path = currentPath();
    batch(() => {
      selectedNames.set([]);
      selectMode.set(false);
    });
    void loadDirectory(src, path);
  });

  // Keyboard shortcuts for desktop / hardware keyboard users
  keymap.bind("mod+f", () => {
    searchOpen.set(true);
  });
  keymap.bind("mod+r", () => {
    void loadDirectory();
  });

  // Android hardware back button handling for non-modal screen state
  // (modals & sheets natively intercept Back before BackHandler runs).
  BackHandler.on("press", () => {
    if (searchOpen()) {
      searchOpen.set(false);
      return true;
    }
    if (selectMode()) {
      batch(() => {
        selectMode.set(false);
        selectedNames.set([]);
      });
      return true;
    }
    if (currentPath() !== "/") {
      currentPath.set(parentPath(currentPath()));
      return true;
    }
    return false;
  });

  const navigateTo = (nextPath: string) => {
    currentPath.set(normalizePath(nextPath));
  };

  const switchSource = (nextSource: string) => {
    if (nextSource === currentSource()) return;
    batch(() => {
      currentSource.set(nextSource);
      currentPath.set("/");
    });
  };

  const toggleSelectItem = (name: string) => {
    selectedNames.update((prev) =>
      prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name],
    );
  };

  const enterSelectMode = (item: ResourceItem) => {
    try {
      Haptics.selection();
    } catch {
      // ignore on platforms without haptics
    }
    batch(() => {
      selectMode.set(true);
      selectedNames.set([item.name]);
    });
  };

  const setSelectAll = (checked: boolean) => {
    if (checked) {
      selectedNames.set(visibleItems().map((i) => i.name));
    } else {
      selectedNames.set([]);
    }
  };

  const openItem = (item: ResourceItem) => {
    if (selectMode()) {
      toggleSelectItem(item.name);
      return;
    }
    if (isDirItem(item)) {
      navigateTo(joinPath(currentPath(), item.name));
    } else {
      previewTarget.set({
        source: currentSource(),
        dirPath: currentPath(),
        item,
        siblings: visibleItems(),
      });
    }
  };

  // --- Search ---
  const runSearch = async () => {
    const q = searchQuery().trim();
    if (!q) {
      searchResults.set([]);
      return;
    }
    const seq = ++searchSeq;
    batch(() => {
      searchLoading.set(true);
      searchError.set(null);
    });
    try {
      const res = await props.client().search(q, [currentSource()], 100);
      if (seq !== searchSeq) return;
      searchResults.set(res);
    } catch (err) {
      if (seq !== searchSeq) return;
      searchError.set(err instanceof Error ? err.message : String(err));
    } finally {
      if (seq === searchSeq) {
        searchLoading.set(false);
      }
    }
  };

  const openSearchResult = (res: SearchResult) => {
    const norm = normalizePath(res.path);
    const targetSource = res.source || currentSource();
    if (res.type === "directory") {
      batch(() => {
        searchOpen.set(false);
        if (targetSource !== currentSource()) currentSource.set(targetSource);
        currentPath.set(norm);
      });
    } else {
      const parent = parentPath(norm);
      const syntheticItem: ResourceItem = {
        name: fileName(norm),
        path: norm,
        source: targetSource,
        size: res.size,
        type: res.type,
        modified: res.modified,
        created: res.created,
        hasPreview: res.hasPreview,
        isDir: false,
      };
      batch(() => {
        searchOpen.set(false);
        if (targetSource !== currentSource()) currentSource.set(targetSource);
        currentPath.set(parent);
        previewTarget.set({
          source: targetSource,
          dirPath: parent,
          item: syntheticItem,
          siblings: [syntheticItem],
        });
      });
    }
  };

  // --- Upload Files & Images ---
  const uploadPickedFiles = async (files: { name: string; file: File }[]) => {
    if (files.length === 0) return;
    let okCount = 0;
    let failCount = 0;
    for (let i = 0; i < files.length; i++) {
      const entry = files[i];
      uploadStatus.set(`正在上传 (${i + 1}/${files.length})：${entry.name}`);
      try {
        const dest = joinPath(currentPath(), entry.name);
        await props.client().uploadFile(currentSource(), dest, entry.file, {
          override: true,
          contentType: entry.file.type || "application/octet-stream",
        });
        okCount += 1;
      } catch (err) {
        failCount += 1;
        if (err instanceof ApiError && err.status === 401) {
          uploadStatus.set(null);
          props.onDisconnect("登录会话已过期，请重新登录。");
          return;
        }
      }
    }
    uploadStatus.set(null);
    if (failCount === 0) {
      props.onToast(`已上传 ${okCount} 个文件`, "success");
    } else {
      props.onToast(`上传完成：${okCount} 个已上传，${failCount} 个失败`, "warning");
    }
    await loadDirectory();
  };

  const handlePickFiles = async () => {
    createMenuOpen.set(false);
    try {
      const picked = await Picker.pickFiles({ multiple: true });
      if (!picked || picked.length === 0) return;
      const valid: { name: string; file: File }[] = [];
      let tooLarge = 0;
      for (const p of picked) {
        if (p.status === "read" && p.file) {
          valid.push({ name: p.name, file: p.file });
        } else {
          tooLarge += 1;
        }
      }
      if (tooLarge > 0) {
        props.onToast(`有 ${tooLarge} 个文件超过单文件读取上限，已跳过`, "warning");
      }
      await uploadPickedFiles(valid);
    } catch (err) {
      props.onToast(`选择文件失败：${err instanceof Error ? err.message : String(err)}`, "error");
    }
  };

  const handlePickImages = async () => {
    createMenuOpen.set(false);
    try {
      const picked = await Picker.pickImages({ multiple: true });
      if (!picked || picked.length === 0) return;
      await uploadPickedFiles(picked.map((p) => ({ name: p.file.name, file: p.file })));
    } catch (err) {
      props.onToast(`选择图片失败：${err instanceof Error ? err.message : String(err)}`, "error");
    }
  };

  // --- Download (in-app primary + browser fallback) ---
  const handleDownloadItems = (items: ResourceItem[]) => {
    if (items.length === 0) return;
    enqueueResourcesDownload({
      client: props.client(),
      serverName: props.profile().name,
      source: currentSource(),
      currentPath: currentPath(),
      items,
    });
  };

  const handleBrowserDownloadItems = async (items: ResourceItem[]) => {
    if (items.length === 0) return;
    const paths = items.map((i) => joinPath(currentPath(), i.name));
    const url = props.client().downloadUrl(currentSource(), paths, false, "zip");
    const res = await openUrl(url);
    if (!res.opened) {
      await Clipboard.writeText(url);
      props.onToast("无法打开浏览器，已复制下载链接", "warning");
    } else {
      props.onToast(
        items.length === 1 ? `已在浏览器开始下载 ${items[0].name}` : `已在浏览器打包下载 ${items.length} 项`,
      );
    }
  };

  const handleOpenLocalPreview = (task: DownloadTask, completedSiblings: DownloadTask[]) => {
    const toItem = (t: DownloadTask): ResourceItem => ({
      name: t.fileName,
      size: t.totalBytes ?? t.downloadedBytes,
      type: t.mimeType,
      modified: t.completedAt ? new Date(t.completedAt).toISOString() : undefined,
      path: t.localPath,
      source: t.source,
      isDir: false,
    });
    const toLocalInfo = (t: DownloadTask): LocalDownloadPreviewInfo => ({
      taskId: t.id,
      localPath: t.localPath,
      fileUrl: toLocalFileUrl(t.localPath),
      exportedUri: t.exportedUri,
    });
    const localSiblingsByName: Record<string, LocalDownloadPreviewInfo> = {};
    for (const s of completedSiblings) {
      localSiblingsByName[s.fileName] = toLocalInfo(s);
    }
    previewTarget.set({
      source: task.source,
      dirPath: "/",
      item: toItem(task),
      siblings: completedSiblings.map(toItem),
      localDownload: toLocalInfo(task),
      localSiblingsByName,
    });
  };

  const handleCopyDownloadLink = async (item: ResourceItem) => {
    const path = joinPath(currentPath(), item.name);
    const url = props.client().downloadUrl(currentSource(), [path], false);
    await Clipboard.writeText(url);
    props.onToast("已复制下载链接", "success");
  };

  // --- Delete ---
  const confirmDeleteItems = async (items: ResourceItem[]) => {
    if (items.length === 0) return;
    const title =
      items.length === 1
        ? `删除「${items[0].name}」？`
        : `删除选中的 ${items.length} 个项目？`;
    const confirmed = await confirmAction({
      title,
      description: "此操作无法撤销，项目将从服务器永久移除。",
      confirmLabel: "删除",
      destructive: true,
    });
    if (!confirmed) return;

    try {
      if (items.length === 1) {
        await props
          .client()
          .deleteResource(currentSource(), joinPath(currentPath(), items[0].name));
      } else {
        await props.client().bulkDelete(
          items.map((i) => ({
            source: currentSource(),
            path: joinPath(currentPath(), i.name),
          })),
        );
      }
      batch(() => {
        selectMode.set(false);
        selectedNames.set([]);
      });
      const label = items.length === 1 ? `「${items[0].name}」` : `${items.length} 个项目`;
      props.onToast(`已删除 ${label}`);
      await loadDirectory();
    } catch (err) {
      handleApiError(err, "删除失败");
    }
  };

  // --- Extract archive ---
  const handleExtractArchive = async (item: ResourceItem) => {
    actionItem.set(null);
    const srcPath = joinPath(currentPath(), item.name);
    try {
      await props.client().extractArchive({
        fromSource: currentSource(),
        toSource: currentSource(),
        path: srcPath,
        destination: currentPath(),
        deleteAfter: false,
      });
      props.onToast(`已解压 ${item.name}`, "success");
      await loadDirectory();
    } catch (err) {
      handleApiError(err, "解压失败");
    }
  };

  // --- Input Dialog Confirm (mkdir / newfile / rename / archive) ---
  const handleInputDialogConfirm = async (value: string) => {
    const mode = inputDialogMode();
    if (!mode) return;
    inputBusy.set(true);
    try {
      if (mode.kind === "mkdir") {
        await props.client().createDirectory(currentSource(), joinPath(currentPath(), value));
        props.onToast(`已创建文件夹「${value}」`, "success");
      } else if (mode.kind === "newfile") {
        await props.client().uploadFile(currentSource(), joinPath(currentPath(), value), "", {
          override: false,
          contentType: "text/plain; charset=utf-8",
        });
        props.onToast(`已创建文件「${value}」`, "success");
      } else if (mode.kind === "rename") {
        const fromPath = joinPath(currentPath(), mode.item.name);
        const toPath = joinPath(currentPath(), value);
        if (fromPath !== toPath) {
          const res = await props.client().moveOrCopy(
            "rename",
            [
              {
                fromSource: currentSource(),
                fromPath,
                toSource: currentSource(),
                toPath,
              },
            ],
            { overwrite: false, rename: false },
          );
          if (res.failed && res.failed.length > 0) {
            throw new Error(res.failed[0].message || "重命名失败");
          }
          props.onToast(`已重命名为「${value}」`, "success");
        }
      } else if (mode.kind === "archive") {
        const archiveName =
          value.endsWith(".zip") || value.endsWith(".tar.gz") ? value : `${value}.zip`;
        const format: "zip" | "tar.gz" = archiveName.endsWith(".tar.gz") ? "tar.gz" : "zip";
        await props.client().createArchive({
          fromSource: currentSource(),
          toSource: currentSource(),
          paths: mode.items.map((i) => joinPath(currentPath(), i.name)),
          destination: joinPath(currentPath(), archiveName),
          format,
        });
        batch(() => {
          selectMode.set(false);
          selectedNames.set([]);
        });
        props.onToast(`已创建压缩包「${archiveName}」`, "success");
      }
      inputDialogMode.set(null);
      await loadDirectory();
    } catch (err) {
      handleApiError(err, "操作失败");
    } finally {
      inputBusy.set(false);
    }
  };

  // --- Move / Copy confirm ---
  const handleMoveCopyConfirm = async (res: FolderPickerResult) => {
    const pending = moveCopyPending();
    if (!pending) return;
    moveCopyPending.set(null);
    try {
      const items = pending.items.map((item) => ({
        fromSource: currentSource(),
        fromPath: joinPath(currentPath(), item.name),
        toSource: res.targetSource,
        toPath: joinPath(res.targetPath, item.name),
      }));
      const resp = await props.client().moveOrCopy(pending.mode, items, {
        overwrite: res.overwrite,
        rename: res.rename,
      });
      const ok = resp.succeeded?.length ?? items.length;
      const fail = resp.failed?.length ?? 0;
      const verb = pending.mode === "move" ? "移动" : "复制";
      if (fail > 0) {
        props.onToast(`${verb}完成：${ok} 项已完成，${fail} 项失败`, "warning");
      } else {
        props.onToast(`已${verb} ${ok} 项`, "success");
      }
      batch(() => {
        selectMode.set(false);
        selectedNames.set([]);
      });
      await loadDirectory();
    } catch (err) {
      handleApiError(err, "移动或复制失败");
    }
  };

  const inputDialogTitle = () => {
    const m = inputDialogMode();
    if (!m) return "";
    if (m.kind === "mkdir") return "新建文件夹";
    if (m.kind === "newfile") return "新建文本文件";
    if (m.kind === "rename") return "重命名";
    return "创建压缩包";
  };

  const inputDialogConfirmLabel = () => {
    const m = inputDialogMode();
    if (!m) return "确认";
    if (m.kind === "mkdir" || m.kind === "newfile") return "创建";
    if (m.kind === "rename") return "重命名";
    return "压缩";
  };

  const inputDialogPlaceholder = () => {
    const m = inputDialogMode();
    if (!m) return "";
    if (m.kind === "mkdir") return "输入文件夹名称";
    if (m.kind === "newfile") return "例如 notes.txt";
    if (m.kind === "rename") return "输入新名称";
    return "archive.zip";
  };

  const inputDialogInitial = () => {
    const m = inputDialogMode();
    if (!m) return "";
    if (m.kind === "rename") return m.item.name;
    if (m.kind === "archive") {
      return m.items.length === 1 ? `${m.items[0].name}.zip` : "archive.zip";
    }
    return "";
  };

  const previewUrlForItem = (item: ResourceItem) => {
    const cat = getFileCategory(item);
    if (cat === "image" && item.hasPreview) {
      return props.client().previewUrl(currentSource(), joinPath(currentPath(), item.name), "small");
    }
    return null;
  };

  return (
    <View
      testID="browser-screen"
      class="flex-1 bg-background pt-[env(safe-area-inset-top)]"
      style={{ paddingBottom: Math.max(safeArea().bottom, keyboardFrame().height) }}
    >
      {/* Top Header Bar */}
      <View class="flex-row items-center justify-between gap-2 border-b border-border bg-card ps-4 pe-2.5 py-2.5">
        <View class="flex-1 min-w-0 gap-0.5">
          <Text role="header" class="line-clamp-1 text-base font-bold text-foreground">
            {props.profile().name}
          </Text>
          <Text class="line-clamp-1 text-xs text-muted-foreground">
            {`${props.user().username} · ${currentSource() || "无数据源"}`}
          </Text>
        </View>

        <View class="flex-row items-center gap-1.5">
          <If
            when={activeDownloadCount() > 0}
            else={
              <IconButton
                testID="open-downloads-btn"
                icon="download"
                variant="secondary"
                size="sm"
                selected={downloadsOpen()}
                accessibilityLabel="下载管理"
                onPress={() => {
                  refreshDownloads();
                  downloadsOpen.set(true);
                }}
              />
            }
          >
            <Button
              testID="open-downloads-btn"
              variant="primary"
              size="sm"
              leadingIcon="download"
              label={String(activeDownloadCount())}
              accessibilityLabel={`下载管理，${activeDownloadCount()} 个任务进行中`}
              onPress={() => {
                refreshDownloads();
                downloadsOpen.set(true);
              }}
            />
          </If>

          <IconButton
            testID="toggle-search-btn"
            icon="search"
            variant="secondary"
            size="sm"
            selected={searchOpen()}
            accessibilityLabel={searchOpen() ? "关闭搜索" : "搜索文件"}
            onPress={() => {
              const next = !searchOpen();
              batch(() => {
                searchOpen.set(next);
                if (!next) {
                  searchQuery.set("");
                  searchResults.set([]);
                  searchError.set(null);
                }
              });
            }}
          />

          <IconButton
            testID="toggle-view-btn"
            icon={props.preferences().viewMode === "list" ? "grid" : "list"}
            variant="secondary"
            size="sm"
            accessibilityLabel={
              props.preferences().viewMode === "list" ? "切换为网格视图" : "切换为列表视图"
            }
            onPress={() =>
              props.onUpdatePreferences({
                viewMode: props.preferences().viewMode === "list" ? "grid" : "list",
              })
            }
          />

          <IconButton
            testID="open-settings-btn"
            icon="sliders"
            variant="secondary"
            size="sm"
            expanded={settingsOpen()}
            hasPopup={true}
            accessibilityLabel="排序与设置"
            onPress={() => settingsOpen.set(true)}
          />
        </View>
      </View>

      {/* Source Switcher Pills (shown when multiple sources exist) */}
      <If when={scopes().length > 1}>
        <View class="border-b border-border bg-card">
          <SegmentedTabs
            variant="pills"
            accessibilityLabel="数据源"
            options={scopes().map((s) => ({ value: s.name, label: s.name }))}
            value={currentSource()}
            onChange={(e) => switchSource(e.value)}
          />
        </View>
      </If>

      {/* Search Bar */}
      <If when={searchOpen()}>
        <View class="border-b border-border bg-card px-4 py-2.5 gap-2">
          <View class="flex-row items-center gap-2">
            <TextInput
              testID="search-input"
              size="sm"
              value={searchQuery()}
              placeholder={`在 ${currentSource()} 中搜索文件名…`}
              accessibilityLabel="搜索文件名"
              autoFocus={true}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              onChange={(e) => searchQuery.set(e.value)}
              onSubmit={() => void runSearch()}
              class="flex-1"
            />
            <Button
              testID="search-submit-btn"
              variant="primary"
              size="sm"
              disabled={searchLoading()}
              busy={searchLoading()}
              label={searchLoading() ? "查找中…" : "查找"}
              onPress={() => void runSearch()}
            />
          </View>
          <If when={Boolean(searchError())}>
            <Banner tone="destructive" message={searchError() ?? ""} />
          </If>
        </View>
      </If>

      {/* Breadcrumb Bar (hidden while showing search results) */}
      <If when={!searchOpen()}>
        <View class="flex-row items-center border-b border-border bg-muted/35 px-3 py-1.5 gap-1.5">
          <If when={currentPath() !== "/"}>
            <Button
              testID="go-parent-btn"
              variant="secondary"
              size="sm"
              leadingIcon="arrowUp"
              label="上级"
              onPress={() => navigateTo(parentPath(currentPath()))}
            />
          </If>

          <Scroll
            horizontal
            fadingEdgeLength={MOTION.scrollFadingEdge}
            class="flex-1"
            contentClass="flex-row items-center gap-0.5 px-1"
          >
            <Each
              of={splitBreadcrumbs(currentPath(), currentSource() || "/")}
              key={(b) => b.path}
            >
              {(crumb, idx) => (
                <View class="flex-row items-center gap-0.5">
                  <If when={idx() > 0}>
                    <Icon name="chevronRight" size="xs" color="muted-foreground" />
                  </If>
                  <Button
                    variant="ghost"
                    size="sm"
                    label={crumb().label}
                    onPress={() => navigateTo(crumb().path)}
                    class="px-2"
                  />
                </View>
              )}
            </Each>
          </Scroll>

          <Button
            testID="toggle-select-btn"
            variant={selectMode() ? "primary" : "ghost"}
            size="sm"
            label={selectMode() ? "完成" : "多选"}
            onPress={() => {
              if (selectMode()) {
                batch(() => {
                  selectMode.set(false);
                  selectedNames.set([]);
                });
              } else {
                selectMode.set(true);
              }
            }}
          />
        </View>
      </If>

      {/* Upload Status Banner */}
      <If when={Boolean(uploadStatus())}>
        <Banner variant="bar" tone="info" message={uploadStatus() ?? ""} />
      </If>

      {/* Error Banner */}
      <If when={Boolean(error())}>
        <Banner
          variant="bar"
          tone="destructive"
          message={error() ?? ""}
          action={
            <Button
              variant="danger-soft"
              size="sm"
              label="重试"
              onPress={() => void loadDirectory()}
            />
          }
        />
      </If>

      {/* MAIN CONTENT: Search Results OR File List / Grid */}
      <If
        when={searchOpen()}
        else={
          <View class="flex-1 min-h-0">
            {/* LIST MODE */}
            <If when={props.preferences().viewMode === "list"}>
              <List
                testID="file-list"
                each={visibleItems()}
                estimatedItemSize={68}
                keyExtractor={(item) => `${currentSource()}:${currentPath()}/${item.name}`}
                refreshing={loading()}
                onRefresh={() => void loadDirectory()}
                class="flex-1"
                empty={
                  <EmptyState
                    icon="folder"
                    title={loading() ? "正在加载文件列表…" : "当前目录为空"}
                    description={
                      !loading() && canCreate()
                        ? "点击下方按钮上传文件或新建文件夹"
                        : undefined
                    }
                  />
                }
              >
                {(item) => {
                  const isSelected = () => selectedNames().includes(item().name);
                  return (
                    <View
                      class={
                        isSelected()
                          ? "flex-row items-center border-b border-border/60 bg-primary/10 ps-3.5 pe-2 py-2 gap-2.5 transition-colors duration-150 motion-reduce:transition-none"
                          : "flex-row items-center border-b border-border/60 bg-background ps-3.5 pe-2 py-2 gap-2.5 transition-colors duration-150 motion-reduce:transition-none"
                      }
                    >
                      <If when={selectMode()}>
                        <Checkbox
                          checked={isSelected()}
                          accessibilityLabel={`选择 ${item().name}`}
                          onChange={() => toggleSelectItem(item().name)}
                        />
                      </If>

                      <PressableRow
                        selected={isSelected()}
                        accessibilityLabel={item().name}
                        onPress={() => openItem(item())}
                        onLongPress={() => enterSelectMode(item())}
                        class="flex-1"
                      >
                        <View class="flex-row items-center gap-3 py-0.5 pe-1">
                          <CategoryThumbnail
                            category={getFileCategory(item())}
                            previewUrl={previewUrlForItem(item())}
                            size="md"
                          />

                          <View class="flex-1 min-w-0 gap-0.5">
                            <Text class="line-clamp-1 text-sm font-medium text-foreground">
                              {item().name}
                            </Text>
                            <View class="flex-row items-center gap-2">
                              <Text class="text-xs text-muted-foreground tabular-nums">
                                {isDirItem(item()) ? "文件夹" : formatBytes(item().size)}
                              </Text>
                              <If when={Boolean(item().modified)}>
                                <Text class="text-xs text-muted-foreground tabular-nums">
                                  {formatDate(item().modified)}
                                </Text>
                              </If>
                              <If when={Boolean(item().isShared)}>
                                <Badge label="已分享" tone="primary" />
                              </If>
                            </View>
                          </View>
                        </View>
                      </PressableRow>

                      <If when={!selectMode()}>
                        <IconButton
                          testID={`item-more-${item().name}`}
                          icon="moreVertical"
                          variant="ghost"
                          size="sm"
                          expanded={actionItem()?.name === item().name}
                          hasPopup={true}
                          accessibilityLabel={`操作 ${item().name}`}
                          onPress={() => actionItem.set(item())}
                        />
                      </If>
                    </View>
                  );
                }}
              </List>
            </If>

            {/* GRID MODE (2 columns via native List numColumns) */}
            <If when={props.preferences().viewMode === "grid"}>
              <List
                testID="file-grid"
                each={visibleItems()}
                numColumns={2}
                estimatedItemSize={172}
                keyExtractor={(item) => `${currentSource()}:${currentPath()}/${item.name}`}
                refreshing={loading()}
                onRefresh={() => void loadDirectory()}
                class="flex-1"
                contentClass="p-2"
                empty={
                  <EmptyState
                    icon="folder"
                    title={loading() ? "正在加载文件列表…" : "当前目录为空"}
                  />
                }
              >
                {(item) => {
                  const isSelected = () => selectedNames().includes(item().name);
                  return (
                    <View class="p-1.5">
                      <SelectableCard selected={isSelected()} variant="tile">
                        <PressableRow
                          selected={isSelected()}
                          accessibilityLabel={item().name}
                          onPress={() => openItem(item())}
                          onLongPress={() => enterSelectMode(item())}
                        >
                          <View>
                            <CategoryThumbnail
                              category={getFileCategory(item())}
                              previewUrl={previewUrlForItem(item())}
                              size="tile"
                            />
                            <View class="px-2.5 pt-2.5 pb-1 gap-0.5">
                              <Text class="line-clamp-1 text-xs font-medium text-foreground">
                                {item().name}
                              </Text>
                              <Text class="text-xs text-muted-foreground tabular-nums">
                                {isDirItem(item()) ? "文件夹" : formatBytes(item().size)}
                              </Text>
                            </View>
                          </View>
                        </PressableRow>

                        <If when={!selectMode()}>
                          <View class="flex-row justify-end px-1.5 pb-1.5">
                            <IconButton
                              testID={`item-more-${item().name}`}
                              icon="moreVertical"
                              variant="ghost"
                              size="sm"
                              accessibilityLabel={`操作 ${item().name}`}
                              onPress={() => actionItem.set(item())}
                            />
                          </View>
                        </If>
                      </SelectableCard>
                    </View>
                  );
                }}
              </List>
            </If>
          </View>
        }
      >
        {/* SEARCH RESULTS LIST */}
        <List
          testID="search-results-list"
          each={searchResults()}
          estimatedItemSize={64}
          keyExtractor={(r) => `${r.source}:${r.path}`}
          class="flex-1"
          empty={
            <EmptyState
              icon="search"
              title={
                searchLoading()
                  ? "正在搜索…"
                  : searchQuery().trim()
                    ? "没有找到匹配的文件"
                    : "输入关键字并点击查找"
              }
            />
          }
        >
          {(res) => {
            const cat = () =>
              getFileCategory({
                name: fileName(res().path),
                type: res().type,
                isDir: res().type === "directory",
              });
            return (
              <View class="border-b border-border/60 px-3 py-1.5">
                <PressableRow
                  accessibilityLabel={fileName(res().path)}
                  onPress={() => openSearchResult(res())}
                >
                  <View class="flex-row items-center gap-3 px-1 py-1">
                    <CategoryThumbnail category={cat()} size="sm" />
                    <View class="flex-1 min-w-0 gap-0.5">
                      <Text class="line-clamp-1 text-sm font-medium text-foreground">
                        {fileName(res().path)}
                      </Text>
                      <Text class="line-clamp-1 text-xs text-muted-foreground tabular-nums">
                        {`${res().path} · ${res().type === "directory" ? "文件夹" : formatBytes(res().size)}`}
                      </Text>
                    </View>
                  </View>
                </PressableRow>
              </View>
            );
          }}
        </List>
      </If>

      {/* BOTTOM BAR: Selection Batch Actions OR Normal Quick Actions */}
      <If
        when={selectMode()}
        else={
          <If when={!searchOpen()}>
            <View class="flex-row items-center justify-between border-t border-border bg-card px-3 py-2 gap-2">
              <Button
                testID="quick-upload-file-btn"
                variant="primary"
                size="sm"
                leadingIcon="upload"
                disabled={!canCreate()}
                label="上传文件"
                onPress={() => void handlePickFiles()}
                class="flex-1"
              />
              <Button
                testID="quick-upload-img-btn"
                variant="secondary"
                size="sm"
                leadingIcon="image"
                disabled={!canCreate()}
                label="上传图片"
                onPress={() => void handlePickImages()}
                class="flex-1"
              />
              <Button
                testID="quick-mkdir-btn"
                variant="secondary"
                size="sm"
                leadingIcon="folderPlus"
                disabled={!canCreate()}
                label="新建文件夹"
                onPress={() => inputDialogMode.set({ kind: "mkdir" })}
                class="flex-1"
              />
              <IconButton
                testID="quick-more-create-btn"
                icon="plus"
                variant="outline"
                size="sm"
                disabled={!canCreate()}
                expanded={createMenuOpen()}
                hasPopup={true}
                accessibilityLabel="更多新建与上传选项"
                onPress={() => createMenuOpen.set(true)}
              />
            </View>
          </If>
        }
      >
        <View testID="batch-action-bar" class="border-t border-border bg-card px-3.5 py-2.5 gap-2.5">
          <View class="flex-row items-center justify-between gap-2">
            <Checkbox
              checked={
                visibleItems().length > 0 && selectedNames().length === visibleItems().length
              }
              indeterminate={
                selectedNames().length > 0 && selectedNames().length < visibleItems().length
              }
              label={`已选 ${selectedNames().length} / ${visibleItems().length} 项`}
              onChange={(e) => setSelectAll(e.checked)}
            />
            <Button
              variant="ghost"
              size="sm"
              label="取消"
              onPress={() => {
                batch(() => {
                  selectMode.set(false);
                  selectedNames.set([]);
                });
              }}
            />
          </View>

          <Scroll
            horizontal
            fadingEdgeLength={MOTION.scrollFadingEdge}
            contentClass="flex-row gap-2"
          >
            <Button
              variant="secondary"
              size="sm"
              leadingIcon="folderInput"
              disabled={selectedItems().length === 0 || !canModify()}
              label="移动…"
              onPress={() => moveCopyPending.set({ mode: "move", items: selectedItems() })}
            />
            <Button
              variant="secondary"
              size="sm"
              leadingIcon="copy"
              disabled={selectedItems().length === 0 || !canCreate()}
              label="复制…"
              onPress={() => moveCopyPending.set({ mode: "copy", items: selectedItems() })}
            />
            <Button
              variant="secondary"
              size="sm"
              leadingIcon="fileArchive"
              disabled={selectedItems().length === 0 || !canCreate()}
              label="压缩…"
              onPress={() => inputDialogMode.set({ kind: "archive", items: selectedItems() })}
            />
            <Button
              variant="secondary"
              size="sm"
              leadingIcon="download"
              disabled={selectedItems().length === 0}
              label="下载"
              onPress={() => void handleDownloadItems(selectedItems())}
            />
            <Button
              variant="danger"
              size="sm"
              leadingIcon="trash"
              disabled={selectedItems().length === 0 || !canDelete()}
              label="删除"
              onPress={() => void confirmDeleteItems(selectedItems())}
            />
          </Scroll>
        </View>
      </If>

      {/* CREATE MORE SHEET */}
      <BottomSheet
        open={createMenuOpen()}
        accessibilityLabel="新建与上传"
        testID="create-menu-sheet"
        onOpenChange={(e) => createMenuOpen.set(e.open)}
      >
        <View class="pb-4 pt-1 gap-1">
          <View class="px-3 pb-2">
            <SectionHeading title="新建与上传" />
          </View>
          <SheetActionItem
            icon="folderPlus"
            label="新建文件夹…"
            onPress={() => {
              createMenuOpen.set(false);
              inputDialogMode.set({ kind: "mkdir" });
            }}
          />
          <SheetActionItem
            testID="create-newfile-btn"
            icon="filePlus"
            label="新建文本文件…"
            onPress={() => {
              createMenuOpen.set(false);
              inputDialogMode.set({ kind: "newfile" });
            }}
          />
          <Separator class="my-1" />
          <SheetActionItem
            icon="upload"
            label="从设备上传文件…"
            onPress={() => void handlePickFiles()}
          />
          <SheetActionItem
            icon="image"
            label="从相册上传图片…"
            onPress={() => void handlePickImages()}
          />
        </View>
      </BottomSheet>

      {/* SINGLE ITEM ACTION SHEET */}
      <BottomSheet
        open={actionItem() !== null}
        accessibilityLabel={actionItem() ? `操作 ${actionItem()!.name}` : "文件操作"}
        testID="item-action-sheet"
        onOpenChange={(e) => {
          if (!e.open) actionItem.set(null);
        }}
      >
        <If when={actionItem()}>
          {(item) => (
            <Scroll
              fadingEdgeLength={MOTION.scrollFadingEdge}
              class="max-h-120"
              contentClass="pb-5 pt-1 gap-1"
            >
              <View class="border-b border-border pb-3 mb-1 px-3 gap-0.5">
                <Text role="header" class="line-clamp-1 text-base font-semibold text-foreground">
                  {item().name}
                </Text>
                <Text class="text-xs text-muted-foreground tabular-nums">
                  {`${isDirItem(item()) ? "文件夹" : formatBytes(item().size)} · ${item().type || "未知类型"}${item().modified ? " · " + formatDate(item().modified) : ""}`}
                </Text>
              </View>

              <SheetActionItem
                icon={isDirItem(item()) ? "folder" : "eye"}
                label={isDirItem(item()) ? "打开" : "预览与编辑"}
                onPress={() => {
                  const target = item();
                  actionItem.set(null);
                  openItem(target);
                }}
              />

              <SheetActionItem
                testID="sheet-download-btn"
                icon="download"
                label={isDirItem(item()) ? "打包下载 (ZIP)" : "下载到应用内"}
                onPress={() => {
                  const target = item();
                  actionItem.set(null);
                  handleDownloadItems([target]);
                }}
              />

              <SheetActionItem
                testID="sheet-browser-download-btn"
                icon="externalLink"
                label="在浏览器内下载"
                onPress={() => {
                  const target = item();
                  actionItem.set(null);
                  void handleBrowserDownloadItems([target]);
                }}
              />

              <SheetActionItem
                icon="link"
                label="复制下载链接"
                onPress={() => {
                  const target = item();
                  actionItem.set(null);
                  void handleCopyDownloadLink(target);
                }}
              />

              <Separator class="my-1" />

              <If when={canModify()}>
                <SheetActionItem
                  testID="sheet-rename-btn"
                  icon="edit"
                  label="重命名…"
                  onPress={() => {
                    const target = item();
                    actionItem.set(null);
                    inputDialogMode.set({ kind: "rename", item: target });
                  }}
                />
              </If>

              <If when={canModify()}>
                <SheetActionItem
                  icon="folderInput"
                  label="移动到…"
                  onPress={() => {
                    const target = item();
                    actionItem.set(null);
                    moveCopyPending.set({ mode: "move", items: [target] });
                  }}
                />
              </If>

              <If when={canCreate()}>
                <SheetActionItem
                  icon="copy"
                  label="复制到…"
                  onPress={() => {
                    const target = item();
                    actionItem.set(null);
                    moveCopyPending.set({ mode: "copy", items: [target] });
                  }}
                />
              </If>

              <If when={canCreate()}>
                <SheetActionItem
                  icon="fileArchive"
                  label="压缩为归档…"
                  onPress={() => {
                    const target = item();
                    actionItem.set(null);
                    inputDialogMode.set({ kind: "archive", items: [target] });
                  }}
                />
              </If>

              <If when={canCreate() && !isDirItem(item()) && isExtractableArchive(item().name)}>
                <SheetActionItem
                  icon="packageOpen"
                  label="解压到当前目录"
                  onPress={() => void handleExtractArchive(item())}
                />
              </If>

              <If when={canShare()}>
                <SheetActionItem
                  icon="share"
                  label="分享…"
                  onPress={() => {
                    const target = item();
                    actionItem.set(null);
                    shareTarget.set({
                      source: currentSource(),
                      path: joinPath(currentPath(), target.name),
                    });
                  }}
                />
              </If>

              <If when={canDelete()}>
                <Separator class="my-1" />
                <SheetActionItem
                  testID="sheet-delete-btn"
                  icon="trash"
                  tone="destructive"
                  label="删除…"
                  onPress={() => {
                    const target = item();
                    actionItem.set(null);
                    void confirmDeleteItems([target]);
                  }}
                />
              </If>
            </Scroll>
          )}
        </If>
      </BottomSheet>

      {/* SORT & SETTINGS SHEET */}
      <BottomSheet
        open={settingsOpen()}
        accessibilityLabel="排序与设置"
        testID="settings-sheet"
        onOpenChange={(e) => settingsOpen.set(e.open)}
      >
        <Scroll
          fadingEdgeLength={MOTION.scrollFadingEdge}
          class="max-h-130"
          contentClass="pb-5 pt-2 gap-4"
        >
          {/* Account Info */}
          <Card surface="subtle" padding="sm" class="gap-1">
            <Text class="text-sm font-semibold text-foreground">{props.profile().name}</Text>
            <Text class="text-xs text-muted-foreground">{props.profile().url}</Text>
            <Text class="text-xs text-muted-foreground tabular-nums">
              {`账号：${props.user().username} · ${scopes().length} 个数据源`}
            </Text>
          </Card>

          {/* Sort Key */}
          <View class="gap-2">
            <SectionHeading
              title="排序方式"
              trailing={
                <Button
                  variant="secondary"
                  size="sm"
                  leadingIcon={props.preferences().sortDir === "asc" ? "arrowUp" : "arrowDown"}
                  label={props.preferences().sortDir === "asc" ? "升序" : "降序"}
                  onPress={() =>
                    props.onUpdatePreferences({
                      sortDir: (props.preferences().sortDir === "asc" ? "desc" : "asc") as SortDir,
                    })
                  }
                />
              }
            />
            <SegmentedTabs
              accessibilityLabel="排序字段"
              options={SORT_OPTIONS}
              value={props.preferences().sortKey}
              onChange={(e) => props.onUpdatePreferences({ sortKey: e.value })}
            />
          </View>

          {/* Show Hidden Files */}
          <Card padding="sm" class="flex-row items-center justify-between gap-2">
            <Text class="text-sm text-foreground">显示隐藏文件</Text>
            <Switch
              checked={props.preferences().showHidden}
              accessibilityLabel="显示隐藏文件"
              onChange={(e) => props.onUpdatePreferences({ showHidden: e.checked })}
            />
          </Card>

          {/* Appearance */}
          <View class="gap-2">
            <SectionHeading title="外观" />
            <SegmentedTabs
              accessibilityLabel="外观模式"
              options={THEME_OPTIONS}
              value={props.preferences().themeScheme}
              onChange={(e) => props.onUpdatePreferences({ themeScheme: e.value })}
            />
          </View>

          {/* Concurrent Downloads */}
          <View class="gap-2">
            <SectionHeading title="同时下载任务数" />
            <SegmentedTabs
              accessibilityLabel="同时下载任务数"
              options={CONCURRENT_DOWNLOAD_OPTIONS}
              value={String(Math.max(1, Math.min(3, props.preferences().maxConcurrentDownloads ?? 2))) as "1" | "2" | "3"}
              onChange={(e) =>
                props.onUpdatePreferences({ maxConcurrentDownloads: Number(e.value) })
              }
            />
          </View>

          {/* Downloads Manager Shortcut */}
          <SheetActionItem
            testID="settings-open-downloads-btn"
            icon="download"
            label="下载管理…"
            onPress={() => {
              settingsOpen.set(false);
              refreshDownloads();
              downloadsOpen.set(true);
            }}
          />

          {/* UI Gallery Entry */}
          <SheetActionItem
            testID="open-ui-gallery-btn"
            icon="palette"
            label="界面组件预览…"
            onPress={() => {
              settingsOpen.set(false);
              galleryOpen.set(true);
            }}
          />

          {/* Actions */}
          <View class="flex-row gap-2.5 pt-1">
            <Button
              variant="secondary"
              size="md"
              leadingIcon="refresh"
              label="刷新目录"
              onPress={() => {
                settingsOpen.set(false);
                void loadDirectory();
              }}
              class="flex-1"
            />
            <Button
              testID="logout-btn"
              variant="danger-soft"
              size="md"
              leadingIcon="logOut"
              label="断开连接"
              onPress={() => {
                settingsOpen.set(false);
                void props.client().logout();
                props.onDisconnect();
              }}
              class="flex-1"
            />
          </View>
        </Scroll>
      </BottomSheet>

      {/* INPUT DIALOG (mkdir / newfile / rename / archive) */}
      <InputDialog
        open={() => inputDialogMode() !== null}
        title={inputDialogTitle}
        confirmLabel={inputDialogConfirmLabel}
        placeholder={inputDialogPlaceholder}
        initialValue={inputDialogInitial}
        busy={inputBusy}
        onCancel={() => inputDialogMode.set(null)}
        onConfirm={(val) => void handleInputDialogConfirm(val)}
      />

      {/* FOLDER PICKER MODAL (move / copy) */}
      <FolderPickerModal
        open={() => moveCopyPending() !== null}
        mode={() => moveCopyPending()?.mode ?? "move"}
        itemCount={() => moveCopyPending()?.items.length ?? 0}
        client={() => props.client()}
        scopes={scopes}
        initialSource={currentSource}
        initialPath={currentPath}
        onCancel={() => moveCopyPending.set(null)}
        onConfirm={(res) => void handleMoveCopyConfirm(res)}
      />

      {/* DOWNLOADS MANAGER MODAL */}
      <DownloadsModal
        open={downloadsOpen}
        authToken={() => props.client().token || null}
        onClose={() => downloadsOpen.set(false)}
        onPreviewLocal={handleOpenLocalPreview}
        onToast={props.onToast}
      />

      {/* FILE PREVIEW & EDITOR MODAL */}
      <PreviewModal
        target={previewTarget}
        client={() => props.client()}
        canModify={canModify}
        onClose={() => previewTarget.set(null)}
        onSaved={() => void loadDirectory()}
        onDownload={(t) => {
          enqueueResourcesDownload({
            client: props.client(),
            serverName: props.profile().name,
            source: t.source,
            currentPath: t.dirPath,
            items: [t.item],
          });
        }}
        onToast={props.onToast}
        onShare={(src, path) => {
          previewTarget.set(null);
          shareTarget.set({ source: src, path });
        }}
        onSwitchItem={(nextItem) => {
          const cur = previewTarget();
          if (cur) {
            const nextLocal = cur.localSiblingsByName?.[nextItem.name] ?? cur.localDownload;
            previewTarget.set({
              ...cur,
              item: nextItem,
              localDownload: cur.localDownload ? nextLocal : undefined,
            });
          }
        }}
      />

      {/* SHARE LINKS MODAL */}
      <ShareModal
        open={() => shareTarget() !== null}
        client={() => props.client()}
        source={() => shareTarget()?.source ?? ""}
        path={() => shareTarget()?.path ?? ""}
        onClose={() => shareTarget.set(null)}
        onToast={props.onToast}
      />

      {/* INCOMING SHARE UPLOAD MODAL */}
      <ShareUploadModal
        files={() => props.pendingSharedFiles?.() ?? []}
        client={() => props.client()}
        scopes={scopes}
        initialSource={currentSource}
        initialPath={currentPath}
        onRemoveFile={(p) => props.onRemoveSharedFile?.(p)}
        onCancel={() => props.onClearSharedFiles?.()}
        onUploaded={({ targetSource, targetPath }) => {
          const norm = normalizePath(targetPath);
          if (targetSource !== currentSource() || norm !== currentPath()) {
            batch(() => {
              currentSource.set(targetSource);
              currentPath.set(norm);
            });
          } else {
            void loadDirectory(targetSource, norm);
          }
        }}
        onDisconnect={props.onDisconnect}
        onToast={props.onToast}
      />

      {/* UI COMPONENT GALLERY MODAL */}
      <UiGalleryModal open={galleryOpen} onClose={() => galleryOpen.set(false)} />
    </View>
  );
}
