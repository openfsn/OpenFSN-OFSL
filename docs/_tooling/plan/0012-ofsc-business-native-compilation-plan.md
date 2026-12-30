---
id: ofsl-tooling-ofsc-business-native-compilation-plan
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: _tooling
version: "1.4"
datetime: "2026-12-08T09:25:00+08:00"
---

# title [OFSC 业务 TypeScript 原生编译跨仓集成合同、职责边界与四版本演进总方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本方案是 OFSL 侧唯一跨仓集成合同 SSOT：固定 OFSL / OFSC 的职责、依赖、ABI、manifest 和分版本验收边界；OFSC 的真实实现与测试由其 `OpenFSN-OFSC/docs/plan/0003-business-native-compilation-plan.md` 管理。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级开发文档入口 |
| `relatedPlans` | 已有 OFSL / OFSC 方案与承接关系 |
| `overview` | 背景、目标和范围边界 |
| `architecture` | OFSL / OFSC 分层、主链路和目录落点 |
| `scope` | 两仓预计修改范围与当前动作 |
| `versionPlan` | MVP、1.0、2.0、3.0 版本合同 |
| `subPlans` | 四个子方案和责任归属 |
| `dependencies` | 跨仓前置依赖和执行顺序 |
| `implementationPlan` | 从文档到实现的阶段顺序 |
| `timeline` | 四版本里程碑和交付顺序 |
| `acceptance` | 分版本验收门槛和 3.0 完成定义 |
| `risks` | 主要技术与治理风险 |
| `featureList` | 可追踪交付物 |
| `structuredRules` | 可判定跨仓规则 |
| `acceptanceRecords` | 当前方案证据记录 |
| `currentStatus` | 当前阶段与未完成项 |
| `versionHistory` | 文档版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](../../development/README.md)

## relatedPlans [相关方案]
> 要求：列出与本文相邻的执行方案，并说明本文与这些方案的分工。

| 方案 | 定位 | 本方案关系 |
|---|---|---|
| [0006-cross-platform-business-layer-adapter-plan.md](0006-cross-platform-business-layer-adapter-plan.md) | 业务层跨平台 adapter 边界 | 本方案复用其“业务不进 OFSL Core、平台差异集中 adapter”原则 |
| [0007-ofsc-consumer-support-plan.md](0007-ofsc-consumer-support-plan.md) | OFSC 消费 OFSL 的稳定入口 | 本方案扩展 OFSC 的 Native business consumer contract，不替代已有 SDK consumer contract |
| [0008-ofsl-consumer-package-and-native-delivery-plan.md](0008-ofsl-consumer-package-and-native-delivery-plan.md) | consumer kit、manifest、Native 资产和离线交付 | 本方案复用其 NPM / manifest / asset hash / consumer smoke 规则 |
| [0009-openfsn-codegen-kit-extraction-plan.md](0009-openfsn-codegen-kit-extraction-plan.md) | 通用 codegen kit 抽取 | 本方案优先复用其公共生成工具，不复制 parser / schema 工具 |
| [0010-restricted-ts-core-reuse-plan.md](0010-restricted-ts-core-reuse-plan.md) | 领域中立 Restricted TS Core | 本方案把 OFSC 业务 lowering 保留在 OFSC，只消费其 parser / allowlist / 类型基础设施 |
| [0011-module-template-and-official-package-ecosystem-plan.md](0011-module-template-and-official-package-ecosystem-plan.md) | 官方包、模板和依赖治理 | 本方案的公共 OFSL 包必须遵守其 package metadata、依赖和 fresh-install 规则 |
| [Plan0009](../../_cross-module/plan/0009-ofsl-language-stdlib-evolution-master-plan.md) | 语言级标准库演进总方案 | 确立 OFSTD 线程安全跨平台底座作为 `OFSC` 原生编译标准库基石 |
| [Spec0002](../../_cross-module/spec/0002-js-ts-node-api-coverage-matrix.md) | JS/TS/Node/APP API 覆盖矩阵 | 对齐 `OFSC` 语法支持度与三端覆盖边界 |
| [RFC-0040](../../rfc/RFC-0040-dsl-target-support-and-web-compile-time-errors.md) | `@ofsl.target_support` 与 Web 编译期报错（`proposed`） | 规定 Web 不支持能力由 `package-api` catalog 向 `OFSC` 前端传递编译期报错 |
| [Plan0050](0050-target-support-web-compile-error-pipeline-plan.md) | Web 编译期报错全链路实施 | 落地 `attributes.targetSupport` 校验、catalog 发射与负向 `tsc` 测试 |
| [Plan0051](0051-pure-sdk-ts-packages-and-python-removal-plan.md) | 纯净 SDK 与生态 TS 包抽离 | 沉淀 `packages/` 纯 TS 工具链包供 `OFSC` 正式消费并明确远期 JSON 边界 |
## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本方案解决 OFSC 业务代码需要保留 TypeScript / checked JavaScript 开发体验、交付不依赖 Node runtime 的 Native 业务产物，并继续复用 OFSL 基础能力的问题。本文只维护跨仓集成合同，不替代 OFSC plan 0003 的实现计划、代码 feature 和测试证据。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSC 业务源码只支持 TypeScript 或可证明闭集类型的 checked JavaScript，以及方案声明范围内的标准 JS 语言和标准库；`any`、未解析 `unknown`、Node、浏览器 API 与 UI 均不属于交付 runtime。OFSL 已有 C API、Native/WASM、consumer kit、manifest 和 Restricted TS 基础；这不改变 OFSL 自身正式 Node / Browser SDK target 的支持范围。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSC 编译器、业务代码、C++ backend、runtime 和发布维护者，以及 OFSL tooling、C API、SDK 和交付维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

