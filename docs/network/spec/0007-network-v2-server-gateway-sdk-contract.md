---
id: ofsl-network-v2-server-gateway-sdk-contract
protocol: aiep@1.0
template: ArchitectureV1
type: doc.architecture
status: active
module: network
version: "1.9"
datetime: "2026-09-28T08:28:24+08:00"
---

# title [network V2 Server 与 Gateway 跨语言 API 契约]
> 要求：用一句话概括本文档描述的架构对象。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

冻结 Server/Gateway placement、权限前置与跨语言接口；区分目标合同和当前宿主实现，不作为真实部署或安全隔离验收。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `versionNaming` | 版本与命名 |
| `overview` | 概述 |
| `componentMap` | 组件地图 |
| `dataFlow` | 数据流 |
| `trustBoundary` | 信任边界 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[network V2 公共 API 与并行开发契约](0001-network-v2-api-contract.md)

## versionNaming [版本与命名]
> 要求：说明本架构文档遵循的版本规约与命名约定。包括版本号格式、命名空间、术语缩写表。

公开 façade 固定为 `Server`，资源为 `NetworkListener` 和 `NetworkSession`；C++ namespace 为 `openfsn::network`，TypeScript 入口为 `@openfsn/ofsl-network-server`，C ABI 使用 `ofsn_server_*`，统一 C/C++ 库为 `ofsl_network_server` / `ofsl_network_server_static`。Gateway 是部署基础设施，不新增公开 `WebGateway` SDK 类。

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

冻结 Server/Gateway 的 C ABI、C++、TypeScript、Core owner、统一库与完整 listener/session 使用示例，并保证 local/gateway placement 共享同一公开 API。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

本地与 Gateway placement 必须共享同一公开 API 和 Core 语义。Gateway 只替换 Provider transport 和 resolved placement，不能形成第二套 `Server`、HTTP 或 WebSocket Core。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

V2.5 实现者、Gateway/Provider/CMake 维护者、示例作者和独立验收者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 TCP、HTTP、WebSocket session 和 Gateway placement；不覆盖路由框架、负载均衡、业务鉴权、反向代理产品或任意目标转发。TLS 仅接受 secret reference，禁止明文证书私钥进入 DSL、SDK、日志、示例或 receipt。

## componentMap [组件地图]
> 要求：列出架构内所有组件，给出每个组件的职责、输入、输出、依赖关系。可用列表或表格组织。复杂组件可用 ### subId [本地化标题] 拆子节。

### publicIdentity [公开身份]

| 维度 | canonical | 禁止 |
|---|---|---|
| TypeScript | `Server`、`NetworkListener`、`NetworkSession` | `NetworkServer`、公开 `WebGateway` 第二 API |
| C++ | `<OpenFSN/OFSL/Server.hpp>`、`<OpenFSN/OFSL/NetworkListener.hpp>`、`<OpenFSN/OFSL/NetworkSession.hpp>` | include Gateway service/Core/PAL |
| C ABI | `ofsn_network_server.h`、`ofsn_server_*` | Gateway transport handle/credential 外泄 |
| Native | `ofsl_network_server`、`ofsl_network_server_static` | `ofsl_network_server_cpp_sdk_static` |
| Gateway deployment | internal `@openfsn/ofsl-network-gateway` 或独立服务制品 | 被四个公开 SDK 依赖 |

C++ façade由 Generator 产生；out-of-line wrapper object 必须并入同一 server library，C/C++ consumer 链接该库。Gateway 配置通过受管 Provider/placement 配置按值进入 Core，公开 SDK 不导出运维 token、部署 URL 自动发现或任意代理方法。

### typescriptDeclarations [TypeScript 规范声明]

