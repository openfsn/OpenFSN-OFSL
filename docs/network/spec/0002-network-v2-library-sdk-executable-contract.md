---
id: ofsl-network-v2-library-sdk-executable-contract
protocol: aiep@1.0
template: ArchitectureV1
type: doc.architecture
status: active
module: network
version: "1.3"
datetime: "2026-08-31T00:00:00+08:00"
---

# title [network V2 Core、库、SDK 与 EXE 交付契约]
> 要求：用一句话概括本文档描述的架构对象。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级 API 契约 |
| `versionNaming` | 版本、target 与 EXE 命名 |
| `overview` | 目的、边界和参考基线 |
| `componentMap` | 七个 unit 的 Core、库、SDK、package 与 EXE 闭包 |
| `dataFlow` | 从 DSL 到真实 consumer 的唯一交付链 |
| `trustBoundary` | 生成物、Provider、consumer 和验收边界 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[network V2 公共 API 与并行开发契约](0001-network-v2-api-contract.md)

## versionNaming [版本与命名]
> 要求：说明本架构文档遵循的版本规约与命名约定。包括版本号格式、命名空间、术语缩写表。

本契约随 network V2 `2.1.0`-`2.6.0` 版本链演进。contract unit 使用 `network_<capability>`；C ABI 使用 `ofsn_` 投影；C/C++ 共用 `ofsl_<unit>`、`ofsl_<unit>_static`，WASM 使用 `ofsl_<unit>_wasm`；`cpp_sdk` 仅是 Generator target/生成目录，不是库文件或 public CMake target。开发者 EXE 使用 `ofsl_network_<scenario>_example[.exe]`。

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

在功能实现前冻结每个 network contract unit 的手写 Core owner、Provider 边界、生成库、SDK/package 身份、真实 C++ EXE 和 TypeScript/WASM 示例，防止并行对话把 API 表实现成不同目录、第二套 Core、手写 SDK 或 mock-only 验收。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

crypto 与 OFSTD 已形成 OFSL 可消费链路：`.ofsl.ts` 是唯一契约源，C++ Core 是唯一手填语义层，Generator 产出 C ABI/TS/C++ SDK，正式 consumer 只使用 tgz、公开头和预编译库并运行真实 EXE。OFSTD 因 out-of-line wrapper 曾交付 `_cpp_sdk_static`；Network V2 仍允许 Generator 产出 out-of-line wrapper，但其对象必须并入同一 shared/static Native library，使 C/C++ 直接共用 `ofsl_<unit>` / `ofsl_<unit>_static`，不把 Generator target 复制成第二个开发者库。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

`0002`-`0007` 实现者、Generator/Native/package 维护者、示例作者和独立验收者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文只定义交付结构和可验收身份，不新增公共方法、错误码、依赖边或平台能力。字段级 API 仍以 `0001-network-v2-api-contract.md` 为唯一 SSOT；实际生产文件在计划执行前均不存在，本文不得被描述为实现证据。

## componentMap [组件地图]
> 要求：列出架构内所有组件，给出每个组件的职责、输入、输出、依赖关系。可用列表或表格组织。复杂组件可用 ### subId [本地化标题] 拆子节。

### referencePattern [crypto/OFSTD 参考边界]

| 层 | network 必须复用的现有模式 | 禁止漂移 |
|---|---|---|
| 契约 | `ofsl/dsl/modules/crypto/crypto.ofsl.ts` 同类的单 unit 单入口 | 先写 Core/SDK 再倒推 DSL |
| Core | `cpp/core/crypto/**` 同类的手写单一语义 owner | Provider、SDK 或示例重写语义 |
| C ABI/SDK | Generator 产出 `cpp/c_api/ofsn_<unit>.h`、`dist/{cpp,ts,cpp_sdk}/**` | 手改生成物或手写 public SDK 主体 |
| Native | producer 内部 target `ofsl_<unit>_shared` / public artifact `ofsl_<unit>`，以及 `ofsl_<unit>_static` | consumer 编译 Core/C API/glue/wrapper 源码，或恢复独立 `_cpp_sdk_static` |
| 消费 | OFSTD package-first tgz + public header/precompiled archive + `--ci-json` EXE | workspace/sibling/Junction/source fallback |

这是结构复用，不复制 crypto 算法或旧命名。network 仍遵守 V2 `openfsn::<owner path>` 与 subject/verb 投影。

### physicalLogicalTypeBoundary [物理 Wire 类型与公开逻辑类型]

canonical DSL compiler 禁止 `import`，RFC-0008 也未批准共享 IDL import。公共逻辑值由 `network_capability` 唯一拥有；其它 unit 的 DSL/IDL/C ABI 使用 unit-local、非公开的 `<LogicalType>Wire`，Generator 只在 public SDK 层将 Wire JSON/bytes 确定性转换为核心包公开类型。

