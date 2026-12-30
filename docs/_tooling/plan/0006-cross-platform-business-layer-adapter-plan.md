---
id: ofsl-tooling-cross-platform-business-layer-adapter-plan
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: docs
version: "1.3"
datetime: "2026-07-01T13:49:28+08:00"
---

# title [OFSL 业务层跨平台适配方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**地位**：通用模式 / 边界文档。用于指导上层应用在不同宿主（Web/Node/Native）复用同一套业务代码，不替代 OFSL 架构 SSOT，也不再作为 OFSL 仓内实现 `packages/business/*` 的执行计划。
**适用范围**：限定于“业务层如何消费 OFSL 一体化 SDK 接口”的 adapter 模式与边界；具体 OFSC real adapter、OFSL consumer package / manifest / Native 交付由 `0007`、`0008` 或消费方仓库追踪。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `relatedPlans` | 相关方案索引与分工 |
| `overview` | 目的、背景、边界与决策结论 |
| `scope` | 本方案覆盖和不覆盖的业务层适配范围 |
| `currentState` | 当前仓库已存在的复用基础（统一接口与 adapter） |
| `adapterArchitecture` | 业务层适配器方案与文件路径映射 |
| `buildDeployment` | 业务层是翻译为平台语言还是链接静态/动态库 |
| `implementationPlan` | 通用模式收口步骤与后续方案路由 |
| `timeline` | 推荐里程碑、边界状态与承接文档 |
| `risks` | 风险与缓解策略 |
| `featureList` | 可追踪落地项 |
| `structuredRules` | 可检验的架构约束 |
| `acceptanceRecords` | 交付可追踪记录 |
| `currentStatus` | 进度与目标 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](../../development/README.md)

## relatedPlans [相关方案]
> 要求：列出与本文相邻的执行方案，并说明本文与这些方案的分工。

| 方案 | 定位 | 与本文关系 |
|---|---|---|
| [0007-ofsc-consumer-support-plan.md](0007-ofsc-consumer-support-plan.md) | `OpenFSN-OFSC` 控制层消费 OFSL 的具体落地方案 | 本文提供通用业务层 adapter 模式；`0007` 将该模式收敛到 OFSC sidecar、能力状态和 OFSL consumer contract |
| [0008-ofsl-consumer-package-and-native-delivery-plan.md](0008-ofsl-consumer-package-and-native-delivery-plan.md) | OFSL consumer package、manifest、Native 资产与打包 smoke 的共享交付方案 | 本文说明业务层如何跨平台复用；`0008` 负责把 OFSL 交付面做成 OFSC / OFSUI 可复用的包、CLI 和资产清单 |

本文是通用模式文档，不绑定 `OpenFSN-OFSC` 或 `OpenFSN-OFSUI` 的仓库实现，也不要求在 OFSL 仓内新增 `packages/business/*`。凡是具体到 OFSC sidecar、OFSUI Windows EXE、consumer manifest、Native 资产复制和离线 smoke 的交付细节，应路由到 `0007` 或 `0008`，避免把消费方实现写回 OFSL Core、SDK 模板或 OFSL 仓内业务包。

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

回答用户核心问题：
1) 业务层不要“每个平台重写逻辑”；
2) 业务层先统一写一套（优先 TypeScript）并做最小平台适配；
3) 只在“编译与链接层”选择静态/动态库或 wasm/JS 外壳。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前项目已存在三类可复用基础：
- 统一 SDK 产物层 `dist/{ts,cpp_sdk,node,php,java,python}` 及 `ofsl/registry/sdk-targets.json` 的多目标注册；
- 跨平台执行时的 adapter 注册机制 `tests/framework/adapters/registry.mjs`；
- 浏览器 WASM 运行时 `packages/ofsl-runtime/src/index.js` 及 `dist/wasm` 输出。
因此业务层可以直接基于“统一接口 + 平台 adapter”接入，而不是为每个平台手工重写接口调用。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

