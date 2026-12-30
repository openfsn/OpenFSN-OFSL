---
id: ofsl-network-v2-api-contract
protocol: aiep@1.0
template: ArchitectureV1
type: doc.architecture
status: active
module: network
version: "1.5"
datetime: "2026-08-31T00:00:00+08:00"
---

# title [network V2 公共 API 与并行开发契约]
> 要求：用一句话概括本文档描述的架构对象。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `versionNaming` | 版本与命名 |
| `overview` | 概述 |
| `componentMap` | API、Provider、包、回执、命令和测试组件地图 |
| `dataFlow` | 并行开发与顺序集成数据流 |
| `trustBoundary` | 权限、Provider、Gateway、凭据与验收信任边界 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[network V2 并行交付总控方案](../plan/0001-network-provider-full-capability-plan.md)

## versionNaming [版本与命名]
> 要求：说明本架构文档遵循的版本规约与命名约定。包括版本号格式、命名空间、术语缩写表。

本文档版本使用 `major.minor`；开发版本使用 `2.1.0`-`2.6.0`。公开 TypeScript 包统一为 `@openfsn/ofsl-network*`；公开 façade 固定为 `Network`、`DNS`、`TCP`、`UDP`、`HTTP`、`WebSocket`、`Server`；C/C++ 共用 `ofsl_network*` / `ofsl_network*_static` 库，`cpp_sdk` 只保留为 Generator target/目录身份，不得进入公开库文件或 CMake target 名；C ABI 延续 `ofsn_` snake_case。

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

冻结 network 家族公共类型、owner/subject/verb、错误、权限、生命周期、Provider 解析、包消费身份、命令组和回执 schema；逐 unit Core/库/SDK/EXE 交付身份由 [`交付契约`](0002-network-v2-library-sdk-executable-contract.md) 冻结，异步/lifecycle/bytes 由 [`异步契约`](0003-network-v2-async-resource-byte-contract.md) 冻结，Capability/Transport、HTTP、WebSocket、Server/Gateway 的 C ABI/C++/TS 投影分别由 `0004`-`0007` 冻结，真实示例/向量由 [`示例契约`](0008-network-v2-example-test-vector-contract.md) 冻结。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

多个版本卡将由独立对话并行实现，需要一个版本化 API SSOT 防止字段、包依赖和资源语义漂移。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

network 各版本实现者、Generator/Provider 维护者和独立验收者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖四个公开包、七个 contract unit、Gateway 基础设施边界；公共值类型仅由 `network_capability` 所有并从核心包导出。不授权实现、发布、依赖安装、全局错误码新增或破坏性 API。

## componentMap [组件地图]
> 要求：列出架构内所有组件，给出每个组件的职责、输入、输出、依赖关系。可用列表或表格组织。复杂组件可用 ### subId [本地化标题] 拆子节。

- [ ] `resolve`、`connect`、`bind`、`listen`、`accept` 五个自然 verb 获 add-only RFC 接受；RFC 未接受前不得写 production DSL/Core/SDK。
- [ ] 每个声明和类型都具备唯一 owner、subject、verb、签名、默认值、错误、权限、资源生命周期和测试向量。
- [ ] `NetworkProviderMode`、`auto` 顺序、Provider SPI 和 capability/limitation 可观察字段通过架构 owner 审核。
- [ ] 四个公开包的 NPM name/export、CMake target、依赖边和 packed semver 被固定并通过 fresh consumer readback。
- [ ] C ABI symbol family、Generator C++ façade及其同库链接、TS Promise/resource、raw bytes carrier 和完整示例与本文每个 API rowId 一一对账。
- [ ] 两份 Foundation receipts、六个功能 Lane leaf receipts、核心包 transport aggregate 与 family aggregate 按本文 schema 生成 canonical JSON、SHA-256，并由独立验收 readback。

### namingTypes [命名、公共值类型与错误映射]
> 要求：冻结所有版本卡共享的名称、值类型、默认值、验证规则和稳定错误映射；后续计划不得复制或重定义。

#### verbSet [verb 集]

| 分类 | verb | 状态 | 约束 |
|---|---|---|---|
| 现有 V2 public surface | `info`、`read`、`write`、`close`、`open`、`execute`、`cancel`、`create` | 可复用 | 必须保持现有语义；`close` 只用于协议动作，不作为通用 resource lifecycle alias |
| network add-only | `resolve`、`connect`、`bind`、`listen`、`accept` | RFC-blocked | 仅 RFC accepted 后进入 DSL allowlist；签名以本文为准 |

`start`、`send`、`receive`、`request`、`shutdown`、`dial` 不得作为同义 public verb。内部 Provider 方法可以使用更具体名称，但不得进入生成 SDK 的公共 surface。

#### sharedValueTypes [共享值类型]

| 类型 | 精确字段与默认值 | 验证与所有权 |
|---|---|---|
| `IPAddress` | `{ family: ipv4 | ipv6; value: string; scopeId?: u32 }` | 必须 canonicalize；不接受 hostname；owner=`network_capability` |
| `IPEndpoint` | `{ address: IPAddress; port: u16 }` | `port=0` 仅允许 `bind/listen` 请求由系统选择端口；owner=`network_capability` |
| `NetworkProviderMode` | `auto | native | browser | host_bridge | direct | webtransport_gateway | websocket_gateway`；默认 `auto` | `ProviderIdentity.mode` 不得返回 `auto`；owner=`network_capability` |
| `NetworkProviderIdentity` | `{ mode; name: string; version?: string; capabilities: string[]; limitations: string[]; transportSemantics?: native | remote_stream | remote_datagram | reliable_tunnel }` | 数组必须去重并按 code point 排序；不得暴露密钥、内部地址或未脱敏异常；owner=`network_capability` |
| `NetworkOperationOptions` | `{ timeoutMs?: u32 = 30000; provider?: NetworkProviderMode = auto }` | `timeoutMs=0` 表示不等待而非无限等待；禁止隐式无限超时；owner=`network_capability` |
| `NetworkErrorInfo` | `{ code: i32; operation: string; retryable: bool; provider?: NetworkProviderIdentity; detail?: string }` | `detail` 必须脱敏且不得作为程序分支依据；owner=`network_capability` |
| `NetworkCapabilitySnapshot` | `{ unit: string; provider: NetworkProviderIdentity; operations: string[]; limitations: string[] }` | `operations/limitations` 去重排序；只能报告已授权且可用能力；owner=`network_capability` |

