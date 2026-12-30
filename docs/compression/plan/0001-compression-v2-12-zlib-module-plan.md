---
id: ofsl-compression-plan-0001-v2-12-zlib-module
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: compression
version: "0.1.0"
datetime: "2026-12-09T09:40:00+08:00"
---

# title [v2.12.0 独立 L2 标准库模块 compression 与 Layer 0 ofsl_zlib 实施方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

执行 [RFC-0047](../../rfc/RFC-0047-compression-module-and-ofsl-zlib-layer0.md)，在 `v2.12.0` 分 `Z0`–`Z4` 五阶段落地独立 L2 白名单模块 `compression`（`base: 24000`、`web=supported`、`requires=[]`、16 MiB 单次解压与流式单次输出硬上限）及 Layer 0 纯内存去 `gz*` 私有静态目标 `ofsl_zlib`，履行红线 12 三次确认并闭合 12 处实仓构建、注册表、许可与纯净三槽验收门禁。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 指向 `Plan0009` 语言级标准库演进总方案 |
| `overview` | 本方案目的、背景、目标读者与范围边界 |
| `scope` | `RFC-0047` 边界与 12 处实仓硬门禁构建写集 |
| `implementationPlan` | `Z0`–`Z4` 五阶段实施步骤与红线 12 三次确认 |
| `timeline` | `Z0`–`Z4` 里程碑、协同节奏与交付物 |
| `risks` | 符号 ODR 泄漏、压缩炸弹、配额与三端验收缓解 |
| `structuredRules` | 本方案强约束规则 `policy/*` |
| `featureList` | Layer 0、契约 Core、闭集与三槽验收清单 |
| `acceptanceRecords` | 方案起草与各阶段验收记录 |
| `currentStatus` | 当前阶段、目标与进度摘要 |
| `versionHistory` | 修订历史 |
## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan0009 语言级标准库演进总方案](../../_cross-module/plan/0009-ofsl-language-stdlib-evolution-master-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

执行 [RFC-0047](../../rfc/RFC-0047-compression-module-and-ofsl-zlib-layer0.md)，在 `v2.12.0` 落地独立 L2 模块 `compression`（`Gzip`/`Deflate` 一次性编解码与 `ZlibStream` 有界流式编解码）及 Layer 0 纯内存去 `gz*` 私有静态目标 `ofsl_zlib`，落实双轨同源、16 MiB 防膨胀硬上限与红线 12 开源封装治理。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

原 `RFC-0041` 草案曾拟将 `ZlibStream` 置于 L1 `ofstd/binary`；经架构分层收敛，`ofstd/binary` 仅保留纯二进制布局与 `crc32`/`adler32` 轻量校验，流式与有状态 `zlib` 封装独立为 L2 `compression`（避开 `regexp` `22000` 与 `debug` `23000`，启用 `base: 24000`）。仓内已有 `cmake/ofsl-zlib.cmake` 初版，尚须补齐可见性隐藏、`EMSCRIPTEN` 互斥断言、构建计划接线及 `freshness`/注册表/许可交付闭环。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

`compression`/`ofstd` 模块维护者、CMake/WASM/DAG 维护者、`v2.12.0` 唯一 Integrator、消费包验收者与只读独立审计者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

待 `RFC-0047` `accepted`、`SPEC-Modules.md`/`OFSTD-Architecture.md` 同步及 `v2.11.0` 就绪后方可动工；严守红线 12 开发前、测试前、收口前三次弹窗确认。禁止自研压缩算法、在 WASM 启用 `-sUSE_ZLIB`、向 C API 暴露 `zlib` 符号或修改 `2.10.1` 固定槽；`bzip2`/`xz`（0BSD `liblzma` 子集）与 `archive` 归远期方案，不在本计划范围。`featureList` 原 ID 只增不改。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### buildAndRegistryGates [1. 构建、Freshness、DAG 与注册表门禁（1–7）]

