---
id: ofsl-composite-product-runtime-roundtrip-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: _tooling
version: "1.1"
datetime: "2026-07-23T17:15:29+08:00"
---

# title [Composite Product Runtime Roundtrip 计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 目的、背景与边界 |
| `scope` | 允许修改范围 |
| `implementationPlan` | 实施步骤 |
| `timeline` | 里程碑 |
| `risks` | 风险与缓解 |
| `structuredRules` | 可审计约束 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/_tooling/plan/0017-ofsl-low-risk-ts-contract-closure-plan.md](0017-ofsl-low-risk-ts-contract-closure-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本计划记录 composite product runtime roundtrip 切片：让正式 product `composite` 的 C++、Java、PHP、Python 生成 SDK 能通过同一组 typed 向量调用真实 native artifact，并把 Node product matrix 的公开类型结果归一到共享 JSON expect。它用于解除 Generator/SDK/Runtime 受保护目录变更的方案文档要求。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Plan 0017 已把 composite 纳入正式 product delivery 与 Node runtime 证据，但仍明确不代表六 target runtime、正式 release、0018 RC 或 release manifest/audit report 完成。本切片继续沿用 Plan 0017 的 composite typed 向量，只补 runtime runner、SDK decoder、optional out_present 与 native export 缺口。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL Generator、SDK target、matrix 和 native delivery 维护者。读者需要知道本切片改动了哪些受保护模板、证明了哪些 runtime target，以及仍不得宣称哪些 release 边界。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本计划只覆盖 composite product runtime roundtrip focused evidence；不单独发布正式 release，不单独关闭 0018 RC，不单独生成 release manifest/audit report。C++/Java/PHP/Python runtime roundtrip 通过只证明本地工具链与当前 native artifact 下的 typed 向量可运行；正式 release、0018 RC、manifest 与 audit report 由 Plan 0018 release gate 单独证明。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 范围 | 允许修改 | 目标 |
|---|---|---|
| Native build | `cmake/ofsl-module.cmake` | Windows shared/JNI artifact 导出 runtime C ABI |
| Generator templates | `generator/templates/{cpp_sdk,java_sdk,php_sdk,python_sdk}/**` | 补 typed MatrixMain、DTO、schema decoder、optional return 与 C++ JSON reader |
| Generator model | `scripts/generator/lib/**` | 为 Java/Python MatrixMain 预生成 typed dispatch/readers |
| Matrix/adapters | `tests/framework/**` | subprocess typed args、PHP runner、JSON expect 归一化 |
| Product runtime gate | `tests/composite/native/**`、`tests/modules/composite/check-product-runtime-roundtrip.mjs` | C++/Java/PHP/Python 复跑入口 |
| 受管文档 | 本文件 | 记录本切片边界与验收 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] R1：修复 subprocess JSON typed args 协议，让非 Node runner 接收多参数 typed 请求。
- [x] R2：修复 Windows shared/JNI native artifact 导出 `ofsn_alloc` / `ofsn_free` / status runtime C ABI。
- [x] R3：修复 Java/PHP/Python typed MatrixMain 或 runner，按 SDK 公开类型构造参数并输出 JSON 响应。
- [x] R4：修复 C++ SDK composite decoder 与 optional `out_present` 调用，新增 C++ product roundtrip executable。
- [x] R5：新增 `check-product-runtime-roundtrip.mjs`，复跑 C++/Java/PHP/Python 三向量。
- [x] R6：保留 Node product matrix 归一化，避免把 SDK 公开类型差异误判为 runtime 失败。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 状态 | 交付物 |
|---|---|---|---|
| R1-R2 | runner 协议与 native export | 完成 | subprocess typed args、CMake shared/JNI runtime export |
| R3-R4 | 四 target runtime | 完成 | Java/PHP/Python runner、C++ executable |
| R5-R6 | focused gate | 完成 | product runtime script、Node matrix 归一化 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| 本地工具链差异 | Java/PHP/Python/C++ gate 可能在无工具链环境失败 | 将结论限定为本地 focused evidence，不替代 release CI |
| C++ JSON reader 仍是 SDK 局部 reader | 不能替代全仓通用 runtime codec | 仅用于 generated C++ SDK composite decode；后续通用化另起计划 |
| Node expect 归一化过宽 | 可能掩盖公开类型差异 | 只对 `expect.json` 实际值归一化 bytes/base64 与 bigint/decimal |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/no-release-claim: 本计划通过不得宣称正式 release、0018 RC、release manifest 或 audit report 完成; bind=feature/runtime-roundtrip
- policy/product-runtime-only: C++/Java/PHP/Python 证据必须调用正式 product generated SDK 与 native artifact; bind=feature/runtime-roundtrip
- policy/no-dist-hand-edit: 语义修复必须落在 Generator/CMake/tests 源头，禁止手改 `dist/**` 作为修复; bind=feature/runtime-roundtrip

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/runtime-roundtrip: done: C++/Java/PHP/Python product runtime typed vectors 通过; type=code; files=cmake/ofsl-module.cmake,generator/templates/cpp_sdk/sdk.cpp.ejs,generator/templates/java_sdk/MatrixMain.java.ejs,generator/templates/php_sdk/sdk.php.ejs,generator/templates/python_sdk/MatrixMain.py.ejs,generator/templates/python_sdk/sdk.py.ejs,tests/composite/native/cpp_main.cpp,tests/modules/composite/check-product-runtime-roundtrip.mjs; tests=tests/modules/composite/check-product-runtime-roundtrip.mjs
- feature/node-product-matrix: done: Node product matrix typed vectors 通过; type=code; files=tests/framework/assert-expect.mjs,tests/modules/composite/matrix.manifest.json; tests=tests/modules/composite/check-matrix.mjs
- feature/release-boundary: done: 本切片不单独宣称 release；正式 release、0018 RC、release manifest 与 audit report 已由 Plan 0018 formal release gate 单独闭合; type=doc; files=docs/_tooling/plan/0020-composite-product-runtime-roundtrip-plan.md; tests=docs/_tooling/plan/0020-composite-product-runtime-roundtrip-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/native-build: pass: `node scripts/native/build-module-native.mjs --module composite` exit 0，native shared/JNI/node/C++ test artifact 可构建，不证明 release; covers=policy/product-runtime-only; reviewed=codex; datetime=2026-07-23T17:15:29+08:00
- test/cpp-runtime: pass: `build/native/composite/composite_cpp_test.exe` exit 0，C++ product runtime roundtrip 通过; covers=policy/product-runtime-only; reviewed=codex; datetime=2026-07-23T17:15:29+08:00
- test/four-target-runtime: pass: `node tests/modules/composite/check-product-runtime-roundtrip.mjs` exit 0，C++/Java/PHP/Python 三向量 typed runtime 通过，不证明六 target release matrix; covers=policy/product-runtime-only,policy/no-release-claim; reviewed=codex; datetime=2026-07-23T17:15:29+08:00
- test/node-matrix: pass: `node tests/modules/composite/check-matrix.mjs` exit 0，Node product matrix 三向量通过; covers=policy/product-runtime-only; reviewed=codex; datetime=2026-07-23T17:15:29+08:00
- test/node-delivery: pass: `node tests/build/check-node-native-delivery.mjs` exit 0，Node native delivery smoke 通过，不证明 release manifest; covers=policy/no-release-claim; reviewed=codex; datetime=2026-07-23T17:15:29+08:00
- test/generator-check: pass: `node scripts/generator/generate-from-idl.mjs --check --module composite` exit 0，composite generated artifacts 与模板一致; covers=policy/no-dist-hand-edit; reviewed=codex; datetime=2026-07-23T17:15:29+08:00
- test/template-contracts: pass: `node scripts/generator/check-template-contracts.mjs` exit 0，template contract 与 registry closure 通过; covers=policy/no-dist-hand-edit; reviewed=codex; datetime=2026-07-23T17:15:29+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

focused runtime 切片已完成。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标已完成：composite product runtime 已从 Node-only evidence 推进为 C++/Java/PHP/Python focused runtime evidence，并保留本切片不单独宣称 release 的边界。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成：C++/Java/PHP/Python product runtime typed vectors、Node product matrix、native build、generator check、template contracts。正式 release、0018 RC、release manifest/audit report、WASM/browser release gate 与完整 release CI 已由 Plan 0018 formal release gate 单独闭合，本计划不重复宣称。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

| 版本 | 日期 | 变更 |
|---|---|---|
| 1.1 | 2026-07-23 | 修正验收时间戳，并同步 Plan 0018 formal release gate 已单独闭合 release/manifest/audit 边界。 |
| 1.0 | 2026-07-23 | 新增 composite product runtime roundtrip focused plan |
