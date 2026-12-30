---
id: ofsl-development-idl-development
type: doc.guide
protocol: aiep@1.0
template: GuideV1
status: active
module: docs
version: "1.2"
datetime: "2026-07-15T11:11:53+08:00"
---
# title [JSON IDL 开发指南]
> 要求：用一句话概括本指导文档教什么、给谁看。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本指南教 OFSL 维护者与协作代理如何在 `DSL -> IR -> JSON IDL -> Generator` 链路中正确设计、变更、审查与发布保护 JSON IDL。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 本指南教什么、目标读者与学习目标 |
| `prerequisites` | 操作前必须具备的前置认知、范围与非目标 |
| `steps` | 按主链路顺序的 IDL 开发步骤：定位、契约、资源、权限、ABI、一致性、演进 |
| `examples` | IDL 根结构、类型建模、函数契约与资源生命周期的可验证示例 |
| `safetyConstraints` | 开发与变更时的禁止事项与风险缓解 |
| `validationCommands` | 当前仓库真实 gate 命令与变更完成定义 |
| `references` | 关键决策依据与上游 SSOT 文档 |
| `currentStatus` | 当前可审计化状态与已知缺口 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文指导 OFSL 协作者围绕 `IDL-Development` 对应链路开展开发、审查与验收，确保实现只从架构允许的入口推进。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSL 的 DSL、IR、IDL、Generator、C API、C++ Core 与 SDK 之间存在严格分层；本指南把相关开发活动收束到可执行步骤、示例和验证命令中。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 维护者、相关链路开发者、AI 协作代理和 Code Review 审查者。读者应能按本文定位允许改动面、禁止事项和验收 gate。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文是开发指南，不是架构 SSOT；字段级、ABI、权限、模块能力和发布门禁仍以 `docs/architecture/` 下对应 SPEC / META 为准。

## prerequisites [前提条件]
> 要求：列出操作前必须具备的环境、工具、权限和知识。每项应可独立检查。

开始 IDL 开发前必须具备以下前置条件，每项可独立核查：

- **入口认知**：明确 `ofsl/dsl/modules/<m>/<m>.ofsl.ts` 是唯一修改入口；禁止直接手写 IR / JSON IDL。
- **字段级真源**：字段级规则不在本文，须以 `SPEC-IDL-IR.md` 为准；本指南不新增字段级规则。
- **机器结构约束**：`ofsl/schema/idl.v1.schema.json` 是机器结构约束入口；本指南不替代 schema。
- **模块能力边界**：模块能力边界由 `SPEC-Modules.md` / RFC 决定；本指南不定义业务模块能力。
- **校验唯一性**：IDL 不设置 `VerifyIDLPass`；语义校验仅在 `VerifyIRPass`；本指南不新增第二轮 Verify。
- **实现边界**：C++ Core、SDK、Runtime 实现不在本文展开，也不应作为权限或语义来源。

本指南的非目标（操作前需先确认不期望从本文获得这些内容）：

| 非目标 | 说明 |
|---|---|
| 不新增字段级规则 | 字段级真源仍是 `SPEC-IDL-IR.md` |
| 不新增第二轮 Verify | IDL 不设置 `VerifyIDLPass`；语义校验仍只在 `VerifyIRPass` |
| 不替代 schema | `ofsl/schema/idl.v1.schema.json` 是机器结构约束入口 |
| 不定义业务模块能力 | 模块能力边界由 `SPEC-Modules.md` / RFC 决定 |
| 不写实现逻辑 | C++ Core、SDK、Runtime 实现不在本文展开 |

本指南覆盖的范围：

| 范围 | 说明 |
|---|---|
| IDL 开发顺序 | 明确从 DSL 书写面到 IDL 产物的工作流 |
| IDL 稳定边界 | 明确哪些字段属于对外稳定契约，哪些字段禁止进入 IDL |
| 审查清单 | 给出 PR / release 前必须检查的结构、类型、错误、权限、ABI、跨语言一致性 |
| gate 对齐 | 区分当前仓库真实 npm gate 与目标态 DSL Compiler / baseline gate |

