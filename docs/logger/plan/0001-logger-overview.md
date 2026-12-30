---
id: ofsl-logger-plan-0001-overview
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: logger
version: "1.3"
datetime: "2026-12-08T14:35:00+08:00"
---

# title [logger 独立日志模块 Phase1 最小写入原语概览执行卡与历史基线边界说明]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

`logger` v2 白名单模块：跨宿主一致的日志**写入原语**（经 `ofsn_log` sink）；Commons `@openfsn/logger` 保留 Handler 链与级别过滤为 TS 门面。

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

提供可 matrix 验证的 `logWrite` 原语：输入 level + UTF-8 message（+ 可选 JSON context），输出经 `ofsn_log` 写入宿主注入 sink；不在 Core 实现 Handler 路由。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Commons `@openfsn/logger` 当前为纯 TS。RFC-0004 采纳独立 `logger` 模块。APP 尚未 import logger，但 package 已存在，需提前闭合 OFSL 底层以便未来 Host / APP 接入。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL `logger` 维护者、Commons 包维护者、审计者与 AI 协作代理。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

| 项 | 结论 |
|---|---|
| 阶段 | v2 |
| 白名单 | in-whitelist（RFC-0004） |
| Core | `logWrite` → `ofsn_log` |
| Commons | Handler、minLevel、StreamHandler、FileHandler 策略 |

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### inScope [做什么]

| 能力 | Phase1 DSL | 验收 |
|---|---|---|
| 结构化写日志 | `logWrite(payload)` | matrix smoke：固定 level+msg 字节 |

### nonGoals [不做什么]

| 非目标 | 替代 |
|---|---|
| Handler 链 | Commons `Logger._emit` |
| 文件轮转 / Host 主进程文件 | APP / Host |
| 日志采集上传 | 业务层 |

## contractPlan [契约计划]

Phase1 `logger.ofsl.ts` 最小面（示意层级，非最终实现）：

| 方法 | payload 编码 | 权限 |
|---|---|---|
| `logWrite` | `be32(level) \|\| be32(msgLen) \|\| msg \|\| optionalJsonContext` | `logger.write` |

模块错误码：`INVALID_LEVEL`（1）。

## sdkTargets [SDK 目标]

当前 registry / 交付口径：active SDK target 为 `ts` + `cpp_sdk`；C ABI、Native、WASM 为 always-emit 交付面，JS 由 TypeScript 派生；Node/PHP/Java/Python 为 frozen 兼容资产，不进入默认生成、构建、测试、matrix、pack、materialize 或 release。

NPM：由 active profile 的 pack/materialize 流程生成；Node 专用包仅作为 frozen 兼容资产保留。Plan0034 记录的是 Windows x64 candidate delivery，不等同 V1.0.0 正式 release。

## commonsBridge [Commons 桥接]

| 文件 | 职责 |
|---|---|
| `ofslLoggerBridge.ts` / `.browser.ts` | 动态 load SDK |
| `Logger.ts` | `_emit` → `logWrite`；Handler 仍接收格式化后消息 |

默认 MUST 走 OFSL；`{ useOfsl: false }` 仅 spec。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] Phase1：DSL / IR / IDL / registry / 单方法内存记录 stub Core / Windows x64 profile 构建与候选物化
- [ ] Phase2：PAL sink 注入向量、级别边界
- [ ] Phase3：Commons 桥接 + spec
- [ ] Phase4：APP / Host 可选接入

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| Phase1 | 契约 + stub Core + smoke | TBD | DSL / IR / IDL / matrix |
| Phase2 | sink 向量 + 级别边界 | TBD | 扩展向量 |
| Phase3 | Commons 桥接 | TBD | interop spec |
| Phase4 | APP / Host 可选 | TBD | smoke 记录 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解 |
|---|---|
| Handler 逻辑误入 Core | RFC-0004 + structuredRules 禁止 |
| APP 未使用导致优先级低 | 文档标明非阻塞；Phase1 仍闭合 matrix |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/no-handler-in-core: Handler 链 MUST NOT 进入 C++ Core; bind=feature/phase1-contract
- policy/single-dsl-source: `logger` 只能有一个 `.ofsl.ts`; bind=feature/phase1-contract

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/phase1-contract: partial: 已有 Phase1 DSL / registry / 单方法内存记录 stub Core，并已记录 Windows x64 profile 构建与候选物化；PAL sink 注入、完整 matrix 与生产级日志能力仍未完成; type=code; files=ofsl/dsl/modules/logger/logger.ofsl.ts; tests=tests/modules/logger/vectors/smoke.json
- feature/commons-bridge: pending: Commons Logger → OFSL SDK; type=doc; files=docs/logger/plan/0001-logger-overview.md; tests=docs/_cross-module/plan/0002-commons-ofsl-facade-bridge.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/phase1-matrix: pending: Plan0034 已记录 Windows x64 profile 构建与候选物化；完整 Phase1 matrix、PAL sink 注入和 Commons bridge 仍待验收; covers=policy/no-handler-in-core,policy/single-dsl-source; reviewed=—; datetime=2026-08-23T00:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

Phase1 基线已实现（单方法内存记录 stub，历史基线）；`v2.12.0` 零兼容诊断升级提案由 [RFC-0046](../../rfc/RFC-0046-runtime-debug-console-and-diagnostic-logger.md)（`proposed`）与 [Plan0002](./0002-logger-diagnostic-and-log-kit-plan.md)（`draft`）承接。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

在 `RFC-0046` 获维护者 `accepted` 前保持本文 Phase1 边界不变；获批后按 `Plan0002` 实施零兼容 `LoggerSession` 诊断升级与 `libuv` 逻辑槽位 PAL。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成：Phase1 契约 / registry / 单方法 stub Core 与 Windows x64 candidate delivery 记录，并修复 H1 标题合规性。待处理：`RFC-0046` 审批及按 `Plan0002` 承接生产级诊断日志与 `ofsl-log-kit`。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-12-08 | 修复 H1 标题长度使其通过 AIAudit Gate，并在当前状态登记 `v2.12.0` 演进交接入口至 `RFC-0046`（`proposed`）与 `docs/logger/plan/0002`（`draft`）。
- 1.2 | 2026-08-23 | 移除 Node active 表述；同步 RFC-0019 active/frozen target 口径，并如实记录 logger 当前仅有 Phase1 单方法内存记录 stub 与 Windows x64 candidate delivery。
- 1.1 | 2026-07-06 | 对齐 PlanV1：补齐 timeline/risks/featureList、guidance 块与 currentStatus 子节。
- 1.0 | 2026-07-06 | 初版：RFC-0004 采纳后的 logger 模块概览。
