---
id: ofsl-language-spec-0001-v2-data-selection
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: draft
module: language
version: "1.5"
datetime: "2026-09-10T12:30:00+08:00"
---

# title [language v2 统一翻译数据与选择规则契约]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| parent | 父级文档 |
| overview | 概述 |
| scope | 范围与边界 |
| requirements | 入口与选项类型 |
| interfaces | 词条身份与字段选择 |
| architecture | 模板、结构与预算 |
| appendix | 错误与测试向量 |
| structuredRules | 硬约束 |
| featureList | 功能状态 |
| acceptanceRecords | 验收记录 |
| currentStatus | 当前状态 |
| versionHistory | 版本记录 |
## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[language v2 主计划](../plan/0002-language-v2-unified-translation-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

定义 trans/transAsync 的统一数据、选择、词典、占位符和错误语义，使动态输入在 Native 与 WASM 保持一致。本文为待批准的 v2 设计，不代表现有 SDK 已实现。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

现有 language DSL 仅有三个 Uint8Array 方法；Core 使用自写 JSON 字符串解析和内存 map。用户确认自然语言作为查找来源，公开翻译入口仅 trans/transAsync，默认递归处理字符串，允许 URL 保留及字段选择。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL language、Compiler/Generator、Runtime、测试与独立验收维护者，以及消费 SDK 的开发者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文件唯一负责值语义；回调、生命周期和存储格式由同目录 spec 0002 定义，执行范围和 RFC 门禁由主计划定义。HTTP、AI、鉴权、模型、磁盘 I/O 实现不在范围内。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

| 范围 | 约定 |
|---|---|
| 公开翻译面 | trans(value, options?) 与 transAsync(value, options?)，不增加 translateData、translateArray 等入口 |
| 管理面 | 实例构造/配置/销毁及受管词典注入属于生命周期，不是新增翻译入口；自动生成 |
| 通用值载体 | `json_value` 是 RFC-0024 accepted 的通用 logical kind，ABI carrier 固定为 Canonical UTF-8 JSON bytes；TS/C++ 映射由通用 Generator 生成，非 language 私有 codec。G0-T 仍须验证公共链双宿主可用性 |
| 传输边界 | IDL不支持任意JSON类型，DSL采用命名请求结构与bytes承载规范UTF-8 JSON；Generator依据显式通用codec元数据生成值包装，禁止猜测bytes用途；codec新增先经RFC，不再手写be32业务payload |
| 兼容域 | 新 major 不静默覆盖既有语言 ABI；切换先经 RFC 和基线流程 |
| 非目标 | HTML/Markdown 解析、日期货币格式化、语义质量判断、语言检测、完整复数规则，本轮均不承诺 |
## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### entrySemantics [入口与返回]
- [ ] trans 只查询当前实例已加载词典并格式化，绝不启动后台回调；transAsync 可以等待加载、外部处理和保存。没有外部缺译时两者返回数据 MUST 一致。
- [ ] 两入口返回 JsonValue 本身，不强加报告包装。数组次序/长度、对象字段名、非字符串值和未选中的叶值保持；返回独立结果，不修改调用方对象。不保证原 JSON 文件空白、对象成员排列或数字原始字面量。
- [ ] 字符串不因外观像 JSON 而自动解析；纯对象与数组递归遍历；空串/纯空白默认保留。JS 非有限数、undefined、BigInt、函数、Symbol、循环引用、稀疏数组、访问器、自定义类实例在回调前拒绝，不静默丢字段；输入对象读取不得执行 getter。
- [ ] 跨宿主仅接受共同有限二进制64位数域，整数限制在正负9007199254740991；负零归一为0。超界整数应由用户以字符串提供，是否翻译由规则控制。输入UTF-8/UTF-16必须合法，无孤立代理项；JSON解析拒绝重复键、尾随垃圾、截断及非法转义。

### optionTypes [选项类型]
| 字段 | 类型及校验 |
|---|---|
| sourceLocale/targetLocale/context | string，locale非空，context默认空 |
| fallbackLocales/fields/excludeFields | string数组，不接受null；重复项按首次出现去重 |
| preserveRules | 判别对象数组：{kind:wholeUrl}、{kind:exact,value:string}、{kind:prefix,value:非空string}；未知字段拒绝，任一规则命中即保留，exact/prefix按原字符串区分大小写 |
| params | 普通字符串键映射到string/有限number/boolean，不接受null |
| onMissing/onExternalError | 分别source或error、fallback或error |
| 取消载体 | 不进入业务JSON；通过生成SDK既有取消参数映射到操作，不能序列化宿主对象 |
规则只作用完整字符串值；空exact合法，重复规则不改变结果。
## interfaces [接口定义]
> 要求：定义对外接口的输入、输出、错误码与约束条件。

