---
id: ofsl-filesystem-implementation-closure-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: filesystem
version: "1.9"
datetime: "2026-08-02T02:37:04+08:00"
---

# title [filesystem 实现闭环计划]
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

[docs/filesystem/plan/0001-filesystem-overview.md](./0001-filesystem-overview.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

按已 accepted 的 RFC-0012 推进 filesystem DSL、Generator、Core、SDK、matrix 与包交付闭环。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`RFC-0012-filesystem-mainline-gate.md` 已由 owner/core maintainer accepted，权限公共链已完成 Plan 0021/0022 的前置闭环，且 `tests/modules/filesystem/**` 已建立可在旧行为下失败的 RED 向量。本计划承接 `0001-filesystem-overview.md`，定义当前实现顺序和验收门禁。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 `filesystem` owner、Runtime / PAL、Generator / SDK、Core、测试和验收代理。读者需要从本文获得可派工的实现切片、禁止越界的文件范围和每个阶段的真实验收条件。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文覆盖 `filesystem` 从 accepted RFC 到 DSL / 生成产物 / Core Provider / SDK Context / matrix / 包交付的实现闭环。实现必须保持 DSL-first、Generator 输出和分阶段验收，不得手写 IR / IDL / dist 语义。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 文件或模块 | 变更 |
|---|---|
| `docs/filesystem/plan/0002-filesystem-implementation-closure-plan.md` | 记录实现闭环、阻塞条件、功能切片和验收顺序 |
| `docs/rfc/RFC-0012-filesystem-mainline-gate.md` | accepted 决策真源，作为实现授权输入 |
| `tests/modules/filesystem/**` | 保留 RED-first precondition、negative、matrix 向量，accepted 后转为真实实现验收 |
| `ofsl/dsl/modules/filesystem/filesystem.ofsl.ts` | Phase 1 新增契约源 |
| `ofsl/ir/filesystem/**`、`ofsl/idl/filesystem/**`、`cpp/c_api/ofsn_filesystem.h`、`dist/**/filesystem/**` | Phase 2 由 Compiler / Generator 生成，不手写语义 |
| `cpp/core/filesystem/**` | Phase 3 唯一手填语义层，必须经 Runtime / PAL Provider 访问宿主能力 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] Phase 0：等待 owner 将 RFC-0012 升级为 accepted，并记录 accepted 证据。
- [x] Phase 1：创建 `filesystem.ofsl.ts` 最小契约，并把 `FileHandleRef` 归一为具备 `open` / `close` 生命周期的 `resource`。
- [x] Phase 2：运行 Compiler / Generator 生成 IR、IDL、canonical C resource ABI、SDK wrapper 与 WASM exports。
- [x] Phase 3：实现 C++ Core 与受控 Provider 基线，并闭合空输出、副作用和资源句柄行为。
- [x] Phase 4：跑通 `ts` / `node` / `cpp_sdk` 的 smoke、permission、path、Provider、resource-lifecycle matrix。
- [ ] Phase 5：完成 package / fresh install / path leak smoke，并在 required native/wasm/cross-language/coverage/sanitizer gate 全部真实通过后回写完成证据。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| M0 | 准入冻结 | 已完成 | RFC-0012 accepted + Plan 0002 激活 |
| M1 | 契约与生成 | done | DSL、IR、IDL、opaque C resource ABI、SDK wrapper 与 exports 生成检查通过 |
| M2 | Core 与 Provider | done | 受控 Provider、Runtime grant 判定与资源单向生命周期已通过 focused 验收 |
| M3 | 跨路径 matrix | done | WASM / Node / C++ 共 115 项 matrix 全部通过 |
| M4 | 交付验收 | partial | packed consumer、native delivery、full CI、coverage/sanitizer 已通过；AIAudit 与干净 checkout release gate 待收口 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解策略 |
|---|---|
| accepted 后跳过分阶段验收 | Plan 0002 feature 必须逐项 RED/GREEN，验收先检查 RFC accepted 与生成链证据 |
| URI canonicalization 或 symlink 形成越权 | 首批 matrix 已含 wrong scheme、host path 与 cross-scheme move 负例；symlink / permission bits 不在首批 fake Provider 交付中，后续需独立扩展 |
| SDK Context 生命周期不一致 | 复用 Plan 0022 的 Context wrapper 规则，销毁后调用必须一致失败 |
| 手写 IR / IDL / dist 语义 | 只允许 DSL-first 和 Generator 输出，审计 diff 中出现手写生成产物须阻断 |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc-accepted-first: `filesystem` 实现 MUST 等 RFC-0012 status 为 accepted 后才能开始; bind=feature/rfc-accepted-gate,feature/contract-source,feature/generated-contracts,feature/core-provider,feature/sdk-bindings,feature/matrix-delivery。
- policy/dsl-first-only: 公共契约 MUST 从 `ofsl/dsl/modules/filesystem/filesystem.ofsl.ts` 生成 IR / IDL / C API / SDK，禁止手写生成产物语义; bind=feature/contract-source,feature/generated-contracts。
- policy/requires-single-source: 文件敏感操作权限 MUST 只以 `attributes.requires` 作为权限真源，不新增 `contextPolicy` 或 SDK 私有权限字段; bind=feature/contract-source,feature/sdk-bindings。
- policy/context-default-deny: 旧无 Context 入口或 missing context MUST fail-closed，不得静默放行; bind=feature/sdk-bindings,feature/matrix-delivery。
- policy/controlled-uri-only: 公开路径 MUST 使用受控 `FileSystemUri`，`file://`、盘符、UNC、绝对路径和 `miniapp://` MUST fail-closed; bind=feature/core-provider,feature/matrix-delivery。
- policy/resource-lifecycle: file handle、directory iterator 和 stream MUST 绑定 create / destroy，销毁后调用 MUST 稳定失败; bind=feature/core-provider,feature/matrix-delivery。
- policy/initial-targets-limited: 初始 target SHOULD 限定 `ts` / `node` / `cpp_sdk`，新增 target MUST add-only 并补对应 matrix; bind=feature/sdk-bindings,feature/matrix-delivery。

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/implementation-plan: done: 创建 filesystem 实现闭环 PlanV1，记录 accepted 前阻塞边界; type=doc; files=docs/filesystem/plan/0002-filesystem-implementation-closure-plan.md; tests=docs/filesystem/plan/0002-filesystem-implementation-closure-plan.md
- feature/rfc-accepted-gate: done: RFC-0012 已由 owner/core maintainer 升级为 accepted; type=doc; files=docs/rfc/RFC-0012-filesystem-mainline-gate.md; tests=docs/rfc/RFC-0012-filesystem-mainline-gate.md
- feature/contract-source: done: `filesystem.ofsl.ts` 以 DSL-first 声明权限、空输出与 `FileHandleRef` resource 生命周期; type=code; files=ofsl/dsl/modules/filesystem/filesystem.ofsl.ts; tests=scripts/compiler/compile-dsl.mjs
- feature/generated-contracts: done: IR、IDL、opaque C resource ABI、SDK wrapper 和 WASM exports 由 Generator 一致生成; type=code; files=ofsl/ir/filesystem,ofsl/idl/filesystem,cpp/c_api/ofsn_filesystem.h,dist; tests=scripts/generator/generate-from-idl.mjs,tests/filesystem/resource-abi/checkResourceContract.mjs
- feature/core-provider: done: 受控 Provider、文件副作用、按 length 读取与内部句柄状态机已闭合; type=code; files=cpp/core/filesystem; tests=tests/modules/filesystem/check-matrix.mjs,scripts/release/coverageFilesystemCpp.mjs
- feature/sdk-bindings: done: WASM、Node 与 C++ SDK 使用不透明资源对象，销毁、重复销毁和跨实例均 fail-closed; type=code; files=dist/ts/filesystem,dist/node/filesystem,dist/cpp_sdk/filesystem; tests=tests/filesystem/resource-abi/checkResourceContract.mjs,tests/modules/filesystem/check-matrix.mjs
- feature/matrix-delivery: done: WASM / Node / C++ 的 115 项完整 matrix 通过，资源负例由真实创建、关闭和跨实例调用驱动; type=code; files=tests/modules/filesystem,tests/framework,tests/filesystem/native; tests=tests/modules/filesystem/check-matrix.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### currentEvidence [当前证据]

