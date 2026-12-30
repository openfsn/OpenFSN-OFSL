---
id: ofsl-language-spec-0002-v2-callback-storage
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: draft
module: language
version: "1.5"
datetime: "2026-09-10T12:30:00+08:00"
---

# title [language v2 外部异步回调与词典存储契约]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| parent | 父级文档 |
| overview | 概述 |
| scope | 职责与通用传输映射 |
| requirements | 批量处理格式 |
| architecture | 生命周期与所有权 |
| interfaces | v2.1词典加载格式 |
| extensionPolicy | v2.1保存与冲突 |
| appendix | 验收与回调示意 |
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

定义外部处理、加载和保存三个回调的固定格式及生命周期。language只提供数据、校验结果并维护状态，不判断开发者使用AI、URL、本地库或其他处理方式。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Commons目前有异步translator和进程内缓存，但先替换参数、失败原文入缓存，且无持久化闭环。本规格把确定性流程纳入同一Core，把宿主调用留给开发者。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL Core、Runtime、Generator、TS/C++ SDK与测试维护者，外部回调实现者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

所有形状均为待生成的逻辑合同，不是现有ABI符号承诺。仅传JSON值和受管请求标识；不传宿主闭包地址或跨WASM实例句柄，不提供网络、AI、文件读写实现。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

| 角色 | 职责 |
|---|---|
| Core | 请求身份、去重、结果校验、候选映射、词典更新、版本冲突与状态机 |
| 生成SDK/Runtime | 将宿主异步函数包装到已批准的通用回调传输，执行等待/调度/取消，不实现第二套选择或缓存语义 |
| 外部处理回调 | 接收固定请求并返回固定响应；内部机制完全由开发者负责 |
| load/save回调 | 读写固定词典数据；路径、数据库、原子文件替换、访问凭据由开发者负责 |
| 应用 | 配置回调、locale、可选context与规则，消费错误和持久化完成结果 |

### transportMapping [通用链映射]
- [ ] 复用cpp/runtime/ofsn_callback_bridge.hpp的owner/release和scripts/generator/lib/operation-model.mjs的poll/take/cancel/destroy；当前WorkCallback只支持同步固定三参数，不能直接当作process异步JSON回调。
- [ ] 新增通用deferred completion合同：Core产生实例所有的request资源；宿主dispatcher复制请求后返回pending确认，异步完成再经受控complete传入响应bytes；Core校验owner/generation且只完成一次，持有结果直到take或destroy。pending→ready/failed/cancelled为唯一状态机；迟到complete释放输入而不改状态。
- [ ] 声明在DSL/IR的通用codec与deferred-callback元数据必须先获RFC批准。C ABI低层可有发起/取请求/完成/取消/取结果的机械操作，生成SDK将其封装在transAsync内部；不增加公开翻译方法、不使用跨unit的execution.Callback句柄。Native与WASM共用状态机，仅宿主调度不同。

