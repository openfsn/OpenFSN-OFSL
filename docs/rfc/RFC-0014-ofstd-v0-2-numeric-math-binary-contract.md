---
id: ofsl-rfc-0014-ofstd-v0-2-numeric-math-binary-contract
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: accepted
module: ofstd
version: "1.4"
datetime: "2026-08-13T17:53:46+08:00"
rfc: "0014"
title: ofstd-v0-2-numeric-math-binary-contract
created: "2026-08-13"
owners: owner
approvers: owner
triggers: new_module
related_prs: none
supersedes: none
superseded_by: none
---

# title [OFSTD v0.2 Numeric、Math 与 Binary 契约准入]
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

[OFSTD v0.2.0 Numeric、Math 与 Binary 计划](../_tooling/plan/0025-ofstd-v0-2-0-numeric-math-binary-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

决定是否准入 OFSTD v0.2 的 `numeric`、`math`、`binary` 三个普通契约单元，以及窄整数、named enum 标量 lowering 和多标量输出的唯一 DSL→IR→IDL→Generator 投影。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Plan 0024/v0.1 已验收完成。Plan 0025 的 fresh 独立审计证实现有类型 owner 只有 10 个 primitive，Generator 尚未支持既有 int32/uint32/float 与 named enum 的完整六 target scalar bridge，Binary 候选读取签名也无法表达强制 next offset。RFC-0013 明确只批准 v0.1 Foundation，不批准 v0.2 及以后能力，因此必须先由维护者批准本决策。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSTD 维护者、Compiler/Schema/Generator、C API、C++ Core、SDK、matrix 与 release 维护者。读者需据此判断 v0.2 可以新增哪些契约单元和字段，哪些实现仍被禁止。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本 RFC 仅覆盖 v0.2 Numeric/Math/Binary 准入与共享 lowering。它不批准 BigInteger、Decimal、Value/JSON 数值旁路、owning Buffer/Text/Encoding、普通 OFSL 模块迁移、新全局错误码、新 Foundation 全局符号、PAL 公共面、外部依赖或绕过 C ABI 的 fast path。RFC accepted 先解锁字段级 SPEC 同步和独立复核；通过该门禁后 Plan 0025 才能建立 RED，不代表实现或 v0.2 验收通过。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

决策：准入 `numeric`、`math`、`binary` 三个普通契约单元，继续机械生成 `ofsn_<unit>_*` 与各自 service context；在唯一 primitive owner add-only 加入 int8/uint8/int16/uint16，并补齐全部 fixed-width scalar 与 named enum 的共享六 target lowering。named enum 固定投影为 int32_t carrier 和生成的 OFSN_* 常量；Numeric payload 直接使用 uint64 primitive，不新增手写 alias。为 Binary next offset 增加唯一 DSL `@ofsl.out` → IR/IDL `params[].direction=out` → C pointer/SDK 具名结果的附加 fixed scalar 输出链，禁止 tuple、JSON/Value、手写 C 参数或 SDK 复算。v0.2 将其收窄为 `@ofsl.out` 函数必须 `returns:void`、out 参数尾部连续、C 参数顺序 `ctx/auth→in→out`，失败不部分写；length-prefixed framing 必须拆为全标量 `inspect` 与普通 bytes `read`，禁止混合 bytes return 和显式 out。三个 unit 分配不重叠模块错误段位但不新增全局错误码；全部改动由 Foundation Integrator 串行接入共享 Schema/Generator/registry。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 三普通 unit + 共享 scalar/enum/multi-out lowering | 是 | 单一契约和 bridge，可生成紧凑参数化 ABI | 需 add-only 扩展 Schema/Compiler/六 target | 与 Plan 0025 和唯一 SSOT 原则一致 |
| 每个 capability 手写 C 头和 SDK bridge | 否 | 局部开发快 | 形成第二类型真源和多套 bridge | 违反 DSL-first、Generator 与 Core 单实现 |
| 用 struct/Canonical JSON 返回 payload 与 next offset | 否 | 不改多输出字段 | 把固定标量热路径改成 JSON 并违反 Plan 的 Numeric 禁令 | 语义和 ABI 成本不合规 |
| SDK 自行计算 next offset 或数值转换 | 否 | C ABI 表面更少 | SDK 重算 Core 语义并可能跨语言漂移 | 违反零语义 wrapper 与单一 Core |
| 删除 next offset | 否 | 避免多输出 | 丢失计划要求的 checked 可观察结果 | 无法闭合 Binary 契约 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- Numeric/Math/Binary 共用同一 fixed scalar/enum bridge，后续版本无需复制 lowering。
- Binary next offset 由 Core 计算并经契约生成，所有 SDK 可观察语义一致。
- 新窄整数继续由 v0.1 type owner 管理，Schema 与 target maps 保持派生闭合。
- 不新增全局 ABI、错误或 PAL 依赖，Foundation v0.1 的稳定边界保持不变。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- IDL v1 增加四个 primitive 与 `params[].direction` add-only 字段，Compiler、VerifyIR、Generator 和六 target 必须同步修改。
- named enum 当前只有文档/Schema 形态，live Compiler 与 Generator 支持不完整，实施面较宽。
- PHP/Java 等宿主对 UInt64 与窄整数的表示差异增加 SDK 范围校验复杂度。
- 三个新 unit 需要错误段位、matrix、pack、baseline 与离线消费注册，任何漏项都会破坏闭包。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- 先以 type closure、enum bridge 与 multi-out snapshot 建立原因正确的 RED，再由 Foundation Integrator 单线 GREEN。
- VerifyIRPass 负责 out 类型、顺序和 enum 闭集语义，Generator 只投影，禁止把验证下放模板。
- 六 target 使用同一 invariant vectors 验证整数范围、payload bits、enum unknown 与 next offset。
- `errors.json` 预分配 numeric base=9000 / range=`[-9000,-9999]`、math base=10000 / range=`[-10000,-10999]`、binary base=11000 / range=`[-11000,-11999]`，并由 error-registry 与 Foundation status aggregate gate 闭合；这些不是全局错误码。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/three-unit-admission: v0.2 只准入 numeric/math/binary 三个普通 unit，机械使用 ofsn_<unit>_* 与 service context，不产生全局符号; bind=feature/numeric-contract,feature/math-contract-core,feature/binary-contract-core,feature/generator-sdk-registration
- policy/type-owner-add-only: int8/uint8/int16/uint16 必须 add-only 进入 v0.1 唯一 primitive owner，既有类型编号/语义/映射不得改变; bind=feature/numeric-type-expansion
- policy/shared-scalar-enum-lowering: fixed scalar 与 named enum 必须由共享 Generator bridge 投影到 C glue 和六 target，enum carrier 固定 int32_t 且编号只来自同一契约; bind=feature/numeric-type-expansion,feature/numeric-contract,feature/generator-sdk-registration
- policy/multi-out-projection: 附加结果只允许 DSL @ofsl.out 派生的尾部 fixed scalar/named enum，含 out 函数必须 returns:void，IR/IDL 使用 params[].direction=out，C 顺序固定 ctx/auth→in→out且失败不部分写；bytes两阶段return须与scalar inspect分离，SDK named result机械生成，禁混合return、inout、复合out或SDK复算; bind=feature/contract-spec-sync,feature/numeric-type-expansion,feature/binary-contract-core,feature/generator-sdk-registration
- policy/numeric-raw-payload: Numeric payload 直接使用 uint64 primitive并按 type 校验规范 bits，禁止手写 ofsn_numeric_payload_t、IDL struct 或动态 Value; bind=feature/numeric-contract
- policy/no-global-surface-expansion: v0.2 不新增全局错误码、Foundation 全局符号、PAL 公共面、外部依赖或模块依赖边; bind=feature/numeric-contract,feature/math-contract-core,feature/binary-contract-core,feature/generator-sdk-registration
- policy/integrator-serial-owner: Schema、Compiler、Generator、registry、matrix 与 release 共享 SSOT 只由 Foundation Integrator 串行修改并经 RED→GREEN 闭合; bind=feature/numeric-type-expansion,feature/generator-sdk-registration,feature/numeric-conformance-delivery

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted；维护者已在本任务中明确批准。该状态只解锁 Plan 0025 的字段级 SPEC 同步和独立复核，不代表任何 v0.2 API、实现或版本验收已经通过。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按本 RFC 把三 unit 准入、窄整数、enum int32 carrier、raw uint64 payload、`@ofsl.out` 多标量投影和错误段位同步到字段级 SPEC，并完成独立复核后再建立首个 RED。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Plan 0024/v0.1 已完成；维护者于 2026-08-13 明确批准本 RFC。当前仅解锁字段级 SPEC 同步，尚未修改 Compiler/Schema/Generator/Core/测试，也未形成 v0.2 实现证据。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.4 | 2026-08-13 | 按独立审计修复 Binary 混合输出冲突：length-prefixed scalar inspect 与 bytes read 分离，保持失败原子性。
- 1.3 | 2026-08-13 | 按全关联复核收窄 multi-out：void returns、尾部连续、ctx/auth→in→out、SDK named result 与失败原子提交。
- 1.2 | 2026-08-13 | 记录维护者真实批准并转为 accepted；只解锁字段级 SPEC 同步与独立复核，不提升实现或版本状态。
- 1.1 | 2026-08-13 | 按独立审计将全部 policy 绑定到 Plan 0025 现存 feature，关闭治理关联断链。
- 1.0 | 2026-08-13 | 根据 Plan 0025 fresh 审计提出 Numeric/Math/Binary 三 unit 与共享 scalar/enum/multi-out 契约准入决策。