#### payloadValueTypes [payload 与协议共享值类型]

| 类型 | 精确字段与默认值 | 验证与所有权 |
|---|---|---|
| `NetworkBytes` | public SDK 顶层 `bytes` alias；TS=`Uint8Array` | 只能作为顶层参数/结果或独立 payload channel；不得嵌入 JSON/Base64；owner=`network_capability` |
| `NetworkHeaders` | `{ entries: NetworkHeader[] }`，`NetworkHeader={ name: string; value: string }` | 保留输入顺序和重复 header；name/value 禁 CR/LF；比较 name 时 ASCII case-insensitive；owner=`network_capability` |
| `NetworkMessage` | SDK 逻辑 union：`text{ text } | binary{ data: NetworkBytes }` | C ABI 使用 metadata + raw bytes 双通道；text 有效 UTF-8；owner=`network_capability` |

复合 metadata 按 P13 以 UTF-8 JSON 表达；payload 一律按 `0003` 使用独立受管 byte buffer。公开 SDK/package 必须从 `@openfsn/ofsl-network` 或对应 C++ 核心 target 消费这些逻辑类型，不得重复 public export；物理独立的 DSL/IDL/C ABI 不能 import/call 其它 unit，必须按 delivery companion spec 的 `familyValueBindings` 使用非公开 `*Wire` 镜像并由 Generator 在 SDK 层确定性转换。

#### errorMapping [稳定错误映射]

本规格不新增全局错误码；任何无法映射的新增错误类别必须先走 RFC。

| 条件 | 稳定错误 | `retryable` | 说明 |
|---|---|---:|---|
| 参数、enum、URL、header、frame 或状态转换输入非法 | `OFSN_ERR_INVALID_ARG` (`-2`) | false | 必须在产生外部副作用前失败 |
| resource 已 dispose/move、Provider 已 dispose 或未初始化 | `OFSN_ERR_NOT_INITIALIZED` (`-4`) | false | protocol close 与 resource destroy/RAII/dispose 分离；C handle destroy 后不得再次使用，精确规则见 `0003` |
| 平台、Provider、协议、HTTP/2、Gateway 能力不可用 | `OFSN_ERR_NOT_SUPPORTED` (`-5`) | false | 禁止静默降级到未声明语义 |
| buffer、response、frame、session 或队列超过上限 | `OFSN_ERR_RESOURCE_EXHAUSTED` (`-6`) | false | 输出不得包含截断后冒充完整的数据 |
| 同一 resource 上存在冲突中的同方向 read/write/accept 或非法并发状态转换 | `OFSN_ERR_BUSY` (`-7`) | true | `close/cancel` 必须能中断本 resource 的 pending 操作，不因其存在而永久 BUSY |
| DNS、连接、读写、handshake、accept 或 Gateway 操作超时 | `OFSN_ERR_TIMEOUT` (`-8`) | true | 超时后资源状态必须可观察且确定 |
| `attributes.requires`、Gateway scope 或 Host Bridge 授权拒绝 | `OFSN_ERR_PERMISSION_DENIED` (`-9`) | false | 禁止自动改走另一 Provider 绕过授权 |
| 未分类的内部/第三方库失败 | `OFSN_ERR_INTERNAL` (`-999`) | false | 必须保留 provider 原因到脱敏日志/证据，不扩大 public error surface |

### providerContract [Provider SPI、选择顺序与生命周期]
> 要求：定义 Core 下方唯一内部 Provider SPI、确定性选择顺序、能力观察和资源状态；Provider 不得形成第二套 Core。

#### providerSpi [内部 SPI]

| owner | subject | verb | 精确签名 | 结果/状态 |
|---|---|---|---|---|
| `NetworkProviderResolver` | resolver | `resolve` | `(unit: NetworkUnitId, platform: NetworkPlatform, requested: NetworkProviderMode, authorization: NetworkAuthorization) -> NetworkProviderDecision` | `{ requested; resolved; identity; attempts: NetworkProviderAttempt[] }`；无可用项时 fail-fast |
| `NetworkProviderFactory` | factory | `create` | `(unit: NetworkUnitId, context: ofsn_context_t, decision: NetworkProviderDecision) -> NetworkUnitProvider` | 返回 unit-specific Provider；不得改变 Core 语义 |
| `NetworkUnitProvider` | provider | `identity` | `() -> NetworkProviderIdentity` | 稳定、可观察、不得返回 `auto` |
| `NetworkUnitProvider` | provider | `capabilities` | `() -> NetworkCapabilitySnapshot` | 只报告当前 unit 已授权能力和 limitations |
| `NetworkUnitProvider` | provider | `dispose` | `() -> void` | `active -> disposed`；幂等；dispose 后其他调用为 `NOT_INITIALIZED` |

`NetworkUnitId` 固定为 `network_capability | network_dns | network_tcp | network_udp | network_http | network_websocket | network_server`。Provider SPI 是内部 C++ boundary：DSL/IDL/SDK 不得导出 factory、resolver、third-party handle 或 Gateway transport handle。

