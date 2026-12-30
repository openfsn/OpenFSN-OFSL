---
id: ofsl-architecture-spec-idl-ir-types
type: doc.spec
protocol: aiep@1.0
template: SpecV1
status: active
module: docs
version: "1.7"
datetime: "2026-08-15T05:30:00+08:00"
---

# title [SPEC-IDL-IR：类型系统]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本规格定义 OFSL JSON IDL v1 的稳定类型闭集、类型引用结构、resource 与 ownership 内存所有权体系及 DSL / SDK 映射边界，并指向 v2.0 独立类型 major 的边界。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级 SPEC 入口 |
| `overview` | 本规格的系统介绍、目标读者与拆分来源 |
| `scope` | 本规格涵盖与不涵盖的内容边界 |
| `requirements` | 类型闭集、类型引用、ownership 与 DSL/SDK 映射的章节速查 |
| `principles` | 类型闭集、类型引用、ownership 与 DSL/SDK 映射的具体规范 |
| `structuredRules` | 可审计的类型闭集 / 引用 / ownership / 映射硬约束 |
| `featureList` | 本规格覆盖的可追踪规范条目 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前状态和迁移说明 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[SPEC-IDL-IR.md](../SPEC-IDL-IR.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本规格定义 JSON IDL 的稳定类型闭集（原语 / 复合构造器 / 命名类型 kind）、类型引用 JSON 结构、`optional<T>` 表达规则、JSON Canonicalization、resource 与 ownership 内存所有权体系、无裸指针原则，以及 DSL / SDK 映射与 OFSTD Foundation 边界。DSL 是受限 TS 书写面、IR 是编译器中间层，二者都必须发射 / 承载本规格定义的 IDL 类型；**不**得把 TS、C/C++、PHP 等宿主语言类型名写入 IDL。它不定义 IDL 根结构与 services 字段级规范（见 json-idl 子文档）、IR 内部结构（见 ir 子文档）或验收门禁（见 META-Acceptance）。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

本文由 `SPEC-IDL-IR.md` 在 P4 阶段机械拆分而来，承载原文 `6. 类型系统（IDL v1 闭集）` 的正文内容，定义 JSON IDL 的稳定类型宇宙。本文与入口索引共同保持原 SPEC 的 SSOT 地位；本轮只做 SpecV1 外壳迁移与 RFC-0009 规则同步，不压缩、不删除原有字段级语义。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 编译器与 Generator 维护者、SDK 开发者、AI 协作代理与 Code Review 审查者。需要判断 IDL v1 类型闭集、复合类型、ownership、resource 和 DSL / SDK 映射边界时读取本文；需要 IDL 根结构或 IR 内部结构判断时回到对应子文档。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文覆盖 IDL v1 类型闭集、类型引用、JSON value wire、resource / ownership 与 DSL → IDL 映射；不定义根对象、service/error 字段、IR 内部结构或发布门禁。本轮 RFC-0009 只增加 composite 内特殊 leaf wire，不改变 Schema 构造器、顶层 ABI 或 resource 禁令。v2.0 类型扩展使用独立 Schema major，不得改写 v1 类型 baseline。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

**本文档涵盖**：

- IDL v1 类型白名单闭集（14 原语 + 3 复合构造器 + 3 命名 kind）与数值 / ABI 标量值约束
- IDL 类型引用 JSON 结构、闭集校验、`optional<T>` JSON 表达规则与 JSON Canonicalization
- resource 类型引用规则、ownership 内存所有权字段（caller/transfer/borrow）与无裸指针原则
- DSL → IDL 映射要求与 OFSTD Foundation 单一 ABI 边界

**不在本文档**：

| 内容 | 去 |
|------|---|
| IDL 根结构、types/errors/services 字段级、C API 绑定 | json-idl 子文档 |
| IR 根结构、Canonicalize、字段三类分类 | ir 子文档 |
| 验收门禁、版本演进 | META-Acceptance |

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

**章节速查**：

| § | 标题 |
|---|---|
| 6.1 | IDL v1 类型白名单（闭集） |
| 6.2 | IDL 类型引用 JSON 结构 |
| 6.3 | resource、ownership 与无裸指针原则 |
| 6.4 | DSL / SDK 映射边界与 OFSTD Foundation |

## principles [类型系统细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

本节承载 IDL v1 类型系统字段级规范正文；`requirements` 节仅作为章节速查索引。

### typeWhitelist [类型闭集]

**6. 类型系统（IDL v1 闭集）**

引用：本节定义 **JSON IDL 的稳定类型宇宙**。DSL 是受限 TS 书写面，IR 是编译器中间层，二者都必须发射 / 承载本节定义的 IDL 类型；不得把 TS、C/C++、PHP 等宿主语言类型名写入 IDL。

**6.1 IDL v1 类型白名单（闭集）**

IDL v1 采用**白名单闭集**：只允许下列原语类型、复合构造器与命名类型 `kind`。未列入闭集的任何类型名、类型构造器、字段形态或 `kind` 值均非法，Compiler / Validator 必须 Fail-Fast，不做猜测、不做隐式兼容。

**原语类型（14 个）**：

| IDL 类型 | 语义 | C ABI 映射 | TS/JS SDK 映射 |
|----------|------|------------|----------------|
| `void` | 无返回值 | 无 out 参数 | `void` |
| `bool` | 布尔值 | `int32_t`（仅 `0=false` / `1=true`） | `boolean` |
| `int8` | 8 位有符号整数 | `int8_t` | `number`（整数且范围受限） |
| `uint8` | 8 位无符号整数 | `uint8_t` | `number`（整数且范围受限） |
| `int16` | 16 位有符号整数 | `int16_t` | `number`（整数且范围受限） |
| `uint16` | 16 位无符号整数 | `uint16_t` | `number`（整数且范围受限） |
| `int32` | 32 位有符号整数 | `int32_t` | `number`（整数且范围受限） |
| `uint32` | 32 位无符号整数 | `uint32_t` | `number`（整数且范围受限） |
| `int64` | 64 位有符号整数 | `int64_t` | `bigint` |
| `uint64` | 64 位无符号整数 | `uint64_t` | `bigint` |
| `float32` | IEEE-754 `binary32` | `float` | `number`（按 binary32 归一） |
| `float64` | IEEE-754 `binary64` | `double` | `number` |
| `string` | UTF-8 文本；输入必须是合法 UTF-8 | `const char*` + `uint64_t` 字节长度 | `string` |
| `bytes` | 原始二进制；不做编码假设 | `const uint8_t*` + `uint64_t` 字节长度 | `Uint8Array` |

**复合构造器（3 个）**：

| IDL 形式 | 语义 | C ABI 映射 | TS/JS SDK 映射 |
|----------|------|------------|----------------|
| `{ "type": "array", "items": T }` | 同类型数组 | UTF-8 JSON buffer | `T[]` |
| `{ "type": "map", "key": { "type": "string" }, "value": T }` | 字符串键映射 | UTF-8 JSON buffer | `Record<string, T>` |
| `{ "type": "optional", "item": T }` | 可空值 | 随 `T` 的边界编码；跨 C ABI / WASM 边界的空值由 `out_present` 表达 | `T \| null` |

**命名类型 `kind`（3 类）**：

| `kind` | 语义 | C ABI 映射 | TS/JS SDK 映射 |
|--------|------|------------|----------------|
| `struct` | 具名对象结构；字段固定、可生成 | UTF-8 JSON buffer | 普通对象类型 |
| `enum` | 具名枚举；编号一经发布不得修改 | 生成的 `typedef int32_t ofsn_<unit>_<enum>_t` + `OFSN_*` 常量 | string literal union（禁止 runtime number enum） |
| `resource` | 不透明资源句柄；不可 JSON 序列化 | `ofsn_<module>_<resource>_t*` | SDK 包装对象 / handle |

**复合构造器对 resource 的限制（v1 fail-fast，强制）**：

resource 既不可序列化为 JSON 也不能跨 wasm 实例传递，因此 v1 IDL **禁止** resource 出现在任何复合构造器内：

| 形态 | v1 是否允许 | 拦截 Pass |
|------|-----------|----------|
| `{ "type": "array", "items": { "type": "<R>" } }`，`<R>` 是 resource | ❌ 禁止 | VerifyIRPass fail-fast |
| `{ "type": "map", "key": ..., "value": { "type": "<R>" } }`，`<R>` 是 resource | ❌ 禁止 | VerifyIRPass fail-fast |
| `{ "type": "optional", "item": { "type": "<R>" } }`，`<R>` 是 resource | ❌ 禁止 | VerifyIRPass fail-fast |
| 函数 `params` / `returns` 直接引用 `{ "type": "<R>" }` | ✅ 允许 | — |

需要"可空 resource"语义时，由调用方在 SDK 层判断；需要"resource 数组"时，必须建模为多个独立 `params` 或将多个句柄合并为一个新的 service。`resource` 永远不得出现在任何 key 位置；即使未来扩展 `map.key` 类型，也必须先在 v2 Schema 中显式定义可 marshal 的 key 语义。"resource 套 resource"的扩展若有需求须经 RFC，落到 v2 IDL Schema。

**v2.0 logical value 目标契约（实施 pending）**：v2.0 独立 Schema 可声明 host-owned `list` / `map` / `set` 与 canonical UTF-8 JSON composite descriptor；这些类型仍是值语义，不生成 service、resource CRUD 或第二 wire carrier。v1 的 resource 复合禁令、v1 Schema 与 v1 IDL baseline 保持只读。

**数值规则**：

- IDL 不支持隐式转换、自动提升、自动窄化或表达式级 cast；类型不匹配一律 Fail-Fast。
- `int8`、`uint8`、`int16`、`uint16`、`int32`、`uint32`、`int64`、`uint64` 分别按精确固定位宽范围校验；任何越界输入返回 `OFSN_ERR_INVALID_ARG`，任何 Core 越界输出视为 `OFSN_ERR_INTERNAL`，禁止宿主 cast 截断。
- `float32` / `float64` 的跨语言契约值必须是有限值；v1 禁止 `NaN` / `Infinity`。
- 公开 C API / WASM / FFI 边界的长度、容量、偏移、计数统一使用 `uint64_t`；`size_t` 只允许出现在 C++ Core 内部。32 位平台遇到超过 `SIZE_MAX` 的长度必须返回错误，禁止截断。

**ABI 标量值约束（强制）**：

- `bool` 在 C ABI 层使用 `int32_t` 承载，但合法值闭集只有 `0` 与 `1`：所有 `bool` 入参必须由 C API glue / SDK 在调用前校验，收到其它值必须返回或映射为 `OFSN_ERR_INVALID_ARG`；所有 `bool` 出参必须只写 `0` 或 `1`，写入其它值视为 C API glue / C++ Core 错误，CI 必须通过边界测试拦截。
- `float32` / `float64` 入参在进入 C++ Core 前必须检测有限性；收到 `NaN` / `Infinity` 必须返回 `OFSN_ERR_INVALID_ARG`。C++ Core 在写入 out 参数或 JSON 编码前也必须检测结果有限性；若内部计算产生 `NaN` / `Infinity`，C API glue 必须返回 `OFSN_ERR_INTERNAL`，Native 与 WASM 路径行为必须一致。
- named enum 的 ABI carrier 固定 `int32_t`，合法值是同一 IDL `types.<Enum>.values` 声明的闭集；未知输入返回 `OFSN_ERR_INVALID_ARG`，Core 产生未知输出视为 `OFSN_ERR_INTERNAL`。Generator 不得依赖 C `enum` 的实现定义宽度。

### typeReference [类型引用]

**6.2 IDL 类型引用 JSON 结构**

```json
{ "type": "string" }
{ "type": "uint64" }
{ "type": "HostInfo" }
{ "type": "array", "items": { "type": "string" } }
{ "type": "map", "key": { "type": "string" }, "value": { "type": "HostInfo" } }
{ "type": "optional", "item": { "type": "HostInfo" } }
{ "type": "FileHandle" }
```

**类型引用分类**：

| 类型引用形式 | 对应 IDL `kind` | C API 映射 | 可 JSON 序列化 |
|------------|----------------|-----------|---------------|
| `{ "type": "string" }` 等原语 | —（内置） | 原始值 / buffer / out 参数 | 视类型而定 |
| `{ "type": "array", ... }` / `{ "type": "map", ... }` / `{ "type": "optional", ... }` | —（内置构造器） | UTF-8 JSON buffer 或其 item 映射 | 是（resource 除外） |
| `{ "type": "HostInfo" }` | `struct` | UTF-8 JSON buffer | 是 |
| `{ "type": "CryptoAlgorithm" }` | `enum` | `int32_t` | 是 |
| `{ "type": "FileHandle" }` | `resource` | 不透明指针 `ofsn_storage_file_handle_t*` | 否 |

**闭集校验规则**：

- `type` 若为字符串，必须是 §6.1 原语类型名或 `types` 中声明的命名类型。
- `type` 若为复合构造器，必须严格匹配 §6.1 的 JSON 形态；`map.key` v1 只允许 `{ "type": "string" }`，其它键类型必须由 `VerifyIRPass` fail-fast 拒绝。
- IDL 根对象、类型引用对象与 `types.*` 对象均应使用 `additionalProperties: false`；新增字段必须先进入 schema。
- 对象统一使用命名 `struct` 表达；IDL 不提供宽泛对象类型。TS/JS SDK 将 `struct` 映射为普通对象，保证易用性。
- 所有复合类型在 C ABI / WASM 边界统一编码为 UTF-8 JSON；`resource` 不参与 JSON 序列化。空 composite 也必须编码为合法 JSON：`array` 为 `[]`，`map` 为 `{}`，`struct` 必须包含所有字段，不得用空对象 `{}` 代替缺失字段。
- `resource` 类型引用对象禁止出现 `ownership` 字段；`resource` 的所有权由其 `lifecycle` 与 C API 调用约定定义，不属于 `ownership` 内存所有权体系。
- `string` 入参 / 返回值必须是合法 UTF-8，且禁止包含 U+0000（NUL）；非法 UTF-8 或内嵌 NUL 必须映射为 `OFSN_ERR_INVALID_ARG`。`bytes` 是不透明字节序列，Generator / SDK / C++ Core 均不得假设其文本编码。

**`optional<T>` 的 JSON 表达规则（强制）**：

| 出现位置 | 空值表达 | 禁止形态 |
|---------|---------|---------|
| 函数顶层 `returns: optional<T>` | C ABI / WASM 边界仅由 `out_present = 0` 表达；`out_present` 按 RFC-0010 追加在完整 `T` out 参数组之后 | 同时用外层 JSON `null` 表达同一状态 |
| `struct.fields.*: optional<T>` | 字段 key 必须存在，空值统一写为 JSON `null` | 省略字段 key 表达空值 |
| `array` / `map` 内部的 `optional<T>` 元素 | 空值统一写为 JSON `null` | 用缺失元素、缺失 map key 或语言侧 `undefined` 表达空值 |

该规则确保 TS 的 `undefined`、C++ 的 key missing、PHP 的 missing / `null` 不分裂为不同语义。`optional<T>` **不是可缺失字段**，而是"必存在 key + value 可为 `null`"。Generator 生成的 JSON 编解码必须拒绝缺失的 `struct` 字段；`VerifyIRPass` 必须在类型结构层拒绝任何允许 optional 字段省略的 schema / IR 形态。

**JSON Canonicalization（强制）**：

所有复合类型 JSON 在跨 ABI 边界必须采用 canonical JSON，以保证跨语言测试向量、缓存 key、hash 输入与 snapshot 字节级稳定：

| 维度 | 规则 |
|------|------|
| object key | 按 UTF-8 byte order 字典序排序 |
| 空白 | 禁止额外空白；必须输出 minified JSON |
| number | 使用 IEEE-754 round-trip 安全的最短合法表示；`float32` / `float64` 编码后必须保证 `parse(stringify(x)) == x`（按对应精度），并按 RFC-0010 使用 Ryu32 / Ryu64 shortest round-trip 参考拼写；`-0` 必须输出为 `0`，禁止同一数值在 `1` / `1.0` / `1e0` 或 fixed/scientific 之间漂移 |
| string | 使用标准 JSON escape；禁止非标准转义 |
| object 字段 | `struct` 所有字段必须出现；字段顺序同 canonical key 排序；值为 `null` 的字段也必须参与排序与输出 |
| map key | 基于 UTF-8 原始字节序列排序；禁止做 Unicode normalization |

Generator / Runtime 必须保证同一 IDL 值在所有 SDK 与 Native / WASM 路径下输出字节级一致 JSON。任何 SDK / Runtime 序列化阶段都禁止删除值为 `null` 的字段。CI 必须包含 canonical JSON snapshot test；任一路径输出不一致即 fail-fast。浮点 canonical spelling 必须使用 RFC-0010 的 Ryu32 / Ryu64 参考规则，禁止直接依赖宿主默认 formatter 产生稳定 JSON。

**Composite 特殊叶类型 wire（RFC-0009，强制）**：

| expected IDL type | JSON wire | Canonical 与拒绝规则 |
|---|---|---|
| `bytes` | RFC 4648 标准 Base64 JSON string；空 bytes 为 `""` | 只允许标准字母表与精确 canonical padding；拒绝 whitespace、URL-safe `-`/`_`、非法/缺失/多余 padding、非法字符和 noncanonical pad bits |
| `int64` | 规范十进制 JSON string | 只允许 `0`、`[1-9][0-9]*`、`-[1-9][0-9]*`，范围 `-9223372036854775808..9223372036854775807`；拒绝 JSON number、`+`、前导零、`-0`、小数、指数、空白与越界 |
| `uint64` | 规范十进制 JSON string | 只允许 `0`、`[1-9][0-9]*`，范围 `0..18446744073709551615`；拒绝负号及 `int64` 拒绝集 |

decoder 必须根据 IDL expected type 做 schema-directed decode；普通 `string` 不得按内容猜成 Base64 或整数。该规则只作用于复合 JSON 内 leaf；顶层 `bytes` / `int64` / `uint64` 的现有 ABI 映射不变。RFC-0009 不新增 Schema 字段或构造器；若实现需要字段、negotiation 或新构造器，必须停止并进入 RFC / Schema major 评估。

**JSON 解析拒绝规则（强制）**：

- IDL / IR JSON、跨 ABI 的 `struct` / `map` JSON payload 在解析阶段必须拒绝重复 object key；重复 key 必须映射为 `OFSN_ERR_INVALID_ARG` 或编译期 fail-fast，禁止采用"后值覆盖前值"或"保留首值"的解析器默认策略。
- `map` 的语义 key 集合必须是唯一集合；同一 UTF-8 byte 序列的 key 出现多次即非法，即使不同语言解析器可容忍也必须拒绝。

### resourceOwnership [资源与所有权]

**6.3 resource、ownership 与无裸指针原则**

**resource 类型引用规则**：

- `resource` 类型参数**不可出现在 `returns` 为值语义的 JSON 响应中**；若函数返回一个新资源（如 `open()` 返回 `FileHandle`），Generator 将其建模为 out-pointer 参数（`ofsn_storage_file_handle_t** out_handle`），不走 JSON 序列化。
- `resource` 类型引用**禁止**携带 `ownership` 字段；出现即 `VerifyIRPass` fail-fast。`resource` 的所有权由 `types.<Resource>.lifecycle.create/destroy` 与 C API 约定表达：普通 `resource` 参数为调用期借用，返回 `resource` 表示调用方获得句柄生命周期责任，销毁必须走对应 `destroy` 函数。

**`resource_result` 函数根字段（RFC-0016，强制）**：返回命名 `resource` 的函数必须在函数对象根部声明 `resource_result`；非 resource 返回禁止携带该字段。`relation: "independent"` 时 `dependencies` 必须为空数组；`relation: "dependent"` 时 `dependencies` 必须包含至少一个不重复的直接输入 resource 参数名，且禁止引用 out 参数、非 resource 参数或不存在的参数。VerifyIRPass 以 `VIR022` fail-fast 校验该闭集。该字段只描述新句柄对同 owner 内现存句柄的静态依赖边，不表达 owner identity、实例 identity 或运行时判活；这些仍由唯一 registry/envelope 在 C ABI 运行时执行。

Compiler 必须从 DSL `@ofsl.resource_result independent` 或 `@ofsl.resource_result dependent <param>[,<param>...]` 发射 canonical 字段。Generator 对当前 canonical IR/IDL 必须只按该字段建边：`independent` 不增加任何 dependent count，`dependent` 只增加所列父句柄。仅为历史缺字段 IDL 保留的兼容 lowering MAY 采用旧的“全部直接输入 resource 参数”推导；新契约不得依赖该兼容路径，且编译器当前源缺字段必须被 `VIR022` 拒绝。

**IDL 无裸指针设计原则**：IDL v1 不提供裸指针类型。需要"指针语义"时，统一使用以下映射：

| C 中常见指针用途 | IDL 正确做法 | 违规形态 |
|----------------|------------|---------|
| out-pointer（普通返回值）| 写进 `returns`，Generator 自动生成 out-param | 在 `params` 里声明输出 string/bytes/复合/resource |
| 附加 fixed scalar / named enum 输出 | 尾部参数写 `direction:"out"`；含 out 的函数 `returns` 必须 void | 非尾部 out、复合 out、混合普通 returns |
| 对象引用 / 句柄 | `resource` 类型 + `lifecycle.create/destroy` | 用 `bytes` 传序列化句柄，或给 `resource` 标 `ownership` |
| 大 struct 按引用 | 建模为 `resource` | `struct` + `ownership: borrow`（破坏 JSON 语义）|
| in-out 双向参数 | 拆为 in param + out returns | IDL v1 不支持 in-out |

**参数方向（RFC-0014，强制）**：`direction` 是函数 `params[]` 条目字段，不属于 typeRef。字段缺失的 canonical 语义为 `in`，稳定 JSON 不发射显式 `"in"`；出现时唯一合法值为 `"out"`。out 参数必须尾部连续，类型只允许 `bool`、十个 fixed numeric primitive或 named enum，且函数 `returns.type` 必须为 `void`。out 与 `ownership` / `holds` 互斥；任何 `inout`、复合、buffer、optional、resource 或未知 named kind 必须由 `VerifyIRPass` fail-fast。

**`ownership` 字段（内存所有权，仅适用于顶层 `params` / `returns` 的 `string` / `bytes` 类型引用）**：

```json
{ "type": "bytes", "ownership": "caller" }
{ "type": "bytes", "ownership": "transfer" }
{ "type": "bytes", "ownership": "borrow" }
```

| 值 | 含义 | C API 行为 | SDK 行为 |
|----|------|-----------|---------|
| `"caller"`（返回值默认） | 调用方拥有输出 buffer 生命周期 | C API 按两阶段协议写入调用方提供的 buffer；调用方按需用 `ofsn_alloc` / `ofsn_free` 管理该 buffer | WASM：runtime 管理临时 buffer；TS：自动释放 |
| `"transfer"` | 所有权转移给被调方（调用方不得释放） | 被调方完全接管生命周期 | SDK 不得持有引用后继续读写 |
| `"borrow"`（参数默认） | 临时借用（仅函数调用期间有效） | 不可持有 | 调用返回后指针失效 |

**规则**：顶层 `string` / `bytes` 的 **`params`** 默认 `"borrow"`（函数不保留入参）；顶层 `string` / `bytes` 的 **`returns`** 默认 `"caller"`。`ownership` 未标注时使用默认值，Generator 按此生成调用侧复制 / 释放逻辑。SDK 层不得单方面改变所有权约定。`resource` 不使用 `ownership` 字段。v1 同步 C API 的 `string` / `bytes` / JSON 输出统一走 §7.5 两阶段调用协议；`ownership: "caller"` 表示输出 buffer 归调用方生命周期管理，不表示 C API 可在成功路径上隐式分配并返回待释放指针。

**`ownership` 禁止出现的位置（强制）**：

- 复合构造器内部（如 `array.items`、`map.value`、`optional.item`）；
- `struct.fields.*` 内部；
- 任意 `resource` 类型引用；
- 任意非 `string` / `bytes` 类型引用。

复合类型（`struct` / `array` / `map`）跨边界时是 UTF-8 JSON 值语义，其 C API buffer 生命周期由两阶段调用协议（§7.5 / SPEC-CAPI §13.3.1）控制，不使用类型引用上的 `ownership` 表达。

**`ownership: "transfer"` 附加约束（强制）**：

- 被调方必须在其自身生命周期内完全接管该内存，调用方在调用成功后不得再访问、复用或释放该数据。
- `transfer` 仅在函数返回 `OFSN_OK` 后成立；当函数返回任意非 `OFSN_OK` 状态码时，所有权转移不发生，调用方仍拥有该内存并负责释放 / 复用决策。
- 仅当函数语义明确表示"持有该数据"时才允许使用 `transfer`，例如缓存、持久化、排队发送或注册回调负载；普通只读计算、编码、哈希、加密等不保留输入的函数禁止使用 `transfer`。
- Generator 不得推断"是否持有数据"；该语义必须由 DSL 的 `@ofsl.holds` 元数据表达（详见 SPEC-DSL §5.6.1），进入 IR 后由 `VerifyIRPass` 校验。缺少持有语义标记却出现 `ownership: "transfer"` 时必须 fail-fast。

### dslSdkBoundary [DSL 与 SDK 边界]

**6.4 DSL / SDK 映射边界与 OFSTD Foundation**

**分层原则**：IDL 类型系统是 JSON 稳定契约闭集；DSL 是受限 TS 书写面，只负责表达并发射到 IDL；IDL → C / WASM / TS SDK 的映射由 Generator 统一处理。

**DSL → IDL 映射要求**：

- DSL 中的 TS 类型写法不得直接进入 IDL；编译器必须把受限 TS 形态归一为 §6.1 的 IDL 类型引用结构。
- 对有歧义的 TS 数字类型（如 `number` / `bigint`），DSL 规格必须提供明确标注或白名单规则；编译器不得把裸 `number` 自动猜成某个 IDL 数字类型。
- DSL 中的对象结构必须发射为命名 `struct`；不得发射宽泛对象。
- DSL 中的一般 union、条件类型、运行时类型断言不属于 IDL 类型系统；若未来支持，必须先进入 DSL 子文档和本节闭集规则。

**OFSTD 边界**（详见 SPEC-DSL §5.8 与 RFC-0013）：

OFSTD 是语言级标准库与 SDK 聚合名，不是 IDL 类型名或 C ABI 前缀。Foundation 的 ABI/capability 标量类型、C 头和 SDK 必须从同一 DSL→IR→IDL→Generator 契约派生；普通 unit 机械使用 `ofsn_<unit>_*`/`ofsn_<unit>_t`，reserved `foundation` 只接管批准清单且不得生成 wrapper。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### typePolicies [类型系统约束]

- policy/type-whitelist-closed: IDL v1 类型采用白名单闭集（14 原语 + 3 复合构造器 + 3 命名 kind），未列入闭集的任何类型名 / 构造器 / 字段形态 / kind 值均非法，Compiler / Validator 必须 Fail-Fast 不做猜测; bind=feature/type-whitelist
- policy/resource-not-in-composite: v1 禁止 resource 出现在 array/map/optional 任何复合构造器内或任何 key 位置，违者 VerifyIRPass fail-fast，仅允许函数 params/returns 直接引用 resource; bind=feature/type-whitelist
- policy/numeric-no-implicit-and-finite: IDL 禁止隐式转换 / 自动提升 / 窄化 / cast，类型不匹配 fail-fast；float 必须有限值禁 NaN/Infinity；长度统一 uint64_t，size_t 仅限 C++ Core 内部; bind=feature/type-whitelist
- policy/abi-scalar-value-constraint: `bool` 合法值闭集仅 0/1，非法入参映射 `OFSN_ERR_INVALID_ARG`、非法出参视为错误；float 入参与计算结果须检测有限性，违者 `OFSN_ERR_INVALID_ARG`/`OFSN_ERR_INTERNAL` 且 Native/WASM 一致; bind=feature/type-whitelist
- policy/type-reference-closed-check: 类型引用 `type` 必须是原语名或已声明命名类型或严格匹配复合构造器形态，`map.key` v1 仅 `string`，根/引用/types 对象均 `additionalProperties:false`，对象统一用命名 struct; bind=feature/type-reference
- policy/optional-json-expression: `optional<T>` 是「必存在 key + value 可为 null」非可缺失字段，顶层 returns 空值仅由 `out_present=0` 表达且 `out_present` 必须追加在完整 `T` out 参数组之后，struct/array/map 内空值统一写 JSON `null`，禁止省略 key 或用 undefined; bind=feature/type-reference
- policy/json-canonicalization: 跨 ABI 复合类型 JSON 必须 canonical（key UTF-8 字典序、minified、Ryu32/Ryu64 round-trip 安全 number、`-0` 输出为 `0`、null 字段必输出），同一值所有路径字节级一致，解析阶段必须拒绝重复 object key 与重复 map key; bind=feature/type-reference
- policy/composite-special-leaf-wire: composite 内 bytes 必须使用 RFC 4648 canonical Base64 JSON string，int64/uint64 必须使用规范十进制 JSON string 并严格校验范围，decoder 必须按 IDL expected type 解码；顶层 ABI 不变，需新增 Schema 字段/构造器/negotiation 时必须停止; bind=feature/type-reference
- policy/resource-no-ownership-out-pointer: resource 不可出现在值语义 JSON returns，返回 resource 走 out-pointer 不经 JSON 序列化，resource 类型引用禁止携带 `ownership` 字段，出现即 VerifyIRPass fail-fast; bind=feature/ownership-no-raw-pointer
- policy/resource-result-dependency-closed: 返回resource的函数根必须声明resource_result；independent的dependencies为空，dependent只允许至少一个不重复的直接输入resource参数名；非resource返回禁用该字段，VIR022 fail-fast，Generator canonical lowering不得自行推断依赖; bind=feature/resource-result-ownership
- policy/no-raw-pointer: IDL v1 不提供裸指针类型，指针语义统一映射为 returns out-param / resource+lifecycle / RFC-0014受限尾部 scalar-enum out，禁止用 bytes 传序列化句柄或 struct+ownership:borrow 模拟引用; bind=feature/ownership-no-raw-pointer,feature/parameter-direction
- policy/parameter-direction-closed: params.direction 缺失即 in且不物化，出现时仅可为 out；out 必须尾部连续、函数 returns:void、类型限 fixed scalar/named enum并与ownership/holds互斥，禁止inout与任何复合/resource/buffer out; bind=feature/parameter-direction
- policy/ownership-scope-and-default: `ownership` 仅适用于顶层 params/returns 的 string/bytes，params 默认 borrow、returns 默认 caller，禁止出现在复合内部 / struct.fields / resource / 非 string-bytes 类型引用; bind=feature/ownership-no-raw-pointer
- policy/ownership-transfer-constraint: `transfer` 仅在返回 `OFSN_OK` 后成立且仅用于明确持有数据的函数，须由 DSL `@ofsl.holds` 标记并经 VerifyIRPass 校验，缺标记却出现 transfer 必须 fail-fast，调用方成功后不得再访问该内存; bind=feature/ownership-no-raw-pointer
- policy/dsl-to-idl-mapping: DSL 的 TS 类型写法不得直接进入 IDL，编译器必须归一为 §6.1 引用结构，歧义数字类型须显式标注禁止裸 number 猜测，对象必须发射命名 struct，union/条件类型不属于 IDL 类型系统; bind=feature/dsl-sdk-boundary
- policy/ofstd-single-abi-boundary: OFSTD 不是 IDL 类型或 C ABI 前缀，公开 ABI 统一 `ofsn_*`/`ofsn_*_t`/`OFSN_*`；Foundation C 类型和 SDK 必须与同一 DSL/IDL 契约派生且禁止 wrapper; bind=feature/dsl-sdk-boundary

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/type-whitelist: done: 定义 IDL v1 类型白名单闭集（原语 / 复合构造器 / 命名 kind）、resource 复合限制与数值及 ABI 标量值约束; type=doc; files=docs/architecture/spec-idl-ir/types.md; tests=docs/architecture/spec-idl-ir/types.md
- feature/parameter-direction: done: RFC-0014的14 primitive、enum carrier与受限params.direction已通过独立复核; type=doc; files=docs/architecture/spec-idl-ir/types.md; tests=docs/_tooling/plan/0025-ofstd-v0-2-0-numeric-math-binary-plan.md
- feature/type-reference: done: 定义 IDL 类型引用 JSON 结构、闭集校验、`optional<T>` JSON 表达规则与 JSON Canonicalization / 解析拒绝规则; type=doc; files=docs/architecture/spec-idl-ir/types.md; tests=docs/architecture/spec-idl-ir/types.md
- feature/ownership-no-raw-pointer: done: 定义 resource 类型引用规则、ownership 内存所有权体系（caller/transfer/borrow）与 IDL 无裸指针设计原则; type=doc; files=docs/architecture/spec-idl-ir/types.md; tests=docs/architecture/spec-idl-ir/types.md
- feature/resource-result-ownership: done: 定义resource返回函数的independent/dependent闭集、VIR022与canonical Generator依赖建边边界; type=code; files=scripts/compiler/lib/build-semantic-model.mjs,scripts/compiler/lib/emit-ir.mjs,scripts/compiler/lib/verify-ir.mjs,scripts/generator/lib/emit-context-resource-lifecycle.mjs; tests=tests/compiler/resourceResultOwnership.test.mjs,tests/generator/resourceResultOwnership.test.mjs
- feature/dsl-sdk-boundary: done: 定义 DSL → IDL 映射要求、OFSTD 单一 ABI 与 Foundation C 类型派生边界; type=doc; files=docs/architecture/spec-idl-ir/types.md; tests=docs/architecture/spec-idl-ir/types.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/resource-result-ownership-contract: pass: 公共契约旧行为4/6失败exit 1；DSL相邻JSDoc投影、IR/IDL Schema与VIR022实现后Compiler/Generator focused 11/11且统一生成/check通过; tests=tests/compiler/resourceResultOwnership.test.mjs,tests/generator/resourceResultOwnership.test.mjs; covers=policy/resource-result-dependency-closed; reviewed=Codex-main; datetime=2026-08-15T05:35:00+08:00
- test/rfc-0014-type-sync: pass: 14 primitive、enum int32 carrier与受限out经独立修后审计P0/P1为零; covers=policy/type-whitelist-closed,policy/parameter-direction-closed; reviewed=Codex-main+v02-spec-fresh-audit; datetime=2026-08-13T18:04:31+08:00
- test/rfc-0013-type-boundary-sync: pass: 已同步单一 `ofsn_*` ABI、Foundation C 类型同契约派生与禁止第二前缀/wrapper 边界；只证明文档同步; covers=policy/dsl-to-idl-mapping,policy/ofstd-single-abi-boundary; reviewed=Codex; datetime=2026-08-13T09:00:05+08:00
- test/rfc-0010-type-wire-sync: pass: 已按 accepted RFC-0010 固化顶层 optional 的 `out_present` 参数顺序与 composite JSON 浮点 Ryu canonical spelling；只证明文档同步; covers=policy/optional-json-expression,policy/json-canonicalization; reviewed=Codex; datetime=2026-07-18T20:08:41+08:00
- test/rfc-0009-type-wire-sync: pass: 已按 accepted RFC-0009 固化 composite 内 bytes/int64/uint64 wire、拒绝集、schema-directed decode 与顶层 ABI 不变边界；只证明文档同步; covers=policy/composite-special-leaf-wire; reviewed=Codex; datetime=2026-07-18T17:00:00+08:00
- test/types-specv1-migration: pass: AIAudit 黑盒审计返回 `aiaudit.template-binding.ok`，本文 `SpecV1` 模板绑定通过；类型闭集 / 类型引用 / ownership 无裸指针 / DSL-SDK 映射全部 policy 已绑定本文件 feature，P/F/T 交叉引用自洽; covers=policy/type-whitelist-closed,policy/resource-not-in-composite,policy/numeric-no-implicit-and-finite,policy/abi-scalar-value-constraint,policy/type-reference-closed-check,policy/optional-json-expression,policy/json-canonicalization,policy/resource-no-ownership-out-pointer,policy/no-raw-pointer,policy/ownership-scope-and-default,policy/ownership-transfer-constraint,policy/dsl-to-idl-mapping,policy/ofstd-single-abi-boundary; reviewed=Claude; datetime=2026-06-04T22:33:20+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active 状态，并已迁移到当前 `SpecV1` 外壳；RFC-0009 已补齐 composite 内 bytes/int64/uint64 的稳定 wire，RFC-0010 已补齐顶层 optional `out_present` 顺序与浮点 canonical spelling。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持本文作为 14 primitive、named enum carrier、受限参数方向、resource_result 与 JSON value wire 的字段级 SSOT。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

RFC-0014 的窄整数、enum carrier 与受限 scalar out 已完成既有验收；RFC-0016 已冻结 resource_result 的 independent/dependent 字段闭集并建立 Compiler、Schema、VIR022 与 Generator focused 证据。Collections 的 Value、Core、双轨、六 SDK 与 matrix 仍按 Plan 0027 后续 feature 推进，当前不得据此宣称 v0.4.0 完成。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.7 | 2026-08-15 | 同步accepted RFC-0016：冻结resource_result independent/dependent字段、VIR022与Generator canonical依赖建边边界。
- 1.6 | 2026-08-13 | 修正范围摘要为14 primitive，与正文闭集及RFC-0014同源。
- 1.5 | 2026-08-13 | 同步 RFC-0014：类型闭集增至14 primitive，固定 named enum int32 carrier 与尾部 scalar/enum params.direction=out。
- 1.4 | 2026-08-13 | 同步 RFC-0013：删除第二前缀，固定 Foundation C 类型与 DSL/IDL 契约同源派生边界。
- 1.3 | 2026-07-18 | 同步 RFC-0010：固定顶层 optional `out_present` 参数顺序与 Ryu32/Ryu64 浮点 canonical spelling。
- 1.2 | 2026-07-18 | 同步 RFC-0009：固定 composite 内 bytes 标准 Base64、int64/uint64 规范十进制字符串与 schema-directed decode。
- 1.1 | 2026-06-04 | 从 `UniversalV1` 升级为 `SpecV1` 强模板，补齐 P/F/T，正文语义不变。
- 1.0 | 2026-06-03 | 从 `SPEC-IDL-IR.md` P4 机械拆分为子文档，保留原章节正文语义。
