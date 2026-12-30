---
id: ofsl-network-v2-http-sdk-contract
protocol: aiep@1.0
template: ArchitectureV1
type: doc.architecture
status: active
module: network
version: "1.8"
datetime: "2026-09-28T08:28:24+08:00"
---

# title [network V2 HTTP 跨语言 API 契约]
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

公开类固定为 `HTTP` 和 `HTTPExchange`；C++ namespace 为 `openfsn::network`，TypeScript 入口为 `@openfsn/ofsl-network-http`，C ABI 使用 `ofsn_http_*`，统一 C/C++ 库为 `ofsl_network_http` / `ofsl_network_http_static`。

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

冻结 HTTP client 的 C ABI、C++、TypeScript、Core owner、统一库与完整使用示例，明确 bounded execute、streaming exchange、head/body 分离、取消和 Provider 差异。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

HTTP head/body、bounded/streaming 和 Provider 路径必须统一。Native libcurl 与 Standard Web Fetch 的实现能力不同，但不能产生 `NetworkHTTP`、浏览器专用方法或不同错误/生命周期。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

V2.3 实现者、Generator/CMake 维护者、示例作者和独立验收者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

只覆盖 HTTP client，不覆盖 Server、cookie jar、缓存、代理产品或业务重试。依赖 `@openfsn/ofsl-network` 的公开值类型，但 `network_http` 的物理 C ABI/WASM 不接收核心 unit handle。

## componentMap [组件地图]
> 要求：列出架构内所有组件，给出每个组件的职责、输入、输出、依赖关系。可用列表或表格组织。复杂组件可用 ### subId [本地化标题] 拆子节。

### publicIdentity [公开身份]

| 维度 | canonical | 禁止 |
|---|---|---|
| TypeScript | `import { HTTP, HTTPExchange } from "@openfsn/ofsl-network-http"` | `NetworkHTTP`、深路径 Provider import |
| C++ | `<OpenFSN/OFSL/HTTP.hpp>`、`<OpenFSN/OFSL/HTTPExchange.hpp>`、`openfsn::network::HTTP` | include Core/PAL 或编译 wrapper `.cpp` |
| C ABI | `ofsn_network_http.h`、`ofsn_http_*` | libcurl/Fetch 类型外泄 |
| Native | `ofsl_network_http`、`ofsl_network_http_static` | `ofsl_network_http_cpp_sdk_static` |
| CMake aggregate | `ofsl_network_http_static` 依赖 `ofsl_network_static` public values | 重编译核心包 Core |

C++ façade由 Generator 产生；out-of-line wrapper object 必须并入同一 HTTP library。C 与 C++ 使用同一库，`cpp_sdk` 只作为 Generator target 和 `dist/cpp_sdk/network_http/**` 生成目录，不是库名。

### typescriptDeclarations [TypeScript 规范声明]

```ts
import type { Context } from "@openfsn/ofsl-runtime";
import type {
  NetworkHeaders,
  NetworkOperationOptions,
  NetworkProviderIdentity,
} from "@openfsn/ofsl-network";

export type HTTPVersion = "http1_1" | "http2";
export type HTTPBody =
  | { kind: "none" }
  | { kind: "bytes"; data: Uint8Array }
  | { kind: "multipart"; parts: readonly HTTPMultipartPart[] };

export interface HTTPMultipartPart {
  headers: NetworkHeaders;
  body: Uint8Array;
}

export interface HTTPRequest {
  method: string;
  url: string;
  headers?: NetworkHeaders;
  body?: HTTPBody;
}

export interface HTTPStreamRequest {
  method: string;
  url: string;
  headers?: NetworkHeaders;
}

export interface HTTPProxyOptions {
  url: string;
  headers?: NetworkHeaders;
}

export interface HTTPCookie {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expiresEpochMs?: number;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: "strict" | "lax" | "none";
}
```

### typescriptOptionsResponses [TypeScript options 与 response]

```ts

export interface HTTPExecuteOptions extends NetworkOperationOptions {
  maxResponseBytes?: bigint;
  redirect?: "manual" | "follow";
  maxRedirects?: number;
  version?: "auto" | "http1_1" | "http2";
  decompress?: boolean;
  trustRef?: string;
  proxy?: HTTPProxyOptions;
  cookies?: readonly HTTPCookie[];
}

export type HTTPOpenOptions = Omit<HTTPExecuteOptions, "maxResponseBytes"> & {
  maxChunkBytes?: number;
};

export interface HTTPResponseHead {
  status: number;
  version: HTTPVersion;
  headers: NetworkHeaders;
  setCookies: readonly HTTPCookie[];
  provider: NetworkProviderIdentity;
}

export interface HTTPResponse {
  head: HTTPResponseHead;
  body: Uint8Array;
}
```

