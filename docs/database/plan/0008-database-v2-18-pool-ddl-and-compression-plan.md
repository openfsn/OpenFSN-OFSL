---
id: ofsl-database-plan-0008-v2-18-pool-ddl-and-compression
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: database
version: "0.3.0"
datetime: "2026-12-19T13:35:00+08:00"
---

# title [v2.18.0 Database 连接池/MariaDB 强 TLS/受管 DDL、Compression 全编码器与基础模块补齐实施方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

落实 `RFC-0052` 与 `Plan0010` P3.1/P3.2：分三条并行线交付 `database` 连接池/MariaDB 强 TLS/结构化 DDL/查询与批量增强、`compression` 5 编码器全封装（含 `brotli`+`zstd`）及 `id_snowflake` `Snowflake128` 与基础模块 `ownerCleanup` 收口。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级总计划 |
| `overview` | 概述与边界 |
| `scope` | 模块与写集范围 |
| `implementationPlan` | 分阶段实施步骤 |
| `timeline` | 里程碑 |
| `risks` | 风险与缓解 |
| `structuredRules` | 强约束规则 |
| `featureList` | 交付功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan0010 演进总计划](../../_cross-module/plan/0010-ofsl-v2-16-to-v2-19-ofsc-ofsbt-roadmap-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

在 Windows 优先快节奏下完成 `v2.18.0` 全部代码实现、安全负例测试与独立只读审查。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`v2.16.0` 与 `v2.17.0` 均已通过独立审查与本地提交，现推进 `v2.18.0` 批次。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、子代理与独立审计员。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

严禁修改 `third_party/` 源码与 `dist/` 冻结槽；严禁新增 Python 脚本；单文件 `< 40,960 B`。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

- `database`：`ofsl/dsl/modules/database/database.ofsl.ts`、`cpp/core/database/*`、`ofsl/registry/modules.json`、`tests/database/*`。
- `compression`：`third_party/{brotli,zstd}`、`cmake/ofsl-{bzip2,lzma,brotli,zstd}.cmake`、`ofsl/dsl/modules/compression/compression.ofsl.ts`、`cpp/core/compression/*`、`tests/compression/*`。
- `id_snowflake` 与基础模块：`ofsl/dsl/modules/id_snowflake/id_snowflake.ofsl.ts`、`cpp/core/id_snowflake/*` 及 `ofstd`/`uri`/`storage`/`logger` `ownerCleanup` 核查补齐。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] **D1 `database` 连接池/MariaDB 强 TLS/结构化 DDL/批量查询增强**：扩展契约并落地 OFSL 自有 `soci::backend_factory`、稳态连接池、`database.schema` DDL、门控 `executeBatch`、游标/保存点/聚合与 `ofsl-database-server` 晋升。
- [x] **D2 `compression` 全编码器封全**：引入 `brotli`+`zstd`，接入 `bzip2`/`xz`(0BSD) 与 RFC 1950 `zlib`+词典及流式句柄与压缩炸弹防护，5 编码器三端通过。
- [x] **D3 `id_snowflake` `Snowflake128` 与基础模块收口**：交付 128 位 ID（三端通过）与基础模块 `ownerCleanup`/查漏项。
- [x] **D4 Windows Native 编译测试、独立审查与审计**：跑通三模块 Windows/WASM/Linux WSL 编测与 ASan/UBSan smoke、C1/C2/M1 修复与独立安全复审 PASS。
- [x] **D5 v2.19 封印前红线 17 清理、Linux TLS+MariaDB 门禁与拆分评估**：已完成红线 17 去版本号改名并通过 `check:no-versioned-source-names`、引用 network plan 0012 N5 通过 `linuxElfTlsMariadbIsolation.test.mjs`（2/2）及将 `database.ofsl.ts` 拆分评估留待 `v2.20` 解耦 RFC（真实 `libmariadb.so` 链接与浏览器 OPFS E2E 待正式 CI/D05 补验）。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| D1 | Database v2.18 | 批次 3 | 连接池/MariaDB TLS/结构化 DDL/查询增强 |
| D2 | Compression v2.18 | 批次 3 | zlib RFC 1950/bzip2/xz/brotli/zstd |
| D3 | ID128 与基础收口 | 批次 3 | `Snowflake128` 与 `ownerCleanup` 收口 |
| D4 | Windows 验收独审 | 批次 3 | 全套测试、独立审查 PASS 与审计通过 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

