---
id: ofsl-ofstd-plan-0039-v2-14-encoding-math-collections-calendar
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: "draft"
module: ofstd
version: "0.6.0"
datetime: "2026-12-14T18:20:00+08:00"
---

# title [v2.14.0 OFSTD 字符集编解码、确定性数学、线程安全并发容器与日历时区扩展实施方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

在 `RFC-0041` 与远期 `RFC-0043` 批准及红线 12 三次确认门禁约束下，于 `v2.14.0` 引入轻量 MIT/Apache-2.0 开源库，一次性补齐 `OFSTD` 多字符集编解码、三端比特级确定性数学、`add-only` 线程安全并发容器与 ISO-8601 日历时区能力。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 指向 `Plan0009` 语言级标准库演进总方案 |
| `overview` | 本方案目的、背景、目标读者与强制门禁边界 |
| `scope` | 开源封装选型、取消 `yyjson`、MSVC 前置实测与写集 |
| `implementationPlan` | C0 至 C4 五阶段批量封装、并行车道与三槽验收步骤 |
| `timeline` | 各阶段里程碑、预计节奏与交付物 |
| `risks` | 许可合规、`__int128` 阻断、并发与浮点标志风险缓解 |
| `structuredRules` | 本方案强约束规则 `policy/*` |
| `featureList` | 准入前置、四单元契约/Core 与全量差分压力验收清单 |
| `acceptanceRecords` | 方案起草与各批次验收记录 |
| `currentStatus` | 当前阶段、目标与进度摘要 |
| `versionHistory` | 修订历史 |
## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan0009 语言级标准库演进总方案](../../_cross-module/plan/0009-ofsl-language-stdlib-evolution-master-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

规划 `v2.14.0` `OFSTD` 多字符集编解码、确定性数学、并发容器与日历时区四域扩展，按红线 12 封装开源库（数学/编码/日历）与复用既有 `CanonicalJsonValue` 落地。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`v2.12.0`（`Plan0038`）后为补齐多编码（GBK/GB18030/UTF-16）、三端浮点比特一致、并发容器与日历时区而立项。再审计确认：`yyjson` 存在全仓 36+ 引用及 7 项 canonical 语义不兼容故彻底取消；`CORE-MATH` binary64 依赖 `__int128` 需 C0 前置实测 MSVC。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

`OFSTD` Core 维护者、供应链与许可审计人、测试维护者及只读审计者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

须待 `RFC-0041`/`0043` `accepted`、核对 `v2-public-surface.json`（`VIR-023`）及**逐库执行红线 12 三次弹窗确认**。`collections` 严守 `add-only` 禁恢复旧 24 方法；彻底取消 `yyjson`，直接在迭代式 `CanonicalJsonValue` 实现 RFC 6901/6902；禁改 `2.10.1` 与 `Plan0036`。`featureList` 原 ID 只增不改，以正文/规则为准。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### ossSelectionMatrix [开源封装选型、许可与契约边界（均 `web=supported`）]