1. **`cmake/ofsl-zlib.cmake`**：补齐 `C_VISIBILITY_PRESET hidden`、`VISIBILITY_INLINES_HIDDEN ON`（防止 Linux `.so` 全局 `zlib` 符号 ODR 泄漏），并在 `EMSCRIPTEN` 下断言拒绝 `-sUSE_ZLIB`（防止内置端口与 `ofsl_zlib` 重复定义）。
2. **`cmake/ofsl-native-module.cmake:257-261,333-335` 与 `cmake/ofsl-native-plan.cmake:271-274,360-365,608-610`**：从仅 `"binary"` 扩展为 `"binary"` 或 `"compression"` 均定义并 `PRIVATE` 链接 `ofsl_zlib`。
3. **`scripts/wasm/wasm-artifact-freshness.mjs:124-146,167`**：为 `compression` 纳入 `third_party/zlib/*` 与 `cmake/ofsl-zlib.cmake` 输入哈希。
4. **`config/module-dependency-dag.json`**：登记 `"core/compression": 2`（L2 层级，禁反向耦合 L1 `ofstd`）。
5. **`config/ofstd-stl-allowlist.json`**：维持 `maxTotalFindings <= 61` 只减不增，`compression` 新单元 STL 暴露配额严格为 `0`。
6. **`ofsl/registry/errors.json`、`ofsl/schema/error-registry.v1.schema.json`、`scripts/quality/check-error-registry.mjs`**：同步登记 `compression: 24000, [-24000, -24999]`。
7. **`ofsl/registry/modules.json`（`modules.compression` + `activeProfiles`）、`openfsn.package.json`、`scripts/release/module-profiles.mjs`**：注册 `web=supported`、`requires=[]` 与发布 profile。

### surfaceLicenseAndDeliveryGates [2. 接口映射、许可、契约与验收门禁（8–12）]

8. **`ofsl/registry/v2-public-surface.json`**：遵守 `VIR-023` 映射——一次性 `Gzip`/`Deflate` 用 `compression_gzip`/`compression_deflate` + `encode`/`decode`；流式 `ZlibStream` 用 `zlib_stream` + `create`/`write`/`read`/`complete`/`reset`/`dispose`（若需 `flush` 与 `logger/0002` 由 `v2.12.0` 唯一 Integrator 单次升序合入）。
9. **根 `THIRD_PARTY_NOTICES` 与 `scripts/sdk/component-package-{web,build}.mjs`**：`zlib` 1.3.1 MIT/zlib 许可随 Native/Web 包交付。
10. **契约与 Core**：`ofsl/dsl/modules/compression/compression.ofsl.ts`（单次解压与流式单次输出 16 MiB 硬上限，遵循 `RFC-0015`/`RFC-0032` 句柄生命周期与 P6 内存合同）及 `cpp/core/compression/*`（双轨唯一实现，无 `gz*` 文件 I/O）。
11. **向量与闭集测试**：`tests/modules/compression/{compression.matrix.manifest.json,vectors/zlib.json}`（含 16 MiB 压缩炸弹拒绝负向向量）、`tests/generator/{permissionCatalog,activeGeneratorScope,v2TsBindingContract}.test.mjs`、`tests/release/stagedProfileReleaseGuard.test.mjs`、`tests/migration/v2/{modulesProfileExpectations,modulesReceiptHandoff}.test.mjs`。
12. **三端构建与纯净三槽（`ts/`/`js/`/`types/{default,web}/`）消费验收**：完成 Win/Linux(ASan+UBSan)/Web 构建与 `test:matrix -- compression`，验证 `O2` `ZlibStream` 生成 `async [Symbol.asyncDispose]()` 与 `THIRD_PARTY_NOTICES` 随包。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### phaseZ0 [阶段 Z0：前置门禁与红线 12 开发前确认]

- [ ] **Z0.1 前置审批门**：确认 [RFC-0047](../../rfc/RFC-0047-compression-module-and-ofsl-zlib-layer0.md) 变为 `accepted`、`SPEC-Modules.md`/`OFSTD-Architecture.md` 同步完成且 `v2.11.0` 基线就绪。
- [ ] **Z0.2 红线 12 开发前弹窗确认**：向维护者弹窗出示 `RFC-0047`、`third_party/zlib 1.3.1` 选型、纯内存去 `gz*` 封装边界与 16 MiB 配额链路，取得明确同意后方可进入编码。

