---
id: ofsl-rfc-0017-ofstd-v0-5-time-random-clock-provider
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: accepted
module: ofstd
version: "1.3"
datetime: "2026-08-15T13:25:37+08:00"
rfc: "0017"
title: ofstd-v0-5-time-random-clock-provider
created: "2026-08-15"
owners: owner
approvers: owner
triggers: new_module,runtime_pal_public_surface
related_prs: none
supersedes: none
superseded_by: none
---

# title [OFSTD v0.5 Time、Random 与 Clock Provider]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `decision` | 决策与关联矩阵 |
| `alternatives` | 备选方案 |
| `consequences` | 影响评估 |
| `structuredRules` | 可执行约束 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSTD v0.5.0 Time 与 Random 实施计划](../_tooling/plan/0028-ofstd-v0-5-0-time-random-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

批准 `time` 与 `deterministic_random` 两个普通契约单元、OFSL-owned Clock PAL seam、明确 clock domain 的时间值和固定版本非加密 PRNG，同时继续复用现有 `ofsn_random_bytes`、唯一 Foundation capability 真源、RFC-0015 registry/envelope 与既有 Generator 链。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Plan 0024–0027 已依次关闭 v0.1–v0.4。Foundation 已接管 `ofsn_random_bytes` 与 `OFSN_CAPABILITY_RANDOM`，Runtime/PAL SPEC 只预留 `pal_clock_*`，尚无可实施的 wall/monotonic provider、clock domain、可复现 PRNG 或六 SDK 契约。Plan 0028 的候选 `ofsn_deterministic_random_t` 同时承担 service context 与 resource 会产生 C 类型冲突，单个 64-bit domain token 也不足以支撑严格的跨 WASM 实例负例，因此必须先形成 accepted RFC 才能写 protected Runtime/PAL 与新 unit 代码。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

面向 DSL/IR/IDL、Foundation registry、Runtime/PAL、C ABI/Core、Native/WASM、六 SDK、资源生命周期、sanitizer 与 release gate 维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

只覆盖 Duration、Instant、Clock、既有 SecureRandom 门面和显式 seed 的 `MT19937_64_V1` engine。不提供 calendar/date/timezone/locale、timer/scheduler/sleep、distribution、shuffle、UUID、全局 seed、自动播种或 crypto 随机替代；不新增 `ofstd_*`、第二 registry/Core/allocator/CSPRNG、消费者自带 Provider、全局错误码、跨 unit resource 或普通模块迁移。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

核心结论：add-only 准入 `time` 与 `deterministic_random` 两个普通 unit；Clock 宿主读数只经 OFSL-owned `pal_clock_*` seam 进入唯一 Time Core，SecureRandom 继续只用 `ofsn_random_bytes`，PRNG resource 改名为 `Engine` 并继承 RFC-0015 生命周期，所有 public ABI 继续由 DSL→IR→IDL→Generator 机械生成。

`time` unit 的 context 为 `ofsn_time_t`。Duration 展开为 signed seconds 与 canonical nanoseconds；Instant 展开为 clock kind、seconds、nanoseconds和两个uint64 domain字段。wall使用Unix epoch与全零domain，monotonic使用所属context的非零128-bit domain。SDK只可机械封装immutable value。

`deterministic_random` unit 的 context 为 `ofsn_deterministic_random_t`，resource `Engine` 生成 `ofsn_deterministic_random_engine_t`。create为independent且无dependencies；v0.5固定显式uint64 seed、`MT19937_64_V1`与little-endian fill，禁止clone、自动播种、distribution和crypto消费。

Clock宿主读数只经内部C-compatible `pal_clock_*` seam进入Time Core；它不是SDK C ABI，不允许消费者注册或运行中替换。monotonic缺失返回`OFSN_ERR_NOT_SUPPORTED`，不得回退wall。测试构建可链接fake provider，release产物必须阻断测试seam。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 两普通 unit + OFSL-owned Clock PAL seam + 既有 CSPRNG | 是 | 单一链路、宿主差异隔离、可做 fake/real 双轨和六 SDK | 增加两个 unit 与 PAL seam | 唯一满足 Provider、可复现 PRNG 和 no-second-source 的方案 |
| 在 Time Core 直接调用各 OS clock | 否 | 初始代码少 | 平台分叉 Core、fake seam困难、错误漂移 | 违反 H5/P4 与 Provider 边界 |
| 让消费者注册 Clock adapter | 否 | 宿主可定制 | 新 Provider 注册机制、生命周期和安全面 | 违反 OFSL-owned Provider 契约 |
| 用 wall 模拟 monotonic | 否 | 所有宿主看似可用 | wall 可跳变，破坏 duration/cache/timeout | 必须 NOT_SUPPORTED 而非伪造能力 |
| PRNG 复用 `ofsn_random_bytes` 或自动播种 | 否 | API 简单 | 不可复现或误导为安全随机 | SecureRandom 与 deterministic 必须分层 |
| `ofsn_deterministic_random_t` 同时作 context/resource | 否 | 名称较短 | C 类型与 owner 模型冲突 | resource 固定为 Engine handle |
| 单个 uint64 monotonic token | 否 | ABI 字段少 | 跨实例碰撞边界过弱 | 使用 128-bit domain id 与 SDK owner identity |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### providerAndDomainBoundary [Provider、domain 与兼容边界]

每个time context的monotonic domain由现有`ofsn_random_bytes`生成两个uint64且不得全零；失败时monotonic fail-closed，不得用地址、wall time或常量替代。C ABI要求输入domain与当前context一致；typed SDK还保留隐藏owner identity并在进入C前拒绝跨实例值。Provider只输出raw读数、实际resolution和availability，不执行normalization、domain compare、Duration算术或PRNG。

Foundation capability沿唯一DSL采用`TIME=5`与`DETERMINISTIC_RANDOM=6`，原`RANDOM=4`不变；它们只表示编译产物含对应契约，不冒充宿主clock可用性。wall/monotonic运行时支持位只由`ofsn_time_clock_get_info`按kind报告。新unit、函数、enum、header和export全部add-only；0.5 baseline相对0.4不得删除、改号、改签名或改义。

### pipelineCorrelation [主链与所有权关联矩阵]

| 维度 | Time/Clock | SecureRandom | Deterministic Random | 禁止 |
|---|---|---|---|---|
| C ABI | `ofsn_time_*`展开标量 | 只复用`ofsn_random_bytes` | `ofsn_deterministic_random_*`与Engine handle | `ofstd_*`、public struct |
| registry | Foundation DSL登记TIME=5；host支持由ClockInfo报告 | 复用RANDOM=4 | 登记DETERMINISTIC_RANDOM=6；算法enum来自unit DSL | 第二capability表、静态位冒充host状态 |
| Core | 一个Time Core负责checked语义/domain | 无新Core | 一个PRNG Core负责state/byte order | 平台或SDK重写 |
| Runtime/PAL | `pal_clock_*`只供raw读数 | 现有CSPRNG不变 | 不调用PAL/熵源 | wall fallback、消费者Provider |
| owner/dependent | time无resource | 不适用 | Engine复用RFC-0015 registry；independent且dependent count不增加 | 第二handle table |
| close/destroy | context dead后SDK不进C | 不适用 | destroy失败保持live；context逆序回收、首错但永久dead | stale/wrong owner调用Core |

### sdkCorrelation [六 SDK 精确标量与所有权矩阵]

| target | int64 public/FFI | uint64 public/FFI | 强制规则 |
|---|---|---|---|
| `cpp_sdk` | `std::int64_t` | `std::uint64_t` | 直接checked固定宽度 |
| `ts` | `bigint`/WASM i64 | `bigint`/WASM i64 bits | 禁`number`，输入按符号范围校验 |
| `node` | `bigint`/N-API int64 | `bigint`/N-API uint64 | 禁Number与有损cast |
| `php` | `Int64`/canonical decimal | `UInt64`/canonical decimal | 禁PHP int承载64位全域，32-bit同样无损 |
| `java` | `long`/`jlong` | `BigInteger`/uint64 bits | uint64 JNI双向bit-preserving，禁double |
| `python` | `int`/`ctypes.c_int64` | `int`/`ctypes.c_uint64` | 进入FFI前做全域range check |

所有target从既有primitive projection派生，不得另建Time/Random mapping。向量必须覆盖`INT64_MIN`、`-1`、`0`、`INT64_MAX`、`2^63`与`UINT64_MAX`；TS/Node typed Instant保留隐藏instance owner，Engine wrappers复用owner token、幂等close与各语言可靠/不可靠finalizer边界。v0.5新函数`thread_safe=false`，Plan0029前串行。

### acceptanceCorrelation [双轨、sanitizer、错误关联矩阵]

| 维度 | 必须证明 | claim ceiling |
|---|---|---|
| Native/WASM | fake+real clock、domain/多实例、CSPRNG边界、同seed byte KAT、address churn | 禁精确wall snapshot与monotonic fallback |
| lifecycle | Engine close重试、wrong/stale owner、owner dead后C调用计数零、可靠/不可靠finalizer | 不声称thread-safe |
| sanitizer | checked极值、normalize、state advance、partial fill、destroy/use | 可用ASAN/UBSAN/LSan必跑；不可用仅记阻塞 |
| capability query | TIME/DETERMINISTIC_RANDOM已编译→`OK + supported=1`；未知id→INVALID_ARG | 不用Foundation静态位表示host clock |
| clock info | 合法kind始终`OK`；不可用→supported=0、resolution=0、version仍为OFSTD版本 | 不把缺provider写成异常 |
| clock call | host不可用→NOT_SUPPORTED；已报告可用后的读取失败→INTERNAL | 禁wall fallback与OS错误泄漏 |
| domain CSPRNG | 生成失败原样保留RESOURCE_EXHAUSTED/INTERNAL且out不提交 | 禁零domain、地址或时间替代 |
| arguments | null→NULL_PTR；溢出/域错/算法错→INVALID_ARG | 不新增全局错误 |
| release | ABI/export、六SDK、offline、add-only baseline与receipt分层 | v0.5不证明v0.6或OFSTD v1 |

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- Time/Clock 的平台差异被限制在一个可替换测试 seam，Core、C ABI 与六 SDK 共享相同规范化和错误语义。
- SecureRandom 与 deterministic engine 名称、capability、状态和向量完全分离，crypto 继续只有一个熵源。
- Engine 直接继承 RFC-0015 的 owner token、close、dead/finalizer 和多实例证据，无需第二资源机制。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- 128-bit domain id 使每个 Instant C ABI 多两个 uint64 标量，六 SDK mapping 与测试矩阵增大。
- 系统 clock 的 epoch、resolution 和失败形态不同，真实时间测试容易 flaky。
- MT19937-64 的 byte packing、partial fill 和 state advance 若未冻结会导致跨语言漂移。
- Engine 是状态资源，Plan 0029 前必须串行使用，不能宣称并发安全。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- 字段级 Time SPEC、Generator focused tests 与六 SDK KAT逐项绑定domain hi/lo和既有primitive projection，覆盖64位边界并禁止JSON、double或public struct替代。
- fake provider负责 exact vector；真实 Native/WASM 只断言区间、单调不回退、resolution 正值与 unavailable fail-closed，不比较精确 wall snapshot。
- PRNG fixture冻结 seed、前 N 个 uint64、不同长度 fill、partial tail和recreate序列，Native/WASM/六SDK必须 byte-for-byte 一致。
- Engine 全部函数标记 `thread_safe=false`，Node/SDK 保留调用方串行边界；只有 Plan 0029 的 lifecycle linearization 通过后才可 add-only 放宽。
- 独立审计必须 findings-first 检查第二 Provider/CSPRNG/registry/Core、crypto 调用边、跨实例 token、错误映射和 claim ceiling。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/two-unit-add-only: v0.5 MUST只加time与deterministic_random unit、TIME=5和DETERMINISTIC_RANDOM=6，禁止ofstd_*或第二registry/Generator; bind=feature/governance-gate,feature/duration-instant,feature/deterministic-prng,feature/generator-sdk
- policy/clock-provider-leaf: Clock MUST只经OFSL-owned pal_clock_*进入唯一Time Core，禁止消费者Provider和monotonic回退wall; bind=feature/clock-provider,feature/conformance
- policy/time-scalar-domain: Duration/Instant MUST用checked标量；wall domain全零，monotonic为所属context非零128-bit id且C ABI/SDK拒绝跨owner; bind=feature/duration-instant,feature/clock-provider,feature/generator-sdk
- policy/clock-capability-split: TIME只表示契约；ClockInfo报告host支持，unsupported→NOT_SUPPORTED、已支持后读取失败→INTERNAL、domain CSPRNG原错且输出不提交; bind=feature/clock-provider,feature/conformance
- policy/sdk-64bit-projection: 六target MUST复用primitive projection并覆盖int64/uint64全域，禁止number/double/PHP int等有损carrier; bind=feature/duration-instant,feature/deterministic-prng,feature/generator-sdk,feature/conformance
- policy/secure-random-reuse: SecureRandom MUST只复用ofsn_random_bytes与RANDOM=4，禁止别名Core、第二熵源、fallback或改crypto链; bind=feature/secure-random-reuse,feature/conformance
- policy/prng-engine-contract: Engine MUST显式seed、固定MT19937_64_V1/little-endian fill、independent create，禁止clone/自动播种/distribution/crypto消费; bind=feature/deterministic-prng,feature/conformance
- policy/engine-rfc0015-lifecycle: Engine MUST复用RFC-0015 registry/envelope、owner token、close/finalizer与永久dead语义且不增加dependent count; bind=feature/deterministic-prng,feature/generator-sdk,feature/conformance
- policy/no-threadsafe-before-0029: Engine create/use/destroy MUST为thread_safe=false且禁止提前实现Plan0029线性化; bind=feature/deterministic-prng,feature/conformance
- policy/evidence-matrix: 双轨、六SDK、KAT、sanitizer、ABI/offline/release evidence MUST分层；v0.5不证明v0.6或OFSTD v1; bind=feature/conformance,feature/version-closeout

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted；维护者已在本对话明确批准 RFC-0017，并允许标记 accepted，现解锁 Plan 0028 的 Clock Runtime/PAL、两个新 unit、Foundation capability 与生成实现。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

先以独立治理提交固化 accepted 状态，再按 Plan 0028 建立公共 RED 并整批实施 protected change。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已核对 v0.4 release、现有 `ofsn_random_bytes`、Foundation capability 1–4、Runtime/PAL 预留与 RFC-0015 生命周期，形成两个 unit、Clock Provider leaf、128-bit domain、Engine resource、六 SDK/双轨/sanitizer/error/ownership 关联矩阵；独立复核确认 P0/P1/P2=0。维护者于 2026-08-15 明确批准并允许标记 accepted；该批准只解锁 Plan 0028 protected 实现，不证明 v0.5.0 功能或验收完成。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-08-15 | 维护者明确批准RFC-0017并允许标记accepted，解锁Plan0028 protected实现。
- 1.2 | 2026-08-15 | 独立复核确认四项finding全部关闭，P0/P1/P2为零，提案达到approval-ready。
- 1.1 | 2026-08-15 | 关闭独立审计的Engine context-state冲突、六target 64位映射、Clock精确签名与host capability/error分类。
- 1.0 | 2026-08-15 | 提出Time/Clock与deterministic_random两unit、OFSL-owned Clock PAL seam、128-bit domain、SecureRandom复用及RFC-0015 Engine生命周期。
