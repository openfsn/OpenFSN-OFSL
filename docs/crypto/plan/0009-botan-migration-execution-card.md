---
id: ofsl-development-crypto-botan-migration-execution
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: crypto
version: "1.11"
datetime: "2026-12-02T18:36:25+08:00"
---

# title [Botan 单一密码后端迁移、Native/WASM 双轨构建与验收执行计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**地位**：RFC-0006 已 **accepted** 后的可勾选执行卡；不是架构 SSOT。Companion：[RFC-0006-botan-unified-backend.md](../../rfc/RFC-0006-botan-unified-backend.md)、[0008-botan-unified-backend-replacement.md](0008-botan-unified-backend-replacement.md)。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级计划与 RFC 入口 |
| `overview` | 目的、背景、读者与边界 |
| `scope` | 改动面与 Commons follow-up 边界 |
| `implementationPlan` | phase 0–7 可勾选步骤 |
| `engineeringSelfCheck` | E1–E8 工程自检 |
| `testStrategy` | baseline lock 与红绿 / noble-gap 增量 |
| `timeline` | 里程碑与门禁 |
| `risks` | 风险与缓解 |
| `structuredRules` | 可审计硬约束 |
| `featureList` | 可追踪交付项 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[RFC-0006-botan-unified-backend.md](../../rfc/RFC-0006-botan-unified-backend.md)；实施方案 [0008-botan-unified-backend-replacement.md](0008-botan-unified-backend-replacement.md)。

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

将 [0008](0008-botan-unified-backend-replacement.md) 方案分解为 **phase 0–7 可勾选步骤**、**E1–E8 工程自检** 与 **红绿测试策略**，供实现代理在 RFC-0006 accepted 后按序执行并登记验收。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

matrix 历史基线为 **408/408**（`smoke.json` + `attack.json`）；Botan 迁移 MUST 先 **baseline lock** 既有向量，Core 重写后恢复全绿，再 **增量** 补齐 Noble 缺口向量。**公开 SDK 经单一 IDL**：在 `crypto.ofsl.ts` 设计 **Botan 语义 + OpenFSN 命名** API，Generator 仅同步 active targets `ts` / `cpp_sdk`；Node/Java/PHP/Python frozen target 已依 RFC-0029 / Plan0041 退役，不得恢复；**禁止** `CryptoBotan.hpp` / `cpp_sdk_botan`（RFC-0006 方案 A）。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 实现子代理（ofsl-coding / ofsl-testing）、核心维护者、审计者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

**在范围内**：OFSL 仓内 third_party、Core、Generator 模板组、matrix、C API。**不在范围内**：OpenFSN-Commons 桥接实现（**follow-up**，见 §commonsFollowUp）；本卡只登记窗口与验收边界。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### allowedScopes [允许改动面]

| 路径 | 允许动作 |
|---|---|
| `third_party/botan/`、`zlib/`、`bzip2/`、`xz/`、`sqlite3/` | vendored 新增 |
| `third_party/CMakeLists.txt`、`third_party/botan/CMakeLists.txt`、`CMakeLists.txt` | Botan 子目录调度与构建链 |
| `cpp/core/crypto/**` | Botan 重写 |
| `ofsl/dsl/modules/crypto/crypto.ofsl.ts` | major 升级：Botan 语义 + OpenFSN 命名（accepted 后） |
| `generator/templates/{ts,cpp_sdk}/**` | active target 新方法模板同步（**禁止** `cpp_sdk_botan`；frozen targets 已退役） |
| `tests/modules/crypto/vectors/**` | baseline lock + 增量向量 |
| `tests/crypto/**`、`tests/build/nativeLibraryGroups.test.mjs`、`tests/filesystem/native/syncFilesystemRunner.mjs`、`tests/filesystem/syncFilesystem.test.mjs`、`tests/release/nativeCryptoBackendBinding.test.mjs`、`tests/release/outputLayoutReadback.test.mjs`、`tests/sdk/nativeStaticDependencies.test.mjs`、`tests/wasm/wasmPathPrefixMap.test.mjs` | Botan 构建、路径绑定和实际消费者回归 |

