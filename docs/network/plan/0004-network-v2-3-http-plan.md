---
id: ofsl-network-v2-3-http-plan
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: network
version: "1.3"
datetime: "2026-08-31T00:00:00+08:00"
---

# title [network V2.3 HTTP client 独立交付方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

目标版本 `2.3.0`；本卡只交付 `network_http` 与 `@openfsn/ofsl-network-http`，用同一 API 覆盖 Native 和 Standard Web。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 前置与架构来源 |
| `overview` | 目标、范围、非目标 |
| `scope` | 独占路径 |
| `publicApi` | bounded 与 streaming HTTP API |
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

提供开发者易懂的 `execute`（小型完整消息）和 `open`（流式消息）两条 HTTP client 路径；Native 使用已批准的 libcurl 角色，Standard Web 使用 Fetch/Streams Provider，公开 API 不泄露实现差异。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

HTTP 是独立扩展 SDK，不应与 raw TCP resource 耦合，也不能在 SDK 中重写协议语义。bounded 与 streaming 如果只有一个模糊接口，会迫使实现偷偷缓存大 body 或产生平台分叉，因此本卡明确两种使用方式。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

独占 N-HTTP 功能 Lane、HTTP 测试者和包验收者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

**前置**：实施前必须从 `0002-network-v2-1-shared-contract-provider-plan.md` readback `API_FREEZE_GREEN` 与 `NETWORK_FOUNDATION_GREEN`。

**交付**：HTTP/1.1 与宿主可用的 HTTP/2 client、redirect、headers、bounded body、streaming body、timeout、exchange cancel、TLS 错误映射、Native/Browser Provider、active SDK、packed package 与真实 consumers。

**非目标**：raw TCP 暴露、HTTP server、Cookie jar 持久化、缓存、代理自动发现、业务重试、OAuth、证书颁发、WebSocket upgrade、Gateway service、HTTP/3 强承诺。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

允许写：`ofsl/dsl/modules/network_http/**`、生成的 `cpp/c_api/ofsn_network_http.h`、手写 `cpp/core/network_http/**`、`cpp/pal/network/{native,browser,gateway}/http/**`、本 worktree 由 canonical command 生成的 `dist/{cpp,cpp_sdk,ts,wasm}/network_http/**` 与本版本 `dist/_artifacts/**`、`tests/modules/network/http.test.mjs`、`tests/modules/network/vectors/http/**`、`examples/network-v2/packages/@openfsn/ofsl-network-http/**`、`scripts/examples/network-v2/run-http-consumers.mjs`、`reports/network/2.3.0/**`、`temp/network-v2/lane-c/**`、`build/network-v2/lane-c/**` 和本计划状态。禁止手改 `dist/**` 或创建手写 `packages/ofsl-network-http` SDK 真源。

本卡必须在 N-HTTP 独立 Git worktree/branch 中执行。禁止写：`ofsl/registry/**`、根 `package.json`/lockfile、通用 Provider 基座、核心包共享类型、其他 network unit、Gateway service、历史 V2 candidate、冻结 target、其他模块和 Junction/link 目标；禁止与其他 Lane 共用 temp/build。共享变更必须提交主控 change request。

## publicApi [公开 API]

### facadeResource [façade 与 resource]

完整 owner/subject/verb/signature/error/permission/lifecycle 以 [`network V2 公共 API 与并行开发契约`](../spec/0001-network-v2-api-contract.md) 为唯一 SSOT；下表只作为 N-HTTP 实现映射，不得独立变更。

HTTP 的 URL/header/options/bytes 等公共逻辑类型由核心包唯一公开。`network_http` 物理 DSL/IDL/C ABI 必须按 `familyValueBindings` 使用本 unit 非公开 `*Wire` 类型，Generator 只在 public SDK 层映射；禁止 import 核心 DSL/IDL、include/call 核心 C ABI 或在扩展包重复导出类型。这保证 N-HTTP 可在固定`foundationSourceHead=S0`下独立开发，最终 package 阶段再绑定 exact 核心包。

