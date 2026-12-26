# FileBrowser Quantum 客户端 (NSH)

基于 [NSH (Native Shell)](https://github.com/nsh-dev/nsh) 构建的 FileBrowser Quantum 原生客户端，以 Android 为主要平台（兼顾桌面与硬件键盘交互）。界面采用 Solid 模型的 TSX，重型文件传输、缩略图缓存与视频兼容处理由 Rust 原生模块 `ext/fbq-downloader` 承担。

- 设计系统、主题 token 与动效清单见 `DESIGN.md`。
- 仓库协作约定与代码规范见 `AGENTS.md`。

## 功能特性

### 连接、会话与多账号

- 支持连接任意 FileBrowser Quantum 实例（URL + 用户名 + 密码 + 可选 TOTP 二步验证码）；支持密码显示/隐藏切换、记住密码开关与已保存服务器卡片快速填入/移除。
- 登录后持久化会话 token、账号资料与偏好设置（`Storage` 键前缀 `fbq.*.v1`），并记录最后访问的数据源与目录；重启应用时自动恢复有效会话并回到上次目录，会话失效则清除 token 回到登录页并提示原因。
- 设置页提供账号管理：添加其他账号（验证通过才保存）、编辑已有账号、一键切换已保存账号（未存密码的账号弹出补全密码/验证码对话框后登录切换）、删除已保存账号（不影响当前已建立连接）与断开当前连接。
- 收到其他应用分享进来的文件但未登录时，登录页显示待上传文件数量提示，登录后再选择目标目录上传。

### 文件浏览、搜索与权限感知

- 自动读取账号可访问的数据源（`scopes`）：多数据源时显示横向 `pills` 数据源切换条；支持面包屑与「上级」导航、下拉刷新、列表/网格双视图切换。
- 排序与显示：按名称 / 时间 / 大小 / 类型排序（升序/降序切换）及隐藏文件开关，统一收纳在顶栏「排序与显示」Sheet 中，并持久化到偏好设置。
- 文件名搜索：在当前数据源内调用 `/api/tools/search` 搜索文件，点击结果可直接跳转所在目录并打开预览；支持 `Ctrl/Cmd+F` 打开搜索、`Ctrl/Cmd+R` 刷新目录。
- 权限感知：按当前数据源的 `create` / `modify` / `delete` 权限与账号的 `share` 权限控制入口显隐或禁用。无新建权限时，首页与上传页的「+」按钮保持弱化外观（`dimmed`）仍可点击，点击后弹出权限提示 Toast。
- Android 返回键逐级处理：依次关闭搜索、退出多选、切回首页标签、返回上级目录；设置子页与弹窗/Sheet 优先消费返回键。

### 文件操作与批量处理

- 上传：支持多选设备文件（超出单文件读取上限的文件自动跳过并提示）与多选相册图片。
  - 首页「+」菜单直接上传到当前浏览目录。
  - 上传页的「+」菜单先打开目录选择器（限定有写权限的数据源），选定目标数据源与目录后再唤起选择器。
  - 每个选择器批次内串行上传（`override: true`），通过流式读取回调实时更新字节进度与百分比。
- 新建与重命名：新建文件夹、新建空白文本文件、重命名（均通过 `InputDialog` 输入）。
- 移动与复制：支持跨数据源移动/复制；目录选择器支持数据源切换、面包屑跳转、下拉刷新子目录，以及「同名时覆盖目标文件」开关（默认关闭时自动重命名 `autoRename`）。
- 多选批量操作：点击面包屑栏「多选」或长按文件行进入多选（带半选态的全选 `Checkbox`、震动反馈 `Haptics.selection()`），底部弹出批量操作栏并提供横向滚动的「移动… / 复制… / 压缩… / 下载 / 删除」，此时隐藏底部主导航栏。
- 服务端压缩与解压：将所选项目压缩为 ZIP 或 TAR.GZ 归档；对 `.zip`、`.tar.gz`、`.tgz`、`.tar` 文件支持一键解压到当前目录。

### 分享（分享链接、系统文件分享与接收外部分享）

- 分享链接（需账号 `share` 权限）：创建可选有效期（永久 / 1 小时 / 24 小时 / 7 天）与可选访问密码的链接，创建成功后自动写入剪贴板；查看已有分享的有效期与「密码保护」徽标，支持一键复制、外部浏览器打开与删除（删除前弹出确认框，取消不会删除）。
- 分享文件到其他应用：远端文件、文件夹或多选项目可作为真实文件通过 Android 系统分享面板发出（文件夹与多项打包为 ZIP）。
  - 优先复用路径匹配且大小一致（或大小未知）的已完成本地下载；否则新建/加入下载任务，完成后自动唤起系统分享面板。
  - 同一目标去重防止并发重复准备；预览弹窗关闭时可取消本次等待（后台下载任务继续保留），最长等待 15 分钟超时。
  - 本地已下载文件可直接通过系统分享面板分享（`Intent.ACTION_SEND` + NSH `FilesProvider`）。
- 接收外部应用分享：`nsh.json` 声明图片、视频、音频与常见文档 `fileTypes`，应用通过 `Application.on("openFiles")` 接收其他应用（相册、聊天应用等）分享/打开的文件。
  - 待上传队列按路径去重并解析文件大小与 MIME；可逐个移除或整批取消。
  - `ShareUploadModal` 中切换目标数据源、浏览面包屑与子文件夹、在目标目录内新建文件夹，上传时实时显示进度；数据源无写权限时给出明确提示。
  - 上传采用原生 `LocalFiles.uploadFile` 离 UI 线程流式 POST（带 Bearer 头），配合 `LocalFiles.uploadProgress` 250ms 轮询字节进度；完成后导航到目标目录并触发震动反馈。

### 应用内下载（下载页）

- 原生 Rust 流式下载引擎（`Downloader`）：Bearer 鉴权（token 不进下载请求 URL）、任务索引持久化（应用重启后保留任务记录）、支持 HTTP Range 断点续传（按服务端 `resumable` 能力恢复）与失败重试。
- 并发与调度：默认最多 2 个并发下载，可在设置页调整为 1–10；支持暂停/继续/取消单任务、全部暂停/全部继续；活跃任务期间以 250ms 间隔轮询快照，任务完成或失败自动弹出 Toast 通知。
- 列表筛选与多选管理：按全部 / 进行中 / 已完成 / 暂停 / 失败筛选；长按或进入多选后可全选并批量「仅删记录」或「删除记录和文件」（清理临时文件）。所有删除都有二次确认：已完成且本地文件仍在的任务弹出「仅删记录 / 删除记录和文件 / 取消」三选一，其余单任务与批量删除弹出「确认动词 / 取消」两选项确认。本地文件被外部移除时标记 `fileMissing` 并提示可重新下载。
- 本地文件使用：已完成项支持应用内离线预览（在已完成的本地任务间切换图片/播放音视频）、用其他应用打开（`Intent.ACTION_VIEW`）以及系统分享。
- 目录/多选下载：文件夹打包 ZIP 下载，多项下载自动打包归档并生成可读文件名。

### 应用内上传任务管理（上传页）

- 会话内上传记录（内存态，应用重启后清空）：按全部 / 进行中 / 已完成 / 失败筛选，显示排队/上传中状态徽标、实时字节数与百分比进度条、失败原因文案。
- 失败且可重试的任务支持单项重试；长按或选中已完成/失败任务进入多选（进行中任务不可勾选），批量「移除记录」或「批量重试」（仅统计并重试选中项中可重试的失败任务）。
- 缩略图与预览：已完成的图片上传通过原生 Bearer 缓存加载服务端缩略图（排队/上传中/失败及非图片任务只显示扩展名标签、不发请求）；点击已完成的远端上传行可直接打开预览并在本次已完成上传项间切换。

### 内置预览与编辑

- 图片预览：深色媒体底 `bg-media-surface` 全屏弹窗，`object-contain` 展示；同目录（或同一已完成集合内）多张图片支持「上一张 / 下一张」循环切换与序号指示（`1 / N`），加载失败显示错误与重试。
- 文本与代码：等宽 `Textarea` 在线查看与编辑保存（上限 2 MB），保存按钮区分「保存中… / 保存 / 已保存」状态，支持 `Ctrl/Cmd+S` 保存；未保存修改在关闭、返回或返回键退出时弹出「放弃未保存的修改？」确认守卫。本地已下载文本通过原生 `readTextFile` 离线只读查看（同样限 2 MB）。
- 视频播放：使用弹窗内自定义控制栏（播放/暂停按钮、连续 `Slider` 进度拖动，松手 `onChangeEnd` 时 seek），不使用原生 MediaController 弹窗；直链流播放失败（如部分编码器写入非零 `ctts` flags 被 Android MPEG4 提取器拒绝）时，自动下载本地缓存副本并归一化 `ctts` flags 后以 `file://` 回退播放（不修改远端文件），回退期间显示「正在加载兼容视频…」。关闭弹窗即停止播放。
- 音频播放：基于 `AudioPlayer` 的播放/暂停与 ±10 秒快退/快进控制，显示当前时间与总时长，支持本地离线音频。
- 其他类型（PDF、压缩包、未知类型）：展示分类缩略图、文件路径、大小、MIME 类型与修改时间卡片；远端文件提供「下载到应用内」「分享链接…」「分享文件到其他应用…」，本地文件提供「用其他应用打开」「分享文件」。
- 缩略图缓存：浏览列表/网格中 `hasPreview` 的图片与视频封面，以及已完成图片上传的封面，统一经 `src/thumbnails.ts` 调用原生 `LocalFiles.fetchThumbnail`（`Authorization: Bearer`）拉取并落盘缓存，网络并发最多 3 个；同 key 请求去重，会话内失败自动短路并回退为大写扩展名标签（或文件夹/分类图标），视频缩略图叠加播放角标（网格大圆标/小图右下角标），下拉刷新清除失败标记以便重试。图标与缩略图列表显式 `fadeDuration={0}` 避免闪烁。

### 活动统计（统计页）

- 数据来源：服务端 `/api/tools/activity/grouped` 与 `/api/tools/activity`（需 FileBrowser Quantum v2.0.0+ 且开启活动记录；预览不计入下载，日志写入可能有数秒延迟）。
- 时间范围：近 24 小时（按小时聚合）、近 7 天（按天聚合）、近 30 天（按天聚合）。
- 展示内容：
  - 活动概览：总事件数与上传、下载、新建分享、登录四项计数；管理员显示「全站记录」徽标，普通用户显示「仅本人操作」。
  - 活动趋势：柱状图（非零柱高按峰值百分比计算并设最小高度）与首尾/中间时间刻度、单时段最高次数。
  - 类型分布：各事件类型中文名称、次数、百分比与比例条。
  - 最近动态：最新 20 条记录，含事件类型语义徽标（删除类为 `destructive`、上传/新建分享为 `success`、下载为 `primary` 等）、相对/本地格式化时间与操作者、数据源。
- 异常分支：401 触发会话过期登出；403（无权限）、404（服务端不支持或未开启接口）与其他错误分别展示对应空态说明并提供重试。

### 设置与外观（设置页）

- 两级导航结构：根页提供「账号 / 常规 / 下载」三个子页入口与底部的「界面组件预览」入口；进入子页后按 Android 返回键回到根页，或再次点击底部已选中的「设置」标签触发 `onReselect` 重置回根页。
- 常规：外观模式「跟随系统 / 浅色 / 深色」`SegmentedTabs` 切换，调用 `setColorScheme` 原生同步并持久化。
- 下载：「同时下载任务数」`Select` 下拉选择（1–10，默认 2），即时下发到原生下载引擎并持久化。
- 界面组件预览：点击根页「界面组件预览」（`UiGalleryModal`）打开全屏组件预览页，集中查看 `src/ui/` 核心组件的图标尺寸、全部按钮 variant（含 `media`/`danger-ghost`）与状态、表单控件、两种 `SegmentedTabs`、可交互 `Select`/`Slider`/`BottomNavBar`/`SelectableCard`、缩略图与角标、各类 `Banner`/`Badge`/`Toast` 以及 `confirmAction`/`chooseAction`、`BottomSheet`、`modal` 对话框示例，用于在浅色和深色主题下做视觉验收。

## 运行前提

- **工具链**：NSH CLI `0.11.x`（当前开发版本 `0.11.1`，执行 `nsh --version` 确认）与 Rust 工具链（edition 2024）。`ext/fbq-downloader/Cargo.toml` 的 `nsh-core` 与 `nsh-platform-android` 均为 `0.11.1`，升级 NSH CLI 时需同步检查原生依赖版本。
- **Android 环境**：已连接的 Android 设备或已启动的模拟器，且 `adb` 可用。`nsh.json` 中 `android.usesCleartextTraffic` 为 `true` 以支持明文 HTTP 局域网服务器。
- **服务端要求**：FileBrowser Quantum 实例（文件与分享功能使用 `/api/auth/*`、`/api/users`、`/api/resources`、`/api/tools/search`、`/api/tools/archive`、`/api/share` 等接口；统计页额外要求 v2.0.0+ 活动日志接口）。

## 常用命令

```bash
# 查看 NSH CLI 版本（需与 nsh-core 0.11.x 对齐）
nsh --version

# TypeScript 类型检查
nsh check

# 在已连接的 Android 设备或模拟器上运行（带热重载）
nsh run --target android

# 打包 release 模式 Android APK（默认用 debug 密钥签名，正式签名需 --keystore / --key-alias）
nsh package --target android
```

### 测试命令与 Live 集成测试说明

测试框架为 `nsh/test`，现有测试文件：

- `src/utils.test.ts`：路径、URL 归一化、面包屑、格式化、排序与文件分类等纯函数测试。
- `App.test.tsx`：
  - `"FileBrowser Quantum Android App (Mocked)"` 套件（16 个用例）：通过 `open("./App.tsx", { platform: "android", network: {…} })` mock HTTP 响应（部分用例配合 `modules` 成员替身替换原生模块方法，全程不访问真实网络）的端到端测试（覆盖登录与 CRUD/重命名/搜索、401 登录失败提示、视频预览与返回键、Sheet 样式与背景、无障碍与半选全选/排序控件/未保存守卫、多账号管理与并发设置及切换账号、接收外部分享上传、统计页标签顺序与数据展示、视频/图片缩略图与失败回退/下拉刷新重试、已完成图片上传缩略图、已完成上传点击预览与未完成/多选拦截、界面组件预览入口与完整交互及返回守卫、分享链接删除二次确认的取消与确认分支、上传与下载卡片 `Card` `selected` 边框态切换、下载删除的三选一与两选项确认分支等）。
  - `"FileBrowser Quantum Live Integration (192.168.3.10:8080)"` 套件：使用 `network: "live"` 直连硬编码在测试文件里的真实服务器 `http://192.168.3.10:8080`，会在真实服务器上登录、创建目录与文件、编辑重命名并做清理。

**注意**：直接运行裸的 `nsh test` 会同时执行 Live Integration 套件，向 `192.168.3.10:8080` 写入真实数据。无法访问该服务器或不希望写入真实数据时，请显式限定测试文件或用 `--filter` 排除：

```bash
# 只运行纯函数测试
nsh test src/utils.test.ts

# 只运行 mock 端到端测试（不访问真实服务器）
nsh test App.test.tsx --filter "Mocked"

# 按测试名称子串筛选（--filter 可重复传入）
nsh test --filter "video preview"

# 运行全部测试（包含 Live Integration，仅在确认测试服务器可用且允许写入后执行）
nsh test
```

`ext/fbq-downloader/src/`（`engine.rs`、`thumbnail.rs`、`upload.rs`）还包含 Rust 单元测试，可单独运行：

```bash
cargo test --manifest-path ext/fbq-downloader/Cargo.toml
```

## 版本发布（打 tag 自动打 Release）

仓库配置了 GitHub Actions 工作流 [`.github/workflows/release.yml`](./.github/workflows/release.yml)：**推送 `v*` 格式的 tag 会自动构建 Android release 模式 APK 并发布到 GitHub Releases**。

### 触发规则与构建行为

- **正式版 tag**：如 `v1.0.0`、`v1.2.3`，发布后作为 GitHub 的 Latest Release。
- **预发布 tag**：版本段带 `-` 后缀（如 `v1.0.0-rc.1`、`v1.1.0-beta.1`）会自动标记为 **Pre-release**，不置为 Latest。
- **版本号来源**：APK 的 `versionName` 取 tag 去掉开头 `v` 后的部分（如 `v1.0.1` → `1.0.1`），`versionCode` 取工作流的 `github.run_number`（单调递增）；均通过 `nsh package --app-version / --build` 命令行覆盖，**不会改动仓库中 `nsh.json` 的 `version` 或 `build`**。
- **执行环境**：`ubuntu-24.04`，NSH CLI 固定为 `v0.11.1`（与 `ext/fbq-downloader` 的 `nsh-core = "0.11.1"` 严格对齐，预装 `android` 运行时组件）、JDK 17、Android SDK `platforms;android-36` + `build-tools;35.0.1`、NDK `29.0.14206865`（与本机构建验证一致）、Rust target `aarch64-linux-android` 与 `armv7-linux-androideabi`（对应默认 ABI `arm64-v8a` 与 `armeabi-v7a`）。
- **发布前质量门禁**（任何一步失败都不会发布 Release）：
  1. `nsh check` 类型检查；
  2. `nsh test src/utils.test.ts` 纯函数测试；
  3. `nsh test App.test.tsx --filter "Mocked"`（只跑 Mocked 套件，**绝不运行 Live Integration**，不访问真实服务器）。
- **Release 资产**：
  - `FileBrowserQuantum-<version>.apk`（如 `FileBrowserQuantum-1.0.0.apk`，release 模式压缩原生库，支持 `arm64-v8a` 与 `armeabi-v7a`，最低 Android 8 / API 26）。
  - `SHA256SUMS.txt`（APK 的 SHA-256 校验文件）。
  - 发布说明包含安装说明、签名提示与 GitHub 自动生成的提交变更日志。
  - 重跑同一 tag 的工作流任务是**幂等**的：若 Release 已存在会更新说明、覆盖同名资产并把草稿发布出去，不会因重复创建报错。

### 正式签名 Secrets（推荐配置）

APK 签名支持可选的仓库 Secrets（配置入口：GitHub 仓库 **Settings → Secrets and variables → Actions → New repository secret**）：

| Secret 名称 | 内容 |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | release keystore（`.jks` 或 `.keystore`）文件的 Base64 编码文本 |
| `ANDROID_KEY_ALIAS` | keystore 中的密钥别名（`--key-alias`） |
| `ANDROID_KEYSTORE_PASSWORD` | keystore 密码（工作流通过环境变量 `NSH_KEYSTORE_PASSWORD` 传给打包器，不写进命令行参数） |

三个 Secret **要么全部配置，要么全部留空**（只配一部分会让工作流直接报错中止，避免误发错签名的包）。密码通过环境变量传递，不在日志里打印。

**生成 keystore 与 Base64 示例**（在本机执行一次，妥善保存原文件与密码，不要提交进仓库）：

```bash
keytool -genkeypair -v -keystore release.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000
```

```powershell
# Windows PowerShell：输出纯单行 Base64，复制到 ANDROID_KEYSTORE_BASE64
[Convert]::ToBase64String([IO.File]::ReadAllBytes((Resolve-Path ".\release.jks")))
```

```bash
# Linux：去掉换行输出单行 Base64
base64 -w0 release.jks
```

> 个人自用、希望各版本签名固定可覆盖升级时，也可以把本机已有的 `~/.android/debug.keystore` 转成 Base64 填入上述 Secrets（默认别名 `androiddebugkey`，默认密码 `android`，以实际创建时的设置为准）。仓库 `.gitignore` 已忽略 `*.jks` 和 `*.keystore` 以防误提交密钥文件；正式对外分发建议使用独立 release keystore。

**未配置 Secrets 时的回退行为**：工作流使用 CI 机器自动生成的临时 debug 密钥签名（`nsh package` 本身以 release 模式构建并压缩原生库，APK 可直接安装）。因为 GitHub runner 每次都是全新虚拟机，**不同次构建生成的临时 debug 密钥不同**，已安装旧版后再装新版可能提示签名冲突；遇到这种情况需先在设备上卸载旧版（注意会清除应用本地数据）再安装新版。Release 发布说明中也会自动写明这一点。

### 发布一个版本

确保要发布的代码已提交并推送到 `master`（或目标提交），然后在本地打 tag 并推送 tag 即可触发：

```bash
git tag v1.0.0
git push origin v1.0.0
```

查看进度与结果：

```bash
gh run list --workflow=release.yml
gh release view v1.0.0
```

## 目录结构

```
.github/workflows/release.yml    CI：v* tag 触发类型检查、Mocked/纯函数门禁测试、Android release APK 打包与 GitHub Release 发布
App.tsx                          应用入口：mount(App)，组合初始化 / 登录 / 浏览根视图、Toaster 与全局副作用
App.test.tsx                     nsh/test 端到端测试（Mocked 套件 + Live Integration 套件）
assets/                          应用图标（icon.png、icon.svg）
nsh.json                         应用元数据（id/version/build）、theme 引用、nshm 依赖、fileTypes、明文流量配置
nsh.lock                         nshm 依赖锁定（已提交）
theme.json                       语义颜色（light / dark）与圆角 token（theme）
tsconfig.json                    TypeScript 配置（extends ./.nsh/tsconfig.json）
LICENSE                          MIT 许可证
src/
  ui/                            应用风格组件层（唯一封装 nsh/base 的目录），统一从 index.ts 导出
    motion.ts                    MOTION 数值 token（Toast 协调时长、滚动渐隐宽度）与按钮/图标按钮/列表行/焦点环类常量
    index.ts                     组件与类型统一出口
    UiGalleryModal.tsx           内置界面组件预览全屏弹窗（由设置页根页「界面组件预览」入口打开）
  screens/
    LoginScreen.tsx              登录页：服务器卡片、登录表单、可选 2FA、记住密码与待上传分享提示
    BrowserScreen.tsx            主屏：首页浏览/搜索/多选、五个底部标签切换、各 Sheet 与弹窗组合、返回键与快捷键
  components/
    PreviewModal.tsx             全屏预览与编辑（图片、文本、视频含 ctts 回退、音频、元信息与离线模式）
    FolderPickerModal.tsx        移动/复制/上传目标目录选择器（tall 弹窗，跨数据源、覆盖开关）
    InputDialog.tsx              单行输入对话框（新建文件夹/文本文件、重命名、压缩归档）
    ShareModal.tsx               分享链接创建与已有链接管理（tall 弹窗）
    ShareUploadModal.tsx         接收外部应用分享文件后的目标目录选择与上传弹窗（tall 弹窗）
    UploadsView.tsx              上传任务列表、筛选、进度、缩略图与多选重试/移除
    DownloadsView.tsx            下载任务列表、筛选、暂停/继续、批量删除与操作 Sheet
    StatsView.tsx                活动统计（概览、趋势柱状图、类型分布、最近动态）
    SettingsView.tsx             两级设置页（账号管理/外观/下载并发/界面组件预览入口）与账号编辑对话框
    ResourceThumbnail.tsx        浏览列表/网格的缩略图数据绑定（桥接 thumbnails.ts 与 CategoryThumbnail）
  store.ts                       全局状态（私有 signal + 导出读写函数）：会话、偏好、账号、外部分享队列
  api.ts                         FileBrowserClient HTTP 客户端、ApiError 与各类 URL 构造
  downloads.ts                   下载任务状态轮询、原生 Downloader 封装与远端文件分享准备
  uploads.ts                     会话内上传任务状态、选择器上传与外部分享流式上传、重试
  thumbnails.ts                  原生缩略图缓存 key、请求去重与失败标记管理
  storage.ts                     Storage 持久化（fbq.profiles.v1 / fbq.session.v1 / fbq.prefs.v1）
  utils.ts                       纯函数（路径、格式化、排序、分类、MIME 推断等）
  utils.test.ts                  纯函数测试
  types.ts                       领域类型（UserInfo、ScopeInfo、ResourceItem、AppPreferences 等）
ext/
  fbq-downloader/                Rust 原生 nshm 模块（路径依赖，独立 Cargo workspace）
    Cargo.toml                   nsh-core 0.11.1、ureq 3.5.2（rustls）、serde；Android 目标 jni / ndk-context
    Cargo.lock                   Rust 锁文件（已提交跟踪）
    src/lib.rs                   #[native_module("fbq-downloader")]：注册 Downloader 与 LocalFiles
    src/engine.rs                下载队列、并发调度、Range 断点续传、索引持久化、删除/清理
    src/upload.rs                本地文件 stat、流式 HTTP 上传与进度计数
    src/preview.rs               可播放媒体缓存准备与 MP4 ctts flags 归一化
    src/thumbnail.rs             Bearer 缩略图下载与磁盘缓存（限制网络并发）
    src/android.rs               Android 专属 JNI：外部 Downloads 目录、ACTION_VIEW / ACTION_SEND 与 FilesProvider
.nsh/                            nsh 生成的类型、原生工程与测试产物（已 gitignore）
target/                          Cargo / nsh 构建产物（已 gitignore，同时覆盖 ext/fbq-downloader/target/）
```

## 架构与模块边界简述

- **状态模型**：`App.tsx` 只组合初始化、登录页与主浏览页；跨组件领域状态集中在 `src/store.ts`、`src/downloads.ts`、`src/uploads.ts`、`src/thumbnails.ts`（模块内私有 signal，导出读取函数与修改函数）。上传任务仅存于内存，下载任务由原生引擎索引持久化。
- **UI 分层**：`nsh/base` 控件只在 `src/ui/` 内封装；页面与领域组件从 `src/ui` 导入并使用 `theme.json` 语义 token。完整组件清单、variant 与动效规则见 `DESIGN.md` 与 `AGENTS.md`。
- **原生模块 `fbq-downloader`**：对外只注册两个模块——
  - `Downloader`：下载任务入队/查询/暂停/继续/取消/批量删除/清理/并发设置/存储统计/本地文本读取/外部打开/系统分享（`enqueue`、`list` 等状态查询与任务操作为同步调用，`shareFile` 为异步 Promise）。
  - `LocalFiles`：本地文件 `statFile`、流式上传 `uploadFile` 与进度 `uploadProgress`、视频兼容副本 `preparePlayableMedia`、缩略图拉取 `fetchThumbnail`（后三者为异步 Promise，`statFile`/`uploadProgress` 同步）。
  - TS 侧类型由 nsh 根据 Rust `#[module]` 定义生成到 `.nsh/types/fbq-downloader.d.ts`，无需手改；修改 Rust 公开签名后同步核对 `src/downloads.ts`、`src/uploads.ts`、`src/thumbnails.ts`、`src/store.ts`、`src/components/PreviewModal.tsx` 等调用方。
