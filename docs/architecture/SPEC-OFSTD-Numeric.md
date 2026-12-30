---
id: ofsl-spec-ofstd-numeric
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: active
module: ofstd
version: "1.6"
datetime: "2026-08-15T00:25:00+08:00"
---

# title [OFSTD Numeric 字段级契约]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本文是 Plan 0025/v0.2 `numeric` 普通契约单元的字段级语义真源，冻结参数化 C ABI、raw payload、转换、运算、比较、解析与格式化规则；公开声明仍只从 `.ofsl.ts` 生成。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级计划 |
| `overview` | 目的、背景、读者与边界 |
| `scope` | Numeric 的覆盖范围与非目标 |
| `requirements` | 可独立验证的契约出口 |
| `principles` | SSOT、枚举、签名、payload 与全部行为规则 |
| `structuredRules` | 可执行硬约束 |
| `featureList` | 契约交付项 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前阶段和证据上限 |
| `versionHistory` | 文档修订记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSTD v0.2.0 Numeric、Math 与 Binary 计划](../_tooling/plan/0025-ofstd-v0-2-0-numeric-math-binary-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

把 RFC-0014 已批准但 Plan 0025 仍以候选形式描述的 Numeric 语义收敛为可生成、可测试且跨宿主唯一的字段级规则，避免 Core、Generator 或 SDK 各自猜测枚举编号、提升、解析、格式化和 raw payload 约束。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`feature/numeric-type-expansion` 已闭合 fixed scalar、named enum 和显式 out 的共享 lowering。独立预检随后发现三项必须在代码 RED 前一次性冻结的关联缺口：普通数值常量没有 DSL owner、部分候选输入名会与机械 `out_<name>` 冲突、wrong-unit context 缺少分层后的可执行边界。本文关闭这些设计歧义，但不把文档状态升级为 Core、双轨或 SDK 交付完成。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

Numeric 契约、Compiler/Generator、C API、C++ Core、Native/WASM、六 target SDK、向量与验收维护者。实现者必须从本文得到唯一的编号、签名、有效域、错误和测试边界，不得在 target 侧补语义。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文只定义 `numeric` unit。Math 超越函数、Binary byte order/framing、owning Buffer、Text/Encoding、BigInteger、Decimal、动态 Value/JSON、locale、外部依赖和普通 OFSL 模块迁移均不在范围内。本文不新增 `ofstd_*` ABI、全局错误、PAL 公共面、DSL intrinsic 或 source×target 函数族。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

本文覆盖 `numeric` unit 的参数化类型、转换、运算、比较、解析和格式化。Math、Binary、owning Buffer、Text/Encoding、BigInteger、Decimal、动态 Value/JSON、locale 和普通模块迁移均不在本规格范围内。

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] `.ofsl.ts`、IR、IDL 与 Generator-context C ABI model 已逐字段匹配本规格；尚无实际 C header/typedef 渲染编译。
- [x] 契约 GREEN 已覆盖 enum、七方法、参数方向、context-first C 签名模型、direct-string carrier、enum-only 常量、raw carrier 形态和禁止旁路。
- [x] payload、转换、算术、比较、signed-zero、parse/format 已通过独立 oracle 的公共行为 RED→GREEN；MSVC 与 clang 23 strict focused 均为 2526/0。
- [x] Numeric 契约、Core、生成 C ABI、Native/WASM、六 target runtime、matrix、strict FP 与 sanitizer 已闭环；原 Core 终审两项 P2 已由正式 conformance 关闭。

## principles [Numeric 契约细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### ssotOwnership [SSOT 分工]

