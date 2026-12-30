---
id: ofsl-rfc-0010-optional-out-present-and-float-canonical-spelling
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: accepted
module: root
version: "1.0"
datetime: "2026-07-18T20:08:41+08:00"
rfc: "0010"
title: optional-out-present-and-float-canonical-spelling
created: "2026-07-18"
owners: owner
approvers: owner
triggers: none
related_prs: none
---

# title [RFC-0010 optional out_present 与浮点 canonical 拼写]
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
| `featureList` | 决策与实施状态 |
| `acceptanceRecords` | owner 选择与文档验收证据 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[../architecture/META-Governance-Release.md](../architecture/META-Governance-Release.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

为低风险 TS 契约闭环补齐两项仍需 owner 拍板的稳定语义：顶层 `optional<T>` 返回值的 C ABI `out_present` 参数位置，以及 canonical JSON 中 `float32` / `float64` 的唯一文本拼写参考。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Plan 0017 已确定 `optional<T>` 不能把 null 与 false、0、空字符串、空 bytes、空数组或空对象混淆；同时 canonical JSON 已要求 number 使用 round-trip 安全最短表示，但未指定跨语言可复现的参考算法与 `-0`、指数、fixed/scientific 的唯一拼写。owner 于 2026-07-18 授权继续并采用推荐组合 `A1B1`，本 RFC 记录该选择。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL C API、Generator、Runtime、TS/WASM、C++、Node、PHP、Java、Python SDK 与 matrix 维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本决策只约束顶层 `returns: optional<T>` 的生成 ABI 与 composite JSON 内浮点 canonical spelling。它不新增 IDL Schema 字段、不改变 RFC-0009 的 `bytes` / `int64` / `uint64` wire、不改变非 optional 顶层返回 ABI、不允许 `resource` 进入复合类型，也不声明代码已实现。若实现发现需要新增类型构造器、全局错误码或破坏已发布 ABI，必须停止并重新进入 RFC / major 评估。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

**核心结论**：采用 `A1B1`：顶层 `optional<T>` 返回值在完整 `T` out 参数组之后追加 `int32_t* out_present`；canonical JSON 浮点拼写以 Ryu32 / Ryu64 shortest round-trip 为参考，并冻结 `-0`、指数、fixed/scientific 的唯一输出。

| 决策项 | 强制规则 | 论证 |
|---|---|---|
| `optional<T>` out 参数顺序 | `out_present` MUST 位于完整 `T` out 参数组之后；若 `T` 是 buffer 返回，则顺序为 `out_buf, out_cap, out_len, out_present`；若 `T` 是 scalar，则顺序为 `out_value, out_present` | 先保持 `T` 原有返回参数组连续，便于既有两阶段调用、SDK helper 与审计识别，再用独立 present bit 表达空值 |
| `out_present` 类型 | `out_present` MUST 为 `int32_t*`；成功时只允许写 `0` 或 `1`；指针为 `NULL` MUST 返回 `OFSN_ERR_NULL_PTR` | 与 C ABI bool 闭集一致，避免语言绑定对 `_Bool`、`bool` 或 enum 宽度产生 ABI 分叉 |
| 空值语义 | `out_present = 0` 表示顶层 optional 为空；此时 `T` out 参数不得被 SDK 用作值；`out_present = 1` 表示 `T` out 参数承载有效值 | 明确区分 null 与 false、0、空字符串、空 bytes、空数组和空对象 |
| Probe 语义 | `optional<buffer-like T>` 的 Probe 调用仍返回 `OFSN_OK` 并写 `out_len` 与 `out_present`；空值时 `out_present = 0` 且 `out_len = 0` | 保持两阶段调用协议，同时让调用方在 Probe 阶段即可知道是否需要分配输出 buffer |
| 浮点参考算法 | `float32` 使用 Ryu32，`float64` 使用 Ryu64 的 shortest round-trip 十进制拼写作为规范参考 | Ryu 是确定性、跨语言可复现的最短 round-trip 参考，可避免各宿主 formatter 漂移 |
| `-0` | `-0` MUST canonicalize 为 `0` | OFSL v1 不保留负零作为可观察语义，避免 `-0` 与 `0` 分叉 snapshot |
| 指数与 fixed/scientific | 对同一有限浮点值只允许一个输出；实现 MUST 以 Ryu shortest round-trip 输出为准，不允许宿主 formatter 在 `1` / `1.0` / `1e0` 或 fixed/scientific 间自由选择 | 使 canonical JSON 字节级稳定，满足 P12 / P13 |
| 非有限值 | `NaN`、`Infinity`、`-Infinity` 仍 MUST 拒绝；入参映射 `OFSN_ERR_INVALID_ARG`，Core 结果映射 `OFSN_ERR_INTERNAL` | 延续 SPEC-IDL-IR 既有有限值规则 |

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| A1：完整 `T` out 参数组后追加 `out_present` | 是 | 保留既有 `T` ABI 参数组连续性，最利于 Generator 和 SDK helper 复用 | `out_present` 在末尾，调用点需要额外读最后一个参数 | 与当前两阶段调用和审计模型最一致 |
| A2：`out_present` 放在 `T` out 参数组之前 | 否 | present bit 位置更早 | 会拆开既有 `T` out 参数组，增加所有 target binding 分支 | 对现有 bridge 改动更大，收益不足 |
| B1：Ryu32/Ryu64 作为唯一浮点拼写参考 | 是 | 跨语言确定性强，能冻结指数、`-0` 与 fixed/scientific | 需要实现或引入等价算法 / 向量 | canonical JSON 必须字节级稳定，不能依赖宿主默认 formatter |
| B2：各宿主 formatter 只要通过 oracle 即可 | 否 | 初期实现成本低 | 宿主升级或语言差异会导致 snapshot 漂移 | 与 P12 确定性目标冲突 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- Generator 可为顶层 optional 生成单一 ABI 形态，六 target 均能一致地区分 null 与空值。
- Canonical JSON 浮点输出拥有明确参考，不再受 JS、C++、Java、Python 或 PHP 默认 formatter 差异影响。
- 该决策不改变 RFC-0009 的复合特殊叶类型 wire，也不要求 Schema 字段或构造器升级。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- `optional<T>` 会让每个 C API 函数签名按返回类型多一个 out 参数，所有 native binding 都必须同步生成。
- Ryu32/Ryu64 参考需要共享向量验证；如果各 target 自行调用默认 formatter，仍可能产生 drift。
- `-0` 归一为 `0` 会放弃负零可观察性。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- Generator MUST 在 `emit-context` 统一建模 optional ABI，不允许各模板手写不同参数顺序；focused artifact test 必须断言 C prototype 与六 target binding。
- Runtime / SDK MUST 复用同一浮点 canonical 向量，覆盖 `0`、`-0`、整数型浮点、指数边界、subnormal 与 round-trip 边界。
- SPEC 明确 OFSL v1 不保留负零语义；如未来需要负零可观察性，必须另走 RFC。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/optional-out-present-after-value: 顶层 `optional<T>` 返回 MUST 在完整 `T` out 参数组之后追加 `int32_t* out_present`，成功时只写 0/1，空值时 SDK MUST 忽略 `T` out 参数; bind=feature/optional-out-present-and-float-canonical-spelling
- policy/optional-probe-present: `optional<buffer-like T>` Probe MUST 写出 `out_present`；空值时 `out_present=0` 且 `out_len=0`; bind=feature/optional-out-present-and-float-canonical-spelling
- policy/float-ryu-canonical: composite JSON 内 `float32` / `float64` MUST 使用 Ryu32 / Ryu64 shortest round-trip 参考拼写，并将 `-0` 输出为 `0`; bind=feature/optional-out-present-and-float-canonical-spelling
- policy/formatter-drift-ban: SDK / Runtime MUST NOT 依赖宿主默认 formatter 产生 canonical JSON 浮点文本；fixed/scientific/exponent 拼写必须由共享向量约束; bind=feature/optional-out-present-and-float-canonical-spelling
- policy/accepted-not-implemented: RFC accepted 只批准实现，代码与跨语言 matrix 未通过前不得声明该能力已交付; bind=feature/optional-out-present-and-float-canonical-spelling

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

RFC-0010 已按 owner 授权采用 `A1B1` 并处于 accepted；本状态只代表稳定决策获批。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

将该决策同步到类型系统、C API 规格和 Plan 0017，为后续 TDD 实现提供唯一 SSOT。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

`out_present` 参数位置、类型与空值语义已冻结；Ryu32/Ryu64 浮点 canonical spelling 参考已冻结。Generator、Runtime、六 target、optional ABI 与 matrix 实现仍为 pending。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0 | 2026-07-18 | owner 授权采用 A1B1：顶层 optional 在完整 T out 参数组后追加 `out_present`，浮点 canonical spelling 以 Ryu32/Ryu64 为参考。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/optional-out-present-and-float-canonical-spelling: partial: RFC-0010 已 accepted 并同步规格，Generator、Runtime、六 target 与 matrix 实现仍 pending; type=doc; files=docs/rfc/RFC-0010-optional-out-present-and-float-canonical-spelling.md,docs/architecture/spec-idl-ir/types.md,docs/architecture/SPEC-CAPI.md,docs/_tooling/plan/0017-ofsl-low-risk-ts-contract-closure-plan.md; tests=docs/rfc/RFC-0010-optional-out-present-and-float-canonical-spelling.md

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc-0010-owner-decision: pass: owner 授权继续并采用 A1B1；本记录只声明决策已批准，不声明代码已实现; covers=policy/optional-out-present-after-value,policy/optional-probe-present,policy/float-ryu-canonical,policy/formatter-drift-ban,policy/accepted-not-implemented; reviewed=owner; datetime=2026-07-18T20:08:41+08:00
