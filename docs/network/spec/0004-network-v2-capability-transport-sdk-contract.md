---
id: ofsl-network-v2-capability-transport-sdk-contract
protocol: aiep@1.0
template: ArchitectureV1
type: doc.architecture
status: active
module: network
version: "1.3"
datetime: "2026-09-28T08:28:24+08:00"
---

# title [network V2 Capability、DNS、TCP、UDP 跨语言 API 契约]
> 要求：用一句话概括本文档描述的架构对象。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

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

公开类固定为 `Network`、`DNS`、`TCP`、`UDP`；资源类固定为 `TCPSocket`、`UDPSocket`。C++ namespace 为 `openfsn::network`，TypeScript 入口为 `@openfsn/ofsl-network`，C ABI 分别使用 `ofsn_network_*`、`ofsn_dns_*`、`ofsn_tcp_*`、`ofsn_udp_*`。

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

冻结核心网络包的 C ABI、C++、TypeScript、Core owner、统一 C/C++ 库和完整使用示例，使 V2.2 实现者只能按一套可对账 API 开发。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

多个实现对话必须消费同一语言投影，不能自行发明 `NetworkDNS`、`NetworkTCP`、overload、默认值、资源方法或便利别名。逻辑签名由 `0001` 的 API row 拥有，异步/bytes/lifecycle 机制由 `0003` 拥有，本文只拥有语言投影和示例。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

V2.2 实现者、Generator/CMake 维护者、示例作者和独立验收者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

仅覆盖 `network_capability`、`network_dns`、`network_tcp`、`network_udp`。不覆盖 HTTP、WebSocket、Server/Gateway，不授权公网依赖，不证明实现已存在。五个新增 verb 和 `0003` 的异步投影未接受前，本文只能作为 API freeze 输入。

## componentMap [组件地图]
> 要求：列出架构内所有组件，给出每个组件的职责、输入、输出、依赖关系。可用列表或表格组织。复杂组件可用 ### subId [本地化标题] 拆子节。

### publicIdentity [公开身份]

| 维度 | canonical | 禁止 |
|---|---|---|
| TypeScript import | `@openfsn/ofsl-network` | unit 私有包、深路径导入 |
| TS/C++ façade | `Network`、`DNS`、`TCP`、`UDP` | `NetworkCapability`、`NetworkDNS`、`NetworkTCP`、`NetworkUDP` |
| C++ headers | `OpenFSN/OFSL/{Network,DNS,TCP,TCPSocket,UDP,UDPSocket}.hpp`；一个公开类一个同名 header | include Core、PAL、generated `.cpp` |
| C headers | `ofsn_network_capability.h`、`ofsn_network_dns.h`、`ofsn_network_tcp.h`、`ofsn_network_udp.h` | 跨 unit include/call |
| unit static libraries | `ofsl_network_capability_static`、`ofsl_network_dns_static`、`ofsl_network_tcp_static`、`ofsl_network_udp_static` | 任意 `*_cpp_sdk_static` |
| package aggregate CMake target | `ofsl_network_static` | 重编译/合并第二套 Core |

`ofsl_network_static` 是导出的 CMake aggregate target，可用 `INTERFACE_LINK_LIBRARIES` 组合四个 unit static library；是否额外物化 aggregate archive 必须由 artifact manifest 明确，不能让消费者猜测。C 与 C++ consumer 链接同一 unit library；C++ façade 只调用 C ABI，若存在 out-of-line generated wrapper，其对象必须并入该 unit library。

### typescriptDeclarations [TypeScript 规范声明]

