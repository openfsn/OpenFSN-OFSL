---
id: ofsl-development-crypto-full-replacement-roadmap
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: crypto
version: "1.5"
datetime: "2026-06-29T04:05:00+08:00"
---

# title [OpenFSN 生态 crypto 全量 OFSL 替换、算法分批实施与验收边界路线图]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本路线图将 OpenFSN 生态（以 `@openfsn/security` 为消费方）全部底层加密算法迁移至 OFSL `crypto` 模块的分批闭环计划；每批遵循 **RFC（若需）→ DSL → IR/IDL → Generator → C++ Core(mbedTLS) → 跨语言向量 → Commons 接桥 → 移除旧回退**；推进顺序 **node-first**，浏览器/受控渲染宿主 WASM 默认路径在算法就绪后切换。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 目的、前提、读者与边界 |
| `scope` | 涉及仓库与依赖关系 |
| `implementationPlan` | 分批闭环明细 |
| `timeline` | 批次总览表 |
| `risks` | 阻断项与风险 |
| `featureList` | 可追踪批次 |
| `structuredRules` | 执行硬约束 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前阶段 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/crypto/plan/0005-commons-crypto-ofsl-replacement.md](0005-commons-crypto-ofsl-replacement.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

在 [0005-commons-crypto-ofsl-replacement.md](0005-commons-crypto-ofsl-replacement.md) 白名单与 P0 落地基础上，给出 **全量算法缺口** 的分批执行顺序、每批 RFC 触发项、mbedTLS 3.6.3 支持性、Commons 桥接方式与验收边界，避免把 PQC / streaming / 浏览器切换混为单批。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

| 已确认前提 | 说明 |
|---|---|
| 单一后端 | vendored **mbedTLS 3.6.3**，同一份 `crypto_core.cpp` 编译 Native + WASM（H5 / P4） |
| 禁回退库 | 消费方最终不得使用 Web Crypto、Node `crypto`、Noble、OS crypto；迁移期允许 `{ useOfsl: false }` 直至 batch-9 |
| 禁第二后端 | 禁止 OFSL 引入 libsodium / Botan / 自研密码 / 平台 `#if` 分叉 |
| node-first | 先 Node N-API + Commons bridge，后浏览器 WASM 默认 |
| P0 完成 | CSPRNG、SHA-256/384/512、HMAC、HKDF、PBKDF2、AES-128/256 GCM/CBC、恒时比较（15 方法） |
| Generator 约束 | 当前仅 `params[0]` + `bytes` 返回；复合输入用 `uint32_be` 长度前缀 |

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 与 Commons 维护者、审计者、AI 协作代理；用于排期、RFC 立项与 batch 验收，**不**替代架构 SSOT。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

**覆盖**：算法批次、mbedTLS 判定、RFC 触发、Commons 桥接步骤、移除回退条件。**不覆盖**：JWT/BIP/客户端编排（TS-only）、TLS/证书链、密钥托管策略。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 仓库 | 路径 | 角色 |
|---|---|---|
| OpenFSN-OFSL | `ofsl/dsl/modules/crypto/crypto.ofsl.ts` | 唯一契约书写面 |
| OpenFSN-OFSL | `cpp/core/crypto/` | 唯一手填语义（mbedTLS） |
| OpenFSN-OFSL | `docs/rfc/0003-*.md` 等 | 批次 RFC |
| OpenFSN-OFSL | `tests/modules/crypto/` | P5 矩阵向量 |
| OpenFSN-Commons | `packages/security/src/Crypto/` | 适配层与 `{ useOfsl }` |
| OpenFSN-Commons | `docs/root/plan/0007-*.md` | Commons 侧向量与桥接计划 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### batchClosureTemplate [单批闭环模板]

每批 **MUST** 完成：

- [ ] **RFC**：若命中触发项则 `docs/rfc/` proposed → approved。
- [ ] **DSL**：`crypto.ofsl.ts` add-only；Compiler 更新 IR/IDL。
- [ ] **Generator**：默认无变更；若 batch-8 则扩展 resource 模板（单独 RFC）。
- [ ] **Core**：`crypto_core.cpp` + mbedTLS（禁第二后端）。
- [ ] **向量**：`tests/modules/crypto/` + C++ suite；tier-1 矩阵扩展。
- [ ] **Commons**：`ofslNativeBridge` / `ofslSharedBridge` + `ofslInterop.spec.ts`。
- [ ] **回退移除**：该批算法在 Node 默认路径禁用 Web Crypto/Noble；全局移除在 batch-9。

### batch0-p0-primitives [Batch 0：P0 基础原语 — 已完成]

| 算法 | mbedTLS 3.6.3 | RFC | 状态 |
|---|---|---|---|
| CSPRNG（经 `ofsn_random_bytes`） | N/A（runtime） | 无 | done |
| SHA-256/384/512 | `SHA256_C` / `SHA512_C` | 无 | done |
| HMAC-SHA256/512 | `MD_C` | 无 | done |
| HKDF-SHA256/512 | `HKDF_C` | 无 | done |
| PBKDF2-SHA256/512 | `PKCS5_C` | 无 | done |
| AES-128/256 GCM/CBC | `GCM_C` / `CIPHER_C` | 无 | done |
| constantTimeEqual | 纯 C++ | 无 | done |

Commons：Node tier-1 桥接 Hash/KDF/HMAC/对称/Random 已绿（0007）。

### batch1-rsa-ec [Batch 1：RSA + EC — 本地入口存在 / RFC 0003 proposed]

| 算法 | mbedTLS | RFC | 依赖 |
|---|---|---|---|
| RSA keygen 2048/3072 | `RSA_C` + `PK_WRITE/PARSE` | [RFC 0003](../../rfc/0003-crypto-rsa-ec-batch1.md) | Batch 0 |
| RSA-OAEP-SHA256 | `PKCS1_V21` | RFC 0003 | Batch 0 |
| RSA PKCS#1 v1.5 sign/verify + SHA-256 | `PKCS1_V15` | RFC 0003 | Batch 0 |
| EC keygen secp256k1/P-256/P-384 | `ECP_C` + `SECP256K1/R1` | RFC 0003 | Batch 0 |
| ECDSA sign/verify | `ECDSA_C` | RFC 0003 | Batch 0 |
| ECDH | `ECDH_C` | RFC 0003 | Batch 0 |
| ECIES | Core 组合 ECDH+HKDF+AES-GCM | RFC 0003 | Commons 向量冻结 |

**当前状态（2026-06-29）**：当前 checkout 已出现 Batch 1 的本地 DSL / C API / Core / 测试入口；但 RFC 0003 仍为 `status: proposed`，Commons PEM/DER、曲线 id、ECIES wire 与失败语义向量尚未冻结，因此 Batch 1 只能记为 `partial`，不得宣称 release 完成或移除回退。本批状态收口只更新 OFSL 仓内治理/状态文档，不修改 OpenFSN-Commons。

**Generator**：维持 bytes 打包，**不**引入 resource。

**错误码**：模块本地 `INVALID_KEY`(2)、`INVALID_SIGNATURE`(3)、`UNSUPPORTED_CURVE`(4)；复用 `INVALID_CIPHERTEXT`(1)。

**Commons**：`Asymmetric/RSA.ts`、`EllipticCurve/*` → OFSL bridge；保留 PEM/Base64 在 TS 层。

**验收**：`test:matrix:crypto` 扩展 + Commons `ofslInterop.spec.ts` tier-1。

### batch2-ed25519-x25519 [Batch 2：Ed25519 + X25519]

| 算法 | mbedTLS 3.6.3 判定 | RFC | 备注 |
|---|---|---|---|
| X25519 ECDH | **部分**：`ECP_DP_CURVE25519` 已启用；PSA ECDH 路径待验证 | **需 RFC 0004** | 与 P-256 ECDH 不同 API 面 |
| Ed25519 sign/verify | **阻断待定**：vendored config **未**启用 `PSA_WANT_ALG_ED25519`；库内无独立 `ed25519.c` | **需 RFC 0004** | 选项：① 仅改 mbedTLS config 启用 PSA Ed25519（仍单库）；② 推迟至 mbedTLS 升级 |

**Generator**：仍可用 bytes 打包（pub/priv 32B raw + message）。

**阻断**：维护者 **MUST** 在 RFC 0004 中裁定 config 扩展是否 acceptable（禁第二库，允许 vendored config add-only）。

### batch3-sha3-md5 [Batch 3：FIPS SHA3 + MD5 遗留 — OFSL 本地入口已完成]

| 算法 | mbedTLS | RFC | 备注 |
|---|---|---|---|
| SHA3-256/384/512 | `SHA3_C` + PSA SHA3 | 可选 RFC（模块错误无） | Keccak 变体须与 Commons 命名对齐 |
| MD5 | `MD5_C`（weak，legacy） | 可选 RFC | 仅兼容；文档标注 weak |

**当前状态（2026-06-29）**：当前 checkout 已完成 MD5 legacy-only 与 FIPS SHA3-256/384/512 的 DSL / IDL / C API / Core / Native / WASM / matrix 本地入口；Keccak 独立能力未混入 FIPS SHA3 命名，且在 mbedTLS 公共 SHA3 API / RFC 未裁定前不得用自研算法或内部实现补齐；Commons MD5 / SHA3 桥接与全生态回退移除不在本地入口完成声明内。

**Commons**：`Hash/MD5.ts`、内部 SHA3 公开类。

### batch4-chacha20-poly1305 [Batch 4：ChaCha20-Poly1305]

| 算法 | mbedTLS | RFC |
|---|---|---|
| ChaCha20-Poly1305 AEAD | `CHACHA20_C` + `CHACHAPOLY_C` | 建议 RFC（AEAD 线格式冻结） |

**线格式**：建议 `uint32_be(keyLen)||key(32)||plaintext` → `nonce(12)||ciphertext||tag(16)`（与 AES-GCM 同构）。

### batch5-password-hashing [Batch 5：Argon2id / scrypt / bcrypt — 高阻断]

| 算法 | mbedTLS 3.6.3 | RFC | 判定 |
|---|---|---|---|
| Argon2id | **不支持** | **必须 RFC** | 本批暂不做；禁自研；**blocked** 直至专业算法库选型与 RFC 裁定 |
| scrypt | **不支持** | 必须 RFC | 同上 |
| bcrypt | **不支持** | 必须 RFC | 同上 |

**缓解**：Commons 暂保留 `@noble/hashes` / 纯 TS 实现 **仅** password-hash 路径；**不得**写入 OFSL Core。batch-5 闭环定义为「RFC 记录阻断 + Commons 向量固化 + 明确非 OFSL v1 目标」；后续若引入专业算法库，必须先经 RFC 裁定库选型、双轨同源构建与审计策略。

### batch6-pqc [Batch 6：ML-KEM / ML-DSA — 阻断]

| 算法 | mbedTLS 3.6.3 | RFC |
|---|---|---|
| ML-KEM-768 等 | **不支持**（无 `ML_KEM` 源） | **必须 RFC** |
| ML-DSA | **不支持** | **必须 RFC** |

**缓解**：Commons `PQC/*` 保持容器/常量；真实 PQC 暂不进入 OFSL Core，待专业算法库选型与 RFC 裁定后再评估（仍须满足双轨同源构建与审计策略）。

### batch7-aead-stream-extensions [Batch 7：AES 扩展与其它 AEAD — 可选]

| 算法 | mbedTLS | 优先级 |
|---|---|---|
| AES-CTR/CCM/KW | 多数已启用 | P2，Commons-first |
| XChaCha20-Poly1305 | 需 config / 组合 | P2 |

可在 Commons 完成包装后再 add-only 进入 OFSL。

### batch8-streaming-resource [Batch 8：流式 Hash/Cipher context — Generator 变更]

| 能力 | mbedTLS | RFC 触发 |
|---|---|---|
| 流式 SHA/HMAC | `md` context API | **必须 RFC**：`resource` 模型 + Generator + C API 句柄 lifecycle |
| 流式 Cipher | `cipher` context API | 同上 |
| 跨模块 resource | 无 | 禁止 |

RFC-0025 已 accepted，仅批准 SHA-256 bytes context 窄例外；原完整目标仍按 [Plan0005](../../_cross-module/plan/0005-filesystem-original-chain-cross-platform-plan.md) 推进。2026-10-21 用户批准 [RFC-0032](../../rfc/RFC-0032-wasm-instance-pure-resource-teardown.md) 的实例级纯计算 teardown；唯一 Core 增加 ownerCleanup，经原 DSL/Compiler/Generator 投影，关闭共享实例全部调用者而不销毁借入 Context、不执行文件 close/flush/commit。SDK 不公开 SHA destroy/dispose，one-shot 原义不变；其他 Hash/HMAC/Cipher streaming 仍需独立批准，禁 file hash API、跨模块 resource、第二 backend 或退役 Node target。不得用 one-shot 累积全部输入模拟增量。本轮定向回归及 crypto 正式 profile 构建/打包/物化读回已通过，真实消费者、双轨行为矩阵、完整 CI 与审计仍待集中验收。

### batch9-browser-wasm-default [Batch 9：浏览器 / 渲染宿主 WASM 默认路径]

| 步骤 | 说明 |
|---|---|
| 前置 | Batch 0–4 算法 WASM 构建通过；WASM 体积评估 |
| Runtime | `@openfsn/ofsl-runtime` 生产加载路径 |
| Commons | `ofslSharedBridge.ts` 浏览器默认 `@openfsn/ofsl-crypto` WASM；移除 Web Crypto 回退 |
| 受控渲染宿主 | 与浏览器同 WASM 路径（**禁** Node crypto 分叉，P8） |
| 验收 | `test:crypto-wasm-browser` + Playwright 矩阵 + release 证据包 |

**RFC**：建议 `RFC 0005` 记录默认路径切换与 `{ useOfsl: false }` 废弃时间表。

### batch10-fallback-removal [Batch 10：全生态回退移除]

- [ ] Node：移除 `@noble/*`、`crypto.subtle` 在 `@openfsn/security` 基础算法路径的使用。
- [ ] 文档：0005 / Commons 0007 标记 complete。
- [ ] 门禁：生态 `ci:security-ofsl` + OFSL `npm run ci` + release gate。

### mbedTlsSupportMatrix [mbedTLS 3.6.3 支持性总表]

| 算法族 | 原生支持 | OFSL 批次 | 阻断 |
|---|---|---|---|
| SHA-2 / HMAC / HKDF / PBKDF2 / AES-GCM/CBC | 是 | 0 | — |
| RSA PKCS#1 / OAEP | 是 | 1 | — |
| ECDSA / ECDH NIST + secp256k1 | 是 | 1 | — |
| ECIES 高层 | 否（Core 组合） | 1 | Commons 向量 |
| SHA-3 / MD5 | 是 | 3 | — |
| ChaCha20-Poly1305 | 是 | 4 | — |
| X25519 | 部分（ECP25519） | 2 | API/config RFC |
| Ed25519 | **config/版本待定** | 2 | **维护者决策** |
| Argon2 / scrypt / bcrypt | **否** | 5 | **blocked** |
| ML-KEM / ML-DSA | **否** | 6 | **blocked** |
| Streaming contexts | API 有，OFSL resource 无 | 8 | Generator RFC |

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 批次 | 算法范围 | RFC | 依赖 | 风险 |
|---|---|---|---|---|
| 0 | P0 原语 | — | — | 低（done） |
| 1 | RSA + EC | 0003 | 0 | 中（ECIES 组合） |
| 2 | Ed25519 + X25519 | 0004 | 1 | **高**（Ed25519 config） |
| 3 | SHA-3 + MD5 | 可选 | 0 | 低 |
| 4 | ChaCha20-Poly1305 | 建议 | 0 | 低 |
| 5 | Argon2/scrypt/bcrypt | 必须 | — | **阻断** |
| 6 | ML-KEM/ML-DSA | 必须 | — | **阻断** |
| 7 | AES 扩展 AEAD | 可选 | 0–4 | 低 |
| 8 | Streaming resource | 必须 | 0–4 | 高（Generator） |
| 9 | Browser WASM 默认 | 0005 建议 | 0–4 | 中（体积） |
| 10 | 移除全部回退 | — | 1–9 | 中（兼容） |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| Ed25519 在 vendored mbedTLS 不可用 | Batch 2 停滞 | RFC 0004 裁定 config 或版本升级；仍单库 |
| Argon2/PQC 无 mbedTLS 实现 | 全量替换宣称不成立 | 路线图 explicit blocked；本批不做，后续经专业算法库选型与 RFC 裁定后再处理 |
| WASM 体积膨胀 | 浏览器加载慢 | 同 config 裁剪；batch-9 前 benchmark |
| ECIES 与 Commons 格式漂移 | 互通失败 | 向量先行；tier-1 interop |
| Generator resource 缺口 | Batch 8 阻塞大文件 API | 单独 RFC，不混入 batch 1–4 |
| 误把本地 smoke 当 release | 过早移除回退 | batch-10 绑定 META-Acceptance 证据包 |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/roadmap-doc: done: 全量替换分批路线图; type=doc; files=docs/crypto/plan/0007-ofsl-crypto-full-replacement-roadmap.md; tests=docs/crypto/plan/0007-ofsl-crypto-full-replacement-roadmap.md
- feature/batch0-p0: done: P0 15方法+mbedTLS双轨; type=code; files=ofsl/dsl/modules/crypto/crypto.ofsl.ts,cpp/core/crypto/crypto_core.cpp; tests=tests/modules/crypto/check-matrix.mjs; owner=OFSL-maintainer
- feature/batch1-rsa-ec: partial: 本地 DSL / C API / Core / 测试入口已存在；RFC 0003 approval、Commons 向量冻结、矩阵与 release 证据包仍未完成; type=doc; files=docs/rfc/0003-crypto-rsa-ec-batch1.md,docs/crypto/plan/0007-ofsl-crypto-full-replacement-roadmap.md; tests=tests/modules/crypto/check-matrix.mjs,tests/crypto/checkCryptoBatch1.mjs
- feature/batch2-ed25519: blocked: Ed25519 mbedTLS 路径待 RFC 0004; type=doc; files=docs/rfc/; tests=
- feature/batch3-sha3-md5: partial: MD5 legacy-only/FIPS SHA3本地已验；Keccak待公共API/RFC；Commons桥接/回退移除未完; type=code; files=ofsl/dsl/modules/crypto/crypto.ofsl.ts,cpp/core/crypto/crypto_digest.cpp,docs/crypto/plan/0007-ofsl-crypto-full-replacement-roadmap.md; tests=tests/crypto/check-crypto-wasm.mjs,tests/modules/crypto/check-matrix.mjs; owner=OFSL-maintainer
- feature/batch5-password-hash: blocked: mbedTLS 无 Argon2/scrypt/bcrypt，本批暂不做，待专业算法库选型与 RFC 裁定; type=doc; files=docs/crypto/plan/0007-ofsl-crypto-full-replacement-roadmap.md; tests=
- feature/batch6-pqc: blocked: mbedTLS 3.6.3 无 ML-KEM/ML-DSA，本批暂不做，待专业算法库选型与 RFC 裁定; type=doc; files=docs/crypto/plan/0007-ofsl-crypto-full-replacement-roadmap.md; tests=
- feature/batch8-streaming: partial: RFC-0025 accepted；SHA256Context按Plan0005实施/验收未完；其余streaming未批; type=doc; files=docs/rfc/; tests=doc diagnose
- feature/batch9-browser-default: pending: WASM 默认路径切换; type=doc; files=docs/crypto/plan/0004-browser-wasm.md; tests=tests/crypto/check-crypto-wasm-browser.mjs
- feature/batch10-removal: pending: 全生态移除 Web Crypto / Node crypto / Noble 回退; type=code; files=OpenFSN-Commons/packages/security/src/Crypto; tests=OpenFSN-Commons ofslInterop.spec.ts

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/roadmap-node-first: Batch 1–4 MUST 先完成 Node N-API 与 Commons bridge，再启动 batch-9 浏览器默认; bind=feature/batch1-rsa-ec,feature/batch3-sha3-md5,feature/batch9-browser-default
- policy/roadmap-single-backend: 当前已落地批次 MUST 仅扩展 mbedTLS 封装，禁止未经 RFC 的第二 crypto 库；mbedTLS 不支持的算法 MUST 保持 blocked，待专业算法库选型与双轨审计策略批准后再处理; bind=feature/batch0-p0,feature/batch1-rsa-ec,feature/batch3-sha3-md5,feature/batch5-password-hash,feature/batch6-pqc
- policy/roadmap-batch-rfc: 命中 META-Governance 触发项的批次 MUST 先 approved RFC 再改 DSL; bind=feature/batch1-rsa-ec,feature/batch8-streaming
- policy/roadmap-no-fallback-without-batch10: 全局移除 Web Crypto/Noble MUST 在 batch-10 且 release 证据齐全; bind=feature/batch9-browser-default,feature/batch10-removal
- policy/roadmap-blocked-explicit: Argon2/PQC 批次 MUST 标记 blocked 而非静默跳过；专业算法库选型与 RFC 裁定前不得实现; bind=feature/batch5-password-hash,feature/batch6-pqc

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### closeout-batch-e76efa0b549a8098 [本批验收记录]

- test/closeout-e76efa0b549a8098: pass: verified AcceptanceProofV1; receiptId=sha256:e76efa0b549a8098498087f2f661dcb52fa73615d97380e3df8f69dd6addbdab; receiptRef=.openfsn/aiaudit/TrustLoop/AcceptanceCloseoutReceipts/e76efa0b549a8098498087f2f661dcb52fa73615d97380e3df8f69dd6addbdab.json; proofHash=sha256:2723ec8e893f0ef485771bc25732723956685d4b2820cb85c8e9347c21c7ce03; proofRef=.openfsn/aiaudit/TrustLoop/AcceptanceProofs/2723ec8e893f0ef485771bc25732723956685d4b2820cb85c8e9347c21c7ce03.json; commandId=ofsl.crypto-matrix; commandSpecHash=sha256:075b3d78943e856d5bb7326bae5b013cedfce30a3f61e3acc306c39ceba4960c; scope=changed-set; tests=tests/modules/crypto/check-matrix.mjs; covers=policy/roadmap-node-first,policy/roadmap-single-backend; reviewed=proof-verifier; datetime=2026-10-20T19:15:09.184Z

### previous-acceptance-records [先前验收记录]

- test/batch3-ofsl-local-entry: pass: MD5 legacy-only 与 FIPS SHA3-256/384/512 已由 OFSL 本地入口和 Native / WASM / matrix 向量覆盖；本记录不声明 Keccak、Commons 桥接或回退移除完成; covers=policy/roadmap-single-backend,policy/roadmap-node-first,policy/roadmap-no-fallback-without-batch10; reviewed=Codex; datetime=2026-06-29T03:37:48+08:00
- test/batch0-p0-matrix-binding: pass: Batch 0 P0 已绑定精确 matrix 入口；本记录不声明本轮重新执行 crypto matrix; covers=policy/roadmap-single-backend; tests=tests/modules/crypto/check-matrix.mjs; reviewed=Codex; datetime=2026-06-29T00:00:01+08:00
- test/batch1-state-reconcile: pass: 已将 Batch 1 从“批准后实现”对齐为“本地入口存在但 RFC approval / Commons 向量 / release 证据阻塞”; covers=policy/roadmap-node-first,policy/roadmap-batch-rfc,policy/roadmap-no-fallback-without-batch10; reviewed=Codex; datetime=2026-06-29T00:00:00+08:00
- test/roadmap-created: pass: 路线图落盘，批次与 mbedTLS 矩阵齐全; covers=policy/roadmap-single-backend,policy/roadmap-blocked-explicit; reviewed=ofsl-plan; datetime=2026-06-27T18:00:00+08:00
- test/batch1-closure: pending: 本地实现入口已存在；仍待 RFC 0003 approved、Commons 向量冻结、矩阵 / SDK / release 证据包全闭环; covers=policy/roadmap-node-first,policy/roadmap-batch-rfc; reviewed=ofsl-plan; datetime=2026-06-27T18:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

closeout

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前命令的可信验收证据已验证并完成收口。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

AcceptanceProofV1 已逐项通过 freshness 校验；commandIds=ofsl.crypto-matrix。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.5 | 2026-06-29 | 明确 mbedTLS 当前没有的算法本批暂不做，后续待专业算法库选型与 RFC 裁定后再处理。
- 1.4 | 2026-06-29 | 明确 Batch 1 本批状态收口只更新 OFSL 仓内治理/状态文档，不修改 OpenFSN-Commons。
- 1.3 | 2026-06-29 | 收口 Batch 3 Keccak 边界：不得把 FIPS SHA3 当 Keccak，且公共 API / RFC 未裁定前不得自研或用内部实现补齐。
- 1.2 | 2026-06-29 | 同步 Batch 3 当前态：MD5 legacy-only 与 FIPS SHA3 本地入口已完成，Keccak、Commons 桥接和回退移除仍未完成。
- 1.1 | 2026-06-29 | 对齐 phase0：Batch 1 改为本地入口已存在但 RFC / Commons / release 仍阻塞。
- 1.0 | 2026-06-27 | 首版：10+1 批次、mbedTLS 支持矩阵、Commons 闭环模板、阻断项。
