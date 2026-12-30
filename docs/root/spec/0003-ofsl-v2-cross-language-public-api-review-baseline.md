---
id: ofsl-spec-v2-cross-language-public-api-review-baseline
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: active
module: root
version: "1.37"
datetime: "2026-08-26T20:31:29+08:00"
---

# title [OFSL v2 跨语言公共 API 评审基线与标杆]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 公共 API 分层与投影上级规格 |
| `overview` | 评审基线、目的、读者和证据边界 |
| `scope` | 能力筛选、命名、简单/高级接口与标杆范围 |
| `requirements` | 后续逐行评审必须满足的可判定要求 |
| `principles` | V1 基线、四语言参考、verb registry 与 façade/resource 模式 |
| `structuredRules` | 可审计的评审与命名规则 |
| `featureList` | 文档和后续机器化交付状态 |
| `acceptanceRecords` | 维护者接受记录与技术待审记录 |
| `currentStatus` | 当前治理状态与声明上限 |
| `versionHistory` | 文档版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL v2 公共 API 分层与投影规格](0001-ofsl-v2-public-api-layering-and-projection.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文是 OFSL v2 公共能力选择、自然命名和简单/高级接口分层的唯一评审基线。它把已接受的 Time/Random 决策固化为首批标杆，并提供后续 Atomic、Collections、Execution、Memory 等能力逐行复用的同一模板。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Batch 0 已冻结公共投影机制，但仅靠短 closed verb allowed-set 无法判断 V1 能力是否应保留、何时参考 C/C++/JavaScript/Java 增补能力，以及资源生命周期是否应直接暴露给普通调用者。维护者已进一步接受：V1 是改造基线；四门语言的标准库是能力参考池而非机械交集；命名应自然、短且跨语言易用；普通一次调用应优先提供闭合完整任务的集成接口。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、DSL/IDL/Generator、C ABI/Core、C++/TS SDK、迁移矩阵、测试和审计维护者。审查者应能据本文逐行判断能力的 retain/add/delete、公开 owner、subject/verb、简单 façade、资源生命周期和证据上限。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文只定义公共 API 评审标准、approved verb registry 与 Time/Random 标杆；不修改 DSL、Schema、Compiler、Generator、C ABI、Core、SDK 或机器 target rows，不授权 Batch B，不证明任何 v2 技术 GREEN。Runtime/PAL、类型 lowering、签名 carrier、错误、权限与资源 envelope 仍由既有 Architecture/SPEC 负责。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

| 覆盖 | 本文负责 | 本文不负责 |
|---|---|---|
| 能力选择 | V1 基线、四语言参考、retain/add/delete 判据 | 复制任一语言完整标准库 |
| 命名 | public owner、C subject/verb、SDK 自然命名 | 手填 Generator alias 或第二 symbol registry |
| 易用性 | 简单 one-shot façade 与高级 resource 分层 | SDK 私自编排 create/execute/destroy |
| 标杆 | Time 11 项、SecureRandom、Random one-shot、RandomSequence、Numeric/Math/Binary 13 项 | calendar/timezone/locale/timer/scheduler/distribution |
| 迁移 | 为 Spec0002 `authorityBasis` 提供精确规则锚点 | 直接充当机器 target/readback 或 runtime registry |

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] V1 已有公共能力 MUST 逐项改造；只有重复、危险、泄漏内部实现或已由宿主值类型自然承接时才允许删除或改变投影。
- [x] C/C++/JavaScript/Java 标准库 MUST 作为能力与命名证据池；选择是合理并集，不是机械交集或无边界全集。
- [x] 已接受 verb registry MUST fail-closed；逐行先冻结 subject，发生全局 symbol 冲突时扩大 subject，不为解决冲突新增 verb。
- [x] 一次调用能闭合完整任务时 MUST 提供简单 façade；连续状态、显式算法或资源控制才 MAY 同时提供高级 resource。
- [x] 简单 façade 与高级 resource MUST 进入同一 DSL→IR→IDL→Generator→C ABI→Core 链并复用同一语义 helper，不得产生第二 Core 或 SDK 手写真源。
- [ ] Spec0002 target decision、approved add row、DSL metadata、generated readback 与跨语言向量仍须在后续整批完成；本文接受不等于实现。

## principles [评审原则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### capabilitySelection [能力选择]

| 判定顺序 | MUST 处理 | 论证 |
|---|---|---|
| 1. V1 基线 | 先列出 live V1 declaration、可观察语义、错误、资源和向量 | 防止重做或无意删减成熟能力 |
| 2. 四语言参考 | 对照 C、C++、JavaScript、Java 是否提供同类基础能力和惯用名称 | 提升跨语言可发现性，不复制宿主特有机制 |
| 3. retain/delete | 默认 retain；仅有可定位理由才 delete/host-project | 改造优先，避免把 v2 误做成最小交集重写 |
| 4. add | 只有跨语言有价值、属于既有模块边界且能共用实现/向量时才 add | 允许合理增补，但不扩大成新子系统 |
| 5. 易用性 | 普通路径先设计完整任务入口，再判断是否需要高级资源 | 调用者不应为内部生命周期承担无必要复杂度 |
| 6. 证据 | 每行绑定 authority、共享向量、负例和 readback | 文档决策不能替代机器和运行证据 |