| 事项 | 唯一 owner | 机械派生面 |
|---|---|---|
| 公开 enum、方法、参数名与方向 | `ofsl/dsl/modules/numeric/numeric.ofsl.ts` | IR、IDL、C 头、C glue、六 target SDK |
| primitive 位宽、符号、floating 类别与 C carrier | `scripts/compiler/lib/type-registry.mjs` | primitive projection、Schema closure、Core/测试内部边界事实 |
| 字段级行为与有效域 | 本文 | Core 向量、负例、文档和验收 oracle |
| 可观察实现语义 | `cpp/core/numeric/**` | 唯一 C API 后端；SDK 不重算 |

v0.2 的公开常量只允许三个 Numeric DSL `const enum` 的机械投影。整数范围、IEEE-754 属性和格式化上限可以由 Core/测试从 primitive descriptor 与固定 IEEE 规则计算，但不得成为 C/SDK 公开常量；当前 DSL 没有普通数值常量声明，RFC-0014 也只批准 enum 常量，因此本版不发布 `OFSN_NUMERIC_<TYPE>_MIN/MAX`、浮点属性或 `OFSN_NUMERIC_PRECISION_SHORTEST`。

### nonGoals [非目标]

| 非目标 | 拒绝原因 |
|---|---|
| `ofsn_numeric_from_int64_to_float32` 等函数族 | 破坏参数化 ABI，并导致组合爆炸 |
| `ofsn_numeric_payload_t`、C union/struct 或 JSON payload | 为同一 raw bits 建第二类型系统 |
| target 侧带数值语义的转换、提升、运算、比较、解析、格式化或重新编码 | 复制 Core 语义并造成跨语言漂移；Generator 机械 bit-cast 不属于此禁令 |
| 任意精度、十进制和非有限公开值 | 未获 RFC 准入，且不属于 v0.2 固定类型闭集 |
| 运行时识别错误 unit、伪造或悬空 context | C 类型与生成 SDK 阻止错误 unit；显式 cast、伪造和 use-after-destroy 均是调用方违反 C 契约，不新增跨 unit magic/tag |

### enumContract [枚举与编号]

三个 enum 必须由 Numeric DSL 使用 `export const enum` 明确声明，编号从 1 连续且发布后 only-add：

| enum | 成员与固定编号 | 有效方法 |
|---|---|---|
| `Type` | `INT8=1`、`UINT8=2`、`INT16=3`、`UINT16=4`、`INT32=5`、`UINT32=6`、`INT64=7`、`UINT64=8`、`FLOAT32=9`、`FLOAT64=10` | 全部方法 |
| `Operation` | `ADD=1`、`SUBTRACT=2`、`MULTIPLY=3`、`DIVIDE=4`、`MODULO=5`、`NEGATE=6`、`ABSOLUTE=7`、`MINIMUM=8`、`MAXIMUM=9` | `unary` 只接受 6–7；`binary` 只接受 1–5、8–9 |
| `Notation` | `SHORTEST=1`、`FIXED=2`、`SCIENTIFIC=3` | `format` |

任何未知 enum 输入返回 `OFSN_ERR_INVALID_ARG`；Core 若产生未知 enum 输出，由 glue 返回 `OFSN_ERR_INTERNAL` 且不得写出部分结果。

### methodContract [方法与精确投影]

Numeric DSL 必须声明下列七个方法。表中 C ABI 省略 Generator 固定插入的 `ofsn_numeric_t* ctx`，`string` 自动投影为 pointer+length，返回 `string` 自动投影为两阶段输出。

