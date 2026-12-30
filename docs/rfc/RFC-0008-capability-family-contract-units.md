---
id: ofsl-rfc-rfc-0008-capability-family-contract-units
type: doc.decision
protocol: aiep@1.0
template: DecisionV1
status: accepted
module: root
version: "1.1"
datetime: "2026-07-15T12:49:35+08:00"
---

# title [RFC-0008 能力家族、契约单元与独立扩展 SDK]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

本 RFC 将领域能力、SDK 模块与 Compiler 契约单元解耦：一个领域能力家族 MAY 包含多个独立 SDK 模块；每个 SDK 模块 MAY 通过显式 manifest 组织多个 `.ofsl.ts` 契约单元，Generator 从这些单元确定性生成各语言、各平台相同的 SDK 公共面，消费者不得编写平台判断或 adapter。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 节 | 内容摘要 |
|---|---|
| `parent` | 上级治理文档 |
| `overview` | 巨型领域模块问题、范围与 RFC 触发项 |
| `decision` | 能力家族、契约单元、独立 SDK 与依赖边界 |
| `alternatives` | 巨型文件、多文件合并和能力拆分方案比较 |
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

现有 H1 把领域模块、SDK 包、IDL module 和 WASM 实例统称为“模块”，容易把 HTTP、WebSocket、TCP / UDP 与服务器能力全部塞进一个巨型 `.ofsl.ts`。本文定义三级模型：能力家族、SDK 模块、契约单元；一个 SDK 可由多个契约单元生成，但每个单元仍有唯一权威入口。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

owner 明确要求“一套契约生成各语言、各平台 SDK”的原则不变，但领域功能过多时不得强迫一个文件承载全部 API；核心基础 API 与扩展 API 必须区分，服务器能力应作为独立 SDK。`network` 是首个采用本规则的能力家族。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 架构、Compiler / Generator、模块 registry、SDK、WASM / Native、package 和 matrix 维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

| 项 | 是否在范围内 | 说明 |
|---|---|---|
| 领域能力家族 | 是 | 用于组织多个相关契约单元和 SDK |
| SDK contract manifest | 是 | 显式列出该 SDK 包含的契约单元，顺序和依赖可重复 |
| 独立契约单元 | 是 | 每单元一个 `.ofsl.ts`、一个 service、一个 idlModule |
| 独立扩展 SDK | 是 | 每个扩展 SDK 模块独立生成和安装，核心包不强制携带扩展 |
| 多文件隐式合并同一 IDL module | 否 | 一个 SDK 可含多单元，但不得 partial merge 成同一 IDL |
| 跨单元 resource | 否 | 资源仍绑定所属 module / WASM 实例 |
| 手写扩展 SDK | 否 | 所有公开面仍由 Generator 产出 |

| RFC 触发项 | 是否命中 | 说明 |
|---|---|---|
| `new_module` | **是** | 批准 `network_capability`、`network_dns`、`network_tcp`、`network_udp`、`network_http`、`network_websocket`、`network_server` 七个契约单元进入 network 家族 |
| `module_dependency` | **是** | 批准扩展 SDK 对 `network` 核心 SDK 的值类型 / 初始化依赖，不批准 C ABI 直连 |
| `cross_module_resource` | 否 | resource、句柄和 WASM pointer 不得跨契约单元 |
| `coverage_threshold` | 否 | 不调整覆盖率门槛 |
| `idl_schema_major` | 否 | 首次建立新 module，既有 IDL 不破坏 |
| `abi_breaking` | 否 | 新契约单元独立 ABI，既有 ABI 不修改 |
| `global_error_code` | 否 | 复用现有错误注册机制 |
| `runtime_pal_public_surface` | 否 | network Provider 公共面由 RFC-0007 批准 |

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

**核心结论**：H1 的唯一书写面约束作用于“独立契约单元”，不再把整个领域或 SDK 模块限制为一个文件；SDK module manifest 可组合多个生成单元，但不得隐式合并 AST / IR / IDL。

