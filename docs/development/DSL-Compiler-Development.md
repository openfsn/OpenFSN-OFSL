---
id: ofsl-development-dsl-compiler-development
type: doc.guide
protocol: aiep@1.0
template: GuideV1
status: active
module: docs
version: "1.1"
datetime: "2026-06-04T00:00:00+08:00"
---
# title [DSL / Compiler 开发指南]
> 要求：用一句话概括本指导文档教什么、给谁看。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本指南教 OFSL 维护者与协作代理如何开发与验证 DSL / Compiler，使 `.ofsl.ts` 被确定性压缩为 IR，再由唯一 Verify 步骤发射 JSON IDL。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 本指南教什么、目标读者与学习目标 |
| `prerequisites` | 操作前必须具备的前置阅读、范围与非目标 |
| `steps` | 按开发顺序的 DSL / Compiler 开发步骤：规则归属、RFC、源头修改、registry、gate、纯净校验 |
| `examples` | 单一书写面、单次 Verify、IDL 纯净与层级修复的可验证场景示例 |
| `safetyConstraints` | 开发与变更时的禁止事项与风险缓解 |
| `validationCommands` | 当前仓库真实 gate 命令与完成定义 |
| `references` | 关键决策依据与上游 SSOT 文档 |
| `currentStatus` | 当前可审计化状态与已知缺口 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文指导 OFSL 协作者围绕 `DSL-Compiler-Development` 对应链路开展开发、审查与验收，确保实现只从架构允许的入口推进。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSL 的 DSL、IR、IDL、Generator、C API、C++ Core 与 SDK 之间存在严格分层；本指南把相关开发活动收束到可执行步骤、示例和验证命令中。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 维护者、相关链路开发者、AI 协作代理和 Code Review 审查者。读者应能按本文定位允许改动面、禁止事项和验收 gate。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文是开发指南，不是架构 SSOT；字段级、ABI、权限、模块能力和发布门禁仍以 `docs/architecture/` 下对应 SPEC / META 为准。

## prerequisites [前提条件]
> 要求：列出操作前必须具备的环境、工具、权限和知识。每项应可独立检查。

开始 DSL / Compiler 开发前必须具备以下前置条件，每项可独立核查：

- **书写面认知**：明确 `.ofsl.ts` 是唯一契约书写面；IR / IDL 不手写。
- **Verify 唯一性**：明确 `VerifyIRPass` 是 v1 唯一 Verify；不新增 `VerifyIDLPass`。
- **前置阅读到位**：完成下表 SSOT 与前置阅读，需要字段级判断时回到对应文档。
- **范围边界清晰**：明确本指南覆盖范围与非目标，避免在下游修复上游语义。

SSOT 与前置阅读：

| 文档 | 用途 |
|---|---|
| `OFSL-Architecture.md` | 主链路、H1 / H2、AI 行为约束 |
| `OFSL-Core.md` | C1、C5、类型、权限、Pass 边界 |
| `SPEC-DSL.md` | DSL 语法、AST 禁止项、文件元数据 |
| `SPEC-IDL-IR.md` | IR / IDL 字段级 schema、Class A/B/C |
| `SPEC-Compiler.md` | Pass 链职责、`VerifyIRPass` 红线、Generator 边界 |
| `META-Acceptance.md` | 兼容矩阵与 CI 强制校验 |

本指南覆盖的范围与对应非目标（操作前需先确认不期望从本文获得这些内容）：

| 范围 | 非目标 |
|---|---|
| DSL 文件结构与元数据门禁 | 不定义业务模块能力 |
| AST / Semantic / TypeCheck / EmitIR | 不生成 SDK |
| `IRCanonicalize` 与 `VerifyIRPass` | 不新增第二轮 Verify |
| `EmitIDLPass` 机器式发射 | 不在 IDL 阶段修复语义 |

## steps [操作步骤]
> 要求：按执行顺序列出步骤。每步包含操作说明和预期结果。复杂步骤用子节拆分。 可选用 GFM 复选框 `- [ ]` 标注可执行项；流程定义不强制。

按开发顺序执行以下步骤。每步给出操作动作与预期结果。

### step1RuleOwnership [步骤一：确认规则归属层级]
> 要求：先判定规则属于哪一层，并沿主链路定位发射顺序。

操作：读取对应 SPEC，确认规则属于 DSL、IR、Compiler 还是 Generator，并沿下表主链路定位 Pass 顺序。预期结果是规则归属明确，变更落在正确层级。

```text
ofsl/dsl/modules/<module>/<module>.ofsl.ts
  -> ParsePass
  -> SemanticPass
  -> TypeCheckPass
  -> EmitIRPass
  -> IRCanonicalize
  -> VerifyIRPass
  -> EmitIDLPass
  -> ofsl/idl/<module>/<module>.json
```