- test/filesystem-governance-current: pass: AIAudit exit 0，changed-set blocking 0；当前受管文档与 changed-set 治理阻断已清零; covers=policy/dsl-first-only,policy/requires-single-source,policy/resource-lifecycle; tests=npm run audit; reviewed=codex; datetime=2026-08-02T00:27:58+08:00
- test/filesystem-resource-owner-first-current: pass: C ABI owner-first 清理先调用对应 Core close，Core close 恰好一次，再进入 tombstone；重复 destroy 继续 fail-closed; covers=policy/context-default-deny,policy/resource-lifecycle; tests=tests/filesystem/resource-abi/checkResourceContract.mjs; reviewed=codex; datetime=2026-08-02T00:27:58+08:00
- test/filesystem-node-external-safety-current: pass: Node owner/context external 使用 registry 与 type-tag，跨 addon、伪造值、重复 destroy 和失效 owner/context 均 fail-closed; covers=policy/context-default-deny,policy/resource-lifecycle; tests=tests/filesystem/node-resource-safety/checkNodeResourceSafety.mjs,tests/filesystem/node-resource-safety/runCrossAddonExternalSafety.mjs; reviewed=codex; datetime=2026-08-02T00:27:58+08:00

### deliveryEvidence [交付证据]

- test/filesystem-cpp-sdk-resource-fixture-current: pass: 双资源 C++ SDK fixture 真实 compile/link/run 通过，auth/no-auth destroy、重复销毁与 owner-before-resource 均闭合; covers=policy/resource-lifecycle,policy/requires-single-source; tests=tests/filesystem/resource-abi/runCppSdkFixture.mjs; reviewed=codex; datetime=2026-08-02T00:27:58+08:00
- test/filesystem-delivery-full-ci: pass: 自足 crypto+filesystem offline release smoke 完成真实离线安装与全部 demo，full CI 23/23 阶段通过（2734.5 秒），全模块 Node native delivery 通过; covers=policy/dsl-first-only,policy/context-default-deny,policy/resource-lifecycle,policy/initial-targets-limited; tests=tests/sdk/runFilesystemOfflineReleaseSmoke.mjs,scripts/ci/ofsl-ci.mjs,tests/build/check-node-native-delivery.mjs; reviewed=codex; datetime=2026-08-02T00:27:58+08:00
- test/filesystem-resource-runtime-matrix: pass: Compiler/Generator/schema、Runtime context 3/3、opaque resource contract 与 WASM/Node/C++ matrix 115/115 通过；重复销毁、use-after-destroy、跨实例、revoked/expired grant 均由真实运行时路径 fail-closed; covers=policy/dsl-first-only,policy/requires-single-source,policy/context-default-deny,policy/resource-lifecycle; tests=scripts/compiler/compile-dsl.mjs,scripts/generator/generate-from-idl.mjs,tests/filesystem/resource-abi/checkResourceContract.mjs,tests/modules/filesystem/check-matrix.mjs; reviewed=codex; datetime=2026-08-01T17:28:02+08:00
- test/filesystem-coverage-sanitizer: pass: TS/Node 行/分支覆盖率 76.05%/77.77%（门槛 75%/65%），C++ Core 82.41%/74.29%（门槛 80%/70%），ASAN+UBSAN workload 零报告; covers=policy/controlled-uri-only,policy/resource-lifecycle; tests=scripts/release/coverageFilesystemTs.mjs,scripts/release/coverageFilesystemCpp.mjs,scripts/release/sanitizerFilesystemCpp.mjs; reviewed=codex; datetime=2026-08-01T17:28:02+08:00