| owner | subject.verb | 精确签名 | 用途 | 权限 |
|---|---|---|---|---|
| `HTTP` | `HTTP.execute` | `(context, request:HTTPRequest, options?:HTTPExecuteOptions) -> HTTPResponse` | head JSON + raw body 的有上限响应 | `network.http.execute` |
| `HTTP` | `HTTP.open` | `(context, request:HTTPStreamRequest, options?:HTTPOpenOptions) -> HTTPExchange` | 流式 exchange resource | `network.http.open` |
| `HTTPExchange` | `HTTPExchange.write` | `(chunk:bytes, end:bool, options?:NetworkOperationOptions) -> u64` | raw 流式请求体 | `network.http.write` |
| `HTTPExchange` | `HTTPExchange.read` | `(maxBytes:u32, options?:NetworkOperationOptions) -> HTTPChunk` | `{end}` metadata + raw 响应体 | `network.http.read` |
| `HTTPExchange` | `HTTPExchange.info` | `() -> HTTPResponseHead` | 状态和响应头；就绪语义由测试固定 | `network.http.read` |
| `HTTPExchange` | `HTTPExchange.cancel` | `() -> void` | 取消进行中的 exchange，不替代 dispose | `network.http.cancel` |

### valueTypes [值类型]

| 类型 | 精确字段/约束 |
|---|---|
| `HTTPMethod` | 标准 token string；验证 RFC token，不限制业务扩展 method |
| `NetworkHeaders` | public SDK 从 `@openfsn/ofsl-network` 唯一导入；物理 ABI 使用受管 Wire；有序、可重复、名称 ASCII case-insensitive、禁止 CR/LF |
| `HTTPRequest` | `method; url; headers?; body?: HTTPBody(none|bytes|multipart)` |
| `HTTPStreamRequest` | 与 `HTTPRequest` 同头部字段，但 body 固定 none，由 `HTTPExchange.write` 提供 |
| `HTTPExecuteOptions` | `timeoutMs=30000; provider=auto; maxResponseBytes=67108864; redirect=manual; maxRedirects=5; version=auto; decompress=true; proxy?; cookies?` |
| `HTTPOpenOptions` | execute options 去掉 `maxResponseBytes`，增加 `maxChunkBytes=1048576` |
| `HTTPResponseHead` | `status; version; headers; setCookies; provider` |
| `HTTPResponse` | SDK 逻辑 `head:HTTPResponseHead; body:Uint8Array/bytes`；C ABI head/body 分通道 |
| `HTTPChunk` | SDK 逻辑 `data:Uint8Array/bytes; end:bool`；C ABI metadata/payload 分通道 |

### behaviorRules [行为规则]

1. `execute` 达到 `maxResponseBytes` 必须失败并终止读取，不截断后返回成功；默认值必须在 DSL 明示。
2. `open` 不得把完整 body 隐式缓存；request body `end=true` 后禁止再次 `write`。
3. redirect 每一跳重新执行 URL、权限和 Gateway 目的地址检查；`manual` 返回 3xx，不偷偷 follow。
4. header 注入、非法 status、超时、exchange 取消、TLS、DNS、连接失败映射为稳定 OFSL error；公开 error 不出现 libcurl/Fetch 私有编号。
5. Browser `fetch` 限制（如 forbidden headers）必须在 capability/limitations 可观察；不以静默删除实现成功。
6. HTTP resource 只属于 `network_http` unit；不得接收或返回 `network_tcp` handle。
7. redirect、compression、multipart、proxy、cookies、HTTP/2 的能力和限制必须可观察；cookie 只显式输入/输出，不提供持久 jar 或系统隐式 proxy。

### coreLibrarySdk [Core、库与 SDK 冻结]

实现前必须同时绑定 API spec 与 [`network V2 Core、库、SDK 与 EXE 交付契约`](../spec/0002-network-v2-library-sdk-executable-contract.md)：

