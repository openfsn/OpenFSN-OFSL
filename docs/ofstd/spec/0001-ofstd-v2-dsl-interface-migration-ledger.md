---
id: ofstd-v2-dsl-interface-migration-ledger
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: active
module: ofstd
version: "3.19"
datetime: "2026-08-26T20:31:29+08:00"
---

# title [OFSTD v2 DSL 接口迁移对照台账]

本文记录 OFSTD 11 unit、52 类型、7 global、181 method 及 accepted v2 owner/class。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级规格 |
| `overview` | 目的与证据上限 |
| `scope` | 范围与 unit 边界 |
| `requirements` | 计数与机器台账门禁 |
| `principles` | 类型、全量接口与唯一顺序 |
| `structuredRules` | 审计规则 |
| `featureList` | 功能状态 |
| `acceptanceRecords` | 验收状态 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL v2 公共 API 分层与投影规格](../../root/spec/0001-ofsl-v2-public-api-layering-and-projection.md)

实施消费者为 [Plan0036](../plan/0036-ofstd-v2-0-0-breaking-public-surface-upgrade-plan.md)。

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

为维护者和 Plan0037 提供 live DSL 人工对照；Plan0036 仅消费 `CONTRACT_GREEN` 后结果，禁止逐类全流程。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

事实只来自 11 个 `ofsl/dsl/modules/**` 源；IR/IDL/registry 仅核对，治理 owner/exposure/name 不是 active API。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSTD DSL/Core/Runtime、Compiler/Generator、C ABI/SDK 与测试维护者；本台账不证明实现完成。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文不是机器 row/readback 台账，也不证明生成、测试或 release；字段和 receipt 以 [Spec0002](../../root/spec/0002-ofsl-v2-migration-manifest-and-candidate-protocol.md) 为准，符号由 RFC/accepted verb-ledger/active SSOT 冻结。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

| 范围 | 本文处理 | 本文不处理 |
|---|---|---|
| DSL | 11 个源中的 class/type/method/global | 不改 DSL/IR/IDL |
| owner | 按职责给出 class 分组 | 不冒充 accepted 名称 |
| unit | 保持 11 个 physical unit | 不隐式拆 unit 或跨 WASM handle |
| 类型 | 列全声明、成员/字段和 carrier | composite固定canonical JSON，不允许双carrier |
| 生命周期 | 标出 value/resource/bridge 与依赖 | 不实现 envelope/lease |
| 顺序 | 固定一次 freeze 与同批生成 | 不执行构建、测试、发布 |

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] 人工列全 7 globals、181 methods、52 types、11 containers。
- [x] Plan0037 已从live DSL生成181个OFSTD current method逐声明机器台账，全部decision-reviewed；E DSL/v2 IR/IDL与F readback已物化，Core/跨语言实现仍未开始。
- [x] `OFSL-maintainer` 已接受 canonical JSON、bytes-only Hash、owner/class、版本化closed verb、V1+四语言评审基线及Time/Random标杆；freeze等待完整机器矩阵。

### counts [计数]

| unit | default class | Foundation global | abstract method | 非容器具体类型声明 |
|---|---|---:|---:|---:|
| `foundation` | `Foundation` | 7 | 0 | 0 |
| `numeric` | `Numeric` | 0 | 7 | 3 |
| `math` | `Math` | 0 | 1 | 2 |
| `binary` | `Binary` | 0 | 5 | 2 |
| `memory` | `Memory` | 0 | 29 | 3 |
| `collections` | `Collections` | 0 | 43 | 8 |
| `time` | `Time` | 0 | 11 | 3 |
| `deterministic_random` | `DeterministicRandom` | 0 | 5 | 3 |
| `atomic` | `Atomic` | 0 | 7 | 4 |
| `synchronization` | `Synchronization` | 0 | 37 | 12 |
| `execution` | `Execution` | 0 | 36 | 12 |
| **合计** | **11 个 DSL 容器** | **7** | **181** | **52** |

52 个类型包括 enum、interface、struct、callback；11 个 default class 另计。因此 current declaration rows=`7+181+52=240`，另有 11 个 `kind=container` rows，总计 251。v2 新增的 `Duration/Instant/ClockInfo` 必须另建 3 个 `action=add` target rows，不得混入当前 52 基线。

### physicalUnits [物理 unit 结论]

11 个 physical unit 均保留；v2 只通过 `exposure/publicOwner/publicSubject/publicVerb` 拆 public owner/class。除非未来 RFC 证明独立 context/provider/resource registry/WASM 生命周期且无跨 unit handle，否则不得拆 `.ofsl.ts`/IDL/WASM。

## principles [迁移对照细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

动作见 `migrationRules`；本批已清除 active ledger 的未冻结 verb 标记，`CJ` 已接受为 canonical JSON carrier；机器 row/readback 仍由 Batch A 生成。

### foundationTypes [foundation]

无 enum/interface/type。特殊 declarations：

