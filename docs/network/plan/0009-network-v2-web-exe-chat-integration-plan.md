---
id: ofsl-network-v2-web-exe-chat-integration-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: network
version: "1.3"
datetime: "2026-09-04T21:51:20+08:00"
---

# title [network V2 Web/EXE 聊天集成示例方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

目标版本沿用 Network artifacts `2.7.0`，不修改库 contract/version；本计划依赖 `0008` 的 Provider candidate，只新增 package-first Web/Native 消费者和可审计的聊天/诊断验收链，不改写 `0007`/`0008` 历史证据。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级方案与前置 Provider 依赖 |
| `overview` | 目标、背景、范围和声明边界 |
| `scope` | 计划新增的目录、脚本和测试入口 |
| `chatIntegrationExample` | 共享协议/向量、运行拓扑、平台边界和静态站点边界 |
| `implementationPlan` | Phase 10 RED→GREEN 实施批次 |
| `acceptanceCriteria` | 聊天主场景与独立诊断验收门 |
| `timeline` | 里程碑与交付物 |
| `risks` | 风险与停止条件 |
| `structuredRules` | 可审计约束 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 当前审计和后续验收记录 |
| `currentStatus` | 当前阶段和声明上限 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Network V2 能力家族总控方案](0001-network-provider-full-capability-plan.md)

本计划以前置 [`0008-network-v2-7-native-provider-migration-plan.md`](0008-network-v2-7-native-provider-migration-plan.md) 的 `2.7.0` Provider candidate、公开包、CMake package、WASM 和既有七 lane runner 为输入。`0007`/`0008` 的历史 receipt、Provider gate 和静态站点 Phase 5 状态不得由本计划回写、重绑定或改称聊天证据。

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

补齐真实 Web/EXE 聊天消费者验收程序，使一份共享的聊天协议/测试向量能够驱动 Web TS/WASM client、Native C++ client 和 Native C++ Server，并同时保留 DNS/TCP/UDP/Server/Gateway 的独立诊断证据。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前 `examples/network-v2` 只有 capability、DNS、TCP、UDP、HTTP、WebSocket、Server 七个 unit lane 和 family link EXE；现有浏览器检查使用 Node `http.createServer` fixture，不能证明 Native Server EXE 或聊天程序已存在。`0008` 的 Provider consumer gate 不再把聊天列为已完成证据，本计划独立追踪缺口。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

面向 Network 示例作者、C++/TS package 消费者维护者、浏览器验收者、Provider 维护者和独立审计者；读者应能据此复现聊天拓扑、识别 source-free/package-first 证据并区分聊天、诊断和静态站点声明。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本计划只新增示例层消费者、向量驱动 runner、测试入口和对应文档契约，不新增 `network_chat` contract，不修改 Network Core、Provider SPI、C ABI、公开库版本或既有 Gateway。真实 GUI 双端编译、Windows GUI 产品形态和统一 UI 源码编译不属于 OFSL；浏览器只能作为 Web TS/WASM client，桌面端只要求 Native C++ client/server EXE。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 文件或模块 | 计划变更 |
|---|---|
| `examples/network-v2/chat/**` | 新增 Web TS/WASM client、Native C++ client、Native C++ Server 和 README/metadata；只消费正式 package |
| `tests/modules/network/vectors/network-v2-vectors.json` | 在既有 `cases[]` 追加 `NET-CHAT-*`，保持唯一协议/向量 SSOT |
| `docs/network/spec/0008-network-v2-example-test-vector-contract.md` | 同步聊天场景目录、输出字段和向量前缀，禁止另建协议契约 |
| `scripts/examples/network-v2/run-chat-consumers.mjs` | 启动 Native Server、投影向量给 Native client、驱动 Browser case，并复用既有诊断 runner |
| `tests/examples/networkV2ChatIntegration.test.mjs` | 示例目录、package-first/source-free、向量投影和拓扑契约测试 |
| `tests/browser/checkNetworkV2Chat.mjs` | 真实 Browser Web TS/WASM 聊天验收；asset server 仅托管测试资产 |
| `docs/network/plan/0009-network-v2-web-exe-chat-integration-plan.md` | 本计划的实施、约束、验收和状态 SSOT |

