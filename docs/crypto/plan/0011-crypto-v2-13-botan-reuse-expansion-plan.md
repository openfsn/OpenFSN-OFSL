---
id: ofsl-crypto-plan-0011-v2-13-botan-reuse-expansion
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: crypto
version: "0.5.0"
datetime: "2026-12-09T09:40:00+08:00"
---

# title [v2.13.0 crypto 复用 Botan 3 补齐 BLAKE2b、scrypt、CSPRNG、PKCS#8/PEM/DER/JWK 与解耦 X.509 实施方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

在不新增任何第三方开源库与严格保护 `0001`–`0009` 历史计划及 `2.10.1` 固定槽的前提下，拆分为 Track A（`v2.13.0` 必达，复用 `third_party/botan` 3.7.1 补齐 BLAKE2b、scrypt、CSPRNG `randomInt`/`randomFloat`/`uuidV4`、PKCS#8 加密、PEM/DER 与自封 JWK，并扩 `RFC-0042` `full` 最小白名单；**已删 PKCS#12**）与 Track B（`v2.13.x` 独立 PKI RFC 轨 X.509）。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 指向 `Plan0009` 语言级标准库演进总方案 |
| `overview` | 本方案目的、背景、目标读者与不可变边界 |
| `scope` | Botan 3 补齐能力矩阵、CSPRNG 并入、`full` 白名单与写集 |
| `implementationPlan` | K0 至 K3 四阶段批量封装、独立向量与三槽验收步骤 |
| `timeline` | 各阶段里程碑、预计节奏与交付物 |
| `risks` | 非恒定时间、WASM 体积、白名单锁与随机偏差风险缓解 |
| `structuredRules` | 本方案强约束规则 `policy/*` |
| `featureList` | 契约扩展、Botan 3 Core 封装、Wycheproof 向量与三端交付清单 |
| `acceptanceRecords` | 方案起草与各阶段验收记录 |
| `currentStatus` | 当前阶段、目标与进度摘要 |
| `versionHistory` | 修订历史 |
## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan0009 语言级标准库演进总方案](../../_cross-module/plan/0009-ofsl-language-stdlib-evolution-master-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

在 `v2.13.0` 批次聚焦 `crypto.ofsl.ts` 真实缺口并拆为两条解耦轨道：**Track A（`v2.13.0` 必达）**在单体 `crypto.ofsl.ts` `add-only` 复用 `third_party/botan` 3.7.1 补齐 BLAKE2b、scrypt、CSPRNG（`randomInt`/`randomFloat`/`uuidV4`）、PKCS#8 加密、PEM/DER 与 Core 自封 JWK（**已彻底删除 PKCS#12**），同步扩展 `RFC-0042` 冻结 `full` profile 最小白名单；**Track B（`v2.13.x` 独立 PKI RFC 轨）**承接 X.509 而不阻断发版。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`crypto.ofsl.ts`（`v2.10` 基线）已落地 Ed25519、X25519、ECDSA、RSA-PSS/OAEP、ChaCha20-Poly1305、SHA-3、Argon2id、PBKDF2/HKDF 与 `ConstantTime.equal`。Botan 3.7.1 无 `PKCS12_Container` 与原生 JWK，故删 PKCS#12、自封 JWK，X.509 独立拆轨。协同 `Plan0038`：`deterministic_random` 仅留非安全 `Engine`，CSPRNG 归 Track A；`crypto/0010` 多契约单元拆分延后至后续专项批次。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

`crypto` 契约与 Core 开发者、安全合规评审人员、构建/体积优化维护者与独立只读审计者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

严格零新增开源库；禁改冻结 `0001`–`0010` 历史计划、`2.10.1` 固定槽及受 `check:botan-baseline-lock` 锁定的 `smoke.json`/`attack.json`；`v2.13.0` 先在单体 `crypto.ofsl.ts` `add-only` 交付 Track A（`crypto/0010` 拆分延后），同步 `modulesProfileExpectations.test.mjs`（更新 `crypto: 70` 计数）；Track A 新增方法统一标 `@ofsl.thread_safe true`，无状态 CSPRNG 权限与 `foundation.SecureRandom` 对齐（`requires=[]`、`authorization_route: legacy_literal`），密钥/KDF 沿用 `crypto.*`；Track B(X.509) 受 `Plan0010` `policy/rfc-for-high-risk` 门控独立推进；全部标 `@ofsl.target_support web=supported`。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### botanCapabilityMatrix [Track A/B 解耦矩阵与 Botan 3 真实边界（均 `web=supported`，Track A 统一 `@ofsl.thread_safe true`）]

