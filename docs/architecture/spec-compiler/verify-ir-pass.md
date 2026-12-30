---
id: ofsl-architecture-spec-compiler-verify-ir-pass
type: doc.spec
protocol: aiep@1.0
template: SpecV1
status: active
module: docs
version: "1.5"
datetime: "2026-12-21T12:30:00+08:00"
---

# title [SPEC-Compiler：VerifyIRPass 单次校验红线与执行规范]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本规格定义 OFSL 编译器唯一外部 Verify Pass（VerifyIRPass）的红线触发条件、扁平规则执行模型、VIR-001..VIR-021 规则编号体系、Domain/Category 白名单、Rule Metadata 结构、输出格式与 CI 约束。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级 SPEC 入口 |
| `overview` | 本规格的目的、背景、目标读者与边界 |
| `scope` | 本规格涵盖与不涵盖的内容边界 |
| `requirements` | 可独立验证的 VerifyIRPass 需求清单 |
| `principles` | VerifyIRPass 红线、扁平执行、规则编号与 CI 约束的完整规范条款 |
| `structuredRules` | 可审计的 VerifyIRPass 硬约束 |
| `featureList` | 本规格覆盖的可追踪规范条目 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前状态和迁移说明 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[SPEC-Compiler.md](../SPEC-Compiler.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文由 `SPEC-Compiler.md` 在 P4 阶段机械拆分而来，承载原文 `9.2 VerifyIRPass 红线与扁平规则执行` 的正文内容，并在本轮升级为 SpecV1 强模板。本文与入口索引共同保持原 SPEC 的 SSOT 地位；升级只重组文档结构、补齐 P/F/T 三元追踪，不新增、不删除、不改写字段级规范语义。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

VerifyIRPass 是 `DSL → IR → IDL` 主链中唯一执行外部语义红线校验的 Pass。本文将原先集中在 `requirements` 的详细规范机械迁移到合法 `principles` 章节，以适配当前 `SpecV1` 模板；迁移不改变规则编号、执行顺序、诊断字段、CI 门禁或字段级语义真源。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 编译器维护者、VerifyIRPass 规则实现者与 CI 维护者。读者需要判断 VerifyIRPass fail-fast 条件、domain priority、Rule Metadata 和 CI 约束时，读取本文；需要 Pass 链全貌时回到同目录 pass-chain，需要字段级语义时回到 SPEC-IDL-IR。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本规格规定 OFSL v1 唯一外部 Verify Pass（VerifyIRPass）的内部红线与执行模型。它涵盖红线类别、扁平规则执行、domain priority、Domain/Category 白名单、VIR-001..VIR-021、Rule Metadata、诊断格式、CI 与不变约束；不定义 Pass 链整体职责、Generator 产出或跨版本 ABI 兼容性，IDL / IR 字段级语义真源仍在 SPEC-IDL-IR。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

**本文档涵盖**：

- VerifyIRPass 须覆盖的红线类别（结构 / 命名 / 类型 / 资源 / 错误码 / attributes / 内存）
- v1.1 扁平规则执行模型与 domain priority 固定顺序
- Domain Metadata 与 Category 白名单
- VIR-001..VIR-021 规则编号体系
- Rule Metadata 结构与机器可读文件位置
- 红线触发后的输出格式
- VerifyIRPass CI 约束与升级不变约束

**不在本文档**：

| 内容 | 去 |
|------|---|
| Pass 链整体结构与各 Pass 职责 | 同目录 pass-chain |
| Generator 产出清单与稳定级别 | 同目录 generator-contracts |
| IDL / IR 字段级语义真源 | SPEC-IDL-IR |
| 跨版本 ABI 兼容性检查 | 发布流程与 ABI checker |

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] VerifyIRPass 覆盖结构、命名、类型、资源、错误码、attributes 与内存七类红线，并在首个 fatal diagnostic 后停止。
- [x] 所有 VIR 规则按固定 `(domain priority, rule id)` 顺序扁平执行，禁止新增 staged pipeline、policy engine 或 rule DSL。
- [x] Domain/Category、Rule Metadata、VIR-001..VIR-021 编号和机器注册表位置均有稳定且可校验的定义。
- [x] VIR-009 校验 lifecycle 指向及签名：create 直接返回对应 resource，destroy 恰接收对应 handle 且返回 void。
- [x] v0.6 `resource-lifecycle-linearization` 验收前，VIR-021 精确拒绝 `attributes.thread_safe: true` 的 resource lifecycle 与直接 resource 参数、返回或 `out`；纯值、`false`/缺省和间接 resource 不扩张。
- [x] 失败诊断包含 Domain、Category、Path、Rule、Found、Fix、Severity 与 Doc 八个字段。
- [x] CI 校验 metadata、白名单映射、dependsOn、稳定顺序与 fail-fast 停止行为。
- [x] EmitIDLPass 保持确定性投影，唯一 Verify 点、Pass 链、multi-wasm 与 ABI checker 边界保持不变。

