---
id: ofsl-rfc-0054-unified-async-and-stream-backpressure
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: _cross-module
version: "1.1.0"
datetime: "2026-12-25T20:00:00+08:00"
rfc: "0054"
title: unified-async-and-stream-backpressure
created: "2026-12-25"
owners: OpenFSN
approvers: "OFSL-maintainer"
triggers: runtime_pal_public_surface, abi_c_surface, module_dependency
related_prs: none
supersedes: none
superseded_by: none
---

# title [RFC-0054 统一异步完成模型、@ofsl.thread_safe 收敛与跨二进制流背压协议架构决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

确立 Native 单二进制单元唯一 `uv_loop_t` 与 WASM 单线程微任务驱动的统一异步完成模型、无 `resource` 方法 `@ofsl.thread_safe` 收敛边界，以及自 `v2.22` 起生效的跨二进制单元受控流背压与值拷贝桥协议（默认 Chunk `64 KiB`–`1 MiB`、`maxBufferedBytes = 4 MiB`、`wasm32 <= 16 MiB`、硬顶 `64 MiB`）。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `decision` | 决策 |
| `alternatives` | 备选方案 |
| `consequences` | 影响评估 |
| `structuredRules` | 约束规则 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |
| `featureList` | 关联功能 |
| `acceptanceRecords` | 验收记录 |
| `references` | 参考文档 |
| `appendix` | 附录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL 项目架构](../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

为 `v2.22`（[Plan0014](../_cross-module/plan/0014-ofsl-v2-22-async-model-and-stdlib-core-plan.md)）及后续 `v2.23`–`v2.25` 冻结统一异步执行器收敛粒度、取消令牌跨二进制传播规则、无状态方法线程安全标注治理，以及承接 `RFC-0055` 的跨二进制流背压与双端内存安全契约。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前 Native 源码分散存在 **4 处**独立 `uv_loop_t`（`ofsn_async_executor.cpp:460`、`network_native_runtime.hpp:208`、`execution_timer_core.cpp:518`、`network_unified_server_provider.cpp:280` `probeLoop`），且存在 `SignalWatch`（`<=10ms`）、`process_posix.cpp:105`（`5ms`）及 C++ SDK `1ms` 轮询与 WASM `setTimeout(0)` 空转；全仓现网实测 `@ofsl.thread_safe false` 共 309 处（含 22 resource 接口 + 162 resource 方法 + 14 `ownerCleanup` + **111 处无 `resource` 纯值方法**，原旧数 145 处中 20 处已随 v2.20/v2.21 收口、14 处属 `ownerCleanup`）；同时 `RFC-0055` 已将多单元隔离边界定于 `binaryUnit` 并预留 `v2.22` `RFC-0054` 受控流作为跨二进制大块数据传输标准通道。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL Runtime/PAL/Generator 工程师、C++ Core 与 TS Runtime 维护者、并发压测与独立安全审计员。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖单二进制单元 `ofsn_async_executor` 收敛、消除忙轮询、WASM 单线程微任务模型、`VIR-021` 下无状态方法 `thread_safe` 收敛、跨二进制取消令牌值传播及 `ReadableStream`/`WritableStream` 背压与值拷贝桥规范。不覆盖跨进程共享事件循环、不放宽 P6/P9 跨实例裸指针禁止红线、不引入 C++20 协程强制 ABI 依赖。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

批准以下五项架构决策，自 `v2.22` 起正式生效并放行 `Plan0014` Wave 1A（合并清单、背压状态机与线程安全规则详见附录 A–C）：

1. **Native 单二进制单元内唯一 `uv_loop_t`（禁进程级全局共享）**：将 Native 现有 **4 处**独立 `uv_loop_t`（`ofsn_async_executor.cpp:460`、`network_native_runtime.hpp:208`、`execution_timer_core.cpp:518`、`network_unified_server_provider.cpp:280` `probeLoop`）统一收敛为**单模块二进制单元内唯一 `ofsn_async_executor` 事件循环**；严禁跨动态/静态二进制单元构建进程级全局共享 `uv_loop_t`（严守 `SPEC-CAPI §13.7` 与 P9）。彻底消除 `SignalWatch`（`<=10ms` 轮询）、`cpp/pal/process/posix/process_posix.cpp:105`（`5ms` 轮询改 `poll`/`eventfd`/自管道）及 C++ SDK `1ms` 阻塞轮询；保留 `cpp/core/database/database_sqlite_native.cpp:32` SQLite busy hook 的受控有界退避。
2. **WASM 单线程微任务驱动与 C++ `*Async` 分离**：WASM 侧 `ofsn_async_executor` 保持单线程 `deferred` continuation 与微任务/回调驱动，彻底消除 `setTimeout(0)` 空转；C++ SDK 所有新增异步能力均以独立 `*Async` 包装导出，不改变既有同步函数签名与语义。
3. **`@ofsl.thread_safe false` 精准收敛与跨单元取消**：严守 `VIR-021`（`verify-ir.mjs:368-421`）与 `SPEC-CAPI`，**仅清理全仓全部无 `resource` 状态的纯值方法（现网实测 111 处，保留受 `VIR-021` 管辖的 `resource` 闭包及 `ownerCleanup`）**。`CancellationToken` 属 `execution` 内部句柄严禁跨二进制单元传递，跨二进制取消改传无状态取消令牌 ID（值）或桥接取消回调，保证取消信号幂等且无跨实例指针引用。
4. **跨二进制单元流背压与值拷贝桥（防 `wasm32` OOM）**：确立跨 `binaryUnit` 大数据传输唯一标准通道——生产方与消费方各自在所属单元内按 P6 分配器（`ofsn_alloc`/v2 四件套）分配并释放缓冲，由 TS/C++ SDK 门面承担有界值拷贝桥（零跨实例指针与句柄）。单 Chunk 硬顶上限为 `fileSingleIoMaxBytes = 64 MiB`（仅作单次硬顶，不可作默认块）；**默认推荐 Chunk `64 KiB`–`1 MiB`**、**默认高水位背压 `maxBufferedBytes = 4 MiB`**、**`wasm32` 硬顶 `<= 16 MiB`**（防两阶段拷贝打穿 `256 MiB` 线性内存）。超硬顶配置一律返 `OFSN_ERR_INVALID_ARG`；达到高水位时写端暂停推进并等待消费端排空；取消或异常时必须在双端确定性释流与归零待发缓冲，保证 `dispose()` 幂等（0 UAF、0 死锁）。
5. **零新增三方库与分期适配路线**：全部复用仓内既有 `ofsl_libuv` 与运行时原语（100% 零新增库）。`v2.22` 先交付运行时基座、`archive` 与新系统原语并完成 ≥1000 并发流取消/背压压测；`v2.23`（`Plan0015`）全量适配 `filesystem_io`/`network_http`/`compression`/`compression_xz_bzip2`/`archive`/`crypto_stream`/`text_codec`（`memory_buffer` 仅保持一次性/切片视图）。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 方案 A：单二进制单元唯一 `uv_loop_t` + WASM 单线程微任务 + P6 值拷贝流桥（默认 `64K-1M`/`4 MiB`，`wasm32 <= 16 MiB`） | 是 | 零新增三方库；严守 P6/P9 与 `SPEC-CAPI §13.7`；彻底消除 4 处冗余 loop 与空转轮询；防 `wasm32` OOM | 跨二进制存在一次有界块拷贝开销，需门面协调背压高水位 | 唯一同时满足内存隔离、WASM 单线程安全与零外部依赖的工程方案 |
| 方案 B：跨全部原生模块共享唯一进程级全局 `uv_loop_t` 与跨单元共享流缓冲区指针 | 否 | 少一次内存拷贝 | 违反 `SPEC-CAPI §13.7`、P6 分配器归属与 P9 隔离；动态库卸载顺序极易触发 UAF/崩溃 | 破坏二进制单元独立卸载与内存安全基线，不可接受 |
| 方案 C：以 `fileSingleIoMaxBytes = 64 MiB` 作为流默认 Chunk 与缓冲水位 | 否 | 减少小块调用次数 | 在 `wasm32`（`256 MiB` 线性内存）两阶段值拷贝下瞬间耗尽内存引发 OOM | 存在确定性 `wasm32` OOM 风险，必须区分推荐值与硬顶 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

消除单模块内重复 `uv_loop_t` 线程与 `1ms`/`5ms`/`10ms`/`setTimeout(0)` 轮询带来的 CPU 空转与延迟抖动；释放 111 处纯值方法不必要的串行锁争用；为 `archive`、`network_http`、`compression`、`filesystem_io` 等跨二进制大文件场景提供统一可控、防 `wasm32` OOM 的背压传输标准。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

合并 `network_native_runtime`、`execution_timer` 与 `probeLoop` 至单元内 `ofsn_async_executor` 时，若停机排空顺序不当可能触发关闭挂起或回调 UAF；清理 111 处无 `resource` `@ofsl.thread_safe false` 若误删隐含共享状态的方法会破坏 `VIR-021` 并发安全；高并发流取消与背压竞争下可能出现状态机死锁或内存计数泄漏。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

Wave 1A 为事件循环合并强制实施两阶段有序排空（停止入队 -> 取消句柄 -> `uv_run` 排空 -> 销毁）并先在 Windows 编测；清理 `thread_safe false` 逐条交叉核对 `verify-ir.mjs:368-421` 确认无 `resource` 与可变全局状态；Wave 2 执行 ≥1000 并发流取消/背压压测与 Win/WSL 自带 ASan+UBSan 零报告门禁，0 UAF、0 死锁、0 计数泄漏方可通过。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc0054-single-loop-per-binary-unit: Native须在单模块二进制单元内合并4处uv_loop_t(ofsn_async_executor/network_native_runtime/execution_timer_core/probeLoop)至唯一ofsn_async_executor并消SignalWatch/process_posix/SDK轮询，严禁跨二进制进程级全局共享loop，保留SQLite busy有界退避; bind=feature/rfc0054-native-loop-consolidation,feature/rfc0054-concurrency-and-asan-gate
- policy/rfc0054-wasm-microtask-and-cpp-async: WASM维持单线程deferred continuation与微任务驱动(0 setTimeout(0)空转)，C++ SDK新增异步API用独立*Async包装，100%零新增三方库; bind=feature/rfc0054-wasm-microtask-and-thread-safe,feature/rfc0054-concurrency-and-asan-gate
- policy/rfc0054-thread-safe-and-cancel-id: 严守VIR-021仅清理全仓全部无resource状态的纯值方法thread_safe false(现网实测111处，保留受VIR-021管辖的resource闭包及ownerCleanup)；CancellationToken禁跨二进制传递，跨单元取消改传无状态取消ID/回调; bind=feature/rfc0054-wasm-microtask-and-thread-safe,feature/rfc0054-cross-binary-stream-bridge
- policy/rfc0054-stream-backpressure-bounds: 跨二进制流严格遵守P6各自单元分配器与值拷贝桥(零跨实例指针/句柄)，推荐Chunk 64KiB-1MiB、默认高水位maxBufferedBytes=4MiB、wasm32硬顶<=16MiB、单Chunk硬顶fileSingleIoMaxBytes=64MiB，超硬顶返OFSN_ERR_INVALID_ARG且取消/异常确定性释流，通过>=1000并发压测与双端ASan+UBSan零报告; bind=feature/rfc0054-cross-binary-stream-bridge,feature/rfc0054-concurrency-and-asan-gate

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted（v2.22 已全量实施落地并通过独立只读终审 VERDICT: PASS，100% 零新增外部开源库）

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

作为统一异步执行器、无状态 `thread_safe` 收敛与跨二进制流背压协议的已落地权威架构决策长期生效，承接 `v2.23`（`Plan0015`）各模块全量流适配。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

本 RFC 五项决策已在 `Plan0014` `v2.22` 全量实施落地并获原独立只读审查官 `VERDICT: PASS`：完成单二进制单元 4 处 `uv_loop_t` 合并与空转轮询清零、111 处无 `resource` 纯值方法 `thread_safe` 收敛、无状态取消 ID 及跨二进制流背压值拷贝桥，通过 Win/Web/WSL 14 profiles 编测、双端 ASan+UBSan 0 报告、三轨 13/13 Fuzz 与 `ci:fast` 31/31 PASS；全部 4 项关联 feature 已置 `done`。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1.0 | 2026-12-25 | `v2.22` 实施验收闭环：同步 `Plan0014` 方案 A 零新库全量交付、Win/Web/WSL 14 profiles、双端 ASan+UBSan 0 报告、三轨 13/13 Fuzz、`ci:fast` 31/31 与原独立只读审查官 `VERDICT: PASS`，4 项关联 feature 全部置 `done` 并登记 `test/rfc0054-v222-verified` `pass`。
- 1.0.0 | 2026-12-25 | 核心维护者正式批准 `RFC-0054`（`status: accepted`）：确立 Native 单二进制单元唯一 `uv_loop_t` 合并 4 处 loop、消轮询、WASM 单线程微任务、仅清全部无 `resource` 纯值方法（现网实测 111 处，保留 `resource` 闭包及 `ownerCleanup`）`thread_safe false`、无状态取消 ID 与跨二进制流背压值拷贝桥（`64 KiB`–`1 MiB` / `4 MiB` / `wasm32 <= 16 MiB` / 硬顶 `64 MiB`）。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc0054-native-loop-consolidation: done: Native单二进制单元内合并4处uv_loop_t至ofsn_async_executor并消除SignalWatch/process_posix/SDK轮询; type=code; files=cpp/runtime/ofsn_async_executor.cpp,cpp/pal/network/network_native_runtime.hpp,cpp/core/execution_timer/execution_timer_core.cpp,cpp/pal/network/network_unified_server_provider.cpp,cpp/pal/process/posix/process_posix.cpp; tests=scripts/ci/ofsl-ci.mjs
- feature/rfc0054-wasm-microtask-and-thread-safe: done: WASM单线程微任务驱动(0 setTimeout(0))、C++ *Async包装与清理全仓全部无resource纯值方法(现网实测111处，保留resource闭包与ownerCleanup)thread_safe false; type=code; files=cpp/runtime/ofsn_async_executor.cpp,packages/ofsl-runtime/src/index.ts; tests=scripts/ci/ofsl-ci.mjs
- feature/rfc0054-cross-binary-stream-bridge: done: 落地RFC-0054跨二进制流背压值拷贝桥(64K-1M/4M/wasm<=16M/硬顶64M)与无状态取消令牌ID传递; type=code; files=ofsl/registry/security-limits.json,packages/ofsl-runtime/src/index.ts; tests=scripts/ci/ofsl-ci.mjs
- feature/rfc0054-concurrency-and-asan-gate: done: 落地>=1000并发流取消/背压压测、loop安全停机验证与Win/WSL ASan+UBSan零报告门禁; type=code; files=tests/security/security-matrix.json; tests=scripts/ci/ofsl-ci.mjs

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0054-v222-verified: pass: Plan0014 v2.22 全量实施 RFC-0054 五项异步与流背压架构决策并获原独立只读审查官 VERDICT PASS：Native 单二进制单元内合并 4 处 uv_loop_t 至 ofsn_async_executor 并清零 SignalWatch/process_posix/SDK 轮询，WASM 维持单线程微任务(0 setTimeout(0))与 C++ *Async 包装，精准清理全仓 111 处无 resource 纯值方法 thread_safe false，落地无状态取消令牌 ID 与跨二进制流背压值拷贝桥(64K-1M/4M/wasm<=16M/硬顶 64M)；实测 Win/Web/WSL 14 profiles 编测、双端 ASan+UBSan 0 报告、三轨 13/13 Fuzz、并发流取消/背压压测与 ci:fast 31/31 PASS; tests=scripts/ci/ofsl-ci.mjs; covers=policy/rfc0054-single-loop-per-binary-unit,policy/rfc0054-wasm-microtask-and-cpp-async,policy/rfc0054-thread-safe-and-cancel-id,policy/rfc0054-stream-backpressure-bounds; reviewed=OFSL-independent-audit; datetime=2026-12-25T20:00:00+08:00
- test/rfc0054-accepted: pass: 核心维护者正式批准RFC-0054生效：锁定单二进制单元唯一uv_loop_t(合并4处loop)、消轮询、WASM单线程微任务、仅清全仓全部无resource纯值方法(现网实测111处，保留resource闭包与ownerCleanup)thread_safe false、无状态取消ID与跨二进制流背压(64K-1M/4M/wasm<=16M/硬顶64M)，放行Plan0014 Wave 1A; covers=policy/rfc0054-single-loop-per-binary-unit,policy/rfc0054-wasm-microtask-and-cpp-async,policy/rfc0054-thread-safe-and-cancel-id,policy/rfc0054-stream-backpressure-bounds; reviewed=OFSL-maintainer; datetime=2026-12-25T07:00:00+08:00
- test/rfc0054-wave1-wave2-impl: pending: 待Wave 1A/Wave 2实施后完成4处uv_loop_t合并与0空转轮询验证、111处无resource纯值方法thread_safe收敛检查、>=1000并发流取消/背压压测及Win/WSL ASan+UBSan零报告验收; covers=policy/rfc0054-single-loop-per-binary-unit,policy/rfc0054-wasm-microtask-and-cpp-async,policy/rfc0054-thread-safe-and-cancel-id,policy/rfc0054-stream-backpressure-bounds; reviewed=OFSL-engineer; datetime=2026-12-25T06:55:00+08:00

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

- libuv Event Loop Design & Lifecycle Specification（`uv_loop_t` 句柄关闭与排空规范）
- WHATWG Streams Standard（ReadableStream / WritableStream 背压与高水位语义参考）
- Node.js Stream Backpressure 与 AbortSignal 取消模型参考

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

- [Plan0011 总路线](../_cross-module/plan/0011-ofsl-v2-20-to-v2-25-master-roadmap-plan.md)
- [Plan0014 v2.22 开发方案](../_cross-module/plan/0014-ofsl-v2-22-async-model-and-stdlib-core-plan.md)
- [Spec0003 安全基线](../_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md)
- [RFC-0055 二进制单元模型与 H3/P9 修订](RFC-0055-binary-unit-model-and-h3-p9-boundary-revision.md)

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### loopAndPollingAuditList [附录 A：Native 4 处 uv_loop_t 与轮询清零清单]

| 目标位置 | 现状问题 | `v2.22` 收敛方案与保留边界 |
|---|---|---|
| `cpp/runtime/ofsn_async_executor.cpp:460` | 单元运行时异步主循环 | 作为单模块二进制单元唯一权威 `uv_loop_t`，提供统一投递与有序停机排空 |
| `cpp/pal/network/network_native_runtime.hpp:208` | 网络层自建独立 `uv_loop_t` | 接入所属网络二进制单元 `ofsn_async_executor`，消除重复事件循环线程 |
| `cpp/core/execution_timer/execution_timer_core.cpp:518` | 定时器单元自建独立 `uv_loop_t` | 接入所属定时器二进制单元 `ofsn_async_executor` |
| `cpp/pal/network/network_unified_server_provider.cpp:280` | 端口探测临时 `probeLoop` | 改为托管于 `network_server` 二进制单元 `ofsn_async_executor` |
| `SignalWatch` / `process_posix.cpp:105` / C++ SDK | `<=10ms`/`5ms`/`1ms` 轮询等待 | 改为 `uv_signal_t`/`poll`/`eventfd`/自管道及条件变量/事件完成通知 |
| WASM `ofsn_async_executor` | `setTimeout(0)` 空转调度 | 改为单线程 `deferred` continuation 与微任务队列驱动 |
| `cpp/core/database/database_sqlite_native.cpp:32` | SQLite busy hook | 明确保留受控有界退避，不列入强制清零轮询 |

### streamBackpressureStateMachine [附录 B：RFC-0054 流背压参数表与生命周期状态机]

| 参数 / 状态 | 规范值或转换规则 | 约束说明 |
|---|---|---|
| 推荐 Chunk 大小 | `64 KiB` – `1 MiB` | 默认 `256 KiB`，平衡跨界拷贝次数与内存占用 |
| 单 Chunk 硬顶 | `fileSingleIoMaxBytes = 64 MiB` | 超出返 `OFSN_ERR_INVALID_ARG`，严禁作为默认 Chunk |
| 默认高水位 `maxBufferedBytes` | `4 MiB`（Native / Web 默认） | 队列累计字节达到水位即触发 `BACKPRESSURE` 暂停生产端 |
| `wasm32` 高水位硬顶 | `<= 16 MiB` | 防生产+消费双阶段值拷贝击穿 `256 MiB` 线性内存 |
| 生命周期状态机 | `OPEN -> BACKPRESSURE -> DRAINING -> CLOSED / ABORTED` | 仅单向进入终态 `CLOSED`/`ABORTED`；终态调用 `read`/`write` 确定性返回 EOF 或错误 |
| 取消与销毁 | 接收无状态取消 ID 或 `dispose()` 立即进入 `ABORTED` | 双端同步/异步回调排空后按各自 P6 分配器释放缓冲，`dispose()` 严格幂等 |

### threadSafeAndCancelRules [附录 C：@ofsl.thread_safe 与跨二进制取消边界]

- **可清理范围（现网实测 111 处）**：全仓实测 309 处 `@ofsl.thread_safe false` 中，仅清理不持有/不修改 `resource` 状态且无可变全局状态的纯值方法（111 处；原 145 处中 20 处已于 v2.20/v2.21 收口，14 处属 `ownerCleanup`），清理后通过 `verify-ir.mjs`（`VIR-021`）全量门禁。
- **禁止清理范围（198 处）**：22 处 resource 接口、162 处含 resource 方法与 14 处 `ownerCleanup` 继续保留 `VIR-021` 线性化与代际句柄安全校验。
- **跨二进制取消约定**：上游 `execution` 单元的 `CancellationToken` 句柄不得传入其他 `binaryUnit`；SDK 门面将其映射为无状态整数取消令牌 ID 或一次性取消回调桥接至目标二进制单元，目标单元内只校验原子取消标志并快速退场。
