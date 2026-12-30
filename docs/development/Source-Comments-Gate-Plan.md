---
id: ofsl-development-source-comments-gate-plan
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: docs
version: "1.0"
datetime: "2026-06-21T10:30:00+08:00"
---

# title [源码注释语言门禁落地执行卡]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**地位**：开发治理执行卡；不是架构 SSOT，不替代 `docs/architecture/*`（注释规范 SSOT 在 `SPEC-Repo §13.2`）。
**适用范围**：`SPEC-Repo §13.2` 源码注释语言门禁的脚本落地、`npm run ci` 接入与全仓中文注释整改批次的本地验收。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 目的、背景、目标读者、范围与边界 |
| `scope` | 本批真实改动文件分类与禁止改动面 |
| `implementationPlan` | 门禁脚本、注释整改、SPEC 闭环与验收步骤 |
| `timeline` | 关键里程碑与交付物 |
| `risks` | 剩余风险与禁止宣称事项 |
| `featureList` | AIAudit 可识别交付面 |
| `structuredRules` | 约束规则 |
| `acceptanceRecords` | 本地验收记录 |
| `currentStatus` | 当前阶段、目标和进度 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本卡记录「`SPEC-Repo §13.2` 源码注释语言门禁落地 + 全仓中文注释整改」这一工程批次：新增注释存在性门禁脚本并接入 `npm run ci`，为纳管源 / 模板补实质性简体中文注释，并在 `SPEC-Repo §13.2` 闭合「规范 → 门禁」绑定。本卡同时作为该批 37 文件、跨 6 个顶层目录且触碰受保护目录 `generator/` 改动的方案文档依据。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`SPEC-Repo §13.2` 此前只规定「全仓源码注释以简体中文为主」，但无任何可 CI 阻断的强制层，「中文优先」停留在文档自觉。本批将其升级为可门禁信号：新增 `scripts/quality/check-source-comments.mjs` 校验纳管源 / 模板每文件至少含一个 CJK 汉字，并补齐前期遗留的中文注释。改动均为「仅加注释」，未触碰任何代码逻辑 / 行为，生成产物 `--check` 可重复（P12）。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

