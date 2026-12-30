---
id: ofsl-architecture-spec-compiler-pass-chain
type: specification
protocol: aiep@1.0
template: SpecV1
status: active
module: docs
version: "1.2"
datetime: "2026-07-15T11:11:53+08:00"
---

# title [SPEC-Compiler：Pass 链与 Generator 总览]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本规格定义 OFSL 编译器主链路的 7 个 Pass（ParsePass → SemanticPass → TypeCheckPass → EmitIRPass → IRCanonicalize → VerifyIRPass → EmitIDLPass）的职责边界、单向数据流与主链路硬约束。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `overview` | 本规格的系统介绍、目标读者和地位 |
| `scope` | 本规格涵盖与不涵盖的内容边界 |
| `requirements` | 编译器 Pass 链与各 Pass 职责的具体规范条款 |
| `structuredRules` | 可审计的 Pass 链与各 Pass 边界硬约束 |
| `featureList` | 本规格覆盖的可追踪规范条目 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前状态和迁移说明 |
| `versionHistory` | 版本记录 |

## overview [概述]
> 要求：说明本规格的目的、背景、目标读者、范围与非目标。回答：定义的是什么、不覆盖什么。

本文由 `SPEC-Compiler.md` 在 P4 阶段机械拆分而来，承载原文 `9.1 编译器 Pass 链（v1 规范）` 的正文内容，并在本轮升级为 SpecV1 强模板。本文与入口索引共同保持原 SPEC 的 SSOT 地位；升级只重组文档结构、补齐 P/F/T 三元追踪，不新增、不删除、不改写字段级规范语义。

### systemIntro [系统介绍]
> 要求：系统功能、范围、边界：做什么、不做什么、与外部系统的关系。

本规格规定 OFSL 编译器主链路（`DSL → IR → IDL`）的 7 个 Pass 及其职责边界。它涵盖编译器设计目标、Pass 链 v1 规范、主链路硬约束，以及 ParsePass、SemanticPass、TypeCheckPass、EmitIRPass、IRCanonicalize、VerifyIRPass、EmitIDLPass 各自的职责与禁止行为。它**不**定义 VerifyIRPass 内部的红线规则编号体系（见同目录 verify-ir-pass）、Generator 产出清单（见同目录 generator-contracts）、模板引擎选型（见同目录 template-engine）或 IDL / IR 字段级规范（见 SPEC-IDL-IR）。

### targetAudience [目标读者]
> 要求：谁该读这份文档、建议阅读路径。

目标读者是 OFSL 编译器维护者、模块开发者和 AI 协作代理。读者需要判断 ParsePass、SemanticPass、TypeCheckPass、EmitIRPass、IRCanonicalize、VerifyIRPass、EmitIDLPass 的职责边界时，读取本文；需要字段级规则时回到 SPEC-IDL-IR。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

**本文档涵盖**：

- 编译器主链路设计目标（统一到 `DSL → IR → IDL`、强制 IR、可诊断、工程化）
- Pass 链 v1 规范（7 个 Pass 的串联顺序与数据流）
- 主链路硬约束（唯一 Verify、确定性投影、fail-fast、AST 冻结）
- 7 个 Pass 各自的职责与禁止行为

**不在本文档**：

| 内容 | 去 |
|------|---|
| VerifyIRPass 红线规则编号与扁平执行模型 | 同目录 verify-ir-pass |
| Generator 产出清单与稳定级别 | 同目录 generator-contracts |
| Generator 模板引擎选型 | 同目录 template-engine |
| IDL / IR 字段级规范 | SPEC-IDL-IR |

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。

**9. 编译器 Pass 链与 Generator 产出**

**设计目标**：

1. **主链路**：统一到 `DSL → IR → IDL`。
2. **强制 IR**：IR 不是可选项，而是编译器内部稳定中间层。
3. **可诊断**：所有失败必须进入稳定诊断体系，而不是散落的 `console.error + exit`。
4. **工程化**：独立包、可单测、可 CI、可做 schema 校验与生成对接。

**9.1 编译器 Pass 链（v1 规范）**

