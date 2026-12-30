---
id: ofsl-network-v2-5-server-gateway-plan
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: network
version: "1.5"
datetime: "2026-09-01T07:43:35+08:00"
---

# title [network V2.5 Server 与 Standard Web Gateway 交付方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

目标版本 `2.5.0`；本卡交付 placement-aware TCP/HTTP/WebSocket server unit 和受控 Gateway，公共 API 在所有平台相同且实际位置可观察。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 前置与已接受决策 |
| `overview` | 目标、范围、非目标 |
| `scope` | 独占路径和外部边界 |
| `publicApi` | server resource、frame 与 Gateway 运维 API |
| `securityModel` | Gateway Zero Trust 门禁 |
| `commandProfile` | 固定开发、测试、消费与回执命令 |
| `implementationPlan` | 开发测试验收集成闭环 |
| `timeline` | Gate 与 receipt |
| `risks` | 风险和暂停条件 |
| `featureList` | 功能清单 |
| `structuredRules` | 约束规则 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本历史 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[network V2 并行交付总控方案](0001-network-provider-full-capability-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

用一个明确的 listener/session/frame 模型统一 TCP listener、HTTP(S) server 和 WebSocket server，同时用 placement 表达本地或远端 Gateway。Gateway 是 Provider 基础设施，不是开放代理，也不承载业务协议。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

RFC 已要求 server package 同时支持 TCP listener、HTTP(S)/WebSocket server/session，并在 Standard Web 中通过远端 Gateway 补齐。为遵守单 contract unit/单 owner 且避免三套平台 API，本卡采用一个简洁公开 façade `Server.listen` 和 tagged `NetworkServerFrame`；协议差异由类型明确表达，不由隐藏 overload 或平台分支表达。Gateway 不是第二个公开 `WebGateway` SDK。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

独占 N-SERVER 功能 Lane、server/Gateway 开发者、安全审查者与部署/包验收者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

**前置**：实施前必须从 `0002-network-v2-1-shared-contract-provider-plan.md` readback `API_FREEZE_GREEN` 与 `NETWORK_FOUNDATION_GREEN`。

**交付**：TCP/HTTP(S)/WebSocket listener/session、`local|gateway|auto`、actual placement/provider/endpoint、CivetWeb local Provider、Gateway transport、独立鉴权/策略、active SDK、server 包、Gateway 基础设施包和真实 consumers。

**非目标**：业务路由框架、模板引擎、反向代理、负载均衡、用户数据库、任意目标代理、证书签发、业务认证、HTTP client/WebSocket client 重实现、production 部署或公网开放。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### exclusiveWriteSet [独占写集]

`ofsl/dsl/modules/network_server/**`、生成的 `cpp/c_api/ofsn_network_server.h`、手写 `cpp/core/network_server/**`、`cpp/pal/network/{native,browser,gateway}/server/**`、本 worktree 由 canonical command 生成的 `dist/{cpp,cpp_sdk,ts,wasm}/network_server/**` 与本版本 `dist/_artifacts/**`、Gateway 基础设施源码 `packages/ofsl-network-gateway/**`、`tests/modules/network/server-gateway.test.mjs`、`tests/modules/network/vectors/server-gateway/**`、`examples/network-v2/packages/@openfsn/ofsl-network-server/**`、`scripts/examples/network-v2/run-server-gateway-consumers.mjs`、`reports/network/2.5.0/**`、`temp/network-v2/lane-e/**`、`build/network-v2/lane-e/**` 和本计划状态。禁止手改 `dist/**` 或创建手写 `packages/ofsl-network-server` SDK 真源；Gateway 是基础设施源码，不是 public SDK。

### prohibitedWriteSet [禁止写集]

本卡必须在 N-SERVER 独立 Git worktree/branch 中执行。禁止修改 registry/schema/generic tooling、根 `package.json`/lockfile、共享 Provider 基座/公共类型、client unit、历史 V2 candidate、冻结 target、其他模块和 Junction/link 目标；禁止与其他 Lane 共用 temp/build。Gateway consumer credential 只能由测试 fixture 注入，绝不写入 git/log/artifact。

## publicApi [公开 API]

### serverFacadeResource [Server façade/resource]

完整 owner/subject/verb/signature/error/permission/lifecycle 以 [`network V2 公共 API 与并行开发契约`](../spec/0001-network-v2-api-contract.md) 为唯一 SSOT；下表和 Gateway 运维表只作为 N-SERVER 实现映射，不得独立变更。

| owner | subject.verb | 精确签名 | 结果/生命周期 | 权限 |
|---|---|---|---|---|
| `Server` | `Server.listen` | `(context, options:NetworkListenOptions) -> NetworkListener` | 新 listener resource | `network.server.listen` |
| `NetworkListener` | `NetworkListener.accept` | `(options?:NetworkOperationOptions) -> NetworkSession` | 新 session resource，同 unit | `network.server.accept` |
| `NetworkListener` | `NetworkListener.info` | `() -> NetworkListenerInfo` | requested/actual placement、provider、endpoint | `network.server.read` |
| `NetworkSession` | `NetworkSession.read` | `(options:NetworkServerReadOptions) -> NetworkServerFrame` | metadata + optional raw payload 的 tagged frame | `network.server.read` |
| `NetworkSession` | `NetworkSession.write` | `(frame:NetworkServerFrame, options?:NetworkOperationOptions) -> void` | 必须匹配 session protocol/direction | `network.server.write` |
| `NetworkSession` | `NetworkSession.info` | `() -> NetworkSessionInfo` | protocol/peer/placement/provider/state | `network.server.read` |
| `NetworkSession` | `NetworkSession.close` | `(code?:u16, reason?:string) -> void` | 协议 close；TCP/HTTP 提供 code/reason 必须 fail-fast；不替代 dispose | `network.server.close` |

### valueTypes [值类型]

| 类型 | 精确字段/约束 |
|---|---|
| `NetworkServerProtocol` | `tcp | http | websocket` |
| `NetworkListenOptions` | `protocol; endpoint; placement?:local|gateway|auto=auto; tls?; provider?:NetworkProviderMode=auto; limits?` |
| `NetworkServerLimits` | `maxSessions=1024; maxFrameBytes=16777216; idleTimeoutMs=300000; acceptTimeoutMs=30000` |
| `NetworkListenerInfo` | `protocol; endpoint; requestedPlacement; actualPlacement; provider; state:listening|closing|closed|failed` |
| `NetworkSessionInfo` | `protocol; peer; local; placement; provider; state:open|closing|closed|failed` |
| `NetworkServerReadOptions` | `maxBytes: u32; timeoutMs?:u32=30000` |

### serverFrameUnion [`NetworkServerFrame` tagged union]

| kind | 方向 | 精确 payload |
|---|---|---|
| `tcp` | 双向 | `{ data: raw bytes; end: bool }`；payload 禁止 JSON/Base64 |
| `http_request` | read | `{ requestId; method; target; headers; data: raw bytes; end }`；head/body 不拆成第二套公开 kind |
| `http_response` | write | `{ requestId; status; headers; data: raw bytes; end }` |
| `websocket` | 双向 | `{ message: NetworkMessage }`；open/close 由 session 状态与协议 close/dispose 表达，不另造 frame kind |

`NetworkHeaders` 与 `NetworkMessage` 由核心包唯一公开；server 不依赖 HTTP/WebSocket 扩展包。本表必须逐项匹配 `spec/0007` 的四种 `NetworkServerFrame` 投影，不得恢复 head/body/open/close 八种计划私有 kind。由于物理 DSL 禁止 import，`network_server` 的 DSL/IDL/C ABI 必须按 `familyValueBindings` 使用本 unit 非公开 `*Wire`，Generator 只在 public SDK 层映射核心包类型；禁止跨 unit C header/C ABI 或重复 public export。Core 必须验证 frame kind、session protocol、方向和 request ordering。不同协议的 frame 混用返回稳定 invalid-state/argument error，不能交给 Provider 猜测。

### placementRules [placement 规则]

| 请求 | Standard Web | Native/Bridge | 必须可观察 |
|---|---|---|---|
| `local` | 稳定 unsupported | 本地 listener | actual placement/provider/endpoint |
| `gateway` | 授权 Gateway 远端 listener | 授权 Gateway 远端 listener | `remote=true` |
| `auto` | 按 `host_bridge -> direct -> webtransport_gateway -> websocket_gateway` 解析或 fail-fast | 只解析本地 `native`，不隐式出网 | requested 与 actual 均返回 |

### gatewayOperationsApi [Gateway 运维 API]

以下是 `@openfsn/ofsl-network-gateway` 的基础设施 API，不进入 DSL/公开 network SDK：

| API | 精确职责 |
|---|---|
| `createNetworkGateway(config, dependencies)` | 纯构造，校验 schema，不监听端口 |
| `gateway.start()` | 绑定显式管理/数据 endpoint，返回脱敏 `GatewayInfo`；重复启动 fail-fast |
| `gateway.health()` | 返回 readiness、active sessions、policy revision，不返回凭据/完整目标 |
| `gateway.stop({graceMs})` | 停止接收并在上限内排空；幂等 |

`GatewayConfig` 必须包含 `protocolVersion`、`auth` 引用、listener allowlist、destination rules、DNS policy、quota/rate/size/time limits、transport (`webtransport|websocket`)、audit sink 和 secret provider；配置中不得内嵌真实 secret。`GatewayInfo` 至少返回 `{ version; protocolVersion; transports; managementEndpoint; dataEndpoints; policyRevision; readiness }` 的脱敏值。

### coreLibrarySdk [Core、库、SDK 与 Gateway 边界冻结]

实现前必须同时绑定 API spec 与 [`network V2 Core、库、SDK 与 EXE 交付契约`](../spec/0002-network-v2-library-sdk-executable-contract.md)：

| 层 | 唯一身份 | 必须职责/产物 |
|---|---|---|
| Core façade | `ServerCore` / `cpp/core/network_server/network_server_core.{h,cpp}` | listen options、placement 决策输入、稳定错误 |
| listener Core | `NetworkListenerCore` / `network_listener_core.{h,cpp}` | accept/info/close、session limit、actual placement/provider |
| session Core | `NetworkSessionCore` / `network_session_core.{h,cpp}` | tagged frame、协议方向/order、read/write/info/close、limit/timeout |
| Provider | `cpp/pal/network/{native,browser,gateway}/server/**` | libuv/CivetWeb/Gateway listener/session I/O，不拥有 public frame/state 语义 |
| Native/WASM/C++ SDK | `ofsl_network_server`、`ofsl_network_server_static`、Generator C++ façade、`ofsl_network_server_wasm` | wrapper object 并入 C/C++ 共用库，公开名称无 `_cpp_sdk`，全部存在、非空并可 readback |
| public package | `@openfsn/ofsl-network-server@2.5.0` | 从生成 TS/WASM/C++ SDK 组装，精确依赖已验收核心包值类型 |
| Gateway infrastructure | `packages/ofsl-network-gateway/**` | 独立服务 library/CLI、协议与安全实现；不得导出第二套 OFSL client/server SDK |

Gateway 可有自己的部署产物和运维 API，但不是第八个 contract unit，也不能替代 `network_server` 的 Core/library/SDK 闭包。

### executableAcceptance [Server EXE 与 package-first 示例]

固定示例目录为 `examples/network-v2/packages/@openfsn/ofsl-network-server/**`，同时提供 tgz-only TypeScript/WASM case 与 source-free C++ case。CMake target/产物固定为 `ofsl_network_server_example[.exe]`，只 include `OpenFSN/OFSL/Server.hpp` 并链接 `ofsl_network_server_static`；完整 TS/C++ 源码、fixture 与输出遵循 `spec/0007`、`spec/0008`，实现源码命中必须为 0。

EXE 必须真实覆盖 local TCP/HTTP/WebSocket listener/session、frame order、limit、accept/protocol close/dispose；同一 runner 还必须启动本轮 Gateway artifact，让 TS/WASM case 覆盖 gateway/auto placement、权限、SSRF/address deny、quota 和关闭。`ofsl_network_server_example[.exe] --ci-json` exit 0、Gateway deployment receipt 通过、无 secret 泄漏三者缺一均不得签发 GREEN。

## securityModel [安全模型]

| 门禁 | 必须验证 |
|---|---|
| 独立鉴权 | Gateway 不信任 SDK Context 的权限结论；token/cert 由外部 secret provider 提供 |
| default-deny | 未命中显式 protocol/host/port allowlist 一律拒绝 |
| 地址复核 | DNS 解析及每次重解析后检查 IPv4/IPv6、私网、loopback、link-local、multicast、云 metadata；域名与连接地址绑定 |
| redirect/upgrade | 每次目的变化重新鉴权和 allowlist；不得继承首次批准 |
| 配额 | 每主体连接数、listener 数、带宽、datagram、frame/body 大小、空闲/总时长均有限 |
| 审计与脱敏 | 记录主体、策略 revision、结果和脱敏目标；不记录 token、私钥、完整敏感 payload |
| 隧道语义 | WebSocket UDP fallback 显式标记 `reliable_tunnel`，不得宣称等价 datagram |

任何 P0 安全测试失败都阻断本版本，不允许以仅本地测试为由放宽。

## commandProfile [固定开发、测试、消费与回执命令]
> 要求：固定 N-SERVER Lane 的 server/Gateway/security/包门禁；mock-only 或缺少部署 smoke 时不得签发 GREEN。

| 阶段 | 固定命令/产物 | 通过标准 |
|---|---|---|
| receipt readback | `reports/network/2.1.0/api-freeze-receipt.json`; `reports/network/2.1.0/foundation-receipt.json` | 开发启动前从`F0`只读验证，`sourceHead=foundationSourceHead=S0` |
| focused RED/GREEN | `node --test tests/modules/network/server-gateway.test.mjs` | `NET-SRV-*`、P0 security、placement、limit、lifecycle 向量通过 |
| module regression | `npm run ci:fast` | exit 0；不代替 Gateway 部署和 package consumer |
| profile build | `npm run build:profiles -- --profile network_server --release-version 2.5.0` | 打包前 readback `NETWORK_TRANSPORT_GREEN`；server manifest 精确依赖 `@openfsn/ofsl-network@2.2.0` |
| fresh consumers | `node scripts/examples/network-v2/run-server-gateway-consumers.mjs -- --ci-json` | packed TS/WASM + source-free `ofsl_network_server_example[.exe]` + 独立 Gateway 部署 smoke 真实运行；implementation source hits=0 |
| acceptance | `reports/network/2.5.0/network-server-gateway-receipt.json` | 在clean `S_server`运行gate、后续`F_server`归档；`foundationSourceHead=S0`、Gateway四digest齐全、claim ceiling仅Server-Gateway leaf |

`0007` 只能消费与本 receipt 完全相同的 Gateway artifact SHA-256 和 protocol version；任何 rebuild、配置协议变化或部署 receipt 变化都会使本 receipt stale，必须回到 N-SERVER 新建`S_server/F_server`批次，不得原地重签。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### batchA [Batch A：API/威胁模型 RED]

- [ ] readback `API_FREEZE_GREEN`、`spec/0001`-`0003`、`spec/0007`、`spec/0008` digests，冻结 Server rowId、C ABI symbol、C++ header、TS declaration、默认值、权限、错误、operation/lifecycle、Gateway 非公开边界和完整示例；不一致立即 blocked。
- [ ] 先写 C header compile、C++ public-header compile/link against unified library、TS `tsc --noEmit`、example import 和禁止 `NetworkServer/公开 WebGateway/*_cpp_sdk_static/frame JSON Base64/listener close lifecycle` 的 API contract RED；RED 未可信失败前不得写 Core。
- [ ] 一次性写 server DSL、tagged frame、placement、权限、resource lifecycle 和 negative fixtures。
- [ ] 写 Gateway config schema、protocol contract、SSRF/metadata/IPv6/redirect/配额/auth/脱敏失败测试。
- [ ] 固定 local/gateway/auto 解析顺序、remote listener 标记和所有 frame state machine。

### batchB [Batch B：Server Core/Provider GREEN]

- [ ] 生成 IR/IDL/C ABI/TS/C++ SDK，不手改生成物。
- [ ] 校验 Server `familyValueBindings`/`wireShapeDigest`，证明物理 ABI 无跨 unit 依赖且 server SDK 只复用核心包唯一逻辑类型。
- [ ] 按 `coreLibrarySdk` 实现 façade/listener/session 三个唯一 Core owner；libuv/CivetWeb/Mbed TLS 只在 Provider 内。
- [ ] 不调用 client unit C ABI、不传 client resource；共享仅限 package-private event loop/value/config。
- [ ] 生成并 readback shared/static/Generator C++ façade/WASM 交付面；wrapper object 必须并入同一库，公开 target/artifact 名不得含 `_cpp_sdk`，缺任一 library/SDK artifact 不得进入 package 阶段。

### batchC [Batch C：Gateway GREEN 与安全测试]

- [ ] 实现 WebTransport 优先、WebSocket fallback 的受控协议；fallback 显式 `reliable_tunnel`。
- [ ] 完成鉴权、allowlist、DNS pin/recheck、地址阻断、quota/rate/timeout、audit/redaction。
- [ ] fuzz protocol parser/config、并发协议 close/dispose、半开连接、异常客户端和资源耗尽路径。

### batchD [Batch D：跨平台、包和独立验收]

- [ ] Windows x64、Linux x64/arm64、macOS x64/arm64 跑 local TCP/HTTP/WebSocket server probes。
- [ ] Standard Web 对 `local` 验证 unsupported；对 `gateway/auto` 使用本轮受控 Gateway 跑真实远端 listener/session。
- [ ] pack `@openfsn/ofsl-network-server@2.5.0`；Gateway 包做独立部署 smoke，不混入公开 server SDK。
- [ ] TS tgz consumer 与 `ofsl_network_server_example[.exe] --ci-json` 覆盖三协议、三 placement、失败、协议 close 和 dispose；compile/link inventory 实现源码命中为 0，且无 workspace/secret 泄漏。
- [ ] 形成clean `S_server`并跑本Lane focused/consumer/security gates；只在后续`F_server`归档`NETWORK_SERVER_GATEWAY_GREEN`，`F_server`禁止重跑/重绑。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| Gate | 交付物 | 完成声明 |
|---|---|---|
| S0 | API/threat RED | contract/security RED |
| S1 | Server Core + local Provider | `NETWORK_SERVER_COMPONENT_GREEN` |
| S2 | Gateway + P0 security suite | `NETWORK_GATEWAY_SECURITY_GREEN` |
| S3 | cross-platform/placement/package consumers | `NETWORK_SERVER_GATEWAY_GREEN` |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 处理 |
|---|---|
| tagged frame API 认知负担 | 只保留七个明确 kind、方向与状态表；SDK 提供生成 discriminated union，不加魔法 overload |
| Gateway 成为开放代理 | default-deny、独立 auth、目标/address 双重检查、配额审计 |
| `auto` 静默换位 | requested/actual/remote 强制返回，解析顺序可测试 |
| CivetWeb/Mbed TLS 版本不满足 | 先有界盘点；缺失/不合规标 blocked，不自行安装升级 |
| 与 client 对话共享 runtime 文件 | 只写N-SERVER子目录；共享基座变更走主控request |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/network-server-contract: pending: 交付 placement-aware listener/session/frame DSL; type=code; files=ofsl/dsl/modules/network_server; tests=tests/modules/network/server-gateway.test.mjs,tests/modules/network/vectors/server-gateway
- feature/network-server-local: pending: 交付 TCP/HTTP/WebSocket local Provider; type=code; files=cpp/core/network_server,cpp/pal/network/native/server,cpp/pal/network/browser/server,cpp/pal/network/gateway/server; tests=tests/modules/network/server-gateway.test.mjs
- feature/network-gateway: pending: 交付 default-deny Gateway transport/运维 API; type=code; files=packages/ofsl-network-gateway; tests=tests/modules/network/server-gateway.test.mjs
- feature/network-gateway-security: pending: 闭合 auth/SSRF/DNS/quota/audit/redaction P0 tests; type=code; files=packages/ofsl-network-gateway; tests=tests/modules/network/vectors/server-gateway
- feature/network-server-package: pending: 交付 server 独立库/SDK、正式包及 TS/WASM+C++ EXE consumers; type=code; files=dist/ts/network_server,dist/cpp_sdk/network_server,dist/wasm/network_server,examples/network-v2/packages/@openfsn/ofsl-network-server,scripts/examples/network-v2/run-server-gateway-consumers.mjs; tests=scripts/examples/network-v2/run-server-gateway-consumers.mjs

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/server-api-exact: 实现必须精确匹配 publicApi 与 frame direction/state，不得另造平台 API; bind=feature/network-server-contract
- policy/server-placement-observable: requested/actual placement、provider、endpoint、remote 必须可观察且 auto 可测试; bind=feature/network-server-contract,feature/network-server-local
- policy/gateway-zero-trust: Gateway 必须独立鉴权、default-deny、地址复核、配额、审计和脱敏; bind=feature/network-gateway,feature/network-gateway-security
- policy/server-no-client-resource: server unit 不得接收/返回或调用 client unit resource/C ABI; bind=feature/network-server-contract,feature/network-server-local
- policy/server-wire-binding: Server物理契约必须使用registry冻结的非公开Wire类型，只在public SDK层映射核心包逻辑类型; bind=feature/network-server-contract,feature/network-server-package
- policy/server-real-consumers: TS/C++ 与 Standard Web Gateway 验收必须消费正式包/公开 artifact; bind=feature/network-server-package
- policy/server-library-sdk-closure: network_server 必须生成 shared/static/Generator C++ façade/WASM 交付面，wrapper object必须并入C/C++共用库且公开名不得含`_cpp_sdk`，Gateway infrastructure 不得替代 public SDK; bind=feature/network-server-contract,feature/network-server-local,feature/network-server-package
- policy/server-exe-required: 必须运行 source-free `ofsl_network_server_example[.exe] --ci-json` 和 exact Gateway deployment smoke，且 compile/link inventory 实现源码命中为0; bind=feature/network-server-package,feature/network-gateway,feature/network-gateway-security
- policy/server-source-archive-topology: Server-Gateway技术证据绑定clean `S_server`，receipt只在后续`F_server`归档且foundationSourceHead固定为`S0`，claim ceiling仅Server-Gateway leaf; bind=feature/network-server-package,feature/network-gateway,feature/network-gateway-security

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/network-v2-5-local-implementation: blocked: 当前dirty checkout已通过Server TCP/HTTP/WebSocket Native loopback、Standard Web Gateway三协议真实loopback、source-free C++与TS/WASM consumer、离线Gateway package deployment smoke、Chromium/Firefox/WebKit browser matrix及ci:fast；仍缺clean S_server/F_server、leaf receipt、Linux ARM64与macOS目标平台证据，因此不得签发NETWORK_SERVER_GATEWAY_GREEN; covers=policy/server-api-exact,policy/server-placement-observable,policy/gateway-zero-trust,policy/server-real-consumers,policy/server-library-sdk-closure,policy/server-exe-required,policy/server-source-archive-topology; reviewed=Codex; datetime=2026-09-01T07:43:35+08:00
- test/network-v2-5-plan: pending: Server-Gateway互斥写集、focused/security test、EXE、leaf receipt、claim ceiling与S_server-F_server已定义，仍待RFC/Foundation和文档审计; covers=policy/server-api-exact,policy/server-placement-observable,policy/gateway-zero-trust,policy/server-no-client-resource,policy/server-real-consumers,policy/server-library-sdk-closure,policy/server-exe-required,policy/server-source-archive-topology; reviewed=pending; datetime=2026-08-31T00:00:00+08:00
- test/network-v2-5-technical: blocked: 前置 receipts、Server/Gateway、安全和跨平台证据均不存在; covers=policy/server-placement-observable,policy/gateway-zero-trust,policy/server-real-consumers; reviewed=pending; datetime=2026-08-30T17:56:01+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

`implemented-local/acceptance-blocked`。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保留当前已通过的本地实现与包消费证据，后续只在 clean `S_server` 上重放跨平台和安全门禁并生成受管 leaf receipt。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Server production code、`@openfsn/ofsl-network-server@2.6.0`、`@openfsn/ofsl-network-gateway@2.5.0`、TCP/HTTP/WebSocket Gateway transport、真实 package-first consumer、Windows/Standard Web 本地测试及 Chromium/Firefox/WebKit browser matrix 已通过。Firefox 先前失败已定位为 Codex 沙箱进程权限限制，同一受管 Firefox 153/Playwright 1.62.1 在沙箱外真实 HTTP/WebSocket 场景退出 0；Linux ARM64、macOS x64/ARM64、clean source/archive topology 与正式 receipt 尚未闭合。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.5 | 2026-09-01 | 复验 Chromium/Firefox/WebKit browser matrix；确认 Firefox 旧失败来自 Codex 沙箱权限而非 Network，实现状态不再把 Firefox 列为外部缺口。
- 1.4 | 2026-09-01 | 记录本地Server/Gateway三协议实现、package-first消费者与门禁通过事实，并保持跨平台、clean source/archive和leaf receipt未闭合的阻塞结论。
- 1.3 | 2026-08-31 | 固定N-SERVER的`S_server→F_server` leaf receipt、Gateway四digest与claim ceiling，并将计划私有八frame kinds收敛到spec/0007四种canonical frame union。
- 1.2 | 2026-08-30 | 引用完整 Server/listener/session/frame TS/C++/C ABI，固定 `Server.hpp`、统一库及 local/Gateway 等价 TS/C++ 示例。
- 1.1 | 2026-08-30 | 冻结 Server 三个 Core owner、统一C/C++库与Generator SDK、source-free C++ EXE/TS-WASM 验收，并明确 Gateway 不是 public SDK/Core 替代物。
- 1.0 | 2026-08-30 | 建立 V2.5 Server/Gateway 独立版本卡，冻结 placement、tagged frame、Zero Trust 与跨平台验收。