| 本方案覆盖 | 本方案不覆盖 |
|---|---|
| OFSC 业务 TypeScript Native Profile、业务 IR、C++ backend、OFSL C API consumer、标准 ECMAScript 业务库、可选 JS runtime fallback、跨平台 Native 交付 | UI、DOM、浏览器 API、Node API、OFSL 新业务模块、OFSL C++ Core 业务编排、Host installer 的 UI 实现 |

### confirmedRequirements [已确认需求]

| 需求 | 固定结论 |
|---|---|
| 源码语言 | TypeScript / checked JavaScript 业务代码；JavaScript 必须通过 `checkJs`、JSDoc 或可证明推断形成闭集类型，拒绝 `any` 和未解析 `unknown` |
| 外部平台 API | 不支持 Node API，不支持浏览器 API，不包含 UI |
| 基础能力 | 由 OFSL 提供，OFSC 只通过稳定 C API / consumer package 消费 |
| 默认运行时 | 不依赖 Node；Native 路径不依赖浏览器 |
| 产物策略 | 以原生 C++ / Native library 为主要交付目标；实际 route 必须按宿主、能力和 manifest 选择，动态 JS 语义只能显式使用隔离 fallback |
| 完整版本 | 3.0 必须完成本方案声明的标准 ECMAScript 业务范围、平台矩阵和交付验收 |

## architecture [架构与目录]
> 要求：说明模块划分、依赖方向、关键目录和跨仓边界；不得把业务 lowering 写入 OFSL Core。

### ownership [职责归属]

| 能力 | 归属 | 禁止事项 |
|---|---|---|
| TS AST、通用 allowlist、类型闭集、schema helper | OFSL `@openfsn/codegen-kit` | 不写 OFSC action / 业务状态 |
| OFSC 业务类型、业务 lowering、业务 IR | OFSC | 不进入 OFSL `ofsl/dsl/modules/**` |
| C++ 业务 codegen | OFSC | 不把业务流程写进 OFSL `cpp/core/**` |
| C API、Native/WASM 底层能力 | OFSL | OFSC 不复制实现、不直接 import sibling 源码 |
| 标准 JS 业务 runtime | OFSC | 不携带 Node / Browser API；不得以“领域中立”为由把 Business IR 语义、lowering 或 runtime helper 回写 OFSL |
| OFSL consumer manifest、包、资产 hash、离线 smoke | OFSL consumer delivery | 不承载 OFSC Business IR、业务 library 或 fallback 权限；消费方不得猜测 `dist/**` 内部结构 |

### mainPipeline [主链路]

```text
OFSC TypeScript business source
  -> OFSC frontend / Native Profile
     (consumes OFSL parser / AST / type / effect / schema primitives)
  -> OFSC Business IR
  -> OFSC C++ backend
  -> generated native business code
  -> OFSL C API / consumer manifest
  -> OFSL Native library
  -> platform consumer / OFSC native host
```

