---
id: ofsl-rfc-0037-config-module
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: config
version: "0.3.0"
datetime: "2026-12-05T12:12:55+08:00"
rfc: "0037"
title: config-module
created: "2026-12-05"
owners: OpenFSN
approvers: OFSL-maintainer
triggers: new_module, module_dependency
related_prs: none
supersedes: none
superseded_by: none
---

# title [独立配置模块准入、JSON开源解析封装与既有双轨ABI及SDK链路复用]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

已批准新增独立 `config` 模块，普通 JSON 解析复用 OFSTD Collections Core，并沿用现有 OFSL 契约、生成及交付链提供运行时配置读取。Config→Collections 解析源码/DAG 边已获准；隔离候选尚未实施，Collections 内部 parsed value、节点计数与单源剩余预算入口仍待补足。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | RFC 治理入口 |
| `overview` | 需求、现状与边界 |
| `decision` | 模块、开源库、来源和查询语义 |
| `alternatives` | 已评估的复用路径 |
| `consequences` | 影响、风险与缓解 |
| `structuredRules` | 实施不可绕过的约束 |
| `featureList` | 本提案的准入项 |
| `acceptanceRecords` | 实际审查与批准状态 |
| `currentStatus` | 当前阶段与下一门槛 |
| `references` | 参考来源 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[RFC 索引](README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

提供可独立消费的跨平台配置基础能力，适合把配置文件、显式环境快照和内存默认值作为有序来源读取。公开能力通过 `.ofsl.ts` 进入原 Compiler / VerifyIRPass / Generator；Native 与 WASM 使用同一个 C++ Core。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前 `ofsl/registry/modules.json`、`ofsl/dsl/modules/` 和 `cpp/core/` 没有 `config` 模块。`packages/package-config` 是 OFSL 工程配置、版本和产物路径工具，不承担应用配置文档的运行时查询。Commons config 是 TypeScript 参考实现：`CompositeSource` 先声明者优先，`FileSource` 从注入取数端口读取 JSON，`ConfigManager` 区分缺失值与显式默认值。其包元数据为 `UNLICENSED`，本任务只参考行为与职责，不复制源码。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、模块实施者及 C ABI / C++ / TypeScript SDK 消费者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本轮提案覆盖 JSON 配置解析、有序来源、确定性路径查询、显式类型读取、原子替换和实例销毁，以及真实配置文件到查询结果的 Native / Web 消费流程。JSON 作为首批格式与 Commons 已有文件源一致。INI / TOML / YAML、远程配置中心、文件监听、自动环境扫描、变量插值、配置写回和加密存储不纳入当前提案；新增需求须明确扩充范围。本轮不修改 Commons，不新增业务配置中心，不恢复退役 SDK。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

### admission [准入与依赖]

| 项 | 决策及依据 |
|---|---|
| 新模块 | 独立契约单元及profile；命中`new_module`，批准前只准文档/只读。 |
| 普通 JSON | 共享 Collections 的 `Rfc8259Parser` 和 `CanonicalJsonValue`。验证其现有语义与预算。确有缺口时由 Collections owner 补内部入口，Native/WASM 共用，首期无需新增解析库。 |
| 依赖方向 | Config 向下复用 Collections 内部解析能力，经 RFC 准入写入现有 C++ DAG 和 CMake 源集。禁止跨 unit 调 C ABI、复制实现或向 SDK 公开解析内部入口。 |
| ABI 错误 | 复用含义相同的既有状态。Config 专有错误沿 DSL 与既有模块错误范围登记和生成。本提案不增加全局状态码。 |
| 文件来源 | filesystem公共ABI/生成SDK获取字节再按值输入；禁跨单元句柄、Core跨模块C ABI和第二Provider。network取得的公开文本亦可按值输入。 |
| 环境与交付 | 环境变量由宿主显式提供快照；active SDK仅`ts/cpp_sdk`，C ABI/Native/WASM always-emit，原pack/materialize/readback和版本槽不变。 |

### sourceSemantics [来源与查询语义]

来源优先级、路径和替换规则以[计划 contractSemantics](../config/plan/0001-config-module-implementation-plan.md#contractsemantics-来源与查询合同)为设计依据，获批后由唯一 `.ofsl.ts` 和 Config Core 承载。文件原始字节按值进入 Core。

### interfaceBoundary [接口、生命周期与边界]

公开面用 `ofsl/dsl/modules/config/config.ofsl.ts` 定义。拟议签名和双语消费示意见实施计划。

`create`建立空实例，`replace`完整校验后原子替换，失败保留旧状态。v2.1闭合request通过既有`canonical_input_max_bytes`在解码前限长，不增公共属性。实例独立，资源/关闭沿原生成合同，不承诺线程安全或增私有句柄表。内存操作`requires=[]`，文件授权由filesystem负责。

普通 JSON 语法、UTF-8、重复键及安全整数由 Collections 解释。Config 在解析结果上检查对象根和来源合同。ABI canonical JSON 继续由既有 codec 解释，SDK 只按生成契约传值。

原始字节、解析深度及节点、ABI 输入输出预算分开核对。完整校验通过才替换配置。错误仅含来源及类别，位置只使用现有入口可提供的信息。

### packageConfigBoundary [工程配置与运行时配置边界]

工程的openfsn.package.json、产品版本、路径和扩展校验仍以package-config为唯一入口；config只处理应用配置字节的解析与查询，不新增工程读取入口或复制工程schema/路径规则。package-config不依赖config产物加载自身，也不实现运行时分层查询。完整接口、双语示例和SSOT约束统一见[计划](../config/plan/0001-config-module-implementation-plan.md#packageconfigssot-package-config与config的ssot职责边界)，本RFC不重复维护示例。用户授权仅补充方案，不准产品开发。
### rfcNumber [编号与历史来源]

Git 提交 `bb9a2589f` 给 Storage 的 DAG 说明写入了 `RFC-0037`。该提交及本地可见 RFC 文件历史没有对应 Storage RFC。现保留本 Config 草案编号。Storage 的历史依据从 [Storage 计划 Batch 3B](../storage/plan/0001-storage-overview.md#acceptancerecords-验收记录)及[当时 DAG 记录](../../config/module-dependency-dag.json)追溯，不能引用本 Config 提案授权旧依赖。DAG 注释勘误归原 owner 在后续代码批次处理。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 独立 Config + 共享 Collections JSON Core | 是 | 同一解析和值语义，可复用现有预算和负例 | 需核对内部值入口及依赖接线 | 与已交付 JSON 语义同源。 |
| 直接用现有 canonical JSON 解析配置文本 | 否 | 无新第三方依赖 | 现有输入要求 canonical 拼写，普通缩进配置不是同一合同 | 不能用 ABI 序列化限制冒充配置文件格式。 |
| 另引 nlohmann/json | 否 | 成熟的普通 JSON 解析 | 当前缺少必须替换现有 Core 的证据，新增并存解析会分叉 | 发现不可复用的真实缺口后再由 Collections owner 提议统一路线。 |
| 引入 POCO Util 全栈配置系统 | 否 | 成熟的分层、视图与多格式配置 | 扩大 Foundation/Util/JSON 等依赖，附带当前未要求的宏展开和平台来源语义 | 参考其分层职责，不把另一套配置/运行时系统搬入 OFSL。 |
| 复制 Commons TypeScript 实现或分别写 TS/C++ | 否 | 门面上手快 | 无独立 C ABI，产生双语义实现，Commons 许可未授权复制 | 违反唯一 Core 和生成 SDK 约束。 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

应用获得一致的配置查询和来源优先级，Native / Web 不再各写解析逻辑；配置文件消费直接复用已有 filesystem 与权限链。crypto 作为生成绑定和交付示例，language 作为 JsonValue/resource 复用参考，不复制模块私有实现。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

R1：共享入口的预算及失败信息需核对。R2：父子键回落易被误解为深合并。R3：文件权限及跨 unit 传值需守住。R4：注册、矩阵及默认交付可能漏接。R5：ABI 输出预算可能小于输入文本预算。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

R1 用 Collections 现有向量和 Config 边界用例核实共享入口。R2 同向量覆盖显式 null、低层补值及整对象读取。R3 用原 filesystem SDK 实测文件授权和失败清理。R4 按原模块接入指南读回各环。R5 由 Core 在发布状态前验证输出预算。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/config-admission: RFC accepted 与用户实施授权前仅允许方案和只读核证; bind=feature/config-admission
- policy/config-single-core: 普通JSON复用Collections内部解析Core，Config只负责配置语义，Native/WASM共用Core，SDK由现有Generator派生; bind=feature/config-admission
- policy/config-value-boundary: 复用OFSTD共享载体与既有资源/allocator合同，文件经filesystem原权限链按值输入，禁止跨单元句柄和第二Provider; bind=feature/config-admission
- policy/config-explicit-semantics: 来源按顺序逐路径查询，存在null不回落，严格类型错误不吞错，失败replace保持旧状态；默认点路径与显式RFC6901入口归一到同一查询; bind=feature/config-admission
- policy/config-budget-and-data: 在构建完整配置前执行预算，重复键及不安全整数拒绝，错误不得包含配置值或原文片段; bind=feature/config-admission
- policy/config-real-acceptance: 注册、生成、矩阵、构建、版本包和独立消费者沿原模块接入指南，记录仅覆盖实际执行范围; bind=feature/config-admission

## featureList [功能清单]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/config-admission: partial: 独立config模块、开源解析封装及既有双轨交付链准入待批准; type=doc; files=docs/rfc/RFC-0037-config-module.md,docs/config/plan/0001-config-module-implementation-plan.md; tests=docs/rfc/RFC-0037-config-module.md

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/config-maintainer-admission: pass: OFSL维护者正式批准独立Config模块准入及唯一Config→Collections共享解析源码/DAG边；仅解除该准入阻断，不代表实现、产品验收或发布通过; covers=policy/config-admission; reviewed=OFSL-maintainer; datetime=2026-12-05T12:12:55+08:00
- test/config-admission-review: pending: 方案已完成独立只读定向复审，点路径体验、严格UTF-8字节输入、ABI预解码与输出预算修订已纳入，未发现阻止方案交付的缺口；维护者准入尚待决定，本轮仅方案，未开发代码、引入依赖或运行产品测试；仓库定向审计因既有治理配置保护被阻塞，不代表本RFC已获批准; covers=policy/config-admission,policy/config-single-core,policy/config-value-boundary,policy/config-explicit-semantics,policy/config-budget-and-data,policy/config-real-acceptance; reviewed=主控与独立方案审查; datetime=2026-12-05T03:56:27+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted；维护者已批准独立 Config 模块及唯一 Config→Collections 边；候选尚未实施。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按原 Compiler、Generator、Collections Core 及双轨交付链实施本仓隔离 Config 候选，补齐 G1—G5 的实际行为与平台证据。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

维护者于 2026-12-05T12:12:55+08:00 正式批准独立 Config 模块准入及唯一 Config→Collections 共享解析源码/DAG 边，RFC-0037 已接受。技术缺口仍在：Collections 当前 Core facade 无 Config 所需的内部 parsed value、实际节点计数与单源剩余预算入口，需由 Collections owner 沿现有 parser 补足。随后还须完成 Config 查询/替换、filesystem 经受管入口按值输入、Windows Native/Linux Native/Web 同向量、原构建/包链与独立消费者验收。当前产品代码、注册、构建和产品测试未实施。

## references [参考资料]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

- 本地行为参考：`<openfsn-commons-root>/packages/config/src/`，只读，未复制源码。
- [POCO LayeredConfiguration](https://docs.pocoproject.org/current/Poco.Util.LayeredConfiguration.html) 与 [JSONConfiguration](https://docs.pocoproject.org/current/Poco.Util.JSONConfiguration.html)：参考分层来源和结构化查询职责，不引入 POCO。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

[OFSL 架构](../architecture/OFSL-Architecture.md)约束主链。[Collections DSL](../../ofsl/dsl/modules/collections/collections.ofsl.ts)和[普通 JSON Core](../../cpp/core/collections/collections_json.hpp)拥有解析合同与实现。[Config 计划](../config/plan/0001-config-module-implementation-plan.md)负责需求细节及验收。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.3.0 | 2026-12-05 | 记录维护者批准Config模块及Config→Collections边；实现、Collections内部值/节点计数入口与双轨验收仍待完成。
- 0.2.0 | 2026-12-05 | 补充工程配置与运行时配置的SSOT边界并链接Plan接口示例；保持proposed，不授权产品开发。
- 0.1.0 | 2026-12-05 | 建立独立config模块准入草案；实施及开源封装开发前确认待维护者决定。
