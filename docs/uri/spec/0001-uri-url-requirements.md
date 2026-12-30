---
id: ofsl-uri-url-requirements
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: draft
module: uri
version: "0.1.0"
datetime: "2026-12-04T20:26:51.174Z"
---

# title [独立 URI 与 URL 地址解析模块的场景需求、语义边界、优先级及双轨验收规格]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

定义独立纯计算地址模块的必需范围、现有代码复用、接口语义和仓内验收；本稿不是模块准入或产品完成证明。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围与边界 |
| `requirements` | 需求定义 |
| `structuredRules` | 约束规则 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |
| `architecture` | 技术架构 |
| `interfaces` | 接口定义 |
| `references` | 参考文档 |
| `principles` | 设计原则 |
| `relations` | 系统关系 |
| `extensionPolicy` | 扩展机制 |
| `appendix` | 附录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL 架构](../../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

让只需地址处理的 TS/C++ 消费者可以独立消费同一 Native/WASM 解析语义，不承担 HTTP I/O Provider；将地址解析与文件权限、网络报文、宿主启动、业务路由分开。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

现有 `network_http.HTTPURL` 已提供 parse/format/parseQuery/formatQuery，Core 位于 `cpp/core/network_http/network_http_url.cpp`；其入口要求 `scheme://` 和非空 host。Native Network 构建会进入共享 Provider 依赖链。既有功能与测试必须复用，不能从零重写。ORM 已有 17 个受管端点，不是本批待建能力。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 契约、Compiler/Generator、Core、SDK、构建与验收维护者；后续 OFSC/OFSUI 的消费者维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本轮只编写受管文档，不实现代码、不修改 registry、不改产品版本、不安装依赖、不修改冻结包、不做 MVC 整合、不跨仓接入 OpenFSN-AI。RFC 未 accepted 前不得进入产品实现。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

| 类别 | 范围与结论 |
|---|---|
| 必须 | 独立 contract unit 与 TS/C++ SDK；Native/WASM 同源；绝对层级地址、相对引用、基址解析、保守归一和现有 Query 行为；固定版本独立消费 |
| 保留复用 | HTTPURL 现有算法/向量/差分基准、OFSTD UTF-8、原生成/构建/矩阵/包交付链、filesystem 受控 URI 与 Runtime 资产 resolver |
| 后续候选 | 带 scheme 的 rootless/opaque URI、IRI/IDNA、完整 WHATWG URL 兼容、URI 模板/路由匹配；仅有明确消费者和单独合同后纳入 |
| 延后整合 | OS 协议注册与浏览器唤起 APP、OFSUI 页面、OFSC 业务分派、应用装配与跨仓消费 |
| 本批排除 | 新 ORM、通用 MVC/Router/RPC、自研 HTTP/WS/TLS wire parser、任意 URL 下载执行、普通浏览器 raw TCP/UDP 伪装为 Native；HTTPURL旧公开面/固定包移除及breaking版本/ABI切换另批批准后再做 |

排除只表示本批不新增，不授权删除已有功能。网络原定范围仍由原计划承接，不因本规格改写其状态或门槛。
## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [ ] R01：纯值地址处理不联网、不访问磁盘、不启动程序、不加载代码，无 Provider、secret 或权限弹窗副作用。
- [ ] R02：解析绝对层级 URI 与相对引用，包括 path-relative、root-relative、network-path、query-only、fragment-only 和空引用；不猜测 scheme/host，不自动补业务意义。
- [ ] R03：结构化结果区分字段缺失与空字段，保留原始转义分量；空 query/fragment 与缺失不得混同，重复 Query 键和顺序不得丢失。
- [ ] R04：`resolve` 以明确绝对基址和引用按 RFC 3986 §5 合成结果；只在此显式操作执行规定的路径段合并。解析不得先抹去 filesystem 需要审查的原始输入。
- [ ] R05：普通 `format` 不隐式解码、移除路径段或套用 HTTP 默认端口。显式语法级 `normalize` 仅将 scheme ASCII 小写和合法 percent triplet 的十六进制字母大写，不解码保留字符、不改变 Query 顺序、不实施 scheme 专属 host/port 策略。
- [ ] R06：首期 FormQuery 编解码保持既有 HTTPURL Query 合同：可选前导`?`、`+`解码为空格、UTF-8/percent校验、有序重复键、flag空值和格式化`%20`/`flag=`由原测试冻结；一般 URI.query 保持原始字符串，不自动套用 form 规则。
- [ ] R07：非法字符/UTF-8/percent、结构错误、超预算与不在首期范围的带 scheme rootless/opaque URI（如 mailto:a@b；不包括必须支持的 path-relative 引用） 明确失败；沿用现有错误注册表，不擅增全局错误码。不得将超限截断成成功。
- [ ] R08：地址/Query字符串输入与字符串结果各限65536 UTF-8字节，Query项上限4096；结构化JSON输入载体上限256 KiB，输出载体上限512 KiB。输入和输出载体预算不得混同；512KiB须由固定schema及现有输入/项数上界证明不收紧旧合法输出，失败阻断迁移，不裁剪数据。
- [ ] R09：`miniapp://` 仅表示小程序地址；本模块不判断安装、身份、capability 或执行资格。`appfile/datafile/osfile` 的根、grant 和安全解析仍归 filesystem，必须接收原始输入。
- [ ] R10：TS/C++、Native/WASM 使用同一契约和算法，同向量校验真实返回值/错误；不引入 Node SDK target，不合并 multi-wasm 实例或传递跨实例句柄。
- [ ] R11：以同仓独立消费者完成解析包验收；只有 URI 依赖闭包，不链接 Network I/O Provider。没有 OFSC/OFSUI checkout 也可验证。
- [ ] R12：HTTPURL 原公开接口的迁移必须通过独立候选、消费者清单、基线差异和切换门；历史固定包保持原字节/身份，不能静默替换。
- [ ] R13：仓内 HTTPS/SSE 字节流和 WS 场景用于后续 Network 组合验收，不能冒称 URI 算法测试，也不引入聊天或模型厂商业务。
- [ ] R14：同一 uri 单元提供 URL.parse/format 绝对 URL 兼容视图，精确保留原 HTTPURL 的 URLParts、非空 host、uint16 port、host 校验、默认端口折叠、dot-segment/空 path 行为以及 SDK 可见错误和预算。迁移至新 C ABI 时沿原生成探测合同。URL/URI 视图共用同一语法叶子，视图层仅投影或执行各自明确策略，不复制 parser。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/uri-value-only: R01/R05/R09 的无副作用和 owner 边界必须保持; bind=feature/uri-contract
- policy/uri-parity: R02至R08及R10按同向量校验TS/C++与Native/WASM; bind=feature/uri-contract
- policy/uri-migration: R11/R12按固定候选和独立依赖闭包验收，不覆写旧包; bind=feature/uri-migration

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/uri-contract: pending: 本规格为草案，URI 模块与双轨能力尚未实施; type=code; files=docs/uri/spec/0001-uri-url-requirements.md; tests=docs/uri/spec/0001-uri-url-requirements.md
- feature/uri-migration: pending: 原接口迁移和固定包消费者尚未实施; type=code; files=docs/uri/spec/0001-uri-url-requirements.md; tests=docs/uri/spec/0001-uri-url-requirements.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/uri-product-not-run: pending: 本轮仅需求文档，未运行新模块产品测试，不声明模块准入或交付; covers=policy/uri-value-only,policy/uri-parity,policy/uri-migration; reviewed=方案编写者; datetime=2026-12-05T04:30:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

draft；RFC-0038已受限accepted，无Provider URI与共享纯值源码边准入通过；本仓隔离候选获准，产品实现尚未开始。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

将已批准范围落实为无Provider隔离URI候选及仓内验收，同时保留旧HTTPURL公开面、固定包与receipt；breaking切换需另行批准。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

维护者已批准无Provider URI模块准入及network_http→URI共享纯值源码边，并授权本仓隔离候选开发/验证。HTTPURL旧公开面和固定包继续保留；完整消费者对账、旧面移除及breaking版本/ABI切换另批。需求、DSL、Core、SDK、产物和运行验收尚未实施；本规格不把准入文档通过写成产品能力通过。记录时间 2026-12-05T12:28:40+08:00。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.1.0 | 2026-12-05 | 建立独立地址解析需求草案，冻结首批场景、延期项与双轨验收边界。

## architecture [技术架构]
> 要求：给出结构视图：模块划分、数据流转、信任边界。可用文字描述或列表代替图示。

受限 TS 契约 → 原 Compiler/IR/单次 Verify/IDL → 原 Generator → C ABI/TS/C++ SDK → 唯一 URI Core → Native/WASM。新增 `uri` 是拟议 contract unit，不带 I/O Provider。HTTP 内部的纯解析复用和公开接口迁移由 RFC 定义，不能跨 unit 调另一模块 C ABI。

## interfaces [接口定义]
> 要求：定义对外接口的输入、输出、错误码与约束条件。

以下为待 RFC 准入的接口合同方向，不是已支持 API；具体 DSL 名称与 ABI baseline 必须在 G0 冻结。

| 拟议面 | 输入/输出与语义 |
|---|---|
| URI.parse | string → URIReference；首期只接受绝对层级地址或相对引用 |
| URI.format | URIReference → string；严格组装，不隐式执行策略归一 |
| URI.resolve | base:string、reference:string → string；基址必须绝对，按 RFC3986 §5 |
| URI.normalize | string → string；只执行 R05 的显式语法级保守规则 |
| FormQuery.parse / format | string ↔ 有序 QueryEntry 数组；保持旧 Query 向量语义 |
| URIReference | scheme:string\|null、authority:string\|null、path:string、query:string\|null、fragment:string\|null；null 与空串有区别，分量保留转义 |

原 `URLParts` 的 host、uint16 port、HTTP 默认端口和原规范化行为属于兼容 HTTP 视图，不强塞进通用 URIReference。旧 HTTPURL 与新 URI 的结果不是简单更名；迁移说明必须列出这些差异。纯计算面 `requires=[]`，不增加 resource、callback 或共享句柄；跨边界复合值沿现有 JSON codec 和 allocator 规则。

### urlCompatibility [既有绝对URL视图与四方法映射]

| 原公开方法 | 新 uri 单元入口 | 必须保持 |
|---|---|---|
| HTTPURL.parse | URL.parse | URLParts 字段、host/port 校验、规范化、错误与旧预算 |
| HTTPURL.format | URL.format | 原绝对URL格式化、默认端口/路径行为与错误 |
| HTTPURL.parseQuery | FormQuery.parse | 原 `URLQueryEntry` 的字段迁至新 `QueryEntry`，保持顺序、plus/UTF-8 与空值行为 |
| HTTPURL.formatQuery | FormQuery.format | 原编码行为与旧预算 |

URL.parse/format 是绝对 URL 兼容语义视图；URI.parse/format 是保留转义分量的通用语法视图，两者不能互相隐式替代。旧 `URLParts` / `URLQueryEntry` 的字段随公开工具面迁至 uri，不能要求消费者另写 authority parser。URI-only 制品不带 Network Provider；Native 差分测试可显式使用既有 libcurl 测试基准，它不是制品运行依赖。
首期不支持的是带scheme的rootless/opaque形式；RFC3986 path-noscheme 的相对路径属于必须项。

附录errorMatrix和carrierCases属于本接口的必需合同。
## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

[RFC3986 通用 URI 语法及引用解析](https://www.rfc-editor.org/rfc/rfc3986.html)；[RFC9112 HTTP request-target](https://www.rfc-editor.org/rfc/rfc9112.html)。本规格不宣称 RFC3986 全覆盖或 WHATWG URL 等价。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

[HTTPURL 契约](../../../ofsl/dsl/modules/network_http/network_http.ofsl.ts)；[解析 Core](../../../cpp/core/network_http/network_http_url.cpp)；[文件 URI 决策](../../filesystem/decision/0001-filesystem-uri-permission-boundary.md)；[原 Batch4 计划](../../_cross-module/plan/0008-batch4-fullstack-primitives-and-dag-gate-plan.md)。

## principles [设计原则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

只维护一份解析算法；显式解析/归一/执行分离；不给 scheme 自动附加权限；输入预算和错误可判定；现有正确向量不放宽。

### carrierBound [Query载体预算证明]

预算说明：对最多4096个QueryEntry，现有JSON每项固定开销至多21字节，连同分隔符保守按22字节/项加两字节数组外壳计。所有键值的UTF-8总字节不大于65536字节原输入（percent解码不会增大），每字节最坏按6字节转义计，故载体上界为6×65536+22×4096+2=483330字节，小于524288字节；此界也覆盖flag没有等号的形式。44000个U+0001示例按当前codec应为264024字节。其他固定schema输出另按字段开销核对，不能仅用此Query证明代替。
`NOT_SUPPORTED` 属于语义拒绝，指针守卫与长度探测属于 ABI。新接口以 [SPEC-CAPI §13.3.1](../../architecture/SPEC-CAPI.md) 为准。原 Generator 投影调用 Core anchor，anchor 复用现有 canonical 输出桥来实现结构化输出，并让字符串输出遵守同一 probe 合同。历史 HTTPURL 按原实现回归。

### rawProbeVectors [原始 ABI 探测向量]

旧 `parseQuery("")` 的载体为 `[]`（2 字节），探测回 `-3`；旧 `formatQuery([])` 结果为空，探测回 `OK` 和 0。新入口均回 `OK` 和对应长度。非空短缓冲验 `-3`、所需长度及原缓冲区字节不变。

## relations [系统关系]
> 要求：说明本规格与相邻系统、运行时依赖或 Trust Loop 等协作关系。可用表格列出依赖类型与边界；禁止与 architecture 槽位重复整段技术拓扑。

filesystem 继续拥有受控资源策略；network_http 拥有 HTTP 请求 URL 的 scheme、host/port 和发送限制；Runtime moduleLoading 拥有物理资产选择链；platform/宿主拥有外部启动；OFSC 拥有业务路由；OFSUI 拥有界面。ORM 只作为已有基础能力引用，本批不改。

## extensionPolicy [扩展机制]
> 要求：说明契约或实现的扩展路径：允许变更的位置、PR/CI 流程、禁止行为（如运行时注入、双 SSOT）。

先提交 proposed RFC，accepted 后才能改 DSL/registry/Core/SDK。首期以已有解析 Core 为迁移起点，不新增第三方依赖；若发现现有实现无法满足合同，先报告具体缺口并做正式复用评估，不猜测补丁。带scheme rootless/IRI/模板等扩展单独评估，不作为隐式 fallback。

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### acceptanceExamples [首批独立预期示例]
以下是待实施向量，不是本轮运行结果。resolve基址为`https://a.example/b/c/d;p?q`。

| 操作/输入 | 独立预期 |
|---|---|
| resolve：`g` | `https://a.example/b/c/g` |
| resolve：`../g` | `https://a.example/b/g` |
| resolve：`//h.example/x` | `https://h.example/x` |
| resolve：`?y` | `https://a.example/b/c/d;p?y` |
| resolve：空引用 | 基址保持不变 |
| normalize：`HTTPS://EXAMPLE.COM:443/a/../b?x=%2f` | `https://EXAMPLE.COM:443/a/../b?x=%2F`；不套HTTP视图策略 |
| URI.parse：`miniapp://demo.example/p?q=a+b` | query保留`q=a+b`；无启动/授权副作用 |
| FormQuery.parse：`q=a+b&flag` | 有序值`q=a b`、`flag=空串`；格式化沿旧向量 |

还须覆盖65536/65537字节边界、4096/4097项边界、非法percent/UTF-8、空query/fragment与缺失差异；使用独立预期，不能按实现输出回填向量。

### errorMatrix [错误码与ABI探测合同]

| 类别 | 精确status与边界 |
|---|---|
| URI/URL语法、结构、UTF-8、percent或字段非法 | OFSN_ERR_INVALID_ARG (-2)；FormQuery保留旧数据字符规则，不把URI字符限制扩大到form数据 |
| 首期不支持的带scheme rootless/opaque形式 | OFSN_ERR_NOT_SUPPORTED (-5)；未知层级scheme仍可做纯语法解析，不获得执行权限 |
| 字符串、JSON载体、Query项数预算超限或bad_alloc | OFSN_ERR_RESOURCE_EXHAUSTED (-6) |
| ABI必需指针为空，或空buffer配非零容量 | OFSN_ERR_NULL_PTR (-1)，不解引用无效指针 |
| 旧 HTTPURL C ABI：有效非空结果以 `outBuffer=nullptr, outCapacity=0` 探测 | `BUFFER_TOO_SMALL (-3)`，填写所需字节数。旧有效空结果探测为 `OK` 且填 0。 |
| 新 URI 公开面：有效结果以 `nullptr, 0` 探测 | `OK` 并填写所需长度，沿 SPEC-CAPI 两阶段合同。 |
| 提供非空输出缓冲区但容量不足 | 旧新均为 `BUFFER_TOO_SMALL (-3)`，填写所需长度。 |
| 未预期异常 | OFSN_ERR_INTERNAL (-999)，不得伪造成功或自动修复 |

业务数据缓冲区不得部分写入。两种 ABI 按各自原入口检查指针、输入与输出预算。两套原始 ABI 向量分别断言探测状态、长度与缓冲区；TS/C++ 向量只比公开值和业务错误。

### carrierCases [载体预算与序列化扩张向量]
源码核对表明旧256KiB限制用于结构化输入，urlQueryParse输出没有同名256KiB门；不能误写成兼容输出预算。新512KiB输出上界须核对固定JSON字段开销和最坏6倍字符串转义，证明覆盖现有64KiB输入/4096项合法结果。
- FormQuery.parse输入`q=%00`应为INVALID_ARG：现有UTF-8 helper拒绝解码NUL，不能用它伪造载体超限测试。
- FormQuery.parse输入为`q=`加44000个U+0001：沿旧form字符规则解码成功；JSON转义载体大于256KiB且小于512KiB，值字符数和两阶段输出必须正确，不得误拒绝为256KiB超限。
- 结构化ABI输入载体262144/262145字节分别核对边界与RESOURCE_EXHAUSTED；可用固定合法值加JSON空白构造，若codec不接受该空白形式则边界内按其语义返回，超界必须在解码前拒绝。两种边界不使用字符串超限代替。
- 输出预算上界做源码计数和扩张用例，不为不可达路径伪造输入或放宽已有输入上限。
