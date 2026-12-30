---
id: ofsl-logger-plan-0002-diagnostic-and-log-kit
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: logger
version: "0.3.0"
datetime: "2026-12-09T09:40:00+08:00"
---

# title [v2.12.0 实例独立诊断总线、Console调试台与零兼容诊断日志及 ofsl-log-kit 方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

执行 `RFC-0046`，在 `v2.12.0` 分 `L0`–`L3` 四个有序批次落地零依赖 `@openfsn/ofsl-log-kit`、Layer 0 `ofsn_debug` 总线与 O1 故障环、`OFSTD` 第 12 单元 `debug`（`base: 23000`）以及零兼容 `ofsl.logger` 诊断日志与 `libuv` 预注册槽位异步轮转，并与 `ofstd/plan/0038`、`RFC-0047` `compression` 及 `P51-CD` 在 `v2.12.0` 唯一 Integrator 下单次合龙验收。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 指向 `Plan0009` 演进总方案 |
| `overview` | 方案目的、门禁、程序输出/诊断分离与只读边界 |
| `scope` | `L0`–`L3` 写集、16+ 闭集清单与硬容量预算 |
| `implementationPlan` | `L0` 至 `L3` 实施步骤与红线 12 确认节点 |
| `timeline` | 各批次里程碑、协同节奏与交付物 |
| `risks` | 闭集漂移、自旋环、PAL 越界与 allowlist 缓解 |
| `structuredRules` | 本方案强约束规则 `policy/*` |
| `featureList` | `ofsl-log-kit`、诊断总线、`debug` 与 `logger` 清单 |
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

执行 `RFC-0046`，产出 `<=8 KB` 机器摘要与 `<=10 KB` `DiagnosticBundle`，确立实例独立诊断总线+宿主聚合模型，分离程序输出 Provider（CLI `Console` 开箱即用）与诊断总线（默认 `PROD_SILENT`）。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`logger/0001` 仅含 `ofsn_log_write` stub。`v2.11.0` 后，`v2.12.0` 零新增库落地实例独立诊断、`debug`（仅 `Console`/计时，`Assert` 归 `ofsc_thin_wrapper`）与零兼容 `ofsl.logger`（属 `RFC-0046` 未发布期重构例外；L0 衔接 `Plan0051` `P51-CD` 10 包单批）。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

Runtime/OFSTD/`logger` 开发者、CMake/PAL 维护者、`ofsl-log-kit` 作者与审计者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

待 `RFC-0046` `accepted`、架构同步与 `v2.11.0` 就绪。禁改 `2.10.1`、`Plan0036` 11 单元冻结快照、`reports/migrations/v2/**`、`tests/migration/v2/**/*.jsonl`、`packages/docs` 与新增第三方 C/C++ 库；`libuv` PAL 须履行红线 12 三次确认。`featureList` 原 ID 只增不改。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### batchL0L1Scope [1. L0 `ofsl-log-kit` 与 L1 实例独立 `ofsn_debug` 写集]