### directoryContract [目录合同]

| 仓库 | 目录 | 用途 |
|---|---|---|
| OFSL | `packages/codegen-kit/src/restricted-ts/**` | 复用的 parser、canonical AST、类型/效应事实和 schema 基础设施；不包含 OFSC Native Profile policy |
| OFSL | `packages/codegen-kit/src/native/**` | 纯 emitter / naming 原语；不得实现 Business IR lowering、ABI 语义或 runtime helper |
| OFSL | `packages/ofsl-consumer-kit/**` | manifest、route、资产校验和 consumer CLI |
| OFSL | `docs/_tooling/plan/0012-ofsc-business-native-compilation-plan.md`、`0013`–`0016` 子方案 | OFSL 侧跨仓集成合同；0013 / 0015 / 0016 只是镜像，不是 OFSC 实现 SSOT |
| OFSL | `cpp/c_api/**`、`dist/sdk/**` | OFSL 能力的 C API 与交付产物，不承载 OFSC 业务代码 |
| OFSC | `OpenFSN-OFSC/docs/plan/0003-business-native-compilation-plan.md` | OFSC 真实执行合同、代码 feature、测试和验收状态 SSOT |
| OFSC | `src/compiler/**` | OFSC 业务编译入口、Native Profile 和稳定编译诊断 |
| OFSC | `src/business/**` | 业务源码、Business IR schema、verifier 与 semantic lowering |
| OFSC | `src/backend/cpp/**` | Business IR 到 C++ / CMake 的 backend；不定义第二套稳定 ABI |
| OFSC | `src/runtime/native/**` | OFSC Native 业务 runtime；OFSL runtime / PAL 公共面若需扩展，必须另立并接受 OFSL RFC |
| OFSC | `src/adapters/ofsl/**` | OFSL consumer manifest / C API 合同适配 |
| OFSC | `contracts/business-native/**` | Native Profile、IR、release matrix、性能预算和 OFSC 自有 manifest 合同 |
| OFSC | `generated/native/<module>/**` | 生成的业务 C++ / CMake 输入，禁止手改 |
| OFSC | `test/business-native/**` | frontend、IR、C++ consumer、平台矩阵和无 Node smoke |

OFSL 现有 `DSL -> IR -> IDL -> Generator -> C API -> C++ Core -> SDK` 主链路保持不变。本方案新增的是 OFSC 业务链路，不得伪装成 OFSL 模块契约或修改 OFSL Core 语义。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 仓库 | 计划范围 | 当前动作 |
|---|---|---|
| `OpenFSN-OFSL` | `packages/codegen-kit/**`、`packages/ofsl-consumer-kit/**`、`docs/_tooling/plan/**`、manifest / pack / offline smoke | 本轮只新增文档；后续按子方案实现 |
| `OpenFSN-OFSC` | `src/compiler/**`、`src/business/**`、`src/backend/cpp/**`、`src/runtime/native/**`、`src/adapters/ofsl/**`、`contracts/business-native/**`、`generated/native/**`、`test/business-native/**` | 本轮只同步 OFSC plan 0003 与项目状态文档，不实现编译器/runtime；0013 / 0015 / 0016 仅作合同镜像 |
| `OpenFSN-OFSUI` | 无 | UI 不属于本方案 |

## versionPlan [版本方案]
> 要求：列出版本阶段、目标、范围、非目标和升级门槛；每个版本必须有可验证的交付证据。

| 版本 | 目标 | 必须完成 | 明确不承诺 |
|---|---|---|---|
| MVP | 最小 Native business 闭环 | 静态模块、固定闭集类型、checked JavaScript 负向诊断、数组/字符串/JSON/TypedArray、同步业务函数、OFSL C API 调用、Windows + Linux Native consumer | 完整 JS 动态语义、Promise、任意 npm 包、所有平台发布 |
| 1.0 | 可用业务 Native SDK | 类、闭集泛型、Map/Set、异常、静态 import/export、C++ shared/static library、OFSC artifact manifest、离线安装、同版本同工具链 C++ consumer | Proxy、eval、动态 import、完整异步和完整 npm 兼容 |
| 2.0 | 广泛 ECMAScript 业务能力 | Promise、async/await、闭包、Iterator/Generator、RegExp、Date 和 OFSC 自有标准 JS 业务 runtime；JS fallback 只有 DecisionV1 / threat model 接受后才可实现 | Node / Browser API、无边界动态宿主能力、未决策的 fallback |
| 3.0 | 本方案声明范围全部完成 | OFSC machine-readable 语言/标准库矩阵、0016 固定的七个 required Native lane、性能/安全/ABI/offline/reproducible release gate 全部通过 | Node API、浏览器 API、UI；不得用 required lane blocked 或部分通过替代完整完成；未启用 fallback 不属于 required lane，也不阻塞 Native 3.0 |