## chatIntegrationExample [双平台聊天集成示例]
> 要求：冻结 Web/Native 聊天示例的复用边界、目录、协议向量、运行拓扑和独立验收门；不得把示例业务误写成 Core 或静态站点能力。

### objective [目标与复用单位]

本示例是 Network V2 的真实消费者验收程序，不新增 `network_chat` contract，也不修改 Network Core。跨平台复用单位是同一份 `NET-CHAT-*` 协议/测试向量和同一组 HTTP/WebSocket 路由；Web TS/WASM、Native C++ client 和 Native C++ Server 只实现各自平台的薄适配层。该方案不承诺把同一份 TypeScript UI 源码直接编译为 Windows GUI EXE；OFSL 仅提供网络包和消费者验收链，真实 GUI 双端编译属于 OFSUI/OFSAPP 范围。

### protocolSsot [协议与向量 SSOT]

| 项目 | 冻结内容 | 规则 |
|---|---|---|
| 唯一 SSOT | `tests/modules/network/vectors/network-v2-vectors.json` | 追加 `scenario=network_chat` 的 `NET-CHAT-*`，使用真实 owner `unit` 与 `participatingUnits`；JSON 只用于清单和 `--ci-json` 证据；字段与错误分层见 Spec 0008 |
| HTTP 主场景 | `GET /chat/health`、`POST /chat/message` | wire 为 `text/plain; charset=utf-8`；health 固定返回 `ofsl-chat@1 HEALTHY`，message 使用同一 `MSG` text payload，并以受控 `X-OFSL-Chat-Client: <clientId>` header 标识 client，成功返回 `ACK <messageId>`；limits、错误和状态均由向量定义，响应不是 `documentRoot` 文件服务 |
| WebSocket 主场景 | `ws://<server>/chat/ws` | 只收发同一 `ofsl-chat@1` text frame；向量定义 `JOIN`、`MSG`、`ACK`、`CHAT`、`ERROR`、room/client/message identity、顺序和错误；`ACK` 只到 sender，`CHAT` 广播全部已加入 session；底层 frame/limit/lifecycle 仍由 Network API 负责 |
| 版本 | `ofsl-chat@1` + `NET-CHAT-*` | 只允许 add-only 向量扩展；契约结构变化必须同步 `docs/network/spec/0008-network-v2-example-test-vector-contract.md` 并走既有审计门 |
| 业务归属 | `examples/network-v2/chat/**` | 路由、单 room、session、sequence、ack 和 broadcast 只属于示例程序；Core 不保存聊天业务状态、不解释聊天 wire、不新增聊天权限语义 |

`ofsl-chat@1` 使用有界 UTF-8 text protocol：`JOIN`、`MSG`、`ACK`、`CHAT`、`ERROR`；token、空文本、CR/LF、session 顺序和单 room 规则见 Spec 0008。应用错误使用 `ERROR CHAT_*`，公开 API 的 preflight/权限失败使用 `clientError`；`chatMaxMessageBytes` 的 HTTP/WS 观察分别为 `413`/close 加应用错误。无需多 room。

runner 必须从该 manifest 读取 `scenario=network_chat` case 的 `id`、输入、期望、fixture、platform、provider role 和 provider identity；Web 接收向量对象，C++ client/server 接收 route、header/context 和 wire text 的 argv/stdin 投影。不得使用等价常量或文本回显形成 parity；JSON 只属于 `--ci-json` 控制面。

### topology [运行拓扑]

```text
Native C++ Server EXE（唯一真实 listener owner）
        ├─ HTTP listener: /chat/health、/chat/message
        └─ WebSocket listener: /chat/ws
          ▲                         ▲
          │ HTTP/WS                 │ HTTP/WS
Native C++ client EXE       Browser Web TS/WASM client
                                   └─ 不得 Server.listen / local listen
```

Native Server EXE 使用正式 `@openfsn/ofsl-network-server` 对应 CMake package，在同一进程分别创建两个动态 loopback listener：一个 `NetworkListenOptions.protocol=HTTP`，一个 `NetworkListenOptions.protocol=WebSocket`；二者是两个独立 listener，不能暗示一个 `protocol` listener 同时承载两种协议。Server argv 只接收 `vectorId`、`vectorDigest` 和 `--ready-file <temp/**/chat-ready.json>`；两个 listener 成功后原子写入包含双 endpoint 的 ready receipt，runner 对该文件做有界等待/校验，成功后才把 endpoint 投影给 Native client 和 Browser Web client。对 `NET-CHAT-WS-MSG-ACK-CHAT-001`，runner 必须在该独立 Server/room 中先保持 receiver，再启动 sender，并分别证明 sender ACK 与 receiver CHAT；self-echo 不能替代 receiver 证据。ready 不写 stdout；`--ci-json` stdout 只输出最终一个 JSON。Native client EXE 通过正式 HTTP/WebSocket package 连接对应 endpoint。

