---
id: openfsn-tooling-codegen-kit-extraction-plan
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: _tooling
version: "1.5"
datetime: "2026-09-30T12:47:49+08:00"
---

# title [OpenFSN Codegen Kit 抽包与 OFSUI 接入开发方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本方案把 OFSL 已验证的 schema、registry、模板契约、artifact check、CI profile、matrix / smoke 编排基础设施抽成通用 NPM 包 `@openfsn/codegen-kit`，供 OFSUI 引入并在其自身仓库实现 Windows 窗口 UI 代码生成链路；`@openfsn/codegen-kit` 不接管 OFSL consumer 资产消费职责。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级开发入口 |
| `relatedPlans` | 与 OFSL 既有计划的关系 |
| `overview` | 目的、背景、读者与边界 |
| `scope` | 抽包覆盖范围与非目标 |
| `currentState` | 当前可复用基础设施 |
| `packageModel` | 通用 NPM 包边界、API 与 CLI |
| `ofsuiIntegrationModel` | OFSUI 需要自建的 UI 语义层 |
| `implementationPlan` | 分阶段执行步骤 |
| `validationCommands` | 每阶段验证命令和通过条件 |
| `timeline` | 里程碑与交付物 |
| `risks` | 风险与缓解 |
| `featureList` | 可追踪交付物 |
| `structuredRules` | 执行硬约束 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前阶段与进度 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](../../development/README.md)

## relatedPlans [相关方案]
> 要求：列出与本文相邻的执行方案，并说明本文与这些方案的分工。

| 方案 | 定位 | 与本文关系 |
|---|---|---|
| [0005-main-pipeline-implementation-hardening-plan.md](0005-main-pipeline-implementation-hardening-plan.md) | OFSL 主链路实现加固 | 本文复用其已模块化的 compiler / generator / artifact / CI 经验，但不复用 OFSL 语义本体 |
| [0008-ofsl-consumer-package-and-native-delivery-plan.md](0008-ofsl-consumer-package-and-native-delivery-plan.md) | OFSL consumer kit 与 Native 交付 | 本文与其相邻且不得重叠：`@openfsn/ofsl-consumer-kit` 处理 `ofsl-consumer-manifest@1`、SDK route、capability status、Native asset 校验 / 复制和 `ofsl-consumer` CLI；`@openfsn/codegen-kit` 只处理通用代码生成基础设施 |
| `OpenFSN-UI` 后续计划 | OFSUI Windows UI codegen 落地 | OFSUI 侧必须另建 UI IR / IDL / target / smoke，本计划只定义可复用基础包与接入边界 |

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

OFSUI 需要生成 Windows 窗口 UI 代码，但不应重写 OFSL 已验证过的通用生成基础设施。本文把可复用能力抽成独立 NPM 包的执行路径写清楚：OFSL 提供通用工具包，OFSUI 只实现 UI 领域契约、Windows target 模板和 UI 验收。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSL 当前已有 `DSL -> IR -> IDL -> Generator -> dist/sdk -> tests/audit` 主链路，并已落地 schema 校验、registry、模板 `READS_FIELDS` 契约、artifact check、matrix runner、consumer package 与离线 smoke。用户明确要求复用这些可通用工程能力，避免在 OFSUI 重写；其中 consumer manifest、SDK route 与 Native asset 语义已由 `@openfsn/ofsl-consumer-kit` 承担，本文不得把这些职责并入 `@openfsn/codegen-kit`。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 工具链维护者、OFSUI codegen 维护者、OpenFSN 包维护者和 AI 协作代理。读者应能据此拆出 `@openfsn/codegen-kit`、让 OFSL 回接验证不回退，并在 OFSUI 引入该包建立 Windows UI 生成闭环。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