```ts
import type { Context } from "@openfsn/ofsl-runtime";

export type IPFamily = "ipv4" | "ipv6";
export type NetworkProviderMode =
  | "auto"
  | "native"
  | "browser"
  | "host_bridge"
  | "direct"
  | "webtransport_gateway"
  | "websocket_gateway";
export type NetworkTransportSemantics =
  | "native"
  | "remote_stream"
  | "remote_datagram"
  | "reliable_tunnel";

export interface IPAddress {
  family: IPFamily;
  value: string;
  scopeId?: number;
}

export interface IPEndpoint {
  address: IPAddress;
  port: number;
}

export interface NetworkProviderIdentity {
  mode: Exclude<NetworkProviderMode, "auto">;
  name: string;
  version?: string;
  capabilities: readonly string[];
  limitations: readonly string[];
  transportSemantics?: NetworkTransportSemantics;
}

export interface NetworkCapabilitySnapshot {
  unit: string;
  provider: NetworkProviderIdentity;
  operations: readonly string[];
  limitations: readonly string[];
}

export interface NetworkHeader {
  name: string;
  value: string;
}

export interface NetworkHeaders {
  entries: readonly NetworkHeader[];
}

export type NetworkMessage =
  | { kind: "text"; text: string }
  | { kind: "binary"; data: Uint8Array };
```

### typescriptOperationTypes [TypeScript 操作类型]

```ts

export interface NetworkOperationOptions {
  timeoutMs?: number;
  provider?: NetworkProviderMode;
}

export interface DNSResolveOptions extends NetworkOperationOptions {
  family?: "any" | IPFamily;
  maxResults?: number;
}

export interface TCPConnectOptions extends NetworkOperationOptions {
  noDelay?: boolean;
  keepAliveMs?: number;
}

export interface TCPSocketInfo {
  local: IPEndpoint;
  peer: IPEndpoint;
  provider: NetworkProviderIdentity;
  state: "open" | "disposed" | "failed";
}

export interface UDPBindOptions extends NetworkOperationOptions {
  reuseAddress?: boolean;
  broadcast?: boolean;
}

export interface UDPSocketInfo {
  local: IPEndpoint;
  provider: NetworkProviderIdentity;
  state: "open" | "disposed" | "failed";
}
```

### typescriptClasses [TypeScript façade 与资源类]

```ts

export declare class Network {
  static info(context?: Context): Promise<readonly NetworkCapabilitySnapshot[]>;
}

export declare class DNS {
  static resolve(
    hostname: string,
    options?: DNSResolveOptions,
    context?: Context,
  ): Promise<readonly IPAddress[]>;
}

export declare class TCP {
  static connect(
    endpoint: IPEndpoint,
    options?: TCPConnectOptions,
    context?: Context,
  ): Promise<TCPSocket>;
}

export declare class TCPSocket {
  read(maxBytes: number, options?: NetworkOperationOptions): Promise<Uint8Array>;
  write(data: Uint8Array, options?: NetworkOperationOptions): Promise<bigint>;
  info(): TCPSocketInfo;
  dispose(): void;
}

export declare class UDP {
  static bind(
    endpoint: IPEndpoint,
    options?: UDPBindOptions,
    context?: Context,
  ): Promise<UDPSocket>;
}

export interface UDPDatagram {
  peer: IPEndpoint;
  payload: Uint8Array;
  truncated: boolean;
}

export declare class UDPSocket {
  read(maxBytes: number, options?: NetworkOperationOptions): Promise<UDPDatagram>;
  write(datagram: UDPDatagram, options?: NetworkOperationOptions): Promise<bigint>;
  info(): UDPSocketInfo;
  dispose(): void;
}
```

默认值固定为 `timeoutMs=30000`、`provider="auto"`、DNS `family="any"`、`maxResults=16`、TCP `noDelay=true`、UDP `reuseAddress=false`、`broadcast=false`。TS 参数省略和显式传默认值必须产生相同 IDL input；`port` 只允许 `0..65535`，`port=0` 仅用于 bind/listen。

### cppDeclarations [C++ 规范声明]

