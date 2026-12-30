---
id: ofsl-rfc-0003-crypto-rsa-ec-batch1
type: doc.decision
protocol: aiep@1.0
template: DecisionV1
status: proposed
module: docs
version: "1.3"
datetime: "2026-06-29T04:05:00+08:00"
---
# title [RFC 0003：crypto 模块 batch-1（RSA + EC）add-only 扩展]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

本 RFC 提议在 **不扩展 Generator 签名模型、不引入 resource 句柄** 的前提下，以现有「单 `bytes` 入 / 单 `bytes` 出 + 大端 `uint32` 长度前缀打包」模式 add-only 扩展 `crypto` 模块的 RSA 与 EC（secp256k1 / P-256 / P-384）能力；C++ Core 统一经 vendored **mbedTLS 3.6.3** 实现，同源编译 Native + WASM；为 OpenFSN-Commons `@openfsn/security` Node-first 接桥提供契约与向量冻结基线。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级治理文档 |
| `overview` | 目的、背景、读者与范围 |
| `decision` | 核心结论：契约方法、payload、错误码、权限、Generator 与 ABI |
| `alternatives` | 备选方案比较 |
| `consequences` | 影响评估 |
| `structuredRules` | policy 约束 |
| `currentStatus` | 当前阶段 |
| `versionHistory` | 版本记录 |
| `featureList` | feature 清单 |
| `acceptanceRecords` | 验收记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[../architecture/META-Governance-Release.md](../architecture/META-Governance-Release.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

锁定 **batch-1**（RSA + EC）的 DSL 契约形状、payload 线格式、模块本地错误码、权限 scope、P5 测试向量来源与 Commons 接桥边界。当前 checkout 已出现本地 DSL / C API / Core / 测试入口，但本 RFC 仍为 `status: proposed`；这些入口只能记为本地实现面存在，不能作为 release gate 放行依据，且 **不触发** Generator resource / 多返回扩展或第二 crypto 后端。本批状态收口仅限 OFSL 仓内治理与本地入口记录，不修改 OpenFSN-Commons；Commons 向量冻结与桥接继续作为外部阻塞项登记。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

| 事实 | 说明 |
|---|---|
| P0 已落地 | `crypto.ofsl.ts` 已有 15 个基础原语（CSPRNG / SHA-2 / HMAC / HKDF / PBKDF2 / AES-128/256 / 恒时比较）；Generator 模板 `c_api_glue.ejs` 仅取 `params[0]`、仅 `bytes` 返回 |
| 后端裁定 | C++ Core 单一后端为 vendored mbedTLS 3.6.3，同源双轨（H5 / P4）；禁 Web Crypto / Node crypto / Noble / 第二后端 / 各端 `#if` 分叉 |
| 推进排序 | **node-first**：先补齐 Node N-API 缺口，Commons `@openfsn/security` 经 `@openfsn/ofsl-crypto-node` 接桥；浏览器 WASM 默认路径在后续 batch 切换 |
| Commons 缺口 | `Asymmetric/RSA.ts`、`EllipticCurve/*` 仍依赖 Web Crypto / Noble 回退；P-256 / P-384 部分为占位 |
| mbedTLS 覆盖 | 默认 config 已启用 `RSA_C`、`ECDSA_C`、`ECDH_C`、`ECP_C`、`SECP256K1/R1`、`PKCS1_V15/V21`；**无**原生 ECIES 高层 API |
| 路线图 | 全量替换分批见 [../crypto/plan/0007-ofsl-crypto-full-replacement-roadmap.md](../crypto/plan/0007-ofsl-crypto-full-replacement-roadmap.md) |
| 本地实现面 | 当前 checkout 已出现 batch-1 的 DSL / C API / Core / 测试入口；治理状态仍受 RFC approval 与 Commons 向量冻结阻塞 |

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL `crypto` 维护者、Commons `@openfsn/security` 维护者、矩阵测试 / CI 维护者与 AI 协作代理；读者应获得 batch-1 方法清单、payload 规范、错误语义、权限命名、验收向量与明确 **不做** 项。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

| 覆盖 | 不覆盖 |
|---|---|
| RSA keygen、OAEP-SHA256 加解密、PKCS#1 v1.5 + SHA-256 签名/验签 | RSA-PSS（Commons 亦缺；另 batch 或 RFC 增补） |
| EC keygen（secp256k1 / P-256 / P-384） | Ed25519 / X25519（batch-2） |
| ECDSA sign/verify（三曲线） | 跨曲线密钥混用 |
| ECDH 共享密钥导出 | TLS / 证书链 / PEM 解析业务层 |
| ECIES encrypt/decrypt（Commons 容器对齐） | JWT / BIP32 / 钱包域组合 |
| 模块本地错误码 add-only（值 2–4） | 全局错误码新增 |
| `@ofsl.requires crypto.*` 权限声明 | Runtime / PAL 公共面变更 |
| Node tier-1 矩阵向量扩展 | 浏览器 WASM 默认路径切换（batch-9） |

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

**结论**：batch-1 **MUST** 沿用 P0 的「单 `Uint8Array` payload 入 / 单 `Uint8Array` 出」Generator 约束，**不**在本 RFC 内扩展 resource 或多返回；RSA/EC 全部用 **大端 `uint32` 长度前缀** 打包复合输入；密钥材料统一 **DER**（公钥 SPKI / 私钥 PKCS#8）；验签类方法返回单字节 `0x01`（通过）/ `0x00`（失败）与 `constantTimeEqual` 同模式；C++ Core 仅调 mbedTLS（ECIES 由 Core 内 ECDH + HKDF-SHA256 + AES-256-GCM 确定性组合，**不**引入第二库）；新增模块本地错误码 **2–4**（不新增全局错误码）。

| 决策项 | 结论 | 论证 |
|---|---|---|
| Generator / resource | 维持 `params[0]: bytes` → `returns: bytes`；batch-1 不引入 resource、多返回或 struct | P0 已验证该闭环；RSA/EC keygen、sign/verify、ECDH、ECIES 均可无状态打包 |
| DSL 方法范围 | add-only 新增 RSA keygen/OAEP/PKCS#1 v1.5 与 EC keygen/ECDSA/ECDH/ECIES 方法 | 覆盖 Commons Node 侧 P1 缺口；详细 payload 与曲线 ID 见路线图 batch-1 |
| 密钥与 payload | 复合输入继续使用大端 `uint32` 长度前缀；密钥材料统一 DER（SPKI / PKCS#8） | 不扩 IDL 类型系统，避免 SDK 漂移 |
| 错误码 | 仅新增 `crypto` 模块本地 `INVALID_KEY`(2)、`INVALID_SIGNATURE`(3)、`UNSUPPORTED_CURVE`(4)；不新增全局错误码 | 避免触发全局错误码 RFC；参数错误继续走 `OFSN_ERR_INVALID_ARG` |
| 权限 | 每个新方法必须声明 `@ofsl.requires crypto.*` | 满足 P14，禁止 Core / SDK 事后补权限 |
| Core 后端 | RSA/EC/ECIES 只调用 vendored mbedTLS 与既有 `ofsn_random_bytes` | 满足 H5/P4 单一后端；ECIES 在 Core 内组合 ECDH + HKDF-SHA256 + AES-256-GCM |
| ABI / IDL | C API only-add；IDL patch 递增，不升 major | 不破坏已发布消费面 |
| 测试 | approved 后补 RFC 8017、NIST/SECG/RFC 5903、Commons ECIES 冻结向量；tier-1 覆盖 C++ Native、TS(WASM)、Node N-API | 闭合 P5 跨语言一致 |

本 RFC 不做 RSA-PSS、Ed25519/X25519、浏览器默认 WASM 切换、PEM/JWK 业务解析、Generator resource / streaming 扩展；这些按路线图后续 batch 处理。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| A：P0 同模式 bytes 打包 add-only | 是 | 零 Generator 变更；P5 已验证；Commons 桥接简单 | payload 文档化成本高；大密钥多次拷贝 | 最低风险、符合 H4 |
| B：引入 `resource` 持有 RSA/EC 密钥句柄 | 否 | 减少 payload 重复传 key | 触发 resource RFC + Generator 全路径改造 | batch-1 过宽 |
| C：多返回 struct（pub + priv 分列） | 否 | SDK 类型友好 | Generator / IDL / C API 不支持 | 违反当前工具链 |
| D：ECIES 放 Commons TS 组合 | 否 | Core 更小 | 双轨实现风险；违反 P4 在 EC 侧的一致性 | 组合必须在 Core 一次 |
| E：第二库补 Ed25519 / Argon2 | 否 | 算法更全 | 违反 owner 裁定与 H5 | 拒绝 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- Node-first 可关闭 Commons RSA/EC 对 Web Crypto / Noble 的依赖，行为由 OFSL 单一 Core 保证（P4 / P5）。
- 不触碰 Generator 主干，approved 后可与 P0 相同节奏落地。
- ECIES 容器一次冻结，避免 Commons 与 OFSL 各写一套。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- R1：ECIES 为 Core 内组合，实现错误会导致互通失败。
- R2：DER 线格式与 Commons 历史 Base64/PEM 包装不一致。
- R3：RSA keygen 非确定性，难以做纯向量 snapshot 对比。
- R4：mbedTLS WASM 体积随 PK/EC 代码增加。
- R5：secp256k1 与 P-256 曲线 ID 误用导致静默错误（应 fail-fast）。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- R1：ECIES 先写 Commons 向量再写 Core；矩阵 tier-1 互通 spec。
- R2：Bridge 层只做 Base64/PEM ↔ DER 转换，不修改 OFSL payload。
- R3：keygen 测试用 parse + roundtrip 而非固定输出 snapshot。
- R4：batch-9 前评估 WASM 体积；必要时 mbedTLS config 裁剪（**须**双轨同 config，禁平台分叉）。
- R5：非法 curveId → `UNSUPPORTED_CURVE`；hash 长度校验 → `OFSN_ERR_INVALID_ARG`。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc0003-bytes-only: batch-1 RSA/EC 方法 MUST 保持单 bytes 入出，禁止为 batch-1 引入 resource 或多返回; bind=feature/rfc0003-dsl-contract
- policy/rfc0003-mbedtls-only: RSA/EC/ECIES 实现 MUST 仅调用 vendored mbedTLS 与既有 ofsn_random_bytes，禁止第二后端与平台分叉; bind=feature/rfc0003-cpp-core
- policy/rfc0003-module-errors: 新增错误码仅限 crypto 模块本地值 2–4，禁止新增全局错误码; bind=feature/rfc0003-error-registry
- policy/rfc0003-permission-predeclared: 每个新方法 MUST 在 DSL 声明 @ofsl.requires crypto.*，禁止 Core/SDK 事后补权限; bind=feature/rfc0003-dsl-contract
- policy/rfc0003-ecies-commons-align: ECIES 线格式 MUST 与 Commons 冻结向量一致，批准前 Commons 0007 须登记向量; bind=feature/rfc0003-p5-vectors
- policy/rfc0003-verify-byte-result: rsaPkcs1v15Verify 与 ecdsaVerify MUST 返回 0x01/0x00 单字节，验签失败不得抛模块错误; bind=feature/rfc0003-cpp-core

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

**proposed**（`status: proposed`）；当前 checkout 已存在本地实现入口与模块本地错误码声明，但未发现核心维护者批准证据，因此不得改为 approved，也不得作为 release gate 放行依据。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

取得 approved，冻结 Commons RSA/EC/ECIES 向量，并由主验收链确认本地 DSL / C API / Core / SDK / 矩阵入口与 Commons 桥接一致。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

P0 与 mbedTLS 单一后端已落地；batch-1 本地 DSL / IR / IDL / C API / Core / 测试入口已出现在 checkout 中，`INVALID_KEY` / `INVALID_SIGNATURE` / `UNSUPPORTED_CURVE` 已作为 `crypto` 模块本地错误码进入生成面；但 RFC 仍 proposed，Commons PEM/DER、曲线 id、ECIES wire 与失败语义向量尚未冻结，release / 治理仍阻塞。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-06-29 | 明确本批状态收口只覆盖 OFSL 仓内治理与本地入口记录，不修改 OpenFSN-Commons。
- 1.2 | 2026-06-29 | 对齐 batch-1 模块本地错误码事实：`INVALID_KEY` / `INVALID_SIGNATURE` / `UNSUPPORTED_CURVE` 已进入 DSL / IR / IDL / C API，但 RFC 仍 proposed。
- 1.1 | 2026-06-29 | 对齐 phase0 状态：记录本地 batch-1 实现入口已存在，同时保留 RFC proposed 与 release 阻塞边界。
- 1.0 | 2026-06-27 | 首版 proposed：RSA + EC batch-1 契约、payload、错误码、权限、P5 与 Commons 边界。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc0003-doc: done: RFC 0003 正文与决策; type=doc; files=docs/rfc/0003-crypto-rsa-ec-batch1.md; tests=docs/rfc/0003-crypto-rsa-ec-batch1.md
- feature/rfc0003-dsl-contract: partial: 当前 checkout 已出现 crypto.ofsl.ts batch-1 方法入口；RFC approval 与生成产物一致性仍待主验收链确认; type=code; files=ofsl/dsl/modules/crypto/crypto.ofsl.ts; tests=tests/executable-contracts
- feature/rfc0003-error-registry: partial: INVALID_KEY/INVALID_SIGNATURE/UNSUPPORTED_CURVE 已在 DSL / IR / IDL / C API 生成面出现；`ofsl/registry/errors.json` 当前仅登记模块 range，不登记本地错误名；RFC approval 与 release 验收仍未放行; type=config; files=ofsl/dsl/modules/crypto/crypto.ofsl.ts,ofsl/idl/crypto/crypto.json,cpp/c_api/ofsn_crypto.h,ofsl/registry/errors.json; tests=scripts/quality/check-error-registry.mjs
- feature/rfc0003-cpp-core: partial: 当前 checkout 已出现 mbedTLS RSA/EC/ECIES Core 入口；release 仍需矩阵、SDK 与 Commons 向量验收; type=code; files=cpp/core/crypto/crypto_core.cpp; tests=tests/crypto/native/cpp_core_suite.cpp,tests/modules/crypto,tests/crypto/checkCryptoBatch1.mjs
- feature/rfc0003-p5-vectors: partial: 本地 batch-1 测试入口已存在；Commons interop 向量仍未冻结; type=config; files=tests/modules/crypto,tests/crypto/checkCryptoBatch1.mjs; tests=tests/modules/crypto/check-matrix.mjs,tests/crypto/checkCryptoBatch1.mjs
- feature/rfc0003-commons-bridge: blocked: Commons ofslNativeBridge RSA/EC 映射受 RFC approval 与 Commons 向量冻结阻塞; type=doc; files=docs/crypto/plan/0005-commons-crypto-ofsl-replacement.md; tests=OpenFSN-Commons ofslInterop.spec.ts

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0003-state-reconcile: pass: 已记录本地 batch-1 实现入口与模块本地错误码入口存在且 RFC 仍 proposed；release / 治理继续受 RFC approval 与 Commons 向量冻结阻塞; covers=policy/rfc0003-bytes-only,policy/rfc0003-mbedtls-only,policy/rfc0003-module-errors,policy/rfc0003-ecies-commons-align; reviewed=Codex; datetime=2026-06-29T04:05:00+08:00
- test/rfc0003-proposed-doc: pass: DecisionV1 结构合规，status=proposed 落盘; covers=policy/rfc0003-bytes-only,policy/rfc0003-mbedtls-only; reviewed=ofsl-plan; datetime=2026-06-27T18:00:00+08:00
- test/rfc0003-implementation: pending: 本地 DSL/Core/测试入口与模块本地错误码入口已存在；仍待 approved RFC、矩阵 / SDK 与 Commons 互通验收; covers=policy/rfc0003-bytes-only,policy/rfc0003-mbedtls-only,policy/rfc0003-module-errors,policy/rfc0003-permission-predeclared,policy/rfc0003-ecies-commons-align,policy/rfc0003-verify-byte-result; reviewed=ofsl-plan; datetime=2026-06-27T18:00:00+08:00