1. 结构化 DDL 与嵌套 Filter 构造复杂 SQL 易引入注入：标识符与运算符全走枚举/白名单校验，值全走 SOCI 绑定参数。
2. 多种压缩编码器在解压恶意输入时可能触发 OOM：统一强制解压窗口硬顶与 16 MiB 输出上限。
3. `database.ofsl.ts`（36,347 B）逼近 40 KB 上限且 Linux 同进程静态 `AWS-LC` 与动态 `libmariadb` 存在符号抢占风险：严格执行红线 17 按职责命名并通过 `npm run check:no-versioned-source-names`，Linux 同进程 TLS+MariaDB 门禁引用 network plan 0012 N5，并将 `database.ofsl.ts` 子域拆分评估结论留给 `v2.20` 解耦 RFC。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/v218-database-zero-raw-ddl-and-no-soci-patch: 严禁修改 `third_party/soci`，严禁暴露自由 DDL SQL，连接池归还必须回滚清洗; bind=feature/v218-database-expansion
- policy/v218-compression-hard-caps-and-0bsd-lzma: 全压缩编码器必须施加解压窗口与输出硬顶，`xz` 仅编译 `src/liblzma/`（0BSD），`zstd` 锁 BSD-3-Clause; bind=feature/v218-compression-expansion
- policy/v218-foundation-id128-and-cleanup: `Snowflake128` 必须单调无碰撞且所有基础模块资源具备 `ownerCleanup`; bind=feature/v218-foundation-utility-parity
- policy/v218-no-versioned-filenames-and-linux-tls-mariadb: 严禁源码、头文件与测试文件名夹带产品迭代版本号（红线 17，通过 `npm run check:no-versioned-source-names` 验收）；Linux 同进程 TLS+MariaDB 门禁引用 network plan 0012 N5；`database.ofsl.ts`（36,347 B）子域拆分评估结论留给 `v2.20` 解耦 RFC; bind=feature/v218-database-expansion
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/v218-database-expansion: partial: `database` 自定义 MariaDB TLS backend_factory、稳态连接池、结构化 DDL、批量与查询增强及 server 晋升; type=code; files=ofsl/dsl/modules/database/database.ofsl.ts,cpp/core/database/database_schema.cpp,cpp/core/database/database_mariadb_tls_factory.cpp; tests=tests/database/databasePoolSchemaBatch.test.mjs,tests/database/native/cpp_main.cpp,tests/modules/database/v2-owner-sdk-sharding.test.mjs
- feature/v218-compression-expansion: partial: `compression` RFC 1950 zlib/词典、bzip2、xz(0BSD)、brotli、zstd 与解压硬预算; type=code; files=ofsl/dsl/modules/compression/compression.ofsl.ts,cpp/core/compression/compression_codecs_core.cpp; tests=tests/compression/native/cpp_main.cpp
- feature/v218-foundation-utility-parity: partial: `id_snowflake` Snowflake128 与 ofstd/uri/storage/logger 查漏及 ownerCleanup 收口; type=code; files=ofsl/dsl/modules/id_snowflake/id_snowflake.ofsl.ts,cpp/core/id_snowflake/id_snowflake_core.cpp; tests=tests/id_snowflake/idSnowflakeCore.test.mjs,tests/id_snowflake/id_snowflake_core_test.cpp

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/v218-triplatform-and-audit-pass: pass: 完成 D1-D5 实施、C1/C2/M1 修复与独立安全复审 PASS，Windows/WASM(Emscripten 6.0.1)/Linux WSL(Ubuntu-24.04) SQLite+ASan/UBSan smoke、compression 5 编码器(zlib/bzip2/xz/brotli/zstd)三端通过、Snowflake128 三端通过及去版本号检查通过（注：本机 WSL 缺 libmariadb/libssl-dev 且宿主缺 playwright@1.62.1，真实 libmariadb.so Linux 链接与浏览器 Playwright OPFS E2E 待正式 CI/D05 补验，macOS 暂缓）; covers=policy/v218-database-zero-raw-ddl-and-no-soci-patch,policy/v218-compression-hard-caps-and-0bsd-lzma,policy/v218-foundation-id128-and-cleanup,policy/v218-no-versioned-filenames-and-linux-tls-mariadb; reviewed=OFSL-engineer+独立安全审查; datetime=2026-12-19T13:35:00+08:00
- test/v218-architecture-audit: pending: 独立架构审计检出 v218 版本号文件名违反红线 17（工作区已按职责改名待门禁复核）、缺 Linux 同进程 TLS+MariaDB 并发门禁及 database.ofsl.ts 逼近 40KB 上限需在 v2.20 解耦 RFC 评估，待 D5 完成后复审; covers=policy/v218-database-zero-raw-ddl-and-no-soci-patch,policy/v218-compression-hard-caps-and-0bsd-lzma,policy/v218-foundation-id128-and-cleanup,policy/v218-no-versioned-filenames-and-linux-tls-mariadb; reviewed=独立架构审计; datetime=2026-12-18T10:12:00+08:00
- test/v218-plan-init: pending: 方案已立项，待 D1-D4 实施与 Windows 验收后更新; covers=policy/v218-database-zero-raw-ddl-and-no-soci-patch,policy/v218-compression-hard-caps-and-0bsd-lzma,policy/v218-foundation-id128-and-cleanup; reviewed=OFSL-engineer; datetime=2026-12-16T21:41:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

