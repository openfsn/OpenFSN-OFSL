---
id: ofsl-network-v2-4-websocket-plan
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: network
version: "1.3"
datetime: "2026-08-31T00:00:00+08:00"
---

# title [network V2.4 WebSocket 独立交付方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

目标版本 `2.4.0`；本卡只交付 `network_websocket` 和 `@openfsn/ofsl-network-websocket`，统一 message 语义与 resource 生命周期。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 前置与架构来源 |
| `overview` | 目标、范围、非目标 |
| `scope` | 独占路径 |
| `publicApi` | WebSocket API 与状态语义 |
| `commandProfile` | 固定开发、测试、消费与回执命令 |
| `implementationPlan` | 开发测试验收集成闭环 |
| `timeline` | Gate 与 receipt |
| `risks` | 风险与暂停条件 |
| `featureList` | 功能清单 |
| `structuredRules` | 约束规则 |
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

提供连接、按消息读写、状态查看和有序关闭的统一 WebSocket API。Native 与 Browser 共享同一 Core 状态机，Provider 只负责宿主 I/O；fragment、ping/pong 和 close handshake 不泄露为平台专用公开面。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

WebSocket 是独立 contract unit/SDK。若直接暴露浏览器事件或第三方库 frame API，会造成 callback、线程和碎片语义漂移；本卡统一为 pull-based `read` 和显式 `write` resource API。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

独占 N-WS 功能 Lane、WebSocket 测试者和包验收者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

**前置**：实施前必须从 `0002-network-v2-1-shared-contract-provider-plan.md` readback `API_FREEZE_GREEN` 与 `NETWORK_FOUNDATION_GREEN`。

**交付**：`ws`/`wss` client、subprotocol、text/binary message、message size limit、timeout/cancel、ping/pong 内部处理、close handshake、Native/Browser Provider、active SDK、包与 consumers。

**非目标**：WebSocket server、Socket.IO、业务重连、消息队列、压缩扩展强承诺、跨 unit TCP handle、Gateway 服务端实现、HTTP API 复制。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

允许写：`ofsl/dsl/modules/network_websocket/**`、生成的 `cpp/c_api/ofsn_network_websocket.h`、手写 `cpp/core/network_websocket/**`、`cpp/pal/network/{native,browser,gateway}/websocket/**`、本 worktree 由 canonical command 生成的 `dist/{cpp,cpp_sdk,ts,wasm}/network_websocket/**` 与本版本 `dist/_artifacts/**`、`tests/modules/network/websocket.test.mjs`、`tests/modules/network/vectors/websocket/**`、`examples/network-v2/packages/@openfsn/ofsl-network-websocket/**`、`scripts/examples/network-v2/run-websocket-consumers.mjs`、`reports/network/2.4.0/**`、`temp/network-v2/lane-d/**`、`build/network-v2/lane-d/**` 和本计划状态。禁止手改 `dist/**` 或创建手写 `packages/ofsl-network-websocket` SDK 真源。

本卡必须在 N-WS 独立 Git worktree/branch 中执行。禁止写：registry、根 `package.json`/lockfile、通用 Provider 基座、核心包共享类型、HTTP/server/Gateway/transport unit、历史 V2 candidate、冻结 target、其他模块和 Junction/link 目标；禁止与其他 Lane 共用 temp/build。

## publicApi [公开 API]

### facadeResource [façade 与 resource]

完整 owner/subject/verb/signature/error/permission/lifecycle 以 [`network V2 公共 API 与并行开发契约`](../spec/0001-network-v2-api-contract.md) 为唯一 SSOT；下表只作为 N-WS 实现映射，不得独立变更。

Provider/options/headers/message/bytes 的公共逻辑类型由核心包唯一公开。`network_websocket` 物理 DSL/IDL/C ABI 必须按 `familyValueBindings` 使用本 unit 非公开 `*Wire` 类型，Generator 只在 public SDK 层映射；禁止 import 核心 DSL/IDL、include/call 核心 C ABI 或重复 public export。N-WS 的 package GREEN 仍必须绑定 `NETWORK_TRANSPORT_GREEN` 的 exact 核心包。