Browser Web client 只加载正式 tgz 内 WASM，通过浏览器原生 HTTP/WebSocket Provider 连接 Native Server；浏览器不得调用 `Server.listen`，不得把 `placement=local`、远端 Gateway listener 或测试 fixture 称为浏览器本地 Server。Browser harness 可以启动仅托管测试 `index.html`、JavaScript 和 WASM 资产的 asset server，但 `/chat/health`、`/chat/message`、`/chat/ws` 必须全部连接 Native Server EXE；asset server 不计入 Web Server、聊天或静态站点证据。Gateway 只作为独立诊断场景，不替代 Native Server，也不改变 Standard Web `OFSN_ERR_NOT_SUPPORTED (-5)` 边界。

### fixedLayout [固定目录]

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

`web/main.ts`、`client/cpp/main.cpp` 和 `server/cpp/main.cpp` 均只能消费 `dist/_artifacts/*.tgz` 或 `OpenFSNOFSLNetwork` CMake package；C++ CMake 必须使用 `find_package(OpenFSNOFSLNetwork CONFIG REQUIRED)` 和公开 static target，禁止 `add_subdirectory`、`FetchContent`、绝对源码 include、`cpp/core`/`cpp/pal`、`dist/**.cpp`、C API glue 或 Generator wrapper。C++ client/server 不引入 JSON 解析依赖：runner 读取唯一 `network-v2-vectors.json`，Server argv 只含 `vectorId`、`vectorDigest`、`readyFile`，ready 文件提供动态 endpoint，随后通过稳定 stdin 投影把当前 case 的 route、header/client context 与 `ofsl-chat@1` wire text 交给 EXE；EXE 必须真实执行固定单 room 的 session/client/message sequence、ACK 和 broadcast，并输出实际 text/frame transcript，而不是按 expected bytes 回显。EXE 的 stdout `--ci-json` 结果只提供同一 `vectorId`/`vectorDigest` 的最终证据，ready 不得写 stdout，禁止生成或提交第二份协议常量清单。C++ client/server 的 compile/link inventory 必须记录 package、header、library、runtime DLL 与 SHA-256，并断言 `implementationSourceHits=[]`、`workspaceSiblingHits=[]`、`junctionHits=[]`。Web sandbox 必须独立拥有 `package.json`、lockfile 和 `node_modules`，只安装受管 tgz，并从 package manifest 加载真实 WASM。

### scenarioSeparation [主场景与独立诊断]

HTTP 与 WebSocket 是聊天主场景，必须由同一 Native Server EXE 的两个独立动态 listener 真实承载，并由 Native client 与 Browser client 分别执行向量。DNS、TCP、UDP、Server listener/session 和 Gateway 必须保留为独立诊断选项（`--diagnostic dns|tcp|udp|server|gateway`），实现上必须复用既有 canonical lane/runner：DNS/TCP/UDP 映射 `run-consumers.mjs --lane <lane>`，Server/Gateway 映射既有 `run-server-gateway-consumers.mjs` 或由 `run-family-consumers.mjs` 转发，不得复制既有 case 逻辑。诊断用于证明底层协议、生命周期、权限、超时和 provider identity；诊断通过不能替代聊天主场景，聊天通过也不能掩盖诊断失败。诊断不得复用聊天 room 状态或把 DNS/TCP/UDP 伪装成聊天传输。

聊天 HTTP handler 只返回可编程的受控响应，禁止传入 `NetworkStaticSiteOptions`、`documentRoot`、CivetWeb `document_root` 或业务文件路径；不得托管 HTML/JS/CSS/图片，不得签发或暗示 `NETWORK_STATIC_SITE_GREEN`。`NETWORK_STATIC_SITE_GREEN` 仍由 `0008` Phase 5 的独立兼容门和路径安全 fixture 决定。

### commandContract [命令与输出]

