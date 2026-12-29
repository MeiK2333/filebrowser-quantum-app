# FileBrowser Quantum 客户端 (NSH)

基于 [NSH (Native Shell)](https://github.com/nsh-dev/nsh) 构建的 FileBrowser Quantum 原生客户端，以 Android 为主要平台（兼顾桌面与硬件键盘交互）。界面使用 Solid 模型的 TSX；下载、原生流式上传、缩略图缓存与视频兼容处理由 Rust 原生模块 `ext/fbq-downloader` 承担。

- 代理在本仓库的最小工作约定（安全红线与验证命令）见 `AGENTS.md`。
- UI 组件、props 与动效常量以 `src/ui/index.ts` 及各组件类型定义为准；语义颜色与圆角 token 定义在 `theme.json`。
- 原生模块方法与参数类型以 nsh 生成的 `.nsh/types/fbq-downloader.d.ts` 和 `.nsh/types/nsh/*.d.ts` 为准（不要手改生成文件）。

## 功能概览

- **连接与多账号**：连接任意 FileBrowser Quantum 实例（用户名/密码/可选 TOTP），会话与偏好本地持久化，支持多账号保存、切换与删除；登录后自动恢复有效会话。
- **文件浏览与操作**：多数据源切换、面包屑、列表/网格、排序与隐藏文件开关、服务端搜索；上传（设备文件/相册/接收外部应用分享）、新建、重命名、跨数据源移动/复制、批量多选、ZIP/TAR.GZ 压缩与解压。权限不足的「+」入口保持可点击并弹出权限说明。
- **分享**：创建与管理分享链接（有效期、访问密码、删除前确认）；把远端文件/目录临时下载并通过 Android 系统面板分享（优先复用已下载文件，分享结束后清理临时文件与记录），并通过 `Application.on("openFiles")` 接收其他应用分享来的文件。
- **下载与上传管理**：Rust 流式下载引擎（Bearer 鉴权、Range 断点续传、任务索引持久化、并发数 1–10 可调、暂停/继续/批量管理），下载删除需二次确认；上传任务在会话内实时显示进度并支持失败重试。
- **预览、统计与设置**：图片/文本/视频/音频应用内预览（视频非兼容 `ctts` flags 自动本地归一化回退）；服务器活动统计（近 24 小时/7 天/30 天趋势、类型分布与最近动态）；两级设置页含主题模式、下载并发设置与内置「界面组件预览」（`UiGalleryModal`）。

## 运行前提

- NSH CLI `0.11.x`（与 `ext/fbq-downloader/Cargo.toml` 的 `nsh-core` 对齐，当前为 `0.11.1`）与 Rust 工具链（edition 2024）。
- 真机/模拟器运行（`nsh run`）需要已连接的 Android 设备或模拟器与可用的 `adb`。
- 一个 FileBrowser Quantum 服务端实例（统计页需 v2.0.0+ 且开启活动记录）。

## 常用命令

```bash
# 类型检查与仓库规范 lint（均无需 npm 依赖）
nsh check
node scripts/lint-repo.mjs
node --test scripts/lint-repo.test.mjs

# 在 Android 设备/模拟器上热重载运行 / 打包仅 arm64-v8a 的 APK（输出到 .nsh/out/）
# 不传 --abi 时 NSH 默认还会编译 armeabi-v7a，所以打包必须显式指定。
nsh run --target android
nsh package --target android --abi arm64-v8a
```

## 测试（严禁裸跑 `nsh test`）

`App.test.tsx` 同时包含：
- `"FileBrowser Quantum Android App (Mocked)"`：全部走 mock 网络与原生模块替身的端到端测试。
- `"FileBrowser Quantum Live Integration (192.168.3.10:8080)"`：使用 `network: "live"` 直连真实服务器 `192.168.3.10:8080` 并在其上创建、修改和删除文件。

因此**绝不直接运行裸的 `nsh test`**（不带路径也不带筛选会执行 Live 套件）。只运行以下显式非 Live 测试命令：

```bash
# 纯函数/契约单元测试（显式文件列表）
nsh test src/utils.test.ts src/api.test.ts src/storage.test.ts src/ui/AlertDialog.test.ts src/ui/motion.test.ts

# 只跑 Mocked 端到端套件
nsh test App.test.tsx --filter "Mocked"

# 单独运行 Rust 原生模块单元测试（仅访问本地回环测试服务器）
cargo test --manifest-path ext/fbq-downloader/Cargo.toml
```

## 版本发布（推 `v*` tag 自动发 Release）

仓库只有 `.github/workflows/release.yml` 一个工作流，仅在推送 `v*` tag 时触发公开 GitHub Release 发布，具体实现以该文件为准：

1. 推 `v*` tag 会依次执行：Node 规范 lint 与自测、`nsh check`、纯单元测试、`--filter "Mocked"` 端到端测试（CI 内已禁止裸 `nsh test`）。
2. 全部通过后用 release 模式打包 APK 并发布 `FileBrowserQuantum-<version>.apk` 与 `SHA256SUMS.txt`。
   - `versionName` 取 tag 去掉 `v` 的部分，`versionCode` 取 `github.run_number`（命令行 `--app-version`/`--build` 覆盖，不改仓库 `nsh.json`）；tag 含 `-` 时发布为 Pre-release。
   - CI 的 NSH CLI 版本（`setup-nsh` 的 `version`）与 `Cargo.toml` 的 `nsh-core` 版本由 lint 强制保持一致，升级 NSH 时需一起改。
3. **签名 Secrets（要么全部配置，要么全部留空）**：`ANDROID_KEYSTORE_BASE64`、`ANDROID_KEY_ALIAS`、`ANDROID_KEYSTORE_PASSWORD`（未配置时回退 CI 临时 debug 密钥，不同构建之间密钥不同，覆盖安装可能需先卸载旧版）。
4. 推送远端 tag、发布或重跑 release workflow 都是对外可见操作，必须先获得用户明确授权。