| DSL 方法 | DSL 参数与方向 | 生成 C 业务参数 |
|---|---|---|
| `convert` | `sourceType: Type, sourcePayload: uint64, targetType: Type, @out payload: uint64 -> void` | `source_type, source_payload, target_type, uint64_t* out_payload` |
| `parse` | `text: string, targetType: Type, radix: uint32, @out payload: uint64 -> void` | `text, text_len, target_type, radix, uint64_t* out_payload` |
| `format` | `type: Type, payload: uint64, radix: uint32, notation: Notation, precision: uint32 -> string` | `type, payload, radix, notation, precision, out_buf, out_cap, out_len` |
| `unary` | `operation: Operation, type: Type, valuePayload: uint64, @out payload: uint64 -> void` | `operation, type, value_payload, uint64_t* out_payload` |
| `binary` | `operation: Operation, leftType: Type, leftPayload: uint64, rightType: Type, rightPayload: uint64, @out type: Type, @out payload: uint64 -> void` | `operation, left_type, left_payload, right_type, right_payload, ofsn_numeric_type_t* out_type, uint64_t* out_payload` |
| `compare` | `leftType: Type, leftPayload: uint64, rightType: Type, rightPayload: uint64, @out order: int32 -> void` | `left_type, left_payload, right_type, right_payload, int32_t* out_order` |
| `clamp` | `type: Type, valuePayload: uint64, minimumPayload: uint64, maximumPayload: uint64, @out payload: uint64 -> void` | `type, value_payload, minimum_payload, maximum_payload, uint64_t* out_payload` |

`valuePayload` 是为避免输入 `payload` 与机械 `out_payload` 同名而冻结的公开字段名；不得增加 C 名覆盖机制。所有 explicit out 一次性 NULL 检查、局部暂存并仅在 `OFSN_OK` 后按声明顺序提交。

`parse` 的 direct `string` 输入由共享 Generator 发射为 `const char* text, uint64_t text_len`；`format` 的 UTF-8/ASCII 输出使用既有 `uint8_t* out_buf` 两阶段 buffer，Numeric 未建立私有 string bridge。实际 `ofsn_numeric.h`、typedef/常量、C glue、Native/WASM 与六 target 均由 Generator/受管构建产生并已进入 v0.2.0 matrix。

### payloadContract [raw payload 不变量]

| `Type` | `uint64` payload canonical 规则 |
|---|---|
| 有符号整数 | 以对应位宽的二进制补码表示；窄于 64 位时高位必须是符号位的规范扩展 |
| 无符号整数 | 值占低位；窄于 64 位时高位必须全 0 |
| `FLOAT32` | 低 32 位是 IEEE-754 binary32 bits，高 32 位必须全 0，解码值必须有限 |
| `FLOAT64` | 全 64 位是 IEEE-754 binary64 bits，解码值必须有限 |

`+0` 与 `-0` 的浮点 payload 均合法且 raw bits 保留；比较时二者相等。任何 dirty high bits、NaN、Infinity、unknown type 或非 canonical integer payload 返回 `OFSN_ERR_INVALID_ARG`。

### conversionContract [严格转换]

| 来源→目标 | 成功条件 |
|---|---|
| integer→integer | 数学整数落入目标完整范围 |
| integer→float | 目标有限且往返到原整数完全相等，不允许精度丢失 |
| `FLOAT32`→`FLOAT64` | 精确扩展并保留零的符号 |
| `FLOAT64`→`FLOAT32` | 目标有限且扩回 binary64 后与原值数值及零符号完全相等 |
| float→integer | 值为整数、目标可表示且转换不丢失 |
| 同类型 | payload 已 canonical 时按位返回 |

不满足条件统一返回 `OFSN_ERR_INVALID_ARG`，不得截断、饱和、wrap 或依赖宿主 cast 的实现定义行为。

### promotionAndArithmetic [提升与 checked arithmetic]

整数二元提升选择能覆盖两个**输入类型完整值域**的最窄固定整数类型：同符号取较宽；signed+unsigned 取位宽严格大于 unsigned 位宽且不小于 signed 位宽的最窄 signed 类型；不存在时拒绝。由此 `INT8+UINT8→INT16`、`INT16+UINT16→INT32`、`INT32+UINT32→INT64`，任何 `UINT64+signed` 均无公共整数类型。

浮点提升规则固定为：两个浮点取较宽；`FLOAT32` 只可与 `INT8/UINT8/INT16/UINT16` 提升为 `FLOAT32`；`FLOAT64` 只可与至多 32 位整数提升为 `FLOAT64`；其它 mixed float/integer 因完整值域不能精确承载而拒绝。`binary` 返回的 `out_type` 必须是该唯一提升结果。该提升表只服务 arithmetic/min/max，不限制 `compare` 的精确异类型比较域。

