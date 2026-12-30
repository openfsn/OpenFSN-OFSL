---
id: ofsl-spec-ofstd-binary
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: active
module: ofstd
version: "1.6"
datetime: "2026-08-15T00:25:00+08:00"
---

# title [OFSTD v0.2 Binary字段与线协议]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围与边界 |
| `requirements` | 需求定义 |
| `principles` | Binary契约细则 |
| `structuredRules` | 约束规则 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSTD v0.2.0 Numeric、Math 与 Binary 计划](../_tooling/plan/0025-ofstd-v0-2-0-numeric-math-binary-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

冻结 OFSTD v0.2.0 `binary` 普通 capability unit 的本地枚举、五个方法、数值 wire、length-prefixed framing、错误优先级、buffer 所有权与跨语言投影，使后续契约 RED、Core 和交付只能沿唯一 DSL→IR→IDL→Generator→C ABI→Core→SDK 主链推进。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

RFC-0014 已 accepted。Numeric、Math 与 Binary 的 contract/Core focused 批次均已闭环；Binary Core 有效 RED→GREEN 与独立终审 P0/P1/P2=0，当前只解锁三能力共享 registration/generated-delivery RED，不解锁正式交付。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

面向 OFSTD 维护者、Compiler / Generator 实现者、C API / Core 维护者、Native/WASM 与 TypeScript、C++、Node、PHP、Java、Python SDK 评审者。读者需据此判定字段、错误、所有权和验收矩阵是否跨层无损。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文只定义 `binary` 普通 unit 的字段级契约。它没有 resource、auth、permission 或模块错误，固定使用 service context 且 `thread_safe=false`；不新增 `ofstd_*` C ABI、全局错误码、模块依赖边、第二 Core、第二 registry 或第二内存机制。实际 C header、registry、六 SDK 生成、Native/WASM、matrix、sanitizer 与 conformance 均不因本文形成而完成。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

本文覆盖 Binary 本地 `Type` / `ByteOrder`、五个且仅五个 DSL 方法、数值 raw-bit wire、length-prefixed bytes、显式 out 原子提交、bytes 两阶段输出、调用期借用与 overlap 禁令、错误优先级、全链投影和验收矩阵。

Binary 不 import 或 alias Numeric 的同名 `Type`，不比较跨 unit enum 值；Numeric、Math、owning Buffer、Text/Encoding、资源生命周期、权限、模块业务错误、普通 OFSL 模块迁移和宿主特有 fast path 都不在范围内。

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] 已形成 Binary 字段级受管 SPEC，未修改代码、测试、registry、schema、Generator 或生成物。
- [x] 未参与起草者已完成 findings-first 独立复核；首轮 P1/P2 成组修正后复核 P0/P1/P2=0。
- [x] Binary 契约已完成有效 RED→GREEN：有效 RED 为 8 项中 5 pass/3 fail、exit 1且唯一缺口为 DSL/IR/IDL；Compiler 发射后 GREEN 8/8、exit 0，两次测试 oracle 无效失败明确排除。
- [x] Binary Core 公共行为已完成有效 RED→GREEN：有效 RED 前 7 阶段通过且只缺两份 Core，GREEN 16/16、normal 1061/0、hook 34/0、allocation 0，独立终审 P0/P1/P2=0；一次测试自身 C4189 无效失败明确排除。
- [x] Binary 已完成共享 registration/generated-delivery、实际 C header/glue、Native/WASM、多实例、六 SDK、matrix、sanitizer、package 与 v0.2.0 验收。

## principles [Binary契约细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### unitModel [unit、context 与并发]

`binary` 是普通 capability unit，未来公开 C prefix 只能为 `ofsn_binary_*`，service context 只能为 `ofsn_binary_t`。所有业务调用以 `ofsn_binary_t* ctx` 为第一参数；本 unit 不接收 `ofsn_context_t* auth`，不声明 resource、permission 或模块 errors。

