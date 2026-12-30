---
id: ofsl-ofstd-architecture
protocol: aiep@1.0
template: ArchitectureV1
type: doc.architecture
status: active
module: ofstd
version: "2.3"
datetime: "2026-08-23T08:29:26+08:00"
---

# title [OFSL-OFSTD：跨平台线程安全通用标准库架构与单向依赖规范]
> 要求：用一句话概括本文档描述的架构对象。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

OFSTD 定位为 OFSL“跨平台通用底层 + 开箱即用线程安全 + OFSC 语法支撑底座”（优先级：跨平台 > 易用/线程安全 > 性能 > 扩展），替代各模块直接依赖 STL，严守 H4/P7 不新增第二套 C++ 模板 SDK。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `versionNaming` | 版本与命名 |
| `overview` | 概述 |
| `componentMap` | 组件地图 |
| `dataFlow` | 数据流 |
| `trustBoundary` | 信任边界 |
| `dependencies` | 依赖与关系 |
| `extensionPoints` | 扩展点 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL Architecture](./OFSL-Architecture.md)

## versionNaming [版本与命名]
> 要求：说明本架构文档遵循的版本规约与命名约定。包括版本号格式、命名空间、术语缩写表。

**架构语义版本**：OFSTD V1.0；OFSTD 产品版本复用仓库统一 OFSL SemVer 与 `check-version-sync`，本文档元数据 `version` 只表示受管文档修订，不是第二产品版本真源。

| 空间 | 唯一用途 |
|---|---|
| `OFSTD` | 各语言 SDK 的标准库命名空间或聚合门面；不是 C ABI 前缀 |
| `ofsn_*` | OFSL/OFSTD 唯一稳定 C ABI 函数与类型前缀 |
| `OFSN_*` | OFSL/OFSTD 唯一 C 常量、枚举与错误前缀 |
| `ofsl::ofstd` | OFSTD Core 内部 C++ 命名空间，不承诺公共 C++ ABI |
| `ofsn_<unit>_*` / `ofsn_<unit>_t` | 普通契约单元的函数与不透明类型；reserved `foundation` 按 RFC-0013 接管既有全局符号，不生成 wrapper |

OFSTD 公开 ABI 与 SDK 契约 MUST 采用 add-only 演进；破坏性变更、符号空间调整或新增全局依赖边必须进入 RFC 与 major 版本评审。语言级名称与底层 C ABI 名称可以不同，但必须由同一契约确定性生成。

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

定义 OFSTD 作为 OFSL 跨平台语言级标准库的架构边界：由单一 C++ Core 封装经准入的 STL、PAL 与基础能力，通过唯一 `ofsn_*` C ABI 和 Generator 生成 active C++ / TypeScript SDK。当前 registry 的 active SDK target 只有 `ts` / `cpp_sdk`；C ABI、Native、WASM 是 always-emit 交付面，JavaScript 由 TypeScript 派生；Node/PHP/Java/Python 仅保留 frozen 兼容资产。Plan0032 已 closed 并给出 v0.9 local technical GO；Plan0033 当前 V1.0.0 technical GO=NO-GO；Plan0034 记录 Windows x64 candidate delivery，候选制品不等同正式 release。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

历史 SPEC 曾保留 `ofstd_*` / `OFSTD_*` 第二前缀并提前列出六个数值 helper，但 live checkout 没有对应实现链；RFC-0013 已裁决删除第二 ABI，数值能力归 Plan 0025/v0.2。`0023-boundary-semantics-support-foundation-plan.md` 已按 Plan 0024 逐项 migrate/retain/cancel，不能形成并行实施真源。本文记录目标架构，不把文档接受升级为实现完成。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 架构、Compiler、Generator、Runtime/PAL、C++ Core、SDK、测试与发布维护者，以及准备在其它 OpenFSN 项目中消费 OFSTD SDK 的开发者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 OFSTD 定位升级、12 单元组合（含 `debug`）、Layer 0 共享目标（`ofsl_libunicode` / `ofsl_botan_<profile>` / `ofsl_zlib`）、API 归属重构（`Path`→`uri` / `ZlibStream`→`compression` / CSPRNG→`crypto` / 广播→`execution.Channel`）、单向依赖与能力准入。严禁手写第二套 C++ 模板 SDK；`VIR-023` 优先以精细 `public_subject` + 既有 `closedVerbs` 投影。RFC-0041/0046/0047 已 accepted，具体实施与发布门禁另见对应 Plan。