## steps [操作步骤]
> 要求：按执行顺序列出步骤。每步包含操作说明和预期结果。复杂步骤用子节拆分。 可选用 GFM 复选框 `- [ ]` 标注可执行项；流程定义不强制。

按主链路顺序执行以下步骤。每步给出操作动作与预期结果。

### step1MainPath [步骤一：在主链路上定位 IDL 开发动作]
> 要求：明确每个 Pass 阶段应做什么、禁止做什么，确保 IDL 是 Compiler 发射的投影。

操作：沿下表逐阶段执行 IDL 开发动作，并遵守各阶段禁止事项。预期结果是 IDL 成为可审计的确定性投影，不出现手写修补。

| 阶段 | IDL 开发动作 | 禁止事项 |
|---|---|---|
| `ofsl/dsl/modules/<m>/<m>.ofsl.ts` | 唯一修改入口；表达 service、struct、enum、resource、权限与 ownership | 禁止直接手写 IR / JSON IDL |
| `ParsePass` / `SemanticPass` / `TypeCheckPass` | 把受限 TS 压成契约语义，并 fail-fast 拦截 AST / 类型问题 | 禁止把 TS 宿主类型原样写入 IDL |
| `EmitIRPass` / `IRCanonicalize` | 生成并归一 IR；只允许结构归一，不允许语义修复 | 禁止重排 ABI / add-only 语义数组 |
| `VerifyIRPass` | v1 唯一 Verify；执行 schema 与 `VIR-*` 红线 | 禁止把语义校验下放到 Generator |
| `EmitIDLPass` | IR 去除 Class B 字段后的确定性投影 | 禁止补字段、改语义、二次验证 |
| Generator | 只读 JSON IDL，产出 C API、SDK、WASM exports 等文件 | 禁止解析 DSL 或承担语义归一 |
| Release baseline | 对已发布 IDL / ABI / WASM exports 做 add-only diff | 禁止把 baseline 当第二契约源 |

### step2LayerImpact [步骤二：确认模块 / 层级影响面与责任]
> 要求：按层级界定开发者责任，避免责任错位导致语义漂移。

操作：变更前对照下表确认本次改动涉及的层级及对应责任。预期结果是每个层级责任清晰，语义只由 DSL 决定、由 Compiler 发射、由 `VerifyIRPass` 把关。

| 层级 | 影响 | 开发者责任 |
|---|---|---|
| DSL 作者 | 决定 IDL 的全部外部语义 | 在 `.ofsl.ts` 中显式写清类型、权限、资源生命周期和 ownership |
| Compiler | 决定 IR / IDL 是否可被发射 | 保持 Pass 单向、fail-fast、确定性输出 |
| `VerifyIRPass` | 决定 IDL 是否具备可发射资格 | 覆盖 `VIR-001..VIR-020`，不得跳过 fatal rule |
| JSON IDL | 对外稳定契约制品 | 只接受 Compiler 输出；不得人工修补 |
| Generator | 消费 IDL 并产出多语言绑定 | 只做模板依赖 contract check，不做 IDL 语义判断 |
| C API | IDL 到稳定 ABI 的落点 | 由 Generator shadow generation 与 ABI diff 保护 |
| SDK | IDL 到各语言体验的包装层 | 不改变方法名、错误语义、ownership、optional、resource 生命周期或权限 |
| Release | 保护已发布契约 | 生成 baseline diff、artifact manifest 与 audit report |

### step3Contract [步骤三：写对接口契约要点]
> 要求：约束 IDL 根结构、类型建模与函数契约的合法形态。

操作：在 DSL 中表达 service、类型与函数时，使其投影出的 IDL 满足下列契约。预期结果是 IDL 根结构、类型与函数全部合法且可被 `VerifyIRPass` 接受。

**IDL 根结构**

| 字段 | 规则 |
|---|---|
| `idlVersion` | 当前基线为 semver；同 major add-only，跨 major 须 RFC |
| `module` | 小写单数英文，可下划线分隔；必须与 DSL `@ofsl.file.idlModule` 对齐 |
| `namespace` | 必须以 `ofsl.<module>` 开头；第二段必须等于 `module` |
| `types` | 承载 `struct` / `enum` / `resource`；字段级规则见 `SPEC-IDL-IR.md` |
| `errors` | 承载模块本地错误码；不得列出全局 `OFSN_ERR_*` |
| `services` | 有且仅有一个 service；名称必须等于模块 PascalCase |
| `encoding` | v1 固定 `composite: "utf8_json"` |