| 批次 | 精确写集路径 | 改造与交付内容 |
|---|---|---|
| **L0** | `packages/ofsl-log-kit/{package.json,tsconfig.json,README.md,schema/diagnostic-bundle.v1.schema.json,src/**/*.ts,tests/**/*.test.mjs}`；根 `package.json`、`tsconfig.packages.base.json`、`scripts/tooling/build-packages.mjs`、`scripts/quality/check-package-{ts-standard,metadata}.mjs`、`scripts/ci/ofsl-ci.mjs` | 衔接 `Plan0051` `P51-CD` 单批 10 包落地的零依赖 TS 包（`dependencies:{}`、`dependencyTier:"zero"`、`Apache-2.0`、`kind:"tooling"`、`visibility:"public"`）；实现 `ofsl-log summary/trace/query/diff/bundle` CLI 与 CI `<=8 KB` `diagnostic-summary.json` |
| **L1** | `cpp/runtime/{ofsn_debug.h,ofsn_debug.cpp,ofsn_runtime.h,ofsn_runtime.cpp,ofsn_exception_status.h,ofsn_async_executor.hpp,ofsn_async_executor.cpp}`；`config/{module-dependency-dag.json,ofstd-stl-allowlist.json}`；`CMakeLists.txt:267-284`、`cmake/ofsl-native-{plan,module}.cmake`、`scripts/generator/lib/emit-context-native-exports.mjs`、`scripts/sdk/assemble-ofstd-package.mjs`、`packages/ofsl-runtime/src/moduleLoading.ts`；`tests/runtime/native/{authorizationPolicy,batch_d_runtime_foundation,debug_bus}.cpp`、`tests/runtime/batchDRuntimeFoundation.test.mjs` | **实例独立总线+宿主聚合（不建共享 DLL）**：每最终实例（DLL/`.wasm`）独立总线与 64 槽环；Native 由生成 C++ SDK 宿主 helper 逐个调已加载包 `ofsn_debug_*`，Web 由 `moduleLoading.ts` 维护**粘性配置**并带实例标签聚合 `readFaults`；L1 替换 `ofsn_runtime.cpp:226-232` 未公开内部 `extern "C"` 符号 `ofsn_log_{set_sink,emit}` 并提前同步 `batchDRuntimeFoundation.test.mjs`；64 槽环用 **`constinit`+`std::atomic_flag` 自旋锁**；O1 覆 `ofsn_exception_status.h` 全 3 入口（122 处）+`__cpp_lib_source_location`+防注释误杀；扩 `ofsn_async_executor.{hpp,cpp}`（每模块 DLL 实例内部常驻单例 loop，非跨 DLL 全局唯一）提供不暴露 `<uv.h>` 的 loop-thread 串行命令投递与同步等待 `uv_close` 完成接口；锁定 `ofstd-stl-allowlist.json` `maxTotalFindings <= 61` 只减不增 |

### batchL2Scope [2. L2 `OFSTD` 第 12 单元 `debug`、示例包与 16+ 闭集写集]

| 域 | 精确写集路径 | 改造与交付内容 |
|---|---|---|
| 契约/Core/示例 | `ofsl/dsl/modules/debug/debug.ofsl.ts`、`cpp/core/debug/*`、`tests/modules/ofstd/{debug.matrix.manifest.json,vectors/debug.json}`、`ofsl/registry/{modules,errors,v2-public-surface}.json`、`ofsl/schema/error-registry.v1.schema.json`、`scripts/quality/check-error-registry.mjs`、`config/{module-dependency-dag.json,ofstd-stl-allowlist.json}`；`examples/ofstd-v2/shared/packageCatalog.mjs`、`examples/ofstd-v2/packages/@openfsn/ofsl-debug/**` | 收缩 `debug` 仅留 `Console`（CLI/APP 默认接标准输出）与 256 槽 LRU 计时（`<=128 B`）；**移除 `Assert`（归 `ofsc_thin_wrapper`）**；`base:23000`、0 新增动词、`VIR-004` 从 `1` 起编、`web=supported`；DAG 登记 `"core/debug": 1`；`allowlist` 维持 `maxTotalFindings <= 61`（`debug` 新单元 STL 暴露配额为 `0`）；补入第 12 个示例包 `ofsl-debug`（`OFSTD-DEBUG-001`）与 `packageCatalog.mjs` 并刷新 consumer 物化 |
| 16+ 闭集 | `tests/executable-contracts/checkOfstdManifest.mjs`、`tests/generator/{permissionCatalog,candidateEvidenceMode,generatedCoreAnchorBinding,v2TsBindingContract}.test.mjs`、`tests/ofstd/v2/*`（8 处）、`tests/sdk/{versionedBuildDelivery,nativeLibraryConsumerPlan,materializePackageApi}.test.mjs`、`tests/examples/ofstd-v2/example{Consumer,Source}Contract.test.mjs`、`tests/ofstd/{consumer/check-fresh-offline,native/conformance-build-lane,wasm/check-wasm-build-orchestration,negative/check-negative-capability,release/release-baseline-model,release/wasm-artifacts-model,check-active-native-drivers-v2,check-runtime-delivery-contract,check-time-random-contract}.*`、`tests/release/*`（5 处）、`tests/migration/v2/{finalCandidateDecision,ofstdReceiptHandoff}`、`tests/framework/adapters/wasm-owner-dispatch` | 补全全部 16+ 漏网闭集；活跃闭集改为**共享 helper 读取 `sdkCompositions.ofstd` + 单处显式快照断言**（保 `Plan0036` 只读）。`permissionCatalog.test.mjs:23` `ofstd.contractUnits.length` 由 `11` 改为 **`12`**，`:19-20` `plans.length` 按 `activeUnits + 3` 对齐同批激活单元数（现基线 `28`；仅加 `debug` 为 `29`，同批加 `compression` 为 `30`，含 `uri` 晋升 active 为 **`31`**） |

