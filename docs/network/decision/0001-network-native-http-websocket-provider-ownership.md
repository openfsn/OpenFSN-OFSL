---
id: ofsl-network-native-http-websocket-provider-ownership
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: accepted
module: network
version: "1.9"
datetime: "2026-09-07T11:31:24+08:00"
---

# title [Network Native HTTP 与 WebSocket Provider 所有权]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `decision` | 决策 |
| `alternatives` | 备选方案 |
| `consequences` | 影响评估 |
| `structuredRules` | 约束规则 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Network V2.7 Native Provider 迁移方案](../plan/0008-network-v2-7-native-provider-migration-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

冻结 libcurl、CivetWeb、Mbed TLS adapter 与 OFSL Core 对 HTTP/WebSocket 的职责、事件时序和停止条件，防止替换过程中形成第二套协议语义。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前 Native Client 和 Server 含自写 HTTP/WebSocket wire；0008 要求分别替换为 libcurl 与 CivetWeb，但现有规格仍把部分协议语义归给 Core，需要在编码前明确 wire 与公开语义的边界。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

面向 Network Core/PAL、CMake、Provider 测试和独立验收维护者；实施者必须据此判断哪些旧代码退出 production source set、哪些 OFSL 语义必须保留。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

仅约束 Native HTTP/WS Client 与 Server 的内部所有权，不修改 DSL、IDL、C ABI、TS/C++ SDK、Standard Web/Gateway 或业务路由；若 compatibility spike 不能维持现有 listener/session/frame API，必须停止并另走 breaking RFC。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

**结论**：Native wire 由第三方 adapter 拥有，OFSL Core 只拥有公开语义；未通过 CivetWeb compatibility spike 不得改 API。

| 路径 | Adapter 必须拥有 | Core 必须拥有 |
|---|---|---|
| HTTP/WS Client | libcurl multi 的连接、TLS、HTTP wire、WS handshake/control/frame 与 callback buffer | exchange/connection 状态、deadline、BUSY、cancel/dispose、limits、公开 message 顺序和稳定错误 |
| HTTP/WS Server | CivetWeb 的 listener、HTTP parse/encode、WS upgrade/control/frame 与 callback connection；Mbed TLS 仅作为受管编译能力 | listener/session 生命周期、requestId、公开 frame 校验、limits、顺序、权限后的稳定错误；TLS ref 无 resolver 时稳定拒绝 terminate |

libcurl multi 由 libuv socket/timer 驱动，loop 禁止阻塞 easy perform。CivetWeb 使用官方 `USE_MBEDTLS` 与受管 target；HTTP request 有界入队并由自有 worker 等待响应，WS 由 callback 与 connection lock 发送。两者均以 session/request/generation 丢弃迟到事件，dispose 必须停收、唤醒并 drain。无受管 resolver 时 TLS ref 脱敏返回 `OFSN_ERR_NOT_SUPPORTED (-5)`，不宣称 HTTPS/WSS Server 可用。

### sharedRuntimeContract [Plan0010 内部运行时契约]

本节在已接受的统一 owner 决策内冻结 A 批内部生命周期；HTTPS resolver/trust add-only公共面由已批准RFC-0022控制，Provider只消费宿主解析后的有界材料，不解释ref为路径。

| 内部边界 | 不变量与验收 |
|---|---|
| owner/lease | 四包组合实测同 owner/loop；release 不停止其他 lease。`ofsl_network_native_runtime` 集中 Native PAL 与私有依赖；unit 只链接它，四包 DLL/importlib 摘要相同，不增第五 npm 包。 |
| dispatch | 有界入队，仅loop访问uv handle；调用方不持lifecycle锁等callback；停止后拒新任务，loop不等待或join自身。 |
| generation | 终态与generation裁定回调；cancel/dispose后只清理，不再次完成；取消A不影响B。 |
| multi/cache | multi 由共享 loop 驱动，key 隔离 origin/凭据/proxy/context/trust；上限 32 key、idle 15 秒，满且全 active 时拒绝新 key。缓存持 token 不持 context，private identity 失效时清对应 cache。 |
| stop | 最后 lease 停收、取消、drain、关闭 handle/watcher，并由正常调用线程串行 stop/join；清理不受业务权限拒绝，结束计数归零，不依赖 DLL 卸载。 |
| wait/close | 完成、取消与 callback 错误在同 mutex 下推进 generation；等待按 generation 谓词且不持 loop 锁。关闭计数与等待共用 closeMutex，并在等待前重查。 |
| streaming | write确认复制接收长度，其余重试；满限pause、排空resume，未终态空读非EOF，end且排空才EOF；实测writeStart→chunkObserved→writeEnd。 |

oracle进入既有canonical vectors：真实loopback、deadline、字节/队列限额及稳定错误；同连接至少2请求，session相同而requestId不同；重复cancel/late-callback并记次数。无断言为fail，符号/mock不替代四包运行。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 第三方拥有 wire、Core 拥有公开语义 | 是 | 消除自写协议并保持 API | 需要严格 event bridge | 符合 RFC-0007 与单一 Core |
| Core 保留 HTTP/WS parser/frame | 否 | 改动较小 | 继续维护第二套 wire | 不满足替换目标 |
| CivetWeb callback 直接暴露给公开业务 | 否 | 接线简单 | 泄漏第三方生命周期与类型 | 公开 API 必须只看到 OFSL listener/session/frame |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- Native Client/Server 不再维护重复 HTTP/WebSocket wire，source/symbol inventory 可判定归零。
- 公开 API、状态、limits 和错误仍由 OFSL 控制，消费者无需感知第三方类型。
- libcurl、CivetWeb 与 Mbed TLS 均从受管源码构建，开源消费者可离线复现。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- CivetWeb callback 与现有延迟 session.write 存在时序差异，adapter 会占用有界 CivetWeb worker 等待响应。
- libcurl multi 接入 libuv 增加 socket/timer、cancel 和 shutdown 协作复杂度。
- CivetWeb 上游 CMake 未直接暴露 Mbed TLS，OFSL 必须维护窄范围私有 target。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- 实现 owner 用 sessionId/requestId/generation、有界队列、worker timeout 和 callback drain 闭合 CivetWeb 时序，并在完整实现后统一压力测试。
- runtime owner 统一持有 libuv loop 与 libcurl multi，所有 late callback 先校验 generation。
- CMake owner 仅使用官方 USE_MBEDTLS/NO_SSL_DL 宏和受管 target，source/hash/license marker 不符即配置失败。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/third-party-wire-owner: Native HTTP/WS wire握手解析编码与control frame只由libcurl或CivetWeb adapter承担，旧自实现不得进入production source set; bind=feature/native-http-ws-ownership
- policy/core-public-semantics-owner: Core必须保留公开状态生命周期limits顺序backpressure和稳定错误，第三方类型不得泄漏; bind=feature/native-http-ws-ownership
- policy/civetweb-bounded-worker-bridge: CivetWeb HTTP响应必须在有效callback内由有界worker等待session.write后发送，禁止阻塞libuv loop并须在dispose时drain; bind=feature/native-http-ws-ownership
- policy/civet-stop-snapshot-registration: stop关闭Civet gate后connection-closed不得抢先注销当前代request connection，必须保留给stop快照中断并在gate drain后统一清理; bind=feature/native-http-ws-ownership
- policy/managed-mbedtls-only: CivetWeb必须用官方USE_MBEDTLS与受管MbedTLS源码target，禁止系统OpenSSL回退; bind=feature/native-http-ws-ownership
- policy/server-tls-ref-gap: 未提供受管secret-ref resolver前TLS terminate必须脱敏返回OFSN_ERR_NOT_SUPPORTED且不得把ref解释为路径; bind=feature/native-http-ws-ownership

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted/implementation-in-progress

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按本决策完成 libcurl/CivetWeb adapter，并在整批替换结束后统一验证 API digest、真实协议行为、竞态和 source/symbol inventory。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Windows关联focused与full CI、Linux x64 Native及Linux x64七lane TS/WASM均已通过。CivetWeb Server仍由worker拥有最终connection生命周期；本批新增TLS握手中止检查与stop socket唤醒，半握手停止有界完成。RFC-0022已批准，公开resolver、HTTPS/WSS、Firefox自定义CA正例及证书错配/端口/明文/清理/keep-alive/流式负例均通过。维护者批准Linux ARM64只作真实交叉编译/链接门禁，macOS移为外部平台后续；clean source candidate与正式release仍未完成。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.9 | 2026-09-07 | 回写RFC-0022批准与HTTPS/WSS实现，固定TLS key-pair预检和半握手stop唤醒所有权，并记录Firefox自定义CA、Linux x64 WASM及调整后的平台门禁。
- 1.8 | 2026-09-07 | 固定Civet stop gate关闭后的request connection保留顺序，回写Linux 3/10 RED到20/20 GREEN、当前浏览器边界与full CI run-11。
- 1.7 | 2026-09-06 | 固定CivetWeb must-close与有序FIN/worker最终所有权，回写Native构建锁/超时SSOT、Windows final run-16/10/8及Linux x64 Native run-7证据边界。
- 1.6 | 2026-09-06 | 回写504后keep-alive终止与CivetWeb handler状态修复，以及run-10/run-7/full CI run-6的本机证据和边界。
- 1.5 | 2026-09-06 | 回写慢速请求限额预占、失败清理与关闭唤醒复审，以及run-8/run-6/full CI run-5的本机证据和边界。
- 1.4 | 2026-09-06 | 回写2.8.0四包、三浏览器、family consumer与full CI本机证据，并保留candidate、required平台、HTTPS/WSS和正式release边界。
- 1.3 | 2026-09-05 | 记录Windows Native run3七项EXE与八targets构建局部通过，补充private context invalidation、identity清cache与reaper串行化的实现事实；WebSocket、Node auth、HTTPS公共面与完整消费验收继续未完成。
- 1.3 | 2026-09-05 | 补充完成/取消事件generation与关闭计数的同步等待协议；两处真实RED后完整HTTP运行退出0，公开TLS面仍待RFC-0022批准。
- 1.2 | 2026-09-05 | 在既有统一owner范围内冻结Plan0010内部lease、dispatch、generation、multi/cache、停止与流式契约；HTTPS公共面仍待RFC-0022批准。
- 1.1 | 2026-09-02 | 依据pinned CivetWeb callback生命周期改为有界worker等待桥，并冻结TLS ref缺少resolver时的NOT_SUPPORTED边界。
- 1.0 | 2026-09-02 | 冻结libcurl/CivetWeb与Core的wire/公开语义所有权、事件关联、MbedTLS路径和失败停止条件。
