---
id: ofsl-feedback-aiaudit-blackbox
type: report
protocol: aiep@1.0
template: ReportV1
status: active
module: _tooling
version: "1.2"
datetime: "2026-06-08T22:00:00+08:00"
---

# title [AIAudit 黑盒问题反馈报告]
> 要求：用一句话概括报告核心发现或结论。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**地位**：本报告是 OFSL 仓库作为 AIAudit 宿主在黑盒使用过程中发现的系统侧问题汇总，**消费方是 `OpenFSN-AIAudit` 项目**；不是 OFSL 文档迁移方案的一部分，不承载 OFSL 项目语义。OFSL 侧迁移过程见 `docs/development/Auditable-Docs-Refactor-Plan.md`。

---

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `overview` | 报告背景、目的与时间窗口 |
| `scope` | 覆盖的 EXE 版本、宿主环境与不在范围内的内容 |
| `methodology` | 黑盒验证方法、复现命令与探针技巧 |
| `findings` | 按重要性排列的问题清单（F-01 ~ F-09），含证据与复现 |
| `conclusions` | 由发现直接支撑的结论与正向确认项 |
| `recommendations` | 给 AIAudit 维护者的可操作建议与优先级 |
| `currentStatus` | 报告状态与跟进方式 |
| `versionHistory` | 版本记录 |

## overview [概述]
> 要求：说明报告背景、目的、范围与时间窗口。回答：这份报告为何存在、覆盖什么时段和范围。

本报告覆盖 2026-06-03 至 2026-06-06 OFSL 文档可审计化迁移（P0-P6）全程的 AIAudit 黑盒观察。

### background [背景]
> 要求：说明报告的触发背景与调查动因。

OFSL 仓库在迁移期间将全部 Markdown 纳入 AIAudit 受管文档，全程只使用 AIAudit 打包 EXE 做黑盒验证。期间发现的引擎 / CLI / 脚手架问题此前散落在迁移方案的验收记录中，与 OFSL 项目语义混在一起，不便 `OpenFSN-AIAudit` 项目消费——这是本报告独立成文的直接动因。

### reportObjectives [报告目标]
> 要求：明确本报告要回答的核心问题。

1. AIAudit 当前版本在真实宿主上有哪些可复现的系统侧问题？各自影响与严重度如何？
2. 每个问题如何最小复现，证据是什么？
3. AIAudit 维护者应按什么优先级处理（见 recommendations）？

## scope [范围与边界]
> 要求：明确报告覆盖的系统、时间段、数据来源。列出不在范围内的内容。

| 项 | 内容 |
|---|---|
| 被测系统 | `OpenFSN-AIAudit` 打包 EXE（`@openfsn/aiaudit 0.1.0-m1`） |
| EXE 路径 | `<aiaudit-root>/dist/bin/win-x64/OpenFSN-AIAudit.exe`（2026-06-06 起；之前为 `dist/bin/aiaudit-win-x64.exe`） |
| 宿主仓库 | `<repo-root>`（46 篇受管 Markdown，18 个系统模板） |
| 时间窗口 | 2026-06-03 ~ 2026-06-06 |
| 运行环境 | Windows 11，PowerShell 5.1 |
| 数据来源 | EXE 退出码与报告输出、`config explain --json`、`report --format json` 产物、OFSL git 历史 |

不在范围内：AIAudit 源码与引擎内部实现（全程未读取、未修改）；非 Windows 平台行为；OFSL 文档内容本身的质量问题（归迁移方案管）。

## methodology [方法论]
> 要求：说明调查或分析采用的方法、工具、数据来源与验证手段。确保结论可复现。

1. **纯黑盒原则**：只通过 EXE 命令行与输出观察行为，不读源码（迁移方案 `policy/use-cli-only`）。
2. **基线命令**：`audit --repo-root <root>`（变更集覆盖）、`audit --audit-all`（全量覆盖）、`config explain --json`、`report --format json [--audit-all] --out <path>`。
3. **故意违规探针**：在受管文档中注入已知违规（如把 `- feature/x: done:` 改为 `doneish:`），运行审计观察是否捕获（期望 `document-rules.invalid-item-id-format`），随后还原。用于区分「规则未执行」与「执行但零发现」。
4. **对照实验**：同一命令在不同配置状态下对比（空 host config vs 显式声明 config），定位行为差异来自哪一配置层。
5. **退出码与流向检查**：分别捕获 stdout / stderr 与 `$LASTEXITCODE`，确认机器可读性。

