---
id: ofsl-rfc-0001-sdk-target-registry-h4-p7
type: doc.decision
protocol: aiep@1.0
template: DecisionV1
status: approved
module: docs
version: "1.3"
datetime: "2026-06-27T02:00:00+08:00"
---
# title [RFC 0001：SDK 目标注册表与 H4/P7 多路径交付]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

本 RFC 批准 SDK 目标双层注册表，并演进 H4/P7：「四类 SDK」指 v1 四路径，不构成上限；Java/Python 等扩展路径仍须 Generator 自动生成。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级治理文档 |
| `overview` | 目的、背景、读者与范围 |
| `decision` | H4/P7 与登记机制结论 |
| `alternatives` | 备选方案比较 |
| `consequences` | 影响评估 |
| `structuredRules` | policy 约束 |
| `currentStatus` | 当前阶段 |
| `versionHistory` | 版本记录 |
| `featureList` | feature 清单 |
| `acceptanceRecords` | 验收记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档。非根文档写单行 Markdown 链接；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接；根文档写“无（根文档）”。

[../architecture/META-Governance-Release.md](../architecture/META-Governance-Release.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

批准 SDK 目标双层注册表 SSOT，并固定 H4/P7 多路径措辞，使 Java/Python 等扩展可在不误解「四类 SDK」硬上限的前提下增量交付。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

v1 已交付 TS/C++/Node/PHP；H4/P7 原写「四类 SDK」。若继续在 `generate-from-idl.mjs` 内联模板清单将违反 P12；架构 SSOT 与执行卡已定义注册表，需 RFC 锁定措辞后再并行 T1 代码。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、Generator/SDK 维护者与 AI 协作代理；读者应获得 H4/P7 演进结论、登记规则与 tier 默认。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

**覆盖**：措辞、SSOT、tier 默认、RFC 触发。**不覆盖**：T1–T4 实现细节（见 `sdk-target-registry-plan.md`）。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

**结论**：每条 `modules.json` 已启用 SDK target 须 Generator 直出完整产物；「四类 SDK」仅指 v1 四路径；扩展 add-only 登记 `sdk-targets.json` + `modules.json`；Java/Python 默认 tier-2；禁止第三处手写清单与 WASM 替代 Native 扩展路径。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 双层注册表 + 措辞演进 | 是 | 可审计增量扩展 | 需 T1 代码 | 满足 P12/H4 |
| emit 内联第二份清单 | 否 | 短期快 | 双份维护 | 违反 P12 |
| Java/Python 走 WASM | 否 | 免 Native | 违反 P8 | 拒绝 |
| 手写长期 SDK | 否 | 绕过 Generator | 违反 H4/P7 | 拒绝 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- 维护者可在 SSOT 增量登记新路径；H4 审计面与 `modules.json` 一致。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- R1：文档先行时读者误以为 JSON 已落地。
- R2：tier-2 默认被误升 tier-1 而无 RFC。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- R1：执行卡 T1 pending；架构 SPEC 标注代码待落地。
- R2：升 tier-1 须新 RFC 并同步 `META-Acceptance` §15。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc0001-h4-wording: 每条已启用 SDK target 须 Generator 直出完整产物; bind=feature/rfc0001-doc-sync
- policy/rfc0001-registry-ssot: target 清单仅允许 sdk-targets + modules; bind=feature/rfc0001-doc-sync
- policy/rfc0001-tier2-default: Java/Python 默认 tier-2，升 tier-1 须 RFC; bind=feature/rfc0001-doc-sync

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

**accepted**（`status: approved`）。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

文档同步已完成；T1 注册表 JSON 与 Generator 去内联待办。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

H4/P7 与架构/开发文档已同步；代码制品按执行卡 T1–T4 推进。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-06-27 | 对齐 DecisionV1 新契约（doc.decision、overview/currentStatus 子节）。
- 1.0 | 2026-06-27 | 首版 approved。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc0001-doc-sync: done: H4/P7/注册表文档同步; type=doc; files=docs/rfc/0001-sdk-target-registry-h4-p7.md; tests=docs/rfc/0001-sdk-target-registry-h4-p7.md
- feature/rfc0001-code-t1: pending: 注册表 JSON 与 Generator 去内联; type=code; files=ofsl/registry/sdk-targets.json; tests=scripts/quality/check-sdk-target-registry.mjs

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0001-approved: pass: DecisionV1 结构合规，approved; covers=policy/rfc0001-h4-wording,policy/rfc0001-registry-ssot; reviewed=Claude; datetime=2026-06-27T02:00:00+08:00
