---
id: ofsl-tooling-plan-0050-target-support-web-compile-error
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: _tooling
version: "0.7.0"
datetime: "2026-12-21T03:00:00+08:00"
---

# title [v2.11.0 契约 @ofsl.target_support 注解全链路接线与 Web 端编译期显式报错实施验收方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

落地 `RFC-0040` 定义的 `@ofsl.target_support` 契约注解，打通 Compiler 单次校验、`idl.v2.1.schema.json` 发射、Web TS 编译期非 `never` 的 `unique symbol` 品牌接口 `OfslWebUnsupported<Msg>` 与 `this` 参数约束报错投影、`package-api` catalog 输出与全仓 `.ofsl.ts` 批量标定验收。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 指向 `Plan0009` 演进总方案 |
| `overview` | 方案目的、背景、目标读者与写集边界 |
| `scope` | 精确修改写集与全仓存量模块一次性打标基线表 |
| `implementationPlan` | G0 至 G4 五个批量实施与验证阶段 |
| `timeline` | 各阶段里程碑与交付物 |
| `risks` | 漏标冲突、工具类型误伤与历史槽保护缓解策略 |
| `structuredRules` | 本方案强制执行的约束规则 `policy/*` |
| `featureList` | 编译器、Generator、契约补标与负向测试清单 `feature/*` |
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

将 `RFC-0040` 非 `never` `OfslWebUnsupported<Msg>` `this` 约束与纯净三槽四条件 `exports` 视图隔离转化为分批工程清单：解耦于 `P51-C`，拆为 `BatchA`（编译侧）与 `BatchB`（投影侧，与 `P51-B` 合并），使 Web `unsupported` 能力在 `tsc`（5.9.3，含解构/多单元子路径）与 `OFSC` 立即报 `TS2684`，同时保持实现体签名/返回类型不变。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

再审计明确：`BatchA` 须用专用类级 JSDoc 提取器 `getClassDocText` 解析 `@ofsl.target_support` 并同步扩展 `ir/idl` 与 `package-config`；`BatchB` 采用双声明树生成链（`tsc` 编译纯 `ts/` 产出 `js/`+`types/default/`，生成器/声明转换器确定性注入 `this: OfslWebUnsupported<Msg>` 派生 `types/web/`），统一根与子路径四条件 `exports` 并对齐实仓物理路径。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 工具链开发者、契约作者、`OFSC` 前端对接人及独立审计者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