## findings [发现]
> 要求：按重要性排列报告的核心发现。每条发现应有数据或证据支撑。

### F-01 [严格受管门禁静默退化无警告（高）]

- **现象**：宿主 `AiAudit.config.js` 清空为 `module.exports = {}` 后，`requireManagedMarkdown` 随宿主默认层回落为 `false`，曾显式开启的严格门禁静默失效；审计输出仅在「运行环境」段落给一行 `requireManagedMarkdown: OFF — 46 个 markdown 在变更集中但未受 managed gate 校验`，不产生警告级条目，结论仍是「审计通过」。
- **影响**：OFSL 仓库自 `32ac939`（2026-06-04 前后）至 2026-06-06 期间 document-rules 从未对受管文档实际执行，宿主无感知。
- **复现**：将 host config 置空 → `config explain --json` 显示 `"requireManagedMarkdown": false` → `audit --audit-all` exit 0 无警告。
- **证据**：OFSL `3b62d61` 提交前的 `config explain` 输出；对照显式声明后输出 `true`。
- **处理结论（2026-06-08，AIAudit 批次 D，commit `0d2fb0b`）**：✅已修（方向限定）。新增 `computeCriticalPolicySources` 对关键策略键（requireManagedMarkdown / includePatterns / protectedDirs / cochangeRules / docAnchor.enabled / documentNaming.roots）标注**来源层**：`config explain` 输出 `criticalPolicies`、audit「运行环境」块的 requireManagedMarkdown 行追加「来源：<层>」、configHealth 随 report JSON 暴露。清空 config 后宿主可见 `requireManagedMarkdown: OFF（来源：host-defaults）`，从而识别「这是默认回落而非自己声明」。**不做「OFF 即告警」**：无状态引擎无法检测「曾经 ON」的时序退化（该半边按设计结案），且恒告警会复制 F-05 的噪声问题；OFSL 自身已拍板维持 `requireManagedMarkdown:false`。

### F-02 [干净仓库缺少存量受管文档的全量深度校验入口（高）]

- **现象**：`document-rules`（feature / policy / test 条目格式、引用一致性、version/datetime 纪律等）只对 git 脏文件执行。`--audit-all` 虽把 73 个跟踪文件列为变更集并全量执行 document-gate / template-binding，但 document-rules 在干净工作区下不执行任何文件。
- **影响**：「全量审计通过」≠「存量受管文档内容规则合规」；存量文档中的潜在违规只能在下次被改动时暴露。CLI 无 flag 可强制全量深度校验。
- **复现**：干净工作区 `audit --audit-all` → scope 状态 `document-rules: skipped (NO_OUTPUT)`；向任一受管文档注入违规后同命令 → `document-rules: ran (1 条)` 且捕获违规。
- **处理结论（2026-06-08，AIAudit 批次 B/C）**：✅结案（观察系误读 + F-03 联动修复）。代码核对证伪「document-rules 不执行存量文档」：document-rules 注册在 document-gate 之后、消费 gate 全量填充的 documentMap，`--audit-all` 下已全量执行（dev 仓 34/37 篇实证）。「不执行」的错觉根源是 F-03 的标签歧义——零发现被标 `skipped (NO_OUTPUT)`。批次 C（`08ef75b`）修 F-03 后，干净工作区 `--audit-all` 下 document-rules 显示 `ran`，覆盖可见性自证；批次 B（`2cd552a`）在 README / 出厂 Rules.md 补「存量合规用 `aiaudit audit --audit-all` 验收」。故不新增 `--deep-all`（YAGNI）。

### F-03 [scope 状态标签 skipped (NO_OUTPUT) 语义歧义（中）]