| 覆盖 | 不覆盖 |
|---|---|
| 通用 schema / registry / template / artifact / CI / smoke 编排工具包抽取 | OFSUI 窗口 UI 语义设计的最终形态 |
| OFSL 回接到新包后的不回退验证 | 在 OFSL 仓库实现 OFSUI generator |
| OFSUI 引入 `@openfsn/codegen-kit` 的文件结构和验收门禁 | 复用 OFSL C ABI、crypto、Native/WASM 语义本体 |
| 通用 tarball / fresh-install / fixture / 命令编排能力 | `@openfsn/ofsl-consumer-kit` 的 `ofsl-consumer-manifest@1`、SDK route、capability status、Native asset sha256 校验 / 复制和 `ofsl-consumer` CLI |
| 跨仓包边界、API、CLI、测试和风险 | 发布到公网 npm 的凭据或发布流程 |

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 范围 | 动作 | 说明 |
|---|---|---|
| `packages/codegen-kit/` 或公共工具仓同名包 | 新增 | 第一版通用 NPM 包源码 |
| `packages/codegen-kit/src/schema/**` | 新增 | JSON schema 校验与关键字覆盖工具 |
| `packages/codegen-kit/src/registry/**` | 新增 | target / module registry 加载与闭合检查 |
| `packages/codegen-kit/src/template/**` | 新增 | EJS 受控渲染、模板头解析、`READS_FIELDS` 契约检查 |
| `packages/codegen-kit/src/artifact/**` | 新增 | artifact plan、write / check、缺失产物 fail-fast |
| `packages/codegen-kit/src/ci/**` | 新增 | profile runner、stage 计时、fail-fast |
| `packages/codegen-kit/src/process/**` | 新增 | `shell:false` 子进程与 subprocess JSON 协议 |
| `packages/codegen-kit/src/smoke/**` | 新增 | 通用离线 fixture、tarball fresh install 与命令编排辅助；不得读取或生成 OFSL consumer manifest，不得校验 / 复制 Native asset |
| `packages/codegen-kit/bin/openfsn-codegen.js` | 新增 | 跨仓 CLI |
| `scripts/schema/**`、`scripts/generator/**`、`scripts/ci/**` | 改造 | OFSL 内部脚本逐步改为调用 `@openfsn/codegen-kit`，保持 CLI 兼容 |
| `OpenFSN-UI` / OFSUI 仓库 | 后续改造 | 引入包并新增 UI schema、registry、templates、smoke |

## currentState [当前事实]
> 要求：用当前 checkout 的事实说明现状，避免空泛结论。

| 能力 | 当前 OFSL 入口 | 复用判断 |
|---|---|---|
| schema 校验 | `scripts/schema/validate-ofsl-schemas.mjs`、`ofsl/schema/**` | 可抽成通用 schema validator，OFSUI 换自己的 UI schema |
| registry 加载 | `scripts/generator/load-sdk-targets.mjs`、`ofsl/registry/sdk-targets.json`、`modules.json` | 可抽加载和闭合检查模式，字段名需通用化 |
| 模板渲染 | `scripts/generator/lib/template-renderer.mjs`、`expand-templates.mjs` | 可直接抽工具层，模板内容不可复用 |
| 模板契约 | `scripts/generator/check-template-contracts.mjs`、`generator/src/idlc-schema-map.json` | 强烈复用，OFSUI 模板也应声明读取字段 |
| artifact check | `scripts/generator/lib/artifact-checker.mjs` | 可直接抽通用 write / check |
| CI profile | `scripts/ci/ofsl-ci.mjs` | 可抽 profile runner，具体 stages 由 OFSL / OFSUI 各自定义 |
| matrix runner | `tests/framework/matrix-runner.mjs`、`adapters/subprocess-json.mjs` | 可抽 adapter 协议与 runner 骨架，OFSUI 自定义 UI adapters |
| pack / offline smoke | `scripts/sdk/pack.mjs`、`export-offline-smoke.mjs`、`repro-offline-smoke.mjs` | 只可抽 tarball install、fresh-install fixture 与命令编排模式；SDK 语义、OFSL consumer manifest 与 Native asset 语义不可复用 |
| OFSL IDL / IR | `ofsl/ir/**`、`ofsl/idl/**` | 只借鉴分层，不能直接用于 UI |

## packageModel [包模型]
> 要求：说明独立包命名、边界、API 和 CLI。

