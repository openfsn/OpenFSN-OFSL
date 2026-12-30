---
id: ofsl-low-risk-ts-contract-closure-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: _tooling
version: "1.40"
datetime: "2026-07-23T11:34:29+08:00"
---

# title [OFSL 低风险 TS 契约闭环计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围 |
| `implementationPlan` | 实施方案 |
| `timeline` | 里程碑 |
| `risks` | 风险 |
| `structuredRules` | 约束规则 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/_tooling/plan/0005-main-pipeline-implementation-hardening-plan.md](0005-main-pipeline-implementation-hardening-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

把“Compiler 能识别低风险 TS 语法糖”推进为“现有 IDL v1 `array` / `map` / `optional` / `struct` 可以由 Generator 生成完整、强类型、可运行且跨语言一致的 SDK”。完成标准覆盖 Compiler、IR / IDL、C ABI、Generator、TS/WASM、C++、Node、PHP、Java、Python 和可执行测试，不以单层解析通过替代全链路完成。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前 Compiler 已把 `T[]` / `Array<T>` / `ReadonlyArray<T>`、`Record<string,T>`、`T | null` 归一为 `array` / `map` / `optional`，并能从 `interface` 与对象 `type alias` 产生 named `struct`。当前实现还会扫描普通数据 `class`，但 `SPEC-DSL` 未把它定义为公开 canonical 语法，本批不得借下游闭环将其公开。下游真实缺口是复合入参尚未形成完整编码桥、复合返回公开类型退化、顶层 `optional<T>` 的 `out_present` 未闭合；现行 SSOT 还未无歧义定义复合 JSON 内嵌 `bytes` 与 `int64/uint64` 的 wire 表达。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL Compiler、Generator、Runtime、各语言 SDK、matrix 与验收门禁维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本批只使用现有 IDL v1 `array` / `map` / `optional` / `struct`，不新增类型构造器。公开 DSL 只闭合已规范的 `interface` 与经治理确认的对象 `type alias`；普通数据 `class` 不纳入公开面。直接 `enum` / `resource` 是合法 OFSL 契约能力但不属于本批，既有行为必须保持；只有 composite 内 `resource` 继续 fail-fast。方法体、控制流、闭包、`Promise` / `async` lowering、动态 import 和 npm 运行时语义归 OpenFSN-OFSC；tuple、一般 union、intersection、条件类型、公开泛型若未来进入跨语言契约，仍须由 OFSL Schema / RFC 演进，不能因 OFSC 可执行而绕过 OFSL。OFSL `attributes.async` / callback ABI 仍是 OFSL v2 事项。codec 实现前必须先决定 composite 内 `bytes`、`int64/uint64` 的稳定 wire；若该决策形成新稳定语义则先走 RFC。`composite` 在 1.34 起仅作为 Plan 0017 的正式 product-delivery conformance module 进入 registry-driven delivery 链，用于证明复合类型正式 Node product delivery；它不是新的标准库业务能力，未来若要作为公开业务模块发布仍须独立 RFC / 白名单治理。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 范围 | 允许修改 | 目标 |
|---|---|---|
| 契约决策 | `docs/rfc/RFC-0009-composite-json-leaf-wire.md`（同时为 DecisionV1）与相关 SPEC | 已按 owner 选择的方案 A 冻结 composite 内 bytes 与 int64/uint64 wire |
| Compiler / AST | `scripts/compiler/lib/**`、`tests/compiler/**` | 对齐 interface / 对象 type alias allowlist，不公开普通 data class |
| EOL 可重复性 | `.gitattributes`、`scripts/compiler/**`、`tests/compiler/**`、受管 IR / IDL | 固定 LF，source hash 与产物 check 不再随 Windows worktree EOL 漂移 |
| Generator model | `scripts/generator/lib/**` | 保留 logical type，不再只按 ABI buffer kind 生成公开类型 |
| SDK / Runtime | `generator/templates/**`、`packages/ofsl-runtime/**` | 按已批准 wire 做 canonical JSON encode 与兼容 decode |
| 契约测试 | `tests/executable-contracts/**`、`tests/runtime/**` | programmatic IDL 仅覆盖 Generator 单测与负向语义 |
| 端到端 fixture | `tests/fixtures/composite/**` | 单一 `.ofsl.ts` 经 Compiler 发射 IR / IDL，并由 test-only Core / C API / Native / WASM harness 完成真实 roundtrip；保留为 fixture 回归样本，不再代表正式 product delivery |
| product delivery conformance | `ofsl/dsl/modules/composite/**`、`cpp/core/composite/**`、`ofsl/registry/modules.json`、`tests/build/check-composite-product-delivery-gap.mjs` | 将 `composite` 纳入 registry-driven Node product delivery 链，证明 `dist/node/composite/**` 与 `dist/sdk/nodejs/composite/**` 可由正式链路产出并运行；正式 `matrix.manifest.json` 与 `modules.json` 对齐，fixture lanes 迁入 `matrix.fixture.manifest.json`；不宣称六 target runtime 或 release |
| 端到端矩阵 | `tests/framework/**`、`tests/modules/**` | 六 target 生成证据与可用 runtime lane 证据分开记录 |
| 受管文档 | 本计划及必要的 SPEC / 状态索引 | 只同步真实实现与验收状态 |

禁止在 wire 未决时实现嵌套 bytes / int64 / uint64 codec，禁止新增 IDL 构造器、改变合法 direct enum/resource 行为、引入 OFSC 业务 lowering、直接编辑 dist、降低断言或回滚既有改动。`ofsl/schema/**` 不得修改；一旦必须新增 Schema 字段，立即停止并进入 RFC / major 流程。当前 dirty overlap 包含 `docs/development/README.md`、`scripts/ci/ofsl-ci.mjs`、emit-context、Java/PHP/Python 模板与 checkGeneratorArtifacts；实施必须使用可独立审查 hunk 或新增文件，无法分离时立即停止。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] G0：RFC-0009（同时为 DecisionV1）已 accepted：owner 选择方案 A，composite 内 bytes 使用 RFC 4648 canonical Base64，int64/uint64 使用规范十进制字符串并按 expected IDL type 解码；顶层 ABI 不变，若实现需要 Schema 字段/构造器/negotiation 立即停止。
- [x] G1：新增单一 `.ofsl.ts` 端到端 fixture，经 Compiler 发射 IR / IDL，再由 test-only Native / WASM harness 覆盖嵌套 array、string-key map、optional、named struct 参数和返回；该 fixture 不注册产品模块、不生成产品 Core。
- [x] G1：固化 Compiler 负向 fixture，确保普通 data class 不成为公开 canonical 语法，并以现有 SemanticPass 诊断稳定 fail-fast。
- [x] G1：先用独立 LF/CRLF/CR fixture 证明 `_dslHash` 漂移，再以 `.gitattributes` + Compiler canonical LF 修复 source hash 与产物 check；三种 EOL 已经完整 Compiler pipeline 深比较为相同 IR / IDL，并通过标准命令一次性重生成受影响产物，未手改生成物。
- [x] G1：在后续端到端 fixture 复验一般 union、tuple、intersection、条件类型、Promise 与 resource composite 继续 fail-fast。
- [x] G2：在 Generator context 中分离 logical type 与 ABI transport，以 `sdkTargetIds` 为单一 target 真源派生确定性公开类型；direct unknown named type 与 composite 内 resource 稳定 fail-fast，合法 direct enum/resource 行为保持不变。
- [x] G2：由 `feature/typed-sdk-targets` 消费 logical model，为六 target 生成独立 named DTO / struct 文件；本项不得因 logical model 完成而提前关闭。
- [ ] G3：按已批准 wire 生成六 target 复合入参 canonical JSON encoder 与返回 decoder；严格校验已知/必需字段、bool、整数范围、finite float、重复 JSON key、UTF-8 与 NUL，高 minor 新增未知字段按版本兼容规则保留或忽略，禁止静默修复已知字段；浮点输出按 RFC-0010 使用 Ryu32/Ryu64 canonical spelling。
- [ ] G3：以共享向量断言 struct optional 字段保留 key 且使用 null、map key 按 UTF-8 byte order 排序、Native/WASM 输出一致。
- [ ] G4：按 SPEC 为顶层 optional return 生成并消费 out_present；覆盖 scalar、string、bytes、composite，并分别区分 null 与 false、0、空字符串、空 bytes、空数组、空对象。
- [ ] G5：对 ts/cpp_sdk/node/php/java/python 验收 named struct DTO 与 array/map/optional；当前已补六 target temp artifact、独立 DTO artifact、正式 product 六 target artifact gate、fixture-scoped Node N-API runtime、fixture prebuild delivery proof 与正式 Node product delivery conformance proof，六 target runtime 仍 pending。
- [ ] G5：证明既有 crypto 产物无非预期 diff，OFSL SDK 未出现 OFSC 业务语义。
- [ ] G6：每个 feature 只在 focused tests 通过后更新状态，最后运行 `npm run ci` 与 `npm run audit` 并同步受管文档。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| G0 | 计划与 wire 决策 | 已完成 | RFC-0009 accepted、相关 SPEC 与本 PlanV1 同步；代码仍未开始 |
| G1 | RED fixture | 后续批次 | 可证明真实缺口的失败测试 |
| G2 | logical type | 已完成 | logical/ABI transport 分离、六 target 类型派生模型与边界测试 |
| G3 | JSON codec | 进行中 | shared oracle、runtime 与六 target artifact 第一闭环；runtime/matrix/Ryu 未关闭 |
| G4 | optional | 后续批次 | `out_present` 端到端语义 |
| G5 | matrix | 后续批次 | product 六 target artifact gate 已补；继续补 Java/C++/PHP/Python 可用 runtime lane 运行证据 |
| G6 | closeout | 后续批次 | CI、audit、文档和本地提交 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 / 停止条件 |
|---|---|---|
| nested bytes / i64 wire 未定义 | 六语言 codec 分叉 | 先 DecisionV1，必要时 RFC；未批准前禁止实现 |
| dirty 文件重叠 | 混入用户改动 | 只接受可独立审查 hunk；无法分离立即停止 |
| canonical JSON 实现分叉 | 跨语言字节不一致 | 共享向量与 snapshot，禁止 target 自创语义 |
| decoder 过严 | 破坏 higher-minor 前向兼容 | 已知字段严格校验，未知新增字段按版本规则处理 |
| primitive decode 不严 | 各语言接受范围分叉 | 共享负向向量覆盖 bool、整数范围、finite float、重复 key、UTF-8 与 NUL |
| data class 被误公开 | 规范与实现漂移 | 本批排除 class，仅治理 interface / 对象 type alias |
| worktree EOL 漂移 | 同一 Git 内容产生不同 `_dslHash` 和 stale 产物 | Git 属性、hash 输入和文本比较统一 LF，并用独立 worktree/fixture 验证 |
| optional 被空值替代 | 破坏契约语义 | `out_present`、null 与空值分别断言 |
| 范围膨胀到 OFSC | OFSL 变成业务编译器 | 出现执行语义立即停止并路由 OFSC |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### executionPolicies [执行约束]