| 轨道与能力域 | 新增公开契约（`VIR-023` `public_subject`+`closedVerbs`） | Botan 3 / Core 边界 | 门禁与安全说明 |
|---|---|---|---|
| **Track A（`v2.13.0`）**：安全随机（CSPRNG） | `randomInt` / `randomFloat` / `uuidV4`（`generate`） | 复用实仓 `ofsn_random_fill`（`cpp/runtime/ofsn_random.h`）或线程安全封装的 Botan CSPRNG；`uuidV4` 对齐 `crypto.randomUUID` | 标 `@ofsl.thread_safe true`；**无状态 CSPRNG 与 `foundation.SecureRandom` 对齐（`requires=[]`、`authorization_route: legacy_literal`）**，禁改 Foundation 7 符号 |
| **Track A（`v2.13.0`）**：哈希与 KDF | `BLAKE2b`(256/512)；`scrypt`(内存`<=64MiB`,N`<=2^20`,r`<=16`,p`<=8`,输出`<=1MiB`)（`derive`/`generate`） | `Botan::HashFunction`、`Botan::PasswordHashFamily` | 标 `@ofsl.thread_safe true`；沿用 `crypto.*`；单体 `crypto.ofsl.ts` `add-only`；离线 `configure.py` 刷新 `RFC-0042` `full` 白名单 |
| **Track A（`v2.13.0`）**：密钥格式与 JWK | PKCS#8 加密、PEM/DER（`<=1MiB`）、**JWK（RFC 7517）**（`encode`/`decode`） | PKCS#8/PEM/DER 复用 `Botan::PKCS8`/`X509`；**JWK 提取分量+Base64URL+canonical JSON 自封** | 标 `@ofsl.thread_safe true`；沿用 `crypto.*`；禁称“Botan 原生 JWK”；**已彻底删除 PKCS#12** |
| **Track B（`v2.13.x`）**：X.509 | 证书解析、链校验（链深 16）、自签 | `Botan::X509_Certificate`、`Cert_Store` | 受 `Plan0010` `policy/rfc-for-high-risk` 门控独立交付，**不阻断 `v2.13.0`** |
| **既有基线（`v2.10`）** | Ed25519、X25519、ECDSA、RSA、ChaCha20、SHA-3、Argon2id、PBKDF2/HKDF、`ConstantTime.equal` | `crypto.ofsl.ts` 既有 Botan 3 实现 | 严禁重复定义，仅作基线回归 |

### writeSet [精确修改写集]

| 层级 | 路径 | 改造说明 |
|---|---|---|
| 契约与合龙 | `ofsl/dsl/modules/crypto/crypto.ofsl.ts`（`add-only` 含 CSPRNG）；Integrator 独占 `openfsn.package.json`、`ofsl/registry/*.json`、`tests/migration/v2/modulesProfileExpectations.test.mjs`（更新 `crypto: 70` 计数）与 `modulesReceiptHandoff.test.mjs` | 与 `crypto/0010` 明确解耦（多契约单元拆分延后至后续专项批次，严守不改 `0010` 历史计划）；守 `Plan0009` 唯一 Integrator |
| Core 与白名单 | `cpp/core/crypto/`、`cmake/`/`CMakeLists.txt`、`third_party/botan/` 冻结清单 | 基于 `ofsn_random_fill`/线程安全 Botan CSPRNG/BLAKE2b/scrypt/PKCS#8/PEM/DER 与自封 JWK 实现；离线 `configure.py` 扩 `full` 最小白名单并过 `check:botan-baseline-lock` |
| 向量与三槽 | **独立 `tests/modules/crypto/vectors/v213-expansion.json`**、`ofsl/registry/modules.json`、纯净三槽（`ts/`/`js/`/`types/{default,web}/`） | **严禁改 `smoke.json`/`attack.json`**；补负向测试、`profile=crypto` 打包与三槽消费验收 |
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### stageK0 [阶段 K0：双轨门禁解耦与红线 12 开发前确认]

