---
id: ofsl-rfc-0052-v2-18-database-compression-and-id128
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: database
version: "1.0.1"
datetime: "2026-12-18T12:00:00+08:00"
rfc: "0052"
title: v2-18-database-compression-and-id128
created: "2026-12-16"
owners: OpenFSN
approvers: OFSL-maintainer
triggers: runtime_pal_public_surface
related_prs: none
supersedes: none
superseded_by: none
---

# title [v2.18.0 Database 高并发连接池/MariaDB 强 TLS/受管 DDL、Compression 全编码器与 Snowflake128 演进决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

批准 `v2.18.0` 跨模块演进：`database` 在 OFSL 自有层封装自定义 `soci::backend_factory`（MariaDB `mysql_optionsv` 强 TLS，禁改 `third_party/soci`）、`soci::connection_pool` 读写分池、`database.schema` 受管结构化 DDL 与门控 `executeBatch` 并晋升 `ofsl-database-server`；`compression` 引入 `brotli`+`zstd`（锁 BSD-3-Clause）并接入 `bzip2`/`xz`(0BSD) 与 RFC 1950 `zlib`；`id_snowflake` 增补 `Snowflake128` 并收口基础模块 `ownerCleanup`。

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

落实 `Plan0010` `v2.18.0` P3.1 与 P3.2，补齐 OFSBT 所需的 SQLite/MariaDB 高并发连接池、受管结构化 DDL、压缩全编码器对齐 `node:zlib` 与 128 位分布式 ID。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

既有 `database` 仅含单连接与 17 项受管端点，缺少 MariaDB 强 TLS 选项注入、连接池、结构化 DDL 与游标/批量增强；`compression` 仅含 gzip/raw deflate；`id_snowflake` 仅含 64 位 ID。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、Database/Compression/ID 开发者、OFSBT 迁移团队与独立审查员。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

严禁修改 `third_party/soci` 及任何第三方源码；`database.schema` 严禁暴露自由 DDL SQL 字符串；`database.sql_batch`（`executeBatch`）仅接受结构化批量 DTO（`BatchOperationItem[]`），零裸 SQL 注入面；`xz` 仅编 `src/liblzma/`（0BSD），禁编 CLI；`zstd` 显式锁 BSD-3-Clause。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

1. `database`（add-only）：新增独立高危权限 `database.schema` 与 `database.sql_batch`；在 OFSL 自有层通过自定义 `soci::backend_factory` 拦截 MariaDB `mysql_init` + `mysql_optionsv` 强 TLS 注入；落地基于 `std::chrono::steady_clock` 的读写分池 `soci::connection_pool`（归还回滚清洗 + `OpenOptions.poolProfile`）；落地结构化 DTO 表/索引/列/CHECK AST DDL（MariaDB `TEXT`→`VARCHAR(N)` 自动映射 + 迁移锁，零自由 DDL SQL）；开放门控于 `database.sql_batch` 的结构化批量 DTO `executeBatch`（输入 `BatchOperationItem[]` 含 `BatchOperationKind`/`entityId`/`record`/`entityIdValue`/`patch`/`filter`/`conflictFields`，返回 `BatchOperationResult`，复用受审计单记录 DML 链路，零裸 SQL 注入面），并增补 `upsert`/批量写/嵌套过滤/投影/聚合/游标/`savepoint` 与 SQLite `BEGIN IMMEDIATE`/受控 PRAGMA；将 `@openfsn/ofsl-database-server` 晋升 `active`。
2. `compression`（add-only）：静态引入 `brotli v1.2.1`（MIT）与 `zstd v1.5.7`（锁 BSD-3-Clause），结合仓内 `zlib`/`bzip2`/`xz`（仅 `src/liblzma/` 0BSD）补齐 RFC 1950 `zlib`（含预置词典）、`bzip2`、`xz`、`brotli`、`zstd` 一次性与流式编解码，全编码器强制解压窗口与 16 MiB 输出硬上限。
3. `id_snowflake` 与基础模块（add-only）：新增 `Snowflake128`（128 位单调 ID 含时间戳/节点/序列/随机位）并收口 `ownerCleanup` 与 `ofstd`/`uri`/`storage`/`logger` 资源清理一致性。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| OFSL 自有 `soci::backend_factory` + 结构化 DDL DTO | 是 | 零改动 `third_party/soci`、零自由 SQL 注入面 | 需编写结构化 AST 到方言编译器 | 严守红线 14 与小程序零信任边界 |
| 给 `third_party/soci` 打补丁支持 MariaDB TLS | 否 | 代码行数略少 | 违反红线 14 严禁修改 `third_party/` 源码 | 明确禁止 |
| 开放自由 DDL 字符串接口 | 否 | 灵活 | 直接击穿小程序零信任模型 | 违反 Plan0010 强约束 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

