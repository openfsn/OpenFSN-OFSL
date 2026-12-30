---
id: ofsl-development-spec-executable-contracts-implementation
type: doc.guide
protocol: aiep@1.0
template: GuideV1
status: active
module: docs
version: "1.1"
datetime: "2026-06-04T00:00:00+08:00"
---
# title [SPEC-Executable-Contracts 开发实施指南]
> 要求：用一句话概括本指导文档教什么、给谁看。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本指南教 OFSL 维护者与协作代理如何追踪与维护 `SPEC-Executable-Contracts.md` 的当前仓库落地状态，区分已落地资产、真实 gate 命令与目标态缺口。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 本指南教什么、目标读者与学习目标 |
| `prerequisites` | 操作前必须具备的前置认知、范围与非目标 |
| `steps` | 维护实施状态的操作步骤：定位资产、对齐命令、识别缺口、判定完成、回写文件 |
| `examples` | 已落地清单、真实 gate、剩余缺口与验收判定的可验证场景示例 |
| `safetyConstraints` | 维护实施记录时的禁止事项与风险缓解 |
| `validationCommands` | 当前仓库真实 gate 命令与验收定义 |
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

本文指导 OFSL 协作者围绕 `SPEC-Executable-Contracts-Implementation` 对应链路开展开发、审查与验收，确保实现只从架构允许的入口推进。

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

开始维护本实施记录前必须具备以下前置条件，每项可独立核查：

- **真源认知**：明确架构规则真源是 `SPEC-Executable-Contracts.md` 与相关 `SPEC-*` / `META-*`；本文件只记录实施状态。
- **实现先行**：明确必须先改实现再改本文件状态；本文件不承载目标态承诺。
- **命令可执行**：明确表中列出的 npm gate 必须在 `package.json` 中真实存在并可执行。
- **gate 分层**：明确 `test:executable-contracts` 只覆盖 smoke test，不等价于 release workflow。

本指南覆盖的范围与对应非目标（操作前需先确认不期望从本文获得这些内容）：

| 范围 | 非目标 |
|---|---|
| 记录 executable contracts 已落地资产 | 不新增架构规则 |
| 对齐真实 npm gate 命令 | 不把 smoke test 当作完整工具链验收 |
| 标注 baseline diff / release report 缺口 | 不把 baseline 当作第二契约源 |
| 给出当前阶段验收定义 | 不替代 release workflow 与跨语言矩阵 |

## steps [操作步骤]
> 要求：按执行顺序列出步骤。每步包含操作说明和预期结果。复杂步骤用子节拆分。 可选用 GFM 复选框 `- [ ]` 标注可执行项；流程定义不强制。

按维护顺序执行以下步骤。每步给出操作动作与预期结果。

### step1Assets [步骤一：定位已落地资产]
> 要求：核对当前属于 executable contracts 闭环的仓库资产。

操作：对照下表核对 schema、registry、generator contract、script、smoke test 与 npm scripts 资产是否在仓库中真实存在。预期结果是已落地清单与仓库一致，无虚列资产。

| 类别 | 文件 | 用途 |
|---|---|---|
| schema | `ofsl/schema/idl.v1.schema.json` | JSON IDL v1 结构 schema |
| schema | `ofsl/schema/ir.v1.schema.json` | IR v1 结构 schema |
| schema | `ofsl/schema/verify-ir-rule-registry.v1.schema.json` | `VIR-*` registry 结构 schema |
| schema | `ofsl/schema/error-registry.v1.schema.json` | 全局错误码与模块段位 registry schema |
| schema | `ofsl/schema/idlc-schema-map.v1.schema.json` | Generator template dependency contract schema |
| schema | `ofsl/schema/audit-report.v1.schema.json` | release `audit_report` schema |
| schema | `ofsl/schema/artifact-manifest.v1.schema.json` | release artifact manifest schema |
| registry | `ofsl/registry/verify-ir-rules.json` | `VIR-001..VIR-020` 规则 metadata |
| registry | `ofsl/registry/errors.json` | 全局状态码、白名单模块错误段与 reserved 候选码 |
| generator contract | `generator/src/idlc-schema-map.json` | 模板读取字段、禁止字段与输出路径登记 |
| generator template | `generator/templates/c_api/header.ejs` | C API header 模板 contract 样本 |
| generator template | `generator/templates/ts_sdk/sdk.ejs` | TypeScript SDK 模板 contract 样本 |
| generator template | `generator/templates/wasm/exports.cmake.ejs` | WASM exports 模板 contract 样本 |
| script | `scripts/schema/validate-ofsl-schemas.mjs` | schema 与 JSON 实例结构校验入口 |
| script | `scripts/quality/check-verify-ir-rules.mjs` | `VIR-*` 编号、domain、category、doc 指向一致性检查 |
| script | `scripts/quality/check-error-registry.mjs` | 全局错误码与白名单模块段位一致性检查 |
| script | `scripts/generator/check-template-contracts.mjs` | 模板 header、`READS_FIELDS` 与 map 双向登记检查 |
| script | `scripts/lib/ofsl-contract-utils.mjs` | executable contracts 检查脚本共享工具 |
| smoke test | `tests/executable-contracts/check-executable-contracts.mjs` | executable-contracts 聚合 smoke test |
| npm scripts | `package.json` | 本地与 CI gate 的规范命令入口 |