- **现象**：document-rules 在「执行但零发现」与「未执行」两种情况下都显示 `skipped (NO_OUTPUT)`，无法区分；而 document-gate 在通过时显示 `ran (2 条)`（因为它发 pass 条目）。
- **复现**：同一变更集，有违规时显示 `ran (1 条)`，修复违规后复跑显示 `skipped (NO_OUTPUT)`——后者实际是「跑了且全过」。
- **影响**：宿主难以从报告判断深度规则是否真的覆盖了本次变更，需要靠故意违规探针自证（见 methodology 3）。
- **处理结论（2026-06-08，AIAudit 批次 C，commit `08ef75b`）**：✅已修。`RuleRunner` 返回约定收敛——规则返回空数组 = 执行了零发现，标 `ran`（pass）；返回 `null` = 不适用，保持 `skipped (NO_OUTPUT)`；`document-structured-rules` 零发现由 `return null` 翻转为 `return results`（有受管文档即视为执行）。宿主现可直接从 scope 状态区分「跑了且全过」与「未执行」，无需违规探针自证。

### F-04 [脚手架空集合声明不消除 host-project-rules.missing（中）]

- **现象**：新版 bootstrap 生成的 config 脚手架默认含 `protectedDirs: []`、`cochangeRules: []`、`docAnchor: {enabled:false}` 等空声明，审计仍报 `host-project-rules.missing`；脚手架头部注释写「至少声明 cochangeRules / protectedDirs / docAnchor / documentGate.includePatterns / projectProfiles 之一」，未说明必须**非空**。
- **复现**：使用未填值的脚手架 config 运行 `audit --audit-all` → 顶部警告 `hostProjectRules: MISSING`；填入非空 `protectedDirs` 与 `cochangeRules` 后 → `configured (cochangeRules, protectedDirs)`。
- **影响**：宿主按注释操作（保留空声明）无法消警，黑盒上判定标准与注释表述不一致。
- **处理结论（2026-06-08，AIAudit 批次 B，commit `2cd552a`）**：✅已修（文案级）。空集合不计入覆盖判定是合理语义（空声明 ≠ 有规则），错在表述未写明「须非空」。脚手架头注释改为「至少声明 … 之一，**且必须为非空值——脚手架默认的空数组 / enabled:false 不计入覆盖判定**」；`host-project-rules.missing` 的 message 补「（空集合声明不计入）」、suggestion 补「至少声明**非空的** …（脚手架默认的空数组不计入覆盖判定）」。

### F-05 [audit-all 下变更驱动规则必然误报（中）]

- **现象**：`--audit-all` 把全部跟踪文件视为变更集，`protected-changes` / `protected-document-sync` 等变更驱动规则对早已提交、本次未动的 `ofsl/`、`generator/` 受保护目录文件持续产生「请人工确认」警告。
- **复现**：干净工作区、已声明 `protectedDirs` 时运行 `audit --audit-all` → 13 个已提交契约文件被列为受保护变更警告。
- **影响**：全量审计模式下该警告恒在，无信息量，且会训练宿主忽略真实的受保护变更提示。
- **处理结论（2026-06-08，AIAudit 批次 C，commit `08ef75b`）**：✅已修。六条变更驱动规则（protected-changes / change-size-requires-plan / plan-presence / code-anchor-rules / protected-document-sync / cochange-rules）标记 `changeDriven`，在 `--audit-all` 全量模式下被 RuleRunner 短路为 `skipped (AUDIT_ALL_MODE)`，消除对存量文件的恒噪声误报；深度规则（document-gate / template-binding / document-rules）不豁免，仍全量校验。dev 仓干净工作区 `audit --audit-all` 已 exit 0（「全量合规快照」语义闭合）。

### F-06 [audit 子命令 --format json 不生效（中）]