### packageName [包名]
> 要求：明确包名和命名理由。

| 包名 | 决策 | 论证 |
|---|---|---|
| `@openfsn/codegen-kit` | MUST 使用 | 语义中立，可被 OFSL、OFSUI 和未来 OpenFSN 生成链路共用 |
| `@openfsn/ofsl-codegen-kit` | MUST NOT 使用 | 名称绑定 OFSL，会污染 OFSUI 引入边界 |
| `@openfsn/ofsui-codegen-kit` | MUST NOT 作为通用包 | 可作为 OFSUI 自己的 generator 包名，但不是本次抽包目标 |

### publicApi [公共 API]
> 要求：定义第一版稳定 API，不暴露 OFSL 私有路径。

| API | 输入 | 输出 | 用途 |
|---|---|---|---|
| `loadJsonFile(path)` | 文件路径 | JSON object | 统一读取和错误诊断 |
| `validateJsonBySchema(options)` | schema、data、cwd | validation result | schema / registry / manifest 校验 |
| `loadRegistry(options)` | registry path、schema path | registry object | target / module 注册表加载 |
| `checkRegistryClosure(options)` | registry、modules、adapters | diagnostics | 闭合检查 |
| `parseTemplateHeader(path)` | EJS 模板 | header metadata | 读取 `OUTPUT_PATH`、`READS_FIELDS` 等 |
| `checkTemplateContracts(options)` | template root、schema map | diagnostics | 模板与字段 map 双向闭合 |
| `renderTemplates(options)` | templates、context、outDir | artifact plan | 受控模板渲染 |
| `checkGeneratedArtifacts(options)` | artifact plan、mode | diff / status | `write` / `check` 双模式 |
| `runCiProfile(options)` | stages、cwd、runner | result | fast / full gate 编排 |
| `runSubprocessJson(options)` | command、args、cwd | JSON result | matrix / smoke 子进程协议 |
| `createOfflineSmokeFixture(options)` | packages、fixture dir、commands | fixture descriptor | 创建通用 fresh-install fixture 并编排命令；不生成 `ofsl-consumer-manifest@1`，不选择 SDK route，不校验或复制 Native asset |

### cli [CLI]
> 要求：定义跨仓稳定命令面。

```bash
openfsn-codegen validate-schema --schema ./schema/*.json --data ./registry/*.json
openfsn-codegen check-registry --registry ./registry/ui-targets.json --modules ./registry/modules.json
openfsn-codegen check-template-contracts --templates ./generator/templates --schema-map ./generator/schema-map.json
openfsn-codegen render --templates ./generator/templates --schema-map ./generator/schema-map.json --context ./generator/context.json --out-dir ./dist/generated
openfsn-codegen check-artifacts --plan ./dist/artifact-plan.json
openfsn-codegen ci --profile fast
openfsn-codegen smoke:offline --fixture ./examples/offline-smoke
```

`render` 只做受控模板渲染：调用方必须显式传入 templates、schema-map 与 context；`win32_cpp`、UI target 选择、UI IR / IDL 解释由 OFSUI registry、wrapper 与模板拥有，`@openfsn/codegen-kit` 不内置这些语义。

### packageRules [包边界规则]
> 要求：说明包不应承担的职责。

| 规则 | 判定 |
|---|---|
| MUST NOT 引入 OFSL C ABI、crypto、WASM 或 SDK target 语义 | 包内不能出现 `ofsn_*` 领域逻辑 |
| MUST NOT 复制或接管 `@openfsn/ofsl-consumer-kit` 职责 | 包内不能定义 `ofsl-consumer-manifest@1`、SDK route 选择、capability status、Native asset sha256 校验 / 复制或 `ofsl-consumer` CLI |
| MUST NOT 定义 OFSUI window / control / layout 语义 | UI 语义由 OFSUI schema 和 generator 定义 |
| MUST 暴露 ESM API 与 CLI | OFSL / OFSUI 均可消费 |
| MUST 默认 `shell:false` | Windows 特例必须显式封装 |
| MUST 支持 dry-run / check 模式 | 用于 CI 和生成产物一致性检查 |

