---
id: ofsl-tooling-reusable-ts-native-tooling-plan
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: _tooling
version: "1.3"
datetime: "2026-07-19T13:42:00+08:00"
---

# title [OFSL 可复用 TypeScript Native Tooling 子方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本子方案定义 OFSL 只实现领域中立的 TypeScript parser、Restricted TS 语法/事实 canonical AST projection、类型/效应事实、schema 与纯 emitter 原语，不实现 OFSC Native Profile policy、语义 lowering 或 runtime helper；该 projection 不是 `.ofsl.ts` Compiler AST / IR，也不是第二书写面。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 总方案入口 |
| `scope` | OFSL 可实现和禁止实现的内容 |
| `overview` | 公共 tooling 的目的、背景、读者和边界 |
| `architecture` | 与 OFSL 主链路和公共包的关系 |
| `versionPlan` | 四版本 tooling 能力 |
| `dependencies` | 公共 tooling 的前置条件 |
| `implementationPlan` | OFSL 实施步骤 |
| `timeline` | 里程碑 |
| `acceptance` | 公共包和主链路验收 |
| `risks` | 风险与缓解 |
| `featureList` | 可追踪交付物 |
| `structuredRules` | OFSL 约束 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[0012-ofsc-business-native-compilation-plan.md](0012-ofsc-business-native-compilation-plan.md)

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| OFSL 可以实现 | OFSL 禁止实现 |
|---|---|
| `@openfsn/codegen-kit/restricted-ts` parser wrapper、Restricted TS 语法/事实 canonical AST projection、类型/效应事实、schema、确定性序列化和纯 emitter / naming 原语 | `.ofsl.ts` Compiler AST / IR 或第二书写面、OFSC Native Profile policy、版本 allowlist、业务 IR、语义 lowering、ABI/内存语义、标准 JS runtime helper、fallback、UI、Node/Browser runtime API |

目标目录：`packages/codegen-kit/src/restricted-ts/**`、必要时新增的 `packages/codegen-kit/src/native/**` 纯原语、`packages/codegen-kit/test/codegenKit.test.mjs`、`packages/codegen-kit/test/restrictedTsCore.test.mjs`、`packages/codegen-kit/package.json`、相关 `docs/_tooling/plan/**`。

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

本子方案只抽取可以被多个消费方复用且不决定业务语义的语言/生成原语，不把 OFSC Native Profile、业务流程、action、Business IR、领域 lowering 或 runtime helper 写入 OFSL。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

把已有 Restricted TS 最小切片扩展为可审计、可独立安装和可供 OFSC 消费的公共 tooling。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`0010` 已固化 parser、allowlist、类型闭集和公共包边界，本子方案只在该边界上继续收敛 Native tooling。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL compiler / generator / package 维护者和 OFSC 编译器消费者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

领域中立能力可以进入 OFSL；OFSC 业务语义必须留在 OFSC。

## architecture [架构边界]
> 要求：说明公共 tooling 与 OFSL 主链路、公共包和消费方的依赖方向。

OFSL 原有主链路必须保持：

```text
OFSL .ofsl.ts
  -> OFSL IR / IDL
  -> Generator
  -> C API / C++ Core / SDK
```

本子方案提供旁路公共工具：

```text
OFSC business source
  -> OFSL codegen-kit public API
  -> OFSC Business IR
```

公共包不得读取 OFSC 私有目录，不得在 OFSL `cpp/core/**` 生成业务实现，不得改变 OFSL H1-H5 / P1-P15。TypeScript compiler API 是 parser/type 语义真源；canonical AST projection 只投影 Restricted TS 语法与可复用事实，不复用或替代 `.ofsl.ts` Compiler AST / IR，也不形成第二书写面。OFSL 输出事实和纯原语，消费方自行定义 policy 和 lowering；tooling diagnostics 只属于 codegen-kit 本地解析、schema 和 emitter 失败，不得进入 `ofsn_*` C ABI、IDL `errors.values` 或 OFSL 全局错误注册表。

## versionPlan [版本方案]
> 要求：列出版本阶段、能力范围和升级门槛。

