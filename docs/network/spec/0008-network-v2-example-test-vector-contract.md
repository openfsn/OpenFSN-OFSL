---
id: ofsl-network-v2-example-test-vector-contract
protocol: aiep@1.0
template: ArchitectureV1
type: doc.architecture
status: active
module: network
version: "1.7"
datetime: "2026-09-07T11:31:24+08:00"
---

# title [network V2 示例、EXE 与测试向量契约]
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

[network V2 Core、库、SDK 与 EXE 交付契约](0002-network-v2-library-sdk-executable-contract.md)

## versionNaming [版本与命名]
> 要求：说明本架构文档遵循的版本规约与命名约定。包括版本号格式、命名空间、术语缩写表。

示例使用 package-first、source-free、loopback/hermetic fixture 和 `ofsl-network-example@1` 输出；开发者 EXE 名采用 `ofsl_network_<scenario>_example[.exe]`，不使用带点的内部测试 target 名作为交付文件名。

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

冻结每个模块的完整示例源码要求、CMake/TS 消费方式、EXE、测试向量、退出码和验收输出，避免后续对话只创建空壳文件或用 mock/公网冒充真实消费。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

只有名称没有源码、编译清单、运行命令和预期输出无法约束后续开发。crypto/OFSTD 的 package-first 经验表明，C++ consumer 必须只使用交付头和预编译库，TS consumer 必须只安装 tgz 并加载 manifest WASM；文档通过与真实 EXE 运行是不同证据层。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

所有 network 功能卡实现者、示例作者、测试者、package 维护者和独立验收者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

只定义示例和验收，不替代 Core/Provider 实现或 required platform/provider 运行证据。示例不得打包、物化、编译 OFSL 源码、下载服务、依赖公网或修补 SDK；缺产物/工具/Provider 时退出 `3` 并标 blocked。

## componentMap [组件地图]
> 要求：列出架构内所有组件，给出每个组件的职责、输入、输出、依赖关系。可用列表或表格组织。复杂组件可用 ### subId [本地化标题] 拆子节。

### layout [固定目录]

每个 package/scenario 必须具有完整的 README、TS、C++、CMake 和 metadata，禁止用共享万能 `main.cpp` 根据 unit 名硬编码行为。

```text
examples/network-v2/
  packages/@openfsn/ofsl-network/
    capability/{README.md,case.ts,cpp/main.cpp,cpp/CMakeLists.txt,example.json}
    dns/{README.md,case.ts,cpp/main.cpp,cpp/CMakeLists.txt,example.json}
    tcp/{README.md,case.ts,cpp/main.cpp,cpp/CMakeLists.txt,example.json}
    udp/{README.md,case.ts,cpp/main.cpp,cpp/CMakeLists.txt,example.json}
  packages/@openfsn/ofsl-network-http/{README.md,case.ts,cpp/main.cpp,cpp/CMakeLists.txt,example.json}
  packages/@openfsn/ofsl-network-websocket/{README.md,case.ts,cpp/main.cpp,cpp/CMakeLists.txt,example.json}
  packages/@openfsn/ofsl-network-server/{README.md,case.ts,cpp/main.cpp,cpp/CMakeLists.txt,example.json}
  integration/{ts,cpp}/
  fixtures/{dns,tcp,udp,http,websocket,server,gateway}/
  shared/
```

`shared` 只能保存输出 schema、fixture client、manifest 读取和无语义的参数解析；不得集中实现 DNS/TCP/HTTP 等行为。每个 `case.ts` 必须从正式 package root import；每个 C++ target 必须从 CMake package/include/library manifest 消费。

### executableIdentity [EXE 与场景]