TS回调以Promise结果完成，C++以生成的completion句柄提交结果；回调userData是SDK自有上下文，用户闭包由SDK强引用或移动持有；成功注册后保留至注销且release恰好一次，注册失败立即释放该上下文。用户异常由SDK转固定error；重复完成拒绝，且不会再次释放已取走的结果。
## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### processingEnvelope [批量处理格式]
- [ ] process请求固定为schemaVersion=1、requestId、configGeneration、sourceLocale、targetLocale、context和items；item仅含连续index与未替换参数的text。不得发送完整输入、未选字段或实际参数；已冻结方案A的`CallbackScope`是ABI metadata，不进入规范字节或摘要。
- [ ] 响应固定为schemaVersion=1、相同requestId、results数组。每项含index与status；status=translated时必须有string text；status=keep时不得有text；status=error时有非空code及可选message。响应允许乱序，索引必须完整且唯一，无重复、缺失或额外项；未知字段、版本或status拒绝。
- [ ] requestId/configGeneration/operationId/revision均为不透明字符串，index为安全范围非负整数。请求跨批次标识唯一；用户不能靠伪造index写其他字段。language只检查结构、预算和占位符，不做译文语义或语言识别。格式损坏使整个批次失败且零词典写入；格式合法时逐项处理translated/keep/error。
- [ ] translated空串或占位符不匹配判为该项错误；keep只在本次调用保留原模板，不持久化为译文；error按onExternalError处理，永不把fallback/原文作为成功译文入库。回调Promise拒绝和宿主异常转换为既有通用错误，不跨C ABI传播异常。
- [ ] 仅缺译候选进入process。语义identity见spec0001；inflight key再追加configGeneration、catalogGeneration。A已冻结：普通调用同key共享、等待者独立取消；仅经CallbackScope携带causal token的同实例因果重入按冻结规则返回`BUSY`。默认不重试或重放有副作用的process。
- [ ] v2.0起process可选：缺失时transAsync按onMissing回退或拒绝，可无外部调用完成。load/save从v2.1生效；v2.0配置它们报版本不支持。
### canonicalEnvelope [回调字节与摘要]
process/save请求的规范字节全部由同一Core复用OFSTD Canonical JSON序列化器生成，SDK只传输。对象键按无符号UTF-8字节排序、数组保持顺序；紧凑JSON无空白与末尾换行、UTF-8无BOM；引号/反斜线/控制字符按既有OFSTD规范转义，其他合法Unicode直接UTF-8且不归一化；数值沿用其规范表示，负零为0。G0以现有oracle向量锁定精确字节，禁止TS用独立JSON.stringify生成摘要。摘要计算实际规范字节，不在校验阶段静默转换。词典文件的原始字节摘要另计，开发者保存时采用何种排版不改变请求摘要。
### errorAndBatchAtomicity [错误与批次原子性]
- [ ] 未配置 `process` 按 `onMissing` 处理：`source` 返回原模板，`error` 拒绝且不入库；回调自身拒绝或 item `error` 才按 `onExternalError` 处理。调用者主动取消、操作超时和 dispose 结算为各自取消/超时错误，不能转成 fallback 成功。
- [ ] 响应 envelope 任一版本、固定字段、requestId、索引、status 或未知字段非法，均为 `CALLBACK_PROTOCOL_ERROR`：整批拒绝、零词典写入且不受 fallback 配置影响；合法 envelope 的有效 translated 候选一次性原子提交，keep/error 不入库。
- [ ] item error 下，fallback 只返回显式 fallbackLocales 中已加载译文，否则原模板；error 拒绝该等待者。批内有效 translated 可提交，调用结果仍禁止返回半棵 JsonValue；同身份多个 index 只生成一个 upsert。`catalogGeneration` 仅用于分区调度，按接口节规则更新。
## architecture [技术架构]
> 要求：给出结构视图：模块划分、数据流转、信任边界。可用文字描述或列表代替图示。

