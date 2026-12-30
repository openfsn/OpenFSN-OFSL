---
id: ofsl-cross-module-plan-0010-ofsc-ofsbt-roadmap
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: _cross-module
version: "0.4.0"
datetime: "2026-12-19T13:35:00+08:00"
---

# title [OFSL v2.16至v2.19 面向 OFSC 编译器与 OFSBT 系统层替换（QUIC/TLS/X.509/MariaDB连接池与DDL/RegExp/守护进程）演进开发总计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

承接 `v2.15.0` 三端正式固定槽交付，规划 `v2.16.0` 至 `v2.19.0` 四批次单模块增量演进：优先解除 OFSC 7.3 语言级正则与配置缺口，补齐 OpenFSN-OFSBT 的 OFSN 协议所需 QUIC（RFC 9000/9001）、TLS 1.3/X.509、高并发 MariaDB 连接池与受管 ORM 表结构 DDL、受控子进程守护与私有文件 ACL，全面支撑 OFSBT 替换 Node 系统层模块。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级架构文档 |
| `overview` | 定位、背景与边界 |
| `scope` | OFSBT 缺口矩阵与四版本规划 |
| `implementationPlan` | 分阶段增量实施步骤 |
| `timeline` | 版本里程碑与交付物 |
| `risks` | 关键风险与缓解 |
| `structuredRules` | 强约束规则 |
| `featureList` | 交付功能清单 |
| `acceptanceRecords` | 验收与评审记录 |
| `currentStatus` | 当前阶段与进度 |
| `versionHistory` | 修订历史 |
## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL 项目架构](../../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

在锁稳 `v2.15.0` 三端正式组件固定槽（`f406d4099`，macOS 暂缓，非 D05/legacy 5 模块 `check:release` 签认）不阻塞 OFSC 消费的前提下，制定面向 **OFSC 编译器完备性** 与 **OpenFSN-OFSBT 系统层全面替换** 的 `v2.16.0`–`v2.19.0` 增量开发路线，避免盲目全仓重编或破坏既有冻结槽。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`Plan0009`（`v2.11.0`–`v2.15.0`）已完成 14 个 `activeProfiles` 的三端实现与 `f406d4099` 正式组件固定槽封印。经只读核查 `OpenFSN-OFSBT` 实仓系统层（250 个适配器、12+ 核心模块）与全 14 活动模块/17 个 `third_party/` 开源库：OFSN 协议强依赖真实 RFC 9000/9001 QUIC 与 TLS 1.3/X.509 证书固定；72 个文件依赖 SQLite DDL/WAL 且服务端高并发需以 MariaDB 替代 MySQL；`openfsn-node-daemon` 与 `PrivateFileAccess` 依赖受控子进程、UDS 服务端监听与原生文件 ACL 校验；OFSC 7.3 直接依赖 `regexp`。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、子代理、独立审计员、OFSC 编译器维护者及 OpenFSN-OFSBT 协议与系统层迁移负责人。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

严格遵守 H1–H5/P1–P15、小程序零信任边界、P14 权限前置、红线 12/14/16/17（自有源码零 Python、**`third_party/` 开源库源码严禁修改**、六原则与安全现代能力域一次性封全、源码禁带迭代小版本号）及纯净三槽。保护已冻结的 `2.10.1` 与 `2.15.0`（`f406d4099`，macOS 暂缓，不代表 D05 或旧 5 模块 `check:release` 签认）三端固定槽只读不改；开发期先完成全部代码与必要测试并**优先验证 Windows 版本无问题后，再推进 Linux/WASM 编译及全量 CI/正式三端封印**（影响面快检入口为 `node scripts/ci/ofsl-ci.mjs --affected`，正式固定槽封印按整槽合龙）。各子项落地前须先完成对应 RFC 批准，不得在草案阶段提前改写产品源码。注：`RFC-0039`/`RFC-0045`（1.1.0）/`RFC-0050`/`RFC-0051`/`RFC-0052` 均已 `accepted`，`RFC-0044` 未起草，`RFC-0049` 为浏览器 OPFS filesystem Provider；`featureList` 行文本受模板结构锁限制，精确分期以 `scope`/`implementationPlan`/`timeline` 为准。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### lockedOssStack [已拍板开源库（严守六原则）]

