# platform P001/P002/P025 TypeScript/WASM 正式包消费者

本示例只从安装后的 `@openfsn/ofsl-platform` 公开入口调用 `System.info`、`Runtime.info`、
`Capability.list`，并由 `@openfsn/ofsl-runtime` 加载同一正式包内的 `platform.wasm`
（原 P005 `CPU.list` 与 P006 `RAM.info` 已迁入 `@openfsn/ofsl-hardware`）。
它验证 Web/WASM 投影、Capability.list 25 项静态顺序、分类筛选与截断、RFC3339 时间、
非敏感输出，以及各 `platform.*.read` 缺权时的 `-9` 拒绝。

示例源码不生成、打包或物化 SDK，也不读取 `dist/ts` 或仓库源码作为 fallback。

Node/WASM 与 Chromium、Firefox、WebKit 都运行本文件对应的同一 `src/case.ts`。浏览器入口为仓库通用
`scripts/examples/run-source-free-ts-wasm-browser.mjs`；它复用正式 tgz 的离线隔离安装结果，并通过仓内临时 HTTP 服务加载包内真实 WASM。缺少项目内 Playwright/浏览器资产或引擎无法启动时退出 `3` 并写 `blocked` receipt，不自行安装环境。
