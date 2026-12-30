---
id: ofsl-rfc-0026-miniapp-identity-capability-isolation
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: accepted
module: _cross-module
version: "1.0.3"
datetime: "2026-09-28T08:28:24+08:00"
---

# title [小程序 OFSL 身份与 capability 隔离边界]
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

[RFC-0025 同步文件 I/O 与 SHA-256 增量资源合同](./RFC-0025-sync-filesystem-sha256-resource.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

定义小程序通过 OFSL 使用敏感文件能力时的身份认证、capability 签发、句柄归属、逐次 I/O 授权和宿主隔离边界，使 OFSL 不仅提供跨平台统一接口，也成为小程序受控操作与安全隔离的基础设施。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

G0-5 的威胁模型已裁定：同一 Windows 用户身份下的其他进程一律按不可信攻击者处理，只有经可信 OFSL Runtime 验证的同一 OFSL 身份/capability 才可访问其授权资源。现有 Runtime / PAL、ofsn_context_t 与 filesystem C ABI/Core 尚未形成此安全边界：调用者可提供权限 JSON，句柄未绑定 OFSL 身份，若干 handle I/O 未按当前 context 重验，Provider 仍依赖宿主进程的普通文件权限。RFC-0025 的同步文件 I/O / SHA-256 资源合同不能替代身份与 OS 隔离。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL Runtime / PAL、filesystem C API / Core / Provider、TS / WASM Runtime、小程序宿主与沙箱、OFSC filesystem 消费链的设计者、实现者和验收者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本 RFC 仅提出 Runtime-issued identity/capability、filesystem handle ownership、每次 I/O 重验与 Native / Browser 隔离边界；不实现产品源码、不定义小程序业务授权 UI、不提供通用操作系统沙箱、不把 PID、路径、同 SID 或 guest 自报身份当作可信凭据。权限声明唯一真源仍是 TS DSL；Core 只执行由受信任 Runtime/Broker 注入的已验证授权结果，不另建权限语义真源。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

以下边界在 RFC 被接受、依赖与测试闭合前，不得视为已实现或 GO。

1. **权限声明唯一真源**：敏感操作所需权限 MUST 仅声明在 OFSL TS DSL 的 attributes.requires，并由 IR / IDL 与生成面传递；Core、SDK、Provider 或小程序配置不得重复定义权限语义。
2. **可信签发**：只有受信任宿主 Runtime / Native Broker 可在认证小程序身份并评估宿主策略后签发 OFSL identity/capability。Guest、小程序代码、普通 C API 调用者和 WASM guest MUST NOT 自行生成、签名、扩权或改写 capability。Guest 提供的权限、身份、路径、进程和 context 均不可信；签名密钥不得进入 guest 或小程序包。
3. **身份边界**：授权主体是可信 issuer 绑定的 OFSL identity，不是 SID、PID、路径、包名、自报 appId 或同进程关系。同一 Windows SID 下的其他进程均不可信；仅有效且 owner 匹配的 OFSL identity/capability 可获授权。身份轮换须使旧 capability 与 handle 失效。
4. **handle 归属与逐次授权**：每个 filesystem handle MUST 绑定 owner、issuer/generation、资源、scope 与 expiry/revocation。open、read、write、seek、metadata、flush 等每次 I/O MUST 校验调用者、owner、DSL 权限、资源 scope、有效期、撤销状态及 generation。不同 owner 的 close 必须拒绝；同 owner 的 capability 失效后仅可 cleanup-only close，且不得 flush、提交或产生新副作用。其他失败必须 fail closed，不能退化为 ambient 权限。
5. **Windows Native 隔离**：Native guest MUST 运行于不同 OS 安全主体（如每个小程序/身份独立 AppContainer 或等价受限 token / 沙箱）；受保护目录 ACL 只授权可信 Broker/服务主体，guest 不得直接获得目录或文件 ACL 权限。Broker 独占敏感文件访问及真实 OS handle，guest 只能通过受认证 IPC 请求操作，Broker 对每次请求校验 capability 和 owner。OS / Broker 必须拒绝同 SID 进程及 guest 直接访问、替换/链接文件、伪造 IPC 或复制 Broker handle。普通同进程库、PID 校验或路径比较不构成此隔离。
6. **Browser / WASM 隔离**：可信宿主 Runtime 签发受限 capability；guest 不得接触签名秘密、宿主路径、原生 handle 或 Broker 管理的 OPFS 对象。Worker 仅是执行/消息边界，不单独构成对同源恶意脚本的安全边界；每条消息按 owner/capability 校验。不可信小程序 MUST 使用不同 origin 或等效强隔离的 storage partition / broker namespace；不得以同源不同 Worker 推断 OPFS 隔离。Broker 管理的数据必须位于 guest 原生 OPFS API 无法直接访问的隔离域，原生 OPFS 绕过尝试必须失败；所有访问由可信宿主 Broker 按 identity 与 scope 仲裁。
7. **ABI 兼容**：已发布 C ABI / ofsn_context_t 的布局、符号与“调用方 scope 容器”语义保持不变；旧 context 不得静默升级为可信 identity/capability。新 API 显式版本化并 add-only。可信宿主必须把不可信 guest 的敏感操作路由到新入口；不合规的旧 guest 路径由宿主拒绝，不改变旧 ABI 语义且不得 silent fallback。RFC-0028 仅适用于未发布候选，不改变本条或安全 NO-GO。
8. **RFC-0025 依赖**：RFC-0025 的生产 Native filesystem Provider、真实 handle I/O 与相关 OFSC 6.3 GO，必须等待本 RFC 被接受并通过 Windows / Browser 安全验收。RFC-0025 的 I/O / SHA-256 数据合同不构成身份授权或隔离。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| TS DSL 声明 + 可信 Runtime 签发 + handle owner / 每次 I/O 校验 + OS / Broker 强制隔离 | 是 | 权限声明单一；应用身份、资源授权和操作执行形成可审计闭环；可映射到 Native 与 Browser | 需要 Runtime、PAL、Broker、SDK / C ABI 协同实现，兼容和部署复杂 | 同时满足跨平台接口与同 SID 不可信的真实隔离要求，是本 RFC 提议路径 |
| 由小程序或 guest 自行构造 context / 签名 capability | 否 | 接口简单、无需宿主签发链 | guest 可自授权限、重放或伪造 owner；签名密钥暴露即全局失守 | 与零信任和 G0-5 决策冲突 |
| 仅按 Windows SID / PID / 路径信任进程，继续使用普通文件 API | 否 | 可复用现有同用户部署和文件 API | 同 SID 进程权限相同；PID / 路径不是稳定授权凭据；普通库无法抵御同 SID 恶意进程 | 无法实现用户要求的进程隔离，不得用于生产安全声明 |
| 只在 Core 或 SDK 增加权限判断，不设 OS sandbox / Broker | 否 | 单元测试和移植较容易 | 可被绕过库直接访问文件，ambient token 仍授权同 SID；handle 可脱离 context 使用 | 不是强制安全边界，不能作为小程序隔离方案 |
| 每个小程序独立 OS 主体 + Native Broker；Browser 使用隔离 origin / partition 与可信 Worker Broker | 是 | OS / origin 为直接访问建立强边界，Broker 可执行逐次 capability 校验 | 需要平台专属宿主部署和跨平台一致性测试 | 这是采纳的宿主落地机制；平台实现不同但 Core 权限声明不分叉 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

形成从 TS DSL 权限声明、可信身份/capability 签发、handle 所有权、逐次授权到 OS / origin 强制隔离的单一可信链；明确同 SID 恶意进程的威胁模型；为小程序安全操作与 OFSC 文件能力提供可验证前置条件。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

当前 Runtime / PAL、C ABI、SDK、WASM 与 Provider 尚需新增或调整身份承载和校验路径；Windows 需要 Broker、独立 OS 主体及 IPC；Browser 需要 origin / storage partition 规划；ABI 兼容、旧调用限制、跨平台测试和运维复杂度增加。若只落地库内检查而未形成 OS / origin 强制边界，会造成虚假安全声明。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

采用 add-only / 显式版本化 ABI 扩展；把 issuer 私钥与敏感 OS handle 限定在可信宿主 / Broker；guest 入口 fail closed；旧兼容路径仅按其真实保证降级，不继承生产敏感权限；先以独立 threat-model 与攻击测试验收 Native 和 Browser，再允许 RFC-0025 生产 Provider 与消费端 GO；文档、测试和版本状态必须区分 proposed、实现、验收与发布。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/dsl-permission-source: 敏感操作权限 MUST 仅由 TS DSL attributes.requires 声明，下游不得重复定义权限策略；bind=feature/miniapp-capability
- policy/trusted-issuer-only: 仅可信 Runtime/Broker 可签发 identity/capability，guest 输入 MUST NOT 自行创建或扩展权限；bind=feature/miniapp-capability
- policy/handle-owner-binding: 每个 filesystem handle MUST 绑定 owner、issuer generation、resource 和 scope；每次操作重新校验 owner、permission、expiry 和 revocation；不同 owner 的 close 拒绝，已失效的同 owner 仅可 cleanup-only close；bind=feature/filesystem-handle-owner,feature/per-io-auth
- policy/same-sid-untrusted: 共享 Windows SID 的其他进程均不可信，除非持有 owner 匹配的 OFSL capability；不得仅凭 SID/PID/path 授权；bind=feature/windows-isolation
- policy/windows-broker: Native guest MUST 使用独立受限 OS 主体；受保护目录 ACL 仅授权 Broker/服务主体，guest 只能经受认证 IPC 访问；bind=feature/windows-isolation
- policy/browser-origin: Worker 本身不构成同源隔离边界；不可信应用 MUST 使用隔离 origin/partition/namespace，guest 原生 OPFS API 不得直达 Broker 数据；bind=feature/browser-isolation
- policy/abi-add-only: 保持旧 ABI 布局、符号及 scope 容器语义不变；新增 identity API 须版本化且 add-only，宿主路由排除不可信 guest 使用旧入口获取敏感权限；bind=feature/abi-compat
- policy/unpublished-candidate-reconciliation: RFC-0028 仅可删除经发布/采用对账确认为未发布候选的权限双符号；历史 evidence 保持原字节，且 canonical ABI 验收不得代替本 RFC 的安全实现与攻击验收; bind=feature/abi-compat,feature/miniapp-capability
- policy/rfc0025-gate: RFC-0025 生产 Provider 及依赖 GO MUST 等 RFC-0026 被接受并通过安全验收；bind=feature/rfc0025-dependency
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

合同已接受：status=accepted；实现和验收尚未完成。当前安全状态仍为 NO-GO，不得据此宣称 OFSL 已隔离同 SID 进程或已为小程序提供生产级安全边界。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按已接受边界同步 Runtime/PAL SSOT，先实现可信 issuer/capability 与 owner/per-I/O 规则，再完成 Windows Broker/sandbox 和 Browser origin/OPFS 攻击验收。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

OpenFSN 于 `2026-09-25T04:29:07.867Z` 正式接受本 RFC；批准只解锁实施。2026-09-28 的 RFC-0028 对账仅确认未发布候选的 canonical ABI 可无兼容切换，不改写本 RFC 的 accepted 历史或安全 NO-GO。下列测试仍未运行：

| 攻击向量 | 验收断言 | 当前状态 |
|---|---|---|
| Guest 伪造权限 JSON、自签/扩签 capability，或调用 C API / TS / WASM context 创建入口 | 无可信 issuer 一律拒绝；guest 不能获声明外权限 | 未实现/未运行 |
| 另一 OFSL identity 使用他人 handle；替换 context 或复用旧 generation | owner/identity/generation 不符时所有 handle I/O 拒绝且不泄漏 | 未实现/未运行 |
| 过期、撤销、重放 capability，或缩权后继续使用旧 handle | 每次操作重验 scope / expiry / revocation，旧凭据失效 | 未实现/未运行 |
| capability 过期/撤销后由同 owner close；不同 owner 尝试 close | 同 owner 仅 cleanup-only close 且无 flush/提交副作用；不同 owner 拒绝 | 未实现/未运行 |

### hostIsolationStatus [宿主隔离状态]

| 攻击向量 | 验收断言 | 当前状态 |
|---|---|---|
| 同 SID 第二进程绕过 OFSL 直接访问受保护目录 | 真实 OS ACL / AppContainer 拒绝直接读取/修改 | 未实现/未运行 |
| 同 SID 伪造 Broker IPC、重放请求或复制 OS handle | 未授权 IPC / handle duplication 均拒绝 | 未实现/未运行 |
| junction / symlink / hard-link / reparse point 或并发替换越界 | 越界和竞态 fail closed | 未实现/未运行 |
| guest 通过脚本、Worker、OPFS 名称或原生 OPFS API 绕过 Broker 访问他人数据 | 独立 origin/强隔离 partition 后跨身份拒绝，Broker 数据对 guest 原生 OPFS 不可达 | 未实现/未运行 |
| 旧 ABI consumer 调用旧 context API | ABI 兼容；旧 context 不获敏感权限；新 API add-only | 未实现/未运行 |

**准入条件**：Windows 需当前源码，在独立受限主体/第二进程下证明 OS 拒绝同 SID 直接访问，并证明 Broker 每次 IPC/handle I/O 重验 owner、scope、expiry、revocation。Browser 需真实 origin/Worker/OPFS 跨应用拒绝证据，不接受 mock。两宿主共享 DSL 声明/拒绝语义；ABI/IDL baseline 与旧 consumer 回归通过后方可解除 NO-GO。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

| 版本 | 日期 | 状态 | 说明 |
|---|---|---|---|
| 1.0.3 | 2026-09-28 | accepted | 增加 RFC-0028 未发布候选对账边界；已发布 ABI add-only 与 identity/capability 安全门保持不变。 |
| 1.0.2 | 2026-09-25 | accepted | OpenFSN 接受 v1.0.1 全部安全边界；实现、攻击验收与生产安全声明仍为 NO-GO。 |
| 1.0.1 | 2026-09-25 | proposed | 消除 Core 权限真源、Windows ACL、旧 ABI 路由三处歧义，并补充失效 handle 的 cleanup-only close 与原生 OPFS 绕过验收。 |
| 1.0.0 | 2026-09-25 | proposed | 首次提出小程序 OFSL identity/capability、Native Broker 与 Browser origin / OPFS 隔离边界；实现和攻击验收均未开始。 |