```ts
import type { Context } from "@openfsn/ofsl-runtime";
import type {
  IPEndpoint,
  NetworkHeaders,
  NetworkMessage,
  NetworkOperationOptions,
  NetworkProviderIdentity,
  NetworkProviderMode,
} from "@openfsn/ofsl-network";

export type NetworkServerProtocol = "tcp" | "http" | "websocket";
export type NetworkServerPlacement = "local" | "gateway" | "auto";

export interface ServerTLSOptions {
  mode: "disabled" | "terminate";
  certificateRef?: string;
  privateKeyRef?: string;
}

export interface NetworkServerLimits {
  maxSessions?: number;
  maxFrameBytes?: bigint;
  idleTimeoutMs?: number;
  acceptTimeoutMs?: number;
}

export interface NetworkListenOptions {
  protocol: NetworkServerProtocol;
  endpoint: IPEndpoint;
  placement: NetworkServerPlacement | null;
  tls?: ServerTLSOptions;
  provider?: NetworkProviderMode;
  limits?: NetworkServerLimits;
}

export interface NetworkListenerInfo {
  protocol: NetworkServerProtocol;
  endpoint: IPEndpoint;
  requestedPlacement: NetworkServerPlacement;
  actualPlacement: Exclude<NetworkServerPlacement, "auto">;
  provider: NetworkProviderIdentity;
  state: "listening" | "disposed" | "failed";
}

export interface NetworkServerReadOptions {
  maxBytes: number;
  timeoutMs?: number;
}

export interface NetworkSessionInfo {
  protocol: NetworkServerProtocol;
  peer: IPEndpoint;
  local: IPEndpoint;
  placement: Exclude<NetworkServerPlacement, "auto">;
  provider: NetworkProviderIdentity;
  state: "open" | "closing" | "closed" | "disposed" | "failed";
}
```

HTTP session进入`closing`、`closed`、`disposed`或transport close后，Provider必须在允许新请求绑定前移除物理connection映射及配额预留；任何迟到callback不得重新激活旧session。Provider可以请求transport进入must-close并执行有序半关闭，但最终connection释放仍由CivetWeb worker拥有，禁止回调内直接销毁活动connection。

### typescriptFrames [TypeScript frame union]

```ts

export type NetworkServerFrame =
  | { kind: "tcp"; data: Uint8Array; end: boolean }
  | {
      kind: "http_request";
      requestId: string;
      method: string;
      target: string;
      headers: NetworkHeaders;
      data: Uint8Array;
      end: boolean;
    }
  | {
      kind: "http_response";
      requestId: string;
      status: number;
      headers: NetworkHeaders;
      data: Uint8Array;
      end: boolean;
    }
  | { kind: "websocket"; message: NetworkMessage };
```

### typescriptClasses [TypeScript façade 与资源类]

```ts

export declare class Server {
  static listen(
    options: NetworkListenOptions,
    context?: Context,
  ): Promise<NetworkListener>;
}

export declare class NetworkListener {
  accept(options?: NetworkOperationOptions): Promise<NetworkSession>;
  info(): NetworkListenerInfo;
  dispose(): void;
}

export declare class NetworkSession {
  read(options: NetworkServerReadOptions): Promise<NetworkServerFrame>;
  write(frame: NetworkServerFrame, options?: NetworkOperationOptions): Promise<void>;
  info(): NetworkSessionInfo;
  close(code?: number, reason?: string): Promise<void>;
  dispose(): void;
}
```

`NetworkListener.dispose()` 中断 pending accept，但不销毁已接受 session。`NetworkSession.close()` 是 protocol-aware close；TCP/HTTP session 不接受 code/reason，WebSocket session 可使用受管 close code/reason。所有资源最终仍需 `dispose()`。

对于 HTTP，同一物理 keep-alive 连接只对应一个活动 session 和一次 `maxSessions` 计数；transport close 必须将该 session 标为关闭、摘除连接映射并唤醒 pending 操作。后续请求不得复用已 `disposed`/closed session；重复关闭回调必须幂等，不能重复释放配额或触发 use-after-free。

新物理连接在创建 session 前必须原子检查 `maxSessions`，超限时立即返回可观察的 `503` 并且不得登记、入队或占用配额。`maxSessions` 只限制业务 session；Provider 调度能力不得机械缩减为单 worker 而使第二连接在首连接存活期间无法得到拒绝响应。

