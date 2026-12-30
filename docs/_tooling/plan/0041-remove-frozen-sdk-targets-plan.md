---
id: ofsl-tooling-plan-0041-remove-frozen-sdk-targets
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: closed
module: _tooling
version: "1.5"
datetime: "2026-09-29T23:58:00+08:00"
---

# title [移除全部未发布 frozen SDK target]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围 |
| `implementationPlan` | 实施方案 |
| `timeline` | 里程碑 |
| `risks` | 风险 |
| `structuredRules` | 约束规则 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[0040 frozen generator compatibility closure](./0040-ofsl-frozen-generator-compatibility-closure-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

在维护者确认未公开发布并接受 RFC-0029 后，分批退役 Node/Java/PHP/Python frozen SDK target 与全部兼容入口；保持 active `ts` / `cpp_sdk`、C ABI、Native/WASM 与 TS 派生 JS 不变。最终 exact-set / tooling 门禁已通过；正式 release 仍在本计划范围之外。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

历史盘点曾发现 OFSC 通过 Junction 和 `workspace:*` 消费 `dist/node/crypto`，故 Node 删除须以前置撤销 consumer 为条件。该条件已由 OFSC `main` 的 `5a6259f` 满足；四个 frozen target 的 OFSL 删除实现与最终 exact-set / tooling 验收均已完成。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL/OFSC 维护者、Generator/SDK owner 与验收代理。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 RFC partial supersession、registry/schema map、四 target frozen-only 模板与专用 emitter/adapter/test/build/pack/materialize 引用。删除实现已落地；保留 active `ts/cpp_sdk`、C ABI、Native/WASM、TS 派生 JS、共享 lowering、历史 RFC/receipt/baseline。Plan0006 验收不回写；最终 gate 未通过前不声明 release GO，不发布、不 push。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 文件或模块 | 变更 |
|---|---|
| `docs/rfc/RFC-0019-*.md`、`RFC-0020-*.md`、新 RFC | partial supersede frozen retention |
| `ofsl/registry/sdk-targets.json`、`generator/src/idlc-schema-map.json` | 移除四 target、模板组、adapter/pack 映射 |
| `generator/templates/{node_sdk,java_sdk,php_sdk,python_sdk}`、Foundation 语言模板 | 精确删除 frozen-only 资产 |
| `scripts/generator`、`scripts/sdk`、`scripts/native` | 移除 frozen-only emitter 与 `includeFrozen` 复活入口 |
| `tests`、`CMakeLists.txt`、架构/开发文档 | 移除专用门禁并保持 active exact-set |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] **P0 决策与 SSOT 同步**：RFC-0029 已接受并 partial supersede RFC-0019/0020；RFC 与本计划、active SSOT 已同步当前退役规则。保留历史 receipts 与未公开发布范围；OFSC Node consumer 撤销记录见 `test/plan0041-ofsc-consumer-retirement`。
- [x] **T1 首阶段真实 RED**：首阶段以 active `ts/cpp_sdk` + frozen `node` 为基线取得真实 RED；JPP 删除后 V1-JPP focused gates 通过，证据见阶段记录。该中间 exact-set 已被最终 zero-frozen exact-set 取代。
- [x] **I1 Java/PHP/Python 删除**：三种 target 的专用资产、emitter、adapter、fixture/test 与 build/pack/materialize 分支已按 Plan0041 删除；共享 active TS/C++、C ABI/WASM 交付面保留。
- [x] **I2 Node 删除**：OFSC live consumer gate 已由 commit `5a6259f` 清零；OFSL Node target、专属资产与 `includeFrozen` 复活入口已按同一 exact-set 删除。通用 Node.js 工具链与测试进程不属于 SDK target。
- [x] **I3 registry/docs 收敛**：live registry 仅保留 active `ts/cpp_sdk`；schema map、matrix、CMake、SDK / 架构 SPEC 与 AGENTS 按当前删除边界收敛。历史 RFC / receipt / baseline 不改。
- [x] **V1-JPP 阶段验收**：阶段性 exact-set `ts/cpp_sdk` + frozen `node` 的 focused evidence 已通过；该中间阶段被 V1-final zero-frozen exact-set supersede，不等同 V1-final 或 release GO。
- [x] **V1-final 最终验收**：最终 zero-frozen exact-set、focused 与 executable contracts、registry/schema/template/Generator 及 `ci:tooling` 门禁均通过；完整指标见最终验收记录。此结论不等于 Native 全平台或正式 release GO。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| M1 | Plan/RFC 与 active SSOT/索引同步 | 当前批次 | Plan0041、已接受 RFC-0029、同步后的索引/SSOT |
| M2 | Java/PHP/Python frozen target 与资产退役 | 已实施 | 首阶段 exact-set、registry/code/test diff |
| M3 | OFSC Node consumer 撤销与 OFSL Node target 删除 | 已实施；OFSC `main` `5a6259f` | 双仓证据、OFSL diff |
| M4 | active 主线与最终 zero-frozen exact-set 验收 | 已完成 | 最终 exact-set、focused / tooling CI 与受管验收记录 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解 |
|---|---|
| 误删 Node.js 测试运行时或 TS 派生 JS | 仅按 frozen target 引用图删除，保留 active TS/runtime gates |
| OFSC Node consumer 撤销与 OFSL 删除不同步 | 已核对 OFSC `main` commit `5a6259f` 且 consumer Junction 路径不存在；OFSL 最终 exact-set / tooling gate 已通过 |
| 共享 emitter/adapter 被整文件删除 | 先证明 frozen-only；共享文件只移除目标分支 |
| 历史 receipt 被改写 | RFC/receipt/baseline 只读，新增 supersession 记录 |
| dirty owner 冲突 | 精确 diff；不 reset/clean/stash，不覆盖未归属改动 |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/decision-first: RFC-0029 已接受并部分 supersede frozen retention 规则；RFC、Plan 与 active SSOT 同步完成后按批准范围删除；历史记录不改; bind=feature/governance
- policy/node-consumer-gate: Node target 删除 MUST 以前置撤销 OFSC consumer 为条件；该 gate 已由 `5a6259f` 满足，未来不得恢复 Node target; bind=feature/node-retirement
- policy/no-frozen-targets: registry/schema map/CLI/build/pack/materialize/matrix MUST 不含 Node/Java/PHP/Python SDK target 或 `includeFrozen` 复活入口; bind=feature/target-removal,feature/node-retirement
- policy/active-invariant: `ts/cpp_sdk`、C ABI、Native/WASM、TS 派生 JS 与 active runtime 行为不得变化; bind=feature/active-verification
- policy/history-immutable: 历史 RFC/receipt/candidate/baseline 不删除不改写，只追加 supersession; bind=feature/governance
- policy/dirty-ownership: 不 reset/clean/stash，不覆盖未归属 dirty diff; bind=feature/frozen-assets,feature/node-retirement
- policy/evidence-ceiling: 本计划最多证明 frozen targets 移除与 active 主线未回归，不声明 release/security/跨平台 GO; bind=feature/active-verification

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/governance: done: RFC-0029 与 active SSOT 已同步；RFC/Plan scoped audit 通过。Architecture scoped audit 仍有文档结构/容量失败，作为独立文档债务如实保留，不替代 V1-final 产品门禁结论; type=doc; files=docs/rfc/RFC-0029-remove-frozen-sdk-targets.md,AGENTS.md,docs/_tooling/plan/0041-remove-frozen-sdk-targets-plan.md,docs/architecture/OFSL-Architecture.md,docs/architecture/SPEC-SDK.md,docs/architecture/SPEC-Repo.md,docs/architecture/spec-compiler/sdk-target-registry.md; tests=docs/rfc/RFC-0029-remove-frozen-sdk-targets.md,docs/_tooling/plan/0041-remove-frozen-sdk-targets-plan.md
- feature/consumer-audit: done: OFSC live Node consumer 已由 `main` commit `5a6259f` 退役，Junction 路径与 workspace 消费关系已清除；本仓 Node frozen-target 删除门禁由 focused policy test 校验，跨仓 consumer 退役证据见 acceptance record; type=config; files=docs/_tooling/plan/0041-remove-frozen-sdk-targets-plan.md; tests=tests/build/frozen-sdk-policy.test.mjs
- feature/target-removal: done: 四个 frozen target 与 `includeFrozen` 兼容入口均已从实现及 live registry 删除，最终 exact-set 与 tooling 门禁通过; type=config; files=ofsl/registry/sdk-targets.json,generator/src/idlc-schema-map.json,scripts/generator/load-sdk-targets.mjs; tests=tests/build/frozen-sdk-policy.test.mjs,tests/quality/check-sdk-target-registry.test.mjs
- feature/frozen-assets: done: 四语言专用 frozen-only 资产与兼容入口删除已落地，stale-artifact / tooling 门禁通过; type=code; files=generator/templates,scripts/generator,tests/framework,tests/generator; tests=tests/build/frozen-sdk-policy.test.mjs,tests/executable-contracts
- feature/node-retirement: done: OFSC consumer gate 与 OFSL Node target 删除已实施，最终 zero-frozen exact-set 验收通过; type=code; files=generator/templates,scripts/generator,tests/framework; tests=tests/build/frozen-sdk-policy.test.mjs
- feature/active-verification: done: 最终 live exact-set 仅含 `ts/cpp_sdk`；Generator、TS runtime、matrix 与 tooling 门禁通过; type=config; files=package.json,scripts/ci,tests; tests=tests/build/frozen-sdk-policy.test.mjs,tests/executable-contracts,tests/framework

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### final [最终验收]