## ofsuiIntegrationModel [OFSUI 接入模型]
> 要求：说明 OFSUI 需要自己实现的文件结构和语义层。

| OFSUI 文件 / 目录 | 动作 | 说明 |
|---|---|---|
| `ofsui/schema/ui-ir.v1.schema.json` | 新增 | UI 编译器内部中间层 schema |
| `ofsui/schema/ui-idl.v1.schema.json` | 新增 | Generator 稳定输入 schema |
| `ofsui/registry/ui-targets.json` | 新增 | `win32_cpp`、`winui3`、`webview2`、`preview_html` 等 target |
| `ofsui/registry/verify-ui-ir-rules.json` | 新增 | UI IR fail-fast 规则 |
| `ofsui/registry/modules.json` 或 `apps.json` | 新增 | 可生成窗口 / 应用清单 |
| `generator/templates/win32_cpp/**` | 新增 | Windows 窗口代码模板 |
| `scripts/compiler/**` | 新增 | UI DSL / Spec -> UI IR / IDL |
| `scripts/generator/**` | 新增薄 wrapper | 调用 `@openfsn/codegen-kit` |
| `tests/ui-smoke/**` | 新增 | 生成、编译、启动窗口、截图 / geometry / JSON 回传 |

OFSUI 的最小生成链路：

```text
ofsui/dsl/windows/main.ofsui.ts
  -> ofsui/ir/windows/main.ir.json
  -> ofsui/idl/windows/main.json
  -> generator/templates/win32_cpp/**
  -> dist/windows/<app>/**
  -> tests/ui-smoke/windows/**
```

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### phase0Plan [P0 文档与边界冻结]

- [x] 新增本文档，固定 `@openfsn/codegen-kit` 的包边界、非目标、OFSUI 接入模型和验收口径。
- [x] 在 OFSUI 仓库重写对应 P4 计划文档，声明 UI IR / IDL / Windows target 不属于 OFSL。
- [x] 确认通用包落点：优先在 OFSL 当前仓 `packages/codegen-kit` 启动，稳定后可迁入 OpenFSN 公共工具仓。

### phase1ExtractPackage [P1 抽出通用包骨架]

- [x] 新建 `packages/codegen-kit/package.json`，包名 `@openfsn/codegen-kit`，`type: module`，暴露 `exports` 与 `bin.openfsn-codegen`。
- [x] 从 OFSL 脚本抽出无 OFSL 语义的 JSON 读取、路径归一、诊断、hash、subprocess 工具。
- [x] 抽出 schema validator，并为 schema keyword 覆盖补单测。
- [x] 抽出 template header parser、template renderer、template contract checker。
- [x] 抽出 artifact planner / checker，支持 `write` 与 `check`。
- [x] 抽出 CI profile runner，stage 列表由调用方传入。
- [x] 新增 `packages/codegen-kit/test/**`，覆盖 Windows 路径、越界路径、缺失 artifact、模板字段漂移。

### phase2OfslBackConnect [P2 OFSL 回接验证]

- [x] 将 `scripts/schema/validate-ofsl-schemas.mjs` 改为调用 `@openfsn/codegen-kit` schema API。
- [x] 将 `scripts/generator/check-template-contracts.mjs` 改为调用 `@openfsn/codegen-kit` template contract API。
- [x] 将 `scripts/generator/lib/artifact-checker.mjs` 逻辑迁入包后保留 OFSL wrapper。
- [x] 将 `scripts/ci/ofsl-ci.mjs` 改为使用通用 profile runner，保持 `npm run ci` / `ci:fast` 命令不变。
- [x] 跑 OFSL focused gates，确保生成产物无行为回退。

### phase3PackAndConsume [P3 打包与本地消费]

- [x] 将 `@openfsn/codegen-kit` 加入 root workspace。
- [x] 新增 `pack:codegen-kit` 或纳入通用 `pack:tooling`，生成 `dist/_artifacts/openfsn-codegen-kit-<version>.tgz`；不得挂到 `pack:sdk`，避免把 codegen kit 误解为 SDK 交付物。
- [x] 新增包级 README，说明 OFSL 与 OFSUI 的边界。
- [x] 新建临时消费 fixture，仅安装 tgz 并运行 `openfsn-codegen validate-schema`、`check-template-contracts`、`ci --profile fast`。

