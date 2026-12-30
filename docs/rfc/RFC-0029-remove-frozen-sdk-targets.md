---
id: ofsl-rfc-0029-remove-frozen-sdk-targets
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: accepted
module: root
version: "1.0.3"
datetime: "2026-09-29T23:40:17+08:00"
rfc: "0029"
title: remove-frozen-sdk-targets
created: "2026-09-29"
owners: OFSL-maintainer
approvers: OFSL-maintainer
triggers: sdk_target_removal,sdk_target_consumer
supersedes: RFC-0019 partial frozen_sdk_asset_retention,RFC-0020 partial frozen_sdk_asset_retention
related_prs: none
---

# title [RFC-0029 移除未发布 frozen SDK targets]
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

[RFC-0019 冻结 Node、PHP、Java 与 Python SDK Target](./RFC-0019-freeze-node-php-java-python-sdk-targets.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

部分取代 RFC-0019 与 RFC-0020 的 frozen asset 保留规则，把未公开发布且无 live consumer 的旧 SDK target 从 OFSL 产品树中彻底移除，避免冻结兼容面继续形成第二投影与维护负担。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

维护者于 2026-09-29 明确要求在 Plan0006 完成后另批删除 Node/Java/PHP/Python SDK，并确认未公开发布。只读盘点确认 Java/PHP/Python 未见本仓消费者；Node 仍被 OFSC 的 Junction 与 workspace:* 依赖消费，因此必须保留到 consumer gate 归零。历史 v0.7 receipts 与真实 Node 消费事实保持不变。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL/OFSC 维护者、Generator/SDK owner、构建与验收代理。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖四 target 的 registry、schema map、模板、专用 emitter/adapter/test/build/pack/materialize 路径。保留 active ts/cpp_sdk、C ABI、Native/WASM、TS 派生 JS、共享 lowering、历史 RFC/receipt/baseline。Node 删除不得先于 OFSC consumer 撤销；不声明 release/security/跨平台 GO。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

**接受分阶段彻底移除，不保留兼容生成入口。** Java/PHP/Python 在 Plan0041 的真实 RED 后删除 target 注册和全部 frozen-only 资产；Node 继续冻结但不开发，直到 OFSC Junction、workspace 依赖和文档映射全部撤销并通过零消费者复核，随后按同一 exact-set 门删除。RFC-0019/0020 关于永久保留 frozen assets、includeFrozen 兼容生成和六 target 验收的规则被本 RFC 部分取代；其历史事实与其他 V2 决策继续有效。理由是未公开发布的非 active 面不应长期形成第二套投影，而 live consumer 必须先迁移，不能由 OFSL 删除制造断链。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 分阶段彻底移除 | 是 | 消除第二投影并保护 live Node consumer | 需双仓迁移与较多清理 | 同时满足无兼容主线和不破坏消费者 |
| 永久冻结保留 | 否 | 无删除成本 | 持续维护 registry/template/test 复活入口 | 与维护者 V2 收敛方向冲突 |
| 四 target 立即一起删除 | 否 | 一次完成 | 会直接破坏 OFSC Node Junction 消费 | live evidence 不允许 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- Generator target 真源只保留 active ts/cpp_sdk，target exact-set 更清晰。
- 删除 includeFrozen/build/pack/materialize 复活入口，减少误用和第二实现面。
- 历史事实与当前产品面分离，验收声明更准确。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- Java/PHP/Python 的历史兼容生成不再可用。
- Node 删除前需跨仓撤销 OFSC consumer，增加迁移成本。
- 共享 Generator 与测试中的六 target 分支需谨慎拆分，存在误删 active 逻辑风险。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- Plan0041 用 registry/template/CLI exact-set RED 和 ci:tooling 证明无复活入口。
- OFSC owner 先撤销 Junction、workspace 依赖和映射，零消费者证据通过后才删除 Node。
- 共享文件只移除 target-specific 分支，保留 active TS/C++、C ABI、WASM 与 Node 进程型测试。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/partial-supersession: 本 RFC 仅取代 RFC-0019/0020 的 frozen asset 保留、includeFrozen 与六 target 兼容验收规则，其他历史事实和 V2 决策保持有效; bind=feature/frozen-target-removal
- policy/no-frozen-revival: 完成后 registry/schema map/CLI/build/pack/materialize/matrix 不得存在 Node/Java/PHP/Python SDK target 或复活入口; bind=feature/frozen-target-removal
- policy/node-consumer-first: OFSC Junction、workspace 依赖与映射未全部撤销时 Node target 删除 MUST fail-closed; bind=feature/node-consumer-retirement
- policy/active-surface-invariant: ts/cpp_sdk、C ABI、Native/WASM、TS 派生 JS 与 Core 语义不得因删除发生变化; bind=feature/active-surface
- policy/history-immutable: 历史 RFC/receipt/candidate/baseline 与既往消费事实不得删除或改写; bind=feature/frozen-target-removal
- policy/no-compatibility-mode: 不提供 alias、fallback、deprecated target、隐藏 includeFrozen 或归档生成入口; bind=feature/frozen-target-removal

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

implemented；OFSC Node consumer 已由 `main` commit `5a6259f` 退役，OFSL 四个 frozen target 与兼容入口已按 Plan0041 实施删除；最终 zero-frozen exact-set 与 tooling 门禁已通过，但不构成 Native 全平台或 release GO。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

维持 RFC-0029 的 no-frozen-target 决策；Plan0041 最终 exact-set / tooling 门禁已通过，不恢复任何 frozen target 或兼容入口。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

OFSC `main` HEAD `5a6259f` 已删除 Node SDK consumer，`packages/ofsl-crypto-node` Junction 路径不存在；OFSL registry 当前只列 active `ts` / `cpp_sdk`，Node/Java/PHP/Python target 与兼容入口已按 Plan0041 实施删除。Plan0041 记录的 focused V1-final exact-set / tooling 门禁已通过；历史 RFC / receipt / baseline 未改，且不据此宣称 release GO。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0.3 | 2026-09-29 | 同步 Plan0041 V1-final exact-set/tooling 门禁通过状态；保持 accepted 与 release claim ceiling。
- 1.0.2 | 2026-09-29 | 更新当前实施状态：OFSC Node consumer 已退役，OFSL 四 frozen target 删除已实施；最终门禁仍 pending。
- 1.0.1 | 2026-09-29 | 补齐 RFC front matter 必填治理字段并明确对 RFC-0019 / RFC-0020 仅部分 supersede frozen SDK 资产保留规则；accepted 状态与决策正文不变。
- 1.0.0 | 2026-09-29 | 接受分阶段移除四 frozen SDK targets，并设置 Node live consumer 前置门。