### releaseRules [版本规则]

1. 版本状态只依据真实构建、consumer smoke、矩阵和审计证据更新。
2. 3.0 的“全部完成”是本方案声明范围的完成，不等于支持 Node 或浏览器生态。
3. Native lowering 不支持必须返回稳定 `OFSC_*` 编译诊断；`blocked` / `unavailable` 只用于 route、asset、toolchain 或加载失败，不得把编译错误伪装成交付不可用。
4. JS fallback 必须按模块显式声明，不能让 Native 产物隐式携带未审计的动态加载能力。

## subPlans [子方案]
> 要求：列出子方案、责任归属、依赖关系和可独立验收的交付物。

| 子方案 | 定位 | 核心交付 | 前置依赖 |
|---|---|---|---|
| [0013-ofsc-ts-business-frontend-and-ir-plan.md](0013-ofsc-ts-business-frontend-and-ir-plan.md) | OFSC contract mirror | 业务 TS 入口、Native Profile、业务 IR、静态模块和诊断合同；实现状态回到 OFSC plan 0003 | 0014 的公开 parser / AST / type / effect / schema 契约 |
| [0014-ofsl-reusable-ts-native-tooling-plan.md](0014-ofsl-reusable-ts-native-tooling-plan.md) | OFSL 可执行方案 | 领域中立 parser / AST / type / effect / schema 与纯 emitter 原语 | 0010 现有 Restricted TS Core |
| [0015-ofsc-cpp-backend-and-ofsl-capi-plan.md](0015-ofsc-cpp-backend-and-ofsl-capi-plan.md) | OFSC contract mirror | C++ backend、OFSL C API binding 和私有生成接口合同；实现状态回到 OFSC plan 0003 | 0013 Business IR；0008 manifest / C API delivery |
| [0016-ofsc-native-runtime-and-release-acceptance-plan.md](0016-ofsc-native-runtime-and-release-acceptance-plan.md) | OFSC release contract mirror | runtime、fallback Decision、安全、平台矩阵和 3.0 验收合同；实现状态回到 OFSC plan 0003 | 0013、0015；fallback 另依赖 DecisionV1 与威胁模型 |

## dependencies [依赖]
> 要求：列出本方案依赖的外部系统、团队或前置条件。

1. `0014 MVP public API -> 0013 NativeProfileV1`：OFSC 只能消费 OFSL 正式 package exports，不读取 sibling 源码。
2. `0013 Business IR schema -> 0015 C++ lowering`：backend 不得重新猜测 TypeScript 语义。
3. `0008 C API / consumer manifest / Native asset -> 0015 resolver`：OFSC 不猜测 `dist/**`。
4. `0013 + 0015 -> 0016 Native runtime`：runtime 只承接已版本化 IR 和生成接口。
5. `0016 2.0 fallback -> DecisionV1 + threat model`：未接受 JS engine、权限、许可证和资源隔离决策前，fallback 必须保持 blocked。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### phase0 [文档与边界冻结]

- [x] 创建总方案和四个子方案。
- [x] 固定 OFSL / OFSC ownership、目录和版本门槛。
- [x] 将方案入口加入 OFSL 开发文档路由和协作状态文档。

### phase1 [MVP]

- [x] OFSL 按 0014 交付领域中立 parser / AST / type / effect / schema 原语，不实现 Native Profile policy。
- [ ] OFSC 按 plan 0003 建立 Native Profile、Business IR 与最小 C++ backend。
- [ ] 生成 C++ 业务代码调用已交付 OFSL C API。
- [ ] 完成 Windows / Linux 无 Node consumer smoke。