实现后固定提供以下入口，均必须在 `--ci-json` 下 stdout 只输出一个符合 `ofsl-network-example@1` 的 JSON 对象，退出码遵循 `0=PASS`、`1=FAIL`、`2=契约错误`、`3=artifact/environment/provider blocked`：

```text
node scripts/examples/network-v2/run-chat-consumers.mjs --release-version 2.7.0 --ci-json
node scripts/examples/network-v2/run-chat-consumers.mjs --release-version 2.7.0 --diagnostic dns --ci-json
node --test tests/examples/networkV2ChatIntegration.test.mjs
node tests/browser/checkNetworkV2Chat.mjs --browser=chromium --ci-json
aiaudit doc diagnose --file docs/network/plan/0009-network-v2-web-exe-chat-integration-plan.md --json
```

聊天 runner 必须按顺序启动并回收 Native Server、Native client 和浏览器 case，先以 `--ready-file` 在项目 `temp/**` 内有界等待并校验两个 listener 的 ready receipt，再将唯一向量 manifest 的当前 case 通过稳定 argv/stdin 投影给 C++ EXE，写出各自 artifact/provider/fixture/向量 digest；广播 case 必须额外保持第二个真实 Native/Chromium client 在同一 room，并对两端 transcript 做互斥验收。缺少正式 package、WASM、CMake target、真实浏览器或 Native listener 时只能返回 `blocked`。完成或失败均只清理本轮 ready 文件；`--ci-json` stdout 只输出最终一个 JSON。浏览器 case 不得在 Node 中代替执行，asset server 只可托管测试 HTML/JS/WASM 资产且不得处理 `/chat/*`，Node `http.createServer` 只可作为已有 focused fixture，不能作为聊天 Server EXE 或静态网站证据。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### chatExample [Phase 10：聊天示例阶段]

- [x] Phase 10A（RED）：先新增聊天示例 source/package/拓扑契约测试和 `NET-CHAT-*` 向量断言；在 Web/Native/Server 文件、真实 listener 与浏览器入口均不存在或不完整时，测试必须稳定报告 RED/blocked，不得复用七 lane 或 Node fixture 冒充聊天 GREEN。
- [x] Phase 10B：扩展 vector 与 Spec，冻结 `scenario=network_chat` 的真实 owner/参与 unit、`ofsl-chat@1` grammar、HTTP/WS 路由与文本响应、单 room sequence、分层错误和 `chatMaxMessageBytes`/close 负例；协议/期望只能有这一份 SSOT，JSON 不得进入 wire。
- [x] Phase 10C：实现 `examples/network-v2/chat/server/cpp` Native Server EXE 和 `client/cpp` Native client EXE；两者从 package/CMake install source-free 消费公开 HTTP/WebSocket/Server façade，Server 在同一进程分别创建 HTTP/WS 两个动态 listener，真实维护固定单 room、session/client/message sequence、ACK 和 broadcast；Server 以 `--ready-file` 原子写 ready receipt，runner 有界校验后取得端口并用 argv/stdin 投影 wire text，`--ci-json` 只输出最终 JSON，且通过 compile/link/source inventory。
- [x] Phase 10D：实现 `examples/network-v2/chat/web` TS/WASM browser client 与真实浏览器 runner；Web 只能连接 Native Server，asset server 仅托管测试 HTML/JS/WASM 资产，不得处理 `/chat/*`，Web 不得 `Server.listen`、local listen、隐式 Gateway 或 Node `http.createServer` 替代真实 Server。
- [x] Phase 10E（GREEN）：以 `run-chat-consumers.mjs` 顺序运行 HTTP/WS 聊天主场景并复用既有 runner 完成 DNS/TCP/UDP/Server/Gateway 独立诊断，完成 Native client↔Server、Browser↔Server、单 room 的 ACK/broadcast/sequence、向量 digest、provider identity、错误/生命周期 parity、package-first/source-free 与浏览器证据；只签发独立 `NETWORK_CHAT_INTEGRATION_GREEN` 与 `NETWORK_CHAT_DIAGNOSTICS_GREEN`，不改变 `0008` Phase 5 静态站点状态。

## acceptanceCriteria [专项验收矩阵]
> 要求：用表格定义独立证据和禁止替代，聊天 GREEN 不替代 Provider、静态站点或发布门。

