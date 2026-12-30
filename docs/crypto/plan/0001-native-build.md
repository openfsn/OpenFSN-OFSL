---
id: ofsl-development-modules-crypto-native-build
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: crypto
version: "1.16"
datetime: "2026-09-08T04:24:15+08:00"
---

# title [crypto / Native 三路径执行卡]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**地位**：业务功能开发执行卡；不是架构 SSOT，不替代 `docs/architecture/*`。
**适用范围**：`crypto` v1 Native 三路径（C++ SDK / Node N-API / PHP FFI）增量构建、MSVC 编译选项与 P5 本地一致性验收。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级执行卡 |
| `overview` | 目的、背景、目标读者、范围与边界 |
| `scope` | 本卡允许和禁止的改动面 |
| `implementationPlan` | 可验证的 Native 构建、模板与测试步骤 |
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

本卡约束 `crypto` Native 三路径本地 MVP：以根级 `CMakeLists.txt` 作为 Native 主构建真源，增量编译 C++ SDK 测试 exe、可交付 demo exe、PHP FFI DLL 与 Node N-API `.node`，复用同一份 C++ Core，并通过同向量 roundtrip、错误映射测试、demo `--ci` 与二进制绝对路径扫描验证 P5 跨语言一致性和可交付性。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`test:crypto` 已覆盖 Generator 产物静态核对，本轮将 Native 主链切到根级 `CMakeLists.txt`，由 `scripts/native/build-crypto-native.mjs` 仅保留 generate + `cmake -S/-B --build` 薄包装，Node addon 与 C++/demo 一并纳入根级 CMake target graph；此前引入的旧外部后端当前态接线现已回退清理。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