`thread_safe` 缺省且固定为 `false`：同一 Binary 实例由调用方串行使用，不同 Native owner/实例或不同 WASM 实例可以并发。Core 不建立全局可变状态、第二 context 或私有 registry。

### localEnums [本地 enum 唯一 owner]

`Type` 只拥有 Binary 本地 wire tag 名称、编号及其到 canonical primitive token 的闭合映射，编号连续、从 1 开始且 only-add。primitive token 对应的 width、signedness、IEEE/finite 与 canonical payload invariant 只由 v0.1 唯一 primitive descriptor/type owner 定义并由 closure gate 派生；本文不得维护第二份 primitive 语义表。它与 Numeric `Type` 是不同契约类型，禁止 import、alias、转发或按数值比较两个 unit 的 enum。

| 值 | DSL tag | canonical primitive token | width与payload语义owner |
|---:|---|---|---|
| 1 | `INT8` | `int8` | v0.1 primitive descriptor |
| 2 | `UINT8` | `uint8` | v0.1 primitive descriptor |
| 3 | `INT16` | `int16` | v0.1 primitive descriptor |
| 4 | `UINT16` | `uint16` | v0.1 primitive descriptor |
| 5 | `INT32` | `int32` | v0.1 primitive descriptor |
| 6 | `UINT32` | `uint32` | v0.1 primitive descriptor |
| 7 | `INT64` | `int64` | v0.1 primitive descriptor |
| 8 | `UINT64` | `uint64` | v0.1 primitive descriptor |
| 9 | `FLOAT32` | `float32` | v0.1 primitive descriptor |
| 10 | `FLOAT64` | `float64` | v0.1 primitive descriptor |

`ByteOrder` 也是 Binary 本地 enum：`LITTLE_ENDIAN=1`、`BIG_ENDIAN=2`。任何方法都必须验证其闭集；1 字节类型虽然两种顺序结果相同，仍不得跳过 tag 校验。

### methodContract [五个方法与机械投影]

Binary DSL 必须声明下列五个且仅五个方法。公开 DSL / SDK 字段使用 camelCase；Generator 只做既有 snake_case C 投影。显式 out 必须尾部连续且 `returns:void`，bytes return 单独使用既有两阶段协议，禁止把 bytes return 与显式 out 混在同一方法。

| 方法 | 冻结 DSL 参数与返回 | 未来生成 C 业务参数 |
|---|---|---|
| `readNumeric` | `input:bytes, offset:uint64, type:Type, byteOrder:ByteOrder, @out payload:uint64, @out nextOffset:uint64 -> void` | `input,input_len,offset,type,byte_order,out_payload,out_next_offset` |
| `writeNumeric` | `type:Type, payload:uint64, byteOrder:ByteOrder -> bytes` | `type,payload,byte_order,out_buf,out_cap,out_len` |
| `inspectLengthPrefixedBytes` | `input:bytes, offset:uint64, lengthType:Type, byteOrder:ByteOrder, @out payloadOffset:uint64, @out payloadLength:uint64, @out nextOffset:uint64 -> void` | `input,input_len,offset,length_type,byte_order,out_payload_offset,out_payload_length,out_next_offset` |
| `readLengthPrefixedBytes` | `input:bytes, offset:uint64, lengthType:Type, byteOrder:ByteOrder -> bytes` | `input,input_len,offset,length_type,byte_order,out_buf,out_cap,out_len` |
| `writeLengthPrefixedBytes` | `input:bytes, lengthType:Type, byteOrder:ByteOrder -> bytes` | `input,input_len,length_type,byte_order,out_buf,out_cap,out_len` |

未来 SDK 对 `readNumeric` 只能生成 `ReadNumericResult { payload, nextOffset }`，对 `inspectLengthPrefixedBytes` 只能生成 `InspectLengthPrefixedBytesResult { payloadOffset, payloadLength, nextOffset }`；字段名与顺序严格等于 IDL 尾部 out 参数。禁止 tuple、匿名 map、JSON fallback、SDK 自算 offset 或新增按宽度展开的方法族。

### numericWire [数值 wire 与 canonical payload]

