---
id: ofsl-rfc-0015-resource-handle-owner-lifetime
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: accepted
module: ofstd
version: "1.7"
datetime: "2026-08-14T14:54:34+08:00"
rfc: "0015"
title: Resource Handle Owner Lifetime
created: "2026-08-14"
owners: owner
approvers: owner
triggers: abi_breaking
related_prs: none
supersedes: none
superseded_by: none
---

# title [资源句柄以 owner context 为有效期边界]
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

[Plan 0025：OFSTD v0.2.0 Numeric / Math / Binary](../_tooling/plan/0025-ofstd-v0-2-0-numeric-math-binary-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

裁定 raw C resource handle 在 owner context 销毁前后的有效期、重复销毁、wrapper/payload 所有权、跨 owner 错误和并发边界，解除 Plan 0025 shared lowering 的 ABI 行为阻塞。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

独立审计证实现行规范同时要求 raw `T*` 在 owner 销毁后仍可无限重复 `destroy` 且不得 UAF，又要求 wrapper/tombstone 有界回收；裸指针无法让库判断最后一次调用，这两项不可同时实现。live Generator 还存在 owner-first UAF、orphan wrapper 泄漏、跨 owner 错误码冲突和无锁 registry 风险。该变更虽不修改 C 函数签名，却收紧已公开的句柄有效期和可观察行为，因此按 `abi_breaking` trigger 治理。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 核心维护者、Compiler/Generator/Foundation Integrator、六 SDK 维护者和 C ABI 消费者。读者需要据此判断是否批准 owner context 终止边界，并理解迁移与验收要求。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖所有同一 module/context 拥有的 resource wrapper 与 Core payload、Native/WASM 实例隔离、六 SDK 的 owner 失效保护及 v0.6 前的并发限制。不新增 `ofstd_*` ABI、句柄有效性查询、全局 tombstone registry、跨实例句柄、内部快速通道或第二套资源算法；不提前实现 Numeric/Math/Binary Core。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

决定采用 owner context 终止边界：module context 唯一拥有全部 resource wrapper/payload，raw resource 只在 owner 存活期有效。resource-first 首次 `destroy` 关闭 Core payload并保留 wrapper；重复 raw C `destroy` 返回 `OFSN_ERR_NOT_INITIALIZED`。owner-first 关闭 payload并释放全部 wrapper；之后禁止把 raw context/resource 再传入 C ABI，SDK 必须本地失效。live wrong-owner 同样返回 `OFSN_ERR_NOT_INITIALIZED`。

context 仅维护一个跨类型、按成功创建序排列并以状态位区分 active/tombstone 的 registry/envelope；禁止 per-type list 叠加 global list。context destroy 逆序 close 后释放全部 wrapper；close 失败按既有映射记录首个非 OK 状态并继续清理，context 最终释放并进入不可重试终止态。

resource 只能依赖同 owner、先创建且 live 的 resource；同一 envelope 维护 dependent count，边因此无环。父有 live dependent 时显式 destroy 返回 `OFSN_ERR_BUSY` 并保持 live；子 close 成功才精确递减一次，失败保持 live/可重试。owner-first 逆序 best-effort 回收不受计数阻止；禁止第二依赖 registry 或访问已释放依赖。

v0.6 前，VerifyIRPass 只拒绝 `thread_safe:true` 且函数是 lifecycle 或参数/返回/out 直接为 resource；纯值函数不受影响。C ABI 与六 SDK 必须按 owner 串行 resource create/use/destroy 和 context destroy。仅 Plan 0029 `feature/resource-lifecycle-linearization` 以 active/waiter/linearization 压力证据闭环后可解除。

六 SDK 为每个 owner 共享按对象身份区分、单调 dead 的 token，禁止以 raw handle/address 判活。owner close 下穿前标 dead；C 返回首个清理错误时抛 `OFSLError(first_error)`，但保持 dead并清空 handle，重复 close 本地成功。dead/closed/wrong-owner 业务调用统一 `OFSLError(-4)`。resource close 成功后重复调用本地成功；失败则保持 live并允许重试。仅目标已有可靠机制时生成不抛异常的 finalizer/destructor，且 dead 后不下穿；context 兜底回收，禁止为形式对称新增不可靠 finalizer。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| owner context 终止 raw handle 有效期 | 是 | 内存可由 context 有界回收；与 multi-wasm 实例边界一致；可用 ASAN/LSan 验证 | C 消费者必须在 context 销毁前停止使用 resource；属于行为兼容性收紧 | 唯一能同时避免 UAF、ABA、无界 tombstone 和跨实例伪承诺的可实现模型 |
| 永久不可复用 tombstone 支持无限 raw destroy | 否 | 表面维持 owner 销毁后重复 destroy 的旧文字 | tombstone 无界泄漏；地址复用产生 ABA；动态库/WASM 实例卸载后仍无法兑现 | 裸 `T*` 没有最后一次调用信号，释放即 UAF、不释放即无界泄漏 |
| SDK-only 保护、C ABI 保持现状 | 否 | 改动较小 | C/C++ 直接消费者仍可 UAF；把底层契约缺陷隐藏在部分 SDK | OFSTD 要求 C ABI 自身是唯一稳定边界，不能靠包装层掩盖 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- C ABI、Generator 与六 SDK 获得单一、可判定的 resource 有效期模型，owner-first/resource-first 行为可用真实 Native/WASM 测试验收。
- wrapper 与 payload 在 context 销毁时有界回收，消除永久 tombstone、ABA 和 orphan 泄漏。
- SDK 能在 owner 失效后本地拒绝，避免 finalizer/GC 将陈旧指针再次传入 C ABI。
- v0.6 前显式拒绝不安全的 `thread_safe` resource 契约，避免无锁 registry 被误宣称线程安全。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- 依赖 owner 销毁后继续调用 raw resource `destroy` 的 C/C++ 消费者必须迁移调用顺序。
- owner 存活期间，已销毁 resource wrapper 仍作为有界 tombstone 保留到 context 销毁，峰值内存与该 context 历史创建数相关；依赖资源还需同一 envelope 的 dependent count。
- 六 SDK 必须增加 owner 生命周期检查并调整 finalizer/close 路径，验收范围扩大。
- `thread_safe: true` resource lifecycle 在 v0.6 前会被新 VerifyIR 负例拒绝。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- 在 C/C++ SDK 和迁移文档提供 `resource.destroy/close` 先于 `context.destroy` 的确定顺序，并用旧消费者样例验证。
- 由 context 统一维护 active/tombstone registry，在 context destroy 中关闭 payload 并一次性释放全部 wrapper；以 allocation registry、ASAN/UBSAN/LSan 证明无泄漏/UAF。
- 六 SDK 共用 Generator 状态模型：owner 失效后只清空本地 handle 并返回既有 `NOT_INITIALIZED` 语义，不复制 Core 算法。
- 六 SDK 把 dead owner、closed resource、wrong owner 映射到各目标既有 `OFSLError(-4)`；重复显式 close 本地幂等成功，finalizer 静默，并用 C 调用计数证明 owner 失效后没有下穿。
- resource close 失败保持 live/可重试；owner close 即使抛首个 cleanup 错误也保持 token dead，重复 owner close 本地成功；有/无可靠自动终结机制的目标分别验收。
- 在 VerifyIR 增加“`thread_safe:true` 且直接接触 resource”的精确正负例；v0.6 的 `feature/resource-lifecycle-linearization` 引入统一 active/waiter 与线性化测试后再解除。

### sdkObservableSemantics [SDK 可观察语义]

| target | owner/resource 失效后的业务调用 | resource/owner close 失败与重复 close | finalizer/destructor |
|---|---|---|---|
| `ts` | 抛 `OFSLError`，`code=-4` | resource 失败保持 live；owner 失败已 dead；成功后的重复 close 本地成功 | 仅可靠机制存在时生成；静默且 dead token 不下穿 |
| `cpp_sdk` | 抛 `OFSLError`，`code=-4` | resource 失败保持 live；owner 失败已 dead；成功后的重复 close 返回 `OFSN_OK` | `noexcept`；静默且 dead token 不下穿 |
| `node` | 抛/拒绝 `OFSLError`，`code=-4` | resource 失败保持 live；owner 失败已 dead；成功后的重复 close 本地成功 | 仅可靠机制存在时生成；静默且 dead token 不下穿 |
| `php` | 抛 `OFSLError`，`code=-4` | resource 失败保持 live；owner 失败已 dead；成功后的重复 close 本地成功 | 仅可靠机制存在时生成；静默且 dead token 不下穿 |
| `java` | 抛 `OFSLError`，`code=-4` | resource 失败保持 live；owner 失败已 dead；成功后的重复 close 本地成功 | 仅可靠机制存在时生成；静默且 dead token 不下穿 |
| `python` | 抛 `OFSLError`，`code=-4` | resource 失败保持 live；owner 失败已 dead；成功后的重复 close 本地成功 | 仅可靠机制存在时生成；静默且 dead token 不下穿 |

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/resource-owner-lifetime: resource raw handle 仅在其 owner module context 存活期内有效，owner 销毁后禁止传入任何 C ABI；SDK 必须本地失效且不得调用 orphan destroy; bind=feature/resource-handle-lifetime
- policy/resource-destroy-idempotence-window: owner 存活期内首个 resource destroy 关闭 Core payload且 wrapper保留到owner销毁，后续destroy稳定返回OFSN_ERR_NOT_INITIALIZED并禁止重复关闭或释放; bind=feature/resource-handle-lifetime
- policy/resource-owner-bounded-reclamation: context仅维护一个跨类型创建序registry/envelope并以状态位区分active/tombstone，destroy释放全部wrapper；禁止per-type叠加global列表、永久tombstone、地址判活或第二registry; bind=feature/resource-handle-lifetime
- policy/resource-owner-cleanup-order: context必须用跨全部resource类型的唯一成功创建序列逆序close；任一close失败必须记录第一个既有状态并继续释放全部payload/wrapper，context无论返回何状态都终止且不可重试; bind=feature/resource-handle-lifetime
- policy/resource-dependency-lifetime: 依赖只从后创建resource指向同owner先创建live resource，同一envelope维护dependent count；父有live dependent时destroy返回OFSN_ERR_BUSY，子close成功才递减，失败可重试，owner-first逆序回收不受阻; bind=feature/resource-handle-lifetime
- policy/resource-cross-owner-status: 两个均存活但owner不匹配的resource调用统一返回OFSN_ERR_NOT_INITIALIZED; bind=feature/resource-handle-lifetime
- policy/resource-thread-safe-deferral: v0.6的resource-lifecycle-linearization验收前VerifyIRPass必须拒绝attributes.thread_safe为true且函数是lifecycle或参数/返回/输出直接类型为resource的契约，并要求同owner resource调用与context destroy由调用方串行; bind=feature/resource-handle-lifetime
- policy/resource-sdk-owner-token: 六SDK必须使用按owner对象身份共享且单调失效的liveness token；resource close失败保持live可重试，owner close失败抛首错但保持dead，dead/closed/wrong-owner业务调用统一OFSLError(-4)，成功后的重复显式close本地幂等，可靠finalizer静默且dead后不得调用C ABI; bind=feature/resource-handle-lifetime
- policy/resource-lifecycle-evidence: 保存有效RED并在GREEN后重跑；覆盖0/1/N/跨类型逆序、dependent、close/owner失败、wrong-owner、churn、dead后C调用零、有无finalizer、Native/WASM/六SDK和可用sanitizer；sanitizer不可用记阻塞不算pass; bind=feature/resource-handle-lifetime
- policy/resource-no-new-abi: 本决策不得新增ofstd前缀、句柄查询、全局错误码、Runtime或PAL公共符号，也不得允许跨unit或跨WASM实例传句柄; bind=feature/resource-handle-lifetime

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted/implemented-closeout-complete；决策已实现，PHP legacy length guard 的有效 RED→GREEN、统一生成、focused、sanitizer、fresh full CI 与独立代码终审共同关闭 lifecycle/direct-string 批次。本文保持 accepted 且不改变决策语义；只解锁 Plan 0025 的 Numeric contract RED，尚不证明 Numeric RED、实现或 v0.2.0 完成。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持 owner lifetime 决策与唯一 registry/envelope、dependent、失败重试、六 SDK owner token/finalizer 实现同源；后续仅在发现决策偏差时重开本 RFC 实施问题。Plan 0025 下一步是建立 Numeric contract RED，Numeric Core、Math、Binary 与 v0.3 仍受阻塞。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

事后隔离 replay 使用 `stash@{0}` `c35b0414` 与 untracked parent `400a3426`（已有 direct-string/shared lowering、无 protected lifecycle）只 overlay 当前公共测试，形成 lowering 14/17、real WASM 0/1、六 SDK contract 2/19、six-target runtime 0/6 的补偿性 RED，并与 live 17/17、1/1、19/19、6/6 GREEN 对照；它不是原始 live terminal chronology，原始 C ABI 整包 chronology 仍未保存。随后 finalizer 专项由 static 18/19、runtime 5/6 的 PHP `Throwable` 单点失败修至19/19、6/6。PHP legacy length guard 另有 `sharedTypedBuffer` 13/16、exit 1 的有效 RED，统一9处 `PHP_INT_MAX` guard 后16/16、exit 0；统一 emit 覆盖7模块182产物且 `check:generator` exit 0，focused 为47/47。修后 fresh full CI 24 stages exit 0、1035.0s，包含真实 WASM、Chromium、Native、matrix 450/450、`build:node:all` 508.2s 与 Node delivery；独立代码终审及 `lifecycle_final_audit` 最终证据复核 P0/P1/P2 均为零。若后续发现新问题须按共同根因重开，但不改变已 accepted 的决策语义。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.7 | 2026-08-14 | lifecycle_final_audit最终证据复核P0/P1/P2归零，确认closeout并仅解锁Numeric contract RED。
- 1.6 | 2026-08-14 | 记录PHP length guard有效RED→GREEN、统一生成、focused、修后fresh full CI与独立代码终审，关闭lifecycle/direct-string closeout并只解锁Numeric contract RED。
- 1.5 | 2026-08-14 | 以隔离pre-lifecycle snapshot replay补强RED边界，记录finalizer RED→GREEN，并因修后full CI/短复审待执行保持pending-closeout。
- 1.4 | 2026-08-14 | 同步 lifecycle/shared lowering 已实现及 focused/full CI/独立审计状态，记录真实 SDK RED、补偿性 baseline 与 mutation 证据边界，并明确未保存 C ABI 整包原始 RED chronology。
- 1.3 | 2026-08-14 | 维护者明确批准 owner context 有效期边界并允许标记 accepted；只解除 protected lifecycle 实施门禁，不提升实现或版本证据。
- 1.2 | 2026-08-14 | 冻结单一跨类型 registry/dependent count、显式父子销毁、resource/owner close 失败、可靠 finalizer 范围、RED 与 sanitizer 阻塞证据。
- 1.1 | 2026-08-14 | 冻结跨类型逆创建序清理、首错返回且继续回收、精确 thread-safe 拒绝范围、六 SDK owner token/OFSLError/close/finalizer 语义及关联验收矩阵。
- 1.0 | 2026-08-14 | 提出以 owner context 为 resource raw handle 有效期终止边界，拒绝永久 tombstone，并冻结 Plan 0025 等待维护者批准。