### referenceLanguageBoundary [四语言参考边界]

| 参考语言 | 主要借鉴 | 不机械复制 |
|---|---|---|
| C | 稳定函数 ABI、显式状态、out 参数和错误码 | 宏、平台扩展、全局隐式状态 |
| C++ | 值类型、RAII、算法/容器惯用名、`chrono`/`random` 分层 | STL 类型跨 C ABI、模板实现细节 |
| JavaScript | 低门槛静态入口、宿主值、Web Crypto 安全随机分层 | event loop、全局 `Math.random()` 非确定性语义 |
| Java | 不可变 Duration/Instant、SecureRandom 与可复现 generator 分离 | JVM provider/GC 生命周期和平台 discovery |

### approvedVerbRegistry [v2-b0.1 approved verb registry]

`ofsl/registry/v2-public-surface.json` 是唯一机器可读的版本化 closed verb 与 subject-only one-shot registry；本文只保留评审 authority，不复制词表。未知 verb MUST blocked，subject-only 必须逐行显式登记且以`[]`表示，C symbol 机械形成`ofsn_<publicSubject>[_<publicVerb>]`。逐行 subject 一经审核即冻结；冲突只扩大 subject，例如`random_sequence_algorithm/get`，禁止创建`get_algorithm`等新 verb。

### simpleAndAdvanced [简单 façade 与高级 resource]

| 条件 | 公共模式 | 生命周期 |
|---|---|---|
| 一次调用即可完成、无需保留状态 | 简单 façade，优先成为普通用户入口 | C ABI/Core 内部完整执行 create→operation→destroy；所有失败路径都清理 |
| 多次调用必须共享连续状态 | 高级 resource | C 显式 create/destroy；C++ RAII；TypeScript `dispose()` |
| 需要显式算法选择或资源控制 | 高级 resource | handle 绑定 owner unit/instance，复用唯一 envelope/lease/lifecycle |
| simple 与 advanced 同时存在 | 两者均为正式 DSL declaration | 共用同一 Core helper、错误和向量，不允许 SDK 手写组合 |

简单 façade MUST NOT 隐藏全局可变状态。确定性 one-shot 使用相同 seed 必须返回相同首值；如果调用者要连续序列，必须选择 `RandomSequence`，不能把重复 one-shot 误解为连续随机流。

### benchmarks [首批标杆]
> 要求：列出已接受的首批 API 标杆，作为后续逐行评审的示范，不得把文档表格当作生成输入。

#### timeBenchmark [Time：保留 V1 11 项]

| machine rowId | C ABI target | C++ target | TypeScript/JavaScript target | subject/verb |
|---|---|---|---|---|
| `time:method:Time.durationNormalize` | `ofsn_duration_normalize` | `Duration::normalize` | `Duration.normalize` | `duration/normalize` |
| `time:method:Time.durationAdd` | `ofsn_duration_add` | `Duration::add` | `Duration.add` | `duration/add` |
| `time:method:Time.durationSubtract` | `ofsn_duration_subtract` | `Duration::subtract` | `Duration.subtract` | `duration/subtract` |
| `time:method:Time.durationCompare` | `ofsn_duration_compare` | `Duration::compare` | `Duration.compare` | `duration/compare` |
| `time:method:Time.durationConvert` | `ofsn_duration_convert` | `Duration::convert` | `Duration.convert` | `duration/convert` |
| `time:method:Time.instantAddDuration` | `ofsn_instant_add` | `Instant::add` | `Instant.add` | `instant/add` |
| `time:method:Time.instantSubtractDuration` | `ofsn_instant_subtract` | `Instant::subtract` | `Instant.subtract` | `instant/subtract` |
| `time:method:Time.instantDifference` | `ofsn_instant_difference` | `Instant::difference` | `Instant.difference` | `instant/difference` |
| `time:method:Time.instantCompare` | `ofsn_instant_compare` | `Instant::compare` | `Instant.compare` | `instant/compare` |
| `time:method:Time.clockGetTime` | `ofsn_clock_now` | `Clock::now` | `Clock.now` | `clock/now` |
| `time:method:Time.clockGetInfo` | `ofsn_clock_info` | `Clock::info` | `Clock.info` | `clock/info` |

Time 保留现有 Duration canonical normalization、Instant wall/monotonic domain 和 Clock Provider 语义；表中短名不得被解释为删除 context/domain/overflow/error 要求。calendar、timezone、locale、timer 和 scheduler 不属于本标杆。

#### randomBenchmark [Random：安全随机、one-shot 与连续序列]

