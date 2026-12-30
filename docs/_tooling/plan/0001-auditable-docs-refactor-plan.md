---
id: ofsl-auditable-docs-refactor
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: _tooling
version: "1.0"
datetime: "2026-06-26T16:00:00+08:00"
---

# title [OFSL 文档可审计化重构方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**版本**：V1.0
**地位**：文档可审计化迁移方案；不是架构 SSOT，不替代 `docs/architecture/*`。
**适用范围**：将 `OpenFSN-OFSL` 的 Markdown 文档迁移为可被 AIAudit CLI/EXE 黑盒审计的受管文档，并记录迁移过程中暴露的 AIAudit 优化项。

---

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 目的、背景、目标读者、范围与边界 |
| `scope` | 允许改动面、禁止改动面、并发边界 |
| `implementationPlan` | 迁移批次、文档分类、gate 与命令 |
| `timeline` | P0-P5 分阶段交付物 |
| `risks` | AIAudit / OFSL 文档迁移风险与缓解 |
| `featureList` | feature 条目，供 AIAudit 识别方案交付面 |
| `structuredRules` | policy 条目，绑定 feature |
| `acceptanceRecords` | test 条目，记录当前验证证据 |
| `currentStatus` | 已完成与未完成事项 |
| `versionHistory` | 本方案版本变化 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/architecture/OFSL-Architecture.md](../../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

AIAudit CLI/EXE 黑盒审计 `OpenFSN-OFSL` 当前工作区时，报告大量 Markdown 缺少顶部 YAML front matter，且 `requireManagedMarkdown: OFF` 导致大量文档未进入 managed gate。当前 OFSL 文档已有架构 SSOT、开发文档入口和执行卡体系，问题不是没有文档，而是文档元数据、模板绑定和受管范围尚未形成可审计闭环。本方案作为本轮文档重构的迁移计划，先解决”可被 AIAudit 解析和识别”，再处理大型文档拆分与 token 成本问题。AIAudit 系统本身的问题只通过 CLI/EXE 黑盒结果记录，不读取或修改 AIAudit 源码。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前黑盒基线显示：`audit --audit-all` 能覆盖 OFSL 工作区，但 `--json` 仍输出人读文本；`report --format json` 能输出结构化 JSON，但无法覆盖同等 `--audit-all` 语义。PowerShell 默认 UTF-8 BOM 还会导致 AIAudit 将首行 `---` 误判为缺失 front matter，因此迁移必须同时控制文件编码。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

读者是 OFSL 维护者与 AI 协作代理。读者需从本文获取迁移批次范围、gate 约束、验收证据与当前进度，以便判断本次文档可审计化改造的完成状态。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文覆盖 `docs/**/*.md` 的 front matter 补齐、模板绑定、受管模式开启与 AIAudit 黑盒发现记录。不修改 OFSL DSL / IR / IDL / Generator / C API / C++ Core / SDK 语义；不新增模块；不修改 AIAudit 源码；不把执行卡写成第二套架构 SSOT。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 类别 | 路径 | 动作 |
|---|---|---|
| 方案文档 | `docs/_tooling/plan/0001-auditable-docs-refactor-plan.md` | 记录迁移方案、约束、gate 和验收证据 |
| Markdown 文档 | `docs/**/*.md` | 补齐 front matter、修复 YAML 可解析性、调整导航链接 |
| AIAudit host 配置 | `.openfsn/aiaudit/AiAudit.config.js` | P3 开启 `requireManagedMarkdown`；`.gitignore` 仅跟踪 host config，继续忽略生成审计工件 |
| 大型 SPEC | `docs/architecture/SPEC-IDL-IR.md`、`docs/architecture/SPEC-Compiler.md` | 后续按索引 + 子文档拆分 |

禁止改动面：`ofsl/ir/**`、`ofsl/idl/**`、`dist/**`、OFSL 架构正文语义、AIAudit 源码。根指令文件 `AGENTS.md` / `CLAUDE.md` 是否纳入受管文档需单独确认。

并发边界：同一 Markdown 文件不得由多个子代理同时写；每批迁移必须声明独占写入面；子代理可独立处理不同目录，但不得修改对方批次文件。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

迁移批次（每批独立可验收）：

| 批次 | 文件范围 | 目标 | 验收 |
|---|---|---|---|
| P0 | 本方案文档 | 建立迁移方案文档 | `template-binding.ok` 通过 |
| P1 | 三类试点各一份 | 验证三类 front matter 和模板地位 | front matter 可解释 |
| P2 | `docs/**/*.md` | 全量补 front matter | 无 missing-front-matter |
| P3 | host config | 开启 `requireManagedMarkdown` | `config explain` 显示开启 |
| P4 | 大型 SPEC | 拆分为索引 + 子文档 | 链接可用；strict report 通过 |
| P5 | 架构主文档 | 补强双层导航 | H1-H5 / P1-P15 语义不变 |
| P6 | host config + 6 张执行卡 | 恢复严格门禁 + 执行卡强模板 | strict ON；6 卡 audit 通过 |

文档分类与模板要求：

| 类别 | 路径 | 模板 |
|---|---|---|
| 架构 SSOT | `docs/architecture/OFSL-Architecture.md`、`SPEC-*`、`META-*` | 必须声明 SSOT / spec / meta 地位 |
| 导航 | `docs/README.md`、`docs/development/README.md` | 只做路径路由 |
| 执行卡 | `docs/development/modules/**/*.md` | 含固定依赖断言、gate、缺口 |
| RFC | `docs/rfc/**/*.md` | front matter YAML 可解析；状态不伪装 |

Gate：`npm run ci` → exit 0；`aiaudit audit` → 失败：无。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| P0 | 迁移方案卡通过基础解析 | 当前批次 | `docs/_tooling/plan/0001-auditable-docs-refactor-plan.md` |
| P1 | 三类文档试点 | 下一批次 | 导航 / SPEC / 执行卡各一份可审计样板 |
| P2 | 全量受管外壳 | 当前批次 | `docs/**/*.md` 统一具备 AIAudit 可解析 front matter 与 `UniversalV1` 槽位外壳 |
| P3 | managed gate 收紧 | front matter 稳定后 | `.openfsn/aiaudit/AiAudit.config.js` 配置决策 |
| P4 | 大型 SPEC 拆分 | managed gate 稳定后 | 索引 + 子文档结构 |
| P5 | SSOT 入口路由补强 | P4 后 | `OFSL-Architecture.md` / `OFSL-Core.md` 指向子文档的双层导航 |
| P6 | 严格门禁恢复 + 执行卡强模板 | 2026-06-06 完成 | host config 显式 strict 配置；6 张 `PlanV1` 执行卡 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解 |
|---|---|
| PowerShell 写入 UTF-8 BOM 导致 AIAudit 误判缺 front matter | 所有新增 / 重写 Markdown 使用 UTF-8 without BOM，并用首字节 `2D 2D 2D` 验证 |
| AIAudit 已知模板不包含 OFSL 执行卡模板 | 迁移方案先绑定 `PlanV1`；是否新增专用执行卡模板作为 AIAudit 优化项记录 |
| 大规模补 front matter 引入 SSOT 语义漂移 | P1 试点后再批量迁移；正文语义改动另建方案 |
| `requireManagedMarkdown` 过早开启导致全仓失败 | P2 全量元数据通过后已开启；`config explain` 已验证配置生效，host config 进入受信基线后 strict report 已复跑通过；后续有 Markdown 变更时仍需复验 changed set |
| `.openfsn/` 整体忽略导致 P3 配置无法提交 | `.gitignore` 仅放行 `.openfsn/aiaudit/AiAudit.config.js`，继续忽略 trust-loop / 模板缓存 / 报告工件 |
| AIAudit JSON 与全量审计入口割裂 | 记录为 AIAudit P0 优化项，不在 OFSL 文档侧绕过 |
| AIAudit 本地模板缓存含 legacy 模板导致 EXE 加载失败 | 记录为 AIAudit 黑盒问题；OFSL 本轮只清理未跟踪 `.openfsn/aiaudit` 生成缓存，不读取或修改 AIAudit 源码 |
| RFC 顶部受管状态被误读为 RFC 生命周期 | RFC 正文和 `currentStatus` 必须保留原 `Draft` / template 语义，不把草案伪装为 accepted |
| 宿主默认层演进导致项目策略静默失效（P3 的 strict gate 在 host config 清空后退化为 OFF 且无警告） | 关键策略必须在 `.openfsn/aiaudit/AiAudit.config.js` 显式声明，不依赖宿主默认层；P6 已显式恢复并记录为 AIAudit 系统侧优化项 |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/p0-plan-card: done: 创建 OFSL 文档可审计化迁移方案并绑定 PlanV1 模板; type=doc; files=docs/_tooling/plan/0001-auditable-docs-refactor-plan.md; tests=package.json,.openfsn/aiaudit
- feature/p1-frontmatter-pilot: done: 三类文件试点 front matter 与模板绑定; type=doc; files=docs/README.md,docs/architecture/SPEC-Modules.md,docs/_tooling/plan/0001-auditable-docs-refactor-plan.md; tests=docs/README.md
- feature/p2-frontmatter-all-docs: done: 全量补齐 docs 下 Markdown 元数据，修复 RFC YAML 解析失败; type=doc; files=docs/README.md,docs/architecture/OFSL-Architecture.md,docs/development/README.md; tests=docs/README.md
- feature/p3-managed-markdown: done: 启用受管 Markdown 严格模式，放行 AIAudit host config 进入版本管理; type=config; files=.openfsn/aiaudit/AiAudit.config.js,.gitignore; tests=.openfsn/aiaudit
- feature/p4-spec-split: done: 拆分大型 SPEC 为入口索引加子文档，降低 token 消耗; type=doc; files=docs/architecture/SPEC-IDL-IR.md,docs/architecture/SPEC-Compiler.md,docs/architecture/spec-idl-ir/types.md,docs/architecture/spec-compiler/pass-chain.md; tests=package.json
- feature/p5-navigation-links: done: 在架构主入口与 Core 文档补充大型 SPEC 双层导航，保持原 SSOT 语义; type=doc; files=docs/architecture/OFSL-Architecture.md,docs/architecture/OFSL-Core.md; tests=package.json
- feature/p6-strict-gate-restore: done: host config 显式恢复 `requireManagedMarkdown=true` 并声明项目规则，修复严格门禁静默退化; type=config; files=.openfsn/aiaudit/AiAudit.config.js; tests=.openfsn/aiaudit
- feature/p6-execution-cards-planv1: done: 6 张模块执行卡升级为 PlanV1 强模板，新增 feature / policy / test 条目; type=doc; files=docs/crypto/plan/0003-crypto-overview.md,docs/development/modules/storage/index.md,docs/development/modules/network/index.md,docs/development/modules/platform/index.md; tests=package.json
- feature/aiaudit-blackbox-feedback: done: AIAudit 黑盒问题移交独立报告（F-01~F-09）; type=doc; files=docs/feedback/AIAudit-Blackbox-Feedback.md; tests=.openfsn/aiaudit

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/use-cli-only: 只使用 `dist/bin/aiaudit-win-x64.exe` 黑盒验证，不读取或修改 AIAudit 源码; bind=feature/p0-plan-card,feature/aiaudit-blackbox-feedback
- policy/no-ssot-drift: 迁移文档不得新增 H1-H5 / P1-P15，不得替代 `docs/architecture/*`; bind=feature/p1-frontmatter-pilot,feature/p2-frontmatter-all-docs,feature/p4-spec-split,feature/p5-navigation-links
- policy/no-generated-edits: 本方案不得手工修改 `ofsl/ir/**`、`ofsl/idl/**`、`dist/**`; bind=feature/p0-plan-card,feature/p1-frontmatter-pilot,feature/p2-frontmatter-all-docs
- policy/utf8-no-bom: 新增或重写 Markdown 必须使用 UTF-8 without BOM，首字节应为 `2D 2D 2D` 或正文首字节; bind=feature/p0-plan-card,feature/p1-frontmatter-pilot,feature/p2-frontmatter-all-docs,feature/p5-navigation-links
- policy/managed-after-pilot: `requireManagedMarkdown` 只能在 front matter 试点稳定后开启; bind=feature/p3-managed-markdown
- policy/rfc-status-preserved: RFC 文档迁移不得把 `Draft` / template 生命周期伪装为 accepted 或 release gate 可放行状态; bind=feature/p2-frontmatter-all-docs
- policy/strict-gate-explicit: `requireManagedMarkdown` 等关键审计策略必须在 host config 显式声明，不得依赖宿主默认层隐式提供; bind=feature/p6-strict-gate-restore
- policy/card-semantics-preserved: 执行卡强模板升级不得改变固定依赖断言、gate 分层、完成定义与缺口禁宣称语义，pending 能力不得标记为 done; bind=feature/p6-execution-cards-planv1

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/p7-planv1-structure-fix: pass: P7 补齐 PlanV1 必备结构（parent 节、overview 子节、currentStatus 子节、guidance 修正）后 aiaudit audit --audit-all 对本文返回失败：无; covers=policy/use-cli-only,policy/utf8-no-bom; reviewed=Claude; datetime=2026-06-21T15:30:00+08:00
- test/p6-cards-planv1-strict-audit: pass: 6 张执行卡升级 PlanV1 后 AIAudit EXE audit 对变更集返回 exit 0；经故意违规探针证实 document-rules 实际执行；npm run ci exit 0; covers=policy/use-cli-only,policy/card-semantics-preserved; reviewed=Claude; datetime=2026-06-06T20:54:40+08:00
- test/p6-strict-gate-config-explain: pass: 显式声明后 config explain --json 显示 requireManagedMarkdown=true，host-project-rules 由 MISSING 变为 configured; covers=policy/use-cli-only,policy/strict-gate-explicit; reviewed=Claude; datetime=2026-06-06T20:54:40+08:00
- test/p6-blackbox-findings: fail: AIAudit 系统侧五项待优化黑盒问题已记录至 docs/feedback/AIAudit-Blackbox-Feedback.md; covers=policy/use-cli-only; reviewed=Claude; datetime=2026-06-06T20:54:40+08:00
- test/p5-navigation-strict-report: pass: OFSL-Architecture/OFSL-Core 双层导航补强后 strict report exit 0; covers=policy/use-cli-only,policy/no-ssot-drift; reviewed=Codex; datetime=2026-06-03T20:02:38+08:00
- test/p4-spec-split-strict-report: pass: SPEC-IDL-IR/SPEC-Compiler 拆分后 strict report exit 0; covers=policy/use-cli-only,policy/no-ssot-drift; reviewed=Codex; datetime=2026-06-03T19:25:13+08:00
- test/p3-strict-report-after-config-baseline: pass: host config 受信基线后 strict report exit 0，requireManagedMarkdown.enabled=true; covers=policy/use-cli-only,policy/managed-after-pilot; reviewed=Codex; datetime=2026-06-03T19:16:40+08:00
- test/p2-aiaudit-report-after-universal-shell: pass: 37 个变更 Markdown 通过 strict report，template-binding.ok 全覆盖; covers=policy/use-cli-only,policy/no-ssot-drift,policy/utf8-no-bom; reviewed=Codex; datetime=2026-06-03T00:00:00+08:00
- test/p1-template-binding-after-pilot: pass: aiaudit 黑盒审计返回 template-binding.ok，覆盖三类试点文档; covers=policy/use-cli-only,policy/no-ssot-drift; reviewed=Codex; datetime=2026-06-03T00:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active 状态。P0~P6 全部批次已完成；本次迁移（P7）补齐 PlanV1 必备结构（`parent` 节、`overview` 子节、`currentStatus` 子节、guidance 修正），使本文达到无 document-gate failure 状态。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是保持本文与 PlanV1 契约对齐，使 `aiaudit audit --audit-all` 对本文无失败项，并持续记录新发现的 AIAudit 黑盒问题至独立报告。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

**已完成**：P0~P6 全部 feature 已标记 done；AIAudit 黑盒发现（F-01~F-09）已移交 `docs/feedback/AIAudit-Blackbox-Feedback.md`；协作文档已用系统模板建立于 `docs/collaboration/`；EXE 路径已由旧路径更新为 `dist/bin/win-x64/OpenFSN-AIAudit.exe`。**未完成**：导航文档（`README.md` 系列）与模板样例文档有意保留 `UniversalV1`（强模板会迫使伪造 feature / policy / test 条目）；AIAudit 系统侧五项黑盒问题待 OpenFSN-AIAudit 项目跟进。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.9 | 2026-06-21 | 对齐 PlanV1 新契约：`type` 改为 `doc.plan`；补 `parent` 节；`overview` guidance 更新，新增 `purpose` / `background` / `targetAudience` / `scopeBoundary` 子节；`implementationPlan` guidance 更新并压缩正文；压缩 `featureList` 和 `acceptanceRecords`；`currentStatus` guidance 更新，新增 `stage` / `currentGoal` / `progressSummary` 子节。
- 0.8 | 2026-06-06 | AIAudit 黑盒发现移交独立报告 `docs/feedback/AIAudit-Blackbox-Feedback.md`（feature/aiaudit-blackbox-feedback 转 done）；新增 `docs/collaboration/` 协作文档体系（LogV1 / TaskListV1 / ProgressV1 / LessonsV1）。
- 0.7 | 2026-06-06 | 完成 P6：显式恢复严格受管门禁并声明项目规则（修复 32ac939 起的静默退化）；6 张模块执行卡升级 `PlanV1`；记录五项 AIAudit 黑盒新发现；gate 命令同步新 EXE 路径。
- 0.6 | 2026-06-03 | 完成 P5：补强 `OFSL-Architecture.md` / `OFSL-Core.md` 到大型 SPEC 子文档的双层导航，并保持架构语义不变。
- 0.5 | 2026-06-03 | 完成 P4：拆分 SPEC-IDL-IR 与 SPEC-Compiler 为入口索引和子文档，并通过 AIAudit strict report。
- 0.4 | 2026-06-03 | host config 进入受信基线后复跑 strict report，通过并解除 P3 阻断；记录本方案文档变更集通过 strict managed report。
- 0.3 | 2026-06-03 | 推进 P3 strict managed Markdown 配置启用，放行 AIAudit host config 进入版本管理；记录 report 被未提交受保护配置阻断的黑盒结果。
- 0.2 | 2026-06-03 | 完成 P2 全量 Markdown 受管外壳迁移，记录 legacy 模板缓存黑盒问题和 RFC Draft 语义保护。
- 0.1 | 2026-06-03 | 创建 OFSL 文档可审计化迁移方案，记录 AIAudit 黑盒发现与迁移批次。

---

