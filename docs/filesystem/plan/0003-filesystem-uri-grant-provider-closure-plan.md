---
id: ofsl-filesystem-uri-grant-provider-closure-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: filesystem
version: "1.6"
datetime: "2026-08-02T02:37:04+08:00"
---

# title [filesystem URI/grant 与 Provider 闭环计划]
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

[docs/filesystem/plan/0001-filesystem-overview.md](./0001-filesystem-overview.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

在 Plan 0002 baseline 之后，先闭合 `FileSystemUri` canonicalization、scheme/grant scope 和真实宿主 Provider 前置验收。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Plan 0002 已完成 `filesystem` 首批 baseline：契约源、生成链、C++ Core in-memory fake Provider、初始 SDK target、matrix 和包交付均已有本地证据。但 `docs/filesystem/plan/0001-filesystem-overview.md` 仍明确保留真实宿主 Provider、完整 grant 对象生命周期、URI canonicalization、消费者集成和 release gate 等未完成项。本计划承接 Plan 0002，只处理进入真实 Provider 前必须先稳定的 URI / grant 安全闭环。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 `filesystem` owner、Runtime / PAL、C++ Core、Generator / SDK、matrix 测试和验收代理。读者需要从本文获得下一批可派工边界、禁止越界事项和每个 feature 的真实证据要求。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文覆盖 `FileSystemUri` canonicalization、scheme scope、grant scope、Core/Provider 边界和最小真实宿主 Provider smoke。本文不开放 symlink、hard link、permission bits、递归删除、跨仓消费者接入或 release-ready；这些能力仍需独立扩展卡或 release 证据包。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 文件或模块 | 变更 |
|---|---|
| `docs/filesystem/plan/0003-filesystem-uri-grant-provider-closure-plan.md` | 记录 URI / grant / Provider 闭环执行计划和验收记录 |
| `tests/modules/filesystem/vectors/path-model.json` | 增加 canonicalization RED：percent encoding、大小写、`.` / `..`、重复分隔符、空 path、尾部分隔符和保留名 |
| `tests/modules/filesystem/vectors/permission.json` | 增加 scheme scope、grant root、grant mode、grant expiry 和 appfile readonly 负例 |
| `cpp/core/filesystem/**` | 抽出受控 URI 解析与 grant-aware Provider 前置逻辑，保持 Core 单一语义 |
| `tests/filesystem/native/**`、`tests/modules/filesystem/check-matrix.mjs` | 扩展 `wasm` / `node` / `cpp` 同向量验收，禁止 test-only mock 绕过 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] Phase 0：先补 URI / grant 负例向量，并确认旧 baseline 在关键新向量下 RED。
- [x] Phase 1：实现 `FileSystemUri` canonicalization，固定 percent encoding、scheme 大小写、`.` / `..`、重复分隔符、空 path、尾部分隔符和平台保留名处理。
- [x] Phase 2：实现 scheme/grant scope evaluator，覆盖 API scope、scheme scope、grant root、grant mode 和 expiry 的一致拒绝语义。
- [x] Phase 3：引入最小真实宿主 Provider smoke，仅在受控测试根内映射 `osfile://` grant，不读取任意全局路径。
- [x] Phase 4：跑通 focused filesystem matrix、compiler/generator deterministic check，并回写本文和总览状态。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| M0 | 计划准入 | 当前批次 | Plan 0003 active + 单独提交 |
| M1 | RED 向量 | done | path-model / permission 新负例 |
| M2 | URI / grant 实现 | done | Core parser / evaluator + 三路径 matrix |
| M3 | Provider 前置 | done | 受控测试根真实宿主 Provider smoke |
| M4 | 验收回写 | done | acceptanceRecords + AIAudit |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解策略 |
|---|---|
| URI parser 成为安全关键路径 | 先写 RED 向量覆盖编码、大小写、`.`、`..`、重复分隔符、空 path、尾部分隔符和保留名，再实现 canonicalizer |
| grant evaluator 与 `attributes.requires` 混成两套权限 | API scope 仍由生成 wrapper 检查；scheme/grant 只在 Provider 前置层检查，不新增 DSL 私有字段 |
| 真实宿主 Provider 越权访问工作区或用户路径 | Provider smoke 只允许项目 `temp/**` 下受控测试根，路径必须由 grant root 映射，禁止直通 `file://`、盘符和 UNC |
| 跨平台行为不一致 | 同一向量必须在 `wasm` / `node` / `cpp` 三路径观察到一致错误码和返回形态 |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/red-first-uri-grant: URI / grant 行为变更 MUST 先补会在旧 baseline 下失败的 RED 向量; bind=feature/uri-grant-red
- policy/canonical-uri-fixed: `FileSystemUri` canonicalization MUST 固定 percent encoding、scheme 大小写、`.` / `..`、重复分隔符、空 path、尾部分隔符和平台保留名处理; bind=feature/uri-canonicalizer,feature/matrix-expanded
- policy/scheme-grant-layered: 文件操作 MUST 同时满足 API scope、scheme scope 和 grant scope，单一 `filesystem.read` 不得代表全宿主文件系统读权限; bind=feature/grant-evaluator,feature/matrix-expanded
- policy/provider-controlled-root: 真实宿主 Provider smoke MUST 只映射显式 grant root 到项目 `temp/**` 测试根，禁止读取任意宿主路径; bind=feature/provider-smoke
- policy/no-symlink-permission-bits: 本计划 MUST NOT 开放 symlink、hard link、permission bits 或递归删除; bind=feature/plan-boundary
- policy/same-vector-all-lanes: 新增向量 MUST 覆盖 `wasm` / `node` / `cpp` 三路径，并验证错误码与可观察行为一致; bind=feature/matrix-expanded

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/plan-boundary: done: 创建 Plan 0003 并限定下一批只做 URI / grant / Provider 前置，不开放 symlink、permission bits 或 release-ready; type=doc; files=docs/filesystem/plan/0003-filesystem-uri-grant-provider-closure-plan.md; tests=docs/filesystem/plan/0003-filesystem-uri-grant-provider-closure-plan.md
- feature/uri-grant-red: done: 新增 URI canonicalization 与 grant scope RED 向量，并实证旧 baseline 在关键向量下失败; type=config; files=tests/modules/filesystem/vectors/path-model.json,tests/modules/filesystem/vectors/permission.json; tests=tests/modules/filesystem/check-matrix.mjs
- feature/uri-canonicalizer: done: 实现受控 `FileSystemUri` parser / canonicalizer; type=code; files=cpp/core/filesystem; tests=tests/modules/filesystem/check-matrix.mjs
- feature/grant-evaluator: done: 实现 scheme/grant scope evaluator，覆盖 grant root、mode、expiry 与 scheme scope; type=code; files=generator/templates/cpp_core/c_api_glue.ejs,scripts/generator/lib/emit-context.mjs,tests/framework/filesystem-permission-context.mjs,tests/filesystem/native; tests=tests/modules/filesystem/check-matrix.mjs
- feature/provider-smoke: done: 在受控测试根内接入最小真实宿主 Provider smoke，并覆盖非 temp root、host path 片段、link escape、目录 stat/list、grant mode 和未知 grant 负例; type=code; files=cpp/core/filesystem,tests/framework/filesystem-provider-root.mjs,tests/framework/adapters; tests=tests/modules/filesystem/check-matrix.mjs
- feature/matrix-expanded: done: 同一 URI / grant 向量在 `wasm` / `node` / `cpp` 三路径一致通过; type=config; files=tests/modules/filesystem/vectors,tests/framework/adapters; tests=tests/modules/filesystem/check-matrix.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### providerEvidence [Provider 证据]

