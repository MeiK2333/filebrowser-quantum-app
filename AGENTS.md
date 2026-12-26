# AGENTS.md

FileBrowser Quantum 的 NSH 客户端：Solid 模型的 TSX 界面 + 一个 Rust 原生模块（`ext/fbq-downloader`，模块名 `fbq-downloader`）。本文件约定代理在本仓库的工作方式。**界面与动效的规范是 `DESIGN.md`，任何界面改动都必须符合它**；下面是它的执行版，不替代原文。

## 1. 权威来源

| 主题 | 以谁为准 |
| --- | --- |
| 设计系统、主题 token、组件层级、动效清单 | `DESIGN.md`（强制） |
| 组件与类型的实际名称、签名 | `src/ui/index.ts`、`src/ui/*.tsx`、`src/ui/*.ts`、`src/types.ts`、`.nsh/types/`（含 `.nsh/types/fbq-downloader.d.ts`） |
| 功能范围、常用命令、测试说明 | `README.md` |
| NSH 框架 API | `.nsh/types/nsh/*.d.ts`、`.nsh/types/nsh/base.d.ts`（nsh 生成，最准）；官方指南：[设计指南](https://nsh.dev/zh-CN/docs/design-guides/)、[编码指南](https://nsh.dev/zh-CN/docs/coding-guides/) |

- 规则以 `DESIGN.md` 为准，组件名与签名以代码为准。两者对不上时按代码写，并在回复里指出差异；用户要求或任务本身涉及文档同步时才改 `DESIGN.md`。
- 用户在对话里的要求优先于本文件。

## 2. 目录结构

```
App.tsx                 入口：mount(App)，只组合初始化 / 登录 / 浏览根视图、Toaster 与 bootstrap/openFiles 订阅 effect
App.test.tsx            端到端测试（nsh/test）："Mocked" 套件（mock HTTP）+ "Live Integration" 套件（network: "live"）
nsh.json                应用元数据（id/version/build）、theme 引用、fileTypes（用于接收分享文件类型）、android.usesCleartextTraffic、nshm 依赖
nsh.lock                nshm 版本锁定（已 git 跟踪）
theme.json              cssVars.theme 圆角 + cssVars.light / cssVars.dark 语义颜色 token
tsconfig.json           extends ./.nsh/tsconfig.json，include 所有 .ts/.tsx
assets/                 icon.png、icon.svg
src/
  ui/                   应用风格组件层：唯一封装 nsh/base 的地方，从 index.ts 统一导出（含 motion.ts）
  screens/              页面：LoginScreen、BrowserScreen（含首页五个底部标签的状态与组合）
  components/           领域组件：PreviewModal、FolderPickerModal、ShareModal、ShareUploadModal、
                        InputDialog、UploadsView、DownloadsView、StatsView、SettingsView、ResourceThumbnail
  store.ts              全局状态：会话/账号/偏好/connectionEpoch/loginBannerError/pendingSharedFiles；
                        订阅 Application.on("openFiles")，同步主题 setColorScheme 与下载并发设置
  api.ts                FileBrowser Quantum HTTP 客户端（FileBrowserClient、ApiError、URL 构造函数）
  downloads.ts          下载任务轮询与原生 Downloader 封装、远端文件系统分享准备（shareRemoteResourceAsFile）
  uploads.ts            会话内上传任务（内存态）：选择器 File 上传与原生流式本地文件上传、重试
  thumbnails.ts          缩略图缓存 key、请求去重、失败标记与下拉刷新重试（调 LocalFiles.fetchThumbnail）
  storage.ts            Storage 持久化（键：fbq.profiles.v1、fbq.session.v1、fbq.prefs.v1）
  utils.ts              纯函数（路径、格式化、排序、分类、MIME 推断、可解压判断 isExtractableArchive）
  utils.test.ts         纯函数测试
  types.ts              领域类型
ext/fbq-downloader/     Rust 原生模块（nshm 路径依赖；含已提交的 Cargo.lock 与自己的 [workspace]）
  src/                  lib.rs（模块导出）、engine.rs、upload.rs、preview.rs、thumbnail.rs、android.rs
.nsh/  target/          nsh 与 Cargo 生成物，已被根 .gitignore 的 `.nsh/`、`target/` 忽略
                        （根 .gitignore 的 `target/` 同时忽略 ext/fbq-downloader/target/）
.github/workflows/      GitHub Actions：release.yml 在推 v* tag 时打包 Android release APK 并发布 Release
```

## 3. 常用命令

```bash
nsh --version                         # 当前 0.11.1；与 ext/fbq-downloader 的 nsh-core 版本对齐
nsh check                             # TypeScript 类型检查（--format json 输出机器可读诊断）
nsh test src/utils.test.ts            # 只跑指定测试文件（纯函数）
nsh test App.test.tsx --filter "Mocked" # 只跑 mock 端到端套件，避开 Live Integration
nsh test --filter <子串>              # 按测试名子串筛选（--filter 可重复，任一匹配即运行）
nsh run --target android              # 在已连接的 Android 设备/模拟器上热重载运行
nsh package --target android          # 打包 release 模式 APK 到 .nsh/out/（不传 --keystore 时用 debug 密钥签名）
cargo test --manifest-path ext/fbq-downloader/Cargo.toml  # 单独跑 Rust 原生模块单元测试
```

- `ext/fbq-downloader` 依赖 `nsh-core = "0.11.1"`、Android 目标 `nsh-platform-android = "0.11.1"`，以及 `ureq = "=3.5.2"`（`default-features = false, features = ["rustls"]`）、`serde`/`serde_json`、`jni = "0.21"`、`ndk-context = "0.1.1"`。`nsh` CLI 用同系列 0.11.x；升级 nsh 时 CLI、`nsh-core` 和 `nsh-platform-android` 一起看。
- `App.test.tsx` 的 Live 套件全名为 `"FileBrowser Quantum Live Integration (192.168.3.10:8080)"`，用 `network: "live"` 直连测试文件里写死的 `http://192.168.3.10:8080`，会在真实服务器上建目录和文件再清理；Mock 套件全名为 `"FileBrowser Quantum Android App (Mocked)"`，因此 `--filter "Mocked"` 可精确只跑 mock 用例。
- **跑任何测试（包括 `nsh test`、`cargo test`）或改测试前先征得用户同意**，并说明是否包含 live 套件。裸跑 `nsh test` 默认包含 live 套件。

## 4. 设计规则（`DESIGN.md` 执行版）

### 4.1 颜色、圆角与缩略图

- 表现层代码不写原始颜色字面量（`#rrggbb`、`rgb()`、`rgba()`、`hsl()`、`hsla()`），也不用 Tailwind 调色板类（`bg-black`、`text-white`、`bg-amber-500` …）。唯一例外是 `src/ui/Icon.tsx` 里图标 SVG 源的 `stroke="black"` / `fill="black"`：它是 `tintColor` 着色前的占位色。
- 颜色只用 `theme.json` 的语义角色。常用类：`bg-background` `text-foreground` `bg-card` `text-card-foreground` `bg-popover` `text-popover-foreground` `bg-muted` `text-muted-foreground` `border-border` `border-input` `outline-ring` `bg-primary` `text-primary-foreground` `bg-secondary` `text-secondary-foreground` `bg-accent` `text-accent-foreground` `bg-destructive` `text-destructive-foreground` `bg-warning` `text-warning` `text-warning-foreground` `bg-success` `text-success` `text-success-foreground` `bg-scrim` `bg-media-surface` `text-media-foreground` `text-media-muted` `bg-media-control` `bg-media-control-active` `border-media-border` `bg-category-folder` … `bg-category-other`（分类另有对应 `text-category-*`，完整列表见 `theme.json`）。
- `<Icon color="…">` 传的是**不带前缀的 token 键名**（`ColorTokenName`，如 `color="primary-foreground"`、`color="muted-foreground"`），不是 `text-primary`。
- 半透明用 token 透明度（`bg-primary/10`、`bg-primary/15`、`bg-muted/35`、`border-border/60`），不要换算成具体颜色。
- 圆角只用 `rounded-(--radius-sm)` / `rounded-(--radius)` / `rounded-(--radius-lg)` / `rounded-t-(--radius-xl)`（底部 Sheet 专用顶部圆角）及胶囊 `rounded-full`；不写 `rounded-lg` 这类 Tailwind 固定档位。
- 页面布局容器（`View`/`Scroll`）可以用语义 token 做表面与分隔线（如 `bg-card`、`border-b border-border`），但不要在页面手写按钮、输入框、开关、Sheet 等控件外观。
- 需要新颜色角色时，先在 `theme.json` 的 `cssVars.light` 和 `cssVars.dark` **同时**补齐再用；只改一处等于只改一套主题。圆角改 `cssVars.theme`。
- 缩略图与图标 `<Image>` 显式 `fadeDuration={0}`（`Icon`、`CategoryThumbnail` 已内置）；只有 `PreviewModal` 大图有意保留平台默认 `fadeDuration`（Android 300ms / iOS 0ms）。

### 4.2 组件

- 页面和功能组件从 `../ui`（`App.tsx` 用 `./src/ui`）导入风格组件；`src/ui/` 之外不得 `import ... from "nsh/base"`，也不在页面里手写按钮、输入框、开关、对话框、Sheet 的样式。
- 组件只接受 `variant` / `size` / `tone` / 状态 / slot；调用方只传这些和布局类（`flex-1`、`w-full`、`mt-1`、`px-2`），不传颜色、圆角类。
- 缺组件或变体：先在 `src/ui/` 补并从 `src/ui/index.ts` 导出，再由页面使用。
- 现有导出组件（以 `src/ui/index.ts` 为准）：
  - `Icon`（`size`: `xs`12/`sm`14/`md`18/`lg`22/`xl`32，`color` 为 token 键名）
  - `Button`、`IconButton`（`variant`：`primary`/`secondary`/`outline`/`ghost`/`danger`/`danger-soft`/`danger-ghost`/`media`；`size`：`sm`/`md`/`lg`）
  - `TextInput`（**不叫 `Input`**）、`Textarea`、`Field`、`Switch`、`Checkbox`
  - `SegmentedTabs`（`variant?: "segmented" | "pills"`，默认 `segmented`，无外框底色；`pills` 为横向滚动胶囊）、`BottomNavBar`
  - `Select`（注意 `onChange={(value: string) => ...}` 直接给字符串，区别于 `SegmentedTabs`/`Switch` 的对象参数 `{ value }` / `{ checked }`）、`Slider`（`onChange` 与 `onChangeEnd` 均给 `{ value: number }`，拖动预览用 `onChange`、提交 seek 用 `onChangeEnd`）
  - `ModalDialog`（`variant`: `"modal"` 默认 `fade` / `"tall"` 默认 `slide` / `"fullscreen"` 默认 `slide`；支持 `animation`、`onCancel`）、`DialogHeader`、`BottomSheet`（面板样式在 `popupClass`）、`SheetActionItem`
  - `confirmAction`（两选项）、`chooseAction`（1–2 个非取消选项 + 自动取消按钮的多选一）、`Toaster` / `showToast` / `clearToasts`
  - `Card`（`padding`、`surface`、`selected`、`testID`）、`Banner`（`tone`、`variant: "boxed" | "bar"`、`action`）、`Badge`（`tone` 5 种）、`EmptyState`、`PressableRow`（承载 `onPress`/`onLongPress`，支持 `selected`）、`SelectableCard`（`variant: "chip" | "tile"`）、`SectionHeading`、`Separator`、`CategoryThumbnail`（`size`: `sm`/`md`/`lg`/`tile`，无预览图时非文件夹优先显示大写扩展名）
  - `UiGalleryModal`（内置组件预览弹窗，已挂载在设置页根页「界面组件预览」入口 `testID="open-ui-gallery-btn"`）
  - 动效常量也从 `index.ts` 导出：`MOTION`、`BUTTON_MOTION_CLASS`、`ICON_BUTTON_MOTION_CLASS`、`ROW_MOTION_CLASS`、`FOCUS_RING_CLASS`。
- 命名对应：`DESIGN.md` 与代码现已统一为 `TextInput`、`PressableRow`、`CategoryThumbnail`、`showToast`；不要再使用旧名 `Input`（作为 `src/ui` 组件名时）、`ListRow`、`CategoryAvatar`、`toast`。
- 图标只用 `<Icon name="…" />`（SVG 源在 `src/ui/Icon.tsx` 的私有 `ICON_PATHS`）。新图标把路径加进 `ICON_PATHS`（`ICON_PATHS` 不导出，只扩充 `IconName` 联合类型）；不用文字字符或 emoji 充当图标。
- 权限不足的「+」按钮（首页 `top-create-btn`、上传页 `uploads-add-btn`）用 `<IconButton dimmed={...}>` 保持可点击并在 `onPress` 里弹 `warning` Toast（这是刻意设计，不要改成 `disabled`）；其他权限受限操作按语义选择菜单项隐藏（`canModify`/`canCreate`/`canDelete`/`canShare`）或 `disabled`（批量栏按钮）。
- 确认与选择框规则（当前代码已全面遵守，必须保持零偏离）：
  - 两选项确认一律用 `confirmAction`（`cancelLabel` 默认 `"取消"`，`destructive: true` 时主按钮 `role="destructive"`）。
  - 三选一等多选一确认用 `chooseAction`：`choices` 传 1–2 个非取消项 `{ id, label, destructive? }`（函数内部自动追加取消项，因此最多传 2 个非取消项，否则会抛错——这是为了不超过 Android Alert 最多 3 个 action 的上限）；resolve 返回选中项的 `id`（字符串）或 `null`（取消/关闭）。返回 `id` 后由调用方分支执行对应动作（参考 `DownloadsView` 的「仅删记录」`deleteFile=false` 与「删除记录和文件」`deleteFile=true`）。
  - 任何不可逆删除都必须先经 `confirmAction` 或 `chooseAction` 确认（含 `ShareModal` 删除分享链接、`DownloadsView` 所有删除分支）；`src/ui/` 之外禁止直接调用 `nsh/base` 的 `AlertDialog.show` 或导入任何 `nsh/base` 组件。
  - 卡片/容器选中态优先用组件自带的 `selected` prop（`Card` 的 `selected` 为 `border-primary bg-primary/5` 并内置 `ROW_MOTION_CLASS`，`SelectableCard`/`PressableRow` 亦有 `selected`），不要向 `Card.class` 传 `border-primary`/`bg-primary/5` 这类颜色覆盖（参考 `UploadsView` 和 `DownloadsView` 的 `selected={...} class="gap-2..."` 写法）。

### 4.3 动效

- 时长与过渡优先复用 `src/ui/motion.ts` 并从 `../ui` 导入：
  - `MOTION`（只含代码实际引用的值，不留死 token）：`fast: 180`（ms，接 `Toast.tsx` `ToastManager` 的 `exitDuration: MOTION.fast`）、`base: 240`（ms，接 `ToastManager` 的 `duration: MOTION.base`），以及 `scrollFadingEdge: 12`（**单位 pt，用作 `Scroll` 的 `fadingEdgeLength`，不是时长**）。原生 `Dialog`/`Sheet` 不暴露时长参数，进出时长由 `nsh/base` 原生控制，不要给它们硬造 `MOTION` 数值。
  - 类常量：`BUTTON_MOTION_CLASS`（`duration-150` + `active:scale-[0.97]`）、`ICON_BUTTON_MOTION_CLASS`（`active:scale-[0.95]`）、`ROW_MOTION_CLASS`（`transition-colors duration-150`）三个过渡常量均自带 `motion-reduce:transition-none`，按钮与图标按钮类另带 `motion-reduce:active:scale-100`；`FOCUS_RING_CLASS`（`focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring`）只负责焦点环。
- 页面里就地写过渡时只用 `transition-colors duration-150 motion-reduce:transition-none`，不引入新的时长档位。
- Tailwind 类名必须是完整静态字面量（构建期扫描源码字符串），**不要**写 `` `duration-[${MOTION.base}ms]` `` 这种动态插值类名。`TextInput` 等 `src/ui` 控件的边框/轨道过渡也都已带 `motion-reduce:transition-none`，新增控件保持同样写法。
- `Toast.tsx` 里 `Toast` 元素的 `duration-200` 是它自身透明度/位移过渡类（与 `ToastManager` 的 `MOTION.base` 240 排布协调、`MOTION.fast` 180 退场挂载时长分工不同），仅限 `Toast.tsx` 内部，不要扩散到页面。
- 按钮按下缩放 `Button` 0.97、`IconButton` 0.95；列表行、网格卡片、`Tab`、`SheetActionItem` 只换色、不缩放。
- `Sheet`、`ModalDialog`（`fade`/`slide`）、`SegmentedTabs` 指示器、`Select` 弹出层、`ToastStack`、原生 `AlertDialog` 用 `nsh/base` 原生过渡（自带减少动态效果支持），不自己造平行 CSS 动画。
- 标签页内容切换（底部 5 个主 tab、设置子页下钻）目前是 `<If>` / `<Each>` 即时切换，没有页面间滑动/淡入淡出；新增切换不要擅自加转场动画。上传/下载进度条宽度、统计柱高与比例条宽度直接写 `style` 百分比即时更新，不做宽/高补间。
- 自定义过渡必须带 `motion-reduce:` 降级；高频列表条目不做无故动画；错误提示原地出现，不抖动。
- 新增的状态变化不在 `DESIGN.md` 的动效清单里时，在回复里说明，并建议按同样表格补进 `DESIGN.md`。

### 4.4 触摸、字体、安全区、无障碍与文案

- 可按压控件有效触摸区不小于 44×44pt / 48×48dp；视觉紧凑的控件（`size="sm"` 按钮、`min-h-9` Tab、`Switch`/`Checkbox`）用组件内置 `hitSlop` 扩展，自定义可点 `View` 也必须补足热区。
- 文字不小于 `text-xs`，正文 `text-sm` / `text-base`；控件用 `min-h-*` 加内边距，不写死高度裁切文案。
- 安全区与软键盘（代码里不用 `env(keyboard-inset-height)`）：
  - 页面顶部 `pt-[env(safe-area-inset-top)]`，底部用 `style={{ paddingBottom: Math.max(safeArea().bottom, keyboardFrame().height) }}`（见 `LoginScreen`、`BrowserScreen`；底部 Tab 栏依赖根容器的这个 padding 避让安全区）。
  - `ModalDialog` 已在内部处理键盘（`fullscreen` 底部 `paddingBottom`，`modal`/`tall` 上移 `kb/2`），页面不要在弹窗内容外再叠一层键盘 padding 造成二次避让。
  - `BottomSheet` 与 `Select` 弹出层自带 `pb-[env(safe-area-inset-bottom)]`；自绘底部操作栏用 `Math.max(12, safeArea().bottom)`。
  - 可滚动表单 `Scroll` 加 `keyboardShouldPersistTaps="handled"`；滚动容器配 `fadingEdgeLength={MOTION.scrollFadingEdge}`。
- 无障碍：`IconButton` 必须给 `accessibilityLabel`（`Icon` 自动对读屏隐藏）；`ModalDialog`/`BottomSheet`/`SegmentedTabs`/`BottomNavBar`/`Select`/`Slider` 给 `accessibilityLabel`；标题用 `role="header"`（`SectionHeading`/`DialogHeader` 已内置）；列表项选中态用 `PressableRow` 的 `selected`；异步提交用 `busy` 配合 `disabled`；错误横幅用 `Banner tone="destructive"`（自动 `role="alert"`），其余 `Banner` 为 `role="status"`。
- 不可逆操作：确认框 `confirmAction` 设 `destructive: true`；菜单项用 `SheetActionItem tone="destructive"`；按钮用 `variant="danger"` / `"danger-soft"` / `"danger-ghost"`。
- 确认文案结果导向：标题点名对象与动作（`删除「notes.txt」？`），`description` 只写增量后果，主按钮写结果动词（`删除`、`放弃修改`），取消默认 `取消`（仅未保存守卫用 `继续编辑` 对应「放弃修改」）；会打开后续对话框、目录选择器或确认流程的菜单项标签以 `…` 结尾，立即执行的动作不加 `…`。

## 5. 代码约定

- **响应式是 Solid 模型**：组件函数体只运行一次，signal 跨更新存活；持久状态在组件函数体里创建一次，不在绑定或事件处理函数里创建（`CategoryThumbnail` 的 `failedSrc` 等局部状态在组件体内 `signal(...)`）；同一不变量的多个 signal 用 `batch` 一起写；读取不想建立订阅的值用 `untracked`（见 `src/thumbnails.ts`）。
- **异步竞态防护**：目录加载、搜索、统计、弹窗内加载普遍使用递增序号（`loadSeq` / `searchSeq`）或 `effect` cleanup 的 `cancelled` 标志，过期响应直接丢弃；新写异步加载沿用这一模式。文件列表 `keyExtractor` 带 `currentSource()`/`currentPath()` 或稳定业务键（避免跨目录复用错位）。
- **状态归属**：
  - 跨页面/持久领域状态在 `src/store.ts`、`src/downloads.ts`、`src/uploads.ts`、`src/thumbnails.ts`：模块内私有 signal（`_xxx`），只导出读取函数（或 `computed`）与修改函数。
  - 下载任务由 Rust 引擎落盘索引持久化；上传任务（`_uploadTasks` 与 `_retrySources`）只在内存中存活，重启清空——不要把上传任务误当成持久记录。
  - 视图临时状态（弹窗开关、输入框草稿、当前筛选等）放组件内部 signal；跨组件通过 props 传 getter（`() => value`）和回调（见 `BrowserScreen` 给各 View 传 props 的方式），不直接改别的页面的私有状态。
- `App.tsx` 只组合根视图与全局副作用（`bootstrapApp`、`subscribeIncomingSharedFiles`、`<Toaster />`），不放页面业务逻辑。`BrowserScreen` 管五个主标签（`home` / `uploads` / `downloads` / `stats` / `settings`）与跨标签弹窗；设置子页状态在 `SettingsView` 内部。
- **导入来源**：
  - `nsh`：原语与原生控件（`View`、`Text`、`Scroll`、`List`、`Image`、`Video`、`Overlay`）、响应式（`signal`、`computed`、`effect`、`batch`、`untracked`、`cleanup`）、环境与设备（`safeArea`、`keyboardFrame`、`setColorScheme`、`Keyboard`、`token`、`platform`、`Storage`、`Picker`、`Clipboard`、`openUrl`、`AudioPlayer`、`keymap`、`mount`）。
  - `nsh/base`：**仅 `src/ui/`**（`Button`、`Input`、`Switch`、`Checkbox`、`Tabs`/`Tab`、`Dialog`、`Sheet`、`Select`、`Slider`、`Toast`/`ToastStack`/`ToastManager`、`AlertDialog`）。
  - `nsh/mobile`：`BackHandler`（`BackHandler.on("press", () => boolean)`，返回 `true` 表示已消费；`SettingsView` 后挂载先执行，在子页优先消费返回根页，`BrowserScreen` 的监听处理其余非模态返回逻辑——新增返回处理时注意注册顺序与消费返回值）、`Haptics`（`selection()`、`notification("success" | "error")`，不支持的平台用 `try/catch` 包住）。
  - `nsh/desktop`：`Application`（`store.ts` 用 `Application.on("openFiles", ...)` 接收系统分享/打开进来的本地文件路径——虽然在 `nsh/desktop` 下，Android 接收分享也走它，不要误删或改去别处找）。
  - `fbq-downloader`：原生模块值与类型（`Downloader`、`LocalFiles`，类型 `DownloadTask`、`DownloadActionResult` 等）。
  - `nsh/test`：`describe`、`test`、`expect`、`open`（仅 `*.test.ts(x)`）。
- **网络与鉴权**（`src/api.ts` 的 `FileBrowserClient`，错误抛 `ApiError`，401 触发 `onDisconnect` 清理会话）：
  - 普通 HTTP API 请求通过 `authHeaders()` 带 `Authorization: Bearer <token>`；登录走 `POST /api/auth/login?username=...`，密码放 `X-Password`（`encodeURIComponent`），TOTP 放 `X-Secret` 请求头，响应文本即 token。
  - 原生下载器、原生上传与缩略图 helper 使用 `downloadRequestUrl(...)` 或 `previewUrl(...)`（URL 不含 token）并单独传 `authToken` / `auth_token` 走 Bearer 请求头。新增网络传输默认走这条路。
  - **受控例外（不要误改）**：`<Image>`、`<Video>`、`AudioPlayer` 不能直接设置请求头，因此 `viewUrl` / `downloadUrl` / `streamUrl` 会在 query 中带 `auth`（或 `viewToken`）。这些带 token 的 URL 只给上述原生媒体组件或专用回退 fetch 用；原生 `Downloader`/`LocalFiles` 不要传这些带 token 的 URL。
  - **视频/音频流地址例外**：`streamUrl` 故意指向 `downloadUrl`（`/api/resources/download`）而不是 `/api/media/stream`，因为原生播放器首请求不带 `Range` 会被后者以 416 拒绝，且媒体 inline 下载被拒（见 `api.ts` 注释）。不要把它“修正”回 `/api/media/stream`。
  - 远端文件系统分享走 `shareRemoteResourceAsFile`（复用大小匹配的本地完成下载或先下载到本地再 `shareFile`），不要另起一套无 Bearer 的分享链接拼接。
- **持久化**：统一走 `src/storage.ts` 的 `Storage` 封装，键为 `fbq.profiles.v1`（服务器账号 `ServerProfile[]`）、`fbq.session.v1`（token、`lastSource`、`lastPath`）、`fbq.prefs.v1`（`AppPreferences`，默认排序 `name` 升序、`list` 视图、不显示隐藏文件、`themeScheme: "system"`、`maxConcurrentDownloads: 2`）。改结构时考虑旧数据兼容合并（`loadPreferences` 用 `{ ...DEFAULT_PREFERENCES, ...parsed }`）。
- **权限数据模型**：数据源权限来自 `user.scopes[].permissions`（`view`/`download`/`modify`/`delete`/`create`），全局能力来自 `user.permissions`（`share`、`admin` 等）；`BrowserScreen` 用 `canCreate` / `canModify` / `canDelete` / `canShare` 统一读取（缺省按允许处理）。
- 键盘快捷键走 `keymap.bind`：已有 `mod+f`（打开搜索）、`mod+r`（刷新列表或下载）、`mod+s`（`PreviewModal` 保存文本，`{ when: "always" }` 配合弹窗内判断）。
- 注释用英文 JSDoc / Rust doc，说明意图（非显而易见的平台限制要写清原因）；用户可见文案用中文。
- 格式沿用现有风格：2 空格缩进、双引号、尾逗号。仓库没有 `package.json`、linter 或 formatter，不新增。

## 6. Rust 扩展 `ext/fbq-downloader`

- 独立 Cargo 包（`edition = "2024"`，自带空 `[workspace]`，`publish = false`），通过 `nsh.json` 的 `dependencies` 以路径依赖（nshm）引入，版本记录在 `nsh.lock`；`ext/fbq-downloader/Cargo.lock` 已提交到 git。
- 入口 `src/lib.rs` 用 `#[native_module("fbq-downloader")]` 注册，**只**对外暴露 `Downloader` 和 `LocalFiles` 两个 `#[module]` struct（TSX 侧 `import { Downloader, LocalFiles } from "fbq-downloader"`）；传输/参数对象用 `#[derive(JsObject)]`，可空字段标 `#[prop(nullable)]`。
- **同步与异步（`Later<T>`）区分**（写 TS 调用前核对 `.nsh/types/fbq-downloader.d.ts`）：
  - `Downloader` 的 `enqueue` / `list` / `pause` / `resume` / `cancel` / `pauseAll` / `resumeAll` / `remove` / `removeBatch` / `clearCompleted` / `setMaxConcurrent` / `storageStats` / `readTextFile` / `openFile` 是**同步**方法（TS 直接返回结果，不返回 Promise）；只有 `shareFile` 返回 `Later<DownloadActionResult>`（TS 为 Promise）。
  - `LocalFiles`：`statFile`（同步返回 `LocalFileStat`）和 `uploadProgress`（同步返回字节数 number，未在运行时返回 `-1`）同步；`uploadFile`、`preparePlayableMedia`、`fetchThumbnail` 返回 `Later<...>`（TS 为 Promise）。
- **模块内部文件职责**：
  - `engine.rs`：下载队列与 worker 池、并发数钳制（1–10）、Range 续传（`resumable`）、`.tmp`/索引文件持久化、任务快照与 `fileMissing` 检测、`read_text_file`、删除与批量清理；含 `#[cfg(test)]` 单元测试。
  - `upload.rs`：本地文件 stat、`ureq` 流式 POST 上传（带 `Authorization: Bearer`）与全局进度计数 map（供 `upload_progress` 查询）；含 `#[cfg(test)]` 单元测试。
  - `thumbnail.rs`：带 Bearer 拉取 `/api/resources/preview` 并写磁盘缓存，**最多 3 个并发网络请求**以保护服务端 FFmpeg 缩略图槽位（修改并发前注意这一保护目标）；含 `#[cfg(test)]` 单元测试。
  - `preview.rs`：远端视频下载到缓存并归一化非零 `ctts` flags 供 Android MPEG4 提取器播放（只改本地缓存副本，不改远端文件）。
  - `android.rs`（仅 `cfg(target_os = "android")` 编译）：JNI 获取 `getExternalFilesDir(DIRECTORY_DOWNLOADS)`（回退内部目录）、用 NSH `FilesProvider` 发 `Intent.ACTION_VIEW` 与 `Intent.ACTION_SEND` chooser；涉及 Android UI 的分享/打开在主线程执行（`run_on_main_thread`），非 Android 平台 `share_file` 返回不支持提示。
- `.nsh/types/fbq-downloader.d.ts` 由 nsh 从 Rust 源码生成，**不手改**。改了 Rust 公开签名（模块方法、`JsObject` 字段、nullable 标注）要重新经 nsh 构建生成，并同步核对 TSX 调用方：`src/downloads.ts`、`src/uploads.ts`、`src/thumbnails.ts`、`src/store.ts`、`src/components/PreviewModal.tsx`（以及通过它们间接收发字段的 `DownloadsView.tsx` 等）。
- `ext/fbq-downloader/target/` 与其他 `target/` 目录是构建产物，不提交、不手改；不要提交 `.nsh/` 下的生成物。

## 7. 测试

- 框架是 `nsh/test`（`describe` / `test` / `expect` / `open`），文件放在被测代码旁或根目录：
  - `App.test.tsx`：端到端测试，`open("./App.tsx", { platform: "android", network: {…} })` mock HTTP；两个顶层 `describe` 分别为 `"FileBrowser Quantum Android App (Mocked)"`（16 个用例）和 `"FileBrowser Quantum Live Integration (192.168.3.10:8080)"`（1 个用例，`network: "live"`）。
  - `src/utils.test.ts`：纯函数测试（顶层 `describe("utils pure functions", ...)`）。
- 端到端用 `testID` 或文本/无障碍标签定位（`id:`、`text:`、`label:`）；新增可交互控件时给稳定的 `testID`，图标按钮给准确 `accessibilityLabel`（测试与读屏都依赖它，例如 `label:删除账号 …`）。
- **Mocked 测试中 native 模块与对话框的可靠打法**（详见 [官方文档「替换原生模块」](https://nsh.dev/zh-CN/docs/testing-and-trace#替换原生模块)）：
  - `open` 的 `modules` 键支持成员级路径（如 `"Downloader.list"`、`"LocalFiles.fetchThumbnail"`），**参数与返回值跨 JSON 传递**：
    - **值替身**（数组/对象/标量等非函数值）保持**同步返回**——同步原生函数（如 `Downloader.list`、`Downloader.storageStats`）必须用值替身（如 `"Downloader.list": taskSnapshot`），不要传返回数组的函数。
    - **函数替身**每次调用一律返回 **Promise**（即使真实方法是同步的）——适合真实为 `Later`/`async` 的方法（`LocalFiles.uploadFile`、`fetchThumbnail`），或调用方不消费同步返回值的场景（如测试里记录 `remove(id, deleteFile)` 参数而 `DownloadsView` 忽略 `remove` 返回值；注意不要依赖返回值拼接精确 Toast 数字）。
    - 不要传带方法的对象整体替换 `Downloader` 导出：函数在 JSON 传递中会被丢掉。
  - 原生 `AlertDialog`（`confirmAction` / `chooseAction`）用 `app.onDialog((d) => ...)` 回答：`d` 有 `title`、`message`、`buttons`（按钮文本数组），返回按钮文本（如 `"取消"`、`"删除"`、`"仅删记录"`）即按下对应按钮，返回 `null` 表示不按按钮直接关闭；历史对话框可用 `app.dialogs()` 读取。
  - `app.texts(selector)` 对匹配的容器视图返回「每个视图内部文字拼接后的字符串数组」（例如 `id:settings-view` 得到 `["账号admin常规下载…"]`），断言子串要写 `expect(app.texts("id:...").join("")).toContain("子串")`，不要对数组直接 `toContain("子串")`（数组 `toContain` 做严格相等匹配）。
- **是否新增或运行测试先问用户**。默认不写单元测试，优先扩展现有端到端用例；不把冒烟测试当验证手段。用户同意跑测试时默认建议 `--filter "Mocked"` 或指定 `src/utils.test.ts`，避免误触 live 服务器。

## 8. 流程与自检

动手前：

1. 读 `DESIGN.md` 的对应章节，界面改动先在 `src/ui/index.ts` 和 `src/ui/` 找现成组件或变体。
2. 用一两句话说清改哪些文件、改成什么样；需求模糊先问，不自行扩大范围。
3. 不动 `.nsh/`、`target/`、`nsh.lock`，不改 `nsh.json` 的 `id` / `version` / `build`，不新增依赖；这些都要用户明确要求（Rust 公开签名改动后由 `nsh` 命令重新生成 `.nsh` 类型属于正常构建流程，不手工编辑生成文件）。

界面改动完成后逐项检查：

- [ ] `src/` 与 `App.tsx` 里没有原始颜色字面量、Tailwind 色板类、固定圆角档位（`rounded-lg` 等）；新颜色 token 在 `theme.json` 的 `cssVars.light` 和 `cssVars.dark` 都有；`<Icon color>` 传 token 键名不带 `text-` 前缀。
- [ ] 页面没有新增 `nsh/base` 导入，没有手写按钮/输入框/开关/Sheet/Dialog 控件样式；新组件或变体已进 `src/ui/` 并从 `index.ts` 导出，调用方 `class` 只传布局类。
- [ ] 图标是 `<Icon>`，不是字符或 emoji；新图标路径已加入 `src/ui/Icon.tsx` 的 `ICON_PATHS`。
- [ ] 过渡复用 `motion.ts` 常量或 `transition-colors duration-150 motion-reduce:transition-none`，带 `motion-reduce` 降级；列表行/网格卡片/Tab 不缩放；`fadeDuration={0}` 用于图标与缩略图；进度条/统计柱不做宽高补间。
- [ ] 触摸区（含 `hitSlop`）、`min-h-*`、安全区与键盘避让（未与 `ModalDialog` 内置键盘避让重复叠加）、`accessibilityLabel`、`role="header"`、`busy` 到位。
- [ ] 权限不足的「+」用 `dimmed` + Toast 而非 `disabled`；不可逆操作有 `confirmAction`（或三选一场景用 `chooseAction`）确认且文案符合结果导向与 `…` 省略号规范；卡片选中态用 `Card` `selected` prop 而非往 `class` 塞颜色类。
- [ ] 能在设备上跑时，在浅色和深色两套主题下各检查一遍改动界面；可用设置页根页的「界面组件预览」（`UiGalleryModal`，入口 `testID="open-ui-gallery-btn"`）集中核对各核心组件 variant/size/状态与弹层示例，业务组合界面（`tall` 弹窗、真实缩略图网络加载、软键盘避让）在实际页面核对。
- [ ] `nsh check` 通过（若改动涉及 Rust，同时确认对应 Cargo target 编译通过）；测试按用户同意的范围运行（跑 `App.test.tsx` 时说明是否包含 Live Integration）。
- [ ] 用户可见文案是中文，注释是英文 JSDoc / Rust doc；文档与注释里没有和对话轮次相关的表述，也没有绑定本机路径的描述。

## 9. Git

- 主分支 `master`。提交信息用 Conventional Commits，英文：`feat:` / `fix:` / `refactor:` / `docs:` / `ci:` / `chore:` 加简短描述（参考近期提交风格，如 `feat: share local and remote files to other apps`）。
- 推送远端、打包发布、改版本号之前先跟用户确认。
- **Tag 自动发 Release（`.github/workflows/release.yml`）**：推送 `v*` tag 会触发公开 GitHub Release 发布。因此**打 tag、推 tag、移动或删除远端 tag、重跑 release workflow 都属于对外可见发布操作，必须先获得用户明确授权**。
  - CI 用 `nsh package --target android --app-version <tag去v> --build <run_number>` 覆盖版本（不改仓库 `nsh.json` 的 `version`/`build`）；tag 版本段含 `-` 自动标为 Pre-release。
  - CI 门禁测试写死了 `nsh test src/utils.test.ts` 与 `nsh test App.test.tsx --filter "Mocked"`，**严禁在 CI 里改成裸 `nsh test`**（会把 Live Integration 打到 `192.168.3.10:8080` 真实服务器）。
  - CI 钉死 NSH CLI 为 `v0.11.1`（`native-shell/setup-nsh` 的 `version`），与 `ext/fbq-downloader/Cargo.toml` 的 `nsh-core` 严格一致；将来升级 NSH 时三者（本地 CLI、`nsh-core`、workflow `version`）一起改。
  - Android 正式签名走 Secrets（`ANDROID_KEYSTORE_BASE64`、`ANDROID_KEY_ALIAS`、`ANDROID_KEYSTORE_PASSWORD`），未配置时回退临时 debug 密钥；不要往仓库提交任何 `.jks`/`.keystore` 密钥文件或明文密码（根 `.gitignore` 已忽略这两种扩展名）。
