---
id: ofsl-rfc-rfc-0007-network-sdk-platform-extension
type: doc.decision
protocol: aiep@1.0
template: DecisionV1
status: accepted
module: network
version: "1.3"
datetime: "2026-07-15T12:49:35+08:00"
---

# title [RFC-0007 统一 SDK 平台扩展与 Web 网络代理]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

本 RFC 固定 OFSL 的用户价值边界：消费者只面对由同一组契约单元生成的统一 SDK，平台缺失能力由 OFSL 随 SDK / Runtime 交付的平台扩展自动补齐；标准 Web 的 TCP / UDP 通过 WebTransport / WebSocket 与受控 Network Gateway 代理，消费者不得被要求编写平台判断或自备底层适配器。能力族、SDK 模块与契约单元边界由 RFC-0008 补充。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 节 | 内容摘要 |
|---|---|
| `parent` | 上级治理文档 |
| `overview` | 背景、目标、范围与 RFC 触发项 |
| `decision` | 统一 SDK、Runtime Provider、Web Gateway 与能力语义决策 |
| `alternatives` | 候选方案比较 |
| `consequences` | 正面影响、风险与缓解 |
| `structuredRules` | 可执行硬约束 |
| `currentStatus` | accepted 状态与实施边界 |
| `versionHistory` | 版本记录 |
| `featureList` | 可追踪条目 |
| `acceptanceRecords` | 决策验收记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[../architecture/META-Governance-Release.md](../architecture/META-Governance-Release.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

OFSL 的跨平台价值不是只生成相同名称的 SDK，而是让消费者无需理解目标平台缺少什么能力、应该选哪个底层实现。本文将“平台差异由 OFSL 处理”固定为可审计边界，并批准 `network` 为 Web 宿主新增 Runtime / PAL Provider 公共扩展面。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Native 宿主可通过同一开源网络库封装 TCP / UDP，但标准网页不能直接建立任意 raw TCP / UDP socket。Chrome Direct Sockets 只适用于受约束的 Isolated Web Apps；WebTransport 提供面向服务器的可靠流与不可靠数据报。因此标准 Web 必须通过 Gateway 才能连接任意 TCP / UDP 目标，同时仍由生成 SDK 保持统一调用面。

官方边界参考：[Chrome Direct Sockets](https://developer.chrome.com/docs/iwa/direct-sockets?hl=en)、[W3C WebTransport](https://www.w3.org/TR/webtransport/)。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 架构维护者、Generator / Runtime / PAL 实现者、Network Gateway 维护者、SDK 消费者与审计者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

| 项 | 是否在范围内 | 说明 |
|---|---|---|
| 统一生成 SDK 门面 | 是 | 所有启用 target 继续由 Generator 产出；SDK 模块可按 RFC-0008 显式组合多个契约单元 |
| OFSL-owned 平台扩展 | 是 | 由 Runtime / PAL Provider 承载并随交付物提供 |
| Standard Web TCP / UDP | 是 | 通过 WebTransport / WebSocket + Gateway 代理 |
| IWA / WebView / 受控本地宿主 | 是 | 允许 Direct Sockets 或受控 Host Bridge Provider |
| 用户自行编写平台分支 | 否 | 与 OFSL 的消费者透明目标冲突 |
| 登录、同步、支付、业务 RPC | 否 | 不得进入 `network` 基础能力或 Gateway |
| 任意开放网络代理 | 否 | Gateway 必须有目标 allowlist、鉴权和配额 |

| RFC 触发项 | 是否命中 | 说明 |
|---|---|---|
| `new_module` | 否 | `network` 已在 v2 白名单 |
| `module_dependency` | 否 | 本决策不批准新增 OFSL 模块依赖边 |
| `cross_module_resource` | 否 | Provider / Gateway token 不作为跨模块 resource |
| `coverage_threshold` | 否 | 不调整覆盖率门槛 |
| `idl_schema_major` | 否 | 具体契约必须 add-only |
| `abi_breaking` | 否 | 不批准修改已发布签名 |
| `global_error_code` | 否 | 若现有错误注册表不足，必须另行 RFC |
| `runtime_pal_public_surface` | **是** | 新增平台 Provider 注册、解析与能力状态公共契约 |

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

**结论**：采用“生成 SDK + OFSL Provider + Gateway”；消费者只配通用参数。

| 决策 | 论证 | 拒绝方案 |
|---|---|---|
| SDK 隐藏平台差异 | 统一 API | 用户写 adapter |
| SDK 不重写能力 | 避免 P4/P7 漂移 | 各语言写网络栈 |
| 平台扩展归 Provider | Core/SDK 稳定 | Core `#if` |
| Web 走 Gateway | 网页无 raw socket | WebSocket 冒充TCP |
| `auto` 契约化 | 顺序可测 | 异常智能修复 |
| 能力状态保留模式 | 暴露 mode | 只返回 `supported=true` |
| Gateway 配置环境化 | 跨平台复用 | 策略进 SDK |
| Native Provider 栈固定 | 固定分工 | 各平台自由选库 |
| server 独立 SDK | listener 不同于 client | 塞入核心 SDK |
| placement 可观察 | 返回实际位置 | Web 静默换远端 |

### providerResolution [Provider 解析契约]

`auto` MUST 固定解析：已授权 Host Bridge / Direct → WebTransport Gateway → WebSocket Gateway → fail-fast。消费者 MAY 显式固定 mode。

### webSemantics [Web 网络语义]

| 能力 | Standard Web Gateway | Direct / Bridge / Native |
|---|---|---|
| TCP client | Gateway 远程连接并转发字节流 | 本地真实 TCP |
| UDP unicast | WebTransport datagram 优先；Gateway 转发 UDP | 本地真实 UDP |
| WebSocket UDP fallback | 标记 `reliable_tunnel` | 不适用 |
| TCP listener | 仅 Gateway 远程监听 | 宿主能力声明 |
| UDP broadcast / multicast | 不保证本地语义 | 宿主能力声明 |

### serverPlacement [服务器 SDK 部署位置契约]

`@openfsn/ofsl-network-server` 创建 listener/server 时 MUST 提供 `placement=local|gateway|auto`。

| placement | 规范语义 | Standard Web | 失败语义 |
|---|---|---|---|
| `local` | 当前宿主监听 | MUST 返回 `OFSN_ERR_NOT_SUPPORTED (-5)` | 不得自动改 Gateway |
| `gateway` | 授权远端 Gateway | MAY 用 WebTransport / WebSocket | 失败须结构化返回 |
| `auto` | 调用方授权 Runtime 固定顺序选择 | Gateway 可用时选 `gateway` | 无合法 Provider 时 fail-fast |

结果和诊断 MUST 暴露 `requestedPlacement`、`actualPlacement`、`provider` 与 `endpoint`；Gateway listener MUST 标记为远端资源。

### nativeProviderStack [Native Provider 实现栈]

| 库 | 职责 | 公开边界 |
|---|---|---|
| libuv | TCP、UDP、DNS、event loop | Provider 内部 |
| libcurl | HTTP(S)、WebSocket client、transfer | 扩展 SDK；不提供 listener |
| CivetWeb | 本地 HTTP(S) / WebSocket server | 仅 server SDK `local` placement |
| Mbed TLS | network 私有 TLS / 证书 | 不新增 `network -> crypto` |

Provider MAY 共享内部 event loop；各契约单元的 resource、C ABI 与 WASM MUST 隔离，并服从同一状态、生命周期、错误和权限语义。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 生成 SDK + OFSL-owned Provider + Gateway | 是 | 消费者透明；平台边界集中；可统一测试 | Runtime 和 Gateway 实施成本较高 | 唯一同时满足用户价值与 P4/P7 的方案 |
| 只生成 SDK 接口，用户实现 adapter | 否 | OFSL 工作量最低 | 把平台复杂度转嫁给消费者 | 与 OFSL 定位冲突 |
| 每种语言 SDK 独立补功能 | 否 | 单端开发直观 | 实现分叉、行为漂移、无法统一审计 | 违反 P4/P7 |
| Web 永久 unsupported | 否 | 架构最简单 | 无法满足 Web TCP / UDP 目标 | 产品能力不完整 |
| 所有平台强制 Gateway | 否 | 运行模式统一 | Native 多一次网络跳转并增加服务依赖 | 不应牺牲可直接使用的本地能力 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- 消费者使用同一套 SDK API 与初始化方式，不再维护平台分支。
- Native 可复用开源网络库，Web 可由 Gateway 补齐缺失能力。
- Provider、资源、错误和权限可以在统一 matrix 中验证。
- 新平台只增加 OFSL-owned Provider，不修改业务调用代码。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- Gateway 增加部署、运营、延迟和可用性成本。
- 任意目标代理可能形成 SSRF、端口扫描和内网访问风险。
- WebSocket 隧道无法保持 UDP 的丢包、乱序和低队头阻塞语义。
- Provider 自动解析若无固定契约，可能产生难以诊断的隐式降级。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- Gateway MUST 独立鉴权并实施目标地址 / 端口 allowlist、DNS 结果复核、私网与云元数据地址阻断、配额、审计和速率限制。
- WebTransport datagram 作为 UDP Gateway 首选；WebSocket fallback 必须公开 `reliable_tunnel` 模式。
- Runtime MUST 暴露实际 provider mode 与 capability snapshot，并提供结构化诊断。
- Gateway 故障、配置缺失和权限拒绝必须 fail-fast，不允许无限重试或静默切换语义。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/sdk-consumer-platform-transparent: 已启用 SDK target 必须自动绑定 OFSL-owned Provider，消费者不得被要求编写 Web / Native 平台分支或底层 adapter; bind=feature/unified-sdk-provider
- policy/sdk-no-platform-reimplementation: 生成 SDK 只能包装契约与 Provider 调度，不得各语言重写 TCP / UDP 核心语义; bind=feature/unified-sdk-provider
- policy/provider-owned-by-runtime-pal: 平台差异只能落在 Runtime / PAL Provider，Provider handle 不得暴露到 IDL 或跨 wasm 实例传递; bind=feature/runtime-provider-surface
- policy/web-gateway-required-for-standard-web-raw-network: Standard Web 的任意目标 TCP / UDP 必须经受控 Gateway，WebSocket / WebTransport 不得被文档描述为浏览器 raw socket; bind=feature/web-gateway-provider
- policy/provider-resolution-deterministic: 默认 auto provider 解析必须按本文固定顺序执行并可由测试断言，禁止基于异常文本或隐式重试推断意图; bind=feature/runtime-provider-surface
- policy/provider-mode-observable: SDK 必须可查询实际 provider mode 与 capability snapshot，自动补齐不等于隐藏语义差异; bind=feature/capability-contract
- policy/gateway-zero-trust: Gateway 不信任客户端权限结论，必须重新鉴权并执行目标 allowlist、地址复核、配额、审计和速率限制; bind=feature/web-gateway-provider
- policy/native-provider-stack: Native network Provider 必须按 libuv/libcurl/CivetWeb/Mbed TLS 的冻结职责实现，第三方类型不得进入契约或 SDK 公共面; bind=feature/native-provider-stack
- policy/network-family-public-api: 同一 SDK 模块由 RFC-0008 契约单元清单生成后，各语言、各平台公共 API 必须一致；平台缺失只能由 Provider 或稳定 unsupported 处理; bind=feature/unified-sdk-provider
- policy/server-sdk-placement: `@openfsn/ofsl-network-server` MUST 使用显式 `local|gateway|auto` placement；Standard Web 的 `local` 稳定返回 unsupported，`gateway` 与显式 `auto` 可建立远端 listener，成功结果必须暴露实际 placement/provider/endpoint，禁止静默换位; bind=feature/native-provider-stack,feature/web-gateway-provider

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

**accepted**（2026-07-15）；owner 已确认“统一 SDK、平台缺失能力由 OFSL SDK 扩展处理、Standard Web 可使用 WebSocket / WebTransport / Gateway”。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

先完成 `network` 能力族受管计划、契约单元 manifest、Provider 契约和 Gateway 安全边界，再进入 DSL / Core / Generator / Runtime 实现；accepted 不代表实现已经交付。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

架构方向与 Native Provider 栈已批准；`network` 契约单元当前仍未在 `modules.json` 启用，SDK module manifest、Provider、Gateway、生成 SDK 接线和 matrix 均待实施。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-09-02 | 纠正不存在的OFSN_ERR_UNSUPPORTED符号，宿主不支持统一使用OFSN_ERR_NOT_SUPPORTED(-5)，决策语义不变。
- 1.2 | 2026-07-15 | 将本地服务器概念收敛为统一 server SDK，定义显式 `local|gateway|auto` placement、Standard Web 语义和实际位置诊断。
- 1.1 | 2026-07-15 | 对齐 RFC-0008 多契约单元 SDK 模型；恢复 libuv/libcurl/CivetWeb/Mbed TLS Native 栈，并将 server 固定为独立 SDK。
- 1.0 | 2026-07-15 | owner 确认统一 SDK 平台透明方向；批准 Runtime / PAL Provider 公共扩展面与 Standard Web Gateway 路径。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/unified-sdk-provider: pending: 启用 target 的生成 SDK 自动绑定 OFSL-owned 平台 Provider; type=code; files=generator/templates/,ofsl/registry/; tests=tests/executable-contracts/
- feature/runtime-provider-surface: pending: Runtime / PAL Provider 注册、解析、能力与诊断契约; type=code; files=packages/ofsl-runtime/,cpp/pal/; tests=tests/executable-contracts/
- feature/web-gateway-provider: pending: Standard Web 的 WebTransport / WebSocket Gateway Provider 与受控代理; type=code; files=packages/ofsl-runtime/,packages/ofsl-network-gateway/; tests=tests/modules/network/
- feature/capability-contract: pending: 暴露 provider mode 与 capability snapshot; type=code; files=ofsl/dsl/modules/network_capability/network_capability.ofsl.ts; tests=tests/modules/network/
- feature/native-provider-stack: pending: 实现 libuv/libcurl/CivetWeb/Mbed TLS Provider 栈及独立 server SDK 的 local placement; type=code; files=cpp/pal/,cpp/core/network/,ofsl/registry/; tests=tests/modules/network/

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc-0007-provider-stack-docs: blocked: 多契约单元公共 API、Native Provider 栈与 server placement 已通过结构检查和独立架构复核；正式 AIAudit 被受保护配置既有改动阻塞，ci:fast 被既有 stale IR/IDL 阻塞; covers=policy/native-provider-stack,policy/network-family-public-api,policy/server-sdk-placement; reviewed=Codex; datetime=2026-07-15T12:49:35+08:00
- test/rfc-0007-server-placement-owner-direction: pass: owner 批准服务器 SDK 使用 WebSocket/WebTransport/Gateway 补齐 Standard Web，并要求统一 API 吸收平台差异; covers=policy/network-family-public-api,policy/server-sdk-placement,policy/web-gateway-required-for-standard-web-raw-network; reviewed=owner; datetime=2026-07-15T12:16:34+08:00
- test/rfc-0007-doc-gate: pass: DecisionV1、相关 SPEC、network 计划与根状态已通过 12 文件定向 AIAudit，阻断项为 0；实现验收不在本记录范围; covers=policy/sdk-no-platform-reimplementation,policy/provider-owned-by-runtime-pal,policy/provider-resolution-deterministic,policy/provider-mode-observable,policy/gateway-zero-trust; reviewed=Codex; datetime=2026-07-15T10:46:19+08:00
- test/rfc-0007-owner-decision: pass: owner 明确确认消费者只使用统一 SDK，平台缺失能力由 OFSL 平台扩展自动处理，Web 可使用 WebSocket / WebTransport / Gateway; covers=policy/sdk-consumer-platform-transparent,policy/web-gateway-required-for-standard-web-raw-network; reviewed=owner; datetime=2026-07-15T10:24:04+08:00