## principles [VerifyIRPass 细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### redlineCoverage [9.2 VerifyIRPass 红线与扁平规则执行]

按 IDL / IR 强制规则，VerifyIRPass 须至少覆盖以下红线：

| 类别 | 红线条目 |
|------|---------|
| **结构** | `idlVersion` / `module` / `namespace` / `encoding` / `types` / `errors` / `services` 必须齐全且 `additionalProperties: false`；`services` 下有且仅有一个键 |
| **命名** | `services` 唯一键名 = `module` 的 PascalCase；`namespace` 首段为 `ofsl`，第二段等于 `module` |
| **类型** | 所有类型引用落在 IDL v1 闭集（详见 SPEC-IDL-IR §6.1）；`map.key` 只能为 `{ "type": "string" }`；`array<resource>` / `map<*, resource>` / `optional<resource>` 一律拒绝；`struct` 内 optional 字段不得被建模为可省略 key |
| **资源与 `binaryUnit`** | `types.*.kind == "resource"` 禁跨契约单元引用（`*.ofsl-types.ts` 后仍保单单元 IDL 自包含）；含句柄单元必声明 `ownerCleanup`（`VIR-009`）；机检结合 DAG 区分同 `binaryUnit` 协作与跨 `binaryUnit` 严禁传句柄（`RFC-0053`/`0055`） |
| **错误码** | `errors` 形态必须是单容器（SPEC-IDL-IR §7.3）；函数 `errors:[]` 内全部为裸名且能在 `errors.values` 找到；`errors.values` 禁止使用 `0`，且必须按数值升序输出；不得列入全局错误码名（SPEC-CAPI §14.1） |
| **attributes** | `async` / `requires` 必填（`requires` 匹配 `^<module>\.[a-z][a-z0-9_]{0,63}$` 且前缀等于 `module`、去重排序）；`ir.v2.1` 必填 6 维 `targetSupport`（`VIR-024` 单次校验）；禁 `encoding` / `sync` / Class B 字段（SPEC-IDL-IR §7.4） |
| **内存** | `ownership` 仅允许出现在顶层 `string` / `bytes` 的 `params` / `returns`；非 `resource` 返回值禁止 `ownership: "borrow"`；缺少持有语义的参数禁止 `ownership: "transfer"`（SPEC-IDL-IR §6.3 / §7.5） |

### flatRuleExecution [9.2.1 VerifyIRPass v1.1 扁平规则执行模型]

`VerifyIRPass` 是 OFSL v1/v2.0 唯一外部 Verify Pass。v1.1 只允许重构其**内部规则组织方式**；v2.0 可增量加入 DSL 派生的 exposure/symbol 规则，但不得改变主链路、不得新增 Pass、不得引入 staged validation pipeline、不得引入 policy engine / rule DSL 执行器。

```text
VerifyIRPass
  ├── RuleRegistry
  │   └── VIR-001..VIR-020 metadata（机器文件：ofsl/registry/verify-ir-rules.json）
  ├── FlatRuleRunner
  │   └── sort by (domain priority, rule id)
  └── DiagnosticReporter
```

**扁平执行流程（强制）**：

```text
load all VIR rules
  → sort by (domain priority, rule id)
  → execute sequentially
  → stop at first fatal diagnostic
```

**domain priority 固定顺序（强制）**：

```text
Schema → Type → Resource → Ownership → AttributePolicy → Error → EmitBoundary
```

**Flat Rule Execution 约束（强制）**：