```cpp
namespace openfsn::network {

enum class IPFamily { IPv4, IPv6 };
enum class NetworkProviderMode {
    Auto,
    Native,
    Browser,
    HostBridge,
    Direct,
    WebTransportGateway,
    WebSocketGateway
};
enum class NetworkTransportSemantics {
    Native,
    RemoteStream,
    RemoteDatagram,
    ReliableTunnel
};
enum class NetworkResourceState { Open, Disposed, Failed };

struct IPAddress {
    IPFamily family;
    std::string value;
    std::optional<std::uint32_t> scopeId;
};

struct IPEndpoint {
    IPAddress address;
    std::uint16_t port;
};

struct NetworkProviderIdentity {
    NetworkProviderMode mode;
    std::string name;
    std::optional<std::string> version;
    std::vector<std::string> capabilities;
    std::vector<std::string> limitations;
    std::optional<NetworkTransportSemantics> transportSemantics;
};

struct NetworkCapabilitySnapshot {
    std::string unit;
    NetworkProviderIdentity provider;
    std::vector<std::string> operations;
    std::vector<std::string> limitations;
};

struct NetworkHeader {
    std::string name;
    std::string value;
};

struct NetworkHeaders {
    std::vector<NetworkHeader> entries;
};

struct NetworkTextMessage {
    std::string text;
};

struct NetworkBinaryMessage {
    std::vector<std::byte> data;
};

using NetworkMessage = std::variant<NetworkTextMessage, NetworkBinaryMessage>;
}
```

### cppOperationTypes [C++ 操作类型]

```cpp
namespace openfsn::network {

struct NetworkOperationOptions {
    std::uint32_t timeoutMs = 30000;
    NetworkProviderMode provider = NetworkProviderMode::Auto;
};

struct DNSResolveOptions : NetworkOperationOptions {
    enum class Family { Any, IPv4, IPv6 } family = Family::Any;
    std::uint16_t maxResults = 16;
};

struct TCPConnectOptions : NetworkOperationOptions {
    bool noDelay = true;
    std::optional<std::uint32_t> keepAliveMs;
};

struct TCPSocketInfo {
    IPEndpoint local;
    IPEndpoint peer;
    NetworkProviderIdentity provider;
    NetworkResourceState state;
};

struct UDPBindOptions : NetworkOperationOptions {
    bool reuseAddress = false;
    bool broadcast = false;
};

struct UDPDatagram {
    IPEndpoint peer;
    std::vector<std::byte> payload;
    bool truncated = false;
};

struct UDPSocketInfo {
    IPEndpoint local;
    NetworkProviderIdentity provider;
    NetworkResourceState state;
};
}
```

### cppClasses [C++ façade 与资源类]

```cpp
namespace openfsn::network {

class Network final {
public:
    static std::vector<NetworkCapabilitySnapshot> info(
        const Context& context = Context::current());
};

class DNS final {
public:
    static std::vector<IPAddress> resolve(
        std::string_view hostname,
        const DNSResolveOptions& options = {},
        const Context& context = Context::current());
};

class TCP final {
public:
    static TCPSocket connect(
        const IPEndpoint& endpoint,
        const TCPConnectOptions& options = {},
        const Context& context = Context::current());
};

class TCPSocket final {
public:
    ~TCPSocket() noexcept;
    TCPSocket(TCPSocket&&) noexcept;
    TCPSocket& operator=(TCPSocket&&) noexcept;
    TCPSocket(const TCPSocket&) = delete;
    TCPSocket& operator=(const TCPSocket&) = delete;
    std::vector<std::byte> read(std::uint32_t maxBytes,
                                const NetworkOperationOptions& options = {});
    std::uint64_t write(std::span<const std::byte> data,
                        const NetworkOperationOptions& options = {});
    TCPSocketInfo info() const;
};

class UDP final {
public:
    static UDPSocket bind(
        const IPEndpoint& endpoint,
        const UDPBindOptions& options = {},
        const Context& context = Context::current());
};

class UDPSocket final {
public:
    ~UDPSocket() noexcept;
    UDPSocket(UDPSocket&&) noexcept;
    UDPSocket& operator=(UDPSocket&&) noexcept;
    UDPSocket(const UDPSocket&) = delete;
    UDPSocket& operator=(const UDPSocket&) = delete;
    UDPDatagram read(std::uint32_t maxBytes,
                     const NetworkOperationOptions& options = {});
    std::uint64_t write(const UDPDatagram& datagram,
                        const NetworkOperationOptions& options = {});
    UDPSocketInfo info() const;
};

}
```