| owner | subject.verb | 精确签名 | 结果/生命周期 | 权限 |
|---|---|---|---|---|
| `WebSocket` | `WebSocket.connect` | `(context, url:string, options?:WebSocketConnectOptions) -> WebSocketConnection` | 新 resource；完成 handshake 后返回 | `network.websocket.connect` |
| `WebSocketConnection` | `WebSocketConnection.read` | `(options?:WebSocketReadOptions) -> NetworkMessage` | metadata + raw bytes 的完整 message | `network.websocket.read` |
| `WebSocketConnection` | `WebSocketConnection.write` | `(message:NetworkMessage, options?:NetworkOperationOptions) -> void` | metadata + text/raw bytes；fragment 由 Core 管理 | `network.websocket.write` |
| `WebSocketConnection` | `WebSocketConnection.info` | `() -> WebSocketConnectionInfo` | 只读状态/provider/subprotocol | `network.websocket.read` |
| `WebSocketConnection` | `WebSocketConnection.close` | `(code?:u16, reason?:string) -> void` | 协议 close handshake；不替代 dispose | `network.websocket.close` |

### valueState [值类型与状态]

| 类型 | 精确字段/约束 |
|---|---|
| `WebSocketConnectOptions` | `timeoutMs?:u32=30000; provider?:NetworkProviderMode=auto; headers?:NetworkHeaders; subprotocols?:string[]=[]; maxMessageBytes?:u64=16777216` |
| `WebSocketReadOptions` | `timeoutMs?:u32=30000; maxMessageBytes?:u64=16777216` |
| `NetworkMessage` | public SDK 从核心包唯一导入的 tagged text/binary 值，物理 ABI 使用受管 Wire；禁止两个 payload 同时出现 |
| `WebSocketConnectionInfo` | `url; provider; subprotocol?; state:open|closing|closed|failed` |

### behaviorRules [行为规则]

1. `read` 返回完整 message，不暴露 Provider fragment；超过 `maxMessageBytes` 必须按稳定错误关闭或失败，策略在 DSL 固定。
2. Browser 不允许自定义 handshake headers 时必须在 capability/limitations 返回 unsupported，不静默忽略。
3. ping/pong 由 Core/Provider 协议层处理，不作为业务 message；若需公开 keepalive，必须后续 add-only API 决策。
4. close code/reason 必须校验协议范围和 UTF-8 长度；收到 peer close 后 `info` 可观察，重复 `close` 幂等。
5. callback/event 只存在 adapter 内部；公开 API 不跨线程回调，不跨 WASM 传函数或 handle；`close` 必须中断本 resource 的 pending `read/write`。
6. `WebSocket` 不接收 `network_http` exchange 或 `network_tcp` socket；浏览器命名冲突由 import alias 解决，不恢复 `NetworkWebSocket` canonical 类。

### coreLibrarySdk [Core、库与 SDK 冻结]

实现前必须同时绑定 API spec 与 [`network V2 Core、库、SDK 与 EXE 交付契约`](../spec/0002-network-v2-library-sdk-executable-contract.md)：

| 层 | 唯一身份 | 必须职责/产物 |
|---|---|---|
| Core façade | `WebSocketCore` / `cpp/core/network_websocket/network_websocket_core.{h,cpp}` | URL/options/subprotocol/handshake 结果与稳定错误 |
| Core resource | `WebSocketConnectionCore` / `cpp/core/network_websocket/websocket_connection_core.{h,cpp}` | message 重组、UTF-8/size、并发、peer/local close 和生命周期 |
| Provider | `cpp/pal/network/{native,browser,gateway}/websocket/**` | libcurl/browser WebSocket/Gateway frame-event I/O，不拥有 public message/state 语义 |
| Native/WASM/C++ SDK | `ofsl_network_websocket`、`ofsl_network_websocket_static`、Generator C++ façade、`ofsl_network_websocket_wasm` | wrapper object 并入 C/C++ 共用库，公开名称无 `_cpp_sdk`，全部存在、非空并可 readback |
| public package | `@openfsn/ofsl-network-websocket@2.4.0` | 从生成 TS/WASM/C++ SDK 组装，精确依赖已验收核心包值类型 |

