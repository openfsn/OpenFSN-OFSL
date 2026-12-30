---
id: ofsl-consumer-documentation-open-source-handoff-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: _tooling
version: "0.1"
datetime: "2026-10-20T04:11:33.330Z"
---

# title [OFSL 包与原生库消费者手册、可复用文档模板及开源源码交付批次实施方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围 |
| `implementationPlan` | 实施方案 |
| `timeline` | 里程碑 |
| `risks` | 风险 |
| `structuredRules` | 约束规则 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL 开发文档入口](../../development/README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

使使用者与 AI 仅凭公开包的 manifest、exports、声明文件、头文件和消费者手册，识别正确入口并使用 npm / Native 交付；提供其他 owner 可采纳的文档模板。本计划只管理当前跨目录文档、示例、源码许可与 Git 交付批次，不接管产品实施。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

用户已授权完善手册、示例和模板，并合并所有分支、提交及 PUSH。本批从普通文档扩展为跨目录开源消费文档交付；当前 changed-set 审计返回 change-size-requires-plan，须补齐真实范围和交付门禁。手册与示例已实施、定向 JavaScript 消费 smoke 已通过，审计与 Git 交付仍进行中。本计划记录已发生事实及剩余步骤，不把补建计划解释为此前已有审批或正式发布验收。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL npm / Native 使用者、负责接入的 AI、文档与包源码 owner、主代理及独立审查者。其他项目可采纳模板的检查结构，必须替换为自身公开包事实，不得沿用 OFSL 候选结论。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

Plan0042、Plan0045、Plan0046 继续分别承担原有产品命名、续跑收口与生态配置职责；本计划不成为第二产品实施真源。只覆盖手册、模板、入口导航、已存在 quickstart 示例、根 LICENSE、必要根文件许可配置及本批正常 audit / commit / merge / push。禁止开发 OFSC、改公开 API / Core / Generator / pack 流程、安装依赖或改 PATH、改写冻结 S48 / F 证据、重审 351 项或宣称正式 release。其他仓与 packages/docs Junction 目标只读。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 路径 / 范围 | 本批交付 | 负责人及限制 |
|---|---|---|
| `docs/root/universal/0004-ofsl-package-consumer-handbook.md` | 包身份、入口发现、公开声明、npm / Native 接入与排障手册 | 主代理整合；使用 UniversalV1，不新增字段级产品规格 |
| `docs/_tooling/universal/0001-package-consumer-documentation-template.md` | 其他 owner 可采纳的公开包消费文档模板 | 替换项目占位信息；不把模板当消费验收 |
| `README.md`、`docs/README.md`、`docs/development/README.md`、`docs/root/progress/0000-index-progress.md`、`AGENTS.md` | 导航和当前状态同步 | 仅必要入口；不改架构硬约束或旧冻结记录 |
| `packages/codegen-kit/README.md`、`packages/ofsl-consumer-kit/README.md`、`packages/package-config/README.md` | 各工具包公开用途、消费入口与限制 | 不改包实现、版本、exports 或发布内容 |
| `examples/ofstd-v2/README.md`、`examples/quickstart/README.md`、`examples/quickstart/version.mjs`、`examples/quickstart/native/CMakeLists.txt`、`examples/quickstart/native/main.cpp` | 与手册同源的 Version 最小示例 | 使用公开入口；不引入内部源码捷径 |
| `LICENSE`、现有 AIAudit 配置中的 `allowedRootFiles` | Apache-2.0 源码许可与根文件合法入口 | 配置只增补 LICENSE，保留已有项；不声称已修复冻结 tgz 许可闭包 |
| 本 Plan0047、相应官方 doc-op | 本批范围、执行顺序和证据边界 | 官方 create / update 事务；不改其他 Plan 的职责 |
| `temp/p42-docs-20261020/**` | 本轮表单、静态核对、smoke、审查与过程捕获 | 临时材料不提交；仅清理本轮已确认所有权的项 |
| `main` 与经独立核对的 archive 分支历史 | 已授权本地提交、历史整合、`git push deploy main` | 主代理唯一执行；不改冻结分支内容，不强推 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] 核实用户授权、公开包与同版声明/头文件，保持原Plan0042/0045/0046职责和冻结证据。
- [x] 交付消费者手册、参考模板、公开工具包说明及JS/C++/CMake复制示例，完成规范路径和全部入口引用。
- [x] 静态核对18份文本、主要链接与3份复制代码，从S48原始包运行Version smoke并核实退出0和实际输出。
- [x] 完成独立文档与历史合并审查；修正许可交付文案，保留C++/browser/跨平台等未运行边界。
- [x] 通过全局audit blocking0、凭据扫描和正常hook，提交治理基线def4f173及文档26b544c8。
- [x] 正常合并历史为b0de061a，双parent和tree不变校验通过；原S48/F工作区及身份保持。
- [x] git push deploy main退出0；ls-remote读回同b0de061a。本状态记录将再正常提交推送，不作自引用release绑定。
- [ ] 约6.4MB本轮解包副本删除被自动审批审查拒绝（blocked by policy），保留且不换方式重试；Node终核另存process报告，冻结证据不删。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| D1 范围与事实 | 公开入口、消费示例及证据边界一致 | 本批，已实施与定向核对 | 手册、模板、示例及原始过程记录 |
| D2 文档与许可门禁 | 最终规范路径、官方诊断和 changed-set 审计通过 | D1 后，本批进行中 | 规范文档、LICENSE、合规 doc-op |
| D3 Git 整合 | 正常提交及保留 main tree 的历史整合 | D2 通过后 | 可审查本地提交和 merge 记录 |
| D4 已授权部署推送 | deploy main 接收并读回 | D3 通过后 | 实际 push 输出与远程引用证据 |
| 后置产品工作 | 正式包许可、手册入包、跨平台 / OFSC / release | 不在本批 | 回原权威计划推进，不由本计划宣布完成 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 处理 |
|---|---|
| 许可 | 根 LICENSE 仅覆盖源码；冻结 tgz 许可与手册缺口后置。 |
| 证据 | JS、静态、tooling 分别记账，不扩称验收。 |
| 合并 | 独审核对 archive 仅有冻结历史后才普通 ours merge；引用变化重核。 |
| 拒绝 | 不降断言、不绕 hook、不强推、不清理服务器。 |
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/public-surface: 手册和示例只消费公开包 manifest / exports / 声明 / 头文件；禁止内部源码捷径，代码片段必须与对应示例一致; bind=feature/consumer-handbook,feature/reusable-template
- policy/single-authority: Plan0042 / 0045 / 0046 维持产品职责，本计划仅承载本批文档与 Git 交付，不修改 API / Generator / pack 或冻结 S48 / F，不重审 351 项; bind=feature/consumer-handbook,feature/git-handoff
- policy/source-license: 根 LICENSE 及 allowedRootFiles 仅解决本次源码许可入口；不得将冻结 tgz 缺 LICENSE / NOTICE 或新手册未入包写成已解决; bind=feature/source-license
- policy/evidence-ceiling: 静态核对、单条 JS smoke、历史 tooling 门禁分别记账；不扩称 Native 编译、浏览器、跨平台、OFSC 或正式 release; bind=feature/consumer-handbook,feature/reusable-template,feature/git-handoff
- policy/managed-gate: 受管文档走官方事务且诊断 valid:true；最终 changed-set 全局审计通过后才正常提交，不绕过 hook，不安装或替换 CLI; bind=feature/managed-delivery
- policy/git-history: 合并前复核等价与独有提交及 main tree，普通合并保留冻结历史；只按已授权目标 push deploy main，不强推、不清理远端; bind=feature/git-handoff

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/consumer-handbook: done: 规范路径手册及JS/C++/CMake复制示例已交付，静态公开面和JS原始包运行已核实；本轮未重新编译C++或运行浏览器。; type=doc; files=docs/root/universal/0004-ofsl-package-consumer-handbook.md,examples/quickstart,examples/ofstd-v2/README.md; tests=temp/p42-docs-20261020; owner=Codex-main
- feature/reusable-template: done: 参考模板与三个工具包说明已交付，其他owner可自行采纳；不作为跨仓强制标准或冻结包内文档已补齐的证明。; type=doc; files=docs/_tooling/universal/0001-package-consumer-documentation-template.md,packages/codegen-kit/README.md,packages/ofsl-consumer-kit/README.md,packages/package-config/README.md; tests=temp/p42-docs-20261020; owner=Codex-main
- feature/source-license: done: 源码LICENSE及单项根许可基线def4f173已通过正常hook并提交；冻结归档许可闭包仍为发布后置。; type=config; files=LICENSE,.openfsn/aiaudit; tests=temp/p42-docs-20261020; owner=Codex-main
- feature/managed-delivery: done: 官方文档事务、诊断、全局audit blocking0及正常文档提交26b544c8已完成；非阻塞告警保留。; type=doc; files=docs/_tooling/plan/0047-consumer-documentation-and-open-source-handoff-plan.md,README.md,docs/README.md,docs/development/README.md,docs/root/progress/0000-index-progress.md,AGENTS.md; tests=temp/p42-docs-20261020; owner=Codex-main
- feature/git-handoff: done: S48/F历史已通过b0de061a接入main且tree不变，deploy main PUSH退出0并远端同SHA读回；临时副本删除受自动审批阻塞另列。; type=doc; files=docs/_tooling/plan/0047-consumer-documentation-and-open-source-handoff-plan.md; tests=temp/p42-docs-20261020; owner=Codex-main

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/git-source-delivery: pass: 文档提交26b544c8及治理基线def4f173正常hook通过，合并b0de061a双parent绑定文档提交和原F=c57f527e，tree与合并前一致，S48/F均为main祖先；git push deploy main退出0，ls-remote读回同b0de061a。仅源码文档/Git交付，副本删除被自动审批拒绝而保留，不声明正式release或冻结包文档/许可已补; covers=policy/public-surface,policy/single-authority,policy/source-license,policy/evidence-ceiling,policy/managed-gate,policy/git-history; reviewed=Codex-main,independent-merge-review; datetime=2026-10-20T04:26:51Z
- test/docs-local-verified: pass: 规范路径18份文本UTF-8无BOM/LF且不超过40KiB，主要入口0缺失链接，3份可复制示例与手册一致；原S48包隔离Version调用exit0输出281474976710656；独审P0/P1无，许可文案P2已修正；全局audit blocking0，29文件凭据扫描0命中。未跑C++/browser/fullbuild，不声明包内文档或正式发布完成; covers=policy/public-surface,policy/evidence-ceiling,policy/source-license,policy/managed-gate; reviewed=Codex-main,independent-doc-review; datetime=2026-10-20T04:22:34Z
- test/delivery-pending: pending: 最终规范路径、全局 changed-set 审计、正常 commit / merge / push 尚未全部完成；此记录不是正式 proof，不据此关闭 feature; covers=policy/managed-gate,policy/git-history,policy/source-license; reviewed=Codex-primary; datetime=2026-10-20T04:10:00Z
- test/scoped-observations: pending: 主代理报告 3 份复制代码与手册一致，16 份交付文本 UTF-8 / LF 且不超过 40KiB、链接无 missing；原 ofstd / runtime tgz 解包 JS Version smoke 实际 exit 0，输出 281474976710656。独立审查无 P0/P1，包内 LICENSE 的 P2 表述已修正文案；最终路径变更后的主代理复核仍待完成。不将本轮局部观察提升为正式受管验收; covers=policy/public-surface,policy/evidence-ceiling,policy/source-license; reviewed=Codex-primary-report,independent-review-report; datetime=2026-10-20T04:09:00Z

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本批源码消费者文档、示例、许可入口与Git交付已完成；计划保持active维护，副本清理有独立阻塞，不代表产品release关闭。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按手册在OFSC新任务继续6.3接入；包内文档/许可闭包、跨平台及release回原owner门禁，不扩展本批。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

截至本记录：正常提交def4f173/26b544c8，历史合并b0de061a且tree不变，PUSH退出0并远端main同SHA读回。S48/F身份及351批准不改；静态18文件/3示例、原始包JS smoke、独审、全局审计与正常hook均有真实证据。本记录再正常追加提交推送。自动审批拒绝删除约6.4MB解包副本，仅返回blocked by policy，保留且不重试；Node终核见本轮process报告。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.1（2026-10-20）：按实际扩大后的跨目录文档消费交付范围建档，记录已实施事实、剩余门禁、源码许可与冻结归档差异，以及已授权 Git 交付步骤。
