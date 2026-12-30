---
id: ofsl-root-index-lessons
type: doc.lessons
protocol: aiep@1.0
template: LessonsV1
status: active
module: root
version: "1.0"
datetime: "2026-07-02T16:11:01+08:00"
---

# title [OFSL 根教训索引]
> 要求：用一句话概括本教训库覆盖的项目或范围。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/README.md](../../README.md)

## overview [说明]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文档是 `OpenFSN-OFSL` 根级共享教训索引，用于给协作者提供稳定入口，避免根级教训入口缺失导致审计门禁无法运行。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

本索引在 Restricted TS Core 最小切片验收阶段补齐。详细教训已经存在于 `docs/collaboration/Lessons.md`，本文只登记本轮与根级治理或公共包抽取直接相关的教训。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 维护者、AI 协作代理和 AIAudit 审计流程。读者应从本文获取根级教训入口和本轮新增教训。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文只覆盖根级索引和跨切片关键教训；不替代 `docs/collaboration/Lessons.md` 的完整教训库。

## lessons [教训记录]
> 要求：每条教训一个三级标题，格式 ### LSN-NNN [标题]，NNN 为三位数字序号，从 000 起递增，不复用。新条目写在本节最上方。条目正文用无序列表写：类型（pitfall 或 error）、触发场景、症状、根因、正确做法、关联（可选，相关提交、文档或链接）、状态（active 表示仍需防范，resolved 表示已被机制根除）。LSN-000 建议保留为本库使用说明。本节须始终保留至少一条合法格式条目。接近容量上限时，把已根除的条目移出至同模板的归档文档（原文档名加 -archive-1 这类后缀）。

### LSN-001 [公共包直接 import 的依赖必须在包内声明]
- 类型：pitfall
- 触发场景：给 `@openfsn/codegen-kit` 新增 `restricted-ts` 子路径并直接 `import 'typescript'`
- 症状：仓库内测试可因根 devDependency 通过，但打包或独立消费会缺少 `typescript`
- 根因：公共包依赖了根仓环境而未声明自身运行时依赖
- 正确做法：凡是包运行时直接 import 的模块，必须写入该包 `dependencies`；根仓 devDependency 只能作为开发便利，不可作为消费者契约
- 关联：docs/_tooling/plan/0010-restricted-ts-core-reuse-plan.md
- 状态：active

### LSN-000 [本索引使用说明]
- 类型：pitfall
- 触发场景：新协作者只看根级治理入口，不知道详细教训在何处
- 症状：重复忽略 `docs/collaboration/Lessons.md` 中已记录的 BOM、门禁与审计坑
- 根因：根级入口缺失或入口与历史协作文档分离
- 正确做法：根级索引只放跨切片关键教训，详细教训仍回到 `docs/collaboration/Lessons.md`
- 状态：active
