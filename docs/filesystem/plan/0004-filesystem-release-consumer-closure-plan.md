---
id: ofsl-filesystem-release-consumer-closure-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: filesystem
version: "2.5"
datetime: "2026-08-02T18:24:33+08:00"
---

# title [filesystem release / consumer 闭环计划]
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

在 Plan 0002/0003 之后，闭合 filesystem release-ready Provider、grant 生命周期、消费者 smoke 与 release gate。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Plan 0002 的 DSL / 生成链、Core/Provider、opaque resource ABI 与 Runtime grant 判定已由当前 checkout 重新验收；历史 release 记录仍不自动沿用，本计划继续作为 packed consumer、native delivery、audit 与 release gate 的收口入口。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 `filesystem` owner、Runtime / PAL、C++ Core、SDK / package、consumer-kit、release gate 和验收代理。读者需要从本文获得 release-ready 前置的可派工边界、必须保留的禁止项和每个阶段的真实验收命令。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文覆盖 accepted RFC-0012 当前公开能力的 release-ready 前置：grant 生命周期负例、Provider profile fail-closed、packed consumer smoke、Node native delivery 和 release gate 证据。本文不开放 symlink / hard link API、permission bits、递归删除、任意宿主路径 Provider 或正式发布动作；如要新增这些公共能力，必须另建 RFC 或扩展计划。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 文件或模块 | 变更 |
|---|---|
| `docs/filesystem/plan/0004-filesystem-release-consumer-closure-plan.md` | 记录 release / consumer 闭环计划和验收记录 |
| `docs/filesystem/plan/0001-filesystem-overview.md`、`docs/development/README.md` | 增加 Plan 0004 路由和真实状态 |
| `tests/modules/filesystem/**` | 增加 grant 生命周期、Provider profile 和 release 前置负例 |
| `tests/build/check-independent-install.mjs`、`scripts/sdk/**` | 确认 packed consumer 不依赖 workspace 源码或绝对路径 |
| `tests/build/check-node-native-delivery.mjs`、`scripts/sdk/prebuild.mjs`、`scripts/sdk/pack.mjs` | 闭合 release target 的 Node native prebuild delivery；全模块 native delivery 属于全局 pack / CI |
| `scripts/release/**`、`reports/release/**` | release gate、artifact manifest 和 audit report 证据 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] Phase 0：创建 Plan 0004，固定 release / consumer 前置边界，保留未开放能力清单。
- [x] Phase 1a：补 grant / resource 生命周期，使用 opaque resource ABI 验证重复销毁、销毁后调用与跨实例拒绝。
- [x] Phase 1b：补 destroyed context / rebind / active handle after grant swap，并由 Runtime 在调用时判定 revoked / expired metadata。
- [x] Phase 2：补受控 Provider profile，覆盖非受控 root、link escape、host path、traversal、UNC/backslash、空 root 和不存在 root。
- [x] Phase 3：跑 packed consumer smoke，验证 fresh install、offline smoke 且无 workspace path leak。
- [x] Phase 4：闭合 release target Node native delivery，并以 full CI 的全模块 native delivery 作为附加证据。
- [x] Phase 5：release gate 自包含顺序、codegen-kit 产物、Linux x64 强制预构建、WSL 宿主输出隔离、AIAudit 与当前 checkout release gate 均已通过；正式 npm 发布与跨仓消费不在本计划范围内。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| M0 | 计划准入 | 当前批次 | Plan 0004 active |
| M1 | grant 生命周期 | done | Runtime 调用时 revoked/expired 判定与 opaque resource ABI 已通过三适配器 matrix |
| M2 | Provider profile | done | 受控 Provider 正负向向量已纳入 115 项完整 matrix |
| M3 | packed consumer | done | 自足 crypto+filesystem offline release smoke 完成真实离线安装、demo 与前后 path leak 检查 |
| M4 | native delivery | done | filesystem release target 与 full CI 全模块 Node native delivery 均通过 |
| M5 | release gate | done | `audit_report.status=passed`、14 个 gate 全部通过、0 个阻断项，`artifact_manifest.gitCommit` 已绑定当前 checkout；正式 npm 发布与跨仓消费不在本计划范围内 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解策略 |
|---|---|
| 把 Provider smoke 误报为 release-ready | release-ready 必须包含 packed consumer、native delivery、release gate 和 audit report |
| `osfile://` 扩大到任意宿主路径 | Provider profile 只接受显式 grant root，继续拒绝 `file://`、盘符、UNC、link escape 和非受控 root |
| grant 生命周期只测 JSON happy path | 已补 revoked / expired / destroyed context / rebind / grant swap / after-destroy 调用 RED/GREEN |
| 模块级 release 与全局交付门禁混淆 | release gate 只阻断目标模块缺失；全模块 pack / CI 另行验收，避免 filesystem 发布被非目标模块重编成本拖住 |
| Windows 与 WSL 共享构建目录导致宿主 addon 被 Linux 产物覆盖 | WSL 构建前在仓库 `temp/**` 备份 host native、Node `build/Release` 与既有 Linux target，使用 `trap` 在成功或失败时恢复宿主输出；Linux target 仅在 ELF64 x86-64 校验通过后替换 |
| WSL 可启动但仓库驱动器未挂载，长构建后才失败 | `--require-linux` 在任何 Windows host build 前验证 WSL 仓库可见性，并在缺少挂载时 fail-fast |
| 为追求“全部完成”越权开放 symlink / permission bits | 本计划不开放这些公共 API；如 owner 要求新增能力，先 RFC 后实现 |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/release-evidence-required: `filesystem` release-ready MUST 以 packed consumer、native delivery、release gate、audit report 和 AIAudit 证据为准，禁止用 matrix pass 代替; bind=feature/package-consumer-proof,feature/node-native-delivery,feature/release-gate。
- policy/grant-lifecycle-fail-closed: grant revoked、expired、context destroyed、Provider handle destroyed 后调用 MUST fail-closed 且错误码跨 `wasm` / `node` / `cpp` 一致; bind=feature/grant-lifecycle。
- policy/provider-profile-controlled: release Provider MUST 只映射显式 grant root，拒绝任意 `file://`、盘符、UNC、非受控 root、link escape 和未登记 grant; bind=feature/provider-profile。
- policy/packed-consumer-isolated: consumer smoke MUST 在项目 `temp/**` 独立安装，只消费 tgz / manifest / native assets，禁止 workspace sibling 源码或绝对路径泄漏; bind=feature/package-consumer-proof。
- policy/native-delivery-release-target: Node native delivery MUST 对当前 release target 通过；全模块 native delivery 属于全局 pack / CI，不得作为单模块 release 的隐式阻断; bind=feature/node-native-delivery。
- policy/no-new-public-symlink-api: 本计划 MUST NOT 新增 symlink、hard link、permission bits 或递归删除公共 API；新增公共能力必须先 RFC; bind=feature/provider-profile,feature/release-gate。

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/release-plan: done: 创建 Plan 0004 并固定 release / consumer 前置范围; type=doc; files=docs/filesystem/plan/0004-filesystem-release-consumer-closure-plan.md; tests=docs/filesystem/plan/0004-filesystem-release-consumer-closure-plan.md
- feature/grant-lifecycle: done: Runtime/PAL 在 `ofsn_context_has_permission` 调用时解析并 fail-closed 判定 revoked/expired grant，三适配器生命周期向量通过; type=code; files=cpp/runtime/ofsn_context.cpp,tests/modules/filesystem,tests/framework,tests/filesystem/native/cpp_main.cpp; tests=tests/framework/CheckOFSNContext.mjs,tests/modules/filesystem/check-matrix.mjs
- feature/provider-profile: done: 受控 Provider profile 覆盖非受控 root、link escape、host path、traversal、UNC/backslash、空 root 和 nonexistent root，并纳入完整 matrix; type=code; files=cpp/core/filesystem,tests/framework,tests/modules/filesystem; tests=tests/modules/filesystem/check-matrix.mjs
- feature/package-consumer-proof: done: 自足 gate 显式重打 crypto+filesystem、联合物化，并完成真实离线安装、全部 demo 与 path leak 检查; type=code; files=scripts/sdk,tests/sdk,examples/offline-smoke; tests=tests/sdk/runFilesystemOfflineReleaseSmoke.mjs,scripts/sdk/repro-offline-smoke.mjs,examples/offline-smoke/scripts/verify-offline.mjs
- feature/node-native-delivery: done: filesystem release target prebuild 与 full CI 全模块 Node native delivery 通过; type=code; files=scripts/sdk,tests/build/check-node-native-delivery.mjs,dist/node/filesystem; tests=tests/build/check-node-native-delivery.mjs
- feature/release-gate: done: filesystem coverage/sanitizer、offline blocking gate、full CI 与当前 checkout release gate 均已闭合；release gate 已真实执行自包含 offline build、matrix、codegen-kit 打包、`--require-linux`、ELF64 x86-64 校验和 WSL 共享输出恢复；正式 npm 发布与跨仓消费不在本计划范围内; type=config; files=scripts/release,scripts/sdk/prebuild.mjs,scripts/sdk/prebuild-linux.sh,scripts/sdk/pack.mjs,tests/sdk,docs/filesystem/plan; tests=tests/sdk/filesystemOfflineReleaseGate.test.mjs,scripts/release/release-gate.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### currentEvidence [当前证据]

