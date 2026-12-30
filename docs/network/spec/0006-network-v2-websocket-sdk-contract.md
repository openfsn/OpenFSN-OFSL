---
id: ofsl-network-v2-websocket-sdk-contract
protocol: aiep@1.0
template: ArchitectureV1
type: doc.architecture
status: active
module: network
version: "1.4"
datetime: "2026-09-28T08:28:24+08:00"
---

# title [network V2 WebSocket 跨语言 API 契约]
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

公开类固定为 `WebSocket` 和 `WebSocketConnection`；C++ namespace 为 `openfsn::network`，TypeScript 入口为 `@openfsn/ofsl-network-websocket`，C ABI 使用 `ofsn_websocket_*`，统一 C/C++ 库为 `ofsl_network_websocket` / `ofsl_network_websocket_static`。

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

冻结 WebSocket client 的 C ABI、C++、TypeScript、Core owner、统一库与完整 text/binary/close 使用示例。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

协议关闭、资源释放和 message bytes 必须分离；普通浏览器全局 `WebSocket` 与 OFSL 类名的潜在冲突通过 import alias 解决，不通过恢复 `NetworkWebSocket` 品牌前缀解决。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

V2.4 实现者、Generator/CMake 维护者、示例作者和独立验收者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

只覆盖 WebSocket client，不覆盖 Socket.IO、STOMP、自动重连、业务心跳或 Server。物理 `network_websocket` unit 不接收 HTTP/TCP resource，握手和 transport 只通过 Provider 按值完成。

## componentMap [组件地图]
> 要求：列出架构内所有组件，给出每个组件的职责、输入、输出、依赖关系。可用列表或表格组织。复杂组件可用 ### subId [本地化标题] 拆子节。

### publicIdentity [公开身份]

| 维度 | canonical | 禁止 |
|---|---|---|
| TypeScript | `WebSocket`、`WebSocketConnection` | `NetworkWebSocket`、手写 browser wrapper |
| 浏览器别名 | `import { WebSocket as OFSLWebSocket } ...` | 另造 canonical `OFSLWebSocket` 类 |
| C++ | `<OpenFSN/OFSL/WebSocket.hpp>`、`<OpenFSN/OFSL/WebSocketConnection.hpp>` | include HTTP/TCP Core |
| C ABI | `ofsn_network_websocket.h`、`ofsn_websocket_*` | browser/native handle 外泄 |
| Native | `ofsl_network_websocket`、`ofsl_network_websocket_static` | `ofsl_network_websocket_cpp_sdk_static` |

C++ façade由 Generator 产生；out-of-line wrapper object 必须并入同一 WebSocket library，C/C++ 链接同一库。`cpp_sdk` 仅作为生成目标/目录，不进入公共库名或 CMake target。

### typescriptDeclarations [TypeScript 规范声明]

```ts
import type { Context } from "@openfsn/ofsl-runtime";
import type {
  NetworkHeaders,
  NetworkMessage,
  NetworkOperationOptions,
  NetworkProviderIdentity,
} from "@openfsn/ofsl-network";

export interface WebSocketConnectOptions extends NetworkOperationOptions {
  headers?: NetworkHeaders;
  subprotocols?: readonly string[];
  maxMessageBytes?: bigint;
  trustRef?: string;
}

export interface WebSocketReadOptions {
  timeoutMs?: number;
  maxMessageBytes?: bigint;
}

export interface WebSocketConnectionInfo {
  url: string;
  provider: NetworkProviderIdentity;
  subprotocol?: string;
  state: "open" | "closing" | "closed" | "disposed" | "failed";
}

export declare class WebSocket {
  static connect(
    url: string,
    options?: WebSocketConnectOptions,
    context?: Context,
  ): Promise<WebSocketConnection>;
}

export declare class WebSocketConnection {
  read(options?: WebSocketReadOptions): Promise<NetworkMessage>;
  write(message: NetworkMessage, options?: NetworkOperationOptions): Promise<void>;
  info(): WebSocketConnectionInfo;
  close(code?: number, reason?: string): Promise<void>;
  dispose(): void;
}
```

`close()` 是 WebSocket close handshake，不是资源析构；调用成功或失败后仍必须 `dispose()`。默认值固定为 `timeoutMs=30000`、`subprotocols=[]`、`maxMessageBytes=16777216`。text 必须是有效 UTF-8，binary 必须使用 raw bytes channel。

### cppDeclarations [C++ 规范声明]