### step2Commands [步骤二：对齐真实 gate 与命令]
> 要求：确保表中命令在 `package.json` 中真实存在且可执行。

操作：对照下表核对每个 gate 命令在 `package.json` 中存在并可运行，并确认其当前职责描述准确。预期结果是命令清单与真实入口对齐，无失效或改名命令。

| Gate | 命令 | 当前职责 |
|---|---|---|
| schema 结构校验 | `npm run validate:schema` | 校验 schema 文件自身与 registry / template map JSON 实例 |
| VerifyIR registry 一致性 | `npm run check:verify-ir-rules` | 校验 `VIR-001..VIR-020` 覆盖、分类和文档指向 |
| error registry 一致性 | `npm run check:error-registry` | 校验全局错误全集、模块错误段位与 reserved 状态 |
| Generator template contract | `npm run check:generator-template-contracts` | 校验 map 与 `*.ejs` 模板 header / `READS_FIELDS` 双向一致 |
| executable contracts smoke test | `npm run test:executable-contracts` | 聚合执行 schema、registry 与 template contract 检查 |
| 本地 CI 聚合入口 | `npm run ci` | 顺序执行上述 executable contracts gate |

### step3Gaps [步骤三：识别剩余缺口]
> 要求：标注尚未落地的目标态能力，完成前禁止宣称。

操作：对照下表核对剩余缺口的当前状态，确认仍未落地的能力被标为缺口。预期结果是目标态能力被显式区分，未被误宣称完成。

| 缺口 | 当前状态 | 完成前禁止宣称 |
|---|---|---|
| baseline diff gate | `SPEC-Executable-Contracts.md` 已定义目标命令；仓库尚未落地 `scripts/release/check-baseline-diff.mjs` | 禁止宣称 baseline diff 已进入本地 CI |
| release report 实例校验 | schema 已存在；无 `reports/release/<version>/audit_report.json` 与 `artifact_manifest.json` 固定样本 | 禁止宣称 release report workflow 已闭环 |
| release baseline 目录 | 文档已定义 `baseline/**` 语义；当前实现闭环未依赖 baseline 输入 | 禁止把 baseline 当作第二契约源 |
| Compiler / Generator 真实产物联动 | 当前 gate 校验 schema、registry、模板 contract；不等价于完整 DSL Compiler / Generator 回归 | 禁止把 smoke test 描述为完整工具链验收 |

### step4Acceptance [步骤四：判定当前阶段完成]
> 要求：按验收定义逐项判定 executable contracts 闭环。

操作：按验证命令节的验收定义逐项判定本阶段 executable contracts 开发闭环是否满足。预期结果是各验收项有明确判定方式，完成状态可审计。

### step5WriteBack [步骤五：回写本文件状态]
> 要求：实现变化后同步本文件，保持记录与实现一致。

操作：实现变化后回写本文件的资产清单、命令表与缺口表，遵守维护规则。预期结果是本文件始终反映当前实现态，命令可执行、缺口准确。

维护规则：

| 规则 | 说明 |
|---|---|
| MUST 先改实现再改本文件状态 | 本文件记录当前实现态，不承载目标态承诺 |
| MUST 保持命令可执行 | 表中列出的 npm gate 若被删除或改名，必须同步更新本文件 |
| MUST 区分 smoke test 与 release gate | `test:executable-contracts` 只覆盖当前机器契约 smoke test，不等价于 release workflow |
| MUST 保持 baseline 为发布保护 | baseline 只能由 release workflow 使用，不得成为绕过 DSL 的第二事实源 |
| MUST 避免扩展架构规则 | 需要新增规则时改对应 `SPEC-*` / `META-*`，本文件只同步实施状态 |

## examples [示例]
> 要求：提供可验证示例。代码、命令或配置类指导应给出完整可运行示例；流程、协作或概念类指导应给出可执行场景示例。每个示例标注输入、操作和预期输出。

以下示例标注输入、操作与预期输出，用于校验各步骤判定。

### exampleAssetListing [示例一：已落地资产判定]
> 要求：给出资产是否计入闭环的判定场景。

- 输入：仓库中某个 schema 或 script 文件。
- 操作：判断它是否属于 executable contracts 闭环并应列入清单。
- 预期输出：若该文件是当前 gate 实际消费的 schema / registry / contract / script / smoke test，则列入已落地清单；若仅为目标态规划资产则不列入，留待落地后回写。虚列未落地资产判定为记录失真。

### exampleRealGate [示例二：真实 gate 判定]
> 要求：给出命令是否为真实入口的判定场景。