读者是维护 `crypto` Native 构建链、Generator Node 模板与本地门禁的协作者；阅读目标是判断 Native 三路径本地 gate 已证明什么、环境前置依赖是什么，以及 release gate 仍需补哪些证据。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本卡覆盖 Native 增量构建脚本、工具链探测、三路径集成测试与 `ci` 接入，并已把测试夹具跨平台化为 Windows（MSVC / `.exe` / `.dll`）与 POSIX（gcc / 无后缀可执行物 / `libofsl_crypto.so` / `libofsl_crypto_static.a`）双宿主口径，WSL/Linux 三路径已本地实测通过；不覆盖生产级 crypto、macOS Native 矩阵（夹具已预留 `.dylib` 映射但未实测）、coverage、sanitizer、browser、`audit_report`、`artifact_manifest` 与 release report，也不改 DSL / IR / IDL / C API / Core 语义。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 路径 | 动作 | 边界 |
|---|---|---|
| `CMakeLists.txt` | 新增根级统一 Native target graph | `crypto` shared/static lib、C++ test exe、demo exe、Node addon 与 Java JNI `ofsl_crypto_jni` 统一从此处发出 |
| `scripts/native/build-module-native.mjs` | 参数化 Native 薄包装（`--module crypto`） | `modules.json` SSOT；`build-crypto-native.mjs` 保留转发 |
| `cmake/ofsl-module.cmake` | `ofsl_add_module(crypto)` 宏 | CMake target 名参数化 |
| `scripts/cmake/resolve-cmake-tools.mjs` | 统一解析 CMake 工具链 | 供 Native/WASM 包装脚本共享，不再在各脚本内分散探测 |
| `scripts/native/resolve-native-tools.mjs` | 探测 MSVC / Node / PHP | fail-fast，不静默降级 |
| `scripts/native/run-with-vcvars.mjs` | 在 vcvars 环境下执行 cl/link 与 CMake | `shell:false` 固定命令数组 |
| `tests/crypto/check-crypto-native.mjs` | Native 集成测试并跨平台化 | 支持 `--force` / `--run-only`；产物名按 `process.platform` 分叉，vcvars 断言仅 Windows |
| `tests/crypto/native/run.php` | PHP FFI runner 跨平台加载共享库 | 按 `PHP_OS_FAMILY` 选 `ofsl_crypto.dll` / `libofsl_crypto.so` / `libofsl_crypto.dylib` |
| `tests/crypto/native/*` | C++ / Node / PHP 向量 runner | 同 mock roundtrip 向量 |
| `examples/offline-smoke/demo/cpp/cpp_roundtrip.cpp` | 复用为 native demo exe main | 双击可见 PASS/FAIL，`--ci` 非交互 |
| `generator/templates/node_sdk/binding.gyp.ejs` | 补充 `/utf-8` 与 PDB alt path | 受保护目录，仅 MSVC 编译 / 链接选项 |
| `tests/crypto/check-crypto-mvp.mjs` | 断言 binding 含 `/utf-8` 与 PDB alt path | 静态产物核对 |
| `package.json` | 新增 `build:native` / `test:crypto-native` 并纳入 `ci` | 依赖本地 MSVC + Node + PHP |
| `docs/crypto/plan/0001-native-build.md` | 新增本执行卡 | 满足 change-size / protected-changes |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] 环境前置依赖：Windows 须可用 MSVC（`vcvars64.bat`）、Node.js 与 PHP CLI；缺失时 `resolve-native-tools.mjs` fail-fast。
- [x] `build:native` 先生成最新 Generator 产物，再通过根级 `CMakeLists.txt` 增量编译 `ofsl_crypto.dll`、`ofsl_crypto_static.lib`、内部 `crypto_cpp_test.exe`、`ofsl_crypto_demo.exe`、`dist/node/crypto/build/Release/ofsl_crypto.node` 与（JDK 可用时）`ofsl_crypto_jni.dll` / `libofsl_crypto_jni.so`。
- [x] Java JNI：`OFSL_BUILD_JAVA_JNI=ON` 时 CMake 编译 Generator 产出的 `dist/java/crypto/jni.cc` 为 `ofsl_crypto_jni` 共享库；Windows 优先用手动 `JAVA_HOME` include 路径规避 `FindJNI` 空格路径问题；`--skip-java-jni` 可跳过。
- [x] 已移除此前旧外部后端 Native 接线；Node binding / C++ / PHP 三路径继续复用同一份 C++ Core，当前保持无该依赖的本地构建路径。
- [x] Node binding 模板与 Native 编译均启用 `/std:c++20`、`/EHsc`、`/utf-8`。
- [x] Native / Node 交付二进制构建后脱敏本仓绝对路径文本，避免 `.lib` / `.node` 泄漏构建机路径。
- [x] `test:crypto-native` 跑 C++ exe、Node addon、PHP FFI 三路径同向量 roundtrip 与 `-1001` 错误映射。
- [x] `npm run ci` 纳入 `test:crypto-native`。
- [x] 测试夹具跨平台化：`check-crypto-native.mjs` 按 `process.platform` 选产物名（Windows `.exe`/`.dll`，POSIX 无后缀可执行物 + `libofsl_crypto.so` + `libofsl_crypto_static.a`），`run.php` 按 `PHP_OS_FAMILY` 加载对应共享库；Native CMake 工作目录按平台分隔（`build/cmake/native` vs `native-${platform}`）以保证确定性（P12）。同一份 C++ Core 编译双轨，未引入各端实现（H5/P4）。
- [x] C++ SDK 模板改为消费 Generator adapter model；`test:crypto` 静态锚点从旧固定 `input_buf` 收敛为参数化 `_buf` / `_len` 断言，覆盖多参数 bytes glue 的生成形态。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| 执行卡 | Native 三路径范围与禁宣称边界 | 已完成 | `native-build.md` |
| 构建链 | MSVC 增量编译 DLL / test exe / demo exe / .node | 已完成 | `scripts/native/*` |
| 集成测试 | 三路径同向量 roundtrip | 已完成 | `tests/crypto/check-crypto-native.mjs` |
| 交付脱敏 | 二进制不携带本仓绝对路径 | 已完成 | `build/native/crypto/*.lib`、Node prebuild `.node` |
| 发布验收 | 跨平台 Native 矩阵与 release report | 未排期 | 后续 release 证据 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解 |
|---|---|
| `ci` 现在要求本地可用 MSVC + Node + PHP | 脚本显式探测工具链；缺失时 fail-fast 并提示安装 |
| 已验证 Windows MSVC 与 WSL/Linux gcc 双宿主，macOS 未实测 | 验收记录声明 Windows + WSL/Linux 本地 gate；`.dylib` 映射已预留但不宣称 macOS 通过 |
| Node `.node` 由 CMake 根目标 `ofsl_crypto_node` 产出 | 构建前调用 `generate-from-idl.mjs` 保证产物新鲜；`--skip-node-addon` 可跳过该子目标构建 |
| release gate 未闭环 | 禁止宣称 `crypto` v1 发布级 Native 交付 |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/crypto-native-build-card: done: Native 三路径执行卡与 release 边界; type=doc; files=docs/crypto/plan/0001-native-build.md; tests=package.json
- feature/crypto-native-build-chain: done: 根级 CMake + build-module-native 参数化; type=code; files=CMakeLists.txt,cmake/ofsl-module.cmake,scripts/native/build-module-native.mjs; tests=tests/crypto/check-crypto-native.mjs
- feature/crypto-native-build-param: done: T5 ofsl_add_module 与 modules.json native 脚本路径; type=code; files=cmake/ofsl-module.cmake,ofsl/registry/modules.json; tests=tests/crypto/check-crypto-native.mjs
- feature/crypto-node-binding-utf8: done: Node binding `/utf-8` 与 PDB alt path; type=code; files=generator/templates/node_sdk/binding.gyp.ejs; tests=tests/crypto/check-crypto-mvp.mjs
- feature/crypto-native-crossplatform-fixtures: done: 夹具跨平台化，Windows/WSL/Linux `test:crypto-native` 通过; type=code; files=tests/crypto/check-crypto-native.mjs,CMakeLists.txt; tests=tests/crypto/check-crypto-native.mjs
- feature/crypto-native-java-jni: done: Java JNI target + tier-2 java adapter smoke 15/15; type=code; files=CMakeLists.txt,generator/templates/java_sdk/,tests/framework/adapters/java.mjs; tests=tests/framework/adapters/java.mjs
- feature/crypto-cpp-sdk-adapter-model: done: C++ SDK 模板消费 Generator adapter model 并对多参数 bytes 形态保持可测试锚点; type=code; files=scripts/generator/lib/emit-context.mjs,generator/templates/cpp_sdk/sdk.hpp.ejs,generator/templates/cpp_sdk/sdk.cpp.ejs,tests/crypto/check-crypto-mvp.mjs; tests=tests/crypto/check-crypto-mvp.mjs,tests/executable-contracts/checkGeneratorArtifacts.mjs
- feature/crypto-native-permission-boundary: partial: crypto native smoke 已接入通用 `ofsn_context_t` 权限边界；C++ SDK 用 allowed context 跑通，Node/PHP 在缺少 generated context wrapper 前只证明 default deny; type=code; files=tests/crypto/check-crypto-native.mjs,tests/crypto/native/cpp_main.cpp,tests/crypto/native/run-node.mjs,tests/crypto/native/run.php; tests=tests/crypto/check-crypto-native.mjs

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/native-core-single-source: Native 构建必须复用 C API glue、C++ Core 与 runtime 同源文件，不得另写 Native 实现; bind=feature/crypto-native-build-chain,feature/crypto-native-crossplatform-fixtures
- policy/native-crossplatform-host-split: 跨平台仅可在测试夹具产物命名、共享库加载与 CMake 工作目录层按宿主分叉，禁止按平台分写 C++ Core / 密码学后端实现（H5/P4）; bind=feature/crypto-native-crossplatform-fixtures
- policy/native-msvc-flags: MSVC 编译须含 `/std:c++20`、`/EHsc`、`/utf-8`; bind=feature/crypto-native-build-chain,feature/crypto-node-binding-utf8
- policy/native-incremental-build: 构建脚本以 CMake 统一 target graph 为增量边界，支持 `--force` 触发全量重编; bind=feature/crypto-native-build-chain
- policy/native-binaries-no-build-path: 可交付 Native / Node 二进制 MUST 不包含本仓绝对路径文本; bind=feature/crypto-native-build-chain,feature/crypto-node-binding-utf8
- policy/no-release-overclaim: 当前证据只证明 Windows dev 机与 WSL/Linux 本地 gate 已落地，不证明生产级后端选型、macOS 矩阵、coverage、sanitizer、browser、`audit_report`、`artifact_manifest` 或 release report; bind=feature/crypto-native-build-card,feature/crypto-native-crossplatform-fixtures,feature/crypto-native-java-jni
- policy/cpp-sdk-adapter-model: C++ SDK 公开方法声明与实现 MUST 来自 Generator adapter model，不得在模板内重新推断 ABI 参数名、缓冲区长度或返回类型; bind=feature/crypto-cpp-sdk-adapter-model
- policy/native-permission-runtime-boundary: crypto native 权限 smoke MUST 复用通用 `ofsn_context_t` 与 generated C API glue；未实现 allowed context wrapper 的 SDK target MUST 以 default deny 记录，不得继续宣称旧三路径 roundtrip; bind=feature/crypto-native-permission-boundary

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### currentRecords [当前验收记录]

