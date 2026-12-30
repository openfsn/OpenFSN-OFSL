---
id: ofsl-network-v2-async-resource-byte-contract
protocol: aiep@1.0
template: ArchitectureV1
type: doc.architecture
status: active
module: network
version: "1.7"
datetime: "2026-09-28T08:28:24+08:00"
---

# title [network V2 异步操作、资源生命周期与二进制载体契约]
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

适用于 network V2 `2.1.0`-`2.6.0`。异步过程在 C ABI 中称为 unit-local `operation`，资源释放在 C 中固定为 `destroy`、C++ 固定为 RAII、TypeScript 固定为 `dispose()`；`close` 仅允许表达 WebSocket/session 等协议关闭语义，不得作为通用资源析构别名。

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

冻结 network 异步操作、资源生命周期和二进制载体的跨语言投影，使 Native、WASM、Standard Web、Host Bridge 和 Gateway 在不创建第二套 Core 的前提下共享同一可观察状态、错误与取消语义。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Native socket 可以阻塞或由事件循环驱动，而 Standard Web 的 Fetch/WebSocket 只能异步完成；若只在 TS wrapper 中临时包装，Core、C ABI 与 WASM 将失去同一状态真源。现有 V2 C ABI 生命周期还要求资源采用 `create/destroy`，因此本契约必须先于 network DSL/Core 实现接受。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

network API、Generator、Core、Provider、SDK 实现者以及独立验收者。读者需要从本文获得 operation 状态机、C ABI 展开、语言投影、bytes 载体和 fail-closed 条件。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖所有可能等待宿主 I/O 的 network declaration；不新增业务协议、全局 Runtime `Task`、跨 unit operation handle、线程模型或平台专用公开 API。`resolve/connect/bind/listen/accept` 仍须先通过 add-only RFC；若 Generator 不能按本文生成，V2.1 保持 blocked，禁止退回阻塞式 WASM、手写 Promise 或 `_cpp_sdk_static` 补丁。

## componentMap [组件地图]
> 要求：列出架构内所有组件，给出每个组件的职责、输入、输出、依赖关系。可用列表或表格组织。复杂组件可用 ### subId [本地化标题] 拆子节。

### designDecision [异步设计决策]

| 方案 | 结论 | 论证 |
|---|---|---|
| 所有 C ABI 阻塞直到完成 | 拒绝 | Standard Web 主线程不能可靠阻塞，超时与取消也无法与 Fetch/WebSocket 对齐 |
| Provider callback 直接暴露到 C ABI/SDK | 拒绝 | callback 的线程、重入和销毁时序会按平台分叉，并把 Provider 细节提升为公开 API |
| 全局 `ofsn_task_t` | 拒绝 | 新增 Runtime 公共面并诱发跨 contract unit/WASM resource 传递 |
| 每个 declaration 生成 unit-local operation resource | 采用 | handle 归属单一 unit/实例，C ABI 可 poll/take，TS 可生成 Promise，Core 保持唯一状态 owner |

operation 是 ABI 投影机制，不是新的公开业务 owner/verb；IDL 行可使用 `read/write/execute/open/cancel/close` 等现有 verb，`resolve/connect/bind/listen/accept` 只有 RFC-0021 进入 `accepted` 后才可进入 DSL allowlist。`poll/take/destroy` 由 Generator 根据异步 annotation 发射，不进入业务 verb registry。

### operationState [operation 状态机]

| 状态 | 允许动作 | 结果 |
|---|---|---|
| `pending` | `poll`、`cancel`、`destroy` | 未完成；`take` 返回 `OFSN_ERR_BUSY` |
| `ready` | `take`、`destroy` | `take` 成功后进入 `consumed` |
| `failed` | `take_error`、`destroy` | 稳定 OFSL error 与脱敏 detail 可读回一次 |
| `cancelled` | `take_error`、`destroy` | 返回受管取消错误；不得透传平台字符串 |
| `consumed` | `destroy` | 再次 `take` 返回 `OFSN_ERR_NOT_INITIALIZED` |
| `destroyed` | 无 | handle 不再可用；pending Provider I/O 必须被安全中断或孤立 |

