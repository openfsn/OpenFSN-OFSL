---
id: ofsl-rfc-0021-network-v2-public-verbs
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: accepted
module: network
version: "1.0"
datetime: "2026-08-31T04:19:12+08:00"
rfc: "0021"
title: network-v2-public-verbs
created: "2026-08-31"
owners: OFSL-maintainer
approvers: OFSL-maintainer
triggers: runtime_pal_public_surface
related_prs: none
supersedes: none
superseded_by: none
---

# title [RFC-0021 Network V2 自然公共动词增补]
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
| `featureList` | RFC 可追踪交付项 |
| `acceptanceRecords` | 维护者批准与文档审计记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[META-Governance-Release.md](../architecture/META-Governance-Release.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

为 Network V2 增补 `resolve`、`connect`、`bind`、`listen`、`accept` 五个不可替代的自然公共动词，并把它们与既有 API row、机械投影和 fail-closed 门禁绑定，避免实现阶段以别名、fallback 或私有约定绕过封闭公共词表。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前 `ofsl/registry/v2-public-surface.json` 的 `closedVerbs` 不含上述五个网络领域动词，而 `docs/network/spec/0001-network-v2-api-contract.md` 已为 DNS、TCP、UDP、Server 与 NetworkListener 冻结对应 rowId。生产 DSL 在 RFC accepted 前必须保持阻塞；本文只提出 add-only 公共词表决策，不证明任何 Network 实现、测试、包、EXE 或 receipt 已完成。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 维护者、Compiler/Generator/Network 实现者与验收者。读者需要据此判断五个 verb 是否获准进入唯一公共 registry、每个 verb 绑定哪个 Network API row，以及哪些同名内部 SPI 或生成 ABI 动词不得混入业务公共词表。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

范围仅包含五个 add-only verb 及其既有 Network row 绑定、公共 symbol 投影和状态门禁；不改签名、默认值、错误、权限、resource、Provider 行为，不实现 DNS/TCP/UDP/Server I/O，不新增模块依赖边，也不批准 alias、fallback、旧新双真源。`NetworkProviderResolver.resolve` 是内部 SPI；`poll/take/destroy` 是 Generator 发射的异步/lifecycle ABI 动词，均不进入业务 public registry。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

拟议决策：维护者接受后，在唯一 `v2-public-surface.json.closedVerbs` 中 add-only 增加 `resolve`、`connect`、`bind`、`listen`、`accept`，并分别只绑定 `NET-DNS-RESOLVE`、`NET-TCP-CONNECT`、`NET-UDP-BIND`、`NET-SRV-LISTEN`、`NET-SRV-ACCEPT`。公共 C symbol 继续由 `publicSubject/publicVerb` 机械投影；未知 verb、别名和 fallback 必须 fail-closed。五个 verb 未获接受前不得写入 registry 或 production Network DSL；若任一名称被拒绝，先同步 API spec 与计划，禁止实现者自行改用 `get/open/set/start/read` 等代称。该选择保留自然 API、全仓唯一公共词表和确定性投影，同时不把内部 Provider resolver 或生成 ABI 动词误当业务能力。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| add-only 增加五个自然 Network verb | 是 | API 自然、row 绑定明确、机械投影可判定 | 需要维护 registry 与门禁测试 | 满足 Network 不可替代语义且不破坏既有 verb |
| 复用 `get/open/set/start/read` 等现有 verb | 否 | 不改 registry | 语义失真，容易产生 alias 与跨语言漂移 | 违反 P15 和既有 API row 的自然命名目标 |
| 把五个名称作为 Network 私有例外 | 否 | 局部实现快 | 形成第二公共词表，Compiler/Generator 无法统一 fail-closed | 违反唯一 registry SSOT |
| 推迟 verb 决策并先实现 Core/SDK | 否 | 可提前试验实现 | production surface 会在批准前固化，返工且不可审计 | 违反 RFC-before-code 与 API freeze 门禁 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- Network 消费者获得与领域动作一致的 DNS/TCP/UDP/Server API，跨 C/C++/TypeScript 投影可直接追溯到同一 rowId。
- Compiler/Generator 继续只消费一个 closed verb registry，未知或别名输入可机器 fail-closed。
- 实现 Lane 无需各自解释动词，减少 DNS/TCP/UDP/Server 之间的第二真源。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- registry、Compiler/Generator 校验和 baseline 需要新增五个值及 focused tests。
- `resolve` 同时出现在内部 `NetworkProviderResolver.resolve` 名称中，审查者可能误把 SPI 当成公开业务 row。
- RFC 从 draft 到 accepted 前，Network production DSL、API_FREEZE_GREEN 和后续 Foundation 实现必须继续阻塞。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- 由主控 Foundation owner 在 accepted 后一次性更新唯一 registry 与 focused tests；以 unknown/alias fail-closed 向量证明无旁路。
- 在 API spec、Provider spec 和测试中显式标记内部 resolver 不参与 publicSubject/publicVerb 投影。
- 计划和索引持续使用 `RFC-blocked`/`approval-pending`，只有维护者真实批准记录写入后才切换状态并启动 production 实现。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/network-natural-verbs-add-only: 仅在本 RFC accepted 后，唯一 public verb registry 才可 add-only 增加 `resolve`、`connect`、`bind`、`listen`、`accept`; bind=feature/network-v2-verbs
- policy/network-verb-row-binding: 五个 verb 必须分别绑定 `NET-DNS-RESOLVE`、`NET-TCP-CONNECT`、`NET-UDP-BIND`、`NET-SRV-LISTEN`、`NET-SRV-ACCEPT`，不得改签名或使用 alias/fallback; bind=feature/network-v2-verbs
- policy/network-provider-resolver-internal: `NetworkProviderResolver.resolve` 只属于内部 Provider SPI，不得进入业务 public registry 或生成公开 C symbol; bind=feature/network-v2-verbs
- policy/network-generated-abi-verbs-separate: `poll`、`take`、`destroy` 仅由 Generator 按 async/resource lifecycle 发射，`close` 仅表达协议关闭，均不得作为五个业务 verb 的别名; bind=feature/network-v2-verbs
- policy/network-verbs-rfc-before-code: RFC 状态不是 `accepted` 时，registry、production Network DSL/Core/SDK 和 `API_FREEZE_GREEN` 必须保持阻塞; bind=feature/network-v2-verbs

## featureList [功能清单]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/network-v2-verbs: partial: 维护者已接受五个自然 Network verb add-only 决策并绑定既有 API row；registry 与 production 投影待 Foundation 实施; type=config; files=docs/rfc/RFC-0021-network-v2-public-verbs.md,ofsl/registry/v2-public-surface.json; tests=tests/modules/network/foundation.test.mjs

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/network-v2-verbs-maintainer-approval: pass: OFSL-maintainer 已明确批准 RFC-0021，放行五个自然 Network verb 的 add-only registry 与 Foundation 实施；本记录不证明代码、构建或技术 GREEN; covers=policy/network-natural-verbs-add-only,policy/network-verb-row-binding,policy/network-provider-resolver-internal,policy/network-generated-abi-verbs-separate,policy/network-verbs-rfc-before-code; reviewed=OFSL-maintainer; datetime=2026-08-31T04:19:12+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted / foundation-implementation-unlocked

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按 accepted 决策更新唯一 public verb registry，并进入 Foundation/API、Provider 与 capability 实现。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

维护者已接受五个 verb、既有 API row 与边界；当前 registry 尚未变更，Foundation production 实现、receipts 和 family delivery 均待真实技术验收。RFC accepted 只放行实现，不等于任何技术 GREEN。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0 | 2026-08-31 | 记录 OFSL-maintainer 明确批准，RFC 状态转为 accepted，放行五个 verb 的 add-only registry 与 Foundation 实施。
- 0.1 | 2026-08-31 | 创建 draft，提出五个 Network 自然公共动词的 add-only 增补、既有 row 绑定、内部 SPI 隔离和 RFC-before-code 门禁。
