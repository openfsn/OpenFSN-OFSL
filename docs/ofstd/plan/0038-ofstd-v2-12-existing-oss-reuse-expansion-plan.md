---
id: ofsl-ofstd-plan-0038-v2-12-existing-oss-reuse-expansion
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: ofstd
version: "0.6.0"
datetime: "2026-12-09T09:40:00+08:00"
---

# title [v2.12.0 OFSTD 零新增开源库复用扩展方案（StringOps、Channel广播、Timer、BigInt与校验）]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

零新增开源库且保护 `2.10.1` 固定槽，经 `ofsl_libunicode` 与每目标超集 Botan profile 解耦，完成 `OFSTD` `v2.12.0` `StringOps`/`crc32`/`adler32`/`Timer`/`Channel`广播/`BigInt`/确定性随机扩展、闭合 `OFSL-EXAMPLE-003` 及全 12 单元三端验收（`Path` 归 `uri`、流式压缩归 `RFC-0047` `compression`、CSPRNG 归 `crypto`）。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 指向 `Plan0009` 语言级标准库演进总方案 |
| `overview` | 本方案目的、门禁、API 归属与保护边界 |
| `scope` | 零新增库复用映射、Layer 0 超集与写集 |
| `implementationPlan` | B1–B4 批量实施、互斥车道与验收步骤 |
| `timeline` | B1–B4 里程碑、节奏与交付物 |
| `risks` | 宏污染、Botan 超集、异步同源与固定槽缓解 |
| `structuredRules` | 本方案强约束规则 `policy/*` |
| `featureList` | Layer 0、6 单元契约、3 车道与三槽验收清单 |
| `acceptanceRecords` | 方案起草与各批次验收记录 |
| `currentStatus` | 当前阶段、目标与进度摘要 |
| `versionHistory` | 修订历史 |
## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan0009 语言级标准库演进总方案](../../_cross-module/plan/0009-ofsl-language-stdlib-evolution-master-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

落实 `Plan0009` `v2.12.0` 扩展，复用 `third_party/` 与 `execution_timer.cpp`(587行)，承接 `Plan0051(P51-A)` Botan 制品框架为 `numeric` 开启后置 `$<LINK_ONLY:ofsl_botan_sha256_bigint>` 链接，修复 `execution_timer.cpp:510,531` Windows Loader Lock 死锁隐患，并修 `host.{hpp,ts}` 与 10 单元示例适配整数 `code` **仅闭合 `OFSL-EXAMPLE-003`**。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`OFSTD` 含 11 单元（`v2.12.0` 并入 `RFC-0046` 第 12 单元 `debug` 仅留 `Console`/计时）。归属重构：`Path` 归 `uri`、`ZlibStream` 归 L2 `compression`、取消 `EventBus`（`EventEmitter`/`Promise`/`Assert` 归 `ofsc_thin_wrapper`）改扩 `execution.Channel` 广播、CSPRNG 归 `crypto` Track A。Botan 直编 `src/lib`、单一 `build.h`、物化头文件与三档清单已由 `v2.11.0` `Plan0051(P51-A)` 完成。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

`OFSTD`、CMake/DAG 维护者、`OFSC` 对接方与只读审计者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

待 `RFC-0041`/`0046`/`0047` `accepted`、`v2.11.0`（含 `Plan0051(P51-A)`）就绪及 `VIR-023` 核对。禁新增库、平行 `ofsl_botan`、改 `Foundation` 7 符号/`RFC-0013`/`Plan0036`/`2.10.1` 及主链。`featureList` 原 ID 只增不改。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### existingOssReuse [既有开源库复用、API 归属与 Layer 0 映射]

