---
id: ofsl-rfc-0023-id-snowflake-module-intake
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: accepted
module: id
version: "0.2"
datetime: "2026-09-09T00:00:00+08:00"
rfc: "0023"
title: id-snowflake-module-intake
created: "2026-09-09"
owners: OFSL-maintainer
approvers: OFSL-maintainer
triggers: new_module
related_prs: none
supersedes: none
superseded_by: none
---

# title [RFC-0023 ID Snowflake64 模块与通用接入链准入]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

本 RFC 已准入 `id` family 的首个 `id_snowflake` 契约单元，并以真实模块验证 OFSL 通用编译与交付链；本批准只放行 G1–G5 实施，不代表任何技术 GREEN 或 formal release。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 指向模块准入规格与执行计划 |
| `overview` | 说明触发、读者和范围 |
| `decision` | 冻结模块与通用链边界 |
| `alternatives` | 比较主要方案 |
| `consequences` | 说明收益、风险与缓解 |
| `structuredRules` | 列出可验证约束 |
| `featureList` | 记录待交付项 |
| `acceptanceRecords` | 记录审批与文档状态 |
| `currentStatus` | 记录当前阻塞 |
| `versionHistory` | 记录版本变化 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL 模块准入与 Context 权限策略](../_cross-module/spec/0001-ofsl-module-intake-and-context-policy.md)