### typescriptClasses [TypeScript façade 与 exchange]

```ts

export declare class HTTP {
  static execute(
    request: HTTPRequest,
    options?: HTTPExecuteOptions,
    context?: Context,
  ): Promise<HTTPResponse>;

  static open(
    request: HTTPStreamRequest,
    options?: HTTPOpenOptions,
    context?: Context,
  ): Promise<HTTPExchange>;
}

export declare class HTTPExchange {
  write(
    chunk: Uint8Array,
    end: boolean,
    options?: NetworkOperationOptions,
  ): Promise<bigint>;
  read(maxBytes: number, options?: NetworkOperationOptions): Promise<HTTPChunk>;
  info(): HTTPResponseHead;
  cancel(): void;
  dispose(): void;
}

export interface HTTPChunk {
  data: Uint8Array;
  end: boolean;
}
```

默认值固定为 `timeoutMs=30000`、`maxResponseBytes=67108864`、`redirect="manual"`、`maxRedirects=5`、`version="auto"`、`decompress=true`、`maxChunkBytes=1048576`。Provider 不得读取隐式系统 proxy/cookie jar；显式 `follow` 每次 redirect 都必须重新执行权限和目标校验。

Native HTTP keep-alive 可以在同一物理连接上承载多个顺序请求，但不得复用已 `disposed` 或 transport-closed 的 session；同一物理连接只占用一次 `maxSessions` 配额。连接关闭必须唤醒 pending read/write 并移除 Provider 映射，随后到达的新请求必须创建新的有效 session。

对携带合法非空 `Origin` 的浏览器 HTTP 请求，Provider 自身产生的有界错误响应必须与应用响应遵循相同的无凭据 CORS 规则；至少覆盖请求体超限 `413`、session 配额拒绝 `503` 与 accept 超时 `504`。`Origin` 含 CR/LF 时必须拒绝反射，禁止关闭浏览器安全检查或返回通配凭据组合。

Provider在返回accept超时`504`时必须同时宣告并实际终止当前HTTP/1.1物理连接；旧keep-alive连接不得继续承载后续请求，新请求只能经新的物理连接创建有效session。终止必须遵守Server worker对transport的最终所有权，不得由响应回调直接释放仍在使用的connection。

### cppDeclarations [C++ 规范声明]

```cpp
namespace openfsn::network {

enum class HTTPVersion { HTTP1_1, HTTP2 };
enum class HTTPVersionPreference { Auto, HTTP1_1, HTTP2 };
enum class HTTPRedirectMode { Manual, Follow };
enum class HTTPCookieSameSite { Strict, Lax, None };

struct HTTPMultipartPart {
    NetworkHeaders headers;
    std::vector<std::byte> body;
};

struct HTTPBodyNone {};
struct HTTPBodyBytes { std::vector<std::byte> data; };
struct HTTPBodyMultipart { std::vector<HTTPMultipartPart> parts; };
using HTTPBody = std::variant<HTTPBodyNone, HTTPBodyBytes, HTTPBodyMultipart>;

struct HTTPRequest {
    std::string method;
    std::string url;
    NetworkHeaders headers;
    HTTPBody body = HTTPBodyNone{};
};

struct HTTPStreamRequest {
    std::string method;
    std::string url;
    NetworkHeaders headers;
};

struct HTTPProxyOptions {
    std::string url;
    NetworkHeaders headers;
};

struct HTTPCookie {
    std::string name;
    std::string value;
    std::optional<std::string> domain;
    std::optional<std::string> path;
    std::optional<std::int64_t> expiresEpochMs;
    bool secure = false;
    bool httpOnly = false;
    std::optional<HTTPCookieSameSite> sameSite;
};
}
```

### cppOptionsResponses [C++ options 与 response]

