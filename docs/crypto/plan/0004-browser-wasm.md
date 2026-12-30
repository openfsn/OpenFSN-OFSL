---
id: ofsl-development-modules-crypto-browser-wasm
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: crypto
version: "1.14"
datetime: "2026-06-28T22:00:00+08:00"
---

# title [crypto / browser-wasm 路径执行卡]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**地位**：业务功能开发执行卡；不是架构 SSOT，不替代 `docs/architecture/*`。
**适用范围**：`crypto` v1 浏览器 TS / WASM 交付路径的运行时、构建链与本地一致性验收。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级执行卡 |
| `overview` | 目的、背景、目标读者、范围与边界 |
| `scope` | 本卡允许和禁止的改动面 |
| `implementationPlan` | 可验证的 WASM 构建、runtime、测试步骤 |
| `timeline` | 关键里程碑与交付物 |
| `risks` | 剩余风险与禁止宣称事项 |
| `featureList` | AIAudit 可识别交付面 |
| `structuredRules` | 约束规则 |
| `acceptanceRecords` | 本地验收记录 |
| `currentStatus` | 当前阶段、目标和进度 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/architecture/OFSL-Architecture.md](../../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本卡约束 `crypto` 浏览器 TS / WASM 路径的本地 MVP：以根级 `CMakeLists.txt` 作为 WASM 主构建真源，复用同一份 C++ Core 生成 `crypto.wasm`，由 `@openfsn/ofsl-runtime` 加载，并让生成 TS SDK 通过 mock roundtrip 与错误映射测试。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Native 三路径（C++ / Node N-API / PHP FFI）已通过同向量本地验证；浏览器路径此前虽有 Emscripten 脚本，但真源仍在脚本层。本轮已在本仓落地根级 `CMakeLists.txt`、`scripts/wasm/build-module-wasm.mjs`（`build-crypto-wasm.mjs` 薄包装）、`cmake/wasm.cmake`、`packages/ofsl-runtime` 与 `tests/crypto/check-crypto-wasm.mjs`，将 WASM 主链切到统一 CMake。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

读者是维护 `crypto`、WASM runtime、Generator 产物消费路径与本地门禁的协作者；阅读目标是判断本地 browser-wasm gate 已证明什么、未证明什么，以及后续 release gate 仍需补哪些证据。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本卡覆盖 `crypto` WASM 构建脚本、runtime MVP、临时 TS 去类型转译集成测试和文档验收；不覆盖生产级 crypto、具体 Native 后端选型、真实浏览器矩阵、coverage、sanitizer、release report，也不改 DSL / IR / IDL / C API / Core 语义。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 路径 | 动作 | 边界 |
|---|---|---|
| `packages/ofsl-runtime/**` | 新增 runtime MVP 包 | 当前为本仓 workspace 落点；独立发布仍是后续治理事项 |
| `CMakeLists.txt` | 新增根级统一 WASM target graph | 通过 `OFSL_TARGET_WASM=ON` 发出 `ofsl_crypto_wasm` |
| `scripts/wasm/build-module-wasm.mjs` | 新增参数化 WASM 构建（`--module <m>`） | 读 `modules.json`；CMake target `ofsl_<m>_wasm` |
| `scripts/wasm/build-crypto-wasm.mjs` | 薄包装转发 `build-module-wasm.mjs --module crypto` | `build:wasm` 入口不变；按宿主分隔 CMake 工作目录（P12） |
| `scripts/cmake/resolve-cmake-tools.mjs` | 统一解析 CMake / Emscripten 工具链 | Native/WASM 包装脚本共享；POSIX 优先 `build/cmake-linux/bin/cmake`，避开 CMake 4.2.x 的 Emscripten 不兼容区间 |
| `cmake/wasm.cmake` | 记录共享 WASM flags 与导出参数拼装 | 由根级 CMake 实际 include，不再只是静态 helper |
| `tests/crypto/check-crypto-wasm.mjs` | 新增本地集成测试 | 通过临时去类型转译和 workspace package link 验证生成 SDK 消费面 |
| `package.json` | 新增 `build:wasm` / `test:crypto-wasm` 并纳入 `ci` | 依赖可用 Emscripten 环境 |
| `docs/crypto/plan/*.md` | 记录执行卡与验收证据 | 不替代架构 SSOT |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] 环境前置依赖：`build:wasm` / `test:crypto-wasm` / `ci` 要求本地可用 Emscripten——emsdk 6.0.0 须置于 `build/emsdk/`（脚本探测 `build/emsdk/upstream/emscripten`），或激活 emsdk 使 `emcc` / `em++` 进入 `PATH`；二者皆缺时 `scripts/wasm/build-crypto-wasm.mjs` fail-fast 并提示安装。无 emsdk 的环境（含纯净远程 CI runner）必须先预置该工具链，否则该步必然失败。
- [x] 使用本地 emsdk 6.0.0 或 PATH 中的 Emscripten 运行 `npm run build:wasm`，由 `scripts/wasm/build-crypto-wasm.mjs` 先生成最新产物，再调用根级 `CMakeLists.txt` configure/build `ofsl_crypto_wasm`，产出 `dist/wasm/crypto/crypto.js` 与 `crypto.wasm`。
- [x] WASM 构建复用 `dist/cpp/crypto/crypto_c_api.cpp`、`cpp/core/crypto/crypto_core.cpp`、`cpp/runtime/ofsn_runtime.cpp`，并启用 `-fexceptions`、`-sDISABLE_EXCEPTION_CATCHING=0`、`-sWASM_BIGINT`。
- [x] `@openfsn/ofsl-runtime` MVP 提供 `loadOfslWasm`、`OFSLError`、`createHandle`、`destroyHandle`、`callBytes`，buffer 经 `ofsn_alloc` / `ofsn_free`。
- [x] `test:crypto-wasm` 创建临时 workspace package link，保留生成 SDK 的 `@openfsn/ofsl-runtime` 裸导入，并用临时去类型转译执行本地集成测试。
- [x] `test:crypto-wasm` 覆盖固定密文 `4f46534c4d4f434b31a5a4a7`、空 / `openfsn` / 字节向量 roundtrip、invalid ciphertext `-1001` 错误映射。
- [x] `test:crypto-wasm-browser`：Playwright Chromium 加载 `dist/wasm/crypto` + `@openfsn/ofsl-runtime`（真实浏览器 smoke）。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| 执行卡 | browser-wasm 范围和禁宣称边界 | 已完成 | `browser-wasm.md` |
| 构建链 | Emscripten 产出 crypto WASM | 已完成 | `scripts/wasm/build-crypto-wasm.mjs`、`dist/wasm/crypto/*` |
| runtime | MVP runtime 加载与 C API 调用 | 已完成 | `packages/ofsl-runtime/**` |
| 集成测试 | 生成 SDK 经 WASM roundtrip | 已完成 | `tests/crypto/check-crypto-wasm.mjs` |
| 发布验收 | 浏览器 Playwright smoke + release report | 已完成 | `check-crypto-wasm-browser.mjs`、`reports/release/0.1.2/*` |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解 |
|---|---|
| `ci` 现在要求本地可用 Emscripten | 脚本显式查找 `build/emsdk/upstream/emscripten` 与 PATH；缺失时 fail-fast 并提示安装 emsdk |
| WSL/Linux WASM 依赖本地平台化工具链 | 当前工作区已在 gitignored `build/emsdk-linux` 安装 Linux emsdk 6.0.1，并在 `build/cmake-linux/bin/cmake` 放置 CMake 3.31.8；纯净 runner 必须预置等价 Linux emsdk 与受支持 CMake 版本，否则 `test:crypto-wasm` fail-fast |
| 测试仍不是完整 TS 打包或真实浏览器测试 | 验收记录只声明“临时去类型转译 + workspace package exports 解析”的本地集成 gate |
| Windows 若无 `ninja` 则退回 `NMake Makefiles` | 包装脚本显式切换 generator，并为该路径关闭 `--parallel` 噪音 |
| `packages/ofsl-runtime` 与 SPEC-Repo 目标态 `runtime/ts` 不一致 | 本轮按执行卡允许写入面落地；后续如需目录收敛，单独建迁移卡 |
| release gate 未闭环 | 禁止宣称 `crypto` v1 发布级交付 |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/crypto-browser-wasm-card: done: 建立 browser-wasm 执行卡并记录本地 gate 与 release 边界; type=doc; files=docs/crypto/plan/0004-browser-wasm.md; tests=package.json
- feature/crypto-wasm-build-chain: done: 建立根级 CMake WASM 主构建链；`build-module-wasm.mjs` 参数化 + `build-crypto-wasm.mjs` 薄包装，复用同源 C++ Core; type=code; files=CMakeLists.txt,scripts/cmake/resolve-cmake-tools.mjs,scripts/wasm/build-module-wasm.mjs,scripts/wasm/build-crypto-wasm.mjs,cmake/wasm.cmake,ofsl/registry/modules.json; tests=tests/crypto/check-crypto-wasm.mjs
- feature/ofsl-runtime-mvp: done: 新增 `@openfsn/ofsl-runtime` MVP，支持生成 TS SDK 的 create / callBytes / destroy 路径; type=code; files=packages/ofsl-runtime; tests=tests/crypto/check-crypto-wasm.mjs
- feature/crypto-wasm-browser-smoke: done: Playwright Chromium 真实浏览器加载 WASM + runtime; type=code; files=tests/crypto/check-crypto-wasm-browser.mjs,tests/crypto/browser/wasm-smoke.html; tests=tests/crypto/check-crypto-wasm-browser.mjs
- feature/crypto-wasm-browser-bootstrap: done: `test:crypto-wasm-browser` 在缺少 repo-local Playwright 时自动隔离安装到 `build/playwright-deps`，便于开源用户首次运行; type=code; files=tests/crypto/check-crypto-wasm-browser.mjs; tests=tests/crypto/check-crypto-wasm-browser.mjs
- feature/crypto-wasm-crosslang: done: 本地验证 WASM 与既有 mock 向量一致并纳入 `ci`; type=code; files=tests/crypto/check-crypto-wasm.mjs,package.json; tests=tests/crypto/check-crypto-wasm.mjs

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/wasm-core-single-source: WASM 构建必须复用 C API glue、C++ Core 与 runtime 同源文件，不得另写浏览器实现; bind=feature/crypto-wasm-build-chain
- policy/wasm-exceptions-on: WASM flags 必须包含 `-fexceptions`、`-sDISABLE_EXCEPTION_CATCHING=0`、`-sWASM_BIGINT`; bind=feature/crypto-wasm-build-chain
- policy/wasm-buffer-via-ofsn-alloc: Runtime 传给 C API 的 buffer 必须经 `ofsn_alloc` / `ofsn_free`; bind=feature/ofsl-runtime-mvp
- policy/ofsl-error-via-status-name: `OFSLError.name` 必须经 `ofsn_status_name` 填充，禁止本地硬编码映射; bind=feature/ofsl-runtime-mvp
- policy/wasm-crossplatform-build-dir: WASM CMake 工作目录须按宿主平台分隔（Windows `build/cmake/wasm`，POSIX `wasm-${platform}`），避免跨宿主复用 CMakeCache 导致源路径冲突（P12）; bind=feature/crypto-wasm-build-chain
- policy/playwright-bootstrap-isolated: 浏览器 smoke 缺少 repo-local Playwright 时，只能安装到被忽略的 `build/playwright-deps` 隔离目录；不得要求全局安装或污染仓库根依赖; bind=feature/crypto-wasm-browser-bootstrap
- policy/no-release-overclaim: 当前证据只证明 Windows 与 WSL/Linux 本地集成 gate；不证明真实浏览器矩阵、coverage、sanitizer、`audit_report`、`artifact_manifest` 或 release report; bind=feature/crypto-browser-wasm-card,feature/crypto-wasm-crosslang

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### currentRecords [当前记录]

