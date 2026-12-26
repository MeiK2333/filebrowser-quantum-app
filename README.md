# FileBrowser Quantum Android 客户端 (NSH)

基于 [NSH (Native Shell)](https://github.com/nsh-dev/nsh) 构建的原生 Android FileBrowser Quantum 文件管理客户端。

## 功能特性

- **多服务器连接与管理**：支持连接任意 FileBrowser Quantum 实例（URL + 用户名 + 密码 + 可选 2FA TOTP），首次启动为空表单，登录后自动保存服务器配置与会话。
- **多数据源浏览**：自动读取当前账号可访问的 `scopes` / 数据源，支持面包屑导航、Android 返回键逐级返回、下拉刷新、列表/网格双视图、名称/大小/时间/类型排序以及隐藏文件开关。
- **完整文件操作**：
  - 上传设备文件与相册图片（支持多选）
  - 新建文件夹 / 新建空白文本文件
  - 重命名、移动、复制（带交互式目标目录选择器与覆盖策略开关）
  - 单选删除与长按多选批量操作（移动、复制、压缩、下载、批量删除）
  - 服务端压缩（ZIP / TAR.GZ）与解压
  - 分享链接管理（查看、创建带有效期/密码的分享、一键复制、删除）
- **内置预览与编辑**：
  - 图片高清预览（支持同目录上一张/下一张切换）
  - 文本与代码在线查看与编辑保存
  - 原生视频播放与音频播放控制
  - 外部浏览器/系统下载器下载与复制直链

## 常用命令

```bash
# TypeScript 类型检查
nsh check

# 运行自动化测试（含本地测试服务器集成测试）
nsh test

# 在已连接的 Android 设备或模拟器上运行（带热重载）
nsh run --target android

# 打包可安装的 Android APK
nsh package --target android
```