| 层 | 唯一身份 | 必须职责/产物 |
|---|---|---|
| Core façade | `HTTPCore` / `cpp/core/network_http/network_http_core.{h,cpp}` | URL/header/request、redirect、bounded body、cookie/proxy 显式语义和稳定错误 |
| Core resource | `HTTPExchangeCore` / `cpp/core/network_http/http_exchange_core.{h,cpp}` | write/read/info/cancel/close 状态、backpressure、limit 和并发 |
| Provider | `cpp/pal/network/{native,browser,gateway}/http/**` | libcurl 或 Fetch/Streams I/O；不得拥有 redirect/body/state 公共语义 |
| Native/WASM/C++ SDK | `ofsl_network_http`、`ofsl_network_http_static`、Generator C++ façade、`ofsl_network_http_wasm` | wrapper object 并入 C/C++ 共用库，公开名称无 `_cpp_sdk`，全部存在、非空并可 readback |
| public package | `@openfsn/ofsl-network-http@2.3.0` | 从生成 `dist/ts/network_http`、WASM、公开 C++ header/library 组装；精确依赖核心包 artifact |

Provider 特有 callback、libcurl handle、Fetch object 和线程/event 不能进入 Core public header、C ABI、IDL 或 SDK。

### executableAcceptance [HTTP EXE 与 package-first 示例]

固定示例目录为 `examples/network-v2/packages/@openfsn/ofsl-network-http/**`，必须同时提供 tgz-only TypeScript/WASM case 和 source-free C++ case。CMake target/产物固定为 `ofsl_network_http_example[.exe]`，仅 include `OpenFSN/OFSL/HTTP.hpp` 并链接 `ofsl_network_http_static`；完整 TS/C++ 源码、fixture 与输出遵循 `spec/0005`、`spec/0008`，实现源码命中必须为 0。

EXE 对受控本地 origin 真实执行 bounded、streaming、redirect、header、overflow、timeout/cancel 与错误场景，支持 `--ci-json` 并以 exit 0 证明本机 runtime PASS。mock/fixture 可驱动受控 origin，但不得替代真实 socket/HTTP Provider 路径。

## commandProfile [固定开发、测试、消费与回执命令]
> 要求：固定 N-HTTP Lane focused/包/真实消费门禁；未执行受控 HTTP origin 和 packed consumer 时不得签发 GREEN。

| 阶段 | 固定命令/产物 | 通过标准 |
|---|---|---|
| receipt readback | `reports/network/2.1.0/api-freeze-receipt.json`; `reports/network/2.1.0/foundation-receipt.json` | 两份从`F0`只读验证，`sourceHead=foundationSourceHead=S0` |
| focused RED/GREEN | `node --test tests/modules/network/http.test.mjs` | `NET-HTTP-*`、错误、状态和 Native/Browser provider 向量通过 |
| module regression | `npm run ci:fast` | exit 0；不代替 HTTP package/consumer 门禁 |
| profile build | `npm run build:profiles -- --profile network_http --release-version 2.3.0` | 产物绑定同 source HEAD；打包前额外 readback `NETWORK_TRANSPORT_GREEN`，extension manifest 精确依赖其 `@openfsn/ofsl-network@2.2.0` artifact |
| fresh consumers | `node scripts/examples/network-v2/run-http-consumers.mjs -- --ci-json` | packed TS/WASM 与 `ofsl_network_http_example[.exe]` 在受控 origin 真实执行；compile source hits=0，无 source/Junction 泄漏 |
| acceptance | `reports/network/2.3.0/network-http-receipt.json` | 在clean `S_http`运行gate、后续`F_http`归档；`sourceHead=S_http`、`foundationSourceHead=S0`、`NETWORK_HTTP_GREEN`，claim ceiling仅HTTP leaf |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### batchA [Batch A：API/契约 RED]

- [ ] readback `API_FREEZE_GREEN`、`spec/0001`-`0003`、`spec/0005`、`spec/0008` digests，冻结 HTTP rowId、C ABI symbol、C++ header、TS declaration、默认值、权限、错误、operation/lifecycle 和完整示例；不一致立即 blocked。
- [ ] 先写 C header compile、C++ public-header compile/link against unified library、TS `tsc --noEmit`、example import 和禁止 `NetworkHTTP/*_cpp_sdk_static/body JSON Base64/close lifecycle` 的 API contract RED；RED 未可信失败前不得写 Core。
- [ ] 一次性写 façade/resource DSL、类型、权限、生命周期和 negative fixtures。
- [ ] 固定 bounded overflow、stream state machine、redirect、header injection、timeout/cancel/TLS 错误向量。
- [ ] 证明无 raw TCP handle、无 third-party type、无 frozen target。