### executableAcceptance [WebSocket EXE 与 package-first 示例]

固定示例目录为 `examples/network-v2/packages/@openfsn/ofsl-network-websocket/**`，同时提供 tgz-only TypeScript/WASM case 与 source-free C++ case。CMake target/产物固定为 `ofsl_network_websocket_example[.exe]`，只能 include `OpenFSN/OFSL/WebSocket.hpp` 并链接 `ofsl_network_websocket_static`；完整 TS/C++ 源码、fixture 与输出遵循 `spec/0006`、`spec/0008`，不得编译 Core/C API/glue/wrapper source。

EXE 对受控 echo peer 真实覆盖 text/binary、fragment reassembly、subprotocol、oversize、invalid UTF-8、peer/local close、timeout/cancel，支持 `--ci-json` 且 exit 0。Browser event mock、静态 frame fixture 或仅完成 handshake 均不能替代真实双向 message/close runtime。

## commandProfile [固定开发、测试、消费与回执命令]
> 要求：固定 N-WS Lane focused/包/真实 echo 门禁；mock-only、未读取核心包 artifact 或未执行 packed consumer 时不得签发 GREEN。

| 阶段 | 固定命令/产物 | 通过标准 |
|---|---|---|
| receipt readback | `reports/network/2.1.0/api-freeze-receipt.json`; `reports/network/2.1.0/foundation-receipt.json` | 开发启动前从`F0`只读验证，`sourceHead=foundationSourceHead=S0` |
| focused RED/GREEN | `node --test tests/modules/network/websocket.test.mjs` | `NET-WS-*`、状态、错误、Native/Browser provider 向量通过 |
| module regression | `npm run ci:fast` | exit 0；不代替 package/consumer 门禁 |
| profile build | `npm run build:profiles -- --profile network_websocket --release-version 2.4.0` | 打包前 readback `NETWORK_TRANSPORT_GREEN`；manifest 精确依赖 `@openfsn/ofsl-network@2.2.0` |
| fresh consumers | `node scripts/examples/network-v2/run-websocket-consumers.mjs -- --ci-json` | packed TS/WASM 与 `ofsl_network_websocket_example[.exe]` 对受控 echo 真实执行；compile source hits=0，无 source/Junction 泄漏 |
| acceptance | `reports/network/2.4.0/network-websocket-receipt.json` | 在clean `S_ws`运行gate、后续`F_ws`归档；`foundationSourceHead=S0`、`NETWORK_WEBSOCKET_GREEN`，claim ceiling仅WebSocket leaf |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### batchA [Batch A：契约和状态机 RED]

- [ ] readback `API_FREEZE_GREEN`、`spec/0001`-`0003`、`spec/0006`、`spec/0008` digests，冻结 WebSocket rowId、C ABI symbol、C++ header、TS declaration、默认值、权限、错误、operation/lifecycle 和完整示例；不一致立即 blocked。
- [ ] 先写 C header compile、C++ public-header compile/link against unified library、TS `tsc --noEmit`、example import 和禁止 `NetworkWebSocket/*_cpp_sdk_static/binary JSON Base64/close=dispose` 的 API contract RED；RED 未可信失败前不得写 Core。
- [ ] 一次性写 connect/resource DSL、tagged message、权限、生命周期和 negative fixtures。
- [ ] 固定 handshake、subprotocol、fragment reassembly、UTF-8、oversize、ping/pong、peer/local close、timeout/cancel 向量。
- [ ] 证明无 event-emitter public API、无跨 unit handle、无第三方类型。

