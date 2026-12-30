---
id: ofsl-cross-module-plan-0002-commons-ofsl-facade-bridge
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: _cross-module
version: "1.1"
datetime: "2026-07-06T17:40:00+08:00"
---

# title [Commons TS 门面 + OFSL SDK 桥接总卡]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

定义 OpenFSN-Commons 包如何保留 TS 表层 API，底层 MUST 调用 OFSL 生成的 `@openfsn/ofsl-*` SDK；总验收为 Commons 测试 + OpenFSN-APP 构建通过。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 目的、背景、读者与边界 |
| `scope` | 涉及包与仓库 |
| `packageMap` | 包 ↔ OFSL 模块 ↔ SDK |
| `bridgePattern` | 桥接模式（对标 security） |
| `acceptancePath` | 验收命令链 |
| `implementationPlan` | 分阶段步骤 |
| `timeline` | 里程碑 |
| `risks` | 风险与缓解 |
| `structuredRules` | 硬约束 |
| `featureList` | 可追踪交付物 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前进度 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/rfc/RFC-0004-logger-language-whitelist.md](../../rfc/RFC-0004-logger-language-whitelist.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

统一 `storage` / `logger` / `language`（及已完成的 `crypto` 经 `@openfsn/security`）的**消费架构**：Commons 不实现 Core 语义，只编排与 PHP 对齐的公开 API。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

RFC-0004 采纳 `logger` / `language` 白名单扩展；`storage` Phase1 已落地。Commons 各包须与 `@openfsn/security` 已有 OFSL 桥接模式对齐。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、OpenFSN-Commons 包维护者、OpenFSN-APP 联调负责人、审计者与 AI 协作代理。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本卡定义桥接模式与验收路径；Commons 仓库内具体实现须在 OpenFSN-Commons 另建受管计划执行。不编写 Core 算法、不替代各模块 plan 执行卡。

### layering [分层]

```text
APP → @openfsn/{secure-storage|language|logger|security}
        → ofsl*Bridge / ofslSdkCall
        → @openfsn/ofsl-{module}[-node]
        → C++ Core
```

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 范围 | 路径 | 动作 | 边界 |
|---|---|---|---|
| 本总卡 | `docs/_cross-module/plan/0002-commons-ofsl-facade-bridge.md` | 维护 | 只记录模式与 AC |
| OFSL 模块 | `storage` / `logger` / `language` plan | 引用 | Phase1–4 各模块专卡 |
| Commons | `<OpenFSN-Commons>/packages/*` | 跨仓实施 | 须另建受管计划 |
| APP | `<OpenFSN-APP>/` | smoke | 只记录 AC |

## packageMap [包映射]

| Commons 包 | OFSL 模块 | OFSL SDK | TS 门面职责 |
|---|---|---|---|
| `@openfsn/security` | `crypto` | `@openfsn/ofsl-crypto*` | 已有；P0 原语默认 OFSL |
| `@openfsn/secure-storage` | `storage` | `@openfsn/ofsl-storage*` | SecureStorage 编排 + 默认 OFSL KV |
| `@openfsn/language` | `language` | `@openfsn/ofsl-language*` | registerLocale 注入 + trans 调 Core |
| `@openfsn/logger` | `logger` | `@openfsn/ofsl-logger*` | Handler 链 + logWrite 调 Core |

## bridgePattern [桥接模式]

对标 `packages/security/src/Crypto/ofslSharedBridge.ts`：

| 要素 | 要求 |
|---|---|
| 动态 import | 禁止静态 import N-API；浏览器走 WASM |
| `{ useOfsl: false }` | 仅互操作 spec 显式回退 |
| payload | `uint32_be` 长度前缀 + 字段（P13 复合 JSON 另路） |
| 错误 | 归一为 Commons 异常 / OFSLError |

## acceptancePath [验收路径]

```bash
# OFSL
npm run ci:fast && npm run test:matrix -- storage
npm run test:matrix -- logger   # Phase1 后
npm run test:matrix -- language  # Phase1 后

# Commons
pnpm --filter @openfsn/secure-storage test
pnpm --filter @openfsn/language test
pnpm --filter @openfsn/logger test

# APP
pnpm --filter @openfsn/web build
```

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [ ] Phase A：OFSL `logger` / `language` Phase1 契约 + registry + stub Core + matrix
- [ ] Phase B：`storage` 默认 `useOfslStorage` + prebuild
- [ ] Phase C：Commons 三包桥接 + interop spec
- [ ] Phase D：APP smoke（locale + secure storage bootstrap）

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| Phase A | logger / language Phase1 | TBD | matrix smoke |
| Phase B | storage OFSL 默认路径 | TBD | Commons prebuild |
| Phase C | 三包桥接 | TBD | interop spec |
| Phase D | APP smoke | TBD | AC 记录 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解 |
|---|---|
| Commons 与 OFSL 语义漂移 | 各模块 plan + parity 向量 |
| 静态 import N-API 破坏浏览器 | bridgePattern 动态 import |
| 隐式回退纯 TS | `{ useOfsl: false }` 仅 spec |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/commons-must-ofsl-core: Commons 包内 P0 原语 MUST 经 OFSL SDK，禁止长期纯 TS 算法替代; bind=feature/commons-bridge
- policy/explicit-fallback-only: 互操作回退 MUST `{ useOfsl: false }` 显式传入; bind=feature/commons-bridge

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/commons-bridge: pending: storage/logger/language Commons 桥接; type=doc; files=docs/_cross-module/plan/0002-commons-ofsl-facade-bridge.md; tests=docs/_cross-module/plan/0002-commons-ofsl-facade-bridge.md
- feature/app-smoke: pending: APP + Commons + OFSL 总 smoke; type=doc; files=docs/_cross-module/plan/0002-commons-ofsl-facade-bridge.md; tests=acceptancePath

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/facade-bridge-doc: pass: 总卡 PlanV1 合规，桥接模式与 packageMap 已落盘; covers=policy/commons-must-ofsl-core,policy/explicit-fallback-only; reviewed=ofsl-docs; datetime=2026-07-06T17:40:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

RFC-0004 已采纳；`storage` Phase1/2 进行中；`logger` / `language` 文档已落盘，编码待执行。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

推进 Phase A（logger / language Phase1）与 Phase B（storage 默认 OFSL 路径），并保持 Commons 桥接模式一致。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成：总卡、RFC-0004、各模块 plan。待处理：Phase A–D 编码与 Commons / APP 验收记录。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1 | 2026-07-06 | 对齐 PlanV1：补齐 scope/timeline/risks/featureList、overview/currentStatus 子节与 guidance 块。
- 1.0 | 2026-07-06 | 初版：TS 门面 + OFSL SDK 总卡，覆盖 storage/logger/language。