- **现象**：帮助文案称「audit/report 请用 `--format json`」，但 `audit --audit-all --format json` 仍输出人读中文文本（exit 0），JSON 解析失败；`report --audit-all --format json --out <path>` 已可输出合法 JSON 且 changedFiles=73（早期版本 report 无法覆盖 audit-all 语义，现已修复）。
- **复现**：2026-06-06 构建的 EXE 运行上述两条命令对比输出。
- **影响**：audit 子命令对 CI / 机器消费不可用，帮助文案与实际行为不一致；属于早期「JSON 与全量审计割裂」问题的残留半边。
- **处理结论（2026-06-08，AIAudit 批次 B，commit `2cd552a`）**：✅已修（fail-fast 路线）。`parseArgs` 对非 report 命令收到 `--format` 立即报错指路：`--format is only supported with report. For machine-readable audit output use: aiaudit report --format json [--out <path>]`（exit 2），对齐 `--json` 的 8835fa1 fail-fast 先例；CliText 帮助文案订正为「机器可读审计报告请用 `aiaudit report --format json`」「--format <json>（仅 report 支持）」。不为 audit 实现 JSON（report 已是机器消费正道）。

### F-07 [本地 legacy 模板缓存导致 EXE 误报或加载失败（中，历史）]

- **现象**：P2 期间（2026-06-03），宿主 `.openfsn/aiaudit/Templates/` 下残留的未跟踪 legacy 模板缓存（`InstructionalV1.tpl.json`、`SpecificationV1.tpl.json` 等）使 EXE 报 `invalid-sections.required-entry-appendix` 乃至加载失败；清理本地生成缓存后恢复。
- **建议关注点**：模板缓存的版本兼容与再生成策略（检测到非当前版本系统模板时自动重建或明确报错指向缓存路径）。
- **处理结论（2026-06-08，AIAudit `02bf181` + 批次 A `26e6122`）**：✅已修。quarantine 机制覆盖 allowlist 不兼容场景；残留 / 指纹不符由新增的只读探测 `checkHostReady` 吸收为结构化报错（`host-bootstrap.unregistered-template` / `host-bootstrap.template-hash-mismatch`，exit 2 指路 `aiaudit init`），取代旧的加载期裸 Node 堆栈（exit 3）。未登记残留模板给删除 / 登记指引。

### F-08 [plan-presence 曾不识别 PlanV1 方案卡（低，疑似已修复）]

- **现象**：P0/P1 期间（2026-06-03），方案文档已绑定 `PlanV1` 且 `template-binding.ok`，但 `plan-presence` 规则不将其视为方案文档。
- **现状**：2026-06-06 复测 `plan-presence` 输出「检测到方案或文档变更」，问题未再复现；待 AIAudit 侧确认修复版本，确认后本条可关闭。
- **处理结论（2026-06-08，AIAudit `02bf181`，2026-06-04）**：✅已修并关闭。修复提交正文明确「PlanV1 / type:plan 识别为方案文档（plan-presence）」，与 OFSL 06-06 复测不复现完全吻合。

### F-09 [受保护配置拒绝信任的提示走 stderr（低）]

- **现象**：修改 `AiAudit.config.js` 后同一次运行被拒（信任环行为本身正确），exit 2，但「检测到工作区受保护文件被改动…」提示只写入 stderr；将 stdout 重定向到文件得到 0 字节空文件，宿主脚本若只看 stdout 会拿到「无输出 + 非零退出码」的费解组合。
- **复现**：修改 host config 后 `audit > out.txt`，检查 `$LASTEXITCODE` 与 out.txt 大小。
- **处理结论（2026-06-08，AIAudit 批次 A，commit `26e6122`）**：✅已修。阻断时 stdout 落单行机器可读 JSON `{"blocked":true,"reason":"protected-files-changed"|"host-not-ready","exitCode":2,...}`，宿主脚本只看 stdout 也能拿到结构化结论；stderr 的人读提示保留。

## conclusions [结论]
> 要求：基于发现得出的结论。结论必须由发现直接支撑，不做无据推断。

1. **核心审计能力可靠**：信任环对未提交受保护配置的拒绝（F-09 的行为本身）、document-rules 对违规的精确捕获（探针全部命中）、version/datetime 更新纪律、验收记录倒序校验均按文档化语义工作；OFSL 46 篇受管文档迁移全程未发现误杀。
2. **最大风险是「静默」**：F-01 / F-02 / F-03 共同构成一类问题——审计在「保护失效或未执行」时不发声，宿主会把「没跑」误读为「通过」。严格门禁退化无警告（F-01）叠加深度规则只查脏文件（F-02）曾让 OFSL 在约两天里处于零深度校验状态而无任何提示。
3. **表述与行为不一致消耗宿主信任**：脚手架注释（F-04）、帮助文案（F-06）、scope 标签（F-03）三处的字面表述都与实际行为有偏差，宿主只能靠探针实验自行澄清。
4. **全量覆盖语义不完整**：`--audit-all` 当前是「文件集放大器」而非「全量合规快照」——它放大了 gate 类规则的覆盖面，同时给变更驱动规则制造必然误报（F-05），又没有放大 document-rules（F-02）。

