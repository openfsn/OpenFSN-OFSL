---
id: ofsl-rfc-rfc-0005-noble-ofsl-replacement
type: doc.decision
protocol: aiep@1.0
template: DecisionV1
status: draft
module: docs
version: "1.0"
datetime: "2026-07-06T17:35:00+08:00"
---
# title [RFC-0005 以 OFSL crypto SDK 全量替代 OpenFSN 生态 @noble/*]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

本 RFC 提议在 OpenFSN 生态（OpenFSN-Commons / OpenFSN-APP）内，以 OFSL `crypto` 模块 SDK（Native + WASM 双轨、同源 C++ Core）分阶段替代全部 `@noble/ciphers`、`@noble/hashes`、`@noble/curves`、`@noble/post-quantum` 直接依赖；缺口原语经 add-only DSL 扩展或独立子 RFC 补齐后再迁移，最终从各仓库 `package.json` 移除 `@noble/*`。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 节 | 内容摘要 |
|---|---|
| `parent` | 上级治理文档 |
| `overview` | 背景、触发因素、Noble 消费面与问题范围 |
| `decision` | 分阶段迁移、缺口矩阵、已覆盖原语、P5 测试策略 |
| `alternatives` | 候选方案比较 |
| `consequences` | 影响与缓解 |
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

记录 OpenFSN 生态以 OFSL `crypto` SDK 分阶段替代 `@noble/*` 的架构决策、缺口矩阵、Phase 验收门禁与 P5 对拍策略，避免 Commons / APP 与 OFSL C++ Core 长期双轨实现。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OpenFSN 生态当前加密栈为「Commons 适配层 + `@noble/*` + Web Crypto 回退」。适配 SSOT 为 `@openfsn/crypto-adapters`；业务经 security / network 消费；OFSL `crypto.ofsl.ts` 已声明 P0 原语。

| Noble 域 | OFSL 状态 | Phase |
|---|---|---|
| ciphers AES-GCM | Covered（`aes256Gcm*`） | 1 ✓ |
| hashes SHA/HMAC/HKDF/PBKDF2 | Covered | 2 |
| hashes Keccak/Argon2 | Gap | 2b |
| curves secp256k1 | Partial（`ec*`） | 3 |
| curves Ed25519/X25519 | Gap | 3 |
| PQC ML-KEM-768 | Gap | 4 |

| 触发项 | 是否命中 | 说明 |
|---|---|---|
| `new_module` | 否 | 扩展既有 `crypto` |
| 生态依赖收敛 | **是** | 全量 Noble 替换须 RFC 记录缺口与 Phase 门禁 |

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 架构维护者、Commons / APP 包维护者、network E2E 联调负责人、审计者与 AI 协作代理。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

**在范围内**：Noble 适配器 → OFSL 桥接、security / network / APP 消费面、OFSL `crypto` add-only 扩展（Ed25519/X25519、Keccak-256、Argon2id、ML-KEM-768）、matrix / interop 验收。**不在范围内**：BIP 语义重写、OpenSSL FFI PQC 选型、业务 E2E 协议字段变更。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

**核心结论**：采用 **五阶段迁移**；每阶段 MUST 满足 P5 对拍与 Commons/APP 回归后再进入下一阶段；缺口原语 MUST NOT 在 Commons 永久保留 Noble——要么 OFSL add-only 补齐，要么独立 RFC 明确延期。

| 决策 | 论证 | 拒绝的替代方案 |
|---|---|---|
| Phase1 AES-GCM | 线格式已与 `aes256Gcm*` 对齐 | Big Bang 一次性替换 |
| Phase2 Hashes/KDF | 大部分原语已在 DSL | adapter 内永久混用 Noble |
| Phase3 Curves | secp256k1 可走 `ec*` | Commons 手写曲线 |
| Phase4 ML-KEM-768 | network 信封依赖 | 永久保留 `@noble/post-quantum` |
| Phase5 移除依赖 | 供应链收敛 | 仅禁 import 仍保留 npm 包 |
| Keccak 与 FIPS SHA3 分名 | `fipsSha3256` 不表示 Keccak | 静默映射 Keccak→FIPS SHA3 |