| 标记 | 必须通过的证据 | 禁止替代 |
|---|---|---|
| `NETWORK_CHAT_INTEGRATION_GREEN` | 同一 `NET-CHAT-*` SSOT 驱动的 Native C++ Server EXE、Native C++ client EXE 和真实浏览器 Web TS/WASM client；Server 两个独立动态 listener 的 `ready` receipt、固定 health 文本、HTTP `/chat/message` 的 `MSG` body/header→`ACK`、WebSocket text frame 的 JOIN/MSG/ACK/CHAT/ERROR、固定单 room 的 session/client/message sequence 与 broadcast、错误/limits/close、Native↔Web parity、artifact/provider/vector digest、package-first/source-free 和 browser receipt 全部通过；Browser asset server 只托管测试资产且不处理聊天端点 | family link EXE、七 lane 通过、Node `http.createServer` fixture、asset server 处理 `/chat/*`、浏览器 `Server.listen`/local listen、JSON chat body/frame、直接引用 Core/PAL/源码、或静态站点 API/文件服务 |
| `NETWORK_CHAT_DIAGNOSTICS_GREEN` | DNS、TCP、UDP、Server listener/session 和 Gateway 作为互不依赖聊天 room 状态的独立诊断选项逐项复用既有 canonical lane/runner 并通过；每项保留 provider identity、lifecycle、权限/超时和失败输出 | 复制既有 case 逻辑、把 DNS/TCP/UDP 伪装为聊天传输、用聊天成功替代诊断、或用 Gateway listener 冒充浏览器本地 Server |
| `NETWORK_CHAT_PACKAGE_GREEN` | Web tgz-only/real WASM、C++ install/package-only、`--ci-json` stdout `vectorId`/`vectorDigest`、compile/link/source inventory 和 exact artifact/readback 全部通过 | workspace package、Junction 源码、Core/PAL/Generator 源码、C++ JSON parser dependency、JSON chat wire 或第二份向量清单 |

必测聊天应用负例见 Spec 0008，包含权限、endpoint/URL、token、空/CRLF、应用层 limit、顺序、close、浏览器 local listen 和 asset server 边界。非法 UTF-8 仅作为 Native/public-client preflight `clientError`；畸形 WS/header limit/timeout-cancel-dispose 竞态复用既有 canonical Network tests/diagnostics，不重复造聊天向量。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| M0 | 依赖 `0008` Provider candidate 并冻结向量 | 1 个批次 | 本计划、向量扩展、RED 契约测试 |
| M1 | Native Server/client package-first EXE | 1 个批次 | 两个动态 listener、ready handshake、C++ source-free receipts |
| M2 | Web TS/WASM browser client | 1 个批次 | asset server、真实浏览器 HTTP/WS receipt |
| M3 | 聊天与独立诊断 GREEN | 1 个批次 | `NETWORK_CHAT_INTEGRATION_GREEN`、`NETWORK_CHAT_DIAGNOSTICS_GREEN`、parity/readback |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解与停止条件 |
|---|---|---|
| 聊天 wire 多份真源或误用 JSON | Web 与 Native 结果漂移、无法形成 parity | 只在 `network-v2-vectors.json` 维护 `NET-CHAT-*` 的 text grammar/期望；JSON 仅限 manifest 与 `--ci-json` 证据，重复常量或 JSON wire 命中即停止 |
| C++ 依赖 JSON parser或回显 expected | 引入额外供应链、第二语义解析层或掩盖真实状态机缺陷 | runner 读取 manifest，以 argv/stdin 投影 route、header/client context 和 wire text；C++ 不解析 JSON，真实维护单 room sequence/ACK/broadcast并输出实际 transcript |
| listener 拓扑混淆 | 把一个 protocol listener 当作 HTTP/WS 双协议或错误连接端口 | 同进程两个独立 listener，Server 以 `--ready-file` 原子写 ready JSON 和动态端口；runner 有界校验，任一缺失即 blocked |
| 浏览器错误地本地监听 | 把 Gateway/fixture 当作 Web Server 或引入越权 | Web case 禁止 `Server.listen`/local placement；asset server 只托管测试资产 |
| 可编程 HTTP 被误报静态站点 | 未通过 `0008` Phase 5 却宣称 Web Server 能力 | 聊天只使用受控 `/chat/*` response；禁止 document root/静态文件 |
| 诊断逻辑分叉 | 既有 lane 与聊天 runner 行为不一致 | 诊断只调用既有 canonical runner，不复制 case 实现 |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### chatProtocolPolicies [聊天协议约束]