- errors：`OFSN_OK=0`、`OFSN_ERR_NULL_PTR=-1`、`OFSN_ERR_INVALID_ARG=-2`、`OFSN_ERR_BUFFER_TOO_SMALL=-3`、`OFSN_ERR_NOT_INITIALIZED=-4`、`OFSN_ERR_NOT_SUPPORTED=-5`、`OFSN_ERR_RESOURCE_EXHAUSTED=-6`、`OFSN_ERR_BUSY=-7`、`OFSN_ERR_TIMEOUT=-8`、`OFSN_ERR_PERMISSION_DENIED=-9`、`OFSN_ERR_INTERNAL=-999`。
- capabilities：`FOUNDATION=1`、`MEMORY=2`、`STATUS=3`、`RANDOM=4`、`TIME=5`、`DETERMINISTIC_RANDOM=6`、`ATOMIC=7`、`SYNCHRONIZATION=8`、`BLOCKING_WAIT=9`、`EXECUTION=10`、`HOST_CALLBACKS=11`、`PARALLEL_THREADS=12`。

目标：errors/capabilities 进入唯一 status/capability value metadata；旧 allocator symbols 见 global ledger，不创建 `Foundation` public God class。

### numericTypes [numeric]

| 当前声明 | 当前成员 | v2 动作 |
|---|---|---|
| `Type` enum | `INT8=1, UINT8=2, INT16=3, UINT16=4, INT32=5, UINT32=6, INT64=7, UINT64=8, FLOAT32=9, FLOAT64=10` | 保留为 `numeric.NumericType` value_type；禁止与其他 unit `Type` alias |
| `Operation` enum | `ADD=1, SUBTRACT=2, MULTIPLY=3, DIVIDE=4, MODULO=5, NEGATE=6, ABSOLUTE=7, MINIMUM=8, MAXIMUM=9` | 移动到 numeric arithmetic owner；public 名由 accepted closed ledger 机械映射 |
| `Notation` enum | `SHORTEST=1, FIXED=2, SCIENTIFIC=3` | 保留为 numeric text value_type；public owner metadata |

### mathTypes [math]

| 当前声明 | 当前成员 | v2 动作 |
|---|---|---|
| `Type` enum | `FLOAT32=1, FLOAT64=2` | 保留为 `math.MathType`；不得复用 Numeric `Type` |
| `Operation` enum | `FLOOR=1, CEILING=2, TRUNCATE=3, ROUND_TO_NEAREST_EVEN=4, SQUARE_ROOT=5` | 保留为 `math.MathOperation`；延期操作不在本台账新增 |

### binaryTypes [binary]

| 当前声明 | 当前成员 | v2 动作 |
|---|---|---|
| `Type` enum | 与 Numeric 的 10 个 raw scalar tag 同编号 | 保留为 `binary.BinaryType` wire value；禁止 alias Numeric `Type` |
| `ByteOrder` enum | `LITTLE_ENDIAN=1, BIG_ENDIAN=2` | 保留为 `binary.ByteOrder` value_type |

### memoryTypes [memory]

| 当前声明 | 当前内容 | v2 动作 |
|---|---|---|
| `Encoding` enum | `HEX_LOWERCASE=1, HEX_UPPERCASE=2, BASE64_STANDARD=3, BASE64_URL=4` | 移动到 `memory.Encoding` value owner |
| `Utf8` enum | `REJECT_NUL=1` | 保留为 `memory.Utf8Options` 值类型，public 名由 accepted closed ledger 机械映射 |
| `Buffer` interface | 空 opaque resource | 资源化保留为 `memory.Buffer`；`bufferCreate/bufferDestroy` 生命周期不删除 |

### collectionsTypes [collections]

| 当前声明 | 当前内容 | v2 动作 |
|---|---|---|
| `ValueKind` enum | 空；`@ofsl.registry value-kind` | 保留 registry 派生 value_type；禁止 DSL 复制 19 个成员 |
| `DequeEnd` enum | `FRONT=1, BACK=2` | 保留为 `collections.DequeEnd` |
| `SortOrder` enum | `ASCENDING=1, DESCENDING=2` | 保留为 `collections.SortOrder` |
| `Value` | host-owned typed value：`kind/scalarPayload/bytesPayload` | JSON仅隐藏ABI carrier |
| `List` | host-owned typed `values` | sort/reverse/rotate返回List；JSON仅隐藏ABI carrier |
| `Deque` | resource | linearized |
| `Map` | host-owned typed `keys`/`values` | 等长由唯一Core fail-fast；JSON仅隐藏ABI carrier |
| `Set` | host-owned typed `values` | JSON仅隐藏ABI carrier |

### timeTypes [time]

| 当前声明 | 当前成员 | v2 动作 |
|---|---|---|
| `ClockKind` enum | `WALL=1, MONOTONIC=2` | 保留为 `time.ClockKind` value_type |
| `TimeUnit` enum | `SECOND=1, MILLISECOND=2, MICROSECOND=3, NANOSECOND=4` | 保留为 `time.TimeUnit` |
| `TimeRounding` enum | `TOWARD_ZERO=1, FLOOR=2, CEILING=3, EXACT=4` | 保留为 `time.TimeRounding` |

目标新增声明（不计入当前 52）：

| target declaration | 字段 | 机器动作/投影 |
|---|---|---|
| `time.Duration` | `seconds:int64,nanoseconds:int32` | `action=add`；owned value；替代 duration 方法的展开 tuple |
| `time.Instant` | `kind:ClockKind,seconds:int64,nanoseconds:int32,domainHi:uint64,domainLo:uint64` | `action=add`；owned value；替代 instant 方法的展开 tuple |
| `time.ClockInfo` | `supported:bool,resolution:Duration,version:uint64` | `action=add`；owned value；`bool` 按 `int32_t` 0/1，整体按 canonical JSON carrier |