每个 operation 最多被一个消费者 `take`。`poll` 不得推进第二套 Core 状态，只观察 Core owner 已提交的状态；Provider completion 必须先进入 Core 归一，再变为 `ready/failed`。

每个 contract unit 独立发射同值 enum，固定类型名如下；枚举项使用对应大写 unit 前缀加 `OPERATION_PENDING|READY|FAILED|CANCELLED|CONSUMED`，数值固定为 `0..4`：

| unit | operation state type |
|---|---|
| `network_capability` | `ofsn_network_capability_operation_state_t` |
| `network_dns` | `ofsn_network_dns_operation_state_t` |
| `network_tcp` | `ofsn_network_tcp_operation_state_t` |
| `network_udp` | `ofsn_network_udp_operation_state_t` |
| `network_http` | `ofsn_network_http_operation_state_t` |
| `network_websocket` | `ofsn_network_websocket_operation_state_t` |
| `network_server` | `ofsn_network_server_operation_state_t` |

### cAbiExpansion [C ABI 展开规则]

每个异步 API row 必须由 Generator 产生以下封闭符号族，名称、参数顺序和 constness 由 API snapshot 锁定：

```c
typedef enum ofsn_network_dns_operation_state {
    OFSN_NETWORK_DNS_OPERATION_PENDING = 0,
    OFSN_NETWORK_DNS_OPERATION_READY = 1,
    OFSN_NETWORK_DNS_OPERATION_FAILED = 2,
    OFSN_NETWORK_DNS_OPERATION_CANCELLED = 3,
    OFSN_NETWORK_DNS_OPERATION_CONSUMED = 4
} ofsn_network_dns_operation_state_t;

typedef struct ofsn_dns_resolve_operation
    ofsn_dns_resolve_operation_t;

ofsn_status_t ofsn_dns_resolve(
    const ofsn_context_t* auth,
    const uint8_t* hostname,
    uint64_t hostname_length,
    const uint8_t* options_json,
    uint64_t options_json_length,
    ofsn_dns_resolve_operation_t** out_operation);

ofsn_status_t ofsn_dns_resolve_operation_poll(
    ofsn_dns_resolve_operation_t* operation,
    ofsn_network_dns_operation_state_t* out_state);

ofsn_status_t ofsn_dns_resolve_operation_take_json(
    ofsn_dns_resolve_operation_t* operation,
    uint8_t* output,
    uint64_t output_capacity,
    uint64_t* output_length);

ofsn_status_t ofsn_dns_resolve_operation_cancel(
    ofsn_dns_resolve_operation_t* operation);

ofsn_status_t ofsn_dns_resolve_operation_destroy(
    ofsn_dns_resolve_operation_t* operation);
```

上段是规范性 symbol shape；基础类型、导出宏和 auth 参数位置必须复用 RFC-0028、`SPEC-CAPI` 与 Generator 同一模板。operation state enum 必须按 contract unit 定义，禁止新增全局 `ofsn_operation_state_t`。具备非空 `attributes.requires` 的 declaration 只生成同一 `cSymbol`，`auth` 固定为首个非 owner 参数；权限在业务调用开始时检查，poll/take/cancel/destroy 不生成权限变体。禁止 `_with_auth`、default context、alias、shim 或 SDK/Core 事后拼接权限。

### cAbiTakeForms [结果提取与 unit 隔离]

| 结果类型 | 必须生成的 take 形态 |
|---|---|
| JSON/value | `*_take_json(output, capacity, length)`，支持 size query |
| raw bytes | `*_take_bytes(output, capacity, length)`，跨边界只用 `ofsn_alloc/ofsn_free` 规则 |
| 新 resource | `*_take_resource(...** out_resource)`，resource 与 operation 同 unit/实例 |
| metadata + payload | 独立 `*_take_info_json` 与 `*_take_bytes`；禁止把 payload Base64 放进 JSON |
| void | `*_take` 只确认完成并返回稳定 status |

operation handle 绝不允许被另一个 unit 的 C ABI 接收。HTTP、WebSocket、Server 等 extension unit 即使在 SDK 层复用核心值类型，也必须拥有自己的 operation typedef 和 symbol family。

### languageProjection [语言投影]

