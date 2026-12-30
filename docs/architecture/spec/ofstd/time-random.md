---
id: ofsl-architecture-spec-ofstd-time-random
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: active
module: ofstd
version: "1.1"
datetime: "2026-08-15T15:50:57+08:00"
---

# title [SPEC-OFSTD-Time-Random：时间、Clock 与确定性随机契约]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围与边界 |
| `requirements` | 需求定义 |
| `principles` | 字段、算法、Provider、错误与所有权细则 |
| `structuredRules` | 约束规则 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSTD 跨平台标准库架构](../../OFSTD-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

冻结 Plan 0028/RFC-0017 的字段、归一化、Clock Provider、SecureRandom 复用与 deterministic Engine 契约。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

RFC-0017 已 accepted；v0.1-v0.4 与 RFC-0015 生命周期已闭环。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

面向 Compiler/Generator、Time/Random Core、Runtime/PAL、C ABI、Native/WASM 与六 SDK 维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

只覆盖 Duration、Instant、Clock、既有 SecureRandom 门面与 MT19937_64_V1 Engine；不含 calendar、timer、distribution 或第二随机源。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

唯一契约从 `ofsl/dsl/modules/time/time.ofsl.ts` 与 `ofsl/dsl/modules/deterministic_random/deterministic_random.ofsl.ts` 发起；IR/IDL、C ABI、WASM exports 与六 SDK 只能由既有 Compiler/Generator 生成，唯一手填语义层只落在 `cpp/core/time/**`、`cpp/core/deterministic_random/**` 和既有 `cpp/runtime/ofsn_runtime.cpp` PAL 实现。SecureRandom 继续只认 `ofsn_random_bytes`，不新增包装 C ABI、熵源或 crypto 调用边。

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] 冻结 Duration/Instant 的 canonical scalar、checked 运算、单位换算与 domain 规则。
- [x] 冻结 Clock PAL、Foundation capability、host availability 与错误原子性。
- [x] 冻结 SecureRandom 复用和 deterministic Engine KAT、byte packing、state advance 与 RFC-0015 lifecycle。
- [x] 已以公共测试保存旧 checkout 的有效 RED，再实施 DSL、Core、Runtime/PAL 与生成链。
- [x] 统一生成后已完成 Native/WASM、六 SDK、sanitizer 与 ABI/export 验收；offline release receipt 留版本 closeout。

## principles [字段、算法、Provider、错误与所有权细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### duration [Duration canonical 与换算]

`Duration` 的唯一逻辑值是整数纳秒，C ABI 只用 `int64 seconds + int32 nanoseconds` 展开。canonical 形式必须满足 `0 <= nanoseconds < 1_000_000_000`；负值使用 floor seconds，例如 `-1ns = {-1, 999_999_999}`。所有入口先以宽于 64 位的中间值归一化，再检查 canonical seconds 是否落在 int64；溢出返回 `OFSN_ERR_INVALID_ARG` 且所有 out 保持未提交。

| API | 输入 | 输出与规则 |
|---|---|---|
| `durationNormalize` | `inputSeconds,inputNanoseconds` | canonical `seconds,nanoseconds` |
| `durationCompare` | 两组 Duration | `order=-1/0/1` |
| `durationAdd/Subtract` | 两组 Duration | checked canonical Duration |
| `durationConvert` | Duration、`TimeUnit`、`TimeRounding` | checked int64 unit count |

`TimeUnit` 固定为 `SECOND=1`、`MILLISECOND=2`、`MICROSECOND=3`、`NANOSECOND=4`。`TimeRounding` 固定为 `TOWARD_ZERO=1`、`FLOOR=2`、`CEILING=3`、`EXACT=4`：`EXACT` 有余数返回 `INVALID_ARG`；其它模式按数学定义舍入，结果超 int64 同样 `INVALID_ARG`。

### instant [Instant 与 domain]

`ClockKind` 固定为 `WALL=1`、`MONOTONIC=2`。Instant 展开为 `kind + seconds + nanoseconds + domainHi + domainLo`；时间标量沿用 Duration canonical。wall 使用 Unix epoch 且 domain 必须全零，允许跨 context 比较；monotonic domain 必须非零且等于当前 `TimeCore` 的 128-bit domain，任何跨 context、零 domain、kind 混用均返回 `INVALID_ARG`。

| API | 输出 |
|---|---|
| `instantCompare` | 相容 Instant 的 `order=-1/0/1` |
| `instantAddDuration` / `instantSubtractDuration` | 保留 kind/domain 的 checked Instant |
| `instantDifference` | 相容 Instant 的 canonical Duration |