| 操作 | 有效类型与语义 |
|---|---|
| `ADD/SUBTRACT/MULTIPLY` | integer 和 float；先按提升表精确转换，结果必须落入结果类型且有限 |
| `DIVIDE` | integer 向零截断；float 按结果精度执行；除零、`MIN/-1` 和非有限结果拒绝 |
| `MODULO` | 仅 integer；商向零截断，余数与 dividend 同号；除零和溢出拒绝 |
| `MINIMUM/MAXIMUM` | 按提升表精确转换后比较；浮点 `-0` 与 `+0` 相等时保留左操作数 raw zero bits |
| `NEGATE/ABSOLUTE` | 仅 signed integer 或 float；unsigned、signed MIN 溢出或非有限结果拒绝 |

数学结果超出有限目标域、除零、parse overflow 或公共 domain/range 失败统一映射 `OFSN_ERR_INVALID_ARG`。只有实现已经判定应成功却在提交前违反 postcondition，或进入不可达/未知异常兜底时才映射 `OFSN_ERR_INTERNAL`；Core 不得因为先计算出 Infinity 而把可预判的 overflow 改报 `INTERNAL`。

浮点运算固定 IEEE-754 binary32/binary64 与 roundTiesToEven；Native 构建必须静态断言 `float`/`double` 的 radix、精度、指数和 IEC 559 属性满足目标模型，不满足即构建失败。Native Core 不得依赖调用方 rounding mode，必须在每次浮点操作中建立并恢复 round-to-nearest 环境；WASM 使用受管工具链的固定 round-to-nearest profile，不要求修改不可用的 fenv。两轨构建都禁用 fast-math、隐式 FMA contraction 和 excess precision，并运行同一 signed-zero 与边界向量。

| 浮点结果 | raw zero bits 规则 |
|---|---|
| `NEGATE` | 翻转 sign bit，包括 `+0↔-0` |
| `ABSOLUTE` | 清除 sign bit，包括 `-0→+0` |
| `ADD` 精确为零 | 仅 `-0 + -0` 得 `-0`，其它得 `+0` |
| `SUBTRACT` 精确为零 | 仅 `-0 - +0` 得 `-0`，其它得 `+0` |
| `MULTIPLY/DIVIDE` 为零或下溢为零 | sign 是两输入 sign 的异或 |
| `MINIMUM/MAXIMUM` 相等 | 保留左输入 raw bits |

### comparisonAndClamp [比较与限幅]

`compare` 对任意两个 canonical Numeric 值定义带 signed-zero 等价类的 total preorder，且独立于算术提升表，不先转换为 host double：integer/integer 使用精确符号与幅值；float/float 使用 IEEE 有限值；integer/float 通过 float 的 sign/exponent/significand 与整数精确比较。输出闭集仅 `-1/0/1`，`-0` 与 `+0` 相等。

`clamp` 的四个 payload 使用同一个 `Type`；先验证全部 payload，再验证 `minimum <= maximum`，成功返回 `min(max(value, minimum), maximum)`。浮点相等零的选择规则与 `MINIMUM/MAXIMUM` 相同；失败不得写 `out_payload`。

### parseContract [locale-free 解析]

整数 `radix` 必须为 2–36，数字 `0-9A-Z` 大小写等价且每个 digit 值必须小于 radix；只允许可选前导 `-`（仅 signed）、至少一个 digit。禁止 `+`、空白、分隔符、前缀、后缀、小数点和指数；`-0` 归一为整数零。整数输入最多 66 ASCII bytes，解析后必须落入目标范围。