```cpp
namespace openfsn::network {

struct WebSocketConnectOptions : NetworkOperationOptions {
    NetworkHeaders headers;
    std::vector<std::string> subprotocols;
    std::uint64_t maxMessageBytes = 16777216;
    std::optional<std::string> trustRef;
};

struct WebSocketReadOptions {
    std::uint32_t timeoutMs = 30000;
    std::uint64_t maxMessageBytes = 16777216;
};

enum class WebSocketConnectionState {
    Open,
    Closing,
    Closed,
    Disposed,
    Failed
};

struct WebSocketConnectionInfo {
    std::string url;
    NetworkProviderIdentity provider;
    std::optional<std::string> subprotocol;
    WebSocketConnectionState state;
};

class WebSocket final {
public:
    static WebSocketConnection connect(
        std::string_view url,
        const WebSocketConnectOptions& options = {},
        const Context& context = Context::current());
};

class WebSocketConnection final {
public:
    ~WebSocketConnection() noexcept;
    WebSocketConnection(WebSocketConnection&&) noexcept;
    WebSocketConnection& operator=(WebSocketConnection&&) noexcept;
    WebSocketConnection(const WebSocketConnection&) = delete;
    WebSocketConnection& operator=(const WebSocketConnection&) = delete;
    NetworkMessage read(const WebSocketReadOptions& options = {});
    void write(const NetworkMessage& message,
               const NetworkOperationOptions& options = {});
    WebSocketConnectionInfo info() const;
    void close(std::optional<std::uint16_t> code = std::nullopt,
               std::string_view reason = {});
};

}
```

资源 RAII 析构与协议 `close()` 分离；异常统一为 `OFSLError`。C++ façade只调用 C ABI，不导出稳定 C++ ABI。

### cAbiSymbols [C ABI 符号清单]

| API row | 业务 symbol | operation typedef | exact take / lifecycle |
|---|---|---|---|
| `NET-WS-CONNECT` | `ofsn_websocket_connect` | `ofsn_websocket_connect_operation_t` | `ofsn_websocket_connect_operation_take_connection` |
| `NET-WS-READ` | `ofsn_websocket_connection_read` | `ofsn_websocket_connection_read_operation_t` | `ofsn_websocket_connection_read_operation_take_info_json` + `ofsn_websocket_connection_read_operation_take_payload_bytes` |
| `NET-WS-WRITE` | `ofsn_websocket_connection_write` | `ofsn_websocket_connection_write_operation_t` | `ofsn_websocket_connection_write_operation_take` |
| `NET-WS-INFO` | `ofsn_websocket_connection_info` | none | canonical JSON size query |
| `NET-WS-CLOSE` | `ofsn_websocket_connection_close` | `ofsn_websocket_connection_close_operation_t` | `ofsn_websocket_connection_close_operation_take`；协议 close |

### cAbiPrototypes [WebSocket C 原型]

```c
typedef struct ofsn_websocket_connection ofsn_websocket_connection_t;
typedef struct ofsn_websocket_connect_operation
    ofsn_websocket_connect_operation_t;
typedef struct ofsn_websocket_connection_read_operation
    ofsn_websocket_connection_read_operation_t;
typedef struct ofsn_websocket_connection_write_operation
    ofsn_websocket_connection_write_operation_t;
typedef struct ofsn_websocket_connection_close_operation
    ofsn_websocket_connection_close_operation_t;

ofsn_status_t ofsn_websocket_connect(
    const uint8_t* url, uint64_t url_length,
    const uint8_t* options_json, uint64_t options_json_length,
    ofsn_websocket_connect_operation_t** out_operation);
ofsn_status_t ofsn_websocket_connection_read(
    ofsn_websocket_connection_t* connection,
    const uint8_t* options_json, uint64_t options_json_length,
    ofsn_websocket_connection_read_operation_t** out_operation);
ofsn_status_t ofsn_websocket_connection_write(
    ofsn_websocket_connection_t* connection,
    const uint8_t* message_info_json, uint64_t message_info_json_length,
    const uint8_t* payload, uint64_t payload_length,
    const uint8_t* options_json, uint64_t options_json_length,
    ofsn_websocket_connection_write_operation_t** out_operation);
ofsn_status_t ofsn_websocket_connection_info(
    ofsn_websocket_connection_t* connection,
    uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);
ofsn_status_t ofsn_websocket_connection_close(
    ofsn_websocket_connection_t* connection,
    int32_t has_code, uint16_t code,
    const uint8_t* reason, uint64_t reason_length,
    ofsn_websocket_connection_close_operation_t** out_operation);
ofsn_status_t ofsn_websocket_connection_destroy(
    ofsn_websocket_connection_t* connection);
```

### cAbiAuthorization [WebSocket C 授权与 payload]

每个异步 symbol family 必须具有 `poll/take/cancel/destroy`；每个受权限保护的业务操作只生成 IDL `cSymbol` 的唯一入口，并在首个非 owner 位置插入 `const ofsn_context_t* auth`；禁止 `_with_auth`、无 auth shim 或 default context，operation 机制符号和 resource destroy 不生成授权变体。`message_info_json` 只能包含 `{kind}` 等 metadata；text/binary payload 均走独立 byte 参数，text 必须验证 UTF-8。fragment、masking、ping/pong 是 Core/Provider 内部机制，不增加 public verb；binary message 不允许 JSON Base64。

### coreOwner [Core 与 Provider]

