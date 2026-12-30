---
id: ofsl-rfc-0047-compression-module-and-ofsl-zlib-layer0
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: compression
version: "0.3.0"
datetime: "2026-12-09T11:30:00+08:00"
rfc: "0047"
approvers: "OFSL-maintainer"
triggers: "module_whitelist_addition,dag_layer0_target"
---

# title [新增独立 L2 标准库模块 compression 与 Layer 0 私有静态目标 ofsl_zlib 架构准入决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

确立独立 L2 白名单模块 `compression`（`v2.12.0` 落地 `ZlibStream`/`gzip`/`deflate`，单次解压硬上限 16 MiB）及 Layer 0 纯内存私有静态目标 `ofsl_zlib` 的准入与 DAG 边界，保持 `ofstd/binary` 纯二进制职责并为远期 `bzip2`/`xz` 与 `archive` 分层奠基。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 指向 `OFSL-Architecture.md` 父级架构文档 |
| `overview` | 决策目的、背景、目标读者与适用范围边界 |
| `decision` | 独立 L2 `compression` 准入、Layer 0 `ofsl_zlib` 与远期分层边界 |
| `alternatives` | 独立 L2 模块与塞入 `ofstd/binary`、合并 `archive` 等备选对比 |
| `consequences` | 正面影响、负面风险与对应缓解措施 |
| `structuredRules` | 本决策确立的强约束规则 `policy/*` |
| `currentStatus` | 当前阶段、目标与进度摘要 |
| `versionHistory` | 版本修订历史 |
| `featureList` | 受影响的架构文档、Layer 0 目标与模块契约清单 |
| `acceptanceRecords` | RFC 提案与验收记录 |
| `references` | 外部参考与内部权威来源链接 |
| `appendix` | 错误号段、Layer 0 目标与远期分层映射表 |
## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL 项目架构](../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

确立独立 L2 白名单模块 `compression` 与 Layer 0 私有静态目标 `ofsl_zlib` 的正式准入及 DAG 边界，将流式压缩从 L1 `ofstd/binary` 剥离，确保双轨同源、内存安全配额与许可合规。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`RFC-0041` 初期曾拟在 `ofstd/binary` 承载 `ZlibStream`，但流式压缩涉及有状态句柄、内存上限控制与第三方 C 库封装，不适合留在 L1 基础二进制单元。仓内 `errors.json` 最高占用 `21000`（`uri`），`RFC-0039` 预留 `22000`（`regexp`），`RFC-0046` 预留 `23000`（`debug`）。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、`compression`/`ofstd`/`archive` 模块开发者、CMake/DAG 维护者与独立只读审计者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 `compression` 独立 L2 模块准入（`v2.12.0` `ZlibStream`/`gzip`/`deflate`，配套实施计划为 [compression Plan0001](../compression/plan/0001-compression-v2-12-zlib-module-plan.md)）、`ofsl_zlib` Layer 0 边界与 `base: 24000` 错误号段预留，以及远期 `v2.15.0` `bzip2`/`xz`（仅限 0BSD `liblzma` 子集）与 `archive`（`RFC-0044`，`proposed`）的分层界线。本 RFC 获维护者 `accepted` 前，严禁修改 `docs/architecture/SPEC-Modules.md` 与 `docs/architecture/OFSTD-Architecture.md`。
## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

### compressionModuleAdmission [1. 独立 L2 白名单模块 `compression`、DAG/配额与 `VIR-023`]

确立 **`compression`** 为独立 L2 白名单模块（错误基址 **`base: 24000`**，避开 `regexp` `22000` 与 `debug` `23000`），`web=supported`、`requires=[]`；配套实施计划见 [compression Plan0001](../compression/plan/0001-compression-v2-12-zlib-module-plan.md)。`config/module-dependency-dag.json` 登记 `"core/compression": 2`，`ofstd-stl-allowlist.json` 新单元配额为 `0`；遵循 `VIR-023` 动词映射规则，优先以精细 `public_subject`（`compression_gzip`/`compression_deflate`/`zlib_stream`）+ 既有 `closedVerbs` + `@ofsl.public_method` 投影（若需 `flush` 与 `logger/0002` 由 `v2.12.0` 唯一 Integrator 单次升序合入）。`v2.12.0` 落地 `ZlibStream` 流式压缩解压及 `gzip`/`deflate` 一次性压缩解压，单次解压与流式单次输出实施 **16 MiB（16,777,216 字节）硬上限**防膨胀攻击，句柄守 `RFC-0015`/`RFC-0032` 与 P6，Native/WASM 共用 Core 语义（H5/P5）。

