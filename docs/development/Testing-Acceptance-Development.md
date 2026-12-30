---
id: ofsl-development-testing-acceptance-development
type: doc.workflow
protocol: aiep@1.0
template: WorkflowV1
status: active
module: docs
version: "1.1"
datetime: "2026-06-04T00:00:00+08:00"
---
# title [OFSL测试验收分层执行真实行为取证失败恢复与发布门禁判定工作流]
> 要求：用一句话概括本工作流约束的核心流程。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

约束 OFSL 测试与验收从 gate 分层、选择最低成本 gate、运行并读取证据到完成声明与失败处理的全过程，防止绕过架构、误把 smoke test 当 release gate、或在无证据时宣称完成。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 测试 / 验收工作流的背景与目的 |
| `prerequisites` | 执行测试 / 验收前必须就绪的 SSOT 与环境 |
| `workflowSteps` | gate 分层、当前与目标态 gate、开发顺序三阶段步骤 |
| `gates` | 完成声明门禁与提交前审查门禁 |
| `structuredRules` | 测试 / 验收行为约束的 policy 条目 |
| `featureList` | 工作流各环节的可交付物 |
| `acceptanceRecords` | 各 policy 的验收记录 |
| `errorHandling` | 失败类型与处理策略 |
| `currentStatus` | 工作流当前所处阶段 |
| `versionHistory` | 版本变化记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文定义 OFSL 测试与验收工作流，约束 gate 分层、命令执行、证据读取、失败处理和完成声明。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSL 测试和验收的核心风险是绕过架构、把 smoke test 当 release gate，或在没有退出码和报告证据时宣称完成。本文把这些行为收束到可审计流程。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是执行测试、验收、提交前审查、release gate 或 CI 维护的 OFSL 协作者与 AI 代理。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文是测试 / 验收工作流，不替代 `META-Acceptance.md`、`META-Governance-Release.md` 或 `docs/ci/OFSL-CI-MVP.md` 的发布门禁定义。

## prerequisites [前提条件]
> 要求：列出执行本工作流前必须具备的环境、工具、权限和状态。每项应可独立检查。

- 先明确任务、授权、待证明的可观察结果及适用计划；按 [AGENTS](../../AGENTS.md) 的触发条件读取，不把下列规范当全部必读清单。
- 本地命令分层以 [CI 工作流](../ci/OFSL-CI-MVP.md) §ciLayering 为唯一选择表；命令真实性核对 `package.json` 与所调脚本。
- 架构/目录判断按需读 `OFSL-Architecture` / `SPEC-Repo`；schema、registry、report 字段读 `SPEC-Executable-Contracts`；正式验收/release 才展开 `META-Acceptance`、`META-Governance-Release` 及所属计划。
- 核对测试的源码/产物、配置、依赖、环境和候选身份；已有证据仅在对应输入与时效仍有效时复用。冻结候选或正式完整矩阵的规则不能被局部复用替代。
## workflowSteps [工作流步骤]
> 要求：列出工作流步骤。每步包含：步骤编号、操作说明、输入、输出、验证检查点。线性步骤必须按顺序执行；存在条件分支、并行步骤或人工审批时，必须写清进入条件、退出条件和汇合条件。复杂步骤用子节拆分。 可选用 GFM 复选框 `- [ ]` 标注可执行项；流程定义不强制。

### gateLayers [Gate 分层]
> 要求：先确定要证明的结果，再选择验证层级；下层不替代上层。

步骤 1：以用户要求、行为合同和实际影响选择层级，输出该层允许的结论。

| 层级 | 目标与结论边界 |
|---|---|
| Smoke | schema/registry/template 等快速检查；仅证明所检查的可执行契约 |
| Local architecture | Compiler/Generator/边界及定向测试；仅证明相应本地开发行为 |
| Integration | Native/WASM/SDK/直接消费者真实集成与跨语言一致性 |
| Release | 必需 coverage、sanitizer、baseline、报告及平台矩阵全部闭合才可声明可发布 |