读者为上层应用开发负责人、应用侧架构师、复用 OFSL 的平台 SDK 负责人。读者应能决定：何时只翻译业务代码、何时链接库，何时启用哪类 adapter。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

| 覆盖 | 不覆盖 |
|---|---|
| 业务层与 OFSL 的交互模式、adapter 模式、发布/打包决策、回归矩阵接入 | OFSL 新增能力定义、SDK 模板实现本身、C++ Core 算法实现 |

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### affectedArea [影响范围]

| 范围 | 决策 | 论证 |
|---|---|---|
| 上层业务共享包 | MAY 在消费方仓库或 `0008` 定义的 consumer package 落地；MUST NOT 因本文在 OFSL 仓内新增 `packages/business/*` | OFSL 只提供基础能力，业务流程必须停留在上层应用 |
| 平台 adapter | SHOULD 以 `IPlatformAdapter` / `AdapterFactory` 形式隔离 Web、Node、Native 和 FFI 差异 | 平台差异集中在初始化、资源生命周期和异常转换，避免重复业务逻辑 |
| OFSL SDK 消费面 | MUST 只消费已发布或已物化的 OFSL SDK / runtime 入口 | 业务层不得绕过 SDK 直接依赖内部 Generator 或 C++ Core 实现 |
| 测试向量 | SHOULD 复用 matrix 思路新增业务向量，不直接绑定单一 target | 同一业务输入必须能在多个宿主下得到一致可观测行为 |

### outOfScope [非目标]

| 非目标 | 边界 |
|---|---|
| 新增 OFSL 白名单外模块 | 属于 RFC 范畴，本文不授权落地 |
| 在 C++ Core 中实现业务编排 | 违反 P11，业务流程必须位于上层 |
| 为每个平台复制业务逻辑 | 违反本方案核心目标，只允许替换 adapter |
| 修改 Generator / Compiler 架构契约 | 本文只指导业务层消费，不变更 OFSL 主链路 |

## currentState [当前事实]
> 要求：用事实说明现状，避免空泛结论。

### existingAdapterFabric [已存在适配机制]

| 组件 | 现状 | 用途 |
|---|---|---|
| `tests/framework/matrix-runner.mjs` | 按 `tier1/tier2` 运行 adapter，用统一输入/输出断言向量 | 为多目标行为一致性提供最小模型 |
| `tests/framework/adapters/*.mjs` | `wasm/node/cpp/java/php/python` 已有加载与调用适配器 | 验证 `matrixAdapter` 与 `matrixInvoke` 的可行模式 |
| `ofsl/registry/sdk-targets.json` | `ts/node/cpp_sdk/php/java/python` 已注册，含 `matrixAdapter`、`matrixInvoke` 与 `distSegment` | 明确目标与运行时能力映射 |
| `packages/ofsl-runtime/src/index.js` | 暴露标准 WASM 加载、内存分配、错误翻译与模块缓存能力 | 业务层 Web 侧可直接复用 |

### coreDecision [关键答复]

| 问题 | 结论 |
|---|---|
| 业务层需要逐平台翻译吗？ | **不应**逐平台重写。优先保留一套核心业务代码，仅抽一层“平台适配层”处理平台差异。 |
| 业务层需要编译成本地库吗？ | 只有在“运行载体要求”为宿主原生 API 时才需要；否则优先 JS/TS。 |
| 可以只出静态库/动态库吗？ | 可以，但通常与语言边界相关：Native 侧走 `.a/.so/.dll/.lib`，Web/Node 侧走 JS SDK + WASM/Node N-API 外壳。 |

## adapterArchitecture [适配器架构]
> 要求：给出跨平台业务层落地拓扑图（文字）与执行策略。

### 设计结论 [决策]

**统一业务域层（必须）**
- 只维护一套 `BusinessFacade`（推荐 TS）：统一错误模型、输入输出 DTO、授权策略、幂等策略、日志/指标接口。
- 业务域层只依赖 OFSL 的**统一服务抽象**（非具体平台类）。

