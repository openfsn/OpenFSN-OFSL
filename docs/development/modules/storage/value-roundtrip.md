---
id: ofsl-development-modules-storage-value-roundtrip
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: storage
version: "1.2"
datetime: "2026-06-21T16:00:00+08:00"
---

# title [storage / value-roundtrip 执行卡]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**地位**：业务功能开发执行卡；不是架构 SSOT，不替代 `docs/architecture/*`。
**适用范围**：`storage` v2 value roundtrip 能力的开发、测试与验收。

---

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 目的、背景、目标读者、范围与边界 |
| `scope` | 范围与非目标、允许 / 禁止改动面、并发协作边界 |
| `implementationPlan` | 主链路定位、契约要点、gate 分层、开发 / 测试清单与完成定义 |
| `timeline` | 功能卡与能力落地的里程碑状态 |
| `risks` | 当前已知缺口与完成前禁止宣称事项 |
| `featureList` | feature 条目，供 AIAudit 识别本卡交付面 |
| `structuredRules` | policy 条目，绑定 feature |
| `acceptanceRecords` | test 条目，记录当前验证证据 |
| `currentStatus` | 当前阶段与进度摘要 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](../../README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本卡是 `storage` v2 普通总览卡之后的首张功能执行卡，约束 `storage` 对 bytes / string / JSON value 的基础持久化 roundtrip、权限拒绝和跨语言一致性证据。本卡不是架构 SSOT，不替代 `docs/architecture/*`。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`storage` 是 OFSL v2 白名单模块。本卡由 `storage` 总览卡（`index.md`）触发，作为首张功能执行卡锁定开发前约束：前置阅读 `OFSL-Architecture.md`（主链路、H1-H5、P1-P15）、`OFSL-Core.md`（类型、内存、错误、权限）、`SPEC-Modules.md`（storage v2 能力边界）。本卡固定判定：变更必须从 `ofsl/dsl/modules/storage/storage.ofsl.ts` 发起；权限 scope 只能是 `storage.*` + `ofsn_context_t`；不批准 SDK 层 `crypto` 依赖边；不定义查询语言或业务模型。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

读者是 `storage` v2 模块开发者与审查者。读者需从本卡获取开发前约束、允许 / 禁止改动面、gate 分层与完成定义，以确认本批次开发的边界与验收标准。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本卡覆盖 `storage` value write/read roundtrip 契约、权限拒绝、错误映射与跨语言一致性测试证据；不提供 SQL、查询优化器、ORM、cache invalidation、业务数据模型或加密存储实现；不批准新增模块依赖边。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

**3. 范围与非目标**
| 范围 | 判定 |
|---|---|
| 包含 | `storage` value write/read roundtrip 契约、权限拒绝、错误映射与测试证据 |
| 不包含 | 加密存储、数据库、ORM、cache、跨模块 resource、白名单外模块 |
| 卡型 | 业务功能执行卡 |
| RFC 状态 | 不触发 RFC；若新增模块依赖边、全局错误码、ABI breaking 或 Runtime / PAL 公共面，必须停止并先 RFC |
| 路径状态 | 使用白名单模块 `storage` |

**5. 允许改动面**
| 路径 | 允许动作 |
|---|---|
| `ofsl/dsl/modules/storage/storage.ofsl.ts` | 修改契约源 |
| `cpp/core/storage/**` | 实现基础持久化能力 |
| `generator/templates/**`、`generator/src/**` | 仅当 Generator 产物缺陷需要修模板时修改 |
| `tests/**/storage/**` | 新增 / 修改 roundtrip、权限拒绝与跨语言一致性测试 |
| `docs/development/modules/storage/index.md` | 同步功能卡索引或缺口 |

**6. 禁止改动面**
| 路径 / 层级 | 禁止原因 |
|---|---|
| `ofsl/ir/**` | IR 只能由 Compiler 产出 |
| `ofsl/idl/**` | JSON IDL 只能由 `EmitIDLPass` 产出 |
| `dist/**` | 产物问题应修 Generator 模板并重新生成 |
| `sdk/**` 模块 SDK 主体 | SDK 主体必须由 Generator 直出 |
| `crypto` / `network` / `platform` | 本卡不新增跨模块依赖或业务组合 |

**7. 并发协作边界**
| 边界 | 判定 |
|---|---|
| 独占写入面 | `docs/development/modules/storage/value-roundtrip.md` |
| 只读参考面 | `docs/architecture/**`、`docs/development/**`、`package.json` |
| 不得并行触碰 | 同一 PR 中声明的 `storage` DSL / Core / Generator / SDK 写入面 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

主链路：DSL（`storage.ofsl.ts`）→ Compiler → IR / IDL → Generator → C API → C++ Core（`cpp/core/storage/`）→ 模块启用的 SDK targets → tests。契约要点：`attributes.requires` 显式声明 `storage.*` scope 并通过 `ofsn_context_t`；有长期对象时用 `lifecycle.create/destroy`；bytes / string / 复合 JSON 遵守 `ofsn_alloc/free` + 两阶段 buffer + UTF-8 JSON；同向量下 Native / WASM / 注册表启用路径行为一致。

Gate（当前真实）：
- [ ] `npm run ci` → exit 0
- [ ] 执行卡占位符检查无输出

Gate（目标态 / 发布，不得用当前 gate 替代）：DSL Compiler `--check`；Generator deterministic `--check`；`storage` Native / WASM / tier-1 同向量行为矩阵；release 报告（见 `META-Acceptance.md`）。

开发检查项：
- [ ] 已确认不触发未批准 RFC
- [ ] 已确认变更从 `.ofsl.ts` 发起
- [ ] 已确认权限前置声明；未手工修改 IR / IDL / generated
- [ ] 已同步更新 `docs/development/modules/storage/index.md`

完成定义：(1) `.ofsl.ts` diff + Compiler 产物证据；(2) IR / IDL / generated 非手工修补；(3) 权限拒绝、错误、buffer 协议被测试覆盖；(4) 跨语言一致性报告。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| 卡建立 | 功能执行卡可审计 | 已完成（2026-06） | `value-roundtrip.md` |
| 契约定义 | DSL 契约与 Compiler 产物 | 未排期 | `ofsl/dsl/modules/storage/storage.ofsl.ts` 及生成产物 |
| Core 与 SDK | 基础持久化实现与模块启用的 SDK targets 直出 | 未排期 | `cpp/core/storage/**`、生成 SDK |
| 测试验收 | roundtrip / 权限拒绝 / 跨语言一致 | 未排期 | `tests/**/storage/**` 测试报告 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

**13. 当前已知缺口**（缓解策略统一为：完成前禁止宣称对应能力，并保持缺口表与模块总览卡索引同步）
| 缺口 | 完成前禁止宣称 |
|---|---|
| 本卡只是开发前约束，尚未实现 value roundtrip | 禁止宣称 `storage` 功能完成 |
| 当前 `ci` 只覆盖 executable contracts smoke | 禁止宣称完整 Compiler / Generator / crosslang gate 通过 |
| 本卡不批准 SDK 层 `crypto` 依赖边 | 禁止宣称加密存储组合已获批准 |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/storage-value-roundtrip-card: done: 建立 value roundtrip 功能执行卡，锁定开发前约束、gate 分层与完成定义; type=doc; files=docs/development/modules/storage/value-roundtrip.md; tests=package.json
- feature/storage-value-roundtrip-impl: pending: value write/read roundtrip 能力实现（DSL → IR / IDL → Generator → C API → C++ Core → SDK → tests），起点为 `ofsl/dsl/modules/storage/storage.ofsl.ts`，落地前以本卡为唯一约束载体; type=code; files=docs/development/modules/storage/value-roundtrip.md; tests=package.json

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/dsl-first: 契约变更必须从 `ofsl/dsl/modules/storage/storage.ofsl.ts` 发起，不得在下游层手工补契约; bind=feature/storage-value-roundtrip-impl
- policy/no-bypass-generated: 不得手工修改 `ofsl/ir/**`、`ofsl/idl/**`、`dist/**` 制造通过状态; bind=feature/storage-value-roundtrip-card,feature/storage-value-roundtrip-impl
- policy/storage-scope-context: 读写能力使用 `storage.*` scope 并通过 `ofsn_context_t` 强制权限，`attributes.requires` 显式存在; bind=feature/storage-value-roundtrip-impl
- policy/no-crypto-dependency: 本卡不批准 SDK 层 `crypto` 依赖边；加密存储组合必须先 RFC 备案; bind=feature/storage-value-roundtrip-impl
- policy/crosslang-vector: 完成声明前必须有 Native / WASM / 模块启用 SDK targets 同向量 roundtrip、权限拒绝与错误映射证据；当前 `storage` 尚未在 `modules.json` 启用，不能宣称已实现; bind=feature/storage-value-roundtrip-impl

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/p7-planv1-structure-fix: pass: P7 补齐 PlanV1 必备结构后 aiaudit audit --audit-all 对本文返回失败：无; covers=policy/no-bypass-generated; reviewed=Claude; datetime=2026-06-21T16:00:00+08:00
- test/planv1-upgrade-gates: pass: 升级为 PlanV1 后占位符检查无输出且 `npm run ci` exit 0，AIAudit strict managed audit 对本卡变更集 document-rules 实际执行并通过; covers=policy/no-bypass-generated; reviewed=Claude; datetime=2026-06-06T20:42:02+08:00
- test/value-roundtrip-impl-evidence: pending: 能力实现尚未开始；完成时必须提供 roundtrip、权限拒绝、错误映射与跨语言一致性测试证据后方可改为 pass; covers=policy/dsl-first,policy/storage-scope-context,policy/no-crypto-dependency,policy/crosslang-vector; reviewed=Claude; datetime=2026-06-06T20:42:02+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active 状态；能力实现未开始，仅开发前约束已落地。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是保持本卡与 PlanV1 契约对齐（本次 P7 迁移），并在 `storage` v2 能力实现启动时作为唯一约束载体。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

**已完成**：P6 由 `UniversalV1` 升级为 `PlanV1` 强模板，原正文语义复核归槽，新增 feature / policy / test 条目；P7 补齐必备结构（parent 节、overview 子节、currentStatus 子节、guidance 修正）。**未开始**：value roundtrip 能力实现（DSL / Core / SDK / tests）；完成前禁止宣称 `storage` 功能完成。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.2 | 2026-06-21 | P7 对齐 PlanV1 新契约：`type` 改为 `doc.plan`；补 `parent` 节；`overview` guidance 更新，新增 `purpose` / `background` / `targetAudience` / `scopeBoundary` 子节；`implementationPlan` guidance 更新并压缩正文；`currentStatus` guidance 更新，新增 `stage` / `currentGoal` / `progressSummary` 子节。
- 1.1 | 2026-06-06 | P6 升级为 `PlanV1` 强模板：正文语义复核重排，新增 feature / policy / test 条目；能力状态与缺口语义不变。
- 1.0 | 2026-06-03 | 迁移为 AIAudit `UniversalV1` 可审计文档外壳，保留原正文语义。
