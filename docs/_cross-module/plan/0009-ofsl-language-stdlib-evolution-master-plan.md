---
id: ofsl-cross-module-plan-0009-language-stdlib-evolution
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: _cross-module
version: "0.8.3"
datetime: "2026-12-16T10:56:00+08:00"
---

# title [OFSL 跨平台语言级标准库与生态标杆演进总方案（v2.11至v2.15版本规划、批量开发与验收主控）]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

统筹 `OpenFSN-OFSL` `v2.11.0` 至 `v2.15.0` 五版本演进，将 OFSL 建设为“TS 版 C++”生态铁三角的跨平台、开箱即用、默认线程安全语言级标准库底座与生态工具链标杆，并通过四阶段批量开发与单次合龙协议消除重复构建。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级架构 |
| `overview` | 定位与边界 |
| `scope` | 演进与路由 |
| `implementationPlan` | 协议与步骤 |
| `timeline` | 里程碑 |
| `risks` | 风险缓解 |
| `structuredRules` | 约束规则 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 修订历史 |
## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL 项目架构](../../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

确立 OFSL 标准库底座演进总蓝图：**①跨平台 > ②易用与线程安全 > ③性能 > ④生态包**。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`2.10.1` 已完成核心构建与三端交付；需补标准库、Web 报错、去 Python 并沉淀 TS 包。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、子代理、审计者、`OFSC` 与应用开发者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

严守主链路、H1–H5/P1–P15、SSOT、Generator 唯一产出（禁手写 C++ SDK）、`module-dependency-dag.json`（L0 复用开源库，禁 L1→L2）及红线 12 三次确认。**`2.10.1` 固定槽及已验收计划（`Plan0036`/`0008`、`filesystem/0002-0005`、`network/0002-0010`、`crypto/0001-0009`）严格只读**（OFSC 固定 `2.10.1`，验收后按 §3.8 切换）。依 `openfsn.package.json` `private: true` 与 §3.7，在 `RFC-0042`/`0046`/`0047` 下启用**未发布期受控重构例外**，允许 `v2.11`–`v2.12` 对 SDK 三槽/条件 `exports`、`ofsn_log_write` stub、独立 `compression` 与工具包版本激进重构；其余稳定公开面保持 `add-only`。禁写业务编排和 UI。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### evolutionPhaseOne [演进上篇（v2.11-BatchA/B → v2.12.0）]

| 批次 | 核心范围与交付 |
|---|---|
| `v2.11-BatchA` | **A轨(`P51-A`)**：Botan `profile×三元组` 冻结清单+CMake 直编 `src/lib`+`full` 白名单+超集 profile+零 Python ∥ **B轨(`Plan0050` 编译)**：Schema/`VIR-024`/29单元/catalog（解耦 `P51-C`） |
| `v2.11-BatchB` | `Plan0050` 投影+`P51-B`+O2：纯净 `ts/`/`js/`/`types/{default,web}/`、全子路径四条件 `exports`、实现体不变（仅 `types/web/` 加 `this` 约束）、按 `dispose()` 返回分派 `async [Symbol.asyncDispose]()`/`[Symbol.dispose]()`+类局部 `static {}` fallback（保 `.d.ts` `unique symbol`）+`foundation/tsconfig` `"types": []`（无 `DOM`）、`check:sdk-purity` |
| `v2.12.0` | **合并 `P51-C`+`P51-D`** 10包 TS 化（139 导入切 `dist/`，升 `codegen-kit` `0.8→0.9`/`package-config` `1.0→1.1` 登记 OFSC §3.8）；`ofstd/0038`（`ofsl_libunicode`/`BigInt` JS 语义/`execution.Channel` 广播取消 `EventBus`/`THIRD_PARTY_NOTICES`/`OFSL-EXAMPLE-003`）；**`RFC-0047` L2 `compression`（`ofsl_zlib`）**；`uri` 清零 G2/G3 晋升 `activeProfiles` 交付 `PosixPath`/`Win32Path`；`logger/0002`（诊断总线+粘性聚合/输出分离/`debug` 12单元/`constinit`+`atomic_flag`/零兼容 `ofsl.logger`） |