- Rule 是原子可执行单元；每条 `VIR-*` 规则独立读取 IR，返回 `Diagnostic` 或 `Ok`。
- Domain is a classification tag, not an execution control unit.
- Domain 只作为 metadata 与排序优先级来源，**不得**形成 `Domain → sub pipeline → grouped execution`。
- 只有 `VerifyIRPass` 拥有 control flow：包括规则排序、fail-fast 判定、最终 diagnostic 输出与非零退出码。
- Rule 不得调用 `process.exit`、不得直接写最终错误报告、不得调度其它 rule / domain、不得调用下游 Pass。
- 任一 rule 产生 fatal diagnostic 后，`VerifyIRPass` 必须立即终止，不执行后续 rule。
- 禁止跨 rule 收集后统一排序；`dependsOn` 不得改变执行顺序、跳过规则或触发拓扑调度，只能作为诊断前置说明与测试覆盖依据。

### domainMetadata [9.2.2 Domain Metadata 与 Category 白名单]

| Domain | Category | 说明 |
|--------|----------|------|
| `Schema` | `SCHEMA` | IR / IDL 根结构、必填字段、额外字段、服务容器、命名空间等结构前置条件 |
| `Type` | `TYPE` | IDL v1 类型闭集、复合构造器、optional JSON 语义等类型规则 |
| `Resource` | `RESOURCE` | resource 直接引用、跨模块引用、生命周期 create / destroy 指向等资源规则 |
| `Ownership` | `OWNERSHIP` | `ownership` 出现位置、`borrow` / `transfer` 语义与 DSL 持有标记 |
| `AttributePolicy` | `ATTRIBUTE` | `attributes.async` / `attributes.requires` / `thread_safe` 静态声明与权限命名空间规则 |
| `Error` | `ERROR` | 本地错误容器、函数错误引用、全局错误码禁用规则 |
| `EmitBoundary` | `BOUNDARY` | Class B 字段泄漏、IDL `_` 前缀字段、canonical JSON 输出前置约束 |

`AttributePolicy` 不是运行时安全策略引擎；v1 只做静态声明形态校验。跨版本 ABI 兼容性不属于 `VerifyIRPass`，必须继续由发布流程与 ABI checker 处理，不得并入 `EmitBoundary` 或其它 domain。

### ruleNumbering [VerifyIRPass 规则编号体系]

以下编号体系为强制规范：

每条 Verify 红线必须具备稳定编号，错误输出中的 `Rule` 字段必须使用下表编号。编号一经发布不得复用；废弃规则保留编号并标记 deprecated。RFC-0015 已批准后，v0.2 只新增 `VIR-021`；`VIR-001` ~ `VIR-020` 的编号、语义与诊断保持不变，禁止拆分或重编号既有规则。

| 编号 | Domain | Category | 规则 | DependsOn | Doc |
|------|--------|----------|------|-----------|-----|
| `VIR-001` | `Schema` | `SCHEMA` | IDL / IR 根结构必填字段齐全，且禁止额外字段 | `[]` | SPEC-IDL-IR §7.1 / §8.2 |
| `VIR-002` | `Schema` | `SCHEMA` | `services` 下有且仅有一个键，且键名等于 `module` 的 PascalCase | `["VIR-001"]` | SPEC-IDL-IR §7.2 |
| `VIR-003` | `Schema` | `SCHEMA` | `namespace` 首段必须为 `ofsl`，第二段必须等于 `module` | `["VIR-001"]` | SPEC-IDL-IR §7.1 |
| `VIR-004` | `Type` | `TYPE` | 所有类型引用必须落在 IDL v1 闭集 | `["VIR-001"]` | SPEC-IDL-IR §6.1 |
| `VIR-005` | `Type` | `TYPE` | `map.key` 必须严格为 `{ "type": "string" }` | `["VIR-004"]` | SPEC-IDL-IR §6.2 |
| `VIR-006` | `Resource` | `RESOURCE` | `resource` 禁止出现在 `array` / `map` / `optional` / `struct.fields` 内部 | `["VIR-004"]` | SPEC-IDL-IR §6.1 |
| `VIR-007` | `Ownership` | `OWNERSHIP` | `resource` 类型引用禁止出现 `ownership` | `["VIR-004"]` | SPEC-IDL-IR §6.3 |
| `VIR-008` | `Resource` | `RESOURCE` | `resource` 禁止跨模块引用，且必须引用本模块 `types` 中声明的 resource | `["VIR-004"]` | SPEC-IDL-IR §7.2 |
| `VIR-009` | `Resource` | `RESOURCE` | `resource.lifecycle.create/destroy` 必须指向本模块唯一 service 中存在的函数；`create` 直接返回对应 resource 并允许零个或多个普通输入，`destroy` 恰接收一个对应 handle 且返回 `void` | `["VIR-002", "VIR-008"]` | SPEC-IDL-IR §7.2 |
| `VIR-010` | `Type` | `TYPE` | `struct` 内 `optional<T>` 字段必须保留 key；禁止用缺失字段表达空值 | `["VIR-004"]` | SPEC-IDL-IR §6.2 |
| `VIR-011` | `Ownership` | `OWNERSHIP` | `ownership: "borrow"` 禁止出现在返回值类型引用上 | `["VIR-017"]` | SPEC-IDL-IR §6.3 |
| `VIR-012` | `Ownership` | `OWNERSHIP` | 缺少 `@ofsl.holds` 持有语义的参数禁止使用 `ownership: "transfer"` | `["VIR-017"]` | SPEC-IDL-IR §6.3 / SPEC-DSL §5.6.1 |

