---
id: ofsl-development-crypto-botan-unified-backend
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: crypto
version: "1.9"
datetime: "2026-11-27T09:25:00+08:00"
---

# title [crypto 后端激进重构：Botan 替代 Core mbedTLS]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

一次性以 vendored **Botan 3.7.1-RSCS1+** 替代 **mbedTLS 3.6.3** 作为 OFSL `crypto` Core 唯一密码后端；`third_party/mbedtls` 保留为 `network` Native Provider 私有 TLS 依赖，Mbed TLS 类型不得进入 `.ofsl.ts` / IDL / SDK 公共类型；治理决策见 [RFC-0006-botan-unified-backend.md](../../rfc/RFC-0006-botan-unified-backend.md)；执行步骤见 [0009-botan-migration-execution-card.md](0009-botan-migration-execution-card.md)。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级计划与治理入口 |
| `overview` | 目的、背景、读者与边界 |
| `scope` | 改动面、third_party 与构建选项 |
| `implementationPlan` | 一次性激进重构步骤 |
| `idlUnifiedApi` | IDL 统一 Botan 语义 + OpenFSN 命名 API 与 Generator 全 target 同步 |
| `matrixStrategy` | matrix baseline 与 tier-1 策略 |
| `engineeringSelfCheck` | E1–E8 工程自检 |
| `timeline` | 里程碑与门禁 |
| `risks` | 风险与缓解 |
| `structuredRules` | 可审计硬约束 |
| `featureList` | 可追踪交付项 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[0007-ofsl-crypto-full-replacement-roadmap.md](0007-ofsl-crypto-full-replacement-roadmap.md)；治理决策 [RFC-0006-botan-unified-backend.md](../../rfc/RFC-0006-botan-unified-backend.md) 已 **accepted**，代码迁移仍按 0009 phase gate 执行。

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本方案定义 OFSL `crypto` 模块 **Core 放弃 mbedTLS、统一 Botan** 的一次性激进重构路径：消除 Noble 缺口算法后端阻断、满足「算法齐全 + 源码编译 + 运行时无外部密码库 + 后量子」目标；在 **`crypto.ofsl.ts` 设计 Botan 语义 + OpenFSN 命名** 的统一公开 API，**Generator 全语言同步**；**禁止** `CryptoBotan.hpp` / C++ 独享 SDK 面；P5 tier-1 仍经 **单一 IDL `Crypto` + C API**；`third_party/mbedtls` 保留给 `network` Native Provider 私有 TLS 实现，不能污染 `crypto` 契约或 SDK 公共面。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

| 现状 | 问题 |
|---|---|
| `cpp/core/crypto/*` 全量调用 mbedTLS C API | Argon2 / Ed25519 / X25519 / ML-KEM / Keccak-256 无法闭环 |
| `policy/mbedtls-single-backend` | **superseded by RFC-0006** → `policy/botan-sole-backend` |
| `policy/roadmap-single-backend`（0007） | **superseded by RFC-0006** |
| `crypto.ofsl.ts` 大量 `uint32_be` 打包 `bytes` 方法 | 激进重构允许 **IDL major 升级**；C API 仍 only-add |
| RFC-0005 Noble 全替 | 依赖本方案补齐后端缺口 |

| 选型结论 | 论证 |
|---|---|
| **Botan 替代 `crypto` Core mbedTLS** | 单库覆盖经典 + 口令哈希 + 25519 + PQC；BSI 审过 RSCS 版本；Emscripten 官方支持 |
| **拒绝 `crypto` Core mbedTLS + Botan 双后端** | 违反 P4 长期维护面；审计与 WASM 体积双倍 |
| **拒绝 libsodium + liboqs 组合** | 仍缺 Keccak；库数量与 CMake 面更大 |

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 核心维护者、Commons `@openfsn/security` / `crypto-adapters` 维护者、审计者、执行子代理；用于 **RFC-0006 审批后** 的单次大重构排期与验收，不替代 `OFSL-Architecture.md` / `SPEC-CAPI.md` SSOT。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

