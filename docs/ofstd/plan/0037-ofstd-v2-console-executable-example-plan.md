---
id: ofsl-ofstd-v2-console-executable-example-plan
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: ofstd
version: "5.2"
datetime: "2026-08-29T23:31:19+08:00"
---

# title [OFSTD v2 TypeScript 与 C++ 消费者示例测试计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本计划为 OFSTD composition 的 11 个正式 package 各交付一份按真实 package name 归档的 TypeScript 示例和一份独立 C++ 控制台 EXE 示例；每包两种语言执行同一代表性用例，聚合入口只汇总逐包结果，不代替逐包构建与运行验收。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 声明本计划依赖的 OFSTD v2 升级计划 |
| `overview` | 固定示例测试目的、两条消费链和当前边界 |
| `scope` | 定义目录、覆盖范围、使用方式及非目标 |
| `architecture` | 定义 TS→JS/WASM 与 C++→头文件/库的直接消费关系 |
| `implementationPlan` | 给出基线、TS 示例、C++ EXE、对齐和文档步骤 |
| `testingAndAcceptance` | 定义真实构建/运行证据与结论上限 |
| `timeline` | 列出实施里程碑 |
| `risks` | 列出示例失真、源码回退、用例漂移等风险 |
| `structuredRules` | 提供绑定功能项的可审计规则 |
| `featureList` | 登记待交付代码、测试和文档 |
| `acceptanceRecords` | 记录本计划的审计状态 |
| `currentStatus` | 说明当前只完成计划、尚未实施 |
| `versionHistory` | 记录方案收敛过程 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSTD v2.0.0 Core 优先升级计划](./0036-ofstd-v2-0-0-breaking-public-surface-upgrade-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本计划不是建设新的测试 DSL、跨语言编译器、SDK 生成器或 release 流水线，而是补齐开发者最需要的“拿到 OFSTD SDK 后怎样调用”的示例测试代码。示例既是公开用法参考，也是黑盒消费 smoke：如果 SDK 包、头文件、库、WASM、公开 API、错误语义或生命周期存在问题，应由示例构建/运行失败直接暴露，禁止在示例内绕过或修补。

### platformModel [语言与运行面的正确关系]

实际只维护两种示例源代码：TypeScript 和 C++。Web、JavaScript、WASM、C ABI 都是这两条消费链中的交付或运行面，不分别复制示例：

```text
TypeScript 示例测试
  -> 使用正式 TypeScript SDK package
  -> 编译为 JavaScript
  -> Web/控制台 host 运行
  -> 通过正式 runtime/glue 加载真实 WASM

C++ 示例测试
  -> include 正式 C++ SDK 公开头文件
  -> link 正式 .lib，运行时加载 .dll
  -> C++ SDK 经稳定 C ABI 调用 Native 实现
  -> 生成 Windows 控制台 EXE
```

因此，本计划不新增独立 C 示例：C API 是 C++ SDK 下方的稳定 ABI/库边界，由 C++ SDK 示例链实际经过，但不作为第三份开发者示例源码。若未来需要面向纯 C 开发者的参考代码，应另立小计划，不与本计划混合。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSTD v2 composition 包含 11 个 contract unit：`foundation`、`numeric`、`math`、`binary`、`memory`、`collections`、`time`、`deterministic_random`、`atomic`、`synchronization`、`execution`。示例从现有 registry、交付 manifest 和公开 SDK 回读实际入口，不另建单元清单真源。

当前架构的 active SDK target 是 `ts` 与 `cpp_sdk`；JavaScript 由 TypeScript 派生，TypeScript SDK 走 WASM backend；C API、Native 与 WASM 是 always-emit 交付面。Node/PHP/Java/Python target 保持 frozen，本计划不会借“TS 控制台”恢复 Node SDK target；Node 如被使用，仅是运行编译后 JavaScript 的 host。

现有 C++ 消费链必须按真实产物验证。期望消费者只编译示例自身 `.cpp`，include SDK 公开头文件并链接 SDK/Native 库；如果当前 materialized C++ SDK 仍要求消费者编译 SDK wrapper `.cpp`，示例必须以可信失败暴露“C++ SDK 不是纯库消费”的交付问题，不得把 wrapper 源码偷偷加入 target。问题修复应回到 SDK 交付 owner，并在修复后复跑本示例，而不是把生成库职责塞进示例。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 维护者、SDK 开发者、问题排查人员和首次接入 OFSTD 的应用开发者。读者应能复制最小项目、看懂每个 API 调用、构建 TS/Web/WASM 与 C++/EXE 示例，并依据清晰输出定位是示例、SDK 包、链接、WASM 加载还是运行行为失败。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本计划新增 TypeScript/C++ 逐包示例、少量共享 host、运行脚本、对齐检查和 README，并统一修复实施中已登记的 OFSL package/export 与 C++ wrapper 预编译交付缺口。允许修改 package assembly、foundation package metadata 模板、Native CMake target、materialize/native artifact manifest 和对应 focused tests；禁止修改 DSL、IR、IDL、C ABI、Core 语义或恢复 frozen targets。计划不覆盖完整 matrix、性能测试、正式发布或全部 API 穷举。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### sourceLayout [建议目录]

```text
examples/ofstd-v2/
  README.md
  shared/
    typescript/                # 只负责参数、结果 envelope 与 Web/CLI host
    cpp/                       # 只负责参数、JSON、暂停与退出码
    packageCatalog.mjs        # 从正式 consumer manifest 派生 package/module
  packages/
    @openfsn/
      ofstd/                   # package identity: @openfsn/ofstd；module: foundation
        README.md
        typescript/package.json
        typescript/tsconfig.json
        typescript/src/case.ts
        cpp/CMakeLists.txt
        cpp/src/case.cpp
      ofsl-numeric/            # 其余目录同结构，名称与正式 package basename 一致
      ofsl-math/
      ofsl-binary/
      ofsl-memory/
      ofsl-collections/
      ofsl-time/
      ofsl-deterministic_random/
      ofsl-atomic/
      ofsl-synchronization/
      ofsl-execution/
tests/examples/ofstd-v2/
  exampleSourceContract.test.mjs
  exampleConsumerContract.test.mjs
  exampleParity.test.mjs
scripts/examples/ofstd-v2/
  build-typescript.mjs
  run-web.mjs
  build-cpp.mjs
  run-cpp.mjs
```

`packages/@openfsn/<name>` 镜像 scoped npm package identity；C++ 仍使用同一 package 目录，不另建按 module 命名的第二棵树。共享 host 不得保存 case 输入、预期、SDK import/include 或 package 清单；package 清单只能从正式 consumer manifest 派生。`examples/offline-smoke/**` 保持历史职责，不在本计划写集。

### deliverables [交付物]

| 交付物 | 形式 | 用途 |
|---|---|---|
| 11 份 TypeScript 示例 | 每个正式 package 一个独立 `package.json`、`case.ts` | 证明单包可安装、typecheck 并经真实 WASM 运行 |
| 11 份 Web/WASM 示例结果 | 共享薄 Web host + 每包独立 case | 证明每个 package 的正式 JS/runtime 能加载真实 WASM |
| 11 份 C++ 示例 | 每个正式 package 一个 `case.cpp` + `CMakeLists.txt` | 展示单包 public headers 和预编译库的正确用法 |
| 11 个 C++ 控制台程序 | `OFSTD.CPP.<module>.Example.exe` | Windows x64 逐包真链接、真运行；不以一个聚合 EXE 代替 |
| 11 份 package README + 聚合 README | 从空目录开始的单包命令与总矩阵 | package 名、目录名、命令、结果一一对应 |
| focused tests | source/consumer/parity tests | 防止源码回退、用例漂移和伪 WASM/EXE 通过 |

### sameCases [两种语言使用同一组用例]

每个 package 的 TypeScript 与 C++ 不共享 case 源文件，也不新增 Test DSL/Generator。每包两份示例必须使用相同的稳定 case id、输入和预期行为，例如 `OFSTD-NUMERIC-001`；聚合顺序由正式 manifest 派生，不另建第三份 case 真源。

对齐通过两层简单机制完成：

1. `--package <name> --list-json`：逐包 TS 与 C++ 输出一个 case id、module、package、title；聚合命令验证 11 个 package 全部存在且顺序与 manifest 一致。
2. `--package <name> --ci-json`：逐包两边输出 normalized observation；parity test 只比较同一 package 的确定性字段和相同错误语义，再汇总 11 行结果。

不得为追求“共享”引入 AST 转译、测试 IR、模板生成、动态 FFI 或通用脚本解释器。若某个 API 在两种 SDK 上的公开形态不同，允许两份示例以各自语言的自然写法调用，但 case id、输入和可观察预期必须保持一致。

### coverage [代表性覆盖]

每个 OFSTD unit 至少有一个 happy-path case；存在资源、错误或边界语义的 unit 再增加一个最小 case。首版不追求所有 API 穷举：

| unit | 示例重点 | 稳定验收 |
|---|---|---|
| `foundation` | 版本、capability、状态文本、secure random | 版本/状态/长度；不比较随机字节值 |
| `numeric` | 固定数值运算、转换、比较 | 固定输入输出，不依赖 locale |
| `math` | 代表性数学运算 | 精确值或公开规格容差 |
| `binary` | 固定端序读写 | 字节序列和读回值一致 |
| `memory` | Buffer/Bytes/UTF-8 | create/read/write/close 闭合 |
| `collections` | Value/List/Map/canonical JSON | 固定结构得到固定结果 |
| `time` | Duration 运算与 Clock 查询 | 不断言墙钟速度或 sleep 精度 |
| `deterministic_random` | 固定 seed 序列 | 使用同一公开 KAT |
| `atomic` | get/set/CAS/fetch | 固定状态迁移和完整释放 |
| `synchronization` | Mutex/Event/Queue | 等待有界、无死锁、完整释放 |
| `execution` | task/future/channel/thread | 有界任务、确定性消息、显式 unsupported |

实际方法名、参数和公开类型必须从实施时的 TS package 与 C++ public headers 回读，禁止从旧示例、计划示意或 Core 符号猜测。

### consumerOnly [真实消费者红线]

TypeScript 示例只能 import 正式 SDK package 的 public exports，并通过正式 runtime/glue 找到包内或 manifest 指定的 WASM；禁止 import `ofsl/**`、`scripts/**`、`dist/ts/**` 内部生成目录、sibling workspace 源码或测试专用 mock。

C++ 示例只能 include 对应交付包公开头文件，并链接 package manifest 允许的预编译 `ofsl_<unit>_cpp_sdk_static` wrapper archive 与既有 C ABI Native import/shared library。每个 target 的消费者编译输入只能包含对应 `packages/@openfsn/<name>/cpp/**` 与共享薄 host；禁止编译 `cpp/**`、`dist/**/src/**`、交付包 `src/**`、Generator wrapper `.cpp`、内部 object，禁止 `add_subdirectory` OFSL 或源码 fallback。

示例 runner 只能验证/复制已由独立 producer 批次形成的 SDK 产物到本轮 `temp/**` sandbox，不得在 consumer test 内调用 Generator、Core/Native producer、pack/materialize 或 release 命令。缺包、缺头、缺库、缺 WASM 或 package contract 不闭合时，应按具体 package 给出可读错误并退出非零。

### consoleContract [运行行为]

每个 TS 控制台与 C++ EXE 支持无参数运行本包 case、`--list-json`、`--ci-json`；聚合 runner 支持 `--package <name>` 与 `--all`。C++ 无参数模式在汇总后等待 Enter，保证逐包双击 EXE 时结果可见；`--ci-json` 不暂停。

每个 case 输出 `caseId`、`unit`、`status`、`summary`、`normalizedObservation` 和公开错误码。退出码：`0` 表示 required case 全部通过且仅有允许的 `UNSUPPORTED`；`1` 表示行为失败；`2` 表示参数错误；`3` 表示 SDK/package/library/WASM 前置失败。

随机值、真实时间、耗时、地址、句柄和调度顺序不进入 TS/C++ parity 比较。浮点容差、unsupported 条件和错误码必须来自现有公开规格，不能为了让两边相等临时放宽。

### nonGoals [非目标]

- 不新增 Test DSL、Test IR、Test Compiler、跨语言 runner Generator 或测试框架。
- 不新增独立 C 示例；C API 只作为 C++ SDK 下方的 ABI/库边界。
- 不复制 Web、JS、WASM 三套测试；三者复用同一 TypeScript suite。
- 不让 consumer runner 生成、修补或重新打包 SDK；producer 修复与 consumer 验收必须分阶段执行并分别保留证据。
- 不引用 OFSL 实现源码、内部构建目录、Junction/sibling 源码或 mock backend。
- 不覆盖全部 API、benchmark、压力测试、GUI、installer 或复杂演示应用。
- 不把 focused 示例通过声明为 full CI、全部平台、final candidate 或 release 完成。
- 不 push、tag、publish、deploy，也不提交 `dist/**`、`build/**`、`temp/**` 运行产物。

## architecture [实现架构]
> 要求：定义模块、依赖方向、输入输出、错误、状态、版本和单一真源。

### componentBoundary [组件边界]

| 组件 | 职责 | 禁止事项 |
|---|---|---|
| `packages/@openfsn/<name>/typescript/src/case.ts` | 仅实现该正式 package 的 TS case | 不保存其它 package case，不 import 内部源码 |
| `packages/@openfsn/<name>/cpp/src/case.cpp` | 仅实现该正式 package 的 C++ case | 不直调 Core/C API，不编译 SDK 源码 |
| package `CMakeLists.txt` | 只建立本 package 的 EXE target 与声明依赖闭包 | 不链接全部 11 个库，不 `add_subdirectory` OFSL |
| shared TS/C++ host | 参数、stdout/JSON、暂停与退出码 | 不包含 package 清单、case 输入、预期或 SDK 调用 |
| package catalog | 从正式 consumer manifest 派生 package/module/artifact | 不保存手写 package 清单或预期 observation |
| parity test | 逐包比较稳定 observation 并汇总 11 行 | 不替代两边真实运行，不排序掩盖缺包 |
| package/aggregate README | 展示单包命令、结果和问题定位 | 不描述内部实现为公共 API |

### dataFlow [数据与依赖方向]

```text
consumer manifest -> 11 package identities -> package-first directory/runner selection
per-package TS source -> installed public TS package -> JS/runtime -> real WASM -> package result JSON
per-package C++ source -> public headers + precompiled wrapper archive + C ABI Native library -> package EXE -> package result JSON
11 result JSON pairs -> per-package parity -> aggregate matrix
```

两条链分别验证对应 SDK 的真实公开入口。C++ SDK 内部可以经 C ABI 到 Native，但示例代码看不到 Core 或 C API 私有接线；TS SDK 可以经 JS glue 到 WASM，但示例代码不直接操作 raw WASM memory。

### isolation [隔离环境]

每次 focused 验收创建唯一目录：

```text
temp/examples/ofstd-v2/run-<head>-<timestamp>/
  packages/@openfsn/<name>/
    typescript/
      consumer/
      installed-package/
      out/
      result.json
      wasm-load.json
      consumer-receipt.json
    cpp/
      consumer/
      sdk/
      build/
      out/OFSTD.CPP.<module>.Example.exe
      result.json
      dependency-trace.json
    parity.json
  aggregate-result.json
```

TS trace 应证明 module resolution 和 WASM 路径只命中 sandbox 中的正式 package。C++ trace 应证明编译源仅为示例自身源码，OFSL 输入仅为 sandbox SDK 头文件、`.lib/.dll` 和受管系统库；checkout 内 OFSL 源码路径命中为 0。

### commandSurface [计划命令]

优先提供少量参数化命令，不复制 11 份 runner：

```powershell
npm run check:example:ofstd
npm run build:example:ofstd:ts -- --package @openfsn/ofsl-numeric
npm run run:example:ofstd:ts -- --package @openfsn/ofsl-numeric --ci-json
npm run run:example:ofstd:web -- --package @openfsn/ofsl-numeric
npm run build:example:ofstd:cpp -- --package @openfsn/ofsl-numeric
npm run run:example:ofstd:cpp -- --package @openfsn/ofsl-numeric --ci-json
npm run test:example:ofstd
```

所有 runner 还必须支持 `--all`。`test:example:ofstd` 串行运行 source contract、11 包 TS build/runtime、真实浏览器 WASM、11 包 C++ build/EXE runtime 和逐包 parity。package 名、module、artifact 与依赖闭包从正式 consumer manifest 回读，计划不建立第二清单入口。

### errorOwnership [问题归属]

| 失败位置 | 初步归属 | 示例计划行为 |
|---|---|---|
| public import/typecheck 失败 | TS SDK package/declaration | 保存最小错误，不改内部 import |
| WASM 文件、glue、exports 或加载失败 | TS runtime/WASM delivery | 保存真实浏览器日志，不 mock/fallback |
| C++ public header 编译失败 | C++ SDK header/generation | 保存 compile command，不 include 内部头 |
| `.lib` 缺失或 unresolved symbols | C++ SDK/Native delivery | 保存 link line，不编译 wrapper/Core 源码 |
| `.dll` 缺失或加载错误 | Native runtime packaging | 保存 loader 错误，不改系统 PATH |
| 两边稳定结果不同 | Core/SDK parity 或示例用例 | 先核对公开规格和两份 case，再转交对应修复 |

问题修复必须在正确 owner 下另行 RED→GREEN；示例代码只做最小复现和回归入口。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### batchABaseline [Batch A：公开消费入口与可信 RED]

- [x] 记录 `HEAD`、`git status --short`，保护现有脏文件和 `examples/offline-smoke/**`。
- [x] 从 registry、SDK package manifest、TS public exports、C++ public headers/link manifest 回读 11 units、版本和实际消费命令。
- [x] 建立最小 TS import/WASM load RED 和 C++ header/library/EXE RED；失败来自尚未存在的示例及真实 C++ 交付缺口，未用错误路径制造假 RED。
- [x] 确认现有 C++ SDK 预编译库未包含公开 wrapper 符号，记录独立 blocker；示例未生成 `.lib` 或修改 SDK producer。

### batchBTestInventory [Batch B：简单、可读、对齐的用例]

- [x] 为 11 units 定义稳定 case id、标题、固定输入和公开预期；每个 unit 保留一个代表性 happy path，并覆盖资源生命周期。
- [x] 在 TS 与 C++ 源码中用自然语言结构实现相同 case，未引入 Test DSL、Generator 或通用解释器。
- [x] 实现共同的 `--list-json` / `--ci-json` 输出字段和退出码，排除非确定字段。
- [x] 新增 source contract，拒绝内部 import/include、SDK 实现源码、mock、源码 fallback 和超 40K 文件。

### batchCTypeScript [Batch C：TypeScript、JavaScript、Web/WASM 示例]

- [x] 创建 `suite.ts`，只使用正式 TS SDK public exports，完成 11-unit 示例测试和清晰的资源释放/错误处理。
- [x] CLI host 复用同一 suite，生成并运行编译后 JavaScript 控制台示例，11/11 PASS。
- [x] Web host 复用同一 suite，在真实浏览器加载正式 WASM，页面显示 11/11 PASS，console error 为 0。
- [x] fresh sandbox 只安装 consumer manifest 指向的受管 tgz，receipt 记录模块解析、WASM 路径与 SHA-256；未使用 workspace/sibling/源码 fallback。

### batchDCpp [Batch D：C++ SDK 库消费者与 EXE]

- [x] 历史聚合 `ExampleSuite.*` 已由 Batch H 的 11 个逐包 `main.cpp` 替代；每个入口只 include 本包 C++ SDK public headers。
- [x] CMake 只使用现有交付文档/manifest 指定的 include/library 入口；未 add_subdirectory OFSL，未加入 wrapper/Core/C API 源码。
- [x] Windows x64 已逐包真编译、链接并生成 11 个 `OFSTD.CPP.<unit>.Example.exe`，运行 `--ci-json` 为 11/11 PASS、exit 0。
- [x] compile/link trace 的 OFSL 实现源码命中为 0；32 个公开 wrapper 符号缺口已由独立 `_cpp_sdk_static` archive 修复并物化。
- [ ] 从 Explorer 双击 EXE，确认结果可见并在汇总后等待 Enter；记录人工观察但不替代自动运行。

### batchEParityAndDocs [Batch E：结果对齐与开发者文档]

- [x] 比较 TS/C++ `--list-json`，case id、unit、title 和顺序完全一致。
- [ ] 比较两边 `--ci-json` 的稳定 observation、状态和公开错误码；差异必须给出 case id 与两侧值。
- [x] README 分别提供 TS CLI、Web/WASM、C++ CMake/EXE 的复制命令、预期输出和常见错误定位。
- [x] 已运行 focused tests、`ci:tooling`、AIAudit 和 `git diff --check`，并按分层结果更新计划及开发状态；`ci:tooling` 的 90 秒预算阻塞未被包装为通过。

### batchFPackageFirstRed [Batch F：11 package 目录与可信 RED]

- [x] 从正式 consumer manifest 派生 11 个 package identity，要求 `examples/ofstd-v2/packages/@openfsn/<name>/` 逐包存在 README、TS case、C++ case 与 CMake target；旧聚合目录已先产生可信 RED。
- [x] source contract 要求共享 host 不包含 case id、输入、预期或 SDK 调用；每个 package 目录只包含本包 case。
- [x] consumer contract 要求每个 C++ target 只链接本包声明的静态 SDK 依赖闭包并生成独立 EXE；聚合全量链接和 wrapper/Core/C API source fallback 已被测试拒绝。

### batchGProducerClosure [Batch G：OFSL producer 统一修复]

- [x] 修复 `@openfsn/ofstd` aggregate package：按 registry composition 复制 10 个 unit 的完整 `owners/` runtime/declaration 依赖，并生成明确的 `./<unit>`、`./<unit>/types` 与 `./<unit>/wasm` exports；禁止 root `export *`。
- [ ] aggregate assembly focused tests 已 GREEN；新的 packed fresh aggregate consumer 因当前 `EMSDK` 根缺少 `Emscripten.cmake` 未重打 tgz，保持环境阻塞，不挪用旧 tgz 宣称新 exports 已发布。
- [x] 为每个非 foundation unit 新增独立 `ofsl_<unit>_cpp_sdk_static` wrapper archive，仅编入本 unit 生成 wrapper；native test/demo 改为链接该 archive，foundation 保持 header-only。
- [x] wrapper archive 已纳入 Native build targets、materialize 与 native artifact readback；10 个 Windows archive 非空，11 个 source-free consumer EXE 均链接并运行成功，既有 C ABI shared/import/static library 身份和导出面未改。

### batchHPackageFirstExamples [Batch H：11 package 独立示例]

- [x] 创建 11 个按真实 scoped package name 归档的目录；每包分别实现一个自然语言 TS case、一个 C++ case、独立 package metadata/CMake target 和 README。
- [x] 参数化 runner 支持 `--package <name>` 与 `--all`，逐包创建隔离 sandbox、安装/复制正式产物并保存 TS/WASM/C++/parity 回执；共享层不保存 case 真源。
- [x] 每包生成 `OFSTD.CPP.<module>.Example.exe` 并真实运行；聚合入口只汇总 11 份逐包结果。

### batchIFinalAcceptance [Batch I：统一测试、独立验收与收口]

- [ ] producer focused tests、11 包 TS CLI/Web/WASM、11 包 C++ build/EXE runtime、逐包成功路径 parity、AIAudit、diff 与 secret 检查已完成；匹配范围 `ci:tooling` 仍因 90 秒阶段预算阻塞，故本项保持未完成。
- [x] 未参与实现的子代理已独立核对 11 个 package 目录、真实 artifact 路径、11 个 EXE、运行结果和 claim ceiling；P0=0，Foundation 错误路径与 aggregate tgz 两项 P1 blocker 保留，不标总体门禁完成。
- [x] 已同步 Plan、README、开发索引、root log/progress/tasklist并按主题本地提交；未 push/tag/publish/release。

## testingAndAcceptance [测试与验收]
> 要求：分层定义可执行验收证据与结论上限。

| 层 | 必须证据 | 通过标准 | 声明上限 |
|---|---|---|---|
| Source contract | `exampleSourceContract.test.mjs` | manifest 派生 11 个 package 目录；每包 TS/C++ 各一个 case；共享 host 无 case 真源；无内部源码/mock/fallback | `EXAMPLE_SOURCE_GREEN` |
| Aggregate package | assembly + packed fresh consumer | `@openfsn/ofstd/<unit>` 10 个子路径、owners 声明/runtime 依赖与 WASM 全部闭合 | `OFSTD_AGGREGATE_PACKAGE_GREEN` |
| TS consumer | 11 个 public package typecheck/build + CLI runtime | 每包正式 import 成功、独立 case FAIL=0、exit 0；11 行全部闭合 | `TS_PACKAGE_EXAMPLES_GREEN` |
| Web/WASM | 逐包真实浏览器 + WASM load evidence | 11 个 package 的真实 WASM path/digest/exports 闭合；FAIL=0 | `WEB_WASM_PACKAGE_EXAMPLES_GREEN` |
| C++ static SDK delivery | Native build/readback + symbol/consumer check | wrapper 符号存在于正式 `_cpp_sdk_static` archive；C ABI shared/import/static 身份不变；不要求 consumer 编译 wrapper | `CPP_STATIC_SDK_GREEN` |
| C++ consumer build | 11 个 CMake/compile/link trace | 每包只用 public headers/precompiled static dependency closure；实现源码命中0；11 个 EXE 均存在 | `CPP_PACKAGE_EXAMPLES_BUILD_GREEN` |
| C++ EXE runtime | 11 个真 EXE `--ci-json` + 代表性人工双击 | 每包 case FAIL=0、exit 0；无参数结果可见 | `CPP_PACKAGE_EXAMPLES_RUNTIME_GREEN` |
| TS/C++ parity | `exampleParity.test.mjs` | 11 个 package 的稳定 observation/status/error 逐项一致并形成 parity receipt | `PACKAGE_EXAMPLE_PARITY_GREEN` |
| Repository gate | matched CI + audit + diff check | 真实 exit 0，AIAudit blocking=0 | 不证明 release/final candidate |

单项或部分 package 通过不得替代其它层。11 行中任一 package 缺包、缺 WASM、缺静态库、链接失败或缺 EXE都必须精确标记 `BLOCKED`，不得降级成 `UNSUPPORTED`；禁止用消费者编译 SDK wrapper 源码换取通过。

本计划最高声明为 `OFSTD v2 package-first TypeScript/Web/WASM and C++ consumer examples GREEN`，仅证明 11 个正式 package 都具备按包名归档的可复制 TS/C++ 示例，并通过本机 Windows x64 的真实 package/WASM/static SDK/EXE/parity 验收；不证明全部 API、纯 C 示例、全部 OS/browser matrix、full CI、final candidate 或 release 完成。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| M0 Plan baseline | 计划审计并形成独立基线 | 0.5 天 | docs-only baseline |
| M1 Public consumer RED | 回读现有 SDK 并建立可信失败 | 0.5 天 | TS/WASM 与 C++ RED/阻塞证据 |
| M2 Example code | 完成两份可读示例与 11-unit 用例 | 1–2 天 | TS/Web 与 C++ source |
| M3 Runtime | 真实浏览器 WASM 与 Windows EXE | 1 天 | runtime outputs/traces |
| M4 Parity/docs | 对齐测试、README、门禁与状态同步 | 0.5–1 天 | examples GREEN 或精确 blocker |
| M5 Package-first baseline | 将聚合示例拆为 11 个真实 package 目录并建立 RED | 0.5 天 | package-first Plan/RED |
| M6 Producer closure | aggregate exports/owners 与 C++ static wrapper 交付闭合 | 1 天 | producer tests/artifacts |
| M7 Per-package runtime | 11 包 TS/Web 与 11 个 C++ EXE 逐包运行 | 1–2 天 | package receipts/parity |
| M8 Independent closeout | 独立验收、文档同步与本地提交 | 0.5 天 | package-first GREEN 或精确 blocker |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| 示例演变成测试框架/生成器 | 开发者难读、范围膨胀 | 只保留两份自然语言代码和薄 host |
| TS/Web 使用 workspace 或 mock | 未验证真实 SDK/WASM | fresh package sandbox + module/WASM trace |
| C++ 示例编译 SDK wrapper/Core 源码 | 伪装成库消费者 | compile trace 零源码命中，缺库即 blocker |
| TS 与 C++ case 漂移 | 无法比较、参考不一致 | 相同 case id + list/runtime parity test |
| 为 parity 比较非确定值 | 时间/随机/调度导致 flaky | 只比较稳定 observation，公开规格决定容差 |
| 示例覆盖过多 API | 文件过大、难以理解 | 每 unit 代表性用例，复杂验证留在既有测试体系 |
| 发现 SDK 问题后在示例内修补 | 责任错位、问题被掩盖 | 保留最小复现，转交 SDK owner 修复后复跑 |
| 单条路径通过被报成整体完成 | 证据越界 | TS、Web/WASM、C++ build/runtime、parity 分层状态 |
| 11 份示例复制共享逻辑 | 漂移和第二真源 | 只共享 host/result envelope；case 调用与预期留在包目录 |
| package 目录由手写清单驱动 | 与 consumer manifest 漂移 | catalog 和测试只从正式 manifest 派生 |
| wrapper archive 与 Native 库职责混淆 | C++ ABI 污染 C ABI DLL 或产生重复符号 | 独立 `_cpp_sdk_static` 只含本unit wrapper；C ABI shared/import/static保持原身份，consumer trace要求wrapper source命中0 |

### ofslFindings [OFSL 本体问题登记]

| 编号 | 当前证据 | 影响与后续 |
|---|---|---|
| `OFSL-EXAMPLE-001` | aggregate `openfsn-ofstd-2.0.0.tgz` 只有根/wasm exports；`units/**` 又缺 `owners/` runtime/declaration 依赖 | Batch G 同时修 aggregate 子路径 exports 与 owners 依赖闭包；不在示例或 Foundation 根入口 `export *` |
| `OFSL-EXAMPLE-002` | MSVC configure/compile 成功且 `implementationSourceHits=[]`，只链接 C ABI import libraries 时出现 32 个 public C++ wrapper unresolved externals，`LNK1120` | Batch G 新增独立 `_cpp_sdk_static` wrapper archive并纳入正式交付；逐包消费者链接wrapper archive+C ABI Native library，不导出MSVC C++符号到C ABI DLL |
| `OFSL-EXAMPLE-003` | V2 TS Foundation 经 runtime 抛带 `code/name` 的 `OFSLError`，`Foundation.hpp.ejs` 的 C++ `SecureRandom::fill` 却只抛无结构的 `std::runtime_error` | OPEN：成功路径 parity 已 GREEN，错误路径不得标 GREEN；后续统一修 Foundation C++ 结构化错误并补失败向量，禁止示例虚构不存在的 `openfsn::foundation::OFSLError` |
| `OFSL-EXAMPLE-004` | npm 10 下文档化命令 `npm run build:profiles -- --profile ofstd --release-version 2.0.0` 实际传成位置参数 `ofstd 2.0.0`，runner 报 `未知 profile: 2.0.0` | OPEN：修正公开 npm 入口或参数包装测试；本轮仅用直接 Node 入口继续，不把命令失败误报为 profile 编译失败 |
| `OFSL-EXAMPLE-005` | `ci:tooling` 给整个 `test:executable-contracts` 阶段 90 秒预算并超时；同一脚本直接运行20/20 PASS但耗时104.5秒，其中subprocess JSON typed args约49秒 | OPEN：后续统一分析慢项与阶段预算，不能用直接PASS冒充`ci:tooling` GREEN，也不在示例批次擅自放宽全局门禁 |

### rollbackStrategy [回退策略]

实施失败时保留真实 blocker，不以 reset/restore 覆盖现场。允许写集仅为 `examples/ofstd-v2/**`、`tests/examples/ofstd-v2/**`、`scripts/examples/ofstd-v2/**`、根 `package.json` 示例命令、`scripts/sdk/assemble-ofstd-package.mjs`、`generator/templates/foundation/package.json.ejs`、`cmake/ofsl-module.cmake`、`scripts/native/build-module-native.mjs`、`scripts/sdk/materialize-delivery.mjs`、`scripts/release/lib/native-artifacts.mjs`、对应 focused tests与受管状态文档；临时内容仅在确认属于本轮且位于 `temp/examples/ofstd-v2/**` 后清理。

### stopConditions [停止条件]

- 正式 SDK package/manifest/public headers 无法确定实际消费入口时，停止并报告交付 blocker，不猜 API 或库名。
- TS 只能通过内部源码、workspace 或 mock 运行时，停止 TS/Web GREEN。
- C++ 只能通过编译 SDK/Core/C API 实现源码完成链接时，停止 C++ GREEN。
- 示例需要修改公开契约、C ABI、Core 语义或新增能力才能通过时，停止并转交独立功能/修复计划；package metadata、assembly 与既有 C++ SDK 静态交付闭包属于本计划已授权 producer 修复。
- 需要安装/升级工具链、浏览器或修改 PATH/注册表时，先完成有界只读盘点并取得用户授权。
- 发现 Junction/symlink、外部包目标或用户脏文件与写集冲突时，停止写入并保留现场。
- 本计划未形成独立 baseline 前不得开始代码实施。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/two-source-examples: MUST只维护TypeScript和C++两种示例测试源码，不新增Test DSL或runner生成器; bind=feature/typescript-example,feature/cpp-example,feature/example-tests
- policy/same-cases: TS与C++ MUST使用相同case id、输入、预期和顺序，并通过list/runtime parity验证; bind=feature/typescript-example,feature/cpp-example,feature/example-tests
- policy/ts-public-package: TS/Web MUST只引用正式SDK package并加载真实WASM，禁止workspace/源码/mock; bind=feature/typescript-example,feature/example-tests
- policy/cpp-binary-consumer: C++ MUST只用public headers和预编译lib/dll，OFSL实现源码编译数为0; bind=feature/cpp-example,feature/example-tests
- policy/consumer-only: 示例命令 MUST不生成、修补、pack或materialize SDK，缺交付物时fail-closed; bind=feature/typescript-example,feature/cpp-example,feature/example-tests
- policy/representative-coverage: 两种示例 MUST覆盖OFSTD 11 units的代表性happy path及必要边界/生命周期; bind=feature/typescript-example,feature/cpp-example
- policy/developer-readable: 示例 MUST保持自然语言惯用写法、清晰错误处理且单文件小于40K; bind=feature/typescript-example,feature/cpp-example,feature/example-docs
- policy/package-first-layout: 11个正式package MUST按`examples/ofstd-v2/packages/@openfsn/<name>`归档且每包独立拥有TS case、C++ case、CMake target和README; bind=feature/package-first-layout,feature/typescript-example,feature/cpp-example,feature/example-docs
- policy/producer-delivery-closure: aggregate package MUST闭合10个unit子路径exports与owners依赖，非foundation C++ wrapper MUST由独立预编译`_cpp_sdk_static` archive提供且consumer编译命中为0，既有C ABI库身份MUST不变; bind=feature/aggregate-package-closure,feature/cpp-static-sdk-closure,feature/example-tests
- policy/exe-required: Windows x64 MUST逐包生成并真运行11个`OFSTD.CPP.<module>.Example.exe`; bind=feature/cpp-example,feature/example-tests
- policy/claim-ceiling: 总结 MUST不超过TS/Web/WASM与C++消费者示例GREEN; bind=feature/example-tests,feature/example-docs

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/package-first-layout: pending: 建立11个scoped package目录、双语言case、CMake与README; type=code; files=examples/ofstd-v2/packages,examples/ofstd-v2/shared; tests=tests/examples/ofstd-v2/exampleSourceContract.test.mjs
- feature/aggregate-package-closure: pending: 闭合@openfsn/ofstd子路径exports与owners依赖; type=code; files=scripts/sdk/assemble-ofstd-package.mjs,generator/templates/foundation/package.json.ejs; tests=tests/release/ofstdPackageAssembly.test.mjs
- feature/cpp-static-sdk-closure: pending: 交付独立`_cpp_sdk_static` wrapper archive且保持C ABI库身份; type=code; files=cmake/ofsl-module.cmake,scripts/native/build-module-native.mjs,scripts/sdk/materialize-delivery.mjs,scripts/release/lib/native-artifacts.mjs; tests=tests/ofstd/check-active-native-drivers-v2.mjs,tests/sdk/materialize-delivery-scope.test.mjs
- feature/typescript-example: pending: 形成11包逐包CLI与真实Web/WASM证据; type=code; files=examples/ofstd-v2/packages,examples/ofstd-v2/shared,scripts/examples/ofstd-v2; tests=tests/examples/ofstd-v2/exampleConsumerContract.test.mjs
- feature/cpp-example: pending: 形成11个独立CMake target/EXE与逐包运行证据; type=code; files=examples/ofstd-v2/packages,examples/ofstd-v2/shared,scripts/examples/ofstd-v2; tests=tests/examples/ofstd-v2/exampleConsumerContract.test.mjs
- feature/example-tests: pending: 闭合逐包source/consumer/runtime/parity和producer回归; type=code; files=tests/examples/ofstd-v2,tests/release/ofstdPackageAssembly.test.mjs,package.json; tests=tests/examples/ofstd-v2
- feature/example-docs: pending: 更新11份README、聚合矩阵、Plan和开发状态; type=doc; files=examples/ofstd-v2,docs/ofstd/plan/0037-ofstd-v2-console-executable-example-plan.md,docs/development/README.md; tests=docs/ofstd/plan/0037-ofstd-v2-console-executable-example-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### currentAcceptance [当前验收]

- test/package-first-independent-acceptance: pass: 未参与实现的子代理独立确认11个正式包目录、11个C++ EXE直接运行exit0、11/11 PASS、10个非Foundation wrapper archive非空、compile trace实现源码命中0及temp未被跟踪；P0=0，P1/P2 blocker保持限高; covers=policy/package-first-layout,policy/cpp-binary-consumer,policy/exe-required,policy/claim-ceiling; reviewed=Codex独立验收子代理; datetime=2026-08-29T23:31:19+08:00
- test/package-first-aiaudit: pass: AIAudit第二轮exit0且changed-set blocking=0，staged secret检查两批均matches=0，diff check通过；文档长度与既有生成制品规则保留warning，不替代ci:tooling; covers=policy/consumer-only,policy/developer-readable,policy/claim-ceiling; reviewed=Codex主代理; datetime=2026-08-29T23:31:19+08:00
- test/package-first-runtime-parity: pass: 正式consumer manifest派生的11个package均完成独立TS/WASM离线安装与真实运行，11个source-free C++ target均生成并运行`OFSTD.CPP.<unit>.Example.exe`；example tests 10/10 PASS，稳定observation/status/errorCode逐包一致; covers=policy/package-first-layout,policy/ts-public-package,policy/cpp-binary-consumer,policy/exe-required,policy/claim-ceiling; tests=tests/examples/ofstd-v2/exampleSourceContract.test.mjs,tests/examples/ofstd-v2/exampleConsumerContract.test.mjs,tests/examples/ofstd-v2/exampleParity.test.mjs; reviewed=Codex主代理; datetime=2026-08-29T23:01:28+08:00
- test/package-first-web-wasm: pass: 单一受控本地服务暴露11个`/<unit>/`隔离路由，应用内浏览器逐页加载真实package/WASM，11/11 PASS且新标签页console warnings/errors为0; covers=policy/package-first-layout,policy/ts-public-package,policy/consumer-only,policy/representative-coverage; reviewed=Codex主代理; datetime=2026-08-29T23:01:28+08:00
- test/foundation-error-path-parity: blocked: Foundation成功向量两端PASS，但TS runtime提供结构化OFSLError而C++ V2 Foundation仅抛std::runtime_error，失败路径code/name尚未对齐；本轮不扩大到语义修复; covers=policy/same-cases,policy/claim-ceiling; reviewed=Codex主代理; datetime=2026-08-29T23:01:28+08:00
- test/aggregate-repack-environment: blocked: aggregate exports/owners代码与focused assembly tests已通过，但当前EMSDK指向空的build/emsdk且缺Emscripten.cmake，无法重新生成WASM并重打新的aggregate tgz；11包示例使用既有正式tgz，不据此宣称新aggregate package GREEN; covers=policy/producer-delivery-closure,policy/claim-ceiling; reviewed=Codex主代理; datetime=2026-08-29T23:01:28+08:00
- test/tooling-ci-budget: blocked: ci:tooling前13阶段通过后在test:executable-contracts的90秒预算超时；同一20项契约直接运行20/20 PASS、104.5秒，故代码契约GREEN但tooling聚合门禁不得标GREEN; covers=policy/claim-ceiling; reviewed=Codex主代理; datetime=2026-08-29T23:01:28+08:00
- test/package-first-expansion-authorized: pass: 用户纠正的11个正式package name目录、11个TS/Web/C++示例与11个独立EXE已实施并实跑；聚合入口未替代逐包验收; covers=policy/package-first-layout,policy/producer-delivery-closure,policy/exe-required,policy/claim-ceiling; reviewed=Codex主代理; datetime=2026-08-29T23:01:28+08:00
- test/cpp-host-error-contract: pass: C++ host已将UNSUPPORTED从失败计数和退出1中排除；仅SDK OFSLError映射公开code/name，generic exception不再把what文本冒充错误名；短source/consumer共6/6 PASS; covers=policy/same-cases,policy/developer-readable,policy/claim-ceiling; tests=tests/examples/ofstd-v2/exampleSourceContract.test.mjs,tests/examples/ofstd-v2/exampleConsumerContract.test.mjs; reviewed=Codex主代理; datetime=2026-08-29T18:35:52+08:00
- test/repository-tooling-gate: pass: npm run ci:tooling的18 stages于138.0秒全部通过；AIAudit exit 0、blocking 0，git diff --check通过；warnings保持非阻塞且不替代运行验收; covers=policy/consumer-only,policy/developer-readable,policy/claim-ceiling; tests=tests/examples/ofstd-v2/exampleSourceContract.test.mjs,tests/examples/ofstd-v2/exampleConsumerContract.test.mjs; reviewed=Codex主代理; datetime=2026-08-29T18:30:00+08:00
- test/typescript-consumer-contract: pass: runner受控temp根与C++零实现源码消费边界通过，且TS CLI/Web真实运行均11/11 PASS; covers=policy/ts-public-package,policy/consumer-only,policy/representative-coverage; tests=tests/examples/ofstd-v2/exampleConsumerContract.test.mjs; reviewed=Codex主代理; datetime=2026-08-29T18:16:00+08:00
- test/web-wasm-runtime: pass: in-app browser加载fresh consumer页面，真实WASM同一suite共11/11 PASS、console error为0并取得整页截图; covers=policy/ts-public-package,policy/consumer-only,policy/representative-coverage; reviewed=Codex主代理; datetime=2026-08-29T18:08:00+08:00

### blockedAndBaselineAcceptance [阻塞与基线验收]

- test/focused-example-suite: blocked: source/consumer/list parity及新增C++ host错误契约均通过；C++ runtime parity因预编译库缺32个wrapper符号退出3，未形成EXE; covers=policy/same-cases,policy/cpp-binary-consumer,policy/exe-required,policy/claim-ceiling; reviewed=Codex主代理; datetime=2026-08-29T18:05:00+08:00
- test/typescript-consumer-runtime: pass: fresh sandbox离线安装受管tgz并记录11个WASM digest，CLI真实执行11/11 PASS、exit 0; covers=policy/ts-public-package,policy/consumer-only,policy/representative-coverage; reviewed=Codex主代理; datetime=2026-08-29T18:02:00+08:00
- test/cpp-source-free-link: blocked: VS2022 BuildTools配置与示例源码编译成功，implementationSourceHits为空；链接正式11个unit预编译库时报LNK1120与32个unresolved externals，runner按前置阻塞退出3; covers=policy/cpp-binary-consumer,policy/consumer-only,policy/exe-required; reviewed=Codex主代理; datetime=2026-08-29T18:00:00+08:00
- test/plan-baseline-commit: pass: 受管Plan0037 v4.1及四份状态索引已形成独立docs-only提交a9295705730b876a360fac06ffce1d926dbed936，随后才解锁代码实施; covers=policy/claim-ceiling; reviewed=Codex主代理; datetime=2026-08-29T17:10:23+08:00
- test/plan-simple-consumer-examples-audit: pass: v4.0 PlanV1诊断为managed-valid，定向audit exit 0、blocking 0、warning 0；validation为not-run，代码/WASM/EXE均未实施或验收; covers=policy/two-source-examples,policy/same-cases,policy/ts-public-package,policy/cpp-binary-consumer,policy/claim-ceiling; reviewed=Codex主代理; datetime=2026-08-29T16:38:08+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

`active / package-first-success-path-green-with-blockers`。11 个正式 package 目录、11 个 TS/WASM 运行、11 个 Web 路由、11 个独立 C++ EXE 与成功路径 parity 已 GREEN，独立验收与 AIAudit 已通过；aggregate 新 tgz、Foundation 错误路径和 `ci:tooling` 仍阻塞更高声明。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

后续按统一 OFSL 修复批次处理 Foundation 结构化错误、aggregate 重新打包环境与 `ci:tooling` 预算；本计划维持 package-first 本机成功路径 GREEN，不扩大为 release/final candidate。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

v5.2 已从 consumer manifest 派生精确 11 个 package-first 目录；11 个 TS/WASM、11 个应用内浏览器路由、11 个 source-free C++ EXE 及成功路径 parity 全部 PASS，producer 已形成 10 个非 Foundation wrapper archive并正式物化。独立验收 P0=0，AIAudit blocking=0，代码与示例已分别提交为 `349802a3`、`2bfaee2c`。未闭合项为：当前 EMSDK 缺失导致新 aggregate tgz 未重打；Foundation 失败路径结构化错误未跨语言对齐；`ci:tooling` 阶段预算不足。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

| 版本 | 日期 | 修改人 | 变更摘要 |
|---|---|---|---|
| 5.2 | 2026-08-29 | Codex | 独立验收P0=0且AIAudit blocking=0；签package-first本机成功路径GREEN并保留三项上层blocker |
| 5.1 | 2026-08-29 | Codex | 记录11包TS/Web/C++ EXE与parity GREEN；保留aggregate重打环境阻塞、Foundation错误路径和npm参数入口问题 |
| 5.0 | 2026-08-29 | Codex | 按用户纠正改为11个正式package-first目录、11个TS/C++示例与11个EXE；授权统一修aggregate exports/owners和C++ static wrapper交付后逐包验收 |
| 4.3 | 2026-08-29 | Codex | 独立验收后修正UNSUPPORTED退出码与公开错误映射；ci:tooling、AIAudit及短回归通过，C++ 32符号阻塞保持不变 |
| 4.2 | 2026-08-29 | Codex | 完成TS CLI与真实Web/WASM 11/11；完成C++示例源码并登记aggregate exports与32个C++ wrapper链接缺口，C++/runtime parity保持blocked |
| 4.1 | 2026-08-29 | Codex | 用户授权按计划实施；计划转 active，固定先提交 docs-only baseline、分权派发示例/测试/验收并集中登记 OFSL 本体问题 |
| 4.0 | 2026-08-29 | Codex | 按用户确认收敛为TS与C++两份直接SDK消费者示例；TS复用到JS/Web/WASM，C++只用头文件和库生成EXE；删除测试DSL/生成器和OS矩阵 |
| 3.1 | 2026-08-29 | Codex | 中间讨论稿曾引入Test DSL/Test IR/多语言runner生成，已由v4.0整体废止 |
| 3.0 | 2026-08-29 | Codex | 纠正平台为Web/TS/WASM/C/C++，但方案仍过度复杂，已废止 |
| 2.0 | 2026-08-29 | Codex | 历史误将平台扩展为五个Native OS/arch，已废止 |
| 1.2 | 2026-08-29 | Codex | 识别现有fresh consumer可能仍编译C++ SDK wrapper源码 |
| 1.0 | 2026-08-29 | Codex | 首版Windows控制台EXE示例计划 |