数值宽度只能是 1、2、4、8 字节。wire 编解码必须逐字节执行，不得把调用方 buffer cast 为宿主整数/浮点指针，不得依赖 host endian、未对齐访问、aliasing 或实现定义转换。

read 按 `ByteOrder` 组合 raw bits：signed 类型符号扩展为 canonical `uint64`，unsigned 类型高位清零，float 返回原始 IEEE bits。Float32 高 32 位固定为 0；Float32/Float64 的 NaN 和 Infinity 一律拒绝，`+0`、`-0`、subnormal 与最大 finite 均合法且逐 bit 保留。

write 必须对同一 canonical 规则做逆向验证，再按 `ByteOrder` 逐字节写出低 width bits。dirty integer 高位、Float32 脏高 32 位、NaN、Infinity 或 unknown type 均返回 `OFSN_ERR_INVALID_ARG`，不得截断、饱和、canonicalize 或静默换序。

`readNumeric` 成功时 `nextOffset = offset + width(type)`；该和只允许在先证明 `width <= inputLen - offset` 后形成。

### framing [length-prefixed framing]

`lengthType` 只允许 `UINT8`、`UINT16`、`UINT32`、`UINT64`，prefix 是按 `ByteOrder` 编码的 unsigned 长度。signed、float 或 unknown `lengthType` 返回 `OFSN_ERR_INVALID_ARG`。

inspect/read 必须先证明 `offset <= inputLen` 且 `prefixWidth <= inputLen - offset`，再令 `payloadOffset = offset + prefixWidth`。解码 `payloadLength` 后，必须先检查 `payloadLength <= UINT32_MAX - prefixWidth`，通过后才可形成 `frameLength = prefixWidth + payloadLength`；超限返回 `OFSN_ERR_RESOURCE_EXHAUSTED`。该 cap 只计算从 prefix 起的 frameLength，不含 leading offset、trailing bytes或whole input。随后检查 `payloadLength <= inputLen - payloadOffset`，不满足为 truncated `OFSN_ERR_INVALID_ARG`。成功时 checked `nextOffset = payloadOffset + payloadLength`，允许 `nextOffset > UINT32_MAX`，但必须不 wrap、`nextOffset <= inputLen`；尾随数据合法。

write 的 prefix 值等于 `inputLen`。必须先用减法式检查 `inputLen <= UINT32_MAX - prefixWidth`，超限返回 `OFSN_ERR_RESOURCE_EXHAUSTED`；在 policy 内但不能由所选 `lengthType` 表示时返回 `OFSN_ERR_INVALID_ARG`。成功 frame 恰为 prefix 后接原 bytes，不添加 padding、校验和或终止符。

所有 offset、length、capacity 与 frame 计算必须使用 subtraction-first checked bounds；禁止先做可能 wrap 的加法再比较。

### borrowingAndOverlap [借用、copy 与 overlap]

所有 `input:bytes` 仅在单次 C 调用期间 borrow。`input_len=0` 时 `input=NULL` 合法；`input_len>0` 且 `input=NULL` 返回 `OFSN_ERR_NULL_PTR`。Core 不分配跨边界 buffer、不持有 caller 指针、不缓存输入，也不把输入地址装入整数跨边界。

`readLengthPrefixedBytes` 与 `writeLengthPrefixedBytes` 的正常成功 copy 要求实际写区 `[out_buf,out_buf+required)` 与完整借用区 `[input,input+input_len)` 无任何 overlap/alias。Probe 和 `OFSN_ERR_BUFFER_TOO_SMALL` 路径不写 `out_buf`，因此只在容量足够、即将 copy 的路径检查 overlap；发现 overlap 返回 `OFSN_ERR_INVALID_ARG` 且 `out_len` sentinel 不变。`writeNumeric` 没有输入 buffer，不适用此规则。