| OFSTD 单元 | 新增公开契约面（遵守 `VIR-023`） | 选定实现/开源库（许可） | 关键技术边界与说明 |
|---|---|---|---|
| `memory` | 保留 `EncodingCodec`（`:435-462`）专责 Hex/Base64，增独立流式 `memory.TextCodec`（GBK/GB18030/UTF-16/Big5/Shift_JIS） | **`lexbor/encoding`**（Apache-2.0，纯 C99）+ 可选 **`simdutf`**（Apache-2.0/MIT） | 三端同源编译；流式单块缓冲上限 4 MiB；精细 `public_subject`+`closedVerbs`+`@ofsl.public_method` |
| `math` | 全量确定性初等数学函数（`sin/cos/tan/asin/acos/atan2/exp/log/log2/log10/pow/cbrt/hypot/sinh/cosh/tanh/expm1/log1p`） | **`CORE-MATH`**（MIT，C0 前置实测 MSVC `__int128`）；备选 **`openlibm`**（MIT/ISC/BSD）或 **`musl libm`**（MIT）（`fdlibm` 为 Sun 许可） | **直接复用 `cmake/ofsl-module.cmake:20-38` 既有的 `ofsl_apply_math_strict_fp`**（MSVC `/fp:strict` + GNU/Clang/Emscripten `-frounding-math`/`-ffp-contract=off`，严禁降级为 `/fp:precise` 防失配与破坏 IEEE-754 合同） |
| `collections` | `ConcurrentList`/`ConcurrentMap`/`ConcurrentSet` + RFC 6901/6902（JSON Pointer/Patch） | `std::shared_mutex` + RFC-0015 句柄表；**彻底取消 `yyjson`**，基于既有迭代式 `CanonicalJsonValue` | 容量 65536 项/4 MiB、JSON 深 64/节点 65536；保留 `ofstd_canonical_json.h`/`collections_json.hpp` 护 36+ 引用及 7 项 canonical 语义 |
| `time` | `Calendar` / `DateTime` / IANA 时区解析与格式化 | **`HowardHinnant/date`**（MIT）或 **`CCTZ`**（Apache-2.0） | 嵌入式压缩 IANA `tzdata` 快照（`<= 512 KiB`）随库打包，离线零外网 |

### batchWriteSet [核心受影响目录与文件]

| 阶段 | 写集路径 | 改造说明 |
|---|---|---|
| vendor 准入 | `third_party/`、`cmake/`、根 `THIRD_PARTY_NOTICES`、`scripts/sdk/component-package-{web,build}.mjs`、`scripts/wasm/wasm-artifact-freshness.mjs` | 依 `RFC-0043` 落位源码、SHA-256 marker 与许可证并随包交付；仅接 Layer 0 静态目标（禁在 `module-dependency-dag.json` 填假键）；`freshness` 按 unit 追加；`math` 复用 `cmake/ofsl-module.cmake:20-38` `ofsl_apply_math_strict_fp` |
| 契约与护栏 | `ofsl/dsl/modules/{memory,math,collections,time}/*.ofsl.ts`、`tests/generator/v2TsBindingContract.test.mjs`、`config/ofstd-stl-allowlist.json`（只读核验） | 单次新增 4 单元契约（精细 `public_subject`+`closedVerbs`+`@ofsl.public_method` 过 `VIR-023`）并生成 SDK；**维持 `ofstd-stl-allowlist.json` `maxTotalFindings <= 61` 零新增暴露** |
| Core 与测试 | `cpp/core/{memory,math,collections,time}/`、对应向量、并发/差分测试 | 4 条互斥车道并行；`math` 严守 `ofsl_apply_math_strict_fp`（`/fp:strict`+`-frounding-math`+`-ffp-contract=off`）；`collections` 在 `CanonicalJsonValue` 实现 Pointer/Patch |
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### stageC0 [阶段 C0：RFC 准入、MSVC 前置实测与开发前确认]

- [ ] **C0.1 门禁与 `CORE-MATH` MSVC 前置实测**：确认 `RFC-0041`/`0043` `accepted`、`Plan0038` 闭环；前置实测 `CORE-MATH` binary64（`__int128` 依赖）在 MSVC 下编译通过，若阻断即切备选 **`openlibm`** 或 **`musl libm`** 同源编译（不采用 Sun 许可 `fdlibm`）。
- [ ] **C0.2 逐库红线 12 开发前弹窗确认**：针对 `lexbor/encoding`（及可选 `simdutf`）、选定数学库、`HowardHinnant/date`/`CCTZ` 逐一核对计划、许可、裁剪范围与调用链并弹窗确认（`collections` 复用既有 `CanonicalJsonValue`，不引入 `yyjson`）。

### stageC1 [阶段 C1：Vendor 落位、许可随包与 Freshness]

