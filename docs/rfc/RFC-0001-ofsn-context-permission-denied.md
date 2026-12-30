---
id: ofsl-rfc-rfc-0001-ofsn-context-permission-denied
type: doc.decision
protocol: aiep@1.0
template: DecisionV1
status: accepted
module: docs
version: "1.3"
datetime: "2026-07-28T13:00:00+08:00"
---
# title [RFC-0001 为 ofsn_context_t 新增 OFSN_ERR_PERMISSION_DENIED]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

本 RFC 接受新增全局运行时错误码 `OFSN_ERR_PERMISSION_DENIED = -9`，让 `ofsn_context_t` 权限拒绝在所有 context-enabled 模块、SDK 与审计报告中具备一致、可稳定判断的语义。本 RFC 已进入 accepted 状态，允许按 registry 单一事实源落地错误码与 runtime status 映射。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级治理文档 |
| `overview` | 目的、背景、读者和范围 |
| `decision` | 给出新增全局错误码并由 registry 驱动的核心结论 |
| `alternatives` | 比较各候选错误码建模方案及采纳结论 |
| `consequences` | 评估落地后的正面影响、负面风险与缓解措施 |
| `structuredRules` | 列出本决策产生的可执行硬约束 policy |
| `currentStatus` | 说明本决策当前处于 accepted 阶段 |
| `versionHistory` | 记录版本变化 |
| `featureList` | 列出受本决策约束的可追踪功能条目 |
| `acceptanceRecords` | 记录本草案当前的验收结论 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[META-Governance-Release](../architecture/META-Governance-Release.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本 RFC 记录 `ofsn_context_t` 权限拒绝需要全局运行时错误码的 accepted 决策，避免 `storage`、`filesystem` 等 context-enabled 模块用不一致错误语义表达同一类权限失败。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`SPEC-Runtime-PAL` 定义 `ofsn_context_t` 作为 OFSL Zero Trust 运行时的权限载体。当前运行时已有 `OFSN_ERR_INVALID_ARG`、`OFSN_ERR_NOT_SUPPORTED` 与 `OFSN_ERR_NOT_INITIALIZED` 等错误码，但没有专门表达"权限不足"的全局状态。已知限制是：权限拒绝若复用上述既有错误码或退化为各模块本地错误码，SDK 和审计报告将无法稳定、一致地判断一次失败是否由权限拒绝引起。

本文档由 OFSL 历史 Markdown 升级而来：先前以 `UniversalV1` 外壳承载，本轮重新归槽到 `DecisionV1` 强模板，仅重组既有正文，不新增决策、不替代 `docs/architecture/OFSL-Architecture.md`、`OFSL-Core.md` 或相关 `SPEC-*` / `META-*` 的语义判断。目标读者是 OFSL 维护者、AI 协作代理和审查者；需要字段级或架构级判断时仍应回到原架构 SSOT 与任务相关 SPEC。

### triggerEvent [触发因素]
> 要求：明确触发本决策的具体事件、需求、风险或变更请求。写清触发时间或阶段，以及如果不决策会产生的直接问题。

触发本决策的是 OFSL 触发项评估中 `global_error_code` 命中：需要申请并保留 `OFSN_ERR_PERMISSION_DENIED = -9` 这一全局运行时错误码。其余触发项均未命中。

| 触发项 | 是否命中 | 说明 |
|---|---|---|
| `new_module` | 否 | 不新增业务模块 |
| `module_dependency` | 否 | 不新增模块依赖边 |
| `cross_module_resource` | 否 | 不允许跨模块 resource |
| `coverage_threshold` | 否 | 不调整测试覆盖率 |
| `idl_schema_major` | 否 | 不新增 IDL 字段 |
| `abi_breaking` | 否 | 新增 runtime 全局错误码，不改既有函数签名 |
| `global_error_code` | 是 | 申请 `OFSN_ERR_PERMISSION_DENIED = -9` |

若不决策，各 context-enabled 模块只能各自处理权限拒绝，导致同一类失败在不同模块间语义分裂，SDK 与 audit report 无法一致识别。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL Runtime / PAL 维护者、Generator / SDK 模板维护者、模块实现者、release 审查者和 AI 协作代理。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本 RFC 覆盖 `OFSN_ERR_PERMISSION_DENIED = -9` 的全局错误码申请、registry 单一事实源和 release gate 前置条件。它不批准 `ofsn_context_t` 代码实现，不改既有函数签名，不替代 `SPEC-Runtime-PAL.md` 的字段级规范。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

核心结论：新增全局运行时错误码 `OFSN_ERR_PERMISSION_DENIED = -9`，并由 `ofsl/registry/errors.json` 作为单一事实源驱动 `ofsn_status_name()` / `ofsn_status_message()` 映射。

适用范围覆盖所有 context-enabled 模块：当 `ofsn_context_has_permission` 走 denied 路径时统一返回该状态；Generator 与各语言 SDK 将其映射为统一的 `OFSLError.name`。本决策不改既有函数签名（add-only，新增全局宏与映射项），不引入模块本地权限错误码，也不在各 SDK 手写映射。

选择该方案的主要理由：权限拒绝是全局运行时状态，所有 context-enabled 模块都需要一致错误语义；由 registry 驱动可让 Runtime、Generator、SDK 与 audit report 使用同一错误码事实源，避免跨语言映射漂移。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 新增全局 `OFSN_ERR_PERMISSION_DENIED = -9` 并由 registry 驱动映射 | 是 | 权限拒绝语义全局一致；Runtime/Generator/SDK/audit 共用同一事实源 | 需要新增全局宏并更新 ABI 版本与 registry | 权限拒绝是全局运行时状态，必须跨所有 context-enabled 模块一致 |
| 使用模块本地错误码表达权限拒绝 | 否 | 改动局部、不触全局错误码空间 | 不同模块同一权限失败语义分裂，SDK 与 audit 无法一致判断 | 语义分裂违背 Zero Trust 一致性目标，拒绝 |
| 复用既有 `OFSN_ERR_INVALID_ARG` 等错误码 | 否 | 无需新增错误码 | 无法区分权限拒绝与参数错误等其它失败原因 | 权限不足需可稳定判断，复用会丢失语义，拒绝 |
| 在各语言 SDK 手写错误码到名称的映射 | 否 | 不依赖 registry 改造 | 多份手写映射极易漂移、难以审计 | 缺乏单一事实源，违背可审计目标，拒绝 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- 所有 context-enabled 模块（storage、network 等）的权限拒绝路径获得统一状态，受益对象是 Runtime / PAL 维护者，可观察结果是 `ofsn_context_has_permission` denied 路径返回值一致。
- TS / C++ / Node / PHP 等 SDK 使用者获得统一的 `OFSLError.name`，可观察结果是跨语言 snapshot 一致，降低误判权限失败的概率。
- 审计与 release 流程获得稳定可判断的错误码事实源（`ofsl/registry/errors.json`），可观察结果是 audit report 能据此识别权限拒绝。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- 风险 R1（ABI 版本）：新增全局错误码会改变运行时错误码空间，影响 release 流程；发布前若漏更新 `OFSN_ABI_VERSION`，下游消费方会出现版本不一致。
- 风险 R2（registry 同步）：若 `ofsl/registry/errors.json` 未把该项从 `reserved` 移入 `global`，`ofsn_status_name()` 与 SDK 映射将与代码不一致，影响 Generator / SDK 与审计流程。
- 风险 R3（接受状态误用）：本 RFC accepted 只批准全局权限拒绝错误码与 registry / status 单一事实源，不代表 `filesystem` 主线实现批准，也不代表所有 SDK / native / release gate 已验收完成。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- 对 R1：由 Release 负责人在发布前更新 `OFSN_ABI_VERSION`；判定标准是 release gate 校验 ABI 版本已随新错误码递增。
- 对 R2：由 Runtime 维护者在 `ofsl/registry/errors.json` 将该项从 `reserved` 移入 `global`；判定标准是 `ofsn_status_name()` 返回 `OFSN_ERR_PERMISSION_DENIED` 且各 SDK `OFSLError` snapshot 一致。
- 对 R3：release gate 仍必须分别检查实现证据、SDK snapshot、native/WASM 构建与 RFC-0012 等模块级准入状态；判定标准是 accepted RFC 只作为错误码落地前置，不被用作 filesystem 或 release-ready 的替代证据。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/global-error-code-value: `OFSN_ERR_PERMISSION_DENIED` 必须固定为全局值 -9，且在 `ofsn_status.h` 中以全局宏定义而非模块本地错误码; bind=feature/permission-denied-status
- policy/registry-single-source: `ofsn_status_name()` 与各 SDK 的 `OFSLError.name` 映射必须由 `ofsl/registry/errors.json` 驱动，不得在 SDK 手写错误码到名称的映射; bind=feature/errors-registry
- policy/add-only-abi: 本错误码为 add-only 新增，不得修改既有函数签名，发布前必须更新 `OFSN_ABI_VERSION`; bind=feature/permission-denied-status
- policy/release-gate-on-accepted: 依赖 `OFSN_ERR_PERMISSION_DENIED` 的模块仅在本 RFC 为 Accepted 且实现 / SDK / native 证据闭合后方可发布，Accepted 状态不得替代实现验收; bind=feature/permission-denied-status

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted；用户在确认权限不作为独立模块、错误码使用 registry 单一事实源且 C API context 参数属于受管 ABI 变化后，明确回复“可以，继续”。该回复作为本地受管批准记录，用于解除 `OFSN_ERR_PERMISSION_DENIED=-9` 从 reserved 晋升 global 的治理阻塞。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

落地 `OFSN_ERR_PERMISSION_DENIED` 的全局错误码、registry 单一事实源和 runtime status 映射，并继续要求 SDK、native、Generator 与 release gate 使用真实验证证据闭合。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

本轮复核确认：`OFSN_ERR_PERMISSION_DENIED` 已获得 accepted 批准，可从 `ofsl/registry/errors.json.reserved` 晋升到 `global` 并同步 `cpp/runtime/ofsn_status.h` 与 `ofsn_status_name/message`。该状态只解除错误码治理阻塞；含非空 `attributes.requires` 的模块仍必须补齐 Generator、SDK、native 与负例测试证据后才能宣称权限运行时链实现完成。`filesystem` 仍受 RFC-0012 约束，不能据此进入主线代码实现。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-07-28 | 用户确认继续后将 RFC-0001 升级为 accepted，批准 `OFSN_ERR_PERMISSION_DENIED=-9` 从 reserved 晋升 global 并落地 runtime status 映射；仍不批准 filesystem 实现或 release-ready 声明。
- 1.2 | 2026-07-28 | 明确本 RFC 是 `storage` 非空 requires 与 `filesystem` 主线化的公共权限运行时阻塞项，未 accepted / 未实现前不得发布依赖该错误码的模块。
- 1.1 | 2026-06-04 | 从 `UniversalV1` 外壳升级为 `DecisionV1` 强模板，归槽决策/备选/影响并补齐 policy 约束，保持 Draft 语义。
- 1.0 | 2026-06-03 | 迁移为 AIAudit `UniversalV1` 可审计文档外壳，保留原正文语义。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/permission-denied-status: partial: 在运行时新增全局错误码 `OFSN_ERR_PERMISSION_DENIED = -9` 及 `ofsn_status_name/message` 映射，并在 denied 路径返回该状态; type=code; files=cpp/runtime/ofsn_status.h,cpp/runtime/ofsn_runtime.cpp,cpp/runtime/ofsn_context.h; tests=tests/framework/CheckOFSNPermissionDeniedStatus.mjs,npm run build:native
- feature/errors-registry: partial: 在 `ofsl/registry/errors.json` 将该错误码从 reserved 移入 global，作为驱动 SDK 与 audit 的单一事实源; type=config; files=ofsl/registry/errors.json,scripts/quality/check-error-registry.mjs; tests=npm run check:error-registry
- feature/context-enabled-module-gate: partial: `storage` 已启用且 IDL 含非空 `requires`，本 RFC accepted 后解除错误码治理阻塞；模块发布仍待 SDK/native/负例证据闭合，`filesystem` 仍不得在 RFC-0012 draft 时实现; type=doc; files=docs/rfc/RFC-0001-ofsn-context-permission-denied.md,docs/architecture/SPEC-Runtime-PAL.md; tests=docs/development/modules/storage/index.md,docs/rfc/RFC-0012-filesystem-mainline-gate.md

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc-0001-owner-accepted: pass: 用户在确认权限不是独立模块、registry 仍为单一事实源且 C API context 参数属于受管 ABI 变化后回复“可以，继续”，本记录作为 RFC-0001 accepted 的本地受管批准证据；该批准不覆盖 filesystem RFC-0012，也不等于 release-ready; covers=policy/global-error-code-value,policy/registry-single-source,policy/add-only-abi,policy/release-gate-on-accepted; reviewed=owner; datetime=2026-07-28T13:00:00+08:00
- test/context-enabled-module-blocker: pending: live registry 显示 `storage` 已启用且 IDL 含非空 `requires`，错误码治理阻塞已解除但 SDK/native/负例链仍待闭合；该记录不声明 release-ready; covers=policy/release-gate-on-accepted; reviewed=Codex; datetime=2026-07-28T00:00:00+08:00
- test/rfc-0001-draft-pending: pass: 本 RFC 已由用户受管批准升级为 accepted，允许 registry 移入 global 和 runtime status 映射；实现验收仍由 focused tests、native build 与 audit 另证; covers=policy/global-error-code-value,policy/registry-single-source,policy/add-only-abi,policy/release-gate-on-accepted; reviewed=OFSL Architecture; datetime=2026-06-04T00:00:00+08:00