### batchL3AndBudgets [3. L3 `ofsl.logger` 写集与硬容量预算]

| 项 | 精确写集 / 预算值 | 改造与硬限制 |
|---|---|---|
| **L3** `logger` | `ofsl/dsl/modules/logger/logger.ofsl.ts`、`cpp/core/logger/*`、`cpp/pal/logger/{CMakeLists.txt,logger_pal_native.cpp,logger_pal_wasm.cpp}`、`cpp/runtime/ofsn_async_executor.{hpp,cpp}`、`cmake/ofsl-runtime-objects.cmake:36-41`、`config/{module-dependency-dag.json,ofstd-stl-allowlist.json}`、`ofsl/registry/*.json`；10 处回归：`tests/logger/{loggerV2CoreBinding.test.mjs,native/cpp_main.cpp}`、`tests/modules/logger/*`、`tests/executable-contracts/checkActiveCompositePublicSdkRuntime.mjs`、`tests/build/{independent-install-smoke-model.mjs,independentInstallSurface.test.mjs}`、`tests/generator/generatedCoreAnchorBinding.test.mjs`、`tests/migration/v2/{modulesProfileExpectations,modulesReceiptHandoff}.test.mjs`（更新 `logger: 1` 硬编码）、`packages/ofsl-runtime/src/logRecord.ts`+`batchDRuntimeFoundation.test.mjs`（仅 L3 `logRecord` 断言） | 零兼容升级 `LoggerSession`（删 `ofsn_log_write` 属 `RFC-0046` 未发布期受控重构，`2.10.1` 只读）；增 `emit`/`flush`；`logger.{write,read,admin}` 字典序+`legacy_literal`；`bindSinkProfile`（`web=unsupported`）走 `cpp/pal/logger/` 调用 `ofsn_async_executor`（每模块 DLL 内部常驻单例 loop）不暴露 `<uv.h>` 的串行命令投递与同步等待 `uv_close` 完成接口（供 `logger` 及 `v2.13` `filesystem` 复用，严禁 `libuv` 进 Core，**红线 12 三次确认**） |
| 硬预算 | 故障环 64 槽×512 B；`Console.time` 256 槽/`<=128 B`；Flight Recorder 512 槽/`4 KB`；Bundle `<=10 KB`/摘要 `<=8 KB` | `constinit`+`atomic_flag` 自旋零分配；`time` 超长返 `-23003`；`logger` 截断标记 `truncated:true` |
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### batchL0L1Steps [1. 前置冻结、L0 `ofsl-log-kit` 与 L1 实例独立总线]

- [ ] **前置与 Integrator 冻结**：确认 `RFC-0046` `accepted`、架构同步且 `v2.11.0` 就绪；`v2.12.0` 唯一 Integrator 统筹 `ofstd/0038`、本方案、`compression/0001`、`uri/0001` 与 `P51-CD` 共享注册表及 `permissionCatalog`/`migration v2` 门禁单次冻结。
- [ ] **L0 落地 `@openfsn/ofsl-log-kit`（衔接 `P51-CD`）**：建 `packages/ofsl-log-kit` 与 `diagnostic-bundle.v1.schema.json`，随 `P51-CD` 10 包单批接入构建与 CI 失败摘要（`<=8 KB`）。
- [ ] **L1 落地实例独立 `ofsn_debug`、O1 环与内部 loop API**：实现 `constinit`+`std::atomic_flag` 自旋零 STL POD 总线与宿主/`moduleLoading.ts` 聚合；O1 覆 3 入口（122 处）+`__cpp_lib_source_location`+防注释误杀；扩 `cpp/runtime/ofsn_async_executor.{hpp,cpp}`（每模块 DLL 内部常驻单例 loop）提供无 `<uv.h>` 暴露的 loop-thread 串行投递与同步 `uv_close` 完成等待接口；保持 `ofstd-stl-allowlist.json` `<= 61` 并过 `debug_bus`。