执行计划：[ID Snowflake64 模块与通用接入链验证计划](../id/plan/0001-id-snowflake-and-module-intake-validation-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

`id` 命中 `new_module` RFC 触发条件。本文在实现前冻结首单元与验收边界，防止用模块专用 runner、第二 registry 或手写生成物掩盖共享链缺口。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

执行计划已定义 Snowflake64 契约、同源向量和 G0–G5。本 RFC 只决定准入，不证明 DSL、Core、构建、消费者或 release 已完成。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 维护者与 Compiler、Generator、Core、SDK、matrix、消费者验收负责人。读者据此判断 `id_snowflake` 是否获准进入唯一通用链。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

范围仅含显式时间 Snowflake64、状态恢复、空权限、Native/WASM 双轨与通用链验针。不含 UUID、Snowflake128、节点分配、安全 token、集群唯一性、隐式时钟、等待、业务编排、新 PAL 公共面、依赖边或错误码。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

**决策：**唯一 `ofsl/registry/modules.json` 可登记 `family=id`、composition=`id` 与首单元 `id_snowflake`；该 profile 不加入默认 `activeProfiles`，实现必须复用 DSL→Compiler→IR/IDL→Generator→C ABI/SDK→Core→Native/WASM→matrix→pack/materialize→source-free consumer 主链。

规范性契约完整绑定执行计划的 `namingAndIdentity`、`contractPlan`、`toolchainProbe`、`testPlan` 与 `structuredRules`：DSL canonical=`IdSnowflake`，公开 owner=`id.snowflake.IDSnowflake`，包=`@openfsn/ofsl-id`，C ABI=`ofsn_snowflake_create/read/get/parse/destroy`；所有操作为 v2 portable、同步、`requires=[]`，resource 为 linearized/thread-safe/independent。Snowflake64 使用显式 `timestampMs`、41/5/5/12 位布局、4096 序列、既有错误码与失败无突变；Commons 仅作只读兼容来源。

`family=id` 是逻辑 composition，不等于 PAL Provider。共享构建只能依据显式 registry/build provider 声明要求 PAL；禁止 `id` 特判或伪造 `id_provider`。accepted 后必须同步 Architecture、SPEC-Modules、父级准入规范、RFC 索引和执行计划，经逐字段 readback 后才进入 G1。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| `id` family + 首单元复用通用链 | 是 | 范围小，可验证共享 owner | 需完整 G1–G5 | 符合计划双目标 |
| 先实现再补 RFC | 否 | 较早看到算法结果 | 公共面未经批准 | 违反 RFC-before-code |
| 增加专用 runner/registry/provider | 否 | 初期接线直接 | 形成第二真源 | 违反通用链目标 |
| Core 隐式取时并等待 | 否 | 接近传统 API | 不确定且难跨轨复现 | 违反显式时间契约 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- 维护者获得一个无模块特判的真实 intake 样本，可量化通用链简单度。
- Native/WASM、TS/C++ SDK 共用向量，可直接发现 bigint、状态与生命周期分叉。
- family、unit、owner、C symbol 在实现前冻结，避免双真源。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- 当前 CMake 把逻辑 family 等同 Provider，会阻塞无 PAL family。
- 当前 matrix 对 typed scalar/struct/resource sequence 支持不足。
- 必需宿主或工具缺失时只能 blocked，不能缩减 required lanes。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- G1 先用无业务名中性 fixture 固定 CMake 与 matrix RED，再修共享 owner 并回归既有 profile。
- 模块 owner 只写 DSL、Core、向量和消费者；IR/IDL/C ABI/SDK/dist 均由通用入口生成。
- G5 分别签署 MODULE、CHAIN、INTAKE_SIMPLE 与 release 结论，缺证据不提升状态。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/id-rfc-gate: RFC 未 accepted 或五份 SSOT 未 readback 时禁止生产实现; bind=feature/id-governance,feature/id-contract
- policy/id-snowflake-first-unit: 首批只允许 `id_snowflake` Snowflake64; bind=feature/id-contract
- policy/explicit-time-single-core: Core 只接受显式时间且是算法与状态唯一实现; bind=feature/id-core
- policy/no-id-special-case: 共享链不得新增 `id`、`id_snowflake` 或伪 Provider 特判; bind=feature/generic-chain
- policy/generic-red-first: CMake provider 与 typed/resource sequence 缺口须先有中性 RED; bind=feature/generic-chain
- policy/generated-only: IR、IDL、C ABI、SDK 与 dist 禁止手改; bind=feature/generated-surfaces
- policy/source-free-consumers: C++ 与 TS/WASM 消费者须绑定同一 artifact manifest; bind=feature/id-delivery
- policy/separate-verdicts: MODULE、CHAIN、INTAKE_SIMPLE 与 release 必须分别判定; bind=feature/intake-scorecard

## featureList [功能清单]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/id-governance: done: RFC-0023 已由 OFSL-maintainer 批准并完成五份 SSOT 同步; type=doc; files=docs/rfc/RFC-0023-id-snowflake-module-intake.md,docs/rfc/README.md,docs/architecture/OFSL-Architecture.md,docs/architecture/SPEC-Modules.md,docs/_cross-module/spec/0001-ofsl-module-intake-and-context-policy.md,docs/id/plan/0001-id-snowflake-and-module-intake-validation-plan.md; tests=docs/rfc/RFC-0023-id-snowflake-module-intake.md
- feature/id-contract: pending: RFC-0023 已放行，待 G1 创建唯一 DSL 并生成 IR/IDL; type=code; files=ofsl/dsl/modules/id_snowflake/,ofsl/ir/id_snowflake/,ofsl/idl/id_snowflake/; tests=tests/modules/id_snowflake/
- feature/generated-surfaces: pending: 待通用 Generator 发射交付面; type=code; files=cpp/c_api/,dist/; tests=tests/generator/
- feature/id-core: pending: 待实现唯一 Core; type=code; files=cpp/core/id_snowflake/; tests=tests/modules/id_snowflake/
- feature/generic-chain: pending: 待以中性 RED 修共享链; type=code; files=ofsl/registry/modules.json,scripts/,tests/framework/,packages/ofsl-consumer-kit/; tests=tests/build/,tests/generator/
- feature/id-delivery: pending: 待验证同候选双轨与消费者; type=code; files=dist/sdk/,dist/_artifacts/,examples/id_snowflake-v2/; tests=tests/modules/id_snowflake/
- feature/intake-scorecard: pending: 待采集六指标及分层结论; type=doc; files=reports/id/,docs/id/plan/0001-id-snowflake-and-module-intake-validation-plan.md; tests=reports/id/

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc-0023-maintainer-approval: pass: OFSL-maintainer 于 2026-09-09 明确批准 RFC-0023，授权同步五份 SSOT 并进入 G1–G5；本记录不提升任何技术 GREEN 或 formal release; covers=policy/id-rfc-gate,policy/id-snowflake-first-unit; reviewed=OFSL-maintainer; datetime=2026-09-09T00:00:00+08:00
- test/rfc-0023-document-scope: pass: 本 RFC 与索引的受管诊断均为 managed-valid，且未进入生产实现; covers=policy/generated-only,policy/separate-verdicts; reviewed=Codex; datetime=2026-09-09T00:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted / G0 governance approval and SSOT sync / G1 pending。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

完成五份 SSOT 的逐字段 readback 与 G0 基线冻结，然后进入 G1 中性 RED。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

RFC-0023 已获 OFSL-maintainer 批准，五份 SSOT 已同步并完成逐字段回读；仍没有生产 DSL、registry、Core、生成物或运行证据。RFC accepted 只放行实施，不等于任何技术 GREEN 或 formal release。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.2 | 2026-09-09 | OFSL-maintainer 批准 RFC-0023，完成 G0 准入放行并要求五份 SSOT readback；G1–G5 仍待实施与验收。
- 0.1 | 2026-09-09 | 创建 proposed 草案，冻结首单元、通用链门禁与待审批状态。