#### autoSelection [确定性 auto 顺序]

| platform + unit | `auto` 尝试顺序 | 禁止行为 |
|---|---|---|
| Native：client/raw unit；server placement=`local|auto` | `native` | native 不可用即 `NOT_SUPPORTED`；placement auto 不意外出网 |
| Native：server placement=`gateway` 且 provider=`auto` | `webtransport_gateway -> websocket_gateway` | 必须有显式 Gateway 配置与授权；无可用项即 fail-fast |
| Standard Web：`network_http`、`network_websocket` | `browser -> host_bridge -> direct -> webtransport_gateway -> websocket_gateway` | 每项必须先通过 capability 与授权检查；失败 attempts 可观察，不得静默改变 HTTP/WebSocket 语义 |
| Standard Web：DNS/TCP/UDP；server placement=`gateway|auto` | `host_bridge -> direct -> webtransport_gateway -> websocket_gateway` | 浏览器无原生 raw socket/server 时不得伪装为 `browser` |
| Standard Web：server placement=`local` | 无候选，返回 `NOT_SUPPORTED` | 不得把远端 listener 冒充本地 listener |
| 明确 mode | 只尝试该 mode | 失败不得回落到其他 mode |

其中 `direct` 仅指 RFC 接受且宿主明确授权的直接网络扩展能力，不表示普通浏览器自带 raw socket；`host_bridge`、`direct` 和两个 Gateway 均必须返回 placement 与 transport limitations。

#### resourceLifecycle [资源生命周期]

| resource | 状态 | 允许转换 | 并发与关闭规则 |
|---|---|---|---|
| `TCPSocket` / `UDPSocket` | open / disposed / failed | `open -> disposed`；任意 open 可因错误进入 `failed` | 同时最多一个 read 和一个 write；C destroy 恰好一次，C++ RAII 自动释放，TS dispose 幂等并中断 pending I/O；无公开资源 `close()` |
| `HTTPExchange` | request_open / response_ready / reading / completed / cancelled / disposed | 顺序由 request end 和 response head 驱动 | 同时最多一个 write 或 read；cancel 中断交换，destroy/dispose 释放资源；不接受跨 unit signal handle |
| `WebSocketConnection` | open / closing / closed / disposed / failed | `close` 只驱动协议 handshake；资源最终进入 disposed | 每次完整 message；同方向并发为 `BUSY`；协议 close 后仍需 destroy/RAII/dispose |
| `NetworkListener` | listening / disposed / failed | destroy/dispose 后停止新 accept | 同时最多一个 accept；dispose 中断 pending accept，但不强杀已接受 session |
| `NetworkSession` | open / closing / closed / disposed / failed | protocol-specific close 与资源 dispose 分离 | listener dispose 后既有 session 保持可用，直到自身 close/limit/peer close/dispose |

### publicApi [七个 contract unit 的完整公共 API 表]
> 要求：每个 public declaration 必须使用统一列定义；各版本卡只能引用，不得自行改签名。

#### capabilityTransportDeclarations [Capability/DNS/TCP/UDP 声明]

| rowId | unit | owner | subject | verb | signature | result | resource | permission | errors |
|---|---|---|---|---|---|---|---|---|---|
| `NET-CAP-INFO` | `network_capability` | `Network` | capability | `info` | `(context) -> NetworkCapabilitySnapshot[]` | 已授权能力快照 | none | `network.capability.read` | `INVALID_ARG, PERMISSION_DENIED, INTERNAL` |
| `NET-DNS-RESOLVE` | `network_dns` | `DNS` | dns | `resolve` | `(context, hostname:string, options?:DNSResolveOptions) -> IPAddress[]` | 有界地址列表 | async operation | `network.dns.resolve` | `INVALID_ARG, NOT_SUPPORTED, TIMEOUT, PERMISSION_DENIED, INTERNAL` |

#### tcpUdpDeclarations [TCP/UDP 声明]

| rowId | unit | owner | subject | verb | signature | result | resource | permission | errors |
|---|---|---|---|---|---|---|---|---|---|
| `NET-TCP-CONNECT` | `network_tcp` | `TCP` | tcp | `connect` | `(context, endpoint:IPEndpoint, options?:TCPConnectOptions) -> TCPSocket` | connected socket | create `TCPSocket` | `network.tcp.connect` | shared set |
| `NET-TCP-READ` | `network_tcp` | `TCPSocket` | socket | `read` | `(maxBytes:u32, options?:NetworkOperationOptions) -> bytes` | 空 bytes 表示有序 EOF | same | `network.tcp.read` | shared set |
| `NET-TCP-WRITE` | `network_tcp` | `TCPSocket` | socket | `write` | `(data:bytes, options?:NetworkOperationOptions) -> u64` | 实际写入字节数 | same | `network.tcp.write` | shared set |
| `NET-TCP-INFO` | `network_tcp` | `TCPSocket` | socket | `info` | `() -> TCPSocketInfo` | endpoint/provider/state | same | `network.tcp.read` | `NOT_INITIALIZED, INTERNAL` |
| `NET-UDP-BIND` | `network_udp` | `UDP` | udp | `bind` | `(context, endpoint:IPEndpoint, options?:UDPBindOptions) -> UDPSocket` | bound socket | create `UDPSocket` | `network.udp.bind` | shared set |
| `NET-UDP-READ` | `network_udp` | `UDPSocket` | socket | `read` | `(maxBytes:u32, options?:NetworkOperationOptions) -> UDPDatagram` | metadata + raw payload 的完整 datagram | same | `network.udp.read` | shared set |
| `NET-UDP-WRITE` | `network_udp` | `UDPSocket` | socket | `write` | `(datagram:UDPDatagram, options?:NetworkOperationOptions) -> u64` | 实际 payload 字节数 | same | `network.udp.write` | shared set |
| `NET-UDP-INFO` | `network_udp` | `UDPSocket` | socket | `info` | `() -> UDPSocketInfo` | local/provider/state | same | `network.udp.read` | `NOT_INITIALIZED, INTERNAL` |

