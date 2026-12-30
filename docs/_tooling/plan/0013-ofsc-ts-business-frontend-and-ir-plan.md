---
id: ofsl-tooling-ofsc-ts-business-frontend-and-ir-plan
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: _tooling
version: "1.1"
datetime: "2026-07-18T00:00:00+08:00"
---

# title [OFSC 业务 TypeScript 前端与 IR 子方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本文件是 OFSL 侧的 OFSC frontend / Business IR 合同镜像；真实实现、代码 feature 与测试状态只由 `OpenFSN-OFSC/docs/plan/0003-business-native-compilation-plan.md` 管理。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 总方案入口 |
| `scope` | OFSC 前端、Profile 和 IR 边界 |
| `overview` | 前端与 IR 的目的、背景、读者和边界 |
| `architecture` | 解析、检查、IR 和诊断链路 |
| `versionPlan` | 四版本前端能力 |
| `dependencies` | frontend / IR 的跨仓前置条件 |
| `implementationPlan` | 实施步骤 |
| `timeline` | 里程碑 |
| `acceptance` | 前端与 IR 验收 |
| `risks` | 风险与缓解 |
| `featureList` | 可追踪交付物 |
| `structuredRules` | 前端规则 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[0012-ofsc-business-native-compilation-plan.md](0012-ofsc-business-native-compilation-plan.md)

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| OFSC 负责 | 不负责 |
|---|---|
| 业务源码入口、模块图、业务类型、Native Profile、业务 IR、诊断、生成元数据 | OFSL DSL、OFSL IR/IDL、C++ Core、Node API、浏览器 API、UI |

目标目录由 OFSC plan 0003 管理；本文不把 OFSC sibling 路径登记为 OFSL 仓内可执行 feature。

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

本子方案把总方案中的 OFSC frontend / Business IR 细化为跨仓合同镜像。它只约束业务源码的静态分析和中间表示，不实现 OFSL 基础能力，也不实现 UI、Node 或浏览器 API。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

固定 TypeScript / checked JavaScript 源码进入 Native backend 前的类型、模块、宿主能力和 IR 边界，避免 C++ backend 重新猜测 JavaScript 语义。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSL 已有领域中立 Restricted TS 最小公共基础，OFSC 需要在其上建立业务专属的 Native Profile 和 Business IR。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSC 编译器、业务模块和测试维护者，以及 OFSL tooling 维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

业务 frontend 和 IR 属于 OFSC；OFSL 只提供领域中立 parser、allowlist 和 schema helper。

## architecture [架构边界]
> 要求：说明解析、检查、IR 和 backend 的依赖方向与所有权。

```text
TypeScript / checked JavaScript source
  -> TypeScript compiler API (canonical syntax/type truth)
  -> @openfsn/codegen-kit/restricted-ts pure primitives
  -> OFSC Native Profile checker
  -> OFSC Business IR
  -> C++ backend
```

| 组件 | 规则 |
|---|---|
| Parser | TypeScript compiler API 是 canonical syntax/type truth；OFSC 通过 OFSL `@openfsn/codegen-kit` 的公开 wrapper 使用，不复制 parser |
| Type checker | 锁定 TypeScript 与公共 schema 版本并读取 TS 类型信息；禁止先转 JS 再丢弃类型；SWC 若被使用只能做非语义预扫描 |
| checked JavaScript | 只接受 `checkJs`、JSDoc 或可证明推断形成的闭集类型；`any`、未解析 `unknown` 和无法证明的动态属性访问必须在 frontend 拒绝 |
| Native Profile | allowlist / denylist、版本门槛和业务语义全部归 OFSC；OFSL 不提供 NativeProfile policy |
| Module graph | 默认只允许静态 `import/export` |
| Host API | Node、Browser、UI 和未登记外部模块在检查期拒绝 |
| Business IR | 只表达 OFSC 业务函数、状态、数据、错误和 OFSL capability 调用 |
| Diagnostics | 错误必须指出文件、行列、规则、修复建议和版本门槛 |

## versionPlan [版本方案]
> 要求：列出版本阶段、能力范围和升级门槛。

| 版本 | 前端与 IR 范围 |
|---|---|
| MVP | TypeScript / checked JavaScript 的固定闭集对象、数组、字符串、数字、TypedArray、同步函数、静态模块 |
| 1.0 | 类、闭集泛型、Map/Set、异常、业务 schema 和 capability call |
| 2.0 | 闭包、Promise/async、Iterator/Generator 的显式 IR |
| 3.0 | 声明范围内完整 ECMAScript 业务语义、动态特性诊断和 fallback 标记 |

## dependencies [依赖]
> 要求：列出本方案依赖的外部系统、团队或前置条件。

1. 依赖 0014 的正式 package exports、canonical AST projection、类型/效应事实和 schema 原语。
2. `NativeProfileV1`、Business IR schema 与诊断码由 OFSC plan 0003 版本化；未冻结前 0015 backend 不得开始语义 lowering。
3. fallback 标记只表达需要 2.0 Decision 的事实，不授权启用 JS runtime。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] 将 OFSL 侧 frontend / IR 合同镜像路由到 OFSC plan 0003。
- [ ] 由 OFSC plan 0003 固定 `NativeProfileV1`、Business IR schema、deterministic serialization 和 verifier。
- [ ] 由 OFSC plan 0003 为支持能力与禁止能力补正负 fixture 和诊断快照。
- [ ] 由 OFSC plan 0003 保证 Business IR 是 C++ backend 唯一语义输入。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| MVP | 形成可验证 frontend / IR | 后续批次 | Native Profile、Business IR schema、正负 fixture |
| 1.0 | 稳定业务 IR | 后续批次 | 类型、模块、错误和 capability call 版本化 |
| 2.0 | 支持复杂控制流 | 后续批次 | async、闭包、Iterator/Generator IR |
| 3.0 | 声明范围完整 | 后续批次 | conformance matrix、迁移文档和 release evidence |