**在范围内**：`crypto` Core 后端替换、CMake、`cpp/core/crypto` 重写、**`crypto.ofsl.ts` IDL major**、**Generator 全 target 模板同步**、C API 适配层、matrix 向量、`crypto` Core 移除 mbedTLS 依赖、`third_party/mbedtls` 私有使用边界。**不在范围内**：删除 `third_party/mbedtls`、TLS 产品化、Commons 业务编排（0009 follow-up 边界）、OpenFSN-APP UI、**C++ 独享 Botan SDK**。**明确不做**：TPM / boost、`CryptoBotan.hpp`（见 RFC-0006 方案 A）。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### thirdPartyLayout [third_party 布局]

| 路径 | 版本建议 | 用途 | Botan 开关 |
|---|---|---|---|
| `third_party/botan/` | **3.7.1-RSCS1** 或更新 RSCS 审版 | 唯一密码后端 | 主库 |
| `third_party/zlib/` | 与 Botan 文档兼容的稳定版 | Botan compression filter | `--with-zlib` |
| `third_party/bzip2/` | 同上 | Botan bzip2 filter | `--with-bzip2` |
| `third_party/xz/` 或 `liblzma/` | 同上 | Botan lzma filter | `--with-lzma` |
| `third_party/sqlite3/` | amalgamation 或官方源码 | Botan cert/session store 模块 | `--with-sqlite3` |
| `third_party/mbedtls/` | **保留** | `network` Native Provider 私有 TLS 依赖；不得作为 `crypto` Core 后端 | — |

**TPM / boost**：不 vendored、不启用（RFC-0006 §thirdPartyLayout）。

Native 与 WASM 各建一份 build-dir，仍满足 **H5 同一份 Core 源码**。

### codeLayout [代码布局（新）]

| 层级 | 路径 | 职责 |
|---|---|---|
| L0 Botan | `third_party/botan` | 算法实现 SSOT |
| L1 Botan 封装 | `cpp/core/crypto/botan/` | 薄封装；Botan 算法语义；**不对 C++ SDK 暴露 Botan 原名** |
| L2 OFSL Core 门面 | `cpp/core/crypto/crypto_*.cpp` | 调用 L1；wire byte-exact |
| L3 C API 胶水 | Generator + 手写 shim | `ofsn_*` only-add 稳定 ABI |
| L4 全语言 SDK | `dist/{ts,cpp_sdk,node,php,java,python}/crypto/` | **单一 IDL** Generator 同步；P5 经 C API |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

可勾选步骤详见 [0009-botan-migration-execution-card.md](0009-botan-migration-execution-card.md) phase 0–7。本方案摘要：

### phase0-governance [阶段 0：治理]

- [x] RFC-0006 **accepted**；废止 `policy/mbedtls-single-backend`、`policy/roadmap-single-backend`。
- [ ] ABI / IDL baseline 登记；gap-closure Argon2/PQC/25519/Keccak → pending。

### phase1-vendoring [阶段 1：third_party 与构建]

- [x] vendored Botan 3.7.1 可编译源码子集至 `third_party/botan/` 并记录来源、SHA-256 与保留/省略边界。
- [ ] vendored zlib/bzip2/lzma/sqlite3；Botan CMake 接入统一生成 Native/WASM `botan.lib`，Core 改写后的完整双轨构建仍需后续复验；保持 `third_party/mbedtls` 仅供 `network` Native Provider 私有 TLS 使用。

### phase2-3-core [阶段 2–3：封装与 Core]

- [ ] L1/L2 Botan 重写；**wire byte-exact** 对齐 smoke+attack。

### phase4-5-contract-sdk [阶段 4–5：契约与 SDK]

- [ ] `crypto.ofsl.ts` **IDL major**：Noble 缺口 + Botan 语义 wire + OpenFSN 命名 + P14 权限。
- [ ] Compiler → IR/IDL；`npm run check:compiler` 绿。
- [ ] **Generator 全 target 同步**（`ts` / `cpp_sdk` / `node` / `php` / `java` / `python`）；E1–E8 自检。
- [ ] C API only-add shim；matrix tier-1 绿。

