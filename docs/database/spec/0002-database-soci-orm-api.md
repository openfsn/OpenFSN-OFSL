---
id: ofsl-database-soci-orm-api
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: draft
module: database
version: "0.1.0"
datetime: "2026-11-14T23:14:20+08:00"
---

# title [Database SOCI ORM 跨语言接口、C ABI 和行为合同]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

定义 `database` 的实体、查询、事务、批量、可信模板与 schema 管理，并以同一合同验收 C、C++、TypeScript、JavaScript 和 WASM。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 唯一实施计划 |
| `overview` | 目标、读者和宿主 |
| `scope` | 公开能力及依赖 |
| `requirements` | 维护者确认的产品合同 |
| `architecture` | OFSL 生成链及 SOCI 职责 |
| `interfaces` | 11 个受管端点及一个待启用的 SQL 批量入口 |
| `principles` | 查询、写入、权限和生命周期 |
| `relations` | 关联读取、事务和平台 capability |
| `extensionPolicy` | 变更入口与生成缺口 |
| `appendix` | SDK/C 用法示例 |
| `structuredRules` | 可验证约束 |
| `featureList` | 实现跟踪 |
| `acceptanceRecords` | 验收状态 |
| `currentStatus` | 准入和实施状态 |
| `versionHistory` | 规范版本 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan0007](../../_cross-module/plan/0007-database-sqlite-mysql-unified-api-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

以原版 SOCI v4.1.4 组合实现 11 个受管 database 端点，并在单独门控下定义唯一 SQL 批量入口。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

此前 50 项 ORM 草案和通用查询能力已由当前批准范围取代；本规范不保留旧自研功能兼容义务。历史 R6、candidate 和 receipt 保持原结论与身份。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 契约、Core、Runtime、Compiler/Generator、Native/Web 交付维护者，以及 C/C++ 和 Web SDK 消费者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本规范是唯一接口合同；database.ofsl.ts 仍是唯一机器契约。Plan0007 管实施与验收，RFC-0036 v0.4.0 在 v0.3 首批 11 项实体端点上 add-only 增补 6 项条件查询/条件写/命名只读查询端点（总计 17 项受管端点）。实体方法不接受 SQL；Session.query 仅允许执行 catalog 预登记的命名只读查询；executeBatch 仍在独立授权、单语句验证、原子性/预算审查和明确启用批准前保持关闭。
## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

SQLite 继续面向 Native 与正式 Web Worker/官方 OPFS；MySQL/MariaDB 仅可信 Native 服务端并受 RFC-0026 隔离门控，PostgreSQL 后置。Database.open 只从可信 catalog 打开已登记资源，不接收 DSN、物理路径或驱动指针。现行公开面共 17 个受管端点，包含 catalog 实体 CRUD、受限条件查询/写入、计数、事务和命名只读查询。executeBatch 是独立门控的拟议写 SQL 面，仍关闭。任意 SQL、自由 Join/Aggregate、schema manager、游标、Blob 资源、sequence、routine、reconnect 与 savepoint 不属于当前合同。
## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [ ] Database.open 使用可信 catalog ID 打开已存在资源；默认只读，写入模式须按现有 Runtime 权限逐操作授权；不得公开创建、DSN 或物理路径。
- [ ] 现行受管端点共 17 项：Database.open；Session.getRepository、begin、commit、rollback、query、dispose；Repository.find、findBy、findOneBy、count、insert、update、updateBy、remove、removeBy、dispose。句柄不透明且校验 owner；具体参数以 endpointTable 和唯一 DSL 为准。
- [ ] Repository 只针对可信 catalog 的实体、主键与字段执行；条件查询/写入只接受当前 EntityFilter、OrderByClause 和 FindOptions 的受限合同。内部有限模板使用 SOCI 绑定；实体方法不得接 SQL、任意投影、关系或聚合表达式。Session.query 仅执行 catalog 已登记的命名只读查询。
- [ ] Session.begin/commit/rollback 组合原版 soci::transaction。禁止自制 savepoint、合成提交回执、自动重放或未知结果的伪造成功。
- [ ] 拟议的调用方写 SQL 面只有单独门控的 Session.executeBatch(ctx, items)，当前未开放。每项仅一条受审 DML 与命名绑定，不接受 SELECT、DDL、事务控制或一项多语句；不拆分 SQL。已开放的 Session.query 接收查询 ID 而不是自由 SQL。
- [ ] executeBatch 在任何 SQL 前验证并授权整个数组、参数名、条数、SQL/绑定字节和结果预算；使用独立拟议权限 database.sqlBatch，不继承 database.execute。存在显式外层事务时必须在首条 SQL 前拒绝；无外层事务时由一个新 SOCI transaction 包住全批，任一项失败回滚全批，不用 savepoint。
- [ ] SOCI/后端无法证明每个 item 恰为单条语句时，executeBatch 保持禁用；结果只返回实际可观察的每项影响行数，不生成合成回执。
- [ ] 保留现行 identity/capability、受管资源、不透明句柄、逐操作授权、Native 隔离、官方 OPFS、取消/排空和所有既有行、绑定、SQL、批次及结果预算。
- [ ] 每次调用从 ABI 入场计时；Session 的超时由创建它的 `Database.open` 的 `options.timeoutMs` 配置。`options` 或 `timeoutMs` 为 `null` 时默认 30000 ms；0 非法，最大 300000 ms。撤权与提交状态遵守原 Runtime/Core 真实语义，不降低宿主隔离。
- [ ] Native、正式 Web/WASM 与适用 SDK 仍是产品交付目标；MySQL 等待 RFC-0026 和真实后端门，PostgreSQL 后置。

- [ ] Trusted Host 的 `databaseMappings[]` 可省略 `accessMode`（按 `READ_ONLY` 处理），也可显式提供精确字符串 `READ_ONLY` 或 `READ_WRITE`；显式错类型或未知值拒绝创建 Authority。`READ_WRITE` 只声明映射的宿主资源可写，不授予 `database.execute`；写操作仍须逐次通过现有 Runtime 授权。
## architecture [技术架构]
> 要求：给出结构视图：模块划分、数据流转、信任边界。可用文字描述或列表代替图示。

database.ofsl.ts → AST/IR → VerifyIRPass → IDL → 原 Generator → C ABI、C++、TS/派生 JS、WASM → 同一 database Core → 原版 SOCI v4.1.4。Core 从可信 catalog 读取实体/主键/可写字段；仅用有限内部模板构造 CRUD 语句，再经 soci::session、statement、use/into、row/rowset、type_conversion 和 transaction 执行。SOCI 没有从实体自动生成 CRUD SQL 的公共 API；type_conversion 只映射值类型，DDL helpers 不生成 DML。参考 [SOCI Client API](https://soci.sourceforge.net/doc/release/4.1/api/client/)、[Data Binding](https://soci.sourceforge.net/doc/release/4.1/binding/)、[Statements](https://soci.sourceforge.net/doc/release/4.1/statements/)、[Transactions](https://soci.sourceforge.net/doc/release/4.1/transactions/) 和 [Data Types](https://soci.sourceforge.net/doc/release/4.1/types/)。
OFSL Runtime 继续绑定调用 identity、capability、受管 URI 和不透明句柄，逐操作重验授权并提供真实宿主隔离、取消、排空与预算；这些是 OFSL 集成合同，不是 SOCI 能力。executeBatch 只在单独权限和单语句验证门通过后调用 SOCI statement；SQLite v4.1.4 实现未把 sqlite3_prepare_v2 的 tail 校验作为单语句保证，因此不得仅凭 SOCI prepare 开启入口。参考 [SOCI SQLite v4.1.4 statement source](https://github.com/SOCI/soci/blob/v4.1.4/src/backends/sqlite3/statement.cpp#L59-L64)。
## interfaces [接口定义]
> 要求：定义对外接口的输入、输出、错误码与约束条件。

### endpointTable [17 个受管端点（v0.3 11 项 + v0.4.0 6 项）]

| 端点 | 参数与结果 | SOCI / 权限 |
|---|---|---|
| Database.open | catalogId、`OpenOptions\|null` → Session | soci::session；`database.open` |
| Session.getRepository | entityId → Repository | catalog 句柄；`database.open`+实体授权 |
| Session.begin/commit/rollback | → void | soci::transaction；`database.transaction` |
| Session.dispose | → void | owner 校验；BUSY/排空合同 |
| Repository.find | 主键 → EntityRow\|null | catalog 模板+use/into；`database.query` |
| Repository.insert | 实体值 → EntityMutationResult | 绑定 INSERT；`database.execute` |
| Repository.update | 主键、非空 patch → EntityMutationResult | 绑定 UPDATE；`database.execute` |
| Repository.remove | 主键 → EntityMutationResult | 绑定 DELETE；`database.execute` |
| Repository.dispose | → void | session 所属及 owner 校验 |
| Repository.findBy | `EntityFilter`、`FindOptions\|null` → `EntityRowList` | v0.4.0；白名单列过滤/排序/分页+SOCI 绑定；`database.query` |
| Repository.findOneBy | `EntityFilter`、`FindOptions\|null` → `EntityRow\|null` | v0.4.0；`LIMIT 1`+SOCI 绑定；`database.query` |
| Repository.count | `EntityFilter\|null` → `EntityCountResult` | v0.4.0；`COUNT(*)`+SOCI 绑定；`database.query` |
| Repository.updateBy | 非空 `EntityFilter`、`EntityPatch` → `EntityMutationResult` | v0.4.0；条件绑定 UPDATE；`database.execute` |
| Repository.removeBy | 非空 `EntityFilter` → `EntityMutationResult` | v0.4.0；条件绑定 DELETE；`database.execute` |
| Session.query | `statementId`、`QueryParameters\|null` → `QueryResult` | v0.4.0；catalog 预登记只读 SQL（禁注释/反斜杠转义/写语句/列数失配）+SOCI；`database.query` |

EntityRepository 仅绑定 catalog，不含任意 SQL 或 Join/Aggregate 引擎；所有绑定/读回走原版 SOCI，写入只报告实际结果。

### executeBatch [独立门控的批量 SQL 入口]

`Session.executeBatch(ctx, items)` 继续默认关闭：须独立 `database.sqlBatch` 授权、逐项单条 DML 证明、整批预算/原子性审查及明确启用批准；拒绝 SELECT/DDL/事务控制/多语句及活动外层事务，无 savepoint。
## principles [设计原则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### authorizationAndOutcomes [权限与错误]

- Database.open 沿用 database.open 和可信 catalog 资源授权；getRepository 保留打开权限与登记实体检查；begin/commit/rollback 需要 database.transaction；find 使用 database.query；insert/update/remove 使用 database.execute；dispose 对所有句柄执行 owner 校验。
- executeBatch 的 database.sqlBatch 是待单独批准的授权能力，不从 database.execute 推导。未有受信授权解析和单语句检测前，入口不得出现在活动 DSL/生成导出中。
- 公开方法不接收权限 selector、DSN 或物理资源。拒绝在数据库 I/O 前发生。错误沿用现有 OFSL Core/Runtime 错误和 UNKNOWN 语义；不新建合成结果状态，不自动重试或重放。

### entityMutations [实体写入]

- CRUD 限 catalog 主键和 catalog 登记字段；内部绑定模板不构成通用 Filter/Join/Aggregate 引擎。所有输入值经 SOCI use/type_conversion；所有读取经 into/row/rowset。SQLite 的 `DECIMAL_TEXT`、`DATE`、`UTC_DATETIME` 分别通过现有 `decimalValue`、`dateValue`、`utcDateTimeValue` 字符串负载原样往返；`BYTES` 使用原版 SOCI BLOB 绑定与读回，空字节串仍保留为 `BYTES`；SQL `NULL` 保留为独立 `NULL` 值状态。
- update patch 必须非空。begin/commit/rollback 使用单个原版 SOCI transaction；不暴露 savepoint 或隐式级联。执行失败只按真实 SOCI/Core 状态返回。

### resourceLifetime [资源、期限与取消]

- Session 和 Repository 均是不透明、带 owner 的受管句柄。Repository 依附其 Session；父释放按现有 BUSY、在途持有和物理排空规则执行。不得把同进程检查伪装成 Native/WASM 隔离。
- 调用从 ABI 入场计时；每个 Session 的单次调用期限取自创建它的 `Database.open` 的 `options.timeoutMs`；`options` 或 `timeoutMs` 为 `null` 时默认 30000 ms，0 非法，最大 300000 ms。超时、取消、撤权、排空和提交不确定性遵循已有 Runtime/Core 合同。Web OPFS 的既定 50 ms 锁敏感用例仍按原限额逐层记录。

### boundedResultLimits [预算]

- 可先验检查的输入、实际绑定值和预先算得出的写入回执，仍须在首次 SOCI 查询前核验；`Repository.find` 的动态结果在原版 SOCI 读回后、返回给调用方前，按读回文本的实际 UTF-8 字节核验单值 `maxValueBytes`，并按完整 canonical UTF-8 JSON 的实际 UTF-8 字节核验整体 `maxResultBytes`。任一预算超限都报错，不截断，也不发布部分结果。公开 `OpenOptions` 仅含 `timeoutMs`；其他数值预算由现有 Session/Core 强制，不新增可调选项或 `DatabaseInfo.effectiveLimits` 读回端点。每条 SQL 最长 65,536 字节（64 KiB），每条语句最多 128 个参数；`maxBindBytes` 限制整批实际绑定值累计为 1,048,576 字节（1 MiB），按 Core 转换后交给 SOCI 绑定的值数据计数，不计 SQL 文本、参数名或 JSON/wire 编码；`maxBatchItems` 默认值和上限均为 1,000 项。`maxRows` 默认/上限为 1,000/10,000 行，`maxResultBytes` 为 1,048,576/16,777,216 字节，`maxValueBytes` 为 262,144/4,194,304 字节；`maxAffectedRows` 默认值和上限均为 1,000。读取受 `maxRows`、`maxResultBytes` 和 `maxValueBytes` 约束；`executeBatch` 仅返回每项真实 `affectedRows`，不产生行结果集。
- batch 只在没有外层事务时启动自己的 soci::transaction；不使用 savepoint。任何输入、授权、语句边界或预算不能先验验证时，整批在首条 SQL 前拒绝。
## relations [系统关系]
> 要求：说明本规格与相邻系统、运行时依赖或 Trust Loop 等协作关系。可用表格列出依赖类型与边界；禁止与 architecture 槽位重复整段技术拓扑。

- 本规范定义 catalog 绑定的实体访问，不提供关系 Join、自由字段查询、排序/分页、Aggregate、schema/migration、cursor、Blob、sequence、routine 或 reconnect。
- SOCI row/rowset 仅作为内部读取已授权实体行的上游机制，不等于公共 cursor。SOCI 的 type_conversion 只处理值映射；本规格的 CRUD SQL 由有限 catalog 模板组合。
- SQLite Native/Web、Runtime身份与权限、OPFS、Native首开隔离及MySQL RFC-0026是OFSL宿主合同，SOCI不能替代这些门。Database G3 Web沿用 `browser-volatile-fs-v1` 易失 authority/policy；现有 Runtime loader 等待同一 database Module 的 `sqlite3.asyncPostInit()` 并确认 `sqlite3_vfs_find("opfs")` 后才 resolve，bootstrap/VFS失败即拒绝加载。`Database.open` 复用可信 `databaseMappings` 派生的 OPFS filename 和原 SOCI SQLite session `dbname`/`vfs=opfs` 路径。此数据库路径不改通用 Browser 文件 Provider、持久 authority、PAL 或 C ABI，不提供 fallback；generic Browser OPFS file-provider/D03仍blocked。Native语义保持既有 `root.nativePath` 要求。可选能力仍须原版SOCI支持、宿主预算满足和单独RFC批准。
## extensionPolicy [扩展机制]
> 要求：说明契约或实现的扩展路径：允许变更的位置、PR/CI 流程、禁止行为（如运行时注入、双 SSOT）。

本规范与 Plan0007 是当前 database 的唯一需求入口。接口、权限、后端或预算变更走原 RFC 流程，并经正式受管文档更新。只允许原 database DSL、Compiler、Generator、Core 和交付链；新增实体 CRUD 必须保持 catalog 有限映射并复用 SOCI session/statement/use/into/transaction。executeBatch 是独立待启用能力，不授权绕过 Runtime 或单语句检查。禁止通用 Filter DSL、第二执行器、改上游 SOCI、独立 VFS、手写 SDK 旁路、兼容别名或第二套生成/构建链。能力以实际链接、宿主运行及正式消费读回证明。
## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### exampleCrud [主键 CRUD 与受门控批量]

以下实体接口只接受值、主键和 patch，不接 SQL。示例按生成 TS SDK 的 tagged DTO 与真实签名书写；`id=8` 须在适用测试库中未占用。

```ts
const int64 = (value: bigint): DatabaseValue => new DatabaseValue({
  tag: ValueTag.INT64,
  boolValue: null,
  int64Value: value,
  uint64Value: null,
  float64Value: null,
  textValue: null,
  bytesValue: null,
  decimalValue: null,
  dateValue: null,
  utcDateTimeValue: null,
});
const text = (value: string): DatabaseValue => new DatabaseValue({
  tag: ValueTag.TEXT,
  boolValue: null,
  int64Value: null,
  uint64Value: null,
  float64Value: null,
  textValue: value,
  bytesValue: null,
  decimalValue: null,
  dateValue: null,
  utcDateTimeValue: null,
});
const key: EntityId = new EntityId({ key: { id: int64(8n) } });
const record: EntityRecord = { id: int64(8n), name: text("Ada") };
const patch: EntityPatch = { name: text("Ada Lovelace") };
const session = await Database.open(context, "app", new OpenOptions({ timeoutMs: null }));
const users = await session.getRepository(context, "User");
const user = await users.find(context, key);
if (user === null) {
  await session.begin(context);
  try {
    await users.insert(context, record);
    await users.update(context, key, patch);
    await users.remove(context, key);
    await session.commit(context);
  } catch (error) {
    await session.rollback(context);
    throw error;
  }
}
await users.dispose();
await session.dispose();
```

`executeBatch` 是唯一含 SQL 的公开入口，并在独立 `database.sqlBatch` 授权、单语句验证、原子性/预算审查及明确启用批准前保持关闭；RFC-0036 v0.3.0 获批本身不启用该接口。启用后只接受 DML，明确拒绝 SELECT、DDL、事务控制和多语句。有外层事务时必须在第一条 SQL 前拒绝；无外层事务时由一个新的 SOCI transaction 保证整批原子性。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/orm-public-surface: 11 个受管端点由同一 database DSL 经原链生成；executeBatch 是单独门控的唯一 SQL 输入; bind=feature/orm-public-surface
- policy/orm-entity-semantics: 主键 CRUD 只用 catalog 有限模板和原版 SOCI 绑定/结果/事务，无通用查询引擎; bind=feature/orm-entity-semantics
- policy/orm-managed-extensions: executeBatch 在独立 database.sqlBatch 授权、逐项单语句验证、整批预算/原子性审查及明确启用批准前关闭；其他能力不在本版范围; bind=feature/orm-managed-extensions
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/orm-public-surface: pending: DSL 和规范中的接口经原链路生成及正式消费者验证; type=code; files=ofsl/dsl/modules/database/database.ofsl.ts; tests=tests/modules/database/**,tests/database/**
- feature/orm-entity-semantics: pending: SOCI SQLite 与 MySQL 对象映射和业务合同; type=code; files=cpp/core/database/**; tests=tests/modules/database/**,tests/database/**
- feature/orm-managed-extensions: pending: 受控后端能力与实际拒绝行为; type=code; files=cpp/core/database/**; tests=tests/modules/database/**,tests/database/**

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/orm-api-contract: pending: 以 Plan0007 的 G0–G6 检查逐项接口、跨语言和真实双库运行；示例尚未执行; covers=policy/orm-public-surface,policy/orm-entity-semantics,policy/orm-managed-extensions; reviewed=待实施后的独立审计; datetime=2026-11-14T23:14:20+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

2.9.0 首批 11 端点三平台封版维持不变；RFC-0036 v0.4.0 Batch 2B add-only 增补 6 项端点（总计 17 端点）已完成 SQLite 34/34、MariaDB 11.8.10 G4、Web WASM/Locks 5/5 与二轮独立审计 PASS；executeBatch 与 RFC-0026 OS 隔离继续门控。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

维持 17 项受管公开 API 合同稳定供下游消费；executeBatch 仍须单独 database.sqlBatch 授权、受信单语句解析、原子性/预算审查及明确启用批准。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

2.9.0 三平台封版原字节不变；Batch 2A（MariaDB 11 端点 G4）与 Batch 2B（v0.4.0 增补 6 端点双后端实测与二轮独审 PASS）均已闭环；executeBatch 关闭。详情见 [Plan0007](../../_cross-module/plan/0007-database-sqlite-mysql-unified-api-plan.md)。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.1.0 | 2026-11-26 | 同步 RFC-0036 v0.4.0 Batch 2B add-only 增补 6 项端点（findBy/findOneBy/count/updateBy/removeBy/Session.query，共 17 项受管端点）及双后端/二轮独审 PASS 状态；executeBatch 继续关闭。
- 0.1.0 | 2026-11-25 | 登记 2.9.0 三平台固定槽封版及 G5 独立离线消费闭环；11 项接口合同不变，executeBatch 继续关闭。
- 0.1.0 | 2026-11-25 | 同步 2.9.0 SQLite 首批 11 端点 active 准入与 Win/Linux/Web OPFS 三目标验收状态；接口合同不变，executeBatch 继续关闭。
- 0.1.0 | 2026-11-21 | 对齐 RFC-0036 v0.3.0 首批 11 端点准入，收窄 OpenOptions 为仅 timeoutMs，并校正 tagged DTO、cleanup 与预算合同；executeBatch 仍关闭。
- 0.1.0 | 2026-11-21 | 提出 11 个受管端点与独立门控 SQL batch；记录原版 SOCI 组合边界和 Runtime 集成合同。正式批准与实现验收仍待。
- 0.1.0 | 2026-11-16 | 保留 2026-11-14 的完整 SOCI ORM 接口定义；同步 RFC-0036 准入与 G0 Native 测试子批次状态，接口合同内容未变。
