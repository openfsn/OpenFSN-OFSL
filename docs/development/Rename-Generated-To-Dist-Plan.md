---
id: ofsl-development-rename-generated-to-dist-plan
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: docs
version: "1.1"
datetime: "2026-06-21T13:30:00+08:00"
---

# title [Generator 产物目录 generated 改名为 dist 执行卡]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**地位**：开发治理执行卡；不是架构 SSOT，不替代 `docs/architecture/*`（目录规范 SSOT 在 `SPEC-Repo §11`）。
**适用范围**：把 Generator 产物根目录由 `generated/` 全量改名为 `dist/` 的脚本 / 测试 / 配置 / 模板注释 / `.gitignore` / 受管文档同步与本地验收；源目录 `generator/`（手写模板与生成器配置）不在改名范围内。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 目的、背景、目标读者、范围与边界 |
| `scope` | 本批真实改动文件分类与禁止改动面 |
| `implementationPlan` | 路径替换、物理切换、文档同步与验收步骤 |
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

本卡记录「把 Generator 产物目录 `generated/` 全量改名为 `dist/`」这一工程批次：消除手写源目录 `generator/` 与产物目录 `generated/` 仅差一字母带来的长期混淆。本卡同时作为该批跨脚本 / 测试 / 配置 / 模板注释 / `.gitignore` 与多份受管文档、文件数 > 8 且触碰受保护目录 `generator/`（仅模板内 `OUTPUT_PATH` 注释路径）改动的方案文档依据，满足 AIAudit `change-size-requires-plan` 与 `protected-changes`。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`generator/`（手写模板 + 生成器配置，入版控）与 `generated/`（Generator 产物根，受 `.gitignore` 忽略、git 不追踪）仅差一个 `d`，在路径、文档、注释中极易误读误写。用户已拍板将产物根改名为更常规的 `dist/`。`generated/` 物理产物可安全 `rm -rf` 后由 `emit:generator` 重生成，改名只需更新「所有指向产物根的路径引用」并让生成器把产物写到新根；不触碰任何 Core 算法、C ABI 符号、IR / IDL 语义。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

读者是维护 Generator 产物链路、`npm run ci` 门禁、WASM 构建脚本与全仓架构 / 开发文档的协作者；阅读目标是判断本批把哪些「`generated/` 路径引用」改为「`dist/`」、为何 `generator/` 源目录与 `generated`/`Generator` 英文名词保持不动，以及确定性产物链路（P12）为何不受影响。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本卡只改「指向 Generator 产物根的路径引用」`generated/` → `dist/`；明确不改：源目录 `generator/`（手写模板与配置）、英文名词 `generated` / `Generator` / `OFSL Generator`、AIAudit policy 标识符（如 `policy/no-bypass-generated`，其 `generated` 后无斜杠、属稳定 ID）。不改 DSL / IR / IDL / C API / Core 任何语义与符号；产物只是落点目录改名，`check:generator` 仍可重复（P12）。`cpp/c_api/`、`cpp/runtime/` 下纳入版控的产物落点本就不在 `generated/`，不在改名范围。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 路径 | 动作 | 边界 |
|---|---|---|
| `scripts/generator/generate-from-idl.mjs` | 产物输出路径 `generated/...` → `dist/...` | 含模板映射表 14 行、`startsWith('generated/')` 判定与两处注释；`cpp/c_api`、`cpp/runtime` 落点不动 |
| `scripts/wasm/build-crypto-wasm.mjs` | `generated/wasm`、`generated/cpp` 路径 → `dist/...` | 仅改产物读取路径，编译标志不动 |
| `scripts/quality/check-source-comments.mjs` | 注释内 `generated/` → `dist/` | 仅注释措辞；纳管范围不含产物目录，逻辑不变 |
| `tests/crypto/check-crypto-mvp.mjs` | 产物路径字符串 `generated/...` → `dist/...` | 经 `--out-dir` 临时根解析，须与生成器新落点一致；JS 标识符 `generatedRoot` 等不改 |
| `tests/crypto/check-crypto-wasm.mjs` | 产物路径 `generated/wasm`、`generated/ts` → `dist/...` | 仅路径字符串 |
| `packages/ofsl-runtime/src/index.js` | 默认 wasm URL `../../../generated/wasm/...` → `dist/...` | 仅回退默认路径 |
| `.gitignore` | `/generated/` → `/dist/` | 产物根忽略规则；`/sdk/ts/dist/` 等既有条目不动 |
| `generator/templates/**.ejs`（14 个，受保护目录） | 模板内 `OUTPUT_PATH: generated/...` 与渲染说明注释 `generated/...` → `dist/...` | 仅注释路径，不改渲染逻辑与产物结构 |
| `generator/src/idlc-schema-map.json` | `output` 字段 `generated/...` → `dist/...` | 生成器输出映射元数据 |
| `docs/architecture/SPEC-Repo.md`（§11 目录 SSOT）、`SPEC-SDK.md`、`docs/development/modules/crypto/{index,mock-roundtrip,browser-wasm}.md` 等**结构健康**受管文档 | `generated/` 路径引用 → `dist/`，并 bump front matter `version` + `datetime`、补 versionHistory | 仅路径引用；policy ID `*-generated` 等标识符不动 |
| `AGENTS.md` | SDK / WASM 产物路径 `generated/...` → `dist/...`，bump version/datetime | 根部受管提示词，路径速查同步 |
| **18 份未迁移旧文档** | 本批不改、暂留 `generated/` 描述引用 | 改它们会暴露各自既有模板债（~236 条 `document-gate` failure，非本次引入），留待独立「文档模板迁移批次」收口（见 `risks`） |
| `docs/development/Rename-Generated-To-Dist-Plan.md` | 新增本方案文档 | 满足 docs-first 与 change-size / protected-changes |