- policy/wire-decision-first: bytes/i64 composite wire MUST 先 DecisionV1，新增稳定语义先 RFC；RFC-0009 已完成该门禁，若实现需 Schema 字段/构造器/negotiation 必须停止; bind=feature/composite-wire-decision,feature/canonical-json-codec
- policy/a1b1-decision-first: optional out_present 参数顺序与浮点 canonical spelling MUST 先 DecisionV1；RFC-0010 已 accepted，若实现需新增 Schema 字段、构造器、全局错误码或破坏已发布 ABI 必须停止; bind=feature/optional-float-decision,feature/canonical-json-codec,feature/optional-abi
- policy/plan-governance: 计划 MUST 有 create proof 与定向审计，且单独提交; bind=feature/plan-contract,feature/docs-closeout
- policy/idl-v1-only: MUST 限于 array/map/optional/struct，不改 Schema，data class 不公开; bind=feature/compiler-contract,feature/logical-type-model,feature/canonical-json-codec,feature/typed-sdk-targets,feature/composite-matrix
- policy/no-ofsc-semantics: 执行 lowering MUST 留在 OFSC；新公开类型仍走 OFSL Schema/RFC; bind=feature/compiler-contract,feature/canonical-json-codec,feature/typed-sdk-targets,feature/composite-matrix,feature/docs-closeout

