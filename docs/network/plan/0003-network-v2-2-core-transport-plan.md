---
id: ofsl-network-v2-2-core-transport-plan
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: network
version: "1.3"
datetime: "2026-08-31T00:00:00+08:00"
---

# title [network V2.2 DNS、TCP、UDP 独立 Lane 与核心包集成方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

目标版本 `2.2.0`；本卡将 DNS、TCP、UDP 拆为三个互斥功能 Lane，由主控在三份 leaf receipts 后与 Foundation 的 exact capability artifact 集成 `@openfsn/ofsl-network`。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 前置 receipt 与规范 |
| `overview` | 目标和边界 |
| `scope` | 独占写集 |
| `publicApi` | Foundation capability 依赖与 DNS/TCP/UDP 冻结 API |
| `commandProfile` | 固定开发、测试、消费与回执命令 |
| `implementationPlan` | 开发、测试、验收、集成闭环 |
| `timeline` | 版本 gate |
| `risks` | 风险与暂停条件 |
| `featureList` | 功能清单 |
| `structuredRules` | 可审计约束 |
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

从同一 `foundationSourceHead=S0` 用三个独立 `.ofsl.ts` unit 实现 DNS、TCP、UDP；每个 Lane 自有 Core、C ABI、Provider adapter、测试、EXE 和 leaf receipt，禁止共享 handle。主控只在三份 leaf receipts 通过后组合 exact capability/DNS/TCP/UDP artifacts。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

RFC-0008 已接受四个核心 unit 组成 `@openfsn/ofsl-network`。Standard Web 没有原生 raw TCP/UDP，因此 browser Provider 必须遵循冻结 Gateway protocol；本版本可用 conformance test peer 验证 adapter，真实 Gateway 联调由 `0007` 完成。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

DNS/TCP/UDP 三个功能 Lane、主控核心包集成者和独立验收者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

**前置**：实施前必须从 `0002-network-v2-1-shared-contract-provider-plan.md` readback `API_FREEZE_GREEN` 与 `NETWORK_FOUNDATION_GREEN`。

**交付**：`network_dns`、`network_tcp`、`network_udp` 各自的 DSL/IR/IDL/C ABI/Core/Native/WASM/active SDK、Provider adapter、focused test、tgz-only TS/WASM case、source-free C++ EXE 和 leaf receipt；主控随后组合 exact `network_capability` artifact 与三份 leaf artifacts，形成核心包和 `NETWORK_TRANSPORT_GREEN` aggregate。

**非目标**：HTTP、WebSocket、server、Gateway service、共享 registry/schema/tooling、正式证书策略、业务重试、连接池、代理自动发现、全族 candidate。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### exclusiveWriteSet [独占写集]

| Owner | 独占路径 | focused test / EXE / receipt |
|---|---|---|
| DNS Lane | `ofsl/dsl/modules/network_dns/**`、`cpp/c_api/ofsn_network_dns.h`、`cpp/core/network_dns/**`、`cpp/pal/network/{native,browser,gateway}/dns/**`、`dist/{cpp,cpp_sdk,ts,wasm}/network_dns/**`、`tests/modules/network/vectors/dns/**`、DNS example/runner、`temp/build` 的 `dns/**` | `tests/modules/network/dns.test.mjs`；`ofsl_network_dns_example[.exe] --ci-json`；`NETWORK_DNS_GREEN` 写入 `reports/network/2.2.0/dns/**` |
| TCP Lane | `network_tcp` 对应 DSL/C API/Core/PAL/生成面、`vectors/tcp/**`、TCP example/runner、`temp/build` 的 `tcp/**` | `tests/modules/network/tcp.test.mjs`；`ofsl_network_tcp_example[.exe] --ci-json`；`NETWORK_TCP_GREEN` 写入 `reports/network/2.2.0/tcp/**` |
| UDP Lane | `network_udp` 对应 DSL/C API/Core/PAL/生成面、`vectors/udp/**`、UDP example/runner、`temp/build` 的 `udp/**` | `tests/modules/network/udp.test.mjs`；`ofsl_network_udp_example[.exe] --ci-json`；`NETWORK_UDP_GREEN` 写入 `reports/network/2.2.0/udp/**` |
| 主控核心包集成 | `@openfsn/ofsl-network` package/CMake aggregate、canonical vector manifest、`dist/_artifacts` exact set、transport aggregate runner/receipt | readback 三份 leaf + Foundation capability EXE，四个逐 unit consumers；`NETWORK_TRANSPORT_GREEN` 写入 `reports/network/2.2.0/aggregate/**` |