- test/crypto-wasm-browser-bootstrap: pass: 删除 `build/playwright-deps` 后运行 `tests/crypto/check-crypto-wasm-browser.mjs`，脚本自动隔离安装 Playwright 并返回 1 pass / 0 skipped；随后 `npm run ci:fast` 通过; covers=policy/playwright-bootstrap-isolated,policy/wasm-buffer-via-ofsn-alloc,policy/no-release-overclaim; reviewed=Codex; datetime=2026-06-28T22:00:00+08:00
- test/crypto-wasm-browser-chromium: pass: `tests/crypto/check-crypto-wasm-browser.mjs` 使用 Playwright headless Chromium 加载 ofsn_alloc smoke; covers=policy/wasm-buffer-via-ofsn-alloc,policy/no-release-overclaim; reviewed=Cursor; datetime=2026-06-28T01:00:00+08:00
- test/crypto-wasm-build-param: pass: T6 build-module-wasm + check-crypto-wasm; covers=policy/wasm-crossplatform-build-dir,policy/wasm-core-single-source,policy/no-release-overclaim; reviewed=Cursor; datetime=2026-06-27T23:00:00+08:00
- test/crypto-wasm-wsl-linux-toolchain-resolved: pass: WSL/Linux emsdk+cmake 后 test:crypto-wasm 1/1; covers=policy/wasm-crossplatform-build-dir,policy/wasm-core-single-source,policy/wasm-exceptions-on,policy/wasm-buffer-via-ofsn-alloc,policy/ofsl-error-via-status-name,policy/no-release-overclaim; reviewed=Cursor; datetime=2026-06-26T14:10:00+08:00
- test/crypto-browser-wasm-implemented: pass: ci exit 0 + test:crypto-wasm roundtrip; covers=policy/wasm-core-single-source,policy/wasm-exceptions-on,policy/wasm-buffer-via-ofsn-alloc,policy/ofsl-error-via-status-name,policy/no-release-overclaim; reviewed=Codex; datetime=2026-06-19T23:12:06+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本卡处于本地 MVP 完成、release gate 0.1.2 已通过阶段。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

