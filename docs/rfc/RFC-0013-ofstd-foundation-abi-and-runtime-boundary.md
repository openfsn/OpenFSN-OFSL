---
id: ofsl-rfc-0013-ofstd-foundation-abi-runtime-boundary
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: accepted
module: ofstd
version: "1.3"
datetime: "2026-08-13T09:28:05+08:00"
rfc: "0013"
title: ofstd-foundation-abi-and-runtime-boundary
created: "2026-08-13"
owners: owner
approvers: owner
triggers: new_module,runtime_pal_public_surface
related_prs: none
supersedes: none
superseded_by: none
---

# title [RFC-0013 OFSTD Foundation ABI 与 Runtime 分层边界]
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
| `featureList` | RFC 决策与字段级同步的可追踪条目 |
| `acceptanceRecords` | 当前审批与实现放行证据 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[META-Governance-Release](../architecture/META-Governance-Release.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

裁决 OFSTD 首个公开基础契约的符号空间、reserved `foundation` 全局函数例外、ABI/capability 查询、版本真源与 Runtime Foundation leaf 分层，使 Plan 0024 在不建立第二套 C ABI、allocator、status、RNG、Compiler 或 Generator 的前提下具备唯一可实施边界。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前 live checkout 的唯一稳定 ABI 以 `ofsn_*`/`ofsn_*_t`/`OFSN_*` 为全局规则，且 `ofsn_alloc`、`ofsn_free`、status 与 random 已由共享 Runtime 实现；但 draft `OFSTD-Architecture.md` 和多个 active SPEC 仍保留 `ofstd_*`/`OFSTD_*` 第二前缀。RFC-0008 只批准 SDK manifest 显式组合多个契约单元，不覆盖 Foundation 全局符号例外、Runtime/PAL 公共面或新增 ABI 查询。Plan 0024 因此前缀与治理冲突保持 blocked。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL/OFSTD 架构维护者、Compiler/Generator、Runtime/PAL、C API、SDK、matrix、打包和发布维护者。读者需据此判断哪些全局符号可被 reserved Foundation 接管、哪些改动仍需独立 RFC，以及何时允许 Plan 0024 从治理进入代码。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本 RFC 只批准 OFSTD v0.1 Foundation 的命名、单一实现接收、版本/capability 查询、manifest 组合和 Runtime leaf 边界。它不批准 v0.2 及以后能力、不迁移普通模块、不新增全局错误码、不允许跨契约单元句柄/资源/回调、不建立绕过 C ABI 的内部 fast path；RFC accepted 只允许按 Plan 0024 实施，不代表实现或版本验收通过。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

**核心结论（已接受）**：OFSTD 是语言级标准库和 SDK 聚合名称，唯一稳定 C ABI 继续统一使用 `ofsn_*`/`ofsn_*_t`/`OFSN_*`；禁止 `ofstd_*`/`OFSTD_*` 第二符号空间。reserved `foundation` 契约单元仅接管既有 `ofsn_alloc`、`ofsn_free`、`ofsn_status_name`、`ofsn_status_message`、`ofsn_random_bytes`，并可 add-only 生成 `ofsn_abi_get_version`、`ofsn_abi_get_capability_version`、标量版本/capability 类型与常量；它不得生成 `ofsn_foundation_*` wrapper。普通契约单元继续机械使用 `ofsn_<unit>_*`。Foundation leaf 只能依赖 libc/PAL 最小实现，不得反向 include Runtime Context 或业务模块；模块状态映射必须从现有 errors registry 机械生成或注册，不能靠手写 include 列表。OFSTD 产品版本复用仓库统一 OFSL SemVer 与 `check-version-sync`，manifest 和模板不得拥有第二产品版本。所有新 ABI、Schema/Generator 规则和 baseline 只允许由 Plan 0024 测试先行落地。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 统一 `ofsn_*` 并设受控 Foundation 例外 | 是 | 复用既有 ABI 和单一实现，避免迁移期双轨 | 需要同步多份字段级 SPEC 并新增例外门禁 | 与现有 ABI、用户不可变决策和 Plan 0024 一致 |
| 保留 `ofstd_*`/`OFSTD_*` 专属 C ABI | 否 | 名称表面上容易区分产品 | 形成第二 ABI 前缀并要求 wrapper/迁移，破坏单一 owner | 与既有 `ofsn_*` ABI 和明确禁令冲突 |
| 用 `ofsn_foundation_*` 包装既有函数 | 否 | 普通 unit 规则形式统一 | 复制公开入口与所有权，产生双实现/双错误路径风险 | Foundation 必须接收旧符号而非包装 |
| 不建契约，仅继续由 Runtime 聚合头旁路暴露 | 否 | 初期改动少 | 无法由 DSL/IDL/Generator/SDK/ABI baseline 统一验收 | 违反单一契约书写面与派生链 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- C、C++、WASM 与各 SDK 只需维护一个 `ofsn_*` ABI 空间，消费者无需判断 OFSTD 专属前缀。
- 既有 allocator/status/random 保持原符号和单一实现，Plan 0024 可通过 characterization 测试修复而非重写。
- Foundation leaf 与 Context/业务模块依赖被机器门禁隔离，降低循环依赖和每模块状态表漏接风险。
- OFSTD 版本、capability 和 package/release 证据共享一个 SemVer owner，避免第二产品版本漂移。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- 多份已处于 active 的 Architecture/SPEC 文档包含旧 `ofstd_*`/`OFSTD_*` 规则，需要一次受控同步。
- reserved `foundation` 是普通 unit 命名与 context 规则的例外，Compiler/Schema/Generator 必须显式建模，增加工具链复杂度。
- Runtime 当前手写聚合业务错误表需要后续 TDD 重构；WASM 仍保留私有 `_malloc/_free` 导出，但当前未发现 SDK/模块直接调用证据，是否移除必须先由 characterization 证明兼容边界。
- ABI/capability 查询会新增全局 Runtime 公共面，必须建立 add-only 编号和 baseline。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- 由 Foundation Integrator 在 Plan 0024 单线同步文档并运行前缀扫描、逐文档 diagnose；旧前缀归零后才开始代码。
- 用 reserved descriptor 与负例门禁限定例外：仅批准清单可无 context/无 unit 前缀，其它单元仍按机械规则生成。
- 先为当前 Runtime 链路、状态映射和 WASM exports 建原因正确的 RED，再做最小分层修复；`_malloc/_free` 私有导出在没有实际绕行或可移除证据前保持兼容，不预设删除。
- capability id、版本位布局、符号和 baseline 只允许 add-only；未知 capability fail-closed，并由 matrix/ABI/export/fresh consumer 分层验证。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/ofsn-only-public-abi: OFSTD 公开函数、类型、常量和错误 MUST 分别使用 `ofsn_*`、`ofsn_*_t`、`OFSN_*`，`ofstd_*`/`OFSTD_*` 不得成为 C ABI 或生成符号; bind=feature/abi-prefix-contract,feature/spec-alignment
- policy/foundation-reserved-intake: reserved `foundation` 只能接管已批准的五个既有全局入口与本 RFC 列出的 ABI/capability 查询，禁止 `ofsn_foundation_*` wrapper、可编辑 prefix 或第二实现; bind=feature/foundation-contract,feature/runtime-leaf
- policy/unit-prefix-context: 除 reserved `foundation` 外，unit id、IDL module、路径与 `ofsn_<unit>_*` prefix MUST 同源，service/resource context 继续遵守 SPEC-CAPI; bind=feature/foundation-contract,feature/spec-alignment
- policy/runtime-foundation-leaf: alloc/status/random/ABI/capability 的 Foundation leaf MUST 不依赖 Runtime Context 或业务模块，模块错误映射由既有 registry 机械生成或注册; bind=feature/runtime-leaf
- policy/repo-version-single-owner: OFSTD 版本 MUST 复用 repo-wide OFSL SemVer 与 `check-version-sync`，manifest、descriptor、模板和 SDK 不得维护第二 product version; bind=feature/version-capability
- policy/cross-unit-copy-only: OFSTD 契约单元之间只允许固定宽度标量、pointer+length 或既有 Canonical JSON 复制载体，禁止跨 unit/WASM 实例传递 service/resource/callback handle; bind=feature/foundation-contract
- policy/accepted-before-code: 本 RFC 处于 Draft/Proposed 时 Plan 0024 代码 feature MUST blocked；只有 `status: accepted` 且存在真实维护者审批记录后才能同步字段级 SSOT并开始 RED; bind=feature/spec-alignment,feature/plan-unlock

## featureList [功能清单]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/abi-prefix-contract: done: 已接受 OFSTD 仅作为 SDK/聚合名称且公共 C ABI 统一使用 `ofsn_*`/`ofsn_*_t`/`OFSN_*`; type=doc; files=docs/rfc/RFC-0013-ofstd-foundation-abi-and-runtime-boundary.md; tests=docs/rfc/RFC-0013-ofstd-foundation-abi-and-runtime-boundary.md
- feature/foundation-contract: done: 已接受 reserved `foundation` 单元、既有五个全局入口接收规则和普通 unit 前缀/context 规则; type=doc; files=docs/rfc/RFC-0013-ofstd-foundation-abi-and-runtime-boundary.md; tests=docs/rfc/RFC-0013-ofstd-foundation-abi-and-runtime-boundary.md
- feature/runtime-leaf: done: 已接受 Foundation leaf 与 Runtime Context/业务模块分层及 registry 驱动状态映射; type=doc; files=docs/rfc/RFC-0013-ofstd-foundation-abi-and-runtime-boundary.md; tests=docs/rfc/RFC-0013-ofstd-foundation-abi-and-runtime-boundary.md
- feature/version-capability: done: 已接受 repo-wide SemVer、标量版本/capability 查询和 add-only 编号; type=doc; files=docs/rfc/RFC-0013-ofstd-foundation-abi-and-runtime-boundary.md; tests=docs/rfc/RFC-0013-ofstd-foundation-abi-and-runtime-boundary.md
- feature/spec-alignment: done: Foundation Integrator 已同步 Architecture/SPEC，17 份受管文档诊断为 valid，AIAudit blocking=0，独立复核无 P0/P1; type=doc; files=docs/architecture/OFSTD-Architecture.md,docs/architecture/OFSL-Architecture.md,docs/architecture/OFSL-Core.md,docs/architecture/SPEC-DSL.md,docs/architecture/SPEC-IDL-IR.md,docs/architecture/spec-idl-ir/types.md,docs/architecture/SPEC-CAPI.md,docs/architecture/SPEC-Compiler.md,docs/architecture/spec-compiler/generator-contracts.md,docs/architecture/SPEC-SDK.md,docs/architecture/SPEC-Runtime-PAL.md,docs/architecture/SPEC-Repo.md,docs/architecture/META-Acceptance.md,docs/architecture/META-Governance-Release.md; tests=docs/_tooling/plan/0024-ofstd-v0-1-0-foundation-ssot-plan.md
- feature/plan-unlock: done: 真实维护者批准、RFC accepted、字段级 SSOT 同步和独立审计均已满足，Plan 0024 可进入测试先行；v0.2 仍未解锁; type=doc; files=docs/_tooling/plan/0024-ofstd-v0-1-0-foundation-ssot-plan.md; tests=docs/_tooling/plan/0024-ofstd-v0-1-0-foundation-ssot-plan.md

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/spec-alignment-audit: pass: 17 份 Architecture/SPEC/Plan/RFC 入口与实际子规格均 managed-valid，AIAudit changed-set blocking=0，独立 findings-first 复核的 4 个 P1 与排序 P2 已关闭且无新 P0/P1；只放行 Plan 0024 RED; covers=policy/ofsn-only-public-abi,policy/foundation-reserved-intake,policy/unit-prefix-context,policy/runtime-foundation-leaf,policy/repo-version-single-owner,policy/cross-unit-copy-only,policy/accepted-before-code; reviewed=Codex-main-and-independent-auditor; datetime=2026-08-13T09:28:05+08:00
- test/maintainer-approval: pass: 仓库维护者明确要求恢复执行并持续按 Plan 0024–0033 推进到 OFSTD v1.0.0，接受本 RFC 的 `ofsn_*` 单一 ABI、Foundation 例外、Runtime leaf、版本/capability 与串行门禁；该批准只放行实施，不替代任何版本验收; covers=policy/ofsn-only-public-abi,policy/foundation-reserved-intake,policy/runtime-foundation-leaf,policy/repo-version-single-owner,policy/accepted-before-code; reviewed=owner; datetime=2026-08-13T09:00:05+08:00
- test/proposal-live-audit: pass: live checkout 与独立只读审计已证实旧前缀冲突、RFC-0008 覆盖不足、既有五入口单实现和 Runtime 反向业务依赖；仅证明需要本 RFC，不放行代码; covers=policy/accepted-before-code; reviewed=Codex-main-and-independent-auditor; datetime=2026-08-13T03:08:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted；允许 Plan 0024 先同步字段级 Architecture/SPEC，再按 TDD 开始实现；不代表 Foundation 或 OFSTD 任一版本已通过验收。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按 Plan 0024 以 RED→GREEN 实施 Foundation descriptor、既有五入口接收、ABI/capability 与交付链。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

维护者批准与字段级 SSOT 同步已完成，17 份受管文档诊断通过，AIAudit blocking=0，独立复核无 P0/P1。Plan 0024 已解锁测试先行；Foundation 代码、生成、Native/WASM 和 SDK 实施尚未通过，v0.2 未解锁。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-08-13 | 完成字段级 SSOT 同步与独立审计，解锁 Plan 0024 RED；不提升 Foundation 实现或 v0.2 状态。
- 1.2 | 2026-08-13 | 记录维护者真实批准并转为 accepted；只解锁字段级 SSOT 同步与后续 TDD，不提升实现验收状态。
- 1.1 | 2026-08-13 | 补齐 RFC front matter、治理触发项、feature/test 追踪与等待维护者审批的 fail-closed 状态。
- 1.0 | 2026-08-13 | 提议 OFSTD Foundation 统一 `ofsn_*` ABI、受控全局符号例外、Runtime leaf 和单一版本/capability 治理。