| unit | target | 交付文件 | 必测成功路径 | 必测失败路径 |
|---|---|---|---|---|
| capability | `ofsl_network_capability_example` | `ofsl_network_capability_example.exe` | capabilities/limitations/provider | permission denied、明确 unavailable provider |
| DNS | `ofsl_network_dns_example` | `ofsl_network_dns_example.exe` | loopback fixture resolve、排序去重 | invalid name、timeout、permission denied |
| TCP | `ofsl_network_tcp_example` | `ofsl_network_tcp_example.exe` | loopback connect/partial write/read/EOF | timeout、BUSY、dispose 后调用 |
| UDP | `ofsl_network_udp_example` | `ofsl_network_udp_example.exe` | bind/send/receive 完整 datagram | oversize/truncated、broadcast denied |
| HTTP | `ofsl_network_http_example` | `ofsl_network_http_example.exe` | bounded/stream/redirect | response limit、cancel、unauthorized redirect |
| WebSocket | `ofsl_network_websocket_example` | `ofsl_network_websocket_example.exe` | text/binary/subprotocol/close | invalid UTF-8、message limit、abnormal close |
| Server | `ofsl_network_server_example` | `ofsl_network_server_example.exe` | local TCP/HTTP/WebSocket session | limit、listener dispose、TLS secret denial |
| Family | `ofsl_network_family_example` | `ofsl_network_family_example.exe` | 四包顺序消费 | artifact/version/API digest mismatch |

POSIX 使用同名无 `.exe` 文件。内部 test binary 可以有其他名称，但不得物化到 public SDK `bin` 或替代开发者 EXE。

### cmakeConsumer [C++ source-free 消费模板]

每个示例的 `CMakeLists.txt` 至少满足以下规范形态：

```cmake
cmake_minimum_required(VERSION 3.24)
project(ofsl_network_dns_example LANGUAGES CXX)

find_package(OpenFSNOFSLNetwork CONFIG REQUIRED)

add_executable(ofsl_network_dns_example main.cpp)
target_compile_features(ofsl_network_dns_example PRIVATE cxx_std_20)
target_link_libraries(ofsl_network_dns_example PRIVATE ofsl_network_static)
```

HTTP/WebSocket/Server 分别链接 `ofsl_network_http_static`、`ofsl_network_websocket_static`、`ofsl_network_server_static`。禁止 `add_subdirectory` OFSL、`FetchContent` 本仓、include `cpp/**`、编译 `dist/**.cpp`、Core、C API glue、Generator wrapper 或使用 absolute source include。

compile/link inventory 必须记录所有 source、include、library、runtime DLL/WASM 与 SHA-256，并断言：

```text
implementationSourceHits=[]
generatedWrapperSourceHits=[]
workspaceSiblingHits=[]
junctionHits=[]
```

### typescriptConsumer [TS/WASM 消费模板]

每个 TS sandbox 必须拥有独立 `package.json`、lockfile 和 `node_modules`，只安装 `dist/_artifacts/*.tgz`。运行时从 package manifest 读取每 unit `moduleUrls`，不得访问 `dist/sdk/modules/**`、workspace package 或 sibling source。

```ts
import { DNS } from "@openfsn/ofsl-network";

const result = await DNS.resolve("fixture.test", {
  family: "any",
  timeoutMs: 5_000,
});

console.log(JSON.stringify({ count: result.length }));
```

Browser case 必须运行真实 `.wasm` 并记录浏览器控制台、network request、WASM digest 和 Provider identity；Node 中直接 import TS 但未加载 WASM 不能证明 TS/WASM GREEN。

### chatIntegration [Web/Native 聊天集成示例]
> 要求：冻结聊天示例的共享 wire、目录、listener 拓扑、runner 投影和独立验收边界；本节不新增 Network contract，也不改变 `0008` Phase 5 静态站点状态。

#### fixedLayout [固定目录]

聊天示例固定落在 `examples/network-v2/chat/`，由一个 Web TS/WASM client、一个 Native C++ client 和一个 Native C++ Server 组成：

```text
examples/network-v2/chat/
  README.md
  web/{README.md,index.html,main.ts,example.json}
  client/cpp/{README.md,main.cpp,CMakeLists.txt,example.json}
  server/cpp/{README.md,main.cpp,CMakeLists.txt,example.json}
tests/modules/network/vectors/network-v2-vectors.json  # 唯一协议/向量 SSOT
scripts/examples/network-v2/run-chat-consumers.mjs
tests/examples/networkV2ChatIntegration.test.mjs
tests/browser/checkNetworkV2Chat.mjs
```