```cpp
namespace openfsn::network {

struct HTTPExecuteOptions : NetworkOperationOptions {
    std::uint64_t maxResponseBytes = 67108864;
    HTTPRedirectMode redirect = HTTPRedirectMode::Manual;
    std::uint16_t maxRedirects = 5;
    HTTPVersionPreference version = HTTPVersionPreference::Auto;
    bool decompress = true;
    std::optional<std::string> trustRef;
    std::optional<HTTPProxyOptions> proxy;
    std::vector<HTTPCookie> cookies;
};

struct HTTPOpenOptions : NetworkOperationOptions {
    HTTPRedirectMode redirect = HTTPRedirectMode::Manual;
    std::uint16_t maxRedirects = 5;
    HTTPVersionPreference version = HTTPVersionPreference::Auto;
    bool decompress = true;
    std::optional<std::string> trustRef;
    std::optional<HTTPProxyOptions> proxy;
    std::vector<HTTPCookie> cookies;
    std::uint32_t maxChunkBytes = 1048576;
};

struct HTTPResponseHead {
    std::uint16_t status;
    HTTPVersion version;
    NetworkHeaders headers;
    std::vector<HTTPCookie> setCookies;
    NetworkProviderIdentity provider;
};

struct HTTPResponse {
    HTTPResponseHead head;
    std::vector<std::byte> body;
};

struct HTTPChunk {
    std::vector<std::byte> data;
    bool end;
};
}
```

### cppClasses [C++ façade 与 exchange]

```cpp
namespace openfsn::network {

class HTTP final {
public:
    static HTTPResponse execute(
        const HTTPRequest& request,
        const HTTPExecuteOptions& options = {},
        const Context& context = Context::current());

    static HTTPExchange open(
        const HTTPStreamRequest& request,
        const HTTPOpenOptions& options = {},
        const Context& context = Context::current());
};

class HTTPExchange final {
public:
    ~HTTPExchange() noexcept;
    HTTPExchange(HTTPExchange&&) noexcept;
    HTTPExchange& operator=(HTTPExchange&&) noexcept;
    HTTPExchange(const HTTPExchange&) = delete;
    HTTPExchange& operator=(const HTTPExchange&) = delete;
    std::uint64_t write(std::span<const std::byte> chunk, bool end,
                        const NetworkOperationOptions& options = {});
    HTTPChunk read(std::uint32_t maxBytes,
                   const NetworkOperationOptions& options = {});
    HTTPResponseHead info() const;
    void cancel();
};

}
```

析构只释放资源；`cancel()` 取消交换但不代替析构。C++ 所有错误使用 `OFSLError`，HTTP status 不是 OFSL error。

### cAbiSymbols [C ABI 符号清单]

| API row | 业务 symbol | operation typedef | exact take / lifecycle |
|---|---|---|---|
| `NET-HTTP-EXECUTE` | `ofsn_http_execute` | `ofsn_http_execute_operation_t` | `ofsn_http_execute_operation_take_head_json` + `ofsn_http_execute_operation_take_body_bytes` |
| `NET-HTTP-OPEN` | `ofsn_http_open` | `ofsn_http_open_operation_t` | `ofsn_http_open_operation_take_exchange`；`ofsn_http_exchange_destroy` |
| `NET-HTTP-WRITE` | `ofsn_http_exchange_write` | `ofsn_http_exchange_write_operation_t` | `ofsn_http_exchange_write_operation_take_u64` |
| `NET-HTTP-READ` | `ofsn_http_exchange_read` | `ofsn_http_exchange_read_operation_t` | `ofsn_http_exchange_read_operation_take_info_json` + `ofsn_http_exchange_read_operation_take_body_bytes` |
| `NET-HTTP-INFO` | `ofsn_http_exchange_info` | none | response head canonical JSON size query |
| `NET-HTTP-CANCEL` | `ofsn_http_exchange_cancel` | none | synchronous cancel request；不替代 destroy |

### cAbiPrototypes [HTTP C 原型]