### evolutionPhaseTwo [演进下篇（v2.13.0 → v2.15.0）]

| 版本 | 核心范围与交付 |
|---|---|
| `v2.13.0` | `filesystem/0006`（`libuv` PAL、`watch` 复用 `ofsn_async_executor`）；`network/0011`（`FindZLIB.cmake`、请求队列、路由归生态、托管/UDS 宿主 profile）；`crypto/0011`（Track A 补6项+**安全随机 `randomInt`/`randomFloat`/`uuidV4`**；Track B X.509） |
| `v2.14.0` | `ofstd/0039`：`RFC-0043` `lexbor/encoding` 归 `memory.TextCodec`、实测 `CORE-MATH` MSVC 备选 `openlibm`/`musl libm`+严格浮点、`Concurrent*`+`CanonicalJsonValue` Pointer/Patch（取消 `yyjson`）、`date`/`CCTZ` |
| `v2.15.0` | `platform/0004`（含 Runtime `managed_r1` 写集、`Environment`/进程白名单）；`RFC-0044`（`archive` `proposed`，`compression`/`bzip2`/`xz` 仅 0BSD `liblzma` 子集）、`RFC-0045`（`process_exec` `proposed`） |

### governanceRouting [规范、RFC 与工具链]

| 类型 | 路径 | 职责 |
|---|---|---|
| 规范 | [Spec0002](../spec/0002-js-ts-node-api-coverage-matrix.md) | 矩阵与 `js-ts-node-api-matrix.json` |
| RFC | [RFC-0040](../../rfc/RFC-0040-dsl-target-support-and-web-compile-time-errors.md) / [RFC-0041](../../rfc/RFC-0041-ofstd-thread-safe-stdlib-and-syntax-foundation.md) | Web 报错/OFSTD（`accepted`） |
| RFC | [RFC-0042](../../rfc/RFC-0042-pure-ts-js-sdk-separation-and-ts-tooling-packages.md) / [RFC-0046](../../rfc/RFC-0046-runtime-debug-console-and-diagnostic-logger.md) | 纯 SDK/日志（`accepted`） |
| RFC | [RFC-0047](../../rfc/RFC-0047-compression-module-and-ofsl-zlib-layer0.md) | `compression`（`accepted`） |
| 工具 | [Plan0050](../../_tooling/plan/0050-target-support-web-compile-error-pipeline-plan.md) / [Plan0051](../../_tooling/plan/0051-pure-sdk-ts-packages-and-python-removal-plan.md) | Web 报错/去 Python/10 包 |

### modulePlanRouting [配套子方案与账本]

| 版本 | 路径 | 职责 |
|---|---|---|
| `v2.12` | [OFSTD 0038](../../ofstd/plan/0038-ofstd-v2-12-existing-oss-reuse-expansion-plan.md) / [logger 0002](../../logger/plan/0002-logger-diagnostic-and-log-kit-plan.md) / [compression 0001](../../compression/plan/0001-compression-v2-12-zlib-module-plan.md) / [uri 0001](../../uri/plan/0001-uri-url-module-development-plan.md) | OFSTD/日志/压缩/`uri` 晋升 `activeProfiles`（`PosixPath`/`Win32Path`） |
| `v2.13` | [fs 0006](../../filesystem/plan/0006-filesystem-v2-13-libuv-expansion-plan.md) / [net 0011](../../network/plan/0011-network-v2-13-oss-reuse-expansion-plan.md) / [crypto 0011](../../crypto/plan/0011-crypto-v2-13-botan-reuse-expansion-plan.md) | 文件/网/密 |
| `v2.14`+ | [OFSTD 0039](../../ofstd/plan/0039-ofstd-v2-14-encoding-math-collections-calendar-plan.md) / [platform 0004](../../platform/plan/0004-platform-v2-15-app-capabilities-plan.md) | 编码日历/APP |
| 远期 | `RFC-0043`/`0044`/`0045` | 准入/`archive`/`exec` |