严守 H2/P10（仅 `VerifyIRPass` `VIR-024` 单次校验，Generator 禁重解析 DSL）与 P1。`2.10.1` 固定槽严格只读；编码在 `RFC-0040` `accepted` 后启动。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### writeSet [精确修改写集（BatchA 编译侧 + BatchB 投影侧）]
| 批次/层级 | 精确写集路径 | 改造内容 |
|---|---|---|
| `BatchA` Schema | `ofsl/schema/{ir,idl}.v2.1.schema.json`、`packages/package-config/schema/package-api.v1.schema.json`、`packages/package-config/src/apiCatalog.js`、`ofsl/registry/verify-ir-rules.json` | `{ir,idl}.v2.1` **同时**扩 `$defs/service.properties.attributes` 与 `$defs/attributes` 新增必填 `targetSupport`；`package-api.v1` `$defs/symbol` 与 `apiCatalog.js` `SYMBOL_FIELDS` 新增可选 `targetSupport`；闭环 `additionalProperties: false`，登记 `VIR-024` |
| `BatchA` Compiler | `scripts/compiler/lib/build-semantic-model.mjs` 等 Compiler pass | 新增专用类级 JSDoc 提取器 `getClassDocText(defaultAbstractClassDecls[0], sourceFile)` 仅提取默认抽象类紧邻注释块解析 service 级 `@ofsl.target_support`（严禁用全文件混读的 `parsedSource.tags`）；`VIR-024` 单次校验、`EmitIDLPass` 发射 |
| `BatchA` 契约 | `ofsl/dsl/modules/**/*.ofsl.ts`（29 单元，含 `composite`/`language`/`config`/`uri`）、`scripts/sdk/package-api-foundation.mjs` | 一次性补标，显式 `--all-modules` 核验与 `MAX_API_DOCUMENT_BYTES = 32 KiB`；`foundation.ofsl.ts` 空类在 `Foundation` 类级标 `@ofsl.target_support web=supported`，`package-api-foundation.mjs` 对公开 `portable_api` 符号继承 `{ web: "supported" }` |
| `BatchB` 配置/根清单 | `packages/package-config/schema/openfsn-package.v1.schema.json`、`packages/package-config/src/directoryRoots.js`、`openfsn.package.json` | 扩展 `directories.modules.web.types: "types"`，支撑纯净三槽与多条件 `exports` 解析 |
| `BatchB` 投影/打包 | `scripts/generator/lib/tsSdkRuntimeArtifacts.mjs:36-37`、`generator/templates/ts_sdk/tsconfig.json.ejs`、`scripts/sdk/{package-api-catalog,package-api-script-exports,component-package-web,materialize-package-manifest,materialize-delivery,materialize-ofstd-package,install-components}.mjs`、`scripts/release/coverage-ts.mjs` | 双声明树：`tsc` 编译纯 `ts/` 产 `js/`+`types/default/`，生成器/声明转换器注入 `this: OfslWebUnsupported<Msg>` 派生 `types/web/`；`component-package-web.mjs:68-76` 全子路径四条件 `exports`、`:111` `relocateWasmUrls` 匹配 `new (?:globalThis\.)?URL\(`；`materialize-{delivery,ofstd-package}.mjs` 停向 `js/` 拷 `.d.ts`；同步 `install-components.mjs:96-99` 与 `coverage-ts.mjs`；实仓物理路径：单模块根 `<SdkSurface>.*`（`ofstd` 为 `index.*`），多单元 `./<unit>` → `units/<unit>/<SdkSurface>.{d.ts,js,ts}`、`./<unit>/types` → `units/<unit>/<SdkSurface>Types.{d.ts,js,ts}`（`foundation` 无 `*Types`）；`Assets.d.ts` 与 support `.d.ts` 全入 `types/{default,web}/` |
| `BatchB` 测试 | `tests/generator/{webTargetCompileError,foundationPublicSdk}.test.mjs`、`tests/config/packageApi.test.mjs`、`tests/sdk/{componentInstall,consumerManifestLayout,materializePackageApi,materialize-delivery-scope,network-composition-package,packageApiCatalog,versionedBuildDelivery}.test.mjs`、`tests/release/{tsCoverageIncludes,ofstdPackageAssembly,ofstdSdkPackageReadback,independentPackageReadback}.test.mjs` | 负向 `tsc` 默认覆盖 `typescript@5.9.3`（有参/零参/解构、根与 `@openfsn/ofsl-network/network_tcp`、`default`/`openfsn-src` 放行），`peerDependencies >= 5.8.3`（下限归 full CI）；同步 11 项 sdk/release 双槽布局与读回回归 |

### annotationBaseline [29→31 单元基线演进表]
| 单元分组（`v2.11` 29 单元 → `v2.12` 31 单元） | `web` 状态 | `web_reason` 与演进说明 |
|---|---|---|
| `foundation`/`numeric`/`math`/`binary`/`memory`/`collections`/`time`/`deterministic_random`/`logger`/`language`/`config`/`uri`/`crypto`/`id_snowflake`/`composite`（`v2.12` 增第 30 单元 `debug` 仅 `Console`/计时，第 31 单元 `compression`） | `supported` | 三端同源；`uri` `PosixPath`/`Win32Path` `supported`；`v2.12` `RFC-0046` 将 `logger.bindSinkProfile` 标 `unsupported`、`RFC-0047` `compression` 标 `supported` |
| `atomic`/`synchronization`/`execution` | `degraded` / `supported` | `execution` 服务级 `degraded`（单线程语义），`Timer` 与 `execution.Channel` 方法级覆盖 `supported` |
| `storage` / `database` | `degraded` | `Database.open` 仅标 `degraded`（仅 SQLite OPFS） |
| `filesystem` | `degraded` / `unsupported` | 受管 URI 沙箱 `degraded`；symlink/chmod/hardlink 标 `unsupported` |
| `network_capability`/`network_http`/`network_websocket`/`network_server` | `gateway` | `HTTP.execute`/`Server.listen` 标 `gateway`（禁 Local） |
| `network_tcp`/`network_udp`/`network_dns` | `unsupported` | 浏览器禁止裸 TCP/UDP/DNS |
| `platform`（无 `system`） | `degraded` / `unsupported` | 硬件/剪贴板/通知标 `degraded`；去全量 `Environment.list`，Env/进程白名单读取以外、标准目录/凭据/ShellOpen 标 `unsupported` |
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### stages [BatchA（编译侧）与 BatchB（投影侧）实施步骤]