### commonsFollowUp [Commons 迁移窗口（follow-up 边界）]

| 项 | 边界 |
|---|---|
| 窗口 | RFC-0006 accepted 后 **90 日** |
| 范围 | `@openfsn/security`、`@openfsn/crypto-adapters` 桥接切 Botan 后端 C API |
| 本仓 | **不**在本执行卡 phase 内改 Commons 源码 |
| 验收 | Commons follow-up 独立 commit；须保留 Noble/OFSL 对拍直至 Phase5（RFC-0005） |
| 声明 | Commons 未完成 **不得** 宣称 RFC-0005 Phase5 完成 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### phase0-governance [阶段 0：治理]

- [x] RFC-0006 状态 **accepted**（本卡其余步骤 gated）。
- [ ] 登记 ABI / IDL baseline diff（`baseline/abi/`、`baseline/idl/crypto/`）。
- [ ] 更新 `crypto-algorithm-gap-closure.md`：Argon2/PQC/25519/Keccak → **pending**。
- [x] **baseline lock**：记录 `smoke.json` / `attack.json` SHA-256（见 §testStrategy）。

### phase1-vendoring [阶段 1：third_party]

- [x] vendored Botan **3.7.1-RSCS1+** 可编译源码子集至 `third_party/botan/`。
- [ ] vendored zlib / bzip2 / xz / sqlite3；CMake 静态库先行。
- [x] 根 `OFSL_ENABLE_BOTAN` 调度 `third_party/botan/CMakeLists.txt`；保留 Botan 上游 `configure.py`，Runtime SHA-256 闭包依赖 Botan，故 `OFF` 明确拒绝。
- [x] Native 与 WASM Botan 静态库统一命名为 `botan.lib`，生成于当前版本化 `dist` 槽的 `build/<配置身份>/third_party/botan`；Botan 版本保持 3.7.1。
- [x] 确认 `third_party/mbedtls/` 仅作为 `network` Native Provider 私有 TLS 依赖保留。

### phase2-botan-wrapper [阶段 2：L1 封装]

- [ ] 建立 `cpp/core/crypto/botan/` 薄封装（Botan 算法语义；**不**对 SDK 暴露 Botan 原名）。
- [ ] E1–E8 自检：新代码不修改 emit 核心循环。

### phase3-core-rewrite [阶段 3：Core 重写]

- [x] 移除 `crypto` Core 内 mbedTLS `#include` / link / call；既有公开算法直接切换 Botan。
- [x] **wire byte-exact**：`npm run test:matrix:crypto` smoke+attack 全绿。
- [x] Botan 异常 → OFSL 领域异常 / `OFSN_ERR_*`。

### phase4-dsl-idl-major [阶段 4：契约 major + Generator 同步]

- [ ] `crypto.ofsl.ts` major：Noble 缺口 + Botan 语义 wire + **OpenFSN 命名** + P14 `attributes.requires`。
- [ ] Compiler → IR/IDL；`npm run check:compiler` 绿。
- [ ] **Generator active target 同步**：仅 `ts` / `cpp_sdk` 模板与产物 regenerate；Node/Java/PHP/Python frozen targets 不参与且不得恢复。
- [ ] `npm run check:sdk-target-registry` 绿；E1–E8 自检记录。

### phase5-c-api-shim [阶段 5：C API 与 matrix]

- [ ] C API only-add；glue 层组装 bytes。
- [ ] Active TypeScript SDK 经 WASM 与 C++ SDK 经 Native/C API；P5 matrix tier-1 绿。

### phase6-noble-gap [阶段 6：Noble 缺口增量]

- [ ] 增量向量：Keccak / Argon2id / Ed25519 / X25519 / ML-KEM-768。
- [ ] **noble-gap** suite 注册 matrix；不与 smoke/attack baseline 混改。