- test/provider-smoke-hardened: pass: `node tests/modules/filesystem/check-matrix.mjs --suite=provider` 通过，21 个 `node` / `cpp` 子测试覆盖正向读写和非 temp root、host path 片段、link escape、目录 stat/list、grant mode、未知 grant 负例; covers=policy/provider-controlled-root,policy/same-vector-all-lanes; tests=tests/modules/filesystem/check-matrix.mjs; reviewed=codex; datetime=2026-07-29T15:34:32+08:00
- test/filesystem-matrix-provider: pass: `node tests/modules/filesystem/check-matrix.mjs` 通过，87 个子测试全部 pass; covers=policy/provider-controlled-root,policy/canonical-uri-fixed,policy/scheme-grant-layered,policy/same-vector-all-lanes; tests=tests/modules/filesystem/check-matrix.mjs; reviewed=codex; datetime=2026-07-29T15:34:32+08:00
### uriGrantEvidence [URI 与 grant 证据]

- test/tooling-focused: pass: `node scripts/generator/generate-from-idl.mjs --check --all-modules`、`node scripts/generator/check-template-contracts.mjs`、`node scripts/quality/check-source-comments.mjs`、`node scripts/quality/check-sdk-target-registry.mjs`、`node scripts/compiler/compile-dsl.mjs --check --all-modules`、`npm run validate:schema` 与 `node scripts/quality/check-error-registry.mjs` 退出码均为 0; covers=policy/same-vector-all-lanes; reviewed=codex; datetime=2026-07-29T14:39:18+08:00
- test/filesystem-matrix: pass: `node tests/modules/filesystem/check-matrix.mjs` 通过，66 个 `wasm` / `node` / `cpp` 子测试全部 pass; covers=policy/canonical-uri-fixed,policy/scheme-grant-layered,policy/same-vector-all-lanes; tests=tests/modules/filesystem/check-matrix.mjs; reviewed=codex; datetime=2026-07-29T14:39:18+08:00
- test/build-artifacts: pass: `node scripts/generator/generate-from-idl.mjs --all-modules`、`node scripts/wasm/build-module-wasm.mjs --module filesystem` 与 `node scripts/native/build-module-native.mjs --module filesystem --force` 均退出码 0；Native 构建按既有策略跳过不可用 JNI 并重建 Node addon; covers=policy/same-vector-all-lanes; reviewed=codex; datetime=2026-07-29T14:39:18+08:00
- test/uri-grant-red: pass: 旧 baseline 已在 `permission-missing-scheme-datafile`、`permission-missing-grant-root-read`、`permission-grant-mode-write-denied` 与 `path-dot-segment-rejected` 下失败；新增 URI / grant 向量最终全部进入 matrix; covers=policy/red-first-uri-grant,policy/canonical-uri-fixed,policy/scheme-grant-layered; reviewed=codex; datetime=2026-07-29T14:39:18+08:00
### planEvidence [计划证据]