| 版本 | OFSL tooling 交付 |
|---|---|
| MVP | parser wrapper、canonical AST projection、类型/效应事实、schema helper、package exports |
| 1.0 | deterministic serialization、纯 naming / escaping / token emitter 原语、通用依赖事实扫描 |
| 2.0 | 不新增语义 lowering；只在至少两个领域中立消费者证明复用后扩展控制流/捕获事实表示 |
| 3.0 | 稳定公共 primitive API、版本迁移、pack/fresh-install/offline smoke 和公共包 release gate |

## dependencies [依赖]
> 要求：列出本方案依赖的外部系统、团队或前置条件。

1. 以 0010 的 Restricted TS Core 和 TypeScript compiler API 为输入真源，不建立第二套 parser/compiler。
2. 新 primitive 必须至少由两个领域中立消费者证明复用价值；只有 OFSC 单一需求时留在 OFSC。
3. package exports、schema version 与 focused tests 必须先稳定，0013 才能把它作为 NativeProfile 输入。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] 审查 `0010` 已有 Restricted TS Core，只补 parser / AST / type / effect / schema 的领域中立事实。
- [ ] 新增 Native tooling 子路径前证明它仅包含纯 emitter / naming 原语，不形成第二套 OFSL DSL compiler、NativeProfile policy 或 semantic lowering；当前证据不足，未新增 `src/native/**`。
- [x] 为 public API、schema、确定性输出和版本迁移补 `codegenKit.test.mjs` / `restrictedTsCore.test.mjs`。
- [x] 为公共 schema 建立显式字段 allowlist，并增加 semantic leakage negative fixtures：注入 NativeProfile policy、action/state、Business IR、lowering、ABI/内存和 runtime helper 字段时必须 fail-fast。
- [x] 将公共包接入 `package.json.openfsn`、pack、fresh install 和 offline tooling smoke；不得把 tooling 元数据混入 OFSL capability consumer manifest。
- [x] 保持 `scripts/**` 只做内部 wrapper，公共逻辑必须经 package exports / CLI 暴露。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| MVP | 稳定 Restricted TS 公共入口 | 后续批次 | parser、AST、type/effect facts、schema、exports |
| 1.0 | 纯 emitter 原语可被多个消费者复用 | 后续批次 | naming、escaping、token emission、依赖事实扫描 |
| 2.0 | 事实模型按真实复用需求扩展 | 后续批次 | 经双消费者证明的控制流/捕获事实；无 semantic lowering |
| 3.0 | 公共包发布闭环 | 后续批次 | API 稳定、迁移、pack、fresh install、offline gate |

## acceptance [验收]
> 要求：说明公共包、主链路和跨仓消费的真实验收证据。