浮点仅允许 `radix=10`，ASCII grammar 固定为 `-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?`。禁止前导 `+`、多余整数前导零、`.5`、`1.`、空白、locale 小数符、`NaN` 和 Infinity。输入最多 128 ASCII bytes，指数最多六位且绝对值不超过 100000；十进制按 IEEE roundTiesToEven 归一到目标精度。所有语法上带负号且数值为零的输入，包括 `-0`、`-0.0` 和 `-0e10`，必须产生 raw `-0`；非零负数下溢为零同样保留负号。溢出为非有限时拒绝。解析不得修改 host locale，不得按输入指数申请成比例内存。

### formatContract [确定性格式化]

| 输入类型 | notation/radix/precision 有效域 | 输出规则 |
|---|---|---|
| integer | 仅 `SHORTEST`、radix 2–36、precision=0 | 小写 digit、无前导零、负数仅一个 `-` |
| `FLOAT32` | radix=10；`SHORTEST` 要求 precision=0；`FIXED/SCIENTIFIC` precision 0–9 | 与 Ryu `f2s` 数值选择等价的唯一 shortest 或 roundTiesToEven 指定位数 |
| `FLOAT64` | radix=10；`SHORTEST` 要求 precision=0；`FIXED/SCIENTIFIC` precision 0–17 | 与 Ryu `d2s` 数值选择等价的唯一 shortest 或 roundTiesToEven 指定位数 |

Shortest 输出必须与本仓 Numeric oracle metadata 固定的 Ryu `f2s`/`d2s` reference profile/revision 逐字节一致，包括 fixed/scientific 切换阈值、十进制点、尾数、指数大小写、符号和位数；metadata 必须显式标注 `Ryu finite profile + Numeric signed-zero override`，不得复用 Canonical JSON 的 `-0 → 0` 规则。本仓同一版本的 oracle vectors 是可执行裁决，禁止宿主 formatter 选择另一种等价最短拼写。`FIXED/SCIENTIFIC` 使用 `.`；scientific 固定一位整数位、小写 `e`、显式指数符号和至少两位指数，尾数进位必须归一。precision 表示小数点后位数；precision=0 不输出小数点，因此浮点负零在 shortest/fixed/scientific 分别输出 `-0`、`-0`、`-0e+00`。两阶段输出遵守既有 probe/BUFFER_TOO_SMALL 合同，禁止读取或修改进程 locale。

Generator SDK 可以机械执行宿主 fixed scalar bits 与 raw `uint64` carrier 之间的无损 bit-cast、宽度检查和 Float32 高位清零；这属于表示转换。SDK 不得执行 convert、promotion、arithmetic、compare、clamp、parse 或 format 语义。

### contextAndThreading [上下文与并发]

`numeric` 是普通 service context，所有七个函数第一参数均为 `ofsn_numeric_t*`；Core 不持有调用输入、out buffer 或全局可变 locale/errno 状态。不同 Numeric 实例可以并发；live DSL 未声明 `attributes.thread_safe=true`，因此同一实例必须由调用方串行。