**平台胶水层（按平台可替换）**
- `WebAdapter`: 依赖 OFSL `dist/ts` 与 `configureOfslRuntime`，调用 `loadOfslWasm` 形成跨模块会话。
- `NodeAdapter`: 依赖 OFSL `dist/node`，通过 binding 进入同一套业务逻辑。
- `NativeAdapter`: 如需直接集成 C++，依赖 `dist/cpp` / `dist/cpp_sdk` 的本地入口。
- `OtherPlatformAdapter`: 通过 FFI（Java/Python/PHP）挂接已发布 SDK。

**接口一致性策略**
- Adapter 仅做初始化、异常转换和资源生命周期桥接；不得放业务流程。
- 产线与测试只校验统一业务契约下不同 Adapter 的行为一致性（可沿用 matrix 思路扩展业务向量）。

### naming [架构与命名]
- 统一层：`BusinessFacade`、`BusinessError`、`BusinessResult`（或平台语义等价名）。
- 平台层：`IPlatformAdapter` + `AdapterFactory(platformHint)`，按运行时自动选型。

## buildDeployment [构建与交付策略]
> 要求：回答业务层代码是否翻译或链接产物的落地选择，以及对应目录/接口。

### buildMode [业务层先写一遍再按平台构建]

- **Web**：优先 `ts` 目标（WASM 运行时），不需要本地编译链；产物侧重 `dist/ts` + `packages/ofsl-runtime`。
- **Node**：优先 `node` 目标，使用 N-API 绑定；可用预编译 `.node`（运行时安装）或本地编译。
- **Native**：若必须内嵌 C/C++，使用 `cpp_sdk` + 本地 link 构建链（可输出静态/动态库）。
- **其他已注册语言**：Java/Python/PHP 走各自官方 target 的 FFI 与原生库分发方式，不在业务层重复实现。

### nativeLinking [何时编译静态或动态库]

| 场景 | 建议 |
|---|---|
| 只做浏览器/桌面 JS 应用 | 不必链接 C/C++，使用 JS SDK + WASM 即可 |
| 需要独立进程/系统级调用 | 建议动态库（`.so/.dll/.dylib`）或 Node `.node` |
| 需要单文件/离线部署 | 可考虑静态库（`.a/.lib`）或内嵌构建策略 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### phase1 [业务边界冻结：先统一接口]

- [x] 将 `IBusinessApi`（或语言内等价接口）定位为消费方契约，不作为 OFSL 仓内 `packages/business/*` 实现项。
- [x] 明确“通过 `adapterFactory` 注入”的模式属于上层业务集成方式；OFSL 只暴露 SDK / runtime / Native 交付面。
- [x] 将消费方接口文档、OFSC sidecar 与 OFSL consumer contract 路由到 `0007` 或消费方仓库。

### phase2 [Adapter 最小实现]

- [x] 将 `WebAdapter`、`NodeAdapter`、`NativeAdapter` 定位为消费方 adapter 模式，不在本文要求 OFSL 仓内落地。
- [x] 将 OFSL consumer package、manifest、Native 资产复制和打包 smoke 路由到 `0008`。
- [x] 明确 adapter 只允许做初始化、异常转换、资源生命周期和调用桥接，不承载业务流程。

### phase3 [一致性测试与回归]

- [x] 将统一业务向量与 OFSC real adapter 验收路由到 `0007`。
- [x] 将 consumer package / manifest / Native delivery smoke 验收路由到 `0008`。
- [x] 明确本文不声明 OFSUI / OFSC / OFSL 三仓 EXE 闭环完成；该结论必须由对应执行卡和审计证据单独核实。

### phase4 [发布交付与版本化]