### randomTypes [deterministic_random]

| 当前声明 | 当前成员 | v2 动作 |
|---|---|---|
| `DeterministicRandomAlgorithm` enum | `MT19937_64_V1=1` | 保留为 RandomSequence algorithm value |
| `EngineSecurity` enum | `NOT_CRYPTOGRAPHIC=1` | 保留为 security metadata/value；用途必须在 DSL/IDL 明确 |
| `Engine` interface | 空 resource | physical identity保留，public owner迁移为`deterministic_random.RandomSequence`，independent lifecycle |

### atomicTypes [atomic]

| 当前声明 | 当前成员 | v2 动作 |
|---|---|---|
| `Type` enum | `BOOLEAN=1, INT32=2, UINT32=3, INT64=4, UINT64=5` | 保留为 `atomic.AtomicType`，不得 alias Numeric |
| `MemoryOrder` enum | `RELAXED=1, ACQUIRE=2, RELEASE=3, ACQUIRE_RELEASE=4, SEQUENTIALLY_CONSISTENT=5` | 保留 value_type；线程语义由 capability 冻结 |
| `FetchOperation` enum | `ADD=1, SUBTRACT=2, BITWISE_AND=3, BITWISE_OR=4, BITWISE_XOR=5` | 保留 value_type；`fetchCalculate` public verb 机械映射为 `execute` |
| `Value` interface | 空 resource | `atomic.AtomicValue` portable linearized resource；`threadSafe=true`、RAII/`dispose()` |

### synchronizationTypes [synchronization]

| 当前声明 | 当前内容 | v2 动作 |
|---|---|---|
| `LockMode` enum | `READ=1, WRITE=2` | 保留为 `synchronization.LockMode` |
| `NotifyMode` enum | `ONE=1, ALL=2` | 保留为 `synchronization.NotifyMode` |
| `EventResetMode` enum | `AUTOMATIC=1, MANUAL=2` | 保留为 `synchronization.EventResetMode` |
| `QueueValueKind` enum | 空；registry 派生 | 保留 registry value_type；禁止复制成员 |
| `QueueTakeResult` struct | `scalarPayload:uint64; bytesPayload:Uint8Array; present:boolean` | 移动为 owned result value；`bytesPayload` 与 DSL `bytes` 统一，当前 mismatch 需修正 |
| `Mutex` interface | 空 resource | `synchronization.Mutex` portable linearized；RAII/`dispose()` |
| `ReadWriteLock` interface | 空 resource | `synchronization.ReadWriteLock` portable linearized；RAII/`dispose()` |
| `Condition` interface | 空 resource | portable linearized；dependent `Mutex.create` |
| `Semaphore` interface | 空 resource | `synchronization.Semaphore` portable linearized |
| `Event` interface | 空 resource | `synchronization.Event` portable linearized |
| `Once` interface | 空 resource | `synchronization.Once` portable linearized |
| `BoundedQueue` interface | 空 resource | `synchronization.BoundedQueue` portable linearized |

### executionTypes [execution]

| 当前声明 | 当前内容 | v2 动作 |
|---|---|---|
| `TaskState` enum | `CREATED=1, QUEUED=2, RUNNING=3, COMPLETED=4, FAILED=5, CANCELLED=6` | 保留为 `execution.TaskState` |
| `ThreadState` enum | `NEW=1, RUNNING=2, COMPLETED=3, JOINED=4, DETACHED=5` | 保留为 `execution.ThreadState` |
| `WorkResult` struct | `kind:int32; scalarPayload:uint64; bytesPayload:Uint8Array` | 移动为 owned result value；bytes carrier mismatch 必须修正 |
| `ChannelTakeResult` struct | `kind:int32; scalarPayload:uint64; bytesPayload:Uint8Array; present:boolean` | 移动为 owned result value；bytes carrier mismatch 必须修正 |
| `WorkCallback` callback type | `(kind:int32, scalarPayload:uint64, bytesPayload:bytes)=>WorkResult` | 移动为 `bridge` callback type；不得变成 C++ Core 语义 |
| `Callback` interface | 空 resource | 资源化保留为portable registration handle；其输入`WorkCallback`才是bridge |
| `CancellationToken` interface | 空 resource | 资源化保留为 `execution.CancellationToken` |
| `Channel` interface | 空 resource | 资源化保留为 `execution.Channel` |
| `Executor` interface | 空 resource | 资源化保留为 `execution.Executor` |
| `Future` interface | 空 resource；create=`taskGetFuture` | 资源化保留；依赖 Task |
| `Task` interface | 空 resource；create=`taskSubmit` | 资源化保留；依赖 Executor/Callback/Token |
| `Thread` interface | 空 resource；create=`threadCreate` | 资源化保留；依赖 Callback |

### migrationRules [迁移规则]

### actionLegend [动作标记]

复合标记只供人工阅读，必须按下表落 Spec0002 字段；机器 `action` 禁止出现这些缩写：

| 标记 | 人工含义 | Spec0002 字段 |
|---|---|---|
| `M` | public owner 移动 | `action=move` |
| `R` | 语义保留 | 单独时 `action=retain`，组合时 `semanticRetention=true` |
| `N` | 需要重命名 | 单独时 `action=rename`；与`M`组合时`renameRequired=true` |
| `D` | 删除 v1 public 面 | 真删 declaration=`action=delete`；保留 physical container=`action=retain/exposure=internal/oldSurfaceAction=delete` |
| `Q` | 资源化保留 | 填 `resourceCapability/lifecycle` |
| `B` | bridge/runtime-only | 填 `exposure=bridge|native_runtime_abi` |
| `CJ` | canonical JSON | `encodingDecision=canonical_json` |

