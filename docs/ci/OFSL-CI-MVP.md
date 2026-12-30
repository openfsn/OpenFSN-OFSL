---
id: ofsl-ci-ofsl-ci-mvp
type: doc.workflow
protocol: aiep@1.0
template: WorkflowV1
status: active
module: docs
version: "1.51"
datetime: "2026-08-27T20:37:12+08:00"
---
# title [OFSL本地CI按变更影响分层执行失败定位与正式验收证据管理工作流]
> 要求：用一句话概括本工作流约束的核心流程。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

约束 OFSL 本地 CI 从环境检查、变更范围、CI 定义、仓库结构、质量、Compiler、Generator、产物 diff、边界到本地测试的有序门禁执行，让 AI / 人工在提交前尽早发现违反架构硬约束的变更，且不把目标态 gate 误报为当前已保护。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档（指向架构 SSOT） |
| `overview` | 本地 CI 工作流的目的、背景、目标读者与范围边界 |
| `prerequisites` | 执行本地 CI 前必须就绪的入口与前置阅读 |
| `workflowSteps` | 十道有序 gate 的执行步骤与运行模式 |
| `gates` | 各 gate 的检查条件、通过标准与失败处理 |
| `structuredRules` | 本地 CI 行为约束的 policy 条目 |
| `featureList` | 工作流各环节的可交付物 |
| `acceptanceRecords` | 各 policy 的验收记录 |
| `errorHandling` | 失败类型与处理策略 |
| `currentStatus` | 工作流当前所处阶段 |
| `versionHistory` | 版本变化记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/architecture/OFSL-Architecture.md](../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

本工作流定义 OFSL 本地开发阶段的架构门禁方案，适用于本地开发、pre-commit / pre-push、PR 前自检；云端 GitHub Actions MAY 复用同一入口，但第一目标不是发布矩阵 CI。它描述 OFSL 标准库实现仓的目标态本地门禁，并显式记录当前 checkout 的可执行 smoke gate。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本工作流存在的目的，是保障本地 CI 在提交前尽早、确定地拦截架构绕过：调用权威工具链而非重做语义判断、对当前真实 gate 与目标态 gate 严格区分、fail closed 不静默 skip、并对每个失败输出 gate / 文件 / 规则 / 修复方向，使 AI 不能在错误路径上继续堆代码，也不能把未落地能力宣称为已完成。

本地 CI 是开发期架构守门层（Local Architecture Gate）。它 MUST 做三件事：调用权威工具（通过 DSL Compiler / Generator / 测试命令获得规范判断）、阻止明显绕过（拦截手改 IR / IDL、手改生成产物、非法目录、删除 DSL 等仓库级绕过）、给 AI 快速反馈（输出明确文件、规则、修复方向）。它 MUST NOT 做三件事：不重新实现 `VerifyIRPass`（H2 / P10 要求 v1 唯一 Verify 在 IR 上执行一次）、不用 `grep` 猜 DSL / IDL 语义（权限、resource、类型、错误码等语义必须由 compiler 判断）、不声称"工程上不可绕过"（本地 CI 不能替代分支保护、Code Review 与发布矩阵）。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSL 的本地开发风险不是单个实现错误，而是 AI / 人工在提交前以手改 IR / IDL / `dist` 产物、删 DSL、乱建路径、或修改本地 CI 自身等方式绕过架构硬约束。若没有统一的本地 CI 工作流，违规变更会一路进入提交历史，等到发布矩阵才暴露，定位成本极高；更危险的是把目标态 gate 写成当前已保护，让"已防绕过"成为不成立的声明。本工作流把本地门禁收束为一条 fail-fast 的有序 gate 执行链。若当前 checkout 仍处于过渡结构，CI 脚本落地必须以 `SPEC-Repo §11` 的目标态目录为准，不得把历史脚本视为 OFSL 架构 SSOT。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

**主要读者**：在本仓库提交前执行本地门禁的 AI 协作代理与核心维护者，以及配置 pre-commit / pre-push hook 与云端 job 的工程维护者。读者需从本文获取本地 CI 的执行入口、十道逻辑 gate 的固定顺序与检查标准、目标态 gate 与当前可执行 gate 的边界，以及失败时的报告与处理方式。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

**覆盖**：本地开发阶段架构门禁的入口、运行模式、十道 gate 定义、防绕过规则、扩展机制与失败报告格式。**不覆盖**：发布级平台矩阵、coverage、sanitizer、baseline diff 与 release 报告（回到 `META-Acceptance §15` 与 `META-Governance-Release`），以及 DSL / IDL 语义判断本身（回到 DSL Compiler / Generator / `VerifyIRPass`）。**边界**：本地 CI 不替代分支保护、Code Review 与发布矩阵；目标态 gate 未落地前一律写为缺口，不得宣称当前已保护。

## prerequisites [前提条件]
> 要求：列出执行本工作流前必须具备的环境、工具、权限和状态。每项应可独立检查。

执行前先确定本次变更与所需证据；以下是按任务定位的入口，不是逐篇必读清单，已确认且未变化的内容复用：

- 当前可执行入口可运行：`npm run ci:tooling`、`npm run ci:fast` 与 `npm run ci`；`ci:tooling` 是工具链 focused 门禁，`ci:fast` 是快速行为门禁，`ci` 是唯一公开的 full profile 本地等价 CI。release 制品门禁另由 `check:release` / `build:all` 承担，禁止把 full profile 入口写成 release。
- 主链路与硬约束可读：`OFSL-Architecture §1.1` 主链路、`§1.2` H1-H5、`§4` P1-P15 可读取。
- 仓库规范可读：`SPEC-Repo §11` 仓库目录结构、`§12` 禁止行为红线可读取。
- 编译与发布规范可定位：`SPEC-Compiler §9.1/§9.2` Pass 链与 `VerifyIRPass`、`META-Acceptance §15` 发布门禁清单可读取。
- 契约与治理规范可读：`SPEC-Executable-Contracts` schema / registry / baseline 契约、`META-Governance-Release` RFC / release 报告规范可读取。
- 当前 checkout 事实已核对：`scripts/ci/ofsl-ci.mjs` 只暴露 `tooling` / `fast` / `full` profile；`package.json` 暴露 `ci:tooling` / `ci:fast` / `ci`，其中 `ci` 是唯一公开 full CI，内部 `full` profile 名称保持不变。release baseline diff / manifest / audit report 由 `npm run check:release -- <version>` 与 `npm run build:all -- -- --version <semver> --module <crypto|filesystem|ofstd|foundation> --output-root <本仓temp内独立输出根>` 负责，不得混同为普通本地 CI。

## workflowSteps [工作流步骤]
> 要求：列出工作流步骤。每步包含：步骤编号、操作说明、输入、输出、验证检查点。线性步骤必须按顺序执行；存在条件分支、并行步骤或人工审批时，必须写清进入条件、退出条件和汇合条件。复杂步骤用子节拆分。 可选用 GFM 复选框 `- [ ]` 标注可执行项；流程定义不强制。

当前执行阶段与顺序以 `scripts/ci/ofsl-ci.mjs`、`ofsl-ci-stages.mjs` 所选 profile 为准；下述十道逻辑 gate 是完整架构守门目标，不代表当前 runner 恰有十个阶段。主入口 fail-fast，失败停止依赖性下游 gate；任务继续按 `errorHandling` 定位授权范围内的问题。

### executionOrder [执行入口与顺序]
> 要求：列出当前与目标态入口，以及十道逻辑 gate 的固定执行顺序与运行模式。

步骤 1：选择入口。当前公开入口为 `npm run ci:tooling`、`npm run ci:fast` 与 `npm run ci`，均通过 `scripts/ci/ofsl-ci.mjs` fail-fast 编排。`ci` 是唯一公开的 full profile 本地等价 CI，`ci:tooling` 面向工具链 focused 改动，`ci:fast` 面向普通快速反馈。各入口不得互相替代：focused pass 不能写成 full pass，full pass 不能写成 release artifact / manifest / report 已闭环。

**命名收敛（2026-06-29）**：`test:ci` 历史别名已删除，不留兼容；OFSL 当前 npm scripts 按 OpenFSN 脚本命令约定收敛为 `check:*`、`build:*`、`pack:*`、`materialize:*`、`export:*`、`repro:*`、`install:*` 等动词在前命名。新文档和脚本不得恢复 `compiler:check`、`generator:check`、`schema:validate`、`quality:*`、`sdk:*`、`release:*` 等旧入口。

步骤 2：运行所选 profile 的现行阶段（输入：步骤 1 入口与工作区变更；输出：首个失败或全部通过；检查：退出码及对应业务断言）。完整逻辑 gate 按下列依赖顺序组织；未接入部分标为缺口，不以目标结构代证当前覆盖：

1. Environment Gate
2. Change Scope Gate
3. CI Definition Gate
4. Repository Structure Gate
5. Quality Gate
6. Compiler Gate
7. Generator Gate
8. Artifact Diff Gate
9. Boundary Gate
10. Local Test Gate

各 gate 的检查条件、通过标准与失败处理在 `gates` 节集中定义。

### ciLayering [CI 分层边界]
> 要求：明确日常、计划 / 变更 focused 与 full / release 三层边界，避免把慢速 full gate 当作每次局部改动的默认首选。

本表是项目唯一的 CI 触发条件表；先按实际影响选门禁，再确定入口。用户要求、适用 hook/CI 与受管计划的必需门禁始终保留：

| 层级 | 命令 / 名称 | 当前状态 | 使用时机 | 边界 |
|---|---|---|---|---|
| 文档 / 普通行为 | 纯文档：内容、链接、格式及 `npm run audit`；行为：`npm run ci:fast` + focused checks | 已落地 | 文案、注释、导航只做文档检查；契约、Core、C API、SDK/WASM 或模块行为变更运行 fast 与受影响检查 | 修改构建入口或参数语义仍按实际工程影响验证；fast 跳过慢速运行时/平台阶段，不能代替真实集成、候选或 release |
| 工具链 focused 门禁 | `npm run ci:tooling` + 受影响 focused checks | 已落地 | Compiler、Generator、模板、schema、registry、codegen-kit、构建脚本实现或命令行为变化 | fast 基线、codegen-kit / adapter focused 与 tooling pack；不含完整 Native/WASM/release；只改用法文字不触发产品构建 |
| 全量本地等价 CI | `npm run ci` | 已落地 | Native、共享构建或全局交付面变更，合并前适用门禁，或所属计划明确要求完整回归 | 当前覆盖 active C++ Native 与 TS/WASM 链；不得仅因“扩大信心”追加 full。复用同轮已完成的有效构建；受保护候选、fresh/完整验收条件不能降级 |
| profile / release 门禁 | 对应 `build:profiles`、`pack:sdk`、`materialize:sdk`、readback / `check:release -- <version>`；`build:all -- -- --version <semver> --module <crypto|filesystem|ofstd|foundation> --output-root <本仓temp内独立输出根>` | 正式入口已存在，结果须逐次核实 | profile 物化、候选稳定验收或发布前，按所属计划执行 | `build:all` 必须显式模块；制品/manifest/baseline/audit report/平台矩阵须绑定同一身份，full 通过不能替代；发布仍需授权 |

汇合条件：所选验证及适用必需门禁通过，才可声明对应范围通过；profile/release 另按计划核对产物、readback 与报告。开发中定向反馈，批次结束集中验证；无相关输入变化或具体未决问题时，复用有效证据并停止追加检查。

### scriptLayout [目标态目录与脚本约束]
> 要求：列出目标态 CI 脚本目录结构与主入口设计约束。

目标态 CI 脚本全部放在 `scripts/ci/`：

```text
scripts/
  ci/
    ofsl-ci.mjs
    lib/
      command.mjs
      git.mjs
      fs.mjs
      report.mjs
    gates/
      01_environment.mjs
      02_change_scope.mjs
      03_ci_definition.mjs
      04_repo_structure.mjs
      05_quality.mjs
      06_compiler.mjs
      07_generator.mjs
      08_artifact_diff.mjs
      09_boundary.mjs
      10_local_tests.mjs

baseline/
  abi/
    c_api_symbols.json
  idl/
    <module>.json
ofsl/
  schema/
    *.schema.json
  registry/
    errors.json
    verify-ir-rules.json

reports/
  ci/
    local-ci-report.json   # 本地生成，不提交
  release/
    <version>/
      audit_report.json    # release workflow 产物，见 META-Governance-Release
      artifact_manifest.json
```

设计约束：

| 项 | 规则 |
|---|---|
| 脚本语言 | Node.js ESM (`.mjs`) |
| shell 依赖 | SHOULD 只调用 `git`、`node`、项目工具命令；不得依赖 `bash`、`find`、`sha256sum` |
| 临时目录 | MUST 使用仓库根 `temp/**`；clean-checkout Generator 检查可在其中短暂物化 ignored `dist/**`，检查后必须清理，禁止写 OS temp 或项目外路径 |
| 输出 | MUST 输出 gate 名称、失败文件、规则编号、修复建议 |
| 扩展方式 | MAY 新增 gate 文件，但 MUST 在 `ofsl-ci.mjs` 显式注册；不做任意目录自动执行 |
| 跳过策略 | MUST fail closed；只有所选 profile/合同明确允许的阶段可不运行，缺工具或脚本不能静默 skip |
| 命令执行 | MUST 使用 `child_process.spawn()` 且 `shell: false`；具体模块/SDK/平台执行命令必须有局部 timeout；总构建与聚合编排不设置累计 timeout |
| 机器可读报告 | 目标态 SHOULD 写出 `reports/ci/local-ci-report.json`，供 AI / IDE 定位失败原因 |

主入口已落地，按 profile 编排当前阶段并 fail-fast；`typecheck` / `lint` 仍是显式占位。Artifact Diff / Boundary 等完整保护与发布矩阵须核对实际覆盖，不能据目标态目录宣称全部实现。tooling pack 需隔离时，使用 `npm run ci:tooling -- -- --tooling-pack-output-root <本仓temp内的新目录>`；该参数仅适用于完整 tooling，只改变最后 `pack:codegen-kit` 的 development Output。`--verify-execution` 读回同次执行须传相同参数；其余阶段、环境、顺序、预算和完整性判据不变，不构成 release receipt。

### extensionMechanism [扩展机制与复用]
> 要求：列出新增 gate 的要求与 GitHub Actions 复用边界。

新增 gate 必须满足：显式注册（在 `scripts/ci/ofsl-ci.mjs` 中加入 gate）、说明权威来源（每个 gate 文件头部注明引用的架构锚点）、不重做 Verify（语义规则必须回到 compiler / generator）、可本地执行（不依赖 GitHub 专有环境）。禁止"自动执行目录下所有脚本"，显式注册能避免 AI 新增一个未审查脚本后被 CI 自动信任。

云端 MAY 复用 `npm run ci` 作为本地等价 CI；该 job 不代表 release 级平台矩阵、coverage、sanitizer、artifact 打包；这些必须另设 job 或回到 `npm run check:release -- <version>` / `npm run build:all -- -- --version <semver> --module <crypto|filesystem|ofstd|foundation> --output-root <本仓temp内独立输出根>`。

### compilationBudgets [逐模块、SDK和平台预算]

总构建、完整CI和聚合编排不设置固定累计超时。Native单次CMake命令默认700000ms，WASM单次编译默认400000ms；TypeScript每个SDK项目独立400000ms截止，沿原Compiler API取消令牌和阶段边界检查，保留CompilerHost/DocumentRegistry批次复用。TS取消是协作式，不能冒充进程强杀。

聚合build:sdk、Runtime双平台套件、SDK owner套件、OFSTD Native/WASM/matrix，以及会编译多个模块/SDK/平台的契约测试组合（包与交付、Generator模板、C++ canonical adapter、可执行契约、OFSTD evidence blockers、WASM路径映射、crypto矩阵）不套外层累计预算；具体编译、测试用例和独立静态检查仍保留原局部预算。OFSTD原子运行器不共享30分钟累计截止，具体契约单元/adapter测试分别起算原局部30分钟，composition编译由下层Native/WASM/SDK项目预算约束。

先用原入口真实执行full，自动记录execution及其原字节引用；Windows/npm10传参使用三段--。例如：

```powershell
npm run ci -- -- --execution-reference-output temp/<本批>/full-ci-reference.json
$env:OPENFSN_OFSL_CI_EXECUTION_REFERENCE = "temp/<本批>/full-ci-reference.json"
aiaudit acceptance run --command-id ofsl.full-ci --json
```

输出根等布局须在真实执行与读回时一致。ofsl.full-ci由PATH中的Node加载其安装目录下同一npm-cli.js，执行相同npm run ci包装下原CI入口的--verify-recorded-execution；该登记避免Windows下直接启动npm入口失败，沿原verifyOfslCiExecution检查当前源码、工具、环境、布局、原始日志和产物；要求executionComplete=true、必需stage精确真实执行且无复用。受合同允许的平台条件与partial/metadata字段原样报告，不提升为可复用、全平台或release GO。AIAudit读回有独立的短时校验预算，不包住实际编译。旧--verify-execution仍保留原诊断读回语义。 跨工具调用执行时，调用方须在实际full开始前固定可重现的子进程环境；本批明确固定CODEX_TOOL_CALL_ID和PKG_EXECPATH两个空字符串，后续读回保持同值。前者是每次调用变化的标识；后者是打包版AIAudit 0.1.81向外部子进程设置的既有保护值。当前PowerShell 7.6.5/.NET 10.0.11将SetEnvironmentVariable(name,null,Process)保留为空串而非删除；不得事后忽略或改写旧记录中的未知环境身份。 from-build读回须复用原resolveCiChildEnvironment产出的布局环境序列化值；等价JSON的键序/路径表示不等于同一环境字节，不能事后忽略。

上例真实full开始前及后续读回前，使用相同的显式环境设置；以下仅影响当前PowerShell及其子进程：

```powershell
[Environment]::SetEnvironmentVariable("CODEX_TOOL_CALL_ID", "", "Process")
[Environment]::SetEnvironmentVariable("PKG_EXECPATH", "", "Process")
```

OFSTD evidence blockers组含真实编译和进程树/CIM验证，沿原stage清单按测试文件串行（--test-concurrency=1）；12个必需文件全部保留。单文件内用于验证有界编译调度的并发、原单元预算、首错与残余未知断言不变；该组没有累计超时。其余独立测试组沿既有分层和并发配置，不将总耗时当作单个编译超限。
## gates [门禁检查点]
> 要求：列出工作流中的关键门禁。每个门禁包含：位置（在哪两步之间或哪个分支节点）、检查条件、通过标准、失败处理。能自动化验证的门禁必须写出命令或检查项；必须人工判断的门禁必须写出负责人角色、判定依据和记录方式。

下表是完整逻辑 gate 的检查标准与现行覆盖说明；实际命中阶段按所选 profile 执行。首个失败以终端和本次实际报告为准；机器报告未产出时明确缺失，不能凭目标报告路径宣称已有证据。

| Gate | 位置 | 检查要点 | 失败处理 |
|---|---|---|---|
| Environment | 第 1 道 | Node.js 版本、仓库根目录、必要命令可执行、工作区可读三类变更、`reports/ci/` 可创建不提交 | fail-fast |
| Change Scope | 第 2 道 | diff 纳入四类变更；删 DSL / 手改 IR / IDL / `dist/**` / C API 头 / 新增白名单外模块 MUST fail；参照 `SPEC-Repo §11` 目录白名单 | fail-fast |
| CI Definition | 第 3 道 | 检查 `scripts/ci/**`、`package.json`、`pnpm-lock.yaml`、`.husky/**`、`.github/workflows/**` 是否改动；削弱 `ci` MUST fail；混改 SHOULD fail | fail-fast |
| Repo Structure | 第 4 道 | 命名 / 产物位置（SPEC-Repo §11 / OFSL-Architecture §1.1 / SPEC-Compiler §9.4）；MUST NOT 用字符串搜索判断 DSL 语义（属 `VerifyIRPass`） | fail-fast |
| Quality | 第 5 道 | 当前有 `validate:schema`、VerifyIR/error/source-comment/template/SDK-target checks 及 executable contracts；按所选 profile 执行，脚本存在不代表每次改动都须全跑 | fail-fast |
| Compiler | 第 6 道 | `check:compiler` 当前为 `--check --all-modules --profile v2`；检查范围以正式脚本/报告为准，禁止 CI 重解析 DSL AST | fail-fast |
| Generator | 第 7 道 | 公开 `check:generator` 默认只覆盖active14；兼容范围显式all17。candidate mode遇到v1/v2 mixed jobs须写盘前fail-fast；active14 evidence-only仅允许`--check-only --reuse-generated --candidate-manifest`逐字节核对并刷新freshness | fail-fast |
| Artifact Diff | 第 8 道 | Compiler/Generator 已有 check；完整 IR/IDL/C API/generated 漂移保护须逐项核对，不把局部确定性检查等同完整 gate。禁止手改生成物规避源头 | fail-fast |
| Boundary | 第 9 道 | 目标完整保护：Generator 不读 DSL、C API 不 include 业务头、SDK 依赖及 exports/符号一致；已有 focused 覆盖按报告确认，不能用 grep 或部分通过证明 multi-wasm/全部边界闭合 | fail-fast |
| Local Test | 第 10 道 | 当前 full 按 runner 验证 active Native/WASM、Runtime、SDK 与矩阵；发布平台/coverage/sanitizer 等仍由 `META-Acceptance §15` 及所属计划判定 | fail-fast |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义工作流约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；每条约束必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### baselineRules [基础门禁规则]

- policy/fixed-gate-order-fail-fast: 当前 runner 按所选 profile 的正式 stage 顺序 fail-fast，十道逻辑 gate 作为完整目标保持依赖顺序；失败停止依赖性后续 gate，授权内诊断修复继续; bind=feature/ci-entry,feature/gate-suite
- policy/call-authoritative-tools: 语义判断必须调用 DSL Compiler / Generator / 测试命令，禁止重新实现 `VerifyIRPass` 或用 grep 猜 DSL / IDL 语义; bind=feature/gate-suite
- policy/no-bypass-change-scope: Change Scope MUST纳入已提交未推送/staged/unstaged/untracked；删DSL、手改IR/IDL/dist/C API头或新增白名单外模块 MUST fail; bind=feature/gate-suite
- policy/no-weaken-ci-definition: 禁止在同一轮任务中删除或削弱 `ci` 及子脚本、把 hook 改成空命令、或将 CI 定义与业务代码混改而不拆分单独评审; bind=feature/gate-suite
- policy/target-gate-not-claimed: Artifact Diff/Boundary/发布矩阵等目标gate未落地必须写缺口；现有`ofsl-ci.mjs`不等于发布级保护; bind=feature/target-state
- policy/release-gate-not-replaced: 本地CI不得替代release matrix；coverage/sanitizer/跨平台/baseline/报告回到`META-Acceptance §15`与`META-Governance-Release`; bind=feature/target-state
- policy/ci-layer-boundaries: CI 触发条件唯一按 ciLayering 表区分文档检查、ci:tooling、ci:fast、ci full 与 profile/release；保留用户/现有 hook/CI/计划必需门禁，不因局部改动或扩大信心自动全量; bind=feature/ci-layering
### scalableGateRules [可扩展门禁规则]

- policy/scalable-composition-gate: OFSTD多模块Native/WASM验收MUST按lane使用单一composition CMake graph、保留Generator check/CMake依赖/WASM freshness并采用固定上限的focused并发；同一checkout统一门禁MUST不高于9分钟且不高于17分钟基线55%; bind=feature/ci-layering,feature/ofstd-gate-scalability
- policy/no-unlanded-profile-claim: 未在`package.json`与`ofsl-ci.mjs`暴露的CI profile必须标为待对齐/保留名，不得写为当前入口; bind=feature/ci-layering,feature/target-state
- policy/generator-clean-checkout: clean checkout 无根 `dist/` 时须核对 tracked 产物，仅在仓内 `temp/**` 复核 ignored `dist/**`；现存 `dist/` 或显式 out-dir 对 missing / stale fail closed; bind=feature/generator-clean-checkout,feature/gate-suite
- policy/generator-active-default: 公开 `check:generator` MUST 默认仅覆盖active 14模块；17模块兼容范围必须显式`--all-modules --allow-partial-dist`，差集精确为`composite/language/storage`; bind=feature/generator-check-scope,feature/gate-suite
- policy/fail-closed-no-silent-skip: 必须 fail closed；仅所选 profile/合同明确允许的阶段可不运行，缺工具/脚本不得静默 skip；candidate mode 不因 all-modules 含 v1 而降级，具体执行单元须 shell:false 且有局部 timeout，总构建/完整CI/聚合编排无固定累计超时; bind=feature/gate-suite
- policy/explicit-gate-registration: 新增 gate 必须在 `ofsl-ci.mjs` 显式注册并注明权威锚点，禁止自动执行目录下所有脚本; bind=feature/extension
- policy/readable-failure-report: 每个失败必须输出 gate、文件、规则编号、修复方向，目标态终端输出与 `reports/ci/local-ci-report.json` 必须指向同一首个失败; bind=feature/report

## featureList [可交付物]
> 要求：以 feature/<id> 单行条目罗列各步骤的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### layeringFeatures [分层功能]

- feature/ci-entry: done: 当前 `ci:tooling` / `ci:fast` / `ci` 与 release 入口定义; type=doc; files=docs/ci/OFSL-CI-MVP.md; tests=tests/build/ci-profile-contract.test.mjs
- feature/ci-layering: done: 工具链 focused、日常快速、full profile 与 release gate 的分层边界和慢阶段提醒; type=doc; files=docs/ci/OFSL-CI-MVP.md; tests=tests/build/ci-profile-contract.test.mjs
- feature/ofstd-gate-scalability: done: OFSTD 11 units已按Native/WASM各一composition graph构建，Collections/Execution复用产物，Wave/Bindings采用3/2固定并发上限并输出不进入digest的结构化耗时; type=code; files=CMakeLists.txt,cmake/ofsl-module.cmake,scripts/cmake/module-set-build-plan.mjs,scripts/native/build-module-native.mjs,scripts/wasm/build-module-wasm.mjs,tests/ofstd; tests=tests/runtime/ofstdCompositionBuildGraph.test.mjs,tests/ofstd/v2/ofstdGreenEvidence.test.mjs,tests/ofstd/v2/run-ofstd-green.mjs
### implementationFeatures [实现功能]

- feature/generator-clean-checkout: done: clean checkout 可验证 Generator 渲染与 tracked 非 dist 产物，现存 dist / 显式 out-dir 保持严格 missing / stale 语义; type=code; files=scripts/generator/generate-from-idl.mjs,scripts/generator/lib/artifact-checker.mjs; tests=tests/build/generator-clean-checkout.test.mjs
- feature/generator-check-scope: done: active14/all17范围、mixed candidate写盘前fail-fast及active14 check-only/reuse-generated evidence-only freshness closure已实现; type=code; files=scripts/generator/generate-from-idl.mjs,scripts/generator/lib/generation-observation.mjs; tests=tests/generator/activeGeneratorScope.test.mjs,tests/generator/candidateEvidenceMode.test.mjs,tests/migration/v2/generatorInputFreshness.test.mjs
- feature/gate-suite: done: 十道逻辑 gate 的检查条件、通过标准与失败处理; type=doc; files=docs/ci/OFSL-CI-MVP.md; tests=docs/ci/OFSL-CI-MVP.md
- feature/target-state: done: 目标态 gate 与缺口标注及发布门禁不替代规则; type=doc; files=docs/ci/OFSL-CI-MVP.md; tests=docs/ci/OFSL-CI-MVP.md
- feature/extension: done: 新增 gate 显式注册机制与 GitHub Actions 复用边界; type=doc; files=docs/ci/OFSL-CI-MVP.md; tests=docs/ci/OFSL-CI-MVP.md
- feature/report: done: 机器可读失败报告格式与首个失败一致性要求; type=doc; files=docs/ci/OFSL-CI-MVP.md; tests=docs/ci/OFSL-CI-MVP.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录各门禁和步骤的验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

### currentV2Records [当前V2记录]

- test/batch-f-focused-candidate: pass: handoff23/23,BatchA351/20,fast16/16,ofstdCaseGraph4/3；active14候选318、all17兼容357、anchor235、case15同源，protected restart已按新r1→r2闭合并由同runOFSTD r3绑定; tests=tests/migration/v2/contractReceiptHandoff.test.mjs,tests/migration/v2/batchA.test.mjs,tests/migration/v2/batchFCandidateMaterialization.test.mjs,tests/migration/v2/ofstdCaseAllocation.test.mjs; covers=policy/ci-layer-boundaries,policy/fail-closed-no-silent-skip; reviewed=integrator; datetime=2026-08-27T18:52:53+08:00
- test/ofstd-scalable-unified-gate: pass: cold composition178802ms、warm43454ms；unified热稳态399630ms、连续高负载最终491416ms，低于540000ms且为17分钟基线48.2%；Native/WASM各102且0 skipped，精确r3 digest以canonical receipt为准; tests=tests/runtime/ofstdCompositionBuildGraph.test.mjs,tests/ofstd/v2/ofstdGreenEvidence.test.mjs,tests/ofstd/v2/run-ofstd-green.mjs; covers=policy/scalable-composition-gate,policy/ci-layer-boundaries,policy/fail-closed-no-silent-skip; reviewed=integrator; datetime=2026-08-27T18:18:18+08:00
### historicalRecords [历史记录]

- test/typed-adapter-candidate-gates: pass: focused114=111/0/3skip,tooling18/18,fast16/16；唯一typed adapter、freshness、mixed fail-fast/evidence-only通过; tests=tests/generator/v2CppCanonicalTypedAdapter.test.mjs,tests/generator/candidateEvidenceMode.test.mjs,tests/migration/v2/generatorInputFreshness.test.mjs; covers=policy/ci-layer-boundaries,policy/fail-closed-no-silent-skip; reviewed=integrator; datetime=2026-08-26T19:56:45+08:00
- test/batch-d-runtime-ci-fast: pass: 7/6/0/W1,sc539,a b0/w5/p1/debt,f0 u/c3/e19/v23,BA2 338/1/26,x0 60/5/3/14,R4=one/tmo/s0,allT/tmp/proc/art0; tests=tests/runtime/batchDRuntimeFoundation.test.mjs,tests/runtime/resolveNativeTools.test.mjs; covers=policy/fail-closed-no-silent-skip,policy/ci-layer-boundaries; reviewed=integrator; datetime=2026-08-25T02:04:51+08:00
- test/generator-active-default: pass: C196/190/0f/6env,a168/14/all204/17/tool18; tests=tests/generator/activeGeneratorScope.test.mjs; covers=policy/generator-active-default; reviewed=integrator; datetime=2026-08-24T23:27:45+08:00
- test/generator-clean-checkout: pass: clean8/8; covers=policy/generator-clean-checkout,policy/fail-closed-no-silent-skip; tests=tests/build/generator-clean-checkout.test.mjs; reviewed=主代理; datetime=2026-08-23T10:25:00+08:00

## errorHandling [异常处理]
> 要求：说明工作流执行中遇到异常时的处理策略：回滚、跳过、人工介入的判定条件和操作步骤。

工作流执行中遇到异常时按失败类型采用对应策略，统一原则是 fail-fast、fail closed、显式报告、不静默 skip、不误判：

| 失败类型 | 处理（判定条件与操作） |
|---|---|
| 某道 gate 失败 | runner 停止依赖性下游 gate；保留 gate/文件/规则/输出，区分产品、runner/夹具、超时、失鲜和环境，在授权 owner 修复后复验原故障及直接影响；连锁错误先按根因去重 |
| 缺少工具或脚本 | 核对入口、cwd/PATH/版本后 fail closed；除所选 profile 明确允许范围外不得静默 skip，不自动安装 |
| 目标态 gate 未落地 | 明确列为缺口，不宣称当前已保护或已闭环 |
| baseline / release 能力未成链 | 写为目标态 / release gate，回到 `META-Acceptance §15` 与 `META-Governance-Release`，不宣称 breaking change 已自动阻断 |
| CI 定义被改动 | 报告标记 `ci_definition_changed: true`；与业务代码混改 SHOULD fail 要求拆分；削弱门禁 MUST fail |
| 环境 / sandbox 阻塞 | 说明环境阻塞，不把失败误判为实现问题 |

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active 状态，是本地 CI 入口、触发条件和失败处理的权威说明；不保存产品候选 GO。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持文档分层与现行 npm scripts/profile 一致；局部反馈、full、候选物化和 release 各按其合同取证。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

2026-10-29 统一文档/行为/tooling/full/release 触发条件，校正现行 Compiler 与 active target 描述。Plan0042 实施、Plan0045 批次验收和 Plan0046 配置产物状态从开发索引路由；本节不复制历史 GREEN、阶段计数或预算成绩，原验收记录保留其历史语境。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

1.51 | 2026-11-01 | 同版本同步逐模块/SDK/平台预算，取消聚合累计限时，明确真实full执行与严格原件读回。
1.51 补充 | 2026-10-29 | 修复标题，统一按影响触发门禁，区分逻辑目标与现行 runner，明确失败恢复和 tooling pack 隔离；历史验收记录保留。
- 1.51 | 2026-08-27 | Generator通用bridge修复后重签contract r1→r2与OFSTD r3；最终统一门禁360667ms并恢复Plan0003。
- 1.50 | 2026-08-27 | 记录protected contract r1→r2、OFSTD r3与可扩展统一门禁：每lane单一composition graph、有界并发、cold/warm及连续负载预算通过；Plan0003恢复，full/release仍待。
- 1.48 | 2026-08-26 | focused/tooling/fast与audit b0闭合CONTRACT_GREEN/r2并恢复Plan0036 Wave1；final precommit绑定待签发，full/release仍待。
- 1.47 | 2026-08-26 | 记录typed adapter/freshness临时门禁与all-modules mixed fail-fast、active14 evidence-only恢复；历史合同失效，proof/restart待。
- 1.46 | 2026-08-26 | 历史CONTRACT_GREEN/r2签发；后因Generator/adapter受保护输入变化失效。
- 1.45 | 2026-08-26 | 补记 Collections typed carriers/List返回值、focused14/14与tooling18/18；四条canonical evidence路径不变，current r1等待proof/重签。
- 1.44 | 2026-08-26 | canonical evidence纳入ofstdCaseGraph4/3与同源tests集合；旧r2 superseded，current r1等待proof/重签。
- 1.43 | 2026-08-26 | 记录Collections19/24、anchor158与focused108/108的r2合同层证据；不扩大为OFSTD/full/release GREEN。
- 1.42 | 2026-08-25 | P1 文件预算修复后刷新 F focused/candidate事实；full CI 与 release仍非GREEN。
- 1.41 | 2026-08-25 | 同步F focused/candidate基础与Plan0036阻塞；full CI非GREEN。
- 1.23-1.40 | 2026-08-24/25 | C/D、active14/all17、runtime历史；非release。
- 1.0-1.22 | 2026-06-03/2026-08-23 | CI入口、composite fixture/full分层与模板迁移历史；均非release证据。
