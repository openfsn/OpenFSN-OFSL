---
id: ofsl-full-ci-stabilization-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: _tooling
version: "1.0"
datetime: "2026-07-20T00:00:00+08:00"
---

# title [OFSL Full CI 稳定化计划]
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

[docs/ci/OFSL-CI-MVP.md](../../ci/OFSL-CI-MVP.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本计划用于修复 `npm run ci` full profile 在当前 Windows checkout 中因慢阶段预算过窄、同轮重复构建和 npm lifecycle 隐式 prehook 导致的 timeout 误报，目标是让 full profile 真实覆盖 WASM、Native、matrix、batch1、Node delivery，同时不把 full profile 宣称为 release gate。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前 checkout 复现显示 `test:crypto-wasm`、`test:matrix:crypto` 与 `test:crypto-native` 的测试体均可通过，但外层 stage budget 曾在测试完成边界附近返回 `ETIMEDOUT`。`build:node:all` 还通过 `npm run build:sdk` 触发了 npm 对 `prebuild:sdk` 的隐式 prehook，导致本应 `--skip-linux` 的 full profile 进入 WSL Linux prebuild。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 本地 CI、SDK delivery、matrix 测试、codegen-kit 工具链和 release 前置验证维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本计划只覆盖 full profile 编排、stage budget、`build:node:all` 调用方式、CI profile 契约测试和 CI 工作流文档同步；不改 DSL/IR/IDL、Generator 模板、C++ Core、SDK 行为语义或 release gate 定义。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 范围 | 文件 | 说明 |
|---|---|---|
| CI profile | `scripts/ci/ofsl-ci.mjs` | 调整 full / plan0017 慢阶段预算；full matrix / batch1 复用前置构建 |
| package script | `package.json` | `build:node:all` 直接调用 SDK 编译脚本，避免 npm prehook |
| tests | `tests/build/ci-profile-contract.test.mjs` | 锁定预算、run-only matrix / batch1 与 `build:node:all` 调用契约 |
| docs | `docs/ci/OFSL-CI-MVP.md` | 同步 full profile 当前通过证据与分层说明 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] S1：复现 `npm run ci` full profile timeout，确认失败来自 stage budget / 重复构建 / npm prehook，而不是 crypto MVP 行为断言失败。
- [x] S2：提升 `test:crypto-wasm`、`test:crypto-native`、`test:matrix:crypto`、`test:crypto-batch1` 的 full profile 预算，并保留 fail-fast。
- [x] S3：将 full profile 中 `test:matrix:crypto` 与 `test:crypto-batch1` 改为消费前置构建产物，standalone npm scripts 语义不变。
- [x] S4：将 `build:node:all` 改为直接调用 `node scripts/sdk/build-sdk.mjs`，避免 `npm run build:sdk` 触发 `prebuild:sdk` 隐式 prehook。
- [x] S5：补充 CI profile 契约测试、同步 CI 文档，并用 full CI / tooling CI / audit 收口。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| T1 | 复现并定位 full CI timeout | 2026-07-20 | `temp/ci-runs/ci-*.log` |
| T2 | 修复预算、重复构建和 npm prehook | 2026-07-20 | `package.json`、`scripts/ci/ofsl-ci.mjs`、`tests/build/ci-profile-contract.test.mjs` |
| T3 | 完成验收和文档同步 | 2026-07-20 | `npm run ci`、`npm run ci:tooling`、`docs/ci/OFSL-CI-MVP.md` |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| full matrix run-only 依赖前置构建 | 若前置 build 未执行，matrix 会消费旧产物 | full profile 顺序固定为 WASM / native 先于 matrix，契约测试锁定该编排 |
| stage budget 过宽 | 真实挂起问题暴露更慢 | 仅对已实测慢阶段提到 360s，保留外层 timeout 与 fail-fast |
| `build:sdk` 公开命令仍有 npm prehook 历史问题 | standalone `npm run build:sdk` 仍不等同纯 SDK 编译 | 本轮只修 full CI；公开命令边界继续由 0018 / release 任务处理 |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/full-ci-no-repeat-build: full profile 中 matrix / batch1 必须复用同轮前置 WASM / native 构建产物，不得再带 `--build` 或 `npm run build:node`; bind=feature/full-profile-stabilized
- policy/build-node-all-no-npm-prehook: `build:node:all` 不得通过 `npm run build:sdk` 触发 `prebuild:sdk` 隐式 prehook; bind=feature/build-node-all-prehook-fix
- policy/timeout-is-evidence: stage 超时必须按真实 exit code 失败，不得把 timeout 伪装为通过; bind=feature/timeout-budget-contract

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/full-profile-stabilized: done: full profile 慢阶段预算与 run-only matrix / batch1 编排已落地; type=code; files=scripts/ci/ofsl-ci.mjs; tests=tests/build/ci-profile-contract.test.mjs
- feature/build-node-all-prehook-fix: done: `build:node:all` 避免 `npm run build:sdk` 隐式触发 Linux prebuild; type=config; files=package.json; tests=tests/build/ci-profile-contract.test.mjs
- feature/timeout-budget-contract: done: CI profile 契约测试覆盖慢阶段预算与复用构建规则; type=code; files=tests/build/ci-profile-contract.test.mjs; tests=tests/build/ci-profile-contract.test.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/tooling-ci-pass: pass: `npm run ci:tooling` exit 0，22/22 codegen-kit tests pass，profile 用时 41.0s; covers=policy/timeout-is-evidence; reviewed=Codex; datetime=2026-07-20T00:52:00+08:00
- test/full-ci-pass: pass: `npm run ci` exit 0，`profile=full` 748.8s; covers=policy/full-ci-no-repeat-build,policy/build-node-all-no-npm-prehook,policy/timeout-is-evidence; reviewed=Codex; datetime=2026-07-20T00:48:22+08:00
- test/focused-profile-contract: pass: `node --test tests/build/ci-profile-contract.test.mjs` exit 0，4/4 pass; covers=policy/full-ci-no-repeat-build,policy/build-node-all-no-npm-prehook; reviewed=Codex; datetime=2026-07-20T00:35:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标已达成：full CI 与 tooling CI 均在当前 checkout 通过；release gate 仍保持独立。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成 full profile timeout 修复、重复构建收敛、`build:node:all` prehook 修复、契约测试与 CI 文档同步。待处理项仅为本计划之外的公开 `npm run build:sdk` prehook 历史边界和 release gate 闭环。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0 | 2026-07-20 | 创建 full CI 稳定化计划，记录修复范围、约束和验收证据。