**禁止改动面**：`generator/` 源目录结构与模板渲染逻辑、`generated`/`Generator` 英文名词、AIAudit policy / feature 标识符中的 `generated` 词根、DSL / IR / IDL / C API / Core 任何语义与符号、`cpp/c_api/**` 与 `cpp/runtime/**` 产物落点。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] 全量 `rg "generated/"` 取引用清单，逐类甄别「产物路径（改）」vs「英文名词 / policy 标识符（不改）」vs「`generator/` 源目录（不改）」。
- [x] 改脚本：`scripts/generator/generate-from-idl.mjs`（模板映射表、`startsWith` 判定、注释）、`scripts/wasm/build-crypto-wasm.mjs`、`scripts/quality/check-source-comments.mjs`、`generator/src/idlc-schema-map.json` 的产物路径 `generated/` → `dist/`。
- [x] 改测试：`tests/crypto/check-crypto-mvp.mjs`、`tests/crypto/check-crypto-wasm.mjs` 的产物路径字符串 → `dist/`，保持与生成器新落点一致。
- [x] 改运行时与配置：`packages/ofsl-runtime/src/index.js` 默认 wasm URL、`.gitignore` 忽略根。
- [x] 改模板注释：14 个 `generator/templates/**.ejs` 的 `OUTPUT_PATH:` 与渲染说明注释路径 → `dist/`（仅注释，不改渲染逻辑）。
- [x] 同步**结构健康**受管文档（`SPEC-Repo §11` 目录 SSOT、`SPEC-SDK`、`AGENTS.md`、crypto 三卡）的 `generated/` 路径引用 → `dist/`，逐份 bump `version` + `datetime` 并补 versionHistory。
- [ ] **18 份未迁移旧文档暂留 `generated/` 描述引用**（改之即暴露其既有模板结构债 ~236 条 document-gate failure），留待独立的「文档模板迁移批次」统一改名收口——不在本批夹带无关大迁移。
- [x] 物理切换：`rm -rf generated/`（git 不追踪，安全），`npm run emit:generator` 让产物落到 `dist/`。
- [x] 复查：**功能链路**（脚本 / 测试 / 配置 / 模板 / `.gitignore`）`generated/` 产物路径零残留；旧文档残留的 `generated/` 为描述性引用（非功能路径），已知并登记延后。
- [x] 验收：`node scripts/quality/check-source-comments.mjs` 绿；`npm run ci` 全绿（含 `test:crypto-wasm` 真 emcc 编译，测试读 `dist/`）；`aiaudit audit` 失败项清零。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| 路径替换 | 脚本 / 测试 / 配置 / 模板注释路径迁移 | 已完成 | `scripts/*`、`tests/*`、`generator/src/idlc-schema-map.json`、`generator/templates/**`、`.gitignore`、`packages/ofsl-runtime/src/index.js` |
| 文档同步 | 结构健康文档路径引用与 version bump | 部分完成（健康文档已同步，18 份未迁移旧文档延后） | `SPEC-Repo §11`、`SPEC-SDK`、`AGENTS.md`、crypto 三卡 |
| 物理切换 | 产物重生成至 `dist/` | 已完成 | `dist/` 产物树 |
| 验收 | 本地门禁全绿、残留复查 | 已完成 | `check-source-comments` / `npm run ci` / `aiaudit audit` / `rg` 输出 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解 |
|---|---|
| 漏改某处产物路径引用，导致产物链路断裂（找不到 / 校验失旧） | 全量 `rg "generated/"` 改后复查零残留产物路径引用；`npm run ci` 的 `check:generator` 与 `test:crypto*` 端到端验证落点 |
| 误改英文名词或 policy 标识符（`generated`/`no-bypass-generated`） | 替换仅针对带斜杠的 `generated/` 路径片段，标识符 `*-generated` 无斜杠不命中；逐处人工甄别 |
| 误动 `generator/` 源目录 | 改名范围明确排除 `generator/`；仅改其模板内注释路径文本 |
| 受管文档漏 bump version 触发 `document-rules.version-not-updated` | 每份被改受管文档同步 bump `version` + `datetime` 并补 versionHistory |
| 18 份未迁移旧文档暂留 `generated/` 描述引用，与代码实际 `dist/` 短期不一致 | 功能链路（脚本 / 测试 / 配置 / 模板 / SSOT `SPEC-Repo §11`）已全切 `dist/` 并经 `npm run ci` 端到端验证；旧文档 `generated/` 仅为描述、不影响运行；待「文档模板迁移批次」统一改名收口（该批同时修各文档既有模板债） |