| 能力 | 单元 | 复用 `third_party/` | Layer 0 / 依赖与归属策略 |
|---|---|---|---|
| `StringOps`/`UTF8` | `memory` | `libunicode.{c,h}`,`libunicode-table.h`,`cutils.h` | 建 `cmake/ofsl-libunicode.cmake`（`cutils.h` `PRIVATE` 隔离防 `_WIN32` 污染）；`Path` 归 `uri`（`PosixPath`/`Win32Path`+`file://` 互转，守 `OFSTD-Architecture.md:151`）；`MIT AND Unicode-3.0` |
| `crc32`/`adler32` | `binary` | `third_party/zlib` | 仅留纯二进制与轻量校验；`ZlibStream` 归独立 L2 `compression`（`RFC-0047`+`ofsl_zlib`） |
| `Timer`/`sleep`/`Channel`广播 | `time`/`execution` | `execution_timer.cpp`(587行)+`ofsl-libuv.cmake` | 取消 `EventBus` 改扩 `execution.Channel`(`:83`) 广播（深4096/订阅256）及 `Timer`/`Thread.sleep`；整改 `:510,531` 消除静态析构 `uv_thread_join` 引发 Windows `DLL_PROCESS_DETACH` Loader Lock 死锁 |
| 有界 `BigInt` | `numeric` | `third_party/botan`（唯一 `ofsl_botan`） | 承接 `v2.11.0` `Plan0051(P51-A)` 已完成的 `src/lib` 直编、单一 `build.h`、物化 `include/{public,internal}/botan/` 与三档清单；B1 专责为 `numeric` 接通后置 `$<LINK_ONLY:ofsl_botan_sha256_bigint>`；补负数二补码位运算、2..36进制 `toString`、`asIntN` 与 `4096-bit` 上限 |
| 非安全随机与示例 | `deterministic_random`/示例 | 既有 `Engine`+`OFSLError` | CSPRNG 归 `crypto` Track A；增 `Engine` 版 `uniformInt`/`Float`/`uuidFromEngine`；修 `host.{hpp,ts}` 与 10 单元示例适配整数 `code`，仅闭合 `OFSL-EXAMPLE-003`（负向用例 `status: "PASS"`/退出码 `0`） |

### batchWriteSet [B1–B4 分批精确写集]

