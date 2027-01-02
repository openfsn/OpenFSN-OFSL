---
id: ofsl-development-ai-development-workflow
type: doc.workflow
protocol: aiep@1.0
template: WorkflowV1
status: active
module: docs
version: "1.1"
datetime: "2026-06-04T00:00:00+08:00"
---
# title [OFSL开发任务按需读取职责定位分层验证与受管文档交付协作工作流]
> 要求：用一句话概括本工作流约束的核心流程。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

约束 AI 在 OFSL 仓库内从启动、任务分类、按层实现到完成声明与失败处理的全过程，保证可追溯、不越层、不绕过、不误报、不破坏。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级开发文档入口 |
| `overview` | 工作流的背景与目的 |
| `prerequisites` | 启动工作流前必须就绪的环境与文档 |
| `workflowSteps` | 启动、任务分类、开发顺序三阶段步骤 |
| `gates` | 完成声明门禁与 AI 自检门禁 |
| `structuredRules` | 写入边界与行为约束的 policy 条目 |
| `featureList` | 工作流各环节的可交付物 |
| `acceptanceRecords` | 各 policy 的验收记录 |
| `errorHandling` | 失败类型与处理策略 |
| `currentStatus` | 工作流当前所处阶段 |
| `versionHistory` | 版本变化记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[开发文档总入口](README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

本工作流是 OFSL 的 AI 开发执行规程，约束 AI 在仓库内进行调研、文档、实现、测试、审查、提交前验证时的行为。它不是架构 SSOT，不替代 `AGENTS.md` 或架构文档；需要字段级或架构级判断时，仍应回到原正文引用的架构 SSOT 和任务相关 SPEC。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSL 的核心风险不是单个实现错误，而是 AI 在错误层级修复问题、跳过主链路、误报完成或把目标态写成当前态。若没有统一工作流，AI 容易先写 C++ Core / SDK 再倒推补 DSL / IDL，或手改 IR / generated 产物规避工具链，导致语义漂移、产物失真和不可审计。本工作流把 AI 开发行为收束到可审计流程。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

保障五个目标：可追溯（每次任务说明已读文档、任务定位、影响面）、不越层（错误在产生层修复，不下游补救）、不绕过（禁止手改 IR / IDL / generated 产物规避工具链）、不误报（完成声明必须附带新鲜验证证据）、不破坏（不回滚用户已有改动、不合并无关重构）。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

面向本仓 AI 与维护者，用于确认任务范围、开发顺序和证据边界。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文管理协作流程；架构、契约、发布与任务授权仍以各自权威来源为准。

## prerequisites [前提条件]
> 要求：列出执行本工作流前必须具备的环境、工具、权限和状态。每项应可独立检查。

- 已确定目标、授权范围、完成标准；只读/讨论模式不实施。
- 项目指令和本地配置按 `AGENTS.md#workflow` 检查，完整且未变的上下文直接复用；配置存在不代表 hook 已启用，不擅改宿主设置。
- 开发索引、架构及字段规范能按任务路由定位；只读解决当前不确定性所需章节，不要求先读完整文档树。
- 拟操作路径、owner、现有 dirty、外部链接和受保护证据边界已确认；正式命令从 `package.json` 与对应脚本核实。
## workflowSteps [工作流步骤]
> 要求：列出工作流步骤。每步包含：步骤编号、操作说明、输入、输出、验证检查点。线性步骤必须按顺序执行；存在条件分支、并行步骤或人工审批时，必须写清进入条件、退出条件和汇合条件。复杂步骤用子节拆分。 可选用 GFM 复选框 `- [ ]` 标注可执行项；流程定义不强制。

### taskClassification [任务分类]
> 要求：先按任务意图分流，决定允许动作和必要读取范围。

步骤 1：以用户目标、授权和可观察结果为输入，分类后进入相应分支；混合任务只叠加实际需要的步骤。

| 类型 | 行为与退出条件 |
|---|---|
| 澄清/讨论、只读评审 | 核对必要事实，给出约束、取舍、RFC 依据或文件证据；不写文件 |
| 文档维护 | 复用 SSOT 和受管入口，不新增架构规则；试点执行卡须回看模板/方案/工作流的实际缺口 |
| 实现/修复 | 定位故障层、owner 和直接消费者，完成授权内实现与验证 |
| 测试/验收、打包 | 区分本地、集成、正式候选与 release 证据，运行所需正式入口 |

### startup [启动流程]
> 要求：分类后按触发条件读取并回执；缺失输入只阻塞依赖它的步骤。

步骤 2：按 `AGENTS.md#workflow` 读取项目指令与配置；开发/修复/审查读开发索引及对应指南。架构判断、涉及边界的实现及正式验收结论读架构正文；字段规则或故障定位再追加 Core/SPEC/META。纯命令复跑先读脚本入口与失败文件。未变化的有效内容复用。

输出读取路径和用途，只列实际读取文件；缺失、乱码或冲突说明事实。汇合条件：本任务所需合同、owner、命令和证据边界明确，而不是整个索引已读完。

### developmentOrder [开发顺序]
> 要求：按实际影响推进主链路，契约变化先行，不为内部修复制造无关契约改动。

步骤 3：实现/修复以预期、实际结果和最小真实复现为输入；先定位根因，再按下表推进。范围内问题连续修复，范围外依赖给出证据，不扩大写集。

| 阶段 | 操作与验证检查点 |
|---|---|
| 合同与影响 | 找到唯一 owner、直接调用方和相关配置/预算消费者；公开合同变化先改 `.ofsl.ts` 并经 Compiler/`VerifyIRPass`，禁止从 Core/SDK 倒推补契约；纯内部修复复用现行合同 |
| 产物 | 受影响 IR/IDL/C API/SDK/WASM exports 由工具链生成，不手改；未受影响层不制造改动 |
| 实现与包装 | 长期核心语义只在 `cpp/core/<module>/`；SDK 只包装 C API/WASM（v3.0.0 C++ 异常双边界：对外纯 C ABI `1.0.0` 与 100% Header-Only `cpp_sdk` 零 STL 全 `noexcept`，内部 `cpp/core/`/`cpp/pal/` 与 Emscripten WASM `-fexceptions` 保留异常并在 C 边界拦截，禁向 Core/WASM 误套 `-fno-exceptions`） |
| 开发反馈 | 复用或补充能失败的真实复现，修复后检查原故障和直接影响；跨进程、Native、Provider 等故障不能仅由 mock 或 synthetic 协议测试代证 |
| 批次验收 | 按 [CI 分层表](../ci/OFSL-CI-MVP.md) §ciLayering 集中运行受影响门禁，复用身份/输入/时效仍有效的证据；候选冻结和完整验收遵守所属计划 |
| 文档同步 | 更新实际变化涉及的说明、索引与完成状态；模块执行卡试点先落总览卡/功能卡，再修订确认的模板/方案/工作流缺口，不每次小修重开试点 |

步骤 4：通过下节完成声明、自检及独立审计后交付；未完成必需项单列，不用局部成功替代。已有结果无新修改或未决问题时停止追加测试/审查。

### architectureDocSkeleton [架构设计文档骨架]
> 要求：承接自 `AGENTS.md` 的固定 13 节架构 / 设计文档骨架；标题格式 `# <主题> 架构 / 设计文档`（附 `版本：vX.Y；地位：SSOT/补充；适用范围：模块/链路`），按需裁剪、不增未授权章节。

1. `背景与目标`
2. `范围与非目标`
3. `主链路定位`
4. `模块 / 层级影响面`
5. `关键决策（论证与拒绝的替代）`
6. `接口契约（受限 TS，不写实现）`
7. `资源模型与生命周期（如适用）`
8. `权限与 Zero Trust（如适用）`
9. `内存 / 编码 / ABI`
10. `跨语言一致性`
11. `演进（add-only / RFC / breaking）`
12. `风险与缓解`
13. `验收清单`
## gates [门禁检查点]
> 要求：列出工作流中的关键门禁。每个门禁包含：位置（在哪两步之间或哪个分支节点）、检查条件、通过标准、失败处理。能自动化验证的门禁必须写出命令或检查项；必须人工判断的门禁必须写出负责人角色、判定依据和记录方式。

**完成声明门禁**（位置：步骤 3 批次验收之后、对外宣称完成之前）。检查条件：每条完成声明必须附带对应证据；任一缺失则视为未通过，按 `errorHandling` 处理，不得使用"应该能过""看起来没问题""等后续补齐"作为证据。

| 声明 | 必须证据（通过标准） |
|---|---|
| 文档已写入 | 本次授权路径的 `git diff` 或文件列表 |
| 本批文档已完成 | 核对本批必需内容及适用受管门禁；历史 pending/blocked 不因文字存在就要求全仓清零 |
| 本地 gate 通过 | 命令、退出码和业务断言/报告；复用证据须仍匹配本次输入与身份 |
| 工具链闭环完成 | 相关 Compiler/Generator/test gate 均有仍有效的对应输出 |
| 发布门禁满足 | `META-Acceptance` §15 全部相关项有报告或测试证据 |

**AI 自检与独立审计门禁**（位置：完成声明门禁之前的人工判断节点）。负责人角色：执行任务的 AI 代理；判定依据：采用**影响驱动自检**——逐项核对下表及本轮实际触及的 H1–H5 / P1–P15 / RFC / 注册表 / v3.0.0（零异常双边界、零 STL、纯 C ABI `1.0.0`、API v2、冻结槽只读）约束并附证据，未触及域合并为单行 N/A 原因；记录方式：在任务输出中显式给出自检结论。交付前按 `AGENTS.md#collaborationProtocol`，由未参与实施且不继承实施上下文的同级新 AI 独立只读审计本批差异；修正由原审计者定向复核，不能用自检替代。

| # | 检查项（通过标准：全部为是） |
|---|---|
| 1 | 是否列出已读取文档 |
| 2 | 是否确认任务属于哪个主链路阶段 |
| 3 | 是否只修改任务相关文件 |
| 4 | 是否没有手改 IR / IDL / generated |
| 5 | 是否没有把目标态 gate 写成当前已完成 |
| 6 | 是否有足以支撑完成声明且仍有效的验证证据 |
| 7 | 是否说明未完成项和下一步 |
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义工作流约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；每条约束必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/startup-read-order: 先分类任务，再按 AGENTS.md 的触发条件读取项目指令、配置、开发指南及所需架构/Core/SPEC/META；未变化的完整内容复用，缺项不得静默跳过; bind=feature/startup-flow
- policy/task-classification-first: 必须先把任务归入澄清/文档/实现/测试/评审之一并采用对应行为分支，澄清类不得改文件; bind=feature/task-classification
- policy/contract-first-order: 公开合同变化先经契约→生成→实现/包装→验收；内部修复只改受影响层，禁止从 Core/SDK 倒推补合同或手改生成物; bind=feature/development-order
- policy/no-cross-layer-fix: 错误必须在产生层修复，不得在下游目录补救; bind=feature/development-order,feature/write-boundary
- policy/no-generated-handedit: 禁止人工手改 ofsl/ir、ofsl/idl、generated 产物来规避工具链; bind=feature/write-boundary
- policy/write-boundary-respected: 各目录写入必须满足允许条件、不触碰禁止项（如开发文档不新增 H1-H5/P1-P15、架构文档不在开发任务中顺手改）; bind=feature/write-boundary
- policy/completion-evidence-required: 完成声明须有匹配输入、身份和时效的命令/文件证据；相关变化只使受影响证据失效，不能用主观判断代替; bind=feature/completion-gate
- policy/self-check-before-claim: 对外宣称完成前必须逐项通过 7 项 AI 自检及适用独立审计并显式给出结论; bind=feature/self-check-gate
- policy/failure-explicit: 显式区分文档/命令缺失、产品失败、运行器故障、证据失鲜和环境阻塞；范围内继续定位修复，不静默跳过、不扩写集、不把首个失败当停止整个任务的理由; bind=feature/failure-handling
## featureList [可交付物]
> 要求：以 feature/<id> 单行条目罗列各步骤的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/startup-flow: done: 任务分类后的按需读取与回执规程; type=doc; files=docs/development/AI-Development-Workflow.md; tests=docs/development/AI-Development-Workflow.md
- feature/task-classification: done: 任务分类分流（澄清/文档/实现/测试/评审）行为约束; type=doc; files=docs/development/AI-Development-Workflow.md; tests=docs/development/AI-Development-Workflow.md
- feature/development-order: done: 契约优先的按层开发顺序规程; type=doc; files=docs/development/AI-Development-Workflow.md; tests=docs/development/AI-Development-Workflow.md
- feature/write-boundary: done: 各目录写入边界（允许条件与禁止项）; type=doc; files=docs/development/AI-Development-Workflow.md; tests=docs/development/AI-Development-Workflow.md
- feature/completion-gate: done: 完成声明门禁及其证据要求; type=doc; files=docs/development/AI-Development-Workflow.md; tests=docs/development/AI-Development-Workflow.md
- feature/self-check-gate: done: 提交前 7 项 AI 自检门禁; type=doc; files=docs/development/AI-Development-Workflow.md; tests=docs/development/AI-Development-Workflow.md
- feature/failure-handling: done: 五类失败的处理策略; type=doc; files=docs/development/AI-Development-Workflow.md; tests=docs/development/AI-Development-Workflow.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录各门禁和步骤的验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/workflow-binding-after-upgrade: pass: AIAudit EXE audit --audit-all --only 本文件返回 exit 0 且主绑定 WorkflowV1，确认升级后 P/F/T 交叉引用自洽; covers=policy/startup-read-order,policy/task-classification-first,policy/contract-first-order,policy/no-cross-layer-fix,policy/no-generated-handedit,policy/write-boundary-respected,policy/completion-evidence-required,policy/self-check-before-claim,policy/failure-explicit; reviewed=Codex; datetime=2026-06-04T00:00:00+08:00
- test/semantic-preserved-from-universal: pass: 升级仅将原 UniversalV1 正文归槽到 WorkflowV1 各 section，未新增流程、未丢失原八节信息; covers=policy/startup-read-order,policy/task-classification-first,policy/contract-first-order; reviewed=Codex; datetime=2026-06-04T00:00:00+08:00

## errorHandling [异常处理]
> 要求：说明工作流执行中遇到异常时的处理策略：回滚、跳过、人工介入的判定条件和操作步骤。

| 失败类型 | 处理与恢复条件 |
|---|---|
| 文档缺失/矛盾 | 核对真实路径和权威来源；只暂停依赖缺失合同的步骤，可独立工作继续 |
| 命令不存在 | 核对 cwd、`package.json`、PATH/版本；区分未实现与入口错误，不能宣称通过 |
| 测试或运行失败 | 保存首个真实失败及受影响边界，区分产品、夹具/runner、超时、证据身份与环境；同根因错误去重，在授权 owner 修复后重验原故障和直接消费者 |
| 架构/授权冲突 | 回到 SSOT 和已有批准；仅重大合同、权限或成本缺口需用户决定，不因有两个合规实现就追问 |
| 环境/sandbox 阻塞 | 记录缺少条件，不把工具失败当产品 BUG；有新证据或条件变化才重试 |
| 冻结候选失鲜 | 遵守原计划恢复/新候选流程，不重写冻结 receipt，不用普通局部证据替代完整门禁 |

不得吞错、放宽断言、补第二执行链或无依据兜底；无关非阻塞发现简记后继续主线。
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active 状态，管理开发协作流程。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持按需读取、职责定位、分层验证、v3.0.0 异常双边界/影响驱动自检与受管文档和真实证据一致。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

2027-01-02 同步 v3.0.0（RFC-0064/Plan0052）协作对齐（1.1 补充，受 `WorkflowV1` 模板未开放 `metadata.version`/`datetime` 约束，front matter 保持 `1.1`）：移除已废除编辑器配置引用，承接 13 节 `architectureDocSkeleton`，明确 C++ 异常双边界与影响驱动自检；产品状态从开发索引进入所属计划，历史验收记录仅说明当时版本。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1 补充（v3.0.0） | 2027-01-02 | 版本口径勘误：受 `@openfsn/aiaudit 0.2.21` `WorkflowV1` 未开放 `metadata.version`/`datetime` 且 `versionHistory` 仅支持 `prepend`/`append` 约束，front matter 保持 `1.1`（紧邻下条 `1.2` 实为本次 `1.1 补充（v3.0.0）` 对齐）。
- 1.2 | 2027-01-02 | 移除已废除编辑器目录配置文件引用，在 `workflowSteps` 末尾承接 13 节 `architectureDocSkeleton`，并同步 v3.0.0 C++ 异常双边界与影响驱动自检。
1.1 补充 | 2026-10-29 | 对齐当前 WorkflowV1 外壳及按任务读取、原职责修复、批次验证和证据复用；保留历史验收记录，不产生产品验收结论。
- 1.1 | 2026-06-04 | 从 `UniversalV1` 外壳升级为 `WorkflowV1` 强模板，原正文归槽到工作流各 section 并补齐 policy/feature/test 三元追踪，语义不变。
- 1.0 | 2026-06-03 | 迁移为 AIAudit `UniversalV1` 可审计文档外壳，保留原正文语义。