### phase7-cleanup [阶段 7：清理]

- [ ] `crypto` Core 不再 include/link/call mbedTLS；`.ofsl.ts` / IDL / SDK 公共类型无 Mbed TLS 类型泄漏；文档 supersede 0007 mbedTLS 口径。
- [ ] `npm run ci` + `npm run audit` 绿。
- [ ] RFC-0005 Phase 2b–4 标记 backend-ready（非 Phase5）。

## engineeringSelfCheck [工程自检 E1–E8]
> 要求：列出 Generator / SDK / matrix 改动时必须逐条判定的工程自检项（与 `AGENTS.md` collaborationProtocol 同源）。

| # | 维度 | 自检问句 | 本迁移常见违规 |
|---|---|---|---|
| E1 | 增量注册 | 新方法是否仅增量改 DSL + 各 active target 模板，未改 emit/runner 核心循环？ | 在 `generate-from-idl.mjs` 硬编码单语言特例 |
| E2 | 模块化 | 注册表 / 加载 / 渲染 / 门禁 / adapter 是否分层？ | 仅改 cpp_sdk 漏改另一 active target |
| E3 | 单一职责 | 每个新增 `.mjs` 是否只做一件事？ | baseline 脚本混入 Core 逻辑 |
| E4 | 可扩展 | 下一算法是否复用同一 IDL + templateGroup 模式？ | 复制整份模板组 |
| E5 | 可维护 | map ↔ targets ↔ adapters 是否闭合？ | IDL 新方法未注册某 target |
| E6 | 安全 | 子进程 `shell: false`；FFI allowlist？ | `shell: true` 跑 matrix |
| E7 | 健壮 | tier-2 可 skip；驱动 JSON 校验？ | 忽略 adapter stderr |
| E8 | 可测试 | 新 IDL 方法是否接入 `check:sdk-target-registry` 与 matrix？ | 某 active target 未 regenerate |

**完成 phase 4–5 前 MUST 逐条勾选 E1–E8。**

## testStrategy [红绿测试策略]
> 要求：说明 baseline lock、smoke/attack 全绿与 noble-gap 增量的验收顺序。

### baselineLock [baseline lock]

| 步骤 | 动作 |
|---|---|
| 1 | RFC accepted 后锁定 `tests/modules/crypto/vectors/smoke.json`、`attack.json` SHA-256 |
| 2 | phase 3 Core 重写后 **MUST** 恢复 matrix 408/408 绿（wire byte-exact） |
| 3 | 未全绿 **禁止** 进入 phase 6 noble-gap |

### smokeAttackGreen [smoke / attack 全绿]

- tier-1 adapters（WASM / C++ Native）**MUST** 跑 `npm run test:matrix:crypto`；其他历史 SDK lanes 已退役。
- 失败须区分：wire 漂移（回滚 Core）vs 向量错误（修向量须 RFC 明示）。

### nobleGapIncremental [noble-gap 增量]

| 算法 | 向量来源 | matrix suite |
|---|---|---|
| Keccak-256 | Ethereum / Noble | 新 suite `noble-gap` |
| Argon2id | RFC 9106 | 同上 |
| Ed25519 / X25519 | RFC 8032 / 7748 | 同上 |
| ML-KEM-768 | FIPS 203 KAT | 同上 |

**论证**：baseline 与增量 suite 分离，避免 Noble 缺口开发破坏已发布 wire 契约。

### cryptoWasmRuntimeMethods [Crypto WASM runtime methods]

`tests/crypto/check-crypto-wasm.mjs` 保留 Crypto WASM 链接合同：目标将 `HEAPU8,addFunction,removeFunction` 作为第三实参传给 `ofsl_configure_wasm_target`，共享 `cmake/wasm.cmake` 按该值生成 `-sEXPORTED_RUNTIME_METHODS`；`-fexceptions`、`-sDISABLE_EXCEPTION_CATCHING=0`、`-sWASM_BIGINT`、`-sMODULARIZE=1`、`-sEXPORT_ES6=1` 和该导出参数的 CMake 检查继续保留。