- policy/chat-depends-on-provider-candidate: 聊天只消费`0008`的`2.7.0`Provider candidate和公开包，不回写或重绑定`0007`/`0008`历史receipt，不修改库contract/version; bind=feature/chat-integration-example
- policy/chat-protocol-single-ssot: `scenario=network_chat` 的 `NET-CHAT-*` grammar、owner/participating units、输入/期望、fixture、platform、provider role/identity 只追加到`tests/modules/network/vectors/network-v2-vectors.json`；JSON仅用于manifest与`--ci-json`; bind=feature/chat-integration-example
- policy/chat-wire-text-state: 聊天wire必须是有界UTF-8 text frame（`JOIN`/`MSG`/`ACK`/`CHAT`/`ERROR`），clientId/messageId仅安全ASCII token、text非空且无CR/LF；HTTP与WebSocket复用同一MSG/ACK语义，Server必须维护固定单room的session/client/message sequence并broadcast；应用失败使用`ERROR CHAT_*`，客户端 preflight/权限失败使用`clientError`，不得回显expected或引入JSON body/frame; bind=feature/chat-integration-example

### chatTopologyPolicies [聊天拓扑与交付约束]

- policy/chat-package-first-source-free: Web TS/WASM、Native C++ client和Native C++ Server只能消费受管tgz/CMake package，C++不得引入JSON解析依赖，runner必须以稳定argv/stdin投影唯一向量的route、header/client context和wire text，EXE真实执行状态并在`--ci-json`证据中回显同一vectorDigest，compile/link inventory必须无implementation/workspace/Junction source hit; bind=feature/chat-integration-example
- policy/chat-native-server-topology: Native C++ Server EXE是唯一真实HTTP/WebSocket listener owner；同一进程的HTTP与WebSocket必须是两个独立动态listener并分别经`ready`握手返回端口，Browser Web client不得调用`Server.listen`、local listen或把Gateway/fixture称为本地Server，asset server只托管测试HTML/JS/WASM资产且不得处理`/chat/*`; bind=feature/chat-integration-example
- policy/chat-business-outside-core: room、join、message、ack、broadcast和示例路由只存在于chat example adapter，Network Core不得保存或解释聊天业务状态; bind=feature/chat-integration-example
- policy/chat-http-not-static-site: 聊天HTTP handler只能提供受控可编程`/chat/*`响应，不得传入`NetworkStaticSiteOptions`/`documentRoot`或托管静态文件；不据此签发`NETWORK_STATIC_SITE_GREEN`; bind=feature/chat-integration-example
- policy/chat-diagnostic-separation: DNS/TCP/UDP/Server/Gateway只能作为独立diagnostic lane验收并复用既有canonical lane/runner输出，不得复制case逻辑、用聊天成功替代诊断或把诊断协议伪装成聊天传输; bind=feature/chat-integration-example

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### chatFeatures [聊天功能]

- feature/chat-integration-example: done: 同一份`NET-CHAT-*`向量已驱动Web TS/WASM、Native client EXE与Native Server EXE完成HTTP/WS、双客户端ACK/CHAT广播、重复消息、非法URL、WebSocket超限等18个case的34个平台投影；DNS/TCP/UDP/Server/Gateway diagnostics、package-first/source-free、人工启动器和停止回收均通过; type=code; files=examples/network-v2/chat,tests/modules/network/vectors/network-v2-vectors.json,scripts/examples/network-v2/run-chat-consumers.mjs,scripts/examples/network-v2/start-chat-manual.mjs,docs/network/spec/0008-network-v2-example-test-vector-contract.md; tests=tests/examples/networkV2ChatIntegration.test.mjs,tests/examples/networkV2ChatManualLauncher.test.mjs,tests/browser/checkNetworkV2Chat.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### chatRecords [聊天记录]

