---
id: ofsl-id-snowflake-module-intake-validation-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: id
version: "1.6"
datetime: "2026-09-09T23:30:00+08:00"
---

# title [ID Snowflake64 模块与通用接入链验证计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本计划以 `id` 能力家族的首个契约单元 `id_snowflake` 实现 Snowflake64，并把这次真实新增模块作为验针，量化判断 OFSL 的编译、生成、构建、测试、打包和消费链是否通用、是否仍有缺口、后续接入是否足够简单。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级模块准入规范 |
| `overview` | 双目标、当前事实、读者与边界 |
| `scope` | Snowflake64 与通用链验证的范围和非目标 |
| `namingAndIdentity` | `id` 家族、契约单元、公开面与包名 |
| `architectureFit` | 主链路、资源、权限、依赖和双轨边界 |
| `contractPlan` | 首批 Snowflake64 契约及失败语义 |
| `toolchainProbe` | 通用链验针方法、受保护区与缺口处置 |
| `simplicityScorecard` | 判断新增模块是否简单方便的量化口径 |
| `testPlan` | 算法、并发、跨语言、交付与回归验证 |
| `implementationPlan` | G0—G5 分阶段执行步骤 |
| `timeline` | 每阶段目标与可独立验收交付物 |
| `risks` | 主要风险、影响与缓解方式 |
| `structuredRules` | 可审计硬约束 |
| `featureList` | 可追踪交付物与当前状态 |
| `acceptanceRecords` | 当前文档验收与待实施记录 |
| `currentStatus` | 当前结论、阻塞与下一步 |
| `versionHistory` | 版本变更记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL 模块准入与 Context 权限策略](../../_cross-module/spec/0001-ofsl-module-intake-and-context-policy.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

同时验收 Snowflake64 模块行为与新增模块通用链，分别记录模块、链路、简单度和 release 结论。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

审计基线为 `35266868`。`id` 仍是 RFC 候选，尚无 DSL/registry/Core 实现；完整 `scaffold:module` 未实现。显式 profile resolver 已支持 registry module/composition，但不能据此宣称新模块已打通。Commons 已有 `@openfsn/id-generator`；本计划只读其行为，不跨仓修改。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

后续实施、测试和独立验收的 AI 与维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

首批只有显式时间 Snowflake64，Native/WASM 共用 C++ Core；公开权限为 `requires: []`。RFC accepted 只是实施放行，不是功能通过。G0 只完成治理与 SSOT 同步，G1–G5 继续按本计划实施、测试和验收。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### inScope [做什么]

| owner | RFC accepted 后的预期落点 | 要求 |
|---|---|---|
| 治理 | `docs/rfc/`、架构白名单及父级准入规范 | 分配新 RFC，真实审批后同步 SSOT |
| 契约/注册 | `ofsl/dsl/modules/id_snowflake/id_snowflake.ofsl.ts`、`ofsl/registry/modules.json` | 唯一 DSL、单一共享注册文件 |
| 算法 | `cpp/core/id_snowflake/` | 单一 Core、确定性状态机 |
| 生成面 | `ofsl/ir/id_snowflake/`、`ofsl/idl/id_snowflake/`、`cpp/c_api/`、`dist/` | 只由既有 Compiler/Generator/build 生成；准确文件由 G1 回读 |
| 模块测试 | `tests/modules/id_snowflake/` | 向量、matrix manifest、数据适配；不新增 runner |
| 公开示例 | `examples/id_snowflake-v2/cpp/{CMakeLists.txt,main.cpp}`、`examples/id_snowflake-v2/typescript/{package.json,tsconfig.json,src/case.ts}` | 待新增的消费者源码；复用通用 runner |
| 通用链修复 | Compiler/Generator、registry loader、build/matrix/pack/materialize/consumer kit 的真实 owner | 只修本次暴露的缺口，必须有中性 RED 与既有 profile 回归 |
| 验收记录 | 本计划、开发路由、根任务/进度/日志、版本化 reports | 复用既有 receipt，不新增平行注册或状态系统 |

### nonGoals [不做什么]

不做 UUID/ULID/NanoID/Snowflake128、安全 token、节点分配/租约、持久化、集群唯一性证明、时钟/PAL、睡眠/忙等、Commons 桥接实现、OFSTD 组合扩容或 frozen target 解冻。它们会扩大首批依赖和验收面，必须另行决策。无 push/tag/publish/formal release 授权。

## namingAndIdentity [命名与身份]

| 层 | 提案 | 当前约束 |
|---|---|---|
| family/profile/composition | `id` | composition 包含 `id_snowflake`；默认不加入 `activeProfiles` |
| contract unit | `id_snowflake` | registry `family=id`，通用 resolver 推导 unit=`snowflake` |
| DSL service | 当前 canonical 为 `IdSnowflake` | 原 `IDSnowflake` 目标与现行 `toPascalCase` 不符；G0 选定内部 canonical、公开缩写投影，若坚持改 canonical 须作为通用缺口修复 |
| SDK surface / npm | `ID` / `@openfsn/ofsl-id` | 由 composition 与 public metadata 产生，不手写第二 SDK |
| public owner 候选 | `id.snowflake.IDSnowflake` | C++ 类在 `openfsn::id::snowflake` 下；值类型使用同 owner 路径的 PascalCase 名 |
| C ABI 候选 | `ofsn_snowflake_create/read/get/parse/destroy` | 原 `ofsn_id_snowflake_*` 与当前 family resource 规则冲突；采用现有 v2 投影提交 RFC 审定 |
| Core anchor | `ofsl::id_snowflake` | 与 public owner 分开，遵守现有 file metadata 校验 |

G0 在 RFC 中冻结提案；G1 获批后才创建 DSL 并用 IDL/SDK readback 验证。不得以 G0 尚无 DSL 为理由绕过审批，也不得为保留旧名称新增特判或第二注册文件。

## architectureFit [架构对齐]

| 规则 | 验收义务 |
|---|---|
| H1/H2/P1/P2/P10 | 单一 DSL → Compiler → IR Verify 一次 → IDL；Generator 不解析 DSL、不归一业务语义 |
| H3/P9 | 独立 WASM，resource/owner/实例隔离；SDK 对象跨实例传递拒绝，禁止传裸跨实例地址 |
| H4/P7 | active `ts/cpp_sdk`，C ABI/Native/WASM always-emit，JS 由 TS 派生；frozen target 不进入默认链 |
| H5/P4/P8 | Native/WASM 共用 Core，无平台优先；SDK/adapter 不重写算法 |
| P3/P6/P13 | 遵守当前 v2 ABI、allocator quartet、canonical UTF-8 JSON；无第二 carrier、v1 fallback |
| P5/P12 | 同输入/同向量/同错误，生成字节确定性与可复现 |
| P11/P14/P15 | 纯基础计算、`requires: []`，无隐式时钟、权限补丁或智能修复 |

新模块必须有 accepted RFC；新增公共 PAL、依赖边或全局错误码不得在实施中临时引入。

## contractPlan [契约计划]

### algorithmContract [算法与数值]

以下是待 RFC 审定的完整提案，不是实现完成声明。ID 为 `uint64`，bit 63 固定 0；bit 22–62 是 `timestampMs-epochMs` 的 41 位值，bit 17–21 是 datacenter，bit 12–16 是 worker，bit 0–11 是 sequence。节点范围均为 0–31；ID `0` 合法。

Core 不取时、不等待。同毫秒第 1/2/4096 次成功调用得到 sequence 0/1/4095，第 4097 次耗尽且状态不变；更大毫秒归零。小于 epoch、差值大于 `2^41-1`、回拨均失败。所有输入先按固定宽度验证；parse 拒绝 bit 63 为 1 和 `epochMs+delta` 的 uint64 溢出，不能截断或环绕。

### publicOperations [公开操作与 v2 投影]

| DSL 方法 → SDK 方法 | 输入 → 输出 | publicSubject / publicVerb / C symbol |
|---|---|---|
| `open` → `create` | `epochMs:uint64,datacenterId:uint8,workerId:uint8,state?:Snowflake64State` → `Snowflake64Handle` | `snowflake/create/ofsn_snowflake_create` |
| `next` → `next` | resource、`timestampMs:uint64` → `uint64` | `snowflake/read/ofsn_snowflake_read` |
| `parse` → `parse` | `id:uint64,epochMs:uint64` → `Snowflake64Parts` | `snowflake/parse/ofsn_snowflake_parse` |
| `exportState` → `exportState` | resource → `Snowflake64State` | `snowflake/get/ofsn_snowflake_get` |
| `close` → `dispose` | resource → `void` | `null/null/ofsn_snowflake_destroy` |

统一 `idlVersion=2.0.0`、`action=add`、`exposure=portable_api`、`publicOwner=id.snowflake.IDSnowflake`、`requires=[]`、同步调用。值类型用 `exposure=value_type`；必须冻结每个类型的 publicOwner。资源声明 `resource_capability=linearized`、`thread_safe=true` 和单条 `@ofsl.lifecycle create=open destroy=close`；`open` 标注 `resource_result independent`。`open/next/exportState/close` 的直接资源闭包全部 `thread_safe=true`；parse 无资源但同样声明线程安全。C ABI status/out 与 context 参数按通用 Generator 生成，DSL 不手写 status 返回。

service context 的构造/销毁与 resource `open/close` 分离。parse 不依赖 generator 状态，但仍遵循生成 SDK/context 调用约定，不发明静态无 context ABI。`read/get` 使用现有 closed verbs，公开方法仍为 `next/exportState`；不能为新增 `next/export` 动词修改第二份 registry。

### stateAndErrors [状态与失败语义]

| 结构 | 字段与校验 |
|---|---|
| `Snowflake64State` | `schemaVersion:uint32=1,epochMs:uint64,datacenterId:uint8,workerId:uint8,initialized:bool,lastTimestampMs:uint64,lastSequence:uint16` |
| 初态 | 无恢复状态即新建；导出为 `initialized=false,lastTimestampMs=0,lastSequence=0`，保留 config；不是用 ID 0 判未初始化 |
| 恢复 | schema/config 必须精确匹配；未初始化只允许上述零值；已初始化要求 timestamp≥epoch、delta≤`2^41-1`、sequence≤4095；无自动修正 |
| `Snowflake64Parts` | `timestampMs:uint64,datacenterId:uint8,workerId:uint8,sequence:uint16`；timestamp 是加回 epoch 后的绝对毫秒 |
| wire | uint64 SDK 使用 bigint，复合 JSON 用当前 canonical 十进制字符串规则；不复制 Commons 的 number/sentinel 表示 |

恢复快照不包含旧 owner/instance 指针；它创建新 owner 下的 independent resource。快照不转移或停用原资源。单活、相同节点配置、最新成功快照由调用方保证；旧快照重放和多个 generator 并行可能重复，OFSL 不保证跨实例/集群唯一。恢复连续性测试必须先停用原 resource。

| 失败 | 固定既有全局码 |
|---|---|
| 参数、节点、ID、schema/config/state 非法及时间范围/加法溢出 | `OFSN_ERR_INVALID_ARG=-2` |
| NULL/unknown/dead/wrong-live-owner resource，live owner 内重复 destroy | `OFSN_ERR_NOT_INITIALIZED=-4` |
| 回拨 | `OFSN_ERR_BUSY=-7` |
| 同毫秒耗尽、分配失败 | `OFSN_ERR_RESOURCE_EXHAUSTED=-6` |
| 非资源 out 指针为空 / 未分类异常 | `OFSN_ERR_NULL_PTR=-1` / `OFSN_ERR_INTERNAL=-999` |

context/out/resource 检查顺序复用当前 ABI helper；不得把 resource NULL 误归 -1。进入 Core 后顺序固定为值域/config/state校验 → 回拨 → 耗尽 → 成功提交状态。失败输出遵循既有 ABI 约定，ID 不可当成功读取，状态逐字段不变。G1 必须以现行 helper 的多故障测试冻结外层优先级；不新增模块错误码。raw handle 负例只在 owner 存活期内执行，不对任意地址或 owner 销毁后的悬挂地址作稳定错误承诺。

### commonsMapping [Commons 兼容输入]

只读来源：`OpenFSN-Commons/packages/id-generator/src/Snowflake64IdGenerator.ts` 及同目录 spec；G0 重核源码 HEAD/摘要。Commons epoch 固定 `1735689600000`、节点名 `machineId`、入口 `nextId()` 隐式 clock、`parseId(id)` 不收 epoch；映射为固定 epoch、`workerId`、宿主传 timestamp。rollback 默认 `throw`，exhaustion 默认 `wait`；Core 两者均 fail-closed，等待/重试留给后续门面。Commons `lastTimestamp=-1` 映射到 initialized=false，number 时间只在安全整数范围做兼容比较。Commons 抽象错误按上表映射；不得宣称可直接替换，也不在本计划跨仓改门面。

## toolchainProbe [通用链验针]

唯一链：accepted RFC → DSL + modules.json → Compiler/IR Verify/IDL → Generator/C ABI/SDK → 单一 Core → Native/WASM → matrix → 显式 profile pack/materialize → 两类公开消费者 → 同候选 receipt/scorecard。

受保护共享范围为 `scripts/compiler/`、`scripts/generator/`、`generator/src/`、`generator/templates/`、`scripts/build/`、`scripts/native/`、`scripts/wasm/`、`scripts/matrix/`、`scripts/sdk/`、`scripts/examples/`、`scripts/lib/`、`tests/framework/`、`packages/ofsl-consumer-kit/` 及实际触及的共享 CMake owner；排除依赖、dist/build/temp/.git 和模块自有向量。扫描范围须随真实调用链补全，不能靠漏扫减计数。

### defectProtocol [缺口处置]

1. 保存链段、最小失败命令/cwd/exit、输入摘要和原始日志为 `CHAIN_DEFECT`，区分基线失败、环境阻塞与通用缺口。
2. 通用缺口先以中性 fixture 或既有模块固定可信 RED，再修真实共享 owner；回归不能依赖 `id_snowflake` 名称。
3. 一整批修复后跑 focused、一个既有 active profile 及失败阶段下游；不改一点测一次，不清理无关历史例外。
4. 记录发现/解决/剩余数量及各自 receipt。失败 candidate 原样保留，修复后使用新 candidate/runId，不覆盖或拼接旧 receipt。

## simplicityScorecard [简单度评分卡]

### hardMetrics [六项硬指标]

| 指标 | 通过值 | 采集边界 |
|---|---|---|
| `declarativeRegistrationFiles` | 1 | 只统计人工新增/修改的共享注册文件，唯一为 modules.json；模块自有 vectors/example 和 manifest 的局部 adapters 不计；若需第二共享注册则真实失败 |
| `idLiteralInGenericToolchain` | 0 | 相对 G0 基线新增的模块字面量分派/比较/路径特判；不统计普通变量/属性名 id；命中须人工复核并留分类 |
| `moduleSpecificRunnerFiles` | 0 | 新增 npm scripts、build/matrix/consumer runner 审查；示例 main/case 属消费者，不负责调度 |
| `manuallyEditedGeneratedFiles` | 0 | 生成命令、两次生成字节摘要与 diff provenance 对账；IR/IDL/C ABI/SDK/dist 及 matrix manifest 的 registry 投影字段禁止手改 |
| `unresolvedGenericDefects` | 0 | 初始/解决/剩余 ledger 与真实失败、修复后 receipt 对账 |
| `sourceFreeConsumerFailures` | 0 | C++ 与 TS/WASM 两份同候选 receipt 都存在且 pass；缺失/blocked/skip 不能计为零失败 |

保存 G0 的 tracked/untracked 文件与内容摘要；G5 比较基线到当前工作树（含已提交、暂存、未暂存及新增文件），不能只用三点 git diff 漏掉 dirty。对共享路径的新增字符串 `id`、`id_snowflake`、`IDSnowflake`、`snowflake`、`ofsl-id` 做候选扫描并人工判断动态拼接/转发表，裸 `rg id` 不构成验收。记录人工模块文件数、命令数、首败链段、修复数和耗时，不设机器性能分钟门槛。

### evidenceShape [证据最小格式]

G5 由实施者从已有 receipts 汇总、独立审查者回读，写入 `reports/id/<approved-version>/<candidateId>/intake-scorecard.json`；这是待生成验收产物，不是新 registry。字段：`schemaVersion=1,profile,contractUnit,releaseVersion,candidateId,baseline,source,artifactManifest,stages,metrics,defects,consumers,verdicts`。baseline/source 各含 HEAD、dirty 来源清单及原始内容 SHA-256；artifactManifest 含路径/SHA-256；stages 含命令参数/cwd/工具版本/host/exitCode/status/log路径及摘要；metrics 各含 value/status/evidenceRefs；defects 含 found/resolved/remaining 和每项中性回归引用；consumers 固定 cpp/tsWasm，绑定同候选与产物摘要。缺省不等于零。

status 闭集 `pending|pass|fail|blocked`；未测 value=null，必需 lane 的 skip 归 blocked。两个消费者原始 receipt/log 在 runner 的 `temp/**` 中产生，成功或失败均原样归档到上述 evidence owner 后索引；不得重写 commit/hash。正式结论不依赖将被清空的 temp。模板/receipt producer 若缺少必要字段，G1 登记为通用缺口，不能新建 id 专用 runner。

### verdicts [互斥判定]

各结论有独立 status 与 verdict；有真实失败先记 fail，再处理 pending/blocked，所有必需证据完整才允许 pass。未完成 verdict=null，不能伪装成零失败。结论必须回读同 source/版本/候选的证据。

| verdict | 条件 |
|---|---|
| `MODULE_GREEN` | 固定/边界/恢复/生命周期/并发/C ABI/Native-WASM parity required lanes 全 pass |
| `CHAIN_GREEN` | 所有链阶段和消费者 pass，无绕过，found=remaining=0 |
| `CHAIN_AMBER` | 同上，但 found>0、resolved=found、remaining=0，每项有中性修复回归 |
| `CHAIN_RED` | 链有真实 fail、剩余缺口、专用绕过、消费者失败或证据绑定不一致 |
| `INTAKE_SIMPLE_GREEN` | 六指标均 pass 且值达标，CHAIN 为 GREEN/AMBER，现有模板足以复现 |
| `INTAKE_SIMPLE_RED` | 六指标有真实失败或违反单一注册/零特判/零专用 runner/生成来源约束 |

formal release 独立记录状态，本批无授权且未执行，verdict=null。未来必须遵守 META-Acceptance/META-Governance-Release 的 required 宿主、baseline、audit/manifest、source/archive binding；本机 consumer、MODULE/CHAIN/SIMPLE 均不替代 release。

## testPlan [测试计划]

### behaviorVectors [同源向量]

G1 在 `tests/modules/id_snowflake/vectors/` 建立符合现有 matrix vector schema 的 smoke/attack/resource/concurrency 数据；禁止创建第二向量协议。case id 唯一，固定输入、操作序列、每步预期 status/ID/parts/state，uint64 期望存十进制字符串。若现有 adapter 不支持连续 resource 步骤，先中性 RED 修通用适配，不在 adapter 内重算 Snowflake 当 oracle。Native 与 TS/WASM 使用同一逻辑 case 集，必须非空、数量/ID/digest一致。

| case 族 | 硬断言 |
|---|---|
| 固定值 | epoch=1735689600000,t=1735689660000,dc=3,worker=5：sequence 0/1/4095 对应 ID `251658653696`/`251658653697`/`251658657791`；parse 逐字段一致 |
| 极值 | epoch/节点/seq全0产生合法ID0；delta=`2^41-1`,dc=worker=31,seq=4095 得 `9223372036854775807`；ID `9223372036854775808` 拒绝 |
| 时间 | epoch-1（epoch>0）、delta max/max+1、timestamp uint64边界、parse epoch+delta溢出；禁止先做无符号下溢 |
| sequence | 同毫秒4096次成功、4097次=-6且state不变；更大毫秒归零；回拨=-7后恢复到合法时间可继续 |
| 恢复 | export空态/活态、停用原resource后restore；seq4094恢复后生成4095；非法schema/config、seq4096、时间越界、非法初态均拒绝 |
| 生命周期 | resource NULL/dead/wrong-live-owner=-4、live owner内double dispose=-4；out NULL单列；SDK跨实例对象拒绝；失败无payload泄漏，tombstone仅在owner销毁后归零 |
| 并发 | 同timestamp总请求≤4096时sequence集合连续唯一；超限时成功恰4096、其余=-6；next/exportState快照可线性化；close/next竞态只允许线性化成功或-4，不按线程返回顺序断言ID递增 |
| 数值/wire | 高于Number安全整数的ID及timestamp通过bigint/JSON往返无损；bool/null/宽度/缺字段负例遵当前schema |

Commons 测试仅作行为来源；其现有递增/parse断言不替代上述精确十进制 oracle。兼容比对显式使用相同 epoch 和 throw 策略，等待行为单独归门面。

### gateLayers [真实入口与前置]

以下命令已按 `2.9.0` 实跑并保留为可重复验收入口。cwd 固定仓库根；后续版本必须把 `<approved-version>` 替换为已批准且未占用的新候选版本，不能直接复制占位符运行。

| 阶段 | 命令/前置 | 验收输出 |
|---|---|---|
| G1 Compiler | `node scripts/compiler/compile-dsl.mjs --profile v2 ofsl/dsl/modules/id_snowflake/id_snowflake.ofsl.ts` | IDL=2.0.0、元数据/错误/资源闭包回读 |
| G1 Generator | `node scripts/generator/generate-from-idl.mjs --module id_snowflake` | 生成C ABI/TS/C++/WASM exports；按现有定向clean契约先保护旧候选，禁止无参数全仓clean |
| G1 检查 | `npm run check:compiler`、`npm run validate:schema`、`npm run check:verify-ir-rules`、`npm run check:generator`、`npm run check:generator-template-contracts`、`npm run check:sdk-target-registry` | 与风险匹配的契约/生成/注册检查；check不能替代emit |
| G3 matrix | `npm run sync:matrix-manifest -- id_snowflake`，随后 `npm run test:matrix -- id_snowflake --build` | manifest由registry投影；Native/WASM构建及同向量结果 |
| G4 profile | `node scripts/build/build-active-profiles.mjs --profile id --release-version <approved-version>` | 与npm build:profiles同一入口，显式profile，已含pack/materialize；无需重复打包 |
| G4 C++ | `node scripts/examples/run-source-free-cpp-module.mjs --module id_snowflake --release-version <approved-version> --host windows` | 新增cpp示例使用通用CMake导出，`ID_SNOWFLAKE_SDK_ROOT`为CMake变量；真实EXE运行 |
| G4 TS/WASM | `node scripts/examples/run-source-free-ts-wasm-module.mjs --module id_snowflake --package @openfsn/ofsl-id --release-version <approved-version> --example-dir examples/id_snowflake-v2/typescript` | 前置：业务/runtime同版本tgz与case.ts；隔离安装、编译、真实WASM调用 |

#### consumerBinding [消费者绑定与回归边界]

两个 consumer 命令都必须追加 `--artifact-manifest <path> --artifact-manifest-digest <sha256>`，绑定同一个候选。manifest必须来自实际交付字节，先按既有共享manifest owner创建并冻结；其 producer/字段若不覆盖新profile即登记通用缺口。consumer运行目录由现有runner在本仓temp下分配，无需发明run-root参数。示例必须输出其通用runner要求的结果协议并断言大整数/状态恢复/失败路径；源码不复制算法，不连回workspace头/lib/package。全量源码/生成/打包入口不能假装focused调用。

G0 固定本机候选 required lanes（至少本机C++与TS/WASM）和对应runner的真实host/browser列表；不得运行失败后缩减。缺工具/宿主先有界只读盘点，仍不可用记blocked，不安装环境。G2 focused C++/资源测试命令在写测试时记录，G3不得以无用例pass放行；并发/内存风险按平台跑可用sanitizer与静态检查。局部工具链改动跑ci:tooling，模块行为跑ci:fast；Native/全局交付修改跑full `npm run ci`，不重复把full当每小步默认。基线失败与新增失败分栏保留，required gate未闭合不得全绿。文档用diagnose/audit/diff检查，不能替代运行验收。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### g0ToG2Foundation [G0-G2 治理、契约与Core]

- [x] RFC-0023 accepted，五份SSOT同步；唯一DSL、IR/IDL、19项生成产物和Snowflake64 C++ Core完成。
- [x] Compiler/Schema/VerifyIR/Generator/registry与Core focused通过；生成两次原始字节一致。
- [x] 所有共享缺口先由不含目标模块名的中性RED固定，再修复真实共享owner；没有模块专用runner、第二registry或重复算法。

### g3DualTrackAndMatrix [G3 双轨]

- [x] 使用项目内Emscripten 6.0.1完成WASM构建，不安装软件、不修改系统PATH。
- [x] registry投影matrix manifest；WASM 20/20、C++ 20/20，同源矩阵40/40，包含23个sequence steps。

### g4ProfileDeliveryConsumers [G4 交付消费]

- [x] `id` profile 2.9.0完成Native/WASM/TS/C++ SDK、三个tgz、pack/materialize和75项共同artifact manifest。
- [x] C++与TS/WASM source-free consumer真实运行固定、边界、恢复、回拨、耗尽、失败状态不变和释放场景；TS保持bigint并真实编译、加载WASM。
- [x] 严格串行`ci:tooling`、`ci:fast`、full `ci`均退出0；最终audit退出0，changed-set blocking=0。

### g5ScorecardAndCloseout [G5 评分与独立验收]

- [x] r01-r04及r05均冻结；r05因Plan/proof晚于consumer receipt造成sourceTreeDigest漂移，被独立验收判blocked，不是功能lane失败。
- [x] scorecard采用六项简单度指标并逐项索引全部13个通用缺口；缺口13/13解决，因此CHAIN按公式为AMBER而非GREEN。
- [x] 最终successor在所有tracked Plan/proof/audit/profile变化结束后重跑两个consumer；之后只在ignored candidate目录追加scorecard、status和独立验收receipt，不再改tracked Plan或proof。

最终候选身份、哈希和独立verdict以`reports/id/2.9.0/`下编号最大的冻结candidate status、intake-scorecard与independent-acceptance三件套为权威；Plan保留流程和门禁，不在验收后改写以避免污染已签署sourceTreeDigest。`formalRelease`始终独立保持`pending/null`，本计划不授权push、publish或正式release。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计批次 | 交付物 |
|---|---|---|---|
| G0 | 治理/冻结 | 1 | accepted RFC与基线 |
| G1 | 契约/生成 | 2 | RED→GREEN与IDL回读 |
| G2 | 算法 | 3 | Core focused证据 |
| G3 | 双轨 | 4 | 非空parity matrix |
| G4 | 消费 | 5 | 同候选公开consumer receipts |
| G5 | 结论 | 6 | scorecard与独立审计 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 处理 |
|---|---|
| 旧命名/Commons接口被误当当前v2规则 | G0审定、G1机器回读，不按旧计划加特判 |
| 只计失败数导致未运行也绿 | status/value/null与required lanes闭合 |
| 临时证据被清空或候选重绑 | 原始字节归档，新失败新候选，禁止改写历史 |
| 通用修复失控 | 中性RED、真实owner最小改动、既有profile回归 |
| CI已有注释基线失败 | 独立记录，后续修复批处理，不绕过门禁 |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/id-rfc-gate: `id` 新模块 MUST 在 RFC 状态为 accepted 后才可新增 DSL、registry 或实现; bind=feature/id-governance
- policy/id-snowflake-first-unit: 首批 MUST 只实现 `id_snowflake` Snowflake64，UUID、Snowflake128、节点分配和安全 token MUST NOT 混入; bind=feature/id-contract
- policy/explicit-time-input: Snowflake64 `next` MUST 显式接收毫秒时间且 MUST NOT 在 Core 内读取系统时钟、睡眠或忙等; bind=feature/id-contract,feature/id-core
- policy/single-core-and-empty-permission: 算法与状态机 MUST 只存在于 C++ Core，首批公开操作 `attributes.requires` MUST 为 `[]`; bind=feature/id-contract,feature/id-core
- policy/no-id-special-case: Compiler、Generator、registry loader、builder、matrix、pack、materialize 与 consumer kit MUST NOT 新增 `id` 或 `id_snowflake` 特判; bind=feature/generic-chain
- policy/generic-defect-red-first: 每个链路缺口 MUST 先以不含 `id` 名称的中性失败 fixture 固定，再在真实共享 owner 修复并回归既有 profile; bind=feature/generic-chain
- policy/generated-provenance-only: IR、IDL、C ABI、SDK 和 dist 产物 MUST 由 Compiler/Generator/build 产生且 MUST NOT 手工编辑; bind=feature/generated-surfaces
- policy/one-declarative-registry: 新模块人工共享声明式注册文件 MUST 只有 `ofsl/registry/modules.json`，不得新增平行 registry 或模块专用 npm script; bind=feature/generic-chain,feature/intake-scorecard
- policy/source-free-consumers-required: `@openfsn/ofsl-id` tgz TS/WASM 与物化 C++ 必须在不回连工作区源码的消费者中实跑; bind=feature/id-delivery
- policy/separate-verdicts: `MODULE_GREEN`、`CHAIN_GREEN|AMBER|RED`、`INTAKE_SIMPLE_GREEN|RED` 与 formal release MUST 分别判定，不得互相替代; bind=feature/intake-scorecard,feature/id-delivery

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/id-governance: done: RFC-0023 已 accepted，五份 SSOT 已完成治理同步；type=doc; files=docs/id/plan/0001-id-snowflake-and-module-intake-validation-plan.md,docs/rfc/,docs/architecture/OFSL-Architecture.md,docs/architecture/SPEC-Modules.md,docs/_cross-module/spec/0001-ofsl-module-intake-and-context-policy.md; tests=docs/rfc/RFC-0023-id-snowflake-module-intake.md
- feature/id-contract: done: G1唯一DSL及IR/IDL已生成，Compiler/Schema/VerifyIR通过; type=code; files=ofsl/dsl/modules/id_snowflake/id_snowflake.ofsl.ts,ofsl/ir/id_snowflake/id_snowflake.ir.json,ofsl/idl/id_snowflake/id_snowflake.json; tests=tests/compiler/compileDsl.test.mjs
- feature/generated-surfaces: done: G1产出19项，摘要d1091e...ae92; type=code; files=scripts/generator/lib/emit-context-cpp-matrix.mjs,cpp/core/id_snowflake/id_snowflake_generated_core_anchor.cpp,cpp/c_api/; tests=tests/generator/activeGeneratorScope.test.mjs
- feature/id-core: done: G2 Core完成；测试1/1、内部检查8996项通过; type=code; files=cpp/core/id_snowflake/; tests=tests/modules/id_snowflake/
- feature/generic-chain: done: 13个通用链缺口均以中性回归闭合；双轨矩阵、交付和CI通过; type=code; files=scripts/generator/,tests/framework/; tests=tests/framework/adapters/wasm-owner-dispatch.test.mjs,tests/generator/cppMatrixMain.test.mjs
- feature/id-delivery: done: id profile 2.9.0双轨交付、pack/materialize及两个source-free consumer通过; type=code; files=dist/sdk/,dist/_artifacts/,scripts/examples/; tests=reports/id/2.9.0/id-snowflake-20260909-r05/cpp-source-free-consumer-receipt.json,reports/id/2.9.0/id-snowflake-20260909-r05/ts-wasm-source-free-consumer-receipt.json
- feature/intake-scorecard: done: 六项指标、13项缺口和四类verdict由编号最大冻结candidate三件套承载; type=doc; files=reports/id/2.9.0/; tests=reports/id/2.9.0/

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/g5-evidence-binding: pass: G3-G5 lane与successor绑定协议已验证，最终候选由reports三件套裁决; covers=policy/separate-verdicts; tests=tests/compiler/compileDsl.test.mjs,tests/generator/activeGeneratorScope.test.mjs,tests/modules/id_snowflake/,tests/framework/adapters/wasm-owner-dispatch.test.mjs,tests/generator/cppMatrixMain.test.mjs,reports/id/2.9.0/id-snowflake-20260909-r05/cpp-source-free-consumer-receipt.json,reports/id/2.9.0/id-snowflake-20260909-r05/ts-wasm-source-free-consumer-receipt.json,reports/id/2.9.0/; reviewed=Codex; datetime=2026-09-09T23:09:00+08:00
- test/g1-g4-chain-status: pass: G3双轨40/40、G4 profile交付及两个source-free consumer全部通过; covers=policy/source-free-consumers-required; reviewed=Codex; datetime=2026-09-09T23:08:00+08:00
- test/rfc-0023-approval: pass: RFC-0023已批准，五份SSOT同步，放行G1–G5; covers=policy/id-rfc-gate; reviewed=maintainer; datetime=2026-09-09T00:00:00+08:00
- test/plan-revision-audit: pass: 文档diagnose/audit/diff通过; covers=policy/separate-verdicts; reviewed=Codex; datetime=2026-09-08T21:40:00+08:00
- test/baseline-comment-recheck: fail: 历史基线失败，已由2026-09-09的g5-evidence-binding通过记录替代; covers=policy/separate-verdicts; reviewed=Codex; datetime=2026-09-08T21:07:00+08:00
- test/docs-validation: pass: 四份路由文档diagnose/proof/audit/diff通过; covers=policy/separate-verdicts; reviewed=Codex; datetime=2026-09-08T20:44:38+08:00
- test/current-fast-gate: fail: 历史ci:fast失败，已由2026-09-09严格串行三层CI通过记录替代; covers=policy/separate-verdicts; reviewed=Codex; datetime=2026-09-08T20:44:38+08:00
- test/plan-baseline-created: pass: 计划已冻结RFC、Snowflake64、通用缺口、评分和分层结论; covers=policy/id-rfc-gate,policy/id-snowflake-first-unit; reviewed=Codex; datetime=2026-09-08T20:31:11+08:00
- test/rfc-accepted: blocked: 历史批准前状态，已由rfc-0023-approval通过记录替代; covers=policy/id-rfc-gate; reviewed=Codex; datetime=2026-09-08T20:31:11+08:00
- test/module-and-chain-acceptance: pending: 历史状态，已由后续通过记录替代; covers=policy/separate-verdicts; reviewed=Codex; datetime=2026-09-08T20:31:11+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active / G1-G5-functional-lanes-done / candidate-verdict-externalized

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

以reports/id/2.9.0/下编号最大的冻结candidate status、scorecard与independent-acceptance三件套作为当前候选权威；formalRelease保持pending。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

RFC-0023、契约、Core、Native/WASM matrix 40/40、profile pack/materialize、双source-free consumer、严格串行三层CI和audit均已完成。13个通用缺口全部闭合，六项简单度指标通过。r05因Plan/proof晚于consumer receipt导致sourceTreeDigest漂移而冻结blocked；最终successor必须在tracked变化结束后重绑，独立结论只追加到ignored reports，避免再次污染绑定。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.6 | 2026-09-09 | 冻结sourceTreeDigest漂移的r05；消除G3-G5旧结论冲突，补全13项缺口索引，并将最终successor verdict外置到冻结candidate三件套。
- 1.5 | 2026-09-09 | 闭合G3-G5：Native/WASM matrix、profile pack/materialize、双source-free consumer和三层CI通过；冻结r05并等待独立验收，formalRelease保持pending。
- 1.4 | 2026-09-09 | 记录G1/G2完成、Native/C++链通过与通用缺口remaining=0；WASM/profile/TS消费因缺Emscripten blocked，scorecard三项verdict为null，formalRelease保持pending。
- 1.3 | 2026-09-09 | 记录 OFSL-maintainer 接受 RFC-0023，完成五份 SSOT 治理同步，G0 放行 G1–G5；实现、测试、验收与 release 仍 pending。
- 1.2 | 2026-09-08 | 审计修正G0/RFC、v2投影、生命周期、错误/状态、向量、证据绑定、互斥评分、消费者前置和命令；回写真实文档审计与注释基线失败。
- 1.1 | 2026-09-08 | 回写五份文档诊断、changed-set audit 通过和当时 source-comments fast gate 失败边界。
- 1.0 | 2026-09-08 | 创建 Snowflake64 模块与通用接入链双目标计划，定义 G0—G5、缺口协议、六项简单度硬指标和分层验收结论。