### phase4OfsuiIntegration [P4 OFSUI 接入]

- [x] 在 OFSUI `package.json` 增加对 `@openfsn/codegen-kit` 的依赖。
- [x] 在 OFSUI 新增 `ofsui/schema/ui-ir.v1.schema.json` 与 `ui-idl.v1.schema.json`。
- [x] 在 OFSUI 新增 `ofsui/registry/ui-targets.json`，第一版只启用 `win32_cpp`。
- [x] 在 OFSUI 新增 `generator/templates/win32_cpp/**` 最小窗口模板。
- [x] 在 OFSUI 新增 `scripts/generator/generate-ui.mjs` 薄 wrapper，调用 `@openfsn/codegen-kit`。
- [x] 在 OFSUI 新增 `npm run check:generator`、`check:template-contracts`、`test:ui-smoke`。
- [x] 生成最小 Windows 窗口代码并跑编译 / 启动 smoke；当前生成、结构 smoke、临时 w64devkit 编译 / 启动和 geometry JSON 回传均通过。

### phase5Acceptance [P5 跨仓验收闭环]

- [x] OFSL：`npm run ci:fast` 通过。
- [x] OFSL：`npm run test:consumer-kit` 通过，确认既有 consumer kit 不被 codegen kit 抽包破坏。
- [x] OFSL：`@openfsn/codegen-kit` tgz fresh install smoke 通过。
- [x] OFSUI：仅通过 `@openfsn/codegen-kit` tarball 依赖运行 UI codegen，不 import OFSL sibling 源码或根脚本。
- [x] OFSUI：Windows UI 生成、编译、启动、截图 / geometry / JSON 回传至少一种可审计证据通过；当前临时 w64devkit 编译 / 启动和 runtime geometry JSON 回传通过。

## validationCommands [验证命令]
> 要求：仅以描述性文本记录读者应自行执行哪些验证命令及预期结果。本节为纯说明，引擎不执行、不解析、不联网，不得演化为可执行槽位。每行写明验证目的与对应命令文本。