### lifecycle [配置与结果]
- [ ] 管理面仅create、configure、dispose。每次调用绑定不可变配置快照；configure原子更新或失败零修改，成功后递增configGeneration。分区代际规则见interfaces。旧operation仍可返回快照结果，但不得写入新代际词典、启动其自动保存或删除新inflight。
- [ ] complete验证operation自身记录的owner、标识和创建时代际，不能把live代际不同误作取消。仅取消、超时、dispose或重复complete丢弃响应；仍有效等待者必须进入ready/failed等终态，不得永久pending。
- [ ] operation状态为pending→ready/failed/cancelled，ready→consumed；超时进入带超时错误的failed。Probe及容量不足的take不消费，成功fill只消费一次，随后由C ABI destroy/SDK dispose释放operation。实例dispose另受dirty/save保护。
### scheduling [调度与重入]
- [ ] 同实例状态串行提交，process批次并发默认4、硬上限64；不能持锁调用用户函数。A已冻结：仅经`CallbackScope`显式携带的用户回调因果链（含异步续体）视为同实例因果重入；普通实例入口没有ambient async推断，独立调用和跨实例调用不误报重入；G0-T双宿主验证必须保持一致。
- [ ] 批次条数/字节沿用spec0001 limits；待调度队列容量默认1024项、硬上限65536项。超时默认30秒、硬上限600000ms，从调用被接受时起覆盖排队/load/process/save，由宿主scheduler通知Core；Core不读系统时钟或sleep。
- [ ] 用户取消或超时仅结算该等待者为错误，不能变成fallback成功；最后等待者离开才请求取消底层process。任务未停止不允许迟到写回。save已发出后结算独立于等待者，继续追踪同一operationId。
- [ ] transAsync完成点包含本次所需load/process/save。协议失败拒绝整批且零写入；其他已提交合法批次可保留，调用必须完整返回或拒绝，不返回半棵JSON。
### ownership [双宿主所有权]
- [ ] SDK先校验JSON/预算再申请ABI缓冲；G0按RFC-0020锁定ofsn_malloc/calloc/realloc/free，language不得独立删除全局旧ABI或添加ofsn_alloc别名。
- [ ] 回调是独立值快照；dispatcher输入仅调用期借用，返回pending前宿主复制；complete输入由宿主持有、仅调用期借用，Core返回前复制；take填充调用方缓冲。弱owner令牌截获已销毁实例迟到结果，禁止再调raw ABI。
- [ ] 回调闭包注册成功后保留至最后在途调用释放；注册失败不泄漏，注销/release恰好一次。Native线程与WASM事件循环只调度，生命周期和状态校验复用同一Core。
### managementAndVersion [管理面与版本配置]
G0-D已由RFC-0024 accepted冻结管理面、版本、调度、TS/C++/C ABI映射、权限、错误、预算、所有权、存储幂等以及A=CallbackScope+causal token；本文仍为draft，所有实现和G0-T验证保持pending/blocked。
## interfaces [接口定义]
> 要求：定义对外接口的输入、输出、错误码与约束条件。

### catalogFormat [v2.1词典文件数据]
- [ ] 词典只定义数据格式，不绑定文件扩展名、目录或存储服务。snapshot固定为schemaVersion=1、sourceLocale、targetLocale、revision和entries；每项为source、context、translation三个字符串。词条身份沿用spec0001，禁止同身份重复，按source/context的UTF-8顺序输出。
- [ ] revision是外部存储不透明字符串；尚不存在的词典用null表示。有效空词典和不存在分别可辨。加载数据先整体验证locale、Unicode、重复条目、占位符、容量，再原子替换对应分区；损坏文件不允许静默转空词典；有dirty分区禁止替换式load/注入，必须先成功保存或由调用方显式丢弃，不能覆盖待保存数据。
- [ ] load请求为schemaVersion=1、sourceLocale、targetLocale；响应固定为status=loaded加snapshot、status=absent，或status=error加code和message；absent等价于不存在，revision仍为null。配置了load时，transAsync首次使用对应分区先加载且合并并发加载请求；trans绝不隐式I/O，只消费已注入/加载的词典。
- [ ] 加载失败默认拒绝本次transAsync，禁止用空词典覆盖持久存储；实例已有合法快照保持不变。配置无load时直接使用内存词典；仅配置save时expectedRevision=null首次创建，已存在存储必须由save返回conflict，不能盲覆盖。
- [ ] 内存catalog默认上限10000词条/16MiB，满时只允许淘汰干净的自动译文LRU；所有经load或显式注入的条目一律视为受保护加载词条，只有本实例本代process新产生且已clean的译文可淘汰；来源/dirty为内部状态，不要求用户文件新增provenance。无法腾出空间时报告容量错误。LRU使用操作序号而非系统时间；资源预算拒绝发生在词典批次提交前。

