---
id: ofsl-rfc-0046-runtime-debug-console-and-diagnostic-logger
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: logger
version: "0.4.1"
datetime: "2026-12-14T14:06:00+08:00"
rfc: "0046"
title: runtime-debug-console-and-diagnostic-logger
created: "2026-12-08"
owners: OpenFSN
approvers: OFSL-maintainer
triggers: runtime_c_abi_addition,ofstd_surface_expansion,logger_v2_breaking_upgrade,tooling_architecture_change
related_prs: none
supersedes: RFC-0004
superseded_by: none
---
# title [OFSL 三层调试断言控制台、Runtime 自检诊断与结构化诊断日志架构统一决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

确立“Layer 0 `ofsl_runtime` 诊断总线 → Layer 1 `OFSTD` 第 12 单元 `debug` → Layer 2 `ofsl.logger` + 零依赖 `@openfsn/ofsl-log-kit`”三层架构，`v2.11.0` `P51-B` 落地按 `dispose()` 返回类型严格分派 `async [Symbol.asyncDispose]`/`[Symbol.dispose]` 的真实类方法（加类局部 `static {}` fallback），`v2.12.0` 零兼容替换 `ofsn_log_write` stub。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 指向 `OFSL-Architecture.md` 父级文档 |
| `overview` | 目的、背景、目标读者与边界 |
| `decision` | 三层分工、安全边界、O1/O2 与部分修订决策 |
| `alternatives` | 三层方案与旧兼容垫片对比 |
| `consequences` | 正面影响、负面风险与缓解措施 |
| `structuredRules` | 强约束规则 `policy/*` |
| `currentStatus` | 当前阶段、目标与进度摘要 |
| `versionHistory` | 版本修订记录 |
| `featureList` | 受影响功能清单 `feature/*` |
| `acceptanceRecords` | 提案与验收记录 |
| `references` | 外部参考与权威来源 |
| `appendix` | 三层 C ABI / `VIR-023` 表与 O1/O2/修订细则 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL 项目架构](../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

闭合三项缺口：Runtime/Core 异常零堆分配自检故障环、跨端 `Console` 有界计时调试面（与 `ofsl_runtime` 零重复）、结构化 `DiagnosticBundle` 与 CLI 快速排查。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

实仓：`ofsn_runtime.cpp:199` 与 `ofsn_policy_model.cpp:458` 涉及策略审计，**实仓 `cpp/runtime/ofsn_runtime.cpp:226-232` 虽定义了未公开内部 `extern "C"` 符号 `ofsn_log_{set_sink,emit}`（由 `tests/runtime/batchDRuntimeFoundation.test.mjs` 断言），但无公开头且未纳入默认 DLL `.def`**；`ofsn_exception_status.h` 含 `invokeWithExceptionStatus`、`invokeWithBadAllocStatus`、`statusFromException` 3 入口（全仓 122 处调用）均丢弃异常详情；`errors.json` 最高 `21000`（`uri`），`RFC-0039` 预留 `22000`（`regexp`）。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、Runtime/OFSTD/`logger` 开发者、Generator/`ofsl-log-kit` 作者、`OFSC` 对接方及独立只读审计者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本 RFC **仅部分取代 `RFC-0004`**（仅取代 `logger` 公开面与 `policy/no-handler-in-core`，不影响 `language` 模块白名单与 `policy/no-translator-in-core`）；删除 `ofsn_log_write` stub 属未发布期受控重构例外，`2.10.1` 固定槽只读。严守 `ofsl-runtime-objects.cmake:99`、H3/P9、H5 与 §3.8（禁建进程级共享 DLL）；获 `accepted` 前禁改 `SPEC-*`/`META-*`/`OFSTD-Architecture.md`/`docs/root/spec/0001`。（注：受模板只读标题约束，H1 保留原题“调试断言控制台”，其中“断言”仅指 Layer 0 内部 `ofsn_debug_assert` 钩子，L1 `OFSTD` `debug` 仅留 `Console` 与有界计时。）
## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

### layer0RuntimeDiagnosticBus [1. Layer 0 总线、Provider 分离与 O1]

宿主 `Console` 默认接**标准输出 Provider**（保 CLI 开箱即用）；**诊断总线**默认 `PROD_SILENT`（`SPEC-CAPI §13.7`）。L1 替换内部 `ofsn_log_{set_sink,emit}`（同步 `batchDRuntimeFoundation.test.mjs`），审计直连零 STL POD `RuntimeDiagnosticBus`；`ofsn_debug_{configure,set_sink,read_faults}` 限宿主（`read_faults` P6 两段）。守 `ofsl-runtime-objects.cmake:99`/H3/P9，**每实例独立总线与 64 槽环**（Native 宿主聚合、Web `ofsl-runtime` 粘性聚合）。环用 `constinit`+`std::atomic_flag`（禁回调）；O1 覆 `ofsn_exception_status.h` 3 入口（122 处），双探测 `__has_include(<source_location>) && __cpp_lib_source_location >= 201907L`。

### layer1OfstdDebugUnit [2. `OFSTD` 第 12 单元 `debug` 收缩]

`debug.ofsl.ts` 入 `sdkCompositions.ofstd`（11→12 单元，`web=supported`、`requires=[]`、`base: 23000`、0 新动词、枚举从 `1` 起，不动 `Foundation` 7 符号）。`config/module-dependency-dag.json` 登记 `"core/debug": 1` 且 `ofstd-stl-allowlist.json` 新单元配额为 `0`。**仅留 `Console`（256 LRU `<= 128 B`、只读 `isEnabled`）；删 `Assert`（归 `ofsc_thin_wrapper`）**。

### layer2LoggerLogKitAndO2 [3. `logger`、`ofsn_async_executor` 与 O2 严格分派]

零兼容以 `LoggerSession` 换 `ofsn_log_write`；`bindSinkProfile`（`logger.admin`、`web=unsupported`）+ `pal/logger/` `libuv`（红线 12）+ 512 槽 Flight Recorder + `<= 10 KB` `DiagnosticBundle`；建 `ofsl-log-kit`。**`cpp/runtime/ofsn_async_executor.{hpp,cpp}`** 为每模块 DLL 实例常驻单例 loop，在 `v2.12.0` 扩展提供不暴露 `<uv.h>` 的 loop-thread 串行投递与等待 `uv_close` 完成能力供 `cpp/pal/logger/` 调用。**O2 废弃 `[Symbol.dispose ?? Symbol.for(...)]()`（消 `TS2850`）**：按 `dispose()` 返回类型分派——异步 `Promise<void>`（v2 WASM 资源类）生成 `async [Symbol.asyncDispose](): Promise<void>`（`await using`），纯同步 `void` 生成 `[Symbol.dispose](): void`（`using`），类局部 `static {}` 定义 `this.prototype` `Symbol.for(...)` fallback（保 `.d.ts` `unique symbol`）；`foundation/tsconfig.json.ejs` 补 `"types": []`，`lib` 仅 `["ES2022", "ESNext.Disposable"]`（禁 `DOM`）。
## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 独立总线+宿主/`ofsl-runtime`聚合+`constinit`/`atomic_flag`+`ofsn_async_executor`扩展+O2严格分派 | 是 | 零静态析构 UB/零 H3/P9 违约、复用每实例单例 loop 不曝 `<uv.h>`、`await using`/`using` 无 `TS2850` | 需多实例聚合且改 14+ 闭集与 8 测试 | 唯一兼顾隔离、ABI 零耦合与 TS 5.9.3 类型完整 |
| 建共享诊断 DLL 或 `pal/logger` 自建独立 `uv_loop_t` | 否 | 看似独立 | 破 `ofsl-runtime-objects.cmake:99`/H3/P9 或重复制造线程/loop | 违反多实例边界与运行时唯一 loop 复用 |
| `std::mutex` 故障环或 `[Symbol.dispose ?? Symbol.for(...)]()` | 否 | 表面少改 | `std::mutex` 静态析构 UB；计算属性触发 `TS2850` 丢 `.d.ts` 签名 | 消 UB 并消除 `TS2850` 签名丢失 |
| 运行时 `attachAsyncDispose` + `DOM` + `Assert` 入 `debug` | 否 | 少改模板 | 原型污染、Node 曝 `DOM`、`Assert` 属语法层 | 改严格分派真实方法、`Assert` 归 thin wrapper |
## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

1. `Console` 标准输出 Provider 与 `PROD_SILENT` 诊断总线分离保 CLI 开箱即用；多实例经宿主/`ofsl-runtime` 粘性聚合守 H3/P9；
2. `constinit` + `atomic_flag` 零静态析构 UB，O1 覆 122 处；O2 真实 `dispose` 支持 `using` 且无 `DOM` 污染。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

1. `OFSTD` 11→12 单元与替换 `ofsn_log_write` 牵动 14+ 闭集与 8 处测试；部分取代 `RFC-0004` 须防误伤 `language`；
2. O1 仅查 `__has_include` 漏特性宏或锁内调回调将致编译/死锁风险。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

1. `logger/plan/0002` 登记闭集（隔离 `Plan0036`）与写集；正文界定仅取代 `RFC-0004` `logger` 面（不动 `language`）；
2. O1 双条件探测（`__has_include` + `__cpp_lib_source_location >= 201907L`），环内禁回调；O2 仅用 `ES2022`+`ESNext.Disposable`。
## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc0046-security-host-boundary: `ofsn_debug_{configure,set_sink,read_faults}` 限宿主，`Console` 禁写配置，每实例独立总线（禁共享 DLL），`bindSinkProfile` 禁 OS 路径; bind=feature/rfc0046-layer0-runtime-debug,feature/rfc0046-layer1-ofstd-debug,feature/rfc0046-layer2-diagnostic-logger
- policy/rfc0046-bus-audit-and-zero-alloc-ring: 总线直连审计（L1 换 `ofsn_log_{set_sink,emit}` 同步 `batchDRuntimeFoundation.test.mjs`），分离 `Console` Provider 与 `PROD_SILENT` 总线，64 槽 `constinit`+`atomic_flag` 禁回调，`read_faults` P6 两段，O1 覆 3 入口+双探测; bind=feature/rfc0046-layer0-runtime-debug
- policy/rfc0046-ofstd-debug-contract: `debug` 仅 `Console` 与 256 LRU/`<= 128 B` 计时（删 `Assert`），0 新动词、`23000`、枚举从 `1` 起，不动 `Foundation` 7 符号；`module-dependency-dag.json` 登 `"core/debug": 1` 且 `ofstd-stl-allowlist.json` 配额 `0`; bind=feature/rfc0046-layer1-ofstd-debug
- policy/rfc0046-logger-zero-compat-and-pal: 零兼容换 `ofsn_log_write`；扩展每实例单例 `cpp/runtime/ofsn_async_executor.{hpp,cpp}` 提供不曝 `<uv.h>` 的串行投递与等待 `uv_close` 供 `cpp/pal/logger/` 调用（过红线 12），`2.10.1` 只读; bind=feature/rfc0046-layer2-diagnostic-logger
- policy/rfc0046-log-kit-and-async-dispose: `ofsl-log-kit` 守 `zero`；O2 废弃 `[Symbol.dispose ?? Symbol.for(...)]()`，按 `dispose()` 返回分派 `async [Symbol.asyncDispose](): Promise<void>` / `[Symbol.dispose](): void` + 类局部 `static {}` fallback（保 `.d.ts` `unique symbol`），`foundation/tsconfig.json.ejs` 补 `"types": []`，`lib` 禁 `DOM`; bind=feature/rfc0046-log-kit-package,feature/rfc0046-async-dispose-codegen
- policy/rfc0046-spec-sync-gate: `accepted` 前禁改 `SPEC-*`/`META-*`/`OFSTD-Architecture.md`/`docs/root/spec/0001`，仅部分取代 `RFC-0004`（`logger` 与 `no-handler-in-core`，保 `language`）; bind=feature/rfc0046-layer0-runtime-debug,feature/rfc0046-layer1-ofstd-debug,feature/rfc0046-layer2-diagnostic-logger
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

已批准（`accepted 0.4.1`），v2.12.0 三层核心实现与三端矩阵实测已落地（待整体验收与 release）。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按已批准决策推进 `v2.11.0` `P51-B`（O2 严格分派真实 `dispose`）与 `v2.12.0` `logger/plan/0002`（三层诊断总线、`OFSTD` `debug` 与 `ofsl-log-kit`）。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

维护者已于 `2026-12-09T11:30:00+08:00` 正式批复 `RFC-0046` 为 `accepted`（仅部分取代 `RFC-0004` `logger` 面）；相关代码、契约同步与产品验收尚未开始。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.4.1 | 2026-12-14 | 按维护者确认补入 Console.timeLog（console_timer+write，ofsn_console_timer_write），使 L1 debug 方法表（8→9）与 v2.12.0 受批契约对齐。
- 0.4.0 | 2026-12-09 | 维护者正式批复状态流转为 accepted（待实施），放行 P51-B O2 与 v2.12.0 logger/plan/0002 实施。
- 0.3.0 | 2026-12-09 | 闭环第 3 轮审校修订：全面同步 O2 为按 `dispose()` 返回类型严格分派 `async [Symbol.asyncDispose](): Promise<void>` / `[Symbol.dispose](): void` + 类局部 `static {}` fallback（消除 `TS2850`）与 `foundation/tsconfig.json.ejs` `"types": []`；明确扩展每实例单例 `cpp/runtime/ofsn_async_executor.{hpp,cpp}` 供 `cpp/pal/logger/` 串行投递与等待 `uv_close`，并锁定 `config/module-dependency-dag.json` `"core/debug": 1` 与 `ofstd-stl-allowlist.json` 新单元配额 `0`。
- 0.2.0 | 2026-12-09 | 闭环第 2 轮审校修订：明确部分取代 `RFC-0004`（仅 `logger` 面与 `no-handler-in-core`，不动 `language`）及 `ofsn_log_write` 未发布期受控重构例外；改为每最终实例独立总线 + C++ SDK/`ofsl-runtime` 粘性聚合（禁建共享 DLL）；分离 `Console` 标准输出 Provider 与 `PROD_SILENT` 诊断总线；删除虚设 `ofsn_log_{set_sink,emit}`、64 槽环改用 `constinit` + `std::atomic_flag`、O1 覆盖 3 入口（122 处）与双宏探测；`debug` 移除 `Assert`；O2 改真实类方法且 `lib` 去掉 `DOM`。
- 0.1.0 | 2026-12-08 | 初版：确立三层调试断言控制台、Runtime 诊断总线、结构化诊断日志、零依赖 `ofsl-log-kit` 与安全 `Symbol.asyncDispose` 决策，闭环落盘前审计 P0/P1/P2 与 `base: 23000` 校验。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc0046-layer0-runtime-debug: partial: 零 STL POD `ofsn_debug.{h,cpp}` 总线与 O1 故障环; type=code; files=docs/rfc/RFC-0046-runtime-debug-console-and-diagnostic-logger.md,docs/logger/plan/0002-logger-diagnostic-and-log-kit-plan.md; tests=docs/logger/plan/0002-logger-diagnostic-and-log-kit-plan.md
- feature/rfc0046-layer1-ofstd-debug: partial: `OFSTD` 第 12 单元 `debug`（`base: 23000`、0 新增动词）及 14+ 闭集; type=code; files=docs/logger/plan/0002-logger-diagnostic-and-log-kit-plan.md; tests=docs/logger/plan/0002-logger-diagnostic-and-log-kit-plan.md
- feature/rfc0046-layer2-diagnostic-logger: partial: 零兼容 `LoggerSession` 与 `cpp/pal/logger/` `libuv` 逻辑槽轮转; type=code; files=docs/logger/plan/0002-logger-diagnostic-and-log-kit-plan.md; tests=docs/logger/plan/0002-logger-diagnostic-and-log-kit-plan.md
- feature/rfc0046-log-kit-package: pending: 零依赖 `packages/ofsl-log-kit`、共享 Schema 与 `ofsl-log` CLI; type=code; files=docs/logger/plan/0002-logger-diagnostic-and-log-kit-plan.md; tests=docs/logger/plan/0002-logger-diagnostic-and-log-kit-plan.md
- feature/rfc0046-async-dispose-codegen: pending: v2.11.0 P51-B 按 dispose() 返回类型严格分派 async [Symbol.asyncDispose] / [Symbol.dispose] + 类局部 static {} fallback（保 .d.ts unique symbol 签名，foundation/tsconfig.json.ejs 补 types: []，lib 无 DOM）; type=code; files=docs/_tooling/plan/0051-pure-sdk-ts-packages-and-python-removal-plan.md; tests=docs/_tooling/plan/0051-pure-sdk-ts-packages-and-python-removal-plan.md

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0046-maintainer-approval: pass: 维护者于 2026-12-09 正式批复 RFC-0046 为 accepted，放行 O2 与三层诊断日志实施（尚未代表代码实现或运行验收通过）; covers=policy/rfc0046-security-host-boundary,policy/rfc0046-bus-audit-and-zero-alloc-ring,policy/rfc0046-ofstd-debug-contract,policy/rfc0046-logger-zero-compat-and-pal,policy/rfc0046-log-kit-and-async-dispose,policy/rfc0046-spec-sync-gate; reviewed=OFSL-maintainer; datetime=2026-12-09T11:30:00+08:00
- test/rfc0046-reaudit-r2: pending: 已完成第 2 轮审校修订（部分取代 RFC-0004、多实例独立总线、constinit+atomic_flag、O1 全 3 入口、debug 仅留 Console/计时与 O2 真实类方法），待独立审计员复核; covers=policy/rfc0046-security-host-boundary,policy/rfc0046-bus-audit-and-zero-alloc-ring,policy/rfc0046-ofstd-debug-contract,policy/rfc0046-logger-zero-compat-and-pal,policy/rfc0046-log-kit-and-async-dispose,policy/rfc0046-spec-sync-gate; reviewed=OFSL-engineer; datetime=2026-12-09T08:00:00+08:00
- test/rfc0046-proposal-draft: pending: 已闭环落盘前审计全部 P0/P1/P2 起草 RFC-0046，待二轮复核与维护者审批; covers=policy/rfc0046-security-host-boundary,policy/rfc0046-bus-audit-and-zero-alloc-ring,policy/rfc0046-ofstd-debug-contract,policy/rfc0046-logger-zero-compat-and-pal,policy/rfc0046-log-kit-and-async-dispose,policy/rfc0046-spec-sync-gate; reviewed=OFSL-engineer; datetime=2026-12-08T14:25:00+08:00

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

[TC39 Explicit Resource Management](https://github.com/tc39/proposal-explicit-resource-management)；[C++20 std::source_location](https://en.cppreference.com/w/cpp/utility/source_location)。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

[SPEC-CAPI](../architecture/SPEC-CAPI.md)；[RFC-0004](./RFC-0004-logger-language-whitelist.md)；[RFC-0013](./RFC-0013-ofstd-foundation-abi-and-runtime-boundary.md)；[RFC-0015](./RFC-0015-resource-handle-owner-lifetime.md)；[RFC-0032](./RFC-0032-wasm-instance-pure-resource-teardown.md)；[RFC-0041](./RFC-0041-ofstd-thread-safe-stdlib-and-syntax-foundation.md)；[RFC-0042](./RFC-0042-pure-ts-js-sdk-separation-and-ts-tooling-packages.md)；[logger Plan0002](../logger/plan/0002-logger-diagnostic-and-log-kit-plan.md)。
## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### contractAndVerbMapping [1. 三层 C ABI、`VIR-023` 与错误/权限表]

| 层级 / 单元 | 公开方法 / C ABI | `publicSubject` / `publicVerb` | 关键约束 |
|---|---|---|---|
| L0 `ofsl_runtime` | `ofsn_debug_{configure,set_sink,emit,assert,read_faults}` | Runtime C ABI（直连审计，`ofsn_debug_assert` 仅内部 C++ 钩子） | 每实例独立总线；`Console` 输出 Provider + 诊断 `PROD_SILENT`；`constinit`+`atomic_flag`；`ofsn_async_executor` 扩供 `pal/logger` |
| L1 `OFSTD` `debug`（`23000`） | `Console.{debug,log,info,warn,error,time,timeLog,timeEnd,isEnabled}` | `console_*`+`write`、`console_timer`+`begin/write/complete`、`console`+`info` | `requires=[]`、`web=supported`；256 LRU；DAG `"core/debug": 1`、STL 配额 `0` |
| L2 `ofsl.logger`（`5000`） | `LoggerSession.{create,dispose,flush,emit,beginSpan,endSpan,dumpDiagnostics,queryRecent,bindSinkProfile}` | `logger_{session,event,span,diagnostics,recent,sink}` | `logger.{write,read,admin}`；`dispose` 接 `RFC-0032`；`bindSinkProfile` `web=unsupported` |

### o1O2AndRevisionContract [2. O1/O2 细则与 `ofsn_async_executor`]

- **O1**：覆 `ofsn_exception_status.h` 全 3 入口（122 处），双探测 `__has_include(<source_location>) && __cpp_lib_source_location >= 201907L`，64 槽环 `constinit`+`atomic_flag`。
- **O2**：`foundation/tsconfig.json.ejs` 补 `"types": []`，`lib` 配 `["ES2022", "ESNext.Disposable"]`（无 `DOM`）；按 `dispose()` 返回类型分派 `async [Symbol.asyncDispose](): Promise<void>` / `[Symbol.dispose](): void` + 类局部 `static {}` 定义 `this.prototype` `Symbol.for(...)` fallback（保 `.d.ts` `unique symbol`，消 `TS2850`）。
- **`ofsn_async_executor` 与部分取代 `RFC-0004`**：每模块 DLL 实例常驻单例 loop `cpp/runtime/ofsn_async_executor.{hpp,cpp}` 在 `v2.12.0` 扩展提供不暴露 `<uv.h>` 的 loop-thread 串行投递与等待 `uv_close` 能力；仅取代 `RFC-0004` `logger` 与 `no-handler-in-core`（保 `language`）。