| 能力/rowId | C ABI target | C++ target | TypeScript/JavaScript target | subject/verb | 决策 |
|---|---|---|---|---|---|
| `foundation:global:ofsn_random_bytes` | `ofsn_random_fill` | `SecureRandom::fill(buffer)` | `SecureRandom.fill(buffer)` | `random/fill` | `move+rename`；复用唯一Runtime/PAL CSPRNG |
| 新增 `deterministic_random:method:Random.get` | `ofsn_random_get(seed, out_value)` | `Random::get(seed)` | `Random.get(seed)` | `random/get` | one-shot；固定`MT19937_64_V1`，内部create→get→destroy |
| `DeterministicRandom.engineCreate` | `ofsn_random_sequence_create` | `RandomSequence::create(seed, algorithm)` | `RandomSequence.create(seed, algorithm)` | `random_sequence/create` | 连续状态高级入口 |
| `DeterministicRandom.engineNextUint64` | `ofsn_random_sequence_get` | `RandomSequence::get()` | `sequence.get()` | `random_sequence/get` | 推进并返回下一个`uint64`/`bigint` |
| `DeterministicRandom.engineFillBytes` | `ofsn_random_sequence_fill` | `RandomSequence::fillBytes(length)` | `sequence.fillBytes(length)` | `random_sequence/fill` | 共用序列状态和little-endian packing |
| `DeterministicRandom.engineGetAlgorithm` | `ofsn_random_sequence_algorithm_get` | `RandomSequence::algorithm()` | `sequence.algorithm` | `random_sequence_algorithm/get` | 扩大subject，仍使用既有`get` verb |
| `DeterministicRandom.engineDestroy` | `ofsn_random_sequence_destroy` | RAII destructor | `sequence.dispose()` | `random_sequence/destroy` | C显式销毁；SDK使用宿主惯用生命周期 |

`ofsn_random_get` 的逻辑C签名为`ofsn_status_t ofsn_random_get(uint64_t seed, uint64_t* out_value)`：`out_value`非空，成功写入首值，失败返回既有status且不提交部分结果。它使用`MT19937_64_V1`创建临时序列，并在全部退出路径销毁；seed `5489`的KAT首值为`14514284786278117030`。该API与`RandomSequence`均为`NOT_CRYPTOGRAPHIC`，不得用于key、nonce、IV、salt、token或安全标识符。

`ofsn_random_fill` 是v2 portable target；当前`ofsn_random_bytes`在cutover前仍是唯一Runtime/PAL CSPRNG入口。后续只能通过同一target decision完成rename/move并保留一个熵源，禁止把两者长期公开为alias或并行ABI。

`ofsn_random_get` 是新增 declaration，不是 V1 已有方法；后续必须新增 `action=add` row，并与五个 V1 Engine 方法在同一 Batch0.1 更新 target decisions。`RandomSequence` 是 `Engine` 的唯一公开 owner，`Engine` 只保留为当前物理 resource identity；不得同时公开两个等价高级类。

#### numericMathBinaryBenchmark [Numeric、Math、Binary：13 个 V1 one-shot 方法]

| machine rowId | C ABI target | C++ target | TypeScript target | subject/verb | 决策 |
|---|---|---|---|---|---|
| `numeric:method:Numeric.convert` | `ofsn_numeric_convert` | `NumericConversion::convert` | `NumericConversion.convert` | `numeric/convert` | `move`；tag+`uint64` payload |
| `numeric:method:Numeric.parse` | `ofsn_numeric_parse` | `NumericText::parse` | `NumericText.parse` | `numeric/parse` | `move`；borrowed text |
| `numeric:method:Numeric.format` | `ofsn_numeric_format` | `NumericText::format` | `NumericText.format` | `numeric/format` | `move`；caller-owned string |
| `numeric:method:Numeric.unary` | `ofsn_numeric_unary_execute` | `NumericArithmetic::unary` | `NumericArithmetic.unary` | `numeric_unary/execute` | `move`；扩大 subject 避免算术冲突 |
| `numeric:method:Numeric.binary` | `ofsn_numeric_binary_execute` | `NumericArithmetic::binary` | `NumericArithmetic.binary` | `numeric_binary/execute` | `move`；扩大 subject 避免算术冲突 |
| `numeric:method:Numeric.compare` | `ofsn_numeric_compare` | `NumericComparison::compare` | `NumericComparison.compare` | `numeric/compare` | `move` |
| `numeric:method:Numeric.clamp` | `ofsn_numeric_clamp` | `NumericArithmetic::clamp` | `NumericArithmetic.clamp` | `numeric/clamp` | `move` |
| `math:method:Math.unary` | `ofsn_math_unary_execute` | `Math::unary` | `Math.unary` | `math_unary/execute` | `move`；不 alias Numeric |
| `binary:method:Binary.readNumeric` | `ofsn_binary_numeric_read` | `BinaryReader::readNumeric` | `BinaryReader.readNumeric` | `binary_numeric/read` | `move`；borrowed bytes 与标量 out |
| `binary:method:Binary.writeNumeric` | `ofsn_binary_numeric_write` | `BinaryWriter::writeNumeric` | `BinaryWriter.writeNumeric` | `binary_numeric/write` | `move`；caller-owned bytes |
| `binary:method:Binary.inspectLengthPrefixedBytes` | `ofsn_binary_length_prefixed_bytes_layout_get` | `BinaryReader::inspectLengthPrefixedBytes` | `BinaryReader.inspectLengthPrefixedBytes` | `binary_length_prefixed_bytes_layout/get` | `move`；SDK 保留 inspect，自然 C ABI 使用既有 `get` |
| `binary:method:Binary.readLengthPrefixedBytes` | `ofsn_binary_length_prefixed_bytes_read` | `BinaryReader::readLengthPrefixedBytes` | `BinaryReader.readLengthPrefixedBytes` | `binary_length_prefixed_bytes/read` | `move`；borrowed input、caller-owned bytes |
| `binary:method:Binary.writeLengthPrefixedBytes` | `ofsn_binary_length_prefixed_bytes_write` | `BinaryWriter::writeLengthPrefixedBytes` | `BinaryWriter.writeLengthPrefixedBytes` | `binary_length_prefixed_bytes/write` | `move`；borrowed input、caller-owned bytes |