### currentGates [当前命令与覆盖]
> 要求：以真实入口和实际断言确认覆盖，不把命令存在当作执行通过。

步骤 2：依 [CI 工作流](../ci/OFSL-CI-MVP.md) §ciLayering 选定命令；以下仅说明能力，不另建触发表。

| 入口 | 覆盖与限制 |
|---|---|
| `validate:schema` / `check:verify-ir-rules` / `check:error-registry` | schema、VerifyIR metadata 与错误码注册表 |
| `check:generator-template-contracts` / `check:sdk-target-registry` | 模板、map/target 及对应 focused 契约 |
| `check:compiler` / `check:generator` | 已有 Compiler/Generator 检查；模块/profile/候选范围以参数和报告为准 |
| `test:executable-contracts` | 可执行契约聚合；不是完整运行时矩阵 |
| `ci:tooling` / `ci:fast` / `ci` | 工具链、快速行为和 full 本地 profile；各自通过不能提升为 release |
| profile / release 正式入口 | `build:profiles`、`pack:sdk`、`materialize:sdk`、readback、`check:release` / `build:all`；按计划绑定同一制品身份 |

### targetGatesAndOrder [覆盖缺口与执行顺序]
> 要求：逐项核对当前覆盖，缺失的完整保护保持未验收，不把已实现检查一概写为未落地。

步骤 3：Compiler、Generator 和部分边界/测试已有正式命令；完整 Artifact Diff、Boundary、Local Test 与 Release 范围按 CI 说明、源码及所属计划逐项核实。当前局部能力不能证明所有模块、宿主或发布级保护。

步骤 4：按以下顺序执行；输入是已分类变更与故障证据，输出是可追溯的通过/失败/未运行结论。

| 次序 | 动作与验证检查点 |
|---|---|
| 1 | 定位原故障、行为 owner、直接调用方和配置/预算消费者；按共同根因归组，连锁错误不逐条算独立 BUG |
| 2 | 先用合同/独立预期构造定向检查，不照抄实现计算答案；不 mock 掉出错集成边界，不用 synthetic/协议测试代替 Native/Provider 运行 |
| 3 | 修复原职责处并验证直接影响；跨仓或范围外变化记录证据交回决定，不擅自扩修 |
| 4 | 批次结束集中跑受影响门禁；复用同命令链已完成的有效构建，保留正式计划要求的 fresh/完整矩阵 |
| 5 | 读取退出码、业务断言、关键副作用与报告身份；性能只计当前程序，隔离其他负载影响 |
| 6 | 按证据声明；相关验证、独立审计和必需门禁通过后停止追加，无新条件不重复失败路径 |
## gates [门禁检查点]
> 要求：列出工作流中的关键门禁。每个门禁包含：位置（在哪两步之间或哪个分支节点）、检查条件、通过标准、失败处理。能自动化验证的门禁必须写出命令或检查项；必须人工判断的门禁必须写出负责人角色、判定依据和记录方式。

**完成声明门禁**（位置：步骤 4 记录证据之后、对外宣称状态之前）。检查条件：每条完成声明必须落在下表合法声明范围内并附带对应证据；未执行或覆盖不完整的 gate 不得作为完成证据；任一缺失或越层则视为未通过，按 `errorHandling` 处理。

| 情况 | 合法声明（通过标准） |
|---|---|
| 只改开发文档 | "已新增 / 修改文档，并通过 markdown 文本检查；未运行代码测试，因为未改实现。" |
| 当前 gate 通过 | "所选 profile/命令 exit 0，报告中对应断言通过；只声明该覆盖范围。" |
| 目标态未落地 | "该 gate 仍是目标态，不能作为完成证据。" |
| 命令失败 | "命令失败，当前不能声明通过；首个失败是 `<gate>`。" |

**提交前审查门禁**（位置：完成声明门禁之前的人工判断节点）。负责人角色：执行代理完成自检，另由符合全局 §2.3 独立条件的新 AI 审计本批差异；判定依据：逐项核对下表；记录方式：在任务输出中显式给出审查结论与完成定义判定。