### exposureRules [exposure]

`value_type` 只生成类型/owned carrier，不生成 service lifecycle；`portable_api` 生成稳定 C/C++/TS API；`native_runtime_abi` 只供 Native/C++/WASM glue 使用，TS/JS 不公开；`bridge` 只生成受控 callback/host bridge；`internal` 不进入 package public export。每个 declaration 必须恰有一类 exposure。

### classRules [class]

| 当前 default class | v2 class 动作 |
|---|---|
| `Foundation` | `D` public empty class；按 status/abi/random/runtime metadata 投影 |
| `Numeric` | `D` God service；methods `M` 到 conversion/text/arithmetic/comparison owner |
| `Math` | `D` 当前 service class；methods `M` 到 Math owner，纯 API 无 lifecycle |
| `Binary` | `D` 当前 service class；methods `M` 到 reader/writer owner |
| `Memory` | `D` public God service；methods `M` 到 Bytes/Buffer/Utf8/Encoding |
| `Collections` | `D` public God service；methods `M/Q/R` 到host-owned Value/List、canonical JSON Map/Set logical value与唯一resource `Deque` |
| `Time` | `D` 当前 service class；methods `M` 到 Duration/Instant/Clock |
| `DeterministicRandom` | `D` facade；methods `M/Q` 到 Random/RandomSequence owner |
| `Atomic` | `D` facade；methods `M/Q` 到 AtomicValue owner |
| `Synchronization` | `D` facade；methods `M/Q` 到 7 个 resource owner |
| `Execution` | `D` facade；methods `M/Q/B` 到 callback、token、executor、task、future、channel、thread owner |

### migrationLedger [逐项接口迁移台账]

方法名来自当前 DSL；signature/ownership/nullable 由 Batch A 机器读取；每行不是机器 row。

### foundationGlobals [7 个 Foundation global]

| 当前 global | 目标 owner/exposure | 动作 |
|---|---|---|
| `ofsn_alloc` | `runtime.allocator/native_runtime_abi` | `D/N`；改由 `malloc`，不得 alias |
| `ofsn_free` | `runtime.allocator/native_runtime_abi` | `N`→`free`；NULL/owner 规则待 runtime spec |
| `ofsn_status_message` | `foundation.status/portable_api` | `M/R`；public `status/get`，不保留 unit 推断 |
| `ofsn_status_name` | `foundation.status/portable_api` | `M/R`；public `status_name/get` |
| `ofsn_random_bytes` | `foundation.SecureRandom/portable_api` | `M/N`；public `random/fill`，唯一Runtime/PAL CSPRNG |
| `ofsn_abi_get_version` | `foundation.abi/portable_api` | `M/R`；out carrier 由 accepted DSL/IDL 机械投影 |
| `ofsn_abi_get_capability_version` | `foundation.abi/portable_api` | `M/R`；out names 由 compiler 固定 |

### numericMethods [7 个 Numeric abstract method]

| 当前方法 | 目标 owner | subject/verb | 动作 |
|---|---|---|---|
| `convert` | `numeric.NumericConversion/portable_api` | `numeric/convert` | `M/R` |
| `parse` | `numeric.NumericText/portable_api` | `numeric/parse` | `M/R` |
| `format` | `numeric.NumericText/portable_api` | `numeric/format` | `M/R` |
| `unary` | `numeric.NumericArithmetic/portable_api` | `numeric_unary/execute` | `M/R` |
| `binary` | `numeric.NumericArithmetic/portable_api` | `numeric_binary/execute` | `M/R` |
| `compare` | `numeric.NumericComparison/portable_api` | `numeric/compare` | `M/R` |
| `clamp` | `numeric.NumericArithmetic/portable_api` | `numeric/clamp` | `M/R` |

### mathMethods [1 个 Math abstract method]

| 当前方法 | 目标 owner | subject/verb | 动作 |
|---|---|---|---|
| `unary` | `math.Math/portable_api` | `math_unary/execute` | `M/R`；不 alias Numeric |

### binaryMethods [5 个 Binary abstract method]

| 当前方法 | 目标 owner | subject/verb | 动作 |
|---|---|---|---|
| `readNumeric` | `binary.BinaryReader/portable_api` | `binary_numeric/read` | `M/R` |
| `writeNumeric` | `binary.BinaryWriter/portable_api` | `binary_numeric/write` | `M/R` |
| `inspectLengthPrefixedBytes` | `binary.BinaryReader/portable_api` | `binary_length_prefixed_bytes_layout/get` | `M/R`；SDK 保留 inspect |
| `readLengthPrefixedBytes` | `binary.BinaryReader/portable_api` | `binary_length_prefixed_bytes/read` | `M/R` |
| `writeLengthPrefixedBytes` | `binary.BinaryWriter/portable_api` | `binary_length_prefixed_bytes/write` | `M/R` |

### memoryMethods [29 个 Memory abstract method]