- test/crypto-native-common-cmake-readback: pass: 本轮仅将 `tests/crypto/check-crypto-native.mjs` 的静态读回更新为当前公共 `ofsl_add_module` → `ofsl_add_native_module` 调度链，并核对 C ABI、Core、PAL/模块族 source、平台链接库与 SDK/harness target 的所有权；focused 3/3 与后继 `npm run ci` 27/27 通过，未改变 crypto API、算法或运行时行为; covers=policy/native-core-single-source,policy/native-incremental-build,policy/no-release-overclaim; tests=tests/crypto/check-crypto-native.mjs; reviewed=Codex; datetime=2026-09-08T04:24:15+08:00
- test/crypto-native-permission-boundary: pass: `npm run build:native` 与 `node tests/crypto/check-crypto-native.mjs --run-only` 通过；C++ SDK 用 allowed `ofsn_context_t*` 跑通，Node/PHP 在无 context wrapper 时验证默认 `OFSN_ERR_PERMISSION_DENIED`; covers=policy/native-core-single-source,policy/native-permission-runtime-boundary,policy/no-release-overclaim; tests=tests/crypto/check-crypto-native.mjs; reviewed=Codex; datetime=2026-07-28T13:45:00+08:00

### recentSdkRecords [近期 SDK 验收记录]

