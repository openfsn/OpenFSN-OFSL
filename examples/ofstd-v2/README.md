# OFSTD v2 逐包消费者示例

本目录演示如何从正式 consumer artifact 独立消费 OFSTD 的 11 个 contract unit。每个正式包对应 `packages/@openfsn/<package>` 一个目录，目录内分别提供 TypeScript/WASM、Web 与 C++/Native 示例；每个 C++ target 只消费本包 Header-Only public headers（含 `ofsn_cpp_sdk_base.hpp`）并链接纯 C ABI Native 库。

## 应用使用者先读

直接使用已交付 npm 包或 C++ 库时，从 [v3.0.0 C ABI 与零异常 C++ SDK 消费说明](../../docs/_tooling/universal/0002-ofsc-v3-c-abi-consumer-guide.md) 与[项目说明](../../README.zh-CN.md)开始。说明提供安装、ESM/WASM 调用、消费者 CMake 和 DLL 部署，不要求克隆本仓库或读取这些 runner 的实现。

本目录保留逐包案例源码作为参考；下面的 npm scripts 是维护 OFSL 的开发验收 runner，并非安装包自带命令。TypeScript/Web runner 仍使用历史 `dist/sdk` 布局；C++ runner 读取当前 Windows x64 输出布局。新手按说明中的公开包调用即可。

## 包清单与隔离

TypeScript/Web 逐包目录由 `shared/packageCatalog.mjs` 从 `ofsl/registry/modules.json` 的 `sdkCompositions.ofstd.contractUnits` 与历史 `dist/sdk/consumer/consumer-manifest.json` 联合解析。C++ runner 从同一 registry 和 OFSL 包计划确定逐包身份，并核验所选 Native 交付的 manifest。示例源码不手写 11 包清单；runner 为所选包创建独立 `temp/examples/ofstd-v2/**` consumer 根。

共享 host 只处理参数、结果和目录发现，不包含 case id、SDK import、SDK header 或业务逻辑；每个 `typescript/src/case.ts` 与 `cpp/src/main.cpp` 是该包唯一 case 真源。

## 仓库 runner 命令及前提

除 C++ `--list-json` 外，以下命令以维护者已经具备对应 runner 要求的布局、完整包闭包与工具链为前提。C++ 布局和 manifest 的定向测试已执行；真实示例编译、Web server 与整套示例验收未在本批执行。

```powershell
npm run check:example:ofstd
npm run build:example:ofstd:ts -- --package @openfsn/ofsl-numeric
npm run build:example:ofstd:ts -- --all
npm run run:example:ofstd:ts -- --run --package @openfsn/ofsl-numeric
npm run run:example:ofstd:web -- --package @openfsn/ofsl-numeric
npm run build:example:ofstd:cpp -- --package @openfsn/ofsl-numeric
npm run run:example:ofstd:cpp -- --list-json --all
npm run run:example:ofstd:cpp -- --ci-json --all
npm run test:example:ofstd
```

`--package` 可使用正式 package name、短目录名或 unit id；`--all` 逐包执行 11 个独立构建和运行，不生成 aggregate all-11 EXE。C++ 输出命名为 `OFSTD.CPP.<unit>.Example.exe`。

当前 TypeScript/Web runner 的适配缺口：`shared/packageCatalog.mjs` 固定读取 `dist/sdk/consumer/consumer-manifest.json`，foundation 包筛选还使用历史无 `target` 条件；S48 包记录已显式标记 `target: ts`。缺前置时应停止，不能复制源码、重建冻结候选、造 manifest 或恢复旧根输出。

C++ 构建和运行入口默认使用当前绑定布局的 Windows x64 `paths.sdk/modules/ofstd`，与 `build:profiles --profile ofstd` 的组合交付一致；调用方可通过 `OPENFSN_OFSL_OUTPUT_LAYOUT` 或布局参数绑定同一输出根、模式和候选。默认组合 manifest 必须匹配 OFSTD profile 的精确 unit 集合；交付还须包含所选 unit 的文件摘要，显式 Native-only 投影须绑定当前套件版本。`--list-json` 只读取 registry、包计划与示例 case 源码，不要求已物化 SDK。缺失交付或校验失败时不能回退历史根目录。

## 验收边界

- TypeScript 必须从正式 tgz 安装 public package 与 runtime，并加载真实 WASM；禁止 workspace/source fallback、mock 或重新打包。
- C++ CMake 输入只有本包示例 `main.cpp`；禁止 `add_subdirectory` OFSL、编译 Core/C API/wrapper `.cpp` 或把 `dist/**/src` 放入输入。
- 所有单元的 C++ SDK 均为零 STL / 零异常 Header-Only public surface，只需包含公开头并链接纯 C ABI Native 库。缺包、缺 DLL、缺 WASM 或头文件/C ABI 交付时必须 fail-closed，退出码为 `3`。
- C++/TypeScript 可只完成当前包；稳定 observation、status 与公开错误语义由独立验收比较。随机字节、墙钟时间、地址、句柄和调度顺序不进入 parity。

## 交付缺失时的判据

若 formal package assembly 没有输出 aggregate owner dependency closure，TypeScript consumer 会在离线安装或 module resolution 阶段退出 `3`。若 Native 交付缺失 Header-Only public headers 或纯 C ABI 库，C++ consumer 不会编译源码，而是保留 source-free link blocker。上述问题属于 OFSL producer 交付，不在示例中用 fallback 掩盖。

这是条件失败的说明，不表示当前 S48 仍缺少这些制品。S48/F 和 B5 本机验收以[本轮权威记录](../../docs/_tooling/plan/0045-plan0042-batched-closure-goal-plan.md#acceptancerecords-验收记录)为准；跨平台、OFSC 接收和正式 release 分列。新消费者先核对实际收到的包与 manifest，不把历史 runner 或旧失败描述当作当前发布状态。
