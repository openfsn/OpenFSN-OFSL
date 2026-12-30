---
id: ofsl-crypto-botan-coverage-matrix-and-contract-split-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: crypto
version: "1.1"
datetime: "2026-07-18T14:29:23+08:00"
---

# title [Botan 覆盖矩阵与 crypto 契约拆分方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围 |
| `implementationPlan` | 实施方案 |
| `timeline` | 里程碑 |
| `risks` | 风险 |
| `structuredRules` | 约束规则 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/crypto/plan/0003-crypto-overview.md](0003-crypto-overview.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文用于把“是否封装 Botan 全部算法”收敛为可执行、可审计的 `crypto` 覆盖矩阵与契约拆分计划。目标不是暴露 `Botan` 品牌 API，而是按 OFSL 公共能力、宿主需求、安全等级和可测试性决定哪些算法进入 `crypto` 契约、哪些需要 RFC、哪些明确不封装。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前 `crypto` C++ Core 的单一后端已收敛为 vendored Botan，既有公开能力已通过 Native / WASM / SDK matrix 多轮本地验收；但 Botan 上游算法面远大于 OFSL 当前契约。继续扩展前必须先冻结覆盖矩阵、契约单元边界和 family-by-family 验收规则，避免把“Botan 全库”变成无边界前置条件。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 `crypto` 维护者、后续实现代理、审计者，以及依赖 `crypto baseline` 的 `storage` / `network` / `platform` 模块作者。读者需要确认哪些算法阻塞其它模块、哪些只是增强项、哪些必须先 RFC。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文覆盖 Botan 能力盘点、OFSL `crypto` 契约单元拆分、P0/P1/P2/RFC 分层、测试矩阵和实施顺序。本文不批准新增公开 `botan` 模块，不要求封装 Botan 上游全量 API，不允许在 SDK 或 Commons 手写算法绕过 `crypto.ofsl.ts`，不把未实现算法写成完成。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### moduleBoundary [模块边界]

| 层级 | 决策 | 边界 |
|---|---|---|
| 顶层模块 | 不新增公开 `botan` 模块 | `Botan` 是 Core 后端，不是公共契约 |
| SDK 模块 | 继续使用 `crypto` | 用户消费 OpenFSN crypto 能力，不消费 Botan API |
| 组合方式 | 一个 `crypto` SDK module 显式组合多个契约单元 | 组合只发生在 SDK/manifest 层；每个契约单元独立 IR / IDL / C ABI / WASM |

### contractUnits [契约单元]

| 契约单元 | 初始迁移方法 | 状态 |
|---|---|---|
| `crypto_hash` | `sha1Legacy`、`sha224`、`sha256`、`sha384`、`sha512`、`md5Legacy`、`ripemd160Legacy`、`fipsSha3*`、`keccak256` | 已实现，待从单体契约迁移 |
| `crypto_mac` | `hmacSha256`、`hmacSha512`、`cmacAes128`、`cmacAes256`、`poly1305Mac` | 已实现，待从单体契约迁移 |
| `crypto_kdf` | `hkdfSha256`、`hkdfSha512`、`pbkdf2Sha256`、`pbkdf2Sha512`、`argon2idDerive` | 已实现，待从单体契约迁移 |
| `crypto_symmetric` | `encrypt` / `decrypt` AES-GCM 别名、AES-GCM/CBC/CTR/CCM、ChaCha20、ChaCha20-Poly1305 | 已实现，待从单体契约迁移 |
| `crypto_asymmetric` | RSA keygen、OAEP、PKCS1v1.5、PSS | 已实现，待从单体契约迁移 |
| `crypto_ecc` | EC keygen、ECDSA、ECDH、Ed25519、X25519、ECIES | 已实现，待从单体契约迁移 |
| `crypto_keyformat` | PEM / DER / SPKI / PKCS8 / JWK import/export | 先做 coverage matrix，再决定独立单元或并入 asymmetric/ecc |
| `crypto_pqc` | ML-KEM / ML-DSA 候选 | RFC accepted 前不得创建实现单元 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [ ] 冻结契约单元清单：以本文 `contractUnits` 为初版，确认 `crypto_hash` / `crypto_mac` / `crypto_kdf` / `crypto_symmetric` / `crypto_asymmetric` / `crypto_ecc` 是 P0 baseline 拆分单元。
- [ ] 建立 Botan 覆盖矩阵：逐项列出 Botan family、OFSL 分层、进入/拒绝理由、目标契约单元、测试向量来源、Native/WASM 支持、SDK target 状态。
- [ ] 固定 `crypto baseline`：把已实现的 hash/mac/kdf/symmetric/asymmetric/ecc 能力标为 P0 baseline，不再误写为未实现；P1/P2 不作为全局前置。
- [ ] 写契约拆分 ADR：选择“一个 `crypto` SDK module 显式组合多个契约单元”，拒绝公开 `botan` 模块和单文件无限膨胀。
- [ ] 迁移现有 DSL 入口：从当前 `crypto.ofsl.ts` 拆出 family 契约单元；每个单元保持单 `.ofsl.ts`、单 service、独立 IR/IDL/C ABI/WASM。
- [ ] 更新 registry / manifest：让 `crypto` SDK module 显式组合 family 单元；禁止 glob、目录顺序或 partial class 隐式合并。
- [ ] 拆分 Core 文件：保持现有 `cpp/core/crypto/crypto_digest.cpp`、`crypto_hmac.cpp`、`crypto_kdf.cpp` 等 family 文件边界，补齐与新契约单元的一一映射。
- [ ] 建立 family 测试命令：新增 `test:crypto-hash`、`test:crypto-mac`、`test:crypto-kdf`、`test:crypto-symmetric`、`test:crypto-asymmetric`、`test:crypto-ecc`，PQC 仅 RFC 后新增。
- [ ] 按 family 逐批闭合迁移：每批必须完成 DSL、IR、IDL、Generator、C API、Core、SDK、WASM/Native、matrix、`ci:fast` 和 `audit`。
- [ ] 建立 P1/P2/RFC backlog：不阻塞 `storage` / `network` / `platform`，但保留算法、依赖、体积、安全审计和 RFC 触发记录。
- [ ] 建立禁止清单：标记不安全、废弃、内部工具或 OFSL 无明确消费场景的 Botan 能力，防止后续代理误封装。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| M0 | 冻结覆盖矩阵与非目标 | 第 1 批 | Botan coverage matrix、禁止清单、P0 baseline |
| M1 | 契约拆分决策 | 第 1 批 | ADR / Plan 更新，明确 `crypto` SDK module 组合多个契约单元 |
| M2 | Hash/MAC/KDF 迁移 | 第 2 批 | 从已实现方法迁移到 `crypto_hash` / `crypto_mac` / `crypto_kdf`，保持向量全绿 |
| M3 | Symmetric 迁移 | 第 3 批 | 从已实现方法迁移到 `crypto_symmetric`，保持 AES/ChaCha/AEAD 跨 target 通过 |
| M4 | Asymmetric/ECC 迁移 | 第 4 批 | 从已实现方法迁移到 `crypto_asymmetric` / `crypto_ecc`，同步 key format 决策 |
| M5 | v2 模块解锁 | 第 4 批后 | `crypto baseline` 验收记录，允许依赖方继续实现 |
| M6 | P1/P2/RFC 队列 | 后续 | PQC、PKI、BIP、legacy 能力分开决策 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解 |
|---|---|
| “全封装 Botan”范围无限膨胀 | 先冻结覆盖矩阵；没有 OFSL 消费场景或安全验收来源的能力不进入 P0 |
| 公共 API 泄漏 Botan 命名或类型 | 公开面只用 OpenFSN 命名；Botan 类型只存在于 Core 内部 |
| 单个 `crypto.ofsl.ts` 继续膨胀 | 按 H1 显式组合多个契约单元；每单元独立 IR/IDL/C ABI/WASM |
| PQC / BIP / PKI 影响 ABI 与依赖 | RFC accepted 前不得新增 DSL、C API、Core 或 SDK |
| 只做 Native，遗漏 WASM 或 SDK target | 每批必须通过 Native/WASM/SDK matrix；任一 target 缺失不得标 done |
| 其它模块被长期阻塞 | 只把 P0 baseline 设为前置；P1/P2/RFC 不阻塞 v2 模块 |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/no-public-botan-module: 不得新增公开 `botan` 模块或在 SDK 公共类型中暴露 Botan 命名; bind=feature/contract-split-plan,feature/botan-coverage-matrix
- policy/coverage-before-implementation: 新增算法实现前必须先登记 coverage level、进入理由、测试向量来源和 target 覆盖; bind=feature/botan-coverage-matrix
- policy/baseline-only-blocks-v2: 只有 P0 baseline 可阻塞依赖模块，P1/P2/RFC 能力不得作为全局前置; bind=feature/crypto-baseline-gate
- policy/dsl-first-family: 每个 family 必须从 `.ofsl.ts` 契约单元发起，经 IR/IDL/Generator/C API/Core/SDK 生成链闭合; bind=feature/family-contract-units
- policy/matrix-per-family: 每个 family 必须有权威向量、负例、边界输入和跨 target matrix; bind=feature/family-test-gates
- policy/no-regression-during-split: 拆分契约单元不得降低已实现 hash/mac/kdf/symmetric/asymmetric/ecc 能力的公开方法、错误码、线格式或测试向量覆盖; bind=feature/family-contract-units,feature/family-test-gates
- policy/rfc-for-high-risk: PQC、PKI、BIP、ABI breaking 或新增依赖边必须 RFC accepted 后实施; bind=feature/p1-p2-rfc-backlog

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/botan-coverage-matrix: pending: 建立 Botan 能力到 OFSL 分层的覆盖矩阵; type=doc; files=docs/crypto/plan/0010-botan-coverage-matrix-and-contract-split-plan.md; tests=docs/crypto/plan/0010-botan-coverage-matrix-and-contract-split-plan.md
- feature/crypto-baseline-gate: pending: 固定可阻塞 v2 模块的 P0 baseline; type=doc; files=docs/crypto/plan/0010-botan-coverage-matrix-and-contract-split-plan.md; tests=docs/crypto/plan/0010-botan-coverage-matrix-and-contract-split-plan.md
- feature/contract-split-plan: partial: 已记录 `crypto` SDK module 显式组合 family 契约单元的初版清单，待 ADR 和 registry 方案落地; type=doc; files=docs/crypto/plan/0010-botan-coverage-matrix-and-contract-split-plan.md; tests=docs/crypto/plan/0010-botan-coverage-matrix-and-contract-split-plan.md
- feature/family-contract-units: pending: 拆分 hash/mac/kdf/symmetric/asymmetric/ecc 等 DSL 契约单元; type=code; files=ofsl/dsl/modules/crypto,ofsl/registry/modules.json; tests=npm run check:compiler,npm run check:generator
- feature/family-unit-inventory: done: 本方案登记 hash/mac/kdf/symmetric/asymmetric/ecc/keyformat/pqc 契约单元与初始迁移方法; type=doc; files=docs/crypto/plan/0010-botan-coverage-matrix-and-contract-split-plan.md; tests=docs/crypto/plan/0010-botan-coverage-matrix-and-contract-split-plan.md
- feature/family-test-gates: pending: 建立 family-by-family 单元与集成测试入口; type=code; files=package.json,tests/modules/crypto,tests/crypto; tests=npm run test:matrix:crypto,npm run ci:fast
- feature/p1-p2-rfc-backlog: pending: 建立 P1/P2/RFC 队列并明确不阻塞 v2 模块; type=doc; files=docs/crypto/plan/0010-botan-coverage-matrix-and-contract-split-plan.md; tests=docs/crypto/plan/0010-botan-coverage-matrix-and-contract-split-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/contract-unit-inventory-added: pending: 已将方案更新为按契约单元拆分，并明确 hash/mac/kdf/symmetric/asymmetric/ecc 是已实现能力的迁移单元；尚未实施 DSL / registry / matrix 拆分; covers=policy/no-public-botan-module,policy/dsl-first-family,policy/no-regression-during-split; reviewed=Codex; datetime=2026-07-18T14:29:23+08:00
- test/family-unit-inventory-doc: pass: `contractUnits` 已登记 hash/mac/kdf/symmetric/asymmetric/ecc/keyformat/pqc 契约单元与初始迁移方法；本验收只覆盖方案清单写入，不代表 DSL / registry / matrix 拆分已实施; covers=policy/no-public-botan-module,policy/dsl-first-family,policy/no-regression-during-split; reviewed=Codex; datetime=2026-07-18T14:29:23+08:00
- test/plan-created: pending: 已创建方案文档，尚未实施 coverage matrix、契约拆分或 family 测试门禁; covers=policy/no-public-botan-module,policy/coverage-before-implementation,policy/baseline-only-blocks-v2; reviewed=Codex; datetime=2026-07-18T14:00:23+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

draft；本方案已补充 family 契约单元初版清单，尚未开始代码拆分。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是先按 `crypto_hash` / `crypto_mac` / `crypto_kdf` / `crypto_symmetric` / `crypto_asymmetric` / `crypto_ecc` 迁移已实现能力，再用 coverage matrix 决定 `crypto_keyformat`、`crypto_pqc` 和其它 P1/P2/RFC 能力。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成：建立方案文档并明确不新增公开 `botan` 模块、不封装 Botan 全库、不把 P1/P2/RFC 作为 v2 模块前置；已补入契约单元初版清单，标明 hash/mac/kdf/symmetric/asymmetric/ecc 是已实现能力迁移，不是重新实现。待处理：coverage matrix 逐项填充、契约拆分 ADR、registry 显式组合、family 测试命令、P0 baseline 验收记录。2026-09-30（实施后回归补充；仅记录当前 active Crypto）：5 个通用 AES 向量只将 method 迁至 canonical `aes256GcmEncrypt`/`aes256GcmDecrypt`，payload/expect 不变；3 个 `randomBytes` 向量随已删除 API 退出 active，不提供替代 API、alias 或 fallback；因此 matrix 由 150 降至 144 个用例（CPP72/WASM72），`node tests/framework/matrix-runner.mjs crypto` exit 0、144/144 noSkip。两个 focused tests 先 RED（8 个 inactive-call 失败），修正后 GREEN 4/4 exit 0。Plan 仍为 draft，Botan coverage、contract split 与 family gates 均保留 pending；本记录不代表启动拆分或 release GO。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1 | 2026-07-18 | 补充 family 契约单元初版清单，明确 hash/mac/kdf/symmetric/asymmetric/ecc 为已实现能力迁移单元。
- 1.0 | 2026-07-18 | 初建 Botan 覆盖矩阵与 `crypto` 契约拆分方案，固定 P0/P1/P2/RFC 分层和非公开 `botan` 模块边界。