### step2Rfc [步骤二：评估 RFC 条件]
> 要求：触及 Class A / schema major / 白名单外模块须先 RFC。

操作：若变更触及 Class A、新 schema major、白名单外模块，先走 RFC。预期结果是破坏性或越界变更具备 accepted RFC，再进入实现。

### step3Source [步骤三：修改 DSL / Compiler 源头]
> 要求：在允许改动面内修改，避开禁止改动面。

操作：在下列允许改动面内修改 DSL / Compiler 源头，并遵守禁止改动面。预期结果是改动落在合法路径，语义只由 DSL 决定、由 Compiler 发射。

允许改动面：

| 路径 | 条件 |
|---|---|
| `ofsl/dsl/modules/<module>/<module>.ofsl.ts` | 契约任务且模块在白名单或 RFC 已批准 |
| `packages/ofsl-dsl-compiler/` | Compiler 实现任务 |
| `ofsl/schema/ir.v1.schema.json` | Schema 任务，新增 Class A 须 RFC |
| `ofsl/registry/verify-ir-rules.json` | `VerifyIRPass` 规则 registry 任务 |
| `scripts/quality/check-ofsl-dsl-meta.mjs` | 静态元数据门禁任务 |
| `tests/` | Compiler / DSL / IR / IDL 测试任务 |

禁止改动面：

| 禁止 | 原因 |
|---|---|
| 手写 `ofsl/ir/**/*.json` | IR 是 Compiler 内部产物 |
| 手写 `ofsl/idl/**/*.json` | IDL 是 `EmitIDLPass` 发射结果 |
| 在 `EmitIDLPass` 做语义校验 | 违反 H2 / P10 |
| 在 `IRCanonicalize` 修改方法语义 | 只允许结构归一 |
| 在 Generator 中补 DSL 语义 | 违反 P2 |
| 用注释解释违规 DSL | 违规必须 fail-fast |

### step4Registry [步骤四：更新或新增 VIR-* registry / schema / 测试]
> 要求：保持 registry、schema、测试与实现一致。

操作：更新或新增 `VIR-*` registry / schema / 测试。预期结果是 `VerifyIRPass` 规则闭环，registry 与实现 / 文档一致。

### step5Gate [步骤五：运行 schema / registry / Compiler 相关 gate]
> 要求：用当前仓库真实 gate 验证改动。

操作：运行 schema、registry、Compiler 相关 gate（见验证命令节）。预期结果是 schema 校验、VerifyIR registry 一致性与 executable contracts smoke test 通过。

### step6Purity [步骤六：确认 IDL 纯净]
> 要求：确认 IDL 无 `_` 前缀字段或 Class B / Class C 泄漏。

操作：确认 IDL 不包含 `_` 前缀字段或 Class B / Class C。预期结果是 IDL 发射纯净、diff 可审计。

## examples [示例]
> 要求：提供可验证示例。代码、命令或配置类指导应给出完整可运行示例；流程、协作或概念类指导应给出可执行场景示例。每个示例标注输入、操作和预期输出。

以下示例标注输入、操作与预期输出，用于校验各步骤判定。

### exampleSingleWriteSurface [示例一：单一书写面判定]
> 要求：给出契约变更入口的判定场景。

- 输入：一项契约变更需求，开发者考虑直接编辑 IR 或 IDL 以加快落地。
- 操作：判断变更应从哪个入口发起。
- 预期输出：变更只从 `.ofsl.ts` 发起；`ofsl/ir/**/*.json` 与 `ofsl/idl/**/*.json` 不手写。若直接手写 IR / IDL 则判定违反单一书写面。

### exampleSingleVerify [示例二：单次 Verify 判定]
> 要求：给出 Verify 唯一性的判定场景。

- 输入：开发者想为 IDL 阶段补一轮校验以增强保护。
- 操作：判断是否应新增 `VerifyIDLPass`。
- 预期输出：保持 `VerifyIRPass` 为 v1 唯一 Verify，不新增 `VerifyIDLPass`，不在 `EmitIDLPass` 做语义校验。若新增第二轮 Verify 则判定违反 H2 / P10。

### exampleIdlPurity [示例三：IDL 纯净判定]
> 要求：给出 IDL 字段纯净的判定场景。

- 输入：一次 `EmitIDLPass` 发射出的 JSON IDL。
- 操作：检查 IDL 字段。
- 预期输出：IDL 无 `_` 前缀字段、无 Class B / Class C 泄漏。若 IDL 出现 `_` 前缀或 Class B / C 字段则判定为发射不纯净。

### exampleLayerFix [示例四：层级修复判定]
> 要求：给出在正确层级修复语义的判定场景。