### phase2 [1.0]

- [ ] 补齐标准对象、数组、字符串、JSON、Map、Set、异常和静态模块。
- [ ] 输出 `.dll/.lib`、`.so/.a`、`.dylib/.a` 或目标平台等价产物。
- [ ] 接入 OFSL manifest、asset hash、NPM / offline consumer 链路。

### phase3 [2.0]

- [ ] 实现异步、闭包、Iterator、Generator、RegExp、Date 等能力。
- [ ] 由 OFSC 实现标准 JS 业务 runtime helper；任何 OFSL Runtime / PAL 公共面扩展必须另立并接受 OFSL RFC。
- [ ] JS fallback 继续 blocked，直到 engine、许可证、进程/OS 隔离、资源预算和威胁模型 DecisionV1 被接受；接受后才实现 sandbox 与诊断。

### phase4 [3.0]

- [ ] 完成声明的 ECMAScript 语言和标准库 conformance matrix。
- [ ] 完成各目标平台原生库、C++ consumer、离线安装和可复现构建。
- [ ] 完成安全、性能、内存、ABI、跨语言一致性和 release gate。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| MVP | 无 Node 的最小业务 Native 闭环 | 待排期 | Business IR、C++ 生成、OFSL C API consumer、Windows/Linux smoke |
| 1.0 | 可交付 Native business SDK | MVP 后 | shared/static library、OFSC artifact manifest、OFSL C API binding、同工具链 C++ offline consumer |
| 2.0 | 标准 JS 复杂能力；fallback 独立决策 | 1.0 后 | async / Native runtime helper；Decision 未接受时 fallback 保持 blocked，但不阻塞 2.0 Native lane |
| 3.0 | 声明范围全部完成 | 2.0 后 | 全平台库、标准库 conformance、security/performance/release 报告 |

## acceptance [验收与完成定义]
> 要求：说明各版本验收范围、证据类型和完成定义；必须区分通过、部分通过、阻塞和未运行。

| 验收域 | MVP | 1.0 | 2.0 | 3.0 |
|---|---|---|---|---|
| Node / Browser API | 静态拒绝 | 静态拒绝 | 静态拒绝 | 静态拒绝 |
| Native output | 可执行 smoke | library + OFSL C API binding + 私有 C++ surface | library + OFSC runtime | 七个 required Native lane 的 library matrix |
| OFSL 复用 | 已登记 C API | OFSL consumer manifest + asset hash | Native lane 继续使用 OFSL consumer manifest；Decision 接受并启用 fallback 时才生成 OFSC fallback manifest | OFSL consumer manifest 与 OFSC Native artifact manifest 必须存在、分离并可追溯；OFSC fallback capability manifest 仅在 Decision 接受且 lane 启用时生成，未启用时缺席不阻塞 required Native 3.0 |
| 标准库 | 基础集合 | 常用集合完整 | 异步和复杂集合 | 声明范围 conformance |
| 安全 | 无动态加载 | 依赖审计 | Native runtime 安全门禁；仅启用 fallback 时要求 sandbox | 安全门禁与报告 |
| 性能 | 基准建立 | 性能预算 | Native async/runtime 预算；仅启用 fallback 时要求独立预算 | release 性能预算通过 |

