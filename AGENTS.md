# AGENTS.md

NSH（Solid TSX，主平台 Android）+ Rust 原生模块 `ext/fbq-downloader`（包名 `fbq-downloader`）客户端。

- 组件、props 与原生方法签名以代码和类型为准：`src/ui/index.ts`（样式组件唯一出口）、`.nsh/types/`（nsh 与原生模块生成类型）。
- 常用验证：`nsh check`（类型检查）和 `node scripts/lint-repo.mjs`（设计 token、UI 边界、动效与 CI 规则检查）。修改 Rust 公开签名后由 nsh 构建重新生成 `.nsh/types/fbq-downloader.d.ts`，不手改。
- 安全红线：绝不裸跑 `nsh test`（其中 Live Integration 套件直连 `192.168.3.10:8080` 真实服务器并写入文件）；跑测试只能显式指定测试文件并用 `--filter "Mocked"` 排除 Live 套件。不 push、不打 tag（`v*` tag 会触发公开 GitHub Release），不提交密钥或 `target/`、`.nsh/` 产物，不新增 `package.json` 或 npm 依赖。
- 用户可见文案用中文，代码注释用英文 JSDoc / Rust doc；Solid 组件函数体只运行一次，signal 在函数体创建。
