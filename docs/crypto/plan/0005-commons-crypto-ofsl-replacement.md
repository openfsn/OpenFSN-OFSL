---
id: ofsl-development-crypto-commons-crypto-ofsl-replacement
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: crypto
version: "1.18"
datetime: "2026-08-18T16:10:53+08:00"
---

# title [Commons Crypto 基础算法补齐与 OFSL 替代执行卡]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本执行卡定义 `OpenFSN-Commons/packages/security/src/Crypto` 先补齐基础算法、再由 OFSL `crypto` 模块逐步替代的可执行路线；它是开发执行计划，不是架构 SSOT，不替代 `docs/architecture/*`。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级开发文档 |
| `overview` | 背景、目标读者、范围与非目标 |
| `scope` | 涉及仓库、文件范围和只读调研事实 |
| `implementationPlan` | Commons 补齐、向量固化、OFSL 替代和验收步骤 |
| `timeline` | 分阶段里程碑和交付物 |
| `risks` | 风险、阻断条件和缓解方式 |
| `featureList` | 可追踪交付面 |
| `structuredRules` | 执行硬约束 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前阶段、目标和进度 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/architecture/OFSL-Architecture.md](../../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本卡用于把 `OpenFSN-Commons` 的 `@openfsn/security` 加密能力整理成可执行迁移路线：先在 Commons 中完成当前生态需要的基础算法和兼容测试，再把可进入 OFSL 的基础能力按 `crypto` 模块 add-only 方式迁入 OFSL，最终由 Commons 适配层调用 OFSL SDK。本卡同时维护“完整通用加密库”的算法白名单，明确哪些能力进入 OFSL、哪些能力留在 TS 封装层。

此前尝试把某外部加密库作为 OFSL `crypto` 的默认后端推进，但该依赖、仓内源码和当前态接线曾在中途回退清理。当前经 RFC-0006 accepted，OFSL `crypto` C++ Core 的**单一后端定为 vendored Botan**：同一份 `cpp/core/crypto/` 统一封装 Botan，编译进 Native 与 WASM 双轨，**不再按平台分叉（删除原 BCrypt / 自写软件两套实现）**，满足 H5 / P4「禁两套实现、禁各端实现」。`libsodium`、`mbedTLS` 与系统原语仅为参照候选，若要替换或并存须走 RFC。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

只读调研确认，目标目录 `<OpenFSN-Commons>/packages/security/src/Crypto` 当前包含 57 个文件，覆盖 `Hash`、`Kdf`、`Symmetric`、`Asymmetric`、`EllipticCurve`、`KeyGeneration`、`PQC`、`Client` 与 `Utils`。Commons 工作区当前存在未提交改动：`packages/security/package.json` 已加入 `@openfsn/ofsl-crypto-node`，并有未跟踪的 `Symmetric/*Ofsl.ts`、`ofslNativeBridge.ts`、`ofslInterop.spec.ts` 和 `packages/security/AGENTS.md`。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL `crypto` 模块维护者、Commons `@openfsn/security` 维护者、审计者和后续实现代理；阅读目标是确认哪些能力先留在 Commons 补齐，哪些能力可以进入 OFSL，哪些能力必须作为业务 / 客户端编排保留在 Commons。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本卡覆盖方案和验收路线，不直接修改 Commons 代码；Commons 的实现计划必须在 Commons 仓库按其 `AGENTS.md` 文档先行规则另建受管文档后执行。OFSL 侧只允许在 `crypto` 白名单模块内 add-only 扩展基础能力；不得新增白名单外模块，不得把客户端业务编排、设备指纹、锁屏流程、SQLite blob 策略、密钥托管或认证授权写进 OFSL Core。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

本节列出本卡直接维护的 OFSL 文件、后续 Commons 实施范围与只读盘点事实；外部仓库路径仅作为后续执行边界，不作为本仓已完成交付物。

### touchedScopes [文件边界]

| 范围 | 路径 | 动作 | 边界 |
|---|---|---|---|
| OFSL 执行卡 | `docs/crypto/plan/0005-commons-crypto-ofsl-replacement.md` | 新增 | 只记录计划、边界和验收命令 |
| OFSL 总览卡 | `docs/crypto/plan/0003-crypto-overview.md` | 更新索引 | 不宣称替代已完成 |
| Commons 目标目录 | `<OpenFSN-Commons>/packages/security/src/Crypto` | 后续实现范围 | 当前只读调研；写入需在 Commons 仓库另建计划并遵守其门禁 |
| OFSL 契约面 | `ofsl/dsl/modules/crypto/crypto.ofsl.ts` | 后续 add-only 扩展 | 不绕过 DSL 手改 IR / IDL |
| OFSL Core | `cpp/core/crypto/` | 后续唯一手填实现 | 不写业务编排，不分叉 Native / WASM 两套实现 |
| OFSL SDK / 交付 | `dist/`、`cpp/c_api/`、`packages/ofsl-runtime/`、`scripts/sdk/` | 后续生成与打包 | Generator 产物不得手改语义 |

### currentInventory [当前算法盘点]

| 类别 | Commons 当前文件 / API | OFSL 替代等级 | 决策 |
|---|---|---|---|
| Hash | `Hash/MD5.ts`、`Hash/SHA256.ts`、`Hash/SHA512.ts` | P0 | 先在 Commons 固化 RFC / NIST 向量；`SHA384` 缺公共类，`SHA3` 当前只在 `KeyGenerator.generateEthereumAddress` 内部使用，未形成公开类 |
| HMAC / HKDF | PBKDF2 内部 HMAC、`deviceKey.ts` / `LockHashPrf.ts` / `ECIESCrypto` 内部 HKDF | P0 | 当前没有独立公开 `HMAC` / `HKDF` API；按通用加密库第一批基础原语补齐后再进入 OFSL |
| KDF | `Kdf/Pbkdf2.ts`、`Kdf/Argon2.ts`、`PasswordHashCrypto.ts` | P0 / P2 | PBKDF2-HMAC-SHA256/512 属 P0；Argon2 需评估 C++ 依赖、内存成本和 WASM 体积后单独执行 |
| Symmetric | `Symmetric/AES256GCM.ts`、`AES256CBC.ts`、当前未跟踪 `*Ofsl.ts` bridge | P0 | OFSL 已有 AES-256-GCM / CBC 线格式能力；`Core/SymmetricCrypto.ts` 还支持 AES-128 与派生能力，但缺少 `Crypto/Symmetric/AES128*` 包装 |
| Asymmetric | `Asymmetric/RSA.ts` | P1 | RSA-OAEP / RSA-PSS / RSASSA 可作为 P1 候选进入 OFSL，但密钥格式、PEM/DER、失败语义需先冻结向量 |
| Elliptic / ECIES | `EllipticCurve/*`、`KeyGeneration/ECKeyGenerator.ts` | P2 | `Secp256k1` 已有实现；`Secp256r1`、`Secp384r1` 当前仅占位，OFSL 迁移前需明确 ECIES 容器格式和依赖库策略 |
| Random | `Utils/Random.ts`、设备盐相关工具 | P0 | 随机字节源在 OFSL 必须走 `ofsn_random_bytes`；设备盐管理保留 Commons |
| Encoding / 格式 | `Utils/Base64.ts`、`PQC/CiphertextRecord.ts` | Commons-first | 通用 Base64 可留 Commons；OFSL 只承载跨 ABI bytes / UTF-8 JSON 规则 |
| PQC | `PQC/algorithmConstants.ts`、`CiphertextRecord.ts` | 延后 / RFC | 当前主要是常量和容器；真实 ML-KEM / ML-DSA 进入 OFSL 需 RFC 与依赖安全评估 |
| Client 编排 | `Client/*`、`DeviceFingerprint.ts`、`SqliteAesGcmBlobCipher.ts` | 不迁 OFSL Core | 属客户端 / 存储策略编排，只能调用 OFSL 或 Commons 基础原语 |
| Core 占位 | `Core/ECDSACrypto.ts`、`Core/JWTCrypto.ts` | Commons-first | 当前是占位未实现；不得把占位能力当成已完成基础算法或 OFSL 可替代对象 |

### universalCryptoLibraryMatrix [通用加密库白名单总则]

本矩阵回答“作为通用加密库还缺哪些算法”。P0 优先进入 OFSL；P1 先在 Commons 冻结格式与向量；P2 另建执行卡或 RFC；TS-only 留在 Commons 封装层。

### builtinCryptoBackendDecision [内置后端决策]

| 项 | 决策 | 论证 | 验收边界 |
|---|---|---|---|
| 默认内置后端 | **vendored Botan（RFC-0006 accepted）** | 单一 C++ Core 同源编译 Native + WASM，避免 WebCrypto、Node `crypto`、Noble 或平台 API 回退；公开契约仍由 DSL / IR / IDL / Generator 决定 | 本轮 Keccak-256 已按 DSL-first 进入 Botan Core，并通过 `test:crypto-wasm`、`test:crypto-native`、`test:crypto`；其余新增能力不得跳过契约冻结 |
| `mbedTLS` 地位 | 历史候选 / 非当前后端 | 当前实现已收敛为 vendored Botan；如要切换到 `mbedTLS`，必须重新证明 Native / WASM 双轨、算法覆盖、错误语义和 SDK 影响 | 不得在未获 RFC 的情况下与 Botan 并存为第二后端 |
| `libsodium` 地位 | 现代原语候选参照 | API 简洁且适合 Ed25519 / X25519 / secretstream 等现代原语，但不覆盖完整通用 crypto / legacy / 格式层 | 若用于特定能力须证明不会与其它候选造成语义分叉 |
| `Botan` 地位 | 广覆盖 C++ 候选参照 | 算法面广且 C++ 化，但体量、集成复杂度和 WASM / 包体成本需额外评估 | 如进入候选收敛，需单独记录构建成本与 SDK 影响 |
| 封装边界 | 底层后端类型、provider、error queue 和上下文不得泄露到 DSL / IDL / C API / SDK | H1 / P3 / P4 要求公开契约与稳定 ABI 不受底层库细节污染 | 任何候选后端都只能落在 C++ Core 内部封装与构建脚本；公开面仍由 DSL / IDL / Generator 决定 |

### universalP0Primitives [P0 第一批基础原语]

| 算法 / 能力 | 当前状态 | 落点 |
|---|---|---|
| CSPRNG：`randomBytes` / `randomFill` | Commons 有 `Random`；OFSL 仅有 runtime `ofsn_random_bytes`，`crypto.ofsl.ts` 未公开 | OFSL |
| Hash：`SHA-256` / `SHA-384` / `SHA-512` | Commons 有 `SHA256` / `SHA512`，缺 `SHA384` 公共类；OFSL 无 hash API | OFSL |
| MAC：`HMAC-SHA256` / `HMAC-SHA512` | adapter 有 `hmacSha256`，Commons Crypto 无独立公共 API；OFSL 无 | OFSL |
| KDF：`HKDF-SHA256` / `HKDF-SHA512` | Commons 内部使用 HKDF，缺独立公共 API；OFSL 无 | OFSL |
| KDF：`PBKDF2-HMAC-SHA256` / `PBKDF2-HMAC-SHA512` | Commons 有 PBKDF2-SHA256，缺 SHA512 变体；OFSL 无 | OFSL |
| Symmetric：`AES-128-GCM` / `AES-256-GCM` / `AES-128-CBC` / `AES-256-CBC` | `Core/SymmetricCrypto` 支持 AES-128/256；`Crypto/Symmetric` 只有 AES-256 包装；OFSL 仅有 AES-256 | Commons + OFSL |
| Constant-time：`constantTimeEqual(bytes)` | Commons `secureCompare` 是字符串层；OFSL 无 bytes 版 | Commons + OFSL |

### universalP1Primitives [P1 标准非对称与曲线能力]

| 算法 / 能力 | 当前状态 | 落点 |
|---|---|---|
| RSA：`RSA-OAEP-SHA256` / `RSA-PSS-SHA256` / `RSASSA-PKCS1-v1_5-SHA256` | Commons 有 OAEP 与 PKCS1v1.5；缺 PSS；OFSL 无 | Commons-first |
| ECDSA：`secp256k1` / `P-256` / `P-384` | secp256k1 部分可用；`ECDSACrypto`、`Secp256r1`、`Secp384r1` 是占位 | Commons-first |
| ECDH / X25519 | adapter 有 `x25519`，Commons Crypto 无公共 API；OFSL 无 | OFSL 候选 |
| Ed25519 | adapter 有 `ed25519`，Commons Crypto 无公共 API；OFSL 无 | OFSL 候选 |
| Key format：raw / JWK / PEM / DER / SPKI / PKCS8 | RSA 内部有 PEM/DER helper，缺统一公共层 | Commons TS |

### universalP2Primitives [P2 扩展能力]

| 算法 / 能力 | 当前状态 | 落点 |
|---|---|---|
| Password hashing：`Argon2id` / `scrypt` / `bcrypt` | Commons 有 Argon2id；缺 `scrypt` / `bcrypt`；OFSL 无 | Commons-first |
| AEAD 扩展：`ChaCha20-Poly1305` / `XChaCha20-Poly1305` | 当前无 Commons Crypto 公共 API；OFSL 无 | OFSL 候选 |
| AES 扩展：`AES-CTR` / `AES-CCM` / `AES-KW` / `AES-KWP` | 当前无公共 API | Commons-first |
| Streaming：Hash / HMAC / cipher context | 当前主要是一次性 buffer API | OFSL resource |
| PQC：`ML-KEM` / `ML-DSA` | adapter 有 `mlKem768`，security 主要是常量 / 容器 | RFC |

### universalTsOnlyLayer [TS-only 组合层]

| 能力 | 当前状态 | 判定 |
|---|---|---|
| JWT / JWS / JWE | `JWTCrypto` 是占位 | 协议组合，不进 OFSL Core |
| BIP39 / BIP32 / Ethereum address | `KeyGenerator` 已用 adapter 实现 | 钱包域逻辑，不进 OFSL Core |
| ECIES 容器、设备指纹、锁屏、SQLite blob、密钥托管、认证授权 | Commons 有相关客户端编排 | 只允许调用基础原语，不下沉为 OFSL Core 方法 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### phase0-current-state-lock [阶段 0：现状锁定]

- [x] 在 Commons 仓库建立受管计划文档，记录本卡路径、当前 dirty state、算法清单和禁止跨目录回滚边界（`OpenFSN-Commons/docs/root/plan/0007-security-ofsl-native-bridge.md`）。
- [ ] 在 Commons 执行只读盘点命令，生成算法 / 导出 / 测试矩阵：`rg --files packages/security/src/Crypto`、`rg -n "^export "`、`rg -n "describe\\(|it\\("`。
- [ ] 冻结当前公共 API 清单：`Crypto.ts` 聚合类、各子目录导出类 / 函数、`package.json` exports 和现有深路径引用。
- [ ] 判定当前未提交 OFSL bridge 文件是否保留；保留时必须纳入 Commons 计划和测试，丢弃时必须由用户明确批准。

### phase1-commons-baseline-completion [阶段 1：Commons 基础算法与删除前向量锁定]

- [ ] 为 Hash 补齐明确测试向量：MD5 `abc` / 空串、SHA-256 / SHA-512 NIST 向量、salt 组合行为、错误输入行为。
- [ ] 为 KDF 补齐 PBKDF2-HMAC-SHA256 RFC 向量、迭代次数边界与 `dkLen` 边界；Argon2id 固化权威确定性向量和内存参数档位，作为 OFSL 双轨验收输入，不保留 WebCrypto 或 `@noble/hashes` fallback。
- [ ] 为 Symmetric 固化 AES-256-GCM / CBC 线格式：GCM `Base64(IV12 || ciphertext || tag16)`，CBC `Base64(IV16 || ciphertext(PKCS#7))`；用固定 IV fixture 测试跨实现解密。
- [ ] 按 `universalCryptoLibraryMatrix` P0 补齐 Commons 公共 API：CSPRNG、SHA-384、HMAC-SHA256/512、HKDF-SHA256/512、PBKDF2-SHA512、AES-128 包装、bytes 级 `constantTimeEqual`。
- [ ] 明确 AES-128 是否属于本轮基础算法范围；若属于，补 `Crypto/Symmetric/AES128CBC.ts` / `AES128GCM.ts` 包装与测试，若不属于，写入 Commons 计划的非目标。
- [ ] 为 RSA 固化 key pair、RSASSA-PKCS1-v1_5 + SHA-256、RSA-OAEP SHA-256、无效 Base64 / PEM / 签名失败语义。
- [ ] 为 EC / ECIES 固化 secp256k1、secp256r1、secp384r1 的 key generation、encrypt/decrypt、sign/verify、曲线不支持错误。
- [ ] 将 `Secp256r1`、`Secp384r1`、`Core/ECDSACrypto.ts`、`Core/JWTCrypto.ts` 从占位状态显式处理：实现、移出基础算法范围或标记 blocked 三选一，不允许继续伪装为完成。
- [ ] 补齐 HMAC-SHA256 / HMAC-SHA512 和 HKDF-SHA256，作为 Commons 基础算法缺口；是否进入 OFSL 另按阶段 3 add-only 处理。
- [ ] 明确 PQC 只做常量 / 容器，真实 ML-KEM / ML-DSA 不纳入本轮完成定义，避免把未实现算法写成完成。

### phase2-commons-adapter-boundary [阶段 2：Commons 适配层严格收口]

- [x] 建立 `packages/security/src/Crypto/*` 内部统一适配口：业务入口只依赖 `@openfsn/security` 自身类，不直接散落调用 WebCrypto、`@noble/*` 或 OFSL SDK（`ofslSharedBridge.ts` / `ofslNativeBridge.ts`）。
- [ ] 删除 Commons 中已迁 OFSL 能力的 WebCrypto、Node `crypto`、`@noble/*` 和手写算法路径；`@openfsn/ofsl-*` 不可加载、方法缺失或执行失败时返回稳定错误，不产生替代结果。
- [x] 收口 OFSL bridge 文件：`ofslNativeBridge.ts`、`ofslSharedBridge.ts`、`ofslInterop.spec.ts` 等与 `SymmetricCrypto`、AES256 包装一致后接入（独立 `*Ofsl.ts` 包装类已合并进桥接层）。
- [ ] 浏览器仅在 OFSL TS/WASM 浏览器交付面通过真实打包、权威向量和 browser matrix 后开放对应能力；在此之前显式 unavailable，不以 WebCrypto 维持旧行为。
- [ ] `Client/*` 只允许调用基础原语，不允许把锁屏、设备、SQLite blob 等策略下沉为 OFSL Core 方法。

### phase3-ofsl-contract-expansion [阶段 3：OFSL crypto add-only 扩展]

- [x] 在 OFSL 仓内建立 vendored Botan 单一后端的 Native / WASM 构建接入；crypto Core 的真实算法仅在该统一实现内落地。
- [ ] C++ Core 通过受控后端封装实现基础原语；底层库类型、错误码、provider 和上下文不得泄露到 `.ofsl.ts`、IR / IDL、C API 头、SDK 公开类型或错误契约。
- [x] 以 `crypto.ofsl.ts` 为唯一书写面 add-only 追加 P0 基础原语（CSPRNG、SHA-256/384/512、HMAC、HKDF、PBKDF2、AES-128-GCM/CBC、恒时比较，共 15 方法，复合输入用大端 uint32 长度前缀打包）；经 Compiler/Generator 直出 IR/IDL/C API/SDK/WASM，未手改 `ofsl/ir/**` 或 `ofsl/idl/**`。
- [ ] P1 非对称 / 曲线能力进入 OFSL 前，必须先在 Commons 冻结向量、key 格式、候选后端映射、错误语义和依赖策略；不得与 P0 批次混入同一验收口径。
- [ ] P2 streaming / ChaCha20-Poly1305 等能力保持独立执行卡；涉及 resource 或 RFC 的能力不得用普通 bytes 函数绕过生命周期治理。
- [x] 每个新增函数定义 `@ofsl.requires crypto.<action>`；非法 payload 走 `std::invalid_argument` → 全局 `OFSN_ERR_INVALID_ARG`（与现有 AES 短密钥处理一致），未新增模块本地错误码。
- [x] 复合结果用 `bytes` 线格式（大端 uint32 长度前缀）；跨 ABI 走生成胶水 `out_buf/out_cap/out_len` 两阶段拷贝，Core 只返回 `std::vector`。
- [x] C++ Core 只实现基础算法，未含密码策略 / 认证 / 设备指纹 / 密钥托管 / 业务授权。
- [x] Native 与 WASM 同一份 `cpp/core/crypto/crypto_core.cpp` 统一调用 vendored Botan，无平台分叉、无两套实现（H5 / P4）；输出与标准向量逐字节一致。

### phase3b-commons-required-capabilities [阶段 3b：Commons 严格 OFSL 所需能力]

- [ ] 仅从 `ofsl/dsl/modules/crypto/crypto.ofsl.ts` add-only 声明 Argon2id、Keccak-256、Ed25519、X25519、ML-KEM-768；生成 IR / IDL / C API / SDK，不手改派生产物。
- [ ] 将五项能力实现为同一 Botan Core 的 Native / WASM 双轨，并逐项补权威向量、负例、错误语义和跨 target matrix；任一 target 缺失即不允许 Commons 宣称可用。
- [ ] 在 Commons 删除对应依赖和回退路径后，以 Node Native、TS/WASM、C++ Core 三条 OFSL 路径验证；缺 addon、缺 WASM、缺导出或运行错误均 fail-closed。
- [ ] BIP32 / BIP39 保持 blocked：先完成能力归属与 RFC 决策；决策前禁止添加 DSL、C API、Core、SDK、依赖或伪实现。

### phase4-ofsl-parity-and-cutover [阶段 4：OFSL 严格替代验收]

- [ ] 用同一组权威 fixture 在 OFSL C++ Core、Node N-API 和 TS/WASM 路径跑一致性测试；不得再把 WebCrypto 或第三方库结果当作运行时对照或兼容路径。
- [ ] Commons `@openfsn/security` 移除 `{ useOfsl: false }` 等后端选择开关；Node Native 与浏览器 WASM 的缺失、导入失败和方法失败均必须 fail-closed。
- [ ] 只有当同仓内执行 `pnpm run ci:security-ofsl`（生态根）或 Commons `pnpm test` 与 OFSL `npm run ci` 均通过，才允许声明“可由 OFSL 替代当前基础算法”（生态 `ci:security-ofsl` 108 用例 + OFSL matrix 150/150 已绿，全量 release gate 未完成）。
- [ ] 发布级替代声明必须额外包含 `audit_report`、`artifact_manifest`、baseline diff 和跨平台矩阵；本地互通 smoke 不等于 release 完成。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| 0 | 锁定 Commons 现状与 dirty state | 第 1 个实施批次 | Commons 受管计划、算法清单、API 清单 |
| 1 | Commons 基础算法补齐和向量固化 | 第 1-2 个实施批次 | Hash / KDF / Symmetric / RSA / EC 测试向量与缺口实现 |
| 2 | Commons 适配层边界收口 | 第 2 个实施批次 | 统一 bridge、OFSL 可用性探测、skip / fallback 策略 |
| 3 | OFSL `crypto` 后端选型与 P0 add-only 扩展 | 第 3-4 个实施批次 | 候选后端的 Native static/shared/WASM 构建证据，以及 CSPRNG / SHA-2 / HMAC / HKDF / PBKDF2 / AES-128 / constant-time 的 DSL / IR / IDL / C API / Core / SDK / WASM 产物 |
| 4 | Commons 切换到 OFSL 替代路径 | 第 5 个实施批次 | 跨实现 fixture、双仓 CI、AIAudit、替代验收记录 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| Commons 当前已有未提交 OFSL bridge 文件 | 覆盖或误判他人改动 | 先在 Commons 计划中锁定 dirty state；主代理不回滚、不重写未授权文件 |
| “全部基础算法”范围过大 | 容易把 PQC、客户端策略、业务流程混进 OFSL | 本卡按基础原语 / 适配层 / 业务编排分层；PQC 真实算法单独 RFC |
| WebCrypto、Node crypto、Noble 与 OFSL 输出格式不一致 | 替代后破坏兼容数据 | 先用固定向量和线格式测试锁定行为，再迁 OFSL |
| 后端候选仍未收敛 | 只写文档会被误读为已经确定实现路线 | 在 accepted RFC / 执行卡闭合前，只允许记录候选与验收边界，不得宣称默认后端 |
| 候选后端版本 / provider / 包体矩阵漂移 | 不同库或版本导致算法可用性、错误语义和包体差异 | 选型后必须固定版本、记录构建选项、锁定 provider / feature 开关并把缺失算法写成 fail-fast |
| Argon2 / EC / RSA 在 C++ / WASM 中依赖复杂 | 体积、许可证、构建矩阵风险 | 分批迁移；PBKDF2 / HMAC / Hash 优先，Argon2 / EC / RSA 按候选后端覆盖与 WASM 成本单独验收 |
| 本地 smoke 被误写成 release 完成 | 发布风险 | 本卡明确本地 gate 与 release gate 分层，发布需 `META-Acceptance` 证据包 |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### currentFeatures [当前功能]

- feature/commons-crypto-inventory: partial: Commons 0007 已建，完整算法矩阵待补; type=doc; files=docs/crypto/plan/0005-commons-crypto-ofsl-replacement.md; tests=docs/crypto/plan/0005-commons-crypto-ofsl-replacement.md
- feature/commons-ofsl-native-bridge: done: Node OFSL Native 桥接已验收; type=doc; files=docs/crypto/plan/0005-commons-crypto-ofsl-replacement.md; tests=docs/crypto/plan/0005-commons-crypto-ofsl-replacement.md
- feature/universal-crypto-matrix: done: P0/P1/P2/TS-only 白名单已固定; type=doc; files=docs/crypto/plan/0005-commons-crypto-ofsl-replacement.md; tests=docs/crypto/plan/0005-commons-crypto-ofsl-replacement.md
- feature/ofsl-openssl-backend-decision: done: RFC-0006 已接受 vendored Botan 单一 Core 双轨; type=doc; files=docs/crypto/plan/0009-botan-migration-execution-card.md; tests=docs/crypto/plan/0009-botan-migration-execution-card.md
- feature/commons-baseline-algorithms: pending: 补齐 Commons Hash/KDF/Symmetric/RSA/EC 基础算法向量、缺口和错误语义; type=doc; files=docs/crypto/plan/0005-commons-crypto-ofsl-replacement.md; tests=docs/crypto/plan/0005-commons-crypto-ofsl-replacement.md
- feature/ofsl-crypto-addonly: done: P0 基础原语已 add-only 落地，当前由 Botan 单一 Core 双轨提供；v0.9 binary wave 的 crypto helper 已统一复用现有 Binary Core，未新增第二 Core 或 ABI; type=code; files=ofsl/dsl/modules/crypto/crypto.ofsl.ts,cpp/core/crypto; tests=tests/crypto/check-crypto-wasm.mjs,tests/crypto/check-crypto-native.mjs
- feature/ofstd-binary-helper-reuse: done: v0.9 binary wave 的 crypto helper 已统一复用现有参数化 Binary Core，保留协议字节序并删除重复 helper; type=code; files=cpp/core/ofstd/ofstd_binary.h,cpp/core/crypto,tests/ofstd/migration/check-binary-helpers.mjs; tests=tests/ofstd/migration/check-binary-helpers.mjs,tests/ofstd/native/binary_core_test.cpp
- feature/cutover-parity: partial: Node tier-1 互操作 spec 已通过，浏览器 WASM 默认路径与 release 证据包未完成; type=doc; files=docs/crypto/plan/0005-commons-crypto-ofsl-replacement.md; tests=docs/crypto/plan/0005-commons-crypto-ofsl-replacement.md
- feature/commons-required-five-capabilities: partial: Keccak-256、Argon2id、Ed25519、X25519 已按 DSL-first / Botan Core / Native+WASM / matrix 向量闭合；ML-KEM-768 仍 RFC blocked; type=code; files=ofsl/dsl/modules/crypto/crypto.ofsl.ts,cpp/core/crypto,generator/templates; tests=tests/crypto/check-crypto-wasm.mjs,tests/crypto/check-crypto-native.mjs,tests/modules/crypto
- feature/ofsl-crypto-botan-hardening: done: `encrypt` / `decrypt` 已移除 `OFSLMOCK1`，收敛为 AES-256-GCM payload 别名；Java/PHP/Python SDK 增加 null / buffer retry 健壮性；浏览器 smoke 改为真实 crypto API; type=code; files=cpp/core/crypto/crypto_core.cpp,ofsl/dsl/modules/crypto/crypto.ofsl.ts,generator/templates,tests/modules/crypto; tests=tests/crypto/check-crypto-mvp.mjs,tests/crypto/check-crypto-native.mjs,tests/modules/crypto
- feature/bip32-bip39-ownership: blocked: BIP32 / BIP39 等待 ownership / RFC; type=doc; files=docs/crypto/plan/0005-commons-crypto-ofsl-replacement.md; tests=docs/crypto/plan/0005-commons-crypto-ofsl-replacement.md

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### currentRules [当前规则]

- policy/no-cross-repo-write-without-plan: Commons 代码改动必须先在 Commons 仓库创建受管计划并遵守其 `AGENTS.md`，本 OFSL 执行卡不得替代 Commons 代码计划; bind=feature/commons-crypto-inventory,feature/commons-baseline-algorithms
- policy/universal-primitive-scope: 通用加密库范围按 P0/P1/P2/TS-only 分层执行，P0 可作为第一批 OFSL add-only，业务协议和钱包域能力只能留 TS 封装; bind=feature/universal-crypto-matrix,feature/ofsl-crypto-addonly
- policy/backend-selection-mbedtls: OFSL `crypto` C++ Core 当前单一后端为 RFC-0006 accepted 的 vendored Botan；同一份源码编译 Native + WASM，禁按平台 / 宿主分叉成两套实现；系统原语或另一密码后端不得作为并存替代路径; bind=feature/ofsl-openssl-backend-decision,feature/ofsl-crypto-addonly,feature/commons-required-five-capabilities
- policy/no-backend-type-leak: 任一候选后端都只能封装在 C++ Core 内部和构建层，禁止底层库类型、错误码、provider 或上下文泄露到 DSL / IDL / C API / SDK; bind=feature/ofsl-openssl-backend-decision,feature/ofsl-crypto-addonly
- policy/ofsl-dsl-first: OFSL 替代能力必须从 `ofsl/dsl/modules/crypto/crypto.ofsl.ts` add-only 发起，禁止手改 IR / IDL 或从 SDK / Core 倒推契约; bind=feature/ofsl-crypto-addonly
- policy/no-mock-encrypt-decrypt: `encrypt` / `decrypt` 不得保留 `OFSLMOCK1`、XOR 或其它伪加密语义；保留旧公开方法名时必须绑定到真实 Botan Core 算法和跨 target 向量; bind=feature/ofsl-crypto-botan-hardening,feature/ofsl-crypto-addonly
- policy/core-only-basic-primitives: OFSL C++ Core 只承载基础算法和资源管理，不承载设备、锁屏、SQLite、用户认证、业务授权或密钥托管策略; bind=feature/ofsl-crypto-addonly,feature/cutover-parity
- policy/ofstd-binary-helper-single-core: `crypto` helper MUST 复用现有参数化 Binary Core，禁止新增第二套 binary Core、C ABI 或生成链，协议字节必须由 golden/negative 向量复核; bind=feature/ofstd-binary-helper-reuse
- policy/parity-before-cutover: Commons 已切入 OFSL 的能力必须删除 WebCrypto、Node `crypto` 与第三方密码库 fallback；验收以权威向量覆盖 OFSL C++ Native、Node N-API 与 TS WASM，OFSL 不可用时必须显式失败; bind=feature/cutover-parity,feature/commons-required-five-capabilities
- policy/five-capabilities-addonly: Argon2id、Keccak-256、Ed25519、X25519、ML-KEM-768 必须从 DSL add-only 发起，经单一 Botan Core 双轨和 Generator 全 target 闭合，禁止在 Commons 或 SDK 手写算法; bind=feature/commons-required-five-capabilities
- policy/bip-ownership-rfc-blocked: BIP32 / BIP39 在 ownership / RFC 裁定前不得新增 DSL、C API、Core 或 SDK 实现; bind=feature/bip32-bip39-ownership
- policy/release-boundary: 本地互通 smoke 不等于 release 完成；发布级替代必须满足 `META-Acceptance` §15 的 audit_report、artifact_manifest、baseline diff、覆盖率和跨平台矩阵; bind=feature/cutover-parity

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### currentRecords [当前记录]

- test/crypto-addonly-test-paths: pass: 既有 crypto add-only feature 的已验收测试路径已补齐; covers=policy/ofsl-dsl-first; tests=tests/crypto/check-crypto-wasm.mjs,tests/crypto/check-crypto-native.mjs; reviewed=main; datetime=2026-08-18T16:16:36+08:00
- test/crypto-botan-hardening-test-paths: pass: 既有 Botan hardening feature 的已验收测试路径已补齐; covers=policy/no-mock-encrypt-decrypt; tests=tests/crypto/check-crypto-mvp.mjs,tests/crypto/check-crypto-native.mjs,tests/modules/crypto; reviewed=main; datetime=2026-08-18T16:16:36+08:00
- test/ofstd-binary-helper-reuse: pass: 43 条 helper 命中由 `cpp/core/crypto` 统一迁移到现有 Binary Core，duplicate helper=0，Binary Core golden/negative 与 uint32 big-endian wrapper focused 通过; covers=policy/ofstd-binary-helper-single-core; tests=tests/ofstd/migration/check-binary-helpers.mjs,tests/ofstd/native/binary_core_test.cpp; reviewed=main; datetime=2026-08-18T16:10:53+08:00

- test/crypto-botan-hardening-regression: pass: 本轮并行审查后移除 `encrypt` / `decrypt` mock 语义，补 Java/PHP/Python SDK 健壮性，完成 `check:compiler`、`check:generator`、`check:botan-baseline-lock`、`test:crypto`、`test:crypto-wasm`、`test:crypto-wasm-browser`、`test:crypto-native`、`test:crypto-symmetric`、`test:crypto-batch1`，并用 `node tests/framework/matrix-runner.mjs crypto --suite=smoke|attack|noble-gap-green` 覆盖 450 个跨 target 子测例；`materialize:sdk --skip-build` 暴露全模块 Node prebuild 前置，交付物化未作为本记录通过项; covers=policy/ofsl-dsl-first,policy/no-backend-type-leak,policy/no-mock-encrypt-decrypt,policy/parity-before-cutover; reviewed=Codex; datetime=2026-07-18T13:22:05+08:00
- test/commons-required-four-capabilities: pass: Keccak-256、Argon2id、Ed25519、X25519 已从 `crypto.ofsl.ts` add-only 生成 IR / IDL / C API / SDK / WASM export，并通过 `npm run ci` 21/21、`npm run pack:sdk`、默认 `npm run materialize:sdk`、`node tests/build/check-independent-install.mjs --version 0.1.0`、外部离线 `npm install --offline ...` 与 `npm run acceptance`；ML-KEM-768 未实现且保持 blocked; covers=policy/ofsl-dsl-first,policy/parity-before-cutover,policy/five-capabilities-addonly,policy/release-boundary; reviewed=Codex; datetime=2026-07-18T11:10:19+08:00
- test/keccak256-native-wasm: pass: Keccak-256 已从 `crypto.ofsl.ts` add-only 生成 IR / IDL / C API / SDK，并由 Botan Core 在 `npm run test:crypto-wasm`、`npm run test:crypto-native`、`npm run test:crypto` 通过；本轮同步修正错误 Keccak 权威向量; covers=policy/ofsl-dsl-first,policy/parity-before-cutover,policy/five-capabilities-addonly; reviewed=Codex; datetime=2026-07-18T04:50:59+08:00
- test/commons-required-five-capabilities: pending: 五项中四项已闭合；ML-KEM-768 仍 RFC/ownership blocked；Commons no-fallback 外部证据、完整包重建和 release 证据包未完成; covers=policy/ofsl-dsl-first,policy/parity-before-cutover,policy/five-capabilities-addonly,policy/release-boundary; reviewed=Codex; datetime=2026-07-18T04:50:58+08:00
- test/bip32-bip39-ownership: blocked: BIP32 / BIP39 ownership 与 RFC 尚未裁定，本计划不批准实现; covers=policy/bip-ownership-rfc-blocked; reviewed=Codex; datetime=2026-07-17T23:10:40+08:00
- test/commons-ofsl-node-bridge-tier1: pass: Commons 0007 与 Node tier-1 桥接落地，`@openfsn/security` 82/82、`ci:security-ofsl` 全绿; covers=policy/no-cross-repo-write-without-plan,policy/parity-before-cutover; reviewed=Cursor; datetime=2026-06-27T14:30:00+08:00
- test/ofsl-release-gate-coverage-sanitizer: pass: release gate 0.1.1 全绿，C++ Core 覆盖率与 sanitizer 过 §15; covers=policy/backend-selection-mbedtls,policy/release-boundary; reviewed=Cursor; datetime=2026-06-26T18:00:00+08:00

### historyRecords [历史记录]

- test/ofsl-mbedtls-release-build-verify: pass: mbedTLS 双轨真跑构建、`npm run ci` 全绿、SDK 直出、diff:release add-only; covers=policy/backend-selection-mbedtls,policy/no-backend-type-leak,policy/ofsl-dsl-first,policy/release-boundary; reviewed=Cursor; datetime=2026-06-26T12:30:00+08:00
- test/ofsl-mbedtls-backend-cutover: pass: C++ Core 统一切 mbedTLS 单一实现，`npm run ci` 全绿; covers=policy/backend-selection-mbedtls,policy/no-backend-type-leak,policy/ofsl-dsl-first,policy/core-only-basic-primitives; reviewed=Cursor; datetime=2026-06-26T11:30:00+08:00
- test/ofsl-p0-addonly-local-gate: pass: P0 15 方法 add-only 落地，OFSL 三路径 P5 一致; covers=policy/universal-primitive-scope,policy/no-backend-type-leak,policy/ofsl-dsl-first,policy/core-only-basic-primitives; reviewed=Cursor; datetime=2026-06-26T05:00:00+08:00
- test/backend-selection-reset-recorded: pass: 旧外部后端表述已回退，mbedTLS 为单一后端; covers=policy/backend-selection-mbedtls,policy/no-backend-type-leak,policy/ofsl-dsl-first,policy/core-only-basic-primitives; reviewed=Codex; datetime=2026-06-24T21:20:00+08:00
- test/universal-crypto-matrix-recorded: pass: P0/P1/P2/TS-only 白名单已记录; covers=policy/universal-primitive-scope,policy/ofsl-dsl-first,policy/core-only-basic-primitives; reviewed=Codex; datetime=2026-06-24T10:27:39+08:00
- test/plan-created: pending: 执行卡初建; covers=policy/no-cross-repo-write-without-plan,policy/ofsl-dsl-first,policy/core-only-basic-primitives,policy/parity-before-cutover,policy/release-boundary; reviewed=Codex; datetime=2026-06-24T09:18:27+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

当前处于既有 P0 能力和 Commons Node tier-1 桥接已交付、五项新能力分批闭合阶段。Keccak-256、Argon2id、Ed25519、X25519 已完成 DSL-first / Botan Core / Native+WASM / matrix 本地验收；ML-KEM-768 与 BIP32 / BIP39 仍 ownership / RFC blocked。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是按 DSL add-only、单一 Botan Core 双轨、Generator 全 target 和权威 matrix 顺序闭合五项能力，并以 Commons 删除平台 / 第三方 fallback、OFSL 不可用时 fail-closed 作为外部验收边界。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成：通用加密库白名单、OFSL P0 add-only、Botan 单一 Core 迁移、Commons OFSL Native 桥接、Node tier-1 互操作 spec，以及 Keccak-256 / Argon2id / Ed25519 / X25519 Native、WASM、Node Native、matrix、完整包重建、fresh-install 与外部离线 consumer acceptance；另已登记 v0.9 binary wave 的现有 Binary Core 复用与 focused 证据。待处理：ML-KEM-768、BIP32 / BIP39 继续 blocked；Commons 仓 no-fallback 切换证据与发布级证据包仍需独立验收。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.18 | 2026-08-18 | 同步 v0.9 binary wave：crypto helper 统一复用现有 Binary Core，保留协议字节序并通过 duplicate helper、golden/negative 与 wrapper focused 证据。
- 1.17 | 2026-07-18 | 登记 `encrypt` / `decrypt` mock 移除、SDK 健壮性增强、跨 target matrix 450 子测例回归，并标明本轮 `materialize:sdk --skip-build` 受全模块 Node prebuild 前置阻塞。
- 1.16 | 2026-07-18 | 登记 `ci`、`pack:sdk`、默认 `materialize:sdk`、fresh-install 与外部离线 consumer acceptance 全部通过，保留 ML-KEM-768 与 BIP ownership blocked。
- 1.15 | 2026-07-18 | 登记 Argon2id、Ed25519、X25519 DSL-first / Botan Core / Node Native / matrix 验收通过，保留 ML-KEM-768 与 BIP ownership blocked。
- 1.14 | 2026-07-18 | 登记 Keccak-256 DSL-first / Botan Core / Native+WASM 验收通过，并保留 Argon2id、Ed25519、X25519、ML-KEM-768 的契约/RFC边界。
- 1.13 | 2026-07-18 | 将历史 WebCrypto / `@noble/*` 回退步骤改为删除后 fail-closed；追加五项能力的 DSL-first 双轨实施步骤。
- 1.12 | 2026-07-17 | 补入 Commons 严格 OFSL 所需五项能力、no-fallback 验收和 BIP32 / BIP39 ownership / RFC blocked；同步当前单一后端为 Botan。
- 1.11 | 2026-06-27 | Commons 0007 与 Node tier-1 桥接验收登记。
- 1.10 | 2026-06-26 | release-gate 0.1.1 全绿验收记录。
- 1.9 | 2026-06-26 | mbedTLS 双轨真跑构建与 SDK 产物核验记录。
- 1.8 | 2026-06-26 | mbedTLS 单一后端决策与 phase3 同步。
- 1.7 | 2026-06-26 | P0 add-only 15 方法落地记录。
- 1.6 | 2026-06-26 | FM 版本号与 versionHistory 对齐。
- 1.5 | 2026-06-26 | 去除绝对路径，统一相对链接。
- 1.0–1.4 | 2026-06-24 | 初稿、白名单、后端候选与旧依赖回收（详见 git log）。

