---
id: ofsl-rfc-0038-uri-url-module
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: uri
version: "0.2.0"
datetime: "2026-12-05T12:14:25+08:00"
rfc: "0038"
title: uri-url-module
created: "2026-12-05"
owners: OpenFSN
approvers: OFSL-maintainer
triggers: new_module, module_dependency
related_prs: none
supersedes: none
superseded_by: none
---

# title [独立 URI 与 URL 解析单元准入、共享纯值核心复用以及既有 HTTPURL 接口迁移决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

已获准新增无 Provider 的独立 `uri` 单元，并建立 `network_http`→`uri` 的共享纯值源码边；当前仅授权本仓隔离候选开发与验证。现有 `HTTPURL` 公开面与固定包继续保留，移除旧接口及 breaking 版本/ABI 切换须另行获批；产品验收尚未完成。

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
| `featureList` | 关联功能 |
| `acceptanceRecords` | 验收记录 |
| `references` | 参考文档 |
| `appendix` | 附录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[URI/URL 需求规格](../uri/spec/0001-uri-url-requirements.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

为新模块准入、纯值源码复用边、C ABI/SDK 归属和接口切换提供唯一决策，避免以独立模块之名复制解析器或恢复跨模块 C ABI 调用。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前 URL 公开面位于 network_http，纯值代码与 HTTP Provider 的消费边界未分开；相对引用缺失。现有 ORM 和 Network 协议不重做。协议报文仍由已选开源 Provider 承担。维护者已授权本仓隔离 URI 候选开发/验证；不授权跨仓接入或 HTTPURL 旧面 breaking 移除及版本/ABI 切换。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

模块准入维护者、契约/生成/构建/SDK owner、独立审查者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

维护者已接受无 Provider URI 准入与 network_http→URI 内部纯值源码边，并授权本仓隔离候选开发/验证。当前不授权 HTTPURL 旧公开面移除、breaking 版本/ABI 切换、跨仓消费、MVC/业务/UI 整合或改动冻结制品及第三方源码。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

### admission [准入与 API]
维护者仅接受无 Provider 的 `uri` contract unit 准入及 network_http→uri 内部纯值源码复用边，允许本仓隔离候选；不自动修改架构白名单或 registry。机器触发仅 `new_module,module_dependency`；`abi_breaking` 未获批准。active SDK 仅 ts/cpp_sdk，C ABI/Native/WASM 沿现有 always-emit；入口只处理值，requires=[]，不引入句柄或新全局错误码。

### implementationReuse [唯一实现与隔离]
以现有 `network_http_url.cpp/.hpp` 和 URL 向量为权威迁移输入。将纯算法收归 URI owner 的内部语法叶子；该叶子只依赖获准 OFSTD 值能力和标准库，不依赖 C ABI、context、Provider 或资源。新 uri Core 和 HTTP 内部 URL 校验可静态编译同一叶子源码。它不是第二套解析器，不共享实例状态，不导出 URI C ABI 供 HTTP 调用。新增源码复用边必须经本 RFC 获批并进入 DAG/source-set 门禁；HTTP Core 不链接或调用另一 unit 的导出符号。

### migration [接口与版本切换]
S0 保留现有固定 HTTPURL 包和 receipt。S1 仅在本仓隔离、未晋升的 uri 候选中生成新 API，并与原向量/差分基准比对，不切 active 消费者。S2 的完整消费者迁移清单和逐项迁移、S3 退役旧 HTTPURL 公开面及其 breaking 版本/ABI 切换均不在本次接受范围；开始前须另行取得维护者批准的独立 major/ABI baseline 或明确治理特批。冻结旧版本按原身份保留，不覆盖旧包或 receipt；新候选不增加旧名 alias、forwarder 或 fallback。

### semantics [语义差异与迁移指南]
旧 HTTPURL 会执行 host/port、路径及 HTTP 视图规范化；新 URIReference 保留语法分量，normalize 只做需求 R05 的保守规则，resolve 才做明确引用合成。旧 URLParts 的 host/port 不等价于新 authority；端口范围和可发送 scheme 继续由 Network owner 校验。FormQuery 保持既有 plus/UTF-8/顺序语义，一般 query 不套 form 解码。文件 URI 原始输入必须送原安全链，不用新 normalize 替代 grant/路径检查。

### releaseBoundary [交付边界]
独立 URI 包不得带入 libuv/libcurl/CivetWeb/MbedTLS 网络 Provider；package-first 的 TS/WASM 与只链接公开头库的 C++ 消费者在 OFSL temp 内验收。OFSC/OFSUI 整体完成不是此前置；应用 TS 业务编译与 UI 验收仍归各 owner，本 RFC 不代替。

### exactMigrationMap [精确迁移与版本门]
HTTPURL.parse/format 分别迁至新 uri 的 URL.parse/format；HTTPURL.parseQuery/formatQuery 分别迁至 FormQuery.parse/format。URLParts 与 URLQueryEntry（迁至 QueryEntry）的旧字段、校验、规范化、SDK 错误和预算保持。URI 通用视图用于新相对引用场景，不能冒充旧视图的无差异更名。两视图只复用同一语法叶子，派生投影不复制算法。
本RFC将来若移除旧公开工具面，必须按 breaking cutover 处理：采用另行获批的独立 major/ABI baseline 切换，或明确现行治理特批；仅凭 private 标志或普通 minor 版本不能执行。当前接受不包含此项，`abi_breaking` 触发未获批准。产品 semver 仍由唯一版本源分配，本计划不指定版本；另批前保持旧 active HTTPURL 接口、固定包和 receipt 不变，URI 只作为隔离候选。
首期URI相对引用（path-noscheme）必须支持；延期的rootless/opaque仅指带scheme形式。

获批准入写集与原始HTTP输入安全边界见本文件appendix，属于同一决策的必需条件。
## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 继续仅暴露 HTTPURL | 否 | 无迁移成本 | 地址消费者继续绑定 HTTP unit，相对引用无独立归属 | 不满足已确认消费边界 |
| 新模块复制原算法 | 否 | 初期接线短 | 双真源与语义漂移 | 违反唯一实现 |
| HTTP 跨 URI C ABI 调用 | 否 | 表面复用简单 | 违反 multi-wasm 和模块边界 | 不准引入 |
| 独立 URI API 加同源纯值内部叶子 | 是 | 无 I/O 独立消费且保持同一算法 | 需要明确复用边、baseline 和迁移门 | 在本 RFC 获批后实施 |
| 将 HTTP/WS/TLS 报文解析统一重写 | 否 | 名称看似统一 | 重做已选封装并扩大风险 | 与地址解析职责无关 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

地址包与网络 I/O 依赖解耦，TS/C++ 共享同一解析语义；相对引用有明确 owner。收益是依赖边界可核实，不在无测量时声称体积或性能提升。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

公开面迁移可能破坏现有消费者；内部叶子复用可能被误接为跨 C ABI 调用；归一可能掩盖资源原始输入；新增模块及依赖边尚未获准。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

G0冻结 exact-set 消费者与兼容基线；按版本阶段切换并保留旧固定包；source/symbol/WASM imports 门禁证明无跨 unit 调用；同向量保留旧 HTTP 行为并单列新 URI 语义；RFC未accepted前只准文档/只读。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/uri-rfc-gate: 本次接受只授权无Provider URI准入、共享纯值源码边与本仓隔离候选；HTTPURL旧面移除及breaking版本/ABI切换必须另行获批; bind=feature/uri-admission
- policy/uri-one-core: 解析算法只保留同源内部叶子，不复制或跨unit调用C ABI; bind=feature/uri-single-core
- policy/uri-frozen-artifacts: 接口迁移采用新候选，不覆写冻结版本或伪造receipt; bind=feature/uri-admission

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted（限范围）；无Provider URI模块准入与network_http→uri共享纯值源码边已批准；HTTPURL旧面移除和breaking版本/ABI切换未批准。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按现有生成、构建和交付链实施本仓隔离 URI 候选并验证无 Provider 依赖；保留 HTTPURL 旧接口、固定包与 receipt。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

维护者于 2026-12-05T12:14:25+08:00 仅批准无 Provider URI 模块准入、network_http→URI 共享纯值源码边及本仓隔离候选开发/验证。RFC-0038 已接受，机器触发限定为 new_module,module_dependency。HTTPURL 旧公开面移除、完整breaking消费者迁移、独立major/ABI baseline或治理特批均未批准；当前版本2.10.1未找到绑定ABI baseline，候选版本身份须走Plan0046正式参数，本次未分配版本。URI源码、注册、构建、矩阵和独立消费者产品验收尚未实施。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.2.0 | 2026-12-05 | 记录受限准入批准：无Provider URI及共享纯值源码边获准，HTTPURL breaking移除与版本/ABI切换另批。
- 0.1.0 | 2026-12-05 | 提出URI独立单元、同源叶子复用与HTTPURL版本迁移，保持proposed。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/uri-admission: partial: 独立单元、依赖边和接口迁移仅提出，未批准或实施; type=doc; files=docs/rfc/RFC-0038-uri-url-module.md; tests=docs/rfc/RFC-0038-uri-url-module.md
- feature/uri-single-core: pending: 同源内部叶子与双轨交付待实施; type=code; files=docs/rfc/RFC-0038-uri-url-module.md; tests=docs/rfc/RFC-0038-uri-url-module.md

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/uri-bounded-maintainer-admission: pass: OFSL维护者仅批准无Provider URI准入、network_http→URI共享纯值源码边及本仓隔离候选开发/验证；HTTPURL旧公开面/固定包保留，abi_breaking与旧面移除、breaking版本/ABI切换未获批准；不代表产品实现或运行验收通过; covers=policy/uri-rfc-gate,policy/uri-one-core,policy/uri-frozen-artifacts; reviewed=OFSL-maintainer; datetime=2026-12-05T12:14:25+08:00
- test/uri-rfc-proposal: pending: 本轮仅RFC草案，维护者批准和产品门禁未执行; covers=policy/uri-rfc-gate,policy/uri-one-core,policy/uri-frozen-artifacts; reviewed=方案编写者; datetime=2026-12-05T04:30:00+08:00

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

[RFC3986](https://www.rfc-editor.org/rfc/rfc3986.html)；[RFC9112](https://www.rfc-editor.org/rfc/rfc9112.html)。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

[OFSL 架构与 RFC 触发项](../architecture/OFSL-Architecture.md)；[URL Core](../../cpp/core/network_http/network_http_url.cpp)；[旧 URL Native 向量](../../tests/network_http/native/url_differential_fixture.hpp)；[Network 交付计划](../network/plan/0010-network-production-capability-expansion-plan.md)。

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### admissionOwner [获批后的唯一准入写集]
当前不改白名单或registry；RFC正式accepted后，由URI准入批次的同一负责人同步docs/architecture/SPEC-Modules.md的唯一模块白名单、必要架构导航及ofsl/registry/modules.json，再按原注册/生成/构建链晋升。RFC、声明接线和定向行为门通过后，仅在隔离候选晋升 active，继而验收正式组件包。固定槽提升及外部消费切换仍需各自门禁。

### rawHttpInput [原始HTTP输入安全边界]
HTTP请求发送链必须先对原始scheme执行现有校验，再使用共享语法叶子；不得先lower-case/归一后绕过HTTPCore既有大写HTTPS拒绝规则。URL.parse的纯解析规范化输出不替代HTTP发送授权、TLS或原始输入校验。保留原Native差分fixture的该项安全RED。

### abiProbe [新旧 ABI 的长度探测]

旧 HTTPURL C ABI 的原始探测在退役前保持原规则。新模块沿 SPEC-CAPI §13.3.1 及原生成 ABI 投影，普通同步 anchor 必须返回符合合同的状态，结构化输出复用原 canonical 输出桥。两边的原始 ABI 和 SDK 验收按[需求错误表](../uri/spec/0001-uri-url-requirements.md#errormatrix-错误码与abi探测合同)分别验证。