## componentMap [组件地图]
> 要求：列出架构内所有组件，给出每个组件的职责、输入、输出、依赖关系。可用列表或表格组织。复杂组件可用 ### subId [本地化标题] 拆子节。

### architectureLayers [架构分层]

| 组件 | 职责与输入输出 | 依赖 / 禁止 |
|---|---|---|
| OFSTD 契约与 manifest | 以受限 TS/IDL 描述标准 API、错误、所有权、并发等级和 capability version | 依赖 Compiler schema；禁止实现逻辑 |
| Compiler | 校验 OFSTD 契约与类型闭集，生成 IR/IDL | 不实现 OFSTD 运行语义 |
| Generator / registry | 从同一 IDL 生成 `ofsn_*` C API、C++ SDK、各语言 SDK 与 WASM exports | 普通 unit 机械使用 `ofsn_<unit>_*`；reserved Foundation 只接管批准清单，不生成 `ofsn_foundation_*` wrapper |
| 生成 C++ SDK | 其它 OFSL Core 与外部 C++ 消费者的唯一标准库调用面 | 经 C API 调用 Core；不暴露 STL ABI |
| OFSTD C API | 唯一稳定二进制边界，使用明确类型、状态码和 out 参数 | 禁止宿主动态对象、未注册开放 `value`、模板、异常与裸引用；RFC-0016 仅允许 Collections 契约单元内受闭集判别器约束的 `Value` |
| OFSTD Core | 唯一手写语义实现，封装经准入的 STL/PAL | 不依赖业务模块，不形成平台分叉 Core |
| Runtime Foundation leaf | 既有 alloc/free/status/random 与 ABI/capability 查询的单一实现 | 只依赖 libc/PAL 最小层；禁止依赖 Context、业务模块或生成 SDK |
| Runtime Context/PAL | 权限载体与不可消除的宿主能力 Provider | 可依赖 Foundation leaf；不得反向进入 OFSTD Core 私有实现 |
| Conformance corpus | 统一内部 C++、C API、Native/WASM 与各 SDK 正负向语义 | 文档或 fixture 不能替代真实 lane |

实施期依赖方向固定为 `外部消费者 → 生成 OFSTD SDK → ofsn_* C API → OFSTD Core → Foundation leaf/PAL/STL`；v0.9 迁移后普通模块才进入同一路径。任何反向依赖或旁路实现 MUST fail-fast。


### layer0SharedOssTargets [Layer 0 开源共享静态目标与 API 归属边界（RFC-0041/0047）]