- test/filesystem-release-gate-current: pass: release gate 执行 checkout 在恢复 WSL 驱动器 automount 后真实通过，报告 `status=passed`、14 个 gate 全部 passed、`blockingItems=[]`，coverage 与 sanitizer 均通过，并由 `artifact_manifest.gitCommit` 绑定执行 commit `c83878c89355e4cd80a4346fdbd1747e5a0d5a88`；后续 `102c4cbc` 仅同步受管文档; covers=policy/release-evidence-required,policy/packed-consumer-isolated,policy/native-delivery-release-target; tests=scripts/release/release-gate.mjs,reports/release/0.1.0/audit_report.json,reports/release/0.1.0/artifact_manifest.json; reviewed=codex; datetime=2026-08-02T18:24:33+08:00
- test/release-governance-current: pass: 当前 release 脚本与受管 Plan changed-set 的 AIAudit exit 0、blocking 0；危险 shell 关键字和文件体积 warning 已人工复核且未绕过阻断; covers=policy/release-evidence-required,policy/native-delivery-release-target; reviewed=codex; datetime=2026-08-02T01:35:35+08:00
- test/release-gate-pipeline-contract-current: pass: release gate 顺序、codegen-kit 打包、`--require-linux` 传播、WSL 仓库可见性 fail-fast、ELF64 x86-64 校验、宿主输出恢复与 manifest 覆盖 focused 契约 19/19 通过；该记录不替代正式 release gate; covers=policy/release-evidence-required,policy/packed-consumer-isolated,policy/native-delivery-release-target; reviewed=codex; datetime=2026-08-02T01:32:37+08:00
- test/filesystem-governance-current: pass: AIAudit exit 0，changed-set blocking 0；当前受管文档与 changed-set 治理阻断已清零; covers=policy/release-evidence-required,policy/grant-lifecycle-fail-closed; tests=npm run audit; reviewed=codex; datetime=2026-08-02T00:27:58+08:00
- test/full-ci-native-delivery-current: pass: full CI 23/23 阶段通过（2734.5 秒），Node native delivery 5 模块通过; covers=policy/native-delivery-release-target,policy/release-evidence-required; tests=scripts/ci/ofsl-ci.mjs,tests/build/check-node-native-delivery.mjs; reviewed=codex; datetime=2026-08-02T00:27:58+08:00

