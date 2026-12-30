---
id: ofsl-cross-module-spec-0001-module-intake-context-policy
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: active
module: _cross-module
version: "1.6"
datetime: "2026-09-28T11:34:47+08:00"
---

# title [OFSL 模块准入与 Context 权限策略]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围与边界 |
| `requirements` | 需求定义 |
| `structuredRules` | 约束规则 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/architecture/SPEC-Modules.md](../../architecture/SPEC-Modules.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文把跨仓通用能力收敛为 OFSL 模块准入规范，避免后续每新增权限、Provider 或宿主能力时临时改变 C API 形态。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSL 已有 `crypto`、`storage`、`network`、`platform`、`logger`、`language` 主线能力和 `filesystem` 参考能力；Commons 已通过 façade 消费部分 OFSL SDK，并暴露出编码、ID、归档、文件与平台能力的标准化需求。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 维护者、模块设计者、Generator / C API 开发者、Commons façade 维护者和审查者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文只定义需要进入 OFSL 的模块、准入标准、context 标准和权限标准；具体函数签名仍由 `.ofsl.ts` 契约源定义，字段级规则仍以 `SPEC-IDL-IR.md`、`SPEC-CAPI.md` 和 `SPEC-Runtime-PAL.md` 为准。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

| 范围 | 规则 |
|---|---|
| 已批准模块 | 本文 `approvedModuleInventory` 只复述架构 SSOT 已批准的标准模块 |
| RFC 候选 | `rfcCandidateInventory` 只记录讨论入口，不构成模块批准或实现授权 |
| 准入标准 | 新能力必须先通过 `intakeStandard` 判定，再进入 RFC 或契约设计 |
| 权限真源 | 敏感操作必须在 DSL / IDL 层声明 `attributes.requires`，不得新增平行权限字段 |
| Context 绑定 | C ABI 与 SDK Context 形态服从 `SPEC-Runtime-PAL`；本文不新增 `contextPolicy` Class A 字段 |
| resource 分类 | 长期状态按生命周期判定为 `resource`，不因 `resource` 身份自动获得权限或 Context |
| 调度边界 | event loop、线程和连接池属于 Provider 内部设施；新增共享 scheduler 公共面必须先 RFC |
| 演进标准 | 新增白名单外模块、提前推进参考模块或新增模块依赖边必须走 RFC |

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### approvedModuleInventory [已批准模块清单]

| 模块 | 状态 | 定位 | context |
|---|---|---|---|
| `crypto` | v1 主线 | 哈希、加密、签名、KDF、随机数 | v1 保留 `requires`，旧 C ABI 暂不强制 Context |
| `storage` | v2 主线 | 持久化 KV、命名空间、value roundtrip | 非空 `requires` 发布前必须运行时强制 |
| `network` | v2 主线 | DNS、TCP、UDP、HTTP、WebSocket、server placement | 非空 `requires` 发布前必须运行时强制 |
| `platform` | v2 主线 | 运行环境、平台与 PAL 信息 | 非空 `requires` 发布前必须运行时强制 |
| `logger` | v2 主线 | 结构化日志 sink | 按函数 `requires` 与 Provider 边界判定 |
| `language` | v2 主线 | locale 注册、查找与占位符替换 | 按函数 `requires` 与 Provider 边界判定 |
| `id` | v2（RFC-0023） | 确定性 ID；首单元 `id_snowflake` | 首批 `requires=[]`；资源/错误按 RFC |
| `filesystem` | v3 参考 | URI、文件、目录、stream、元数据 | RFC-0012 accepted 且权限链闭合后方可实现 |

### rfcCandidateInventory [RFC 候选清单]

| 候选 | 能力方向 | 当前效力 |
|---|---|---|
| `codec` | Base64、hex、bytes/string 转换 | 非规范性候选；新模块 RFC accepted 前不得实现 |
| `archive` | 内存归档、文件归档与解归档 | 非规范性候选；新模块 RFC accepted 前不得实现 |

### standards [准入、Context 与权限标准]

| 类别 | MUST |
|---|---|
| 准入 | 能力必须跨语言通用、可由 C++ Core/Runtime/PAL 承载、可用 `.ofsl.ts` 表达、可提供一致性测试向量 |
| RFC | 新模块、提前推进参考模块或新增依赖边必须先 RFC |
| 权限声明 | `attributes.requires` 是唯一权限声明源；空权限写 `[]`，不得按方法名或模块类型推断 |
| Context 绑定 | RFC-0028：空 `requires` 无 Context；非空时同一 `cSymbol` 参数 0 为 `context`，后续顺序不变且 owner 无例外 |
| 纯计算 | 纯计算函数 MAY 声明非空 `requires`；是否纯计算与是否受调用权限保护是正交维度 |
| resource | 只按生命周期与状态所有权分类；函数是否检查 Context 由其非空 `requires` 和阶段规则决定 |
| C ABI | 已发布面 add-only；未发布候选按 RFC-0028 删除双符号/shim，位置服从 `SPEC-Runtime-PAL §6.2` |
| Provider 调度 | Provider MAY 在同一能力族内部共享 event loop 等设施，不得把内部调度句柄暴露到 IDL |
| 混合能力 | 权限按公开函数判定；仅当资源所有权、WASM 隔离或 SDK 版本边界不同才拆契约单元 |
| 构建/矩阵 | family 仅作逻辑组织；Provider 由 registry/build 显式声明，matrix 覆盖 typed scalar/struct/resource sequence |

### decisionFlow [判定流程]

判定顺序：先查 `approvedModuleInventory`；候选或白名单外能力先 RFC。随后确认 `.ofsl.ts` 可表达，并分别判定函数权限、resource 生命周期和 Provider 宿主能力。权限只写入 `attributes.requires`；Context ABI、检查顺序和 SDK 绑定回到 RFC-0028、`SPEC-Runtime-PAL` 与 Plan0006。内部调度留在 Provider；若要新增跨模块 scheduler 公共面先 RFC。最后补跨语言 allow/deny、生命周期与错误映射向量。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/approved-module-inventory-closed: OFSL 标准模块 MUST 来自 `approvedModuleInventory`；新增模块 MUST 先经 RFC accepted; bind=feature/module-inventory
- policy/rfc-candidates-not-approved: `rfcCandidateInventory` MUST NOT 被用作 DSL、registry、实现或 release 授权; bind=feature/module-inventory
- policy/intake-standard-required: 能力进入 OFSL 前 MUST 满足跨语言、单一契约、一致性测试和可治理要求; bind=feature/intake-standard
- policy/requires-single-source: `attributes.requires` MUST 是唯一权限声明源，本文 MUST NOT 新增 `contextPolicy` Class A 字段; bind=feature/context-permission-separation
- policy/pure-compute-permission-orthogonal: 纯计算函数 MAY 有非空 `requires`，不得仅因纯计算删除既有权限声明; bind=feature/context-permission-separation
- policy/resource-context-orthogonal: `resource` MUST 按生命周期判定，Context 检查 MUST 按函数 `requires` 与阶段规则判定; bind=feature/context-permission-separation
- policy/capi-context-authority: Context const borrow、参数 index 0、保留名冲突 fail-fast、lifecycle 例外与发布兼容边界 MUST 服从 RFC-0028 和 `SPEC-Runtime-PAL`；未发布候选不得保留 `_with_auth` 或无 Context shim; bind=feature/context-permission-separation
- policy/provider-scheduling-internal: Provider MAY 在能力族内部共享 event loop 等设施；新增跨模块 scheduler 公共面 MUST 先 RFC; bind=feature/provider-scheduling-boundary
- policy/mixed-capability-per-function: 同一契约单元内权限 MUST 按函数判定，只有资源所有权或隔离边界不同才拆契约单元; bind=feature/context-permission-separation
- policy/id-snowflake-accepted-intake: `id` 仅按 accepted RFC-0023 准入 `id_snowflake` 首单元；显式时间、Snowflake64 布局、错误语义与 `requires=[]` 以 RFC/执行计划为准; bind=feature/id-module-intake
- policy/logical-family-provider-explicit: `family` / `composition` MUST NOT 推断 PAL Provider；Provider 要求只认 registry/build 显式声明，禁止模块名特判或伪造 Provider; bind=feature/id-module-intake
- policy/typed-resource-sequence-required: 新模块跨语言验收 MUST 提供 typed scalar、struct、resource 连续序列向量，并由同一 matrix 协议执行; bind=feature/id-module-intake

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/module-inventory: done: 定义 OFSL 需要提供的标准模块清单; type=doc; files=docs/_cross-module/spec/0001-ofsl-module-intake-and-context-policy.md; tests=docs/_cross-module/spec/0001-ofsl-module-intake-and-context-policy.md
- feature/intake-standard: done: 定义能力进入 OFSL 的准入标准; type=doc; files=docs/_cross-module/spec/0001-ofsl-module-intake-and-context-policy.md; tests=docs/_cross-module/spec/0001-ofsl-module-intake-and-context-policy.md
- feature/context-permission-separation: done: 将权限声明、canonical Context 单符号与 resource lifecycle 收敛为三个正交维度且不新增 IDL 字段；代码切换由 Plan0006 验收; type=doc; files=docs/_cross-module/spec/0001-ofsl-module-intake-and-context-policy.md,docs/architecture/SPEC-Runtime-PAL.md,docs/rfc/RFC-0028-canonical-context-c-abi-single-symbol.md; tests=tests/generator/canonicalContextPublicSurface.test.mjs
- feature/provider-scheduling-boundary: done: 将 event loop 等设施限定为 Provider 内部 MAY 共享能力，公共 scheduler 继续受 RFC gate 约束; type=doc; files=docs/_cross-module/spec/0001-ofsl-module-intake-and-context-policy.md,docs/architecture/SPEC-Runtime-PAL.md; tests=docs/rfc/RFC-0007-network-sdk-platform-extension.md
- feature/id-module-intake: partial: RFC-0023 accepted 后登记 `id_snowflake`，同步契约/错误/布局引用、显式 build Provider 声明和 typed sequence matrix 准入；实现与技术验收仍待 G1–G5; type=doc; files=docs/_cross-module/spec/0001-ofsl-module-intake-and-context-policy.md,docs/rfc/RFC-0023-id-snowflake-module-intake.md; tests=docs/id/plan/0001-id-snowflake-and-module-intake-validation-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/plan0006-context-policy-doc-sync: pass: Context 参数 index 0/保留名及无 owner 例外已对齐 RFC-0028；仅文档同步，不代表实现或 ABI_GREEN; covers=policy/capi-context-authority,policy/resource-context-orthogonal; reviewed=Codex-subagent; datetime=2026-09-28T11:34:47+08:00
- test/id-module-intake-governance-sync: pass: RFC-0023 已获 OFSL-maintainer 批准并同步 `id_snowflake` 准入、逻辑 family/Provider 分离与 typed resource sequence 要求；未声明实现或技术 GREEN; covers=policy/approved-module-inventory-closed,policy/rfc-candidates-not-approved,policy/id-snowflake-accepted-intake,policy/logical-family-provider-explicit,policy/typed-resource-sequence-required; reviewed=OFSL-maintainer; datetime=2026-09-09T00:00:00+08:00
- test/spec-authority-alignment: pass: 已对照 Architecture、Core、SPEC-Runtime-PAL、SPEC-Modules、RFC-0007 与 live crypto 契约修正模块清单、权限真源、Context ABI、resource 和 Provider 调度边界；本记录仅验收文档一致性; covers=policy/approved-module-inventory-closed,policy/rfc-candidates-not-approved,policy/intake-standard-required,policy/requires-single-source,policy/pure-compute-permission-orthogonal,policy/resource-context-orthogonal,policy/capi-context-authority,policy/provider-scheduling-internal,policy/mixed-capability-per-function; reviewed=Codex; datetime=2026-07-28T20:17:44+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是保持模块准入与架构白名单同源，并由 Plan0006 按 RFC-0028 完成 `attributes.requires` 到单一 C ABI、Runtime、Generator、SDK 与 exact-set 的闭环；RFC-0023 的 `id_snowflake` 按 G1–G5 继续验证。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已同步 RFC-0028：不新增 `contextPolicy`，权限、Context 与 resource 继续分维度判定；非空 `requires` 时 Context 固定参数 index 0，未发布权限候选不保留 `_with_auth` 双符号或无 Context shim。实现状态以 Plan0006 为准，10 项 V1 迁移与 `ABI_GREEN` 仍 pending；本文不声明安全 GO 或 release-ready。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.6 | 2026-09-28 | 对齐 RFC-0028 Context 参数 index 0、保留名和 owner 无例外；实现、V1 迁移与 ABI_GREEN 仍待 Plan0006。
- 1.5 | 2026-09-28 | 移除对 superseded Plan0021 的 active 路由；Context ABI 统一回到 RFC-0028、SPEC-Runtime-PAL 与 Plan0006。
- 1.4 | 2026-09-28 | 同步 RFC-0028 canonical Context 单符号、首个非 owner auth 位置与未发布候选无兼容切换；实现与 ABI_GREEN 待 Plan0006 验收。
- 1.3 | 2026-09-09 | 同步 RFC-0023 accepted：将 `id_snowflake` 纳入 approved inventory，移出 RFC 候选，明确契约/错误/布局引用、显式 build Provider 声明与 typed resource sequence matrix 要求。
- 1.2 | 2026-07-28 | 修正审计问题：拆分批准模块与 RFC 候选，以 `attributes.requires` 为唯一权限真源，取消 `contextPolicy` 新字段与 resource 强绑 Context，并恢复 Provider 内部调度边界。
- 1.1 | 2026-07-28 | 补充事件循环与异步调度能力的 Runtime / PAL scheduler 定位。
- 1.0 | 2026-07-28 | 初版：定义 OFSL 模块清单、准入标准、context 标准与权限标准。