- [x] **G0 前置准入**：完成 `Plan0009` Step 0（保护既有无关改动 + `npm run audit` 0 failure），取得 `RFC-0040` `accepted`（不再等待 `P51-C`）。
- [x] **G1（`BatchA` Schema、`VIR-024` 与 Compiler）**：并行于 `P51-A`，`{ir,idl}.v2.1.schema.json` 同时扩 `$defs/service.properties.attributes` 与 `$defs/attributes` 必填 `targetSupport`，`package-api.v1.schema.json`/`apiCatalog.js` 增可选 `targetSupport`；`build-semantic-model.mjs` 新增 `getClassDocText(defaultAbstractClassDecls[0], sourceFile)` 仅读默认抽象类紧邻注释块（严禁用 `parsedSource.tags`），登记 `VIR-024` 并发射；过 `check:compiler`、`validate:schema`、`check:verify-ir-rules` 与 `packageApi.test.mjs`。
- [x] **G2（`BatchA` 29 单元补标与 Catalog）**：一次性补标 29 单元（`foundation.ofsl.ts` 空类在 `Foundation` 类级标 `@ofsl.target_support web=supported`，`package-api-foundation.mjs` 对公开 `portable_api` 符号继承 `{ web: "supported" }`），显式 `--all-modules` 核验非 active 单元，单次 `compile-dsl` 并校验 `MAX_API_DOCUMENT_BYTES = 32 KiB`。
- [x] **G3（`BatchB` 投影侧与 `P51-B` 合批）**：扩展 `openfsn-package.v1.schema.json`、`directoryRoots.js` 与 `openfsn.package.json` `directories.modules.web.types: "types"`；改 `tsSdkRuntimeArtifacts.mjs:36-37`、`ts_sdk/tsconfig.json.ejs`、`package-api-script-exports.mjs`、`component-package-web.mjs:68-76,111`（`relocateWasmUrls`）、`materialize-{delivery,ofstd-package}.mjs`（停向 `js/` 拷 `.d.ts`）、`install-components.mjs:96-99` 与 `coverage-ts.mjs`；落地双声明树（`tsc`→`js/`+`types/default/`，声明转换器注入 `this: OfslWebUnsupported<Msg>`→`types/web/`）与实仓物理路径（根 `<SdkSurface>.*`/`ofstd` `index.*`/多单元 `units/<unit>/<SdkSurface>.{d.ts,js,ts}` 与 `*Types`、`foundation` 无 `*Types`、`Assets.d.ts` 与 support `.d.ts` 入 `types/{default,web}/`）；过 `check:generator`、`check:generator-template-contracts`、`foundationPublicSdk.test.mjs` 与 11 项 sdk/release 回归。
- [x] **G4（负向 `tsc` 门禁验收）**：落地 `webTargetCompileError.test.mjs`，默认覆盖仓内受管 `typescript@5.9.3`（有参/零参/解构、根入口与多单元子路径 `@openfsn/ofsl-network/network_tcp` Web `TS2684` 阻断及 `default`/`openfsn-src` 放行）；SDK `peerDependencies` 标 `typescript >= 5.8.3`（下限回归归 full CI）；验 WASM `-5` 与 `ci:tooling`/`ci:fast`。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 周期 | 交付物 |
|---|---|---|---|
| G0 | RFC-0040 批准与基线 | 准备期 | 维护者批准与 Step 0 清零 |
| G1–G2(`BatchA`) | Schema、`VIR-024`、Compiler 与 29 单元 | 1A(并行 `P51-A`) | 三套 Schema、`apiCatalog.js`、`--all-modules` 核验与 32 KiB catalog |
| G3–G4(`BatchB`) | 三槽投影、全子路径导出与负向 `tsc` | 1B(合并 `P51-B`) | 三槽 `ts/`/`js/`/`types/{default,web}/`、四条件 `exports`、`5.9.3` 负向 `tsc` |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

