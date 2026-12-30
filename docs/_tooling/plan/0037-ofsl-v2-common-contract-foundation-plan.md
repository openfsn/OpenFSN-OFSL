---
id: ofsl-v2-common-contract-foundation-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: accepted
module: _tooling
version: "4.51"
datetime: "2026-08-27T18:18:18+08:00"
---

# title [OFSL v2 通用契约基础实施计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 已接受的 v2 公共 API 分层规格 |
| `overview` | 通用阻塞项、目标、读者和授权边界 |
| `scope` | 数据类型、DSL、IR/IDL、Generator、C ABI、Runtime 与机器清单范围 |
| `implementationPlan` | 一次完成共享能力、一次冻结全部 DSL、一次生成全部契约的批次 |
| `timeline` | `CONTRACT_GREEN` 前唯一串行顺序 |
| `risks` | 返工、双真源、重复执行与候选污染风险 |
| `structuredRules` | 通用基础的可执行硬约束 |
| `featureList` | 待实施功能与文件范围 |
| `acceptanceRecords` | 治理验收与通用基础技术验收 |
| `currentStatus` | active/blocked 状态和声明上限 |
| `versionHistory` | 文档版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL v2 公共 API 分层与投影草案](../../root/spec/0001-ofsl-v2-public-api-layering-and-projection.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

在 OFSTD 或独立模块写任何 v2 Core 前，一次实现所有模块共同依赖的数据类型、DSL metadata grammar、v2 IR/IDL Schema、单次 Verify、公共 projection、C ABI lowering、Runtime allocator 与机器清单/readback；随后一次冻结 `OFSTD + crypto + filesystem + logger` 全部 active DSL，并从同一 IDL/run 先生成全部 C ABI、再生成全部 SDK/bridge/skeleton，取得唯一 `CONTRACT_GREEN`。后续计划只能消费该冻结契约，不得边实现 Core 边补 Schema、Generator 或 C ABI。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

现有 Plan0036 同时承担通用工具链、OFSTD Core、独立模块前置与最终全量验收，导致职责过大，并会诱发“一个 class 改完就重新 generate/build/test”。当前仓库已有 primitive registry、array/map/optional model、Canonical JSON 校验、单次 `VerifyIRPass`、Generator、C ABI、Runtime allocator、resource envelope/lease/lifecycle 和 active profiles；本计划只扩展这些唯一机制：既有 C++ OFSTD canonical JSON owner 扩展为 descriptor-driven typed codec，既有 `core_cpp` Generator 路径机械生成 adapter，不建立第二 type registry、第二 codec Core、第二 runner 或第二 candidate registry。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

RFC/SSOT 维护者、DSL/Schema/Compiler/VerifyIRPass、Generator/template、C ABI/Runtime、C++/TS SDK、WASM glue、registry/build runner 与迁移清单维护者。OFSTD 与独立模块 Core 维护者只接收本计划的 `CONTRACT_GREEN` receipt。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本计划包含通用数据/contract plumbing 和 Foundation Runtime allocator 的真实语义闭合；不实现 Numeric、Memory、Collections、同步资源或 `crypto/filesystem/logger` 的业务语义，不执行 final full CI、pack/materialize/release，不删除旧 active surface。RFC-0020、目标 major 与 active SSOT 已闭合；Batch A 的 RED 基础设施出口已 GO，但完整机器 row/readback 与技术 GREEN 尚未闭合，不授权后续源码、push、tag、publish 或 release。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### inputsAndOutputs [固定输入与唯一输出]

| 类型 | 唯一输入/输出 | 约束 |
|---|---|---|
| 决策输入 | RFC-0020、Spec0001、Spec0002、OFSTD Ledger、独立模块 Plan0003 | 必须全部 review complete 且无 ambiguous/manual/unmapped |
| live inventory | `tests/migration/v2/current-inventory.json` + `tests/migration/v2/current-inventory/**` | index 是唯一 canonical index；逐行 JSONL shard 由 path/rowCount/sizeBytes/sha256 保护，只从 active DSL/registry 提取，不手填方法清单 |
| target decisions | `tests/migration/v2/target-decisions.json` + `tests/migration/v2/target-decisions/**` | index 是唯一 canonical index；逐行 JSONL shard 由 index 完整性字段保护，只供迁移 checker；Compiler/Generator/Runtime 禁止读取 |
| v2 contract | active `.ofsl.ts`→AST→IR→VerifyIRPass→IDL | 每 unit 仍是一 DSL/一 IDL/一 WASM |
| generated readback | `reports/migrations/v2/target-readback.json` | C ABI 必须先闭合，再记录 SDK/WASM projection |
| candidate evidence | `reports/migrations/v2/candidate-manifest.json` | 绑定 source/IDL/run/ABI/artifact digests |
| 唯一出口 | `CONTRACT_GREEN` receipt | 后续 OFSTD 只能消费，不得局部再生成 |

### changeSurface [拟议变更面]

| 层级 | 主要路径 | 本计划职责 | 非目标 |
|---|---|---|---|
| active SSOT | `docs/architecture/**`、`docs/rfc/RFC-0020-*.md` | RFC accepted 后同步 v2 type/DSL/IDL/CAPI/SDK/Runtime/Acceptance | 用 draft 替代 active SSOT |
| Schema/type registry | `ofsl/schema/{ir,idl}.v2.schema.json`、`scripts/compiler/lib/type-registry.mjs` | add-only 建立 v2 schema、`set`、canonical JSON composite descriptor、`int32_t` bool | 修改 v1 baseline 或建第二 registry |
| DSL/Compiler | `ofsl/dsl/modules/**`、`scripts/compiler/**` | 解析唯一 JSDoc metadata、交叉校验、全仓 symbol/owner/verb closure | decorator/sidecar 语义、二轮 IDL verify |
| Generator | `scripts/generator/**`、`generator/templates/**` | 一次 render 全 target；C ABI first；`core_cpp` 机械发射 typed descriptor/adapter；共享 wire codec/support template | 解析 DSL、补默认语义、第二生成器/adapter |
| C ABI/Runtime | `cpp/c_api/**`、`cpp/runtime/**` | v2 header/glue/export、allocator quartet、ownership/status/auth projection | TS allocator API、host malloc 混用 |
| SDK skeleton | `dist/{cpp,cpp_sdk,ts,wasm}/**`、`dist/sdk/modules/**` | 从同一 IDL/run 生成 adapter/bridge/Core-facing skeleton 与负向 export | 手写 SDK façade 或第二 Core |
| 清单/runner | `tests/migration/v2/**`、`reports/migrations/v2/**`、现有 `scripts/build/**`/`scripts/ci/**` | 为现有 runner 增加 manifest/reuse/check-only mode | 新 public command、新 full runner |

### commonTypeDecisions [通用类型冻结]

| 类型域 | v2 唯一决定 | 共用实现策略 |
|---|---|---|
| `bool` | C ABI `int32_t`，只接受 `0/1` | type registry descriptor + 全 target negative vectors |
| `string` | top-level UTF-8 pointer+length；输入 borrow、输出 owned | 复用 strict UTF-8 gate 与 allocator owner |
| raw `bytes` | top-level byte pointer+length | retained/async copy-or-transfer；禁止 JSON 包装 |
| composite | canonical UTF-8 JSON pointer+length，仅为 C ABI/WASM carrier | 唯一 C++ `ofstd_canonical_json` descriptor codec；既有 `core_cpp` 为各 unit 机器生成 adapter，named Core 只接收 typed/owned value |
| `optional<T>` | JSON `null` 或 `T` | 所有 SDK 统一 `T|null`，不允许 `undefined` 分叉 |
| `list/map/set` | ABI 内部为 JSON array/object/canonical-sorted array | C++ `vector`/typed struct 与 TypeScript `Array`/interface 等宿主结构；List/Map/Set 不生成 resource CRUD |
| nested `bytes` | RFC 4648 base64url no-padding | 只在 composite codec 使用同一 shared vectors |
| callback/resource | `WorkCallback=bridge`，`Callback=resource` | bridge token 与 resource handle 分别走既有唯一 lowering |

wire codec 只有 `cpp/core/ofstd/ofstd_canonical_json.h` 一个 C++ owner；Generator只为各contract unit机械发射type descriptor与薄adapter，不复制parser/serializer。codec规则、模板和vectors只有一个SSOT，且不属于算法Core。

Collections 公开 carrier 固定为 `Value{kind,scalarPayload,bytesPayload}`、`List{values:Value[]}`、`Map{keys:Value[],values:Value[]}` 与 `Set{values:Value[]}` 的宿主 typed struct/wrapper；C++ 映射到 typed struct/`vector`，TypeScript 映射到 interface/`Array`。Map 两数组长度不等由唯一 Core fail-fast；UTF-8 canonical JSON 只隐藏在 C ABI/WASM bytes carrier 与两阶段输出中。这是原已接受产品方案的完整投影，不改变公开语义。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### batch0Governance [Batch 0：决策和治理输入激活]

- [x] `OFSL-maintainer` 已接受 RFC-0020 与唯一 major `2.0.0`，确认 canonical JSON、bytes-only Hash、`synchronization`、`Path.remove`、`Logger.write(LogRecord)`、`WorkCallback/Callback`、host-owned List/Map/Set。
- [x] accepted 决策已同步至 active Architecture/Core/DSL/IDL/CAPI/SDK/Repo/Runtime/Acceptance/Release；未实现的 Schema、Compiler、Generator、Runtime 与 SDK 行为继续标记 pending/blocked。
- [x] 完成 accepted closed verb ledger、subject-only allowlist、permission、resource dependency、`_with_auth` 与旧 surface deletion ledger 的人工 review。
- [x] 出口：Batch 0 的 closed-verb allowed-set、subject-only allowlist 与 permission/resource/deletion/logger 治理策略 review complete；这不等于 OFSTD 逐行 `publicSubject/publicVerb` mapping 已闭合。独立模块 80 个 method 的逐行表已由 Plan0003 冻结；OFSTD C 类最小清单仍需 Batch0.1 维护者选择。
- [x] Batch0.1 Time/Random机器decision：已整批冻结`foundation:global:ofsn_random_bytes` rename、Time 11项、Random 5个V1方法及`deterministic_random:method:Random.get` add row；focused `node --test tests/migration/v2/batchA.test.mjs`=`9/9`，target=`351/21`、decision-reviewed=`186`、blocked=`165`。此项只证明机器target decision/index与focused fixture，不证明target readback、DSL、Compiler、Generator、C ABI、Core、SDK或技术GREEN。
- [x] Batch0.2 Numeric/Math/Binary机器decision：已一次性物化三个完整unit的13个current method rows；target=`351/21`、decision-reviewed=`199`、blocked=`152`。focused exit=`0`、`10/10`；checker exit=`2` 为预期 shared RED（Schema=`2`、DSL=`338`、blocked=`152`、readback=`1`、oldSurface=`26`），且无target decision schema/coverage/projection/index/hash错误；audit exit=`0`（blocking=`0`、warnings=`7`），tooling exit=`0`（`18/18`）。本项仅证明Batch0.2 machine-decision GREEN，不证明readback、实现或完整Batch0.1 GREEN。
- [x] Batch0.3 Memory机器decision：已一次性物化29个current method rows；target=`351 rows/22 parts`、decision-reviewed=`228`、blocked=`123`、max=`38933B`。focused=exit `0`、`11/11`；checker=exit `2` expected（Schema=2/DSL=338/blocked=123/readback=1/oldSurface=26），无target schema/coverage/projection/collision/index/hash/path/ordering错误；audit=0（b0/w11）、tooling=0（18/18）。仅本批machine-decision GREEN，非readback、完整Batch0.1或`CONTRACT_GREEN`。
- [x] Batch0.4 历史机器decision以43项全保留与5个resource为输入快照；受保护重启后 Collections 固定为 `retain=19/delete=24`：`Deque` 是唯一公开resource并保留7项，`Value`为`kind/scalarPayload/bytesPayload` typed value且仅删`destroy`，`List`为`values` host-owned value并仅保留5个one-shot算法（sort/reverse/rotate返回List），`Map/Set`为`keys/values`与`values` logical value且无public resource CRUD。current/target仍为351行。
- [x] Batch0.5 Atomic/Synchronization机器decision：44个current method及8个resource type为`351/24/315/36/m38943`；focused=`13/13`，checker=`2` expected（2/338/36/1/26）且无target/index错，audit=`0`（b0/w12/preExisting0/debt passed）、tooling=`0`（18/18）。仅本批machine-decision GREEN，非readback/完整Batch0.1/`CONTRACT_GREEN`。
- [x] Batch0.6 Execution机器decision：36个current method与7个既有resource type纠正为`351/24/351/0/m38943`；focused=`14/14`，checker=`2` expected（Schema2/DSL338/readback1/oldSurface26；无blocked/target/index错），audit=`0`（b0/w14/preExisting0/debt passed）、tooling=`0`（18/18）。仅本批machine-decision GREEN；readback、完整Batch0.1与`CONTRACT_GREEN`仍NO-GO。

### batchARedFixtures [Batch A：一次建立通用 RED 与机器清单]

- [x] 只从 live DSL declaration 与 `modules.json` active profile/unit membership 提取完整 current inventory，覆盖 OFSTD `7/181/52/11` 与独立模块全部 method/type/container declaration；IR/IDL仅做一致性readback，不参与合并计数；历史Batch A RED出口计数为 current `345/19`、target `350/21`，任何 coverage drift 仍 fail-fast。
- [x] 建立 v2 Schema、metadata grammar、canonical JSON、bool、owner/symbol、resource dependency、C ABI signature、SDK export、旧面 absence 的 table-driven RED fixtures；历史Batch A focused为8/8 GREEN，checker child2 仅保留五类 shared RED；该 GREEN 仅证明 RED 基础设施，不是技术 GREEN。
- [x] 建立 Spec0002 的 row/digest/readback/receipt tests；正式 `case-allocation.json` 延后由 target readback 与 runner graph 的 canonical allocator 生成，每个 case 只能分配一个 `developmentOwnerStage` 和一个 `finalPolicy`，不能复制/重复计数。
- [x] Batch A machine decision gate：`351/24/351/0`、6个approved add闭集、authority、index hash/path、coverage与projection uniqueness均已通过；无`V2_TARGET_DECISION_*`或blocked failure，故仅放行Batch B-D fixture阶段。target decisions只供checker/人工审查，Compiler/Generator/Runtime不得读取。
- [x] Batch A generated readback foundation：真实DSL/IR/IDL/C ABI-first链已物化`target-readback.json`=`351/14`、case=`11/2`与唯一pending-core provisional candidate；既有8个case不变，只增3个OFSTD semantic case。Core/跨语言行为与receipt仍不得由skeleton代替。
- [x] approved add闭集精确为`time:type:Duration`、`time:type:Instant`、`time:type:ClockInfo`、`logger:type:LogLevel`、`logger:type:LogRecord`、`deterministic_random:method:Random.get`；其它`action=add`或缺行均fail-closed。
- [x] 出口：一个 fixture corpus 可驱动受控的 Compiler/Generator/C ABI/SDK negative/readback tests；历史Batch A focused为`8/8` GREEN，当前Time/Random机器decision focused为`9/9`，checker继续只有预期shared RED；不运行 `npm run ci`、`build:profiles`、pack/materialize，也不把该出口宣称为技术 GREEN。

### batchBCompilerFoundation [Batch B：Schema、Compiler 与类型基础]

- [x] B1 add-only 新建 v2 IR/IDL Schema，保留 v1 historical baseline；Parser 未改，仍走现有 JSDoc 通道。
- [x] B1 扩展唯一 type registry/type model：显式v2 profile闭合`set`与canonical JSON type policy（nested bytes、int64/uint64、float special-value、`int32_t` bool）；不实现值codec，留Batch C。
- [x] B2 在唯一 `VerifyIRPass`闭合`exposure/publicOwner/publicSubject/publicVerb/thread_safe/requires/resource_result/dependencies`与同一run的C symbol唯一性；v2 JSDoc→IR/IDL，删除module-name bypass。P1/P2、subject-only与`VIR-022/023`经`65/65`统一复验通过。
- [x] Batch B出口：common IR/IDL fixture 与 Compiler foundation GREEN；未触碰 live active DSL。Batch E-F、readback、旧面与`CONTRACT_GREEN`仍NO-GO。
- [x] B1 实现与专属fixture已完成：RED=`exit 1`确认两v2 schema/profile/`Set<T>`/projection缺口；focused=`57/57`、projection/schema/tooling均GREEN，checker无schema/index类错；仅B1 GREEN，Batch B仍待Verify metadata等，非`CONTRACT_GREEN`。
- [x] B2 table-driven fixture与通用修复：`SHA_224`、4个SHA3与9个filesystem owner正例已通过；非E-F/readback/`CONTRACT_GREEN`。

### batchCGeneratorAndCABI [Batch C：共享 Generator 与 C ABI first]

- [x] 扩展现有 Generator registry/template group 和 lowerer：v2 multi-owner、`set`/UTF-8 JSON跨边界投影、value/resource/bridge/runtime exposure；不复制 class/module render loop，Runtime语义仍不在本批实现。
- [x] 固定同一 fixture run 惰性次序：仅计划→实际 C header/glue→隔离 readback→C++ SDK/adapter/bridge/Core-facing skeleton→TS/WASM/package；renderer spy 已验下游 render 晚于 readback。
- [x] v2 active C++/TS 的 `_with_auth`/`cSymbol`、每次 run C symbol collision fail-fast、resource create/destroy/dependency、copy/free 与 negative export 已验；冻结 target 仍只显式 compat。
- [x] 为现有 runner 增加内部 `candidate-manifest`、`reuse-generated`、`check-only`；无新 public full command/并列orchestrator，readback仅写隔离`temp/**` fixture。
- [x] 在唯一 `cpp/core/ofstd/ofstd_canonical_json.h` 闭合 descriptor-driven typed decode/encode，并由既有 `core_cpp` template group 为复合 unit 机械发射 descriptor/adapter；raw `generatedCoreAnchor` C carrier/two-phase seam 保留，named Core 不再包含 unit-specific JSON parser/serializer。
- [x] `--all-modules --candidate-manifest` 遇到 v1/v2 混合集合必须在写盘前 fail-fast；合法恢复仅允许 active14 的 `--check-only --reuse-generated --candidate-manifest` evidence-only byte-check，复用现有产物并刷新 freshness evidence。
- [x] Batch C fixture-level GREEN：13入口=`196/190/0 fail/6 env skip`；staged render/frozen/collision、EJS=`61/628/186`、active=`168/14`、all=`204/17`、SDK=17、Schema=`54/15`、audit=`0(b0/w9/pre4/debt blocked)`、tooling=`18/18`、checker=`2(仅338/1/26)`、diff=0、max=37622、无reports。6env、Runtime set/base64url、E-F/readback/旧面/`CONTRACT_GREEN`仍NO-GO。

### batchDRuntimeFoundation [Batch D：Foundation Runtime 阻塞项]

- [x] 在现有 Runtime 唯一实现中闭合 `ofsn_malloc/calloc/realloc/free` 的 overflow/zero/failure/provenance/NULL 语义；v1 `ofsn_alloc` 保持兼容，v2 fixture 不声明该旧面，真实 public cutover 留 E/F，TS/JS 不暴露 allocator。
- [x] Native/WASM 均复用同一 `ofsl_runtime`；fixture 仅经 `ofsn_*` allocator 验证，不混用 host `malloc/free`、wasm `_malloc/_free` 或 C++ `new/delete` 传递跨边界 buffer，真实 active 产物未改。
- [x] 在同一 Runtime 实现 `ofsn_log_set_sink`/`ofsn_log_emit` 的 no-sink、短锁 snapshot、并发、重入、NULL 与 callback-error 语义；logger Core 未改且未自建 sink registry/API，公开 SDK bridge 留 E/F。
- [x] 增加 Runtime 内部 `LogRecord` fixture helper：严格 level/context 校验、secret redaction 与 canonical JSON 后以 `record.level + 完整 UTF-8 JSON` 交给唯一 emit；未丢 context，未新增结构化 Runtime ABI。
- [ ] `set` / nested bytes base64url runtime codec 需要 E 的 live v2 profile metadata 才能不漂移 v1 默认；D 不修改既有 padded Base64 codec，明确递延 E/F。
- [x] 整批 focused：Native=`3 pass/0 fail`，WASM=`1 em++ env skip`，source-comments=`0`；fixture 不再直接 `import/call child_process`，编译和执行均委托既有 native runner 的结构化 job；Runtime 的8项 OFSTD usage 旁路已收敛为 canonical exception mapper 与 intrusive provenance records，均待统一复验，故 Runtime foundation 尚非 GREEN，仍不运行 profile/full/release。

### batchEOneDslFreeze [Batch E：一次冻结全部 active DSL]

- [x] 同一受管变更批次已修改 OFSTD 11 unit 与 `crypto/filesystem/logger` DSL；337 个非-container reviewed row 写入 action/metadata/type/owner/signature/permission，14 个container保持现有物理 class identity。
- [x] freeze 实现已覆盖 Foundation `ofsn_random_bytes→ofsn_random_fill` projection、`crypto.randomBytes`删除面、filesystem权限、logger `LogLevel/LogRecord`、Time 11、`Random.get`与`RandomSequence`；实际 readback/旧面negative 仍只在 F。
- [x] 现有 Compiler 已接入显式 `--profile v2` 与 active14范围；单次 parse→IR→VerifyIRPass→IDL 已物化14 unit/28个compact JSON（aggregate=`839f9a71b65892b5d166b6fe38622f3e46103de3527ae5841a452e69c718982f`）；Generator的delete投影与Time JSON direct-status修复待统一复验。
- [x] `ofsn_malloc/calloc/realloc/free` 不属于351 reviewed/6add闭集，保持Runtime私有/既有兼容，不扩大 live public metadata；F须以真实生成/readback确认公开 cutover。
- [ ] inventory 与 target decisions 必须 100% readback；approved `action=add` rows 必须精确等于 `time:type:Duration`、`time:type:Instant`、`time:type:ClockInfo`、`logger:type:LogLevel`、`logger:type:LogRecord`、`deterministic_random:method:Random.get`，只有 missing、unexpected/未批准新增、signature漂移或symbol collision才使freeze失效并回到Batch A/B/C，不做局部补丁。
- [x] E canonical IR/IDL freeze：14 active unit/28制品，v2 schema、function `thread_safe`与JSON shape静态闭合；source/IDL digest map、readback、case/candidate仍只在F。
- [ ] 出口：按 Spec0002 产生排序后的 per-unit `sourceDigestMap`/`idlDigestMap` 及 `aggregateSourceDigest`/`aggregateIdlDigest`，状态 `idl-frozen`；不得另造 `sourceSetDigest`/`idlSetDigest` alias。

### batchFContractGeneration [Batch F：一次全契约生成并准备 CONTRACT 证据]

- [x] 对冻结 IDL 启动一个 `generationRunId`，按 C ABI first 次序由正式 Generator 生成14个 active modules、317个 templates 的 C/C++/TS/WASM skeleton；C ABI observation 仅含 C stage 的351/18，完整模板映射只在 artifact index，恢复仍复用同一 Generator。
- [x] fixture/readback focused：`142/142`、active-native-driver=`0`、runtime delivery preflight=`0`、Crypto Native=`3/3`；C ABI-first readback=`351/14`，仍不以pending-core skeleton声明Core或跨语言行为。
- [x] 首次物化时由同一生成观察得到`target-readback.json`(351/14 part)、`case-allocation.json`(11/2 part)与provisional candidate（revision=1、previous=null）；OFSTD 251个current rows按唯一graph互斥分配为Wave1=69、Wave2=140、aggregate=42，4个add rows隔离，`Random.get`只保留既有KAT。该历史pending-core阶段已由当前`CONTRACT_GREEN/r2`取代；`candidateId/sourceCommit/semanticCoreEvidence`仍按合同阶段为null。
- [x] typed adapter/freshness focused 已稳定：114 tests=`111 pass/0 fail/3 env skip`，`ci:tooling=18/18`、`ci:fast=16/16`；351/351、Collections19/24、active14候选318、all17兼容357、anchor235=OFSTD158+独立模块77、case15均已核对。
- [x] focused114=`111/0/3skip`、tooling18/18、fast16/16与audit=`blocking0/warning31/preexisting3`已闭合合同证据；`CONTRACT_GREEN/r2`恢复可交接，最终precommit source/digest只在签发时绑定且不产生r3。Core/跨语言语义仍归Plan0036，full CI/release仍未GREEN。
- [x] 出口：既有protected-input restart仍保持r1→r2，parent沿用旧`c954…`谱系；Plan0036恢复Wave1，任何后续合同输入变化仍必须使r2失效并返回本计划。

### contractHandoffReconciliation [合同交接状态校正]

- [x] `batchARedFixtures` 与 `batchEOneDslFreeze` 中写作旧8 case或readback/case尚待F的条目，是case graph扩展前的历史快照；既有8个case身份和归属未改变。
- [x] protected-input restart继续把r1保留为previous predecessor，parent沿用旧`c954…`谱系；当前仍为r2而非r3，351行readback、case=15与`semanticCoreEvidence=null`均已核对。
- [x] canonical evidence已纳入typed adapter/freshness与audit GREEN；最终precommit source绑定在签发步骤填写。仅Plan0036可填写Core/OFSTD_GREEN，Plan0038仍负责full CI、cutover与release。

### contractReceiptCurrentState [合同回执当前状态]

- [x] `CONTRACT_GREEN/r2`合同证据已闭合并可由Plan0036消费；治理文档不硬编码会随最终precommit变化的manifest/receipt digest，source绑定在签发时完成。
- [x] 单一case graph与Batch A focused已统一通过17/17；新增3个semantic case不改351行，也不把4个add rows重复计入Wave语义集合。

- [x] 状态校正：typed adapter focused114、tooling18/18、fast16/16与audit b0/w31/pre3共同构成当前合同证据；不包含Core语义、OFSTD/full/release验收。

### protectedRepairIndependentModuleBindings [受保护修复：独立模块运行绑定与语义 case]

- [x] Plan0003 Batch A live preflight 已触发本计划停止条件：`crypto` 68 个目标 method rows 中 65 个 active methods、`filesystem` 11 个 active methods、`logger` 1 个 active method 均未声明 `coreBinding/generatedCoreAnchor`；受保护RED已证明 Generator 分别发射 `130/22/2` 个 `OFSN_ERR_NOT_SUPPORTED` auth/no-auth body，未用 skeleton授权模块开发。
- [x] 只扩展既有 `CASE_ALLOCATION_GRAPH`，新增 `modules-crypto`、`modules-filesystem`、`modules-logger`、`modules-aggregate` 四个互斥 semantic case；未建立第二 case table，目标 rows 仍按唯一 `developmentOwnerStage` 机械分配且每个 case 只执行一次。
- [x] 在唯一 DSL/IDL/Generator 链为上述 65/11/1 active methods补齐显式 `generatedCoreAnchor` 与 `generated_core_anchor` registry binding；受保护RED后复用既有 generated glue/typed adapter，未新增 module-specific renderer、lowerer、C ABI 或并列 Core 真源。
- [x] 受保护输入变化后已在同一新 run 重新建立contract `r1→r2`，未称contract r3，并从该r2重签OFSTD r3；双receipt、四个模块case readback与focused验收均GREEN，Plan0003允许恢复。
- [x] 本修复先更新并单独提交受管计划；实现稳定后才统一刷新candidate/receipt/docs/proof/audit，未在开发过程中反复签发正式证据。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 顺序 | 阶段 | 前置 | 唯一出口 | 禁止重复工作 |
|---|---|---|---|---|
| 1 | Batch 0 | 维护者决策 | decision-reviewed | 未接受就写实现 |
| 2 | Batch A | target decisions | shared RED corpus | 每个类单建测试框架 |
| 3 | Batch B | RED corpus | compiler-foundation GREEN | 每个 module 独立 type registry |
| 4 | Batch C | common IR/IDL | fixture projection GREEN | C++/C/TS 分三次造语义 |
| 5 | Batch D | allocator contract | runtime-foundation GREEN | 每 profile 复制 allocator |
| 6 | Batch E | 以上全部 GREEN | one DSL/IDL freeze | 按 profile 分批 freeze |
| 7 | Batch F | frozen IDL set | `CONTRACT_GREEN` | 后续局部 regenerate |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 触发信号 | 缓解/停止条件 |
|---|---|---|
| 人工台账变成第二真源 | Compiler/Generator 读取 target decisions | 立即停止；语义必须写回 DSL，台账仅 checker 使用 |
| canonical codec 双实现 | 新 validator 与现有 OFSTD validator各自演进 | 先 characterization，再迁移/复用；一套模板和 vectors |
| live DSL 过早修改 | Schema/Generator fixture 未 GREEN 就开始逐 unit 改 | 作废改动批次，回到 Batch A–C |
| C++ skeleton 反向塑造 C ABI | C header 在 SDK 后才发现 signature 问题 | 强制 C ABI first readback，之后才编译 SDK |
| 独立模块暴露契约缺口 | OFSTD/module Core 实现期要求改 DSL/C ABI | 撤销 CONTRACT_GREEN，完整返回本计划 |
| runner 再造 | 新增第二 public full 命令或模块专用 runner | 只扩展现有 stage planner/registry，删除并列入口 |
| 伪 GREEN | 只看 fixture exit 0 或文件存在 | receipt 必须绑定 coverage、digests、readback 与 negative evidence |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### existingRules [既有规则]

- policy/common-before-core: OFSTD或独立模块Core开始前 MUST先取得未失效的CONTRACT_GREEN; bind=feature/common-contract,feature/contract-receipt
- policy/one-metadata-source: public语义 MUST只来自DSL并经单次Verify进入IDL，target decisions不得被Compiler/Generator/Runtime读取; bind=feature/metadata-schema,feature/migration-manifest
- policy/one-type-system: primitive/composite/resource lowering MUST扩展现有唯一type registry和model，禁止第二registry/codec Core; bind=feature/type-foundation,feature/generator-foundation
- policy/cabi-first: 同一generationRun中 MUST先闭合C header/glue/export/signature/ownership/auth readback再生成并编译SDK projection; bind=feature/generator-foundation,feature/contract-receipt
- policy/runtime-log-single-bridge: Runtime日志 MUST只实现SPEC-CAPI既有ofsn_log_set_sink/ofsn_log_emit，Logger.write MUST将完整规范化LogRecord canonical JSON作为msg传入并保留level，禁止丢弃context或建立第二sink ABI/registry; bind=feature/runtime-foundation,feature/all-dsl-freeze
- policy/one-dsl-freeze: 全部active DSL MUST在一个批次freeze并由一次VerifyIRPass产生每unit独立IDL，禁止按class/profile局部freeze; bind=feature/all-dsl-freeze,feature/contract-receipt
- policy/case-once-allocation: 每个caseId MUST在case-allocation中恰有一个developmentOwnerStage/finalPolicy，迁移阶段只执行一次且final仅rerun标记项，禁止第二test registry、按class/profile重复fixture或重复计数; bind=feature/migration-manifest,feature/common-tests,feature/contract-receipt
- policy/no-full-before-final: 本计划 MUST只运行focused fixture/runtime/readback，禁止full CI/profile build/pack/materialize/release; bind=feature/common-tests,feature/contract-receipt
- policy/contract-invalidates-closed: CONTRACT_GREEN后任何DSL/Schema/Compiler/Generator/C ABI变化 MUST撤销receipt并完整重走本计划; bind=feature/contract-receipt

### protectedRepairRules [受保护修复规则]

- policy/independent-module-operational-binding: crypto/filesystem/logger每个active v2 method MUST由DSL generatedCoreAnchor经唯一Generator映射到既有Core-facing glue，任何NOT_SUPPORTED skeleton或module-specific renderer均阻塞Plan0003; bind=feature/independent-module-operational-contract,feature/contract-receipt
- policy/module-semantic-case-allocation: modules-crypto/modules-filesystem/modules-logger/modules-aggregate MUST只扩展唯一CASE_ALLOCATION_GRAPH且每个caseId恰有一个developmentOwnerStage/finalPolicy，禁止第二case table; bind=feature/independent-module-operational-contract,feature/migration-manifest

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/governance-decision: done: B0; type=doc; files=docs/root/spec,docs/ofstd/spec; tests=docs/_tooling/plan/0037-ofsl-v2-common-contract-foundation-plan.md
- feature/common-contract: done: B0; type=doc; files=docs/architecture; tests=docs/root/spec/0002-ofsl-v2-migration-manifest-and-candidate-protocol.md
- feature/migration-manifest: done: 唯一case graph已纳入四个独立模块semantic case，新run受保护r1→r2与同run OFSTD r3均闭合; type=code; files=tests/migration/v2,reports/migrations/v2; tests=tests/migration/v2/batchA.test.mjs,tests/migration/v2/batchFCandidateMaterialization.test.mjs,tests/migration/v2/generatorInputFreshness.test.mjs
- feature/metadata-schema: done: B/E; type=code; files=ofsl/schema,scripts/compiler,ofsl/registry; tests=tests/compiler/batchB2PublicMetadataVerify.test.mjs,tests/compiler/resourceThreadSafeDeferral.test.mjs,tests/migration/v2/batchA.test.mjs
- feature/type-foundation: done: B/C; type=code; files=scripts/compiler/lib/type-registry.mjs,ofsl/schema; tests=tests/compiler/batchB1CommonTypeFoundation.test.mjs,tests/compiler/batchB2PublicMetadataVerify.test.mjs
- feature/generator-foundation: done: 唯一C++ descriptor codec、core_cpp typed adapter、raw anchor seam、freshness closure及evidence-only recovery已闭合；独立模块77个运行anchors已接入既有Generator，业务Core语义仍不属本feature; type=code; files=cpp/core/ofstd,scripts/generator,generator/templates; tests=tests/generator/v2CppCanonicalTypedAdapter.test.mjs,tests/generator/candidateEvidenceMode.test.mjs,tests/generator/generatedCoreAnchorBinding.test.mjs,tests/migration/v2/generatorInputFreshness.test.mjs

### batch-f-contract-state [Batch F 与合同回执]

- feature/runtime-foundation: partial: D绿，WASM/E/F待; type=code; files=cpp/runtime,config,packages/ofsl-runtime,scripts/native,tests/runtime; tests=tests/runtime/batchDRuntimeFoundation.test.mjs,tests/runtime/resolveNativeTools.test.mjs
- feature/all-dsl-freeze: done: E/F冻结证据与独立模块65/11/1 anchor metadata受保护修复均闭合，Core业务语义不在本feature; type=code; files=ofsl/dsl/modules,ofsl/ir,ofsl/idl; tests=tests/migration/v2/batchELiveDslFreeze.test.mjs,tests/compiler/compileDsl.test.mjs,tests/generator/directStatusCoreBinding.test.mjs
- feature/common-tests: done: protected repair focused、tooling18/18、fast16/16与OFSTD统一门禁均exit0，受保护RED/实现/复验闭合; type=test; files=tests; tests=tests/generator/v2CppCanonicalTypedAdapter.test.mjs,tests/generator/generatedCoreAnchorBinding.test.mjs,tests/migration/v2/independentModuleOperationalContract.test.mjs,tests/migration/v2/generatorInputFreshness.test.mjs
- feature/contract-receipt: done: 新run按r1→r2重签CONTRACT_GREEN并由同run OFSTD r3 predecessor绑定；当前digest以canonical receipt为准，避免受保护文档形成自引用; type=test; files=reports/migrations/v2,tests/migration/v2; tests=tests/migration/v2/contractReceiptHandoff.test.mjs,tests/migration/v2/generatorInputFreshness.test.mjs,tests/migration/v2/ofstdReceiptHandoff.test.mjs
- feature/independent-module-operational-contract: done: crypto/filesystem/logger的65/11/1 active method运行绑定、四个唯一semantic case、active14候选318/all17兼容357与anchor235已闭合并恢复Plan0003; type=code; files=ofsl/dsl/modules,ofsl/registry/modules.json,scripts/generator,tests/migration/v2,reports/migrations/v2; tests=tests/migration/v2/independentModuleOperationalContract.test.mjs,tests/generator/generatedCoreAnchorBinding.test.mjs,tests/migration/v2/contractReceiptHandoff.test.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### protectedRepairRecords [受保护修复记录]

- test/batch-f-materialization: pass: handoff23/23,BatchA351/20,fast16/16,ofstdCaseGraph4/3；新run contract r1→r2已签发并由同runOFSTD r3绑定，未产生contract r3; tests=tests/migration/v2/contractReceiptHandoff.test.mjs,tests/migration/v2/batchA.test.mjs,tests/migration/v2/batchFCandidateMaterialization.test.mjs,tests/migration/v2/ofstdCaseAllocation.test.mjs; covers=policy/common-before-core,policy/cabi-first,policy/contract-invalidates-closed; reviewed=integrator; datetime=2026-08-27T19:10:25+08:00
- test/independent-module-operational-contract: pass: crypto/filesystem/logger 65/11/1 active methods全部映射generatedCoreAnchor，NOT_SUPPORTED skeleton=0；四个modules semantic case进入唯一graph，active14候选318、all17兼容357、anchor235=OFSTD158+modules77、case15同源; tests=tests/migration/v2/independentModuleOperationalContract.test.mjs,tests/generator/generatedCoreAnchorBinding.test.mjs,tests/migration/v2/ofstdCaseAllocation.test.mjs; covers=policy/independent-module-operational-binding,policy/module-semantic-case-allocation; reviewed=integrator; datetime=2026-08-27T18:18:18+08:00
- test/independent-module-preflight: fail: 65/11/1 active methods缺失generatedCoreAnchor/coreBinding，生成auth/no-auth NOT_SUPPORTED body分别为130/22/2；case-allocation仅11个contract/OFSTD cases且缺少四个modules stages，Plan0003前向交接停止; covers=policy/independent-module-operational-binding,policy/module-semantic-case-allocation,policy/contract-invalidates-closed; reviewed=integrator; datetime=2026-08-27T15:03:42+08:00

### historicalRecords [历史记录]

- test/typed-adapter-correction: pass: focused114=111/0/3skip,tooling18/18,fast16/16; tests=tests/generator/v2CppCanonicalTypedAdapter.test.mjs,tests/generator/candidateEvidenceMode.test.mjs,tests/generator/canonicalJsonProfilePropagation.test.mjs,tests/migration/v2/generatorInputFreshness.test.mjs; covers=policy/one-type-system,policy/cabi-first; reviewed=integrator; datetime=2026-08-26T19:56:45+08:00
- test/metadata-schema-evidence: pass: 既有focused114/tooling18/fast16通过，本次仅补录B2精确绑定; tests=tests/compiler/batchB2PublicMetadataVerify.test.mjs,tests/compiler/resourceThreadSafeDeferral.test.mjs,tests/migration/v2/batchA.test.mjs; covers=policy/one-metadata-source; reviewed=integrator; datetime=2026-08-26T19:56:45+08:00
- test/type-foundation-evidence: pass: 既有focused114/tooling18/fast16通过，本次仅补录B1/B2精确绑定; tests=tests/compiler/batchB1CommonTypeFoundation.test.mjs,tests/compiler/batchB2PublicMetadataVerify.test.mjs; covers=policy/one-type-system; reviewed=integrator; datetime=2026-08-26T19:56:45+08:00
- test/batch-e-live-dsl-freeze: pass: E GREEN; tests=tests/migration/v2/batchELiveDslFreeze.test.mjs,tests/compiler/compileDsl.test.mjs,tests/generator/directStatusCoreBinding.test.mjs; covers=policy/one-metadata-source,policy/one-type-system,policy/one-dsl-freeze; reviewed=integrator; datetime=2026-08-25T05:28:05+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted/protected repair closed；独立模块运行绑定与semantic case graph缺口已在唯一DSL/IDL/Generator/case owner中闭合，新run contract r1→r2及同runOFSTD r3均已签发。Plan0003前向交接恢复；full CI与release仍NO-GO。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持CONTRACT_GREEN/r2与OFSTD_GREEN/r3不可变，经proof/audit与独立验收后按主题本地提交；随后由Plan0003实现crypto/filesystem/logger业务Core语义，本计划不再扩展合同写集。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

最终readback为351行、active14候选318、all17兼容357、case15与generatedCoreAnchor235=OFSTD158+modules77；独立模块65/11/1 anchors及`modules-crypto/filesystem/logger/aggregate`均闭合。当前contract r2由同runOFSTD r3完整绑定，精确digest只存canonical receipts，Plan0003可继续。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 4.51 | 2026-08-27 | 独立模块65/11/1运行anchors、四个semantic case、active14候选318/all17兼容357与anchor235闭合；新run按contract r1→r2和同runOFSTD r3重签，恢复Plan0003。
- 4.49 | 2026-08-27 | Plan0003 live preflight发现独立模块65/11/1运行绑定与四个semantic case缺口；重开Plan0037受保护修复，暂停r2/r3前向交接并固定新run仍为contract r1→r2、OFSTD r3。
- 4.48 | 2026-08-26 | focused114、tooling18/18、fast16/16与audit b0/w31/pre3闭合CONTRACT_GREEN/r2；保持r1→r2与旧parent谱系，恢复Plan0036 Wave1，最终precommit绑定待签发。
- 4.47 | 2026-08-26 | 以既有focused/tooling/fast真实通过证据补录metadata-schema/type-foundation精确测试绑定；本次未单独重跑。
- 4.46 | 2026-08-26 | 保持公开typed carrier产品方案，补齐唯一C++ descriptor codec、core_cpp adapter、raw anchor seam、freshness与evidence-only恢复；focused/tooling/fast临时门禁通过，proof/restart待。
- 4.45 | 2026-08-26 | 历史CONTRACT_GREEN/r2签发；后因Generator/adapter受保护输入变化失效。
- 4.44 | 2026-08-26 | 固定 Collections typed carriers 与 List 返回值，确认14 modules/317 templates；合同 focused14/14、tooling18/18、fast16/16，current pending-core/r1等待proof/r2重签。
- 4.43 | 2026-08-26 | 单一case graph由8增至11并机械分配OFSTD 251行；旧r2已superseded，current r1等待evidence/proof重签。
- 4.42 | 2026-08-26 | 纠正 Collections 为19保留/24删除且仅Deque为resource；anchor降为158，r2合同层focused108/108。
- 4.41 | 2026-08-25 | r2 append-only P1/P2 已由 focused24/24、BatchA351/20 与 ci:fast16/16 复验；仅合同层 GREEN。
- 4.40 | 2026-08-25 | 历史快照：合同回执 current/historical 状态校正时，append-only P1/P2 尚待统一复验。
- 4.39 | 2026-08-25 | 规范化 r2 历史条目格式；4.38 及更早记录仅作阶段快照。
- 4.26–4.38 | 2026-08-25 | E freeze、D 修复、F 物化与受管源码预算；均未替代合同验收。
- 4.0–4.25 | 2026-08-24 | B/C/D 的 schema、Verify、Generator、Runtime 与 fixture 收口历史。
- 1.0–3.9 | 2026-08-23 至 2026-08-24 | Batch A 机器决策、B1/B2、Time/Random 与 phase-order 历史快照。