根对象、类型引用对象与 `attributes` 均必须拒绝未知字段；写入期 unknown field 必须 fail-fast。

**类型与数据建模**

| 类型类别 | MUST | MUST NOT |
|---|---|---|
| 原语 | 只能使用 IDL v1 10 个原语 | 使用裸 TS `number` / `bigint` 推断 IDL 数值类型 |
| `struct` | 表示纯数据对象；所有字段必须出现 | 用缺失 key 表达 optional 空值 |
| `enum` | 成员编号显式、发布后不改 | 使用自动编号或重排已有值 |
| `resource` | 表示不可 JSON 序列化且需要生命周期的句柄对象 | 放入 array / map / optional / struct.fields |
| `array` / `map` / `optional` | 统一经 UTF-8 canonical JSON 跨边界 | 引入 per-function encoding override |
| `ownership` | 仅允许顶层 `string` / `bytes` 的 params / returns 使用 | 放在 resource、复合内部、struct 字段或非 buffer 类型上 |

**函数契约**

| 字段 | 规则 |
|---|---|
| `params` | 必填；无参写 `[]`；同一函数参数名唯一 |
| `returns` | 必填；无返回写 `{ "type": "void" }` |
| `errors` | 必填；只列模块本地错误裸名；全局错误隐含覆盖所有函数 |
| `attributes.async` | 必填；v1 全部为 `false` |
| `attributes.requires` | 必填；无权限写 `[]`；非空项必须匹配 `<module>.<action>` |
| `attributes.thread_safe` | 可选；缺省按 `false` 判定；不得默认提升为线程安全 |

### step4Resource [步骤四：建模资源与生命周期]
> 要求：判定何时使用 resource，并落实生命周期开发规则。

操作：依据场景选择正确的类型建模，并对 resource 落实生命周期规则。预期结果是长生命周期对象具备 create / destroy 语义和不透明句柄边界。

| 场景 | 正确建模 | 原因 |
|---|---|---|
| 文件、socket、连接、流、加密上下文 | `resource` + `lifecycle.create/destroy` | 需要跨函数持有状态且不可 JSON 序列化 |
| 纯配置、结果、选项 | `struct` | 可用 canonical JSON 表达，不能制造不必要句柄 |
| 有限枚举选项 | `enum` | 编号稳定，便于 C ABI 映射 |
| 可空纯值 | `optional<T>` | 空值语义明确，不依赖语言侧 `undefined` |

resource 开发规则：

| 规则 | 判定 |
|---|---|
| MUST 定义 create / destroy | `types.<Resource>.lifecycle.create/destroy` 指向本模块唯一 service 中存在的函数 |
| MUST 使用不透明句柄 | C API 映射到 `ofsn_<module>_<resource>_t*` |
| MUST 本模块内闭合 | v1 禁止跨模块 resource 引用和跨 wasm 实例传递句柄 |
| MUST 使用稳定生命周期名 | C ABI 暴露 `create` / `destroy`，不得暴露 `open` / `close` / `dispose` 作为生命周期别名 |
| MUST destroy 幂等 | ABI 边界重复 destroy 不得 double free / crash |

### step5Permission [步骤五：声明权限与 Zero Trust]
> 要求：前置声明权限字段，禁止事后由实现层补权限。

操作：为每个函数前置声明 `attributes.requires` 权限字段。预期结果是权限语义只来自 DSL / IDL，满足 Zero Trust。

| 规则 | 说明 |
|---|---|
| MUST 显式声明 | 每个函数必须有 `attributes.requires`；无权限必须写 `[]` |
| MUST 模块内命名 | v1 权限字符串只能使用当前模块前缀，如 `crypto.encrypt` |
| MUST 稳定排序 | 多权限项按 UTF-8 byte order 排序且不得重复 |
| MUST 前置设计 | 权限语义只能来自 DSL / IDL，不得由 C++ Core / SDK 事后追加 |
| RFC 条件 | 跨模块权限、context ABI 扩展、全局权限错误码新增均须 RFC |

