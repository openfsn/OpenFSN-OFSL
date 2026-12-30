---
id: ofsl-rfc-0053-v2-20-remove-ext-and-seven-group-module-split
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: _cross-module
version: "1.0.0"
datetime: "2026-12-21T12:30:00+08:00"
rfc: "0053"
title: v2-20-remove-ext-and-seven-group-module-split
created: "2026-12-21"
owners: OpenFSN
approvers: "OFSL-maintainer"
triggers: new_module, module_dependency, abi_breaking
related_prs: none
supersedes: none
superseded_by: none
---

# title [RFC-0053 v2.20 全仓彻底废除 _ext 命名、7 组模块拆分（36→53 单元）、*.ofsl-types.ts 纯类型导入与强 SSOT 决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

在 v2.20 正式对外前完成全仓去 _ext 与 7 组大模块拆分（36 → 53 契约单元），同步清理 9 处非 crypto Botan 耦合、落地 *.ofsl-types.ts 纯类型导入与 modules/errors 强 SSOT 治理。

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

贯彻 `AGENTS.md` 红线 17 与 `Plan0011`/`Plan0012` G1 先拆后修战略：彻底废除 `_ext` 命名与小版本号后缀、完成 7 组大模块拆分（36 → 53 契约单元）、落地 `*.ofsl-types.ts` 受控纯类型导入、切断非 `crypto` 组对 `ofsl_botan` 的隐式耦合并建立 `modules.json`/`errors.json` 强 SSOT 动态校验机制。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`2.19.0`（`f9a80cc72`）实测存在 `crypto_ext`/`filesystem_ext` 违规、7 组大模块耦合过重、自有 tracked `_ext` 文件 **34 个**（不含 `third_party/` 4 个只读上游文件）、`cpp/runtime/ofsn_policy.cpp:23` 等 **9 处**非 crypto `ofsl_botan` 耦合、`tests/` `SHA256Context` 精准 11 文件 63 处（不区分大小写 20 文件 160 处）、`database.ofsl.ts` 1,268 行值类型混写，以及 `parse-source.mjs` 尚不支持 `*.ofsl-types.ts`。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 核心维护者、Compiler/Generator/Runtime/C++/TS 研发工程师、Wave 1A/1B/2 合龙员与独立审计员。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 `v2.20` 去 `_ext`、7 组 9 源单元 → 26 目标单元拆分（`36 → 53`）、`crypto` 143 方法迁移核销、`*.ofsl-types.ts` 纯类型导入、9 处 Botan 清理、强 SSOT 与 `modules.json` 超 40 KB 治理；`binaryUnit` 合编修订 H3/P9 归 `RFC-0055`，6 维平台矩阵归 `RFC-0056`。`2.10.1`/`2.15.0`/`2.19.0` 固定槽及 `third_party/` 严禁修改；本稿保持 `proposed`，获批前不启动拆分实施。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

在 `v2.20` G1（Wave 1A/1B/2）完成全仓去 `_ext`、7 组模块拆分（`36 → 53` 契约单元）、`*.ofsl-types.ts` 纯类型导入、9 处非 crypto `ofsl_botan` 清理与 `modules`/`errors` 强 SSOT 派生。

