---
id: ofsl-crypto-plan-0008-deferred-crypto-algorithm-contracts
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: crypto
version: "1.1"
datetime: "2026-06-29T14:57:45+08:00"
---

# title [crypto 延后算法契约执行卡]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本执行卡约束 `crypto` 中尚未包装的 DHM / FFDH、Curve25519 / Curve448、HKDF extract / expand、PBKDF2-AES-CMAC、Argon2 / scrypt / bcrypt 与 PQC 算法族：先完成契约 / RFC / 后端支持判定，再进入 DSL-first 实现，禁止把不适合现有 payload 模型的能力强行塞成 bytes wrapper。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级路线图 |
| `overview` | 目的、背景、读者与边界 |
| `scope` | 延后算法清单、状态与允许改动面 |
| `implementationPlan` | 分阶段执行步骤 |
| `timeline` | 后续批次优先级 |
| `risks` | 契约、后端与安全风险 |
| `featureList` | 可追踪交付面 |
| `structuredRules` | 执行硬约束 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/crypto/plan/0007-ofsl-crypto-full-replacement-roadmap.md](0007-ofsl-crypto-full-replacement-roadmap.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本卡存在是为了把“已发现但未包装”的算法族从口头说明变成可审计执行队列。它明确每类算法为何不能在上一轮直接包装、进入实现前必须补什么契约、哪些能力因 mbedTLS 支持面不足保持 blocked，避免后续代理把未建模能力当作简单 add-only 函数补进 C API。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

2026-06-29 的 `crypto` mbedTLS 可直接映射原语补齐已完成，并通过 `node tests/modules/crypto/check-matrix.mjs --build`、`npm run ci` 与 `npm run audit`。剩余项的共同问题是：要么涉及参数协商、长期密钥 / 资源生命周期或新 wire 格式，要么 mbedTLS 3.6.3 默认支持面不足，不能沿用当前“一参 bytes payload -> bytes 返回”的简单包装模型直接发布。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL `crypto` 维护者、RFC 作者、后续实现代理与审计者。读者应从本文确认每个剩余算法族的当前状态、前置 RFC、允许改动面、禁止事项和最低验收命令。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本卡只覆盖 OFSL `crypto` 基础算法层的后续契约与实现计划，不把 BIP39 / BIP32、钱包派生、JWT、客户端认证策略、TLS 握手、X.509 证书链或密钥托管下沉到 OFSL Core。涉及后端新增或 mbedTLS config 扩展时，必须先走 RFC；在 RFC approved 前不得修改 `.ofsl.ts` 暴露公开 API。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### deferredInventory [延后算法清单]

| 算法族 | 当前状态 | 延后原因 | 下一步 |
|---|---|---|---|
| DHM / FFDH | 未公开 | 需要固定组参数、peer key 编码、私钥生命周期与 derive 语义；不应强行塞入现有单 buffer wrapper | 先写 RFC，裁定 group / key format / error 语义 |
| Curve25519 / Curve448 | 未公开 | Montgomery 曲线不等同现有 Weierstrass ECDSA / ECIES 路径；Curve448 支持面需实测 mbedTLS config | 先写 RFC，区分 X25519 / X448 key agreement 与签名族 |
| HKDF extract / expand | 未公开 | 现有 `hkdfSha256/512` 是一体化 derive；拆分 API 会暴露 PRK 与长度上限语义 | 写契约小卡，冻结 payload 与输出约束 |
| PBKDF2-AES-CMAC | 未公开 | 现有 PBKDF2 为 HMAC 系列；AES-CMAC PRF 不是现有 PKCS5 wrapper 的直接参数切换 | 先确认标准来源与 mbedTLS 可实现路径 |
| Argon2id / scrypt / bcrypt | blocked | mbedTLS 3.6.3 不支持，且属于密码哈希专用算法族 | 专业算法库选型 + RFC approved 前不得实现 |
| ML-KEM / ML-DSA / PQC | blocked | mbedTLS 3.6.3 不支持，安全与合规审计成本高 | 专业算法库选型 + RFC approved 前不得实现 |

### allowedScopes [允许改动面]

| 路径 | 允许动作 |
|---|---|
| `docs/crypto/plan/0008-deferred-crypto-algorithm-contracts.md` | 维护本执行卡 |
| `docs/rfc/**` | 新增或更新后续 RFC，需按治理流程审批 |
| `docs/crypto/plan/0007-ofsl-crypto-full-replacement-roadmap.md` | 同步批次状态，不直接批准实现 |
| `ofsl/dsl/modules/crypto/crypto.ofsl.ts` | 仅在对应 RFC / 契约 approved 后 add-only 修改 |
| `cpp/core/crypto/**` | 仅在 DSL / IR / IDL / C API 生成后补唯一手填实现 |
| `tests/crypto/**`、`tests/modules/crypto/**` | 补固定向量、负向向量与矩阵 smoke |

### forbiddenScopes [禁止改动面]

| 路径 / 层级 | 禁止原因 |
|---|---|
| `ofsl/ir/**`、`ofsl/idl/**` | 只能由 Compiler / EmitIDLPass 产出 |
| `dist/**` | SDK / C API 产物必须由 Generator 直出 |
| 未批准第二 crypto 后端 | 违反 H5 / P4，且会破坏 Native / WASM 同源审计 |
| Core 中的钱包 / 协议 / 认证策略 | 违反 P11，只能留在 Commons 或上层业务 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### phase0-document-baseline [阶段 0：执行卡落盘]

- [x] 建立本执行卡，明确剩余项不是上一轮遗漏的简单包装，而是契约 / RFC / 后端支持面问题。
- [x] 在 `0003-crypto-overview.md` 中登记本卡，保证后续入口可发现。
- [x] 跑 `npm run audit`，确认文档结构与治理绑定通过。

### phase1-contract-only-items [阶段 1：只需契约冻结的能力]

- [ ] 为 HKDF extract / expand 编写契约小节或 RFC，明确 `extract(salt, ikm) -> prk`、`expand(prk, info, len) -> okm` 的 payload 编码、最大长度、空 salt / info 语义和错误码。
- [ ] 为 PBKDF2-AES-CMAC 确认标准来源、PRF 定义、输入编码、迭代次数边界、输出长度边界；若 mbedTLS 无直接 API，必须记录组合实现是否仍满足单一 mbedTLS 后端。
- [ ] 契约 approved 后，从 `.ofsl.ts` add-only 修改，运行 Compiler / Generator，补 Native / WASM / matrix 向量。

### phase2-key-agreement-items [阶段 2：参数协商与 key format 能力]

- [ ] 为 DHM / FFDH 编写 RFC，裁定 group 表、public key 编码、private key 是否作为 bytes 输入或 resource、derive 输出长度、错误码与跨语言向量。
- [ ] 为 X25519 / X448 编写 RFC，裁定 raw key / DER key、Curve25519 与 Curve448 支持面、是否与现有 ECDH 共用方法或新增方法。
- [ ] RFC approved 后再进入 DSL-first 实现；不得先写 C++ Core 再倒推契约。

### phase3-backend-blocked-items [阶段 3：后端缺失能力]

- [ ] Argon2id / scrypt / bcrypt 保持 blocked，直到专业算法库选型、双轨同源构建、许可证、审计策略和 RFC 同时通过。
- [ ] ML-KEM / ML-DSA / PQC 保持 blocked，直到专业算法库选型、参数集、测试向量、合规口径和 RFC 同时通过。
- [ ] 在 blocked 状态期间，Commons 可保留上层实现或容器语义，但不得宣称 OFSL Core 已提供对应实算法。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| 0 | 执行卡与索引落盘 | 2026-06-29 | `0008-deferred-crypto-algorithm-contracts.md`、`0003-crypto-overview.md` |
| 1 | HKDF / PBKDF2-CMAC 契约冻结 | 待排期 | RFC 或契约小节、固定向量 |
| 2 | DHM / FFDH / X25519 / X448 RFC | 待排期 | RFC、key format、group / curve 表 |
| 3 | blocked 算法库选型 | 待 RFC | Argon2/PQC 专业库评估与 RFC |
| 4 | DSL-first 实现 | RFC approved 后 | `.ofsl.ts`、IR/IDL、C API、Core、SDK、矩阵测试 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| 把 DHM / X25519 当成普通 bytes 函数 | key format 与生命周期不可审计 | RFC 先冻结资源模型和 wire 格式 |
| HKDF extract / expand 暴露 PRK 后被误用 | 安全边界变弱 | API 注释与测试明确用途、长度上限和错误码 |
| PBKDF2-AES-CMAC 标准来源不清 | 产生非互操作实现 | 先确认标准和固定向量，禁止自创语义 |
| 引入第二 crypto 库补 Argon2/PQC | 违反 H5/P4 与双轨审计 | 专业库选型必须 RFC approved |
| Commons 侧提前切换 | 生态运行时失败 | OFSL 矩阵与 Commons parity 通过前不得移除回退 |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/deferred-card: done: 延后算法契约执行卡落盘; type=doc; files=docs/crypto/plan/0008-deferred-crypto-algorithm-contracts.md; tests=docs/crypto/plan/0008-deferred-crypto-algorithm-contracts.md
- feature/overview-index-sync: done: crypto 总览卡已登记 0008 入口; type=doc; files=docs/crypto/plan/0003-crypto-overview.md; tests=docs/crypto/plan/0003-crypto-overview.md
- feature/hkdf-extract-expand-contract: pending: HKDF extract / expand 契约冻结; type=doc; files=docs/rfc,ofsl/dsl/modules/crypto/crypto.ofsl.ts; tests=tests/modules/crypto/vectors
- feature/pbkdf2-aes-cmac-contract: pending: PBKDF2-AES-CMAC 标准来源与契约冻结; type=doc; files=docs/rfc,ofsl/dsl/modules/crypto/crypto.ofsl.ts; tests=tests/modules/crypto/vectors
- feature/ffdh-montgomery-rfc: pending: DHM / FFDH / X25519 / X448 RFC; type=doc; files=docs/rfc; tests=tests/modules/crypto/vectors
- feature/password-hash-backend: blocked: Argon2 / scrypt / bcrypt 待专业算法库选型与 RFC; type=doc; files=docs/rfc; tests=
- feature/pqc-backend: blocked: ML-KEM / ML-DSA / PQC 待专业算法库选型与 RFC; type=doc; files=docs/rfc; tests=

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc-before-dsl: 本卡列出的 HKDF extract / expand、PBKDF2-AES-CMAC、key agreement、password hash 与 PQC 能力在契约或 RFC approved 前不得修改 `.ofsl.ts`; bind=feature/hkdf-extract-expand-contract,feature/pbkdf2-aes-cmac-contract,feature/ffdh-montgomery-rfc,feature/password-hash-backend,feature/pqc-backend
- policy/no-forced-bytes-wrapper: 涉及 group、curve、PRK、长期密钥或 resource 语义的能力不得强行伪装成未说明的单 buffer API; bind=feature/hkdf-extract-expand-contract,feature/pbkdf2-aes-cmac-contract,feature/ffdh-montgomery-rfc
- policy/single-backend-only: 新增实现必须保持 Native / WASM 同一后端；第二 crypto 库或平台分叉必须先 RFC; bind=feature/password-hash-backend,feature/pqc-backend
- policy/blocked-explicit: mbedTLS 当前不支持的 Argon2 / scrypt / bcrypt / PQC 必须标记 blocked，不得写成小实现缺口; bind=feature/password-hash-backend,feature/pqc-backend
- policy/generated-artifacts-only: IR / IDL / SDK / C API 产物必须由 Compiler / Generator 生成，禁止手改; bind=feature/hkdf-extract-expand-contract,feature/pbkdf2-aes-cmac-contract,feature/ffdh-montgomery-rfc

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/deferred-card-audit: pass: `0003-crypto-overview.md` 已登记本卡入口，且本轮复跑 `npm run audit` 通过；本记录只证明文档治理闭合，不声明任何延后算法已实现; covers=policy/rfc-before-dsl,policy/no-forced-bytes-wrapper,policy/generated-artifacts-only; reviewed=Codex; datetime=2026-06-29T14:57:45+08:00
- test/deferred-card-created: pass: 已建立延后算法契约执行卡，明确哪些能力需契约 / RFC / 后端选型，未宣称实现完成; covers=policy/rfc-before-dsl,policy/no-forced-bytes-wrapper,policy/blocked-explicit; reviewed=Codex; datetime=2026-06-29T14:41:27+08:00
- test/deferred-implementation: pending: 尚未进入 DSL / C++ Core 实现；需先完成本卡 phase1 / phase2 / phase3 对应前置项; covers=policy/rfc-before-dsl,policy/generated-artifacts-only; reviewed=Codex; datetime=2026-06-29T14:41:27+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active；本卡处于文档约束阶段，尚未批准任何新增 DSL / C++ Core 实现。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是把剩余算法族拆成可审计的契约 / RFC / 后端选型工作，防止后续直接补 C++ wrapper 或手改生成产物。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成：延后算法清单、允许 / 禁止改动面、分阶段计划、blocked 规则、`0003-crypto-overview.md` 索引同步与 `npm run audit` 复验。待处理：后续分别推进 HKDF/PBKDF2-CMAC 契约、FFDH/Montgomery 曲线 RFC、Argon2/PQC 专业算法库选型。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1 | 2026-06-29 | 修正文档状态漂移：索引同步与 `npm run audit` 已完成；同时把 `.ofsl.ts` 前置约束覆盖到 HKDF extract / expand 与 PBKDF2-AES-CMAC。
- 1.0 | 2026-06-29 | 新增延后算法契约执行卡，覆盖 DHM / FFDH、Curve25519 / Curve448、HKDF extract / expand、PBKDF2-AES-CMAC、Argon2 / scrypt / bcrypt 与 PQC 的前置契约、RFC 和 blocked 规则。