当前阶段，`crypto` v1 可不强制 context 参数，但权限字段仍必须存在；`storage` / `network` / `platform` 引入时必须结合 `ofsn_context_t` 执行。

### step6Abi [步骤六：评估内存 / 编码 / ABI 影响]
> 要求：确认每项 IDL 设计对 C ABI 与 SDK 的落点，统一 buffer 管理。

操作：对照下表评估本次 IDL 设计项的 ABI / SDK 影响，并遵守 buffer 分配约束。预期结果是 ABI 落点确定、buffer 管理统一、无混用。

| IDL 设计项 | ABI / SDK 影响 |
|---|---|
| `string` | C ABI 使用 UTF-8 + 显式 `uint64_t` 长度；禁止依赖 NUL 终止 |
| `bytes` | C ABI 使用 `const uint8_t* + uint64_t`；不假设文本编码 |
| 复合类型 | C ABI 使用 UTF-8 JSON buffer；必须支持两阶段调用协议 |
| `optional<T>` 返回 | 在 C ABI / WASM 边界使用 `out_present` 表达顶层空值 |
| `resource` 返回 | 使用 `ofsn_<m>_<resource>_t** out_handle`，不走 JSON |
| 错误码 | IDL 本地正整数由 Generator 映射到全局负数 `ofsn_status_t` |
| C API 头 | 由 JSON IDL shadow generation 生成并与 `cpp/c_api/ofsn_<module>.h` 比对 |

跨边界 buffer 分配 / 释放只能使用 `ofsn_alloc` / `ofsn_free`；禁止 host `malloc/free`、wasm `_malloc/_free`、C++ `new/delete` 与 C API buffer 混用。

### step7Consistency [步骤七：验证跨语言一致性]
> 要求：覆盖方法表面、错误、复合 JSON、buffer、资源、multi-wasm 的一致性。

操作：对每个一致性维度执行验证，覆盖全部 Tier-1 SDK。预期结果是各语言路径行为字节级一致。

| 一致性维度 | 必须验证 |
|---|---|
| 方法表面 | TS / C++ / Node / PHP 暴露同一 IDL 方法名、参数类型与返回语义 |
| 错误对象 | 4 路径 `OFSLError` 均包含 `module` / `code` / `name` / `message` |
| 复合 JSON | Native / WASM / SDK 输出 canonical JSON 字节级一致 |
| 两阶段 buffer | Probe、容量不足、正常调用三种路径行为一致 |
| resource 生命周期 | create / destroy / 已销毁句柄错误语义一致 |
| multi-wasm | 浏览器路径每契约单元独立 `.wasm`；SDK 模块组合多单元时只传值不传句柄 |

交付阶段不得只验证某一个 SDK。Tier-1 发布门禁必须覆盖 C++ SDK Native、TypeScript SDK WASM 与 Node.js N-API；PHP 为 tier-2，交付时纳入同一向量。

### step8Evolution [步骤八：按演进策略处理变更]
> 要求：依变更类型选择处理路径，遵守 add-only 与 RFC 边界。

操作：对照下表判定本次变更类型并选择对应处理路径。预期结果是同 major 仅 add-only，breaking 变更先走 RFC。

| 变更类型 | 处理 |
|---|---|
| 文档措辞、注释修正 | patch；不得改变 schema、ABI 或 Generator 输出语义 |
| 新增 struct 字段 | 同 major add-only；只能末尾追加；旧消费者按 unknown field 规则处理 |
| 新增 enum / error 值 | 同 major add-only；编号不得复用、不得修改已有值 |
| 新增函数 | 可 add-only，但 C API / SDK / WASM exports / baseline 都必须同步 |
| 修改返回类型、参数类型、顺序或语义 | ABI breaking；必须 major + RFC + shim / 迁移文档 |
| 新增 Class A 字段 | 触发 IDL Schema major + RFC |
| 新增 Class B 字段 | 可 minor，但字段名必须 `_` 前缀且不得进入 IDL |
| 新模块、新依赖边、跨模块 resource | 必须先 RFC |

