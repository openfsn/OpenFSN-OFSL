---
id: ofsl-rfc-0009-composite-json-leaf-wire
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: accepted
module: root
version: "1.0"
datetime: "2026-07-18T08:57:27.937Z"
rfc: "0009"
title: composite-json-leaf-wire
created: "2026-07-18"
owners: owner
approvers: owner
triggers: none
related_prs: none
---

# title [RFC-0009 复合 JSON 特殊叶类型 wire]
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

为既有 IDL v1 `utf8_json` 复合编码补齐 `bytes`、`int64`、`uint64` 叶值的唯一跨语言 wire，使 Generator、Native/WASM 与各 SDK 可在不猜测、不丢精度的前提下确定性编解码。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`SPEC-IDL-IR` 已规定 struct / array / map / optional 走 UTF-8 JSON，但此前未定义复合值内部的二进制与 64 位整数表达。owner 于 2026-07-18 选择方案 A：标准 Base64 与十进制字符串。本 RFC 编号为 `0009`，状态为 `accepted`，owner 与 approver 均为 `owner`，当前八类治理触发项均未命中，关联 PR 为空；这些字段同时写入 front matter，供离线审计。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL Compiler、Generator、C API、Runtime、TS/WASM、C++、Node、PHP、Java、Python SDK 与跨语言 matrix 维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本决策只约束 struct / array / string-key map / optional 的 UTF-8 JSON payload 内部 leaf。顶层 `bytes` 继续使用 ptr+len buffer，顶层 `int64` / `uint64` 继续使用既有标量或 out 参数，C ABI 签名不变；`encoding.composite` 仍为 `utf8_json`。本决策不新增 IDL Schema 字段、类型构造器、版本协商、ABI 符号或错误码，也不允许 resource 进入复合类型。若实现发现必须新增字段、构造器或 negotiation，必须停止并重新进入 RFC / Schema major 评估。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

**核心结论**：复合 JSON 内 `bytes` MUST 使用 RFC 4648 标准 Base64 JSON string，`int64` / `uint64` MUST 使用规范十进制 JSON string；decoder MUST 由 IDL expected type 做 schema-directed decode，禁止按 JSON 值外观猜测类型。

