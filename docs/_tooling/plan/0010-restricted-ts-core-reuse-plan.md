---
id: ofsl-restricted-ts-core-reuse-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: tooling
version: "1.3"
datetime: "2026-07-02T16:11:01+08:00"
---

# title [Restricted TS Core 后置抽取计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本文档记录 OFSL 工具链的后置抽取边界：先保证 OFSL `.ofsl.ts -> IR -> IDL -> Generator -> C API / Core / SDK -> Native / WASM / matrix` 全链路干净、稳定且不污染 SDK；再把确认为领域中立的 Restricted TS 能力抽成公共包，供 OFSUI、OFSC 等项目按各自语义消费。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级规范入口 |
| `overview` | 目的、背景、读者与边界 |
| `scope` | 本方案覆盖范围、非目标和禁止写入面 |
| `architecture` | OFSL / Restricted TS Core / OFSUI / OFSC 的边界 |
| `implementationPlan` | 后置抽取的实施步骤 |
| `timeline` | 里程碑与交付物 |
| `risks` | 主要风险与缓解 |
| `structuredRules` | 可审计硬约束 |
| `featureList` | 可追踪交付物 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前阶段与进度 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/architecture/SPEC-DSL.md](../../architecture/SPEC-DSL.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

避免为了“公用”把 OFSUI / OFSC 的项目特定能力塞进 OFSL。OFSL 继续只负责标准库契约、基础能力 SDK、Native / WASM 双轨和 matrix 门禁；只有 parser、AST allowlist、类型闭集、effect / capability checker、schema / artifact helper 等领域中立能力，在不改变 OFSL 主链路行为后，才允许抽成公共 Restricted TS Core。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSL 已有 `.ofsl.ts -> IR -> IDL -> Generator -> SDK` 主链路，并在 `SPEC-DSL.md` 中定义了 AST 禁止项、类型映射、权限标签和两层门禁。OFSUI 需要在自身项目内处理 `*.ui.ts -> UI IR -> platform UI source`，OFSC 需要在自身项目内处理 `*.ofsc.ts -> action/state contract`；三者只能共用语言公共层，不能把 UI、控制层或业务编排反向写回 OFSL。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 编译器维护者、codegen-kit 维护者、OFSUI codegen 实现者和 OFSC action/state 实现者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文只规划“OFSL 自身稳定后”的工具链抽取，不把 UI 控件、布局、业务编排、控制层 action/state 或产品流程写入 OFSL。OFSL 仍只承载通用基础能力与 SDK；OFSUI / OFSC 只消费共享 Core，并在各自仓库实现领域语义、IR、IDL / schema、模板、smoke 和验收。

### priorityOrder [优先级顺序]

| 优先级 | 规则 | 论证 |
|---|---|---|
| 1 | 先保证 OFSL 全链路干净稳定 | OFSL 是标准库与 SDK 交付源，主链路污染会直接破坏跨语言 SDK 和 Native / WASM 一致性 |
| 2 | 项目特定能力留在对应项目 | OFSUI / OFSC 的领域语义属于消费方，不属于 OFSL Core、Generator 或 SDK |
| 3 | 后置抽取公共包 | 只有跨项目重复且语义中立的 parser / AST / type / schema / artifact 能力，才适合形成公共包 |
| 4 | 公共包不得反向约束 OFSL | 公共包必须服务 OFSL 既有门禁，不得要求 OFSL 为外部项目调整 SDK、C API 或 Generator 语义 |

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 范围 | 处理 | 说明 |
|---|---|---|
| `docs/_tooling/plan/0010-restricted-ts-core-reuse-plan.md` | 当前更新 | 记录边界、实现状态与验收证据 |
| OFSL compiler / Generator / SDK | 后续只读盘点与回归证明 | 抽取前必须证明无回退，不允许为 OFSUI / OFSC 改语义 |
| Restricted TS Core 公共包 | 当前最小切片已落地 | 仅接收领域中立能力，包名和 API 必须中立 |
| OpenFSN-UI / OpenFSN-OFSC | 后续消费方工作 | 各自实现领域 DSL / IR / schema / templates / smoke |
| OFSL C API / Native / WASM / consumer manifest | 禁止纳入公共 Core | 属于 OFSL 稳定交付面，不得为公共化污染 |

## architecture [架构边界]

```text
OpenFSN Restricted TS Core
  -> parser / AST allowlist / type model / effect checker / schema emitter

OFSL compiler
  -> OFSL service/resource/capability semantics
  -> OFSL IR / IDL / Generator / SDK 保持权威，且不因 OFSUI / OFSC 调整

OFSUI compiler
  -> UI tree/layout/action/state 语义由 OpenFSN-UI 持有

OFSC compiler
  -> action handler/state patch 语义由 OpenFSN-OFSC 持有
```

| 能力 | 是否进入 Core | 说明 |
|---|---|---|
| TypeScript parser wrapper | 是 | 统一解析、诊断和 UTF-8 / BOM 规则 |
| AST allowlist / forbidden list | 是 | 默认拒绝，领域编译器按白名单扩展声明节点 |
| canonical type model | 是 | string / bool / number alias / bytes / array / map / optional / struct / enum |
| effect / capability checker | 是 | 禁止未声明 IO、能力调用和动态代码 |
| artifact / schema emitter helper | 是 | 可复用 schema、IDL、artifact plan 基础设施 |
| OFSL service/resource lifecycle | 否 | 仍归 OFSL 编译器 |
| OFSUI 控件 / Layout IR | 否 | 归 OFSUI 编译器 |
| OFSC action handler | 否 | 归 OFSC 编译器 |
| OFSL SDK target / C API / Native / WASM 语义 | 否 | 只能由 OFSL 架构与对应 SPEC 决定，公共 Core 不得改写 |

### packageBoundary [公共包边界]

| 包 / 层 | 可以承载 | 不得承载 |
|---|---|---|
| OFSL 主仓主链路 | `.ofsl.ts` 领域语义、IR / IDL、Generator、C API、C++ Core、SDK、Native / WASM、matrix | OFSUI UI 控件 / 布局、OFSC action/state、消费方业务编排 |
| Restricted TS Core 公共包 | parser wrapper、诊断、AST default-deny allowlist、基础类型模型、effect / capability 基础检查、schema / artifact helper | OFSL SDK target、`ofsn_*` 语义、UI IR、控制层 action/state、业务流程 |
| OFSUI 仓库 | `*.ui.ts`、UI IR、UI target、平台 UI 模板、UI smoke / visual acceptance | 修改 OFSL SDK 或把 UI 语义写入 `.ofsl.ts` |
| OFSC 仓库 | `*.ofsc.ts`、action/state contract、sidecar / control adapter、控制层 smoke | 修改 OFSL Core / SDK 承载业务流程 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### task-1-inventory [现状盘点]

- [x] 先跑 OFSL 当前最小门禁，确认 `.ofsl.ts -> IR -> IDL -> Generator -> SDK` 主链路无回退。
- [x] 盘点 OFSL compiler / codegen-kit 中可抽取的 parser、AST、type、schema、artifact helper。
- [x] 区分 OFSL 领域语义、现有 `@openfsn/codegen-kit` 基础设施和可复用语言公共层。
- [x] 标记不得抽取的 OFSL 专属语义：SDK target、C API、Native / WASM、consumer manifest、crypto / storage / network / platform 模块规则。

### task-2-core-contract [Core 契约]

- [x] 定义 Restricted TS Core package 边界和公开 API，包名 / API 必须领域中立。
- [x] 保留 OFSL `SPEC-DSL.md` 作为 `.ofsl.ts` 领域规范，不让 UI / OFSC 语义污染 OFSL。
- [x] 为 OFSUI / OFSC 预留显式领域扩展 hook；默认拒绝未知 AST / effect / capability。
- [x] 明确公共包不得要求 OFSL 修改 SDK、Generator 语义、C API 或 Native / WASM 路径。

### task-3-consumer-proof [消费证明]

- [ ] 让 OFSL compiler 继续通过既有门禁，并证明输出产物无非预期 diff。
- [ ] 在 OFSUI 仓库以 `*.ui.ts` fixture 调用 Core 解析和类型归一，UI IR / target / smoke 全部留在 OFSUI。
- [ ] 在 OFSC 仓库以 action/state fixture 调用 Core 校验 payload / patch 类型，控制层语义全部留在 OFSC。
- [ ] 验收必须包含“OFSL SDK 未新增 OFSUI / OFSC 语义”的 diff 证据。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| P0 | 边界收紧 | 已完成 | 本计划 v1.1 与 focused audit 记录 |
| P1 | OFSL 主链路保护盘点 | 已完成 | 主链路门禁与不污染边界证据 |
| P2 | 公共能力清单冻结 | 已完成 | 可抽取 / 不可抽取清单与包 API |
| P3 | Restricted TS Core 最小包 | 当前实现切片 | 领域中立 `@openfsn/codegen-kit` API、fixture、单测 |
| P4 | 消费方接入证明 | 后续跨仓切片 | OFSUI / OFSC 自仓 fixture 与 smoke，不污染 OFSL |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| 为了公共化改 OFSL SDK | 破坏 OFSL 交付面和跨语言一致性 | 抽取前强制跑 OFSL 主链路与 SDK diff；任何外部项目语义进入 SDK 即阻断 |
| 把 OFSUI / OFSC 领域语义放入公共 Core | 公共包退化为业务框架，反向污染 OFSL | 公共 Core 只接收 parser / AST / type / schema / artifact 等领域中立能力 |
| 公共包约束 OFSL 主链路 | 本末倒置，导致 OFSL 为消费方让步 | `policy/ofsl-chain-first` 设为前置，公共包必须服从 OFSL 既有门禁 |
| 局部实现被误读为跨仓完成 | 后续验收虚高 | 仅将当前最小 API 切片标 `done`，OFSUI / OFSC 消费证明继续保留为后续项 |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/no-ui-in-ofsl: Restricted TS Core 抽取不得把 UI 控件、布局或页面编排写入 OFSL 领域语义; bind=feature/core-contract
- policy/no-business-in-ofsl: OFSC 业务 action/state 语义不得进入 OFSL Core / SDK; bind=feature/core-contract
- policy/shared-language-layer: Parser、AST allowlist、类型闭集、effect/capability checker 和 schema emitter 应作为共享语言层复用; bind=feature/restricted-ts-core
- policy/domain-compiler-owned: OFSL/OFSUI/OFSC 各自拥有领域 lowering，不得互相读取私有实现; bind=feature/domain-compiler-boundary
- policy/ofsl-chain-first: 抽取公共包前必须先证明 OFSL 主链路、SDK target、Native / WASM 和 matrix 无回退; bind=feature/ofsl-chain-protection,feature/restricted-ts-core
- policy/no-sdk-pollution: OFSL SDK、C API、Generator target 和 consumer manifest 不得承载 OFSUI / OFSC 项目特定语义; bind=feature/ofsl-chain-protection,feature/core-contract
- policy/common-package-after-boundary: 只有在能力被证明领域中立且不会改变 OFSL 主链路后，才允许进入公共包; bind=feature/restricted-ts-core,feature/domain-compiler-boundary

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/restricted-ts-core: done: 已在 `@openfsn/codegen-kit` 中落地领域中立 Restricted TS Core 最小切片，覆盖 parser wrapper、tag 解析、AST default-deny allowlist、类型闭集归一和 schema artifact helper; type=code; files=packages/codegen-kit/src/restricted-ts/index.js,packages/codegen-kit/src/index.js,packages/codegen-kit/package.json,packages/codegen-kit/test/restrictedTsCore.test.mjs,packages/codegen-kit/test/codegenKit.test.mjs,docs/_tooling/plan/0010-restricted-ts-core-reuse-plan.md,docs/root/log/0000-index-log.md,docs/root/progress/0000-index-progress.md,docs/root/tasklist/0000-index-tasklist.md,docs/root/lessons/0000-index-lessons.md; tests=packages/codegen-kit/test/restrictedTsCore.test.mjs,packages/codegen-kit/test/codegenKit.test.mjs
- feature/core-contract: done: 已定义 Core 公开 API、扩展 hook 和 OFSL 领域语义隔离; type=code; files=packages/codegen-kit/src/restricted-ts/index.js,docs/_tooling/plan/0010-restricted-ts-core-reuse-plan.md; tests=packages/codegen-kit/test/restrictedTsCore.test.mjs
- feature/domain-compiler-boundary: done: 已固化 OFSL/OFSUI/OFSC 各自 compiler ownership，当前实现不读取消费方私有实现; type=doc; files=docs/_tooling/plan/0010-restricted-ts-core-reuse-plan.md; tests=docs/_tooling/plan/0010-restricted-ts-core-reuse-plan.md
- feature/ofsl-chain-protection: done: 已把 OFSL 全链路干净稳定和 SDK 不污染设为公共包抽取前置条件，并以 `ci:fast` 证明当前主链路无回退; type=doc; files=docs/_tooling/plan/0010-restricted-ts-core-reuse-plan.md; tests=scripts/ci/ofsl-ci.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/restricted-ts-core-audit: pass: 补齐根级共享状态索引后 `npm run audit` exit 0，AIAudit 必备路径、计划状态与验收记录闭合; covers=policy/common-package-after-boundary,policy/ofsl-chain-first; reviewed=Codex; datetime=2026-07-02T16:11:01+08:00
- test/restricted-ts-core-minimal-slice: pass: RED 先以缺失 `createRestrictedTsSchemaArtifact` 导出失败并暴露包级 CLI 测试 cwd 假设，GREEN 后 `npm --workspace @openfsn/codegen-kit test` exit 0（18/18 pass）、`@openfsn/codegen-kit/restricted-ts` 子路径导出检查 exit 0、`npm run ci:fast` exit 0; covers=policy/shared-language-layer,policy/common-package-after-boundary,policy/no-sdk-pollution; reviewed=Codex; datetime=2026-07-02T16:11:01+08:00
- test/plan-boundary-tightened: pass: 已按维护者决策收紧优先级：OFSL 全链路干净稳定和 SDK 不污染优先，项目特定能力留在对应项目，公共包仅后置抽取领域中立能力；当前为 docs-only; covers=policy/ofsl-chain-first,policy/no-sdk-pollution,policy/common-package-after-boundary,policy/domain-compiler-owned; reviewed=Codex; datetime=2026-07-02T14:20:00+08:00
- test/plan-created: pass: 已记录 Restricted TS Core 抽取和 OFSUI/OFSC 复用边界，当前为 docs-only; covers=policy/no-ui-in-ofsl,policy/no-business-in-ofsl,policy/shared-language-layer,policy/domain-compiler-owned; reviewed=Codex; datetime=2026-07-02T11:45:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

P3 最小实现切片已完成。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

在不污染 OFSL 主链路、SDK、C API、Native / WASM、IDL / IR 或 consumer manifest 的前提下，提供可由后续消费方复用的领域中立 Restricted TS Core 基础 API。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成当前最小实现切片：`@openfsn/codegen-kit` 新增 Restricted TS Core API，覆盖 parser wrapper、tag 解析、AST default-deny allowlist、类型闭集归一和 schema artifact helper，并通过包级测试、子路径导出检查、`ci:fast` 与 `audit`。尚未接入 OFSL compiler 主链路，也未修改 SDK、C API、Native / WASM、consumer manifest、`ofsl/idl`、`ofsl/ir` 或 `dist`。后续消费方接入前仍必须证明 OFSL 当前主链路与 SDK 产物无回退。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-07-02 | 补齐根级共享状态索引并通过 `npm run audit`，将 Restricted TS Core 最小切片状态收口为 done。
- 1.2 | 2026-07-02 | 落地 Restricted TS Core 最小实现切片：在 `@openfsn/codegen-kit` 中新增领域中立 parser wrapper、AST allowlist、类型模型与 schema artifact helper，并记录 RED/GREEN 证据。
- 1.1 | 2026-07-02 | 按维护者决策收紧边界：OFSL 全链路稳定与 SDK 不污染优先，项目特定能力留在对应项目，公共包仅后置抽取领域中立能力。
- 1.0 | 2026-07-02 | 新增 Restricted TS Core 复用增强计划。