- [ ] **C1.1 Vendor 落位与 `THIRD_PARTY_NOTICES`**：裁剪源码落位 `third_party/`，生成 SHA-256 marker，更新根 `THIRD_PARTY_NOTICES` 并经 `scripts/sdk/component-package-{web,build}.mjs` 随包交付。
- [ ] **C1.2 CMake、严格浮点标志与 Freshness**：建立 CMake 静态目标，`math` **直接复用 `cmake/ofsl-module.cmake:20-38` 既有的 `ofsl_apply_math_strict_fp`**（保留 MSVC `/fp:strict` + GNU/Clang/Emscripten `-frounding-math`/`-ffp-contract=off`，严禁降级 `/fp:precise`）；过 Layer 0 门禁；`wasm-artifact-freshness.mjs` 按 unit 条件追加输入。

### stageC2 [阶段 C2：单次契约冻结与代码生成]

- [ ] **C2.1 核对 `VIR-023` 与预算冻结 `.ofsl.ts`**：4 单元通过精细 `public_subject` + `closedVerbs` + `@ofsl.public_method` 遵守 `VIR-023`；核对硬预算（`Concurrent*` 65536/4MiB、JSON 深64/节点65536、`TextCodec` 4MiB）；保留 `EncodingCodec` 并增独立 `memory.TextCodec`，冻结 `math`/`collections`/`time`（`web=supported`）。
- [ ] **C2.2 生成与门禁**：`compile-dsl`+`generate-from-idl`，同步 `v2TsBindingContract.test.mjs`，过 `check:{compiler,generator,sdk-purity}`、`validate:schema` 及 `config/ofstd-stl-allowlist.json`（`maxTotalFindings <= 61` 零新增暴露）。

### stageC3 [阶段 C3：4 车道并行 Core 与测试前确认]

- [ ] **C3.1 红线 12 测试前确认**：核查静态符号、闭包与 `ofstd-stl-allowlist.json` 零新增暴露，列差分/并发用例，弹窗确认后开测。
- [ ] **C3.2 4 车道并行实施**：
  - 车道 1（`cpp/core/memory/`）：接 `lexbor/encoding`（及可选 `simdutf`），构 GBK/GB18030/UTF-16/替代字符向量；
  - 车道 2（`cpp/core/math/`）：接选定数学库并复用 `ofsl_apply_math_strict_fp`（MSVC `/fp:strict` + `-frounding-math`/`-ffp-contract=off`），构边界值/NaN/Inf/次正规数比特级一致向量；
  - 车道 3（`cpp/core/collections/`）：`add-only` 实现 `Concurrent*` 并在既有迭代式 `CanonicalJsonValue` 上实现 RFC 6901/6902；
  - 车道 4（`cpp/core/time/`）：接 `date`/`CCTZ` 与嵌入式压缩 `tzdata`（`<= 512 KiB`，零外网），构闰年/DST/RFC-3339 向量。

### stageC4 [阶段 C4：三端构建、纯净三槽验收与完成后确认]

- [ ] **C4.1 三端构建与压测**：Win/Linux(ASan+UBSan+TSan)/Web 单次构建，跑 `test:matrix` 验比特级一致，核对闭包、`ofstd-stl-allowlist.json`（`maxTotalFindings <= 61`）与 `THIRD_PARTY_NOTICES` 随包。
- [ ] **C4.2 纯净三槽消费与红线 12 完成后确认**：出示调用符号、闭包、TSan/ASan 报告，过 `ci:fast`、升号 SOP、`build:profiles`/`pack:sdk`/`materialize:sdk`，完成纯净三槽（`ts/`/`js/`/`types/{default,web}/`）三端消费验收、`npm run audit` 与独立审计，弹窗确认收口。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| C0–C1 | RFC 准入、MSVC 实测与 Vendor | 阶段一 | `RFC-0043`、MSVC `__int128` 实测、弹窗、`third_party/`、`THIRD_PARTY_NOTICES` |
| C2 | 4 单元冻结与代码生成 | 阶段二 | `memory.TextCodec` 等契约、`v2TsBindingContract`、SDK |
| C3 | 测试前确认与 4 车道 Core | 阶段三 | 4 模块 Core、比特一致/RFC 6901-6902 向量 |
| C4 | 三端构建、TSan 与三槽验收 | 阶段四 | Win/Linux/Web、`ci:fast`、纯净三槽消费与审计报告 |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