- [ ] **K0.1 Track A/B 解耦门禁**：确认 `v2.11.0`/`v2.12.0` 就绪与 `crypto/0010` 解耦（`v2.13.0` 在单体 `crypto.ofsl.ts` `add-only` 交付 Track A，多单元拆分延后）；`Track B`（X.509）受 `policy/rfc-for-high-risk` 门控排 `v2.13.x`。
- [ ] **K0.2 红线 12 开发前确认**：确认 Track A 复用 `ofsn_random_fill`（`cpp/runtime/ofsn_random.h`）/线程安全 Botan 3.7.1（BLAKE2b/scrypt/PKCS#8/PEM/DER）、`full` 白名单与自封 JWK（已删 PKCS#12），确认无状态 CSPRNG（`requires=[]`/`legacy_literal`）与密钥/KDF（`crypto.*`）权限边界。

### stageK1 [阶段 K1：Track A 单次契约冻结与代码生成]

- [ ] **K1.1 交变更单、刷新白名单并扩契约**：按 `Plan0009` 唯一 Integrator 交单；核对 `VIR-023` `public_subject`+`closedVerbs`（`generate`/`derive`/`encode`/`decode` 等）映射与硬预算（DER/PEM `<=1MiB`、`scrypt` `<=64MiB`），单体 `crypto.ofsl.ts` `add-only` 扩 Track A 并统一标 `@ofsl.thread_safe true`、`web=supported`（无状态 CSPRNG 设 `requires=[]`/`legacy_literal`）；离线 `configure.py` 刷新 `RFC-0042` `full` 白名单。
- [ ] **K1.2 单次生成与门禁**：跑 `compile-dsl` + `generate-from-idl`，过 `check:{compiler,generator,sdk-purity,botan-baseline-lock}` 与 `validate:schema`。

### stageK2 [阶段 K2：Botan 3 Core 与自封 JWK 实现]

- [ ] **K2.1 封装 CSPRNG、Botan 3 与 JWK**：在 `cpp/core/crypto/` 用 `ofsn_random_fill`（`cpp/runtime/ofsn_random.h`）或线程安全封装的 Botan CSPRNG 实现 `randomInt`（拒绝采样）/`randomFloat`/`uuidV4`（对齐 `crypto.randomUUID`），封装 BLAKE2b/scrypt/PKCS#8/PEM/DER；**JWK（RFC 7517）由分量+Base64URL+canonical JSON 自封**（H5 对称，无 PKCS#12）。
- [ ] **K2.2 安全内存清理**：私钥/口令/盐用 `Botan::secure_vector` 擦除，跨边界走 P6 分配器，禁泄漏私钥至报错。

### stageK3 [阶段 K3：测试前确认、独立向量与三槽验收]

- [ ] **K3.1 红线 12 测试前确认**：核对静态 `Botan::`/`ofsn_random_fill` 符号、`full` 白名单、自封 JWK 与独立向量清单，弹窗确认后开测。
- [ ] **K3.2 独立向量（护基线锁）**：单次构建 Win/Linux(ASan+UBSan)/Web；**禁改 `smoke.json`/`attack.json`**，新增 CSPRNG/`uuidV4`、RFC 7517/7693/7914 及负向向量入 `v213-expansion.json`（在 `modules.json` 注册），跑 `test:matrix -- crypto` 验 P5 与 `check:botan-baseline-lock`。
- [ ] **K3.3 打包、三槽验收与完成后确认**：由 Integrator 合龙注册表并同步 `tests/migration/v2/modulesProfileExpectations.test.mjs`（更新 `crypto: 70` 计数）后，跑 `ci:fast`（含纯净化三门禁）、升号 SOP、`build:profiles '--' --profile crypto --output-target <web|windows-x64|linux-x64>` 与 `pack:sdk`/`materialize:sdk`；在纯净三槽完成三端消费验收、`npm run audit` 与独立审计，弹窗收口。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| K0 | Track A/B 解耦与开发前确认 | 阶段一 | 与 `crypto/0010` 解耦边界、`ofsn_random_fill`/权限边界、开发前确认 |
| K1 | Track A 单次契约冻结与白名单刷新 | 阶段二 | 单体 `crypto.ofsl.ts` 扩展（`@ofsl.thread_safe true`）、离线刷新 `full` 清单与生成 SDK |
| K2 | Botan 3 Core、CSPRNG 与自封 JWK 封装 | 阶段三 | `cpp/core/crypto/` 实现（`ofsn_random_fill`/CSPRNG/BLAKE2b/scrypt/PKCS#8/PEM/DER/JWK） |
| K3 | 独立向量套件、三槽消费与独立审计 | 阶段四 | `v213-expansion.json`、`modulesProfileExpectations` 更新、三槽消费验收与审计 |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