| 阶段 | 命令 | 预期 |
|---|---|---|
| P1 | `node --test packages/codegen-kit/test/*.test.mjs` | codegen kit 单测通过 |
| P2 | `npm run validate:schema` | OFSL schema wrapper 行为不变 |
| P2 | `npm run check:generator-template-contracts` | 模板契约检查不回退 |
| P2 | `npm run check:generator` | 生成产物 check 无漂移 |
| P2 | `npm run ci:fast` | OFSL fast gate 通过 |
| P3 | `npm run pack:codegen-kit` 或 `npm run pack:tooling -- --package codegen-kit` | 产出 tooling tgz，且不进入 SDK 交付面 |
| P3 | `npm install <openfsn-codegen-kit.tgz>` | fresh install 成功 |
| P4 | `npm run check:template-contracts`（OFSUI） | OFSUI 模板字段闭合 |
| P4 | `npm run check:generator`（OFSUI） | UI 生成产物无漂移 |
| P4 | `npm run test:ui-smoke`（OFSUI） | Windows UI smoke 通过 |

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| P0 | 文档与边界冻结 | 当前切片 | 本文档与 README 路由 |
| P1 | 抽出 `@openfsn/codegen-kit` 骨架 | 1 个实现切片 | package、API、CLI、单测 |
| P2 | OFSL wrapper 回接 | 1 个实现切片 | schema / template / artifact / CI wrapper 与 focused gates |
| P3 | 包化与 fresh install smoke | 1 个验收切片 | tgz、fixture、离线验证 |
| P4 | OFSUI 引入并生成最小 Windows UI | 1-2 个实现切片 | UI schema、registry、template、smoke |
| P5 | 跨仓闭环验收 | 1 个验收切片 | OFSL fast gate、OFSUI UI smoke、fresh install proof |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| 抽包带入 OFSL 语义 | OFSUI 引入后边界污染 | 包内禁止 `ofsn_*`、crypto、C ABI、WASM 特定逻辑 |
| 一次性替换 OFSL 主链路 | 现有 gate 回退 | P2 只做 wrapper 回接，每步跑 focused gates |
| OFSUI UI 语义未定 | 抽包被 UI 设计阻塞 | 通用包只抽基础设施，UI schema / target 后置 |
| Windows UI smoke 不稳定 | 无法稳定验收 | 第一版允许 geometry / JSON 回传，截图作为增强 |
| 包落点不清 | 后续跨仓复用困难 | 先在 OFSL workspace 验证，稳定后迁公共工具仓或发布内部包 |
| NPM install / cache 环境差异 | fresh install 失败 | smoke 使用显式临时目录和锁定 tarball |
| 模板契约过于 OFSL 化 | OFSUI 字段无法表达 | schema map 字段命名改为通用 `schemaMap` / `readsFields` |
| consumer kit 职责被 codegen kit 误接管 | OFSL 消费入口分裂，OFSUI / OFSC route 与 asset 行为不一致 | 将 `ofsl-consumer-manifest@1`、SDK route、capability status、Native asset sha256 校验 / 复制和 `ofsl-consumer` CLI 明确绑定到 `@openfsn/ofsl-consumer-kit` |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/codegen-kit-extraction-plan: done: 通用 codegen kit 抽包与 OFSUI 接入执行方案落档; type=doc; files=docs/_tooling/plan/0009-openfsn-codegen-kit-extraction-plan.md; tests=docs/_tooling/plan/0009-openfsn-codegen-kit-extraction-plan.md
- feature/codegen-kit-package: done: 已新增 `@openfsn/codegen-kit` NPM 包与 `openfsn-codegen` CLI; type=code; files=packages/codegen-kit; tests=packages/codegen-kit/test
- feature/schema-registry-tooling: done: 已抽出 schema validator 与 registry closure 工具，并回接 OFSL schema gate; type=code; files=packages/codegen-kit/src/schema,packages/codegen-kit/src/registry,scripts/schema/validate-ofsl-schemas.mjs; tests=packages/codegen-kit/test,ofsl/schema
- feature/template-artifact-tooling: done: 已抽出模板契约、受控渲染与 artifact check，并回接 OFSL template / artifact wrapper; type=code; files=packages/codegen-kit/src/template,packages/codegen-kit/src/artifact,scripts/generator/check-template-contracts.mjs,scripts/generator/lib/artifact-checker.mjs; tests=packages/codegen-kit/test,generator/templates
- feature/ci-smoke-tooling: done: 已抽出 CI profile runner、subprocess JSON 与通用离线 smoke 工具，并通过 tgz fresh install smoke; type=code; files=packages/codegen-kit/src/ci,packages/codegen-kit/src/process,packages/codegen-kit/src/smoke,scripts/tooling/pack-codegen-kit.mjs; tests=packages/codegen-kit/test,scripts/tooling/pack-codegen-kit.mjs
- feature/ofsl-backconnect: done: OFSL wrapper 已回接 `@openfsn/codegen-kit` 且 `ci:fast` 通过; type=code; files=scripts/schema,scripts/generator,scripts/ci,package.json; tests=scripts/ci/ofsl-ci.mjs,tests/executable-contracts
- feature/ofsui-codegen-integration: done: OFSL 侧已记录 OFSUI 接入 `@openfsn/codegen-kit` 的跨仓验收结论；OFSUI 仓库侧完成 UI IR / IDL、`win32_cpp`、模板、生成 wrapper、artifact check、结构 smoke、native 编译 / 启动和 geometry JSON 回传; type=doc; files=docs/_tooling/plan/0009-openfsn-codegen-kit-extraction-plan.md; tests=docs/_tooling/plan/0009-openfsn-codegen-kit-extraction-plan.md

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/codegen-kit-domain-neutral: `@openfsn/codegen-kit` 不得包含 OFSL C ABI、crypto、WASM 或 SDK target 语义; bind=feature/codegen-kit-package,feature/schema-registry-tooling,feature/template-artifact-tooling
- policy/consumer-kit-boundary: consumer manifest、SDK route、capability status、Native asset 校验 / 复制和 `ofsl-consumer` CLI 只属于 consumer kit; bind=feature/codegen-kit-package,feature/ci-smoke-tooling
- policy/smoke-tooling-generic-only: `smoke/**` 只做 tarball、fresh-install、fixture 和命令编排，不实现 OFSL consumer 语义; bind=feature/ci-smoke-tooling
- policy/tooling-pack-not-sdk: `@openfsn/codegen-kit` 只走 `pack:codegen-kit` 或 `pack:tooling`，不得挂入 `pack:sdk`; bind=feature/codegen-kit-package
- policy/render-controlled-only: `openfsn-codegen render` 只按调用方传入的 templates / schema-map / context 渲染; bind=feature/template-artifact-tooling,feature/ofsui-codegen-integration
- policy/ofsui-owns-ui-semantics: UI DSL / UI IR / UI IDL / Windows target / UI smoke 必须在 OFSUI 仓库定义; bind=feature/ofsui-codegen-integration
- policy/wrapper-compatibility: OFSL 现有 npm scripts 名称和外部行为在 P2 回接后必须保持兼容; bind=feature/ofsl-backconnect
- policy/template-contract-required: OFSL 与 OFSUI 模板都必须声明读取字段并通过模板契约检查; bind=feature/template-artifact-tooling,feature/ofsl-backconnect,feature/ofsui-codegen-integration
- policy/no-silent-artifact-drift: 生成产物 `--check` 模式必须对缺失或漂移产物失败; bind=feature/template-artifact-tooling,feature/ofsl-backconnect,feature/ofsui-codegen-integration
- policy/no-sibling-source-dependency: OFSUI 接入时不得依赖 OFSL sibling 源码或根脚本，只能依赖 NPM 包、CLI 或显式 tarball; bind=feature/ofsui-codegen-integration
- policy/subprocess-no-shell-default: 通用包中的子进程默认必须 `shell:false`，Windows 特例必须通过明确 argv 封装; bind=feature/ci-smoke-tooling
- policy/fresh-install-proof: `@openfsn/codegen-kit` 必须有 fresh install smoke，证明脱离 OFSL 源码可用; bind=feature/codegen-kit-package,feature/ci-smoke-tooling

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### postImplementation20260930 [2026-09-30 实施后回归验收]
- test/codegen-kit-tooling-regression-2026-09-30: pass: `npm run ci:tooling` 显式使用 `OPENFSN_CODEGEN_KIT_ARTIFACT_DIR=temp/ci-tooling-final-1790741831965/artifacts`，20 stages exit 0（81.777s）；codegen-kit 25/25、executable contracts 21/21、schema 72 JSON files/15 schemas、template contracts 28、SDK registry 26 modules、`check:generator` 431 artifacts/14 modules 均通过；pack 实际生成 `openfsn-codegen-kit-0.8.0.tgz`; tests=packages/codegen-kit/test,ofsl/schema,generator/templates,scripts/tooling/pack-codegen-kit.mjs,scripts/ci/ofsl-ci.mjs,tests/executable-contracts; covers=policy/tooling-pack-not-sdk; reviewed=Codex-main+audit-doc-binding; datetime=2026-09-30T12:58:35+08:00
### historicalRecords [既有验收记录]
- test/ofsui-codegen-native-smoke: pass: OFSUI P4 接入已完成；`check:schemas`、`check:template-contracts`、包级 `test`、`codegen:generate`、`check:generator`、`test:ui-smoke` 均 exit 0；临时 w64devkit `g++ 16.1.0` 编译并启动生成程序 exit 0，runtime geometry JSON 回传通过; covers=policy/ofsui-owns-ui-semantics,policy/no-sibling-source-dependency,policy/render-controlled-only,policy/template-contract-required,policy/no-silent-artifact-drift; reviewed=Codex; datetime=2026-07-01T17:48:18+08:00
- test/codegen-kit-ofsl-p1-p3: pass: OFSL P1-P3 完成；包测 14 pass，schema/template/generator/consumer-kit/pack/fresh-install/ci:fast 均 exit 0; covers=policy/codegen-kit-domain-neutral,policy/consumer-kit-boundary,policy/smoke-tooling-generic-only,policy/tooling-pack-not-sdk,policy/render-controlled-only,policy/wrapper-compatibility,policy/template-contract-required,policy/no-silent-artifact-drift,policy/subprocess-no-shell-default,policy/fresh-install-proof; reviewed=Codex; datetime=2026-07-01T17:09:30+08:00
- test/codegen-kit-boundary-repair: pass: 已收窄 codegen kit 与 consumer kit 边界，consumer manifest / route / Native asset 不进 codegen kit; covers=policy/consumer-kit-boundary,policy/smoke-tooling-generic-only,policy/tooling-pack-not-sdk,policy/render-controlled-only; reviewed=Codex; datetime=2026-07-01T12:00:00+08:00
- test/codegen-kit-plan-created: pass: 本执行方案已落入 `docs/_tooling/plan/0009-openfsn-codegen-kit-extraction-plan.md`，明确可复用清单、抽包 API、OFSUI 接入模型与验收命令; covers=policy/codegen-kit-domain-neutral,policy/ofsui-owns-ui-semantics; reviewed=Codex; datetime=2026-07-01T00:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active；OFSL 侧 P1-P3 已完成，P4 OFSUI 接入、native 编译 / 启动 smoke 与 P5 跨仓验收闭环已完成。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是保持 OFSL 侧 codegen kit 抽包、wrapper 回接、tooling pack、OFSUI 接入和跨仓验收证据闭合。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成：可复用能力盘点、包边界、consumer kit 职责隔离、`@openfsn/codegen-kit` 包、OFSL schema / template / artifact / CI wrapper 回接、tooling tgz 打包、fresh install CLI smoke、`ci:fast` 验收、OFSUI `packages/ofsui-codegen` 接入、Windows native 编译 / 启动 smoke 与 runtime geometry JSON 回传。后续仅剩可选工程化：把临时 w64devkit 证据固化进 CI 工具链。2026-09-30（实施后 pack 回归补充）：tooling pack 使用单一入口和 `temp` staging；同字节既有 tarball 只读复用、异字节拒绝覆盖，保留历史 manifest。默认 codegen-kit 0.8.0 canonical archive 被历史 manifest guard 拒绝；仅显式 `OPENFSN_CODEGEN_KIT_ARTIFACT_DIR=temp/ci-tooling-final-1790741831965/artifacts` 的最终 `ci:tooling` 20 stages exit 0（81.777s）证明该受控路径通过，不构成默认路径无条件绿。tooling 0.8.0 与产品 `VERSION=1.0.0` 分离；未恢复 frozen SDK target，本记录不宣称 release GO。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.5 | 2026-09-30 | 记录实施后 tooling pack 回归证据与版本边界；frontmatter 的 version/datetime 仅作最小同步，因为 `aiaudit doc update` 表单未提供 frontmatter 字段。
- 1.4 | 2026-07-01 | 补齐 OFSUI Windows native 编译 / 启动 smoke 和 P5 跨仓验收闭环。
- 1.3 | 2026-07-01 | 同步 OFSUI `packages/ofsui-codegen` 接入、结构 smoke 通过和 Windows native 编译器阻塞边界。
- 1.2 | 2026-07-01 | 完成 OFSL 侧 `@openfsn/codegen-kit` 抽包、wrapper 回接、tooling pack、fresh install smoke 与 `ci:fast` 验收；记录 OFSUI 接入 blocked 边界。
- 1.1 | 2026-07-01 | 收窄 `@openfsn/codegen-kit` 与 `@openfsn/ofsl-consumer-kit`、smoke 编排、tooling pack、CLI render 的职责边界。
- 1.0 | 2026-07-01 | 首版：新增 OpenFSN 通用 codegen kit 抽包与 OFSUI 接入执行方案。
