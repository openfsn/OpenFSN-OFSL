---
id: ofsl-tooling-ofsc-consumer-support-plan
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: docs
version: "1.5"
datetime: "2026-07-18T00:00:00+08:00"
---

# title [OFSL 面向 OFSC 控制层的消费支持方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本方案固定 `OpenFSN-OFSL` 对 `OpenFSN-OFSC` 的支持边界：OFSL 只提供基础能力 SDK、能力清单、稳定加载约定和打包验证，不承载控制层业务编排。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `relatedPlans` | 相关方案索引与承接关系 |
| `overview` | 目的、背景、读者与边界 |
| `scope` | OFSL 允许补充的支持面 |
| `currentState` | 当前可用事实和缺口 |
| `architectureDirection` | OFSL / OFSC / OFSUI / Host 的依赖方向 |
| `implementationPlan` | 分阶段开发与验证步骤 |
| `timeline` | 里程碑 |
| `risks` | 风险与缓解 |
| `featureList` | 可追踪交付物 |
| `structuredRules` | 可检验规则 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](../../development/README.md)

## relatedPlans [相关方案]
> 要求：列出与本文相邻的执行方案，并说明本文与这些方案的分工。

| 方案 | 定位 | 与本文关系 |
|---|---|---|
| [0006-cross-platform-business-layer-adapter-plan.md](0006-cross-platform-business-layer-adapter-plan.md) | 通用业务层跨平台 adapter 模式 | 本文是 OFSC 场景的具体落地，不重新定义通用业务 adapter；OFSC 后续 real adapter 应遵守 `0006` 的“业务逻辑不进 adapter、平台差异集中在 adapter”原则 |
| [0008-ofsl-consumer-package-and-native-delivery-plan.md](0008-ofsl-consumer-package-and-native-delivery-plan.md) | OFSL consumer package、manifest、Native 资产与打包 smoke 的共享交付方案 | 本文提出 OFSC 需要稳定 consumer contract、能力状态和 SDK loader；`0008` 承接这些缺口并扩展到 OFSUI / OFSC 共用交付面 |
| [0012-ofsc-business-native-compilation-plan.md](0012-ofsc-business-native-compilation-plan.md) | OFSC 业务 TypeScript 原生编译跨仓 SSOT | 本文继续只把 OFSL 作为基础能力和交付面；`0013` / `0015` / `0016` 是合同镜像，真实实现与测试由 `OpenFSN-OFSC/docs/plan/0003-business-native-compilation-plan.md` 管理 |

本文只固定 `OpenFSN-OFSC` 如何作为控制层消费 OFSL，不授权在 OFSL 实现 OFSC 业务流程。现有 Node headless sidecar 是控制层运行合同；0012 的 Native business pipeline 只允许 Node 作为编译期工具宿主，生成 library/runtime 不依赖 Node。若任务是 OFSL 交付面，转入 `0008`；若任务是 Native business 实现，转入 OFSC plan 0003。

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

`OpenFSN-OFSC` 将作为控制层 / 业务编排层独立项目存在，使用 TypeScript 编写业务控制逻辑，并通过 Node.js headless runtime 运行。本文明确 OFSL 需要补齐哪些消费支持，使 OFSC 可以稳定调用 OFSL 的统一能力，而不是依赖 OFSL 内部目录或把业务流程写进 OFSL。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前 OFSL 已有 `crypto` 模块的多 target 产物和 Node N-API / C++ / TS/WASM 等交付面，但对上层控制层仍缺少一份明确的 consumer contract：哪些入口稳定、如何声明能力状态、如何选择 SDK、如何在 Windows 打包时携带 native addon / wasm 产物。`OpenFSN-OFSUI` 已承担 UI 描述与平台 UI 生成方向，OFSC 只负责控制层运行时。OFSL 侧可复用 NPM 工具包、consumer manifest、Native 资产清单与 `dist/sdk` 交付复用方案见 [0008-ofsl-consumer-package-and-native-delivery-plan.md](0008-ofsl-consumer-package-and-native-delivery-plan.md)。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

读者包括 OFSL 维护者、OFSC 开发者、OFSUI 对接者和负责 Windows MVP 打包的 AI / 开发者。读者应从本文获得 OFSL 对 OFSC 的支持边界、待补能力、验收证据和禁止事项。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

