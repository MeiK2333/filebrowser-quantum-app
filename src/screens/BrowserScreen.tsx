import {
  batch,
  computed,
  effect,
  keyboardFrame,
  keymap,
  List,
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
import { DownloadsView } from "../components/DownloadsView";
import { FolderPickerModal, type FolderPickerResult } from "../components/FolderPickerModal";
import { InputDialog } from "../components/InputDialog";
import {
  PreviewModal,
  type LocalDownloadPreviewInfo,
  type PreviewTarget,
} from "../components/PreviewModal";
import { ResourceThumbnail } from "../components/ResourceThumbnail";
import { SettingsView } from "../components/SettingsView";
import { ShareModal } from "../components/ShareModal";
import { ShareUploadModal } from "../components/ShareUploadModal";
import { StatsView } from "../components/StatsView";
import { UploadsView } from "../components/UploadsView";
import type { IncomingSharedFile, LoginSuccessPayload } from "../store";
import { clearThumbnailFailures } from "../thumbnails";
import {
  activeDownloadCount,
  enqueueResourcesDownload,
  refreshDownloads,
  shareRemoteResourceAsFile,
  toLocalFileUrl,
} from "../downloads";
import {
  activeUploadCount,
  retryUploadTask,
  runPickerUploads,
  type UploadTask,
  uploadTasks,
} from "../uploads";
import type {
  AppPreferences,
  ResourceItem,
  ScopeInfo,
  SearchResult,
  ServerProfile,
  SortDir,
  SortKey,
  UserInfo,
} from "../types";
import {
  Badge,
  Banner,
  BottomNavBar,
  BottomSheet,
  Button,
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
  type BottomNavItem,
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
  profiles: () => ServerProfile[];
  preferences: () => AppPreferences;
  initialSource?: string;
  initialPath?: string;
  pendingSharedFiles?: () => IncomingSharedFile[];
  onRemoveSharedFile?: (path: string) => void;
  onClearSharedFiles?: () => void;
  onSaveProfiles: (profiles: ServerProfile[]) => Promise<void>;
  onLoginSuccess: (payload: LoginSuccessPayload) => void;
  onUpdatePreferences: (patch: Partial<AppPreferences>) => void;
  onLocationChange: (source: string, path: string) => void;
  onDisconnect: (reason?: string) => void;
  onToast: (message: string, tone?: ToastTone) => void;
}

type MainTab = "home" | "uploads" | "downloads" | "stats" | "settings";

const SORT_OPTIONS: readonly TabOption<SortKey>[] = [
  { value: "name", label: "名称", testID: "home-sort-name" },
  { value: "modified", label: "时间", testID: "home-sort-modified" },
  { value: "size", label: "大小", testID: "home-sort-size" },
  { value: "type", label: "类型", testID: "home-sort-type" },
];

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

export function BrowserScreen(props: BrowserScreenProps) {
  const scopes = computed<ScopeInfo[]>(() => props.user().scopes || []);
  const defaultSource = () => {
    const scs = scopes();
    if (props.initialSource && scs.some((s) => s.name === props.initialSource)) {
      return props.initialSource;
    }
    return scs[0]?.name ?? "";
  };

  const activeTab = signal<MainTab>("home");
  const downloadsSelectMode = signal<boolean>(false);
  const uploadsSelectMode = signal<boolean>(false);
  const settingsEpoch = signal(0);

  const currentSource = signal<string>(defaultSource());
  const currentPath = signal<string>(normalizePath(props.initialPath || "/"));
  const rawItems = signal<ResourceItem[]>([]);
  const loading = signal<boolean>(false);
  const error = signal<string | null>(null);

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
  const createMenuOpen = signal<boolean>(false);
  const sortSheetOpen = signal<boolean>(false);
  const inputDialogMode = signal<InputDialogMode>(null);
  const inputBusy = signal<boolean>(false);
  const moveCopyPending = signal<MoveCopyPending>(null);
  const previewTarget = signal<PreviewTarget | null>(null);
  const shareTarget = signal<{ source: string; path: string } | null>(null);
  const uploadPickPending = signal<"files" | "images" | null>(null);

  const switchTab = (next: MainTab) => {
    if (next === activeTab()) return;
    batch(() => {
      activeTab.set(next);
      if (next !== "home") {
        searchOpen.set(false);
        selectMode.set(false);
        selectedNames.set([]);
      }
      if (next !== "downloads") {
        downloadsSelectMode.set(false);
      }
      if (next !== "uploads") {
        uploadsSelectMode.set(false);
      }
    });
    if (next === "downloads") {
      refreshDownloads();
    }
  };

  const navItems = computed<BottomNavItem<MainTab>[]>(() => [
    { value: "home", label: "首页", icon: "home", testID: "nav-tab-home" },
    {
      value: "uploads",
      label: "上传",
      icon: "upload",
      badge: activeUploadCount(),
      testID: "nav-tab-uploads",
    },
    {
      value: "downloads",
      label: "下载",
      icon: "download",
      badge: activeDownloadCount(),
      testID: "nav-tab-downloads",
    },
    { value: "stats", label: "统计", icon: "chart", testID: "nav-tab-stats" },
    { value: "settings", label: "设置", icon: "settings", testID: "nav-tab-settings" },
  ]);

  let loadSeq = 0;
  let searchSeq = 0;

  const currentScopeInfo = computed(
    () => scopes().find((s) => s.name === currentSource()) ?? scopes()[0],
  );
  const canCreate = computed(() => currentScopeInfo()?.permissions?.create ?? true);
  const creatableScopes = computed(() => scopes().filter((s) => s.permissions?.create ?? true));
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
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      batch(() => {
        selectedNames.set([]);
        selectMode.set(false);
      });
      void loadDirectory(src, path);
    });
    return () => {
      cancelled = true;
    };
  });

  // Keyboard shortcuts for desktop / hardware keyboard users
  keymap.bind("mod+f", () => {
    switchTab("home");
    searchOpen.set(true);
  });
  keymap.bind("mod+r", () => {
    if (activeTab() === "downloads") {
      refreshDownloads();
    } else {
      void loadDirectory();
    }
  });

  // Android hardware back button handling for non-modal screen state
  // (modals & sheets natively intercept Back before BackHandler runs).
  BackHandler.on("press", () => {
    if (activeTab() === "home" && searchOpen()) {
      searchOpen.set(false);
      return true;
    }
    if (activeTab() === "home" && selectMode()) {
      batch(() => {
        selectMode.set(false);
        selectedNames.set([]);
      });
      return true;
    }
    if (activeTab() !== "home") {
      switchTab("home");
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
  /** Reloads the home listing only when the upload landed in the directory it is showing. */
  const refreshIfCurrent = (source: string, dirPath: string) =>
    source === currentSource() && normalizePath(dirPath) === currentPath()
      ? loadDirectory()
      : undefined;

  const uploadPickedFiles = async (
    files: { name: string; file: File }[],
    target: { source: string; path: string },
  ) => {
    if (files.length === 0) return;
    await runPickerUploads({
      client: props.client(),
      serverName: props.profile().name,
      source: target.source,
      dirPath: target.path,
      files,
      onAuthExpired: (reason) => props.onDisconnect(reason),
      onDirectoryMutated: () => refreshIfCurrent(target.source, target.path),
    });
  };

  const handlePickFiles = async (target: { source: string; path: string }) => {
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
      await uploadPickedFiles(valid, target);
    } catch (err) {
      props.onToast(`选择文件失败：${err instanceof Error ? err.message : String(err)}`, "error");
    }
  };

  const handlePickImages = async (target: { source: string; path: string }) => {
    createMenuOpen.set(false);
    try {
      const picked = await Picker.pickImages({ multiple: true });
      if (!picked || picked.length === 0) return;
      await uploadPickedFiles(
        picked.map((p) => ({ name: p.file.name, file: p.file })),
        target,
      );
    } catch (err) {
      props.onToast(`选择图片失败：${err instanceof Error ? err.message : String(err)}`, "error");
    }
  };

  // Home "+" menu uploads into the directory currently being viewed.
  const homeTarget = () => ({ source: currentSource(), path: currentPath() });

  const handleRetryUploadTasks = (ids: string[]) => {
    if (ids.length === 0) return;
    void (async () => {
      if (ids.length === 1) {
        const id = ids[0];
        const task = uploadTasks().find((t) => t.id === id);
        await retryUploadTask({
          id,
          client: props.client(),
          onAuthExpired: (reason) => props.onDisconnect(reason),
          onDirectoryMutated: () =>
            task ? refreshIfCurrent(task.source, parentPath(task.remotePath)) : undefined,
        });
        return;
      }
      let okCount = 0;
      let failCount = 0;
      for (const id of ids) {
        const task = uploadTasks().find((t) => t.id === id);
        if (!task) continue;
        const outcome = await retryUploadTask({
          id,
          client: props.client(),
          notify: false,
          onAuthExpired: (reason) => props.onDisconnect(reason),
          onDirectoryMutated: () => refreshIfCurrent(task.source, parentPath(task.remotePath)),
        });
        if (outcome === "authExpired") return;
        if (outcome === "completed") okCount += 1;
        else failCount += 1;
      }
      props.onToast(
        failCount === 0
          ? `已重新上传 ${okCount} 个文件`
          : `批量重试完成：${okCount} 个成功，${failCount} 个失败`,
        failCount === 0 ? "success" : "warning",
      );
    })();
  };

  // --- Download ---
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

  const handleShareRemoteItems = (items: ResourceItem[]) => {
    if (items.length === 0) return;
    void shareRemoteResourceAsFile({
      client: props.client(),
      serverName: props.profile().name,
      source: currentSource(),
      currentPath: currentPath(),
      items,
    }).then((res) => {
      if (!res.ok && !res.canceled && res.message) {
        props.onToast(res.message, "warning");
      }
    });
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

  const handleOpenUploadPreview = (task: UploadTask, completedSiblings: UploadTask[]) => {
    const toItem = (t: UploadTask): ResourceItem => ({
      name: t.fileName,
      size: t.size,
      type: t.mimeType,
      modified: t.completedAt ? new Date(t.completedAt).toISOString() : undefined,
      path: t.remotePath,
      source: t.source,
      isDir: false,
    });
    previewTarget.set({
      source: task.source,
      dirPath: parentPath(task.remotePath),
      item: toItem(task),
      siblings: completedSiblings.map(toItem),
    });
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

  return (
    <View
      testID="browser-screen"
      class="flex-1 bg-background pt-[env(safe-area-inset-top)]"
      style={{ paddingBottom: Math.max(safeArea().bottom, keyboardFrame().height) }}
    >
      {/* TAB 1: HOME (File Browser) */}
      <If when={activeTab() === "home"}>
        <View testID="home-view" class="flex-1 min-h-0">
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
              <IconButton
                testID="top-create-btn"
                icon="plus"
                variant="secondary"
                size="sm"
                dimmed={!canCreate()}
                expanded={createMenuOpen()}
                hasPopup={true}
                accessibilityLabel="新建与上传"
                onPress={() => {
                  if (!canCreate()) {
                    props.onToast("当前数据源无新建或上传权限", "warning");
                    return;
                  }
                  createMenuOpen.set(true);
                }}
              />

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
                testID="home-sort-btn"
                icon="sliders"
                variant="secondary"
                size="sm"
                selected={sortSheetOpen()}
                expanded={sortSheetOpen()}
                hasPopup={true}
                accessibilityLabel="排序与显示"
                onPress={() => sortSheetOpen.set(true)}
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
      <If when={activeUploadCount() > 0}>
        <Banner
          variant="bar"
          tone="info"
          message={`正在上传 ${activeUploadCount()} 个文件…`}
          action={
            <Button
              variant="secondary"
              size="sm"
              label="查看"
              onPress={() => switchTab("uploads")}
            />
          }
        />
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
                onRefresh={() => {
                  clearThumbnailFailures();
                  void loadDirectory();
                }}
                class="flex-1"
                empty={
                  <EmptyState
                    icon="folder"
                    title={loading() ? "正在加载文件列表…" : "当前目录为空"}
                    description={
                      !loading() && canCreate()
                        ? "点击右上角「+」上传文件或新建文件夹"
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
                          <ResourceThumbnail
                            item={item}
                            source={currentSource}
                            dirPath={currentPath}
                            client={props.client}
                            size="md"
                            testID={`item-thumb-${item().name}`}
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
                onRefresh={() => {
                  clearThumbnailFailures();
                  void loadDirectory();
                }}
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
                          <ResourceThumbnail
                            item={item}
                            source={currentSource}
                            dirPath={currentPath}
                            client={props.client}
                            size="tile"
                            testID={`grid-thumb-${item().name}`}
                          />
                        </PressableRow>

                        <View class="flex-row items-center gap-1 ps-2.5 pe-1.5 pt-2 pb-1.5">
                          <PressableRow
                            selected={isSelected()}
                            accessibilityLabel={item().name}
                            onPress={() => openItem(item())}
                            onLongPress={() => enterSelectMode(item())}
                            class="flex-1"
                          >
                            <View class="gap-0.5">
                              <Text class="line-clamp-1 text-xs font-medium text-foreground">
                                {item().name}
                              </Text>
                              <Text class="text-xs text-muted-foreground tabular-nums">
                                {isDirItem(item()) ? "文件夹" : formatBytes(item().size)}
                              </Text>
                            </View>
                          </PressableRow>

                          <If when={!selectMode()}>
                            <IconButton
                              testID={`item-more-${item().name}`}
                              icon="moreVertical"
                              variant="ghost"
                              size="sm"
                              accessibilityLabel={`操作 ${item().name}`}
                              onPress={() => actionItem.set(item())}
                            />
                          </If>
                        </View>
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
                    <CategoryThumbnail category={cat()} name={fileName(res().path)} size="sm" />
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

      {/* HOME MULTI-SELECT BATCH ACTION BAR */}
      <If when={selectMode()}>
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
        </View>
      </If>

      {/* TAB 2: UPLOADS */}
      <If when={activeTab() === "uploads"}>
        <UploadsView
          client={props.client}
          canCreate={() => creatableScopes().length > 0}
          onPickFiles={() => uploadPickPending.set("files")}
          onPickImages={() => uploadPickPending.set("images")}
          onPreviewTask={handleOpenUploadPreview}
          onRetryTasks={handleRetryUploadTasks}
          onSelectModeChange={(active) => uploadsSelectMode.set(active)}
          onToast={props.onToast}
        />
      </If>

      {/* TAB 3: DOWNLOADS */}
      <If when={activeTab() === "downloads"}>
        <DownloadsView
          authToken={() => props.client().token || null}
          onPreviewLocal={handleOpenLocalPreview}
          onSelectModeChange={(active) => downloadsSelectMode.set(active)}
          onToast={props.onToast}
        />
      </If>

      {/* TAB 4: STATS */}
      <If when={activeTab() === "stats"}>
        <StatsView
          client={props.client}
          isAdmin={() => Boolean(props.user().permissions?.admin)}
          onAuthExpired={(reason) => props.onDisconnect(reason)}
        />
      </If>

      {/* TAB 5: SETTINGS */}
      <If when={activeTab() === "settings"}>
        <Each of={[settingsEpoch()]} key={(epoch) => epoch}>
          {() => (
            <SettingsView
              profile={props.profile}
              user={props.user}
              profiles={props.profiles}
              preferences={props.preferences}
              onUpdatePreferences={props.onUpdatePreferences}
              onSaveProfiles={props.onSaveProfiles}
              onSwitchAccount={(payload) => {
                void props.client().logout();
                props.onLoginSuccess(payload);
              }}
              onDisconnect={() => {
                void props.client().logout();
                props.onDisconnect();
              }}
            />
          )}
        </Each>
      </If>

      {/* BOTTOM NAVIGATION BAR (hidden while multi-select batch bar is active) */}
      <If
        when={
          !(activeTab() === "home" && selectMode()) &&
          !(activeTab() === "uploads" && uploadsSelectMode()) &&
          !(activeTab() === "downloads" && downloadsSelectMode())
        }
      >
        <BottomNavBar
          testID="bottom-nav-bar"
          accessibilityLabel="主导航"
          items={navItems()}
          value={activeTab()}
          onChange={(e) => switchTab(e.value)}
          onReselect={(e) => {
            if (e.value === "settings") settingsEpoch.update((n) => n + 1);
          }}
        />
      </If>

      {/* CREATE & UPLOAD MENU SHEET (triggered by top "+" button) */}
      <BottomSheet
        open={createMenuOpen()}
        accessibilityLabel="新建与上传"
        testID="create-menu-sheet"
        onOpenChange={(e) => createMenuOpen.set(e.open)}
      >
        <View class="pb-4 pt-1 gap-1">
          <View class="px-3 pb-2">
            <SectionHeading title="上传与新建" />
          </View>
          <SheetActionItem
            testID="create-upload-file-btn"
            icon="upload"
            label="从设备上传文件…"
            onPress={() => void handlePickFiles(homeTarget())}
          />
          <SheetActionItem
            testID="create-upload-img-btn"
            icon="image"
            label="从相册上传图片…"
            onPress={() => void handlePickImages(homeTarget())}
          />
          <Separator class="my-1" />
          <SheetActionItem
            testID="create-mkdir-btn"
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
        </View>
      </BottomSheet>

      {/* SORT & VISIBILITY SHEET (triggered by home header sliders button) */}
      <BottomSheet
        open={sortSheetOpen()}
        accessibilityLabel="排序与显示"
        testID="home-sort-sheet"
        onOpenChange={(e) => sortSheetOpen.set(e.open)}
      >
        <View class="px-1 pb-5 pt-1 gap-4">
          <SectionHeading title="排序与显示" />
          <View class="gap-2">
            <SectionHeading
              title="排序方式"
              trailing={
                <Button
                  testID="home-sort-dir-btn"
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
          <View class="flex-row items-center justify-between gap-2 pt-1">
            <Text class="text-sm text-foreground">显示隐藏文件</Text>
            <Switch
              testID="home-show-hidden-switch"
              checked={props.preferences().showHidden}
              accessibilityLabel="显示隐藏文件"
              onChange={(e) => props.onUpdatePreferences({ showHidden: e.checked })}
            />
          </View>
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
                testID="sheet-share-file-btn"
                icon="share"
                label={isDirItem(item()) ? "打包分享 (ZIP)…" : "分享文件…"}
                onPress={() => {
                  const target = item();
                  actionItem.set(null);
                  handleShareRemoteItems([target]);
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
                  testID="sheet-share-link-btn"
                  icon="link"
                  label="分享链接…"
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

      {/* FOLDER PICKER MODAL (upload target, independent of the home directory) */}
      <FolderPickerModal
        open={() => uploadPickPending() !== null}
        mode={() => "upload"}
        itemCount={() => 0}
        client={() => props.client()}
        scopes={creatableScopes}
        initialSource={() => creatableScopes()[0]?.name ?? defaultSource()}
        initialPath={() => "/"}
        onCancel={() => uploadPickPending.set(null)}
        onConfirm={(res) => {
          const kind = uploadPickPending();
          uploadPickPending.set(null);
          const target = { source: res.targetSource, path: res.targetPath };
          if (kind === "files") void handlePickFiles(target);
          else if (kind === "images") void handlePickImages(target);
        }}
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
        onShareLink={(src, path) => {
          previewTarget.set(null);
          shareTarget.set({ source: src, path });
        }}
        onShareFile={(t, signal) =>
          shareRemoteResourceAsFile(
            {
              client: props.client(),
              serverName: props.profile().name,
              source: t.source,
              currentPath: t.dirPath,
              items: [t.item],
            },
            { signal },
          )
        }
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
        serverName={() => props.profile().name}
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
    </View>
  );
}