| 当前方法 | 目标 owner | 动作 |
|---|---|---|
| `bytesCopy` | `memory.bytes/portable_api` | `M/N` |
| `bytesMove` | `memory.bytes/portable_api` | `M/N` |
| `bytesFill` | `memory.bytes/portable_api` | `M/N` |
| `bytesCompare` | `memory.bytes/portable_api` | `M/N` |
| `bytesEqual` | `memory.bytes/portable_api` | `M/N` |
| `bytesFind` | `memory.bytes/portable_api` | `M/N` |
| `bytesSecureZero` | `memory.bytes/portable_api` | `M/N` |
| `bufferCreate` | `memory.Buffer/portable_api` | `M/Q/R` |
| `bufferCreateCopy` | `memory.Buffer/portable_api` | `M/Q/R` |
| `bufferDestroy` | `memory.Buffer/portable_api` | `M/Q/R` |
| `bufferGetSize` | `memory.Buffer/portable_api` | `M/Q/R` |
| `bufferGetCapacity` | `memory.Buffer/portable_api` | `M/Q/R` |
| `bufferGetMaxSize` | `memory.Buffer/portable_api` | `M/Q/R` |
| `bufferClear` | `memory.Buffer/portable_api` | `M/Q/N` |
| `bufferReserve` | `memory.Buffer/portable_api` | `M/Q/N` |
| `bufferResize` | `memory.Buffer/portable_api` | `M/Q/N` |
| `bufferAssign` | `memory.Buffer/portable_api` | `M/Q/N` |
| `bufferAppend` | `memory.Buffer/portable_api` | `M/Q/N` |
| `bufferInsert` | `memory.Buffer/portable_api` | `M/Q/N` |
| `bufferErase` | `memory.Buffer/portable_api` | `M/Q/N` |
| `bufferRead` | `memory.Buffer/portable_api` | `M/Q/R` |
| `utf8Validate` | `memory.utf8/portable_api` | `M/N` |
| `utf8IsAscii` | `memory.utf8/portable_api` | `M/N` |
| `utf8GetCodePointCount` | `memory.utf8/portable_api` | `M/N` |
| `utf8DecodeNext` | `memory.utf8/portable_api` | `M/N` |
| `utf8EncodeCodePoint` | `memory.utf8/portable_api` | `M/N` |
| `utf8Compare` | `memory.utf8/portable_api` | `M/N` |
| `encodingEncode` | `memory.encoding/portable_api` | `M/R` |
| `encodingDecode` | `memory.encoding/portable_api` | `M/R` |

### collectionsMethods [43 个 Collections 输入：19保留/24删除]

精确映射见[Spec0003 Collections benchmark](../../root/spec/0003-ofsl-v2-cross-language-public-api-review-baseline.md)，本文不复制。

Collections：`Deque`唯一resource保留7项；`Value/List/Map/Set`均为各语言可构造host-owned typed struct/wrapper，数组字段投影为C++ vector/TS Array等宿主结构。UTF-8 canonical JSON仅为隐藏C ABI/WASM carrier，由唯一C++ descriptor codec和既有core_cpp Generator adapter转换；raw anchor/two-phase seam保留，named Core只处理typed values。19/24与原产品语义不变。

### timeMethods [11 个 Time abstract method]