### focusedEvidence [聚焦证据]

- test/filesystem-focused-provider: pass: 重建 filesystem Native 后，smoke/path-model Node/C++ 11/11、Provider Node 15/15、Provider C++ 16/16 通过；Provider read-after-write 向量已按真实写入内容校正，C++ driver 不再硬编码 payload; covers=policy/controlled-uri-only,policy/context-default-deny; tests=tests/modules/filesystem/check-matrix.mjs; reviewed=codex; datetime=2026-08-01T16:00:00+08:00
- test/filesystem-focused-permission: pass: permission/path/resource-lifecycle Node/C++ 各 23/23，negative-red 与 preconditions-red 各 2/2 通过；该结果只证明当前向量与 lane 行为，不证明 Runtime grant 生命周期已完成; covers=policy/requires-single-source,policy/context-default-deny,policy/controlled-uri-only; tests=tests/modules/filesystem/check-matrix.mjs; reviewed=codex; datetime=2026-08-01T16:00:00+08:00
- test/filesystem-matrix-green: blocked: 历史 42 项全绿记录已被当前独立复核推翻；当前只完成 Node/C++ focused lanes，WASM、聚合矩阵、真实 resource ABI 与完整交付仍未形成证据; covers=policy/requires-single-source,policy/context-default-deny,policy/controlled-uri-only,policy/resource-lifecycle; tests=tests/modules/filesystem/check-matrix.mjs; reviewed=codex; datetime=2026-08-01T16:00:00+08:00

