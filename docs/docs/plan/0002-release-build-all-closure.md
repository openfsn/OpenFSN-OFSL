---
id: ofsl-development-modules-tooling-release-build-all-closure
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: docs
version: "1.4"
datetime: "2026-06-26T16:00:00+08:00"
---

# title [release / build:all 全闭环执行卡]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**地位**：工具链收敛执行卡；不是架构 SSOT，不替代 `docs/architecture/META-Governance-Release.md`、`META-Acceptance.md` 或 `docs/docs/plan/0001-release-governance-gate.md`。
**适用范围**：把当前分散的 `ci`、`pack:sdk`、`check:release`、WASM / SDK 独立安装、browser gate、Alpine musl gate、release report 治理与 AIAudit 治理收敛为一条外部 build 命令：`npm run build:all -- -- --version <semver>`。Alpine musl 与 registry publish 只作为 release-grade 扩展门禁，不得在缺少环境 / RFC / 凭据时伪装为已完成。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 目的、背景、目标读者、范围与边界 |
| `scope` | 当前未完成项、预期改动文件与完成边界 |
| `implementationPlan` | `build:all` 的命令契约、内部阶段与开发 / 测试 / 验收清单 |
| `timeline` | 收敛阶段、目标、时间与交付物 |
| `risks` | 发布闭环、环境矩阵与治理审计风险 |
| `featureList` | AIAudit 可识别交付面 |
| `structuredRules` | 约束规则 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前阶段、目标和进度 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/architecture/OFSL-Architecture.md](../../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本卡用于把当前“本地 CI / SDK 打包 / release gate 可分别运行”的状态，收敛为“外部一条 build 命令即可完成生成、打包、测试、验收、治理审计”的可复用样本标杆。`build:all` 成功只能在所有强制 gate 真实通过后出现；若仍需人工按顺序组合多条命令，或某个强制 gate 仅写入 skipped / blocked，就不能宣称 SDK / WASM / release 已全部闭环。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`crypto` v1 已有本地 CI、SDK 打包与 release gate 基础能力，但本卡初版识别出 WASM 独立装包、真实 browser gate、release report 目录治理、独立安装黑盒测试与一条 build 命令编排仍未闭环。本轮已落地 `build:all`、runtime artifact、本地 `.tgz` 独立安装 smoke 与 Chromium gate；`docs/docs/plan/0001-release-governance-gate.md` 中的 npm 注册表真实发布与 Alpine musl 预编译仍属于后续工作流 B，需要 RFC / 凭据 / 环境前置。生态规范 `standards/17-脚本命令约定.md`（`@openfsn/docs`） 要求构建产物命令进入 `build` / `build:*` 命名空间，且脚本不得硬编码 `npm.cmd`、`.cmd`、`.exe` 等平台入口。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

读者是维护 OFSL release / SDK / WASM 工具链的协作者；阅读目标是明确哪些事项尚未完成、`build:all` 必须覆盖哪些内部阶段、开发 / 测试 / 验收如何判定，以及哪些事项不能继续以“手动多命令跑过”替代完整闭环。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本卡覆盖 `build:all` 编排、SDK 包独立安装、WASM 包独立加载、Chromium browser gate、release report 治理与 AIAudit 闭环；不覆盖 npm registry 真实账号配置、生产密钥、远程部署推送或白名单外模块新增。Alpine musl 与真实 registry publish 不作为默认 `build:all` 成功前提，除非后续 RFC 明确把它们提升为当前 release profile 的强制门禁；凭据只能来自本地环境或 CI secret，不得写入仓库。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### unfinishedItems [未完成项矩阵]

| ID | 未完成项 | 当前问题 | 完成标准 |
|---|---|---|---|
| `U1` | 一条 build 命令闭环 | 已新增 `build:all`；npm 10/Windows 需额外 `--` 才能把 `--version` 传给脚本 | `npm run build:all -- -- --version <semver>` 内部完成生成、打包、测试、审计与报告 |
| `U2` | release report 治理归属 | 已将 `/reports/` 作为生成产物忽略；`git status --short -- reports` 为空 | 默认采用“报告产物不提交”策略；若要提交 release archive，必须同步 `.openfsn/aiaudit/AiAudit.config.js` 与受管计划 |
| `U3` | WASM 独立装包 | 已通过临时空项目安装本地 `.tgz` 并运行 WASM smoke | 临时空项目安装打包产物并执行 WASM smoke，不依赖 repo 内 workspace 链接 |
| `U4` | Runtime 包发布形态 | 已同批产出 `openfsn-ofsl-runtime-0.1.0.tgz`，TS 包依赖改为 `0.1.0` | 默认同批产出 runtime `.tgz`，临时消费者用 artifact 本地安装；registry 依赖只允许在真实 publish profile 中启用 |
| `U5` | npm registry 发布边界 | 本地 `.tgz` 打包不等于 registry 发布与安装验证 | `build:all` 默认只做 pack / dry-run / artifact 安装 smoke；真实 publish 必须另设显式命令并经维护者确认 |
| `U6` | Alpine musl 状态记录 | native prebuild 需要明确是否覆盖 `linux-x64-musl` 或 fallback | 默认 build report 记录 `blocked` 或 `not_delivered`；仅 RFC 提升为强制 gate 后，未覆盖 musl 才阻断默认 `build:all` |
| `U7` | 浏览器 gate | 已用本机 Chrome headless 跑通过本地 artifact 的浏览器 WASM smoke | 默认强制真实 Chromium gate；Firefox / WebKit 矩阵按 release profile 扩展 |
| `U8` | 独立安装黑盒测试 | 已新增 `tests/build/check-independent-install.mjs` 并接入 `build:all` | `build:all` 自动创建临时目录，从 artifact 安装并运行 smoke |
| `U9` | 命令格式规范统一 | Node 子脚本使用 `process.execPath` + `shell:false`；npm/Chromium 只在必要处用受控固定入口 | 规范入口使用 `npm run build:all` / `node` 等跨平台写法；Node 子脚本优先 `process.execPath` + `shell:false` |
| `U10` | 版本输入 | `check:release` 需要 `<version>`，`build:all` 若隐式默认版本会产生不可审计产物 | `build:all` 必须要求 `--version <semver>`，或在实现前新增并审计唯一版本真源；禁止静默默认 `0.1.0` |

### currentAuditFindings [当前审计发现]

| 命令 | 当前结果 | 对本卡的修正要求 |
|---|---|---|
| `aiaudit audit --audit-all --only docs/docs/plan/0002-release-build-all-closure.md` | 通过；仅有 `document-naming.misplaced` warning | 只能证明本执行卡模板合规，不能证明全仓治理闭环 |
| `aiaudit audit` | 初次失败于未跟踪 `reports/`；本轮已通过 `.gitignore` 处理该根目录，`build:all` 末尾实际进入 AIAudit | `reports/` 默认不提交；若后续改为提交 release archive，必须先走治理配置与受管计划 |

### plannedChangeSurface [预期改动面]

| 路径 | 动作 | 边界 |
|---|---|---|
| `package.json` | 新增 | `build:all` script，入口为 `node scripts/build/build-all.mjs` |
| `scripts/build/build-all.mjs` | 新增 | 内部编排现有命令与新增 gate；外部只暴露一条 build 命令 |
| `scripts/build/lib/*.mjs` | 可选新增 | 命令执行、环境探测、artifact 查找、临时项目安装等共享工具 |
| `tests/build/check-independent-install.mjs` | 新增 | repo 外临时消费者安装 Node / TS / WASM / runtime artifacts 后 smoke |
| `tests/browser/check-crypto-wasm-chromium.mjs` | 新增 | 真实 Chromium WASM gate，不用 jsdom 替代 |
| `.gitignore` | 修改 | 默认忽略 `/reports/`，避免 release 临时报告作为未跟踪根目录阻断 `aiaudit audit` |
| `.openfsn/aiaudit/AiAudit.config.js` | 已修改并单独 baseline 提交 | 为新增固定命令编排脚本补安全 / 命名 allowlist；提交 `b4d5642` 已解除 `protected-files-changed` |
| `docs/development/README.md` | 修改 | 开发入口补 `build:all` / release 闭环路由 |
| `docs/docs/plan/0002-release-build-all-closure.md` | 新增 | 本执行卡 |

### completionBoundary [完成边界]

| 判定问题 | 结论 |
|---|---|
| 只跑 `npm run ci` 是否完成 release 闭环 | 否。它只证明本地门禁，不证明包独立安装、release report、browser matrix、musl 兼容 |
| 只跑 `npm run pack:sdk` 是否完成 SDK 可复用闭环 | 否。它只证明产物可生成，不证明独立消费者安装和运行 |
| 只跑 `npm run check:release -- 0.1.0` 是否完成治理闭环 | 否。它需要与 AIAudit、artifact 独立安装、发布策略一起闭环 |
| 什么命令才是本卡目标 | `npm run build:all -- -- --version <semver>`；额外 `--` 用于防止 npm 10/Windows 将 `--version` 解析为 npm 自身参数，脚本实际收到的仍是 `--version <semver>` |
| `build:all` 是否执行真实 npm publish | 否。默认只做 pack / dry-run / artifact 安装 smoke；真实 publish 必须走另一个显式命令、维护者确认与凭据前置 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### commandContract [命令契约]

| 字段 | 规则 |
|---|---|
| 唯一外部入口 | `npm run build:all` |
| package script 形态 | `"build:all": "node scripts/build/build-all.mjs"` |
| 内部组合位置 | `scripts/build/build-all.mjs` 可以顺序调用多条已有脚本 |
| npm 调用形态 | `npm run build:all -- -- --version <semver>`；直接调用脚本时使用 `node scripts/build/build-all.mjs --version <semver>` |
| 必需参数 | 脚本必须收到 `--version <semver>`；缺失或格式不合法时 exit 1 |
| 输出报告 | 生成 `reports/build/build-all-<version>.json` 或等价机器可读摘要；release 原始报告可保留在 `reports/release/<version>/`，但最终 AIAudit 前必须不作为未跟踪提交项出现 |
| 禁止事项 | 禁止要求用户手动执行多条命令后再声明完成；禁止在 scripts 中硬编码 `npm.cmd`、`.cmd`、`.exe`；禁止静默跳过强制 gate 后返回成功 |

### internalStages [内部阶段]

| 顺序 | 阶段 | 内部动作 | 失败策略 |
|---|---|---|---|
| 1 | 参数与环境探测 | 校验 `--version <semver>`，检查 Node、npm、CMake、编译器、Chromium runner、可选 WSL / musl runner | 缺失必需项时 fail-fast；可选 release matrix 记 `blocked` / `not_delivered` |
| 2 | 生成一致性 | 执行 DSL / IR / IDL / Generator check | 任一生成 diff 或校验失败即停止 |
| 3 | 本地 CI | 直接调用 `ci` 等价的底层 Node gate，并额外纳入 runtime 单测 | 失败即停止 |
| 4 | SDK 打包 | 调用 `pack:sdk` 生成 Node / TS / WASM artifact | 缺少 artifact 即停止 |
| 5 | Runtime artifact | 打包或定位 `@openfsn/ofsl-runtime` 可消费 artifact | TS / WASM 包若只能解析 workspace 链接即停止 |
| 6 | 独立安装 smoke | 临时空目录安装 `.tgz` 并运行 Node、TS、WASM smoke | 禁止引用 repo 内源码或 workspace 链接 |
| 7 | browser gate | 运行真实 Chromium WASM gate | Chromium 不可用或失败即停止；Firefox / WebKit 状态写入报告但不默认阻断 |
| 8 | release gate | 生成 `audit_report`、`artifact_manifest`、baseline diff 等报告 | report 缺失、schema 不合规或 gate 失败即停止 |
| 9 | report governance | 执行默认“不提交报告产物”策略：确认 `/reports/` 已忽略或清理本轮 release reports | `git status --short reports` 仍出现未跟踪项时停止 |
| 10 | AIAudit | 对当前改动执行治理审计 | AIAudit 未通过则 build 不得成功 |

### developmentChecklist [开发勾选清单]

- [x] 新增 `build:all` script，入口为 `node scripts/build/build-all.mjs`。
- [x] 实现 `scripts/build/build-all.mjs`，内部按 `internalStages` 顺序编排现有命令。
- [x] `build-all.mjs` 必须校验 `--version <semver>`；缺参、非法 semver 或多版本来源不一致时 fail-fast。
- [x] 统一脚本命令格式，移除规范入口中的 `npm.cmd`、硬编码 `.cmd`、硬编码 `.exe`。
- [x] 采用默认 release report 治理策略：`reports/` 作为生成产物不提交，写入 `.gitignore` 或在最终 AIAudit 前清理；不得再让未跟踪 `reports/` 阻断 `aiaudit audit`。
- [x] 修正 runtime 包消费方式，确保发布产物内不存在下游不可解析的 workspace-only 依赖。
- [x] 增加独立安装 smoke：临时目录安装 `dist/_artifacts/*.tgz` 后运行 Node / TS / WASM 验证。
- [x] 增加真实 Chromium browser WASM gate；release 矩阵按治理要求扩展 Firefox / WebKit。
- [x] 在 build report 中记录 Alpine musl 状态；默认 `not_delivered` 不阻断本地 `build:all`，若 release profile 提升为强制 gate 则未覆盖必须失败。
- [x] 将 `build:all` 的 artifact manifest、audit report、测试摘要纳入可追踪输出。
- [x] 更新相关 README / 开发入口，说明完整闭环只使用 `npm run build:all`。

### testingChecklist [测试勾选清单]

- [x] 在权限充足 Windows 环境运行 `npm run build:all -- -- --version 0.1.0`，命令返回成功。
- [x] 在临时空目录安装 Node SDK `.tgz`，执行 require / import smoke 成功。
- [x] 在临时空目录安装 TS / WASM SDK `.tgz`，执行 WASM 初始化与 crypto 向量 smoke 成功。
- [x] 在真实 Chromium 中执行 browser WASM gate 成功。
- [x] build report 明确记录 Alpine/musl 为 `not_delivered`；不得缺字段。
- [x] 生成 `artifact_manifest` 后校验其中 artifact 路径、sha256、版本号完整。
- [x] 生成 `audit_report` 后确认 `git status --short reports` 不出现未跟踪报告。
- [x] 治理 baseline 后重跑 `build:all`，最终 `aiaudit audit` exit 0。
- [x] 指向不存在版本运行独立安装 smoke，命令失败并指出缺失 artifact。
- [x] 检查发布包清单无 `workspace:*` runtime 依赖，并由独立安装 smoke 覆盖解析路径。

### acceptanceChecklist [验收勾选清单]

- [x] 维护者只执行 `npm run build:all -- -- --version <semver>`，无需人工补跑 `ci`、`pack:sdk`、`check:release`。
- [x] `build:all` 成功时已经完成生成、CI、SDK 打包、独立安装 smoke、browser gate、release gate、AIAudit。
- [x] `build:all` 失败时能给出缺失环境、缺失 artifact、依赖不可解析或治理未通过的明确诊断。
- [x] SDK / WASM 产物能脱离仓库 workspace 在临时项目中安装并运行。
- [x] release report 的目录归属与 AIAudit 规则一致，不再出现新增根目录治理失败。
- [x] Alpine musl 与浏览器矩阵状态在报告中有机器可读记录，且未交付项不得被写成 passed。
- [x] 文档不再把“本地分别跑通多条命令”表述为“全部闭环完成”。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| T1 | 文档收敛 | 已完成 | 本执行卡 v1.2，含当前实现与验收事实 |
| T2 | `build:all` 编排 | 已完成 | `package.json`、`scripts/build/build-all.mjs` |
| T3 | 独立安装闭环 | 已完成 | 临时项目 Node / TS / WASM smoke |
| T4 | 浏览器闭环 | 已完成 | Chromium browser gate；Firefox / WebKit 写入 release profile |
| T5 | 治理闭环 | 已完成 | `reports/` 不再以未跟踪根目录阻断 AIAudit；`.openfsn` baseline 已提交，最终 `build:all` exit 0 |
| T6 | release-grade 扩展矩阵 | 待 RFC / 环境 | Alpine musl、registry publish、浏览器扩展矩阵 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| 本机权限不足导致 native build 失败 | 误判为代码缺陷 | `build:all` 输出权限 / SDK 访问诊断，并在权限充足环境复验 |
| release report 路径未纳入治理 | AIAudit 失败 | 默认将 `/reports/` 作为生成产物忽略或在最终审计前清理；若提交 release archive，必须同步 AIAudit allowedRootDirs 与方案说明 |
| runtime 包仍是 workspace-only | 下游安装失败 | 独立安装 smoke 必须在 repo 外临时目录执行 |
| browser gate 退化为 jsdom | WASM 浏览器能力未证明 | 使用真实浏览器 runner，并记录浏览器版本 |
| Alpine musl 缺失被静默跳过 | 发布后在 Alpine 用户侧失败 | 默认写 `not_delivered` / `blocked`；若 release profile 声明覆盖 musl，未通过必须阻断 |
| publish 凭据进入仓库 | 安全事故 | token 只允许来自本地环境或 CI secret，文档与代码只写占位符 |
| `--version` 隐式默认 | 产物版本不可追溯 | `build:all` 缺少显式 semver 必须失败，除非后续新增唯一版本真源并通过审计 |

### followUpDecisions [后续处理决策]

| 事项 | 当前决策 | 后续触发条件 |
|---|---|---|
| `document-naming.misplaced` | 保留为 warning；不迁移 `docs/development/modules/_tooling/*`，避免破坏执行卡路由 | 若 AIAudit 将该 warning 提升为 failure，再统一调整开发文档路径或规则 |
| `scripts/build/*` 路径 warning | 保留 `scripts/build/` 作为构建编排源码目录；它不是构建输出目录 | 若治理规则支持精确 allowlist，再只豁免 `scripts/build/*.mjs` |
| `protected-document-sync` | 本卡即为 generator 模板与 build 工具变更的同步文档，人工确认通过 | 若后续变更字段级 SDK / Generator 规范，再同步对应 `SPEC-*` |
| `/reports/` 策略 | 继续 ignored，不随普通开发提交；报告新鲜性由 `build:all` stage 与 `check:release` schema 证明 | 若需要 release archive 入仓，另开受管流程并更新 AIAudit 根目录规则 |
| npm registry publish | 不纳入默认 `build:all`；真实 publish 必须走单独 release profile / RFC | registry 凭据、dry-run、publish、registry 安装验证均就绪 |
| Alpine musl | 默认 `not_delivered` 且非阻断；不写成 passed | 目标部署或 release profile 明确要求 `linux-x64-musl` |
| Firefox / WebKit | 默认只强制 Chromium；扩展矩阵不作为当前本地闭环阻断 | CI runner 或 release profile 明确浏览器矩阵 |
| Node / npm engine warning | 记录为环境 warning；当前 Node `22.14.0` 已通过完整 `build:all` | 工具链统一升级时对齐 package engine 与本机 Node |
| `pwsh.exe` 日志噪声 | 当前 prebuild 成功，视为非阻断噪声 | 后续清理 prebuild 工具链调用时消除 |
| clean checkout 证明 | 已修正 `artifact-version-consistency` 顺序；可后续补“删除 ignored `dist/` 后重建”增强测试 | 需要证明完全从 tracked source 重建时追加该 gate |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/build-all-closure-card: done: 新增并审计 release / SDK / WASM / governance 全闭环执行卡，列明未完成项、当前 AIAudit 阻断事实与三类勾选清单; type=doc; files=docs/docs/plan/0002-release-build-all-closure.md; tests=docs/docs/plan/0002-release-build-all-closure.md
- feature/build-all-orchestrator: done: 新增一条外部 build 命令，内部组合现有 CI、打包、release gate 与新增 smoke，并要求 `--version <semver>`; type=code; files=package.json,scripts/build/build-all.mjs; tests=scripts/build/build-all.mjs
- feature/release-report-governance: done: 解决 `reports/release/**` 未跟踪根目录导致 AIAudit `root-structure` 失败的问题，默认不提交报告产物; type=config; files=.gitignore,scripts/build/build-all.mjs; tests=scripts/build/build-all.mjs
- feature/wasm-independent-package: done: 证明 WASM / TS 包脱离 workspace 可安装运行; type=code; files=tests/build/check-independent-install.mjs; tests=tests/build/check-independent-install.mjs
- feature/runtime-package-resolution: done: 使 `@openfsn/ofsl-runtime` 以同批 artifact 形式可解析，默认不依赖 registry; type=code; files=scripts/sdk/pack.mjs,scripts/sdk/sdk-packages.mjs,generator/templates/ts_sdk/package.json.ejs,generator/templates/ts_sdk/sdk.ejs; tests=tests/build/check-independent-install.mjs
- feature/npm-registry-publish-readiness: partial: 已建立 pack smoke 与凭据外置边界；真实 publish 不属于默认 `build:all`; type=code; files=scripts,package.json; tests=tests/build/check-independent-install.mjs
- feature/alpine-musl-state: done: 在 build report 中记录 `linux-x64-musl` 状态为 `not_delivered`；是否阻断由 release profile / RFC 决定; type=code; files=scripts/build/build-all.mjs; tests=scripts/build/build-all.mjs
- feature/browser-chromium-gate: done: 补齐真实 Chromium WASM 验证; type=code; files=tests/browser/check-crypto-wasm-chromium.mjs,scripts/build/build-all.mjs; tests=tests/browser/check-crypto-wasm-chromium.mjs
- feature/blackbox-install-smoke: done: 临时空项目安装 `.tgz` 并运行 Node / TS / WASM smoke; type=code; files=tests/build/check-independent-install.mjs,scripts/build/build-all.mjs; tests=tests/build/check-independent-install.mjs

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/single-build-entry: 完整闭环必须由 `npm run build:all -- -- --version <semver>` 触发，不能要求用户手动组合多条命令; bind=feature/build-all-orchestrator
- policy/internal-orchestration-only: 多命令组合只能存在于 `scripts/build/build-all.mjs` 内部，不能成为验收入口; bind=feature/build-all-orchestrator
- policy/build-namespace: 生成、打包、发布准备相关命令必须使用 `build` / `build:*` 命名空间暴露; bind=feature/build-all-orchestrator
- policy/no-windows-command-suffix: package scripts 与文档规范入口不得使用 `npm.cmd`、硬编码 `.cmd` 或硬编码 `.exe`; bind=feature/build-all-orchestrator
- policy/explicit-version-required: `build:all` 必须要求显式 semver 版本输入，缺失、非法或多来源不一致时必须失败; bind=feature/build-all-orchestrator
- policy/no-workspace-only-release-dependency: 可发布 artifact 不得保留下游不可解析的 workspace-only 依赖; bind=feature/runtime-package-resolution,feature/wasm-independent-package
- policy/independent-install-required: 声明 SDK / WASM 可复用前必须在 repo 外临时目录执行安装与运行 smoke; bind=feature/blackbox-install-smoke,feature/wasm-independent-package
- policy/browser-gate-required: 声明浏览器 WASM 完成前必须通过真实 Chromium gate，不能用 jsdom 或 Node smoke 替代; bind=feature/browser-chromium-gate
- policy/musl-state-explicit: Alpine musl 状态必须在 build report 中明确记录为 `passed`、`failed`、`blocked` 或 `not_delivered`; bind=feature/alpine-musl-state
- policy/report-artifacts-not-submitted: 默认 `build:all` 不提交 `reports/` 生成产物；最终 AIAudit 前 `git status --short reports` 不得出现未跟踪项; bind=feature/release-report-governance
- policy/aiaudit-last-gate: `build:all` 的最后治理门禁必须包含 AIAudit，且失败时整体失败; bind=feature/release-report-governance,feature/build-all-orchestrator
- policy/no-real-publish-by-default: 默认 `build:all` 不执行真实 npm registry publish；真实发布必须使用显式命令、维护者确认、凭据外置与 RFC / release profile 前置; bind=feature/npm-registry-publish-readiness

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/build-all-final: pass: 治理 baseline 与文档收薄后重跑 `npm run build:all -- -- --version 0.1.0`，所有 stage 均 passed，最终 `aiaudit` stage passed，`reports/build/build-all-0.1.0.json` 记录 status=`passed`; covers=policy/single-build-entry,policy/aiaudit-last-gate,policy/report-artifacts-not-submitted; reviewed=Codex; datetime=2026-06-23T12:55:00+08:00
- test/build-all-functional-gates: pass: `build:all` 已通过 compiler、generator、schema、quality、runtime、crypto、wasm、native、symmetric、sdk pack、独立安装、Chromium、release gate 与 report governance；验收精确对应 `scripts/build/build-all.mjs`; covers=policy/single-build-entry,policy/browser-gate-required,policy/report-artifacts-not-submitted; reviewed=Codex; datetime=2026-06-23T12:40:00+08:00
- test/pack-and-install-smoke: pass: `pack:sdk` 产出 runtime/TS/Node 三个 `.tgz`，独立临时项目安装后 Node 与 WASM roundtrip 通过; covers=policy/independent-install-required,policy/no-workspace-only-release-dependency; reviewed=Codex; datetime=2026-06-23T12:05:00+08:00
- test/negative-diagnostics: pass: 缺失 `--version` 会 fail-fast；安装 smoke 指向不存在版本会明确报 artifact missing; covers=policy/explicit-version-required,policy/independent-install-required; reviewed=Codex; datetime=2026-06-23T11:55:00+08:00
- test/reports-root-governed: pass: `/reports/` 已加入 `.gitignore`，`git status --short -- reports` 为空，不再触发未跟踪根目录阻断; covers=policy/report-artifacts-not-submitted; reviewed=Codex; datetime=2026-06-23T11:50:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

当前处于 `T5 治理闭环已完成` 阶段。`build:all`、runtime artifact、独立安装 smoke、Chromium gate、release gate 与 `/reports/` 生成物治理均已落地；`.openfsn/aiaudit/AiAudit.config.js` 已单独提交为 `b4d5642`，最终 `npm run build:all -- -- --version 0.1.0` 返回成功。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是保持 `build:all` 作为 release / SDK / WASM 本地闭环唯一入口，并确保 build report、release audit report、artifact manifest 与 AIAudit 结论互相一致；已确认的治理 warnings 按 `risks.followUpDecisions` 处理，不重新降级当前本地闭环。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成：新增 `build:all` orchestrator、runtime `.tgz` 打包、TS/WASM 包默认 package-local `crypto.js` 解析、独立安装 smoke、真实 Chromium WASM gate、`/reports/` ignore 治理、AIAudit allowlist baseline、最终 `build:all` exit 0 复验，以及后续治理 / release-grade 扩展决策记录。后续扩展：真实 npm registry publish、Firefox/WebKit 扩展矩阵与 Alpine musl prebuild 仍按 release profile / RFC 处理。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-06-23 | 补充用户确认后的后续处理决策：AIAudit 命名 / 路径 warning、`reports/` 策略、registry publish、Alpine musl、Firefox/WebKit、Node/npm engine warning、`pwsh.exe` 日志噪声与 clean checkout 增强测试的处理边界。
- 1.2 | 2026-06-23 | 按执行卡落地 `build:all`：新增总编排、runtime artifact、独立安装 smoke、Chromium gate、`/reports/` ignore 治理与 AIAudit allowlist baseline；记录 npm 10/Windows 需 `npm run build:all -- -- --version <semver>` 才能传入 `--version`；最终 `build:all` exit 0。
- 1.1 | 2026-06-23 | 审计并修正执行卡：补当前全仓 `aiaudit audit` 因未跟踪 `reports/` 根目录失败的事实；明确 `build:all` 必须要求 `--version <semver>`；将 `reports/` 默认治理策略收敛为“不提交报告产物”；把 Chromium browser gate、runtime artifact、独立安装 smoke 与真实 publish 边界改为可判定要求。
- 1.0 | 2026-06-23 | 新增 release / SDK / WASM / governance 全闭环执行卡，定义 `npm run build:all` 为唯一外部验收入口，并列出未完成项与开发、测试、验收清单。