### layer0OfslZlibBoundary [2. Layer 0 私有静态目标 `ofsl_zlib` 可见性与 Emscripten 断言]

在 DAG Layer 0 新增私有静态目标 **`ofsl_zlib`**，`cmake/ofsl-zlib.cmake` 必须补齐 **`C_VISIBILITY_PRESET hidden`** 与 **`VISIBILITY_INLINES_HIDDEN ON`**（防 Linux `.so` 导出全局 `zlib` 符号引发 ODR 冲突）及 **Emscripten 拒绝 `-sUSE_ZLIB` 防重复定义断言**；以**纯内存模式**构建并显式排除 `gz*` 文件 I/O 源文件，确保 Native 与 WASM 双轨同源无系统文件 I/O 泄漏。遵循**红线 12** 须完成**三次弹窗确认**（开发前、测试前、收口前）方可封装；`zlib`（MIT/zlib 许可）纳入根 `THIRD_PARTY_NOTICES` 随包交付链。

### layeringWithBinaryAndArchive [3. 与 `ofstd/binary`、远期 `bzip2`/`xz` 及 `archive` 的分层]

`ofstd/binary` 仅保留纯二进制布局与轻量校验（`crc32`/`adler32`），不再向 L1 `ofstd` 增加流式或重型压缩职责。为远期 `v2.15.0` 扩展 `bzip2`/`xz`（仅限 **0BSD `liblzma` 子集**，严禁引入 GPL/LGPL 依赖）与独立 `archive` 模块（`RFC-0044`，`proposed`：`archive` 在上层消费 `compression` 与容器格式，严禁反向耦合至 L1）建立清晰无环边界。
## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 独立 L2 `compression`（`24000`）+ Layer 0 纯内存 `ofsl_zlib` | 是 | 守住 L1 `ofstd` 极简纯计算边界，Native/WASM 双轨无 `gz*` I/O，16 MiB 硬上限可控，兼容 `v2.15.0` 与 `archive` 分层 | 需新增独立 L2 profile 与 `THIRD_PARTY_NOTICES` 条目 | 唯一兼顾 DAG 无环、双轨一致性与后续扩展的方案 |
| 将 `ZlibStream` 塞入 L1 `ofstd/binary` | 否 | 少建一个 L2 模块 | L1 耦合第三方状态机与压缩库，破坏 `OFSTD` 极简与 DAG 分层 | 违背 `RFC-0041` 分层重构原则 |
| 直接合并 `compression` 与 `archive` 为单一模块 | 否 | 单一入口 | 把无文件 I/O 的纯流式压缩与容器/路径编排混杂，阻碍独立按需加载 | 不利于 multi-wasm 体积控制与职责分离 |
| 自研 `inflate`/`deflate` 替代 `zlib` | 否 | 无第三方声明 | 违反红线 12 重复造轮子，压缩兼容性与安全风险极高 | 严禁绕过成熟开源封装方案 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

1. `ofstd/binary` 保持纯二进制布局与 `crc32`/`adler32` 轻量职责，流式 `ZlibStream`/`gzip`/`deflate` 在 L2 `compression` 独立演进；
2. `cmake/ofsl-zlib.cmake` 隐藏可见性并拒绝 Emscripten `-sUSE_ZLIB`，消除 Linux `.so` 与 WASM 符号 ODR/重定义风险，16 MiB 解压硬上限可控。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

1. 解压超过 16 MiB 的合法大载荷将被单次硬上限拒绝（需流式分段或上层归档调度）；
2. 若漏设 Linux 符号隐藏、Emscripten `-sUSE_ZLIB` 拦截、DAG 层级或 `VIR-023` 映射，将致链接 ODR 或门禁失败。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