builder helper 抽取后，原按源码字符串查找 `--build` 的断言会因构建调用已移入 `buildWasm` 而误报合同缺失；现测试直接调用 `buildWasm()` 并注入 `runStep`，精确检查完整 CMake argv、`emsdk.env` 原对象和 `nativeTools` 原对象引用。现有检查继续覆盖当前 C API projection（header/WASM exports/glue 的 canonical `ofsn_sha256`、旧符号排除）、fresh materialize package 的真实 SHA-256 与增量资源（64 配额、teardown/reopen）行为。候选 full retry2 共执行 34/34 stages：31 passed、3 optional skipped、`notExecuted=0`，full 命令 exit 0；`executionMetadataComplete=false`、`reuseMetadataComplete=false`、`formalReuseEnabled=false`，该回执非官方。其 `test:crypto-wasm` 3/3 通过，默认真实 WASM 构建 exit 0（183.9s）；真实 Chromium browser 1/1，`npm run test:matrix:crypto` 166/166。证据：`temp/g0t-ci/source/temp/g0t-ci-language-final-20261202/evidence/ci-full-retry2/ci-execution-LM6mpI/execution.json`、`temp/g0t-ci/source/temp/g0t-ci-language-final-20261202/evidence/ci-full-retry2/ci-execution-LM6mpI/027-test_crypto-wasm.stdout.raw`、`temp/g0t-ci/source/temp/g0t-ci-language-final-20261202/evidence/ci-full-retry2/ci-execution-LM6mpI/029-test_crypto-wasm-browser.stdout.raw`、`temp/g0t-ci/source/temp/g0t-ci-language-final-20261202/evidence/ci-full-retry2/ci-execution-LM6mpI/030-test_matrix_crypto.stdout.raw`。这些局部结果不等于 release gate 或 Botan 迁移整体完成。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 交付物 | 门禁 |
|---|---|---|---|
| 0 | RFC accepted + baseline lock | RFC-0006 accepted | 维护者批准 |
| 1 | Botan 可编 | Native/WASM `botan.lib` | CMake green |
| 2–3 | Core 全替 | `crypto` Core 不再依赖 mbedTLS；matrix 408/408 | smoke+attack 绿 |
| 4–5 | 契约 + SDK | IDL major + 全部 active target Generator 同步 + C API | E1–E8 绿 |
| 6 | Noble 缺口 | noble-gap suite | 增量向量绿 |
| 7 | 清理 | `crypto` Core 不再依赖 mbedTLS；公共类型无 Mbed TLS 泄漏 | `npm run ci` |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| wire 漂移 | P5 回归 | baseline lock；breaking 须 RFC 明示 |
| Generator 漏同步 | P5 漂移 | E5/E8；check:sdk-target-registry |
| Commons 滞后 | Noble 双轨 | 90 日窗口；独立 follow-up |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/exec-rfc-gated: phase 1–7 MUST NOT 启动直至 RFC-0006 accepted; bind=feature/botan-migration-phases
- policy/exec-baseline-before-core: phase 3 前 MUST 完成 smoke/attack baseline lock; bind=feature/matrix-baseline-lock
- policy/exec-wire-green-before-gap: phase 6 MUST NOT 启动直至 matrix smoke+attack 408/408 绿; bind=feature/matrix-baseline-lock,feature/noble-gap-suite
- policy/exec-no-cryptobotan: MUST NOT 新增 CryptoBotan.hpp、cpp_sdk_botan 或 C++ 独享 SDK 面; bind=feature/generator-all-targets-sync
- policy/exec-generator-all-targets: phase 4 MUST 同步所有已注册 active target Generator 产出，不得恢复 RFC-0029 / Plan0041 退役的 SDK targets; bind=feature/generator-all-targets-sync
- policy/exec-commons-followup-boundary: Commons 桥接 MUST 在 follow-up 窗口单独提交，不得混入 OFSL Core commit; bind=feature/commons-migration-window
- policy/exec-e1-e8-before-generator: phase 4 Generator 变更前 MUST 完成 E1–E8 自检记录; bind=feature/generator-all-targets-sync
- policy/exec-network-mbedtls-private-tls: third_party/mbedtls MUST 保留为 network Native Provider 私有 TLS 依赖；Mbed TLS 类型 MUST NOT 进入 .ofsl.ts/IDL/SDK 公共类型; bind=feature/botan-vendoring-exec,feature/core-rewrite-exec

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