```text
ParsePass         ← TypeScript createSourceFile 解析 .ofsl.ts → AST
                    （AST 级 fail-fast：见 SPEC-DSL §5.5 禁止项表）
SemanticPass      ← 提取 service / types / errors / resource 声明；
                    校验受限 TS 语法合规（一契约单元一文件一 service 等）→ SemanticIR
TypeCheckPass     ← 只读 SemanticIR；验证类型引用存在性；检查参数 / 返回类型合法性
EmitIRPass        ← SemanticIR → IR JSON
                    （落盘 ofsl/ir/<module>/<module>.ir.json）
IRCanonicalize    ← 结构归一：字段排序、补全派生标记；禁止语义修改
VerifyIRPass      ← JSON Schema 校验 IR；策略红线检查；v1 唯一 Verify；Fail-Fast
EmitIDLPass       ← IR → JSON IDL deterministic projection
                    （落盘 ofsl/idl/<module>/<module>.json；仅投影并剥离 Class B 字段）
```

**主链路硬约束**：

1. v1 Verify 步骤**只有一处**：`VerifyIRPass`；不再保留独立的 `VerifyIDLPass`。
2. `EmitIDLPass` 是 `IR → IDL` 的确定性投影函数；只做 Class B 字段剥离与 canonical JSON 写出，**不做**额外语义校验或语义变换。
3. 任何 Pass 检测到违规立即以非零退出码终止，输出明确文件路径、行号与错误描述。
4. AST 是 compile-time transient artifact；`SemanticPass` 输出后必须冻结为 immutable view，任何下游 Pass **不得**直接依赖 AST 节点。

**9.1.1 ParsePass 职责**

- 调用 TypeScript 5.x `createSourceFile` 解析 `.ofsl.ts` 文件。
- 检查 SPEC-DSL §5.5 中 ParsePass 拦截的 AST 节点（`eval` / `new Function` / 顶层语句等）。
- 输出 AST + 解析诊断；解析失败立即 fail-fast。

**9.1.2 SemanticPass 职责**

- 从 AST 提取 service 类、struct interface、enum、resource interface 声明。
- 校验受限 TS 语法合规：
  - 一契约单元一文件一 service：入口文件内有且仅有一个契约类，且必须是唯一的 `export default abstract class`；任何第二个契约类（无论 default 与否）均 fail-fast；SDK 模块多单元组合由 manifest / Generator 处理，不在 SemanticPass 合并；
  - 类内方法须为 `abstract`；
  - 方法名 `camelCase`；
  - `enum` 值显式标号；
  - 文件头元数据齐全（详见 SPEC-DSL §5.2 / §5.5）。
- 提取 `@ofsl.kind` / `@ofsl.lifecycle` / `@ofsl.requires` / `@ofsl.ownership` / `@ofsl.holds` 标签语义。
- 输出 `SemanticIR`，作为下游 Pass 的唯一语义输入。
- `SemanticPass` 完成后 AST 必须冻结为 immutable view；下游 Pass 如需定位诊断，只能读取 `SemanticIR` 中的 source location / provenance 字段，不得重新遍历或持有 AST node。

**9.1.3 TypeCheckPass 职责**

- 只能读取 `SemanticIR`，不得访问 AST 或修改 `SemanticIR`。
- 验证所有类型引用存在性：
  - 原语类型在闭集（`int32` / `uint32` / `string` 等）；
  - 命名类型在 `types` 中已声明；
  - 复合构造器形态合规（`T[]` / `Record<string, T>` / `T | null`）。
- 验证参数 / 返回类型合法性：
  - 不使用 `any` / `unknown` / 一般 union；
  - 数字类型显式标注（用 `int32` / `uint64` 类型别名，不裸用 `number`/`bigint`，详见 SPEC-DSL §5.7）。

**9.1.4 EmitIRPass 职责**

- `SemanticIR` → IR JSON；禁止访问 AST，禁止在发射时补救语义错误。
- 落盘 `ofsl/ir/<module>/<module>.ir.json`。
- 写入时附加 Class B 字段（`_canonical: false` 等占位；后续 Pass 填充）。

**9.1.5 IRCanonicalize 职责**