每个 Time context 在首次需要 monotonic domain 时调用既有 `ofsn_random_bytes` 填充 16 字节并按 little-endian 形成 hi/lo；全零时重新获取一次，仍全零返回 `OFSN_ERR_INTERNAL`。`RESOURCE_EXHAUSTED`/`INTERNAL` 原样返回，不得用地址、wall time、常量或零 domain 替代。

### clockProvider [Clock PAL 与公开行为]

内部 seam 固定为 `ofsn_pal_clock_get_info(kind, supported, resolutionSeconds, resolutionNanoseconds)` 与 `ofsn_pal_clock_get_time(kind, seconds, nanoseconds)`；它们只供应 raw 读数、availability 和实际 resolution，不做 normalization、domain、Duration 或 PRNG 语义。默认 Native/WASM 实现位于既有 Runtime，测试链接可用 fake 实现替换；不得暴露消费者注册、运行时替换或 wall fallback。

| 公开调用 | 结果 |
|---|---|
| `clockGetInfo` 合法 kind | 始终 `OK`；不可用或 info seam 失败时 `supported=0`、resolution 为零；`version=OFSN_OFSTD_VERSION` |
| `clockGetTime` 不可用 | `NOT_SUPPORTED` |
| `clockGetTime` 已支持后读取失败 | `INTERNAL`，除 monotonic domain CSPRNG 的既有 `RESOURCE_EXHAUSTED/INTERNAL` |
| wall 成功 | Unix epoch canonical scalar、domain 全零 |
| monotonic 成功 | canonical scalar、当前 context 非零 domain，连续成功读数不得回退 |

Foundation capability `TIME=5` 与 `DETERMINISTIC_RANDOM=6` 只表示契约已编译，`RANDOM=4` 不变；host clock availability 只能由 `clockGetInfo` 报告。所有多 out 只在完整成功后原子提交。

### deterministicRandom [SecureRandom 与 Engine]

SecureRandom 唯一底层入口仍为 `ofsn_random_bytes`；零长度、null、超长和熵源失败沿既有 Foundation ABI，不新增同义 API。`deterministic_random` unit 只提供 resource `Engine`，算法 enum 固定 `MT19937_64_V1=1`，并公开 `NOT_CRYPTOGRAPHIC=1` 常量以阻止安全用途混淆。

`engineCreate(algorithm,seed)` 为 independent resource 且 dependencies 为空；context 与所有资源调用复用 RFC-0015 唯一 registry/envelope、owner token、wrong-owner、stale、destroy retry、逆序 context 回收和 dead 后零 downcall。Engine 不增加 dependent count，不提供 clone/自动 seed/distribution，全部函数保持 `thread_safe=false` 至 Plan 0029。

MT19937-64 使用显式 uint64 seed；`engineNextUint64` 消耗一个完整 word。`engineFillBytes(length)` 按每个 word little-endian 从低字节到高字节输出，零长度不推进状态，末尾不足 8 字节仍消耗整个 word并丢弃未输出高字节。seed 5489 的首个 word 固定为 `14514284786278117030`，所有语言必须与此 KAT byte-for-byte 一致。

### projection [六 SDK 与双轨]

