---
id: ofsl-platform-v2-api-contract
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: draft
module: platform
version: "1.2"
datetime: "2026-09-28T08:28:24+08:00"
---

# title [platform V2 原生系统信息 API 契约]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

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

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[系统API附加实施计划](../plan/0001-platform-v2-native-api-implementation-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

把 platform 的跨平台系统、硬件、环境和受授权设备标识能力固化为可生成的 V2 契约，复用现有 Compiler、Generator、C ABI、Runtime/PAL 权限和错误体系，禁止实现阶段自行增加字段、权限模型或身份策略。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

原 platform 方案只有边界和门禁，没有足够细的 API、字段、平台限制和验收矩阵。后续新增模块需要验证 DSL→IR/IDL→Generator→C ABI/SDK→Core/Provider→Native/WASM 编译链，因此本 Spec 将公开面拆成 25 个可逐项验收的操作。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL Compiler/Generator、C++ Core/Provider、C ABI、TypeScript WASM SDK、C++ SDK、Native/WASM 测试和后续维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

纳入只读、一次性、受授权的系统与设备信息采集；不纳入业务设备绑定、防作弊策略、稳定合成指纹、后台监控、热插拔订阅、输入事件采集、蓝牙扫描、摄像头/麦克风数据流、原始 OS 句柄、跨模块 resource 引用或新第三方依赖。Android、iOS、Windows、Linux、macOS 和浏览器能力必须按事实标记 PARTIAL/NOT_SUPPORTED，不能补造数据。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

| 范围 | 约束 |
|---|---|
| 单一契约 | P001—P025为本版完整操作集；无新第三方硬件库 |
| 公共投影 | publicOwner=platform下独立PascalCase类；C仅由显式subject/verb生成；publicMethod与内部dslFunction分别声明 |
| 复用 | 既有Compiler、Generator、Runtime权限、错误、序列化和SDK；Core不解释context |
| 状态 | scope与25项DSL是待实现提案，不是现有注册或产品支持声明 |
| 真源分工 | 本文拥有字段/签名；[验收矩阵](0002-platform-v2-acceptance-matrix.md)拥有测试和最低宿主要求；父计划拥有实施批次 |

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

本文为platform v2 API契约入口。[API逐项实施明细](../plan/0002-platform-v2-api-details-plan.md)是本文不可分割的唯一字段/签名附件，固定P001—P025、具体类型、业务参数、auth首参数、dslFunction/publicMethod/subject/verb/C符号、scope、OS候选与限制。不得仅阅读本摘要实现。

权限复用现有OfslContext与DSL requires→IR/IDL→生成C glue→ofsn_context_has_permission，不在Core解析context。顶层和字段issue code复用ofsl/registry/errors.json；字段reason只是可用性标签。敏感变量、当前进程参数/工作目录和标识独立授权，首版无缓存、不记录或自动上传原值，不提供指纹或业务绑定策略。

所有方法业务query/options显式传入，null由Core按明细归一为0/256；非null对象缺字段拒绝。普通maxAgeMs0..60000、list maxItems1..4096；敏感maxAgeMs只允许0。列表截断是成功，ABI字节buffer不足才是-3。

TS async与C++sync使用同一Core及规范语义；25项操作各自只保留 IDL `cSymbol` 的唯一C入口，非空 `requires` 在同一签名首个非 owner 位置接收 auth。公开面只能从DSL生成；字段/枚举/单位和默认行为以附件为准，增删变更先修订附件及[验收规范](0002-platform-v2-acceptance-matrix.md)。

本轮审计补全输入null的wire表达、结果计数类型、单次观测边界及混合失败规则，精确定义仍仅在API明细维护。明细使用逻辑/IDL类型记法，不能直接当作可编译DSL；G1须由现有类型登记和Compiler/Generator读回验证。G0须先冻结输出预算及现有链路准入缺口，未批准的预算或公共面不得由实现代理自行补定。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/api-closed: 只实现P001—P025及本文类型字段；变更先修订本文和验收矩阵; bind=feature/api
- policy/auth-reuse: 每方法非空requires经生成glue授权；Core不读context；既有OfslContext和错误registry为唯一来源; bind=feature/api,feature/security
- policy/no-sensitive-cache: 敏感信息显式授权且无缓存/日志/自动上传；不提供指纹或绑定策略; bind=feature/security
- policy/host-truth: 不能用空列表、默认值或OTHER伪装权限拒绝和不支持；按验收最低宿主矩阵交付; bind=feature/host
- policy/projection: publicOwner/publicSubject/publicVerb/publicMethod/dslFunction显式冻结，thread_safe=true，@ofsl.file.resource_thread_safety=none，25个基础与with_auth C入口由Generator生成; bind=feature/api

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/api: pending: 实现25项契约与生成公开面; type=code; files=ofsl/dsl/modules/platform/platform.ofsl.ts; tests=tests/modules/platform/platformApiContract.test.mjs
- feature/security: pending: 复用现有授权与错误并完成敏感拒绝验收; type=code; files=cpp/core/platform; tests=tests/modules/platform/platformPermissionContext.test.mjs
- feature/host: pending: 实现五Native宿主和浏览器可用子集; type=code; files=cpp/pal/platform; tests=tests/modules/platform/platformCrossLanguageVectors.test.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/api-implementation: pending: 全部测试入口、向量和判据集中于验收矩阵，所列tests路径为计划新增，本次未运行实现测试; covers=policy/api-closed,policy/auth-reuse,policy/no-sensitive-cache,policy/host-truth,policy/projection; reviewed=Codex; datetime=2026-09-07T16:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

contract-draft

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

完成 platform V2 API、权限、错误、平台限制和可执行验收项的冻结前草案，为后续 DSL/IR/IDL 和 Provider 实现提供单一输入；当前不宣称代码或运行时完成。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

本文固定25项API、具体字段、公共投影、授权和错误以及宿主限制；只完成文档，DSL、Core/PAL、运行时和消费者验收均待实施。实现必须同时读取附加计划和验收矩阵，禁止凭聊天摘要补语义。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.2 | 2026-09-28 | 对齐 RFC-0028：25项操作各自仅保留同一 cSymbol 条件 auth 签名，不再规划双入口。
- 1.1 | 2026-09-07 | 审计澄清逻辑类型与DSL、null输入、观测/错误及输出预算前置；明细仍为唯一字段真源，未实施。
- 1.0 2026-09-07: 新增 V2 原生系统 API 契约草案；继承 platform 原方案的单一 Core、PAL 隔离、DSL 权限声明、现有错误和双轨交付边界。