- test/crypto-cpp-sdk-adapter-model: pass: C++ SDK 模板消费 `fn.cAbi.sdk`，`checkGeneratorArtifacts` 18/18、`test:crypto` 5/5、`ci` full profile 与 matrix 408/408 通过；仍不宣称 release gate 完成; covers=policy/cpp-sdk-adapter-model,policy/native-core-single-source,policy/no-release-overclaim; tests=tests/crypto/check-crypto-mvp.mjs,tests/executable-contracts/checkGeneratorArtifacts.mjs; reviewed=Codex; datetime=2026-06-30T10:20:00+08:00
- test/crypto-native-build-param: pass: `build-module-native.mjs --module crypto --force` + `tests/crypto/check-crypto-native.mjs --run-only` 2/2; covers=policy/native-incremental-build,policy/no-release-overclaim; tests=tests/crypto/check-crypto-native.mjs; reviewed=Cursor; datetime=2026-06-27T22:00:00+08:00

### recentNativeRecords [近期 Native 验收记录]

- test/crypto-native-java-jni-matrix: pass: Windows 本机 `build:native --force` 产出 `ofsl_crypto_jni.dll`，`test:matrix -- crypto --adapter=java --suite=smoke --build` 15/15; covers=policy/native-core-single-source,policy/no-release-overclaim; tests=tests/framework/adapters/java.mjs; reviewed=Cursor; datetime=2026-06-27T16:00:00+08:00
- test/crypto-native-crossplatform-dualhost: pass: 跨平台化后 Windows 与 WSL/Linux 双宿主 `test:crypto-native` 各 2/2（三路径同向量 roundtrip + `-1001`），WSL/Linux 加载 `libofsl_crypto.so` 与 ELF `.node`，anchor `4f46534c4d4f434b31a5a4a7`，同一份 C++ Core 编译双轨; covers=policy/native-core-single-source,policy/native-crossplatform-host-split,policy/no-release-overclaim; tests=tests/crypto/check-crypto-native.mjs; reviewed=Cursor; datetime=2026-06-26T13:30:00+08:00
- test/crypto-native-cmake-first-revalidated: pass: 本机非沙箱 `build-crypto-native.mjs` 完成根级 CMake configure/build，`check-crypto-native.mjs --run-only` 通过三路径验收; covers=policy/native-core-single-source,policy/native-msvc-flags,policy/native-incremental-build,policy/native-binaries-no-build-path,policy/no-release-overclaim; tests=tests/crypto/check-crypto-native.mjs; reviewed=Codex; datetime=2026-06-25T10:40:00+08:00
### records-history [历史验收记录]