消费期 unknown field 规则必须分层：写入期未知字段 fail-fast；同 major 消费期 Generator 可对 add-only 未识别字段发出 warning，但不得解释为语义。

## examples [示例]
> 要求：提供可验证示例。代码、命令或配置类指导应给出完整可运行示例；流程、协作或概念类指导应给出可执行场景示例。每个示例标注输入、操作和预期输出。

以下示例标注输入、操作与预期输出，用于校验各步骤判定。

### exampleRootShape [示例一：合法 IDL 根结构判定]
> 要求：给出根结构字段取值的判定场景。

- 输入：模块 `crypto` 的 DSL 文件 `ofsl/dsl/modules/crypto/crypto.ofsl.ts`。
- 操作：经 Pass 链发射后检查投影出的 IDL 根结构字段。
- 预期输出：`module = "crypto"`、`namespace = "ofsl.crypto"`（第二段等于 module）、`services` 仅含一个名为 `Crypto`（模块 PascalCase）的 service、`encoding.composite = "utf8_json"`、`errors` 不含全局 `OFSN_ERR_*`。任一根对象出现未知字段则写入期 fail-fast。

### exampleResourceModeling [示例二：句柄对象的资源建模判定]
> 要求：给出 resource 与 struct 的取舍场景。

- 输入：一个需要跨函数持有的加密上下文对象。
- 操作：判断应建模为 `resource` 还是 `struct`。
- 预期输出：建模为 `resource`，并在 `types.<Resource>.lifecycle.create/destroy` 指向本模块唯一 service 中存在的函数；C API 映射到 `ofsn_crypto_<resource>_t*` 不透明句柄；重复 destroy 幂等。若误用 `struct { id: string }` 或 `bytes` 模拟句柄则判定为错误。

### exampleFunctionContract [示例三：无参无返回函数的契约判定]
> 要求：给出 params / returns / attributes 必填项的填写场景。

- 输入：一个无参数、无返回值、无权限要求的函数。
- 操作：按函数契约规则填写各字段。
- 预期输出：`params = []`、`returns = { "type": "void" }`、`attributes.async = false`、`attributes.requires = []`；非空权限项必须匹配 `<module>.<action>` 且按 UTF-8 byte order 排序去重。

### examplePermission [示例四：权限字段前置声明判定]
> 要求：给出 Zero Trust 权限声明的场景。

- 输入：`crypto.encrypt` 函数。
- 操作：在 DSL `attributes.requires` 中声明权限。
- 预期输出：权限字符串使用当前模块前缀 `crypto.encrypt`；该权限来源于 DSL / IDL，而非 C++ Core 或 SDK 事后追加。若试图按函数名或实现代码自动推断权限则判定为错误。

## safetyConstraints [安全约束]
> 要求：列出执行本教程时的禁止事项与安全注意点。每行写明禁止动作或风险点及对应的安全做法；明确不得在文档或示例中写入真实密钥、令牌、口令等敏感凭据。

- 禁止把 IDL 当第二书写面：人工修改 `ofsl/idl/**/*.json` 会制造双真源；安全做法是 PR gate 拦截直接手改 IDL，必须回到 DSL 源。
- 禁止让 Generator 变成 Validator：模板读取时判断 ownership / resource / 权限语义会下放语义；安全做法是语义规则上移到 `VerifyIRPass`，Generator 只保留 template contract check。
- 禁止 IDL 与 C API 漂移：手改 `cpp/c_api/ofsn_<module>.h` 会脱离 IDL；安全做法是 shadow generation + diff fail-fast。
- 禁止复合 JSON 跨语言不一致：各 SDK 使用默认 JSON 序列化会产生差异；安全做法是 canonical JSON snapshot test。
- 禁止用值类型伪装 resource：用 `struct` / `bytes` 表示连接或句柄会绕过生命周期；安全做法是资源判定规则进入 review checklist 与 `VerifyIRPass`。
- 禁止缺失 baseline 即宣称兼容：release 前无上一版本 diff 会漏过破坏性变更；安全做法是 release workflow 必须落地 baseline diff，未落地前不得宣称 release gate 完整。
- 禁止在 DSL、IDL、示例或文档中写入真实密钥、令牌、口令等敏感凭据；`crypto` v1 为模板模块，首版可 mock，但必须标明不提供生产级密码学安全保证。