| # | 审查项（通过标准：全部为是） |
|---|---|
| 1 | 是否没有静默删除或绕过测试 |
| 2 | 是否区分 smoke / local / integration / release gate |
| 3 | 是否没有降低 coverage 门槛 |
| 4 | 是否没有用环境变量无条件放行 baseline |
| 5 | 是否已纳入本任务应检查的 untracked 文件，且没有借此绕过检查 |
| 6 | 是否未把本地 gate 说成 release gate |
| 7 | 是否输出失败文件、规则编号和修复方向 |

完成定义（通过标准：下列五项均满足，方可判定测试 / 验收任务完成）：

| # | 验收项 | 判定 |
|---|---|---|
| 1 | Gate 分层明确 | 文档中 smoke / local / release 分开 |
| 2 | 当前命令真实存在 | 与 `package.json` 同步 |
| 3 | 失败语义清晰 | 首个失败可定位 |
| 4 | 发布门禁不被替代 | release 必须回到 `META-Acceptance.md` |
| 5 | AI 完成声明有证据 | 每个通过声明对应命令或文件证据 |
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义工作流约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；每条约束必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/gate-layering-respected: 必须区分 smoke / local architecture / integration / release 四层 gate，下层不得替代上层，本地 gate 不得替代发布矩阵; bind=feature/gate-layering
- policy/lowest-cost-gate-first: 必须先把变更归类再选择最低成本但足以证明变更的 gate，不得跳过分类直接运行或漏跑必要 gate; bind=feature/development-order
- policy/current-command-real: 凡宣称运行的 gate 命令必须与 `package.json` 真实存在的脚本一致，未落地脚本不得宣称可执行; bind=feature/current-gates
- policy/target-gate-not-claimed: 按真实命令及断言区分已实现检查与尚缺完整保护；Artifact Diff/Boundary/平台矩阵等缺口未闭合前禁止宣称已保护; bind=feature/target-gates,feature/known-gaps
- policy/release-gate-not-replaced: 发布声明必须回到 `META-Acceptance §15` 补完整矩阵，禁止用本地 gate 或 smoke test 替代 release gate; bind=feature/target-gates,feature/completion-gate
- policy/no-bypass-test: 禁止静默删除或绕过测试、降低 coverage 门槛、用环境变量无条件放行 baseline，或遗漏应检查的 untracked 文件; bind=feature/review-gate
- policy/completion-evidence-required: 任一完成声明必须落在合法声明范围内并附带身份、输入及时效仍匹配的命令或文件证据，禁止用主观判断代替命令输出; bind=feature/completion-gate
- policy/review-before-claim: 对外宣称完成前必须逐项通过 7 项提交前审查并满足完成定义五项，显式给出结论; bind=feature/review-gate
- policy/failure-explicit: baseline diff/release report/完整工具链/跨语言矩阵的实际缺口须显式报告；区分产品、runner、失鲜与环境原因，在授权 owner 内定位修复，不误判或扩写集; bind=feature/known-gaps,feature/failure-handling
## featureList [可交付物]
> 要求：以 feature/<id> 单行条目罗列各步骤的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/gate-layering: done: smoke / local / integration / release 四层 gate 分层定义; type=doc; files=docs/development/Testing-Acceptance-Development.md; tests=docs/development/Testing-Acceptance-Development.md
- feature/current-gates: done: 当前 checkout 已落地可执行 gate 命令清单; type=doc; files=docs/development/Testing-Acceptance-Development.md; tests=docs/development/Testing-Acceptance-Development.md
- feature/target-gates: done: 目标态 gate 清单及缺口标注; type=doc; files=docs/development/Testing-Acceptance-Development.md; tests=docs/development/Testing-Acceptance-Development.md
- feature/development-order: done: 测试 / 验收任务的六步推进顺序; type=doc; files=docs/development/Testing-Acceptance-Development.md; tests=docs/development/Testing-Acceptance-Development.md
- feature/completion-gate: done: 完成声明门禁及合法声明与证据要求; type=doc; files=docs/development/Testing-Acceptance-Development.md; tests=docs/development/Testing-Acceptance-Development.md
- feature/review-gate: done: 提交前 7 项审查门禁与完成定义五项; type=doc; files=docs/development/Testing-Acceptance-Development.md; tests=docs/development/Testing-Acceptance-Development.md
- feature/known-gaps: done: 当前已知缺口及完成前禁止宣称项; type=doc; files=docs/development/Testing-Acceptance-Development.md; tests=docs/development/Testing-Acceptance-Development.md
- feature/failure-handling: done: 测试 / 验收失败类型的处理策略; type=doc; files=docs/development/Testing-Acceptance-Development.md; tests=docs/development/Testing-Acceptance-Development.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录各门禁和步骤的验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/workflow-binding-after-upgrade: pass: AIAudit EXE audit --audit-all --only 本文件返回 exit 0 且模板绑定 WorkflowV1×1，确认升级后 P/F/T 交叉引用自洽; covers=policy/gate-layering-respected,policy/lowest-cost-gate-first,policy/current-command-real,policy/target-gate-not-claimed,policy/release-gate-not-replaced,policy/no-bypass-test,policy/completion-evidence-required,policy/review-before-claim,policy/failure-explicit; reviewed=Claude; datetime=2026-06-04T00:00:00+08:00
- test/semantic-preserved-from-universal: pass: 升级仅将原 UniversalV1 正文（背景与目标、SSOT、范围、gate 分层、当前与目标态 gate、开发顺序、完成声明、审查清单、完成定义、已知缺口）归槽到 WorkflowV1 各 section，未新增 gate、未丢失原信息; covers=policy/gate-layering-respected,policy/lowest-cost-gate-first,policy/target-gate-not-claimed; reviewed=Claude; datetime=2026-06-04T00:00:00+08:00