### phase6-7-gap-cleanup [阶段 6–7：缺口与清理]

- [ ] Noble 缺口增量向量；移除 `crypto` Core 对 mbedTLS 的 include / link / call；`npm run ci`。

## idlUnifiedApi [IDL 统一 API（方案 A）]
> 要求：说明 Botan 语义如何在 DSL 表达、OpenFSN 命名规则，以及 Generator 全 target 同步边界。

| 维度 | 规则 |
|---|---|
| 设计入口 | **唯一** `ofsl/dsl/modules/crypto/crypto.ofsl.ts`（H1） |
| 命名 | PascalCase 公开类、camelCase 方法；**禁止** Botan C++ 类名直拷 |
| 语义 | wire / 算法变体对齐 Botan；Keccak-256 与 FIPS SHA3-256 **分名** |
| Generator | IDL major 后 **MUST** 同步已注册全 target；**禁止** `cpp_sdk_botan` |
| P5 | tier-1 matrix 只认 **单一** IDL `Crypto` + C API（SPEC-SDK §13.6D） |
| 既有 wire | smoke/attack **byte-exact**；新方法走 noble-gap 增量 suite |

**论证**：Botan C++ 原生类型无法映射 WASM；C++ 独享面违反 P5 与 H4 SDK 路径对齐。Botan 能力经 DSL 表达后，C++ / TS / Node 等消费同一公开 API。

| 拟议新方法（RFC-0006） | OpenFSN 方法名 |
|---|---|
| Keccak-256 | `keccak256` |
| Argon2id | `argon2idDerive` |
| Ed25519 | `ed25519Sign` / `ed25519Verify` / `ed25519Keygen` |
| X25519 | `x25519Keygen` / `x25519Derive` |
| ML-KEM-768 | `mlKem768Keygen` / `mlKem768Encaps` / `mlKem768Decaps` |

## matrixStrategy [matrix 策略]
> 要求：说明 baseline lock、smoke/attack 全绿与 tier-1 adapter 范围。

| 策略 | 规则 |
|---|---|
| baseline lock | RFC accepted 后锁定 `smoke.json` / `attack.json` SHA-256；Core 重写后 **MUST** 恢复 408/408 绿 |
| wire byte-exact | 既有 suite **不得** 未批准修改期望输出；breaking 须 RFC-0006 明示 |
| tier-1 adapters | wasm / node / cpp / java / python；**单一 IDL 面** |
| noble-gap 增量 | phase 6 新 suite，与 smoke/attack 分离 |
| 门禁命令 | `npm run test:matrix:crypto` |

## engineeringSelfCheck [工程自检 E1–E8]
> 要求：列出 Generator / SDK / matrix 改动时必须逐条判定的工程自检项（与 `AGENTS.md` collaborationProtocol 同源）。

| # | 维度 | 自检问句 | 本方案落点 |
|---|---|---|---|
| E1 | 增量注册 | 新增方法是否仅增量改 DSL + 各 target 模板，未改 emit/runner 核心循环？ | 在 `generate-from-idl.mjs` 硬编码单语言特例 |
| E2 | 模块化 | 注册表 / 加载 / 渲染 / 门禁 / adapter 是否分层？ | 仅改 cpp_sdk 漏改 ts/node |
| E3 | 单一职责 | 每个脚本是否只做一件事？ | baseline 脚本混入 Core 逻辑 |
| E4 | 可扩展 | 下一算法是否复用同一 IDL + templateGroup 模式？ | 复制整份模板组 |
| E5 | 可维护 | map ↔ targets ↔ adapters 是否闭合？ | IDL 新方法未注册某 target |
| E6 | 安全 | 子进程 `shell: false`；FFI allowlist？ | matrix / native 脚本 |
| E7 | 健壮 | tier-2 可 skip；JSON 输出校验？ | php tier-2 |
| E8 | 可测试 | 新 IDL 方法是否接入 registry check 与 matrix？ | 某 target 未 regenerate |