D1-D5 全部完成（v2.19.0），三端编测与独立安全复审 PASS，进入全量 CI 与固定槽封印。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

随 v2.19.0 全量 CI 与三端固定槽封印完成交付，并在正式 CI/D05 补验真实 libmariadb.so Linux 链接与浏览器 Playwright OPFS E2E。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成 database/compression/id_snowflake 主体、C1/C2/M1 安全修复与红线 17 去版本号改名，Windows/WASM/Linux WSL SQLite+ASan/UBSan、compression 5 编码器三端及 Snowflake128 三端通过，独立安全复审 PASS；注：WSL 缺 libmariadb/libssl-dev 且宿主缺 playwright@1.62.1，真实 libmariadb.so 链接与浏览器 OPFS E2E 待正式 CI/D05 补验。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.3.0 | 2026-12-19 | 勾选 D1-D5 全部步骤，新增 test/v218-triplatform-and-audit-pass 验收记录（C1/C2/M1 闭环、SQLite+ASan/UBSan、5 编码器与 Snowflake128 三端通过及 CI 补验注记），同步 currentStatus。
- 0.2.1 | 2026-12-18 | 补充 D5 改名验收命令 `npm run check:no-versioned-source-names`，将 Linux 同进程 TLS+MariaDB 门禁收束为引用 network plan 0012 N5（单一 owner），并统一空行风格。
- 0.2.0 | 2026-12-18 | 增补 D5（红线 17 去版本号按职责改名、Linux 同进程 `AWS-LC` TLS+`MariaDB` 并发门禁、`database.ofsl.ts` 36,347 B 拆分评估留待 `v2.20` 解耦 RFC），同步真实 `tests=` 路径与 `acceptanceRecords` 审计记录。
- 0.1.0 | 2026-12-16 | 初版：创建 `v2.18.0` Database、Compression 与基础模块补齐实施方案。