| 层 | 投影规则 | 禁止行为 |
|---|---|---|
| C | 显式 operation handle、poll/take/cancel/destroy | callback ABI、host future、跨 unit handle |
| C++ | Generator façade；资源类 RAII；同步等待或 future 包装只能驱动同一 C operation；out-of-line wrapper object 并入同一 C/C++ library | 交付独立 `_cpp_sdk_static`、导出稳定 C++ ABI、重写错误语义 |
| TypeScript | 异步 declaration 返回 `Promise<T>`；resource 是实例类并提供 `dispose()` | 手写 Promise wrapper、将 resource 暴露为裸数字 handle |
| JavaScript | 由 TypeScript 派生 | 独立手写 JS 语义 |
| Provider | completion 进入 Core，再由 operation 可观察 | Provider 直接 resolve/reject SDK Promise |

C++ 阻塞包装必须带有固定超时或消费 API options 中的 `timeoutMs`，不得采用隐式无限等待。TypeScript `Promise` 被放弃不等于 operation 自动销毁；生成 wrapper 必须在 resolve/reject/finally 路径确定性释放 operation。

### resourceLifecycle [资源生命周期]

| 逻辑资源 | C ABI | C++ | TypeScript | 协议动作 |
|---|---|---|---|---|
| `TCPSocket` | `ofsn_tcp_socket_destroy` | 析构/移动，不可复制 | `dispose()` | 不另设资源 `close()` |
| `UDPSocket` | `ofsn_udp_socket_destroy` | 析构/移动，不可复制 | `dispose()` | 不另设资源 `close()` |
| `HTTPExchange` | `ofsn_http_exchange_destroy` | 析构/移动，不可复制 | `dispose()` | `cancel()` 只取消交换，不替代析构 |
| `WebSocketConnection` | `ofsn_websocket_connection_destroy` | 析构/移动，不可复制 | `dispose()` | `close(code, reason)` 是协议握手；完成后仍需析构 |
| `NetworkListener` | `ofsn_server_listener_destroy` | 析构/移动，不可复制 | `dispose()` | destroy 中断 pending accept，不关闭已接受 session |
| `NetworkSession` | `ofsn_server_session_destroy` | 析构/移动，不可复制 | `dispose()` | `close(code, reason)` 仅表示协议关闭 |

C resource/operation handle 的 `destroy(handle)` 恰好调用一次并返回 `ofsn_status_t`；成功后指针失效，禁止再次传入任何 C ABI，`destroy(NULL)` 按 `SPEC-CAPI` 返回稳定空指针错误。C++ RAII 恰好释放一次，move 后源对象方法返回/抛出 `OFSN_ERR_NOT_INITIALIZED`；TS `dispose()` 必须幂等，dispose 后方法抛出对应 `OFSLError`。内部 Provider 的 dispose 仍可幂等，但不得据此放宽 C handle 规则。

HTTP transport 关闭必须从 Provider 映射中摘除对应 session、清理 pending work 并通知所有等待者；后续请求不得复用 `disposed`/transport-closed session。关闭回调可以重复到达，但清理、计数释放和通知必须幂等，不得留下可被新请求命中的失效 handle。

新 session 的配额检查、活动映射登记与 accept queue 入队必须在同一同步边界内完成；禁止先把 session 插入活动映射、再由另一路径检查 `maxSessions`。已接受的同连接 session 可以被后续请求复用，但不得重复进入 accept queue或重复计数。

### byteCarrier [二进制载体]

`bytes` 只能作为顶层参数、顶层返回或 operation 的独立 payload getter。P13 结构/数组仍使用 UTF-8 JSON，但 JSON 内不得嵌入 payload Base64。

| 场景 | JSON/value 部分 | raw bytes 部分 |
|---|---|---|
| TCP read/write | options、计数 | read/write buffer |
| UDP datagram | peer、truncated、provider | payload |
| HTTP request/response | method、URL、headers、status、end | request/response body chunk |
| WebSocket message | kind、code、reason、text metadata | binary payload；text 走 UTF-8 string |
| Server frame | protocol、requestId、headers、end | TCP/HTTP/WebSocket binary body |