phase 4–5 **MUST** 完成 E1–E8 记录后再合入 Generator 变更。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 交付物 | 门禁 |
|---|---|---|---|
| 0 | RFC accepted | RFC-0006 | 维护者批准 |
| 1 | Botan + deps 可编 | `libbotan-3` Native/WASM | CMake green |
| 2–3 | Core 全替 | `crypto` Core 不再依赖 mbedTLS | matrix smoke+attack 绿 |
| 4–5 | 契约 + SDK | IDL major + 全 target Generator 同步 | E1–E8 + matrix 绿 |
| 6 | Noble 缺口 | noble-gap suite | 增量向量绿 |
| 7 | 清理 | `crypto` Core 不再 include/link/call mbedTLS；公共类型无 Mbed TLS 泄漏 | `npm run ci` + audit |

**排期建议**：单次大分支 `feat/botan-unified-backend`，禁止半迁移状态合入 `main`。

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| matrix 向量失败 | P5 回归 | baseline lock；0009 测试策略 |
| C++ 独享 SDK 诱惑 | 违反 P5/H4 | RFC-0006 方案 A 明示禁止 CryptoBotan |
| WASM 体积暴增 | 加载慢 | 记录 baseline |
| Generator 漏同步 | P5 漂移 | check:sdk-target-registry + matrix |
| Botan 异常穿越 C API | P3 违反 | glue `try/catch` |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/botan-sole-backend: `crypto` C++ Core MUST 仅调用 vendored Botan 与同仓 vendored zlib/bzip2/lzma/sqlite3；MUST NOT include/link/call mbedTLS; bind=feature/botan-vendoring,feature/core-rewrite
- policy/network-mbedtls-private-tls: `third_party/mbedtls` MUST 保留为 `network` Native Provider 私有 TLS 依赖；Mbed TLS 类型 MUST NOT 进入 `.ofsl.ts`/IDL/SDK 公共类型; bind=feature/botan-vendoring,feature/core-rewrite
- policy/botan-supersede-mbedtls-policies: `policy/mbedtls-single-backend` 与 `policy/roadmap-single-backend` MUST 视为 superseded by RFC-0006; bind=feature/rfc-0006-decision
- policy/dsl-openfsn-naming: 新 API MUST OpenFSN 命名；MUST NOT 直拷 Botan C++ 符号; bind=feature/dsl-idl-major
- policy/generator-all-targets-sync: IDL major 后 MUST 同步已注册全 target; bind=feature/generator-all-targets-sync
- policy/p5-idl-unified-surface: tier-1 P5 MUST 经单一 IDL Crypto + C API；MUST NOT CryptoBotan.hpp/cpp_sdk_botan; bind=feature/dsl-idl-major
- policy/wire-byte-exact: 既有 wire MUST byte-exact 对齐 smoke.json 与 attack.json; bind=feature/core-rewrite,feature/matrix-baseline-lock
- policy/botan-no-tpm-boost: Botan 构建 MUST NOT 启用 TPM/boost; bind=feature/botan-vendoring
- policy/botan-compression-vendored: compression/sqlite MUST 仅链接本仓 third_party 静态库; bind=feature/botan-vendoring
- policy/keccak-not-sha3: Keccak-256 MUST 与 FIPS SHA3-256 严格分名; bind=feature/noble-gap-algorithms
- policy/c-api-no-exceptions: C API MUST NOT 抛出 C++ 异常; bind=feature/c-api-shim
- policy/h5-same-sources: Native 与 WASM MUST 编译同一份 Core 与 Botan 配置; bind=feature/botan-vendoring,feature/core-rewrite
- policy/e1-e8-generator-gate: Generator 变更 MUST 通过 E1–E8 自检; bind=feature/generator-all-targets-sync

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### trackedFeatures [追踪条目]