```c
typedef struct ofsn_http_exchange ofsn_http_exchange_t;
typedef struct ofsn_http_execute_operation ofsn_http_execute_operation_t;
typedef struct ofsn_http_open_operation ofsn_http_open_operation_t;
typedef struct ofsn_http_exchange_write_operation
    ofsn_http_exchange_write_operation_t;
typedef struct ofsn_http_exchange_read_operation
    ofsn_http_exchange_read_operation_t;

ofsn_status_t ofsn_http_execute(
    const uint8_t* request_json, uint64_t request_json_length,
    const uint8_t* request_body, uint64_t request_body_length,
    const uint8_t* options_json, uint64_t options_json_length,
    ofsn_http_execute_operation_t** out_operation);
ofsn_status_t ofsn_http_open(
    const uint8_t* request_json, uint64_t request_json_length,
    const uint8_t* options_json, uint64_t options_json_length,
    ofsn_http_open_operation_t** out_operation);
ofsn_status_t ofsn_http_exchange_write(
    ofsn_http_exchange_t* exchange,
    const uint8_t* chunk, uint64_t chunk_length, int32_t end,
    const uint8_t* options_json, uint64_t options_json_length,
    ofsn_http_exchange_write_operation_t** out_operation);
ofsn_status_t ofsn_http_exchange_read(
    ofsn_http_exchange_t* exchange, uint32_t max_bytes,
    const uint8_t* options_json, uint64_t options_json_length,
    ofsn_http_exchange_read_operation_t** out_operation);
ofsn_status_t ofsn_http_exchange_info(
    ofsn_http_exchange_t* exchange,
    uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);
ofsn_status_t ofsn_http_exchange_cancel(ofsn_http_exchange_t* exchange);
ofsn_status_t ofsn_http_exchange_destroy(ofsn_http_exchange_t* exchange);
```

### cAbiAuthorization [HTTP C 授权与 body 规则]

所有异步 symbol family 必须包含 `poll/take/cancel/destroy`；每个受权限保护的业务操作只生成 IDL `cSymbol` 的唯一入口，并在首个非 owner 位置插入 `const ofsn_context_t* auth`；禁止 `_with_auth`、无 auth shim 或 default context，operation 机制符号和 resource destroy 不生成授权变体。请求/响应 body、multipart part body 和 streaming chunk 都不得进入 JSON Base64；bounded multipart 的 metadata JSON 按 part 顺序记录 `{offset,length,headers}` 并引用单一连续 `request_body`，offset 必须无重叠且完整落在该 byte buffer 内。

### coreOwner [Core 与 Provider]

`HTTPCore` 是 method/URL/header/redirect/body limit/error 的唯一语义 owner；`HTTPExchangeCore` 是 request/response 状态、backpressure、cancel 和 EOF 的唯一 owner。Native Provider 只做实际 HTTP I/O，Standard Web Provider 只桥接 Fetch/Streams；两者必须返回相同 `HTTPResponseHead`、stable error 和 operation 状态。Provider 不得自行 follow redirect、自动加载系统凭据或扩大 header 权限。

### completeExamples [完整使用示例]

TypeScript bounded 示例：

```ts
import { HTTP } from "@openfsn/ofsl-network-http";

const response = await HTTP.execute({
  method: "GET",
  url: "http://127.0.0.1:39003/hello",
  headers: { entries: [{ name: "accept", value: "text/plain" }] },
}, {
  redirect: "manual",
  timeoutMs: 10_000,
});

console.log(`status=${response.head.status}`);
console.log(new TextDecoder().decode(response.body));
```

TypeScript streaming 示例：

```ts
import { HTTP } from "@openfsn/ofsl-network-http";

const exchange = await HTTP.open({
  method: "POST",
  url: "http://127.0.0.1:39003/echo",
  headers: {
    entries: [{ name: "content-type", value: "application/octet-stream" }],
  },
});

try {
  await exchange.write(new TextEncoder().encode("ping"), true);
  const head = exchange.info();
  console.log(`status=${head.status}`);

  for (;;) {
    const chunk = await exchange.read(64 * 1024);
    console.log(new TextDecoder().decode(chunk.data));
    if (chunk.end) break;
  }
} finally {
  exchange.dispose();
}
```

C++ bounded 示例：

```cpp
#include <OpenFSN/OFSL/HTTP.hpp>
#include <iostream>

int main() {
    using namespace openfsn::network;
    HTTPRequest request;
    request.method = "GET";
    request.url = "http://127.0.0.1:39003/hello";
    request.headers.entries.push_back({"accept", "text/plain"});

    HTTPExecuteOptions options;
    options.redirect = HTTPRedirectMode::Manual;
    options.timeoutMs = 10000;
    const auto response = HTTP::execute(request, options);
    std::cout << "status=" << response.head.status
              << " bytes=" << response.body.size() << '\n';
    return 0;
}
```

C++ 示例必须只 include 公开头并链接 `ofsl_network_http_static`，不能使用 libcurl API；source-free compile inventory 中不得出现 Core/C API/generated wrapper 源码。

