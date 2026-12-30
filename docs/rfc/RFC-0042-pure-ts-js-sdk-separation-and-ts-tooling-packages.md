---
id: ofsl-rfc-0042-pure-sdk-separation-and-ts-packages
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: _tooling
version: "0.7.0"
datetime: "2026-12-09T11:30:00+08:00"
rfc: "0042"
title: pure-ts-js-sdk-separation-and-ts-tooling-packages
created: "2026-12-08"
owners: OpenFSN
approvers: OFSL-maintainer
triggers: sdk_contract_change,generator_contract_change,tooling_architecture_change
related_prs: none
supersedes: none
superseded_by: none
---

# title [纯净 TS 与 JS SDK 产物物理分离、仓库零 Python 化及可复用 TypeScript 生态工具包架构决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

在 `v2.11.0` 起物理分离纯净 TypeScript SDK 与纯净 JavaScript SDK 产物、全仓清除历史 `.py` 脚本并纯 CMake 化 Botan 配置，同时将 `packages/*` 全面迁移并扩充为强类型 TypeScript 生态标杆包，为远期原生 C++20 编译链脱离 Node.js 冻结纯 JSON 契约边界。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 指向 `OFSL-Architecture.md` 父级架构文档 |
| `overview` | 决策目的、背景、目标读者与受管范围边界 |
| `decision` | 纯净三槽 SDK、Botan 源清单直编 `src/lib` 零 Python 与 `v2.12.0` 10 包合并规范 |
| `alternatives` | 物理分离与混合 ESM/JS 后缀、继续保留 Python 等备选方案对比 |
| `consequences` | 正面影响、负面风险与对应缓解措施 |
| `structuredRules` | 本决策确立的强约束规则 `policy/*` |
| `currentStatus` | 当前阶段、目标与进度摘要 |
| `versionHistory` | 版本修订记录 |
| `featureList` | 受影响的生成器、静态门禁、脚本与生态包清单 |
| `acceptanceRecords` | RFC 提案与验收记录 |
| `references` | 外部参考与内部权威来源链接 |
| `appendix` | 纯净 SDK 产物结构与存量/新增生态包清单 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL 项目架构](../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

解决 Web SDK 混杂 `.js` 后缀与 `js/*.d.ts` 冲突、Botan 3 构建强依赖 Python 3 与 `nmake`/`make`、`packages/*` 手写纯 `.js` 缺失分层与元数据合规，以及 `CMakeLists.txt:56,106` 反向调用 Node 脚本的问题。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

实仓核查：`third_party/botan/configure.py` 达 3,709 行（298 个模块/62 个平台条件），`CMakeLists.txt:49-159` 调用其生成 amalgamation 并运行 `nmake`/`make`；同时 `tsconfig.json.ejs` 原 `NodeNext` 就地 emit 与 `tsSdkRuntimeArtifacts.mjs:36-37` 路径校验需随三槽分离重构，`RFC-0033` 硬编码 `.wasm.js` 须修订。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 工具链与 Generator 开发者、CMake/Botan 构建维护者、`OFSC`/`OFSUI` 消费端架构师及独立只读审计者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

依据 `openfsn.package.json` `private: true` 与 §3.7，三槽 SDK 布局与条件 `exports` 属经 RFC 批准的未发布期受控重构例外。本决策覆盖 `v2.11.0` 三槽 SDK、常规零 Python 及合并至 `v2.12.0` 的 10 包 DAG；**`2.10.1` 固定槽严格只读，禁碰 `packages/docs` Junction**。
## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

### pureSdkAndRfc0033Revision [1. 三槽分离、`Assets.d.ts` 归位与 `.wasm.js`]

改纯净三槽：**`ts/`**（纯 `.ts`/`Bundler`）、**`js/`**（纯 `.js` 守红线 14）、**`types/{default,web}/`**（纯 `.d.ts`，**含 `Assets.d.ts` 与 support `.d.ts`**）。改 `tsconfig.json.ejs`（`foundation/tsconfig.json.ejs` 补 `"types": []`）并同步 `tsSdkRuntimeArtifacts.mjs:36-37` 与 `RFC-0040` `exports`。修订 `RFC-0033`：**保留 Emscripten `.wasm.js` glue**（供 `ofsl-runtime` `await import(moduleUrl.href)`）；`check:sdk-purity` 仅禁 `.ts` 相对 TS 导入带 `.js` 后缀，允许 `new (?:globalThis\.)?URL('.../*.wasm.js', import.meta.url)` 并更新 `relocateWasmUrls` 正则。

### zeroPythonBotanAndCmakeBoundary [2. Botan 统一头+源清单直编 `src/lib`]

同三元组用**统一 `<botan/build.h>` + configure 物化 `include/{public,internal}/botan/` + 按 `profile × 三元组`（`sha256 ⊂ sha256_bigint ⊂ full`）仅裁剪 `src/lib` `.cpp` 与 SHA-256 manifest**（0 amalgamation、保 SIMD、常规 0 Python）。因 `ofsl-native-plan.cmake:75` 解包 `$<LINK_ONLY:...>`，`ofsl_runtime` 仅 `PRIVATE` 依赖头 target，最终模块在 `ofsl_runtime` 后追加 `$<LINK_ONLY:ofsl_botan_<profile>>`（接 `RFC-0041`）；最小 `full` 入 `check:botan-baseline-lock`，适配 `ofsn_policy.cpp:23`。**禁自写 TS 解析器（红线 12）**；仅升级/改白名单离线跑只读 `configure.py` + TS 校验器。

### ecologicalTsPackagesDag [3. `P51-C/D` 合并 `v2.12.0` 与 O2 `dispose`]

`P51-C/D`（10 包无环 DAG）合并至 `v2.12.0`。根 `workspaces` **显式列举 10 个本仓包**（禁 `"packages/*"` 触 `packages/docs` Junction）；`build-packages.mjs` 纯 `node:*` 零 `@openfsn/*` 自举并在 `FAST_STAGES` 首步前置（`ofsl-ci.mjs` 只读）；`AiAudit` `scopeFiles` 改 `packages/*/src/*.ts`（禁改 `dist/`）；`codegen-kit`/`package-config` 升版按 §3.8 切 `OFSC`。**O2 废弃 `[Symbol.dispose ?? Symbol.for(...)]()`（消 TS 5.9.3 `TS2850` 丢签名）**：按 `dispose()` 返回类型分派——异步 `Promise<void>`（全 v2 WASM 资源类）生成 `async [Symbol.asyncDispose](): Promise<void>`（`await using`），纯同步 `void` 生成 `[Symbol.dispose](): void`（`using`），类局部 `static {}` 定义 `this.prototype` `Symbol.for(...)` fallback（保 `.d.ts` `unique symbol`），`lib` 不加 `DOM`。
## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 三槽(`Assets.d.ts`归`types`)+`.wasm.js`+统一`build.h`裁剪`.cpp`+10包显式自举+O2严格分派 | 是 | 零 `TS2850` 丢签名、保 `ofsl-runtime` `.wasm.js` 导入、Botan 零 ODR 常规 0 Python、不触 `packages/docs` | 需生成 `static {}` fallback 与更新 `relocateWasmUrls` 正则 | 唯一严守 TS 5.9.3、红线 12/14 且零返工的主选 |
| `[Symbol.dispose ?? Symbol.for(...)]()` 计算属性 | 否 | 单一写法 | TS 5.9.3 触发 `TS2850` 致 `.d.ts` 丢失 `unique symbol` 签名 | 已实测阻断类型输出，必须废弃 |
| 自写 TS 解析器或冻结 amalgamation blob | 否 | 少上游脚本或文件少 | 违反红线 12 或丢每文件 ISA、不可审计 | 严禁自研解析器与巨型 blob |
| 通配符 `"packages/*"` 或 `ofsl-ci.mjs` 写盘 | 否 | 配置简短 | 误扫 `packages/docs` Junction 且污染只读 CI | 必须显式列举 10 包并前置 `build-packages.mjs` |
## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

1. O2 按 `dispose()` 返回类型分派 `[Symbol.asyncDispose]`/`[Symbol.dispose]` + 类局部 `static {}` 消除 `TS2850`；`.wasm.js` glue 与 `Assets.d.ts` 归位守住 `ofsl-runtime` 与红线 14；
2. Botan 统一头 + 按 `profile × 三元组` 裁剪 `.cpp` 消除 ODR 且常规 0 Python；10 包显式 `workspaces` 与纯 `node:*` `build-packages.mjs` 安全自举。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

1. Botan 漏刷清单/物化头或 `relocateWasmUrls` 正则未同步 `.wasm.js`，将致链接或加载失败；
2. 漏显式 10 包 `workspaces` 或 `build-packages.mjs` 依赖 `@openfsn/*` 会触 `packages/docs` 或死锁。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

1. 建 TS 校验器与 `check:botan-baseline-lock`、后置 `$<LINK_ONLY:ofsl_botan_<profile>>` 并更新 `check:sdk-purity`/`relocateWasmUrls`（含 `foundation/tsconfig.json.ejs` `"types": []`）；
2. 根 `workspaces` 显式列 10 包，`build-packages.mjs` 仅用 `node:*` 在 `FAST_STAGES` 首步前置，`AiAudit` `scopeFiles` 限 `packages/*/src/*.ts`。
## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc0042-ts-sdk-purity: 依据 `private: true` 与 §3.7 落地 `ts/`、`js/`、`types/{default,web}/` 三槽（`Assets.d.ts` 与 support `.d.ts` 归 `types/{default,web}/`），`foundation/tsconfig.json.ejs` 补 `"types": []` 并同步 `tsSdkRuntimeArtifacts.mjs:36-37`；保留 `.wasm.js` glue，`check:sdk-purity` 仅禁 `.ts` 相对导入带 `.js` 后缀并允许 `new (?:globalThis\.)?URL('.../*.wasm.js', import.meta.url)` 且更新 `relocateWasmUrls` 正则; bind=feature/rfc0042-pure-sdk-separation
- policy/rfc0042-js-sdk-derived: `js/` 仅重写相对 `.js` 派生；O2 废弃 `[Symbol.dispose ?? Symbol.for(...)]()`，按 `dispose()` 返回类型分派（异步 `Promise<void>` 发 `async [Symbol.asyncDispose](): Promise<void>`，纯同步 `void` 发 `[Symbol.dispose](): void`）并用类局部 `static {}` 定义 `this.prototype` `Symbol.for(...)` fallback（保 `.d.ts` `unique symbol`），`lib` 不加 `DOM`; bind=feature/rfc0042-pure-sdk-separation
- policy/rfc0042-zero-python-gate: 同三元组采用统一 `<botan/build.h>` + configure 物化 `include/{public,internal}/botan/` + 按 `profile × 三元组` 仅裁剪 `src/lib/**` `.cpp` 清单（`ofsl_runtime` 仅 `PRIVATE` 依赖头，模块在 `ofsl_runtime` 后追加 `$<LINK_ONLY:ofsl_botan_<profile>>`）；禁自写 TS 解析器；常规 0 Python; bind=feature/rfc0042-zero-python-cmake
- policy/rfc0042-packages-ts-first: `P51-C/D` 合并 `v2.12.0` 10 包 DAG，根 `workspaces` 显式列举 10 包（禁 `"packages/*"` 触 `packages/docs`）；`build-packages.mjs` 纯 `node:*` 零 `@openfsn/*` 自举并在 `FAST_STAGES` 首步前置（`ofsl-ci.mjs` 只读），`AiAudit` `scopeFiles` 改 `packages/*/src/*.ts`，升版 `codegen-kit`/`package-config` 切 `OFSC`; bind=feature/rfc0042-packages-ts-migration,feature/rfc0042-scripts-package-extraction
- policy/rfc0042-v210-slot-untouched: `2.10.1` 固定槽严格只读，CMake 脱离 Node 脚本与纯 JSON 契约边界按规划推进; bind=feature/rfc0042-pure-sdk-separation,feature/rfc0042-scripts-package-extraction
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

已批准（`accepted 0.7.0`），待实施。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按已批准决策推进 `Plan0051` `P51-A`（Botan 统一头与源清单直编零 Python）、`P51-B`（纯净三槽与 O2 严格分派）及 `v2.12.0` `P51-CD`（10 包 TS 化与显式 `workspaces` 自举）。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

维护者已于 `2026-12-09T11:30:00+08:00` 正式批复 `RFC-0042` 为 `accepted`；`2.10.1` 固定槽与 `packages/docs` 严格保持只读，工程实施与门禁验收尚未开始。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.7.0 | 2026-12-09 | 维护者正式批复状态流转为 accepted（待实施），放行 Plan0051 三槽分离、零 Python CMake 与 10 包 TS 化推进。
- 0.6.0 | 2026-12-09 | 闭环第 4 轮审校修订：O2 废弃 `[Symbol.dispose ?? Symbol.for(...)]()`（解决 TS 5.9.3 `TS2850` `.d.ts` 丢签名），按 `dispose()` 返回类型分派 `async [Symbol.asyncDispose](): Promise<void>` / `[Symbol.dispose](): void` + 类局部 `static {}` fallback 及 `foundation/tsconfig.json.ejs` 补 `"types": []`；保留 `.wasm.js` glue 与资产 URL 正则并归位 `Assets.d.ts`/support `.d.ts` 至 `types/{default,web}/`；同步 Botan 统一头与后置 `$<LINK_ONLY:ofsl_botan_<profile>>`、显式 10 包 `workspaces`、`build-packages.mjs` 前置自举及 `scopeFiles` 限 `src/*.ts`。
- 0.5.0 | 2026-12-09 | 闭环第 3 轮审校修订：声明 `private: true`/§3.7 未发布期受控重构例外与 `2.10.1` 只读；改纯净三槽 `ts/`/`js/`/`types/{default,web}/`（同步 `tsconfig.json.ejs` 与 `tsSdkRuntimeArtifacts.mjs:36-37`）；Botan 改用 `profile × 三元组` 冻结 `configure.py` 源清单 + CMake 原生直编 `src/lib`（收窄 `full`、禁 TS 自研解析器、明确红线 14 离线豁免）；合并 `P51-C/D` 至 `v2.12.0`（`tsc -b`、只读 `ofsl-ci.mjs`、`codegen-kit`/`package-config` 升版与 O2 真实类方法）。
- 0.4.0 | 2026-12-08 | 同步 `RFC-0046`：生态包扩展至 10 包，将零依赖 `@openfsn/ofsl-log-kit` 纳入 Layer A 供 `scripts/ci/` 与 `ofsl-matrix-kit` 单向依赖，并协同 `P51-B` 落地安全 `Symbol.asyncDispose`。
- 0.3.0 | 2026-12-08 | 闭环多版本执行深度审计 P0-2/P0-3/P1-5：反转 Botan 3 主备选（受管冻结 Profile Amalgamation + 平台感知头为主选，含 3709 行 `configure.py` 实证与 `ofsn_policy.cpp:23` 适配）、固化 `P51-A → P51-C → Plan0050+P51-B` 与 `ofsl-ci.mjs` 动态引导、补全 `ofsl-network-gateway` 字段并保留 `package-config/schema/**`。
- 0.2.0 | 2026-12-08 | 闭环首轮独立审计 P0-3/P0-4/P1-5：修正 Botan 真实 Python 3 依赖并锁定纯 CMake 主选，补全 `customTransformers.after` ESM 重写、部分修订 `RFC-0033` 与 `@openfsn/ofsl-runtime` 无后缀接口，明确 9 包无环分层、`check:package-metadata` 与 `CMakeLists.txt:56,106` 脱离路径。
- 0.1.0 | 2026-12-08 | 初版：提出纯 TS/JS SDK 物理分离、全仓零 Python 化与可复用 TS 生态工具包决策。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc0042-pure-sdk-separation: pending: 改造生成器与打包链路实现纯 TS/JS SDK 物理分离并落地 `check:sdk-purity`; type=code; files=docs/rfc/RFC-0042-pure-ts-js-sdk-separation-and-ts-tooling-packages.md,docs/_tooling/plan/0051-pure-sdk-ts-packages-and-python-removal-plan.md; tests=docs/_tooling/plan/0051-pure-sdk-ts-packages-and-python-removal-plan.md
- feature/rfc0042-zero-python-cmake: pending: 无 Python 纯 CMake 化 `third_party/botan/CMakeLists.txt`、清理 `cmake/botan_configure.py` 与 2 个 Python 测试并落地 `check:no-python-scripts`; type=code; files=docs/_tooling/plan/0051-pure-sdk-ts-packages-and-python-removal-plan.md,third_party/botan/CMakeLists.txt; tests=docs/_tooling/plan/0051-pure-sdk-ts-packages-and-python-removal-plan.md
- feature/rfc0042-packages-ts-migration: pending: 迁移存量 5 个 `packages/*` 为纯 TS 包并清理 `packages/ofsl-sync-provider`; type=code; files=docs/_tooling/plan/0051-pure-sdk-ts-packages-and-python-removal-plan.md; tests=docs/_tooling/plan/0051-pure-sdk-ts-packages-and-python-removal-plan.md
- feature/rfc0042-scripts-package-extraction: pending: v2.12.0 合并 P51-CD 落地 5 个新增可复用 TS 生态包（含 ofsl-log-kit，合 10 包 DAG）并冻结纯 JSON 中间层契约边界; type=code; files=docs/_tooling/plan/0051-pure-sdk-ts-packages-and-python-removal-plan.md; tests=docs/_tooling/plan/0051-pure-sdk-ts-packages-and-python-removal-plan.md

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0042-maintainer-approval: pass: 维护者于 2026-12-09 正式批复 RFC-0042 为 accepted，放行 Plan0051 各批次实施（尚未代表代码实现或运行验收通过）; covers=policy/rfc0042-ts-sdk-purity,policy/rfc0042-js-sdk-derived,policy/rfc0042-zero-python-gate,policy/rfc0042-packages-ts-first,policy/rfc0042-v210-slot-untouched; reviewed=OFSL-maintainer; datetime=2026-12-09T11:30:00+08:00
- test/rfc0042-reaudit-r3: pending: 已完成第 3 轮审校修订（纯净三槽、Botan 源清单直编 src/lib、红线 12/14 边界、P51-C/D 合并 v2.12.0 与生态包升版），待独立审计员复核; covers=policy/rfc0042-ts-sdk-purity,policy/rfc0042-js-sdk-derived,policy/rfc0042-zero-python-gate,policy/rfc0042-packages-ts-first,policy/rfc0042-v210-slot-untouched; reviewed=OFSL-engineer; datetime=2026-12-09T08:00:00+08:00
- test/rfc0042-deep-audit-r2: pending: 已按多版本执行深度审计完成 P0-2/P0-3/P1-5 优化，待定向复核; covers=policy/rfc0042-ts-sdk-purity,policy/rfc0042-js-sdk-derived,policy/rfc0042-zero-python-gate,policy/rfc0042-packages-ts-first,policy/rfc0042-v210-slot-untouched; reviewed=OFSL-engineer; datetime=2026-12-08T11:30:00+08:00
- test/rfc0042-audit-r1-fix: pending: 已针对首轮独立审计 P0/P1/P2 完成修订，待原独立审计员定向复核; covers=policy/rfc0042-ts-sdk-purity,policy/rfc0042-js-sdk-derived,policy/rfc0042-zero-python-gate,policy/rfc0042-packages-ts-first,policy/rfc0042-v210-slot-untouched; reviewed=OFSL-engineer; datetime=2026-12-08T09:45:00+08:00
- test/rfc0042-proposal-draft: pending: 已起草 RFC-0042 并对齐 Plan0051 A–D 批次，待维护者审批与工程验收; covers=policy/rfc0042-ts-sdk-purity,policy/rfc0042-js-sdk-derived,policy/rfc0042-zero-python-gate,policy/rfc0042-packages-ts-first,policy/rfc0042-v210-slot-untouched; reviewed=OFSL-engineer; datetime=2026-12-08T09:10:00+08:00

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

[TypeScript Custom Transformers](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API)；[CMake Presets](https://cmake.org/cmake/help/latest/manual/cmake-presets.7.html)。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

[SPEC-SDK](../architecture/SPEC-SDK.md)；[RFC-0033](./RFC-0033-wasm-default-module-url.md)；[Plan0009](../_cross-module/plan/0009-ofsl-language-stdlib-evolution-master-plan.md)；[Plan0051](../_tooling/plan/0051-pure-sdk-ts-packages-and-python-removal-plan.md)；[RFC-0046](./RFC-0046-runtime-debug-console-and-diagnostic-logger.md)。
## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### ecologicalPackageDag [1. 10 个 TS 生态包无环分层（`v2.12.0` 合并，显式列举禁通配符）]

| 层级 | 包名（显式列举于根 `workspaces`） | 规则与自举 |
|---|---|---|
| Layer A | `package-config`（`1.0.0→1.1.0`）、`ofsl-runtime`、`codegen-kit`（`0.8.0→0.9.0`）、`ofsl-log-kit` | 零互赖，按 §3.8 切 `OFSC`；`build-packages.mjs` 纯 `node:*` 在 `FAST_STAGES` 首步前置 |
| Layer B | `ofsl-dsl-compiler`、`ofsl-generator` | 仅依赖 Layer A；`AiAudit` `scopeFiles` 仅含 `packages/*/src/*.ts`（禁改 `dist/`） |
| Layer C | `ofsl-consumer-kit`、`ofsl-delivery-kit`、`ofsl-matrix-kit`、`ofsl-network-gateway` | 依赖 Layer A/B；`ofsl-ci.mjs` 只读；`packages/docs` Junction 严禁触碰 |

### threeSlotSdkLayout [2. 纯净三槽目录]

| 槽位 | 内容与解析 | 红线 14 约束 |
|---|---|---|
| `ts/` | 纯 `.ts`（`Bundler`），含完整参数与真实返回类型 | 零相对 `.js` 导入、零 `.d.ts`/`node:*`（允许 `.wasm.js` `URL` 资产） |
| `js/` | 纯 `.js` 运行时 ESM（含保留的 `.wasm.js` glue） | 零 `.ts`/`.d.ts`/Node/CJS |
| `types/{default,web}/` | 纯 `.d.ts`（`web` 含 `OfslWebUnsupported<Msg>`，含 `Assets.d.ts` 与 support `.d.ts`） | 平级消 `**/*.ts` 冲突；`foundation/tsconfig.json.ejs` 含 `"types": []` |