### catalogVersionBoundary [v2.0/v2.1 词典管理]
- [ ] v2.0 仅通过既有 `configure` 的 `catalogs` 字段注入词典；每项复用本节 `snapshot` 形状且 `revision` 必须为 `null`，整体验证后原子替换一个分区，最终 ABI/SDK 映射由主计划 G0-D 决定。v2.1 只新增 load/save 回调，不复制第二种格式。
- [ ] configure 注入或 load 遇 dirty 分区时默认 `pendingWrites=reject`，只有显式 `pendingWrites=discard` 才能丢弃 dirty；失败/拒绝不改变 generation。`transAsync` 首次需要 target 及显式 fallbackLocales 分区时按查找顺序确保已加载；同分区并发 load 共用一次回调，`trans` 永不隐式 I/O。
- [ ] load `absent` 固定为 `{"status":"absent","revision":null}`，不带 snapshot；`loaded` 必须带完整 snapshot。未知字段/版本、locale、重复条目、Unicode、占位符或容量错误均拒绝且不覆盖现有分区。10000 条/16MiB 总预算同时约束 v2.0 与 v2.1，大小为每个 entry 规范 UTF-8 JSON 字节之和。
- [ ] v2.0 无 save 时 process 成功 upsert 立即 clean、可 LRU 淘汰；配置 save 时 saved 前 dirty；load/configure 注入条目 protected。`configGeneration` 仅在成功 configure 后变更；`catalogGeneration` 是分区内容代际，仅在 load 或 configure catalogs 原子替换时递增，process 提交/save 清理/失败/冲突/迟到结果不递增；两者不改变词条语义身份。
## extensionPolicy [扩展机制]
> 要求：说明契约或实现的扩展路径：允许变更的位置、PR/CI 流程、禁止行为（如运行时注入、双 SSOT）。

### persistence [v2.1保存与冲突]
- [ ] save请求固定为schemaVersion=1、operationId、sourceLocale、targetLocale、expectedRevision、upserts；响应为saved+非空revision、conflict+实际revision，或error+code/message/commitState=`notApplied|unknown`。请求规范字节由Core生成，operationId绑定其SHA-256；外部save必须原子比较expectedRevision并应用整批upserts；同ID同摘要回放已确定结果，不同摘要拒绝，不能重复应用副作用。
- [ ] 配置save启用自动保存；本次新增与既有dirty按分区串行提交。无save仅内存生效；成功才清理该冻结增量。
- [ ] 异步拒绝、响应损坏、响应丢失或 `commitState=unknown` 均为 unknown，不能推断是否提交；unknown outbox 只能以同operationId和完全相同请求字节重放，后续新dirty排队且不得合并。`conflict` 禁止自动覆盖。
- [ ] `commitState=notApplied` 是已结算失败：保留dirty和历史请求，但不得用原operationId自动重试；下次显式 `transAsync` 必须生成新operationId并按已知 expectedRevision 提交。存储失败始终使本次调用拒绝，不受onExternalError回退策略影响，trans仍可读内存译文。
- [ ] configure/dispose 期间有进行中的save时返回BUSY；存在未保存增量时dispose默认报错并保持可恢复，显式discard才释放。SDK `dispose` 与C ABI `destroy`是同一动作。