上述半开区仅描述数学区间，不授权直接形成越对象指针或比较无关对象指针。任何解引用或 copy 前必须证明相关 `uint64` 长度可表示为 `size_t`，并以 `uintptr_t` 检查起始地址与实际区间长度的加法不溢出；之后才可比较整数半开区。不得直接对无关对象做关系比较。任一宿主地址区间不可表示时 fail-closed 为 `OFSN_ERR_RESOURCE_EXHAUSTED`，且不得解引用、写 sentinel 或进入 overlap/copy；更高优先级的 context/NULL/tag 错误仍先返回。

### twoPhase [bytes return 两阶段]

三个 bytes-return 方法复用唯一两阶段协议：

| 调用形态 | `out_buf` / `out_cap` | 状态 | `out_len` | `out_buf` |
|---|---|---|---|---|
| Probe | `NULL / 0` | `OFSN_OK` | 写 required | 不写 |
| 正常且容量足 | 非 `NULL / >= required` | `OFSN_OK` | 写 required | 一次性完整写入 |
| 正常但容量不足 | 非 `NULL / < required` | `OFSN_ERR_BUFFER_TOO_SMALL` | 只写 required | 不写 |
| 非法 NULL 组合 | `NULL / > 0` | `OFSN_ERR_NULL_PTR` | 不写 | 不写 |

`out_len` 永远必填。`readLengthPrefixedBytes` 读取 empty payload 时 required 为 0，Probe 必须返回 `OFSN_OK` 并写 0。SDK 先 Probe、再正常调用；若正常调用仍返回 `BUFFER_TOO_SMALL`，只能按新 required 扩容重试至多一次。Core 不分配临时输出、不以固定容量猜测替代该协议。

### errorPriority [错误优先级与失败原子性]

同一调用同时满足多个失败条件时，必须按下表自上而下返回第一项；不适用该方法的行跳过。除 Probe、`BUFFER_TOO_SMALL` 和最终成功外，所有显式 out 与 `out_len` sentinel 均逐位不变。

| 优先级 | 条件 | 状态 | 输出行为 |
|---:|---|---|---|
| 1 | `ctx == NULL` | `OFSN_ERR_NOT_INITIALIZED` | 不写任何输出 |
| 2 | 任一显式 out 或 bytes-return 的 `out_len == NULL` | `OFSN_ERR_NULL_PTR` | 整体 NULL 检查，不写可用槽位 |
| 3 | `input_len>0 && input==NULL`，或 `out_buf==NULL && out_cap>0` | `OFSN_ERR_NULL_PTR` | 不写 |
| 4 | unknown `Type` / `ByteOrder`、非法 `lengthType`、dirty/nonfinite numeric payload | `OFSN_ERR_INVALID_ARG` | 不写 |
| 5 | 输入/实际写区长度不能表示为 `size_t`，或 `uintptr_t` 区间加法溢出 | `OFSN_ERR_RESOURCE_EXHAUSTED` | 解引用前失败且不写 |
| 6 | numeric/prefix offset 越界、prefix truncated | `OFSN_ERR_INVALID_ARG` | 不写 |
| 7 | `payloadLength > UINT32_MAX-prefixWidth` 或待写 frame 超过 policy | `OFSN_ERR_RESOURCE_EXHAUSTED` | 不写 |
| 8 | payload truncated，或待写长度在 policy 内但不能由 `lengthType` 表示 | `OFSN_ERR_INVALID_ARG` | 不写 |
| 9 | 合法 Probe，或非 NULL 输出容量不足 | `OFSN_OK` / `OFSN_ERR_BUFFER_TOO_SMALL` | 只写 required `out_len`，不写 buffer |
| 10 | 容量足够的 length-bytes copy 与完整输入借用区 overlap | `OFSN_ERR_INVALID_ARG` | 不写 buffer，`out_len` 不写 |
| 11 | 正常成功 | `OFSN_OK` | 校验 postcondition 后一次性提交全部输出 |
| 12 | 未知异常、不可达状态或提交前 postcondition 失败 | `OFSN_ERR_INTERNAL` | 不写 |

### layerAssociation [完整关联与所有权]