- **`activeUnits` / `permissionCatalog` 账本公式**：`catalogCount = activeUnits + 3(ofstd/id/network)`（基线 `25 active / 28 catalogs`；`v2.12` 新增 `debug`+`compression` 并晋升 `uri` 后为 `28 active / 31 catalogs`；`config`/`regexp` 按各自门禁晋升时同公式递增）。

### regressionTestSyncSet [回归测试写集]

- **`v2.11`**：`tests/release/repositoryVersionDefaults.test.mjs:82-83`（两行动态读 `openfsn.package.json`）、`tests/generator/{cppMatrixMain,foundationPublicSdk,webTargetCompileError}.test.mjs`、`packageApi.test.mjs`、`tests/sdk/{materializeFoundationImportClosure,typeScriptCompilation,v2OwnerPartsDelivery}.test.mjs`、`defaultModuleUrl.test.mjs`。
- **`v2.12`/`14`**：`P51-CD` 139 导入、`ofslAcceptanceCommands.cjs`、`codegen-kit`/`package-config`、`v2TsBindingContract`、`wasm-artifact-freshness`、`compression`、14+ OFSTD 11→12（`Plan0036` 只读）、8 `logger`、`ofstd-stl-allowlist.json`；提前纳入 `tests/migration/v2/{modulesProfileExpectations,modulesReceiptHandoff}.test.mjs`（因 `logger` 与 `compression` 均在 `v2.12` 变更）。
- **`v2.13`**：随 `crypto`/`filesystem` 变更二次同步 `tests/migration/v2/{modulesProfileExpectations,modulesReceiptHandoff}.test.mjs`。
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### batchPlaybook [Batch Playbook]

- [ ] **1 冻结（`VIR-023` 协议）**：新增方法优先以精细 `public_subject` + 既有 `closedVerbs` + `@ofsl.public_method` 投影；确需扩充通用动词由当批唯一 Integrator 单次严格升序合入 `ofsl/registry/v2-public-surface.json`；`network_*` 家族严守 `network.<unit>.<publicVerb>`；单次 `compile-dsl→generate-from-idl→check:{compiler,generator}+validate:schema+check:sdk-purity`。
- [ ] **2 车道**：拆 Core 与向量（`v2.12` 含 `compression`），共享文件唯一 Integrator 冻结。
- [ ] **3 缓存**：复用 `build/<target>/<version>-<key>/` 编测三端。
- [ ] **4 门禁**：一次跑 `ci:fast`/`ci`+新门禁+`build:profiles`+`pack:sdk`+`materialize:sdk`+离线 smoke+`audit`+独立审计。

### versionMilestones [五版本执行步骤]

- [x] **步0（基线）**：核对并保护工作区既有无关受管计划与 `asyncFilesystemAndNonblocking.cpp` 归属（严禁盲目回滚他人/前序未提交改动），先合规提交定稿演进方案集；`tests/release/repositoryVersionDefaults.test.mjs:82-83` 两行一并改为动态读 `openfsn.package.json`（消 `'2.8.1'` 与 `codegen-kit '0.8.0'` 硬编码）；`.openfsn/aiaudit/AiAudit.config.js` 严禁盲删有效豁免，逐条复核 `:440/:446/:480`（仅剔除无文件死路径，仍命中现存合规文件如 `foundationPublicSdk.test.mjs` 的与 `:864` 等 37 条 `'2026-12-31'` 有效豁免一并按实证续期 `expires` 并保留 `reason`）；过干净 commit+`audit` 0 failure。
- [x] **步1（`v2.11`）**：批 `RFC-0040`/`0042`/`0046`(O2)+升号 SOP → 并行 **A轨 `P51-A`** ∥ **B轨 `Plan0050` 编译**（解耦 `P51-C`）→ 合流 **`BatchB`**（三槽/四条件 `exports`/实现体不变/按 `dispose()` 返回分派 `async [Symbol.asyncDispose]()`/`[Symbol.dispose]()`+类局部 `static {}` fallback（保 `.d.ts` `unique symbol`）+`foundation/tsconfig` `"types": []` 无 `DOM`/`check:sdk-purity`）。
- [ ] **步2（`v2.12`）**：批 `RFC-0041`/`0046`/`0047`+唯一 Integrator；合并 `P51-C`+`P51-D` 10包（139 导入切 `dist/`，升 `codegen-kit`/`package-config` 登记 OFSC §3.8）；同步落 `ofstd/0038`、`compression`、`uri` 清零 G2/G3 晋升 `activeProfiles` 交付 `PosixPath`/`Win32Path`、`logger/0002` 与 `modulesProfileExpectations`/`modulesReceiptHandoff` 提前同步（`28 active / 31 catalogs`）。
- [ ] **步3–5（`v2.13`–`v2.15`）**：并行 `fs/0006`、`net/0011`、`crypto/0011` 并二次同步迁移测试；`RFC-0043` 落 `ofstd/0039`；`platform/0004`（含 Runtime `managed_r1` 写集）与 `RFC-0044`/`0045`。