三个功能 Lane 必须使用独立 worktree/branch，且只能写各自表内路径；`network_capability`、registry、根 package/lockfile、generic tooling、canonical vector manifest、聚合 package/target、collector、HTTP/WebSocket/server/Gateway、历史 candidate、冻结 target 与 Junction/link 目标均只读。共享变更只提交给主控，不自行补丁。主控集成不修改已验收 Lane source。

## publicApi [公开 API]

以下表是三个功能 Lane 的实现路由摘要；字段、默认值、owner/subject/verb、错误、权限和资源状态以 [`network V2 公共 API 与并行开发契约`](../spec/0001-network-v2-api-contract.md) 为唯一 SSOT。`context` 均为既有 OFSL Context，不作为跨 unit resource 传递。

### capabilityDNS [Foundation capability 依赖与 DNS]

| unit / owner | subject.verb | 精确签名 | resource | 权限 |
|---|---|---|---|---|
| `network_capability` / `Network` | `Network.info` | `(context) -> NetworkCapabilitySnapshot[]` | Foundation exact artifact，只读，不属于 DNS/TCP/UDP 写集 | `network.capability.read` |
| `network_dns` / `DNS` | `DNS.resolve` | `(context, hostname:string, options?:DNSResolveOptions) -> IPAddress[]` | unit-local async operation | `network.dns.resolve` |

| 类型 | 精确字段/规则 |
|---|---|
| `DNSQuery` | `name: string; family?: any|ipv4|ipv6=any; maxResults?: u16=16` |
| `DNSAddress` | `address: string; family: ipv4|ipv6; ttlSeconds?: u32` |
| `DNSResult` | `canonicalName?: string; addresses: DNSAddress[]; provider: NetworkProviderIdentity`；保持确定顺序并去重 |

`network_capability` 已由 Foundation 生成并作为 exact artifact 提供 `IPAddress`、`IPEndpoint`、`NetworkProviderMode/Identity`、`NetworkOperationOptions`、`NetworkErrorInfo`、`NetworkCapabilitySnapshot`、顶层 `NetworkBytes`、`NetworkHeaders`、`NetworkMessage`；三个 Lane 只能按值依赖，禁止复制定义或修改 capability。C ABI/C++/TS 的完整声明、operation symbol 和使用代码必须逐行消费 [`Capability/Transport 投影契约`](../spec/0004-network-v2-capability-transport-sdk-contract.md)。

### tcpApi [TCP]

| owner | subject.verb | 精确签名 | 结果/生命周期 | 权限 |
|---|---|---|---|---|
| `TCP` | `TCP.connect` | `(context, endpoint:IPEndpoint, options?:TCPConnectOptions) -> TCPSocket` | 新 resource | `network.tcp.connect` |
| `TCPSocket` | `TCPSocket.read` | `(maxBytes:u32, options?:NetworkOperationOptions) -> bytes` | EOF 返回空 bytes | `network.tcp.read` |
| `TCPSocket` | `TCPSocket.write` | `(data:bytes, options?:NetworkOperationOptions) -> u64` | 返回实际写入字节数 | `network.tcp.write` |
| `TCPSocket` | `TCPSocket.info` | `() -> TCPSocketInfo` | 只读值 | `network.tcp.read` |

`TCPConnectOptions` 只在公共基础字段上增加 `noDelay?: bool; keepAliveMs?: u32`。TLS 不在本版本偷偷加入；若要公开 TLS options，必须先形成单独 add-only API 决策，避免 HTTP 与 raw TCP 两套证书语义。

### udpApi [UDP]

| owner | subject.verb | 精确签名 | 结果/生命周期 | 权限 |
|---|---|---|---|---|
| `UDP` | `UDP.bind` | `(context, endpoint:IPEndpoint, options?:UDPBindOptions) -> UDPSocket` | 新 resource | `network.udp.bind` |
| `UDPSocket` | `UDPSocket.read` | `(maxBytes:u32, options?:NetworkOperationOptions) -> UDPDatagram` | info JSON + raw payload，一次一个完整 datagram | `network.udp.read` |
| `UDPSocket` | `UDPSocket.write` | `(datagram:UDPDatagram, options?:NetworkOperationOptions) -> u64` | metadata + raw payload；禁止静默分片/合并 | `network.udp.write` |
| `UDPSocket` | `UDPSocket.info` | `() -> UDPSocketInfo` | 只读本地 endpoint/provider | `network.udp.read` |