### implementationPolicies [实现约束]

- policy/e2e-source-chain: E2E MUST 由单一 DSL 经 Compiler/Generator 到 test-only Native/WASM harness; bind=feature/compiler-contract,feature/composite-matrix
- policy/logical-type-preserved: Generator MUST 分离 logical type 与 transport，六 target 不丢类型，direct enum/resource 保持; bind=feature/logical-type-model,feature/typed-sdk-targets
- policy/canonical-json: codec MUST canonical 且严格校验范围、finite、重复 key、UTF-8/NUL，并按 RFC-0010 使用 Ryu32/Ryu64 浮点 canonical spelling; bind=feature/canonical-json-codec,feature/typed-sdk-targets,feature/composite-matrix
- policy/forward-compatible-decode: MUST 严查已知字段并兼容 higher-minor 未知字段; bind=feature/canonical-json-codec,feature/typed-sdk-targets
- policy/optional-out-present: optional return MUST 在完整 T out 参数组后追加 out_present，null 与 false/0/空值分验; bind=feature/optional-abi,feature/composite-matrix
- policy/tdd-red-first: 实现 feature MUST 先有原因正确的 RED 再 GREEN; bind=feature/compiler-contract,feature/logical-type-model,feature/canonical-json-codec,feature/typed-sdk-targets,feature/optional-abi
- policy/dirty-preservation: MUST 保留且隔离既有 dirty，无法分离即停止; bind=feature/compiler-contract,feature/logical-type-model,feature/canonical-json-codec,feature/typed-sdk-targets,feature/optional-abi,feature/composite-matrix,feature/docs-closeout
- policy/matrix-evidence: MUST 区分 target 生成、runtime lane 与环境阻塞; bind=feature/composite-matrix,feature/docs-closeout

### reproducibilityPolicies [可重复性约束]

- policy/canonical-eol: 契约源与 IR/IDL MUST 固定 LF，Compiler source hash 和文本 check MUST 对 CRLF/CR 规范化且同逻辑源码结果一致，生成物只能由标准发射命令更新; bind=feature/eol-reproducibility,feature/composite-matrix,feature/docs-closeout

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### implementationFeatures [实施功能]