<!-- @aiep ofsl-rfc-rfc-0006-botan-unified-backend -->

### trackedFeatures [追踪条目]

- feature/botan-migration-phases: partial: phase 0/1/3 与生成打包/离线 smoke 已闭合；phase 4/6/7 仍 pending; type=doc; files=docs/crypto/plan/0009-botan-migration-execution-card.md; tests=docs/crypto/plan/0009-botan-migration-execution-card.md
- feature/matrix-baseline-lock: done: smoke/attack 历史锚点在 Botan 迁移后保持，add-only 能力扩展后的当前 matrix 450/450，checksum 已按 canonical LF 锁定; type=config; files=tests/modules/crypto/vectors/smoke.json,tests/modules/crypto/vectors/attack.json,tests/modules/crypto/botan-migration-baseline-checksums.json; tests=tests/framework/matrix-runner.mjs,tests/modules/crypto/vectors/smoke.json,tests/modules/crypto/vectors/attack.json,tests/crypto/checkBotanBaselineLock.mjs; commands=npm run test:matrix:crypto
- feature/botan-vendoring-exec: partial: Botan 3.7.1 可编译源码子集已 vendored；cmake/botan.cmake 与 Native/WASM 构建开关已接入，Native `botan-3.lib` 与 WASM `libbotan-3.a` 可生成；Network family full CI 已验证 crypto Native/WASM 脚本按当前 CMake 入口读回；可选依赖仍 pending; type=config; files=third_party/botan,cmake/botan.cmake,CMakeLists.txt,scripts/native/build-module-native.mjs,scripts/wasm/build-module-wasm.mjs; tests=npm run check:botan-baseline-lock,npm run build:native,npm run build:wasm,tests/crypto/check-crypto-native.mjs,tests/crypto/check-crypto-wasm.mjs; owner=OFSL-maintainer
- feature/core-rewrite-exec: partial: phase 3 Core 既有公开算法已切换 Botan 并移除 `crypto` Core mbedTLS 依赖，历史矩阵通过，当前候选待复验; type=code; files=cpp/core/crypto,cmake/ofsl-module.cmake; tests=tests/framework/matrix-runner.mjs,tests/modules/crypto/vectors/smoke.json,tests/modules/crypto/vectors/attack.json; commands=npm run test:matrix:crypto
- feature/generator-all-targets-sync: partial: 历史验收时既有 IDL 的注册 targets 曾重新生成、物化、打包并通过离线消费者 smoke；当前 active targets 仅 `ts` / `cpp_sdk`，phase 4 IDL major 后仍需按此 active set 同步新方法模板; type=code; files=scripts/generator/lib/emit-context.mjs,dist/ts/crypto,dist/cpp_sdk/crypto；完整 SDK 生成和 pack 仍须按实施计划执行; tests=tests/build/nativeGeneratorPlan.test.mjs,tests/build/wasmGeneratorPlan.test.mjs,tests/generator/v2PublicOwnerSdkSignature.test.mjs; owner=OFSL-maintainer
- feature/noble-gap-suite: pending: phase 6 缺口算法与 matrix suite; type=code; files=ofsl/dsl/modules/crypto/crypto.ofsl.ts,tests/modules/crypto/vectors; tests=npm run test:matrix:crypto
- feature/commons-migration-window: pending: Commons 90 日 follow-up 边界; type=doc; files=docs/crypto/plan/0009-botan-migration-execution-card.md; tests=docs/rfc/RFC-0006-botan-unified-backend.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/plan-0009-botan-cmake-name: fail: 50/52; covers=policy/exec-rfc-gated; reviewed=Codex; datetime=2026-11-17T10:19:38+08:00
- test/plan-0009-network-family-cmake-readback: pass: Network V2.7 full CI 27/27通过，crypto Native/WASM检查对齐当前CMake入口; tests=tests/crypto/check-crypto-native.mjs,tests/crypto/check-crypto-wasm.mjs; covers=policy/exec-network-mbedtls-private-tls,policy/exec-baseline-before-core; reviewed=Codex; datetime=2026-09-03T18:45:00+08:00
- test/plan-0009-pack-offline-smoke: pass: SDK build/materialize/pack/export与独立目录离线npm消费通过；Composer/Maven按tier-2 skip; covers=policy/exec-generator-all-targets,policy/exec-wire-green-before-gap; reviewed=Codex; datetime=2026-07-17T16:20:00+08:00
- test/plan-0009-core-rewrite-exec: pass: phase 3 Core matrix证据闭合; tests=tests/framework/matrix-runner.mjs,tests/modules/crypto/vectors/smoke.json,tests/modules/crypto/vectors/attack.json; covers=policy/exec-baseline-before-core,policy/exec-wire-green-before-gap; reviewed=Codex; datetime=2026-07-17T16:20:00+08:00
- test/plan-0009-core-botan-matrix: pass: `npm run build:wasm`、`node scripts/native/build-module-native.mjs --module crypto` 与 `npm run test:matrix:crypto` 通过；matrix 408/408，`crypto` Core 已无 mbedTLS include/link/call; covers=policy/exec-baseline-before-core,policy/exec-wire-green-before-gap,policy/exec-no-cryptobotan; reviewed=Codex; datetime=2026-07-17T15:10:00+08:00
- test/plan-0009-botan-source-vendored: pass: `third_party/botan/` 已替换为 Botan 3.7.1 可编译源码子集，SHA-256 已按官方 sums 校验；未删 mbedTLS; covers=policy/exec-rfc-gated,policy/exec-baseline-before-core; reviewed=Codex; datetime=2026-07-15T09:50:00+08:00
- test/plan-0009-v1-1-docs: pass: v1.1 方案 A：取消 CryptoBotan；phase 4 全 target Generator 同步; covers=policy/exec-no-cryptobotan,policy/exec-generator-all-targets; reviewed=owner; datetime=2026-07-07T01:00:00+08:00
- test/plan-0009-draft: pass: 执行卡落盘并在 RFC-0006 accepted 后转入 active; covers=policy/exec-rfc-gated; reviewed=owner; datetime=2026-07-07T00:15:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