这 13 行保留 V1 可观察语义和参数顺序，C 逻辑签名统一为`ofsn_status_t`、现有 in/out carrier 顺序；全部 `requires=[]`、无 permission variant、无 resource lifecycle/dependency、`threadSafe=true`、`semanticRetention=true`、`oldSurfaceAction=delete`，不得保留 alias。它们只完成 target decision；`readbackDigest`、DSL/IDL、生成物和实现仍为 `null`/blocked。

#### memoryBenchmark [Memory：29 个 V1 method]

`rowId`前缀固定为`memory:method:Memory.`，C前缀为`ofsn_memory_`；`owner.method`表示 C++ `Owner::method` 与 TS `Owner.method`，destroy例外为RAII/`dispose()`。

| current | C suffix | owner.method | subject/verb | 决策 |
|---|---|---|---|---|
| `bytesCopy` | `bytes_copy` | `Bytes.copy` | `memory_bytes/copy` | caller bytes |
| `bytesMove` | `bytes_move` | `Bytes.move` | `memory_bytes/move` | live one-shot |
| `bytesFill` | `bytes_fill` | `Bytes.fill` | `memory_bytes/fill` | caller bytes |
| `bytesCompare` | `bytes_compare` | `Bytes.compare` | `memory_bytes/compare` | order out |
| `bytesEqual` | `bytes_equality_compare` | `Bytes.equals` | `memory_bytes_equality/compare` | rename |
| `bytesFind` | `bytes_find` | `Bytes.find` | `memory_bytes/find` | found/offset |
| `bytesSecureZero` | `bytes_secure_clear` | `Bytes.secureZero` | `memory_bytes_secure/clear` | rename |
| `bufferCreate` | `buffer_create` | `Buffer.create` | `memory_buffer/create` | resource |
| `bufferCreateCopy` | `buffer_copy_create` | `Buffer.createCopy` | `memory_buffer_copy/create` | rename |
| `bufferDestroy` | `buffer_destroy` | `Buffer.dispose` | `memory_buffer/destroy` | resource |
| `bufferGetSize` | `buffer_size_get` | `Buffer.size` | `memory_buffer_size/get` | rename |
| `bufferGetCapacity` | `buffer_capacity_get` | `Buffer.capacity` | `memory_buffer_capacity/get` | rename |
| `bufferGetMaxSize` | `buffer_max_size_get` | `Buffer.maxSize` | `memory_buffer_max_size/get` | rename |
| `bufferClear` | `buffer_clear` | `Buffer.clear` | `memory_buffer/clear` | |
| `bufferReserve` | `buffer_reserve` | `Buffer.reserve` | `memory_buffer/reserve` | |
| `bufferResize` | `buffer_resize` | `Buffer.resize` | `memory_buffer/resize` | |
| `bufferAssign` | `buffer_set` | `Buffer.assign` | `memory_buffer/set` | rename |
| `bufferAppend` | `buffer_append` | `Buffer.append` | `memory_buffer/append` | |
| `bufferInsert` | `buffer_insert` | `Buffer.insert` | `memory_buffer/insert` | |
| `bufferErase` | `buffer_erase` | `Buffer.erase` | `memory_buffer/erase` | |
| `bufferRead` | `buffer_read` | `Buffer.read` | `memory_buffer/read` | caller bytes |
| `utf8Validate` | `utf8_validate` | `Utf8.validate` | `memory_utf8/validate` | strict |
| `utf8IsAscii` | `utf8_ascii_get` | `Utf8.isAscii` | `memory_utf8_ascii/get` | rename |
| `utf8GetCodePointCount` | `utf8_code_point_count_get` | `Utf8.codePointCount` | `memory_utf8_code_point_count/get` | rename |
| `utf8DecodeNext` | `utf8_decode` | `Utf8.decodeNext` | `memory_utf8/decode` | rename |
| `utf8EncodeCodePoint` | `utf8_encode` | `Utf8.encodeCodePoint` | `memory_utf8/encode` | rename |
| `utf8Compare` | `utf8_compare` | `Utf8.compare` | `memory_utf8/compare` | no locale |
| `encodingEncode` | `encoding_encode` | `EncodingCodec.encode` | `memory_encoding/encode` | value type |
| `encodingDecode` | `encoding_decode` | `EncodingCodec.decode` | `memory_encoding/decode` | strict |