- feature/plan-contract: done: 固化 TS 闭环范围、批次、dirty 风险、验收门禁; type=doc; files=docs/_tooling/plan/0017-ofsl-low-risk-ts-contract-closure-plan.md; tests=docs/_tooling/plan/0017-ofsl-low-risk-ts-contract-closure-plan.md
- feature/composite-wire-decision: done: RFC-0009 同时作为 DecisionV1，按 owner 选择的方案 A 固化 composite 内 bytes/int64/uint64 wire、canonicalization、schema-directed decode、顶层 ABI 不变与 Schema 变更停止条件; type=doc; files=docs/rfc/RFC-0009-composite-json-leaf-wire.md,docs/architecture/spec-idl-ir/types.md,docs/architecture/spec-idl-ir/json-idl.md,docs/architecture/SPEC-CAPI.md,docs/architecture/SPEC-SDK.md; tests=docs/rfc/RFC-0009-composite-json-leaf-wire.md
- feature/optional-float-decision: done: RFC-0010 同时作为 DecisionV1，按 owner 授权的 A1B1 固化顶层 optional `out_present` 参数顺序与 Ryu32/Ryu64 浮点 canonical spelling；代码 feature 仍 pending; type=doc; files=docs/rfc/RFC-0010-optional-out-present-and-float-canonical-spelling.md,docs/architecture/spec-idl-ir/types.md,docs/architecture/SPEC-CAPI.md,docs/_tooling/plan/0017-ofsl-low-risk-ts-contract-closure-plan.md; tests=docs/rfc/RFC-0010-optional-out-present-and-float-canonical-spelling.md
- feature/compiler-contract: done: Compiler 与 SPEC-DSL 已同源固化 T[]/Array<T>/ReadonlyArray<T>、Record<string,T>、T|null、interface/对象 type alias canonical 行为，普通 data class、一般 union、tuple、intersection、conditional type、Promise 与 nested resource composite 稳定 fail-fast; type=code; files=scripts/compiler/lib/build-semantic-model.mjs,scripts/compiler/lib/resolve-types.mjs,tests/compiler/compileDsl.test.mjs,tests/fixtures/composite/fail-fast,docs/architecture/SPEC-DSL.md; tests=tests/compiler/compileDsl.test.mjs

### typeModelFeatures [类型模型功能]

- feature/logical-type-model: done: Generator 保留 logical type 并按 target 派生公开类型，direct enum/resource 保持，非法 direct unknown/composite resource fail-fast; type=code; files=scripts/generator/lib/logical-type-model.mjs,scripts/generator/lib/emit-context.mjs; tests=tests/executable-contracts/checkLogicalTypeModel.mjs
- feature/canonical-json-codec: partial: Runtime canonical JSON helper 已覆盖复合类型、特殊 leaf、strict decode、higher-minor 未知字段与 shared oracle；完整跨语言 formatter 与真实 runtime matrix 仍 pending; type=code; files=packages/ofsl-runtime/src/index.js,packages/ofsl-runtime/src/canonicalJson.js,generator/templates,tests/fixtures/composite; tests=tests/runtime/check-ofsl-runtime.mjs,tests/executable-contracts/checkCompositePublicSdkRuntime.mjs

### sdkMatrixFeatures [SDK 矩阵功能]