`TCPSocket`/`UDPSocket` lifecycle 由 Generator 自动投影为 C `destroy`、C++ RAII、TS `dispose()`，不占用业务 verb row；任何功能卡不得重新添加 `close()` 资源别名。

#### httpDeclarations [HTTP 声明]

| rowId | unit | owner | subject | verb | signature | result | resource | permission | errors |
|---|---|---|---|---|---|---|---|---|---|
| `NET-HTTP-EXECUTE` | `network_http` | `HTTP` | http | `execute` | `(context, request:HTTPRequest, options?:HTTPExecuteOptions) -> HTTPResponse` | head JSON + raw body 的有界响应 | async operation | `network.http.execute` | shared set |
| `NET-HTTP-OPEN` | `network_http` | `HTTP` | http | `open` | `(context, request:HTTPStreamRequest, options?:HTTPOpenOptions) -> HTTPExchange` | 流式交换 | create `HTTPExchange` | `network.http.open` | shared set |
| `NET-HTTP-WRITE` | `network_http` | `HTTPExchange` | exchange | `write` | `(chunk:bytes, end:bool, options?:NetworkOperationOptions) -> u64` | 实际写入字节数 | same | `network.http.write` | shared set |
| `NET-HTTP-READ` | `network_http` | `HTTPExchange` | exchange | `read` | `(maxBytes:u32, options?:NetworkOperationOptions) -> HTTPChunk` | metadata + raw body chunk | same | `network.http.read` | shared set |
| `NET-HTTP-INFO` | `network_http` | `HTTPExchange` | exchange | `info` | `() -> HTTPResponseHead` | ready 后响应头 | same | `network.http.read` | `BUSY, NOT_INITIALIZED, INTERNAL` |
| `NET-HTTP-CANCEL` | `network_http` | `HTTPExchange` | exchange | `cancel` | `() -> void` | 幂等取消交换 | same | `network.http.cancel` | `INTERNAL` |

`HTTPExchange` 资源释放只使用 destroy/RAII/dispose；`cancel` 不替代析构。

#### websocketDeclarations [WebSocket 声明]

| rowId | unit | owner | subject | verb | signature | result | resource | permission | errors |
|---|---|---|---|---|---|---|---|---|---|
| `NET-WS-CONNECT` | `network_websocket` | `WebSocket` | websocket | `connect` | `(context, url:string, options?:WebSocketConnectOptions) -> WebSocketConnection` | handshake 后连接 | create connection | `network.websocket.connect` | shared set |
| `NET-WS-READ` | `network_websocket` | `WebSocketConnection` | connection | `read` | `(options?:WebSocketReadOptions) -> NetworkMessage` | metadata + raw bytes 的完整 message | same | `network.websocket.read` | shared set |
| `NET-WS-WRITE` | `network_websocket` | `WebSocketConnection` | connection | `write` | `(message:NetworkMessage, options?:NetworkOperationOptions) -> void` | 完整 message 已交给 Provider | same | `network.websocket.write` | shared set |
| `NET-WS-INFO` | `network_websocket` | `WebSocketConnection` | connection | `info` | `() -> WebSocketConnectionInfo` | provider/subprotocol/state | same | `network.websocket.read` | `NOT_INITIALIZED, INTERNAL` |
| `NET-WS-CLOSE` | `network_websocket` | `WebSocketConnection` | connection | `close` | `(code?:u16, reason?:string) -> void` | 幂等协议 close handshake | same | `network.websocket.close` | `INVALID_ARG, BUSY, INTERNAL` |

WebSocket `close` 仅为协议动作，完成后仍需 destroy/RAII/dispose。

#### serverDeclarations [Server 声明]

| rowId | unit | owner | subject | verb | signature | result | resource | permission | errors |
|---|---|---|---|---|---|---|---|---|---|
| `NET-SRV-LISTEN` | `network_server` | `Server` | server | `listen` | `(context, options:NetworkListenOptions) -> NetworkListener` | active listener | create listener | `network.server.listen` | shared set |
| `NET-SRV-ACCEPT` | `network_server` | `NetworkListener` | listener | `accept` | `(options?:NetworkOperationOptions) -> NetworkSession` | accepted session | create session | `network.server.accept` | shared set |
| `NET-SRV-LISTENER-INFO` | `network_server` | `NetworkListener` | listener | `info` | `() -> NetworkListenerInfo` | requested/actual placement/provider | same | `network.server.read` | `NOT_INITIALIZED, INTERNAL` |
| `NET-SRV-READ` | `network_server` | `NetworkSession` | session | `read` | `(options:NetworkServerReadOptions) -> NetworkServerFrame` | tagged metadata + optional raw bytes | same | `network.server.read` | shared set |
| `NET-SRV-WRITE` | `network_server` | `NetworkSession` | session | `write` | `(frame:NetworkServerFrame, options?:NetworkOperationOptions) -> void` | protocol-compatible frame | same | `network.server.write` | shared set |
| `NET-SRV-SESSION-INFO` | `network_server` | `NetworkSession` | session | `info` | `() -> NetworkSessionInfo` | protocol/peer/placement/provider/state | same | `network.server.read` | `NOT_INITIALIZED, INTERNAL` |
| `NET-SRV-CLOSE` | `network_server` | `NetworkSession` | session | `close` | `(code?:u16, reason?:string) -> void` | protocol-aware 幂等关闭 | same | `network.server.close` | `INVALID_ARG, BUSY, INTERNAL` |