29行签名/carrier只取live DSL、inventory、header/Core；Plan0026已过时。one-shot无resource/permission；Buffer唯一linearized owner（RAII/`dispose()`，两create独立）；`Memory` internal、`Encoding`唯一 owner=`memory.EncodingCodec`。全部retention、旧面delete、无alias，11 rename只来自closed verb。

### collectionsBenchmark [Collections 43 项：retain19/delete24，仅 Deque 为resource]

| owner | v2形态 | 保留 | 删除 |
|---|---|---|---|
| `Value` | host-owned typed value：`kind/scalarPayload/bytesPayload` | `create/clone/kind/scalar/copyBytes/toCanonicalJson/fromCanonicalJson` 7项 | `destroy` |
| `List` | host-owned `values` value的one-shot算法 | `sort/binarySearch/reverse/rotate/equals` 5项 | `create/destroy/size/clear/get/set/append/insert/remove` 9项resource CRUD |
| `Deque` | 唯一公开 portable linearized resource | `create/destroy/size/clear/push/peek/pop` 7项 | 无 |
| `Map` / `Set` | host-owned typed `Map{keys,values}` / `Set{values}` | 无public resource method | 两者各删7项CRUD，共14项 |

公开 `Value/List/Map/Set` 在各语言均为可构造 typed struct/wrapper，集合字段投影为C++ `vector`、TypeScript `Array`等宿主结构；UTF-8 canonical JSON仅隐藏在C ABI/WASM bytes carrier与两阶段输出中。唯一C++ `ofstd_canonical_json` descriptor codec和既有`core_cpp` Generator adapter负责bytes↔typed转换，raw `generatedCoreAnchor` seam不变；named Core只处理typed values。Map `keys`/`values` 等长由唯一 Core fail-fast，List `sort/reverse/rotate` 返回新的 `List`。这补齐原已接受方案，不新增第二codec/registry/adapter/Compiler/Generator/Runtime/SDK，也不改变351/351、19/24或anchor158。

#### atomicSynchronizationBenchmark [Atomic/Synchronization：44 个 V1 method 与 8 个 resource type]

`current:C suffix:owner.method:subject/verb`；C补`ofsn_`，destroy=RAII/`dispose()`。`valueCreate:atomic_value_create:AtomicValue.create:atomic_value/create`; `valueDestroy:atomic_value_destroy:AtomicValue.dispose:atomic_value/destroy`; `valueLoad:atomic_value_get:AtomicValue.get:atomic_value/get`; `valueStore:atomic_value_set:AtomicValue.set:atomic_value/set`; `valueExchange:atomic_value_exchange_execute:AtomicValue.exchange:atomic_value_exchange/execute`; `valueCompareExchange:atomic_value_compare_exchange_execute:AtomicValue.compareExchange:atomic_value_compare_exchange/execute`; `valueFetchCalculate:atomic_value_fetch_operation_execute:AtomicValue.fetch:atomic_value_fetch_operation/execute`。

`mutexCreate:mutex_create:Mutex.create:mutex/create`; `mutexDestroy:mutex_destroy:Mutex.dispose:mutex/destroy`; `mutexLock:mutex_lock:Mutex.lock:mutex/lock`; `mutexTryLock:mutex_try_lock:Mutex.tryLock:mutex/try_lock`; `mutexUnlock:mutex_unlock:Mutex.unlock:mutex/unlock`; `readWriteLockCreate:read_write_lock_create:ReadWriteLock.create:read_write_lock/create`; `readWriteLockDestroy:read_write_lock_destroy:ReadWriteLock.dispose:read_write_lock/destroy`; `readWriteLockLock:read_write_lock_lock:ReadWriteLock.lock:read_write_lock/lock`; `readWriteLockTryLock:read_write_lock_try_lock:ReadWriteLock.tryLock:read_write_lock/try_lock`; `readWriteLockUnlock:read_write_lock_unlock:ReadWriteLock.unlock:read_write_lock/unlock`; `conditionCreate:condition_create:Condition.create:condition/create`; `conditionDestroy:condition_destroy:Condition.dispose:condition/destroy`; `conditionWait:condition_wait:Condition.wait:condition/wait`; `conditionNotify:condition_notify:Condition.notify:condition/notify`。