### batchL2L3Steps [2. L2 收缩 `debug`/示例/闭集与 L3 `logger` 三端合龙]

- [ ] **L2 落地 `debug`、示例包与 16+ 闭集**：`debug.ofsl.ts` 仅留 `Console`+256 槽计时（移 `Assert`，`base:23000`、0 新增动词、`web=supported`），DAG 登记 `"core/debug": 1`，`allowlist` 新单元 STL 配额 `0`；补入 `examples/ofstd-v2/shared/packageCatalog.mjs` 与第 12 示例包 `@openfsn/ofsl-debug`（`OFSTD-DEBUG-001`）并刷新 consumer 物化；16+ 闭集（含 `permissionCatalog:23` `11→12` 与 `:19-20` 按 `activeUnits + 3` 对齐 `29`/`30`/`31`）改共享 helper+单处快照，过静态门禁与 `test:matrix -- debug`。
- [ ] **L3 落地 `ofsl.logger` 与内部 loop PAL（红线 12 三次确认）**：**开发前**弹窗确认 `cpp/pal/logger/` 经 `ofsn_async_executor` 内部串行 API 复用每模块常驻单例 loop（同步 `uv_close`，禁 `libuv` 进 Core）；落地 `LoggerSession`（删 `ofsn_log_write`）、512 槽环/Bundle 与 10 处回归（含提前同步 `tests/migration/v2/{modulesProfileExpectations,modulesReceiptHandoff}.test.mjs` 中 `logger: 1`）；**测试前**核查 `ofsl_libuv` 闭包弹窗确认；过三端、`test:matrix -- logger`、负向 `tsc`（`TS2684`）、`build:profiles`/`pack:sdk`/`materialize:sdk` `'--' --output-target <...>` 纯净三槽验收、`npm run audit` 与独立审计；**完成后**弹窗收口。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| L0 | 零依赖 `ofsl-log-kit` 与 `P51-CD` 衔接 | `v2.12.0` 第 1 步 | `packages/ofsl-log-kit`、`diagnostic-bundle.v1.schema.json`、CI 摘要 |
| L1 | 实例独立总线、`atomic_flag` 环与全 3 入口 O1 | `v2.12.0` 第 2 步 | `ofsn_debug.{h,cpp}`、宿主/Web 聚合、`ofsn_exception_status.h`、单测 |
| L2 | `debug`（仅 `Console`/计时）与 16+ 闭集同步 | `v2.12.0` 第 3 步 | `debug.ofsl.ts`/`Core`、共享 helper+单处快照、16+ 闭集同步 |
| L3 | 零兼容 `logger`、唯一 loop PAL 与三槽合龙 | `v2.12.0` 第 4 步 | `LoggerSession`、唯一 loop `uv_close`、8 处回归与红线 12 三次确认 |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