| consumer unit | public logical binding | 物理规则 |
|---|---|---|
| `network_dns` | operation options、provider identity | 本 unit 使用同字段 `*Wire` |
| `network_tcp` | endpoint、options、provider identity、bytes | C ABI 不 include/call capability unit |
| `network_udp` | TCP 同类公共值 | datagram/peer/payload 保持 unit-local Wire |
| `network_http` | provider/options/headers/bytes | public SDK 依赖核心包，Core/C ABI 零依赖 |
| `network_websocket` | provider/options/headers/message/bytes | public export 不重复类型 |
| `network_server` | endpoint/provider/options/headers/message/bytes | listener/session/frame 使用本 unit Wire |

`0002` 在 `modules.json`/schema 中冻结唯一 `familyValueBindings`，每项为 `{ consumerUnit, logicalType, ownerUnit:"network_capability", wireType, wireShapeDigest }`。digest 从 API SSOT 的字段、默认值和验证规则推导；缺项、重复、漂移、DSL import、跨 unit C header/C ABI 或重复 public export 必须 fail-fast。此设计沿用 RFC-0008 的 SDK 层按值依赖边界，但 `familyValueBindings` 是待验证的新 registry 机制；若现有 Generator 边界无法实现或需要共享 IDL import，必须暂停并另走 RFC。

### coreOwnership [七个 unit 的 Core owner]

| unit | Core owner/入口 | Core 唯一职责 | Provider 仅负责 |
|---|---|---|---|
| `network_capability` | `cpp/core/network_capability/network_capability_core.{h,cpp}` / `NetworkCore` | 能力快照、排序去重、limitation 归一 | 平台能力原始值 |
| `network_dns` | `cpp/core/network_dns/network_dns_core.{h,cpp}` / `DNSCore` | query、上限、地址归一/排序/错误 | 宿主 DNS I/O |
| `network_tcp` | `network_tcp_core.*` + `tcp_socket_core.*` / `TCPCore`、`TCPSocketCore` | connect/read/write/EOF/timeout/dispose | socket/event I/O |
| `network_udp` | `network_udp_core.*` + `udp_socket_core.*` / `UDPCore`、`UDPSocketCore` | bind、datagram、truncate、timeout/dispose | datagram I/O |
| `network_http` | `network_http_core.*` + `http_exchange_core.*` / `HTTPCore`、`HTTPExchangeCore` | URL/header、redirect、body/stream/error | libcurl 或 Fetch I/O |
| `network_websocket` | `network_websocket_core.*` + `websocket_connection_core.*` / `WebSocketCore`、`WebSocketConnectionCore` | message、UTF-8/size、subprotocol、protocol close | handshake/frame I/O |
| `network_server` | `network_server_core.*`、`network_listener_core.*`、`network_session_core.*` / `ServerCore` 与资源 Core | placement、listener/session/frame、limit/protocol close | local/Gateway I/O |

同目录辅助 `.h/.cpp` 可按单一职责拆分，但不得形成第二语义 owner。平台 `#ifdef`、第三方 handle 和宿主线程/event 细节只能位于 `cpp/pal/network/**` 或批准的 Provider adapter。

### contractUnitArtifacts [每 unit 的生成与库产物]

| 交付层 | 每个 `<unit>` 的必需身份 | 验收断言 |
|---|---|---|
| DSL/IR/IDL | `ofsl/dsl/modules/<unit>/<unit>.ofsl.ts`、`ofsl/{ir,idl}/<unit>/<unit>.json` | 单入口、单 service、生成可复现 |
| C ABI | `cpp/c_api/ofsn_<unit>.h` + `dist/cpp/<unit>/**` | API 对齐，无跨 unit public include |
| Native C/C++ | `ofsl_<unit>`、`ofsl_<unit>_static` | 同一库服务 C ABI 与生成 C++ façade；真实库非空，exports/readback 通过 |
| C++ SDK | `dist/cpp_sdk/<unit>/**` public headers；可含 producer-only generated wrapper source | 无独立 wrapper archive；wrapper object 必须并入同一 Native library，consumer 的 wrapper `.cpp` 源码命中 0 |
| TS/WASM SDK | `dist/ts/<unit>/**` + `dist/wasm/<unit>/<unit>.{wasm,js}` | 每 unit 独立 WASM |
| manifest | unit、target、path、SHA-256 | HEAD、版本、target、exact set 可读回 |

七个 unit 必须逐行闭合后才允许组合开发者 package；组合不合并 Core、C ABI 或 WASM。

### platformLibraryNames [CMake target 与平台文件名]

