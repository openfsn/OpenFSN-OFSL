---
id: ofsl-sdk-canonical-surface-generator-migration
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: _tooling
version: "0.3"
datetime: "2026-06-28T21:45:00+08:00"
---

# title [SDK canonical surface Generator 迁移方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**版本**：V0.3
**地位**：工具链开发迁移方案；不是架构 SSOT，不替代 `docs/architecture/*`。
**适用范围**：把 SDK canonical surface 命名从规则文档落到 Generator、SDK delivery、测试与外部 smoke，并登记新增文档必须归入 `docs/<scope>/<type>/...` 的目录规则。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 目的、背景、目标读者、范围与边界 |
| `scope` | 允许改动面、禁止改动面与目录规则边界 |
| `implementationPlan` | 分阶段迁移 Generator / registry / delivery / tests |
| `timeline` | 阶段交付物 |
| `risks` | 主要风险与缓解策略 |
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

本文把 OpenFSN canonical SDK 命名规则转换为后续实现计划：`OFSL<Module>Sdk` 必须迁移为来自 IDL / registry 明确声明的 `<SdkSurface>`，并通过 Generator、SDK delivery、矩阵测试和 smoke 证明确实生效。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

规则文档已要求公开 SDK 文件名 / 类名 / 类型名使用 OpenFSN PascalCase，缩写段全大写；但当前实现和测试仍可搜索到 `OFSLCryptoSdk`。本方案先固定边界和 gate，再进入代码迁移。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是后续执行 Generator 迁移的 AI 协作代理、维护者和审查者。读者需据此判断可改目录、开发顺序、验收命令和禁止声明。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文覆盖工具链实现迁移和文档目录规则同步；不新增 H1-H5 / P1-P15，不新增 SDK target，不直接修改 `dist/**` 生成产物，不把旧名兼容层伪装为 canonical 名。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 类别 | 路径 | 动作 |
|---|---|---|
| 方案文档 | `docs/_tooling/plan/0002-sdk-canonical-surface-generator-migration.md` | 建立迁移执行契约 |
| 目录规则 | `docs/architecture/SPEC-Repo.md`、`docs/development/README.md` | 同步“新增文档归入 `docs/<scope>/...`”与旧入口迁移说明 |
| Generator | `generator/templates/**`、`generator/src/idlc-schema-map.json` | 产物路径 / 类名改用 `<SdkSurface>` |
| registry / schema | `ofsl/registry/**`、`ofsl/schema/**` | 仅在需要机器可读 surface 来源时更新 |
| delivery | `scripts/sdk/**`、`scripts/release/**` | SDK materialize / pack / coverage 路径改用 canonical surface |
| tests | `tests/**` | 更新旧名断言、导入、native/browser/matrix smoke |

禁止改动面：`dist/**`、`output/**`、`artifacts/**`、`ofsl/ir/**`、`ofsl/idl/**` 的手工语义修复。新增文档必须进入 `docs/<scope>/<type>/...`；旧 `docs/development/**` 只登记迁移，不在本方案内批量搬迁。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

| 阶段 | 工作包 | 验收 |
|---|---|---|
| WP0 | 同步 `docs/<scope>/<type>` 目录规则到 repo 治理文档 | `SPEC-Repo.md` 记录规则，旧目录迁移状态不伪装完成 |
| WP1 | 限定搜索旧名和 `<SdkSurface>` 映射点 | 搜索排除依赖 / 产物目录，形成真实改动清单 |
| WP2 | 失败测试先行 | 未改模板前相关测试能暴露旧命名 |
| WP3 | 迁移 Generator 模板与 `idlc-schema-map` | 生成路径和公开类名均来自 `<SdkSurface>` |
| WP4 | 迁移 SDK delivery / release 脚本 | materialize / pack / coverage 不再引用旧名 |
| WP5 | 迁移 native / browser / matrix smoke | crypto 模板模块同一向量通过 |
| WP6 | 跑匹配 gate 并记录边界 | 通过 / 失败 / 环境阻塞 / 既有债务分开记录 |