| 覆盖 | 不覆盖 |
|---|---|
| OFSC 消费 OFSL 的稳定入口、能力清单、SDK 加载约定、错误模型、打包 smoke、文档和仓外 consumer 验证 | OFSC 业务逻辑、OFSUI 平台 UI 生成器、Host 安装器、桌面 / WebView 壳 |

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 范围 | 决策 | 论证 |
|---|---|---|
| OFSL consumer contract | MUST 新增面向 OFSC 的稳定消费文档或清单 | 控制层不能依赖 `dist/**` 内部结构漂移 |
| SDK loader | SHOULD 提供 Node / WASM / Native 的显式选择约定 | OFSC 需要按 host profile 选择 SDK，而不是自行猜路径 |
| capability manifest | MUST 标注能力 `real` / `mock` / `blocked` / `not-required` | OFSC 与 OFSUI 需要真实状态，不能把目标态当完成 |
| 错误模型 | SHOULD 统一 `OFSLError`、`unavailable`、`permission_denied` 等控制层可处理结果 | 避免各 SDK target 暴露不同异常语义 |
| 打包验证 | SHOULD 增加仓外 OFSC consumer smoke | 证明 Node runtime 打包能找到 `.node` / `.wasm` / SDK 文件 |

## currentState [当前事实]
> 要求：用事实说明现状。

| 事实 | 当前状态 |
|---|---|
| `crypto` SDK target | OFSL registry 当前启用 `ts` / `cpp_sdk` / `node` / `php` / `java` / `python` |
| Node target | `dist/node/crypto` 已有 N-API 绑定源码和 Windows `build/Release/ofsl_crypto.node` 产物 |
| OFSUI 关系 | `OpenFSN-OFSUI` 已有 UI + OFSL 跨平台生成计划，UI 层不归 OFSL 管 |
| OFSC 项目 | `OpenFSN-OFSC` 已作为 sibling project 存在，具备 Node sidecar 控制层与 smoke 入口 |
| 缺口 | `consumer manifest` / `consumer kit` / native asset 交付缺口已承接到 [0008-ofsl-consumer-package-and-native-delivery-plan.md](0008-ofsl-consumer-package-and-native-delivery-plan.md)；`0007` 当前只同步消费支持完成态，不承接 OFSUI EXE、Host installer、release 全量闭环 |

## architectureDirection [架构方向]
> 要求：说明分层和依赖方向。

```text
OpenFSN-OFSUI
  -> 平台 UI / 静态界面 / action 触发
  -> 通过 sidecar protocol 调用 OFSC

OpenFSN-OFSC
  -> TypeScript 控制层
  -> Node.js headless runtime
  -> PlatformAdapter
  -> OFSL Consumer API

OpenFSN-OFSL
  -> 基础能力 SDK / runtime / native addon / wasm
  -> capability manifest / error model / loader contract
```

| 决策 | 论证 |
|---|---|
| OFSC 独立仓库 | 控制层有自己的 API、测试和版本，放入 OFSL 会违反 P11 |
| PC 端使用 Node headless runtime | 不引入桌面 UI 壳，Node 只承载控制层，性能热点由 OFSL C++ Core 承担 |
| OFSUI 不直接调用 OFSL | UI 只触发 action；OFSC 负责权限、业务流程和 SDK 选择 |
| OFSL 不反向依赖 OFSC | OFSL 是标准库基础层，不能依赖控制层或 UI 层 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### phase1 [文档与消费合同]

- [x] 在 OFSL 写入本文档，固定 OFSL 对 OFSC 的支持边界。
- [x] 创建 `OpenFSN-OFSC` 初始项目，写入架构、Windows MVP 和 OFSUI sidecar protocol 文档。
- [x] `consumer manifest` 已由 [0008-ofsl-consumer-package-and-native-delivery-plan.md](0008-ofsl-consumer-package-and-native-delivery-plan.md) 承接，列出可被 OFSC 依赖的稳定入口和能力状态。

### phase2 [最小 Windows 控制层闭环]

- [x] OFSC 提供最小 Node.js 控制层、stdio NDJSON sidecar 协议和 smoke 命令。
- [x] OFSC 已从 `@openfsn/ofsl-crypto-node` 接入真实 crypto adapter，`crypto.sha256` 显示 `real`，不再以 mock 标注该能力。
- [x] 仓外消费 smoke 已通过 `OpenFSN-OFSC/node dist/cli.js --smoke` 验证（包含 `crypto.sha256` 与 `provider=@openfsn/ofsl-crypto-node`），并与 `0008` 的 offline consumer evidence 形成联合覆盖。

### phase3 [真实 OFSL SDK 接入]