- test/plan0041-post-residual-gates: pass: 最终 residual 复核删除 manifest sync 的 stale adapter 保留、V2 helper 的无效 `includeFrozen:false`，并把 consumer manifest target 校验收紧为 registry active exact-set；相关 focused 29/29、source-comments 914 files 及最终 `ci:tooling` 19/19 stages（69.6 s）通过。该记录绑定最终工作树状态，不声明 full Native、正式 release 或跨平台 GO; tests=tests/quality/matrixManifestSync.test.mjs,tests/release/versionSync.test.mjs; covers=policy/no-frozen-targets,policy/active-invariant,policy/dirty-ownership,policy/evidence-ceiling; reviewed=Codex-main; datetime=2026-09-29T23:58:00+08:00
- test/plan0041-v1-final-gates: pass: 最终 zero-frozen exact-set 与主线验证通过：focused 14/14，`test:executable-contracts` 21/21，`check:sdk-target-registry` exit 0（26 modules），`validate:schema` exit 0（72 JSON / 15 schemas），template contracts exit 0（28 templates），`check:generator` exit 0（431 artifacts / 14 modules），`ci:tooling` exit 0（19 stages / 77.2 s）。live registry/matrix 无 Node/Java/PHP/Python target 或 `includeFrozen`、alias、fallback；OFSC consumer gate 由 `5a6259f` 关闭，active TS/C++、C ABI/Native/WASM 与 TS 派生 JS 保留。该验收不声明 Native 全平台、正式 release 或跨平台 GO; tests=tests/build/frozen-sdk-policy.test.mjs,tests/executable-contracts; covers=policy/no-frozen-targets,policy/node-consumer-gate,policy/active-invariant,policy/history-immutable,policy/dirty-ownership,policy/evidence-ceiling; reviewed=Codex-main; datetime=2026-09-29T23:31:30+08:00