`web/main.ts`、`client/cpp/main.cpp` 和 `server/cpp/main.cpp` 只能消费正式 `dist/_artifacts/*.tgz` 或 `OpenFSNOFSLNetwork` CMake package。Native C++ `CMakeLists.txt` 必须使用 `find_package(OpenFSNOFSLNetwork CONFIG REQUIRED)` 和公开 static target，禁止 `add_subdirectory`、`FetchContent`、绝对源码 include、`cpp/core`、`cpp/pal`、`dist/**.cpp`、C API glue、Generator wrapper 或 JSON parser。Web sandbox 必须自带独立 `package.json`、lockfile 和 `node_modules`，只安装受管 tgz，并从 package manifest 加载真实 WASM。

#### protocol [ofsl-chat@1 有界文本协议]

聊天协议版本固定为 `ofsl-chat@1`。所有 wire 都是单个合法 UTF-8 text body 或 text frame；`clientId` 和 `messageId` 只能使用安全 ASCII token `[A-Za-z0-9_-]+`，`text-rest` 必须非空、不得包含 CR/LF，超出声明 limit 或非法 UTF-8 必须 fail-closed。应用层错误使用 `ERROR CHAT_*`，客户端公开 API 的 preflight/权限错误使用独立 `clientError`，不得把应用错误伪装成 OFSN wire。协议只允许以下 kind：

```text
JOIN <clientId>
MSG <messageId> <text-rest>
ACK <messageId>
CHAT <clientId> <messageId> <text-rest>
ERROR <code>
```

`JOIN` 必须先于同一 session 的 `MSG`；Server 固定维护一个 room、session/client/message sequence，拒绝未知 kind、重复 `JOIN`、重复 `messageId` 和顺序错误，并按到达顺序向已加入 session broadcast `CHAT`。`ACK` 只发送给产生该 `MSG` 的 sender session，`CHAT` 才广播给全部已加入 session。`NET-CHAT-WS-MSG-ACK-CHAT-001` 还必须声明 `broadcast.senderClientId`、`broadcast.receiverClientId`、`senderFrames`、`receiverFrames` 和正整数 `receiverHoldMs`；runner 必须在同一独立 Server/room 中启动真实 sender 与 receiver，sender 的 ACK 和 receiver 的 CHAT 分别验收，禁止把 sender self-echo 单独当作广播证据。`ACK` 和 `CHAT` 的序列必须由真实 session 状态产生，禁止回显向量的 `expected`。JSON 只能出现在 vector manifest、descriptor 和 `--ci-json` 证据控制面，不能出现在聊天 HTTP body 或 WebSocket frame。`chatMaxMessageBytes` 是聊天应用层限制：HTTP 负例固定观察 `413` 与 `ERROR CHAT_MESSAGE_TOO_LARGE`，WS 负例观察同一应用错误和 close；permission 只观察缺少客户端 context 权限得到 OFSN `-9`，不再附加 HTTP `403` 或伪造 wire。

#### httpAndWebSocket [HTTP/WS 主场景]

| 路由 | 输入 | 成功响应 | 约束 |
|---|---|---|---|
| `GET /chat/health` | `Accept: text/plain` | `200 text/plain; charset=utf-8`，固定文本 `ofsl-chat@1 HEALTHY` | 只证明聊天 Server health，不是静态文件服务 |
| `POST /chat/message` | `Content-Type: text/plain; charset=utf-8`、`X-OFSL-Chat-Client: <clientId>`，body 为 `MSG <messageId> <text-rest>` | `200 text/plain; charset=utf-8`，`ACK <messageId>` | 同一 `MSG` 语义必须与 WS 一致；无权限、无效输入、超限分别保留稳定错误 |
| `WS /chat/ws` | 仅 `ofsl-chat@1` text frame | `JOIN` 建立 session；`MSG` 按序产生 `ACK`、`CHAT` | `JOIN`/`MSG`/错误/close 的生命周期必须可观察；禁止 JSON frame |