- [x] 将“业务层共享包”从 OFSL 仓内执行项收口为消费方或 `0008` 交付面问题。
- [x] 保留 OFSL 能力变化需以 `ofsl-capability` 或等价 manifest 标识的通用规则。
- [x] 将 Web/Node/native 构建安装与运行命令矩阵从本文移出，交由 `0007`、`0008` 或消费方验收记录承接。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| G0 | 固定业务层与 OFSL 边界 | 已完成 | 本文收口为通用 adapter 模式 / 边界文档 |
| G1 | 定义统一业务接口与 adapter 契约 | 由 `0007` / 消费方承接 | `IBusinessApi`、`IPlatformAdapter`、错误模型不作为 OFSL 仓内实现要求 |
| G2 | 落地 Web / Node 最小 adapter | 由 `0007` / 消费方承接 | OFSC real adapter、Web / Node smoke 与最小业务向量 |
| G3 | 接入 Native / FFI adapter 与资产交付 | 由 `0008` 承接 | consumer package、manifest、Native 资产与打包 smoke |
| G4 | 建立跨平台业务 matrix | 由 `0007` / `0008` / 消费方承接 | 业务向量、平台矩阵、发布 smoke 指南；本文不声明三仓 EXE 闭环完成 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| 业务逻辑渗入 adapter | 多平台行为漂移 | adapter 代码审查只允许初始化、生命周期、异常转换和调用桥接 |
| 过早绑定 Native 交付 | Web / Node 场景引入不必要编译复杂度 | 先以 JS / TS + WASM / Node SDK 完成主路径，Native 按宿主需求启用 |
| 业务层依赖 OFSL 内部目录 | 后续 Generator 或 dist 结构变化会破坏消费方 | 只依赖正式 SDK / runtime 入口和版本化包 |
| tier-2 平台缺能力 | 生产路径出现静默降级或错误能力 | 缺能力必须显式 blocked / unavailable，不允许自动降级 |
| 业务 matrix 过晚接入 | 平台差异到发布前才暴露 | 从首个业务接口开始补统一输入 / 输出向量 |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### items [条目]

- feature/cross-platform-business-adapter-plan: done: 业务层跨平台适配方案已在受管文档中成文; type=doc; files=docs/_tooling/plan/0006-cross-platform-business-layer-adapter-plan.md; tests=docs/_tooling/plan/0006-cross-platform-business-layer-adapter-plan.md
- feature/business-adapter-interface: done: 边界收口 / 路由完成：统一业务接口由消费方、`0007` 或 `0008` 承接，本文不要求 OFSL 仓内实现 `packages/business/*`; type=doc; files=docs/_tooling/plan/0006-cross-platform-business-layer-adapter-plan.md; tests=docs/_tooling/plan/0006-cross-platform-business-layer-adapter-plan.md
- feature/platform-adapters-init: done: 边界收口 / 路由完成：Web/Node/Native adapter 初始化由消费方、`0007` 或 `0008` 承接，本文仅保留通用 adapter 模式; type=doc; files=docs/_tooling/plan/0006-cross-platform-business-layer-adapter-plan.md; tests=docs/_tooling/plan/0006-cross-platform-business-layer-adapter-plan.md
- feature/cross-target-matrix: done: 边界收口 / 路由完成：业务向量、OFSC real adapter、consumer package / manifest / Native smoke 由 `0007`、`0008` 或消费方验收; type=doc; files=docs/_tooling/plan/0006-cross-platform-business-layer-adapter-plan.md; tests=docs/_tooling/plan/0006-cross-platform-business-layer-adapter-plan.md

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/business-platform-isolation: 业务层主逻辑禁止直接访问 `node`/`wasm`/`cpp` 的 target 特有 API；必须通过 `IPlatformAdapter` 调度; bind=feature/business-adapter-interface,feature/platform-adapters-init
- policy/no-duplicate-logic: 同一业务流程不得在多个 target 重复实现；共用一套纯领域服务; bind=feature/business-adapter-interface
- policy/adapter-fail-open-or-block: tier-2 目标缺失时给出清晰不可用提示，不允许在生产路径静默降级到错误能力; bind=feature/platform-adapters-init
- policy/binary-selection-explicit: 仅在平台编译链明确要求时才发布静态/动态库；未明确要求时优先 JS/wasm 路径; bind=feature/platform-adapters-init,feature/cross-platform-business-adapter-plan
- policy/feature-layer-agnostic: 业务层发布版本仅依赖统一接口，不依赖 `sdk-targets.json` 中具体 target 字段名; bind=feature/platform-adapters-init,feature/cross-target-matrix
- policy/ofsl-repo-no-business-package: `0006` 不要求、不授权在 OFSL 仓内新增 `packages/business/*`；具体消费实现必须路由到消费方仓库或 `0007` / `0008`; bind=feature/business-adapter-interface,feature/platform-adapters-init,feature/cross-target-matrix

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### records [记录]