### history [阶段记录]

- test/plan0041-v1-final: pending: OFSL 最终 zero-frozen exact-set、stale-artifact、template/Generator、active TS runtime、matrix 与 `ci:tooling` 门禁待主代理给出真实结果；当前不记录通过结论; covers=policy/no-frozen-targets,policy/active-invariant; reviewed=Codex-main; datetime=2026-09-29T23:12:18+08:00
- test/plan0041-ofsc-consumer-retirement: pass: OFSC `main` commit `5a6259f`（2026-09-29T20:57:22+08:00）退役 OFSL Node SDK consumer；`packages/ofsl-crypto-node` Junction 路径不存在，OFSC 主线提交已纳入 consumer 侧源、依赖与映射移除；此记录只关闭 consumer gate，不代表 OFSL 最终验收; covers=policy/node-consumer-gate,policy/history-immutable; reviewed=Codex-main; datetime=2026-09-29T20:57:22+08:00
- test/plan0041-v1-jpp-stage: pass: 中间阶段 frozen-node exact-set 的 `node --test tests/build/frozen-sdk-policy.test.mjs` 为 11/11；`npm run check:sdk-target-registry` 26 modules、`npm run validate:schema` 72 JSON/15 schemas、`npm run check:generator-template-contracts` 28 templates/367 interpolations/292 scriptlets、`npm run check:generator` 431 artifacts/14 modules 均通过。该阶段已被 zero-frozen V1-final supersede，不证明最终 gate 或 release; covers=policy/active-invariant; reviewed=Codex-main+implementation-agents; datetime=2026-09-29T20:00:00+08:00
- test/plan0041-inventory: pass: 初始只读 inventory 记录了 Java/PHP/Python 未发现本仓消费者、Node 当时仍有 OFSC Junction/workspace consumer，故当时 Node 删除 gate blocked；该历史结论由后续 consumer-retirement 记录更新，不授权产品删除; tests=docs/_tooling/plan/0018-ofsl-version-stability-and-ofsc-unblock-plan.md; covers=policy/decision-first,policy/node-consumer-gate,policy/dirty-ownership; reviewed=Codex-main+three-readonly-audits; datetime=2026-09-29T18:33:10+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