## recommendations [建议]
> 要求：基于结论提出的可操作建议。每条建议应指明责任方和优先级。

责任方均为 `OpenFSN-AIAudit` 维护者。

| # | 建议 | 对应发现 | 优先级 |
|---|---|---|---|
| R-01 | 严格门禁等关键策略从受信基线 ON 退化为 OFF 时输出警告级条目；或在 `config explain` 中标注每个关键值的来源层（audit-defaults / host-defaults / host） | F-01 | P0 |
| R-02 | 为存量受管文档提供全量深度校验入口（如 `--deep-all` flag 或让 `--audit-all` 同时驱动 document-rules），使「全量审计通过」语义完整 | F-02 | P0 |
| R-03 | scope 状态区分 `ran (0 条)` 与 `skipped`，让「执行但零发现」可见 | F-03 | P1 |
| R-04 | 脚手架注释明确「须填非空值」，或让显式空声明计入 host-project-rules 覆盖判定并附说明 | F-04 | P1 |
| R-05 | `--audit-all` 模式下豁免或降级变更驱动规则（protected-changes / protected-document-sync / cochange），或在条目中标注「audit-all 模式，全部文件视为变更」 | F-05 | P1 |
| R-06 | 让 `audit --format json` 生效，或修正帮助文案为「JSON 输出仅 report 支持」 | F-06 | P1 |
| R-07 | 系统模板缓存加版本标记，不兼容时自动重建或报错指向缓存路径 | F-07 | P2 |
| R-08 | 确认 plan-presence 对 PlanV1 的识别修复版本，回复后关闭 F-08 | F-08 | P2 |
| R-09 | 拒绝信任等阻断性提示同时落 stdout（或在 stdout 给出一行机器可读结论） | F-09 | P2 |

## currentStatus [当前状态]
> 要求：说明报告所处阶段（草稿/评审/定稿）与后续跟进进度。

**全部 finding 已处理完成（2026-06-08）**：上游 `OpenFSN-AIAudit` 分四批落地修复——批次 A（`26e6122`：F-07 剩余 / F-09）、批次 B（`2cd552a`：F-04 / F-06）、批次 C（`08ef75b`：F-03 / F-05）、批次 D（`0d2fb0b`：F-01）；F-02 结案（观察系误读 + F-03 联动自证）、F-08 已修关闭（`02bf181`）。各 finding 的处理结论见 findings 节对应条目。本报告对应的 task（`docs/collaboration/Task-Queue.md` task-001）可关闭。OFSL 侧后续黑盒新发现将以新增 finding 条目方式更新本报告（同步 version / datetime）。

本报告原 intake 落于上游仓库 `docs/superpowers/feedback/2026-06-06-ofsl-host-blackbox-feedback.md`（提交 00f5ccc）。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.2 | 2026-06-08 | 处理结论回写：上游分四批（A 26e6122 / B 2cd552a / C 08ef75b / D 0d2fb0b）落地修复 F-01/F-03/F-04/F-05/F-06/F-07/F-09，F-02 结案、F-08 关闭；各 finding 加处理结论，currentStatus 标全部完成，task-001 可关闭。
- 1.1 | 2026-06-06 | 已移交：intake 快照落于 OpenFSN-AIAudit 仓库 `docs/superpowers/feedback/2026-06-06-ofsl-host-blackbox-feedback.md`（00f5ccc），currentStatus 更新为待处理结论回写。
- 1.0 | 2026-06-06 | 首版：汇总 P0-P6 迁移期间全部 AIAudit 黑盒发现（F-01 ~ F-09），含复现、证据与建议；复测确认 `report --audit-all --format json` 已修复、`audit --format json` 仍不生效。