- test/chat-integration-example-audit: pass: 完整18-case聊天矩阵以vectorDigest=`459b9ef6f2da65bbb0779cc23c835d04a3e243820f0b7bc23661477629bef12d`完成34/34 Web与Native投影，failed=0、blocked=0；DNS/TCP/UDP/Server/Gateway五项canonical diagnostics逐项exit 0/pass；人工启动器完成页面HTTP 200、`/chat/health`固定响应、Native client health与STOP后进程/端口/runRoot回收；最终focused 45/45、`npm run ci:fast`与AIAudit changed-set blocking均通过。该结论仅签发Windows x64本地`NETWORK_CHAT_INTEGRATION_GREEN`、`NETWORK_CHAT_DIAGNOSTICS_GREEN`和`NETWORK_CHAT_PACKAGE_GREEN`，不代表静态站点、跨平台receipt或正式release; tests=tests/examples/networkV2ChatIntegration.test.mjs,tests/examples/networkV2ChatManualLauncher.test.mjs,tests/browser/checkNetworkV2Chat.mjs; covers=policy/chat-depends-on-provider-candidate,policy/chat-protocol-single-ssot,policy/chat-package-first-source-free,policy/chat-native-server-topology,policy/chat-business-outside-core,policy/chat-http-not-static-site,policy/chat-diagnostic-separation; reviewed=Codex; datetime=2026-09-04T21:51:20+08:00
- test/chat-integration-example-audit: pending: 已完成package-first/source-free的Web TS/WASM、Native client EXE与Native Server EXE，实现HTTP/WS双动态listener、独立room、sender-only ACK与双客户端CHAT广播；`NET-CHAT-HEALTH-001`及`NET-CHAT-WS-MSG-ACK-CHAT-001`双端严格运行通过，focused `37/37`与`npm run ci:fast`通过。完整18-case矩阵为`passed=28,failed=6,blocked=0`，失败case为`NET-CHAT-WS-DUPLICATE-MSG-001`、`NET-CHAT-INVALID-URL-001`、`NET-CHAT-WS-OVERSIZE-001`的Web/Native投影；AIAudit另将两个显式`shell:false`的动态子进程runner判为安全阻断，尚未形成审计GREEN; covers=policy/chat-depends-on-provider-candidate,policy/chat-protocol-single-ssot,policy/chat-package-first-source-free,policy/chat-native-server-topology,policy/chat-business-outside-core,policy/chat-http-not-static-site,policy/chat-diagnostic-separation; reviewed=Codex; datetime=2026-09-04T19:28:53+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

Windows x64 本地 `NETWORK_CHAT_INTEGRATION_GREEN`、`NETWORK_CHAT_DIAGNOSTICS_GREEN` 和 `NETWORK_CHAT_PACKAGE_GREEN` 已闭合。该结论不扩展为 `NETWORK_STATIC_SITE_GREEN`、跨平台 runtime receipt、Network Family 正式候选或 release。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持聊天示例、共享向量、人工启动器与 canonical diagnostics 的回归门稳定；后续静态站点、跨平台 receipt 和正式 release 继续由各自独立方案与门禁推进。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Phase 10A–10E 已完成：Web client 使用 Chromium+TS/WASM，Native client/Server 使用公开C++ SDK与物化CMake package，asset server只服务静态资源，Native Server持有HTTP/WS两个动态listener；共享向量驱动18个正负例、34个平台投影全部通过，五项diagnostics和人工启动/停止链通过。实现期间同时修复Server frame canonical string discriminator、HTTP Content-Length provider ownership、Server/WebSocket canonical optional close reason等底层缺陷。`0008` Phase 5静态站点仍独立pending，不能由聊天可编程HTTP响应替代。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-09-04 | 闭合完整18-case/34投影矩阵、五项diagnostics、人工启动/停止、focused/ci:fast与AIAudit，签发仅限Windows x64本地的三项聊天GREEN。
- 1.2 | 2026-09-04 | 记录Web/Native/Server实现、真实双客户端广播与focused/ci:fast证据，并保留完整矩阵3个case失败、diagnostics未复验和审计阻断的精确claim ceiling。
- 1.1 | 2026-09-04 | 收敛 Phase 10A/10B 的 scenario/真实 owner、provider role/identity、应用/客户端错误分层与 canonical Network 向量复用边界。
- 1.0 | 2026-09-04 | 从 `0008` Provider 迁移方案中拆出独立 Web/EXE 聊天集成计划；冻结向量 SSOT、asset server/Native Server 边界、C++ 无 JSON 投影、双动态 listener、canonical diagnostics 复用和 Phase 10 RED→GREEN。
