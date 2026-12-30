---
id: ofsl-crypto-plan0042-local-coverage-verification-report
protocol: aiep@1.0
template: ReportV1
type: doc.report
status: draft
module: crypto
version: "2.0.0"
datetime: "2026-10-06T20:57:02.896Z"
---

# title [Plan0042 crypto 本机覆盖验证修复事实与新候选完整验收待办报告]
> 要求：用一句话概括报告核心发现或结论。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围与边界 |
| `methodology` | 方法论 |
| `findings` | 发现 |
| `conclusions` | 结论 |
| `recommendations` | 建议 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan0042 唯一实施计划](../../_tooling/plan/0042-v2-public-naming-freeze-optimization-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

记录本批 Main crypto 覆盖验证修复的真实局部证据，供正常提交审计和后续候选验收核对。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

原候选的 crypto release gate 曾因 TS 覆盖率和 Native profile runtime 定位失败而阻塞；本批完成最小修复与局部验证。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

本仓开发、审查与候选验收人员。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文是事实报告；实施真源仍为父级 Plan0042，未新增方案、契约或历史验收记录。

## scope [范围与边界]
> 要求：明确报告覆盖的系统、时间段、数据来源。列出不在范围内的内容。

范围为 OFSL 2.0.0 的本批 Main crypto TS 覆盖修复、原矩阵向量与原分母。旧 0.1.0 Plan 治理及正式 release 不在本报告验收范围。

## methodology [方法论]
> 要求：说明调查或分析采用的方法、工具、数据来源与验证手段。确保结论可复现。

只读原 runTsCoverageGate({ reuseValidatedBuild: true }) 的 stdout/meta 与 c8 原始报告，并核对原矩阵向量差分；原 gate 采用既有 75/65 阈值，不以局部结果替代新候选完整链。

## findings [发现]
> 要求：按重要性排列报告的核心发现。每条发现应有数据或证据支撑。

| 项目 | 已实测事实 | 证据（本仓相对路径） |
|---|---|---|
| crypto TS | 原 API exit 0；行 75.07%、分支 70.93%，达到原 75/65 | `temp/plan0042-fix-tooling-20261006/10-crypto-ts-coverage-fix-20261007/12-original-gate.stdout.log`、`12-original-gate.meta.json` |
| 统计分母 | 12 Runtime + 48 canonical SDK 文件；6146 行、1796 分支；保留原两类分母 | 同目录 `11-c8/report/coverage-summary.json`、`coverage-final.json` |
| 同一 matrix | 在原 smoke/attack 注册向量新增 8 项，沿用原 matrix/adapter 入口；未新增正确性执行器 | 同目录 `23-task-exact.diff`；`tests/modules/crypto/vectors/smoke.json`、`attack.json` |
| 局部联测 | 总 46 项，44 pass、0 fail、2 文件符号链接环境 skip | `temp/plan0042-fix-tooling-20261006/11-final-release-integration-20261007/02-final-combined.meta.json`、`02-final-combined.stdout.log` |
| crypto C++ | 原 Core 80/70 尚未实测；Main 未具备原 Botan 静态库，本批未触发重建 | `temp/plan0042-release-fix-review-20261006/acceptance/native-toolchain-20261007/26-handoff.md` |

2026-10-12 WASM layout 合同局部验证：本次仅更新 `tests/crypto/check-crypto-wasm.mjs` 的静态合同检查，生产 `scripts/wasm/build-module-wasm.mjs` 未改。检查固定唯一 Generator `--check` 入口及 `--module`、当前 layout 的 `--out-dir`、`--mode`、可选 `--candidate-id`，要求 `verifyGeneratedModuleInputs(moduleName, layout)` 在 CMake configure 前执行、成功回执指向 `layout.paths.generated`；4 个内存变体（缺 `--check`、漏传 layout、缺输出 root、回执 root 错）均被拒绝。Focused 1/1；run-only 3/3、skip 0；Main `ci:fast` exit 0（133.2s）；S9 受保护的 20 项产物 SHA 前后无差异。S9 Source `f102ee1f9b3d34bdc5ca7f08f3cc950502d3ac1d` 的完整 35 阶段历史结论仍为 NO-GO（6 pass、1 旧静态断言失败、28 未运行，未 finalize/consumer/reader）；本轮局部结果不改变该结论。完整候选的最新同 Source 状态以 [Plan0042](../../_tooling/plan/0042-v2-public-naming-freeze-optimization-plan.md) 与 [Plan0046](../../_tooling/plan/0046-openfsn-ecosystem-config-version-artifact-plan.md) 的当前记录为准，本段不构成浏览器候选验收或正式发布结论。证据：`temp/wasm-layout-assertion-fix-rerun/focused-green.log`、`run-only-green.log`、`s9-output-sha256-before-after.txt`、`temp/p46retry9/main-wasm-layout-ci-fast.json`、`main-wasm-layout-ci-fast.log`。
## conclusions [结论]
> 要求：基于发现得出的结论。结论必须由发现直接支撑，不做无据推断。

仅 Main crypto TS 的本批覆盖验证已达原阈值；crypto C++ Core 80/70 未证实，新 Source 的原 R1–R4、完整 33、finalize/validateFinalGreen 与四个 2.0.0 隔离消费者均 pending。旧 Sourcei 失败证据保留，不拼接为新候选通过。

## recommendations [建议]
> 要求：基于结论提出的可操作建议。每条建议应指明责任方和优先级。

P0：主代理在本报告独审后运行正常 audit/hook；候选执行者按唯一 Plan0042 建立新 Source，执行完整原链及 crypto C++ 实测；独立验收人员按真实新 S/C、raw 和四消费者核对结果。

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

Plan0042 产品2.0.0：main WASM合同测试局部GREEN；S15完整候选仍NO-GO，待正常审计与新S16。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持原算法、DSL/IDL、Core、ABI、覆盖门槛和540000ms预算；用新Source空Output完成原冷R3/R4/35项、finalize、四fresh消费者及strict reader，保留旧输出与冻结证据。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

旧覆盖、API读回及S9失败发现原文保留在findings，最新完整候选以Plan0042/0046为准。2026-10-13：main仅修tests/crypto/check-crypto-wasm.mjs，静态guard适配原batch planner并保留check/依赖/layout/mode/CID/receipt；8个拒绝变体含第一次configure前复制实调用的RED→GREEN，static1/1/skip0；未变planner3/3复用，独审无新P0/P1/P2。新Output初次SDK早于Native，被Native内Generator清理JS，原test2pass/1fail/skip0，未运行SHA256；该失败不改写。Native后原SDK重编PID33020 OS0，再原crypto-wasm PID8928于UTC16:07:10.974–16:08:44.760Z，OS0/93787ms，3pass/0fail/0skip，含内置WASM build、fresh materialize及SHA256空/abc实跑；无run-only/reuse/coverage。原ci:tooling PID25584 OS0，20/20 stages、169.6s，package-config35pass/1 Windows EPERM skip。audit01 OS1仅缺本模块文档cochange，本状态按官方CAS同步，待重审及正常hook。详证据Log13、temp/crypto-wasm-contract-test-integration-20261012/logs、temp/crypto-wasm-contract-test-fix-20261012、temp/p46retry15/main-wasm-contract-{ci-tooling-01,audit-01}。S15冻结NO-GO；新完整链及G0/G1、跨平台、formal release未闭。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

| 版本 | 日期 | 变更摘要 |
|---|---|---|
| 2.0.0 | 2026-10-07 | 首次记录本批局部验证事实；整体验收保持 pending。 |