`NetworkListener`/`NetworkSession` 的资源释放由 Generator 投影；Listener dispose 中断 pending accept 但不强杀已接受 session，Session close 与 dispose 分离。

`shared set` 指 `INVALID_ARG, NOT_INITIALIZED, NOT_SUPPORTED, RESOURCE_EXHAUSTED, BUSY, TIMEOUT, PERMISSION_DENIED, INTERNAL` 的适用子集；实现测试必须证明每个实际返回值落入本集合，不得透传第三方错误码。

#### transportTypes [DNS/TCP/UDP 类型]

| 类型 | 精确字段/默认值 |
|---|---|
| `DNSResolveOptions` | `{ family?: any | ipv4 | ipv6 = any; maxResults?: u16 = 16; timeoutMs?:u32=30000; provider?:NetworkProviderMode=auto }`；`maxResults=1..256` |
| `IPAddress` | `{ family:ipv4|ipv6; value:string; scopeId?:u32 }`；canonical value，按 family/value/scopeId 稳定排序去重 |
| `IPEndpoint` | `{ address:IPAddress; port:u16 }`；TCP connect 要求非零端口，UDP bind 允许端口 0 |
| `TCPConnectOptions` | `{ timeoutMs?: u32 = 30000; provider?: NetworkProviderMode = auto; noDelay?: bool = true; keepAliveMs?: u32 }` |
| `TCPSocketInfo` | `{ local:IPEndpoint; peer:IPEndpoint; provider:NetworkProviderIdentity; state:open|disposed|failed }` |
| `UDPBindOptions` | `{ timeoutMs?: u32 = 30000; provider?: NetworkProviderMode = auto; reuseAddress?: bool = false; broadcast?: bool = false }` |
| `UDPDatagram` | SDK 逻辑 `{ peer:IPEndpoint; payload:NetworkBytes; truncated:bool }`；C ABI 为 info JSON + raw payload；`truncated=true` 返回 `RESOURCE_EXHAUSTED` |
| `UDPSocketInfo` | `{ local:IPEndpoint; provider:NetworkProviderIdentity; state:open|disposed|failed }` |

#### httpTypes [HTTP 类型]

| 类型 | 精确字段/默认值 |
|---|---|
| `HTTPRequest` | `{ method: string; url: string; headers?: NetworkHeaders={[]}; body?: HTTPBody={kind:none} }` |
| `HTTPBody` | SDK 逻辑 tagged union：`none | bytes(NetworkBytes) | multipart(HTTPMultipartPart[])`；C ABI 的 body/part body 必须走独立 raw bytes channel |
| `HTTPExecuteOptions` | `{ timeoutMs?:u32=30000; provider?:NetworkProviderMode=auto; maxResponseBytes?:u64=67108864; redirect?: manual|follow=manual; maxRedirects?:u16=5; version?:auto|http1_1|http2=auto; decompress?:bool=true; proxy?:HTTPProxyOptions; cookies?:HTTPCookie[] }` |
| `HTTPStreamRequest` | 与 `HTTPRequest` 相同但 body 只能 `none`，请求体由 `HTTPExchange.write` 提供 |
| `HTTPOpenOptions` | `HTTPExecuteOptions` 去掉 `maxResponseBytes`，增加 `{ maxChunkBytes?:u32=1048576 }` |
| `HTTPResponseHead` | `{ status:u16; version:http1_1|http2; headers:NetworkHeaders; setCookies:HTTPCookie[]; provider:NetworkProviderIdentity }` |
| `HTTPResponse` | SDK 逻辑 `{ head:HTTPResponseHead; body:NetworkBytes }`；ABI 以 head JSON + raw body 返回 |
| `HTTPChunk` | SDK 逻辑 `{ data:NetworkBytes; end:bool }`；ABI 以 `{end}` JSON + raw chunk 返回 |
| `HTTPProxyOptions` | `{ url:string; headers?:NetworkHeaders }`；不读取系统隐式代理 |
| `HTTPCookie` | `{ name; value; domain?; path?; expiresEpochMs?; secure?:bool=false; httpOnly?:bool=false; sameSite?:strict|lax|none }`；仅显式输入/输出，不提供持久 cookie jar |

redirect、compression、multipart、proxy、cookies 和 HTTP/2 必须由 capability/limitations 报告；`auto` 不得把不支持 HTTP/2 的结果伪装成 HTTP/2。

#### websocketTypes [WebSocket 类型]

| 类型 | 精确字段/默认值 |
|---|---|
| `WebSocketConnectOptions` | `{ timeoutMs?:u32=30000; provider?:NetworkProviderMode=auto; headers?:NetworkHeaders={[]}; subprotocols?:string[]=[]; maxMessageBytes?:u64=16777216 }` |
| `WebSocketReadOptions` | `{ timeoutMs?:u32=30000; maxMessageBytes?:u64=16777216 }` |
| `WebSocketConnectionInfo` | `{ url; provider; subprotocol?; state:open|closing|closed|disposed|failed }` |

subprotocol 按调用顺序发起协商；返回值必须属于输入集合。fragment、ping/pong 和 masking 由 Core/Provider 处理，不另增 public verb；超过 `maxMessageBytes` 返回 `RESOURCE_EXHAUSTED` 并进入确定状态。

#### serverTypes [Server/Gateway 类型]