上段列出核心包完整 public inventory，不允许实现卡省略类型或方法。wrapper 可 inline 或 out-of-line，但后者的对象必须并入同一 unit library；错误统一抛出 `OFSLError`，不得抛第三方异常或将 `std::future` 变为另一套语义真源。

### cAbiSymbols [C ABI 符号清单]

| API row | 业务 symbol | operation typedef | exact take / lifecycle |
|---|---|---|---|
| `NET-CAP-INFO` | `ofsn_network_capability_info` | `ofsn_network_capability_info_operation_t` | `ofsn_network_capability_info_operation_take_json` |
| `NET-DNS-RESOLVE` | `ofsn_dns_resolve` | `ofsn_dns_resolve_operation_t` | `ofsn_dns_resolve_operation_take_json` |
| `NET-TCP-CONNECT` | `ofsn_tcp_connect` | `ofsn_tcp_connect_operation_t` | `ofsn_tcp_connect_operation_take_socket`；`ofsn_tcp_socket_destroy` |
| `NET-TCP-READ` | `ofsn_tcp_socket_read` | `ofsn_tcp_socket_read_operation_t` | `ofsn_tcp_socket_read_operation_take_bytes` |
| `NET-TCP-WRITE` | `ofsn_tcp_socket_write` | `ofsn_tcp_socket_write_operation_t` | `ofsn_tcp_socket_write_operation_take_u64` |
| `NET-TCP-INFO` | `ofsn_tcp_socket_info` | none | JSON size-query buffer；`ofsn_tcp_socket_destroy` |
| `NET-UDP-BIND` | `ofsn_udp_bind` | `ofsn_udp_bind_operation_t` | `ofsn_udp_bind_operation_take_socket`；`ofsn_udp_socket_destroy` |
| `NET-UDP-READ` | `ofsn_udp_socket_read` | `ofsn_udp_socket_read_operation_t` | `ofsn_udp_socket_read_operation_take_info_json` + `take_bytes` |
| `NET-UDP-WRITE` | `ofsn_udp_socket_write` | `ofsn_udp_socket_write_operation_t` | `ofsn_udp_socket_write_operation_take_u64` |
| `NET-UDP-INFO` | `ofsn_udp_socket_info` | none | JSON size-query buffer；`ofsn_udp_socket_destroy` |

### cAbiTCPPrototypes [Capability/DNS/TCP C 原型]

以下为必须由 Generator 发射的精确业务原型；所有 `*_json` 可用 `(NULL, 0)` 表示省略可选对象，非零长度必须提供非空指针：

```c
typedef struct ofsn_tcp_socket ofsn_tcp_socket_t;
typedef struct ofsn_udp_socket ofsn_udp_socket_t;
typedef struct ofsn_network_capability_info_operation
    ofsn_network_capability_info_operation_t;
typedef struct ofsn_tcp_connect_operation ofsn_tcp_connect_operation_t;
typedef struct ofsn_tcp_socket_read_operation ofsn_tcp_socket_read_operation_t;
typedef struct ofsn_tcp_socket_write_operation ofsn_tcp_socket_write_operation_t;
typedef struct ofsn_udp_bind_operation ofsn_udp_bind_operation_t;
typedef struct ofsn_udp_socket_read_operation ofsn_udp_socket_read_operation_t;
typedef struct ofsn_udp_socket_write_operation ofsn_udp_socket_write_operation_t;

ofsn_status_t ofsn_network_capability_info(
    ofsn_network_capability_info_operation_t** out_operation);
ofsn_status_t ofsn_dns_resolve(
    const uint8_t* hostname, uint64_t hostname_length,
    const uint8_t* options_json, uint64_t options_json_length,
    ofsn_dns_resolve_operation_t** out_operation);
ofsn_status_t ofsn_tcp_connect(
    const uint8_t* endpoint_json, uint64_t endpoint_json_length,
    const uint8_t* options_json, uint64_t options_json_length,
    ofsn_tcp_connect_operation_t** out_operation);
ofsn_status_t ofsn_tcp_socket_read(
    ofsn_tcp_socket_t* socket, uint32_t max_bytes,
    const uint8_t* options_json, uint64_t options_json_length,
    ofsn_tcp_socket_read_operation_t** out_operation);
ofsn_status_t ofsn_tcp_socket_write(
    ofsn_tcp_socket_t* socket,
    const uint8_t* data, uint64_t data_length,
    const uint8_t* options_json, uint64_t options_json_length,
    ofsn_tcp_socket_write_operation_t** out_operation);
ofsn_status_t ofsn_tcp_socket_info(
    ofsn_tcp_socket_t* socket,
    uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);
ofsn_status_t ofsn_tcp_socket_destroy(ofsn_tcp_socket_t* socket);
```

