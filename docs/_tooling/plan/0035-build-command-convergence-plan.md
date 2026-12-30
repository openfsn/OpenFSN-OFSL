---
id: ofsl-build-command-convergence-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: closed
module: _tooling
version: "1.2"
datetime: "2026-08-23T10:30:00+08:00"
---

# title [构建命令收敛与参数闭合计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级 SDK 制品与构建计划 |
| `overview` | 问题、目标、受众和非目标 |
| `scope` | 既有命令职责、修改范围和兼容边界 |
| `implementationPlan` | 文档、TDD 实现、迁移和验收步骤 |
| `timeline` | 串行实施批次 |
| `risks` | 兼容、重复入口和发布参数风险 |
| `structuredRules` | 可机械检查的命令唯一性约束 |
| `featureList` | 功能状态、文件范围和测试入口 |
| `acceptanceRecords` | 实际执行证据 |
| `currentStatus` | 当前阶段和声明上限 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[SDK 制品共存与 Active Target 精确构建计划](./0034-sdk-artifact-coexistence-and-active-target-build-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

在不新增公开 npm 命令的前提下，收敛既有 CI 与构建入口，修复 `build:all` 的版本、模块和 profile 参数闭合，并用可执行契约阻止后续引入完全重复的 npm script。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Plan0034 已建立 `build:profiles` 作为 OFSTD 与独立模块的 profile 构建入口。当前 `package.json` 同时把 `ci` 与 `ci:full` 映射为完全相同的 full profile 命令；`build:all` 接收 `--version` 和可选 `--module`，但 SDK pack/materialize 阶段未接收候选版本与选择项，省略模块时 release 链还会隐式回落到 `crypto`。这些行为会造成命令职责重复、参数在调用链中丢失和错误模块被验收。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

面向 OFSL 构建、CI、SDK 打包、release tooling 维护者，以及需要按模块快速构建和验收 OFSTD/独立模块的开发者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本计划只调整现有 `ci`、`build:all`、`build:profiles` 的职责说明、参数传递和契约测试；不新增 npm script，不新增第二 runner，不合并 source declaration、archive receipt、final binding 等正式发布步骤，不修改 DSL/IR/IDL、C ABI、C++ Core 或模块 API。Node/PHP/Java/Python frozen 资产继续保留且不进入默认构建。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### canonicalCommands [规范入口]

| 入口 | 唯一职责 | 本计划行为 |
|---|---|---|
| `npm run ci:tooling` | 工具链 focused CI | 保留，不扩展为 profile/release 构建 |
| `npm run ci:fast` | 快速行为门禁 | 保留，不与 full CI 重复 |
| `npm run ci` | full 本地等价 CI | 作为唯一公开 full CI 名称 |
| `npm run build:profiles -- --profile <name> --release-version <semver>` | OFSTD/独立模块 profile 构建、物化与回读 | 保持唯一 profile 入口，不另建包装命令 |
| `npm run build:all -- -- --version <semver> --module <name>` | 指定 release 模块的完整本地编排 | 模块必填，版本和 canonical profile 传到 pack/materialize/version/release gate |
| `check:release` 与 source/archive/final-binding 命令 | 分层正式发布证据 | 保持独立，禁止并入新的总命令 |

### changedFiles [修改范围]

- `scripts/build/build-all.mjs`：要求显式模块，统一 canonical release module 与 SDK profile 映射，并向 pack/materialize 传递版本和选择项。
- `package.json`：移除与 `ci` 完全相同的 `ci:full` 公开映射，不新增替代别名。
- `tests/release/buildAllFoundationStages.test.mjs`：覆盖参数必填、别名规范化和阶段参数传递。
- `tests/build/ci-profile-contract.test.mjs`：固定 `ci` 为唯一 full npm 入口。
- `tests/executable-contracts/**`：在既有 `test:executable-contracts` 中检查完全重复 npm script，不增加新检查命令。
- `AGENTS.md`、`docs/development/README.md`、`docs/ci/OFSL-CI-MVP.md`：同步规范命令与迁移说明；已批准 RFC 中的历史命令文本不作为运行入口改写。

### compatibilityBoundary [兼容边界]

`ci:full` 是同一 runner 的重复 npm 别名，不是独立 profile；仓内可执行引用迁移到 `ci` 后删除该映射。外部自动化若仍调用 `ci:full` 将 fail-fast，需要迁移为 `npm run ci`。内部 `ofsl-ci.mjs --profile full` 保留，因为 `full` 是 runner profile 名而非重复公开命令。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### docsFirst [feature/docs-command-contract]

- [x] 建立本计划，固定唯一入口、非目标、兼容边界和验收命令，并在实现前单独提交。

### buildAllClosure [feature/build-all-argument-closure]

- [x] 先补 RED：省略 `--module` 必须失败；`ofstd` 必须规范化到 release `foundation` 且 SDK 阶段仍选择 `ofstd` profile；`--version` 必须传给 pack/materialize。
- [x] 最小修改 `build-all.mjs`，复用现有 module/profile 规则和子脚本参数；模块 stage 计划为可导入纯函数，不创建第二 registry 或 runner。

### ciConvergence [feature/ci-command-convergence]

- [x] 先更新契约测试，证明当前 `ci`/`ci:full` 完全重复；再移除 `ci:full` 并把仓内运行文档迁移到 `ci`。
- [x] 保留历史 RFC 的决策文字，并在当前 CI 文档记录迁移；`ci:plan0017` 只保留为历史证据，不再写成当前入口。

### duplicateGuard [feature/npm-script-uniqueness-contract]

- [x] 在既有 `test:executable-contracts` runner 下增加完全重复 npm script 检查；输出重复键和值，默认 fail-closed。
- [x] 若未来确有兼容别名需求，必须先在受管计划说明期限和退出策略；本计划不建立 allowlist 或命令字符串规范化器。

### acceptance [feature/focused-command-acceptance]

- [x] 相关 Node tests、`npm run test:executable-contracts`、`npm run ci:tooling` 与 `npm run audit` 已通过。本计划不运行正式 release 或五平台 receipt 流程。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| A | 文档先行 | 第 1 批 | Plan0035 与文档提交 |
| B | `build:all` RED/GREEN | 第 2 批 | 参数闭合测试与实现 |
| C | CI 命令收敛 RED/GREEN | 第 2 批 | 唯一 full CI 入口与迁移文档 |
| D | 重复命令契约 | 第 3 批 | 既有 executable contracts 下的唯一性检查 |
| E | 集成验收 | 第 4 批 | focused/tooling/audit 证据与实现提交 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解 | 停止条件 |
|---|---|---|
| 删除 `ci:full` 影响外部调用者 | 当前文档给出迁移到 `ci`；不删除 `full` runner profile | 仓内仍存在必须调用 npm `ci:full` 的自动化且无法迁移 |
| release module 与 SDK profile 名不一致 | 唯一映射限定 `foundation`/`ofstd`，测试正反别名 | 需要第二 registry 或猜测模块归属 |
| `build:all` 参数只传到部分阶段 | 测试逐阶段断言 version/profile/module | 任一阶段不支持显式参数且会产生歧义产物 |
| 唯一性检查误伤有意别名 | 本计划只禁止完全相同命令；出现真实兼容需求先记录治理决策 | 必须引入无期限 allowlist 才能通过 |
| 全量测试耗时过高 | 先 focused，再运行 `ci:tooling`；只在全局交付变更时运行 `ci` | focused 不能覆盖真实参数调用链 |

### rollbackStrategy [回退策略]

回退只通过反向提交本计划的实现提交完成；不得恢复重复 runner、不得删除生成目录，不得使用 `git reset --hard` 或覆盖其他协作者改动。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/no-new-public-command: 本计划 MUST NOT 新增 npm script 或公开 CLI 入口，只能收敛和修复既有入口; bind=feature/docs-command-contract,feature/ci-command-convergence,feature/npm-script-uniqueness-contract
- policy/single-full-ci-command: full 本地等价 CI 的唯一 npm 入口 MUST 为 `ci`，`ci:full` MUST NOT 继续作为完全重复映射; bind=feature/ci-command-convergence,feature/npm-script-uniqueness-contract
- policy/profile-entry-single-source: OFSTD 和独立模块构建 MUST 继续通过 `build:profiles`，不得新增 profile 包装命令; bind=feature/docs-command-contract,feature/build-all-argument-closure
- policy/build-all-explicit-module: `build:all` MUST 要求显式 `--module`，并在执行产物写入前拒绝缺失或不支持模块; bind=feature/build-all-argument-closure
- policy/build-all-argument-propagation: `build:all` MUST 将候选版本与 canonical SDK profile 传递到 pack/materialize，并将 canonical release module 传递到 version/baseline/release gate; bind=feature/build-all-argument-closure
- policy/release-evidence-separation: source declaration、archive receipt 和 final binding MUST 保持独立命令与独立证据层，不得并入本计划的新总入口; bind=feature/docs-command-contract
- policy/frozen-assets-preserved: Node/PHP/Java/Python frozen 源码、模板、脚本、测试和文档 MUST 保留且默认排除; bind=feature/docs-command-contract,feature/focused-command-acceptance

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/docs-command-contract: done: 建立命令职责、非目标、迁移边界与验收计划；type=doc; files=docs/_tooling/plan/0035-build-command-convergence-plan.md; tests=docs/_tooling/plan/0035-build-command-convergence-plan.md
- feature/build-all-argument-closure: done: `build:all` 显式模块、canonical release module/SDK profile 映射、模块专属 stage 和 pack/materialize/install/release 参数闭合；type=code; files=scripts/build/build-all.mjs; tests=tests/release/buildAllFoundationStages.test.mjs,tests/modules/filesystem/check-matrix-build-order.test.mjs
- feature/ci-command-convergence: done: `ci` 成为唯一 full npm 命令并同步当前运行文档；type=config; files=package.json,AGENTS.md,docs/development/README.md,docs/ci/OFSL-CI-MVP.md; tests=tests/build/ci-profile-contract.test.mjs
- feature/npm-script-uniqueness-contract: done: 既有 executable contracts 阻止完全重复 npm scripts；type=code; files=tests/executable-contracts/check-executable-contracts.mjs,tests/executable-contracts/checkNpmScriptUniqueness.mjs; tests=tests/executable-contracts/check-executable-contracts.mjs
- feature/focused-command-acceptance: done: focused、tooling CI、受管文档诊断与 changed-set AIAudit 均通过；type=test; files=docs/_tooling/plan/0035-build-command-convergence-plan.md; tests=tests/release/buildAllFoundationStages.test.mjs,tests/build/ci-profile-contract.test.mjs,tests/modules/filesystem/check-matrix-build-order.test.mjs,tests/executable-contracts/check-executable-contracts.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### currentRecords [当前记录]

- test/final-audit: pass: 四份受管文档均 managed-valid，`npm run audit` exit 0、changed-set blocking=0；既有文档长度/路径告警不扩大为完成声明; covers=policy/no-new-public-command,policy/single-full-ci-command,policy/profile-entry-single-source,policy/build-all-explicit-module,policy/build-all-argument-propagation,policy/release-evidence-separation,policy/frozen-assets-preserved; tests=npm run audit; reviewed=主代理; datetime=2026-08-23T10:30:00+08:00
- test/focused-and-tooling-gates: pass: 参数与模块 stage/CI profile 契约 9/9、filesystem build-order 3/3、executable contracts 19/19、`ci:tooling` 18 stages 均 exit 0；tooling 只精确重建既有 codegen-kit tgz; covers=policy/no-new-public-command,policy/single-full-ci-command,policy/build-all-explicit-module,policy/build-all-argument-propagation,policy/frozen-assets-preserved; tests=tests/release/buildAllFoundationStages.test.mjs,tests/build/ci-profile-contract.test.mjs,tests/modules/filesystem/check-matrix-build-order.test.mjs,tests/executable-contracts/check-executable-contracts.mjs; reviewed=主代理; datetime=2026-08-23T10:20:00+08:00
- test/independent-review: pass: 独立审查发现非 crypto 仍运行 crypto stage 的 P1；已改为 crypto/filesystem/OFSTD 专属 stage 并以纯 stage plan 断言真实 argv；完全重复 script value 的判定边界保持显式，不引入规范化第二规则; covers=policy/profile-entry-single-source,policy/build-all-argument-propagation,policy/no-new-public-command; reviewed=主代理+子代理; datetime=2026-08-23T10:18:00+08:00
- test/plan-established: pass: 已基于当前 checkout 核对唯一重复 npm script 为 `ci`/`ci:full`，确认 `build:all` 参数缺口，并以本地提交 `e7a00671` 在实现前建立计划; covers=policy/no-new-public-command,policy/single-full-ci-command,policy/build-all-explicit-module,policy/build-all-argument-propagation; reviewed=主代理; datetime=2026-08-23T09:55:52+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

closed，命令收敛、参数闭合、模块专属 stage、focused/tooling 验收与 changed-set AIAudit 已完成。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持 `ci:tooling` / `ci:fast` / `ci` 与 `build:profiles` / `build:all` 的既有职责，后续新增命令前由 executable contracts 检查完全重复值。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

`build:all` 已按显式 module 生成 crypto/filesystem/OFSTD 专属 stage 计划，并向 pack/materialize/install/version/release 传递 canonical 参数；`ci` 已成为唯一 full npm 入口，完全重复 script value 已纳入既有 executable contracts。focused、filesystem build-order、tooling CI 与 AIAudit 均通过。未新增公开命令，未触碰 frozen target，未运行正式 release 或五平台 receipts。Plan0033 的 V1.0.0 technical GO 仍为 NO-GO。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.2 | 2026-08-23 | 关闭计划：TDD、模块专属 stage、focused/tooling、独立审查与 changed-set AIAudit 全部闭合。
- 1.1 | 2026-08-23 | 完成 TDD 实现、模块专属 stage 修正、focused/tooling 门禁与独立审查；等待最终 AIAudit。
- 1.0 | 2026-08-23 | 建立构建命令收敛、参数闭合、重复命令契约与分层验收计划。