- [x] OFSL 按 [0008-ofsl-consumer-package-and-native-delivery-plan.md](0008-ofsl-consumer-package-and-native-delivery-plan.md) 提供可被 `npm install file:...` 稳定消费的 Node SDK 包、consumer kit、manifest 与 Native 资产清单。
- [x] OFSC 已将 mock crypto 替换为 real OFSL crypto adapter，`crypto.sha256` 状态为 `real`，`provider` 为 `@openfsn/ofsl-crypto-node`。
- [x] Windows 打包验证携带 Node runtime、OFSC dist、OFSL native addon 与 manifest 已移出 0007 完成口径，改由 OFSUI / release 链路跟踪。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| G0 | 固定边界并创建 OFSC 骨架 | 已完成 | 本文、OFSC README / 架构 / Windows MVP / sidecar protocol |
| G1 | OFSC 最小 sidecar 可运行 | 已完成 | `npm run smoke` 输出结构化 JSON |
| G2 | OFSL real Node SDK consumer | 已完成（与 0008 离线消费证据联动） | OFSC real adapter、`crypto.sha256=real`、consumer manifest 与 offline smoke 证据 |
| G3 | Windows MVP 可视化接入 | 0007 口径外 | OFSUI Windows UI 调用 OFSC sidecar 并展示结果（下游链路跟踪） |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| OFSC 直接依赖 OFSL 内部 `dist` 结构 | OFSL 生成策略变化会破坏控制层 | OFSL 增加 consumer manifest 和稳定 package / loader |
| Node runtime 被误解为 UI 壳 | 再次引入桌面 UI 壳级别成本误判 | 文档固定 Node 只做 headless 控制层 |
| mock 能力被当成真实 OFSL | 演示结果被误判为 release 能力 | manifest 必须标注 `mock`，验收记录区分 |
| 平台 adapter 放入业务逻辑 | 多平台行为漂移 | adapter 只做初始化、IPC、生命周期、错误转换 |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/ofsc-support-plan: done: OFSL 面向 OFSC 控制层的消费支持方案已成文; type=doc; files=docs/_tooling/plan/0007-ofsc-consumer-support-plan.md; tests=docs/_tooling/plan/0007-ofsc-consumer-support-plan.md
- feature/ofsc-project-bootstrap: done: 已记录 OpenFSN-OFSC 初始项目和最小控制层 smoke 的跨仓交付事实，真实代码位于 sibling repo，不作为 OFSL 受管证据路径; type=doc; files=docs/_tooling/plan/0007-ofsc-consumer-support-plan.md; tests=docs/_tooling/plan/0007-ofsc-consumer-support-plan.md
- feature/ofsl-consumer-manifest: done: OFSL consumer manifest、consumer kit 与 native asset 交付入口已在 0008 落地并闭环；`0007` 同步为已完成; type=config; files=docs/_tooling/plan/0008-ofsl-consumer-package-and-native-delivery-plan.md,packages/ofsl-consumer-kit,examples/offline-smoke,scripts/sdk/build-consumer-manifest.mjs; tests=packages/ofsl-consumer-kit/test/consumerKit.test.mjs,examples/offline-smoke/scripts/verify-offline.mjs
- feature/ofsc-real-ofsl-adapter: done: OFSC 已接入真实 OFSL Node adapter，并在 `node dist/cli.js --smoke` 显示 `crypto.sha256` 为 `real`; type=doc; files=docs/_tooling/plan/0008-ofsl-consumer-package-and-native-delivery-plan.md,docs/_tooling/plan/0007-ofsc-consumer-support-plan.md; tests=docs/_tooling/plan/0007-ofsc-consumer-support-plan.md

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/ofsl-no-business-control: OFSL 不得承载 OFSC 控制层业务流程; bind=feature/ofsc-support-plan,feature/ofsc-real-ofsl-adapter
- policy/ofsc-no-internal-dist-coupling: OFSC 不得把 OFSL `dist/**` 内部路径当稳定契约; bind=feature/ofsl-consumer-manifest,feature/ofsc-real-ofsl-adapter
- policy/capability-status-required: OFSC 使用的 OFSL 能力必须标注 real/mock/blocked/not-required; bind=feature/ofsl-consumer-manifest,feature/ofsc-real-ofsl-adapter
- policy/node-headless-only: PC 端 Node.js runtime 只作为 OFSC headless 控制层，不作为 UI 壳; bind=feature/ofsc-project-bootstrap
- policy/ofsui-through-ofsc: OFSUI 通过 sidecar protocol 调用 OFSC，不直接选择 OFSL SDK; bind=feature/ofsc-project-bootstrap
- policy/node-scope-separated: 现有 Node headless sidecar 与 Native business pipeline 必须分开陈述；后者仅构建期可用 Node，运行产物不得依赖 Node; bind=feature/ofsc-support-plan,feature/ofsc-project-bootstrap

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/ofsc-consumer-contract-audit-correction: pass: 已完成 0012 跨仓 SSOT、OFSC plan 0003 路由和 Node 构建期/运行期边界的文档审计修正；未运行或宣称新增实现测试通过; covers=policy/ofsl-no-business-control,policy/node-scope-separated; reviewed=Codex; datetime=2026-07-18T15:48:09+08:00
- test/ofsc-consumer-support-live-sync: pass: `npm run test:consumer-kit` 与 `OpenFSN-OFSC/node dist/cli.js --smoke` 全部通过；结合 `0008` 的 `test/ofsl-consumer-plan-live-audit`、`test/ofsl-consumer-manifest-delivery`、`test/offline-consumer-smoke-export` 形成仓外 + offline 的联合消费证据，确认 `crypto.sha256` 为 `real` 且 `provider=@openfsn/ofsl-crypto-node`; covers=policy/node-headless-only,policy/ofsl-no-business-control,policy/ofsc-no-internal-dist-coupling,policy/capability-status-required; reviewed=Codex; datetime=2026-07-01T00:00:00+08:00
- test/ofsc-bootstrap-created: pass: 已创建 OFSC 初始项目、文档和最小 smoke；当前 crypto adapter 为 mock，真实 OFSL SDK 接入待 0008 中的 OFSL consumer manifest、consumer kit、Native 资产清单和稳定 Node SDK contract; covers=policy/node-headless-only,policy/ofsui-through-ofsc,policy/capability-status-required; reviewed=Codex; datetime=2026-06-30T00:00:00+08:00
- test/ofsl-support-plan-doc: pass: 本文已固定 OFSL 对 OFSC 的支持边界，不授权在 OFSL 写入控制层业务; covers=policy/ofsl-no-business-control,policy/ofsc-no-internal-dist-coupling; reviewed=Codex; datetime=2026-06-30T00:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

