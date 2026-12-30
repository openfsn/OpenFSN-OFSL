---
id: ofsl-rfc-0030-database-sqlite-mysql-unified-api
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: root
version: "0.3.1"
datetime: "2026-11-11T23:40:27+08:00"
---

# title [统一数据库 API：SQLite 本地默认及可信服务端 MySQL 限制]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

本 RFC 提议将显式 SQL、参数绑定和事务封装为独立 OFSL 能力。实施遵循既有模块封装、公共编译生成、测试与版本化交付链路，按需复用 OFSTD。复用规范和必过验收见 [Plan0007](../_cross-module/plan/0007-database-sqlite-mysql-unified-api-plan.md)。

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
| `featureList` | 本地 RFC/Plan 准入文档交付项 |
| `acceptanceRecords` | 本地政策覆盖审查状态 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL 架构](../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

记录独立 Database capability 的 API、宿主分流、安全边界、依赖与验收门槛。本文仍为 draft；接受前不得登记模块、改 registry 或启动实现。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`database` 尚未进入白名单，`storage` 的边界为加密 KV。统一 API 服务 C++、TypeScript 和 Web，SQLite 为本地默认，MySQL 仅由可信服务端显式启用。`ofsl/registry/v2-public-surface.json` 已有 `open/execute/info/query/begin`，`commit/rollback` 经批准后 add-only 登记。`network_http` 的异步投影是 staged 参考，database 的封装沿现有普通单元与资源模块路径。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 核心维护者、DSL/Compiler/Generator、C ABI/Core/PAL、Runtime/Security、Native/WASM、SDK、打包与消费者验收负责人。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

提议独立 `database` family/单一 contract unit；SQL 不进入 `storage`，不新增 `network` 依赖、第二 registry/Core 或手写 SDK。统一 API 定义共享语义，不代表所有宿主支持同一后端或共享物理数据。

| 宿主 | 后端与失败语义 |
|---|---|
| Web/TS WASM | 仅 SQLite；同 Core/engine 在受管 Worker 使用官方 OPFS VFS；不可用即失败，无内存库、MySQL 或 JS 第二库 |
| Native 本机 | SQLite 默认；客户端不选 MySQL/远程 alias |
| 可信 Native server | SQLite 默认；仅真实 Runtime role 可由私有部署配置显式选 MySQL；失败拒绝、不 fallback |
| B/S | BrowserView → `network_http` 业务 HTTP → Controller/Repository → Database API；浏览器不发送 SQL |

公开 `open` 只接逻辑 ID、mode 与有界 limits；禁止 backend、host/port、schema、user/password、TLS、credential/secretRef、DSN、任意 path、pool、server role。DSL/IDL 生成的字段校验必须在 I/O 前拒绝这些未知字段，不能仅依 TS 类型、另建 Core schema，或忽略字段后回退 SQLite。客户端伪造 server alias/role 时 secret lookup、DNS、TCP 计数均为 0。

私有 server config 才含逻辑 ID→alias/backend、连接/TLS 资料与非秘密 credentialRef；Runtime 先验证真实 server role、artifact/deploy identity、owner 和 scope，再查 alias/secret。env、自报值、PID、SID、origin、Worker 均非身份；不新增公开 config SDK。READ_ONLY、DML、schema 使用不同最小权限帐号与独占 lease；事务 pin DML lease，schema lease 仅供 RW idle/事务外 DDL 并在 `finally` 释放。

manifest、public config、Client SDK/C ABI/WASM 无 credentialRef 身份、凭据、DSN、连接定位资料或私有 alias 映射；日志仅 `operationId/error/outcome`。浏览器无 SQL tunnel/gateway。 同一 Native 目标的客户端和可信服务端须有独立可锁定的组件或等效资产，分别读回和验收。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

提议 RFC-0030 获核心维护者接受且 Plan0007 G0 共同准入通过后新增独立 `database` family 和单一 contract unit。构建与交付身份取仓根产品配置。统一 DSL/IDL 方法、值、权限、owner 与错误语义，后端由宿主和可信角色裁定。先验证受控 SQLite 薄切，再按各自前置收齐 Web 和 MySQL，完整候选须覆盖全部承诺路径及适用的真实隔离。

复用链路与 OFSTD 验收按 Plan0007。新增依赖边须经 module_dependency 审议。

| 方法 | 结果 | `requires` 与核心边界 |
|---|---|---|
| `Database.open(logicalDatabaseId, options)` | independent `DatabaseSession` resource | `database.open`；逻辑 ID、mode、有限 limits |
| `Session.query(sql, parameters)` | 有界 `QueryBatch` | `database.query`；只读单 statement、完整绑定 |
| `Session.execute(sql, parameters)` | `ExecutionResult` | `database.execute`；仅 DML |
| `Session.executeSchema(sql, parameters)` | `ExecutionResult` | `database.schema`；RW idle、事务外；独立方法，不是 alias；候选 `publicVerb=execute/publicSubject=schema` 须 G0 核验，否则阻塞 |
| `Session.begin/commit/rollback()` | `TransactionResult` | 每个均为 `database.transaction`；同 session 单活动 DML 事务 |
| `Session.info()` | 非秘密 `SafeInfo` | `database.info`；不得含连接定位资料 |
| `Session.dispose()` | `void` | `requires=[]`；唯一销毁语义，映射 TS dispose、C++ RAII、C ABI destroy；不加 close alias |

open 返回 resource、rows/result 为有界值，不另建 cursor/Transaction resource。权限按方法声明；Generator 在 C++ v2 `openfsn` namespace 与 TypeScript 投影 Runtime 提供的本 unit `OfslContext`，C ABI Context 位于参数 index 0（dispose 除外）；调用方不能伪造 Context，精确签名和命名须 G0 核验。

`ExecutionResult` 携带 `outcome=COMPLETED|UNKNOWN` 与 `commitState=UNCOMMITTED|COMMITTED|UNKNOWN`；活动事务内 COMPLETED 必须为 UNCOMMITTED。`TransactionResult` 另含 `transactionState=ACTIVE|NONE|UNKNOWN`。UNKNOWN 用 typed DTO 表示、session 失效且不重放；C ABI `OFSN_OK` 只表示完整 DTO 返回，不代表数据库成功。仅复用现有错误码，明确错误不得部分写 out。

异步语义沿用同 unit `canonical.future`：C ABI operation handle `poll/take/cancel/destroy`，TS Promise 与 C++ 有界同步 façade 均由 Generator 投影。Web Worker 调用通道目前未证实，由 G0 先验证真实链路；失败时 Web 路径保持 blocked，不发明全局 `Task`、跨 unit/WASM handle、手写 Promise facade 或 JS 第二 Core。

UNKNOWN/COMPLETED 的合法状态组合与 insertedId canonical 整数文本规则按 Plan 0007 执行，G0 须以向量验证；本 RFC 不另定义第二套 DTO。
## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 单一 `database` API；SQLite 默认、仅可信 Native server 显式 MySQL | 是 | 共享方法与权限语义 | 后端按宿主/角色区分，需 G0 | 满足需求而不混淆 API 与后端能力 |
| Browser → `network_http` 业务 HTTP → Controller/Repository → Database API | 是 | 业务层保留身份、授权和规则 | 需业务 endpoint | 浏览器不接触 SQL 或数据库凭据 |
| Browser → 远端 SQL tunnel/gateway | 否 | 可直接访问数据库 | 暴露 SQL/数据库权限，绕过业务授权 | 安全风险不可接受 |
| 所有宿主只用 SQLite | 否 | 依赖和许可较简单 | 不满足可信 server 显式 MySQL 需求 | 保留为 G0 失败后的重新决策 |
| Native/WASM 各自实现 Core 或 Client SDK 自带 MySQL | 否 | 局部选择自由 | 产生第二语义实现或向 Client 暴露 MySQL | 违反单 Core/server-only 边界 |
| ORM/entity/migration/SQL rewrite 或动态 backend loader | 否 | 可减少部分应用代码 | 隐藏方言、扩大攻击与加载边界 | 超出范围且难以静态审计 |
## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- C++、TypeScript/Web 消费者通过一套 API，DSL/IDL/C ABI/SDK可核对。
- 本地与 Web 默认使用受管 SQLite；MySQL 凭据限定在可信 Native server。
- B/S 授权仍由业务 Controller/Repository 执行，DB不是远端 SQL入口。
- 方言、限额、owner与提交不确定状态都有可验证边界。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- 独立 family、两个待准入动词及可能的 Runtime 扩展影响生成、矩阵与交付。通过公共链路薄切确定实际成本。
- SQLite 同源引擎接 OPFS VFS 和 Worker 持久性尚待实证，失败阻塞 Web 路径。
- SOCI为候选轻adapter而非ORM；其 license 标识为 SPDX BSL-1.0，MySQL DynamicBinding是模拟prepared，不是native prepared。SOCI session非线程安全，pool lease必须独占并在事务期间固定。真实MySQL须覆盖quote/backslash/NUL、utf8mb4、SQL mode、binary/NULL、注入、多语句拒绝；native prepared若成硬需求则候选失败。
- Oracle `libmysqlclient` 8.4 为 GPLv2 + Universal FOSS Exception；例外仅覆盖其定义的OSI/FSF认可FOSS组合，Apache-2.0 OFSL不证明闭源下游可再分发。须另行核实商业分发，否则MySQL profile blocked。
- SQLite动态类型/affinity、rowid/`AUTOINCREMENT`、事务/锁/WAL与MySQL静态类型、`AUTO_INCREMENT`、collation、SQL mode、InnoDB隔离/DDL不同；统一API不等于统一方言。上层显式维护两套SQL/schema，无自动翻译、ORM、migration、同步。
- RFC-0026虽accepted，identity/capability、Native Broker和Browser隔离仍NO-GO；普通Context检查、SID、origin、Worker、pack scan均不能替代真实隔离。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- G0 由各 owner 冻结命名、API、`requires`、包身份和共用入口。SQLite 优先沿现有 vendor 来源核对官方 C API，证明同源引擎与 Worker/OPFS；SOCI 仅在能复用同一引擎并满足绑定与许可证时入选。未通过时对应宿主路径 blocked。
- G0 由依赖/许可 owner 固定实际选中依赖的 tag、hash、LICENSE、构建输入和分发结论。MySQL 客户端的许可与服务端权限未确认时保留 MySQL blocked。
- RFC-0026 的真实隔离和逐操作 owner/scope 校验是 MySQL、面向不可信方的生产 SQLite 与完整交付硬门。隔离未 GO 时只可在已获准的受控验证路径使用 SQLite；client alias 须在 secret lookup/DNS/TCP 前拒绝且计数均为 0。
- G1–G6 使用同一公共链路，验证生成字段拒绝、绑定、SQLite authorizer、MySQL 真实帐号/lease、UNKNOWN 不重放、客户端依赖闭包、manifest/log 和隔离消费。公共链路与 OFSTD 的必过证据见 [Plan0007](../_cross-module/plan/0007-database-sqlite-mysql-unified-api-plan.md)。

参考：[SOCI license](https://soci.sourceforge.net/doc/master/license/)、[SOCI MySQL binding](https://soci.sourceforge.net/doc/master/backends/mysql/)、[SQLite OPFS](https://sqlite.org/wasm/doc/trunk/persistence.md)、[`sqlite3_set_authorizer`](https://www.sqlite.org/c3ref/set_authorizer.html)、[MySQL 8.4 LICENSE](https://raw.githubusercontent.com/mysql/mysql-server/8.4/LICENSE)、[FOSS Exception](https://oss.oracle.com/licenses/universal-foss-exception/)。见[RFC-0026](./RFC-0026-miniapp-ofsl-identity-capability-isolation.md)。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/database-family: 独立family/unit；SQL不入`storage`；RFC 接受且 G0 共同准入通过前不登记、不实现; bind=feature/database-admission
- policy/database-verbs: 复用现有 query/begin，commit/rollback 仅 add-only 准入，executeSchema 候选映射由 G0 核验; bind=feature/database-admission
- policy/database-method-scope: `open/query/execute/schema/transaction/info`逐方法requires对应`database.*`；`dispose`为`requires=[]`; bind=feature/database-admission
- policy/database-session: open返回independent session resource；每session串行、至多一个DML事务，结果为有界值; bind=feature/database-admission
- policy/database-host-backends: Web/WASM仅SQLite；Native本机默认SQLite；仅可信Native server私有配置可显式MySQL，失败不fallback; bind=feature/database-admission
- policy/database-strict-input: DSL/IDL生成校验须在I/O前拒未知`backend/host/DSN/secretRef/serverRole`；不用TS单检、Core第二schema或静默忽略; bind=feature/database-admission
- policy/database-private: client/manifest/public config无credentialRef身份、凭据、DSN、alias映射或连接资料；日志仅`operationId/error/outcome`; bind=feature/database-admission
- policy/database-trusted-order: 只信Runtime真实角色与受管artifact/deploy identity；env/PID/SID/自报不可信；client拒绝前secret lookup/DNS/TCP均为0; bind=feature/database-admission
- policy/database-sql: query只读单statement；execute仅DML；schema独立scope且RW idle/事务外；值参数完整绑定，超限不截断; bind=feature/database-admission
- policy/database-unknown: `UNKNOWN`用typed DTO表达，session失效且不重放；`OFSN_OK`仅代表C ABI完整DTO; bind=feature/database-admission
- policy/database-opfs: 同Core/SQLite engine；C ABI同unit `poll/take/cancel/destroy`、TS Promise、C++有界sync由Generator投影；Worker/OPFS 前置只门控 Web 和完整交付，无JS第二库或Task facade; bind=feature/database-admission
- policy/database-soci-license: SOCI 若入选使用受审静态 backend，G0 固定依赖和许可，核验分发; bind=feature/database-admission
- policy/database-rfc26: 真实隔离和逐操作重验 GO 后才开放可信 MySQL、面向不可信方的生产 SQLite 与完整交付; bind=feature/database-admission
- policy/database-dialect: 方言由上层显式维护；无SQL rewrite、ORM/entity、migration或自动同步; bind=feature/database-admission

- policy/database-reuse: 按 Plan0007 复用工具链及 OFSTD，依赖边须 RFC，两项均验收; bind=feature/database-admission
## featureList [功能清单]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/database-admission: pending: RFC-0030 与 Plan 0007 的数据库准入边界和 G0 条件待独立审查; type=doc; files=docs/rfc/RFC-0030-database-sqlite-mysql-unified-api.md,docs/_cross-module/plan/0007-database-sqlite-mysql-unified-api-plan.md; tests=docs/rfc/RFC-0030-database-sqlite-mysql-unified-api.md,docs/_cross-module/plan/0007-database-sqlite-mysql-unified-api-plan.md

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc-0030-public-native-approval: pass: 用户原话“批准最小扩展，继续实现和验收”。批准责任角色=OFSL-maintainer；批准日期=2026-11-14；触发范围=public_runtime_pal；批准对象为已审阅的SQLite可信数据库映射、managed授权路由、映射与Session生命周期及同一owned typed输入的ABI绝对截止，优先复用既有七个管理ABI，补公开包消费者跨进程写入重开读回。此记录仅证明扩展实施授权，未证明实现、宿主隔离或功能验收。D05/D08等宿主确认，MySQL仍受RFC-0026门禁，arm64及其他required平台不缩减；原v0.3批准原话及边界保留，新增范围由本条明确增补; covers=policy/database-method-scope,policy/database-trusted-order,policy/database-rfc26; reviewed=OFSL-maintainer; datetime=2026-11-14T03:15:07.655Z
- test/database-reuse-review: pending: 方案要求已纳入 Plan0007，公共链路与 OFSTD 的实现验收待取证; covers=policy/database-reuse; reviewed=待独立审计; datetime=2026-11-11T19:46:04+08:00
- test/database-rfc-policy-review: pending: 文档级独立审阅已核对全部本地policy；RFC准入与G0仍待批准/验证；未运行实现验收; covers=policy/database-family,policy/database-verbs,policy/database-method-scope,policy/database-session,policy/database-host-backends,policy/database-strict-input,policy/database-private,policy/database-trusted-order,policy/database-sql,policy/database-unknown,policy/database-opfs,policy/database-soci-license,policy/database-rfc26,policy/database-dialect; reviewed=独立审阅者; datetime=2026-10-04T03:22:39+08:00

- test/rfc-0030-approval: pass: 用户原话“批准 RFC-0030 v0.3 的模块、公共契约和首批依赖，按 Plan0007 先做受控 Native SQLite”。批准责任角色=OFSL-maintainer；批准日期=2026-11-11；触发范围=new_module,module_dependency；批准对象限于现有 v0.3 契约的模块、公共契约与首批依赖，授权按 Plan0007 启动 G0 技术核证及受控 Native SQLite，不代表 G0 或功能验收。独立变体/额外依赖待核证；未批准新增 Runtime/PAL 公共面、额外 OFSTD slice、MySQL 上线或平台缩减; covers=policy/database-family,policy/database-verbs,policy/database-method-scope,policy/database-session,policy/database-host-backends,policy/database-strict-input,policy/database-private,policy/database-trusted-order,policy/database-sql,policy/database-unknown,policy/database-opfs,policy/database-soci-license,policy/database-rfc26,policy/database-dialect,policy/database-reuse; reviewed=OFSL-maintainer; datetime=2026-11-11T23:40:27+08:00
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

DecisionV1 accepted（2026-11-11）。本RFC保留已接受的v0.3决议、原始审批答复及既有历史验收；当前实施阶段与验收真源统一为 [Plan0007](../_cross-module/plan/0007-database-sqlite-mysql-unified-api-plan.md)。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前 G0、Native/CI、依赖和消费者验收目标与门槛，以 Plan0007 的 currentStatus 和 acceptanceRecords 为准；RFC-0026 真实隔离仍是相关路径的硬门槛，其当前结果见 Plan0007。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

本RFC不重复维护动态实施状态。受控 Native 结果、CI、依赖/许可、消费收据和未完门槛均由 Plan0007 维护；原有批准范围、批准原话及历史验收记录保留不变。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.3 | 2026-11-11 | 补公共链路与 OFSTD 复用准入及验收，按现行命名、版本和依赖归属校正阶段门槛。
- 0.2 | 2026-10-04 | 对齐 API/权限投影、私有 server/client 边界、G0 阻塞与依赖许可门槛；补本地政策追踪。
- 0.1 | 2026-10-04 | 建立 Database family、SQLite/MySQL宿主边界、统一API与G0准入草案。