### cAbiUDPPrototypes [UDP C 原型与授权规则]

```c
ofsn_status_t ofsn_udp_bind(
    const uint8_t* endpoint_json, uint64_t endpoint_json_length,
    const uint8_t* options_json, uint64_t options_json_length,
    ofsn_udp_bind_operation_t** out_operation);
ofsn_status_t ofsn_udp_socket_read(
    ofsn_udp_socket_t* socket, uint32_t max_bytes,
    const uint8_t* options_json, uint64_t options_json_length,
    ofsn_udp_socket_read_operation_t** out_operation);
ofsn_status_t ofsn_udp_socket_write(
    ofsn_udp_socket_t* socket,
    const uint8_t* datagram_info_json, uint64_t datagram_info_json_length,
    const uint8_t* payload, uint64_t payload_length,
    const uint8_t* options_json, uint64_t options_json_length,
    ofsn_udp_socket_write_operation_t** out_operation);
ofsn_status_t ofsn_udp_socket_info(
    ofsn_udp_socket_t* socket,
    uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);
ofsn_status_t ofsn_udp_socket_destroy(ofsn_udp_socket_t* socket);
```

表中每个受权限保护的业务操作只生成 IDL `cSymbol` 的唯一入口，并在首个非 owner 位置插入 `const ofsn_context_t* auth`；禁止 `_with_auth`、无 auth shim 或 default context。operation poll/take/cancel/destroy 与 resource destroy 不生成授权变体。每个 operation 的 `poll/cancel/destroy` 和 unit-local state enum 精确遵循 `0003`，不得改名为 callback/future。C ABI 只接收 POD、opaque pointer、UTF-8 pointer/length、byte pointer/length；禁止 `std::string`、STL container、C++ exception 和 Provider handle。

### coreOwner [Core 与 Provider owner]

| unit | Core class | 唯一语义职责 | Provider 仅负责 |
|---|---|---|---|
| capability | `NetworkCore` | capability/limitation 归一、排序、权限过滤 | 原始平台能力 |
| DNS | `DNSCore` | hostname/options 校验、地址归一排序、错误映射 | 宿主 resolve I/O |
| TCP | `TCPCore`、`TCPSocketCore` | connect/read/write/EOF/partial I/O/状态 | socket/event I/O |
| UDP | `UDPCore`、`UDPSocketCore` | bind/datagram 边界/truncation/状态 | datagram I/O |

公开 façade 名与 Core class 对齐但 Core 永不进入 SDK export。平台 `#ifdef`、WinSock/errno/browser handle 只能位于 Provider/PAL。

### completeExamples [完整使用示例]

TypeScript DNS + TCP 示例必须至少包含以下完整成功/释放路径：

