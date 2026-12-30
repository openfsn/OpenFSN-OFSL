---
id: plan0042-g0-readback-field-map-review-report
protocol: aiep@1.0
template: ReportV1
type: doc.report
status: draft
module: root
version: "0.1"
datetime: "2026-10-04T09:09:28.165Z"
---

# title [Plan0042 G0 切换后公开命名清单逐字段回读映射审查报告]
> 要求：用一句话概括报告核心发现或结论。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围与边界 |
| `methodology` | 方法论 |
| `findings` | 发现 |
| `conclusions` | 结论 |
| `recommendations` | 建议 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |
| `appendix` | 附录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan0042 G0 决定拟案](../decision/0001-plan0042-g0-post-cutover-readback-contract-decision.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

以唯一受管ReportV1保留Plan0042 G0逐字段历史审查依据，并登记本轮项目维护者正式签认；批准权威仍为既有Decision，不新增registry或产品输入。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Plan0042 将 G0 字段来源与分层回读列为前置审定；既有 G0 Decision 记录方向，本报告只承载逐字段草案。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

G0 有权维护者、Spec0002 与迁移协议维护者、负责证据复核的主代理。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

历史逐字段草案完整保留；2026-10-20项目维护者对既有G0/G1及I0/META§6.6补充合同的正式签认沿Decision登记。本报告不替代SPEC、DSL或既有authority，不作Compiler/Generator输入，不以签认代替CI或产品GO。

## scope [范围与边界]
> 要求：明确报告覆盖的系统、时间段、数据来源。列出不在范围内的内容。

appendix仍保留原18个H3逐字段草案及其原始输入身份（temp/plan0042-g0-field-map-20261003/decision-h2-replacement-compact-root.md，25519 bytes，原SHA-256 98845142d74c82b73b55d9ced834ea739da020c9f7dcc83883ce1d6090d93c08）。findings新增2026-10-14 main cc9ced29当前源码、S28既有本机证据及签审准备的有界复核；不重签历史，不扩产品合同。
## methodology [方法论]
> 要求：说明调查或分析采用的方法、工具、数据来源与验证手段。确保结论可复现。

逐项保留输入草案及其 L/I*/O/F/K/A/H/R 来源分工与冲突说明。expected 须来自 live DSL、获权 authority 及绑定同一 DSL 输入 digest 的既有 IR；IDL/renderplan 仅是 actual 生成观察。此报告不重算 expected、不以生成结果自证，也不把旧候选或回执用于批准。

## findings [发现]
> 要求：按重要性排列报告的核心发现。每条发现应有数据或证据支撑。

本节保留2026-10-15及更早发现；最新事实为2026-10-20用户以项目维护者身份正式签认既有G0/G1及I0/META§6.6补充合同，351行既有批准继续有效、不重审。来源为本轮用户明确原文，既有Decision为唯一批准入口；不虚构姓名、数字签名或CI通过。旧待审措辞属于批准前历史，appendix原样保留。

| 分类 | 当前事实 | 剩余缺口、选项与影响 |
|---|---|---|
| G0当前实施批准 | [既有Decision](../decision/0001-plan0042-g0-post-cutover-readback-contract-decision.md#structuredRules)记录2026-10-14用户接受建议并授权实施；current-source-approval绑定当前351行及四组受批字段。原validator核查（本地历史日志 `temp/plan0042-current-authority-20261015/observation.json`）通过，全部行使用同一当前authority。本批未改受批DSL或投影字段实现。 | 只覆盖本次exact-set，不包含未来未审字段、HEAD、roots或receipt；摘要不生成产品语义、不作candidate ID。未来受批字段变化须按原流程拒绝并重审。 |
| G1已批准实现 | Decision的g1-approved-delta已批准Version/Capability独立owner、Status、Executor C run_one/SDK runOne等delta；Future、crypto/filesystem、SecureRandom、Time/Random既有批准保留。 | 本批未发现需重新裁决的受批字段变化，不重开上述合同。旧报告的owner/候选待定文字不能覆盖后来的current-source approval。 |
| 历史authority | Decision明确历史reviewer/status/authority只作provenance；当前批准使用既有Decision入口。 | 不把历史reviewed、代理审查或本报告当作有权维护者签审；不新增批准registry，不将人工ledger作为Compiler/Generator输入。 |
| 正式签审 | 2026-10-20项目维护者正式签认既有G0/G1及I0/META§6.6补充；351行既有批准继续有效、不重审。来源沿既有Decision登记。 | 正式合同签认已完成；本次签认不替代metadata原90000ms门禁。B5最新技术结果以Plan0042/0045/0046 currentStatus为准，签认不代替CI或release。 |
| 规格同步 | Spec0003及OFSTD台账保留较早阶段状态；当前实施以最新Decision和live Source为准。既有官方更新因旧H1校验被拒，directEditFallbackAllowed=false。 | 待官方入口恢复后同步；不手改受管正文/doc-op，不跨仓修AIAudit，不借旧状态重复开发。旧标题与owner加固后置。 |
| B4/B5及外部门禁 | 源码批次须先闭合原fast、audit和正常本地提交，再沿原流程建立同源同版本A/B。S28路径缺失，旧通过记录只作历史线索。 | 本机Native/WASM、SDK、profile、真实fresh/offline消费者及严格readback仍须当轮闭合。跨平台、release-binding、真实OFSC、维护者签审及正式发布分别pending；局部绿色不能替代。 |
## conclusions [结论]
> 要求：基于发现得出的结论。结论必须由发现直接支撑，不做无据推断。

项目维护者已于2026-10-20正式签认既有G0/G1、I0及META§6.6补充合同；原351行批准继续有效、不重审。对象沿既有Decision和原合同入口绑定；appendix保留历史，其旧待审文字不撤销本次签认。报告不产生产品语义、不代替运行验收。

## recommendations [建议]
> 要求：基于结论提出的可操作建议。每条建议应指明责任方和优先级。

主代理复核正式签认、保护区与门禁证据，不重复审定同值351行。本次正式签认不替代metadata原90000ms门禁；B5最新技术结果以Plan0042/0045/0046 currentStatus为准。跨平台与OFSC外部验收按用户要求后置，release不属于本次签认结论。

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

2026-10-20项目维护者正式合同签认已记录；351行既有批准继续有效。metadata.status=draft为官方update禁止改写的保留字段，不表示本次签认待定。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

复核本轮正式签认及唯一权威链；B5最新技术结果以Plan0042/0045/0046 currentStatus为准。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

本次正式签认不替代metadata原90000ms门禁；B5最新技术结果以Plan0042/0045/0046 currentStatus为准。351行原批准继续有效，S48/F原件保持；跨平台/OFSC外部验收及release不属于本次签认结论。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

| 版本 | 日期 | 变更摘要 |
|---|---|---|
| 0.1 | 2026-10-04 | 首次归档 G0 逐字段待审映射；状态 draft，未批准。|

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

拟议结论（待审）：expected 取当前获批 DSL identity/public metadata/类型/ownership 与同一 DSL 输入 digest 绑定的既有 IR 事实（独立于 readback/observation）；IDL/renderplan 只作 actual 侧生成观察，不能产出 expected。DSL 未表达的审批字段仅取可定位的获权人工 authority。

Actual：IDL/renderplan 为生成观察；真实 C/SDK 文件、Native/WASM export、consumer/receipt 按阶段提供实际 readback，plan/render 非运行证据。冻结旧 final candidate/target 只读作 provenance、不喂新 runner；coverage/digest 合格的当前 predecessor receipt 保留 Spec0002 阶段交接/readback 复用/失效角色。不得用 receipt/observation 补 expected/审批。

沿用现有唯一 candidate ID 入口；不定算法/roots 是否入 ID，不前移 candidateId。Spec0002：clean post-cutover final candidate 创建前允许 null、创建后唯一固定。source/roots/digest/lifecycle 拟绑定同一 manifest/receipt/writer；Spec 无 roots 键，绑定与阶段待 G0 人审，不新增字段/入口。
本附录完整承载来源映射中的18个逐字段 H3。各块按原顺序通过受管 doc update append 逐节写入；来源块摘要与每步 doc-op 对照保存在本任务 owner 临时验收清单中。

### mappingCoverage [映射计数]

逐字段待审拟案，不修改Spec或批准命名。`Spec0002`=`docs/root/spec/0002-ofsl-v2-migration-manifest-and-candidate-protocol.md`；依据Plan0042:100、Plan0045:80（见父级链接）。`rowSchema`：69位置、65唯一叶（63顶层、2个`resourceResult`嵌套叶）；含父键为64顶层/66节点。`exposure/publicOwner/cSymbol/cSignature`各重复两次，扁平语义待审。`candidateIdentity`:166–174有26主字段（10标量、5摘要map、3aggregate、6receipt、coverage map、`requiredProfiles`）；另需dirty state/toolchain versions/active/frozen target事实。180–183含`manifestRevision/previousManifestDigest/candidateInputs`及7个冻结输入子键。

证据：`L`=`tests/migration/v2/inventoryModel.mjs`的active registry/live DSL；`I*`=同DSL输入digest绑定的独立IR expected拟案，未批准；`O`=`scripts/generator/lib/generation-observation.mjs`的IDL/renderplan；`F`=真实生成文件/Native/WASM export/consumer readback；`K`=Core/vector；`A`=精确获权authority；`H`=冻结历史provenance；`R`=Spec允许且coverage/digest合格的当前链receipt。`O/H/R`不得产生expected/approval。候选读取落盘inventory/observation；同输入digest freshness未证。

rowSchema各位置按Spec为必需键，不可省略。`null?`为Spec未定空值，仅依明确规则允许null。缺字段/冲突/覆盖不足须阻断并记录blocker；未定阶段失败语义待G0签审。阶段：`Inv`=current inventory；`D`=decision-reviewed；`DF/IF`=DSL/IDL frozen；`CG`=contract-green；`OG/MG`=OFSTD/MODULES green。表中“约束”含required/null、阶段及缺失/失败语义。

### rowIdentity [身份字段]

| 字段 | 来源拟案 | 约束 |
|---|---|---|
| `rowId` | `L`由unit/kind/declarationId组合；`I*` identity key；`O`映射`sourceRowId` | 非空canonical键；Inv覆盖、重复或错映射阻断 |
| `profile` | `L`由active registry membership；`I*`绑定同一active集合 | 非空；不属于active registry即失败 |
| `contractUnit` | `L` registry与DSL路径；`O`模块名仅可交叉核对 | 非空；Inv/DF错配阻断 |
| `kind` | `L` Compiler解析结果；`O`逐类 observation | 限`global/method/type/container`；类型/覆盖冲突阻断 |
| `declarationId` | `L` canonical声明身份；`O`只作源行关联 | 非空canonical ID；漏项/重项阻断 |
| `sourcePath` | `L`实际DSL路径；`I*`输入锚点 | 非空且与unit路径一致；路径漂移阻断 |

### rowCurrent [当前字段]

| 字段 | 来源拟案 | 约束 |
|---|---|---|
| `sourceSignature` | `L` live DSL parse；`I*`同DSL输入digest绑定的独立IR expected来源建议待审；`O`辅助观察 | Inv validator要求非空对象；Spec0002 L118要求`add`行current fields为`null`，冲突待人审 |
| `sourceDeclarationDigest` | `L` canonical JSON SHA-256的规范化`{sourcePath,line,sourceSignature}`对象；`I*`同输入digest绑定 | Inv validator要求64位且等于该对象摘要；不证明DSL原始字节freshness。Spec0002 L118要求`add` current fields为`null`，冲突待人审 |
| `exposure`（current） | `L`当前DSL metadata；`I*`；`O`只观察 | 当前确无值可显式null；与decision同名扁平语义待审 |
| `publicOwner`（current） | `L`当前DSL metadata；`I*`；`O`只观察 | 当前确无值可显式null；与decision同名扁平语义待审 |
| `cSymbol`（current） | `L/I*`投影输入；`O`C ABI计划；`F`生成头/export | null仅按当前/动作规则；与projection同名待审 |
| `cSignature`（current） | `L/I*`签名；`O`C ABI计划；`F`生成头 | null规则待审；CG应读真实签名 |
| `cppPath` | 当前inventory row构造为null；`F`未来生成路径才可证明 | 合法null/填充阶段待审；不能由目录推断 |
| `tsPath` | 当前inventory row构造为null；`F`未来生成路径才可证明 | 合法null/填充阶段待审；不能由目录推断 |
| `lifecycle` | `L`声明签名的lifecycle；`I*`核对；`O`资源观察仅辅助 | 无lifecycle时null待按当前事实保留；CG/OG行为再验 |

### rowDecision [决策字段]

| 字段 | 来源拟案 | 约束 |
|---|---|---|
| `action` | 声明差异由`L`发现，结论由`A`签定；`H`只作provenance | 枚举`add/retain/rename/move/split/merge/delete`；D前缺结论即blocked |
| `targetDeclarationId` | `A`逐行映射；不得由`O/H`补 | delete须null；blocked须null；split/merge目标闭合待证 |
| `exposure`（decision） | `A`；获批后写DSL；`O/H`无approval权 | 与current同名键是否单值待签；blocked/delete条件见差异清单 |
| `publicOwner`（decision） | `A`逐行决定；获批后DSL投影 | blocked须null；delete/无公开owner空值规则待签 |
| `publicSubject` | `A`及Spec0003 closed registry；获批后DSL | blocked/delete须null；reviewed必须可定位 |
| `publicVerb` | `A`及Spec0003 closed registry；获批后DSL | blocked/delete须null；closed映射缺失即blocked |
| `threadSafe` | live DSL属性可作`L`事实；预期值仍待`A`签审；`O`只观察 | null/value规则未定；D/CG差异阻断 |
| `requires` | `L` DSL attributes + `A`审批；`O`只观察 | 数组；Spec默认`[]`；权限缺项在D/DF阻断 |
| `resourceCapability` | `L/I*`资源声明 + `A`批准 | 无资源时是否null待审；OG/MG核实际语义 |
| `semanticRetention` | `A`决定；不得从同名推断 | boolean；D缺值阻断 |
| `renameRequired` | `A`决定；与action复合规则一致 | boolean；D缺值阻断 |
| `oldSurfaceAction` | `A`批准的旧面处置；`F`负向readback | 空值政策待审；cutover缺negative证据失败 |
| `encodingDecision` | `A`决策并由DSL契约表达 | 空值政策待审；DF/IF不一致阻断 |
| `verbDecisionStatus` | `A`的逐行决策状态 | 未决/blocked须按状态机列blocker；不得借allowed-set补映射 |

### rowTypes [类型字段]

| 字段 | 来源拟案 | 约束 |
|---|---|---|
| `inputs` | `L`参数签名；`I*`独立IR；`O`只做观察比较 | null/空数组区分待审；IF/CG投影不一致阻断 |
| `output` | `L`返回签名；`I*`；`O`仅观察 | 无返回与null编码待审；IF/CG冲突阻断 |
| `carrier` | DSL/IR类型表达 + `A`批准的边界编码 | null和值规则待审；CG跨边界readback缺失阻断 |
| `nullable` | DSL/IR可空性 + `A` | 显式值/null规则待审；CG类型投影错配阻断 |
| `ownership` | DSL/IR ownership/lifecycle + `A` | 不从target/observation补；CG/OG语义冲突阻断 |
| `borrow` | DSL/IR借用边界 + `A` | null合法性待审；资源语义需OG/MG证据 |
| `transfer` | DSL/IR转移边界 + `A` | null合法性待审；缺真实生命周期证据阻断 |
| `error` | DSL errors与C ABI/SDK错误投影；`O`只观察 | 无错误的表示待审；CG跨语言错误readback缺失阻断 |

### rowResources [资源字段]

| 字段 | 来源拟案 | 约束 |
|---|---|---|
| `ownerUnit` | `L/I*`资源声明；获批resource authority；实际绑定待`K` | 无资源/null规则未定；OG/MG关联缺失阻断 |
| `ownerInstance` | `L/I*`类型边界；实例归属由运行时证据`K`验证 | 跨实例/null规则待审；实际实例错配阻断 |
| `resourceResult.relation` | `L/I*`resource result；`O`有时为空且当前会跳过比较 | 关系枚举/null未定；观测缺值不得自动通过 |
| `resourceResult.dependencies` | `L/I*`依赖声明 + `A` | 集合/null规则待审；引用不闭合阻断 |
| `destroySemantics` | lifecycle authority + Core/vector `K` | null规则待审；`OG/MG`前不得声称语义GREEN |

### rowProjections [投影字段]

| 字段 | 来源拟案 | 约束 |
|---|---|---|
| `cHeader` | `O`C ABI render plan；`F`真实生成头 | delete/blocked按投影null规则；已在`TARGET_PROJECTION_KEYS`并会读回 |
| `cSymbol`（projection） | `A`命名决策 + `L/I*`投影；`O`计划；`F`头/export | 与current同名字段关系待审；delete/blocked须null |
| `cSignature`（projection） | `L/I*`类型与签名 + `O`计划；`F`真实头 | null按动作/blocked规则；CG必须核真实声明 |
| `cppNamespace` | `O`由IDL owner投影；`F`真实C++ SDK | 空值规则待审；CG实际SDK缺失阻断 |
| `cppClass` | `O`IDL owner投影；`F`真实C++ SDK | 空值规则待审；CG实际SDK缺失阻断 |
| `cppMethod` | `A`语义名+`O`投影；`F`真实C++ SDK | delete/blocked等null；CG差异阻断 |
| `tsExport` | `O`IDL投影；`F`真实TS SDK/package | 动作null规则待审；CG/consumer缺失阻断 |
| `wasmExport` | `O`C ABI计划；`F`真实WASM exports | delete/blocked须null；WASM实际缺失阻断 |
| `packageExport` | `O`IDL投影；`F`pack/materialized package与consumer | 空值规则待审；offline readback缺失阻断 |

### rowImplementation [实现字段]

| 字段 | 来源拟案 | 约束 |
|---|---|---|
| `generatedCoreAnchor` | `O`生成锚点；Spec只准在`CONTRACT_GREEN`闭合 | 无锚点可null仅按eligible规则；不得作Core语义证据 |
| `semanticCoreEvidence` | 真实Core改动与向量`K`；Spec在`OFSTD_GREEN/MODULES_GREEN`填充 | 更早阶段保持null；到阶段缺证则blocked |
| `changeOwner` | 获批owner/write-set authority `A` | null和值规则待审；无owner不得开产品slice |
| `writeSet` | 已获批受管精确写集 `A` | null和值规则待审；越界即停 |

### rowValidation [验证字段]

| 字段 | 来源拟案 | 约束 |
|---|---|---|
| `caseIds` | 获批case graph/runner `A`；真实receipt `R` | 非空性由当前inventory validator要求；未分配case阻断 |
| `developmentOwnerStage` | 获批case allocation与stage graph `A` | 具体合法值需与Spec固定图一致；receipt缺stage阻断 |
| `finalPolicy` | 获批case graph `A` | 由统一final策略读回；值缺失/重复计数阻断 |
| `receiptScope` | 获批case graph `A`及现有receipt `R` | scope必须与case唯一归属一致；不匹配阻断 |
| `sharedVectors` | 获批共享向量ID与实际结果`K/R` | 空值政策待审；需跨语言一致时不得以`O`替代 |
| `negativeVectors` | 获批负向向量及实际拒绝结果`K/R` | 空值政策待审；缺负例时对应门禁不闭合 |
| `oldSurfaceNegative` | cutover后真实旧面负向readback `F/R` | 阶段前可空与否待审；cutover缺失阻断 |
| `readbackDigest` | 对readback证据字节/规范行计算；`R`绑定 | 未物化阶段是否null待审；digest不等仅证明字节漂移，不证明approval |

### rowGovernance [治理字段]

| 字段 | 来源拟案 | 约束 |
|---|---|---|
| `authorityBasis` | `A`精确受管逐行表路径或Spec列出的唯一规则ID | 不得自由文本；reviewed不能唯一定位则blocked |
| `reviewer` | 实际有权维护者签审记录 `A` | 不能从author/source/receipt推定；未签审保持blocked |
| `reviewedAt` | 实际签审时间 `A` | 不得由生成时间补；缺审计记录阻断 |
| `status` | Spec状态机与实际逐行结论 | 仅合法枚举；ambiguous/manual/unmapped归blocker并设blocked |
| `blockerReasons` | 逐项未决/冲突记录 | blocked时非空；关闭全部blocker前不得前进 |
| `generationRunId` | 实际Generator run `O` | 与同候选生成证据绑定；run不等/缺失阻断 |

### targetReadbackShape [目标回读结构]

`tests/migration/v2/targetReadbackModel.mjs`的36个数组key为15 decision（含`relatedRowIds`）、8 type、4 resource、9 projection。`tests/migration/v2/candidateMaterializer.mjs`的`materializeReadbackRow`输出41个顶层字段：36项加`rowId/status/publicMethod/generatedCoreAnchor/sourceEvidence`；前述rowId/status/generatedCoreAnchor与Spec字段重合，publicMethod/sourceEvidence是readback扩展。

`sourceEvidence`包含`sourceRowId/targetDeclarationId/moduleObservationDigest/generatedCoreAnchor/directResourceTypes/observedTypeMetadata`，后者含`resourceCapability/threadSafe`。当前validator仅核`sourceEvidence.generatedCoreAnchor`，不闭合整个sourceEvidence shape。此36数组/41输出清单不等于70个Spec row路径已由实际validator闭合；`cHeader`已包含在9个projection key中。

### rowModelDifferences [模型差异]

`tests/migration/v2/inventoryModel.mjs`中`SPEC_ROW_REQUIRED_KEYS`有41项、`TARGET_DECISION_REQUIRED_KEYS`有63项。`validateTargetDecisionRow`经`validateSpecRow`另强制`cppPath/tsPath/lifecycle`，并强制`ordinal/relatedRowIds`，共68个顶层键。`sourceLine/sourceSignatureDigest`不在Spec rowSchema但已在63项数组且另有类型/摘要校验。validator只要求`resourceResult`根键，不逐项要求两个Spec子键。41/63数组、68 validator顶层键、Spec 64顶层/66路径节点、目标68顶层+2 nested=70路径口径不同；validator未闭合70路径。

模型扩展：`sourceLine/sourceSignatureDigest`从live DSL提取并参与identity比较；`ordinal`为正整数；模型对每行都要求`relatedRowIds`数组。Spec未列前三项；Spec line 118仅对`split/merge`条件要求`relatedRowIds`。本次所读validator未证明关联闭合。模型`resourceResult`根对象与Spec relation/dependencies叶的语义、required/null待签审。

`TARGET_PROJECTION_KEYS`共9项，含`cHeader`；`targetReadbackModel`检查键/类型并在target非null时逐值比较。materializer target为null时可用observation填充，非真实文件actual；`cHeader`不属缺项。

待裁冲突：①Spec L118要求`add` current全null；Inv validator要求`sourceSignature`非空对象、`sourceDeclarationDigest`非空64位摘要，target/current比对绑定`sourceLine/sourceSignatureDigest/sourceDeclarationDigest`；Spec/model冲突待人审（摘要口径见本节sourceDeclarationDigest行）。②Spec blocked-null要求`targetDeclarationId/publicOwner`为null，validator未强制；③reviewed `global+portable_api`的owner/subject/verb/cSymbol string与`delete`的subject/verb及projection null组合待判；④`split/merge`全局关联闭合未证；⑤模型扩展字段及`resourceResult`根对象与Spec嵌套叶对应待签审。仅登记差异，不判产品BUG。

证据行：`tests/migration/v2/inventoryModel.mjs:30-94,120-174,246-294,435-551`；`tests/migration/v2/targetReadbackModel.mjs:34-78`；`tests/migration/v2/candidateMaterializer.mjs:70-95,235-281,365-486`；`scripts/generator/lib/generation-observation.mjs:48-80,504-540,643-746`。materializer从落盘`current-inventory.json`、旧target rows及observation造readback；仅比较部分字段，`observed.resourceResult===null`跳过；validator以target为基线。这不证明G0 expected。

### candidateScalars [候选标量]

| 字段 | 必需/空值、来源拟案 | 阶段/失败 |
|---|---|---|
| `schemaVersion` | Req；非空；materializer固定值并由manifest validator核对 | 每阶段固定；错值即拒绝manifest |
| `releaseVersion` | Req；materializer读既有版本入口；expected只取获批版本authority | candidate全程一致；不符即停 |
| `migrationRunId` | Req；现有receipt链选择；`CONTRACT_GREEN`起固定 | 上游coverage变化须按最早失效阶段重开 |
| `candidateId` | Req但pre-clean-final可null；Spec要求唯一入口创建后固定；当前validator在pre-cutover全程强制null | clean post-cutover final candidate前null；提前/重复创建或缺ID阻断 |
| `parentCandidateId` | Optional；由前一有效candidate关系产生，不从旧历史target推 | repair时按coverage规则；关系未证则pending |
| `parentManifestDigest` | Optional；现有链writer返回的前序digest；非null须摘要有效 | 新链必须绑定真实父清单；不手填 |
| `sourceTreeDigest` | Req；materializer对inventory/target/IDL/artifact等摘要组装 | 始终必填；freshness/roots覆盖不足不能判candidate有效 |
| `sourceCommit` | Optional；当前pre-cutover validator强制null；已提交revision绑定时才提供 | final-commit receipt要求时必填且tree一致 |
| `cutoverDigest` | Req键；当前pre-cutover validator强制null | `CUTOVER_APPLIED`前null，之后非空不可变；阶段不符失败 |
| `generationRunId` | Req；取Generator observation并和artifact index交叉核对 | 必须同run；run缺失/漂移阻断 |

### candidateDigests [候选摘要]

| 字段 | 必需/空值、来源拟案 | 阶段/失败 |
|---|---|---|
| `sourceDigestMap` | Req；materializer调用`sourceUnitDigestMap(root,target.rows)`生成；摘要不授approval，且unit范围仍受旧target rows影响 | unit canonical排序；集合/内容漂移失效；不得当新expected |
| `idlDigestMap` | Req；来自`O`各module的IDL digest | same-run生成观察；不作为独立expected |
| `cabiDigestMap` | Req；来自Generator artifact index中的实际C ABI artifacts | 对应CG readback；缺unit/摘要漂移阻断 |
| `sdkDigestMap` | Req；来自Generator artifact index | 对应SDK artifacts/consumer readback；缺失阻断 |
| `wasmDigestMap` | Req；来自Generator artifact index | 对应WASM artifacts/exports；缺失阻断 |
| `aggregateSourceDigest` | Req；materializer由有序`sourceDigestMap`计算 | 必须等于canonical map摘要；不代表source正确 |
| `aggregateIdlDigest` | Req；由`idlDigestMap`计算 | 必须等于map摘要；不能升格为expected |
| `aggregateArtifactDigest` | Req；由C ABI/SDK/WASM maps计算 | 必须等于三类artifact maps摘要；摘要不代替readback |

### candidateReceipts [候选凭据]

| 字段 | 必需/空值、来源拟案 | 阶段/失败 |
|---|---|---|
| `contractReceipt` | Req字段；current model存于`receipts.contractReceipt`，初始null | `contract-green`才需有效receipt与coverage；obs不作审批 |
| `ofstdReceipt` | Req字段；current model存于`receipts.ofstdReceipt` | `ofstd-green`有效；含Wave1/Wave2内部sub-receipt；缺失阻断 |
| `moduleReceipt` | Req字段；current model存于`receipts.moduleReceipt` | `modules-green`绑定Core/vector evidence；缺失阻断 |
| `cutoverReadyReceipt` | Req字段；当前G0/Spec定义阶段角色，已读validator只覆盖到modules-green | 到cutover-ready的合法null/创建条件由既有authority逐项确认 |
| `cutoverReceipt` | Req字段；旧cutover receipt仅history，当前链需同candidate | 到cutover-applied绑定真实负向readback；不得复用frozen final |
| `finalReceipt` | Req字段；当前尚无本轮final证据 | final-green完整门禁产生；缺失不得宣称GO |
| `receiptCoverageDigestMap` | Req对象；固定键及当前阶段分配见下表 | 每阶段只填对应coverage；任一上游变更使下游失效 |

### candidateCoverage [覆盖摘要]

| 字段 | 必需/空值、来源拟案 | 阶段/失败 |
|---|---|---|
| `receiptCoverageDigestMap.contract` | Req；materializer初始null，`contractReceipt`有效后填 | `contract-green`前null；receipt/coverage不符则阻断下游 |
| `receiptCoverageDigestMap.ofstd` | Req；materializer初始null；由OFSTD Core/vector coverage产生 | `ofstd-green`后必需，失配使OFSTD及下游失效 |
| `receiptCoverageDigestMap.modules` | Req；materializer初始null；由modules Core/vector coverage产生 | `modules-green`后必需，失配使modules及下游失效 |
| `receiptCoverageDigestMap.caseAllocation` | Req；materializer由既有case allocation digest填入 | contractReceiptModel.mjs:224–227仅核caseRowCount、graph digest及aggregateDigest格式；未证aggregateDigest等于该map值，map绑定待核/拟案。candidateInputs.caseAllocationCoverageDigest依Spec0002 L180仅在clean candidate创建时冻结，属另一阶段 |
| `receiptCoverageDigestMap.cutover` | Req；materializer初始null；由已批准cutover write set绑定 | `cutover-applied`阶段依既有入口填充；缺失阻断 |
| `receiptCoverageDigestMap.final` | Req；materializer初始null；由final source/artifacts绑定 | `final-green`阶段依既有入口填充；缺失不得宣称GO |

### candidateProfiles [配置与版本链]

| 字段/事实 | 必需/空值、来源拟案 | 阶段/失败 |
|---|---|---|
| `requiredProfiles` | Req且有序；materializer按current profile summary与`modules.json`唯一registry取unit集合 | profile/unit exact-set漂移即失败；初始`idl-frozen/pending-core/reuse=false`不代表GREEN |
| per-profile `profile` | Req概念；由current inventory profile与唯一modules registry确定 | ordered profile set漂移即失败 |
| per-profile `contractUnits` | Req概念；由唯一modules registry组合提供 | 与digest maps覆盖必须一致 |
| per-profile `stage` | Req概念；materializer初始写`idl-frozen` | 只允许Spec阶段机中的状态；越阶段阻断 |
| per-profile `result` | Req概念；materializer初始写`pending-core` | 不能把pending解释为GREEN；无receipt阻断 |
| per-profile `reuse` | Req概念；materializer初始写`false` | 仅依据现有coverage复用规则；不得手填true |
| per-profile `digest` | Req概念；materializer由unit的IDL/C ABI/SDK/WASM digest计算 | digest与unit maps不符即失败 |
| dirty state | Req概念；当前manifest `dirtyState`，初始未绑定commit | clean final candidate条件未满足不得分配candidateId |
| toolchain versions | Req概念；当前`toolchainVersions`记录Node | 必须跟随候选冻结；版本缺失/变化语义待G0签审 |
| active target set | Req概念；当前从`ofsl/registry/sdk-targets.json`读取为`activeTargets` | registry精确集与候选不一致即失败；不得用旧集补值 |
| frozen target set | Req概念；当前从`ofsl/registry/sdk-targets.json`读取为`frozenTargets` | 仅记录当前registry的冻结集；不得作为新expected |
| `manifestRevision` | Spec链属性；初始必须1，receipt追加后单调按合法阶段推进 | current validator校验pending=1、contract=2、ofstd=3、modules=4 |
| `previousManifestDigest` | Spec链属性；初始null，后续receipt append必须绑定前版 | 缺digest或链断裂阻断；不能重写冻结revision |

### candidateInputsRootsHistory [候选输入、根与历史]

`candidateInputs`是Spec明定的冻结对象；clean candidate创建前整个对象为null，创建时由既有唯一入口冻结。后续只追加stage结果/receipt，任一输入变化令candidate失效。

| 字段 | 必需/空值、来源拟案 | 阶段/失败 |
|---|---|---|
| `candidateInputs.candidateId` | clean candidate创建入口分配的同一candidate ID | 创建时必需且唯一；不得手填或提前生成 |
| `candidateInputs.postCutoverSourceTreeDigest` | cutover后source tree digest；expected身份由DSL/source authority决定 | 创建时必需；后续变化令candidate失效 |
| `candidateInputs.cutoverDigest` | 已批准cutover receipt/write set摘要 | 创建时必需；不得由observation补造 |
| `candidateInputs.version` | 既有版本入口与获批major | 创建时必需；与manifest releaseVersion不一致即停 |
| `candidateInputs.toolchain` | 既有toolchain读取结果 | 创建时必需；冻结后变化令candidate失效 |
| `candidateInputs.requiredProfiles` | 唯一modules registry派生的有序profile/unit集合 | 创建时必需；集合改变令candidate失效 |
| `candidateInputs.caseAllocationCoverageDigest` | 当前case allocation receipt coverage digest | 创建时必需；摘要缺失/漂移阻断 |

Spec没有roots字段，当前manifest构造也没有source/output/delivery root字段。Plan0042 G0要求candidate ID、source/output/delivery roots及manifest/report/receipt/baseline路径由现有唯一入口分阶段返回并显式传递、验证路径和身份；根入口和绑定阶段由G0有权人确认，不新增key/入口。clean post-cutover之前candidateId必须null，创建后唯一固定；`tests/migration/v2/contractReceiptModel.mjs:199-282`的`validateCandidateManifest`仅覆盖pre-cutover candidate链且强制null，不能据此断言全仓没有post-cutover分配入口或推断其已完成。

materializer另有`manifestDigest/status/targetDecisions/currentInventory/generatorDigestMap/templateDigestMap/targetReadback/generatorArtifacts/caseAllocation/semanticCoreEvidence`等扩展字段，以及前列dirty/toolchain/target facts；nested shape须与Spec逐项对照。Spec列`contractReceipt/.../finalReceipt`，当前模型在`receipts.*`下；嵌套差异待G0签审。历史candidate/target只作provenance；合法前序receipt仍按Spec阶段与coverage交接、readback、失效，不成为expected或审批。
