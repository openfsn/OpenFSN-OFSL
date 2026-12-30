---
id: ofsl-rfc-0012-filesystem-mainline-gate
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: accepted
module: filesystem
version: "1.9"
datetime: "2026-08-09T12:48:03+08:00"
---

# title [filesystem 主线化准入门禁]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `decision` | 决策 |
| `alternatives` | 备选方案 |
| `consequences` | 影响评估 |
| `structuredRules` | 约束规则 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |
| `featureList` | 可追踪条目 |
| `acceptanceRecords` | 验收记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[META-Governance-Release](../architecture/META-Governance-Release.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本 RFC 用来消除 `filesystem` 权限边界决策与主线实现批准之间的歧义：`docs/filesystem/decision/0001-filesystem-uri-permission-boundary.md` 已 accepted，但它只批准 URI / scheme / grant 边界，不批准 `filesystem` 进入实现队列。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`filesystem` 当前仍是 v3 资源模型参考。现有 PlanV1 已定义 DSL-first、resource lifecycle、Provider、matrix 与包交付路线；DecisionV1 已接受受控 `FileSystemUri`、`appfile://` / `datafile://` / `osfile://`、严格 `osfile://` grant 和 `miniapp://` 非文件边界。权限公共链已完成 RFC-0001、错误码、Runtime Context ABI、Generator add-only 入口、SDK Context wrapper 与 `storage` 真实 permission matrix；这些证据只关闭通用权限前置，不替代本 RFC 的 owner accepted。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 架构维护者、`filesystem` 实施者、Runtime / PAL 维护者、Generator / SDK 模板维护者和 release 审查者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本 RFC 覆盖 `filesystem` 主线化准入条件、首批能力面、初始 SDK target、Runtime / PAL 权限依赖和验收门禁。它不定义具体 `.ofsl.ts` 方法体，不写 C++ Core，不创建生成产物，不批准白名单外能力，不替代 `storage`。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

核心结论：`filesystem` 已通过主线化准入；Plan 0022 已完成通用权限前置，Plan 0002 已创建为实现卡，可以按 Plan 0002 开始 DSL / IR / IDL / C API / SDK / Core 实现。

| 决策 | 论证 | 拒绝的替代方案 |
|---|---|---|
| 主线化通过 RFC accepted | owner/core maintainer 已明确接受 RFC-0012，代码实现仍必须受 Plan 0002 分阶段验收 | 把既有 URI decision 当作实现批准 |
| 首批能力只覆盖文件基础能力 | open/read/write/close/stat/list/remove/copy/rename/move 足以验证资源模型 | 一次性暴露完整 `std::filesystem` |
| 公开路径只使用受控 `FileSystemUri` | 已接受的 URI decision 能同时保留 C API 简洁性和权限边界 | 暴露 `file://`、盘符、UNC 或宿主绝对路径 |
| Runtime / PAL 权限链为前置依赖 | `attributes.requires` 非空时必须由 C API glue 检查 `ofsn_context_t` | 在 SDK 或 Core 事后补权限 |
| 初始 target 只建议 `ts` / `node` / `cpp_sdk` | 三个 target 足以覆盖 WASM、Native 和 C++ 生命周期证据 | 机械复制 `crypto` 六 target |
| matrix 必须含权限负例 | 文件能力风险集中在 deny、过期 grant、错误 scheme 和跨 scheme move | 只跑成功路径 smoke |

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| RFC-first 主线化候选 | 是 | 治理边界清晰，能复用已接受 URI decision | 需要等待审批和 Runtime / PAL 闭合 | 与 v3 reference-only 状态一致 |
| 直接实现 `filesystem` | 否 | 速度快 | 绕过 RFC、权限错误码和 context gate | 违反项目 RFC-first 约束 |
| 把 `filesystem` 合并进 `storage` | 否 | 可少一个模块 | 生命周期、权限和语义不同 | 会混淆模块边界 |
| 只保留文档，不进入主线候选 | 否 | 风险最低 | 无法推进用户已确认的文件系统模块方向 | 当前需要明确下一步准入门禁 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- `filesystem` 维护者获得明确准入清单，可观察结果是实现前必须先看到 accepted RFC、context 权限链和测试向量。
- Runtime / PAL 维护者获得文件能力的权限压力测试入口，可观察结果是 `osfile://` grant、scheme scope 和 API scope 三层检查有统一验收。
- release 审查者能区分方案完成、RFC accepted、代码实现和 release-ready，避免把文档接受误报为交付完成。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- `filesystem` 会增加 Runtime / PAL、Generator、SDK 和 matrix 的跨层改动面。
- 若把 `storage` permission matrix 通过误当成 `filesystem` 放行证据，含非空 `requires` 的文件 API 会绕过模块级 RFC 与文件专属负例审查。
- URI canonicalization、symlink 和跨 scheme move 若测试不足，可能形成权限绕过或数据一致性风险。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- 主代理只在 RFC accepted 后激活 Plan 0002 实现计划，并把 DSL、Generator、Runtime / PAL、SDK、matrix 分阶段验收。
- Runtime / SDK 负责人已按 Plan 0021/0022 完成公共错误码、Context ABI、generated wrapper 与 `storage` allow/deny matrix；`filesystem` 仍需 owner acceptance 与文件专属向量。
- 测试负责人把 deny、expired grant、wrong scheme、`miniapp://` fail-closed、path traversal、symlink、cross-scheme move 非原子等负例列为 tier-1。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/filesystem-mainline-accepted-first: `filesystem` 主线实现 MUST 等本 RFC status 升级为 accepted 后才能开始; bind=feature/mainline-rfc
- policy/uri-decision-input-only: 既有 URI permission decision 只能作为规范输入，MUST NOT 被当作实现或 release-ready 证据; bind=feature/uri-boundary-input
- policy/runtime-context-before-release: 任一含非空 `attributes.requires` 的 `filesystem` API 发布前 MUST 闭合 `ofsn_context_t` 和 `OFSN_ERR_PERMISSION_DENIED` 运行时链路; bind=feature/runtime-permission-dependency
- policy/no-filesystem-storage-substitution: `filesystem` MUST NOT 替代 `storage` v2 加密 KV 或承担 ORM / cache / 业务数据模型; bind=feature/module-scope
- policy/controlled-uri-only: 公开路径 MUST 使用受控 `FileSystemUri`，`file://`、盘符、UNC、宿主绝对路径和 `miniapp://` MUST fail-closed; bind=feature/uri-boundary-input,feature/negative-vectors
- policy/permission-negative-tier1: tier-1 matrix MUST 覆盖 deny、expired grant、wrong scheme、missing context、cross-scheme move 和 resource lifecycle 负例; bind=feature/negative-vectors
- policy/initial-targets-limited: 初始 target SHOULD 限定 `ts` / `node` / `cpp_sdk`，新增 target MUST add-only 并补 Generator / matrix / package 证据; bind=feature/initial-targets

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted；owner/core maintainer 已明确接受 RFC-0012，Plan 0002/0003/0004 的 accepted scope 均已闭合。该状态证明本 RFC 的主线化准入与 filesystem 模块级 release gate 已完成，不等同正式 npm 发布、跨仓消费或新增 API 交付。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持 RFC-0012 的主线化边界与 Plan 0021 权限运行时、Plan 0004 release / consumer 证据同源；symlink API、permission bits、目录递归或跨仓消费仍须另建计划或 RFC。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成：URI/permission decision、RFC-0001、错误码、Runtime Context ABI、Generator add-only 入口、SDK Context wrapper、`storage` runtime matrix，以及 filesystem 的 DSL / Core / SDK、opaque resource ABI、grant / Provider 生命周期、WASM/Node/C++ 115/115 matrix、coverage/sanitizer、自足 offline consumer、Node native delivery、full CI 23/23、AIAudit 与模块级 release gate。Plan 0004 的报告为 14/14 gates passed、0 blocking，并绑定执行 commit `c83878c89355e4cd80a4346fdbd1747e5a0d5a88`；不宣称正式 npm 发布、跨仓消费、symlink API、permission bits 或目录递归。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.9 | 2026-08-09 | 同步 Plan 0002/0003/0004 accepted scope 与 Plan 0021 当前证据：115/115 matrix、coverage/sanitizer、offline consumer、Node native delivery、full CI、AIAudit 和 14/14 module-scoped release gate 已闭合；保留正式 npm 发布、跨仓消费与额外 API 边界。
- 1.8 | 2026-08-01 | 根据当时独立复核明确 RFC accepted 只授权实现启动，不代表 Plan 0002/0004 完成或 release-ready；该状态已由后续 Plan 0004 当前证据取代。
- 1.7 | 2026-07-29 | 同步 Plan 0004 release-ready 前置闭合，仍不宣称 npm 发布或 push。
- 1.6 | 2026-07-29 | 同步 Plan 0002 首批实现闭环完成，仍不宣称 release-ready。
- 1.5 | 2026-07-29 | owner/core maintainer 接受 RFC-0012，允许按 Plan 0002 启动实现。
- 1.4 | 2026-07-29 | 同步 Plan 0002 已创建但 gated，RFC accepted 前不得激活代码实现。
- 1.3 | 2026-07-29 | 记录 filesystem 准入负例向量预检，仍保持 RFC-0012 draft 阻塞。
- 1.2 | 2026-07-29 | 校准 Plan 0022 已完成：通用权限前置闭合，但 RFC-0012 仍未 owner accepted。
- 1.1 | 2026-07-28 | 校准权限前置：RFC-0001/Runtime/Generator 主链已完成，剩余 SDK wrapper 与 storage matrix 由 Plan 0022 承接。
- 1.0 | 2026-07-28 | 初版：补齐 `filesystem` 主线化准入 RFC 草案，区分 URI decision accepted 与模块实现未批准。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/mainline-rfc: done: `filesystem` 主线化 RFC 已由 owner/core maintainer accepted，允许按 Plan 0002 启动实现; type=doc; files=docs/rfc/RFC-0012-filesystem-mainline-gate.md; tests=docs/rfc/RFC-0012-filesystem-mainline-gate.md
- feature/uri-boundary-input: done: URI / scheme / grant / `miniapp://` 非文件边界已由 DecisionV1 接受，仅作为规范输入; type=doc; files=docs/filesystem/decision/0001-filesystem-uri-permission-boundary.md; tests=docs/filesystem/decision/0001-filesystem-uri-permission-boundary.md
- feature/runtime-permission-dependency: done: Plan 0021/0022 已闭合 filesystem 运行时前置；模块级 release 另由 Plan 0004 记录; type=code; files=docs/_tooling/plan/0021-zero-trust-permission-runtime-closure-plan.md,docs/_tooling/plan/0022-permission-sdk-storage-runtime-closure-plan.md,cpp/runtime/ofsn_context.h,ofsl/registry/errors.json; tests=tests/framework/CheckOFSNContext.mjs,tests/modules/storage/check-matrix.mjs
- feature/module-scope: done: `filesystem` 不替代 `storage`、不做 ORM/cache/业务数据模型的边界已固定; type=doc; files=docs/filesystem/plan/0001-filesystem-overview.md; tests=docs/filesystem/plan/0001-filesystem-overview.md
- feature/initial-targets: done: 初始 `ts` / `node` / `cpp_sdk` target 已写入 registry 并生成; type=config; files=ofsl/registry/modules.json; tests=scripts/quality/check-sdk-target-registry.mjs
- feature/negative-vectors: done: 权限、scheme、grant、move 与 opaque resource lifecycle 负例已通过 WASM/Node/C++ 115/115 matrix；symlink API、permission bits 与目录递归仍不在 scope; type=config; files=tests/modules/filesystem/vectors/preconditions.json,tests/modules/filesystem/vectors/permission.json,tests/modules/filesystem/vectors/path-model.json,tests/modules/filesystem/vectors/resource-lifecycle.json,tests/modules/filesystem/check-matrix.mjs; tests=tests/modules/filesystem/check-matrix.mjs
- feature/release-consumer-closure: done: Plan 0004 scope 已闭合 14/14 gate；不含正式 npm 发布或跨仓消费; type=doc; files=docs/filesystem/plan/0004-filesystem-release-consumer-closure-plan.md; tests=scripts/release/release-gate.mjs

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

### currentEvidence [本轮实现证据]

- test/filesystem-plan-0004-release-closure: pass: Plan 0004 的当前受管证据记录真实 opaque resource ABI、grant / Provider 生命周期、WASM/Node/C++ 115/115 matrix、coverage/sanitizer、offline consumer、Node native delivery、full CI 23/23 与 AIAudit；release gate 报告为 14/14 passed、0 blocking，并绑定执行 commit `c83878c89355e4cd80a4346fdbd1747e5a0d5a88`。该记录不等同正式 npm 发布或跨仓消费; covers=policy/runtime-context-before-release,policy/permission-negative-tier1,policy/controlled-uri-only,policy/initial-targets-limited; tests=tests/modules/filesystem/check-matrix.mjs,scripts/release/release-gate.mjs,tests/sdk/runFilesystemOfflineReleaseSmoke.mjs,tests/build/check-node-native-delivery.mjs; reviewed=codex; datetime=2026-08-02T18:24:33+08:00
- test/filesystem-plan-0002-closure: pass: Plan 0002 的 DSL / Generator / Core / SDK 实现已纳入 Plan 0004 当前端到端验收，真实 resource ABI 与 release / consumer 链路均已闭合；本记录不外推为正式 npm 发布、跨仓消费或范围外 API 完成; covers=policy/runtime-context-before-release,policy/permission-negative-tier1,policy/controlled-uri-only,policy/initial-targets-limited; tests=tests/modules/filesystem/check-matrix.mjs,tests/filesystem/resource-abi/checkResourceContract.mjs,scripts/release/release-gate.mjs; reviewed=codex; datetime=2026-08-02T18:24:33+08:00
- test/rfc-0012-owner-accepted: pass: owner/core maintainer 已明确接受 RFC-0012，将 `filesystem` 主线化准入状态升级为 accepted，并授权按 Plan 0002 开始实现; covers=policy/filesystem-mainline-accepted-first,policy/runtime-context-before-release,policy/permission-negative-tier1; tests=docs/rfc/RFC-0012-filesystem-mainline-gate.md,docs/filesystem/plan/0002-filesystem-implementation-closure-plan.md; reviewed=owner; datetime=2026-07-29T11:30:00+08:00

### preconditionEvidence [前置负例证据]

- test/filesystem-precondition-vectors: pass: `node --test tests/modules/filesystem/check-preconditions-red.mjs` 通过，证明 RFC accepted 前的负例向量已覆盖 deny、expired grant、wrong scheme、missing context、cross-scheme move 和 resource lifecycle，且未创建 filesystem 实现文件; covers=policy/permission-negative-tier1,policy/controlled-uri-only,policy/filesystem-mainline-accepted-first; tests=tests/modules/filesystem/check-preconditions-red.mjs; reviewed=codex; datetime=2026-07-29T10:20:00+08:00
- test/filesystem-negative-red: fail: `node tests/modules/filesystem/check-negative-red.mjs` 与 `node tests/modules/filesystem/check-matrix.mjs --suite=permission` 均因缺少真实 filesystem DSL/IDL/C API/Core/产物失败；这是 RFC accepted 前的预期 RED，不得通过 test-only IDL 或 mock adapter 绕过; covers=policy/permission-negative-tier1,policy/filesystem-mainline-accepted-first; tests=tests/modules/filesystem/check-negative-red.mjs,tests/modules/filesystem/check-matrix.mjs; reviewed=codex; datetime=2026-07-29T10:20:00+08:00
- test/rfc-0012-owner-acceptance-pending: pass: 历史阻塞已由 2026-07-29T11:30:00+08:00 owner acceptance 解除; covers=policy/filesystem-mainline-accepted-first; reviewed=codex; datetime=2026-07-29T00:24:08+08:00

### previousEvidence [前序证据]

- test/plan-0022-permission-prerequisite-closed: pass: Plan 0022 已通过 focused wrapper、runtime、`storage` permission matrix 与 `ci:tooling` 证据，通用权限前置已闭合；本记录不放行 `filesystem` 实现; covers=policy/runtime-context-before-release,policy/filesystem-mainline-accepted-first; tests=tests/framework/CheckOFSNContext.mjs,tests/modules/storage/check-matrix.mjs; reviewed=Codex; datetime=2026-07-28T21:20:19+08:00
- test/permission-prerequisite-prior-partial: pending: 公共错误码、Runtime Context ABI 与 Generator add-only 入口已完成；当时 Plan 0022 的 SDK wrapper 与 storage runtime matrix 未完成，仍不放行 filesystem; covers=policy/runtime-context-before-release,policy/filesystem-mainline-accepted-first; reviewed=Codex; datetime=2026-07-28T20:17:44+08:00

### historicalEvidence [历史记录]

- test/rfc-0012-inputs-confirmed: pass: 本 RFC 已正确引用既有 URI permission decision 和 `filesystem` plan 作为规范输入，并明确不替代 `storage` 或批准实现; covers=policy/uri-decision-input-only,policy/no-filesystem-storage-substitution; reviewed=Codex; datetime=2026-07-28T00:00:00+08:00
- test/rfc-0012-draft-created: pass: 本 RFC 草案已创建并登记为主线化准入候选，后续已由 owner/core maintainer accepted；release gate 仍需独立验收; covers=policy/filesystem-mainline-accepted-first,policy/uri-decision-input-only,policy/runtime-context-before-release; reviewed=Codex; datetime=2026-07-28T00:00:00+08:00