3.0 只有在 machine-readable release matrix 的 required cells 100% 通过、无任何 required lane `blocked`、forbidden imports 为 0、ASan/UBSan findings 为 0、fuzz crash/UB 为 0、两次 clean build 的规范化 manifest 与产物 SHA-256 一致，并有同工具链独立 C++ consumer 证据后才能标记 `done`。性能 absolute ceiling 与相对回归预算最迟在 1.0 基线验收时写入 OFSC machine-readable budget 并冻结；缺字段或未冻结时 3.0 必须 blocked。

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| OFSL 公共包混入 OFSC 业务语义 | 破坏 P11 和复用边界 | 领域 lowering 只能在 OFSC；OFSL 只交付领域中立 tooling |
| 先生成 JS 再生成 C++ | 类型信息丢失、性能和安全不可控 | 直接使用 TS AST / 类型信息生成 OFSC Business IR |
| 全量 JS 动态语义拖慢 MVP | 计划失控 | 采用四版本能力矩阵，Native Profile 先行 |
| 业务代码绕过 OFSL C API | ABI、内存和能力状态失控 | C API 是唯一能力边界，consumer manifest 是唯一交付选择面 |
| fallback 静默发生 | 安全和性能不可审计 | 显式 capability、构建开关、报告和 fail-closed |
| 只测试生成文件不测试 consumer | 运行时交付失败 | 每个版本都必须有独立 C++ consumer 和 fresh/offline smoke |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/ofsc-business-native-master-plan: done: 跨仓总体边界、依赖、版本和验收合同已成文；不代表实现完成; type=doc; files=docs/_tooling/plan/0012-ofsc-business-native-compilation-plan.md; tests=docs/_tooling/plan/0012-ofsc-business-native-compilation-plan.md
- feature/ofsc-contract-mirrors: done: OFSC frontend、backend、runtime 合同镜像已成文；真实实现由 OFSC plan 0003 管理; type=doc; files=docs/_tooling/plan/0013-ofsc-ts-business-frontend-and-ir-plan.md,docs/_tooling/plan/0015-ofsc-cpp-backend-and-ofsl-capi-plan.md,docs/_tooling/plan/0016-ofsc-native-runtime-and-release-acceptance-plan.md; tests=docs/_tooling/plan/0013-ofsc-ts-business-frontend-and-ir-plan.md,docs/_tooling/plan/0015-ofsc-cpp-backend-and-ofsl-capi-plan.md,docs/_tooling/plan/0016-ofsc-native-runtime-and-release-acceptance-plan.md
- feature/ofsl-reusable-native-tooling: partial: OFSL 0014 MVP 已交付领域中立 parser / AST projection / type facts / effect facts / schema allowlist / deterministic serialization / package export / fresh offline smoke；纯 emitter 原语、正式 public release 和 OFSC 自仓实现仍待后续; type=code; files=packages/codegen-kit/src/restricted-ts,packages/codegen-kit/src/index.js,packages/codegen-kit/package.json,tests/build/check-foundation-consumer-install.mjs; tests=packages/codegen-kit/test/restrictedTsCore.test.mjs,packages/codegen-kit/test/codegenKit.test.mjs,tests/build/check-foundation-consumer-install.mjs

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/ofsl-no-business-lowering: OFSL 不得实现 OFSC Native Profile policy、action、状态和业务 lowering；真实业务实现必须由 OFSC plan 0003 管理; bind=feature/ofsc-contract-mirrors,feature/ofsl-reusable-native-tooling
- policy/ofsl-domain-neutral-tooling: OFSL 公共 tooling 只有在领域中立、可独立测试且不改变主链路后才允许落地; bind=feature/ofsl-reusable-native-tooling
- policy/ofsc-consumes-ofsl-c-api: 生成业务代码只能通过已登记 OFSL C API / consumer package 消费基础能力，OFSC 不创建第二套稳定跨语言 ABI; bind=feature/ofsc-contract-mirrors
- policy/no-node-browser-api: Node 只允许作为编译期工具宿主；Native 运行产物必须拒绝 Node API、浏览器 API、UI 和未登记宿主能力; bind=feature/ofsc-contract-mirrors
- policy/native-fallback-explicit: fallback Decision 与威胁模型接受前状态必须 blocked；2.0 与 3.0 required Native lane 可独立验收且不以 fallback 为必交项；接受并启用后仍须显式 manifest、隔离和 fail-closed; bind=feature/ofsc-contract-mirrors
- policy/version-gates-real-evidence: MVP / 1.0 / 2.0 / 3.0 实现状态只由 OFSC plan 0003 的真实命令、consumer、machine-readable matrix 和审计证据决定; bind=feature/ofsc-business-native-master-plan,feature/ofsc-contract-mirrors
- policy/manifest-ownership-separated: OFSL consumer manifest 与 OFSC Native artifact manifest 必须存在并分离；OFSC fallback capability manifest 是 Decision 接受且 lane 启用后的条件性产物，生成时只能单向引用且禁止承载 OFSL 基础能力真源，未生成不阻塞 required Native 3.0; bind=feature/ofsc-contract-mirrors
- policy/reuse-through-official-delivery: OFSL tooling 只能经 NPM exports、CLI 或正式 tooling artifact 消费；OFSL capability 只能经 consumer manifest、`dist/sdk` 或正式 C API 消费；两类消费均不得依赖 sibling 源码; bind=feature/ofsl-reusable-native-tooling,feature/ofsc-contract-mirrors

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/ofsl-0014-mvp-tooling: pass: OFSL 侧 0014 MVP 已通过 focused tests、workspace package tests、codegen-kit pack 与 fresh/offline foundation install smoke；可作为 OFSC plan 0003 后续 Native Profile / Business IR / C++ backend 的 package-export 输入前置，但不代表 OFSC 实现完成; covers=policy/ofsl-no-business-lowering,policy/ofsl-domain-neutral-tooling,policy/reuse-through-official-delivery; reviewed=Codex; datetime=2026-07-19T13:42:00+08:00
- test/fallback-manifest-required-native-boundary-doc: pass: 定向文档断言与 git diff check 通过，确认 fallback manifest 仅为启用后的条件性产物且未启用不阻塞 required Native 3.0；未运行或宣称 OFSC 实现测试通过; covers=policy/native-fallback-explicit,policy/manifest-ownership-separated,policy/version-gates-real-evidence; reviewed=Codex-subagent; datetime=2026-07-19T06:21:26+08:00
- test/plan-contract-audit-correction: pass: 已完成跨仓 SSOT、依赖、manifest 所有权和可判定 3.0 门禁的文档审计修正；未运行或宣称实现测试通过; covers=policy/ofsl-no-business-lowering,policy/version-gates-real-evidence,policy/manifest-ownership-separated; reviewed=Codex; datetime=2026-07-18T15:48:09+08:00
- test/plan-created: pass: 总方案与四个子方案已创建，OFSL 文档路由和协作状态已同步；五份计划定向 AIAudit 均 exit 0，未运行实现 CI; covers=policy/ofsl-no-business-lowering,policy/ofsl-domain-neutral-tooling,policy/version-gates-real-evidence; reviewed=Codex; datetime=2026-07-18T00:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