**浏览器路径**：Node 经 `@openfsn/ofsl-crypto-node`；browser 经 `@openfsn/ofsl-crypto` WASM；Noble 回退仅 Phase 内 `{ useOfsl: false }` 对拍。缺口明细见总卡 `0002-commons-ofsl-facade-bridge.md`。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 五阶段 OFSL 替换（本 RFC） | 是 | 风险可控；P4/P5 对齐 | 多 sprint | 推荐 |
| Noble 仅 browser | 否 | 改动小 | 违反 P5/P8 | 拒绝 |
| Commons 重写算法 | 否 | 无 OFSL 构建 | 永久分叉 | 拒绝 |
| Web Crypto 替代 Noble | 否 | 零 npm 加密包 | 无跨语言一致面 | 拒绝 |
| Keccak 用 FIPS SHA3 | 否 | 少一个 DSL | 语义错误 | 拒绝 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- 单一 Core：密码语义收敛到 OFSL C++ Core。
- P5 可验：matrix + interop 闭合跨语言行为。
- 供应链：Phase5 后移除 4 个 `@noble/*` 直接依赖。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- Ed25519/X25519 延期阻塞 E2E 与 APP `@noble/curves` 清零。
- secp256k1 raw↔DER 适配错误。
- PQC/Argon2 WASM 体积增大。
- APP vendored `@noble` 双轨增加 Phase5 成本。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- Phase3 前置 Ed25519/X25519；未就绪不进入 Phase3。
- secp256k1 adapter 单测 + Noble/OFSL 对拍后再切换。
- PQC/Argon2 独立 `.wasm` lazy load（H3）。
- Phase5 统一删除 vendored；Vite alias 指 OFSL WASM。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/noble-phase-gates: Phase N+1 MUST NOT 启动直至 Phase N 验收记录写入 `acceptanceRecords`; bind=feature/noble-replacement-phases
- policy/noble-no-keccak-map: MUST NOT 将 Keccak-256 调用映射到 `fipsSha3256`; bind=feature/crypto-keccak-gap
- policy/noble-adapter-facade: `@openfsn/crypto-adapters` Noble 类 MUST 在 Phase5 前变为 OFSL 委派或删除; bind=feature/noble-replacement-phases
- policy/crypto-bridge-dual-path: Commons 桥接 MUST 保持 Node 与 browser WASM 双路径; bind=feature/noble-replacement-phases
- policy/p5-interop-required: 每 Phase 切换的原语 MUST 有 matrix 向量 + Noble/OFSL 对拍 spec; bind=feature/noble-replacement-phases

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

**draft**（2026-07-06）；待核心维护者 review 后改 **accepted**。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

推进 Phase1–2 桥接（AES-GCM、Hashes/KDF）；Phase2b 缺口经 add-only DSL 或 RFC-0006+ 补齐。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Phase1 AES-GCM 已 commit；Phase2 `ofslHashesBridge` 进行中；Ed25519/X25519/ML-KEM/Keccak/Argon2 仍无 DSL。总卡：`docs/_cross-module/plan/0002-commons-ofsl-facade-bridge.md`。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0 | 2026-07-06 | 初版：五阶段 Noble 替换、缺口矩阵、P5 策略；对齐 DecisionV1。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/noble-replacement-phases: partial: Phase1–5 生态 Noble 替换; type=doc; files=docs/rfc/RFC-0005-noble-ofsl-replacement.md; tests=tests/modules/crypto/matrix.manifest.json
- feature/crypto-keccak-gap: pending: Keccak-256 add-only DSL; type=contract; files=ofsl/dsl/modules/crypto/crypto.ofsl.ts; tests=tests/modules/crypto/vectors/
- feature/crypto-ed25519-x25519-gap: pending: Ed25519/X25519 高层 API; type=contract; files=ofsl/dsl/modules/crypto/crypto.ofsl.ts; tests=tests/modules/crypto/vectors/
- feature/crypto-mlkem-gap: pending: ML-KEM-768 DSL+Core; type=contract; files=ofsl/dsl/modules/crypto/crypto.ofsl.ts; tests=tests/modules/crypto/vectors/
- feature/crypto-argon2-gap: pending: Argon2id DSL+Core; type=contract; files=ofsl/dsl/modules/crypto/crypto.ofsl.ts; tests=tests/modules/crypto/vectors/

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc-0005-decision-docs: pending: RFC DecisionV1 结构与缺口矩阵落盘; covers=policy/noble-phase-gates,policy/noble-no-keccak-map; reviewed=pending; datetime=2026-07-06T17:35:00+08:00
- test/noble-phase1-aes-gcm: pass: NobleCiphersAdapter / SecureStorage AES-GCM 默认 OFSL; covers=policy/crypto-bridge-dual-path,policy/p5-interop-required; reviewed=owner; datetime=2026-07-06T16:00:00+08:00
- test/noble-phase2-hashes: pending: NobleHashesAdapter OFSL bridge 与 interop spec; covers=policy/p5-interop-required,policy/noble-adapter-facade; reviewed=pending; datetime=2026-07-06T17:35:00+08:00
- test/noble-phase3-curves: pending: secp256k1 / Ed25519 / X25519 迁移; covers=policy/noble-phase-gates; reviewed=pending; datetime=2026-07-06T17:35:00+08:00
- test/noble-phase4-mlkem: pending: ML-KEM-768 OFSL DSL+Core; covers=policy/noble-phase-gates; reviewed=pending; datetime=2026-07-06T17:35:00+08:00
- test/noble-phase5-remove-deps: pending: 全生态移除 @noble/*; covers=policy/noble-adapter-facade; reviewed=pending; datetime=2026-07-06T17:35:00+08:00
