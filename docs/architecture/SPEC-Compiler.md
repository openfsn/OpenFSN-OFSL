---
id: ofsl-architecture-spec-compiler
type: doc.universal
protocol: aiep@1.0
template: UniversalV1
status: active
module: docs
version: "1.4"
datetime: "2026-08-13T09:00:05+08:00"
---
# title [SPEC-Compiler：编译器 Pass 链与 Generator 实现规范索引]
> 要求：用一句话概括文档核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本文路由 OFSL 编译器 Pass、Generator 产出与 SDK target 的规范，具体规则由对应子规格维护。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级架构 SSOT |
| `overview` | 索引地位、拆分边界与 SSOT 关系 |
| `mainContent` | 子文档入口与 P4 拆分约束 |
| `currentStatus` | 当前 AIAudit 可审计化状态 |
| `versionHistory` | 记录版本变化 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL-Architecture.md](OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文是 `SPEC-Compiler.md` 在 P4 阶段拆分后的**入口索引**，供维护者与 AI 协作代理定位 Compiler Pass 链、VerifyIRPass、Generator 产出与模板引擎子文档，而不在单文件内重复全文。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Compiler / Generator 实现规范 SSOT 由本文与 `docs/architecture/spec-compiler/` 子文档共同承载；P4 拆分只改变导航颗粒度与 token 成本，不改变 Pass 链、VerifyIRPass、Generator 或模板规范语义。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是需要判断 ParsePass、VerifyIRPass 红线、Generator 五类产出或 EJS 模板纪律的维护者与 AI 协作代理；字段级细节须进入对应子文档。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

**覆盖**：任务路由、子文档链接、P4 拆分约束。**不覆盖**：Pass 正文、Verify 规则全文、模板引擎实现（见 `spec-compiler/` 子文档）；DSL 语法见 `SPEC-DSL`，IDL 字段见 `SPEC-IDL-IR`，SDK 细节见 `SPEC-SDK`。

## mainContent [正文]
> 要求：写出本文档的主体内容。必须围绕文档目的展开，至少包含核心事实、关键步骤、设计说明、决策依据、结论或可执行要求中的一种；不要只写占位句、泛泛背景或跳转到参考文档。

**定位**：本文件是编译器 Pass、`VerifyIRPass`、Generator 与模板子规格的路由入口。主链为 DSL → AST → IR → VerifyIRPass → IDL → Generator；Verify 只在 IR 执行一次，IDL 由 EmitIDLPass 发射，Generator 不补充或推断语义。

**唯一 public C API/ABI**：首发 canonical C API/ABI 为 v1，release semver 为 `1.0.0`。普通符号为 `ofsn_<subject>_<verb>`；注册的一次性操作可用 `ofsn_<subject>`，当前 SHA-256 一次性接口为 `ofsn_sha256`。模块归属取自 DSL/IR/IDL 的 publicOwner/publicSubject 与契约单元、头文件、产物映射；active composition 对最终符号做 exact-set 检查，冲突即失败。历史候选 `ofsn_<unit>_<action>` 未正式发布，不是 active/frozen ABI，不得作为别名、兼容接口或第二套 API。IDL/IR schema `2.0.0` 是独立版本域，不表示 C API v2。

**本文覆盖**：Parse / Semantic / TypeCheck / EmitIR / Canonicalize / VerifyIR / EmitIDL Pass 链；VerifyIR fail-fast 与规则执行；单向 Pass 边界；Generator 按模块的五类产物；EJS 受限模板、目录命名、确定性和版本约定。

**不在本文**：DSL 语法与 AST 禁止项见 `SPEC-DSL.md`；IDL/IR 字段和 schema 版本见 `SPEC-IDL-IR.md`；C ABI 函数签名与错误处理见 `SPEC-CAPI.md`；语言 SDK 实现见 `SPEC-SDK.md`。

**子规格入口**：

- [Pass 链](spec-compiler/pass-chain.md)：各 Pass 的职责边界。
- [VerifyIRPass](spec-compiler/verify-ir-pass.md)：fail-fast、domain priority、Rule Metadata 与 CI 约束。
- [Generator 契约](spec-compiler/generator-contracts.md)：产出清单、IDL 映射和稳定级别。
- [模板引擎](spec-compiler/template-engine.md)：EJS 子集、模板版本及确定性。
- [SDK target registry](spec-compiler/sdk-target-registry.md)：目标注册、emit 驱动和闭合门禁。

**拆分约束**：本文件保留任务路由入口；子规格承载对应正文，避免复制第二真源；拆分不得改变 Pass、Verify、Generator 或模板语义；链接使用仓库相对路径。
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

**active**；P4 子文档已机械拆分，入口索引用于导航。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持入口与子文档链接可审计、与 `sdk-target-registry.md` 等新增子文档路由同步，不复制子文档正文。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

P4 已将 §9.1–§9.5、§13.10 拆至 `spec-compiler/`；`generator-contracts.md` 已同步 RFC-0013 的 reserved Foundation 与单一 `ofsn_*` ABI 路由；实现规范正文以子文档为准。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.4 | 2026-08-13 | 路由 RFC-0013 的 reserved Foundation、单一 `ofsn_*` ABI 与 Generator 禁 wrapper 规则到 `generator-contracts.md`。
- 1.2 | 2026-06-26 | P4 入口表新增 `sdk-target-registry.md` 路由（SDK Target Registry 架构 SSOT）；正文语义不变。
- 1.1 | 2026-06-03 | P4 拆分为入口索引和 `spec-compiler/` 子文档，降低 token 消耗并保留原章节语义。
- 1.0 | 2026-06-03 | 迁移为 AIAudit `UniversalV1` 可审计文档外壳，保留原正文语义。
