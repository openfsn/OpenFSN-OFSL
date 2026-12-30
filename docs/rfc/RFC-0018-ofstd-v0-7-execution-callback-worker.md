---
id: ofsl-rfc-0018-ofstd-v0-7-execution-callback-worker
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: accepted
module: ofstd
version: "1.0"
datetime: "2026-08-15T11:00:11.655Z"
rfc: "0018"
title: ofstd-v0-7-execution-callback-worker
created: "2026-08-15"
owners: owner
approvers: owner-delegated
triggers: new_module,runtime_pal_public_surface,idl_schema_extension
related_prs: none
supersedes: none
superseded_by: none
---

# title [OFSTD v0.7 Execution Callback 与 Worker 边界]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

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

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSTD v0.7.0 Task、Executor 与 Thread 实施计划](../_tooling/plan/0030-ofstd-v0-7-0-task-thread-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

批准 `execution` 普通契约单元、IDL named callback kind、唯一 resource registry 中的 Callback envelope 与 OFSL-owned worker Provider，使 Task/Future/Executor/CancellationToken/Channel/Thread 经唯一 DSL→IR→IDL→Generator→C ABI→Core→SDK 链实现。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Plan 0024–0029 已关闭 v0.1–v0.6，并形成唯一 Foundation capability、copy carrier、resource registry/envelope、active-operation 与同步 shutdown 语义。现有 IDL 只有 `attributes.async` 布尔标志，不能表达 callback signature、retain/release、user data、WASM table slot、异常隔离或 worker capability；Plan 0030 明确要求先 RFC/Schema。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

面向 DSL/IR/IDL、Runtime/PAL、C ABI/Core、Generator、Native/WASM、六 SDK、并发/所有权、sanitizer 与 release gate 维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

只覆盖 `execution` unit 的 Callback、Executor、Task、Future、CancellationToken、Channel、Thread、ThreadId、yield/sleep/hardwareConcurrency。不得新增全局错误码、`ofstd_*` ABI、第二 registry/Core/allocator/queue/atomic/scheduler、raw 未登记函数指针、跨 unit resource、强制线程终止、无界队列、同步 inline callback fallback 或普通模块迁移。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

核心结论：add-only 准入 `execution` unit 与 named callback kind；callback 参数由 Generator 统一展开为 C function/user-data/release carrier并立即注册为所属 context 的 Callback resource，Core 只持稳定 callback token；worker 只经 OFSL-owned Provider 执行同一 Core 状态机，单线程 WASM 的 Thread 必须返回 `OFSN_ERR_NOT_SUPPORTED`。

DSL callback 使用带 `@ofsl.kind callback` 的命名函数类型；输入输出只允许 fixed scalar、enum、bytes/string、struct及既有copy carrier，禁止resource、callback嵌套、optional callback和跨unit ref。IR/IDL `types.<name>.kind=callback`固定params、returns与throws_status，VerifyIRPass一次校验。

C projection生成callback function/release typedef。variable output由adapter使用`ofsn_alloc`分配，Core复制后`ofsn_free`；callback status使用现有int32错误，异常映射INTERNAL。Callback复用RFC-0015唯一registry/envelope；Task/Thread用dependency和in-flight保护，unregister有依赖或执行中返回BUSY并保持live，release hook在最后引用归零后恰好一次。

Executor有界；worker_count=0为显式pump推进的cooperative/deferred模式，submit不inline。worker_count>0和Thread只在parallel capability可用时经Provider创建。Foundation唯一capability registry add-only登记EXECUTION=10、HOST_CALLBACKS=11、PARALLEL_THREADS=12；execution context按同一编号补充实例/adapter真值，禁止第二编号表。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| named callback + 唯一envelope + OFSL worker Provider | 是 | 单一Schema/Generator、六端一致 | 需扩IDL与adapter | 唯一满足Plan0030 |
| 各SDK自建Promise/Executor | 否 | 初期简单 | 状态与错误分叉 | 违反单一Core |
| Core保存raw function pointer | 否 | C路径短 | WASM/JNI/GC失效 | 无实例所有权 |
| submit同步inline callback | 否 | 无scheduler | 重入死锁且伪装异步 | 必须deferred |
| 单线程WASM模拟Thread | 否 | API表面统一 | 无真实并行 | 必须NOT_SUPPORTED |
| execution专属registry/queue | 否 | 局部方便 | 第二真源 | 复用RFC-0015与v0.6 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- 六 SDK 共享同一 callback lifecycle 与 Future/Thread 状态，不维护六套执行器语义。
- Native、WASM cooperative 与 parallel capability 独立验收，unsupported 不被 skip 或假线程掩盖。
- callback、Task、Thread 继承统一 owner/envelope、dependent 和 shutdown 线性化。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- named callback 使 Compiler/Schema/Generator 及六 target adapter 同时增加新投影。
- JNI/PHP/Python、Node 与 WASM table 存在 GC、线程附着和 unregister 竞态。
- worker、context shutdown 与 callback 重入组合会放大死锁和 UAF 风险。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- 公共 compiler/generator 负例先固定唯一 Schema/C projection，再统一生成。
- adapter 保存 shared owner token、strong callback reference、in-flight 计数和 finalizer 边界；不安全的并行adapter必须unsupported。
- deterministic barrier/model覆盖submit不inline、terminal winner、unregister BUSY、shutdown wake及join/detach；可用sanitizer分层运行。
- 独立审计检查第二registry/Core/executor、raw pointer、GC/JNI/WASM table、异常穿越和死锁。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/execution-unit-add-only: v0.7 MUST只加execution unit与EXECUTION=10/HOST_CALLBACKS=11/PARALLEL_THREADS=12，继续使用ofsn_*与既有registry/Generator; bind=feature/governance-gate,feature/callback-runtime,feature/generator-sdk
- policy/named-callback-schema: callback MUST由DSL named function type→IR/IDL kind=callback→单次Verify→Generator机械投影，禁止target私有协议、resource嵌套和跨unit ref; bind=feature/callback-runtime,feature/generator-sdk
- policy/callback-copy-allocator: callback variable result MUST用ofsn_alloc交付且由Core复制后ofsn_free，status/out原子且异常映射INTERNAL; bind=feature/callback-runtime,feature/task-cancellation,feature/thread
- policy/callback-owner-lifecycle: Callback MUST复用RFC-0015唯一registry/envelope、dependent/in-flight/BUSY重试与context shutdown，release hook恰好一次; bind=feature/callback-runtime,feature/task-cancellation,feature/thread
- policy/deferred-no-inline: Executor submit MUST有界且deferred；worker_count=0只由显式pump推进，禁止同步inline或隐式global pool; bind=feature/task-cancellation,feature/conformance
- policy/capability-runtime-truth: Foundation唯一编号registry报告build capability，execution context按同一编号报告instance/adapter capability；缺parallel时返回NOT_SUPPORTED且out不写; bind=feature/thread,feature/conformance
- policy/thread-lifecycle-provider: Thread MUST经OFSL-owned Provider执行同一Core状态机且join/detach一次、destroy不遗失running thread，禁止WASM假线程和强制stop; bind=feature/thread,feature/conformance
- policy/channel-v06-reuse: Channel MUST有界并复用Value copy carrier、Duration标量、v0.6 wait/shutdown primitive与唯一resource registry; bind=feature/channel,feature/conformance
- policy/sdk-generated-host-adapter: 六SDK adapter MUST由Generator生成并持shared owner token/strong callback ref，禁止target第二executor和错误语义; bind=feature/generator-sdk,feature/conformance
- policy/evidence-claim-ceiling: model/race/fault、Native/WASM cooperative/parallel/unsupported、六SDK、sanitizer、ABI/offline/release evidence MUST分层；v0.7只解锁v0.8; bind=feature/conformance,feature/version-closeout

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted；维护者已明确授权后续问题由主代理自行解决且无需再次等待批准，本决策仅解锁Plan0030 protected实现，不证明v0.7完成。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

先以独立治理提交固化accepted状态和Plan0030边界，再建立公共callback/schema RED并整批实施execution unit。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已核对v0.6 release receipt、现有async字段、Foundation capability 1–9、RFC-0015 registry/envelope与v0.6 shutdown primitive，形成named callback、C carrier、唯一envelope、deferred executor、worker Provider、Thread fail-closed、六SDK和验收关联矩阵。实现与v0.7验收尚未开始。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0 | 2026-08-15 | 接受execution unit、named callback Schema、实例callback lifecycle、deferred executor与OFSL-owned worker Provider边界，解锁Plan0030 protected实现。
