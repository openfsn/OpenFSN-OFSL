---
id: ofsl-module-overview-template
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: template
module: _tooling
version: "1.0"
datetime: "2026-07-03T00:00:00+08:00"
---

# title [<module> 模块概览模板]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

使用方式：复制到 `docs/<module>/plan/0001-<module>-overview.md`，把 `<module>`、`<Module>`、`<scope>`、`<decision>` 等占位符替换为真实内容。白名单外模块必须先走 RFC，不得直接使用本模板落地实现。

本文定义 `<module>` 模块从能力边界、资源模型、权限、SDK target、matrix、NPM 包计划到验收记录的最小受管计划。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级开发入口 |
| `overview` | 目的、背景、读者和边界 |
| `scope` | 本模块做什么和不做什么 |
| `architectureFit` | 与 OFSL 主链路、H1-H5、P1-P15 的对齐 |
| `resourceModel` | 资源对象、生命周期与句柄边界 |
| `permissionModel` | Zero Trust 权限声明 |
| `contractPlan` | DSL、IR、IDL、C API 与 Core 落点 |
| `sdkTargets` | SDK target、宿主路径和包名计划 |
| `matrixPlan` | matrix tier 与测试向量策略 |
| `packagePlan` | NPM / 非 NPM 交付计划 |
| `implementationPlan` | 分阶段实施步骤 |
| `timeline` | 里程碑与交付物 |
| `risks` | 风险与缓解 |
| `structuredRules` | 可审计规则 |
| `featureList` | 可追踪交付物 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](../../development/README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

`<module>` 提供 `<one-sentence-capability>`，只承载 OFSL 基础能力，不承载业务编排、产品策略或领域规则。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`<module>` 的需求来源为 `<source>`。若 `<module>` 不属于 `crypto` / `storage` / `network` / `platform` / `filesystem` 白名单，必须先补 RFC 并获批准后再继续。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 维护者、模块贡献者、SDK 消费者和 AI 协作代理。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

| 项 | 结论 | 论证 |
|---|---|---|
| 模块阶段 | `<v1/v2/v3/rfc>` | `<why-this-stage>` |
| 白名单状态 | `<in-whitelist/rfc-required>` | 白名单外模块不得直接落地 |
| 基础能力 | `<yes/no>` | OFSL 只做标准库基础能力 |
| 业务编排 | `no` | 业务编排必须留在上层业务包 |
| 跨模块依赖 | `<none/crypto/rfc-required>` | 新增依赖边必须 RFC |

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### inScope [做什么]

| 能力 | 描述 | 验收方式 |
|---|---|---|
| `<capability-1>` | `<description>` | `<test-vector-or-command>` |

### nonGoals [不做什么]

| 非目标 | 原因 | 替代落点 |
|---|---|---|
| `<non-goal-1>` | `<reason>` | `<upper-layer-or-rfc>` |

## architectureFit [架构对齐]

| 约束 | 本模块处理 | 结论 |
|---|---|---|
| H1 单一书写面 | 一个 `ofsl/dsl/modules/<module>/<module>.ofsl.ts`，一个 `export default abstract class <Module>` | `<pass/pending>` |
| H2 单次 Verify | IR 只由 compiler 生成并由 `VerifyIRPass` 校验 | `<pass/pending>` |
| H3 multi-wasm | 模块独立 `.wasm`，不跨实例传递句柄 | `<pass/pending>` |
| H4 SDK 路径对齐 | `sdkTargets` 与 Generator 可产出路径一致 | `<pass/pending>` |
| H5 双轨并行 | Native 与 WASM 共用同一份 C++ Core | `<pass/pending>` |
| P11 基础能力 | 不写业务规则和上层编排 | `<pass/pending>` |
| P14 权限前置 | 敏感操作在 DSL / IDL 层声明 `attributes.requires` | `<pass/pending/not-applicable>` |

## resourceModel [资源模型]

| 资源 | 是否存在 | 生命周期 | 句柄 / 值类型判定 |
|---|---|---|---|
| `<Resource>` | `<yes/no>` | `<create/destroy or none>` | `<resource/struct/value>` |

资源判定规则：需要显式释放、持有文件 / socket / 加密上下文、生命周期跨多个函数调用或不可序列化为纯 JSON 值时，必须定义为 `resource`。

## permissionModel [权限模型]

| 操作 | 是否敏感 | `attributes.requires` | 说明 |
|---|---|---|---|
| `<method>` | `<yes/no>` | `<permission-or-none>` | `<reason>` |

权限不得在 C++ Core 或 SDK 事后补；涉及文件、网络、平台信息或密钥访问的能力必须在契约设计时声明。

## contractPlan [契约与实现落点]

| 层级 | 路径 | 规则 |
|---|---|---|
| DSL | `ofsl/dsl/modules/<module>/<module>.ofsl.ts` | 唯一手写契约面 |
| IR | `ofsl/ir/<module>/<module>.ir.json` | 仅由 compiler 生成，禁止手改 |
| IDL | `ofsl/idl/<module>/<module>.json` | 仅由 compiler 发射，Generator 唯一输入 |
| C API | `cpp/c_api/ofsn_<module>.h` | Generator 维护的稳定 C ABI |
| Core | `cpp/core/<module>/` | 真实语义唯一手写层 |
| WASM | `dist/wasm/<module>/exports.cmake` | Generator / 构建链产物 |

## sdkTargets [SDK target 与宿主]

| target | 是否启用 | 宿主路径 | 包名 / 交付面 | tier |
|---|---|---|---|---|
| `ts` | `<yes/no>` | WASM | `@openfsn/ofsl-<module>` | `<tier>` |
| `node` | `<yes/no>` | Native N-API | `@openfsn/ofsl-<module>-node` | `<tier>` |
| `cpp_sdk` | `<yes/no>` | Native | `dist/cpp_sdk/<module>/` | `<tier>` |
| `php` | `<yes/no>` | Native FFI | `openfsn/ofsl-<module>` | `<tier>` |
| `java` | `<yes/no>` | Native JNI | `dist/java/<module>/` | `<tier>` |
| `python` | `<yes/no>` | Native ctypes | `dist/python/<module>/` | `<tier>` |

新模块不得无条件照抄 `crypto` 的全部 target；每个 target 必须说明目标宿主、维护成本和 matrix 证据。

## matrixPlan [矩阵与向量]

| 向量类别 | 文件 | 覆盖目标 |
|---|---|---|
| smoke | `tests/modules/<module>/vectors/smoke.json` | 最小成功路径 |
| error | `tests/modules/<module>/vectors/error.json` | 错误码、边界输入、fail-fast |
| cross-language | `tests/modules/<module>/vectors/cross-language.json` | C++ Core 与 TS/WASM 可观测一致 |
| permission | `tests/modules/<module>/vectors/permission.json` | 权限允许 / 拒绝路径 |
| resource-lifecycle | `tests/modules/<module>/vectors/resource-lifecycle.json` | create / destroy / double close / leaked handle |

## packagePlan [包交付计划]

| 包 | 类型 | 依赖策略 | 发布前验收 |
|---|---|---|---|
| `@openfsn/ofsl-<module>` | Module SDK | 只依赖必要官方 runtime | pack 后 fresh install、离线 smoke、无绝对路径 |
| `@openfsn/ofsl-<module>-node` | Module SDK | 只携带必要 native 资产 | native asset smoke、fresh install、无源码直连 |

`package.json.openfsn` 元数据、依赖树门禁和 fresh install gate 由官方包生态计划实现；本模板只要求模块计划中预留这些字段和验收记录。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [ ] 创建本模块计划并完成白名单 / RFC 判定。
- [ ] 编写 `.ofsl.ts` 契约源。
- [ ] 运行 compiler 生成 IR / IDL。
- [ ] 更新 `modules.json` 的模块、`sdkTargets` 与 matrix tier。
- [ ] 实现 `cpp/core/<module>/`。
- [ ] 补齐向量文件和 matrix 测试。
- [ ] 构建 SDK / WASM / Native 产物。
- [ ] 完成 pack 后 fresh install 与离线 smoke。
- [ ] 运行 `npm run audit` 与匹配范围 CI。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| P0 | 模块范围与 RFC 判定 | `<date-or-batch>` | 模块计划、范围、非目标 |
| P1 | 契约与 registry 闭合 | `<date-or-batch>` | DSL、IR、IDL、`modules.json` |
| P2 | Core / SDK / matrix 闭合 | `<date-or-batch>` | C++ Core、SDK 产物、测试向量 |
| P3 | 包交付与审计 | `<date-or-batch>` | pack、fresh install、audit 记录 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| 白名单外能力绕过 RFC | 架构边界失控 | 在 P0 明确 `rfc-required` 并停止实现 |
| target 启用过多 | 维护和 matrix 成本膨胀 | 每个 target 必须有宿主和验收证据 |
| 权限事后补 | Zero Trust 失效 | 敏感操作先写入 DSL / IDL |
| 包依赖工作区源码 | NPM 包无法独立消费 | 发布前 fresh install 和路径泄漏检查 |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/module-whitelist-or-rfc: `<module>` 若不在白名单内，必须先 RFC 获批再开发; bind=feature/module-scope
- policy/single-dsl-source: `<module>` 只能有一个 `.ofsl.ts` 和一个 default abstract class; bind=feature/contract-source
- policy/no-manual-ir-idl: IR / IDL 只能由 compiler 生成，不得手改; bind=feature/generated-contracts
- policy/core-single-implementation: 真实语义只在 C++ Core 一处实现，SDK 不得重写; bind=feature/core-implementation
- policy/package-independent-consumption: 公开包必须可 fresh install 且不得依赖工作区源码或绝对路径; bind=feature/package-delivery

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/module-scope: pending: 完成 `<module>` 范围、非目标、白名单 / RFC 判定; type=doc; files=docs/<module>/plan/0001-<module>-overview.md; tests=docs/<module>/plan/0001-<module>-overview.md
- feature/contract-source: pending: 完成唯一 DSL 契约源; type=code; files=ofsl/dsl/modules/<module>/<module>.ofsl.ts; tests=npm run check:compiler
- feature/generated-contracts: pending: 生成 IR / IDL 并通过 schema / VerifyIR; type=code; files=ofsl/ir/<module>/<module>.ir.json,ofsl/idl/<module>/<module>.json; tests=npm run validate:schema,npm run check:verify-ir-rules
- feature/core-implementation: pending: 完成 C++ Core 单一实现; type=code; files=cpp/core/<module>/; tests=npm run build:native,npm run build:wasm
- feature/sdk-matrix: pending: 完成启用 SDK target 与 matrix tier; type=code; files=ofsl/registry/modules.json; tests=npm run test:matrix -- <module>
- feature/package-delivery: pending: 完成公开包交付和 fresh install smoke; type=code; files=dist/sdk/; tests=npm run pack:sdk,npm run repro:smoke:offline

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/template-created: pass: 本模板已创建，复制到具体模块后必须替换为真实验收记录; covers=policy/module-whitelist-or-rfc; reviewed=Codex; datetime=2026-07-03T07:20:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

template。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

作为后续 `storage` / `network` / `platform` 等模块的标准起点，约束新模块从文档、契约、实现、SDK、matrix 到包交付的最小闭环。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

本文件是模板，不代表任何具体模块已完成。复制后必须替换占位符，并用真实命令结果更新 `featureList` 与 `acceptanceRecords`。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0 | 2026-07-03 | 创建模块概览模板。
