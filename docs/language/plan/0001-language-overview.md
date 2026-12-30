---
id: ofsl-language-plan-0001-overview
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: language
version: "1.6"
datetime: "2026-09-10T20:42:00+08:00"
---

# title [language 模块概览执行卡]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

`language` v2 白名单模块：跨宿主一致的 locale 词典查找与 `:name` 占位符替换原语；Commons `@openfsn/language` 保留 registerLocale、译器注入与缺键策略为 TS 门面。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 目的、背景、读者、边界 |
| `scope` | 做什么 / 不做什么 |
| `contractPlan` | Phase1 DSL 方法面 |
| `sdkTargets` | SDK 与 NPM 包 |
| `commonsBridge` | Commons 桥接 |
| `implementationPlan` | 分阶段步骤 |
| `timeline` | 里程碑 |
| `risks` | 风险与缓解 |
| `structuredRules` | 可审计规则 |
| `featureList` | 可追踪交付物 |
| `acceptanceRecords` | 验收 |
| `currentStatus` | 状态 |
| `versionHistory` | 版本 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/rfc/RFC-0004-logger-language-whitelist.md](../../rfc/RFC-0004-logger-language-whitelist.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

将 Commons `Language._lookupMessage` + `_applyParams` 的**确定性部分**下沉到 C++ Core，保证 Native / WASM 同一向量下 `trans` 结果一致；机翻、缺键 heuristics 留 Commons。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

APP 生产路径已用 `@openfsn/language`（`appLocale.js`、`API.js` 等）。当前纯 TS，无 OFSL SDK。RFC-0004 采纳独立 `language` 模块。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL `language` 维护者、Commons 包维护者、OpenFSN-APP 联调负责人、审计者与 AI 协作代理。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

| 项 | 结论 |
|---|---|
| 阶段 | v2 |
| 白名单 | in-whitelist（RFC-0004） |
| Core | 词典 CRUD、`trans` 查找 + 占位符 |
| Commons | `setStringTranslator`、缺键像键名判断、async 缓存 |

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### inScope [做什么]

| 能力 | Phase1 DSL | 验收 |
|---|---|---|
| 注册 locale 词条 | `registerMessages` | matrix：注册后 lookup 命中 |
| 同步翻译 | `trans` | matrix：`:name` 替换与 fallback locale |
| locale 状态 | `setLocaleState` | current + fallback |

### nonGoals [不做什么]

| 非目标 | 替代 |
|---|---|
| 机翻 API | Commons `setStringTranslator` |
| HTTP Accept-Language | APP `appLocale.js` |
| 像键名 heuristics | Commons `_looksLikeI18nKey` |

## contractPlan [契约计划]

Phase1 方法面（P13：params 走 UTF-8 JSON 字段）：

| 方法 | 说明 | 权限 |
|---|---|---|
| `registerMessages` | payload = locale + flat JSON map | `language.register` |
| `setLocaleState` | current + fallback locale 字符串 | `language.configure` |
| `trans` | key + params JSON + optional locale → UTF-8 结果 | `language.trans` |

错误码：`KEY_NOT_FOUND`（1）。

## sdkTargets [SDK 目标]

目标 registry / 交付口径：active SDK target 为 `ts` + `cpp_sdk`；C ABI、Native、WASM 为 always-emit 交付面，JS 由 TypeScript 派生；Node/PHP/Java/Python 为 frozen 兼容资产，不进入默认生成、构建、测试、matrix、pack、materialize 或 release。

当前 live checkout 已有 `language` 契约、Core 与 C API，但尚未进入当前 materialized final delivery（`dist/sdk`、`build/native`、`dist/_artifacts`）；本计划不把计划中的 NPM 包写成已交付制品。

## commonsBridge [Commons 桥接]

| Commons API | OFSL 调用 |
|---|---|
| `registerLocale` | 批量 `registerMessages` |
| `setLocale` / `setFallback` | `setLocaleState` |
| `trans` | `trans`（缺键时 Commons 分支） |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [ ] Phase1：DSL / registry / stub Core（内存 map）/ matrix
- [ ] Phase2：fallback 链、大词典性能
- [ ] Phase3：Commons 桥接 + 与现有 `Language.spec.ts` 对齐
- [ ] Phase4：APP locale smoke

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| Phase1 | 契约 + stub Core + matrix | TBD | DSL / IR / IDL / smoke |
| Phase2 | fallback + 性能向量 | TBD | 扩展向量 |
| Phase3 | Commons 桥接 | TBD | Language.spec 对齐 |
| Phase4 | APP locale smoke | TBD | AC 记录 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解 |
|---|---|
| 机翻 / 缺键策略误入 Core | RFC-0004 policy + Commons 门面保留 |
| APP 生产依赖 language API 稳定 | Phase3 桥接不改公共 API 面 |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/no-translator-in-core: 机翻 MUST NOT 进入 C++ Core; bind=feature/phase1-contract
- policy/single-dsl-source: `language` 只能有一个 `.ofsl.ts`; bind=feature/phase1-contract

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/phase1-contract: partial: 已有 Phase1 契约、registry、Core 与 C API；尚未进入当前 materialized final delivery，SDK / Native / WASM / NPM / matrix 仍待闭环; type=code; files=ofsl/dsl/modules/language/language.ofsl.ts; tests=tests/modules/language/vectors/smoke.json
- feature/commons-bridge: pending: Commons Language → OFSL SDK; type=doc; files=docs/language/plan/0001-language-overview.md; tests=docs/_cross-module/plan/0002-commons-ofsl-facade-bridge.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/phase1-matrix: pending: 当前仅核实契约、Core 与 C API 已存在；language 尚未进入 materialized final delivery，Phase1 matrix 仍待完成; covers=policy/no-translator-in-core,policy/single-dsl-source; reviewed=—; datetime=2026-08-23T00:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

G0-D 已以 RFC-0024 accepted 和两份冻结规范闭合；G0-T 的通用 `json_value` 与 deferred callback 已完成 Compiler、Generator、C++ Native 与 TS runtime focused 验证，但真实 WASM required lane 因本机缺少 Emscripten 保持 blocked。不得据此宣称 language 产品、双轨交付、消费验收或 release 完成。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

统一翻译开发继续以 [Plan0002](./0002-language-v2-unified-translation-plan.md) 为 SSOT。当前先解除 G0-T 的真实 Emscripten 环境阻塞并完成 Native/WASM 同向量证明；G0-T 完整关闭后才进入 v2.0.0 产品实现与候选/消费者验收，v2.0.0 验收闭合后再推进 v2.1.0 存储能力。本文保留 Phase1 历史事实，原 bridge 待办不作为当前 Commons 源码结论。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成：G0-D 契约治理；通用 `json_value`、canonical JSON 与 deferred callback 的 Compiler/Generator/Native/TS runtime 实现；memory64 空指针、dispatcher 全程超时清理与 unknown JSON safe-integer parity 三项 P1 已修复，独立复核 P0/P1 为 0；focused deferred 40/40、JSON 10/10、runtime 35/35、`ci:tooling` 19 阶段与 `ci:fast` 16 阶段通过。当前阻塞：最新 full `npm run ci` 在 `test:crypto-wasm` 因缺少 `build/emsdk/upstream/emscripten/cmake/Modules/Platform/Emscripten.cmake` 退出 1，真实 WASM 未验证。因此 G0-T 仍为 blocked，language v2.0.0/v2.1.0 产品实现、候选、隔离消费与正式发布均未开始。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.6 | 2026-09-10 | 登记终审三项 P1 修复、deferred 40/40 与独立复核 P0/P1 清零；最新 full CI 仍在真实 WASM 工具链缺失处退出 1，G0-T 保持 blocked。
- 1.5 | 2026-09-10 | 同步 G0-D accepted 与 G0-T 实际执行证据；记录通用 JSON/deferred focused 及快速门禁通过，同时以真实 Emscripten 缺失保持 required WASM、产品实现和后续版本 blocked/pending。
- 1.4 | 2026-09-10 | 同步Plan0002分段准入G0-D→G0-T及v2.0.0→v2.1.0；明确G0-D未批准前仅允许只读和文档，runtime未运行，导航不构成审计或实现结论。
- 1.3 | 2026-09-09 | 新增draft Plan0002导航，保留Phase1历史及RFC未放行边界。
- 1.2 | 2026-08-23 | 移除 Node active 表述；同步 RFC-0019 active/frozen target 口径，并如实记录 language 当前有契约/Core/C API 但未进入 materialized final delivery。
- 1.1 | 2026-07-06 | 对齐 PlanV1：补齐 timeline/risks/featureList、guidance 块与 currentStatus 子节。
- 1.0 | 2026-07-06 | 初版：RFC-0004 采纳后的 language 模块概览。