1. **子路径条件导出漏生成**：多单元 `./<unit>` 未配四条件将绕过 Web 拦截。缓解：统一修改 `component-package-web.mjs:68-76`、`package-api-script-exports.mjs` 与 `tsSdkRuntimeArtifacts.mjs:36-37` 并以子路径负向 `tsc` 门禁覆盖。
2. **`package-api` 体积越界**：catalog 单文件超 `MAX_API_DOCUMENT_BYTES = 32 KiB`。缓解：`BatchA` 显式核验分片预算。
3. **固定槽与版本下限漂移**：严守 `2.10.1` 只读；`peerDependencies >= 5.8.3` 下限回归交 full CI 受管环境。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/plan0050-rfc0040-gate: 本方案解耦 `P51-C`，`BatchA` 过 `Plan0009` Step 0 与 `RFC-0040` `accepted` 即与 `P51-A` 并行（扩 `package-config` 与 `apiCatalog.js`），`BatchB` 与 `P51-B` 合批; bind=feature/plan0050-compiler-target-support,feature/plan0050-generator-web-error-types
- policy/plan0050-verify-ir-once: `build-semantic-model.mjs` 用专用 `getClassDocText` 禁读 `parsedSource.tags`，`VIR-024` 单次校验并同时闭环 `ir/idl` 两处 `attributes` 必填与 `package-api` 可选 `targetSupport`，输出校验 32 KiB 预算; bind=feature/plan0050-compiler-target-support,feature/plan0050-generator-web-error-types
- policy/plan0050-batch-annotate-once: `v2.11` 29 单元（含 `foundation.ofsl.ts` 类级 `all`+`package-api-foundation.mjs` 继承与 `--all-modules` 核验）一次性补标并单次再生，`v2.12` 随 `RFC-0046`/`0047` 扩至 31 单元; bind=feature/plan0050-batch-module-annotation
- policy/plan0050-negative-tsc-verified: 双声明树（`tsc`→`js/`+`types/default/`，转换器注入 `this`→`types/web/`）对齐实仓物理路径、停向 `js/` 拷 `.d.ts` 且全子路径四条件 `exports`；负向 `tsc` 默认测 `typescript@5.9.3` 并覆盖 11 项 sdk/release 回归，`peerDependencies >= 5.8.3` 下限归 full CI; bind=feature/plan0050-negative-tsc-tests
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/plan0050-compiler-target-support: partial: BatchA(解耦P51-C)：Schema扩展、直改apiCatalog.ts、VIR-024单次校验与IDL发射; type=code; files=docs/_tooling/plan/0050-target-support-web-compile-error-pipeline-plan.md,ofsl/schema/idl.v2.1.schema.json,packages/package-config/src/apiCatalog.ts; tests=docs/_tooling/plan/0050-target-support-web-compile-error-pipeline-plan.md
- feature/plan0050-generator-web-error-types: partial: BatchB(合P51-B)：三槽ts/js/types/{default,web}、根与子路径四条件exports、tsSdkRuntimeArtifacts与tsconfig.json.ejs; type=code; files=docs/_tooling/plan/0050-target-support-web-compile-error-pipeline-plan.md,scripts/generator/lib/tsSdkRuntimeArtifacts.mjs,scripts/sdk/package-api-script-exports.mjs; tests=docs/_tooling/plan/0050-target-support-web-compile-error-pipeline-plan.md
- feature/plan0050-batch-module-annotation: partial: v2.11 29单元(--all-modules核验)一次性补标与32KiB catalog；对齐v2.12 31单元(debug/compression)基线; type=config; files=docs/_tooling/plan/0050-target-support-web-compile-error-pipeline-plan.md; tests=docs/_tooling/plan/0050-target-support-web-compile-error-pipeline-plan.md
- feature/plan0050-negative-tsc-tests: partial: webTargetCompileError.test.mjs 覆盖5.9.3有参/零参/解构/多单元子路径阻断与Native放行，5.8.3下限归full CI; type=code; files=docs/_tooling/plan/0050-target-support-web-compile-error-pipeline-plan.md; tests=docs/_tooling/plan/0050-target-support-web-compile-error-pipeline-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/plan0050-phase0-verify: pass: Phase 0 G0–G4 定向门禁实测全绿（check:compiler/validate:schema/check:verify-ir-rules/check:generator/check:sdk-purity/webTargetCompileError TS2684）；经 Phase 0 独立审计 PASS 并完成 P1-4 死路径与状态同步; tests=docs/_tooling/plan/0050-target-support-web-compile-error-pipeline-plan.md; covers=policy/plan0050-rfc0040-gate,policy/plan0050-verify-ir-once,policy/plan0050-batch-annotate-once,policy/plan0050-negative-tsc-verified; reviewed=OFSL-engineer; datetime=2026-12-09T16:20:00+08:00
- test/plan0050-reaudit-r3: pending: 完成 0.5.0 修订：解耦 P51-C 拆 BatchA/B、直改 apiCatalog.js、补 tsSdkRuntimeArtifacts/tsconfig.json.ejs/package-api-script-exports 写集、删除 Promise<never> 改全子路径四条件 exports、对齐 TS 5.9.3/5.8.3 策略与 29->31 单元基线，待再审计复核; covers=policy/plan0050-rfc0040-gate,policy/plan0050-verify-ir-once,policy/plan0050-batch-annotate-once,policy/plan0050-negative-tsc-verified; reviewed=OFSL-engineer; datetime=2026-12-09T08:00:00+08:00
- test/plan0050-deep-audit-r2: pending: 已按多版本执行深度审计完成 P0-1/P0-3/P0-5/P1-4 优化，待定向复核; covers=policy/plan0050-rfc0040-gate,policy/plan0050-verify-ir-once,policy/plan0050-batch-annotate-once,policy/plan0050-negative-tsc-verified; reviewed=OFSL-engineer; datetime=2026-12-08T11:30:00+08:00
- test/plan0050-audit-r1-fix: pending: 已针对首轮独立审计 P0/P1/P2 完成修订，待原独立审计员定向复核; covers=policy/plan0050-rfc0040-gate,policy/plan0050-verify-ir-once,policy/plan0050-batch-annotate-once,policy/plan0050-negative-tsc-verified; reviewed=OFSL-engineer; datetime=2026-12-08T09:45:00+08:00
- test/plan0050-draft: pending: 已完成 @ofsl.target_support 接线与 Web 编译报错实施方案起草，待 RFC-0040 批准及 G1–G4 实测验收; covers=policy/plan0050-rfc0040-gate,policy/plan0050-verify-ir-once,policy/plan0050-batch-annotate-once,policy/plan0050-negative-tsc-verified; reviewed=OFSL-engineer; datetime=2026-12-08T09:10:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

