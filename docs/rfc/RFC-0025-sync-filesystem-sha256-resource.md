---
id: ofsl-rfc-0025-sync-filesystem-sha256-resource
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: accepted
module: _cross-module
version: "1.0.7"
datetime: "2026-09-27T03:51:00+08:00"
rfc: "0025"
title: sync-filesystem-sha256-resource
created: "2026-09-23"
owners: OpenFSN
approvers: OpenFSN
triggers: none
related_prs: none
supersedes: none
superseded_by: none
---

# title [同步文件 I/O 与 SHA-256 增量资源合同]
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

[crypto 全量替换路线图 Batch 8](../crypto/plan/0007-ofsl-crypto-full-replacement-roadmap.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本 RFC 为 OFSC 6.3 冻结的同步文件系统与 SHA-256 增量消费面补齐 OFSL 合同，规定现有 FileHandleRef 的真实同步 Provider、游标/绝对位置语义、SHA-256 context 生命周期、ABI 只增不改和可消费 package/manifest route。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前 filesystem DSL 已有 FileHandleRef 与 open/read/close，以及 readFile/writeFile/exists；但 Core 的 read 每次从 provider 重新读取完整文件再返回前缀，没有持久句柄 cursor，生产 osfile provider 映射也尚未形成已验证的 consumer route。crypto 现有 SHA-256 为 one-shot；docs/crypto/plan/0007 的 Batch 8 已要求 resource + Generator RFC 后才能实现 streaming。调用方冻结的 6.3 required exact-set 包含 existsSync/readFileSync/writeFileSync/openSync/readSync/writeSync/closeSync 与 createHash('sha256').update(bytes).digest('hex')，不得缩减。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

filesystem、crypto、Runtime/PAL、Compiler/Generator、SDK、package manifest、测试和消费端维护者，以及负责 OFSC 6.3 接受性复核的维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

范围限于既有 filesystem 与 crypto 契约单元的 add-only 扩展和当前缺失的真实 Provider/package route。必须保留现有 FileHandleRef/open/read/close、one-shot SHA-256 与所有已 accepted API/receipt。本批不新增业务模块依赖边、跨模块 resource、第二 crypto backend、任意宿主绝对路径、Node frozen target、目录递归、symlink API、Cipher streaming 或 release 声明；这些是 RFC-0025 的范围控制，不代表永久禁止后续独立提案。本 RFC 已接受，但在 RFC-0020 G2、SPEC/registry 与实施计划同步前不得修改 DSL、ABI、Generator、Core、SDK、manifest 或候选。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

本 RFC 为 OFSC 0038 第 96 节冻结的 6.3 消费面补齐 OFSL 能力。核心结论是保留既有 DSL/IDL/C ABI 与 open/read/close 契约；每项新增同步入口必须通过新 DSL/IDL declaration 和经 registry 批准的独立 ABI entry 承载。不得修改旧布局、旧符号或旧语义。治理裁定已完成；SSOT 同步、实现和验收仍为 pending。

既有公开 DSL OpenFileRequest{uri}、IDL/C ABI 对应布局及 ofsn_file_open 符号保持不变；不得给该 request 原位增加 mode，也不得令旧符号承载新签名或新含义。既有 open/read/close 行为及 one-shot readFile/writeFile、SHA-256 API/ABI 均保持原义。6.3 required exact-set 仍包括 existsSync、readFileSync、writeFileSync、openSync、readSync、writeSync、closeSync 与 createHash('sha256').update(bytes).digest('hex')；不得缩减、以 provider-smoke 代替真实消费，或据此宣告 GO。

openSync 的模式、readSync/writeSync 的 buffer offset/length、position/cursor 等新增调用语义，须由新增 DSL/IDL declaration 及其各自新生成、独立登记的 ABI entry 表达。SDK facade 可按获批 mapping 将消费 API 路由到这些新 entry，但不得更改、重载或重映射 ofsn_file_open 等既有符号。Core 可以使用独立的内部 request 表达实现所需参数；该内部类型不构成对公开 OpenFileRequest{uri}、IDL 或 ABI 的扩展，也不得泄漏为其新布局。

新增 entry 的 publicOwner、subject、verb、C symbol、package identity、Native route、ABI/package semver、releaseVersion 与 manifest 绑定已由 Plan0004 G0-1 至 G0-8 批准；registry/SSOT 注册和生成尚未实施。完成权威注册、生成和运行验收前，相关同步 API 的真实调用路由保持 pending/NO-GO。

新入口仍须遵守本 RFC 提议的授权 URI、context/grant 重验、root confinement、资源生命周期和 candidate 证据合同。既有 open/read/close 的调用方可继续使用其现行契约；任何新 mode、范围或位置能力均只能通过前述新增声明和独立 ABI entry 引入。SHA 增量 update/digest 亦须待其 public binding 经 registry 批准后才能实现或作为真实 provider 证据。

本节及相关 additionalContracts 均为已接受条款。所需 registry 与权威 SSOT 完成同步之前，不得修改 DSL、IDL、ABI、Generator、Core、SDK、manifest 或候选；接受本身也不证明 OFSC 6.3 已交付或通过验收。

### consumerManifestDecision [消费者机器合同准入]

2026-09-24 源码核对：OFSL manifest 输出 modules/packages/routes/assets；OFSC 要求 provider/releaseId/bindings 并固定包名 `@openfsn/ofsl-sync-provider`。两者同用 `ofsl-consumer-manifest@1` 却不兼容，硬编码不构成包身份批准。

Gate 0 已冻结唯一 Schema 权威、版本兼容策略、package/entry、API/route/ABI、ownership 与 source/artifact digest，并明确 parser 迁移；BindingRegistry 仅派生权威输入。实现与证据要求详见 [Plan0004](../_cross-module/plan/0004-ofsc-6-3-sync-filesystem-sha256-plan.md)。
## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 复用 FileHandleRef 并补全同步文件 ABI 与 SHA-256 context，完整交付冻结 exact-set | 是 | 旧合同兼容；满足真实消费与分块验证 | 需要跨 Core、Generator、SDK 和 route 实施 | 与 OFSC 0038:96 exact-set 一致，作为唯一提案 |
| 缩减 required API 或延期部分能力 | 否 | 初期工作量较少 | 消费者不能完成 6.3 既定用例 | 违反冻结 exact-set，不能 GO |
| 以 provider-smoke/one-shot 模拟真实句柄和增量哈希 | 否 | 可快速得到局部信号 | 无法验证真实 package route、cursor、offset 和多块状态 | 证据不覆盖 consumer 行为 |
| 在 OFSC 实现基础文件访问与哈希 | 否 | 可绕过 OFSL route 缺口 | 产生重复实现，破坏职责边界 | 基础能力必须归 OFSL，OFSC 只消费正式 route |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

对齐冻结的 OFSC 6.3 消费面；复用 FileHandleRef 与既有 SHA 后端；URI/grant/context 在 provider 与真实包消费者中保持可审计；旧 accepted 合同和 one-shot ABI 不变。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

需要为文件句柄补 cursor、随机位置与写传输语义，为 SHA 后端增加上下文生命周期；涉及 Core、DSL、Generator、SDK、manifest 与隔离 consumer 验收。实现与 required 证据未闭合前，6.3 不可 GO。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

拆分实现批次并运行针对性检查，但所有 required 函数仍属于同一个 6.3 acceptance exact-set；未齐不 GO。只使用新版本号、新 source/candidate、manifest route、receipts 和 digest；冻结旧候选及历史 accepted 记录不重算、不覆盖。实现从已接受合同及完成同步的 SSOT 出发。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/only-add: 保留 OFSC 0038:96 全部同步 filesystem 与增量 SHA required API；不得缩减；bind=feature/fs-sync-io,feature/sha256-streaming,feature/ofsc-6-3-acceptance
- policy/handle-compat: 复用 FileHandleRef 和既有 open/read/close，旧符号与语义保持不变；bind=feature/fs-sync-io
- policy/native-route: OFSC TypeScript source APIs 必须经 Generator 登记的 active TS/cpp_sdk route 到 Native C ABI 或真实 Browser WASM；Node/N-API target 仍 frozen，禁止 host-fs 或 Node 专属 fallback；manifest 绑定版本、symbols 与 artifact digest；bind=feature/generated-routes
- policy/path-context-grant: path 必须是相对唯一 invocation base URI 的虚拟路径；拒绝 host absolute/drive/UNC/scheme。当前 OFSL context 必须有效；handle 绑定 owner/URI/grant，每次 I/O 重验；appfile 只读、datafile 限定根、osfile 需匹配显式 grant；bind=feature/fs-sync-io
- policy/io-position-mode: offset 为 buffer 偏移，position 为文件绝对偏移，null position 推进 cursor；openSync('w') 仅在授权且安全打开后 truncate；existsSync 对 missing/denied 返回 false 且不泄露路径；bind=feature/fs-sync-io
- policy/provider-race: Provider 使用授权 root handle 锚定 resolve/open 与 I/O，默认拒绝 symlink/reparse；禁止 check-then-reopen 路径。竞态测试覆盖链接替换、越界读写/truncate 与 revoke/I/O 顺序；bind=feature/fs-sync-io
- policy/hash-lifecycle: SHA context 为 crypto-owned resource；public facade 不加 destroy；digest/error 释放，Native RAII 回收 abandoned context，owner destroy 最终兜底，不用 finalizer。冻结每 owner 有限 active limit 与稳定溢出错误；bind=feature/sha256-streaming
- policy/hash-supersession: 实施前同步 RFC-0020 G2、Plan0003 hash matrix/non-goal/policy、Spec0001 bulkInputRequirements 与 closed verb registry；仅登记 SHA-256 update/digest 例外，不开放文件 hash、其他算法/stream、跨模块 resource、第二 backend 或 Node target；bind=feature/sha256-streaming,feature/generated-routes
- policy/no-go: 完整 exact-set、真实 route、隔离 package consumer 和新候选证据通过前，6.3 保持 NO-GO；bind=feature/ofsc-6-3-acceptance

### miniappSecurityRules [小程序安全规则]

- policy/ofsl-identity-not-os-user: OFSL identity/capability 必须由可信 Runtime 签发并绑定 owner、URI、verb 与生命周期；Windows SID、PID、进程名、自报 ID 和调用方自建 scope context 均不得作为授权证明；bind=feature/fs-sync-io,feature/ofsc-6-3-acceptance
- policy/miniapp-isolation-dependency: 同 SID 非同 OFSL identity 的进程必须按不可信处理；已接受 Runtime/PAL 安全合同的 Native Broker/OS 隔离、resource owner 绑定与攻击向量未闭合前，安全验收和产品保持 NO-GO；bind=feature/rfc-approval,feature/fs-sync-io,feature/ofsc-6-3-acceptance
- policy/value-only-file-hash-composition: 文件哈希只能由 TS SDK/消费者按值组合 filesystem bytes 与 crypto SHA context；禁止跨模块 resource、filesystem 内复制 SHA 实现或新增未批准依赖边；bind=feature/fs-sync-io,feature/sha256-streaming,feature/generated-routes

### additionalContracts [6.3 消费合同补充]

- policy/base-uri-explicit: path 仅为虚拟相对路径，以唯一 canonical FileSystemUri base 解析；禁 cwd、盘符、UNC、绝对路径、输入 scheme 和 host-path 推断；base 来源未治理前 fail closed; bind=feature/fs-sync-io,feature/ofsc-6-3-acceptance
- policy/grant-revalidate: handle 固定 owner/URI/grant；每次 I/O 与 close 重验当前 context、grant 有效期和 URI；撤权、过期、销毁或 context 重绑后拒绝，handle 不跨 context; bind=feature/fs-sync-io
- policy/abi-layout-add-only: accepted C symbol、IDL declaration 和 ABI struct layout 不得原位增字段或改义；新 mode/range/position 由新 DSL/IDL declaration 及生成 ABI 承载; bind=feature/fs-sync-io,feature/sha256-streaming,feature/generated-routes
- policy/public-binding-closed: required 调用由 approved registry 唯一映射 publicOwner/subject/verb/C symbol，manifest 再绑定 unit、package/ABI version、route 和 artifact digest；G0 已批准 update/digest，registry/SSOT 同步和生成完成前保持 pending; bind=feature/generated-routes,feature/sha256-streaming
- policy/windows-root-confinement: Windows Provider 从授权 root handle 解析并 I/O，禁 check-then-open；reparse/symlink/junction 竞态须证明 root 外文件未被读写；hard-link 拒绝/允许语义获治理前不接受; bind=feature/fs-sync-io
- policy/hash-owner-lifecycle: crypto owner 在 digest、失败清理、owner destroy 时恰好释放 context，并回收未 digest context；禁 finalizer-only 和未登记 destroy verb；active limit/overflow error 须先获批; bind=feature/sha256-streaming
- policy/fresh-v2-candidate: 新候选绑定 releaseVersion、sourceCommit/sourceTreeDigest、unit source/IDL/C ABI/SDK/WASM digest、route manifest 和 receipts；改源/产物使后续 receipt 失效，旧 accepted evidence 不改写/重算; bind=feature/ofsc-6-3-acceptance
- policy/scoped-supersession: RFC-0025 明确 accepted 且 RFC-0020 G2、SPEC-0001、Spec0003 registry 及 filesystem/crypto SSOT 同步前，禁止修改 DSL/ABI/Generator/Core/SDK/manifest 或候选; bind=feature/rfc-approval,feature/fs-sync-io,feature/sha256-streaming,feature/generated-routes
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

RFC accepted；OpenFSN 已批准合同与 Gate 0。实现、候选和消费者验收尚未完成。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

先同步 RFC-0020 G2、SPEC/registry 与 Runtime 安全 SSOT，再按 Windows-first RED→GREEN 实施。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

OpenFSN 于 `2026-09-25T04:29:07.867Z` 以 OFSL 核心维护者及 OFSC 6.3 消费方负责人身份接受本 RFC，并批准 TS SDK、Browser required、安全身份边界、资源上限、package/manifest 和旧 ABI 不改。接受只解除治理阻塞；RFC-0020 G2、SPEC/registry、可信 issuer/Broker、Provider、SHA、生成、打包及真实消费者仍须实施和验收，OFSC 6.3 继续 NO-GO。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 2026-09-27 1.0.7：仅补齐现行 META 要求的 RFC 机器元数据；保持 accepted 与原决策语义不变，RFC-0027 未 accepted 前不 supersede。
- 2026-09-25 1.0.6：OpenFSN 正式接受 RFC-0025 v1.0.5 的全部合同并批准 Gate 0；状态转 accepted，实施与验收仍未完成。
- 2026-09-25 1.0.5：记录小程序安全隔离目标、同 SID 非同 OFSL identity 进程不可信、可信 capability/Native Broker 依赖、TS SDK 非 Node target、Browser 目标及文件哈希值传递组合；RFC 仍 proposed。
- 2026-09-24 1.0.4：补充同名 manifest 异构与包身份准入；详情统一进入 Plan0004，RFC 保持 proposed，未启动产品实施。
- 2026-09-24 1.0.3：补充 6.3 URI/grant、ABI/public binding、Windows reparse race、SHA lifecycle 与新候选合同；列出接受前治理选择，RFC 保持 proposed。
- 2026-09-23 1.0.2：补齐 Native route、URI/context/grant、SHA 生命周期/资源上限、Provider race 与狭义 supersession 合同；对齐 Plan feature bind。RFC 仍为 proposed。
- 2026-09-23 1.0.1：对账 OFSC 6.3 Provider 缺口，冻结接受前五项可测试合同；RFC 仍为 proposed，未启动实现。
- 2026-09-23 1.0.0：建立 RFC-0025 提案，记录 OFSC 0038:96 full exact-set、filesystem resource 与增量 SHA context 合同；尚未接受，未实施。