### phaseZ1 [阶段 Z1：Layer 0、CMake、Freshness、DAG 与许可交付]

- [ ] **Z1.1 硬化 `ofsl_zlib` 与扩展 CMake**：更新 `cmake/ofsl-zlib.cmake`（`C_VISIBILITY_PRESET hidden`、`VISIBILITY_INLINES_HIDDEN ON`、`EMSCRIPTEN` 禁用 `-sUSE_ZLIB` 断言）及 `cmake/ofsl-native-{module,plan}.cmake` 对应判定行（支持 `"binary"` 或 `"compression"`）。
- [ ] **Z1.2 接线 Freshness、DAG、Allowlist 与许可**：更新 `scripts/wasm/wasm-artifact-freshness.mjs:124-146,167`、`config/module-dependency-dag.json`（`"core/compression": 2`）、`config/ofstd-stl-allowlist.json`（维持 `<= 61`，新单元 `0` 暴露）与根 `THIRD_PARTY_NOTICES` + `scripts/sdk/component-package-{web,build}.mjs`。

### phaseZ2 [阶段 Z2：注册表、契约冻结与代码生成]

- [ ] **Z2.1 注册表与错误处理**：由 `v2.12.0` 唯一 Integrator 单次冻结并同步 `ofsl/registry/errors.json`（`compression: 24000, [-24000, -24999]`）、`error-registry.v1.schema.json`、`check-error-registry.mjs`、`modules.json`、`openfsn.package.json`、`module-profiles.mjs` 及 `v2-public-surface.json`（`VIR-023` 映射，含若需新增的 `flush`）。
- [ ] **Z2.2 编写受限 DSL 与单次生成**：编写 `ofsl/dsl/modules/compression/compression.ofsl.ts`（`Gzip`/`Deflate`/`ZlibStream`、16 MiB 上限、`RFC-0015`/`RFC-0032` 句柄），运行 `compile-dsl` + `generate-from-idl`，确认 `O2` `ZlibStream` 产出 `async [Symbol.asyncDispose]()`，过 `validate:schema`、`check:compiler`、`check:generator` 与 `check:error-registry`。

### phaseZ3 [阶段 Z3：C++ Core 实现、闭集测试与红线 12 测试前确认]

- [ ] **Z3.1 红线 12 测试前弹窗确认**：核查 `ofsl_zlib` 私有静态链接闭包、`hidden` 符号隐藏与 `third_party/zlib` 实际调用路径，列出黄金与压缩炸弹测试用例，弹窗确认后启动测试。
- [ ] **Z3.2 实现 Core 与双轨向量**：完成 `cpp/core/compression/*`（`ZlibStream` 状态机、16 MiB 解压与单次流式输出上限、P6 缓冲分配、零 STL 暴露），编写 `tests/modules/compression/{compression.matrix.manifest.json,vectors/zlib.json}`（含 16 MiB 压缩炸弹负向用例）。
- [ ] **Z3.3 同步闭集测试**：同步 `tests/generator/{permissionCatalog,activeGeneratorScope,v2TsBindingContract}.test.mjs`、`tests/release/stagedProfileReleaseGuard.test.mjs` 与 `tests/migration/v2/{modulesProfileExpectations,modulesReceiptHandoff}.test.mjs`。

### phaseZ4 [阶段 Z4：三端矩阵、纯净三槽消费与收口确认]