默认 `provider="auto"`、`maxSessions=1024`、`maxFrameBytes=16777216`、`idleTimeoutMs=300000`、`acceptTimeoutMs=30000`；不得引入隐式无限值。placement 的 null=auto 兼容、必填约束、目标顺序及当前支持见本节 routeCompatibility。

`mode="terminate"`必须在bind前通过RFC-0022公开Context resolver解析`certificateRef/privateKeyRef`，校验证书与私钥配对并在每次resolve后精确release；ref不得解释为路径，材料不得进入SDK、日志或receipt。解析失败、材料非法或不匹配必须fail-closed且不得回退明文。

### cppDeclarations [C++ 规范声明]

```cpp
namespace openfsn::network {

enum class NetworkServerProtocol { TCP, HTTP, WebSocket };
enum class NetworkServerPlacement { Local, Gateway, Auto };
enum class ServerTLSMode { Disabled, Terminate };
enum class NetworkListenerState { Listening, Disposed, Failed };
enum class NetworkSessionState { Open, Closing, Closed, Disposed, Failed };

struct ServerTLSOptions {
    ServerTLSMode mode = ServerTLSMode::Disabled;
    std::optional<std::string> certificateRef;
    std::optional<std::string> privateKeyRef;
};

struct NetworkServerLimits {
    std::uint32_t maxSessions = 1024;
    std::uint64_t maxFrameBytes = 16777216;
    std::uint32_t idleTimeoutMs = 300000;
    std::uint32_t acceptTimeoutMs = 30000;
};

struct NetworkListenOptions {
    NetworkServerProtocol protocol;
    IPEndpoint endpoint;
    std::optional<NetworkServerPlacement> placement = std::nullopt;
    ServerTLSOptions tls;
    NetworkProviderMode provider = NetworkProviderMode::Auto;
    NetworkServerLimits limits;
};

struct NetworkListenerInfo {
    NetworkServerProtocol protocol;
    IPEndpoint endpoint;
    NetworkServerPlacement requestedPlacement;
    NetworkServerPlacement actualPlacement;
    NetworkProviderIdentity provider;
    NetworkListenerState state;
};

struct NetworkServerReadOptions {
    std::uint32_t maxBytes;
    std::uint32_t timeoutMs = 30000;
};

struct NetworkSessionInfo {
    NetworkServerProtocol protocol;
    IPEndpoint peer;
    IPEndpoint local;
    NetworkServerPlacement placement;
    NetworkProviderIdentity provider;
    NetworkSessionState state;
};
}
```

### cppFrames [C++ frame union]

```cpp
namespace openfsn::network {

struct NetworkTCPFrame {
    std::vector<std::byte> data;
    bool end;
};

struct NetworkHTTPRequestFrame {
    std::string requestId;
    std::string method;
    std::string target;
    NetworkHeaders headers;
    std::vector<std::byte> data;
    bool end;
};

struct NetworkHTTPResponseFrame {
    std::string requestId;
    std::uint16_t status;
    NetworkHeaders headers;
    std::vector<std::byte> data;
    bool end;
};

struct NetworkWebSocketFrame { NetworkMessage message; };
using NetworkServerFrame = std::variant<
    NetworkTCPFrame,
    NetworkHTTPRequestFrame,
    NetworkHTTPResponseFrame,
    NetworkWebSocketFrame>;
}
```

### cppClasses [C++ façade 与资源类]

