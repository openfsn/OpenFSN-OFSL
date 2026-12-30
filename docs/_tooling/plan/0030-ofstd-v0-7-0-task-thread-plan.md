---
id: ofsl-ofstd-v0-7-0-task-thread-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: _tooling
version: "0.8"
datetime: "2026-08-16T01:03:00+08:00"
---

# title [OFSTD v0.7.0 Task、Executor 与 Thread 实施计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围 |
| `implementationPlan` | 实施方案 |
| `timeline` | 里程碑 |
| `risks` | 风险 |
| `structuredRules` | 约束规则 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan 0029](./0029-ofstd-v0-6-0-atomic-synchronization-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

在 OFSTD v0.6.0 闭环后，实现 Task、Future、Executor、CancellationToken、Channel 与 capability-gated Thread，并固定 callback、worker、异常、取消、背压和实例归属。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

v0.6.0 负责 Atomic、同步资源与 BoundedQueue，本版本只在这些原语和统一资源生命周期闭环后构建结构化任务与真实线程。当前 OFSL 虽有 `attributes.async` 和 WASM callback 附加规则，但本计划不能假定 IDL 已能完整表达 callback signature、host registration、WASM table、user data、worker ownership、异步结果和 unregister 竞态；这些公共契约若不够，必须先 RFC/Schema 决策，禁止手写 C 头、SDK callback 或 Runtime 私有桥旁路主链。

本版本属于批次 D，版本级依赖严格串行：v0.7.0 必须等 v0.6.0 完整闭环。共同 callback/lifecycle 契约冻结后，Task/Cancellation/Channel lane 与 Thread/capability lane可以并行写互斥文件；共享 IDL/Schema/registry/Callback envelope payload/worker Provider/Generator/CMake/version/ABI baseline 仍只能由唯一 Foundation Integrator 串行合入。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSTD 契约/Schema、Runtime/PAL、C++ Core、Generator/SDK、WASM callback/worker、Native thread、matrix、安全与发布维护者。实施者应从本文明确任务与线程 capability 分层、callback 生命周期、异常隔离、取消协作、背压、join/detach、销毁竞态和实例归属。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本计划覆盖 `Task`、`Future<Value>`、`Executor`、`CancellationToken`、`Channel<Value>`、`Thread`、`ThreadId`、`yield`、`sleep(Duration)` 和 `hardwareConcurrency`。结构化任务 capability 与真实 parallel-thread capability 必须分离：单线程 WASM MAY 支持 deferred/cooperative task，但 Thread create 必须返回 `OFSN_ERR_NOT_SUPPORTED`；禁止把同步内联调用或 Promise 名称伪装成并行线程。

本版本不实现 actor、fiber/coroutine ABI、进程、分布式队列、无界 executor/channel、线程优先级/亲和性、强制终止、隐式全局线程池或宿主 event loop API。取消是 cooperative request，不保证中断任意 callback、锁等待或系统调用。`v0.7.0` 完成仅表示全部 OFSTD API 实施版本到达；全 API 完整验收仍属于 v0.8.0。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### changeSurface [预计变更面]

| 层级 | 计划目标路径 | 允许变更 | 禁止事项 |
|---|---|---|---|
| 契约/Schema | v0.1.0 OFSTD contract/manifest/registry 扩展与获批 callback/async schema | add-only 表达 callback handle、Task/Future/Thread resources、capability | 不写私有旁路 IDL，不手改 IR/IDL |
| Runtime/PAL | `cpp/runtime/**`、`packages/ofsl-runtime/**`、获批 worker/host callback Provider | 实例内 callback registration/table、deferred scheduling、worker capability 接线 | 不承载第二套 Task/Thread Core，不执行未登记 raw function pointer |
| 单一实现 | `cpp/core/execution/**` 与共享 OFSTD internal primitive | Task/Future/Executor/Cancellation/Channel/Thread 状态机 | 不按平台分端实现公开语义，不把异常抛过 C ABI |
| Generator/SDK | 现有 registry/templateGroup 与各 target adapter | 自动生成 callback adapter、资源生命周期、SDK task/thread 门面 | 不手写某 target 语义，不改 runner/emit 核心循环 |
| 测试 | `tests/ofstd/**`、`tests/fixtures/ofstd/**`、`tests/framework/**` | model、deterministic executor、race/backpressure、Native/WASM/capability/matrix | 不靠 sleep 猜任务顺序，不把 unsupported skip 当 parallel pass |
| 文档/版本 | OFSTD/CAPI/SDK/Runtime-PAL/META、本文和 v0.1.0 版本 SSOT | 同步 callback/worker/claim ceiling 和 evidence | 不把 v0.7.0 提升为 v0.8.0/v1.0.0 |

若 callback、async result、Runtime/PAL worker 或 WASM table 不能经现有 DSL→IR→IDL→Generator 表达，本版本必须 blocked；不得在 `packages/ofsl-runtime`、N-API/JNI/FFI 或 EJS 中各自发明 callback 协议。

### referenceFilter [参考 API 过滤]

| 参考源 | 吸收 | 明确拒绝 |
|---|---|---|
| C++20 STL | thread/future 的 join、result、exception isolation 和 happens-before | C++ callable/template/exception ABI、隐式 `std::async` policy |
| C11 | thread id/yield/join 的小型显式面 | raw function pointer/user data 未受管生命周期 |
| Java Concurrency | Executor/Future/cancellation、bounded queue、shutdown 状态机 | JVM pool/global executor、强制 stop、GC callback ownership |
| Node.js | Promise/AbortSignal/worker capability 的宿主惯用包装 | event loop 作为 Core、单线程假 worker、V8 callback identity |

参考源不决定公开契约；OFSL callback RFC、resource envelope、capability 和共享状态机向量具有优先权。

### capabilityModel [能力与宿主模型]

| capability | 必须保证 | 不支持时 |
|---|---|---|
| `OFSN_CAPABILITY_STRUCTURED_TASKS` | submit 后 deferred 执行、Future 状态、cooperative cancellation、有界 queue/backpressure、异常隔离 | create/submit 返回 `OFSN_ERR_NOT_SUPPORTED`；不得同步内联执行 |
| `OFSN_CAPABILITY_PARALLEL_THREADS` | callback 可在独立 OS/WASM worker thread 并行执行，ThreadId/join/detach/happens-before 有效 | Thread create 返回 not supported；Task MAY 仍 cooperative |
| `OFSN_CAPABILITY_HOST_CALLBACKS` | callback 注册、retain/release、WASM table/host adapter、unregister race 可验证 | 所有依赖 callback 的 API fail-closed |
| `OFSN_CAPABILITY_BLOCKING_WAIT` | wait/join/sleep 不阻塞禁止阻塞的宿主主线程且满足 v0.6.0 wait 语义 | 对应 blocking API not supported；MAY 提供生成 SDK async wait，但必须映射同一 Future 状态 |

同一公开状态机和错误由 OFSTD Core 实现；Native thread、WASM worker、浏览器 cooperative scheduler 等只可作为 accepted Provider。SDK 宿主选路可以不同，但不得改变 task completion、cancel、backpressure、result 或 exception 的可观察语义。

### typeMatrix [公共类型候选矩阵]

| C ABI 类型 | SDK 类型 | 状态/所有权 | 销毁与线程保证 |
|---|---|---|---|
| `ofsn_execution_t` | 内部 `ExecutionContext` | `execution` contract unit service context，统一管理本版本所有相互引用的 callback/task/channel/thread resources | 不得跨实例；不是 OFSTD 总 context |
| `ofsn_execution_callback_t` | 内部生成 `CallbackHandle` | 由 Runtime/SDK 在所属 execution 实例注册；输入/输出使用 copy carrier | unregister 有 in-flight 调用时 BUSY 或延迟释放；禁 raw pointer/跨 unit |
| `ofsn_execution_executor_t` | `Executor` | cooperative 或 parallel mode、bounded queue、worker limit | shutdown 后拒绝 submit；destroy 有 task/worker 时 BUSY |
| `ofsn_execution_task_t` | `Task` | Created/Queued/Running/Completed/Failed/Cancelled | destroy 不取消执行；active 时 BUSY，规则由 SPEC 固定 |
| `ofsn_execution_future_t` | `Future<T>` | Pending/Ready/Failed/Cancelled；结果通过 copy-out carrier 读取 | wait/get 可并发；result 只 take 一次或 copy 规则必须固定 |
| `ofsn_execution_cancellation_token_t` | `CancellationToken` | Active/CancellationRequested；cooperative、幂等 | callback 只可轮询/注册受管 hook；destroy 有订阅/in-flight 时 BUSY |
| `ofsn_execution_channel_t` | `Channel<T>` | bounded open/closed、sender/receiver waiters；T 使用 registry copy carrier | send/receive/close 线程安全；close 唤醒；destroy 有 waiter/active op 时 BUSY |
| `ofsn_execution_thread_t` | `Thread` | New/Running/Completed/Joined/Detached；只能 join 或 detach 一次 | create 成功后资源拥有 thread；destroy 前必须 joined/detached且无 in-flight callback |
| `ofsn_execution_thread_identifier_t` | `ThreadId` | `uint64_t` 标量 token，仅用于相等性/日志关联，不承诺 OS numeric id 或跨进程稳定 | 不是 struct/handle/安全主体；0 可作为 unknown 的唯一规则需冻结 |

所有资源和 callback handle 都属于同一 `execution` contract unit/实例，因而 Task/Future/Callback/Channel/Thread 之间不发生跨 unit handle 传递。Value input/output 只复用 v0.1/v0.4 的 kind/scalar/bytes/Canonical JSON copy carrier，Duration timeout/sleep 只展开 v0.5.0 seconds+nanoseconds，等待/销毁实现复用 v0.6.0 同源内部 primitive 而不接收其 handle。不得再次定义同义 Value、timeout、queue、atomic 或 resource table。

### callbackContract [Callback/worker/异常隔离]

| 维度 | 必须冻结的规则 |
|---|---|
| 注册 | callback 由生成 SDK/Runtime 在目标 execution 实例注册，获得 `ofsn_execution_callback_t`；签名、user data、输入/输出 copy carrier 来自 IDL，不接收任意未校验地址或前序 resource handle |
| retain/release | submit/create 成功后 Core/Runtime retain；完成/取消/创建失败严格配对 release；unregister 与 in-flight 调用有可测试结果 |
| 执行 | submit 不得在调用栈内同步执行未知 callback；Executor/Thread 只能在 capability 声明的执行上下文调用 |
| WASM | callback table index、linear memory 与 worker 属于同一 execution WASM instance；禁止跨实例、跨 contract unit 或复用已释放 table slot |
| 异常 | C++/JS/Java/Python 等异常必须在 adapter 边界捕获并稳定变成 Future Failed + `ofsn_status_t`/受管消息；不得跨 C ABI、线程或 worker 泄漏 |
| 重入 | callback MAY 调用明确标为 reentrant 的 OFSTD API；不得销毁当前 Executor/Task/Thread/callback；违规返回 BUSY/INVALID，禁止死锁 |
| 取消 | token 只提出请求；callback 在受管检查点观察；完成与 cancel race 的唯一 winner 和 Future terminal state 由 SPEC 固定 |

这些规则必须先成为 RFC/Schema/Generator 契约。任何 target 无法生成同一 lifecycle adapter 时，相关 capability blocked，而不是手写 target-specific fallback。

### apiMatrix [公共函数候选矩阵]

| 能力 | 候选 `ofsn_*` C ABI | 关键规则 |
|---|---|---|
| Callback | `ofsn_execution_callback_register`、`unregister` | 第一参数为 `ofsn_execution_t* ctx`；input/output 为 copy carrier；具体是否公开由 RFC 决定，不传 raw function pointer |
| Executor | `ofsn_execution_executor_create`、`shutdown`、`destroy`、`get_state` | 同一 ctx；create 固定 mode/max workers/max queued；无全局默认池 |
| Cancellation | `ofsn_execution_cancellation_token_create`、`destroy`、`request`、`is_requested`、`wait` | 同一 ctx；request 幂等；wait timeout 用 seconds+nanoseconds 标量 |
| Task/Future | `ofsn_execution_task_submit`、`request_cancellation`、`get_state`、`destroy`；`ofsn_execution_future_wait`、`get_state`、`take_result`、`destroy` | 同一 ctx；submit 输入 unit-local callback/token 与 copy carrier，输出 unit-local Task/Future；result 通过 copy-out carrier |
| Channel | `ofsn_execution_channel_create`、`close`、`destroy`、`send`、`receive`、`get_size`、`get_capacity` | 同一 ctx；send/receive 使用 copy carrier + 标量 timeout；禁止 collections/synchronization handle |
| Thread | `ofsn_execution_thread_create`、`join`、`detach`、`destroy`、`get_identifier`、`get_current_identifier`、`yield`、`sleep`、`get_hardware_concurrency` | 同一 ctx；callback unit-local；join/sleep 用标量 Duration；ThreadId 只写 uint64 out |

为避免函数爆炸，同一资源内部的 mode/state 使用稳定枚举参数；但 Task、Future、Executor、Channel、Thread 生命周期不同，禁止塞入万能 concurrency operation。SDK MAY 提供 async/await、Promise、Java Future 等宿主惯用门面，但它们必须观察同一 C ABI Future 状态，不可建立第二执行器。

### errorsAndLimits [错误、背压与限制]

| 场景 | 映射 |
|---|---|
| null/非法 mode/state/跨实例/stale handle | 现有 `OFSN_ERR_NULL_PTR` / `OFSN_ERR_INVALID_ARG` / `OFSN_ERR_NOT_INITIALIZED`，精确分类由 SPEC 固定 |
| capability 缺失 | `OFSN_ERR_NOT_SUPPORTED`，不得 inline/fallback |
| queue/channel/executor 达上限 | 显式 accepted flag 或 `OFSN_ERR_RESOURCE_EXHAUSTED`，每函数唯一语义 |
| wait/join/send/receive 超时 | `OFSN_ERR_TIMEOUT`，不得悄悄转 cancelled |
| destroy/shutdown/unregister 与 in-flight 竞态 | `OFSN_ERR_BUSY` 或受管 drain；不得 UAF/静默丢 callback |
| callback 异常/未知失败 | Future Failed + 既有声明状态或 `OFSN_ERR_INTERNAL`；消息 copy-out 有界且不得泄密 |
| close/cancel/complete race | 由状态机决定单一 terminal winner；可预期 closed/cancelled 尽量用 state/flag，不默认新增全局错误码 |

所有 queue/channel/executor 都必须显式 capacity/max workers/max in-flight/max result bytes；背压不能通过无界内存、无限 thread 创建或宿主默认线程池转移。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### feature-governance-gate [feature/governance-gate]

- [x] v0.1.0–v0.6.0已闭环，RFC-0018已接受callback/async/result/worker/instance lifecycle、Schema、Runtime/PAL Provider、资源表和capability边界；Plan0030 protected实现按序解锁。

### feature-callback-runtime [feature/callback-runtime]

- [x] 先为 register/retain/release/in-flight/unregister、WASM table slot、跨实例、异常、重入和创建失败清理建立原因正确 RED；再由 DSL/IDL/Generator 生成统一 callback adapter，Runtime 只管理实例内桥接，Core 不保存 raw host pointer。

### feature-task-cancellation [feature/task-cancellation]

- [x] 使用 deterministic executor/model test 先固定同一 execution context 内 Executor/Task/Future/Cancellation 状态机、deferred submit、bounded queue、shutdown、terminal winner、copy-out result ownership、异常与 cooperative cancel；再在单一 Core 实现，不使用前序 Value handle、隐式全局池或同步 inline fallback。

### feature-channel [feature/channel]

- [x] 基于 v0.1 copy carrier、v0.4 Value 语义、v0.5 Duration 标量和 v0.6 wait internal primitive 建立 bounded Channel RED，覆盖 FIFO、backpressure、timeout、close 唤醒、send/receive flags、cancel/destroy race、跨 unit/实例/stale handle 后实现；不得接收前序资源句柄或复刻 BoundedQueue 算法源。

### feature-thread [feature/thread]

- [x] 先冻结 Thread create/run/complete/join/detach/destroy、ThreadId equality、yield/sleep/hardwareConcurrency、callback exception 和 cancel token 关系；用 Native real-thread 与 WASM supported/unsupported vectors 建 RED，再经同一 Core/Provider 实现，禁止单线程 WASM 假线程。

### feature-generator-sdk [feature/generator-sdk]

- [x] 仅通过 v0.1.0 registry/templateGroup 和已接受 callback Schema 生成 C/C++/TS/Node/PHP/Java/Python adapter、WASM exports 与 capability guards；Promise/async/Future 门面只包装同一状态机。运行 compiler/generator/schema/template/target checks 与生成 diff。

### feature-conformance [feature/conformance]

- [x] 运行 deterministic state-model、race/stress/TSan/ASan 可用 lane、callback fault injection、真实 Native/WASM cooperative/parallel/unsupported lane、live target matrix、ABI/export、worker cleanup 与 fresh/offline consumer；不得把无 worker 环境 skip 提升为 parallel pass。

### feature-version-closeout [feature/version-closeout]

- [x] 由 Foundation Integrator 串行合入共享 callback Schema/registry/Runtime/PAL/Generator/CMake/version/ABI baseline，更新 Architecture/SPEC/Plan/进度/日志/proof；关闭 v0.7.0 后只放行 v0.8.0 全 API 验收，不迁移普通模块。

### parallelBoundary [批次 D7 并行与共享所有权]

| lane | 可并行写入 | 互斥/禁止 |
|---|---|---|
| D7-G0 Contract（先串行） | callback/lifecycle RFC、Schema、状态机与 adapter test contract | 未冻结前其它生产 lane不得开始 |
| D7-A Task/Cancellation | Executor/Task/Future/Cancellation Core 与 deterministic tests 的独立文件 | 不写 Thread/worker Provider、共享 callback table/registry |
| D7-B Channel | Channel Core/model/backpressure tests 独立文件 | 不复制 BoundedQueue/resource table；不写 Task/Thread |
| D7-C Thread capability | Thread Core、Native/WASM Provider 独立文件与 capability tests | 不改 Task executor；无 capability 不做 fallback |
| D7-D SDK/adapters | 已批准 callback template adapter 与各 target focused tests | 不改 Generator runner/emit，不自创 target protocol |
| Foundation Integrator（批次 D7 唯一） | manifest、Schema/type/capability registry、callback table/Runtime header、Provider/CMake/package/version、ABI/export baseline、受管索引 | 汇总互斥 lane；v0.6.0 完成后才开始合入 |

共享文件冲突由 Foundation Integrator 处理，lane 不得同时编辑。所有后续注册必须使用 v0.1.0 增量机制；若 callback contract 迫使重写 Generator 核心或为每个 target 建专用执行器，必须 blocked 并回到 RFC。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| D7-G0 | Callback/RFC/Schema | 实施批次 1（串行） | callback/worker/lifecycle 契约与 RED |
| D7-G1 | Task/Channel | 实施批次 2（并行 lane） | structured task、cancel、future、channel Core/C ABI |
| D7-G2 | Thread | 实施批次 2（并行 lane） | parallel capability、Thread Core/Provider 与 fail-closed |
| D7-G3 | 双轨/SDK 验收 | 实施批次 3 | callback fault/race、Native/WASM/matrix/ABI/offline evidence |
| D7-G4 | v0.7.0 出口 | 实施批次 4（唯一集成 lane） | 版本/proof/文档同步；放行 v0.8.0 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解/停止条件 |
|---|---|---|
| IDL callback 表达不足 | target 私有协议/第二真源 | 先 RFC/Schema；Generator统一生成；不足则 blocked |
| 单线程 WASM 假平行 | API 名义与行为不符 | task/parallel capability 分离；Thread not supported |
| submit 同步内联 callback | 重入/死锁/栈爆 | submit 必须 deferred；deterministic executor 验证 |
| callback unregister/in-flight race | UAF/table slot 复用 | retain/release + generation + BUSY/drain；fault/stress tests |
| 强制取消/终止 | 资源泄漏、锁破坏 | cooperative token；terminal race 状态机；不提供 force kill |
| 无界 executor/channel | 内存/线程耗尽 | capacity/max worker/in-flight 全部显式；背压向量 |
| 各 SDK 自建 Promise/Future | 语义分叉 | SDK 只映射同一 C ABI Future，不建第二 executor |
| 批次 D7 共享文件冲突 | callback/worker 重复 | G0 先串行冻结；唯一 Foundation Integrator；互斥 lane |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### contractPolicies [前置、能力与生命周期]

- policy/prerequisite-callback-rfc: v0.1.0–v0.6.0 MUST 闭环；callback/async/result/worker/Runtime-PAL/Schema 契约 MUST 先 RFC 并能走完整主链，否则相关能力 MUST blocked; bind=feature/governance-gate,feature/callback-runtime
- policy/capability-split: structured task、parallel thread、host callback、blocking wait capability MUST 独立查询/version；单线程 WASM MUST NOT 以同步 inline、Promise 名称或 busy-wait 冒充 parallel thread; bind=feature/task-cancellation,feature/thread,feature/conformance
- policy/callback-lifecycle: callback MUST 由生成 Runtime/SDK 在所属实例注册并严格 retain/release，禁止 raw pointer/跨实例/table-slot 复用；异常必须隔离为 Future failure/status; bind=feature/callback-runtime,feature/task-cancellation,feature/thread
- policy/structured-state-machine: Executor/Task/Future/Cancellation MUST 有 bounded/deferred/terminal 状态机，取消 MUST cooperative，MUST NOT 使用隐式全局 pool、同步 fallback 或强制终止; bind=feature/task-cancellation
- policy/execution-unit-local-resources: Callback/Executor/Task/Future/Cancellation/Channel/Thread MUST 全部属于同一 execution unit/context；跨版本 Value/Duration/Sync 只复用 copy/scalar/internal primitive，不得传前序 handle; bind=feature/callback-runtime,feature/task-cancellation,feature/channel,feature/thread,feature/conformance
- policy/channel-bounded-reuse: Channel MUST 有界并复用 v0.4 Value 语义、v0.5 Duration 标量、v0.6 同源 resource/wait primitive，MUST NOT 复制 BoundedQueue/resource table 或创建无界 queue; bind=feature/channel
- policy/thread-lifecycle: Thread MUST 明确 create/run/join/detach/destroy、ThreadId、sleep/yield 与 callback 异常；destroy MUST NOT 丢弃 running thread，parallel capability 缺失 MUST not supported; bind=feature/thread

### deliveryPolicies [生成、并行与证据]

- policy/sdk-single-semantics: 所有 SDK async/Promise/Future adapter MUST 由 Generator 生成并观察同一 C ABI Future/Thread 状态，MUST NOT 建 target-specific executor/cancellation/error 语义; bind=feature/generator-sdk,feature/conformance
- policy/batch-d7-ownership: v0.7.0 MUST 等 v0.6.0 闭环；共同 callback contract 冻结后内部 lane MAY 并行，但共享 Schema/registry/callback table/Runtime-PAL/version/Generator 核心 MUST 由唯一 Foundation Integrator 串行; bind=feature/governance-gate,feature/callback-runtime,feature/generator-sdk,feature/version-closeout
- policy/incremental-extension-only: 本版本 MUST 只使用 v0.1.0 add-only registry/template 扩展，不得重写 emit/runner 核心或为 target 建第二 Task/Thread 实现; bind=feature/generator-sdk,feature/version-closeout
- policy/evidence-claim-ceiling: model/race/fault、Native/WASM cooperative/parallel/unsupported、SDK matrix、ABI/export、worker cleanup、offline 和文档 evidence MUST 分层；v0.7.0 通过只放行 v0.8.0，不证明全 API验收、迁移或 release; bind=feature/conformance,feature/version-closeout

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### runtimeFeatures [契约、Runtime 与 Core feature]

- feature/governance-gate: done: v0.1.0–v0.6.0串行闭环且RFC-0018 accepted，named callback/worker/Schema与capability边界已冻结; type=doc; files=docs/rfc/RFC-0018-ofstd-v0-7-execution-callback-worker.md,docs/architecture/OFSTD-Architecture.md,docs/architecture/SPEC-SDK.md,docs/architecture/SPEC-Runtime-PAL.md,docs/_tooling/plan/0030-ofstd-v0-7-0-task-thread-plan.md; tests=docs/rfc/RFC-0018-ofstd-v0-7-execution-callback-worker.md
- feature/callback-runtime: done: RFC-0018 named callback经唯一registry/envelope注册、retain/release与active-operation保护，Core只保存稳定token且callback异常隔离; type=code; files=ofsl/schema,ofsl/dsl/modules,cpp/runtime,packages/ofsl-runtime,generator/templates; tests=tests/ofstd,tests/execution,tests/generator
- feature/task-cancellation: done: execution unit已实现bounded/deferred Executor、Task、Future与cooperative Cancellation状态机; type=code; files=ofsl/dsl/modules/execution/execution.ofsl.ts,cpp/core/execution,cpp/c_api; tests=tests/ofstd,tests/execution
- feature/channel: done: execution unit已复用copy/scalar/internal wait primitive实现有界Channel、背压、timeout与close语义; type=code; files=ofsl/dsl/modules/execution/execution.ofsl.ts,cpp/core/execution,cpp/c_api; tests=tests/ofstd,tests/execution
- feature/thread: done: execution unit已实现capability-gated Thread/ThreadId/join/detach/yield/sleep/hardwareConcurrency与fail-closed WorkerProvider; type=code; files=ofsl/dsl/modules/execution/execution.ofsl.ts,cpp/core/execution,cpp/runtime,cpp/c_api; tests=tests/ofstd,tests/execution

### deliveryFeatures [生成、验收与版本 feature]

- feature/generator-sdk: done: 六target adapter、WASM exports与capability guards已进入HEAD，Generator574项、direct-string 298项与Execution六端运行验收通过; type=code; files=generator/templates,scripts/generator/lib,ofsl/registry,packages/ofsl-runtime; tests=tests/generator,tests/execution,tests/executable-contracts
- feature/conformance: done: 公共契约、Native/WASM、六SDK、callback fault、worker cleanup、聚合matrix、add-only、package及ASAN/UBSAN/LSan分层验收已通过; type=code; files=tests/ofstd,tests/execution,tests/framework,scripts/release; tests=tests/ofstd,tests/execution,tests/framework,reports/release/0.7.0/audit_report.json
- feature/version-closeout: done: clean HEAD上的0.7.0九项release gate全部通过，manifest绑定实现提交a509414d，Architecture/SPEC/Plan/索引/proof已同步并仅解锁Plan0031; type=doc; files=docs/_tooling/plan/0030-ofstd-v0-7-0-task-thread-plan.md,docs/architecture,docs/root,reports/release/0.7.0; tests=reports/release/0.7.0/artifact_manifest.json,reports/release/0.7.0/audit_report.json

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/version-acceptance: pass: clean HEAD release gate九项全过，add-only、package、聚合matrix、ASAN/UBSAN/LSan与commit binding均通过，artifact manifest绑定a509414d；只关闭v0.7并解锁Plan0031，不证明完整OFSTD或普通模块迁移; tests=tests/ofstd,tests/execution,tests/framework,reports/release/0.7.0/audit_report.json; covers=policy/capability-split,policy/callback-lifecycle,policy/structured-state-machine,policy/thread-lifecycle,policy/evidence-claim-ceiling; reviewed=Codex-main+v07_execution_final_audit; datetime=2026-08-16T01:03:00+08:00
- test/plan-contract: pass: RFC-0018、Plan结构、独立findings-first审计、实现和release证据已闭环，无第二registry、第二Core或target私有executor; covers=policy/prerequisite-callback-rfc,policy/batch-d7-ownership,policy/incremental-extension-only; reviewed=Codex-main; datetime=2026-08-16T01:03:00+08:00
- test/aggregate-matrix: pass: Execution专用六SDK运行驱动已接入OFSTD聚合matrix，不再错误要求通用execution.json向量；Execution聚焦与OFSTD全聚合命令均exit=0; covers=policy/capability-split,policy/sdk-single-semantics,policy/evidence-claim-ceiling; reviewed=Codex-main; datetime=2026-08-15T23:44:00+08:00
- test/implementation-independent-audit: pass: execution公共契约3项、Native23项、Node12项、WASM10项、PHP12项、Python9项、Java9项、Generator574产物、direct-string 298项与ASAN通过；UBSAN/LSan在当前Windows环境不可用不计通过，独立findings-first复审P0/P1/P2为零; tests=tests/ofstd,tests/execution,tests/generator,tests/executable-contracts; covers=policy/capability-split,policy/callback-lifecycle,policy/structured-state-machine,policy/thread-lifecycle,policy/sdk-single-semantics,policy/incremental-extension-only; reviewed=Codex-main+v07_execution_final_audit; datetime=2026-08-15T23:20:00+08:00
- test/governance-gate: pass: v0.6 clean-HEAD release receipt已闭合，RFC-0018接受唯一named callback/worker Provider与既有registry复用边界；只解锁protected实现; covers=policy/prerequisite-callback-rfc,policy/batch-d7-ownership,policy/incremental-extension-only; reviewed=Codex-main; datetime=2026-08-15T19:05:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

closed；v0.7.0 execution契约、Core、双轨、六SDK、独立审计与clean-HEAD release receipt已闭环。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持v0.7.0证据不可变并按序放行Plan0031完整API验收；普通OFSL模块迁移仍锁定到Plan0032。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

RFC-0018约束已通过唯一DSL→IR→IDL→Generator→C ABI→Core→SDK链落地；Runtime唯一registry/envelope管理callback owner与active-operation，WorkerProvider对不支持parallel的Node/WASM fail-closed。公共RED→GREEN、六SDK、Native/WASM、独立审计、全聚合matrix、add-only、package与ASAN/UBSAN/LSan均通过；最终release receipt九项全过并绑定`a509414d`。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.8 | 2026-08-16 | v0.7 clean-HEAD release gate九项全过并绑定a509414d，关闭Plan0030并仅解锁Plan0031完整API验收。
- 0.7 | 2026-08-15 | 将Execution专用六SDK运行驱动接入OFSTD聚合matrix；聚焦与全聚合命令exit=0，等待干净HEAD最终release receipt。
- 0.5 | 2026-08-15 | 完成v0.7 execution契约、Core、唯一callback registry/envelope、WorkerProvider、双轨与六SDK实现；独立审计P0/P1/P2归零，release closeout待执行。
- 0.4 | 2026-08-15 | v0.6正式闭环且RFC-0018 accepted，冻结execution callback/worker边界并解锁protected实现。
- 0.3 | 2026-08-12 | 按独立审计合并为单一 execution 状态型 unit，Value/Duration/同步跨版本依赖改为 copy/scalar/internal primitive。
- 0.2 | 2026-08-12 | 细化 Task/Future/Executor/Cancellation/Channel/Thread、callback/worker RFC、capability 分层、批次 D7 并行边界与 v0.8.0 出口。
- 0.1 | 2026-08-12 | 通过 AIAudit 受管 create 创建最小 PlanV1 骨架。
