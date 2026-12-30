---
id: ofsl-rfc-0048-miniapp-desktop-host-secretstore-profile
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: _cross-module
version: "1.0.0"
datetime: "2026-12-21T12:30:00+08:00"
rfc: "0048"
title: miniapp-desktop-host-secretstore-profile
created: "2026-12-12"
owners: OpenFSN
approvers: "OFSL-maintainer"
triggers: 同一系统账号下小程序逐实例受限进程、OFSL统一授权及系统凭据库可信访问边界
related_prs: none
supersedes: none
superseded_by: none
---

# title [RFC-0048 桌面小程序同一登录账号下逐实例独立受限进程、系统凭据库可信代理、单一跨平台 SDK 与 OFSL 统一授权隔离边界补充决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

本提案补足 RFC-0026 的桌面宿主落地映射：同一系统登录账号下每个运行中的小程序使用独立受限进程，系统凭据库只由可信宿主通过授权路径代理；不要求新建 OS 账号，也不宣称能阻断任意同用户桌面程序。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 本提案继承的已接受小程序隔离决策 |
| `overview` | 背景、目的与适用范围 |
| `decision` | 桌面进程、可信宿主、Runtime 与 SecretStore 合同 |
| `alternatives` | 受限进程、共享进程、额外 OS 账号及浏览器路径比较 |
| `consequences` | 正面结果、风险与缓解 |
| `riskClass` | 本决策的安全风险等级 |
| `affectedUsers` | 受影响用户、维护者与下游系统 |
| `aiImpact` | 对 AI 模型、数据、安全与合规的影响 |
| `structuredRules` | 可检查的强制约束 |
| `acceptanceRecords` | 审批及真实平台验收状态 |
| `featureList` | 本提案影响的交付项 |
| `references` | 已核验的项目权威来源 |
| `appendix` | 宿主与 OFSL 的责任分界及准入条件 |
| `currentStatus` | 当前提案状态与目标 |
| `versionHistory` | 版本历史 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[RFC-0026 小程序 OFSL 身份与 capability 隔离边界](./RFC-0026-miniapp-ofsl-identity-capability-isolation.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

把已接受的 RFC-0026 安全合同映射到桌面小程序运行条件，明确同一 OpenFSN 登录账号和同一 OS 用户下逐小程序实例运行独立受限进程、可信宿主只提供进程/身份/受保护通道等物理条件，以及 OFSL 内部统一验证身份、权限、逐操作授权撤销和句柄/资源隔离。本提案还规定系统凭据库仅能经可信 OFSL 执行端访问，MiniApp 使用单一跨平台 OFSL SDK，不接触平台接口或选择后端。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

RFC-0026 已接受的 Native 路径要求每个小程序拥有独立 OS 安全主体或等价受限环境，经可信 Broker 操作受保护资源，并逐操作复验 capability/owner；不同 OS 用户账号不是该隔离合同的前提。RFC-0026 同时保留 Browser origin/storage 隔离与真实攻击验收门槛，安全 GO 仍未达到。

Plan0009、platform Plan0004 与 Runtime Plan0049 当前均为 draft，RFC-0035 当前为 proposed，均不能单独作为本桌面 profile 的实施批准。platform Plan0004 规划了 SecretStore 系统凭据库后端、Web unsupported 及 service/account 授权。当前 OFSL Runtime 候选可读取已验证 principal 并在 managed operation 前授权；Windows PAL 在无法证明 principal 与隔离凭据访问域绑定时 fail closed。这是当前源码证据，不是产品验收结论。

需要补齐的合同差额是可信宿主的物理启动和通道证明与 OFSL 内部授权职责的明确分界、逐 MiniApp 进程、不暴露平台接口的跨平台 SDK，以及系统凭据库的拒绝条件。本提案不依赖任何特定桌面宿主产品或仓库；浏览器 OPFS 持久化由关联 RFC-0049 独立处理。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL Runtime、Core、PAL、platform 与 SDK owner，可信宿主集成层实现者，提案审批者及真实 Windows/Browser 验收者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

首版桌面目标沿用同一 OpenFSN 登录账号和同一 OS 用户，不要求创建额外 OS 用户账户。每个正在运行的 MiniApp 实例必须位于独立受限 OS 进程中，首版不同 MiniApp 不共享 guest 进程。

小程序源码只使用一套跨平台 OFSL SDK；MiniApp 不得获得平台接口、OS API、宿主专属调用面、后端选择项或要求按 OS 分支的授权用法。可信宿主集成层只证明进程、已验证身份与受保护通道等物理条件；OFSL 是小程序权限和敏感资源操作的唯一授权方，统一执行身份验证、capability 授权、逐操作复验、撤销以及句柄和资源隔离。

本提案不定义新 DSL/IDL/C ABI，不实现产品源码，也不改变 RFC-0026；在 `v2.20` 拆分出独立包 `@openfsn/ofsl-secret-store` 与 `@openfsn/ofsl-app-shell` 后，本提案所述系统凭据库代理与唯一跨平台 SDK 边界无缝承接至上述独立包。若实现需新增公开 Runtime 字段、ABI、权限语义或产品级 OS 账号/安装/ACL 变更，须另走适用批准。Browser 不承诺 OS 进程归属，Web SecretStore 维持 unsupported，不能伪装成 OS 凭据库或静默回退。本提案不声称阻断同一 OS 用户下任意桌面进程访问所有用户级 OS API。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

建议新增同一 OS 用户下逐 MiniApp 受限进程的桌面 profile：可信宿主只建立并证明进程、身份和受保护通道等物理条件；OFSL 内部独占权限验证、逐操作授权撤销、句柄和资源隔离。

1. **同账号、独立进程**：保留一个 OpenFSN 登录账号和一个 OS 用户；每个运行中的 MiniApp 有独立受限 OS 进程，不跨 MiniApp 复用进程、通道或 OS 句柄。受限程度须有真实 OS 证据，不以 PID/SID/进程名代替。
2. **宿主集成层**：从已验签 MiniApp 身份与当前可信登录会话建立 launch-bound 进程和受保护通道，向 OFSL 提供不可由 guest 伪造的物理身份依据。宿主不得实现权限表、capability 授权、资源命名空间，或向 MiniApp 暴露平台 API。
3. **OFSL 唯一授权**：Runtime 验证进程、MiniApp、principal、generation 的绑定；小程序权限唯一来自 DSL/IDL 的 attributes.requires 与 OFSL Runtime authority/capability。每项敏感操作由 OFSL 在副作用前重验 owner、action/scope、有效期、generation 与撤销状态，并隔离跨 MiniApp/principal 的句柄和资源。进程退出、通道断开、会话变化或撤权使相关授权失效。
4. **一套跨平台 SDK**：MiniApp 只调用同一 OFSL SDK，不选择 provider/backend，不访问 Host adapter 或 OS API，不按 OS 写授权分支。平台实现细节仅留在 OFSL 私有 PAL；新公共 API/ABI 不由本提案批准。
5. **系统凭据库**：Windows SecretStore 使用系统凭据库，只能由可信宿主执行边界内的 OFSL-owned PAL/provider 调用；OS 凭据 handle 不进入 MiniApp。OFSL 每次 set/get/delete 重验授权，并按 MiniApp、已验证 principal、service/account 隔离。无法证明 guest 不能直访凭据库或证明身份映射时，拒绝且无副作用；不改用文件、环境变量或 Web 存储。授权 get 的结果只返回给该次被授权调用者。
6. **Web 与范围**：Browser 不保证 MiniApp 对应独立 OS 进程；Web SecretStore 为 unsupported，无存储回退。其他 OS 须各自证明物理隔离条件。本文不声称阻断同 OS 用户下任意桌面进程访问全部用户级 OS API。
7. **审批**：RFC-0026 accepted 合同和攻击门禁不变。本提案保持 proposed；RFC-0035、Plan0009、platform Plan0004、Plan0049 均不能替代本提案审批。改变公共接口、SecretStore 语义、RFC-0026 或新增平台保证须另批。
8. **真实验收**：需在真实 Windows 同一 OS 用户和登录会话下验证双 MiniApp 独立受限进程与通道身份；验证 OFSL 授权、撤销、跨 MiniApp/principal 资源隔离和仅可信执行端访问合成凭据。仓内通用夹具检查 SDK 无平台 API/后端选择/OS 分支；Browser 验证 unsupported。尚无项目验收结果。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 同一 OS 用户下逐 MiniApp 独立受限进程，可信宿主提供物理身份/通道，OFSL 独占权限 | 是 | 保留单用户体验；将真实进程来源交给宿主证明，权限与资源语义仍由 OFSL 统一控制 | 需要可信宿主集成层和真实 OS 攻击验收；证明不足时相关功能不可用 | 复用 RFC-0026 已批准隔离方向，不要求额外 OS 用户账号，且保持跨平台 SDK 一致 |
| 多个 MiniApp 共用 renderer/进程，只用 appId 和库内检查 | 否 | 宿主实现量较小 | 共享 OS 主体和可达资源，无法满足 Native 独立受限进程合同 | 不满足 RFC-0026 的隔离要求 |
| 每个 MiniApp 使用独立 OS 用户账号 | 否 | 可利用用户级 ACL 建立边界 | 违反已确认的单一 OS 用户范围，增加账号和运维成本 | RFC-0026 允许同一 OS 用户中的独立受限安全上下文 |
| 小程序直接使用平台 API、宿主适配器或自行选择后端 | 否 | 可直接访问特定 OS 功能 | 泄露平台面、产生 OS 分支与第二套权限路径，无法由 OFSL 统一重验 | 违反单一跨平台 SDK 与 OFSL 唯一授权边界 |
| 小程序直接调用系统凭据库 | 否 | 路径直接 | 绕过 OFSL 授权，无法保证受限 guest 与不同 MiniApp/principal 的隔离 | SecretStore 必须由 OFSL 授权并仅经可信宿主执行边界访问 |
| 文件、环境变量、Web Storage 兜底 SecretStore | 否 | 易于模拟 | 产生不同安全语义、可能明文落盘且绕开系统凭据库 | 无法证明后端时必须拒绝或 unsupported，不可静默降级 |
| 以浏览器 Worker/进程共享关系推定 OS 隔离 | 否 | 可使用浏览器现成执行环境 | 浏览器实现不承诺每个 MiniApp 的 OS 进程归属 | Browser 只按现有 origin/storage 合同与 unsupported 能力验收 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

桌面用户可继续使用一个 OS 用户账号运行多个小程序；每个运行实例有独立受限进程。小程序作者只面对一套跨平台 OFSL SDK，权限与敏感资源行为由 OFSL 统一授权、逐操作重验和隔离。宿主集成者只实现可观测的物理信任前提，不会形成并列的产品权限体系。Windows 凭据库、Browser unsupported 与其他平台未证明能力可以按真实验收结果清楚区分。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

宿主集成实现者需要建立受限进程与认证通道，并证明 MiniApp guest 无法直接访问宿主保护的资源和系统凭据库；仅进程内隔离、PID/SID、进程名或通道字段不足。OFSL 需要把宿主物理证据纳入现有 verified identity/context 链，且确保授权、撤销、资源句柄仍由 OFSL 独占。系统凭据库可能是 OS 用户级服务，若受限 guest 仍可直接调用，则该桌面 profile 的 SecretStore 必须保持拒绝。该合同不阻断同一 OS 用户任意其他桌面程序访问其可用的用户级 OS API。Browser 无 OS 进程及系统凭据库保证。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

宿主集成层以真实 OS 创建的独立受限进程、不可伪造的 launch-bound 通道及攻击测试证明物理隔离；证明缺失时不得向 OFSL 声称可信绑定。OFSL Runtime/Core 在每次副作用前统一验证 capability、principal、MiniApp、generation 和撤销状态，并让资源/句柄仅归属其创建者。OFSL-owned PAL 仅在可信宿主执行边界内访问系统凭据库；真实测试未证明 guest 直接调用被 OS 拒绝时，SecretStore 不启用。测试套件使用合成短期数据，分别记录跨 MiniApp、跨 authenticated principal、撤销和任意同用户外部进程的范围，不把测试结论扩大到未覆盖对象。Browser 继续返回 unsupported，不做后端回退。

## riskClass [风险等级]
> 要求：用一行写明本决策的 AI 相关风险等级，取值只能为 low、medium、high、critical 之一，并紧跟一句话说明定级依据，例如影响范围、可逆性、对模型或数据的作用。等级与依据必须可被人工复核或后续验收条目引用，不得只写等级不写依据。

high：涉及 Native 进程边界、IPC 身份、系统凭据和跨用户数据；只有真实 OS 拒绝与无副作用授权验收可降低风险。

## affectedUsers [受影响对象]
> 要求：列出本决策影响的用户群体、干系人或下游系统。每项写明对象名称、受影响方式、是否需要事先通知或迁移。若确无外部影响，必须写明无并给出判断理由，不得留空。

| 对象 | 影响 | 事先通知/迁移 |
|---|---|---|
| 桌面 MiniApp 用户 | 保留一个 OS 用户账号；不同 MiniApp 逐实例隔离；无证明时 SecretStore 不可用 | 不需新建 OS 账号；启用前需说明受支持宿主与能力状态 |
| 可信宿主集成实现者 | 需提供逐实例受限进程、身份绑定和受保护通道的真实 OS 证据 | 由宿主实现 owner 接受本 RFC 后排期；本提案不指定具体产品或仓库 |
| OFSL Runtime/Core/PAL owner | 独占小程序权限语义、逐操作重验、撤销、句柄/资源隔离及 SecretStore fail-closed 路由 | 公共 API/DSL/ABI 或语义变化另需适用 RFC |
| MiniApp SDK 使用者 | 继续使用一套跨平台 SDK；不能直接使用平台接口或按 OS 选择后端 | 若既有未发布实验暴露平台面，按受管批准流程处理 |
| Browser/其他平台消费者 | 不获得 OS 进程或系统凭据保证；未证明的平台能力必须拒绝 | 无迁移；新平台需独立证明物理隔离条件 |

## aiImpact [AI 影响]
> 要求：评估本决策对 AI 系统四个维度的影响，分别在 model、data、security、compliance 四个三级子节中说明。每个子节若判断无影响，必须写明无影响并给出理由，不得留空或省略子节。

### model [模型影响]
> 要求：说明本决策对模型选择、版本、推理行为、提示或微调的影响，以及由此带来的能力或风险变化。

不改变模型选择、版本、推理行为、提示或微调；模型不是 MiniApp 进程或 principal 的身份凭据。

### data [数据影响]
> 要求：说明本决策对训练数据、推理输入输出、数据留存或数据流向的影响，并标注是否涉及敏感数据。

运行时可能处理用户凭据与身份元数据，但本文不携带真实凭据，验收只用合成短期值。不得把凭据明文、通道证明或 OS 凭据 handle 写入日志、诊断或 receipt。

### security [安全影响]
> 要求：说明本决策对攻击面、权限边界、密钥与凭据、越权或注入风险的影响，并指明对应的防护或缓解位置。

定义宿主物理信任前提与 OFSL 唯一权限边界；主要风险为 confused deputy、伪造/重放通道，以及误报用户级凭据库隔离。宿主证明进程/身份/通道，OFSL Runtime 独占 capability 授权、逐操作重验、撤销和资源隔离。

### compliance [合规影响]
> 要求：说明本决策涉及的合规与治理要求，写明对应的内部策略或外部标准条目，以及由谁负责举证。

不引入新的外部标准适用性结论。维护者须批准本 RFC；实现与验收 owner 按真实平台提供证据，结论不扩展到未实测的同用户任意桌面程序。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/accepted-rfc-0026: 不降低 RFC-0026 owner/capability、逐操作复验和受保护资源攻击门禁; bind=feature/desktop-process-profile,feature/ofsl-authorization
- policy/dedicated-miniapp-process: 同一 OS 用户下每实例独立受限，不要求多账号或跨 MiniApp 共用进程/通道/OS handle; bind=feature/desktop-process-profile
- policy/host-physical-boundary: 宿主只证明进程/身份/通道，不实现授权，也不承诺阻断任意同用户桌面进程; bind=feature/desktop-process-profile,feature/ofsl-authorization,feature/secretstore-broker
- policy/verified-launch-binding: OFSL 验证 launch 进程、MiniApp、principal、generation 绑定；PID/SID/自报字段单独不足; bind=feature/desktop-process-profile,feature/ofsl-authorization
- policy/ofsl-sole-authorization: 权限仅由 OFSL 决定；每次副作用前重验 capability、owner、scope、generation 与撤销; bind=feature/ofsl-authorization,feature/secretstore-broker
- policy/cross-user-miniapp-isolation: OFSL 隔离跨 principal、MiniApp、generation 的句柄与资源，跨域访问拒绝; bind=feature/ofsl-authorization,feature/secretstore-broker
- policy/single-cross-platform-sdk: SDK 不暴露平台 API、宿主 adapter、后端选择或 OS 授权分支; bind=feature/miniapp-sdk-surface,feature/browser-boundary
- policy/trusted-system-vault: Windows SecretStore 使用系统凭据库，仅可信宿主内 OFSL PAL 调用 OS 凭据 API; bind=feature/secretstore-broker
- policy/secretstore-recheck: OFSL 对每次 secret 操作重验权限，并按 MiniApp/principal/service/account 隔离; bind=feature/secretstore-broker,feature/ofsl-authorization
- policy/fail-closed: 缺进程、身份、通道或 vault 证明时拒绝且无副作用，不使用其他存储回退; bind=feature/desktop-process-profile,feature/secretstore-broker,feature/browser-boundary
- policy/browser-boundary: Browser 不声明 OS 进程保证，Web SecretStore 为 unsupported; bind=feature/browser-boundary,feature/miniapp-sdk-surface
- policy/approval-gate: 本文保持 proposed；公共接口、权限语义或平台保证变化须另批; bind=feature/desktop-process-profile,feature/ofsl-authorization,feature/secretstore-broker

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0048-approval: pass: 核心维护者正式批准 RFC-0048 生效，确认物理宿主证明、OFSL 唯一授权边界及 @openfsn/ofsl-secret-store/@openfsn/ofsl-app-shell 承接边界（产品代码与真实 Windows/Browser 攻击验收仍待对应测试闭环）; covers=policy/approval-gate,policy/accepted-rfc-0026; reviewed=OFSL-maintainer; datetime=2026-12-21T12:30:00+08:00
- test/windows-host-process-binding: pending: 使用真实可信宿主，在同一 OS 用户和登录会话下运行两个 MiniApp，证明各自独立受限进程、通道不可跨实例伪造/重放、身份绑定有效且对方受保护资源不可达; covers=policy/dedicated-miniapp-process,policy/host-physical-boundary,policy/verified-launch-binding,policy/accepted-rfc-0026; reviewed=待真实 Windows 宿主验收; datetime=2026-12-12T17:59:14+08:00
- test/ofsl-authorization-and-isolation: pending: 在通用仓内隔离夹具验证 OFSL 对授权、撤销、句柄所有权、跨 MiniApp 及不同 OpenFSN principal 的资源拒绝；不同 principal 可由合成身份夹具提供，不要求额外 OS 用户账号; covers=policy/ofsl-sole-authorization,policy/cross-user-miniapp-isolation,policy/verified-launch-binding; reviewed=待 OFSL 验收; datetime=2026-12-12T17:59:14+08:00
- test/windows-secretstore: pending: 使用真实 Windows 系统凭据库与合成短期值，验证仅可信执行端可调用 OS 凭据 API、按 MiniApp/principal/service/account 隔离、无权限/撤销/身份映射失败时无输出且无副作用；不覆盖任意同用户外部桌面进程; covers=policy/trusted-system-vault,policy/cross-user-miniapp-isolation,policy/secretstore-recheck,policy/fail-closed,policy/host-physical-boundary; reviewed=待真实 Windows 宿主验收; datetime=2026-12-12T17:59:14+08:00
- test/miniapp-sdk-surface: pending: 使用通用仓内消费者/隔离夹具检查 MiniApp 只调用单一跨平台 OFSL SDK，无平台接口、provider/backend 选择或 OS 分支; covers=policy/single-cross-platform-sdk; reviewed=待 OFSL SDK 验收; datetime=2026-12-12T17:59:14+08:00
- test/browser-boundary: pending: 真实 Browser 验证 Web SecretStore 返回 unsupported 且不回退；不对浏览器 OS 进程归属作保证; covers=policy/browser-boundary,policy/fail-closed; reviewed=待平台验收; datetime=2026-12-12T17:59:14+08:00

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/desktop-process-profile: pending: 可信宿主集成层证明同一 OS 用户下逐 MiniApp 独立受限进程和 launch-bound 通道; type=doc; files=docs/rfc/RFC-0048-miniapp-desktop-host-and-secretstore-profile.md; tests=docs/_tooling/spec/0002-runtime-authorization-platform-integration.md,docs/_tooling/spec/0003-runtime-authorization-acceptance-execution.md
- feature/ofsl-authorization: pending: OFSL 独占身份验证、capability 授权、逐操作复验、撤销及句柄/资源隔离; type=doc; files=docs/rfc/RFC-0048-miniapp-desktop-host-and-secretstore-profile.md,docs/architecture/SPEC-Runtime-PAL.md; tests=docs/_tooling/spec/0003-runtime-authorization-acceptance-execution.md
- feature/secretstore-broker: pending: OFSL-owned PAL 仅在可信宿主执行边界访问系统凭据库；证明不足时拒绝; type=doc; files=docs/rfc/RFC-0048-miniapp-desktop-host-and-secretstore-profile.md,docs/platform/plan/0004-platform-v2-15-app-capabilities-plan.md; tests=docs/_tooling/spec/0003-runtime-authorization-acceptance-execution.md
- feature/miniapp-sdk-surface: pending: 小程序只使用一套跨平台 OFSL SDK，不得消费平台 API 或选择 provider/backend; type=doc; files=docs/rfc/RFC-0048-miniapp-desktop-host-and-secretstore-profile.md,docs/architecture/SPEC-SDK.md; tests=docs/_tooling/spec/0003-runtime-authorization-acceptance-execution.md
- feature/browser-boundary: pending: Browser 无 OS 进程/系统凭据库保证，Web SecretStore unsupported 且无降级; type=doc; files=docs/rfc/RFC-0048-miniapp-desktop-host-and-secretstore-profile.md,docs/platform/plan/0004-platform-v2-15-app-capabilities-plan.md; tests=docs/_tooling/spec/0003-runtime-authorization-acceptance-execution.md

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

本提案不将外部 OS API 文档视为本地验收证据。目标 OS 进程和凭据库机制由实现者在接受后按实际版本核验，并以真实攻击测试证明；本提案不指定特定宿主产品、框架或仓库。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

- [Plan0009 语言级演进](../_cross-module/plan/0009-ofsl-language-stdlib-evolution-master-plan.md)：当前 v2.15 platform capability 路线为 draft/pending。
- [platform Plan0004](../platform/plan/0004-platform-v2-15-app-capabilities-plan.md)：SecretStore 系统凭据库、Windows Credential Manager、Web unsupported、principal 与 service/account 逐操作授权计划。
- [Runtime Plan0049](../_tooling/plan/0049-runtime-authorization-system-development-plan.md)：trusted-application 与 isolated-guest、强隔离和宿主准入状态分列；当前功能切片不能作为强隔离完成证明。
- [Runtime 平台规格0002](../_tooling/spec/0002-runtime-authorization-platform-integration.md)：Native protected host、IPC/same-SID 攻击及 Browser 非进程保证验收边界。
- [Runtime 验收规格0003](../_tooling/spec/0003-runtime-authorization-acceptance-execution.md)：真实宿主、进程、权限与跨平台验证合同。
- [SPEC-Runtime-PAL](../architecture/SPEC-Runtime-PAL.md)：Runtime Context 与宿主 Provider 的职责边界。
- [SPEC-SDK](../architecture/SPEC-SDK.md)：MiniApp SDK 的生成与公共面约束。

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### implementationOwners [实现责任]

| 职责层 | 必须交付的责任 |
|---|---|
| 可信宿主集成层实现者 | 在同一 OS 用户下为每个正在运行的 MiniApp 建立独立受限 OS 进程，不跨 MiniApp 复用；绑定已验签 MiniApp 身份、当前可信登录 principal 与该次 launch；建立 OS 可证明来源、完整性和生命周期的专用通道，并向 OFSL 提供不可由 guest 伪造的物理身份依据；确保受限 guest 无法直接触达受保护资源或系统凭据库；只承载 OFSL 内部请求，不实现 capability 决策、权限表、资源命名空间或应用可见平台 API；进程退出/通道断开时提供可信生命周期信号并结束对应进程；交付真实平台攻击验收证据。 |
| OFSL Runtime/Core/PAL owner | 在库内验证宿主证明与 MiniApp/principal/generation 绑定；让既有 DSL/IDL capability 成为唯一权限真源；每次操作重新授权并执行撤销；隔离跨 MiniApp、principal 和 generation 的句柄与资源；由 OFSL-owned PAL/provider 在可信宿主执行边界内使用系统凭据库；缺少可信进程/通道/vault 证明时 fail closed；不向 SDK 暴露平台 API 或后端选择。 |
| MiniApp SDK 与业务代码 owner | 只使用单一跨平台 OFSL SDK；不得直接访问宿主适配器、操作系统或 provider/backend；不得在业务代码中按 OS 选择权限行为；在通用仓内消费者夹具中验证公开面。 |
| 宿主集成层与 OFSL 共同验收者 | 在同一 OS 用户/登录会话下联测两个 MiniApp；验证进程与通道身份、跨 MiniApp 和不同 OpenFSN principal 的资源隔离、逐操作授权/撤销、系统凭据 API 访问边界；使用合成短期数据并单独报告 Browser unsupported。不同 principal 可通过隔离身份夹具验证，不要求新增 OS 用户账号。 |

宿主集成层可拒绝无法证明来源或完整性的物理通道；这类完整性拒绝不构成第二套产品权限判断。所有 MiniApp capability、资源访问和撤销决定仍由 OFSL 做出。对用户级 OS API 的任意外部同用户进程，本提案不要求宿主拦截且不宣称其已被阻断。

### approvedAndSeparateGates [已有批准路径与单独审批]
- **已批准可复用**：RFC-0026 accepted 的 identity/capability、owner/generation、逐操作授权及 Native OS/Broker 隔离合同。该合同允许同一 OS 用户内采用独立受限安全主体；本提案不重开、不改写、不降低其 same-SID 受保护资源攻击门禁。
- **OFSL 当前可继续的合同内工作**：在既有任务授权及 RFC-0026/current public contract 范围内，继续完善 verified principal 绑定、OFSL 逐操作校验/撤销、owner/generation 句柄隔离、无证明时 fail-closed 行为，以及不暴露平台面的单一 SDK 检查。当前工作树 Runtime 候选已包含 verified principal 与 managed operation 授权路径；Windows PAL 对未证明宿主凭据映射保持拒绝。此源码状态不是验收通过，也不授权扩展公开接口。
- **尚未获批与 v2.20 独立包承接**：RFC-0048 新桌面进程/通道/vault profile；platform Plan0004、Plan0009、Plan0049 当前为 draft，RFC-0035 当前为 proposed；`v2.20` 拆分出的独立包 `@openfsn/ofsl-secret-store` 与 `@openfsn/ofsl-app-shell` 无缝承接本 RFC 约束。启用真实 Windows SecretStore、实现新的宿主映射或把草案规划当成产品合同，均须先完成适用的 RFC/计划审批。
- **需另行审批**：新增/更改公开 Runtime、DSL、IDL、C ABI 或 SecretStore 返回语义；改变 RFC-0026 accepted 攻击合同；要求阻断同一 OS 用户下任意桌面进程访问所有用户级 OS API；增加其他 OS 的隔离保证、Browser OS 凭据/进程保证；以及任何 OS 账号、安装、ACL 或部署变更。
- **关联提案**：浏览器 OPFS Provider 与宿主隔离由 proposed RFC-0049 独立定义；它不批准本 RFC 的桌面进程或 SecretStore profile。

### verificationBoundary [验收边界]
使用仓内通用隔离夹具验证 SDK 公开面、OFSL 权限语义与跨 principal/跨 MiniApp 资源隔离；使用真实目标 OS 上的可信宿主验证进程、受限主体、通道及系统凭据库访问条件。模拟夹具不能代替 OS 隔离证明。真实 Windows 试验使用合成短期数据；不得处理真实用户凭据。若任一必需物理条件无法实证，相关能力保持拒绝而不是以 mock 或另一个存储实现补齐。

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted（核心维护者已于 2026-12-21 正式批准生效；真实 Windows/Browser 平台攻击验收仍待后续实施闭环）。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按已批准的桌面宿主隔离、系统凭据库可信代理与 `@openfsn/ofsl-secret-store` / `@openfsn/ofsl-app-shell` 独立包承接边界推进 `v2.20` Wave 1A/1B/2 实施与真实验收。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

核心维护者已于 2026-12-21 正式批准 `RFC-0048` 生效（`status: accepted`）；`RFC-0026` 强隔离 NO-GO 条款保持不变，真实平台攻击验收项仍待代码与专场测试闭环。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0.0 | 2026-12-21 | 核心维护者正式批准 `RFC-0048` 生效（`status: accepted`），放行按桌面宿主物理边界与 `v2.20` 独立包承接实施。
- 0.2.0 | 2026-12-21 | 审批前清洁：修复 `acceptanceRecords` 8 处 `covers=` 严格对齐本文件 `structuredRules`，补充与 `v2.20` 独立包 `@openfsn/ofsl-secret-store` / `@openfsn/ofsl-app-shell` 无缝承接说明；保持 `status: proposed`。
- 0.1.0 | 2026-12-12 | 首次提出同账号桌面小程序受限进程、Host IPC 身份绑定、系统凭据库代理与 Web/任意桌面进程保证边界；待维护者与宿主 owner 审批。