1. **自研绕过选定库**：违背红线 12。缓解：严格执行开发前/测试前/完成后三次弹窗确认并核查符号。
2. **MSVC `__int128` 阻断与浮点收缩/选项失配**：`CORE-MATH` binary64 依赖 `__int128`，且错改 `/fp:precise` 会破坏 IEEE-754 严格合同并与 `ofsl_runtime_math_objects` 失配。缓解：C0 前置实测 MSVC，阻断即切 `openlibm`/`musl libm`（禁 Sun 许可 `fdlibm`）；全线复用 `ofsl_apply_math_strict_fp`（MSVC `/fp:strict` + `-frounding-math`/`-ffp-contract=off`）。
3. **误恢复 `collections` 旧方法、并发泄漏或破坏 STL 门禁**：严格 `add-only`+RFC-0015 句柄表+TSan；在 `CanonicalJsonValue` 实现 Pointer/Patch；守 `ofstd-stl-allowlist.json` `maxTotalFindings <= 61` 零新增暴露。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/plan0039-rfc0043-gate: 须待 `RFC-0041` 与 `RFC-0043` `accepted` 且完成 `CORE-MATH` MSVC `__int128` 前置实测（阻断即切 `openlibm`/`musl libm`，禁 Sun 许可 `fdlibm`）后方可进入编码与 vendor 引入; bind=feature/plan0039-vendor-onboarding,feature/plan0039-math-lane
- policy/plan0039-oss-three-confirmations: 选定开源库（`lexbor/encoding`/`simdutf`/`CORE-MATH`|`openlibm`|`musl libm`/`date`|`CCTZ`）均须履行红线 12 三次弹窗确认；根 `THIRD_PARTY_NOTICES` 随包交付; bind=feature/plan0039-vendor-onboarding,feature/plan0039-encoding-lane,feature/plan0039-math-lane,feature/plan0039-calendar-lane
- policy/plan0039-collections-add-only-no-legacy: 彻底取消 `yyjson`（护 36+ 引用及 7 项 canonical 语义），在既有迭代式 `CanonicalJsonValue` 上实现 RFC 6901/6902；`Concurrent*` 严格 `add-only` 禁恢复旧 24 方法并设硬预算；维持 `config/ofstd-stl-allowlist.json` `maxTotalFindings <= 61` 零新增暴露; bind=feature/plan0039-collections-lane,feature/plan0039-tritrack-verification
- policy/plan0039-deterministic-and-tsan: 4 单元过 `VIR-023`（精细 `public_subject`+`closedVerbs`+`@ofsl.public_method`）；保留 `EncodingCodec` 新增 `TextCodec`；`math` 复用 `cmake/ofsl-module.cmake:20-38` `ofsl_apply_math_strict_fp`（MSVC `/fp:strict` + `-frounding-math`/`-ffp-contract=off`，严禁降级 `/fp:precise`）；`freshness` 按 unit 追加；用 `--`+`--output-target` 过 `ci:fast`、升号 SOP、TSan+ASan 与纯净三槽消费验收; bind=feature/plan0039-tritrack-verification,feature/plan0039-encoding-lane,feature/plan0039-math-lane,feature/plan0039-calendar-lane
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/plan0039-vendor-onboarding: partial: C0–C1 通过 RFC-0043、CORE-MATH MSVC 实测与三次确认，落位裁剪源码、CMake Layer 0 门禁与 THIRD_PARTY_NOTICES 随包; type=config; files=docs/ofstd/plan/0039-ofstd-v2-14-encoding-math-collections-calendar-plan.md,THIRD_PARTY_NOTICES; tests=docs/ofstd/plan/0039-ofstd-v2-14-encoding-math-collections-calendar-plan.md
- feature/plan0039-encoding-lane: partial: C2–C3 保留 EncodingCodec，基于 lexbor/encoding(及可选 simdutf) 实现 TextCodec 与多编码向量; type=code; files=ofsl/dsl/modules/memory/memory.ofsl.ts; tests=docs/ofstd/plan/0039-ofstd-v2-14-encoding-math-collections-calendar-plan.md
- feature/plan0039-math-lane: partial: C2–C3 基于 CORE-MATH(或 openlibm/musl libm)+严格浮点编译标志实现 math 三端比特一致 Core 与向量; type=code; files=ofsl/dsl/modules/math/math.ofsl.ts; tests=docs/ofstd/plan/0039-ofstd-v2-14-encoding-math-collections-calendar-plan.md
- feature/plan0039-collections-lane: partial: C2–C3 add-only 实现 Concurrent* 并在迭代式 CanonicalJsonValue 上实现 RFC 6901/6902（取消 yyjson）; type=code; files=ofsl/dsl/modules/collections/collections.ofsl.ts,cpp/core/collections/collections_json.hpp; tests=docs/ofstd/plan/0039-ofstd-v2-14-encoding-math-collections-calendar-plan.md
- feature/plan0039-calendar-lane: partial: C2–C3 基于 `HowardHinnant/date` 或 `CCTZ` 实现 `time` `Calendar`/`DateTime`/IANA 时区契约、Core 与向量; type=code; files=ofsl/dsl/modules/time/time.ofsl.ts; tests=docs/ofstd/plan/0039-ofstd-v2-14-encoding-math-collections-calendar-plan.md
- feature/plan0039-tritrack-verification: partial: C4 Win/Linux(TSan+ASan)/Web 构建、差分核验、THIRD_PARTY_NOTICES 与纯净三槽消费及完成后确认; type=code; files=docs/ofstd/plan/0039-ofstd-v2-14-encoding-math-collections-calendar-plan.md; tests=docs/ofstd/plan/0039-ofstd-v2-14-encoding-math-collections-calendar-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/plan0039-reaudit-r3: pending: 完成 0.4.0 修订：彻底取消 yyjson 改在 CanonicalJsonValue 上实现 RFC 6901/6902；补充 CORE-MATH MSVC __int128 前置实测与 openlibm/musl libm 备选、更正 fdlibm Sun 许可并强制 -ffp-contract=off 与 /fp:precise；对齐纯净三槽与 THIRD_PARTY_NOTICES 随包，待再审计复核; covers=policy/plan0039-rfc0043-gate,policy/plan0039-oss-three-confirmations,policy/plan0039-collections-add-only-no-legacy,policy/plan0039-deterministic-and-tsan; reviewed=OFSL-engineer; datetime=2026-12-09T08:30:00+08:00
- test/plan0039-deep-audit-r2: pending: 已按多版本执行深度审计完成 P0-5/P1-1/P1-7 优化，待定向复核; covers=policy/plan0039-rfc0043-gate,policy/plan0039-oss-three-confirmations,policy/plan0039-collections-add-only-no-legacy,policy/plan0039-deterministic-and-tsan; reviewed=OFSL-engineer; datetime=2026-12-08T11:40:00+08:00
- test/plan0039-audit-r1-remediation: pending: 已按首轮独立审计完成 P1-1（EncodingCodec/TextCodec 与 Spec0002 对齐）、P1-3（yyjson 联动 config DAG:60-67、嵌入式 tzdata<=512KiB、VIR-023 前置）及 P2-3（硬预算表）整改，待定向复核; covers=policy/plan0039-rfc0043-gate,policy/plan0039-oss-three-confirmations,policy/plan0039-collections-add-only-no-legacy,policy/plan0039-deterministic-and-tsan; reviewed=OFSL-engineer; datetime=2026-12-08T09:50:00+08:00
- test/plan0039-draft: pending: 已完成 v2.14.0 OFSTD 字符集编解码、确定性数学、并发容器与日历时区实施方案起草，待 RFC-0041/0043 批准及 C0–C4 实测验收; covers=policy/plan0039-rfc0043-gate,policy/plan0039-oss-three-confirmations,policy/plan0039-collections-add-only-no-legacy,policy/plan0039-deterministic-and-tsan; reviewed=OFSL-engineer; datetime=2026-12-08T09:20:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

