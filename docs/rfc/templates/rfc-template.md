---
id: ofsl-rfc-templates-rfc-template
type: universal
protocol: aiep@1.0
template: UniversalV1
status: template
module: docs
version: "1.0"
datetime: "2026-06-03T00:00:00+08:00"
---
# title [RFC-XXXX Short title]
> 要求：用一句话概括文档核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `overview` | 说明本文档的原始地位、读者和迁移边界 |
| `mainContent` | 保留迁移前正文内容 |
| `currentStatus` | 说明当前 AIAudit 可审计化状态 |
| `versionHistory` | 记录版本变化 |

## overview [概述]
> 要求：说明文档目的、背景、目标读者、范围与边界。回答：本文档为何存在、谁该读、不覆盖什么。

本文档由 OFSL 历史 Markdown 迁移为 AIAudit 可识别的 `UniversalV1` 受管文档。迁移只调整元数据和章节外壳，原有正文作为 `mainContent` 保留；本文不新增 H1-H5 / P1-P15，不替代 `docs/architecture/OFSL-Architecture.md`、`OFSL-Core.md` 或相关 `SPEC-*` / `META-*` 的语义判断。

目标读者是 OFSL 维护者、AI 协作代理和审查者。需要字段级或架构级判断时，仍应回到原正文引用的架构 SSOT 和任务相关 SPEC。

## mainContent [正文]
> 要求：写出本文档的主体内容。必须围绕文档目的展开，至少包含核心事实、关键步骤、设计说明、决策依据、结论或可执行要求中的一种；不要只写占位句、泛泛背景或跳转到参考文档。

**RFC-XXXX Short title**

**1. 背景**

说明为什么现有 H1-H5、P1-P15、SPEC 或 META 无法覆盖该变更。

**2. 触发项**

| 触发项 | 是否命中 | 说明 |
|---|---|---|
| `new_module` | 否 |  |
| `module_dependency` | 否 |  |
| `cross_module_resource` | 否 |  |
| `coverage_threshold` | 否 |  |
| `idl_schema_major` | 否 |  |
| `abi_breaking` | 否 |  |
| `global_error_code` | 否 |  |
| `runtime_pal_public_surface` | 否 |  |

**3. 决策**

| 决策 | 论证 | 拒绝的替代方案 |
|---|---|---|
|  |  |  |

**4. 影响面**

| 层级 | 文件 / 模块 | 影响 |
|---|---|---|
| DSL / IDL |  |  |
| C API / ABI |  |  |
| Generator / SDK |  |  |
| Runtime / PAL |  |  |
| CI / Release |  |  |

**5. 兼容与迁移**

说明 add-only、major + shim、baseline 更新和消费者迁移策略。

**6. 验收条件**

- [ ] 相关 SPEC / META 已更新。
- [ ] CI 能机器判断该 RFC 是否满足。
- [ ] baseline / audit report 记录该决策。

**7. 审批记录**

| 审批人 | 结论 | 日期 | 备注 |
|---|---|---|---|
|  |  |  |  |

**misc [历史 front matter]**
引用：要求：仅放置暂时无法归入以上各节的零散内容。每项内容必须说明为什么暂时无法归类，以及后续应迁入哪个正式槽位。

```yaml
rfc: RFC-XXXX
title: Short title
status: Draft
created: YYYY-MM-DD
owners:
  - ""
approvers: []
triggers:
  - ""
related_prs: []
supersedes: []
superseded_by: ""
```

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

本文是 RFC 写作模板，处于 AIAudit 受管状态；模板中的 `status: Draft` 是新 RFC 默认生命周期示例，不代表任何 RFC 已批准。本轮仅完成 AIAudit P2 可审计化外壳迁移；正文语义保持迁移前含义。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0 | 2026-06-03 | 迁移为 AIAudit `UniversalV1` 可审计文档外壳，保留原正文语义。
