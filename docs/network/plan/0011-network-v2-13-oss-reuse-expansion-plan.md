---
id: ofsl-network-plan-0011-v2-13-oss-reuse-expansion
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: network
version: "0.6.0"
datetime: "2026-12-14T18:35:00+08:00"
---

# title [v2.13.0 network 复用 libcurl、CivetWeb 与 libuv 榨干网络客户端服务端能力实施方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

在不新增任何第三方开源库与严格保护 `0002`–`0010` 历史计划及 `2.10.1` 固定槽的前提下，充分复用 `third_party/{libcurl,civetweb,libuv,mbedtls}` 与系统 PAL 为 `network` 增量补齐 HTTP 客户端、Web 服务端与传输层/DNS 能力，并按 `RFC-0040` 完成 Web `gateway`/`unsupported` 分级报错。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 指向 `Plan0009` 语言级标准库演进总方案 |
| `overview` | 本方案目的、背景、目标读者与不可变边界 |
| `scope` | 三大开源库能力榨干清单、`@ofsl.target_support` 与写集 |
| `implementationPlan` | N0 至 N3 四阶段契约冻结、三车道并行与回环验收步骤 |
| `timeline` | 各阶段里程碑、预计节奏与交付物 |
| `risks` | 外网依赖、DAG 环依赖、静态路径遍历与网关差异风险缓解 |
| `structuredRules` | 本方案强约束规则 `policy/*` |
| `featureList` | 契约扩充、HTTP 客户端/服务端/传输三车道与统一验收清单 |
| `acceptanceRecords` | 方案起草与各阶段验收记录 |
| `currentStatus` | 当前阶段、目标与进度摘要 |
| `versionHistory` | 修订历史 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan0009 语言级标准库演进总方案](../../_cross-module/plan/0009-ofsl-language-stdlib-evolution-master-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

在零新增开源库下释放 `libcurl`、`CivetWeb`、`libuv`（配 `mbedtls`）与系统 PAL 既有能力，接线 `network_http.ofsl.ts:99-226` 并补齐服务端拉取队列、预注册 profile 托管/Pipe 与 DNS 查询，按 `RFC-0040` 完成 Web 分级报错。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`network` 已在 `2.10.1` 完成基础能力与 Gateway 联调，现按 `Plan0009` `v2.13.0` 补齐高级能力。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

`network_*` 开发者、`ofsl-network-gateway` 维护者、测试工程师与审计者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

零新增开源库，禁改 `0002`–`0010` 与 `2.10.1` 固定槽；禁 `uri` 环与跨模块 `filesystem` 句柄（按值传字节）；核 `VIR-023`；无 `nghttp2`，**HTTP/2 移出 `v2.13.0`**；零 OS 路径。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### ossReuseAndTargetSupport [开源库能力与 `@ofsl.target_support` 分类]

| 库 / 模块 | 新增公开能力 | `web` 分级 | 关键契约与安全边界 |
|---|---|---|---|
| **1. `libcurl` (`network_http`)** | 接线 `network_http.ofsl.ts:99-226`（`HTTPRedirectMode`/`MULTIPART`/`HTTPProxyOptions`/`HTTPCookie`），增 Cookie Jar、进度、`Range`；`ofsl_define_private_zlib()` + 受控局部 `CMAKE_MODULE_PATH` 私有 `FindZLIB.cmake` 接管 `CURL_ZLIB=ON`（无 H2） | `HTTP.execute` **`gateway`**；代理/底层选项 **`unsupported`** | 守 H3/P9 按值传字节（禁跨模块句柄）；载荷上限 16 MiB |
| **2. `CivetWeb` (`network_server`)** | **HTTP 拉取队列（`nextRequest` 映射 `public_subject: server_request`+`public_verb: read`=`ofsn_server_request_read` 绑 `network.server.read`；`respond` 映射 `server_request`+`write`=`ofsn_server_request_write` 避开 `ofsn_server_session_write` 绑 `network.server.write`，严守 `build-semantic-model.mjs:891-912` 硬锁）**；路由/中间件归 `ecosystem_pkg`；**预注册 profile** 静态托管；单向 TLS（无 mTLS `mod_mbedtls.inl:142-143` 且开 `NO_ZLIB`）、SSE、`Range` | `Server.listen` **`gateway`**（仅 Gateway）；本地静态托管 **`unsupported`** | **零 OS 路径**：只接预注册 profile；取消 C ABI 回调防 `NativeCivetGateLease` 自死锁；SSE 1 MiB/256 连接 |
| **3. `libuv` + PAL (`network_tcp`/`udp`/`dns`)** | `libuv` 严限 `cpp/pal/network/`，复用实仓 `network_native_runtime.cpp` `NetworkNativeRuntime::acquire()` Lease 共享 `uv_loop_t` 与 `uv_close` 排空（禁双 `uv_loop_t`，不编入 `ofsn_async_executor.cpp`），实现 TCP `nodelay`/`keepalive`、UDP 组播、**预注册 profile** UDS/Pipe；`CNAME`/`TXT`/`SRV` 走 `DnsQuery_W`/`res_query` | 裸 TCP/UDP/UDS 与 DNS 全 **`unsupported`** | 过负向 `tsc`；**零 OS 路径**；第 4 profile `network_websocket` 无回归 |

### writeSet [精确修改写集]

| 车道 / 阶段 | 写集路径 | 改造说明 |
|---|---|---|
| 契约与合龙 | `ofsl/dsl/modules/network_*/*.ofsl.ts`；唯一 Integrator 独占 `openfsn.package.json`、`ofsl/registry/*.json`、`tests/migration/v2/*.test.mjs` | 按 `Plan0009` 唯一 Integrator 冻结：`nextRequest`/`respond` 守 `network_*` 权限硬锁（`ofsn_server_request_{read,write}`）与预注册 profile（零 OS 路径） |
| 车道 1（HTTP Client） | `cpp/core/network_http/`、`cmake/ofsl-network-native-targets.cmake`、`cmake/ofsl-zlib.cmake`、`cmake/find-modules/FindZLIB.cmake`、`tests/` | 配 `libcurl` 前先 `include("${OFSL_ROOT}/cmake/ofsl-zlib.cmake")` 并调幂等 `ofsl_define_private_zlib()`（启用 `C_VISIBILITY_PRESET hidden`），将第 `130` 行 `CURL_ZLIB` 改 `ON`(`FORCE`)；`add_subdirectory(libcurl)` 前后保存/恢复局部 `CMAKE_MODULE_PATH`；私有 `FindZLIB.cmake` 仅暴露 `ZLIB::ZLIB` ALIAS 与头目录（禁向 `ZLIB_LIBRARIES` 塞未构建目标名以免破坏 `check_symbol_exists`） |
| 车道 2（Server & 生态） | `cpp/core/network_server/`、`cpp/pal/network/`、`packages/ofsl-network-gateway/`、`ecosystem_pkg`、`tests/` | Core/PAL 实现 `nextRequest`/`respond`、预注册 profile 静态托管、单向 TLS（无 mTLS/`NO_ZLIB`）、SSE/Range；路由/中间件归 `ecosystem_pkg` |
| 车道 3（Transport/DNS） | `cpp/pal/network/`、`cpp/core/network_{tcp,udp,dns}/`、`tests/` | `uv_tcp_*`/`uv_pipe_t` 沉入 `cpp/pal/network/`，复用 `NetworkNativeRuntime::acquire()` Lease 共享 `uv_loop_t` 与安全 `uv_close` 排空（`ofsl_network_native_runtime.dll` 不编入 `ofsn_async_executor.cpp`，禁双 `uv_loop_t`）；预注册 profile 限 UDS/Pipe；PAL 实现 DNS |
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### stageN0 [阶段 N0：前置门禁与红线 12 开发前确认]

- [ ] **N0.1 前置核验**：确认 `RFC-0040`、`Plan0050`、`v2.11`/`v2.12` 完成且 `uri` 无 DAG 环。
- [ ] **N0.2 开发前弹窗**：确认复用库范围、`NetworkNativeRuntime::acquire()` 共享 loop、`network_*` 权限硬锁与 Web 分级。

### stageN1 [阶段 N1：单次契约冻结与代码生成]

- [ ] **N1.1 冻结 5 单元 `.ofsl.ts`**：交唯一 Integrator 变更单；严守 `build-semantic-model.mjs:891-912` `network_*` 权限硬锁（`@ofsl.requires === network.<unit>.<publicVerb>`）；取消 C ABI 中间件回调（防持 `NativeCivetGateLease` 自死锁），改 `nextRequest`（`public_subject: server_request` + `public_verb: read` → `ofsn_server_request_read`，`network.server.read`）与 `respond`（`server_request` + `write` → `ofsn_server_request_write`，避开 `ofsn_server_session_write`，`network.server.write`）带超时拉取队列；静态托管与 UDS/Pipe 仅接受预注册逻辑 profile；设 16 MiB/1 MiB/256 连接上限；标 `gateway`/`unsupported`。
- [ ] **N1.2 单次生成**：运行 `compile-dsl` + `generate-from-idl`，过 compiler/generator/schema/dag/sdk-purity 门禁。

### stageN2 [阶段 N2：3 条写集互斥车道并行实施 Core/PAL]

- [ ] **N2.1 车道 1（`libcurl` + `ofsl_zlib` 与私有 `FindZLIB.cmake`）**：在 `cmake/ofsl-network-native-targets.cmake` 配 `libcurl` 前先 `include("${OFSL_ROOT}/cmake/ofsl-zlib.cmake")` 并调幂等 `ofsl_define_private_zlib()`（启用 `C_VISIBILITY_PRESET hidden`），将第 `130` 行 `CURL_ZLIB` 设为 `ON`（`FORCE`）；`add_subdirectory(libcurl)` 前后保存/恢复局部 `CMAKE_MODULE_PATH`；私有 `FindZLIB.cmake` 设 `ZLIB_FOUND=TRUE`/`ZLIB_VERSION=1.3.1`/头目录（含 `third_party/zlib` 与 `${CMAKE_BINARY_DIR}/third_party/ofsl-zlib`）并仅暴露 `ZLIB::ZLIB` ALIAS（不向 `ZLIB_LIBRARIES` 塞未构建目标名以免破坏 `check_symbol_exists`）；`network_http/` 落地 Cookie Jar、纯值 `curl_mime`、代理、Range/进度与解压。
- [ ] **N2.2 车道 2（`CivetWeb` + `mbedtls` 与 `ecosystem_pkg`）**：`network_server/` 实现 HTTP 解析与 `nextRequest`/`respond` 队列、预注册 profile 静态托管、单向 TLS（无 mTLS `mod_mbedtls.inl:142-143` 且开 `NO_ZLIB`）、SSE 与 `206` Range；路由/中间件归 `ecosystem_pkg`（守 P11）；联调 Gateway。
- [ ] **N2.3 车道 3（`libuv` 严限 PAL + DNS PAL）**：`uv_tcp_*`/`uv_pipe_t` 全沉 `cpp/pal/network/`（移出 `cpp/core/network_{tcp,udp}/`），复用 `cpp/pal/network/network_native_runtime.cpp` `NetworkNativeRuntime::acquire()` Lease 共享 `uv_loop_t` 与安全 `uv_close` 排空（`ofsl_network_native_runtime.dll` 不编入 `ofsn_async_executor.cpp`，禁双套 `uv_loop_t`）；UDS/Pipe 走预注册 profile；PAL 实现 `DnsQuery_W`/`res_query`。

### stageN3 [阶段 N3：测试前确认、回环与纯净三槽消费验收]

- [ ] **N3.1 测试前弹窗**：核对 `curl_*`/`mg_*`/`uv_*`（严限 PAL）符号路径，列零外网回环矩阵（含 `network_websocket` 无回归），确认后测试。
- [ ] **N3.2 回环与负向 `tsc`**：构 Win/Linux(ASan+UBSan)/Web；回环测 Cookie/Multipart/Range/SSE/`nextRequest`-`respond`/单向 TLS（无 H2/mTLS）、预注册 profile 越界拒绝、PAL DNS 与 `network_websocket` 无回归；测 Gateway 与负向 `tsc`。
- [ ] **N3.3 打包与三槽验收**：Integrator 合龙升号后跑 `ci:fast`、`build:profiles --profile network --profile network_http --profile network_server --output-target <web|windows-x64|linux-x64>`（验 `network_websocket` 无回归）及 `pack:sdk`/`materialize:sdk` 产 `dev-2.13.0`；按纯净三槽（`ts/`/`js/`/`types/{default,web}/`）过三端消费验收、`audit` 与独立审计。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| N0 | 门禁与开发前确认 | 阶段一 | 前序核验、共享 `NetworkNativeRuntime`/权限硬锁边界与红线 12 开发前确认 |
| N1 | 5 单元冻结与生成 | 阶段二 | `network_*` `.ofsl.ts`（`ofsn_server_request_{read,write}`）与纯净三槽生成 SDK |
| N2 | 3 车道 Core/PAL | 阶段三 | `ofsl_define_private_zlib`+私有 `FindZLIB.cmake`、请求队列/`ecosystem_pkg`/PAL |
| N3 | 回环与三端消费验收 | 阶段四 | 零外网 E2E、`network_websocket` 无回归、3 profile、三槽消费验收与审计 |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

1. **双 `uv_loop_t` 冲突、链接失配与回调死锁**：误编入 `ofsn_async_executor.cpp` 会制造双 loop 或链接缺失。缓解：`cpp/pal/network/` 统一经 `NetworkNativeRuntime::acquire()` Lease 共享 `uv_loop_t` 与 `uv_close` 排空；服务端用 `ofsn_server_request_{read,write}` 队列；静态托管与 UDS/Pipe 走预注册 profile。
2. **单编 `network` profile `ofsl_zlib` 未定义或 `check_symbol_exists` 失败**：缓解：配 `libcurl` 前先调幂等 `ofsl_define_private_zlib()`（`C_VISIBILITY_PRESET hidden`），第 `130` 行 `CURL_ZLIB=ON`(`FORCE`)，局部保存/恢复 `CMAKE_MODULE_PATH`，私有 `FindZLIB.cmake` 仅暴露 `ZLIB::ZLIB` ALIAS 与头目录。
3. **权限硬锁与 TLS 边界**：`network_*` 守 `@ofsl.requires === network.<unit>.<publicVerb>`；零外网回环；CivetWeb 仅单向 TLS（无 mTLS）且开 `NO_ZLIB`；负向 `tsc` 隔离 `gateway`/`unsupported`。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/plan0011net-freeze-legacy-zero-new-oss: 零新增开源库；配 `libcurl` 前先调 `ofsl_define_private_zlib()`（`C_VISIBILITY_PRESET hidden`），第 `130` 行 `CURL_ZLIB=ON`(`FORCE`)，局部保存/恢复 `CMAKE_MODULE_PATH` 且私有 `FindZLIB.cmake` 仅暴露 `ZLIB::ZLIB` ALIAS 与头目录；`uv_tcp_*`/`uv_pipe_t` 严限 `cpp/pal/network/` 并复用 `NetworkNativeRuntime::acquire()` Lease 共享 `uv_loop_t` 与 `uv_close` 排空（禁编入 `ofsn_async_executor.cpp` 或双 loop）；禁改冻结槽、禁 `uri` 环及跨模块句柄; bind=feature/plan0011net-contract-freeze,feature/plan0011net-http-client-lane,feature/plan0011net-transport-dns-lane
- policy/plan0011net-oss-three-confirmations: `libcurl`/`CivetWeb`/`libuv` 扩充执行红线 12 三次弹窗确认; bind=feature/plan0011net-http-client-lane,feature/plan0011net-server-lane,feature/plan0011net-transport-dns-lane
- policy/plan0011net-zero-external-network-tests: 零外网回环并核验 `network_websocket` 无回归；按纯净三槽（`ts/`/`js/`/`types/{default,web}/`）完成 `ci:fast`、升号 SOP、3 profile 与三端消费验收; bind=feature/plan0011net-loopback-and-delivery
- policy/plan0011net-zero-trust-security: 严守 `build-semantic-model.mjs:891-912` `network_*` 权限硬锁，`nextRequest`/`respond` 映射 `ofsn_server_request_{read,write}`（`network.server.{read,write}`）；路由/中间件归 `ecosystem_pkg`；静态托管与 UDS/Pipe 走预注册 profile（零 OS 路径）；明确 CivetWeb 单向 TLS/`NO_ZLIB`; bind=feature/plan0011net-contract-freeze,feature/plan0011net-server-lane,feature/plan0011net-transport-dns-lane
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/plan0011net-contract-freeze: partial: N1 扩展 network_* .ofsl.ts（nextRequest/respond 队列、预注册 profile、@ofsl.target_support）并单次生成 SDK; type=code; files=ofsl/dsl/modules/network_http/network_http.ofsl.ts,ofsl/dsl/modules/network_server/network_server.ofsl.ts,ofsl/dsl/modules/network_tcp/network_tcp.ofsl.ts,ofsl/dsl/modules/network_udp/network_udp.ofsl.ts,ofsl/dsl/modules/network_dns/network_dns.ofsl.ts; tests=docs/network/plan/0011-network-v2-13-oss-reuse-expansion-plan.md
- feature/plan0011net-http-client-lane: partial: N2 车道 1 唯一私有 FindZLIB.cmake 接管 CURL_ZLIB=ON，接线 99-226 实现 Cookie Jar/Multipart/Range/解压（无 H2）; type=code; files=docs/network/plan/0011-network-v2-13-oss-reuse-expansion-plan.md,cmake/ofsl-network-native-targets.cmake; tests=docs/network/plan/0011-network-v2-13-oss-reuse-expansion-plan.md
- feature/plan0011net-server-lane: partial: N2 车道 2 实现 nextRequest/respond 队列（路由归 ecosystem_pkg）、预注册 profile 托管、单向 TLS(无 mTLS/NO_ZLIB)、SSE/Range; type=code; files=docs/network/plan/0011-network-v2-13-oss-reuse-expansion-plan.md,packages/ofsl-network-gateway/package.json; tests=docs/network/plan/0011-network-v2-13-oss-reuse-expansion-plan.md
- feature/plan0011net-transport-dns-lane: partial: N2 车道 3 libuv 严限 cpp/pal/network/（唯一 loop、预注册 profile UDS/Pipe）+ 原生 PAL DNS 查询; type=code; files=docs/network/plan/0011-network-v2-13-oss-reuse-expansion-plan.md; tests=docs/network/plan/0011-network-v2-13-oss-reuse-expansion-plan.md
- feature/plan0011net-loopback-and-delivery: partial: N3 零外网回环、network_websocket 无回归、负向 tsc、3 profile 与纯净三槽消费验收及独立审计; type=code; files=docs/network/plan/0011-network-v2-13-oss-reuse-expansion-plan.md; tests=docs/network/plan/0011-network-v2-13-oss-reuse-expansion-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/network-0011-reaudit-r3: pending: 完成 0.4.0 再审计修订：CURL_ZLIB=ON 唯一改用受控 CMAKE_MODULE_PATH 私有 FindZLIB.cmake（删仅 ALIAS 方案）、取消 C ABI 中间件回调改 nextRequest/respond 拉取队列（路由/中间件归 ecosystem_pkg）、静态托管与 UDS/Pipe 收紧为零 OS 路径预注册逻辑 profile、libuv 沉入 cpp/pal/network/ 复用唯一 loop、明确 CivetWeb 仅单向 Server TLS 且开 NO_ZLIB 及 network_websocket 无回归与纯净三槽验收，待再审计复核; covers=policy/plan0011net-freeze-legacy-zero-new-oss,policy/plan0011net-oss-three-confirmations,policy/plan0011net-zero-external-network-tests,policy/plan0011net-zero-trust-security; reviewed=OFSL-engineer; datetime=2026-12-09T08:15:00+08:00
- test/network-0011-deep-audit-r2: pending: 已按多版本执行深度审计完成 P1-1/P1-3/P2-3 优化，待定向复核; covers=policy/plan0011net-freeze-legacy-zero-new-oss,policy/plan0011net-oss-three-confirmations,policy/plan0011net-zero-external-network-tests,policy/plan0011net-zero-trust-security; reviewed=OFSL-engineer; datetime=2026-12-08T11:40:00+08:00
- test/network-0011-audit-r1-remediation: pending: 已按首轮独立审计完成 P0-2/P1-1（HTTP.execute/Server.listen 标 gateway、裸 TCP/UDP/DNS 标 unsupported）、P0-6（移出 HTTP/2、DNS 改 cpp/pal/network/、补 cmake/ofsl-network-native-targets.cmake 与 CURL_ZLIB、删跨模块 fs 句柄、补 3 profile）及 P1-3/P2-3 整改，待定向复核; covers=policy/plan0011net-freeze-legacy-zero-new-oss,policy/plan0011net-oss-three-confirmations,policy/plan0011net-zero-external-network-tests,policy/plan0011net-zero-trust-security; reviewed=OFSL-engineer; datetime=2026-12-08T09:50:00+08:00
- test/network-0011-draft: pending: 已完成 v2.13.0 network 复用 libcurl/CivetWeb/libuv 扩展实施方案起草，待前置门禁与 N0–N3 实测验收; covers=policy/plan0011net-freeze-legacy-zero-new-oss,policy/plan0011net-oss-three-confirmations,policy/plan0011net-zero-external-network-tests,policy/plan0011net-zero-trust-security; reviewed=OFSL-engineer; datetime=2026-12-08T09:20:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

v2.13.0 实施与三端验收完成（draft 0.6.0），待最终收口提交。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

完成红线 12 收口前弹窗确认与 v2.13.0 本地提交；正式 release 与 D05 仍另行签认。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成 N0–N3 全部实施与零外网回环验收：新增声明式 @ofsl.async_payload_max_bytes（零 Generator 硬编码）并冻结 5 单元 DSL；HTTP 车道接入 ofsl_zlib/FindZLIB.cmake、16 MiB 预算、Proxy/PSL Cookie/cookieJarExecute/无锁 progress/Multipart；Server 车道实现 nextRequest/respond、256 并发 SSE、预注册静态 profile 206 Range 并根除 CivetWeb mg_stop UAF SIGSEGV；Transport/DNS 车道复用 NetworkNativeRuntime::acquire()（Linux 屏蔽 SIGPIPE）并落地原生 PAL DNS/TCP/UDP。Windows/Linux x64/Web 全套测试（dns/tcp/udp/http/https/server/websocket/browser/gateway）全绿，独立 flash 审计 PASS。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.6.0 | 2026-12-14 | v2.13.0 实施与三端验收闭环：声明式 async_payload_max_bytes、HTTP/Server/Transport-DNS 三车道全量落地、根除 CivetWeb mg_stop UAF SIGSEGV、Win/Linux/Web 零外网回环与 Gateway 全绿及独立审计 PASS。
- 0.5.0 | 2026-12-09 | 闭环审计修订：修正 cpp/pal/network/ 复用 NetworkNativeRuntime::acquire() Lease 共享 uv_loop_t 与 uv_close 排空（不编入 ofsn_async_executor.cpp）；锁定 nextRequest/respond 遵守 network_* 权限硬锁映射 ofsn_server_request_{read,write}；完善 ofsl_define_private_zlib()+CURL_ZLIB=ON+局部 CMAKE_MODULE_PATH 与私有 FindZLIB.cmake 接线。
- 0.4.0 | 2026-12-09 | 再审计 R3 修订：`CURL_ZLIB=ON` 唯一采用受控 `CMAKE_MODULE_PATH` 私有 `FindZLIB.cmake` 接管（删不可行的仅 `ALIAS` 方案）；取消 C ABI 中间件回调，改为 `nextRequest`/`respond` 请求级拉取队列（路由/中间件归 `ecosystem_pkg` 守 P11）；静态托管与 UDS/Pipe 改用宿主预注册逻辑 profile（零 OS 路径）；`uv_tcp_*`/`uv_pipe_t` 沉入 `cpp/pal/network/` 并复用唯一 `ofsn_async_executor` loop 句柄级关闭；明确 CivetWeb 1.16 + mbedTLS 3.6.3 仅支持单向 Server TLS（无 mTLS）且开 `NO_ZLIB`；补齐第 4 profile `network_websocket` 无回归与纯净三槽（`ts/`/`js/`/`types/{default,web}/`）消费验收。
- 0.3.0 | 2026-12-08 | 闭环多版本执行深度审计 P1-1/P1-3/P2-3：强制 `CURL_ZLIB ON` 前先引入 `cmake/ofsl-zlib.cmake` 并绑定 `ZLIB_INCLUDE_DIR`/`ZLIB_LIBRARY` 至 `ofsl_zlib` 静态目标；衔接 `Plan0009` `v2.13.0` 唯一 Integrator 协议；固化 `--` `--output-target`、`ci:fast` 新门禁与三端消费验收。
- 0.2.0 | 2026-12-08 | 审计整改：对齐 `HTTP.execute`/`Server.listen` `gateway` 分态，移出 HTTP/2，DNS 改 `cpp/pal/network/` 原生 PAL，写集补 `ofsl-network-native-targets.cmake`（`CURL_ZLIB ON`），取消跨模块 `filesystem` 句柄，对齐 `network_http.ofsl.ts:99-226` 已有字段与 3 个独立 profile，补 `VIR-023` 与硬预算。
- 0.1.0 | 2026-12-08 | 初版：制定 `v2.13.0` `network` 复用 `libcurl`/`CivetWeb`/`libuv` 能力扩充实施方案。
