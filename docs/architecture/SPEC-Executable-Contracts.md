---
id: ofsl-architecture-spec-executable-contracts
type: doc.spec
protocol: aiep@1.0
template: SpecV1
status: active
module: docs
version: "1.1"
datetime: "2026-06-04T00:00:00+08:00"
---

# title [SPEC-Executable-Contracts：机器可执行契约规范]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**版本**：V1.1
**地位**：本文档是 OFSL 机器可执行契约的补充 SSOT，定义 JSON Schema、RuleRegistry、AST allowlist、Generator template contract、错误码 registry、baseline diff 与 release report 的文件位置和最低字段闭集。
**适用范围**：`DSL -> IR -> JSON IDL -> Generator -> Release` 之间所有可由工具读取、校验或比对的契约文件。

---

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 本规格的系统介绍、目标读者和地位 |
| `scope` | 本规格涵盖与不涵盖的内容边界 |
| `requirements` | 机器文件清单、AST allowlist、RuleRegistry、模板契约、错误码 registry 与验收门禁条款 |
| `structuredRules` | 可审计的机器可执行契约硬约束 |
| `featureList` | 本规格覆盖的可追踪规范条目 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前状态和迁移说明 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/architecture/OFSL-Architecture.md](OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文定义 OFSL 机器可执行契约的固定入口：JSON Schema、RuleRegistry、AST allowlist、Generator template contract、错误码 registry、baseline diff 与 release report。目标是把既有架构原则落到可校验文件和命令，不新增架构原则，也不改变 `VerifyIRPass` 单次 Verify 主链路。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSL 已由架构 SSOT 规定 H1-H5、P1-P15、`additionalProperties: false` 与 release 报告要求；本文把这些要求映射到仓库中的 schema、registry、template map 与 release 产物，避免规则停留在人工审查层。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 DSL Compiler、Generator、Runtime / SDK、Release CI 维护者、AI 协作代理和 Code Review 审查者。建议先读 `OFSL-Architecture.md`、`SPEC-DSL.md` 与 `SPEC-Compiler.md`，再用本文判定机器契约入口是否闭合。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文覆盖 schema、registry、模板依赖、错误码、baseline 与 release report 的路径和最低字段闭集；不新增第二轮 Verify，不把 Generator 变成 Validator，不绕过 DSL，也不定义业务模块 DSL 方法体。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

| 范围 | 规则 |
|---|---|
| JSON Schema | 定义 IR / IDL / registry / release report 的 schema 文件路径、`$id`、版本策略 |
| AST allowlist | 用正向白名单补足 `SPEC-DSL` 的 AST 禁止项，Parse / Semantic Pass MUST default deny |
| RuleRegistry | 固化 `VIR-*` 规则 metadata 的机器文件和 schema |
| Generator contract | 固化 `idlc-schema-map.json` 与模板 `READS_FIELDS` 的校验闭环 |
| baseline diff | 固化 IDL / ABI baseline 的路径、结构和比较算法 |
| release report | 固化 `audit_report` 与 artifact manifest 的 schema 入口 |

| 非目标 | 说明 |
|---|---|
| 不新增第二轮 Verify | JSON IDL 仍不设置 `VerifyIDLPass` |
| 不把 Generator 变成 Validator | Generator 只做模板依赖契约检查，不判断 IDL 语义 |
| 不绕过 DSL | schema / registry / baseline 不能成为第二契约书写面 |
| 不实现业务模块 | 本文不定义 `crypto` / `storage` / `network` / `platform` 的 DSL 方法体 |

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

| 需求 | 最低要求 | 验证入口 |
|---|---|---|
| 机器文件清单 | schema、registry、template map、release report 入口必须在固定路径并可由脚本校验 | `npm run validate:schema` |
| AST allowlist | 受限 TS AST 白名单必须 default deny，配合 `SPEC-DSL` 禁止项 fail-fast | `check:compiler` |
| RuleRegistry | `VIR-*` metadata 必须与实现规则一一对应，编号只追加不复用 | `npm run check:verify-ir-rules` |
| Generator contract | 模板 `READS_FIELDS` 与 `idlc-schema-map.json` 双向闭合，失败只报告模板依赖错误 | `npm run check:generator-template-contracts` |
| 错误码 registry | 全局码、模块段位、reserved 状态和 message 格式必须闭合 | `npm run check:error-registry` |
| release 产物 | baseline、audit report、artifact manifest 只作为发布保护，不成为契约源 | `npm run check:release` |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/machine-file-manifest: 机器文件清单各文件须在固定路径并有对应校验命令、`package.json` 暴露同名 npm gate，schema 须 Draft 2020-12、`$id` 含 major/minor/patch 不得浮动 URL、写入期 `additionalProperties: false`; bind=feature/machine-files
- policy/ast-allowlist-default-deny: AST 正向 allowlist 之外的任何节点或组合 Compiler MUST fail-fast，未知 `@ofsl.*` tag fail-fast，与 `SPEC-DSL §5.5` 禁止项配合形成 default deny; bind=feature/ast-allowlist
- policy/rule-registry-mapping: `verify-ir-rules.json` 须与 `VIR-001..VIR-020` 一一对应，`id` 匹配 `^VIR-[0-9]{3}$` 发布后不复用、domain/category/severity/stage/doc 取值受约束，由 schema 结构校验 + checker 一致性校验共同保证; bind=feature/rule-registry
- policy/generator-template-contract: 每个 `*.ejs` 须声明四项模板头、`idlc-schema-map.json` 须覆盖所有 `READS_FIELDS` 且模板路径双向登记、命中 `_` 前缀 IDL 字段 fail-fast、contract 失败只报模板依赖错误不得称 IDL 语义非法; bind=feature/template-contract
- policy/error-registry-closure: `errors.json` 是错误名 / message / 宏映射单一机器输入，global 新增 `-9~-998` 须 accepted RFC、模块占 1000 段、reserved 非 accepted 时 Generator 不得产宏、message 无换行; bind=feature/error-registry
- policy/no-second-verify: `EmitIDLPass` 输出只允许 IR 的 schema-conformant deterministic projection，不得新增独立 `VerifyIDLPass` 或语义校验，Generator 不承担语义校验; bind=feature/main-line
- policy/no-second-ssot: schema / registry / baseline 不得成为第二契约书写面，契约仅来自 `.ofsl.ts`，baseline 只在 release workflow 由当前产物生成并随 `audit_report` 归档，Change Scope Gate 阻断手改 IR/IDL; bind=feature/baseline-protection,feature/risk-mitigation
- policy/canonical-json-snapshot: 复合 JSON snapshot 必须使用 `SPEC-IDL-IR §6.2` 字节规则，跨 Native/WASM/TS/Node/C++ 输出字节级一致、错误映射与 buffer 协议向量跨语言一致; bind=feature/crosslang-consistency,feature/abi-impact
- policy/contract-evolution: 新增 schema 字段 Class A 须 RFC + idlVersion major（Class B 可 minor 但须 `_` 前缀）、`VIR-*` 只追加编号废弃标 deprecated、已发布错误码不得改、新增全局码须 RFC; bind=feature/evolution
- policy/acceptance-gates: 验收清单各 gate 须有仓库脚本入口、已落地 gate 当前仓库数据 MUST pass，baseline diff / release report 属目标态脚本落地前不得宣称完成; bind=feature/acceptance-gates

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/machine-files: done: 机器文件清单; type=doc; files=docs/architecture/SPEC-Executable-Contracts.md; tests=docs/architecture/SPEC-Executable-Contracts.md
- feature/ast-allowlist: done: AST 白名单; type=doc; files=docs/architecture/SPEC-Executable-Contracts.md; tests=docs/architecture/SPEC-Executable-Contracts.md
- feature/rule-registry: done: `VIR-*` registry; type=doc; files=docs/architecture/SPEC-Executable-Contracts.md; tests=docs/architecture/SPEC-Executable-Contracts.md
- feature/template-contract: done: 模板依赖契约; type=doc; files=docs/architecture/SPEC-Executable-Contracts.md; tests=docs/architecture/SPEC-Executable-Contracts.md
- feature/error-registry: done: 错误码 registry; type=doc; files=docs/architecture/SPEC-Executable-Contracts.md; tests=docs/architecture/SPEC-Executable-Contracts.md
- feature/main-line: done: 主链路边界; type=doc; files=docs/architecture/SPEC-Executable-Contracts.md; tests=docs/architecture/SPEC-Executable-Contracts.md
- feature/baseline-protection: done: baseline 发布保护; type=doc; files=docs/architecture/SPEC-Executable-Contracts.md; tests=docs/architecture/SPEC-Executable-Contracts.md
- feature/crosslang-consistency: done: 跨语言向量一致; type=doc; files=docs/architecture/SPEC-Executable-Contracts.md; tests=docs/architecture/SPEC-Executable-Contracts.md
- feature/abi-impact: done: ABI 影响边界; type=doc; files=docs/architecture/SPEC-Executable-Contracts.md; tests=docs/architecture/SPEC-Executable-Contracts.md
- feature/evolution: done: 契约演进策略; type=doc; files=docs/architecture/SPEC-Executable-Contracts.md; tests=docs/architecture/SPEC-Executable-Contracts.md
- feature/risk-mitigation: done: 风险缓解; type=doc; files=docs/architecture/SPEC-Executable-Contracts.md; tests=docs/architecture/SPEC-Executable-Contracts.md
- feature/acceptance-gates: done: 验收 gate; type=doc; files=docs/architecture/SPEC-Executable-Contracts.md; tests=docs/architecture/SPEC-Executable-Contracts.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/spec-executable-contracts-specv1-migration: pass: AIAudit 黑盒审计返回 `aiaudit.template-binding.ok`，本文 `SpecV1` 模板绑定通过；机器文件清单 / AST allowlist / RuleRegistry / 模板契约 / 错误码 registry / 主链路 / baseline / 跨语言一致性 / 演进 / 验收门禁全部 policy 已绑定本文件 feature，P/F/T 交叉引用自洽; covers=policy/machine-file-manifest,policy/ast-allowlist-default-deny,policy/rule-registry-mapping,policy/generator-template-contract,policy/error-registry-closure,policy/no-second-verify,policy/no-second-ssot,policy/canonical-json-snapshot,policy/contract-evolution,policy/acceptance-gates; reviewed=Claude; datetime=2026-06-04T00:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active 状态，运行在 `SpecV1` 强模板上。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是保持机器契约清单、registry、模板依赖和 release 报告入口与真实脚本命令同步。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

schema / registry / template contract / error registry / executable contracts 均已有本地 gate；baseline diff 与 release report 仍按 release workflow 执行，不替代架构 SSOT。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1 | 2026-06-04 | 从 `UniversalV1` 升级为 `SpecV1` 强模板，补齐 feature / policy / test 三元追踪，正文规范语义不变。
- 1.0 | 2026-06-03 | 迁移为 AIAudit `UniversalV1` 可审计文档外壳，保留原正文语义。
