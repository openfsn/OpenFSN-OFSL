---
id: ofsl-rfc-0016-ofstd-v0-4-value-collections-resource-contract
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: accepted
module: ofstd
version: "1.3"
datetime: "2026-08-15T05:07:19+08:00"
rfc: "0016"
title: ofstd-v0-4-value-collections-resource-contract
created: "2026-08-15"
owners: owner
approvers: owner
triggers: new_module,resource_lifecycle_schema
related_prs: none
supersedes: none
superseded_by: none
---

# title [OFSTD v0.4 Value、集合与资源结果所有权]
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

[OFSTD v0.4.0 Value、集合、算法与 Canonical JSON 实施计划](../_tooling/plan/0027-ofstd-v0-4-0-value-collections-json-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

冻结 collections unit、受限 Value 闭集、集合资源、Canonical JSON 适配与资源返回结果的 independent/dependent 所有权，避免 Generator 根据资源参数暗中推断 ABI 生命周期。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Plan 0026 v0.3 已闭环并证明 RFC-0015 唯一 registry/envelope。Plan 0027 的 valueClone、listGet、dequePeek/pop、mapGet 等函数同时接收资源并返回资源；现有 lowering 会把这类结果统一推断为 dependent child，使 source/collection 在返回值存活时 BUSY，无法表达独立 deep copy。Plan 0027 明确禁止用实现先行选择该语义。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

面向 OFSTD 维护者、DSL/IR/IDL、Generator、C ABI/Core、Native/WASM、六 SDK 与资源生命周期测试维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

只覆盖 v0.4 collections unit 与资源结果关系的 add-only 契约。普通模块 composite wire 继续使用既有 P13 Canonical UTF-8 JSON；不复用 Numeric/Memory handle，不新增 ofstd_* ABI、第二 registry/Core/allocator、全局错误码、线程安全容器、callback、iterator 或普通模块迁移。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

核心结论：准入一个状态型 `collections` unit，并为资源返回函数新增可验证的显式 `independent|dependent` 关系与直接依赖参数清单；v0.4 所有 clone/get/peek/pop/mapGet 返回独立 deep-copy resource，禁止继续按资源参数隐式推断 dependent。

`ValueKind`、稳定编号、hashable/orderable 与语言/JSON 映射从 v0.1 唯一 type registry add-only 派生。`Value` 是 immutable resource；C ABI create 使用 kind、uint64 scalar payload 与 bytes payload，未使用 carrier 必须为零/空。String/Bytes/Numeric 只复制 v0.2/v0.3 值语义，不接收其 context/handle。nested collection Value 只从既有 Canonical JSON copy carrier 解码为内部有界树，不保存其它 resource handle。

`List`、`Deque`、`Map`、`Set` 与 Value 共用一个 `ofsn_collections_t` owner context和RFC-0015唯一registry/envelope。集合写入 deep copy；clone/get/peek/pop/mapGet 返回 independent deep copy，因此关闭 source/collection 不受返回值阻塞。真正 parent-owned view 才能标为 dependent；v0.4 不准入 view。

IR/IDL 对资源结果采用 add-only 结构化元数据：`relation=independent` 时 `dependencies` 必须缺失或为空；`relation=dependent` 时 `dependencies` 必须是一个或多个当前函数直接 resource 参数名组成的有序清单。Compiler/VerifyIRPass 必须拒绝缺失关系、dependent 空清单、重复名称、非 resource 参数、非直接参数、自引用或跨契约 unit/type 的静态引用；Generator 只搬运已经验证的清单，不再从参数形状推断。owner 身份与 Native/WASM 实例归属属于调用时状态，必须由生成 C ABI 与六 SDK 的 registry/envelope 检查拒绝 wrong-owner/cross-instance，并由运行时负例固定错误映射。仅既有已发布且缺失该字段的 IDL 保留历史推断兼容，新 collections 契约必须显式声明；v0.4 的 clone/get/peek/pop/mapGet 固定为 `independent` 且无依赖。

Canonical JSON 只调用既有 RFC-0009/RFC-0010 oracle/Runtime owner，不建立第二 parser/formatter/wire；本决策不构成 P13 例外。所有 context/handle 仍绑定所属 Native/WASM 实例，`thread_safe=false`，并发线性化留到 Plan 0029。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 显式 independent/dependent 关系并让v0.4返回独立deep copy | 是 | clone语义直观，source可独立关闭，Generator可验证，保留RFC-0015 dependent能力 | 需要add-only Schema/Compiler/Generator字段和负例 | 唯一同时满足生命周期明确、跨语言一致与不复制实现的方案 |
| 延续按资源参数自动推断dependent | 否 | 无需Schema变化 | clone会依赖source，任意get结果阻塞集合close，API语义反直觉 | 参数形状不能可靠代表所有权 |
| 所有读取只返回Canonical JSON bytes | 否 | 避免资源返回关系 | 失去受限Value资源与typed集合SDK，热路径强制JSON | 不符合Plan 0027交付面 |
| 复用Numeric/Memory resource handle | 否 | 表面减少复制 | 跨unit/实例句柄、第二资源总线、P9违规 | 违反RFC-0013与multi-wasm边界 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- C ABI/Core/六 SDK 可从同一字段判断返回资源是否独立，维护者能通过 mutation test 阻止推断回归。
- clone/get类结果可在source或collection关闭后继续使用，消费者无需维持隐式父生命周期。
- P13 wire、RFC-0015 registry、v0.1 type registry与v0.3内存语义继续单一所有者，不产生第二真源。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- Schema、Compiler、IR/IDL与Generator多一项资源关系字段，工具链维护者需补全六target投影和负例。
- independent deep copy增加内存与时间成本，集合读取不提供borrow/view fast path。
- Value carrier包含kind/scalar/bytes互斥字段，Core与SDK输入校验矩阵扩大。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- Foundation Integrator以RED→GREEN新增字段闭合测试，删除、改写关系或伪造依赖清单必须使Compiler/VerifyIRPass/Generator mutation gate失败；六target共用同一emit事实。Schema、IR/IDL 与 `scripts/generator/lib/emit-context-resource-lifecycle.mjs` 由 Foundation Integrator 串行独占，C4-C 只能提交测试或 patch 建议。
- v0.4固定容量、payload、深度与节点上限，并由sanitizer/matrix覆盖失败原子性；性能优化只能在基准证明后另行RFC。
- 字段级SPEC列出每个ValueKind允许的carrier、未使用字段零值、错误优先级和canonical vectors；非法组合统一fail-closed。
- 每个 independent clone/get/peek/pop/mapGet 必须执行同一生命周期矩阵：结果存活时 source/collection 可成功关闭且结果继续可用；关闭结果不改变 source dependent count；覆盖 wrong-owner、结果 close 失败后重试、owner destroy 首错返回但资源最终回收、Native/WASM 双实例、六 SDK 显式 close 与可靠/不可靠 finalizer 边界，并证明 owner dead 后 C 调用计数为零。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/collections-single-unit: v0.4只准入一个collections状态型unit并机械生成ofsn_collections_*，禁止第二registry/Core/allocator; bind=feature/governance-gate,feature/value-contract,feature/collection-resources
- policy/resource-result-explicit: 新资源返回函数MUST显式声明relation；independent的dependencies必须空，dependent的dependencies必须显式列出一个或多个当前函数直接resource参数名，Compiler/VerifyIRPass必须拒绝缺失、空dependent、重复、非resource、非直接、自引用或跨契约unit/type静态引用，Generator不得从参数形状推断；owner/cross-instance必须由生成C ABI与六SDK运行时拒绝；v0.4 clone/get/peek/pop/mapGet固定independent deep copy; bind=feature/governance-gate,feature/value-contract,feature/collection-resources,feature/generator-sdk,feature/conformance
- policy/independent-lifecycle-matrix: 每个v0.4 independent结果MUST证明source可先关闭、结果仍可用、结果关闭不改source dependent count，并覆盖wrong-owner、close失败重试、owner destroy首错回收、Native/WASM双实例、六SDK close/finalizer及owner dead后零C调用; bind=feature/value-contract,feature/collection-resources,feature/conformance
- policy/shared-lowering-serial-owner: Schema、IR/IDL与emit-context-resource-lifecycle共享lowering MUST由Foundation Integrator串行独占，C4-C只能提交测试或patch建议; bind=feature/governance-gate,feature/generator-sdk
- policy/value-registry-derived: ValueKind编号、hashable/orderable与SDK映射MUST从唯一type registry add-only派生; bind=feature/value-contract,feature/collection-resources
- policy/cross-unit-copy-only: Numeric/Memory与collections之间只允许fixed scalar、pointer+length或Canonical JSON复制载体，禁止任何跨unit/实例handle; bind=feature/value-contract,feature/canonical-json-adapter,feature/conformance
- policy/p13-unchanged: nested Value JSON MUST复用RFC-0009/RFC-0010与既有oracle，普通模块wire不变且禁止第二parser/formatter; bind=feature/canonical-json-adapter,feature/conformance
- policy/no-threadsafe-expansion: v0.4所有集合thread_safe=false且不新增callback/view/iterator，线性化留到Plan0029; bind=feature/collection-resources,feature/algorithms,feature/conformance
- policy/no-new-global-surface: v0.4不新增全局错误、Foundation/PAL公共面、模块依赖边或ofstd_* ABI; bind=feature/governance-gate,feature/generator-sdk

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted；维护者已在本对话明确批准 RFC-0016，并允许标记 accepted，现解锁 Plan 0027 的 resource-result Schema/Generator 与 collections protected contract/Core。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按 Plan 0027 先建立字段级 SPEC 与公共行为 RED，再由唯一 Foundation Integrator 串行实施 Schema、IR/IDL 与 shared lowering。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已识别resource参数到resource结果的隐式dependency推断冲突，形成显式关系、independent deep copy、P13不变与单一registry/type owner的决策，并完成受管诊断、proof刷新与独立findings-first审计，P0/P1/P2均为零。维护者于2026-08-15明确批准并允许标记accepted；该批准只解锁Plan 0027 protected实现，不证明v0.4功能或验收完成。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-08-15 | 维护者明确批准RFC-0016并允许标记accepted，解锁Plan0027 protected实现。
- 1.2 | 2026-08-15 | 将静态relation/dependencies验证与调用时owner/实例检查分层，后者固定由C ABI与六SDK运行时负例证明。
- 1.1 | 2026-08-15 | 将资源结果关系收敛为可验证的直接依赖清单，补齐independent生命周期矩阵与共享lowering唯一所有权。
- 1.0 | 2026-08-15 | 提出collections单unit、registry派生Value、显式资源结果关系、independent deep copy与P13不变边界。