1. **闭集漏改与误改冻结基线**：漏网 16+ 测试或误改 `Plan0036` 会破坏回归/历史证据。缓解：活跃测试改共享 helper 读 `sdkCompositions.ofstd` + 单处快照，显式隔离 `Plan0036` 11 单元只读。
2. **静态析构 UB、重入与注释误杀**：`std::mutex` 有静态析构风险，注释 `try/catch/throw` 易误触发扫描。缓解：改 `constinit` + `std::atomic_flag` 自旋锁，O1 仅覆 3 入口并剔除注释词。
3. **`libuv` 越界与事件循环泄漏**：缓解：严禁 `libuv` 进 `cpp/core/logger/`，PAL 复用唯一常驻 `ofsn_async_executor` loop 并执行句柄级 `uv_close`。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/logger0002-rfc0046-and-integrator-gate: 待 RFC-0046 accepted 与 v2.11.0 就绪，由 v2.12.0 唯一 Integrator 单次冻结并按 L0(衔接P51-CD)→L1→L2→L3 执行；删 ofsn_log_write 属未发布期受控重构例外; bind=feature/logger0002-log-kit,feature/logger0002-runtime-debug-bus,feature/logger0002-ofstd-debug-unit,feature/logger0002-logger-v2-diagnostic
- policy/logger0002-security-and-zero-alloc: 实例独立总线+宿主/moduleLoading.ts 粘性聚合；分离程序输出 Provider 与诊断总线(PROD_SILENT)；64 槽环用 constinit+atomic_flag 自旋；O1 覆 3 入口+__cpp_lib_source_location+防注释误杀；allowlist maxTotalFindings<=61 只减不增且 debug STL 配额为 0; bind=feature/logger0002-runtime-debug-bus,feature/logger0002-ofstd-debug-unit,feature/logger0002-logger-v2-diagnostic
- policy/logger0002-closed-set-and-readonly: 补全 16+ 闭集(permissionCatalog:23 contractUnits 11→12、:19-20 plans=activeUnits+3 对齐 29/30/31)、DAG core/debug=1、第12示例包 ofsl-debug 与 migration v2 logger:1 提前同步；禁改 2.10.1/Plan0036/reports/migrations/v2/**/.jsonl 与 packages/docs; bind=feature/logger0002-ofstd-debug-unit,feature/logger0002-logger-v2-diagnostic
- policy/logger0002-libuv-redline12-and-verify: cpp/runtime/ofsn_async_executor.{hpp,cpp} 为每模块 DLL 内部常驻单例 loop，提供无 <uv.h> 暴露的串行投递与同步等待 uv_close 接口供 logger PAL 及 v2.13 filesystem 复用并履行红线 12 三次确认；用 '--' --output-target 过三端与纯净三槽消费验收; bind=feature/logger0002-runtime-debug-bus,feature/logger0002-logger-v2-diagnostic
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/logger0002-log-kit: partial: L0 零依赖 ofsl-log-kit(衔接 P51-CD 10 包单批)、diagnostic-bundle.v1.schema.json 与 CI <=8KB 摘要; type=code; files=docs/logger/plan/0002-logger-diagnostic-and-log-kit-plan.md; tests=docs/logger/plan/0002-logger-diagnostic-and-log-kit-plan.md
- feature/logger0002-runtime-debug-bus: partial: L1 实例独立总线+宿主/Web聚合、constinit+atomic_flag 64槽环、审计直连与全3入口O1透传; type=code; files=docs/logger/plan/0002-logger-diagnostic-and-log-kit-plan.md,cpp/runtime/ofsn_exception_status.h; tests=docs/logger/plan/0002-logger-diagnostic-and-log-kit-plan.md
- feature/logger0002-ofstd-debug-unit: partial: L2 OFSTD debug(仅 Console 接程序输出 Provider 与 256槽计时，移除 Assert)及 16+ 闭集共享 helper 同步; type=code; files=docs/logger/plan/0002-logger-diagnostic-and-log-kit-plan.md,ofsl/registry/modules.json,ofsl/registry/errors.json; tests=docs/logger/plan/0002-logger-diagnostic-and-log-kit-plan.md
- feature/logger0002-logger-v2-diagnostic: partial: L3 logger 零兼容升级(未发布例外)、唯一 loop PAL(uv_close)、8 处回归与纯净三槽消费验收; type=code; files=docs/logger/plan/0002-logger-diagnostic-and-log-kit-plan.md,ofsl/dsl/modules/logger/logger.ofsl.ts; tests=docs/logger/plan/0002-logger-diagnostic-and-log-kit-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/logger0002-reaudit-r2: pending: 完成 0.2.0 再审计重构（实例独立总线+宿主/Web粘性聚合、程序输出/诊断分离、constinit+atomic_flag 环、3入口O1、移除Assert并补16+闭集共享helper、唯一loop uv_close与衔接P51-CD），待复核; covers=policy/logger0002-rfc0046-and-integrator-gate,policy/logger0002-security-and-zero-alloc,policy/logger0002-closed-set-and-readonly,policy/logger0002-libuv-redline12-and-verify; reviewed=OFSL-engineer; datetime=2026-12-09T08:30:00+08:00
- test/logger0002-plan-draft: pending: 已按 RFC-0046 与落盘前审计全部修正项完成 L0–L3 精确写集与验收方案起草，待二轮复核与 RFC-0046 审批; covers=policy/logger0002-rfc0046-and-integrator-gate,policy/logger0002-security-and-zero-alloc,policy/logger0002-closed-set-and-readonly,policy/logger0002-libuv-redline12-and-verify; reviewed=OFSL-engineer; datetime=2026-12-08T14:25:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