| 类型 | 精确字段/默认值 |
|---|---|
| `NetworkServerProtocol` | `tcp | http | websocket` |
| `NetworkServerPlacement` | `local | gateway | auto` |
| `NetworkListenOptions` | `{ protocol; endpoint; placement?:auto; tls?:ServerTLSOptions; provider?:NetworkProviderMode=auto; limits?:NetworkServerLimits }` |
| `NetworkServerLimits` | `{ maxSessions?:u32=1024; maxFrameBytes?:u64=16777216; idleTimeoutMs?:u32=300000; acceptTimeoutMs?:u32=30000 }`；不得使用无限默认值 |
| `ServerTLSOptions` | `{ mode:disabled|terminate; certificateRef?:string; privateKeyRef?:string }`；只接收 secret reference，禁止传递/记录私钥明文 |
| `NetworkListenerInfo` | `{ protocol; endpoint:IPEndpoint; requestedPlacement; actualPlacement; provider; state:listening|disposed|failed }` |
| `NetworkServerReadOptions` | `{ maxBytes:u32; timeoutMs?:u32=30000 }` |
| `NetworkSessionInfo` | `{ protocol; peer:IPEndpoint; local:IPEndpoint; placement; provider; state:open|closing|closed|disposed|failed }` |
| `NetworkServerFrame` | SDK 逻辑 tagged union；所有 `data/message binary` 在 C ABI 中使用 metadata JSON + raw bytes，不进入 JSON Base64 |

`NetworkSession.write` 的 frame kind 必须匹配 session protocol 和方向，否则 `INVALID_ARG`。TCP/HTTP session 的 `close(code,reason)` 只允许两参数均省略；提供协议外字段必须 fail-fast。Gateway 必须保持同一 API/错误/生命周期，只允许 placement 和 transport limitations 不同。

### packageContract [NPM/CMake 消费身份与分阶段组合规则]
> 要求：固定公开包身份、导出、依赖方向、CMake target 和 staged profile 规则，避免实现对话自行发明消费面。

#### packageIdentity [包身份]

| package | TS 唯一公开 import | C++ header | CMake target | 允许依赖 |
|---|---|---|---|---|
| `@openfsn/ofsl-network` | `@openfsn/ofsl-network` | `OpenFSN/OFSL/{Network,DNS,TCP,TCPSocket,UDP,UDPSocket}.hpp` | `ofsl_network_static` | OFSL runtime；不得依赖三个 extension 包 |
| `@openfsn/ofsl-network-http` | `@openfsn/ofsl-network-http` | `OpenFSN/OFSL/{HTTP,HTTPExchange}.hpp` | `ofsl_network_http_static` | `@openfsn/ofsl-network` / `ofsl_network_static` |
| `@openfsn/ofsl-network-websocket` | `@openfsn/ofsl-network-websocket` | `OpenFSN/OFSL/{WebSocket,WebSocketConnection}.hpp` | `ofsl_network_websocket_static` | `@openfsn/ofsl-network` / `ofsl_network_static`；不得依赖 HTTP resource |
| `@openfsn/ofsl-network-server` | `@openfsn/ofsl-network-server` | `OpenFSN/OFSL/{Server,NetworkListener,NetworkSession}.hpp` | `ofsl_network_server_static` | `@openfsn/ofsl-network` / `ofsl_network_static` |

本地 workspace 依赖固定为 `workspace:*`。功能卡 `2.3.0`-`2.5.0` 的 packed extension manifest 必须精确依赖已由 `NETWORK_TRANSPORT_GREEN` 验收的 `@openfsn/ofsl-network@2.2.0`；`0007` 重新物化四包为 `2.6.0` 时，三个 extension 必须精确依赖 `@openfsn/ofsl-network@2.6.0`。任何 tgz 都不允许 `workspace:*`、绝对路径或 semver range 泄漏。每个包只有表中一个 root export；Primitive、IR、IDL、Provider SPI 和生成器内部文件不得作为 subpath export。

Gateway 是独立部署基础设施，推荐内部身份 `@openfsn/ofsl-network-gateway`，但它不是四个公开 SDK 的依赖，也不导出第二套 client/server API；其版本、协议和 receipt 由 `0006` 固定并由 `0007` 绑定到最终候选。

#### stagedComposition [分阶段组合]

1. `0002` 是 `ofsl/registry/modules.json`、SDK composition registry、target registry、公共 Provider loader、根 `package.json` network scripts 的唯一写 owner。
2. `activeProfiles` 仅控制默认聚合命令；在 `NETWORK_FOUNDATION_GREEN` 后，功能卡可以使用显式 `--profile network|network_http|network_websocket|network_server` 构建自己已注册的 staged profile。
3. 功能卡不得修改 `activeProfiles`、版本号、根 lockfile 或其他卡的 composition；只提交 unit/package lane 与该 lane 测试。
4. `0007` 消费 `0002` 已预留并通过 receipt 冻结的 registry，不再编辑 `modules.json`；只在唯一集成 checkout 顺序集成各卡、运行聚合命令和候选 readback。

### receiptContract [API、开发、测试、验收和集成回执 schema]
> 要求：所有版本卡使用同一 canonical JSON schema；文档描述、日志片段或绿色口头结论不能替代 receipt。

#### receiptTypes [回执类型]