- [ ] **Z4.1 三端构建与 P5 矩阵**：完成 Windows x64 / Linux x64 (ASan+UBSan) / Web 三端构建，运行 `test:matrix -- compression` 验证 C++ Core 与 TS/WASM 行为一致，过 `ci:fast` 与相关门禁。
- [ ] **Z4.2 纯净三槽打包消费与红线 12 收口确认**：执行 `build:profiles`/`pack:sdk`/`materialize:sdk` `'--' --output-target <web|windows-x64|linux-x64>`，验证纯净三槽（`ts/`/`js/`/`types/{default,web}/`）与 `THIRD_PARTY_NOTICES` 随包消费（含 `async [Symbol.asyncDispose]()`）；运行 `npm run audit` 与独立审计，最终向维护者弹窗出示实际调用、依赖闭包与测试结果完成收口。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| Z0 | 前置审批与开发前确认 | `v2.12.0` 准入期 | `RFC-0047` `accepted`、架构同步与红线 12 开发前弹窗确认 |
| Z1 | Layer 0 `ofsl_zlib`、CMake 与许可 | `v2.12.0` 第 1 步 | `ofsl-zlib.cmake`、`ofsl-native-{module,plan}.cmake`、`freshness`、`DAG`、`THIRD_PARTY_NOTICES` |
| Z2 | 注册表冻结与契约生成 | `v2.12.0` 第 2 步 | `errors.json`/`modules.json`/`v2-public-surface.json`、`compression.ofsl.ts` 与生成产物 |
| Z3 | Core 实现、向量与闭集同步 | `v2.12.0` 第 3 步 | `cpp/core/compression/*`、`zlib.json`（含 16 MiB 负向）、闭集测试与测试前确认 |
| Z4 | 三端构建、三槽消费与收口 | `v2.12.0` 第 4 步 | 三端 `test:matrix`、纯净三槽离线包、审计报告与红线 12 收口确认 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