### batchB [Batch B：Core 与双 Provider GREEN]

- [ ] 生成 IR/IDL/C ABI/TS/C++ SDK；不手改生成物。
- [ ] 校验 HTTP `familyValueBindings`/`wireShapeDigest`，证明物理 ABI 无跨 unit 依赖且 public SDK 只消费核心包唯一逻辑类型。
- [ ] 按 `coreLibrarySdk` 实现 `HTTPCore` 与 `HTTPExchangeCore` 两个唯一 owner，Native libcurl 与 Browser Fetch/Streams 只做 Provider adapter。
- [ ] 对 redirect、headers、body limit、stream backpressure、dispose/cancel 做确定语义。
- [ ] 生成并 readback shared/static/Generator C++ façade/WASM 交付面；wrapper object 必须并入同一库，公开 target/artifact 名不得含 `_cpp_sdk`，缺任一 library/SDK artifact 不得进入 package 阶段。

### batchC [Batch C：组件/跨平台测试]

- [ ] 用受控本地 origin 覆盖 2xx/3xx/4xx/5xx、chunked/length、空 body、binary、redirect loop、slow body、cancel。
- [ ] Windows x64、Linux x64/arm64、macOS x64/arm64 跑 Native probe；Chromium/Firefox/WebKit 或项目接受的 Web matrix 跑真实 browser smoke。
- [ ] C++ Core 与 TS/WASM 共用行为向量；平台限制单列，不降低共同语义。

### batchD [Batch D：包/消费者/版本集成]

