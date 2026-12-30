---
id: ofsl-ofstd-v2-0-0-breaking-public-surface-upgrade-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: accepted
module: ofstd
version: "1.22"
datetime: "2026-08-27T23:16:45+08:00"
---

# title [OFSTD v2.0.0 Core 优先升级计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 通用契约基础实施计划 |
| `overview` | OFSTD-only 目标、输入与职责边界 |
| `scope` | 数据类型效果、11 unit owner/class 与 Core 波次 |
| `implementationPlan` | 消费冻结契约后批量实现 OFSTD 的顺序 |
| `timeline` | 从 `CONTRACT_GREEN` 到 `OFSTD_GREEN` |
| `risks` | 复用、资源依赖、测试漂移和契约失效风险 |
| `structuredRules` | OFSTD-first 的可执行硬约束 |
| `featureList` | OFSTD Core 与 focused receipt 条目 |
| `acceptanceRecords` | 尚未执行的 OFSTD 验收 |
| `currentStatus` | draft/blocked 状态和声明上限 |
| `versionHistory` | 文档版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL v2 通用契约基础实施计划](../../_tooling/plan/0037-ofsl-v2-common-contract-foundation-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

只在未失效的 `CONTRACT_GREEN` 产生后，消费冻结的 v2 DSL/IDL/C ABI/SDK skeleton，先批量实现 OFSTD 纯值/无状态能力，再批量实现 resource/concurrency 能力，最后对 OFSTD 执行一次 focused Native/WASM/C++/TS 交叉验收并签发 `OFSTD_GREEN`。本计划不修改契约工具链，不实现独立模块，不运行 full CI、全 profile、pack/materialize/release 或 breaking cutover。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSTD 是 `sdkCompositions.ofstd`，组合 `foundation/numeric/math/binary/memory/collections/time/deterministic_random/atomic/synchronization/execution` 11 个 physical contract unit。当前人工 inventory 已覆盖 Foundation globals 7、methods 181、concrete types 52、default service containers 11；逐声明目标见 [OFSTD v2 DSL 接口迁移台账](../spec/0001-ofstd-v2-dsl-interface-migration-ledger.md)，机器字段和 receipt 见 [Spec0002](../../root/spec/0002-ofsl-v2-migration-manifest-and-candidate-protocol.md)。现有 Numeric Core 2526/0 与 resource envelope/lease/lifecycle 仅是复用基线，不等于 v2 GREEN。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSTD Foundation Integrator、11 unit C++ Core/C ABI adapter、Native/WASM、C++/TS SDK 和 focused test 维护者。Schema/Compiler/Generator 维护者只在 `CONTRACT_GREEN` 被判失效后回到 Plan0037，不在本计划边做边改。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

只允许修改 `cpp/core/{numeric,math,binary,memory,collections,time,deterministic_random,atomic,synchronization,execution,ofstd}/**`、必要的 generated adapter compile integration 与 `tests/{numeric,math,binary,memory,collections,time,deterministic_random,atomic,synchronization,execution,ofstd,runtime}/**`。Foundation allocator 已由 Plan0037 闭合，本计划只消费。`crypto/filesystem/logger`、DSL/Schema/Compiler/Generator/C ABI signature、registry、final candidate 和 release 均不在范围；发现缺口立即撤销 `CONTRACT_GREEN` 并返回 Plan0037。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### frozenTypeProjectionReadback [冻结数据类型效果对照]

本表用于 Core/adapter 对照，不再授权修改类型契约：

| DSL/语义类型 | C ABI | C++ Core/SDK | TS/JS | OFSTD 动作 |
|---|---|---|---|---|
| `void` | status/no payload | `void`/status wrapper | `void` | 错误只走稳定 status |
| `bool` | `int32_t`，仅 `0/1` | `bool` | `boolean` | 非法值负例必须同轨 |
| 8/16/32-bit integers | fixed width | `std::int*_t/std::uint*_t` | `number` | 复用 range gate |
| `int64/uint64` | `int64_t/uint64_t` | fixed width | `bigint` | 复用 decimal-string/bigint lowering |
| `float32/float64` | `float/double` | `float/double` | `number` | NaN/Infinity/-0 按冻结规则 |
| `string` | UTF-8 pointer+length | input view→owned string | `string` | UTF8 仅 codec，不造 String service |
| raw `bytes` | byte pointer+length | span/view→owned vector | `Uint8Array` | retained/async copy-or-transfer |
| struct/optional/list/map/set | canonical UTF-8 JSON，仅为隐藏 C ABI/WASM carrier | generated typed/owned values | object/`T|null`/Array/Record/Set | 唯一共享 adapter 完成 bytes↔typed；named Core 不解析 wire，List/Map/Set 非 resource |
| `WorkCallback` | bridge token/context | callable adapter | callback | bridge，禁止 raw host pointer |
| `Callback`/resource | opaque handle+owner context | RAII | disposable owner | 复用唯一 linearized lifecycle，不跨 unit/WASM |

### ofstdOwnerAndResponsibilityMatrix [11 unit → public owner/class/职责]

| physical unit | 当前 service/数量 | v2 owner/class | Core 职责与动作 | 波次 |
|---|---|---|---|---|
| `foundation` | `Foundation` + 7 globals | `runtime.allocator`、`foundation.status/abi/random` | allocator 已由 Plan0037实现；本计划只做 OFSTD消费/readback，不生成 Foundation God Service | prerequisite |
| `numeric` | `Numeric` / 7 | `numeric.Conversion/Text/Arithmetic/Comparison` + owner-qualified value types | 复用已通过算法，删除 context/service包装；修复测试基线漂移 | Wave 1 |
| `math` | `Math` / 1 | `math.Math` + `MathType/MathOperation` | pure operation；不得 alias Numeric type | Wave 1 |
| `binary` | `Binary` / 5 | `binary.Reader/Writer` + `BinaryType/ByteOrder` | pure read/write与length-prefixed codec；统一 bytes ownership | Wave 1 |
| `memory` | `Memory` / 29 | `memory.Bytes/Buffer/UTF8/Encoding` | 删除 Memory God Service；Bytes/UTF8/Encoding 为 value/codec；仅 Buffer 保留 resource | Wave 1→2 |
| `collections` | `Collections` / 43输入→19保留/24删除 | host-owned typed `Value/List/Map/Set`、resource `Deque` | typed struct/wrapper映射到C++ vector/TS Array等宿主结构；canonical JSON只在ABI/WASM carrier；`Deque`唯一公开resource | Wave 1→2 |
| `time` | `Time` / 11 | `time.Duration/Instant/Clock` | Duration/Instant typed values；Clock provider-facing且不新增 handle | Wave 1 |
| `deterministic_random` | `DeterministicRandom` / 5 | `deterministic_random.Engine` | Engine resource；algorithm/security 为 value/metadata | Wave 2 |
| `atomic` | `Atomic` / 7 | `atomic.AtomicValue` | 复用单一 resource registry；`linearized`来自 DSL，无 module-name bypass | Wave 2 |
| `synchronization` | `Synchronization` / 37 | `synchronization.Mutex/ReadWriteLock/Condition/Semaphore/Event/Once/BoundedQueue` | 7 owner共用物理 unit；Condition→Mutex dependency与queue result闭合；禁止 `sync` alias | Wave 2 |
| `execution` | `Execution` / 36 | `execution.Callback/CancellationToken/Executor/Task/Future/Channel/Thread` | `WorkCallback` bridge与`Callback` resource分离；依赖、reentrancy、destroy顺序闭合 | Wave 2 |

### concreteTypeActionSummary [52 个当前具体类型与 3 个目标新增类型摘要]

| unit | 当前具体类型 → v2 动作 |
|---|---|
| `numeric` | `Type/Operation/Notation`→`NumericType/NumericOperation/NumericNotation` value |
| `math` | `Type/Operation`→`MathType/MathOperation` value，不与 Numeric alias |
| `binary` | `Type/ByteOrder`→`BinaryType/ByteOrder` value |
| `memory` | `Encoding/Utf8`→value/codec；`Buffer`→resource |
| `collections` | `ValueKind/DequeEnd/SortOrder`→value；`Value/List/Map/Set`→host-owned logical value；`Deque`→resource |
| `time` | 当前 `ClockKind/TimeUnit/TimeRounding`→owned value；新增 `Duration/Instant/ClockInfo` 各建 `action=add` row，目标共 6 个 value；Clock 仅 API owner |
| `deterministic_random` | `DeterministicRandomAlgorithm/EngineSecurity`→value/metadata；`Engine`→resource |
| `atomic` | `Type/MemoryOrder/FetchOperation`→owner-qualified value；`Value`→`AtomicValue` resource |
| `synchronization` | 7 synchronization objects→resource；`QueueTakeResult/QueueValueKind`→value |
| `execution` | `Callback/CancellationToken/Executor/Task/Future/Channel/Thread`→resource；results/states→value；`WorkCallback`→bridge |

“owner/class 拆分”不是 physical unit 拆分；11 unit 仍各自一 `.ofsl.ts`、一 IDL、一 WASM。任何跨 unit resource handle 需求都触发停止/RFC，不能靠 SDK façade 或 C ABI 调用串联。

### responsibilityBoundary [本计划与相邻计划职责]

| 能力 | 唯一 owner |
|---|---|
| v2 Schema/type/metadata/Generator/C ABI/allocator/all-DSL freeze | Plan0037，`CONTRACT_GREEN` |
| OFSTD 11 unit Core + OFSTD focused 双轨 | 本计划，`OFSTD_GREEN` |
| crypto/filesystem/logger Core与模块 focused | Plan0003，`MODULES_GREEN` |
| breaking cutover/full CI/all profiles/package/release | Plan0038，`FINAL_GREEN` |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### batchAReceiptAndCharacterization [Batch A：receipt 复核与单批 RED]

- [x] 通过既有protected restart按r1→r2重签Plan0037 `CONTRACT_GREEN`，并由当前`OFSTD_GREEN/r3` predecessor完整绑定；351/351、19/24、anchor235=OFSTD158+独立模块77、active14候选318及all17兼容357保持同源，未产生contract r3。
- [x] 只消费Plan0037单一`case-allocation.json`中的15个case：既有8个OFSTD case不变，新增3个OFSTD semantic case把251个current OFSTD rows互斥完备分为Wave1=69、Wave2=140、aggregate=42；另有4个独立模块case，4个add rows不进入semantic stage。统一Wave1门禁另执行既有`Random.get` KAT，因此门禁计数为70；补齐缺失vector时仍使用原case ID，不另建重复case table/fixture/receipt计数，finalPolicy由Plan0038执行。
- [x] 修复 `check-numeric-contract` 仅测试自身对 frozen `publicTypes`/Plan0025文本格式的漂移，确认 RED 原因来自未实现 v2，而不是错误测试；不得重写已经 2526/0 的 Numeric 算法。
- [x] Wave 1/2 fixture discovery/RED由单一case graph完成，未按class/unit拆分重复全流程。

### batchBWave1PureAndValue [Batch B：Wave 1 批量实现纯值/无状态能力]

- [x] 按同一 case table 批量接线 `numeric/math/binary/time`，复用现有 Core语义并移除 public service context；不修改冻结 signature。
- [x] 批量实现 `memory` 的 Bytes/UTF8/Encoding value/codec 与 `collections` 的 typed value/list algorithms；Collections公开面固定为 `Value(kind,scalarPayload,bytesPayload)`、`List(values)`、`Map(keys,values)`、`Set(values)`，generated/shared adapter把隐藏的canonical JSON ABI bytes转为typed/owned values，named Core不得包含JSON parser/serializer。
- [x] 删除 List/Map/Set 作为 public resource 的 Core adapter/lifecycle入口；host-owned collection semantics只实现一次。保留 Deque/Buffer 到 Wave 2。
- [x] Wave 1 全部实现完成后，只运行一次 developmentOwnerStage=`ofstd-wave1` 的 pure/value Core+C ABI+TS/WASM shared focused subset；失败按 case owner修复后再运行该 wave subset，不扩大到 full/profile/release。
- [x] 出口：`OFSTD_WAVE1_GREEN`，所有 Wave 1 rows 和 Core anchors readback 闭合。

### batchCWave2Resources [Batch C：Wave 2 批量实现 resource/concurrency]

- [x] 批量接线 Buffer、Deque、deterministic Engine、AtomicValue、7 synchronization owners 和 execution 7 resource owners；全部复用唯一 registry/envelope/lease/active operation/waiter/destroy wait。
- [x] 按冻结 dependency graph闭合 Condition→Mutex、Callback/Token/Task/Future/Executor、context destroy、dependent count、stale/wrong-owner与逆序回收；禁止跨 unit/WASM handle。
- [x] `WorkCallback` 只走 bridge token；`Callback` 只走 resource registration。不得持锁执行 callback/I/O/跨模块调用，不得使用全局大锁。
- [x] Wave 2 全部实现完成后，只运行一次 developmentOwnerStage=`ofstd-wave2` 的 resource lifecycle/race/reentrancy/Native-WASM shared focused subset；unsupported WASM concurrency 必须 fail-closed。
- [x] 出口：`OFSTD_WAVE2_GREEN`，所有 resource rows、dependencies 和 race vectors readback闭合。

### batchDOfstdGreen [Batch D：一次 OFSTD 集成验收]

- [x] 复核 Wave 1/2 和 Foundation Runtime receipts 仍绑定同一 migration run；同一unified runner串行执行aggregate、Bindings与Native/WASM共享向量。
- [x] 未另行调用`build:profiles`；unified runner复用已生成候选与现有Native/WASM构建入口，未regeneration合同、full CI、pack/materialize/release。
- [x] 所有结构化结果/coverage/digests/anchors/ownership/resource dependencies闭合并签发`OFSTD_GREEN/r3`，receipt小于40K且绑定176-path source digest。
- [x] 不可变 receipt已交给 Plan0003；后续发现任何 contract/toolchain/C ABI问题必须撤销本 receipt并回到 Plan0037。

### verificationBoundary [验证边界]

本计划的行为验收由Wave case table定义的focused commands与一次unified `test:ofstd-green`完成。因新增receipt/runner与修复共享focused gate，同步运行`ci:tooling`与`ci:fast`；未运行`npm run ci`、独立profile、pack/materialize/offline/release，不把本地OFSTD GREEN扩大为final/release结论。

### gateScalabilityCorrection [统一门禁可扩展性修复]

- [x] 先以 focused RED 固定现状：Native 与 WASM 单模块包装器不得在 OFSTD module-set 内复用同一 build tree 后按 `OFSL_MODULE` 切换递归删除缓存；统一门禁必须输出各 build/test step 的结构化耗时。
- [x] 扩展既有 CMake/module build owner，使 OFSTD 11 units 在每个 lane 只配置一个 composition graph、共享 Runtime 与第三方构建，并一次构建该 graph 的全部模块 targets；保留既有单模块命令与输出路径，不新增第二套构建系统或任意路径参数。
- [x] Collections 与 Execution 复用同一 composition build 产物，只执行各自 runtime checks；禁止在 parity 后再次发起单模块 Native/WASM 构建。
- [x] CMake 依赖图、Generator `--check` 与 WASM artifact freshness 继续作为缓存正确性门禁；禁止仅凭产物存在、mtime 或未校验 cache marker 静默跳过构建。
- [x] 同一 checkout 的cold composition为178.802秒，unchanged warm composition为43.454秒；统一门禁热稳态399.630秒、连续高负载491.416秒，最终freshness-bound签发396.825秒，均低于9分钟且最终仅为17分钟基线的38.9%。性能预算已成为签发前自动断言：不高于540000ms，超限不得写入r3；本轮未产生contract r3，仅从最终r2重签OFSTD r3。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 顺序 | 里程碑 | 前置 | 完成标志 |
|---|---|---|---|
| A | receipt/readback + single RED corpus | `CONTRACT_GREEN` | 正确 RED、无契约漂移 |
| B | pure/value Wave 1 | A | `OFSTD_WAVE1_GREEN` |
| C | resource/concurrency Wave 2 | B | `OFSTD_WAVE2_GREEN` |
| D | OFSTD aggregate focused | B+C | `OFSTD_GREEN` |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解 | 停止条件 |
|---|---|---|
| 现有算法被重复重写 | characterization + Core anchor readback，优先 adapter/owner迁移 | 出现第二算法 Core或逐target实现 |
| frozen契约仍有缺口 | receipt复核；缺口只返回 Plan0037 | 本计划修改 DSL/Schema/Generator/C ABI signature |
| List/Map/Set资源残留 | machine negative allowlist + host-owned vectors | 任何 public create/destroy/CRUD resource export残留 |
| callback/resource混淆 | WorkCallback/Callback分表和dependency readback | raw host pointer或无destroy registration |
| resource死锁/全局锁 | 唯一 lease/lifecycle、无锁callback、race/reentrancy suite | 新registry/global lock/跨unit handle |
| 重复 profile/full测试 | Wave末尾一次 focused，final职责交 Plan0038 | 每class/unit运行build:profiles/full/pack/release |

### rollbackStrategy [回退策略]

回退单位是 Wave 1 或 Wave 2 的 OFSTD Core/adapter write set，不回滚 Plan0037冻结契约或用户/协作者改动。若需变更契约，当前 OFSTD receipt直接失效并回到 Plan0037重新生成新候选；禁止以 alias/fallback/手写 façade 临时修复。不得使用 `git reset --hard`、`git checkout --` 或删除历史/frozen资产。

### stopConditions [停止条件]

- `CONTRACT_GREEN` 缺失、digest/coverage失配或 active SSOT 未接受。
- 需要修改 DSL/Schema/Compiler/Generator/C ABI signature/permission/resource dependency。
- 发现跨 unit/WASM handle、第二 registry/codec/Core、module-name bypass、全局锁或持锁 callback。
- Wave 1 未 GREEN 即实现 Wave 2，或 `OFSTD_GREEN` 前启动独立模块 Core。
- 在本计划运行 full CI、全 profile、pack/materialize/release 或 breaking cutover。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/contract-green-input: OFSTD实现 MUST只消费未失效的CONTRACT_GREEN，发现契约缺口 MUST返回Plan0037; bind=feature/ofstd-characterization,feature/ofstd-green
- policy/ofstd-only-write-set: 本计划 MUST只修改OFSTD Core/adapter focused tests，禁止独立模块、contract toolchain和final交付写集; bind=feature/ofstd-wave1,feature/ofstd-wave2
- policy/reuse-core-once: 已有算法/资源语义 MUST复用唯一Core anchor，禁止按owner/target复制实现; bind=feature/ofstd-characterization,feature/ofstd-wave1,feature/ofstd-wave2
- policy/host-owned-collections: List/Map/Set MUST为host-owned logical values且无public resource CRUD，Deque MAY保留唯一resource; bind=feature/ofstd-wave1,feature/ofstd-wave2
- policy/wave-order: pure/value Wave1 MUST先GREEN，随后才可实现resource/concurrency Wave2; bind=feature/ofstd-wave1,feature/ofstd-wave2
- policy/resource-lifecycle-one: 所有OFSTD resource MUST复用唯一linearized registry/envelope/lease/lifecycle并闭合dependency/race/reentrancy; bind=feature/ofstd-wave2,feature/ofstd-green
- policy/focused-once-per-wave: 每个Wave MUST批量实现后只运行该Wave focused，full/profile/package/release最终流程不得进入本计划; bind=feature/ofstd-focused,feature/ofstd-green
- policy/case-allocation-consumer: OFSTD MUST只执行case-allocation分配给ofstd-wave1/ofstd-wave2/ofstd-aggregate的development caseId且每case一次，下游只readback；final仅按finalPolicy统一复验; bind=feature/ofstd-characterization,feature/ofstd-focused,feature/ofstd-green
- policy/ofstd-before-modules: 未取得OFSTD_GREEN前 MUST禁止crypto/filesystem/logger Core实施; bind=feature/ofstd-green
- policy/scalable-unified-gate: OFSTD unified gate MUST按lane使用唯一composition CMake graph并记录step duration，Collections/Execution不得重复构建；缓存复用仍须经Generator check、CMake依赖图与WASM freshness校验；同一checkout的统一门禁MUST不高于9分钟且不高于17分钟基线的55%; bind=feature/ofstd-gate-scalability,feature/ofstd-focused,feature/ofstd-green

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/ofstd-characterization: done: CONTRACT_GREEN/r2已恢复并由当前r3 predecessor绑定；case graph、Wave1/Wave2、Aggregate与Bindings统一门禁均已闭合; type=code; files=cpp/core,tests/ofstd,reports/migrations/v2; tests=tests/migration/v2/ofstdReceiptHandoff.test.mjs,tests/ofstd/v2/run-ofstd-green.mjs
- feature/ofstd-wave1: done: Wave1统一门禁70行通过，覆盖numeric/math/binary/time及memory/collections纯值与Random KAT; type=code; files=cpp/core/numeric,cpp/core/math,cpp/core/binary,cpp/core/time,cpp/core/memory,cpp/core/collections; tests=tests/ofstd/v2/run-ofstd-wave.mjs,tests/ofstd/v2/check-random-get-kat.mjs
- feature/ofstd-wave2: done: Wave2统一门禁140行与106个method anchor通过，resource/concurrency生命周期闭合; type=code; files=cpp/core/memory,cpp/core/collections,cpp/core/deterministic_random,cpp/core/atomic,cpp/core/synchronization,cpp/core/execution; tests=tests/ofstd/v2/run-ofstd-wave.mjs,tests/ofstd/v2/check-wave2-native.mjs
- feature/ofstd-focused: done: Wave1、Wave2、Aggregate与Bindings在同一runner串行通过；tooling与fast focused门禁同步通过; type=code; files=cpp/core,tests/ofstd,tests/runtime; tests=tests/ofstd/v2/run-ofstd-green.mjs,tests/ofstd/v2/ofstdGreenEvidence.test.mjs
- feature/ofstd-green: done: OFSTD_GREEN/r3已签发并绑定178-path source coverage、11 units、158 methods、112 shared vectors及Native/WASM各102且receipt运行集合0 skipped; type=code; files=cpp/core,reports/migrations/v2/candidate-manifest.json,reports/migrations/v2/ofstd-receipt.json,tests/ofstd; tests=tests/migration/v2/ofstdReceiptHandoff.test.mjs,tests/ofstd/v2/run-ofstd-green.mjs
- feature/ofstd-gate-scalability: done: unified runner按受保护输入digest缓存Wave1/Wave2/Aggregate/Bindings，成功stage立即持久化partial checkpoint，输入不匹配只重跑受影响stage并输出开始/结束心跳；Bindings启动前规范化工具链绝对路径; type=code; files=tests/ofstd/v2,reports/migrations/v2/ofstd-stage-cache.json; tests=tests/ofstd/v2/ofstd-stage-cache.test.mjs,tests/ofstd/v2/run-ofstd-green.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### gatePerformanceRecords [门禁性能记录]

- test/ofstd-stage-cache-current: pass: 最新r3统一门禁=22ms，Wave1/Wave2/Aggregate/Bindings四阶段均readback=0ms；四阶段input digest匹配后直接复用已验结果，未知或漂移输入仍fail-closed; tests=tests/ofstd/v2/ofstd-stage-cache.test.mjs,tests/ofstd/v2/run-ofstd-green.mjs,reports/migrations/v2/ofstd-stage-cache.json; covers=policy/scalable-unified-gate,policy/focused-once-per-wave; reviewed=integrator; datetime=2026-08-27T23:16:45+08:00
- test/ofstd-green-current: pass: protected restart严格为contract r1→r2并由OFSTD r3承接；manifest=d4ff60b9、receipt=86650c61、coverage=ea7b1c85、178-path source digest=9851f5e1，统一门禁exit0; tests=tests/ofstd/v2/run-ofstd-green.mjs,tests/migration/v2/ofstdReceiptHandoff.test.mjs,reports/migrations/v2/ofstd-receipt.json; covers=policy/ofstd-before-modules,policy/contract-green-input; reviewed=integrator; datetime=2026-08-27T23:16:45+08:00
- test/ofstd-stage-cache-final: pass: 首次Bindings变更后的增量统一门禁=100552ms，Wave1/Wave2/Aggregate均readback=0ms、Bindings=100524ms；cache四阶段input digest由独立审计实时重算全部匹配; tests=tests/ofstd/v2/ofstd-stage-cache.test.mjs,tests/ofstd/v2/run-ofstd-green.mjs,reports/migrations/v2/ofstd-stage-cache.json; covers=policy/scalable-unified-gate,policy/focused-once-per-wave; reviewed=independent-acceptance; datetime=2026-08-27T23:04:06+08:00
- test/ofstd-gate-scalability: pass: protected restart后的最终统一门禁=360667ms，Wave1=90723ms、Wave2=45079ms、Aggregate=42957ms、Bindings=181819ms；低于540000ms硬上限且为17分钟基线35.4%，Native/WASM各一composition graph，Wave并发上限3、Bindings上限2; tests=tests/runtime/ofstdCompositionBuildGraph.test.mjs,tests/ofstd/v2/ofstdGreenEvidence.test.mjs,tests/ofstd/v2/ofstd-gate-performance.mjs,tests/ofstd/v2/run-ofstd-green.mjs; covers=policy/scalable-unified-gate,policy/focused-once-per-wave; reviewed=integrator; datetime=2026-08-27T20:37:12+08:00
- test/ofstd-green: pass: 最新protected restart按r1→r2→r3闭合；manifest=b8ffbf6a、receipt=bddad83e、coverage=a02dab20并绑定176-path source digest=cca2de2e，统一门禁360667ms且exit0; tests=tests/ofstd/v2/run-ofstd-green.mjs,tests/ofstd/v2/ofstdGreenEvidence.test.mjs,tests/migration/v2/ofstdReceiptHandoff.test.mjs,reports/migrations/v2/ofstd-receipt.json; covers=policy/ofstd-before-modules,policy/contract-green-input; reviewed=integrator; datetime=2026-08-27T20:37:12+08:00

### historicalRecords [历史记录]

- test/contract-reentry: pass: Generator资源句柄与匿名复合结果bridge修复后，protected restart按r1到r2重签并由当前OFSTD r3 predecessor完整绑定；contract manifest=797d70c2、receipt=e33f0152，未产生contract r3; tests=tests/generator/scalarArtifactLowering.test.mjs,tests/generator/v2CppCanonicalTypedAdapter.test.mjs,tests/migration/v2/contractReceiptHandoff.test.mjs,tests/migration/v2/ofstdReceiptHandoff.test.mjs; covers=policy/contract-green-input,policy/ofstd-only-write-set; reviewed=integrator; datetime=2026-08-27T20:37:12+08:00
- test/ofstd-waves: pass: unified runner依次闭合Wave1 70行、Wave2 140行/106 anchors、Aggregate 42行/11 units/24 delete及Bindings 11 units/158 methods/112 vectors；Native/WASM各102且0 skipped; tests=tests/ofstd/v2/run-ofstd-green.mjs,tests/ofstd/v2/run-ofstd-wave.mjs,tests/ofstd/v2/run-ofstd-bindings.mjs,tests/ofstd/v2/check-random-get-kat.mjs,tests/ofstd/v2/check-wave2-native.mjs; covers=policy/reuse-core-once,policy/host-owned-collections,policy/wave-order,policy/resource-lifecycle-one,policy/focused-once-per-wave; reviewed=integrator; datetime=2026-08-27T18:18:18+08:00
- test/contract-input: pass: 历史CONTRACT_GREEN/r2输入曾通过；已因Generator/adapter受保护输入变化失效; tests=tests/migration/v2/contractReceiptHandoff.test.mjs,tests/migration/v2/batchA.test.mjs,tests/migration/v2/batchFCandidateMaterialization.test.mjs,tests/migration/v2/ofstdCaseAllocation.test.mjs; covers=policy/contract-green-input,policy/ofstd-only-write-set; reviewed=integrator; datetime=2026-08-26T19:20:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted/scalable-ofstd-green；CONTRACT_GREEN严格按r1→r2签发，最新OFSTD_GREEN按同run r3重签。stage cache、partial checkpoint、工具链fail-fast与逐stage心跳已闭合；Bindings输入变化时增量门禁为100.552秒，输入未变时完整readback为22毫秒。独立验收确认技术链GO；full CI与release仍不在本计划声明范围。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持最新CONTRACT_GREEN/r2与OFSTD_GREEN/r3不可变，并把MODULES_GREEN/r4串行交给Plan0038；不在本计划运行full CI、pack、publish或release。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

最终unified runner闭合Wave1=70、Wave2=140/anchors106、Aggregate=42/11 units/24 delete与Bindings=11 units/158 methods/112 vectors，Native/WASM各102且receipt运行集合0 skipped；当前r3 manifest=`d4ff60b9`、receipt=`86650c61`、coverage=`ea7b1c85`、178-path source digest=`9851f5e1`。Bindings变化后的增量门禁100552ms；最新未变输入完整readback为22ms，四阶段cache digest实时匹配。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.22 | 2026-08-27 | 以四阶段完整readback重签当前OFSTD_GREEN/r3，统一门禁由100.552秒执行态降为22毫秒未变输入校验态。
- 1.21 | 2026-08-27 | 增加digest stage cache、partial checkpoint、工具链fail-fast与stage心跳；最新OFSTD r3增量门禁100.552秒并通过独立技术验收。
- 1.20 | 2026-08-27 | 修复Generator资源句柄推断与匿名复合结果typed bridge，按protected restart重签r1→r2→r3；最终统一门禁360.667秒。
- 1.19 | 2026-08-27 | CI验收记录完成倒序修正后重签最终r1→r2→r3；统一门禁396.825秒，更新最终合同与OFSTD digest。
- 1.18 | 2026-08-27 | 受保护验收记录完成倒序修正后最终重签r1→r2→r3；统一门禁470.043秒，更新最终合同与OFSTD digest。
- 1.17 | 2026-08-27 | 最终统一门禁421.467秒签发r3，新增540000ms签发前硬预算与回归；更新176-path coverage及最终digest证据。
- 1.16 | 2026-08-27 | 完成可扩展门禁：每lane单一composition graph、Collections/Execution复用、有界并发与确定性耗时剥离；cold178.802秒、warm43.454秒、unified热稳态399.630秒/连续负载491.416秒/最终freshness-bound455.423秒，重签最终OFSTD r3并关闭Plan0036开发阶段。
- 1.15 | 2026-08-27 | 用户指出统一门禁不可持续；重开Plan0036性能修复，固定每lane一个composition CMake graph、无Collections/Execution重复构建、结构化耗时与cold/warm预算，修复后只重签OFSTD r3。
- 1.14 | 2026-08-27 | 按docAnchor配置把聚合阶段锚点迁入既有generatedCoreAnchor owner，全changed-set审计清零后再次受控重签r3并完成8/8 canonical readback。
- 1.13 | 2026-08-27 | 审计锚点与验收记录阻塞清零后按受控r3到r2入口重签最终r3，并以最新candidate、receipt、coverage与174-path source摘要替换旧证据。
- 1.12 | 2026-08-27 | Wave1/Wave2/Aggregate/Bindings统一门禁闭合并签发OFSTD_GREEN/r3；独立验收P0/P1为0，Plan0036关闭并放行Plan0003。
- 1.11 | 2026-08-26 | CONTRACT_GREEN/r2合同输入恢复，复用现有dirty Core/测试继续Wave1；OFSTD/full/release仍NO-GO，final precommit绑定待签发。
- 1.10 | 2026-08-26 | 保持typed collection公开方案，记录唯一C++ codec/core_cpp adapter与freshness修正；历史合同失效，Plan0036等待proof/restart重签且保留现有dirty。
- 1.9 | 2026-08-26 | 历史CONTRACT_GREEN/r2输入校验；后因Generator/adapter受保护输入变化失效。
- 1.8 | 2026-08-26 | 同步 Collections typed carrier/List返回值与正式Generator14 modules/317 templates；合同focused14/14、tooling18/18、fast16/16通过，current r1等待Plan0037重签。
- 1.7 | 2026-08-26 | 同步case11与OFSTD 69/140/42单一graph；旧r2 superseded，Plan0036等待Plan0037重签。
- 1.3–1.4 | 2026-08-23 | 拆出通用契约/final验收并固定OFSTD-first流程。
