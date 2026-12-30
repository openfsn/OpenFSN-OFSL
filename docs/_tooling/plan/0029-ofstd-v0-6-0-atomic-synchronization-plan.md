---
id: ofsl-ofstd-v0-6-0-atomic-synchronization-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: _tooling
version: "0.8"
datetime: "2026-08-15T18:43:36+08:00"
---

# title [OFSTD v0.6.0 Atomic 与 Synchronization 实施计划]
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

[Plan 0028](./0028-ofstd-v0-5-0-time-random-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

在 OFSTD v0.5.0 闭环后，实现 Atomic、Mutex、ReadWriteLock、Condition、Semaphore、Event、Once 与 BoundedQueue，并以显式生命周期和 fail-closed capability 管理 Native/WASM 差异。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSL 已有 `attributes.thread_safe` 与“默认同一句柄非线程安全”的契约锚点，也已有 `OFSN_ERR_BUSY`/`OFSN_ERR_TIMEOUT`/`OFSN_ERR_NOT_SUPPORTED` 等状态码，但当前计划尚不能假定 Atomic/锁/等待资源、WASM shared-memory/pthreads 或对应 Runtime/PAL capability 已实现。并发公共面会放大 stale handle、destroy/use race、callback 重入、内存序和平台能力差异，必须在受管契约、资源表和共享向量冻结后实现，不能用一个全局 mutex 或各平台不同 Core 规避。

本版本属于批次 D，整体必须在 v0.5.0 闭环后开始，v0.7.0 又必须等待本版本闭环。v0.6.0 内部允许 Atomic、Synchronization、Resource-race tests 三条文件互斥 lane 并行，但共享 IDL/Schema/registry/Generator/Runtime header/CMake/version/ABI baseline 只能由唯一 Foundation Integrator 串行合入。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSTD 契约、资源模型、C++ Core、Runtime/PAL、Generator/SDK、Native/WASM、sanitizer/压力测试与发布维护者。实施者应能从本文明确每类资源的状态机、等待/超时、内存序、线程安全、销毁竞态和 capability 失败行为。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本计划覆盖参数化 Atomic、`Mutex`、`ReadWriteLock`、`Condition`、`Semaphore`、`Event`、无 callback `Once` 协议和唯一线程安全集合 `BoundedQueue<Value>`。每类资源拥有独立 C ABI 与状态机；禁止万能 `ofsn_sync_operation`、禁止为 List/Map 等每个容器加锁、禁止持锁执行未知 callback/I/O/跨模块调用。

本版本不实现 Task/Future/Executor/Channel/Thread（归 v0.7.0），不提供 recursive mutex、barrier/latch、lock-free 容器、进程间同步或自定义 scheduler。`Once` 使用 begin/complete/fail/wait 状态协议而不是跨 ABI callback；若最终决定 callback 形式，必须移入 v0.7.0 的统一 callback RFC，v0.6.0 不得自创回调桥。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### changeSurface [预计变更面]

| 层级 | 计划目标路径 | 允许变更 | 禁止事项 |
|---|---|---|---|
| 契约/SSOT | v0.1.0 OFSTD contract/manifest、type/capability registry 扩展 | add-only 登记原子类型、memory order、同步资源与状态机 | 不复制 registry，不手改 IR/IDL |
| 资源基础 | v0.1.0 批准的 resource table/generation/tombstone 扩展点 | 统一处理实例归属、active operation、waiter、close/destroy | 不给每类资源另建 handle table |
| 单一实现 | `cpp/core/atomic/**`、`cpp/core/synchronization/**` 与共享 OFSTD internal primitive | C++20 STL atomic/mutex/shared_mutex/condition_variable/semaphore/call_once 等准入薄封装 | 不暴露 STL ABI，不按平台分叉 Core |
| Runtime/PAL | `cpp/runtime/**`、获批 PAL Provider | 仅承载 WASM/宿主线程 capability 和不可消除接线 | 新公共面未 RFC 时不得实现；不承载第二同步算法 |
| Generator/SDK | 现有 registry/templateGroup/Runtime adapter | 增量生成资源生命周期与 typed SDK | 不改 runner/emit 核心，不生成虚假 thread-safe 声明 |
| 测试 | `tests/ofstd/**`、`tests/fixtures/ofstd/**`、`tests/framework/**` | model/state-machine、压力、TSan/ASan 可用 lane、Native/WASM/matrix | 不以 sleep 猜测时序，不用单次通过证明无竞态 |
| 文档/版本 | OFSTD/CAPI/Runtime-PAL/SDK/META、本文及 v0.1.0 版本 SSOT | 同步可判定 guarantee 与证据 | 不提前声明 v0.7.0 或 v1.0.0 |

若 v0.1.0 未建立可复用 resource table/registry/Generator 扩展点，或并发能力需要新增 Runtime/PAL 公共面但 RFC 未接受，本版本保持 blocked，禁止另建 support/concurrency 第二套真源。

### referenceFilter [参考 API 过滤]

| 参考源 | 吸收 | 明确拒绝 |
|---|---|---|
| C++20 STL | atomic memory order、mutex/shared_mutex、condition_variable、semaphore 的职责边界 | STL 对象布局、RAII guard 跨 ABI、实现特定 fairness |
| C11 | fixed-width atomic/threads 的显式 order 与状态返回 | 宏/泛型指针 ABI、未受管 `thrd_*` 生命周期 |
| Java `java.util.concurrent` | happens-before、Semaphore/queue/backpressure、显式 thread-safety | JVM monitor/GC、无界 executor queue、强行复刻 Java memory model |
| Node.js | Worker/Atomics capability 检测和主线程阻塞限制 | 用 Promise 模拟锁、busy-wait 或把 event loop 当同步 Core |

参考只用于抽取共同安全语义；实际 memory order、状态码、resource envelope 和 WASM capability 由 OFSL SSOT/RFC/向量固定。

### typeMatrix [公共类型与线程保证]

| C ABI 类型 | SDK 类型 | 允许值/状态 | 同实例线程保证 |
|---|---|---|---|
| `ofsn_atomic_t`、`ofsn_atomic_type_t`、`ofsn_atomic_memory_order_t` | `Atomic<T>` | `atomic` unit service context 自身持有 Boolean/Int32/UInt32/Int64/UInt64；memory order 为完整枚举 | load/store/exchange/CAS/fetch 原子；destroy 与操作并发受同一 service envelope 保护 |
| `ofsn_synchronization_t` | 内部 `SynchronizationContext` | `synchronization` unit service context，统一管理以下相互协作 resources | 只在 unit 内持有 resource table；不跨 unit |
| `ofsn_synchronization_mutex_t` | `Mutex` | unlocked/locked；v0.6.0 非 recursive | lock owner 才可 unlock；destroy 有 owner/waiter/active op 时 BUSY |
| `ofsn_synchronization_read_write_lock_t` | `ReadWriteLock` | readers/writer；不承诺公平性，除非 SPEC 明确 | 多 reader 或单 writer；升级/降级不支持 |
| `ofsn_synchronization_condition_t` | `Condition` | waiters/signaled；允许 spurious wakeup | 与 Mutex 同 unit/context，wait 可安全引用其 handle；调用方循环检查 predicate |
| `ofsn_synchronization_semaphore_t` | `Semaphore` | count ∈ [0,max] | acquire/release 原子；release 超 max invalid |
| `ofsn_synchronization_event_t`、`ofsn_synchronization_event_reset_mode_t` | `Event` | signaled/reset；manual/automatic reset 在 create 固定 | wait/signal/reset 线程安全；auto reset 一次释放一个 waiter |
| `ofsn_synchronization_once_t` | `Once` | uninitialized/running/completed；fail 后 retryable 规则由 SPEC 固定 | begin 只授权一个执行者；无 callback；同执行者重入被拒绝 |
| `ofsn_synchronization_bounded_queue_t` | `BoundedQueue<T>` | open/closed、0..capacity；T 使用 v0.1 registry copy carrier，不接收 collections Value handle | put/take/close/size 线程安全；close 唤醒全部 waiter；destroy 有 waiter/active op 时 BUSY |

所有资源绑定创建它们的 Native/WASM 实例；禁止句柄跨实例/contract unit。Condition 与 Mutex 被有意放入同一 `synchronization` unit；Atomic 保持独立 unit。BoundedQueue 的元素按 `kind + scalar_payload + pointer + length` 或 Canonical JSON deep copy，绝不接收 `ofsn_collections_value_t`。未声明的公平性、优先级继承、实时性和 lock-free 性一律不保证；普通 collections 资源不因本版本自动获得锁。

### apiMatrix [公共函数候选矩阵]

| 资源 | 候选 `ofsn_*` C ABI | 参数化/状态规则 |
|---|---|---|
| Atomic | `ofsn_atomic_create`、`destroy`、`load`、`store`、`exchange`、`compare_exchange`、`fetch_calculate` | `ofsn_atomic_t` 是 service context；type、operation、success/failure memory order 参数化 |
| Mutex | `ofsn_synchronization_mutex_create`、`destroy`、`lock`、`try_lock`、`unlock` | 第一参数为 `ofsn_synchronization_t* ctx`；timeout 展开为 seconds+nanoseconds 标量；try 用 acquired flag |
| ReadWriteLock | `ofsn_synchronization_read_write_lock_create`、`destroy`、`lock`、`try_lock`、`unlock` | 同一 ctx；read/write mode 参数化；不提供隐式 upgrade/downgrade |
| Condition | `ofsn_synchronization_condition_create`、`destroy`、`wait`、`notify` | 同一 ctx 下关联 Mutex resource；notify one/all 参数化；不接收 predicate callback |
| Semaphore | `ofsn_synchronization_semaphore_create`、`destroy`、`acquire`、`try_acquire`、`release` | 同一 ctx；create initial/max；timeout 用标量；release checked |
| Event | `ofsn_synchronization_event_create`、`destroy`、`wait`、`signal`、`reset` | 同一 ctx；reset mode 在 create 固定；wait timeout；destroy race BUSY |
| Once | `ofsn_synchronization_once_create`、`destroy`、`begin`、`complete`、`fail`、`wait` | 同一 ctx；begin 返回 out_execute；无 callback/异常跨 ABI |
| BoundedQueue | `ofsn_synchronization_bounded_queue_create`、`destroy`、`close`、`get_size`、`get_capacity`、`put`、`take` | 同一 ctx；kind+capacity 固定；put/take 使用 copy carrier 和标量 timeout；不接收前序句柄 |

Timeout 统一复用 v0.5.0 Duration 的 seconds+nanoseconds 规范标量，不得传 time unit context/handle，也不得再定义毫秒整数第二套超时类型；负 Duration invalid，零表示非阻塞语义只在 SPEC 明确的 wait API 中允许。所有函数必须声明 callback/reentrancy：本版本所有 C ABI 都不调用用户 callback，故持锁期间不得越过 unit/Provider 边界。

### memoryOrderAndErrors [内存序、常量与错误]

| 类别 | 候选常量/错误 | 规则 |
|---|---|---|
| memory order | `OFSN_ATOMIC_MEMORY_ORDER_RELAXED`、`ACQUIRE`、`RELEASE`、`ACQUIRE_RELEASE`、`SEQUENTIALLY_CONSISTENT` | 映射 C++ memory order；load 禁 Release/AcquireRelease，store 禁 Acquire/AcquireRelease，CAS failure 禁 Release/AcquireRelease且不得强于 success |
| sync mode | `OFSN_SYNCHRONIZATION_LOCK_MODE_READ`/`WRITE`、`OFSN_SYNCHRONIZATION_NOTIFY_ONE`/`ALL`、`OFSN_SYNCHRONIZATION_EVENT_RESET_AUTOMATIC`/`MANUAL` | 稳定枚举、only-add；不得用万能 operation 混合不同资源 |
| capability | `OFSN_CAPABILITY_ATOMIC`、`OFSN_CAPABILITY_SYNCHRONIZATION`、`OFSN_CAPABILITY_BLOCKING_WAIT` | 分项查询/version；WASM shared memory/threads 不满足时 create/operation fail-closed |
| existing status | `OFSN_ERR_INVALID_ARG`、`OFSN_ERR_NOT_INITIALIZED`、`OFSN_ERR_NOT_SUPPORTED`、`OFSN_ERR_BUSY`、`OFSN_ERR_TIMEOUT`、`OFSN_ERR_RESOURCE_EXHAUSTED`、`OFSN_ERR_INTERNAL` | 默认不新增全局码；具体 stale/wrong owner/closed/overflow 映射由 SPEC 固定并通过跨语言向量 |

WASM 只有在构建与宿主同时满足 shared memory/Atomics/threads 及所需 wait 语义时才暴露相应 capability。单线程或不支持 blocking wait 的宿主不得用忙等、JS promise 或同步 no-op 冒充；同一公开行为由同一 Core，Provider 只能提供获批的宿主原语。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### feature-governance-gate [feature/governance-gate]

- [x] 已验证 v0.1.0–v0.5.0 与 RFC-0015 闭环；已复用唯一 registry/envelope、既有 `ofsn_*` ABI、全局 status 与 capability 查询，不新增 Runtime/PAL 公共面或第二真源。

### feature-atomic [feature/atomic]

- [x] 已保存公共 RED 并完成 type/order/CAS/fetch/overflow/invalid-order/stale-handle 与并发 fetch 验证；Atomic 仅由主链生成 C ABI/SDK 并复用单一 C++ Core，未承诺 `is_lock_free`。

### feature-resource-lifecycle-linearization [feature/resource-lifecycle-linearization]

- [x] 已按 RFC-0015 建立统一 owner registry/envelope、active-operation/waiter、dependent count、tombstone、retry 与 context 强制终止；公开行为 barrier、Native/WASM 多实例及 ASAN/UBSAN/LSan 已证明回收与取消路径。

### feature-locks [feature/locks]

- [x] Mutex/ReadWriteLock 已使用独立可取消逻辑状态机，覆盖 owner、try、timeout、read/write、非法 unlock 与 destroy/waiter race；未创建万能 operation 或迁移普通集合。

### feature-signaling [feature/signaling]

- [x] Condition/Semaphore/Event 已实现独立状态机与 context-destroy 取消/唤醒，覆盖 notify、unlock-relock、count/reset/timeout/destroy；waiter 线性化使用公开行为 barrier，不再依赖裸 sleep。

### feature-once [feature/once]

- [x] Once 已实现无 callback 的 begin/complete/fail/wait 独立协议，固定执行者、重入、失败重试、等待者唤醒与 context 终止语义。

### feature-bounded-queue [feature/bounded-queue]

- [x] BoundedQueue 已基于 copy carrier/Canonical JSON 实现容量、FIFO、backpressure、timeout、close 唤醒、deep-copy、waiter/destroy 与 stale/wrong-owner；未接收 Collections handle 或扩展普通集合。

### feature-generator-sdk [feature/generator-sdk]

- [x] 已仅增量扩展 registry/template 生成资源生命周期、enum、六 SDK、WASM exports 与 capability check；compiler/generator/schema/template/target registry 门禁通过。

### feature-conformance [feature/conformance]

- [x] Core 37 项、lifecycle 172 项、Atomic 与 Synchronization 各六端矩阵 6/6、Foundation package/matrix、add-only ABI 与 ASAN/UBSAN/LSan 已通过；WASM 不支持 blocking wait 的路径显式 fail-closed。

### feature-version-closeout [feature/version-closeout]

- [x] Foundation Integrator 已串行合入共享 registry/manifest/Runtime/PAL/CMake/version/ABI baseline，并更新 Architecture/SPEC/Plan/进度/日志/proof；v0.6.0 独立门禁与 clean-HEAD release binding 已闭合，按序放行 v0.7.0，普通模块迁移仍保持锁定。

### parallelBoundary [批次 D6 并行与共享所有权]

| lane | 可并行写入 | 互斥/禁止 |
|---|---|---|
| D6-A Atomic | Atomic contract/Core/litmus/focused tests 的独立文件 | 不写同步资源、shared registry/manifest/Runtime header |
| D6-B Synchronization | Mutex/RWLock/Condition/Semaphore/Event/Once Core 与状态机 tests | 不写 Atomic/Task/Thread；各资源文件互斥 owner |
| D6-C Resource tests | handle/destroy-race/stress/fuzz/sanitizer 独立 fixtures/runner | 不修改生产语义以迁就 flaky；不与 D6-A/B 同写源码 |
| D6-D BoundedQueue/SDK | queue Core/tests及已注册模板扩展文件 | 不给其它集合加锁；不改 Generator runner/emit |
| Foundation Integrator（批次 D6 唯一） | manifest、type/capability registry 条目、共享 resource table/Runtime header/CMake/package/version、ABI/export baseline、文档索引 | 所有 lane 先交付 patch 意图；只在此 lane 串行落共享文件 |

v0.7.0 不得与尚未关闭的 v0.6.0 集成并行；最多可做不写共享文件的调研/测试设计。后续版本只能向 v0.1.0 的 registry/Generator 机制增量登记，发现需要第二 resource table 或第二同步 Runtime 时必须停止。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| D6-G0 | 资源/RFC/RED | 实施批次 1 | 前置验收、状态机、capability 与 race vectors |
| D6-G1 | Atomic/Locks | 实施批次 2（并行 lane） | Atomic、Mutex、ReadWriteLock Core/C ABI |
| D6-G2 | Signaling/Once/Queue | 实施批次 2–3（并行 lane） | 等待资源、Once、BoundedQueue 与压力证据 |
| D6-G3 | 双轨/SDK 验收 | 实施批次 3 | Native/WASM/matrix/ABI/sanitizer/offline evidence |
| D6-G4 | v0.6.0 出口 | 实施批次 4（唯一集成 lane） | 版本/proof/文档同步；放行 v0.7.0 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解/停止条件 |
|---|---|---|
| 万能 sync operation | 非法组合、ABI 难维护 | 每类资源独立生命周期/API；仅 mode/order 参数化同类差异 |
| destroy/use/wait race | UAF/死锁 | shared handle envelope、active/waiter 引用、BUSY 与压力/TSan |
| 错误 memory order | 数据竞态/未定义行为 | 合法矩阵前置验证、litmus 与负向测试 |
| WASM 假并发/忙等 | 卡死主线程、语义虚假 | capability fail-closed；无 threads/wait 时 not supported |
| 为每个容器加锁 | API 膨胀、虚假安全 | 仅 BoundedQueue；其它集合保持显式非线程安全 |
| Condition 测试 flaky | CI 不可靠 | barrier/model/fake deadline；禁止裸 sleep 顺序假设 |
| 平台分叉 Core | 双轨行为漂移 | 单一 Core；仅 RFC Provider 接线；共享向量 |
| 批次 D 共享文件冲突 | 重复 resource/registry | 唯一 Foundation Integrator；lane 文件互斥；v0.7 串行前置 |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### concurrencyPolicies [并发契约规则]

- policy/prerequisite-rfc: v0.1.0–v0.5.0 MUST 闭环；新增 Runtime/PAL/IDL Schema/全局错误 MUST 先 RFC，resource table/capability 前置不满足时本版本 MUST blocked; bind=feature/governance-gate
- policy/resource-lifecycle-linearization: RFC-0015必须先accepted；同owner resource create/use/destroy与context destroy必须用统一active-operation/waiter状态机线性化，并以TSan/ASan、barrier/model、Native/WASM多实例通过后才可解除v0.2的thread-safe拒绝和调用方串行限制; bind=feature/resource-lifecycle-linearization,feature/conformance
- policy/resource-race-safe: 每类资源 MUST 使用同一实例绑定 handle envelope，并固定 active/waiter/destroy BUSY/stale/wrong-owner 语义；MUST NOT 通过裸指针或简单 RAII 声称解决竞态; bind=feature/locks,feature/signaling,feature/once,feature/bounded-queue,feature/conformance
- policy/memory-order-valid: Atomic MUST 参数化稳定 type/operation/memory order 并在进入 Core 前拒绝非法组合，MUST NOT 按每种整数展开 C API 或承诺未验证的 lock-free; bind=feature/atomic
- policy/no-universal-sync: Mutex、ReadWriteLock、Condition、Semaphore、Event、Once 与 BoundedQueue MUST 各有独立资源状态机；MUST NOT 使用万能 sync operation、全局 mutex 或为每个容器加锁; bind=feature/locks,feature/signaling,feature/once,feature/bounded-queue
- policy/no-user-callback: v0.6.0 同步 C ABI MUST NOT 调用用户 callback，Condition predicate 由调用方循环判断，Once MUST 使用 begin/complete/fail/wait 协议; bind=feature/signaling,feature/once
- policy/wasm-fail-closed: WASM shared-memory/threads/blocking-wait capability 不满足时对应 create/operation MUST 返回 not supported，MUST NOT busy-wait、promise 模拟或平台分叉 Core; bind=feature/governance-gate,feature/atomic,feature/locks,feature/signaling,feature/conformance

### ownershipAndEvidencePolicies [所有权与证据规则]

- policy/unit-local-synchronization: Mutex/Condition/Semaphore/Event/Once/BoundedQueue MUST 位于同一 synchronization unit；Atomic 独立；timeout/value 只用标量/copy carrier，禁止 time/collections handle 跨 unit; bind=feature/locks,feature/signaling,feature/once,feature/bounded-queue,feature/conformance
- policy/batch-d6-ownership: v0.6.0 内 Atomic/Sync/Resource-test lane MAY 并行，但共享 registry/manifest/resource table/Runtime header/version/Generator 核心 MUST 由唯一 Foundation Integrator 串行；v0.7.0 集成 MUST 等 v0.6.0 闭环; bind=feature/governance-gate,feature/generator-sdk,feature/version-closeout
- policy/incremental-extension-only: 本版本 MUST 只使用 v0.1.0 add-only registry/template/resource 扩展点，不得重构 emit/runner 核心或建立第二并发基础设施; bind=feature/generator-sdk,feature/version-closeout
- policy/evidence-claim-ceiling: state-model、stress/sanitizer、Native/WASM capability、SDK matrix、ABI/export、offline 与文档 evidence MUST 分层记录；v0.6.0 通过不证明 Task/Thread、完整 OFSTD 或 release; bind=feature/conformance,feature/version-closeout

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### concurrencyFeatures [并发能力]

- feature/governance-gate: done: v0.1.0–v0.5.0、RFC-0015与并发resource/capability SSOT已闭环，未新增Runtime/PAL公共面; type=doc; files=docs/architecture/OFSTD-Architecture.md,docs/architecture/SPEC-CAPI.md,docs/architecture/SPEC-Runtime-PAL.md,docs/_tooling/plan/0029-ofstd-v0-6-0-atomic-synchronization-plan.md; tests=docs/_tooling/plan/0029-ofstd-v0-6-0-atomic-synchronization-plan.md
- feature/resource-lifecycle-linearization: done: 唯一registry/envelope、active/waiter、dependent、retry、逆序回收与context取消已实现并通过lifecycle/sanitizer; type=code; files=cpp/runtime,generator/templates,scripts/generator/lib,ofsl/registry; tests=tests/ofstd,tests/generator,tests/runtime
- feature/atomic: done: atomic unit已实现受限类型、MemoryOrder偏序、CAS/fetch与实例绑定; type=code; files=ofsl/dsl/modules/atomic/atomic.ofsl.ts,cpp/core/atomic,cpp/c_api; tests=tests/ofstd
- feature/locks: done: synchronization unit已实现Mutex/ReadWriteLock独立可取消状态机; type=code; files=ofsl/dsl/modules/synchronization/synchronization.ofsl.ts,cpp/core/synchronization,cpp/c_api; tests=tests/ofstd
- feature/signaling: done: Condition/Semaphore/Event独立wait/notify/count/reset与context取消已实现; type=code; files=ofsl/dsl/modules/synchronization/synchronization.ofsl.ts,cpp/core/synchronization,cpp/c_api; tests=tests/ofstd
- feature/once: done: 无callback begin/complete/fail/wait Once协议已实现; type=code; files=ofsl/dsl/modules/synchronization/synchronization.ofsl.ts,cpp/core/synchronization,cpp/c_api; tests=tests/ofstd
- feature/bounded-queue: done: copy-carrier BoundedQueue容量/FIFO/backpressure/close与ownership语义已实现; type=code; files=ofsl/dsl/modules/synchronization/synchronization.ofsl.ts,cpp/core/synchronization,cpp/c_api; tests=tests/ofstd

### deliveryAndCloseoutFeatures [交付与收口]

- feature/generator-sdk: done: 既有增量生成链已产出同步资源C ABI、六SDK、WASM exports与capability checks; type=code; files=generator/templates,scripts/generator/lib,ofsl/registry,packages/ofsl-runtime; tests=tests/generator,tests/runtime,tests/executable-contracts
- feature/conformance: done: Core/lifecycle、Native/WASM、六端matrix、ABI/package与sanitizer分层验收已通过; type=code; files=tests/ofstd,tests/framework,scripts/release/sanitizerOfstdCpp.mjs; tests=tests/ofstd,tests/framework
- feature/version-closeout: done: clean HEAD上的0.6.0九项release gate全部通过，manifest绑定实现提交008b7c83，Architecture/SPEC/Plan/索引/proof已同步; type=doc; files=docs/_tooling/plan/0029-ofstd-v0-6-0-atomic-synchronization-plan.md,docs/architecture,docs/root,reports/release/0.6.0; tests=reports/release/0.6.0/artifact_manifest.json,reports/release/0.6.0/audit_report.json

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/version-closeout: pass: clean HEAD上的0.6.0九项release gate全部通过，artifact manifest绑定008b7c832a13c2784f4024d780f48eba68a7c489；独立终审P0/P1/P2为零，只关闭v0.6并按序解锁v0.7; covers=policy/resource-race-safe,policy/resource-lifecycle-linearization,policy/memory-order-valid,policy/wasm-fail-closed,policy/evidence-claim-ceiling; tests=reports/release/0.6.0/artifact_manifest.json,reports/release/0.6.0/audit_report.json; reviewed=Codex-main+v06_fresh_independent_audit; datetime=2026-08-15T18:43:36+08:00
- test/plan-contract: pass: Plan约束、实现、独立审计与版本收据已闭环，未新增Runtime/PAL公共面、第二registry、第二Core或手写生成产物; covers=policy/prerequisite-rfc,policy/no-universal-sync,policy/no-user-callback,policy/batch-d6-ownership,policy/incremental-extension-only; reviewed=Codex-main; datetime=2026-08-15T18:43:35+08:00
- test/implementation-acceptance: pass: 公共RED后Core37项、lifecycle172项、两模块六端matrix、Foundation package/matrix、0.5 add-only baseline及8模块ASAN/UBSAN/LSan均通过；独立审计4项finding已按共同根因成组修复; covers=policy/resource-race-safe,policy/resource-lifecycle-linearization,policy/memory-order-valid,policy/wasm-fail-closed,policy/evidence-claim-ceiling; tests=tests/ofstd,tests/generator,tests/runtime,tests/executable-contracts,tests/framework; reviewed=Codex-main+v06_fresh_independent_audit; datetime=2026-08-15T18:03:54+08:00
- test/prerequisite-v0-5: pass: v0.1.0-v0.5.0已闭环，0.5 release receipt绑定3f0150ed且RFC-0015已accepted，Plan0029按序解锁但尚未证明任何并发实现; covers=policy/prerequisite-rfc,policy/resource-lifecycle-linearization; reviewed=Codex-main+v05_final_audit; datetime=2026-08-15T15:50:57+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

completed；v0.6实现、六端矩阵、Foundation package/matrix、add-only ABI、sanitizer、独立终审与clean-HEAD release binding已全部闭合。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

严格按版本顺序进入Plan0030 / v0.7.0 Task与Thread；继续复用唯一生成链和并发生命周期基础设施，不迁移普通OFSL模块。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Atomic、Mutex/ReadWriteLock、Condition/Semaphore/Event、Once与BoundedQueue已通过唯一DSL→IR→IDL→Generator→C ABI→Core→六SDK链路实现。Core37项、lifecycle172项、两模块六端matrix、Foundation package/matrix、0.5 add-only baseline及8模块ASAN/UBSAN/LSan通过；独立审计P0/P1/P2为零，release receipt绑定实现提交008b7c83，v0.6正式闭环。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.8 | 2026-08-15 | clean-HEAD release receipt绑定008b7c83，独立终审P0/P1/P2为零，v0.6正式闭环并按序解锁Plan0030。
- 0.7 | 2026-08-15 | v0.6实现、六端matrix、Foundation package/matrix、add-only baseline与sanitizer通过；仅余clean HEAD release binding和最终proof。
- 0.6 | 2026-08-15 | v0.5正式receipt与独立终审闭环，解除版本前置阻塞并把resource lifecycle linearization转为pending实现。
- 0.5 | 2026-08-14 | 同步 RFC-0015 accepted；保留v0.1.0-v0.5.0前置阻塞并禁止Plan 0025提前实现v0.6并发线性化。
- 0.4 | 2026-08-14 | 接入 RFC-0015 的 resource lifecycle linearization 解锁点，冻结 active/waiter、sanitizer 与 Native/WASM 多实例验收责任。
- 0.3 | 2026-08-12 | 按独立审计将相互引用的同步资源合并到 synchronization unit，BoundedQueue/timeout 改用跨 unit copy/scalar carrier。
- 0.2 | 2026-08-12 | 细化 Atomic/同步资源/BoundedQueue、内存序与销毁竞态、WASM fail-closed、批次 D6 并行边界和版本出口。
- 0.1 | 2026-08-12 | 通过 AIAudit 受管 create 创建最小 PlanV1 骨架。