| 变更 | 库（协议） | 职责 |
|---|---|---|
| 替 `mbedTLS` | **`AWS-LC`**（Apache-2.0+ISC+OpenSSL/SSLeay 遗留 NOTICE，纯 CMake） | 唯一静态 TLS 1.3/ALPN/mTLS/Pinning（全目标 hidden + Linux `--version-script`/`-Wl,-Bsymbolic` 隔离动态 `libmariadb.so` 系统 OpenSSL） |
| 替 `CivetWeb` | **`llhttp`**（MIT，Node.js 同源） | 联合 `libuv`+`AWS-LC`+`nghttp2`/`ngtcp2`/`nghttp3` 建统一事件循环服务端 |
| 协议 | **`nghttp2`+`ngtcp2`+`nghttp3`**（MIT） | HTTP/2 + QUIC（RFC 9000/9001/9221）+ HTTP/3 |
| 压缩 | **`brotli`**（MIT）+ **`zstd`**（显式锁 `BSD-3-Clause`） | 联合仓内 `zlib`/`bzip2`/`xz`(仅 `src/liblzma/` 0BSD，禁编 `src/xz/` CLI) 对齐 `node:zlib` |
| 复用 | `Botan 3.7.1`/`libuv`/`SOCI 4.1.4`/`libregexp`/`lexbor`/`cctz` | 零新增一次封全 `crypto`/`database`/`ofstd`/`filesystem`/`platform`/`process` |

### versionRoadmap [四版本增量规划与拆包]

| 版本 | 范围与独立包（全部单模块增量构建，不重编全仓） |
|---|---|
| **`v2.16.0`** | `regexp`（`RFC-0039`+`libregexp`，解 OFSC 7.3）+ `config` 晋升 `activeProfiles` |
| **`v2.17.0`** | `AWS-LC`+`llhttp`+`nghttp2`/`ngtcp2`/`nghttp3` 替 `mbedTLS`/`CivetWeb`（P2.1 拍板 `libcurl` 去留与 Windows `NASM`/纯 C 策略）；唯一统一单契约单元 `@openfsn/ofsl-network-server`（同端口 HTTP/1.1+2+3+WS+TLS/mTLS+UDS 服务端+`drain`+流式+抗 DoS 分段超时/每连接请求上限/强断）；独立 `@openfsn/ofsl-network-quic` 与 `@openfsn/ofsl-network-http`（HTTP/1.1+2+3 客户端）；`dns`/`tcp`/`udp`/`websocket` 补全（含 UDS 客户端+目标 IP/SNI 分离+SSRF 校验钩子+DER/SPKI 双 Pin+`RFC-0022` mTLS）；`crypto` 零新增封全（因 `crypto.ofsl.ts` 贴 40 KiB 上限，按需拆契约单元交付 `CSPRNG.randomBytes`/流式句柄/HMAC-SHA384·SHA3/国密 SM2·3·4/后量子 ML-KEM·ML-DSA·SLH-DSA/纯内存 X.509 含 `checkPrivateKey`/`XChaCha20-Poly1305`/`AES-SIV`/`AES-KW`/`Ed448`/`X448`/`SHAKE`/`KMAC`/`Argon2i·d`+`Bcrypt`，WASM 走 `OfslRandomNumberGenerator` 并保 `-fexceptions`） |
| **`v2.18.0`** | `database`（在 OFSL 自有层封装自定义 `soci::backend_factory` 实现 MariaDB `mysql_optionsv` 强 TLS——**严禁改 `third_party/soci` 源码**；稳态连接池含 `steady_clock`/归还回滚清洗/读写分池+`OpenOptions.poolProfile`+`ofsl-database-server` 晋升+`database.schema` 受管结构化 DDL 含 `CHECK` AST 与 `TEXT`→`VARCHAR(N)` 映射及迁移锁+SQLite `BEGIN IMMEDIATE`/受控 PRAGMA+批量/`upsert`/`executeBatch`+嵌套过滤/投影/聚合/游标/`savepoint`）；`compression`（RFC 1950 `zlib`+词典+`bzip2`/`xz`(0BSD)+`brotli`/`zstd`，设解压窗口/内存硬顶）；`ofstd` 12 单元+`uri`+`storage`+`logger`+`id_snowflake`（含 `Snowflake128`）查漏与 `ownerCleanup` |
| **`v2.19.0`** | `filesystem_ext`（Win32 Protected DACL+句柄 `GetSecurityInfo` 与 POSIX `0600`/`system.posix_acl_access` 核验、`FileStatEx`、进阶句柄/原子写/锁/`statfs`，受管 URI+句柄态+`managed_r1`）；`platform`（`sigaction`/`SetConsoleCtrlHandler` + ≤10ms 分片轮询实现 `SignalWatch`，事件驱动留 `v2.20`；OS 运行态/`Power.info`）；独立 `@openfsn/ofsl-process`（`RFC-0045` 1.1.0 已 `accepted`，B1 异步结构化 `SpawnRequest` + `CreateProcessW`/Job Object/`posix_spawn`，禁裸 `uv_spawn`、`SignalWatch` 与宿主裸路径 ACL）；同批落 `network` C1–C4 独立 runtime 包与清理、AWS-LC 汇编固定、Linux TLS+MariaDB 门禁与红线 17 改名 |
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### phase0 [前置基线锁定]

