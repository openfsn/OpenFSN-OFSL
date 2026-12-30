---
id: ofsl-spec-ofstd-memory
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: active
module: ofstd
version: "1.0"
datetime: "2026-08-14T18:32:17.802Z"
---

# title [OFSTD v0.3 Memory、Buffer、Text 与 Encoding 规格]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围与边界 |
| `requirements` | 需求定义 |
| `structuredRules` | 约束规则 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSTD v0.3.0 Memory、Buffer、Text 与 Encoding 计划](../_tooling/plan/0026-ofstd-v0-3-0-memory-buffer-text-encoding-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

冻结 OFSTD v0.3 的安全 bytes、唯一有界 Buffer、严格 UTF-8 与 canonical Hex/Base64 字段级契约，使 DSL、IR、IDL、Generator、C ABI、唯一 Core 与六 SDK 保持同源。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Plan 0026 已完成公共 RED→GREEN、RFC-0015 owner lifecycle 复用、独立 findings-first 审计和 clean-checkout v0.3 release gate；本规格记录已验收边界，不另建实现。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

面向 OFSTD 维护者、Compiler/Generator、C API/Core、Native/WASM 与 TypeScript、C++、Node、PHP、Java、Python SDK 评审者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

只覆盖 memory unit；不得新增 ofstd_* ABI、第二 registry、第二 allocator、第二 Core、跨实例句柄传递或普通 OFSL 模块迁移，thread_safe 线性化仍归 Plan 0029。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

覆盖安全 bytes 操作、固定 max_size 的 opaque Buffer、严格 UTF-8 validate/count/decode/encode/compare 与 Hex/Base64/Base64URL 严格编解码。Buffer 只通过显式 handle 和两阶段 copy 读取；不提供 C string、隐式修复、无界容器、跨 unit resource 或宿主 allocator fallback。

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] `.ofsl.ts` 是唯一契约书写面，IR/IDL/C ABI/六 SDK 均由同一链生成。
- [x] `bufferCreate` 与 `bufferCreateCopy` 使用同一 owner envelope、唯一 registry 和现有 `ofsn_alloc`/`ofsn_free`。
- [x] 所有 bytes 长度在进入 `size_t` 前检查，Base64 输出公式使用 checked add/multiply。
- [x] Buffer 失败保持原值，close 幂等，wrong-owner/stale handle fail-closed。
- [x] UTF-8 和 Base64 严格拒绝非法输入，不做替换、忽略、normalization 或宽松 padding。
- [x] Native/WASM、六 SDK、sanitizer、matrix、package、fresh consumer 与 add-only baseline 已分别验收。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/single-chain: Memory契约与SDK MUST 只经DSL→IR→IDL→Generator→C ABI→Core链路; bind=feature/memory-spec
- policy/single-owner: Buffer MUST 复用RFC-0015唯一registry/envelope与ofsn_alloc/free; bind=feature/memory-spec
- policy/checked-lengths: 所有bytes长度与输出公式 MUST 在转换或分配前checked; bind=feature/memory-spec
- policy/strict-text: UTF-8与Base64 MUST 严格拒绝非法输入且不得隐式修复; bind=feature/memory-spec
- policy/instance-isolation: resource handle MUST 绑定Native/WASM owner且禁止跨实例传递; bind=feature/memory-spec
- policy/evidence-ceiling: v0.3通过 MUST NOT 推导v0.4、普通模块迁移或OFSTD v1.0完成; bind=feature/memory-spec

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/memory-spec: done: 已冻结Memory/Buffer/Text/Encoding字段、所有权、长度、错误、双轨和六SDK一致性边界; type=doc; files=docs/architecture/SPEC-OFSTD-Memory.md,docs/_tooling/plan/0026-ofstd-v0-3-0-memory-buffer-text-encoding-plan.md; tests=docs/architecture/SPEC-OFSTD-Memory.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/memory-spec-acceptance: pass: 规格与Plan 0026完成态、独立审计P0/P1/P2=0及v0.3 release receipt一致; tests=docs/architecture/SPEC-OFSTD-Memory.md; covers=policy/single-chain,policy/single-owner,policy/checked-lengths,policy/strict-text,policy/instance-isolation,policy/evidence-ceiling; reviewed=Codex-main; datetime=2026-08-15T02:28:26+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

completed；v0.3 字段、实现、跨端证据与 release receipt 已闭环。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持 v0.3 add-only 与所有权语义稳定，并阻止后续版本复制 Memory Core 或提前迁移普通模块。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

本规格只证明 v0.3 Memory/Buffer/Text/Encoding 完成；Plan 0027 及后续版本仍须独立执行各自契约、RED→GREEN与验收门禁。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0 | 2026-08-15 | 记录v0.3完成态的Memory、Buffer、strict UTF-8、Encoding、资源所有权、六SDK与证据边界。