### batchB [Batch B：Core 与 Provider GREEN]

- [ ] 生成 IR/IDL/C ABI/TS/C++ SDK，不手改生成物。
- [ ] 校验 WebSocket `familyValueBindings`/`wireShapeDigest`，证明物理 ABI 无跨 unit 依赖且扩展 SDK 复用核心包唯一逻辑类型。
- [ ] 按 `coreLibrarySdk` 实现 `WebSocketCore` 与 `WebSocketConnectionCore` 两个唯一 owner；Native/libcurl 与 Browser adapter 不拥有公共语义。
- [ ] 统一错误、message 边界、close handshake 和 Provider capability。
- [ ] 生成并 readback shared/static/Generator C++ façade/WASM 交付面；wrapper object 必须并入同一库，公开 target/artifact 名不得含 `_cpp_sdk`，缺任一 library/SDK artifact 不得进入 package 阶段。

### batchC [Batch C：组件/跨平台测试]

- [ ] 用受控 echo/fixture server 覆盖 text/binary、fragment、subprotocol、oversize、invalid UTF-8、abnormal close、slow read/cancel。
- [ ] Windows x64、Linux x64/arm64、macOS x64/arm64 跑 Native probe；真实 Browser matrix 跑 `ws`/`wss` smoke。
- [ ] C++ Core 与 TS/WASM 复用同一语义向量，检查 resource 泄漏、重复协议 close 和重复 dispose。

### batchD [Batch D：包、消费者与版本集成]

