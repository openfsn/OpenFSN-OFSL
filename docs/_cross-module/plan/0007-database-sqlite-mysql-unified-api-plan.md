---
id: ofsl-plan-0007-database-sqlite-mysql-unified-api
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: _cross-module
version: "0.5.23"
datetime: "2026-11-29T21:10:48+08:00"
---

# title [SOCI 统一 ORM 实施计划：SQLite 与 MySQL 双后端及跨语言验收]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**开工与验收的复用规范**

- 依 [OFSL 架构](../../architecture/OFSL-Architecture.md)和[模块封装模板](../../_tooling/plan/0011-module-template-and-official-package-ecosystem-plan.md)。契约、注册、Core/Provider 和测试数据进入既有扩展点，沿公共编译、生成、构建、测试和交付入口执行。
- 依 [OFSTD 架构](../../architecture/OFSTD-Architecture.md)复用语义匹配的能力，按已批准的依赖接入 Native/WASM。
- 链路缺口先在原 owner 修复并复验既有模块，禁止平行链路。
- SOCI 是唯一 ORM 后端依赖。按项目 AGENTS.md 执行开发前、测试前、完成后三次确认。发现偏离即停工并弹窗。公共链路、OFSTD 和 SOCI 实际调用均须取证。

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

[RFC-0036 SOCI ORM 准入](../../rfc/RFC-0036-soci-database-orm.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

基于原版 SOCI 4.1.4 提供 17 项受管 ORM API（11 主键 CRUD + v0.4.0 6 项条件查询/写/命名只读查询）；executeBatch 关；SQLite(Native/Web) 与 MariaDB(可信 Native)，弃 PG。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

RFC-0036 v0.3.x 获准首批 11 项实体端点与 MariaDB LGPL-2.1 动态库切换；不含 executeBatch。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 核心维护者、C ABI/Core/Runtime/Security、Native/WASM/TS 与验收负责人。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

单一 database Core 组合 stock SOCI 提供 11 项受管 CRUD；SQLite Native/Web，MariaDB 仅可信 Native 动态库，弃 PG。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 交付面 | 归属与边界 |
|---|---|
| 契约与生成 | [SPEC-0002](../../database/spec/0002-database-soci-orm-api.md)、`database.ofsl.ts`、注册表及原生成链（C ABI/C++/TS/JS/WASM）。 |
| Core 与依赖 | `cpp/core/database/`、`third_party/{soci,sqlite3,mariadb-connector-c}/` 与 CMake；SOCI v4.1.4(3b09d4e)+SQLite 3.46.1；服务端驱动切 LGPL-2.1 MariaDB Connector/C 3.4.11 动态库，官方预编译 MariaDB Server 11.8.10 仅作 gitignored 外部独立进程；弃 PostgreSQL，删 GPLv2 `third_party/mysql`。 |
| 权限与消费 | 原 Runtime/Context/受管路径/官方 OPFS；复用 `tests/modules/database/`、`tests/database/`、matrix 及版本化交付；完整 SBOM 绑至 G5/G6；不在本仓做迷你 IM 集成测试。 |
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### executionAuthority [唯一实施入口与三次确认]

**Plan0007 是唯一实施与验收计划；SPEC-0002 是公共 API 真源，`database.ofsl.ts` 是机器契约。** RFC-0036 v0.2.0 仅为历史已接受范围；v0.3.0 已批准首批 11 项开发。executeBatch 仍独立关闭，未经单独启用批准不得实现或启用。RFC-0030、宿主规格及 R6 仅作历史追溯。

- [ ] 派单引用本计划、接口规范和已批准的 RFC，并列明阶段、精确写集、SOCI 链路和证据。按已有步骤分批，禁止借第二 Plan、RFC、原型或兼容性工作改变路线；任务卡、聊天、旧代码或历史结果不能授权替代。必要变更由维护者批准后回同一事实源修订。
- [ ] **开发前弹窗**核对唯一计划、固定 SOCI、允许的封装边界、删除及复用清单、原编译与交付链。只有该节点确认且适用 RFC 已准入后才实施。方案文档确认、审查或提交不代替开发许可。
- [ ] **测试前弹窗**先核对当批真实构建的 SOCI backend、调用图、适用依赖闭包与用例。G0 核证最小同链候选和 RED，记录旧面尚待切换。G1 切换候选才要求退役旧入口。确认后才启动当批测试。
- [ ] **完成后弹窗**出示真实消费、实际 SOCI 调用、依赖闭包、用例及候选证据，说明未满足的门。确认后才可收口、提交或交付实施批次。

任何阶段发现库、源码、调用或验证路径偏离，立即停止受影响的开发、测试、提交与交付。依 [项目红线](../../../AGENTS.md#redlines-红线与禁止项)弹窗给出原计划、库、真实偏离证据、影响和修正建议。未同意、取消、超时或弹窗入口不可用时维持暂停。禁止改用自研库、直连客户端、替代 Provider、第二 VFS、平行 SDK/生成/构建/验证链或在失败时恢复旧实现。

### reuseChain [标杆模块、公共链路与缺口]

按 [Plan0011 模块封装标杆](../../_tooling/plan/0011-module-template-and-official-package-ecosystem-plan.md)、[AI 开发工作流](../../development/AI-Development-Workflow.md)和[测试验收指南](../../development/Testing-Acceptance-Development.md)执行。`crypto` 用于独立模块结构与产物标杆，`filesystem` 用于资源生命周期、权限、双轨 C ABI 和安装消费标杆。选择与当前候选和工具链匹配的已有证据；缺关键证据时，按测试前确认执行标杆最小 smoke。

| 纽带 | 入口及判据 |
|---|---|
| 源契约 | 更新原 [database DSL](../../../ofsl/dsl/modules/database/database.ofsl.ts)、[modules.json](../../../ofsl/registry/modules.json)和既有公开动词、错误及权限定义。以单一 `database.ofsl.ts` 经 [Compiler](../../../scripts/compiler/compile-dsl.mjs)完成 AST、IR、`VerifyIRPass` 和 IDL 发射，禁止手改 IR、IDL 或借 DSL 外声明补义 |
| 机械投影 | 原 [Generator](../../../scripts/generator/generate-from-idl.mjs)生成 C ABI、Core anchor、C++ 与 TS，JS 由 TS 派生，WASM 导出同一公开符号。逐项核对首批 11 个端点、派生签名与依赖图；`executeBatch` 是单独门控的第 12 项，批准前不得生成或启用。无 SQL 输入别名、旧导出、私有 bootstrap 或替代模板 |
| Core/宿主 | [Native 计划](../../../cmake/ofsl-native-plan.cmake)与 [WASM 构建](../../../cmake/ofsl-native-module.cmake)编译同一 C++ Core、显式静态 SOCI。Native 与 Web 共用 `ofsl_sqlite` 源，区别仅在受管宿主 I/O。真实 MySQL 只进可信服务端组件 |
| 验证 | 复用 [公共 matrix runner](../../../tests/framework/matrix-runner.mjs)、[filesystem manifest](../../../tests/modules/filesystem/matrix.manifest.json)和[向量模板](../../_tooling/template/module-vector-template.md)。`tests/modules/database/` 保存独立预期与注册，`tests/database/` 提供真实 C/C++、Worker 和后端夹具 |
| 交付 | 复用 `build:profiles/pack:sdk/materialize:sdk/install:sdk/check:release`。以 [Plan0046](../../_tooling/plan/0046-openfsn-ecosystem-config-version-artifact-plan.md)与根包配置派生版本、目标、索引和锁。正式数据库组件和服务端选择在现有 owner 接通之前不能宣称已可执行 |

G0 核对 catalog、主键 CRUD、SOCI 绑定/行映射、owner/释放、截止与取消排空。不得引入 Filter/Aggregate DSL、通用 ORM 执行器或专用公开 SDK；私有 bridge 不是生产实现。

### ofstdReuse [OFSTD 复用]

按 [OFSTD 架构](../../architecture/OFSTD-Architecture.md)核对状态、allocator、字节、UTF-8、canonical wire、整数及长度边界、内存和并发使用点。G0 记录每个匹配需求的入口、调用点、适用语义、双轨依赖闭包和正反向量，依赖沿 `database → 所需 OFSTD 切片 → Foundation`。用已批准共享入口或生成 SDK，无相同能力时回原 owner；禁止复制核心算法、擅接完整 OFSTD 或跨 WASM 传句柄。staged 阶段复用 `check:ofstd-usage` 的实际检测器覆盖本模块，激活后读回扫描集合。只看到头文件、空调用或独立 OFSTD 测试不算复用。

### cutoverContract [旧实现替换与回退边界]

| 处置 | 同批实施要求 |
|---|---|
| 删除 | 去掉 `cpp/core/database/database_sql.cpp` 中直连 prepare、bind、step、列读取及业务事务执行，替换 `database_sqlite_native.cpp` 的直接打开与 `database_core.cpp/.h`、`database_internal.h` 的旧路径和原始句柄耦合。旧读写 `open` 带 `SQLITE_OPEN_CREATE`，不得保留 |
| 替换 | 重生成并移除旧 `query/execute/executeSchema/session_destroy` 面。保留 11 项：open；session 的 getRepository/begin/commit/rollback/dispose；repository 的 PK find/insert/update/remove/dispose。`executeBatch` 单独门控；不保通用 Filter/Aggregate。已发布 v1 ABI 若出现，按 P3/RFC-0020 v2 cutover。
| 复用 | 复用可信映射、R1、原七个共享管理 ABI、OFSTD、授权及提交前撤权语义、限额、截止、UNKNOWN、排空和同一 SQLite/OPFS。SQLite 的 no-follow、defensive、trusted_schema、authorizer、busy/progress 和取消钩只用于 SOCI 实际连接的安全/宿主 I/O，验证装设时序。维持相同严格度，需最小 SOCI 补丁时先按偏离门禁确认 |
| 迁移 | Native/Web 消费者和 Generator 回归迁至 11 项；batch 用例仅在独立 gate 获批后增加。保留权限、隔离、资源和失败断言；退役旧私有 bridge 与专属旧行为测试 |
| 保护 | 不回滚主分支，不复制旧实现到活跃目录，不保留运行时旧 fallback。保留 `a6e0e045`、R6 冻结包、收据、Web 证据、已锁定旧消费者和真实数据。切换前失败就暂停该候选。切换后涉及数据时先核对已应用 schema、备份和 UNKNOWN，按已有维护权限完成恢复，禁止自动逆迁移或重放 |

### backendAndSecurity [后端、授权与宿主]

host/catalog 提供实体映射、受控 URI 与凭据；schema 由可信部署预置，open 禁隐式创建。权限沿用 Runtime：open/getRepository 用现有 open/实体授权；事务用 `database.transaction`；find 用 `database.query`；写 CRUD 用 `database.execute`；dispose 校验 owner。batch 另需 `database.sqlBatch`，不沿用 execute 授权；越权须在 I/O/secret/DNS 前拒绝。

**SQLite** 用 SOCI `nocreate/vfs`，Web 仅官方 OPFS。v4.1.4 打开实现不设 NOFOLLOW/FULLMUTEX；G0 须证明首开隔离，Runtime 在 SOCI 前重验授权、截止、取消/排空。公开 `OpenOptions` 仅有 `timeoutMs`；`null` 默认 30000 ms，0 非法，最大 300000 ms；既有 50 ms 仅为锁专项。其余预算由现有 Session/Core 强制，SPEC-0002 固定 SQL 65536B、128 binds/statement、bind value 1048576B（不计 JSON wire）、rows 1000/10000、result 1048576/16777216B、value 262144/4194304B、batch/affected 1000。batch 仍待独立 gate。

**MySQL** 仅限 RFC-0026 通过后的可信 Native server；用 stock SOCI 绑定并以真实 MySQL 为准。schema 由部署方预置，client 图排除 MySQL，按表授权 DML。batch 另过 gate；无法限制驱动缓冲时 I/O 前拒绝。

RFC-0026 隔离门涵盖 MySQL、不可信调用方生产 SQLite 及完整交付。获准的可信 SQLite 本机/受控验证按门执行并限定范围。Windows x64 受控试跑用原版 SOCI 4.1.4、仓内 SQLite 3.46.1；受限 AppContainer 的 5 次 DB/sidecar 读取均被拒，提交/回滚/重开/清理通过，复跑退出码 0。本地历史日志 `temp/plan0007-native-appcontainer-host-20261121/native-appcontainer-probe-retry-run.log`。仅此探针已验证，正式 D05/D08、G2/G3 及矩阵仍待验收。D05/D08、arm64 和其余必需平台未取得证据前保留各自阻塞项。

| 宿主 | G0 冻结、G2–G6 适用验收 |
|---|---|
| Native SQLite 与可信 MySQL | Windows x64、Ubuntu 24.04 x64/arm64；macOS 15 x64/arm64 为待准入候选。逐目标写明 OS、CPU ABI、编译器、MySQL 服务端/客户端与实际执行机 |
| Web/WASM SQLite | Windows 11 x64 Chrome/Edge/Firefox、Ubuntu 24.04 x64 Chrome/Firefox、macOS x64/arm64 Safari/Chrome/Firefox 为候选。版本以 G0 确认的宿主/浏览器组合为准，独立 profile，验证安全上下文、实际 COOP/COEP/SAB、Worker、写入重开、锁、配额和不可用拒绝 |
| B/S | BrowserView 经已批准的 HTTP 入口到可信服务器。真实 WebMVC/C++ 消费夹具从正式安装包执行，浏览器不发任意 SQL。Node 非 active SDK target |

### milestones [G0–G6 开发与验收]

- [ ] **G0 合同冻结**。`database` staged 且 inactive，仓内无正式发布证据，按未发布候选；若发现已发布 v1 ABI，按 P3/RFC-0020 cutover。RFC-0036 v0.3 已获首批 11 项开发批准，G0 仍须冻结 11 项 API、C ABI、tagged DTO 与权限并完成技术核证；第 12 项 batch 继续关闭，另需 `database.sqlBatch`、DML 单语句验证、预算/原子性审查与明确启用批准。记录 SOCI/SQLite 版本、许可、CMake 并复用唯一 `ofsl_sqlite`；生产链接证据未通过前不进入 Native 交付。
- [ ] **G1 替换**。DSL/IR/IDL 经原链生成 11 项 glue/SDK，以 SOCI 组合 typed CRUD 并移除旧活动面；batch 仅在独立授权/RFC/校验 gate 全过后启用。核对真实 Runtime 与库实例。
- [ ] **G2 SQLite Native**。验证 open 零创建、主键 CRUD、事务、独立进程读回与撤权；batch gate 获批后再测。
- [ ] **G3 SQLite Web**。与 G2 相同业务向量及同一 SQLite 源/同一 Core，正式生成包在真实浏览器 Worker 使用官方 OPFS。锁、50 ms、取消、排空、无重放、配额和无 OPFS 拒绝，公用入口不从私有测试桥运行。
- [ ] **G4 MySQL**。正式G4仍须RFC-0026 identity/Broker、平台隔离、许可和TLS前置闭合后验真实实体CRUD、绑定、权限及连接池；batch单独门控。受控Ubuntu 24.04 x64已见11项主键+6项扩展端点（G4-0..4，17项）通过；服务端REQUIRE SSL账号可用、同账号明文对照拒绝；独立CLI证书/localhost身份验证通过，cipher=TLS_AES_256_GCM_SHA384。该独立CLI不证明OFSL/SOCI生产会话客户端身份校验；正式会话TLS配置及证书/主机名失败负向仍待验。`libofsl_database.so`与`libmariadb.so.3`实际加载读回见本地历史日志 `temp/plan0007-linux-mariadb-g4/controlled-test/retry-root-20261129-185730/summary.log` 和 `temp/plan0007-linux-mariadb-g4/controlled-test/retry-root-20261129-185730/probe.log`。该受控DB/driver切片不证明Broker、Browser origin/OPFS隔离、D05/D08/T16/T17/T22/T23或六平台正式G4/G6；生产Bind仍`-5`。Windows AppContainer历史探针仍见上文且不改写。schema/迁移由可信部署；FK/default仅按真实业务表核验，缺输入留pending、不造表冒充。
- [ ] **G5 版本化独立消费**。从同一干净候选按目标打包、固定身份安装。C/C++ 独立可执行文件、TS 与派生 JS/WASM、可信 MySQL 服务端及适用 HTTP 消费端验证真实读写。编译、运行拒绝旧入口。
- [ ] **G6 发布门与收口**。完成 CI、准确平台矩阵、完整来源映射/依赖闭包/SBOM、许可证适用性、实际加载库与制品读回、AIAudit proof 和独立 SOL 审计后，完成第三次确认。未达标者留 pending/blocked。PostgreSQL 待 SQLite/MySQL 收口后扩展同一 SOCI Provider 和向量，新增 `libpq` 仅进可信服务端资产，沿当前计划、规范及适用 RFC 维护。

### deliveryAndVerification [验收入口和判定]

以下为进入相应阶段后使用的公共命令。`$ofslOutputRoot` 为本仓 `temp/` 独立输出根，`$ofslTarget` 为实际目标。staged 用正式入口的 `--validation-snapshot` 与经确认的隔离范围；active 后由正式 profile、服务端组件声明和固定槽发布。选择同一候选，禁止写入在用或冻结的包。

```powershell
npm run check:compiler
npm run check:generator
npm run validate:schema
npm run test:executable-contracts
npm run test:matrix '--' database
npm run build:profiles '--' --profile database --validation-snapshot --output-target $ofslTarget --output-root $ofslOutputRoot
npm run pack:sdk '--' --module database --mode release --candidate-id $ofslCandidateId --output-target $ofslTarget --output-root $ofslOutputRoot
npm run install:sdk '--' --project-root $ofslConsumerRoot --index $ofslPlatformIndex --version $ofslVersion --candidate-id $ofslCandidateId
```

使用 [CI 分层表](../../ci/OFSL-CI-MVP.md#cilayering-ci-分层边界)选择 `ci:tooling`、`ci:fast`、`ci` 与适用定向 job。共享构建/Native/全局交付须 `npm run ci`。发布阶段走原 `check:release`、`build:all`、版本化收据与独立安装读回。文档批次通过受管文档、链接及审计即可，代码开发、构建和测试服从前述确认。

### acceptanceMatrix [逐项验收和证据]

| 必过项 | 可判定结果及证据 |
|---|---|
| 接口与源码单一 | 11 项生成签名/DTO 对齐；唯一 SQL 面为未启用的独立 batch gate。源码、链接、包和运行库证明使用指定 SOCI、单一 SQLite，无旧 SQL 面/fallback |
| 实体 CRUD | catalog 主键 `find/insert/update/remove` 通过 SOCI 绑定并回真实行/值；拒绝未知实体/字段、错误类型、越权和超限。不提供 Filter、Aggregate、Cursor 或分页 DSL |
| 写入与事务 | 验证实体写入、真实 affected rows、事务、owner、撤权与排空。batch 获批后每项一条 DML 并先全量校验；活动外层事务首 SQL 前拒绝，否则单一新 SOCI transaction 原子回滚；无 savepoint/合成回执 |
| SQL batch 独立启用门 | 默认关闭；须独立 database.sqlBatch 授权、host/catalog 校验及明确启用批准。每项仅一条 DML，禁 SELECT/DDL/事务控制/多语句；先验权限、绑定、预算。外层事务存在则首 SQL 前拒绝，否则新建 SOCI transaction 原子回滚；仅回实际 affected rows |
| SQLite Native/Web | 验收真实库与 OPFS Worker 读回；timeoutMs 默认 30000、最大 300000 ms，50 ms 仅锁专项。核对取消/排空、锁、配额、撤权和无 OPFS 拒绝 |
| MySQL 模拟绑定和隔离 | RFC-0026 通过后验收真实 CRUD、TLS、绑定、角色/连接池；client secret/DNS/TCP=0。batch 获批后测 DML 与驱动缓冲上限；不要求 savepoint |
| 产品、矩阵与取证 | 同候选绑定 commit、工具链、平台、依赖、实际发现的测试、业务结果与真实加载库。独立包消费隔离源码/Junction/workspace，验证归档、manifest、lock、索引、收据与版本。必需用例无跳过；未运行、仅 mock、仅 exit 0、仅文件存在、旧 R6 结果均不能代替新验收。保留首败及复验，按正式关闭流程回填 |

G5/G6 的依赖证明包含实际调用、链接和运行三类证据。`third_party` 存在源文件、模板生成提示或裸 SQLite smoke 都不能证明 SOCI ORM 执行。最终审计核对可追溯性、用户已定路由与真实结果；未完成条件留在本计划。

G3 沿用 `browser-volatile-fs-v1`，identity 见[SPEC-0001](../../database/spec/0001-database-trusted-native-host.md)。正式 OPFS validation OFF，生产仍门控。Native 和通用 Browser Provider/D03 沿原合同。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 前置 | 责任角色 | 可审交付物 |
|---|---|---|---|
| G0 | RFC 审议与宿主核对 | 架构/Runtime/依赖 | 准入、OFSTD 选型与宿主前置 |
| G1 | 共同准入满足 | DSL/生成/CI | 契约生成与矩阵证据 |
| G2–G3 | G1 与宿主前置 | ABI/Core/Native/WASM | 双轨 SQLite 持久化证据 |
| G4 | 隔离与许可通过 | Provider/安全 | 真实服务端与客户拒绝证据 |
| G5–G6 | 全部路径与安全前置 | 打包/消费/发布 | 独立消费、依赖闭包与独审 |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

- SOCI 担任绑定、查询、事务与对象转换；缺口保留并按偏离红线处置。
- SQLite 关注验证钩、锁时限与 OPFS 无降级；MariaDB 关注绑定/只读隔离与失联。
- 源码、生成或包版本不一致即中止验收；历史通过记录仅归原候选。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/database-own-family: RFC-0036 v0.3 已准入首批11项；独立unit，禁SQL入storage; bind=feature/db-shared-chain

- policy/database-verbs-add-only: 当前首批恰为11项；旧feature/db-contract、db-query、db-api pending行仅为历史方案记录，不构成实施授权；batch12仅DML且独立关闭; bind=feature/db-shared-chain

- policy/database-api-scope: 权限见接口表；实体/事务沿用Runtime授权；batch另需database.sqlBatch; bind=feature/db-shared-chain,feature/db-session,feature/db-transaction

- policy/database-sqlite-default: 默认SQLite/open只读；禁创建/fallback; bind=feature/db-provider

- policy/database-mysql-server-only: MySQL仅可信Native Runtime; bind=feature/db-provider

- policy/database-client-graph: client禁MySQL；拒绝前secret/DNS/TCP=0; bind=feature/db-client-isolation

- policy/database-bound-sql: CRUD用catalog/SOCI bind；batch关闭、仅DML并拒SELECT/DDL; bind=feature/db-session,feature/db-transaction

- policy/database-bounded-results: 预算依SPEC，由Session/Core强制；bind按转换后值计，不计wire; bind=feature/db-session,feature/db-transaction

- policy/database-session-owner: owner重验；子资源阻关闭；错误可见; bind=feature/db-session

- policy/database-dml-transaction: batch有外层事务则拒绝；否则新SOCI事务回滚; bind=feature/db-transaction

- policy/database-unknown-commit: UNKNOWN可判；session失效，不重放; bind=feature/db-transaction

- policy/database-dialect-explicit: 仅catalog PK CRUD；无通用Filter/Aggregate DSL; bind=feature/db-provider,feature/db-shared-chain

- policy/database-rfc26-gate: RFC-0026隔离批准前阻断; bind=feature/db-security

- policy/database-pinned-deps: SOCI/SQLite版本、许可、CMake锁定; bind=feature/db-dependencies

- policy/database-soci-binding: MySQL锁定SOCI绑定并实测；禁自研/换库; bind=feature/db-mysql

- policy/database-same-core-opfs: 双轨共用Core/SOCI/SQLite；OPFS无fallback; bind=feature/db-wasm

- policy/database-package-isolation: fresh离源码；manifest/log禁SQL、路由、凭据; bind=feature/db-client-isolation

- policy/database-shared-chain: 沿原链；owner修复需回归; bind=feature/db-shared-chain

- policy/database-ofstd-reuse: 同合同复用OFSTD；双轨验证调用; bind=feature/db-ofstd-reuse

- policy/database-plan-doc: diagnose/链接/独审; bind=feature/db-plan-doc
### governanceAndHistoryRules [执行与历史记录]

- policy/database-one-plan: 本计划统领实施与验收，接口规范独占公共合同；SOCI 唯一执行链、三次确认和偏离停工禁止以第二计划、库或旁路规避; bind=feature/db-plan-doc,feature/db-shared-chain

- policy/database-legacy-evidence: 旧显式 SQL/R6 和早期方案审查仅作历史追溯，不能计入 SOCI 规范、实现、权限或交付门; bind=feature/db-plan-doc
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/db-plan-doc: done: 当前受管实施计划和接口规范; type=doc; files=docs/_cross-module/plan/0007-database-sqlite-mysql-unified-api-plan.md,docs/database/spec/0002-database-soci-orm-api.md; tests=docs/_cross-module/plan/0007-database-sqlite-mysql-unified-api-plan.md,docs/database/spec/0002-database-soci-orm-api.md
### databaseImplementationFeatures [数据库实现项]
- feature/db-ofstd-reuse: partial: SOCI ORM 同合同 OFSTD 调用及按需依赖纳入双轨与隔离消费; type=code; files=cpp/core/database/**; tests=tests/modules/database/**,scripts/quality/check-ofstd-usage.mjs
- feature/db-shared-chain: partial: 原入口从契约生成到版本化交付并由公共矩阵真实执行; type=code; files=scripts/build/build-active-profiles.mjs,scripts/compiler/lib/{build-semantic-model,resolve-types,verify-ir}.mjs,scripts/generator/generate-from-idl.mjs,scripts/generator/lib/{emit-context-cpp-canonical-json,emit-context-cpp-matrix,emit-context-v2-projection,logical-type-model,ts-sdk-sharding,cpp-matrix-main-sharding,operation-model}.mjs,scripts/generator/lib/operation-nullable-json.mjs,generator/templates/cpp_sdk/MatrixMain.cpp.ejs,generator/templates/ts_sdk/sdk-owner.ejs,ofsl/schema/ir.v2*.json,ofsl/schema/idl.v2*.json,CMakeLists.txt,cmake/ofsl-native-plan.cmake,scripts/generator/lib/emit-context-sdk-v2-methods.mjs; tests=tests/modules/database/**,tests/framework/matrix-runner.mjs,tests/compiler/compileDsl.test.mjs,tests/generator/cppMatrixMain.test.mjs,tests/generator/v2PublicOwnerSdkSignature.test.mjs,tests/generator/async-operation-generator.test.mjs,tests/generator/managedFileTransport.test.mjs
- feature/db-contract: partial: RFC-0036 v0.3.0 获准的首批 11 个实体端点、Future 及三种公开 SDK；补 database moduleEntry 错误码 schema 与 executable contract；executeBatch独立关闭; type=code; files=ofsl/dsl/modules/database/**,ofsl/ir/database/**,ofsl/idl/database/**,ofsl/registry/modules.json,ofsl/registry/v2-public-surface.json,ofsl/registry/errors.json,ofsl/schema/error-registry.v1.schema.json,scripts/quality/check-error-registry.mjs; tests=tests/modules/database/**,tests/executable-contracts/check-executable-contracts.mjs
- feature/db-provider: partial: SOCI 绑定沿原入口；Native 首开 NOFOLLOW 未闭合，MySQL 受 RFC-0026 限制。; type=code; files=cpp/core/database/**; tests=tests/modules/database/**,tests/database/native/**,tests/database/managed_authority_fixture.hpp
- feature/db-client-isolation: blocked: RFC-0026 identity/Broker尚未GO; type=code; files=cpp/core/database/**; tests=tests/modules/database/**
- feature/db-query: partial: 参数绑定、只读证明与有界结果；Web Repository 锁复核已接入，跨后端待闭; type=code; files=cpp/core/database/**; tests=tests/modules/database/**
- feature/db-session: partial: 开库/显式与无事务租约，Web取消排空零重放过；跨后端待闭; type=code; files=cpp/core/database/**; tests=tests/modules/database/**,tests/database/**
- feature/db-transaction: partial: 真实双后端事务、批次原子性、撤权、UNKNOWN 和排空; type=code; files=cpp/core/database/**; tests=tests/modules/database/**,tests/database/**
- feature/db-api: partial: 方言差异显式保留及DDL语义; type=code; files=cpp/core/database/**; tests=tests/modules/database/**
- feature/db-security: blocked: 隔离与capability门禁未通过; type=code; files=cpp/core/database/**; tests=tests/modules/database/**
- feature/db-dependencies: partial: 固定上游 SOCI 4.1.4 与 SQLite 构建输入；SOCI 上游源码作为只读输入，禁止修改。; type=config; files=third_party/sqlite3/**,third_party/soci/**,cmake/ofsl-soci.cmake,cmake/ofsl-sqlite.cmake; tests=tests/modules/database/**,tests/database/native/**
- feature/db-mysql: blocked: 可信服务端与真实 MySQL 模拟绑定，待适用隔离和依赖许可; type=code; files=cpp/core/database/**; tests=tests/modules/database/**
- feature/db-wasm: partial: 同Core/OPFS；Chrome151过G3 9/9(竞争/竞态/配额/-5)；多浏览器待闭; type=code; files=cpp/core/database/**,cmake/ofsl-native-module.cmake,scripts/wasm/build-module-wasm.mjs,scripts/sdk/component-package-web.mjs,packages/ofsl-runtime/src/{moduleLoading,index,resourceOwner,databaseWebLocks}.js,cpp/runtime/ofsn_policy.cpp; tests=tests/modules/database/**,tests/database/wasm/**,tests/runtime/databaseModuleReadiness.test.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/db-batch2b-soci-query: pass: Batch2B(RFC v0.4.0)add-only 6端点(findBy/findOneBy/count/updateBy/removeBy/query)：MariaDB G4[G4-0..4]含安全负向全绿、OFF 0漏、SQLite 34/34、WASM/Locks 5/5、独审二轮PASS; covers=policy/database-verbs-add-only,policy/database-api-scope,policy/database-bound-sql,policy/database-bounded-results,policy/database-soci-binding,policy/database-same-core-opfs; reviewed=二轮独审PASS+红线12; datetime=2026-11-26T22:10:00+08:00
- test/db-batch2a-mariadb-g4: pass: Batch2A Win x64: libmariadb.dll(3.4.11)+SOCI soci_mysql；dumpbin启连/关0漏；mariadbd11.8.10 11端点/类型/事务/触发器与默认值拒/撤权/只读重连；SQLite33/33、独审PASS; covers=policy/database-mysql-server-only,policy/database-bound-sql,policy/database-soci-binding,policy/database-pinned-deps; reviewed=独审PASS+红线12; datetime=2026-11-26T19:55:00+08:00

### v290AndBatch1Records [2.9.0 与 Batch 1 验收记录]
- test/db-mariadb-deps-batch1: pass: Batch 1依赖替换：删GPLv2 third_party/mysql(1.08GB/48016文件)；固定LGPL-2.1 MariaDB Connector/C 3.4.11至third_party/mariadb-connector-c/(485文件/4.79MB,SHA256=7cdb35c5...276)；校验官方MariaDB Server 11.8.10至gitignored third_party/mariadb-server/(Win 05d04b46...8d17/Linux 15ca4027...2027,Win与WSL mariadbd --version均通过)；弃PG，保2.9.0不变，不测本地迷你IM。; covers=policy/database-pinned-deps,policy/database-one-plan; reviewed=Batch1依赖核验+红线12开发前弹窗确认; datetime=2026-11-26T17:25:00+08:00
- test/db-290-active-audit: pass: v2.9.0(dd6a2a89e,SQLite SOCI4.1.4+3.46.1,11API,batch关): 封版web(17,bc12b530)/win(15,c8fd2098)/linux(15,23a7fada)保2.8.3; G5: OPFS 9/9+Win/Linux(tmpfs/ext4)跨进程读回9007199254740995,9p/reparse/symlink拒; ci:fast 18/18; 独审PASS; covers=policy/database-one-plan,policy/database-api-scope,policy/database-shared-chain,policy/database-ofstd-reuse,policy/database-same-core-opfs,policy/database-pinned-deps,policy/database-package-isolation; reviewed=独审+红线12三确认; datetime=2026-11-25T09:02:00+08:00
- test/db-windows-p0-native-matrix: pass: Windows x64 Native build 78/78、矩阵33/33、0 skip；实际链接生成Database.cpp、SOCI4.1.4 SQLite adapter/core、ofsl_sqlite；独立进程事务写入及INT64 9007199254740995精确读回、CRUD重开/撤权/find预算通过。reparse未测试且按用户指示不改SQLite/SOCI；不代表完整G2/产品验收; covers=policy/database-one-plan,policy/database-api-scope,policy/database-bounded-results; reviewed=Codex+独立审查; datetime=2026-11-23T18:31:40+08:00
- test/db-soci-release-matrix: pending: G0 Windows x64 Native test-only C++ 27/27 pass，完整 G0 仍待完成，生产 DLL 未链接 SOCI; covers=policy/database-soci-binding,policy/database-one-plan; reviewed=独立 GPT-6-luna/max; datetime=2026-11-16T15:14:08+08:00

### legacyAcceptanceRecords [历史与前期验收记录]
- test/db-web-controlled: pass: 历史范围，仅供追溯（原文见 884873eab6cf2f72bb630be2c18441cf71188d50）：Chromium151同Core/SQLite3.46.1标准OPFS：重载读回，双Worker BUSY/-7后重试；quota rc778/-999保留基线，恢复读回131072B；无SAB/opaque拒绝。OFSTD显式5 Core/0违规，复用CanonicalJsonValue/formatNumber、ByteStorage/ValueStorage。三报告同WASM：temp/dbwprobe/browser-results-core-busy-c2eb70fada1b4215a42fe03324fca505/。; covers=policy/database-legacy-evidence; reviewed=独立 Sol; datetime=2026-11-12T08:49:14+08:00
- test/db-native-g2: pass: 历史范围，仅供追溯（原文见 884873eab6cf2f72bb630be2c18441cf71188d50）：Windows x64 Native四套矩阵DB14/14、0 fail/skip。commit进入后撤权被拒，输出不变、事务仍ACTIVE，dispose/reopen无待提交写。SQLite journal删除I/O故障返三态UNKNOWN，会话失效、恢复读回通过。; covers=policy/database-legacy-evidence; reviewed=独立 Sol 审阅者; datetime=2026-11-12T06:47:07+08:00
- test/db-plan-doc-review: pass: 历史范围，仅供追溯（原文见 884873eab6cf2f72bb630be2c18441cf71188d50）：方案文档诊断、15 个新增本地链接和独立复核通过，限文档验收; covers=policy/database-legacy-evidence; reviewed=Codex 与独立审阅者; datetime=2026-11-11T20:13:30+08:00
- test/db-shared-chain: pending: 须提交同一候选的标准注册、实际构建生成、Native/WASM 矩阵、收据与锁定消费者证据，有公共修复时补旧模块回归; covers=policy/database-shared-chain; reviewed=待独立审计; datetime=2026-11-11T19:46:04+08:00
- test/db-ofstd-reuse: pending: 须提交匹配能力、真实调用、双轨依赖/包读回、正反向向量及 usage gate 的覆盖证据; covers=policy/database-ofstd-reuse; reviewed=待独立审计; datetime=2026-11-11T19:46:04+08:00
### databaseBehaviorEvidence [数据库行为与隔离验收]
- test/db-policy-coverage: pending: 实现与运行测试证据尚未产生; covers=policy/database-own-family,policy/database-verbs-add-only,policy/database-sqlite-default,policy/database-bounded-results,policy/database-dml-transaction,policy/database-unknown-commit,policy/database-dialect-explicit,policy/database-api-scope; reviewed=计划编写者; datetime=2026-10-04T02:47:23+08:00
- test/db-client-no-network: pending: 公开DTO/OpenOptions中backend/host/DSN/secretRef/serverRole等未知字段须由DSL/IDL生成schema在任何数据库、secret或DNS I/O前拒绝；客户端反例须断言secret lookup=0、DNS/TCP=0，尚未实现或运行; covers=policy/database-client-graph,policy/database-mysql-server-only; reviewed=计划编写者; datetime=2026-10-04T02:29:00+08:00
- test/db-query-readonly: pending: SQLite authorizer/statement-readonly与MySQL只读账号、FILE及写过程权限反例尚未实现或运行；不能以SELECT前缀作为证据; covers=policy/database-bound-sql,policy/database-mysql-server-only; reviewed=计划编写者; datetime=2026-10-04T01:56:02+08:00
- test/db-ddl-and-bind: pending: DDL事务外权限、SET/autocommit/raw BEGIN负例及distinct-name占位符边界未冻结/运行; covers=policy/database-session-owner,policy/database-bound-sql; reviewed=计划编写者; datetime=2026-10-04T01:56:01+08:00
- test/db-rfc26-isolation: blocked: RFC-0026记录的Runtime identity/Broker与Browser隔离仍NO-GO，不能签发MySQL或release验收; covers=policy/database-rfc26-gate,policy/database-mysql-server-only; reviewed=计划编写者; datetime=2026-10-04T01:56:00+08:00
- test/db-soci-opfs-spike: pending: 同SQLite engine的SOCI/OPFS Worker持久化与跨宿主向量尚未运行; covers=policy/database-same-core-opfs,policy/database-session-owner; reviewed=计划编写者; datetime=2026-10-04T01:55:59+08:00
- test/db-license-provenance: pending: SOCI/MySQL实际release tag/hash/LICENSE与商业分发适用性未冻结; covers=policy/database-pinned-deps,policy/database-soci-binding; reviewed=计划编写者; datetime=2026-10-04T01:55:57+08:00
- test/db-offline-consumers: pending: Native CMake、npm/Worker、exe、WebMVC隔离包消费尚未构建或验收; covers=policy/database-package-isolation,policy/database-client-graph; reviewed=计划编写者; datetime=2026-10-04T01:55:56+08:00
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

2.9.0封版不变；Batch 2B(RFC v0.4.0)6端点双后端实测与二轮独审PASS。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

维持17端点双后端稳定；按批次推进后续模块与Linux MariaDB，不测本地IM。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

SQLite 34/34、MariaDB 11.8.10 G4、WASM/Locks 5/5与二轮独审全绿；executeBatch关闭。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.5.23 | 2026-11-29 | 记录受控Ubuntu24.04 MariaDB 17端点、TLS和动态库切片；RFC-0026正式G4/G6仍未闭合。
- 0.5.22 | 2026-11-26 | Batch2B:v0.4.0 6端点双后端实测与独审二轮PASS。
- 0.5.21 | 2026-11-26 | Batch2A:Win MariaDB G4与独审PASS。
- 0.5.20 | 2026-11-26 | Batch1：删mysql，定MariaDB 3.4.11/11.8.10，弃PG，保2.9.0。
- 0.5.19 | 2026-11-25 | 解耦tsSdkRuntimeArtifacts、去重owner物化、补build-all，ci:fast 18/18 PASS。
- 0.5.18 | 2026-11-25 | 2.9.0三平台固定槽封版与G5闭环，修public_consumer。
- 0.5.17 | 2026-11-25 | v2.9.0 active: Win33/33、Linux32/32、多浏览器OPFS 9/9、0泄漏、独审PASS。
- 0.5.16 | 2026-11-24 | Web G3 9/9、Win Native 33/33、D05 v2静态定位与原件缺失。
- 0.5.15 | 2026-11-24 | 对齐会话、Provider、Web 验收与运输契约测试锚点。
- 0.5.14 | 2026-11-24 | 记录 Web 双 Worker 首开限时、撤权与释放回归通过。
- 0.5.13 | 2026-11-24 | 核准 Web 库内部排队写集。
- 0.5.12 | 2026-11-24 | Web API 期限目标更新。
- 0.5.11 | 2026-11-24 | 记录 VFS 缺失 matcher 1/1 通过；锁期限仍阻塞。
- 0.5.10 | 2026-11-24 | 登记 Chromium Web 包窄 smoke 与无 OPFS 拒绝结果；完整 G3 仍待。
- 0.5.9 | 2026-11-23 | 记录 Web G3 Worker 生命周期中继授权及 fail-closed/无死锁约束；验收待完成。
- 0.5.8 | 2026-11-23 | 记录 Windows Native P0 build 78/78、矩阵 33/33；继续 Web G3。
- 0.5.7 | 2026-11-21 | 登记 RFC-0036 v0.3.0 获准后的首批11项开发范围；executeBatch继续独立关闭，旧 featureList 行不构成当前授权。
- 0.5.0 | 2026-11-14 | 链接唯一 ORM 接口规范，按标杆落实三次确认、旧面替换和 G0–G6 证据闸门（0.1–0.5.6 早期草稿流水见 Git 历史）。