## errorHandling [异常处理]
> 要求：说明工作流执行中遇到异常时的处理策略：回滚、跳过、人工介入的判定条件和操作步骤。

| 失败类型 | 处理与恢复条件 |
|---|---|
| 命令不存在 | 核对真实路径、npm script、cwd/PATH/版本，再区分未实现与入口错误 |
| 产品断言失败 | 保留真实复现与首个根因证据；范围内修复原 owner 并验原故障/直接影响；runner fail-fast 只阻止依赖性后续 gate |
| 夹具/runner/超时 | 核实构建复用、边界和预算调用方；不能仅延长超时、吞错或放宽产品断言制造通过 |
| 证据身份/时效不符 | 核对源码/产物/配置/环境差异，重做受影响证据；冻结候选按原流程恢复或新建，不改冻结原件 |
| 工具/平台环境受阻 | 记录缺少条件与未验证范围；有新证据或条件变化才重试，不冒充产品失败或完成 |
| 完整保护/release 未闭合 | baseline、report、工具链或跨语言矩阵缺口按计划列明；本地 gate 不代证 `META-Acceptance §15` |

多个报错先按同一首因去重；无法证明共同根因的仍分别保留。必需未完成项阻止对应完成声明，非阻塞发现不扩展为全仓测试工程。
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active 状态，定义测试与验收执行边界。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按真实影响选择门禁，覆盖故障边界与直接消费者，保持本地、候选、真实平台和 release 证据区分。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

2026-10-29 修正旧的“Compiler/Generator 均未落地”表述，统一 CI 路由与失败分类。实际通过/阻塞状态回到所属计划和当前报告；历史验收记录不证明本次产品完成。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

1.1 补充 | 2026-10-29 | 修复标题契约，统一按影响选门禁、真实边界取证、失败归因与证据复用；保留发布门禁及历史记录。
- 1.1 | 2026-06-04 | 从 `UniversalV1` 外壳升级为 `WorkflowV1` 强模板，原正文归槽到测试 / 验收工作流各 section 并补齐 policy/feature/test 三元追踪，语义不变。
- 1.0 | 2026-06-03 | 迁移为 AIAudit `UniversalV1` 可审计文档外壳，保留原正文语义。
