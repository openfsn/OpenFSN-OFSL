---
id: ofsl-rfc-0041-ofstd-thread-safe-stdlib-foundation
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: ofstd
version: "0.7.0"
datetime: "2026-12-09T11:30:00+08:00"
rfc: "0041"
title: ofstd-thread-safe-stdlib-and-syntax-foundation
created: "2026-12-08"
owners: OpenFSN
approvers: OFSL-maintainer
triggers: architecture_boundary_change,dag_layer0_target,ofstd_surface_expansion
related_prs: none
supersedes: none
superseded_by: none
---
# title [OFSTD 线程安全跨平台底层标准库边界修订、Layer 0 开源共享目标与并发容器架构决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

将 `OFSTD` 升级为“跨平台通用底层 + 开箱即用线程安全 + OFSC 语法支撑底座”，确立 `ofsl_libunicode`、统一头与按 profile 裁剪归档的 `ofsl_botan`（`ofsl_runtime` 仅依赖头文件、模块后置 `$<LINK_ONLY:...>`）、API 职责归位、并发容器与 `RFC-0043` 准入的唯一生成主链。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 指向 `OFSTD-Architecture.md` 父级架构文档 |
| `overview` | 决策目的、背景、目标读者与受管范围边界 |
| `decision` | OFSTD 边界升级、`ofsl_libunicode` 与目标超集 profile `ofsl_botan`、API 归属重构及架构门禁 |
| `alternatives` | Layer 0 共享目标与手写模板 SDK 等备选方案对比 |
| `consequences` | 正面影响、负面风险与对应缓解措施 |
| `structuredRules` | 本决策确立的强约束规则 `policy/*` |
| `currentStatus` | 当前阶段、目标与进度摘要 |
| `versionHistory` | 版本修订记录 |
| `featureList` | 受影响的架构文档、DAG 配置、Core 与并发容器清单 |
| `acceptanceRecords` | RFC 提案与验收记录 |
| `references` | 外部参考与内部权威来源链接 |
| `appendix` | Layer 0 目标映射表与 `v2.12.0` / `v2.14.0` 能力边界清单 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSTD 架构](../architecture/OFSTD-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

确立 `OFSTD` 在“TS 版 C++”生态中的线程安全语言级标准库底座地位，消除 L1 `ofstd` 复用开源组件引发的 DAG 反向依赖、Botan 构建图耦合及 ODR 冲突，并统一重构 API 归属与开源库准入边界。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`OFSTD` 当前由 11 单元组合（`v2.12.0` 随 `RFC-0046` 并入仅含 `Console` 与有界计时的第 12 单元 `debug` 扩至 12 单元）。单一全局 `OFSL_BOTAN_PROFILE` 会导致同构建图多目标耦合与 `ofsl_runtime` 传递污染；同时流式压缩、路径、CSPRNG、广播语义需按各层真实职责回归所属单元。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、OFSTD 各单元 Core 开发者、CMake/DAG 维护者、`OFSC` 对接团队与独立只读审计者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本决策覆盖 OFSTD 架构边界修订、Layer 0 `ofsl_libunicode` 与目标超集 `ofsl_botan` 治理、`v2.12.0` API 归属重构、`v2.14.0` 并发容器合同及 `THIRD_PARTY_NOTICES` 门禁。流式压缩归 `RFC-0047`（`compression`）。获 `accepted` 前严禁改写 `docs/architecture/OFSTD-Architecture.md` 与 `SPEC-OFSTD-*.md`。
## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

### ofstdPositioning [1. 定位、主链与 `VIR-023`]

`OFSTD` 定位“跨平台通用底层 + 线程安全 + OFSC 底座”（**跨平台 > 易用/线程安全 > 性能 > 扩展**）。严守 H4/P7 禁手写第二套 C++ 模板 SDK。新增 OFSTD API 优先以精细 `public_subject` + 既有 `closedVerbs` + `@ofsl.public_method` 投影；确需新通用动词由当批唯一 Integrator 单次升序合入 `ofsl/registry/v2-public-surface.json`。

### layer0SharedTargets [2. Botan 零 ODR 解耦与 `ofsl_libunicode`]

- **Botan 统一头与后置 `$<LINK_ONLY:...>`**：取消全局 `OFSL_BOTAN_PROFILE`；同目标三元组采用**单一统一 `<botan/build.h>` + CMake configure 物化合成 `include/{public,internal}/botan/` 头文件树 + 按 `sha256 ⊂ sha256_bigint ⊂ full` 仅裁剪归档 `.cpp`**（消 `ofsl_runtime` 跨 profile 宏 ODR），每产物只链其一。因 `cmake/ofsl-native-plan.cmake:75` 解包 `$<LINK_ONLY:...>`，全图单例 `ofsl_runtime` **仅 `PRIVATE` 依赖 Botan 头文件 target**（不挂归档），由最终模块在 `ofsl_runtime` **之后**按需追加 `$<LINK_ONLY:ofsl_botan_<profile>>`（接 `RFC-0042` 直编 `src/lib`）。
- **`ofsl_libunicode`**：涵盖 `libunicode.{c,h}`、`libunicode-table.h`、`PRIVATE cutils.h`；建 `THIRD_PARTY_NOTICES`，改 `MIT AND Unicode-3.0`；`check-module-dependency-dag.mjs` 仅扫 `cpp/**`，Layer 0 归 CMake 检查。

### surfaceExpansionAndContainers [3. API 归属与 `v2.14.0` 选型]

- **`v2.12.0`**：① `Path` 归 `uri`（`PosixPath`/`Win32Path`+`file://`）；② `ZlibStream` 归 L2 `compression`（`RFC-0047`），`binary` 留 `crc32`/`adler32`；③ 取消 `EventBus`：`EventEmitter`/`Promise`/`Assert` 归 `ofsc_thin_wrapper`，广播入 `execution.Channel`；④ CSPRNG 归 `crypto`，`deterministic_random` 仅 `Engine` 基随机；⑤ `numeric.BigInt` 补二补码/进制/`asIntN`/**4096-bit 上限**；⑥ `debug`（`23000`）仅留 `Console`/计时。
- **`v2.14.0`**：**删 `yyjson`**（基于 `CanonicalJsonValue`）；`lexbor/encoding` 落 `memory.TextCodec`；先测 `CORE-MATH` MSVC `__int128`（备选 `openlibm`/`musl libm`），均**直接复用 `cmake/ofsl-module.cmake:20-38` `ofsl_apply_math_strict_fp`（MSVC `/fp:strict` + `-frounding-math`/`-ffp-contract=off`，禁降 `/fp:precise`）**，`fdlibm` 为 Sun 许可；`collections` 增 `ConcurrentList/Map/Set`（`RFC-0043`+红线 12）。
## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 统一 `build.h`+物化头文件树+`ofsl_runtime` 仅依赖头+后置 `$<LINK_ONLY:ofsl_botan_<profile>>`+`libunicode`+归属重构 | 是 | 零 ODR/构建图耦合，绕开 `ofsl-native-plan.cmake:75` 传递解包，`Path`/`ZlibStream`/CSPRNG/广播各归其位 | 需物化统一头树与 3 个裁剪归档 target | 唯一兼顾零 ODR、P12、DAG 无环与职责单一 |
| 全局 `OFSL_BOTAN_PROFILE` 或 `ofsl_runtime` 直挂 `$<LINK_ONLY:...>` | 否 | 少写链接顺序 | 同图多目标耦合，且 `ofsl-native-plan.cmake:75` 解包穿透致 ODR/多归档污染 | 违反 P12 / §3.8 与零 ODR 约束 |
| 独立 `EventBus`、混入 `Path`/CSPRNG/`ZlibStream` 或留 `yyjson` | 否 | 少跨模块协调 | 与现有能力重复且违背 `OFSTD-Architecture.md:151` | 破坏标准化分层 |
| 手写第二套 C++20 模板并发容器 SDK 或 `math` 降级 `/fp:precise` | 否 | 近 STL 或省标志 | 破坏 H4/P7/P5 且破坏 IEEE-754 严格舍入语义 | 禁绕过主链与擅改 `ofsl_apply_math_strict_fp` |
## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

1. 单一统一 `<botan/build.h>` + 物化 `include/{public,internal}/botan/` + `ofsl_runtime` 仅 `PRIVATE` 依赖头文件 target、模块后置 `$<LINK_ONLY:ofsl_botan_<profile>>`，消除 ODR 与 `ofsl-native-plan.cmake:75` 穿透污染；
2. `VIR-023` 动词收敛、`ofsl_apply_math_strict_fp`（MSVC `/fp:strict`）保真，`Path`/`ZlibStream`/CSPRNG/广播/`BigInt`/`debug` 边界清晰。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

1. 若最终模块把 `$<LINK_ONLY:ofsl_botan_<profile>>` 置于 `ofsl_runtime` 前或 `ofsl_runtime` 误挂归档，将致符号未定义或 ODR；
2. `CORE-MATH` 在 MSVC 缺 `__int128` 恐编不过；随意扩 `closedVerbs` 会污染 `v2-public-surface.json`。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

1. 强制 `ofsl_runtime` 仅 `PRIVATE` 依赖头 target、模块在 `ofsl_runtime` 后追加 `$<LINK_ONLY:ofsl_botan_<profile>>` 并三端验证；
2. 先测 `CORE-MATH` MSVC `__int128`（失败切 `openlibm`/`musl libm`），统一复用 `ofsl_apply_math_strict_fp`；新动词经唯一 Integrator 单次升序合入 `v2-public-surface.json`。
## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc0041-spec-sync-gate: 本 RFC 获维护者 `accepted` 前不得改写 `docs/architecture/OFSTD-Architecture.md` 与 `SPEC-OFSTD-*.md`; bind=feature/rfc0041-ofstd-arch-sync
- policy/rfc0041-no-manual-cpp-sdk: 严禁手写绕过 Generator 的第二套 C++ 模板 SDK，所有 OFSTD 新能力须从 `.ofsl.ts` 生成；`VIR-023` 优先以精细 `public_subject` + 既有 `closedVerbs` + `@ofsl.public_method` 投影，确需新通用动词由当批唯一 Integrator 单次升序合入 `ofsl/registry/v2-public-surface.json`; bind=feature/rfc0041-v212-ofstd-expansion,feature/rfc0041-v214-concurrent-collections
- policy/rfc0041-layer0-acyclic-dag: 禁全局 `OFSL_BOTAN_PROFILE`，同三元组采用单一统一 `<botan/build.h>` + configure 物化 `include/{public,internal}/botan/` + 按 `sha256 ⊂ sha256_bigint ⊂ full` 仅裁剪 `.cpp`；因 `cmake/ofsl-native-plan.cmake:75` 解包 `$<LINK_ONLY:...>`，`ofsl_runtime` 仅 `PRIVATE` 依赖头 target（不挂归档），最终模块在 `ofsl_runtime` 后追加 `$<LINK_ONLY:ofsl_botan_<profile>>`；`ofsl_libunicode` 涵 4 文件且 `cutils.h` `PRIVATE` 隔离，修正 `MIT AND Unicode-3.0` 与 `THIRD_PARTY_NOTICES`; bind=feature/rfc0041-layer0-shared-targets
- policy/rfc0041-concurrent-add-only: `collections.ofsl.ts` 用 add-only 与 `std::shared_mutex`；`Path` 归 `uri`、`ZlibStream` 归 `compression`、CSPRNG 归 `crypto`、广播归 `execution.Channel`、`BigInt` 4096-bit、`debug` 仅 `Console`/计时; bind=feature/rfc0041-v212-ofstd-expansion,feature/rfc0041-v214-concurrent-collections
- policy/rfc0041-new-oss-requires-rfc0043: `v2.14.0` 删 `yyjson`（用 `CanonicalJsonValue`）；`math` 直接复用 `cmake/ofsl-module.cmake:20-38` `ofsl_apply_math_strict_fp`（MSVC `/fp:strict` + `-frounding-math`/`-ffp-contract=off`，禁 `/fp:precise`）；`lexbor/encoding`/`CORE-MATH`/`date`/`simdutf` 经 `RFC-0043` 与红线 12 三次确认; bind=feature/rfc0041-v214-concurrent-collections
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

已批准（`accepted 0.7.0`），待实施。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按已批准决策在 `v2.12.0` 实施 Botan 统一头与后置 `$<LINK_ONLY:ofsl_botan_<profile>>`、`ofsl_libunicode`、OFSTD 扩充及 API 归属重构（远期 `v2.14.0` 并发容器仍须经 `RFC-0043` 与红线 12 准入）。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

维护者已于 `2026-12-09T11:30:00+08:00` 正式批复 `RFC-0041` 为 `accepted`；架构/SPEC 同步与代码实施、产品验收尚未开始。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.7.0 | 2026-12-09 | 维护者正式批复状态流转为 accepted（待实施），放行 OFSTD 架构同步与 v2.12.0 实施方案推进。
- 0.6.0 | 2026-12-09 | 闭环第 4 轮审校修订：Botan 采用同三元组单一统一 `<botan/build.h>` + configure 物化 `include/{public,internal}/botan/` + 按 profile 裁剪 `.cpp`（消除 `ofsl_runtime` 宏差异 ODR），因 `ofsl-native-plan.cmake:75` 解包 `$<LINK_ONLY:...>`，改为 `ofsl_runtime` 仅 `PRIVATE` 依赖头文件 target、最终模块在 `ofsl_runtime` 后追加 `$<LINK_ONLY:ofsl_botan_<profile>>`；规范 `VIR-023` 动词治理与唯一 Integrator 合入；`math` 更正为直接复用 `cmake/ofsl-module.cmake:20-38` `ofsl_apply_math_strict_fp`（MSVC `/fp:strict`）。
- 0.5.0 | 2026-12-09 | 闭环第 3 轮审校修订：取消全局 `OFSL_BOTAN_PROFILE` 改用每目标链接闭包超集 profile + `ofsl_runtime` `$<LINK_ONLY:...>`；明确 `ofsl_libunicode` 4 文件、`PRIVATE cutils.h`、`MIT AND Unicode-3.0` 与 CMake 检查边界；统一 `Path`→`uri`、`ZlibStream`→`compression`（`RFC-0047`）、取消 `EventBus`（改 `execution.Channel` 广播）、CSPRNG→`crypto`、`BigInt` 4096-bit 语义、`debug` 仅留 `Console`/计时、`v2.14.0` 删 `yyjson` 及 `CORE-MATH` MSVC 前置实测与 `fdlibm` Sun 许可。
- 0.4.0 | 2026-12-08 | 同步 `RFC-0046`：登记 `v2.12.0` `OFSTD` 并入第 12 单元 `debug`（`base: 23000`，保持 `Foundation` 7 符号闭集不变）。
- 0.3.0 | 2026-12-08 | 闭环多版本执行深度审计 P0-2/P1-2/P1-7：`OFSL_BOTAN_PROFILE=sha256_bigint` 对接 `RFC-0042` 精确 9 模块冻结闭包并升级 `CMakeLists.txt:122-175,230` 开关、复用 `execution_timer.cpp`（587 行）并拍板 `EventBus` 队列+游标 `poll`/`take`+可选 `WorkCallback` 模型、明确 `lexbor/encoding` 落独立 `memory.TextCodec`。
- 0.2.0 | 2026-12-08 | 闭环首轮独立审计 P0-5/P2-1：取消平行 `ofsl_botan_bigint` 改为唯一 `ofsl_botan` `OFSL_BOTAN_PROFILE`（计入缓存身份），对齐已有 `execution`/`memory`/`binary`/`deterministic_random` 契约与 `Foundation` 7 符号闭集，补全 MIT+Unicode V3 许可与 WASM freshness 接线。
- 0.1.0 | 2026-12-08 | 初版：提出 OFSTD 线程安全底层标准库边界、Layer 0 双共享静态目标与并发容器句柄决策。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc0041-ofstd-arch-sync: partial: 起草 RFC-0041 提案，待批准后同步 OFSTD 架构与 SPEC 文档; type=doc; files=docs/rfc/RFC-0041-ofstd-thread-safe-stdlib-and-syntax-foundation.md; tests=docs/rfc/RFC-0041-ofstd-thread-safe-stdlib-and-syntax-foundation.md
- feature/rfc0041-layer0-shared-targets: pending: 在 DAG Layer 0 落地 ofsl_libunicode 与每目标超集 profile 的 ofsl_botan（$<LINK_ONLY:...>），由 CMake 门禁检查并隐藏可见性; type=config; files=docs/rfc/RFC-0041-ofstd-thread-safe-stdlib-and-syntax-foundation.md; tests=docs/rfc/RFC-0041-ofstd-thread-safe-stdlib-and-syntax-foundation.md
- feature/rfc0041-v212-ofstd-expansion: pending: 基于既有开源库实施 `v2.12.0` OFSTD 扩充及 `OFSL-EXAMPLE-003` 闭合; type=code; files=docs/rfc/RFC-0041-ofstd-thread-safe-stdlib-and-syntax-foundation.md; tests=docs/rfc/RFC-0041-ofstd-thread-safe-stdlib-and-syntax-foundation.md
- feature/rfc0041-v214-concurrent-collections: pending: 经 RFC-0043 与 add-only 合同实施 `ConcurrentList/Map/Set` 及编码数学扩展; type=code; files=docs/rfc/RFC-0041-ofstd-thread-safe-stdlib-and-syntax-foundation.md; tests=docs/rfc/RFC-0041-ofstd-thread-safe-stdlib-and-syntax-foundation.md

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0041-maintainer-approval: pass: 维护者于 2026-12-09 正式批复 RFC-0041 为 accepted，放行 OFSTD 架构同步与按批实施（尚未代表代码实现或运行验收通过）; covers=policy/rfc0041-spec-sync-gate,policy/rfc0041-no-manual-cpp-sdk,policy/rfc0041-layer0-acyclic-dag,policy/rfc0041-concurrent-add-only,policy/rfc0041-new-oss-requires-rfc0043; reviewed=OFSL-maintainer; datetime=2026-12-09T11:30:00+08:00
- test/rfc0041-reaudit-r3: pending: 已完成第 3 轮审校修订（Botan 目标超集 profile、libunicode 4 文件与隔离、API 归属统一重构与删除 yyjson），待独立审计员复核; covers=policy/rfc0041-spec-sync-gate,policy/rfc0041-no-manual-cpp-sdk,policy/rfc0041-layer0-acyclic-dag,policy/rfc0041-concurrent-add-only,policy/rfc0041-new-oss-requires-rfc0043; reviewed=OFSL-engineer; datetime=2026-12-09T08:00:00+08:00
- test/rfc0041-deep-audit-r2: pending: 已按多版本执行深度审计完成 P0-2/P1-2/P1-7 优化，待定向复核; covers=policy/rfc0041-spec-sync-gate,policy/rfc0041-no-manual-cpp-sdk,policy/rfc0041-layer0-acyclic-dag,policy/rfc0041-concurrent-add-only,policy/rfc0041-new-oss-requires-rfc0043; reviewed=OFSL-engineer; datetime=2026-12-08T11:30:00+08:00
- test/rfc0041-audit-r1-fix: pending: 已针对首轮独立审计 P0/P1/P2 完成修订，待原独立审计员定向复核; covers=policy/rfc0041-spec-sync-gate,policy/rfc0041-no-manual-cpp-sdk,policy/rfc0041-layer0-acyclic-dag,policy/rfc0041-concurrent-add-only,policy/rfc0041-new-oss-requires-rfc0043; reviewed=OFSL-engineer; datetime=2026-12-08T09:45:00+08:00
- test/rfc0041-proposal-draft: pending: 已起草 RFC-0041 提案，待维护者审批、开发前确认及各单元合龙验收; covers=policy/rfc0041-spec-sync-gate,policy/rfc0041-no-manual-cpp-sdk,policy/rfc0041-layer0-acyclic-dag,policy/rfc0041-concurrent-add-only,policy/rfc0041-new-oss-requires-rfc0043; reviewed=OFSL-engineer; datetime=2026-12-08T09:10:00+08:00

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

[Botan 3 BigInt](https://botan.randombit.net/)；[QuickJS-ng libunicode](https://github.com/quickjs-ng/quickjs)；[cppreference shared_mutex](https://en.cppreference.com/w/cpp/thread/shared_mutex)。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

[OFSL 项目架构](../architecture/OFSL-Architecture.md)；[Plan0009 语言级标准库演进总方案](../_cross-module/plan/0009-ofsl-language-stdlib-evolution-master-plan.md)；[Spec0002 标准库覆盖矩阵](../_cross-module/spec/0002-js-ts-node-api-coverage-matrix.md)；[RFC-0046](./RFC-0046-runtime-debug-console-and-diagnostic-logger.md)；[RFC-0047](./RFC-0047-compression-module-and-ofsl-zlib-layer0.md)。

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### layer0TargetMapping [Layer 0 共享目标与 API 归属重构映射]

| Layer 0 目标 / 能力域 | 来源、隔离与目标归属 | L1 消费者 | L2 / 上层消费者 |
|---|---|---|---|
| `ofsl_libunicode` | `libunicode.{c,h}` + `libunicode-table.h` + `PRIVATE cutils.h`（`MIT AND Unicode-3.0`，入根 `THIRD_PARTY_NOTICES`） | `memory` | `regexp` |
| `ofsl_botan_<profile>`（`sha256 ⊂ sha256_bigint ⊂ full`） | 单一统一 `<botan/build.h>` + configure 物化 `include/{public,internal}/botan/` + 按 profile 裁剪 `.cpp`；`ofsl_runtime` 仅 `PRIVATE` 依赖头，模块在 `ofsl_runtime` 后追加 `$<LINK_ONLY:ofsl_botan_<profile>>` | `numeric`（`sha256_bigint`，`BigInt` 4096-bit 上限） | `crypto`（`full` + CSPRNG） |
| `Path` / `ZlibStream` / 广播 / `Console` / JSON / `math` | `Path`→`uri`；`ZlibStream`→`compression`；广播→`execution.Channel`；`debug` 仅 `Console`/计时；`CanonicalJsonValue` 删 `yyjson`；`math` 复用 `ofsl_apply_math_strict_fp`（`/fp:strict`） | `uri`、`binary`、`execution`、`debug`、`math` | `compression`、`ofsc_thin_wrapper` |