- [ ] pack `@openfsn/ofsl-network-websocket@2.4.0`，校验 exports/artifact exact set。
- [ ] TS tgz consumer 和 `ofsl_network_websocket_example[.exe] --ci-json` 完成连接、双向消息、peer/local protocol close + dispose；compile/link inventory 实现源码命中为 0。
- [ ] 集成 accepted `2.3.0`，重跑 transport/HTTP focused regressions 和 WebSocket gate。
- [ ] 形成clean `S_ws`，只在后续`F_ws`归档`NETWORK_WEBSOCKET_GREEN`；`F_ws`只读验证，真实 Gateway 联合路径保留给 `0007`。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| Gate | 交付物 | 完成声明 |
|---|---|---|
| W0 | API/state RED | contract RED |
| W1 | Core + Native/Browser providers | `NETWORK_WEBSOCKET_COMPONENT_GREEN` |
| W2 | cross-language/platform/browser matrix | `NETWORK_WEBSOCKET_MATRIX_GREEN` |
| W3 | packed consumers + prior-version regression | `NETWORK_WEBSOCKET_GREEN` |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 处理 |
|---|---|
| libcurl WebSocket 能力随版本差异 | 先盘点真实版本/构建选项；不满足门禁则 blocked，不自行升级 |
| 浏览器事件模型渗入公开 API | adapter 内转为 pull/read 状态机 |
| message/fragment 混淆 | 公开只返回完整 message，fragment 仅内部 |
| 公网 echo 服务 flaky | 主证据使用受控本地 fixture |
| 需要共享基础改动 | 暂停并提交主控 change request |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/network-websocket-contract: pending: 交付 connect/message/resource DSL 与生成 API; type=code; files=ofsl/dsl/modules/network_websocket; tests=tests/modules/network/websocket.test.mjs,tests/modules/network/vectors/websocket
- feature/network-websocket-providers: pending: 交付 Native 与 Browser Provider 和单一状态机; type=code; files=cpp/core/network_websocket,cpp/pal/network/native/websocket,cpp/pal/network/browser/websocket,cpp/pal/network/gateway/websocket; tests=tests/modules/network/websocket.test.mjs
- feature/network-websocket-package: pending: 交付 WebSocket 独立库/SDK、正式包与 TS/WASM+C++ EXE consumers; type=code; files=dist/ts/network_websocket,dist/cpp_sdk/network_websocket,dist/wasm/network_websocket,examples/network-v2/packages/@openfsn/ofsl-network-websocket,scripts/examples/network-v2/run-websocket-consumers.mjs; tests=scripts/examples/network-v2/run-websocket-consumers.mjs
- feature/network-websocket-receipt: pending: 形成跨平台与版本集成 receipt; type=doc; files=reports/network/2.4.0; tests=tests/modules/network/websocket.test.mjs

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/websocket-api-exact: 实现必须精确匹配 publicApi，不得暴露事件/fragment/第三方类型; bind=feature/network-websocket-contract
- policy/websocket-message-boundary: read/write 必须以完整 text/binary message 为边界; bind=feature/network-websocket-contract,feature/network-websocket-providers
- policy/websocket-core-single: 状态、错误、close 和 message 归一只在单一 Core; bind=feature/network-websocket-providers
- policy/websocket-wire-binding: WebSocket物理契约必须使用registry冻结的非公开Wire类型，只在public SDK层映射核心包逻辑类型; bind=feature/network-websocket-contract,feature/network-websocket-package
- policy/websocket-real-consumers: TS/C++ 验收只消费 packed/public artifact; bind=feature/network-websocket-package
- policy/websocket-no-shared-write: 本卡不得修改 registry、共享基座或其他 unit; bind=feature/network-websocket-receipt
- policy/websocket-library-sdk-closure: network_websocket 必须生成 shared/static/Generator C++ façade/WASM 交付面，wrapper object必须并入C/C++共用库且公开名不得含`_cpp_sdk`，public package 不得来自手写 SDK 目录; bind=feature/network-websocket-contract,feature/network-websocket-providers,feature/network-websocket-package
- policy/websocket-exe-required: 必须运行 source-free `ofsl_network_websocket_example[.exe] --ci-json`，且 compile/link inventory 的实现源码命中为0; bind=feature/network-websocket-package,feature/network-websocket-receipt
- policy/websocket-source-archive-topology: WebSocket技术证据绑定clean `S_ws`，receipt只在后续`F_ws`归档且foundationSourceHead固定为`S0`，claim ceiling仅WebSocket leaf; bind=feature/network-websocket-receipt

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/network-v2-4-plan: pending: WebSocket互斥写集、focused test、EXE、leaf receipt、claim ceiling与S_ws-F_ws已定义，仍待RFC/Foundation和文档审计; covers=policy/websocket-api-exact,policy/websocket-message-boundary,policy/websocket-core-single,policy/websocket-real-consumers,policy/websocket-no-shared-write,policy/websocket-library-sdk-closure,policy/websocket-exe-required,policy/websocket-source-archive-topology; reviewed=pending; datetime=2026-08-31T00:00:00+08:00
- test/network-v2-4-technical: blocked: 前置 receipts 与 WebSocket 实现证据不存在; covers=policy/websocket-api-exact,policy/websocket-core-single,policy/websocket-real-consumers; reviewed=pending; datetime=2026-08-30T17:56:01+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

`planned/waiting-api-freeze`。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

等待共享 API receipt；随后以单批 RED 固定 message/state/close 语义再开发。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

API、写集和跨平台闭环已定义；production code、包、测试与 receipt 尚未创建。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-08-31 | 固定N-WS的`S_ws→F_ws` leaf receipt、`foundationSourceHead=S0`与仅WebSocket本地验收claim ceiling。
- 1.2 | 2026-08-30 | 引用完整 WebSocket TS/C++/C ABI 和核心 NetworkMessage，固定 `WebSocket.hpp`、统一库及 TS/C++ echo/close 示例。
- 1.1 | 2026-08-30 | 冻结 WebSocket Core owner、统一C/C++库与Generator SDK、正式包来源和 source-free C++ EXE/TS-WASM 真实 echo 验收。
- 1.0 | 2026-08-30 | 建立 V2.4 WebSocket 独立版本卡，统一 message API、状态机和 Native/Browser 验收。