int64/uint64 只复用既有 `primitive-type-projection.mjs`：C++ 为固定宽度整数，TS/Node 为 `bigint`，PHP 为 `Int64/UInt64` canonical decimal，Java 为 `long/BigInteger`，Python 为 checked `int` 与 `ctypes.c_int64/c_uint64`。边界向量必须覆盖 `INT64_MIN/-1/0/INT64_MAX/2^63/UINT64_MAX`；禁止 `number`、double 或 PHP int 承载全域值。Native/WASM 共用 Core，typed Instant 还必须在 C downcall 前拒绝跨实例 owner。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/single-pipeline: 所有公共面 MUST走既有DSL到Generator链且禁止第二Core、registry、allocator或ofstd_*; bind=feature/time-contract,feature/random-contract
- policy/duration-canonical: Duration MUST使用int64 seconds与0到999999999 nanos并以宽中间值checked; bind=feature/time-contract
- policy/instant-domain: wall domain MUST全零，monotonic domain MUST非零且匹配当前owner，跨kind或owner返回INVALID_ARG; bind=feature/time-contract,feature/clock-provider
- policy/clock-fail-closed: Clock MUST经唯一PAL seam，info显式availability且getTime缺能力不得fallback; bind=feature/clock-provider
- policy/output-atomic: 所有多out与domain生成 MUST仅在完整成功后提交; bind=feature/time-contract,feature/clock-provider
- policy/secure-random-reuse: SecureRandom MUST只复用ofsn_random_bytes与RANDOM=4且禁止第二熵源; bind=feature/random-contract
- policy/engine-kat: Engine MUST固定MT19937_64_V1、显式seed、little-endian fill与partial-word推进; bind=feature/random-contract
- policy/engine-lifecycle: Engine MUST复用RFC-0015且independent、零dependent count、thread_safe=false; bind=feature/random-contract
- policy/sdk-64bit: 六target MUST复用既有primitive projection并覆盖int64/uint64全域; bind=feature/time-contract,feature/random-contract

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/time-contract: done: Duration/Instant契约、checked Core、多out C ABI与六target生成已闭合; type=code; files=ofsl/dsl/modules/time/time.ofsl.ts,cpp/core/time; tests=tests/ofstd/check-time-random-contract.mjs,tests/ofstd/check-time-random-core.mjs
- feature/clock-provider: done: 唯一Clock PAL seam、fake/real wall/monotonic与fail-closed语义已实现; type=code; files=cpp/runtime,cpp/core/time; tests=tests/ofstd/check-time-random-core.mjs
- feature/random-contract: done: SecureRandom保持唯一入口，Engine KAT、two-phase状态原子性与RFC-0015生命周期已闭合; type=code; files=ofsl/dsl/modules/deterministic_random/deterministic_random.ofsl.ts,cpp/core/deterministic_random,scripts/generator/lib/emit-context-c-abi-body.mjs; tests=tests/ofstd/check-time-random-core.mjs,tests/generator/directStatusCoreBinding.test.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/version-closeout: pass: 正式0.5 release gate九项全过，含add-only、package、完整matrix、六模块sanitizer与绑定3f0150ed的receipt；独立终审零发现; covers=policy/single-pipeline,policy/clock-fail-closed,policy/output-atomic,policy/engine-kat,policy/engine-lifecycle,policy/sdk-64bit; reviewed=Codex-main+v05_final_audit; datetime=2026-08-15T15:50:57+08:00
- test/formal-matrix-focused: pass: canonical vectors与六SDK adapter覆盖Time分段24/24及DeterministicRandom正负12/12，C++ driver使用生成SDK且WASM从manifest读取sdkSurface; covers=policy/single-pipeline,policy/output-atomic,policy/engine-kat,policy/sdk-64bit; tests=tests/modules/ofstd/check-matrix.mjs,tests/framework/adapters/wasm.mjs; reviewed=Codex-main+v05_final_audit; datetime=2026-08-15T15:02:10+08:00
- test/time-contract-focused: pass: Time契约与Core通过; covers=policy/duration-canonical,policy/instant-domain,policy/output-atomic; tests=tests/ofstd/check-time-random-contract.mjs,tests/ofstd/check-time-random-core.mjs; reviewed=Codex-main; datetime=2026-08-15T14:15:00+08:00
- test/clock-provider-focused: pass: Clock provider通过; covers=policy/clock-fail-closed,policy/instant-domain,policy/output-atomic; tests=tests/ofstd/check-time-random-core.mjs; reviewed=Codex-main; datetime=2026-08-15T14:15:00+08:00
- test/random-contract-focused: pass: PRNG与direct-status通过; covers=policy/secure-random-reuse,policy/engine-kat,policy/engine-lifecycle,policy/sdk-64bit; tests=tests/ofstd/check-time-random-core.mjs,tests/generator/directStatusCoreBinding.test.mjs; reviewed=Codex-main; datetime=2026-08-15T14:15:00+08:00
- test/implementation-acceptance: pass: 公共RED后统一生成457项，Core 51/51、双轨、六SDK、ASAN/UBSAN/LSan与ci:tooling通过；release receipt待独立终审后生成; covers=policy/single-pipeline,policy/duration-canonical,policy/instant-domain,policy/clock-fail-closed,policy/output-atomic,policy/secure-random-reuse,policy/engine-kat,policy/engine-lifecycle,policy/sdk-64bit; reviewed=Codex-main; datetime=2026-08-15T14:13:22+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active/completed

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持Time/Random契约与v0.5 receipt不回退，并作为Plan0029并发语义的前置基线。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

RFC-0017保护实现、双轨、六SDK、六模块sanitizer、add-only与commit-bound release receipt已闭合；独立终审零发现，本SPEC不宣称OFSTD完整。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1 | 2026-08-15 | 同步六SDK stateful KAT、正式release receipt与独立零发现结论，关闭v0.5 Time/Random验收。
- 1.0 | 2026-08-15 | 同步Time/Clock、SecureRandom/Engine、双轨、六SDK与sanitizer实现完成，等待最终release closeout。
- 0.1 | 2026-08-15 | 创建Time/Random字段级规格骨架。