| Layer 0 目标 / 能力域 | 来源、隔离与链接约定 | 消费者 / 归属 |
|---|---|---|
| `ofsl_libunicode` | `libunicode.{c,h}`、`libunicode-table.h`、`PRIVATE cutils.h`；`MIT AND Unicode-3.0` 入根 `THIRD_PARTY_NOTICES`；Layer 0 归 CMake 检查（`check-module-dependency-dag.mjs` 仅扫 `cpp/**`） | L1 `memory`、L2 `regexp` |
| `ofsl_botan_<profile>`（`sha256 ⊂ sha256_bigint ⊂ full`） | 取消全局 `OFSL_BOTAN_PROFILE`；同三元组用单一统一 `<botan/build.h>` + configure 物化 `include/{public,internal}/botan/` + 按 profile 裁剪 `src/lib` `.cpp` 归档（0 amalgamation/0 ODR/常规 0 Python）；因 `ofsl-native-plan.cmake:75` 解包 `$<LINK_ONLY:...>`，`ofsl_runtime` 仅 `PRIVATE` 依赖头 target，最终模块在 `ofsl_runtime` **之后**追加 `$<LINK_ONLY:ofsl_botan_<profile>>` | `numeric`（`sha256_bigint`，`BigInt` 4096-bit 上限）、`crypto`（`full`） |
| `ofsl_zlib` | 纯内存私有静态目标（去 `gz*` I/O）；`cmake/ofsl-zlib.cmake` 设 `C_VISIBILITY_PRESET hidden`/`VISIBILITY_INLINES_HIDDEN ON` 并拒绝 Emscripten `-sUSE_ZLIB`；MIT/zlib 入 `THIRD_PARTY_NOTICES`（过红线 12 三次确认） | L2 `compression`（`base: 24000`，`ZlibStream`/`gzip`/`deflate`，16 MiB 解压硬上限） |
| API 职责归属重构（`v2.12.0` / `v2.14.0`） | `Path`→`uri`（`PosixPath`/`Win32Path`+`file://`）；`ZlibStream`→`compression`（`binary` 留 `crc32`/`adler32`）；CSPRNG→`crypto`（`deterministic_random` 留 `Engine`）；取消 `EventBus`（`EventEmitter`/`Promise`/`Assert` 归 `ofsc_thin_wrapper`，广播入 `execution.Channel`）；`debug`（`23000`）仅留 `Console`（256 LRU `<= 128 B`）/计时；`v2.14.0` 删 `yyjson`（用 `CanonicalJsonValue`）、`math` 复用 `ofsl_apply_math_strict_fp`（`/fp:strict`）、`collections` 并发容器走 `RFC-0043` | `uri`、`binary`、`execution`、`debug`、`compression`、`ofsc_thin_wrapper` |

## dataFlow [数据流]
> 要求：描述数据/控制在组件之间的流动路径、触发条件、关键变换。用文字、列表或顺序步骤代替图示亦可。

1. 维护者只在 OFSTD 契约单元和 manifest 定义公开能力；Compiler 依现有 DSL→IR→IDL 链完成类型与语义校验。
2. Generator 从已验证 IDL 机械生成 `ofsn_*` C API、C++ SDK、目标语言 SDK 和 WASM 导出；普通 unit 从 identity 机械得到 `ofsn_<unit>_*`，reserved Foundation 只能接管 RFC-0013 清单且禁止生成 wrapper。
3. OFSTD Core 实现 C API 所需语义，内部可使用经准入的 STL/PAL；所有异常在 C 边界转为既有 `ofsn_status_t`，buffer 继续使用 `ofsn_alloc` / `ofsn_free`。
4. v0.1–v0.8 的普通 Core 迁移受历史版本门禁约束；Plan0032 已 closed 并记录 v0.9 local technical GO。普通模块是否进入当前交付，仍由各自模块门禁和 Plan0033 V1.0.0 release gate 决定。
5. Native 与 WASM 构建按 capability 需要静态链接 OFSTD 切片；每个 WASM 实例拥有自己的线性内存和 resource，禁止把句柄传给其它实例。
6. 同一 conformance vector 依次验证 OFSTD Core、C API、Native、WASM 和已启用 SDK；确定性能力要求字节级一致，并发/时间/随机等能力只要求文档规定的可观察契约一致。
7. capability 或 ABI 版本不兼容时加载/生成必须 fail-closed，不允许宿主默认值或隐式降级。

## trustBoundary [信任边界]
> 要求：声明信任边界与安全假设：谁信任谁、哪些输入需校验、哪些操作需鉴权、对抗模型与已知威胁。子节可拆出独立威胁类别（如 antiAiBypass、injectionDefense）。

### securityModel [安全模型]

- C API 入参一律视为不可信：校验空指针、长度、整数范围、UTF-8、资源上限、resource 归属和生命周期；C++ 异常不得穿越 ABI。
- OFSTD 是全局可信基础，缺陷会传播到所有模块；每项能力必须有共享负向向量，涉及解析、内存或并发时追加 fuzz、sanitizer 或压力证据。
- 线程安全必须逐类型/函数声明 `pure/immutable`、不同实例、同实例读写、销毁竞态与 callback 重入保证；未声明即非线程安全。禁止用全局 mutex 或给全部容器统一加锁冒充安全。
- 只有 OFSTD Core 可以为 OFSTD 语义直接封装 STL/PAL；能力一旦进入 OFSTD，业务模块不得复制其可观察语义或绕过生成 SDK。
- 公开 ABI 不得出现 STL 类型、C++ template/reference/iterator/exception、host allocator、WASM 裸地址或跨实例句柄。

