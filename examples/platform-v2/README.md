# platform v2 P001/P002/P025 消费者示例

示例覆盖 P001 `System.info`、P002 `Runtime.info` 与 P025 `Capability.list`（原 P005 `CPU.list` 与 P006 `RAM.info` 已按 v2.20 拆包迁入 `@openfsn/ofsl-hardware`）；正式 tgz 的 TypeScript/WASM 隔离消费由仓库通用
`run-source-free-ts-wasm-module.mjs` 负责，真实浏览器隔离消费由 `run-source-free-ts-wasm-browser.mjs` 负责，后续模块复用相同入口。

`examples/platform-v2/cpp` 是 source-free C++ 消费者：它只链接物化的 platform C++ SDK，
在授权上下文中调用 P001/P002/P025，并校验公开结果的宿主 source、覆盖度、时间、以及
`Capability.list` 的 25 项静态顺序、分类筛选（含 `DeviceCategory.RAM`）和截断元数据；
缺少对应 `platform.*.read` 权限时必须返回 `-9`，输出不含敏感字段。

## 正式包前置条件

runner 只消费同一版本的正式 tgz，不生成或物化 SDK。首次运行前，须由维护者
完成 platform profile 的正式打包，并确认以下文件存在于 `dist/_artifacts/`：

```text
openfsn-ofsl-platform-<version>.tgz
openfsn-ofsl-runtime-<version>.tgz
```

可手动执行：

```powershell
npm run pack:sdk -- --module platform --release-version <version>
node scripts/examples/run-source-free-ts-wasm-module.mjs `
  --module platform `
  --package @openfsn/ofsl-platform `
  --release-version <version> `
  --example-dir examples/platform-v2/typescript
```

通用 runner 会在 `temp/examples/ts-wasm/` 创建独立项目，离线安装两个正式包，
从安装后的 public entry 调用 `Runtime.info`、`System.info`、`Capability.list` 并加载包内真实 `platform.wasm`。
它会校验示例目录和安装目录没有链接或 workspace/file 依赖，运行 TypeScript
编译、真实 WASM case，并写出 `consumer-receipt.json`。

三种 required 浏览器引擎复用同一正式包、同一公开 case 和同一通用 runner：

```powershell
foreach ($browser in @('chromium', 'firefox', 'webkit')) {
  node scripts/examples/run-source-free-ts-wasm-browser.mjs `
    --browser $browser `
    --module platform `
    --package @openfsn/ofsl-platform `
    --release-version <version> `
    --example-dir examples/platform-v2/typescript
}
```

每个引擎使用新的 `temp/examples/ts-wasm/run-*`，并在 `consumer-receipt.json` 中记录正式 tgz、WASM、source tree、artifact manifest、Playwright/浏览器版本和退出码。退出码 `0` 为通过、`1` 为真实 case 失败、`3` 为浏览器资产或启动环境阻塞；runner 不下载或安装浏览器。