- **允许**：JSON object key 稳定排序、非 ABI / add-only 语义数组的稳定化、补全 Class B internal-only 派生标记（`_canonical: true` / `_derivedFrom`）、消除别名。
- **禁止**：重排承载 ABI / add-only 语义的数组或容器输出顺序，包括 `struct.fields`、`services.*.functions`、函数 `params` 与 `errors.values`。这些顺序必须来自 DSL 声明顺序或错误码数值排序规则。
- **禁止**：修改方法语义、参数类型、错误码值——任何会改变对外契约的变换一律 fail-fast。
- 完成后将 `_canonicalized: true` 写入 IR 根字段。
- 新增派生字段必须归类为 Class B internal-only，并满足 `SPEC-IDL-IR` §8.3 的 `_` 前缀与禁止入 IDL 规则；不得以派生字段承载新的外部契约语义。

**9.1.6 VerifyIRPass 职责**

- JSON Schema 校验 IR（`additionalProperties: false`）。
- 策略红线检查（详见 §9.2）。
- v1 唯一 Verify 步骤；Fail-Fast。
- v1.1 起，`VerifyIRPass` 内部使用扁平规则执行模型；domain 只是规则 metadata，不是执行边界。
- 验证所有 Class B / 派生字段均为 internal-only，且不会被解释为 IDL / ABI 语义。
- 输出明确错误：文件路径、字段路径、违规类型、修复建议。

**9.1.7 EmitIDLPass 职责**

- `EmitIDLPass = deterministic projection IR → IDL`；除 Class B 字段剥离与 canonical JSON 写出外，禁止任何 transformation。
- **不做**额外语义校验。
- 落盘 `ofsl/idl/<module>/<module>.json`。
- 输出后必须断言 IDL 不包含任何 `_` 前缀字段；出现即视为 IR 内部字段泄漏并 fail-fast。
- **禁止**添加字段、删除语义字段、推断缺失值、修复结构、重排语义结构；数组顺序必须沿用 `IRCanonicalize` 产物，仅允许按 canonical JSON 规则稳定输出对象键。
- 输出前必须剥离的 Class B 字段：
  - `_canonical` / `_derivedFrom`（顶层与所有内嵌位置）；
  - `_passes.*`（包括 `_runtime_hint` / `_codegen_hint`）；
  - `_provenance.*`（`_sourceLocation` / `_dslHash` 等）；
  - `_canonicalized`（IR 内部状态字段，不入 IDL）。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/single-verify-point: v1 Verify 步骤只有一处 VerifyIRPass，不得保留或新增独立 VerifyIDLPass; bind=feature/main-chain-constraints,feature/pass-verify-ir