| 层/终端 | 唯一 owner 与必须保持的关联 | 当前状态 |
|---|---|---|
| SPEC | 本文手写冻结字段、行为、错误和验收；不得承载实现算法 | 独立复核P0/P1/P2=0 |
| DSL | `binary.ofsl.ts` 手写本地 enum、五方法、普通 unit、无 auth/resource/errors、`thread_safe=false` | 契约GREEN与终审完成 |
| IR | 仅 Compiler 从 DSL 形成；保留本地 enum owner、camelCase 字段、尾部连续 out direction 与 bytes return | Compiler已发射；禁止直接编辑 |
| IDL | 仅 Compiler 发射；不得二次校验或手工修补 | Compiler已发射；禁止直接编辑 |
| Generator | 从 IDL 发射 C header/glue、六 SDK、WASM exports；只做命名与无损载体投影，不实现 endian/framing | current/next只建立generated-delivery RED |
| C ABI | 未来仅 `ofsn_binary_*` + `ofsn_binary_t`，context-first；显式 out 为 typed pointer，bytes 为 `out_buf/out_cap/out_len` | 实际 header/编译证据 blocked |
| Core | 只有 `cpp/core/binary` 可手填语义；逐字节 wire、checked bounds、错误优先级和原子提交只实现一次 | focused RED→GREEN与终审完成 |
| Native | 复用同一 Core 与 `ofsn_alloc/ofsn_free` C buffer 协议；32/64-bit host 行为一致 | v0.2.0 pass |
| WASM | 每 Binary unit 独立实例/线性内存；句柄、指针不跨实例，bytes/标量按值复制；多实例同向量一致 | v0.2.0 pass |
| TypeScript | `uint64` 用 `bigint`、bytes 用 `Uint8Array`；生成 named result，WASM 两阶段至多一次重试 | v0.2.0 pass |
| C++ SDK | `uint64_t`、`std::vector<std::uint8_t>` 与生成 result class；走 Native 且零语义 | v0.2.0 pass |
| Node | `bigint`、`Uint8Array`（可接收兼容 Buffer view）；默认/Sync 形态不得改变语义，走 Native | v0.2.0 pass |
| PHP | 生成精确 `UInt64` 值类型、binary-safe `string` bytes；FFI 长度/容量守卫且至多一次重试 | v0.2.0 pass |
| Java | `BigInteger` 表示 `uint64`、`byte[]` 表示 bytes；进入 JNI/C ABI 前范围校验，走 Native | v0.2.0 pass |
| Python | 受范围校验的 `int`、`bytes` 与生成 result 类型；走 Native | v0.2.0 pass |
| matrix | 两端序×十类型、framing、错误/sentinel、六 SDK、Native/WASM 多实例必须由同一向量裁决 | v0.2.0 pass |
| 所有权 | SPEC+DSL 是手写输入；IR/IDL 是 Compiler 发射；C header/glue/SDK/exports 是 Generator 发射；只有 Binary Core 手填语义 | 已冻结；禁止手写生成物 |
| 错误 | 只复用既有 Foundation status，无模块 errors、无新全局码；SDK 映射同一 `OFSLError` | 规格已冻结，运行证据 blocked |
| `thread_safe` | 固定 `false`；同实例串行，不同隔离实例可并发 | 规格已冻结，运行证据 blocked |
| sanitizer | Native 必须覆盖 ASAN/UBSAN/LSan；工具不可用只能记录环境 blocked，不得算 pass | v0.2.0 pass |

### negativeAndAcceptance [negative 与验收矩阵]

