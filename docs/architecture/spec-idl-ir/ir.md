---
id: ofsl-architecture-spec-idl-ir-ir
type: doc.spec
protocol: aiep@1.0
template: SpecV1
status: active
module: docs
version: "1.1"
datetime: "2026-06-04T22:33:20+08:00"
---

# title [SPEC-IDL-IR：内部 IR 根结构、完备态、字段分类及纯投影规则]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本规格定义 OFSL 编译器内部稳定中间表示（IR）的主链路角色、落盘路径、根结构、Canonicalize 与投影规则，以及 IDL / IR 字段三类分类。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级 IR / IDL 规范索引 |
| `overview` | 本规格的系统介绍、目标读者与拆分来源 |
| `scope` | 本规格涵盖与不涵盖的内容边界 |
| `requirements` | IR 角色、落盘、根结构、完备态与字段分类的规范索引 |
| `principles` | IR 核心结构与字段分类的完整规范 |
| `structuredRules` | 可审计的 IR 落盘 / Canonicalize / 投影 / 字段分类硬约束 |
| `featureList` | 本规格覆盖的可追踪规范条目 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前状态和迁移说明 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[SPEC-IDL-IR](../SPEC-IDL-IR.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

本文由 `SPEC-IDL-IR.md` 在 P4 阶段机械拆分而来，承载原文 `8. IR 核心结构` 的正文内容，定义 OFSL 编译器内部稳定中间表示的结构与规则。本文与入口索引共同保持原 SPEC 的 SSOT 地位；拆分只改变文档颗粒度和导航，不新增、不删除、不改写字段级规范语义。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

IR 是 OFSL 编译器内部稳定中间表示，是 DSL 与 IDL 之间的强制中间层。本规格规定 IR 的设计目标、主链路角色、落盘路径与用途、根结构、IRCanonicalize 允许与禁止操作、IR 完备态规则、IDL 纯投影规则，以及 IDL / IR 字段的三类分类（Class A / B / C）。它**不**对外作为稳定制品（JSON IDL 才是 Generator 的唯一输入），不定义 JSON IDL 字段级结构（见 json-idl 子文档）、类型系统闭集（见 types 子文档）或验收门禁与版本演进（见 META-Acceptance）。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 编译器维护者、Generator 开发者、AI 协作代理与 Code Review 审查者。需要判断 IR 落盘、IR 根结构、Class A/B/C 字段分类和 IDL 纯投影规则时读取本文；需要 JSON IDL 字段级或类型闭集判断时回到对应子文档。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 IR 结构、字段分类与纯投影规则；相邻规范的边界见下节，不改变主链路中的职责。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

**本文档涵盖**：

- IR 在主链路（DSL → AST → IR → JSON IDL → Generator）中的角色与定位
- IR 落盘路径 `ofsl/ir/<module>/<module>.ir.json` 与用途
- IR 根结构形态与 IRCanonicalize 允许 / 禁止操作及稳定排序要求
- IR 完备态规则（强制）与 IDL 纯投影规则（强制）
- 字段三类分类：Class A（IDL-永久）/ Class B（IR 内部）/ Class C（禁止任何阶段出现）

**不在本文档**：

| 内容 | 去 |
|------|---|
| JSON IDL 根结构、types、errors、services、C API 绑定约束 | json-idl 子文档 |
| IDL v1 类型闭集、复合类型、ownership、resource | types 子文档 |
| 验收门禁、版本演进 | META-Acceptance |

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

IR 必须满足主链路定位、落盘与根结构、Canonicalize 确定性、完备态、IDL 纯投影和字段三类分类规则。完整条款集中在 `principles`，可审计约束见 `structuredRules`。

## principles [IR 核心结构与字段分类细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### irRole [IR 定位与主链路]

**8. IR 核心结构**

**定位**：OFSL 编译器内部稳定中间表示，是 DSL 与 IDL 之间的强制中间层
**机器 schema**：`ofsl/schema/ir.v1.schema.json`（结构校验）；`VerifyIRPass` 规则 metadata 见 `ofsl/registry/verify-ir-rules.json`

**设计目标**：

1. 将 DSL 归一化为与宿主语法无关的契约模型。
2. 让语义检查集中发生在 IR 层。
3. 让 IDL 与 Generator 不直接承担 DSL 解析复杂度。
4. 为将来多前端输入保留空间，但不引入第二真相源。

**IR 在主链路中的角色**：

```text
DSL  →  AST  →  IR  →  JSON IDL  →  Generator
                ↑
            VerifyIRPass（v1 唯一 Verify 步骤）
```

- IR 是编译器内部表示，**不**对外作为稳定制品；JSON IDL 才是 Generator 的唯一输入。
- v1 主链路只在 IR 上做 Verify（VerifyIRPass）；JSON IDL 不再单独 Verify。

### irOnFile [IR 落盘路径与用途]

**8.1 IR 落盘路径与用途**

- 路径：`ofsl/ir/<module>/<module>.ir.json`
- 用途：编译器内部持久化，供调试、审计与增量编译；不对外作为稳定制品。
- IR 发生变化（schema 调整、字段迁入迁出）**不**影响对外接口；只有 IDL 是对外制品。

### irRoot [IR 根结构与纯投影]

**8.2 IR 根结构**

```json
{
  "irVersion":  "1.0",
  "module":     "crypto",
  "namespace":  "ofsl.crypto",
  "since":      "1.0.0",
  "types":      {},
  "errors":     {},
  "services":   {},
  "_canonicalized": true
}
```

- IR 与 IDL 结构高度相似，但 IR 可包含编译器内部字段（`_canonical`、`_derivedFrom`、`_provenance`、`_passes` 等）。
- **IRCanonicalize 阶段允许的操作**：JSON object key 稳定排序、非 ABI / add-only 语义数组的稳定化、补全派生标记、消除别名。
- **IRCanonicalize 禁止项**：修改方法语义、参数类型、错误码值——任何会改变对外契约的变换一律 fail-fast。
- **稳定排序要求**：IRCanonicalize 必须为 EmitIDLPass 提供确定性输入；`struct.fields`、`services.*.functions` 与函数 `params` 保留发布顺序且只允许末尾追加，`errors.values` 按本地数值升序，普通 JSON object key 按 §7.1 确定性输出规则排序。

**IR 完备态规则（强制）**：

- 进入 `VerifyIRPass` 前，IR 必须是字段完备态：所有 IDL 必填字段在 IR 中也必须显式存在，不得依赖 Verify / Emit 阶段补默认值。
- `attributes.async` 与 `attributes.requires` 在 IR 中必须显式存在；`attributes.thread_safe` 若缺失，仅允许 Verify 按默认 `false` 判定，不允许 EmitIDLPass 临时补写。
- EmitIDLPass 前必须断言 `_canonicalized === true`；缺失、为 `false` 或非布尔值均必须 fail-fast。

**IDL 纯投影规则（强制）**：

- JSON IDL 必须是 IR 去除 Class B 字段后的结构性等价投影；EmitIDLPass 只允许剥离 Class B 字段与执行 §7.1 定义的确定性输出排序。
- EmitIDLPass 禁止字段重命名、结构折叠、语义派生、默认值补写或根据 Generator 需要重塑模型；任何需要语义归一的工作必须在 IRCanonicalize / VerifyIRPass 前完成。

### irFieldClasses [IR 与 IDL 字段分类]

**8.3 字段分类（IDL 永久 vs IR 内部 vs 禁止入 IDL）**

为锁定 Generator 输入合同的稳定性，IR / IDL 中的字段分为三类，**一旦发布不得跨类迁移**：

**Class A：IDL-永久字段**——这是 Generator 与外部消费方的稳定契约表面：

| 字段 | 路径 | 说明 |
|------|------|------|
| `idlVersion` / `module` / `namespace` / `encoding` | 根 | 版本与编码契约 |
| `types.*.kind` 及 `fields` / `values` / `lifecycle`（resource） | `types` | 类型 / 枚举 / 资源结构 |
| `errors.values` | `errors` | 错误码本地值（编号一经发布不得改） |
| `services.<Service>.lifecycle` | `services` | 生命周期声明 |
| `services.<Service>.functions.*.params/returns/errors` | `services` | 函数签名 |
| `attributes.async` | `services.*.functions.*` | C ABI 同步性，影响绑定生成（§7.4） |
| `attributes.requires` | `services.*.functions.*` | Zero Trust 权限契约（§7.4） |
| `attributes.thread_safe` | `services.*.functions.*` | 线程安全声明（可选，默认 `false`；§7.4） |
| 类型引用上的 `ownership` | 顶层 `params` / `returns` | `string` / `bytes` 的内存所有权契约（§6.3）；禁止出现在复合内部或 `fields` |

**Class B：IR 内部字段**——只出现在 IR 中，**禁止**写入 IDL：

| 字段 | 路径 | 用途 |
|------|------|------|
| `_canonical` / `_derivedFrom` | 任意位置 | IRCanonicalize 派生标记 |
| `_canonicalized` | IR 顶层 | IRCanonicalize 完成标记 |
| `_passes.*`（如 `_runtime_hint`、`_codegen_hint`） | IR 顶层 | Generator 优化提示，不入对外契约 |
| `_provenance.*`（如 `_sourceLocation`、`_dslHash`） | IR 顶层 | Source-map / 审计信息 |

引用：EmitIDLPass 在写出 IDL 前必须**剥离**所有 Class B 字段，并断言输出 IDL 中不存在任何 `_` 前缀字段；Generator 只读取 JSON IDL，不读取 IR。IDL 中如果出现 `_` 前缀字段或任何 Class B 字段（手写或污染），Generator 输入校验必须 fail-fast。v1 起新增 Class B 字段名必须以 `_` 开头，禁止新增无下划线前缀的 IR 内部字段。

**Class C：禁止任何阶段出现的字段**——纯语言绑定细节（如 `ts.exportName`、`cpp.namespace`、`php.classAlias`）；**永远不入 IR/IDL**，由 Generator 内部模板与命名规则唯一推导。

**v1 字段冻结**：Class A 字段集合在 v1 IDL 内**冻结**；新增 Class A 字段必须经 RFC 评审并升级 `idlVersion` 至 v2；新增 Class B 字段不影响 IDL，可在 minor 版本内增量引入。

### ordinaryAsyncBoundary [v2.1 普通异步调用边界]

`attributes.capture_entry_time` 和 `attributes.canonical_input_max_bytes` 均由受限 DSL 显式声明，经原 Compiler 投影至 v2.1 IR/IDL。字段属于 Class A。

| 字段 | 合同 |
|---|---|
| `capture_entry_time` | 可选，出现时 MUST 为 `true`。仅允许 v2.1、`async=true`、`deferred!=true`、已有 `generatedCoreAnchor` 的普通异步方法，授权路由为已支持的 `legacy_literal` 或 `managed_r1`，且无 `asyncPublicMethod`。Generator MUST 在 ABI 入口校验、分配和解码前采集单调起点，沿 Core anchor 传递。 |
| `canonical_input_max_bytes` | 对含 `rejectUnknownFields=true` 闭合结构的普通异步输入 MUST 显式提供安全正整数，最大为 `9007199254740991`。作用域沿用上一行支持的普通异步边界。Verify MUST 拒绝缺失、非整数、越界与不适用函数。 |

上述适用性由原 VerifyIRPass 的 VIR-023 一次验证，EmitIDLPass 只作字段投影。具体 `timeoutMs`、结果编码截止与已确认回执的保留由模块合同定义。

`canonical_input_max_bytes` 的单位 MUST 为 UTF-8 字节。该上限分别作用于每个含闭合结构的 UTF-8 JSON ABI 输入 carrier：在解码前限制其原始输入总字节长度，并作为同次解码器 `JsonBudget.maxTotalBytes` 和 `JsonBudget.maxStringBytes`。多个 carrier 各自使用该上限，不按整个方法的参数字节求和，不按 Unicode 字符数计量，也不把该字段当作结果编码上限。

`managed_r1` 与这两个属性组合时，Generator MUST 在 ABI 入场先记录单调起点，再对同一有界 carrier 形成唯一 owned typed 输入；授权 selector、操作排队和 Core MUST 消费该输入及同一起点。不得在路由检查、解码、派发或 Core 入场重置起点，不得为授权和 Core 各解析一次。该扩展不改变旧属性的 UTF-8 字节单位、输出预算或未知字段拒绝规则；只有组合投影与真实集成通过的入口才可作为已支持实现。

### targetSupportProjection [v2.1 目标平台支持度]

`ir.v2.1`（`ofsl/schema/ir.v2.1.schema.json`）在 Class A 新增 `service.attributes.targetSupport`（`$defs/service.properties.attributes.targetSupport`）与函数级 `attributes.targetSupport`（`$defs/attributes.targetSupport`），结构为 `{ web: "supported"|"degraded"|"gateway"|"unsupported", webReason?: string }`。

- `build-semantic-model.mjs` 须用专用类级 JSDoc 提取器仅读取 `export default abstract class` 紧邻注释块解析 service 级 `@ofsl.target_support`（禁混用全文件 `parsedSource.tags`）；方法级声明覆盖服务级默认值。
- 仅 `VerifyIRPass`（`VIR-024`）单次校验：`web` 须为闭集，非 `supported` 时 `webReason` 必填且限 `1..256` UTF-8 字节；`foundation.ofsl.ts` 的 `Foundation` 标 `web=supported`，`portable_api` 继承 `{ web: "supported" }`。`EmitIDLPass` 机械投影至 `idl.v2.1`，Generator 禁重解析 DSL。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/ir-internal-not-artifact: IR 是编译器内部表示，不得对外作为稳定制品；JSON IDL 是 Generator 唯一输入，v1 主链路只在 IR 上做 VerifyIRPass，JSON IDL 不再单独 Verify; bind=feature/ir-role-mainlink
- policy/ir-onfile-path: IR 必须落盘于 `ofsl/ir/<module>/<module>.ir.json`，仅供调试 / 审计 / 增量编译，IR 变化不得影响对外接口; bind=feature/ir-role-mainlink
- policy/ir-canonicalize-semantic-preserving: IRCanonicalize 只允许 key 稳定排序、数组稳定化、补派生标记、消除别名，禁止修改方法语义 / 参数类型 / 错误码值，任何改变对外契约的变换一律 fail-fast; bind=feature/ir-root-structure
- policy/ir-canonicalize-deterministic-order: IRCanonicalize 必须为 EmitIDLPass 提供确定性输入，`struct.fields` / `services.*.functions` / 函数 `params` 保留发布顺序且只允许末尾追加，`errors.values` 按本地数值升序; bind=feature/ir-root-structure
- policy/ir-completeness-required: 进入 VerifyIRPass 前 IR 必须字段完备，所有 IDL 必填字段须显式存在，`attributes.async` / `attributes.requires` 必须显式，EmitIDLPass 前必须断言 `_canonicalized === true` 否则 fail-fast; bind=feature/ir-completeness
- policy/idl-pure-projection: JSON IDL 必须是 IR 去除 Class B 字段后的结构性等价投影，EmitIDLPass 只允许剥离 Class B 与确定性排序，禁止重命名 / 折叠 / 语义派生 / 补默认值 / 重塑模型; bind=feature/ir-completeness
- policy/field-class-no-cross-migration: IR / IDL 字段分为 Class A / B / C 三类，一旦发布不得跨类迁移；新增 Class A 须 RFC 并升 `idlVersion` 至 v2，新增 Class B 必须以 `_` 前缀且不影响 IDL; bind=feature/field-class-abc
- policy/class-b-strip-on-emit: EmitIDLPass 写出 IDL 前必须剥离所有 Class B 字段并断言无 `_` 前缀字段；IDL 中出现 `_` 前缀或 Class B 字段时 Generator 输入校验必须 fail-fast，Class C 字段永不入 IR / IDL; bind=feature/field-class-abc

- policy/ir-target-support-v21: ir.v2.1 强制承载 Class A 字段 service.attributes.targetSupport 与 function attributes.targetSupport；类级提取仅读 export default abstract class 紧邻 JSDoc（禁 parsedSource.tags），仅由 VerifyIRPass（VIR-024）单次校验后由 EmitIDLPass 纯投影; bind=feature/ir-completeness
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/ir-role-mainlink: done: 定义 IR 的定位、设计目标、主链路角色（DSL → AST → IR → JSON IDL → Generator）、落盘路径与用途; type=doc; files=docs/architecture/spec-idl-ir/ir.md; tests=docs/architecture/spec-idl-ir/ir.md
- feature/ir-root-structure: done: 定义 IR 根结构形态、IRCanonicalize 允许与禁止操作及稳定排序要求; type=doc; files=docs/architecture/spec-idl-ir/ir.md; tests=docs/architecture/spec-idl-ir/ir.md
- feature/ir-completeness: done: 定义 IR 完备态规则（强制）与 IDL 纯投影规则（强制）; type=doc; files=docs/architecture/spec-idl-ir/ir.md; tests=docs/architecture/spec-idl-ir/ir.md
- feature/field-class-abc: done: 定义 IDL / IR 字段三类分类（Class A 永久 / Class B 内部 / Class C 禁止）与 v1 字段冻结规则; type=doc; files=docs/architecture/spec-idl-ir/ir.md; tests=docs/architecture/spec-idl-ir/ir.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/ir-specv1-migration: pass: AIAudit 黑盒审计返回 `aiaudit.template-binding.ok`，本文 `SpecV1` 模板绑定通过；IR 角色 / 落盘 / Canonicalize / 完备态 / 投影 / 字段分类全部 policy 已绑定本文件 feature，P/F/T 交叉引用自洽; covers=policy/ir-internal-not-artifact,policy/ir-onfile-path,policy/ir-canonicalize-semantic-preserving,policy/ir-canonicalize-deterministic-order,policy/ir-completeness-required,policy/idl-pure-projection,policy/field-class-no-cross-migration,policy/class-b-strip-on-emit; reviewed=Claude; datetime=2026-06-04T22:33:20+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持 IR 规范、字段分类与 Compiler 的职责边界一致。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

本文处于 active 状态，已从 UniversalV1 升级为 SpecV1 并同步 RFC-0040 的 ir.v2.1 targetSupport Class A 规则；Schema/Compiler 实现待 Plan0050 落地。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1 (RFC-0040) | 2026-12-09 | 同步 accepted RFC-0040：新增 ir.v2.1 Class A 字段 service.attributes.targetSupport 与 function attributes.targetSupport 规则。
- 1.1 | 2026-06-04 | 从 `UniversalV1` 升级为 `SpecV1` 强模板，补齐 P/F/T，正文语义不变。
- 1.0 | 2026-06-03 | 从 `SPEC-IDL-IR.md` P4 机械拆分为子文档，保留原章节正文语义。