- test/crypto-native-backend-reset: pending: 已移除旧外部后端接线；保留当时“待复核”历史状态，替代后端方案另议; covers=policy/native-core-single-source,policy/native-msvc-flags,policy/native-incremental-build,policy/native-binaries-no-build-path,policy/no-release-overclaim; reviewed=Codex; datetime=2026-06-24T21:20:00+08:00
- test/crypto-native-binary-scrub: pass: `test:crypto-native` 后 `ofsl_crypto_static.lib`、`ofsl_crypto.dll`、`ofsl_crypto_demo.exe` 与 Node `.node` 均未检出本仓绝对路径文本; covers=policy/native-core-single-source,policy/native-msvc-flags,policy/native-incremental-build,policy/native-binaries-no-build-path,policy/no-release-overclaim; reviewed=Codex; datetime=2026-06-24T09:00:00+08:00
- test/crypto-native-demo-bin: pass: `test:crypto-native` 增量构建 `ofsl_crypto_demo.exe` 并以 `--ci` 运行通过; covers=policy/native-core-single-source,policy/native-msvc-flags,policy/native-incremental-build,policy/no-release-overclaim; reviewed=Codex; datetime=2026-06-24T02:40:00+08:00
- test/crypto-native-implemented: pass: `test:crypto-native` 增量构建并通过三路径 roundtrip 与 `-1001` 错误映射; covers=policy/native-core-single-source,policy/native-msvc-flags,policy/native-incremental-build,policy/no-release-overclaim; reviewed=Cursor; datetime=2026-06-21T18:00:00+08:00
- test/crypto-native-card-established: pass: 本卡建立并登记到总览卡；未改 DSL/IR/IDL/C API/Core 语义; covers=policy/no-release-overclaim; reviewed=Cursor; datetime=2026-06-21T17:30:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本卡记录的历史三路径实现仍保留；RFC-0019 生效后，默认 Native 门禁只构建 C API/C++ SDK，Node N-API、PHP FFI 与 Java JNI 转为显式 `--include-frozen` 兼容路径，release gate 仍未完成。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

目标是保持单一 C++ Core 与 CMake 主链不变，让默认 active Native 只执行 C API/C++ SDK，并保留冻结语言源码与显式兼容入口。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

历史三路径实现与证据保持不变。2026-08-16 按 RFC-0019 将 CMake 的 Node addon/JNI 默认值改为关闭，Native 工具探测默认不再要求 PHP/Java/Python，`test:crypto-native` 只构建并执行 C++ SDK 与 demo；真实 active Native 2/2、TS/WASM 1/1、crypto 双端 matrix 150/150 通过。冻结语言模板、adapter、脚本和历史测试仍保留，但不再构成默认 CI 或 release 声明。仍待新的生产级后端选型、macOS Native 矩阵实测、coverage、sanitizer、baseline diff、browser、`audit_report`、`artifact_manifest` 与 release report。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.16 | 2026-09-08 | 将 crypto Native 静态读回对齐公共 CMake 模块链，并记录 focused 3/3 与后继 full CI 27/27；不涉及 crypto API 或行为变化。
- 1.15 | 2026-08-16 | 按 RFC-0019 将默认 Native 门禁收敛为 C API/C++ SDK，保留 Node/PHP/Java 冻结兼容路径与历史证据。
- 1.14 | 2026-07-28 | 记录 native 权限边界 smoke 变更：C++ allowed context 与 Node/PHP default deny。
- 1.13 | 2026-06-30 | 记录 C++ SDK Generator adapter model 与本轮 `test:crypto` / `ci` 验收。
- 1.12 | 2026-06-27 | T5：`cmake/ofsl-module.cmake`、`build-module-native.mjs` 参数化；`modules.json` native 脚本路径更新。
- 1.11 | 2026-06-27 | 增补 Java JNI `ofsl_crypto_jni` 与 tier-2 java adapter 验收。
- 1.10 | 2026-06-26 | WASM 工具链状态转记 `0004`；Native 仍只声明 Windows + WSL/Linux 三路径。
- 1.9 | 2026-06-26 | 测试夹具跨平台化；双宿主 `test:crypto-native` 2/2。
- 1.8 | 2026-06-26 | 重命名为 `0001-native-build.md`。
- 1.7 | 2026-06-26 | 迁移至 `docs/crypto/plan/`。
- 1.6 | 2026-06-25 | Node addon 切 CMake target `ofsl_crypto_node`。

### versionHistoryArchive [历史版本（归档）]

- 1.5–1.0 | 2026-06-21–25 | CMake-first 主链、demo exe、二进制脱敏、旧后端回退；详见 Git 历史。