| 维度 | 最低未来覆盖 | 失败/通过判据 |
|---|---|---|
| numeric raw roundtrip | 两端序×十种 `Type`；逐 bit read→write 与 write→read | wire 与 canonical payload 完全一致 |
| float | `+0/-0`、最小/最大 subnormal、最大 finite；Float32 高位；NaN/±Inf | 合法值逐 bit 保留；dirty/nonfinite 为 `INVALID_ARG` |
| enum/descriptor closure | unknown type/order、signed/float lengthType；local tag→primitive token或descriptor width/finite mutation | 非法输入为`INVALID_ARG`；任一映射漂移使closure fail |
| integer payload | 每个窄 signed/unsigned 的 canonical 边界与 dirty 高位 | canonical 成功，dirty 为 `INVALID_ARG` |
| offset/bounds | 0、末端、`UINT64_MAX`、prefix/数值/payload truncation、所有潜在 addition overflow | subtraction-first，无 wrap/越界访问 |
| framing | 四种 lengthType×两端序；payload 0/1/max-in-policy/over-policy；合法 trailing data | offsets 精确；frame ceiling 超限为 `RESOURCE_EXHAUSTED` |
| triple out | inspect 的三个 out 任一 NULL、业务失败、成功 | NULL 整体检查；失败全不写；成功一次提交三值 |
| two-phase | Probe、容量刚好/不足、NULL+cap>0、empty read、B2S 后至多一次 retry | 状态与 `out_len` 逐项匹配表格；非成功不写 buffer |
| alias/address | exact alias、前/后部分 overlap、相邻不 overlap、Probe/B2S及`SIZE_MAX/UINTPTR_MAX`边界 | copy overlap为`INVALID_ARG`；不可表示区间解引用前`RESOURCE_EXHAUSTED`；ASAN/UBSAN clean |
| host/instance | 32-bit 与 64-bit host；Native/WASM；至少两个独立 WASM Binary 实例 | 同一宿主可表示的合法向量结果一致，跨实例句柄/指针不可用 |
| 六 SDK | TypeScript/C++/Node/PHP/Java/Python 的 scalar、bytes、named result、错误与 retry | 不重算 Core 语义，公开字段/顺序一致 |
| sanitizer | ASAN、UBSAN、LSan 下覆盖边界、overlap、truncation 与多次调用 | 可用工具必须 clean；不可用记 blocked |

`max-in-policy` 定义为 `min(max(lengthType), UINT32_MAX-prefixWidth)`。边界算术验收不得以成功分配超大连续内存作为通过前提，但必须证明 Probe、ceiling 与 representability 分支对完整 `uint64` 域无 wrap。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### contractPolicies [契约规则]

- policy/binary-unit-boundary: binary必须是无resource/auth/permission/module-errors的普通unit，service context为ofsn_binary_t且thread_safe=false，不新增ofstd ABI、全局错误、依赖边、第二Core/registry/内存机制; bind=feature/binary-field-spec,feature/binary-contract,feature/binary-core
- policy/binary-local-enums: Binary只拥有INT8至FLOAT64连续1至10的本地tag及tag到canonical primitive token映射，width/signedness/IEEE invariant只由v0.1 primitive descriptor派生；ByteOrder固定1/2，禁止import/alias Numeric Type或第二语义表; bind=feature/binary-field-spec,feature/binary-contract
- policy/binary-five-methods: DSL只能声明本文五方法，公开字段camelCase，显式out尾部连续且returns void，bytes return单独两阶段，禁止混合out、方法族与SDK复算; bind=feature/binary-contract,feature/binary-generated-delivery

### runtimePolicies [运行规则]

- policy/binary-numeric-wire: 数值wire只能为1/2/4/8字节逐字节双端序，signed符号扩展、unsigned高位清零、float raw finite且Float32高32位为0，read/write同验canonical payload; bind=feature/binary-core,feature/binary-conformance
- policy/binary-frame-bounds: lengthType仅UINT8/16/32/64，必须先证payloadLength不大于UINT32_MAX-prefixWidth再形成frameLength；cap不含offset/trailing/whole input，nextOffset checked且可大于UINT32_MAX; bind=feature/binary-core,feature/binary-conformance
- policy/binary-borrow-overlap: bytes只调用期borrow；copy前检查size_t/uintptr_t区间可表示且不形成越对象指针或比较无关指针，成功copy拒绝任何overlap，Probe/B2S不写buffer; bind=feature/binary-core,feature/binary-generated-delivery,feature/binary-conformance
- policy/binary-error-atomicity: 必须按本文优先级返回Foundation status，out_len和全部显式out先整体NULL检查，除Probe/B2S/success外sentinel不变，未知异常或提交前postcondition失败返回INTERNAL; bind=feature/binary-core,feature/binary-generated-delivery,feature/binary-conformance
- policy/binary-two-phase: bytes返回必须支持Probe OK、容量不足BUFFER_TOO_SMALL、NULL加正cap为NULL_PTR及empty required0，SDK扩容重试至多一次; bind=feature/binary-generated-delivery,feature/binary-conformance