NULL service context 沿用普通 unit 既有语义，返回 `OFSN_ERR_NOT_INITIALIZED`；业务 out pointer 为 NULL 返回 `OFSN_ERR_NULL_PTR`。错误 unit C 类型由 C 编译器和生成 SDK 拦截；显式 cast、伪造、已销毁或悬空 context 不属于可恢复输入，本版不增加跨 unit magic/tag 或共享私有 context ABI。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/numeric-enum-fixed: Type、Operation、Notation编号必须按本文从1连续发布并only-add，未知输入fail-fast; bind=feature/numeric-contract
- policy/numeric-parameterized-abi: 七个方法及valuePayload/out字段名必须由单一numeric DSL机械生成，禁止函数族、C名覆盖、payload typedef/struct/JSON; bind=feature/numeric-contract
- policy/numeric-payload-canonical: 所有raw uint64 payload必须满足符号扩展、高位清零、IEEE有限值与Float32高位规则；字段SPEC只冻结规则，运行时证明归属Core与全链路一致性; bind=feature/numeric-core,feature/numeric-conformance
- policy/numeric-strict-conversion: 转换必须精确、有限、范围内，禁止截断、饱和、wrap或宿主强制转换丢失; bind=feature/numeric-core
- policy/numeric-promotion-closed: binary的out_type必须由本文唯一完整值域提升表产生，不存在精确公共类型时拒绝; bind=feature/numeric-core
- policy/numeric-compare-exact: compare独立于算术提升表并以符号、幅值与IEEE字段精确比较，signed zero为同一等价类; bind=feature/numeric-core
- policy/numeric-ieee-determinism: Native受控fenv与WASM固定profile必须共同满足binary32/binary64、roundTiesToEven、signed-zero表和禁fast-math/FMA/excess-precision; bind=feature/numeric-core,feature/numeric-conformance
- policy/numeric-parse-format-locale-free: parse/format必须遵守本文ASCII grammar、radix、notation、precision、rounding和负零规则且不访问宿主locale; bind=feature/numeric-core
- policy/numeric-public-constants-enum-only: v0.2只发布Numeric DSL三个const enum的常量，范围、IEEE属性和precision不得成为无DSL owner公开常量; bind=feature/numeric-contract,feature/generator-registration
- policy/numeric-string-carrier: direct string输入必须由共享Generator投影为const char指针加uint64长度，Numeric不得建立私有bridge; bind=feature/direct-string-carrier,feature/numeric-contract
- policy/numeric-context-baseline: NULL ctx返回NOT_INITIALIZED、NULL业务out返回NULL_PTR、同实例调用方串行，错误unit cast或悬空指针属调用方违约且本版不新增magic/tag; bind=feature/numeric-contract,feature/numeric-core
- policy/numeric-evidence-ceiling: 本文、契约snapshot与Core focused GREEN不证明实际C ABI/header、正式Native/WASM、六SDK运行或v0.2版本完成; bind=feature/numeric-contract,feature/numeric-core,feature/numeric-conformance

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/direct-string-carrier: done: 共享Generator已将direct string投影为const char指针+uint64长度并闭合关联验收，Numeric未建立私有bridge; type=code; files=scripts/generator/lib/emit-context.mjs,scripts/generator/lib/emit-context-sdk-input-marshal.mjs,scripts/generator/lib/emit-context-sdk-methods.mjs; tests=tests/generator/directStringCarrier.test.mjs
- feature/numeric-contract: done: 只完成DSL→IR→IDL→Generator-context静态契约，包含`ofsn_numeric_type_t`符号及signed 32-bit carrier模型；尚无实际C header/typedef渲染编译、Core或正式交付; type=code; files=docs/architecture/SPEC-OFSTD-Numeric.md,ofsl/dsl/modules/numeric/numeric.ofsl.ts,ofsl/ir/numeric/numeric.ir.json,ofsl/idl/numeric/numeric.json; tests=tests/ofstd/check-numeric-contract.mjs
- feature/numeric-core: done: 初始公共行为RED exit 1、pass 5/fail 1仅缺Core两文件；shortest成组修复及独立新增MIN%-1、f64极小边界回归后，MSVC与clang 23 strict focused均2526/0，独立终审P0/P1=0且两个P2转交conformance; type=code; files=cpp/core/numeric/numeric_core.h,cpp/core/numeric/numeric_core.cpp; tests=tests/ofstd/check-numeric-core.mjs,tests/ofstd/native/numeric_core_test.cpp
- feature/generator-registration: done: Numeric/Math/Binary已通过唯一registry与共享template group add-only登记并由Generator统一发射301项产物; type=config; files=ofsl/registry/modules.json,ofsl/registry/errors.json,ofsl/registry/sdk-targets.json; tests=tests/executable-contracts/checkOfstdNumericArtifacts.mjs
- feature/numeric-conformance: done: Numeric真实C ABI、Native/WASM strict FP、六target runtime、matrix、package/fresh consumer及sanitizer均通过，原fenv/INTERNAL P2已关闭; type=code; files=tests/modules/ofstd/vectors/numeric.json; tests=tests/modules/ofstd/check-matrix.mjs,scripts/release/sanitizerOfstdCpp.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