| 决策 | 论证 | 拒绝的替代方案 |
|---|---|---|
| 区分能力家族、SDK 模块与契约单元 | 家族负责归类，SDK 模块负责安装面，契约单元负责 ABI / WASM 隔离 | 把三种含义继续混称为模块 |
| SDK module manifest 显式组合单元 | 一个 SDK 可安全拆成多个文件，Generator 顺序和输入可审计 | 依赖 glob 或目录顺序自动拼装 |
| 每契约单元一个 `.ofsl.ts` 和一个 service | 保持 Compiler、IDL、C ABI 与 Generator 确定性 | 多文件 partial service 合并成一个 module |
| 核心与扩展 SDK 独立发布 | 使用者只安装需要的能力，服务器依赖不会污染客户端 | 一个全量 SDK 默认携带所有能力 |
| 同一契约单元跨平台 API 相同 | OFSL 吸收平台差异，消费者零 adapter | Web / Native 使用不同契约或不同 SDK API |
| 扩展只在 SDK 层依赖核心值语义 | 保持组合能力且不产生跨 WASM 句柄 | 扩展 Core 直接调用核心 C ABI 或传 resource |
| 服务器是独立 SDK | server 依赖、权限、攻击面和生命周期显著不同 | 将 listener/server 混入基础客户端 SDK |
| 服务器位置属于统一契约 | `local`、`gateway`、显式 `auto` 使用同一公共 API，但实际资源位置必须可观察 | 为 Web 另造 API，或静默把本地监听换成远端监听 |

### networkFamily [network 首批契约单元]

| SDK 模块 / 公共包 | 首批契约单元 | 能力边界 |
|---|---|---|
| core / `@openfsn/ofsl-network` | `network_capability`、`network_dns`、`network_tcp`、`network_udp` | Provider 诊断、地址 / DNS、TCP client、UDP 基础 endpoint |
| HTTP / `@openfsn/ofsl-network-http` | `network_http` | HTTP(S) client、传输、代理、重定向、cookies、压缩、multipart、HTTP/2 |
| WebSocket / `@openfsn/ofsl-network-websocket` | `network_websocket` | WS / WSS client、帧、ping / pong、close 与背压 |
| server / `@openfsn/ofsl-network-server` | `network_server` | placement-aware TCP listener、HTTP(S) / WebSocket server 与 session；Standard Web 的 `local` 返回 unsupported，`gateway` / 显式 `auto` 可使用远端 Gateway |

每个 SDK module manifest MUST 列出 package id、family、role、契约单元 id 和固定顺序；Generator 只组合已生成门面，不合并不同单元的 resource 空间。`@openfsn/ofsl-network-gateway` 是 Provider 基础设施包，不是公开契约单元，不得承载业务协议。

`network_server` 的公共契约 MUST 要求调用方显式选择 `placement=local|gateway|auto`。`auto` 是对确定性位置解析的显式授权，不是 SDK 的默认猜测；成功结果 MUST 返回 `requestedPlacement`、`actualPlacement`、`provider` 与 `endpoint`，任何平台都不得静默改变 listener 的资源位置语义。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 能力家族 + SDK manifest + 契约单元 | 是 | 一个 SDK 可拆多文件，ABI、依赖和测试边界清晰 | registry / manifest 增加 | 可扩展且保持生成确定性 |
| 整个领域一个巨型 `.ofsl.ts` | 否 | 工具链无需变化 | 文件持续膨胀，客户端被迫携带服务器能力 | 不满足 owner 要求 |
| 多 `.ofsl.ts` 隐式合并同一 module | 否 | 表面减少单文件体量 | 合并顺序、符号冲突和版本语义复杂 | 破坏 fail-fast 与可重复生成 |
| 手写扩展 SDK | 否 | 单端实现快 | 跨语言漂移并违反 P7 | 不符合 OFSL 价值 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- 契约文件按职责保持可审查，扩展能力不会扩大核心 SDK 的依赖和攻击面。
- 各语言、各平台仍由同一契约单元生成相同公共 API。
- server、HTTP、WebSocket 可独立打包、测试和发布。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- module registry、SDK module manifest、SDK target registry、matrix 和 package gate 需要支持能力家族元数据。
- 扩展 SDK 可能错误地传递核心 resource 或建立 Core 间直接依赖。
- 公共值类型若各单元独立演进，可能出现命名和字段漂移。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- registry / manifest 增加 `family`、`role=core|extension`、`contractUnits` 与 package metadata，并由 executable contract 闭合。
- matrix 加入禁止跨单元 resource / C ABI 依赖的静态检查。
- 公共值语义由 family SPEC 固定，扩展 SDK 只做值复制 / 归一；任何共享 IDL import 机制必须另行 RFC。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/family-multi-sdk-modules: 一个领域能力家族 MAY 登记多个独立 SDK 模块，不得强迫整个领域共用一个 package 或 `.ofsl.ts`; bind=feature/capability-family-model,feature/network-family-contracts
- policy/sdk-module-explicit-contract-units: 一个 SDK 模块 MAY 由 manifest 显式组合多个契约单元，manifest 顺序固定，禁止 glob、目录顺序或 partial class 隐式聚合; bind=feature/capability-family-model,feature/toolchain-family-metadata
- policy/contract-unit-single-source: 每个契约单元 MUST 只有一个 `.ofsl.ts`、一个 default abstract service、一个 module id 和一套生成产物，多文件合并同一 module 必须 fail-fast; bind=feature/capability-family-model,feature/toolchain-family-metadata
- policy/extension-independent-sdk: 扩展 SDK 模块 MUST 生成独立 package，服务器能力不得进入 `@openfsn/ofsl-network` 核心包; bind=feature/network-family-contracts
- policy/server-placement-explicit: `network_server` MUST 使用显式 `local|gateway|auto` placement 并暴露实际 placement/provider/endpoint；Standard Web 仅对 `local` 稳定返回 unsupported，禁止静默换位; bind=feature/network-family-contracts
- policy/platform-api-uniform-per-unit: 每个契约单元在各语言、各平台 MUST 保持相同公共 API，平台差异只能由 OFSL-owned Provider 处理; bind=feature/network-family-contracts
- policy/no-cross-unit-resource: 契约单元之间 MUST NOT 传 resource、WASM pointer 或直接调用对方 C ABI，只允许 SDK 层值传递; bind=feature/network-family-contracts,feature/toolchain-family-metadata
- policy/value-only-extension-dependency: `network_http`、`network_websocket`、`network_server` 对 `network` 的依赖 MUST 限于 SDK 初始化和值语义，不得形成 Core / C ABI 依赖边; bind=feature/network-family-contracts

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