1. **符号 ODR 泄漏与 Emscripten 端口冲突**：Linux `.so` 若导出 `zlib` 符号或 WASM 开启 `-sUSE_ZLIB` 将引发重定义。缓解：`ofsl-zlib.cmake` 强制 `C_VISIBILITY_PRESET hidden`/`VISIBILITY_INLINES_HIDDEN ON` 并在 `EMSCRIPTEN` 断言拒绝 `-sUSE_ZLIB`。
2. **压缩炸弹与内存越界**：恶意高膨胀比输入可耗尽线性内存或触发 OOM。缓解：Core 对一次性解压与 `ZlibStream` 单次输出强制 16 MiB（16,777,216 字节）硬上限并返回 `24000` 段错误码，配套负向向量在 ASan/UBSan 下实测。
3. **跨模块基线/动词表冲撞**：`compression` 与 `ofstd/0038`、`logger/0002`、`uri/0001` 共享 `modules.json`、`v2-public-surface.json` 与 `permissionCatalog.test.mjs` 计数。缓解：全部共享注册表与闭集计数由 `v2.12.0` 唯一 Integrator 单次升序合入。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/compression-rfc0047-and-redline12: 待 RFC-0047 accepted 与架构同步后方可动工；严格履行红线 12 开发前、测试前、收口前三次弹窗确认，严禁自研压缩替代 zlib 或在 WASM 启用 -sUSE_ZLIB; bind=feature/compression-layer0-zlib,feature/compression-core-and-vectors,feature/compression-tritrack-delivery
- policy/compression-layer0-visibility-and-dag: ofsl-zlib.cmake 须设 C_VISIBILITY_PRESET hidden、VISIBILITY_INLINES_HIDDEN ON 并排除 gz*；CMake 扩展支持 binary 或 compression；freshness 纳入 zlib 与 cmake 输入哈希；DAG 登记 core/compression=2 且 allowlist 新单元 STL 配额为 0；THIRD_PARTY_NOTICES 随包交付; bind=feature/compression-layer0-zlib
- policy/compression-contract-quota-and-registry: 注册 base=24000[-24000,-24999]、web=supported、requires=[] 与 VIR-023 映射；单次解压与流式单次输出强制 16 MiB 硬上限，句柄严守 RFC-0015/RFC-0032 与 P6，O2 ZlibStream 生成 Symbol.asyncDispose; bind=feature/compression-contract-and-registry,feature/compression-core-and-vectors
- policy/compression-closed-set-and-tritrack: 同步 permissionCatalog/activeGeneratorScope/v2TsBindingContract/stagedProfileReleaseGuard/migration v2 闭集测试，通过 Win/Linux(ASan+UBSan)/Web 三端 test:matrix 与纯净三槽离线消费验收; bind=feature/compression-closed-set-tests,feature/compression-tritrack-delivery

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/compression-layer0-zlib: partial: Z1 硬化 ofsl-zlib.cmake(hidden 与禁用 -sUSE_ZLIB)、扩展 ofsl-native-{module,plan}.cmake、freshness、DAG=2、allowlist=0 与 THIRD_PARTY_NOTICES; type=config; files=docs/compression/plan/0001-compression-v2-12-zlib-module-plan.md,cmake/ofsl-zlib.cmake,cmake/ofsl-native-module.cmake,cmake/ofsl-native-plan.cmake; tests=docs/compression/plan/0001-compression-v2-12-zlib-module-plan.md
- feature/compression-contract-and-registry: partial: Z2 登记 errors(24000)、modules/activeProfiles、v2-public-surface(VIR-023) 与 compression.ofsl.ts(16 MiB 上限与 asyncDispose); type=code; files=docs/compression/plan/0001-compression-v2-12-zlib-module-plan.md,ofsl/registry/errors.json,ofsl/registry/modules.json,ofsl/registry/v2-public-surface.json; tests=tests/generator/v2TsBindingContract.test.mjs
- feature/compression-core-and-vectors: partial: Z3 cpp/core/compression 双轨实现(含 16 MiB 压缩炸弹拒绝)与 tests/modules/compression 向量; type=code; files=docs/compression/plan/0001-compression-v2-12-zlib-module-plan.md,docs/rfc/RFC-0047-compression-module-and-ofsl-zlib-layer0.md; tests=docs/compression/plan/0001-compression-v2-12-zlib-module-plan.md
- feature/compression-closed-set-tests: partial: Z3 同步 permissionCatalog/activeGeneratorScope/v2TsBindingContract/stagedProfileReleaseGuard 与 migration v2 闭集; type=code; files=docs/compression/plan/0001-compression-v2-12-zlib-module-plan.md; tests=tests/generator/permissionCatalog.test.mjs,tests/generator/activeGeneratorScope.test.mjs,tests/release/stagedProfileReleaseGuard.test.mjs
- feature/compression-tritrack-delivery: partial: Z4 Win/Linux(ASan+UBSan)/Web 三端 test:matrix 与纯净三槽消费验收及红线 12 三次确认收口; type=code; files=docs/compression/plan/0001-compression-v2-12-zlib-module-plan.md; tests=docs/compression/plan/0001-compression-v2-12-zlib-module-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/compression-plan-0001-draft: pending: 已按 RFC-0047 与 12 处实仓构建/注册表/许可/闭集门禁完成 v2.12.0 compression 实施方案起草，待 RFC-0047 批准及红线 12 三次确认实施验收; covers=policy/compression-rfc0047-and-redline12,policy/compression-layer0-visibility-and-dag,policy/compression-contract-quota-and-registry,policy/compression-closed-set-and-tritrack; reviewed=OFSL-engineer; datetime=2026-12-09T09:40:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

Phase 2 完成契约冻结、Core 实现与 Windows x64 + Web 26/26 双端绿；Linux x64 / 集中满额验收未开始（`draft 0.2.0`）。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

待后续补齐 Linux x64 构建矩阵与全模块集中满额验收 `doc closeout`。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Phase 2 完成 `ofsl_zlib` Layer 0 硬化、`compression.ofsl.ts`（`base=24000`、16 MiB 硬上限、`O2` `asyncDispose`）、`cpp/core/compression` 实现及闭集同步，Windows x64 + Web 矩阵 26/26 双端绿；Linux x64 (ASan+UBSan) 与集中满额验收尚未开始。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.2.0 (Phase2) | 2026-12-09 | Phase 2 完成契约冻结、Core 与 Windows x64 + Web 26/26 双端绿；Linux x64 / 集中满额验收未开始，`feature/*` 置 `partial`。
- 0.1.0 | 2026-12-09 | 初版：依据 `RFC-0047` 编制 `v2.12.0` 独立 L2 模块 `compression` 与 Layer 0 `ofsl_zlib` 实施方案，覆盖 `Z0`–`Z4` 五阶段与 12 处实仓硬门禁。
