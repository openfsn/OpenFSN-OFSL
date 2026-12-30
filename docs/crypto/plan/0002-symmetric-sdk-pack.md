---
id: ofsl-development-modules-crypto-symmetric-sdk-pack
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: crypto
version: "1.14"
datetime: "2026-09-23T18:43:58+08:00"
---

# title [crypto / 对称加密与 SDK 跨平台打包执行卡]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**地位**：业务功能开发执行卡；不是架构 SSOT，不替代 `docs/architecture/*`。
**适用范围**：`crypto` v1 真实 AES-256-GCM/CBC（Commons 线格式对齐）、Generator 直出 SDK 包清单与 `pack:sdk` 跨平台预编译打包、`materialize:sdk` 标准 SDK 交付目录、`export:smoke` 离线 smoke 消费项目导出（阶段①：本地 workspace + tgz/目录直传，非 npm 注册表发布）。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级执行卡 |
| `overview` | 目的、背景、目标读者、范围与边界 |
| `scope` | 本卡允许和禁止的改动面 |
| `implementationPlan` | 可验证的对称加密、Generator 模板与打包步骤 |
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

本卡约束 `crypto` 模块三项阶段①交付：① C++ Core 实现 AES-256-GCM/CBC 并与 OpenFSN-Commons Symmetric 线格式逐字节对齐（P5）；② Generator 直出 node/ts SDK `package.json` 与编译配置，`pack:sdk` 一键产出含 win32-x64 与 linux-x64 预编译 `.node` 的自包含 tgz（安装端零工具链）；③ `materialize:sdk` 汇总 `c/cpp/wasm/ts/js/nodejs/php/demo` 标准交付目录，`export:smoke` 只复制 OFSL 生成物到离线 smoke 项目。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

此前 SDK 生成物经 `workspace:*` 软链供生态内消费，但 `exports.default` 指向 `.ts`、node binding 伸出包外取 cpp 源，无法 `npm pack` 后在服务器直跑。Commons 侧 AES 适配需 OFSL 提供与线格式一致的真实对称加密能力。离线 smoke 项目曾维护手写测试代码，造成 SDK demo 来源重复。本轮贯通 DSL→Core→Native 对称 API，并新增 `scripts/sdk/*` 打包、交付目录物化与离线导出管线。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