- feature/rfc-0006-decision: done: Botan 唯一后端 RFC accepted; type=doc; files=docs/rfc/RFC-0006-botan-unified-backend.md; tests=docs/rfc/RFC-0006-botan-unified-backend.md
- feature/botan-vendoring: partial: Botan 3.7.1 可编译源码子集已 vendored；CMake 接入已能生成 Native `botan-3.lib` 与 WASM `libbotan-3.a`，zlib/bzip2/lzma/sqlite3 仍 pending; type=config; files=third_party/botan,cmake/botan.cmake,CMakeLists.txt,scripts/native/build-module-native.mjs,scripts/wasm/build-module-wasm.mjs; tests=npm run check:botan-baseline-lock,npm run build:native,npm run build:wasm; owner=OFSL-maintainer
- feature/core-rewrite: partial: cpp/core/crypto 公开算法与共享 crypto_primitives.hpp 已统一切换 Botan 3，无 mbedTLS 依赖; type=code; files=cpp/core/crypto,cmake/ofsl-module.cmake; tests=tests/modules/crypto/check-matrix.mjs; commands=npm run test:matrix:crypto; owner=ofsl-crypto
- feature/generator-all-targets-sync: partial: 既有 IDL 全 target 已重新生成、物化、打包并通过离线消费者 smoke；IDL major 新增方法后仍需全 target 模板同步; type=code; files=scripts/generator/lib/emit-context.mjs,dist/ts/crypto,dist/cpp_sdk/crypto；完整 SDK 生成和 pack 仍须按实施计划执行; tests=tests/build/nativeGeneratorPlan.test.mjs,tests/build/wasmGeneratorPlan.test.mjs,tests/generator/v2PublicOwnerSdkSignature.test.mjs; owner=OFSL-maintainer
- feature/dsl-idl-major: pending: crypto.ofsl.ts Botan 语义 + OpenFSN 命名; type=code; files=ofsl/dsl/modules/crypto/crypto.ofsl.ts; tests=npm run check:compiler
- feature/c-api-shim: partial: ofsn_* C API 经同一 Botan Core 适配，未新增 C++ 独享 SDK 面; type=code; files=cpp/c_api/ofsn_crypto.h,cpp/core/crypto; tests=tests/modules/crypto/check-matrix.mjs; owner=ofsl-crypto
- feature/matrix-baseline-lock: done: smoke/attack 历史锚点 408/408 保持，add-only 能力扩展后的当前 matrix 450/450，checksum 已按 canonical LF 锁定; type=config; files=tests/modules/crypto/vectors/smoke.json,tests/modules/crypto/vectors/attack.json,tests/modules/crypto/botan-migration-baseline-checksums.json; tests=tests/framework/matrix-runner.mjs,tests/modules/crypto/vectors/smoke.json,tests/modules/crypto/vectors/attack.json,tests/crypto/checkBotanBaselineLock.mjs; commands=npm run test:matrix:crypto
- feature/noble-gap-algorithms: pending: Keccak/Argon2/25519/ML-KEM DSL+Core; type=code; files=ofsl/dsl/modules/crypto/crypto.ofsl.ts; tests=tests/modules/crypto/vectors
- feature/plan-0009-exec-card: partial: 执行卡 phase 0–7; type=doc; files=docs/crypto/plan/0009-botan-migration-execution-card.md; tests=docs/crypto/plan/0009-botan-migration-execution-card.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/batch3b-crypto-shared-primitives-regression: pass: Batch 3B 抽取 cpp/core/crypto/crypto_primitives.hpp 供 crypto 与 storage 共同复用原版 Botan 3 PBKDF2-HMAC-SHA256 / AES-256-GCM / secure_scrub_memory，消除重复封装并经 config/module-dependency-dag.json 单向锁定；test:crypto-native 3/3、crypto C++ 矩阵 83/83、cryptoV2CoreBinding 3/3 与二轮独立安全审计 PASS；正式 release 仍 pending; covers=policy/botan-sole-backend,policy/h5-same-sources,policy/wire-byte-exact; reviewed=独立审计员+主代理; datetime=2026-11-27T09:25:00+08:00
- test/plan0042-source-x-crypto-matrix: pass: Source ab0400e36cb64dc348ed6ae2db153664c2a67514 的原 full CI 中 crypto 矩阵166/166、fail=0、skip=0，Native/WASM 经同一 Core 和 C API，smoke/attack 原向量完整执行且 Botan baseline lock 通过；原始证据 temp/p42x/temp/plan0042-final-p42x/25-managed.stdout.log（SHA256 689d84446d98f0c926670cda0a5ab0d09a00f472b5c8bd235708230dd6bfc84c）；仅补本模块精确测试绑定，完整33后续因离线缓存缺项失败，不代表2.0.0整体验收或release; tests=tests/framework/matrix-runner.mjs,tests/modules/crypto/vectors/smoke.json,tests/modules/crypto/vectors/attack.json; covers=policy/botan-sole-backend,policy/c-api-no-exceptions,policy/wire-byte-exact,policy/h5-same-sources; reviewed=Codex-main; datetime=2026-10-09T00:29:12Z
### evidence [验收证据]

