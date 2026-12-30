---
id: ofsl-permission-sdk-storage-runtime-closure-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: superseded
module: _tooling
version: "1.6"
datetime: "2026-09-28T08:28:24+08:00"
---

# title [权限 SDK 绑定与 storage 运行时验收计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围 |
| `implementationPlan` | 实施方案 |
| `timeline` | 里程碑 |
| `risks` | 风险 |
| `structuredRules` | 约束规则 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan 0021](./0021-zero-trust-permission-runtime-closure-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

承接 Plan 0021 剩余工作，闭合生成 SDK 的可用 Context wrapper、storage allow/deny 真实运行时 matrix 与治理门禁；不实现 filesystem。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Plan 0021 已完成 `OFSN_ERR_PERMISSION_DENIED=-9`、`ofsn_context_t` Runtime ABI、Generator `_with_auth` add-only 入口和 C++ SDK allowed proof；当前缺口不是重新设计 Context，而是让 registry 已启用 SDK target 获得可用 wrapper，并用真实 `storage` matrix 证明 allow、deny、missing context、unknown scope 和 handle 检查顺序。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 Generator / SDK 模板维护者、Runtime 维护者、`storage` 实施者、测试与验收人员。读者应按本卡完成权限闭环，不把 `filesystem` 或共享 scheduler 混入同一批次。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本计划只承接 Plan 0021 尚未完成的 SDK Context wrapper、`storage` 真实运行时权限 matrix 和对应治理门禁。它不新增 `contextPolicy`，不改变 `attributes.requires` 语义，不修改既有 C ABI 符号，不实现 `filesystem`，不新增 Runtime/PAL scheduler 公共面。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 范围 | 允许修改 | 目标 |
|---|---|---|
| SDK 生成 | `generator/templates/**`、`scripts/generator/lib/**` | 由 Generator 产出 Context create/bind/destroy 与 allowed 调用路径 |
| WASM Runtime | `packages/ofsl-runtime/**` | 为 TS/WASM 提供实例内 `OfslContext`，禁止跨实例裸指针 |
| storage 样板 | `cpp/core/storage/**`、`tests/modules/storage/**` | 建立真实 allow/deny/missing/unknown/handle-order matrix |
| 生成回归 | `tests/generator/CheckStoragePermissionGenerator.mjs` | 锁定 storage 已启用 `ts` / `cpp_sdk` / `node` target 的 Context 路径 |
| 公共 Runtime | `cpp/runtime/ofsn_context.*` | 仅允许 focused 测试发现的兼容修复，不重新设计 ABI |
| 文档与门禁 | Plan 0021、本文、必要开发索引 | 记录真实 RED/GREEN、focused、matrix 和审计证据 |

禁止修改 `filesystem` DSL/Core/registry；禁止手改 IR、IDL、`dist/**` 或各语言生成产物。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### phase0 [Phase0 - 基线与 RED]

- [x] 核对 `modules.json` 实际启用 target；首个真实样板固定为 `storage` 的 `ts` / `cpp_sdk` / `node`，不得把未启用 target 当成交付完成。
- [x] 先扩 `CheckStoragePermissionGenerator.mjs`，使缺失调用方 Context wrapper、跨实例指针或 legacy 非 deny 行为稳定 RED。
- [x] 先扩 `tests/modules/storage/**`，覆盖 allow、deny、missing context、unknown scope、无效 JSON、handle 先于权限检查和销毁后调用。

### phase1 [Phase1 - Generator 与 SDK wrapper]

- [x] 由模板生成 Context create / bind / destroy；SDK 只持有 borrow 或受管 wrapper，不自行解释权限 scope。
- [x] TS/WASM Context 必须在所属 WASM 实例创建和销毁；Node Native addon 必须提供显式生命周期；C++ SDK 保持既有 allowed 路径。
- [x] legacy 无 Context 入口继续 default-deny；不得把旧入口静默升级为 allow，也不得修改既有 C ABI 签名。

### phase2 [Phase2 - storage 真实运行时 matrix]

- [x] 使用同一 permissions JSON 和 storage 向量跑 C++ Native、Node Native、TS/WASM 已启用路径。
- [x] 断言三条路径的 allowed/denied、错误码、错误名、消息和 Core 未调用行为一致。
- [x] 运行 focused Generator/Runtime/storage tests；随后运行 `ci:tooling`，只有影响 Native/WASM 全局交付面时才运行 full `ci`。

### phase3 [Phase3 - 受管收口]

- [x] 更新 Plan 0021/0022 feature 与 acceptance，仅把有真实命令证据的条目标为 done/pass。
- [x] 运行 focused 文档诊断、AIAudit、diff/secret 检查和精确 staging；本卡完成不放行 `filesystem`。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| M0 | RED 基线 | 实施批次 1 | Generator 与 storage 失败测试 |
| M1 | SDK Context wrapper | 实施批次 1 | TS/C++/Node 生成路径与生命周期 |
| M2 | storage matrix | 实施批次 2 | Native/WASM/Node allow/deny 证据 |
| M3 | 权限闭环收口 | 实施批次 2 | Plan 状态、focused/CI/audit 证据 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| 新 wrapper 改变现有 SDK 调用面 | 形成不受管 breaking change | 保留原入口；新 Context 构造/绑定 add-only，旧无 Context 路径保持 deny |
| Context 裸指针跨 WASM 实例 | 越过 multi-wasm 隔离 | 由实例内 Runtime wrapper 创建；加入跨实例负例 |
| SDK 自行推断权限 | 形成第二权限真源 | `attributes.requires` 唯一；SDK 只绑定并转发 Context |
| 只验证生成文本 | 无法证明真实 allow 路径 | storage 必须运行 Native/WASM/Node matrix |
| 顺手开发 filesystem | 绕过 RFC-0012 | 本卡 scope 明确禁止；只在权限闭环后单独决策 |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/requires-single-source: `attributes.requires` MUST 是唯一权限声明源，Compiler/Generator/SDK MUST NOT 引入 `contextPolicy` 或按方法名推断权限; bind=feature/generated-context-wrapper,feature/storage-runtime-matrix
- policy/permission-abi-add-only: 既有 C ABI MUST 保持不变，allowed 路径 MUST 使用 Plan 0021 已批准的 `_with_auth` add-only 入口，legacy 无 Context 入口 MUST default-deny; bind=feature/generated-context-wrapper
- policy/context-lifecycle-owned: SDK wrapper MUST 显式管理 Context 生命周期，WASM pointer MUST NOT 跨实例，C++ Core MUST NOT 保存或解析 Context; bind=feature/generated-context-wrapper,feature/storage-runtime-matrix
- policy/registry-targets-only: 验收 MUST 以 live `modules.json` 启用 target 为准，不得用未启用 target 或生成文本替代真实交付证据; bind=feature/generated-context-wrapper,feature/storage-runtime-matrix
- policy/storage-first-runtime-proof: `storage` MUST 覆盖 allow、deny、missing context、unknown scope、无效 JSON、handle 顺序和销毁后调用，并在已启用路径保持错误一致; bind=feature/storage-runtime-matrix
- policy/red-before-green: 每项行为实现前 MUST 有能在旧行为上失败的 focused RED，GREEN 后才运行组合门禁; bind=feature/generated-context-wrapper,feature/storage-runtime-matrix
- policy/filesystem-out-of-scope: 本卡 MUST NOT 修改 filesystem DSL、registry、Core 或 SDK；filesystem 后续实现 MUST 由 Plan 0002 独立验收; bind=feature/permission-closure-gate

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/generated-context-wrapper: done: 为 live registry 已启用 `storage` 路径生成可用 Context create/bind/destroy 与 allowed 调用入口，并保持 legacy default-deny 和 add-only ABI; type=code; files=generator/templates,scripts/generator/lib,packages/ofsl-runtime,dist; tests=tests/generator/CheckStoragePermissionGenerator.mjs,tests/runtime/check-ofsl-runtime.mjs
- feature/storage-runtime-matrix: done: 用真实 storage Core/Runtime 在 TS/WASM、C++ Native、Node Native 验证权限与生命周期负例一致; type=code; files=tests/modules/storage,tests/framework,tests/storage/native/cpp_main.cpp,ofsl/registry/modules.json; tests=tests/modules/storage/check-matrix.mjs,tests/modules/storage/check-permission-red.mjs
- feature/permission-closure-gate: done: 记录 RED/GREEN、focused、ci:tooling 与 storage permission matrix 证据，并保持 filesystem 阻塞边界; type=doc; files=docs/_tooling/plan/0021-zero-trust-permission-runtime-closure-plan.md,docs/_tooling/plan/0022-permission-sdk-storage-runtime-closure-plan.md; tests=tests/generator/CheckStoragePermissionGenerator.mjs,tests/runtime/check-ofsl-runtime.mjs,tests/modules/storage/check-matrix.mjs,tests/modules/storage/check-permission-red.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/permission-closure-current-checkout: pass: 当前 checkout 的 Generator focused 12/12、Runtime focused 31/31 与 storage WASM/Node Native/C++ matrix 36/36 均通过；本卡仅关闭权限 SDK/storage 功能证据，不放行 filesystem，也不声明 release-ready; covers=policy/requires-single-source,policy/permission-abi-add-only,policy/context-lifecycle-owned,policy/registry-targets-only,policy/storage-first-runtime-proof,policy/red-before-green,policy/filesystem-out-of-scope; tests=tests/generator/CheckStoragePermissionGenerator.mjs,tests/runtime/check-ofsl-runtime.mjs,tests/modules/storage/check-matrix.mjs,tests/modules/storage/check-permission-red.mjs; reviewed=codex; datetime=2026-08-02T16:52:10+08:00
- test/permission-closure-implementation: pass: focused Generator、runtime、storage permission 三 lane 与 `ci:tooling` 均通过；证明 SDK Context wrapper 与 storage 真实权限 matrix 已闭合，filesystem 仍未放行; covers=policy/requires-single-source,policy/permission-abi-add-only,policy/context-lifecycle-owned,policy/registry-targets-only,policy/storage-first-runtime-proof,policy/red-before-green,policy/filesystem-out-of-scope; tests=tests/generator/CheckStoragePermissionGenerator.mjs,tests/runtime/check-ofsl-runtime.mjs,tests/modules/storage/check-matrix.mjs,tests/modules/storage/check-permission-red.mjs; reviewed=codex; datetime=2026-07-28T21:20:19+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

superseded；Plan0022 保留首批权限 SDK wrapper 与 `storage` 真实运行时 matrix 的历史证据，但旧 `_with_auth` add-only/default-deny 方案不再是 active 实施规则。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

仅保留 Plan0022 的运行时证据；未发布 canonical ABI 的唯一实施入口为 RFC-0028 与 Plan0006，后续不得从本卡恢复兼容入口。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

历史证据包含 generated Context wrapper、TS/WASM 实例内 `OfslContext`、Node Native context 生命周期、旧 WASM `_with_auth` 导出、storage permission suite 与三条真实 lane 验收。旧导出仅作候选历史，不得继续生成或作为 current acceptance；Plan0006 将迁移有效 allow/deny 与生命周期测试并删除兼容专用断言。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.6 | 2026-09-28 | 标记 superseded：保留 storage/SDK 历史证据，旧 `_with_auth` add-only/default-deny 规则不再 active；canonical ABI 改由 RFC-0028 与 Plan0006 管理。
- 1.5 | 2026-08-02 | 复核当前 checkout 的 Generator/Runtime focused 与 storage 36/36 三路径 matrix，完成本卡文档验收清单并同步 Plan 0021。
- 1.4 | 2026-07-29 | 同步 RFC-0012 accepted，filesystem 后续实现归 Plan 0002。
- 1.3 | 2026-07-29 | 同步 filesystem Plan 0002 已创建但 gated，保留 RFC-0012 accepted 前阻塞边界。
- 1.2 | 2026-07-29 | 校准本地提交收口状态：`4efc2a26` 已纳入 main，filesystem 仍需 RFC-0012 单独准入。
- 1.1 | 2026-07-28 | 完成权限 SDK wrapper 与 storage permission matrix 验收，记录 focused、ci:tooling 与三条 lane 证据。
- 1.0 | 2026-07-28 | 建立权限 SDK/storage 聚焦执行卡，固定 RED-first、add-only ABI、真实 matrix 与 filesystem 排除边界。
- 0.1 | 2026-07-28 | 创建最小 PlanV1 骨架。
