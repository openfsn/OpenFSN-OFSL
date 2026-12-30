---
id: ofsl-rfc-0050-crypto-ext-botan-full-expansion
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: crypto_ext
version: "1.0.0"
datetime: "2026-12-16T18:50:00+08:00"
rfc: "0050"
title: crypto-ext-botan-full-expansion
created: "2026-12-16"
owners: OpenFSN
approvers: OFSL-maintainer
triggers: new_module
related_prs: none
supersedes: none
superseded_by: none
---

# title [独立扩展密码学契约单元 crypto_ext 准入与 Botan 3.7.1 现代安全能力域一次性封全决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

准入独立契约单元 `crypto_ext`（`@openfsn/ofsl-crypto-ext`，错误段 `25000`），零新增第三方开源库且不修改 `third_party/botan`，复用仓内 Botan 3.7.1 一次性封全流式密码、CSPRNG.randomBytes、国密 SM2/3/4、后量子 ML-KEM/ML-DSA/SLH-DSA、现代对称/非对称/KDF 与纯内存 X.509/PKI。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `decision` | 决策 |
| `alternatives` | 备选方案 |
| `consequences` | 影响评估 |
| `structuredRules` | 约束规则 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |
| `featureList` | 关联功能 |
| `acceptanceRecords` | 验收记录 |
| `references` | 参考文档 |
| `appendix` | 附录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL 项目架构](../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

落实 `Plan0010` `v2.17.0` P2.3 要求，在不新增第三方开源库、不突破 `crypto.ofsl.ts` 40 KiB 上限且保持既有 `@openfsn/ofsl-crypto` 完全兼容的前提下，一次性封全现代安全密码学与纯内存 X.509/PKI。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`ofsl/dsl/modules/crypto/crypto.ofsl.ts` 已达 40,847 B，贴近 40 KiB 门禁上限；仓内 `third_party/botan` 3.7.1 默认构建已内置 SM2/3/4、ML-KEM/ML-DSA/SLH-DSA、X.509、XChaCha20-Poly1305、AES-SIV、AES-KW、Ed448/X448、SHAKE/KMAC、Argon2/Bcrypt 与流式原语。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、子代理、OFSBT 协议与安全迁移负责人及独立只读审计员。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 `crypto_ext` 契约、错误段 `base=25000`、Botan 3.7.1 Core 封装与三端交付；严禁修改 `third_party/botan` 源码，严禁暴露弱算法、校验绕过开关或 Botan 私有句柄，严禁访问 OS 证书存储。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

以 `contractKind: module`、`coreBinding: generated_core_anchor`、`build.familyProvider: none` 准入独立单元 `crypto_ext`，共享 DAG Layer 0 `ofsl_botan` 与 `ofsn_random_fill`。全部流式句柄（`HashStream`/`HmacStream`/`AeadStream`）遵循代次句柄、`INVALID_STATE` 与 `ownerCleanup`；X.509 仅纯内存操作（链深 `<= 16`、证书 `<= 1 MiB`、恒定时间 `checkPrivateKey` 与 SPKI Pinning）；非无状态方法均声明 P14 `crypto_ext.*` 权限。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 独立单元 `crypto_ext` + 仓内 Botan 3.7.1 | 是 | 零新增三方库、保 40 KiB 上限、零破坏兼容 `@openfsn/ofsl-crypto` | 新增 1 个组件包 | 满足六原则与一次性封全要求 |
| 直接扩写 `crypto.ofsl.ts` | 否 | 维持单包 | 直接突破 40 KiB 门禁且增大原包体积 | 违反文件体积门禁 |
| 引入新 PQC/X.509 第三方库 | 否 | 分离依赖 | 违反红线 16 复用既有库原则并增重产物 | Botan 3.7.1 已原生内置 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

OFSBT 与上层应用无需额外依赖即可三端一致使用国密、后量子、流式加解密与纯内存 X.509/SPKI Pinning，既有 `@openfsn/ofsl-crypto` 零改动保持稳定。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

PQC/X.509/Argon2/Bcrypt 若缺少尺寸与计算预算上限可能引发 DoS 或内存残留风险；多类流式句柄若缺少统一回收可能泄漏资源。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

在 `cpp/core/crypto_ext/` 强制私钥/口令走 `Botan::secure_vector`、X.509 链深 `<= 16` 与证书 `<= 1 MiB`、Argon2 内存 `<= 64 MiB`、Bcrypt `workFactor in [4, 16]` 且密码 `<= 72 B`，统一 `ownerCleanup` 回收三类流式句柄并通过负向安全测试验证。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc0050-botan-zero-new-oss: `crypto_ext` 必须零新增第三方库且严禁修改 `third_party/botan` 源码，全部算法通过 Botan 3.7.1 与 `ofsn_random_fill` 实现; bind=feature/rfc0050-crypto-ext-intake
- policy/rfc0050-x509-memory-only-and-p14: X.509 必须纯内存验证（禁 OS 信任库、链深<=16、单证书<=1MiB），除无状态 `CSPRNG.randomBytes` 与销毁清理外均声明 P14 `crypto_ext.*` 权限; bind=feature/rfc0050-crypto-ext-intake

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

已批准（accepted），按 `Plan0010` 维护者授权转入实施。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

完成 `crypto_ext` 契约、Botan 3.7.1 Core 封装与三端矩阵验收。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

RFC-0050 已建立并批准，进入 `docs/crypto/plan/0012-crypto-v2-17-botan-full-expansion-plan.md` 实施。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0.0 | 2026-12-16 | 按 Plan0010 P2.3 批准 `crypto_ext` 独立契约单元准入与 Botan 3.7.1 一次性封全决策。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc0050-crypto-ext-intake: partial: 准入 `crypto_ext` 契约单元并基于 Botan 3.7.1 一次封全流式/国密/PQC/X.509 与现代算法; type=doc; files=docs/rfc/RFC-0050-crypto-ext-botan-full-expansion.md; tests=docs/rfc/RFC-0050-crypto-ext-botan-full-expansion.md

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0050-accepted: pass: 已核对 Botan 3.7.1 仓内模块清单与 `crypto.ofsl.ts` 40 KiB 边界，按 Plan0010 授权准入实施; covers=policy/rfc0050-botan-zero-new-oss,policy/rfc0050-x509-memory-only-and-p14; reviewed=OFSL-maintainer; datetime=2026-12-16T18:50:00+08:00

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

[Botan 3 Handbook](https://botan.randombit.net/handbook/)；[FIPS 203 ML-KEM](https://csrc.nist.gov/pubs/fips/203/final)；[FIPS 204 ML-DSA](https://csrc.nist.gov/pubs/fips/204/final)；[FIPS 205 SLH-DSA](https://csrc.nist.gov/pubs/fips/205/final)。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

[Plan0010 总计划](../_cross-module/plan/0010-ofsl-v2-16-to-v2-19-ofsc-ofsbt-roadmap-plan.md)；[crypto/0011 Track A/B 计划](../crypto/plan/0011-crypto-v2-13-botan-reuse-expansion-plan.md)。

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### errorCodeAllocation [模块错误码段分配]

`ofsl/registry/errors.json` 分配 `crypto_ext` `base=25000`（`[-25000,-25999]`）：`-25001` INVALID_CIPHERTEXT、`-25002` INVALID_KEY、`-25003` INVALID_SIGNATURE、`-25004` UNSUPPORTED_ALGORITHM、`-25005` INVALID_CERTIFICATE、`-25006` CERTIFICATE_VERIFY_FAILED、`-25007` INVALID_STATE。
