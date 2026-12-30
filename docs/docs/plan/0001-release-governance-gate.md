---
id: ofsl-development-modules-tooling-release-governance-gate
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: docs
version: "1.5"
datetime: "2026-06-26T12:10:00+08:00"
---

# title [release 治理工具链执行卡（baseline / manifest / audit_report / release gate）]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**地位**：工具链开发执行卡；不是架构 SSOT，不替代 `docs/architecture/META-Governance-Release.md` 与 `META-Acceptance.md`。
**适用范围**：把 `META-Governance-Release.md` 已定义、但仓库尚无执行工具的 release 治理流程落成可运行脚本：`baseline/` 归档与 add-only diff、`artifact_manifest.json`、`audit_report.json` 生成与 release gate 编排，首版以 `crypto` 为目标模块。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 目的、背景、目标读者、范围与边界 |
| `scope` | 本卡允许和禁止的改动面 |
| `implementationPlan` | 可验证的工具链落地步骤 |
| `timeline` | 关键里程碑与交付物 |
| `risks` | 剩余风险与禁止宣称事项 |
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

`META-Governance-Release.md` 已把 RFC、baseline、artifact manifest、audit report 的目录、状态机、schema 与阻断项枚举定义为 SSOT，`ofsl/schema/artifact-manifest.v1.schema.json` 与 `audit-report.v1.schema.json` 也已存在，但仓库**没有任何执行工具**把这些规范跑成制品。本卡约束阶段③工作流 A：实现 baseline 归档与 add-only diff、artifact manifest 与 audit report 生成、release gate 编排脚本，并接入 `package.json`，使「治理可执行、发布门禁可离线审计」。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`crypto` 已完成本地 MVP、Native 三路径、浏览器 WASM 本地集成 gate 与对称加密 + SDK tgz 打包（见 `../../crypto/plan/0003-crypto-overview.md`、`../../crypto/plan/0002-symmetric-sdk-pack.md`），`docs/crypto/plan/0003-crypto-overview.md` 留有 `feature/crypto-release-gate: pending`、实施计划留有「发布前补齐 baseline diff / artifact manifest / audit report」。当前 `package.json` 仅有本地 `ci` 聚合门禁，无 `release:*` 命令；`baseline/` 目录与 `reports/release/` 归档均不存在。本卡承接该缺口，作为首张 `_tooling` 工具链执行卡。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