`cpp_sdk` 是 Generator target，不是链接 target。公开 CMake target 和实际文件基名固定如下；`<unit>` 取七个 contract unit 的 snake_case 名，平台工具链添加标准前后缀，不得再插入 `_cpp_sdk`：

| 交付 | public CMake target | Windows | Linux | macOS |
|---|---|---|---|---|
| unit shared | `ofsl_<unit>` | `ofsl_<unit>.dll` + import `.lib` | `libofsl_<unit>.so` | `libofsl_<unit>.dylib` |
| unit static | `ofsl_<unit>_static` | `ofsl_<unit>_static.lib` | `libofsl_<unit>_static.a` | `libofsl_<unit>_static.a` |
| core package shared aggregate | `ofsl_network` | CMake `INTERFACE`，链接 capability/dns/tcp/udp shared | 同左 | 同左 |
| core package static aggregate | `ofsl_network_static` | CMake `INTERFACE`，链接 capability/dns/tcp/udp static | 同左 | 同左 |

核心 aggregate 不物化第二份 archive，不重新打包四个 unit object；artifact manifest 必须将四个真实库逐一列出。HTTP/WebSocket/Server 均为单 unit profile，因此 `ofsl_network_http[_static]`、`ofsl_network_websocket[_static]`、`ofsl_network_server[_static]` 直接是物理库 target。消费者只选择 shared 或 static 其中一组，C 与 C++ 使用相同选择。

### publicPackageClosure [公开 package/SDK 闭包]

| package | units | TS façade | C++ header/target |
|---|---|---|---|
| `@openfsn/ofsl-network` | capability、dns、tcp、udp | `Network/DNS/TCP/UDP` | 同名 class/resource headers / `ofsl_network_static` |
| `@openfsn/ofsl-network-http` | http | `HTTP` | `OpenFSN/OFSL/{HTTP,HTTPExchange}.hpp` / `ofsl_network_http_static` |
| `@openfsn/ofsl-network-websocket` | websocket | `WebSocket` | `OpenFSN/OFSL/{WebSocket,WebSocketConnection}.hpp` / `ofsl_network_websocket_static` |
| `@openfsn/ofsl-network-server` | server | `Server` | `OpenFSN/OFSL/{Server,NetworkListener,NetworkSession}.hpp` / `ofsl_network_server_static` |

核心组合 target 只能以 CMake interface/link dependency 聚合四个 unit library，不能重新编译源码或制造第二套 aggregate Core。npm 产物由 registry-driven Generator/pack/materialize 从 `dist/ts/**`、WASM 和 manifest 组装到 `dist/_artifacts/**`；`packages/ofsl-network*/**` 不得成为手写 public SDK 或第二真源。

### executableExamples [逐 unit EXE 与 TS/WASM 示例]

| unit | package-first 目录 | target/产物 | 最小真实场景 |
|---|---|---|---|
| capability | `examples/network-v2/packages/@openfsn/ofsl-network/capability/**` | `ofsl_network_capability_example[.exe]` | capability + permission denied |
| DNS | `examples/network-v2/packages/@openfsn/ofsl-network/dns/**` | `ofsl_network_dns_example[.exe]` | resolve、排序、timeout/error |
| TCP | `examples/network-v2/packages/@openfsn/ofsl-network/tcp/**` | `ofsl_network_tcp_example[.exe]` | loopback、partial I/O、EOF、dispose |
| UDP | `examples/network-v2/packages/@openfsn/ofsl-network/udp/**` | `ofsl_network_udp_example[.exe]` | datagram、truncate/oversize |
| HTTP | `examples/network-v2/packages/@openfsn/ofsl-network-http/**` | `ofsl_network_http_example[.exe]` | origin、stream、redirect、cancel |
| WebSocket | `examples/network-v2/packages/@openfsn/ofsl-network-websocket/**` | `ofsl_network_websocket_example[.exe]` | echo、subprotocol、protocol close + dispose |
| Server | `examples/network-v2/packages/@openfsn/ofsl-network-server/**` | `ofsl_network_server_example[.exe]` | local 三协议 + Gateway placement |

每组包含 README、TypeScript case、C++ `main.cpp`、独立 `CMakeLists.txt` 和 package metadata。TS 只安装 tgz 并加载 manifest WASM；C++ 只 include public header、链接预编译库，不得 `add_subdirectory` OFSL 或编译实现源码。required 平台缺真实运行只能标 `blocked`。

所有示例支持 `--ci-json`，输出 `{ schemaVersion:"ofsl-network-example@1", package, unit, version, runtime, provider, cases, passed, failed, status }`；退出码 `0=PASS`、`1=case FAIL`、`2=契约错误`、`3=artifact/environment blocked`。示例不得自行 pack/materialize/修补 SDK。

### nonFeatureCards [共享基础与集成卡边界]

