---
id: ofsl-network-v2-7-native-provider-migration-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: network
version: "1.7"
datetime: "2026-09-04T13:56:00+08:00"
---

# title [network V2.7 Native Provider 迁移方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

目标版本 `2.7.0`；本计划复用 RFC-0007 与 V2.2/V2.5 的既定 Provider 方向，在保持现有 Network V2 公开 API 优先不变的前提下，用 `libuv`、`libcurl`、CivetWeb 替换 Native 端可替换的自实现网络 I/O 与 HTTP/WebSocket 协议承载，并重新建立源码、产物、消费者和目标平台证据。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `reuseDecision` | 既有方案复用与新版本判定 |
| `scope` | 范围 |
| `architecture` | Provider 分层、所有权和数据流 |
| `apiContract` | 保持不变的公开 API、内部 SPI 与静态网站增量 API |
| `dependencyPlan` | 第三方依赖、构建和供应链约束 |
| `implementationPlan` | 实施方案 |
| `acceptanceCriteria` | 新的专项验收矩阵与完成标记 |
| `timeline` | 里程碑 |
| `risks` | 风险 |
| `structuredRules` | 约束规则 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Network V2 能力家族总控方案](0001-network-provider-full-capability-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

纠正 Network V2 Native 实现与 RFC-0007 的 Provider 决策漂移：不重写既有公开契约，不另造编译生成链，将宿主 I/O、HTTP/WebSocket 客户端和 Server 协议承载交给受管第三方 Provider，同时保留 OFSL 对权限、状态、生命周期、错误和跨平台一致性的唯一语义所有权。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Network V2 `2.6.0` 已完成本机 Native/WASM/SDK/package-first consumer 与浏览器场景，但 live C++ 仍直接调用 Winsock/POSIX socket、`getaddrinfo`、`poll/select`、WinHTTP，并自行实现部分 HTTP/1.1、WebSocket handshake/frame 与 Server listener。RFC-0007 和 `SPEC-Runtime-PAL` 已冻结 `libuv`、`libcurl`、CivetWeb、Mbed TLS 的职责，本计划只落实该既定方向，不把现有自实现状态误称为目标 Provider 已完成。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

面向 Network Native Provider 实施者、Compiler/Generator/CMake 维护者、依赖治理审查者、示例消费者维护者与独立验收者；读者必须能够据本文判定哪些接口禁止变化、哪些内部实现必须删除、每个阶段如何验证以及何时允许进入正式 Family 验收。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

**范围**：Native DNS/TCP/UDP/TCP Server 的 `libuv` 迁移；HTTP(S)/WebSocket Client 的 `libcurl` 迁移；HTTP(S)/WebSocket Server 的 CivetWeb 迁移；基础静态网站托管所需的兼容门与最小配置；CMake、vendor、许可证、SBOM、SDK 物化、消费者和跨平台重验。

**非目标**：不改变 Standard Web Fetch/WebSocket Provider；不新增业务路由、ORM、模板引擎、CGI/SSI、反向代理、负载均衡、HTTP/2/3 或 Nginx 级运维能力；不把第三方类型暴露到 DSL/IDL/C ABI/SDK；不保留运行时隐式 raw-socket fallback；不安装系统工具、不修改系统环境、不 push/tag/publish/release。

**Standard Web 边界**：本计划不新增、不扩展也不删除 RFC-0007 已接受且当前 Runtime 已实现的 Gateway 兼容面。浏览器 HTTP/WS Client 继续使用原生 Provider；`placement=local` 或其他当前宿主无直接能力的调用必须返回全局 `OFSN_ERR_NOT_SUPPORTED (-5)`，不得自动改为 Gateway；调用方显式选择 `gateway`，或显式选择既有 `auto` 且已配置并授权 Gateway 时，保持历史确定性路由和回归测试，但不得称为浏览器本地 Server。Gateway 缺失、未授权或不可用时 fail-fast，本计划不为其增加新中转实现。

## reuseDecision [既有方案复用与新版本判定]

| 判断项 | 结论 | 论证 |
|---|---|---|
| RFC-0007 / `SPEC-Runtime-PAL` | 直接复用 | 已接受并冻结 `libuv`、`libcurl`、CivetWeb、Mbed TLS 的 Provider 分工，无需重新发明选型 |
| `0003` V2.2 transport 计划 | 复用技术边界和测试向量 | 它已规定 DNS/TCP/UDP 优先使用 `libuv`，但其目标版本与 leaf receipt 属于 `2.2.0`，不能承载迁移后的新 source/artifact digest |
| `0004` V2.3 HTTP 计划 | 复用 HTTP Client API 与 `libcurl` 方向 | 当前实现仍有 WinHTTP/POSIX 自实现差距；迁移后必须生成新的 HTTP receipt |
| `0006` V2.5 Server 计划 | 复用 placement、frame、CivetWeb 与 Gateway 边界 | 其目标版本为 `2.5.0`，不能回写为 `2.7.0` 的 Provider 完成证据 |
| `0007` V2.6 family integration | 不写入实现任务，只作前序证据 | `0007` 明确只做 family 聚合和候选，不允许混入 Provider 功能改动 |
| 本计划 `0008` | 新建迁移执行卡 | 代码、第三方依赖、Native 二进制和 package hash 都会变化，旧 `2.2`–`2.6` receipt 必须判 stale 并在新版本重新验收 |

本计划不是第二套 API 或架构真源：公开字段仍以 `docs/network/spec/0001`–`0008` 和 `.ofsl.ts` 为准；本文只冻结 Provider 迁移差异、内部 SPI 目标及新的验收条件。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 文件或模块 | 计划变更 |
|---|---|
| `cpp/pal/network/**` | 引入统一 Native runtime、`libuv` transport、`libcurl` client 和 CivetWeb server adapter，移除生产编译中的直接 socket/协议自实现 |
| `cpp/core/network_dns/**`、`network_tcp/**`、`network_udp/**` | 保留参数归一、状态、超时、错误和资源语义；仅调整内部 Provider completion 协作 |
| `cpp/core/network_http/**`、`network_websocket/**` | 保留 OFSL exchange/connection 状态、顺序、limits 与稳定错误映射；删除由 `libcurl` 承担的 Native wire/parser 语义 |
| `cpp/core/network_server/**` | 保留 listener/session/frame、顺序、limits 和稳定错误映射；按 Phase 0 协议所有权 Decision 消费 CivetWeb 结构化事件 |
| `ofsl/dsl/modules/network_server/network_server.ofsl.ts` | Provider 迁移阶段不改；静态网站优先 only-add，旧调用方兼容失败则必须先走 breaking RFC |
| `CMakeLists.txt`、`cmake/ofsl-module.cmake` | 增加私有第三方 targets、按 contract unit 精确链接并隔离 Native/WASM |
| `scripts/cmake/module-third-party-build-plan.mjs`、Native 构建/打包脚本 | 增加受管 libuv/libcurl/CivetWeb 依赖计划、来源、hash、许可证和 artifact/SBOM 投影 |
| `third_party/**` 或项目既有 vendor 根 | 仅放固定版本、可离线验证的依赖源码/产物与 marker；最终目录由 Phase 0 inventory 决定 |
| `tests/modules/network/**`、`tests/build/**`、`tests/examples/**` | 增加 Provider provenance、竞态、协议、静态网站、安全、跨平台和 package-first 回归 |
| `examples/network-v2/**` | 保留七个既有 unit lane 与 family link 示例；聊天 Web/EXE 示例不属于本计划 Provider gate，另由 [`0009` Web/EXE 聊天集成方案](0009-network-v2-web-exe-chat-integration-plan.md) 独立实施 |
| `docs/network/**`、根进度/任务/日志索引 | 同步迁移状态、接口冻结、receipt 失效和验收结论 |

## architecture [Provider 分层、所有权和数据流]

### targetStack [目标栈]

```text
.ofsl.ts → Compiler → IR → VerifyIRPass → IDL → Generator
        → C ABI / C++ SDK / TS SDK
                    │
             Network Core 语义层
                    │
        OFSL-owned internal Provider SPI
          ├─ libuv: DNS / TCP / UDP / TCP Server / event loop
          ├─ libcurl: HTTP(S) / WebSocket Client
          ├─ CivetWeb: HTTP(S) / WebSocket Server / static site
          └─ Mbed TLS: 受管 TLS/证书后端或被 libcurl/CivetWeb 复用
```

### ownership [职责所有权]

| 层 | 必须拥有 | 禁止拥有 |
|---|---|---|
| 公开 DSL/IDL/C ABI/SDK | 方法、类型、权限、错误集合、resource 生命周期和跨语言语义 | `uv_*`、`CURL*`、`mg_*` 等第三方类型或配置字符串 |
| DSL/IDL + C API glue | `attributes.requires` 权限声明与公开入口检查 | 第三方 Provider 选择和协议状态机 |
| C++ Core | 输入归一、状态机、deadline、BUSY、cancel/dispose、limits、requestId/frame 顺序和稳定错误映射 | 读取 `ofsn_context_t` 做权限决策、Native socket/poll、CivetWeb callback 线程细节 |
| Provider SPI | 将 Core operation 映射到异步宿主 I/O；把 callback 归一为 OFSL completion/event | SDK Promise、业务路由、跨 unit handle 或静默 fallback |
| Third-party adapter | `libuv`/`libcurl`/CivetWeb 生命周期、线程亲和、buffer、Native wire codec 和协议 callback | OFSL 公开 ABI、权限决策、OFSL limits/顺序规则和产品业务 |

HTTP/WS 的“协议所有权”必须拆成两层：CivetWeb/libcurl 负责 Native wire 解析、编码、handshake 和 control frame；Core 负责公开 frame 的校验、大小限制、顺序、生命周期与稳定错误。Phase 0 的所有权结论已固化到 [`0001-network-native-http-websocket-provider-ownership.md`](../decision/0001-network-native-http-websocket-provider-ownership.md)；实现若无法保持公开语义，仍须先升级为 breaking RFC，禁止在 adapter 中暗改签名。

### runtimeModel [Native runtime 模型]

- `NetworkNativeRuntime` 由唯一的 Native common runtime target 创建，四个 Network profile 只能取得引用计数 lease，不得各自静态复制 loop owner；最终链接 inventory 必须证明每个进程只有一个 owner symbol。
- runtime 拥有可停止的 loop thread、command queue、timer/cancel bridge 和 handle registry；`acquire/release/start/shutdown` 必须线程安全。最后一个 lease 释放只触发 drain，显式 runtime shutdown 才停止接收命令、取消 operation、等待 CivetWeb callback、关闭全部 `uv_*` handle 并 join thread；shutdown 后的提交稳定失败，允许在全部资源释放后重新 acquire 新 generation。
- 所有 `uv_*` handle 只在所属 loop thread 创建、操作和 `uv_close`；request payload 与 write buffer 持有到 completion callback 返回。
- Core 的同步/operation 外观通过有界 completion queue 与 generation token 等待；timeout/cancel 后的 late callback 只能丢弃结果，不能访问已销毁 Core/resource。
- TCP read 使用受限 buffer queue 与 high/low water mark，在一次公开 `read` 完成后暂停或按配额续读；UDP 保持 datagram 边界、65507 上限和 truncation 可观察性。
- `libcurl multi` 必须由同一 libuv loop 的 socket/timer bridge 驱动，使用 `curl_multi_socket_action`；禁止在 loop thread 调用阻塞式 `curl_easy_perform`。operation、buffer、cancel、cleanup 与 late callback 统一绑定 generation。
- CivetWeb callback 只生产内部结构化 event；HTTP adapter 必须以有界 CivetWeb worker 在 callback 有效期内等待 `session.write()`、timeout 或 cancel，并在 callback 返回前发送响应，禁止阻塞 libuv loop。HTTP keep-alive connection、requestId、WebSocket session、response timeout/backpressure 和 close event 必须有稳定映射。
- 最终生产配置每个能力只允许一个 Native backend；旧实现只留在 Git 历史，不提供运行时自动降级。

## apiContract [公开 API 与内部 SPI]

### publicApiFreeze [公开 API 保持不变]

下表只是公开面概览，不替代精确签名。Provider-only 阶段以当前 live `.ofsl.ts`、IDL、C 头、生成 TS 声明和生成 C++ 头组成 `publicSchemaDigest`，冻结完整参数顺序、`ofsn_context_t` 位置、C symbol、namespace、返回类型和 operation/resource 生命周期；现有 spec 与生成物的 `take_u64/take_scalar`、namespace 等漂移单独登记，迁移中不得顺手改动。运行时 identity/version/limitations 不进入该 digest，另形成 `providerProvenanceDigest` 和 runtime receipt。

| 模块 | 保持的公开 API |
|---|---|
| Capability | `Network.info()` 与 `NetworkProviderIdentity` / capability snapshot |
| DNS | `DNS.resolve(hostname, options)` 及 resolve operation 的 poll/take/cancel/destroy |
| TCP | `TCP.connect(options)`；`TCPSocket.read/write/info/dispose` |
| UDP | `UDP.bind(options)`；`UDPSocket.read/write/info/dispose`；`UDPDatagram.truncated` |
| HTTP Client | `HTTP.execute/open`；`HTTPExchange.write/read/info/cancel/dispose` |
| WebSocket Client | `WebSocket.connect`；`WebSocketConnection.read/write/info/close/dispose` |
| Server | `Server.listen`；`NetworkListener.accept/info/dispose`；`NetworkSession.read/write/info/close/dispose` |
| Server frame | `tcp`、`http_request`、`http_response`、`websocket` 四种 tagged frame |
| 全局语义 | 现有 `ofsn_status_t`、`ofsn_context_t` 权限、两阶段 buffer、operation/resource 生命周期和 C++ RAII |

### internalSpi [内部 C++ SPI 目标]

以下是本计划冻结的内部接口形状；允许在实现审查中调整私有类型名，但不得改变其职责或向公开头泄漏第三方类型。

```cpp
enum class NativeServerProtocol { TCP, HTTP, WebSocket };

class NetworkNativeRuntime final {
public:
  RuntimeLease acquire();
  void submit(RuntimeLease lease, std::unique_ptr<NativeCommand> command);
  void shutdown() noexcept;
};

NetworkNativeRuntime& networkNativeRuntimeOwner();

std::unique_ptr<NetworkServerProviderListener> listenNativeServer(
    const ofsn_context_t* context,
    NetworkProviderMode requested,
    NativeServerProtocol protocol,
    const ServerProviderEndpoint& endpoint,
    const ServerProviderTLSOptions& tls,
    const ServerProviderLimits& limits);
```

Provider 对 Core 只返回 OFSL-owned value/completion/event：

| 内部类型 | 必需内容 |
|---|---|
| `NativeCompletion<T>` | operation id、generation、status、可选 value；不含第三方 handle |
| `ServerProviderEvent` | listener accept/error、session open、TCP data/EOF/error、HTTP request、WS handshake/message/control/fragment、session close；含 listener/session/request/generation identity、protocol、data/end 和 close reason |
| `ServerProviderResponse` | TCP data/end、HTTP status/headers/data/end/complete/error/cancel、WS message/control/close；必须关联 sessionId/requestId/generation 并支持 backpressure |
| `ProviderOperationControl` | deadline、cancel flag、generation；统一替代各文件重复 control |
| `NetworkProviderIdentity` | `name` 应可观察为 `libuv`、`libcurl` 或 `civetweb`，version 来自固定构建元数据 |

### civetWebCompatibilityGate [CivetWeb 接口兼容门]

1. 实施前先用 pinned CivetWeb 版本做最小 spike，并输出状态/事件 Decision：TCP connection 建立时创建 session；HTTP 第一个 request 到达时创建 logical session；keep-alive 多请求复用同一 session；WS upgrade 前后保持 identity。
2. 完整实现后的统一验收必须覆盖 `accept` timeout、callback 内有界等待 `session.write()`、request correlation、response timeout/backpressure、keep-alive 多请求、WS upgrade/control/fragment、listener dispose 时 callback drain 和 late close。
3. 若 spike 能满足上述语义，DSL/IDL/C ABI/SDK 禁止变化；HTTP/WS wire 归第三方，Core 的公开 frame 校验、limits、顺序和错误语义保持不变。
4. 只有 spike 证明无法维持 session identity、accept 或 streaming 语义时，才允许另建 `DecisionV1` 与 breaking RFC；候选替代为 `NetworkListener.nextEvent()` + `NetworkServerEvent`，不得在本计划中偷偷改签名。

### staticSiteApi [基础静态网站兼容门 API]

现有 API 能做可编程 HTTP 后端，但无法表达 document root。以下只是待验证的首选接口，不得在兼容门通过前宣称 add-only 或 contract-ready：

```ts
export interface NetworkStaticSiteOptions {
  documentRoot: string;
  mountPath: string | null;
  indexFiles: string[] | null;
  directoryListing: boolean | null;
  applicationFallback: boolean | null;
}

export interface NetworkListenOptions {
  // 提案：现有字段保持原顺序，新字段只追加到末尾。
  staticSite: NetworkStaticSiteOptions | null;
}
```

兼容门必须先证明：新 TS 构造器可省略该参数并自动补 `null`、C++ value 默认空、旧 JSON payload 缺字段可按 `null` 解码、C/IDL ABI only-add。因为 OFSL 当前 `T | null` 仍要求字段存在，若 Generator/IDL 规则不能提供这些兼容包装，本提案必须转为 breaking Decision/RFC，不能冒充源码兼容。

语义冻结：仅 Native + local placement 可启用，Standard Web/WASM 或 gateway 必须返回全局 `OFSN_ERR_NOT_SUPPORTED (-5)`，无权限 host root 返回 `OFSN_ERR_PERMISSION_DENIED`；权限由 DSL `attributes.requires` 与 C API glue 检查。`documentRoot` 必须是 policy 允许的绝对路径；`mountPath` 是有长度上限的绝对 URL path，`indexFiles` 只允许有限个 basename。默认 `mountPath=/`、`indexFiles=[index.html,index.htm]`、`directoryListing=false`、`applicationFallback=true`。只响应 GET/HEAD，其他方法进入既有 app fallback 或稳定 405。

Provider 在 listen 与 open 时执行 canonical root containment，并阻断 `..`、编码 traversal、混合 slash、大小写折叠逃逸、symlink/junction/reparse point、NTFS ADS、dotfile 和 TOCTOU。命中现有文件时由 CivetWeb 返回 MIME/index；未命中且允许 fallback 时产生现有 `http_request` frame。CGI/SSI、目录列表、动态插件默认禁用；限制项进入 capability snapshot。

该扩展必须从 `.ofsl.ts` 进入 Compiler/IR/IDL/Generator，更新 contract minor/package/baseline/readback；禁止用环境变量或 CivetWeb option 字符串形成第二公开接口。它是独立后置 `NETWORK_STATIC_SITE_GREEN`，不阻断 Provider-only 的 `NETWORK_NATIVE_PROVIDER_GREEN`；两者都通过后才可声明 `NETWORK_NATIVE_WEB_SERVER_GREEN`。

权限与版本域：静态站点除既有 `network.server.listen` 外必须声明新的 `network.server.static_site` scope，并同步 permission registry/negative gate；不得借用 filesystem unit 或形成跨 unit resource。Provider-only 迁移保持现有 DSL contract/version 和 IDL schema version，只有 profile/artifact/package version 为 `2.7.0`；静态站点若兼容门通过，则 `network_server` contract minor 从 `2.5.0` 升为 `2.6.0`，四个物化包仍统一为 `2.7.0` 并使用同版本依赖。兼容门失败则版本由 breaking RFC 重定，禁止沿用上述 minor。

## dependencyPlan [依赖、构建和供应链]

| 要求 | 可判定规则 |
|---|---|
| 本地盘点 | 实现前只读盘点仓库、项目工具目录、CMake package/config 和既有 vendor；存在合规实例时优先复用，不安装或修改 PATH |
| 固定来源 | 每个依赖记录 upstream release/commit、源码 SHA-256、许可证、NOTICE、补丁 hash 和构建选项 |
| 离线构建 | 正式 CMake 禁止运行时 `FetchContent`/curl/git clone；依赖必须由受管 vendor marker 或显式本地 source root 提供 |
| 链接闭合 | 三个新增依赖构建为随 SDK 打包的固定私有静态库；物化 Config 创建内部 imported targets，并由公开 OFSL target 传递链接，但不传播第三方 include/defines；动态例外必须同时打包 runtime artifact |
| 双轨隔离 | CMake 必须维护显式 Native/WASM source set；adapter 仅在 `NOT EMSCRIPTEN` 编译，WASM source/symbol inventory 不得出现 `uv_*`、`CURL*`、`mg_*`，禁止只靠源码 `#ifdef` |
| TLS | `libcurl` Client 复用受管 Mbed TLS；CivetWeb 编译同一受管 target，但 Server 在缺少 secret-ref resolver 时继续脱敏返回 `OFSN_ERR_NOT_SUPPORTED (-5)`，禁止把 ref 当路径或宣称 HTTPS/WSS 可用 |
| CivetWeb 文件引擎 | vendored CivetWeb target 不得定义 `NO_FILES` 或 `NO_FILESYSTEMS`，必须保留上游静态文件实现；这只恢复 Native backend 编译能力，未通过 `staticSite` 兼容门前不得传入 `document_root`、不得宣称静态站点公开能力已启用 |
| fail-closed | Native unit 显式启用时，其 source/hash/marker/target 任一缺失均 `FATAL_ERROR`；Resolver 按 unit/backend 返回可用性，禁止“编译成功但 backend 缺失”；WASM 独立检查且不要求 Native 依赖 |
| Resolver 映射 | `network_dns/tcp/udp` 与 server TCP 要求 libuv，HTTP/WS Client 要求 libcurl，server HTTP/WS 要求 CivetWeb；对应 marker 不合法时 Native 返回全局 `OFSN_ERR_NOT_SUPPORTED (-5)` 而非宣称可用，模块本地重复错误码只登记既有漂移且本迁移不顺手改码 |
| 供应链产物 | package/manifest/SBOM 必须记录第三方版本、许可证和静态/动态链接关系；hash 变化使旧 receipt 失效 |
| 治理 | upstream 源码的审计例外必须按目录、规则、原因和 expiry 窄范围配置；禁止改名或混淆协议关键字规避审计 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### providerMigration [Provider 迁移阶段]

- [x] Phase 0：已冻结 `2.7.0` live publicSchemaDigest，闭合 libuv/libcurl/CivetWeb/Mbed TLS 的 version/license/hash/marker/patch inventory、协议所有权 Decision 与 third-party/source-split/readback RED→GREEN。
- [x] Phase 1：已以 `libuv` 实现 DNS/TCP/UDP 的 loop、I/O、deadline/cancel/dispose/race，公开 DSL/IDL/C ABI/SDK 未因 Provider identity 改动。
- [x] Phase 2：已以 `libuv` 实现 TCP Server listener/session，并闭合 accept/read/write/EOF/backpressure/maxSessions/close/dispose；旧 socket listener 已退出生产 source set。
- [x] Phase 3：已以 CivetWeb 有界 worker/event bridge 承载 Native HTTP/WS wire，Core 保留公开 frame/limit/顺序/错误语义；TLS ref 缺少受管 resolver 时稳定 `NOT_SUPPORTED`。
- [x] Phase 4：已以 libcurl multi + libuv socket/timer bridge 替换 HTTP/WS Client 自实现，HTTP 与 WebSocket 真实 loopback 均通过且未回退旧实现。
- [ ] Phase 5：独立验证 `staticSiteApi` 的源码/ABI兼容门；通过则走 DSL→IR/IDL→Generator only-add，失败则先建 breaking Decision/RFC；完成 Native fixture 与 Windows 路径安全测试。
- [x] Phase 6：旧 resolver/raw socket/HTTP parser/WebSocket handshake/frame 已退出生产 source set；source/symbol inventory 证明 Native legacy implementation hit、WASM Native Provider hit 和 family consumer implementation hit 均为 0。
- [x] Phase 7：已复用现有 CMake/Generator/pack/materialize 链重建四 profile，并通过逐 unit、七 lane、family C++ EXE、TS/WASM、Gateway 与三浏览器消费者；静态站点仍归 Phase 5。
- [x] Phase 8：按维护者收窄后的 required matrix，在 Windows x86_64 与 Linux x86_64 形成新 runtime receipt；Linux ARM64、macOS x64/ARM64 明确移出本轮范围，未复用 `2.6.0` receipt。
- [x] Phase 9：`ci:fast` 16/16、full CI 27/27、license/SBOM/readback及changed-set AIAudit blocking 0已通过；源码提交`0c8811a06fc29e128dee5756dbf3793cec1c7716`上的family consumer与10项制品hash readback复验通过，形成clean `S_provider→F_provider`证据归档。

## acceptanceCriteria [专项验收矩阵]

| 标记 | 必须通过的证据 | 禁止替代 |
|---|---|---|
| `NETWORK_PROVIDER_DEPENDENCY_GREEN` | 三个新增依赖和既有 Mbed TLS 的固定版本/hash/license/vendor marker、离线 CMake、静态链接闭合、SBOM/readback及缺依赖配置失败 | 系统 PATH 上偶然存在的库或构建时联网下载 |
| `NETWORK_PUBLIC_API_COMPAT_GREEN` | Provider-only 的 publicSchemaDigest 不变；providerProvenanceDigest/runtime receipt 单列；现有 spec/generated 漂移已登记 | 只比较方法名、把 identity 值混进 schema digest 或只跑编译 |
| `NETWORK_LIBUV_GREEN` | DNS family/maxResults、TCP noDelay/keepAlive、UDP reuse/broadcast 及 IPv4/IPv6、partial I/O、EOF、datagram、timeout/cancel/dispose/race；真实 identity | 静态源码包含 `uv_` 字样 |
| `NETWORK_CIVETWEB_GREEN` | HTTP keep-alive、多请求顺序、chunked、body limits、WS text/binary/fragment/ping/pong/close、worker timeout/drain 与 session lifecycle；TLS terminate 另验脱敏 `NOT_SUPPORTED` | 仍由 OFSL Core 自行解析 HTTP/WS 的 loopback，或把仅编译 Mbed TLS 当成 HTTPS/WSS 运行证据 |
| `NETWORK_LIBCURL_GREEN` | HTTP max bytes/redirect/version/decompress/proxy/cookies/body/setCookies/stream/TLS/cancel，WS headers/subprotocol/maxMessage 与 parity；HTTP2 不支持时明确 limitation/NOT_SUPPORTED | 仅 HTTP happy path或把HTTP/1.1伪装成HTTP2 |
| `NETWORK_STATIC_SITE_GREEN` | 兼容 Decision 后由真实 Native EXE 托管 HTML/JS/CSS/图片并由浏览器访问；GET/HEAD/index/MIME/fallback、Windows traversal/reparse/ADS/TOCTOU 负例 | Node `http.createServer` fixture 或业务代码手写文件响应 |
| `NETWORK_PROVIDER_CONSUMER_GREEN` | package-first TS/WASM、source-free C++ unit EXE、四 target family EXE 与既有 Gateway/diagnostic consumers；implementation source hits=0 | 直接引用 `cpp/core`/`cpp/pal` 的测试，或把缺少聊天程序当作本 gate 已完成 |
| `NETWORK_WASM_ISOLATION_GREEN` | WASM source/symbol/link inventory 不含 libuv/libcurl/CivetWeb 且 Standard Web 回归通过 | 仅依赖 `#ifdef` 或跳过链接检查 |
| `NETWORK_STANDARD_WEB_UNCHANGED` | 浏览器 HTTP/WS 原生 Provider、Web local 稳定 `OFSN_ERR_NOT_SUPPORTED (-5)`、显式既有 Gateway 回归均通过；无新增 Gateway 实现 | 把远端 listener 称为本地 Server，或为本迁移扩展 Gateway |
| `NETWORK_NATIVE_PROVIDER_GREEN` | dependency/API/libuv/libcurl/CivetWeb/consumer/WASM isolation 通过，Windows/Linux x86 required receipts 与三浏览器通过，changed-set blocking 0 | 以 static-site、ARM64/macOS或clean archive未完成阻断本轮 Provider-only 本地候选，或复用旧 receipt |
| `NETWORK_NATIVE_WEB_SERVER_GREEN` | `NETWORK_NATIVE_PROVIDER_GREEN` 与独立 `NETWORK_STATIC_SITE_GREEN` 均通过 | 只证明可编程 HTTP backend |

必测负例包括：无权限、非法 UTF-8/endpoint/URL、DNS NXDOMAIN、连接拒绝、timeout 后 late callback、并发同向 BUSY、cancel/dispose 竞态、UDP oversize/truncate、HTTP 超限 header/body、畸形 WS frame、TLS ref 缺失、Server 超额 session、静态路径逃逸和关闭期间 callback。

CivetWeb 将 chunked request 解码为既有 `http_request(data,end)` 是 wire 透明的兼容能力扩展；允许既有 `http_response(data,end=false)` 真正分段发送，是对当前拒绝实现的兼容修复。二者必须受现有 body/frame limit、requestId 顺序、buffer/backpressure 约束，并在 Phase 0 Decision 登记，不得据“签名未变”跳过行为审查。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| M0 | 方案和依赖冻结 | 1 个批次 | 本计划、依赖 inventory、RED、API digest |
| M1 | libuv transport | 1–2 个批次 | Native runtime、DNS/TCP/UDP/TCP Server |
| M2 | CivetWeb Server | 1–2 个批次 | compatibility proof、HTTP/WS有界worker/event bridge、TLS ref缺口判定 |
| M3 | libcurl Client | 1–2 个批次 | HTTP/WS Client adapter 与 parity tests |
| M4 | 基础静态网站 | 1 个批次 | 兼容门/必要 RFC、静态站点 EXE/browser smoke |
| M5 | 全链物化与验收 | 1–2 个批次 + 外部 runner | 四 profile、消费者、五平台 receipts、S/F 归档 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解与停止条件 |
|---|---|---|
| libuv loop thread affinity | 跨线程操作 handle 可导致崩溃/UAF | 所有 handle 由 runtime loop owner；TSAN/ASAN 或平台等价竞态测试未过则停止 |
| timeout/cancel 的 late callback | 已释放 operation/resource 被回调访问 | generation token + shared operation state；dispose 压测必须证明 callback drain |
| 持续 read 与公开单次 read 不同 | 内存无界或语义漂移 | 有界 queue、water mark、read_stop/resume，并用现有向量对比 |
| CivetWeb callback 与 `accept()` 模型差异 | worker 被长期占用或公开语义漂移 | 有界 worker/queue、响应 timeout、dispose 唤醒与统一压力验收；不在实现中暗改公开 API |
| HTTP/WS 协议所有权重复 | 两套 parser/state 产生分叉 | Native production source inventory 必须证明自实现 wire codec 退出编译 |
| libcurl WS 版本能力不满足 | 无法替换 WebSocket Client | 固定版本能力实测；不足则该 feature blocked，不用自实现冒充完成 |
| Server TLS ref 无受管 resolver | 把 ref 当路径会越权并泄漏秘密 | terminate 保持脱敏 NOT_SUPPORTED；新增 resolver 必须另走 Runtime/PAL RFC |
| 静态文件路径逃逸 | 泄露 root 外文件 | canonical root containment、symlink/dotfile 默认拒绝、专门攻击向量 |
| 大型 vendor/产物进入 Git | 仓库膨胀和供应链不透明 | 先遵守现有 vendor/SDK 跟踪惯例；每个大文件有来源/hash/用途和审查记录 |
| 旧 receipt 被误复用 | 错误宣称 GREEN | 所有 Provider/native/package hash 变化后旧 receipt 明确 stale，创建新 version bucket |
| AIAudit changed-set 治理漂移 | 无法正常 commit/正式验收 | 已以两个独立治理baseline提交闭合；后续只允许窄范围例外，不改名、混淆 SHA-1 或使用 `--no-verify` |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### providerPolicies [Provider 迁移约束]

- policy/reuse-without-history-rewrite: RFC-0007及`0003`/`0004`/`0006`的技术边界必须复用，但`2.2`–`2.6`历史receipt不得回写或重绑定到`2.7.0`; bind=feature/provider-plan,feature/provider-integration
- policy/public-api-freeze-first: Provider-only迁移必须保持DSL/IDL/C ABI/TS/C++公开签名与顺序不变，任何breaking只能在CivetWeb兼容spike失败后通过独立Decision和RFC; bind=feature/public-api-compat,feature/civetweb-server
- policy/provider-ssot: 权限由DSL/IDL声明并由C API glue检查，Core拥有状态生命周期limits顺序和稳定错误，第三方仅在PAL adapter承载宿主I/O与Native wire且类型不得泄漏; bind=feature/libuv-transport,feature/libcurl-client,feature/civetweb-server
- policy/no-native-self-wire: 最终production source set不得包含OFSL自实现DNS worker/raw socket HTTP parser/WebSocket handshake SHA-1/frame或HTTP/WS Server parser; bind=feature/libuv-transport,feature/libcurl-client,feature/civetweb-server
- policy/no-runtime-fallback: 每个Native能力最终只允许一个确定backend，依赖缺失必须fail-closed，不得运行时回退旧raw实现; bind=feature/provider-dependencies,feature/provider-integration
- policy/offline-pinned-dependencies: 三个新增依赖及既有Mbed TLS必须固定来源版本hash许可证链接方式和构建选项，正式构建不得联网且必须进入SBOM; bind=feature/provider-dependencies
- policy/static-site-gated-secure: 静态站点API须先通过旧调用方兼容门否则转breaking RFC，且仅Native local及Windows路径安全负例通过后启用; bind=feature/static-site-api
- policy/native-wasm-source-isolation: Native与WASM必须使用独立source set且WASM不得链接或暴露uv/CURL/mg符号; bind=feature/provider-dependencies,feature/provider-integration
- policy/real-provider-evidence: Provider完成必须由真实identity、运行行为、source/symbol inventory与package-first consumer共同证明，不接受源码关键字或mock; bind=feature/libuv-transport,feature/libcurl-client,feature/civetweb-server,feature/provider-integration
- policy/receipts-rebuilt: 所有Native/package变化必须生成`2.7.0`新leaf/aggregate/platform receipts并绑定clean `S_provider→F_provider`; bind=feature/provider-integration
- policy/no-release-authority: 本计划只授权本地开发和验收文档，不授权push/tag/publish/release; bind=feature/provider-plan,feature/provider-integration

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### providerFeatures [Provider 功能]

- feature/provider-plan: done: 已建立2.7.0迁移与验收方案; type=doc; files=docs/network/plan/0008-network-v2-7-native-provider-migration-plan.md; tests=docs/network/plan/0008-network-v2-7-native-provider-migration-plan.md
- feature/provider-dependencies: done: 依赖锁许可证补丁与SBOM已readback; type=config; files=cmake/ofsl-module.cmake,scripts/cmake/module-third-party-build-plan.mjs,third_party,reports/network/2.7.0/provider-sbom.json; tests=tests/build/moduleThirdPartyBuildPlan.test.mjs
- feature/public-api-compat: done: 115个公开文件已形成独立digest; type=code; files=ofsl/dsl/modules,ofsl/idl,reports/network/2.7.0/public-schema-digest.json; tests=tests/modules/network/integration.test.mjs
- feature/libuv-transport: done: libuv已承载DNS TCP UDP和TCP Server; type=code; files=cpp/pal/network,cpp/core/network_dns,cpp/core/network_tcp,cpp/core/network_udp,cpp/core/network_server; tests=tests/modules/network
- feature/libcurl-client: done: libcurl multi与libuv bridge已承载HTTP和WS Client; type=code; files=cpp/pal/network,cpp/core/network_http,cpp/core/network_websocket; tests=tests/modules/network/http.test.mjs,tests/modules/network/websocket.test.mjs
- feature/civetweb-server: done: CivetWeb有界worker桥已承载HTTP和WS Server; type=code; files=cpp/pal/network,cpp/core/network_server; tests=tests/modules/network/server.test.mjs
- feature/static-site-api: pending: 独立兼容门与Native安全fixture待实施; type=code; files=ofsl/dsl/modules/network_server/network_server.ofsl.ts,cpp/core/network_server,examples/network-v2; tests=tests/modules/network/server.test.mjs
- feature/provider-integration: done: x86运行、inventory、三浏览器、changed-set审计及clean源码提交回读均已通过; type=code; files=dist/sdk,examples/network-v2,reports/network/2.7.0; tests=scripts/examples/network-v2/run-family-consumers.mjs,tests/browser/check-network-v2-standard-web.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### providerRecords [Provider 记录]

- test/provider-source-archive-binding: pass: clean源码提交0c8811a06fc29e128dee5756dbf3793cec1c7716上family consumer exit 0且10项制品hash逐项匹配，publicSchemaDigest保持efab02ec，Provider来源摘要重算为b42092a3; covers=policy/public-api-freeze-first,policy/receipts-rebuilt,policy/real-provider-evidence; reviewed=Codex; datetime=2026-09-03T19:31:38+08:00
- test/provider-final-changed-set-audit: pass: 两个治理baseline提交与源码提交均经hook，源码提交changed-set blocking 0、warning 81且pre-existing warning 6，未使用no-verify; covers=policy/no-release-authority,policy/offline-pinned-dependencies,policy/real-provider-evidence; reviewed=Codex; datetime=2026-09-03T19:20:00+08:00
- test/provider-feature-test-bindings: pass: 五个done code feature的精确测试路径均由x86 runtime验收覆盖; tests=tests/modules/network/integration.test.mjs,tests/modules/network,tests/modules/network/http.test.mjs,tests/modules/network/websocket.test.mjs,tests/modules/network/server.test.mjs; covers=policy/public-api-freeze-first,policy/provider-ssot,policy/real-provider-evidence; reviewed=Codex; datetime=2026-09-03T18:45:00+08:00
- test/provider-migration-x86-runtime: pass: Windows/Linux x86真实Native及family consumer、四profile、Chromium/Firefox/WebKit、ci:fast 16/16和full CI 27/27通过，静态站点与ARM64/macOS不在本轮required matrix; tests=scripts/examples/network-v2/run-family-consumers.mjs,tests/browser/check-network-v2-standard-web.mjs; covers=policy/no-native-self-wire,policy/no-runtime-fallback,policy/receipts-rebuilt,policy/real-provider-evidence; reviewed=Codex; datetime=2026-09-03T14:36:58+08:00
- test/provider-plan-document-gate: pass: 本文及六份同步文档diagnose有效且最终proof refresh成功0 warning; covers=policy/reuse-without-history-rewrite,policy/no-release-authority; reviewed=Codex; datetime=2026-09-02T19:41:37+08:00
- test/provider-plan-independent-audit: pass: 三个只读子代理核对Native/API/治理，确认Provider-only公开面可冻结且静态站点须另过兼容门; covers=policy/reuse-without-history-rewrite,policy/public-api-freeze-first,policy/provider-ssot; reviewed=Codex; datetime=2026-09-02T19:18:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

`NETWORK_NATIVE_PROVIDER_GREEN/NETWORK_FAMILY_X86_GREEN`。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

本轮Provider-only迁移与收窄后的x86验收已闭合；聊天 Web/EXE 示例不属于本计划 Provider gate，后续由 [`0009` Web/EXE 聊天集成方案](0009-network-v2-web-exe-chat-integration-plan.md) 独立实施；保持静态站点、ARM64、macOS、push、tag、publish与release在各自门外。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Native DNS/TCP/UDP/TCP Server 已迁移到 libuv，HTTP/WS Client 已迁移到 libcurl multi + libuv bridge，HTTP/WS Server 已迁移到 CivetWeb 有界 worker bridge；旧 Native wire 和 raw socket 路径已退出生产 source set。四 profile `2.7.0`、Windows/Linux x86 Native 与 family consumer、Chromium/Firefox/WebKit、focused 73/73、`ci:fast` 16/16、full CI 27/27及供应链/readback均通过。治理baseline与源码提交均通过hook，changed-set blocking 0；clean源码提交上的family consumer和10项制品hash回读再次通过，签发本地x86 Provider候选。聊天 Web/EXE 示例尚未完成且不属于本 Provider gate，详见 [`0009` Web/EXE 聊天集成方案](0009-network-v2-web-exe-chat-integration-plan.md)；静态站点、ARM64、macOS与release均未宣称，push/tag/publish/release未获授权也未执行。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.7 | 2026-09-04 | 修正 Provider consumer gate 不含未实现聊天；聊天后续方案移至 [`0009`](0009-network-v2-web-exe-chat-integration-plan.md)。
- 1.6 | 2026-09-03 | 治理baseline、changed-set审计与clean源码提交复验闭合，签发本地x86 Provider候选并保持release边界。
- 1.5 | 2026-09-03 | 完成Native Provider迁移、x86与三浏览器验收、四profile和供应链证据；候选受AIAudit治理baseline commit阻塞。
- 1.4 | 2026-09-03 | CivetWeb 保留上游文件引擎以满足基础静态站点后端前提；未越过 `staticSite` 兼容门或提前启用公开配置。
- 1.3 | 2026-09-02 | 依据pinned CivetWeb callback生命周期改为有界worker桥，并明确Server TLS ref无resolver时保持NOT_SUPPORTED。
- 1.2 | 2026-09-02 | 对齐既有Gateway兼容边界，锁定Web local与Provider缺失使用全局OFSN_ERR_NOT_SUPPORTED(-5)，不新增中转范围。
- 1.1 | 2026-09-02 | 吸收三路反审，补Runtime唯一所有权、事件时序、WASM隔离、链接闭合、权限归属和静态站点兼容门。
- 1.0 | 2026-09-02 | 基于三路独立核查建立Native Provider迁移、公开API冻结、静态网站兼容提案、依赖治理与全新验收矩阵。
- 0.1 | 2026-09-02 | 创建最小 PlanV1 骨架。