- test/plan-0008-release-gate-0-1-0: pass: `node scripts/release/release-gate.mjs 0.1.0 --against=0.1.0` exit 0；Ed25519 sign/verify 改用 Botan 专用低层 API 规避 Windows clang `PK_Signer("Pure")` 崩溃，C++ coverage 统计稳定 Core 源行 88.13%/分支 70.11%，C++ ASAN+UBSAN sanitizer 零报告；RSA/EC 高层 Botan 运算不纳入 Windows clang coverage 分母，运行语义仍由 native/matrix gate 覆盖; covers=policy/botan-sole-backend,policy/c-api-no-exceptions,policy/wire-byte-exact,policy/h5-same-sources; reviewed=Codex-main; datetime=2026-07-23T14:23:49+08:00
- test/plan-0008-pack-offline-smoke: pass: `node scripts/sdk/build-sdk.mjs`、`node scripts/sdk/materialize-delivery.mjs --skip-build`、`node scripts/sdk/pack.mjs --skip-clean --skip-prebuild`、`node scripts/sdk/export-offline-smoke.mjs --skip-build` 通过；`<smoke-root>` 离线 `npm install --offline` 与 `npm run acceptance` 通过；Composer/Maven 因本机缺少 `composer`/`mvn` 按 tier-2 skip; covers=policy/generator-all-targets-sync,policy/wire-byte-exact; reviewed=Codex; datetime=2026-07-17T16:20:00+08:00
- test/plan-0008-c-api-shim: pass: tests=tests/framework/matrix-runner.mjs,tests/modules/crypto/vectors/smoke.json；C API shim 走同一 Core matrix 证据; covers=policy/c-api-no-exceptions,policy/wire-byte-exact; reviewed=Codex; datetime=2026-07-17T16:20:00+08:00
- test/plan-0008-botan-core-matrix: pass: `npm run build:wasm`、`node scripts/native/build-module-native.mjs --module crypto` 与 `npm run test:matrix:crypto` 通过；matrix 408/408，`crypto` Core 不再 include/link/call mbedTLS；`third_party/mbedtls` 保留给 network; covers=policy/botan-sole-backend,policy/h5-same-sources,policy/wire-byte-exact; reviewed=Codex; datetime=2026-07-17T15:10:00+08:00
- test/plan-0008-botan-source-vendored: pass: Botan 3.7.1 官方包提取的可编译源码子集已落入 third_party/botan 并记录 SHA-256；未删 mbedTLS; covers=policy/botan-sole-backend,policy/h5-same-sources; reviewed=Codex; datetime=2026-07-15T09:50:00+08:00
- test/plan-0008-v1-2-docs: pass: v1.2 方案 A：取消 CryptoBotan；IDL 统一 API + Generator 全 target 同步; covers=policy/p5-idl-unified-surface,policy/generator-all-targets-sync,policy/e1-e8-generator-gate; reviewed=owner; datetime=2026-07-07T01:00:00+08:00
- test/plan-0008-v1-1-docs: pending: v1.1 吸收 audit P0：E1–E8、matrix 策略、RFC-0006 引用、supersede 映射；待 RFC-0006 accepted; covers=policy/botan-sole-backend,policy/e1-e8-generator-gate; reviewed=owner; datetime=2026-07-07T00:15:00+08:00
- test/plan-0008-draft: pending: 方案落盘待 RFC-0006 accepted; covers=policy/botan-sole-backend; reviewed=owner; datetime=2026-07-06T23:55:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