### versionBumpAndIntegratorProtocol [升号与唯一 Integrator]

- [ ] **升号 SOP**：`openfsn.package.json`→`sync:package-metadata`→`emit:generator`(`ofsn_abi.h`)→`check:version-sync`+`test:version-migration`。
- [ ] **唯一 Integrator**：独占写 `openfsn.package.json`/`package.json`/`module-dependency-dag.json`/`ofsl/registry/*.json`（含 `v2-public-surface.json` 升序扩词）与闭集/迁移测试（`v2.12` 统筹 `P51-CD`+`ofstd/0038`+`logger/0002`+`compression`+`uri`；`v2.13` 统筹 `fs`/`net`/`crypto`）。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 周期 | 交付物 |
|---|---|---|---|
| `BatchA` | 去Python与编译并行 | 1A | `P51-A` 直编、`Plan0050` Schema/29单元 |
| `BatchB` | SDK三槽与`dispose` | 1B | `ts/`/`js/`/`types/{default,web}/`、四条件 `exports` |
| `v2.12` | 10包/OFSTD/压缩/日志 | 2 | `P51-CD`、`Channel`、`compression`、`debug`、`logger` |
| `v2.13` | 独立模块扩展 | 3 | `fs`/`net`/`crypto`(安全随机) |
| `v2.14`+ | OFSTD完备与APP | 4-5 | `RFC-0043`、`platform/0004`、`RFC-0044`/`0045` |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

