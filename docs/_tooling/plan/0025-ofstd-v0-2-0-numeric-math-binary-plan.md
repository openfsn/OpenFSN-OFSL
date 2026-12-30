---
id: ofsl-ofstd-v0-2-0-numeric-math-binary-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: _tooling
version: "1.37"
datetime: "2026-08-15T00:25:00+08:00"
---

# title [OFSTD v0.2.0 Numeric、Math 与 Binary 计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

在 v0.1.0 唯一类型和生成扩展基线上，以“类型、操作、字节序通过参数表达”的紧凑 C ABI 交付固定宽度数值、数学和二进制读写能力，拒绝 `from_i64`、`read_u16` 等符号族爆炸。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | v0.1.0 强制前置计划 |
| `overview` | v0.2.0 目标、背景、读者和非目标 |
| `scope` | 类型闭集、API 矩阵、语义、并行所有权和文件范围 |
| `implementationPlan` | 与 feature 一一对应的实施步骤 |
| `timeline` | 批次 B 并行开发及 v0.2 串行集成出口 |
| `risks` | 数值、浮点、ABI、跨语言和范围风险 |
| `structuredRules` | 参数化 ABI、确定性、SSOT 和证据硬规则 |
| `featureList` | v0.2.0 可交付物及文件/测试绑定 |
| `acceptanceRecords` | 待执行的独立与版本验收记录 |
| `currentStatus` | 当前阻塞、claim ceiling 和下一目标 |
| `versionHistory` | 本计划版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSTD v0.1.0 Foundation 与 SSOT 收敛计划](./0024-ofstd-v0-1-0-foundation-ssot-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

交付 OFSTD v0.2.0 的完整 Numeric、Math 与 Binary 能力：补齐 `Int8/UInt8/Int16/UInt16` 并保留现有 `Int32/UInt32/Int64/UInt64/Float32/Float64`，让所有转换、checked arithmetic、数学运算、解析/格式化和二进制数值读写由单一 C++20 Core 实现，经参数化 `ofsn_*` C ABI 和既有 Generator 生成六 target SDK。语言 SDK MAY 生成 `toInt32`、`readUInt16` 等类型化便捷方法，但这些方法必须是零语义 wrapper。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

live checkout 当前只在 IR/IDL 类型闭集中支持 `int32/uint32/int64/uint64/float32/float64`，Compiler、Schema 和 Generator 存在重复类型数组；Java、Node、PHP、Python 与 C++ 的整数承载能力不同，现有 Generator 已对 64 位整数做 target 映射。历史 OFSTD 草案列出多个按目标/源类型展开的 helper，用户已明确拒绝缩写和同语义函数爆炸。本版本必须使用 v0.1.0 冻结的类型 owner、contract composition 和模板扩展点，不能再创建数值 registry 或 OFSTD 专用 Generator。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者为数值/二进制 Core、Compiler 类型、Generator/SDK、C ABI、Native/WASM 和 matrix 维护者。本文给出类型和操作闭集、错误与有限浮点规则、公共候选面、跨 target 映射、并行冲突面和版本验收上限。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本版本包含固定宽度标量、checked Numeric、C `math.h`/C++ `<cmath>` 的安全共同子集和显式 byte order 的 Binary；不包含 Buffer 所有权、文本/Hex/Base64、集合、时间、随机、线程、locale、任意精度或十进制实现。`BigInteger` 仅作为未来候选：必须先有至少两个真实消费者、跨语言精确 wire/资源上限和 RFC，未获准不阻塞 v0.2.0；`Decimal` 明确不自动进入 v1.0.0。禁止通过动态 JSON、字符串或通用 `Value` 绕过固定布局 Numeric C ABI。

本版本使用 v0.1.0 冻结的普通 capability unit identity：`numeric`、`math`、`binary` 分别是唯一 C prefix owner，并生成 `ofsn_numeric_t`、`ofsn_math_t`、`ofsn_binary_t` service context。下列函数矩阵为便于阅读只列业务参数；每个普通 unit 的真实 C 签名第一参数 MUST 是对应 service context，SDK 可隐藏该参数但不得省略 ABI context 或建立全局隐式实例。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### typeClosure [固定宽度类型闭集]

| OFSTD 公开类型 | Compiler/IDL 名 | C 标量承载 | SDK 基本映射要求 |
|---|---|---|---|
| `Int8` / `UInt8` | `int8` / `uint8` | `int8_t` / `uint8_t` | 所有 target 范围校验，禁止截断 |
| `Int16` / `UInt16` | `int16` / `uint16` | `int16_t` / `uint16_t` | 所有 target 范围校验，禁止截断 |
| `Int32` / `UInt32` | 现有 `int32` / `uint32` | `int32_t` / `uint32_t` | JS/TS `number` 但必须是对应范围整数 |
| `Int64` / `UInt64` | 现有 `int64` / `uint64` | `int64_t` / `uint64_t` | TS/Node `bigint`；Java `long`/`BigInteger`；PHP 精确值类型；Python `int` |
| `Float32` / `Float64` | 现有 `float32` / `float64` | `float` / `double` | 只允许有限 IEEE-754 值；Float32 明确 binary32 归一 |

新增四种整数必须作为 v0.1.0 Compiler type owner 的 add-only descriptor，由 Compiler 物化进 IR/IDL/Schema，并由 closure gate 要求所有启用 target 映射齐全。不得修改现有六类型编号、wire、范围或语言映射。公开 API 名称使用完整 `int64/uint64/float64` 词段，不使用 `i64/u64/f64`；C 标准固定宽度类型名中的 `int64_t` 不视为 OFSTD 自定义缩写。

### numericValueAbi [Numeric C ABI 值模型]

| 类型 | 候选布局/规则 | 论证 |
|---|---|---|
| `ofsn_numeric_type_t` | `numeric` 契约内 `const enum Type` 的生成投影，C carrier 固定 `int32_t`；`OFSN_NUMERIC_TYPE_INT8` 至 `OFSN_NUMERIC_TYPE_FLOAT64` only-add | 复用 IDL v1 named enum 的唯一语义，不新增手写 scalar-alias 真源 |
| Numeric payload | C ABI 直接使用 `uint64_t`；由独立 type 参数解释为规范符号扩展整数、无符号整数或 IEEE bits | 避免为 payload 建第二类型系统、struct/union、P13 例外和平台 padding |
| `ofsn_numeric_operation_t` | `numeric` 契约内 `const enum Operation` 的生成 `int32_t` 投影；checked arithmetic/min/max/absolute/negate 等闭集 | 操作码参数替代重复函数，未知值 fail-fast |
| `ofsn_math_type_t` | `math` 契约本地 `const enum Type` 的生成 `int32_t` 投影；只含 `FLOAT32=1/FLOAT64=2`，不是 Numeric alias且禁止跨unit import/值比较 | 维持unit自治与唯一enum owner，拒绝依赖偶合编号 |
| `ofsn_math_operation_t` | `math` 契约内 `const enum Operation` 的生成 `int32_t` 投影；v0.2仅连续五项rounding/root exact unary闭集 | 只纳入可用独立raw reference按0 ULP判定的操作 |
| `ofsn_numeric_notation_t` | `numeric` 契约内 `const enum Notation` 的生成 `int32_t` 投影；shortest/fixed/scientific | 格式化不依赖 locale 或宿主默认 |
| `ofsn_binary_byte_order_t` | `binary` 契约内 `const enum ByteOrder` 的生成 `int32_t` 投影；little-endian/big-endian | Binary 不按位宽和字节序展开符号 |

窄有符号整数 payload 必须规范符号扩展，窄无符号高位必须为 0，Float32 payload 高 32 位必须为 0，浮点 bits 解码后必须有限。非法 type、高位或非有限 payload 一律 `OFSN_ERR_INVALID_ARG`。字段级 SPEC 接受后必须对 `ofsn_numeric_type_t` 的 `int32_t` carrier、原始 `uint64_t` payload 和每种 payload invariant 建 ABI/vector baseline；不得手写 `ofsn_numeric_payload_t`、把 Numeric 包成 IDL struct、UTF-8 JSON 或动态 Value。

### numericFunctionMatrix [Numeric 与 Math 函数候选]

| 能力 | 候选 C ABI | 参数化语义与拒绝项 |
|---|---|---|
| 转换 | `ofsn_numeric_convert(source_type, source_payload, target_type, out_payload)` | 严格范围转换；float→integer 拒绝分数、非有限和越界，禁止隐式截断 |
| 解析 | `ofsn_numeric_parse(text, text_len, target_type, radix, out_payload)` | integer radix 2–36；float 只允许 radix 10 和规范 ASCII，拒绝 locale、空白、`NaN`/Infinity |
| 格式化 | `ofsn_numeric_format(type, payload, radix, notation, precision, out_buf, out_cap, out_len)` | 两阶段输出；默认 shortest round-trip；显式 notation/precision，拒绝隐式 locale |
| 一元 checked | `ofsn_numeric_unary(operation, type, value_payload, out_payload)` | negate/absolute 等；`value_payload` 避免与机械 `out_payload` 重名，无符号非法操作和溢出返回 INVALID_ARG |
| 二元 checked | `ofsn_numeric_binary(operation, left_type, left_payload, right_type, right_payload, out_type, out_payload)` | add/subtract/multiply/divide/modulo/minimum/maximum；类型不兼容、除零和溢出拒绝 |
| 比较 | `ofsn_numeric_compare(left_type, left_payload, right_type, right_payload, out_order)` | 输出仅 -1/0/1；比较独立于算术提升表并按精确符号/幅值/IEEE字段处理，不转成可能丢精度的 host double |
| 限幅 | `ofsn_numeric_clamp(type, value_payload, minimum_payload, maximum_payload, out_payload)` | 同一规范类型；`value_payload` 避免与机械 `out_payload` 重名，`minimum > maximum` 拒绝 |
| 一元数学 | `ofsn_math_unary(operation, type, value_payload, out_payload)` | Math本地Float32/Float64上的五项exact unary；0 ULP只对通过IEEE traits、strict FP flags和独立raw oracle的受管Native/WASM产物成立 |

### binaryFunctionMatrix [Binary 函数候选]

| 能力 | 候选 C ABI | 参数化语义与拒绝项 |
|---|---|---|
| Binary 读 | `ofsn_binary_read_numeric(input, input_len, offset, numeric_type, byte_order, out_payload, out_next_offset)` | 类型决定 1/2/4/8 字节；边界与 offset checked；两个标量 out 由同一契约 `@ofsl.out` 投影，禁止 SDK 自算 next offset |
| Binary 写 | `ofsn_binary_write_numeric(numeric_type, payload, byte_order, out_buf, out_cap, out_len)` | 两阶段输出且长度由类型决定；不暴露 host endian |
| 长度字段检查 | `ofsn_binary_inspect_length_prefixed_bytes(input, input_len, offset, length_type, byte_order, out_payload_offset, out_payload_length, out_next_offset)` | length_type 仅无符号整数；三个标量由 `@ofsl.out` 成功原子返回；checked 加法、资源上限与 next offset 只由 Core 计算 |
| 长度字段读 | `ofsn_binary_read_length_prefixed_bytes(input, input_len, offset, length_type, byte_order, out_buf, out_cap, out_len)` | 普通 bytes return 单独走既有两阶段协议；Probe/容量不足只写 required out_len，不混合显式 out，SDK 不得复算 |
| 长度字段写 | `ofsn_binary_write_length_prefixed_bytes(input, input_len, length_type, byte_order, out_buf, out_cap, out_len)` | 长度不可由指定宽度承载时拒绝；输出仍调用方两阶段 buffer |

语言 SDK可用 idiomatic scalar 包装 type+payload，并生成 `Numeric.toInt32`、`Math.squareRoot`、`BinaryReader.readUInt16`、`BinaryWriter.writeFloat64` 等全名方法；payload pack/unpack 只允许表示转换，每个便捷方法必须直接绑定上述通用 ABI，禁止在 target 侧自行转换、解析、计算或交换字节。若某一操作因生命周期、状态或不同错误语义无法由通用函数清晰表达，必须从矩阵移出并单独评审，禁止添加大量可空参数的万能入口。

### constantsAndOperations [常量闭集]

| 常量族 | v0.2.0 候选 |
|---|---|
| 类型 | `OFSN_NUMERIC_TYPE_INT8/UINT8/INT16/UINT16/INT32/UINT32/INT64/UINT64/FLOAT32/FLOAT64` |
| checked 操作 | `ADD/SUBTRACT/MULTIPLY/DIVIDE/MODULO/NEGATE/ABSOLUTE/MINIMUM/MAXIMUM` 完整 `OFSN_NUMERIC_OPERATION_*` 名 |
| Math 类型 | `OFSN_MATH_TYPE_FLOAT32/FLOAT64`，由Math本地Type生成且不alias Numeric Type |
| Math 操作 | `FLOOR=1/CEILING=2/TRUNCATE=3/ROUND_TO_NEAREST_EVEN=4/SQUARE_ROOT=5` 完整 `OFSN_MATH_OPERATION_*` 名；power/exp/log/trig/atan2与binary ABI延期 |
| 格式化 | `OFSN_NUMERIC_NOTATION_SHORTEST/FIXED/SCIENTIFIC`；`precision=0` 是参数语义，不发布普通常量 |
| 字节序 | `OFSN_BINARY_BYTE_ORDER_LITTLE_ENDIAN`、`OFSN_BINARY_BYTE_ORDER_BIG_ENDIAN` |

操作族的最终编号、有效类型和 arity 必须由契约 `const enum` /字段级 SPEC 定义并生成测试向量；C 头中的 `typedef int32_t` 与 enum `OFSN_*` 常量、SDK string union/enum 均由该契约派生，不允许 Compiler、Core、模板分别维护操作码。当前 DSL 没有普通数值常量声明，RFC-0014 也只批准 enum constants，因此 v0.2 不公开整数范围、IEEE 属性或 precision 宏；这些值只允许 Core/测试从 primitive descriptor 与固定 IEEE 规则计算。

### scalarAndMultiOutLowering [共享标量与多 out 候选投影]

以下设计已获 RFC-0014 accepted；在字段级 SPEC 同步和独立复核完成前仍不得实现。v0.2 首个 Integrator 子阶段补齐现有 IDL v1 已声明但 live Generator 尚未支持的 `int8/uint8/int16/uint16/int32/uint32/float32/float64` 与 named enum scalar lowering，并把同一模型接入 C glue、TS/WASM、C++、Node N-API、PHP FFI、Java JNI 和 Python ctypes。named enum 的 C carrier 固定 `int32_t`；enum 值由 `.ofsl.ts` 的显式编号生成 `OFSN_<UNIT>_<ENUM>_<VALUE>`，SDK 输入必须校验闭集，未知值不得穿过 ABI。

多结果只允许通过函数参数上的 `@ofsl.out <name>` 显式声明：Compiler 将该参数投影为 `params[].direction = "out"`，IDL/IR 保持发布顺序；`direction` 缺省为 `in`，v0.2 只接受 fixed-width scalar 或 named enum out，不接受 resource、string、bytes、复合类型或 in-out。Generator 从同一 IDL 把 out scalar 发射为 C 指针并在 SDK 返回对象中按声明顺序组合；Core 成功前验证全部 out 指针，失败不得留下部分成功状态。Binary 的 `out_next_offset` 使用此唯一机制；禁止 tuple、JSON/Value、手写 C 参数或 SDK 侧复算。

为消除混合输出顺序的歧义，v0.2 进一步收窄为：出现 `@ofsl.out` 的函数 `returns` 必须为 `void`；所有 out 参数必须从第一个 out 起连续位于 DSL 参数尾部。C ABI 参数顺序固定为 `ctx`、可选 `auth`、普通 in 参数、按 DSL 声明顺序排列的显式 out 指针。SDK 公共方法隐藏 out 形参，并机械生成 PascalCase `<MethodName>Result` 值类型，字段名与字段顺序来自 out 参数。所有 out 指针在进入 Core 前一次性校验，Core 结果先暂存在 glue 局部值，只有 `OFSN_OK` 后一次性提交；任意失败不得部分写出。

### fieldSsotImpactMatrix [字段级 SSOT 全关联矩阵]

| 层 | 唯一 owner / 变更 | 必须闭合的关联面 |
|---|---|---|
| DSL | primitive registry 派生的 canonical token；单个 `@ofsl.out` 标签 | 14 primitive、尾部 out、void returns、禁止 alias/注释/import 第二来源及复合 out |
| IR/IDL | `params[].direction` 可选且唯一允许值为 `out`，缺省 in | IR/IDL 同字段同序；Schema add-only；VerifyIRPass 承担全部语义验证 |
| C ABI | fixed scalar 精确 C spelling；named enum 为 `int32_t` typedef/constants | `ctx/auth → in → out`；所有 out 非空；失败原子不写；禁止 C enum/struct/JSON 旁路 |
| Generator | 一套共享 scalar/enum/out descriptor 与 bridge | C header/glue/WASM/TS/Node/C++/PHP/Java/Python 全 target closure；任一缺 mapping fail-fast |
| SDK | out 派生 `<MethodName>Result`，只做无损 carrier 转换 | 禁 tuple/map/数组位置协议、SDK 重算、target 私有 enum/bridge；UInt64 精确承载 |
| 测试 | type closure、Schema/VerifyIR 拒绝集、ABI snapshot、六 target matrix | unknown/duplicate/non-tail out、非 void returns、复合 out、NULL out、非法 enum/float、部分写回均为负例 |

### behaviorAndErrors [行为、错误、线程安全]

| 场景 | 状态/保证 |
|---|---|
| service context 为空 | `OFSN_ERR_NOT_INITIALIZED` |
| 业务输入/输出必需指针为空 | `OFSN_ERR_NULL_PTR` |
| tag/op/radix/notation/byte-order/offset 非法，转换/运算越界、除零、domain 错误 | `OFSN_ERR_INVALID_ARG` |
| 输出容量不足 | `OFSN_ERR_BUFFER_TOO_SMALL` 并回填 required length |
| 已判定应成功的路径在提交前违反 ABI postcondition，或进入不可达/未知异常兜底 | `OFSN_ERR_INTERNAL` |
| 平台明确不支持已接受操作 | `OFSN_ERR_NOT_SUPPORTED`；不得 target 侧近似替代 |
| 线程安全 | 全部 API 无全局可变 locale/errno 状态；不同实例可并发，同一实例按 IDL 默认 `thread_safe=false` 由调用方串行；caller 独占 out buffer |

不新增全局错误码。整数和精确 Binary 向量必须字节级一致；basic Float32/64 转换与格式化必须按既有 shortest round-trip/有限值规则一致；超越函数在 Native/WASM libc 实现可能存在最后位差异，验收必须为每项冻结 special cases、绝对/相对或 ULP 上限，禁止用无界“近似相等”。无法给出可移植误差合同的操作从 v0.2.0 移除，不以平台分叉 Core解决。

### targetMapping [Generator 与 SDK 映射]

| target | 必须公开的值语义 | 禁止行为 |
|---|---|---|
| C/C++ | 固定宽度标量、`ofsn_numeric_type_t + uint64_t` raw payload 和类型化 OFSTD wrapper | 新增 payload typedef/struct/union、暴露 STL、exception 穿 ABI、unchecked cast |
| TS/WASM/Node | 8–32 位整数为受校验 `number`，64 位为 `bigint`，Float 为 finite `number` | 把 UInt64 降为普通 number、JS 自算核心语义 |
| Java | `int64` 用 `long`，`uint64` 用 `BigInteger`；窄 unsigned 用 widened carrier 并在 ABI 前校验 | 把 UInt64 暴露为有符号 long 或静默改义 |
| PHP | 生成精确 `Int64`/`UInt64` 值类型，以 canonical decimal 完成 FFI 转换 | 裸 string/int 充当 UInt64、平台字长相关行为 |
| Python | 受精确固定位宽范围校验的 `int` | 越界后依赖 ctypes 截断 |

### parallelOwnership [批次 B 并行和独占能力]

v0.2.0 与 v0.3.0 在 v0.1.0 accepted 后 MAY 并行开发，但 v0.2.0 是第一个串行集成/验收点。v0.2.0 独占 Numeric 类型转换/运算、Math、endianness、数值 Binary 和长度前缀 framing 语义；v0.3.0 不得重写这些能力。v0.2.0 可以借用 `pointer+length`，但不得实现拥有内存的 Bytes/Buffer、UTF-8 或 Hex/Base64。

共享冲突文件包括 `ofsl/registry/modules.json`、`ofsl/registry/errors.json`、IR/IDL Schema、v0.1 type owner、`logical-type-model.mjs`、`emit-context*.mjs`、`sdk-targets.json`、通用模板、error-registry/Foundation status aggregate、matrix runner 和 release profile。能力分支只写 `numeric`/`math`/`binary` contract unit 与 Core、专属模板组、向量和 focused tests；add-only type/module/error-range/template registration 由 `OFSTD Foundation Integrator` 在 v0.2 串行合并点应用。若窄整数、既有 `int32/uint32/float*`、named enum 或 `@ofsl.out` lowering 未被 closure test 覆盖，则能力 lane 立即停止，由 Integrator 单线补齐共享 lowering 与所有 target mapping 后再恢复；禁止能力分支直接改 emit 核心或引入第二 registry。三个普通 unit 即使不声明模块错误也必须预分配不重叠 module range，使 Generator、error registry 和 Foundation status aggregate 保持闭合；这不新增全局错误码。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### featurePrerequisiteLock [feature/prerequisite-lock]

- [x] 当前 `main@b7e00c7b` 已验证 v0.1.0 所有 feature、版本/ABI baseline、type owner、模板扩展点、48 路 matrix、pack/fresh consumer 与 release gate accepted；已冻结 v0.2 独占能力、v0.3 边界和共享冲突文件。

### featureGovernanceRfc [feature/governance-rfc]

- [x] 维护者于 2026-08-13 明确批准 RFC-0014 并允许转为 `accepted`；RFC 状态、索引和本计划已同步。当前只解锁 Integrator 同步 DSL/IDL/C API/Generator 字段级 SPEC 和独立复核；复核前 scalar/enum/multi-out/error-range RED、Schema、Compiler、Generator、contract 和 Core 仍 blocked。

### featureContractSpecSync [feature/contract-spec-sync]

- [x] 已一次性同步 DSL、IDL types/JSON IDL、C API、Generator 与 SDK 六份字段级 SSOT，固定 14 primitive、named enum int32 carrier、`@ofsl.out` 尾部 void-return 模型、`ctx/auth→in→out` 顺序、失败原子性、六 target 精确 carrier 与 `<MethodName>Result`；八文档受管诊断 8/8 valid，未参与修改代理修后复核 P0/P1=0，首个类型 closure RED 已解锁。

### featureNumericTypeExpansion [feature/numeric-type-expansion]

- [x] 已按三轮 RED→GREEN add-only 闭合 Int8/UInt8/Int16/UInt16、既有 fixed scalar、named enum 与 `@ofsl.out` 的共享 C ABI/六 target lowering；关联覆盖普通/optional/显式 out、resource 与多 buffer 组合、Native carrier、范围/finite、所有权、失败原子性和 acquisition 逆序释放。最终独立复审 P0/P1=0，`ci:fast` 14 stages 通过；本项只关闭共享类型/生成器扩展，不代表 Numeric Core、Native/WASM 运行矩阵或 v0.2 版本完成。

### featureDirectStringCarrier [feature/direct-string-carrier]

- [x] direct `string` / shared typed-buffer lowering 已通过统一emit、真实六端focused、PHP legacy length guard有效RED→GREEN、修后fresh full CI与独立代码终审；本项done但不证明Numeric contract、Core或后续交付。

### featureResourceHandleLifetime [feature/resource-handle-lifetime]

- [x] accepted RFC-0015 的 owner边界、唯一registry、dependent、失败重试、VIR021与六SDK token/finalizer已实现；隔离snapshot补偿性replay、finalizer RED→GREEN、sanitizer、修后fresh full CI及独立代码终审共同关闭本项。

### featureNumericContract [feature/numeric-contract]

- [x] 已完成 Numeric DSL→IR→IDL→Generator-context 静态契约：历史保存的 RED 为8项中1 pass/7 fail、exit 1且唯一缺口是三制品缺失；live GREEN为8/8、exit 0，`numeric_contract_audit`复核P0/P1/P2=0。当前只证明C ABI符号/载体与六target result model的生成上下文，不证明实际C header、Core或交付。

### featureNumericCore [feature/numeric-core]

- [x] 已用独立 oracle/vector 完成 payload invariant、严格转换、checked arithmetic、精确异类型比较、clamp、signed-zero、locale-free parse 和逐字节 Ryu-profile format 的公共行为 RED→GREEN；有效初始 RED 为 exit 1、pass 5/fail 1且唯一缺口是 Core 两文件，修后 MSVC 与 clang 23 strict focused 均为 2526/0。实现复用 C++20 标准设施和 v0.1 Foundation 单一 Core；独立终审 P0/P1=0，两个 P2 已转交 `numeric-conformance`，因此只关闭 Core 代码批次，不证明 C ABI、Native/WASM 正式构建或 v0.2 验收。

### featureMathContractCore [feature/math-contract-core]

- [x] Math契约与Core focused范围已闭环：原始Core RED exit 1、pass 5/fail 1且唯一缺两份Core生产文件；最终focused 14/14、normal 473/0、hook 55/0，独立终审P0/P1/P2=0。mode3为审计驱动新增回归，未保存修复前现场RED；正式clang/WASM/C ABI/full CI仍未验证。

### featureBinaryContractCore [feature/binary-contract-core]

- [x] Binary契约与Core focused已闭环：Core首次测试C4189失败作废；有效RED前7阶段通过且只缺两份Core，GREEN 16/16、normal 1061/0、hook 34/0、allocation 0，独立终审P0/P1/P2=0。实际C ABI、registry及正式交付未验证。

### featureGeneratorSdkRegistration [feature/generator-sdk-registration]

- [x] Numeric/Math/Binary 已通过唯一 registry/template group add-only 注册并由 Generator 统一产出；`@openfsn/ofstd@0.2.0` 从 `modules.json` composition 机械组装三单元 Native/WASM/类型入口，未手改 `dist/**` 或建立第二 SDK 真源。

### featureNumericConformanceDelivery [feature/numeric-conformance-delivery]

- [x] numeric/math/binary 已接入同一 OFSTD matrix：426/426 跨 WASM/Node/C++/Java/Python/PHP 通过；ASAN/UBSAN/LSan clean；精确命令、0.2.0 fresh install、23 package/18 consumer manifest 版本同步、301 生成物和 v0.1.0→v0.2.0 add-only baseline 均通过。

### featureDocsCloseout [feature/docs-closeout]

- [x] 类型/ABI/SPEC、开发路由、版本、baseline 与 acceptanceRecords 已同步；BigInteger 仍须独立 RFC，Decimal 仍是非目标。v0.2.0 仅关闭本版本能力并解锁 Plan 0026，不扩大为 OFSTD 全 API 完成。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物/出口 |
|---|---|---|---|
| B0 | 验证 v0.1 accepted 并冻结并行 ownership | 批次 B 开始 | 可并行开发、不可并行修改共享核心的基线 |
| B1-N | Numeric 类型/契约/Core | 与 v0.3 能力分支并行 | numeric focused GREEN，不代表集成完成 |
| B1-M/B | Math 与 Binary 契约/Core | v0.2 分支内可并行、文件不重叠 | math/binary focused GREEN |
| I2 | Foundation Integrator 串行合并 registration/template | 必须早于 v0.3 集成 | v0.2 生成面与共享 registry clean diff |
| A2 | Native/WASM/matrix/ABI/package/offline 验收 | v0.2 串行出口 | v0.2.0 accepted；随后才允许 v0.3 集成 |

开发并行不降低出口：三个 capability、所有已启用 target、两个轨道和消费证据缺一不可。某 capability 未闭环时整个 v0.2.0 不得 accepted，也不得把缺口挪到 v0.3。

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 触发证据 | 缓解/回退 |
|---|---|---|
| 通用函数变成大量无效参数组合 | operation/arity/type 规则无法静态列举 | 按 arity 分函数；仍不清晰则移出版本，不恢复函数族爆炸 |
| Numeric payload 在 target 侧错误 pack/unpack | 最大/负数/Float bits roundtrip 不一致 | generated int32 enum carrier + uint64 payload，六 target invariant vectors + ABI baseline |
| Math Native/WASM raw bits不一致 | 五项exact操作任一结果超过0 ULP | 以独立reference corpus逐raw bits验收；power/exp/log/trig/atan2与binary ABI在有限abs/rel/ULP合同形成前保持deferred，禁止猜测容差 |
| Java/PHP UInt64 被静默改义 | 最大值 roundtrip/compare 失败 | typed wrapper + 字节 payload，不经过有符号/浮点宿主算术 |
| parse/format 依赖 locale | 非 C locale 或宿主默认下输出变化 | 显式 ASCII grammar/notation，locale perturbation negative test |
| v0.3 重复 Binary bytes/framing | 两边出现同义 length/endian helper | v0.2 独占 framing，v0.3 只拥有 bytes memory/text/encoding |
| 并行分支同时改 Generator 核心 | 同一 emit-context hunk | 能力分支停止；Integrator 串行接入或回 v0.1/RFC |
| BigInteger/Decimal 拖垮版本 | 开始设计新 wire 或大数 Core | 移出 v0.2；BigInteger 另 RFC，Decimal 保持非目标 |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### numericAndBinaryPolicies [Numeric 与 Binary 规则]

- policy/v010-hard-prerequisite: v0.1.0 所有版本出口 MUST accepted 后才允许 v0.2 实施/集成，发现共享核心未冻结立即 blocked; bind=feature/prerequisite-lock
- policy/v02-rfc-before-red: RFC-0014 MUST 获真实维护者批准并 accepted，且字段级 SPEC 同步/独立复核完成后，才允许任何 v0.2 RED 或实现；RFC-0013 不批准 v0.2 以后能力; bind=feature/governance-rfc,feature/contract-spec-sync,feature/numeric-type-expansion,feature/direct-string-carrier,feature/numeric-contract,feature/numeric-core,feature/math-contract-core,feature/binary-contract-core,feature/generator-sdk-registration,feature/numeric-conformance-delivery
- policy/type-add-only-full-names: Int8/UInt8/Int16/UInt16 MUST 经唯一 type owner add-only 登记，公开名称不得使用 `i64/u16/f64`，既有类型不得改号/改义; bind=feature/numeric-type-expansion,feature/numeric-contract
- policy/parameterized-numeric-abi: source/target/type/operation差异 MUST 通过 `ofsn_numeric_*` 参数表达，禁止生成 `from_i64` 等 source×target 函数族; bind=feature/numeric-contract,feature/numeric-core,feature/generator-sdk-registration
- policy/parameterized-binary-abi: numeric width 与 byte order MUST 通过类型和字节序参数表达，禁止 `read_u16`/`write_u32` 等函数族; bind=feature/binary-contract-core,feature/generator-sdk-registration
- policy/shared-scalar-enum-lowering: fixed-width scalar 与 named enum MUST 由唯一 type/IDL owner经共享 Generator bridge 投影到 C glue 和六 target，enum carrier 固定 int32_t，禁止 capability 私有 bridge、手写 typedef 或 SDK 本地操作码; bind=feature/numeric-type-expansion,feature/numeric-contract,feature/generator-sdk-registration
- policy/multi-out-contract-projection: 多标量输出 MUST 由 `.ofsl.ts @ofsl.out` → IR/IDL `params[].direction=out` → Generator C pointer/SDK `<MethodName>Result` 机械派生；含 out 的函数 returns 必须 void，C 顺序固定 ctx/auth→in→out，v0.2 禁止 in-out、复合 out、tuple、JSON/Value、部分写回与 SDK 侧复算; bind=feature/contract-spec-sync,feature/numeric-type-expansion,feature/numeric-contract,feature/binary-contract-core,feature/generator-sdk-registration
- policy/direct-string-carrier: direct IDL string MUST由共享Generator投影为const char指针加uint64长度，bytes/JSON保持const uint8_t；C/WASM与六target一次闭合且禁止Numeric私有bridge; bind=feature/direct-string-carrier,feature/numeric-contract
- policy/numeric-payload-canonical: Numeric type+uint64 payload 的高位、符号扩展、IEEE bits 和 finite invariant MUST 在 ABI 入口验证，禁止 struct/JSON/dynamic Value wire；字段SPEC只冻结规则，运行时证明归属Core与全链路一致性; bind=feature/numeric-core,feature/numeric-conformance-delivery
- policy/checked-no-truncation: 转换和 arithmetic MUST 拒绝分数、非有限、越界、除零与未定义行为，禁止 cast/host coercion 静默截断; bind=feature/numeric-core,feature/numeric-conformance-delivery
- policy/locale-free-format: parse/format MUST 使用显式 ASCII grammar/radix/notation/precision 和 shortest round-trip，禁止宿主 locale/default format; bind=feature/numeric-core,feature/numeric-conformance-delivery
- policy/math-v02-exact-unary: Math Type MUST为本地Float32/Float64闭集，v0.2 Operation MUST仅含连续编号的五项unary；0 ULP MUST以sizeof/radix/digits/exponent/IEC559/denorm compile-time gate、Native/WASM strict FP flags及独立raw oracle为前提，Float32保持binary32，其他操作和binary ABI在独立corpus及两轨有限abs/rel/ULP合同前deferred; bind=feature/math-contract-core,feature/numeric-conformance-delivery
- policy/math-negative-matrix: Math契约MUST拒绝Numeric alias/编号、enum空洞/deferred常量、额外或binary方法和错误字段方向；Core MUST覆盖invalid/domain/null/fenv INTERNAL及sentinel；IEEE/strict FP build探针不满足MUST fail; bind=feature/math-contract-core,feature/numeric-conformance-delivery

### sdkOwnershipEvidencePolicies [SDK、所有权与证据规则]

- policy/no-new-errors-or-value-system: v0.2 MUST 复用现有全局状态且不公开动态 Value/JSON 数值通道；BigInteger/Decimal 不得旁路 RFC 准入; bind=feature/numeric-contract,feature/numeric-conformance-delivery,feature/docs-closeout
- policy/sdk-convenience-zero-semantics: 各语言 typed convenience method MUST 直接转发通用 C ABI，不得在 Java/Node/PHP/Python/C++ SDK 重算语义; bind=feature/generator-sdk-registration,feature/numeric-conformance-delivery
- policy/batch-b-capability-exclusive: v0.2 独占 Numeric/Math/endianness/framing，v0.3 不得重复；v0.2 不得实现 owning Buffer/Text/Encoding; bind=feature/prerequisite-lock,feature/binary-contract-core,feature/docs-closeout
- policy/shared-core-integrator-only: 能力分支只新增 owned 文件和 registration patch，共享 registry/Compiler/Generator/matrix 核心只能由 Foundation Integrator 在 I2 串行合并; bind=feature/numeric-type-expansion,feature/generator-sdk-registration,feature/docs-closeout
- policy/unit-error-range-closure: numeric/math/binary 作为普通 unit MUST 在唯一 errors registry 分配不重叠 module range，即使 errors.values 为空也须通过 Generator、Foundation status aggregate 与 error-registry gate；不得新增全局错误码; bind=feature/generator-sdk-registration,feature/numeric-conformance-delivery
- policy/version-evidence-ceiling: focused GREEN 不等于版本完成；Core/C API、Native/WASM、tier-1 matrix、ABI diff、package 和 offline consumer MUST 分层通过; bind=feature/numeric-conformance-delivery,feature/docs-closeout
- policy/resource-lifetime-rfc-before-green: resource raw handle有效期、owner-first回收、跨owner错误与thread_safe资源限制MUST遵守accepted RFC-0015并经C ABI/Native/WASM/六SDK/sanitizer验收，禁止SDK-only保护、永久tombstone、第二registry或第二Core; bind=feature/resource-handle-lifetime,feature/direct-string-carrier
- policy/lifecycle-red-evidence-ceiling: lifecycle TDD声明MUST逐项区分真实pre-implementation RED、事后baseline reconstruction与后置mutation sensitivity；未保存的C ABI整包原始RED chronology不得由GREEN或重建结果反推; bind=feature/resource-handle-lifetime,feature/direct-string-carrier

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### prerequisiteAndNumericFeatures [前置与 Numeric]

- feature/prerequisite-lock: done: v0.1.0 accepted，批次 B ownership、v0.2 独占语义、v0.3 边界和共享合并点已按 live checkout 与独立审计冻结; type=doc; files=docs/_tooling/plan/0024-ofstd-v0-1-0-foundation-ssot-plan.md,docs/_tooling/plan/0025-ofstd-v0-2-0-numeric-math-binary-plan.md; tests=docs/_tooling/plan/0024-ofstd-v0-1-0-foundation-ssot-plan.md
- feature/governance-rfc: done: 维护者已明确批准 RFC-0014；RFC accepted、索引与 Plan 状态已同步，字段级 SPEC 同步获准但 RED/实现仍等待独立复核; type=doc; files=docs/rfc/RFC-0014-ofstd-v0-2-numeric-math-binary-contract.md,docs/rfc/README.md,docs/_tooling/plan/0025-ofstd-v0-2-0-numeric-math-binary-plan.md; tests=docs/rfc/RFC-0014-ofstd-v0-2-numeric-math-binary-contract.md
- feature/contract-spec-sync: done: 六份字段级SSOT与全关联矩阵已同步，八文档diagnose通过，独立修后审计P0/P1为零; type=doc; files=docs/architecture/SPEC-DSL.md,docs/architecture/spec-idl-ir/types.md,docs/architecture/spec-idl-ir/json-idl.md,docs/architecture/SPEC-CAPI.md,docs/architecture/spec-compiler/generator-contracts.md,docs/architecture/SPEC-SDK.md; tests=docs/_tooling/plan/0025-ofstd-v0-2-0-numeric-math-binary-plan.md
- feature/numeric-type-expansion: done: 三轮RED→GREEN已add-only闭合14 primitive、named enum、显式out、resource/multi-buffer组合与六target共享lowering；真实javac/JNI syntax、PHP UInt64 FFI、WASM异常注入、ci:fast和最终独立复审均通过，证据上限仍为生成器层集成准入; type=code; files=scripts/compiler/lib/type-registry.mjs,ofsl/schema/ir.v1.schema.json,ofsl/schema/idl.v1.schema.json,ofsl/registry/primitive-types.generated.json,scripts/generator/lib/logical-type-model.mjs,scripts/generator/lib/emit-context.mjs,scripts/generator/lib/emit-context-node-addon.mjs,scripts/generator/lib/emit-context-sdk-java-jni.mjs,scripts/generator/lib/emit-context-sdk-methods.mjs,scripts/generator/lib/emit-context-sdk-input-marshal.mjs; tests=tests/compiler/typeRegistry.test.mjs,tests/compiler/compileDsl.test.mjs,tests/generator/scalarAbiLowering.test.mjs,tests/generator/scalarArtifactLowering.test.mjs,tests/generator/scalarMixedBridgeLowering.test.mjs,tests/generator/scalarResourceAndAcquisition.test.mjs
- feature/resource-handle-lifetime: done: protected实现、隔离snapshot补偿性replay、focused、sanitizer、finalizer RED→GREEN、修后fresh full CI、独立代码终审及lifecycle_final_audit最终证据复核已形成闭环，P0/P1/P2均为零; type=code; files=cpp/runtime,generator/templates,scripts/generator/lib,docs/architecture/SPEC-CAPI.md,docs/architecture/SPEC-SDK.md; tests=tests/generator/resourceLifecycleLowering.test.mjs,tests/generator/resourceLifecycleRuntime.test.mjs,tests/generator/resourceLifecycleSixTargetContract.test.mjs,tests/generator/resourceLifecycleSixTargetRuntime.test.mjs,tests/compiler/resourceThreadSafeDeferral.test.mjs
- feature/direct-string-carrier: done: shared lowering与PHP legacy length guard已通过有效RED→GREEN、统一emit、真实六端focused、修后fresh full CI及独立代码终审；未新增Numeric私有bridge或第二内存机制; type=code; files=scripts/generator/lib/emit-context.mjs,scripts/generator/lib/emit-context-sdk-input-marshal.mjs,scripts/generator/lib/emit-context-sdk-methods.mjs; tests=tests/generator/directStringCarrier.test.mjs,tests/generator/directStringSixTargetRuntime.test.mjs,tests/generator/directStringRealRuntimeContract.test.mjs,tests/generator/resourceLifecycleLowering.test.mjs
- feature/numeric-contract: done: 只完成DSL→IR→IDL→Generator-context静态契约；C ABI类型符号`ofsn_numeric_type_t`及named enum carrier模型为signed 32-bit `int32_t`，尚无实际`ofsn_numeric.h`/typedef渲染编译、Core或正式交付证据; type=code; files=docs/architecture/SPEC-OFSTD-Numeric.md,ofsl/dsl/modules/numeric/numeric.ofsl.ts,ofsl/ir/numeric/numeric.ir.json,ofsl/idl/numeric/numeric.json; tests=tests/ofstd/check-numeric-contract.mjs
- feature/numeric-core: done: 公共行为初始RED exit 1、pass 5/fail 1仅缺Core两文件；shortest成组修复由2441 checks/20 failures到2441/0，独立新增MIN%-1与f64 ±1e-324/±2e-324回归后由2526/20到MSVC及clang 23 strict 2526/0；独立终审P0/P1=0，两个P2转交正式conformance; type=code; files=cpp/core/numeric/numeric_core.h,cpp/core/numeric/numeric_core.cpp; tests=tests/ofstd/check-numeric-core.mjs,tests/ofstd/native/numeric_core_test.cpp

### mathBinaryAndSdkFeatures [Math、Binary 与 SDK]

- feature/math-contract-core: done: Math契约+Core focused范围已闭环；最终focused 14/14、normal 473/0、hook 55/0且独立终审P0/P1/P2=0，正式clang/WASM/C ABI/full CI明确留待后续conformance; type=code; files=docs/architecture/SPEC-OFSTD-Math.md,ofsl/dsl/modules/math/math.ofsl.ts,ofsl/ir/math/math.ir.json,ofsl/idl/math/math.json,cpp/core/math; tests=tests/ofstd/check-math-contract.mjs,tests/ofstd/check-math-core.mjs,tests/ofstd/native/math_core_test.cpp
- feature/binary-contract-core: done: Binary字段、契约与Core focused均闭环；Core有效RED前7阶段通过且只缺两份Core，GREEN 16/16、normal 1061/0、hook 34/0、allocation 0且终审P0/P1/P2=0；正式C ABI/双轨未验证; type=code; files=docs/architecture/SPEC-OFSTD-Binary.md,ofsl/dsl/modules/binary/binary.ofsl.ts,ofsl/ir/binary/binary.ir.json,ofsl/idl/binary/binary.json,cpp/core/binary; tests=tests/ofstd/check-binary-contract.mjs,tests/ofstd/check-binary-core.mjs,tests/ofstd/native/binary_core_test.cpp,tests/ofstd/native/binary_core_oracle.h,tests/ofstd/native/binary_core_test_support.h
- feature/generator-sdk-registration: done: 有效RED exit 1确认三普通unit缺registration/generated artifact；唯一Generator串行GREEN为Numeric 8/8、direct-status 22/22、manifest pass、10 modules/301 artifacts与artifact static pass；只证明generated artifact static与direct Core binding; type=config; files=ofsl/registry/modules.json,ofsl/registry/errors.json,ofsl/registry/sdk-targets.json,generator/templates/cpp_core/c_api_glue.ejs,generator/templates/node_sdk/sdk.ts.ejs,generator/templates/ts_sdk/sdk.ejs; tests=tests/executable-contracts/checkOfstdNumericArtifacts.mjs,tests/generator/directStatusCoreBinding.test.mjs,scripts/quality/check-error-registry.mjs

### acceptanceAndCloseoutFeatures [验收与收口]

- feature/numeric-conformance-delivery: done: Numeric/Math/Binary 的正式C ABI、Native/WASM、六target、426路matrix、ASAN/UBSAN/LSan、0.2.0聚合包、fresh consumer、版本同步与add-only baseline全部形成真实exit 0证据; type=code; files=tests/modules/ofstd/matrix.manifest.json,tests/modules/ofstd/vectors/numeric.json,tests/modules/ofstd/vectors/math.json,tests/modules/ofstd/vectors/binary.json,scripts/release/module-profiles.mjs; tests=tests/modules/ofstd/check-matrix.mjs,tests/build/check-independent-install.mjs,scripts/release/sanitizerOfstdCpp.mjs
- feature/docs-closeout: done: 已同步字段级规格、Architecture、开发路由、0.2.0 baseline和版本验收；只解锁Plan 0026，BigInteger仍需RFC且Decimal不进入当前路线; type=doc; files=docs/_tooling/plan/0025-ofstd-v0-2-0-numeric-math-binary-plan.md,docs/development/README.md; tests=docs/_tooling/plan/0025-ofstd-v0-2-0-numeric-math-binary-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### numericFieldAudits [Numeric 字段审计]

- test/version-acceptance: pass: Plan指定matrix命令exit 0且完整运行426/426；fresh `@openfsn/ofstd@0.2.0` 同时执行Foundation及Numeric/Math/Binary Native/WASM；301生成物、23 package与18 consumer manifest版本同步、ASAN/UBSAN/LSan、`ci:tooling` 16阶段和v0.1.0→v0.2.0 add-only diff均通过。Composer/Maven CLI不可用仅影响可选归档工具，真实PHP/Java runtime matrix已通过; tests=tests/modules/ofstd/check-matrix.mjs,tests/build/check-independent-install.mjs,scripts/release/sanitizerOfstdCpp.mjs,scripts/release/diff-baseline.mjs; covers=policy/v010-hard-prerequisite,policy/v02-rfc-before-red,policy/numeric-payload-canonical,policy/checked-no-truncation,policy/math-v02-exact-unary,policy/sdk-convenience-zero-semantics,policy/version-evidence-ceiling; reviewed=Codex-main; datetime=2026-08-15T00:25:00+08:00
- test/generated-delivery-static-red-green: pass: 已保存的有效RED exit 1确认Numeric/Math/Binary缺registration/generated artifact；唯一Generator串行GREEN为Numeric 8/8、direct-status 22/22、registry manifest pass、10 modules/296 artifacts及artifact static pass，两份相关SPEC diagnose valid，最终独立审计P0/P1/P2=0。证据只覆盖generated artifact static与direct Core binding，不证明Native/WASM、多实例、六SDK runtime、matrix、sanitizer、package或v0.2完成; tests=tests/executable-contracts/checkOfstdNumericArtifacts.mjs,tests/generator/directStatusCoreBinding.test.mjs,scripts/quality/check-error-registry.mjs; covers=policy/parameterized-numeric-abi,policy/parameterized-binary-abi,policy/shared-scalar-enum-lowering,policy/multi-out-contract-projection,policy/shared-core-integrator-only,policy/unit-error-range-closure,policy/version-evidence-ceiling; reviewed=Codex-main+generated-delivery-final-audit; datetime=2026-08-14T22:06:30+08:00
- test/binary-core-focused-red-green: pass: 首次exit 1因测试C4189且作废；有效RED exit 1前7阶段通过并只缺两份Core，GREEN exit 0为16/16、normal 1061/0 allocations=0、hook 34/0，四测试未漂移且独立终审P0/P1/P2=0；只关闭Core focused; tests=tests/ofstd/check-binary-core.mjs,tests/ofstd/native/binary_core_test.cpp,tests/ofstd/native/binary_core_oracle.h,tests/ofstd/native/binary_core_test_support.h; covers=policy/parameterized-binary-abi,policy/checked-no-truncation,policy/sdk-convenience-zero-semantics,policy/version-evidence-ceiling; reviewed=Codex-main+numeric_contract_audit; datetime=2026-08-14T20:31:48+08:00
- test/binary-contract-red-green: pass: 两次oracle失败1/7与4/4无效并排除；有效RED exit 1为5/3且唯一缺DSL/IR/IDL，Compiler exit 0发射后GREEN 8/8，canonical DSL SHA-256为6696973b708dc9a4a0d0b6335c86b0b433b8134dc196bd450dbbc99f50fd4681，独立终审P0/P1/P2=0；只解锁Core RED; tests=tests/ofstd/check-binary-contract.mjs; covers=policy/parameterized-binary-abi,policy/multi-out-contract-projection,policy/checked-no-truncation,policy/sdk-convenience-zero-semantics,policy/version-evidence-ceiling; reviewed=Codex-main+numeric_contract_audit; datetime=2026-08-14T19:28:20+08:00
- test/binary-field-spec-recheck: pass: 修后独立复核P0=0/P1=0/P2=0，确认local tag/primitive owner、frame subtraction-first、地址区间fail-closed及claim ceiling均闭环；只解锁契约RED; covers=policy/parameterized-binary-abi,policy/multi-out-contract-projection,policy/checked-no-truncation,policy/sdk-convenience-zero-semantics,policy/version-evidence-ceiling; reviewed=numeric_contract_audit; datetime=2026-08-14T18:49:24+08:00
- test/binary-field-spec-independent-audit: fail: 独立审计P0=0/P1=3/P2=1；受管槽位、primitive唯一owner、frame no-wrap与地址区间UB规则已成组修正但尚待复核，契约RED继续blocked; covers=policy/parameterized-binary-abi,policy/multi-out-contract-projection,policy/checked-no-truncation,policy/sdk-convenience-zero-semantics,policy/version-evidence-ceiling; reviewed=numeric_contract_audit; datetime=2026-08-14T18:45:30+08:00
- test/binary-field-spec-independent-review: pending: Binary字段级受管SPEC已形成，冻结本地Type/ByteOrder、五方法、wire/framing、错误优先级、借用/overlap、source/generated ownership、全链关联与negative/sanitizer矩阵；等待未参与起草者findings-first复核，P0/P1/P2清零前不得建立契约RED; covers=policy/parameterized-binary-abi,policy/multi-out-contract-projection,policy/checked-no-truncation,policy/sdk-convenience-zero-semantics,policy/version-evidence-ceiling; reviewed=pending; datetime=2026-08-14T18:32:49+08:00
- test/math-core-focused-red-green: pass: 原始有效Core RED为exit 1、pass 5/fail 1且唯一缺`cpp/core/math/math_core.h/.cpp`；首轮实现focused 14/14、normal 473/0、hook 48/0。独立审计发现合法输入受控postcondition失败错误分类不正确且无可达回归；审计驱动新增mode3并统一修复，未保存该修复前现场RED，不补称RED chronology。最终focused exit 0且14/14、normal 473/0、hook 55/0；最新未参与实现终审P0=0/P1=0/P2=0，确认`kInternal(-999)`、`FE_UPWARD`恢复、sentinel不写、`commit_count=0`及私有hook在public/no-macro binary不可见。正式clang/WASM/C ABI/full CI未验证; tests=tests/ofstd/check-math-core.mjs,tests/ofstd/native/math_core_test.cpp; covers=policy/math-v02-exact-unary,policy/math-negative-matrix,policy/version-evidence-ceiling; reviewed=Codex-main+numeric_contract_audit; datetime=2026-08-14T18:21:18+08:00
- test/math-contract-red-green: pass: 历史有效RED为exit 1、9 tests中前5项fixture/self-test pass且后4项fail，唯一共同根因是Math DSL/IR/IDL缺失；实现后Compiler单source exit 0、focused 9/9 exit 0。IR/IDL只接受Compiler从DSL发射的结果；未参与实现的最终审计P0=0/P1=0/P2=0。本证据只关闭契约层并解锁Core RED，不证明Core、Binary、registry、实际C header或正式交付; tests=tests/ofstd/check-math-contract.mjs; covers=policy/math-v02-exact-unary,policy/math-negative-matrix,policy/version-evidence-ceiling; reviewed=numeric_contract_audit; datetime=2026-08-14T17:42:16+08:00
- test/math-field-spec-recheck: pass: 未参与修改者复审确认受管build profile、三层negative矩阵与治理时序三项P1均已关闭，P0=0/P1=0/P2=0；只解锁Math契约RED，不证明契约GREEN、Core、Binary、registry或正式交付; covers=policy/math-v02-exact-unary,policy/math-negative-matrix,policy/version-evidence-ceiling; reviewed=numeric_contract_audit; datetime=2026-08-14T17:19:26+08:00
- test/math-field-spec-independent-audit: fail: 独立审计P0=0/P1=3/P2=0；P1为0ULP缺少受管build前提、缺少可执行negative矩阵、治理时序提前解锁contract RED。Plan与SPEC已同步整改但尚未复审，不得记录pass或解锁RED; covers=policy/math-v02-exact-unary,policy/math-negative-matrix,policy/version-evidence-ceiling; reviewed=numeric_contract_audit; datetime=2026-08-14T17:14:23+08:00
- test/numeric-core-focused-red-green: pass: 有效初始RED为exit 1、pass 5/fail 1且仅缺`numeric_core.h/.cpp`；实现首轮2441 checks有20项shortest失败并成组修复到2441/0；独立审计新增MIN%-1共12项及f64 ±1e-324/±2e-324共8项回归后，有效RED为2526/20，修后MSVC为2526/0。clang 23 strict focused首次因clang-cl误走MS pragma分支exit 1，分支修正后以`-ffp-contract=off -frounding-math -Werror`得到2526/0，MSVC复跑仍2526/0。独立终审P0/P1=0、P2=2；P2为fenv故障注入/INTERNAL与正式Native/WASM strict FP build gate，归属numeric-conformance并阻断v0.2验收，不阻断本Core代码批次done。本记录不证明实际C ABI/header、六SDK、正式Native/WASM或v0.2完成; tests=tests/ofstd/check-numeric-core.mjs,tests/ofstd/native/numeric_core_test.cpp; covers=policy/numeric-payload-canonical,policy/checked-no-truncation,policy/locale-free-format,policy/version-evidence-ceiling; reviewed=Codex-main+numeric-core-independent-final; datetime=2026-08-14T16:52:11+08:00
- test/numeric-contract-green: pass: 历史保存的RED为8项中1 pass/7 fail、exit 1且唯一根因是DSL/IR/IDL三制品缺失；live GREEN为8/8、exit 0，证明DSL→IR→IDL可重建及Generator-context的context-first签名、`ofsn_numeric_type_t`符号模型与signed 32-bit carrier模型。该RED不是本次文档同步现场重跑；尚无实际ofsn_numeric.h/typedef渲染编译、Core、正式六SDK或交付证据; tests=tests/ofstd/check-numeric-contract.mjs; covers=policy/v02-rfc-before-red,policy/parameterized-numeric-abi,policy/shared-scalar-enum-lowering,policy/multi-out-contract-projection,policy/direct-string-carrier,policy/no-new-errors-or-value-system,policy/version-evidence-ceiling; reviewed=numeric_contract_audit; datetime=2026-08-14T15:39:56+08:00
- test/resource-handle-lifetime-current: pass: resource owner lifetime、dependent、失败重试、VIR-021及六SDK lifecycle的当前实现已通过对应focused、fresh full CI与独立终审；隔离snapshot仍仅为补偿证据; tests=tests/generator/resourceLifecycleLowering.test.mjs,tests/generator/resourceLifecycleRuntime.test.mjs,tests/generator/resourceLifecycleSixTargetContract.test.mjs,tests/generator/resourceLifecycleSixTargetRuntime.test.mjs,tests/compiler/resourceThreadSafeDeferral.test.mjs; covers=policy/resource-lifetime-rfc-before-green,policy/lifecycle-red-evidence-ceiling,policy/version-evidence-ceiling; reviewed=lifecycle_final_audit; datetime=2026-08-14T15:01:20+08:00
- test/direct-string-carrier-current: pass: direct string与shared typed-buffer lowering已通过真实六端、PHP length guard、统一生成、fresh full CI与独立终审；不覆盖Numeric Core、正式注册或交付; tests=tests/generator/directStringCarrier.test.mjs,tests/generator/directStringSixTargetRuntime.test.mjs,tests/generator/directStringRealRuntimeContract.test.mjs,tests/generator/resourceLifecycleLowering.test.mjs; covers=policy/direct-string-carrier,policy/resource-lifetime-rfc-before-green,policy/version-evidence-ceiling; reviewed=lifecycle_final_audit; datetime=2026-08-14T15:01:19+08:00
- test/resource-lifecycle-final-evidence-short-review: pass: lifecycle_final_audit对fresh CI与最终治理证据完成findings-first复核，P0/P1/P2均为零；确认lifecycle/direct-string done且只解锁Numeric contract公共RED，不扩大为Numeric实现或v0.2验收; covers=policy/resource-lifetime-rfc-before-green,policy/lifecycle-red-evidence-ceiling,policy/version-evidence-ceiling; reviewed=lifecycle_final_audit; datetime=2026-08-14T14:54:34+08:00
- test/php-legacy-length-guard: pass: sharedTypedBuffer有效RED为13/16 exit 1；三个legacy helper统一9处PHP_INT_MAX guard后16/16 exit 0，统一emit为7模块182产物、check:generator exit 0且focused 47/47; covers=policy/direct-string-carrier,policy/lifecycle-red-evidence-ceiling,policy/version-evidence-ceiling; reviewed=Codex-main; datetime=2026-08-14T14:49:22+08:00
- test/resource-lifecycle-fresh-full-ci: pass: 修后fresh full CI 24 stages exit 0、1035.0s，覆盖真实WASM、Chromium、Native、matrix 450/450、build:node:all 508.2s与Node delivery; covers=policy/resource-lifetime-rfc-before-green,policy/direct-string-carrier,policy/version-evidence-ceiling; reviewed=Codex-main; datetime=2026-08-14T14:49:21+08:00
- test/resource-lifecycle-governance-short-review: pass: 独立代码终审P0/P1/P2均为零，关闭实现审计门禁；最终证据短复核另行记录且任何新finding须重开，不得据此声称Numeric已有RED或实现; covers=policy/resource-lifetime-rfc-before-green,policy/lifecycle-red-evidence-ceiling,policy/version-evidence-ceiling; reviewed=Codex-main+independent-code-final; datetime=2026-08-14T14:49:20+08:00
- test/resource-finalizer-red-green: pass: retry finalizer测试先得static 18/19与runtime 5/6 exit 1，仅PHP global Throwable/fatal失败；一行转义修后19/19、6/6，PHP silent且owner retry reclaim计数通过; covers=policy/resource-lifetime-rfc-before-green,policy/lifecycle-red-evidence-ceiling,policy/version-evidence-ceiling; reviewed=Codex-main; datetime=2026-08-14T14:03:02+08:00
- test/resource-lifecycle-isolated-replay: pass: `stash@{0}` `c35b0414`加untracked parent `400a3426`的pre-lifecycle snapshot仅overlay公共测试：lowering 14/17 exit 1（三项纯protected失败）、real WASM 0/1 exit 1（缺ParentSession facade）、六SDK contract 2/19 exit 1（17项protected失败）、six-target runtime 0/6 exit 1（C++ owner public destroy缺失共同编译阻断，仅算protected compile RED）；live依次17/17、1/1、19/19、6/6。该事后replay是可复现补偿证据，不是原始terminal chronology; covers=policy/lifecycle-red-evidence-ceiling,policy/resource-lifetime-rfc-before-green,policy/version-evidence-ceiling; reviewed=Codex-main; datetime=2026-08-14T14:03:01+08:00
- test/rfc0015-approval: pass: 维护者在本任务中明确批准 RFC-0015 并允许标记 accepted；RFC、索引、Plan 0025/0029 状态已同步，只解除protected lifecycle实施门禁，不证明GREEN或版本验收; covers=policy/resource-lifetime-rfc-before-green,policy/direct-string-carrier,policy/version-evidence-ceiling; reviewed=owner+Codex-main; datetime=2026-08-14T10:17:08+08:00
- test/direct-string-shared-lowering-nonprotected: pass: 治理baseline `f1661be6` 上正式AIAudit pass，blocking=0、changed warnings=25、pre-existing warnings=3（warnings非零）；ci:tooling 16/16、focused 38/38、Windows generated-six 6/6、WSL POSIX 5/5、统一生成/check覆盖7模块182产物。结论只验收nonprotected direct-string/shared lowering与generated-SDK test-fixture集成，不覆盖RFC-0015 protected lifecycle、产品matrix、Numeric/Math/Binary或v0.2 release；整批实现仍未提交; covers=policy/direct-string-carrier,policy/resource-lifetime-rfc-before-green,policy/version-evidence-ceiling; reviewed=Codex-main+independent-aiaudit-runner; datetime=2026-08-14T10:04:37+08:00
- test/resource-lifetime-rfc-gate: blocked: 全局独立审计确认owner-first UAF、orphan泄漏与无限raw destroy/有界回收契约矛盾；RFC-0015已proposed，protected change等待维护者批准; covers=policy/resource-lifetime-rfc-before-green,policy/direct-string-carrier,policy/version-evidence-ceiling; reviewed=Codex-main+fresh-audit; datetime=2026-08-14T02:29:08+08:00
- test/numeric-field-contract-final-audit: pass: 第三轮独立审计P0/P1为零，五项非阻塞P2已全部修正；只放行direct-string共享RED，不证明实现完成; covers=policy/v02-rfc-before-red,policy/parameterized-numeric-abi,policy/direct-string-carrier,policy/numeric-payload-canonical,policy/locale-free-format,policy/version-evidence-ceiling; reviewed=Codex-main+fresh-audit; datetime=2026-08-13T22:24:08+08:00
- test/numeric-field-contract-second-audit: fail: 第二轮独立审计P0为零但仍有五组P1，已成组修正并等待短复审；未开始代码RED; covers=policy/v02-rfc-before-red,policy/parameterized-numeric-abi,policy/direct-string-carrier,policy/numeric-payload-canonical,policy/locale-free-format,policy/version-evidence-ceiling; reviewed=Codex-main+fresh-audit; datetime=2026-08-13T22:20:00+08:00

### priorAcceptance [既有验收]

- test/numeric-type-expansion-final-audit: pass: 三轮RED→GREEN及最终独立复审P0/P1=0；ci:fast和Generator check通过；证据不含Numeric Core或全SDK二进制运行; tests=tests/compiler/typeRegistry.test.mjs,tests/compiler/compileDsl.test.mjs,tests/generator/scalarAbiLowering.test.mjs,tests/generator/scalarArtifactLowering.test.mjs,tests/generator/scalarMixedBridgeLowering.test.mjs,tests/generator/scalarResourceAndAcquisition.test.mjs; covers=policy/type-add-only-full-names,policy/shared-scalar-enum-lowering,policy/multi-out-contract-projection,policy/version-evidence-ceiling; reviewed=Codex-main+fresh-audit; datetime=2026-08-13T21:28:31+08:00
- test/contract-spec-sync-audit: pass: 八份字段SPEC有效，独立修后审计P0/P1为零; covers=policy/v02-rfc-before-red,policy/shared-scalar-enum-lowering,policy/multi-out-contract-projection; reviewed=Codex-main+fresh-audit; datetime=2026-08-13T18:04:31+08:00
- test/rfc0014-approval: pass: 维护者在本任务中明确批准 RFC-0014 并允许标记 accepted；RFC、索引和 Plan 已同步，字段级 SPEC 与实现仍按后续门禁分离; covers=policy/v02-rfc-before-red; reviewed=owner+Codex-main; datetime=2026-08-13T16:36:07+08:00
- test/v010-prerequisite: pass: Plan 0024 已在 main@b7e00c7b 完成 accepted closeout，Native/WASM、六 SDK、48 路 matrix、package/fresh consumer 与 0.1.0 release gate 均有真实通过证据; covers=policy/v010-hard-prerequisite; reviewed=Codex-main+Plan-0024-independent-audit; datetime=2026-08-13T15:48:12+08:00
- test/plan-detail-audit: fail: 初审发现v0.2治理与lowering阻塞，后续已由RFC-0014、字段SPEC和独立复审关闭; covers=policy/v02-rfc-before-red,policy/shared-scalar-enum-lowering,policy/version-evidence-ceiling; reviewed=Codex-main+fresh-audit; datetime=2026-08-13T15:20:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

completed；Plan 0025 的 Numeric、Math、Binary 契约、Core、生成、双轨、六 target、matrix、sanitizer、package、fresh consumer、版本同步与 add-only baseline 已闭环。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

进入 Plan 0026 v0.3.0 Memory、Buffer、Text 与 Encoding；继续禁止提前进入 v0.4 或迁移普通 OFSL 模块。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Numeric、Math与Binary以同一DSL→IR→IDL→Generator→C ABI→Core→SDK链路完成：统一生成301项，六target matrix 426/426，sanitizer clean，聚合包与fresh install通过，版本同步覆盖23个package和18个consumer manifest，Foundation composition相对0.1.0为add-only。证据只关闭v0.2.0，不代表后续版本或OFSTD v1.0.0完成。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.37 | 2026-08-15 | 闭合双轨、六target、matrix、sanitizer、0.2.0 package/fresh consumer与add-only baseline；Plan 0025完成并解锁Plan 0026。
- 1.36 | 2026-08-14 | generated RED→GREEN、终审0；解锁conformance。
- 1.35 | 2026-08-14 | Binary Core闭环；解锁生成RED。
- 1.34 | 2026-08-14 | Binary契约闭环；解锁Core。
- 1.33 | 2026-08-14 | Binary字段复核清零。
- 1.32 | 2026-08-14 | 修正Binary P1/P2；待复核。
- 1.31 | 2026-08-14 | Binary字段SPEC；待复核。
- 1.30 | 2026-08-14 | Math Core闭环；解锁Binary SPEC。
- 1.29 | 2026-08-14 | Math契约闭环；解锁Core。
- 1.28 | 2026-08-14 | Math字段复审清零。
- 1.27 | 2026-08-14 | Math字段P1整改。
- 1.26 | 2026-08-14 | 冻结Math字段SPEC。
- 1.25 | 2026-08-14 | Numeric Core闭环。
- 1.24 | 2026-08-14 | Numeric契约8/8；解锁Core。
- 1.23 | 2026-08-14 | 绑定lifecycle/direct-string验收。
- 1.22 | 2026-08-14 | lifecycle终审0；解锁Numeric契约。
- 1.21 | 2026-08-14 | lifecycle/direct-string终验；解锁Numeric。
- 1.20 | 2026-08-14 | 修正pending-closeout；锁Numeric。
- 1.19 | 2026-08-14 | 误标解锁。
- 1.18 | 2026-08-14 | RFC-0015 accepted。
- 1.17 | 2026-08-14 | nonprotected pass；基线f1661be6，锁不变。
- 1.16 | 2026-08-14 | nonprotected预验收；AIAudit待定。
- 1.15 | 2026-08-14 | lifecycle冲突触发RFC-0015 proposed与lowering冻结。
- 1.14 | 2026-08-13 | Numeric字段审计0；修P2并放行direct-string RED。
- 1.13 | 2026-08-13 | 修正contract/Core分层与二审项。
- 1.12 | 2026-08-13 | 修正Numeric语义、carrier与并发边界。
- 1.11 | 2026-08-13 | 补Numeric字段SPEC/wrong-unit分层；RED待审。
- 1.10 | 2026-08-13 | type expansion复审；解锁Numeric契约RED。
- 1.9 | 2026-08-13 | 字段SPEC复审0；解锁type-closure RED。
- 1.8 | 2026-08-13 | 修正framing与canonical carrier。
- 1.7 | 2026-08-13 | 增contract-spec-sync矩阵；冻结多out。
- 1.6 | 2026-08-13 | RFC-0014获维护者批准；解锁字段SPEC与复核。
- 1.5 | 2026-08-13 | v0.1前置锁pass；闭合RFC-0014治理绑定。
- 1.4 | 2026-08-13 | RFC-0014项blocked；冻结unit错误段。
- 1.3 | 2026-08-13 | 创建RFC-0014并阻塞批准前实现。
- 1.2 | 2026-08-13 | v0.1后fresh审计形成v0.2候选。
- 1.1 | 2026-08-12 | 冻结三unit、context与Integrator边界。
- 1.0 | 2026-08-12 | 冻结v0.2类型/ABI/跨语言语义、ownership与验收出口。