G2（同步完成）与 G3（口径外等待）：`0007` 与 `0008` 已对齐，consumer manifest、consumer kit 与 OFSC real adapter 已同步完成；OFSUI EXE / Host installer / release 全量闭环不纳入 `0007` 完成口径。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持 `OpenFSN-OFSC` 与 `OpenFSN-OFSL` 的消费侧真实能力边界同步：`crypto.sha256`、provider、manifest、asset/route 的 `real` 证据持续对齐到 `0007`，并持续显式排除 OFSUI EXE / Host installer / release 全量闭环口径。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成 OFSL 文档、OFSC 骨架与最小 sidecar，`crypto.sha256` 已在 `OpenFSN-OFSC/node dist/cli.js --smoke` 显示 `real` 且 provider 为 `@openfsn/ofsl-crypto-node`；`consumer manifest`、consumer kit、离线消费 smoke 与 manifest/asset 验证在 `0008` 的提交链路中已落地。0007 现阶段仅继续同步该状态，不再把 OFSUI EXE、Host installer、完整 release 作为本计划完成条件。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.5 | 2026-07-18 | 审计修正：将 0012 标为跨仓 SSOT，路由 OFSC plan 0003，并区分 Node headless sidecar 与 Native business pipeline 的构建期/运行期边界。
- 1.4 | 2026-07-18 | 增加 0012 OFSC 业务 TypeScript 原生编译相关方案路由。
- 1.3 | 2026-07-01 | 同步状态漂移：将 `feature/ofsl-consumer-manifest` 与 `feature/ofsc-real-ofsl-adapter` 标记完成，新增基于 `npm run test:consumer-kit`、`OpenFSN-OFSC/node dist/cli.js --smoke` 与 `0008` 证据的验收记录，并明确 OFSUI EXE / Host installer / release 完整闭环不属 0007 完成口径。
- 1.2 | 2026-06-30 | 增加相关方案索引，明确本文与 `0006` 通用 adapter 模式、`0008` consumer package / Native 交付方案的承接关系。
- 1.1 | 2026-06-30 | 同步 0008 共享交付方案：将真实 OFSL SDK 接入前置到 consumer kit、consumer manifest、Native 资产清单和稳定 Node SDK contract。
- 1.0 | 2026-06-30 | 新增 OFSL 面向 OFSC 控制层的消费支持方案，固定 OFSL / OFSC / OFSUI / Host 分层和 Windows MVP 路线。