- [x] **P0.1 冻结 `v2.15.0` 三端正式组件固定槽**：已完成 `Plan0009` 三路预发布复审 PASS 与 `f406d4099` 干净提交，完成 `dist/{web,windows-x64,linux-x64}/2.15.0/`（31/28/28 包）全量 SHA-256 封印核验与 `2.10.1` 只读保护（macOS 暂缓，不代表 D05 或旧 5 模块 `check:release` 签认）。

### phase1 [批次 1（v2.16.0）：OFSC 正则与配置闭环]

- [x] **P1.1 `regexp` 正式准入与交付**：`RFC-0039` 已批准并完成 `third_party/libregexp` 实现提交（`a18151fb2`），已完成三端编测与独立安全复审 PASS（解除 OFSC 7.3 正则阻塞）。
- [x] **P1.2 `config` 晋升 `activeProfiles`**：已随提交 `a18151fb2` 完成晋升实现，并完成三端编测与独立安全复审 PASS。

### phase2 [批次 2（v2.17.0）：统一 TLS/HTTP/QUIC 引擎与 Crypto 封全]

- [x] **P2.1 专项 RFC 与红线 12 确认**：`RFC-0050`/`RFC-0051` 已批准，引入 `AWS-LC`（替 `mbedTLS`）、`llhttp`（替 `CivetWeb`）、`nghttp2`/`ngtcp2`/`nghttp3`。
- [x] **P2.2 `network` 全家族与唯一统一服务端**：统一 `@openfsn/ofsl-network-server`、独立 `@openfsn/ofsl-network-quic`、`network_http` 与 `dns`/`tcp`/`udp`/`websocket` 已完成 phase5 纠偏、三端编测与独立安全复审 PASS。
- [x] **P2.3 `crypto` 零新增一次封全**：`RFC-0050` 已以 `crypto_ext`（`Botan 3.7.1`）完成三端编测与独立安全复审 PASS；`v2.20` 解耦 RFC 拟将 `crypto_ext` 并回 `crypto` 领域包。

### phase3 [批次 3（v2.18.0）：MariaDB 连接池/DDL、压缩与基础补齐]

- [x] **P3.1 `database` 高并发与受管 DDL**：`RFC-0052` 已批准并落地 `soci::connection_pool` 透明连接池（`OpenOptions.poolProfile`）、MariaDB `mysql_optionsv` 强 TLS、`ofsl-database-server` 晋升、`database.schema` 受管结构化 DDL（禁自由 SQL）及批量/查询/事务增强（真实 `libmariadb.so` 与浏览器 OPFS E2E 待正式 CI/D05 补验）。
- [x] **P3.2 `compression` 与基础模块封全**：引入 `brotli`+`zstd` 并接入 `bzip2`/`xz`+RFC 1950 `zlib`；补齐 `ofstd` 12 单元、`uri`、`storage`、`logger`、`id_snowflake`（含 `Snowflake128`）查漏项与 `ownerCleanup`，三端编测通过。

### phase4 [批次 4（v2.19.0）：OFSBT 守护与系统层收口]