- feature/typed-sdk-targets: partial: 六 target 复合签名、artifact 门禁、独立 DTO artifact、test-only Node SDK lane、fixture-scoped Node N-API runtime、fixture prebuild proof、正式 Node product delivery conformance proof 与正式 product 六 target artifact gate 已覆盖；六 target runtime lane 仍 pending; type=code; files=generator/templates,scripts/generator/lib,scripts/sdk,scripts/native,ofsl/registry/modules.json,ofsl/registry/errors.json,ofsl/schema/error-registry.v1.schema.json,ofsl/dsl/modules/composite,cpp/core/composite,tests/executable-contracts/checkGeneratorCompositeFixtureSixTargetArtifacts.mjs,tests/executable-contracts/checkGeneratorCompositeFixtureNodeAddonArtifact.mjs,tests/executable-contracts/checkGeneratorCompositeProductDtoArtifacts.mjs,tests/framework,tests/modules/composite,tests/build; tests=tests/executable-contracts/checkGeneratorCompositeFixtureSixTargetArtifacts.mjs,tests/executable-contracts/checkGeneratorCompositeFixtureNodeAddonArtifact.mjs,tests/executable-contracts/checkGeneratorCompositeProductDtoArtifacts.mjs,tests/build/check-composite-product-delivery-gap.mjs,tests/build/check-composite-product-six-target-artifacts.mjs,tests/build/check-node-native-delivery.mjs,tests/modules/composite/check-fixture-matrix.mjs
- feature/optional-abi: partial: 顶层 optional return 已追加 `out_present`，TS/WASM helper 与 Node addon artifact 已覆盖 present/null；六 target 产品 runtime 消费仍 pending; type=code; files=scripts/generator/lib/emit-context.mjs,scripts/generator/lib/emit-context-sdk-methods.mjs,scripts/generator/lib/emit-context-node-addon.mjs,packages/ofsl-runtime/src; tests=tests/executable-contracts/checkLogicalTypeModel.mjs,tests/runtime/check-ofsl-runtime.mjs
- feature/composite-matrix: partial: 单一 composite DSL fixture 已进入 fixture manifest/vectors/test-only WASM/Native/Node harness；正式 product manifest 已与 `modules.json` 对齐到六 target artifact，并新增六 target、Node addon artifact、fixture-scoped Node N-API runtime、fixture prebuild delivery-like lane、正式 Node product delivery conformance gate 与正式 product 六 target artifact gate；六 target runtime 与 release matrix 仍 pending; type=code; files=tests/fixtures/composite,ofsl/dsl/modules/composite,cpp/core/composite,tests/framework,tests/modules/composite,tests/executable-contracts,tests/build,scripts/ci/ofsl-ci.mjs; tests=tests/framework/matrix-typed-io.test.mjs,tests/executable-contracts/checkCompositePublicSdkRuntime.mjs,tests/build/check-composite-product-delivery-gap.mjs,tests/build/check-composite-product-six-target-artifacts.mjs,tests/build/check-node-native-delivery.mjs,tests/modules/composite/check-fixture-matrix.mjs,npm run ci:plan0017
- feature/docs-closeout: pending: 同步实现状态、验收记录、CI/audit 证据与共享状态索引; type=doc; files=docs/_tooling/plan/0017-ofsl-low-risk-ts-contract-closure-plan.md,docs/root; tests=scripts/tests/audit-runtime-contracts.test.mjs,scripts/tests/aiaudit-cli-report.test.mjs

### reproducibilityFeatures [可重复性功能]

- feature/eol-reproducibility: done: 固定 Git/Compiler canonical LF，证明 LF/CRLF/CR 同源经 parse→IR→IDL 产生相同完整产物，文本产物 check 以 canonical EOL 比较并关闭跨 worktree stale; type=config; files=.gitattributes,scripts/compiler/compile-dsl.mjs,scripts/compiler/lib/canonicalize-text-eol.mjs,tests/compiler/compileDsl.test.mjs,ofsl/ir/crypto/crypto.ir.json; tests=tests/compiler/compileDsl.test.mjs,scripts/compiler/compile-dsl.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### latestEvidence [最新证据]

