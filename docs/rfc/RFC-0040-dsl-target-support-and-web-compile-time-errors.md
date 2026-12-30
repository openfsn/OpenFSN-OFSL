---
id: ofsl-rfc-0040-dsl-target-support-web-compile-errors
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: _tooling
version: "0.6.0"
datetime: "2026-12-09T11:30:00+08:00"
rfc: "0040"
title: dsl-target-support-and-web-compile-time-errors
created: "2026-12-08"
owners: OpenFSN
approvers: OFSL-maintainer
triggers: dsl_syntax_change,idl_schema_change,generator_contract_change
related_prs: none
supersedes: none
superseded_by: none
---

# title [受限 TypeScript 契约目标平台支持度注解 @ofsl.target_support 与 Web 端编译期显式报错决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

在受限 `.ofsl.ts` 唯一书写面引入 `@ofsl.target_support` 注解，经 `VerifyIRPass` 单次校验并投射至 Web 端 TS 类型系统与 `package-api` catalog，使 Web 不支持能力在 `tsc` 与 `OFSC` 编译期立即显式报错，绝不因兼容 Web 放弃 Native 必须能力。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 指向 `OFSL-Architecture.md` 父级架构文档 |
| `overview` | 决策目的、背景、目标读者与适用范围边界 |
| `decision` | `@ofsl.target_support` 语法、单次校验、Web 编译期报错与降级分级原则 |
| `alternatives` | 编译期报错与运行时异常/隐藏符号/分叉契约等备选方案对比 |
| `consequences` | 正面收益、迁移风险与对应缓解措施 |
| `structuredRules` | 本决策确立的强约束规则 `policy/*` |
| `currentStatus` | 当前阶段、目标与进度摘要 |
| `versionHistory` | 版本修订历史 |
| `featureList` | 受影响的编译器、Schema、生成器与测试清单 |
| `acceptanceRecords` | RFC 提案与验收记录 |
| `references` | 外部参考与内部权威规范链接 |
| `appendix` | 注解语法示例、错误类型投影示例与增量 Schema 字段 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL 项目架构](../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

建立从 `.ofsl.ts` 到 Web TS SDK 与 `OFSC` 的目标支持度单源机制，在编译期拦截浏览器不可达能力，完整保留跨平台与 Native 能力。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

浏览器原仅在 WASM 运行时返回 `OFSN_ERR_NOT_SUPPORTED (-5)`。实测表明 `never & { __brand: Msg }` 在 TS 5.9.3 会归约为 `never` 丢信息，且零参方法无参数位；同时需隔离 Web 与 Native TS 声明视图。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、Compiler / Generator 开发者、`OFSC` 开发者、契约作者及独立审计者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 DSL 注解、`VerifyIRPass` 单次校验、`ir.v2.1`/`idl.v2.1`/`openfsn-package.v1`/`package-api.v1` 扩展、纯净三槽 SDK（`ts/`、`js/`、`types/{default,web}/`）、`OfslWebUnsupported<Msg>` `this` 约束与四条件 `exports`。获 `accepted` 前禁改 `SPEC-DSL/IDL-IR/Compiler/SDK.md`。
## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

### dslAnnotationAndMultiBackend [1. DSL 注解、类级提取与 Schema 扩展]

在 `.ofsl.ts` 引入 `@ofsl.target_support web=<supported|degraded|gateway|unsupported> [web_reason="<原因>"]`（方法级覆盖服务级，与 `requires` 正交）。`foundation.ofsl.ts` 空类在 `Foundation` 类级标 `@ofsl.target_support web=supported`，`portable_api` 符号在 catalog 继承 `{ web: "supported" }`。多后端入口（`Database.open`/`Server.listen`/`HTTP.execute`）标 `degraded`/`gateway` 并在 `web_reason` 注明分支。`build-semantic-model.mjs` 用专用类级 JSDoc 提取器仅读 `export default abstract class` 紧邻注释块解析 service 级注解（禁混用全文件 `parsedSource.tags`）。仅 `VerifyIRPass`（`VIR-024`）校验一次：`web` 闭集，非 `supported` 必配 `1..256` B `web_reason`。`EmitIDLPass` 发射至 `ir.v2.1` 与 `idl.v2.1`（同步扩 `$defs/service.properties.attributes.targetSupport` 与 `$defs/attributes.targetSupport`），并扩 `openfsn-package.v1`/`directoryRoots`（允许 `web.types`）及 `package-api.v1`/`apiCatalog`（`SYMBOL_FIELDS` 允许可选 `targetSupport`）；Generator 禁重解析 DSL。

### webCompileTimeErrorAndViewIsolation [2. 双声明树、纯净三槽与多单元导出路径]

- **双声明树与 `this` 约束**：`tsc` 编译纯 `ts/`（不含 Web 锁死 `this`，保直连 `openfsn-src` 的 Native/Node TS 消费者）产出 `js/` + `types/default/`；`types/web/` 由生成器/声明转换器确定性注入 `this: OfslWebUnsupported<"<module>.<method> 不支持 Web 目标：<webReason>">` 派生，保留原返回类型（零参/多参报 `TS2684` 且保 `Parameters<>`）。唯一 `ts/` 保持 `Promise<T>`，WASM Core 返回 `-5` 兜底。
- **纯净三槽与多单元路径**：单模块根入口 `<SdkSurface>.{d.ts,js,ts}`（仅组合包 `@openfsn/ofstd` 根 `index.{d.ts,js,ts}`，统称 `<RootEntry>`）；组合包（`ofstd`/`network`）`./<unit>` 对齐 `./{types/web,types/default,ts,js}/units/<unit>/<SdkSurface>.{d.ts,ts,js}`，`./<unit>/types` 对齐 `./{types/web,types/default,ts,js}/units/<unit>/<SdkSurface>Types.{d.ts,ts,js}`（无 `*Types` 如 `foundation` 不生成）；`./assets` `Assets.d.ts` 与 support `.d.ts` 统一入 `types/{default,web}/`（禁入 `ts/`/`js/`）。四条件：`ofsl-web`/`browser`→`./types/web/...`+`./js/...`；`openfsn-src`→`"./ts/..."`（同步 `tsSdkRuntimeArtifacts.mjs:36-37`）；`default`→`./types/default/...`+`./js/...`。负向 `tsc` 覆盖锁定 `5.9.3`（`peerDependencies >=5.8.3`，下限归 full CI）。
## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 非 `never` `OfslWebUnsupported<Msg>` `this` 约束 + 条件 `exports` 视图隔离 + `package-api` + WASM `-5` | 是 | TS 5.9.3 报 `TS2684` 完整展示 `Msg`，零参/多参统一有效，不破坏 `Parameters<>` 且不误伤 Native TS 编译 | 需配置条件 `exports` 并维护两套 `.d.ts` 投影视图 | 唯一经实测消除 `never` 折叠、零参失灵与 Native 误杀的方案 |
| 原 `never & { __ofslWebUnsupportedError: Msg }` 挂载首参数 | 否 | 形式简单 | TS 5.9.3 自动归约为 `never` 丢弃 `Msg`，且零参方法无参数位可挂 | 已实测失效，必须废除 |
| 仅依赖 WASM 运行时返回 `-5` | 否 | 无需改编译器与模板 | 直到浏览器运行时才暴露错误，无法在 `tsc`/`OFSC` 编译期阻断 | 违背编译期显式报错目标 |
| 不区分 `exports` 条件直接在默认 `.d.ts` 注入阻断 | 否 | 单一 `.d.ts` 文件 | `OFSC` 或跨平台项目以默认条件编译 Native 代码时会被误杀报 `TS2684` | 破坏跨平台/Native 编译链路 |
## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

1. `tsc` 编译纯 `ts/` 出 `js/`+`types/default/`，派生 `types/web/` 报 `TS2684` 并输出 `webReason`，既不误伤 `openfsn-src`，又保 `Promise<T>`；
2. 根 `<RootEntry>` 与 `./units/<unit>/<SdkSurface>[Types]` 路径对齐实仓，`Assets.d.ts` 与 support `.d.ts` 归 `types/{default,web}/`。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

1. 打包器未启 `browser`/`ofsl-web` 时可能解析到默认 `.d.ts`；
2. 误读 `parsedSource.tags` 或漏配 `directoryRoots`/`SYMBOL_FIELDS` 会致 schema 校验失败。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

1. 在 `Plan0050` 负向 `tsc`（锁定 `5.9.3`；`peerDependencies >=5.8.3`）与 OFSC 校验 `ofsl-web`/`browser` 解析与四条件导出（同步 `tsSdkRuntimeArtifacts.mjs:36-37`），并留 Core `-5` 兜底；
2. `build-semantic-model.mjs` 仅读 `export default abstract class` 紧邻 JSDoc，四份 Schema 同步纳入门禁校验。
## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc0040-spec-sync-gate: 本 RFC 获维护者 `accepted` 前不得修改 `SPEC-DSL.md`、`SPEC-IDL-IR.md`、`SPEC-Compiler.md` 与 `SPEC-SDK.md`; bind=feature/rfc0040-target-support-spec
- policy/rfc0040-single-verify: `build-semantic-model.mjs` 须用类级 JSDoc 提取器仅读 `export default abstract class` 紧邻块（禁 `parsedSource.tags`）；仅 `VerifyIRPass`（`VIR-024`）校验一次，`ir.v2.1`/`idl.v2.1` 同步扩 `$defs/service.properties.attributes.targetSupport` 与 `$defs/attributes.targetSupport`，`foundation.ofsl.ts` `Foundation` 标 `all` 且 `portable_api` 继承 `"all"`，Generator 禁重解析 DSL; bind=feature/rfc0040-compiler-verify
- policy/rfc0040-web-compile-fail: `tsc` 编译纯 `ts/` 产出 `js/`+`types/default/`，`types/web/` 确定性注入 `OfslWebUnsupported<Msg>` `this` 约束并保留原返回类型（Core `-5` 兜底）；扩 `openfsn-package.v1`/`directoryRoots`（`web.types`）与 `package-api.v1`/`apiCatalog`（`SYMBOL_FIELDS` `targetSupport`）；根 `<RootEntry>`、组合包 `./units/<unit>/<SdkSurface>[Types]`（无 `*Types` 不生成）、`Assets.d.ts`/support `.d.ts` 归 `types/{default,web}/`，负向 `tsc` 覆盖锁定 `5.9.3`（`peerDependencies >=5.8.3`）; bind=feature/rfc0040-web-ts-projection
- policy/rfc0040-native-never-crippled: 严禁为迁就 Web 沙箱削减 Native 能力，多后端方法标 `degraded`/`gateway` 并在 `web_reason` 注明分支; bind=feature/rfc0040-web-ts-projection
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

已批准（`accepted 0.6.0`），待实施。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按已批准决策实施 `Plan0050` 注解解析、`VerifyIRPass` 单次校验、纯净三槽双声明树与四份 SPEC 同步。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

维护者已于 `2026-12-09T11:30:00+08:00` 正式批复 `RFC-0040` 为 `accepted`（放行 `Plan0050` 与四份 SPEC 同步）；代码实现、负向 `tsc` 测试与产品验收尚未实施。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.6.0 | 2026-12-09 | 维护者正式批复状态流转为 accepted（待实施），放行 Plan0050 与四份架构 SPEC 同步。
- 0.5.0 | 2026-12-09 | 闭环第 4 轮审校修订：对齐单模块 `<SdkSurface>` / 组合包 `ofstd` `index` `<RootEntry>` 与 `./units/<unit>/<SdkSurface>[Types]` 导出路径（无 `*Types` 如 `foundation` 不生成、`Assets.d.ts` 与 support `.d.ts` 归 `types/{default,web}/`）；明确 `tsc` 编译 `ts/` 出 `js/`+`types/default/` 并派生 `types/web/`；规范 `build-semantic-model.mjs` 类级 JSDoc 提取、`ir.v2.1`/`idl.v2.1`/`openfsn-package.v1`/`package-api.v1` 扩展及 `Foundation` `all` 继承。
- 0.4.0 | 2026-12-09 | 闭环第 3 轮审校修订：删除 Web 实现体返回 `Promise<never>` 错误表述，保持唯一 `ts/` 完整原始参数与真实返回类型 `Promise<T>`（Core `-5` 兜底）；落地 `ts/`/`js/`/`types/{default,web}/` 纯净三槽、`types/web/` 保留原返回类型与全路径四条件 `exports`（`openfsn-src` 同步 `tsSdkRuntimeArtifacts.mjs:36-37`）；负向 `tsc` 默认覆盖受管锁定 `5.9.3` 与 `peerDependencies >=5.8.3`（下限回归归 full CI）。
- 0.3.0 | 2026-12-08 | 闭环多版本执行深度审计 P1-4：修正附录及正文 `package.json` 嵌套条件 `exports`（`"default"` 指向 `./js/<SdkSurface>.{d.ts,js}`、`"openfsn-src"` 指向 `.ts`），明确负向 `tsc` 同时覆盖 `typescript@5.8.3` 与 `5.9.3`。
- 0.2.0 | 2026-12-08 | 闭环首轮独立审计 P0-1/P0-2：改用非 `never` `unique symbol` 接口 `this` 参数约束解决 TS 5.9.3 折叠与零参问题，补齐 Web/Native TS 视图条件隔离、实现体 `Promise<never>` 自编译与多后端方法分态语义。
- 0.1.0 | 2026-12-08 | 初版：提出 `@ofsl.target_support` 注解规范、`VerifyIRPass` 单次校验与 Web 端编译期显式报错决策。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc0040-target-support-spec: partial: 起草 RFC-0040 提案，待批准后同步四份架构 SPEC; type=doc; files=docs/rfc/RFC-0040-dsl-target-support-and-web-compile-time-errors.md; tests=docs/_tooling/plan/0050-target-support-web-compile-error-pipeline-plan.md
- feature/rfc0040-compiler-verify: pending: 扩展 Compiler 注解解析、VerifyIRPass 单次校验与 `idl.v2.1.schema.json`; type=code; files=docs/_tooling/plan/0050-target-support-web-compile-error-pipeline-plan.md; tests=docs/_tooling/plan/0050-target-support-web-compile-error-pipeline-plan.md
- feature/rfc0040-web-ts-projection: pending: 实现 Web TS SDK 编译期报错类型投影、package-api catalog 与负向 `tsc` 测试; type=code; files=docs/_tooling/plan/0050-target-support-web-compile-error-pipeline-plan.md; tests=docs/_tooling/plan/0050-target-support-web-compile-error-pipeline-plan.md

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0040-maintainer-approval: pass: 维护者于 2026-12-09 正式批复 RFC-0040 为 accepted，放行 Plan0050 与 SPEC 同步（尚未代表代码实现或运行验收通过）; covers=policy/rfc0040-spec-sync-gate,policy/rfc0040-single-verify,policy/rfc0040-web-compile-fail,policy/rfc0040-native-never-crippled; reviewed=OFSL-maintainer; datetime=2026-12-09T11:30:00+08:00
- test/rfc0040-reaudit-r3: pending: 已完成第 3 轮审校修订（纯净三槽、唯一 ts 实现体保留原始参数与真实返回类型、全路径四条件 exports 与受管 TS 版本口径），待独立审计员复核; covers=policy/rfc0040-spec-sync-gate,policy/rfc0040-single-verify,policy/rfc0040-web-compile-fail,policy/rfc0040-native-never-crippled; reviewed=OFSL-engineer; datetime=2026-12-09T08:00:00+08:00
- test/rfc0040-deep-audit-r2: pending: 已按多版本执行深度审计完成 P1-4（修正条件 exports 契约并覆盖 TS 5.8.3/5.9.3 负向验证）优化，待定向复核; covers=policy/rfc0040-spec-sync-gate,policy/rfc0040-single-verify,policy/rfc0040-web-compile-fail,policy/rfc0040-native-never-crippled; reviewed=OFSL-engineer; datetime=2026-12-08T11:30:00+08:00
- test/rfc0040-audit-r1-fix: pending: 已针对首轮独立审计 P0/P1/P2 完成修订，待原独立审计员定向复核; covers=policy/rfc0040-spec-sync-gate,policy/rfc0040-single-verify,policy/rfc0040-web-compile-fail,policy/rfc0040-native-never-crippled; reviewed=OFSL-engineer; datetime=2026-12-08T09:45:00+08:00
- test/rfc0040-proposal-draft: pending: 已起草 RFC-0040 并与 Plan0050 对齐，待维护者审批及编码后验证; covers=policy/rfc0040-spec-sync-gate,policy/rfc0040-single-verify,policy/rfc0040-web-compile-fail,policy/rfc0040-native-never-crippled; reviewed=OFSL-engineer; datetime=2026-12-08T09:10:00+08:00

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

[TypeScript `this` Parameters](https://www.typescriptlang.org/docs/handbook/2/functions.html#declaring-this-in-a-function)；[Node.js Conditional Exports](https://nodejs.org/api/packages.html#conditional-exports)。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

[SPEC-DSL](../architecture/SPEC-DSL.md)；[SPEC-IDL-IR](../architecture/SPEC-IDL-IR.md)；[SPEC-Compiler](../architecture/SPEC-Compiler.md)；[SPEC-SDK](../architecture/SPEC-SDK.md)；[Plan0050](../_tooling/plan/0050-target-support-web-compile-error-pipeline-plan.md)。
## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### syntaxAndTypeExample [1. 非 `never` `this` 约束（示意，非规范）]

```ts
declare const __ofslWebUnsupportedBrand: unique symbol;
export interface OfslWebUnsupported<Msg extends string> { readonly [__ofslWebUnsupportedBrand]: Msg; }
// types/web/<RootEntry>.d.ts（由 types/default 注入派生，TS 5.9.3 报 TS2684）：
static connectTcp(this: OfslWebUnsupported<'network.connectTcp 不支持 Web 目标：...'>, host: string, port: number): Promise<TcpConnection>;
// ts/<RootEntry>.ts 不含 Web 锁死 this，保持完整参数与 Promise<TcpConnection>
```

### multiUnitExportsLayout [2. 纯净三槽四条件 `exports`（示意，非规范）]

根 `<RootEntry>`（单模块 `<SdkSurface>`、`@openfsn/ofstd` `index`）；组合包 `./units/<unit>/<SdkSurface>[Types]`（无 `*Types` 如 `foundation` 不生成）；`Assets.d.ts` 与 support `.d.ts` 归 `types/{default,web}/`：
```json
"exports": {
  ".": {"ofsl-web":{"types":"./types/web/<RootEntry>.d.ts","default":"./js/<RootEntry>.js"},"browser":{"types":"./types/web/<RootEntry>.d.ts","default":"./js/<RootEntry>.js"},"openfsn-src":"./ts/<RootEntry>.ts","default":{"types":"./types/default/<RootEntry>.d.ts","default":"./js/<RootEntry>.js"}},
  "./<unit>": {"ofsl-web":{"types":"./types/web/units/<unit>/<SdkSurface>.d.ts","default":"./js/units/<unit>/<SdkSurface>.js"},"browser":{"types":"./types/web/units/<unit>/<SdkSurface>.d.ts","default":"./js/units/<unit>/<SdkSurface>.js"},"openfsn-src":"./ts/units/<unit>/<SdkSurface>.ts","default":{"types":"./types/default/units/<unit>/<SdkSurface>.d.ts","default":"./js/units/<unit>/<SdkSurface>.js"}},
  "./<unit>/types": {"ofsl-web":{"types":"./types/web/units/<unit>/<SdkSurface>Types.d.ts","default":"./js/units/<unit>/<SdkSurface>Types.js"},"browser":{"types":"./types/web/units/<unit>/<SdkSurface>Types.d.ts","default":"./js/units/<unit>/<SdkSurface>Types.js"},"openfsn-src":"./ts/units/<unit>/<SdkSurface>Types.ts","default":{"types":"./types/default/units/<unit>/<SdkSurface>Types.d.ts","default":"./js/units/<unit>/<SdkSurface>Types.js"}}
}
```