1. **彻底废除 `_ext`（红线 17）**：清零全部 **34 个**自有 tracked `_ext` 文件（含 `crypto_ext`/`filesystem_ext`/`database_repo_ext.cpp`），不保留历史 alias/shim（项目 `private: true` 尚未公开发布），禁止在源码/测试/脚本文件名或内部命名空间夹带产品小版本号。
2. **7 组拆分冻结映射（36 → 53）**：7 组 9 源单元拆为 26 目标单元（净增 17），映射清单见附录；`database.ofsl.ts`（1,268 行）仅抽纯 enum/interface 至 `database.ofsl-types.ts` 不拆单元。
3. **`crypto` 143 方法精确核算与跨模块重定位**：143 方法 = **135 迁移 + 5 删除 `SHA256Context`（同步迁业务测试至新 `crypto_stream` `HashStream`）+ 3 清 DSL delete 占位**，4 包零公开 Botan 接口，`KeyPairBytes` 迁 `crypto.ofsl-types.ts`；`storage` 头重定位至 `crypto_primitives`，`config` 包含重定位至 `json` 并更新 DAG `core/config -> core/json`。
4. **`*.ofsl-types.ts` 受控纯类型导入**：`parse-source.mjs` 仅放行受控 `*.ofsl-types.ts` 的 `import type`（普通 import 继续报错兼容回归），单单元 IDL 保持自包含。
5. **非 crypto 9 处 Botan 与权限串清理**：清理 `cpp/runtime/ofsn_policy.cpp:23`、`cpp/core/platform/app_capabilities_core.cpp:15,363`、`CMakeLists.txt` 及 `cmake/*.cmake` 等 **9 处**非 crypto 链接/包含；两处纯 SHA-256 统一切至**内部无三方依赖唯一共享最小 SHA-256 原语**；同步清理 `ofsn_{context,policy,policy_model}.cpp` 中 `filesystem_ext` 权限串并退役 `ofsn_status_{crypto_ext,filesystem_ext}_errors.inc`。
6. **强 SSOT、千位段防碰撞与 `ownerCleanup`**：`ofsl/registry/modules.json` 为单元/包唯一 SSOT 并同步建超 40 KB 分片/治理机制；`ofsl/registry/errors.json` 按独立单元顺延新千位段，**退役 `25000`/`27000` 入 `reserved` 禁复用**；`error-registry.v1.schema.json`/`check-error-registry.mjs`/`module-profiles.mjs`/`artifact-manifest` 从 SSOT 动态校验或派生（消硬编码副本）；所有含句柄新单元强制声明 `ownerCleanup`（`VIR-009`）；守零冗余新库原则。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 一次完成去 _ext 与 7 组拆分（36→53）、*.ofsl-types.ts 与强 SSOT | 是 | 上线前消除命名债务，先拆后修避免 G2 返工 | 需同步合龙 26 目标单元、测试与注册表 | 完全符合红线 17、H1–H5 与 Plan0012 G1/G2 秩序 |
| 保留 crypto_ext/filesystem_ext 并建 alias/shim | 否 | 短期兼容旧测试 | 违反红线 17 与 P3 禁 alias 原则，造成双真源 | 项目 private:true 未发布，严禁保留 _ext 或 shim |
| 拆分后继续保留非 crypto 模块直接链接 ofsl_botan | 否 | 无需抽取共享原语 | 污染非 crypto 二进制闭包、触发 ODR 与多余依赖 | 必须切至内部无三方依赖唯一共享最小 SHA-256 原语 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

彻底消除 `_ext` 历史命名债务与大单元耦合，建立 `36 → 53` 清晰职责边界、受控共享类型导入（`*.ofsl-types.ts`）、零非 crypto Botan 污染以及 `modules.json`/`errors.json` 唯一 SSOT 动态校验链。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

拆分涉及 26 目标单元重映射、143 个 `crypto` 方法迁移、5 个 `SHA256Context` 删迁（影响 11/20 个测试文件）及 9 项 `FAST_STAGES`/核心测试同步，合龙过程存在临时锚点与错误码碰撞风险。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

严格由 Wave 1A/1B 前置落地 `*.ofsl-types.ts` 与 9 处 Botan 清理；Wave 2 五轨并行先 Win 全绿；唯一合龙员串行更新 `modules.json`、`errors.json`（`25000`/`27000` 入 `reserved`）、`module-dependency-dag.json` 与 9 项核心测试，并过全量 `check:compiler`/`check:error-registry`/`check:api-matrix`。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc0053-zero-ext-no-shim: 彻底废除 _ext 命名与小版本号后缀，清零全部 34 个自有 tracked _ext 文件（third_party/ 4 处除外），禁止保留 alias 或 shim; bind=feature/rfc0053-seven-group-split,feature/rfc0053-crypto-143-accounting
- policy/rfc0053-split-36-to-53-parity: 严格按 7 组 9 源单元到 26 目标单元冻结映射拆分为 53 契约单元，database.ofsl.ts 1268 行只抽 database.ofsl-types.ts 不拆单元，含句柄新单元必声明 ownerCleanup(VIR-009); bind=feature/rfc0053-seven-group-split,feature/rfc0053-ofsl-types-import
- policy/rfc0053-crypto-accounting-and-edges: crypto 143 方法必须严格核算为 135 迁移+5 删 SHA256Context(迁 HashStream)+3 清 DSL delete 占位，storage 切至 crypto_primitives、config 切至 json; bind=feature/rfc0053-crypto-143-accounting
- policy/rfc0053-ofsl-types-controlled: parse-source 仅放行受控 *.ofsl-types.ts type-only import（普通 import 仍报错），所有单元 IDL 必须保持自包含; bind=feature/rfc0053-ofsl-types-import
- policy/rfc0053-botan-decouple-and-ssot: 清理 9 处非 crypto Botan 耦合并切至内部无三方依赖唯一共享最小 SHA-256 原语；modules/errors 强 SSOT 动态派生消硬编码副本，errors 退役 25000/27000 入 reserved 且治理 modules 超 40 KB; bind=feature/rfc0053-botan-runtime-cleanup,feature/rfc0053-strong-ssot-governance

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted（核心维护者已于 2026-12-21 正式批准生效，放行 `Plan0012` Wave 1A/1B/2 实施）。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按 `RFC-0053` 冻结映射在 `v2.20` G1 Wave 1A/1B/2 实施去 `_ext`、`36 → 53` 拆分、9 处 Botan 清理与强 SSOT 动态校验。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