读者是维护 release 工具链、CI 门禁与发布归档的协作者；阅读目标是判断 release 治理工具链已落地什么、`audit_report` 的 gate 状态如何如实映射当前能力、coverage（TS/Node runtime + 生成 SDK wrapper 经 c8、C++ Core 经 llvm-cov）与 sanitizer（C++ ASAN+UBSAN）如何真实测量并按 §15 门槛判定、哪些 gate（浏览器矩阵）仍为目标态，以及 WASM/npm 独立装包为何挂为 RFC 范畴。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本卡覆盖 release 治理**执行工具**（baseline 抽取/diff、manifest、audit report、release gate 编排）及其 `package.json` 接入、对 `crypto` 的首次跑通，以及 coverage / sanitizer gate 的真实落地（TS/Node c8、C++ llvm-cov、C++ ASAN+UBSAN，按 §15 现值门槛判定）；不修改 `META-Governance-Release.md` 治理语义、不修改两个 release schema、不降低也不抬高 `META-Acceptance §15` 发布门禁、不新增 H1-H5 / P1-P15。**不覆盖**：npm 注册表正式发布、`workspace:*` runtime 依赖的独立装包改写、Alpine musl 预编译、浏览器矩阵 gate——这些属阶段③工作流 B，触发 RFC / 凭据 / 环境前置，单独处置。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 路径 | 动作 | 边界 |
|---|---|---|
| `scripts/release/extract-baseline.mjs` | 新增 | 抽取 IDL / C API symbols / WASM exports baseline |
| `scripts/release/diff-baseline.mjs` | 新增 | 对上一版本做 add-only diff，输出 breaking 判定 |
| `scripts/release/build-manifest.mjs` | 新增 | 扫描产物生成 `artifact_manifest.json` 并 schema 校验 |
| `scripts/release/build-audit-report.mjs` | 新增/修改 | 收集 gate 结果生成 `audit_report.json` 并 schema 校验；接入真实 coverage / sanitizer gate |
| `scripts/release/release-gate.mjs` | 新增 | 编排上述步骤，按阻断项决定退出码 |
| `scripts/release/coverage-ts.mjs` | 新增/修改 | TS/Node SDK 覆盖率 gate（c8；纳管 runtime、WASM TS SDK wrapper、Node N-API SDK wrapper；§15 行≥75%/分支≥65%） |
| `scripts/release/coverage-cpp.mjs` | 新增 | C++ Core 覆盖率 gate（clang 插桩 + llvm-cov，§15 行≥80%/分支≥70%） |
| `scripts/release/sanitizer-cpp.mjs` | 新增 | C++ ASAN+UBSAN gate（Emscripten wasm 运行时，零报告要求） |
| `scripts/release/lib/*.mjs` | 新增 | sha256 / canonical JSON / 解析、LLVM / emsdk 工具解析、C++ 插桩构建等共享小工具，单一职责 |
| `tests/crypto/check-crypto-wasm.mjs` / `tests/crypto/native/run-node.mjs` | 修改 | coverage 模式保留临时 TS/Node SDK wrapper，供 c8 真实纳管；普通测试仍清理临时目录 |
| `tests/crypto/native/cpp_core_suite.cpp` | 新增 | C++ Core + C API ABI 覆盖率 / sanitizer 测试入口（全能力 + 错误分支） |
| `package.json` | 修改 | 新增 `c8` devDependency（TS/Node 覆盖率工具） |
| `baseline/idl/<version>/crypto.json` | 新增（工具产物） | 仅 release workflow 生成，普通 PR 改动须标记高风险 |
| `baseline/abi/<version>/crypto/*.json` | 新增（工具产物） | C API symbols + wasm exports |
| `reports/release/<version>/artifact_manifest.json` | 新增（工具产物） | 满足 `artifact-manifest.v1.schema.json` |
| `reports/release/<version>/audit_report.json` | 新增（工具产物） | 满足 `audit-report.v1.schema.json` |
| `package.json` | 修改 | 新增 `extract:release-baseline` / `diff:release` / `build:release-manifest` / `build:release-audit` / `check:release` |
| `docs/docs/plan/0001-release-governance-gate.md` | 新增 | 本执行卡 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] `scripts/release/lib/release-utils.mjs`：sha256（十六进制小写）、canonical JSON（UTF-8 无 BOM、key 排序）、C API 头 `ofsn_*` 声明解析、`exports.cmake` 解析、gate 执行与 schema 校验等共享小工具。
- [x] `extract-baseline.mjs <version>`：把 `ofsl/idl/crypto/crypto.json` 规范化写入 `baseline/idl/<version>/crypto.json`；解析 `cpp/c_api/ofsn_crypto.h` 写 `c_api_symbols.json`（7 符号）；解析 `dist/wasm/crypto/exports.cmake` 写 `wasm_exports.json`。
- [x] `diff-baseline.mjs <fromVersion>`：IDL `types` / `services.functions` / `errors.values` 与 ABI 符号只允许末尾追加；删除 / 改签名 / 改顺序 / 缺符号判 `IDL_BREAKING_CHANGE` / `ABI_BREAKING_CHANGE`；无 baseline 上一版本时按「首版无可比」处理（含正负向测试证据）。
- [x] `build-manifest.mjs <version>`：扫描 `dist/wasm/crypto/*`、`dist/_artifacts/*.tgz`、`cpp/c_api/ofsn_crypto.h` 等产物，逐项算 `sha256`/`sizeBytes`，采集 `toolVersions`（node / npm）、完整 40 位 `gitCommit`，写 manifest 并经内置 schema 校验器校验通过。
- [x] `build-audit-report.mjs <version>`：`gates[]` 含 schema/compiler/generator/baseline/native/wasm/crosslang/coverage/sanitizer；全部 gate 跑真实命令或测量取 pass/fail，写 report 并 schema 校验。
- [x] `coverage-ts.mjs` / `coverage-cpp.mjs` / `sanitizer-cpp.mjs`：TS/Node 用 c8 测 runtime + 生成的 WASM TS SDK wrapper + Node N-API SDK wrapper（行 97.19%/分支 91.66%）；C++ Core 用 emsdk clang + llvm-cov（行 91.09%/分支 76%）；ASAN+UBSAN 用 Emscripten 同源 wasm 运行时跑 `cpp_core_suite.cpp` 零报告。
- [x] `release-gate.mjs <version>`：编排命令 gate→diff→manifest→audit；任一 `severity: ERROR` 阻断项令进程非零退出；禁止环境变量绕过 breaking diff，`check:release --quick` 直接拒绝，`build:release-audit --quick` 只能生成带阻断项的诊断报告。
- [x] `package.json` 接入 `extract:release-baseline/diff/manifest/audit/gate` 并新增 `c8` devDependency；以 `crypto` `0.1.0` 跑通：命令 gate 全 passed、baseline passed、coverage 与 sanitizer 真实测量达标，`check:release` 结论 **PASSED**；门槛按 §15 现值未改动。
- [ ] npm 注册表发布、`workspace:*` runtime 独立装包、Alpine musl 预编译（阶段③工作流 B，RFC 范畴，不在本卡）。
- [ ] 浏览器矩阵 gate 落地，以及 coverage/sanitizer 是否纳入 `npm run ci` 聚合门禁（当前 release gate 仍为按需独立命令，本地 `ci` 保持全绿）。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| baseline 工具 | IDL/ABI/WASM baseline 抽取 + add-only diff | 已完成 | `extract-baseline.mjs`、`diff-baseline.mjs`、`baseline/**` |
| 制品报告 | manifest + audit_report schema 校验通过 | 已完成 | `build-manifest.mjs`、`build-audit-report.mjs`、`reports/release/**` |
| release gate | 编排脚本按阻断项决定退出码 | 已完成 | `release-gate.mjs`、`package.json` `release:*` |
| coverage/sanitizer | TS/Node c8 + C++ llvm-cov 覆盖率、C++ ASAN+UBSAN 真实落地达标 | 已完成 | `coverage-ts.mjs`、`coverage-cpp.mjs`、`sanitizer-cpp.mjs`、`cpp_core_suite.cpp` |
| 工作流 B | npm 发布 / 独立装包 / musl / 浏览器矩阵 | 未排期 | RFC + 凭据 + CI 环境 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解 |
|---|---|
| C API 符号解析用轻量文本解析，复杂声明可能漏判 | 首版仅解析 `ofsn_*` 顶层函数声明；解析失败必须 fail 而非静默跳过；如需更强健解析另起决策（libclang） |
| `--quick` 诊断模式被误当成 release 通过依据 | `check:release --quick` 直接拒绝；`build:release-audit --quick` 中所有 mandatory gate 记 `skipped` 且写入 `ERROR` 阻断项，报告状态不得为 `passed` |
| coverage / sanitizer 数值随测试向量与平台变动 | 覆盖率/零报告由真实编译运行测量，TS/Node coverage 同时纳管 runtime、WASM TS SDK wrapper 与 Node N-API SDK wrapper；工具链缺失才 `skipped` 并入阻断；门槛按 §15 现值硬编码，禁止伪造 `passed` 或降门槛凑数（P 线 gate-layering） |
| sanitizer 走 Emscripten wasm 轨（非原生 clang） | 原生 clang-23 asan 插桩与系统 MSVC asan 运行时 ABI 不兼容；Emscripten 自带同源 wasm asan/ubsan 运行时，测的是 C++ Core 同一份源码的 WASM 轨（H5），与 native 覆盖率互补 |
| emsdk 本地路径在不同平台布局不同 | `emsdk-toolchain.mjs` 按 `process.platform` 选择 `node`/`python`/`em++` 后缀，并用 `path.delimiter` 拼接 PATH；工具链缺失仍如实阻断 |
| baseline 被普通 PR 人工改写 | baseline 只由 release workflow 生成；普通 PR 改 `baseline/**` 须标记高风险（见 `META-Governance-Release §12`） |
| 工作流 B 误被当作本卡范围执行 | npm 发布 / 独立装包 / musl 明确出 scope，需 RFC + 凭据 + 环境，单独执行卡或 RFC 承接 |
| 变更面较大且新增 `_tooling` 范围 | 本卡作为方案依据，满足 change-size / protected-changes |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/release-baseline-tooling: done: baseline 抽取与 add-only diff（IDL / C API symbols / WASM exports）; type=code; files=scripts/release/extract-baseline.mjs,scripts/release/diff-baseline.mjs,scripts/release/lib/release-utils.mjs; tests=package.json
- feature/release-manifest-tooling: done: artifact manifest 生成并经 schema 校验; type=code; files=scripts/release/build-manifest.mjs; tests=ofsl/schema/artifact-manifest.v1.schema.json
- feature/release-audit-report-tooling: done: audit report 生成、gate 状态如实映射与 schema 校验，quick 诊断模式不得产出 release passed 报告; type=code; files=scripts/release/build-audit-report.mjs; tests=ofsl/schema/audit-report.v1.schema.json
- feature/release-gate-orchestrator: done: release gate 编排与阻断退出码、package.json 接入; type=code; files=scripts/release/release-gate.mjs,package.json; tests=package.json
- feature/coverage-gate: done: TS/Node（c8，runtime + WASM TS SDK wrapper + Node N-API SDK wrapper）与 C++ Core（clang 插桩 + llvm-cov）覆盖率真实测量并按 §15 门槛判定; type=code; files=scripts/release/coverage-ts.mjs,scripts/release/coverage-cpp.mjs,scripts/release/lib/llvm-toolchain.mjs,scripts/release/lib/cpp-instrumented-build.mjs,tests/crypto/check-crypto-wasm.mjs,tests/crypto/native/run-node.mjs; tests=tests/runtime/check-ofsl-runtime.mjs,tests/crypto/check-crypto-wasm.mjs,tests/crypto/native/run-node.mjs,tests/crypto/native/cpp_core_suite.cpp
- feature/sanitizer-gate: done: C++ Core + C API ABI 在 ASAN+UBSAN（Emscripten wasm 运行时）下零报告，emsdk 探测兼容 Windows / POSIX 路径布局; type=code; files=scripts/release/sanitizer-cpp.mjs,scripts/release/lib/emsdk-toolchain.mjs; tests=tests/crypto/native/cpp_core_suite.cpp
- feature/wasm-track-independent-pack: blocked: WASM/npm 轨独立装包与注册表发布，需 RFC + 凭据 + 环境; type=doc; files=docs/docs/plan/0001-release-governance-gate.md; tests=package.json

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/release-schema-conformance: manifest 与 audit_report 产物必须分别通过 `artifact-manifest.v1.schema.json` 与 `audit-report.v1.schema.json`，阻断项 code 只能取 `META-Governance-Release §6.5` 枚举; bind=feature/release-manifest-tooling,feature/release-audit-report-tooling
- policy/baseline-add-only-diff: baseline diff 只允许末尾 add-only，删除/改签名/改顺序/缺符号即判 breaking，无 accepted RFC 时 release gate 必须 fail; bind=feature/release-baseline-tooling,feature/release-gate-orchestrator
- policy/honest-gate-status: 未落地、工具链缺失或 quick 诊断跳过的 gate 必须如实记 `skipped`/`failed` 并据此阻断，禁止伪造 `passed`; bind=feature/release-audit-report-tooling,feature/coverage-gate,feature/sanitizer-gate
- policy/coverage-sanitizer-thresholds: coverage 数值由 c8 / llvm-cov 真实测量、sanitizer 由真实编译运行校验零报告，门槛按 `META-Acceptance §15` 现值（TS/Node 行≥75%/分支≥65%，C++ Core 行≥80%/分支≥70%，ASAN+UBSAN 零报告），TS/Node coverage 必须纳管 runtime 与生成 SDK wrapper，不得伪造数值或降门槛凑数; bind=feature/coverage-gate,feature/sanitizer-gate
- policy/release-no-bypass: release gate 禁止用环境变量绕过 breaking diff，不得降低 `META-Acceptance §15` 门禁；`check:release --quick` 必须拒绝，`build:release-audit --quick` 必须输出阻断项而非 `passed`; bind=feature/release-gate-orchestrator,feature/release-audit-report-tooling
- policy/no-publish-without-rfc: npm 注册表发布、`workspace:*` runtime 独立装包、Alpine musl 预编译不在本卡，须 RFC + 凭据 + 环境前置; bind=feature/wasm-track-independent-pack

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/release-gate-audit-fixes: pass: 修复审计发现并重验——`check:release --quick` 拒绝执行(exit 1)，`build:release-audit --quick` 只生成 failed 诊断报告（8 阻断），`coverage-ts` 纳管 runtime + WASM TS SDK wrapper + Node N-API SDK wrapper 后通过（行 97.19%/分支 91.66%），`check:release crypto 0.1.0` PASSED（全 gate passed，0 阻断，exit 0），`npm run ci` exit 0，最终 `aiaudit audit` exit 0（release 运行产物 `reports/release/**` 清理后审计提交范围）; covers=policy/honest-gate-status,policy/coverage-sanitizer-thresholds,policy/release-no-bypass; reviewed=Cursor; datetime=2026-06-22T14:20:00+08:00
- test/release-coverage-sanitizer-real: pass: coverage/sanitizer gate 真实落地达标——TS/Node（c8）行 97.19%/分支 91.66%（≥75/≥65）、C++ Core（clang 插桩 + llvm-cov）行 91.09%/分支 76%（≥80/≥70）、C++ ASAN+UBSAN（Emscripten wasm 运行时）零报告；`check:release crypto 0.1.0` 结论 **PASSED**（全 gate passed，0 阻断，exit 0），门槛按 §15 现值未改；`npm run ci` 全绿; covers=policy/honest-gate-status,policy/coverage-sanitizer-thresholds,policy/release-no-bypass; reviewed=Cursor; datetime=2026-06-22T11:46:00+08:00
- test/release-governance-tooling-run: pass: `crypto 0.1.0` 全链路跑通——`extract:release-baseline` 写 3 baseline、`build:release-manifest` 5 产物经 schema 通过、`diff:release` 对 0.1.0 判 add-only(exit 0) 且负向篡改用例正确报 IDL/ABI breaking、`check:release` 命令 gate 全 passed 且 coverage/sanitizer 未落地下如实 FAILED(2 阻断, exit 1)，audit_report/manifest 均过内置 schema 校验; covers=policy/release-schema-conformance,policy/baseline-add-only-diff,policy/honest-gate-status,policy/release-no-bypass; reviewed=Cursor; datetime=2026-06-22T08:45:00+08:00
- test/release-governance-tooling-bootstrap: pass: 本卡固化 release 工具链 scope/policy/验收边界，AIAudit `PlanV1` 模板绑定与 document-gate 通过; covers=policy/no-publish-without-rfc; reviewed=Cursor; datetime=2026-06-22T08:30:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