### lifecycleEvidence [生命周期证据]

- test/filesystem-resource-owner-first-current: pass: C ABI owner-first 清理先调用对应 Core close，Core close 恰好一次，再进入 tombstone；重复 destroy 继续 fail-closed; covers=policy/grant-lifecycle-fail-closed,policy/release-evidence-required; tests=tests/filesystem/resource-abi/checkResourceContract.mjs; reviewed=codex; datetime=2026-08-02T00:27:58+08:00
- test/filesystem-node-external-safety-current: pass: Node owner/context external 使用 registry 与 type-tag，跨 addon、伪造值、重复 destroy 和失效 owner/context 均 fail-closed; covers=policy/grant-lifecycle-fail-closed,policy/release-evidence-required; tests=tests/filesystem/node-resource-safety/checkNodeResourceSafety.mjs,tests/filesystem/node-resource-safety/runCrossAddonExternalSafety.mjs; reviewed=codex; datetime=2026-08-02T00:27:58+08:00
- test/filesystem-cpp-sdk-resource-fixture-current: pass: 双资源 C++ SDK fixture 真实 compile/link/run 通过，auth/no-auth destroy、重复销毁与 owner-before-resource 均闭合; covers=policy/grant-lifecycle-fail-closed,policy/release-evidence-required; tests=tests/filesystem/resource-abi/runCppSdkFixture.mjs; reviewed=codex; datetime=2026-08-02T00:27:58+08:00
- test/offline-release-smoke-current: pass: filesystem offline blocking gate 从零重打 crypto+filesystem 当前主机制品，6 个 tgz 离线安装、WASM/Node/filesystem/二进制/C++ demo 与前后完整性检查通过; covers=policy/packed-consumer-isolated,policy/native-delivery-release-target,policy/release-evidence-required; tests=tests/sdk/runFilesystemOfflineReleaseSmoke.mjs,scripts/sdk/repro-offline-smoke.mjs,examples/offline-smoke/scripts/verify-offline.mjs; reviewed=codex; datetime=2026-08-01T22:41:54+08:00