建议 gate：`git diff --check`、`npm run validate:schema`、`npm run check:generator-template-contracts`、`npm run check:sdk-target-registry`、`node tests/crypto/check-crypto-mvp.mjs`、`node tests/crypto/check-crypto-wasm.mjs`、`npm run ci`、`aiaudit audit`。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| P0 | 开发方案可审计 | 当前批次 | 本文档 |
| P1 | 目录规则同步 | 下一批次 | `SPEC-Repo.md` 与开发入口桥接更新 |
| P2 | Generator 命名迁移 | P1 后 | 模板、schema / registry 映射、测试更新 |
| P3 | SDK delivery 与 smoke 闭环 | P2 后 | delivery 脚本、外部 smoke、矩阵测试证据 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解 |
|---|---|
| `<SdkSurface>` 来源不在机器可读数据中 | 先补 schema / registry，再改模板；禁止模板猜测 |
| 旧名兼容需求与 canonical 名冲突 | 兼容 alias 另开 RFC 或迁移策略，不作为 canonical 完成项 |
| 旧 `docs/development/**` 链接太多 | 单独建立迁移批次，跑链接与 AIAudit，不在本方案内批量搬迁 |
| smoke 只覆盖 `crypto` | 本方案只证明模板模块；新增模块须在对应 `docs/<module>/...` 执行卡补证据 |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/plan-card: done: 创建 SDK canonical surface Generator 迁移方案并通过 changed-set AIAudit; type=doc; files=docs/_tooling/plan/0002-sdk-canonical-surface-generator-migration.md; tests=docs/_tooling/plan/0002-sdk-canonical-surface-generator-migration.md
- feature/docs-scope-rule: done: 同步新增文档必须进入 `docs/<scope>/<type>/...` 的目录规则，并标记旧 `docs/development/**` 为历史入口 / 迁移桥接; type=doc; files=docs/architecture/SPEC-Repo.md,docs/development/README.md; tests=docs/architecture/SPEC-Repo.md,docs/development/README.md
- feature/generator-surface: done: Generator 模板、输出路径和公开类名已改用 registry 声明的 `<SdkSurface>`，并以 `Crypto` 作为 crypto canonical surface; type=code; files=ofsl/registry/modules.json,ofsl/schema/modules.v1.schema.json,scripts/generator/load-sdk-targets.mjs,scripts/generator/generate-from-idl.mjs,generator/src/idlc-schema-map.json,generator/templates; tests=scripts/generator/check-template-contracts.mjs,scripts/quality/check-sdk-target-registry.mjs,tests/crypto/check-crypto-mvp.mjs
- feature/sdk-delivery-surface: done: SDK delivery / release / native / browser / matrix smoke 已改用 canonical surface，包内 WASM glue 改为 `crypto.wasm.js` 以避免 Windows 大小写碰撞; type=code; files=scripts/sdk,scripts/release,scripts/native,CMakeLists.txt,cmake,tests,examples/offline-smoke; tests=tests/browser/check-crypto-wasm-chromium.mjs,tests/build/check-independent-install.mjs,tests/modules/crypto/check-matrix.mjs,examples/offline-smoke/scripts/verify-offline.mjs

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/docs-under-scope: 新增文档必须放在 `docs/<scope>/<type>/...`，旧 `docs/development/**` 迁移不得未验证即宣称完成; bind=feature/docs-scope-rule,feature/plan-card
- policy/surface-explicit-source: `<SdkSurface>` 必须来自 IDL / registry 明确声明或规范化映射，Generator 禁止从 `.ofsl.ts` 或文件名猜测; bind=feature/generator-surface
- policy/no-generated-edits: 禁止直接编辑 `dist/**`、`output/**`、`artifacts/**` 修复 SDK 命名; bind=feature/generator-surface,feature/sdk-delivery-surface
- policy/evidence-before-done: 未跑匹配 gate 前不得宣称实现迁移完成; bind=feature/generator-surface,feature/sdk-delivery-surface

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/sdk-canonical-surface-closeout: pass: WP1-WP6 已完成；旧名搜索仅剩测试负断言，Generator / registry / delivery / release / native / browser / matrix 均改用 `Crypto` canonical surface；`npm run ci` 通过 profile=full，`npm run pack:sdk` 通过并产出 win32-x64 与 linux-x64 Node prebuild; covers=policy/surface-explicit-source,policy/no-generated-edits,policy/evidence-before-done; reviewed=Codex; datetime=2026-06-28T23:40:00+08:00
- test/sdk-package-delivery-smoke: pass: `openfsn-ofsl-crypto-0.1.0.tgz` 包含 `Crypto.js` 与 `crypto.wasm.js`，browser smoke、独立安装 smoke、临时外部布局 `verify-offline.mjs` 均通过; covers=policy/no-generated-edits,policy/evidence-before-done; reviewed=Codex; datetime=2026-06-28T23:39:00+08:00
- test/docs-scope-rule-audit: pass: WP0 已同步 `docs/<scope>/<type>/...` 目录规则到 `SPEC-Repo.md` 与 `docs/development/README.md`；旧 `docs/development/**` 仅标记为历史入口 / 迁移桥接，不宣称已完成搬迁; covers=policy/docs-under-scope; reviewed=Codex; datetime=2026-06-28T22:05:00+08:00
- test/plan-card-audit: pass: 本方案创建后 `git diff --check`、`npm run validate:schema` 与 `aiaudit audit` 均通过；AIAudit 报告 Document Gate 通过且模板绑定为 PlanV1; covers=policy/docs-under-scope,policy/evidence-before-done; reviewed=Codex; datetime=2026-06-28T21:50:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active 状态；当前已完成 WP0-WP6，SDK canonical surface 迁移已进入本地验收通过状态。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是保持 `Crypto` canonical surface 作为 Generator / delivery / smoke 的唯一公开面，并在后续新增模块时复用 `modules.json.sdkSurface` 机制。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成：创建方案并按 AIAudit 路径规则落入 `docs/_tooling/plan/`；WP0 已把新增文档必须进入 `docs/<scope>/<type>/...` 的规则同步到 repo 治理文档；WP1-WP6 已完成 Generator / delivery / release / native / browser / matrix 迁移与全量验收。仍不在本方案内处理：旧 `docs/development/**` 批量搬迁。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.3 | 2026-06-28 | 完成 WP1-WP6：SDK canonical surface 迁移落到 Generator、delivery、release、native/browser/matrix smoke 与打包验收。
- 0.2 | 2026-06-28 | 完成 WP0：同步 `docs/<scope>/<type>/...` 新文档目录规则与旧 `docs/development/**` 历史桥接边界；不涉及 Generator 实现迁移。
- 0.1 | 2026-06-28 | 创建 SDK canonical surface Generator 迁移方案，登记 `docs/<scope>` 文档目录规则与后续实现工作包。