```cpp
namespace openfsn::network {

class Server final {
public:
    static NetworkListener listen(
        const NetworkListenOptions& options,
        const Context& context = Context::current());
};

class NetworkListener final {
public:
    ~NetworkListener() noexcept;
    NetworkListener(NetworkListener&&) noexcept;
    NetworkListener& operator=(NetworkListener&&) noexcept;
    NetworkListener(const NetworkListener&) = delete;
    NetworkListener& operator=(const NetworkListener&) = delete;
    NetworkSession accept(const NetworkOperationOptions& options = {});
    NetworkListenerInfo info() const;
};

class NetworkSession final {
public:
    ~NetworkSession() noexcept;
    NetworkSession(NetworkSession&&) noexcept;
    NetworkSession& operator=(NetworkSession&&) noexcept;
    NetworkSession(const NetworkSession&) = delete;
    NetworkSession& operator=(const NetworkSession&) = delete;
    NetworkServerFrame read(const NetworkServerReadOptions& options);
    void write(const NetworkServerFrame& frame,
               const NetworkOperationOptions& options = {});
    NetworkSessionInfo info() const;
    void close(std::optional<std::uint16_t> code = std::nullopt,
               std::string_view reason = {});
};

}
```

C++ resource move-only/RAII；wrapper 可 inline 或 out-of-line，后者对象必须并入同一 server library；错误统一为 `OFSLError`。Gateway 不增加 C++ class 或 overload。

### cAbiSymbols [C ABI 符号清单]

| API row | 业务 symbol | operation typedef | exact take / lifecycle |
|---|---|---|---|
| `NET-SRV-LISTEN` | `ofsn_server_listen` | `ofsn_server_listen_operation_t` | `ofsn_server_listen_operation_take_listener`；listener destroy |
| `NET-SRV-ACCEPT` | `ofsn_server_listener_accept` | `ofsn_server_listener_accept_operation_t` | `ofsn_server_listener_accept_operation_take_session`；session destroy |
| `NET-SRV-LISTENER-INFO` | `ofsn_server_listener_info` | none | canonical JSON size query |
| `NET-SRV-READ` | `ofsn_server_session_read` | `ofsn_server_session_read_operation_t` | `ofsn_server_session_read_operation_take_frame_info_json` + `ofsn_server_session_read_operation_take_payload_bytes` |
| `NET-SRV-WRITE` | `ofsn_server_session_write` | `ofsn_server_session_write_operation_t` | `ofsn_server_session_write_operation_take` |
| `NET-SRV-SESSION-INFO` | `ofsn_server_session_info` | none | canonical JSON size query |
| `NET-SRV-CLOSE` | `ofsn_server_session_close` | `ofsn_server_session_close_operation_t` | `ofsn_server_session_close_operation_take`；protocol close |

### cAbiListenerPrototypes [Server/listener C 原型]

```c
typedef struct ofsn_server_listener ofsn_server_listener_t;
typedef struct ofsn_server_session ofsn_server_session_t;
typedef struct ofsn_server_listen_operation ofsn_server_listen_operation_t;
typedef struct ofsn_server_listener_accept_operation
    ofsn_server_listener_accept_operation_t;
typedef struct ofsn_server_session_read_operation
    ofsn_server_session_read_operation_t;
typedef struct ofsn_server_session_write_operation
    ofsn_server_session_write_operation_t;
typedef struct ofsn_server_session_close_operation
    ofsn_server_session_close_operation_t;

ofsn_status_t ofsn_server_listen(
    const uint8_t* options_json, uint64_t options_json_length,
    ofsn_server_listen_operation_t** out_operation);
ofsn_status_t ofsn_server_listener_accept(
    ofsn_server_listener_t* listener,
    const uint8_t* options_json, uint64_t options_json_length,
    ofsn_server_listener_accept_operation_t** out_operation);
ofsn_status_t ofsn_server_listener_info(
    ofsn_server_listener_t* listener,
    uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);
ofsn_status_t ofsn_server_listener_destroy(ofsn_server_listener_t* listener);
```

### cAbiSessionPrototypes [Session C 原型]

