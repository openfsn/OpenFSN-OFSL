---
id: ofsl-rfc-0027-filesystem-original-chain-resource-contract
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: proposed
module: _cross-module
version: "1.4.1"
datetime: "2026-09-28T08:28:24+08:00"
rfc: "0027"
title: filesystem-original-chain-resource-contract
created: "2026-09-27"
owners: OpenFSN
approvers: OFSL-maintainer
triggers: none
related_prs: none
supersedes: none
superseded_by: none
---

# title [filesystem 原始主链资源与 SHA-256 状态分离合同]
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

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[filesystem 原始编译链跨平台改造计划](../_cross-module/plan/0005-filesystem-original-chain-cross-platform-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

拟在维护者接受后受控替代 RFC-0025：filesystem resource 回到原始主链；唯一 canonical v1 SHA one-shot 为无 auth 的 `ofsn_sha256`，多次 update/digest 若为 exact-set 所需，只能由一个 bounded crypto resource 承载。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

live DSL 将 `Crypto.sha256(data)` 绑定到 `ofsn_sha256`，live IDL 的 `requires` 为空；它是无 auth one-shot。更早 candidate 是否构成外部承诺须由 Plan0006 G0-V 的发布/采用证据决定，本 RFC 不再用本地 tag 或“历史候选”单独推定。filesystem request/ABI 无法承载 mode/position、consumer 状态机又会复制生命周期；增量 hash state、resource owner 与授权 context 是三个不同概念。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL filesystem、crypto、Runtime/PAL、Compiler/Generator、C ABI/SDK、Native/WASM、pack 维护者及 OFSC 消费端负责人。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本 RFC 只覆盖 filesystem add-only resource、相关 Generator/C ABI/Core/Provider/交付链、canonical SHA one-shot `ofsn_sha256` 与 exact-set 确认必需时独立交付的 bounded SHA resource；其他 crypto/模块、Runtime/PAL 公共面、frozen target、manifest major/backend 与 release 不改。RFC-0028 已冻结未发布候选的 canonical Context 单符号和无兼容切换；Plan0006 仍须先完成 Compiler/Generator/caller 与 `ABI_GREEN`。本文不预定下一候选版本，也不改变 RFC-0026 的已发布 ABI 或安全门。缺可信 owner 或安全原语即阻塞并另立 RFC。只有本 RFC accepted 后才原子 supersede RFC-0025；此前产品开发暂停。
## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

**提议：仅扩展既有 `FileHandleRef`；唯一公开面服从 RFC-0028 canonical C API，不保留旧权限 ABI 兼容门面；唯一 SHA one-shot 为无 auth 的 `ofsn_sha256`，bounded SHA streaming 仅在 exact-set 确认需要后独立治理。**

### abiBoundary [ABI 边界]

| 对象 | 合同 | A1 证据 |
|---|---|---|
| C API | 服从 RFC-0028 的唯一 `cSymbol`；不保留 `_with_auth`、contextless shim 或旧 SDK 方法 | 记录 DSL/IDL、头文件、导出与消费者 |
| SHA | 唯一无 auth one-shot `ofsn_sha256` | 先清理，再以真实生成链+C ABI标准向量形成 RED |
| 命名 | 默认 `ofsn_<subject>_<verb>`；`ofsn_sha256` 是注册例外 | active composition exact-set；追溯 `cSymbol→unit/header/artifact` |
| filesystem | 唯一公开 `FileHandleRef` | 记录旧 `open/read/close` 到 lifecycle 的映射/RED；不要求修复 |
| streaming | 单一 bounded crypto resource | 验证 create/update/digest/destroy、quota、两阶段 digest；OFSC 不缓存 |

A1 先证明既有 lifecycle/owner/exception 保护 suite GREEN，再做真实 SHA 与 filesystem canonical RED；只记录 baseline/失败，不做产品修复，且不得把旧 anchor 回归算作新 RED。

### resourceLowering [资源 lowering]

anchor 绕过 lifecycle、envelope 只持 token 等 findings 是历史快照，G-1/A1 在精确基线上重核。获授权的 B-C 必须服从 RFC-0028 与 Plan0006 G0-3A：service/resource owner 与借用 auth 分离，create/op/destroy、shutdown/liveness/wrong-owner 和 Native/WASM instance isolation 使用唯一 generated envelope 合同；Core store 只持 Provider payload，无第二 registry。现有公共面不能表达 owner 时停下另立 Runtime/PAL RFC；禁 filesystem 名称特判。

### filesystemSemantics [资源语义]

read/digest 按 prepare→check/copy→commit；probe/`BUFFER_TOO_SMALL` 不消费状态，成功复制只提交一次，缺 commit hook 即停。短写=`OFSN_OK+count`，non-OK 零提交。handle 锚定 provider object；close 失败可重试，revoke cleanup 不提交。

### destructiveOpen [破坏性打开]

A1 重核可信 generation/revoke/commit 原语；缺失则 write/create-truncate 和 OFSC 6.3 blocked，公共 Runtime/PAL 面另立 RFC。Provider 私有；Windows/POSIX/WASM 分别取证。

### deliveryBoundary [交付边界]

manifest 仅共享 writer 写；pack、materialize、parser、digest、loader 分验。`runtimeExecuted=true` 仅属 E-OFSC，非 A1 门槛；缺同步 loader 只阻塞 OFSC。
## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| add-only filesystem resource + one-shot 修复 + 独立 bounded SHA 工作包 | 是 | 单一主链、无旧权限兼容面、无 consumer 状态机 | 跨 DSL/Core/Provider/SDK 验收较多 | 覆盖通用库与 exact-set，同时不把 streaming 耦合进 filesystem 主批次 |
| adapter 保存 mode/cursor/file/hash chunks | 否 | 初期代码少 | 第二 resource/Core、内存无界、跨消费者漂移 | 违反 P4/P7/P15 |
| 原位扩展旧 request/symbol | 否 | 表面 API 少 | ABI layout/语义破坏 | 不满足 only-add |
| 只用 one-shot 模拟多次 update | 否 | 不增 crypto resource | OFSC 必须缓存 chunks，形成第二生命周期 | exact-set 不允许 |
| 给 `ofsn_sha256` 增加 auth context | 否 | 沿用当前 wrapper | 纯函数被无关权限阻断 | auth context 与 hash state 概念错误 |
| 恢复 Node/N-API 或 FFI/sidecar | 否 | 易接同步 API | 违反 frozen target 或产生旁路 | loader 缺口单独治理 |
| 只保留整文件路径 I/O | 否 | 无 resource | 不能正确表达 cursor、position、rename 与局部写 | 不满足通用 filesystem |
## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

filesystem 只保留一个 `FileHandleRef`/SDK resource 和一个 generated lifecycle；旧权限 ABI、contextless shim、fallback 与旧 SDK 方法全部退出 current/staged 活动面。Core payload、SHA streaming 与 OFSC token 各自只有一个状态 owner，auth 不兼任任何 owner。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

当前 Generator anchor 顺序、`uint64_t` payload 模型和 Core 状态存储未证明能满足单 lifecycle authority，公共 header 也未表达统一 service/module owner；context 仅见静态权限/expiry/revoked 信息，尚未证明 trusted issuer、generation、可变撤销或原子 commit。两阶段 output commit、零提交 write、真实 Provider 和同步 loader 均可能阻塞后续实施。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

G0 只修合同，并先完成 RFC-0026 对账：证明旧面未发布/未采用才允许无兼容切换，否则改走新 major/显式版本迁移。维护者接受后先完成 dirty 基线保护和既有 suite GREEN，A1 再建 ABI baseline 与归因明确的失败测试。任一 RED 证明需第二 resource、手写 symbol、名称特判、第二 registry、公共 Runtime/PAL 扩张或旁路 loader 时立即停止并另立 RFC。各 GREEN/GO 分别判定；RFC-0027 accepted 前保持 `supersedes:none`，RFC-0025 仍 accepted。
## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### governanceAndAbiRules [治理与 ABI 规则]

- policy/prospective-supersession: RFC-0027 仅在维护者 accepted 后原子 supersede RFC-0025；bind=feature/governance
- policy/rfc0028-canonical-prerequisite: filesystem 只能消费 RFC-0028 与 Plan0006 `ABI_GREEN` 冻结的单一 `cSymbol`；不得恢复 `_with_auth`、无 auth shim 或第二权限映射；bind=feature/governance,feature/filesystem-contract
- policy/a1-not-product: A1 仅 baseline/RED；anchor 修复属 B-C，`runtimeExecuted=true` 属 E-OFSC；bind=feature/governance
- policy/single-filesystem-resource: `FileHandleRef` 是唯一公开 filesystem resource；bind=feature/filesystem-contract
- policy/c-symbol-exact-set: 默认 `ofsn_<subject>_<verb>`，one-shot `ofsn_sha256` 为注册例外；active composition exact-set，追溯 `cSymbol→unit/header/artifact`；bind=feature/sha256-one-shot,feature/ofsc-consumer
- policy/abi-baseline-first: G-1 先保持保护 suite GREEN；A1 再以真实生成链+C ABI 标准向量对无 auth `ofsn_sha256` 和 filesystem 做归因明确的 RED；bind=feature/filesystem-contract,feature/sha256-one-shot
- policy/generated-canonical-lowering: filesystem lifecycle 与业务调用共用唯一 generated envelope，current/staged 不保留旧权限 ABI 兼容门面；bind=feature/filesystem-contract,feature/filesystem-core
- policy/owner-auth-separation: service/resource owner 与借用 auth 分离；owner 合同缺失时停止并另立 Runtime/PAL RFC；bind=feature/filesystem-contract,feature/filesystem-core

### behaviorAndDeliveryRules [行为与交付规则]

- policy/single-lifecycle-authority: envelope 独占 owner/liveness/dependencies，Core store 只持 payload；bind=feature/filesystem-core
- policy/transport-commit: read/digest prepare/copy/commit；probe/容量不足不消费；bind=feature/filesystem-core,feature/sha256-streaming
- policy/write-commit: 短写 `OFSN_OK+count`，non-OK 零提交；bind=feature/filesystem-core
- policy/file-identity-close: handle 锚定 provider object；close 可重试，revoke 不提交；bind=feature/filesystem-core
- policy/provider-private-only: Provider 私有；Runtime/PAL 公共 ABI 另立 RFC；bind=feature/filesystem-core,feature/cross-platform
- policy/destructive-open-stop: 缺可信 revoke/commit 时 write/create-truncate 与 OFSC blocked；bind=feature/filesystem-security,feature/ofsc-consumer
- policy/per-io-auth: 每次 I/O 在 Core 前重验；Core 不持 context；bind=feature/filesystem-security
- policy/sha-state-separation: `ofsn_sha256` 无 auth；streaming 若被 exact-set 要求，仅以独立工作包交付一个 bounded crypto resource；bind=feature/sha256-one-shot,feature/sha256-streaming
- policy/security-claim-ceiling: filesystem 功能通过不等于生产安全；`SECURITY_GREEN` 依赖 RFC-0026 可信身份、可变撤销、原子提交和攻击反例；bind=feature/filesystem-security,feature/ofsc-consumer
- policy/consumer-manifest-writer: manifest 仅共享 writer 写，交付分门验证；bind=feature/canonical-delivery,feature/ofsc-consumer
- policy/ofsc-seam-isolated: 同步 seam 缺失只阻塞 OFSC，禁 Node/FFI/sidecar/fallback；bind=feature/ofsc-consumer
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

proposed / filesystem NO-GO。RFC-0028 已接受 canonical Context 单符号治理，A0 保护基线已 GREEN；但 Plan0006 production V2、Generator/caller、单次生成与 `ABI_GREEN` 未闭合。RFC-0025 仍 accepted，RFC-0027 保持 `supersedes:none`；未授权 filesystem A1 或产品实现。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

等待 Plan0006 完成 RFC-0028 实施并签发 `ABI_GREEN`，再由维护者单独接受本合同并启动 filesystem 产品 RED。A1 不修产品；anchor 修复属 B-C，`runtimeExecuted=true` 属 E-OFSC，生产安全另依赖 RFC-0026。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

live DSL/IDL 均绑定 `Crypto.sha256`→`ofsn_sha256`，IDL `requires` 为空。默认 C symbol 为 `ofsn_<subject>_<verb>`，该 one-shot 是注册例外；active composition exact-set 并追溯 `cSymbol→unit/header/artifact`。本次只改合同；RED、产品修复、平台/OFSC 运行与 GO 均未证明。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 2026-09-28 1.4.1：同步 RFC-0028 accepted 单符号治理与 A0 GREEN；Plan0006 ABI_GREEN 前 filesystem 产品仍 NO-GO。
- 2026-09-28 1.4.0：消除旧 ABI 兼容门面歧义；增加版本五轴、dirty 基线保护、owner/auth 分离、安全 claim ceiling，并把 SHA streaming 拆为 exact-set 驱动的独立工作包。
- 2026-09-27 受管纠正：1.3.0 历史项将未发布候选误作正式 SHA ABI 基线，已 superseded，不具规范效力；唯一 canonical v1 SHA one-shot 为无 auth `ofsn_sha256`，首发 semver `1.0.0`。
- 2026-09-27 1.3.0：写回 live-source NO-GO；固定既有 `FileHandleRef` 唯一性、v1/v2 SHA 精确基线、generated compat lowering、single lifecycle authority、output commit 与 Runtime/Provider 停止门。
- 2026-09-27 1.2.0：补单一 registry 迁移、两阶段 read/digest、写入/close/identity、revoke/truncate、Runtime/PAL 边界及共享 manifest writer。
- 2026-09-27 1.1.0：写回治理、truncate、所有权、I/O 语义、SHA 状态分离及 materialize/loader 审计 findings；补 RFC 机器字段。
- 2026-09-27 1.0.0：提出 filesystem 原始主链 add-only resource 和 one-shot SHA 修复合同。