### ruleNumbering13To24 [VerifyIRPass 规则编号体系（VIR-013–VIR-024）]

| 编号 | Domain | Category | 规则 | DependsOn | Doc |
|------|--------|----------|------|-----------|-----|
| `VIR-013` | `Error` | `ERROR` | `errors` 必须是单容器，函数 `errors` 必须为本地裸名且存在于 `errors.values`，`errors.values` 不得使用 `0` 且必须按数值升序输出 | `["VIR-001"]` | SPEC-IDL-IR §7.3 |
| `VIR-014` | `Error` | `ERROR` | 函数 `errors` 禁止列出全局错误码名 | `["VIR-013"]` | SPEC-IDL-IR §7.4 / SPEC-CAPI §14.1 |
| `VIR-015` | `AttributePolicy` | `ATTRIBUTE` | `attributes.async` / `attributes.requires` 必填，且 `requires` 缺省非法 | `["VIR-001", "VIR-002"]` | SPEC-IDL-IR §7.4 |
| `VIR-016` | `EmitBoundary` | `BOUNDARY` | `attributes.encoding` / `attributes.sync` / `_passes.*` / `_provenance.*` 等 Class B 字段禁止进入 IDL | `["VIR-001"]` | SPEC-IDL-IR §7.4 / §8.3 |
| `VIR-017` | `Ownership` | `OWNERSHIP` | `ownership` 仅允许出现在顶层 `string` / `bytes` 的 `params` / `returns` 类型引用上 | `["VIR-004"]` | SPEC-IDL-IR §6.3 |
| `VIR-018` | `AttributePolicy` | `ATTRIBUTE` | `attributes.requires` 必须匹配 `^<module>\.[a-z][a-z0-9_]{0,63}$`，权限前缀必须等于当前 `module`，禁止跨模块 / 自定义命名空间，数组必须去重并按字典序排序 | `["VIR-015"]` | SPEC-IDL-IR §7.4 |
| `VIR-019` | `EmitBoundary` | `BOUNDARY` | 新增 Class B 字段名必须以 `_` 开头，且 EmitIDLPass 必须剥离所有 Class B 字段；IDL 中禁止任何 `_` 前缀字段 | `["VIR-001", "VIR-016"]` | SPEC-IDL-IR §8.3 |
| `VIR-020` | `EmitBoundary` | `BOUNDARY` | 复合 JSON 输出必须满足 canonical JSON 规则 | `["VIR-001"]` | SPEC-IDL-IR §6.2 |
| `VIR-021` | `AttributePolicy` | `ATTRIBUTE` | v0.6 `resource-lifecycle-linearization` 验收前，`attributes.thread_safe: true` 禁止用于 resource lifecycle 函数，或参数、返回和 `out` 的直接 resource 类型；不递归检查 optional / array / map / struct 内 resource | `["VIR-006", "VIR-009", "VIR-015"]` | SPEC-IDL-IR §7.4 |
| `VIR-024` | `AttributePolicy` | `ATTRIBUTE` | `ir.v2.1` 6 维 `targetSupport`（`windows`/`linux`/`macos`/`web`/`android`/`ios`）与四态闭集单次校验，非 `supported` 必配 `1..256` B reason；`build-semantic-model.mjs` 仅读 `export default abstract class` 紧邻 JSDoc，`Foundation` 六维均 `supported`，Generator 禁重解析 DSL | `["VIR-001", "VIR-002"]` | SPEC-DSL §5.6.3 / RFC-0056 |

