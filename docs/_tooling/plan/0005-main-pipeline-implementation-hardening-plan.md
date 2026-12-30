---
id: ofsl-tooling-main-pipeline-implementation-hardening-plan
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: docs
version: "1.18"
datetime: "2026-06-30T10:07:15+08:00"
---

# title [OFSL 主链路实现加固计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**地位**：工具链执行卡；不是架构 SSOT，不替代 `docs/architecture/OFSL-Architecture.md`、`OFSL-Core.md` 或任何 `SPEC-*` / `META-*`。
**适用范围**：把当前审计发现的主链路实现缺口收束为模块化、单一职责、可靠、通用的开发计划，覆盖 `DSL -> IR -> IDL -> Generator -> C API -> C++ Core -> Native/WASM -> SDK -> tests/audit`。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级开发文档 |
| `overview` | 目的、背景、读者和范围边界 |
| `scope` | 本计划覆盖和不覆盖的目录、责任边界 |
| `implementationPlan` | 分阶段加固 Compiler、Generator、Core / Runtime、CI / Gate |
| `timeline` | 推荐执行阶段 |
| `risks` | 风险与缓解 |
| `featureList` | 可追踪交付面 |
| `structuredRules` | 执行硬约束 |
| `acceptanceRecords` | 本计划文档验收记录 |
| `currentStatus` | 当前阶段与进度 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](../../development/README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文把 2026-06-30 主链路只读审计发现的问题转化为开发计划：当前链路已经能支撑 `crypto` MVP，但 Compiler、Generator、Core / Runtime 与 CI 仍混有脚本化、专用化和目标态漂移。本文目标是把这些缺口拆成可开发、可验证、可审计的模块化任务，避免继续依赖单脚本、正则解析、局部 Verify 或 crypto 专用假设。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

审计确认当前真实管线为：契约源位于 `ofsl/dsl/modules/crypto/crypto.ofsl.ts`，由维护者按架构约束编辑；`scripts/compiler/compile-dsl.mjs` 生成 `ofsl/ir/crypto/crypto.ir.json` 与 `ofsl/idl/crypto/crypto.json`，再由 `scripts/generator/generate-from-idl.mjs` 按 `ofsl/registry/modules.json`、`ofsl/registry/sdk-targets.json` 与 `generator/src/idlc-schema-map.json` 渲染下游 C API、runtime 片段、C++ glue、SDK 与 WASM 导出。审计同时确认当前没有 `packages/ofsl-dsl-compiler`，Compiler 未使用 TypeScript AST，`VerifyIRPass` 执行范围小于 registry，Generator 仍带单 bytes 参数和 crypto 异常硬编码，部分 CI / SDK 脚本仍有可靠性和安全口径风险。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 工具链维护者、模块开发者、SDK / Runtime 维护者和 AI 协作代理。读者应能据此判断 `.ofsl.ts`、AST、IR、IDL、Generator 产物和 Core / SDK 的责任边界，并按阶段推进实现修复。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

| 覆盖 | 不覆盖 |
|---|---|
| Compiler 从脚本 MVP 向模块化包 / 模块化库收敛 | 不新增 H1-H5 / P1-P15 |
| AST 内存态解析、IR / IDL 落盘边界 | 不把 AST 作为可编辑产物 |
| VerifyIR registry 规则执行化 | 不新增第二轮 IDL Verify |
| Generator 模板 / registry / artifact check 通用化 | 不直接手改 `dist/` 生成产物 |
| Core / Runtime 中审计发现的语义风险收敛 | 不在 SDK 重写核心算法 |
| CI / build / audit 的可靠性与无副作用改造 | 不宣称本计划已经完成实现 |

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### pipelineFacts [当前事实边界]

| 问题 | 结论 |
|---|---|
| 为什么 AST 不落盘 | AST 是 Compiler 内部瞬态结构，随 TypeScript Parser 版本和节点实现变化，不应成为第二事实源；可复现输入是 `.ofsl.ts`，稳定落盘制品是 IR / IDL |
| DSL 是哪个文件 | 当前唯一 DSL 源是 `ofsl/dsl/modules/crypto/crypto.ofsl.ts`；后续模块路径固定为 `ofsl/dsl/modules/<module>/<module>.ofsl.ts` |
| DSL 由谁生成 | DSL 源由人类 / AI 按架构手写，不由工具生成；工具只从 DSL 生成 IR / IDL 和下游产物 |
| IR / IDL 由谁生成 | `scripts/compiler/compile-dsl.mjs` 当前生成 `ofsl/ir/**` 与 `ofsl/idl/**`；目标态应由模块化 Compiler 包或库提供，CLI 仅做薄包装 |
| 下游 SDK / C API 由谁生成 | `scripts/generator/generate-from-idl.mjs` 当前从 IDL 和 registry 渲染模板；目标态保持 Generator 仅读 IDL，不解析 DSL |

### affectedFiles [预计影响面]

| 路径 | 动作 | 说明 |
|---|---|---|
| `packages/ofsl-dsl-compiler/` | 新增或恢复 | 目标态 Compiler 包；若暂不建包，至少拆 `scripts/compiler/lib/*.mjs` |
| `scripts/compiler/compile-dsl.mjs` | 收薄 | 保留 CLI 入口，只负责参数解析、调用 Compiler API、写入 / check |
| `ofsl/registry/verify-ir-rules.json` | 复用 | 从规则元数据升级为规则执行的输入 |
| `scripts/schema/validate-ofsl-schemas.mjs` | 加固 | 支持实际使用的 JSON Schema 关键字或接入明确 validator |
| `scripts/generator/generate-from-idl.mjs` | 拆分 | 分离 IDL 加载、模板渲染、artifact planner、strict check |
| `scripts/generator/load-sdk-targets.mjs` | 保留并增强 | 继续作为 registry 加载层，不承载渲染逻辑 |
| `generator/templates/**/*.ejs` | 通用化 | 移除 crypto 专用异常假设，补类型 / 多参数 / resource 扩展点 |
| `cpp/core/crypto/*.cpp` | 后续修复 | 收敛 mock、constant-time、错误分类等审计问题 |
| `cpp/runtime/*.h/*.cpp` | 后续修复 | 修正文档 / 实现漂移，保持 PAL 说明真实 |
| `scripts/sdk/*.mjs` | 后续修复 | 移除不必要 `shell:true`，提高 pack / materialize 可复现性 |
| `tests/**` | 新增覆盖 | 为 Parser、VerifyIR、Generator strict check、Core 语义风险补红绿用例 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### phase0 [G0 决策与边界收口]

| 步骤 | 动作 | 验收 |
|---|---|---|
| 1 | 固定 `.ofsl.ts` 是唯一书写面，AST 不落盘，IR / IDL 是唯一稳定生成制品 | 本文 `pipelineFacts` 与 `docs/development/README.md` 路由同步 |
| 2 | 明确 DSL 源由人 / AI 手写，不允许由 Generator 或 SDK 反向生成 | `structuredRules` 覆盖 `policy/dsl-authored-only` |
| 3 | 明确修复优先级：Compiler 正确性 > Generator 通用性 > Core 语义风险 > CI 无副作用 | 本文 `timeline` 固定阶段顺序 |

### phase1 [Compiler 模块化与 AST 解析]

| 步骤 | 动作 | 验收 |
|---|---|---|
| 1 | 新建 `packages/ofsl-dsl-compiler` 或 `scripts/compiler/lib` 模块层 | CLI 只剩参数、I/O 与错误输出 |
| 2 | 用 TypeScript Parser 解析 `.ofsl.ts` 为内存 AST | parser 单测覆盖合法 / 非法 class、metadata、method |
| 3 | 拆出 `parseSource`、`readMetadata`、`buildSemanticModel`、`resolveTypes`、`emitIr`、`canonicalizeIr`、`verifyIr`、`emitIdl` | 每个模块单一职责，测试可单独导入 |
| 4 | AST 不落盘，只在诊断中输出 source span / rule id | `ofsl/ir/**` 与 `ofsl/idl/**` 是唯一 compiler 落盘输出 |
| 5 | `scripts/compiler/compile-dsl.mjs --check` 继续保持兼容 | `npm run check:compiler` 行为不变 |

### phase2 [VerifyIR 与 Schema 可靠性]

| 步骤 | 动作 | 验收 |
|---|---|---|
| 1 | 将 `verify-ir-rules.json` 从元数据门禁升级为可执行规则 registry | 每条 `VIR-001..VIR-020` 有实现或显式 blocked |
| 2 | 增加 VerifyIR 红绿 fixture | 缺 service、错误 ownership、resource 生命周期、attributes.requires 等均 fail-fast |
| 3 | 扫描 `ofsl/schema/*.schema.json` 使用的关键字 | validator 覆盖列表必须等于 schema 实际使用列表 |
| 4 | 补齐本地 schema validator 或接入明确依赖 | 当前 schema 已使用的关键字必须全部被 `validate:schema` 覆盖，至少补齐 `minProperties` / `maxProperties` 等未覆盖项 |
| 5 | 保持 IDL 只做形状守卫，不做第二轮语义 Verify | 不新增 `VerifyIDLPass` |

### phase3 [Generator 通用化与严格产物检查]

| 步骤 | 动作 | 验收 |
|---|---|---|
| 1 | 拆分 Generator 为 `loadIdl`、`buildEmitContext`、`expandTemplates`、`renderTemplate`、`planArtifacts`、`checkArtifacts` | `generate-from-idl.mjs` 成为薄 CLI |
| 2 | `--check` 对期望产物缺失默认失败 | 若需要临时目录容忍，必须显式参数命名，不得静默忽略 |
| 3 | 移除 C API glue 中 crypto 专用异常硬编码 | 异常 / 状态映射从 IDL errors 或模块 profile 派生 |
| 4 | 建立 IDL 类型到 C ABI / SDK 类型的通用 adapter 层 | `bytes` 单参数只是当前特例，不是模板内隐式假设 |
| 5 | 保持 Generator 仅读 IDL，不解析 DSL、不做语义修复 | 模板 `READS_FIELDS` 与 `idlc-schema-map.json` 闭合 |

### phase4 [Core / Runtime 语义风险修复]

| 步骤 | 动作 | 验收 |
|---|---|---|
| 1 | 决定 `encrypt/decrypt` mock 的未来：保留为 smoke 锚点或改造为真实能力 | 文档与测试不再把 mock 描述为真实 crypto |
| 2 | 修复 `constantTimeEqual` 长度敏感边界 | 红绿用例覆盖等长 / 不等长 / 长度前缀异常 |
| 3 | 统一 AES-192-CBC 与 AES-128/256-CBC 错误分类 | attack 向量记录设计决定 |
| 4 | 修正 `ofsn_random.h` 与 `ofsn_runtime.cpp` 的 Emscripten CSPRNG 说明漂移 | 注释与实现一致 |
| 5 | 保持 Native / WASM 同源编译，不引入平台分端算法 | CMake 仍收集同一组 `cpp/core/<module>/*.cpp` |

### phase5 [CI / SDK / Release 无副作用加固]

| 步骤 | 动作 | 验收 |
|---|---|---|
| 1 | `ci` 中浏览器 gate 不得隐式安装依赖 | 缺 Playwright 时给出 blocked / setup 指引，安装进入显式 setup 命令 |
| 2 | `scripts/sdk/*.mjs` 移除不必要 `shell:true` | 子进程默认 `shell:false`，组合命令改为明确 argv |
| 3 | `build:all` 保持唯一外部 release/build 闭环入口 | 分步骤仍隐藏在脚本内部 |
| 4 | 补 `check:generator` strict artifact coverage | dist 缺失不再被 silent ignore |
| 5 | 完整验收分层汇报 | 区分本地通过、matrix 通过、release 通过、环境阻塞 |

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 交付物 |
|---|---|---|
| G0 | 文档化边界和修复路线 | 本文、README 路由、Progress 状态 |
| G1 | Compiler 模块化与 AST parser | Compiler 模块、parser / semantic / emit 单测 |
| G2 | VerifyIR / Schema 可靠化 | 可执行 VIR 规则、schema keyword coverage |
| G3 | Generator 通用化 | 严格 artifact check、通用 C ABI / SDK adapter |
| G4 | Core / Runtime 风险修复 | mock 边界、constant-time、错误分类、CSPRNG 注释 |
| G5 | CI / SDK 无副作用 | `shell:false`、browser setup 分离、`build:all` 验收 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| 一次性重写 Compiler | 破坏当前 MVP gate | 先抽模块并保持 `compile-dsl.mjs` CLI 兼容 |
| AST parser 引入 TypeScript 依赖和版本漂移 | 输出不稳定 | AST 不落盘；IR / IDL golden fixture 保持确定性 |
| VerifyIR 规则执行化范围过大 | 长时间无法收口 | 每条 VIR 标记 done / blocked，先覆盖当前 schema 使用面 |
| Generator 通用化时改坏现有 crypto SDK | 影响当前唯一模块 | 用 `--out-dir` 临时目录和 matrix 先跑 crypto 回归 |
| Core 语义修复改变现有向量 | 旧 smoke 失败 | attack / smoke 向量同步记录设计决定 |
| CI 自动安装依赖被当成通过 | 环境污染 | setup 和 test 分离；缺依赖返回 blocked 口径 |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### items [条目]

- feature/pipeline-hardening-plan: done: 主链路实现加固计划已落地为受管文档; type=doc; files=docs/_tooling/plan/0005-main-pipeline-implementation-hardening-plan.md; tests=docs/_tooling/plan/0005-main-pipeline-implementation-hardening-plan.md
- feature/compiler-modular-ast: partial: Compiler 已拆为 parse / metadata / semantic / type / IR / canonicalize / VerifyIR / IDL 模块且 CLI 收薄，引入 TypeScript AST 内存态解析；`resolve-types` 已覆盖 primitive 归一、`string` / `bytes` ownership 默认值、受限 `array` / `map` / `optional` 复合类型、`interface` / 对象 `type alias` / 数据 `class` 到 named `struct` 的定义来源，以及 unknown named type / 当前未支持 TS 语法 fail-fast；`enum` / `resource` DSL 来源和更完整类型语义边界仍待后续增强; type=code; files=scripts/compiler/compile-dsl.mjs,scripts/compiler/lib; tests=tests/compiler,tests/executable-contracts
- feature/verify-ir-executable: partial: `check:verify-ir-rules` 已要求每条 `VIR-001..VIR-020` 具备 implemented 映射并为已实现 VIR 补 fixtures；VIR-001..VIR-020 已全部进入 VerifyIR 可执行规则，当前 registry 为 20 条 implemented、0 条 blocked；JS-only 代码锚点尚待 AIAudit includePatterns 识别策略收敛; type=code; files=scripts/quality/check-verify-ir-rules.mjs,tests/fixtures/verify-ir/ruleFixtures.mjs; tests=tests/executable-contracts
- feature/schema-validator-coverage: partial: Schema validator 已覆盖当前 schema 实际使用关键字并补回归用例；JS-only 代码锚点尚待 AIAudit 识别策略收敛; type=code; files=scripts/lib/ofsl-contract-utils.mjs,scripts/schema/validate-ofsl-schemas.mjs,ofsl/schema; tests=tests/executable-contracts
- feature/generator-general-strict: partial: Generator `--check` 已默认阻断缺失期望产物，CLI 已拆出 IDL loader、emit context、template expansion、受控模板渲染、artifact planner/checker，C API 异常映射已从 IDL errors 派生；`emit-context` 已建立 IDL → C ABI / SDK / Node addon / TS WASM / PHP / Java / Python adapter model，模板函数入参消费已从 `fn.params[0]` 收敛到 `fn.cAbi.inputParam`、`fn.cAbi.sdk` 与预生成 body，合成多参数 IDL 已覆盖 C ABI 原型、C++ Core glue、C++ SDK、Node wrapper / NativeBinding / addon、TS WASM runtime、PHP FFI / SDK、Java SDK / JNI、Python ctypes / SDK 的多 bytes 参数 + bool / int64 / uint64 / string / UTF-8 JSON 返回 bridge；Generator 已对当前未完整闭合的非 bytes 入参、resource、enum、未知 named type 等边界 fail-fast，保持现有 crypto 生成产物稳定；更完整跨语言类型语义边界仍待继续收敛; type=code; files=scripts/generator,ofsl/registry,generator/templates,generator/src/idlc-schema-map.json,packages/ofsl-runtime; tests=tests/crypto/check-crypto-mvp.mjs,tests/executable-contracts,tests/runtime
- feature/core-runtime-risk-closure: done: 已收敛 mock 边界表述、constant-time 长度比较、AES-192-CBC 错误分类与 Emscripten CSPRNG 注释漂移; type=code; files=cpp/core/crypto,cpp/runtime,tests/modules/crypto/vectors; tests=tests/crypto,tests/framework
- feature/ci-sdk-side-effect-free: partial: 浏览器 gate 已移除隐式 Playwright 安装，SDK runShell 已改为 shell:false 并显式解析 npm/npx；`npm run audit` 包装已支持多暂存范围收窄并对 docs 暂存文件精确收窄，避免无关未跟踪文档污染当前变更审计；JS-only 代码锚点尚待 AIAudit 识别策略收敛; type=code; files=scripts/sdk/sdk-packages.mjs,scripts/quality/run-pre-commit-audit.mjs,tests/crypto/check-crypto-wasm-browser.mjs; tests=tests/executable-contracts,tests/crypto/check-crypto-wasm-browser.mjs,npm-run-audit

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/dsl-authored-only: `.ofsl.ts` MUST 由人类或 AI 按架构手写，禁止由 Generator、SDK 或 IR / IDL 反向生成; bind=feature/compiler-modular-ast
- policy/ast-in-memory-only: AST MUST 只作为 Compiler 内存态中间对象，不得落盘为可编辑或可提交制品; bind=feature/compiler-modular-ast
- policy/stable-generated-boundaries: Compiler 只允许落盘 IR / IDL，Generator 只允许从 IDL 生成下游产物; bind=feature/compiler-modular-ast,feature/generator-general-strict
- policy/single-responsibility-modules: Parser、metadata、semantic、type、IR emit、canonicalize、VerifyIR、IDL emit、template render、artifact check MUST 拆成可独立测试的模块; bind=feature/compiler-modular-ast,feature/generator-general-strict
- policy/verify-ir-executes-rules: `check:verify-ir-rules` 不能只校验 registry 元数据，必须能证明每条 active VIR 规则有执行实现或显式 blocked 记录; bind=feature/verify-ir-executable
- policy/no-silent-missing-artifacts: `check:generator` 默认 MUST 对缺失的期望产物失败，禁止静默忽略 `dist/*` 缺失; bind=feature/generator-general-strict
- policy/no-crypto-specific-generator-core: Generator 模板和 C API glue MUST 从 IDL / module profile 派生错误映射，不得硬编码 crypto 专用异常作为通用逻辑; bind=feature/generator-general-strict
- policy/no-ci-implicit-install: `npm run ci` MUST 不隐式安装 Playwright、npm 包或系统依赖；缺依赖时返回环境阻塞或提示显式 setup; bind=feature/ci-sdk-side-effect-free

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### records [记录]

- test/compiler-composite-named-type-slice: pass: Compiler 语义层已从 TS AST 收集 `interface`、对象 `type alias` 与数据 `class` 作为 named `struct` 来源，`resolve-types` 已把 `T[]` / `Array<T>` / `ReadonlyArray<T>`、`Record<string,T>` 与 `T | null` 归一为 IR `array` / `map` / `optional` typeRef；unknown named type、非对象 type alias、可省略字段 / 参数语法和未支持泛型 / tuple / 非 nullable union / intersection / Promise 均在 Compiler 阶段 fail-fast；`npm run emit:compiler` 已刷新 IR hash，`node --test tests\compiler\compileDsl.test.mjs`、`npm run check:compiler`、`npm run check:verify-ir-rules` 已通过; covers=policy/dsl-authored-only,policy/ast-in-memory-only,policy/stable-generated-boundaries,policy/single-responsibility-modules; reviewed=Codex; datetime=2026-06-30T10:07:15+08:00
- test/compiler-primitive-type-failfast-slice: pass: `resolve-types` 已明确 `boolean` / `number` / `bigint` / `string` / `Uint8Array` 到 `bool` / `float64` / `int64` / `string` / `bytes` 的归一规则，并为顶层 `string` / `bytes` 补齐 params 默认 `borrow`、returns 默认 `caller`；该切片当时覆盖 Promise / 泛型 / union / intersection 等未支持 TypeScript 类型语法 fail-fast，不再静默进入 unknown named type；受限复合类型与 named `struct` 来源已由后续 `test/compiler-composite-named-type-slice` 接管并更新边界；`node --test tests\compiler\compileDsl.test.mjs`、`npm run check:compiler`、`npm run check:verify-ir-rules`、`npm run ci:fast` 与 `npm run ci` 已通过；实现由 GPT-5.4 high 子代理落地，主代理复核并复跑; covers=policy/dsl-authored-only,policy/ast-in-memory-only,policy/stable-generated-boundaries,policy/single-responsibility-modules; reviewed=Codex; datetime=2026-06-30T09:42:11+08:00
- test/generator-cpp-sdk-adapter-boundary-slice: pass: C++ SDK 模板已改为消费 `fn.cAbi.sdk.cppReturnType` / `cppParamList` / `cppBody`，合成双 bytes 参数可渲染 C++ SDK `bool` 与 `std::string` 返回；Generator adapter model 对当前未完整闭合的非 bytes 入参、resource、enum、未知 named type 等边界 fail-fast，并为合成 `Summary` 返回显式声明 struct，避免 Generator 猜测未知类型为 JSON；`test:crypto` 生成产物锚点已从旧固定 `input_buf` 名称改为 adapter 参数名模式；`node --check scripts\generator\lib\emit-context.mjs`、`node --test tests\executable-contracts\checkGeneratorArtifacts.mjs`、`npm run emit:generator`、`npm run check:generator`、`npm run check:generator-template-contracts`、`npm run check:sdk-target-registry`、`npm run test:crypto`、`npm run ci:fast` 与 `npm run ci` 已通过; covers=policy/stable-generated-boundaries,policy/single-responsibility-modules,policy/no-silent-missing-artifacts,policy/no-crypto-specific-generator-core; reviewed=Codex; datetime=2026-06-30T09:42:10+08:00
- test/generator-multilang-string-bridge-slice: pass: `@openfsn/ofsl-runtime` 新增 `callString`，C++ glue 模板新增 `std::string` 两阶段输出重载，Generator adapter model 与 TS WASM、Node addon、PHP SDK、Java SDK / JNI、Python SDK 模板已支持合成多 bytes 参数 + `string` 返回渲染；runtime mock 覆盖 UTF-8 string decode、类型错误与状态错误分支；`node --check scripts\generator\lib\emit-context.mjs`、`node --check packages\ofsl-runtime\src\index.js`、`node --test tests\runtime\check-ofsl-runtime.mjs`、`node --test tests\executable-contracts\checkGeneratorArtifacts.mjs`、`emit:generator`、`check:generator`、`check:generator-template-contracts`、`check:sdk-target-registry`、`check:source-comments` 与 `ci:fast` 已通过；GPT-5.3-Codex 子代理仍因额度限制未执行，代码由主代理本地完成; covers=policy/stable-generated-boundaries,policy/single-responsibility-modules,policy/no-crypto-specific-generator-core; reviewed=Codex; datetime=2026-06-30T06:10:50+08:00
- test/audit-wrapper-multiscope-slice: pass: `scripts/quality/run-pre-commit-audit.mjs --audit` 已支持根据暂存变更生成多个 `--only` 范围，并对 `docs/**` 暂存文件使用精确文件路径，当前 0005 暂存集审计范围为 0005 文档、`generator/`、`packages/`、`scripts/`、`tests/`，不再被无关未跟踪 0006 文档误阻塞；`node --check scripts\quality\run-pre-commit-audit.mjs` 与 `npm run audit` 已通过，AIAudit 返回 7 条警告需人工知晓但无失败项；GPT-5.3-Codex 子代理仍因额度限制未执行，代码由主代理本地完成; covers=policy/no-ci-implicit-install; reviewed=Codex; datetime=2026-06-30T06:04:42+08:00
- test/generator-multilang-json-bridge-slice: pass: `@openfsn/ofsl-runtime` 新增 `callBytesVector` / `callJson`，Generator adapter model 与 TS WASM、Node addon、PHP FFI / SDK、Java SDK / JNI、Python ctypes / SDK 模板已支持合成多 bytes 参数 + UTF-8 JSON 返回渲染；runtime mock 覆盖 JSON decode、类型错误与状态错误分支；`node --test tests\runtime\check-ofsl-runtime.mjs`、`node --test tests\executable-contracts\checkGeneratorArtifacts.mjs`、`emit:generator`、`check:generator`、`check:generator-template-contracts`、`check:sdk-target-registry`、`check:source-comments` 与 `npm run ci` 已通过；GPT-5.3-Codex 子代理仍因额度限制未执行，代码由主代理本地完成; covers=policy/stable-generated-boundaries,policy/single-responsibility-modules,policy/no-crypto-specific-generator-core; reviewed=Codex; datetime=2026-06-30T05:54:09+08:00
- test/generator-multilang-i64-bridge-slice: pass: `@openfsn/ofsl-runtime` 新增 `callI64` / `readI64`，Generator adapter model 与 TS WASM、Node addon、PHP FFI / SDK、Java SDK / JNI、Python ctypes / SDK 模板已支持合成多 bytes 参数 + `scalar_int64` / `scalar_uint64` 返回渲染；runtime mock 覆盖 signed / unsigned bigint 返回、类型错误与状态错误分支；`node --test tests\runtime\check-ofsl-runtime.mjs`、`node --test tests\executable-contracts\checkGeneratorArtifacts.mjs`、`emit:generator`、`check:generator`、`check:generator-template-contracts`、`check:sdk-target-registry` 与 `check:source-comments` 已通过；GPT-5.3-Codex 子代理仍因额度限制未执行，代码由主代理本地完成; covers=policy/stable-generated-boundaries,policy/single-responsibility-modules,policy/no-crypto-specific-generator-core; reviewed=Codex; datetime=2026-06-30T05:38:26+08:00
- test/generator-multilang-bool-bridge-slice: pass: PHP FFI / SDK、Java SDK / JNI、Python ctypes / SDK 模板已改为消费 `emit-context` 预生成 adapter body；合成双 bytes 参数 / bool 返回 IDL 可分别渲染 PHP `callBool`、Java `boolean compare(byte[] left, byte[] right)` + JNI `jboolean` glue、Python `_call_bool` 与 `POINTER(c_int)` argtypes；`node --test tests\executable-contracts\checkGeneratorArtifacts.mjs`、`check:generator`、`check:generator-template-contracts`、`check:sdk-target-registry`、`check:source-comments` 与 `test:crypto-native` 已通过且现有 crypto 产物无 tracked diff；GPT-5.3-Codex 子代理仍因额度限制未执行，代码由主代理本地完成; covers=policy/stable-generated-boundaries,policy/single-responsibility-modules,policy/no-crypto-specific-generator-core; reviewed=Codex; datetime=2026-06-30T05:26:51+08:00
- test/generator-ts-wasm-bridge-slice: pass: `@openfsn/ofsl-runtime` 新增 `callBool` 与 `readI32`，TS WASM SDK 模板改为消费 `emit-context` 预生成方法体；合成双 bytes 参数 / bool 返回 IDL 可渲染 `callBool('ofsn_crypto_compare', this.handle, [left, right])`，runtime mock 覆盖 true / false / 空输入 / 类型错误 / 状态错误分支；`node --test tests\runtime\check-ofsl-runtime.mjs`、`node --test tests\executable-contracts\checkGeneratorArtifacts.mjs`、`check:generator`、`check:generator-template-contracts` 与 `check:sdk-target-registry` 已通过且现有 crypto 产物无 tracked diff；GPT-5.3-Codex 子代理仍因额度限制未执行，代码由主代理本地完成; covers=policy/stable-generated-boundaries,policy/single-responsibility-modules,policy/no-crypto-specific-generator-core; reviewed=Codex; datetime=2026-06-30T05:14:33+08:00
- test/generator-node-addon-bridge-slice: pass: Generator `emit-context` 新增 Node addon 预生成 body，`node_sdk/addon.cc.ejs` 保持 legacy 单 bytes 快路径并为合成双 bytes 参数 / bool 返回 IDL 渲染 N-API async work 与 sync bridge；`checkGeneratorArtifacts`、`check:generator` 与 `check:generator-template-contracts` 已通过且现有 crypto 产物无 diff；GPT-5.3-Codex 子代理因额度限制未执行，代码由主代理本地完成; covers=policy/stable-generated-boundaries,policy/single-responsibility-modules,policy/no-crypto-specific-generator-core; reviewed=Codex; datetime=2026-06-30T05:03:37+08:00
- test/generator-node-sdk-adapter-slice: pass: Generator `emit-context` 新增 SDK 方法 adapter model，`node_sdk/sdk.ts.ejs` 与 `NativeBinding.ts.ejs` 已改为消费预计算参数 / 返回类型字段；合成双 bytes 参数 / bool 返回 IDL 可渲染 Node wrapper 与 NativeBinding 多参数签名，`checkGeneratorArtifacts` 与 `check:generator` 已通过且现有 crypto 产物无 diff；Node addon 多参数执行体仍未宣称完成; covers=policy/stable-generated-boundaries,policy/single-responsibility-modules,policy/no-crypto-specific-generator-core; reviewed=Codex; datetime=2026-06-30T04:54:04+08:00
- test/generator-cpp-glue-bridge-slice: pass: Generator `emit-context` 预生成 C++ glue body，受控模板不扩展动态 if 语句；合成双 bytes 参数 / bool 返回 IDL 可渲染 Core bridge，`checkGeneratorArtifacts`、`check:generator` 与 `check:generator-template-contracts` 已通过且现有 crypto 产物无 diff; covers=policy/stable-generated-boundaries,policy/single-responsibility-modules,policy/no-crypto-specific-generator-core; reviewed=Codex; datetime=2026-06-30T04:44:28+08:00
- test/verify-ir-sixth-batch: pass: VerifyIR 新增 VIR-010 可执行规则与 fixtures，阻断 `struct` 内 `optional<T>` 字段用 `required=false` 等额外字段表达 missing-key 语义，registry 收敛为 20 条 implemented、0 条 blocked；`check:verify-ir-rules`、`check:compiler` 与 `compileDsl.test` 已通过; covers=policy/verify-ir-executes-rules; reviewed=Codex; datetime=2026-06-30T04:40:57+08:00
- test/verify-ir-fifth-batch: pass: VerifyIR 新增 VIR-008 / VIR-012 可执行规则与 fixtures，Compiler 语义层解析 `@ofsl.ownership` / `@ofsl.holds`，registry 收敛为 19 条 implemented、1 条 blocked；`check:verify-ir-rules` 与 `check:compiler` 已通过; covers=policy/verify-ir-executes-rules; reviewed=Codex; datetime=2026-06-30T04:31:03+08:00
- test/verify-ir-fourth-batch: pass: VerifyIR 新增 VIR-007 / VIR-009 / VIR-011 / VIR-014 可执行规则与 fixtures，registry 收敛为 17 条 implemented、3 条 blocked；`check:verify-ir-rules` 已通过; covers=policy/verify-ir-executes-rules; reviewed=Codex; datetime=2026-06-30T04:21:09+08:00
- test/main-pipeline-hardening-third-batch: pass: VerifyIR 新增 VIR-004 / VIR-005 / VIR-006 / VIR-017 可执行规则与 fixtures，Generator 新增 C ABI adapter model 与模板入口收敛；focused gates `check:compiler`、`check:verify-ir-rules`、`check:generator`、`check:generator-template-contracts`、`checkGeneratorArtifacts` 已通过; covers=policy/stable-generated-boundaries,policy/single-responsibility-modules,policy/verify-ir-executes-rules,policy/no-silent-missing-artifacts,policy/no-crypto-specific-generator-core; reviewed=Codex; datetime=2026-06-30T04:13:59+08:00
- test/generator-cabi-adapter-model: pass: `emit-context` 已生成函数级 C ABI adapter model，模板不再直接读取 `fn.params[0]`，合成双 bytes 参数 / bool 返回 IDL 的 C 原型与现有 crypto 产物稳定性已通过 `check:generator` 和 `checkGeneratorArtifacts`; covers=policy/stable-generated-boundaries,policy/single-responsibility-modules,policy/no-silent-missing-artifacts,policy/no-crypto-specific-generator-core; reviewed=Codex; datetime=2026-06-30T04:09:28+08:00
- test/main-pipeline-hardening-second-batch: pass: AST parser、VerifyIR fixtures、Generator 模块拆分和受控模板渲染已通过 `ci:fast`；完整 VIR 语义和通用 adapter 仍 partial; covers=policy/dsl-authored-only,policy/ast-in-memory-only,policy/stable-generated-boundaries,policy/single-responsibility-modules,policy/verify-ir-executes-rules,policy/no-silent-missing-artifacts,policy/no-crypto-specific-generator-core; reviewed=Codex; datetime=2026-06-30T03:55:29+08:00
- test/main-pipeline-hardening-implementation-batch: pass: 首批过 `ci:fast` 与 `test:matrix:crypto`；AST parser 和部分 VIR 仍 partial; covers=policy/dsl-authored-only,policy/ast-in-memory-only,policy/stable-generated-boundaries,policy/single-responsibility-modules,policy/verify-ir-executes-rules,policy/no-silent-missing-artifacts,policy/no-ci-implicit-install; reviewed=Codex; datetime=2026-06-30T02:40:00+08:00
- test/compiler-modular-ast-implementation: pass: Compiler 拆模块，`check:compiler`、`validate:schema`、`compileDsl.test` 通过; covers=policy/dsl-authored-only,policy/ast-in-memory-only,policy/single-responsibility-modules; reviewed=Codex; datetime=2026-06-30T02:40:00+08:00
- test/generator-strict-implementation: pass: 缺失产物不再静默忽略，Generator / 模板 / registry 门禁通过; covers=policy/stable-generated-boundaries,policy/no-silent-missing-artifacts,policy/no-crypto-specific-generator-core; reviewed=Codex; datetime=2026-06-30T02:40:00+08:00
- test/ci-sdk-side-effect-free-implementation: pass: 浏览器 gate 无隐式安装，SDK `runShell` 为 `shell:false`; covers=policy/no-ci-implicit-install; reviewed=Codex; datetime=2026-06-30T02:40:00+08:00
- test/schema-validator-coverage-implementation: pass: schema keyword 回归已补；精确覆盖 `tests=tests/executable-contracts`; covers=policy/stable-generated-boundaries; reviewed=Codex; datetime=2026-06-30T02:40:00+08:00
- test/core-runtime-risk-closure-implementation: pass: 恒时比较、AES-192-CBC 错误分类、CSPRNG 注释已闭合；精确覆盖 `tests=tests/crypto,tests/framework`; covers=policy/stable-generated-boundaries; reviewed=Codex; datetime=2026-06-30T02:40:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active；G0 文档计划已创建，第十七批实现加固已推进 Compiler primitive 类型归一 / 未支持 TS 类型 fail-fast 与 Generator C++ SDK adapter / 类型边界 fail-fast；TypeScript AST parser、VerifyIR 可执行 fixtures、Generator 单一职责拆分、C ABI / SDK / Node addon / TS WASM / PHP / Java / Python adapter model、模板入口收敛、C++ glue / C++ SDK 多参数合成桥接、Node wrapper / NativeBinding 多参数签名渲染、Node addon 多 bytes 参数 + bool / int64 / uint64 / string / UTF-8 JSON 返回 bridge、TS WASM runtime bridge、PHP FFI / SDK、Java SDK / JNI、Python ctypes / SDK 多 bytes 参数 bridge 已落地，后续仍保留更完整跨语言类型语义边界等增量项。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是继续把已落地的主链路加固从代码、测试、审计和验收记录四者闭合，并把未完成的 Compiler `enum` / `resource` DSL 来源、Generator 非 bytes 入参 / resource / enum 等更完整跨语言类型语义边界、JS-only 代码锚点识别策略作为后续增量项继续收敛。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成：G0 计划、AST 不落盘、DSL 手写、IR / IDL 与下游生成责任边界已固定；Compiler 已拆为模块化 AST / semantic / type / emit / VerifyIR / IDL 链路，`resolve-types` 已覆盖 primitive 归一、`string` / `bytes` ownership 默认值、受限复合类型归一、named `struct` AST 定义来源和未支持 TypeScript 类型语法 fail-fast；Schema 关键字覆盖、缺失产物严格检查、Core / Runtime 风险闭环与 CI / SDK 无副作用改造已落地；`npm run audit` 已能对当前多顶层暂存集执行精确范围审计且不受无关未跟踪 0006 文档污染；`VIR-001..VIR-020` 均已执行化。Generator 已建立 C ABI / SDK adapter model，C++ Core glue、C++ SDK、Node wrapper / NativeBinding / addon、TS WASM runtime、PHP FFI / SDK、Java SDK / JNI、Python ctypes / SDK 均已覆盖合成多 bytes 参数 + bool / int64 / uint64 / string / UTF-8 JSON 返回 bridge，并对当前未完整闭合的非 bytes 入参、resource、enum、未知 named type 等边界 fail-fast，保持现有 crypto 生成产物稳定。待处理：Compiler `enum` / `resource` DSL 来源、Generator 更完整跨语言类型语义边界、JS-only 代码锚点识别策略仍需继续收敛。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.18 | 2026-06-30 | 新增 Compiler 受限复合类型与 named struct AST 来源落地记录，并刷新 compiler IR hash。
- 1.17 | 2026-06-30 | 新增 Compiler primitive 类型归一 / 未支持 TS 类型 fail-fast 与 Generator C++ SDK adapter / 类型边界 fail-fast。
- 1.16 | 2026-06-30 | 新增多 bytes 参数 + `string` 返回 bridge。
- 1.15 | 2026-06-30 | `npm run audit` 支持多暂存范围与 docs 文件精确收窄。
- 1.14 | 2026-06-30 | 新增多 bytes 参数 + UTF-8 JSON 返回 bridge。
- 1.13 | 2026-06-30 | 新增多 bytes 参数 + int64 / uint64 返回 bridge。
- 1.12 | 2026-06-30 | 同步 PHP / Java / Python 多 bytes + bool bridge。
- 1.11 | 2026-06-30 | 同步 TS WASM `callBool` 与模板方法体。
- 1.10 | 2026-06-30 | 同步 Node addon 多 bytes + bool bridge。
- 1.9 | 2026-06-30 | 同步 Node SDK adapter model。
- 1.8 | 2026-06-30 | 同步 C++ Core glue 合成桥接。
- 1.7 | 2026-06-30 | VerifyIR registry 收敛为 20 implemented / 0 blocked。
- 1.6 | 2026-06-30 | 同步 cross-module resource 与 transfer/holds 规则。
- 1.5 | 2026-06-30 | 同步 resource ownership / lifecycle 等规则。
- 1.4 | 2026-06-30 | 同步 VerifyIR 类型规则与 C ABI adapter。
- 1.3 | 2026-06-30 | 同步 AST parser、fixtures 与 Generator 拆分。
- 1.2 | 2026-06-30 | 首批实现与本地验收记录落地。
- 1.1 | 2026-06-30 | 修正 schema validator 缺口与 tests 路径。
- 1.0 | 2026-06-30 | 首版主链路加固计划。