目标是让 `crypto` 浏览器 WASM 路径在当前工作区可重复构建、可由生成 TS SDK 经 runtime 调用，并进入本地 `ci` 门禁。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成根级 CMake WASM 主链、runtime MVP、WASM 参数化构建、Node 集成测试与 Playwright Chromium 浏览器 smoke（`test:crypto-wasm-browser` 1/1）；该 smoke 已支持缺少 repo-local Playwright 时自动隔离 bootstrap 到 `build/playwright-deps`。2026-06-28 release gate 0.1.2 PASSED（`audit_report` + `artifact_manifest`）。仍待完整 TS 打包链与多浏览器矩阵扩展。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.14 | 2026-06-28 | Playwright Chromium smoke 支持开源首次运行隔离 bootstrap；`build/playwright-deps` 被忽略且不污染仓库根依赖。
- 1.13 | 2026-06-28 | Playwright Chromium smoke；release gate 0.1.2 PASSED；wasm CMake 守卫对齐 ofsl-module.cmake。
- 1.12 | 2026-06-27 | build-module-wasm 参数化；build-crypto-wasm 薄包装；modules.json build.wasm 更新。
- 1.11 | 2026-06-26 | WSL/Linux emsdk+cmake 后 test:crypto-wasm 通过；工具链阻塞解除。
- 1.10 | 2026-06-26 | WASM CMake 工作目录按宿主分隔（P12）；新增 policy/wasm-crossplatform-build-dir。
- 1.7–1.0 | 2026-06-19–25 | 初版 browser-wasm 链路与 PlanV1 迁移；详见 git history。