读者是维护 `crypto` 契约、C++ Core、Generator node/ts 模板、SDK 打包脚本与离线 demo 的协作者；阅读目标是判断对称加密、tgz 打包、标准 SDK 目录与离线 smoke 导出本地 gate 已证明什么、WSL 预编译前置依赖是什么，以及 npm 注册表发布（阶段③）仍缺什么。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本卡覆盖对称加密 DSL/IR/IDL/Core、Generator SDK 模板、sdk 打包脚本、标准 SDK 交付目录、离线 smoke demo 与对称加密跨实现测试；不覆盖 npm 注册表正式发布、optionalDependencies 多子包矩阵、Alpine musl 预编译；不改 H1-H5 / P1-P15。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 路径 | 动作 | 边界 |
|---|---|---|
| `ofsl/dsl/modules/crypto/crypto.ofsl.ts` | 新增 aes256Gcm/Cbc 四函数 | DSL-first，经 Compiler 更新 IR/IDL |
| `ofsl/ir/crypto/crypto.ir.json` | 同步 IR | 禁止手改绕过 Compiler |
| `ofsl/idl/crypto/crypto.json` | 同步 IDL | 禁止手改绕过 Compiler |
| `cpp/core/crypto/crypto_core.*` | 实现 AES-256-GCM/CBC | 唯一手填语义层；当前不预设生产后端，保持现有本地同向量实现 |
| `cpp/runtime/ofsn_runtime.cpp` | Emscripten 分支 `ofsn_random_bytes` 接 `getentropy` | WASM CSPRNG，修双轨随机源缺口；仅实现既有函数，无新公共面 |
| `tests/crypto/check-crypto-wasm.mjs` | 新增 WASM 轨 GCM/CBC 跨语言向量 | P5 tier-1：WASM 自往返 + Node(Commons) 双向交叉 |
| `cpp/c_api/ofsn_crypto.h` | 新增 C API 声明 | Generator 产出，only-add |
| `generator/templates/node_sdk/*` | CMake-first 加载、package.json、tsconfig、-fexceptions | 受保护目录 |
| `generator/templates/node_sdk/package.json.ejs` | 注入 `scripts.install` → `ensure-prebuilt-addon.mjs` | 安装期只校验 prebuilds/build/Release，warn 指向 `npm run build:native` |
| `generator/templates/node_sdk/sdk.ts.ejs` | 改为固定路径查找原生 `.node`，不再依赖 node-gyp-build | 受保护目录 |
| `generator/templates/ts_sdk/package.json.ejs` 等 | ts SDK 编译出口与 files | 受保护目录 |
| `generator/templates/node_sdk/ensure-prebuilt-addon.mjs.ejs` | 新增 install 生命周期脚本模板 | idlc-schema-map + sdk-targets 登记 |
| `generator/src/idlc-schema-map.json` | 登记新模板 | 与 generate-from-idl.mjs 同步 |
| `scripts/sdk/*` | build/prebuild/pack 编排 | shell:false / WSL 脚本 |
| `examples/offline-smoke/**` | 离线消费 demo 模板 | 无 registry 依赖；导出到 smoke 项目后直接验收 |
| `tests/crypto/check-crypto-symmetric.mjs` | Commons 线格式交叉验证 | 兼容性补充 gate，不作为新增红绿向量主入口 |
| `tests/modules/crypto/vectors/*.json` | 对称 / AEAD 红绿 matrix 向量 | 后续公开能力 MUST 走通用 matrix 模板 |
| `package.json` | build:sdk / prebuild:sdk / pack:sdk / materialize:sdk / export:smoke / export:smoke:copy | 阶段①本地 + tgz + 标准 SDK 目录 + 离线导出 |
| `docs/crypto/plan/0002-symmetric-sdk-pack.md` | 本执行卡 | 满足 change-size / protected-changes |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] DSL 新增 aes256GcmEncrypt/Decrypt、aes256CbcEncrypt/Decrypt，Compiler 更新 IR/IDL。
- [x] C++ Core 实现 AES-256-GCM/CBC，线格式 GCM=IV12||ct||tag16、CBC=IV16||ct(PKCS#7)，与 Commons 对齐。
- [x] Generator node SDK：移除 `install` 侧依赖入口与 `bundledDependencies`，改为直接加载 prebuilds/build/Release `.node`；`package.json`/`tsconfig` 模板保留 `binding.gyp/addon.cc` 作为源码编译兜底。
- [x] Generator node SDK：`package.json.ejs` 增加 `scripts.install`，emit `scripts/ensure-prebuilt-addon.mjs` 校验预编译 `.node` 并指引 OFSL `build:native`（禁止安装期裸 node-gyp 重建）。
- [x] 已移除此前旧外部后端 Native 接线；当前工作区继续保留 Native / WASM / 对称互操作本地 gate，生产后端待重新选型。
- [x] `scripts/sdk/*`：`copy-native-sources` 镜像 cpp/.wasm、`build-sdk` tsc 编译、`prebuild`（win32-x64 与 WSL linux-x64）通过 CMake 构建二进制并落 prebuilds、`pack` 产 tgz 到 `dist/_artifacts/`。
- [x] WSL 前置：需 `build-essential`（make/gcc/g++）；Windows 侧 CMake 产 linux-x64 后置。
- [x] `tests/crypto/check-crypto-symmetric.mjs`：OFSL↔Node(Commons) 双向兼容 + 自往返 + INVALID_CIPHERTEXT；该脚本保留为 Commons wire 兼容性补充 gate。
- [x] 对称 / AEAD 新增公开能力红绿向量统一进入 `tests/modules/crypto/vectors/*.json`，验收主入口为 `npm run test:matrix -- crypto`。
- [x] WASM 轨 CSPRNG：`ofsn_runtime.cpp` Emscripten 分支接 `getentropy`（映射 crypto.getRandomValues / Node randomFillSync），修复 GCM/CBC 随机 IV 在 WASM 下 `OFSN_ERR_INTERNAL` 的双轨缺口。
- [x] WASM 轨 GCM/CBC P5 跨语言向量：`check-crypto-wasm.mjs` 自往返 + Node(Commons) 双向交叉 + 非法密文映射。
- [x] `materialize:sdk`：生成 `dist/sdk/{c,cpp,wasm,ts,js,nodejs,php,demo}`，包含源码、头文件、`.wasm`、`.lib`、`.dll`、`.node` 与 manifest。
- [x] SDK `bin` 交付可运行 demo：Windows native `bin` 只放 `ofsl_crypto_demo.exe`（双击可见 PASS/FAIL，`--ci` 非交互），内部 `crypto_cpp_test.exe` 只作为 `build:native` 测试产物。
- [x] SDK 交付二进制脱敏：`.lib` / `.dll` / `.exe` / `.node` 不得携带本机仓库绝对路径文本，避免离线消费包泄漏构建机路径。
- [x] `export:smoke`：将 `dist/sdk`、OFSL demo 模板与离线 tgz 制品复制到 `<smoke-root>`，目标项目不维护手写测试代码。
- [ ] npm 注册表发布与 optionalDependencies 多平台子包矩阵（阶段③，RFC 范畴）。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| 对称加密 Core | Commons 线格式对齐 | 已完成 | `crypto_core.cpp`、C API |
| SDK 模板 | Generator 直出可 pack 包 | 已完成 | node/ts package.json.ejs |
| 预编译打包 | win+linux tgz 自包含，Node SDK 不依赖 `node-gyp-build` install 入口 | 已完成 | `npm run pack:sdk`、`dist/_artifacts/*.tgz` |
| SDK 交付目录 | 多语言 SDK 可引用文件统一输出，native bin 为可运行 demo | 已完成 | `npm run materialize:sdk`、`dist/sdk/**/ofsl_crypto_demo.exe` |
| 离线 smoke 导出 | 干净消费项目只复制 OFSL 生成物，保留 `.npm-cache` / `build` / `node_modules` 再生目录 | 已完成 | `npm run export:smoke -- <smoke-root>`；已生成后快速复制用 `npm run export:smoke:copy -- <smoke-root>` |
| 注册表发布 | npm 公用包 | 未排期 | RFC + release 治理 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解 |
|---|---|
| WSL 缺 build-essential 导致 Linux 预编译失败 | 文档写明一次性 `apt install build-essential`；无预编译时 install 钩子源码编译兜底 |
| ts(WASM) 轨 tgz 含 `workspace:*` runtime 依赖 | 阶段①服务器用 node 原生轨；WASM 独立装包另批处理 |
| 预编译未覆盖 Alpine musl | 当前仅 linux-x64-gnu；Alpine 需另编 musl 或走 WASM 轨 |
| 变更面 >8 且触碰受保护目录 | 本执行卡作为方案文档依据 |
| 离线 smoke 项目重新手写 demo 导致重复劳动 | demo 只能落在 `examples/offline-smoke/**`，目标项目通过 `export:smoke` 覆盖式复制；`.npm-cache` / `build` / `node_modules` 作为再生目录可保留 |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/crypto-symmetric-core: done: AES-256-GCM/CBC 与 Commons 线格式对齐; type=code; files=cpp/core/crypto/crypto_core.cpp,ofsl/dsl/modules/crypto/crypto.ofsl.ts; tests=tests/crypto/check-crypto-symmetric.mjs,tests/modules/crypto/vectors/smoke.json,tests/modules/crypto/vectors/attack.json

### sdkDeliveryFeatures [SDK 交付功能]

- feature/crypto-sdk-pack: done: pack:sdk 产出含 win/linux 预编译的自包含 node/ts tgz; type=code; files=scripts/sdk,generator/templates/node_sdk,generator/templates/ts_sdk; tests=package.json
- feature/crypto-node-template-load-path: done: Node SDK 运行时改为优先加载 `prebuilds/<platform-arch>`，回退 `build/Release`; type=code; files=generator/templates/node_sdk/package.json.ejs,generator/templates/node_sdk/sdk.ts.ejs; tests=package.json,scripts/sdk/prebuild.mjs
- feature/crypto-sdk-delivery: done: materialize:sdk 产出 c/cpp/wasm/ts/js/nodejs/php/demo 标准 SDK 交付目录; type=code; files=scripts/sdk/materialize-delivery.mjs,examples/offline-smoke,package.json; tests=package.json
- feature/crypto-sdk-native-refresh: partial: 显式刷新 legacy C/C++ Native 路由并对 scoped 物化失败恢复原始交付树；尚未完成隔离 package consumer 验收; type=code; files=scripts/sdk/materialize-delivery.mjs,scripts/sdk/materialize-delivery-scope.mjs,scripts/sdk/build-consumer-manifest.mjs; tests=tests/sdk/materialize-delivery-scope.test.mjs,tests/sdk/consumerManifestSelection.test.mjs,tests/crypto/nativeRunnerSupport.test.mjs
- feature/crypto-permission-context-wrapper: done: Java / Python / PHP / TS/WASM / Node 路径已跟随 `attributes.requires` 绑定 generated Context create/bind/destroy；旧无 Context 调用继续 default-deny; type=code; files=generator/templates/java_sdk,generator/templates/python_sdk,generator/templates/php_sdk,scripts/generator/lib,tests/framework,tests/crypto; tests=tests/modules/crypto/vectors/smoke.json,tests/crypto/checkCryptoBatch1.mjs,tests/crypto/check-crypto-native.mjs,tests/crypto/check-crypto-wasm.mjs,tests/crypto/check-crypto-symmetric.mjs
- feature/crypto-offline-smoke-export: done: export:smoke 覆盖导出 OFSL 生成 SDK/demo/artifacts 到离线 smoke 项目; type=code; files=scripts/sdk/export-offline-smoke.mjs,examples/offline-smoke,package.json; tests=examples/offline-smoke/scripts/verify-offline.mjs
- feature/crypto-npm-publish: pending: npm 注册表正式发布与 optional 子包矩阵; type=doc; files=docs/crypto/plan/0002-symmetric-sdk-pack.md; tests=package.json

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/dsl-first-symmetric: 对称加密 API 只经 .ofsl.ts→IR→IDL→Generator，禁止手改下游; bind=feature/crypto-symmetric-core
- policy/no-handwritten-sdk-shell: SDK 与 package.json 一律 Generator 产出，禁止手写薄壳; bind=feature/crypto-sdk-pack
- policy/prebuild-not-publish: 阶段①仅 tgz 直传，不宣称 npm 注册表已发布; bind=feature/crypto-sdk-pack,feature/crypto-npm-publish
- policy/gate-layering: 本地 tgz 冒烟与 release gate 分开记录; bind=feature/crypto-sdk-pack
- policy/sdk-delivery-contains-language-surfaces: `dist/sdk` 必须包含 `c/cpp/wasm/ts/js/nodejs/php` 可引用文件面与 `demo` 目录; bind=feature/crypto-sdk-delivery,feature/crypto-offline-smoke-export
- policy/sdk-bin-is-demo: SDK `bin` 目录 MUST 交付可人工运行的 `ofsl_crypto_demo.exe`，内部测试 exe 不得作为 SDK bin 交付面; bind=feature/crypto-sdk-delivery,feature/crypto-offline-smoke-export
- policy/sdk-binaries-no-build-path: SDK 交付二进制 `.lib` / `.dll` / `.exe` / `.node` MUST 不包含本仓绝对路径文本; bind=feature/crypto-sdk-delivery,feature/crypto-sdk-pack,feature/crypto-offline-smoke-export
- policy/offline-demo-owned-by-ofsl: 离线 smoke demo MUST 只从 `examples/offline-smoke/**` 导出，目标项目不得作为测试源码维护来源; bind=feature/crypto-offline-smoke-export
- policy/node-sdk-cmake-delivery: Node SDK tgz MUST 直接携带预编译 `.node` 到 `prebuilds/<platform-arch>/`，并通过 `npm run build:node` 提供源码编译兜底; bind=feature/crypto-sdk-pack,feature/crypto-offline-smoke-export
- policy/matrix-redgreen-primary: 新增对称 / AEAD 公开能力红绿测试 MUST 进入 `tests/modules/crypto/vectors/*.json` 并优先用 `npm run test:matrix -- crypto` 验收；`check-crypto-symmetric.mjs` 只保留 Commons wire 兼容性补充; bind=feature/crypto-symmetric-core
- policy/permission-context-generated-wrapper: 含非空 `attributes.requires` 的 crypto SDK 调用 MUST 走 generated Context wrapper，缺失或销毁后的 Context MUST default-deny; bind=feature/crypto-permission-context-wrapper
- policy/sdk-native-refresh-scope: legacy Native route refresh MUST 保留原有 selection 和非目标交付面原始字节，写入中途失败 MUST 恢复完整交付树；Native runner MUST 限定超时与输出大小; bind=feature/crypto-sdk-native-refresh

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### currentAuthEvidence [当前权限证据]

- test/crypto-sdk-dist-snapshot: pending: 本地 `dist/sdk` 的 69 个变更文件中 67 个列入 manifest，`manifest.json` 为元数据本身，`c/bin/linux-x64/libofsl_crypto.so` 未列入；consumer manifest 的 41 个 Native 资产尺寸与 SHA-256 均匹配，未列入的 Linux 文件不作为可消费或发布证据; covers=policy/sdk-native-refresh-scope; reviewed=Codex; datetime=2026-09-23T18:43:58+08:00
- test/crypto-sdk-native-refresh-focused: pass: `node --test tests/sdk/consumerManifestSelection.test.mjs tests/sdk/materialize-delivery-scope.test.mjs tests/crypto/nativeRunnerSupport.test.mjs` 23/23、`node tests/crypto/check-crypto-native.mjs --run-only` 3/3、`npm run ci:tooling` 19 阶段与 `npm run audit` 通过；仅证明本地 focused、工具链和既有 Native 产物运行，未进行隔离 package consumer 或正式 release 验收; covers=policy/sdk-native-refresh-scope; reviewed=Codex; datetime=2026-09-23T18:35:15+08:00
- test/crypto-permission-context-wrapper: pass: `npm run test:matrix:crypto` 450/450、Java/Python/PHP adapter focused matrix、`node tests/crypto/checkCryptoBatch1.mjs`、`node tests/crypto/check-crypto-native.mjs --run-only`、`npm run test:executable-contracts` 与 `npm run ci:tooling` 均通过，证明 crypto SDK Context wrapper 跟随 generated auth ABI; covers=policy/no-handwritten-sdk-shell,policy/matrix-redgreen-primary,policy/permission-context-generated-wrapper; reviewed=Codex; datetime=2026-07-30T00:15:27+08:00

### currentCoverageEvidence [当前绑定证据]

- test/crypto-doc-legacy-coverage-sync: pass: 本轮仅同步既有 crypto SDK / pack / offline smoke 受管记录的精确 `tests=` 绑定，防止 cochange 后旧 feature 缺验收路径；未新增 crypto 算法能力或发布声明; covers=policy/dsl-first-symmetric,policy/no-handwritten-sdk-shell,policy/prebuild-not-publish,policy/sdk-delivery-contains-language-surfaces,policy/offline-demo-owned-by-ofsl,policy/node-sdk-cmake-delivery,policy/matrix-redgreen-primary,policy/permission-context-generated-wrapper; tests=tests/crypto/check-crypto-symmetric.mjs,tests/modules/crypto/vectors/smoke.json,tests/modules/crypto/vectors/attack.json,package.json,scripts/sdk/prebuild.mjs,examples/offline-smoke/scripts/verify-offline.mjs,tests/crypto/checkCryptoBatch1.mjs,tests/crypto/check-crypto-native.mjs,tests/crypto/check-crypto-wasm.mjs; reviewed=codex; datetime=2026-07-30T00:15:27+08:00

### latestRecords [最近记录]

- test/crypto-symmetric-matrix-template-sync: pass: 对称 / AEAD 红绿用例主入口已收敛到 `tests/modules/crypto/vectors/*.json` + `npm run test:matrix -- crypto`，`check-crypto-symmetric.mjs` 保留为 Commons wire 兼容性补充 gate; covers=policy/dsl-first-symmetric,policy/matrix-redgreen-primary; reviewed=Codex; datetime=2026-06-29T00:00:00+08:00
- test/crypto-node-sdk-load-path: pass: Node SDK JS 包装层改为按 `prebuilds/<platform-arch>` / `build/Release` 固定路径加载 addon；验收精确对应 `package.json,scripts/sdk/prebuild.mjs`，模板不再声明 `node-gyp-build` install 依赖，未引入运行时安装钩子; covers=policy/prebuild-not-publish,policy/no-handwritten-sdk-shell,policy/node-sdk-cmake-delivery; reviewed=Codex; datetime=2026-06-26T18:20:00+08:00

### packageHistoryEvidence [包历史证据]

- test/crypto-sdk-bin-demo-and-binary-scrub: pass: `pack:sdk --skip-linux`、`materialize:sdk --skip-build` 后，`dist/sdk` native `bin` 只含 `ofsl_crypto_demo.exe` 与 DLL，SDK 二进制路径扫描无本仓绝对路径；F 盘 fresh offline install 与 `npm run acceptance` 通过并直接执行交付 bin demo; covers=policy/sdk-delivery-contains-language-surfaces,policy/sdk-bin-is-demo,policy/sdk-binaries-no-build-path,policy/offline-demo-owned-by-ofsl; reviewed=Codex; datetime=2026-06-24T09:00:00+08:00
- test/crypto-sdk-bin-demo-reaudit: pass: `build:native` 产出 `ofsl_crypto_demo.exe`，`materialize:sdk` 将 native SDK `bin` 收口为可运行 demo；F 盘 `npm run acceptance` 直接执行 `sdk\\cpp\\bin\\windows-x64\\ofsl_crypto_demo.exe --ci` 通过; covers=policy/sdk-delivery-contains-language-surfaces,policy/sdk-bin-is-demo,policy/offline-demo-owned-by-ofsl; reviewed=Codex; datetime=2026-06-24T02:40:00+08:00
- test/crypto-sdk-delivery-offline-smoke-reaudit: pass: Node SDK tgz 移除 `node-gyp-build` 后，`export:smoke`、清空 F 盘 `node_modules/.npm-cache/build`、`npm ci --offline`、`npm run acceptance`、`npm ls --all` 与污染扫描均通过; covers=policy/sdk-delivery-contains-language-surfaces,policy/offline-demo-owned-by-ofsl,policy/node-sdk-cmake-delivery; reviewed=Codex; datetime=2026-06-24T02:10:00+08:00

### historyRecords [历史记录]

- test/crypto-sdk-delivery-offline-smoke: pass: materialize:sdk 生成标准 SDK 目录，export:smoke 导出后 `npm ci --offline` 与 `npm run acceptance` 通过; covers=policy/sdk-delivery-contains-language-surfaces,policy/offline-demo-owned-by-ofsl; reviewed=Codex; datetime=2026-06-23T23:30:00+08:00
- test/crypto-symmetric-wasm-p5: pass: WASM 轨 GCM/CBC 自往返 + Node(Commons) 双向交叉 + 非法密文映射全过（修 ofsn_runtime Emscripten getentropy 后）；npm run ci 全链路全绿; covers=policy/dsl-first-symmetric; reviewed=Cursor; datetime=2026-06-22T07:30:00+08:00
- test/crypto-sdk-pack-wsl-smoke: pass: WSL 从 tgz 零工具链 npm i 后 GCM 往返 PASS；`npm run pack:sdk` 产 win+linux prebuilds; covers=policy/prebuild-not-publish,policy/no-handwritten-sdk-shell; reviewed=Cursor; datetime=2026-06-21T22:20:00+08:00
- test/crypto-symmetric-wire: pass: check-crypto-symmetric OFSL↔Node(Commons) 双向兼容与 INVALID_CIPHERTEXT; covers=policy/dsl-first-symmetric; reviewed=Cursor; datetime=2026-06-21T22:00:00+08:00
- test/generator-check-p12: pass: check:generator 18 制品确定性、check-template-contracts 18 契约通过; covers=policy/dsl-first-symmetric,policy/no-handwritten-sdk-shell; reviewed=Cursor; datetime=2026-06-21T22:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

阶段①已完成：对称加密 Core + SDK 跨平台 tgz 打包 + 标准 SDK 交付目录 + 离线 smoke 导出本地 gate；npm 注册表发布未开始。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是保持 OFSL 仓库作为 SDK/demo 唯一来源，并通过本地生成、导出与离线消费验收。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成 DSL/Core/Generator/scripts/sdk/测试、WSL 装包冒烟、`dist/sdk` 标准交付目录与离线 smoke 导出；Node SDK tgz 已移除 `node-gyp-build` 安装侧依赖，改为 CMake prebuilds 直装；F 盘离线 demo 不再依赖外层 override；SDK native `bin` 已收口为可双击观察的 `ofsl_crypto_demo.exe`，交付二进制已加入本仓绝对路径脱敏与扫描；对称 / AEAD 红绿向量主入口已收敛到通用 matrix 模板，`check-crypto-symmetric.mjs` 保留为 Commons wire 兼容性补充 gate；本轮已复验 generated permission Context wrapper 和 default-deny 路径。待处理：新的生产后端选型、WASM 生产级证据、npm 发布 RFC、Alpine musl 预编译。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.14 | 2026-09-23 | 记录 Native 路由刷新及本地验证边界。
- 1.13 | 2026-07-30 | 同步 generated permission Context wrapper 与 crypto matrix / executable contracts / tooling gate 复验证据。
- 1.12 | 2026-06-29 | 收敛对称 / AEAD 红绿测试口径：主入口为 `tests/modules/crypto/vectors/*.json` + `npm run test:matrix -- crypto`，`check-crypto-symmetric.mjs` 降为 Commons wire 兼容性补充 gate。
- 1.11 | 2026-06-27 | Node postinstall：`ensure-prebuilt-addon` 模板与 sdk-targets 登记。
- 1.11 | 2026-06-26 | 修正离线打包表述、`npm.cmd` 命令口径与目录扫描路径为当前实际工作区状态。

- 1.10 | 2026-06-26 | 文档重命名为 `0002-symmetric-sdk-pack.md`，并同步 feature / scope 引用为新文件路径。
- 1.9 | 2026-06-26 | 文件重定位至 `docs/crypto/plan/` 并同步 front matter 与元信息，保持 versionHistory 时间序一致。
 - 1.8 | 2026-06-25 | Node SDK CMake-only 发布链路：`package.json` 移除 install/build 侧 `node-gyp-build`，SDK 模板改为直接加载 `prebuilds/<platform-arch>/` 或 `build/Release`，`prebuild` 脚本改为 CMake 构建输出 `.node` 到 `prebuilds`，`smoke` 与离线验证链路保持不变。
 - 1.7 | 2026-06-24 | 回收旧外部后端当前态：删除“Windows Native 已接入特定外部库 / 仓内 source-build 待闭合”的活动描述，改记为相关依赖已清理、生产后端待重新选型。
- 1.6 | 2026-06-24 | 同步当前 Windows Native AES 后端切到旧外部后端，并补记相关源码归档迁到 `third_party/`；source-build 前置边界精确收口为“缺 Windows-native Perl，Git for Windows `msys` Perl 被脚本 fail-fast 拒绝”。
- 1.5 | 2026-06-24 | 补充 SDK 交付二进制绝对路径脱敏与扫描验收，覆盖 `.lib` / `.dll` / `.exe` / `.node`。
- 1.4 | 2026-06-24 | 将 SDK native `bin` 从内部测试 exe 收口为可运行 demo：`ofsl_crypto_demo.exe` 双击可观察 PASS/FAIL，`--ci` 用于自动验收；offline smoke acceptance 直接执行交付 bin。
- 1.3 | 2026-06-24 | 收口 Node SDK 离线依赖形态：`node-gyp-build` 固定为 `4.8.4` 并作为 bundled dependency 进入 Node SDK tgz；离线 demo 移除外层 override 后重新验收。
- 1.2 | 2026-06-23 | 新增 `materialize:sdk` 标准 SDK 交付目录与 `export:smoke` 离线 smoke 导出流程；将干净 demo 归口到 `examples/offline-smoke/**`，目标 smoke 项目只消费 OFSL 生成物。
- 1.1 | 2026-06-22 | 闭合 WASM 轨 P5：`ofsn_runtime.cpp` Emscripten 分支接 `getentropy` 修复 GCM/CBC 随机 IV 在 WASM 下 `OFSN_ERR_INTERNAL` 的双轨 CSPRNG 缺口；`check-crypto-wasm.mjs` 新增 GCM/CBC 跨语言向量；同步 scope/实施/验收记录。
- 1.0 | 2026-06-21 | 初版：对称加密 AES-256-GCM/CBC + SDK pack:sdk 跨平台预编译打包执行卡。