### acceptance [冻结与验收]

V2.3 必须分别验证 bounded、streaming、redirect manual/follow、response limit、cancel、HTTP/1.1、Native/Standard Web parity，以及 capability 明确宣告支持时的 HTTP/2。未宣告的 HTTP/2 与 gzip/deflate 必须按受管计划记录为明确限制，不得伪装成功或借用宿主偶然依赖。packed consumer 只能使用 `@openfsn/ofsl-network-http` tgz 与 exact `@openfsn/ofsl-network` artifact；source-free C++ compile trace 的实现源码命中必须为 0。

## dataFlow [数据流]
> 要求：描述数据/控制在组件之间的流动路径、触发条件、关键变换。用文字、列表或顺序步骤代替图示亦可。

1. request metadata 进入 canonical JSON，body 保持 raw bytes；C ABI 创建 HTTP operation。
2. 生成 C ABI 按 DSL 权限声明在 I/O 前授权；`HTTPCore` 完成 URL/header/limit/状态校验后选择 Provider。后续 exchange 业务调用分别授权，operation 清理不附加业务权限。
3. response head 先归一，body 通过独立 byte channel 返回；bounded façade 在生成 SDK 中消费同一 exchange 机制并受 `maxResponseBytes` 限制。
4. Native C/C++ 链接同一 `ofsl_network_http[_static]`；TS/WASM 使用独立 `network_http.wasm`。
5. loopback fixture、package-first TS consumer 和 source-free C++ EXE 共享同一向量并生成 receipt。

## trustBoundary [信任边界]
> 要求：声明信任边界与安全假设：谁信任谁、哪些输入需校验、哪些操作需鉴权、对抗模型与已知威胁。子节可拆出独立威胁类别（如 antiAiBypass、injectionDefense）。

- URL、headers、proxy、cookies、redirect location、compressed body 和 Provider detail 均不可信。
- CR/LF、非法 method/status/header、decompression bomb 和 body 超限必须在 Core fail-closed；redirect 每跳必须经唯一公共授权入口重新授权，拒绝时目标 I/O 计数为零。该入口不足时保持 follow 阻塞，不得直接启用 libcurl 自动 follow。
- secret/token 不得进入示例、receipt 或错误 detail；TLS 证书验证不得因 Provider fallback 被关闭。
- `trustRef`只由宿主受管resolver解析为CA bundle；缺失、拒绝或非法材料必须fail-closed，Standard Web不支持隔离自定义CA时返回`NOT_SUPPORTED`，禁止关闭验证。
- Browser limitations 必须可观察，不能把缺失 HTTP/2、proxy 或 raw header 能力伪装成功。
- 本文是契约，不证明 libcurl、Fetch、WASM、package 或 EXE 已实现。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.8 | 2026-09-28 | 对齐 RFC-0028：权限业务操作仅保留同一 cSymbol 条件 auth 签名，禁止 `_with_auth` 与无 auth shim。
- 1.7 | 2026-09-07 | 按已批准RFC-0022补齐HTTP execute/open的`trustRef`公开声明与宿主受管解析、Standard Web fail-closed边界。
- 1.6 | 2026-09-06 | 固定accept超时504必须终止旧keep-alive物理连接，并保持Server worker对transport的最终所有权。
- 1.5 | 2026-09-06 | 固定Provider生成的413/503/504浏览器错误响应CORS规则，合法Origin无凭据反射且拒绝CR/LF注入。
- 1.4 | 2026-09-06 | 冻结keep-alive连接复用、session失效摘除与maxSessions计数语义，并明确HTTP/2/压缩只在能力宣告时验收。
- 1.3 | 2026-09-05 | 将权限归属对齐生成公共入口；每跳目标授权不足时follow保持阻塞，不得自动放行。
- 1.2 | 2026-08-30 | 展开 HTTP 全部 TS/C++ 类型、multipart raw-body 投影、精确 C ABI 原型与 operation take 名，并补齐 TS/C++ bounded/streaming 示例。
- 1.1 | 2026-08-30 | 固定 HTTP/HTTPExchange 简洁类名、C ABI、C++ wrapper同库、TS、统一库、head/body 分离和完整 bounded/streaming 示例。
- 1.0 | 2026-08-30 | 建立 HTTP 跨语言 API 契约。