TS 可以向开发者组合出含 `Uint8Array` 的自然对象，但组合发生在同一生成 SDK 内，底层 ABI 仍为 metadata/payload 双通道。C++ 使用 `std::span<const std::byte>` 输入和 owning byte container 输出；具体容器别名由 `SPEC-SDK` 固定，不得在 Core/Provider 各选一套。

### freezeGate [冻结门禁]

`API_FREEZE_GREEN` 前必须生成并对账：DSL row、IDL operation、C ABI symbol family、C++ method、TS method、resource lifecycle 和 example import 七张清单。任一异步 row 缺少 operation 销毁、任一 payload 进入 JSON、任一 public CMake target 含 `_cpp_sdk`、任一 TS Promise 由手写文件提供时 fail-closed。

## dataFlow [数据流]
> 要求：描述数据/控制在组件之间的流动路径、触发条件、关键变换。用文字、列表或顺序步骤代替图示亦可。

1. SDK 调用将 value/options 编为 canonical JSON，将 payload 保持 raw bytes，然后调用本 unit 的 `ofsn_*` 起始符号。
2. 生成 C ABI 按 DSL `attributes.requires` 在创建业务 operation、进入 Provider I/O 前检查调用 context；Core 只校验输入、上限、状态和生命周期。resource 绑定的 context 不替代后续业务调用授权；poll/take/cancel/destroy 的 operation 清理不另加业务权限。
3. Provider completion 先回到 Core 做错误、排序、UTF-8、header/frame 和生命周期归一，再更新 operation 状态。
4. C consumer 显式 poll/take；生成 C++ façade 驱动同一 operation并链接同一 unit library；TS/WASM wrapper 通过同一状态机 resolve/reject Promise。
5. take 后 SDK 组合逻辑值与 raw bytes；无论成功、失败、取消或异常都 destroy operation。
6. 长期资源由本 unit 创建并绑定该 Native library/WASM instance，最终由 C destroy、C++ RAII 或 TS dispose 释放。

## trustBoundary [信任边界]
> 要求：声明信任边界与安全假设：谁信任谁、哪些输入需校验、哪些操作需鉴权、对抗模型与已知威胁。子节可拆出独立威胁类别（如 antiAiBypass、injectionDefense）。

- operation、resource 和 Provider handle 均视为不可信状态输入；每次进入 C ABI 必须验证非空、unit、instance、generation 和状态。
- `poll`/`take` 不得执行任意 host callback；Provider detail 只进入脱敏日志或受限 error detail。
- cancel/destroy 与 completion 竞争时必须只有一个 Core 状态胜出，不允许 use-after-free、double resolve 或重复 take。
- size query 返回的长度只对当前 immutable result 有效；结果不得在两次 query/copy 之间变化。
- bytes ownership 必须可审计，禁止 host `malloc/free`、WASM `_malloc/_free` 或 C++ `new/delete` 穿越公共边界。
- 本文只是待实现契约；文档审计不能证明 operation、Promise、bytes 或真实 Provider 已工作。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.7 | 2026-09-28 | 对齐 RFC-0028：权限业务函数只保留同一 cSymbol 条件 auth 签名，删除双 prototype 与 default-context 规则。
- 1.6 | 2026-09-06 | 固定新session的配额检查、活动映射与accept queue原子所有权，禁止预登记绕过maxSessions及重复入队。
- 1.5 | 2026-09-06 | 补充HTTP transport关闭、Provider映射摘除、pending通知与禁止复用disposed session的生命周期规则。
- 1.4 | 2026-09-05 | 按Plan0010对齐公共C ABI授权、Core状态校验和operation清理边界，运行验收另行登记。

- 1.3 | 2026-08-31 | 修正五个 Network verb 的状态矛盾：RFC-0021 accepted 前保持 DSL allowlist 阻塞，并继续隔离 Generator 发射的 `poll/take/destroy`。
- 1.2 | 2026-08-30 | 对齐现有 C ABI 的 `uint64_t` buffer、业务 `_with_auth` 首参、unit-local operation state 与 status-returning single-use destroy，禁止新增全局 task/state 类型。
- 1.1 | 2026-08-30 | 冻结 unit-local operation、C ABI symbol family、C++同库/TS Promise 投影、destroy/dispose 和 metadata/payload 分离门禁。
- 1.0 | 2026-08-30 | 建立异步、生命周期和 bytes 契约。
