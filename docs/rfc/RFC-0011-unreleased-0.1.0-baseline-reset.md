---
id: ofsl-rfc-0011-unreleased-0-1-0-baseline-reset
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: accepted
module: root
version: "1.1"
datetime: "2026-07-19T10:22:00+08:00"
rfc: "0011"
title: unreleased-0.1.0-baseline-reset
created: "2026-07-19"
owners: owner
approvers: owner
triggers: abi_breaking
related_prs: none
---

# title [未发布 0.1.0 基线一次性重置]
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
| `featureList` | 决策关联功能 |
| `acceptanceRecords` | owner 确认与实施验收 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[META-Governance-Release](../architecture/META-Governance-Release.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

为尚未对外交付的 OFSL `0.1.0` 冻结唯一首发兼容基线：允许受管 workflow 用真实 Botan 合同替换历史开发期 mock 基线，同时保留旧哈希和 Git 历史。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前 `baseline/{idl,abi}/0.1.0` 早于 Botan 真实语义迁移，live checkout 的 `Crypto.encrypt/decrypt` 已改为 payload AES-256-GCM 合同。owner 于 2026-07-19 明确确认 `0.1.0` 尚未发布并授权收尾提交 push。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL release、Compiler、Generator、C API、crypto、SDK 与依赖 OFSL 的 OFSC 维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本决策只允许首次公开发布前重建 `0.1.0` 的 IDL、C API symbols、WASM exports 与 Botan checksum；不降低 release gate、不恢复旧 mock、不宣称正式 release。重置后基线立即恢复 add-only。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

**核心结论**：采用一次性 pre-release baseline reset。必须先通过 Botan matrix 与 focused tests，再使用 `node scripts/release/extract-baseline.mjs 0.1.0 --reset-unreleased --decision RFC-0011` 和受管 checksum 更新命令生成锚点；旧基线仅保留于 Git 历史与审计哈希，重置后不得再次覆盖。

重置前审计锚点：

| 文件 | SHA-256 |
|---|---|
| `baseline/idl/0.1.0/crypto.json` | `8ceb6748f8d14a68d92a9d21a96af307a46fb2b89f61d6dd297f350afd0825bd` |
| `baseline/abi/0.1.0/crypto/c_api_symbols.json` | `60263245139eaf0a964f36838dd7513792ce8724b3d4801dd5984d799d2cbf26` |
| `baseline/abi/0.1.0/crypto/wasm_exports.json` | `044a40e2d31be8888ff5a8af9543de4a2308ebb5939cc89e201f51ded79f4a47` |
| `tests/modules/crypto/botan-migration-baseline-checksums.json` | `5833a72491d6b819fa3695b8dd9297668ab17f0a196242613b57ad57a7a9b32b` |

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 一次性重置未发布 `0.1.0` | 是 | 冻结真实 Botan 合同 | 需高风险审计 | 符合未发布事实 |
| 恢复旧 mock | 否 | 可过旧 diff | 不安全且掩盖行为变化 | 违反稳定目标 |
| 直接升 `0.2.0` | 否 | 不覆盖旧目录 | 制造虚假公开版本历史 | 仅已交付时需要 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- OFSC 获得真实 Botan 首发合同，development unblock 不再受 mock baseline 阻塞。
- release gate 继续强制显式 baseline，后续 breaking 可被阻断。
- 旧基线可由 SHA-256 与 Git 历史追溯。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- 重置会修改高风险 `baseline/**` 与 checksum 文件。
- 若验证不足，可能把失败实现冻结为首发锚点。
- 本地通过仍不能覆盖跨平台 release required lanes。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- release 维护者只用受管脚本生成并审查完整 diff。
- 先运行 focused/full CI 与 matrix，全部通过后才冻结。
- 计划 0018 继续区分 baseline、consumer、release candidate 与正式 release。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/unreleased-precondition: 仅当 owner 明确确认 0.1.0 从未对外交付时允许重置; bind=feature/pre-release-baseline-reset
- policy/workflow-generated-only: baseline 与 checksum 必须由仓库正式命令生成，禁止手改 JSON; bind=feature/pre-release-baseline-reset
- policy/verify-before-freeze: Botan matrix 与 focused checks 必须先通过，再执行基线生成; bind=feature/pre-release-baseline-reset
- policy/one-time-reset: 重置后的 0.1.0 baseline 立即恢复 add-only，后续 breaking 走新 major 与 accepted RFC; bind=feature/pre-release-baseline-reset
- policy/evidence-level-preserved: baseline compatible 不等于正式 release，required gate 未全过时状态保持 pending 或 blocked; bind=feature/pre-release-baseline-reset

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted / implemented；owner 已确认未发布事实，baseline 已由受管脚本完成唯一一次重建并恢复不可覆盖。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持重建后的 `0.1.0` add-only；继续完成 0017 与 required release gate，未闭合前不得宣称正式 release。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

baseline 覆盖保护和 Botan EOL canonical tests 12/12、`ci:plan0017` 18 stages、WASM browser 与 smoke 48/48 通过；重建后 `diff-baseline.mjs 0.1.0` add-only、Botan lock 通过。完整 CI、audit、consumer 与 push 证据仍按各自状态记录，正式 release pending。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1 | 2026-07-19 | 记录受管 reset、add-only diff 与 Botan lock 证据，并恢复 baseline 不可覆盖。
- 1.0 | 2026-07-19 | owner 确认 `0.1.0` 未发布，批准一次性 pre-release baseline reset。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/pre-release-baseline-reset: done: focused 验证通过后，正式脚本已重建 baseline/checksum，add-only diff 与 Botan lock 通过，后续覆盖默认拒绝; type=config; files=baseline/idl/0.1.0,baseline/abi/0.1.0,tests/modules/crypto/botan-migration-baseline-checksums.json; tests=scripts/release/diff-baseline.mjs,tests/crypto/checkBotanBaselineLock.mjs,tests/release/baselineExtractionSafety.test.mjs

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc-0011-baseline-reset: pass: release safety tests 12/12，受管脚本完成 reset，随后 diff add-only、Botan lock 通过；不覆盖完整 CI、consumer 或正式 release; covers=policy/workflow-generated-only,policy/verify-before-freeze,policy/one-time-reset,policy/evidence-level-preserved; reviewed=Codex-main; datetime=2026-07-19T10:22:00+08:00
- test/rfc-0011-owner-decision: pass: owner 明确确认 0.1.0 尚未发布并授权先收尾提交 push；本记录只批准一次性预发布基线重置，不声明实现、CI 或 release 通过; covers=policy/unreleased-precondition,policy/one-time-reset,policy/evidence-level-preserved; reviewed=owner; datetime=2026-07-19T09:18:07+08:00
