---
id: ofsl-rfc-0036-soci-database-orm
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: database
version: "0.4.0"
datetime: "2026-11-26T22:10:00+08:00"
rfc: "0036"
title: soci-database-orm
created: "2026-11-14"
owners: OpenFSN
approvers: none
triggers: module_dependency, runtime_pal_public_surface, abi_breaking
related_prs: none
supersedes: none
superseded_by: none
---

# title [SOCI 统一 ORM 准入、跨语言接口投影与 SQLite/MySQL 双后端边界]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

维护者于 2026-11-16 接受 RFC-0036 v0.2.0；v0.3.0 于 2026-11-21 获授权维护者批准，仅启动 Plan0007 首批 11 个实体端点开发，executeBatch 仍关闭。技术核证及产品验收仍按 Plan0007 执行。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | RFC 目录 |
| `overview` | 背景与影响范围 |
| `decision` | 依赖、接口与权限决策 |
| `alternatives` | 已考虑的替代路径 |
| `consequences` | 迁移、权限与验收影响 |
| `structuredRules` | 可验证约束 |
| `featureList` | 本决策关联功能 |
| `acceptanceRecords` | 准入和实现验收状态 |
| `currentStatus` | 待审批及实施边界 |
| `versionHistory` | 草案版本 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL RFC 目录](README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

冻结 SOCI 必选的 ORM 方向，统一数据库创建、打开、实体操作、事务和 SOCI 受控能力在各语言 SDK 的体验。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

[RFC-0030](RFC-0030-database-sqlite-mysql-unified-api.md) 的既有批准及 R6 证据属于显式 SQL 范围。本提案改变依赖、公开契约与调用路径。Commons 的类组织是体验参考，SOCI 官方 API 和后端能力表是能力来源。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、生态应用开发者、SDK、SOCI 依赖与 Runtime 权限负责人及消费验收人员。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本修订限定原版 SOCI v4.1.4 的 17 个受管端点（v0.3 首批 11 项 + v0.4.0 add-only 增补 6 项条件查询/写与命名只读查询），executeBatch 继续独立门控；MariaDB 仅可信 Native 动态库，弃 PostgreSQL。实施见 [Plan0007](../_cross-module/plan/0007-database-sqlite-mysql-unified-api-plan.md)，接口见 [SPEC-0002](../database/spec/0002-database-soci-orm-api.md)。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

**RFC-0036 v0.4.0 已获授权维护者批准：在 v0.3 首批 11 个实体端点上 add-only 增补 6 个受控查询/条件写/命名只读查询端点（沿原版 SOCI 4.1.4）；executeBatch 仍关闭。**

1. 固定原版 SOCI v4.1.4。会话使用 `soci::session`；statement、`use/into`、row/rowset 和事务使用原版实现。`soci::type_conversion` 只映射 C++ 类型与 SOCI 基本类型或 values；SOCI 没有从实体自动生成 CRUD SQL 的正式 API，DDL builder 也不是 DML builder。OFSL 只允许按可信 catalog 描述生成有限的主键 CRUD 绑定模板，不建设通用 ORM/SQL 执行引擎。
2. 活动公开面恰为 17 个端点：首批 11 项与 v0.4.0 add-only 6 项（`Repository.findBy/findOneBy/count/updateBy/removeBy`、`Session.query`）。实体方法不接 SQL，`updateBy`/`removeBy` 强制非空条件；`Session.query` 仅执行 catalog 预登记只读查询并拦截注释/反斜杠转义/写语句/列数失配。DSN/凭据/路径/SOCI 指针不公开。
3. 唯一接受 SQL 的公开入口为 `Session.executeBatch(ctx, items)`，每项是 `{sql, parameters}`。它是第 12 项独立门控能力，默认关闭；不得从 `database.execute` 自动授权，须单独的 `database.sqlBatch` 授权、受信解析和明确启用批准。执行前须逐项完成授权、单语句、参数及资源预算验证；一项只能是一条语句，不得分号拆分。启用后仅接受 DML，明确拒绝 `SELECT`、DDL、事务控制和多语句。若存在活动外层事务，必须在第一条 SQL 前拒绝；无外层事务时由一个新的 SOCI `transaction` 管理整批，全部成功才 commit，任一失败整体 rollback；不得嵌套事务或使用 savepoint。只返回真实受限结果，不生成合成执行回执。
4. 保留 OFSL Runtime 的调用 identity、capability、受管 URI/不透明句柄、逐操作静默重验、真实宿主隔离和既有行/绑定/SQL/结果限额。默认截止 30000 ms，可配置至多 300000 ms；此预算不能降低 Native 首开隔离、正式 Web OPFS、Worker 取消/排空或 Runtime 资源权限合同。
5. 保留 Native、正式 Web/WASM 与适用 SDK 交付目标。SQLite Native/Web 使用现有受管路径及官方 OPFS；MySQL 仅可信服务端、须通过 RFC-0026 隔离和真实后端门；PostgreSQL 后置。
6. 不包含通用 Filter/Join/Aggregate、schema/migration manager、游标/Blob/sequence/routine/reconnect、savepoint 或旧 50 项数量。SOCI 本身不提供单语句解析、Runtime 权限、VFS 或真实隔离；缺口保持门控，不通过自研或修改上游补齐。
## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 原版 SOCI 组合有限实体 CRUD | 是 | 复用 session、绑定、结果和事务 API；公开面可审 | CRUD 模板仍须受信 catalog 描述 | 不引入通用执行器，保持 OFSL 资源与权限边界 |
| 独立 database.sqlBatch 批量入口 | 是，待单独门控 | 满足受控批量 SQL 需求，绑定参数且集中预算 | SOCI prepare 不证明单条语句边界；需独立授权和解析审查 | 未通过门控前不启用，禁止回退到旧 execute |
| 保留完整自研 ORM、50 项和通用查询 DSL | 否 | 功能面广 | 重复 SOCI 能力并扩大语义、授权与跨后端实现 | 不属于最新批准范围 |
| 暴露 SQL 给实体方法或暴露 SOCI 指针 | 否 | 调用灵活 | 破坏实体合同和托管资源/ABI 边界 | 实体 API 禁 SQL 输入，底层类型不公开 |
## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- 数据库消费者只使用主键 CRUD、显式事务和不透明资源句柄；实体 API 不再重复 SOCI 未提供的通用 ORM 能力。
- 运行时可以分别审查实体权限与 SQL 批量权限，原生 SOCI 绑定和事务调用可直接从候选链接和运行证据核对。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- 收窄旧候选会删除多余端点；调用方需迁移至 11 个实体端点，SQL 批量仍等待单独授权。SOCI 不自动生成 CRUD SQL，也不保证 SQLite 输入只有一条语句。
- Windows x64 生产链接目前未形成 DLL；宿主隔离、Web OPFS 与 MySQL 真实后端仍未验收。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- 由 SPEC-0002 和 Plan0007 定义最小 API、候选写集和消费者迁移；保留历史 R6/candidate/receipt 身份，不把旧 50 项继续当作要求。SQL batch 在单独权限、逐条单语句审查、结果预算及正式 RFC 决定前保持关闭。
- 按既有生成和交付链修复活动 Core 的链接符号；以实际生产 DLL/SDK/Web/SQLite 与受管权限验收判断完成。不得把当前 test-only 27/27 或历史候选称为交付通过。
- 原 Runtime、平台隔离、Worker 取消/排空和数据库预算由各 owner 按原合同验证；SOCI 的类型映射、DDL 或 statement API 不替代这些保证。
## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/orm-soci-stock: session、statement、use/into、row/rowset、类型映射和事务调用原版 SOCI v4.1.4; bind=feature/soci-orm-intake
- policy/orm-surface-minimal: 公开受管面为 17 个具名端点（11 主键 CRUD + v0.4.0 add-only 6 项条件查询/写与命名只读查询），executeBatch 继续单独门控关闭; bind=feature/soci-orm-intake
- policy/orm-authorization-v03: getRepository/实体 CRUD/事务/释放逐操作沿用原 Runtime 授权与 owner 校验；executeBatch 仅拟议独立 database.sqlBatch 授权，不继承 database.execute; bind=feature/soci-orm-intake
- policy/orm-catalog-sql: 实体查询/条件 DML 与命名只读查询只由受信 catalog 绑定白名单列并经原版 SOCI 执行；无任意 SQL、Join/Aggregate、schema、cursor、routine 或 savepoint; bind=feature/soci-orm-intake
- policy/orm-batch-gate: executeBatch 默认关闭，只接受 DML 并拒绝 SELECT；单语句、授权、预算及原子性审查后方可独立启用；活动外层事务前置拒绝; bind=feature/soci-orm-intake
- policy/orm-backends-v03: SQLite Native/Web 和可信 Native MySQL 保留各自隔离门，MySQL 受 RFC-0026，PostgreSQL 后置; bind=feature/soci-orm-intake
- policy/orm-soci: 历史映射，仅对应 RFC-0036 v0.2.0 旧规则及该版审批，不声明 v0.3.0 当前行为或授权; bind=feature/soci-orm-intake
- policy/orm-surface: 历史映射，仅对应 RFC-0036 v0.2.0 旧规则及该版审批，不声明 v0.3.0 当前行为或授权; bind=feature/soci-orm-intake
- policy/orm-authorization: 历史映射，仅对应 RFC-0036 v0.2.0 旧规则及该版审批，不声明 v0.3.0 当前行为或授权; bind=feature/soci-orm-intake
- policy/orm-backends: 历史映射，仅对应 RFC-0036 v0.2.0 旧规则及该版审批，不声明 v0.3.0 当前行为或授权; bind=feature/soci-orm-intake
## featureList [功能清单]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/soci-orm-intake: partial: SOCI ORM 2.9.0 SQLite 可信宿主首批 11 端点已跨 Win/Linux/Web 验收，MySQL/executeBatch 继续门控; type=doc; files=docs/_cross-module/plan/0007-database-sqlite-mysql-unified-api-plan.md,docs/rfc/RFC-0036-soci-database-orm.md; tests=tests/modules/database/**,tests/database/**

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc-0036-v0-4-batch2b-query: pass: Batch 2B(v0.4.0)add-only 6项SOCI 4.1.4端点(findBy/findOneBy/count/updateBy/removeBy/Session.query)：schema/compiler(27)/generator(690)/sdk-target-registry/ofstd-usage(0违规)全绿；MariaDB 11.8.10 G4[G4-0..4]含/*M!/\"/--1/列数不匹配负向全绿，dumpbin证实ON连libmariadb.dll/OFF仅bcrypt+KERNEL32；SQLite 34/34、WASM编译与WebLocks 5/5全绿；二轮独审PASS(2P0+3P1+2P2全闭合)；executeBatch关，2.9.0与third_party零改动。; covers=policy/orm-soci-stock,policy/orm-surface-minimal,policy/orm-authorization-v03,policy/orm-catalog-sql,policy/orm-backends-v03; reviewed=二轮独审PASS+红线12; datetime=2026-11-26T22:10:00+08:00
- test/rfc-0036-mariadb-g4-win-x64-batch2a: pass: Batch 2A(Win x64)接入LGPL-2.1 libmariadb.dll(3.4.11,Schannel)+原版SOCI 4.1.4 soci_mysql(OFSL_DATABASE_ENABLE_MARIADB=ON)；dumpbin核实开启动态依赖libmariadb.dll、关闭0泄漏，Web/static隔离；runMariaDbG4.mjs拉起mariadbd 11.8.10跑通11端点、多类型/防注入、事务与约束恢复、触发器/默认值拒绝、撤权与只读重连；SQLite 33/33、ofstd-usage与独审二轮PASS。前置：账号须具TRIGGER权限；Linux RPATH待后续。; covers=policy/orm-soci-stock,policy/orm-backends-v03,policy/orm-authorization-v03; reviewed=独审二轮PASS+红线12弹窗; datetime=2026-11-26T19:50:00+08:00

### v03AndBatch1Records [v0.3 与 Batch 1 验收记录]
- test/rfc-0036-mariadb-dep-switch-batch1: pass: 按用户批准与红线12开发前确认完成Batch 1依赖切换：删除gitignored的GPLv2 third_party/mysql(48016文件/1079.57MB)；引入LGPL-2.1 MariaDB Connector/C 3.4.11源码至third_party/mariadb-connector-c/(485文件/4.79MB,归档SHA256=7cdb35c571dd0c187f806f569285829d31b4aba4feb93957a034b0b1e887e276,动态库交付边界)；下载校验官方预编译MariaDB Server 11.8.10 LTS至gitignored目录third_party/mariadb-server/(Win x64 SHA256=05d04b46...8d17且mariadbd.exe --version通过,Linux x64 SHA256=15ca4027...2027且WSL ELF mariadbd --version通过,仅独立进程运行)；放弃PostgreSQL；2.9.0 SQLite封版与C++ Core未改动，不做本地迷你IM集成测试。; covers=policy/orm-soci-stock,policy/orm-backends-v03; reviewed=Batch1依赖核验+红线12开发前弹窗确认; datetime=2026-11-26T17:25:00+08:00
- test/rfc-0036-v0-3-sqlite-active-290: pass: 2.9.0(dd6a2a89e)将 database 准入 activeProfiles（原版 SOCI 4.1.4 + 唯一 ofsl_sqlite 3.46.1 + 可信应用宿主，11 API，executeBatch 关）：Win x64 33/33、Linux x64 32/32、Web OPFS（Chrome151/Edge138/FF153+Linux探针）9/9、独立三轮审计 PASS_WITH_NOTES；已封版 dist/{web(17包,bc12b530),windows-x64(15包,c8fd2098),linux-x64(15包,23a7fada)}/2.9.0/（保2.8.3，0 build/0泄漏）并通过三平台 G5 独立离线消费实测（Web npm+tsc+OPFS 9/9，Win/Linux CMake 跨进程读回 9007199254740995，Linux 拒绝 9p 并在 tmpfs/ext4 通过）；MySQL GPLv2 与 RFC-0026 OS 隔离保持延期。; covers=policy/orm-soci-stock,policy/orm-surface-minimal,policy/orm-authorization-v03,policy/orm-catalog-sql,policy/orm-batch-gate,policy/orm-backends-v03; reviewed=独立只读审计(PASS_WITH_NOTES)与红线12三节点确认; datetime=2026-11-25T07:50:00+08:00

### legacyAcceptanceRecords [历史准入与预检记录]
- test/rfc-0036-v0-3-review: pass: 独立审查完成；授权维护者于 2026-11-21 批准 RFC-0036 v0.3.0，允许 Plan0007 首批 11 个实体端点开发，不启用 executeBatch；本记录证明 RFC 准入，不代表产品验收。; covers=policy/orm-soci-stock,policy/orm-surface-minimal,policy/orm-authorization-v03,policy/orm-catalog-sql,policy/orm-batch-gate,policy/orm-backends-v03; reviewed=独立审查与 OpenFSN 授权维护者; datetime=2026-11-21T05:35:36+08:00
- test/rfc-0036-maintainer-approval: pass: 授权维护者于 2026-11-16 明确批准 RFC-0036 v0.2.0 并准入 Plan0007 G0；此历史记录仅覆盖 v0.2.0 旧范围，不覆盖 v0.3.0；只证明治理准入，未完成 G0 技术核证、SOCI 构建、产品测试或双后端验收; covers=policy/orm-soci,policy/orm-surface,policy/orm-authorization,policy/orm-backends; tests=docs/rfc/RFC-0036-soci-database-orm.md,docs/_cross-module/plan/0007-database-sqlite-mysql-unified-api-plan.md; reviewed=OpenFSN授权维护者; datetime=2026-11-16T10:42:24+08:00
- test/orm-soci-intake: pending: G0 Windows x64 Native SOCI SQLite 预检及 C++ 矩阵子批次通过，27/27、0 失败、0 跳过；完整 G0 的来源追溯、SBOM、API/权限投影和其他宿主仍待完成，生产 ORM、Web/OPFS 与真实 MySQL 验收尚未完成; covers=policy/orm-soci,policy/orm-surface,policy/orm-authorization,policy/orm-backends; reviewed=独立 GPT-6-luna/max 定向复核; datetime=2026-11-16T15:14:08+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

RFC-0036 v0.4.0 已获批准并完成 Batch 2B 双后端实测与二轮独审 PASS；2.9.0 SQLite 封版不变；executeBatch、Linux MariaDB 与 RFC-0026 继续门控。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

维持 database 17 项受管端点在 SQLite/MariaDB/Web WASM 稳定；按批次推进 Batch 3（不做本仓迷你 IM 集成测试）。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Batch 1（MariaDB 3.4.11/11.8.10）、Batch 2A（Win x64 11 端点 G4）与 Batch 2B（v0.4.0 6 端点双后端、WASM 与二轮独审 PASS）均已闭环；executeBatch 关闭。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.4.0 | 2026-11-26 | Batch 2B：获批并验收 add-only 6 项 SOCI 端点（findBy/findOneBy/count/updateBy/removeBy/Session.query），SQLite 34/34、MariaDB G4、WASM 与二轮独审 PASS；executeBatch 关。
- 0.3.4 | 2026-11-26 | Batch 2A：Windows x64 LGPL-2.1 MariaDB Connector/C 动态库 + SOCI soci_mysql 11 端点与 mariadbd 11.8.10 G4 实测及独立审计 PASS，补充服务端 TRIGGER 元数据权限前置。
- 0.3.3 | 2026-11-26 | 完成 Batch 1 依赖切换：删除 GPLv2 third_party/mysql，固定 LGPL-2.1 MariaDB Connector/C 3.4.11 源码与官方预编译 MariaDB Server 11.8.10(Win/Linux x64 独立进程)，放弃 PostgreSQL；不改动 2.9.0 封版产物。
- 0.3.2 | 2026-11-25 | 记录 2.9.0 三平台固定槽封版收据与 G5 独立离线消费全通过；MySQL/RFC-0026/executeBatch 保持延期关闭。
- 0.3.1 | 2026-11-25 | 记录 2.9.0 SQLite 可信宿主首批 11 端点跨 Win/Linux/Web 验收及独立审计 PASS_WITH_NOTES；MySQL/RFC-0026/executeBatch 保持延期关闭。
- 0.3.0 | 2026-11-21 | 记录授权维护者正式批准本修订；当前开发范围限 Plan0007 首批 11 个 SOCI 实体端点，executeBatch 仍单独关闭；v0.2.0 历史审批和四个旧 covers ID 仅保留旧版追溯。
- 0.3.0 | 2026-11-21 | 提出最小 SOCI 组合 CRUD 与独立门控 SQL batch 的修订；待独立审查和正式批准，0.2.0 审批不覆盖本修订。
- 0.2.0 | 2026-11-16 | 记录授权维护者正式接受 RFC-0036；G0 技术核证、产品实现与双后端验收仍待完成。
- 0.1.0 | 2026-11-14 | 建立 SOCI ORM 依赖、接口、权限及双后端准入提案。
