---
id: ofsl-development-crypto-algorithm-gap-closure
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: crypto
version: "1.11"
datetime: "2026-07-17T15:10:00+08:00"
---

# title [crypto 算法缺口闭环执行卡]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本执行卡用于核对 `@openfsn/security` 相对 OFSL `crypto` 的底层算法缺口，并把后续补齐工作收束为 DSL-first、Botan 唯一后端（[RFC-0006](../../../rfc/RFC-0006-botan-unified-backend.md) accepted 后，`policy/mbedtls-single-backend` 由 RFC-0006 supersede，且仅要求 `crypto` Core 脱离 mbedTLS；`third_party/mbedtls` 保留为 `network` Native Provider 私有 TLS 依赖）、RFC 先行和跨语言验收的开发任务。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级开发索引 |
| `overview` | 背景、目标、范围与非目标 |
| `scope` | 当前 live checkout 算法事实与缺口 |
| `implementationPlan` | 分批补齐路线 |
| `timeline` | 批次优先级 |
| `risks` | 风险与阻断 |
| `featureList` | 可追踪交付面 |
| `structuredRules` | 执行硬约束 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](../../README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本卡存在是为了纠正旧口径：当前 OFSL 不再只覆盖 P0 原语，live checkout 已出现 RSA、EC、ECDSA、ECDH、ECIES 的 DSL / IDL / C API / Core / 测试入口；真正需要后续补齐或治理的是剩余算法缺口、Commons 桥接和 RFC / 路线图状态对齐。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

本卡以上级执行卡 [docs/crypto/plan/0005-commons-crypto-ofsl-replacement.md](../../../crypto/plan/0005-commons-crypto-ofsl-replacement.md) 为前置计划，并参考 [docs/crypto/plan/0007-ofsl-crypto-full-replacement-roadmap.md](../../../crypto/plan/0007-ofsl-crypto-full-replacement-roadmap.md)。`0007` 仍记录 Batch 1 为 RFC 0003 proposed / pending，但当前代码面已经出现 Batch 1 函数，因此后续必须先收口治理状态，不能直接宣称 release 完成。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL `crypto` 维护者、Commons `@openfsn/security` 维护者、审计者和后续实现代理。读者应从本文获得：哪些算法已由当前 checkout 证实存在、哪些仍缺、哪些必须先走 RFC 或明确 blocked。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本卡只覆盖 OFSL `crypto` 模块的底层算法能力补齐，不把 BIP39/BIP32、钱包地址、JWT、设备指纹、锁屏、SQLite blob、认证授权或密钥托管策略下沉到 OFSL Core。若某能力属于协议 / 钱包域 / 客户端编排，应留在 Commons TS 层，只调用 OFSL 基础原语。本批治理与状态修正仅写 OFSL 仓内文档，不修改 OpenFSN-Commons。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### liveCheckoutInventory [当前 checkout 盘点]

| 算法类别 | 当前 OFSL 状态 | 证据路径 |
|---|---|---|
| SHA-256 / SHA-384 / SHA-512、HMAC、HKDF、PBKDF2、AES-128/192/256 GCM/CBC、AES-CTR、AES-CCM、ChaCha20、Poly1305、ChaCha20-Poly1305、CSPRNG、恒时比较 | 已在 DSL / IDL / C API / SDK / Core / 持久化红绿向量出现；红绿向量按通用 matrix / registry 模板接入 | `ofsl/dsl/modules/crypto/crypto.ofsl.ts`、`ofsl/idl/crypto/crypto.json`、`cpp/c_api/ofsn_crypto.h`、`cpp/core/crypto/crypto_symmetric.cpp`、`ofsl/registry/modules.json`、`tests/modules/crypto/matrix.manifest.json`、`tests/modules/crypto/vectors/*.json` |
| RSA keygen、RSA-OAEP-SHA256、RSA PKCS#1 v1.5 sign/verify | 代码面已出现；治理面仍需对齐 RFC 0003 与 `0007` 状态 | `ofsl/dsl/modules/crypto/crypto.ofsl.ts`、`cpp/c_api/ofsn_crypto.h`、`cpp/core/crypto/crypto_core.cpp`、`tests/crypto/checkCryptoBatch1.mjs` |
| EC keygen、ECDSA、ECDH、ECIES（secp256k1 / P-256 / P-384） | 代码面已出现；治理面仍需对齐 RFC 0003 与 Commons 向量 | 同上 |
| MD5、SHA-1、SHA-224、RIPEMD-160、FIPS SHA3-224 / 256 / 384 / 512、Keccak | legacy hash 与 FIPS SHA3 已在 DSL / IDL / C API / Core / Native / WASM / matrix 测试入口出现；Keccak 未混入 FIPS SHA3 命名；**pending**（RFC-0006 Botan 后端 accepted 后 add-only 补齐） | `ofsl/dsl/modules/crypto/crypto.ofsl.ts`、`ofsl/idl/crypto/crypto.json`、`cpp/core/crypto/crypto_digest.cpp`、`tests/modules/crypto/vectors/smoke.json` |
| AES-192 GCM/CBC、AES-128/256 CTR、AES-128/256 CCM、CMAC-AES-128/256 | 已按 DSL-first add-only 补齐，并经 Generator 生成 C API / SDK；Windows Native 导出表已补同步防回归检查 | `ofsl/dsl/modules/crypto/crypto.ofsl.ts`、`cpp/core/crypto/crypto_symmetric.cpp`、`cpp/core/crypto/crypto_hmac.cpp`、`tests/crypto/native/exports.def`、`tests/crypto/check-crypto-mvp.mjs` |
| ChaCha20、Poly1305、ChaCha20-Poly1305 | 已按单一 `crypto` Core 后端补齐基础原语和 AEAD wrapper，并在 Botan 迁移后保持 Native / WASM / SDK matrix 绿；nonce / tag wire 格式以后续 SPEC/RFC 继续冻结 | `ofsl/dsl/modules/crypto/crypto.ofsl.ts`、`cpp/core/crypto/crypto_symmetric.cpp`、`ofsl/idl/crypto/crypto.json` |
| RSA PKCS#1 v1.5 encrypt/decrypt、RSA-PSS sign/verify、更多 Weierstrass 曲线 | 代码面已按现有 DER / wire 语义扩展；release 口径仍需跟 RFC 0003 / Commons 向量桥接同步，不得单独宣称 Commons 替换完成 | `cpp/core/crypto/crypto_asymmetric.cpp`、`tests/crypto/checkCryptoBatch1.mjs` |
| DHM / FFDH、Curve25519 / Curve448、HKDF extract/expand、PBKDF2-AES-CMAC | 当前未公开；FFDH / Montgomery 曲线需要新的契约建模或 RFC 裁定，HKDF extract/expand 与 PBKDF2-AES-CMAC 不是现有 payload 一参 wire 的直接 add-only 等价，本批暂不做 | 本卡边界判定 |
| Argon2id / scrypt / bcrypt | 当前未在 DSL / IDL / Core 公开面出现；Argon2id **pending**（RFC-0006 Botan 后端）；scrypt/bcrypt 仍不在本批 | `docs/rfc/RFC-0006-botan-unified-backend.md` |
| ML-KEM / ML-DSA / PQC 实算法 | ML-KEM-768 **pending**（RFC-0006）；ML-DSA 仍不在本批 | `docs/rfc/RFC-0006-botan-unified-backend.md` |
| BIP39 / BIP32 / 钱包派生 | 不应作为 OFSL Core 方法补齐 | 本卡边界判定 |

### sdkSurfaceInventory [SDK 命名与交付面盘点]

| 项 | 当前状态 | 证据路径 |
|---|---|---|
| SDK canonical surface | `crypto` 的 `sdkSurface` 为 `Crypto`；公开类名 / 文件名不得回退为 `OFSLCryptoSdk`、`CryptoSdk` 或其它带 `OFSL` 品牌前缀 / 通用 `Sdk` 后缀的旧名 | `ofsl/registry/modules.json`、`docs/architecture/SPEC-SDK.md` §13.5 |
| 已启用 SDK targets | 当前启用 `ts`、`cpp_sdk`、`node`、`php`、`java`、`python`；阶段闭环必须按已启用 target 核对，不得只写旧口径的 Node / WASM / C++ 三项 | `ofsl/registry/modules.json`、`ofsl/registry/sdk-targets.json` |
| 当前生成入口 | 当前生成入口对齐为 `Crypto.ts`、`Crypto.hpp` / `Crypto.cpp`、`Crypto.php`、`Crypto.java`、`Crypto.py`；包路径 / 命名空间承载 `ofsl` 与模块归属 | `dist/ts/crypto/Crypto.ts`、`dist/cpp_sdk/crypto/Crypto.hpp`、`dist/cpp_sdk/crypto/Crypto.cpp`、`dist/node/crypto/Crypto.ts`、`dist/php/crypto/Crypto.php`、`dist/java/crypto/Crypto.java`、`dist/python/crypto/Crypto.py` |

### allowedScopes [允许改动面]

| 路径 | 允许动作 |
|---|---|
| `docs/development/modules/crypto/crypto-algorithm-gap-closure.md` | 维护本执行卡 |
| `docs/crypto/plan/0007-ofsl-crypto-full-replacement-roadmap.md` | 后续同步 batch 状态，不在本卡自动修改 |
| `docs/rfc/0003-crypto-rsa-ec-batch1.md` | 后续由维护者审批 / 状态更新 |
| `ofsl/dsl/modules/crypto/crypto.ofsl.ts` | 后续算法 add-only 契约变更的唯一入口 |
| `cpp/core/crypto/` | 后续唯一手填算法实现层 |
| `tests/crypto/**` | 后续跨语言向量和 batch gate |
| `tests/modules/crypto/vectors/*.json` | 后续公开能力红绿向量唯一维护入口 |
| `ofsl/registry/modules.json` / `tests/modules/crypto/matrix.manifest.json` | matrix adapter / suite 注册与同步 |

### forbiddenScopes [禁止改动面]

| 路径 / 层级 | 禁止原因 |
|---|---|
| `ofsl/ir/**`、`ofsl/idl/**` | 只能由 Compiler / EmitIDLPass 产出，不得手改 |
| `dist/**` | 生成产物不得手工修补语义 |
| OFSL Core 中的钱包 / 客户端 / 认证策略 | 违反 P11，只能留 Commons / 上层业务 |
| 第二 crypto 后端或平台 `#if` 分叉 | 违反 H5 / P4；`crypto` Core 后端为同一份 vendored Botan（RFC-0006 accepted 后）；`policy/mbedtls-single-backend` 已 supersede；`third_party/mbedtls` 仅可作为 `network` Native Provider 私有 TLS 依赖 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### phase0-state-reconcile [阶段 0：状态对齐]

- [x] 核对 RFC 0003 当前是否仍为 `status: proposed`；若代码已实现但 RFC 未 approved，必须先升级治理记录或把代码状态写成“本地实现存在、发布阻塞”。
- [x] 同步 `docs/crypto/plan/0007-ofsl-crypto-full-replacement-roadmap.md` 的 Batch 1 状态，避免路线图继续写 pending 而代码面已存在。
- [x] 跑当前最小核对命令：`rg` 限定搜索 + `npm run ci`；若涉及 release 声明，再回到 `META-Acceptance.md`。

### phase1-batch1-rsa-ec-closure [阶段 1：RSA / EC / ECIES 闭环]

- [ ] 在 RFC 0003 approved 后，确认 RSA/EC/ECIES 的 DSL / IDL / C API / Core / 已启用 SDK targets（`ts` / `cpp_sdk` / `node` / `php` / `java` / `python`）产物一致。
- [ ] 核对各 SDK 入口继续使用 canonical `Crypto` surface（`Crypto.ts`、`Crypto.hpp` / `Crypto.cpp`、`Crypto.php`、`Crypto.java`、`Crypto.py`），禁止在文档、测试或桥接代码中恢复 `OFSLCryptoSdk` / `CryptoSdk` 旧名。
- [ ] 扩展或确认 `tests/crypto/checkCryptoBatch1.mjs`、C++ suite、WASM 向量覆盖 RSA keygen、OAEP、PKCS1v1.5、ECDSA、ECDH、ECIES。
- [ ] 在 Commons 侧冻结 PEM/DER、曲线 id、ECIES wire 和失败语义向量，再接入 OFSL bridge。

### phase2-hash-legacy-and-sha3 [阶段 2：MD5 与 SHA3 / Keccak]

- [x] 决定是否把 MD5 标记为 legacy-only；若进入 OFSL，必须在 DSL 注释和 Commons 文档中明确弱算法兼容用途。
- [x] 冻结 SHA3 / Keccak 命名和输出向量；不得把 Keccak 与 FIPS SHA3 混称。
- [x] 从 `.ofsl.ts` add-only 追加公开函数，经 Compiler / Generator 更新产物并补 Native / WASM / Node 向量。

### phase3-modern-curves-and-aead [阶段 3：现代曲线与 AEAD]

- [x] 按现有单 buffer payload 约定补齐 ChaCha20、Poly1305、ChaCha20-Poly1305，并在 Botan 迁移后经 Generator / Native / WASM / matrix 验收。
- [x] ChaCha20-Poly1305 已冻结 `uint32_be(nonceLen)||nonce || uint32_be(tagLen)||tag || ciphertext` 线格式，并纳入跨语言 matrix 红绿向量。
- [ ] Ed25519 / X25519：**pending**（RFC-0006 accepted 后 add-only）；Curve448 仍待单独 RFC；不得引入第二加密库或把资源 / 长期状态语义塞进单 buffer。
- [ ] 若后续调整 ChaCha20-Poly1305 wire 格式，必须先冻结 nonce / tag / AAD 编码，再按 AES-GCM 同级 gate 验收。

### phase4-blocked-families [阶段 4：阻断算法账本]

- [ ] Argon2id：**pending**（RFC-0006 Botan）；scrypt/bcrypt 仍不在本批。
- [ ] ML-KEM-768：**pending**（RFC-0006）；ML-DSA 仍不在本批；不得把 Commons 的 PQC 常量 / 容器写成 OFSL 实算法完成。
- [ ] BIP39 / BIP32 / 钱包派生：留 Commons / 钱包域 TS 层，不作为 OFSL Core 方法。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 交付物 |
|---|---|---|
| 0 | 状态对齐 | RFC 0003 / `0007` 与 live checkout 一致 |
| 1 | RSA / EC / ECIES 闭环 | Batch 1 tier-1 向量、Commons bridge、治理记录 |
| 2 | MD5 / SHA3 | legacy / SHA3 add-only 函数与跨语言向量 |
| 3 | 现代曲线与 AEAD | ChaCha20 / Poly1305 / ChaCha20-Poly1305 已完成；Ed25519 / X25519 / Curve25519 / Curve448 待 RFC |
| 4 | blocked 账本 | Argon2 / PQC / BIP 边界记录，不误报完成 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| 代码面已实现但 RFC / 路线图仍 pending | 发布口径失真 | 阶段 0 先对齐治理状态，再谈完成 |
| 把 BIP39/BIP32 当作底层算法补进 OFSL | 污染标准库边界 | 明确留 Commons / 钱包域 TS 层 |
| Argon2 / PQC 因后端缺失被硬凑实现 | 违反单一后端和安全审计边界 | RFC-0006 accepted 前保持 pending；accepted 前不得改 Core |
| MD5 弱算法未标注用途 | 安全误用 | 只能 legacy-only，并在文档和 API 注释明确 |
| 本地 Node smoke 被当作 release | 过早移除 WebCrypto/Noble 回退 | release 声明必须满足 `META-Acceptance.md` 证据包 |
| SDK 旧命名回流 | 生成产物、桥接代码或文档再次引用 `OFSLCryptoSdk` / `CryptoSdk`，导致消费者按错误入口集成 | 以 `modules.json.sdkSurface=Crypto` 与 SPEC-SDK §13.5 为准，所有路径核对 canonical `Crypto` surface |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/live-gap-inventory: done: 当前 checkout 算法能力与缺口已按限定路径盘点; type=doc; files=docs/development/modules/crypto/crypto-algorithm-gap-closure.md; tests=docs/development/modules/crypto/crypto-algorithm-gap-closure.md
- feature/sdk-surface-alignment: done: canonical `Crypto` surface 与已启用 targets 已写入执行卡; type=doc; files=docs/development/modules/crypto/crypto-algorithm-gap-closure.md; tests=ofsl/registry/modules.json,ofsl/registry/sdk-targets.json
- feature/symmetric-aead-public-vectors: done: AES-192/CTR/CCM/ChaCha/Poly1305 公开面与红绿向量已闭合; type=code; files=ofsl/dsl/modules/crypto/crypto.ofsl.ts,cpp/core/crypto/crypto_symmetric.cpp,tests/modules/crypto/vectors; tests=tests/framework/matrix-runner.mjs
- feature/batch1-governance-reconcile: partial: RFC 0003 仍 proposed，Commons 向量与 release gate 未放行; type=doc; files=docs/rfc/0003-crypto-rsa-ec-batch1.md,docs/crypto/plan/0007-ofsl-crypto-full-replacement-roadmap.md; tests=tests/crypto/checkCryptoBatch1.mjs
- feature/md5-sha3-closure: done: legacy hash 与 FIPS SHA3 add-only 扩展已完成，Keccak 仍不混称; type=code; files=ofsl/dsl/modules/crypto/crypto.ofsl.ts,cpp/core/crypto/crypto_digest.cpp,cpp/c_api/ofsn_crypto.h; tests=tests/modules/crypto/vectors/smoke.json
- feature/crypto-broad-primitive-closure: done: 既有 hash、MAC、symmetric、AEAD、RSA 与 EC 扩展已补齐并迁移到 Botan 后端; type=code; files=ofsl/dsl/modules/crypto/crypto.ofsl.ts,cpp/core/crypto,ofsl/ir/crypto/crypto.ir.json; tests=package.json
- feature/modern-curves-aead: partial: ChaCha20/Poly1305/ChaCha20-Poly1305 已完成，Montgomery 曲线仍待 RFC; type=code; files=ofsl/dsl/modules/crypto/crypto.ofsl.ts,cpp/core/crypto/crypto_symmetric.cpp; tests=tests/modules/crypto/vectors/smoke.json
- feature/blocked-password-pqc: pending: Argon2id 与 ML-KEM-768 待 RFC-0006 accepted 后 Botan 补齐；scrypt/bcrypt/ML-DSA 仍不在本批; type=doc; files=docs/development/modules/crypto/crypto-algorithm-gap-closure.md,docs/rfc/RFC-0006-botan-unified-backend.md; tests=docs/rfc/RFC-0006-botan-unified-backend.md

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/live-evidence-first: 判断算法是否缺失必须先核对 `.ofsl.ts`、IDL、C API、Core 和测试入口，禁止只按旧文档或记忆下结论; bind=feature/live-gap-inventory
- policy/sdk-canonical-surface: SDK 公开文件名 / 类名必须以 `modules.json.sdkSurface` 为准；`crypto` 当前为 `Crypto`，禁止在计划、测试、桥接或交付说明中恢复 `OFSLCryptoSdk`、`CryptoSdk` 或其它旧名; bind=feature/sdk-surface-alignment,feature/batch1-governance-reconcile
- policy/governance-before-release: RSA/EC/ECIES 等代码面存在但 RFC / 路线图未对齐时，只能声明“实现入口存在”，不得声明 release 完成; bind=feature/batch1-governance-reconcile
- policy/dsl-first-addonly: 新增算法必须从 `ofsl/dsl/modules/crypto/crypto.ofsl.ts` add-only 发起，经 Compiler / Generator 产出 IR、IDL、C API、SDK 和 WASM 清单; bind=feature/md5-sha3-closure,feature/modern-curves-aead
- policy/mbedtls-single-backend: **superseded by RFC-0006**（`policy/botan-sole-backend`）；历史条目保留仅供 audit 追溯，新改动 MUST NOT 再引用为有效约束; bind=feature/md5-sha3-closure,feature/crypto-broad-primitive-closure,feature/modern-curves-aead,feature/symmetric-aead-public-vectors
- policy/botan-backend-rfc-0006: RFC-0006 accepted 后 `crypto` Core MUST 仅走 vendored Botan，并不得 include/link/call mbedTLS；`third_party/mbedtls` 保留为 `network` Native Provider 私有 TLS 依赖，Mbed TLS 类型不得进入 `.ofsl.ts`/IDL/SDK 公共类型; bind=feature/blocked-password-pqc,feature/modern-curves-aead
- policy/persistent-red-green-vectors: 新增公开算法必须按 `docs/_tooling/plan/0004-module-capability-matrix-test-template.md` 补持久化 matrix 绿向量和失败红向量，并通过 `npm run test:matrix -- crypto` 的注册表驱动跨语言 matrix gate; bind=feature/symmetric-aead-public-vectors
- policy/ts-only-domain-boundary: BIP39/BIP32、钱包派生、JWT、客户端策略和密钥托管不进入 OFSL Core，只能留在 Commons / 业务层调用基础原语; bind=feature/live-gap-inventory
- policy/blocked-explicit: Argon2id / Ed25519 / X25519 / ML-KEM-768 / Keccak 在 DSL/IDL/Core/matrix 落地前 MUST 标记 pending（非 done）；scrypt/bcrypt/ML-DSA 仍 blocked; bind=feature/blocked-password-pqc,feature/modern-curves-aead
- policy/audit-baseline-isolated: 若 AIAudit 治理配置因 narrow allowlist 需要更新，必须单独作为纯治理 baseline 提交，不得混入业务代码或文档改动; bind=feature/md5-sha3-closure

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/botan-core-migration-matrix: pass: `npm run build:wasm`、`node scripts/native/build-module-native.mjs --module crypto` 与 `npm run test:matrix:crypto` 通过；matrix 408/408，`crypto` Core 已无 mbedTLS include/link/call; covers=policy/live-evidence-first,policy/botan-backend-rfc-0006,policy/persistent-red-green-vectors; reviewed=Codex; datetime=2026-07-17T15:10:00+08:00

### historicalAcceptance [历史验收]

- test/main-pipeline-runtime-risk-closure: pass: 已收敛恒时比较长度路径、AES-192-CBC 错误分类与 CSPRNG 注释漂移；`test:crypto`、`test:crypto-symmetric`、`test:crypto-wasm`、`test:matrix:crypto` 通过; covers=policy/live-evidence-first,policy/mbedtls-single-backend,policy/persistent-red-green-vectors; reviewed=Codex; datetime=2026-06-30T02:40:00+08:00
- test/mbedtls-broad-primitive-ci: pass: 新增原语已通过 matrix 276/276、`ci:fast` 与 `ci`；治理配置已隔离 baseline; covers=policy/live-evidence-first,policy/dsl-first-addonly,policy/mbedtls-single-backend; reviewed=Codex; datetime=2026-06-29T14:33:53+08:00
- test/ci-and-audit: pass: `npm run ci` 与 `npm run audit` 已通过，受保护治理配置已单独 baseline; covers=policy/live-evidence-first,policy/dsl-first-addonly,policy/mbedtls-single-backend,policy/audit-baseline-isolated; reviewed=Codex; datetime=2026-06-29T03:26:21+08:00
- test/md5-sha3-vectors: pass: MD5 legacy-only 与 FIPS SHA3-256/384/512 已补 Native / WASM / matrix 向量，`npm run test:matrix:crypto` 为 234/234 pass; covers=policy/dsl-first-addonly,policy/mbedtls-single-backend; reviewed=Codex; datetime=2026-06-29T03:26:21+08:00
- test/batch1-governance-sync: pass: RFC 0003 与 `0007` 已改写为“本地入口存在但 RFC proposed / Commons release gate 阻塞”，未宣称 release 完成; covers=policy/governance-before-release; reviewed=Codex; datetime=2026-06-29T03:26:21+08:00
- test/sdk-surface-doc-sync: pass: 已按 `modules.json.sdkSurface=Crypto`、已启用 targets 和当前 `dist/**/crypto/Crypto.*` 入口同步本文 SDK 命名口径; covers=policy/sdk-canonical-surface; reviewed=Codex; datetime=2026-06-29T00:00:00+08:00
- test/symmetric-aead-public-vectors: pass: 对称 / AEAD 公开面与红绿向量已闭合；matrix 408/408 与 `ci` 通过; covers=policy/dsl-first-addonly,policy/mbedtls-single-backend,policy/persistent-red-green-vectors; reviewed=Codex; datetime=2026-06-29T00:00:00+08:00
- test/live-gap-inventory-doc: pass: 已按限定路径确认 RSA/EC/ECIES 入口；Argon2/PQC/BIP 仍不得误报完成; covers=policy/live-evidence-first,policy/ts-only-domain-boundary,policy/blocked-explicit; reviewed=Codex; datetime=2026-06-28T00:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active；本卡已完成算法缺口文档化、阶段 0 状态对齐、阶段 2 legacy hash / FIPS SHA3 扩展，以及阶段 3 中可直接映射到现有 payload 模型的 AES-192-GCM/CBC、AES-CTR、AES-CCM、ChaCha20、Poly1305、ChaCha20-Poly1305；Batch 1 release 仍受 RFC 0003 proposed 与 Commons 向量桥接阻塞。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

继续推进 RFC 0003 审批、Commons RSA/EC 向量桥接、FFDH / Montgomery 曲线 / HKDF extract-expand 等需要新契约语义的后续 RFC；不得把本地入口存在误写成 release 完成。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已证实：P0、RSA/EC/ECIES、legacy hash、FIPS SHA3、AES-192 / CTR / CCM、CMAC、ChaCha20 / Poly1305 / ChaCha20-Poly1305 在当前代码面已有入口；`crypto` SDK canonical surface 已对齐为 `Crypto`，当前启用 `ts` / `cpp_sdk` / `node` / `php` / `java` / `python` 六条 target。本轮已重新运行 `npm run build:wasm`、`node scripts/native/build-module-native.mjs --module crypto` 与 `npm run test:matrix:crypto`，matrix 当前为 408/408 通过，`crypto` Core 已脱离 mbedTLS。仍未完成：RFC 0003 approval、Commons RSA/EC 桥接、Keccak/Argon2/25519/ML-KEM（后续按 0008/0009 执行）、FFDH / Curve448 / HKDF extract-expand / PBKDF2-AES-CMAC（需新契约或 RFC）、浏览器默认替代和 release 证据包。`policy/mbedtls-single-backend` 已由 RFC-0006 supersede；`third_party/mbedtls` 保留为 `network` Native Provider 私有 TLS 依赖，不属于 `crypto` Core 删除项。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.11 | 2026-07-17 | 记录 Botan Core 迁移与 matrix 408/408 验收；保留 Noble 缺口与 release 证据包为后续 pending。
- 1.10 | 2026-07-17 | 同步 RFC-0006 mbedTLS 边界：`crypto` Core 脱离 mbedTLS，`third_party/mbedtls` 保留为 `network` Native Provider 私有 TLS 依赖。
- 1.9 | 2026-07-07 | Argon2/PQC/25519/Keccak 从 blocked 改为 pending（RFC-0006）；注明 policy/mbedtls-single-backend 由 RFC-0006 supersede。
- 1.8 | 2026-06-30 | 记录主链路加固批次的 crypto runtime 风险闭合：恒时比较长度路径、AES-192-CBC 错误分类与 CSPRNG 注释漂移，并登记本轮 crypto / matrix 验收。
- 1.7 | 2026-06-29 | 合并公开对称 / AEAD 红绿 matrix 向量记录与 mbedTLS 广义原语闭合状态，统一后续验收口径。
- 1.6 | 2026-06-29 | 记录本轮 mbedTLS 可直接映射原语补齐：SHA-1/SHA-224/RIPEMD-160/SHA3-224、AES-192/CTR/CCM、CMAC、ChaCha20/Poly1305/ChaCha20-Poly1305、RSA PKCS#1 v1.5 encrypt/decrypt、RSA-PSS 与更多 Weierstrass 曲线；明确 FFDH / Montgomery 曲线 / HKDF extract-expand 等仍需 RFC 或契约建模。
- 1.5 | 2026-06-29 | 明确 mbedTLS 当前没有的算法本批暂不做，后续待专业算法库选型与 RFC 裁定后再处理。
- 1.4 | 2026-06-29 | 明确本批治理与状态修正仅写 OFSL 仓内文档，不修改 OpenFSN-Commons。
- 1.3 | 2026-06-29 | 收口 Keccak 边界：FIPS SHA3 完成不等于 Keccak 完成，公共 API / RFC 未裁定前不得自研或用内部实现补齐。
- 1.2 | 2026-06-29 | 完成阶段 0 治理状态对齐与阶段 2 MD5 legacy-only / FIPS SHA3 add-only 实现，记录 CI / audit 验收结果。
- 1.1 | 2026-06-29 | 对齐 SDK 改名后的 canonical `Crypto` surface，补充已启用 SDK targets 与旧名回流防线。
- 1.0 | 2026-06-28 | 新增算法缺口闭环执行卡，记录 live checkout 事实、剩余缺口、治理阻断和补齐批次。
