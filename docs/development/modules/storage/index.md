---
id: ofsl-development-modules-storage-index
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: storage
version: "1.4"
datetime: "2026-09-28T11:34:47+08:00"
---

# title [storage 模块总览执行卡]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**地位**：业务模块总览执行卡；不是架构 SSOT，不替代 `docs/architecture/*`。
**适用范围**：`storage` v2 模块开发边界、普通执行卡推广验证与后续功能执行卡索引。

---

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 本卡的上级受管文档 |
| `overview` | 目的、背景、目标读者、范围与边界 |
| `scope` | 范围与非目标、允许 / 禁止改动面、并发协作边界 |
| `implementationPlan` | 主链路定位、契约要点、开发 / 测试清单与完成定义 |
| `timeline` | 模块卡体系与能力落地的里程碑状态 |
| `risks` | 当前已知缺口与完成前禁止宣称事项 |
| `featureList` | feature 条目，供 AIAudit 识别本卡交付面 |
| `structuredRules` | policy 条目，绑定 feature |
| `acceptanceRecords` | test 条目，记录当前验证证据 |
| `dependencies` | SSOT 前置阅读与本卡固定依赖断言 |
| `resources` | gate 与命令分层 |
| `currentStatus` | 当前阶段与进度摘要 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](../../README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

`storage` 是 OFSL v2 白名单持久化基础能力模块，本卡是其模块总览执行卡，锁定开发边界、gate 分层和完成证据。SSOT 前置阅读与本卡固定依赖断言见 `dependencies` 节，gate 与命令分层见 `resources` 节。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本卡为 `storage` v2 持久化基础能力模块建立模块总览，约束后续功能卡的开发边界、gate 分层与完成证据，并验证 `crypto` 试点模板可推广到非试点白名单模块。它不定义新 DSL 方法、不写 C++ Core 实现、不宣称 `storage` 已交付。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

**1. 背景与目标**
| 项 | 内容 |
|---|---|
| 范围 | `storage` |
| 范围类型 | 业务模块 |
| 能力 | 模块总览 |
| 阶段 | v2 |
| 试点 / 推广状态 | 普通执行卡；用于验证 `crypto` 试点模板可推广到非试点白名单模块 |
| 目标 | 锁定 `storage` 作为 v2 持久化基础能力模块的开发边界、gate 分层和完成证据 |
| 非目标 | 不定义新 DSL 方法、不写 C++ Core 实现、不宣称 `storage` 已交付；不提供 SQL、查询优化器、ORM、cache invalidation 或业务数据模型 |

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

主要读者是开发 `storage` 模块能力的协作 AI 与核心维护者。读者需从本卡获取模块开发边界、允许 / 禁止改动面、gate 分层、完成定义与当前缺口，以决定能否落地具体功能卡。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本卡覆盖 `storage` 模块级开发边界、功能卡索引与普通执行卡推广判定；不覆盖具体 DSL 契约定义、C++ Core 实现与发布交付。非目标：不定义新 DSL 方法、不写 C++ Core 实现、不宣称 `storage` 已交付；不提供 SQL、查询优化器、ORM、cache invalidation 或业务数据模型。本卡不是架构 SSOT，不新增 H1-H5 / P1-P15；架构判断回到 `docs/architecture/*`。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

**3. 范围与非目标**
| 范围 | 判定 |
|---|---|
| 包含 | `storage` 模块级边界、功能卡索引、普通执行卡推广判定 |
| 不包含 | `crypto` / `network` / `platform` / `filesystem` 具体开发；任何白名单外模块；数据库、ORM、cache 能力 |
| 卡型 | 业务模块总览卡 |
| RFC 状态 | 不触发 RFC；若新增模块依赖边、全局错误码、ABI breaking、Runtime / PAL 公共面或白名单外能力，必须先 RFC |
| 路径状态 | `storage` 是 `OFSL-Architecture.md` 白名单 v2 模块 |

**5. 允许改动面**
| 路径 | 允许动作 |
|---|---|
| `docs/development/modules/storage/index.md` | 维护模块总览卡 |
| `docs/development/modules/storage/*.md` | 新增或维护 `storage` 功能执行卡 |
| `ofsl/dsl/modules/storage/storage.ofsl.ts` | 仅在具体契约变更执行卡中修改 |
| `cpp/core/storage/**` | 仅在具体 Core 实现执行卡中修改 |

**6. 禁止改动面**
| 路径 / 层级 | 禁止原因 |
|---|---|
| `ofsl/ir/**` | IR 只能由 Compiler 产出，禁止手工修补 |
| `ofsl/idl/**` | JSON IDL 只能由 `EmitIDLPass` 产出 |
| `dist/**` | 产物问题应修 Generator 模板并重新生成 |
| `sdk/**` 模块 SDK 主体 | 违反 H4 / P7；模块 SDK 应由 Generator 直出 |
| `docs/architecture/**` | 本卡不是架构变更入口；需要改 SSOT 时必须单独提出 |

**7. 并发协作边界**
| 边界 | 判定 |
|---|---|
| 独占写入面 | `docs/development/modules/storage/index.md` |
| 只读参考面 | `docs/architecture/**`、`docs/development/*.md`、`package.json` |
| 不得并行触碰 | 同一功能卡声明的 DSL / Core / Generator / SDK 写入面 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

gate 与命令分层见 `resources` 节。

**4. 主链路定位**
| 阶段 | 是否涉及 | 说明 |
|---|---|---|
| `DSL` | 是 | 未来功能卡必须从 `ofsl/dsl/modules/storage/storage.ofsl.ts` 发起 |
| `IR` / `IDL` | 是 | 只能由 Compiler 产出，禁止手工修改 |
| `Generator` | 是 | 只读 JSON IDL，产出 C API / SDK / WASM exports |
| `C API` | 是 | `ofsn_storage_*` 是稳定 ABI 边界，权限入口必须与 `ofsn_context_t` 对齐 |
| `C++ Core` | 是 | 仅 `cpp/core/storage/` 是长期手填实现层 |
| `SDK` | 是 | live `ofsl/registry/modules.json` 已启用 `storage` 的 `ts` / `cpp_sdk` / `node` targets；启用后必须由 Generator 直出完整产物，但当前 C API / SDK 权限 Context 链仍未闭合，不能据此宣称 `storage` 已实现 |
| `tests` | 是 | 最低覆盖权限拒绝、value roundtrip、错误映射、Native / WASM / tier-1 SDK 一致性 |

**8. 契约要点**
| 要点 | 判定 |
|---|---|
| 书写面 | 每个 `storage` 契约变更必须从 `.ofsl.ts` 发起 |
| resource / lifecycle | 文件、事务、游标、连接等长期对象必须建模为 `resource` 并映射到 `lifecycle.create` / `lifecycle.destroy` |
| 权限 | `ofsn_context_t` 强制运行时权限；`attributes.requires` 必须显式存在，scope 只能是 `storage.*` |
| 当前权限缺口 | live `ofsl/idl/storage/storage.json` 的公开函数均有非空 `requires`，但 `cpp/c_api/ofsn_storage.h` 尚无 index-0 `const ofsn_context_t* context` 参数；按 RFC-0028 与 Plan0006 闭合共享权限链后再验收，发布门仍阻塞 |
| 内存 / ABI | bytes、string 与复合返回遵守 `ofsn_alloc` / `ofsn_free`、两阶段 buffer 和 UTF-8 JSON 规则 |
| 跨语言一致 | 至少覆盖同一 value roundtrip、权限拒绝、错误码、Native / WASM / tier-1 SDK 行为一致 |

**10. 开发清单**
- [x] 已为具体 `storage` 能力建立功能执行卡：`docs/development/modules/storage/value-roundtrip.md`
- [ ] 已确认具体功能卡不触发未批准 RFC 条件
- [ ] 若涉及契约变更，已确认变更从 `.ofsl.ts` 发起
- [ ] 已确认未手工修改 `ofsl/ir/**`、`ofsl/idl/**`、`dist/**`
- [ ] 已确认允许改动面与并发协作边界一致
- [ ] 已同步更新本模块总览卡的功能卡索引或缺口

**11. 测试清单**
- [ ] 已运行具体功能卡列出的最低当前真实 gate
- [ ] 已记录失败或通过证据
- [ ] 若涉及发布声明，已回到 `META-Acceptance.md` 核对发布 gate

**12. 完成定义**
| # | 验收项 | 判定方式 |
|---|---|---|
| 1 | `storage` 模块总览卡存在 | `docs/development/modules/storage/index.md` 存在 |
| 2 | 模块总览卡无占位符 | 占位符检查无输出 |
| 3 | 当前真实 gate 不被写成 release gate | 本卡 gate 表分层可审查 |
| 4 | 普通执行卡推广验证完成 | 本卡保持模块语义在具体执行卡内，未修改通用模板或架构 SSOT |
| 5 | `storage` 首张功能执行卡存在 | `docs/development/modules/storage/value-roundtrip.md` 存在 |

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| 卡体系建立 | 模块总览卡与首张功能卡可审计 | 已完成（2026-06） | `index.md`、`value-roundtrip.md` |
| 契约落地 | `storage` DSL 契约与 Compiler 产物 | 未排期 | `ofsl/dsl/modules/storage/storage.ofsl.ts` 及生成产物 |
| 实现与测试 | C++ Core / SDK / tests 链路 | 未排期 | `cpp/core/storage/**` 与一致性测试 |
| 发布验收 | 满足 `META-Acceptance.md` 发布 gate | 未排期 | release 报告与 `storage` 行为矩阵 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

**13. 当前已知缺口**（缓解策略统一为：完成前禁止宣称对应能力，并保持缺口表与功能卡索引同步）
| 缺口 | 完成前禁止宣称 |
|---|---|
| `storage` 已建立 `value-roundtrip` 功能执行卡，但尚未实现该能力 | 禁止宣称 `storage` value roundtrip 或 v2 能力已完成 |
| 尚未实现 `storage` DSL / Compiler / Generator / Core / SDK / tests 链路 | 禁止宣称 `storage` v2 已交付 |
| live registry 已启用 `storage` 的 `ts` / `cpp_sdk` / `node`，且 IDL 含非空 `requires`，但生成 C API 尚无 index-0 `context` 参数 | 禁止宣称 `storage` 权限运行时、SDK Context 绑定或 release gate 已闭合 |
| 当前 `ci` 只覆盖 executable contracts smoke | 禁止宣称完整 Compiler / Generator / crosslang gate 通过 |
| 若后续引入 SDK 层 `crypto` 依赖，仍须 RFC 备案 | 禁止把本卡当作新增依赖边批准记录 |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/storage-overview-card: done: 建立并维护 `storage` v2 模块总览执行卡，验证普通执行卡推广; type=doc; files=docs/development/modules/storage/index.md; tests=package.json
- feature/storage-value-roundtrip-card: done: `storage` 首张功能执行卡（value roundtrip 开发前约束）已建立并纳入本卡索引; type=doc; files=docs/development/modules/storage/value-roundtrip.md; tests=package.json
- feature/storage-context-runtime-gap: blocked: live registry 已启用 `storage` 且 IDL 含非空 `requires`，但生成 C API / SDK 权限 context 传递链未闭合; type=doc; files=docs/development/modules/storage/index.md,ofsl/registry/modules.json,ofsl/idl/storage/storage.json,cpp/c_api/ofsn_storage.h; tests=docs/rfc/RFC-0001-ofsn-context-permission-denied.md

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/no-bypass-generated: 不得手工修改 `ofsl/ir/**`、`ofsl/idl/**`、`dist/**` 制造通过状态; bind=feature/storage-overview-card,feature/storage-value-roundtrip-card
- policy/storage-scope-context: `storage` 必须使用 `ofsn_context_t` 强制权限且 scope 只能是 `storage.*`; bind=feature/storage-value-roundtrip-card
- policy/storage-context-gap-blocks-release: `storage` IDL 含非空 `requires` 时，同一 `cSymbol` MUST 在参数 index 0 使用保留名 `const ofsn_context_t* context`、其余参数相对顺序不变，并复用 RFC-0028 唯一权限链；当前生成物缺少该参数，发布继续阻塞; bind=feature/storage-context-runtime-gap
- policy/resource-modeling: 文件、事务、游标、连接等长期对象必须建模为 `resource`，不得伪装为普通值类型; bind=feature/storage-value-roundtrip-card
- policy/gate-layering: 当前真实 gate 不得写成发布 gate；交付声明必须回到 `META-Acceptance.md` 核对; bind=feature/storage-overview-card
- policy/dependency-rfc: SDK 层 `crypto` 依赖等新增依赖边必须先 RFC 备案，本卡不充当批准记录; bind=feature/storage-overview-card

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/plan0006-context-policy-doc-sync: pass: 本卡缺口已改为 RFC-0028 index-0 `context` 与共享权限链契约；storage runtime、SDK 绑定及发布仍 blocked; covers=policy/storage-scope-context,policy/storage-context-gap-blocks-release; reviewed=Codex-subagent; datetime=2026-09-28T11:34:47+08:00
- test/storage-context-gap-live-audit: pending: live registry 已启用 `storage` 的 `ts` / `cpp_sdk` / `node` target，IDL 函数存在非空 `requires`，但当前生成 C API 未带 `const ofsn_context_t* context`；该记录只校准缺口，不声明实现完成; covers=policy/storage-scope-context,policy/storage-context-gap-blocks-release; reviewed=Codex; datetime=2026-07-28T00:00:00+08:00
- test/planv1-upgrade-gates: pass: 升级为 PlanV1 后占位符检查无输出且 `npm run ci` exit 0，AIAudit strict managed audit 对本卡变更集 document-rules 实际执行并通过; covers=policy/no-bypass-generated,policy/gate-layering; reviewed=Claude; datetime=2026-06-06T20:42:02+08:00

## dependencies [依赖]
> 要求：列出本方案依赖的外部系统、团队或前置条件。

**2. SSOT 与前置阅读**
| 文档 | 用途 |
|---|---|
| `docs/architecture/OFSL-Architecture.md` | 主链路、H1-H5、P1-P15、模块白名单、RFC 条件 |
| `docs/architecture/OFSL-Core.md` | 类型、内存、错误、Pass、SDK、权限通用语义 |
| `docs/architecture/SPEC-Modules.md` | `storage` v2 模块边界、非目标、权限与验收样板 |
| `docs/architecture/SPEC-Repo.md` | 目录、命名、禁止行为红线、模块依赖 DAG |
| `docs/architecture/META-Acceptance.md` | 发布门禁、跨语言一致性、coverage 与 sanitizer 要求 |
| `docs/development/README.md` | 开发文档入口与执行卡路径矩阵 |
| `docs/development/Execution-Card-Plan.md` | 执行卡触发条件、路径、gate 分层、缺口声明 |
| `docs/development/Testing-Acceptance-Development.md` | 当前真实 gate、目标态 gate 与完成声明规则 |

**2.1 本卡固定依赖断言**

本表只锁定执行本卡所需的稳定断言；字段级规则仍以 SSOT 为准。若上游文档变更导致本表任一断言不再成立，必须先修订本卡或提出对应 RFC，不得静默沿用旧 checklist。
| 断言 | 本卡固定判定 | 来源类型 |
|---|---|---|
| 模块身份 | `storage` 是 v2 白名单主线模块；本卡不批准任何白名单外能力 | 架构 SSOT |
| 文档地位 | 本卡是模块总览执行卡，不是架构 SSOT，不新增 H1-H5 / P1-P15 | 开发文档治理 |
| 主链路 | 后续 `storage` 能力必须落在 `DSL -> IR -> IDL -> Generator -> C API -> C++ Core -> SDK -> tests` | 架构 SSOT |
| live registry | 当前 `storage` 已在 `ofsl/registry/modules.json` 启用 `ts` / `cpp_sdk` / `node`，但这不是实现完成证据 | live registry |
| 写入边界 | 本卡只允许维护 `docs/development/modules/storage/index.md` 与索引相关内容 | 本卡自带判定 |
| 禁止绕过 | `ofsl/ir/**`、`ofsl/idl/**`、`dist/**` 不得手工修补 | 架构 SSOT |
| 权限边界 | `storage` 必须使用 `ofsn_context_t` 强制权限；权限 scope 只能是 `storage.*` | 模块边界 SSOT |
| 当前权限缺口 | `ofsl/idl/storage/storage.json` 含非空 `requires`，`cpp/c_api/ofsn_storage.h` 未生成参数 index-0 `context`；发布前必须按 Plan0006 闭合共享权限链 | live checkout |
| 资源边界 | 文件、事务、游标、连接等长期对象必须建模为 `resource`，不得伪装为普通值类型 | 模块边界 SSOT |
| 依赖边界 | SDK 层 MAY 依赖 `crypto` 做加密存储；新增依赖边须 RFC 备案，C ABI / WASM 层不得跨模块调用 | 架构 SSOT / 模块边界 SSOT |

## resources [资源]
> 要求：列出执行本方案所需的人力、工具、环境等资源。

**9. Gate 与命令**

当前真实 gate：
| Gate | 命令 | 本卡要求覆盖 | 漂移处理 | 期望 |
|---|---|---|---|---|
| 推广文档占位符检查 | `$p=[char]60+'[^>]+'+[char]62; $patterns=@($p,('T'+'BD'),('TO'+'DO')); Select-String -Path 'docs/development/modules/storage/*.md' -Pattern $patterns \| Where-Object { $_.Line -notmatch '^> ' }` | `storage` 执行卡不得残留尖括号占位或待办标记 | 若执行卡路径变化，必须同步命令路径；PlanV1 模板指导行（`> ` 开头）含尖括号字面量，已由命令排除 | 无输出 |
| 本地 executable contracts 聚合 | `npm run ci` | 必须至少聚合 schema、VerifyIR registry、error registry、template contract、executable contracts smoke | 若 `package.json#scripts.ci` 内容变化，必须复核本行覆盖项；覆盖不足时不得作为完成证据 | `exit 0` |

目标态 gate：
| Gate | 状态 |
|---|---|
| 完整 Compiler / Generator 回归 | 目标态或任务相关 gate；未落地前不得作为完成证据 |
| baseline diff gate | 目标态；脚本落地前不得宣称 breaking change 自动保护 |
| 完整 crosslang / sanitizer / coverage 矩阵 | 发布 gate；不得用本地 smoke test 替代 |

发布 gate：
| Gate | 本卡发布级最小证据 | 状态 |
|---|---|---|
| release 报告 | `audit_report`、`artifact_manifest`、baseline diff 与回归测试结果 | 发布声明前必须回到 `META-Acceptance.md`、`META-Governance-Release.md` 核对 |
| `storage` 行为矩阵 | Native / WASM / tier-1 SDK 同 value roundtrip、权限拒绝、错误码、coverage、sanitizer | 发布 gate；不得由本地 `ci` 替代 |

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active 状态，已对齐 AIAudit `PlanV1` v1.1.3 模板结构。`storage` 已在 live registry 启用 `ts` / `cpp_sdk` / `node` target，但 RFC-0028 的 index-0 Context 签名、共享权限运行时链尚未在生成物中闭合；Plan0006 的 V1 迁移与 `ABI_GREEN` 仍 pending，能力实现和发布验收不得据此宣称完成。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是让本卡继续满足 `PlanV1` 必备结构，并把 live registry、IDL `requires` 与 RFC-0028/Plan0006 定义的 index-0 `context` 缺口保持同步，避免后续验收误判。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成：模块总览卡与首张功能卡已建立，live registry 状态已校准为 `storage` 启用 `ts` / `cpp_sdk` / `node`。进行中：权限运行时缺口跟踪。待处理：Plan0006 的 10 项 V1 迁移与 ABI_GREEN、`ofsn_context_t` 运行时头与错误码、Generator 共享权限链、SDK Context 绑定、权限负例测试，以及 `storage` Core / SDK / release gate。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.4 | 2026-09-28 | 将缺口对齐 RFC-0028/Plan0006：非空 `requires` 的保留名 `context` 固定 index 0；共享链、V1 迁移、runtime 与 release 仍未闭合。
- 1.3 | 2026-07-28 | 校准 live registry：`storage` 已启用 `ts` / `cpp_sdk` / `node`，但 IDL 非空 `requires` 与生成 C API 缺少 auth context 构成权限运行时阻塞。
- 1.2 | 2026-06-21 | 对齐 AIAudit `PlanV1` v1.1.3：`type` 改为 `doc.plan`，补 `parent` 节；overview 重排为 purpose / background / targetAudience / scopeBoundary 四子节、currentStatus 补 stage / currentGoal / progressSummary 三子节；SSOT 前置阅读与固定依赖断言迁入 `dependencies`、gate 与命令迁入 `resources` 以满足正文长度上限；语义与缺口不变。
- 1.1 | 2026-06-06 | P6 升级为 `PlanV1` 强模板：正文语义复核重排，新增 feature / policy / test 条目；能力状态与缺口语义不变。
- 1.0 | 2026-06-03 | 迁移为 AIAudit `UniversalV1` 可审计文档外壳，保留原正文语义。