| 验收项 | 要求 |
|---|---|
| focused | `node --test packages/codegen-kit/test/codegenKit.test.mjs packages/codegen-kit/test/restrictedTsCore.test.mjs` 通过 |
| 主链路 | 重要实现批次后 OFSL `npm run ci` 无回归；本文档修正不以未运行 CI 冒充通过 |
| 公共包 | workspace、pack、fresh install、offline smoke 通过 |
| 边界 | OFSL audit 证明无 OFSC 业务字符串、业务目录或 sibling 依赖 |
| AST projection | 只包含 Restricted TS 语法/事实投影；负向断言其不接受或发射 `.ofsl.ts` Compiler AST / IR 元数据，不形成第二书写面 |
| Schema allowlist | 公共 schema 显式 allowlist 语法/事实字段；NativeProfile policy、action/state、Business IR、semantic lowering、ABI/内存语义和 runtime helper 泄漏 fixture 必须拒绝 |
| Diagnostics | tooling-local diagnostics 可被 OFSC 独立消费，但不得写入 `ofsn_*`、IDL `errors.values` 或 OFSL 全局错误注册表 |
| API | package exports、schema、tooling-local diagnostics、版本字段可被 OFSC 独立消费 |
| 兼容 | OFSC 可以在不读取 OFSL 源码和根脚本的情况下调用公共入口 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| 公共 tooling 混入 OFSC 语义 | OFSL 变成业务层 | domain-neutral review 和负向扫描 |
| 泛化字段名掩盖 semantic leakage | NativeProfile / Business IR / ABI/runtime 语义绕过领域中立边界 | schema allowlist 与 semantic leakage negative fixtures fail-fast |
| 公共包提前扩张 | OFSL 主链路回归 | `0010` 的 ofsl-chain-first 规则 |
| 直接消费 sibling 源码 | 离线安装和 release 失真 | exports、manifest、fresh install gate |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/reusable-ts-fact-tooling: done: 已交付领域中立 parser wrapper、canonical AST projection、版本化 type/effect facts、schema allowlist 和确定性序列化；不包含 OFSC NativeProfile policy、Business IR 或 lowering; type=code; files=packages/codegen-kit/src/restricted-ts,packages/codegen-kit/src/index.js; tests=packages/codegen-kit/test/restrictedTsCore.test.mjs,packages/codegen-kit/test/codegenKit.test.mjs
- feature/reusable-pure-emitter-primitives: pending: 纯 naming、escaping 与 token emitter 原语；不含 ABI 或 semantic lowering; type=code; files=packages/codegen-kit/src/native; tests=packages/codegen-kit/test/codegenKit.test.mjs
- feature/reusable-native-package-delivery: done: `@openfsn/codegen-kit/restricted-ts` 经正式 package exports、tgz pack、fresh install 与 offline-cache-assisted smoke 证明可消费；`src/native/**` 未新增; type=code; files=packages/codegen-kit/package.json,tests/build/check-foundation-consumer-install.mjs; tests=packages/codegen-kit/test/codegenKit.test.mjs,tests/build/check-foundation-consumer-install.mjs

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/tooling-domain-neutral: OFSL tooling 必须领域中立，不得包含 OFSC NativeProfile policy、action、状态、Business IR、semantic lowering 或 runtime helper; bind=feature/reusable-ts-fact-tooling,feature/reusable-pure-emitter-primitives,feature/reusable-native-package-delivery
- policy/canonical-ast-projection-only: canonical AST projection 只能表达 Restricted TS 语法与领域中立事实，不得复用或替代 `.ofsl.ts` Compiler AST / IR，也不得形成第二书写面; bind=feature/reusable-ts-fact-tooling
- policy/tooling-local-diagnostics: codegen-kit diagnostics 只描述 tooling-local 解析、schema、序列化或 emitter 失败，不得进入 `ofsn_*` C ABI、IDL `errors.values` 或 OFSL 全局错误注册表; bind=feature/reusable-ts-fact-tooling,feature/reusable-pure-emitter-primitives
- policy/schema-allowlist-negative-fixtures: 公共 schema 必须显式 allowlist 语法/事实字段，并以负向 fixture 拒绝 NativeProfile policy、action/state、Business IR、semantic lowering、ABI/内存语义和 runtime helper 泄漏; bind=feature/reusable-ts-fact-tooling,feature/reusable-pure-emitter-primitives
- policy/ofsl-mainline-unchanged: tooling 变更不得绕过或改变 OFSL DSL -> IR -> IDL -> Generator -> Core -> SDK 主链路; bind=feature/reusable-ts-fact-tooling,feature/reusable-pure-emitter-primitives
- policy/pure-emitter-only: `src/native/**` 若新增，只能提供无业务、无 ABI 语义、无运行时状态的纯 naming / escaping / token emitter 原语; bind=feature/reusable-pure-emitter-primitives
- policy/public-package-only: OFSC 只能通过 package exports、CLI 或正式打包的 schema / tooling artifact 消费 OFSL tooling；不得把 capability manifest 或 `dist/sdk/**` 内部路径当 tooling API; bind=feature/reusable-native-package-delivery
- policy/no-sibling-import: 发布包和公共 API 不得依赖 sibling 源码、绝对路径或未登记 `dist/**`; bind=feature/reusable-native-package-delivery
- policy/fresh-install-before-release: 公共 tooling release 前必须通过 fresh install 和 offline smoke; bind=feature/reusable-native-package-delivery

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/reusable-ts-native-tooling-mvp: pass: RED 先以缺失 `createRestrictedTsCanonicalAstProjection` 导出失败；GREEN 后 `node --test packages/codegen-kit/test/codegenKit.test.mjs packages/codegen-kit/test/restrictedTsCore.test.mjs`、`npm --workspace @openfsn/codegen-kit test`、`npm run pack:codegen-kit`、consumer-kit 最小 pack 与 `node tests/build/check-foundation-consumer-install.mjs --version 0.1.0` 均 exit 0；确认 `restricted-ts-canonical-ast-v1` 可从 fresh installed package export 消费且无 sibling 源码依赖; covers=policy/tooling-domain-neutral,policy/canonical-ast-projection-only,policy/schema-allowlist-negative-fixtures,policy/public-package-only,policy/no-sibling-import,policy/fresh-install-before-release; reviewed=Codex; datetime=2026-07-19T13:42:00+08:00
- test/tooling-projection-diagnostics-boundary-doc: pass: 定向文档断言与 git diff check 通过，确认 canonical AST projection、tooling-local diagnostics、schema allowlist 和 semantic leakage negative fixtures 边界已成文；negative fixtures 与实现测试仍 pending; covers=policy/canonical-ast-projection-only,policy/tooling-local-diagnostics,policy/schema-allowlist-negative-fixtures; reviewed=Codex-subagent; datetime=2026-07-19T06:21:26+08:00
- test/reusable-native-tooling-contract-audit-correction: pass: 已完成纯 primitive 边界和真实 codegen-kit 测试路径的文档审计修正；未运行或宣称实现测试通过; covers=policy/tooling-domain-neutral,policy/pure-emitter-only; reviewed=Codex; datetime=2026-07-18T15:48:09+08:00
- test/reusable-native-tooling-plan-created: pass: OFSL tooling 子方案已创建并通过定向 AIAudit；公共包实现和 release gate 仍待完成; covers=policy/tooling-domain-neutral,policy/public-package-only; reviewed=Codex; datetime=2026-07-18T00:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