- test/composite-product-six-target-artifacts: pass: RED 为 `node tests/build/check-composite-product-six-target-artifacts.mjs` exit 1，先证实 `composite.sdkTargets` 仅有 `ts,node`，再证实缺少正式 product `dist/cpp_sdk/composite/Composite.hpp` 等非 Node artifact；GREEN 后 `composite.sdkTargets` 启用 `ts,node,cpp_sdk,php,java,python`，标准 Generator 物化 139 artifacts，`node tests/build/check-composite-product-six-target-artifacts.mjs` exit 0，`node scripts/generator/generate-from-idl.mjs --check --all-modules` exit 0，`npm run ci:fast` exit 0（49.2s）。该证据只证明 product six-target artifact generation 与 DTO sidecar artifact，不代表 six-target runtime、Java/C++/PHP/Python runtime roundtrip、0018 RC 或 release; covers=policy/logical-type-preserved,policy/matrix-evidence; reviewed=Codex-main; datetime=2026-07-23T11:34:29+08:00
- test/plan0017-g1-and-product-profile: pass: RED 为 `npm run ci:plan0017` exit 1，product delivery gate 前缺 `dist/sdk/nodejs/composite`，后续定位到 `materialize:sdk` 会进入 pack/prebuild 链且 `build:node:all` 未镜像 Node 包 cpp 源；GREEN 后 `build:node:all` 加入 `copy-native-sources --node-only`，`ci:plan0017` 在 WASM/browser/matrix 后执行 `materialize-delivery --skip-build`，`npm run ci:plan0017` exit 0（23 stages，393.4s），其中 `materialize:sdk:skip-build` exit 0、`test:composite:product-delivery` exit 0、fixture lanes 12/12；本记录证明 Plan 0017 focused profile 不再依赖残留 delivery 产物，仍不代表六 target runtime、0018 RC 或 release; covers=policy/matrix-evidence,policy/dirty-preservation; reviewed=Codex-main; datetime=2026-07-22T22:15:00+08:00
- test/composite-fixture-fail-fast-negative-types: pass: 子代理 RED 证实旧实现未按正确原因拒绝 conditional type，且 nested resource composite 会因 resource 语义不可见而退化；GREEN 后新增 `tests/fixtures/composite/fail-fast/unsupported-types.ofsl.ts` 与 `resource-composite.ofsl.ts`，`node --test tests/compiler/compileDsl.test.mjs` exit 0（15/15），`node scripts/compiler/compile-dsl.mjs --check --all-modules` exit 0（5 module artifact pairs matched），`git diff --check` exit 0（仅 CRLF->LF 提示）；本记录只证明 G1 compiler/fixture fail-fast，不代表 matrix、runtime、六 target 或 release; covers=policy/idl-v1-only,policy/tdd-red-first; reviewed=Codex-main; datetime=2026-07-22T21:29:46+08:00
- test/composite-product-delivery-conformance: pass: RED 为 `node tests/build/check-composite-product-delivery-gap.mjs` exit 1，断言 `composite 必须进入正式 product modules.json`；GREEN 后 `composite` 作为 Plan 0017 product-delivery conformance module 进入 `modules.json`，由正式 DSL/Core/Generator/build-sdk/prebuild/materialize 链产出 `dist/node/composite/**` 与 `dist/sdk/nodejs/composite/**`，`node tests/build/check-composite-product-delivery-gap.mjs` exit 0，`node tests/build/check-node-native-delivery.mjs` exit 0 并输出 `passed modules=composite,storage,language,logger`；`npm run ci:plan0017` exit 0（21 stages，144.3s），`npm run ci` exit 0（23 stages，564.3s），正式 manifest 与 fixture manifest 已分离；本记录只证明 Node product delivery，不代表标准库业务新模块、六 target runtime、0018 RC 或 release; covers=policy/logical-type-preserved,policy/matrix-evidence; reviewed=Codex-main; datetime=2026-07-22T19:33:48+08:00
- test/composite-product-delivery-gap: pass: RED 为缺失 focused product delivery gap gate；GREEN 后 `node tests/build/check-composite-product-delivery-gap.mjs` exit 0，并锁定 `build-sdk` / `copy-native-sources` / `prebuild` / `pack` / `materialize` 当前均由 `modules.json` 驱动；主代理另跑 `node tests/build/check-node-native-delivery.mjs` exit 0，确认正式 delivery baseline 仍只覆盖 `storage,language,logger`；`ci:plan0017` 21 stages 214.1s；本记录证明的是正式产品 delivery 缺口已被显式锁定，不代表 composite 已进入 `dist/node` / `dist/sdk/nodejs`、六 target runtime 或 release; covers=policy/logical-type-preserved,policy/matrix-evidence; reviewed=Codex-main; datetime=2026-07-22T17:24:24+08:00
- test/composite-fixture-node-native-prebuild-delivery: pass: RED 为缺失 `prebuilds/<platform-arch>/ofsl_composite.node`；GREEN 后 `node tests/modules/composite/check-node-native-prebuild-delivery.mjs` 3/3，测试删除 `build/` fallback 后仍从 package prebuild 加载，`ci:plan0017` 20 stages 172.0s；不代表正式 `dist/node` 产品 delivery、六 target runtime 或 release; covers=policy/e2e-source-chain,policy/logical-type-preserved,policy/optional-out-present,policy/matrix-evidence; reviewed=Codex-main; datetime=2026-07-22T16:17:15+08:00
- test/composite-fixture-node-native-runtime-lane: pass: RED 为 matrix manifest 指向缺失 `node-native-fixture` adapter；GREEN 后 `node tests/modules/composite/check-node-native-runtime.mjs` 3/3、`node tests/modules/composite/check-matrix.mjs --adapter=node-native-fixture` 3/3、完整 composite matrix 12/12、`ci:plan0017` 19 stages 240.0s，真实构建并加载 fixture-scoped `.node`，覆盖生成 Node SDK typed JSON 入参、两阶段 buffer、`out_present` 与 JSON parse；不代表产品模块 delivery、六 target runtime 或 release; covers=policy/e2e-source-chain,policy/logical-type-preserved,policy/optional-out-present,policy/matrix-evidence; reviewed=Codex-main; datetime=2026-07-22T15:26:19+08:00

### midEvidence [近期证据]