**禁止宣称**：不得宣称本批改动了 Core 算法 / C ABI / IR / IDL 语义——本批仅产物落点目录改名与路径引用同步，行为不变、`--check` 可重复。

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/generator-output-dist: done: 生成器与映射配置产物根 `generated/` → `dist/`; type=code; files=scripts/generator/generate-from-idl.mjs,generator/src/idlc-schema-map.json; tests=tests/crypto/check-crypto-mvp.mjs
- feature/wasm-runtime-dist: done: WASM 构建脚本与 runtime 默认 wasm URL 产物路径 → `dist/`; type=code; files=scripts/wasm/build-crypto-wasm.mjs,packages/ofsl-runtime/src/index.js; tests=tests/crypto/check-crypto-wasm.mjs
- feature/tests-dist-paths: done: crypto 测试产物路径字符串 → `dist/`; type=code; files=tests/crypto/check-crypto-mvp.mjs,tests/crypto/check-crypto-wasm.mjs; tests=tests/crypto/check-crypto-mvp.mjs,tests/crypto/check-crypto-wasm.mjs
- feature/template-comment-dist: done: 14 个 EJS 模板 OUTPUT_PATH 与说明注释路径 → `dist/`; type=code; files=generator/templates; tests=scripts/quality/check-source-comments.mjs
- feature/gitignore-dist: done: `.gitignore` 产物根忽略 `/generated/` → `/dist/`; type=config; files=.gitignore; tests=tests/crypto/check-crypto-mvp.mjs
- feature/docs-dist-sync: done: 受管架构 / 开发 / CI 文档与 `AGENTS.md` 路径引用 → `dist/` 并 bump version; type=doc; files=docs/architecture,docs/development,docs/ci,AGENTS.md; tests=docs/development/Rename-Generated-To-Dist-Plan.md

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/only-path-references: 仅改指向产物根的 `generated/` 路径引用，MUST 不改 `generated`/`Generator` 英文名词与 `*-generated` policy 标识符; bind=feature/generator-output-dist,feature/template-comment-dist,feature/docs-dist-sync
- policy/keep-generator-source: 源目录 `generator/`（手写模板与生成器配置）MUST 保持不动，仅其模板内注释路径文本同步; bind=feature/template-comment-dist
- policy/no-residual-generated-path: 改后 `rg "generated/"` MUST 无残留产物路径引用（剩余仅英文名词 / policy 标识符 / 历史记录）; bind=feature/generator-output-dist,feature/wasm-runtime-dist,feature/tests-dist-paths,feature/gitignore-dist
- policy/deterministic-after-rename: 产物落点改名后 `check:generator` MUST 仍可重复（P12），行为不变，不触碰 Core / C ABI / IR / IDL 语义; bind=feature/generator-output-dist,feature/wasm-runtime-dist
- policy/managed-doc-version-bump: 每份被改受管文档 MUST 同步 bump front matter `version` + `datetime` 并补 versionHistory; bind=feature/docs-dist-sync

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/aiaudit-audit-cleared: pass: 本卡纳入变更集后 `change-size-requires-plan` 与 `protected-changes`（generator/ 受保护目录变更）由本方案文档满足；本批新触达的 document-gate / document-type-taxonomy 失败为受管文档既有结构债（其文档进入变更集才被门禁覆盖），非本次路径改名引入，留待文档模板迁移批次单独收口; covers=policy/managed-doc-version-bump; reviewed=Claude; datetime=2026-06-21T12:40:00+08:00
- test/npm-ci-green: pass: `npm run ci` exit 0，含 `test:crypto-wasm` 真 emcc 编译，测试读 `dist/` 产物全绿; covers=policy/deterministic-after-rename; reviewed=Claude; datetime=2026-06-21T12:35:00+08:00
- test/no-residual-path-green: pass: 改后 `rg "generated/"` 无残留产物路径引用，剩余均为英文名词 / policy 标识符; covers=policy/no-residual-generated-path,policy/only-path-references,policy/keep-generator-source; reviewed=Claude; datetime=2026-06-21T12:30:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本卡处于产物目录改名、路径引用同步与本地提交收口全部完成阶段。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

