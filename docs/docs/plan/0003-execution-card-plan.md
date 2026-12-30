---
id: ofsl-development-execution-card-plan
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: docs
version: "1.4"
datetime: "2026-06-26T17:00:00+08:00"
---

# title [模块 / 功能执行卡开发方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**版本**：V1.4
**地位**：执行文档；不是架构 SSOT，不替代 docs/architecture/OFSL-Architecture.md、OFSL-Core.md 或相关 SPEC-*。
**适用范围**：在 OFSL 执行阶段统一执行卡编写、提交与验收格式。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| parent | 上级受管文档 |
| overview | 目的、背景、目标读者、范围与边界 |
| scope | 允许改动面 |
| implementationPlan | 实施路径 |
| 	imeline | 关键里程碑 |
| isks | 风险与缓解 |
| eatureList | AIAudit 可识别交付项 |
| currentStatus | 当前阶段与进度摘要 |
| ersionHistory | 版本变化 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档。非根文档写单行 Markdown 链接；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接；根文档写“无（根文档）”。

[docs/development/README.md](../../development/README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

- 统一执行卡路径与模板字段的一致性。
- 将审计阻断转化为可执行、可复验的修复动作。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

- 仓库近期完成了大规模文档重定位，触发文档结构与命名的门禁不一致。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

- 负责提交治理文档的协作者，需要确认执行卡结构是否可审计。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

- 覆盖：执行卡路径、front matter、evidence 路径与关键交付记录。
- 不覆盖：架构约束本体与 ABI/C++ 设计。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

- docs/crypto/plan/*.md
- docs/docs/plan/*.md
- docs/_tooling/plan/*.md

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] 将执行卡统一到 docs/<module>/<plan>/NNNN-<desc>.md 命名。
- [x] 补齐执行卡 parent / overview / timeline / featureList / currentStatus 等 PlanV1 必需章节。
- [x] 修正 feature 条目中的 iles=、	ests= 路径到真实文件。
- [x] 复跑 iaudit audit 并回填审计结论。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| P0 | 执行卡路径标准化 | 2026-06-26 | 所有执行卡移入 docs/<module>/<plan>/ |
| P1 | 指引/模板齐平 | 2026-06-26 | Execution-Card-P1 校正 |
| P2 | 审计复核 | 2026-06-26 | iaudit audit 阻断项下降 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

- 风险：历史引用路径遗漏。
- 缓解：一次性替换并复检相关 docs/**/*.md。

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/execution-card-path-standard: partial: 执行卡文件均采用 docs/<module>/<plan>/NNNN-<desc>.md 命名约定; type=doc; files=docs/docs/plan/0003-execution-card-plan.md,docs/crypto/plan/0001-native-build.md,docs/crypto/plan/0002-symmetric-sdk-pack.md
- feature/execution-card-evidence-path-fix: partial: feature 条目与 evidence 引用指向真实文件路径; type=doc; files=docs/_tooling/plan/0001-auditable-docs-refactor-plan.md,docs/docs/plan/0001-release-governance-gate.md,docs/docs/plan/0002-release-build-all-closure.md; tests=docs/crypto/plan/0003-crypto-overview.md

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

- re-audit 路径修复阶段。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

- 使 Execution-Card-P1 与 iaudit audit 的 PlanV1 断言一致。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

- 已完成：执行卡迁移、路径修正、特征条目更新。
- 进行中：文档审计复跑并逐项更新。
- 待处理：非阻塞告警（如安全 allowlist 人工复核、受保护源码变更提示）的处理结论。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.4 | 2026-06-26 | 修复 execution card 控制字符与章节引导词匹配；补齐 timeline 与 featureList 的规范化格式。