- [x] **P4.1 `filesystem_ext` 私有 ACL 与进阶句柄**：已交付 Win32 Protected DACL / POSIX `0600` 与 `fsetxattr` 核验、`FileStatEx`、句柄 `fsync`/`ftruncate`/`fstat`/`wx`、`cpRecursive`/`mkstemp`/`writeAtomic`/文件锁/`LinuxRoot::statfs`，三端编测通过。
- [x] **P4.2 `platform` 信号与独立 `@openfsn/ofsl-process`**：`platform` 以 `sigaction`/`SetConsoleCtrlHandler` + ≤10ms 分片轮询实现 `SignalWatch`/OS 运行态/`Power.info`；按 `RFC-0045` 1.1.0 交付独立 `@openfsn/ofsl-process`（原生 `CreateProcessW`+Job Object/`posix_spawn`+`killpg`+`FD_CLOEXEC`，禁裸 `uv_spawn`），三端编测通过。

### phase5 [批次 5（v2.19 封印前架构纠偏）]

- [x] **P5.1 修正 A（`process` 去重与零信任边界）**：已删除 `process` 内重复 `SignalWatch` 与 `verifyPrivatePath`（私有 ACL 唯一归 `filesystem_ext`，`SignalWatch` 唯一归 `platform`；禁裸路径接口），重生成 IR/IDL/C ABI 并通过相关门禁与 Web 负向 `tsc` 用例。
- [x] **P5.2 修正 B（`spawn` B1 结构化异步）**：`process.spawn` 已改为异步结构化 `SpawnRequest`（`args: string[]`、`env: Record<string,string>`、`@ofsl.async true`、`@ofsl.reject_unknown_fields true`、`@ofsl.canonical_input_max_bytes`），删 Core `splitLines` 并预检 Windows 32767 命令行上限，相关用例与 Web `-5`/`TS2684` 负向通过。
- [x] **P5.3 修正 C1–C4（`network` runtime 独立包与防护）**：已新增独立 Native 包 `@openfsn/ofsl-network-runtime`（各 network 包声明依赖且不复制 runtime，CMake 改 `find_dependency`），输出名带 ABI 主版本与 Linux `SOVERSION`/`SONAME`，导出构建 ID 并验证加载期不匹配负例。
- [x] **P5.4 清理、构建固定、并发门禁与去版本号**：已删除 `third_party/{mbedtls,civetweb}` 并增设防回流门禁，固定 `cmake/ofsl-awslc.cmake` 汇编模式（Win `OPENSSL_NO_ASM=ON`/Linux `OFF`），通过 Linux 18 `.so` `nm -D` 0 泄漏与同进程 `AWS-LC + OpenSSL 3.0` 并发门禁（2/2）及红线 17 去版本号改名。

### phase6 [批次 6（v2.20 架构 RFC 立项）]

- [ ] **P6.1 统一异步与完成通知模型 RFC**：定义跨 I/O 领域统一完成通知与事件循环接入点，统一 TS `Promise` 与 C++ awaitable/future 语义，并逐项评估 `@ofsl.thread_safe false`。
- [ ] **P6.2 契约单元与二进制单元解耦 RFC**：领域多契约单元合并链接为单二进制（保留独立 C ABI 前缀），含 `crypto`/`crypto_ext` 并回同一领域包、`ofstd` 改元包（C5）、40 KB 软限不决定公共包边界（含 `database.ofsl.ts` 拆分结论）、运行时去 `Botan` 内部头依赖、评估 `-fwasm-exceptions`，并明确 `bzip2`/`xz` 不默认链入 `compression` 单元；同期明确 `AWS-LC`（TLS 链路校验）与 `Botan`（文档级 PKI）两套 X.509 权威边界及同证书链交叉一致性测试。
- [ ] **P6.3 跨平台 CI 与支持矩阵 RFC**：增设 `macOS arm64` + `linux-arm64` 编译测试 CI 轨道；将 `@ofsl.target_support` 扩展为平台矩阵（`linux`/`windows`/`macos`/`android`/`ios`/`web`）；写明最低平台基线（`glibc` 等）。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 节奏 | 交付物 |
|---|---|---|---|
| 阶段 0 | 冻结 `v2.15.0` 正式固定槽 | 已完成（`f406d4099`） | `dist/{web,windows-x64,linux-x64}/2.15.0/`（31/28/28 包） |
| 阶段 1 (`v2.16.0`) | 解除 OFSC 7.3 与配置缺口 | 批次 1 | `regexp` + `config` active 三端包 |
| 阶段 2 (`v2.17.0`) | 统一 TLS/HTTP/QUIC 与 Crypto 封全 | 批次 2 | `AWS-LC`+`llhttp`+`nghttp2`/`ngtcp2`/`nghttp3`、统一 `network_server`（含 UDS）、独立 `network_quic`、`crypto` 一次封全 |
| 阶段 3 (`v2.18.0`) | 高并发 MariaDB/DDL、压缩与基础补齐 | 批次 3 | `soci::connection_pool`+`database.schema`+`database-server`、`compression`（含 `brotli`/`zstd`）、`ofstd`/`uri`/`storage`/`logger`/`id_snowflake`（含 `Snowflake128`） |
| 阶段 4 (`v2.19.0`) | OFSBT 守护与系统层全面替换收口 | 批次 4 | `filesystem_ext` 私有 ACL/进阶句柄、`platform` 分片轮询 `SignalWatch`、独立 `@openfsn/ofsl-process` |
| 阶段 5 (`v2.19` 封印前纠偏) | 消除阻断性架构与拓扑问题 | 批次 4 收口 | A 去重/零信任、B1 异步 `SpawnRequest`、C1–C4 独立 runtime 包与防护、`mbedTLS`/`CivetWeb` 清理、AWS-LC 汇编固定、Linux TLS+MariaDB 门禁、红线 17 改名 |
| 阶段 6 (`v2.20` 立项) | 架构债务 RFC 化 | v2.20 立项 | 统一异步模型 RFC、契约与二进制解耦 RFC（含 `crypto_ext` 合并与 `ofstd` C5 元包）、`macOS arm64`/`linux-arm64` CI 与平台矩阵 RFC |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