| 批次 | 写集路径 | 主要改动内容 |
|---|---|---|
| **B1** | `cmake/ofsl-libunicode.cmake`、`CMakeLists.txt:126-131`、`scripts/cmake/module-third-party-build-plan.mjs:77,97`、`cmake/ofsl-native-{module,plan}.cmake`、根 `THIRD_PARTY_NOTICES`、`third_party/libregexp/.ofsl-vendor-marker.json`、`scripts/sdk/component-package-{web,build}.mjs`、`scripts/wasm/wasm-artifact-freshness.mjs`、`tests/sdk/packageWasmAssetResolution.test.mjs` | 建 `ofsl_libunicode`（`cutils.h` `PRIVATE`）；承接 `Plan0051(P51-A)` Botan 框架为 `numeric` 开启后置 `$<LINK_ONLY:ofsl_botan_sha256_bigint>`；新建根 `THIRD_PARTY_NOTICES` 随包，marker 设 `MIT AND Unicode-3.0`；`freshness` 补 4 源码且确保 `packageWasmAssetResolution.test.mjs:60-76` `'numeric'` 夹具走 `hashExistingPaths` 不报 `ENOENT`；`check-module-dependency-dag.mjs` 仅扫 `cpp/**`，Layer 0 归 CMake |
| **B2** | `ofsl/dsl/modules/{memory,binary,time,execution,numeric,deterministic_random}/*.ofsl.ts`、`ofsl/registry/v2-public-surface.json`（按需）、`tests/generator/v2TsBindingContract.test.mjs` | 单次冻结 6 单元；`VIR-023` 优先以精细 `public_subject` + 既有 `closedVerbs` + `@ofsl.public_method` 投影（确需新增通用动词由 `v2.12` 唯一 Integrator 单次升序合入 `v2-public-surface.json`）；同步 `v2TsBindingContract` 基线 |
| **B3-1** | `cpp/core/memory/`、`cpp/core/binary/`、黄金向量 | 实现 `StringOps`/`UTF8`（`ofsl_libunicode`）与 `crc32`/`adler32` Core |
| **B3-2** | `cpp/core/numeric/`、`cpp/core/deterministic_random/`、`examples/ofstd-v2/shared/{cpp/host.hpp,typescript/host.ts}`、`examples/ofstd-v2/packages/@openfsn/ofsl-{atomic,binary,collections,deterministic_random,execution,math,memory,numeric,synchronization,time}/cpp/src/main.cpp`、`examples/ofstd-v2/packages/@openfsn/ofstd/` | 实现 `BigInt`（4096-bit）与 `Engine` 随机；`host.{hpp,ts}` 序列化整数 `errorCode.code` 并用 `Capability::query(0)` 构造失败向量；其余 10 个单元 `main.cpp` 统一去掉 `std::to_string(error.code)` 适配整数 `PublicErrorCode::code`；`OFSL-EXAMPLE-003` 捕获 `OFSLError`(`code === -2`) 产出 `status: "PASS"`（退出码 `0`）满足 `exampleParity.test.mjs:15`；仅闭合 `OFSL-EXAMPLE-003` |
| **B3-3** | `cpp/core/time/`、`cpp/core/execution/execution_timer.cpp`、向量 | 整改 `:510,531` 消除局部静态变量析构 `uv_thread_join` 引发 Windows `DLL_PROCESS_DETACH` Loader Lock 死锁（对齐 `ofsn_async_executor.cpp:161` 常驻单例不静态析构 `join`，或迁入扩充后的本模块 `ofsn_async_executor` loop，靠显式 `Timer.cancel`/`Channel.close` 排空句柄）；落地 `Channel` 广播 Core |
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### batchB1 [批次 B1：Layer 0 后置链接、Freshness、许可与 DAG]

- [ ] **B1.1 门禁**：确认 `RFC-0041`/`0046`/`0047` `accepted`、`v2.11.0`（含 `Plan0051(P51-A)` Botan 直编 `src/lib`、单一 `build.h`、物化头文件与三档清单）就绪且 `modules.json` 含 `v2.12.0`。
- [ ] **B1.2 Layer 0 与许可**：建 `ofsl_libunicode`（4 源码、`cutils.h` `PRIVATE`）；建根 `THIRD_PARTY_NOTICES` 改 `component-package-{web,build}.mjs` 随包，marker 设 `MIT AND Unicode-3.0`；在 `CMakeLists.txt:126-131`、`scripts/cmake/module-third-party-build-plan.mjs:77,97` 与 `cmake/ofsl-native-{module,plan}.cmake` 为 `numeric` 开启后置 `$<LINK_ONLY:ofsl_botan_sha256_bigint>`。
- [ ] **B1.3 Freshness、DAG 与示例**：`wasm-artifact-freshness.mjs` 补 4 源码且令 `packageWasmAssetResolution.test.mjs:60-76` `'numeric'` 夹具走 `hashExistingPaths` 不报 `ENOENT`；`check-module-dependency-dag.mjs` 仅扫 `cpp/**`，Layer 0 归 CMake；锁定 `OFSL-EXAMPLE-003`。

### batchB2 [批次 B2：6 单元单次契约冻结与基线]

