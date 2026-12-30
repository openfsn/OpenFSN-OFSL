---
id: ofsl-architecture-spec-idl-ir
type: doc.universal
protocol: aiep@1.0
template: UniversalV1
status: active
module: docs
version: "1.3"
datetime: "2026-08-13T09:00:05+08:00"
---
# title [SPEC-IDL-IR：JSON IDL 与内部 IR 字段约束、编码边界及子规格索引]
> 要求：用一句话概括文档核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本文路由 JSON IDL、内部 IR 与类型系统的字段级规范，字段规则由三个子规格维护。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级架构 SSOT |
| `overview` | 说明索引地位、拆分边界与 SSOT 关系 |
| `mainContent` | 保留原文档定位并列出子文档入口 |
| `currentStatus` | 说明当前 AIAudit 可审计化状态 |
| `versionHistory` | 记录版本变化 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL-Architecture.md](OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文是 `SPEC-IDL-IR.md` 在 P4 阶段拆分后的入口索引，供任务按字段域进入唯一子规格正文。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

字段级规范 SSOT 由本文和 `docs/architecture/spec-idl-ir/` 子文档共同承载；拆分只改变导航颗粒度与 token 成本，不改变 JSON IDL/IR 规则。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是需要定位 IDL/IR 字段、resource/ownership、C API 绑定或 IR Class A/B/C 的维护者与协作代理。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文只承载路由与拆分约束；类型、JSON IDL 与 IR 字段正文分别以三个子文档为准，禁止在入口复制第二份字段真源。

## mainContent [正文]
> 要求：写出本文档的主体内容。必须围绕文档目的展开，至少包含核心事实、关键步骤、设计说明、决策依据、结论或可执行要求中的一种；不要只写占位句、泛泛背景或跳转到参考文档。

**SPEC-IDL-IR：JSON IDL 与 IR 字段级规范**

**版本**：V1 字段基线；v2.0 扩展用独立 Schema major，本文为入口索引。
**地位**：本文档承载 OFSL **JSON IDL（对外稳定契约）与 IR（编译器内部稳定中间层）的字段级完整定义**。
**前置阅读**：`OFSL-Architecture.md`（主文档）+ `OFSL-Core.md` §C2 类型系统 / §C5 Pass 链与 IR 字段分类。

---

**文档定位**

**本文档涵盖**：

- IDL v1 类型闭集完整定义（原语 / 复合 / 命名 kind）
- IDL 类型引用 JSON 结构
- `resource` / `ownership` / 无裸指针原则
- OFSTD 单一 `ofsn_*` ABI、reserved Foundation 与 IDL 类型系统的边界
- IDL 根结构（`idlVersion` / `module` / `namespace` / `types` / `errors` / `services` / `encoding`）
- `types`、`errors`、`services` 字段级完整 schema
- 机器可执行 JSON Schema 的语义来源（文件路径见 `SPEC-Executable-Contracts`）
- C API 绑定约束（IDL 返回类型 → C 函数签名模式）
- IR 落盘路径、根结构、字段分类（Class A/B/C）

v2.0 exposure、owner/subject/verb、logical value 与 composite descriptor 仅入独立 Schema/IDL；不得回写 v1。字段细节见下列子规格。

**不在本文档**：

| 内容 | 去 |
|------|---|
| DSL 语法、`@ofsl.kind` 标签 | SPEC-DSL |
| Pass 链各 Pass 实现、`VerifyIRPass` 红线列表 | SPEC-Compiler |
| C API 函数签名模板、`ofsn_<m>_t` 完整范例、错误处理 | SPEC-CAPI |

**章节速查**：

| § | 标题 |
|---|------|
| 6.1 | IDL v1 类型白名单（闭集）|
| 6.2 | IDL 类型引用 JSON 结构 |
| 6.3 | resource、ownership 与无裸指针原则 |
| 6.4 | DSL / SDK 映射边界与 OFSTD Foundation |
| 7.1 | IDL 根结构 |
| 7.2 | `types`（命名类型）|
| 7.3 | `errors`（错误定义）|
| 7.4 | `services`（服务与函数）|
| 7.5 | C API 绑定约束（IDL 驱动）|
| 8.1 | IR 落盘路径与用途 |
| 8.2 | IR 根结构 |
| 8.3 | 字段分类（IDL 永久 vs IR 内部 vs 禁止入 IDL）|

---


**P4 拆分入口**

| 子文档 | 原章节 | 何时读取 |
|---|---|---|
| [`spec-idl-ir/types.md`](spec-idl-ir/types.md) | §6 类型系统 | 判断 IDL v1 类型闭集、复合类型、ownership、resource 和 DSL / SDK 映射边界 |
| [`spec-idl-ir/json-idl.md`](spec-idl-ir/json-idl.md) | §7 JSON IDL 核心结构 | 判断 IDL 根结构、types、errors、services、C API 绑定约束 |
| [`spec-idl-ir/ir.md`](spec-idl-ir/ir.md) | §8 IR 核心结构 | 判断 IR 落盘、IR 根结构、Class A/B/C 字段分类和 IDL 纯投影规则 |

**拆分约束**

| 约束 | 判定 |
|---|---|
| 保留入口文件 | `SPEC-IDL-IR.md` 仍作为任务路由和链接目标存在 |
| 保持 SSOT | 子文档承载原章节正文，本文不复制字段级规则全文 |
| 禁止语义漂移 | P4 不新增、不删除、不改写 H1-H5 / P1-P15 或字段级规范 |
| 链接可审计 | 所有子文档使用仓库相对 Markdown 链接 |

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active；入口索引用于导航和任务路由。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持入口与三个字段级子规格同源，并路由 RFC-0013 的 OFSTD Foundation 边界。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

P4 已将原 §6、§7、§8 拆到子文档；`types.md` 已同步单一 `ofsn_*` ABI 和 Foundation 同契约派生规则，入口不替代字段正文。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-08-13 | 对齐当前 UniversalV1 必需 parent、overview 与 currentStatus 节集，不改变字段级子规格语义。
- 1.2 | 2026-08-13 | 将类型子规格路由同步为 OFSTD 单一 `ofsn_*` ABI 与 reserved Foundation 边界。
- 1.1 | 2026-06-03 | P4 拆分为入口索引和 `spec-idl-ir/` 子文档，降低 token 消耗并保留原章节语义。
- 1.0 | 2026-06-03 | 迁移为 AIAudit `UniversalV1` 可审计文档外壳，保留原正文语义。