### runtimeEvidence [运行时证据]

- test/runtime-resource-matrix-current: pass: Runtime context 3/3、opaque resource contract、WASM/Node/C++ matrix 115/115 通过；resource 负例由真实 create/destroy/cross-instance 调用驱动; covers=policy/grant-lifecycle-fail-closed,policy/provider-profile-controlled,policy/release-evidence-required; tests=tests/framework/CheckOFSNContext.mjs,tests/filesystem/resource-abi/checkResourceContract.mjs,tests/modules/filesystem/check-matrix.mjs; reviewed=codex; datetime=2026-08-01T17:28:02+08:00

### releaseEvidence [发布证据]

- test/filesystem-coverage-sanitizer-current: pass: TS/Node coverage 76.05%/77.77%、C++ Core coverage 82.41%/74.29%，均高于受管门槛；ASAN+UBSAN workload 零报告，release audit 已改为真实执行这些 filesystem gate; covers=policy/release-evidence-required,policy/provider-profile-controlled; tests=scripts/release/coverageFilesystemTs.mjs,scripts/release/coverageFilesystemCpp.mjs,scripts/release/sanitizerFilesystemCpp.mjs; reviewed=codex; datetime=2026-08-01T17:28:02+08:00

### historicalEvidence [历史证据]

- test/module-scoped-release-pack-gate: blocked: 历史 module-scoped release 记录已被当前独立复核推翻；本批次尚未重新证明 packed consumer、完整 native delivery 或 release gate; covers=policy/provider-profile-controlled,policy/release-evidence-required,policy/native-delivery-release-target,policy/packed-consumer-isolated; tests=scripts/sdk/pack.mjs,scripts/sdk/materialize-delivery.mjs,tests/build/check-node-native-delivery.mjs,scripts/release/release-gate.mjs; reviewed=codex; datetime=2026-08-01T16:00:00+08:00
- test/release-gate-provider-profile: blocked: 历史 Provider 8/8、matrix 115/115 与 release gate 记录不能作为当前证据；当前仅有独立 Node/C++ focused lane 通过，完整 release profile 未重跑; covers=policy/provider-profile-controlled,policy/release-evidence-required,policy/native-delivery-release-target,policy/packed-consumer-isolated; tests=tests/modules/filesystem/check-matrix.mjs,scripts/release/release-gate.mjs; reviewed=codex; datetime=2026-08-01T16:00:00+08:00

### historicalEvidenceLifecycle [历史生命周期证据]