跨仓集成合同已成文；OFSL 0014 MVP tooling 前置已完成。OFSC 实现仍为 pending，OFSC MVP、1.0、2.0、3.0 尚未因本文档或 OFSL tooling 完成而宣称实现完成。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持本文与 OFSC plan 0003 的 contract mirror 一致；OFSC 后续只能通过正式 `@openfsn/codegen-kit/restricted-ts` package export 消费 OFSL tooling，并按依赖顺序在 OFSC 落地 frontend / IR / C++ backend / runtime。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

OFSL 已有 `@openfsn/codegen-kit/restricted-ts`、`@openfsn/ofsl-consumer-kit`、C API、Native SDK、consumer manifest 和离线 consumer 交付基础；0014 MVP 已补齐 canonical AST projection、type/effect facts、schema allowlist、deterministic serialization、semantic leakage negative fixtures、pack 与 fresh/offline package export smoke。OFSC 业务 Native 编译链、C++ backend、runtime、machine-readable release matrix 和 3.0 证据仍为 pending，fallback 因 DecisionV1 与威胁模型未接受而 blocked。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.4 | 2026-12-08 | 在 `relatedPlans` 补充 `Plan0009`、`Spec0002`、`RFC-0040`、`Plan0050`、`Plan0051`，明确 OFSTD 线程安全底座、Web 错误 catalog 消费与 `packages/` 生态 TS 包复用；同步补齐 H1 标题。
- 1.3 | 2026-07-19 | 同步 OFSL 0014 MVP tooling 前置完成：领域中立 restricted-ts projection/facts/schema/package export 可供 OFSC 后续通过正式包消费；不宣称 OFSC 实现完成。
- 1.2 | 2026-07-19 | 明确 OFSC fallback capability manifest 仅在 Decision 接受且 lane 启用时生成；未启用 fallback 不属于 required Native lane，也不阻塞 Native 3.0。
- 1.1 | 2026-07-18 | 审计修正：收敛为跨仓集成合同 SSOT，补依赖、三类 manifest、可判定 3.0 gate，并把 OFSC 实现状态路由到 plan 0003。
- 1.0 | 2026-07-18 | 创建 OFSC 业务 TypeScript 原生编译总方案，固定四版本路线、OFSL / OFSC ownership 和四个子方案。