| receiptType | 签发计划 | 必需前置 | claim ceiling |
|---|---|---|---|
| `API_FREEZE_GREEN` | `0002` | verb RFC accepted、本文 API 审核、doc audit | 仅 API/并行契约冻结 |
| `NETWORK_FOUNDATION_GREEN` | `0002` | API receipt + registry/Provider/capability focused tests 与真实 capability 库/EXE | 仅共享基础和 capability 可消费 |
| `NETWORK_DNS_GREEN` | `0003` / DNS Lane | 两个 foundation receipts | 仅 DNS unit 本地 leaf 验收 |
| `NETWORK_TCP_GREEN` | `0003` / TCP Lane | 两个 foundation receipts | 仅 TCP unit 本地 leaf 验收 |
| `NETWORK_UDP_GREEN` | `0003` / UDP Lane | 两个 foundation receipts | 仅 UDP unit 本地 leaf 验收 |
| `NETWORK_TRANSPORT_GREEN` | `0003` / 主控核心包集成 | DNS/TCP/UDP 三份 leaf receipts + exact capability artifact | 仅核心包本地聚合验收；不得替代 leaf receipts |
| `NETWORK_HTTP_GREEN` | `0004` | 两个 foundation receipts + `NETWORK_TRANSPORT_GREEN` exact core artifact | 仅 HTTP 包本地版本验收 |
| `NETWORK_WEBSOCKET_GREEN` | `0005` | 两个 foundation receipts + `NETWORK_TRANSPORT_GREEN` exact core artifact | 仅 WebSocket 包本地版本验收 |
| `NETWORK_SERVER_GATEWAY_GREEN` | `0006` | 两个 foundation receipts + `NETWORK_TRANSPORT_GREEN` exact core artifact | 仅 server/Gateway 本地版本验收 |
| `NETWORK_FAMILY_GREEN` | `0007` | API/foundation/transport/HTTP/WebSocket/server 六份前置 receipts、transport 的三份 leaf receipts + required platform matrix | network 家族本地集成候选；不等同 release |

功能卡统一要求 `API_FREEZE_GREEN` 与 `NETWORK_FOUNDATION_GREEN` 两份 readback，任何一份缺失都只能保持 `blocked`。required platform 任一阻塞或失败时，`0007` 不得签发 `NETWORK_FAMILY_GREEN`，也不得生成 candidate acceptance receipt。

#### receiptSchema [canonical JSON 字段]

| 字段 | 类型 | 规则 |
|---|---|---|
| `schemaVersion` | string | 固定 `network-receipt@1` |
| `receiptType` | enum | 只能取上表值 |
| `planId` / `targetVersion` | string | 精确对应版本卡和 `2.1.0`…`2.6.0` |
| `sourceHead` | 40-char git SHA | 当前证据批次的 clean source commit `S_i`；真实 gate 必须在 `S_i` 上运行，receipt 只能写入后续 archive commit `F_i` |
| `foundationSourceHead` | 40-char git SHA | Foundation 的 clean source commit `S0`；两份 Foundation receipt 等于各自 `sourceHead=S0`，所有功能/aggregate receipt 永久保持 `S0`，不得在 Lane 或集成阶段重绑 |
| `dirtySetDigest` | SHA-256 | 从 `S_i` gate 启动前的 clean checkout 采集排序后的 `git status --porcelain=v1` canonical bytes；必须是空 dirty set 的 digest，receipt/archive 文件不属于该 preimage |
| `apiSpecDigest` / `deliverySpecDigest` | SHA-256 | 分别绑定 `spec/0001` 与 `spec/0002` canonical bytes；所有 receipt 必填且同一版本链不得漂移 |
| `projectionSpecDigests` | object | 精确绑定 `spec/0003`-`0008`；功能 receipt 至少包含本 unit 投影与示例 spec，family receipt 必须包含全部 |
| `artifactManifestDigest` | SHA-256 or null | 无产物的 API receipt 为 null；其余必填 |
| `platform` | object | `{ os; arch; runtime; toolchainVersions }`，版本必须来自实跑命令 |
| `commands` | array | 每项 `{ id; command; cwd; startedAt; finishedAt; exitCode; stdoutDigest; stderrDigest }`；禁止只写命令名 |

#### receiptArtifactFields [回执产物与验收字段]

| 字段 | 类型 | 规则 |
|---|---|---|
| `testVectors` | object | `{ manifestPath; manifestDigest; executed; passed; failed; skipped }` |
| `packages` | array | `{ name; version; artifactPath; sha256; exports; cmakeTargets }`；无包时空数组 |
| `units` | array | 每项绑定 `unit`、DSL/IDL/Core owner 与 shared/static/WASM、C/C++ header artifact digest；不得出现独立 `cpp_sdk_static` artifact |
| `examples` | array | 每项绑定 package/unit/target/executable digest、compile source inventory、command/exit/result digest；`0002` 可为空 |
| `providers` | array | `{ unit; requested; resolved; identity; capabilities; limitations }` |
| `gateway` | object or null | `{ version; protocolVersion; artifactSha256; deploymentReceiptSha256 }`；仅 0006/0007 使用 |
| `status` | enum | `pass | fail | blocked` |
| `claimCeiling` | string | 必须等于上表 ceiling 或更保守 |
| `review` | object | `{ author; independentReviewer; reviewedAt; readbackSha256 }`；`readbackSha256` 的 preimage 是删除该字段后的 receipt canonical projection，禁止哈希包含自身的完整 receipt |
| `inputReceipts` | array | leaf receipt 为空；transport aggregate 精确列出 DNS/TCP/UDP leaf path+SHA-256，family aggregate列出六份前置 receipt 并显式保留 transport leaf 链；aggregate 只 readback，不调用 leaf runner |

`0002` 是 receipt collector/schema 唯一 owner，各功能卡不得自定义字段或省略 companion delivery spec 要求的逐 unit/逐示例证据。

JSON 必须采用 UTF-8、LF、对象 key 按 code point 排序、数组保持语义顺序、末尾单一换行；对 canonical bytes 计算 SHA-256。独立验收者必须从磁盘重新读取 receipt/manifest/artifact 后，按删除 `review.readbackSha256` 的固定 projection 计算 `readbackSha256`，不得复用生产进程内存对象。

#### sourceArchiveTopology [S/F 无自引用拓扑]