| 决策项 | 强制规则 | 论证 |
|---|---|---|
| `bytes` wire | 使用标准字母表 `A-Z a-z 0-9 + /`；padding 必须是长度所需的 canonical `=`；空 bytes 编码为 `""` | 标准 Base64 在六语言均可无损实现，JSON string 可稳定承载任意二进制 |
| `bytes` 拒绝集 | 拒绝 whitespace、URL-safe `-` / `_`、缺失或多余 padding、非法字符、非法长度与未使用 pad bits 非零等 noncanonical 表达；decoder MUST 以严格解析后重新编码相等或等价的严格算法完成 canonical 检查 | 同一 bytes 只允许一个 wire，避免 hash、snapshot 与跨语言结果漂移 |
| `int64` wire | JSON string 只允许 `0`、`[1-9][0-9]*` 或 `-[1-9][0-9]*`；范围为 `-9223372036854775808..9223372036854775807` | 避免 JavaScript number 精度损失并保证十进制表示唯一 |
| `uint64` wire | JSON string 只允许 `0` 或 `[1-9][0-9]*`；范围为 `0..18446744073709551615` | 所有宿主可先按十进制校验再映射到本地无符号表示 |
| 整数拒绝集 | 拒绝 JSON number、`+`、前导零、`-0`、小数、指数、空串、空白与越界值 | 禁止宿主解析器自动修复或窄化 |
| schema-directed decode | decoder 根据 IDL expected type 区分普通 `string`、Base64 `bytes` 与十进制 `int64` / `uint64`；不得引入自描述 tag | 保持现有 Schema 与 payload 形态，符合 P15 |
| 版本影响 | 这是 accepted RFC 批准的 add-only 语义闭合；不提升 IDL Schema major | 当前下游尚未支持该复合 leaf，不存在需兼容的已发布生成行为，且无字段、构造器或 ABI 变化 |
| 顶层 ABI | 顶层 bytes / int64 / uint64 继续使用既有 ABI，不得套用本 RFC 的 JSON string 形式 | 将影响限定在 composite transport，避免无关 ABI 变化 |

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 标准 Base64 + 规范十进制字符串 | 是 | 六语言成熟、无精度损失、不改 Schema、payload 紧凑 | 依赖 IDL expected type 解码 | 与现有 `utf8_json`、P12/P13/P15 最一致 |
| tagged object（如 `$bytes` / `$i64`） | 否 | payload 自描述，动态读取时类型显式 | 增加保留 key、嵌套对象与模板复杂度，可能需要 Schema/negotiation | 当前 IDL 已提供 expected type，自描述收益不足以覆盖稳定面成本 |
| defer：暂不支持复合内 bytes/i64/u64 | 否 | 不新增稳定语义，实现范围最小 | 低风险 TS 复合契约无法完整闭环，六语言能力继续分叉 | owner 已明确选择完成该闭环 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- 六语言 Generator 与 Runtime 获得唯一 wire，可用共享向量验证同值字节级一致。
- `int64` / `uint64` 不经过 JSON number，TS/JS 不再有超过 `2^53-1` 的静默精度损失。
- 现有 IDL v1 Schema、C ABI 与 `encoding.composite` 均保持不变，实施范围可限定在 codec 与生成模板。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- JSON string 本身不携带 leaf 类型，脱离 IDL 的通用 JSON 消费者不能判断其是文本、二进制还是 64 位整数。
- 严格 canonical Base64 与十进制校验比宿主默认 decoder 更严格，宽松历史输入会被拒绝。
- 每个 SDK target 若自行实现校验，可能产生 padding、范围或错误映射差异。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- Generator / Runtime MUST 只按 IDL expected type 生成 codec，并以共享正反向向量判定 ordinary string 与特殊 leaf 不混淆。
- 各 target MUST 拒绝 noncanonical 输入，不得为了兼容宿主默认行为做 trim、URL-safe 替换、补 padding或数值窄化。
- 复用单一规范向量覆盖空值、边界值、越界、padding 与非法字符；Native/WASM 及可用 SDK lane 输出不一致即 fail-fast。
- 任何实现若需要 Schema 字段、tag negotiation 或新构造器，维护者 MUST 停止本计划并重新评估 Schema major，不得继续扩写本 RFC 的授权范围。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/composite-bytes-base64: composite 内 bytes MUST 使用 RFC 4648 标准 Base64 JSON string，空值为 `""`，canonical padding 精确匹配，拒绝 whitespace、URL-safe 字母表与所有 noncanonical 表达; bind=feature/composite-json-leaf-wire
- policy/composite-i64-decimal-string: composite 内 int64/uint64 MUST 使用规范十进制 JSON string，禁止 plus、前导零、negative zero、number/exponent/decimal 并严格校验各自范围; bind=feature/composite-json-leaf-wire
- policy/schema-directed-leaf-decode: SDK/Runtime MUST 由 IDL expected type 解码普通 string、bytes、int64 与 uint64，禁止基于字符串外观猜测或引入隐式 tag; bind=feature/composite-json-leaf-wire
- policy/composite-only-no-abi-change: 本 RFC MUST 只影响 composite 内 leaf，顶层 bytes/int64/uint64 ABI、encoding.composite、Schema 字段与类型构造器保持不变; bind=feature/composite-json-leaf-wire
- policy/schema-change-stop: 实现若需要新增 Schema 字段、构造器或 negotiation MUST 立即停止并重新进入 RFC/major 评估; bind=feature/composite-json-leaf-wire
- policy/accepted-not-implemented: RFC accepted 只批准实现，代码与跨语言 matrix 未通过前不得声明该能力已交付; bind=feature/composite-json-leaf-wire

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

RFC-0009 已由 owner 选择方案 A 并处于 accepted；本状态只代表稳定 wire 决策获批。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

将该决策同步到 IDL/IR、C API、SDK 规格和计划 G0，为后续 TDD 实现提供唯一 SSOT。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

标准 Base64、规范十进制字符串、schema-directed decode、composite-only 边界和 Schema 变更停止条件已确定；代码、Generator、Runtime 与 matrix feature 仍为 pending。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0 | 2026-07-18 | owner 选择方案 A，accepted 标准 Base64与规范十进制字符串作为 composite JSON 特殊叶类型 wire。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/composite-json-leaf-wire: partial: RFC-0009 已 accepted 并完成 SPEC 同步，Generator、Runtime、六 target 与 matrix 实现仍 pending; type=doc; files=docs/rfc/RFC-0009-composite-json-leaf-wire.md,docs/architecture/spec-idl-ir/types.md,docs/architecture/spec-idl-ir/json-idl.md,docs/architecture/SPEC-CAPI.md,docs/architecture/SPEC-SDK.md; tests=docs/rfc/RFC-0009-composite-json-leaf-wire.md

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc-0009-owner-decision: pass: owner 明确选择方案 A，并批准标准 Base64、规范十进制字符串、schema-directed decode 与 composite-only 边界；本记录不声明代码已实现; covers=policy/composite-bytes-base64,policy/composite-i64-decimal-string,policy/schema-directed-leaf-decode,policy/composite-only-no-abi-change,policy/schema-change-stop,policy/accepted-not-implemented; reviewed=owner; datetime=2026-07-18T17:00:00+08:00