### numericContractAcceptance [Numeric 契约验收]

- test/numeric-v020-conformance: pass: Numeric已进入OFSTD 426/426六target matrix、Native/WASM strict profile、ASAN/UBSAN/LSan及0.2.0 fresh package；C ABI/export相对0.1.0 add-only; tests=tests/modules/ofstd/check-matrix.mjs,tests/build/check-independent-install.mjs,scripts/release/sanitizerOfstdCpp.mjs; covers=policy/numeric-payload-canonical,policy/numeric-ieee-determinism,policy/numeric-parse-format-locale-free,policy/numeric-context-baseline,policy/numeric-evidence-ceiling; reviewed=Codex-main; datetime=2026-08-15T00:25:00+08:00
- test/numeric-generated-delivery-static: pass: 唯一Generator的有效RED→GREEN已形成；Numeric artifact为8/8、direct-status共享绑定为22/22，registry manifest、10 modules/296 artifacts与artifact static均通过，最终独立审计P0/P1/P2=0。只证明generated C/SDK artifact静态形态与direct Core binding，不证明Native/WASM或六SDK runtime; tests=tests/executable-contracts/checkOfstdNumericArtifacts.mjs,tests/generator/directStatusCoreBinding.test.mjs; covers=policy/numeric-parameterized-abi,policy/numeric-public-constants-enum-only,policy/numeric-string-carrier,policy/numeric-evidence-ceiling; reviewed=Codex-main+generated-delivery-final-audit; datetime=2026-08-14T22:06:30+08:00
- test/numeric-core-focused-red-green: pass: 有效初始RED为exit 1、pass 5/fail 1且仅缺`numeric_core.h/.cpp`；首轮2441 checks有20项shortest失败并成组修复到2441/0；独立新增MIN%-1共12项与f64 ±1e-324/±2e-324共8项回归后，有效RED为2526/20，修后MSVC为2526/0。clang 23 strict focused首次因clang-cl误走MS pragma分支exit 1，分支修正后以`-ffp-contract=off -frounding-math -Werror`得到2526/0，MSVC复跑仍2526/0。独立终审P0/P1=0、P2=2；P2为fenv故障注入/INTERNAL与正式Native/WASM strict FP build gate，归属numeric-conformance并阻断v0.2验收，不阻断Core代码批次done。本证据不覆盖实际C ABI/header、正式六SDK或版本交付; tests=tests/ofstd/check-numeric-core.mjs,tests/ofstd/native/numeric_core_test.cpp; covers=policy/numeric-payload-canonical,policy/numeric-strict-conversion,policy/numeric-promotion-closed,policy/numeric-compare-exact,policy/numeric-ieee-determinism,policy/numeric-parse-format-locale-free,policy/numeric-context-baseline,policy/numeric-evidence-ceiling; reviewed=Codex-main+numeric-core-independent-final; datetime=2026-08-14T16:52:11+08:00
- test/numeric-contract-green: pass: 历史RED为1/8 pass、7 fail、exit 1且仅三制品缺失；live为8/8、exit 0，复核P0/P1/P2=0。RED非本轮重跑；只证明静态Generator-context及C ABI符号/signed 32-bit carrier模型，无实际header/Core/交付; tests=tests/ofstd/check-numeric-contract.mjs; covers=policy/numeric-enum-fixed,policy/numeric-parameterized-abi,policy/numeric-public-constants-enum-only,policy/numeric-string-carrier,policy/numeric-context-baseline,policy/numeric-evidence-ceiling; reviewed=numeric_contract_audit; datetime=2026-08-14T15:39:56+08:00
- test/direct-string-carrier-current: pass: 共享direct string的const char指针+uint64长度已GREEN，无Numeric私有bridge或Core/交付声明; tests=tests/generator/directStringCarrier.test.mjs; covers=policy/numeric-string-carrier,policy/numeric-evidence-ceiling; reviewed=lifecycle_final_audit; datetime=2026-08-14T15:39:55+08:00
- test/numeric-field-contract-final-audit: pass: 第三轮独立审计P0/P1为零，五项非阻塞P2已全部修正；仅证明字段规则与实施顺序可放行; covers=policy/numeric-enum-fixed,policy/numeric-parameterized-abi,policy/numeric-payload-canonical,policy/numeric-compare-exact,policy/numeric-ieee-determinism,policy/numeric-parse-format-locale-free,policy/numeric-public-constants-enum-only,policy/numeric-string-carrier,policy/numeric-context-baseline,policy/numeric-evidence-ceiling; reviewed=Codex-main+fresh-audit; datetime=2026-08-13T22:24:08+08:00
- test/numeric-field-contract-second-audit: fail: 第二轮独立审计P0为零但仍有五组P1，已成组修正并等待短复审; covers=policy/numeric-enum-fixed,policy/numeric-parameterized-abi,policy/numeric-payload-canonical,policy/numeric-compare-exact,policy/numeric-ieee-determinism,policy/numeric-parse-format-locale-free,policy/numeric-public-constants-enum-only,policy/numeric-string-carrier,policy/numeric-context-baseline,policy/numeric-evidence-ceiling; reviewed=Codex-main+fresh-audit; datetime=2026-08-13T22:20:00+08:00
- test/numeric-field-contract-first-audit: fail: 首轮独立审计发现八组P1，已按共享ABI、公开SSOT、IEEE语义和SDK边界成组修正; covers=policy/numeric-parameterized-abi,policy/numeric-payload-canonical,policy/numeric-public-constants-enum-only,policy/numeric-context-baseline; reviewed=Codex-main+fresh-audit; datetime=2026-08-13T22:05:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