### deliveryPolicies [生成与验收规则]

- policy/binary-source-generated-ownership: SPEC和DSL为手写输入，IR/IDL只由Compiler发射，C头/glue/SDK/exports只由Generator发射，只有cpp/core/binary手填语义，禁止手写生成物; bind=feature/binary-field-spec,feature/binary-contract,feature/binary-core,feature/binary-generated-delivery
- policy/binary-cross-layer-matrix: DSL至六SDK必须保持本地enum、五方法、named result、bytes、错误、所有权和thread_safe无损，Native/WASM多实例使用同一Core与同一向量; bind=feature/binary-contract,feature/binary-generated-delivery,feature/binary-conformance
- policy/binary-negative-sanitizer: negative矩阵必须覆盖双端序十类型、float边界、tag/payload/bounds/framing/two-phase/alias/三out/32与64host/WASM多实例/六SDK及ASAN/UBSAN/LSan，不可用sanitizer只能blocked; bind=feature/binary-core,feature/binary-generated-delivery,feature/binary-conformance
- policy/binary-review-gate: 字段SPEC独立复核P0/P1/P2清零前契约RED保持blocked，本文不证明实际C header、registry、Core、Native/WASM、六SDK、matrix、package或v0.2完成; bind=feature/binary-field-spec,feature/binary-contract,feature/binary-core,feature/binary-generated-delivery,feature/binary-conformance

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/binary-field-spec: done: 本地tag与primitive owner、五方法、wire/framing、错误优先级、两阶段、地址安全、全链关联与验收矩阵已形成，修后独立复核P0/P1/P2=0; type=doc; files=docs/architecture/SPEC-OFSTD-Binary.md,docs/_tooling/plan/0025-ofstd-v0-2-0-numeric-math-binary-plan.md; tests=docs/architecture/SPEC-OFSTD-Binary.md
- feature/binary-contract: done: 有效RED为5/3且唯一缺DSL/IR/IDL，Compiler发射后GREEN 8/8，独立终审P0/P1/P2=0；两次oracle无效失败不计RED; type=code; files=ofsl/dsl/modules/binary/binary.ofsl.ts,ofsl/ir/binary/binary.ir.json,ofsl/idl/binary/binary.json; tests=tests/ofstd/check-binary-contract.mjs
- feature/binary-core: done: 有效RED前7阶段通过且只缺两份Core，GREEN 16/16、normal 1061/0、hook 34/0、allocation 0且终审P0/P1/P2=0；C ABI与正式双轨未验证; type=code; files=cpp/core/binary/binary_core.h,cpp/core/binary/binary_core.cpp; tests=tests/ofstd/check-binary-core.mjs,tests/ofstd/native/binary_core_test.cpp,tests/ofstd/native/binary_core_oracle.h,tests/ofstd/native/binary_core_test_support.h
- feature/binary-generated-delivery: done: Binary经唯一registry与共享Generator发射参数化C ABI、glue和六target产物，未手写生成物; type=config; files=ofsl/registry/modules.json,ofsl/registry/errors.json,ofsl/registry/sdk-targets.json; tests=tests/executable-contracts/checkOfstdNumericArtifacts.mjs
- feature/binary-conformance: done: Binary双端序十类型、framing、错误/sentinel、Native/WASM多实例、六SDK、sanitizer及0.2.0 fresh package全部通过; type=code; files=tests/modules/ofstd/vectors/binary.json,tests/modules/ofstd/matrix.manifest.json; tests=tests/modules/ofstd/check-matrix.mjs,scripts/release/sanitizerOfstdCpp.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/binary-conformance: pass: 六target、双轨多实例、sanitizer与fresh package通过; tests=tests/modules/ofstd/check-matrix.mjs,tests/build/check-independent-install.mjs,scripts/release/sanitizerOfstdCpp.mjs; covers=policy/binary-cross-layer-matrix,policy/binary-negative-sanitizer,policy/binary-review-gate; reviewed=Codex-main; datetime=2026-08-15T00:25:00+08:00
- test/binary-generated-delivery-static: pass: 静态RED→GREEN与终审0; covers=policy/binary-five-methods,policy/binary-source-generated-ownership,policy/binary-cross-layer-matrix,policy/binary-review-gate; reviewed=Codex-main+generated-delivery-final-audit; datetime=2026-08-14T22:06:30+08:00
- test/binary-core-red-green: pass: Core RED→GREEN与终审0; tests=tests/ofstd/check-binary-core.mjs,tests/ofstd/native/binary_core_test.cpp,tests/ofstd/native/binary_core_oracle.h,tests/ofstd/native/binary_core_test_support.h; covers=policy/binary-numeric-wire,policy/binary-frame-bounds,policy/binary-borrow-overlap,policy/binary-error-atomicity,policy/binary-two-phase,policy/binary-negative-sanitizer,policy/binary-review-gate; reviewed=Codex-main+numeric_contract_audit; datetime=2026-08-14T20:31:48+08:00
- test/binary-contract-red-green: pass: 契约RED→GREEN与终审0; tests=tests/ofstd/check-binary-contract.mjs; covers=policy/binary-local-enums,policy/binary-five-methods,policy/binary-source-generated-ownership,policy/binary-cross-layer-matrix,policy/binary-review-gate; reviewed=Codex-main+numeric_contract_audit; datetime=2026-08-14T19:28:20+08:00
- test/binary-field-spec-independent-review: pass: 复审P0/P1/P2=0; covers=policy/binary-unit-boundary,policy/binary-local-enums,policy/binary-five-methods,policy/binary-numeric-wire,policy/binary-frame-bounds,policy/binary-borrow-overlap,policy/binary-error-atomicity,policy/binary-two-phase,policy/binary-source-generated-ownership,policy/binary-cross-layer-matrix,policy/binary-negative-sanitizer,policy/binary-review-gate; reviewed=numeric_contract_audit; datetime=2026-08-14T18:49:24+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