| 类型 | 精确字段/规则 |
|---|---|
| `UDPBindOptions` | `timeoutMs?:u32=30000; provider?:NetworkProviderMode=auto; reuseAddress?:bool=false; broadcast?:bool=false` |
| `UDPDatagram` | SDK 逻辑 `peer:IPEndpoint; payload:Uint8Array/bytes; truncated:bool`；C ABI metadata/payload 分离；truncated 返回 `RESOURCE_EXHAUSTED` |

### behaviorParity [行为统一]

1. 所有阻塞操作都支持 timeout；`close` 必须终止本 resource 的 pending I/O，且 timeout 不隐式关闭 resource。
2. `close` 幂等；Provider 错误映射到稳定 OFSL error，detail 脱敏。
3. hostname 解析只在 DNS unit；TCP/UDP 不复制 DNS 逻辑。SDK 可按值把 DNS 结果传入 endpoint，但不得传 handle。
4. Native Provider 使用已批准库角色；当前计划优先 libuv 负责 DNS/socket/event，安装前按 AGENTS 做完整只读盘点。
5. Browser raw transport 只能按 `host_bridge -> direct -> webtransport_gateway -> websocket_gateway` 解析；`native` 模式在 Web 返回 unsupported，不自动伪装成功。

### physicalValueBoundary [物理值边界]

`network_capability` 是公共逻辑值的唯一 owner；DNS/TCP/UDP 的独立 DSL/IDL/C ABI 只能使用 `familyValueBindings` 为本 unit 冻结的非公开 `*Wire` 类型。Generator 在 `@openfsn/ofsl-network` 的 public SDK 组合层把 Wire 转成唯一公共类型；禁止 DSL import、共享 IDL、跨 unit C header/C ABI 调用或重复 public export。

### coreLibrarySdk [Core、库与 SDK 冻结]

逐 unit 交付必须精确遵守 [`network V2 Core、库、SDK 与 EXE 交付契约`](../spec/0002-network-v2-library-sdk-executable-contract.md)，本卡在写 production code 前冻结以下 owner：

| unit | Core owner | 必需 producer target | package 映射 |
|---|---|---|---|
| `network_capability` | Foundation `NetworkCore` / exact artifact，只读 | `ofsl_network_capability`、`ofsl_network_capability_static`、WASM、Generator C++ façade | 主控聚合到 `@openfsn/ofsl-network` |
| `network_dns` | `DNSCore` / `network_dns_core.{h,cpp}` | `ofsl_network_dns`、`ofsl_network_dns_static`、WASM、Generator C++ façade | `@openfsn/ofsl-network` |
| `network_tcp` | `TCPCore` + `TCPSocketCore` / `network_tcp_core.*` + `tcp_socket_core.*` | `ofsl_network_tcp`、`ofsl_network_tcp_static`、WASM、Generator C++ façade | `@openfsn/ofsl-network` |
| `network_udp` | `UDPCore` + `UDPSocketCore` / `network_udp_core.*` + `udp_socket_core.*` | `ofsl_network_udp`、`ofsl_network_udp_static`、WASM、Generator C++ façade | `@openfsn/ofsl-network` |

四个 unit 各自拥有独立 C ABI、C/C++ 共用 Native library、Generator C++ façade和 WASM；本卡三个功能 Lane只生产自己的 unit artifact，主控读取 Foundation capability exact artifact 后再组合。out-of-line wrapper object 必须并入同一 unit library，公开/产物名不得出现 `_cpp_sdk_static`。`ofsl_network_static` 只做四个 unit static target 的 CMake 组合闭包，不得重新编译 Core/C API/glue/wrapper。TypeScript package 由 registry-driven composition 组装，禁止创建手写 SDK 真源。

### executableAcceptance [逐 unit EXE 与 package-first 示例]

