---
id: ofsl-platform-v2-acceptance-matrix
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: draft
module: platform
version: "1.1"
datetime: "2026-09-07T09:27:34.967Z"
---

# title [platform v2 逐API与跨平台验收矩阵]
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

为25项platform API锁定具体成功、边界、拒绝、字段、双轨和消费者判据，防止开发者增加第二套契约或用降级掩盖未实现。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

本轮是文档规划。当前已有Compiler、Generator、Runtime权限/错误、profile与matrix入口可以复用；platform尚未接入该完整交付链。下列测试文件是计划新增，不是已经运行的测试。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

契约、Core/PAL、SDK、C ABI、构建和测试开发者，以及独立审阅者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

Native覆盖Windows/Linux/macOS/Android/iOS，TS/WASM覆盖Chrome/Firefox/WebKit。假PAL、真实系统、编译链接、包消费和release分别留证据。无工具链或真机为blocked，不安装软件、不声明已实现。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

[API契约](0001-platform-v2-api-contract.md)是签名、字段、scope与枚举的唯一源。以下P001—P025只固定输入向量与断言；字段逐项集合必须精确等于API契约和同源DSL/IDL读回，不可按本表描述另发明字段。每项静态SDK方法首参数均为既有OfslContext；业务参数在其后。

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

本文为platform v2验收入口。[逐项验收实施明细](../plan/0003-platform-v2-acceptance-details-plan.md)是本文不可分割的唯一测试明细附件，包含25项具体用例、十个计划测试文件/命令、25×8宿主证据要求、字段级版本/权限冻结、最低M/P/U能力矩阵及G0—G5交付判据。不得把阅读本摘要视为已掌握完整验收。

API字段/签名以[API契约](0001-platform-v2-api-contract.md)及其API明细为唯一源，不在验收中创造logicalIndex、stableId、volume属性或环境变量枚举等字段。每方法验证正常、边界、拒绝、OS不支持、部分可用、错误、JSON/uint64/bool/null、buffer和同源跨语言结果；敏感拒绝需证明Core/PAL采集计数0且无日志泄漏。

错误测试直接加载既有errors.json与生成C/SDK映射；maxItems截断不等于ABI容量不足。假PAL向量、真实OS、原生编译链接、隔离包消费、正式release分别留证据。未启动命令exitCode=null，缺环境blocked，不以skip或整平台unsupported通过。十个计划测试文件尚未实现，不能把本文pending记录视为执行证据。

十项focused聚合、本地C++/WASM语义矩阵和真实Native/浏览器矩阵分别读回执行清单；缺任何required lane不得汇总为通过。假PAL使用固定时间输入，真实宿主按字段语义验证；operation集合与既有runtime ABI集合分开核对。各宿主产物摘要分别绑定同源候选，敏感哨兵扫描输出，失败证据冻结；Android/iOS构建与物化支持须先完成通用接入，不能从当前宿主build成功推断。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/api-source: 签名字段唯一源为API契约，P001—P025全覆盖，禁止未定义字段和新增方法; bind=feature/contract
- policy/security: 复用scope/context/error registry，拒绝先于采集，敏感查询无缓存无日志; bind=feature/security
- policy/abi: maxItems截断与字节容量不足分开，复用JSON/uint64/bool/null和allocator协议; bind=feature/protocol
- policy/reuse: 原Compiler/Generator/matrix/build/pack为唯一实现入口，新增PAL通过通用机制接入; bind=feature/delivery
- policy/host-evidence: 逐API逐宿主及required字段有真实证据，环境缺失blocked，不能用全部unsupported通过; bind=feature/matrix
- policy/no-false-green: 文档、假PAL、真实运行、构建、消费与release分别声明; bind=feature/matrix,feature/delivery

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/contract: pending: 实现契约精确集合与投影测试; type=code; files=tests/modules/platform; tests=tests/modules/platform/platformApiContract.test.mjs
- feature/security: pending: 实现权限和敏感泄漏测试; type=code; files=tests/modules/platform; tests=tests/modules/platform/platformPermissionContext.test.mjs
- feature/protocol: pending: 实现错误协议和资源测试; type=code; files=tests/modules/platform; tests=tests/modules/platform/platformErrorProtocol.test.mjs,tests/modules/platform/platformOwnership.test.mjs
- feature/matrix: pending: 实现同向量与真实宿主矩阵; type=code; files=tests/modules/platform,tests/platform; tests=tests/modules/platform/platformCrossLanguageVectors.test.mjs,tests/modules/platform/platformReceiptSchema.test.mjs
- feature/delivery: pending: 实现通用接入和隔离消费者验证; type=code; files=tests/modules/platform; tests=tests/modules/platform/platformRegistryIncrement.test.mjs,tests/modules/platform/platformPackageConsumer.test.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/contract-and-security: pending: testCommands表的契约/投影/错误/权限/资源测试均待实现运行，本次未执行; covers=policy/api-source,policy/security,policy/abi; reviewed=Codex; datetime=2026-09-07T16:00:00+08:00
- test/hosts-and-delivery: pending: 跨语言、真实宿主、PAL接入、profile和隔离消费者均待实施，当前不能签模块完成; covers=policy/reuse,policy/host-evidence,policy/no-false-green; reviewed=Codex; datetime=2026-09-07T16:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

文档规划；具体测试、真机、构建和消费者验收待实施。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

用固定API ID、字段唯一源、输入向量、错误分支、具体脚本和宿主门槛约束下一轮开发。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

本规范已编制；未执行任何platform实现测试。首次开发先完成G0与可信RED，再分批实现、整批验收；缺环境保持blocked，不降低矩阵。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1 | 2026-09-07 | 审计补齐固定时间向量、分层执行清单、runtime ABI、敏感输出与跨宿主同源候选读回；真实验收仍待实施。
- 1.0 | 2026-09-07 | 建立逐API测试明细、权限/错误/资源约束、计划测试入口、构建复用与真实宿主证据规则；无实现通过声明。