completed；Numeric v0.2.0 契约、Core、生成、C ABI、Native/WASM、六 target、matrix、sanitizer与package证据已闭环。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持本规格为 v0.2.0 SSOT；后续只能按新版本计划 add-only 演进，不在 Plan 0026 重写 Numeric 语义。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Numeric contract 8/8、Core MSVC/clang 23 strict focused 2526/0、共享direct-status、正式C ABI、Native/WASM strict FP、六 target matrix、sanitizer和0.2.0 fresh package均已闭环；统一生成覆盖10 modules/301项。证据上限为v0.2.0，不扩展到后续版本。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.6 | 2026-08-15 | 闭合Numeric正式C ABI、Native/WASM strict FP、六target、matrix、sanitizer与0.2.0 package证据。
- 1.5 | 2026-08-14 | Numeric generated artifact static与direct Core binding闭环；runtime与版本证据仍留待conformance。
- 1.4 | 2026-08-14 | Numeric Core经有效RED、MSVC/clang 23 strict 2526/0及独立终审关闭focused代码批次；两项P2转交conformance。
- 1.3 | 2026-08-14 | Numeric静态契约8/8与独立复核闭环；direct-string转GREEN，阶段仅推进到numeric-core公共行为RED。
- 1.2 | 2026-08-13 | 第三轮独立审计P0/P1清零；修正direct-string绑定、契约/Core证据分层，并固定Numeric专用Ryu profile/revision元数据。
- 1.1 | 2026-08-13 | 按两轮独立审计修正契约/Core分层、direct-string owner、SDK bit-cast、Ryu逐字节规则、错误分类、fenv与P/F/T追踪。
- 1.0 | 2026-08-13 | 冻结Numeric枚举、参数化ABI、payload、转换、提升、运算、比较、parse/format、常量owner与wrong-unit边界候选。