`semaphoreCreate:semaphore_create:Semaphore.create:semaphore/create`; `semaphoreDestroy:semaphore_destroy:Semaphore.dispose:semaphore/destroy`; `semaphoreAcquire:semaphore_acquire:Semaphore.acquire:semaphore/acquire`; `semaphoreTryAcquire:semaphore_try_acquire:Semaphore.tryAcquire:semaphore/try_acquire`; `semaphoreRelease:semaphore_post:Semaphore.release:semaphore/post`; `eventCreate:event_create:Event.create:event/create`; `eventDestroy:event_destroy:Event.dispose:event/destroy`; `eventWait:event_wait:Event.wait:event/wait`; `eventSignal:event_signal:Event.signal:event/signal`; `eventReset:event_reset:Event.reset:event/reset`; `onceCreate:once_create:Once.create:once/create`; `onceDestroy:once_destroy:Once.dispose:once/destroy`; `onceBegin:once_execute:Once.begin:once/execute`; `onceComplete:once_notify:Once.complete:once/notify`; `onceFail:once_reset:Once.fail:once/reset`; `onceWait:once_wait:Once.wait:once/wait`。

`boundedQueueCreate:bounded_queue_create:BoundedQueue.create:bounded_queue/create`; `boundedQueueDestroy:bounded_queue_destroy:BoundedQueue.dispose:bounded_queue/destroy`; `boundedQueueClose:bounded_queue_close:BoundedQueue.close:bounded_queue/close`; `boundedQueueGetSize:bounded_queue_size_get:BoundedQueue.size:bounded_queue_size/get`; `boundedQueueGetCapacity:bounded_queue_capacity_get:BoundedQueue.capacity:bounded_queue_capacity/get`; `boundedQueuePut:bounded_queue_push:BoundedQueue.push:bounded_queue/push`; `boundedQueueTake:bounded_queue_pop:BoundedQueue.pop:bounded_queue/pop`。全部保留 live 签名/carrier、`move`、portable、retention、旧面delete、无 permission/alias/readback；八 type 唯一 linearized/threadSafe。创建独立；Condition依赖Mutex且wait同绑两 handle，其余依赖 owner create；`ATOMIC`/`SYNC`/`BLOCKING_WAIT`仅 capability，保留 Queue close≠shutdown、timeout/try、reset/retry、CAS order 与 deep-copy。

#### executionBenchmark [Execution：36 个 V1 method 与七个 resource type]

rowId=`execution:method:Execution.<current>`；C=`ofsn_<subject>_<verb>`，`owner.method`=C++/TS（C++ `openfsn::execution`、resource RAII/TS `dispose()`、WASM=`cSymbol`）。36行均保留live顺序/carrier、move/portable/threadSafe/retention/旧面delete、无permission/alias/readback且 rename；header=`ofsn_execution.h`。结果struct为canonical JSON copy-out，bytes借用后copy，全部handle同 execution instance。

| owner | current→owner.method→subject/verb |
|---|---|
| `Callback` | `callbackRegister→register→callback/create`; `callbackUnregister→dispose→callback/destroy` |
| `CancellationToken` | `cancellationTokenCreate→create→cancellation_token/create`; `cancellationTokenDestroy→dispose→cancellation_token/destroy`; `cancellationTokenRequest→requestCancellation→cancellation_token/cancel`; `cancellationTokenIsRequested→isRequested→cancellation_token_requested/get`; `cancellationTokenWait→wait→cancellation_token/wait` |
| `Executor` | `executorCreate→create→executor/create`; `executorDestroy→dispose→executor/destroy`; `executorRunOne→runOne→executor/execute`; `executorShutdown→close→executor/close` |
| `Task/Future` | `taskSubmit→Task.submit→task/submit`; `taskDestroy→Task.dispose→task/destroy`; `taskGetState→Task.state→task_state/get`; `taskRequestCancellation→Task.requestCancellation→task/cancel`; `taskGetFuture→Future.create→future/create`; `futureDestroy→Future.dispose→future/destroy`; `futureWait→Future.wait→future/wait`; `futureGetState→Future.state→future_state/get`; `futureTakeResult→Future.takeResult→future_result/read` |
| `Channel` | `channelCreate→create→channel/create`; `channelDestroy→dispose→channel/destroy`; `channelClose→close→channel/close`; `channelPut→put→channel/write`; `channelTake→take→channel/read` |
| `Thread` | `threadCreate→create→thread/create`; `threadDestroy→dispose→thread/destroy`; `threadJoin→join→thread/join`; `threadDetach→detach→thread/detach`; `threadGetState→state→thread_state/get`; `threadGetIdentifier→identifier→thread_identifier/get`; `getCurrentThreadIdentifier→currentIdentifier→current_thread_identifier/get`; `yieldThread→yield→thread/yield`; `sleep→sleep→thread/sleep`; `getHardwareConcurrency→hardwareConcurrency→thread_hardware_concurrency/get` |
| `ExecutionCapabilities` | `capabilityQuery→get→execution_capability/get` |