1. **Botan 3 增量模块启用导致 `.wasm` 体积增大或误触基线锁**：引入 scrypt/BLAKE2b/PKCS#8 与 CSPRNG 会增重且改原向量将触发 `check:botan-baseline-lock` 失败。缓解：离线 `configure.py` 扩 `RFC-0042` `full` 白名单，X.509 入 Track B，新增向量入独立 `v213-expansion.json` 护基线锁。
2. **JWK 与 PEM/DER 互操作细节差异**：不同 ECC 曲线坐标填充、RSA 公私钥字段编码或 PKCS#8 版本格式易出现兼容边界错误。缓解：以 RFC 7517/7518 与 Wycheproof 向量做双端往返交叉比对。
3. **非恒定时间比较、私钥残留或 CSPRNG 语义偏差**：手写对比、`std::string` 传私钥或模运算随机索引会导致侧信道、残留或分布偏差。缓解：强用 `Botan::constant_time_compare` 与 `secure_vector`，`randomInt` 拒绝采样去偏、`uuidV4` 对齐 `crypto.randomUUID`，过 ASan+UBSan。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/plan0011-zero-new-oss-botan-only: 零新增第三方开源库，全部密码学算法（含并入 Track A 的 CSPRNG `randomInt`/`randomFloat`/`uuidV4`，`web=supported`）必须直接复用 `third_party/botan`（Botan 3）或 `ofsn_random_fill`（`cpp/runtime/ofsn_random.h`）；Track A 新增方法统一标 `@ofsl.thread_safe true`，无状态 CSPRNG 权限与 `foundation.SecureRandom` 对齐（`requires=[]`、`authorization_route: legacy_literal`），密钥/KDF 沿用 `crypto.*`；禁改冻结的 `0001`–`0010`、Foundation 7 符号及 `2.10.1` 固定槽; bind=feature/plan0011-crypto-contract-freeze,feature/plan0011-botan3-core-impl
- policy/plan0011-no-botan-brand-leak: 删 PKCS#12 并拆 Track A(`v2.13.0` 单体 `crypto.ofsl.ts` `add-only`，与 `crypto/0010` 拆分明确解耦)/Track B(`v2.13.x` X.509 PKI RFC 轨)；过 `VIR-023`（`public_subject`+`closedVerbs`）；JWK 由 Core 提取分量+Base64URL+canonical JSON 自封；经离线 `configure.py` 同步刷新 `RFC-0042` `full` profile 最小白名单；共享注册表与 `modulesProfileExpectations.test.mjs`（更新 `crypto: 70`）交 `Plan0009` 唯一 Integrator; bind=feature/plan0011-crypto-contract-freeze,feature/plan0011-botan3-core-impl
- policy/plan0011-oss-three-confirmations: `Botan 3` 扩充批次必须严格执行红线 12 开发前、测试前、完成后三次弹窗确认; bind=feature/plan0011-botan3-core-impl,feature/plan0011-wycheproof-and-delivery
- policy/plan0011-standard-vectors-p5: 禁改受 `check:botan-baseline-lock` 锁定的 `smoke.json`/`attack.json`，新增向量入 `v213-expansion.json` 并过 `check:botan-baseline-lock`；用 `--` + `--output-target` 完成 `ci:fast`（含三项纯净化门禁）、升号 SOP 与纯净三槽（`ts/`/`js/`/`types/{default,web}/`）三端消费验收; bind=feature/plan0011-wycheproof-and-delivery
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/plan0011-crypto-contract-freeze: partial: K0–K1 完成 Track A/B 解耦门禁、VIR-023 与硬预算核对，Track A(v2.13.0) add-only 扩展 CSPRNG(randomInt/randomFloat/uuidV4)/BLAKE2b/scrypt/PKCS#8/PEM/DER/自封 JWK（已删 PKCS#12）并刷新 RFC-0042 full 白名单，Track B(v2.13.x) 独立 PKI RFC 轨承接 X.509; type=code; files=ofsl/dsl/modules/crypto/crypto.ofsl.ts; tests=docs/crypto/plan/0011-crypto-v2-13-botan-reuse-expansion-plan.md
- feature/plan0011-botan3-core-impl: partial: K2 在 `cpp/core/crypto/` 直接封装 `third_party/botan`（含安全内存擦除与 WASM 模块裁剪）; type=code; files=docs/crypto/plan/0011-crypto-v2-13-botan-reuse-expansion-plan.md; tests=docs/crypto/plan/0011-crypto-v2-13-botan-reuse-expansion-plan.md
- feature/plan0011-wycheproof-and-delivery: partial: K3 完成 NIST/RFC/Wycheproof 向量矩阵、三端总构建、`build:profiles --profile crypto`、离线 smoke 与独立审计; type=code; files=docs/crypto/plan/0011-crypto-v2-13-botan-reuse-expansion-plan.md; tests=docs/crypto/plan/0011-crypto-v2-13-botan-reuse-expansion-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/crypto-0011-redline17-rename: pass: 按红线 17 将 crypto_v213_* 源码与向量按职责重命名为 crypto_{webcrypto_expansion,jwk,pkcs8}_core.*、webcrypto_expansion_core_suite.hpp 与 webcrypto-expansion.json，check:no-versioned-source-names 与 check:ofstd-usage 全部通过; covers=policy/plan0011-zero-new-oss-botan-only,policy/plan0011-no-botan-brand-leak,policy/plan0011-standard-vectors-p5; reviewed=OFSL-engineer; datetime=2026-12-18T13:54:00+08:00
- test/crypto-0011-reaudit-r3: pending: 已完成三轮修订并并入 CSPRNG(randomInt/randomFloat/uuidV4)入 Track A、对齐 RFC-0042 冻结 full profile 最小白名单与纯净三槽(ts/js/types/{default,web})消费验收，待三轮复核; covers=policy/plan0011-zero-new-oss-botan-only,policy/plan0011-no-botan-brand-leak,policy/plan0011-oss-three-confirmations,policy/plan0011-standard-vectors-p5; reviewed=OFSL-engineer; datetime=2026-12-09T08:15:00+08:00
- test/crypto-0011-deep-audit-r2: pending: 已按多版本执行深度审计完成 P0-4/P0-5/P1-1/P1-3 优化，待定向复核; covers=policy/plan0011-zero-new-oss-botan-only,policy/plan0011-no-botan-brand-leak,policy/plan0011-oss-three-confirmations,policy/plan0011-standard-vectors-p5; reviewed=OFSL-engineer; datetime=2026-12-08T11:40:00+08:00
- test/crypto-0011-audit-r1-remediation: pending: 已按首轮独立审计完成 P0-7（剔除已落地 10 项基线聚焦 X.509/JWK/PKCS8-12/BLAKE2b/scrypt 真实缺口、沿用 crypto.* 权限、纳入 Plan0010 policy/rfc-for-high-risk PKI RFC 门禁）及 P1-3/P2-3（VIR-023、证书/KDF 硬预算）整改，待定向复核; covers=policy/plan0011-zero-new-oss-botan-only,policy/plan0011-no-botan-brand-leak,policy/plan0011-oss-three-confirmations,policy/plan0011-standard-vectors-p5; reviewed=OFSL-engineer; datetime=2026-12-08T09:50:00+08:00
- test/crypto-0011-draft: pending: 已完成 v2.13.0 crypto 复用 Botan 3 扩展实施方案起草，待前置门禁与 K0–K3 实测验收; covers=policy/plan0011-zero-new-oss-botan-only,policy/plan0011-no-botan-brand-leak,policy/plan0011-oss-three-confirmations,policy/plan0011-standard-vectors-p5; reviewed=OFSL-engineer; datetime=2026-12-08T09:20:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