Native C++ Server EXE 是唯一真实 listener owner。在同一进程中分别创建两个动态 loopback listener：一个 `HTTP listener` 承载 `/chat/health`、`/chat/message`，另一个 `WebSocket listener` 承载 `/chat/ws`；两者不能以一个 `protocol` listener 同时承载 HTTP 和 WebSocket。Server 参数固定为 `vectorId`、`vectorDigest`、`--ready-file <temp/**/chat-ready.json>`，不得把尚未知道的 endpoint 作为 argv 输入。两个 listener 成功后，Server 必须把包含 `schemaVersion`、`vectorId`、`vectorDigest`、`httpEndpoint`、`wsEndpoint` 的 machine-readable ready receipt 原子写入该文件；ready 不得写 stdout。

Browser Web client 只能通过原生 HTTP/WebSocket Provider 连接 Native Server；不得调用 `Server.listen`、`placement=local` 或把 Gateway/fixture 称作浏览器本地 Server。Browser harness 可以启动 asset server，但它只能托管测试 `index.html`、JavaScript 和 WASM 资产，不得处理 `/chat/health`、`/chat/message` 或 `/chat/ws`；asset server 不计入聊天 Server 或 `NETWORK_STATIC_SITE_GREEN` 证据。

#### runnerProjection [runner argv/stdin 投影]

`run-chat-consumers.mjs` 必须读取唯一 `tests/modules/network/vectors/network-v2-vectors.json` 中 `scenario=network_chat` 的 `NET-CHAT-*` case，不得另写聊天常量清单。runner 把当前向量投影为下表输入，C++ EXE 不解析 JSON；descriptor 的 `requiredProviderRoles` 是场景角色，`expectedProviderIdentities` 只能是 `ofsl-native` 或 `standard-web-browser`。runner 必须对 `--ready-file` 做有界等待和 schema/字段校验，校验成功后才启动 clients；完成或失败均只清理本轮、且解析在项目 `temp/**` 内的 ready 文件：

| 投影面 | 固定字段 | 规则 |
|---|---|---|
| Native Server argv | `vectorId`、`vectorDigest`、`readyFile` | `readyFile` 固定解析为项目 `temp/**/chat-ready.json`；Server 在 listener 成功后写入动态 endpoint |
| Native client argv | `vectorId`、`vectorDigest`、目标 endpoint | 只允许 runner 提供动态端点，禁止 EXE 自造另一份 manifest |
| Native client/server stdin | route、headers/client context、`ofsl-chat@1` wire text 或 frame 顺序 | 只能是当前 vector 的稳定文本投影；EXE 必须执行真实 state machine 并输出 transcript |
| `--ci-json` stdout | `schemaVersion`、`vectorId`、`vectorDigest`、provider/artifact、cases、status | stdout 只输出最终一个 `ofsl-network-example@1` JSON 对象；ready 只写文件，不得污染 stdout；JSON 是控制面证据，不是聊天 wire |

runner 必须按顺序启动并回收 Native Server、Native client 和真实 Browser case；广播 case 还必须在同一 room 保持第二个 Native 或 Chromium receiver 连接并把 receiver transcript 纳入判定，缺少正式 package、WASM、CMake target、真实浏览器或双 listener 时退出 `3` 并标记 `blocked`。`--ci-json` 下 stdout 只能在所有 clients 完成后输出一个最终 JSON；ready 文件不写 stdout。完成或失败只清理本轮 `temp/**/chat-ready.json`，不得触碰其他 lane。诊断入口 `--diagnostic dns|tcp|udp|server|gateway` 必须复用既有 canonical lane/runner，不得复制聊天 case 逻辑。malformed WebSocket、header limit、timeout/cancel/dispose race 等底层协议向量复用既有 canonical Network tests/diagnostics，不要求聊天示例重复造向量。

