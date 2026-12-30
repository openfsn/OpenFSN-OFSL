---
id: ofsl-tooling-ofstd-four-gate-governance-blocker-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: _tooling
version: "1.0"
datetime: "2026-09-30T09:52:05.104Z"
---

# title [OFSTD 四门禁修复与提交治理补录]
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

[开发入口](../../development/README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

关闭本轮 OFSTD 四项门禁修复的提交治理阻断。实现已按失败测试先行完成；本文件是修复后的事实与验收补录，不冒充先行计划或审批。下一步仅运行正常提交前审计、按主题本地提交，不推送。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

基线 main@f9a62e71。WASM gate 缺少生成 TS SDK 编译，并在 composition 构建后重复构建 Collections/Execution WASM；矩阵单 unit 装配又继承 ambient argv 的 ofstd composition，触发正确的一致性拒绝。新增 Execution 测试已改为 camelCase。正常提交 hook 检查整个工作区，因 9 个变更文件且无方案记录而拒绝提交；暂存主题拆分不能消除该规则。此记录不放宽规则、不添加豁免。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

本轮主代理、独立验收代理与后续审计者。原始临时日志已在核验并持久记录结果后按归属清理；精确命令、分层计数和边界见 root progress 的 ofstd-four-gates-2026-09-30 小节。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

只涉及 tests 下的构建编排、WASM 单 unit 装配及 focused 回归测试和验收记录。复用唯一 registry：composition WASM 后编译 TS SDK；Collections/Execution 复用外层 WASM，保留 Native、SDK、freshness 和 runtime；单 unit 显式传 profileName: moduleName，不放松模块集合校验。普通沙盒受 Emscripten JS 缓存锁写权限限制，相同输入在授权正常用户 context、EMCC_DEBUG=0 成功，未改系统 PATH/ACL或安装工具。

实测：node tests/ofstd/native/check-native.mjs --build：exit 0，237933 ms；node tests/ofstd/wasm/check-wasm.mjs --build：exit 0，92945 ms；node tests/modules/ofstd/check-matrix.mjs：exit 0，111439 ms；node tests/ofstd/contracts/check-prerequisites.mjs：exit 0，693 ms。Native/WASM 各 102 vectors、0 skip；矩阵 204 TAP tests、0 fail/skip，另 Foundation runtime 20、Collections 38、Execution 62。编排 focused 13/13，改名后 exit 0 / 646 ms；装配 helper 4/4，exit 0，TAP duration 13144.9646 ms。

禁止修改 DSL、IR/IDL、Core、公开 ABI/API、SDK target 或 Plan0042；禁止第二 registry、alias/shim/fallback、历史 candidate/receipt/baseline 重算和 Junction 修改。npm run ci 未重跑，既有 full CI RED 保留；本轮四项 GREEN 不代表 full CI 或 release GO。Linux ARM64、macOS x64/ARM64 未执行，V1 technical GO 仍 NO-GO。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 文件或模块 | 变更 |
|---|---|
| `tests/ofstd/native/conformance-corpus.mjs` 与 `conformance-build-lane.test.mjs` | composition 构建后编译 registry TS SDK及回归覆盖 |
| `tests/ofstd/wasm/check-wasm.mjs` 与 `check-wasm-build-orchestration.test.mjs` | 外层已构建时复用 Collections/Execution WASM |
| `tests/execution/checkRuntime.mjs` 与 `checkRuntimeBuildOrchestration.test.mjs` | 精确跳过重复 WASM 构建，保留其他构建和 runtime |
| `tests/framework/wasm-sdk-delivery.mjs` 与 `.test.mjs` | 单 unit 显式 profile及 argv 回归覆盖 |
| `docs/root/progress/0000-index-progress.md` | 本轮真实命令和验收边界 |
| 本文档 | 正常提交 hook 要求的修复治理补录 |
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] 失败测试复现 SDK 编译缺失、重复 WASM 构建和单 unit profile 泄漏；最小修复后 focused GREEN。
- [x] 独立复核 Native、WASM、Matrix 与 executable 前置检查四项实测 GREEN，并持久记录 root progress。
- [x] 通过受管创建流程补录本文件，明确实际修复与治理先后顺序。
- [ ] 本文件纳入变更审计，正常提交 hook 通过后按主题本地提交。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| M1 | 失败测试先行、最小修复 | 本轮已完成 | focused GREEN |
| M2 | 四项真实门禁和独立复核 | 本轮已完成 | root progress 验收记录 |
| M3 | 关闭提交治理阻断 | 当前收尾 | 本文档、正常审计与本地提交 |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

- 普通沙盒对 Emscripten 缓存锁的写权限限制会造成无限等待；正式复验采用已有工具链的正常授权 context，保留 DEBUG=0，不放宽 timeout。
- D盘空间不足曾阻止 Git index 写入；只清理已核准的无用项目临时内容，不删除历史证据或活动目录。
- 独立阶段通过不足以替代 full CI/release；保持原有 RED/NO-GO 边界。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/plan-draft: 本记录必须保留修复后补录的真实顺序、精确门禁结果及 full CI/release 边界，不能作为前置审批或新增开发授权; bind=feature/plan-draft。
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/plan-draft: done: 事后治理记录已通过受管创建、定点更新和独立事实校验；记录本轮修复及精确验收边界，不代表前置审批或 release GO; type=doc; files=docs/_tooling/plan/0043-ofstd-four-gate-governance-blocker-plan.md; tests=tests/ofstd/native/conformance-build-lane.test.mjs,tests/ofstd/wasm/check-wasm-build-orchestration.test.mjs,tests/execution/checkRuntimeBuildOrchestration.test.mjs,tests/framework/wasm-sdk-delivery.test.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/plan-draft: pass: 受管创建和定点更新诊断 valid=true，独立审核确认事后补录顺序、精确门禁和 GO 边界；正常提交 hook 仍按主代理收尾执行; covers=policy/plan-draft; reviewed=主代理与独立验收代理; datetime=2026-09-30T10:23:02Z

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

draft；修复后的事实补录已写入，待正常审计和本地提交。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

关闭提交 hook 的方案记录要求，保留四项独立 GREEN 与 full CI/release 边界；不新增开发批次。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

代码最小修复、失败测试先行及四门禁独立验收均已完成，root progress 已持久记录。本文件经受管创建和定点更新完成；正式提交前审计及本地提交尚待主代理执行。Plan0042 未读未改。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0 | 2026-09-30 | 补录 OFSTD 四门禁实际修复与验收事实，关闭正常提交 hook 的治理阻断。
- 0.1 | 2026-09-30 | 创建最小 PlanV1 骨架。
