---
id: ofsl-storage-plan-0001-overview
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: storage
version: "1.2"
datetime: "2026-11-27T09:20:00+08:00"
---

# title [OFSL V2 storage 加密存储模块实施、Botan 3 原语复用与激活总控执行卡]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**地位**：`storage` v2 白名单模块的总览执行卡；不是架构 SSOT，不替代 `docs/architecture/*`。
**适用范围**：Phase1 已落地的契约与 stub Core 之后，Phase2–4 按 `crypto` 模板闭环 Core / SDK / matrix / Commons 桥接 / APP smoke 的可执行边界。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级开发入口 |
| `overview` | 目的、背景、读者和边界 |
| `scope` | 本模块做什么和不做什么 |
| `architectureFit` | 与 OFSL 主链路、H1-H5、P1-P15 的对齐 |
| `resourceModel` | 资源对象、生命周期与句柄边界 |
| `permissionModel` | Zero Trust 权限声明 |
| `contractPlan` | DSL、IR、IDL、C API 与 Core 落点 |
| `sdkTargets` | SDK target、宿主路径和包名计划 |
| `matrixPlan` | matrix tier 与测试向量策略 |
| `packagePlan` | NPM / 非 NPM 交付计划 |
| `commonsBridge` | Commons `secure-storage` 与 OFSL `storage` v2 语义桥接 |
| `appSmokeAcceptance` | OpenFSN-APP 与 Commons 包联调 smoke 验收 |
| `implementationPlan` | 分阶段实施步骤（Phase1–4） |
| `timeline` | 里程碑与交付物 |
| `risks` | 风险与缓解 |
| `structuredRules` | 可审计规则 |
| `featureList` | 可追踪交付物 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/architecture/OFSL-Architecture.md](../../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

`storage` 提供跨宿主一致的**加密 KV 原语**（SecureStorage 对齐的 `init` / `secureSet` / `secureGet` / `secureRemove` / `secureClear`），只承载 OFSL 持久化基础能力，不承载数据库、ORM、缓存失效或业务数据模型。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

用户要求 `storage` / `logger` / `language` 按 `crypto` 流程推进。经边界裁定：`storage` 在 v2 白名单内且 **Phase1 契约已落地**（DSL / IR / IDL / `modules.json` / stub C++ Core / smoke 向量骨架）；`logger` / `language` 不在白名单，见 [`docs/_cross-module/plan/0001-commons-logger-language-ofsl-boundary.md`](../../_cross-module/plan/0001-commons-logger-language-ofsl-boundary.md)。

Commons 侧 `@openfsn/security` 的 `secure-storage` 当前经 **OFSL `crypto` KDF** 派生密钥，语义是「Commons 适配层 + crypto 原语」，**不等于** OFSL `storage` v2 的加密 KV 契约；Phase4 须单独桥接并冻结 parity 向量。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL `storage` 维护者、Commons 包维护者、OpenFSN-APP 联调负责人、审计者与 AI 协作代理。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

| 项 | 结论 | 论证 |
|---|---|---|
| 模块阶段 | v2 | `SPEC-Modules.md` 将 `storage` 定为 v2 持久化基础能力 |
| 白名单状态 | in-whitelist | 与 `crypto` / `network` / `platform` 同级主线模块 |
| 基础能力 | yes | 加密 KV roundtrip、错误码、权限拒绝一致 |
| 业务编排 | no | SQLite blob 策略、设备指纹、密钥托管留在 Commons / APP |
| 跨模块依赖 | crypto（Phase2 待 RFC） | Core 调用 `crypto` 原语须在模块依赖图新增边，须先 RFC |
| release gate | 未宣称完成 | 本地 matrix / CI 通过不等于 release 证据包 |

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### inScope [做什么]

| 能力 | 描述 | 验收方式 |
|---|---|---|
| Phase1 加密 KV 契约 | 五方法 payload 编解码、`storage.*` 权限、模块本地错误码 | `npm run check:compiler`、`validate:schema` |
| Phase2 真实 Core | 以 `crypto` 原语替换 XOR stub；接入 PAL 持久化（fake PAL → 真 PAL 分步） | C++ Core suite + cross-language 向量 |
| Phase3 SDK / matrix | `ts` / `node` / `cpp_sdk` tier-1 matrix smoke 闭合 | `npm run test:matrix -- storage` |
| Phase4 Commons 桥接 | Commons `secure-storage` 改调 OFSL Storage SDK，保留业务编排在上层 | Commons 包测试 + 本卡 `appSmokeAcceptance` |
| APP smoke | OpenFSN-APP 在桥接后仍可启动并走语言 / 存储路径 | APP 仓库 smoke 脚本或手工 AC 记录 |

### nonGoals [不做什么]

| 非目标 | 原因 | 替代落点 |
|---|---|---|
| SQL / ORM / 查询 | 违反 `SPEC-Modules` storage 边界 | 上层业务包或专用 DB 库 |
| 分布式缓存 / invalidation | 非 OFSL 基础能力 | Commons / 业务层 |
| 把 logger / language 纳入 OFSL | 不在白名单；无跨语言 ABI 刚需 | Commons 纯 TS 包 |
| 复制 crypto 全量 target | 维护成本无宿主证据 | 仅启用 `modules.json` 已声明 target |
| 在 Core 写设备锁屏 / 指纹策略 | 业务编排 | Commons `@openfsn/security` Client 层 |

## architectureFit [架构对齐]

| 约束 | 本模块处理 | 结论 |
|---|---|---|
| H1 单一书写面 | 一个 `ofsl/dsl/modules/storage/storage.ofsl.ts`，一个 `export default abstract class Storage` | pass |
| H2 单次 Verify | IR 由 compiler 生成，`VerifyIRPass` 单次校验 | pass |
| H3 multi-wasm | 独立 `dist/wasm/storage/`，句柄不跨实例 | pending（WASM 构建待 Phase3 证据） |
| H4 SDK 路径对齐 | `modules.json` 启用 `ts` / `cpp_sdk` / `node` 与 Generator 一致 | partial |
| H5 双轨并行 | Native 与 WASM 共用 `cpp/core/storage/storage_core.cpp` | partial（stub 已同源，真实加密待 Phase2） |
| P11 基础能力 | 不写业务规则和上层编排 | pass（契约层） |
| P14 权限前置 | `storage.init` / `storage.secure_*` 已在 DSL 声明 | pass |

## resourceModel [资源模型]

| 资源 | 是否存在 | 生命周期 | 句柄 / 值类型判定 |
|---|---|---|---|
| `StorageContext`（service 级 ctx） | Phase1 否（进程内单例 Core） | `init` 重置命名空间；无显式 destroy | 值语义 via payload；Phase2 若引入长期 PAL 句柄须 RFC + `resource` |
| 文件 / 事务 / 游标 | Phase1 否 | — | Phase2+ 若暴露文件句柄 MUST 建模为 `resource`（`SPEC-Modules`） |

Phase1 刻意采用 **service context + bytes payload**，与 `crypto` v1 类似，避免 premature resource 句柄；Phase2 接入 PAL 持久化时 MUST 评估是否升级为 `resource`，若跨模块引用须 RFC。

## permissionModel [权限模型]

| 操作 | 是否敏感 | `attributes.requires` | 说明 |
|---|---|---|---|
| `init` | yes | `storage.init` | 派生加密命名空间 |
| `secureSet` | yes | `storage.secure_set` | 写入加密 blob |
| `secureGet` | yes | `storage.secure_get` | 读取解密 blob |
| `secureRemove` | yes | `storage.secure_remove` | 删除 key |
| `secureClear` | yes | `storage.secure_clear` | 清空当前 ctx |

权限已在 Phase1 DSL / IDL 声明；Phase2+ MUST NOT 在 Core / SDK 事后补检。

## contractPlan [契约与实现落点]

| 层级 | 路径 | 规则 |
|---|---|---|
| DSL | `ofsl/dsl/modules/storage/storage.ofsl.ts` | 唯一手写契约面；add-only 扩展 |
| IR | `ofsl/ir/storage/storage.ir.json` | 仅由 compiler 生成 |
| IDL | `ofsl/idl/storage/storage.json` | 仅由 compiler 发射 |
| C API | `cpp/c_api/ofsn_storage.h` | Generator 维护的稳定 C ABI |
| Core | `cpp/core/storage/storage_core.cpp` | Phase1 内存 XOR stub；Phase2 真实语义唯一手写层 |
| WASM | `dist/wasm/storage/exports.cmake` | Generator / 构建链产物 |

**Phase1 契约摘要**（已落地）：payload 大端 `uint32` 长度前缀 + 字段；错误码 `NOT_FOUND` / `NOT_INITIALIZED` / `CORRUPT_BLOB`；非法参数映射 `OFSN_ERR_INVALID_ARG`。

## sdkTargets [SDK target 与宿主]

| target | 是否启用 | 宿主路径 | 包名 / 交付面 | tier |
|---|---|---|---|---|
| `ts` | yes | WASM | `@openfsn/ofsl-storage`（计划名） | tier-1 |
| `node` | yes | Native N-API | `@openfsn/ofsl-storage-node`（计划名） | tier-1 |
| `cpp_sdk` | yes | Native | `dist/cpp_sdk/storage/` | tier-1 |
| `php` | no | — | 无 v2 宿主证据 | — |
| `java` | no | — | 无 v2 宿主证据 | — |
| `python` | no | — | 无 v2 宿主证据 | — |

**决策**：不机械照抄 `crypto` 六 target；Commons / APP 当前消费链为 TS（WASM）+ Node Native，故 Phase3 只闭合已启用三线。

## matrixPlan [矩阵与向量]

| 向量类别 | 文件 | 覆盖目标 | 阶段 |
|---|---|---|---|
| smoke | `tests/modules/storage/vectors/smoke.json` | init → set → get → remove → clear | Phase1 partial |
| error | `tests/modules/storage/vectors/error.json` | 未 init、空 key、NOT_FOUND、CORRUPT_BLOB | Phase2 |
| cross-language | `tests/modules/storage/vectors/cross-language.json` | C++ Core 与 TS/WASM 可观测一致（P5） | Phase2 |
| permission | `tests/modules/storage/vectors/permission.json` | `storage.secure_*` 允许 / 拒绝 | Phase2 |
| resource-lifecycle | `tests/modules/storage/vectors/resource-lifecycle.json` | 仅当引入 `resource` 后启用 | Phase2+ / RFC 后 |

Matrix manifest：`tests/modules/storage/matrix.manifest.json`（tier-1：`wasm` / `node` / `cpp`）。

## packagePlan [包交付计划]

| 包 | 类型 | 依赖策略 | 发布前验收 |
|---|---|---|---|
| `@openfsn/ofsl-storage` | Module SDK（WASM） | 依赖 `@openfsn/ofsl-runtime`；不直连工作区源码 | pack 后 fresh install、离线 smoke |
| `@openfsn/ofsl-storage-node` | Module SDK（N-API） | 只携带必要 native 资产 | native asset smoke、fresh install |

Phase3 对齐 `docs/_tooling/plan/0008-ofsl-consumer-package-and-native-delivery-plan.md` 的 manifest / 路径泄漏门禁；Phase4 前不宣称 npm 公开发布。

## commonsBridge [Commons 桥接]

本卡定义 OFSL 侧边界；Commons 实现计划 MUST 在 OpenFSN-Commons 仓库另建受管文档后执行（同 `crypto` `0005-commons-crypto-ofsl-replacement.md` 模式）。

| 维度 | 当前态（Commons） | 目标态（Phase4） | 论证 |
|---|---|---|---|
| 包 | `@openfsn/security` 内 `secure-storage` 或相邻路径 | 薄适配层 + `@openfsn/ofsl-storage` / `-node` | 基础 KV 进 OFSL Core，编排留 Commons |
| 密钥派生 | 经 OFSL **`crypto`**（PBKDF2 等）在 TS 适配层组合 | OFSL **`storage.init`** 承载命名空间派生；内部可调 `crypto` Core（RFC 后） | 避免双份 KDF 语义；须 parity 向量 |
| 语义 | 「Commons SecureStorage + crypto KDF」 | 「OFSL Storage 五原语 + Commons 业务包装」 | 二者不可假设二进制兼容 |
| 非目标 | — | 设备指纹、SQLite blob _cipher、锁屏流程 | 保留 Commons Client 层 |

**桥接验收向量（MUST）**：同一 password + key + value，在「旧 Commons 路径」与「OFSL Storage SDK 路径」上行为对照表须文档化；若无法 bit-exact 兼容，MUST 显式 major 迁移而非隐式修复（P15）。

## appSmokeAcceptance [APP smoke 验收]

总验收口径（与用户需求对齐）：**Commons packages 调 OFSL SDK + OpenFSN-APP 可运行**。

| AC ID | 条件 | 证据 | 阶段 |
|---|---|---|---|
| AC-APP-01 | OpenFSN-APP 依赖的 `@openfsn/language` 仍为 Commons 纯 TS，不阻塞 APP 启动 | APP smoke / 启动日志 | Phase4（language 不变更） |
| AC-APP-02 | APP 或 Commons 存储路径改调 `@openfsn/ofsl-storage`（浏览器）或 `-node`（Node）后，核心读写 smoke 通过 | Commons 集成测试 + APP 手工或 CI smoke | Phase4 |
| AC-APP-03 | 权限拒绝路径在 APP 宿主可观测（若 APP 注入 `ofsn_context_t`） | permission 向量 + APP 场景记录 | Phase2+ |
| AC-APP-04 | 无工作区绝对路径、无 monorepo 源码直连（fresh install） | `repro:smoke:offline` 或同等 gate | Phase3 |

logger：APP 当前未使用；不在本卡 AC 范围（见 cross-module boundary 文档）。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### phase1 [Phase1 — 契约与 stub Core（已完成）]

- [x] 创建 `storage.ofsl.ts` 五原语与 `storage.*` 权限。
- [x] 运行 compiler 生成 IR / IDL。
- [x] 更新 `ofsl/registry/modules.json`（`ts` / `cpp_sdk` / `node`，matrix tier-1）。
- [x] 实现 Phase1 stub C++ Core（内存 map + 确定性掩码）。
- [x] 建立 `tests/modules/storage/vectors/smoke.json` 与 matrix manifest。

### phase2 [Phase2 — 真实 Core 与向量闭合]

- [ ] 提交 RFC：`storage` → `crypto` 模块依赖边（Core 内调用 `crypto` 原语或 vendored 同路径链接策略）。
- [ ] 将 stub 替换为真实加密 seal/open（AES-GCM 或 SPEC 冻结算法）；禁止 Native/WASM 分叉实现（H5 / P4）。
- [ ] 接入 PAL 持久化（先 fake PAL snapshot 向量，再平台 PAL）。
- [ ] 补齐 `error.json` / `cross-language.json` / `permission.json`。
- [ ] C++ native smoke：`tests/storage/native/` 扩展 roundtrip 与错误路径。

### phase3 [Phase3 — SDK / matrix / 包交付]

- [ ] Generator 产物闭合：`dist/ts/storage/`、`dist/node/storage/`、`dist/cpp_sdk/storage/`。
- [ ] `npm run build:wasm` / `build:native` / `build:sdk` 针对 `storage` 通过。
- [ ] `npm run test:matrix -- storage` tier-1 全绿并接入 `ci:fast` 或 `ci`（按 owner 裁定范围）。
- [ ] `pack:sdk` + fresh install + 离线 smoke（`repro:smoke:offline` 子集）。
- [ ] 运行 `npm run audit` 与契约/registry 门禁。

### phase4 [Phase4 — Commons 桥接与 APP smoke]

- [ ] 在 OpenFSN-Commons 创建 `secure-storage` → OFSL 桥接执行卡（镜像 `0005-commons-crypto`）。
- [ ] Commons 适配层改调 `@openfsn/ofsl-storage` / `-node`；保留业务 API 面。
- [ ] 冻结旧 / 新路径 parity 或迁移说明。
- [ ] 完成 `appSmokeAcceptance` AC-APP-01–04 记录。
- [ ] 更新本卡 `featureList` / `acceptanceRecords`。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| Phase1 | 契约 + stub Core + smoke 骨架 | 已完成 | DSL / IR / IDL / stub Core / smoke.json |
| Phase2 | 真实 Core + PAL + 扩展向量 | TBD | RFC（依赖边）、Core、error/cross-language/permission 向量 |
| Phase3 | SDK + matrix + pack smoke | TBD | tier-1 matrix 绿、pack / fresh install 证据 |
| Phase4 | Commons 桥接 + APP smoke | TBD | Commons 执行卡、AC-APP 记录 |
| Release | release 证据包 | 未排期 | audit_report、manifest、baseline（`META-Acceptance`） |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| Commons `secure-storage` 与 OFSL v2 语义不一致 | 迁移静默破坏用户数据 | Phase4 强制 parity / 迁移表；禁止 P15 隐式兼容 |
| `storage` → `crypto` 依赖未 RFC | 架构违规 | Phase2 开工前 RFC |
| 过早引入 file `resource` | 复杂度膨胀 | Phase1 service ctx；resource 与 RFC 同步 |
| target 扩至 java/python 无宿主 | matrix 成本 | 维持三 target，按证据增量启用 |
| stub 被误当作生产安全 | 错误安全声明 | 文档与 Core 注释标明 Phase1 stub；Phase2 前不得宣称生产级 |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/module-whitelist-or-rfc: `storage` 已在 v2 白名单，Phase1 合法；新增能力 add-only; bind=feature/module-scope
- policy/single-dsl-source: `storage` 只能有一个 `.ofsl.ts` 和一个 default abstract class; bind=feature/contract-source
- policy/no-manual-ir-idl: IR / IDL 只能由 compiler 生成; bind=feature/generated-contracts
- policy/core-single-implementation: 真实语义只在 `cpp/core/storage/` 一处实现; bind=feature/core-implementation
- policy/no-database-in-storage: 不得提供 SQL / ORM / cache; bind=feature/module-scope
- policy/crypto-dependency-rfc: Core 依赖 `crypto` 须先 RFC 批准模块依赖边; bind=feature/core-implementation
- policy/commons-bridge-parity: Commons 桥接 MUST 有旧 / 新路径对照或迁移声明; bind=feature/commons-bridge
- policy/package-independent-consumption: 公开包 MUST fresh install 且无绝对路径; bind=feature/package-delivery

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/module-scope: done: 完成 `storage` v2 范围、非目标与白名单判定; type=doc; files=docs/storage/plan/0001-storage-overview.md; tests=docs/storage/plan/0001-storage-overview.md
- feature/contract-source: partial: DSL 八原语与权限已落地（Phase4 待闭）; type=code; files=ofsl/dsl/modules/storage/storage.ofsl.ts; tests=tests/generator/activeGeneratorScope.test.mjs; owner=ofsl-storage
- feature/generated-contracts: partial: IR/IDL、C API 与 registry 已同步; type=code; files=ofsl/idl/storage/storage.json,ofsl/registry/modules.json,cpp/c_api/ofsn_storage.h; tests=tests/generator/permissionCatalog.test.mjs; owner=ofsl-storage
- feature/core-stub: partial: 已由 Botan 3 core-real 替代; type=code; files=cpp/core/storage/storage_core.cpp; tests=tests/storage/native/runStorageCoreV2.mjs; owner=ofsl-storage
- feature/core-real: partial: Batch 3B Botan 3 原语复用、OFSLST2 容器、Native 原子持久化与全仓 DAG 防环已实测通过；Phase4 与跨平台待闭; type=code; files=cpp/core/crypto/crypto_primitives.hpp,cpp/core/storage/storage_core.cpp,cpp/core/storage/storage_persistence.cpp,scripts/quality/check-module-dependency-dag.mjs; tests=tests/storage/native/runStorageCoreV2.mjs,tests/quality/moduleDependencyDag.test.mjs; owner=ofsl-storage
- feature/sdk-matrix: partial: 已晋升 activeProfiles，双轨矩阵 18/18 与持久化全绿（Phase4 待闭）; type=code; files=ofsl/registry/modules.json,tests/modules/storage/vectors/smoke.json; tests=tests/storage/native/runStorageCoreV2.mjs; owner=ofsl-storage
- feature/package-delivery: partial: Native/WASM 构建闭合；formal release 仍 pending; type=code; files=openfsn.package.json,CMakeLists.txt; tests=tests/build/all-profiles-selection.test.mjs; owner=ofsl-storage
- feature/commons-bridge: pending: Commons secure-storage → OFSL SDK; type=doc; files=docs/storage/plan/0001-storage-overview.md; tests=docs/_cross-module/plan/0001-commons-logger-language-ofsl-boundary.md
- feature/app-smoke: pending: OpenFSN-APP + Commons 联调 AC; type=doc; files=docs/storage/plan/0001-storage-overview.md; tests=AC-APP-01,AC-APP-02

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/batch3b-storage-botan3-crypto-reuse-and-dag-gate: pass: Batch 3B 经共享 cpp/core/crypto/crypto_primitives.hpp（Botan 3 PBKDF2-HMAC-SHA256 + AES-256-GCM + secure_scrub_memory）替换 storage XOR stub，交付 OFSLST2 容器（exportSnapshot/importSnapshot）与 Native 原子受控持久化（WASM fail-closed），晋升 storage 至 activeProfiles 并落地全仓 DAG 防环门禁（337 文件 134 边 0 环 0 僵尸豁免）；storage 双轨矩阵 18/18、storage_cpp_test.exe（含 11 项路径/UNC/ADS 负例）、test:storage-core-v2、crypto Native 83/83、moduleDependencyDag 3/3 与二轮独立审计 PASS；formal release 仍 pending; covers=policy/core-single-implementation,policy/crypto-dependency-rfc,policy/single-dsl-source,policy/no-manual-ir-idl; tests=tests/storage/native/runStorageCoreV2.mjs,tests/quality/moduleDependencyDag.test.mjs; reviewed=独立审计员+主代理; datetime=2026-11-27T09:20:00+08:00
- test/phase1-contract-landed: pass: Phase1 DSL / IR / IDL / modules.json / stub Core / smoke 向量骨架已落盘; covers=policy/single-dsl-source,policy/no-manual-ir-idl; reviewed=ofsl-plan; datetime=2026-07-06T12:30:00+08:00
- test/phase2-core-real: pending: Phase2 真实 Core 与扩展向量; covers=policy/core-single-implementation,policy/crypto-dependency-rfc; reviewed=—; datetime=2026-07-06T12:30:00+08:00
- test/phase3-matrix-pack: pending: tier-1 matrix 与 pack smoke; covers=policy/package-independent-consumption; reviewed=—; datetime=2026-07-06T12:30:00+08:00
- test/phase4-commons-app: pending: Commons 桥接与 APP smoke AC; covers=policy/commons-bridge-parity; reviewed=—; datetime=2026-07-06T12:30:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

`batch3b-botan3-core-and-active-profile-done/formal-release-pending`。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持 `storage` 经 `cpp/core/crypto/crypto_primitives.hpp` 复用原版 Botan 3 与全仓 DAG 防环门禁，后续按批次推进跨平台与消费接入，不提前宣称 formal release。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Batch 3B 已完成 Botan 3 真加密与敏感内存清零、`exportSnapshot`/`importSnapshot` 与 Native 原子受控持久化、晋升 `activeProfiles` 及全仓 `check:module-dependency-dag`（337 文件 0 环）；双轨矩阵 18/18、`storage_cpp_test.exe`、`test:storage-core-v2`、`moduleDependencyDag` 3/3、`check:ofstd-usage` 0 findings 与二轮独审均 PASS；Phase4 Commons 桥接与 formal release 仍 pending。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.2 | 2026-11-27 | Batch 3B：storage 复用 cpp/core/crypto/crypto_primitives.hpp（Botan 3）实现真加密/OFSLST2 容器/Native 受控原子持久化并晋升 activeProfiles，落地全仓 DAG 防环门禁，二轮独立审计 PASS；formal release 仍 pending。
- 1.1 | 2026-07-06 | 对齐 PlanV1：implementationPlan 子节 id 格式、guidance 块逐字匹配。
- 1.0 | 2026-07-06 | 初版：Phase1 状态固化，Phase2–4、`commonsBridge`、`appSmokeAcceptance` 按 crypto 流程定义。
