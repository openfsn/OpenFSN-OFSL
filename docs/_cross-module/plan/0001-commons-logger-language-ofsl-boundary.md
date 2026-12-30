---
id: ofsl-cross-module-plan-0001-commons-logger-language-boundary
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: superseded
module: _cross-module
version: "1.2"
datetime: "2026-07-06T17:40:00+08:00"
---

# title [Commons logger / language 与 OFSL 边界裁定]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**地位**：**已被 RFC-0004 取代**（历史裁定记录）。现行路径：`logger` / `language` 为独立白名单模块；见 [`RFC-0004-logger-language-whitelist.md`](../../rfc/RFC-0004-logger-language-whitelist.md) 与 [`0002-commons-ofsl-facade-bridge.md`](0002-commons-ofsl-facade-bridge.md)。
**适用范围**：用户「storage / logger / language 按 crypto 流程开发」需求中的 **logger / language 分支**；`storage` 见 [`docs/storage/plan/0001-storage-overview.md`](../../storage/plan/0001-storage-overview.md)。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级开发入口 |
| `overview` | 背景、裁定结论、读者 |
| `scope` | 涉及仓库与边界 |
| `decisionSummary` | 为何不独立 OFSL 模块 |
| `capabilityAnalysis` | logger / language 能力对照 |
| `commonsAlternative` | Commons 纯 TS 交付与验收 AC |
| `storageContrast` | 与 `storage` v2 及 Commons secure-storage 的差异 |
| `rfcTriggers` | 何时 MUST 发起 RFC |
| `acceptancePath` | 总验收如何与 APP / Commons 对齐 |
| `implementationPlan` | Commons 侧可执行步骤 |
| `timeline` | 里程碑 |
| `risks` | 风险与缓解 |
| `structuredRules` | 可审计规则 |
| `featureList` | 可追踪条目 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/architecture/OFSL-Architecture.md](../../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

避免将 **非白名单**、**无跨语言 ABI 刚需** 的 TS 工具包误套 `crypto` 全链路（DSL → Core → WASM → matrix），明确 `logger` / `language` 留在 OpenFSN-Commons，并给出可审计的 Commons 层验收 AC。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

已确认事实：

| 事实 | 含义 |
|---|---|
| `logger` / `language` 不在 OFSL 主线白名单 | `OFSL-Architecture.md` / `SPEC-Modules.md` 仅列 `crypto` / `storage` / `network` / `platform` / `filesystem` |
| Commons 包为纯 TypeScript | 无 C++ Core / C API / multi-wasm 交付需求 |
| OpenFSN-APP 使用 `language`，未使用 `logger` | APP smoke 须覆盖 language；logger 非阻塞项 |
| Commons `secure-storage` 经 `@openfsn/security` + OFSL **crypto** KDF | ≠ OFSL **storage** v2 语义；由 storage 专卡处理 |

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 架构维护者、Commons 包维护者、OpenFSN-APP 负责人、审计者与 AI 协作代理。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本卡 **不** 编写 Commons 实现、**不** 新增 OFSL 模块、**不** 替代 `SPEC-Modules.md`。本卡 **不** 裁定 `storage` Phase2+ 细节（见 storage 专卡）。本卡 **结论：当前无需** 在 `docs/rfc/` 为 logger / language 创建 RFC 草案；若未来触发条件成立再补 RFC。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 范围 | 路径 | 动作 | 边界 |
|---|---|---|---|
| 本裁定卡 | `docs/_cross-module/plan/0001-commons-logger-language-ofsl-boundary.md` | 新增 | 只记录边界与 AC |
| OFSL storage 专卡 | `docs/storage/plan/0001-storage-overview.md` | 引用 | storage 走 OFSL 全链路 |
| Commons logger | `<OpenFSN-Commons>/packages/*logger*`（包名以 catalog 为准） | 后续维护 | 须在 Commons 仓库另建计划 |
| Commons language | `<OpenFSN-Commons>/packages/*language*` | 后续维护 | APP 已消费 |
| OpenFSN-APP | `<OpenFSN-APP>/` | smoke 验收 | 只记录 AC，不跨仓改代码 |

## decisionSummary [裁定结论]

| 包 | 是否独立 OFSL 模块 | 推荐落点 | 是否需 RFC（当前） |
|---|---|---|---|
| `language` | **否** | Commons 纯 TS；APP 继续直接依赖 | **否** |
| `logger` | **否** | Commons 纯 TS；按需被业务包引用 | **否** |
| `storage`（对照） | **是**（v2 白名单） | OFSL 全链路 + Commons 桥接 | Phase2 依赖 `crypto` 时 **是**（模块依赖边） |

**论证**：OFSL 价值在于跨宿主 **同一 C++ Core + C ABI + multi-wasm** 的可观测一致（P4 / P5 / H5）。logger / language 为宿主 TS 生态内的格式化 / i18n 工具，无 tier-1 跨语言二进制一致性强需求；强行 DSL 化只会复制 `crypto` 成本而无 P5 收益。

## capabilityAnalysis [能力分析]

### languageModule [language]

| 维度 | 评估 | 结论 |
|---|---|---|
| 跨语言一致 | APP/Web/Node 均以 TS 消费文案与 locale API | Commons 足够 |
| 敏感 / 权限 | 一般只读文案；不写密钥 | 通常无需 `attributes.requires` |
| 资源模型 | 无长期 native 句柄 | 不需要 OFSL `resource` |
| 与 OFSL 关系 | 可调用 OFSL SDK 的 **上层** APP 代码使用 language | 值传递，无跨模块 resource |

### loggerModule [logger]

| 维度 | 评估 | 结论 |
|---|---|---|
| APP 使用 | 当前 **未** 被 OpenFSN-APP 使用 | 低优先级 |
| 跨语言一致 | 日志格式、sink、PII 策略属宿主 / 业务策略 | 不适合 C++ Core 统一 |
| 平台集成 | 浏览器 console、Node stream、未来 native log | 若需统一 **native** sink 且 P5 向量，才考虑 RFC 新模块或 `platform` 扩展 |
| 与 OFSL 关系 | OFSL Runtime 已有日志 C API 面（`SPEC-CAPI`）；与业务 logger 不同层 | 禁止混为同一模块 |

### rejectedAlternatives [拒绝的替代方案]

| 方案 | 拒绝理由 |
|---|---|
| 为 logger / language 各建 `.ofsl.ts` + Core | 白名单外 + 无 P5 刚需 → 违反 ROI 与 H1 模块粒度 |
| 并入 `platform` 模块 | `platform` 暴露 PAL 信息，不是 i18n / logging 语义；会污染 v2 边界 |
| 在 `storage` 模块夹带 i18n | 违反单一职责与 `SPEC-Modules` |

## commonsAlternative [Commons 层验收 AC]

logger / language **不跑** OFSL matrix；改用 Commons 包级 AC（镜像「业务层 adapter」思路，见 `docs/_tooling/plan/0006-cross-platform-business-layer-adapter-plan.md`）。

### languageAc [language AC]

| AC ID | MUST | 证据 |
|---|---|---|
| AC-LANG-01 | 包可在 Node / 浏览器 bundler 下 `import` 无 OFSL native 依赖 | 单元测试 + APP 构建 |
| AC-LANG-02 | 文案加载、locale 切换、fallback 行为有固定向量（TS JSON / snapshot） | Commons 包内 spec |
| AC-LANG-03 | OpenFSN-APP 启动与关键页面语言切换 smoke 通过 | APP smoke 记录 |
| AC-LANG-04 | 不引入对 OFSL 工作区源码的路径直连 | fresh install / CI 路径检查 |

### loggerAc [logger AC]

| AC ID | MUST | 证据 |
|---|---|---|
| AC-LOG-01 | 包 API 稳定：level、context、sink 注入可测 | Commons 单元测试 |
| AC-LOG-02 | 默认不泄露密钥 / token（占位符 redaction） | 安全 review checklist |
| AC-LOG-03 | 若未来 APP 接入，补 APP smoke；当前 **MAY** skip | 记录「未使用」状态 |
| AC-LOG-04 | 不得假称为 OFSL tier-1 模块 | 文档与 package.json `openfsn.kind` |

### commonsIntegrationAc [与 OFSL SDK 共存的集成 AC（总验收子集）]

| AC ID | MUST | 证据 |
|---|---|---|
| AC-COMMONS-01 | Commons 业务包（含 language）与 `@openfsn/ofsl-*` 可在同一 APP 依赖树解析 | APP / pnpm install |
| AC-COMMONS-02 | storage 桥接完成后，language 路径 **无需** 改动即可仍通过 AC-LANG-03 | 回归 smoke |

## storageContrast [与 storage / secure-storage 对照]

| 路径 | 层级 | 语义 |
|---|---|---|
| Commons secure-storage + OFSL crypto KDF | Commons 适配 + crypto 原语 | 密钥派生在 TS/adapter；**不是** storage IDL |
| OFSL `storage` v2 | C++ Core 加密 KV 五原语 | `init` / `secureSet` / … + `storage.*` 权限 |
| OpenFSN-APP language | Commons TS | 与 OFSL storage 无契约耦合 |

**MUST NOT** 假设「Commons 已用 crypto」等于「storage v2 已完成」；后者以 storage 专卡 Phase2–4 为准。

## rfcTriggers [RFC 触发条件]

当前 **不触发** logger / language 独立 OFSL 模块 RFC。下列任一成立时 **MUST** 起草 RFC（`META-Governance-Release.md` / `OFSL-Architecture.md` `rfcTriggers`）：

| 触发条件 | 示例 | 影响 |
|---|---|---|
| 主线白名单外模块新增 | 新建 `ofsl/dsl/modules/logger/` | MUST RFC |
| 要求 P5 跨语言一致 | C++ / WASM / Java 日志格式 byte-identical | 论证是否 OFSL 模块或 `platform` 扩展 |
| native sink 需 C ABI | 统一写系统 log / crash reporter | 可能 `platform` 或新模块 RFC |
| 模块依赖图新增边 | language 依赖 OFSL storage resource | MUST RFC（跨模块 resource 禁止） |
| Runtime / PAL 公共面新增 | 新 `ofsn_log_*` 稳定 ABI | SPEC-Runtime-PAL RFC |

**当前结论**：以上均未满足 → **不在 `docs/rfc/` 创建 logger / language 草案**。

## acceptancePath [总验收路径]

用户总验收：**Commons packages 调 OFSL SDK + OpenFSN-APP 运行**。分解如下：

```mermaid
flowchart LR
  subgraph OFSL["OFSL 仓库"]
    ST[storage Phase2-4]
    CR[crypto 已有]
  end
  subgraph Commons["OpenFSN-Commons"]
    LANG[language TS AC]
    LOG[logger TS AC]
    SS[secure-storage 桥接]
  end
  subgraph APP["OpenFSN-APP"]
    SM[smoke 运行]
  end
  CR --> SS
  ST --> SS
  SS --> SM
  LANG --> SM
  LOG -.->|可选| SM
```

| 轨道 | 负责方 | 完成判据 |
|---|---|---|
| OFSL storage | OFSL 仓库 | storage 专卡 Phase3 matrix + Phase4 桥接 |
| Commons language | Commons 仓库 | AC-LANG-01–04 |
| Commons logger | Commons 仓库 | AC-LOG-01–02（03 可选） |
| APP 集成 | APP 仓库 | AC-LANG-03 + storage 桥接 smoke |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### ofslFocus [OFSL 侧重（本仓）]

- [x] 裁定 logger / language 不进入 OFSL 模块（本文档）。
- [ ] 推进 `storage` Phase2–4（见 storage 专卡）；**不** 并行创建 logger / language DSL。

### commonsFocus [Commons 侧重（跨仓，文档先行）]

- [ ] 在 OpenFSN-Commons 为 `language` 维护或创建受管计划，写入 AC-LANG-*。
- [ ] 盘点 `@openfsn/logger`（或等价包）现状；若 APP 仍不用，维持 AC-LOG-03 skip 记录。
- [ ] storage 桥接时 **不** 修改 language 公共 API；仅验证 AC-COMMONS-02 回归。

### appFocus [APP 侧重]

- [ ] 记录 baseline smoke（language 路径）。
- [ ] storage 桥接后追加 smoke 用例（读写最小 key）。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 交付物 |
|---|---|---|
| T0 裁定 | logger / language 边界冻结 | 本文档 |
| T1 storage OFSL | Phase2–3 Core / matrix | storage 专卡 |
| T2 Commons 桥接 | secure-storage → OFSL SDK | Commons 执行卡 |
| T3 APP smoke | 总验收记录 | AC-LANG-03 + storage smoke |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解 |
|---|---|
| 误把 logger 套 crypto 全链路 | 本文档 + storage 专卡分工 |
| language 被拉进 OFSL 白名单无 RFC | structuredRules 禁止 |
| secure-storage 与 storage v2 混淆 | storageContrast 与 parity 表 |
| APP 未来强依赖 native logger | 触发 rfcTriggers 复评 |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/no-ofsl-module-without-whitelist: `logger` / `language` MUST NOT 创建 `ofsl/dsl/modules/<name>/` 除非 RFC 批准新模块; bind=feature/boundary-decision
- policy/commons-ts-first: logger / language MUST 以 Commons 纯 TS 交付并走包级 AC; bind=feature/commons-language-ac,feature/commons-logger-ac
- policy/no-crypto-template-for-ts-utils: 不得对无 P5 刚需能力强行走 DSL→Core→matrix 模板; bind=feature/boundary-decision
- policy/storage-not-language: language MUST NOT 并入 `storage` 契约; bind=feature/boundary-decision
- policy/rfc-before-native-logger: 若需跨语言 native logger ABI，MUST 先 RFC; bind=feature/rfc-gate

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/boundary-decision: done: 裁定 logger / language 非 OFSL 模块; type=doc; files=docs/_cross-module/plan/0001-commons-logger-language-ofsl-boundary.md; tests=docs/_cross-module/plan/0001-commons-logger-language-ofsl-boundary.md
- feature/commons-language-ac: pending: Commons language 包 AC 落盘与测试; type=doc; files=<OpenFSN-Commons>; tests=AC-LANG-01,AC-LANG-02,AC-LANG-03
- feature/commons-logger-ac: pending: Commons logger 包 AC（APP 未用可降级）; type=doc; files=<OpenFSN-Commons>; tests=AC-LOG-01,AC-LOG-02
- feature/rfc-gate: done: 当前无需 logger/language RFC 草案; type=doc; files=docs/_cross-module/plan/0001-commons-logger-language-ofsl-boundary.md; tests=docs/_cross-module/plan/0001-commons-logger-language-ofsl-boundary.md
- feature/app-integration-smoke: pending: APP + Commons + OFSL SDK 总 smoke; type=doc; files=docs/storage/plan/0001-storage-overview.md; tests=AC-COMMONS-01,AC-LANG-03

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/boundary-doc-created: pass: 边界裁定文档已创建，结论为不独立 OFSL 模块、当前无需 RFC; covers=policy/no-ofsl-module-without-whitelist,policy/rfc-before-native-logger; reviewed=ofsl-plan; datetime=2026-07-06T12:30:00+08:00
- test/commons-language-ac: pending: Commons language AC 执行; covers=policy/commons-ts-first; reviewed=—; datetime=2026-07-06T12:30:00+08:00
- test/app-total-smoke: pending: APP + OFSL SDK 总验收; covers=policy/no-crypto-template-for-ts-utils; reviewed=—; datetime=2026-07-06T12:30:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

T0 裁定完成；Commons / APP AC 待执行。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

冻结 logger / language 边界，使开发资源集中投入 `storage` v2 Phase2–4；Commons 侧按 AC 表推进，不创建 OFSL 模块。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成：边界分析与 RFC 必要性结论（否）。待处理：Commons language/logger 受管计划、APP smoke 记录、storage 桥接（storage 专卡 Phase4）。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.2 | 2026-07-06 | 对齐 PlanV1：### 子节 id 格式、guidance 块；标记 superseded 语义不变。
- 1.1 | 2026-07-06 | 被 RFC-0004 取代，status 改为 superseded。
- 1.0 | 2026-07-06 | 初版：logger / language 不独立 OFSL 模块裁定、Commons AC 替代路径、RFC 触发条件与 storage 对照。