`G0–G4` 全部已落地并完成 Phase 0 独立验收；后续 6 维平台扩展与持续门禁由 `Plan0012`（`v2.20`）正式承接（`draft 0.7.0`）。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持三槽与四条件 `exports`、负向 `tsc@5.9.3` 门禁与 `package-api` 预算基线，后续 6 维平台扩展（`Windows`/`Linux-x64`/`Web`/`macOS`/`Android`/`iOS`）与矩阵门禁移交 [Plan0012](../../_cross-module/plan/0012-ofsl-v2-20-module-split-and-platform-matrix-plan.md) 统筹推进。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

`BatchA` 与 `BatchB`（`G0–G4`）已全部落地：三槽与四条件导出、真实 `crypto` Web 包 `check:sdk-purity` 及 `typescript@5.9.3` 负向 `TS2684` 门禁全绿；后续 6 维平台合同扩展与持续门禁已由 `Plan0012`（`v2.20`）正式承接，既有 `feature/*` 与 `policy/*` 锚点保持不变。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.7.0 | 2026-12-21 | 同步治理承接边界：确认已有 G0–G4 均已落地，后续 6 维平台扩展与持续门禁由 `Plan0012`（`v2.20`）正式承接，保留全部既有 `feature/*` 与 `policy/*` 锚点。
- 0.6.0 (P1-4) | 2026-12-09 | 修复 Phase 0 独立审计 P1-4：修正 featureList 死路径为 packages/package-config/src/apiCatalog.ts、同步 featureList 完成状态并补充 Phase 0 定向验收记录。
- 0.6.0 (BatchB) | 2026-12-09 | 勾选 G3/G4 完成：`BatchB` 投影侧与 `P51-B` 合批完成，三槽与四条件导出、真实 `crypto` Web 包 `check:sdk-purity` 及 `typescript@5.9.3` 负向 `TS2684` 门禁全绿。
- 0.6.0 (BatchA) | 2026-12-09 | 勾选 G0/G1/G2 完成：`BatchA` 编译侧 29 单元补标与 `VIR-024`、`check:compiler`/`validate:schema`/`check:verify-ir-rules` 全绿，进入 `BatchB`。
- 0.6.0 | 2026-12-09 | 补齐 `BatchA` 专用 `getClassDocText` 提取、`ir/idl` 两处 `attributes` 必填与 `foundation` 继承 `"all"`；补齐 `BatchB` `package-config`/`openfsn.package.json` `web.types`、双声明树、实仓物理路径、`Assets.d.ts` 入 `types/{default,web}/`、`relocateWasmUrls`、停向 `js/` 拷 `.d.ts` 与 11 项 sdk/release 回归写集。
- 0.5.0 | 2026-12-09 | 解耦 `P51-C` 拆为 `BatchA`（直改 `apiCatalog.js`/`--all-modules`/32 KiB 预算）与 `BatchB`（合并 `P51-B`、实现体删 `Promise<never>`、根与全子路径四条件 `exports`、补 `tsSdkRuntimeArtifacts.mjs:36-37`/`tsconfig.json.ejs`/`package-api-script-exports.mjs`）；G4 默认测仓内 `5.9.3`（`peerDependencies >= 5.8.3` 归 full CI）并覆盖解构与子路径；对齐 `v2.11` 29→`v2.12` 31 单元（`debug`/`compression`/`uri`/`Channel`/`platform` 去 `Environment.list`）。
- 0.4.0 | 2026-12-08 | 同步 `RFC-0046`：登记 `v2.11.0` 保持 29 单元、`v2.12.0` 扩至 30 单元（新增 `OFSTD` `debug` 全 `supported` 与 `logger.bindSinkProfile` `unsupported` 负向 `tsc` 校验）。
- 0.3.0 | 2026-12-08 | 闭环多版本执行深度审计 P0-1/P0-3/P0-5/P1-4：G0 前置 `Plan0009` Step 0，排在 `P51-C` 后与 `P51-B` 合并改模板及 `apiCatalog.ts`，补全打包与回归测试写集，G4 覆盖 TS 5.8.3/5.9.3 与四条件 `exports`。
- 0.2.0 | 2026-12-08 | 闭环首轮独立审计 P0-1/P0-2/P1-1：对齐非 `never` `this` 约束与视图隔离、补全 `ir`/`package-api`/`VIR-024` 强门禁文件、修正多后端分态与 29 单元全量基线并覆盖零参及 Native 视图负向 `tsc` 测试。
- 0.1.0 | 2026-12-08 | 初版：制定 `v2.11.0` `@ofsl.target_support` 全链路接线与 Web 编译期显式报错实施验收方案。