**accepted**（2026-07-15）；owner 已确认单一生成 API 原则不变，同时要求领域能力不得被限制为一个巨型 `.ofsl.ts`，并指定服务器为独立 SDK、Standard Web 通过显式 Gateway placement 补齐。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

先同步 H1、DSL / Modules / SDK SPEC 和 network 计划，再实施 registry family metadata、四个 SDK module manifest 与七个 network 契约单元；accepted 不代表代码已经交付。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

架构方向已批准；当前 checkout 尚无 family metadata、network 契约单元、SDK package、Provider 或 matrix 实现。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1 | 2026-07-15 | 定义 server SDK 的显式 `local|gateway|auto` placement；Standard Web 仅对 `local` 返回 unsupported。
- 1.0 | 2026-07-15 | owner 批准能力家族、多契约单元、独立扩展 SDK 与 network server 独立交付边界。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/capability-family-model: done: 定义能力家族、SDK 模块与独立契约单元的三级模型; type=doc; files=docs/rfc/RFC-0008-capability-family-contract-units.md,docs/architecture/OFSL-Architecture.md; tests=docs/rfc/RFC-0008-capability-family-contract-units.md
- feature/network-family-contracts: pending: 建立 network 四个 SDK 模块、七个契约单元与独立交付面; type=code; files=ofsl/dsl/modules/network_capability/,ofsl/dsl/modules/network_dns/,ofsl/dsl/modules/network_tcp/,ofsl/dsl/modules/network_udp/,ofsl/dsl/modules/network_http/,ofsl/dsl/modules/network_websocket/,ofsl/dsl/modules/network_server/; tests=tests/modules/network/
- feature/toolchain-family-metadata: pending: registry、Generator、matrix 与 package gate 支持 family / role 元数据; type=config; files=ofsl/registry/modules.json,generator/,scripts/; tests=tests/executable-contracts/

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc-0008-doc-gate: blocked: RFC、H1、相关 SPEC、network 计划与根状态已通过结构检查和独立架构复核；正式 AIAudit 被受保护配置既有改动阻塞，ci:fast 被既有 stale IR/IDL 阻塞; covers=policy/contract-unit-single-source,policy/sdk-module-explicit-contract-units,policy/no-cross-unit-resource,policy/value-only-extension-dependency,policy/server-placement-explicit; reviewed=Codex; datetime=2026-07-15T12:49:35+08:00
- test/rfc-0008-server-placement-owner-direction: pass: owner 批准服务器 SDK 在 Web 通过 WebSocket/WebTransport/Gateway 实现平台缺失能力，并坚持消费者零平台判断; covers=policy/extension-independent-sdk,policy/platform-api-uniform-per-unit,policy/server-placement-explicit; reviewed=owner; datetime=2026-07-15T12:16:34+08:00
- test/rfc-0008-owner-decision: pass: owner 确认跨语言跨平台 API 原则不变、一个 SDK 可拆多个契约文件、服务器独立 SDK; covers=policy/family-multi-sdk-modules,policy/sdk-module-explicit-contract-units,policy/extension-independent-sdk,policy/platform-api-uniform-per-unit; reviewed=owner; datetime=2026-07-15T11:11:53+08:00