OFSBT 72 个 SQLite 文件与服务端高并发 MariaDB、压缩编解码及 128 位 ID 均可直接替换为 OFSL 原生标准库，三端共享核心实现。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

DDL 标识符与 CHECK AST 若校验不严可能导致 SQL 注入；连接池归还若不回滚未提交事务会污染后续租户；解压炸弹可能耗尽内存。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

标识符仅放行 `[A-Za-z_][A-Za-z0-9_]{0,63}`，CHECK AST 仅限白名单运算符与字面量/列名；连接归还池前强制检测并回滚未提交事务，异常连接立即销毁重建；全压缩解码强制内存窗口与 16 MiB 输出硬上限并配压缩炸弹负例测试。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc0052-zero-third-party-patch-and-structured-ddl: 严禁修改 `third_party/` 源码，MariaDB TLS 必须在 OFSL 自有层封装 `soci::backend_factory`，`database.schema` 严禁暴露自由 DDL SQL; bind=feature/rfc0052-v218-intake
- policy/rfc0052-compression-bounds-and-licenses: `compression` 全编码器必须施加解压窗口与输出硬顶，`xz` 仅编译 `src/liblzma/`（0BSD），`zstd` 显式锁 BSD-3-Clause; bind=feature/rfc0052-v218-intake

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

已批准（accepted），按 `Plan0010` 维护者授权转入实施。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

完成 `database`、`compression` 与 `id_snowflake`/基础模块 `v2.18.0` 实施与 Windows 验收。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

RFC-0052 已建立并批准，进入 `docs/database/plan/0008-database-v2-18-pool-ddl-and-compression-plan.md` 实施。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0.1 | 2026-12-18 | 同步 executeBatch 契约表述：由裸 SQL 词法与 sqlite3_prepare_v2 pzTail 校验同步为结构化批量 DTO（BatchOperationItem[] / BatchOperationResult，权限 database.sql_batch，零裸 SQL 注入面）。
- 1.0.0 | 2026-12-16 | 按 Plan0010 P3.1/P3.2 批准 `v2.18.0` 跨模块演进决策。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc0052-v218-intake: partial: 准入 `v2.18.0` database/compression/id_snowflake 与基础模块补齐; type=doc; files=docs/rfc/RFC-0052-v2-18-database-compression-and-id128.md; tests=docs/rfc/RFC-0052-v2-18-database-compression-and-id128.md

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0052-accepted: pass: 已按 Plan0010 拍板选型核验红线 14/16 与零信任约束，准入实施; covers=policy/rfc0052-zero-third-party-patch-and-structured-ddl,policy/rfc0052-compression-bounds-and-licenses; reviewed=OFSL-maintainer; datetime=2026-12-16T21:40:00+08:00

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

[SOCI 4.1.4](https://github.com/SOCI/soci)；[Brotli](https://github.com/google/brotli)；[Zstd](https://github.com/facebook/zstd)。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

[Plan0010 总计划](../_cross-module/plan/0010-ofsl-v2-16-to-v2-19-ofsc-ofsbt-roadmap-plan.md)；[Database SOCI Spec](../database/spec/0002-database-soci-orm-api.md)。

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### ossPins [锁定版本]

`brotli` v1.2.1（MIT）、`zstd` v1.5.7（显式锁定 BSD-3-Clause）；复用仓内 `soci 4.1.4`、`sqlite3`、`mariadb-connector-c`、`zlib`、`bzip2`、`xz/src/liblzma`（0BSD）。