Phase 2 完成 L0–L3 零兼容 `LoggerSession` 与 `cpp/pal/logger`，Windows x64 + Web 2/2 双端绿；Linux x64 / 集中满额验收未开始（`draft 0.4.0`）。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

待后续补齐 Linux x64 验证与全模块集中满额验收 `doc closeout`。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Phase 2 完成 `@openfsn/ofsl-log-kit`、`ofsn_debug`/O1 与 `ofsn_async_executor`、OFSTD `debug`、零兼容 `LoggerSession` 及 `cpp/pal/logger`，Windows x64 + Web 矩阵 2/2 双端绿；Linux x64 与集中满额验收尚未开始。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.4.0 (Phase2) | 2026-12-09 | Phase 2 完成零兼容 `LoggerSession` 与 `cpp/pal/logger`，Windows x64 + Web 2/2 双端绿；Linux x64 / 集中满额验收未开始，`feature/*` 置 `partial`。
- 0.3.0 | 2026-12-09 | 协同再修订：L1/L3 写集补入 `cpp/runtime/ofsn_async_executor.{hpp,cpp}`（每模块 DLL 实例内部常驻单例 loop），提供无 `<uv.h>` 暴露的串行命令投递与同步 `uv_close` 完成接口供 `logger` PAL 与 `v2.13` `filesystem` 调用；修正 `permissionCatalog.test.mjs:23` `contractUnits` `11→12` 及 `:19-20` `plans` 按 `activeUnits+3` 对齐 `29/30/31`；L2 写集补 `core/debug=1`、第 12 示例包 `@openfsn/ofsl-debug` 与 `packageCatalog.mjs`；L3 提前纳入 `tests/migration/v2/{modulesProfileExpectations,modulesReceiptHandoff}.test.mjs`；锁定 `allowlist <= 61`（`debug` STL 配额 `0`）。
- 0.2.0 | 2026-12-09 | 再审计重构：确立每实例独立诊断总线+宿主/Web(`moduleLoading.ts` 粘性配置)聚合；分离程序输出 Provider 与诊断总线；删“保活 `ofsn_log_*`”改策略审计直连、64 槽环改 `constinit`+`atomic_flag`、O1 覆全 3 入口(122 处)+`__cpp_lib_source_location`+防注释误杀；`debug` 移除 `Assert` 仅留 `Console`/计时，补全 16+ 闭集改共享 helper+单处快照；L3 复用唯一 `ofsn_async_executor` loop(`uv_close`)、明确未发布期重构例外并衔接 `P51-CD`。
- 0.1.1 | 2026-12-08 | 闭环二轮独立复核 P1-1：将 `debug` 向量落点修正为 `tests/modules/ofstd/{debug.matrix.manifest.json,vectors/debug.json}` 并补入 `scripts/quality/check-error-registry.mjs`。
- 0.1.0 | 2026-12-08 | 初版：制定 `v2.12.0` `RFC-0046` 配套 `L0`–`L3` 实施方案，涵盖零依赖 `ofsl-log-kit`、Layer 0 `ofsn_debug`、`OFSTD` 第 12 单元 `debug` 及 `ofsl.logger` 零兼容诊断升级与 `libuv` PAL 轮转。
