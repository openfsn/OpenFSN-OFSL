---
id: ofsl-spec-v2-migration-manifest-candidate-protocol
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: active
module: root
version: "3.22"
datetime: "2026-09-28T11:34:47+08:00"
---

# title [OFSL v2 迁移 Manifest 与单候选协议及精准增量验收治理规范]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 已接受的上级公共 API 分层规格 |
| `overview` | 迁移 manifest 的目的、边界与声明上限 |
| `scope` | current inventory、target decision、target readback 与 candidate receipt |
| `requirements` | 完整覆盖、无第二真源、候选绑定和失效规则 |
| `principles` | 文件角色、逐行 Schema、状态机、digest 与串行接力 |
| `structuredRules` | 可机械审计的 manifest/candidate 约束 |
| `featureList` | 规格与后续实现条目 |
| `acceptanceRecords` | 治理审查与技术待审记录 |
| `currentStatus` | active 治理状态与下一步 |
| `versionHistory` | 文档版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL v2 公共 API 分层与投影草案](0001-ofsl-v2-public-api-layering-and-projection.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本规格定义OFSL v2 breaking upgrade的迁移清单、机器readback和候选绑定协议，解决全部declaration是否有迁移动作、冻结后的DSL/IDL/C ABI/SDK是否与审核决定完全一致、后续OFSTD/独立模块/final receipts是否属于同一不可变候选。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

现有人工台账能证明名称被逐项讨论，但不能证明live signature、auth variant、resource dependency、生成物和候选digest同源；缺少机器协议会让每个阶段各自维护一份状态并重复生成/验收。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

迁移checker、DSL/Compiler/Generator readback、Plan0037/0036/0003/0038 receipt维护者和审查者。读者应据此判断coverage、digest、状态和阶段接力是否闭合。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本规格不定义公共API语义，不被Compiler/Generator/Runtime当作语义registry，也不授权实施。公共语义只在RFC accepted后由`.ofsl.ts`→IR→IDL主链拥有；本规格只提供迁移审查和证据对账协议。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

| 范围 | 包含 | 不包含 |
|---|---|---|
| active surface | Foundation globals、OFSTD 11 unit、`crypto/filesystem/logger` 的所有 service/type/callback/resource/method | frozen Node/PHP/Java/Python 新生成或历史文档改写 |
| target | v2 DSL metadata、类型/carrier、C ABI、C++/TS owner、WASM/export、删除动作 | Core 算法语义 |
| evidence | current inventory、target decision、target readback、case allocation、candidate manifest、阶段 receipts | 用文档描述替代编译/运行证据 |
| consumer | 通用基础计划、Plan0036、Plan0003、最终候选计划 | Generator/Runtime 直接消费 target decision |

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [ ] current inventory MUST 只从 live DSL declaration 与 `modules.json` 的 active profile/unit membership 自动提取；IR/IDL 只能作为现状一致性 readback，不能与 DSL 合并计数或反向补声明。禁止手填声明数量或按目录/glob 猜测 owner。
- [ ] 每个 current declaration MUST 恰有一个稳定 `rowId` 和一个 `targetDecision`；新增 target declaration 也必须有 `action=add` 行。
- [ ] `targetDecision` 只供迁移 checker 与人工审查，Compiler/Generator/Runtime MUST NOT 读取它生成公共语义。
- [ ] active DSL freeze 后，所有 v2 语义字段 MUST 由 DSL/IR/IDL 形成 `targetReadback`，并与审核决定逐字段相等。
- [ ] 任一 missing、unexpected、ambiguous、manual-only、digest mismatch 或旧面未删除 MUST fail-closed。
- [ ] 通用基础、OFSTD、独立模块、cutover 与 final receipts MUST 绑定同一 candidate identity；源或产物变化使后续 receipt 失效。

## principles [规格细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### artifactRoles [五类制品与唯一职责]

| 制品 | 计划路径 | 写入者 | 消费者 | 真源地位 |
|---|---|---|---|---|
| current inventory | `tests/migration/v2/current-inventory.json` + `tests/migration/v2/current-inventory/**` | live DSL + active registry extractor | migration checker、人工审查 | index 是唯一 canonical index；JSONL shard 为其受完整性保护的派生快照，IR/IDL仅readback |
| target decisions | `tests/migration/v2/target-decisions.json` + `tests/migration/v2/target-decisions/**` | 维护者审查批次 | migration checker | index 是唯一 canonical index；JSONL shard 受 index 完整性字段保护，不是运行时 registry |
| target readback | `reports/migrations/v2/target-readback.json` | v2 DSL/IR/IDL/C ABI/SDK readback | migration checker、receipt aggregator | v2 source/产物派生证据 |
| case allocation | `reports/migrations/v2/case-allocation.json` | target readback + 现有 test files/runner stage graph 的 canonical allocator | Plan0037/0036/0003/0038 stage runner | 单候选执行去重账，不是长期 test registry |
| candidate manifest | `reports/migrations/v2/candidate-manifest.json` | canonical receipt aggregator | Plan0036、Plan0003、final acceptance | 候选身份与阶段 receipt 索引 |

`target-decisions.json` 在 cutover 后只作为历史迁移证据保留。任何后续 API 变更必须直接修改 DSL 并走新的 RFC/计划，不得继续把该文件当作 symbol、owner 或 type registry。

`current-inventory.json` 与 `target-decisions.json` 分别是各自唯一 canonical index；逐行数据 MAY 放在 deterministic UTF-8 JSONL shards。index MUST 记录每个 shard 的 `path`、`rowCount`、`sizeBytes`、`sha256` 及 aggregate digest，materialize 后仍 MUST 按本规格逐行 schema 校验。shard 不是第二 registry，index 与 materialized rows 不得分叉；每个 index/shard 文件 MUST 小于 40K。

### rowIdentity [逐行身份与覆盖]

`rowId` 格式固定为 `<contractUnit>:<kind>:<declarationId>`；method 必须使用 Compiler canonical declaration ID，不得只用可能重复的方法短名。新增 declaration 使用其目标 canonical ID。

inventory MUST 覆盖 Compiler 实际发现的全部 active declaration，不以文档计数替代。`kind` 只允许 `global/method/type/container`：OFSTD declaration rows=`7 globals + 181 methods + 52 current types = 240`，另有 `11 container` rows，二者不重叠，总计 251 个 current rows；新增 `Duration/Instant/ClockInfo` 等目标声明必须另建 `action=add` row，不得改写 52 的 current 基线。独立模块至少包含 `crypto` 68 methods、`filesystem` 11 methods及全部11个类型声明、`logger` 1 method，并自动纳入其它 type/container declaration。实际 extractor 结果与该基线不一致时必须先解释差异，不能更新期望值掩盖漏项。

### rowSchema [逐声明必填字段]

| 列组 | 必填字段 |
|---|---|
| identity | `rowId/profile/contractUnit/kind/declarationId/sourcePath` |
| current | `sourceSignature/sourceDeclarationDigest/exposure/publicOwner/cSymbol/cSignature/cppPath/tsPath/lifecycle` |
| decision | `action/targetDeclarationId/exposure/publicOwner/publicSubject/publicVerb/threadSafe/requires/resourceCapability/semanticRetention/renameRequired/oldSurfaceAction/encodingDecision/verbDecisionStatus` |
| types | `inputs/output/carrier/nullable/ownership/borrow/transfer/error` |
| resources | `ownerUnit/ownerInstance/resourceResult.relation/resourceResult.dependencies/destroySemantics` |
| projections | `cHeader/cSymbol/cSignature/cppNamespace/cppClass/cppMethod/tsExport/wasmExport/packageExport` |
| implementation | `generatedCoreAnchor/semanticCoreEvidence/changeOwner/writeSet` |
| validation | `caseIds/developmentOwnerStage/finalPolicy/receiptScope/sharedVectors/negativeVectors/oldSurfaceNegative/readbackDigest` |
| governance | `authorityBasis/reviewer/reviewedAt/status/blockerReasons/generationRunId` |

`authorityBasis` 是治理必填字段，必须是精确受管逐行表路径（例如 Plan0003 的独立模块矩阵）或本规格列出的唯一机械规则 ID；不得写“人工确认”“按约定”或不可定位的自由文本。`status=decision-reviewed` 时 `authorityBasis` 必须能唯一定位每个 `publicSubject/publicVerb`、permission、resource、deletion 与 projection 决策；`status=blocked` 时 `targetDeclarationId/publicOwner/publicSubject/publicVerb/cSymbol/cSignature/wasmExport` 等未获批准的目标字段必须为 `null`，并且 `blockerReasons` 必须为非空数组。除明确列出的 approved add rows 外，缺少 authorityBasis 或只有 allowed-set 而无逐行依据的 row 必须保持 blocked。

`action` 只描述 DSL declaration identity 的结构变化，只允许 `add/retain/rename/move/split/merge/delete`。`add` 行的 current fields 必须为 `null`，`delete` 行的 target/projection fields 必须为 `null`；`split/merge` 必须显式记录 `relatedRowIds`，不得靠文字备注表达多对多关系。current surface 确实没有的字段可以为 `null`，但不得省略 key。

人工台账的复合标记不得原样写入 `action`：`M→action=move`；单独 `R→action=retain`，与其它结构动作并存时写 `semanticRetention=true`；单独 `N→action=rename`，与 `M` 并存时保持 `action=move` 且 `renameRequired=true`；`D` 对真实 DSL declaration 移除写 `action=delete`，对必须保留的 physical default container 写 `action=retain/exposure=internal/oldSurfaceAction=delete`；`Q→resourceCapability/lifecycle`；`B→exposure=bridge|native_runtime_abi`；`CJ→encodingDecision=canonical_json`；`V→verbDecisionStatus=blocked`、`status=blocked` 并填写 `blockerReasons`。迁移 checker MUST拒绝 `M/R/N/D/Q/B/CJ/V` 出现在机器 `action` 字段。

`generatedCoreAnchor` 只表示 Generator 直出的 Core-facing skeleton/path/symbol anchor，可在 `CONTRACT_GREEN` 闭合；`semanticCoreEvidence` 表示手写 Core 行为与向量证据，只能由 Plan0036/Plan0003 在 `OFSTD_GREEN`/`MODULES_GREEN` 填充。不得用 skeleton anchor 冒充 Core 行为通过。

permission/context 签名与旧 `_with_auth` 删除、reserved Foundation symbol、subject-only one-shot、resource create/destroy、callback bridge token 与 package-private export 必须作为显式字段/行对账，禁止隐藏在备注或按模板推断。

### acceptedBatch0Defaults [Batch 0 已接受默认决策]

`publicSubject`/`publicVerb` 必须来自 Spec0003 closed registry；allowed-set不构成mapping，subject-only禁alias/fallback。默认`requires=[]`；非空时只在同一`cSymbol`参数 index 0 插入保留名`context`，所有原参数顺序不变、owner无例外；业务重名必须fail-fast，禁止`_with_auth` alias/shim/fallback。权限投影继续服从唯一 `ofsn_context_t` / `OfslContext` 与共享 `buildContextPermissionChecks` → `ofsn_context_has_permission` 链，所有 scope 在 Core 前检查；resource不保存借用裸Context，cleanup `destroy` / `dispose` 为`requires=[]`，显式敏感`close` / `commit`保留鉴权，filesystem close不得由析构隐式调用。`Q`为`linearized`，旧面`delete`，Logger只保留`Logger.write(LogRecord)`与Runtime sink。181个current method的machine decision gate=`351/24/351/0`与6 add闭集已GREEN，仅放行Batch B-D fixture阶段；target rows不得作为公共语义输入，Compiler/Generator/Runtime不得读取，B-D只消费独立fixture；live DSL与真实C ABI/Core/SDK语义等待E/F，F才从真实生成链产生readback/case/candidate，非技术GREEN。

Collections 的公开 host-owned typed carrier 固定为 `Value{kind,scalarPayload,bytesPayload}`、`List{values:Value[]}`、`Map{keys:Value[],values:Value[]}`、`Set{values:Value[]}`，由各语言投影为 struct/wrapper 与 array/vector；UTF-8 canonical JSON 只作为隐藏的 C ABI/WASM bytes carrier。Map 两数组等长由唯一 Core fail-fast，List 的 sort/reverse/rotate 返回 `List`。唯一 C++ `ofstd_canonical_json` descriptor codec 与既有 `core_cpp` Generator adapter负责 bytes↔typed 转换，raw `generatedCoreAnchor` two-phase seam不变；这补齐原方案而不改变产品语义。

### decisionReadbackSeparation [决策与语义 readback 分离]

| 阶段 | 允许内容 | 禁止内容 |
|---|---|---|
| pre-freeze | current inventory + target decision + reviewer | Generator 读取 target decision、手改 IR/IDL |
| DSL freeze | target decision 写入全部 active DSL；一次物化v2 IR/IDL | 分 unit 分期 freeze、继续保留未映射行 |
| post-Verify | IR/IDL readback 覆盖所有语义字段 | 以人工备注覆盖 readback mismatch |
| generated | C ABI/C++/TS/WASM readback 与目标逐项相等 | 语言专用 alias、目录推断、模块特例 |
| cutover | 删除旧面并记录 negative readback | target decision 继续充当 active registry |

### statusMachine [状态机]

| 状态 | 进入条件 | 退出条件 |
|---|---|---|
| `inventoried` | current declaration 已提取 | target decision 完整并审核 |
| `decision-reviewed` | 所有 decision 字段和 action 已批准 | active DSL 一次 freeze |
| `dsl-frozen` | source digest map 固定 | VerifyIRPass 与 IDL 发射通过 |
| `idl-frozen` | IR/IDL readback 完全相等 | C ABI 与 SDK 生成/readback |
| `contract-green` | C ABI、C++/TS/WASM 投影、compile/readback 全通过 | OFSTD Core 开始 |
| `ofstd-green` | Plan0036 receipt 通过 | 独立模块 Core 开始 |
| `modules-green` | Plan0003 receipt 通过 | pre-cutover 审计 |
| `cutover-ready` | deletion allowlist、profile closure、版本和三层receipt完整 | 执行 breaking cutover |
| `cutover-applied` | 旧面negative、v2 baseline/export与`cutoverDigest`闭合 | 创建clean final candidate |
| `final-green` | post-cutover 唯一候选全门禁通过 | release 决策 |
| `blocked` | 任一 required 缺失/冲突 | blockerReasons 全部关闭后回到合法前态 |

`ambiguous`、`manual`、`unmapped` 不是状态，必须写入 `blockerReasons` 并将状态设为 `blocked`，避免状态枚举自相矛盾。`decision-reviewed` 不得用于仅有 closed verb allowed-set、目录推断或人工备注的 row。

stage enum 只使用上表 lowercase 值；receipt 名称按固定映射机械产生：`contract-green→CONTRACT_GREEN`、`ofstd-green→OFSTD_GREEN`、`modules-green→MODULES_GREEN`、`cutover-ready→CUTOVER_READY`、`cutover-applied→CUTOVER_APPLIED`、`final-green→FINAL_GREEN`。manifest validator 内只允许这一张映射，不得再维护别名表；尤其禁止 `module-green` 单数别名。

`OFSTD_WAVE1_GREEN`/`OFSTD_WAVE2_GREEN` 是 `ofstdReceipt` 的两个必需内部 sub-receipt，不属于全候选 stage enum。二者都必须被 `OFSTD_GREEN` 聚合引用；外部计划不得直接消费 Wave sub-receipt。

### candidateIdentity [候选身份与 Digest]

candidate manifest MUST 包含：

- `schemaVersion`、`releaseVersion`、`migrationRunId`、nullable `candidateId`、optional `parentCandidateId/parentManifestDigest`、`sourceTreeDigest`、optional `sourceCommit`、`cutoverDigest`、`generationRunId`；
- 以 contract unit canonical ID 排序的 `sourceDigestMap/idlDigestMap/cabiDigestMap/sdkDigestMap/wasmDigestMap`；
- `aggregateSourceDigest/aggregateIdlDigest/aggregateArtifactDigest`；
- `contractReceipt/ofstdReceipt/moduleReceipt/cutoverReadyReceipt/cutoverReceipt/finalReceipt`，其中 `ofstdReceipt` 必须引用 Wave1/Wave2 两个内部 sub-receipt；
- `receiptCoverageDigestMap`，固定键为 `contract/ofstd/modules/caseAllocation/cutover/final`，分别记录 contract、OFSTD Core/vectors、modules Core/vectors、`case-allocation.json`、cutover write set、final source/artifacts 的受保护 digest；case allocation digest不得另设顶层别名；
- ordered `requiredProfiles`、每 profile contract units、stage result/digest/reuse状态；
- dirty state、toolchain versions、active/frozen target set。

`migrationRunId` 从 `CONTRACT_GREEN` 起固定；`candidateId` 在 clean post-cutover final candidate 创建前必须为 `null`，创建后固定且唯一。`sourceCommit` 只在候选绑定到已提交 revision 时必填；`sourceTreeDigest`始终必填。`cutoverDigest`在`CUTOVER_APPLIED`前必须显式为`null`，之后必须为非空且不可变。release决策若要求final-commit receipts，则`sourceCommit`不得为`null`，且tree必须与该commit一致。

candidate freshness MUST覆盖 Generator 本地 import closure、active `core_cpp/ts_sdk/cpp_sdk` templates 与唯一 runtime canonical codec，且这些 digest MUST进入`sourceTreeDigest`。`--all-modules --candidate-manifest`若解析到v1/v2混合集合，必须在任何写盘前fail-fast，不得静默降级为无candidate生成。恢复现有active14证据时，只允许同一Generator的`--check-only --reuse-generated --candidate-manifest` evidence-only路径：逐字节核对既有产物后仅刷新observation/artifact freshness evidence，不得重写、删除产物或建立第二aggregator。

同一路径 `candidate-manifest.json` 是唯一 canonical current index：无`candidateId`/receipt的首次 pending-core 物化是同一 run 可替换的受管 provisional，固定`manifestRevision=1/previousManifestDigest=null`；从 receipt/candidate 创建起才以 `manifestRevision/previousManifestDigest` 原子、hash-chained、append-only 追加，不能覆写既有 revision 语义。clean candidate 创建时冻结 `candidateInputs={candidateId,postCutoverSourceTreeDigest,cutoverDigest,version,toolchain,requiredProfiles,caseAllocationCoverageDigest}`；后续只追加 stage results/final receipt，任何 candidateInputs 变化都使candidate失效。`FINAL_GREEN`后封存整份manifest；failed后先把封存快照归档到`reports/migrations/v2/candidates/<candidateId>/candidate-manifest.json`，归档只作历史readback且runner不得把它当current。

repair 后创建新 current chain：若 `contract/ofstd/modules/caseAllocation` coverage digests 全部不变，则复用同一 `migrationRunId`，创建新 `candidateId` 并把旧值写入 `parentCandidateId/parentManifestDigest`；若任一上游 coverage digest 改变，则创建新 `migrationRunId`，从最早失效阶段重取receipt，新manifest仍记录旧`parentManifestDigest`作审计链。任何时刻根路径只能有一个current manifest；归档路径不得参与默认build/release选择，禁止出现两个“当前候选”。

所有 digest 输入使用 UTF-8、LF、仓库相对 `/` 路径、按 canonical key 排序的 JSON；aggregate digest 为有版本标记的 ordered unit map 的 SHA-256。字段名只允许 `*DigestMap` 与 `aggregate*Digest`；不得把单 unit digest 冒充 aggregate，也不得引入 `sourceDigest/idlDigest/sourceSetDigest/idlSetDigest` 别名。

### caseAllocation [单候选 case 分配与去重]

`case-allocation.json` MUST从target readback的vector/case IDs与现有test files/runner stage graph机械产生；每个caseId只有一个既有developmentOwnerStage、receiptScope及finalPolicy（仍为rerun/readback）。迁移开发阶段同一case由owner执行一次，下游pre-cutover readback。post-cutover唯一final CI按finalPolicy重新裁决：rerun表示纳入本候选最终验证，必须fresh或失效行为真实执行，未失效行为仅满足evidenceReuse判据才可记verified reused；readback仍核对合法上游证据。executed与verified reused分别记录，不把reuse称为本次执行，不重复计数。不得按class/profile重复执行；该分配随run/candidate受管，不成为第二长期registry/runner。

当前唯一case集合与数量 MUST从 `tests/migration/v2/caseAllocationModel.mjs` 的既有graph机械派生，包含现有contract、OFSTD及modules semantic cases，不在文档固定旧数量。各case identity、owner与policy保持同源。三个OFSTD semantic case必须按唯一机械规则把251个current OFSTD rows互斥完备分为69/140/42；4个OFSTD `action=add` rows不得进入semantic stage，其中`deterministic_random:method:Random.get`只保留既有`v2-random-get-kat`，其余add row只属于既有add coverage。不得在Plan0036复制第二份graph、case registry或receipt计数。

Batch A 不创建或物化正式 `case-allocation.json`；该文件只能在 target readback 与 runner graph 均存在后，由 canonical allocator 写入 `reports/migrations/v2/`。

三个具体 carrier mismatch——`QueueTakeResult.bytesPayload`、`WorkResult.bytesPayload`、`ChannelTakeResult.bytesPayload`——必须有独立 `caseId` 和 `CONTRACT_GREEN` negative/readback assertion；不得只靠 OFSTD 文字说明闭合。

### invalidation [失效与停止]

receipt按receiptCoverageDigestMap分层失效：受保护输入变化使对应receipt及依赖它的下游身份绑定失效，须从最早受影响owner取得新链；未受影响行为仅可按evidenceReuse保留来源并在新链验证复用。CUTOVER_APPLIED仍只允许deletion ledger规定write set改变sourceTreeDigest/cutoverDigest；contract maps、Generator/C ABI、OFSTD Core/vectors、modules Core/vectors任一coverage改变，仍返回对应Plan0037/0036/0003，禁止直接沿用旧GREEN。

失效范围MUST从原DSL/IR/IDL、module/composition bindings、Core真实编译单元与include/link/sharedCore、Runtime、模板/工具/配置/向量依赖及反向消费者机械推导；Core变化即使DSL不变仍触发owner，静态嵌入须重编/relink，动态兼容及consumer须核验。active DSL、Schema、Compiler、Generator、C ABI、Core、Runtime、向量、case allocation或target registry变化、unexpected输出差异、source/dirty不一致、manifest不匹配及旧public negative重新通过均不得忽略。未知/不完整闭包保守扩大，无法定位owner时fail-closed到CONTRACT_GREEN前，禁止手工白名单漏项。

失效后回到最早受影响阶段，先运行对应focused并重新取得所需receipt；完整CI/profile/package/release仍只由post-cutover唯一final orchestration验证一次完整必需覆盖。旧full结果不能直接接力；仅未失效行为满足evidenceReuse时可经当前owner验证记verified reused，fresh门禁及新Source/roots/candidate/artifact/consumer/readback/隔离负例必须真实执行。

### serialHandoffs [串行接力]

| Receipt | 唯一 owner | 解锁内容 |
|---|---|---|
| `CONTRACT_GREEN` | 通用契约基础计划 | Plan0036 OFSTD Core |
| `OFSTD_GREEN` | Plan0036 | Plan0003 独立模块 Core |
| `MODULES_GREEN` | Plan0003 | Plan0038 pre-cutover audit |
| `CUTOVER_READY` | Plan0038 | breaking cutover |
| `CUTOVER_APPLIED` | Plan0038 | clean post-cutover final candidate |
| `FINAL_GREEN` | final candidate 计划 | release 决策，不自动授权 push/tag/publish |

### evidenceReuse [新候选证据验证与合法复用]

原receipt owner MUST分别记录executed与verified reused。reuse只能读取原成功receipt/raw，逐项证明完整inputs/dependency/tool/config/env及当前output身份一致且可核验；旧记录缺字段不得回溯拼证，failed/skipped/missing/tampered/失效证据均不可reuse。沿原stage/case allocation记录原证据引用及当前核验，禁止另建registry/runner或放宽strict reader。

每个新Source/roots/candidate绑定、当前artifact/consumer/readback及隔离负例MUST真实执行；新receipt绑定当前身份并保留旧来源，旧receipt/manifest/raw/commit保持原字节，不能复制后换commit冒充本轮执行。冷构建、性能、sanitizer等明确fresh的gate必须真实执行；原完整覆盖、断言、concurrency、冷R3≤540000ms及metadata/stage原90000ms等预算不放宽，阶段数量按原canonical required集合，不能将历史35硬编码为未来数量。

failed candidate仍immutable归档；新ID及migrationRunId/parentCandidateId/parentManifestDigest完全遵守原candidate亲缘条款，不能原地续成功。coverage变化仍创建新run，从最早失效owner重建receipt；可复用的仅是未失效行为，不是旧候选成功结论。2026-10-17为I0修订及实施授权；2026-10-20用户以项目维护者身份正式签认既有G0/G1及I0/META§6.6补充合同，来源沿Decision0001登记。351项原批准继续有效、不重审，不虚构姓名、数字签名或CI通过。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/inventory-complete: live extractor发现的全部active declaration与target add行MUST恰有一个rowId，任何missing/unexpected/duplicate均blocked; bind=feature/migration-manifest
- policy/decision-not-runtime-source: target decisions只供迁移checker与人工审查，Compiler/Generator/Runtime MUST不读取，freeze后DSL/IR/IDL为唯一语义真源; bind=feature/migration-manifest
- policy/authority-basis-required: 每个 reviewed target row MUST有可定位逐行表或唯一机械规则；181个OFSTD current methods均为decision-reviewed输入。target rows不得作为公共语义输入，Compiler/Generator/Runtime不得读取；B-D只消费独立fixture，live DSL与真实C ABI/Core/SDK语义等待E/F，F由真实生成链产生readback; bind=feature/migration-manifest
- policy/readback-exact: targetReadback MUST逐字段等于reviewed decision并覆盖C ABI/C++/TS/WASM/package，备注不得豁免差异; bind=feature/migration-readback
- policy/target-checker-negative: Batch A MUST验证symbol唯一、readback相等、shard完整性及missing/unexpected负例; bind=feature/migration-manifest,feature/migration-readback
- policy/per-unit-and-aggregate-digest: candidate MUST同时记录per-unit map与canonical aggregate digest，禁止用单unit或无序目录digest冒充全候选; bind=feature/candidate-manifest
- policy/case-once: 每caseId MUST只有一个developmentOwnerStage；finalPolicy仍为rerun/readback，rerun在post-cutover唯一full中按evidenceReuse重新裁决，fresh/失效行为实跑，合法未失效行为可verified reused并区别executed；禁止第二registry、按class/profile重复fixture或计数; bind=feature/migration-readback,feature/candidate-manifest
- policy/candidate-evidence-fail-closed: candidate mode遇到v1/v2 mixed jobs MUST写盘前fail-fast；evidence-only recovery MUST只对active registry产物执行check-only/reuse-generated byte-check并闭合Generator/template/codec freshness; bind=feature/migration-readback,feature/candidate-manifest
- policy/serial-receipts: CONTRACT_GREEN→OFSTD_GREEN→MODULES_GREEN→CUTOVER_READY→CUTOVER_APPLIED→FINAL_GREEN MUST严格串行，receipt失效则依赖它的下游绑定失效并重建新链；未失效行为仅可按evidenceReuse验证复用，不复制或改写旧receipt; bind=feature/candidate-manifest
- policy/post-cutover-final-only: full/profile/package/release MUST依evidenceReuse闭合post-cutover clean candidate唯一全覆盖；pre-cutover full禁作最终证据; bind=feature/final-candidate
### contextCutoverReadback [Context 切换 readback 规则]
- policy/context-cutover-readback: Context ABI decision/readback MUST 服从 RFC-0028：非空 requires 参数 index 0 为保留名 `context`，原参数相对顺序不变且 owner 无例外；共享权限链和借用生命周期为验收要求，不作为当前实现通过事实; bind=feature/migration-readback

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/migration-manifest: done: CONTRACT_GREEN/r2合同证据闭合，保持351/351、19/24、anchor158并恢复OFSTD串行消费; type=code; files=tests/migration/v2,reports/migrations/v2; tests=tests/migration/v2/batchA.test.mjs,tests/migration/v2/generatorInputFreshness.test.mjs
- feature/migration-readback: done: 真实v2 DSL/IR/IDL与C ABI-first readback保持351/14；唯一typed adapter/freshness及evidence-only恢复已闭合; type=code; files=scripts/generator,reports/migrations/v2; tests=tests/generator/v2CppCanonicalTypedAdapter.test.mjs,tests/generator/candidateEvidenceMode.test.mjs,tests/migration/v2/generatorInputFreshness.test.mjs
- feature/candidate-manifest: partial: CONTRACT_GREEN/r2串行交接成立；final precommit source/digest待签发，semanticCoreEvidence/candidateId/sourceCommit仍按合同阶段为null; type=code; files=tests/migration/v2,reports/migrations/v2; tests=tests/migration/v2/batchFCandidateMaterialization.test.mjs,tests/migration/v2/generatorInputFreshness.test.mjs
- feature/final-candidate: blocked: 仅对post-cutover clean candidate聚合唯一FINAL_GREEN证据; type=test; files=reports/migrations/v2,reports/release; tests=tests/release

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/plan0006-context-policy-doc-sync: pass: manifest 规则已与 RFC-0028 的 index-0 Context、唯一权限链和生命周期要求对齐；仅验收规则同步，不改变本规格候选/技术状态; covers=policy/context-cutover-readback,policy/readback-exact; reviewed=Codex-subagent; datetime=2026-09-28T11:34:47+08:00
- test/contract-green-r2: pass: focused114=111/0/3skip,tooling18/18,fast16/16,audit b0/w31/pre3；r1→r2交接恢复，precommit source绑定待签发; tests=tests/migration/v2/contractReceiptHandoff.test.mjs,tests/migration/v2/batchFCandidateMaterialization.test.mjs,tests/migration/v2/generatorInputFreshness.test.mjs; covers=policy/serial-receipts,policy/candidate-evidence-fail-closed; reviewed=integrator; datetime=2026-08-26T20:31:29+08:00
- test/typed-adapter-candidate-evidence: pass: focused114=111/0/3skip,tooling18/18,fast16/16；typed adapter、freshness与mixed fail-fast/evidence-only通过; tests=tests/generator/v2CppCanonicalTypedAdapter.test.mjs,tests/generator/candidateEvidenceMode.test.mjs,tests/migration/v2/generatorInputFreshness.test.mjs; covers=policy/readback-exact,policy/candidate-evidence-fail-closed; reviewed=integrator; datetime=2026-08-26T19:56:45+08:00
- test/batch-e-live-dsl-freeze: pass: E GREEN; tests=tests/migration/v2/batchELiveDslFreeze.test.mjs; covers=policy/decision-not-runtime-source,policy/readback-exact,policy/per-unit-and-aggregate-digest; reviewed=integrator; datetime=2026-08-25T05:28:05+08:00
- test/owner-grammar-corpus-repair: pass: B2 corpus; tests=tests/migration/v2/batchA.test.mjs,tests/migration/v2/batch04Collections.test.mjs,tests/migration/v2/batch05AtomicSynchronization.test.mjs,tests/migration/v2/batch06Execution.test.mjs; covers=policy/inventory-complete,policy/decision-not-runtime-source,policy/target-checker-negative; reviewed=OFSL-integrator; datetime=2026-08-24T19:56:10+08:00
- test/phase-order-governance: pass: a0/b0/w13/pre0/debt,d0；治理; covers=policy/decision-not-runtime-source; reviewed=OFSL-integrator; datetime=2026-08-24T16:25:16+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active/contract-green；`CONTRACT_GREEN/r2`合同证据已恢复，既有restart仍为r1→r2且parent沿用旧`c954…`谱系；351/351、19/24、anchor158、active14与case11保持。最终precommit source/digest待签发且不升r3；`semanticCoreEvidence/candidateId/sourceCommit/cutoverDigest`均为null。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按Plan0042及原owner推进；2026-10-20维护者已正式签认既有G0/G1、I0及META§6.6补充，351项原批准不重审。本次正式签认不替代metadata原90000ms门禁；B5最新技术结果以Plan0042/0045/0046 currentStatus为准。既有证据不自动升级。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

RFC-0028 已将权限投影收敛为单一 `cSymbol` 条件 Context 签名：非空 `requires` 时参数 index 0 为保留名 `context`，owner 无例外。旧 `_with_auth` 必须从真实 DSL→IR→IDL→Generator 输出、调用方与测试精确删除；本规则不构成实现验收，Plan0006 的 10 项 V1 与 `ABI_GREEN` 仍 pending。既有候选证据不自动升级，OFSTD/full/release 仍待。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 3.23 | 2026-10-17 | I0：严格失效闭包与证据验证复用；实施待整批合同前置闭合。
- 3.22 | 2026-09-28 | 对齐 RFC-0028 参数 index 0/保留名/owner 无例外与唯一权限链、资源生命周期验收要求；候选实现与 ABI_GREEN 仍待验。
- 3.21 | 2026-09-28 | 对齐 RFC-0028：权限操作使用单一 cSymbol 条件 auth 签名，旧 `_with_auth` 从未发布候选精确删除；实现与 ABI_GREEN 待验。
- 3.20 | 2026-08-26 | CONTRACT_GREEN/r2恢复r1→r2串行交接并放行Plan0036 Wave1；final precommit绑定待签发，OFSTD/full/release仍待。
- 3.19 | 2026-08-26 | 明确host typed/public与hidden JSON ABI边界，记录唯一C++ descriptor codec、core_cpp adapter、freshness和mixed fail-fast/evidence-only恢复；临时门禁通过，proof/restart待。
- 3.18 | 2026-08-26 | 历史CONTRACT_GREEN/r2签发；后因Generator/adapter受保护输入变化失效。
- 3.17 | 2026-08-26 | 固定 Collections typed carriers/List返回值与正式Generator14 modules/317 templates；合同focused14/14、tooling18/18、fast16/16，current r1等待evidence/proof重签。
- 3.16 | 2026-08-26 | 固定单一case11 graph与OFSTD 69/140/42分配；旧r2 superseded，current r1等待evidence/proof重签。
- 3.15 | 2026-08-26 | 同步 Collections 19保留/24删除、anchor158与focused108/108的r2合同层证据。
- 3.14 | 2026-08-25 | P1 拆分后刷新 F candidate/readback digest 链；pending-core 与 Plan0036 边界不变。
- 3.13 | 2026-08-25 | 同步F foundation focused与pending-core candidate；正式receipt待Plan0036。
- 1.9-3.12 | 2026-08-24/25 | B0-B2、E freeze、F provisional/readback治理历史；均不替代最终receipt。
- 1.8 | 2026-08-24 | 同步 Batch0.3 focused、checker、audit 与 tooling 证据；仅取得本批 machine-decision GREEN。
- 1.7 | 2026-08-24 | Memory 29 行机器target decisions已物化；仅记录整批 TDD RED，统一测试待执行。
- 1.5 | 2026-08-24 | Numeric/Math/Binary 13 行机器target decisions已物化；只记录TDD RED，统一测试待执行。
- 1.6 | 2026-08-24 | 同步 Batch0.2 focused、checker、audit 与 tooling 证据；仅取得 machine-decision GREEN。
- 1.4 | 2026-08-24 | Time/Random机器target decision/index整批物化并记录focused `9/9`；余下165个OFSTD方法、readback与实现保持blocked。
- 1.1-1.3 | 2026-08-23/24 | action/protocol与Time/Random authority接受；readback/candidate仍blocked。
- 1.0 | 2026-08-23 | 建立current inventory、target decision、target readback、candidate manifest与串行receipt协议。