### optionsAndIdentity [选项与身份]
- [ ] options 是 trans/transAsync 的 per-call whitelist，含 locale、fallbackLocales、fields、excludeFields、preserveRules、params、context、onMissing、onExternalError 和取消载体；未知键拒绝，禁管理字段。
- [ ] 管理 config 由 spec0002 configure 原子替换，含 catalogs/process/scheduling/limits 及 v2.1 load/save/pendingWrites/storageNamespace/idempotencyRetentionMs；limits 取配置快照。
- [ ] 语义身份为 schemaVersion、sourceLocale、targetLocale、原文模板精确 Unicode 内容和 context；词典按实例隔离，fallback 不写目标译文。
- [ ] trans 可返回 fallback；transAsync 缺译交 process，外部失败按 fallback/error 处理。
### selectionRules [选择]
- [ ] fields、excludeFields、preserveRules 按显式选择规则递归处理字符串叶；排除和 URL 保留优先于查词。
- [ ] Pointer 仅接受 RFC 6901 的 ~0/~1 与合法数组索引；非法 Pointer 在回调前失败。
### limitsAndGeneration [预算]
- [ ] limits 默认 1MiB/64/100000/64KiB/64/256KiB/256KiB，硬上限 16MiB/256/1000000/1MiB/1024/1MiB/1MiB，顺序为 inputBytes/maxDepth/maxNodes/maxLeafBytes/maxBatchItems/maxBatchRequestBytes/maxBatchResponseBytes。默认/硬上限已由 RFC-0024 accepted/G0-D 冻结，G0-T 仍验证 Native/WASM 一致；超限按 UTF-8 字节拒绝并零写入。
- [ ] configGeneration 绑定配置快照，catalogGeneration 是分区代际，二者不属于词条语义身份。
## architecture [技术架构]
> 要求：给出结构视图：模块划分、数据流转、信任边界。可用文字描述或列表代替图示。

### templatesAndTraversal [模板与结构]
- [ ] 词典和回调保留未替换模板，返回前才填参；`params` 仅为 string/有限 number/boolean，数值文本复用 OFSTD，实际参数不得发送外部或进入缓存键。
- [ ] 缺参保留 token，多余参数忽略；保留/排除叶值不替换。模板解析、译文占位符校验、结果还原复用同一 Core，禁止 Commons 二次 split/替换。
- [ ] token `name` 必须匹配 ASCII 正则 `[A-Za-z_][A-Za-z0-9_]*`；按原模板左到右非重叠扫描：`:name` 的冒号在起点或前一字符非 ASCII `[A-Za-z0-9_]`，`{name}` 共用该 name 语法；`foo:name`、`http://host:port` 的冒号为字面量，未配对大括号为字面量。
- [ ] 标记前连续 `k` 个反斜线时，奇数输出 `floor(k/2)` 个反斜线和字面标记，偶数输出 `k/2` 个反斜线并激活 token。仅统计激活 token；译文须保持每个名称次数，缺失/新增即项无效；参数只扫描替换一次且不递归。
- [ ] Core 按对象键 UTF-8 字节排序、数组索引顺序收集候选；同身份去重后批量处理，按内部 index 还原结构，index 不是业务标签。
- [ ] 所有限额和计量口径唯一取interfaces/limitsAndGeneration；单叶按原文UTF-8字节计，先验证全部请求分批均可容纳再派发。返回响应的完整envelope预算在complete接受前检查，不能预知后伪称回调前检查。
## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### errorsAndVectors [错误与验收]
- [ ] 既有通用错误优先复用。公开模块前缀与映射已由 RFC-0024 accepted/G0-D 冻结：`OFSN_LANGUAGE_ERR_KEY_NOT_FOUND=-6001`、`OFSN_LANGUAGE_ERR_INVALID_DATA=-6002`、`OFSN_LANGUAGE_ERR_INVALID_OPTIONS=-6003`、`OFSN_LANGUAGE_ERR_LIMIT_EXCEEDED=-6004`、`OFSN_LANGUAGE_ERR_CALLBACK_PROTOCOL_ERROR=-6005`、`OFSN_LANGUAGE_ERR_STORAGE_CONFLICT=-6006`；进入 error registry 与公共 ABI 后仍须由 G0-T、模块测试和候选证据验证，不以文档接受替代实现。
- [ ] v2.0向量覆盖scalar/mixed/nested/root array、字段名与Pointer转义、排除优先、URL大小写/空白/嵌入句子、locale/fallback、重复文本/context隔离、双占位符、Unicode转义、非法对象、边界预算。
- [ ] 必须补旧Core回归：合法\uXXXX及\r、缺右括号、空对象尾随垃圾、失败setLocaleState不修改状态；同一向量比较TS/WASM与C++/Native结果和错误。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/two-entries: 翻译面 MUST 仅为trans/transAsync; bind=feature/data-contract
- policy/single-core: JSON选择与格式化 MUST 在同一Core完成; bind=feature/data-contract
- policy/explicit-selection: 排除和保留 MUST 优先于缓存与回调; bind=feature/data-contract

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/data-contract: pending: 本规格为待实现的数据与规则合同; type=code; files=ofsl/dsl/modules/language/language.ofsl.ts,cpp/core/language/; tests=tests/modules/language/

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/data-runtime: pending: 本轮仅制定合同，未执行新行为测试; covers=policy/two-entries,policy/single-core,policy/explicit-selection; reviewed=Codex; datetime=2026-09-09T15:00:00+08:00

