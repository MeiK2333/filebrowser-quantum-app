# FileBrowser Quantum 设计规范与动效清单

本文档记录 FileBrowser Quantum（NSH 客户端）的设计系统、主题 token、组件层级与各屏幕的动效清单，遵循 [NSH 设计指南](https://nsh.dev/zh-CN/docs/design-guides/) 与 [NSH 编码指南](https://nsh.dev/zh-CN/docs/coding-guides/)。

## 目标平台与形态

- **首要目标**：Android（兼顾 iOS 移动端触摸规范，在桌面/Web 预览时保持完整键盘与指针可达性）。
- **触摸目标**：可按压控件最小触摸区域不低于 44×44pt / 48×48dp（紧凑视觉控件通过 `hitSlop` 扩展触摸区域）。
- **字体缩放**：阅读文字不小于 12pt（`text-xs`），正文 14–16pt（`text-sm` / `text-base`），所有控件使用 `min-h-*` 搭配内边距以随系统字体缩放增长，不写死固定高度裁切文案。
- **安全区域与软键盘**：所有页面与全屏弹窗避让 `env(safe-area-inset-*)` 与 `env(keyboard-inset-height)`。

## 主题 Token（`theme.json`）

表现层代码禁止出现原始十六进制/RGBA/HSLA 颜色字面量与 Tailwind 调色板类（如 `bg-amber-500`、`bg-black`、`text-white`）。全部颜色与圆角从 `theme.json` 语义 token 读取：

- **基础表面与文本**：`background` / `foreground`、`card` / `card-foreground`、`popover` / `popover-foreground`、`muted` / `muted-foreground`、`border`、`input`、`ring`。
- **交互与状态**：`primary` / `primary-foreground`、`secondary` / `secondary-foreground`、`accent` / `accent-foreground`、`destructive` / `destructive-foreground`、`warning` / `warning-foreground`、`success` / `success-foreground`。
- **遮罩与媒体表面**：`scrim`、`media-surface`、`media-foreground`、`media-muted`、`media-control`、`media-control-active`、`media-border`。
- **文件类型语义角色**：`category-folder`、`category-image`、`category-video`、`category-audio`、`category-text`、`category-archive`、`category-pdf`、`category-other`。
- **圆角尺度**：`--radius-sm`（8pt，小徽章/复选框）、`--radius`（12pt，按钮/输入框/菜单项）、`--radius-lg`（16pt，卡片/对话框）、`--radius-xl`（24pt，底部 Sheet）。

## 应用 `src/ui/` 组件层

所有页面与功能组件必须组合 `src/ui/` 风格组件与 `nsh` 布局原语，不得直接从 `nsh/base` 导入交互控件或在页面中散落手写样式：

- `Icon`：Lucide 风格 SVG 图标，经 `Image` + `tintColor: token(...)` 渲染，严禁用文字字符或 emoji 充当图标。
- `Button` / `IconButton`：基于 `nsh/base` `Button`，统一 `variant`（`primary` / `secondary` / `outline` / `ghost` / `danger` / `danger-soft`）、`size`（`sm` / `md` / `lg`）、`focus-visible` 焦点环、`hover`、`active` 缩放与禁用状态。
- `Input` / `Textarea` / `Field`：基于 `nsh/base` `Input`，含标签、辅助说明、错误态与统一焦点环。
- `Switch` / `Checkbox`：基于 `nsh/base` `Switch`、`Checkbox`（含 `indeterminate` 半选态与 SVG 勾选图标）。
- `SegmentedTabs`：基于 `nsh/base` `Tabs` / `Tab`，带原生弹簧滑动指示器 `indicatorClass`。
- `BottomNavBar`：基于 `nsh/base` `Tabs` / `Tab` 的底部主导航栏（首页 / 上传 / 下载 / 统计 / 设置），支持活跃态高亮与进行中任务角标。
- `ModalDialog` / `BottomSheet` / `SheetActionItem`：基于 `nsh/base` `Dialog` 与 `Sheet`，统一遮罩、圆角、抓取条与无障碍标签。
- `confirmAction`：基于 `nsh/base` `AlertDialog.show`，遵循结果导向的确认用词规范。
- `Toaster` / `toast`：基于 `nsh/base` `ToastManager`、`ToastStack`、`Toast` 与 `Overlay`，支持原生入场/退场与滑动关闭。
- `Card` / `Banner` / `Badge` / `EmptyState` / `ListRow` / `CategoryAvatar`：统一容器、状态提示与列表行。
- `UiGalleryModal`：以浅色/深色展示 `src/ui/` 全部核心组件的 variant、size 与状态。

## 动效 token（`src/ui/motion.ts`）

| Token | 时长 | 用途 |
| --- | --- | --- |
| `instant` | 120ms | 悬停底色、颜色过渡 |
| `fast` | 180ms | 按钮按下缩放、控件状态切换 |
| `base` | 240ms | 指示器滑动、Toast 进入与退出、图标切换 |
| `slow` | 360ms | 弹窗与面板展开 |

## 各屏幕动效清单

### 1. 登录页（`LoginScreen`）

| 状态变化 | 工具与 Token | 减少动态效果下 |
| --- | --- | --- |
| 按钮/图标按钮按下与悬停 | Transition：`transition-all duration-150 active:scale-[0.97]`（图标 `0.95`），悬停淡入底色 | `motion-reduce:active:scale-100`，颜色即时切换 |
| 服务器配置卡片选中切换 | Transition：`transition-colors duration-150` 切换边框与选中背景 | 即时切换 |
| 「记住密码」开关切换 | Transition：`track` `transition-colors duration-150`，`thumb` `transition-transform duration-150` | `motion-reduce:transition-none`，立即到位 |
| 2FA 验证码区域展开/收起 | 条件切换 `<If>`（轻量表单扩展，无多余装饰动画） | 即时显示/隐藏 |
| 错误横幅出现 | 紧邻提交按钮原地展示（无跳跃抖动） | 即时显示 |

### 2. 文件浏览主屏（`BrowserScreen`）

| 状态变化 | 工具与 Token | 减少动态效果下 |
| --- | --- | --- |
| 工具栏按钮、底栏操作按钮按下 | Transition：`transition-all duration-150 active:scale-[0.97]` / 图标 `0.95` | `motion-reduce:active:scale-100` |
| 数据源切换、排序方式、主题外观 | `Tabs` 原生弹簧滑动 `indicatorClass` | `Tabs` 原生遵守减少动态效果，立即到位 |
| 列表行 / 网格卡片按下与选中 | Transition：`transition-colors duration-150`（行不缩放，避免列表抖动） | 即时切换 |
| 底部 Sheet 打开与关闭（新建、条目操作、设置） | `Sheet` 原生滑入/滑出 + 遮罩淡入淡出 + 手势跟手回弹 | `Sheet` 原生即时切换 |
| 对话框打开与关闭（输入、目录选择、分享、预览） | `Dialog` 原生 `fade` / `slide` 过渡 | `Dialog` 原生即时切换 |
| 异步操作提示 Toast | `ToastStack` 原生弹簧排布 + `Toast` `startingClass` / `endingClass`（`duration-200`）+ 下滑关闭 | `motion-reduce:transition-none`，即时出现/消失 |
| 列表/网格刷新与数据变化 | 原生下拉刷新指示器；高频列表条目不做无故动画 | 无额外动画 |

### 3. 文件预览与编辑（`PreviewModal`）

| 状态变化 | 工具与 Token | 减少动态效果下 |
| --- | --- | --- |
| 预览弹窗进入/关闭 | `Dialog` 原生 `slide` 过渡 | 即时切换 |
| 图片上一张/下一张切换 | 即时切换源图 + `Image` 渐入 | 无额外动画 |
| 音频播放/暂停与快进按钮 | `Button` 按下缩放 `0.97`，状态文字与图标同步更新 | `motion-reduce:active:scale-100` |
| 文本编辑保存状态（保存 ↔ 已保存） | `Button` 禁用态 + 忙碌态即时反馈 | 即时反馈 |

### 4. 活动统计（`StatsView`）

| 状态变化 | 工具与 Token | 减少动态效果下 |
| --- | --- | --- |
| 统计时间范围切换 | `SegmentedTabs` 原生弹簧滑动 `indicatorClass` | `Tabs` 原生遵守减少动态效果，立即到位 |
| 刷新、重试按钮按下与禁用 | `Button` / `IconButton` 按下缩放 `0.97` / `0.95` + 禁用透明度 `disabled:opacity-45` | `motion-reduce:active:scale-100`，颜色与透明度即时切换 |
| 加载中横幅与错误状态出现/消失 | 条件切换 `<If>` + `Banner` / `EmptyState` 原地展示（无抖动或位移过渡） | 即时显示/隐藏 |
| 统计数据、趋势柱形与类型分布刷新 | 请求完成后即时更新数值、比例条宽度与柱高，不做数据补间动画 | 即时切换 |