1. **替换 `mbedTLS`/`CivetWeb` 引入底层迁移与跨平台编译风险**：以 `AWS-LC`+`llhttp`+`nghttp2`/`ngtcp2`/`nghttp3` 统一单事件循环服务端涉及 Windows MSVC/Linux CMake 衔接及现有 `network` 回归。缓解：P2.1 专项 RFC 先验证纯 CMake 静态构建与 `libcurl`/ALPN/UDS 回归，经红线 12 确认后单批次切齐，不留双 TLS 栈并行。
2. **ORM 开放 DDL 引入注入与越权风险**：若允许业务方传入自由 DDL 字符串将击穿小程序零信任模型。缓解：坚持结构化 DTO 声明表结构 + 独立高危权限 `database.schema`（默认拒绝）+ 白名单标识符与方言安全生成，零自由 DDL SQL 注入面。
3. **多批次演进演变为全仓长耗时构建**：缓解：开发期先完成全部代码与必要测试，**优先在 Windows 版本跑通**，辅以 `node scripts/ci/ofsl-ci.mjs --affected` 快检，确认无误后再统一编译 Linux/WASM 与执行全量 CI 和整槽固定槽封印。
4. **OFSBT 协议互操作与 Linux ELF 符号抢占风险**：静态 `AWS-LC` 与动态 `libmariadb.so -> OpenSSL 3.0` 同进程加载在 Linux ELF 下若未隐藏符号将触发双向符号抢占段错误。缓解：AWS-LC 全目标开 `C_VISIBILITY_PRESET hidden`，全仓 Linux `.so` 强制 `--version-script` + `-Wl,--exclude-libs,ALL` + `-Wl,-Bsymbolic`，并将同进程并发 TLS+MariaDB 列为 network N5 必过门禁；QUIC/TLS/ACL/MariaDB 均以 OFSBT 真实消费边界与安全负例作为验收向量。
5. **单元级二进制导致开源库与公共运行时重复膨胀（体积/CVE 面）**：H3 照搬到 Native 且按 40 KB 拆出 `crypto_ext`/`filesystem_ext` 放大重复链接，且 `ofsn_policy.cpp` 依赖 Botan 内部头。缓解：v2.19 按 C1–C4 拆独立 network runtime 包并加版本防护；v2.20 立项契约与二进制解耦 RFC（领域合并链接、`crypto_ext` 并回、`ofstd` 改元包 C5、运行时去 Botan 内部头、评估 `-fwasm-exceptions`、`bzip2`/`xz` 不默认链入 `compression`）。
6. **缺少统一异步与完成通知模型**：`network_*`/`process`/`database`/`platform` 依赖 `timeoutMs` 阻塞或轮询且各自起线程/`uv_loop`，含大量 `@ofsl.thread_safe false`。缓解：v2.19 将 `process.spawn` 改为 B1 异步结构化请求；v2.20 立项统一异步/完成通知模型 RFC。
7. **POSIX 系统层代码仅在 Linux 验证且缺跨平台 CI**：`process_posix.cpp` 强依赖 `__linux__`/`glibc 2.34+`、`filesystem_ext` ACL 依赖 Linux xattr，`@ofsl.target_support` 缺 macOS/移动端维度。缓解：v2.20 立项补 `macOS arm64`+`linux-arm64` CI 轨道、平台矩阵与最低平台基线。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/plan0010-frozen-slots-immutable: `2.10.1` 与 `2.15.0` 固定槽及已验收历史计划严格只读，后续演进全部走 add-only 或独立契约单元与单模块增量构建; bind=feature/v216-regexp-and-config,feature/v217-quic-tls-x509,feature/v218-database-pool-and-ddl,feature/v219-ofsbt-system-layer-parity
- policy/plan0010-rfc-and-oss-confirmations: `regexp`/`AWS-LC`/`llhttp`/`nghttp2`/`ngtcp2`/`nghttp3`/`brotli`/`zstd`/`network_quic`/`crypto` 一次封全/`database` DDL 与连接池/独立 `@openfsn/ofsl-process` 落地前必须先经对应 RFC 批准与红线 12 开发前及收口前弹窗确认，禁止绕开指定开源库自研; bind=feature/v216-regexp-and-config,feature/v217-quic-tls-x509,feature/v218-database-pool-and-ddl,feature/v219-ofsbt-system-layer-parity
- policy/plan0010-zero-trust-schema-and-exec: `database.schema` 表结构 DDL、独立 `@openfsn/ofsl-process` 子进程与私有文件 ACL 必须实行 P14 独立权限前置、结构化白名单与默认拒绝，严禁暴露自由 DDL SQL 或无白名单命令执行; bind=feature/v218-database-pool-and-ddl,feature/v219-ofsbt-system-layer-parity
- policy/plan0010-quic-rfc9000-compliance: `network_quic` 必须基于合规 RFC 9000/9001 开源引擎提供真实 TLS 1.3 握手、ALPN、地址验证、对端认证与反放大防护，严禁在裸 UDP 上手写简化协议冒充 QUIC; bind=feature/v217-quic-tls-x509
- policy/plan0010-oss-six-principles-and-domain-completeness: 选型严守六原则（对齐 TS/Node.js、复用既有库优先、依赖最少、主流知名、一库多用、Apache-2.0 兼容）与安全现代能力域一次性封全，严禁公开过时弱算法、危险绕过开关与库私有句柄; bind=feature/v216-regexp-and-config,feature/v217-quic-tls-x509,feature/v218-database-pool-and-ddl,feature/v219-ofsbt-system-layer-parity
- policy/plan0010-v219-pre-seal-and-v220-architecture-rfc: v2.19 封印前必须闭合 phase5 纠偏（A 去重与零信任边界、B1 异步结构化 `SpawnRequest`、C1–C4 `@openfsn/ofsl-network-runtime` 独立包与 ABI/构建 ID 防护、`mbedTLS`/`CivetWeb` 清理、AWS-LC 汇编固定、引用 network N5 的 Linux TLS+MariaDB 门禁与红线 17 去版本号命名），v2.20 架构重构须先经 phase6 对应 RFC 批准; bind=feature/v217-quic-tls-x509,feature/v218-database-pool-and-ddl,feature/v219-ofsbt-system-layer-parity
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/v216-regexp-and-config: partial: v2.16.0 交付 regexp（RFC-0039 + libregexp，解除 OFSC 7.3 阻塞）并将 config 晋升 activeProfiles; type=code; files=docs/_cross-module/plan/0010-ofsl-v2-16-to-v2-19-ofsc-ofsbt-roadmap-plan.md,docs/regexp/plan/0001-regexp-module-implementation-plan.md,docs/config/plan/0001-config-module-implementation-plan.md; tests=docs/_cross-module/plan/0010-ofsl-v2-16-to-v2-19-ofsc-ofsbt-roadmap-plan.md
- feature/v217-quic-tls-x509: partial: v2.17.0 交付 network_quic（RFC 9000/9001）、crypto Track B（Botan 3 X.509 与按需 secp256k1）及 network_tcp/server/http TLS 1.3 与 SPKI pinning; type=code; files=docs/_cross-module/plan/0010-ofsl-v2-16-to-v2-19-ofsc-ofsbt-roadmap-plan.md,docs/crypto/plan/0011-crypto-v2-13-botan-reuse-expansion-plan.md; tests=docs/_cross-module/plan/0010-ofsl-v2-16-to-v2-19-ofsc-ofsbt-roadmap-plan.md
- feature/v218-database-pool-and-ddl: partial: v2.18.0 交付 database soci::connection_pool MariaDB 高并发连接池、ofsl-database-server 正式化、database.schema 受管表结构增删改查 DDL 与 executeBatch 门控开启; type=code; files=docs/_cross-module/plan/0010-ofsl-v2-16-to-v2-19-ofsc-ofsbt-roadmap-plan.md,docs/database/spec/0002-database-soci-orm-api.md; tests=docs/_cross-module/plan/0010-ofsl-v2-16-to-v2-19-ofsc-ofsbt-roadmap-plan.md
- feature/v219-ofsbt-system-layer-parity: partial: v2.19.0 交付 process_exec（RFC-0045）、network_server 本地 UDS/Named Pipe 监听、platform 优雅关机信号、filesystem 私有文件 ACL 校验、Snowflake128 及按需 archive/RFC-0049; type=code; files=docs/_cross-module/plan/0010-ofsl-v2-16-to-v2-19-ofsc-ofsbt-roadmap-plan.md; tests=docs/_cross-module/plan/0010-ofsl-v2-16-to-v2-19-ofsc-ofsbt-roadmap-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/plan0010-v219-triplatform-ready: pass: 2.19.0 P1-P5 纠偏与独审 PASS，Win/WASM/WSL 编测+0泄漏+TLS/OpenSSL并发(2/2)+ASan/UBSan通过(macOS暂缓/非D05签认，WSL缺libmariadb/setfacl，缺playwright@1.62.1，待CI/D05补验封印); covers=policy/plan0010-frozen-slots-immutable,policy/plan0010-rfc-and-oss-confirmations,policy/plan0010-zero-trust-schema-and-exec,policy/plan0010-quic-rfc9000-compliance,policy/plan0010-oss-six-principles-and-domain-completeness,policy/plan0010-v219-pre-seal-and-v220-architecture-rfc; reviewed=OFSL-engineer+独立安全审查; datetime=2026-12-19T13:35:00+08:00
- test/plan0010-architecture-audit: pending: 独立架构审计完成，检出 process 零信任与 spawn 偏离、network runtime 多包复制及缺版本防护、mbedTLS/CivetWeb 未清理净、AWS-LC 静默切换 ASM、缺 Linux TLS+MariaDB 并发门禁、源码版本号命名（已同步 phase5），并立项 phase6 v2.20 三项架构 RFC，待 phase5 纠偏完成后复审; covers=policy/plan0010-frozen-slots-immutable,policy/plan0010-rfc-and-oss-confirmations,policy/plan0010-zero-trust-schema-and-exec,policy/plan0010-quic-rfc9000-compliance,policy/plan0010-oss-six-principles-and-domain-completeness,policy/plan0010-v219-pre-seal-and-v220-architecture-rfc; reviewed=独立架构审计; datetime=2026-12-18T10:15:00+08:00
- test/plan0010-v021-locked: pending: P0.1 已完成（dist/{web,windows-x64,linux-x64}/2.15.0/ 31/28/28 包基于 f406d4099 封印并通过 SHA-256 核验，2.10.1 完好）；已完成全 14 模块摸底并锁定 v2.16–v2.19 开源库选型、拆包边界与六原则/一次性封全约束，待按批次审批 RFC 与红线 12 确认后实施; covers=policy/plan0010-frozen-slots-immutable,policy/plan0010-rfc-and-oss-confirmations,policy/plan0010-zero-trust-schema-and-exec,policy/plan0010-quic-rfc9000-compliance,policy/plan0010-oss-six-principles-and-domain-completeness; reviewed=OFSL-engineer; datetime=2026-12-16T10:33:00+08:00
- test/plan0010-roadmap-draft: pending: 已基于 OpenFSN-OFSBT 系统层只读盘点与 OFSC 7.3 需求完成 v2.16–v2.19 增量总计划起草，待 v2.15.0 三端正式固定槽交付后按各批次 RFC 审批与红线 12 确认推进; covers=policy/plan0010-frozen-slots-immutable,policy/plan0010-rfc-and-oss-confirmations,policy/plan0010-zero-trust-schema-and-exec,policy/plan0010-quic-rfc9000-compliance; reviewed=OFSL-engineer; datetime=2026-12-16T03:32:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

