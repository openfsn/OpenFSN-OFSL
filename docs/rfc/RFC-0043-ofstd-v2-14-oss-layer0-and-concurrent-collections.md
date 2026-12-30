---
id: ofsl-rfc-0043-ofstd-v2-14-oss-layer0-and-concurrent-collections
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: ofstd
version: "0.2.0"
datetime: "2026-12-14T18:12:00+08:00"
rfc: "0043"
title: ofstd-v2-14-oss-layer0-and-concurrent-collections
created: "2026-12-14"
owners: OpenFSN
approvers: OFSL-maintainer
triggers: dag_layer0_target,third_party_intake,ofstd_surface_expansion
related_prs: none
supersedes: none
superseded_by: none
---

# title [v2.14.0 OFSTD 新增开源库 Layer 0 准入、并发容器与多编码/确定性数学/时区边界决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

批准 `v2.14.0`（`Plan0039`）在 DAG Layer 0 准入 `ofsl_lexbor_encoding`（Apache-2.0）、`ofsl_musl_libm`（MIT，私有前缀）与 `ofsl_cctz`（Apache-2.0 + 嵌入式压缩 IANA `tzdata 2026f <= 512 KiB`），并确立 `collections` 零新增第三方库的 `add-only` 扩展边界。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 指向 `OFSTD-Architecture.md` 父级架构文档 |
| `overview` | 决策目的、背景、目标读者与适用范围边界 |
| `decision` | 三个 Layer 0 开源目标、四单元契约与 freshness 边界 |
| `alternatives` | `musl libm`、`CCTZ` 与零新库等备选对比 |
| `consequences` | 正面影响、负面风险与缓解措施 |
| `structuredRules` | 本决策确立的强约束规则 `policy/*` |
| `currentStatus` | 当前阶段、目标与进度摘要 |
| `versionHistory` | 版本修订历史 |
| `featureList` | 受影响的 Layer 0 目标与四单元清单 |
| `acceptanceRecords` | 提案审批与验收记录 |
| `references` | 外部参考与权威来源链接 |
| `appendix` | 上游版本、SHA-256、许可与 Layer 0 映射表 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSTD 架构](../architecture/OFSTD-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

为 `v2.14.0` `OFSTD` 四域扩展（`memory.TextCodec`、`math` 初等函数、`collections` 并发容器与 RFC 6901/6902、`time` `Calendar`/`DateTime`/IANA 时区）提供正式的开源库准入决策、Layer 0 边界与 TS 对齐合同。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`RFC-0041` 与 `Plan0039` 规定 `v2.14.0` 新增开源库与并发容器须经 `RFC-0043` 与红线 12 准入。维护者已于 `2026-12-14` 确认采用方案 A（`lexbor/encoding` + `musl libm` + `CCTZ` + 嵌入式压缩 `tzdata`；不引入 `simdutf` 与 `yyjson`）。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、`OFSTD` Core/CMake 开发者、`OFSC` 对接方与独立审计者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 `ofsl_lexbor_encoding`、`ofsl_musl_libm`、`ofsl_cctz`（含嵌入式 `tzdata`）三个 Layer 0 私有静态目标准入与 `memory`/`math`/`collections`/`time` 的 `add-only` 扩展（`web=supported`、`requires=[]`）；不新增 L2 模块、不恢复 `collections` 旧 24 方法、不引 `yyjson`/`simdutf`、不改 `2.10.1` 固定槽。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

### layer0VendorIntake [1. Layer 0 开源目标与嵌入式 `tzdata`]

准入三项私有静态目标（均设 `POSITION_INDEPENDENT_CODE ON`、隐藏符号可见性、`.ofsl-vendor-marker.json` 及根 `THIRD_PARTY_NOTICES` 随包）：
1. `ofsl_lexbor_encoding`（`third_party/lexbor-encoding/`，`cmake/ofsl-lexbor-encoding.cmake`）：裁剪 `lexbor v3.0.1` 纯 C99 `encoding` 子集（`Apache-2.0`），链至 `memory`。
2. `ofsl_musl_libm`（`third_party/musl-libm/`，`cmake/ofsl-musl-libm.cmake`）：裁剪 `musl 1.2.5` `src/math`（`MIT`），全量前缀化 `ofsl_musl_*` 避开宿主符号冲突，复用 `ofsl_apply_math_strict_fp`（MSVC `/fp:strict` + `-frounding-math`/`-ffp-contract=off`），链至 `math`。
3. `ofsl_cctz`（`third_party/cctz/` + `third_party/iana-tzdata/`，`cmake/ofsl-cctz.cmake`）：`google/cctz v2.5`（`Apache-2.0`）经内存 `ZoneInfoSource` 读取经 `ofsl_zlib` 解压的嵌入式 `tzdata 2026f`（`<= 512 KiB`，零外网/零文件系统），链至 `time`。

### surfaceAndFreshness [2. 四单元契约、硬预算与 Freshness]

四单元沿 `.ofsl.ts → IDL → Generator → C++ Core` 唯一主链（`web=supported`、`VIR-023` 复用既有 `closedVerbs`、`config/ofstd-stl-allowlist.json` 零新增暴露）：
- `memory`：保留 `EncodingCodec`，增 `TextCodec` 与流式 `TextDecoderStream` 对齐 WHATWG `TextEncoder`/`TextDecoder`（单块 `<= 4 MiB`）。
- `math`：扩 22 个初等单目/双目函数，底层调 `ofsl_musl_*` 并按 ECMA-262 归一特殊值，三端比特级一致。
- `collections`：零新库 `add-only`，在迭代式 `CanonicalJsonValue` 实现 RFC 6901/6902（深 64/节点 65536），以 `std::shared_mutex` + RFC-0015 句柄表实现 `ConcurrentList`/`ConcurrentMap`/`ConcurrentSet`（65536 项/`4 MiB`）。
- `time`：扩 `Calendar`/`DateTime`/`TimeZone`（IANA 时区、DST 歧义消解与 RFC-3339），对齐 TS `Date`/`Intl`。
- `scripts/wasm/wasm-artifact-freshness.mjs` 按 unit 追踪三库源码与 `.cmake` 输入。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 方案 A：`lexbor/encoding` + `musl libm` + `CCTZ`（嵌入式 `tzdata`）+ `CanonicalJsonValue` | 是 | 三端零外网依赖，对齐 WHATWG/ECMA-262/TS/RFC 6901-6902，MIT/Apache-2.0 无 MSVC `__int128` 阻断 | 需裁剪 3 个轻量库与 `<= 512 KiB` `tzdata` | 跨平台一致性、TS 对齐与工程可控的最优解 |
| 采用 `CORE-MATH` 或 `HowardHinnant/date` | 否 | 0.5 ULP 或 MIT 许可 | `CORE-MATH` 依赖 `__int128` 阻断 MSVC；`date` 耦合 OS/curl | 按 `Plan0039` 备选规则与维护者决策采纳 `musl libm` + `CCTZ` |
| 引入 `yyjson` 或 `simdutf` | 否 | 局部吞吐略高 | `yyjson` 破坏 36+ 引用与 7 项 canonical 语义；`simdutf` 增汇编体积 | 已明确取消 |
| 直接调宿主 `<cmath>` 且零新增编码/时区库 | 否 | 零新增源码 | 破坏初等函数 P5 比特一致，缺 GBK 与 IANA 时区 | 不满足 `Spec0002` 与 `Plan0039` 目标 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

1. `OFSTD` 一次性补齐 WHATWG 多字符集、三端比特一致初等数学、并发容器/RFC 6901-6902 与离线 IANA 时区，对齐 TS 生态；
2. `ofsl_musl_*` 前缀与隐藏符号可见性根除与宿主 `libm`/Emscripten 冲突。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

1. `time` 链接嵌入式 `tzdata` 会增加只读段体积；
2. 若漏设隐藏可见性、严格浮点或 freshness 跟踪会导致符号冲突或三端结果漂移；
3. 并发容器存在多线程生命周期与数据竞争风险。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

1. 对 `tzdata2026f` slim TZif 去重并以 zlib 9 级压缩，强制 `<= 512 KiB` 且仅 `time` 单元链接；
2. 三个 `.cmake` 均强制隐藏可见性，`ofsl_musl_libm` 复用 `ofsl_apply_math_strict_fp`，同步 `wasm-artifact-freshness.mjs` 与三端比特级矩阵；
3. 并发容器沿用 RFC-0015 句柄租约并通过 Linux ASan+UBSan+TSan 并发压测。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc0043-layer0-hidden-and-notices: `ofsl_lexbor_encoding`、`ofsl_musl_libm`、`ofsl_cctz` 必须作为 Layer 0 隐藏可见性私有静态目标并落位 `.ofsl-vendor-marker.json` 与根 `THIRD_PARTY_NOTICES` 随包，且履行红线 12 弹窗确认; bind=feature/rfc0043-layer0-vendors
- policy/rfc0043-math-musl-strict-fp-ecma: `ofsl_musl_libm` 须使用 `ofsl_musl_*` 私有前缀并复用 `ofsl_apply_math_strict_fp`，Core 层按 ECMA-262 归一特殊值并保证三端比特级一致; bind=feature/rfc0043-math-musl
- policy/rfc0043-memory-whatwg-textcodec: 保留 `memory.EncodingCodec`，新增 `memory.TextCodec` 封装 `ofsl_lexbor_encoding` 对齐 WHATWG `TextEncoder`/`TextDecoder`（单块 `<= 4 MiB`），不引 `simdutf`; bind=feature/rfc0043-memory-textcodec
- policy/rfc0043-collections-add-only-no-yyjson: `collections` 禁引 `yyjson`、禁恢复旧 24 方法，在迭代式 `CanonicalJsonValue` 实现 RFC 6901/6902（深 64/节点 65536），实现 `ConcurrentList`/`Map`/`Set`（65536 项/`4 MiB`），`ofstd-stl-allowlist.json` 零新增暴露; bind=feature/rfc0043-collections-concurrent-json
- policy/rfc0043-time-cctz-embedded-tzdata: `time` 封装 `ofsl_cctz` 经纯内存 `ZoneInfoSource` 与 `ofsl_zlib` 读取嵌入式 `tzdata 2026f`（`<= 512 KiB`，零外网/零文件系统）; bind=feature/rfc0043-time-cctz-calendar

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

已批准（accepted 0.2.0），三库 Layer 0 与四单元实施、三端实测及独立审计 P1 修复已完成，待终轮复核与收口提交。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

完成独立只读审计终轮 PASS、红线 12 收口确认与本地提交。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

ofsl_lexbor_encoding、ofsl_musl_libm（42 符号前缀化 + ofsl_apply_math_strict_fp）与 ofsl_cctz（单一静态库 + 59,418 B 嵌入式 tzdata 2026f）已落位并通过 Windows x64 / Linux x64 / Web WASM 三端实测、ASan+UBSan+LSan / TSan 压测与 check:sdk-purity / check:ofstd-usage(findings=0) 门禁；5 项 feature 置 partial。不代表正式 release 或 D05 签认。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.2.0 | 2026-12-14 | 同步 v2.14.0 实施、三端实测、Linux Sanitizer 压测与独立审计 P1 修复进展，5 项 feature 置 partial。
- 0.1.0 | 2026-12-14 | 初版并获维护者批复 `accepted`：准入 `ofsl_lexbor_encoding`、`ofsl_musl_libm`、`ofsl_cctz`（嵌入式 `tzdata 2026f`）与 `collections` 零新库边界。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc0043-layer0-vendors: partial: 落位 lexbor/encoding、musl libm、CCTZ 与嵌入式 tzdata 2026f、Layer 0 CMake、freshness 与 THIRD_PARTY_NOTICES; type=config; files=docs/rfc/RFC-0043-ofstd-v2-14-oss-layer0-and-concurrent-collections.md,THIRD_PARTY_NOTICES; tests=docs/rfc/RFC-0043-ofstd-v2-14-oss-layer0-and-concurrent-collections.md
- feature/rfc0043-memory-textcodec: partial: 基于 ofsl_lexbor_encoding 实现 memory.TextCodec 与三端向量; type=code; files=ofsl/dsl/modules/memory/memory.ofsl.ts; tests=docs/rfc/RFC-0043-ofstd-v2-14-oss-layer0-and-concurrent-collections.md
- feature/rfc0043-math-musl: partial: 基于 ofsl_musl_libm 与严格浮点实现 math 初等函数与三端比特一致向量; type=code; files=ofsl/dsl/modules/math/math.ofsl.ts; tests=docs/rfc/RFC-0043-ofstd-v2-14-oss-layer0-and-concurrent-collections.md
- feature/rfc0043-collections-concurrent-json: partial: add-only 实现 ConcurrentList/Map/Set 与 CanonicalJsonValue RFC 6901/6902; type=code; files=ofsl/dsl/modules/collections/collections.ofsl.ts,cpp/core/collections/collections_json.hpp; tests=docs/rfc/RFC-0043-ofstd-v2-14-oss-layer0-and-concurrent-collections.md
- feature/rfc0043-time-cctz-calendar: partial: 基于 ofsl_cctz 与嵌入式 tzdata 实现 time Calendar/DateTime/IANA 时区; type=code; files=ofsl/dsl/modules/time/time.ofsl.ts; tests=docs/rfc/RFC-0043-ofstd-v2-14-oss-layer0-and-concurrent-collections.md

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0043-maintainer-approval: pass: 维护者于 2026-12-14 正式确认方案 A、红线 12 开发前门禁并批复 RFC-0043 为 accepted（不代表实现或验收完成）; covers=policy/rfc0043-layer0-hidden-and-notices,policy/rfc0043-math-musl-strict-fp-ecma,policy/rfc0043-memory-whatwg-textcodec,policy/rfc0043-collections-add-only-no-yyjson,policy/rfc0043-time-cctz-embedded-tzdata; reviewed=OFSL-maintainer; datetime=2026-12-14T22:45:00+08:00

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

[Lexbor](https://github.com/lexbor/lexbor)；[musl libc](https://musl.libc.org/)；[CCTZ](https://github.com/google/cctz)；[IANA tzdata](https://www.iana.org/time-zones)；[WHATWG Encoding](https://encoding.spec.whatwg.org/)。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

[OFSL 项目架构](../architecture/OFSL-Architecture.md)；[Plan0009](../_cross-module/plan/0009-ofsl-language-stdlib-evolution-master-plan.md)；[Spec0002](../_cross-module/spec/0002-js-ts-node-api-coverage-matrix.md)；[RFC-0041](./RFC-0041-ofstd-thread-safe-stdlib-and-syntax-foundation.md)；[Plan0039](../ofstd/plan/0039-ofstd-v2-14-encoding-math-collections-calendar-plan.md)。

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### vendorProvenanceMatrix [上游版本、校验摘要与 Layer 0 映射]

| Layer 0 目标 | 上游固定版本 | 许可 | 归档 SHA-256 | 消费单元 |
|---|---|---|---|---|
| `ofsl_lexbor_encoding` | `lexbor v3.0.1` (`7e278c01`) | `Apache-2.0` | `be82eb87cb8929cdeac4d1e0b2d31dfe5f6a35ba0ab6a259519a45d6c08ad3aa` | `memory` |
| `ofsl_musl_libm` | `musl 1.2.5` | `MIT` | `a9a118bbe84d8764da0ea0d28b3ab3fae8477fc7e4085d90102b8596fc7c75e4` | `math` |
| `ofsl_cctz` | `google/cctz v2.5` (`d2f2abda`) | `Apache-2.0` | `9cd8876491789958f8cb522ffbb11191a5a08adc1820261c32c0b9d4448573d4` | `time` |
| 嵌入式 `tzdata` | IANA `tzdata2026f` | `LicenseRef-Public-Domain` | `01b4a91cec5167ed48c11e8ab78f2048cead78ce94b0cafcad0ae8c5a3044d3d` | `time` |