Phase 2 完成 Track A 契约冻结、Botan 3 Core 与 Windows x64 + Web 110/110 双端绿；Track B 与 Linux x64 / 集中满额验收未开始（`draft 0.6.0`）。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

待后续补齐 Linux x64 构建矩阵与集中满额验收 `doc closeout`（Track B 独立 PKI RFC 轨后续推进）。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Phase 2 完成 Track A（CSPRNG/BLAKE2b/scrypt/PKCS#8/PEM/DER/自封 JWK）契约冻结、`cpp/core/crypto` Botan 3 封装及 Windows x64 + Web 矩阵 110/110 双端绿（含 `P51-CD` `tests/crypto/` 导入同步）；Track B（X.509 PKI RFC 轨）、Linux x64 及集中满额验收尚未开始。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.5.1 | 2026-12-18 | 按红线 17 将 `crypto_v213_*` 源码、测试与向量按职责重命名为 `crypto_{webcrypto_expansion,jwk,pkcs8}_core.*`、`webcrypto_expansion_core_suite.hpp` 与 `webcrypto-expansion.json`（行为与契约不变）。
- 0.6.0 (Phase2) | 2026-12-09 | Phase 2 完成 Track A 契约/Botan 3 Core 与 Windows x64 + Web 110/110 双端绿；Linux x64 / 集中满额验收及 Track B 未开始，`feature/*` 置 `partial`。
- 0.5.0 (P51-CD) | 2026-12-09 | 协同 P51-CD：同步注明 `tests/crypto/` 测试导入已切换至 `@openfsn/*`（未改动 `crypto` 算法/契约逻辑）。
- 0.5.0 | 2026-12-09 | 闭环审计修订：将 CSPRNG 符号更正为 ofsn_random_fill（cpp/runtime/ofsn_random.h），明确 Track A 统一标 @ofsl.thread_safe true、无状态 CSPRNG 权限与 foundation.SecureRandom 对齐（requires=[]/legacy_literal）及 VIR-023 映射；明确与 crypto/0010 拆分完全解耦，从 featureList 移出 crypto/0010 并纳入 modulesProfileExpectations.test.mjs（crypto: 70）。
- 0.4.0 | 2026-12-09 | 协同对齐 `Plan0038`：将 CSPRNG（`randomInt`/`randomFloat`/`uuidV4`，复用 `ofsn_random_bytes`/Botan CSPRNG，对齐 `crypto.randomUUID`，`web=supported`）并入 Track A；明确同步扩展 `RFC-0042` 冻结 `full` profile 最小白名单（离线 `configure.py` 刷新 + `check:botan-baseline-lock`）及纯净三槽（`ts/`/`js/`/`types/{default,web}/`）三端消费验收。
- 0.3.0 | 2026-12-08 | 闭环多版本执行深度审计 P0-4/P0-5/P1-1/P1-3：删除 Botan 3.7.1 缺失的 PKCS#12 并更新 H1 标题；如实定义 Core 自封 JWK（分量提取+Base64URL+canonical JSON）；拆 Track A(`v2.13.0` 必达)/Track B(独立 X.509 PKI RFC 轨) 解耦；保护 `smoke.json`/`attack.json` 基线锁并独立 `v213-expansion.json`；衔接 `Plan0009` 唯一 Integrator 与 `--` `--output-target` 三端消费验收。
- 0.2.0 | 2026-12-08 | 审计整改：剔除 `crypto.ofsl.ts` 既有的 10 项基线算法，聚焦 X.509/PEM/DER/JWK/PKCS#8 加密/PKCS#12/BLAKE2b/scrypt 真实增量；沿用 `crypto.*` 权限体系；显式纳入 `Plan0010` `policy/rfc-for-high-risk` PKI RFC 门禁、`VIR-023` 与证书/KDF 硬预算。
- 0.1.0 | 2026-12-08 | 初版：制定 `v2.13.0` `crypto` 复用 Botan 3 补齐现代密码学接口实施方案。