| unit | C++ target/产物 | 必跑场景 |
|---|---|---|
| capability | `ofsl_network_capability_example[.exe]` | Foundation leaf readback；本卡不得修改 |
| DNS | `ofsl_network_dns_example[.exe]` | 受控 fixture 解析、排序去重、timeout/error |
| TCP | `ofsl_network_tcp_example[.exe]` | loopback echo、partial I/O、EOF、dispose-interrupt |
| UDP | `ofsl_network_udp_example[.exe]` | loopback datagram、边界、truncate/oversize |

四组示例固定在 `examples/network-v2/packages/@openfsn/ofsl-network/<capability|dns|tcp|udp>/**`，每组同时包含 tgz-only TypeScript/WASM case 与 source-free C++ case。C++ configure/build trace 必须证明实现源码命中为 0，真实可执行文件必须以 `--ci-json` exit 0；一个聚合 EXE 不得替代四个逐 unit EXE。

## commandProfile [三个 Lane 与主控聚合命令]
> 要求：固定 DNS/TCP/UDP 三个 Lane 各自的一轮 focused 验证、独立消费与 leaf receipt，以及主控聚合入口；命令缺失或 required provider 未运行时不得签发 GREEN。

| 阶段 | 固定命令/产物 | 通过标准 |
|---|---|---|
| receipt readback | `reports/network/2.1.0/api-freeze-receipt.json`; `reports/network/2.1.0/foundation-receipt.json` | 两份均为 pass，`sourceHead=foundationSourceHead=S0`，来自 `F0` 只读验证 |
| DNS focused/consumer | `node --test tests/modules/network/dns.test.mjs`; DNS runner | `NET-DNS-*` + tgz-only TS/WASM + source-free DNS EXE；签 `NETWORK_DNS_GREEN` |
| TCP focused/consumer | `node --test tests/modules/network/tcp.test.mjs`; TCP runner | `NET-TCP-*`、partial I/O/EOF/timeout/dispose + 双消费者；签 `NETWORK_TCP_GREEN` |
| UDP focused/consumer | `node --test tests/modules/network/udp.test.mjs`; UDP runner | `NET-UDP-*`、datagram/truncate/oversize/broadcast denied + 双消费者；签 `NETWORK_UDP_GREEN` |
| 主控聚合 | `npm run build:profiles -- --profile network --release-version 2.2.0`; transport aggregate runner | exact capability/DNS/TCP/UDP artifacts、四个逐 unit consumers、source hits=0；只 readback leaf receipts，签 `NETWORK_TRANSPORT_GREEN` |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### lanePrerequisite [共同前置：只读 Foundation]

- [ ] 从 `F0` readback 两份 Foundation receipts、spec digests、28/28 projection 与 exact capability artifacts；任一不一致立即 blocked。
- [ ] 三个 Lane 各自记录允许/禁止写集和 `foundationSourceHead=S0`，不得写 capability、registry、canonical vectors、聚合 package 或 collector。

### dnsLane [DNS Lane：完整 RED→GREEN→leaf receipt]

- [ ] 一次性建立 `NET-DNS-*`、C header/C++ façade/TS、排序去重、timeout/error、source-free consumer 的可信 RED，再实现 DSL→IR/IDL→C ABI/Core/Provider→库/WASM/active SDK。
- [ ] 运行 DNS focused test、tgz-only TS/WASM case 与 `ofsl_network_dns_example[.exe] --ci-json`；形成 clean `S_dns`，在后续 `F_dns` 归档 `NETWORK_DNS_GREEN`，claim ceiling 仅 DNS unit 本地 leaf。

### tcpLane [TCP Lane：完整 RED→GREEN→leaf receipt]

- [ ] 一次性建立 `NET-TCP-*`、partial read/write、EOF、timeout、BUSY、dispose-interrupt、跨 owner/dead handle 和双消费者 RED，再实现唯一 TCP Core/Provider/库/SDK。
- [ ] 运行 TCP focused test、tgz-only TS/WASM case 与 `ofsl_network_tcp_example[.exe] --ci-json`；形成 `S_tcp→F_tcp` 的 `NETWORK_TCP_GREEN`，claim ceiling 仅 TCP unit 本地 leaf。

### udpLane [UDP Lane：完整 RED→GREEN→leaf receipt]