v2.14.0（Plan0039 / RFC-0043）实施、三端构建实测、Linux Sanitizer 压测与独立只读审计终轮 PASS 已完成，待红线 12 收口确认与本地提交。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

完成 npm run audit 零阻断与红线 12 收口前弹窗确认，随后本地提交 v2.14.0（保持 draft 待正式 acceptance 签认）。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

方案 A 已落地并完成三端验证与独立只读审计终轮 PASS：RFC-0043 已采纳；Layer 0 三静态库（ofsl_lexbor_encoding、ofsl_musl_libm 全量 ofsl_musl_* 前缀+ofsl_apply_math_strict_fp、ofsl_cctz 单一静态库+58.03 KiB 压缩 tzdata 2026f）与 THIRD_PARTY_NOTICES 随包均闭合；四单元 Core（memory 89/89、math 105/105、collections 102/102 Native+43/43 WASM、time 68/68）在 Windows x64 / WSL Ubuntu-24.04 Linux x64 / Web WASM 全绿；Linux ASan+UBSan+LSan 与 TSan 压测零泄漏零竞争；ci:fast 前 23 阶段全绿（test:executable-contracts 49/49、test:version-migration 48/48、check:sdk-purity 13 包、check:ofstd-usage findings=0），第 24 阶段 126/127（仅本机缺 Playwright 1 项环境阻塞）；独立只读审计员终轮复核 PASS。不代表正式 release 或 D05 签认。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.6.0 | 2026-12-14 | 推进至 active：按方案 A（RFC-0043 accepted）完成 ofsl_lexbor_encoding / ofsl_musl_libm / ofsl_cctz(58.03 KiB tzdata 2026f) Layer 0 落位与四单元 Core 实施、三端（Win/Linux/Web）全量实测、Linux ASan/UBSan/TSan 压测及独立审计 3 项 P1 修复，6 项 feature 置 partial 待终验签认。
- 0.5.0 | 2026-12-09 | 闭环审计修订：将全文 /fp:precise 更正为直接复用 cmake/ofsl-module.cmake:20-38 既有的 ofsl_apply_math_strict_fp（MSVC /fp:strict + GNU/Clang/Emscripten -frounding-math/-ffp-contract=off）；明确 4 单元 VIR-023 映射与 config/ofstd-stl-allowlist.json maxTotalFindings <= 61 零新增暴露护栏。
- 0.4.0 | 2026-12-09 | 彻底取消 `yyjson`（36+ 引用与 7 项 canonical 语义不兼容），改在既有迭代式 `CanonicalJsonValue` 上实现 RFC 6901/6902；补充 `CORE-MATH` `__int128` MSVC 前置实测及 `openlibm`/`musl libm` 备选、更正 `fdlibm` Sun 许可并强制 `-ffp-contract=off` 与 `/fp:precise`；对齐纯净三槽消费验收与根 `THIRD_PARTY_NOTICES` 随包交付。
- 0.3.0 | 2026-12-08 | 闭环多版本执行深度审计 P0-5/P1-1/P1-7：拍板保留 `memory.EncodingCodec`（`memory.ofsl.ts:435-462`）并新增独立流式 `memory.TextCodec` 承载 `lexbor/encoding`；补入 `v2TsBindingContract.test.mjs` 与 `wasm-artifact-freshness.mjs` 按 unit 条件追加规则；统一 `--` `--output-target`、`ci:fast` 新门禁、升号 SOP 与三端双槽消费验收。
- 0.2.0 | 2026-12-08 | 审计整改：明确 `memory.EncodingCodec`/`TextCodec` 扩展与 `Spec0002` 一致，补全 `yyjson` 联动 `core/config`（`DAG:60-67`）回归、嵌入式压缩 `tzdata`（`<= 512 KiB`）离线约束、`VIR-023` 前置及四项硬预算上限。
- 0.1.0 | 2026-12-08 | 初版：制定 `v2.14.0` OFSTD 多编码、确定性数学、线程安全并发容器与日历时区实施验收方案。