- test/composite-fixture-node-addon-artifact: pass: 子代理 RED 先挂入缺失 Node addon fixture contract 得到 MODULE_NOT_FOUND；GREEN 后单项 2/2、executable 15/15、`ci:plan0017` 19 stages；覆盖 composite typed JSON 入参、两阶段 buffer、`out_present` 与 JSON parse 片段；不代表真实 `.node` runtime 或 release; covers=policy/logical-type-preserved,policy/optional-out-present,policy/matrix-evidence; reviewed=Codex-main; datetime=2026-07-22T14:29:07+08:00
- test/composite-fixture-six-target-artifacts: pass: RED 为缺失六 target artifact gate；GREEN 后单项 1/1、executable 14/14、composite harness 9/9、`ci:plan0017` 19 stages；不代表产品 native/runtime/release; covers=policy/logical-type-preserved,policy/canonical-json,policy/matrix-evidence; reviewed=Codex-main; datetime=2026-07-22T13:55:31+08:00
- test/composite-test-harness-matrix: pass: composite test-only WASM/Native harness 6/6、typed IO 9/9、public SDK runtime 1/1、executable 13/13、`ci:plan0017`/`ci:tooling`/`ci` 均 exit 0；不代表 release; covers=policy/e2e-source-chain,policy/canonical-json,policy/optional-out-present,policy/matrix-evidence; reviewed=Codex-main; datetime=2026-07-22T13:10:35+08:00
- test/typed-sdk-invoke-dispatch: pass: typed args SDK 分发 GREEN 后 typed IO 7/7、public SDK runtime 1/1、crypto wasm adapter 单向量 1/1；一次 `--build` 240s 超时不计通过; covers=policy/e2e-source-chain,policy/matrix-evidence; reviewed=Codex-main; datetime=2026-07-22T12:45:00+08:00
- test/plan0017-safety-focused: pass: map key、`__proto__`、higher-minor decode 与非法字段名 fail-fast 已完成，`ci:plan0017` 18 stages、executable 13/13、WASM smoke 48/48 通过; covers=policy/canonical-json,policy/forward-compatible-decode,policy/logical-type-preserved,policy/matrix-evidence; reviewed=Codex-main; datetime=2026-07-19T10:20:00+08:00
- test/java-sdk-jdk11-matrix-anchor: pass: Java SDK 去除 JDK16+ 语法；targeted matrix 1/1；full ci 待重跑; covers=policy/logical-type-preserved,policy/matrix-evidence; reviewed=Codex-main; datetime=2026-07-19T05:29:44+08:00

### legacyEvidence [历史证据]

- test/composite-public-sdk-runtime-slice: pass: 单一 DSL fixture→Compiler/Generator→TS/WASM public SDK 方法调用通过；focused 1/1、executable 13/13；native/matrix pending; covers=policy/e2e-source-chain,policy/canonical-json,policy/matrix-evidence; reviewed=Codex-main; datetime=2026-07-19T05:10:33+08:00
- test/typed-matrix-framework-slice: pass: typed args/object/null expect 通过；executable 12/12；composite runtime pending; covers=policy/matrix-evidence; reviewed=Codex-main; datetime=2026-07-18T22:24:05+08:00
- test/float-node-optional-slice: pass: JS float oracle 与 Node optional artifact 通过；runtime 30/30、generator 86；Ryu/matrix pending; covers=policy/canonical-json,policy/optional-out-present,policy/matrix-evidence; reviewed=Codex-main; datetime=2026-07-18T22:15:53+08:00
- test/composite-codec-artifact-first-closure: pass: shared oracle 与非 TS artifact 第一闭环通过；ci:fast、AIAudit blocking=0；matrix/Ryu pending; covers=policy/canonical-json,policy/logical-type-preserved,policy/matrix-evidence; reviewed=Codex-main; datetime=2026-07-18T22:07:48+08:00
- test/partial-batch-final-gates: pass: compileDsl/runtime/logical/artifact/composite/executable、ci:fast、AIAudit blocking=0; covers=policy/canonical-json,policy/logical-type-preserved,policy/optional-out-present; reviewed=Codex-main; datetime=2026-07-18T21:41:19+08:00
- test/compiler-contract-compile-dsl: pass: compileDsl 13/13; covers=policy/idl-v1-only; reviewed=Codex-main; datetime=2026-07-18T21:36:57+08:00
- test/runtime-float-spelling-js-slice: pass: runtime 28/28; covers=policy/canonical-json; reviewed=Codex-main; datetime=2026-07-18T21:33:30+08:00
- test/non-ts-public-wire-split-slice: pass: artifact 18/18、composite 2/2; covers=policy/logical-type-preserved; reviewed=Codex-main; datetime=2026-07-18T21:33:30+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

G0、`feature/compiler-contract`、`feature/eol-reproducibility`、`feature/logical-type-model` 与 `feature/optional-float-decision` 已完成；Compiler 公开 allowlist、canonical EOL、Generator logical/ABI transport 分离、A1B1 决策与 G1 负向 DSL fixture fail-fast 均有记录。`feature/canonical-json-codec`、`feature/typed-sdk-targets` 与 `feature/optional-abi` 已进入 artifact 第一闭环后的 partial；runtime/generator 大文件已通过职责拆分消除 source-size blocking；单一 DSL fixture 到 generated TS/WASM public SDK 方法调用的 runtime slice 已补入 executable contracts。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