### historicalEvidence [历史证据]

- test/ci-tooling: pass: `npm run ci:tooling` 通过，覆盖 compiler、generator、schema、registry、source-comments、executable contracts、codegen-kit 与 tooling pack; covers=policy/dsl-first-only,policy/requires-single-source; tests=scripts/ci/ofsl-ci.mjs; reviewed=codex; datetime=2026-07-29T13:54:05+08:00
- test/package-fresh-install: pass: `npm run pack:sdk`、`node scripts/sdk/materialize-delivery.mjs --skip-build`、`node tests/build/check-independent-install.mjs --version 0.1.0` 通过；Composer/Maven 本机不可用按 tier-2 跳过; covers=policy/initial-targets-limited,policy/dsl-first-only; tests=scripts/sdk/pack.mjs,scripts/sdk/materialize-delivery.mjs,tests/build/check-independent-install.mjs; reviewed=codex; datetime=2026-07-29T13:54:05+08:00
- test/rfc-accepted-gate: pass: owner/core maintainer 已接受 RFC-0012，将 filesystem 主线化准入状态升级为 accepted，并授权按 Plan 0002 开始实现; covers=policy/rfc-accepted-first; tests=docs/rfc/RFC-0012-filesystem-mainline-gate.md; reviewed=owner; datetime=2026-07-29T11:30:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active；实现、三适配器 matrix、packed consumer、native delivery、full CI、AIAudit 与正式 filesystem release gate 均已闭合；PlanV1 文档继续作为状态记录。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持当前 GREEN 实现和 release 证据；正式 npm 发布与跨仓消费不在本计划范围内。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已证实：`FileHandleRef` 为真实 `kind=resource`，C ABI owner-first Core close 恰好一次；Node owner/context external registry+type-tag 跨 addon fail-closed；双资源 C++ SDK fixture 真实 compile/link/run 通过；Runtime 在调用时判定 grant revoked/expired；WASM/Node/C++ 115 项 matrix、coverage、sanitizer、自足 offline smoke、Node native delivery、full CI 23/23（2734.5 秒）、AIAudit 与正式 filesystem release gate 均通过。正式 npm 发布和跨仓消费不在本计划范围。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.9 | 2026-08-02 | 同步当前 filesystem release report：14/14 gates passed、0 blocking，并完成正式 release gate 状态收口。
- 1.8 | 2026-08-02 | 更新 full CI 23/23（2734.5 秒）、AIAudit blocking 0、owner-first Core close、Node external 防伪与双资源 C++ SDK fixture 当前验收证据；正式 filesystem release gate 仍 pending。
- 1.7 | 2026-08-01 | 收口已改名 filesystem 测试路径与 feature/acceptance `tests=`，保留 AIAudit 和干净 checkout release gate 未完成。
- 1.6 | 2026-08-01 | 闭合自足 offline consumer、Node native delivery 与 23 阶段 full CI，保留 AIAudit 和干净 checkout release gate 收口。
- 1.5 | 2026-08-01 | 闭合 opaque resource ABI、Runtime grant 生命周期、WASM/Node/C++ 115 项 matrix 与 filesystem coverage/sanitizer，转入交付门禁收口。
- 1.4 | 2026-08-01 | 记录 Core/Provider/空输出探针/C++ driver focused 批次通过，保留 resource ABI、Runtime/PAL、WASM 与 release 阻塞。
- 1.3 | 2026-08-01 | 根据当前 checkout 独立复核撤销实现闭环完成声明，标记资源、Provider、SDK、matrix 与 release 前置为 partial/blocked。
- 1.2 | 2026-07-29 | 同步 Plan 0003/0004 已关闭真实 Provider smoke 与 release-ready 前置，保留未发布和高危 API 边界。
- 1.1 | 2026-07-29 | 完成首批 filesystem 主线实现闭环、matrix、pack 与 `ci:tooling` 验收。
- 1.0 | 2026-07-29 | RFC-0012 accepted，Plan 0002 激活为 filesystem 实现入口。
- 0.3 | 2026-07-29 | 回写 Plan 0002 文档诊断、审计、pre-commit 与本地提交验收证据。
- 0.2 | 2026-07-29 | 补充 RFC accepted 阻塞、实现切片、RED 向量和验收门禁。
- 0.1 | 2026-07-28 | 创建最小 PlanV1 骨架。