- test/plan-created: pass: Plan 0003 已创建为 active，明确 Plan 0002 baseline 之后的下一批 URI / grant / Provider 前置边界; covers=policy/no-symlink-permission-bits; reviewed=codex; datetime=2026-07-29T14:15:25+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active；URI canonicalization、scheme/grant evaluator、受控 Provider、完整 matrix、Runtime grant 生命周期、Provider release-profile 与 release gate 均已有当前证据。本计划仍不声明 symlink API、permission bits 或目录递归。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持 URI / grant / Provider smoke 证据作为 filesystem release 闭环的输入；本计划不扩大到 symlink API、permission bits 或目录递归。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成 URI canonicalization、scheme/grant scope evaluator、受控测试根 `osfile://provider-smoke` Provider smoke、fail-closed 负例、完整 matrix、消费者集成与 release gate；symlink API、permission bits 与目录递归仍不在当前 scope。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.6 | 2026-08-02 | 同步当前 filesystem release report 与 Plan 0004 状态收口。
- 1.5 | 2026-07-29 | 同步 Plan 0004 已关闭消费者集成、Provider release-profile 与 release gate。
- 1.4 | 2026-07-29 | 增加 Provider link escape 负例并完成 87 项 filesystem matrix 验收。
- 1.3 | 2026-07-29 | 增加 Provider fail-closed 负例并完成 83 项 filesystem matrix 验收。
- 1.2 | 2026-07-29 | 完成受控测试根真实宿主 Provider smoke 与 72 项 filesystem matrix 验收。
- 1.1 | 2026-07-29 | 完成 URI canonicalization、scheme/grant evaluator 与三路径 filesystem matrix 验收记录。
- 1.0 | 2026-07-29 | 创建 URI / grant / Provider 前置闭环计划，限定下一批实现范围。
