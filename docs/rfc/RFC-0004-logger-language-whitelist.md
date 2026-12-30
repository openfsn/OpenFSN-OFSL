---
id: ofsl-rfc-rfc-0004-logger-language-whitelist
type: doc.decision
protocol: aiep@1.0
template: DecisionV1
status: accepted
module: docs
version: "1.1"
datetime: "2026-07-06T17:40:00+08:00"
---
# title [RFC-0004 将 logger / language 纳入 OFSL 首阶段白名单]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

本 RFC 采纳将 `logger` 与 `language` 作为独立业务模块加入 OFSL 首阶段白名单（v2 主线），使 OpenFSN-Commons 的 `@openfsn/logger` / `@openfsn/language` 保留 TS 表层 API，底层语义由 OFSL SDK + C++ Core 提供，并与 `crypto` / `storage` 采用同一「TS 门面 + OFSL 原语」交付模式。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 节 | 内容摘要 |
|---|---|
| `parent` | 上级治理文档 |
| `overview` | 背景、触发因素、问题范围 |
| `decision` | 白名单扩展与模块边界结论 |
| `alternatives` | 候选方案比较 |
| `consequences` | 影响与缓解 |
| `structuredRules` | 可执行硬约束 |
| `currentStatus` | 采纳状态与落地入口 |
| `versionHistory` | 版本记录 |
| `featureList` | 可追踪条目 |
| `acceptanceRecords` | 验收记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[../architecture/META-Governance-Release.md](../architecture/META-Governance-Release.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

将 `logger` 与 `language` 纳入 OFSL v2 白名单，冻结 Commons TS 门面与 OFSL Core 原语分工，使两包可注册 SDK target、matrix 与 consumer package，并满足总验收「Commons 调 OFSL SDK + APP 可运行」。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OpenFSN-APP 经 OpenFSN-Commons 消费 `@openfsn/language`（生产路径已接入）与 `@openfsn/logger`（package 已声明）。当前两包为**纯 TS 实现**，无 OFSL SDK 底层，无法满足「Commons 表层 + OFSL Core 跨语言一致」的总验收目标。

`OFSL-Architecture.md` 原白名单为 `crypto` / `storage` / `network` / `platform` / `filesystem`（参考）。`logger` / `language` 曾被裁定留在 Commons 纯 TS；**owner 于 2026-07-06 裁定改走独立 OFSL 模块**，与 `storage` 同级纳入 v2 主线。

| 触发项 | 是否命中 | 说明 |
|---|---|---|
| `new_module` | **是** | 新增 `logger`、`language` 两个白名单业务模块 |
| `module_dependency` | 否 | Phase1 不新增模块间 C ABI 依赖边 |
| `cross_module_resource` | 否 | 两模块 Phase1 无长期 resource |
| `global_error_code` | 否 | Phase1 仅模块本地错误码 |
| `abi_breaking` | 否 | add-only 新增模块 |

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 架构维护者、Commons 包维护者、OpenFSN-APP 联调负责人、审计者与 AI 协作代理；需判断 logger / language 是否走 OFSL 全链路及 Phase1 原语边界时阅读。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

| 问题 | 说明 |
|---|---|
| 表层 / 底层分离 | Commons TS MUST 保留 PHP 对齐公开 API；算法与跨语言语义 MUST 在 C++ Core |
| 白名单缺口 | 无 `logger` / `language` 模块则无法注册 SDK target、matrix、consumer package |
| 与 platform 分工 | `platform` 仍负责 PAL 暴露；`logger` 消费 `ofsn_log` sink，`language` 提供 locale 查找原语，不合并进 `platform` 单模块 |

本 RFC **不** 编写 Commons 实现细节、**不** 替代各模块 plan 执行卡、**不** 裁定 `storage` Phase2+ 细节。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

**核心结论**：将 `logger`、`language` 加入 OFSL 首阶段业务模块白名单，阶段均为 **v2**，与 `storage` / `network` / `platform` 同级。

| 模块 | OFSL 原语（Phase1 最小） | Commons TS 门面保留 |
|---|---|---|
| `language` | 词典注册、`trans`（键查找 + `:name` 占位符）、locale/fallback 状态 | `Language.registerLocale`、`Language.trans/transAsync`、译器注入策略 |
| `logger` | 级别 + 消息写入 `ofsn_log` sink（结构化 UTF-8 JSON 上下文） | `Logger`、Handler 链、Stream/File 路由 |

**MUST NOT**（P11）：

- 不在 Core 实现 Handler 链编排、FileHandler 浏览器策略、机翻 API 调用
- 不在 Core 实现业务词典加载策略（APP 注入仍在上层）

**SDK 命名**（与 0011 方案同源）：`@openfsn/ofsl-logger`、`@openfsn/ofsl-logger-node`、`@openfsn/ofsl-language`、`@openfsn/ofsl-language-node`。

**SSOT 同步**：本 RFC 采纳后 MUST 更新 `OFSL-Architecture.md` 业务模块表与 `SPEC-Modules.md` 边界表。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 独立 `logger` / `language` 白名单模块 | 是 | 与 Commons 包 1:1；独立 matrix / SDK / 演进 | 需 RFC、双模块维护成本 | owner 裁定；采纳 |
| 并入 `platform` 子能力 | 否 | 少两个模块 | Commons 包名与 OFSL 模块不对齐；边界模糊 | 拒绝 |
| 保持 Commons 纯 TS | 否 | 零 OFSL 成本 | 不满足 OFSL 替代 TS 底层验收 | 拒绝 |
| 各建白名单外模块不经 RFC | 否 | — | 违反治理 | 拒绝 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- 统一交付模式：与 `crypto` / `storage` 相同的 DSL → Core → SDK → Commons 桥接，受益对象为 Commons 与 APP 维护者。
- P5 可验收：matrix 向量可锁 locale 查找与 log 输出字节一致，可观察结果为 tier-1 跨语言 snapshot 一致。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- `language` 机翻 / 缺键策略复杂，若误入 Core 会膨胀边界并破坏 Commons 现有 heuristics。
- `logger` FileHandler 浏览器不可用，若 Core 承担路由会导致宿主策略分裂。
- 文档漂移：Architecture / SPEC-Modules / 模块 plan 若不同步会造成双份裁定。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- 机翻与 `setStringTranslator` 留 Commons；Core 只做表查找 + 占位符（见 module plan）。
- FileHandler 仍抛 `SystemException`；Core 只写 `ofsn_log` sink。
- 本 RFC + 模块概览卡 + SPEC-Modules 同步；`0001-commons-logger-language-ofsl-boundary.md` 标记 superseded。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/logger-language-whitelist: `logger` 与 `language` MUST 为独立白名单模块，各一个 `.ofsl.ts`; bind=feature/logger-boundary,feature/language-boundary
- policy/commons-facade-only: Commons `@openfsn/logger` / `@openfsn/language` MUST 为 TS 门面，P0 原语 MUST 经 OFSL SDK; bind=feature/logger-boundary,feature/language-boundary
- policy/no-handler-in-core: Logger Handler 链 MUST NOT 进入 C++ Core; bind=feature/logger-boundary
- policy/no-translator-in-core: Language 机翻 MUST NOT 进入 C++ Core; bind=feature/language-boundary

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

**accepted**（2026-07-06，owner 口头裁定记录在会话与根 log）。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

推进 `logger` / `language` Phase1 契约 + stub Core + matrix，并同步 Commons 桥接总卡与 SPEC-Modules 白名单表。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

RFC 与 Architecture / SPEC-Modules 白名单表已同步；模块 plan 已落盘；DSL / Core / matrix 编码进行中。落地入口：`docs/logger/plan/0001-logger-overview.md`、`docs/language/plan/0001-language-overview.md`、`docs/_cross-module/plan/0002-commons-ofsl-facade-bridge.md`。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1 | 2026-07-06 | 对齐 DecisionV1 强模板：doc.decision、parent、guidance 块、overview/consequences/currentStatus 子节。
- 1.0 | 2026-07-06 | 初版：采纳 logger / language 白名单扩展；定义 Phase1 原语边界与 SDK 命名。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/logger-boundary: pending: logger v2 模块边界与 Commons 门面分工; type=doc; files=docs/logger/plan/0001-logger-overview.md; tests=docs/architecture/SPEC-Modules.md
- feature/language-boundary: pending: language v2 模块边界与 Commons 门面分工; type=doc; files=docs/language/plan/0001-language-overview.md; tests=docs/architecture/SPEC-Modules.md
- feature/storage-logger-language-phase1: partial: storage/logger/language Phase1 契约、Core、C API 与 matrix; type=code; files=ofsl/dsl/modules/storage/storage.ofsl.ts,ofsl/dsl/modules/logger/logger.ofsl.ts,ofsl/dsl/modules/language/language.ofsl.ts,cpp/core/storage,cpp/core/logger,cpp/core/language,cpp/runtime/ofsn_runtime.cpp; tests=tests/framework/matrix-runner.mjs

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc-0004-whitelist-docs: pass: RFC 与 SPEC-Modules / Architecture 白名单表已同步; covers=policy/logger-language-whitelist,policy/commons-facade-only; reviewed=owner; datetime=2026-07-06T14:30:00+08:00