**active**（2026-07-23）：RFC-0006 已 accepted；Botan 3.7.1 可编译源码子集 vendoring、CMake Native/WASM 接入、`cpp/core/crypto` 既有公开算法重写、matrix baseline 复核、既有 IDL 全 target 生成/物化/打包与离线消费者 smoke 已完成。0.1.0 release gate 已通过，C++ coverage/sanitizer 已闭合；可选依赖 vendoring 与 Noble 缺口算法仍未完成；`third_party/mbedtls` 保留为 `network` Native Provider 私有 TLS 依赖。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

继续按 0009 执行卡完成剩余项：可选依赖 vendoring、IDL major 后的 Noble 缺口算法、新增方法 Generator 全 target 同步与 release 证据包。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

v1.8 已完成 `crypto` Core 既有公开算法的 Botan 切换、既有 IDL 全 target 生成、SDK 物化/打包、离线消费者 smoke 与 0.1.0 release gate：Native `botan-3.lib`、WASM `libbotan-3.a` 可生成，`npm run test:matrix:crypto` 历史 450/450 pass，`node scripts/release/release-gate.mjs 0.1.0 --against=0.1.0` exit 0。Ed25519 sign/verify 在 Core 内改用 Botan 专用低层 API；coverage gate 统计 7 个稳定 Core 源文件并达标，sanitizer 零报告。仍未完成：zlib/bzip2/lzma/sqlite3 vendoring、Keccak/Argon2/25519/ML-KEM 等 Noble 缺口算法；`third_party/mbedtls` 继续作为 `network` Native Provider 私有 TLS 依赖保留。

Plan0042覆盖验证补记（仅Main局部）：crypto SDK复用原矩阵全部正确性向量与canonical物化入口，保留Runtime和SDK分母，原TS gate实测行75.07%、分支70.93%，达到原75/65门槛；crypto C++ Core原80/70尚未实测，Main缺原Botan静态库且未触发重建。新Source原完整33/final与四消费者待验收；Plan0042仍是本批唯一实施真源，本执行卡只同步模块进度，不代表release通过。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.9 | 2026-11-27 | Batch 3B：抽取 cpp/core/crypto/crypto_primitives.hpp 作为 crypto 与 storage 的唯一 Botan 3 原语封装并受 DAG 门禁单向约束，回归通过；formal release 仍 pending。
- 1.8 | 2026-07-23 | 登记 0.1.0 release gate 通过、Ed25519 专用 API 兼容修复、C++ coverage/sanitizer 证据与 coverage 稳定分母边界。
- 1.7 | 2026-07-19 | 登记 add-only 扩展后 matrix 450/450 与 canonical LF checksum lock；正式 release 仍 pending。
- 1.6 | 2026-07-17 | 完成既有 IDL 全 target 生成、SDK 物化/打包与离线消费者 smoke；Composer/Maven 因本机工具缺失按 tier-2 skip。
- 1.5 | 2026-07-17 | 完成 Botan Native/WASM 构建接入与 `crypto` Core 既有算法迁移；matrix 408/408 通过，`third_party/mbedtls` 保留给 `network`。
- 1.4 | 2026-07-17 | 修正 mbedTLS 边界：删除过宽口径，明确只要求 `crypto` Core 脱离 mbedTLS，`third_party/mbedtls` 保留给 `network` Native Provider 私有 TLS。
- 1.3 | 2026-07-15 | RFC-0006 accepted 后启动 phase 1；完成 Botan 3.7.1 源码 vendoring 来源记录，保留 CMake/可选依赖/Core 重写为后续 pending。
- 1.2 | 2026-07-07 | **方案 A**：取消 CryptoBotan / cpp_sdk_botan；IDL 统一 Botan 语义 + OpenFSN 命名；Generator 全 target 同步。
- 1.1 | 2026-07-07 | 吸收 audit P0：currentStatus 三子节、guidance 对齐 PlanV1、E1–E8、matrix 策略、RFC-0006 引用、supersede 映射。
- 1.0 | 2026-07-06 | 初版：Botan 替代 `crypto` Core mbedTLS 一次性激进重构方案。