```c
ofsn_status_t ofsn_server_session_read(
    ofsn_server_session_t* session,
    const uint8_t* options_json, uint64_t options_json_length,
    ofsn_server_session_read_operation_t** out_operation);
ofsn_status_t ofsn_server_session_write(
    ofsn_server_session_t* session,
    const uint8_t* frame_info_json, uint64_t frame_info_json_length,
    const uint8_t* payload, uint64_t payload_length,
    const uint8_t* options_json, uint64_t options_json_length,
    ofsn_server_session_write_operation_t** out_operation);
ofsn_status_t ofsn_server_session_info(
    ofsn_server_session_t* session,
    uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);
ofsn_status_t ofsn_server_session_close(
    ofsn_server_session_t* session,
    int32_t has_code, uint16_t code,
    const uint8_t* reason, uint64_t reason_length,
    ofsn_server_session_close_operation_t** out_operation);
ofsn_status_t ofsn_server_session_destroy(ofsn_server_session_t* session);
```

### cAbiAuthorization [Server C 授权与 frame payload]

所有异步 symbol family 必须有 `poll/take/cancel/destroy`；每个受权限保护的业务操作只生成 IDL `cSymbol` 的唯一入口，并在首个非 owner 位置插入 `const ofsn_context_t* auth`；禁止 `_with_auth`、无 auth shim 或 default context，operation 机制符号和 resource destroy 不生成授权变体。HTTP/TCP/WebSocket frame payload 通过 raw bytes channel；`NetworkServerFrame` 的 JSON 只包含 tag、requestId、headers、end、code/reason 等 metadata。

### coreOwner [Core 与 Gateway 边界]

| owner | 唯一职责 | 禁止 |
|---|---|---|
| 生成 C ABI 公共授权入口 | 按 DSL requires 在每次受保护业务调用进入 I/O 前授权 | 把 resource 创建授权视为后续调用授权、阻止 operation 清理 |
| `ServerCore` | listen options、placement、limits、状态、Provider 选择 | 路由业务、第三方 API、补做权限决策 |
| `NetworkListenerCore` | accept 顺序、pending accept、listener state | 管理已接受 session 生命周期 |
| `NetworkSessionCore` | protocol/frame/state/close/backpressure | 按平台重写协议语义 |
| local Provider | 实际本机 bind/listen/accept/read/write | 成为第二套 Server Core |
| Gateway Provider | tunnel/session I/O、resolved placement/limitations | 任意目标代理、跳过 Gateway 二次授权 |
| Gateway service | default-deny 验证主体/目标/DNS/redirect/upgrade/配额 | 作为公开 SDK 或信任客户端已授权 |

CivetWeb stop 必须先关闭新callback进入的gate，再等待所有已开始的request connection完成登记并形成带token的当前代快照。`connection_closed`只有成功进入仍开放的gate后才可注销该登记；gate已关闭时不得抢先删除，必须由stop快照中断并在callback drain后统一清理。该规则防止listener stop遗漏正在登记或关闭中的HTTP连接。

### completeExamples [完整使用示例]

TypeScript local TCP server 示例：

```ts
import { Server } from "@openfsn/ofsl-network-server";

const listener = await Server.listen({
  protocol: "tcp",
  endpoint: {
    address: { family: "ipv4", value: "127.0.0.1" },
    port: 39005,
  },
  placement: "local",
});

try {
  const session = await listener.accept({ timeoutMs: 10_000 });
  try {
    const frame = await session.read({ maxBytes: 4096, timeoutMs: 10_000 });
    await session.write(frame);
    await session.close();
  } finally {
    session.dispose();
  }
} finally {
  listener.dispose();
}
```

Gateway 示例使用完全相同代码，只将 `placement` 改为 `gateway` 并通过测试 harness 注入受管配置；示例源码不得包含 token、部署 URL 或 Gateway 私有协议。

C++ local TCP server 示例：

```cpp
#include <OpenFSN/OFSL/Server.hpp>

int main() {
    using namespace openfsn::network;
    NetworkListenOptions options;
    options.protocol = NetworkServerProtocol::TCP;
    options.endpoint = {
        IPAddress{IPFamily::IPv4, "127.0.0.1", std::nullopt}, 39005};
    options.placement = NetworkServerPlacement::Local;

    auto listener = Server::listen(options);
    auto session = listener.accept(NetworkOperationOptions{10000});
    const auto frame = session.read({4096, 10000});
    session.write(frame);
    session.close();
    return 0;
}
```