- 输入：一条候选 gate 命令。
- 操作：检查它是否在 `package.json` 中存在。
- 预期输出：命令在 `package.json` 中存在并可执行时计为真实 gate（如 `validate:schema`、`test:executable-contracts`、`ci`）；未登记命令归入缺口或目标态，不得列为当前 gate。

### exampleGapClaim [示例三：剩余缺口判定]
> 要求：给出未落地能力是否可宣称完成的判定场景。

- 输入：baseline diff gate 当前状态。
- 操作：判断是否可宣称其已进入本地 CI。
- 预期输出：仓库尚未落地 `scripts/release/check-baseline-diff.mjs` 时，禁止宣称 baseline diff 已进入本地 CI，应标为缺口。提前宣称判定为越界承诺。

### exampleAcceptance [示例四：验收判定]
> 要求：给出当前阶段完成判定的场景。

- 输入：本阶段 executable contracts 闭环的验收项集合。
- 操作：逐项运行对应命令并核对结果。
- 预期输出：当 `package.json` 含要求的本地 gate、schema / registry / template contract 通过校验、smoke test 与 `ci` 聚合通过时，判定当前阶段闭环完成；任一项失败则未完成。

## safetyConstraints [安全约束]
> 要求：列出执行本教程时的禁止事项与安全注意点。每行写明禁止动作或风险点及对应的安全做法；明确不得在文档或示例中写入真实密钥、令牌、口令等敏感凭据。

- 禁止先改本文件再改实现：先改记录会让本文件偏离实现态；安全做法是先改实现再回写状态。
- 禁止列出失效命令：表中命令被删除或改名而不同步会误导读者；安全做法是 npm gate 变更时同步更新本文件。
- 禁止把 smoke test 当完整验收：把 `test:executable-contracts` 描述为完整工具链验收会高估覆盖；安全做法是区分 smoke test 与 release gate。
- 禁止把 baseline 当第二契约源：让 baseline 绕过 DSL 会制造第二事实源；安全做法是 baseline 只由 release workflow 用于发布保护。
- 禁止在本文件扩展架构规则：在实施记录里新增规则会越界；安全做法是规则改对应 `SPEC-*` / `META-*`，本文件只同步状态。
- 禁止宣称未落地能力闭环：提前宣称 baseline diff / release report 完成会越界承诺；安全做法是未落地能力显式标为缺口。
- 禁止在本文件、示例或命令中写入真实密钥、令牌、口令等敏感凭据；示例只用占位值。

## validationCommands [验证命令]
> 要求：仅以描述性文本记录读者应自行执行哪些验证命令及预期结果。本节为纯说明，引擎不执行、不解析、不联网，不得演化为可执行槽位。每行写明验证目的与对应命令文本。

当前仓库真实 gate（命令文本仅供读者自行执行）：

- 校验 schema 结构与实例：执行 `npm run validate:schema`，预期 schema 文件自身与 registry / template map JSON 实例校验通过。
- 校验 VerifyIR registry 一致性：执行 `npm run check:verify-ir-rules`，预期 `VIR-001..VIR-020` 覆盖、分类和文档指向一致。
- 校验 error registry 一致性：执行 `npm run check:error-registry`，预期全局错误全集、模块错误段位与 reserved 状态一致。
- 校验 Generator template contract：执行 `npm run check:generator-template-contracts`，预期 map 与 `*.ejs` 模板 header / `READS_FIELDS` 双向一致。
- 聚合 executable contracts smoke test：执行 `npm run test:executable-contracts`，预期 schema、registry 与 template contract 检查聚合通过。
- 本地 CI 聚合入口：执行 `npm run ci`，预期顺序执行上述 executable contracts gate 全部通过。

当前阶段验收定义（逐项自检）：

- `SPEC-Executable-Contracts.md` 要求的本地 gate 在 `package.json` 中存在：检查 `validate:schema`、`check:verify-ir-rules`、`check:error-registry`、`check:generator-template-contracts`、`test:executable-contracts`。
- 已落地 schema / registry / template map 能通过结构校验：运行 `npm run validate:schema`。
- `VIR-001..VIR-020` registry 与文档编号闭环一致：运行 `npm run check:verify-ir-rules`。
- 错误码 registry 与全局段位、模块段位一致：运行 `npm run check:error-registry`。
- Generator template contract 没有 map / header 漂移：运行 `npm run check:generator-template-contracts`。
- executable contracts smoke test 聚合通过：运行 `npm run test:executable-contracts`。
- 本地 CI 聚合入口通过：运行 `npm run ci`。

当前已知缺口（完成前禁止宣称对应能力闭环）：

- baseline diff gate 尚未落地 `scripts/release/check-baseline-diff.mjs`：禁止宣称 baseline diff 已进入本地 CI。
- release report 无固定实例样本：禁止宣称 release report workflow 已闭环。
- 当前 gate 不等价于完整 DSL Compiler / Generator 回归：禁止把 smoke test 描述为完整工具链验收。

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
