---
id: ofsl-zero-trust-permission-runtime-closure-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: superseded
module: _tooling
version: "2.6"
datetime: "2026-09-30T09:00:00+08:00"
---

# title [Zero Trust 权限运行时闭环计划]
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

[docs/architecture/SPEC-Runtime-PAL.md](../../architecture/SPEC-Runtime-PAL.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本计划用于关闭 `attributes.requires`、`ofsn_context_t`、权限拒绝错误码、C API glue 检查和多 SDK context 绑定之间的断点。完成后，非空 `requires` 的 context-enabled 模块才能把权限声明从静态契约变成运行时可拒绝的真实能力。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前架构文档已规定 P14 Zero Trust：敏感操作必须在 DSL / IDL 层声明 `attributes.requires`，并由 `ofsn_context_t` 在运行时强制。本计划创建时只具备静态声明链路；当前 checkout 已完成 Runtime ABI、权限拒绝错误码、Generator `_with_auth` add-only 入口、SDK Context wrapper 与真实 `storage` permission matrix。`filesystem` 的 URI/grant 决策和通用权限闭环不代表代码实现批准。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL Runtime / PAL、Compiler / Generator、C API、SDK target、storage/network/platform 和后续 filesystem 的维护者。读者需要知道权限闭环的安全顺序、禁止跳过的 RFC gate、受影响文件和验收边界。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

| 项 | 结论 | 论证 |
|---|---|---|
| 通用权限闭环 | 覆盖 | `attributes.requires` 必须通过 Runtime / C API / SDK 变成可执行拒绝 |
| `OFSN_ERR_PERMISSION_DENIED` | 已完成 | RFC-0001 已 accepted，错误码已进入 `global` registry 与 status 映射 |
| `storage` 非空 `requires` | 覆盖 | `storage` 已有权限声明但 C API 尚无 `auth` 参数，是最小回归样板 |
| `filesystem` URI / grant | 只覆盖前置条件 | `filesystem` 仍是 v3 参考模块，不能绕过主线 RFC 直接实现 |
| 发布声明 | 不覆盖 | 通过本计划的局部 gate 不等于 release-ready |

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 范围 | 允许修改 | 目标 |
|---|---|---|
| RFC 与 registry | `docs/rfc/RFC-0001-ofsn-context-permission-denied.md`、`ofsl/registry/errors.json` | 先完成错误码批准，再进入 global SSOT |
| Runtime | `cpp/runtime/ofsn_context.h`、`cpp/runtime/ofsn_runtime.h`、`cpp/runtime/ofsn_runtime.cpp` | 实现 context create / destroy / has_permission 与状态映射 |
| Generator | `scripts/generator/**`、`generator/templates/**` | 保留既有 C API 符号签名，追加 `_with_auth` 入口并在 glue 中做权限检查 |
| SDK targets | `generator/templates/**`、`packages/ofsl-runtime/**` | 各 target 绑定 context，不手写漂移映射 |
| 回归样板 | `storage` DSL / IR / IDL / C API / SDK 与 `tests/modules/storage/**` | 用非空 `requires` 证明 deny / allow 路径 |
| filesystem 前置文档 | `docs/filesystem/plan/0001-filesystem-overview.md`、后续 RFC / Spec | 补 URI canonicalization、scope 命名边界与 grant 测试向量 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### phase0 [Phase0 - RFC 与事实源解锁]

- [x] 将 `docs/rfc/RFC-0001-ofsn-context-permission-denied.md` 从 draft / proposed 推进为 accepted，并记录审批验收。
- [x] 将 `OFSN_ERR_PERMISSION_DENIED = -9` 从 `ofsl/registry/errors.json.reserved` 移入 `global`，保持 registry 为错误码单一事实源。
- [x] 更新 `ofsn_status.h`、`ofsn_status_name()` 和 `ofsn_status_message()`，并补全错误码 registry / status snapshot 测试。

### phase1 [Phase1 - Runtime context ABI]

- [x] 新增 `cpp/runtime/ofsn_context.h`，定义不透明 `ofsn_context_t`、create / destroy / has_permission C ABI。
- [x] 在 `cpp/runtime/ofsn_runtime.h` 索引 `ofsn_context.h`，并保证 Runtime 共享头仍可被所有模块 C API 首行包含。
- [x] 实现 canonical UTF-8 JSON scope 数组解析、NUL 拒绝、稳定查询规则、`destroy(NULL)` 返回 `OFSN_OK`。

### phase2 [Phase2 - Generator / SDK / storage proof]

- 剩余实施与 RED/GREEN 验收由 [`0022-permission-sdk-storage-runtime-closure-plan.md`](./0022-permission-sdk-storage-runtime-closure-plan.md) 承接；本卡继续作为权限总计划与最终汇总真源。
- [x] Generator 对非空 `attributes.requires` 的 context-enabled 普通函数保留旧 `ofsn_<module>_<fn>` 签名，并追加 `ofsn_<module>_<fn>_with_auth` 作为 add-only 权限入口。
- [x] C API glue 先校验 service / resource handle，再校验 `auth` 与逐项 scope，然后才调用 C++ Core。
- [x] live `storage` 启用 SDK target 绑定 context wrapper，并使用 registry 驱动的错误名映射；`filesystem` 仍需单独 RFC accepted 后再建实现卡。
- [x] 历史候选曾覆盖 `storage` 非空 `requires` 的 C API、glue deny 与 C++ SDK；已退役语言的默认 deny 生成路径不再属于当前范围。

### phase3 [Phase3 - filesystem 前置]

- [ ] 冻结 URI canonicalization、grant 生命周期和 provider fake 负例向量。
- [ ] 先决定 scheme / grant 权限表达位置：当前 IDL v1 `attributes.requires` 只能承载 `filesystem.read` 这类单段 API action；`filesystem.scheme.osfile` 等多段 scope 必须放入 Runtime / PAL grant metadata，或先经 RFC 升级权限模型。
- [x] `filesystem` 已等待 RFC-0012 accepted，并从 Plan 0002 gated 卡激活；后续实现仍必须逐项 RED/GREEN 验收。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| Phase0 | 错误码 RFC 与 registry | TBD | accepted RFC、global error registry、status 映射 |
| Phase1 | Runtime context ABI | TBD | `ofsn_context.h`、runtime 索引、context unit tests |
| Phase2 | Generator / SDK / storage 样板 | TBD | context-enabled C API、SDK wrapper、storage focused matrix |
| Phase3 | filesystem 前置 | TBD | URI / grant Spec 与负例向量 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| Draft RFC 被当成实现授权 | 未审批全局错误码进入稳定 ABI | Phase0 必须先把 RFC accepted 作为 gate |
| 给已发布函数补 `auth` 参数 | 形成 ABI breaking | 禁止改既有符号签名；权限入口使用 `_with_auth` add-only shim，旧符号无 auth 调用保持 ABI 兼容并走默认 deny |
| SDK 各自手写权限逻辑 | 跨语言错误和检查顺序漂移 | Generator / registry 驱动，SDK 只绑定 context wrapper |
| Core 读取 context | 违反 P14，把权限语义散落到 Core | C API glue 在 Core 前完成检查，Core 不保存、不解析 context |
| scheme / grant scope 直接写入 `attributes.requires` | 当前 IDL v1 只允许 `<module>.<action>` 单段 action，可能导致 VerifyIR 失败或权限模型隐式升级 | `attributes.requires` 只放 API action；scheme / grant 由 Runtime / PAL grant metadata 检查，若要多段 scope 先 RFC |
| filesystem 先行实现 grant | 与通用 context 链路重复，形成第二套权限系统 | `filesystem` 实现必须等待通用权限闭环或明确 RFC 例外 |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc-before-global-error: `OFSN_ERR_PERMISSION_DENIED=-9` MUST 在 RFC accepted 后才能从 `reserved` 移入 `global` 并被 release gate 依赖; bind=feature/permission-error-code
- policy/runtime-context-first: context-enabled 模块发布前 MUST 存在 `cpp/runtime/ofsn_context.h`，且 `ofsn_runtime.h` MUST 索引该头; bind=feature/context-runtime
- policy/glue-before-core: 非空 `attributes.requires` 的 context-enabled 函数 MUST 在 C API glue 中先完成 handle 与权限检查，C++ Core MUST NOT 读取或保存 `ofsn_context_t*`; bind=feature/generator-glue
- policy/permission-abi-add-only: 非空 `attributes.requires` MUST NOT 修改既有 `ofsn_*` 函数签名；Generator MUST 追加 `_with_auth` 入口并保持旧符号列表为 release baseline 前缀; bind=feature/generator-glue
- policy/sdk-context-consistency: 所有启用 SDK target MUST 使用一致的 context 绑定模型和 registry 驱动错误映射，不得按语言手写权限判断; bind=feature/sdk-binding
- policy/storage-as-first-proof: `storage` MUST 作为首个非空 `requires` 回归样板，覆盖 allow、deny、missing context、unknown scope 和 handle 顺序; bind=feature/storage-proof
- policy/requires-name-boundary: 当前 IDL v1 下 `attributes.requires` MUST 只承载 `<module>.<action>` 单段 API action；scheme 与 grant 约束 MUST 放入 Runtime / PAL grant metadata，或先经 RFC 升级权限模型; bind=feature/filesystem-preconditions
- policy/filesystem-after-common-permission: `filesystem` URI / grant 实现 MUST 复用通用 context / permission denied 链路；通用闭环前只允许补 RFC、Spec 和负例向量; bind=feature/filesystem-preconditions

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### implementedAndPartial [已实现与部分闭合]

- feature/permission-error-code: done: `OFSN_ERR_PERMISSION_DENIED=-9` 已经 RFC-0001 accepted 后进入 global registry、runtime header 与 status name/message 映射; type=config; files=docs/rfc/RFC-0001-ofsn-context-permission-denied.md,ofsl/registry/errors.json,cpp/runtime/ofsn_status.h,cpp/runtime/ofsn_runtime.cpp; tests=tests/framework/CheckOFSNPermissionDeniedStatus.mjs,scripts/quality/check-error-registry.mjs
- feature/context-runtime: done: 新增 `ofsn_context_t` C ABI、runtime 聚合头索引、build source wiring 和 C ABI focused test；历史 Node Native addon 模板与复合 fixture 已随 RFC-0029 / Plan0041 退役，不恢复文件; type=code; files=cpp/runtime/ofsn_context.h,cpp/runtime/ofsn_context.cpp,cpp/runtime/ofsn_runtime.h,CMakeLists.txt,scripts/release/lib/cpp-instrumented-build.mjs,scripts/sdk/materialize-delivery.mjs; tests=tests/framework/CheckOFSNContext.mjs
- feature/generator-glue: done: 历史 `_with_auth` add-only / default-deny shim 方案已由 RFC-0028 与 Plan0006 的 canonical 单符号切换取代；Node/Java/PHP generator/template 路径随 RFC-0029 / Plan0041 退役，保留的 active C ABI / C++ glue 历史路径仅用于追溯; type=code; files=generator/templates/c_api/header.ejs,generator/templates/cpp_core/c_api_glue.ejs,scripts/generator/lib/emit-context.mjs,scripts/generator/lib/emit-context-sdk-methods.mjs,tests/generator/CheckStoragePermissionGenerator.mjs; tests=tests/generator/CheckStoragePermissionGenerator.mjs,scripts/generator/generate-from-idl.mjs,scripts/generator/check-template-contracts.mjs,scripts/release/diff-baseline.mjs

### sdkAndStoragePartial [SDK 与 storage 部分闭合]

- feature/sdk-binding: done: 2026-08 的历史验收曾覆盖 `ts` / `cpp_sdk` / Node wrapper；Node target 已依 RFC-0029 / Plan0041 退役，当前 active Generator targets 仅为 `ts` / `cpp_sdk`，其 Context 生命周期证据由现存 Runtime 与 Generator 测试承载；不等同 release-ready; type=code; files=generator/templates,packages/ofsl-runtime,scripts/generator/lib,docs/_tooling/plan/0022-permission-sdk-storage-runtime-closure-plan.md; tests=tests/generator/CheckStoragePermissionGenerator.mjs,tests/runtime/check-ofsl-runtime.mjs
- feature/storage-proof: done: 2026-08 历史验收曾以真实 `storage` WASM、Node Native、C++ 三条 lane 跑通 36/36 matrix；Node lane 随 frozen target 退役，不代表当前 target 集合的重新验收；历史向量覆盖 allow、deny、missing context、unknown scope、invalid JSON、handle order 和 destroyed call; type=code; files=ofsl/registry/modules.json,tests/modules/storage,tests/framework,tests/storage/native/cpp_main.cpp,docs/_tooling/plan/0022-permission-sdk-storage-runtime-closure-plan.md; tests=tests/modules/storage/check-matrix.mjs,tests/modules/storage/check-permission-red.mjs

### pendingGates [待处理门禁]

- feature/filesystem-preconditions: done: filesystem scope 命名边界、RFC-0012、URI canonicalization、grant/provider/resource lifecycle 与当前 release gate 已由 Plan 0002/0003/0004 独立闭合；后续不再由本权限总计划承接; type=doc; files=docs/filesystem/plan/0001-filesystem-overview.md,docs/filesystem/decision/0001-filesystem-uri-permission-boundary.md,tests/modules/filesystem/vectors/preconditions.json,tests/modules/filesystem/vectors/permission.json,tests/modules/filesystem/vectors/path-model.json,tests/modules/filesystem/vectors/resource-lifecycle.json; tests=tests/modules/filesystem/check-preconditions-red.mjs,tests/modules/filesystem/check-negative-red.mjs,tests/modules/filesystem/check-matrix.mjs,scripts/release/release-gate.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### currentEvidence [本轮证据]

- test/filesystem-permission-handoff-current: pass: 2026-08-02 filesystem release gate 曾绑定执行 commit `c83878c89355e4cd80a4346fdbd1747e5a0d5a88` 并记录 14/14 gates、0 blocking；旧报告路径 `reports/release/0.1.0/audit_report.json` 当前 checkout 不存在，故该结果仅为历史记录而非本轮可重验报告；后续 `102c4cbc` 仅同步受管文档；filesystem 权限实现由 Plan 0002/0003/0004 承接，权限总计划仍不等同 release-ready; covers=policy/filesystem-after-common-permission,policy/requires-name-boundary; tests=tests/modules/filesystem/check-matrix.mjs,tests/modules/filesystem/check-negative-red.mjs,scripts/release/release-gate.mjs,docs/filesystem/plan/0002-filesystem-implementation-closure-plan.md,docs/filesystem/plan/0004-filesystem-release-consumer-closure-plan.md; reviewed=codex; datetime=2026-08-02T18:24:33+08:00
- test/generator-glue-current: pass: 当前 Generator focused 12/12、`npm run check:generator`、`npm run check:generator-template-contracts`、AIAudit focused `code-anchor` 与 `node scripts/release/diff-baseline.mjs 0.1.0` 均通过；拆分后的 `emit-context-node-addon.mjs` 已补齐机器锚点; covers=policy/glue-before-core,policy/permission-abi-add-only; tests=tests/generator/CheckStoragePermissionGenerator.mjs,scripts/generator/generate-from-idl.mjs,scripts/generator/check-template-contracts.mjs,scripts/release/diff-baseline.mjs; reviewed=codex; datetime=2026-08-02T16:52:10+08:00
- test/plan-0022-current-checkout-reconciliation: pass: 当前 checkout 已复核 Generator focused 12/12、Runtime focused 31/31 与 storage WASM/Node Native/C++ matrix 36/36；本轮未运行 release 或 full CI，结论仅关闭本计划 SDK binding/storage proof，不升级为 release-ready; covers=policy/sdk-context-consistency,policy/storage-as-first-proof; tests=tests/generator/CheckStoragePermissionGenerator.mjs,tests/runtime/check-ofsl-runtime.mjs,tests/modules/storage/check-matrix.mjs,tests/modules/storage/check-permission-red.mjs; reviewed=codex; datetime=2026-08-02T16:50:32+08:00
- test/filesystem-precondition-vectors: pass: `node --test tests/modules/filesystem/check-preconditions-red.mjs` 通过，证明 filesystem 首批 grant / scheme / lifecycle 负例向量已建立，且在当时 RFC-0012 未 accepted 前没有 DSL/Core/SDK 实现文件; covers=policy/requires-name-boundary,policy/filesystem-after-common-permission; tests=tests/modules/filesystem/check-preconditions-red.mjs; reviewed=codex; datetime=2026-07-29T10:20:00+08:00
- test/filesystem-negative-red: fail: `node tests/modules/filesystem/check-negative-red.mjs` 与 `node tests/modules/filesystem/check-matrix.mjs --suite=permission` 均因缺少真实 filesystem DSL/IDL/C API/Core/产物失败；这是实现前 RED，不是完成证据; covers=policy/requires-name-boundary,policy/filesystem-after-common-permission; tests=tests/modules/filesystem/check-negative-red.mjs,tests/modules/filesystem/check-matrix.mjs; reviewed=codex; datetime=2026-07-29T10:20:00+08:00
- test/plan-0022-permission-runtime-matrix: pass: Plan 0022 已通过 focused wrapper、runtime 与 storage permission matrix 验收，`ci:tooling` 同步通过；证明 generated SDK Context wrapper 与 storage runtime matrix 已闭合，filesystem 仍不放行; covers=policy/sdk-context-consistency,policy/storage-as-first-proof,policy/filesystem-after-common-permission; tests=tests/generator/CheckStoragePermissionGenerator.mjs,tests/runtime/check-ofsl-runtime.mjs,tests/modules/storage/check-matrix.mjs,tests/modules/storage/check-permission-red.mjs; reviewed=codex; datetime=2026-07-28T21:20:19+08:00

### priorCurrentEvidence [前序本轮证据]
- test/permission-abi-add-only-shim: pass: `node tests/generator/CheckStoragePermissionGenerator.mjs`、`npm run check:generator`、`npm run check:generator-template-contracts`、`node scripts/release/diff-baseline.mjs 0.1.0` 通过，证明非空 `requires` 不再改变既有 C API 签名，`_with_auth` 作为 add-only 权限入口追加，release baseline 对 `0.1.0` 无 breaking; covers=policy/glue-before-core,policy/permission-abi-add-only,policy/storage-as-first-proof; reviewed=codex; datetime=2026-07-28T14:47:35+08:00
- test/native-permission-boundary: pass: `npm run build:native` 通过；`node tests/crypto/check-crypto-native.mjs --run-only` 通过，C++ SDK 使用 allowed `ofsn_context_t*` 跑通向量，Node/PHP 在无 context wrapper 时验证默认 `OFSN_ERR_PERMISSION_DENIED`; covers=policy/runtime-context-first,policy/glue-before-core,policy/sdk-context-consistency; reviewed=codex; datetime=2026-07-28T13:40:00+08:00
- test/permission-denied-status: pass: `node tests/framework/CheckOFSNPermissionDeniedStatus.mjs` 与 `npm run check:error-registry` 通过，证明 `OFSN_ERR_PERMISSION_DENIED=-9` 已进入 registry global、runtime header 和 name/message 映射; covers=policy/rfc-before-global-error; reviewed=codex; datetime=2026-07-28T13:40:00+08:00
- test/generator-glue-focused: pass: `node tests/generator/CheckStoragePermissionGenerator.mjs`、`npm run check:generator`、`npm run check:generator-template-contracts` 均通过，证明 `requires` 已进入 C API auth 参数和 glue 权限检查文本; covers=policy/glue-before-core,policy/storage-as-first-proof; tests=tests/generator/CheckStoragePermissionGenerator.mjs,scripts/generator/generate-from-idl.mjs,scripts/generator/check-template-contracts.mjs,scripts/native/build-module-native.mjs; reviewed=codex; datetime=2026-07-28T12:15:00+08:00
- test/context-runtime-focused: pass: `node tests/framework/CheckOFSNContext.mjs` 通过，证明 `ofsn_context_t` C ABI、runtime 聚合头索引、allow / deny / invalid scope / `destroy(NULL)` 语义可编译可运行; covers=policy/runtime-context-first; tests=tests/framework/CheckOFSNContext.mjs; reviewed=codex; datetime=2026-07-28T12:15:00+08:00

### priorEvidence [既有记录]

- test/plan-created: pass: 已将权限审计结论整理为 Runtime-first 实施计划，明确当前只完成静态声明链路，未声明 Runtime 强制或 filesystem 实现完成; covers=policy/rfc-before-global-error,policy/runtime-context-first,policy/filesystem-after-common-permission; reviewed=codex; datetime=2026-07-28T00:00:00+08:00
- test/runtime-enforcement: pending: 权限拒绝错误码和 SDK context 绑定尚未实现；`ofsn_context_t` Runtime ABI 与 C API glue 生成已完成 focused proof，但不得声明 release-ready; covers=policy/rfc-before-global-error,policy/sdk-context-consistency; reviewed=codex; datetime=2026-07-28T00:00:00+08:00
- test/storage-proof: pending: `storage` 非空 `requires` 的 allow / deny / missing context 回归尚未建立; covers=policy/storage-as-first-proof; reviewed=codex; datetime=2026-07-28T00:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

superseded；本文保留 2026-07/08 权限运行时与 `_with_auth` 候选实现的历史证据，不再作为 canonical C ABI 的实施授权。未发布候选的当前规则以 RFC-0028、Plan0006 与 active SPEC 为准。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标仅是保留当时的 Runtime Context、权限检查顺序、SDK binding 与 storage proof 证据；旧 `_with_auth` add-only/shim 条款不得再驱动 Generator、Compiler、SDK 或测试。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

原计划证据包括 RFC-0001、Runtime Context、旧候选 Generator shim、SDK binding 与 storage/filesystem 历史验收；这些事实保持原样，但旧 ABI 方案已由 RFC-0028 部分推翻。Plan0006 仅复用真实权限校验与生命周期语义，直接删除未发布 `_with_auth`、default-deny shim 和相关兼容测试；不据此声明安全或 release-ready。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 2.6 | 2026-09-30 | 校准退役语言路径与缺失报告的历史边界；活动 Context/C ABI 仅引用当前存在的证据。
- 2.5 | 2026-09-28 | 标记 superseded：保留旧候选记录；`_with_auth`/shim 不再是 active，canonical 单符号以 RFC-0028/Plan0006 为准。
- 2.4 | 2026-08-02 | filesystem release gate 历史结果为 14/14、0 blocking，绑定执行 commit c83878c89355e4cd80a4346fdbd1747e5a0d5a88；不代表正式 npm/跨仓 release-ready。
- 2.3 | 2026-08-02 | 补 Generator 源锚点，记录 Generator/Runtime focused 与 storage 36/36 matrix；未运行 release/full CI，保持 claim ceiling。
- 2.2 | 2026-08-02 | 复核 Plan 0022 历史验收：Runtime 通过，Generator 与 storage matrix 未闭合，保留 partial 状态。
- 2.1 | 2026-08-02 | 同步 filesystem release report 与 Plan 0002/0003/0004，filesystem 专属权限前置转为 done；权限总计划保留 Generator/SDK 治理尾项。
- 2.0 | 2026-07-29 | RFC-0012 accepted，filesystem 从权限前置阻塞转入 Plan 0002 实施。
- 1.9 | 2026-07-29 | 同步 Plan 0002 已创建为 gated 实现卡，明确通用权限完成不等于 filesystem 放行。
- 1.8 | 2026-07-29 | 新增 filesystem 准入负例向量预检证据，仍保持 RFC-0012 draft 阻塞。
- 1.7 | 2026-07-29 | 校准当前目标：Plan 0022 已闭合通用权限前置，filesystem 仍等待 RFC-0012 owner accepted。
- 1.6 | 2026-07-28 | 汇总 Plan 0022 权限 SDK wrapper 与 storage 三 lane permission matrix 验收，保持 filesystem draft 阻塞。
- 1.5 | 2026-07-28 | 增加 Plan 0022 聚焦子卡，承接 generated SDK Context wrapper 与 storage 真实运行时 matrix，并校准 RFC-0001/Runtime 已完成状态。
- 1.4 | 2026-07-28 | 修正权限 ABI 演进策略：既有 `ofsn_*` 签名保持不变，权限入口改为 `_with_auth` add-only shim，并补 release baseline diff 验收。
- 1.3 | 2026-07-28 | 因 AIAudit code-anchor 未识别 generator 源锚点，将 generator-glue 治理状态收敛为 partial，避免过度声明 done。
- 1.2 | 2026-07-28 | 记录 RFC-0001 accepted 后错误码/status 映射、native build 通过、C++ SDK allowed 与 Node/PHP default-deny 边界。
- 1.1 | 2026-07-28 | 记录 Runtime context ABI 与 Generator glue focused proof，保留 `OFSN_ERR_PERMISSION_DENIED` RFC gate 对 native build 的阻塞。
- 1.0 | 2026-07-28 | 新增 Zero Trust 权限运行时闭环计划，明确 Runtime-first 顺序、storage 样板和 filesystem 前置条件。
- 0.1 | 2026-07-27 | 创建最小 PlanV1 骨架。
