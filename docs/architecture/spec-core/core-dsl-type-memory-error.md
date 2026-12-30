---
id: ofsl-architecture-spec-core-dsl-type-memory-error
type: doc.spec
protocol: aiep@1.0
template: SpecV1
status: active
module: docs
version: "1.1"
datetime: "2026-12-21T12:30:00+08:00"
---

# title [SPEC-Core：DSL 映射、类型系统、内存与错误模型展开规则]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

无损承载 OFSL-Core §C1–§C4 的 DSL→IR→IDL 映射、IDL v1 类型闭集与 ownership、内存模型、错误码段位及 OFSLError 跨语言契约细则。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 本规格的系统介绍、目标读者和地位 |
| `scope` | 本规格涵盖与不涵盖的内容边界 |
| `requirements` | 展开主题章节速查索引 |
| `principles` | 无损迁入的详细规范条款与规则细表 |
| `structuredRules` | 可审计的约束规则 |
| `featureList` | 本规格覆盖的可追踪规范条目 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前状态和迁移说明 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL-Core.md](../OFSL-Core.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本规格是 `OFSL-Core.md` 的二级展开文档，无损承载 §C1（DSL → IR → IDL 映射）、§C2（类型系统与 ownership / resource）、§C3（内存模型）与 §C4（错误模型与 `OFSLError`）完整细则。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

为解决 `OFSL-Core.md` 超 40 KB 问题，在 v2.20 G1 Wave 0-B0 纯结构预拆中迁入 §C1–§C4 展开细则；既有语义与待议契约保持原状。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 编译器、C++ Core、Runtime 与 SDK 开发者及审查者。先读 `OFSL-Core.md` 总纲，再按 §C1–§C4 查阅本文；字段级 schema 见 `SPEC-IDL-IR`。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 `OFSL-Core.md` §C1–§C4 规则展开；不覆盖 §C5–§C8（见 `core-pass-sdk-capi-generator.md`）或 §C9（见 `OFSL-Core.md`），不替代 `SPEC-IDL-IR` / `SPEC-CAPI`。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

| 范围 | Core 章节 | 内容边界 |
|---|---|---|
| DSL 映射 | §C1 | 类型归一、生命周期、IDL 根字段、v2.0 exposure、IRCanonicalize |
| 类型系统 | §C2 | 类型闭集、optional、ownership、无裸指针、resource 判定 |
| 内存模型 | §C3 | 总则、v1 `ofsn_alloc/free`、v2.0 quartet、ABI 整数宽度 |
| 错误模型 | §C4 | 错误段位、`ofsn_status_t`、分层职责与 `OFSLError` |

不在本文：C3.4/C3.5/C3.3/§C9 留 `OFSL-Core.md`；§C5–§C8 见 `core-pass-sdk-capi-generator.md`。

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

| § | 展开主题 | `principles` 子节 |
|---|---|---|
| C1 | DSL → IR → IDL 映射与 Canonicalize | `c1CompilerMapping` |
| C2.1 | 类型闭集、复合构造器与数值规则 | `c2TypeClosedSet` / `c2NamedKindAndNumeric` |
| C2.2–C2.3 | `ownership` 与无裸指针原则 | `c2OwnershipAndNoRawPtr` |
| C2.4 | `resource` 判定与生命周期 | `c2ResourceJudgment` |
| C3 | 内存模型与 ABI 整数宽度 | `c3MemoryModel` |
| C4 | 错误段位、分层与 `OFSLError` | `c4ErrorRanges` / `c4ErrorLayerAndContract` |

## principles [规范细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### c1CompilerMapping [C1 DSL → IR → IDL 映射与 Canonicalize 规则]

**C1.2 编译器三大归一规则（SemanticPass / IRCanonicalize 范畴）**

1. **DSL TS 类型 → IDL 闭集类型**：DSL 的 TS 类型写法不得直接进入 IR / IDL；编译器必须把受限 TS 形态归一为 §C2 的 IDL 类型引用结构。
2. **DSL 方法名 / 资源元数据 → 生命周期 / 普通函数**：service context 的 `create()` / `destroy()` 自动识别为 `services.<Service>.lifecycle.create/destroy`；resource 通过 `@ofsl.lifecycle create=<method> destroy=<method>` 显式绑定本 service 内的方法，并在 IR / IDL 中统一落到 `types.<Resource>.lifecycle.create/destroy`；其余方法进入 `services.<Service>.functions`。
3. **DSL 元数据 → IDL 根字段**：`@ofsl.file.module` → IDL `namespace`；`@ofsl.file.idlModule` → IDL `module`；首段必须等于 `ofsl`，第二段必须等于 `module` 字段值。

**C1.4 v2.0 exposure 元数据（目标契约，实施 pending）**：`exposure`、`publicOwner`、`publicSubject`、`publicVerb` 与 resource capability 只能由 DSL JSDoc 声明，经 Semantic/IR/Verify 机械进入 v2.0 IDL；registry、目录、方法名和 Generator 不得推断或覆盖。缺失、重复、冲突与 repo-wide symbol collision 由唯一 `VerifyIRPass` fail-fast。

**C1.3 IRCanonicalize 边界**

- **允许**：字段顺序排序、补全派生标记（`_canonical` / `_derivedFrom`）、消除别名。
- **禁止**：修改方法语义、参数类型、错误码值——任何改变对外契约的变换一律 fail-fast。

引用：完整 Pass 实现细节见 [`../spec-compiler/pass-chain.md`](../spec-compiler/pass-chain.md)；`VerifyIRPass` 红线见 [`../spec-compiler/verify-ir-pass.md`](../spec-compiler/verify-ir-pass.md)；DSL 语法、AST 禁止项见 **SPEC-DSL**。

### c2TypeClosedSet [C2.1 IDL v1 类型闭集与复合构造器约束]

**C2.1 IDL v1 类型闭集（白名单）**：IDL v1 采用白名单闭集，未列入闭集的任何类型名、构造器、字段形态或 `kind` 值均非法，Compiler / Validator Fail-Fast。该闭集是 v1 历史 baseline，不得被 v2.0 原地扩展。

**原语类型（10 个）**：

| IDL 类型 | 语义 | C ABI 映射 | TS/JS 映射 |
|---------|------|-----------|-----------|
| `void` / `bool` / `int32` / `uint32` / `int64` / `uint64` / `float32` / `float64` / `string` / `bytes` | 见 SPEC-IDL-IR §6.1 | 固定宽度类型 + 显式长度 buffer | `boolean` / `number` / `bigint` / `string` / `Uint8Array` |

**复合构造器（3 个）**：

- `{ "type": "array", "items": T }` → UTF-8 JSON buffer → `T[]`
- `{ "type": "map", "key": { "type": "string" }, "value": T }` → UTF-8 JSON buffer → `Record<string, T>`
- `{ "type": "optional", "item": T }` → JSON `null` 表空 → `T | null`

**optional JSON 语义（强制）**：

- 函数顶层 `returns: optional<T>` 在 C ABI / WASM 边界仅由 `out_present` 表达空值。
- `struct` 内的 `optional<T>` 字段必须保留字段 key，空值统一写为 JSON `null`；`optional` 是"必存在 key + 可为 `null`"，禁止用缺失字段表达空值。
- `array` / `map` 内部的 `optional<T>` 元素空值统一写为 JSON `null`；禁止用缺失元素、缺失 key 或语言侧 `undefined` 表达空值。
- 复合 JSON 必须 canonical：object key 按 UTF-8 byte order 排序、无额外空白、number 最短合法表示、string 标准 JSON escape；`null` 字段不得被删除，map key 排序基于 UTF-8 原始字节序列且不做 Unicode normalization。

### c2NamedKindAndNumeric [C2.1 命名 kind、resource 复合限制与数值规则]

**命名 `kind`（3 类）**：

| `kind` | 语义 | C ABI | TS/JS |
|--------|------|-------|-------|
| `struct` | 具名对象结构 | UTF-8 JSON buffer | 普通对象 |
| `enum` | 具名枚举（编号一经发布不得修改） | `int32_t` | string literal union |
| `resource` | 不透明资源句柄（不可 JSON 序列化） | `ofsn_<m>_<r>_t*` | SDK 包装对象 |

**复合构造器对 resource 的限制（v1 fail-fast）**：

- `array<resource>` / `map<*, resource>` / `optional<resource>` 一律拒绝（resource 既不能 JSON 序列化也不能跨 wasm 实例传递）。
- `struct` 字段中禁止出现 `resource` 类型；v1 的 `resource` 只能作为函数 `params` / `returns` 的直接类型出现。
- 函数 `params` / `returns` 直接引用 `{ "type": "<R>" }` 允许；`resource` 类型引用禁止出现 `ownership` 字段。

**数值规则**：

- 不支持隐式转换、自动提升、自动窄化。
- `float32` / `float64` 跨语言契约值必须是有限值；v1 禁止 `NaN` / `Infinity`。
- 公开 C API / WASM / FFI 边界的长度、容量、偏移、计数统一用 `uint64_t`；`size_t` 仅允许在 C++ Core 内部。

**C2.v2.0 类型边界（目标契约，实施 pending）**：v2.0 在独立 IDL Schema major 中增加 host-owned `list` / `map` / `set` 逻辑值与 canonical UTF-8 JSON composite descriptor；不得建立 Memory/Collections service、资源 CRUD 或第二 carrier。v1 类型闭集、v1 schema 与 v1 IDL baseline 保持只读。

### c2OwnershipAndNoRawPtr [C2.2–C2.3 内存所有权与 IDL 无裸指针原则]

**C2.2 内存所有权（`ownership` 三值，仅适用于顶层 `string` / `bytes`）**

| 值 | 含义 | 默认场景 |
|----|------|---------|
| `caller` | 调用方负责释放 C API 分配的 buffer（用 `ofsn_free`） | `returns` 默认 |
| `transfer` | 所有权沿参数 / 返回值方向转移；`params` 表示 callee 接管，`returns` 表示 caller 接管返回 buffer 的生命周期 | 显式标注 |
| `borrow` | 临时借用（仅函数调用期间有效） | `params` 默认 |

**强制规则**：

- 顶层 `string` / `bytes` 类型的 `params` 默认 `borrow`；`returns` 默认 `caller`。
- `ownership` 禁止出现在复合构造器内部、`struct` 字段内部、`resource` 类型引用以及任意非 `string` / `bytes` 类型引用上；复合 JSON buffer 生命周期由两阶段调用协议控制。
- `resource` 不属于 `ownership` 内存所有权体系；任何 resource 类型引用出现 `ownership` 字段一律 fail-fast。
- 返回 `resource` 表示调用方获得句柄生命周期责任，销毁必须走该 resource 的 `lifecycle.destroy`；普通 `resource` 参数为调用期借用。
- `ownership: borrow` 不得出现在 `returns`。
- `ownership: transfer` 仅允许用于通过 DSL `@ofsl.holds` 明确持有输入数据的函数；普通只读计算函数不得使用 `transfer`。被调方接管后，调用方不得再访问、复用或释放该数据。
- `ownership: transfer` 仅在函数返回 `OFSN_OK` 后成立；非 `OFSN_OK` 返回时所有权仍属于调用方。
- SDK 层不得单方面改变所有权约定。

**字符串 / bytes 边界**：`string` 必须是合法 UTF-8，非法 UTF-8 映射为 `OFSN_ERR_INVALID_ARG`；`bytes` 是不透明字节序列，任何层都不得假设其文本编码。

**空值边界**：空字符串 `""` 与 `optional<string>` 的 `null` 语义严格区分，SDK / Runtime 不得自动互转。

**C2.3 IDL 无裸指针原则**：需要"指针语义"时，统一使用以下映射（禁止用 `bytes` 传序列化句柄地址）：

| C 中常见指针用途 | IDL 正确做法 |
|----------------|------------|
| out-pointer（返回值）| 写进 `returns`，Generator 自动生成 out-param |
| 对象引用 / 句柄 | `resource` 类型 + `lifecycle.create/destroy` |
| 大 struct 按引用 | 建模为 `resource`（赋予 lifecycle）|
| in-out 双向参数 | 拆为 in param + out returns（v1 不支持 in-out）|

引用：完整字段级 schema、struct vs resource 详细规则见 **SPEC-IDL-IR §6 / §7.2**。

### c2ResourceJudgment [C2.4 resource 强制判定与生命周期硬约束]

**C2.4 resource 强制判定规则**：满足以下任一条件的类型，必须定义为 `resource`：

- 需要显式释放（`close` / `dispose` / `destroy`）。
- 持有外部资源（文件、socket、数据库连接、加密上下文、平台句柄等）。
- 生命周期跨多个函数调用。
- 不可序列化为纯 JSON 值。
- 需要通过 `lifecycle.create/destroy` 表达跨边界句柄生命周期。

不满足以上条件的纯数据对象，必须定义为 `struct` / `enum` / 普通值类型，禁止伪 `resource`。

**禁止建模**：

| 错误做法 | 原因 | 正确做法 |
|---------|------|----------|
| 用 `struct { id: string }` 表示连接 / 会话 / 上下文 | 将长生命周期对象伪装成可序列化值 | 定义为 `resource` |
| 用 `bytes` 传递句柄地址 | 泄露内存地址且破坏 ABI / WASM 隔离 | 使用 `resource` + C 不透明句柄 |
| 无生命周期需求却定义 `resource` | 制造不必要的释放语义和 SDK 状态 | 使用 `struct` / `enum` / 原语 |

**resource 生命周期硬约束**：

- 每个 `resource` 必须具备标准生命周期：创建归一为 `lifecycle.create`，销毁归一为 `lifecycle.destroy`。
- DSL 层 resource 生命周期可绑定领域方法名（如 `open` / `close` / `dispose`），但 IR / IDL 中必须统一落到 `lifecycle.create` / `lifecycle.destroy`。
- C API 命名必须统一为机械模板：service context 使用 `ofsn_<m>_create` / `ofsn_<m>_destroy`；resource 使用 `ofsn_<m>_<resource>_create` / `ofsn_<m>_<resource>_destroy`。禁止暴露 `open` / `close` / `dispose` / `free` 等生命周期别名作为稳定 ABI。
- 定义了 `resource` 但缺失 `lifecycle.destroy` 一律 fail-fast。
- resource handle 必须满足 `CREATED → ACTIVE → DESTROYED` 单向状态机；`NULL`、未初始化或已 destroy 句柄传入任意 resource 函数必须返回 `OFSN_ERR_NOT_INITIALIZED`。
- resource destroy 在 ABI 边界必须幂等：重复销毁已销毁句柄不得 double free / crash，必须返回 `OFSN_ERR_NOT_INITIALIZED`。SDK 在 destroy 成功后必须将本地 handle 置为 `null` / invalid，禁止再次传入 C API。

### c3MemoryModel [C3 内存模型与跨 ABI 整数宽度]

**C3.1 总则（4 条）**

| 总则 | 内容 |
|------|------|
| **谁分配谁释放** | v1 C API 分配的内存由调用方调用 `ofsn_free` 释放（caller 侧分配走 `ofsn_alloc`）；v2.0 使用 allocator quartet；两者均不持有调用方传入的 buffer（除非契约明确说明生命周期延长）|
| **所有权转移** | 若 API 转移顶层 `string` / `bytes` buffer 所有权，须在 IDL 用 `"ownership": "transfer"` 标注；`resource` 生命周期转移由 `lifecycle.create/destroy` 与 C API 约定表达 |
| **长生命周期对象** | 通过 `ofsn_<m>_create` / `ofsn_<m>_destroy` 配对管理；RAII 属 C++ Core 内部实现，不得泄露到 C API 语义 |
| **线程安全** | 默认同一句柄非线程安全；若 API 线程安全，须在 IDL `attributes.thread_safe: true` 显式声明 |

**C3.2 v1 `ofsn_alloc` / `ofsn_free` 强制规则**：该规则仅适用于 v1 baseline 与历史兼容资产；任何 v1 caller（含 C++ SDK、TS SDK 经 WASM、Node.js N-API、PHP FFI）：

- 必须用 `ofsn_alloc` 分配传给 C API 的 buffer；必须用 `ofsn_free` 释放 C API 返回的 buffer。
- 禁止用宿主侧 `malloc` 分配后传入 C API（跨 CRT/堆释放 UB；Windows 多 CRT 同时存在会立即崩溃）。
- 禁止与 wasm `_malloc` / `_free`、C++ `new` / `delete` 混用。
- WASM 路径上 `_malloc` / `_free` 仅供 `@openfsn/ofsl-runtime` 内部包装；外部一律走 `ofsn_alloc` / `ofsn_free`。
- Native 路径上 `ofsn_alloc` 内部包装 OFSL Runtime 自己的分配器（默认 `malloc`，可替换为 mimalloc 等），caller 永远只见 `ofsn_alloc` / `ofsn_free`。
- `ofsn_alloc` 返回的内存至少满足 C `max_align_t` 对齐；Generator / SDK 不得假设更弱对齐。

**C3.3 v2.0 allocator quartet 与安全限额生成链（RFC-0055）**：`cpp/runtime/ofsn_alloc.h` 暴露 `ofsn_malloc` / `ofsn_calloc` / `ofsn_realloc` / `ofsn_free` 四件套（严守 P6 禁混用、TS/JS 不暴露 allocator、采用 `O(1)` 指针哈希槽表/固定页登记表校验 provenance 禁 `ptr - sizeof(Header)` 解引用）；`ofsl/registry/security-limits.json`（唯一 SSOT）自动派生 `ofsn_security_limits.h` 与分层代际句柄表边界（`slotBits` 14–16 位）。

**C3.6 跨 ABI 整数宽度**

| 用途 | 必须 | 禁止 |
|------|------|------|
| 容量 / 长度 / 偏移 | `uint64_t` | `size_t` / `unsigned int` / `unsigned long` |
| 状态码 | `int32_t` | `int` |
| 指针（句柄） | `ofsn_<m>_t*` 或 `void*` | 整数地址 |

`size_t` 白名单：仅允许在 C++ Core 内部 `.cpp` 与 Native-only 头文件（不在 WASM 编译目标内）。

注：内存模型中的数据流动细节（两阶段调用协议 C3.4、异步 callback 归属 C3.5）见 [`../OFSL-Core.md#dataflow`](../OFSL-Core.md#dataflow)；multi-wasm 物理隔离（C3.3）作为安全假设见 [`../OFSL-Core.md#trustboundary`](../OFSL-Core.md#trustboundary)。

### c4ErrorRanges [C4.1 错误码全局与模块段位规划]

**C4.1 全局段位规划**

```c
typedef int32_t ofsn_status_t;
```

| 段位 | 用途 | 宏 |
|------|------|----|
| `0` | 成功 | `OFSN_OK` |
| `-1 ~ -8` | 已分配的全局通用错误 | `OFSN_ERR_NULL_PTR` / `INVALID_ARG` / `BUFFER_TOO_SMALL` / `NOT_INITIALIZED` / `NOT_SUPPORTED` / `RESOURCE_EXHAUSTED` / `BUSY` / `TIMEOUT` |
| `-9 ~ -998` | 全局通用错误预留段（新增须 RFC） | — |
| `-999` | 内部错误（C++ 异常兜底） | `OFSN_ERR_INTERNAL` |
| `-1000+` | 模块本地错误码段 | 每模块占 1000 个码段 |

**模块专属段位**：`crypto` -1000~-1999；`storage` -2000~-2999；`network` -3000~-3999；`platform` -4000~-4999。

IDL `errors.values` 必须使用模块本地正整数（`1, 2, 3, ...`）；`0` 保留为未定义错误，禁止使用；输出必须按数值升序稳定排序。

### c4ErrorLayerAndContract [C4.2–C4.4 错误分层、职责与 OFSLError 契约]

**C4.2 全局错误码 vs 模块本地错误码（关键分层）**

| 错误层 | IDL `errors` 是否声明 | 函数何时返回 | SDK 错误处理 |
|--------|-------------------|-------------|-------------|
| **全局通用** | 不声明（隐含） | 任何函数任何时候 | 必须始终覆盖，不得因 `errors:[]` 跳过 |
| **模块本地业务** | 必须显式声明（即使 `errors:[]` 也须存在） | 仅声明的函数返回 | 按模块本地错误码命名映射 |

**强制规则**：

- IDL `errors.values` 使用模块本地正整数（`1, 2, 3 ...`），不直接等于 C ABI 状态码。
- Generator 按 `global_code = -(module_base + local_value)` 自动映射（如 `crypto.INVALID_KEY=1` → `ofsn_status_t = -1001`）。
- 一旦发布，`errors.values` 中的 `name -> value` 映射不可变更；仅允许追加新的错误项。
- IDL `errors` 中禁止列出全局错误码名称（避免重复定义、与段位冲突）。
- 禁止手工硬编码全局错误码或 `OFSN_<MODULE>_ERR_*` 宏的具体数值。

**C4.3 各层错误处理职责**

| 层 | 职责 |
|----|------|
| C API | 所有函数返回 `ofsn_status_t`；`0` 为成功，负数为错误 |
| C++ Core | 内部可使用异常，但必须在 C API 边界捕获并转换为 `ofsn_status_t`；不得跨 C 边界穿越 |
| 各语言 SDK | Generator 产出绑定将非零值映射为 `throw new OFSLError(...)` 或同等异常 |

**C4.4 `OFSLError` 跨语言契约（4 字段）**：当前默认 active SDK target（`ts`、`cpp_sdk`）暴露的 `OFSLError` 类必须包含同名同语义字段；显式生成 frozen compatibility target 时也必须复用同一 C ABI 状态来源，但不构成默认 v1 门禁：

| 字段 | 类型 | 来源 |
|------|------|------|
| `module` | string | 产生错误的 OFSL 模块名（如 `"crypto"`），SDK 自动填充 |
| `code` | int32 / number | `ofsn_status_t` 原始值 |
| `name` | string | `ofsn_status_name()` 返回的错误宏名（全局 `OFSN_ERR_*` 或模块 `OFSN_<MODULE>_ERR_<NAME>`）|
| `message` | string | `ofsn_status_message()` 返回的 UTF-8 描述 |

引用：完整错误码表、`ofsn_status_message` / `ofsn_status_name` 实现规则见 **SPEC-CAPI §14**。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/core-dsl-canonicalize: Compiler 须把受限 TS 归一为 IDL 闭集并映射 lifecycle/元数据，v2.0 exposure 仅来自 DSL JSDoc，IRCanonicalize 禁改契约; bind=feature/core-c1-mapping
- policy/core-type-ownership: IDL v1 类型闭集与 optional JSON 保持只读，resource 禁入复合结构且禁带 ownership，遵循无裸指针与生命周期状态机; bind=feature/core-c2-types
- policy/core-memory-abi-width: 跨 ABI 分配遵循谁分配谁释放（v1 ofsn_alloc/free，v2.0 quartet），禁混用宿主/wasm/C++ 堆，长度用 uint64_t、状态用 int32_t; bind=feature/core-c3-memory
- policy/core-error-layering: ofsn_status_t 按全局与模块千位段映射，errors.values 只列正整数且禁列全局名，C++ 异常禁穿 C ABI 并映射 4 字段 OFSLError; bind=feature/core-c4-errors

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/core-c1-mapping: done: 承载 OFSL-Core §C1.2–§C1.4 DSL 映射与 Canonicalize 规则; type=doc; files=docs/architecture/spec-core/core-dsl-type-memory-error.md; tests=docs/architecture/spec-core/core-dsl-type-memory-error.md
- feature/core-c2-types: done: 承载 OFSL-Core §C2.1–§C2.4 类型闭集、ownership 与 resource 规则; type=doc; files=docs/architecture/spec-core/core-dsl-type-memory-error.md; tests=docs/architecture/spec-core/core-dsl-type-memory-error.md
- feature/core-c3-memory: done: 承载 OFSL-Core §C3.1–§C3.3 与 §C3.6 内存与整数宽度规则; type=doc; files=docs/architecture/spec-core/core-dsl-type-memory-error.md; tests=docs/architecture/spec-core/core-dsl-type-memory-error.md
- feature/core-c4-errors: done: 承载 OFSL-Core §C4.1–§C4.4 错误段位与 OFSLError 契约; type=doc; files=docs/architecture/spec-core/core-dsl-type-memory-error.md; tests=docs/architecture/spec-core/core-dsl-type-memory-error.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/spec-core-c1-c4-split: pass: 从 OFSL-Core.md 纯结构无损迁移 §C1–§C4 至 SpecV1 子文档，语义零变更且各子节均低于 2000 码点; covers=policy/core-dsl-canonicalize,policy/core-type-ownership,policy/core-memory-abi-width,policy/core-error-layering; reviewed=OFSL-doc-engineer; datetime=2026-12-21T03:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active；已完成 `OFSL-Core.md` §C1–§C4 纯结构拆分。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

与 `OFSL-Core.md` 总纲协同承载 §C1–§C4 展开细则。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成 C1–C4 无损迁移与 `SpecV1` P/F/T 绑定，既有语义零变更。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1 | 2026-12-21 | 生效落地 `RFC-0053`/`0055`/`0056`：补入 `*.ofsl-types.ts` 受控导入（IDL 自包含）、6 维 `@ofsl.target_support`、`ofsn_alloc.h` 四件套 `O(1)` 校验与 `ofsn_security_limits.h` 边界。
- 1.0 | 2026-12-21 | 从 `OFSL-Core.md` 纯结构拆分创建，无损承载 §C1–§C4 细则。