每个Browser projection必须由runner启动为独立的有界单JSON子进程，固定调用受管browser harness并设置整体deadline。子进程输出一个合法最终JSON后若仍因浏览器句柄、pipe或其他资源不退出，runner必须在短grace后只终止该子进程树并保留结果中的lifecycle字段；在deadline前没有合法JSON则按真实failed/blocked分类。禁止把Playwright直接import到长期runner进程，也禁止因一个引擎残留句柄阻塞其他platform或最终receipt。

Native CMake消费者必须显式选择受管工具链并从实际cache读回compiler、linker及MSVC toolset，禁止仅相信请求参数。共享构建锁必须记录owner进程，只能回收已确认死亡的owner，legacy无owner锁须经过固定宽限期；构建与测试总预算从唯一正式超时SSOT派生，各测试不得复制硬编码构建超时。

#### chatVectors [聊天向量与负例]

唯一向量 SSOT 是 `tests/modules/network/vectors/network-v2-vectors.json`，其中 `cases[]` 只能追加带 `scenario=network_chat` 的 `NET-CHAT-*`。每项必须包含 `apiRowId`、真实 owner `unit`（`network_http`、`network_websocket` 或 `network_server`）、`participatingUnits`、`fixture`、`input`、`expected`、`requiredPlatforms`、`requiredProviderRoles`、`expectedProviderIdentities` 和正整数 `timeoutMs`；`vectorDigest` 必须由该 manifest 计算。Phase10B聊天应用集合覆盖：health、HTTP `MSG`→`ACK`、WS `JOIN`、WS `MSG`→`ACK`+`CHAT`、JOIN 前 MSG、重复/顺序错误、非法 token、空文本、CR/LF、Native/public-client 非法 UTF-8 preflight、非法 endpoint/URL、HTTP/WS 应用层 oversize、close、permission 和 Browser local-listen boundary。应用/客户端错误必须分层表达：`applicationError` 使用 `CHAT_*`，`clientError` 使用公开 OFSN 错误码；无效输入只在向量中作为负例表达，不能让 runner 直接把 expected bytes 回显成通过。

#### independentGreen [独立 GREEN 门]

| 证据 | 必须证明 | 不能替代 |
|---|---|---|
| `NETWORK_CHAT_INTEGRATION_GREEN` | 同一 `NET-CHAT-*` SSOT 驱动 Native Server、Native client 和真实 Browser Web TS/WASM client；双 listener ready、health、HTTP/WS wire 顺序、单 room sequence、ACK/broadcast、负例、Native↔Web parity、artifact/provider/vector digest 和浏览器 receipt 全部通过 | family link EXE、七 lane 通过、Node fixture、asset server 处理 `/chat/*`、JSON wire、Gateway listener 或静态站点 |
| `NETWORK_CHAT_DIAGNOSTICS_GREEN` | DNS/TCP/UDP/Server/Gateway 作为独立 diagnostic lane 复用既有 runner，并各自保留 provider、生命周期、权限/超时和失败输出 | 聊天成功、复制 case、把诊断协议伪装成聊天传输 |
| `NETWORK_CHAT_PACKAGE_GREEN` | Web tgz-only/真实 WASM、C++ install/package-only、source-free compile/link inventory、`--ci-json` 的 vector digest 和 exact artifact/readback 全部通过 | workspace package、Junction、Core/PAL/Generator 源码、C++ JSON parser 或第二份向量清单 |

上述聊天门只证明示例消费者链；`0008` Phase 5 的 `NETWORK_STATIC_SITE_GREEN` 仍独立判断，聊天的可编程 HTTP response 不得传入 `NetworkStaticSiteOptions` 或 `documentRoot`，也不得托管 HTML/JS/CSS/图片。

### fixtureContract [本地可重复 fixture]

| fixture | 规则 |
|---|---|
| DNS | 受管 resolver/Host Bridge fixture 固定 `fixture.test` A/AAAA、顺序和延迟；不得改系统 hosts |
| TCP | loopback 随机端口，脚本从 stdout JSON 读取实际端口；覆盖 partial I/O/EOF/timeout |
| UDP | loopback 随机端口；保留 datagram boundary；可配置 oversize/truncate |
| HTTP | loopback origin；固定 redirect、compression、stream、slow、oversize endpoints |
| WebSocket | loopback echo；固定 subprotocol、fragment、invalid/oversize/abnormal cases |
| Server | 测试进程分配端口，真实 SDK listener 与独立 fixture client 交互 |
| Gateway | 独立受管 deployment receipt；本地 mock 只能做 focused，不可签 required provider GREEN |