`WebSocketCore` 负责 URL/options/handshake 归一；`WebSocketConnectionCore` 负责 message boundary、UTF-8、fragment reassembly、size limit、subprotocol、并发 BUSY、close handshake 和状态。Provider 只做宿主 handshake/frame I/O，不能把 browser Event、libwebsockets handle 或第三方 error 传入 SDK。

### completeExamples [完整使用示例]

```ts
import { WebSocket as OFSLWebSocket } from "@openfsn/ofsl-network-websocket";

const connection = await OFSLWebSocket.connect("ws://127.0.0.1:39004/echo", {
  subprotocols: ["ofsl.echo.v1"],
  maxMessageBytes: 1024n * 1024n,
});

try {
  await connection.write({ kind: "text", text: "ping" });
  const textReply = await connection.read();
  if (textReply.kind !== "text") {
    throw new Error("期望 text reply");
  }
  console.log(textReply.text);

  await connection.write({
    kind: "binary",
    data: new Uint8Array([1, 2, 3, 4]),
  });
  const binaryReply = await connection.read();
  if (binaryReply.kind !== "binary") {
    throw new Error("期望 binary reply");
  }
  console.log(`bytes=${binaryReply.data.length}`);
  await connection.close(1000, "done");
} finally {
  connection.dispose();
}
```

C++ text 示例：

```cpp
#include <OpenFSN/OFSL/WebSocket.hpp>
#include <iostream>

int main() {
    using namespace openfsn::network;
    WebSocketConnectOptions options;
    options.subprotocols = {"ofsl.echo.v1"};
    auto connection = WebSocket::connect(
        "ws://127.0.0.1:39004/echo", options);

    connection.write(NetworkTextMessage{"ping"});
    const auto reply = connection.read();
    const auto* text = std::get_if<NetworkTextMessage>(&reply);
    if (text == nullptr) return 2;
    std::cout << text->text << '\n';
    connection.close(1000, "done");
    return 0;
}
```

C++ EXE 还必须覆盖 binary/subprotocol/close，只 include公开头并链接 `ofsl_network_websocket_static`；不得使用浏览器全局对象或第三方 WebSocket client API。

### acceptance [冻结与验收]

V2.4 必须覆盖 handshake、subprotocol、text、binary、fragment reassembly、message limit、非法 UTF-8、close code/reason、abnormal termination、并发 BUSY、Native/Standard Web parity。包验收等待 exact `@openfsn/ofsl-network@2.2.0`，但 Core/provider focused 可在同一 foundation HEAD 并行。

## dataFlow [数据流]
> 要求：描述数据/控制在组件之间的流动路径、触发条件、关键变换。用文字、列表或顺序步骤代替图示亦可。

1. connect URL/options 进入 Core，Provider 执行 handshake，operation 返回本 unit connection resource。
2. incoming fragments 由 Core 归并为完整 message；metadata 与 binary bytes 分通道返回，SDK 组合核心包唯一导出的 `NetworkMessage`。
3. `close()` 发起协议握手并更新 connection state；`dispose()` 独立释放 handle 与 pending operation。
4. C/C++ 链接同一 `ofsl_network_websocket[_static]`，TS/WASM 加载独立 `network_websocket.wasm`。
5. 本地 echo fixture、package-first TS 和 source-free C++ 使用同一向量生成 receipt。

## trustBoundary [信任边界]
> 要求：声明信任边界与安全假设：谁信任谁、哪些输入需校验、哪些操作需鉴权、对抗模型与已知威胁。子节可拆出独立威胁类别（如 antiAiBypass、injectionDefense）。

- URL、headers、subprotocol、text、binary、close code/reason 和 Provider frame 均不可信。
- 禁止自动重连、自动协议降级或把 abnormal close 报告为正常 `1000`。
- Standard Web 不允许的 header 必须作为 limitation 可观察，不能静默删除后冒充完全等价。
- `wss://`的`trustRef`只由宿主受管resolver解析；不支持隔离自定义CA的Standard Web必须返回`NOT_SUPPORTED`，禁止关闭验证或降级为`ws://`。
- connection handle 不得跨 unit/WASM；HTTP/TCP resource 不得作为 connect 参数。
- 本文是 API/示例契约，不是浏览器、Native、WASM、package 或 EXE 运行证据。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.4 | 2026-09-28 | 对齐 RFC-0028：权限业务操作仅保留同一 cSymbol 条件 auth 签名，禁止 `_with_auth` 与无 auth shim。
- 1.3 | 2026-09-07 | 按已批准RFC-0022补齐WebSocket connect的`trustRef`公开声明与WSS fail-closed边界。
- 1.2 | 2026-08-30 | 复用核心 `NetworkMessage`，展开 TS/C++ info/options、精确 C ABI 原型/operation take 名，并补齐 TS/C++ text/binary/close 示例。
- 1.1 | 2026-08-30 | 固定 WebSocket 简洁类名、C ABI、C++ wrapper同库、TS、统一库、协议关闭/资源释放分离和完整示例。
- 1.0 | 2026-08-30 | 建立 WebSocket 跨语言 API 契约。