MVP done；`@openfsn/codegen-kit/restricted-ts` 已有 parser wrapper、canonical AST projection、版本化 type/effect facts、schema allowlist、确定性序列化、semantic leakage fail-fast、正式 package export 与 fresh/offline 安装证据。纯 emitter / naming primitive 仍 pending，且因尚无两个领域中立消费者证据，本轮未新增 `src/native/**`。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

将 OFSL 侧 MVP 作为 OFSC 后续 Native Profile / Business IR / C++ backend 的正式输入前置；继续以两个真实消费者证明是否需要新增 `src/native/**`，NativeProfile policy、semantic lowering 和 runtime helper 不进入 OFSL。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Restricted TS 公共包 MVP 已可被 OFSC 通过 `@openfsn/codegen-kit/restricted-ts` 正式 package export 消费；canonical AST projection 不是 `.ofsl.ts` Compiler AST / IR 或第二书写面，diagnostics 仅为 tooling-local，schema allowlist / semantic leakage negative fixtures 已落地。纯 emitter 原语、双消费者 `src/native/**` 证明和正式 public release 仍未实施；本轮不改变 OFSL `DSL -> IR -> IDL -> Generator -> Core -> SDK` 主链路。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-07-19 | 落地 0014 MVP：Restricted TS canonical projection、type/effect facts、schema allowlist、确定性序列化、semantic leakage fail-fast、package export 与 fresh/offline smoke；因双消费者证据不足未新增 `src/native/**`。
- 1.2 | 2026-07-19 | 明确 canonical AST projection 仅为 Restricted TS 语法/事实投影且不是 `.ofsl.ts` Compiler AST / IR 或第二书写面；限定 tooling-local diagnostics，并新增 schema allowlist / semantic leakage negative fixtures 验收。
- 1.1 | 2026-07-18 | 审计修正：收敛为 parser / AST / type / effect / schema 与纯 emitter 原语，移除 NativeProfile policy、semantic lowering 和 runtime helper，并绑定真实测试文件。
- 1.0 | 2026-07-18 | 创建 OFSL 可复用 TypeScript Native Tooling 子方案。