读者是维护 `SPEC-Repo §13`、`npm run ci` 质量门禁、Generator 模板与全仓手写源的协作者；阅读目标是判断本批改了什么、门禁强制了什么（注释存在性）vs. 仍由 Code Review 把关什么（逐处覆盖质量）。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本卡覆盖注释门禁脚本、`ci` 接入、中文注释整改与 `SPEC-Repo §13.2` 闭环；门禁只校验注释**存在性**（每文件至少一个 CJK 汉字），不校验注释覆盖质量与正确性，后者仍由 Code Review 把关。本卡不改 DSL / IR / IDL / C API / Core 语义，不改任何代码逻辑或行为。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 路径 | 动作 | 边界 |
|---|---|---|
| `scripts/quality/check-source-comments.mjs` | 新增门禁脚本 | 校验纳管源 / 模板每文件至少一个 CJK 汉字，缺失即 Fail-Fast |
| `package.json` | 新增 `check:source-comments` 并纳入 `ci` | 仅接线，不改其它脚本语义 |
| `generator/templates/**.ejs`（13 个，受保护目录） | 补两层中文注释 | 模板自身 `<%# %>` + 渲染进产物的中文注释行；不改渲染逻辑与产物结构 |
| `scripts/**.mjs`（7 个手写源） | 补实质性中文注释 | 含 `cpp/runtime/ofsn_status_crypto_errors.inc` 经模板重生成；仅加注释 |
| `tests/**.mjs`（2 个手写源） | 补实质性中文注释 | 仅加注释 |
| `cpp/runtime/*`、`cpp/core/crypto/*`、`cpp/c_api/ofsn_crypto.h`、`packages/ofsl-runtime/src/*` | 中文注释整改 | 前序已落盘 + 本批补齐；仅加注释 |
| `docs/architecture/SPEC-Repo.md` | §13.2 门禁闭环（升 version 1.4） | 新增「门禁强制」条目，`policy`/`feature` 补强制语与 doc→code 绑定 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] 新增 `scripts/quality/check-source-comments.mjs`：对纳管源 / 模板（`cpp/core`、`cpp/runtime`、`cpp/pal`、`packages/ofsl-runtime/src`、`scripts`、`generator/src`、`generator/templates`、`tests`）逐文件校验「至少含一个 CJK 汉字」，缺失即 Fail-Fast 列出违规文件。
- [x] `package.json` 新增脚本 `check:source-comments` 并接入 `npm run ci`，使注释存在性进入提交前自检门禁。
- [x] 为 13 个 `generator/templates/**.ejs` 补两层中文注释：模板自身 `<%# %>` 注释 + 渲染进产物的中文注释行，保证产物源码也满足门禁。
- [x] 为 7 个 `scripts/**.mjs` 手写源补实质性中文注释（含 `cpp/runtime/ofsn_status_crypto_errors.inc` 经模板重生成），为 2 个 `tests/**.mjs` 手写源补注释。
- [x] 补齐 `cpp/runtime/*`、`cpp/core/crypto/*`、`cpp/c_api/ofsn_crypto.h`、`packages/ofsl-runtime/src/*` 的中文注释整改（含前序已落盘部分）。
- [x] `SPEC-Repo §13.2` 闭环：新增「门禁强制」条目、`policy/source-comments-cjk` 补门禁强制语、`feature/source-comments` 由 `doc` 升级为 `code` 并绑定门禁脚本，升 version 1.4。
- [x] 验收：`node scripts/quality/check-source-comments.mjs` 绿；`npm run ci` 全绿（含 `test:crypto-wasm` 真 emcc 编译）；改动均为仅加注释，未触碰代码逻辑 / 行为，生成产物 `--check` 可重复。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| 门禁脚本 | 注释存在性校验落地并接入 `ci` | 已完成 | `scripts/quality/check-source-comments.mjs`、`package.json` |
| 模板整改 | 13 个 EJS 模板两层中文注释 | 已完成 | `generator/templates/**.ejs` |
| 手写源整改 | scripts / tests / cpp / runtime 中文注释 | 已完成 | `scripts/*`、`tests/*`、`cpp/**`、`packages/ofsl-runtime/src/*` |
| SPEC 闭环 | §13.2 规范 ↔ 门禁绑定 | 已完成 | `docs/architecture/SPEC-Repo.md`（v1.4） |
| 验收 | 本地门禁全绿 | 已完成 | `check-source-comments` / `npm run ci` 输出 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解 |
|---|---|
| 门禁只校验注释存在性，可能放过低质量 / 占位注释 | 明确声明覆盖质量由 Code Review 把关，门禁仅作存在性硬信号 |
| 渲染进产物的中文注释行可能随模板演进失同步 | 产物源码同样进入门禁纳管目录，缺失即 Fail-Fast |
| 「仅加注释」误伤代码逻辑 | 改动限定为注释行；生成产物 `--check` 可重复，行为不变 |
| 纳管目录清单与实际源码布局漂移 | 目录清单集中在脚本内，新增源码目录须同步纳管 |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/source-comments-gate-script: done: 新增注释存在性门禁脚本并校验纳管源 / 模板每文件至少一个 CJK 汉字; type=code; files=scripts/quality/check-source-comments.mjs; tests=scripts/quality/check-source-comments.mjs
- feature/source-comments-gate-ci: done: `check:source-comments` 接入 `npm run ci` 提交前门禁; type=config; files=package.json; tests=scripts/quality/check-source-comments.mjs
- feature/template-cjk-comments: done: 13 个 EJS 模板补两层中文注释（模板自身 + 渲染产物）; type=code; files=generator/templates; tests=scripts/quality/check-source-comments.mjs
- feature/source-cjk-comments: done: scripts / tests / cpp / runtime / ofsl-runtime 手写源中文注释整改; type=code; files=scripts,tests,cpp/runtime,cpp/core/crypto,packages/ofsl-runtime/src; tests=scripts/quality/check-source-comments.mjs
- feature/spec-repo-gate-binding: done: `SPEC-Repo §13.2` 闭合规范与门禁绑定并升 version 1.4; type=doc; files=docs/architecture/SPEC-Repo.md; tests=docs/architecture/SPEC-Repo.md

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/source-comments-presence-gate: 纳管源 / 模板每文件 MUST 至少含一个 CJK 汉字，缺失则 `check-source-comments.mjs` Fail-Fast; bind=feature/source-comments-gate-script,feature/source-cjk-comments,feature/template-cjk-comments
- policy/gate-in-ci: 注释存在性校验 MUST 经 `check:source-comments` 纳入 `npm run ci`，不得仅留独立脚本; bind=feature/source-comments-gate-ci
- policy/template-two-layer-comment: 模板 MUST 同时含自身 `<%# %>` 中文注释与渲染进产物的中文注释行，使产物源码亦满足门禁; bind=feature/template-cjk-comments
- policy/comments-only-no-behavior-change: 本批改动 MUST 仅限注释，不得触碰代码逻辑 / 行为，生成产物 `--check` 须可重复; bind=feature/source-cjk-comments,feature/template-cjk-comments
- policy/spec-gate-binding: `SPEC-Repo §13.2` MUST 显式绑定门禁脚本，将「中文优先」从文档自觉升级为可 CI 阻断信号; bind=feature/spec-repo-gate-binding

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/aiaudit-audit-cleared: pass: `aiaudit audit` 在本卡纳入变更集后，`change-size-requires-plan` 与 `protected-changes` 失败项清零; covers=policy/spec-gate-binding; reviewed=Claude; datetime=2026-06-21T10:30:00+08:00
- test/npm-ci-green: pass: `npm run ci` exit 0，含 `test:crypto-wasm` 真 emcc 编译，全绿; covers=policy/gate-in-ci,policy/comments-only-no-behavior-change; reviewed=Claude; datetime=2026-06-21T10:25:00+08:00
- test/source-comments-gate-green: pass: `node scripts/quality/check-source-comments.mjs` 绿，纳管源 / 模板均含 CJK 汉字; covers=policy/source-comments-presence-gate,policy/template-two-layer-comment; reviewed=Claude; datetime=2026-06-21T10:20:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本卡处于注释门禁落地与整改批次完成、待提交收口阶段。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

目标是让 `SPEC-Repo §13.2` 注释存在性由 `check-source-comments.mjs` 经 `npm run ci` 可 CI 阻断地强制，并让本批 37 文件改动在 `aiaudit audit` 下有合规方案文档依据。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成门禁脚本、`ci` 接入、13 个模板两层注释、scripts / tests / cpp / runtime 手写源整改与 `SPEC-Repo §13.2` 闭环；本地 `check-source-comments` 与 `npm run ci` 全绿。待处理为收口本地提交；注释逐处覆盖质量持续由 Code Review 把关，不在门禁强制面内。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0 | 2026-06-21 | 新建源码注释语言门禁落地执行卡：记录 `check-source-comments.mjs` 门禁 + `ci` 接入、13 个 EJS 模板与 scripts / tests / cpp / runtime 中文注释整改、`SPEC-Repo §13.2` 门禁闭环（v1.4），并作为本批 37 文件跨 6 顶层目录、触碰受保护 `generator/` 改动的方案文档。