`Callback` create 独立；Token/Executor/Channel create 独立；Task.submit 依赖 Executor.create、Callback.register、CancellationToken.create；Future.create 依赖 Task.submit；Thread.create 依赖 Callback.register；其余资源操作依赖本 owner creator。七个现有 resource type（Callback、Token、Executor、Task、Future、Channel、Thread）必须同批纠正为唯一 portable linearized、`threadSafe=true` 的生命周期；WorkCallback 仍 bridge，WorkResult/ChannelTakeResult/两 state enum 仍为 value。保留 callback bridge、cooperative cancel、Executor shutdown≠destroy、Channel close、take/join-once、detach、timeout 和 capability 不支持即 fail-closed。

### reviewTemplate [后续公共 API 评审模板]
> 要求：复制下表形成某一批次的人工决策，不得把模板或填写结果接入 Compiler/Generator。

#### capabilityCard [能力卡]

每行记录live V1/模块边界（新依赖先RFC）、四语言证据、action、形态/lifecycle、owner/closed subject/verb/C-C++-TS投影、`requires`、共享负例及 authority/reviewer/row/readback；新增写 proposed add rowId，冲突只扩大subject。

#### reviewExit [单批出口]

- [ ] current/add 100% coverage，无 `unmapped/ambiguous/manual`；每行形态、owner、subject/verb 与安全边界可定位。
- [ ] C symbol 全仓唯一；冲突只扩大 subject；façade/resource 共用同一 Core/vector，SDK无手写组合。
- [ ] 用户批准后统一物化与测试，禁止逐函数循环。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/v1-capability-baseline: 每个 live V1 public capability MUST 先进入评审，只有重复、危险、内部泄漏或宿主值投影有精确证据时才可删除或改变形态; bind=feature/review-baseline,feature/batch01-time-random
- policy/four-language-reference-pool: C/C++/JavaScript/Java MUST作为能力和惯用命名参考池，MUST NOT机械求交集、复制全集或引入宿主专有子系统; bind=feature/review-baseline
- policy/versioned-closed-verbs: publicVerb MUST属于本文 v2-b0.1 registry；subject逐行冻结，symbol冲突只扩大subject，未知verb和alias/fallback MUST blocked; bind=feature/review-baseline,feature/target-decision-update
- policy/simple-task-before-resource: 一次调用可闭合完整任务时 MUST提供正式simple façade并在Core内闭合清理；只有连续状态、算法选择或资源控制才MAY暴露advanced resource; bind=feature/review-baseline,feature/batch01-time-random
- policy/single-semantics-for-facades: simple façade与advanced resource MUST由同一DSL/IDL/Core helper和共享向量产生；复合值MUST由唯一descriptor codec和既有Generator adapter在ABI bytes与host typed value间转换，SDK/Core不得手写第二实现; bind=feature/batch01-time-random,feature/target-decision-update
- policy/random-security-separation: Random.get和RandomSequence MUST固定为NOT_CRYPTOGRAPHIC；SecureRandom.fill MUST复用唯一Foundation Runtime/PAL CSPRNG，二者不得互相调用或共享安全语义; bind=feature/batch01-time-random,feature/target-decision-update
- policy/docs-before-machine-change: 仅authorityBasis；181 method gate仅B-D fixture；target rows非公共语义，Compiler/Generator/Runtime禁读；B-D仅独立fixture，F真实生成readback; bind=feature/target-decision-update