- test/business-adapter-boundary-closeout: pass: 已完成 `0006` 边界收口，`0006` 与 `0007` / `0008` 分工无冲突；`0006` 不再要求 OFSL 仓内实现 `packages/business/*`，且未声明 OFSUI / OFSC / OFSL 三仓 EXE 闭环完成；`aiaudit audit --repo-root <repo-root> --audit-all --only docs/_tooling/plan/0006-cross-platform-business-layer-adapter-plan.md --full` exit 0，剩余 warning 为既有 `document-naming.misplaced`; covers=policy/ofsl-repo-no-business-package,policy/business-platform-isolation,policy/feature-layer-agnostic; reviewed=Codex; datetime=2026-07-01T13:49:28+08:00
- test/business-adapter-execution: pass: 业务 adapter 执行与统一业务向量不再作为 `0006` 的 OFSL 仓内实现门禁；具体 OFSC real adapter、consumer package / manifest / Native 交付由 `0007` / `0008` 或消费方验收; covers=policy/adapter-fail-open-or-block,policy/ofsl-repo-no-business-package; reviewed=Codex; datetime=2026-07-01T13:31:10+08:00
- test/cross-platform-business-plan-doc: pass: 已完成《OFSL 业务层跨平台适配方案》文档，明确回答是否翻译/是否编译产物及落地阶段; covers=policy/business-platform-isolation,policy/no-duplicate-logic,policy/feature-layer-agnostic,policy/binary-selection-explicit; reviewed=Codex; datetime=2026-06-30T10:05:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active；通用业务层 adapter 模式 / 边界文档已收口，不再作为 OFSL 仓内实现 `packages/business/*` 的执行计划。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持 `0006` 作为“业务一套代码 + adapter 复用”的通用模式与边界依据；具体 OFSC real adapter 和 OFSL consumer package / manifest / Native 交付由 `0007`、`0008` 或消费方追踪。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成：通用模式文档已收口，明确 `0006` 与 `0007` / `0008` 无冲突，且 `0006` 不再要求 OFSL 仓内实现 `packages/business/*`。
由后续方案追踪：OFSC real adapter、consumer package、manifest、Native 资产与对应 smoke / matrix 验收。
不属于 `0006` 完成条件：OFSUI EXE MVP，以及 OFSUI / OFSC / OFSL 三仓 EXE 闭环完成声明。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-07-01 | 将本文从 OFSL 仓内 `packages/business/*` 执行计划收口为通用 adapter 模式 / 边界文档，并明确具体 OFSC consumer 与 consumer package / manifest / Native 交付由 `0007`、`0008` 或消费方承接。
- 1.2 | 2026-06-30 | 增加相关方案索引，明确本文与 `0007` OFSC consumer、`0008` consumer package / Native 交付方案的分工。
- 1.1 | 2026-06-30 | 补齐 PlanV1 必备 section、guidance 引用块、标题格式与受管列表锚点。
- 1.0 | 2026-06-30 | 增加 OFSL 业务层跨平台适配方案：回答“是否逐平台翻译/是否编译库”问题，给出 adapter 架构、阶段实现和受管验收规则。
