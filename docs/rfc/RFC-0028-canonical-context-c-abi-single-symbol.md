---
id: ofsl-rfc-0028-canonical-context-c-abi-single-symbol
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: accepted
module: root
version: "1.1.0"
datetime: "2026-09-28T11:34:47+08:00"
---

# title [RFC-0028 canonical Context C ABI 单符号切换]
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

[RFC-0020 OFSL v2 分层公共表面不兼容升级](./RFC-0020-ofsl-v2-layered-public-surface-breaking-upgrade.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

冻结权限函数的唯一公开 C ABI：`attributes.requires` 只决定同一 `cSymbol` 是否接收 `const ofsn_context_t* auth`，彻底删除 `_with_auth` 双公开接口、无 context shim 及其兼容测试。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Plan0006 的 live 清单确认 119 项权限函数由 109 项 V2 与 Composite 2、Storage 5、Language 3 项 V1 组成。维护者在 2026-09-28 明确确认目标 OFSL 尚未发布，要求直接删除多余 ABI，不采用兼容模式；本轮另核得本地/部署远程均无 tag，官方 npm registry 查询 OFSL 包均为 E404。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL DSL/Compiler/Generator、C ABI、Native/WASM、SDK/adapter、测试与治理维护者。读者必须据此使用一个 `cSymbol`、一个签名和一个实现体，并区分 canonical ABI 完成、安全隔离完成与正式发布。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本决策只裁定 canonical Context C ABI 命名、Context 参数位置、owner/lifecycle 关系、生产 V2 路由与旧权限兼容面的删除。它部分取代 RFC-0020 的 `_with_auth` 规则，不改变其他 v2 决策；不改变任何 `attributes.requires`，不修改 filesystem DSL/Core/Provider，不新增 Runtime/PAL API，不完成 RFC-0026 安全隔离，也不授权 release/push。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

**已接受决策**：维护者明确授权目标 OFSL 在未发布候选阶段直接删除 `_with_auth`、不保留兼容面。registry/tag 与 npm 查询只能证明未见正式发布，不能穷尽外部源码复制，也不能据此声称无人采用；若出现稳定采用反证，必须停止同版本切换并改走新 major。历史 candidate、receipt、manifest 与 baseline 保持原始字节。

每个公开函数只保留 IDL `cSymbol`。`attributes.requires=[]` 时签名不含 Context；`requires` 非空时，同一 `cSymbol` 的第 0 个参数固定为 `const ofsn_context_t* context`，其余既有参数顺序保持不变，service/resource owner 均无位置例外。`context` 是受保护公开操作保留的隐式参数名；业务参数与该名称冲突时 Compiler MUST fail-fast。

Generator MUST 复用唯一权限链：`ofsn_context_t` / `OfslContext`、共享 `buildContextPermissionChecks` 与 `ofsn_context_has_permission`；全部 `requires` scope 必须在进入 Core 前验证，不得新增第二权限 helper、model 或权限表。`context` 只作为借用参数传递，resource MUST NOT 保存其裸指针。该共享实现与门禁仍待 Plan0006 验收，不因本决策视为已实现。

cleanup 型 `destroy` / `dispose` MUST 使用 `requires=[]`；显式敏感 `close` / `commit` 保留其 `requires`。Filesystem `close` 是需要 Context 的敏感操作例外，资源析构 MUST NOT 隐式调用该操作。owner、liveness、wrong-owner、依赖与 WASM instance 隔离继续复用 RFC-0015 唯一模型。

glue MUST 在 Core 前检查必填指针与 handle，再检查 `context` 并逐项验证全部 scope；拒绝返回 `OFSN_ERR_PERMISSION_DENIED=-9`，不得调用 Core 或提交业务输出。生产 Compiler MUST 显式以 V2 编译 registry 正式 DSL，不得从生成 IDL 反推 profile；V1 只允许显式 synthetic/test fixture，并拒绝 registry 正式源。
## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 同一 `cSymbol` 按 `requires` 决定唯一签名 | 是 | 单一公开 ABI、单一实现和单一权限真源 | 对未发布候选调用方是破坏性迁移 | 符合维护者明确指令并消除双接口歧义 |
| 保留原名加 `_with_auth` 双入口 | 否 | 可暂时兼容旧调用 | 双公开接口、无 auth shim 与授权语义并存 | 目标未发布，无兼容义务，且违反单一真源 |
| 新 major 保留旧面再迁移 | 否 | 适合已发布或稳定采用的 ABI | 形成兼容期和重复投影 | 维护者明确授权未发布候选直接删除且不兼容；若出现稳定采用反证，必须停止并改走新 major |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- C ABI、Native/WASM exports、SDK 与 adapter 对每个业务函数只剩一个可审计名称和签名。
- `attributes.requires` 继续是唯一权限真源，权限变化不再派生第二公开符号。
- owner/lifecycle、授权检查与 Core 语义保持分层，exact-set 与负向扫描可直接 fail closed。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- 当前候选的 header、glue、exports、SDK、adapter、手写 caller 与旧测试必须同批迁移。
- 10 项 V1 合同必须先经正式 DSL→IR/VerifyIRPass→IDL 迁为 V2，不能从旧 header 推导名称。
- 历史候选与当前生成物会出现差异，若错误覆盖旧 receipt 将破坏可追溯性。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- Generator/Compiler/caller 分属互斥 owner，主代理只在输入稳定后统一生成一次，并以配置驱动 exact-set 验收。
- 先保持 owner/wrong-owner/dependent/exception 与 Core-before-reject 保护 GREEN，再建立只因双符号和签名漂移失败的 RED。
- 历史 candidate/receipt/manifest/baseline 保持原字节；新 ABI 使用新 candidate identity，发现发布或稳定采用反证时立即停止并改走新 major。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/canonical-context-single-symbol: 每个公开函数 MUST 仅导出 IDL `cSymbol`；`requires` 非空只改变该符号签名，不得派生 `_with_auth`、wrapper、alias、shim 或 fallback; bind=feature/canonical-context-abi
- policy/requires-single-source: Context 是否存在 MUST 只由 DSL/IDL `attributes.requires` 决定；空数组不接收 Context，非空时仅同一 `cSymbol` 增加 Context，不得建立第二权限表或按模块名推断; bind=feature/canonical-context-abi
- policy/context-position-and-name: 非空 `requires` 时 `const ofsn_context_t* context` MUST 位于参数 index 0，其余参数保持相对顺序且不因 owner 改位；受保护公开操作 MUST 保留参数名 `context`，业务重名 MUST fail-fast; bind=feature/signature-readback
- policy/owner-auth-separation: `ofsn_context_t` MUST 仅作借用授权载体，不得兼作 service/resource owner；owner/liveness/dependency/instance 隔离复用 RFC-0015 唯一模型; bind=feature/owner-lifecycle
- policy/shared-context-permission-chain: Generator MUST 复用 `ofsn_context_t` / `OfslContext`、共享 `buildContextPermissionChecks` 与 `ofsn_context_has_permission`，并在进入 Core 前校验全部 scope；不得新增第二 helper/model/权限表；实现与门禁待 Plan0006 验收; bind=feature/permission-enforcement
- policy/borrowed-context-lifecycle: resource MUST NOT 保存借用的裸 Context；cleanup 型 `destroy` / `dispose` MUST 使用 `requires=[]`，显式敏感 `close` / `commit` 保留其 `requires`；filesystem `close` 例外不得由析构隐式调用; bind=feature/owner-lifecycle,feature/permission-enforcement
- policy/core-before-reject: glue MUST 在调用 Core 前完成必填指针、handle、Context 与全部 scope 校验；拒绝返回 `OFSN_ERR_PERMISSION_DENIED` 且不得提交业务输出; bind=feature/permission-enforcement
- policy/production-v2-only: production Compiler MUST 从 registry 与正式 DSL 显式选择 V2，MUST NOT 从生成 IDL 反推 profile；V1 仅限显式 synthetic/test fixture; bind=feature/production-v2
- policy/unpublished-cutover: 本次仅切换未发布候选面；旧 evidence 保持原字节，新 ABI 使用新 candidate identity，出现发布或稳定采用反证时 MUST 停止同版本删除; bind=feature/candidate-evidence
- policy/security-claim-ceiling: `ABI_GREEN` MUST NOT 被表述为 RFC-0026 安全隔离、filesystem 产品、OFSC 或 release GO; bind=feature/acceptance

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted；维护者已明确授权未发布候选直接删除且不采用兼容模式。该决定只解除 ABI 切换的治理阻塞，不代表代码已实现、测试已通过或已发布。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按 RFC-0028 将 active 规则同步为 `requires` 非空时同一 `cSymbol` 的参数 index 0 使用保留名 `context`，并由 Plan0006 继续推进代码、测试、生成与 ABI 验收。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

G0-V 的 registry/tag 与 npm 证据仅表明未见正式发布，不能穷尽外部源码复制；切换授权来自维护者明确指令。若出现稳定采用反证，必须停止同版本切换并改走新 major。Plan0006 仍有 10 项 V1 未迁入生产 V2，canonical RED、代码、生成与 `ABI_GREEN` 均待验收；历史 candidate/receipt/manifest/baseline 保持原始字节。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1.0 | 2026-09-28 | 明确参数 index 0 与保留名 `context`、唯一权限链和借用生命周期；校准未发布证据上限及稳定采用反证转 major 的处置。
- 1.0.0 | 2026-09-28 | accepted | 接受 canonical Context C ABI 单符号规则，部分取代 RFC-0020 `_with_auth` 决策；冻结 Context/owner 位置、生产 V2 路由、无兼容层与声明上限。