逐行C/C++/TS短名与六个Time verb的唯一authority是[Spec0003 timeBenchmark](../../root/spec/0003-ofsl-v2-cross-language-public-api-review-baseline.md#timebenchmark-time保留-v1-11-项)；本表只保留current→owner/action对照。

| 当前方法 | 目标 owner | 动作 |
|---|---|---|
| `durationNormalize` | `time.Duration/portable_api` | `M/R` |
| `durationCompare` | `time.Duration/portable_api` | `M/R` |
| `durationAdd` | `time.Duration/portable_api` | `M/R` |
| `durationSubtract` | `time.Duration/portable_api` | `M/R` |
| `durationConvert` | `time.Duration/portable_api` | `M/R` |
| `instantCompare` | `time.Instant/portable_api` | `M/R` |
| `instantAddDuration` | `time.Instant/portable_api` | `M/R` |
| `instantSubtractDuration` | `time.Instant/portable_api` | `M/R` |
| `instantDifference` | `time.Instant/portable_api` | `M/R` |
| `clockGetTime` | `time.Clock/portable_api` | `M/R` |
| `clockGetInfo` | `time.Clock/portable_api` | `M/R` |

### deterministicRandomMethods [5 个 DeterministicRandom abstract method]

Random精确命名与安全/one-shot/sequence分层以[Spec0003 randomBenchmark](../../root/spec/0003-ofsl-v2-cross-language-public-api-review-baseline.md#randombenchmark-random安全随机one-shot-与连续序列)为authority；新增`deterministic_random:method:Random.get`为独立`action=add` row。

| 当前方法 | 目标 owner | 动作 |
|---|---|---|
| `engineCreate` | `deterministic_random.RandomSequence/portable_api` | `M/Q/N` |
| `engineDestroy` | `deterministic_random.RandomSequence/portable_api` | `M/Q/N` |
| `engineFillBytes` | `deterministic_random.RandomSequence/portable_api` | `M/Q/N` |
| `engineNextUint64` | `deterministic_random.RandomSequence/portable_api` | `M/Q/N` |
| `engineGetAlgorithm` | `deterministic_random.RandomSequence/portable_api` | `M/Q/N` |

### atomicSynchronizationMethods [Atomic 7 + Synchronization 37]

完整逐行 C/C++/TS、subject/verb 与 rename authority 是 [Spec0003 Atomic/Synchronization benchmark](../../root/spec/0003-ofsl-v2-cross-language-public-api-review-baseline.md#atomicsynchronizationbenchmark-atomicsynchronization44-个-v1-method-与-8-个-resource-type)；本文只保留 owner/resource 规则。44行均`M/Q`，`action=move`、portable、retention、旧面delete、无permission/alias/readback；`threadSafe=true`，C++ RAII、TS `dispose()`。

| owner | current methods |
|---|---|
| `atomic.AtomicValue` | `valueCreate/valueDestroy/valueLoad/valueStore/valueExchange/valueCompareExchange/valueFetchCalculate` |
| `synchronization.Mutex` | `mutexCreate/mutexDestroy/mutexLock/mutexTryLock/mutexUnlock` |
| `synchronization.ReadWriteLock` | `readWriteLockCreate/readWriteLockDestroy/readWriteLockLock/readWriteLockTryLock/readWriteLockUnlock` |
| `synchronization.Condition` | `conditionCreate/conditionDestroy/conditionWait/conditionNotify`；create/wait同绑定Mutex |
| `synchronization.Semaphore` | `semaphoreCreate/semaphoreDestroy/semaphoreAcquire/semaphoreTryAcquire/semaphoreRelease` |
| `synchronization.Event` | `eventCreate/eventDestroy/eventWait/eventSignal/eventReset` |
| `synchronization.Once` | `onceCreate/onceDestroy/onceBegin/onceComplete/onceFail/onceWait` |
| `synchronization.BoundedQueue` | `boundedQueueCreate/boundedQueueDestroy/boundedQueueClose/boundedQueueGetSize/boundedQueueGetCapacity/boundedQueuePut/boundedQueueTake`；deep-copy result |

create独立（Condition例外）；其他操作依赖对应create。保留timeout/try、Queue close≠context shutdown、Event reset、Once retry及CAS failure order；`ATOMIC`/`SYNC`/`BLOCKING_WAIT`是capability，不是permission。

### executionMethods [36 个 Execution abstract method]

完整 subject/verb、carrier、resource graph 与 C/C++/TS/WASM projection 由 Spec0003 `executionBenchmark` 唯一给出；36行均`move`、portable、retention、旧面delete、无 permission/alias/readback，七个 physical resource type 同批纠正为 linearized/threadSafe。focused14/14只证明本批机器decision，readback前不得上提为完整Batch0.1或技术GREEN。

#### executionTaskFuture [Callback/Token/Executor/Task/Future]

| 当前方法 | 目标 owner/exposure | 动作 |
|---|---|---|
| `callbackRegister` | `execution.Callback/portable_api` | `M/Q/R`；输入`WorkCallback/bridge`，返回Callback resource handle |
| `callbackUnregister` | `execution.Callback/portable_api` | `M/Q/R`；销毁registration并等待active callback按冻结lifecycle收口 |
| `cancellationTokenCreate` | `execution.CancellationToken/portable_api` | `M/Q/R` |
| `cancellationTokenDestroy` | `execution.CancellationToken/portable_api` | `M/Q/R` |
| `cancellationTokenRequest` | `execution.CancellationToken/portable_api` | `M/Q/N` |
| `cancellationTokenIsRequested` | `execution.CancellationToken/portable_api` | `M/Q/N` |
| `cancellationTokenWait` | `execution.CancellationToken/portable_api` | `M/Q/N` |
| `executorCreate` | `execution.Executor/portable_api` | `M/Q/R` |
| `executorDestroy` | `execution.Executor/portable_api` | `M/Q/R` |
| `taskSubmit` | `execution.Task/portable_api` | `M/Q/N`；dependent Executor/Callback/Token |
| `executorRunOne` | `execution.Executor/portable_api` | `M/Q/N` |
| `executorShutdown` | `execution.Executor/portable_api` | `M/Q/N` |
| `taskDestroy` | `execution.Task/portable_api` | `M/Q/R` |
| `taskGetState` | `execution.Task/portable_api` | `M/Q/R` |
| `taskRequestCancellation` | `execution.Task/portable_api` | `M/Q/N` |
| `taskGetFuture` | `execution.Future/portable_api` | `M/Q/R`；dependent Task |
| `futureDestroy` | `execution.Future/portable_api` | `M/Q/R` |
| `futureWait` | `execution.Future/portable_api` | `M/Q/N` |
| `futureGetState` | `execution.Future/portable_api` | `M/Q/R` |
| `futureTakeResult` | `execution.Future/portable_api` | `M/Q/N`；result carrier |

#### executionChannelThread [Channel/Thread/Runtime]

| 当前方法 | 目标 owner/exposure | 动作 |
|---|---|---|
| `channelCreate` | `execution.Channel/portable_api` | `M/Q/R` |
| `channelDestroy` | `execution.Channel/portable_api` | `M/Q/R` |
| `channelClose` | `execution.Channel/portable_api` | `M/Q/R` |
| `channelPut` | `execution.Channel/portable_api` | `M/Q/N` |
| `channelTake` | `execution.Channel/portable_api` | `M/Q/N`；result carrier |
| `threadCreate` | `execution.Thread/portable_api` | `M/Q/N`；dependent Callback |
| `threadDestroy` | `execution.Thread/portable_api` | `M/Q/R` |
| `threadJoin` | `execution.Thread/portable_api` | `M/Q/N`；result carrier |
| `threadDetach` | `execution.Thread/portable_api` | `M/Q/N` |
| `threadGetState` | `execution.Thread/portable_api` | `M/Q/R` |
| `threadGetIdentifier` | `execution.Thread/portable_api` | `M/Q/R` |
| `getCurrentThreadIdentifier` | `execution.Thread/portable_api` | `M/R` |
| `yieldThread` | `execution.Thread/portable_api` | `M/N` |
| `sleep` | `execution.Thread/portable_api` | `M/N` |
| `getHardwareConcurrency` | `execution.Thread/portable_api` | `M/R` |
| `capabilityQuery` | `execution.ExecutionCapabilities/portable_api` | `M/R` |

### batchWorkflow [一次性实施批次]

1. **Plan0037/A–D 通用基础**：machine decision gate仅放行Batch B-D fixture阶段，闭合 Schema/Compiler/Generator/C ABI/allocator fixture；本台账仅作人工目标输入，B-D只消费独立fixture，readback在F。
2. **Plan0037/E 全部 active DSL freeze**：11 unit 与独立模块同窗修改，单次 Verify 产出独立 IDL 及 `sourceDigestMap`/`idlDigestMap`、aggregate digests；禁止 set-digest 别名。
3. **Plan0037/F C ABI first**：同一 `generationRunId` 先生成/readback C 面，再生成 C++/TS/WASM skeleton；typed adapter/freshness修正后须完成proof/protected restart才可重签`CONTRACT_GREEN`。
4. **Plan0036 OFSTD Wave 1**：批量实现pure/value能力，Wave末尾一次focused。
5. **Plan0036 OFSTD Wave 2**：批量实现resource/concurrency能力，Wave末尾一次focused，再签发`OFSTD_GREEN`。
6. **Plan0003 MODULES_GREEN**：只完成`crypto/filesystem/logger` Core/vectors/profile closure，不修改冻结contract。
7. **Plan0038 post-cutover final**：三层GREEN后一次breaking cutover，再由一个clean candidate统一运行全量生成、full CI、profiles、SDK/consumer/quality/package/release。

freeze 后任何 DSL/Schema/Compiler/Generator/C ABI 变化都撤销 GREEN 及下游 receipt；禁止逐类全流程或手改生成物。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/single-human-ledger: 本文 MUST 列全 7 globals、181 methods、52 types 和 11 containers；机器台账由 Batch A 生成；bind=feature/ofstd-v2-dsl-ledger
- policy/physical-units-stable: v2 MUST 先保留 11 个 physical contract units；owner/class 拆分 MUST 通过 DSL declaration metadata，禁止目录或 registry 推断；bind=feature/ofstd-v2-dsl-ledger,feature/ofstd-v2-one-shot-cutover
- policy/single-source-owner: exposure/owner/subject/verb/resource capability MUST 只写 DSL 并机械下传；bind=feature/ofstd-v2-one-shot-cutover
- policy/no-god-service: public `Memory`/`Collections`/其他 v1 facade MUST 在 target mapping 中被 owner projection 替代；不得创建第二 façade；bind=feature/ofstd-v2-owner-projection
- policy/canonical-json-owned-values: Value/List/Map/Set MUST是host-owned typed values，仅Deque MAY为public resource；canonical JSON MUST只作隐藏ABI/WASM carrier并由唯一descriptor codec/既有Generator adapter转换，raw anchor seam保持；bind=feature/ofstd-v2-owner-projection,feature/ofstd-v2-resource-graph
- policy/resource-graph-closed: resource 依赖 MUST 留在同一可验证 unit/owner graph，禁止跨 WASM handle；bind=feature/ofstd-v2-resource-graph
- policy/verb-ledger-before-symbols: 任一不在Spec0003版本化closed registry的动作MUST保持blocked；subject逐行冻结、冲突时只扩大subject，禁止新verb/alias；bind=feature/ofstd-v2-owner-projection
- policy/one-shot-generation-order: 全部DSL MUST一次freeze，同run MUST先闭合C ABI再生成SDK skeleton，之后依次OFSTD、modules与post-cutover final；contract变化使下游证据失效；bind=feature/ofstd-v2-one-shot-cutover
- policy/core-single-implementation: Generator MAY 生成 C++ SDK/adapter/interface，但语义 Core MUST 只有一份手写实现；bind=feature/ofstd-v2-one-shot-cutover
- policy/evidence-layering: 本文人工对照不得冒充机器 inventory、编译、测试、matrix、package 或 release readback；bind=feature/ofstd-v2-dsl-ledger

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/ofstd-v2-dsl-ledger: done: 181 methods与351/351、19/24、anchor158已获CONTRACT_GREEN/r2，Plan0036恢复Wave1; type=doc; files=docs/ofstd/spec/0001-ofstd-v2-dsl-interface-migration-ledger.md,reports/migrations/v2; tests=tests/generator/v2CppCanonicalTypedAdapter.test.mjs,tests/migration/v2/generatorInputFreshness.test.mjs
- feature/ofstd-v2-owner-projection: partial: 181个OFSTD owner已从真实C ABI-first链进入readback；Core/跨语言行为待Plan0036; type=doc; files=docs/ofstd/spec/0001-ofstd-v2-dsl-interface-migration-ledger.md,reports/migrations/v2; tests=tests/migration/v2/batchFCandidateMaterialization.test.mjs,tests/ofstd/check-time-random-contract.mjs
- feature/ofstd-v2-resource-graph: partial: resource owner/readback已物化，Collections仅Deque为公开resource；Core lifecycle与跨语言执行仍pending; type=doc; files=docs/ofstd/spec/0001-ofstd-v2-dsl-interface-migration-ledger.md,reports/migrations/v2; tests=tests/migration/v2/batchFCandidateMaterialization.test.mjs
- feature/ofstd-v2-one-shot-cutover: partial: E/F readback与CONTRACT_GREEN/r2已闭合；唯一codec/adapter/raw anchor保持，Plan0036 Core与OFSTD_GREEN待; type=code; files=ofsl/idl,scripts/generator,reports/migrations/v2; tests=tests/generator/v2CppCanonicalTypedAdapter.test.mjs,tests/generator/candidateEvidenceMode.test.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/contract-green-r2: pass: focused114=111/0/3skip,tooling18/18,fast16/16,audit b0/w31/pre3；r1→r2合同交接恢复，precommit绑定待签发; tests=tests/migration/v2/contractReceiptHandoff.test.mjs,tests/migration/v2/generatorInputFreshness.test.mjs; covers=policy/one-shot-generation-order,policy/evidence-layering; reviewed=integrator; datetime=2026-08-26T20:31:29+08:00
- test/typed-adapter-contract-gates: pass: focused114=111/0/3skip,tooling18/18,fast16/16；host typed/hidden JSON、唯一codec/adapter/raw anchor与freshness通过; tests=tests/generator/v2CppCanonicalTypedAdapter.test.mjs,tests/generator/candidateEvidenceMode.test.mjs,tests/migration/v2/generatorInputFreshness.test.mjs; covers=policy/canonical-json-owned-values,policy/one-shot-generation-order; reviewed=integrator; datetime=2026-08-26T19:56:45+08:00
- test/batch-e-ofstd-live-dsl-freeze: pass: E GREEN; tests=tests/migration/v2/batchELiveDslFreeze.test.mjs; covers=policy/single-source-owner,policy/resource-graph-closed,policy/verb-ledger-before-symbols; reviewed=integrator; datetime=2026-08-25T05:28:05+08:00
- test/b2-owner-grammar-repair: pass: B2 corpus; tests=tests/compiler/batchB2PublicMetadataVerify.test.mjs; covers=policy/single-source-owner,policy/verb-ledger-before-symbols,policy/evidence-layering; reviewed=OFSL-integrator; datetime=2026-08-24T19:56:10+08:00
- test/time-random-benchmark-review: pass: Time/Random authority; covers=policy/verb-ledger-before-symbols; reviewed=OFSL-maintainer; datetime=2026-08-24T09:21:16+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active/contract-green；351/351、19/24、anchor158、active14、case11保持，`CONTRACT_GREEN/r2`已由focused114、tooling18/18、fast16/16、audit b0/w31/pre3闭合；Plan0036恢复Wave1，final precommit绑定待签发，OFSTD/full仍NO-GO。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持351行readback、14 active modules/317 templates、anchor158、case11；Collections公开Value/List/Map/Set仍为宿主typed结构，JSON只作隐藏ABI/WASM carrier。Plan0036现按合同继续唯一Core与跨语言行为。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

contract reports已达r2合同层；本ledger不复制会随final precommit变化的digest。all-modules mixed candidate继续fail-fast，恢复仅走active14 evidence-only byte-check；`semanticCoreEvidence/candidateId/sourceCommit/cutoverDigest=null`，semantic dirty不算完成，OFSTD/full/release均NO-GO。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 3.19 | 2026-08-26 | CONTRACT_GREEN/r2闭合351行DSL/readback合同并恢复Plan0036 Wave1；final precommit绑定待签发，OFSTD/full/release仍待。
- 3.18 | 2026-08-26 | 明确host typed与hidden JSON边界，记录唯一codec/core_cpp adapter/raw anchor及freshness/evidence-only恢复；临时门禁通过，proof/restart待。
- 3.17 | 2026-08-26 | 历史CONTRACT_GREEN/r2签发；后因Generator/adapter输入变化失效。
- 3.16 | 2026-08-26 | 固定 Collections typed carriers、Map等长fail-fast与List返回值；同步case11、14 modules/317 templates、focused14/14，current r1待合同重签。
- 3.15 | 2026-08-26 | Collections纠正为19保留/24删除且仅Deque resource；同步anchor158与focused108/108。
- 3.14 | 2026-08-25 | P1 emit-context 拆分后刷新 F OFSTD readback/candidate状态；Plan0036 与 OFSTD_GREEN仍待。
- 3.13 | 2026-08-25 | 同步F foundation focused、Time/Random证据及Plan0036阻塞。
- 3.12 | 2026-08-25 | F修复C阶段readback、Time binding、rollback与唯一provisional candidate后重物化；待统一复验。
- 3.11 | 2026-08-25 | F初次C ABI-first/readback/candidate物化；后续修复待验。
- 2.1-3.10 | 2026-08-24/25 | B0.2-0.6、B2与E freeze的机器decision、owner corpus和治理回执；均未替代readback/Core/CONTRACT验收。
- 1.3-2.0 | 2026-08-24 | Time/Random、Numeric/Math/Binary、Memory与Collections authority/machine-decision历史；均未替代readback/Core/CONTRACT验收。
