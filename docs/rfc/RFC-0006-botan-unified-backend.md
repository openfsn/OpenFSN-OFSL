---
id: ofsl-rfc-rfc-0006-botan-unified-backend
type: doc.decision
protocol: aiep@1.0
template: DecisionV1
status: accepted
module: docs
version: "1.6"
datetime: "2026-07-19T10:28:00+08:00"
---
# title [RFC-0006：crypto 模块 Botan 唯一后端与 mbedTLS 边界]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

本 RFC 裁定 OFSL `crypto` C++ Core 由 vendored **Botan 3.7.1-RSCS1+** 作为唯一密码后端，替代 `crypto` Core 内的 mbedTLS；`third_party/mbedtls` 仅保留给 `network` Native Provider 私有 TLS，类型不得进入 `.ofsl.ts` / IDL / SDK。公开面必须经单一 IDL `Crypto` + C API，Generator 同步已注册 target，禁止 C++ 独享 SDK 面；既有 `ofsn_*` 与 wire 向量保持 only-add / byte-exact，缺口算法另走 IDL major。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 节 | 内容摘要 |
|---|---|
| `parent` | 上级治理文档 |
| `overview` | 背景、触发因素、读者与范围 |
| `decision` | Botan 唯一后端、C API/wire、IDL 统一 API、Generator 全语言同步、IDL major、权限与 third_party |
| `alternatives` | 候选方案比较 |
| `consequences` | 影响、supersede 映射与缓解 |
| `structuredRules` | 可执行硬约束 |
| `currentStatus` | 草案状态与落地进度 |
| `versionHistory` | 版本记录 |
| `featureList` | 可追踪条目 |
| `acceptanceRecords` | 验收记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[../architecture/META-Governance-Release.md](../architecture/META-Governance-Release.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

记录 **Botan 替代 `crypto` Core mbedTLS 依赖** 的架构决策：解除 Argon2 / Ed25519 / X25519 / ML-KEM-768 / Keccak-256 等 Noble 缺口的后端阻断；废止既有 `crypto` mbedTLS 单一后端 policy；明确 `third_party/mbedtls` 仅作为 `network` Native Provider 私有 TLS 依赖保留，且 Mbed TLS 类型不得进入 `.ofsl.ts` / IDL / SDK 公共类型；明确 C API ABI、wire 向量、**DSL/IDL 统一 Botan 语义 API（OpenFSN 命名）**、Generator 全 target 同步、IDL major、ABI baseline 与 P14 权限表，供 [0008-botan-unified-backend-replacement.md](../crypto/plan/0008-botan-unified-backend-replacement.md) 与 [0009-botan-migration-execution-card.md](../crypto/plan/0009-botan-migration-execution-card.md) 执行。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

| 现状 | 问题 |
|---|---|
| `cpp/core/crypto/*` 调用 mbedTLS 3.6.3 | Argon2 / 25519 / ML-KEM / Keccak-256 无法闭环 |
| `policy/mbedtls-single-backend`（gap-closure / 0007） | 禁止第二库；与本决策冲突，须 supersede |
| `policy/roadmap-single-backend`（0007） | 同上 |
| RFC-0005 Noble 全替 Phase 2b–4 | 依赖本 RFC 补齐后端 |
| matrix 408/408（smoke + attack） | 迁移后 MUST 保持 wire byte-exact |

| 触发项 | 是否命中 | 说明 |
|---|---|---|
| 第二 crypto 库 / 后端替换 | **是** | `crypto` Core：mbedTLS → Botan，仍 **单库**（P4/H5） |
| IDL Schema major 升级 | **是** | 缺口算法 + Botan 语义 wire 描述；OpenFSN 命名公开 API |
| ABI baseline 破坏性变更 | **是** | C API 符号 only-add；内部实现与 IDL 字段可变 |
| 全局错误码新增 | 否 | 沿用模块本地码 + `OFSN_ERR_*` |
| Runtime / PAL 公共面新增 | 否 | `ofsn_random_bytes` 仍走 PAL |

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 核心维护者、Commons `@openfsn/security` / `crypto-adapters` 维护者、Generator / matrix 维护者、审计者与 AI 协作代理。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

**在范围内**：`crypto` Core 后端替换、CMake、Core 重写、`crypto.ofsl.ts` IDL major、C API shim、**Generator 全 target 模板同步**、matrix baseline、P14 权限、ABI/IDL baseline 登记、`third_party/mbedtls` 的使用边界。**不在范围内**：删除 `third_party/mbedtls`、TLS 产品化、X.509 PKI 业务、BIP 语义、Commons 业务编排（另 follow-up）、OpenFSN-APP UI、**C++ 独享 SDK 面**（如 `CryptoBotan.hpp`）。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

**核心结论**：`crypto` C++ Core **MUST** 以 vendored **Botan 3.7.1-RSCS1+** 为唯一密码后端，并 **不再 include / link / call mbedTLS**；同仓 vendored **zlib / bzip2 / lzma / sqlite3** 静态链入；`third_party/mbedtls` **MUST** 保留为 `network` Native Provider 私有 TLS 依赖，Mbed TLS 类型 **MUST NOT** 进入 `.ofsl.ts` / IDL / SDK 公共类型；**禁 TPM / boost**。C API **`ofsn_*` only-add**（P3）；既有 wire **MUST byte-exact** 对齐 `smoke.json` / `attack.json`（breaking 须本 RFC 明示修订）。**公开 SDK MUST 单一 IDL 面**：在 `crypto.ofsl.ts` 设计 **Botan 语义 + OpenFSN 命名** 的新 API，**Generator 全 target 同步**；**MUST NOT** 引入 `CryptoBotan.hpp`、`cpp_sdk_botan` 或任何 C++ 独享公开面。P5 tier-1 **MUST** 经 IDL `Crypto` + C API。允许 **IDL major** 升级；accepted 后登记 ABI/IDL baseline；Commons **90 日**迁移窗口。

| 决策 | 论证 |
|---|---|
| Botan 替代 `crypto` Core mbedTLS | 单库闭环 Noble 缺口；H5 同源码双轨 |
| 拒绝双后端 | 违反 P4；双倍审计面 |
| 细则展开 | 见 [0008-botan-unified-backend-replacement.md](../crypto/plan/0008-botan-unified-backend-replacement.md) 与下文 `consequences` 子节 |

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| Botan 替代 `crypto` Core mbedTLS（本 RFC） | 是 | 单库闭环 Noble 缺口；Emscripten 支持 | 一次性迁移成本高 | 推荐 |
| `crypto` Core 保留 mbedTLS + 局部 Botan | 否 | 渐进 | 违反 P4；双库审计 | 拒绝 |
| libsodium + liboqs 组合 | 否 | PQC 专精 | 仍缺 Keccak；CMake 面更大 | 拒绝 |
| 自研缺口算法 | 否 | 无第三方 | 安全审计不可接受 | 拒绝 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- Noble 缺口可闭环：Argon2 / 25519 / ML-KEM / Keccak 具备单后端实现路径。
- P4/H5 保持：仍是一份 Core 源码 + 双轨编译，非各端两套算法。
- P5 / SPEC-SDK §13.6D：全语言公开 API 经 **单一 IDL** 同步，无 C++ 独享面认知负担。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- matrix 大量失败若 wire 未对齐。
- IDL major 破坏旧 IDL 消费者。
- WASM 体积增大。
- Commons 桥接与 Noble 移除需 follow-up sprint。
- Generator 多 target 模板同步遗漏导致 P5 漂移。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- 0009 执行卡：**baseline lock** `smoke.json` / `attack.json` 后再改 Core；绿后再增 noble-gap 向量。
- IDL major 后 **MUST** 跑 `check:sdk-target-registry` + matrix tier-1 全绿，闭合 Generator 全 target 同步。
- 记录 WASM size baseline 供 audit；不阻断 v1 但须归档。
- Commons 90 日迁移窗口 + 独立 commit 边界。
- ABI/IDL baseline diff 随 accepted 登记；Generator 变更走 E1–E8 自检。

### policySupersede [policy supersede 映射]

| 废止 policy | 原绑定文档 | 替代 policy | 替代 RFC / 计划 |
|---|---|---|---|
| `policy/mbedtls-single-backend` | `crypto-algorithm-gap-closure.md` | `policy/botan-sole-backend` | 本 RFC + 0008 |
| `policy/roadmap-single-backend` | `0007-ofsl-crypto-full-replacement-roadmap.md` | `policy/botan-sole-backend` | 本 RFC + 0008 |

**论证**：后端选型变更 MUST 以 RFC 决策 supersede 旧 policy，避免 gap-closure / 0007 与 live 执行卡冲突。

### cApiAndWire [C API 与 wire 细则]

| 规则 | 说明 |
|---|---|
| C API only-add | 既有 `ofsn_crypto_*` **不得删除或改签名** |
| wire byte-exact | 既有向量 **MUST** 与 Botan 重写后逐字节一致 |
| C API 无异常 | Botan 异常 **MUST** 转为 `OFSN_ERR_*`（P3） |

### idlUnifiedApi [IDL 统一 API 细则（方案 A）]

**论证**：P5 / SPEC-SDK §13.6D 要求各 SDK 路径方法名、参数名与顺序一致；Botan C++ 原生类型无法映射 WASM，故 **禁止** C++ 独享 `CryptoBotan.hpp`；Botan 语义（wire、算法行为）在 DSL 表达，公开命名遵循 OpenFSN 规范。

| 规则 | 说明 |
|---|---|
| 单一书写面 | 新能力 **MUST** 在 `crypto.ofsl.ts` 声明；**MUST NOT** 手改 IR/IDL 或 C++ 独享 SDK |
| OpenFSN 命名 | 类名 PascalCase（如 `Ed25519`、`MLKEM768`）；方法 camelCase（如 `keccak256`、`argon2idDerive`）；**MUST NOT** 直拷 Botan C++ 类名 |
| Botan 语义 | wire 格式、算法变体、KAT 行为对齐 Botan 实现；Keccak-256 **MUST** 与 FIPS SHA3-256 分名 |
| Generator 同步 | IDL major 后 **MUST** 同步 `ts` / `cpp_sdk` / `node` / `php` / `java` / `python` 已注册 target |
| tier-1 matrix | wasm / node / cpp / java / python **MUST** 经同一 IDL `Crypto` 面验收 |
| 禁止双轨 | **MUST NOT** 新增 `cpp_sdk_botan`、`CryptoBotan.hpp` 或第二 template group |

| 拟议新方法（示例） | OpenFSN 命名 | Botan 语义锚点 |
|---|---|---|
| Keccak-256 摘要 | `keccak256` | Botan `Keccak-256`（非 FIPS SHA3） |
| Argon2id KDF | `argon2idDerive` | Botan `Argon2` id 变体 |
| Ed25519 签名/验签/密钥 | `ed25519Sign` / `ed25519Verify` / `ed25519Keygen` | Botan Ed25519 |
| X25519 ECDH | `x25519Keygen` / `x25519Derive` | Botan X25519 |
| ML-KEM-768 | `mlKem768Keygen` / `mlKem768Encaps` / `mlKem768Decaps` | Botan ML-KEM-768 |

**既有方法**：AES/SHA/HMAC 等 **wire byte-exact** 保留；激进重构允许整理 `uint32_be` 打包注释与 P14 权限，但 **不得** 未批准改变 smoke/attack 期望输出。

### p14Permissions [P14 权限表]

| DSL 方法（拟议） | `attributes.requires` |
|---|---|
| `ed25519Sign` | `crypto.sign` |
| `ed25519Verify` | `crypto.verify` |
| `ed25519Keygen` / `x25519Keygen` / `mlKem768Keygen` | `crypto.keygen` |
| `x25519Derive` | `crypto.keyagreement` |
| `mlKem768Encaps` / `mlKem768Decaps` | `crypto.encapsulate` / `crypto.decapsulate` |
| `argon2idDerive` | `crypto.kdf` |
| `keccak256` | （无） |

### thirdPartyLayout [third_party 细则]

vendored：`botan/`、`zlib/`、`bzip2/`、`xz|liblzma/`、`sqlite3/`；`third_party/mbedtls` 保留，仅限 `network` Native Provider 私有 TLS 依赖；`crypto` Core MUST NOT include / link / call mbedTLS；Mbed TLS 类型 MUST NOT 进入 `.ofsl.ts` / IDL / SDK 公共类型；**禁** `--with-tpm` / `--with-boost`。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/botan-sole-backend: crypto Core MUST 仅 vendored Botan+同仓 zlib/bzip2/lzma/sqlite3；MUST NOT include/link/call mbedTLS 或第二密码库; bind=feature/botan-vendoring,feature/core-rewrite
- policy/network-mbedtls-private-tls: third_party/mbedtls MUST 保留为 network Native Provider 私有 TLS 依赖；Mbed TLS 类型 MUST NOT 进入 .ofsl.ts/IDL/SDK 公共类型; bind=feature/rfc-0006-governance,feature/botan-vendoring
- policy/botan-supersede-mbedtls: policy/mbedtls-single-backend 与 policy/roadmap-single-backend MUST superseded; bind=feature/rfc-0006-governance
- policy/c-api-only-add: 既有 ofsn_crypto_* MUST only-add；MUST NOT 删改签名; bind=feature/c-api-shim
- policy/wire-byte-exact: 既有 wire MUST byte-exact 对齐 smoke/attack 向量；breaking 须 RFC 明示; bind=feature/core-rewrite,feature/matrix-baseline-lock
- policy/p5-idl-unified-surface: tier-1 P5 MUST 经单一 IDL Crypto + C API；MUST NOT CryptoBotan.hpp/cpp_sdk_botan; bind=feature/dsl-idl-major,feature/generator-all-targets-sync
- policy/dsl-openfsn-naming: 新 API MUST OpenFSN 命名；MUST NOT 直拷 Botan C++ 符号; bind=feature/dsl-idl-major
- policy/generator-all-targets-sync: IDL major 后 MUST 同步全 target；遗漏由 registry check 与 matrix 拦截; bind=feature/generator-all-targets-sync,feature/matrix-baseline-lock
- policy/botan-no-tpm-boost: Botan MUST NOT 启用 TPM/boost; bind=feature/botan-vendoring
- policy/botan-compression-vendored: compression/sqlite MUST 仅链本仓 third_party 静态库; bind=feature/botan-vendoring
- policy/keccak-not-sha3: Keccak-256 MUST 与 FIPS SHA3-256 分名; bind=feature/noble-gap-algorithms
- policy/c-api-no-exceptions: C API MUST NOT 抛 C++ 异常; bind=feature/c-api-shim
- policy/h5-same-sources: Native/WASM MUST 同一份 Core 与 Botan 配置; bind=feature/botan-vendoring,feature/core-rewrite
- policy/p14-permission-predeclare: §decision 权限表方法 MUST 先 DSL 声明 requires; bind=feature/noble-gap-algorithms
- policy/idl-major-gated: IDL major MUST 在 RFC accepted 后执行; bind=feature/dsl-idl-major

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

**accepted**（2026-07-17）；用户已确认按本 RFC 方向推进。当前已进入 `third_party` vendoring、baseline lock 与 Botan CMake 接入；`cpp/core/crypto` 重写、IDL major、Generator 全 target 同步与 `crypto` Core 脱离 mbedTLS 仍须按 0009 phase 顺序逐项验收；`third_party/mbedtls` 保留为 `network` Native Provider 私有 TLS 依赖。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按 0009 执行卡推进 phase 0/1：先冻结 smoke/attack baseline，再完成 Botan 与可选依赖 vendoring，随后才进入构建接入与 Core 重写。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

DecisionV1 已 accepted；Botan 3.7.1 官方包提取的可编译源码子集已 vendored 至 `third_party/botan/`，并在 `.ofsl-vendor-marker.json` 记录来源、SHA-256 与保留/省略边界。本轮新增 `cmake/botan.cmake` 与 Native/WASM 构建开关，`npm run build:native` 已证实可生成 `build/cmake/native/third_party/botan/botan-3.lib`，但随后失败于 `cpp/core/crypto/crypto_internal.h` 仍 include `mbedtls/md.h`；因此 Core 重写、IDL major 与 `crypto` Core mbedTLS 脱钩仍未完成；`third_party/mbedtls` 不再作为删除项。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.6 | 2026-07-19 | 登记 add-only 扩展后 crypto matrix 450/450 与 canonical LF Botan checksum lock；正式 release 状态不变。
- 1.4 | 2026-07-17 | 修正 mbedTLS 边界：`crypto` Core 不再依赖 mbedTLS；`third_party/mbedtls` 保留为 `network` Native Provider 私有 TLS 依赖，且 Mbed TLS 类型不得进入契约/IDL/SDK 公共面。
- 1.3 | 2026-07-15 | 用户确认 RFC-0006 进入 accepted；开始 phase 1，完成 Botan 3.7.1 源码 vendoring 来源记录；构建接入、可选依赖与 Core 重写仍 pending。
- 1.2 | 2026-07-07 | **方案 A**：取消 CryptoBotan.hpp / cpp_sdk_botan 双轨；IDL 统一 Botan 语义 + OpenFSN 命名 API；Generator 全 target 同步；structuredRules / featureList 对齐。
- 1.1 | 2026-07-07 | 精简 decision 正文至契约上限；细则移至 consequences 子节。
- 1.0 | 2026-07-07 | 初版：Botan 唯一后端、废止 mbedTLS、supersede 映射、C API/wire、P5 双轨、IDL major、P14 权限、third_party 基线。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### trackedFeatures [追踪条目]

- feature/rfc-0006-governance: done: Botan 唯一后端 RFC accepted，且已明确 mbedTLS 仅从 crypto Core 退出、third_party/mbedtls 保留给 network Native Provider 私有 TLS 依赖; type=doc; files=docs/rfc/RFC-0006-botan-unified-backend.md; tests=docs/rfc/RFC-0006-botan-unified-backend.md
- feature/botan-vendoring: partial: Botan 3.7.1 可编译源码子集已 vendored，`cmake/botan.cmake` 已接入且 Native `botan-3.lib`、WASM `libbotan-3.a` 可生成；可选 zlib/bzip2/lzma/sqlite3 仍 pending; type=config; files=third_party/botan,cmake/botan.cmake,CMakeLists.txt,scripts/native/build-module-native.mjs,scripts/wasm/build-module-wasm.mjs; tests=npm run check:botan-baseline-lock,npm run build:native,npm run build:wasm
- feature/core-rewrite: done: cpp/core/crypto 既有公开算法已切换 Botan，`crypto` Core 已无 mbedTLS include/link/call; type=code; files=cpp/core/crypto,cmake/ofsl-module.cmake; tests=tests/framework/matrix-runner.mjs,tests/modules/crypto/vectors/smoke.json,tests/modules/crypto/vectors/attack.json; commands=npm run test:matrix:crypto
- feature/generator-all-targets-sync: pending: IDL major 后全 target Generator 同步; type=code; files=generator/templates,dist/ts/crypto,dist/cpp_sdk/crypto; tests=npm run check:sdk-target-registry,npm run test:matrix:crypto
- feature/c-api-shim: done: 既有 ofsn_* C API 经同一 Core 适配 Botan 后端，未新增 C++ 独享 SDK 面; type=code; files=cpp/c_api/ofsn_crypto.h,cpp/core/crypto; tests=tests/framework/matrix-runner.mjs,tests/modules/crypto/vectors/smoke.json
- feature/dsl-idl-major: pending: crypto.ofsl.ts Botan 语义 + OpenFSN 命名 major 升级; type=code; files=ofsl/dsl/modules/crypto/crypto.ofsl.ts; tests=npm run check:compiler
- feature/noble-gap-algorithms: pending: Keccak/Argon2/25519/ML-KEM; type=code; files=ofsl/dsl/modules/crypto/crypto.ofsl.ts,cpp/core/crypto/botan; tests=tests/modules/crypto/vectors
- feature/matrix-baseline-lock: done: Botan 迁移后 smoke/attack 历史锚点 408/408 保持，add-only 能力扩展后的当前 matrix 为 450/450；文本 checksum 按 canonical LF 锁定; type=config; files=tests/modules/crypto/vectors/smoke.json,tests/modules/crypto/vectors/attack.json,tests/modules/crypto/botan-migration-baseline-checksums.json; tests=tests/framework/matrix-runner.mjs,tests/modules/crypto/vectors/smoke.json,tests/modules/crypto/vectors/attack.json,tests/crypto/checkBotanBaselineLock.mjs; commands=npm run test:matrix:crypto

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/botan-matrix-current: pass: add-only 能力扩展后 `npm run test:matrix:crypto` 450/450，canonical LF Botan checksum lock 通过；不替代跨平台正式 release gate; covers=policy/wire-byte-exact,policy/generator-all-targets-sync,policy/h5-same-sources; reviewed=Codex-main; datetime=2026-07-19T10:28:00+08:00
- test/rfc-0006-accepted: pass: 用户确认按 RFC-0006 推进，DecisionV1 状态更新为 accepted；后续代码迁移仍须按 0009 phase gate 执行; covers=policy/botan-sole-backend,policy/botan-supersede-mbedtls,policy/wire-byte-exact; reviewed=owner; datetime=2026-07-15T09:50:00+08:00
- test/rfc-0006-decision-docs: pass: RFC DecisionV1 已 accepted，允许启动 phase 0/1；不代表 Core 迁移完成; covers=policy/botan-sole-backend,policy/botan-supersede-mbedtls,policy/wire-byte-exact; reviewed=Codex; datetime=2026-07-15T09:50:00+08:00
- test/botan-migration-code: pass: `npm run build:wasm`、`node scripts/native/build-module-native.mjs --module crypto` 与 `npm run test:matrix:crypto` 通过；matrix 408/408，`crypto` Core 已无 mbedTLS include/link/call; covers=policy/botan-sole-backend,policy/wire-byte-exact; reviewed=Codex; datetime=2026-07-17T15:10:00+08:00
- test/rfc-0006-c-api-shim: pass: tests=tests/framework/matrix-runner.mjs,tests/modules/crypto/vectors/smoke.json；C API shim 由 matrix 证据覆盖; covers=policy/c-api-only-add,policy/c-api-no-exceptions; reviewed=Codex; datetime=2026-07-17T16:20:00+08:00