核心维护者已批准 `RFC-0053` 生效（`status: accepted`）；代码实施与 Wave 1–3 门禁待执行闭环。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0.0 | 2026-12-21 | 核心维护者正式批准 `RFC-0053` 生效（`status: accepted`），放行 `v2.20` Wave 1A/1B/2 实施。
- 0.1.0 | 2026-12-21 | 初版提案（`status: proposed`），待核心维护者审签后放行 `v2.20` 对应实施。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc0053-seven-group-split: pending: 7 组 9 源单元拆为 26 目标单元（36→53）、清零 34 个自有 _ext 文件与新增含句柄单元 ownerCleanup(VIR-009); type=code; files=ofsl/registry/modules.json,ofsl/dsl/modules/; tests=package.json
- feature/rfc0053-crypto-143-accounting: pending: crypto 143 方法精确迁移(135+5删SHA256Context迁HashStream+3清delete)与 storage/config 依赖边重定位; type=code; files=ofsl/dsl/modules/,cpp/core/storage/,cpp/core/config/; tests=tests/crypto/
- feature/rfc0053-ofsl-types-import: pending: parse-source 受控 *.ofsl-types.ts type-only import 与 database/crypto/platform 纯类型抽离且 IDL 自包含; type=code; files=scripts/compiler/lib/parse-source.mjs,packages/ofsl-dsl-compiler/src/compiler.ts; tests=tests/compiler/
- feature/rfc0053-botan-runtime-cleanup: pending: 清理 9 处非 crypto ofsl_botan 耦合（切至内部共享最小 SHA-256 原语）及 ofsn_{context,policy,policy_model}.cpp filesystem_ext 串; type=code; files=cpp/runtime/ofsn_policy.cpp,cpp/core/platform/app_capabilities_core.cpp,CMakeLists.txt; tests=tests/platform/platformAppCapabilitiesSecurity.test.mjs
- feature/rfc0053-strong-ssot-governance: pending: modules.json 超 40 KB 治理、errors.json 退役 25000/27000 入 reserved 与 Schema/check-error-registry/release 动态派生消副本; type=config; files=ofsl/registry/modules.json,ofsl/registry/errors.json,scripts/quality/check-error-registry.mjs; tests=package.json

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0053-accepted: pass: 核心维护者正式批准 RFC-0053 生效，放行 v2.20 Wave 1A/1B/2 实施去 _ext、7 组 36→53 拆分、crypto 143 核算、9 处 Botan 清理与强 SSOT 治理; covers=policy/rfc0053-zero-ext-no-shim,policy/rfc0053-split-36-to-53-parity,policy/rfc0053-crypto-accounting-and-edges,policy/rfc0053-ofsl-types-controlled,policy/rfc0053-botan-decouple-and-ssot; reviewed=OFSL-maintainer; datetime=2026-12-21T12:30:00+08:00
- test/rfc0053-approval-and-gates: pending: 待核心维护者批准本提案后，在 Wave 1A/1B/2 验收 36→53 拆分、34 个 _ext 清零、crypto 143 核算、*.ofsl-types.ts、9 处 Botan 清理与强 SSOT 门禁; covers=policy/rfc0053-zero-ext-no-shim,policy/rfc0053-split-36-to-53-parity,policy/rfc0053-crypto-accounting-and-edges,policy/rfc0053-ofsl-types-controlled,policy/rfc0053-botan-decouple-and-ssot; reviewed=待核心维护者审阅; datetime=2026-12-21T04:00:00+08:00

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

无新增外部依赖参考；本 RFC 遵循零冗余三方库原则，非 crypto SHA-256 采用仓库内部无三方依赖最小共享原语。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

- [Plan0011 总路线](../_cross-module/plan/0011-ofsl-v2-20-to-v2-25-master-roadmap-plan.md)
- [Plan0012 v2.20 开发方案](../_cross-module/plan/0012-ofsl-v2-20-module-split-and-platform-matrix-plan.md)
- [SPEC-Repo](../architecture/SPEC-Repo.md)

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### splitCryptoAndFilesystem [Wave 2 冻结拆分映射表（第 1–2 组：crypto 与 filesystem，12 目标单元）]