- [ ] 一次性建立 `NET-UDP-*`、datagram boundary、truncate/oversize、broadcast denied、timeout/lifecycle 和双消费者 RED，再实现唯一 UDP Core/Provider/库/SDK。
- [ ] 运行 UDP focused test、tgz-only TS/WASM case 与 `ofsl_network_udp_example[.exe] --ci-json`；形成 `S_udp→F_udp` 的 `NETWORK_UDP_GREEN`，claim ceiling 仅 UDP unit 本地 leaf。

### transportIntegration [主控核心包集成]

- [ ] 只读验证 DNS/TCP/UDP 三份 leaf receipts 的 `foundationSourceHead=S0`、spec/artifact digests、真实 EXE/consumer 和 source-free inventory；禁止重跑或改写 leaf runner。
- [ ] 用 exact capability/DNS/TCP/UDP artifacts 生成 `@openfsn/ofsl-network@2.2.0` 与 `ofsl_network_static`，逐个重放四个 unit consumer，检查无 sibling/workspace/source/绝对路径/Junction 泄漏。
- [ ] 形成 clean transport source `S_transport`，在后续 `F_transport` 归档 `NETWORK_TRANSPORT_GREEN`；`inputReceipts` 必须列出三份 leaf path+SHA-256，claim ceiling 仅核心包本地聚合验收。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| Gate | 产物 | 完成声明 |
|---|---|---|
| T0 | `F0` receipt/capability readback + 三 Lane 写集冻结 | 仅可称 lanes ready |
| T1 | DNS 完整 TDD、双消费者、`S_dns→F_dns` | `NETWORK_DNS_GREEN`，仅 DNS leaf |
| T2 | TCP 完整 TDD、双消费者、`S_tcp→F_tcp` | `NETWORK_TCP_GREEN`，仅 TCP leaf |
| T3 | UDP 完整 TDD、双消费者、`S_udp→F_udp` | `NETWORK_UDP_GREEN`，仅 UDP leaf |
| T4 | exact 四 unit 聚合包、四 EXE/case readback、`S_transport→F_transport` | `NETWORK_TRANSPORT_GREEN`，不得替代三份 leaf |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 处理 |
|---|---|
| Browser 无 raw socket | 明确 `host_bridge/direct/webtransport_gateway/websocket_gateway` 受权选择；真实 Gateway 联合验收留给 `0007` |
| UDP 被抽象成 stream | `UDPDatagram` 强制一读一报文并显式 truncated |
| DNS 逻辑复制到 TCP | TCP 只消费 endpoint 值，解析只归 DNS unit |
| 平台库不可用 | 先有界盘点；缺失标环境阻塞，不安装、不改 PATH |
| 共享 registry/capability 需要调整 | 提交主控 change request，当前功能 Lane 暂停共享修改 |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/network-dns-unit: pending: 独立交付确定性 DNS Core/库/SDK/EXE与leaf receipt; type=code; files=ofsl/dsl/modules/network_dns,cpp/core/network_dns,examples/network-v2/packages/@openfsn/ofsl-network/dns; tests=tests/modules/network/dns.test.mjs,tests/modules/network/vectors/dns
- feature/network-tcp-unit: pending: 独立交付 TCP resource 生命周期、双消费者与leaf receipt; type=code; files=ofsl/dsl/modules/network_tcp,cpp/core/network_tcp,examples/network-v2/packages/@openfsn/ofsl-network/tcp; tests=tests/modules/network/tcp.test.mjs,tests/modules/network/vectors/tcp
- feature/network-udp-unit: pending: 独立交付 datagram 边界正确的 UDP Core/库/SDK/EXE与leaf receipt; type=code; files=ofsl/dsl/modules/network_udp,cpp/core/network_udp,examples/network-v2/packages/@openfsn/ofsl-network/udp; tests=tests/modules/network/udp.test.mjs,tests/modules/network/vectors/udp
- feature/network-core-package: pending: 主控只读replay三份leaf并组合exact capability/DNS/TCP/UDP artifacts及四组fresh consumers; type=code; files=dist/_artifacts,examples/network-v2/packages/@openfsn/ofsl-network,scripts/examples/network-v2/run-transport-consumers.mjs; tests=scripts/examples/network-v2/run-transport-consumers.mjs

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/transport-api-exact: 三个功能Lane必须逐行匹配publicApi并只读消费Foundation capability，不得新增别名或隐藏overload; bind=feature/network-dns-unit,feature/network-tcp-unit,feature/network-udp-unit
- policy/transport-unit-isolation: 四个 unit 的 resource/C ABI/WASM instance 必须隔离，只能按值组合; bind=feature/network-dns-unit,feature/network-tcp-unit,feature/network-udp-unit
- policy/transport-wire-binding: DNS/TCP/UDP必须使用registry冻结的非公开Wire类型，且只在public SDK组合层映射为capability逻辑类型; bind=feature/network-dns-unit,feature/network-tcp-unit,feature/network-udp-unit,feature/network-core-package
- policy/datagram-boundary: UDP read/write 必须保留单个 datagram 边界和 truncated 状态; bind=feature/network-udp-unit
- policy/transport-real-consumers: TS 与 C++ 验收必须只消费 packed/public artifact; bind=feature/network-core-package
- policy/transport-library-sdk-closure: DNS/TCP/UDP必须各自生成shared/static/Generator C++ façade/WASM，wrapper object并入C/C++共用库；主控只组合Foundation capability exact artifact，组合target不得源码重编; bind=feature/network-dns-unit,feature/network-tcp-unit,feature/network-udp-unit,feature/network-core-package
- policy/transport-exe-per-unit: capability/DNS/TCP/UDP 必须各有 source-free C++ EXE 与 tgz-only TS/WASM case，聚合运行不得替代逐 unit 结果; bind=feature/network-core-package
- policy/no-shared-write: 功能Lane不得修改registry、capability、generic tooling、canonical vectors、聚合package/collector、其他network unit或Gateway；只有主控可写聚合面; bind=feature/network-dns-unit,feature/network-tcp-unit,feature/network-udp-unit,feature/network-core-package
- policy/transport-leaf-receipts: DNS/TCP/UDP必须各自形成clean `S_i`与后续archive `F_i`的leaf receipt，foundationSourceHead固定为`S0`且claim ceiling仅本unit; bind=feature/network-dns-unit,feature/network-tcp-unit,feature/network-udp-unit
- policy/transport-aggregate-replay-only: NETWORK_TRANSPORT_GREEN必须只读replay三份leaf receipt和exact capability artifact，不得调用leaf runner或掩盖缺失leaf; bind=feature/network-core-package

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/network-v2-2-plan: pending: DNS/TCP/UDP互斥写集、focused tests、EXE、leaf receipts、claim ceiling与主控aggregate已定义，仍待RFC/Foundation和文档审计; covers=policy/transport-api-exact,policy/transport-unit-isolation,policy/datagram-boundary,policy/transport-real-consumers,policy/transport-library-sdk-closure,policy/transport-exe-per-unit,policy/no-shared-write,policy/transport-leaf-receipts,policy/transport-aggregate-replay-only; reviewed=pending; datetime=2026-08-31T00:00:00+08:00
- test/network-v2-2-technical: blocked: 前置 receipts 与实现证据均不存在; covers=policy/transport-api-exact,policy/transport-unit-isolation,policy/transport-real-consumers; reviewed=pending; datetime=2026-08-30T17:56:01+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

`planned/waiting-api-freeze`。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

等待 `F0` 中两份 Foundation receipts；之后由 DNS/TCP/UDP 三个 Lane 各自完成一个完整 RED→GREEN→EXE→leaf receipt 批次，再由主控聚合。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

三 Lane 写集、focused tests、EXE、leaf receipts、claim ceiling 与 S/F 谱系已定义；DSL/Core/Provider/package/tests 尚未创建。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-08-31 | 将capability移入Foundation，把DNS/TCP/UDP拆为三个互斥功能Lane，固定各自focused test/EXE/leaf receipt/claim ceiling与主控replay-only transport aggregate。
- 1.2 | 2026-08-30 | 引用完整 Network/DNS/TCP/UDP TS/C++/C ABI，固定同名 class headers、wrapper object同库和 Capability/DNS/TCP/UDP 四个真实叶子示例。
- 1.1 | 2026-08-30 | 冻结四个 unit 的 Core owner、独立库/SDK target、package-first TS/WASM case 与四个 source-free C++ EXE 验收。
- 1.0 | 2026-08-30 | 建立 V2.2 核心传输独立版本卡，冻结 capability/DNS/TCP/UDP API 与跨平台验收路径。