1. `ZlibStream` 提供有界分段流式读写并在契约文档明示单次 16 MiB 硬上限及错误码语义；
2. 在 `docs/compression/plan/0001-compression-v2-12-zlib-module-plan.md` 与 `cmake/ofsl-zlib.cmake` 强制 `C_VISIBILITY_PRESET hidden`/`VISIBILITY_INLINES_HIDDEN ON` 及拒绝 `-sUSE_ZLIB` 断言，`module-dependency-dag.json` 登记 `"core/compression": 2`、STL 配额 `0` 并按 `VIR-023` 校验、过红线 12 三次确认及录入 `THIRD_PARTY_NOTICES`。
## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc0047-spec-sync-gate: 本 RFC 获维护者 `accepted` 前不得修改 `docs/architecture/SPEC-Modules.md` 与 `docs/architecture/OFSTD-Architecture.md`; bind=feature/rfc0047-compression-spec-sync
- policy/rfc0047-l2-module-and-quota: `compression` 为独立 L2 白名单模块（配套计划 `docs/compression/plan/0001-compression-v2-12-zlib-module-plan.md`），错误基址 `24000`（`web=supported`、`requires=[]`），`config/module-dependency-dag.json` 登记 `"core/compression": 2`、`ofstd-stl-allowlist.json` 新单元配额为 `0` 并遵循 `VIR-023` 动词映射（优先用既有 `closedVerbs`，若需 `flush` 由 `v2.12.0` Integrator 单次升序合入）；`v2.12.0` 落地 `ZlibStream`/`gzip`/`deflate`，单次解压与流式单次输出实施 16 MiB 硬上限且句柄守 `RFC-0015`/`RFC-0032` 与 P6; bind=feature/rfc0047-compression-v212-module
- policy/rfc0047-layer0-zlib-redline12: Layer 0 私有静态目标 `ofsl_zlib` 仅纯内存构建并排除 `gz*` I/O，`cmake/ofsl-zlib.cmake` 必须补齐 `C_VISIBILITY_PRESET hidden` / `VISIBILITY_INLINES_HIDDEN ON`（防 Linux `.so` ODR 冲突）及 Emscripten 拒绝 `-sUSE_ZLIB` 防重复定义断言，MIT/zlib 许可纳入根 `THIRD_PARTY_NOTICES`，实施前须严格完成红线 12 三次弹窗确认; bind=feature/rfc0047-layer0-ofsl-zlib
- policy/rfc0047-binary-and-future-layering: `ofstd/binary` 仅保留纯二进制布局与 `crc32`/`adler32`，远期 `v2.15.0` `xz` 仅限 0BSD `liblzma` 子集且 `archive`（`RFC-0044`，`proposed`）严禁反向耦合 L1; bind=feature/rfc0047-compression-v212-module,feature/rfc0047-layer0-ofsl-zlib
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

已批准（`accepted 0.3.0`），待实施。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按已批准决策同步 `SPEC-Modules.md` / `OFSTD-Architecture.md`，并在完成红线 12 开发前确认后推进 `v2.12.0` `compression` 与 `ofsl_zlib` 实施。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