completed；Binary v0.2.0 契约、Core、生成、C ABI、Native/WASM、多实例、六 target、matrix、sanitizer与package证据已闭环。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持 Binary wire/framing 与两阶段所有权规则为 v0.2.0 SSOT；后续版本只能 add-only 演进，不在 Memory/Text 批次复制 Binary 语义。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Binary字段SPEC、契约、Core focused、正式C ABI、Native/WASM多实例、六target matrix、sanitizer与0.2.0 fresh package均已闭环；共享direct-status和统一Generator保持单链，生成覆盖10 modules/301项。证据只关闭v0.2.0。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.6 | 2026-08-15 | 闭合Binary正式C ABI、Native/WASM多实例、六target、matrix、sanitizer与0.2.0 package证据。
- 1.5 | 2026-08-14 | Binary generated artifact static与direct Core binding闭环；推进到binary-conformance，runtime仍blocked。
- 1.4 | 2026-08-14 | Binary Core focused闭环；只解锁共享generated-delivery RED。
- 1.3 | 2026-08-14 | Binary契约RED→GREEN及终审闭环；只解锁Core RED。
- 1.2 | 2026-08-14 | 修后独立复核清零；只解锁Binary契约RED。
- 1.1 | 2026-08-14 | 成组修正独审P1/P2并保持契约RED blocked。
- 1.0 | 2026-08-14 | 建立Binary字段级受管SPEC，冻结全关联矩阵并进入独立复核pending。