- [ ] **B2.1 `VIR-023`、`memory`/`binary`**：新增方法优先以精细 `public_subject` + 既有 `closedVerbs` + `@ofsl.public_method` 投影（确需新增通用动词由 `v2.12` 唯一 Integrator 单次升序合入 `v2-public-surface.json`）；`memory` 扩 `StringOps`/`UTF8`（`Path` 归 `uri`）；`binary` 仅增 `crc32`/`adler32`（`ZlibStream` 归 `compression`），`web=supported`。
- [ ] **B2.2 `time`/`execution`**：复用 `execution_timer.cpp`(587行)+`Thread.sleep`；取消 `EventBus`，给 `execution.Channel`(`:83`) `add-only` 增广播（深4096/订阅256）。
- [ ] **B2.3 `numeric`/`deterministic_random`**：`BigInt` 补负数二补码位运算、2..36进制 `toString`、`asIntN` 与 `4096-bit` 契约上限；`deterministic_random` 仅增 `Engine` 随机 `uniformInt`/`Float`/`uuidFromEngine`（CSPRNG 归 `crypto` Track A，不改 Foundation 7 符号）。
- [ ] **B2.4 生成与基线**：`compile-dsl`+`generate-from-idl`，同步 `v2TsBindingContract.test.mjs`，过 `check:{compiler,generator,sdk-purity}` 与 `validate:schema`。

### batchB3 [批次 B3：3 条互斥并行 Core 车道]

- [ ] **B3.1 车道 1（`memory`+`binary`）**：实现 `StringOps`/`UTF8` 与 `crc32`/`adler32` Core 及黄金向量。
- [ ] **B3.2 车道 2（`numeric`+`deterministic_random`+`OFSL-EXAMPLE-003`）**：实现 `BigInt` 与 `Engine` 随机；修 `host.{hpp,ts}` 与其余 10 个单元 `cpp/src/main.cpp`（去掉 `std::to_string(error.code)` 适配整数 `PublicErrorCode::code`），`OFSL-EXAMPLE-003` 捕获 `OFSLError`(`code === -2`) 产出 `status: "PASS"`（退出码 `0`）通过 `exampleParity.test.mjs:15`。
- [ ] **B3.3 车道 3（`time`+`execution`）**：整改 `execution_timer.cpp:510,531` 消除静态析构 `uv_thread_join` 引发 Windows `DLL_PROCESS_DETACH` Loader Lock 死锁（对齐 `ofsn_async_executor.cpp:161` 常驻单例不静态析构 `join` 或迁入本模块 `ofsn_async_executor` loop，显式 `Timer.cancel`/`Channel.close` 排空句柄）；落地 `Channel` 广播 Core（`std::shared_mutex`）与向量。

### batchB4 [批次 B4：三端构建、纯净三槽与 12 单元合龙]

- [ ] **B4.1 构建与矩阵**：Win/Linux(ASan+UBSan)/Web 构建，合龙全 12 单元（含 `debug` 仅 `Console`/计时）`test:matrix` 验 P5。
- [ ] **B4.2 三槽消费验收**：跑 `ci:fast`、升号 SOP、`build:profiles`/`pack:sdk`/`materialize:sdk` `'--' --output-target <web|windows-x64|linux-x64>`，过纯净三槽（`ts/`/`js/`/`types/{default,web}/`）“离线 C++ + 纯 TS(`Bundler`) + 纯 ESM JS”验收（含 `THIRD_PARTY_NOTICES`）、`npm run audit` 与独立审计。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| B1 | Layer 0 超集、许可与 Freshness | 阶段一 | `ofsl-libunicode.cmake`、Botan 超集 profile、根 `THIRD_PARTY_NOTICES`、Freshness/DAG |
| B2 | 6 单元契约冻结与代码生成 | 阶段二 | 6 份 `.ofsl.ts`（含 `Channel` 广播/`BigInt` 4096-bit）与单次生成产物 |
| B3 | 3 条互斥车道 Core 与示例闭合 | 阶段三 | 6 单元 Core、黄金向量、`OFSL-EXAMPLE-003` |
| B4 | 三端构建、三槽验收与 12 单元合龙 | 阶段四 | Win/Linux/Web、`test:matrix`、纯净三槽离线消费与审计报告 |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