### claimCeiling [声明上限]

ArchitectureV1 与文档审计只证明边界已记录；只有当前 checkout 的 Core/C API/SDK、Native/WASM、跨语言 matrix、ABI/export、离线消费者和 release gate 分层通过后，才能分别声明实现、交付或发布完成。

## dependencies [依赖与关系]
> 要求：列出本架构所依赖的外部系统、库或上游组件，以及与同级系统的协作关系。每项注明依赖类型（运行时/构建期/数据/协议）。

### dependencyTypes [依赖类型]

| 依赖 | 类型 | 边界 |
|---|---|---|
| C++20 STL | 编译期 / 内部实现 | 只允许 OFSTD Core 为已准入能力直接封装；不得进入公开 ABI |
| OFSL Runtime/PAL | 运行时 | 提供状态码、分配器和宿主 Provider；不得承载第二套 OFSTD 语义 |
| Compiler / Generator / registry | 构建期 | 校验契约并生成全部公开调用面；运行时不依赖工具链 |
| `crypto` / `storage` / `network` 等 | 消费方 | 只能依赖生成 OFSTD C++ SDK；OFSTD 不得反向依赖 |
| 各语言宿主 | 运行时 / FFI | 只通过对应生成 SDK 和受管产物消费 |

### dependencyRules [依赖规则]

- 逻辑依赖为有向无环图：实施与外部消费阶段为 `消费者 → OFSTD → Foundation leaf/PAL/STL`；普通模块依赖只在 v0.9 门禁解锁后加入。
- 物理 multi-wasm 保持实例隔离；OFSTD 代码按需静态链接，不建立跨实例资源总线。
- 新增 OFSTD 对外部库、Runtime/PAL 公共面或模块依赖边 MUST 先 RFC（`v2.14.0` 新增开源库须过 `RFC-0043` 与红线 12）；失败时保持 blocked，不以复制实现绕过。
- Botan 仅以 `ofsl_runtime` `PRIVATE` 依赖头 target + 模块后置 `$<LINK_ONLY:ofsl_botan_<profile>>` 接入，禁止全局 profile 耦合或直接把归档挂入 `ofsl_runtime`。
- 外部消费者必须使用受管包和公开契约，禁止依赖仓库私有源码、`dist` 私有路径或绝对路径 fallback。

## extensionPoints [扩展点]
> 要求：声明哪些位置允许扩展、扩展契约、注册方式与版本兼容策略。说明扩展的允许边界与禁止行为。

### capabilityAdmission [能力准入]

新能力同时满足以下条件才可进入 OFSTD：

1. 具有至少两个真实消费者，或能直接消除跨 ABI、内存、数值、编码、并发安全风险；
2. 能以语言中立契约表达输入、输出、错误、所有权、并发等级和资源上限；
3. C++20/STL 已满足且无跨平台语义差异时优先薄封装，不重新实现算法；
4. Native/WASM 与已启用 SDK 可由同一共享向量验证；
5. 不属于业务编排，也不把宿主 I/O、路径、网络或权限策略塞入标准库。

### capabilityComposition [能力组合]

对外保持一个 OFSTD SDK 门面，内部由 manifest 显式组合契约单元。`sdkCompositions.ofstd` 在 `v2.12.0` 由 11 单元扩至 **12 单元**：`foundation`（7 符号闭集不变）、`numeric`、`math`、`binary`、`memory`、`collections`、`time`、`deterministic_random`、`atomic`、`synchronization`、`execution` 及第 12 单元 `debug`（`base: 23000`、`web=supported`/`requires=[]`、DAG `"core/debug": 1`、STL 配额 `0`，仅留 `Console` 与有界计时）。历史六 SDK receipts 与退役 target 边界以 RFC-0029/Plan0041 为准；新增 API 优先以精细 `public_subject` + 既有 `closedVerbs` + `@ofsl.public_method` 投影（`VIR-023`），新通用动词由当批唯一 Integrator 单次升序合入 `ofsl/registry/v2-public-surface.json`。