**active**；RFC-0006 已 accepted。phase 0/1/3 与 Botan 既有算法构建 / matrix / SDK 离线 smoke 保留为历史验收。当前 active Generator targets 仅为 `ts` / `cpp_sdk`；Node/Java/PHP/Python targets 及模板、adapter、matrix lanes 已依 RFC-0029 / Plan0041 退役，旧验收记载不构成现行支持承诺。可选依赖、phase 4/6/7 仍 pending；`third_party/mbedtls` 保留为 `network` Native Provider 私有 TLS 依赖。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

完成剩余门禁：zlib/bzip2/xz/sqlite3 vendoring、IDL major 后新增方法 Generator 对所有 active target 同步、Noble 缺口算法与最终 release 证据包。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

当前 Botan CMake 接入已在默认版本化 dist 槽生成 Native/WASM botan.lib；历史记录中的 OFSL 2.8.3 仅指既有产物，当前产品版本以 `openfsn.package.json` 的 2.10.0 为准；Botan 3.7.1 未变。2026-12-02 candidate full retry2 共执行 34/34 stages：31 passed、3 optional skipped、`notExecuted=0`，full 命令 exit 0；`executionMetadataComplete=false`、`reuseMetadataComplete=false`、`formalReuseEnabled=false`，该回执非官方。`test:crypto-wasm` 3/3、默认真实 WASM 构建 exit 0（183.9s）；真实 Chromium browser 1/1，crypto matrix 166/166 通过。这些结果不等于 release gate 或 Botan 迁移整体完成。此前七项定向回归曾记录 50/52，两个失败描述保留为历史结果：Native library-group 夹具缺少 logger,numeric 组合权限目录；filesystem consumer 回归在 Generator `reconcileCppMatrixParts is not defined` 处提前失败，未到 Botan 链接；本次不改写这些历史记录。旧 featureList / 历史验收条目保留原始产物名，当前路径以 phase1 implementationPlan 为准。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.11 | 2026-12-02 | 更正 v1.10 的执行回执摘要字段与版本口径：当前产品版本为 `openfsn.package.json` 的 2.10.0；full retry2 为 34/34 executed（31 passed、3 optional skipped、`notExecuted=0`、exit 0），实际字段为 `executionMetadataComplete=false`、`reuseMetadataComplete=false`、`formalReuseEnabled=false`，回执非官方。
- 1.10 | 2026-12-02 | 将 Crypto WASM builder 合同从源码字符串断言更新为 `buildWasm` 注入 `runStep` 的 argv/env/nativeTools 精确检查；保留当前 C API、CMake flags、fresh materialize 与增量资源覆盖，并记录 retry2 full CI 34/34 已执行（31 passed、3 optional skipped、notExecuted=0、exit 0，metadataComplete=false、receipt 非官方），不作为 release / Botan 完成。
- 1.9 | 2026-12-01 | 补充 Crypto WASM runtime methods 链接合同与 fresh materialize / C API 验证范围；引用本机 full CI 结果但不作为 release 验收。
- 1.8 | 2026-09-30 | 同步 RFC-0029 / Plan0041：明确当前 active Generator targets 仅为 ts 与 cpp_sdk，退役 Node/Java/PHP/Python 不得恢复。
- 1.7 | 2026-09-03 | 记录 Network family full CI 中 crypto Native/WASM CMake 入口读回兼容性。
- 1.6 | 2026-07-19 | 登记 add-only 扩展后 matrix 450/450 与 canonical LF checksum lock；其余 pending 阶段不变。
- 1.5 | 2026-07-17 | 完成既有 IDL 全 target 生成、SDK 物化/打包与离线消费者 smoke；Composer/Maven 因本机工具缺失按 tier-2 skip。
- 1.4 | 2026-07-17 | 完成 Botan Native/WASM 构建接入与 `crypto` Core 既有算法迁移；matrix 408/408 通过，`third_party/mbedtls` 保留给 `network`。
- 1.3 | 2026-07-17 | 修正 mbedTLS 边界：执行卡不再要求删除 `third_party/mbedtls` 或扩大清理范围，只要求 `crypto` Core 脱钩且公共类型无 Mbed TLS 泄漏。
- 1.2 | 2026-07-15 | RFC-0006 accepted 后启动执行；完成 Botan 3.7.1 源码 vendoring，明确 CMake/可选依赖/Core 重写仍 pending。
- 1.1 | 2026-07-07 | **方案 A**：取消 CryptoBotan / cpp_sdk_botan；phase 4 改为 DSL major + 全 target Generator 同步；structuredRules / E1–E8 对齐。
- 1.0 | 2026-07-07 | 初版：phase 0–7 执行卡、E1–E8、baseline lock / noble-gap 策略、Commons follow-up、@aiep 绑定 RFC-0006。
