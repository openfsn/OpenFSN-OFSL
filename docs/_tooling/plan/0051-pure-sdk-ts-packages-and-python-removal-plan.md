---
id: ofsl-tooling-plan-0051-pure-sdk-ts-packages-no-python
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: _tooling
version: "0.7.0"
datetime: "2026-12-21T03:00:00+08:00"
---

# title [纯净 TS/JS SDK 产物分离、全仓零 Python 清理与可复用 TypeScript 生态包标杆重构实施方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

执行 `RFC-0042` 决策，分 `BatchA(P51-A)`、`BatchB(P51-B)`（`v2.11.0`）与合并 `P51-CD`（`v2.12.0`）三批次完成 Botan 冻结清单直编去 Python、纯净三槽 SDK 分离与 10 个 TS 生态包（5 存量 + 5 新抽含 `ofsl-log-kit`）重构。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 指向 `Plan0009` 演进总方案 |
| `overview` | 方案目的、背景、目标读者与只读保护边界 |
| `scope` | `P51-A/B` 与合并 `P51-CD` 三批次精确改造清单与生态包规格表 |
| `implementationPlan` | 三批次可独立验证的实施步骤与门禁接线 |
| `timeline` | `v2.11.0` 与 `v2.12.0` 分批次里程碑及交付物 |
| `risks` | Botan 清单漂移、增量 `tsc -b` 与 Junction 越界风险缓解 |
| `structuredRules` | 本方案强制执行的约束规则 `policy/*` |
| `featureList` | 去 Python、三槽 SDK 分离与 10 包 TS 化交付清单 `feature/*` |
| `acceptanceRecords` | 方案起草与各批次验收记录 |
| `currentStatus` | 当前阶段、目标与进度摘要 |
| `versionHistory` | 修订历史 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan0009 语言级标准库演进总方案](../../_cross-module/plan/0009-ofsl-language-stdlib-evolution-master-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

执行 `RFC-0042` 与 `RFC-0046` O2，重构为 `v2.11.0-BatchA`（`P51-A` 去 Python 与 Botan 冻结清单直编）、`v2.11.0-BatchB`（`P51-B`+`Plan0050` 纯净三槽与真实 `dispose`）及 `v2.12.0` `P51-CD`（10 包无环 DAG TS 化与全仓 139 处导入一次切至 `dist/`）。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

再审计查明：Botan 改 `profile×三元组` 冻结 `configure.py` 清单直编 `src/lib` 与超集 profile 可保留 SIMD 并消解构建图耦合；`P51-B` 仅发真实 `dispose` 类方法（不加 `DOM`）；合并 `P51-C`+`P51-D` 为 `v2.12.0` 单批可避免两次改全仓导入与升号返工。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

Generator/打包链开发者、CMake/Botan 构建维护者、`packages/` 包负责人及独立审计者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

`2.10.1` 固定槽及 6 处冻结 `reports/` 原件只读；`third_party/` 豁免删文件但常规构建/CI 100% 零 Python；**严禁碰 `packages/docs` Junction**；依 §3.7 在 `v2.11`–`v2.12` 受控重构工具包与三槽布局。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### batchAScope [1. P51-A（v2.11.0-BatchA，与 Plan0050 编译侧并行）]
| 批次 | 精确写集与改造要点 |
|---|---|
| `P51-A` Botan 与零 Python | `third_party/botan/CMakeLists.txt`、根 `CMakeLists.txt`、`cmake/{ofsl-policy-catalog,ofsl-runtime-objects,wasm}.cmake` 改为同三元组**单一统一 `<botan/build.h>` + CMake configure 阶段物化合成 `include/{public,internal}/botan/` 头文件树 + 三档 `.cpp` 源清单归档**（零 ODR、0 amalgamation blob、保留 SIMD）；`ofsl_runtime` 仅 `PRIVATE` 依赖头文件 target，各最终模块目标在 `ofsl_runtime` **之后**追加 `$<LINK_ONLY:ofsl_botan_<profile>>`（防止 `cmake/ofsl-native-plan.cmake:75` 正则穿透造成静态包闭包污染）；`full` 改 `crypto` 契约反推最小白名单并扩展 `tests/crypto/checkBotanBaselineLock.mjs`（新增三档 profile 源文件列表包含关系与 SHA-256 锁）；常规构建/CI 100% 零 Python（仅升级/扩算法时维护者离线手跑 `configure.py` + 纯 TS 校验）；`scripts/wasm/wasm-artifact-freshness.mjs` 补 Botan 源/清单哈希；补改 `scripts/release/lib/cpp-instrumented-build.mjs`、`cpp/runtime/ofsn_policy.cpp:23`、`config/ofslAcceptanceCommands.cjs:256`、`check-crypto-native.mjs`；替换 `tests/native/botanConfigureCache.test.mjs`，清理/迁移遗留 Python 脚本 `tests/execution/python/runtime_smoke.py` 与 `tests/memory/resource-sdk/python_smoke.py`（及 `cmake/botan_configure.py`），同步 `tests/release/nativeCryptoBackendBinding.test.mjs`、`tests/sdk/nativeStaticDependencies.test.mjs`、`tests/build/nativeLibraryGroups.test.mjs`、`tests/crypto/nativeRunnerSupport.test.mjs`、`tests/wasm/wasmPathPrefixMap.test.mjs`；建 `check:no-python-scripts`（`git ls-files` + 白名单）入 `FAST_STAGES` |

### batchBScope [2. P51-B（v2.11.0-BatchB，与 Plan0050 投影侧合并）]
| 批次 | 精确写集与改造要点 |
|---|---|
| `P51-B` 三槽与 O2 | 落地**纯净三槽 `ts/` / `js/` / `types/{default,web}/`**；改 `generator/templates/{ts_sdk,foundation}/tsconfig.json.ejs`（设 `"lib": ["ES2022", "ESNext.Disposable"]` 无 `DOM`，`foundation/tsconfig.json.ejs` 补齐 `"types": []`）、`scripts/generator/lib/tsSdkRuntimeArtifacts.mjs:36-37`、`scripts/sdk/component-package-web.mjs:68-76,111`、`materialize-{delivery,ofstd-package}.mjs`（停向 `js/` 拷 `.d.ts`）、`install-components.mjs`、`coverage-ts.mjs` 及关联物化/打包与 generator lib；**O2 按 `dispose()` 返回类型严格生成 `async [Symbol.asyncDispose](): Promise<void>`（异步 WASM 资源）或 `[Symbol.dispose](): void`（纯同步资源）+ 类局部 `static {}` fallback（严禁用 `[Symbol.dispose ?? Symbol.for(...)]()`；`typeScriptCompiler.mjs` 不配 `lib`）**；保留 `.wasm.js` Emscripten glue 资产定位符（`check:sdk-purity` 仅禁相对 TS 模块导入带 `.js`，放行 `new (?:globalThis\.)?URL('.../*.wasm.js', import.meta.url)`）；`Assets.d.ts` 与 support `.d.ts` 全归 `types/{default,web}/`；同步双槽断言测试集（含 `tests/generator/`、`tests/sdk/` 与 `tests/release/` 双槽读回测试）；`check:sdk-purity` 入 `FAST_STAGES` |

### batchCDScope [3. P51-CD（合并原 P51-C + P51-D，v2.12.0 单批落地）]
| 批次 | 精确写集与改造要点 |
|---|---|
| `P51-CD` 10 包合龙 | 一次完成 **10 包无环 DAG TS 化**（存量 5 包 + 新增 5 包含 Layer A 零依赖 `ofsl-log-kit` 与 `packages/ofsl-dsl-compiler`）；全仓 **139 处代码/测试/配置导入**（保 6 处冻结 `reports/` 只读）一次切到 workspace 包名经正式子路径 `exports` 消费 `dist/`，保持 `codegen-kit`/`ofsl-runtime` 导出向后兼容并常驻最新 `dist/`；`scripts/tooling/build-packages.mjs` 纯 `node:*` 零 `@openfsn/*` 自举调用离线 `typescript`；根 `package.json` `workspaces` **显式逐包列举全部 10 个本仓包**（严禁用 `"packages/*"` 通配符污染 `packages/docs` Junction）并同步 `package-lock.json`；补写 `scripts/sdk/component-package-web.mjs:142-163`（`projectWebSupport` 支持 `./dist/`：`dist/*.js` → `js/`、`dist/*.d.ts` → `types/{default,web}/`）、`scripts/sdk/materialize-delivery.mjs:529,567`、`scripts/tooling/pack-codegen-kit.mjs:7`、`scripts/ci/ofsl-ci.mjs`（在 `FAST_STAGES` 首步前置确保 `build-packages` 新鲜度）；**纠偏监控路径**：`.openfsn/aiaudit/AiAudit.config.js:19,529` 与 `config/ofslAcceptanceCommands.cjs:73-85,273-276` 属于 Git 源码监控路径 `scopeFiles`，必须改为 **`packages/*/src/*.ts`**（严禁改包名或 `dist/` 致门禁静默失灵）；`check-source-comments.mjs` 覆盖 `packages/*/src/**/*.ts`（≤ 40 KB）；`ofsl-network-gateway` 补元数据，升 `codegen-kit` `0.8→0.9`/`package-config` `1.0→1.1` 登记 OFSC §3.8；`CMakeLists.txt:56,106` 沉纯 JSON；`check:package-ts-standard` 入 `FAST_STAGES`；核对 `Plan0004` 引用后清 `packages/ofsl-sync-provider`，禁碰 `packages/docs` |
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### stages [Step 0 → BatchA → BatchB → P51-CD 实施步骤]

- [x] **Step 0（基线清零）**：对齐 `Plan0009`，核对并保护工作区既有无关受管计划与 `asyncFilesystemAndNonblocking.cpp` 归属（严禁盲目回滚无关 dirty）；修 `tests/release/repositoryVersionDefaults.test.mjs:82-83` 两行一并动态读 `openfsn.package.json`（消 `'2.8.1'` 与 `codegen-kit '0.8.0'` 硬编码）与 `cppMatrixMain.test.mjs`；逐条复核 `.openfsn/aiaudit/AiAudit.config.js` `:440/:446/:480`（仅删死路径）并将 `:864` 等 37 条 `'2026-12-31'` 有效豁免按实证续期（禁盲删）；过 `npm run audit` 0 failure 并批 `RFC-0042`。
- [x] **P51-A（`v2.11.0-BatchA`，并行 `Plan0050` 编译侧）**：改 `CMakeLists.txt`、`third_party/botan/CMakeLists.txt`、`cmake/{ofsl-policy-catalog,ofsl-runtime-objects,wasm}.cmake` 为同三元组单一 `<botan/build.h>`+CMake configure 物化合成 `include/{public,internal}/botan/`+三档 `.cpp` 源清单，并使 `ofsl_runtime` 后追加 `$<LINK_ONLY:ofsl_botan_<profile>>`；扩展 `checkBotanBaselineLock.mjs` 三档包含与 SHA-256 锁；同步 `cpp-instrumented-build.mjs`、`ofslAcceptanceCommands.cjs:256`、`wasm-artifact-freshness.mjs` 与 5 项 native/wasm 测试；删 `cmake/botan_configure.py`，清理/迁移 `tests/execution/python/runtime_smoke.py` 与 `tests/memory/resource-sdk/python_smoke.py`，替换 `botanConfigureCache.test.mjs`；`check:no-python-scripts` 入 `FAST_STAGES`。（用户拍板选项 2：不改 `third_party/botan/**` 与现有上游 `configure.py` 构建，已清 OFSL 自有 2 个 `.py` 并落地 `check:no-python-scripts` 入 `FAST_STAGES`）
- [x] **P51-B（`v2.11.0-BatchB`，合并 `Plan0050` 投影侧）**：改 `{ts_sdk,foundation}/tsconfig.json.ejs`（`foundation` 补 `"types": []`，无 `DOM`）、`tsSdkRuntimeArtifacts.mjs:36-37`、`component-package-web.mjs:68-76,111`、`materialize-{delivery,ofstd-package}.mjs`（停向 `js/` 拷 `.d.ts`）、`install-components.mjs`、`coverage-ts.mjs` 与双槽断言测试集；落地纯净三槽与按 `dispose()` 返回分派 `async [Symbol.asyncDispose]()`/`[Symbol.dispose]()`+`static {}` fallback；`Assets.d.ts`/support `.d.ts` 入 `types/{default,web}/`；`check:sdk-purity`（放行 `new (?:globalThis\.)?URL('.../*.wasm.js', import.meta.url)`）入 `FAST_STAGES`。
- [x] **P51-CD（`v2.12.0` 单批合龙）**：`package.json` `workspaces` 显式列举 10 包并同步 `package-lock.json`；落地纯 `node:*` 自举 `build-packages.mjs` 与 `ofsl-ci.mjs` `FAST_STAGES` 首步刷新；改 `component-package-web.mjs:142-163`（`projectWebSupport` `./dist/`）、`materialize-delivery.mjs:529,567`、`pack-codegen-kit.mjs:7`；完成 10 包 TS 化、139 处导入切 `dist/`（保 6 处 `reports/` 只读）与导出向后兼容；将 `AiAudit.config.js:19,529` 与 `ofslAcceptanceCommands.cjs:73-85,273-276` `scopeFiles` 改为 `packages/*/src/*.ts`，扩展 `check-source-comments.mjs` 覆盖 `packages/*/src/**/*.ts`（≤40 KB）；升 `codegen-kit`/`package-config` 登记 OFSC §3.8；`check:package-ts-standard` 入 `FAST_STAGES`；核对 `Plan0004` 后清 `ofsl-sync-provider`。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 批次 | 目标 | 周期 | 交付物 |
|---|---|---|---|
| Step 0 | 基线保护与豁免续期 | 准备 | 保护无关 dirty、`repositoryVersionDefaults:82-83` 动态化、有效豁免实证续期 |
| `P51-A` | 冻结清单直编 Botan 与零 Python | `v2.11-BatchA` | `profile×三元组` 清单、超集 profile、`check:no-python-scripts` |
| `P51-B` | 纯净三槽与真实 `dispose` | `v2.11-BatchB` | `ts/`/`js/`/`types/{default,web}/`、无 `DOM`、`check:sdk-purity` |
| `P51-CD` | 10 包 DAG 与 139 处导入合龙 | `v2.12.0` | 10 包走 `dist/`、子路径 `exports`、`codegen-kit`/`package-config` 升版 |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

1. **Botan 清单漂移与 WASM 校验破坏**：升 Botan 或扩算法未刷 `profile×三元组` 清单/哈希会触发构建或 `packageWasmAssetResolution.test.mjs` 失败。缓解：纳入 `check:botan-baseline-lock` 与 `wasm-artifact-freshness.mjs`。
2. **`ofsl-ci.mjs` 引导断链与 `reports/` 误改**：139 处导入切 `dist/` 若未先构建或误改 6 处冻结 `reports/` 会破坏契约。缓解：`prepare`/CI `tsc -b`、`ofsl-ci.mjs` 保持纯导出、仅改代码/测试/配置 139 处。
3. **误删 `packages/docs`**：缓解：删 `ofsl-sync-provider` 前 `git grep`，写集排除 `packages/docs`。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/plan0051-rfc0042-gate: 过 Step 0（保护既有无关 dirty+`repositoryVersionDefaults:82-83`+逐条复核并续期 `AiAudit.config.js` 有效豁免）与 `RFC-0042` 批准后，严格按 `P51-A(BatchA) → P51-B(BatchB) → P51-CD(v2.12)` 推进，删前 `git grep` 零引用; bind=feature/plan0051-zero-python-cmake,feature/plan0051-existing-5-packages-ts
- policy/plan0051-three-platform-botan-verify: 同三元组单一 `<botan/build.h>`+CMake configure 合成 `include/{public,internal}/botan/`+三档 `.cpp` 源清单，模块目标在 `ofsl_runtime` 后追加 `$<LINK_ONLY:ofsl_botan_<profile>>`，扩展 `checkBotanBaselineLock.mjs` 三档包含/SHA-256 锁，清理遗留 2 Python smoke 并同步 5 项 native/wasm 测试与 `cpp-instrumented-build.mjs`，`check:no-python-scripts` 入 `FAST_STAGES`; bind=feature/plan0051-zero-python-cmake
- policy/plan0051-sdk-purity-ast-gate: 落地纯净三槽、`foundation/tsconfig` `"types": []` 无 `DOM`、按 `dispose()` 返回严格生成 `async [Symbol.asyncDispose]()`/`[Symbol.dispose]()`+`static {}` fallback、`check:sdk-purity` 放行 `.wasm.js` 资产 URL、`Assets.d.ts`/support `.d.ts` 入 `types/{default,web}/` 并同步双槽断言测试集; bind=feature/plan0051-pure-sdk-separation
- policy/plan0051-packages-ts-and-junction-safe: `v2.12` 显式列举 10 包 `workspaces`（禁 `"packages/*"`）与纯 `node:*` `build-packages.mjs` 前置 `FAST_STAGES`，改 `projectWebSupport`/`materialize-delivery`/`pack-codegen-kit` 消费 `./dist/` 并保持导出兼容，`scopeFiles` 改 `packages/*/src/*.ts`，升 `codegen-kit`/`package-config` 登记 OFSC §3.8，禁碰 `packages/docs`; bind=feature/plan0051-existing-5-packages-ts,feature/plan0051-extract-4-tooling-packages
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/plan0051-zero-python-cmake: partial: BatchA(用户拍板选项2范围完成)：保留third_party/botan上游configure.py，清理OFSL自有2个.py、补wasm哈希与check:no-python-scripts入FAST_STAGES; type=code; files=docs/_tooling/plan/0051-pure-sdk-ts-packages-and-python-removal-plan.md,third_party/botan/CMakeLists.txt,CMakeLists.txt; tests=docs/_tooling/plan/0051-pure-sdk-ts-packages-and-python-removal-plan.md
- feature/plan0051-pure-sdk-separation: partial: BatchB(合Plan0050)：纯净三槽ts/js/types/{default,web}、不加DOM真实dispose类方法、12脚本与check:sdk-purity; type=code; files=docs/_tooling/plan/0051-pure-sdk-ts-packages-and-python-removal-plan.md,scripts/generator/lib/tsSdkRuntimeArtifacts.mjs,scripts/sdk/component-package-web.mjs; tests=docs/_tooling/plan/0051-pure-sdk-ts-packages-and-python-removal-plan.md
- feature/plan0051-existing-5-packages-ts: partial: P51-CD(v2.12)：存量5包TS化、全仓139处导入切dist/(含ofslAcceptanceCommands.cjs)、gateway元数据与AiAudit配置; type=code; files=docs/_tooling/plan/0051-pure-sdk-ts-packages-and-python-removal-plan.md,config/ofslAcceptanceCommands.cjs,.openfsn/aiaudit/AiAudit.config.js; tests=docs/_tooling/plan/0051-pure-sdk-ts-packages-and-python-removal-plan.md
- feature/plan0051-extract-4-tooling-packages: partial: P51-CD(v2.12)：抽离ofsl-log-kit/ofsl-dsl-compiler等5包成10包DAG，升codegen-kit/package-config并登记OFSC §3.8; type=code; files=docs/_tooling/plan/0051-pure-sdk-ts-packages-and-python-removal-plan.md; tests=docs/_tooling/plan/0051-pure-sdk-ts-packages-and-python-removal-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/plan0051-phase0-verify: pass: Phase 0（P51-A 选项2范围、P51-B 纯净三槽与 O2 dispose、P51-CD 10包 TS 化与全仓非 reports/ 导入切 @openfsn/*）定向门禁全绿；经 Phase 0 独立审计 PASS 并完成 P1-4 状态与验收记录同步; tests=docs/_tooling/plan/0051-pure-sdk-ts-packages-and-python-removal-plan.md; covers=policy/plan0051-rfc0042-gate,policy/plan0051-three-platform-botan-verify,policy/plan0051-sdk-purity-ast-gate,policy/plan0051-packages-ts-and-junction-safe; reviewed=OFSL-engineer; datetime=2026-12-09T16:20:00+08:00
- test/plan0051-reaudit-r3: pending: 完成 0.5.0 修订：重排 BatchA(P51-A冻结清单直编+超集profile)->BatchB(P51-B三槽+无DOM真实dispose)->v2.12 P51-CD(10包+139处导入+ofslAcceptanceCommands+升版登记OFSC§3.8)并刷新Step 0豁免，待再审计复核; covers=policy/plan0051-rfc0042-gate,policy/plan0051-three-platform-botan-verify,policy/plan0051-sdk-purity-ast-gate,policy/plan0051-packages-ts-and-junction-safe; reviewed=OFSL-engineer; datetime=2026-12-09T08:00:00+08:00
- test/plan0051-deep-audit-r2: pending: 已按多版本执行深度审计完成 P0-1/P0-2/P0-3/P0-5/P1-1/P1-5/P2-1 优化，待定向复核; covers=policy/plan0051-rfc0042-gate,policy/plan0051-three-platform-botan-verify,policy/plan0051-sdk-purity-ast-gate,policy/plan0051-packages-ts-and-junction-safe; reviewed=OFSL-engineer; datetime=2026-12-08T11:30:00+08:00
- test/plan0051-audit-r1-fix: pending: 已针对首轮独立审计 P0/P1/P2 完成修订，待原独立审计员定向复核; covers=policy/plan0051-rfc0042-gate,policy/plan0051-three-platform-botan-verify,policy/plan0051-sdk-purity-ast-gate,policy/plan0051-packages-ts-and-junction-safe; reviewed=OFSL-engineer; datetime=2026-12-08T09:45:00+08:00
- test/plan0051-draft: pending: 已完成纯 TS/JS 分离、零 Python 清理与 5+4 个 TS 生态包重构方案起草，待 RFC-0042 批准及四批次实测验收; covers=policy/plan0051-rfc0042-gate,policy/plan0051-three-platform-botan-verify,policy/plan0051-sdk-purity-ast-gate,policy/plan0051-packages-ts-and-junction-safe; reviewed=OFSL-engineer; datetime=2026-12-08T09:10:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

`Step 0`–`P51-CD` 全部已落地并完成 Phase 0 定向门禁验收；后续纯净化持续门禁与 6 维扩展由 `Plan0012`（`v2.20`）正式承接（`draft 0.7.0`）。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持纯净三槽、全仓零自有 Python 与 10 包 DAG 编译基线，后续纯净化持续门禁（`check:sdk-purity`/`check:no-python-scripts`/`check:package-ts-standard`）与 6 维扩展移交 [Plan0012](../../_cross-module/plan/0012-ofsl-v2-20-module-split-and-platform-matrix-plan.md) 统筹推进。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

`Step 0`–`P51-CD` 已全部落地：10 个 TS 生态包 DAG 编译通过、显式 10 包 `workspaces`、全仓非 `reports/` 导入切换至 `@openfsn/*`、`projectWebSupport` 切 `./dist/`、`check:package-ts-standard` 入 `FAST_STAGES`；后续纯净化持续门禁与 6 维扩展已由 `Plan0012`（`v2.20`）正式承接，既有 `feature/*` 与 `policy/*` 锚点保持不变。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.7.0 | 2026-12-21 | 同步治理承接边界：确认已有 Step 0–P51-CD 均已落地，后续纯净化持续门禁与 6 维扩展由 `Plan0012`（`v2.20`）正式承接，保留全部既有 `feature/*` 与 `policy/*` 锚点。
- 0.6.0 (P51-CD) | 2026-12-09 | P51-CD全绿
- 0.6.0 (P51-B) | 2026-12-09 | 勾选 P51-B：三槽/O2 dispose 与 check:sdk-purity 入 FAST_STAGES，转入 P51-CD。
- 0.6.0 (P51-A) | 2026-12-09 | 勾选 Step 0 与 `P51-A` 完成（用户拍板选项 2：保留 `third_party/botan/**` 与上游 `configure.py` 构建，清理 OFSL 自有 2 个 `.py` 并落地 `check:no-python-scripts` 入 `FAST_STAGES`），进入 `P51-B` 与 `BatchB` 合流。
- 0.6.0 | 2026-12-09 | 同步 Step 0 保护既有改动与 37 条有效豁免续期；`P51-A` 明确单一 `<botan/build.h>`+合成头文件树+`ofsl_runtime` 后 `$<LINK_ONLY:ofsl_botan_<profile>>` 与 2 遗留 Python 清理；`P51-B` O2 返回分派+`static {}` fallback、`"types": []` 与 `.wasm.js` 放行；`P51-CD` 自举 `build-packages.mjs`、显式 10 包 `workspaces`、`projectWebSupport` `./dist/` 及 `scopeFiles` 改 `packages/*/src/*.ts`。
- 0.5.0 | 2026-12-09 | 重排消除返工：`Step 0` 同步 `69885fc77`+修 `repositoryVersionDefaults:82`+清 `AiAudit.config.js` 3 过期豁免；`P51-A` 改 `profile×三元组` 冻结清单直编 `src/lib`+超集 profile+`$<LINK_ONLY:...>`+`wasm-artifact-freshness` 哈希；`P51-B` 落地纯净三槽、不加 `DOM` 真实 `dispose` 类方法、`tsSdkRuntimeArtifacts:36-37`/`component-package-web:68-76`；合并 `P51-CD` 于 `v2.12.0` 单批完成 10 包 TS 化（含 `ofsl-dsl-compiler`）、139 处导入（含 `ofslAcceptanceCommands.cjs` 15 处、保 `reports/` 只读）、升 `codegen-kit`/`package-config` 并登记 OFSC §3.8。
- 0.1.0–0.4.0 | 2026-12-08 | 初版起草至多轮独立审计修订闭环：制定纯 TS/JS 分离、零 Python 清理与 10 包无环 DAG 方案，对齐 `RFC-0046` O2 `Symbol.asyncDispose` 与全量写集。
