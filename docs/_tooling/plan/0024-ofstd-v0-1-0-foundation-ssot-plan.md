---
id: ofsl-ofstd-v0-1-0-foundation-ssot-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: _tooling
version: "1.6"
datetime: "2026-08-13T14:17:00+08:00"
---

# title [OFSTD v0.1.0 Foundation 与 SSOT 收敛计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

在不建立第二套 Compiler、Generator、Runtime、PAL 或类型系统的前提下，把现有 `ofsn_alloc` / `ofsn_free` / status / random 接入单一 OFSTD 门面，并冻结后续版本只能增量扩展的命名、ABI、capability、类型真源和生成骨架。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级架构文档与前置决策 |
| `overview` | v0.1.0 的目标、背景、读者和边界 |
| `scope` | SSOT、文件、公共面、依赖和并行所有权范围 |
| `implementationPlan` | 与 feature 一一对应的实施与验证步骤 |
| `timeline` | 批次 A 的串行里程碑和版本出口 |
| `risks` | 漂移、重复、兼容和交付风险及缓解 |
| `structuredRules` | 可判定的 SSOT、ABI、内存、并行和证据规则 |
| `featureList` | v0.1.0 可交付物及精确文件/测试绑定 |
| `acceptanceRecords` | 当前待执行的验收记录 |
| `currentStatus` | 当前阶段、claim ceiling 和阻塞状态 |
| `versionHistory` | 本计划版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSTD Architecture](../../architecture/OFSTD-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

交付可单独构建、测试和消费的 OFSTD v0.1.0 Foundation：沿用现有 DSL→IR→IDL→Generator→`ofsn_*` C ABI→单一 C++ Core/共享 Runtime Foundation→Native/WASM→SDK 主链，先冻结唯一类型描述、契约单元 identity、跨单元值复制 carrier、显式组合、Generator lowering 扩展点和 capability/version 协议。该版本是 v0.2.0–v0.7.0 的强制前置；后续能力优先只做 descriptor/contract/template registration，确有 v0.1 未覆盖的新 Schema 形态时只能由唯一 Integrator 先串行扩展并验收，禁止能力分支各改一套 lowering。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

初始基线已有 `cpp/runtime/ofsn_alloc.h`、`ofsn_random.h`、`ofsn_status.h` 与 `ofsn_runtime.cpp` 的真实实现，其中 `ofsn_alloc(uint64_t)` 直接收窄到 `size_t`，尚缺超平台容量的显式防截断；状态名/消息和随机数已由各模块复用。现有类型闭集同时出现在 Compiler、Schema 与 Generator 映射中，`modules.json` 仍是一单元一 SDK 的结构，而 RFC-0008 已批准 SDK manifest 显式组合多个契约单元。`06112b67` 曾提交 OFSTD Runtime API 角色澄清但保留第二前缀冲突；此后 RFC-0013 已获维护者批准并 accepted，当前仅放行字段级 SSOT 同步，完成审计前不得开始代码 RED。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者为 Compiler、Generator、Runtime/PAL、C API、C++ Core、SDK、matrix、打包和发布维护者。实施者应从本文得到 v0.1.0 的唯一所有权、不得重复实现的现有能力、候选 C ABI、共享文件串行修改点、真实命令和停止条件。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本版本只交付 Foundation 和扩展机制，不实现 Numeric、Math、Binary、Buffer、Text、集合、时间或并发业务能力。`ofsn_alloc` / `ofsn_free` / `ofsn_status_name` / `ofsn_status_message` / `ofsn_random_bytes` MUST 保持原符号和单一实现；OFSTD 只是把它们纳入统一契约、生成门面与验收，不得复制成 `ofsn_ofstd_*` wrapper。若字段级 SPEC 尚未把公共前缀统一为函数 `ofsn_*`、类型 `ofsn_*_t`、常量/错误 `OFSN_*`，或 Runtime/PAL 公共面、Schema major、全局错误码需要变化，则代码实施保持 blocked 并先完成对应 RFC/SSOT 更新。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### ssotOwnership [唯一真源与派生关系]

| 事实 | v0.1.0 唯一 owner | 只允许的派生消费者 | 禁止的第二真源 |
|---|---|---|---|
| Foundation 全局函数、类型、所有权 | `ofsl/dsl/modules/foundation/foundation.ofsl.ts` 的 reserved `foundation` contract descriptor；既有 `cpp/runtime/ofsn_*.h` 改为受控生成投影，`ofsn_runtime.cpp` 保留唯一手填语义实现 | IR、IDL、C headers、生成 SDK、WASM export、ABI baseline | `ofsn_foundation_*` wrapper、手写 SDK/C 声明、第二份实现 |
| 能力 API、类型、所有权、线程安全 | `ofsl/dsl/modules/<capability>/<capability>.ofsl.ts` 及已接受字段级 SPEC；`<capability>` 同时是唯一 C prefix owner | IR、IDL、C header、Core skeleton、SDK、WASM exports | `ofstd_<capability>` unit id、可编辑 `cApiPrefix`、手写派生签名 |
| SDK 组合 | 现有 `ofsl/registry/modules.json` 的 add-only `ofstd` 聚合条目及 RFC-0008 manifest 扩展 | Generator、matrix、pack、release | 新建平行 OFSTD manifest |
| release 版本 | OFSL repo-wide package release semver 与现有 `check-version-sync` | `OFSN_OFSTD_VERSION_*`、packages、consumer manifest、release reports | `modules.json` 内第二个 OFSTD product version、模板手填版本 |
| primitive/value 类型闭集 | 现有 Compiler 类型解析体系内收敛出的单一描述模块 | `resolve-types`、`verify-ir`、Schema 物化、IDL 元数据、Generator closure gate | Compiler/Schema/Generator 各维护闭集数组 |
| 全局状态码 | `foundation.ofsl.ts` 的 `globalErrors` descriptor；Compiler 机械投影 `ofsl/registry/errors.json.global`，registry 仅保留 module range/reserved 等治理字段 | IR、IDL、`errors.json.global`、`ofsn_status.h`、name/message、SDK `OFSLError` | 可编辑的第二份 global name/code/message 表、OFSTD 私有同义错误表 |
| 分配、状态、随机运行语义 | 现有 `cpp/runtime/ofsn_*.h` / `ofsn_runtime.cpp` 与 PAL 分支 | OFSTD 生成门面、各模块 | 第二份 OFSTD allocator/status/RNG |
| SDK target 与模板组 | 现有 `ofsl/registry/sdk-targets.json` | Generator emit、matrix adapter、pack | OFSTD 专用 Generator/runner |

“primitive/value registry”在本计划中指对现有 Compiler 类型知识的收敛，不是新增 JSON registry 或第二种 IDL。实现 MAY 把重复闭集抽到 `scripts/compiler/lib/type-registry.mjs`，但该模块必须成为 `resolve-types.mjs` 与 `verify-ir.mjs` 的共同 owner；Schema 枚举必须由同一描述机械物化或由 focused gate 证明闭合，Generator 只消费 IDL 并维护 target carrier 映射，不得重新定义哪些类型存在。v0.1.0 必须覆盖后续已知的固定宽度整数、浮点 bits、enum、显式标量 out、pointer+length、两阶段 output、service/resource handle 和 unit-local callback descriptor；未来 `Value` 只从该 registry 派生，不另建动态类型表。

### contractUnitIdentity [契约单元 identity 与稳定前缀]

| 单元类别 | 唯一命名规则 | C ABI 规则 | context 规则 |
|---|---|---|---|
| reserved `foundation` | 仅接管已经存在的 alloc/free/status/random 及获批 ABI/capability 查询 | 方法名直接映射既有 `ofsn_<method>`，禁止再生成 `ofsn_foundation_*` wrapper | 仅允许已批准的无 context Foundation 全局函数；这是对现有模式的受管化，不向其它单元开放 |
| 普通 capability unit | unit id 使用完整能力名，如 `numeric`、`buffer`、`synchronization`、`task` | 机械生成 `ofsn_<unit>_*`；禁止可编辑 prefix 覆盖 | 遵守 `SPEC-CAPI`：service 为 `ofsn_<unit>_t`，业务方法第一参数为该 context；resource 为 `ofsn_<unit>_<resource>_t` |
| OFSTD SDK 聚合 | manifest key/sdkSurface 表达 `ofstd`/`OFSTD` 产品归属，不是 C symbol prefix | 仅组合各 unit 的生成门面，不改名、不转发语义 | 不创建可跨 WASM unit 的总 context |

unit identity、文件路径、IDL module id 和 C prefix 必须同源；如果 reserved `foundation` 规则尚未通过 RFC/Schema/Generator 验收，则保持代码 blocked，不能以手写 header、别名 wrapper 或任意 `cApiPrefix` 绕过。

### crossUnitValueCarrier [跨契约单元值复制规则]

H3/P9 适用于 OFSTD 内部组合：任何 `ofsn_*_t` service/resource handle 均不得传入另一个 contract unit。跨 unit 只允许 SDK 层值复制：标量使用固定宽度参数，文本/bytes 使用 `pointer + uint64_t length`，受限动态值使用由唯一 type registry 派生的 `kind + uint64_t scalar_payload + pointer + length` 参数组，嵌套复合值只使用既有两阶段 Canonical UTF-8 JSON。该参数组不是 public struct/union 或第二类型系统；每个函数必须对未使用字段、高位、长度、UTF-8、finite 和资源上限做同一验证。拥有型 Core 可复用同一内部 C++ storage primitive，但不得接收、保存或返回其它 unit 的 handle。

### dependencyDirection [Runtime 与 OFSTD 依赖方向]

| 层级 | 允许依赖 | 禁止依赖 |
|---|---|---|
| 共享 Runtime Foundation leaf | libc/PAL 最小实现；承载 alloc/status/random 的既有符号 | Runtime Context、业务模块、生成 SDK |
| OFSTD 契约/C API/Core | 共享 Foundation leaf、经准入 STL、PAL capability | `ofsn_context_t`、业务模块、第二 Provider |
| Runtime Context/Provider orchestration | 共享 Foundation leaf；必要时消费已发布 OFSTD 值能力 | 反向进入 OFSTD Core 私有实现 |
| 普通模块/外部消费者 | 生成 OFSTD SDK | STL 同义实现、Runtime 私有头、跨模块 C ABI |

物理上现有文件可暂留 `cpp/runtime/**`，但必须通过构建图和 include gate 把 alloc/status/random 视为无 Context 依赖的叶子层。不得把“OFSTD 依赖整个 Runtime”或“整个 Runtime 依赖 OFSTD”写成单一箭头制造环；Context 与 Foundation leaf 必须分层审计。

### publicContractCandidates [公共函数、类型与常量候选矩阵]

| 类别 | 候选公共面 | v0.1.0 规范语义 |
|---|---|---|
| 现有函数 | `ofsn_alloc`、`ofsn_free` | 原名接收；`size==0` 保持当前 `nullptr` 约定；超 `size_t` 返回 `nullptr`；`ofsn_free(nullptr)` no-op |
| 现有函数 | `ofsn_status_name`、`ofsn_status_message` | 静态 UTF-8 字符串、未知码稳定兜底；不复制本地映射 |
| 现有函数 | `ofsn_random_bytes` | 继续为唯一 CSPRNG 入口；零长度成功、非零空指针失败、平台熵源失败显式返回状态 |
| 新增函数 | `ofsn_abi_get_version(ofsn_version_t* out_version)` | 返回当前稳定 ABI 版本；`out_version==NULL` 返回 `OFSN_ERR_NULL_PTR` |
| 新增函数 | `ofsn_abi_get_capability_version(ofsn_capability_t capability, ofsn_version_t* out_version, int32_t* out_supported)` | 未知 capability 返回 `OFSN_ERR_INVALID_ARG`；已知但不可用为 `OFSN_OK` + `out_supported=0`，禁止猜测或静默降级 |
| 新增类型 | `ofsn_version_t` | `uint64_t` 标量别名，按固定 `major:16/minor:16/patch:32` 位布局编码；避免新增跨 ABI struct/JSON wire |
| 新增类型 | `ofsn_capability_t` | 固定宽度 capability id；编号发布后 only-add，不能复用 |
| 新增常量 | `OFSN_ABI_VERSION_MAJOR/MINOR/PATCH`、`OFSN_OFSTD_VERSION_MAJOR/MINOR/PATCH` | 区分 C ABI 修订与 OFSTD 产品版本；值从现有 module/package version owner 生成 |
| 新增常量 | `OFSN_CAPABILITY_FOUNDATION`、`OFSN_CAPABILITY_MEMORY`、`OFSN_CAPABILITY_STATUS`、`OFSN_CAPABILITY_RANDOM` | v0.1.0 首批 capability；后续版本仅追加 |

候选矩阵必须在字段级 SPEC/契约接受后才能冻结为 ABI。`ofsn_version_t` 只封装现有 `uint64` carrier，生成 SDK可提供 `Version` 值门面；禁止为了版本查询给 P13 新增 struct 例外。除现有五个历史入口外，新可失败函数统一返回 `ofsn_status_t` 并使用 out 参数。v0.1.0 不新增全局错误码；参数错误、分配失败、不支持和内部失败分别复用 `OFSN_ERR_NULL_PTR`、`OFSN_ERR_INVALID_ARG`、`OFSN_ERR_RESOURCE_EXHAUSTED`、`OFSN_ERR_NOT_SUPPORTED`、`OFSN_ERR_INTERNAL`。

### parallelOwnership [开发批次、共享文件与串行合并点]

| 项目 | 规则 |
|---|---|
| 批次 A | v0.1.0 必须单线完成 Foundation、identity、carrier、lowering 与共享 runner 基线 |
| 唯一集成维护者 | `OFSTD Foundation Integrator` 是批次 A 及后续共享文件的唯一合并 owner；能力分支不得自行合并共享核心 |
| 批次 A 独占共享文件 | `ofsl/schema/*.schema.json`、`ofsl/registry/modules.json`、`ofsl/registry/sdk-targets.json`、Compiler 类型 owner、`scripts/generator/lib/**` 核心、matrix/release 通用 runner |
| 批次 B | v0.2.0 Numeric/Math/Binary 与 v0.3.0 Memory/Buffer/Text/Encoding 可在互斥能力文件中并行开发；共享集成与版本出口严格 `v0.2.0 → v0.3.0` |
| 批次 C | v0.4.0 Value/Collections/JSON 与 v0.5.0 Time/Random 可在 v0.3.0 基线后并行开发；共享集成与版本出口严格 `v0.4.0 → v0.5.0` |
| 批次 D | v0.6.0 Atomic/Synchronization 与 v0.7.0 Task/Thread 因 resource/wait/callback 依赖整体串行；每个版本内部互斥 lane 可并行 |
| 批次 E | v0.8.0 全 API 验收、v0.9.0 模块迁移/门禁、v1.0.0 release 严格串行；各版本内部构建、target、模块或证据 lane 可并行，GO 只有一个 owner |
| fail-closed | 任一能力需要修改共享 Schema/Compiler/Generator/matrix/release 核心时停止其并行 lane，由 Integrator 串行归因；不得在版本分支复制 runner、registry、resource table 或 carrier |

主要冲突文件为 `ofsl/registry/modules.json`、`ofsl/schema/idl.v1.schema.json`、`ofsl/schema/ir.v1.schema.json`、`scripts/compiler/lib/resolve-types.mjs`、`scripts/compiler/lib/verify-ir.mjs`、`scripts/generator/lib/logical-type-model.mjs`、`scripts/generator/lib/emit-context*.mjs`、`ofsl/registry/sdk-targets.json`、`tests/framework/**` 与 release module profile。批次 A 必须先提供稳定扩展点和 ownership 清单，禁止后续两个能力分支重复改相同核心。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### featurePlanGovernance [feature/plan-governance]

- [x] RFC-0013 accepted；Plan 0023 已逐项 migrate/retain/cancel，架构与字段级 SPEC 已同步。该项不单独解锁 v0.2。

### featureTypeSsot [feature/type-ssot]

- [x] RED 已证明 primitive 闭集可漂移；Compiler 成为唯一 descriptor owner，Schema 与 Generator 由机械投影和 closure test 消除第二闭集。Compiler、Schema、VerifyIR 门禁通过。

### featureContractComposition [feature/contract-composition]

- [x] 现有 registry/Schema/loader 已登记 reserved `foundation` 与 `ofstd` 显式组合；capability 只来自 Foundation IDL，无重复列表或 product version；非法 unit fail-fast。

### featureFoundationIntake [feature/foundation-intake]

- [x] 既有 alloc/free/status/random 保持单一 Runtime 实现；alloc 在收窄前拒绝超 `size_t`；Native x86 与 WASM 通过且无 `_malloc`/`_free` 导出。

### featureAbiCapability [feature/abi-capability]

- [x] Foundation descriptor/Generator 已产出版本和 capability 类型、常量及查询函数；全局符号和编号具备 Schema、VerifyIR、baseline 与 add-only 门禁。

### featureGeneratorSdkExtension [feature/generator-sdk-extension]

- [x] 既有 target registry/emit 循环生成六语言门面；IDL→C/WASM/六 SDK/capability closure 通过，`OFSLError` 统一为 `module/code/name/message`。

### featureFoundationConformance [feature/foundation-conformance]

- [x] 单一 10 向量 corpus 已由六条真实 lane 消费；tier-1 五条与 tier-2 PHP 全通过，随机只验证长度、错误与可用性。

### featureFoundationDelivery [feature/foundation-delivery]

- [x] Foundation 已接入 Native/WASM、pack、baseline 与 release profile；同包交付 Windows/Linux N-API 与 WASM，tgz 仅含 Foundation 闭包；fresh consumer 双路径通过。

### featureDocsCloseout [feature/docs-closeout]

- [x] fresh findings-first 审计确认无 P0/P1；实现候选在干净提交后执行 release gate，再写最终 acceptanceRecords、开发索引与 currentStatus。完成前 v0.2 仍锁定。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物/出口 |
|---|---|---|---|
| A0 | 架构、命名、依赖和 RFC 前置接受 | 实施第 1 阶段 | 无 SSOT 冲突的字段级规则；否则 blocked |
| A1 | 类型 owner 与 manifest/Generator 扩展骨架冻结 | 实施第 2 阶段 | 后续能力仅增量注册的共享基线 |
| A2 | 现有 Foundation intake 与 ABI/capability | 实施第 3 阶段 | 同符号单实现、alloc 截断修复、新查询面 |
| A3 | 六 target、Native/WASM、matrix、包和离线消费 | 实施第 4 阶段 | v0.1.0 分层证据包 |
| A4 | 文档与 add-only baseline 收口 | 实施第 5 阶段 | v0.1.0 accepted，解锁批次 B |

版本出口必须同时满足：所有 feature 完成；repo-wide OFSL release SemVer 与 `check-version-sync` 对 OFSTD 交付范围一致，`modules.json` 不维护第二产品版本；focused tests、Native/WASM、tier-1 matrix、ABI/export、pack 和 fresh/offline consumer 均有当前 checkout 证据；无未处理 P0/P1 审计发现。否则不得开始 v0.2.0/v0.3.0 集成。

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 触发证据 | 缓解/回退 |
|---|---|---|
| 架构草案仍用旧 `ofstd_*`/`OFSTD_*` 前缀 | SPEC/草案/生成 snapshot 冲突 | 停止代码，先由维护者收敛为 `ofsn_*`/`ofsn_*_t`/`OFSN_*` |
| “类型收敛”演变为第二 registry | 两份可编辑类型闭集或 Generator 解析 DSL | 删除平行表，回到 Compiler owner + IDL 消费；无法做到则 RFC |
| Runtime/OFSTD 环依赖 | Core/Context 相互 include/link | 拆出 Foundation leaf；构建图 gate 必须拒绝反向边 |
| 接收现有函数时复制实现 | 出现 wrapper、别名或第二 RNG/allocator | 只生成声明/门面并链接现有符号；symbol/source ownership test fail-fast |
| v0.1 与现有 OFSL `0.1.0` 版本混淆 | package/release 工具无法区分产品 | 由现有 module/package metadata owner显式记录 OFSTD scope；禁止私建版本文件 |
| 并行分支修改共享核心 | v0.2/v0.3 同时改 schema/emit/runner | 仅 Integrator 串行合并；能力分支退回 registration patch |
| 文档通过被误报为 runtime 完成 | 只有 diagnose/audit，无 build/matrix | 受 claim ceiling 限制，acceptanceRecords 分层记录 |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### ssotAndAbiPolicies [SSOT 与 ABI 规则]

- policy/current-ssot-first: 实施 MUST 先消除现有 Architecture/SPEC 与 live C ABI 的冲突，禁止按本计划直接覆盖用户 dirty 文档或把计划当 SSOT; bind=feature/plan-governance,feature/docs-closeout
- policy/single-type-owner: primitive/value 类型闭集 MUST 只有一个 Compiler owner，Schema/IR/IDL/Generator/test 只能机械消费或闭合校验，不得新增平行 registry; bind=feature/type-ssot
- policy/explicit-contract-composition: OFSTD SDK MUST 由现有 manifest 显式、有序组合独立契约单元，每单元一 DSL/IR/IDL，禁止 glob、partial merge 与跨单元句柄; bind=feature/contract-composition

### unitAndRuntimePolicies [单元与 Runtime 规则]

- policy/unit-id-prefix-owner: reserved foundation 以既有 `ofsn_<method>` 为唯一例外；其它 unit id MUST 与 IDL module id、文件路径和 `ofsn_<unit>_*` prefix 同源，禁止 `ofstd_<unit>` id、可编辑 prefix 和省略 service context; bind=feature/contract-composition,feature/generator-sdk-extension
- policy/cross-unit-copy-only: contract units 之间 MUST 只传固定宽度标量、pointer+length 或两阶段 Canonical JSON；service/resource/callback handle 不得跨 unit，内部 Core helper 可复用但 ABI ownership 不得复用; bind=feature/type-ssot,feature/generator-sdk-extension,feature/foundation-conformance
- policy/repo-release-version-ssot: OFSTD v0.1.0–v1.0.0 MUST 使用现有 OFSL repo-wide package release semver 并由 version-sync 机械同步，manifest/模板不得维护第二 product version; bind=feature/contract-composition,feature/abi-capability,feature/docs-closeout
- policy/existing-foundation-single-implementation: 五个既有 `ofsn_*` 入口 MUST 保持原符号与单一 Runtime Foundation/PAL 实现，不得 wrapper、别名或重写; bind=feature/foundation-intake,feature/generator-sdk-extension
- policy/alloc-size-guard: `ofsn_alloc` MUST 在收窄前拒绝 `size > SIZE_MAX` 并返回 `nullptr`，`size==0` 与 `ofsn_free(nullptr)` 行为保持不变; bind=feature/foundation-intake
- policy/abi-naming-only-add: 函数/类型/常量 MUST 分别使用 `ofsn_*`/`ofsn_*_t`/`OFSN_*`，已发布符号、编号、布局与语义 only-add; bind=feature/abi-capability,feature/foundation-delivery
- policy/capability-fail-closed: 未知 capability 为 INVALID_ARG，已知不可用通过显式 supported bit 表达，版本不兼容 MUST fail-closed，禁止猜测或静默降级; bind=feature/abi-capability,feature/foundation-conformance
- policy/runtime-layer-no-cycle: Foundation leaf、OFSTD 与 Runtime Context MUST 按本文分层，构建/include 图不得出现 OFSTD Core 与 Context 的循环依赖; bind=feature/foundation-intake,feature/foundation-delivery
- policy/sdk-zero-semantics: 生成 SDK 只做类型、安全生命周期和错误包装，alloc/status/random/capability 语义必须来自同一 C ABI/Core; bind=feature/generator-sdk-extension,feature/foundation-conformance

### ownershipAndEvidencePolicies [所有权与证据规则]

- policy/batch-a-serial-owner: v0.1.0 共享 schema/registry/Compiler/Generator/matrix 核心只能由 Foundation Integrator 串行修改，验收前不得解锁批次 B; bind=feature/type-ssot,feature/contract-composition,feature/generator-sdk-extension,feature/docs-closeout
- policy/batch-extension-single-owner: 后续能力分支只提交自身 contract/Core/template/test 与 add-only registration；若出现未覆盖 Schema/lowering，MUST 停止并由 Foundation Integrator 串行扩展、验收后再恢复，禁止复制核心循环; bind=feature/generator-sdk-extension,feature/docs-closeout
- policy/layered-evidence-ceiling: 文档、生成、Core/C API、Native、WASM、matrix、ABI、包、离线消费和 release 证据 MUST 分开，缺少任一 lane 不得声明 v0.1.0 完成; bind=feature/foundation-conformance,feature/foundation-delivery,feature/docs-closeout

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### governanceAndFoundationFeatures [治理与 Foundation]

- feature/plan-governance: done: Plan 0023 已逐项 migrate/retain/cancel，RFC-0013 已获维护者批准并 accepted，字段级 Architecture/SPEC 已同步且经独立复核无 P0/P1；仅解锁 Plan 0024 RED，v0.2 未解锁; type=doc; files=docs/rfc/RFC-0013-ofstd-foundation-abi-and-runtime-boundary.md,docs/architecture/OFSTD-Architecture.md,docs/architecture/OFSL-Architecture.md,docs/architecture/OFSL-Core.md,docs/architecture/SPEC-DSL.md,docs/architecture/SPEC-IDL-IR.md,docs/architecture/spec-idl-ir/types.md,docs/architecture/SPEC-CAPI.md,docs/architecture/SPEC-Compiler.md,docs/architecture/spec-compiler/generator-contracts.md,docs/architecture/SPEC-SDK.md,docs/architecture/SPEC-Runtime-PAL.md,docs/architecture/SPEC-Repo.md,docs/architecture/META-Acceptance.md,docs/architecture/META-Governance-Release.md,docs/_tooling/plan/0023-boundary-semantics-support-foundation-plan.md; tests=docs/_tooling/plan/0024-ofstd-v0-1-0-foundation-ssot-plan.md
- feature/type-ssot: done: 在 Compiler 现有类型体系内建立唯一 primitive/value descriptor owner 与跨层闭合门禁; type=code; files=scripts/compiler/lib/type-registry.mjs,scripts/compiler/lib/resolve-types.mjs,scripts/compiler/lib/verify-ir.mjs,ofsl/schema/ir.v1.schema.json,ofsl/schema/idl.v1.schema.json,scripts/generator/lib/logical-type-model.mjs; tests=tests/compiler/typeRegistry.test.mjs,tests/compiler/compileDsl.test.mjs
- feature/contract-composition: done: reserved Foundation 与 OFSTD 显式组合已闭合，capability 仅由 Foundation IDL 派生且非法 unit fail-fast; type=config; files=ofsl/registry/modules.json,ofsl/schema/modules.v1.schema.json,ofsl/dsl/modules/foundation/foundation.ofsl.ts,ofsl/ir/foundation/foundation.ir.json,ofsl/idl/foundation/foundation.json; tests=tests/executable-contracts/checkOfstdManifest.mjs
- feature/foundation-intake: done: 接收既有 alloc/free/status/random 单实现并修复 uint64 到 size_t 截断; type=code; files=cpp/runtime/ofsn_alloc.h,cpp/runtime/ofsn_random.h,cpp/runtime/ofsn_status.h,cpp/runtime/ofsn_runtime.cpp; tests=tests/ofstd/check-foundation-runtime.mjs,tests/ofstd/native/foundation_main.cpp

### abiAndGenerationFeatures [ABI 与生成]

- feature/abi-capability: done: Foundation descriptor 与 Generator 已产出版本/capability 类型、常量和查询函数，全局符号与编号具备兼容性门禁; type=code; files=cpp/runtime/ofsn_abi.h,cpp/runtime/ofsn_runtime.cpp,generator/templates/foundation; tests=tests/ofstd/check-abi-capability.mjs,tests/executable-contracts/checkOfstdFoundationArtifacts.mjs,tests/executable-contracts/checkOfstdFoundationProjection.mjs
- feature/generator-sdk-extension: done: 在既有 registry/emit 循环上建立 identity/context/copy carrier/多单元门面与 descriptor/template 扩展骨架; type=code; files=ofsl/registry/sdk-targets.json,scripts/generator/lib,generator/templates/foundation; tests=tests/executable-contracts/checkOfstdFoundationArtifacts.mjs,tests/executable-contracts/checkGeneratorArtifacts.mjs

### acceptanceAndCloseoutFeatures [验收与收口]

- feature/foundation-conformance: done: 用共享正负向向量闭合 Foundation 的 C API、Native/WASM 和六 target 行为; type=code; files=tests/modules/ofstd/matrix.manifest.json,tests/modules/ofstd/vectors/foundation.json,tests/modules/ofstd/check-matrix.mjs; tests=tests/modules/ofstd/check-matrix.mjs
- feature/foundation-delivery: done: 参数化构建、ABI/export baseline、pack 与 fresh/offline consumer 支持 OFSTD v0.1.0; type=config; files=CMakeLists.txt,cmake/ofsl-module.cmake,scripts/release/module-profiles.mjs,scripts/sdk,tests/build/check-independent-install.mjs; tests=tests/build/check-independent-install.mjs,tests/release/releaseBaselineSelection.test.mjs
- feature/docs-closeout: done: 记录分层验收证据、版本出口和后续批次解锁状态; type=doc; files=docs/_tooling/plan/0024-ofstd-v0-1-0-foundation-ssot-plan.md,docs/development/README.md; tests=docs/_tooling/plan/0024-ofstd-v0-1-0-foundation-ssot-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/version-acceptance: pass: Foundation release gate 全链通过并绑定 45ec327d；fresh 仅证明预编译 N-API 与 WASM; tests=docs/_tooling/plan/0024-ofstd-v0-1-0-foundation-ssot-plan.md,tests/build/check-independent-install.mjs,tests/release/releaseBaselineSelection.test.mjs; covers=policy/repo-release-version-ssot,policy/existing-foundation-single-implementation,policy/alloc-size-guard,policy/abi-naming-only-add,policy/capability-fail-closed,policy/sdk-zero-semantics,policy/runtime-layer-no-cycle,policy/batch-a-serial-owner,policy/batch-extension-single-owner,policy/layered-evidence-ceiling; reviewed=Codex-main-and-independent-auditor; datetime=2026-08-13T14:11:00+08:00
- test/plan-detail-audit: pass: Foundation focused 证据通过; tests=tests/ofstd/check-abi-capability.mjs,tests/compiler/typeRegistry.test.mjs,tests/compiler/compileDsl.test.mjs,tests/ofstd/check-foundation-runtime.mjs,tests/ofstd/native/foundation_main.cpp,tests/executable-contracts/checkOfstdFoundationArtifacts.mjs,tests/executable-contracts/checkGeneratorArtifacts.mjs,tests/executable-contracts/checkOfstdFoundationProjection.mjs,tests/modules/ofstd/check-matrix.mjs; covers=policy/current-ssot-first,policy/existing-foundation-single-implementation,policy/alloc-size-guard,policy/abi-naming-only-add,policy/capability-fail-closed,policy/sdk-zero-semantics,policy/layered-evidence-ceiling; reviewed=Codex-main-and-independent-auditor; datetime=2026-08-13T13:31:00+08:00
- test/a0-ssot-independent-audit: pass: A0 文档与独立审计通过，无 P0/P1; covers=policy/current-ssot-first,policy/batch-a-serial-owner,policy/layered-evidence-ceiling; reviewed=Codex-main-and-independent-auditor; datetime=2026-08-13T09:28:05+08:00
- test/a0-maintainer-approval: pass: owner 批准 RFC-0013 与 Plan 0024 实施; covers=policy/current-ssot-first,policy/batch-a-serial-owner; reviewed=owner; datetime=2026-08-13T09:00:05+08:00
- test/a0-governance-live-audit: blocked: 历史批准前阻塞; covers=policy/current-ssot-first; reviewed=Codex-main; datetime=2026-08-13T03:09:45+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

completed；Plan 0024 的治理、Foundation SSOT、C ABI/Runtime、Native/WASM、六 SDK、48 路矩阵、baseline、pack、fresh consumer 与 release gate 已闭环；批次 B 解锁，但仍按 Plan 0025→0026 的版本顺序集成验收。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

进入 Plan 0025 v0.2.0 Numeric/Math/Binary；不得提前集成 v0.3 或迁移普通 OFSL 模块。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Plan 0024 已由 `93fdd237` 实现、`45ec327d` 修复 release 输入快照；Foundation release gate 对 `0.1.0` add-only baseline、48 路真实矩阵、pack/fresh consumer 及 commit binding 全部通过。独立 findings-first 审计关闭全部 P0/P1。P2 claim ceiling 保留：fresh install 证明预编译 Windows N-API 与 WASM 门面，不证明 tgz 内 C++ 源码重编译。结论：允许进入 v0.2.0，不允许跳到 v0.3 集成或 v0.9 模块迁移。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.6 | 2026-08-13 | Plan 0024 全部验收与 release commit binding 通过，正式解锁 v0.2.0。
- 1.5 | 2026-08-13 | Foundation 实现、48 路矩阵、包闭包与独立审计完成；等待干净提交后的 release gate 和文档 closeout。
- 1.4 | 2026-08-13 | A0 字段级 SSOT 与独立审计闭环，Plan 0024 进入 RED；v0.2 仍由版本验收门禁阻塞。
- 1.3 | 2026-08-13 | 记录维护者真实批准与 RFC-0013 accepted；只解锁字段级 SSOT 同步，Foundation 代码和 v0.2 仍受门禁阻塞。
- 1.2 | 2026-08-13 | 记录 Plan 0023 去重与 RFC-0013 proposed 阻塞，修正 `modules.json` 第二产品版本矛盾，并绑定 live Foundation 链路缺口。
- 1.1 | 2026-08-12 | 按独立审计补 unit identity/context、跨 unit copy carrier、repo-wide 版本 SSOT、完整 lowering 扩展点、五批次总调度及 Plan 0023 逐项归属。
- 1.0 | 2026-08-12 | 细化 v0.1.0 Foundation/SSOT、公共候选面、批次 A 所有权、验收、回退和版本出口。
- 0.1 | 2026-08-12 | 通过 AIAudit `doc create --template PlanV1 --apply --json` 创建受管 draft 骨架。