1. **Web 降级**：复杂 OS 能力标 `unsupported`；`RFC-0044`/`0045` 保持 `proposed`。
2. **DAG 与 Botan**：`ofsl_libunicode`/`ofsl_zlib` 沉 L0，Botan 用超集 profile+`$<LINK_ONLY:...>`。
3. **重构边界**：`2.10.1` 只读，`v2.11`–`v2.12` 启用受控重构例外，其余 `add-only`。
4. **并发耗时**：`std::shared_mutex`+容量硬顶，守 Batch Playbook。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/evolution-priority-order: 遵循“跨平台 > 易用与线程安全 > 性能 > 生态包”; bind=feature/evolution-master-blueprint,feature/v212-ofstd-expansion,feature/v214-ofstd-completion
- policy/v210-frozen-slot-immutable: `2.10.1` 及已验收计划只读，`v2.11`–`v2.12` 依 §3.7 启用受控重构例外，其余 add-only; bind=feature/v211-foundation-purification,feature/v212-ofstd-expansion,feature/v213-independent-modules-expansion
- policy/single-generator-no-manual-cpp-sdk: 禁手写 C++ SDK 或分叉 Core，经 `.ofsl.ts→IDL→Generator` 生成; bind=feature/v211-foundation-purification,feature/v212-ofstd-expansion,feature/v213-independent-modules-expansion
- policy/dag-layer0-no-reverse-deps: 禁 L1 反向依赖 L2 或平行 Botan 库，沉 L0 `ofsl_libunicode`/`ofsl_zlib` 或超集 `ofsl_botan`; bind=feature/v212-ofstd-expansion,feature/v214-ofstd-completion
- policy/batch-playbook-execution: 执行“契约冻结(`VIR-023` 精细 `public_subject`+`closedVerbs`+`v2-public-surface.json` 唯一 Integrator 升序合入+`network.<unit>.<publicVerb>`)→互斥车道→增量缓存→统一门禁”; bind=feature/evolution-master-blueprint,feature/v213-independent-modules-expansion
- policy/oss-three-confirmations-gate: 开源库新增或调整执行三次弹窗确认; bind=feature/v213-independent-modules-expansion,feature/v214-ofstd-completion,feature/v215-app-capabilities
- policy/workspace-clean-and-version-sop: `v2.11` 前过 Step 0（保护既有无关改动+`repositoryVersionDefaults:82-83`+逐条复核并续期 `AiAudit.config.js` 有效豁免+`audit` 0 failure），按 `BatchA∥→BatchB→v2.12(P51-CD/28 active/31 catalogs)` 推进，共享文件唯一 Integrator 独占; bind=feature/v211-foundation-purification,feature/v212-ofstd-expansion,feature/v213-independent-modules-expansion
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/evolution-master-blueprint: partial: v2.11-v2.15 总纲、BatchA/B、P51-CD 拓扑与 RFC-0047 路由修订; type=doc; files=docs/_cross-module/plan/0009-ofsl-language-stdlib-evolution-master-plan.md; tests=docs/_cross-module/plan/0009-ofsl-language-stdlib-evolution-master-plan.md
- feature/v211-foundation-purification: partial: BatchA(P51-A+Plan0050编译)∥合流BatchB(三槽/四条件exports/真实dispose)：Phase 0已实现且定向门禁与独立审计PASS，待全模块集中终验doc closeout; type=code; files=docs/_tooling/plan/0050-target-support-web-compile-error-pipeline-plan.md,docs/_tooling/plan/0051-pure-sdk-ts-packages-and-python-removal-plan.md; tests=docs/_tooling/plan/0050-target-support-web-compile-error-pipeline-plan.md
- feature/v212-ofstd-expansion: partial: 单批 P51-CD(10包/139导入)、RFC-0041/0046/0047(compression)、ofstd/0038 与 logger/0002; type=code; files=docs/rfc/RFC-0041-ofstd-thread-safe-stdlib-and-syntax-foundation.md,docs/_tooling/plan/0051-pure-sdk-ts-packages-and-python-removal-plan.md,cpp/core/ofstd/ofstd_borrowed_view.h,cpp/core/ofstd/ofstd_result.h; tests=docs/rfc/RFC-0041-ofstd-thread-safe-stdlib-and-syntax-foundation.md,tests/ofstd/internalBorrowedViewResult.test.mjs
- feature/v213-independent-modules-expansion: partial: 复用 libuv/libcurl/CivetWeb/Botan 3 扩 filesystem/network/crypto(安全随机); type=code; files=docs/_cross-module/plan/0009-ofsl-language-stdlib-evolution-master-plan.md; tests=docs/_cross-module/plan/0009-ofsl-language-stdlib-evolution-master-plan.md
- feature/v214-ofstd-completion: partial: RFC-0043 接 lexbor/CORE-MATH(或openlibm)/date，CanonicalJsonValue Pointer/Patch; type=code; files=docs/rfc/RFC-0041-ofstd-thread-safe-stdlib-and-syntax-foundation.md; tests=docs/rfc/RFC-0041-ofstd-thread-safe-stdlib-and-syntax-foundation.md
- feature/v215-app-capabilities: partial: 实施 APP 受控能力与远期 archive/process_exec 规划; type=code; files=docs/_cross-module/plan/0009-ofsl-language-stdlib-evolution-master-plan.md; tests=docs/_cross-module/plan/0009-ofsl-language-stdlib-evolution-master-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/plan0009-phase0-verify: pass: Phase 0（v2.11）独立审计 PASS，覆盖 Phase 0 编译链与 10 包工具链锁定全绿; tests=docs/_tooling/plan/0050-target-support-web-compile-error-pipeline-plan.md; covers=policy/evolution-priority-order,policy/v210-frozen-slot-immutable,policy/single-generator-no-manual-cpp-sdk,policy/workspace-clean-and-version-sop; reviewed=OFSL-engineer; datetime=2026-12-09T16:40:00+08:00
- test/plan0009-reaudit-r3: pending: 完成 v0.4.0 修订：解决未发布期受控重构例外与 add-only 矛盾、刷新 69885fc77 Step 0 基线、重排 BatchA/B 与 P51-CD 及纳入 RFC-0047 compression，待再审计复核; covers=policy/evolution-priority-order,policy/v210-frozen-slot-immutable,policy/single-generator-no-manual-cpp-sdk,policy/dag-layer0-no-reverse-deps,policy/batch-playbook-execution,policy/oss-three-confirmations-gate,policy/workspace-clean-and-version-sop; reviewed=OFSL-engineer; datetime=2026-12-09T08:00:00+08:00
- test/plan0009-deep-audit-r2: pending: 已按多版本执行深度审计完成 P0-1/P0-3/P0-4/P0-5/P1-3 优化，待定向复核; covers=policy/evolution-priority-order,policy/v210-frozen-slot-immutable,policy/single-generator-no-manual-cpp-sdk,policy/dag-layer0-no-reverse-deps,policy/batch-playbook-execution,policy/oss-three-confirmations-gate,policy/workspace-clean-and-version-sop; reviewed=OFSL-engineer; datetime=2026-12-08T11:30:00+08:00
- test/plan0009-audit-r1-fix: pending: 已针对首轮独立审计 P0/P1/P2 完成修订，待原独立审计员定向复核; covers=policy/evolution-priority-order,policy/v210-frozen-slot-immutable,policy/single-generator-no-manual-cpp-sdk,policy/dag-layer0-no-reverse-deps,policy/batch-playbook-execution,policy/oss-three-confirmations-gate; reviewed=OFSL-engineer; datetime=2026-12-08T09:45:00+08:00
- test/plan0009-master-draft: pending: 完成 v2.11至v2.15 跨平台语言级标准库演进总方案、Batch Playbook 与治理路由起草，待 RFC 审批与各阶段合龙验收; covers=policy/evolution-priority-order,policy/v210-frozen-slot-immutable,policy/single-generator-no-manual-cpp-sdk,policy/dag-layer0-no-reverse-deps,policy/batch-playbook-execution,policy/oss-three-confirmations-gate; reviewed=OFSL-engineer; datetime=2026-12-08T09:10:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