- 输入：一个 TS 宿主类型试图直接进入 IDL 的问题。
- 操作：判断应在哪一层修复。
- 预期输出：在 DSL / Compiler 源头修复，不让 TS 宿主类型直接进入 IDL，不用下游工具（如 Generator）修复上游语义。若用 Generator 补 DSL 语义则判定违反 P2。

## safetyConstraints [安全约束]
> 要求：列出执行本教程时的禁止事项与安全注意点。每行写明禁止动作或风险点及对应的安全做法；明确不得在文档或示例中写入真实密钥、令牌、口令等敏感凭据。

- 禁止手写 IR：人工修改 `ofsl/ir/**/*.json` 会脱离 Compiler 内部产物；安全做法是 IR 只由 Compiler 生成，变更回到 DSL 源。
- 禁止手写 IDL：人工修改 `ofsl/idl/**/*.json` 会脱离 `EmitIDLPass` 发射结果；安全做法是 IDL 只由发射产生，PR gate 拦截手改。
- 禁止在 `EmitIDLPass` 做语义校验：在发射阶段校验会违反 H2 / P10；安全做法是语义集中在 `VerifyIRPass`。
- 禁止在 `IRCanonicalize` 改方法语义：归一阶段改语义会破坏单向链；安全做法是只允许结构归一。
- 禁止在 Generator 补 DSL 语义：在下游补语义会违反 P2；安全做法是语义只在 DSL / Compiler 表达。
- 禁止用注释解释违规 DSL：用注释掩盖违规会绕过门禁；安全做法是违规必须 fail-fast。
- 禁止在 DSL、IR、IDL、示例或文档中写入真实密钥、令牌、口令等敏感凭据；示例只用占位值。

## validationCommands [验证命令]
> 要求：仅以描述性文本记录读者应自行执行哪些验证命令及预期结果。本节为纯说明，引擎不执行、不解析、不联网，不得演化为可执行槽位。每行写明验证目的与对应命令文本。

当前仓库真实 gate（命令文本仅供读者自行执行）：

- 校验 VerifyIR registry 一致性：执行 `npm run check:verify-ir-rules`，预期 `VIR-001..VIR-020` 覆盖、分类和文档指向一致。
- 校验 schema 结构：执行 `npm run validate:schema`，预期 schema / registry / template map 结构校验通过。
- 聚合 executable contracts smoke test：执行 `npm run test:executable-contracts`，预期 schema / registry / template contract 聚合通过。
- 本地 CI 聚合入口：执行 `npm run ci`，预期当前可执行本地 gate 全部通过。

目标态 / 当前未落地 gate（落地前不得作为完成证据）：

- DSL meta 静态门禁：目标命令 `node scripts/quality/check-ofsl-dsl-meta.mjs`，当前仓库未发现脚本，落地前不得作为当前 gate。
- DSL Compiler 发射闭环：当前开发文档记录为缺口，完成前不得宣称全链路落地。

DSL / Compiler 变更完成定义（逐项自检）：

- 规则来源明确：判定对应 `SPEC-*` 有锚点。
- 变更层级正确：判定修改发生在 DSL / Compiler，而非 Generator / SDK。
- `VerifyIRPass` 规则闭环：判定 registry 与实现 / 文档一致。
- IDL 发射纯净：判定无 Class B / Class C 泄漏。
- 当前真实 gate 通过：判定运行并记录实际命令输出。

当前已知缺口（完成前禁止宣称对应能力闭环）：

- DSL Compiler 发射脚本尚未闭环：禁止宣称 `DSL -> IR -> IDL` 本地 gate 完整落地。
- baseline diff 尚未进入本地 CI：禁止宣称 IDL breaking change 已受 release baseline 保护。

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

无。本文仅引用仓库内受管文档作为依据。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

- [docs/architecture/OFSL-Architecture.md](../architecture/OFSL-Architecture.md)
- [docs/architecture/OFSL-Core.md](../architecture/OFSL-Core.md)
- 任务相关 `SPEC-*` / `META-*` 文档。

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active 状态。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是保持指南内容与真实脚本命令、架构 SSOT 和当前开发边界一致。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

本轮完成模板契约对齐：补齐 parent、overview、references 与 currentStatus 子节，并保留原有步骤、示例、验证命令和安全约束。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1 | 2026-06-04 | 从 `UniversalV1` 外壳升级为 `GuideV1` 强模板，正文按概述 / 前提 / 步骤 / 示例 / 安全约束 / 验证命令 / 参考归槽，保持语义保真。
- 1.0 | 2026-06-03 | 迁移为 AIAudit `UniversalV1` 可审计文档外壳，保留原正文语义。