```ts
import { DNS, TCP } from "@openfsn/ofsl-network";

const addresses = await DNS.resolve("localhost", {
  family: "any",
  timeoutMs: 10_000,
});

const address = addresses[0];
if (!address) {
  throw new Error("DNS 未返回可用地址");
}

const socket = await TCP.connect({ address, port: 39001 }, {
  timeoutMs: 10_000,
});

try {
  const request = new TextEncoder().encode("ping");
  const written = await socket.write(request);
  const response = await socket.read(4096);
  console.log(`written=${written} response=${new TextDecoder().decode(response)}`);
} finally {
  socket.dispose();
}
```

C++ UDP 示例必须只 include 交付头并链接 `ofsl_network_static`：

```cpp
#include <OpenFSN/OFSL/UDP.hpp>
#include <iostream>

int main() {
    using namespace openfsn::network;
    const IPAddress loopback{IPFamily::IPv4, "127.0.0.1", std::nullopt};
    auto socket = UDP::bind({loopback, 39002});
    const auto datagram = socket.read(65507);
    std::cout << "bytes=" << datagram.payload.size() << '\n';
    return 0;
}
```

示例只能连接本轮 runner 启动的 loopback fixture；不得依赖公网 DNS、固定外部端口或开发者机器配置。

### acceptance [冻结与验收]

V2.2 开发前必须完成 declaration inventory、C ABI header compile、C++ source-free compile/link 和 TS `tsc --noEmit` RED。最终必须产出四个 unit shared/static/WASM、一个核心 tgz、Capability/DNS/TCP/UDP 四个 EXE/TS case；consumer compile trace 中 `cpp/core/**`、`dist/cpp_sdk/**/*.cpp`、C API glue 源码命中必须为 0。

## dataFlow [数据流]
> 要求：描述数据/控制在组件之间的流动路径、触发条件、关键变换。用文字、列表或顺序步骤代替图示亦可。

1. `Network/DNS/TCP/UDP` declaration 从同一 API row 集合进入 DSL/IR/IDL。
2. Generator 生成 C headers、C++ façade、TS Promise/resource classes 和各 unit WASM；C++ out-of-line wrapper object 由 producer 并入同一 unit library。
3. 唯一 Core 调用本 unit Provider；Provider completion 按 `0003` operation 回流。
4. Native C/C++ consumer 链接同一 `ofsl_network_<unit>[_static]`；C++ 不再链接独立 wrapper archive。
5. NPM pack 组合四 unit TS/WASM 为 `@openfsn/ofsl-network`，不合并 handle/linear memory。
6. package-first consumer 从 tgz/CMake install 构建并运行本地 fixture，生成逐 unit receipt。

## trustBoundary [信任边界]
> 要求：声明信任边界与安全假设：谁信任谁、哪些输入需校验、哪些操作需鉴权、对抗模型与已知威胁。子节可拆出独立威胁类别（如 antiAiBypass、injectionDefense）。

- DNS hostname、endpoint、payload、Provider identity 和错误 detail 都不可信，Core 必须在副作用前校验并脱敏。
- `DNS.resolve` 只返回 IP value；TCP 不隐式调用 DNS 形成隐藏依赖，示例明确展示 resolve→connect。
- TS/C++ 资源不得暴露 raw handle；资源只属于创建它的 unit/library/WASM instance。
- `broadcast`、监听本地端口和外向 connect 权限逐 declaration 固定，Provider 不得自动换路绕过拒绝。
- 本文代码是规范性 API/示例目标，不是已实现或已运行证据。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-09-28 | 对齐 RFC-0028：权限业务操作仅保留同一 cSymbol 条件 auth 签名，禁止 `_with_auth` 与无 auth shim。
- 1.2 | 2026-08-30 | 展开核心包全部 TS/C++ 值类型与资源类、精确 C ABI 业务原型/operation take 名，并提供可复制 DNS/TCP 与 UDP 示例。
- 1.1 | 2026-08-30 | 固定 Network/DNS/TCP/UDP 简洁类名、C ABI symbol family、C++ wrapper同库、TS Promise/resource、统一 C/C++ 库和完整示例。
- 1.0 | 2026-08-30 | 建立核心网络包跨语言 API 契约。