阶段③工作流 A 已完成：release 治理工具链（baseline / diff / manifest / audit_report / release gate）落地，coverage（TS/Node c8 + C++ llvm-cov）与 sanitizer（C++ ASAN+UBSAN）真实落地达标，对 `crypto 0.1.0` 跑通且 `check:release` 结论 PASSED；工作流 B（npm 发布 / 独立装包 / musl / 浏览器矩阵）仍挂为 RFC 范畴。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标已达成：发布门禁可离线审计、gate 状态如实映射，coverage / sanitizer 真实测量并按 §15 门槛达标，`check:release` 因真实达标而 PASSED（非伪造）。下一目标是浏览器矩阵 gate 与工作流 B（npm 发布 / 独立装包 / musl）。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成：现状盘点、本执行卡固化、六个 release 工具链脚本 + `package.json` `release:*` 接入并以 `crypto 0.1.0` 跑通；coverage / sanitizer gate 真实落地——TS/Node（c8，runtime + WASM TS SDK wrapper + Node N-API SDK wrapper）行 97.19%/分支 91.66%、C++ Core（llvm-cov）行 91.09%/分支 76%、C++ ASAN+UBSAN（Emscripten）零报告，`check:release` 结论 PASSED，`npm run ci` 全绿。待处理：浏览器矩阵 gate；工作流 B（npm 发布 / `workspace:*` 独立装包 / Alpine musl）挂为 RFC 范畴待拍板。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-06-22 | 修复审计发现：`check:release --quick` 改为拒绝执行，`build:release-audit --quick` 改为带阻断项的诊断报告；TS/Node coverage 纳管 runtime、WASM TS SDK wrapper 与 Node N-API SDK wrapper；emsdk 工具链解析改为按平台处理可执行后缀与 PATH 分隔符。门禁语义不变，不降低 §15。
- 1.2 | 2026-06-22 | coverage/sanitizer gate 真实落地：TS/Node c8、C++ llvm-cov、C++ ASAN+UBSAN 通过，`check:release crypto 0.1.0` PASSED；门槛按 `META-Acceptance §15` 现值未改。
- 1.1 | 2026-06-22 | 工作流 A 工具链落地完成：新增 `scripts/release/` 六脚本 + `package.json` `release:*`，以 `crypto 0.1.0` 跑通（baseline 抽取 / manifest schema 通过 / diff 正负向 / 完整 gate 如实 FAILED）；实施步骤、timeline、featureList 标 done，补真实跑通验收记录；明确 release gate 不接入 `npm run ci`（coverage/sanitizer 未落地前必然 FAILED）。
- 1.0 | 2026-06-22 | 初版：阶段③工作流 A release 治理工具链执行卡，固化 baseline / manifest / audit_report / release gate 落地 scope、policy 与验收边界；明确 npm 发布 / 独立装包 / musl 为工作流 B（RFC 范畴）不在本卡。