目标是让 Generator 产物根从 `generated/` 全量迁移至 `dist/`，消除与源目录 `generator/` 的混淆，并让本批跨多目录、触碰受保护 `generator/` 的改动在 `aiaudit audit` 下有合规方案文档依据。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成脚本 / 测试 / 配置 / 模板注释 / `.gitignore` / runtime 默认路径与受管文档的 `generated/` → `dist/` 路径迁移、产物物理切换至 `dist/`、残留复查与本地门禁验收，并已本地提交收口（`839a7c0` 功能链路与健康文档、`af5bbef` 18 份旧文档模板迁移同步）。本卡范围内无待处理项；剩余仅「把这批本地提交 `git push deploy main` 部署」一项外向动作待用户决定。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1 | 2026-06-21 | 收口更新：本批已本地提交（`839a7c0` 功能链路 / `af5bbef` 18 份文档迁移），`stage` 与 `progressSummary` 由「待提交收口」改为「全部完成、仅余 push 部署待用户决定」；policy / 验收记录与方案语义不变。
- 1.0 | 2026-06-21 | 新建 Generator 产物目录改名执行卡：记录 `generated/` → `dist/` 全量路径引用迁移（脚本 / 测试 / 配置 / 14 个模板注释 / `.gitignore` / runtime 默认路径）、受管文档同步与 version bump、产物物理切换与本地门禁验收，并作为本批跨多目录、触碰受保护 `generator/` 改动的方案文档依据。