- test/g0t-common-focused: blocked: 通用 Compiler/Generator/Native/TS mock/runtime focused 已通过（deferred 40/40、JSON 10/10、Native budget 25/25、runtime 35/35，ci:tooling/fast 通过）；三项 P1 已修复并经独立复核确认 P0/P1=0；full ci 最新 exit=1，失败于 test:crypto-wasm 缺少 Emscripten.cmake，required WASM lane blocked，language 产品实现未放行，v2.0/v2.1 未启动; covers=policy/two-entries,policy/single-core,policy/explicit-selection; reviewed=Codex; datetime=2026-09-10T20:41:37+08:00
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

RFC-0024 accepted；G0-D done/accepted；G0-T blocked（required WASM lane 缺少 Emscripten.cmake，full ci 最新在 test:crypto-wasm exit=1）；本规格实现 pending，language 产品实现未放行；独立复核 P0/P1=0

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

在 G0-D 已接受合同下仅推进通用链验证；required WASM lane（full ci 的 test:crypto-wasm）闭合前不得宣称 Native/WASM 双宿主一致、language 产品实现或 v2.0/v2.1 已完成

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

G0-D 已由 RFC-0024 accepted 冻结管理面、options、limits、调度、TS/C++ 映射、权限、错误、所有权与存储幂等边界。G0-T 通用 Compiler/Generator/Native/TS mock/runtime focused 已通过：deferred 40/40、JSON 10/10、Native budget 25/25、runtime 35/35，ci:tooling 与 ci:fast 通过；三项 P1 已修复并经独立复核确认 P0/P1=0。full ci 最新 exit=1，失败于 test:crypto-wasm 缺少 Emscripten.cmake，required WASM lane blocked。故本规格仍为实现 pending，language 产品实现未放行，v2.0/v2.1 未启动，G0-T 总体保持 blocked。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.5 | 2026-09-10 | 更新 G0-T common focused 为 deferred 40/40（JSON 10/10、Native budget 25/25、runtime 35/35，ci:tooling/fast 通过）；三项 P1 已修复且独立复核 P0/P1=0；full ci 最新 exit=1 于 test:crypto-wasm 缺少 Emscripten.cmake，required WASM lane 与 G0-T 仍 blocked，language 产品实现及 v2.0/v2.1 未放行。
- 1.4 | 2026-09-10 | 记录 G0-D done/accepted 与 G0-T common focused 通过证据（deferred 36/36、JSON 10/10、Native budget 25/25、runtime 35/35、ci:tooling/fast），required WASM lane 因缺少 Emscripten.cmake blocked；产品实现及 v2.0/v2.1 未放行。
- 1.3 | 2026-09-10 | RFC-0024 accepted 且 G0-D 完成；固定 `json_value`、预算和错误映射，G0-T 与产品实现仍 pending。
- 1.2 | 2026-09-10 | 对齐 RFC-0024 proposed：冻结通用 json_value 归属、per-call options 与管理配置分层、预算默认/硬上限及错误映射；G0-D 未接受。
- 1.1 | 2026-09-10 | 审计修订分段准入、字段与模板边界、异步代际、保存恢复及开发测试验收执行条件；产品实现仍待治理批准。
- 1.0 | 2026-09-09 | 建立统一数据、字段选择、词典身份、模板与错误合同。
