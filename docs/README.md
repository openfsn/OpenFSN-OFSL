---
id: ofsl-docs-readme-root
type: doc.universal
protocol: aiep@1.0
template: UniversalV1
status: active
module: docs
version: "1.4"
datetime: "2026-06-06T21:26:04+08:00"
---

# title [OFSL 包与库消费者手册、开发指南、架构规范及受管治理文档的分类导航入口]
> 要求：用一句话概括文档核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**版本**：V1.4
**地位**：本文是 `docs/` 目录级导航文档；不是架构 SSOT，不替代 `docs/architecture/OFSL-Architecture.md`、`OFSL-Core.md` 或任何 `SPEC-*` / `META-*`。
**适用范围**：OpenFSN OFSL 标准库仓库内的架构文档、开发文档、RFC、CI 方案与目录阅读路径。

---

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 仓库根使用入口 |
| `overview` | 说明本文档的导航地位、目标读者和边界 |
| `mainContent` | 给出标准读取顺序、子目录地图、任务路由和维护规则 |
| `appendix` | 保留任务路由、维护规则和快速索引 |
| `currentStatus` | 说明当前文档状态和本轮可审计化迁移状态 |
| `versionHistory` | 记录版本变更 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL 仓库使用入口](../README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

为消费者和维护者提供分类导航，帮助读者先确定任务，再进入对应手册或权威规范。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`docs/` 是 OFSL 仓库的项目文档区，承载架构 SSOT、开发执行指南、治理记录与本地 gate 方案。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

使用者、OFSL 维护者、AI 协作代理和审查者。使用者查包与库的公开接口；贡献者再查开发、架构与治理流程。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文只负责目录导航和阅读路径，不新增 H1-H5 / P1-P15，不替代字段级 `SPEC-*`，不定义新的模块能力，也不作为其它仓库工具链强制规范。

## mainContent [正文]
> 要求：写出本文档的主体内容。必须围绕文档目的展开，至少包含核心事实、关键步骤、设计说明、决策依据、结论或可执行要求中的一种；不要只写占位句、泛泛背景或跳转到参考文档。

**包与库使用者先读这里**

| 任务 | 入口 |
|---|---|
| npm/TypeScript/WASM、预编译 C++ 库、OFSC 6.3 接手 | [消费者手册](root/universal/0004-ofsl-package-consumer-handbook.md) |
| 可复制的 OpenFSN 文档结构与检查清单 | [消费者文档模板](_tooling/universal/0001-package-consumer-documentation-template.md) |
| 逐包源码参考与仓库 runner 的适用前提 | [OFSTD 示例](../examples/ofstd-v2/README.md) |

使用者无需先阅读 Compiler、Generator 或 Core 实现。以下标准读取顺序适用于维护 OFSL 本身；参考模板由其他项目 owner 自行采纳，不是跨仓强制规范。
**维护 OFSL 本身的标准读取顺序**

| 顺序 | 文档 / 目录 | 用途 |
|---|---|---|
| 1 | `AGENTS.md` | 项目级角色、启动规程、输出格式与架构红线摘要 |
| 2 | `.codex/config.toml` / `.codex/hooks.json` | 项目本地 Codex 启动与回执约束 |
| 3 | `docs/architecture/OFSL-Architecture.md` | 架构 mental model、主链路、H1-H5、P1-P15、任务路由 |
| 4 | `docs/architecture/OFSL-Core.md` | 通用语义规则：类型、内存、错误、Pass、SDK 路径、权限 |
| 5 | 任务相关 `docs/architecture/SPEC-*.md` / `META-*.md` | 字段级、目录、C API、SDK、Runtime、验收、治理规则 |
| 6 | `docs/development/README.md` 与对应开发指南 | 将架构 SSOT 映射到可执行开发、测试、审查与完成证据 |

**子目录地图**

| 路径 | 定位 | 入口 |
|---|---|---|
| `docs/architecture/` | 架构 SSOT 与字段级规范 | `docs/architecture/OFSL-Architecture.md` |
| `docs/development/` | 开发、修复、测试、审查与验收执行指南 | `docs/development/README.md` |
| `docs/rfc/` | 架构变更、模块边界、ABI / IDL Schema、权限或发布门禁的治理决策 | `docs/rfc/README.md` |
| `docs/ci/` | 本地 CI、hook、gate 与开发期架构守门方案 | `docs/ci/OFSL-CI-MVP.md` |
| `docs/collaboration/` | 多协作者态势文档：日志（已发生）、任务队列（待办）、进度表（落地对账）、教训库（踩坑） | `docs/collaboration/Dev-Log.md` |
| `docs/feedback/` | 跨项目反馈：OFSL 作为宿主对外部工具（AIAudit 等）的黑盒问题报告 | `docs/feedback/AIAudit-Blackbox-Feedback.md` |

## appendix [附录]
> 要求：放置长 JSON、数据表、规范原文、代码块等不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### taskRoutes [开发任务路由]

| 任务 | 首选阅读路径 | 说明 |
|---|---|---|
| 架构概念、模块边界、主链路判断 | `OFSL-Architecture.md` -> `OFSL-Core.md` | 多数架构判断必须从这两份开始 |
| DSL / IR / IDL / Compiler / Generator | `OFSL-Architecture.md` -> `OFSL-Core.md` -> 对应 `SPEC-*` | 按 `OFSL-Architecture.md` 的任务路由追加 1-2 份字段级 SPEC |
| C API / ABI / Runtime / SDK / WASM | `OFSL-Core.md` -> `SPEC-CAPI.md` / `SPEC-SDK.md` / `SPEC-Runtime-PAL.md` | 必须区分 Native 与 WASM 双轨，不得混称生成器与编译器边界 |
| 命名、目录结构、Code Review 红线 | `OFSL-Architecture.md` -> `SPEC-Repo.md` | 目录调整和文档入口维护必须保持目标态目录一致 |
| 开发、修复、测试、验收 | 架构路由文档 -> `docs/development/README.md` | 开发指南不替代架构 SSOT，只提供执行顺序与完成证据 |
| RFC、发布、baseline、audit report | `OFSL-Architecture.md` -> `META-Governance-Release.md` / `META-Acceptance.md` | 触发 RFC 的变更必须引用 `status: Accepted` 的 RFC |
| 本地 gate / hook / CI | `OFSL-Architecture.md` -> `SPEC-Repo.md` -> `docs/ci/OFSL-CI-MVP.md` | 本地 CI 是架构守门层，不是第二套编译器 |

### maintenance [维护规则]

| 规则 | 判定 |
|---|---|
| MUST 保持 `OFSL-Architecture.md` 为架构入口 | 本文只能导航，不得复制并改写主链路规则 |
| MUST 标明文档地位 | 新增文档必须说明是否为 SSOT、开发指南、RFC、实施方案或状态记录 |
| MUST 区分当前态与目标态 | 未落地 gate、未实现工具链或过渡目录不得写成完成 |
| MUST 使用可判定措辞 | 使用 MUST / SHOULD / MAY，不使用“尽量”“最好”等不可审查表述 |
| MUST 避免跨项目混用 | 本目录只描述 OFSL 本体，不作为其它仓库的行为规范 |

### quickIndex [快速索引]

| 关键词 | 去哪 |
|---|---|
| 主链路 / H1-H5 / P1-P15 | `docs/architecture/OFSL-Architecture.md` |
| 类型、内存、错误、Pass、权限 | `docs/architecture/OFSL-Core.md` |
| 目录、命名、红线 | `docs/architecture/SPEC-Repo.md` |
| 开发指南入口 | `docs/development/README.md` |
| 执行卡模板 | `docs/development/Module-Feature-Execution-Card-Template.md` |
| RFC 模板 | `docs/rfc/templates/rfc-template.md` |
| 本地 CI 目标方案 | `docs/ci/OFSL-CI-MVP.md` |
| 已发生了什么（日志） | `docs/collaboration/Dev-Log.md` |
| 接下来做什么（任务队列） | `docs/collaboration/Task-Queue.md` |
| 落地到哪了（进度对账） | `docs/collaboration/Progress.md` |
| 别再踩的坑（教训库） | `docs/collaboration/Lessons.md` |
| AIAudit 系统问题反馈 | `docs/feedback/AIAudit-Blackbox-Feedback.md` |

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active；消费者与维护者分类导航，保留原架构与治理入口。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

从公开包与库完成消费，不要求使用者读取仓库实现；贡献者按任务返回原权威规范。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

新增消费者手册与可复制文档模板入口，修复既有 UniversalV1 索引格式。S48/F 与 B5 本机验收见 Plan0045；跨平台、OFSC 外部验收和正式 release 后置，导航不扩大验收结论。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.4 | 2026-06-06 | 子目录地图与快速索引新增 `docs/collaboration/`（日志 / 任务 / 进度 / 教训四份协作文档）与 `docs/feedback/`（AIAudit 黑盒反馈报告）。
- 1.3 | 2026-06-03 | 迁移为 AIAudit `UniversalV1` 可审计模板，补齐 `protocol` 和带时区 `datetime`。
- 1.2 | 2026-05-26 | 建立 `docs/` 目录导航、任务路由和维护规则。

---