已完成 2.19.0 phase1-5 实施、独审复审 PASS、全量 CI（43/43）、浏览器 OPFS E2E（9/9）与三端固定槽封印（f9a80cc72）；phase6 v2.20 RFC 待立项。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

在正式 CI/D05 环境补验真实 libmariadb.so Linux 链接；推进 phase6 v2.20 三项架构 RFC 立项。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

P0.1 与 P1-P5 全部完成并经独审复审 PASS；dist/{web,windows-x64,linux-x64}/2.19.0/（37/35/35 包，基线 f9a80cc72）已完成正式固定槽封印与 100% SHA-256 回读（冻结槽 2.10.1/2.15.0 与 third_party/ 零改动，network-runtime 唯一原生二进制且 0 泄漏）；Playwright 1.62.1 已就位于 <playwright-root>/windows-x64/1.62.1，npm run ci:fast（27/27）、npm run ci（43/43）及官方多浏览器 OPFS E2E（9/9）全部 100% 通过；客观边界：WSL 缺 libmariadb/libssl-dev/setfacl，macOS 暂缓且非 D05 签认；phase6 v2.20 RFC 待立项。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.5.1 | 2026-12-20 | 补齐 <playwright-root>/windows-x64/1.62.1 并同步 OPFS 浏览器测试夹具，完整跑通 npm run ci:fast（27/27）、npm run ci（43/43）与官方多浏览器 OPFS E2E（9/9），更新 currentStatus。
- 0.5.0 | 2026-12-19 | 补录 dist/{web,windows-x64,linux-x64}/2.19.0/（37/35/35 包，基线 f9a80cc72）三端固定槽封印回读与 FULL_STAGES 非 Playwright 15/15 通过证据，同步 currentStatus。
- 0.4.0 | 2026-12-19 | 升至 2.19.0，勾选 phase1-5 全部实施与纠偏项（保持 phase6 未勾选），新增 test/plan0010-v219-triplatform-ready 验收记录与客观边界注记，同步 currentStatus。
- 0.3.1 | 2026-12-18 | 恢复 `scopeBoundary` 原约束句与修正 `RFC-0044 未起草`，对齐 P4.1 为 `filesystem_ext`，补充 P5.1/P5.2 门禁与用例验收条件，将 Linux TLS+MariaDB 门禁收束为引用 network plan 0012 N5，在 phase6 增补 `AWS-LC`/`Botan` X.509 权威边界与交叉测试及 `bzip2`/`xz` 不默认链入 `compression` 议题，并统一空行风格。
- 0.3.0 | 2026-12-18 | 依独立架构审计与维护者决策增补 phase5（v2.19 封印前架构纠偏）与 phase6（v2.20 架构 RFC 立项），同步 RFC-0039/0045/0050/0051/0052 accepted 状态与阶段提交事实，增补第 5–7 项架构风险与 `test/plan0010-architecture-audit` 审计记录。
- 0.2.2 | 2026-12-16 | 按跨文档审计 P1-2 收敛 v2.15.0 边界表述为三端正式组件固定槽，补齐 macOS 暂缓与非 D05/legacy 5 模块 check:release 签认限定。
- 0.2.1 | 2026-12-16 | 按独立审计闭环同步 overview/scopeBoundary、timeline、risks、structuredRules（去空行并补全库清单）与 acceptanceRecords（新增 v0.2.1 记录覆盖全部 5 条 policy 并注明 featureList 模板锁边界）。
- 0.2.0 | 2026-12-16 | 勾选 P0.1（v2.15.0 三端正式固定槽封印完成）；落盘全 14 模块深度摸底与维护者全部拍板定案（AWS-LC+llhttp+nghttp2/ngtcp2/nghttp3 替换 mbedTLS/CivetWeb、brotli+zstd、唯一统一 network_server、独立 network_quic/process、database.schema+透明连接池、crypto 含国密/PQC/X.509 一次封全及六条开源选型硬规则）。
- 0.1.0 | 2026-12-16 | 初版：基于 OpenFSN-OFSBT 系统层盘点与 OFSC 7.3 需求，建立 OFSL v2.16–v2.19 增量总计划（QUIC/TLS/X.509、MariaDB 连接池与受管 DDL、regexp/config、process_exec/UDS/私有文件 ACL/Snowflake128）。