C++ EXE 只 include公开头并链接 `ofsl_network_server_static`；Gateway case 仍由 harness 注入配置，不允许 include Gateway 私有头。

### acceptance [冻结与验收]

V2.5 必须覆盖 TCP/HTTP/WebSocket session、local/gateway/auto placement、listener dispose 中断 accept、已接受 session 保持、limits、TLS secret reference、Gateway denial、DNS rebinding、redirect/upgrade 和配额。Gateway required provider 无真实部署 receipt 时只能 blocked，不得 skip 或用 mock 签发 GREEN。

### routeCompatibility [placement 兼容合同与当前支持]

2026-10-21 用户批准保留 `null=auto`。此项仅同步 placement，不改变其他可空字段或接受 RFC-0031/0033/0034；模块宿主 route、consumer-kit 配置与 listener placement 不得混为同一默认值。

`NetworkListenOptions.placement` 是必填可空字段；上文保留语义枚举表达，wire 值以唯一 DSL 为准。显式 `null` 与 `auto` 使用同一路由，缺字段/`undefined` 拒绝，TS 编码器不得补为 null。C++ 可空 placement 未赋值为 null，由 C API lower 为 Auto；这不放宽 JSON/TS 的必填字段合同。成功结果与诊断 MUST 暴露 `requestedPlacement`、`actualPlacement`、`provider`、`endpoint`；当前成功 `info()` 已具备，null 的 requested 归一为 auto，失败诊断完整度待补验且不得伪造 actual 值。

| 请求 | 目标合同 | 当前源码支持（非部署验收） |
|---|---|---|
| local | 仅本地；Standard Web 返回 unsupported，禁止远端 fallback | Native 走本地 Provider；Browser 在连接 Gateway 前拒绝 |
| gateway | 仅已配置且获授权的 Gateway，无配置/授权则失败 | Native 明确 unsupported；Browser 使用已配置 WebSocketGateway |
| auto / null | 固定为合法可用 local → 已配置且获授权 gateway → fail-fast；授权拒绝不得触发绕过 | Native 仅本地，不具备 gateway fallback；Browser 仅配置的 WebSocketGateway，Host Bridge 与完整跨 Provider 顺序未实现 |

有效 Context/权限检查与 Gateway 服务端独立鉴权、default-deny policy 均为前置；配置 endpoint/token 不构成授权成功、真实部署或安全隔离证据。不得因 auto/null 自动发现或启服；不得把当前有限支持改写为完整路由已实现。源码依据：DSL `network_server.ofsl.ts`、Runtime `canonicalJson.js` / `browser-network-server.js`、Core `network_server_c_api_anchor.cpp` / `network_server_core.cpp`。原 required Gateway 部署、双端鉴权、完整路由与隔离验收义务保留，尚未完成。

### serverRouteFailureDiagnostics [监听失败只读诊断]

2026-10-21用户批准 `NetworkServerRouteDiagnostic`：Server.listen 语义失败在原 OFSLError 基础字段之外提供可选 readonly route，四键 requestedPlacement/actualPlacement/provider/endpoint 固定，未知为 null（Native optional）。解析前的权限拒绝不提前解析请求，requestedPlacement 未知时仍 null；有效 null placement 归一 Auto，非法枚举不冒充 Auto。复用本规范现有 listener info 数值类型，非 resolver 字符串 provider 身份。

每请求复制并冻结诊断及其嵌套内容，禁止修改被并发请求共享的连接异常。listener 未建立前 actualPlacement/provider/endpoint 均 null；不把尝试 provider 或请求 endpoint 冒充实际结果。endpoint仅监听IPEndpoint，禁止Gateway URL、token或凭据；factory尚无listen请求的失败可无route。Runtime转换和Native公开listen包装须保留原错误码/名称/消息及权限顺序，不新增Core/PAL/ABI错误通道。

