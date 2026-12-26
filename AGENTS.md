# AGENTS.md

FileBrowser Quantum 的 NSH 客户端：TSX 界面 + 一个 Rust 原生模块（`ext/fbq-downloader`）。本文件约定代理在本仓库的工作方式。**界面与动效的规范是 `DESIGN.md`，任何界面改动都必须符合它**；下面是它的执行版，不替代原文。

## 1. 权威来源

| 主题 | 以谁为准 |
| --- | --- |
| 设计系统、主题 token、组件层级、动效清单 | `DESIGN.md`（强制） |
| 组件与类型的实际名称、签名 | `src/ui/index.ts`、`src/ui/*.tsx`、`src/types.ts`、`.nsh/types/` |
| 功能范围、常用命令 | `README.md` |
| NSH 框架 API | `.nsh/types/nsh/*.d.ts`（nsh 生成，最准）；官方指南：[设计指南](https://nsh.dev/zh-CN/docs/design-guides/)、[编码指南](https://nsh.dev/zh-CN/docs/coding-guides/) |

- 规则以 `DESIGN.md` 为准，组件名与签名以代码为准。两者对不上时按代码写，并在回复里指出差异；是否改 `DESIGN.md` 由用户决定。
- 用户在对话里的要求优先于本文件。

## 2. 目录结构

```
App.tsx                 入口：mount(App)，只组合根视图（初始化 / 登录 / 浏览）
App.test.tsx            端到端测试（nsh/test）：mock 网络 + 一套 live 集成
nsh.json                应用元数据、theme 引用、fileTypes、nshm 依赖
nsh.lock                nshm 版本锁定
theme.json              语义颜色与圆角 token（light / dark）
src/
  ui/                   应用风格组件层：唯一封装 nsh/base 的地方
  screens/              页面：LoginScreen、BrowserScreen
  components/           领域组件：PreviewModal、FolderPickerModal、ShareModal、
                        ShareUploadModal、InputDialog、DownloadsModal、
                        UploadsView、DownloadsView、SettingsView
  store.ts              全局状态：signal 私有，导出读取函数与修改函数
  api.ts                FileBrowser Quantum HTTP 客户端（ApiError）
  downloads.ts          应用内下载任务（原生 Downloader）
  uploads.ts            上传任务
  storage.ts            Storage 持久化（键前缀 fbq.*.v1）
  utils.ts              纯函数（路径、格式化、排序、分类）
  types.ts              领域类型
ext/fbq-downloader/     Rust 原生模块（nshm 路径依赖）
.nsh/  target/          nsh 生成物，已 gitignore
```

## 3. 常用命令

```bash
nsh check                  # TypeScript 类型检查（--format json 输出机器可读诊断）
nsh test                   # 无头运行全部 *.test.ts(x)
nsh test src/utils.test.ts # 只跑指定文件；--filter <子串> 按名称筛选
nsh run --target android   # 在已连接的 Android 设备/模拟器上热重载运行
nsh package --target android
```

- `ext/fbq-downloader` 依赖 `nsh-core = "0.11.1"`；`nsh` CLI 用同系列的 0.11.x（`nsh --version` 确认）。升级 nsh 时两边一起看。
- `App.test.tsx` 的 `Live Integration` 套件用 `network: "live"` 直连 `192.168.3.10:8080`，会在真实服务器上建目录和文件再清理。跑测试前先征得用户同意，并说明是否包含 live 套件。

## 4. 设计规则（`DESIGN.md` 执行版）

### 4.1 颜色与圆角

- 表现层代码不写原始颜色字面量（`#rrggbb`、`rgb()`、`rgba()`、`hsl()`），也不用 Tailwind 调色板类（`bg-black`、`text-white`、`bg-amber-500` …）。唯一例外是 `src/ui/Icon.tsx` 里图标 SVG 源的 `stroke="black"` / `fill="black"`：它是 `tintColor` 着色前的占位色。
- 颜色只用 `theme.json` 的语义角色（完整列表见该文件）：`bg-background` `text-foreground` `bg-card` `text-card-foreground` `bg-popover` `text-popover-foreground` `bg-muted` `text-muted-foreground` `border-border` `border-input` `outline-ring` `bg-primary` `text-primary-foreground` `bg-secondary` `text-secondary-foreground` `bg-accent` `text-accent-foreground` `bg-destructive` `text-destructive-foreground` `bg-warning` `bg-success` `bg-scrim` `bg-media-surface` `text-media-foreground` `bg-media-control` `bg-media-control-active` `border-media-border` `bg-category-folder` … `bg-category-other`。
- 半透明用 token 透明度（`bg-primary/10`、`bg-muted/35`、`border-border/60`），不要换算成具体颜色。
- 圆角只用 `rounded-(--radius-sm)` / `rounded-(--radius)` / `rounded-(--radius-lg)` / `rounded-(--radius-xl)`，胶囊用 `rounded-full`；不写 `rounded-lg` 这类 Tailwind 固定档位。
- 需要新颜色角色时，先在 `theme.json` 的 `light` 和 `dark` 同时补齐再用；只改一处等于只改一套主题。

### 4.2 组件

- 页面和功能组件从 `../ui` 导入风格组件，不直接 `import ... from "nsh/base"`，也不在页面里手写按钮、输入框、开关、对话框、Sheet 的样式。`nsh/base` 只在 `src/ui/` 里封装。
- 组件只接受 `variant` / `size` / 状态 / slot；调用方只传这些和布局类（`flex-1`、`w-full`、`mt-1`），不传颜色、圆角。
- 缺组件或变体：先在 `src/ui/` 补并从 `src/ui/index.ts` 导出，再由页面使用。
- 现有组件以 `src/ui/index.ts` 为准：`Icon`、`Button`、`IconButton`、`TextInput`、`Textarea`、`Field`、`Switch`、`Checkbox`、`SegmentedTabs`、`BottomNavBar`、`ModalDialog`、`DialogHeader`、`BottomSheet`、`SheetActionItem`、`confirmAction`、`Toaster` / `showToast`、`Card`、`Banner`、`Badge`、`EmptyState`、`PressableRow`、`SelectableCard`、`SectionHeading`、`Separator`、`CategoryThumbnail`、`UiGalleryModal`。
- `DESIGN.md` 里的 `ListRow` / `CategoryAvatar` 在代码中是 `PressableRow` / `CategoryThumbnail`；`Button` 另有 `media` variant。
- 图标只用 `<Icon name="…" />`（Lucide 风格 SVG，`tintColor` 取 token）。新图标把路径加进 `src/ui/Icon.tsx` 的 `ICON_PATHS`；不用文字字符或 emoji 充当图标。
- 确认框：两选项用 `confirmAction`（文案见 4.4）。已知偏离：`src/components/DownloadsView.tsx` 和 `DownloadsModal.tsx` 直接调用 `nsh/base` 的 `AlertDialog.show`，因为需要"取消 / 仅删记录 / 删除记录和文件"三选一。再有三选项需求时先扩展 `src/ui/`，不要在页面里新增 `nsh/base` 导入。

### 4.3 动效

- 时长与过渡复用 `src/ui/motion.ts`：`MOTION`（`instant` 120 / `fast` 180 / `base` 240 / `slow` 360 / `scrollFadingEdge` 12）和 `BUTTON_MOTION_CLASS`、`ICON_BUTTON_MOTION_CLASS`、`ROW_MOTION_CLASS`、`FOCUS_RING_CLASS`。
- 页面里就地写过渡时只用现有写法 `transition-colors duration-150 motion-reduce:transition-none`，不引入新的时长档位。
- 按钮按下缩放 0.97、图标按钮 0.95；列表行和网格卡片只换色、不缩放。
- Sheet、Dialog、Tabs 指示器、Toast 用 `nsh/base` 原生过渡，不自己造动画。
- 自定义过渡必须带 `motion-reduce:` 降级；高频列表条目不做无故动画；错误提示原地出现，不抖动。
- 新增的状态变化不在 `DESIGN.md` 的动效清单里时，在回复里说明，并建议按同样表格补进 `DESIGN.md`。

### 4.4 触摸、字体、安全区、无障碍

- 可按压控件触摸区不小于 44×44pt / 48×48dp；视觉紧凑的控件用 `hitSlop` 扩展。
- 文字不小于 `text-xs`，正文 `text-sm` / `text-base`；控件用 `min-h-*` 加内边距，不写死高度裁切文案。
- 页面与全屏弹窗避让安全区和软键盘：顶部 `pt-[env(safe-area-inset-top)]`，Sheet 底部 `pb-[env(safe-area-inset-bottom)]`，键盘用 `Math.max(safeArea().bottom, keyboardFrame().height)`（见 `LoginScreen`、`BrowserScreen`、`ModalDialog`）。
- `IconButton` 必须给 `accessibilityLabel`；对话框和 Sheet 给 `accessibilityLabel`；标题用 `role="header"`；异步提交用 `busy`，不可逆操作用 `variant="danger"` 或 `tone="destructive"`。
- 确认文案结果导向：标题点名对象与动作（`删除「notes.txt」？`），主按钮写结果动词（`删除`、`放弃修改`），取消统一 `取消`；会打开后续对话框或 Sheet 的菜单项标签以 `…` 结尾。

## 5. 代码约定

- 响应式是 Solid 模型：组件函数体只运行一次，signal 跨更新存活；持久状态在组件函数体里创建一次，不在绑定或事件处理函数里创建；同一不变量的多个 signal 用 `batch` 一起写。
- 状态归属：领域状态在 `src/store.ts`、`downloads.ts`、`uploads.ts`（signal 私有，只导出读取函数和修改函数）；视图临时状态是组件里的 signal；跨组件通过 props 传 getter（`() => value`）和回调，不直接写别的页面的状态。
- `App.tsx` 只组合，不放页面逻辑。
- 导入来源：`nsh`（原语、响应式、环境）、`nsh/base`（仅 `src/ui/`）、`nsh/mobile`（`BackHandler`、`Haptics`）、`nsh/desktop`（`Application`）、`fbq-downloader`（原生模块）、`nsh/test`（测试）。
- 网络走 `src/api.ts` 的 `FileBrowserClient`，鉴权用 `Authorization: Bearer` 请求头，不把 token 放进 URL；错误抛 `ApiError`。持久化走 `src/storage.ts`。
- 注释用英文 JSDoc，说明意图；用户可见文案用中文。
- 格式沿用现有风格：2 空格缩进、双引号、尾逗号。仓库没有 package.json、linter 或 formatter，不新增。

## 6. Rust 扩展 `ext/fbq-downloader`

- 独立 Cargo 包（edition 2024），通过 `nsh.json` 的 `dependencies` 以路径依赖引入，版本记录在 `nsh.lock`。Android 目标额外依赖 `jni`、`ndk-context`、`nsh-platform-android`。
- 对外只暴露 `#[native_module("fbq-downloader")]` 注册的 `Downloader` 和 `LocalFiles`；TSX 侧 `import { Downloader, LocalFiles } from "fbq-downloader"`。
- `.nsh/types/fbq-downloader.d.ts` 由 nsh 从 Rust 源码生成，不手改；改了 Rust 公开签名就要同步核对 TSX 调用方（`src/downloads.ts`、`src/uploads.ts`、`src/store.ts`）。
- `ext/fbq-downloader/target/` 是构建产物，不提交、不手改。

## 7. 测试

- 框架是 `nsh/test`（`describe` / `test` / `expect` / `open`），文件放在被测代码旁：`App.test.tsx`（端到端，`open("./App.tsx", { platform: "android", network: {…} })` mock HTTP）、`src/utils.test.ts`（纯函数）。
- 端到端用 `testID` 或文本定位（`id:`、`text:`）；新增可交互控件时给稳定的 `testID`。
- 是否新增或运行测试先问用户。默认不写单元测试，优先扩展现有端到端用例；不把冒烟测试当验证手段。

## 8. 流程与自检

动手前：

1. 读 `DESIGN.md` 的对应章节，界面改动先在 `src/ui/` 找现成组件。
2. 用一两句话说清改哪些文件、改成什么样；需求模糊先问，不自行扩大范围。
3. 不动 `.nsh/`、`target/`、`nsh.lock`，不改 `nsh.json` 的 `id` / `version` / `build`，不新增依赖；这些都要用户明确要求。

界面改动完成后逐项检查：

- [ ] `src/` 与 `App.tsx` 里没有原始颜色字面量、色板类、固定圆角档位；新 token 在 `theme.json` 的 `light` / `dark` 都有。
- [ ] 页面没有新增 `nsh/base` 导入，没有手写控件样式；新组件或变体已进 `src/ui/` 并从 `index.ts` 导出。
- [ ] 图标是 `<Icon>`，不是字符或 emoji。
- [ ] 过渡复用 `motion.ts` 常量或现有 `duration-150` 写法，带 `motion-reduce` 降级；列表行不缩放。
- [ ] 触摸区、`min-h-*`、安全区与键盘避让、`accessibilityLabel` 到位。
- [ ] 能在设备上跑时，用设置页的「界面组件预览」（`UiGalleryModal`，入口 `testID="open-ui-gallery-btn"`）在浅色和深色下各看一遍。
- [ ] `nsh check` 通过；测试按用户同意的范围运行。
- [ ] 用户可见文案是中文，注释是英文；没有和对话轮次相关的表述。

## 9. Git

- 主分支 `master`。提交信息用 Conventional Commits，英文：`feat:` / `fix:` / `refactor:` 加简短描述。
- 推送远端、打包发布、改版本号之前先跟用户确认。