public owner grammar由Spec0001唯一规定：`lower_snake` package prefix加单一final public type；`SHA3_224`等缩写数字末段保留为既有C++/TS/package projection，禁止PascalCase中间段或多个公开末段。

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/review-baseline: done: V1基线、四语言合理并集、closed verb registry与simple/advanced模板已建立; type=doc; files=docs/root/spec/0003-ofsl-v2-cross-language-public-api-review-baseline.md; tests=docs/root/spec/0003-ofsl-v2-cross-language-public-api-review-baseline.md
- feature/batch01-time-random: done: Time 11项与Random安全/one-shot/sequence分层已接受为文档标杆; type=doc; files=docs/root/spec/0003-ofsl-v2-cross-language-public-api-review-baseline.md,docs/ofstd/spec/0001-ofstd-v2-dsl-interface-migration-ledger.md; tests=docs/root/spec/0003-ofsl-v2-cross-language-public-api-review-baseline.md
- feature/target-decision-update: partial: 181 reviewed与351/24/351/0/E freeze已获CONTRACT_GREEN/r2；Plan0036现继续Core与跨语言语义; type=code; files=tests/migration/v2,ofsl/dsl/modules,ofsl/idl,scripts/generator,reports/migrations/v2; tests=tests/generator/v2CppCanonicalTypedAdapter.test.mjs,tests/migration/v2/generatorInputFreshness.test.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/contract-green-r2: pass: focused114=111/0/3skip,tooling18/18,fast16/16,audit b0/w31/pre3；r1→r2合同projection恢复，precommit绑定待签发; tests=tests/migration/v2/contractReceiptHandoff.test.mjs,tests/migration/v2/generatorInputFreshness.test.mjs; covers=policy/docs-before-machine-change,policy/versioned-closed-verbs; reviewed=integrator; datetime=2026-08-26T20:31:29+08:00
- test/collections-typed-adapter: pass: focused114=111/0/3skip,tooling18/18,fast16/16；公开host typed façade、唯一codec/adapter/raw anchor与freshness通过; tests=tests/generator/v2CppCanonicalTypedAdapter.test.mjs,tests/generator/canonicalJsonProfilePropagation.test.mjs,tests/migration/v2/generatorInputFreshness.test.mjs; covers=policy/single-semantics-for-facades,policy/v1-capability-baseline; reviewed=integrator; datetime=2026-08-26T19:56:45+08:00
- test/time-random-machine-readback: pass: static4/4与Native51/0（含5489 KAT）；历史F readback351/14; tests=tests/ofstd/check-time-random-contract.mjs; covers=policy/docs-before-machine-change; reviewed=integrator; datetime=2026-08-25T14:15:30+08:00
- test/batch-e-live-dsl-freeze: pass: E GREEN; tests=tests/compiler/compileDsl.test.mjs; covers=policy/docs-before-machine-change,policy/versioned-closed-verbs,policy/simple-task-before-resource; reviewed=integrator; datetime=2026-08-25T05:28:05+08:00
- test/maintainer-api-benchmark-decision: pass: V1/四语言/Time/Random；非实现; covers=policy/v1-capability-baseline,policy/four-language-reference-pool; reviewed=maintainer; datetime=2026-08-24T09:21:16+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active/contract-green；351行public projection与Collections产品语义未变，`CONTRACT_GREEN/r2`已由focused114、tooling18/18、fast16/16、audit b0/w31/pre3闭合并恢复Plan0036 Wave1。最终precommit source绑定待签发；Core、OFSTD_GREEN、full CI与release均NO-GO。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持owner/subject/verb和351行readback、14 active modules/317 templates、generatedCoreAnchor158、case11同源；Collections公开Value/List/Map/Set继续为宿主typed wrapper，canonical JSON只作隐藏ABI/WASM carrier。Plan0036现按此合同继续唯一Core。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

contract reports保持351行readback、case11、19/24与anchor158；会随final precommit变化的digest不写回治理文档。all-modules mixed candidate继续写盘前fail-fast，恢复只走active14 evidence-only byte-check。`semanticCoreEvidence/sourceCommit/candidateId`仍为null；semantic dirty不计为完成，OFSTD/full/release均NO-GO。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.37 | 2026-08-26 | CONTRACT_GREEN/r2闭合public projection并恢复Plan0036 Wave1；final precommit绑定待签发，Core/OFSTD/full/release仍待。
- 1.36 | 2026-08-26 | 明确host typed/public与hidden JSON ABI边界，补记唯一C++ codec、core_cpp adapter/raw anchor及freshness/evidence-only恢复；临时门禁通过，proof/restart待。
- 1.35 | 2026-08-26 | 历史CONTRACT_GREEN/r2签发；后因Generator/adapter受保护输入变化失效。
- 1.34 | 2026-08-26 | 固定 Collections typed carriers、Map等长fail-fast与List返回值；同步case11、14 modules/317 templates、focused14/14，current r1仍待合同重签。
- 1.33 | 2026-08-26 | Collections纠正为19保留/24删除、仅Deque resource；同步anchor158与focused108/108。
- 1.32 | 2026-08-25 | P1 emit-context 拆分后同步 F projection/readback freshness；跨语言与 CONTRACT 仍待 Plan0036。
- 1.31 | 2026-08-25 | 同步F foundation focused、Time/Random证据与Plan0036边界。
- 1.30 | 2026-08-25 | F修复C阶段readback、Time binding、rollback与唯一provisional candidate后重物化；待统一复验。
- 1.29 | 2026-08-25 | F初次生成/readback/pending-core candidate物化；后续修复待验。
- 1.0-1.28 | 2026-08-23/25 | 接受B0 authority、B2词表/owner与E DSL→IR/IDL freeze；未替代任何技术验收。
- 1.5 | 2026-08-24 | 同步B0.3证据；仅本批GREEN。
- 1.4 | 2026-08-24 | 增Memory 29行authority；仅RED。
- 1.2 | 2026-08-24 | 冻结Numeric/Math/Binary 13行；仅RED。
- 1.3 | 2026-08-24 | 同步B0.2证据；仅本批GREEN。
- 1.1 | 2026-08-24 | Time/Random物化9/9；其余165/readback/实现blocked。
- 1.0 | 2026-08-24 | 建立跨语言API基线、verb registry与Time/Random标杆。
