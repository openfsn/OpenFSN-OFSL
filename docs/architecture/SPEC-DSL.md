---
id: ofsl-architecture-spec-dsl
type: doc.spec
protocol: aiep@1.0
template: SpecV1
status: active
module: docs
version: "1.7"
datetime: "2026-12-21T12:30:00+08:00"
---

# title [SPEC-DSL：受限 TypeScript 契约源语法与声明完整规范]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**版本**：V1.2
**地位**：本文档承载 OFSL DSL（受限 TypeScript 子集）的**完整字段级语法规范**。
**前置阅读**：本文档假设读者已加载 `OFSL-Architecture.md`（主文档）+ `OFSL-Core.md`（特别是 §C1 DSL→IR→IDL 映射规则）。

---

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级架构 SSOT |
| `overview` | 本规格的系统介绍、目标读者和地位 |
| `scope` | 本规格涵盖与不涵盖的内容边界 |
| `requirements` | DSL 文件粒度、元数据、声明语法、AST 禁止项与类型映射速查 |
| `principles` | DSL 语法与类型映射字段级规范 |
| `structuredRules` | 可审计的 DSL 语法硬约束 |
| `featureList` | 本规格覆盖的可追踪规范条目 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前状态和迁移说明 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL-Architecture.md](OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文档定义 OFSL DSL（受限 TypeScript 子集）的完整字段级语法规范，是 DSL 契约源书写、Compiler Parse / Semantic Pass 与静态门禁脚本的主参考。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSL 以 `.ofsl.ts` 作为唯一契约书写面，经 AST、IR 与 IDL 单向发射多语言 SDK；本规格把契约单元粒度、声明 allowlist、类型映射和 fail-fast 边界固化为可审计规则。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 模块开发者、DSL 编译器维护者、AI 协作代理和 Code Review 审查者。建议先读 `OFSL-Architecture.md`（主文档）与 `OFSL-Core.md` §C1（DSL→IR→IDL 映射规则），再用本文判定 `.ofsl.ts` 契约源的语法合规性。需要 IDL / IR 字段级或 Pass 链实现判断时回到对应 SPEC。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文覆盖契约单元、文件元数据、service/resource/struct/enum 声明、AST 禁止项、DSL→IDL 类型映射及权限/所有权标签；不定义 IDL/IR schema、Generator、C API 或 SDK 实现。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

**本文档涵盖**：

- DSL 契约单元粒度规则（一单元一文件一 service，SDK manifest 可组合多单元）
- 文件头元数据（`@ofsl.file.*` 标签）
- 契约类与 resource 声明语法
- AST 级禁止项（编译器 Parse / Semantic Pass 必拦）
- AST 正向 allowlist（默认拒绝）见 `SPEC-Executable-Contracts §6.2`
- 发射命令（CLI 入口）

**不在本文档**：

| 内容 | 去 |
|------|---|
| IDL / IR 字段级 schema、`types` / `services` / `errors` 完整结构 | SPEC-IDL-IR |
| Pass 链各 Pass 实现细节、`VerifyIRPass` 红线列表 | SPEC-Compiler |
| C API 命名映射、Runtime 共享头 | SPEC-CAPI |
| 仓库目录结构、命名规则全貌 | SPEC-Repo |

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

**章节速查**：

| § | 标题 |
|---|------|
| 5.1 | 文件与模块粒度（强制规则） |
| 5.2 | 文件头元数据（必填） |
| 5.3 | 契约类与 resource 声明（核心语法） |
| 5.4 | 发射命令 |
| 5.5 | AST 级禁止项 |
| 5.6–5.8 | 类型映射、权限/所有权/@ofsl.target_support、数字标注与 helper |

## principles [DSL 语法细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

本节承载 DSL 字段级规范正文；`requirements` 节仅作为章节速查索引。

### fileGranularity [文件与模块粒度]

**5. DSL 语法核心规范（受限 TS 子集）**

- **仅使用 TypeScript 语法**（**受限的子集**）。
- 后缀 **`.ofsl.ts`**，与实现用 `.ts` 区分，便于检索与定向校验。

**5.1 文件与模块粒度（强制规则）**

| 项 | 要求 |
|----|------|
| 后缀 | `.ofsl.ts`（全小写） |
| 编码 | UTF-8，无 BOM |
| 位置 | `ofsl/dsl/modules/<idlModule>/<idlModule>.ofsl.ts`（首段目录 **必须** 等于 `@ofsl.file.idlModule`） |
| 解析 | TypeScript 5.x `createSourceFile` 无解析诊断 |
| 文件粒度 | **一契约单元一文件**：每个 `idlModule` 仅一个 `.ofsl.ts` 入口；多文件同一 `idlModule` → fail-fast |
| service 粒度 | **一契约单元一 service**：入口文件内**有且仅有**一个 `export default abstract class`；出现 `>= 2` 个契约类 → fail-fast |
| SDK 组合 | 一个 SDK module MAY 由 manifest 显式列出多个 `idlModule` 契约单元；禁止 glob、目录顺序或 partial class 隐式聚合 |
| 类型来源 | 仅放行受控 `*.ofsl-types.ts` `import type` 纯类型导入（普通跨文件 import 继续 fail-fast，IDL 必须保持自包含，`RFC-0053`/`0055`）；禁 `_ext` 与版本后缀（`RFC-0053`）；**禁止**入口 `export` 来自其它文件的契约类 |

**为什么强制"一契约单元一 service"**：

1. **C ABI 命名清晰**：`ofsn_<module>_<action>` 在 service 维度只有一种含义；不需要在 C 函数名里再编 service 段，跨语言映射零歧义。
2. **`binaryUnit` 隔离对齐**：按 `binaryUnit` 合编单 `.wasm` 实例（同 `binaryUnit` 内多契约单元可共享单实例与受控句柄；跨 `binaryUnit` 门面组合仅值传递，不得传句柄）。
3. **拆分策略统一**：当 SDK 功能过大时，拆成多个独立 `idlModule` 契约单元并由 SDK manifest 组合，而不是 partial merge 同一 service。

**拆分软上限**：单 `.ofsl.ts` 建议不超过 **1500 行**；达到独立职责边界时应提前拆契约单元，不得等到上限后继续扩张。新增 SDK 模块或依赖边仍须 RFC。

### fileMetadata [文件头元数据]

**5.2 文件头元数据（必填）**

所有 `ofsl/dsl/modules/` 下的契约源，文件**前 60 行**内必须包含以下标签（推荐块注释 `/** ... */`，也可 `//` 行注释）：

```typescript
/**
 * @ofsl.file.module    ofsl.crypto        // 逻辑命名空间；格式：^ofsl\.[a-z][a-z0-9_.]{0,127}$
 * @ofsl.file.idlModule crypto             // 模块 ID；格式：^[a-z][a-z0-9_]{0,63}$
 * @ofsl.file.version   1.0.0              // semver
 * @ofsl.file.since     1.0.0              // 可选：首次引入版本
 */
```

| 标签 | 用途 |
|------|------|
| `@ofsl.file.module` | 写入 IDL 根字段 `namespace` |
| `@ofsl.file.idlModule` | 写入 IDL 根字段 `module`，并决定文件落点目录名 |
| `@ofsl.file.version` | 模块 semver |
| `@ofsl.file.since` | 可选；首次引入版本 |

**强制规则**：

- 元数据块**之前**禁止出现 `import` / `export` / 其他代码。
- 静态门禁脚本（`scripts/quality/check-ofsl-dsl-meta.mjs`）在仓库级校验元数据合规。

**v2.0 declaration metadata 边界（目标契约，实施 pending）**：公开函数、类型与 resource 的 exposure、`publicOwner`、`publicSubject`、`publicVerb` 与 resource capability 只能由本契约源的 JSDoc 元数据声明，并由 Compiler 机械投影到 IR/IDL。`ofsl/registry`、目录名、方法名或 Generator 不得补全、覆盖或推断这些语义；每个 declaration 缺失、重复、冲突或无法投影时必须由唯一 `VerifyIRPass` fail-fast。v1 文件元数据与 v1 IDL baseline 保持不变。

### serviceContract [service 契约类]

**5.3 契约类与 resource 声明（核心语法）**

**5.3.1 service 契约类**

入口文件**有且仅有**一个 `export default abstract class`；方法须为 `abstract`（无方法体）。构造器与实例字段**不参与**发射。

```typescript
/**
 * @ofsl.file.module    ofsl.crypto
 * @ofsl.file.idlModule crypto
 * @ofsl.file.version   1.0.0
 */
import type { CryptoAlgorithm, EncryptResult } from './crypto.ofsl-types';

export default abstract class Crypto {
  /** 创建实例（生命周期 create） */
  abstract create(): void;

  /** 销毁实例（生命周期 destroy） */
  abstract destroy(): void;

  /** 设置加密密钥 */
  abstract setKey(key: Uint8Array): void;

  /** 加密数据，返回密文与 nonce */
  abstract encrypt(data: Uint8Array): EncryptResult;

  /** 解密数据，返回明文 */
  abstract decrypt(data: Uint8Array, nonce: Uint8Array): Uint8Array;
}
```

**lifecycle 识别规则**：DSL 编译器通过**方法名**识别 service context 生命周期方法（无需装饰器）：

| DSL 方法名 | IDL 字段 | Generator 产出 |
|-----------|---------|---------------|
| `create()` | `lifecycle.create: true` | `ofsn_<m>_create(ofsn_<m>_t** out_ctx)` |
| `destroy()` | `lifecycle.destroy: true` | `ofsn_<m>_destroy(ofsn_<m>_t* ctx)` |
| 其他方法名 | 进入 `services.<ServiceName>.functions` | `ofsn_<m>_<snake_action>(ofsn_<m>_t* ctx, ...)` |

**强制规则**：

- `create` / `destroy` 返回值必须为 `void`，参数须为空。
- C 侧自动补 `ctx` 参数；`<ServiceName>` 在 IDL 中必须等于 `idlModule` 的 PascalCase 形态（`crypto` → `Crypto`）。

v2.0 的 service/function public symbol 不从上述生命周期命名规则隐式推断；普通 operation 的 `publicSubject` / `publicVerb` 必须来自显式 exposure metadata，目标 C 符号为全局唯一 `ofsn_<subject>_<verb>`；仅 accepted reviewed-ledger one-shot 可 subject-only。该投影在 v2.0 schema/generator 实现完成前保持 pending。

### parameterDirection [参数方向标签]

**5.3.1A `@ofsl.out` 受限多标量输出**

方法注释 MAY 使用一次 `@ofsl.out <param>[, <param>...]`，按 DSL 参数声明顺序列出附加输出参数。`SemanticPass` 将被列出的参数机械投影为 IR/IDL 对应 `params[i].direction: "out"`；未列出的参数不物化 `direction` 字段，其 canonical 语义为 `in`。

**强制规则**：

- 每个名称必须恰好引用本方法一个已声明参数；未知、重复、乱序或多个 `@ofsl.out` 标签必须 fail-fast。
- 从首个 out 参数起到参数列表末尾必须全部为 out；禁止 `in/out/in` 交错。
- out 类型只允许 `bool`、十个 fixed numeric primitive（`int8` 至 `float64`）或本契约声明的 named enum；`void`、`string`、`bytes`、array、map、optional、struct、resource 均禁止。
- 含 out 参数的方法返回类型必须为 `void`；v0.2 禁止混合普通 `returns` 与显式 out，禁止 `inout`、`@ofsl.in` 或其它方向标签。
- out 参数不得携带 `@ofsl.ownership` 或 `@ofsl.holds`；`create` / `destroy` 仍必须无参数。
- 参数方向属于函数参数槽位，不属于 typeRef；Compiler 不得从参数名、类型或方法名推断方向。

### resourceDeclaration [resource 声明]

**5.3.2 资源（resource）声明语法**

带生命周期的不透明状态对象（如文件句柄、连接、流等）须声明为 `resource`。语法形式：在入口文件内（service 类之外，或单独 `*.ofsl-types.ts`）使用 `interface` + `@ofsl.kind` 标签：

```typescript
/**
 * 文件资源句柄（不可序列化为 JSON，按引用传递）
 *
 * @ofsl.kind     resource
 * @ofsl.lifecycle create=open destroy=close
 */
export interface FileHandle {
  // 声明体留空：resource 不暴露字段，仅用作类型引用
}
```

| `@ofsl.*` 标签 | 含义 |
|---------------|------|
| `@ofsl.kind resource` | 必填；告知 DSL 编译器该 interface 应发射为 IDL `kind: "resource"` |
| `@ofsl.lifecycle create=<m> destroy=<n>` | 必填；声明本 service 内**与该 resource 的 create / destroy 对应的方法名** |

**强制规则**：

- v1 阶段 resource **必须**由声明它的同模块的同 service 创建与销毁；跨模块 resource 引用 v1 默认禁止（详见 SPEC-IDL-IR §7.2）。

### structEnumDeclaration [struct 与 enum 声明]

**5.3.3 struct / enum 声明语法**

`struct` 的公开 canonical 写法是 `interface` 或对象 `type alias`；`interface` 可用 `@ofsl.kind struct` 显式标注，未标注其它 kind 时仍按 struct 发射。对象 `type alias` 的右侧必须是类型字面量。`enum` 通过 `@ofsl.kind enum` 标签发射：

```typescript
/**
 * 加密结果
 *
 * @ofsl.kind struct
 */
export interface EncryptResult {
  ciphertext: Uint8Array;
  nonce:      Uint8Array;
}

export type EncryptEnvelope = {
  result: EncryptResult;
  labels: Record<string, string>;
};

/**
 * 加密算法枚举
 *
 * @ofsl.kind enum
 */
export const enum CryptoAlgorithm {
  AES_GCM           = 1,
  CHACHA20_POLY1305 = 2,
}
```

**强制规则**：

- `struct`：MUST 使用 `interface` 或对象 `type alias`；字段类型必须能映射到 IDL 闭集（见 OFSL-Core §C2 / SPEC-IDL-IR §6）。普通 data `class` MUST fail-fast，不得作为 named struct 发射。
- `enum`：用 `const enum` 形式；值必须按声明顺序显式标为从 `1` 开始的连续递增正整数，最大 `2147483647`，禁止 `0`、负数、跳号、预留、乱序或超出 `int32_t` 正上界；编号一经发布不得修改。

### emitCommand [发射命令]

**5.4 发射命令**

```bash
# 静态门禁：校验 .ofsl.ts 元数据与文件级规则（不替代编译器内 AST 检查）
node scripts/quality/check-ofsl-dsl-meta.mjs

# 从契约源经完整 Pass 链（Parse → Semantic → TypeCheck → EmitIR → IRCanonicalize → VerifyIR → EmitIDL）发射 JSON IDL
node scripts/dsl/emit-idl-from-ofsl.mjs

# CI 模式：比对已提交 IR / IDL 与发射结果，不一致则 exit 1
node scripts/dsl/emit-idl-from-ofsl.mjs --check
```

**两层门禁的边界**：

| 层 | 承担 |
|----|------|
| 仓库脚本（`scripts/quality/`） | **仓库级**门禁（文件头、命名、版本一致性）|
| DSL 编译器 Pass 链 | **所有语义 / AST / 类型相关的检查**（详见 SPEC-Compiler §9）|

引用：两层不重叠，不互相替代。

### astForbidden [AST 禁止项]

**5.5 AST 级禁止项（编译器 Parse / Semantic Pass 必拦）**

下列 AST 节点出现在 `.ofsl.ts` 或 `.ofsl-types.ts` 任意位置即由编译器立即 fail-fast，**不**由仓库脚本承担：

| 禁止项 | 拦截 Pass | 说明 |
|--------|----------|------|
| `eval(...)` / `new Function(...)` / `Function(...)` 直接调用 | ParsePass | 任何运行时代码注入；契约源应是纯声明 |
| `import` 来自 `.ofsl.ts` 文件的 service 契约类 | SemanticPass | 单 service 强制规则；只允许 `import type` 纯类型 |
| `>= 2` 个 `export default class` 或同时存在 `default` + 非 `default` 契约类 | SemanticPass | 一模块一 service |
| 类内非 `abstract` 方法（除 `static` 工厂存根外） | SemanticPass | 契约源不应有方法体 |
| service 类实例字段（含构造器赋值） | SemanticPass | 字段不参与发射 |
| service 之外的普通 data `class` | SemanticPass | named struct 仅允许 `interface` 或对象 `type alias`，禁止把运行时 class 静默当作契约 |
| 顶层语句（除 `import type` / `export default class` / `export interface` / 对象 `export type` / `export const enum` / 元数据块） | ParsePass | 防止运行时副作用 |
| 类内方法名出现 `_` / 非 `camelCase` | SemanticPass | DSL 方法名强制 `camelCase`（与 SPEC-Repo §10 一致）|
| `enum` 编号缺失、从0开始、跳号、乱序或超出 `2147483647` | SemanticPass | enum 必须从1连续递增且适配int32 carrier |
| `interface` 内 `Map<...>`、非 `Record<string, T>` 的一般 `Record<...>`、一般 union（非 `T \| null`）| SemanticPass | `Record<string, T>` 是 DSL v1 唯一 map 写法；其它 map-like / union 写法不在 IDL 闭集（详见 SPEC-IDL-IR §6）|
| 方法参数 / 返回类型为 `any` / `unknown` / `Function` / `object`（宽泛对象）| SemanticPass | 必须用具名 struct / 闭集类型 |

引用：仓库脚本（`scripts/quality/`）只承担**仓库级**门禁（文件头、命名、版本一致性）；**所有语义 / AST / 类型相关的检查都由 DSL 编译器在 Pass 链内完成**。
引用：AST 节点同时受 `SPEC-Executable-Contracts §6.2` allowlist 约束：未列入 allowlist 的 TS 语法即使未出现在本禁止项表中，也必须 fail-fast。

### typeMapping [类型映射]

**5.6 DSL → IDL 类型映射规则（SemanticPass / TypeCheckPass 范畴）**

DSL 中的 TS 类型写法**不得直接进入 IDL**；编译器必须把受限 TS 形态归一为 IDL 闭集。映射规则：

| DSL（受限 TS） | IDL（v1 闭集） |
|-------------|--------------|
| `void` | `{ "type": "void" }` |
| `boolean` | `{ "type": "bool" }` |
| canonical token `int8` / `uint8` / `int16` / `uint16` / `int32` / `uint32` / `float32` / `float64` | 对应 IDL 数字类型 |
| canonical token `int64` / `uint64` | 对应 IDL 64 位整数 |
| `string` | `{ "type": "string" }`（UTF-8） |
| `Uint8Array` | `{ "type": "bytes" }` |
| `T[]` / `Array<T>` / `ReadonlyArray<T>` | `{ "type": "array", "items": <T 映射> }` |
| `Record<string, T>` | `{ "type": "map", "key": { "type": "string" }, "value": <T 映射> }` |
| `T \| null` | `{ "type": "optional", "item": <T 映射> }` |
| `interface`（可显式 `@ofsl.kind struct`）/ 对象 `type alias` | `types.<Name>.kind = "struct"` |
| `const enum` + `@ofsl.kind enum` | `types.<Name>.kind = "enum"` |
| `interface` + `@ofsl.kind resource` | `types.<Name>.kind = "resource"` |

**关键约束**：

- 裸 `number` / `bigint` 在 DSL 中禁止作为参数或返回类型；必须直接书写 Compiler primitive registry 的 canonical token，禁止通过类型别名、注释或 import 补义。
- 一般 union（除 `T | null`）、条件类型、运行时类型断言**不属于** IDL 类型系统；若未来支持，必须先升级 IDL Schema major + DSL 子文档。

**v2.0 logical value 边界（目标契约，实施 pending）**：`list` / `map` / `set` 作为宿主 owned logical values 通过 canonical UTF-8 JSON 投影，不生成 Memory/Collections service、resource CRUD 或自有容器 ABI。该扩展只进入独立 v2.0 IDL Schema，不改变 v1 类型闭集。

### ownershipTag [所有权与持有标签]

**5.6.1 参数所有权与持有语义标签**

`ownership` 不从 TS 类型系统推断，必须由 DSL 元数据显式表达。v1 仅允许在方法 JSDoc 上声明参数级所有权：

```typescript
/**
 * @ofsl.ownership data=transfer
 * @ofsl.holds data
 */
abstract enqueue(data: Uint8Array): void;
```

| `@ofsl.*` 标签 | 含义 |
|---------------|------|
| `@ofsl.ownership <param>=borrow` | 显式声明参数为调用期借用；等价于默认值，通常不需要写 |
| `@ofsl.ownership <param>=transfer` | 声明参数 buffer 所有权转移给被调方 |
| `@ofsl.holds <param>` | 声明函数语义会在调用返回后继续持有该参数数据 |

**强制规则**：

- `@ofsl.ownership <param>=transfer` 必须同时出现 `@ofsl.holds <param>`；缺失即 `VerifyIRPass` fail-fast。
- 普通只读计算函数（如 hash / encrypt / encode）禁止声明 `@ofsl.holds`，因此也禁止 `transfer`。
- `@ofsl.holds` 只允许用于顶层 `string` / `bytes` 参数；复合 JSON 参数与 `resource` 不使用 `ownership`。
- `@ofsl.holds` 是语义承诺，不进入 JSON IDL；Compiler 只用它验证 `transfer` 合法性，Generator 不得凭函数名猜测。

### permissionTag [权限声明标签]

**5.6.2 权限声明标签（Zero Trust）**

`attributes.requires` 不从方法名、模块名或实现代码推断，必须由 DSL 方法 JSDoc 显式表达。v1 仅允许在方法 JSDoc 上声明函数级权限：

```typescript
/**
 * @ofsl.requires crypto.encrypt
 */
abstract encrypt(data: Uint8Array): EncryptResult;

/**
 * @ofsl.requires []
 */
abstract create(): void;
```

| `@ofsl.*` 标签 | 含义 |
|---------------|------|
| `@ofsl.requires []` | 显式声明该函数无权限要求，映射为 `attributes.requires: []` |
| `@ofsl.requires <scope> [<scope>...]` | 显式声明该函数所需权限，映射为 `attributes.requires` 字符串数组 |

**强制规则**：

- 每个 service 方法必须恰好出现一个 `@ofsl.requires` 标签；缺失或重复均由 `SemanticPass` fail-fast。
- 权限 scope 必须使用 `"<module>.<action>"` 形态；前缀必须等于 `@ofsl.file.idlModule`，跨模块权限组合属于 v2 / RFC 范畴。
- 多个 scope 必须按 UTF-8 byte order 字典序书写且不得重复；`VerifyIRPass` 必须拒绝未排序或重复的 `attributes.requires`，不得由 `EmitIDLPass` 静默修复。
- `@ofsl.requires []` 是唯一的空权限写法；禁止省略标签来表达空数组。
- `SemanticPass` 只把该标签机械映射到 IR `attributes.requires`，不得按函数名、注释文本或模块阶段自动补权限。

v2.0 的 `publicOwner`、`publicSubject`、`publicVerb` 与 resource capability 同样必须留在 DSL JSDoc 书写面；`requires` 仍是权限唯一来源，二者均不得由 registry 或 Generator 维护第二真源。

### targetSupportTag [目标平台支持度标签]

**5.6.3 `@ofsl.target_support` 6 维目标平台支持度注解（`RFC-0056` 升级 `RFC-0040`）**

在 `.ofsl.ts` 服务类与方法 JSDoc 上声明 6 平台维度（`windows`/`linux`/`macos`/`web`/`android`/`ios`）支持度（与 `@ofsl.requires` 正交）：

```typescript
/**
 * @ofsl.target_support web=supported
 */
export default abstract class Filesystem {
  /**
   * @ofsl.target_support web=unsupported web_reason="浏览器无原生 POSIX 硬链接权限"
   * @ofsl.requires filesystem.write
   */
  abstract link(src: string, dst: string): void;
}
```

| 规则 | 约束 |
|---|---|
| 6 维与四态闭集 | 覆盖 `windows`/`linux`/`macos`/`web`/`android`/`ios` 六维；状态仅允许 `supported` \| `degraded` \| `gateway` \| `unsupported` |
| reason 强制 | 任一平台 `!= supported` 时必填对应 `<target>_reason="<原因>"`（如 `web_reason`），UTF-8 字节长度限 `1..256` B；多后端入口标 `degraded`/`gateway` 并注明分支 |
| 覆盖与类级提取 | 方法级注解覆盖服务级默认；`build-semantic-model.mjs` 须用专用类级 JSDoc 提取器**仅**读取紧邻 `export default abstract class` 的注释块解析 service 级标签（严禁混用全文件 `parsedSource.tags`） |
| `Foundation` 与单次校验 | `foundation.ofsl.ts` 空类 `Foundation` 声明 `@ofsl.target_support web=supported`（`portable_api` 继承 `{ web: "supported" }`）；仅由 `VerifyIRPass`（`VIR-024`）单次校验，Generator 禁重解析 DSL |
### numericAnnotation [数字类型标注]

**5.7 数字类型显式标注约定**

数字类型名由 Compiler 唯一 primitive registry 派生；契约直接使用 `int8`、`uint8`、`int16`、`uint16`、`int32`、`uint32`、`int64`、`uint64`、`float32`、`float64` 这十个 lowercase canonical token，禁止维护或导入手写 `primitives.ofsl-types.ts` 第二真源。

**用法**：

```typescript
export default abstract class Storage {
  abstract setLimit(maxBytes: uint64): void;
  abstract getCount(): int32;
}
```

**强制规则**：

- 数字参数 / 返回类型**必须**使用上述 canonical token；裸 `number` / `bigint` fail-fast。
- 编译器按唯一 primitive descriptor 的 canonical token 识别精确 IDL 类型，禁止从 TypeScript brand、import 路径或注释文本派生第二套类型定义。

### ofstdHelper [标准 helper]

**5.8 OFSTD 契约边界（DSL 不增加 intrinsic）**

OFSTD 与普通模块使用同一 `.ofsl.ts` 契约书写面和同一受限 TS 类型闭集，不引入 `ofstd_*`/`OFSTD_*` 第二 C ABI 或 DSL intrinsic。v0.1 reserved `foundation` 只接管 RFC-0013 批准的既有全局入口及 ABI/capability 查询；Numeric helper 从 Plan 0025/v0.2 才能以普通契约单元设计。

**规则**：

- OFSTD 公开函数、类型、常量和错误分别使用 `ofsn_*`、`ofsn_*_t`、`OFSN_*`；SDK 的 `OFSTD` 名称不映射为 ABI 前缀。
- 普通 unit 的 identity、IDL module、路径与 `ofsn_<unit>_*` 前缀同源；禁止可编辑 prefix。
- reserved `foundation` 例外必须由 Schema/Compiler/Generator 显式建模，禁止手写 header、alias 或 wrapper 绕过。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### dslSyntaxRules [DSL 语法与门禁约束]

- policy/file-module-granularity: `.ofsl.ts` 必须全小写后缀、UTF-8 无 BOM、落点目录等于 idlModule，且一契约单元一文件一 service，多文件同 idlModule 或多契约类即 fail-fast；SDK 多单元只能由显式 manifest 组合; bind=feature/file-granularity
- policy/file-header-metadata: 契约源前 60 行必须含 `@ofsl.file.module`/`idlModule`/`version` 标签且元数据块之前禁止任何代码，由静态门禁脚本仓库级校验; bind=feature/file-metadata
- policy/declaration-syntax: service须唯一default abstract class且lifecycle无参void；struct限interface/对象alias，data class拒绝；resource/enum按kind发射，enum从1连续递增至INT32_MAX且发布后不改; bind=feature/service-class,feature/resource-decl,feature/struct-enum-decl
- policy/two-layer-gate: 仓库脚本只承担文件头 / 命名 / 版本一致性仓库级门禁，所有语义 / AST / 类型检查由 DSL 编译器 Pass 链承担，两层不重叠不互相替代; bind=feature/emit-command
- policy/ast-forbidden: AST 级禁止项（eval/new Function、普通跨文件 import 仅放行受控 *.ofsl-types.ts type-only 导入且 IDL 自包含、多 default class、非 abstract 方法、service 实例字段、普通 data class、方法名含 `_`、单元名禁 _ext/小版本号、非闭集类型）必须由编译器 fail-fast; bind=feature/ast-forbidden
- policy/type-mapping-closed-set: DSL须将受限复合形态归一为IDL闭集；数值只认primitive registry canonical token，禁裸number/bigint及alias/注释/import补义；一般union/条件类型/运行时断言非法; bind=feature/type-mapping,feature/numeric-annotation

### dslTagAndBoundaryRules [DSL 标签与边界约束]

- policy/out-parameter-direction: @ofsl.out 只可列尾部连续 scalar/enum，未标记即in；含out必须returns:void，禁止未知/重复/乱序、ownership/holds、inout、复合/resource/buffer out及推断; bind=feature/parameter-direction
- policy/ownership-tag: ownership 必须由 DSL 元数据显式表达，transfer 必须同时声明 holds、只读计算函数禁 holds/transfer、holds 仅限顶层 string/bytes 参数且不进 JSON IDL; bind=feature/ownership-tag
- policy/permission-tag: 每个 service 方法必须恰好一个 `@ofsl.requires` 标签、scope 用 `<module>.<action>` 前缀等于 idlModule、多 scope 字典序无重复、空权限写 `[]`，SemanticPass 不得自动补权限; bind=feature/permission-tag
- policy/target-support-tag: @ofsl.target_support 覆盖 windows/linux/macos/web/android/ios 六维四态，方法级覆盖服务级、非 supported 必配 1..256 B reason；build-semantic-model.mjs 仅读 class 紧邻 JSDoc，Foundation 六维均 supported，仅 VerifyIRPass（VIR-024）单次校验; bind=feature/permission-tag,feature/service-class
- policy/ofstd-contract-boundary: OFSTD 不新增 DSL intrinsic 或第二 C ABI 前缀，公开 ABI 统一 `ofsn_*`/`ofsn_*_t`/`OFSN_*`；reserved foundation 只能按 RFC-0013 受管接收，Numeric helper 留待 v0.2; bind=feature/ofstd-helper
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/file-granularity: done: 定义一单元一文件一service及manifest组合（5.1）; type=doc; files=docs/architecture/SPEC-DSL.md; tests=docs/architecture/SPEC-DSL.md
- feature/file-metadata: done: 定义文件头元数据必填标签与校验（5.2）; type=doc; files=docs/architecture/SPEC-DSL.md; tests=docs/architecture/SPEC-DSL.md
- feature/service-class: done: 定义 service 契约类语法与 lifecycle 识别规则（5.3.1）; type=doc; files=docs/architecture/SPEC-DSL.md; tests=docs/architecture/SPEC-DSL.md
- feature/parameter-direction: done: RFC-0014受限@ofsl.out、canonical token与enum规则已同步并通过独立复核; type=doc; files=docs/architecture/SPEC-DSL.md; tests=docs/_tooling/plan/0025-ofstd-v0-2-0-numeric-math-binary-plan.md
- feature/resource-decl: done: 定义 resource 声明语法与同模块同 service 生命周期约束（5.3.2）; type=doc; files=docs/architecture/SPEC-DSL.md; tests=docs/architecture/SPEC-DSL.md
- feature/struct-enum-decl: done: 定义struct/enum及data class禁界（5.3.3）; type=doc; files=docs/architecture/SPEC-DSL.md; tests=tests/compiler/compileDsl.test.mjs
- feature/emit-command: done: 定义发射命令与两层门禁边界（5.4）; type=doc; files=docs/architecture/SPEC-DSL.md; tests=docs/architecture/SPEC-DSL.md
- feature/ast-forbidden: done: 定义 AST 级禁止项清单（编译器 Parse / Semantic Pass 必拦，5.5）; type=doc; files=docs/architecture/SPEC-DSL.md; tests=docs/architecture/SPEC-DSL.md
- feature/type-mapping: done: 定义复合类型DSL→IDL闭集映射（5.6）; type=doc; files=docs/architecture/SPEC-DSL.md; tests=tests/compiler/compileDsl.test.mjs
- feature/ownership-tag: done: 定义参数所有权与持有语义标签（5.6.1）; type=doc; files=docs/architecture/SPEC-DSL.md; tests=docs/architecture/SPEC-DSL.md
- feature/permission-tag: done: 定义权限声明标签（Zero Trust，5.6.2）; type=doc; files=docs/architecture/SPEC-DSL.md; tests=docs/architecture/SPEC-DSL.md
- feature/numeric-annotation: done: 定义数字类型显式标注约定（5.7）; type=doc; files=docs/architecture/SPEC-DSL.md; tests=docs/architecture/SPEC-DSL.md
- feature/ofstd-helper: done: 定义OFSTD共用契约、单一ABI与Foundation边界（5.8）; type=doc; files=docs/architecture/SPEC-DSL.md; tests=docs/architecture/SPEC-DSL.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc-0014-dsl-sync: pass: canonical token、enum连续编号与@ofsl.out规则经独立修后审计P0/P1为零; covers=policy/type-mapping-closed-set,policy/declaration-syntax,policy/out-parameter-direction; reviewed=Codex-main+v02-spec-fresh-audit; datetime=2026-08-13T18:04:31+08:00
- test/spec-dsl-contract-unit-docs: blocked: 契约单元与 SDK manifest 规则已通过结构检查和独立架构复核，但 AIAudit 被工作区受保护配置 `.openfsn/aiaudit/AiAudit.config.js` 的既有改动阻塞; covers=policy/file-module-granularity; reviewed=Codex; datetime=2026-07-15T12:05:32+08:00
- test/spec-dsl-specv1-migration: pass: AIAudit 黑盒审计返回 `aiaudit.template-binding.ok`，本文 `SpecV1` 模板绑定通过；DSL 文件粒度 / 元数据 / 声明语法 / AST 禁止项 / 类型映射 / 所有权 / 权限 / helper 全部 policy 已绑定本文件 feature，P/F/T 交叉引用自洽; covers=policy/file-module-granularity,policy/file-header-metadata,policy/declaration-syntax,policy/two-layer-gate,policy/ast-forbidden,policy/type-mapping-closed-set,policy/ownership-tag,policy/permission-tag,policy/ofstd-contract-boundary; reviewed=Claude; datetime=2026-06-04T00:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active 状态。RFC-0008 已将“一模块一文件”澄清为“一契约单元一文件”；SDK module manifest 可组合多个单元，但 Compiler / registry 实现仍为 pending。IDL / IR 字段级与 Pass 链实现仍以对应 SPEC 为准。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按 RFC-0014 保持 14 primitive 与受限 @ofsl.out allowlist 同 Compiler SemanticPass、IR/IDL 和 Generator 投影同源。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已同步 RFC-0014（14 primitive/@ofsl.out）与 RFC-0040（@ofsl.target_support 类/方法注解与紧邻 JSDoc 提取规则）；Schema/Compiler/Generator 实现与负向 tsc 验收待 Plan0050 推进。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.7 | 2026-12-21 | 生效落地 `RFC-0053`/`0055`/`0056`：放行受控 `*.ofsl-types.ts` `import type`（单单元 IDL 自包含）、禁 `_ext`/小版本号，并将 `@ofsl.target_support` 升级为 6 维平台合同。
- 1.6 (RFC-0040) | 2026-12-09 | 同步 accepted RFC-0040：新增 5.6.3 `@ofsl.target_support` 服务级/方法级注解语法、紧邻 class JSDoc 提取规则与 VIR-024 单次校验边界。
- 1.6 | 2026-08-13 | 修复独立审计关联问题：DSL数值只认canonical token，enum编号与IDL values array完整同源。
- 1.5 | 2026-08-13 | 同步 RFC-0014：加入四个窄整数 token 与受限 @ofsl.out 尾部多标量输出，移除不存在的手写 primitive alias 真源。
- 1.4 | 2026-08-13 | 同步 RFC-0013：撤销 `ofstd_*`/`OFSTD_*` 第二前缀与提前 Numeric helper，固定共用 DSL/IDL 契约面和 Foundation 例外。
- 1.3 | 2026-07-18 | 对齐低风险 TS 公开 allowlist：array 三种写法、string-key Record、T|null、interface/对象 type alias；普通 data class 明确 fail-fast。
- 1.2 | 2026-07-15 | 同步 RFC-0008：一契约单元一文件一 service；SDK module manifest 可显式组合多单元，禁止隐式多文件合并。
- 1.1 | 2026-06-04 | 从 `UniversalV1` 升级为 `SpecV1` 强模板，补齐 feature / policy / test 三元追踪，正文规范语义不变。
- 1.0 | 2026-06-03 | 迁移为 AIAudit `UniversalV1` 可审计文档外壳，保留原正文语义。