closed；RFC-0029 已实施，四 frozen target 与兼容入口删除已验收；Plan0041 implementation 与 V1-final 门禁完成。Architecture scoped audit 仍报告文档结构/容量错误，单独作为文档债务，不影响本计划列明的 SDK exact-set 与 tooling gate 结果。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

归档已完成的分批 RED/GREEN、OFSC Node consumer 退役与最终 zero-frozen exact-set/tooling 验收；不据此宣称 Native 全平台、正式 release 或跨平台 GO。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Plan0006 与 RFC-0029 决策及历史证据均保留；Plan0041 的 P0/T1/I1/I2/I3 与 V1-final 完成，OFSC Node consumer 已在 `5a6259f` 退役，四 target 及 `includeFrozen`、alias、fallback 入口均已删除。最终 residual 复核另关闭 stale matrix adapter 保留、无效 helper 参数与 consumer manifest 未注册 target 绕过；最终验证为 focused 29/29、executable contracts 21/21、registry 26 modules、schema 72 JSON/15 schemas、template contracts 28 templates、Generator 431 artifacts/14 modules、source-comments 914 files、`ci:tooling` 19 stages 全部通过；该结论仅覆盖本计划边界。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.5 | 2026-09-29 | 记录最终 residual fail-closed 修复及绑定最终工作树的 focused/source-comments/tooling 门禁。
- 1.4 | 2026-09-29 | 同步 RFC、active SSOT 与 Plan0041 最终验收通过状态；保留结构性文档 audit 债务及 release claim ceiling。
- 1.3 | 2026-09-29 | 记录最终 zero-frozen exact-set 与 tooling 门禁通过，关闭 Plan0041；保留文档结构性 audit 债务及 release claim ceiling。
- 1.2 | 2026-09-29 | 更新为四 frozen target 实施删除已落地、OFSC Node consumer 已退役；记录 V1-JPP 阶段证据，V1-final 保持 pending。
- 1.1 | 2026-09-29 | RFC-0029 accepted 后更新治理同步状态；拆分保留 Node 的 J/P/P 首阶段 exact-set 与 consumer 归零后的最终 gate。
- 1.0 | 2026-09-29 | 固定 RFC、consumer gate、分批删除和 active exact-set 验收边界。