- [ ] pack `@openfsn/ofsl-network-http@2.3.0` 并校验 exact exports/artifacts。
- [ ] TS consumer 从 tgz 发真实 bounded + streaming 请求；`ofsl_network_http_example[.exe]` 只用公开 CMake/header/precompiled artifacts 并运行 `--ci-json`。
- [ ] fresh/offline 检查无 sibling、workspace、源码和绝对路径泄漏。
- [ ] readback exact `NETWORK_TRANSPORT_GREEN` artifact，形成clean `S_http`并重跑HTTP gate；只在后续`F_http`归档`NETWORK_HTTP_GREEN`，`F_http`上禁止重跑/重绑。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| Gate | 交付物 | 完成声明 |
|---|---|---|
| H0 | API RED + provider fixtures | contract RED |
| H1 | Core/libcurl/Fetch components | `NETWORK_HTTP_COMPONENT_GREEN` |
| H2 | cross-language/platform/browser matrix | `NETWORK_HTTP_MATRIX_GREEN` |
| H3 | packed consumers + prior-version regression | `NETWORK_HTTP_GREEN` |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 处理 |
|---|---|
| bounded API 造成大内存占用 | 强制 `maxResponseBytes`，大 body 使用 `open` |
| libcurl 与 Fetch redirect/TLS 行为不同 | Core 归一策略，Provider 仅提供事件/字节与限制报告 |
| Browser forbidden headers | 明确 unsupported/limitation，不静默删除 |
| 测试依赖公网 flaky | 使用受控本地 origin；公网只可补充，不作主证据 |
| 需要共享基础改动 | 暂停并提交主控 change request |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/network-http-contract: pending: 交付 bounded/streaming HTTP DSL 与生成 API; type=code; files=ofsl/dsl/modules/network_http; tests=tests/modules/network/http.test.mjs,tests/modules/network/vectors/http
- feature/network-http-providers: pending: 交付 libcurl Native 与 Fetch/Streams Browser Provider; type=code; files=cpp/core/network_http,cpp/pal/network/native/http,cpp/pal/network/browser/http,cpp/pal/network/gateway/http; tests=tests/modules/network/http.test.mjs
- feature/network-http-package: pending: 交付 HTTP 独立库/SDK、正式包及 TS/WASM+C++ EXE fresh consumers; type=code; files=dist/ts/network_http,dist/cpp_sdk/network_http,dist/wasm/network_http,examples/network-v2/packages/@openfsn/ofsl-network-http,scripts/examples/network-v2/run-http-consumers.mjs; tests=scripts/examples/network-v2/run-http-consumers.mjs
- feature/network-http-receipt: pending: 形成跨平台与版本集成 receipt; type=doc; files=reports/network/2.3.0; tests=tests/modules/network/http.test.mjs

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/http-api-exact: 实现必须精确匹配 publicApi，不得新增平台专用公开 API; bind=feature/network-http-contract
- policy/http-core-single: redirect/body/state/error 语义只在单一 Core，Provider 不形成第二实现; bind=feature/network-http-providers
- policy/http-no-tcp-handle: HTTP unit 不得接收或返回其他 unit 的 resource; bind=feature/network-http-contract,feature/network-http-providers
- policy/http-wire-binding: HTTP物理契约必须使用registry冻结的非公开Wire类型，只在public SDK层映射核心包逻辑类型; bind=feature/network-http-contract,feature/network-http-package
- policy/http-real-consumers: 两种语言 consumer 必须只消费 packed/public artifact; bind=feature/network-http-package
- policy/http-controlled-origin: 主验收必须使用受控 origin 并覆盖失败路径，不依赖公网稳定性; bind=feature/network-http-receipt
- policy/http-library-sdk-closure: network_http 必须生成 shared/static/Generator C++ façade/WASM 交付面，wrapper object必须并入C/C++共用库且公开名不得含`_cpp_sdk`，public package 不得来自手写 SDK 目录; bind=feature/network-http-contract,feature/network-http-providers,feature/network-http-package
- policy/http-exe-required: 必须运行 source-free `ofsl_network_http_example[.exe] --ci-json`，且 compile/link inventory 的实现源码命中为0; bind=feature/network-http-package,feature/network-http-receipt
- policy/http-source-archive-topology: HTTP技术证据绑定clean `S_http`，receipt只在后续`F_http`归档且foundationSourceHead固定为`S0`，claim ceiling仅HTTP leaf; bind=feature/network-http-receipt

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/network-v2-3-plan: pending: HTTP互斥写集、focused test、EXE、leaf receipt、claim ceiling与S_http-F_http已定义，仍待RFC/Foundation和文档审计; covers=policy/http-api-exact,policy/http-core-single,policy/http-no-tcp-handle,policy/http-real-consumers,policy/http-controlled-origin,policy/http-library-sdk-closure,policy/http-exe-required,policy/http-source-archive-topology; reviewed=pending; datetime=2026-08-31T00:00:00+08:00
- test/network-v2-3-technical: blocked: 前置 receipts 与 HTTP 实现证据不存在; covers=policy/http-api-exact,policy/http-core-single,policy/http-real-consumers; reviewed=pending; datetime=2026-08-30T17:56:01+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

`planned/waiting-api-freeze`。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

等待共享 API receipt；随后以单批 RED 固定 bounded/streaming 行为再开发。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

API、写集和跨平台闭环已定义；production code、包、测试与 receipt 尚未创建。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-08-31 | 固定N-HTTP的`S_http→F_http` leaf receipt、`foundationSourceHead=S0`与仅HTTP本地验收claim ceiling。
- 1.2 | 2026-08-30 | 引用完整 HTTP/HTTPExchange TS/C++/C ABI 与 raw body/multipart 投影，固定 `HTTP.hpp`、统一库和 TS/C++ origin 示例。
- 1.1 | 2026-08-30 | 冻结 HTTP Core owner、统一C/C++库与Generator SDK、正式包来源和 source-free C++ EXE/TS-WASM 真实 origin 验收。
- 1.0 | 2026-08-30 | 建立 V2.3 HTTP 独立版本卡，统一 bounded/streaming API 和 Native/Browser 验收。