### ruleMetadata [9.2.3 Rule Metadata 结构]

`RuleRegistry` 中每条规则必须至少包含以下 metadata；机器可读文件固定为 `ofsl/registry/verify-ir-rules.json`，schema 固定为 `ofsl/schema/verify-ir-rule-registry.v1.schema.json`：

```json
{
  "id": "VIR-015",
  "domain": "AttributePolicy",
  "category": "ATTRIBUTE",
  "severity": "ERROR",
  "stage": "VerifyIR",
  "dependsOn": ["VIR-001", "VIR-002"],
  "doc": ["SPEC-IDL-IR §7.4"]
}
```

`dependsOn` 只描述诊断前置关系与测试覆盖依据；v1.1 禁止据此引入动态拓扑调度器、规则 DSL 或可配置 policy engine。执行顺序仍由 §9.2.1 的 `(domain priority, rule id)` 固定排序决定。

### diagnosticFormat [9.2.4 红线触发后的输出格式]

`VerifyIRPass` 输出必须包含 `Domain`、`Category`、`Path`、`Rule`、`Found`、`Fix`、`Severity` 与 `Doc` 字段：

```text
[VerifyIRPass FAIL] ofsl/ir/crypto/crypto.ir.json

Domain:   AttributePolicy
Category: ATTRIBUTE
Path:     services.Crypto.functions.encrypt.attributes.requires
Rule:     VIR-015
Found:    missing field "requires"
Fix:      Add `"requires": []` for no-permission functions, or list valid permission scopes like `"requires": ["crypto.encrypt"]`.
Severity: ERROR
Doc:      SPEC-IDL-IR §7.4 / OFSL-Core §C9
```

### ciConstraints [9.2.5 VerifyIRPass CI 约束]

CI 必须覆盖以下规则：

- 每条 `VIR-*` 规则必须存在 `domain` / `category` / `severity` / `stage` / `dependsOn` metadata。
- `domain` 与 `category` 必须属于 §9.2.2 白名单，且二者映射一致。
- `stage` 必须为 `VerifyIR`；v1.1 的 `severity` 必须为 `ERROR`。
- `dependsOn` 引用的规则必须存在；禁止引用 deprecated 或未知规则。
- 扁平规则执行顺序必须稳定为 §9.2.1 指定的 `(domain priority, rule id)` 排序。
- 构造跨 domain 错误样例，验证 `VerifyIRPass` 在第一个 fatal rule 后立即停止，不执行后续 rule。

### invariants [9.2.6 不变约束]

本节升级不改变以下 v1 约束：

- IR → IDL 仍只有 `VerifyIRPass` 一个 Verify 点。
- `EmitIDLPass` 仍只是确定性投影函数，不做额外语义校验或语义变换。
- Pass 链结构不变，不新增 `VerifyIDLPass` 或 staged validation pipeline。
- multi-wasm 模型不受影响。
- 跨版本 ABI 兼容性检查不并入 `VerifyIRPass`，继续由发布流程与 ABI checker 承担。

**v2.0 激活边界（目标契约，实施 pending）**：v2.0 可在同一 `VerifyIRPass` 中增加 exposure、public owner/subject/verb、resource capability 与全局 symbol collision 规则；这些规则只读取 DSL→IR 的字段，不读取 registry 推断语义。v1 add-only baseline 与 v2.0 breaking baseline/cutover 的兼容性判断仍属于 release/baseline checker，不得下沉为第二 Verify。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### virExecutionRules [执行模型与编号规则]

- policy/verify-ir-redline-coverage: VerifyIRPass 必须至少覆盖结构/命名/类型/资源/错误码/attributes/内存七类红线，并在命中时 fail-fast; bind=feature/verify-ir-redlines
- policy/flat-rule-execution: v1.1 只允许重构 VerifyIRPass 内部规则组织，不得改变主链路、新增 Pass、引入 staged validation pipeline 或 policy engine/rule DSL 执行器；执行顺序必须按 (domain priority, rule id) 固定排序并在首个 fatal diagnostic 后立即终止; bind=feature/flat-execution-model
- policy/rule-atomicity: 每条 VIR-* 规则是原子可执行单元，独立读 IR 返回 Diagnostic 或 Ok，不得调用 process.exit、写最终报告、调度其它 rule/domain 或调用下游 Pass；domain 仅作分类与排序优先级，不得形成 sub pipeline 分组执行; bind=feature/flat-execution-model,feature/domain-whitelist
- policy/domain-category-whitelist: domain 与 category 必须属于白名单且二者映射一致；AttributePolicy 不是运行时安全策略引擎，跨版本 ABI 兼容性不得并入 EmitBoundary 或其它 domain; bind=feature/domain-whitelist
- policy/rule-numbering-stable: 每条 Verify 红线必须具备稳定编号（`VIR-001..VIR-024`），编号一经发布不得复用，废弃规则保留编号并标记 deprecated；不得修改、拆分或重编号既有规则; bind=feature/rule-numbering