1. Foundation 在 clean source commit `S0` 上运行 API/Foundation gates；receipt 与受管报告只进入后续 clean archive commit `F0`，且 `S0` 必须是 `F0` 的祖先。
2. 六个功能 Lane 从包含 `F0` 证据的共同基线开始，各自形成 clean source commit `S_i`，运行本 Lane gate，再把 leaf receipt 写入后续 `F_i`；`sourceHead=S_i`、`foundationSourceHead=S0`。
3. 核心包和 family 集成分别形成自己的 clean source commit `S_i` 与 archive commit `F_i`；aggregate 只 readback 已签 leaf receipts，不得重跑或改写 leaf receipt。
4. 每个 `S_i→F_i` diff 只允许命中该计划声明的 `reports/network/<version>/**`、受管 Plan/索引及明确 archive 白名单；`F_i` 上只运行只读 verifier，禁止重跑 gate、重生成 receipt 或把字段重绑到 `F_i`。
5. 任一 source/spec/artifact/input receipt/digest 变化都会使下游证据 stale，必须形成新的 `S_i/F_i` 批次；不得在旧 receipt 原地补写。

### commandProfiles [命令与向量路由]
> 要求：公共 API SSOT 只冻结证据字段和门禁不可省略原则，避免与执行卡形成第二份命令真源。

每张版本卡的 focused、生成、包消费和 acceptance 命令由对应 `plan/0002`-`plan/0007` 唯一列出；真实示例目录、EXE 名、向量 ID、manifest 字段和 required platform/provider 的 no-skip 规则由 [`0008-network-v2-example-test-vector-contract.md`](0008-network-v2-example-test-vector-contract.md) 唯一冻结。命令或 runner 尚不存在时必须由 owner 版本卡实现并实跑，不能在 receipt 中预填 `pass`；任何功能卡都不得删除其计划列出的门禁。

## dataFlow [数据流]
> 要求：描述数据/控制在组件之间的流动路径、触发条件、关键变换。用文字、列表或顺序步骤代替图示亦可。

1. `0002` 在 Foundation source `S0` 上将本文 digest、RFC-0021、registry、`network_capability` 与 Provider 基座绑定到 `API_FREEZE_GREEN`、`NETWORK_FOUNDATION_GREEN`，并在 `F0` 归档。
2. DNS/TCP/UDP/HTTP/WebSocket/Server-Gateway 六个功能 Lane 从同一 Foundation 谱系独立实施；每个 Lane 只写自己的 unit/test/EXE/receipt，所有 receipt 的 `foundationSourceHead` 固定为 `S0`。
3. 主控在 DNS/TCP/UDP 三份 leaf receipts 后集成 exact capability artifact 和核心包，签 `NETWORK_TRANSPORT_GREEN`；HTTP/WebSocket/Server-Gateway 的 packed receipt 必须读取该 exact 核心包 artifact。
4. 主控关闭六个功能写入窗口后启动唯一 family integration，重物化四包为 `2.6.0`，运行 required platform/provider matrix 和 canonical readback；aggregate 只验证 leaf receipts，不调用 leaf runner。
5. 任一 API、source HEAD、artifact、Gateway protocol 或 receipt digest 变化都会使下游证据 stale；必须回到责任 owner 创建新的 `S_i/F_i`，不得在集成卡补兼容层或原地重签。

## trustBoundary [信任边界]
> 要求：声明信任边界与安全假设：谁信任谁、哪些输入需校验、哪些操作需鉴权、对抗模型与已知威胁。子节可拆出独立威胁类别（如 antiAiBypass、injectionDefense）。

- Public Context 权限和 Gateway 身份是两条独立信任边界；Gateway 不信任 SDK 已完成授权，必须 default-deny 并重新验证主体、目的地址、DNS 重解析、redirect/upgrade、配额和协议。
- `host_bridge`、`direct`、Gateway 和第三方库输出均视为不可信输入；Core 负责参数、状态、大小、UTF-8、header/frame 和稳定错误归一，Provider 不拥有第二套公开语义。
- TLS/private key/token 只能以 secret reference 或外部 secret provider 注入；不得写入 git、receipt、日志或 artifact。`NetworkErrorInfo.detail`、Provider identity、Gateway health 必须脱敏。
- raw bytes 只用 `ofsn_alloc/ofsn_free` 且不得嵌入 JSON/Base64；resource/operation 绑定所属 contract unit/WASM instance，禁止跨 unit/实例传 handle。
- required platform/provider receipt 不信任构建成功、模拟或交叉编译；只有目标运行、packed public consumer、canonical JSON/SHA-256 与独立磁盘 readback 才能进入 `NETWORK_FAMILY_GREEN`。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.5 | 2026-08-31 | 将 DNS/TCP/UDP 拆为独立 leaf receipts，固定 Foundation `S0`、逐批 `S_i→F_i` 无自引用拓扑、aggregate 只读 replay 与 `readbackSha256` 排除自身的 preimage。
- 1.4 | 2026-08-30 | 补齐同名 C++ class headers，修正 C destroy/TS dispose 边界、unit-local operation state 和 `_with_auth` 投影，并将执行命令/向量唯一指向 companion spec。
- 1.3 | 2026-08-30 | 公开 façade 收敛为 Network/DNS/TCP/UDP/HTTP/WebSocket/Server，新增 rowId、异步/投影/示例 companion specs，统一 C/C++ 库并移除公开 `_cpp_sdk_static`，修正 dispose 与 raw bytes 边界。
- 1.2 | 2026-08-30 | 增加 Core/库/SDK/EXE companion delivery SSOT，并要求功能/family receipt 逐 unit、逐示例绑定产物与运行证据。
- 1.1 | 2026-08-30 | 补齐统一声明表、共享值类型、Provider SPI、包身份、固定命令、测试向量和 canonical receipt schema。
- 1.0 | 2026-08-30 | 建立 network V2 公共 API companion spec。
