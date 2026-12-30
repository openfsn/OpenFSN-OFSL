---
id: ofsl-clean-generated-before-generation
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: _tooling
version: "0.2"
datetime: "2026-07-15T18:13:26+08:00"
---

# title [生成前清理生成产物方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**版本**：V0.2
**地位**：工具链清理与打包链实现说明；不是架构 SSOT，不替代 `docs/architecture/*`。
**适用范围**：为 OFSL Generator / WASM / Native / SDK pack 增加可复用的生成产物清理命令，并保证从空生成产物状态可完整重建。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 目的、背景、目标读者、范围与边界 |
| `scope` | 清理命令、自动接入点与禁止清理面 |
| `implementationPlan` | 实施步骤与验证方式 |
| `timeline` | 里程碑 |
| `risks` | 风险与缓解 |
| `featureList` | 可追踪交付项 |
| `structuredRules` | 绑定 feature 的硬约束 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本变化 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/architecture/OFSL-Architecture.md](../../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文记录生成前清理生成产物的工具链约定：维护者可单独运行 `npm run clean:generated`，Generator / WASM / Native / SDK pack 等重建入口在生成前自动清理，避免旧 `dist/**`、`build/cmake/**` 或 `build/native/**` 残留掩盖真实缺口。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

此前仓库没有独立的生成产物清理命令，只有 CMake 构建链内部的局部 `--clean-first`。这会让 `pack:sdk` 等交付链可能依赖旧 `dist` 中残留的 runtime 解析状态，无法证明从空生成产物状态可重建。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 Generator / SDK 打包 / CI 维护者与 AI 协作代理。读者需据此判断哪些目录可由清理命令删除、哪些入口会自动清理，以及验收时应如何证明没有依赖历史产物。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文覆盖生成产物清理命令和打包链重建顺序；不新增 H1-H5 / P1-P15，不改变 IDL / ABI / SDK 公开 API，不把工具链缓存或第三方工具链当作生成产物删除。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 类别 | 路径 | 动作 |
|---|---|---|
| 清理脚本 | `scripts/clean/clean-generated.mjs` | 新增独立生成产物清理命令，支持 `--dry-run` |
| 命令入口 | `package.json` | 新增 `clean:generated`，并让生成 / 构建入口先清理 |
| SDK pack | `scripts/sdk/pack.mjs`、`scripts/sdk/build-sdk.mjs` | pack 前清理，随后完整生成 WASM、镜像源码、编译 SDK、预编译原生包 |
| Delivery | `scripts/sdk/materialize-delivery.mjs` | 避免重复执行生成 / 构建，改为复用 `pack:sdk` |
| 方案文档 | `docs/_tooling/plan/0003-clean-generated-before-generation.md` | 登记实现边界和验收证据 |

禁止清理面：`build/emsdk/**`、`build/cmake-linux/**`、第三方工具链缓存、仓库根目录、仓库外路径、手写源码与受控文档。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

| 阶段 | 工作包 | 验收 |
|---|---|---|
| WP1 | 盘点现有清理命令和脚本 | 确认无独立生成产物清理命令，仅存在 CMake 局部清理 |
| WP2 | 新增 `clean:generated` | `node scripts/clean/clean-generated.mjs --dry-run` 可列出目标，且不包含工具链目录 |
| WP3 | 接入生成前自动清理 | `emit:generator`、`build:wasm`、`build:native`、`build:node`、`pack:sdk` 入口先清理 |
| WP4 | 修复空产物重建缺口 | `pack:sdk` 从清理后状态可生成 WASM、TS SDK、Node prebuild 与离线制品 |
| WP5 | 跑门禁并记录边界 | `npm run ci`、`npm run pack:sdk`、`aiaudit audit` 作为最终证据 |

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| P0 | 确认现状 | 当前批次 | 命令和脚本盘点结论 |
| P1 | 独立清理命令 | 当前批次 | `scripts/clean/clean-generated.mjs` 与 `clean:generated` |
| P2 | 生成链自动清理 | 当前批次 | `package.json` 与 SDK pack 链路更新 |
| P3 | 验收闭合 | 当前批次 | `pack:sdk`、`ci`、AIAudit 证据 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解 |
|---|---|
| 清理范围误删工具链 | 清理脚本只列白名单输出目录，禁止删除整个 `build/` |
| 旧 `dist` 残留掩盖依赖缺口 | `pack:sdk` 默认先清理，并补齐 runtime 编译期解析 |
| materialize 重复构建导致产物漂移 | delivery 物化复用 `pack:sdk`，不再自行重复执行生成和构建 |
| tier-2 工具缺失被误判失败 | Composer / Maven 仍按既有 tier-2 skip 处理，核心 pack 不受阻断 |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/clean-generated-command: done: 新增独立生成产物清理脚本和 `clean:generated` 命令，支持 dry-run 与仓库边界校验; type=code; files=scripts/clean/clean-generated.mjs,package.json; tests=scripts/clean/clean-generated.mjs
- feature/auto-clean-before-generation: done: 生成和构建入口在生成前自动清理，`pack:sdk` 默认从清理后状态重建; type=code; files=package.json,scripts/sdk/pack.mjs; tests=scripts/sdk/pack.mjs
- feature/sdk-pack-clean-rebuild: done: `pack:sdk` 按注册表全模块运行 Generator 与 WASM 构建，并补齐 TS runtime 编译期解析，避免依赖旧 `dist` 残留或只重建 `crypto`; type=code; files=scripts/sdk/pack.mjs,scripts/sdk/build-sdk.mjs,scripts/sdk/materialize-delivery.mjs; tests=scripts/sdk/build-sdk.mjs,scripts/sdk/pack.mjs

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/clean-generated-allowlist: 清理脚本 MUST 只删除显式列出的生成输出目录，MUST NOT 删除整个 `build/` 或 `build/emsdk/**`; bind=feature/clean-generated-command
- policy/rebuild-from-empty-generated: `pack:sdk` MUST 在默认清理后完成 Generator、WASM、SDK build、prebuild 与 pack，不得依赖历史 `dist/**`; bind=feature/auto-clean-before-generation,feature/sdk-pack-clean-rebuild
- policy/no-duplicate-materialize-build: `materialize:sdk` 默认构建 MUST 复用 `pack:sdk`，不得在同一流程重复执行生成和构建; bind=feature/sdk-pack-clean-rebuild

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/sdk-pack-all-modules-rebuild: pass: `npm run emit:generator`、`node scripts/sdk/build-sdk.mjs`、`node scripts/sdk/pack.mjs --skip-prebuild --skip-linux`、`npm run pack:sdk` 与 `node scripts/sdk/materialize-delivery.mjs --skip-build` 均通过；确认 `crypto`、`storage`、`logger`、`language` 生成链与 `dist/sdk` 交付面可从清理后状态重建; covers=policy/rebuild-from-empty-generated,policy/no-duplicate-materialize-build; reviewed=Codex; datetime=2026-07-15T18:13:26+08:00
- test/ci-full: pass: `npm run ci` 通过 profile=full，矩阵 186 项通过；浏览器 Playwright 项按既有规则 skip; covers=policy/rebuild-from-empty-generated; reviewed=Codex; datetime=2026-06-28T19:18:00+08:00
- test/sdk-pack-clean-rebuild: pass: `npm run pack:sdk` 从清理后状态完成，产出 runtime、TS SDK、Node SDK、win32-x64 与 linux-x64 prebuild；Composer / Maven 因本机缺工具按 tier-2 skip; covers=policy/rebuild-from-empty-generated,policy/no-duplicate-materialize-build; reviewed=Codex; datetime=2026-06-28T19:17:00+08:00
- test/clean-dry-run: pass: `node scripts/clean/clean-generated.mjs --dry-run` 仅列出 `dist`、`build/cmake`、`build/native` 等生成输出，未列出 `build/emsdk`; covers=policy/clean-generated-allowlist; reviewed=Codex; datetime=2026-06-28T19:16:00+08:00
- test/generator-source-checks: pass: `npm run check:generator`、`npm run check:source-comments` 与 `git diff --check` 通过，后者仅输出 Git CRLF 提示; covers=policy/clean-generated-allowlist,policy/rebuild-from-empty-generated; reviewed=Codex; datetime=2026-06-28T19:15:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active 状态；生成前清理命令和自动接入已实现，并完成本地全模块重建验收。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是保持生成链可从空生成产物状态重建，后续新增 SDK target 或构建入口时复用同一清理命令，不再依赖历史 `dist/**`。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成：独立清理命令、生成前自动清理、`pack:sdk` 空产物全模块重建缺口修复与全量 CI / SDK pack 验收。待处理：无本方案内阻塞；Composer / Maven 本机缺工具仍沿用既有 tier-2 skip 边界。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.2 | 2026-07-15 | 补充 `pack:sdk` 全模块 Generator / WASM 重建修复与 SDK 打包验收记录。
- 0.1 | 2026-06-28 | 创建生成前清理生成产物方案，登记命令、自动接入点、清理边界与验收证据。
