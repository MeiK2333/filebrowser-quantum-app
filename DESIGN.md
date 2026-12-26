# FileBrowser Quantum 设计规范与动效清单

本文档记录 FileBrowser Quantum（NSH 客户端）的设计系统、主题 token、`src/ui/` 组件层级、无障碍基线及各屏幕与弹层的动效清单，遵循 [NSH 设计指南](https://nsh.dev/zh-CN/docs/design-guides/) 与 [NSH 编码指南](https://nsh.dev/zh-CN/docs/coding-guides/)。

组件名与 props 以 `src/ui/index.ts` 及各组件源文件为最终准绳；本文档与代码出现出入时先按代码写，并同步修订本文档。

## 1. 目标平台与形态

- **首要目标**：Android 移动端（遵循移动端触摸规范）；同时保持桌面窗口与硬件键盘可达性（`focus-visible` 焦点环、`keymap` 快捷键 `mod+f` 搜索 / `mod+r` 刷新 / `mod+s` 保存、`Escape` 与 `BackHandler` 逐层返回、桌面端 Toast 右下角排布）。
- **触摸目标**：可按压控件最小有效触摸区域不低于 44×44pt / 48×48dp。视觉紧凑的控件通过 `hitSlop` 扩展：
  - `Button` `size="sm"`：`min-h-9`（36pt）配默认 `hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}`。
  - `IconButton` `size="sm"`：`size-9`（36pt）配 `hitSlop={6}`；`md` 为 `size-11`（44pt）配 `hitSlop={2}`；`lg` 为 `size-12`（48pt）。
  - `SegmentedTabs` 的 `Tab`：`min-h-9` 配 `hitSlop={{ top: 6, bottom: 6 }}`（视觉上无外框底色的紧凑 Tab 也通过 `hitSlop` 扩展触摸热区）。
  - `Switch` / `Checkbox`：`hitSlop={8}`；`Select` 触发器与选项行均为 `min-h-11`（44pt，配内边距）；`Slider` 轨道容器 `min-h-12`（48pt）。
- **字体缩放**：阅读文字不小于 12pt（`text-xs`），正文 14–16pt（`text-sm` / `text-base`），标题 `text-base` / `text-lg` / `text-2xl`；按钮、输入框、列表行、菜单项使用 `min-h-*` 搭配内边距随字体缩放增长，不用固定高度裁切文案（`tall` 弹窗容器 `h-136 max-h-full` 属于面板外框高度，内部内容区用可滚动 `Scroll` 自适应）。
- **安全区域与软键盘**：代码使用 `nsh` 的 `safeArea()`、`keyboardFrame()` 与 CSS `env(safe-area-inset-*)`，**不使用** `env(keyboard-inset-height)`：
  - 页面（`LoginScreen`、`BrowserScreen`）：根容器 `pt-[env(safe-area-inset-top)]` + `style={{ paddingBottom: Math.max(safeArea().bottom, keyboardFrame().height) }}`；内部 `Scroll` 设 `keyboardShouldPersistTaps="handled"`。`BrowserScreen` 的底部内边距同时托高 `BottomNavBar`。
  - `ModalDialog`：`fullscreen` 面板自带 `pt-[env(safe-area-inset-top)]` 与底部 `Math.max(safeArea().bottom, kb)`；`modal` / `tall` 在键盘高度 `kb > 0` 时通过 `transform: translateY(-Math.round(kb / 2))` 上移面板避让键盘。
  - `BottomSheet` 与 `Select` 弹出层：`pb-[env(safe-area-inset-bottom)]`。
  - 对话框内自定义底部操作区（如 `SettingsView` 账号对话框）：`paddingBottom: Math.max(12, safeArea().bottom)`。

## 2. 主题 Token（`theme.json`）

表现层代码禁止出现原始十六进制 / RGB / RGBA / HSL 颜色字面量与 Tailwind 调色板类（如 `bg-amber-500`、`bg-black`、`text-white`）。唯一例外是 `src/ui/Icon.tsx` 生成 SVG 源时的占位色（`stroke="black"` 及个别路径的 `fill="black"`）：它们在运行时由 `Image` 的 `tintColor: token(color)` 着色。

`theme.json` 结构：`cssVars.theme` 存放圆角变量（全局一套），`cssVars.light` 与 `cssVars.dark` 存放颜色角色（新增颜色角色必须同时补齐 `light` 和 `dark` 两处）。

### 颜色语义角色

类名使用 Tailwind 语义前缀（`bg-*` / `text-*` / `border-*` / `outline-*`）；`Icon` 的 `color` prop 直接传 token 键名（`ColorTokenName`，如 `"primary"`、`"primary-foreground"`、`"muted-foreground"`），`token()` 自动解析当前浅色/深色值。

- **基础表面与文本**：`background` / `foreground`、`card` / `card-foreground`、`popover` / `popover-foreground`、`muted` / `muted-foreground`、`border`、`input`、`ring`。
- **交互与状态**：`primary` / `primary-foreground`、`secondary` / `secondary-foreground`、`accent` / `accent-foreground`、`destructive` / `destructive-foreground`、`warning` / `warning-foreground`、`success` / `success-foreground`。
- **遮罩与媒体表面**：`scrim`（半透明遮罩）、`media-surface`、`media-foreground`、`media-muted`、`media-control`、`media-control-active`、`media-border`。
- **文件分类语义角色**：`category-folder`、`category-image`、`category-video`、`category-audio`、`category-text`、`category-archive`、`category-pdf`、`category-other`。

### 用色约定

- 半透明层次使用 token 透明度修饰符（如 `bg-primary/10`、`bg-primary/15`、`bg-muted/35`、`bg-muted/60`、`border-border/60`、`text-warning` 配 `bg-warning/15`），不手写换算后的颜色。
- 页面布局容器（`View`、`Scroll`）可以使用语义 token 类做表面与分隔（如 `bg-background`、`bg-card`、`border-b border-border`）；按钮、输入框、开关、对话框、Sheet 等控件本身的视觉样式由 `src/ui/` 内部封装。
- 分类缩略图底色统一用 `bg-category-*/15` + `text-category-*`；图标默认 `foreground` 或按语义取 `muted-foreground` / `primary` / `destructive` / `success` / `warning`。

### 圆角尺度

只使用 token 圆角或胶囊圆角，禁止 `rounded-sm` / `rounded-md` / `rounded-lg` / `rounded-xl` 等 Tailwind 固定档位类：

| 类名 | 值（`cssVars.theme`） | 典型用途 |
| --- | --- | --- |
| `rounded-(--radius-sm)` | `0.5rem`（8pt） | `Badge`、小按钮（`sm`）、小图标按钮、`Checkbox` 指示器、`SegmentedTabs` segmented 项与指示器、`CategoryThumbnail` `sm`、趋势柱 |
| `rounded-(--radius)` | `0.75rem`（12pt） | `Button` `md`/`lg`、文本输入框、`PressableRow`、Sheet 菜单项、`Select` 触发器与选项、 segmented 外框、卡片内信息块、`Banner` boxed、Toast 桌面卡片、`CategoryThumbnail` `md` |
| `rounded-(--radius-lg)` | `1rem`（16pt） | `Card`、`ModalDialog` `modal`/`tall` 面板、`Select` 弹出面板、`CategoryThumbnail` `lg`、品牌/空态图标底块 |
| `rounded-t-(--radius-xl)` | 仅顶部 `1.5rem`（24pt） | `BottomSheet` 面板上边缘（专用 `rounded-t-*` 写法） |
| `rounded-full` | 胶囊 | 底部 Tab 外角标/计数胶囊、`Switch` 轨道与滑块、`Slider` 轨道与滑块、`pills` Tab 与指示器、`Toast` 移动端胶囊、Sheet 抓取条、视频播放角标、类型分布条 |

## 3. 应用 `src/ui/` 组件层

所有页面与功能组件从 `../ui`（根组件从 `./src/ui`）导入风格组件与 `nsh` 布局/原语组件（`View`、`Text`、`Scroll`、`List`、`Image`、`Video` 等），**不得**在 `src/ui/` 之外 `import ... from "nsh/base"`，也不得在页面中手写按钮、输入框、开关、对话框、Sheet 控件样式。`src/ui/` 内部文件之间用相对路径互相引用，`src/ui/index.ts` 统一对外导出。

调用方只传 `variant` / `size` / `tone` / 状态 prop / slot 以及纯布局类（如 `flex-1`、`w-full`、`mt-1`、`px-2`、`gap-2`），不向组件 `class` 传颜色或圆角类覆盖外观。

### 图标与按钮

- **`Icon`**（`Icon.tsx`）：
  - 24×24 Lucide 风格线性 SVG 路径表 `ICON_PATHS`（`strokeWidth=2`、圆角线帽与连接），编码为 `data:image/svg+xml,...` URI，经 `Image` + `tintColor: token(...)` 渲染，SVG 带内存缓存（`SVG_CACHE`）。
  - `size`：`"xs"`（12px）/ `"sm"`（14px）/ `"md"`（18px，默认）/ `"lg"`（22px）/ `"xl"`（32px）。
  - `color`：`ColorTokenName`（默认 `"foreground"`）；`fadeDuration={0}`；`accessibilityElementsHidden={true}`（可访问性标签由外层交互控件承担）。
  - 新图标必须把 SVG 内层元素加进 `ICON_PATHS`；严禁用文字字符（如 `×`、`▶`、`+`）或 emoji 充当图标。
- **`Button` / `IconButton`**（`Button.tsx`）：均基于 `nsh/base` `Button`。
  - `ButtonVariant`：`"primary"`、`"secondary"`（默认 `Button` variant）、`"outline"`、`"ghost"`（默认 `IconButton` variant）、`"danger"`、`"danger-soft"`、`"danger-ghost"`、`"media"`（媒体深色底上的半透明控件：`bg-media-control` / `active:bg-media-control-active` + `text-media-foreground`）。
  - `ButtonSize`：`"sm"` / `"md"`（默认）/ `"lg"`。尺寸规格：

    | Size | `Button` 容器类 | `Button` 字号 | `IconButton` 方框类 | 图标尺寸（`Button` 内 / `IconButton` 内） |
    | --- | --- | --- | --- | --- |
    | `sm` | `min-h-9 rounded-(--radius-sm) px-3 py-1.5 gap-1.5` | `text-xs` | `size-9 rounded-(--radius-sm)` | `sm` (14) / `sm` (14) |
    | `md` | `min-h-11 rounded-(--radius) px-4 py-2.5 gap-2` | `text-sm` | `size-11 rounded-(--radius)` | `sm` (14) / `md` (18) |
    | `lg` | `min-h-12 rounded-(--radius) px-5 py-3 gap-2` | `text-base` | `size-12 rounded-(--radius)` | `md` (18) / `lg` (22) |

  - 共同状态与无障碍 prop：`disabled`（附 `disabled:opacity-45`）、`busy`（透传原生忙碌语义，仅 `Button`）、`selected`（`secondary`/`outline`/`ghost` 有专门的选中底色与前景切换）、`expanded`、`hasPopup`、`accessibilityLabel`、`accessibilityHint`（仅 `Button`）、`hitSlop`、`testID`。
  - `Button` 内容 slot：`label`（`line-clamp-1` 单行省略）、`leadingIcon` / `trailingIcon`（图标颜色随 variant 与 selected 自动计算）或自定义 `children`。
  - **`IconButton` 专属**：`accessibilityLabel` 为必填 prop；`dimmed?: boolean` 仅叠加 `opacity-45` 视觉弱化而**不**设置 `disabled`、保留点击回调——专门用于权限不足的「+」入口（点击后弹权限说明 Toast），不要把这类按钮改成 `disabled`。
  - 动效：统一拼接 `FOCUS_RING_CLASS` 与 `BUTTON_MOTION_CLASS` / `ICON_BUTTON_MOTION_CLASS`。

### 表单与选择控件

- **`TextInput`**（`Input.tsx` 中的单行输入组件，组件名是 `TextInput` 不是 `Input`）：
  - `size`：`"sm"`（`min-h-10`）/ `"md"`（`min-h-11`，默认），均为 `rounded-(--radius)`、`text-sm`、`px-3`/`px-3.5`。
  - 边框状态：默认 `border-input focus:border-ring`；`invalid` 时 `border-destructive focus:border-destructive`；焦点外框 `focus:outline-2 focus:outline-offset-0 focus:outline-ring/25`；`disabled:opacity-50`。
  - 支持 `masked`、`readonly`、`disabled`、`keyboardType`、`autoCapitalize`、`autoCorrect`、`autoComplete`、`returnKeyType`、`autoFocus`、`selectTextOnFocus`、`placeholder`、`accessibilityLabel`、`onChange({ value })`、`onSubmit()`。
- **`Textarea`**：多行 `Input` 封装，`readonly`、`mono`（等宽字体 `font-mono`，用于代码/文本编辑）、`placeholder`、`accessibilityLabel`；固定 `autoCapitalize="none"`、`autoCorrect={false}`，基础类 `bg-background p-4 text-sm text-foreground`。
- **`Field`**：表单行容器，纵向排列 `label`（`text-xs font-medium text-muted-foreground`）与可选右侧 `trailing` 控件、中间 `children` 输入控件、底部 `error`（`text-xs text-destructive`，优先于 `description`）或 `description`（`text-xs text-muted-foreground`）。
- **`Switch`**：基于 `nsh/base` `Switch`，`checked`、`label`（`text-sm`）、`disabled`、`accessibilityLabel`（缺省取 `label`）、`hitSlop={8}`；轨道 `h-6 w-11 rounded-full bg-muted checked:bg-primary`，滑块 `size-5 rounded-full bg-background shadow-sm checked:translate-x-5`。
- **`Checkbox`**：基于 `nsh/base` `Checkbox`，支持 `indeterminate` 半选态（半选显示 `minus` 图标，全选显示 `check` 图标，`size="xs"`，`color="primary-foreground"`）、`label`、`disabled`、`accessibilityLabel`（缺省取 `label`）、`hitSlop={8}`；指示框 `size-5 rounded-(--radius-sm) border-2`。
- **`Select`**（`Select.tsx`）：基于 `nsh/base` `Select`（桌面弹出浮层、触屏底部 Sheet 由原生决定）。
  - props：`options: { value: string; label: string; disabled?: boolean }[]`、`value`、`accessibilityLabel`（必填）、`disabled`、`class`（布局宽度如 `w-24`）、`testID`（挂在触发器上）、`onChange(value: string)`（**回调参数直接是 `string`**，不是 `{ value }` 对象）。
  - 触发器 `trigger`：`min-h-11 rounded-(--radius) border border-input bg-background px-3.5 py-2.5`，文字 `text-sm font-medium` + `chevronDown` 图标（`muted-foreground`），复用 `FOCUS_RING_CLASS` 与 `ROW_MOTION_CLASS`。
  - 弹出层：`backdropClass="bg-scrim"`、`cover={false}`、`offset={4}`；`popupClass` 使用 `rounded-(--radius-lg) border border-border bg-popover p-1.5 pb-[env(safe-area-inset-bottom)]`；选项 `min-h-11 rounded-(--radius) px-3.5 py-2.5 text-sm`，聚焦 `focus:bg-accent focus:text-accent-foreground`、选中 `selected:font-semibold selected:text-primary`。
- **`Slider`**（`Slider.tsx`）：基于 `nsh/base` `Slider` 的单值滑块。
  - props：`value`、`min`（默认 0）、`max`（默认 100）、`step`（默认 1，`0` 表示连续值）、`disabled`、`accessibilityLabel`（必填）、`onChange({ value: number })` 与 `onChangeEnd({ value: number })`（`Number(e.value)` 归一化）。拖动进度预览用 `onChange`，提交 seek 用 `onChangeEnd`（见 `PreviewModal` 视频进度）。
  - 样式：轨道触摸区 `min-h-12 w-full justify-center`，底轨 `h-1.5 rounded-full bg-muted`，已选区间 `rounded-full bg-primary`，滑块 `size-5 rounded-full border-2 border-primary bg-background shadow-sm` + `FOCUS_RING_CLASS`。

### 导航与分段切换

- **`SegmentedTabs`**（`SegmentedTabs.tsx`）：基于 `nsh/base` `Tabs` / `Tab` 的分段或胶囊切换器，`variant?: "segmented" | "pills"`（默认 `"segmented"`）。
  - 两种 variant 的 `Tabs` 都用原生弹簧滑动 `indicatorClass`（自动遵守减少动态效果）：

    | variant | 外层结构 | 指示器 `indicatorClass` | 未选中 / 选中文字 | 适用场景 |
    | --- | --- | --- | --- | --- |
    | `segmented`（默认） | 无外框底色的 `Tabs`（`flex-row items-center rounded-(--radius)`） | `inset-y-0 rounded-(--radius-sm) bg-card shadow-xs` | `text-muted-foreground` / `group-selected:font-semibold group-selected:text-foreground` | 排序字段、设置外观、分享有效期、上传/下载状态筛选 |
    | `pills` | 横向 `Scroll`（`fadingEdgeLength={MOTION.scrollFadingEdge}`，`contentClass="px-3.5 py-1.5"`）包裹 `Tabs`（`gap-1.5`） | `inset-y-0 rounded-full bg-primary` | `text-secondary-foreground` / `group-selected:font-semibold group-selected:text-primary-foreground` | 首页与目录选择器的数据源切换条 |

  - `Tab` 公共属性：`selected`、`disabled`、`testID`、`hitSlop={{ top: 6, bottom: 6 }}`、`min-h-9 items-center justify-center` + `FOCUS_RING_CLASS` + `transition-colors duration-150 motion-reduce:transition-none` + `disabled:opacity-45`；`onPress` 只在切换到不同值时触发 `onChange({ value })`（与 `BottomNavBar` 支持重选不同）。
- **`BottomNavBar`**（`BottomNavBar.tsx`）：基于 `nsh/base` `Tabs` / `Tab` 的底部主导航。
  - 由调用方传 `items: BottomNavItem<T>[]`（`{ value, label, icon, badge?, testID? }`）、`value`、`accessibilityLabel`、`onChange({ value })`、`onReselect?({ value })`。当前应用固定 5 项：首页 / 上传（进行中角标）/ 下载（进行中角标）/ 统计 / 设置。
  - 外观：外层 `border-t border-border bg-card px-2 py-1.5`；`Tabs` 不设置 `indicatorClass`，`Tab` 为 `min-h-13 rounded-(--radius)`，`selected` 由 `props.value === item.value` 控制。
  - 激活态表达：激活项图标 `color="primary"`，非激活 `color="muted-foreground"`；标签文字统一 `text-xs font-medium text-muted-foreground`（靠图标着色与角标区分当前项）；进行中数量角标为图标右侧的 `bg-primary text-primary-foreground` 圆角胶囊（`>99` 显示 `99+`），并将无障碍标签拼为 `${label}，${count} 个进行中`。
  - 交互：点击非当前项触发 `onChange`；点击已选中项触发 `onReselect`（`BrowserScreen` 用它将设置子页重置回根页）。当首页、上传或下载页进入多选态时，`BottomNavBar` 整体由外层 `<If>` 隐藏，把底部空间让给批量操作栏。

### 弹层、确认与 Toast

- **`ModalDialog` / `DialogHeader`**（`Dialog.tsx`）：基于 `nsh/base` `Dialog`。
  - `ModalDialogVariant` 三档布局与默认过渡：

    | variant | 面板 `class` | 默认 `animation` | 遮罩 `backdropClass` | 当前使用方 |
    | --- | --- | --- | --- | --- |
    | `modal`（默认） | `m-auto w-11/12 max-w-sm max-h-full shrink rounded-(--radius-lg) border border-border bg-card shadow-lg overflow-hidden` | `"fade"` | `bg-scrim` | `InputDialog`（新建/重命名/压缩）、`SettingsView` 账号添加/编辑/连接对话框 |
    | `tall` | 同 `modal` 圆角/底色/边框，`max-w-md h-136 max-h-full` | `"slide"` | `bg-scrim` | `ShareModal`、`FolderPickerModal`、`ShareUploadModal` |
    | `fullscreen` | `flex-1 w-full h-full bg-background pt-[env(safe-area-inset-top)]` | `"slide"` | `bg-background`（不透明整页） | `PreviewModal`、`UiGalleryModal`（组件预览） |

  - 公共 props：`open`、`accessibilityLabel`（必填）、`animation?: "slide" | "fade" | "none"`、`closeOnEscape`（默认由原生处理，显式传 `false` 可禁用）、`closeOnBackdropPress`、`testID`、`onOpenChange({ open, reason })`、`onCancel()`（即使 `closeOnEscape` 为 `false` 也会回调 Escape/返回/遮罩取消，用于未保存修改守卫）。
  - `DialogHeader`：左侧 `role="header"` 标题（`text-base font-semibold text-card-foreground`）与可选 `subtitle`（`text-xs text-muted-foreground`），右侧可选 `IconButton`（`icon="close"`、`variant="ghost"`、`size="sm"`、`accessibilityLabel` 默认 `"关闭"`，传 `onClose` 才显示；支持 `closeTestID`）。底部带 `border-b border-border`。
- **`BottomSheet` / `SheetActionItem`**（`Sheet.tsx`）：基于 `nsh/base` `Sheet`。
  - `BottomSheet`：`side="bottom"`、`closeOnSwipe={true}`、`grabber={true}`，自定义抓取条 `h-1 w-10 rounded-full bg-muted-foreground/35`（外套 `py-2.5`），`backdropClass="bg-scrim"`。
  - **样式严格放在 `popupClass`**（`rounded-t-(--radius-xl) border-t border-border bg-card px-4 pt-1 pb-[env(safe-area-inset-bottom)] shadow-lg overflow-hidden`），绝不放在宿主占位用的 `class` 上，保证弹出的 Sheet 是不透明主题表面。`open`、`accessibilityLabel`、`onOpenChange({ open, reason })`、`testID` 受控。
  - `SheetActionItem`：Sheet 内标准菜单行（`min-h-12 rounded-(--radius) px-3 py-2.5`），左侧固定 `size-5` 图标槽（默认 `muted-foreground`，`tone="destructive"` 时 `destructive`），右侧 `flex-1 line-clamp-1 text-sm` 标签。`tone?: "default" | "destructive"`；`hover` / `active` 只换底色（destructive 用 `bg-destructive/10`、`bg-destructive/15`，普通用 `bg-muted`），过渡用 `ROW_MOTION_CLASS` + `FOCUS_RING_CLASS`。会打开后续对话框或 Sheet 的 `label` 以 `…` 结尾。
  - 应用内现有 Sheet：首页「新建与上传」菜单、「排序与显示」Sheet、单条目操作菜单；下载任务操作 Sheet；上传页「+」上传来源菜单。另外 `Select` 在触屏端的原生弹出形态也是底部面板。
- **`confirmAction` / `chooseAction`**（`AlertDialog.ts`）：基于 `nsh/base` `AlertDialog.show` 的原生确认/选择助手，页面不得自行调用 `AlertDialog.show`。
  - `confirmAction`（两选项确认）：
    - `ConfirmActionOptions`：`title`、`description?`、`confirmLabel`、`cancelLabel?`（默认 `"取消"`）、`destructive?`（决定 confirm 的 `role` 为 `"destructive"` 还是 `"default"`）。
    - 固定两个 action：`{ id: "cancel", role: "cancel" }` 与 `{ id: "confirm" }`；仅当 `result.action === "confirm"` 时 resolve `true`，取消返回 `false`。
  - `chooseAction`（多选一决策，适用于三选一确认）：
    - `ChooseActionOptions`：`title`、`description?`、`choices: readonly ActionChoice[]`（`ActionChoice` 为 `{ id, label, destructive? }`）、`cancelLabel?`（默认 `"取消"`）。
    - 自动在选项前追加 `{ id: "cancel", role: "cancel" }`；`choices` 限定 **1–2 个非取消选项**（超出范围抛错，保证加上取消后不超过 Android Alert 的 3 按钮上限），非破坏性选项 `role="default"`、`destructive` 选项 `role="destructive"`。
    - 返回被选中选项的 `choice.id`（`string`），取消或关闭未选时返回 `null`（非 `choices` 中的 `id` 也归一化为 `null`）。
    - 典型用例：`DownloadsView` 删除已完成且本地文件仍在的任务时传 `仅删记录`（默认 role）与 `删除记录和文件`（`destructive`）两个 choice；未完成单任务与批量删除直接用 `confirmAction`。
- **`Toaster` / `showToast` / `clearToasts`**（`Toast.tsx`）：非阻塞状态提示，基于 `nsh/base` 的 `ToastManager`、`ToastStack`、`Toast` 与 `nsh` `Overlay`（根组件 `App.tsx` 挂载一次 `<Toaster />`）。
  - `ToastTone`：`"default"`（`fileText` 图标，`primary` 色）/ `"success"`（`check`，`success` 色）/ `"warning"`（`lock`，`warning` 色）/ `"error"`（`close`，`destructive` 色，`Toast` 设 `role="alert"`，其余为 `role="status"`）。
  - `showToast(title, tone = "default", timeoutMs = 2800)`：默认停留 2800ms 后自动消失；`clearToasts()` 立即解散全部 Toast。
  - 管理器与排布参数：`ToastManager({ duration: MOTION.base, exitDuration: MOTION.fast, collapsedVisible: 3 })`（即 `duration: 240`、`exitDuration: 180`），渲染 `manager.visible(3)`（最多可见 3 条），每 60ms `advance(expanded())` 推进生命周期，展开时暂停自动消失计时；组件卸载时清理定时器并 `dismissAll()`。
  - 移动端与桌面自适应（`platform.desktop`）：

    | 维度 | 移动端 | 桌面端 |
    | --- | --- | --- |
    | 位置与宽度 | `placement="bottomCenter"`，底部居中 `w-full max-w-sm`，`paddingBottom: safeArea().bottom + 116`（避开底栏与批量栏） | `placement="bottomRight"`，右下角 `w-80`，`paddingBottom: 20` |
    | 容器形状 | `rounded-full px-4 py-2.5` 胶囊 | `rounded-(--radius) px-4 py-3` 卡片 |
    | 滑动关闭方向 | `swipeDirection="down"`（下滑关闭） | `swipeDirection="right"`（右滑关闭） |

  - 表面统一样式：`border border-border bg-popover shadow-lg`、前置状态图标 + `text-xs font-medium text-popover-foreground` 文字（`line-clamp-2`）；过渡类见动效章节。

### 容器、状态与列表组件（`Surface.tsx`）

| 组件 | 关键 props / variant | 设计规格 |
| --- | --- | --- |
| `Card` | `padding?: "none" \| "sm" \| "md" \| "lg"`（默认 `md` = `p-4`；`sm`=`p-3`、`lg`=`p-5`）；`surface?: "card" \| "subtle"`；`selected?: boolean`；`testID?: string` | `rounded-(--radius-lg) border` + 内置 `ROW_MOTION_CLASS`（换色过渡带 `motion-reduce`）；未选中按 `surface` 取 `card`（`bg-card border-border`）或 `subtle`（`bg-muted/35 border-border`）；`selected` 为真时用 `border-primary bg-primary/5` 覆盖表面色。多选卡片选中态统一传 `selected`，不向 `class` 传颜色类 |
| `Banner` | `tone?: "info" \| "destructive" \| "warning"`（默认 `info`）；`variant?: "boxed" \| "bar"`；`action?: JSX.Element` | `info` 用 `primary` 系，`warning` 用 `warning/40` 边框 + `warning/10` 底，`destructive` 用 `destructive/40` 边框 + `destructive/10` 底；`boxed`（默认）为 `rounded-(--radius) border px-3.5 py-2.5`，`bar` 为整宽 `border-b px-4 py-2.5`；`destructive` 设 `role="alert"`，其余 `role="status"`；文字 `text-xs font-medium` |
| `Badge` | `tone?: "neutral" \| "primary" \| "warning" \| "destructive" \| "success"`（默认 `neutral`） | `rounded-(--radius-sm) px-2 py-0.5`，文字 `text-xs font-medium`；底色为对应 token `/15` 透明度（`neutral` 为 `bg-muted text-muted-foreground`）。仅用于真实状态/分类，避免滥用 |
| `EmptyState` | `icon?`、`title`、`description?`、`action?` | 居中 `px-6 py-16 gap-3`；可选 `size-12 rounded-(--radius-lg) bg-muted` 图标块；标题 `text-sm font-medium`，说明 `text-xs text-muted-foreground` |
| `SectionHeading` | `title`、`trailing?` | `flex-row items-center justify-between`，标题带 `role="header"`、`text-xs font-semibold text-muted-foreground`；右侧可挂 trailing 操作（如按钮） |
| `Separator` | `class?`（布局间距如 `my-1`） | `h-px bg-border` 细分割线 |
| `PressableRow` | `onPress`（必填）、`onLongPress?`、`selected?`、`accessibilityLabel?`、`testID?`、`class?` | 基于 `View`（`role="button"`、`accessibilityState={{ selected }}`），统一 `rounded-(--radius)`、`hover:bg-muted/60 active:bg-muted`、`FOCUS_RING_CLASS` 与 `ROW_MOTION_CLASS`。`onPress` 与 `onLongPress` 挂在同一视图，供列表行点击进入/长按多选复用 |
| `SelectableCard` | `selected`（必填）、`variant?: "chip" \| "tile"`（默认 `chip`）、`class?` | `rounded-(--radius)` + `transition-colors duration-150 motion-reduce:transition-none`；未选中 `border border-border bg-card`；选中 `bg-primary/10 border-primary`（`chip` 为 `border`，`tile` 为 `border-2` 且 `overflow-hidden`）。`LoginScreen` 横向服务器卡片使用 `chip` |
| `CategoryThumbnail` | `category: FileCategory`、`name?`、`previewUrl?: string \| null`、`size?: ThumbnailSize`（`sm`/`md`/`lg`/`tile`，默认 `md`）、`testID?` | 有 `previewUrl` 且未加载失败时渲染 `Image`（`object-cover`、`bg-muted`、`fadeDuration={0}`，`onError` 记录失败 src 自动回退）；回退态为非文件夹且传了 `name` 时显示**大写扩展名文本**（`fileExtension(name).toUpperCase()`），否则显示分类 `Icon`（`CATEGORY_META` 固定映射：folder→`folder`、image→`image`、video→`video`、audio→`music`、text/pdf→`fileText`、archive→`fileArchive`、other→`file`）。视频在 `tile` 尺寸显示居中 `size-10` 圆形 `bg-scrim` 播放角标，其余尺寸显示右下角小圆播放角标 |

`CategoryThumbnail` 尺寸槽位：

| `ThumbnailSize` | 外框类 | 扩展名字号 | 图标尺寸 |
| --- | --- | --- | --- |
| `sm` | `size-9 rounded-(--radius-sm)` | `text-xs` | `md` (18px) |
| `md` | `size-11 rounded-(--radius)` | `text-xs` | `md` (18px) |
| `lg` | `size-20 rounded-(--radius-lg)` | `text-base` | `xl` (32px) |
| `tile` | `h-28 w-full`（横向铺满网格卡片） | `text-lg` | `xl` (32px) |

领域封装组件（放在 `src/components/` 而非 `src/ui/`，组合上述基础组件）：`ResourceThumbnail`（绑定 `src/thumbnails.ts` 的响应式缓存 URL，渲染 `CategoryThumbnail`）以及预览、分享、目录选择等业务弹窗。

### `UiGalleryModal`（内置界面组件预览）

`UiGalleryModal`（`UiGalleryModal.tsx`）是内置的组件预览全屏弹窗（`variant="fullscreen"`，`testID="ui-gallery-modal"`，关闭按钮 `testID="ui-gallery-close-btn"`，`title="界面组件预览"`）：

- **正式入口**：设置页根页入口卡片的最后一行「界面组件预览」（`PressableRow`，`testID="open-ui-gallery-btn"`，`palette` 图标，`accessibilityLabel="界面组件预览"`）。点击后由 `SettingsView` 内的 `uiGalleryOpen` 状态控制打开；Android 返回键由原生 `Dialog` 优先消费，只关闭预览弹窗并停留在设置根页（`SettingsView` 的 `section` 保持 `"root"`）。
- **已收录内容（覆盖全部核心 `src/ui` 组件类别）**：
  - 图标与按钮：`Icon`（`xs`/`sm`/`md`/`lg`/`xl` 5 档尺寸与 `primary`/`success`/`warning`/`destructive` 语义色）；`Button` 全部 8 种 variant（`primary`/`secondary`/`outline`/`ghost`/`danger-soft`/`danger-ghost`/`danger`，以及放在 `bg-media-surface` 深色条上的 `media`），尺寸 `sm`/`md`/`lg`，`disabled` 与 `busy` 态；`IconButton` 普通、`selected` 与 `dimmed`（点击弹权限提示 Toast）三态。
  - 表单与选择：`Field` 组合的 `TextInput`（正常与 `invalid` 错误态）、`Textarea`（`mono` 多行）、`Switch`、`Checkbox`（未选/半选/全选循环演示）；`SegmentedTabs` 的默认 `segmented` 与 `pills` 两种 variant；可交互 `Select`（含禁用选项）与 `Slider`。
  - 导航与容器：交互式 `BottomNavBar`（含 `badge` 角标与切换）、`PressableRow`（点击/长按 Toast 演示）、可点选切换的 `SelectableCard`（`chip`）以及并排的两个 `tile` 示例（`selected` 真/假，分别搭配带本地 `data:image/svg+xml` 预览图的视频缩略图与扩展名回退缩略图）、`Separator`。
  - 反馈、状态与弹层：`Badge` 5 种 tone、`Banner`（`info`/`warning`/`destructive` 与 `variant="bar"`）、4 种 tone 的 `showToast` 触发按钮、`confirmAction` 与 `chooseAction` 实时预览按钮、`BottomSheet` + `SheetActionItem`（普通 / `destructive` / `disabled` 三行）预览、`ModalDialog` `variant="modal"` 示例弹窗预览、`CategoryThumbnail`（`sm`/`md`/`lg` 尺寸、8 种分类回退、带预览图的视频角标缩略图）、`EmptyState`。
- **仍需在真实业务页面检查的界面**：`ModalDialog` `tall` 变体（`ShareModal`、`FolderPickerModal`、`ShareUploadModal`）、业务数据驱动的缩略图 Bearer 网络加载与失败重试、真实键盘弹出时的安全区/软键盘联动与桌面硬件键盘 `focus-visible` 表现。

## 4. 动效 Token 与过渡常量（`src/ui/motion.ts`）

`src/ui/motion.ts` 导出数值 token 与共享类字符串，二者都从 `src/ui/index.ts` 再导出。

### `MOTION` 数值表

| 键 | 值 | 单位与性质 | 当前实际用途 |
| --- | --- | --- | --- |
| `fast` | `180` | ms（时长） | `Toast.tsx` 中 `ToastManager` 的 `exitDuration: MOTION.fast`（Toast 退场协调毫秒数） |
| `base` | `240` | ms（时长） | `Toast.tsx` 中 `ToastManager` 的 `duration: MOTION.base`（Toast 入场与 ToastStack 排布弹簧协调毫秒数） |
| `scrollFadingEdge` | `12` | **pt（长度，非毫秒）** | 各 `Scroll` 的 `fadingEdgeLength={MOTION.scrollFadingEdge}`：边缘渐隐宽度，用于纵向滚动页（`LoginScreen`、设置、统计、各 `tall` 弹窗内容区、`PreviewModal` 元信息页、`UiGalleryModal`）与横向滚动条（数据源 `pills`、服务器卡片、面包屑、批量操作按钮行、下载批量工具行、Sheet 内菜单滚动区） |

- `MOTION` 中只保留**代码真实引用**的数值 token，不保留无消费方的参考数字档。原生 `Dialog`（`animation?: "slide" | "fade" | "none"`）与 `Sheet` 的进出动画时长由 `nsh/base` 原生控制（不暴露时长 prop），不设对应的 `MOTION` 数值。
- 按钮、行与表单控件的 CSS 过渡统一使用静态字面量 `duration-150`（150ms）。Tailwind 在构建期静态扫描源码字符串提取工具类，**禁止**用模板字符串把 `MOTION` 数值插值进类名（如 `` `duration-[${MOTION.base}ms]` `` 无法被扫描器识别）。

### 共享过渡与焦点环常量

| 常量 | 完整类字符串 | 用途 |
| --- | --- | --- |
| `BUTTON_MOTION_CLASS` | `transition-all duration-150 active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100` | `Button` 按下缩放 0.97、状态色/透明度过渡 |
| `ICON_BUTTON_MOTION_CLASS` | `transition-all duration-150 active:scale-[0.95] motion-reduce:transition-none motion-reduce:active:scale-100` | `IconButton` 按下缩放 0.95 |
| `ROW_MOTION_CLASS` | `transition-colors duration-150 motion-reduce:transition-none` | `Card`、`PressableRow`、`SheetActionItem`、`Select` 触发器、`SelectableCard` 等只换色不缩放的表面 |
| `FOCUS_RING_CLASS` | `focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring` | 键盘/指针焦点环（Button、IconButton、Tab、PressableRow、Select 触发器、Slider thumb 等） |

### 允许的内联过渡与 Toast 内部时长分工

- 页面与组件内部新增内联颜色过渡只用 `transition-colors duration-150 motion-reduce:transition-none`（如 `BrowserScreen` 列表行选中底色 `bg-background` ↔ `bg-primary/10`），不引入新时长档位，不省略 `motion-reduce:transition-none`。
- `src/ui/` 现有控件内部的固定过渡写法（封装在组件内，不在页面复制，均带 `motion-reduce:transition-none`）：`Switch` 轨道 `transition-colors duration-150`、滑块 `transition-transform duration-150`；`Checkbox` 指示框、`BottomNavBar` `Tab`、`TextInput` 焦点/边框均为 `transition-colors duration-150 motion-reduce:transition-none`。
- `Toast.tsx` 内的三个时间数值各司其职、仅限 `Toast.tsx` 内部使用：`Toast` 元素自身的透明度/位移过渡用 `transition-all duration-200 motion-reduce:transition-none`；外层 `ToastManager` 用 `MOTION.base`（240ms）协调 `ToastStack` 入场与排布弹簧、用 `MOTION.fast`（180ms）作为 `exitDuration` 结束挂载。不要把 `duration-200` 扩散到页面其他元素。

### 缩放、图片渐入与原生动画边界

- **缩放只允许出现在按钮上**：`Button` 0.97、`IconButton` 0.95（含媒体上的 `variant="media"` 按钮与图标按钮）。列表行、网格卡片、Tab、菜单项、进度条一律不缩放，避免列表与版面抖动。
- **`Image` 渐入（`fadeDuration`）**：
  - `Icon` 与 `CategoryThumbnail` 显式设置 `fadeDuration={0}`，避免图标或缩略图在滚动/切换时出现渐闪。
  - `PreviewModal` 大图 `<Image>` 未设置 `fadeDuration`，沿用平台默认（Android 300ms、iOS 0ms，见 `.nsh/types/nsh/types.d.ts`）；切换上一张/下一张时直接替换 `src`（键控状态重置 `imageError`），不叠加自定义 CSS 动画。
- **原生过渡交给 `nsh/base`**：`ModalDialog`（`slide`/`fade`）、`BottomSheet`（滑入滑出 + 遮罩淡入淡出 + 手势跟手回弹与关闭）、`SegmentedTabs` 指示器（原生弹簧 `indicatorClass`）、`Select` 弹出层、`ToastStack` 排布与 `confirmAction` 的原生 `AlertDialog` 均使用原生实现，原生侧自动遵守系统减少动态效果设置，不自造平行 CSS 动画。
- **高频列表与数据可视化不做过渡**：`List` / `Each` 条目刷新、进度条宽度（上传/下载）、统计趋势柱高与类型分布条宽只通过数据或 `style` 百分比即时更新，不写 `transition-[width]`、不做数值补间动画；错误提示与 `Banner` 原地出现，不做抖动动画。

## 5. 无障碍、确认与文案规范

- **可访问性标签与角色**：
  - `IconButton` 必须提供语义明确的 `accessibilityLabel`（如 `"搜索文件"`、`"关闭"`）；图标本身对读屏隐藏。
  - `ModalDialog`、`BottomSheet`、`SegmentedTabs`、`BottomNavBar`、`Select`、`Slider` 均需 `accessibilityLabel`；无可见 `Field` 标签的 `TextInput`/`Textarea` 也提供 `accessibilityLabel`。
  - 页面/区块标题使用 `role="header"`（`DialogHeader`、页面标题、`SectionHeading`、Sheet 内标题）；列表行可用 `PressableRow`（自带 `role="button"` 与 `accessibilityState.selected`），下拉选项/分段项用原生 `Tab`/`Select` 的 `selected` 状态。
  - 异步提交按钮传 `busy` 并同步 `disabled`（如 `busy={connecting()}`），错误横幅用 `Banner tone="destructive"`（自动带 `role="alert"`）。
- **不可逆与权限态**：
  - 不可逆删除使用 `Button` `variant="danger"`（批量栏主删除按钮）或 `SheetActionItem` `tone="destructive"` / `Button` `variant="danger-soft"`、`"danger-ghost"`；一律先经 `confirmAction`（`destructive: true`）确认，涉及「仅删记录 / 同时删文件」等多种删除范围时用 `chooseAction`（`choices` 中标明破坏性的选项设 `destructive: true`）。
  - 权限不足时的「+」入口（首页 `top-create-btn`、上传页 `uploads-add-btn`）使用 `IconButton` 的 `dimmed` 属性保持可点击并弹 `warning` Toast，不用 `disabled` 屏蔽说明；批量栏内其他权限受限动作（移动/复制/压缩/删除）用 `disabled`。
- **结果导向确认文案**：
  - 标题点名对象与动作：`删除「notes.txt」？`、`删除账号「我的 NAS」？`；`description` 只补充标题未说明的后果或范围（如 `此操作无法撤销，项目将从服务器永久移除。`），不重复标题。
  - 主按钮写结果动词：`删除`、`放弃修改`、`创建`、`重命名`；不写笼统的「确定」（输入对话框默认兜底文案除外，实际调用方均传具体动词）。
  - 取消按钮默认统一 `取消`；仅在与结果动词形成明确对照的场景使用上下文取消文案，如未保存守卫中「放弃修改」配 `cancelLabel: "继续编辑"`。
  - `SheetActionItem` 及菜单按钮标签：若点击后还会打开后续输入对话框、目录选择器或确认流程，标签末尾加省略号 `…`（如 `重命名…`、`移动到…`、`分享链接…`、`新建文件夹…`、`删除…`）；立即执行的动作不加 `…`（如 `解压到当前目录`、`打包下载 (ZIP)`）。

## 6. 各屏幕与弹层动效清单

表中「减少动态效果下」一栏：凡由 `nsh/base` 原生组件驱动的过渡（`Tabs` 指示器、`Dialog`、`Sheet`、`ToastStack` 生命周期、`AlertDialog`、`Select` 弹出）均遵循系统减少动态效果设置；自定义类过渡依靠 `motion-reduce:` 降级，表中逐项列出实际降级表现。

### 1. 登录页（`LoginScreen`）

| 状态变化 | 工具与 Token | 减少动态效果下 |
| --- | --- | --- |
| 连接按钮、显示密码、添加/移除服务器按钮按下与悬停 | `Button` / `IconButton` 内部 `BUTTON_MOTION_CLASS` / `ICON_BUTTON_MOTION_CLASS`（0.97 / 0.95 缩放 + `duration-150`） | `motion-reduce:active:scale-100 motion-reduce:transition-none`，缩放与过渡立即到位 |
| 已保存服务器 `SelectableCard` 选中切换 | `SelectableCard` 的 `transition-colors duration-150` 切换 `border-primary bg-primary/10` 与默认描边 | `motion-reduce:transition-none`，即时切换 |
| 横向服务器卡片列表与纵向表单滚动 | `Scroll` `fadingEdgeLength={MOTION.scrollFadingEdge}`（12pt 边缘渐隐） | 渐隐遮罩为静态边缘效果，无位移动画 |
| 「记住密码」开关切换 | `Switch` 内部轨道 `transition-colors duration-150`、滑块 `transition-transform duration-150` | 两者均带 `motion-reduce:transition-none`，立即到位 |
| 密码显示/隐藏切换 | `Button` `variant="ghost"` 的 `label`（显示/隐藏）与 `leadingIcon`（`eye`/`eyeOff`）直接切换，内部按钮过渡仅作用于颜色 | 文案与图标即时替换，无图标旋转或交叉淡化 |
| 二步验证码区域展开/收起 | `<If when={showOtpField()}>` 条件渲染 `Field` + `TextInput`，由右侧「二步验证码 / 收起验证码」`Button` 触发 | 即时挂载/卸载，无高度展开补间 |
| 待接收分享文件提示、登录错误提示出现/消失 | `<If>` 条件挂载 `Banner`（`tone="info"` 或 `"destructive"`）原地展示在表单/标题下方 | 即时显示/隐藏，无抖动或滑入位移 |
| 键盘弹出与收起 | 根容器 `paddingBottom: Math.max(safeArea().bottom, keyboardFrame().height)` 随键盘帧更新，`Scroll` `keyboardShouldPersistTaps="handled"` | 系统键盘自身动画，页面不额外加位移过渡 |

### 2. 文件浏览主屏（`BrowserScreen`）

| 状态变化 | 工具与 Token | 减少动态效果下 |
| --- | --- | --- |
| 底部五个主标签切换 | `BottomNavBar` 点击触发 `switchTab`；各标签页内容用 `<If when={activeTab() === ...}>` 条件挂载；激活图标颜色 `primary` / `muted-foreground` 切换，`Tab` 有 `duration-150` 颜色过渡 | 标签内容页即时切换，无页面间滑动或淡入淡出；图标颜色即时变化 |
| 上传/下载角标增减 | `<If when={badgeCount() > 0}>` 控制角标 `View` 挂载，`badgeCount()` 文本即时更新 | 即时出现/消失/改数字 |
| 重复点击「设置」底部标签 | `onReselect` 递增 `settingsEpoch`，经 `<Each of={[settingsEpoch()]}>` 重挂载 `SettingsView` 回到根页 | 即时重置，无回退动画 |
| 工具栏按钮（「+」、搜索、视图切换、排序与显示）与面包屑按钮 | `Button` 0.97 / `IconButton` 0.95 缩放类；`selected` 状态切换 `outline`/`ghost`/`secondary` 高亮色；无写权限时 `+` 用 `dimmed` 透明度 | `motion-reduce:active:scale-100 motion-reduce:transition-none`；`dimmed` 透明度即时变化 |
| 数据源切换（多数据源时） | `SegmentedTabs variant="pills"`：原生弹簧 `indicatorClass="inset-y-0 rounded-full bg-primary"` + `Tab` `duration-150` 颜色过渡 + 外层 `Scroll` `fadingEdgeLength={12}` | 指示器由 `Tabs` 原生遵守减少动态效果立即到位；文字颜色 `motion-reduce` 即时切换 |
| 搜索栏展开/收起与搜索结果切换 | 顶栏搜索按钮 `selected={searchOpen()}`；搜索栏 `<If when={searchOpen()}>`、面包屑 `<If when={!searchOpen()}>`、搜索结果视图与文件列表 `<If>` 条件切换 | 即时显示/隐藏，无下拉展开动画 |
| 列表 / 网格视图切换、下拉刷新 | `<If when={preferences().viewMode === "list"}>` 切换 `List` 结构；`List` 原生 `refreshing` / `onRefresh` 下拉指示器（同时 `clearThumbnailFailures()`） | 视图结构即时替换；刷新用原生指示器，无自定义旋转/补间 |
| 列表行 / 网格卡片按下、长按进入多选与选中态 | `PressableRow` `ROW_MOTION_CLASS`（`hover:bg-muted/60 active:bg-muted`）+ 列表行外层 `transition-colors duration-150 motion-reduce:transition-none` 切换 `bg-primary/10`；`Checkbox` 指示框 `duration-150` 换色；长按触发 `Haptics.selection()` 震动反馈 | 仅颜色切换并带 `motion-reduce:transition-none`，行与网格卡片不缩放；震动反馈不受影响 |
| 缩略图加载完成与失败回退 | `CategoryThumbnail` 内 `Image` 显式 `fadeDuration={0}` 直接显示；失败时 `<If>` 切换到扩展名/图标回退层；视频播放角标 `<If>` 叠加 | 零渐入时长、即时替换，无闪烁 |
| 进入/退出首页多选（批量操作栏替换底部导航栏） | `<If when={selectMode()}>` 挂载底部 `batch-action-bar`（含半选 `Checkbox` 与横向 `Scroll` 按钮行），同一条件同时隐藏外层 `BottomNavBar` | 底部区域原地即时替换，无底部上滑/下滑过渡 |
| 底部 Sheet 打开与关闭（新建与上传、排序与显示、条目操作、下载/上传操作菜单） | `BottomSheet`（原生 `Sheet`）滑入滑出 + `bg-scrim` 遮罩淡入淡出 + 手势跟手关闭（`closeOnSwipe`）+ `grabber` 拖拽条；内部 `SheetActionItem` 仅 `ROW_MOTION_CLASS` 换色 | Sheet 与遮罩使用原生过渡并自动遵守减少动态效果；菜单行颜色即时切换 |
| 排序字段与隐藏文件设置变更（在排序 Sheet 内） | `SegmentedTabs` 默认 `segmented` 原生 `indicatorClass`（`bg-card`）弹簧滑动；`Switch` 轨道/滑块 `duration-150` 过渡 | `Tabs` 原生减少动态效果；`Switch` 带 `motion-reduce:transition-none` 立即到位 |
| `InputDialog` 与账号类对话框打开/关闭 | `ModalDialog variant="modal"` 原生 `animation="fade"` + `bg-scrim`；键盘弹出时 `modal` 面板按 `translateY(-kb/2)` 上移 | `Dialog` 原生减少动态效果；按钮 `busy`/`disabled` 状态即时反馈 |
| 目录选择、分享链接、外部分享上传弹窗 | `ModalDialog variant="tall"` 原生 `animation="slide"`；内部 `Switch`（覆盖开关）、`SegmentedTabs`（数据源/有效期）原生过渡 | `Dialog` 与内部原生控件各自遵守减少动态效果 |
| 确认提示框 | `confirmAction` / `chooseAction` → `nsh/base` `AlertDialog.show` 平台原生确认弹窗过渡 | 原生 AlertDialog 系统行为 |
| `Select` 下拉选择（如下载并发数） | 触发器 `ROW_MOTION_CLASS`；弹出层由 `nsh/base` `Select` 原生打开/关闭（桌面浮层 `rounded-(--radius-lg)` / 触屏底部 Sheet） | 触发器颜色即时切换；弹出层遵循原生减少动态效果 |
| 操作结果 Toast（`showToast`） | `Toaster` 内 `ToastStack` 原生弹簧排布（`ToastManager` `duration: 240`）+ `Toast` `transition-all duration-200 motion-reduce:transition-none` + `startingClass="opacity-0 translate-y-3"` / `endingClass="opacity-0 scale-95"`；`swipingClass="transition-none"` 手势直接跟随，下滑（移动端）或右滑（桌面）关闭；`exitDuration: 180` 后卸载 | `motion-reduce:transition-none` 与 `Toast` 原生生命周期配合，即时出现/消失；堆叠位移由原生 `ToastStack` 处理 |

### 3. 文件预览与编辑（`PreviewModal`）

| 状态变化 | 工具与 Token | 减少动态效果下 |
| --- | --- | --- |
| 预览弹窗进入/关闭 | `ModalDialog variant="fullscreen"`（默认 `animation="slide"`），遮罩与面板底色 `bg-background`；无脏数据时 `closeOnEscape` 允许返回关闭 | `Dialog` 原生减少动态效果即时切换 |
| 顶部返回与下载/外部打开按钮 | `IconButton` 按下缩放 `0.95`（`ICON_BUTTON_MOTION_CLASS`） | `motion-reduce:active:scale-100 motion-reduce:transition-none` |
| 图片上一张/下一张切换与加载失败重试 | 直接更新目标 `item` 替换 `src`，重置 `imageError`；`<Image>` 未设 `fadeDuration`（沿用平台默认：Android 300ms / iOS 0ms）；失败时 `<If>` 原地切换为错误文案 + `variant="media"` 重试按钮；底部切换栏 `bg-media-surface` + `border-media-border` | 平台图片加载默认行为，无自定义位移动画；错误提示即时替换 |
| 视频播放/暂停、进度拖动与 seek | 底部控制栏 `variant="media"` 的 `IconButton` 按下缩放 `0.95`，`play`/`pause` 图标即时互换；`Slider`（`step={0}` 连续）拖动中 `onChange` 实时更新 `videoTime` 与滑块位置（`videoScrubbing` 防止播放器进度回调回写抖动），松手 `onChangeEnd` 调 `seek` | 滑块位置随手势即时更新；图标切换无补间；按钮 `motion-reduce` 不缩放 |
| 视频 `ctts` 兼容回退加载 | 播放报错后 `<If when={videoFallbackLoading() && !mediaError()}>` 用静态文本「正在加载兼容视频…」替换 `<Video>` 区域，准备完成后 `<If>` 切回 `src={fileUrl}` 的 `<Video>`（`videoPlaying` 置 `true`） | 纯 `<If>` 条件替换，无旋转 loading 动画或淡入补间 |
| 音频播放/暂停与 ±10 秒快进快退 | 播放按钮 `Button variant="primary" size="lg"`（`pause`/`play` 图标 + `暂停`/`播放` 文案），快退/快进 `Button variant="secondary"` 配 `rotateCcw`/`rotateCw` 图标；统一 `BUTTON_MOTION_CLASS` 0.97 缩放；时间文本 `tabular-nums` 即时刷新 | `motion-reduce:active:scale-100 motion-reduce:transition-none`；文案/图标/时间即时更新 |
| 文本编辑保存状态（`保存` ↔ `已保存` ↔ `保存中…`） | 顶部 `Button variant="primary" size="sm"` 根据 `saving()` / `isDirty()` 切换 `label`、`busy` 与 `disabled`；保存失败 `Banner tone="destructive"` 原地 `<If>` 出现 | 状态即时反馈，无文字抖动或闪烁动画 |
| 未保存修改关闭守卫 | `requestClose` 先 `await confirmAction({ title: "放弃未保存的修改？", confirmLabel: "放弃修改", cancelLabel: "继续编辑", destructive: true })`；确认后先 `stopPlayback()` 再关闭弹窗；`closeOnEscape={!isDirty()}` + `onCancel` 拦截返回/Escape | 原生 `AlertDialog` 系统过渡，无额外动画 |
| 关闭预览时的媒体停止 | 关闭 `onOpenChange(false)` 或确认退出时调用 `stopPlayback()`：暂停并 `dispose()` `AudioPlayer`、将 `videoPlaying` 置 `false`（`Video` 的 `paused` 在 `props.target() === null` 或 `!videoPlaying()` 时为真） | 即时静音/停止，无淡出音频渐变 |
| 其他 / PDF / 压缩包文件信息页 | 纵向 `Scroll`（`fadingEdgeLength={MOTION.scrollFadingEdge}`）；「下载到应用内」「分享链接…」「分享文件到其他应用…」按钮 `Button` 0.97 动效；`fileShareBusy()` 时分享按钮显示「准备分享文件…」并 `busy`/`disabled`；关闭弹窗通过 `AbortController.abort()` 取消本次分享等待 | 按钮带 `motion-reduce` 降级；忙碌/文案即时切换 |

### 4. 上传任务视图（`UploadsView`）

| 状态变化 | 工具与 Token | 减少动态效果下 |
| --- | --- | --- |
| 状态筛选切换（全部/进行中/已完成/失败） | 顶栏 `SegmentedTabs`（默认 `segmented`）原生 `indicatorClass` 弹簧滑动 + `Tab` `duration-150` 颜色过渡；列表按筛选条件重算 | `Tabs` 原生遵守减少动态效果；列表即时替换，无条目交错入场动画 |
| 「+」上传来源按钮与底部来源 Sheet | `IconButton` `dimmed={!canCreate()}` + 权限 Toast；`BottomSheet`（`uploadMenuOpen`）原生滑入/滑出与遮罩淡入淡出 | Sheet 原生减少动态效果；`dimmed` 透明度即时 |
| 上传进度更新与进度条显隐 | 进度条容器 `<If when={task().status === "uploading"}>`（`h-1.5 rounded-full bg-muted`）与填充层 `style={{ width: "${progressPct()}%" }}`（`bg-primary`），随上传回调（约 100ms 节流）或原生进度轮询直接更新宽度；字节/百分比文本 `tabular-nums` 同步更新 | 无 CSS 宽度过渡、无平滑补间，宽度即时跳到新值；`<If>` 即时挂载/卸载进度条 |
| 任务状态徽标、缩略图与操作按钮变化 | `Badge`（排队中 `neutral`、上传中 `primary`、失败 `destructive`；完成无徽标）由 `<If>`/`statusBadgeMeta()` 即时切换；`UploadThumbnail` 复用 `CategoryThumbnail`（`fadeDuration={0}`，完成后图片走 Bearer 缩略图缓存）；重试图标按钮（`rotateCw`）与移除图标按钮（`trash`）按状态 `<If>` 出现，按下用 `IconButton` 0.95 缩放 | 徽标、缩略图与按钮即时出现/消失；图标按钮 `motion-reduce` 不缩放 |
| 长按进入多选与选中态 | 仅已完成/失败任务可选（`isSelectable`）；长按进入多选并显示 `Checkbox`，外层 `Card` 传 `selected={selectMode() && isSelected()}` 由组件内部切换 `border-primary bg-primary/5`（内置 `ROW_MOTION_CLASS` 换色过渡）；选中态信息行由 `PressableRow` 处理按压底色（同为 `ROW_MOTION_CLASS`） | 卡片边框/底色与列表行换色均通过 `motion-reduce:transition-none` 立即到位；不缩放卡片 |
| 底部多选操作栏出现与 `BottomNavBar` 隐藏 | 非多选时 `BottomNavBar` 显示；`selectMode()` 为真时 `<If>` 挂载批量操作栏（全选 `Checkbox` + 已选计数、取消、移除记录、按可重试数量控制禁用的「批量重试」） | 底部区域即时替换，无位移动画 |
| 上传完成/失败汇总 Toast 与失败原因 | 批次结束 `showToast`（成功 `success`、部分失败 `warning`）走 `Toaster` 既有 `duration-200` + 原生 `ToastStack` 弹簧；行内 `task.error` 文本 `<If>` 原地出现 | `motion-reduce` 下即时显示/消失，错误文案无抖动 |

### 5. 下载任务视图（`DownloadsView`）

| 状态变化 | 工具与 Token | 减少动态效果下 |
| --- | --- | --- |
| 状态筛选切换（全部/进行中/已完成/暂停/失败） | `SegmentedTabs`（默认 `segmented`）原生 `indicatorClass` 弹簧滑动 + `Tab` `duration-150` 颜色过渡；`filteredTasks()` 即时过滤 `List` | `Tabs` 原生减少动态效果；列表无条目补间 |
| 批量工具行（全部暂停 / 全部继续）显隐 | 非多选且存在进行中或可继续任务时 `<If>` 显示横向 `Scroll` 行（`fadingEdgeLength={MOTION.scrollFadingEdge}`）；按钮 `Button variant="secondary" size="sm"` 带 `pause`/`play` 图标，按下 0.97 缩放 | 按钮 `motion-reduce` 不缩放；行出现/消失即时 |
| 下载速度/进度文本与进度条更新 | 250ms 原生快照轮询驱动 `_tasks` signal 更新：`tabular-nums` 文本（已下载/总大小 · 速度/s）与进度条 `style` 宽度直接更新（无 CSS 宽度过渡） | 数值与宽度即时更新，无补间 |
| 单任务操作与行内状态按钮 | 暂停/继续/重试/取消 `Button`（0.97）与详情 `IconButton`（0.95）按 `task.status` `<If>` 切换；状态 `Badge` tone 即时切换 | 按钮 `motion-reduce` 降级；状态文案即时替换 |
| 长按多选与底部批量选择栏 | 进入 `selectMode()` 后 `Checkbox`（含半选态）换色，外层 `Card` 通过 `selected={isSelected()}` 切换 `border-primary bg-primary/5`（内置 `ROW_MOTION_CLASS` 过渡）；底部显示「已选 x / y 项」、取消、「仅删记录」、「删除记录和文件」，同时外层 `<If>` 隐藏 `BottomNavBar` | `Card` 与 `Checkbox` 颜色过渡带 `motion-reduce` 立即到位；底部区域原地即时替换，无滑动动画 |
| 任务操作 BottomSheet（应用内预览/外部打开/分享/暂停/取消/重新下载/删除…） | `BottomSheet` 原生滑入滑出与遮罩淡入淡出；内部 `SheetActionItem`（删除项 `tone="destructive"`）仅 `ROW_MOTION_CLASS` 换色 | `Sheet` 原生遵守减少动态效果；菜单行颜色即时切换 |
| 删除确认框 | 已完成且本地文件存在时经 `chooseAction` 三选一（`取消` / `仅删记录` / `删除记录和文件`）；其余单任务删除（`取消` / `删除`）与批量删除（`取消` / `仅删记录` 或 `删除记录和文件`）统一经 `confirmAction` 两选项确认；全部由 `src/ui/` 封装调用原生 `AlertDialog.show` | 原生 `AlertDialog` 系统过渡与减少动态效果行为 |
| 下载完成/失败自动 Toast | `downloads.ts` 轮询检测状态从 `queued`/`downloading` 变为 `completed`/`failed` 时调用 `showToast`（`success` / `error`），复用 `Toaster` 动效规格 | `motion-reduce` 即时提示，不抖动 |

### 6. 活动统计（`StatsView`）

| 状态变化 | 工具与 Token | 减少动态效果下 |
| --- | --- | --- |
| 统计时间范围切换（近 24 小时 / 近 7 天 / 近 30 天） | 顶栏 `SegmentedTabs`（默认 `segmented`）原生弹簧 `indicatorClass` + `Tab` `duration-150` 换色；选中后请求对应时间窗口与粒度（`hour` / `day`）数据 | `Tabs` 原生遵守减少动态效果；旧数据在请求完成前保持，响应到达后一次写入新数据 |
| 刷新 / 重试按钮按下与禁用 | 重试 `Button`（0.97）与页面操作按钮 `BUTTON_MOTION_CLASS` / `ICON_BUTTON_MOTION_CLASS` + `disabled:opacity-45` | `motion-reduce:active:scale-100 motion-reduce:transition-none`，颜色与透明度即时切换 |
| 加载中横幅与错误状态（403 无权限 / 404 不支持 / 通用错误）出现/消失 | `<If>` 条件切换加载 `Banner tone="info"`（`stats-loading`）与对应说明的 `EmptyState` + 重试 `Button`，在内容区同一位置原地展示（无抖动或位移过渡） | 即时显示/隐藏 |
| 概览计数与「全站记录 / 仅本人操作」徽标刷新 | 请求成功后 `batch` 一次性写入 summary/trend/recent signals；数值 `tabular-nums` 直接替换 | 即时切换数值 |
| 活动趋势柱形刷新 | 固定高度 `h-28 flex-row items-end` 容器内 `View` 柱条：`count > 0` 时 `bg-primary` 且 `style.height` 为 `max(8, round(count / max * 100))%`，零计数显示 `2` 高度 `bg-muted` 占位条；切换 `interval` 时柱数与底部时间刻度即时替换 | 柱高无高度/弹性补间动画，直接更新百分比 `style.height` |
| 类型分布比例条与计数刷新 | 填充条 `style.width` 为 `max(4, round(count / maxTypeCount * 100))%`（`bg-primary`），`h-1.5 rounded-full`；无记录时 `<If>` 切换为说明文案 | 比例条宽度即时更新，无宽度过渡 |
| 最近动态列表刷新 | `<Each of={recentItems()} key={(item) => item.id}>` 渲染 `Card` + 事件类型 `Badge`（语义 tone）+ 时间/标题/操作者与数据源文本；空列表 `<If>` 显示提示卡 | 列表项直接复用/替换，无逐项淡入或滑入动画 |
| 页面滚动 | 根内容 `Scroll` `fadingEdgeLength={MOTION.scrollFadingEdge}`（12pt 边缘渐隐） | 静态边缘渐隐，无位移动画 |

### 7. 设置页（`SettingsView`）

| 状态变化 | 工具与 Token | 减少动态效果下 |
| --- | --- | --- |
| 根页与账号/常规/下载子页之间切换 | `<Each of={[section()]} key={(s) => s}>` 按 `section` 键重挂载 `Scroll`（使每次进入子页从顶部开始，并保证 `fadingEdgeLength={MOTION.scrollFadingEdge}` 正常生效）；返回键由 `BackHandler` 优先消费返回根页；再次点击底部「设置」标签触发 `settingsEpoch` 重挂载回根页 | 整页内容即时替换，无左右推入/滑出转场动画 |
| 账号行连接中状态与禁用 | 点击其他账号行连接时 `connectingId` 显示「连接中…」文本，所有编辑/删除/断开按钮 `disabled={isBusy()}`（`disabled:opacity-45`）；点按行为本身走 `PressableRow` / `IconButton` 标准动效 | 透明度与「连接中…」文案即时切换 |
| 账号添加/编辑/连接对话框 | `ModalDialog variant="modal"`（`animation="fade"`）；提交时 `dialogBusy` 使确认按钮进入 `busy` 且文案切换为「验证中…」/「正在连接…」、取消与关闭禁用（`closeOnBackdropPress={!dialogBusy()}`、`closeOnEscape={!dialogBusy()}`）；底部 `Banner` 错误原地 `<If>` 出现 | 原生 `Dialog` 减少动态效果；按钮与 Banner 即时反馈 |
| 外观模式切换 | `SegmentedTabs`（`跟随系统` / `浅色` / `深色`）原生 `indicatorClass` 弹簧滑动；选择后 `setColorScheme` 原生切换全局 token 配色 | `Tabs` 原生减少动态效果；颜色 token 由原生主题系统立即应用 |
| 同时下载任务数选择 | `Select`（1–10）触发器 `ROW_MOTION_CLASS`，弹出层原生过渡 | 弹出层遵循原生减少动态效果 |
| 界面组件预览弹窗（`UiGalleryModal`）打开/关闭 | 根页「界面组件预览」行（`open-ui-gallery-btn`）触发 `uiGalleryOpen`；弹窗为 `ModalDialog variant="fullscreen"` 原生 `slide` 过渡；内部演示按钮（`Sheet`、`modal` 变体、`confirmAction`/`chooseAction`）各自打开原生 `Sheet`/`Dialog`/`AlertDialog` 覆盖在上层 | `ModalDialog`、`Sheet`、原生 Alert 均遵循 `nsh/base` 减少动态效果；关闭弹窗的返回键由原生 `Dialog` 先消费，仅关预览回到设置根页，不触发 `section` 切换 |