维护者已于 `2026-12-09T11:30:00+08:00` 正式批复 `RFC-0047` 为 `accepted`，准入独立 L2 `compression`（`base: 24000`）与 Layer 0 `ofsl_zlib`；红线 12 开发前确认与代码实现尚未开始。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.3.0 | 2026-12-09 | 维护者正式批复状态流转为 accepted（待实施），放行白名单/架构同步及红线 12 确认后的 compression 实施。
- 0.2.0 | 2026-12-09 | 闭环第 2 轮审校修订：关联配套实施计划 `docs/compression/plan/0001-compression-v2-12-zlib-module-plan.md`，明确 `cmake/ofsl-zlib.cmake` `C_VISIBILITY_PRESET hidden`/`VISIBILITY_INLINES_HIDDEN ON` 与 Emscripten 拒绝 `-sUSE_ZLIB` 断言，锁定 DAG `"core/compression": 2`、STL 配额 `0` 与 `VIR-023` 动词映射规则。
- 0.1.0 | 2026-12-09 | 初版：确立独立 L2 模块 `compression`（`base: 24000`、`v2.12.0` `ZlibStream`/`gzip`/`deflate`、16 MiB 硬上限）与 Layer 0 纯内存 `ofsl_zlib` 准入决策，界定 `ofstd/binary` 与远期 `bzip2`/`xz`/`archive` 分层。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc0047-compression-spec-sync: pending: 获 `accepted` 后同步 `SPEC-Modules.md` 与 `OFSTD-Architecture.md` 白名单与分层说明; type=doc; files=docs/rfc/RFC-0047-compression-module-and-ofsl-zlib-layer0.md; tests=docs/rfc/RFC-0047-compression-module-and-ofsl-zlib-layer0.md
- feature/rfc0047-layer0-ofsl-zlib: pending: 在 Layer 0 接入纯内存去 `gz*` 静态目标 `ofsl_zlib` 与 `THIRD_PARTY_NOTICES`（过红线 12 三次确认）; type=config; files=docs/rfc/RFC-0047-compression-module-and-ofsl-zlib-layer0.md; tests=docs/rfc/RFC-0047-compression-module-and-ofsl-zlib-layer0.md
- feature/rfc0047-compression-v212-module: pending: 落地 L2 `compression` 契约（`base: 24000`、`ZlibStream`/`gzip`/`deflate`、16 MiB 上限）与双轨向量; type=code; files=docs/rfc/RFC-0047-compression-module-and-ofsl-zlib-layer0.md; tests=docs/rfc/RFC-0047-compression-module-and-ofsl-zlib-layer0.md

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0047-maintainer-approval: pass: 维护者于 2026-12-09 正式批复 RFC-0047 为 accepted，准入独立 L2 compression 与 Layer 0 ofsl_zlib（尚未代表红线 12 确认、代码实现或运行验收通过）; covers=policy/rfc0047-spec-sync-gate,policy/rfc0047-l2-module-and-quota,policy/rfc0047-layer0-zlib-redline12,policy/rfc0047-binary-and-future-layering; reviewed=OFSL-maintainer; datetime=2026-12-09T11:30:00+08:00
- test/rfc0047-proposal-draft: pending: 已起草 RFC-0047 提案并与 RFC-0041 边界对齐，待独立审计复核、维护者审批及红线 12 三次确认; covers=policy/rfc0047-spec-sync-gate,policy/rfc0047-l2-module-and-quota,policy/rfc0047-layer0-zlib-redline12,policy/rfc0047-binary-and-future-layering; reviewed=OFSL-engineer; datetime=2026-12-09T08:00:00+08:00

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

[zlib License & Manual](https://zlib.net/manual.html)；[XZ Utils 0BSD liblzma](https://tukaani.org/xz/)。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

[SPEC-Modules](../architecture/SPEC-Modules.md)；[OFSTD 架构](../architecture/OFSTD-Architecture.md)；[RFC-0015](./RFC-0015-resource-handle-owner-lifetime.md)；[RFC-0032](./RFC-0032-wasm-instance-pure-resource-teardown.md)；[RFC-0041](./RFC-0041-ofstd-thread-safe-stdlib-and-syntax-foundation.md)；[compression Plan0001](../compression/plan/0001-compression-v2-12-zlib-module-plan.md)。
## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### compressionErrorAndLayerMapping [错误号段、Layer 0 目标与远期分层映射]

| 维度 / 阶段 | 目标与基址 / 许可 | 核心边界与配额 |
|---|---|---|
| `v2.12.0` `compression`（L2） | `base: 24000`（避开 `22000` `regexp`、`23000` `debug`）；DAG `"core/compression": 2` | `ZlibStream`/`gzip`/`deflate`，`web=supported`、`requires=[]`、16 MiB 硬上限；STL 配额 `0`、`VIR-023` 优先既有闭集动词（`flush` 由 Integrator 单次升序合入）；计划见 [compression Plan0001](../compression/plan/0001-compression-v2-12-zlib-module-plan.md) |
| Layer 0 `ofsl_zlib` | MIT/zlib 许可（入根 `THIRD_PARTY_NOTICES`） | `cmake/ofsl-zlib.cmake` 设 `C_VISIBILITY_PRESET hidden`/`VISIBILITY_INLINES_HIDDEN ON`、纯内存去 `gz*`、Emscripten 禁 `-sUSE_ZLIB`、红线 12 三次确认 |
| `ofstd/binary`（L1） | 现有 `binary`（`base: 11000`） | 仅保留纯二进制布局与 `crc32`/`adler32` 轻量校验 |
| `v2.15.0` 远期演进 | `bzip2`/`xz`（仅限 **0BSD `liblzma` 子集**）+ `archive`（`RFC-0044`，`proposed`） | 上层 `archive` 消费 `compression`，严禁反向耦合 L1 |