### immutableSaveOutbox [保存重试与并发]
- [ ] 每分区同时仅一个save；创建时冻结完整规范request字节、operationId、expectedRevision、upserts及摘要。saved只清理该冻结请求；unknown保持原outbox并按原字节重放，notApplied终结该请求并保留dirty，后续调用新建operationId。
- [ ] save已发出后等待者取消不撤回外部写入，保存结算独立于等待者；冲突恢复由调用方选择保留dirty等待外部解决，或显式 `pendingWrites=discard` 后重新加载。默认reject，禁止静默丢弃或覆盖人工译文。
- [ ] 所有language声明在DSL/IDL固定`requires=[]`；load/save仅是宿主提供的值回调，不授予OFSL文件、网络或鉴权能力，外部资源授权完全由宿主应用负责。不得为此新增context ABI、模块依赖边或隐式Provider；退出进程后的恢复由外部存储承担。
- [ ] 每次显式transAsync至多重放一次unknown旧请求；未结算前不得发送新增量，同一请求字节和operationId不变。saved回写新revision后，后续队列才冻结新的expectedRevision。clean仅匹配该请求内对应的本地条目修订，不能清掉随后产生的dirty。
- [ ] operationId必须在同一存储幂等作用域跨实例重建不碰撞；来源与持久幂等期限由G0-D冻结。revision存在时必须非空；不存在为null，conflict可报告null。严禁SDK自行生成摘要或用系统时钟补Core语义。
## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### callbackTests [验收与非目标]
- [ ] fake回调覆盖乱序/缺项/重复index、未知版本/字段、translated/keep/error混合、参数未外泄、协议失败零写入、超时/取消/A重入、并发去重、改配置/销毁后迟到完成。
- [ ] 存储fake覆盖不存在/空/损坏、并发load、save冲突、确认前故障、确认后响应丢失、同operationId重试、dirty容量、重启只读取已保存数据。
- [ ] 使用开发者编写的确定性内存回调及临时JSON文件回调完成双宿主消费示例；测试不依赖真实AI、外网、API密钥。例子仅为测试/消费者实现，不进入language产品或默认SDK适配器。
### callbackExample [回调数据示意]
以下为数据示意，不是代码实现；字段定义以requirements为准。请求：
```json
{"schemaVersion":1,"requestId":"r1","configGeneration":"g1","sourceLocale":"zh-cn","targetLocale":"en","context":"","items":[{"index":0,"text":"保存成功"},{"index":1,"text":"欢迎，:name"}]}
```
响应：
```json
{"schemaVersion":1,"requestId":"r1","results":[{"index":1,"status":"translated","text":"Welcome, :name"},{"index":0,"status":"translated","text":"Saved successfully"}]}
```
language只校验格式并按index还原，不关心开发者如何获得译文。keep/error必须使用requirements规定的明确status，不能用返回原文冒充成功。
### reentrancyAndCancellation [重入与取消边界]
- [ ] A已冻结：只把经generated `CallbackScope` 发起的同实例调用视为因果重入，普通实例入口没有ambient async推断；`causal token`覆盖同步与异步续体并绑定owner/generation。不得用实例级或全局互斥把不同key、跨实例调用误报为重入；方案B不采纳。
- [ ] 用户主动取消、操作超时和 dispose 只结算对应等待者为取消/超时/销毁错误，永远不按 `onExternalError=fallback` 返回成功；外部回调 reject 或合法 item `error` 才进入外部错误策略。
### generationResultRule [代际结果规则]
- [ ] `complete` 校验 operation 创建时保存的 owner、requestId 和代际快照；configure/load 改变 live 代际只禁止旧结果写入当前词典，不禁止仍有效等待者取得该 operation 的快照结果。只有等待者已取消/超时/dispose 或重复 complete 才保持终态并丢弃结果；不得留下未结算的 pending 等待者。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/opaque-callback: language MUST 不实现外部服务处理机制; bind=feature/callback-contract
- policy/fixed-envelope: 回调 MUST 固定格式且逐项可定位; bind=feature/callback-contract
- policy/lifecycle: 迟到响应 MUST 不污染新代际或已销毁实例; bind=feature/callback-contract
- policy/persistence: 失败与冲突 MUST 不伪装成保存成功; bind=feature/storage-contract

- policy/config-version: configure 只接受声明版本支持的字段，未知、低于或高于支持版本必须拒绝并保持配置与 configGeneration 不变; bind=feature/callback-contract,feature/storage-contract
- policy/scheduling-hard-cap: processConcurrency 默认4硬上限64，queueCapacity 默认1024硬上限65536，timeoutMs 默认30000硬上限600000；Native/WASM 必须一致; bind=feature/callback-contract
- policy/storage-scope-identity: v2.1 scope 固定为 storageNamespace/sourceLocale/targetLocale 三元组，storageNamespace 必须匹配 ^[A-Za-z0-9._-]{1,128}$，operationId 必须为 op_ 加32个小写十六进制字符且不得复用; bind=feature/storage-contract
- policy/unknown-recovery: unknown 只能在同一实例同一scope以原始request bytes和原operationId重放，禁止跨重启恢复，超过幂等保留窗返回 STORAGE_CONFLICT; bind=feature/storage-contract
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/callback-contract: pending: 外部回调及跨宿主生命周期待实现; type=code; files=cpp/core/language/,packages/ofsl-runtime/,generator/; tests=tests/modules/language/
- feature/storage-contract: pending: 词典加载与可靠增量保存待实现; type=code; files=cpp/core/language/; tests=tests/modules/language/

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/callback-storage-runtime: pending: 本轮仅写合同，外部回调和存储测试均未运行; covers=policy/opaque-callback,policy/fixed-envelope,policy/lifecycle,policy/persistence; reviewed=Codex; datetime=2026-09-09T15:00:00+08:00