fixture 启动必须输出 `{ready,host,port,pid,scenarioVersion}` canonical JSON；聊天 Server 例外地把 ready receipt 原子写入 `--ready-file` 指定的 `temp/**/chat-ready.json`，不得写 stdout。停止必须验证只终止本轮 pid。端口冲突、缺 Provider 或平台能力不足为 blocked，不得改用公网服务。

### outputContract [输出与退出码]

所有 TS case 和 C++ EXE 在 `--ci-json` 下只向 stdout 输出一个 JSON 对象：

```json
{
  "schemaVersion": "ofsl-network-example@1",
  "package": "@openfsn/ofsl-network",
  "unit": "network_dns",
  "version": "2.2.0",
  "runtime": "native-cpp",
  "provider": { "requested": "native", "resolved": "native" },
  "cases": [{ "id": "NET-DNS-RESOLVE-001", "status": "pass" }],
  "passed": 1,
  "failed": 0,
  "status": "pass"
}
```

退出码固定：`0=PASS`、`1=case FAIL`、`2=示例/API/输出契约错误`、`3=artifact/environment/provider blocked`。stderr 只用于脱敏诊断；交互运行可以输出人类文本，但不能改变行为。

### vectorManifest [测试向量 manifest]

canonical 文件固定为 `tests/modules/network/vectors/network-v2-vectors.json`。每项至少包含：

```json
{
  "id": "NET-TCP-READ-001",
  "apiRowId": "NET-TCP-READ",
  "unit": "network_tcp",
  "fixture": "tcp.partial-eof.v1",
  "input": {},
  "expected": {},
  "requiredPlatforms": [],
  "requiredProviderRoles": [],
  "expectedProviderIdentities": [],
  "timeoutMs": 10000
}
```

| 前缀 | 必测内容 |
|---|---|
| `NET-CAP-*` | capability、limitation、权限过滤、provider attempts |
| `NET-DNS-*` | IPv4/IPv6/any、排序、invalid、timeout |
| `NET-TCP-*` | connect/read/write/EOF/partial/BUSY/lifecycle |
| `NET-UDP-*` | bind/datagram/truncate/broadcast/lifecycle |
| `NET-HTTP-*` | bounded/stream/redirect/compression/proxy/cookie/limit/cancel |
| `NET-WS-*` | handshake/subprotocol/text/binary/fragment/limit/close |
| `NET-SRV-*` | protocol/placement/accept/limit/TLS/Gateway denial |
| `NET-PARITY-*` | Native C++ 与 TS/WASM stable error/result/lifecycle |
| `NET-PKG-*` | tgz/CMake install/source-free/exact dependency/readback |

required platform/provider 只能 pass/fail/blocked，不能 skip；optional 项可 skip 但必须保存原因和 capability evidence。

### gateSequence [验收顺序]

| Gate | 证据 | 允许结论 |
|---|---|---|
| `API_COMPILE_GREEN` | C header compile、C++ public-header compile/link against unified library、TS `tsc --noEmit` | 仅 API 投影可编译 |
| `CORE_VECTOR_GREEN` | Core 与 Provider focused 正负向量 | 仅对应 unit Core |
| `C_ABI_GREEN` | symbol inventory、buffer/auth/lifecycle tests | 仅 C ABI |
| `NATIVE_CPP_GREEN` | CMake install + source-free EXE runtime | 仅本平台 C++ consumer |
| `TS_WASM_GREEN` | tgz-only + real WASM/browser runtime | 仅对应浏览器/provider |
| `PACKAGE_GREEN` | exact artifact/export/dependency/readback | 仅本地包候选 |
| version receipt | 本Lane必需gate绑定同一clean `S_i`/API/artifact，receipt只在后续`F_i`归档且foundationSourceHead固定为`S0` | 对应Lane本地leaf GREEN |
| aggregate receipt | 只读验证input receipt path+SHA-256与exact artifacts；不得调用leaf runner | transport或family本地聚合GREEN，不替代leaf |