### compatibilityRules [兼容规则]

- 新函数、常量、错误映射和 capability 只允许 add-only；删除、改义或换号进入 major + RFC。
- Generator、Runtime 与 SDK 必须绑定从 repo-wide OFSL release SemVer 派生的 OFSTD capability/version；manifest、descriptor、模板与 SDK 不得维护第二产品版本，未知版本 fail-closed。
- 在 OFSTD 覆盖某项可观察语义并完成迁移门禁后，业务模块不得保留同义 STL/PAL 实现。
- 性能优化必须基于 benchmark；V1 不建立绕过 C API 的内部 fast path，真实瓶颈出现后另行决策。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 2.3 (RFC-0041/0046/0047) | 2026-12-09 | 同步 accepted RFC-0041/0046/0047：升级 OFSTD 定位，扩至 12 单元（含 `debug` `23000`），规范 Layer 0 `ofsl_libunicode`/`ofsl_botan_<profile>`（统一 `build.h`+物化头树+后置 `$<LINK_ONLY:...>`）/`ofsl_zlib`，并明确 `Path`→`uri`/`ZlibStream`→`compression`/CSPRNG→`crypto`/广播→`execution.Channel` 归属。
- 2.3 | 2026-08-23 | 同步 RFC-0019 active/frozen target、Plan0032 closed/v0.9 local technical GO、Plan0033 V1.0.0 NO-GO 与 Plan0034 Windows x64 candidate delivery；明确候选制品不等同 release。
- 2.2 | 2026-08-16 | 同步RFC-0019 active TS/C++与冻结四target口径；v0.7六端receipt保持历史有效。
- 2.1 | 2026-08-16 | OFSTD v0.7 clean-HEAD release gate九项全过并绑定a509414d，关闭Execution版本并仅解锁Plan0031。
- 2.0 | 2026-08-15 | OFSTD v0.7 execution实现完成：唯一callback registry/envelope、WorkerProvider、Task/Future/Cancellation/Channel/Thread、双轨与六SDK闭合；release closeout保持pending。
- 1.9 | 2026-08-15 | OFSTD v0.6 Atomic/Synchronization、统一资源生命周期线性化、双轨、六SDK、sanitizer与release receipt闭环，解锁Plan0030。
- 1.8 | 2026-08-15 | 同步v0.5实现完成：Time/Clock、SecureRandom复用、确定性Engine、双轨、六SDK与sanitizer闭合，最终release closeout待独立审计。
- 1.7 | 2026-08-15 | 同步v0.4完成：Collections单元的契约、Core、双轨、六SDK、所有权负例、add-only baseline、独立审计与release receipt闭环，解锁Plan 0028。
- 1.6 | 2026-08-15 | 同步v0.4实现完成：Collections单元已交付Value/集合/算法/Canonical JSON与六SDK runtime，最终release receipt前保持acceptance-pending。
- 1.5 | 2026-08-15 | 同步accepted RFC-0016：仅为Collections封闭Value收窄动态对象禁令，并记录v0.4已解锁但未完成。
- 1.4 | 2026-08-15 | 同步v0.3.0完成：同一composition已交付Memory/Buffer/Text/Encoding、唯一owner registry、双轨、六target、sanitizer、package与add-only baseline；下一版本按Plan 0027治理门禁推进。
- 1.3 | 2026-08-15 | 同步v0.2.0完成：OFSTD composition已交付Numeric/Math/Binary双轨、六target与add-only baseline；下一版本仍按Plan 0026推进。
- 1.2 | 2026-08-13 | 同步 accepted RFC-0013：删除第二 C ABI 前缀，固定 reserved Foundation 接收、Runtime leaf、repo-wide 版本真源和 v0.8→v0.9 迁移门禁。
- 1.1 | 2026-08-13 | 明确 OFSTD 是 OFSL C++ 运行时代码唯一允许使用的底层标准 API，替代模块直接依赖 STL，禁止形成并行 support/SDK 机制。
- 1.0 | 2026-08-09 | 创建 draft ArchitectureV1，固定 OFSTD 语言级标准库定位、专属符号空间、单路径生成架构与安全边界。