### virPolicyAndGateRules [Metadata、目标支持度与 CI 规则]

- policy/rule-metadata-required: 每条规则必须含 id/domain/category/severity/stage/dependsOn/doc metadata，机器文件固定为 ofsl/registry/verify-ir-rules.json，dependsOn 仅描述诊断前置与测试覆盖，不得据此引入动态拓扑调度器/规则 DSL/可配置 policy engine; bind=feature/rule-metadata
- policy/resource-thread-safe-deferral: v0.6 resource-lifecycle-linearization 验收前，attributes.thread_safe=true 的 lifecycle、直接 resource params/returns/out MUST 由 VIR-021 拒绝；纯值、false/缺省及 optional/array/map/struct 间接 resource MUST NOT 触发；resource out 原 VIR-004 MUST 保留; bind=feature/resource-thread-safe-deferral
- policy/target-support-single-verify: build-semantic-model.mjs 仅读 class 紧邻 JSDoc；仅 VerifyIRPass（VIR-024）单次校验 6 维 targetSupport（非 supported 必配 1..256 B reason），Foundation 六维 supported，Generator 禁重解析 DSL; bind=feature/verify-ir-redlines,feature/rule-numbering
- policy/diagnostic-output-format: VerifyIRPass 红线触发后的输出必须包含 Domain/Category/Path/Rule/Found/Fix/Severity/Doc 字段; bind=feature/diagnostic-output
- policy/verify-ir-ci-gate: CI 必须校验每条规则 metadata 齐全、domain/category 映射一致、stage 为 VerifyIR 且 severity 为 ERROR、dependsOn 引用存在、执行顺序稳定，并验证首个 fatal rule 后立即停止; bind=feature/ci-constraints
- policy/verify-ir-invariants: 升级不得改变唯一 Verify 点、EmitIDLPass 投影与 Pass 链；依 RFC-0053/0055 校验 *.ofsl-types.ts 后 IDL 自包含、含句柄单元 ownerCleanup(VIR-009) 及同/跨 binaryUnit 句柄边界; bind=feature/invariants
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/verify-ir-redlines: done: 定义 VerifyIRPass 须覆盖的七类红线（结构/命名/类型/资源/错误码/attributes/内存）; type=doc; files=docs/architecture/spec-compiler/verify-ir-pass.md; tests=docs/architecture/spec-compiler/verify-ir-pass.md
- feature/flat-execution-model: done: 定义 v1.1 扁平规则执行模型、domain priority 固定顺序与 Flat Rule Execution 约束; type=doc; files=docs/architecture/spec-compiler/verify-ir-pass.md; tests=docs/architecture/spec-compiler/verify-ir-pass.md
- feature/domain-whitelist: done: 定义 Domain Metadata 与 Category 白名单及其映射关系; type=doc; files=docs/architecture/spec-compiler/verify-ir-pass.md; tests=docs/architecture/spec-compiler/verify-ir-pass.md
- feature/rule-numbering: done: 定义 VIR-001..VIR-021 规则编号体系与编号稳定性约束; type=doc; files=docs/architecture/spec-compiler/verify-ir-pass.md; tests=docs/architecture/spec-compiler/verify-ir-pass.md
- feature/rule-metadata: done: 定义 Rule Metadata 结构与机器可读文件/schema 位置; type=doc; files=docs/architecture/spec-compiler/verify-ir-pass.md; tests=docs/architecture/spec-compiler/verify-ir-pass.md
- feature/resource-thread-safe-deferral: done: VIR-021 拒绝 thread_safe lifecycle/direct resource; type=code; files=scripts/compiler/lib/verify-ir.mjs,ofsl/registry/verify-ir-rules.json; tests=tests/compiler/resourceThreadSafeDeferral.test.mjs,scripts/quality/check-verify-ir-rules.mjs
- feature/diagnostic-output: done: 定义红线触发后的诊断输出格式（八字段）; type=doc; files=docs/architecture/spec-compiler/verify-ir-pass.md; tests=docs/architecture/spec-compiler/verify-ir-pass.md
- feature/ci-constraints: done: 定义 VerifyIRPass CI 约束（metadata、映射、stage/severity、dependsOn、排序、fail-fast 停止）; type=doc; files=docs/architecture/spec-compiler/verify-ir-pass.md; tests=docs/architecture/spec-compiler/verify-ir-pass.md
- feature/invariants: done: 定义本节升级的 v1 不变约束（唯一 Verify 点、投影、Pass 链结构、multi-wasm、ABI 兼容性边界）; type=doc; files=docs/architecture/spec-compiler/verify-ir-pass.md; tests=docs/architecture/spec-compiler/verify-ir-pass.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/resource-thread-safe-deferral-green: pass: 有效 RED 后，VIR-021 精确覆盖 lifecycle、直接参数/返回/out、纯值、false/缺省和间接 resource 边界；`check:verify-ir-rules` 同步通过，未实现 v0.6 并发状态机; tests=tests/compiler/resourceThreadSafeDeferral.test.mjs,scripts/quality/check-verify-ir-rules.mjs; covers=policy/resource-thread-safe-deferral,policy/rule-numbering-stable,policy/rule-metadata-required,policy/verify-ir-ci-gate; reviewed=green-runner; datetime=2026-08-14T15:01:20+08:00
- test/verify-ir-pass-specv1-migration: pass: AIAudit 黑盒审计返回 `aiaudit.template-binding.ok`，本文 `SpecV1` 模板绑定通过；VerifyIRPass 红线/扁平执行/规则编号/CI 约束等全部 policy 已绑定本文件 feature，P/F/T 交叉引用自洽; covers=policy/verify-ir-redline-coverage,policy/flat-rule-execution,policy/rule-atomicity,policy/domain-category-whitelist,policy/rule-numbering-stable,policy/rule-metadata-required,policy/diagnostic-output-format,policy/verify-ir-ci-gate,policy/verify-ir-invariants; reviewed=Claude; datetime=2026-06-04T22:23:39+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active 状态。当前在既有 SpecV1 追踪基础上新增 `VIR-021`，落实 RFC-0015 的 v0.6 前 `thread_safe` resource 静态拒绝；该规则不替代 v0.6 的 active/waiter 线性化状态机，字段级规则仍以 SPEC-IDL-IR 为准。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持 VerifyIRPass 作为唯一外部 Verify 点，并让全部 VIR 红线、metadata、诊断和 CI 约束在当前 `SpecV1` 模板中可诊断、可追踪且不丢失语义。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成 SpecV1 迁移、`VIR-021` 验收，并同步 `RFC-0040` `VIR-024` 单次校验与紧邻 class JSDoc 提取规则；`VIR-024` 实现与测试待 Plan0050 落地。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.5 | 2026-12-21 | 生效落地 `RFC-0053`/`0055`/`0056`：补入同/跨 `binaryUnit` 句柄边界、含句柄新单元 `ownerCleanup`（`VIR-009`）与 6 维 `targetSupport`（`VIR-024`）单次 IR 校验规则。
- 1.4 (RFC-0040) | 2026-12-09 | 同步 accepted RFC-0040：新增 `VIR-024` `targetSupport` 单次校验规则及 `build-semantic-model.mjs` 紧邻 class JSDoc 提取边界。
- 1.4 | 2026-08-14 | 为resource-thread-safe-deferral done feature补齐测试与checker两条路径的pass验收绑定。
- 1.3 | 2026-08-14 | 依据已接受 RFC-0015 新增 VIR-021：v0.6 线性化验收前精确拒绝 thread_safe resource lifecycle 和直接 resource 边界；保留 VIR-001..020 语义与诊断。
- 1.2 | 2026-08-14 | 机械迁移到当前 SpecV1：修正 type/parent/overview/currentStatus，将详细条款完整移入 principles；保留 VIR-001..020 与 VIR-009 签名语义。
- 1.1 | 2026-06-04 | 从 `UniversalV1` 升级为 `SpecV1` 强模板，补齐 P/F/T，正文语义不变。
- 1.0 | 2026-06-03 | 从 `SPEC-Compiler.md` P4 机械拆分为子文档，保留原章节正文语义。