OFSL v2.11.0–v2.15.0 五版本全部实施、三端全量验收、三路预发布独立复审 PASS 及 dist/{web,windows-x64,linux-x64}/2.15.0/ 正式组件固定槽封印均已完成（macOS 依用户确认暂缓；feature 维持 partial 待正式 acceptance run）；后续 v2.16–v2.19 路线已交接至 Plan0010（v0.2.1）。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持已封印的 2.10.1 与 2.15.0（f406d4099）三端固定槽只读稳定供 OFSC 消费；后续 v2.16–v2.19 按 Plan0010 分批次单模块增量推进。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已基于干净代码提交 f406d4099 完成 v2.15.0 三端全 14 活动 profile 正式组件固定槽封印并通过全量 SHA-256 核验：dist/web/2.15.0（31 包，check:sdk-purity 30 包通过）、dist/windows-x64/2.15.0（28 包）、dist/linux-x64/2.15.0（28 包，WSL 无桌面按用户确认标完成）；2.10.1 固定槽与历史计划完好未动；三路预发布独立审计检出的 4 P0 / 4 P1 全部闭环并获三路复审 PASS；macOS 暂缓，不代表 D05 或旧 5 模块 check:release 签认；新增四版本演进规划（v2.16–v2.19）已落盘 Plan0010 v0.2.1 并获独立审计 PASS（尚未编码）。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.5.0 (Phase2) | 2026-12-09 | Phase 2 compression(26/26)/uri active(93/93)/logger(2/2)/crypto Track A(110/110)双端绿；Linux与集中验收未开始。
- 0.5.0 (Phase1) | 2026-12-09 | Phase 1（Layer 0 + `OFSTD` 12 单元）Windows x64 + Web 双轨开发与定向矩阵验证全绿，`feature/v212-ofstd-expansion` 置 `partial`，进入独立审计与红线 12 收口确认。
- 0.5.0 (P1-4) | 2026-12-09 | 修复 Phase 0 独立审计 P1-4：将 governanceRouting 5 份核心 RFC 状态更新为 accepted，并同步 feature/v211-foundation-purification 为 done。
- 0.5.0 (Phase0) | 2026-12-09 | 勾选 `步1（v2.11）` 完成：Phase 0 编译链与 10 包工具链一次性锁定全绿，待独立审计后推进 Phase 1。
- 0.5.0 (Step0) | 2026-12-09 | 勾选 Step 0 完成状态：5 份核心 RFC（`RFC-0040`/`0041`/`0042`/`0046`/`0047`）已获批 `accepted` 并同步架构规范，`v2.11.0` 升号已完成，进入 `BatchA` 并行实施。
- 0.5.0 | 2026-12-09 | Step 0 禁盲回滚无关改动并按实证续期 AiAudit 有效豁免、`repositoryVersionDefaults:82-83` 双行动态化；同步 O2 返回分派+`static {}` fallback、`VIR-023` 冻结协议、`uri` `v2.12` 晋升与 `modulesProfileExpectations`/`modulesReceiptHandoff` 提前同步及 `catalogCount = activeUnits + 3` 账本。
- 0.4.0 | 2026-12-09 | 解决未发布期受控重构例外与 `add-only` 矛盾；刷新 `69885fc77` Step 0 基线与豁免清理；重排 `v2.11.0-BatchA/B` 并行与 `v2.12.0` 合并 `P51-CD`；补入 `RFC-0047` `compression`、修正 `Channel`/`CanonicalJsonValue`/安全随机/路由与 `archive` 边界。
- 0.3.0 | 2026-12-08 | 并入 `RFC-0046` 与 `logger/plan/0002`：`v2.11.0` `P51-B` 纳入安全 `Symbol.asyncDispose`，`v2.12.0` 纳入三层调试诊断体系（Layer 0 `ofsn_debug`/O1 + `OFSTD` 第 12 单元 `debug` + 零兼容 `ofsl.logger` + 零依赖第 10 包 `ofsl-log-kit`），并将唯一 Integrator 协议扩展至 `v2.12.0`。
- 0.2.0 | 2026-12-08 | 闭环多版本执行深度审计 P0-1/P0-3/P0-4/P0-5/P1-3：新增 Step 0 清零前置与 `repositoryVersionDefaults` 修复、固化 `v2.11.0` 四步执行拓扑、`crypto` 删 PKCS#12 并分 Track A/B、新增全仓强回归测试同步写集及版本升号 SOP 与 `v2.13.0` 唯一 Integrator 协议。
- 0.1.2 | 2026-12-08 | 闭环首轮独立审计 P0-3/P0-6/P0-7/P1-1/P1-4/P1-6：解耦 `v2.11.0` 纯净化与既有晋升、改唯一 `ofsl_botan` profile、修正 `network/crypto` 范围与 `archive` 复用策略并刷新状态。
- 0.1.1 | 2026-12-08 | 补齐 6 份模块实施子方案（ofstd 0038/0039、filesystem 0006、network 0011、crypto 0011、platform 0004）真实 Markdown 相对链接。
- 0.1.0 | 2026-12-08 | 初版：创建 OFSL `v2.11.0`–`v2.15.0` 演进总方案、Batch Playbook 与治理路由。