## acceptance [验收]
> 要求：说明各版本的真实验收证据和完成定义。

| 版本 | 必须证据 |
|---|---|
| MVP | Node / Browser API 负向检查、checked JavaScript 闭集类型正负 fixture、固定类型 IR schema |
| 1.0 | 类型、模块、错误和 capability call 的版本化 IR 与 consumer fixture |
| 2.0 | async、闭包、Iterator/Generator 的 IR、诊断和 fallback 标记 |
| 3.0 | OFSC `contracts/business-native/release-matrix.v1.json` required cells 100% 通过、依赖图无 Node/Browser 泄漏、迁移和 release evidence |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| 直接复用 JS 输出而丢失 TS 类型 | C++ lowering 不稳定 | 直接读取 AST 和类型信息 |
| Business IR 与 OFSL IR 混用 | 破坏主链路 | 目录、schema 和 owner 分离 |
| 动态特性提前进入 MVP | 计划膨胀 | deny-by-default，按版本逐项放开 |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/ofsc-frontend-ir-contract-mirror: done: OFSC Native Profile、Business IR 与诊断边界的 OFSL 合同镜像已成文；不代表 OFSC 实现完成; type=doc; files=docs/_tooling/plan/0013-ofsc-ts-business-frontend-and-ir-plan.md; tests=docs/_tooling/plan/0013-ofsc-ts-business-frontend-and-ir-plan.md

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/frontend-reuses-restricted-ts: OFSC frontend 必须复用 OFSL `@openfsn/codegen-kit/restricted-ts` 的纯公开原语，不得复制 parser，也不得要求 OFSL 实现 NativeProfile policy; bind=feature/ofsc-frontend-ir-contract-mirror
- policy/business-ir-owned-by-ofsc: OFSC Business IR 不得写入 OFSL `ofsl/ir/**` 或 `ofsl/idl/**`; bind=feature/ofsc-frontend-ir-contract-mirror
- policy/no-js-first-lowering: Native codegen 不得以 TS->JS 后再推断业务类型作为主链路; bind=feature/ofsc-frontend-ir-contract-mirror
- policy/compile-diagnostics-stable: 不支持的源码必须返回 `OFSC_UNSUPPORTED_SYNTAX`、`OFSC_FEATURE_REQUIRES_VERSION`、`OFSC_TYPE_NOT_CLOSED` 或 `OFSC_HOST_API_FORBIDDEN` 等稳定编译诊断；`blocked` / `unavailable` 只用于交付或加载失败; bind=feature/ofsc-frontend-ir-contract-mirror
- policy/checked-js-closed-types: checked JavaScript 只有在 `checkJs`、JSDoc 或推断可证明闭集类型时允许进入 Business IR；`any`、未解析 `unknown` 和动态宿主访问必须拒绝; bind=feature/ofsc-frontend-ir-contract-mirror
- policy/host-api-deny-by-default: Node 仅可作为编译期工具宿主；运行产物中的 Node、Browser、UI 和未登记动态能力必须 fail-closed; bind=feature/ofsc-frontend-ir-contract-mirror
- policy/ir-deterministic: 同源、同工具版本和同 lock 输入必须生成相同 Business IR; bind=feature/ofsc-frontend-ir-contract-mirror

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/ofsc-frontend-contract-audit-correction: pass: 已完成 canonical frontend、稳定诊断与 OFSC plan 0003 路由的文档审计修正；未运行或宣称 OFSC compiler 测试通过; covers=policy/frontend-reuses-restricted-ts,policy/compile-diagnostics-stable; reviewed=Codex; datetime=2026-07-18T15:48:09+08:00
- test/ofsc-frontend-plan-created: pass: frontend / IR 方案已创建并通过定向 AIAudit；实现和 OFSC compiler CI 仍待完成; covers=policy/frontend-reuses-restricted-ts,policy/business-ir-owned-by-ofsc; reviewed=Codex; datetime=2026-07-18T00:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

OFSL 合同镜像已成文；OFSC Native Profile、Business IR 与真实测试状态仍由 plan 0003 标记 pending。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持本文与 OFSC plan 0003 同步；先冻结 `NativeProfileV1`、Business IR schema 和稳定诊断，再允许 C++ backend 开始 lowering。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

OFSL `@openfsn/codegen-kit/restricted-ts` 已有最小复用切片；本轮仅完成合同审计修正，OFSC Native Profile、Business IR、负向 fixture 和 compiler gate 尚未实现。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1 | 2026-07-18 | 审计修正：改为 OFSC contract mirror，固定 canonical TypeScript 语义真源、稳定编译诊断和 plan 0003 执行入口。
- 1.0 | 2026-07-18 | 创建 OFSC 业务 TypeScript 前端与 IR 子方案。