1. **宏污染与构建图耦合**：`cutils.h` 含 `_WIN32` 宏，全局 `OFSL_BOTAN_PROFILE` 致耦合。缓解：`cutils.h` `PRIVATE` 隔离；承接 `Plan0051(P51-A)` Botan 框架在 B1 为 `numeric` 开启后置 `$<LINK_ONLY:ofsl_botan_sha256_bigint>`，Layer 0 归 CMake（`check-module-dependency-dag.mjs` 仅扫 `cpp/**`）。
2. **Windows Loader Lock 死锁与 Freshness 误伤**：`execution_timer.cpp:510,531` 局部静态变量析构 `uv_thread_join` 在 `DLL_PROCESS_DETACH` 极易死锁；必填哈希易打挂 `packageWasmAssetResolution.test.mjs:60-76` `'numeric'` 夹具。缓解：对齐 `ofsn_async_executor.cpp:161` 不静态析构 `join` 并显式排空句柄；`freshness` 走 `hashExistingPaths`。
3. **WASM 异步分叉与示例退出码**：严守 H5，`Channel` 广播状态表与错误码统一在 Core（`std::shared_mutex`）；10 单元 C++ 示例统一适配整数 `PublicErrorCode::code` 且负向向量退出码 `0`。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/plan0038-zero-new-oss: 禁新增库，护 2.10.1 与 Plan0036 只读；Path 归 uri、ZlibStream 归 compression、取消 EventBus、CSPRNG 归 crypto; bind=feature/plan0038-layer0-targets,feature/plan0038-core-lane1-memory-binary,feature/plan0038-core-lane2-numeric-random,feature/plan0038-core-lane3-time-execution
- policy/plan0038-dag-layer0-isolation: ofsl_libunicode(cutils.h PRIVATE) 与 THIRD_PARTY_NOTICES 随包；承接 Plan0051(P51-A) Botan 框架在 B1 为 numeric 开启后置 LINK_ONLY(ofsl_botan_sha256_bigint)；freshness 令 numeric 夹具走 hashExistingPaths 不报 ENOENT；DAG 仅扫 cpp/**; bind=feature/plan0038-layer0-targets
- policy/plan0038-single-contract-freeze: VIR-023 优先以精细 public_subject+closedVerbs+@ofsl.public_method 投影(新动词由唯一 Integrator 单次升序合入)；BigInt 4096-bit 补 JS 语义，扩 Channel 广播/Engine 随机/crc32/adler32; bind=feature/plan0038-single-contract-freeze
- policy/plan0038-cross-platform-consistency: B3-2 同步 host.{hpp,ts} 与 10 单元 C++ main.cpp(去 std::to_string)，OFSL-EXAMPLE-003 负向向量 status=PASS/退出码0；B3-3 消除 execution_timer.cpp:510,531 静态析构 uv_thread_join Loader Lock 隐患；B4 合龙全 12 单元过三槽消费验收; bind=feature/plan0038-tritrack-verification,feature/plan0038-core-lane2-numeric-random,feature/plan0038-core-lane3-time-execution
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/plan0038-layer0-targets: partial: B1 ofsl_libunicode(cutils.h PRIVATE)、Botan 超集、THIRD_PARTY_NOTICES 随包与 freshness/DAG; type=config; files=docs/ofstd/plan/0038-ofstd-v2-12-existing-oss-reuse-expansion-plan.md,CMakeLists.txt; tests=docs/ofstd/plan/0038-ofstd-v2-12-existing-oss-reuse-expansion-plan.md
- feature/plan0038-single-contract-freeze: partial: B2 6 单元(StringOps/crc32/Channel广播/BigInt 4096-bit/Engine随机)单次冻结生成; type=code; files=docs/ofstd/plan/0038-ofstd-v2-12-existing-oss-reuse-expansion-plan.md; tests=docs/ofstd/plan/0038-ofstd-v2-12-existing-oss-reuse-expansion-plan.md
- feature/plan0038-core-lane1-memory-binary: partial: B3 车道 1 memory(StringOps/UTF8) 与 binary(crc32/adler32) Core 与向量; type=code; files=docs/ofstd/plan/0038-ofstd-v2-12-existing-oss-reuse-expansion-plan.md; tests=docs/ofstd/plan/0038-ofstd-v2-12-existing-oss-reuse-expansion-plan.md
- feature/plan0038-core-lane2-numeric-random: partial: B3 车道 2 BigInt JS 语义+4096-bit、Engine 随机与 host.{hpp,ts} 仅闭合 OFSL-EXAMPLE-003; type=code; files=docs/ofstd/plan/0038-ofstd-v2-12-existing-oss-reuse-expansion-plan.md; tests=docs/ofstd/plan/0038-ofstd-v2-12-existing-oss-reuse-expansion-plan.md
- feature/plan0038-core-lane3-time-execution: partial: B3 车道 3 Timer 与 execution.Channel 广播同源 Core 及异步向量; type=code; files=docs/ofstd/plan/0038-ofstd-v2-12-existing-oss-reuse-expansion-plan.md; tests=docs/ofstd/plan/0038-ofstd-v2-12-existing-oss-reuse-expansion-plan.md
- feature/plan0038-tritrack-verification: partial: B4 三端构建、全 12 单元(debug 仅 Console/计时)矩阵与纯净三槽消费验收; type=code; files=docs/ofstd/plan/0038-ofstd-v2-12-existing-oss-reuse-expansion-plan.md; tests=docs/ofstd/plan/0038-ofstd-v2-12-existing-oss-reuse-expansion-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/plan0038-reaudit-r3: pending: 完成 0.5.0 API 归属与构建拓扑重构（Path/ZlibStream/Channel广播/CSPRNG/BigInt/Botan超集/cutils.h/THIRD_PARTY_NOTICES/freshness/OFSL-EXAMPLE-003/三槽12单元），待复核; covers=policy/plan0038-zero-new-oss,policy/plan0038-dag-layer0-isolation,policy/plan0038-single-contract-freeze,policy/plan0038-cross-platform-consistency; reviewed=OFSL-engineer; datetime=2026-12-09T08:30:00+08:00
- test/plan0038-deep-audit-r2: pending: 已按多版本执行深度审计完成 P0-2/P0-5/P1-1/P1-2 优化，待定向复核; covers=policy/plan0038-zero-new-oss,policy/plan0038-dag-layer0-isolation,policy/plan0038-single-contract-freeze,policy/plan0038-cross-platform-consistency; reviewed=OFSL-engineer; datetime=2026-12-08T11:40:00+08:00
- test/plan0038-audit-r1-remediation: pending: 已完成首轮独立审计 P0-5/P1-3/P2-1/P2-3 整改（统一 OFSL_BOTAN_PROFILE、对齐既有契约、random 归 deterministic_random、修 Foundation 模板、补 VIR-023/许可/freshness/硬预算），待复核; covers=policy/plan0038-zero-new-oss,policy/plan0038-dag-layer0-isolation,policy/plan0038-single-contract-freeze,policy/plan0038-cross-platform-consistency; reviewed=OFSL-engineer; datetime=2026-12-08T09:50:00+08:00
- test/plan0038-draft: pending: 已完成 v2.12.0 OFSTD 零新增库复用扩展方案起草，待 RFC-0041 批准及 B1–B4 实测验收; covers=policy/plan0038-zero-new-oss,policy/plan0038-dag-layer0-isolation,policy/plan0038-single-contract-freeze,policy/plan0038-cross-platform-consistency; reviewed=OFSL-engineer; datetime=2026-12-08T09:20:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

Phase 1（`v2.12.0`）OFSTD 12 单元双轨开发与定向矩阵全绿，待集中终验（`draft 0.6.0`）。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

协同 Phase 1 独立审计与红线 12 收口确认，随后汇入全模块集中终验 `doc closeout`。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Phase 1（`v2.12.0`）`OFSTD` 12 单元（含 `debug` 第 12 单元、`ofsl_libunicode`、`ofsl_zlib`、`OFSL-EXAMPLE-003` 与 `@openfsn/ofsl-debug`）已完成开发与 Windows x64 + Web WASM 双轨定向矩阵全绿；用户已通过红线 12 偏离确认弹窗授权 `numeric` 4096-bit `BigInt` 采用纯 C++20 固定 64×`uint64_t` limb 实现（零改动 `third_party/botan/`）。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.6.0 (Phase1) | 2026-12-09 | Phase 1 `OFSTD` 12 单元（含 `debug`/`ofsl_libunicode`/`ofsl_zlib`/`OFSL-EXAMPLE-003`/`@openfsn/ofsl-debug`）双轨定向矩阵全绿；记录用户红线 12 弹窗授权 `numeric` 4096-bit `BigInt` 纯 C++20 固定 64×`uint64_t` limb 实现（零改 `third_party/botan/`），`feature/*` 置 `partial`。
- 0.6.0 | 2026-12-09 | 协同再修订：明确 Botan `src/lib` 直编、单一 `build.h`、物化头文件与三档清单由 `v2.11.0` `Plan0051(P51-A)` 完成，B1 专责为 `numeric` 开启后置 `$<LINK_ONLY:ofsl_botan_sha256_bigint>` 并保护 `packageWasmAssetResolution.test.mjs:60-76` `'numeric'` 夹具；B2 收敛 `VIR-023` 优先以精细 `public_subject` + 既有 `closedVerbs` 投影；B3-2 补入其余 10 个单元 C++ 示例 `main.cpp`（去掉 `std::to_string(error.code)`）并明确 `OFSL-EXAMPLE-003` 负向向量 `status: "PASS"`（退出码 `0`）；B3-3 整改 `execution_timer.cpp:510,531` 消除 Windows `DLL_PROCESS_DETACH` Loader Lock 死锁隐患。
- 0.5.0 | 2026-12-09 | 重构 API 归属与构建拓扑：`Path` 归 `uri`、`ZlibStream` 归 `compression`、`Channel` 广播替 `EventBus`、CSPRNG 归 `crypto`、`BigInt` 补 JS 语义+`4096-bit`；Botan 改每目标超集 profile+`$<LINK_ONLY:...>`+冻结清单直编 `src/lib`；补 `cutils.h` `PRIVATE`、根 `THIRD_PARTY_NOTICES` 随包、`MIT AND Unicode-3.0` marker、`freshness` 防打挂与 DAG 边界；仅闭合 `OFSL-EXAMPLE-003`（`host.{hpp,ts}`）并对齐纯净三槽 12 单元合龙。
- 0.4.0 | 2026-12-08 | 同步 `RFC-0046`/`logger/0002`：`v2.12.0` 由唯一 Integrator 统筹并入第 12 单元 `debug`，全 12 单元合龙验收。
- 0.3.0 | 2026-12-08 | 闭环多版本执行深度审计 P0-2/P0-5/P1-1/P1-2：对接 `RFC-0042` 9 模块 `sha256_bigint` 与 `CMakeLists.txt` 开关升级，复用 `execution_timer.cpp`（587 行）并拍板 `EventBus` 模型，修正 `OFSL-EXAMPLE-003` 为示例 parity 用例，补齐 `v2TsBindingContract`/`freshness` 条件保护与三端双槽消费及 `--` `--output-target` 规范。
- 0.2.0 | 2026-12-08 | 审计整改：统一 `OFSL_BOTAN_PROFILE`，对齐 `execution.Timer`/`UTF8`/`Compression`/`Callback`，`random*` 归 `deterministic_random`，修 `OFSL-EXAMPLE-003` 为 Foundation 模板写集，补 `VIR-023`/MIT+Unicode V3/`freshness`/硬预算。
- 0.1.0 | 2026-12-08 | 初版：制定 `v2.12.0` OFSTD 零新增开源库复用扩展实施与批量验收方案。