文档审计不能替代任何表中技术 gate；单一 EXE 成功不能替代错误向量或跨语言 parity。

## dataFlow [数据流]
> 要求：描述数据/控制在组件之间的流动路径、触发条件、关键变换。用文字、列表或顺序步骤代替图示亦可。

1. API row 和向量 manifest 先冻结，示例只引用允许的 rowId，不可自行增加 API。
2. producer 构建逐 unit Native/WASM、CMake config 与 tgz，写 artifact manifest。
3. leaf runner 在 `temp/network-v2/<lane>/<case>/**` 创建 fresh sandbox，安装受管产物并启动本地 fixture；aggregate runner只能读取leaf artifacts/receipts，禁止调用leaf runner。
4. C++ consumer 从 CMake install 构建 source-free EXE；TS consumer 从 tgz 加载真实 WASM。
5. runner 捕获 compile inventory、stdout/stderr digest、退出码、Provider identity、fixture receipt 和 artifact digest。
6. 独立验收者在clean source `S_i`完成磁盘readback，再把`network-receipt@1`写入后续archive `F_i`；`F_i`只运行只读verifier，任何digest变化使证据stale并要求新建`S_i/F_i`。

## trustBoundary [信任边界]
> 要求：声明信任边界与安全假设：谁信任谁、哪些输入需校验、哪些操作需鉴权、对抗模型与已知威胁。子节可拆出独立威胁类别（如 antiAiBypass、injectionDefense）。

- tgz、CMake config、artifact manifest、fixture 输出、EXE JSON 和 Provider identity 都是不可信输入，必须 schema 校验。
- 示例不得读取真实凭据、系统代理、系统 cookie jar、用户 hosts 文件或公网 DNS；所有 secret 使用不可提交 reference。
- CMake/source inventory 必须识别 symlink/Junction 和真实目标，禁止把链接源码冒充安装 SDK。
- runner 不得自动修补包、复制 missing DLL/WASM、编译 wrapper/Core 源码或将 blocked 改写为 pass。
- 只清理本轮创建且已核对位于 `temp/network-v2/**` 的 sandbox/fixture，不删除其他 lane 内容。
- Firefox自定义CA验收必须使用独立enterprise policy导入测试CA并访问公开Server SDK的HTTPS/WSS listener；禁止`ignoreHTTPSErrors`、修改系统信任库或用Node客户端替代浏览器。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.7 | 2026-09-07 | 固定Firefox自定义CA HTTPS/WSS验收必须使用独立enterprise policy且禁止证书错误绕过。
- 1.6 | 2026-09-07 | 固定Browser projection有界单JSON子进程、输出后grace收口与整体deadline，防止Firefox残留句柄挂住runner。
- 1.5 | 2026-09-06 | 固定Native消费者实际compiler/linker/cache读回、owner构建锁恢复及统一构建超时SSOT。
- 1.4 | 2026-09-04 | 收敛 Phase10B 聊天向量的真实 owner/scenario、provider role/identity、应用/客户端错误分层与应用层消息限制；明确底层 canonical Network 向量复用边界。
- 1.3 | 2026-09-04 | 同步 Web/Native 聊天固定目录、`ofsl-chat@1` 文本 grammar、双动态 listener、runner argv/stdin 投影、asset server 边界、NET-CHAT 向量和独立聊天 GREEN 门。
- 1.2 | 2026-08-31 | 固定leaf runner的`S_i→F_i`归档、全链`foundationSourceHead=S0`与aggregate只读artifact/receipt而不调用leaf runner。
- 1.1 | 2026-08-30 | 冻结逐 unit 目录、自然 EXE 名、source-free CMake、tgz-only TS/WASM、loopback fixture、输出 schema、向量和分层 GREEN 门禁。
- 1.0 | 2026-08-30 | 建立示例、EXE 和测试向量契约。