该批准只补失败载荷，不证明 Host Bridge、完整auto顺序、Gateway部署、服务准入、隔离或release；RFC-0031仍proposed。双轨分别验收；原RFC-0007旧标题迁移被全局0.1.64受管门禁拒绝，更新稿与失败原件保留，正式同步未完成。
## dataFlow [数据流]
> 要求：描述数据/控制在组件之间的流动路径、触发条件、关键变换。用文字、列表或顺序步骤代替图示亦可。

1. `Server.listen` 将 protocol/endpoint/placement/limits/secret reference 交给 `ServerCore`。
2. Core 完成权限与 placement 解析后创建 local 或 Gateway Provider listener；公开 listener 语义不变。
3. accept operation 产生本 unit session；frame metadata 与 payload 分通道传输并由 `NetworkSessionCore` 校验。
4. Native C/C++ 链接同一 `ofsl_network_server[_static]`，TS/WASM 加载独立 `network_server.wasm`。
5. local fixture 与受管 Gateway deployment 分别运行 package-first TS/source-free C++ 向量并产生独立 provider receipt。

## trustBoundary [信任边界]
> 要求：声明信任边界与安全假设：谁信任谁、哪些输入需校验、哪些操作需鉴权、对抗模型与已知威胁。子节可拆出独立威胁类别（如 antiAiBypass、injectionDefense）。

- endpoint、headers、frame、secret reference、Gateway identity、tunnel payload 和 Provider detail 均不可信。
- Public Context 权限与 Gateway 二次授权必须同时通过，任何一方拒绝都不得 fallback 绕过。
- Gateway 必须重做 DNS/目标/redirect/upgrade 校验，禁止开放代理、内网探测和 credential forwarding。
- Listener/session handle 绑定 unit/实例；Gateway transport handle 永不进入公开 API。
- TLS listener停止必须唤醒尚未完成的握手并有界回收worker/socket；HTTPS keep-alive与WSS复用既有session生命周期，不建立第二套TLS session owner。
- 本文是 API/示例/安全契约，不证明 Gateway 已部署或 required provider 已运行。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.9 | 2026-10-21 | 按用户批准保留 placement 的 null=auto 并修正必填可空声明；区分目标顺序与当前 Native/Browser 支持，Gateway 配置与双端授权仍前置；其他待审 RFC 不变。
- 1.9 | 2026-09-28 | 对齐 RFC-0028：权限业务操作仅保留同一 cSymbol 条件 auth 签名，禁止 `_with_auth` 与无 auth shim。
- 1.8 | 2026-09-07 | 按已批准RFC-0022冻结Context resolver解析、证书私钥配对、精确release、无明文回退及半握手停止回收边界。
- 1.7 | 2026-09-07 | 固定Civet stop gate、request registration、connection-closed注销与当前代快照中断的线性化顺序。
- 1.6 | 2026-09-06 | 固定失效session摘除、迟到callback禁重绑，以及must-close/有序半关闭与CivetWeb worker最终connection所有权。
- 1.5 | 2026-09-06 | 固定maxSessions创建前原子拒绝、503可观察性与Provider调度不得因单session配置饥饿第二连接。
- 1.4 | 2026-09-06 | 补充HTTP物理连接与session的一对一活动映射、关闭唤醒、配额计数和禁止复用disposed session规则；HTTPS仍受RFC-0022约束。
- 1.3 | 2026-09-05 | 冻结Server公共C ABI授权与Core职责分离；TLS材料公共面另待RFC-0022批准。

- 1.2 | 2026-08-30 | 展开 Server 全部 TS/C++ placement/listener/session/frame 类型、精确 C ABI 原型/operation take 名，并补齐 TS/C++ local/Gateway 等价示例。
- 1.1 | 2026-08-30 | 固定 Server 简洁 façade、C ABI、C++ wrapper同库、TS、统一库、Gateway 非公开边界和完整 listener/session 示例。
- 1.0 | 2026-08-30 | 建立 Server/Gateway 跨语言 API 契约。
