---
id: ofsl-ofstd-v0-5-0-time-random-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: _tooling
version: "0.9"
datetime: "2026-08-15T15:50:57+08:00"
---

# title [OFSTD v0.5.0 Time 与 Random 实施计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围 |
| `implementationPlan` | 实施方案 |
| `timeline` | 里程碑 |
| `risks` | 风险 |
| `structuredRules` | 约束规则 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan 0027](./0027-ofstd-v0-4-0-value-collections-json-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

在 OFSTD v0.3.0 基线后与 v0.4.0 互斥开发 lane 并行准备 Duration、Instant、Clock、安全随机与可复现伪随机，待 v0.4.0 GO 后串行集成 v0.5.0，并固定 Native/WASM capability 与可判定语义。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前 Runtime 已有稳定 C ABI `ofsn_random_bytes`，其语义是由 PAL/宿主熵源支持的密码学安全随机字节；本版本必须直接接收而不是重命名、复制或用可复现 PRNG 替代。OFSL 尚未在本计划中证明公开 Clock/Time Provider、可复现 PRNG、精度/溢出和 Native/WASM 一致契约已存在，因此新增 Runtime/PAL 公共面或 capability 必须先走 RFC，并沿 v0.1.0 已建立的 OFSTD SSOT/Generator 扩展机制 add-only 接入。

本版本与 v0.4.0 同属批次 C。在 v0.1.0–v0.3.0 基础 SSOT 完成后，Time/Random 实现 lane 可与 v0.4.0 Value/Collections/JSON lane 并行，但唯一集成 lane 必须先验收 v0.4.0 再集成验收 v0.5.0。能力归属互斥：本版本不得修改 Value/Collections/Algorithms/Canonical JSON；除复用其稳定值/编码能力外不新增数据结构。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSTD 契约、Runtime/PAL、C API、C++ Core、Generator/SDK、Native/WASM、matrix 与发布维护者。实施者应能区分 wall clock、monotonic clock、安全随机和确定性 PRNG，理解 capability 缺失时的 fail-closed 行为，并据此构造可判定测试。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本计划覆盖 `Duration`、`Instant`、`Clock`、现有 secure random 门面以及显式 seed、固定算法/version 的 deterministic PRNG。本版本不提供 calendar/date/timezone/locale、cron、timer scheduler、event loop、文件时间、进程级全局 seed，也不拥有 sleep/yield（归 v0.7.0 Thread/Task），不把 PRNG 宣称为安全随机，不改变 `crypto` 的熵源路径。

`Instant` 只表达明确 clock domain 的时间点：wall instant 可序列化为 Unix epoch，但可跳变；monotonic instant 只允许同一进程/实例与同一 clock domain 内比较/求差，不可跨重启、跨 WASM 实例或当作 wall time。无法满足这些边界的宿主必须返回 `OFSN_ERR_NOT_SUPPORTED`，不得填零、用 wall 模拟 monotonic 或静默降低精度。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### changeSurface [预计变更面]

| 层级 | 计划目标路径 | 允许变更 | 禁止事项 |
|---|---|---|---|
| 契约/组合 | v0.1.0 的 OFSTD contract unit/manifest 扩展点 | add-only 登记 time/random capability 与公开契约 | 不建独立 Compiler/Generator/Runtime |
| Runtime/PAL | `cpp/runtime/**`、PAL Provider 已批准扩展点 | 复用 `ofsn_random_bytes`；如 RFC 接受则提供 wall/monotonic clock provider | 不在 Core 直接散布 OS API，不建第二套 CSPRNG |
| 单一实现 | `cpp/core/time/**`、`cpp/core/deterministic_random/**` 及共享 OFSTD 内部 primitive | Duration/Instant 纯语义和固定 PRNG 的唯一源实现 | 不按平台分叉算法，不依赖宿主默认随机 distribution |
| 派生边界 | `ofsl/ir/**`、`ofsl/idl/**`、`cpp/c_api/**`、各 SDK/WASM exports | 由现有 Compiler/Generator 生成 | 不手改 IR/IDL/header/dist |
| 测试 | `tests/ofstd/**`、`tests/fixtures/ofstd/**`、`tests/framework/**` | fake clock、known-answer PRNG、Native/WASM/capability/matrix | 不以非确定性 wall 数值快照冒充正确性 |
| 文档/版本 | OFSTD Architecture、Runtime/PAL/CAPI/SDK/META、本文和 v0.1.0 版本 SSOT | 同步真实契约和证据 | 不提前声明 v0.6.0、完整 OFSTD 或 release |

具体 contract unit 和版本文件只采用 v0.1.0 已建立的实际路径；若必须改造 registry 或 Generator 核心循环才能接入，本版本停止并回到架构决策。

### referenceFilter [参考 API 过滤]

| 参考源 | 吸收 | 明确拒绝 |
|---|---|---|
| C++20 STL | `chrono` 的 duration/time_point/steady 分层、固定 random engine 输出 | implementation-defined clock epoch、标准 distribution 的跨库输出假设 |
| 安全 C API | `time.h` 的 epoch 互操作与显式整数边界 | 全局 timezone/locale、`rand/srand`、静态 buffer |
| Java | `java.time` 不可变值、SecureRandom 与可复现 generator 分离 | JVM provider discovery、GC/global default RNG |
| Node.js | `performance`/high-resolution monotonic 与 `crypto.randomBytes` 分离 | event loop/timer API、V8 隐式 number 精度与宿主 fallback |

参考只提供设计比较，OFSL Runtime/PAL、现有 `ofsn_random_bytes`、字段级 SPEC 和共享向量是唯一规范来源。

### typeMatrix [公共类型候选矩阵]

| C ABI 类型 | SDK 类型 | 规范语义 | ABI/所有权 |
|---|---|---|---|
| C ABI 标量组：`int64_t seconds + int32_t nanoseconds` | `Duration` | canonical nanoseconds 范围、signed seconds、checked normalization；不承诺宿主实际纳秒分辨率 | 不是 public struct/typedef；每个函数显式列入 input/out 标量，SDK 才封装值类 |
| C ABI 标量组：`ofsn_time_clock_kind_t + int64_t seconds + int32_t nanoseconds + uint64_t domain_hi + uint64_t domain_lo` | `Instant` | wall 为 Unix epoch 且 domain 固定全零；monotonic 为实例内不回退时间并携带非零 128-bit domain id | 不是 public struct；monotonic 禁止跨实例/序列化，跨 unit 只能复制标量且仍校验 domain 与 typed owner identity |
| `ofsn_time_clock_kind_t` | `ClockKind` | `WALL`、`MONOTONIC` 参数化同一 Clock API | 稳定枚举 |
| 多个标量 out | `ClockInfo` | 输入kind，输出supported、resolution seconds/nanoseconds与version；Foundation TIME只表示契约已编译 | 禁止 `ofsn_clock_info_t` struct-by-value；SDK聚合只读类，host可用性不写第二registry |
| `ofsn_deterministic_random_algorithm_t` | `DeterministicRandomAlgorithm` | 明确固定算法/version；v0.5.0 候选仅 `MT19937_64_V1`，输出与 seed 规则必须有 known-answer vector | 稳定枚举；未来算法 only-add |
| `ofsn_deterministic_random_engine_t` | `DeterministicRandomEngine` | 显式 seed、可复现、非加密的不透明状态资源；unit service context 为 `ofsn_deterministic_random_t` | independent create/destroy；句柄绑定实例；同句柄默认非线程安全 |

`Duration` 的 canonical normalization、最小/最大值、负数、零和舍入必须由字段级 SPEC 固定。`Instant` 比较/求差要求 clock kind 和 instance domain 相容；wall 与 monotonic、不同 monotonic domain 混用返回 `OFSN_ERR_INVALID_ARG`。当前 P13 不允许固定布局复合值穿越 C ABI，因此所有候选签名 MUST 展开上述标量；若坚持 struct-by-value，必须另行 RFC 修改 P13/Schema/Generator/全部 target，本计划默认不走该路线。

### apiMatrix [公共函数候选矩阵]

| 能力 | 候选 `ofsn_*` C ABI | 可判定规则 |
|---|---|---|
| Duration | `ofsn_time_duration_normalize`、`compare`、`add`、`subtract`、`convert` | 第一参数 `ofsn_time_t* ctx`；每个 Duration input/out 都是 seconds+nanoseconds 独立标量；运算/单位转换 checked |
| Instant | `ofsn_time_instant_compare`、`add_duration`、`subtract_duration`、`difference` | 第一参数ctx；每个Instant按kind+seconds+nanoseconds+domainHi+domainLo展开，Duration为两标量；domain不同即invalid |
| Clock | `ofsn_time_clock_get_time(ctx, kind, outSeconds, outNanoseconds, outDomainHi, outDomainLo)`；`ofsn_time_clock_get_info(ctx, kind, outSupported, outResolutionSeconds, outResolutionNanoseconds, outVersion)` | 固定`ctx→kind→out`顺序；wall domain全零，monotonic非零；所有out失败原子提交；禁止复合struct |
| Secure random | 复用 `ofsn_random_bytes` | 不新增别名/包装 Core；长度为零、空指针、熵源失败沿既有 ABI/错误语义 |
| Deterministic PRNG | unit context使用生成的`ofsn_deterministic_random_create/destroy`；资源使用`engine_create(ctx, algorithm, seed, outEngine)`、`engine_destroy/fill_bytes/next_uint64/get_algorithm(ctx, engine, ...)` | context只持Core与RFC-0015唯一registry；每个Engine独立持PRNG payload，create为independent且dependent count不增加；禁止隐式context-state、自动播种和crypto调用 |

SDK MAY 提供 `Clock.wall()`、`Clock.monotonic()`、Duration 单位构造和 typed next helper，但只能做参数校验/机械包装；分布采样、shuffle、UUID、secure token、timer/scheduler 不进入 v0.5.0。

### constantsErrorsCapabilities [常量、错误与 capability]

| 类别 | 候选常量 | 规则 |
|---|---|---|
| clock | `OFSN_TIME_CLOCK_KIND_WALL`、`OFSN_TIME_CLOCK_KIND_MONOTONIC` | stable add-only；不得出现 `realtime`/`steady` 同义第二命名 |
| units/rounding | `OFSN_TIME_UNIT_*`、`OFSN_TIME_ROUNDING_*` | 从唯一 registry 生成；仅参数化 convert |
| deterministic random | `OFSN_DETERMINISTIC_RANDOM_ALGORITHM_MT19937_64_V1`、`OFSN_DETERMINISTIC_RANDOM_NOT_CRYPTOGRAPHIC` | 名称显式版本和非安全属性；不得与 secure random capability 混用 |
| capability | `OFSN_CAPABILITY_TIME=5`、复用`OFSN_CAPABILITY_RANDOM=4`、`OFSN_CAPABILITY_DETERMINISTIC_RANDOM=6` | Foundation只报告契约是否编译；wall/monotonic host支持由ClockInfo按kind报告，未知id仍INVALID_ARG |
| errors | 既有 `NULL_PTR`、`INVALID_ARG`、`NOT_SUPPORTED`、`RESOURCE_EXHAUSTED`、`BUSY`、`INTERNAL` | ClockInfo合法kind返回OK+supported；getTime缺host能力为NOT_SUPPORTED、已宣称可用后的provider失败为INTERNAL；domain CSPRNG失败保留原错误；溢出/域错为INVALID_ARG |

PRNG fixed algorithm/version 是重现性契约，不是安全等级。`crypto`、token、nonce、key、salt、IV 等安全消费者 MUST 只调用 `ofsn_random_bytes`；测试必须扫描/负向证明不存在从 deterministic PRNG 到 crypto 的调用边。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### feature-governance-gate [feature/governance-gate]

- [x] v0.1.0–v0.4.0与增量真源已核对；RFC-0017 accepted、字段级SPEC与公共RED均已落地。

### feature-duration-instant [feature/duration-instant]

- [x] 已以公共RED冻结归一化、checked算术、舍入、domain负例和多标量C ABI，并由唯一生成链形成六SDK值投影。

### feature-clock-provider [feature/clock-provider]

- [x] 已接线唯一wall/monotonic PAL seam，以fake/real provider验证resolution、不可用fail-closed、domain与不回退后完成双轨构建。

### feature-secure-random-reuse [feature/secure-random-reuse]

- [x] 已保持`ofsn_random_bytes`为唯一SecureRandom入口，仅add-only增加TIME/DETERMINISTIC_RANDOM capability。

### feature-deterministic-prng [feature/deterministic-prng]

- [x] 已完成fixed seed/KAT/little-endian/partial advance与independent Engine，复用唯一RFC-0015 registry/envelope并保持thread_safe=false。

### feature-generator-sdk [feature/generator-sdk]

- [x] 已经既有registry/templateGroup生成C ABI、WASM exports与六target；共享direct-status lowering只扩展resource payload支持，无模块特例或第二runner。

### feature-conformance [feature/conformance]

- [x] 已统一运行fake/real clock、PRNG/CSPRNG、Core/C API、Native/WASM、六target、ABI/export、sanitizer与offline；Foundation契约、失败原子性与PRNG byte-for-byte一致性均进入正式receipt。

### feature-version-closeout [feature/version-closeout]

- [x] 批次 C 唯一集成 lane 已在 v0.4.0 后串行完成共享 manifest/registry/version/PAL/Generator baseline、Architecture/SPEC/Plan/进度/日志/proof与v0.5.0 receipt；本出口不宣称OFSTD完整。

### parallelBoundary [批次 C 并行与共享所有权]

| lane | 可并行写入 | 互斥/禁止 |
|---|---|---|
| C5-A Time values | Duration/Instant contract/Core/fake-clock-independent tests | 不写 Value/Collections/JSON、Random、共享 manifest |
| C5-B Clock Provider | 经 RFC 接受的 PAL provider 独立文件和 provider tests | 不改 Core 语义；不在无 RFC 时新增 Runtime/PAL 公共面 |
| C5-C Random | PRNG Core/tests与 SecureRandom wrapper/template 独立文件 | 不修改 `ofsn_random_bytes` 实现真源；不改 crypto |
| C5-D SDK | 已注册模板扩展文件和 target focused tests | 不改 Generator runner/emit 核心 |
| Foundation Integrator（批次 C 唯一） | OFSTD manifest、capability/type registry 条目、共享 Runtime header/CMake/package/version、ABI/export baseline、受管索引 | 与 v0.4.0 共享；必须 v0.4.0 通过后才合 v0.5.0 |

共享文件同一时刻只允许 Foundation Integrator 写入；其它 lane 只交付精确变更需求。后续版本不得重开 v0.1.0 registry/Generator 基础设施，也不得让 v0.5.0 通过同义 helper复制 v0.4.0 Value/JSON 能力。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| C5-G0 | 前置/RFC/RED | 实施批次 1 | v0.4.0 验收、Clock Provider RFC、测试向量 |
| C5-G1 | Time/Clock | 实施批次 2 | Duration/Instant/Clock Core 与 fake/real provider 证据 |
| C5-G2 | Random 分层 | 实施批次 2（并行 lane） | SecureRandom 复用与 fixed PRNG known-answer |
| C5-G3 | 双轨/SDK 验收 | 实施批次 3 | matrix、ABI/export、offline evidence |
| C5-G4 | v0.5.0 出口 | 实施批次 3（唯一集成 lane） | 版本/proof/文档同步；放行批次 D |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解/停止条件 |
|---|---|---|
| PRNG 被误用于 crypto | nonce/key 可预测 | 名称/SDK 文档/扫描门禁明确非安全；crypto 只准 `ofsn_random_bytes` |
| wall/monotonic 混用 | 负 duration、缓存失效 | instant 含 domain；跨域比较/求差 invalid |
| WASM 宿主缺能力时伪造 | 时间/随机安全承诺失真 | ClockInfo显式supported=0，getTime返回NOT_SUPPORTED；禁止填零/fallback |
| 平台分叉 Core | 语义漂移 | Provider 只供读数/熵；归一化/PRNG 单一 Core |
| 时间测试 flaky | CI 不可靠 | fake clock、区间断言、单调不变量；不比较精确 wall snapshot |
| fixed PRNG 演进破坏向量 | 可复现资产失效 | algorithm 名含 version；旧版本永久保留，新增 only-add |
| 批次 C 共享文件冲突 | 重复 registry/Generator | 唯一 Foundation Integrator；v0.4→v0.5 串行验收 |
| Runtime/PAL 公共面实施越界 | 形成第二 Provider 或 Core 旁路 | RFC-0017 已 accepted；feature/clock-provider 保持 pending，必须先完成字段级 SPEC 与公共 RED，且 Core 不直接调用 OS |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### timeAndRandomPolicies [时间与随机规则]

- policy/prerequisite-and-rfc: v0.1.0–v0.4.0 MUST 闭环且 v0.4.0 MUST 先完成集成验收；新增 Clock Runtime/PAL 公共面 MUST 先 RFC，未接受则本版本 blocked; bind=feature/governance-gate,feature/clock-provider
- policy/time-capi-scalars-only: Duration/Instant/ClockInfo 的 C ABI MUST 使用显式多标量 input/out，禁止 fixed-layout struct/union/by-value；SDK MAY 机械封装值类; bind=feature/duration-instant,feature/clock-provider,feature/generator-sdk
- policy/clock-domain-explicit: Instant MUST 以显式 kind/domain token 携带 wall/monotonic domain；不同 domain/实例的 compare/difference MUST 拒绝，monotonic MUST NOT 序列化为 wall 或跨实例传递; bind=feature/duration-instant,feature/clock-provider
- policy/time-checked: Duration/Instant normalization、算术、单位转换和精度 MUST 由字段级 SPEC 固定并 checked，MUST NOT silent wrap 或使用 locale/timezone 默认值; bind=feature/duration-instant
- policy/secure-random-single-source: SecureRandom MUST 复用现有 `ofsn_random_bytes` 与 v0.1.0 `OFSN_CAPABILITY_RANDOM`，MUST NOT 创建别名实现、同义 capability、第二熵源或改变 crypto 调用链; bind=feature/secure-random-reuse,feature/generator-sdk
- policy/prng-non-crypto-versioned: deterministic PRNG MUST 显式 algorithm/version/seed并通过 known-answer；MUST NOT 自动播种、使用宿主 distribution 或被 crypto 消费; bind=feature/deterministic-prng,feature/conformance
- policy/provider-no-core-fork: Native/WASM Provider MAY 只供应宿主 clock/entropy，Time/PRNG 归一化与算法 MUST 在同一 Core；缺 capability MUST fail-closed; bind=feature/clock-provider,feature/secure-random-reuse,feature/conformance
- policy/clock-capability-split: Foundation TIME只表示契约已编译；ClockInfo MUST按kind报告host supported/resolution，getTime缺能力返回NOT_SUPPORTED、已宣称可用后provider失败返回INTERNAL、domain CSPRNG失败保留原错误且输出不提交; bind=feature/clock-provider,feature/conformance
- policy/sdk-64bit-projection: cpp_sdk/ts/node/php/java/python MUST复用既有primitive projection并覆盖int64/uint64全域边界，禁止number/double/PHP int等有损carrier; bind=feature/duration-instant,feature/deterministic-prng,feature/generator-sdk,feature/conformance

### ownershipAndEvidencePolicies [所有权与证据规则]

- policy/batch-c-ownership: v0.5.0 lane MAY 与 v0.4.0 实现并行，但共享 manifest/registry/version/Runtime header/Generator 核心和验收 MUST 由唯一 Foundation Integrator 按 v0.4.0→v0.5.0 串行; bind=feature/governance-gate,feature/generator-sdk,feature/version-closeout
- policy/incremental-extension-only: 本版本 MUST 只增量使用 v0.1.0 registry/template 扩展点，MUST NOT 重写 registry、emit/runner 核心或建立 OFSTD 专用工具链; bind=feature/generator-sdk,feature/version-closeout
- policy/evidence-claim-ceiling: fake/real clock、CSPRNG、PRNG、Native/WASM、SDK matrix、ABI/export、offline 和文档 evidence MUST 分层记录；v0.5.0 通过不证明并发、完整 OFSTD 或 v1.0.0 发布; bind=feature/conformance,feature/version-closeout

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/governance-gate: done: RFC-0017、字段级SPEC与公共RED已闭合; type=doc; files=docs/rfc/RFC-0017-ofstd-v0-5-time-random-clock-provider.md,docs/architecture/spec/ofstd/time-random.md,docs/_tooling/plan/0028-ofstd-v0-5-0-time-random-plan.md; tests=docs/_tooling/plan/0028-ofstd-v0-5-0-time-random-plan.md
- feature/duration-instant: done: time unit、多标量C ABI、checked Duration与domain-aware Instant已实现; type=code; files=ofsl/dsl/modules/time/time.ofsl.ts,ofsl/ir/time/time.ir.json,ofsl/idl/time/time.json,cpp/core/time,cpp/c_api; tests=tests/ofstd/check-time-random-contract.mjs,tests/ofstd/check-time-random-core.mjs
- feature/clock-provider: done: wall/monotonic唯一PAL seam、fake/real provider与fail-closed语义已实现; type=code; files=cpp/runtime,cpp/core/time; tests=tests/ofstd/check-time-random-core.mjs
- feature/secure-random-reuse: done: 现有`ofsn_random_bytes`与RANDOM=4保持唯一入口; type=code; files=cpp/runtime/ofsn_random.h,ofsl/dsl/modules/foundation/foundation.ofsl.ts; tests=tests/runtime,tests/ofstd
- feature/deterministic-prng: done: 显式seed、MT19937_64_V1、little-endian fill与RFC-0015 Engine已实现; type=code; files=ofsl/dsl/modules/deterministic_random,cpp/core/deterministic_random,cpp/c_api; tests=tests/ofstd/check-time-random-core.mjs
- feature/generator-sdk: done: 唯一registry/templateGroup已生成六target、C ABI与WASM exports; type=code; files=scripts/generator/lib,ofsl/registry,packages/ofsl-runtime; tests=tests/generator/directStatusCoreBinding.test.mjs,tests/executable-contracts
- feature/conformance: done: 双轨、六SDK、matrix/package、六模块sanitizer与commit binding通过; type=code; files=tests/ofstd,tests/modules/ofstd,tests/framework,reports/release/0.5.0; tests=reports/release/0.5.0/audit_report.json
- feature/version-closeout: done: v0.5版本、文档/proof与SSOT已关闭，Plan0029解锁; type=doc; files=docs/_tooling/plan/0028-ofstd-v0-5-0-time-random-plan.md,docs/architecture,docs/root,reports/release/0.5.0; tests=reports/release/0.5.0/audit_report.json

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/version-closeout: pass: 0.5相对0.4 add-only，九项release gate通过且独立审计零发现; covers=policy/batch-c-ownership,policy/incremental-extension-only,policy/evidence-claim-ceiling; tests=reports/release/0.5.0/artifact_manifest.json,reports/release/0.5.0/audit_report.json; reviewed=Codex-main+v05_final_audit; datetime=2026-08-15T15:50:57+08:00
- test/formal-matrix-focused: pass: Time24/24、DeterministicRandom正负12/12与既有OFSTD552/552通过; covers=policy/incremental-extension-only,policy/evidence-claim-ceiling; tests=tests/modules/ofstd/check-matrix.mjs,tests/framework/adapters/wasm.mjs; reviewed=Codex-main+v05_final_audit; datetime=2026-08-15T15:02:10+08:00
- test/duration-focused: pass: Duration/Instant focused通过; covers=policy/time-capi-scalars-only,policy/time-checked; tests=tests/ofstd/check-time-random-contract.mjs,tests/ofstd/check-time-random-core.mjs; reviewed=Codex-main; datetime=2026-08-15T14:15:00+08:00
- test/core-focused: pass: Clock与PRNG Core focused通过; covers=policy/clock-capability-split,policy/prng-non-crypto-versioned; tests=tests/ofstd/check-time-random-core.mjs; reviewed=Codex-main; datetime=2026-08-15T14:15:00+08:00
- test/secure-random-focused: pass: 唯一熵源回归通过; covers=policy/secure-random-single-source; tests=tests/runtime,tests/ofstd; reviewed=Codex-main; datetime=2026-08-15T14:15:00+08:00
- test/generator-focused: pass: Generator与契约门禁通过; covers=policy/incremental-extension-only,policy/sdk-64bit-projection; tests=tests/generator/directStatusCoreBinding.test.mjs,tests/executable-contracts; reviewed=Codex-main; datetime=2026-08-15T14:15:00+08:00
- test/implementation-acceptance: pass: 统一生成457项，Core 51/51、双轨、六SDK、sanitizer与ci:tooling通过；release receipt待终审; covers=policy/evidence-claim-ceiling; reviewed=Codex-main; datetime=2026-08-15T14:13:22+08:00
- test/rfc0017-gate: pass: 前序版本已闭环，维护者批准RFC-0017 accepted，独立审计零发现; covers=policy/prerequisite-and-rfc; reviewed=maintainer-and-rfc0017-independent-audit; datetime=2026-08-15T13:25:37+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

completed；Plan0028的Time/Clock、SecureRandom复用、deterministic Engine、唯一生成链、Native/WASM、六SDK、sanitizer、独立审计与release receipt已闭环。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持v0.5 SSOT与receipt不回退；下一版本严格进入Plan0029，普通OFSL模块迁移继续锁定到v0.9。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

v0.5 release gate已相对0.4.0证明add-only，九项门禁全部通过并绑定提交`3f0150ed`；独立终审P0/P1/P2为零。该结论不证明并发、OFSTD v1.0或普通模块迁移完成。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.9 | 2026-08-15 | 正式release gate九项全过并绑定3f0150ed，独立终审零发现，同步Architecture/SPEC/索引/proof并关闭v0.5。
- 0.8 | 2026-08-15 | 同步Time/Random保护实现、双轨、六SDK与sanitizer完成，等待独立审计和release closeout。
- 0.7 | 2026-08-15 | RFC-0017获维护者明确批准并标记accepted；Plan0028由rfc-blocked转为implementation-unlocked。
- 0.6 | 2026-08-15 | 记录RFC-0017独立复核P0/P1/P2为零和approval-ready证据，protected实现仍等待批准。
- 0.5 | 2026-08-15 | 成组关闭独立审计的Engine状态归属、六target 64位投影、Clock签名与host capability/error分类，RFC仍等待批准。
- 0.4 | 2026-08-15 | v0.4前置闭环，提出RFC-0017并修正Engine context/resource命名冲突与128-bit monotonic domain，protected实现等待批准。
- 0.3 | 2026-08-12 | 按独立审计移除固定布局时间 struct，C ABI 改为多标量 input/out，并明确 v0.4/v0.5 并行开发、串行集成。
- 0.2 | 2026-08-12 | 细化 Duration/Instant/Clock、SecureRandom/PRNG 分层、Provider RFC、批次 C 并行边界、API/错误矩阵与版本出口。
- 0.1 | 2026-08-12 | 通过 AIAudit 受管 create 创建最小 PlanV1 骨架。
