---
id: ofsl-architecture-spec-keyword-index-and-history
type: doc.spec
protocol: aiep@1.0
template: SpecV1
status: active
module: docs
version: "1.0"
datetime: "2026-12-21T03:00:00+08:00"
---

# title [SPEC-Architecture：全仓关键词速查索引与早期版本历史归档]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

无损承载 OFSL-Architecture.md 的全仓关键词速查索引表与早期架构版本修订历史归档，维持架构 SSOT 主文件容量余量。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 本规格的系统介绍、目标读者和地位 |
| `scope` | 本规格涵盖与不涵盖的内容边界 |
| `requirements` | 展开主题章节速查索引 |
| `principles` | 无损迁入的详细规范条款与规则细表 |
| `structuredRules` | 可审计的约束规则 |
| `featureList` | 本规格覆盖的可追踪规范条目 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前状态和迁移说明 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL-Architecture.md](../OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本规格是 `OFSL-Architecture.md` 的辅助导航与历史归档子文档，集中承载全仓高频关键词速查表（原 `dependencies/keywordIndex`）及早期架构版本修订记录，确保主文档在保持完整 H1–H5 / P1–P15 与模块边界的前提下满足字节容量限制。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

为在 `v2.20 G1 Wave 0-B0` 预留后续架构演进空间并消除 `OFSL-Architecture.md` 临界 40 KB 及 `>2000 码点` 告警，将长关键词速查表与早期版本记录无损迁入本子文档；所有定位路由与历史记录均逐条保留，不改变任何架构约束语义。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、模块开发者、AI 协作代理与架构审查者。需要按关键词快速定位具体 SPEC / META 章节或追溯早期版本变更摘要时查阅本文。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖全仓关键词索引路由与 `OFSL-Architecture.md` 早期版本历史归档；不定义 H1–H5、P1–P15、模块职责或发布门禁（唯一真源仍为 `OFSL-Architecture.md`）。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

| 范围 | 迁移来源 | 内容边界 |
|---|---|---|
| 核心/运行时/错误/边界关键词索引 | `OFSL-Architecture.md#keywordindex` | allocator、状态码、`OFSLError`、句柄、`ofsn_context_t`、日志/CSPRNG、ABI/UTF-8 路由 |
| 契约/编译器/SDK/规范关键词索引 | `OFSL-Architecture.md#keywordindex` | DSL/IDL/IR、VerifyIRPass、Generator/EJS、multi-wasm、命名/目录/红线、META 路由 |
| 早期版本历史归档 | `OFSL-Architecture.md#versionhistory` | `1.5` 至 `1.21` 历史版本变更记录完整归档 |

**不在本子文档**：最近核心版本记录与全部架构约束正文保留在 `OFSL-Architecture.md`。

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

| § | 归档主题 | 对应 `principles` 子节 |
|---|---|---|
| K1 | 运行时、内存、错误码、权限与治理关键词速查 | `keywordRuntimeAndGovernance` |
| K2 | 类型、Compiler、Generator、SDK 与规范关键词速查 | `keywordCompilerAndSdk` |
| G1 | `OFSL-Architecture.md` 核心名词术语（高频） | `coreGlossary` |
| H1 | `OFSL-Architecture.md` 早期版本记录归档（1.5–1.23） | `earlyVersionHistory` |

## principles [规范细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### keywordRuntimeAndGovernance [K1 运行时、内存、错误码、权限与治理关键词速查]

看到运行时、错误码、权限或治理发布相关关键词不知道去哪查时，按本表定位：

| 关键词 | 去哪 |
|--------|------|
| v1/v2 allocator 入口 | Core §C3 / SPEC-CAPI §13.2 |
| `ofsn_status_t` / 错误码 | Core §C4 / SPEC-CAPI §14 |
| `OFSLError` 跨语言契约 | Core §C4 / SPEC-CAPI §14.2 |
| `OFSN_ERR_BUFFER_TOO_SMALL` 两阶段调用 | SPEC-CAPI §13.3.1 |
| `ofsn_<module>_t` 不透明句柄 | Core §C7 / SPEC-CAPI §13.4 |
| `ofsn_context_t` 权限载体 | Core §C9 / SPEC-Runtime-PAL |
| JSON Schema / RuleRegistry | SPEC-Executable-Contracts / `ofsl/schema/` / `ofsl/registry/` |
| AST allowlist | SPEC-Executable-Contracts §6.2 / SPEC-DSL §5.5 |
| `OFSN_ERR_PERMISSION_DENIED` | SPEC-Runtime-PAL §6.3 / ofsl/registry/errors.json |
| RFC 状态机 | META-Governance-Release / docs/rfc/README.md |
| baseline diff | META-Governance-Release §6.3 / docs/ci/OFSL-CI-MVP.md §15 |
| `audit_report` / artifact manifest | META-Governance-Release §6.4-§6.5 / ofsl/schema |
| 模块级边界 | SPEC-Modules |
| `ofsn_log_*` 日志接口 | SPEC-CAPI §13.7 |
| `ofsn_random_bytes` CSPRNG | SPEC-CAPI §13.9 |
| `OFSN_ABI_VERSION` | META §17.2 |

### keywordCompilerAndSdk [K2 类型、Compiler、Generator、SDK 与规范关键词速查]

看到类型、编译器、Generator、SDK 或仓库规范相关关键词不知道去哪查时，按本表定位：

| 关键词 | 去哪 |
|--------|------|
| `ownership` 三值（caller/transfer/borrow） | Core §C2 / [`../spec-idl-ir/types.md`](../spec-idl-ir/types.md) |
| `attributes.requires` 权限声明 | Core §C9 / [`../spec-idl-ir/json-idl.md`](../spec-idl-ir/json-idl.md) |
| `attributes.async` 异步 | Core §C3 异步切片 / SPEC-CAPI §13.3.2 |
| `attributes.thread_safe` 线程安全 | SPEC-CAPI §13.3 |
| IDL v1 闭集（10 原语 / 3 复合 / 3 kind） | Core §C2 / [`../spec-idl-ir/types.md`](../spec-idl-ir/types.md) |
| IR Class A/B/C 字段分类 | Core §C5 / [`../spec-idl-ir/ir.md`](../spec-idl-ir/ir.md) |
| `VerifyIRPass` 红线清单 | [`../spec-compiler/verify-ir-pass.md`](../spec-compiler/verify-ir-pass.md) |
| Pass 链（Parse/Semantic/TypeCheck/EmitIR/Canonicalize/Verify/EmitIDL） | Core §C5 / [`../spec-compiler/pass-chain.md`](../spec-compiler/pass-chain.md) |
| Generator 5 类产出 | Core §C8 / [`../spec-compiler/generator-contracts.md`](../spec-compiler/generator-contracts.md) |
| EJS 模板引擎选型 | [`../spec-compiler/template-engine.md`](../spec-compiler/template-engine.md) |
| multi-wasm 物理隔离规则 | Core §C3 / SPEC-SDK §13.6.0 |
| WASM 导出 `exports.cmake` | SPEC-SDK §13.6.2 |
| Emscripten `-fexceptions` | SPEC-SDK §13.6.1 |
| TS SDK WASM 加载约定 | SPEC-SDK §13.5.1 |
| Windows UTF-16W 路径 | SPEC-CAPI §13.8.2 |
| 命名 `ofsl.*` / `ofsn_*` / `OFSN_*` | Core §C7 / SPEC-Repo §10 |
| 仓库目录结构 | SPEC-Repo §11 |
| 禁止行为红线 | SPEC-Repo §12 |
| 测试覆盖率门槛 | META §15 |
| 工具链兼容矩阵 | META §18 |

### coreGlossary [G1 核心名词术语（高频）]

| 术语 | 含义 | 落点 |
|------|------|------|
| **能力家族** | 相关 SDK 模块的产品 / 文档分组，不直接拥有 ABI 或 resource，也不自动声明 PAL Provider | 如 `network` family、`id` family |
| **SDK 模块** | 独立安装与版本化的开发包，可由 manifest 组合多个契约单元 | 如 `@openfsn/ofsl-network` |
| **契约单元** | Compiler / IDL / C ABI / WASM 的最小生成和隔离单位 | `ofsl/dsl/modules/<contract-unit>/<contract-unit>.ofsl.ts` |
| **受限 TS 契约源** | 契约单元的**唯一**书写输入 | 每契约单元一个 `.ofsl.ts` |
| **DSL 编译器** | 从契约源到 **IR + JSON IDL** 的确定性工具链 | `packages/ofsl-dsl-compiler/` |
| **AST** | TS 解析后的语法树；编译器内部 | 不落盘 |
| **IR** | 编译器内部稳定中间层 | `ofsl/ir/<contract-unit>/<contract-unit>.ir.json` |
| **JSON IDL** | 对外稳定契约制品；Generator 唯一输入 | `ofsl/idl/<contract-unit>/<contract-unit>.json` |
| **Generator** | `JSON IDL → 各语言 SDK + C 头 + 胶水` | `generator/` |
| **C API** | 契约单元的跨语言二进制协议表面（`ofsn_*` 前缀） | `cpp/c_api/ofsn_<contract-unit>.h` |
| **C++ Core** | 契约单元真实能力实现层；唯一手填层 | `cpp/core/<contract-unit>/` |
| **SDK** | 对外开发包；可由 manifest 组合多契约单元 | active façade 位于版本化 `runRoot` 的 `generated/{ts,cpp_sdk}/` 与 `sdk/{c,cpp,wasm,ts,js,demo}/`，见 [Plan0046](../../_tooling/plan/0046-openfsn-ecosystem-config-version-artifact-plan.md)；Node/Java/PHP/Python 目录仅属历史路径，不得恢复 |
| **`@openfsn/ofsl-runtime`** | WASM 路径专用 JS 运行时 | npm 包；**仅** TS SDK 路径使用 |

### earlyVersionHistory [H1 OFSL-Architecture.md 早期版本记录归档]

下表无损归档从 `OFSL-Architecture.md` 迁出的早期版本记录（最近核心版本仍保留于主文档 `versionHistory`）：

- 1.23 | 2026-09-09 | 同步 RFC-0023。
- 1.22 | 2026-08-23 | 记录 filesystem accepted 与 V1 候选 / release 边界。
- 1.21 | 2026-08-16 | RFC-0019 将 v1 active SDK 收敛为 TS / C++。
- 1.20 | 2026-08-16 | OFSTD v0.7 Execution经clean-HEAD九项release gate闭环并绑定a509414d；仅解锁Plan0031，普通模块迁移仍锁定。
- 1.19 | 2026-08-15 | OFSTD v0.7 execution经唯一callback registry/envelope与WorkerProvider完成双轨、六SDK实现；release closeout前保持Plan0031锁定。
- 1.18 | 2026-08-15 | OFSTD v0.6 Atomic/Synchronization与resource lifecycle linearization闭环，解锁Plan0030。
- 1.17 | 2026-08-15 | OFSTD v0.5 闭环，解锁 Plan0029。
- 1.16 | 2026-08-13 | RFC-0013：固定 Foundation leaf、跨 unit 复制载体与单一 `ofsn_*` ABI。
- 1.15 | 2026-08-09 | 文档地图新增 draft `OFSTD-Architecture.md` 路由；不改变现有 H1-H5 / P1-P15 或模块依赖规则，OFSTD 实施仍须 RFC。
- 1.14 | 2026-07-15 | 将本地服务器修正为 placement-aware server SDK，冻结 `local|gateway|auto` 与 Standard Web 行为；不新增 H/P 条数。
- 1.13 | 2026-07-15 | 同步 RFC-0008：区分能力家族、SDK 模块与契约单元；一个 SDK 可显式组合多契约文件，服务器独立 SDK；澄清 H3/H5/P7/P9，不新增 H/P 条数。
- 1.12 | 2026-07-15 | 同步 RFC-0007：平台差异由 OFSL-owned Provider 补齐，消费者只使用统一生成 SDK；不新增 H/P 条数。
- 1.11 | 2026-06-29 | 按 live registry 修正 SDK 四路径残留：H4 / P7 改为 v1 核心四路径 + 当前 `modules.json` 启用路径；记录 `crypto` 六 target、C/JS 交付面与 Java/Python 分层；不新增 H/P 条数。
- 1.10 | 2026-06-28 | 收敛读取路由：区分架构 / 开发判断与纯命令型测试，避免将文档地图当作全量必读清单；不新增 H1–H5 / P1–P15 条数。
- 1.9 | 2026-06-28 | 命名策略从「Java 风格」收束为 OpenFSN canonical SDK 命名：命名空间 / 包路径承载归属，公开文件 / 类 / 类型 PascalCase 且缩写全大写；不新增 H1–H5 / P1–P15 条数。
- 1.7 | 2026-06-26 | 收口「各端实现」禁令并登记 `crypto` 后端：禁按平台 / 宿主选不同算法或后端；`crypto` 后端改为单一 vendored mbedTLS（Native + WASM 同源编译）。不新增 H/P。
- 1.6 | 2026-06-24 | 回收 `crypto` 模块表中的旧外部后端当前态表述：相关依赖已删除，`crypto` v2 后端重新回到待选型状态；不新增模块、不改变 H1-H5 / P1-P15。
- 1.5 | 2026-06-24 | 根据 `crypto` 后端决策同步业务模块表：`crypto` v2 后端由旧候选表述改为特定外部库方案，并明确 static/shared 与 WASM 构建证据仍按执行卡验收；不新增模块、不改变 H1-H5 / P1-P15。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/arch-keyword-index-parity: 全仓关键词速查表须与 OFSL-Architecture.md 及各 SPEC/META 实际章节号保持一致，迁移后不丢失任何关键词条目; bind=feature/arch-keyword-index
- policy/arch-history-archive-lossless: 从 OFSL-Architecture.md 迁出的早期版本记录须保持原始版本号、日期与摘要完整，禁止删改既有历史事实; bind=feature/arch-history-archive

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/arch-keyword-index: done: 无损承载 OFSL-Architecture.md 全仓关键词速查表（36 项路由）; type=doc; files=docs/architecture/spec-architecture/keyword-index-and-history.md; tests=docs/architecture/spec-architecture/keyword-index-and-history.md
- feature/arch-history-archive: done: 无损归档 OFSL-Architecture.md 1.5–1.21 版本修订历史; type=doc; files=docs/architecture/spec-architecture/keyword-index-and-history.md; tests=docs/architecture/spec-architecture/keyword-index-and-history.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/spec-architecture-split: pass: 从 OFSL-Architecture.md 纯结构无损迁移关键词索引与早期版本记录至 SpecV1 子文档，自由子节均低于 2000 码点; covers=policy/arch-keyword-index-parity,policy/arch-history-archive-lossless; reviewed=OFSL-doc-engineer; datetime=2026-12-21T03:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active；已完成从 `OFSL-Architecture.md` 关键词索引与早期历史的纯结构拆分。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持全仓关键词定位表与早期历史归档的完整可检索性，配合主架构 SSOT 演进。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成 36 项关键词路由与 1.5–1.21 版本历史无损迁移。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0 | 2026-12-21 | 从 `OFSL-Architecture.md` 纯结构拆分创建本 `SpecV1` 子文档，无损承载关键词速查索引与 1.5–1.21 版本历史。