- test/g0t-common-focused: blocked: 通用 Compiler/Generator/Native/TS mock/runtime focused 已通过（deferred 40/40、JSON 10/10、Native budget 25/25、runtime 35/35，ci:tooling/fast 通过）；三项 P1 已修复并经独立复核确认 P0/P1=0；full ci 最新 exit=1，失败于 test:crypto-wasm 缺少 Emscripten.cmake，required WASM lane blocked，language 产品实现未放行，v2.0/v2.1 未启动; covers=policy/opaque-callback,policy/fixed-envelope,policy/lifecycle,policy/persistence; reviewed=Codex; datetime=2026-09-10T20:41:37+08:00
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

RFC-0024 accepted；G0-D done/accepted；G0-T blocked（required WASM lane 缺少 Emscripten.cmake，full ci 最新在 test:crypto-wasm exit=1）；本规格回调与存储实现 pending，language 产品实现未放行；独立复核 P0/P1=0

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

在 G0-D 已接受的 CallbackScope、调度、回调与存储幂等合同下仅推进通用链验证；required WASM lane（full ci 的 test:crypto-wasm）闭合前不得宣称双宿主一致、回调/存储产品实现或 v2.0/v2.1 已完成

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

G0-D 已由 RFC-0024 accepted 冻结管理面、options、limits、调度、TS/C++ 映射、权限、错误、所有权与存储幂等边界。G0-T 通用 Compiler/Generator/Native/TS mock/runtime focused 已通过：deferred 40/40、JSON 10/10、Native budget 25/25、runtime 35/35，ci:tooling 与 ci:fast 通过；三项 P1 已修复并经独立复核确认 P0/P1=0。full ci 最新 exit=1，失败于 test:crypto-wasm 缺少 Emscripten.cmake，required WASM lane blocked。故本规格仍为实现 pending，language 产品实现未放行，v2.0/v2.1 未启动，G0-T 总体保持 blocked。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.5 | 2026-09-10 | 更新 G0-T common focused 为 deferred 40/40（JSON 10/10、Native budget 25/25、runtime 35/35，ci:tooling/fast 通过）；三项 P1 已修复且独立复核 P0/P1=0；full ci 最新 exit=1 于 test:crypto-wasm 缺少 Emscripten.cmake，required WASM lane 与 G0-T 仍 blocked，回调/存储产品实现及 v2.0/v2.1 未放行。
- 1.4 | 2026-09-10 | 记录 G0-D done/accepted 与 G0-T common focused 通过证据（deferred 36/36、JSON 10/10、Native budget 25/25、runtime 35/35、ci:tooling/fast），required WASM lane 因缺少 Emscripten.cmake blocked；回调/存储产品实现及 v2.0/v2.1 未放行。
- 1.3 | 2026-09-10 | RFC-0024 accepted 且 A=CallbackScope+causal token 冻结；调度、存储与幂等合同完成 G0-D，G0-T 与产品实现仍 pending。
- 1.2 | 2026-09-10 | 对齐 RFC-0024 proposed：冻结管理配置版本、调度默认/硬上限、存储 namespace/幂等恢复；重入 A/B 仍待维护者裁定。
- 1.1 | 2026-09-10 | 审计修订分段准入、字段与模板边界、异步代际、保存恢复及开发测试验收执行条件；产品实现仍待治理批准。
- 1.0 | 2026-09-09 | 建立外部处理、加载保存、失败与生命周期合同。
