---
id: ofsl-decision-0002-ofsc-consumes-canonical-filesystem-contract
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: proposed
module: _cross-module
version: "1.3.1"
datetime: "2026-09-28T08:28:24+08:00"
---

# title [OFSC 消费 canonical filesystem/crypto 交付合同]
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

[filesystem 原始编译链跨平台改造计划](../plan/0005-filesystem-original-chain-cross-platform-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

规定 OFSC 6.3 如何消费 OFSL 正式 filesystem/crypto 产物，同时阻止 `@openfsn/ofsl-sync-provider`、手写 identity→symbol 清单、adapter cursor/mode 状态和自定义 manifest 成为第二语义源。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSC 当前冻结 8 个 filesystem identity 与 1 个 SHA-256 identity，但 OFSL active TypeScript 路径为 WASM、Node/N-API target 为 frozen；现有 pack/manifest 也没有已证明的 standalone provider 注册点。上一版方案让 adapter 保存 fd、mode、URI、cursor、文件 bytes 与 SHA chunks，并要求 OFSL 迎合 OFSC 自定义的同名 `ofsl-consumer-manifest@1` 形状，违反唯一主链和单一所有者。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL registry/SDK/pack 维护者、OFSC binding/runtime 维护者、filesystem/crypto 所有者和跨仓验收人员。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本决策只定义消费边界，不批准产品实现。OFSL 拥有 filesystem/crypto 契约、ABI、Core、Provider、SDK 与 canonical manifest；OFSC 拥有 9 identity、Node API 形状降低、host fd token、UTF-8/错误/hex 转换和 V4→V5/runtime。禁止恢复 frozen Node target、引入 FFI/sidecar、创建 standalone 语义包或修改其他模块；loader seam 未证明时 fail-closed。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

**决定：OFSC 只消费 OFSL 原链生成的唯一 filesystem/crypto resource；消费层仅保存宿主 token→opaque handle，不拥有 URI、cursor、文件内容或 SHA 状态。本决策仍为 proposed，不授权产品实现、OFSC 集成或 GO。**

### ownership [所有权]

- 既有 `FileHandleRef` 是唯一公开 filesystem resource；禁第二 handle、SDK 类、ABI family 或 provider package。
- filesystem lifecycle 与既有 `ofsn_file_open/read/close` 只能映射同一 generated envelope；兼容门面无状态。
- envelope 独占 owner/liveness/dependencies；Core payload store 只持 provider object、URI、access、cursor/pending output；禁第二 registry。
- 唯一合同为 RFC-0028 与 Plan0006 `ABI_GREEN` 冻结的 canonical C API；每个权限函数只允许同一 `cSymbol`，不得消费 `_with_auth` 或无 auth shim。C symbol 默认 `ofsn_<subject>_<verb>`；注册 one-shot `ofsn_sha256` 为例外。active composition exact-set 防冲突，追溯 `cSymbol→unit/header/artifact`。
- SHA one-shot 仅无 auth `ofsn_sha256`；streaming 仅映射一个 bounded crypto resource。
- OFSC 仅保存 `hostFd/hashToken → opaque handle`；禁存 URI、mode、cursor、文件副本、SHA chunks/digest/finalized。

### operationMap [调用映射]

| OFSC API | OFSL 唯一资源 | OFSC 允许工作 |
|---|---|---|
| `existsSync/readFileSync/writeFileSync` | canonical 路径操作 | URI/buffer/error 转换 |
| `openSync/readSync/writeSync/closeSync` | 同一 `FileHandleRef` lifecycle 与 I/O | 分配/删除 fd token，复制 buffer |
| `createHash().update().digest()` | 单一 bounded SHA resource | token 与 hex，不缓存 chunks |

read/digest 的 probe/retry 必须由 OFSL prepare/copy/commit 保证不消费状态。当前 context 未证明 revoke/commit 原语时，OFSC write/create-truncate 保持 blocked，adapter 不补状态或回滚。

### delivery [loader 与交付]

1. `consumer-manifest.json` 仅由共享 writer 写；materialize 调用同一 writer；standalone CLI 不证明交付或运行。
2. pack、materialize、parser、asset digest、loader 与 `runtimeExecuted=true` 分别取证。
3. `runtimeExecuted=true` 属 E-OFSC，不是 A1 门槛；同步 loader 缺失只阻塞 OFSC。
4. route/asset/digest/capability 缺失即 fail-closed；Android/iOS 无 receipt 不宣称移动支持。

4. route/asset/digest/capability 缺失时 fail-closed；Android/iOS 无 receipt 不宣称移动支持。
## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| OFSC 消费 canonical 模块产物，薄形状转换 | 是 | 单一语义/交付所有者；可独立验证 | 需先证明 loader 与 pack seam | 唯一符合原始主链和 frozen target 治理的路径 |
| 手写 `@openfsn/ofsl-sync-provider` 保存 fd/cursor/hash 状态 | 否 | 能快速模拟 Node API | 形成第二 resource/Core 与第二 package 真源 | 已造成重复链路，禁止继续 |
| 为 OFSC 恢复 frozen Node/N-API target | 否 | Node 同步调用直接 | 改变全局 target 治理并扩大范围 | 未经独立 RFC 不得实施 |
| 在 OFSC fallback 到 Node fs/crypto | 否 | 开发最省时 | 绕过 OFSL 权限、Provider 和证据 | 与 fail-closed 和消费验收冲突 |
| 扩展 OFSL manifest 写入 OFSC bindings 方言 | 否 | OFSC parser 少改 | 同名 schema 异构、复制 identity SSOT | consumer 应适配 producer 的 canonical manifest |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

OFSL 保持 filesystem/crypto 的唯一语义和交付所有者；OFSC 的 9 identity 仍有单一 registry；adapter 无法悄悄修补 cursor、mode 或 SHA 生命周期；pack、digest 和 runtime 证据可分别验收。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

OFSC runtime 可能暂时没有可用的同步 loader；canonical manifest 与现有 OFSC parser 需要跨仓迁移；fd→opaque handle 映射仍是必要的宿主资源表；在 seam、RFC 和安全门闭合前 6.3 继续 NO-GO。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

A1 先完成 loader/pack 只读追踪和 RED；没有 seam 就提交最小 RFC 而不写桥。fd 表只允许保存数值 token 与 opaque handle，并由测试禁止附加 mode/cursor/URI。OFSC parser 迁移使用 canonical manifest 的 digest/tamper/missing-asset 用例。跨仓修改另获授权，OFSL 文档通过不替代 `runtimeExecuted=true`。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/no-provider-second-source: 禁 standalone package 拥有 filesystem/SHA 语义、ABI、状态机或 manifest writer；bind=feature/canonical-delivery,feature/ofsc-consumer
- policy/single-filesystem-resource: `FileHandleRef` 是唯一公开 resource，禁第二 handle/SDK/ABI family；bind=feature/filesystem-contract,feature/ofsc-consumer
- policy/generated-compat-route: filesystem lifecycle 与既有 file calls 共用 generated envelope，兼容门面无状态；bind=feature/filesystem-core,feature/ofsc-consumer
- policy/c-symbol-exact-set: 默认 `ofsn_<subject>_<verb>`，注册 SHA one-shot `ofsn_sha256` 为例外；active composition exact-set 防冲突并追溯 `cSymbol→unit/header/artifact`；bind=feature/sha256-one-shot,feature/ofsc-consumer
- policy/consumer-state-minimal: OFSC 仅存 token→opaque handle，禁 URI/mode/cursor/file bytes/SHA state；bind=feature/ofsc-consumer
- policy/ofsc-identity-owner: 9 identity 只归 OFSC registry，OFSL manifest 不复制 bindings；bind=feature/ofsc-consumer
- policy/transport-retry-neutral: read/digest probe 或容量不足不消费状态，OFSC 只复制并重试；bind=feature/filesystem-core,feature/sha256-streaming,feature/ofsc-consumer
- policy/destructive-open-stop: 缺可信 revoke/commit 时 OFSC write/create-truncate blocked；bind=feature/filesystem-security,feature/ofsc-consumer
- policy/sha-resource-lowering: 仅无 auth `ofsn_sha256`；A1 先清理后做真实 C ABI RED，streaming 单一 bounded resource；bind=feature/sha256-one-shot,feature/sha256-streaming,feature/ofsc-consumer
- policy/canonical-route: consumer manifest 仅共享 writer 写，交付分门验证；bind=feature/canonical-delivery
- policy/loader-isolated-gate: async WASM loader 不证明同步 seam，禁 Node/FFI/sidecar/fallback；bind=feature/ofsc-consumer
- policy/runtime-proof: A1 不要求运行证明；OFSC 集成须取得 `runtimeExecuted=true` 才算运行证明；bind=feature/ofsc-consumer
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

proposed。RFC-0028 已接受 canonical Context 单符号治理，但 Plan0006 `ABI_GREEN` 与 RFC-0027 仍未闭合；未授权 filesystem A1、产品实现或 OFSC 集成，本决策不授予 GO。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

等待 Plan0006 签发 `ABI_GREEN`，再明确 OFSC 只能消费其冻结的唯一 canonical C API 与原链 resource；后续批准 A1 后对无 auth `ofsn_sha256` 做真实生成链/C ABI RED。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已固定 token-only、唯一 resource、C symbol exact-set/映射追溯、loader 与交付分门。A1 RED、Provider 矩阵、同步 loader 与 `runtimeExecuted=true` 均未完成；本文不宣称实现或 GO。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 2026-09-28 1.3.1：同步 RFC-0028 单符号治理与 Plan0006 ABI_GREEN 前置；OFSC 不消费 `_with_auth` 或兼容 shim，集成仍 NO-GO。
- 2026-09-27 受管纠正：1.2.0 历史 SHA ABI 分轨描述把未发布候选误作正式 ABI，已 superseded、不具规范效力；唯一 canonical v1 C API one-shot `ofsn_sha256` 无 auth，首发 semver `1.0.0`。
- 2026-09-27 1.3.0：写回 GPT-6-SOL 审计；固定 `FileHandleRef` 唯一性、generated compat route、SHA 精确 baseline、destructive-open blocker 与 token-only OFSC 边界。
- 2026-09-27 1.2.0：补新旧 ABI 共用 resource registry、read/digest 重试中立、frozen v1/active v2 SHA 边界及共享 manifest writer。
- 2026-09-27 1.1.0：明确 token→opaque resource、one-shot/streaming SHA、materialize manifest 与 OFSC-only loader blocker；禁止 consumer chunks。
- 2026-09-27 1.0.0：建立 OFSC 消费 canonical OFSL filesystem/crypto 产物的跨仓边界。