| unitId | packageName | binaryUnit | 源单元 |
|---|---|---|---|
| `crypto_primitives` | `@openfsn/ofsl-crypto` | `ofsl_crypto` | `crypto/_ext` |
| `crypto_symmetric` | `@openfsn/ofsl-crypto` | `ofsl_crypto` | `crypto/_ext` |
| `crypto_asymmetric` | `@openfsn/ofsl-crypto` | `ofsl_crypto` | `crypto/_ext` |
| `crypto_stream` | `@openfsn/ofsl-crypto` | `ofsl_crypto` | `crypto/_ext` |
| `crypto_gm` | `@openfsn/ofsl-crypto-gm` | `ofsl_crypto_gm` | `crypto_ext` |
| `crypto_pqc` | `@openfsn/ofsl-crypto-pqc` | `ofsl_crypto_pqc` | `crypto_ext` |
| `crypto_x509` | `@openfsn/ofsl-crypto-x509` | `ofsl_crypto_x509` | `crypto_ext` |
| `filesystem_io` | `@openfsn/ofsl-filesystem` | `ofsl_filesystem` | `fs/fs_ext` |
| `filesystem_meta` | `@openfsn/ofsl-filesystem` | `ofsl_filesystem` | `fs/fs_ext` |
| `filesystem_watch` | `@openfsn/ofsl-filesystem` | `ofsl_filesystem` | `fs/fs_ext` |
| `filesystem_lock` | `@openfsn/ofsl-filesystem` | `ofsl_filesystem` | `fs/fs_ext` |
| `filesystem_acl` | `@openfsn/ofsl-filesystem-acl` | `ofsl_filesystem_acl` | `fs_ext` |

### splitCoreAndPlatform [Wave 2 冻结拆分映射表（第 3–7 组：集合、执行、内存、压缩与平台，14 目标单元）]

| unitId | packageName | binaryUnit | 源单元 |
|---|---|---|---|
| `collections` | `@openfsn/ofsl-collections` | `ofsl_collections` | `collections` |
| `collections_concurrent` | `@openfsn/ofsl-collections-concurrent` | `ofsl_collections_concurrent` | `collections` |
| `json` | `@openfsn/ofsl-json` | `ofsl_json` | `collections` |
| `execution` | `@openfsn/ofsl-execution` | `ofsl_execution` | `execution` |
| `execution_channel` | `@openfsn/ofsl-execution-channel` | `ofsl_execution_channel` | `execution` |
| `execution_timer` | `@openfsn/ofsl-execution-timer` | `ofsl_execution_timer` | `execution` |
| `memory_buffer` | `@openfsn/ofsl-memory-buffer` | `ofsl_memory_buffer` | `memory` |
| `text_codec` | `@openfsn/ofsl-text-codec` | `ofsl_text_codec` | `memory` |
| `compression` | `@openfsn/ofsl-compression` | `ofsl_compression` | `compression` |
| `compression_xz_bzip2` | `@openfsn/ofsl-compression-xz-bzip2` | `ofsl_compression_xz_bzip2` | `compression` |
| `platform` | `@openfsn/ofsl-platform` | `ofsl_platform` | `platform` |
| `secret_store` | `@openfsn/ofsl-secret-store` | `ofsl_secret_store` | `platform` |
| `app_shell` | `@openfsn/ofsl-app-shell` | `ofsl_app_shell` | `platform` |
| `hardware` | `@openfsn/ofsl-hardware` | `ofsl_hardware` | `platform` |

注：上表 `binaryUnit` 列待 `RFC-0055` 批准后正式生效合编；`database.ofsl.ts`（1,268 行）仅抽值至 `database.ofsl-types.ts` 不拆单元（共 `36 → 53` 契约单元）。

### botanAndErrorsCleanup [9 处非 crypto Botan 清理与强 SSOT 细则]

1. **9 处非 crypto Botan 清理清单**：`cpp/runtime/ofsn_policy.cpp:23`、`cpp/core/platform/app_capabilities_core.cpp:15,363`（同步更新 `tests/platform/platformAppCapabilitiesSecurity.test.mjs`）、`CMakeLists.txt:154-158,257,267`、`cmake/ofsl-native-plan.cmake:411`、`cmake/ofsl-policy-catalog.cmake:115`、`cmake/ofsl-runtime-objects.cmake:78`、`cmake/ofsl-native-module.cmake:414`、`cmake/ofsl-module.cmake:90-94`、`cmake/ofsl-native-plan-facts.cmake:51`；两处纯 SHA-256 统一切至内部无三方依赖唯一共享最小 SHA-256 原语。
2. **错误段与 SSOT 治理**：`errors.json` 按新独立契约单元顺延分配千位段，退役 `25000`（`crypto_ext`）与 `27000`（`filesystem_ext`）入 `reserved` 禁复用防旧码碰撞；同步扩展 `ofsl/schema/error-registry.v1.schema.json`、`scripts/quality/check-error-registry.mjs` 与 `scripts/release/module-profiles.mjs` 从 SSOT 动态校验或派生。