下一步以已冻结 logical model、G1 fail-fast 负向 fixture、shared oracle、runtime helper、public signature model、optional ABI model、六 target artifact 第一闭环、typed matrix IO、TS/WASM public SDK runtime slice、typed args SDK 调用分发、test-only composite matrix harness、fixture-scoped Node N-API runtime、fixture prebuild proof、正式 Node product delivery conformance proof、独立 DTO / struct artifact 闭环与正式 product 六 target artifact gate 为输入，继续六 target runtime lane roundtrip；完整 Ryu32/Ryu64 或等价 formatter、Java/C++/PHP/Python runtime roundtrip、release matrix 与 0018 RC 仍需独立收口。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已通过 RED→GREEN 证实 Compiler/IR/IDL 具备目标复合类型表示，并补齐一般 union、tuple、intersection、conditional type、Promise 与 nested resource composite 的 G1 负向 fixture fail-fast；Runtime 安全边界、TS/WASM typed args 分发、test-only composite WASM/Native/Node harness、六 target temp artifact、独立 DTO artifact、Node addon bridge artifact、fixture-scoped Node N-API runtime、fixture prebuild delivery proof、正式 Node product delivery conformance proof 与正式 product 六 target artifact gate 已闭合；compiler focused 当前 15/15，executable contracts 当前 15/15，fixture composite matrix 当前 12/12，`ci:plan0017` 当前 23 stages / 393.4s 通过，`ci` full profile 最近 23 stages / 564.3s 通过，`ci:fast` 最新 49.2s 通过。正式 Node product delivery 已由 `dist/node/composite/**`、`dist/sdk/nodejs/composite/**` 与 `test:node-native-delivery` 证明；正式 product 六 target artifact 已由 `check-composite-product-six-target-artifacts` 证明；完整跨语言 Ryu/等价 formatter、Java/C++/PHP/Python runtime roundtrip、六 target runtime matrix、release manifest/audit report 与 0018 RC 仍未实现，因此本计划保持 partial，不提升为 release 完成。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

### currentRevisions [当前修订]

- 1.40 | 2026-07-23 | 补正式 product 六 target artifact gate 与独立 DTO artifact 证据；仍不代表 runtime roundtrip、0018 RC 或 release。
- 1.39 | 2026-07-22 | 修复 `ci:plan0017` product delivery 编排，23 stages / 393.4s 通过。
- 1.38 | 2026-07-22 | 闭合 G1 负向 fixture；计划仍 partial。
- 1.37 | 2026-07-22 | 追加 full profile 证据：`npm run ci` 23 stages / 564.3s 通过；仍非 release gate。
- 1.36 | 2026-07-22 | 补 `@aiep` 锚点后重跑 compiler/generator/audit 与 `ci:plan0017`，最终 21 stages 144.3s。
- 1.35 | 2026-07-22 | 正式 `matrix.manifest.json` 与 `modules.json` 对齐，fixture lanes 迁入 `matrix.fixture.manifest.json`，复核 `ci:plan0017` 21 stages 201.2s。
- 1.34 | 2026-07-22 | 将 `composite` 收敛为 Plan 0017 product-delivery conformance module，闭合正式 Node product delivery；仍不代表标准库业务新模块、六 target runtime、0018 RC 或 release。
- 1.33 | 2026-07-22 | 新增正式产品 delivery gap gate：锁定 `build-sdk` / `copy-native-sources` / `prebuild` / `pack` / `materialize` 的 registry-driven 边界，并复核 `ci:plan0017` 21 stages 214.1s；计划仍 partial。
- 1.32 | 2026-07-22 | 补 fixture prebuild delivery proof：删除 build fallback 后从 `prebuilds/<platform-arch>` 加载真实 `.node`；计划仍 partial。
- 1.31 | 2026-07-22 | 复核 fixture-scoped Node N-API runtime lane、matrix 与 `ci:plan0017` 240.0s；计划仍 partial。
- 1.30 | 2026-07-22 | 补 fixture-scoped Node N-API runtime lane；仍不代表产品 delivery / release。
- 1.29 | 2026-07-22 | 补 Node addon bridge artifact 门禁；仍不代表真实 `.node` runtime。
- 1.28 | 2026-07-22 | 补六 target temp artifact 与 test-only Node SDK lane；计划仍 partial。
- 1.27 | 2026-07-22 | 补 composite matrix manifest/vectors/local adapter 与 test-only Native/WASM harness。
- 1.26 | 2026-07-22 | 补 typed args SDK 调用分发前置；计划仍 partial。
- 1.22-1.25 | 2026-07-18/19 | 历史批次：higher-minor、map key、污染防护、Java JDK11、TS/WASM runtime slice 与 typed matrix IO。
- 1.21 | 2026-07-18 | 压缩 acceptanceRecords 以恢复 Document Gate proof。
- 1.18 | 2026-07-18 | 补入 ci:fast 与 AIAudit changed-set blocking=0 的最终验收证据。
- 1.7-1.20 | 2026-07-18 | 历史批次：A1B1、logical model、optional ABI、codec、runtime/generator 拆分与 artifact 第一闭环。