- test/grant-lifecycle-phase-1b: pass: context-rebind、destroyed-context 与 filesystem matrix 107/107 通过；C++ lane 不传 destroyed raw context pointer; covers=policy/grant-lifecycle-fail-closed,policy/release-evidence-required; tests=tests/modules/filesystem/check-matrix.mjs; reviewed=codex; datetime=2026-07-29T20:16:18+08:00
- test/package-consumer-native-delivery: pass: fresh install、offline repro、Node native delivery 与 filesystem matrix 通过；不声明 release-ready; covers=policy/packed-consumer-isolated,policy/native-delivery-release-target,policy/release-evidence-required; tests=tests/build/check-independent-install.mjs,scripts/sdk/repro-offline-smoke.mjs,examples/offline-smoke/package.json,tests/build/check-node-native-delivery.mjs,tests/modules/filesystem/check-matrix.mjs; reviewed=codex; datetime=2026-07-29T20:01:44+08:00
- test/grant-resource-lifecycle-first-slice: pass: 首批 grant / resource lifecycle 与 filesystem matrix 98/98 通过；不声明 release-ready; covers=policy/grant-lifecycle-fail-closed,policy/provider-profile-controlled,policy/release-evidence-required; tests=tests/modules/filesystem/check-matrix.mjs; reviewed=codex; datetime=2026-07-29T15:54:06+08:00
- test/plan-created: pass: Plan 0004 已创建并固定 release / consumer 前置范围; covers=policy/release-evidence-required,policy/no-new-public-symlink-api; tests=docs/filesystem/plan/0004-filesystem-release-consumer-closure-plan.md; reviewed=codex; datetime=2026-07-29T15:41:28+08:00
- test/node-native-delivery-current: blocked: 历史记录；storage prebuild 缺失已由较新记录关闭; covers=policy/native-delivery-release-target,policy/release-evidence-required; reviewed=codex; datetime=2026-07-29T15:34:32+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active；本计划定义的 grant、resource、Provider、115 项 matrix、coverage/sanitizer、packed consumer、native delivery、full CI、AIAudit 与正式 filesystem release gate 均已闭合；PlanV1 文档继续作为状态记录，正式 npm 发布与跨仓消费不在本计划范围内。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持当前 release 证据与边界记录；不开放 symlink API、permission bits、目录递归或 npm 正式发布动作。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成 opaque resource ABI、owner-first Core close 恰好一次、Node owner/context external registry+type-tag 跨 addon fail-closed、双资源 C++ SDK fixture 真实 compile/link/run、Runtime grant 调用时判定、受控 Provider、WASM/Node/C++ 115 项 matrix、filesystem coverage/sanitizer、自足 offline consumer、Node native delivery、full CI 23/23（2734.5 秒）与正式 release gate。release gate 执行报告 14/14 gates passed、0 blocking，并绑定执行 commit `c83878c89355e4cd80a4346fdbd1747e5a0d5a88`；后续仅有受管文档同步提交 `102c4cbc`；正式 npm 发布与跨仓消费不在本次授权范围。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 2.4 | 2026-08-02 | 记录当前 checkout release report 14/14 gates passed、0 blocking，并完成 Plan 0004 当前范围状态收口；正式 npm 发布与跨仓消费不在范围内。
- 2.5 | 2026-08-02 | 记录恢复 WSL 驱动器 automount 后 release gate 执行 checkout 的真实结果：14/14 passed、0 blocking，报告与 artifact manifest 绑定 `c83878c89355e4cd80a4346fdbd1747e5a0d5a88`；后续仅有受管文档同步。
- 2.3 | 2026-08-02 | 记录当前 release 脚本与受管 Plan changed-set AIAudit blocking 0；正式 release gate 仍 pending。
- 2.2 | 2026-08-02 | 补齐 release gate 自包含执行顺序、codegen-kit 产物、Linux x64 强制预构建、ELF 校验、WSL 仓库可见性 fail-fast 与宿主输出隔离；focused 契约 19/19 通过，正式 release gate 仍 pending。
- 2.1 | 2026-08-02 | 更新 full CI 23/23（2734.5 秒）、AIAudit blocking 0、owner-first Core close、Node external 防伪与双资源 C++ SDK fixture 当前验收证据；正式 filesystem release gate 仍 pending。
- 2.0 | 2026-08-01 | 收口已改名 filesystem 测试路径与 feature/acceptance `tests=`，保留 AIAudit 和干净 checkout release gate 未完成。
- 1.9 | 2026-08-01 | 闭合自足 offline consumer、Node native delivery 与 full CI，保留 AIAudit 和干净 checkout release gate 收口。
- 1.8 | 2026-08-01 | 闭合 Runtime/resource/Provider 完整 matrix 与 filesystem coverage/sanitizer，保留 consumer、audit 和 release gate 收口。
- 1.7 | 2026-08-01 | 根据当前独立复核撤回 Plan 0004 release-ready 完成声明，标记 grant/resource、consumer、delivery 与 release gate 为 partial/blocked。
- 1.6 | 2026-07-30 | 将 pack、materialize、consumer install 与 node-native-delivery 收敛为 release target 模块门禁，避免 filesystem release 重编非目标模块。
- 1.5 | 2026-07-29 | 记录 Provider release-profile、filesystem release gate 与 115 项 matrix 验收。
- 1.4 | 2026-07-29 | 关闭 grant lifecycle Phase 1b，记录 destroyed context、context rebind 与 grant swap matrix 107/107。
- 1.3 | 2026-07-29 | 记录 offline smoke README / repro 总入口修复与 package consumer 复验。
- 1.2 | 2026-07-29 | 记录 packed consumer、离线 smoke、路径泄漏和 Node native delivery 验收。
- 1.1 | 2026-07-29 | 记录首批 grant / resource lifecycle 切片与 98 项 filesystem matrix 验收。
- 1.0 | 2026-07-29 | 创建 release / consumer 闭环计划，固定 grant 生命周期、Provider profile、consumer smoke 和 release gate 前置范围。
- 0.1 | 2026-07-29 | 创建最小 PlanV1 骨架。