`0002` 是 API/registry/Provider/Capability Foundation owner：必须真实交付 `network_capability` 的 `Network` façade、Core、C ABI、C/C++共用库、TS/WASM、Generator C++ façade和`ofsl_network_capability_example[.exe]`；同时禁止发明 `NetworkRuntime` 包或 Core。DNS/TCP/UDP/HTTP/WebSocket/server 仍由六个功能 Lane 独占。`0007` 是只读生产集成卡：保留七个逐 unit EXE，并增加 `ofsl_network_family_example[.exe]`，但联合 EXE 不能替代任何叶子。

### acceptanceClosure [验收闭包]

| 层 | 必须证据 | 不足时禁止声明 |
|---|---|---|
| API | API snapshot/digest、DSL/IDL declaration 对照 | API freeze |
| Core | owner/Provider focused tests、错误/生命周期同向量 | component GREEN |
| library | shared/static/WASM 文件、C ABI exports、生成 C++ façade与同库链接、symbols/SHA-256 | library/SDK GREEN |
| package | tgz exact set、exports、dependencies、manifest | package GREEN |
| C++ EXE | build/link trace、源码命中 0、`--ci-json` exit 0 | Native consumer GREEN |
| TS/WASM | fresh install、real runtime、WASM digest | TS/WASM consumer GREEN |
| platform | required OS/arch/browser/provider receipt | matrix/family GREEN |

`network-receipt@1` 除 `packages` 外必须记录 `units` 和 `examples`：unit 绑定 DSL/IDL/Core owner、Native/WASM/C++ SDK digest；example 绑定 package/unit/target/executable SHA-256、compile inventory、command、exit code 和结果 digest。collector/schema 唯一 owner 是 `0002`，功能卡只写各自数据。

## dataFlow [数据流]
> 要求：描述数据/控制在组件之间的流动路径、触发条件、关键变换。用文字、列表或顺序步骤代替图示亦可。

1. `0002` 接受 API/RFC，冻结两份 spec digest、registry composition、collector schema与28/28 API projection，并在Foundation `S0`真实交付capability leaf。
2. DNS/TCP/UDP/HTTP/WebSocket/server 六个功能Lane将API SSOT投影为各自单unit `.ofsl.ts`，Compiler/Generator产生IR/IDL/C ABI/TS/C++ SDK。
3. 手写 Core 是唯一语义 owner；Provider 只提供宿主 I/O/capability 事件。
4. Native/WASM 逐 unit 生成库，pack/materialize 再组合 package，不合并物理边界。
5. package-first TS/C++ consumers只使用正式artifact；每个Lane在clean `S_i`运行场景，并只在后续`F_i`归档leaf receipt，foundationSourceHead固定为`S0`。
6. `0007`在clean `S_family`重建四包，直接从artifact运行七个unit EXE和family consumer并readback leaf receipts；receipt在`F_family`归档，aggregate不得调用leaf runner。

## trustBoundary [信任边界]
> 要求：声明信任边界与安全假设：谁信任谁、哪些输入需校验、哪些操作需鉴权、对抗模型与已知威胁。子节可拆出独立威胁类别（如 antiAiBypass、injectionDefense）。

- DSL/API、Core、Provider、Generator、package 和 example 是不同 owner；任一层不得修补上一层语义。
- `dist/**`、IR/IDL、C ABI/SDK wrapper 是生成物，只能由 canonical command 重建。
- package/example 输入、URL/header/frame、Gateway 配置和 provider detail 均不可信，必须校验与脱敏。
- compile/link inventory 必须证明 Core、C API glue、Generator wrapper `.cpp` 源码命中为 0；公开库/target 名不得含 `_cpp_sdk`。
- Gateway infrastructure 不是第五个 public SDK，不得导出兼容层、凭据或任意目标代理能力。
- 文档审计、focused tests、library build、package consumer、EXE runtime、platform matrix、candidate 与 release 是不同证据层。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-08-31 | 将capability真实library/SDK/EXE移入Foundation，六功能Lane独立交付，并固定leaf/aggregate的`S_i→F_i`与replay-only闭包。
- 1.2 | 2026-08-30 | 固定 public CMake target 与 Windows/Linux/macOS 文件名，核心 shared/static aggregate 仅作 interface link，并落实一个公开类一个同名 header。
- 1.1 | 2026-08-30 | 采用 Network/DNS/TCP/UDP/HTTP/WebSocket/Server façade，生成 C++ wrapper object 并入 C/C++ 共用库，移除公开 `_cpp_sdk_static`，统一自然 EXE 名并引用分拆投影/示例契约。
- 1.0 | 2026-08-30 | 冻结七个 unit 的 Core owner、OFSL 标准库/SDK、四包组合、逐 unit package-first EXE/TS 示例和验收闭包。