## validationCommands [验证命令]
> 要求：仅以描述性文本记录读者应自行执行哪些验证命令及预期结果。本节为纯说明，引擎不执行、不解析、不联网，不得演化为可执行槽位。每行写明验证目的与对应命令文本。

当前仓库真实 gate（命令文本仅供读者自行执行）：

- 校验当前机器契约文件结构：执行 `npm run validate:schema`，预期 schema / registry / template map 结构校验通过。
- 校验 VerifyIR registry 一致性：执行 `npm run check:verify-ir-rules`，预期 `VIR-001..VIR-020` metadata 一致。
- 校验 error registry 一致性：执行 `npm run check:error-registry`，预期全局错误码与模块段位一致。
- 校验 Generator template contract：执行 `npm run check:generator-template-contracts`，预期模板 header、`READS_FIELDS` 与 map 一致。
- 聚合 executable contracts smoke test：执行 `npm run test:executable-contracts`，预期 schema / registry / template contract 聚合通过。
- 本地 CI 聚合入口：执行 `npm run ci`，预期当前可执行本地 gate 全部通过。

IDL 变更完成定义（逐项自检）：

- 变更只从 `.ofsl.ts` 入口发起：判定未直接编辑 IR / JSON IDL。
- `VerifyIRPass` 覆盖所有结构、类型、资源、ownership、权限、错误与 emit boundary 红线：判定 `VIR-*` registry 与实现一致。
- EmitIDLPass 输出无 `_` 前缀字段、无 Class B / Class C 泄漏：判定 IDL diff 可审计。
- Generator 只读取 JSON IDL 且模板依赖字段已登记：判定 template contract 通过。
- C API header、SDK、WASM exports 均从同一 IDL 发射：判定无手写漂移。
- 复合 JSON、错误映射、buffer protocol 和 resource 生命周期具备跨语言测试向量：判定 tier-1 一致性可验证。
- 已发布版本存在 baseline diff；非 add-only 变更有 accepted RFC 与迁移策略：判定 release gate 可审计。
- 执行 `npm run ci` 通过：判定当前仓库 executable contracts gate 通过。

当前已知缺口（完成前禁止宣称对应能力闭环）：

- `ofsl/idl/` / `ofsl/ir/` 实例目录：当前 checkout 未发现；禁止宣称已有模块 IDL 实例已闭环。
- DSL Compiler 发射脚本：`SPEC-DSL.md` 已定义目标命令，当前 `scripts/` 未发现 `dsl/` 目录；禁止宣称 DSL -> IR -> IDL 全链路本地 gate 已落地。
- baseline diff gate：文档已定义目标态，当前未纳入 `package.json` gate；禁止宣称 release baseline 已保护 IDL breaking change。
- 跨语言测试矩阵：`META-Acceptance.md` 已定义发布门禁，当前本地 gate 只覆盖 executable contracts smoke test；禁止把 `ci` 描述为完整发布验收。

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

无。本文仅引用仓库内受管文档作为依据。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

- [docs/architecture/OFSL-Architecture.md](../architecture/OFSL-Architecture.md)
- [docs/architecture/OFSL-Core.md](../architecture/OFSL-Core.md)
- 任务相关 `SPEC-*` / `META-*` 文档。

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active 状态。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是保持指南内容与真实脚本命令、架构 SSOT 和当前开发边界一致。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

本轮完成模板契约对齐：补齐 parent、overview、references 与 currentStatus 子节，并保留原有步骤、示例、验证命令和安全约束。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.2 | 2026-07-15 | 对齐 RFC-0008：IDL / WASM 隔离粒度改为契约单元，SDK module manifest 只在门面层组合值。
- 1.1 | 2026-06-04 | 从 `UniversalV1` 外壳升级为 `GuideV1` 强模板，正文按概述 / 前提 / 步骤 / 示例 / 安全约束 / 验证命令 / 参考归槽，保持语义保真。
- 1.0 | 2026-06-03 | 迁移为 AIAudit `UniversalV1` 可审计文档外壳，保留原正文语义。