- policy/emit-idl-projection-only: EmitIDLPass 必须是 IR → IDL 的确定性投影函数，只做 Class B 字段剥离与 canonical JSON 写出，不得做额外语义校验、添加/删除字段、推断缺失值、修复结构或重排语义结构; bind=feature/main-chain-constraints,feature/pass-emit-idl
- policy/pass-fail-fast: 任何 Pass 检测到违规必须立即以非零退出码终止并输出文件路径、行号与错误描述; bind=feature/main-chain-constraints,feature/pass-parse,feature/pass-verify-ir
- policy/ast-freeze-after-semantic: AST 是 transient artifact，SemanticPass 输出后必须冻结为 immutable view，下游 Pass 不得直接依赖或持有 AST 节点; bind=feature/main-chain-constraints,feature/pass-semantic,feature/pass-typecheck,feature/pass-emit-ir
- policy/typecheck-readonly-semantic-ir: TypeCheckPass 只能读取 SemanticIR，不得访问 AST 或修改 SemanticIR，并须验证类型引用存在性与参数/返回类型合法性; bind=feature/pass-typecheck
- policy/emit-ir-no-semantic-rescue: EmitIRPass 禁止访问 AST、禁止在发射时补救语义错误，须落盘 ofsl/ir/<module>/<module>.ir.json; bind=feature/pass-emit-ir
- policy/canonicalize-no-semantic-change: IRCanonicalize 禁止重排承载 ABI/add-only 语义的数组（struct.fields、services.*.functions、params、errors.values）、禁止修改方法语义/参数类型/错误码值，任何改变对外契约的变换一律 fail-fast; bind=feature/pass-canonicalize
- policy/class-b-internal-only: IRCanonicalize 新增派生字段必须归类为 Class B internal-only 并满足 `_` 前缀规则，VerifyIRPass 须验证其不被解释为 IDL/ABI 语义，EmitIDLPass 须剥离所有 Class B 字段且 IDL 不含任何 `_` 前缀字段; bind=feature/pass-canonicalize,feature/pass-verify-ir,feature/pass-emit-idl

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/main-chain-constraints: done: 定义编译器设计目标、Pass 链 v1 规范与主链路硬约束（唯一 Verify、确定性投影、fail-fast、AST 冻结）; type=doc; files=docs/architecture/spec-compiler/pass-chain.md; tests=docs/architecture/spec-compiler/pass-chain.md
- feature/pass-parse: done: 定义 ParsePass 职责（createSourceFile 解析、AST 级 fail-fast、输出 AST 与诊断）; type=doc; files=docs/architecture/spec-compiler/pass-chain.md; tests=docs/architecture/spec-compiler/pass-chain.md
- feature/pass-semantic: done: 定义 SemanticPass 职责（提取声明、校验受限 TS 语法、输出 SemanticIR、AST 冻结）; type=doc; files=docs/architecture/spec-compiler/pass-chain.md; tests=docs/architecture/spec-compiler/pass-chain.md
- feature/pass-typecheck: done: 定义 TypeCheckPass 职责（只读 SemanticIR、验证类型引用存在性与参数/返回类型合法性）; type=doc; files=docs/architecture/spec-compiler/pass-chain.md; tests=docs/architecture/spec-compiler/pass-chain.md
- feature/pass-emit-ir: done: 定义 EmitIRPass 职责（SemanticIR → IR JSON、禁止访问 AST、落盘 ir.json、附加 Class B 占位）; type=doc; files=docs/architecture/spec-compiler/pass-chain.md; tests=docs/architecture/spec-compiler/pass-chain.md
- feature/pass-canonicalize: done: 定义 IRCanonicalize 职责（允许结构归一、禁止重排 ABI 语义数组与语义修改）; type=doc; files=docs/architecture/spec-compiler/pass-chain.md; tests=docs/architecture/spec-compiler/pass-chain.md
- feature/pass-verify-ir: done: 定义 VerifyIRPass 职责（JSON Schema 校验、策略红线检查、v1 唯一 Verify、Fail-Fast）; type=doc; files=docs/architecture/spec-compiler/pass-chain.md; tests=docs/architecture/spec-compiler/pass-chain.md
- feature/pass-emit-idl: done: 定义 EmitIDLPass 职责（确定性投影、Class B 剥离、不做额外语义校验、`_` 前缀泄漏 fail-fast）; type=doc; files=docs/architecture/spec-compiler/pass-chain.md; tests=docs/architecture/spec-compiler/pass-chain.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/pass-chain-specv1-migration: pass: AIAudit 黑盒审计返回 `aiaudit.template-binding.ok`，本文 `SpecV1` 模板绑定通过；Pass 链与各 Pass 职责的全部 policy 已绑定本文件 feature，P/F/T 交叉引用自洽; covers=policy/single-verify-point,policy/emit-idl-projection-only,policy/pass-fail-fast,policy/ast-freeze-after-semantic,policy/typecheck-readonly-semantic-ir,policy/emit-ir-no-semantic-rescue,policy/canonicalize-no-semantic-change,policy/class-b-internal-only; reviewed=Claude; datetime=2026-06-04T22:23:39+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、关键指标或里程碑状态。

本文处于 active 状态。本轮将其从 `UniversalV1` 外壳升级为 `SpecV1` 强模板，补齐 P/F/T 三元追踪（Pass 链主链路约束与 7 个 Pass 职责各成 feature 与 policy）。正文规范语义保持迁移前含义，未新增规则、未替代 SPEC SSOT；字段级规则仍以 SPEC-IDL-IR 为准。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.2 | 2026-07-15 | 对齐 RFC-0008：SemanticPass 以独立契约单元为输入，SDK module manifest 组合不进入 AST / IR 合并。
- 1.1 | 2026-06-04 | 从 `UniversalV1` 升级为 `SpecV1` 强模板，补齐 P/F/T，正文语义不变。
- 1.0 | 2026-06-03 | 从 `SPEC-Compiler.md` P4 机械拆分为子文档，保留原章节正文语义。
