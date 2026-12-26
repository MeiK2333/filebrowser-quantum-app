import {
  Clipboard,
  computed,
  effect,
  Image,
  List,
  openUrl,
  Picker,
  Scroll,
  signal,
  Text,
  View,
} from "nsh";
import { AlertDialog, Button, Checkbox, Input, Sheet, Switch } from "nsh/base";
import { BackHandler, Haptics } from "nsh/mobile";
import { ApiError, type FileBrowserClient } from "../api";
import { FolderPickerModal, type FolderPickerResult } from "../components/FolderPickerModal";
import { InputDialog } from "../components/InputDialog";
import { PreviewModal, type PreviewTarget } from "../components/PreviewModal";
import { ShareModal } from "../components/ShareModal";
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
  chunkPairs,
  fileName,
  formatBytes,
  formatDate,
  getCategoryVisual,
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
  onUpdatePreferences: (patch: Partial<AppPreferences>) => void;
  onLocationChange: (source: string, path: string) => void;
  onDisconnect: (reason?: string) => void;
  onToast: (message: string) => void;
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

const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: "name", label: "名称" },
  { key: "modified", label: "修改时间" },
  { key: "size", label: "大小" },
  { key: "type", label: "类型" },
];

const THEME_OPTIONS: { key: ThemeScheme; label: string }[] = [
  { key: "system", label: "跟随系统" },
  { key: "light", label: "浅色" },
  { key: "dark", label: "深色" },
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
  const inputDialogMode = signal<InputDialogMode>(null);
  const inputBusy = signal<boolean>(false);
  const moveCopyPending = signal<MoveCopyPending>(null);
  const previewTarget = signal<PreviewTarget | null>(null);
  const shareTarget = signal<{ source: string; path: string } | null>(null);

  const currentScopeInfo = computed(() =>
    scopes().find((s) => s.name === currentSource()) ?? scopes()[0],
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

  const gridRows = computed<ResourceItem[][]>(() => chunkPairs(visibleItems(), 2));

  const selectedItems = computed<ResourceItem[]>(() => {
    const set = new Set(selectedNames());
    return visibleItems().filter((i) => set.has(i.name));
  });

  const handleApiError = (err: unknown, fallback: string) => {
    if (err instanceof ApiError && err.status === 401) {
      props.onDisconnect("登录会话已过期，请重新登录");
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    error.set(msg || fallback);
    props.onToast(msg || fallback);
  };

  const loadDirectory = async (src = currentSource(), path = currentPath()) => {
    if (!src) {
      error.set("当前账号没有可访问的文件源 (Source)");
      rawItems.set([]);
      return;
    }
    loading.set(true);
    error.set(null);
    try {
      const info = await props.client().getResource(src, path);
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
      handleApiError(err, "加载目录失败");
    } finally {
      loading.set(false);
    }
  };

  effect(() => {
    const src = currentSource();
    const path = currentPath();
    selectedNames.set([]);
    selectMode.set(false);
    void loadDirectory(src, path);
  });

  // Android hardware back button handling
  BackHandler.on("press", () => {
    if (previewTarget()) {
      previewTarget.set(null);
      return true;
    }
    if (shareTarget()) {
      shareTarget.set(null);
      return true;
    }
    if (moveCopyPending()) {
      moveCopyPending.set(null);
      return true;
    }
    if (inputDialogMode()) {
      inputDialogMode.set(null);
      return true;
    }
    if (actionItem()) {
      actionItem.set(null);
      return true;
    }
    if (createMenuOpen()) {
      createMenuOpen.set(false);
      return true;
    }
    if (settingsOpen()) {
      settingsOpen.set(false);
      return true;
    }
    if (searchOpen()) {
      searchOpen.set(false);
      return true;
    }
    if (selectMode()) {
      selectMode.set(false);
      selectedNames.set([]);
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
    currentSource.set(nextSource);
    currentPath.set("/");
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
    selectMode.set(true);
    selectedNames.set([item.name]);
  };

  const toggleSelectAll = () => {
    const all = visibleItems().map((i) => i.name);
    if (selectedNames().length === all.length) {
      selectedNames.set([]);
    } else {
      selectedNames.set(all);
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
    searchLoading.set(true);
    searchError.set(null);
    try {
      const res = await props.client().search(q, [currentSource()], 100);
      searchResults.set(res);
    } catch (err) {
      searchError.set(err instanceof Error ? err.message : String(err));
    } finally {
      searchLoading.set(false);
    }
  };

  const openSearchResult = (res: SearchResult) => {
    const norm = normalizePath(res.path);
    searchOpen.set(false);
    if (res.source && res.source !== currentSource()) {
      currentSource.set(res.source);
    }
    if (res.type === "directory") {
      currentPath.set(norm);
    } else {
      const parent = parentPath(norm);
      currentPath.set(parent);
      const syntheticItem: ResourceItem = {
        name: fileName(norm),
        path: norm,
        source: res.source || currentSource(),
        size: res.size,
        type: res.type,
        modified: res.modified,
        created: res.created,
        hasPreview: res.hasPreview,
        isDir: false,
      };
      previewTarget.set({
        source: res.source || currentSource(),
        dirPath: parent,
        item: syntheticItem,
        siblings: [syntheticItem],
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
      uploadStatus.set(`正在上传 (${i + 1}/${files.length}): ${entry.name}`);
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
          props.onDisconnect("登录会话已过期，请重新登录");
          return;
        }
      }
    }
    uploadStatus.set(null);
    if (failCount === 0) {
      props.onToast(`成功上传 ${okCount} 个文件`);
    } else {
      props.onToast(`上传完成：成功 ${okCount} 个，失败 ${failCount} 个`);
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
        props.onToast(`有 ${tooLarge} 个文件超过单文件读取上限，已跳过`);
      }
      await uploadPickedFiles(valid);
    } catch (err) {
      props.onToast(`选择文件失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handlePickImages = async () => {
    createMenuOpen.set(false);
    try {
      const picked = await Picker.pickImages({ multiple: true });
      if (!picked || picked.length === 0) return;
      await uploadPickedFiles(picked.map((p) => ({ name: p.file.name, file: p.file })));
    } catch (err) {
      props.onToast(`选择图片失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  // --- Download ---
  const handleDownloadItems = async (items: ResourceItem[]) => {
    if (items.length === 0) return;
    const paths = items.map((i) => joinPath(currentPath(), i.name));
    const url = props.client().downloadUrl(currentSource(), paths, false, "zip");
    const res = await openUrl(url);
    if (!res.opened) {
      await Clipboard.writeText(url);
      props.onToast("无法打开浏览器，已复制下载链接到剪贴板");
    } else {
      props.onToast(items.length === 1 ? `开始下载 ${items[0].name}` : `开始打包下载 ${items.length} 项`);
    }
  };

  const handleCopyDownloadLink = async (item: ResourceItem) => {
    const path = joinPath(currentPath(), item.name);
    const url = props.client().downloadUrl(currentSource(), [path], false);
    await Clipboard.writeText(url);
    props.onToast("已复制下载链接");
  };

  // --- Delete ---
  const confirmDeleteItems = async (items: ResourceItem[]) => {
    if (items.length === 0) return;
    const label =
      items.length === 1 ? `「${items[0].name}」` : `选中的 ${items.length} 个项目`;
    const result = await AlertDialog.show({
      title: "确认删除",
      description: `确定要永久删除 ${label} 吗？此操作无法撤销。`,
      actions: [
        { id: "cancel", label: "取消", role: "cancel" },
        { id: "delete", label: "删除", role: "destructive" },
      ],
    });
    if (result.action !== "delete") return;

    try {
      if (items.length === 1) {
        await props.client().deleteResource(currentSource(), joinPath(currentPath(), items[0].name));
      } else {
        await props.client().bulkDelete(
          items.map((i) => ({
            source: currentSource(),
            path: joinPath(currentPath(), i.name),
          })),
        );
      }
      selectMode.set(false);
      selectedNames.set([]);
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
      props.onToast(`已解压 ${item.name}`);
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
        props.onToast(`已创建文件夹「${value}」`);
      } else if (mode.kind === "newfile") {
        await props.client().uploadFile(currentSource(), joinPath(currentPath(), value), "", {
          override: false,
          contentType: "text/plain; charset=utf-8",
        });
        props.onToast(`已创建文件「${value}」`);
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
          props.onToast(`已重命名为「${value}」`);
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
        selectMode.set(false);
        selectedNames.set([]);
        props.onToast(`已创建压缩包「${archiveName}」`);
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
        props.onToast(`${verb}完成：成功 ${ok} 项，失败 ${fail} 项`);
      } else {
        props.onToast(`已${verb} ${ok} 项`);
      }
      selectMode.set(false);
      selectedNames.set([]);
      await loadDirectory();
    } catch (err) {
      handleApiError(err, "移动/复制失败");
    }
  };

  const inputDialogTitle = () => {
    const m = inputDialogMode();
    if (!m) return "";
    if (m.kind === "mkdir") return "新建文件夹";
    if (m.kind === "newfile") return "新建文本文件";
    if (m.kind === "rename") return "重命名";
    return "压缩为归档文件";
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

  const renderItemThumbnail = (item: ResourceItem, sizeClass: string) => {
    const cat = getFileCategory(item);
    const vis = getCategoryVisual(cat, item.name);
    if (cat === "image" && item.hasPreview) {
      const path = joinPath(currentPath(), item.name);
      return (
        <Image
          src={props.client().previewUrl(currentSource(), path, "small")}
          class={`${sizeClass} rounded-xl bg-muted object-cover`}
        />
      );
    }
    return (
      <View class={`${sizeClass} items-center justify-center rounded-xl ${vis.bgClass}`}>
        <Text class={`text-xs font-bold ${vis.textClass}`}>{vis.tag}</Text>
      </View>
    );
  };

  return (
    <View
      testID="browser-screen"
      class="flex-1 bg-background pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
    >
      {/* Top Header Bar */}
      <View class="flex-row items-center justify-between gap-2 border-b border-border bg-card px-3.5 py-2.5">
        <View class="flex-1">
          <Text class="line-clamp-1 text-base font-bold text-foreground">
            {props.profile().name}
          </Text>
          <Text class="line-clamp-1 text-[11px] text-muted-foreground">
            {`${props.user().username} · ${currentSource() || "无数据源"}`}
          </Text>
        </View>

        <View class="flex-row items-center gap-1.5">
          <Button
            testID="toggle-search-btn"
            onPress={() => {
              searchOpen.update((v) => !v);
              if (!searchOpen()) {
                searchQuery.set("");
                searchResults.set([]);
              }
            }}
            class={
              searchOpen()
                ? "h-9 items-center justify-center rounded-xl bg-primary px-2.5"
                : "h-9 items-center justify-center rounded-xl bg-secondary px-2.5 active:bg-secondary/80"
            }
          >
            <Text
              class={
                searchOpen()
                  ? "text-xs font-medium text-primary-foreground"
                  : "text-xs font-medium text-secondary-foreground"
              }
            >
              搜索
            </Text>
          </Button>

          <Button
            testID="toggle-view-btn"
            onPress={() =>
              props.onUpdatePreferences({
                viewMode: props.preferences().viewMode === "list" ? "grid" : "list",
              })
            }
            class="h-9 items-center justify-center rounded-xl bg-secondary px-2.5 active:bg-secondary/80"
          >
            <Text class="text-xs font-medium text-secondary-foreground">
              {props.preferences().viewMode === "list" ? "网格" : "列表"}
            </Text>
          </Button>

          <Button
            testID="open-settings-btn"
            onPress={() => settingsOpen.set(true)}
            class="h-9 items-center justify-center rounded-xl bg-secondary px-2.5 active:bg-secondary/80"
          >
            <Text class="text-xs font-medium text-secondary-foreground">更多</Text>
          </Button>
        </View>
      </View>

      {/* Source Switcher Pills (shown when multiple sources exist) */}
      <If when={scopes().length > 1}>
        <Scroll
          horizontal
          class="max-h-11 border-b border-border bg-card/60"
          contentClass="flex-row items-center gap-2 px-3.5 py-2"
        >
          <Each of={scopes()} key={(s) => s.name}>
            {(sc) => (
              <Button
                onPress={() => switchSource(sc().name)}
                class={
                  currentSource() === sc().name
                    ? "rounded-full bg-primary px-3 py-1"
                    : "rounded-full bg-secondary px-3 py-1"
                }
              >
                <Text
                  class={
                    currentSource() === sc().name
                      ? "text-xs font-semibold text-primary-foreground"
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

      {/* Search Bar & Results Overlay */}
      <If when={searchOpen()}>
        <View class="border-b border-border bg-card px-3.5 py-2.5 gap-2">
          <View class="flex-row items-center gap-2">
            <Input
              testID="search-input"
              value={searchQuery()}
              placeholder={`在 ${currentSource()} 中搜索文件名…`}
              autoFocus={true}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              onChange={(e) => searchQuery.set(e.value)}
              onSubmit={() => void runSearch()}
              class="flex-1 h-10 rounded-xl border border-input bg-background px-3 text-sm text-foreground"
            />
            <Button
              testID="search-submit-btn"
              disabled={searchLoading()}
              onPress={() => void runSearch()}
              class="h-10 items-center justify-center rounded-xl bg-primary px-3.5 active:bg-primary/90"
            >
              <Text class="text-xs font-semibold text-primary-foreground">
                {searchLoading() ? "…" : "查找"}
              </Text>
            </Button>
          </View>
          <If when={Boolean(searchError())}>
            <Text class="text-xs text-destructive">{searchError() ?? ""}</Text>
          </If>
        </View>
      </If>

      {/* Breadcrumb Bar (hidden while showing search results) */}
      <If when={!searchOpen()}>
        <View class="flex-row items-center border-b border-border bg-muted/35 px-2.5 py-1.5 gap-1">
          <If when={currentPath() !== "/"}>
            <Button
              testID="go-parent-btn"
              onPress={() => navigateTo(parentPath(currentPath()))}
              class="h-7 items-center justify-center rounded-lg bg-secondary px-2 active:bg-secondary/80"
            >
              <Text class="text-xs font-semibold text-secondary-foreground">↑ 上级</Text>
            </Button>
          </If>

          <Scroll horizontal class="flex-1" contentClass="flex-row items-center gap-0.5 px-1">
            <Each of={splitBreadcrumbs(currentPath(), currentSource() || "/")} key={(b) => b.path}>
              {(crumb, idx) => (
                <View class="flex-row items-center gap-0.5">
                  <If when={idx() > 0}>
                    <Text class="text-xs text-muted-foreground">/</Text>
                  </If>
                  <Button
                    onPress={() => navigateTo(crumb().path)}
                    class="rounded-md px-1.5 py-1 active:bg-muted"
                  >
                    <Text class="text-xs font-medium text-foreground">{crumb().label}</Text>
                  </Button>
                </View>
              )}
            </Each>
          </Scroll>

          <Button
            testID="toggle-select-btn"
            onPress={() => {
              if (selectMode()) {
                selectMode.set(false);
                selectedNames.set([]);
              } else {
                selectMode.set(true);
              }
            }}
            class="h-7 items-center justify-center rounded-lg px-2 active:bg-muted"
          >
            <Text class="text-xs font-medium text-primary">
              {selectMode() ? "完成" : "多选"}
            </Text>
          </Button>
        </View>
      </If>

      {/* Upload Status Banner */}
      <If when={Boolean(uploadStatus())}>
        <View class="border-b border-primary/30 bg-primary/10 px-4 py-2">
          <Text class="text-xs font-medium text-primary">{uploadStatus() ?? ""}</Text>
        </View>
      </If>

      {/* Error Banner */}
      <If when={Boolean(error())}>
        <View class="flex-row items-center justify-between border-b border-destructive/30 bg-destructive/10 px-4 py-2.5 gap-2">
          <Text class="flex-1 text-xs text-destructive">{error() ?? ""}</Text>
          <Button
            onPress={() => void loadDirectory()}
            class="rounded-lg bg-destructive/20 px-2.5 py-1"
          >
            <Text class="text-xs font-medium text-destructive">重试</Text>
          </Button>
        </View>
      </If>

      {/* MAIN CONTENT: Search Results OR File List / Grid */}
      <If
        when={searchOpen()}
        else={
          <View class="flex-1">
            {/* LIST MODE */}
            <If when={props.preferences().viewMode === "list"}>
              <List
                testID="file-list"
                each={visibleItems()}
                keyExtractor={(item) => `${currentSource()}:${currentPath()}/${item.name}`}
                refreshing={loading()}
                onRefresh={() => void loadDirectory()}
                class="flex-1"
                empty={
                  <View class="items-center justify-center py-20 px-6 gap-2">
                    <Text class="text-sm font-medium text-muted-foreground">
                      {loading() ? "正在加载文件列表…" : "当前目录为空"}
                    </Text>
                    <If when={!loading() && canCreate()}>
                      <Text class="text-xs text-muted-foreground">
                        点击下方按钮上传文件或新建文件夹
                      </Text>
                    </If>
                  </View>
                }
              >
                {(item) => {
                  const isSelected = () => selectedNames().includes(item().name);
                  return (
                    <View
                      class={
                        isSelected()
                          ? "flex-row items-center border-b border-border/60 bg-primary/10 px-3.5 py-2.5 gap-3"
                          : "flex-row items-center border-b border-border/60 bg-background px-3.5 py-2.5 gap-3"
                      }
                    >
                      <If when={selectMode()}>
                        <Checkbox
                          checked={isSelected()}
                          onChange={() => toggleSelectItem(item().name)}
                          indicatorClass="h-5 w-5 items-center justify-center rounded-md border border-primary bg-background checked:bg-primary"
                          indicator={
                            <If when={isSelected()}>
                              <Text class="text-[11px] font-bold text-primary-foreground">✓</Text>
                            </If>
                          }
                        />
                      </If>

                      <View
                        onPress={() => openItem(item())}
                        onLongPress={() => enterSelectMode(item())}
                        role="button"
                        class="flex-1 flex-row items-center gap-3 active:opacity-75"
                      >
                        {renderItemThumbnail(item(), "h-11 w-11")}

                        <View class="flex-1 gap-0.5">
                          <Text class="line-clamp-1 text-sm font-medium text-foreground">
                            {item().name}
                          </Text>
                          <View class="flex-row items-center gap-2">
                            <Text class="text-[11px] text-muted-foreground">
                              {isDirItem(item()) ? "文件夹" : formatBytes(item().size)}
                            </Text>
                            <If when={Boolean(item().modified)}>
                              <Text class="text-[11px] text-muted-foreground">
                                {formatDate(item().modified)}
                              </Text>
                            </If>
                            <If when={Boolean(item().isShared)}>
                              <Text class="text-[10px] font-medium text-primary">已分享</Text>
                            </If>
                          </View>
                        </View>
                      </View>

                      <If when={!selectMode()}>
                        <Button
                          testID={`item-more-${item().name}`}
                          accessibilityLabel={`操作 ${item().name}`}
                          onPress={() => actionItem.set(item())}
                          class="h-9 w-9 items-center justify-center rounded-lg active:bg-muted"
                        >
                          <Text class="text-base font-bold text-muted-foreground">⋮</Text>
                        </Button>
                      </If>
                    </View>
                  );
                }}
              </List>
            </If>

            {/* GRID MODE (2 columns) */}
            <If when={props.preferences().viewMode === "grid"}>
              <List
                testID="file-grid"
                each={gridRows()}
                keyExtractor={(row, idx) =>
                  `${currentSource()}:${currentPath()}:row:${idx}:${row.map((r) => r.name).join("|")}`
                }
                refreshing={loading()}
                onRefresh={() => void loadDirectory()}
                class="flex-1"
                contentClass="p-3 gap-3"
                empty={
                  <View class="items-center justify-center py-20 px-6 gap-2">
                    <Text class="text-sm font-medium text-muted-foreground">
                      {loading() ? "正在加载文件列表…" : "当前目录为空"}
                    </Text>
                  </View>
                }
              >
                {(row) => (
                  <View class="flex-row gap-3">
                    <Each of={row()} key={(it) => it.name}>
                      {(item) => {
                        const isSelected = () => selectedNames().includes(item().name);
                        const cat = () => getFileCategory(item());
                        const vis = () => getCategoryVisual(cat(), item().name);
                        return (
                          <View
                            class={
                              isSelected()
                                ? "flex-1 rounded-2xl border-2 border-primary bg-primary/10 overflow-hidden"
                                : "flex-1 rounded-2xl border border-border bg-card overflow-hidden"
                            }
                          >
                            <View
                              onPress={() => openItem(item())}
                              onLongPress={() => enterSelectMode(item())}
                              role="button"
                              class="active:opacity-80"
                            >
                              <If
                                when={cat() === "image" && Boolean(item().hasPreview)}
                                else={
                                  <View
                                    class={`h-28 w-full items-center justify-center ${vis().bgClass}`}
                                  >
                                    <Text class={`text-xl font-bold ${vis().textClass}`}>
                                      {vis().tag}
                                    </Text>
                                  </View>
                                }
                              >
                                <Image
                                  src={props
                                    .client()
                                    .previewUrl(
                                      currentSource(),
                                      joinPath(currentPath(), item().name),
                                      "small",
                                    )}
                                  class="h-28 w-full bg-muted object-cover"
                                />
                              </If>

                              <View class="p-2.5 gap-0.5">
                                <View class="flex-row items-center justify-between gap-1">
                                  <Text
                                    class="flex-1 line-clamp-1 text-xs font-medium text-foreground"
                                  >
                                    {item().name}
                                  </Text>
                                  <If when={!selectMode()}>
                                    <Button
                                      onPress={() => actionItem.set(item())}
                                      class="h-6 w-6 items-center justify-center rounded active:bg-muted"
                                    >
                                      <Text class="text-xs font-bold text-muted-foreground">⋮</Text>
                                    </Button>
                                  </If>
                                </View>
                                <Text class="text-[10px] text-muted-foreground">
                                  {isDirItem(item()) ? "文件夹" : formatBytes(item().size)}
                                </Text>
                              </View>
                            </View>
                          </View>
                        );
                      }}
                    </Each>
                    <If when={row().length === 1}>
                      <View class="flex-1" />
                    </If>
                  </View>
                )}
              </List>
            </If>
          </View>
        }
      >
        {/* SEARCH RESULTS LIST */}
        <List
          testID="search-results-list"
          each={searchResults()}
          keyExtractor={(r) => `${r.source}:${r.path}`}
          class="flex-1"
          empty={
            <View class="items-center justify-center py-20 px-6">
              <Text class="text-sm text-muted-foreground">
                {searchLoading()
                  ? "正在搜索…"
                  : searchQuery().trim()
                    ? "没有找到匹配的文件"
                    : "输入关键字并点击查找"}
              </Text>
            </View>
          }
        >
          {(res) => {
            const cat = () =>
              getFileCategory({
                name: fileName(res().path),
                type: res().type,
                isDir: res().type === "directory",
              });
            const vis = () => getCategoryVisual(cat(), fileName(res().path));
            return (
              <Button
                onPress={() => openSearchResult(res())}
                class="flex-row items-center gap-3 border-b border-border/60 px-3.5 py-2.5 active:bg-muted/50"
              >
                <View class={`h-10 w-10 items-center justify-center rounded-xl ${vis().bgClass}`}>
                  <Text class={`text-[11px] font-bold ${vis().textClass}`}>{vis().tag}</Text>
                </View>
                <View class="flex-1 gap-0.5">
                  <Text class="line-clamp-1 text-sm font-medium text-foreground">
                    {fileName(res().path)}
                  </Text>
                  <Text class="line-clamp-1 text-[11px] text-muted-foreground">
                    {`${res().path} · ${res().type === "directory" ? "文件夹" : formatBytes(res().size)}`}
                  </Text>
                </View>
              </Button>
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
                disabled={!canCreate()}
                onPress={() => void handlePickFiles()}
                class="flex-1 h-10 items-center justify-center rounded-xl bg-primary active:bg-primary/90 disabled:opacity-40"
              >
                <Text class="text-xs font-semibold text-primary-foreground">上传文件</Text>
              </Button>
              <Button
                testID="quick-upload-img-btn"
                disabled={!canCreate()}
                onPress={() => void handlePickImages()}
                class="flex-1 h-10 items-center justify-center rounded-xl bg-secondary active:bg-secondary/80 disabled:opacity-40"
              >
                <Text class="text-xs font-medium text-secondary-foreground">上传图片</Text>
              </Button>
              <Button
                testID="quick-mkdir-btn"
                disabled={!canCreate()}
                onPress={() => inputDialogMode.set({ kind: "mkdir" })}
                class="flex-1 h-10 items-center justify-center rounded-xl bg-secondary active:bg-secondary/80 disabled:opacity-40"
              >
                <Text class="text-xs font-medium text-secondary-foreground">新建文件夹</Text>
              </Button>
              <Button
                testID="quick-more-create-btn"
                disabled={!canCreate()}
                onPress={() => createMenuOpen.set(true)}
                class="h-10 w-10 items-center justify-center rounded-xl border border-border bg-background active:bg-muted disabled:opacity-40"
              >
                <Text class="text-base font-bold text-foreground">+</Text>
              </Button>
            </View>
          </If>
        }
      >
        <View
          testID="batch-action-bar"
          class="border-t border-border bg-card px-3 py-2.5 gap-2"
        >
          <View class="flex-row items-center justify-between px-1">
            <Text class="text-xs font-semibold text-foreground">
              {`已选 ${selectedNames().length} / ${visibleItems().length} 项`}
            </Text>
            <View class="flex-row gap-3">
              <Button onPress={toggleSelectAll}>
                <Text class="text-xs font-medium text-primary">
                  {selectedNames().length === visibleItems().length ? "取消全选" : "全选"}
                </Text>
              </Button>
              <Button
                onPress={() => {
                  selectMode.set(false);
                  selectedNames.set([]);
                }}
              >
                <Text class="text-xs text-muted-foreground">退出</Text>
              </Button>
            </View>
          </View>

          <Scroll horizontal contentClass="flex-row gap-2">
            <Button
              disabled={selectedItems().length === 0 || !canModify()}
              onPress={() => moveCopyPending.set({ mode: "move", items: selectedItems() })}
              class="h-9 items-center justify-center rounded-xl bg-secondary px-3.5 active:bg-secondary/80 disabled:opacity-40"
            >
              <Text class="text-xs font-medium text-secondary-foreground">移动</Text>
            </Button>
            <Button
              disabled={selectedItems().length === 0 || !canCreate()}
              onPress={() => moveCopyPending.set({ mode: "copy", items: selectedItems() })}
              class="h-9 items-center justify-center rounded-xl bg-secondary px-3.5 active:bg-secondary/80 disabled:opacity-40"
            >
              <Text class="text-xs font-medium text-secondary-foreground">复制</Text>
            </Button>
            <Button
              disabled={selectedItems().length === 0 || !canCreate()}
              onPress={() => inputDialogMode.set({ kind: "archive", items: selectedItems() })}
              class="h-9 items-center justify-center rounded-xl bg-secondary px-3.5 active:bg-secondary/80 disabled:opacity-40"
            >
              <Text class="text-xs font-medium text-secondary-foreground">压缩</Text>
            </Button>
            <Button
              disabled={selectedItems().length === 0}
              onPress={() => void handleDownloadItems(selectedItems())}
              class="h-9 items-center justify-center rounded-xl bg-secondary px-3.5 active:bg-secondary/80 disabled:opacity-40"
            >
              <Text class="text-xs font-medium text-secondary-foreground">下载</Text>
            </Button>
            <Button
              disabled={selectedItems().length === 0 || !canDelete()}
              onPress={() => void confirmDeleteItems(selectedItems())}
              class="h-9 items-center justify-center rounded-xl bg-destructive px-3.5 active:bg-destructive/90 disabled:opacity-40"
            >
              <Text class="text-xs font-semibold text-white">删除</Text>
            </Button>
          </Scroll>
        </View>
      </If>

      {/* CREATE MORE SHEET */}
      <Sheet
        open={createMenuOpen()}
        side="bottom"
        closeOnSwipe={true}
        grabber={true}
        grabberClass="items-center py-2"
        grabberContent={<View class="h-1 w-10 rounded-full bg-muted-foreground/35" />}
        backdropClass="bg-black/45"
        popupClass="rounded-t-3xl border-t border-border bg-card px-4 pt-1 pb-[env(safe-area-inset-bottom)] overflow-hidden"
        onOpenChange={(e) => createMenuOpen.set(e.open)}
        testID="create-menu-sheet"
      >
        <View class="pb-4 pt-2 gap-1.5">
          <Text class="px-2 pb-2 text-sm font-semibold text-muted-foreground">新建与上传</Text>
          <Button
            onPress={() => {
              createMenuOpen.set(false);
              inputDialogMode.set({ kind: "mkdir" });
            }}
            class="h-12 flex-row items-center rounded-xl px-3 active:bg-muted"
          >
            <Text class="text-sm font-medium text-foreground">新建文件夹</Text>
          </Button>
          <Button
            testID="create-newfile-btn"
            onPress={() => {
              createMenuOpen.set(false);
              inputDialogMode.set({ kind: "newfile" });
            }}
            class="h-12 flex-row items-center rounded-xl px-3 active:bg-muted"
          >
            <Text class="text-sm font-medium text-foreground">新建空白文本文件</Text>
          </Button>
          <Button
            onPress={() => void handlePickFiles()}
            class="h-12 flex-row items-center rounded-xl px-3 active:bg-muted"
          >
            <Text class="text-sm font-medium text-foreground">从设备选择文件上传</Text>
          </Button>
          <Button
            onPress={() => void handlePickImages()}
            class="h-12 flex-row items-center rounded-xl px-3 active:bg-muted"
          >
            <Text class="text-sm font-medium text-foreground">从相册选择图片上传</Text>
          </Button>
        </View>
      </Sheet>

      {/* SINGLE ITEM ACTION SHEET */}
      <Sheet
        open={actionItem() !== null}
        side="bottom"
        closeOnSwipe={true}
        grabber={true}
        grabberClass="items-center py-2"
        grabberContent={<View class="h-1 w-10 rounded-full bg-muted-foreground/35" />}
        backdropClass="bg-black/45"
        popupClass="rounded-t-3xl border-t border-border bg-card px-4 pt-1 pb-[env(safe-area-inset-bottom)] overflow-hidden"
        onOpenChange={(e) => {
          if (!e.open) actionItem.set(null);
        }}
        testID="item-action-sheet"
      >
        <If when={actionItem()}>
          {(item) => (
            <Scroll class="max-h-[480px]" contentClass="pb-5 pt-1 gap-1">
              <View class="border-b border-border pb-3 mb-1 px-2 gap-0.5">
                <Text class="line-clamp-1 text-base font-semibold text-foreground">
                  {item().name}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {`${isDirItem(item()) ? "文件夹" : formatBytes(item().size)} · ${item().type || "未知类型"}${item().modified ? " · " + formatDate(item().modified) : ""}`}
                </Text>
              </View>

              <Button
                onPress={() => {
                  const target = item();
                  actionItem.set(null);
                  openItem(target);
                }}
                class="h-11 flex-row items-center rounded-xl px-3 active:bg-muted"
              >
                <Text class="text-sm font-medium text-foreground">
                  {isDirItem(item()) ? "打开文件夹" : "预览 / 编辑"}
                </Text>
              </Button>

              <Button
                onPress={() => {
                  const target = item();
                  actionItem.set(null);
                  void handleDownloadItems([target]);
                }}
                class="h-11 flex-row items-center rounded-xl px-3 active:bg-muted"
              >
                <Text class="text-sm font-medium text-foreground">
                  {isDirItem(item()) ? "打包下载 (ZIP)" : "下载文件"}
                </Text>
              </Button>

              <Button
                onPress={() => {
                  const target = item();
                  actionItem.set(null);
                  void handleCopyDownloadLink(target);
                }}
                class="h-11 flex-row items-center rounded-xl px-3 active:bg-muted"
              >
                <Text class="text-sm font-medium text-foreground">复制直接下载链接</Text>
              </Button>

              <If when={canModify()}>
                <Button
                  testID="sheet-rename-btn"
                  onPress={() => {
                    const target = item();
                    actionItem.set(null);
                    inputDialogMode.set({ kind: "rename", item: target });
                  }}
                  class="h-11 flex-row items-center rounded-xl px-3 active:bg-muted"
                >
                  <Text class="text-sm font-medium text-foreground">重命名</Text>
                </Button>
              </If>

              <If when={canModify()}>
                <Button
                  onPress={() => {
                    const target = item();
                    actionItem.set(null);
                    moveCopyPending.set({ mode: "move", items: [target] });
                  }}
                  class="h-11 flex-row items-center rounded-xl px-3 active:bg-muted"
                >
                  <Text class="text-sm font-medium text-foreground">移动到…</Text>
                </Button>
              </If>

              <If when={canCreate()}>
                <Button
                  onPress={() => {
                    const target = item();
                    actionItem.set(null);
                    moveCopyPending.set({ mode: "copy", items: [target] });
                  }}
                  class="h-11 flex-row items-center rounded-xl px-3 active:bg-muted"
                >
                  <Text class="text-sm font-medium text-foreground">复制到…</Text>
                </Button>
              </If>

              <If when={canCreate()}>
                <Button
                  onPress={() => {
                    const target = item();
                    actionItem.set(null);
                    inputDialogMode.set({ kind: "archive", items: [target] });
                  }}
                  class="h-11 flex-row items-center rounded-xl px-3 active:bg-muted"
                >
                  <Text class="text-sm font-medium text-foreground">压缩为 ZIP / TAR.GZ</Text>
                </Button>
              </If>

              <If when={canCreate() && !isDirItem(item()) && isExtractableArchive(item().name)}>
                <Button
                  onPress={() => void handleExtractArchive(item())}
                  class="h-11 flex-row items-center rounded-xl px-3 active:bg-muted"
                >
                  <Text class="text-sm font-medium text-foreground">解压到当前目录</Text>
                </Button>
              </If>

              <If when={canShare()}>
                <Button
                  onPress={() => {
                    const target = item();
                    actionItem.set(null);
                    shareTarget.set({
                      source: currentSource(),
                      path: joinPath(currentPath(), target.name),
                    });
                  }}
                  class="h-11 flex-row items-center rounded-xl px-3 active:bg-muted"
                >
                  <Text class="text-sm font-medium text-foreground">分享链接管理</Text>
                </Button>
              </If>

              <If when={canDelete()}>
                <Button
                  testID="sheet-delete-btn"
                  onPress={() => {
                    const target = item();
                    actionItem.set(null);
                    void confirmDeleteItems([target]);
                  }}
                  class="h-11 flex-row items-center rounded-xl px-3 active:bg-destructive/15"
                >
                  <Text class="text-sm font-semibold text-destructive">删除</Text>
                </Button>
              </If>
            </Scroll>
          )}
        </If>
      </Sheet>

      {/* SORT & SETTINGS SHEET */}
      <Sheet
        open={settingsOpen()}
        side="bottom"
        closeOnSwipe={true}
        grabber={true}
        grabberClass="items-center py-2"
        grabberContent={<View class="h-1 w-10 rounded-full bg-muted-foreground/35" />}
        backdropClass="bg-black/45"
        popupClass="rounded-t-3xl border-t border-border bg-card px-4 pt-1 pb-[env(safe-area-inset-bottom)] overflow-hidden"
        onOpenChange={(e) => settingsOpen.set(e.open)}
        testID="settings-sheet"
      >
        <Scroll class="max-h-[520px]" contentClass="pb-5 pt-2 gap-4">
          {/* Account Info */}
          <View class="rounded-2xl border border-border bg-background p-3.5 gap-1">
            <Text class="text-sm font-semibold text-foreground">{props.profile().name}</Text>
            <Text class="text-xs text-muted-foreground">{props.profile().url}</Text>
            <Text class="text-xs text-muted-foreground">
              {`当前用户：${props.user().username} · 共 ${scopes().length} 个数据源`}
            </Text>
          </View>

          {/* Sort Key */}
          <View class="gap-2">
            <View class="flex-row items-center justify-between">
              <Text class="text-xs font-semibold text-muted-foreground">排序方式</Text>
              <Button
                onPress={() =>
                  props.onUpdatePreferences({
                    sortDir: (props.preferences().sortDir === "asc" ? "desc" : "asc") as SortDir,
                  })
                }
                class="rounded-lg bg-secondary px-2.5 py-1"
              >
                <Text class="text-xs font-medium text-secondary-foreground">
                  {props.preferences().sortDir === "asc" ? "↑ 升序" : "↓ 降序"}
                </Text>
              </Button>
            </View>
            <View class="flex-row flex-wrap gap-2">
              <Each of={SORT_OPTIONS} key={(o) => o.key}>
                {(opt) => (
                  <Button
                    onPress={() => props.onUpdatePreferences({ sortKey: opt().key })}
                    class={
                      props.preferences().sortKey === opt().key
                        ? "rounded-xl bg-primary px-3 py-2"
                        : "rounded-xl border border-border bg-background px-3 py-2"
                    }
                  >
                    <Text
                      class={
                        props.preferences().sortKey === opt().key
                          ? "text-xs font-semibold text-primary-foreground"
                          : "text-xs font-medium text-foreground"
                      }
                    >
                      {opt().label}
                    </Text>
                  </Button>
                )}
              </Each>
            </View>
          </View>

          {/* Show Hidden Files */}
          <View class="flex-row items-center justify-between rounded-xl border border-border bg-background px-3.5 py-2.5">
            <Text class="text-sm text-foreground">显示隐藏文件</Text>
            <Switch
              checked={props.preferences().showHidden}
              onChange={(e) => props.onUpdatePreferences({ showHidden: e.checked })}
              trackClass="h-6 w-11 rounded-full bg-muted p-0.5 checked:bg-primary"
              thumbClass="h-5 w-5 rounded-full bg-background checked:translate-x-5"
            />
          </View>

          {/* Appearance */}
          <View class="gap-2">
            <Text class="text-xs font-semibold text-muted-foreground">主题外观</Text>
            <View class="flex-row gap-2">
              <Each of={THEME_OPTIONS} key={(o) => o.key}>
                {(opt) => (
                  <Button
                    onPress={() => props.onUpdatePreferences({ themeScheme: opt().key })}
                    class={
                      props.preferences().themeScheme === opt().key
                        ? "flex-1 items-center rounded-xl bg-primary py-2"
                        : "flex-1 items-center rounded-xl border border-border bg-background py-2"
                    }
                  >
                    <Text
                      class={
                        props.preferences().themeScheme === opt().key
                          ? "text-xs font-semibold text-primary-foreground"
                          : "text-xs font-medium text-foreground"
                      }
                    >
                      {opt().label}
                    </Text>
                  </Button>
                )}
              </Each>
            </View>
          </View>

          {/* Actions */}
          <View class="flex-row gap-2.5 pt-1">
            <Button
              onPress={() => {
                settingsOpen.set(false);
                void loadDirectory();
              }}
              class="flex-1 h-11 items-center justify-center rounded-xl bg-secondary active:bg-secondary/80"
            >
              <Text class="text-sm font-medium text-secondary-foreground">刷新当前目录</Text>
            </Button>
            <Button
              testID="logout-btn"
              onPress={() => {
                settingsOpen.set(false);
                void props.client().logout();
                props.onDisconnect();
              }}
              class="flex-1 h-11 items-center justify-center rounded-xl bg-destructive/15 active:bg-destructive/25"
            >
              <Text class="text-sm font-semibold text-destructive">切换服务器 / 退出</Text>
            </Button>
          </View>
        </Scroll>
      </Sheet>

      {/* INPUT DIALOG (mkdir / newfile / rename / archive) */}
      <InputDialog
        open={() => inputDialogMode() !== null}
        title={inputDialogTitle}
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

      {/* FILE PREVIEW & EDITOR MODAL */}
      <PreviewModal
        target={previewTarget}
        client={() => props.client()}
        canModify={canModify}
        onClose={() => previewTarget.set(null)}
        onSaved={() => void loadDirectory()}
        onToast={props.onToast}
        onShare={(src, path) => {
          previewTarget.set(null);
          shareTarget.set({ source: src, path });
        }}
        onSwitchItem={(nextItem) => {
          const cur = previewTarget();
          if (cur) {
            previewTarget.set({ ...cur, item: nextItem });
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
    </View>
  );
}
