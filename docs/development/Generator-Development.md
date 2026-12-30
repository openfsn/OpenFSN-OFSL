---
id: ofsl-development-generator-development
type: doc.guide
protocol: aiep@1.0
template: GuideV1
status: active
module: docs
version: "1.3"
datetime: "2026-06-26T23:45:00+08:00"
---
# title [Generator 开发指南]
> 要求：用一句话概括本指导文档教什么、给谁看。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本指南教 OFSL 维护者与协作代理如何开发与验证 Generator，使其只读 JSON IDL 并机器式发射 C API、SDK、WASM 导出等产物，不越层承担 DSL 解析或语义归一。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级受管文档 |
| `overview` | 本指南的目的、背景、目标读者与范围边界 |
| `prerequisites` | 操作前必须具备的前置阅读、范围与非目标 |
| `steps` | 按开发顺序的 Generator 开发步骤：字段判定、RFC 评估、模板修改、登记、gate、check |
| `examples` | 输入单一、字段来源、产物路径与语义边界的可验证场景示例 |
| `safetyConstraints` | 开发与变更时的禁止事项与风险缓解 |
| `validationCommands` | 当前仓库真实 gate 命令与完成定义 |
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

本指南教 OFSL 维护者与协作代理如何开发与验证 Generator，使其只读 JSON IDL 并机器式发射 C API、SDK、WASM 导出等产物，不越层承担 DSL 解析或语义归一。核心要约束的问题是：Generator 必须是 **IDL 的确定性发射器**，不是语义校验或修复入口；最优开发路径是先确认模板消费字段属于 Class A，再修改 helper / EJS 模板并同步 `idlc-schema-map`，最后用 template contract 与 schema gate 守住漂移。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Generator 的职责是读取 JSON IDL 并机器式发射 C API、胶水、SDK、WASM 导出等产物。它不是 Compiler，不承担 DSL 解析或语义归一。本指南的开发目标基线如下表：

| 目标 | 开发要求 |
|---|---|
| 输入单一 | 只读 `ofsl/idl/<module>/<module>.json` |
| 输出确定 | 同一 IDL + 模板版本产出一致 |
| 产物完整 | 模块 `modules.json` 启用的每条 SDK target 须完整可用（见 sdk-target-registry） |
| 不越层 | 不修复 DSL / IR / IDL 语义 |

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 维护者、Generator 开发者、SDK 维护者、AI 协作代理和审查者。读者应已了解 `JSON IDL -> Generator -> 产物` 主链路概念，并能在需要字段级判断时回到 `SPEC-Compiler.md` / `SPEC-IDL-IR.md`。读完后读者应能判断一项 Generator 变更是否合法、从哪个入口发起、需要哪些 gate 与验收证据；具体而言应能：判断 Generator 唯一输入是 JSON IDL，不读 `.ofsl.ts`、不消费 IR；判断模板消费字段是否属于 Class A，并识别需要 RFC 的字段新增；在允许改动面内修改 Generator helper 或 EJS 模板，避开禁止改动面；同步 `idlc-schema-map` 与模板 header，保持 template contract 一致；用本仓库真实 gate 完成验收，并把目标态 check 与 baseline diff 标为缺口。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本指南是开发实施与审查指南；不是架构 SSOT，不替代 `SPEC-Compiler.md`、`SPEC-Repo.md` 或 `SPEC-SDK.md` 的语义判断。适用范围是 `generator/`、EJS 模板、template contract、`dist/`、`cpp/c_api/ofsn_<module>.h` 相关开发；不覆盖 DSL / IR / IDL 语义判断与 C++ Core 算法实现，需要字段级判断时回到对应 SSOT。

## prerequisites [前提条件]
> 要求：列出操作前必须具备的环境、工具、权限和知识。每项应可独立检查。

开始 Generator 开发前必须具备以下前置条件，每项可独立核查：

- **输入认知**：明确 Generator 唯一输入是 `ofsl/idl/<module>/<module>.json`；禁止读取 `.ofsl.ts` 或消费 IR。
- **职责边界**：明确 Generator 不修复 DSL / IR / IDL 语义，不判断 resource / ownership 语义。
- **前置阅读到位**：完成下表 SSOT 与前置阅读，需要字段级判断时回到对应文档。
- **范围边界清晰**：明确本指南覆盖范围与非目标，避免在模板中硬编码业务能力。

SSOT 与前置阅读：

| 文档 | 用途 |
|---|---|
| `OFSL-Architecture.md` | Generator 在主链路中的位置 |
| `OFSL-Core.md` C8 | Generator 产出契约 |
| `SPEC-Compiler.md` | Generator 产出清单、模板规则、SDK 目标注册表 |
| `spec-compiler/sdk-target-registry.md` | `sdk-targets.json` / `modules.json` 字段与闭合门禁 |
| `SDK-Target-Registry-Development.md` | 增量注册操作步骤 |
| `SPEC-Repo.md` | `dist/`、`cpp/c_api/`、`sdk/` 边界 |
| `SPEC-SDK.md` | SDK / WASM / Node / PHP 产物规则 |
| `SPEC-Executable-Contracts.md` | template contract、schema map、audit report |

本指南覆盖的范围与对应非目标（操作前需先确认不期望从本文获得这些内容）：

| 范围 | 非目标 |
|---|---|
| Generator CLI 与模板 | 不解析 `.ofsl.ts` |
| `idlc-schema-map` / template contract | 不判断 resource / ownership 语义 |
| C API header、SDK、WASM exports 发射 | 不写 C++ Core 算法 |
| 产物确定性检查 | 不替代 release 测试矩阵 |

## steps [操作步骤]
> 要求：按执行顺序列出步骤。每步包含操作说明和预期结果。复杂步骤用子节拆分。 可选用 GFM 复选框 `- [ ]` 标注可执行项；流程定义不强制。

按开发顺序执行以下步骤。每步给出操作动作与预期结果。

### step1ClassA [步骤一：明确模板消费字段是否属于 Class A]
> 要求：先判定模板字段类别，确保只消费稳定表面。

操作：明确模板消费的 IDL 字段是否属于 Class A，并沿下表主链路定位产物落点。预期结果是模板只依赖稳定 Class A 字段，产物路径确定。

```text
ofsl/idl/<module>/<module>.json
  -> Generator
  -> cpp/c_api/ofsn_<module>.h
  -> dist/cpp/<module>/
  -> dist/ts/<module>/
  -> dist/cpp_sdk/<module>/
  -> dist/node/<module>/
  -> dist/php/<module>/
  -> dist/java/<module>/     # 注册表启用时
  -> dist/python/<module>/  # 注册表启用时
  -> dist/wasm/<module>/exports.cmake
```

### step1bRegistry [步骤一 B：SDK 路径须在注册表登记（增量扩展时）]
> 要求：新增 SDK 物理路径不得改 emit 内联列表。

操作：在 `ofsl/registry/sdk-targets.json` 登记 target + `templateGroup`；在 `modules.json` 为模块启用；同步 `idlc-schema-map`。详见 `SDK-Target-Registry-Development.md`。预期：Generator 从注册表展开模板；`check:sdk-target-registry` 闭合（目标态 T1）。

### step2Rfc [步骤二：评估是否需要新增 IDL 字段与 RFC]
> 要求：字段新增须回到上游规则，避免在 Generator 制造字段。

操作：若需要新增 IDL 字段，回到 DSL / IR / IDL 规则并评估 RFC。预期结果是字段来源合法，Generator 不充当字段定义入口。

### step3Modify [步骤三：修改 Generator helper 或 EJS 模板]
> 要求：在允许改动面内修改，避开禁止改动面。

操作：在下列允许改动面内修改对应 helper 或 EJS 模板，并遵守禁止改动面。预期结果是改动落在合法路径，不越层、不硬编码业务能力。

允许改动面：

| 路径 | 条件 |
|---|---|
| `generator/src/` | Generator 逻辑、命名、映射、template contract |
| `generator/templates/` | 产物模板 |
| `generator/src/idlc-schema-map.json` | 模板读取字段登记 |
| `scripts/generator/` | Generator 检查脚本 |
| `tests/` | Generator / template contract 测试 |
| `cpp/c_api/ofsn_<module>.h` | 仅由 Generator 合法更新并通过 check 证明 |

禁止改动面：

| 禁止 | 原因 |
|---|---|
| Generator 读取 `.ofsl.ts` | 违反 P2 |
| Generator 消费 IR | Generator 唯一输入是 JSON IDL |
| Generator 静默写 `cpp/core/` | C++ Core 是唯一手写区 |
| 人工编辑 `dist/` | 产物问题应修模板 |
| 在模板中硬编码模块业务能力 | 违反模块边界与自动生成原则 |
| 在模板中重写核心算法 | 违反 P4 |

### step4Register [步骤四：同步 idlc-schema-map 与模板 header]
> 要求：保持模板字段登记双向一致。

操作：同步 `idlc-schema-map` 与模板 header / `READS_FIELDS`。预期结果是模板字段来源可审计，map 与 header 双向一致。

### step5Gate [步骤五：运行 template contract 与 schema gate]
> 要求：用当前仓库真实 gate 验证改动。

操作：运行 template contract 与 schema gate（见验证命令节）。预期结果是 schema / registry 与 template contract 通过。

### step6Check [步骤六：运行 Generator check 或目标态 shadow generation]
> 要求：覆盖产物 check 或显式记录目标态缺口。

操作：运行 Generator check；目标态 shadow generation / C API diff 未落地的，记录为缺口。预期结果是产物可审计，未落地能力被显式标注、未被宣称完成。

## examples [示例]
> 要求：提供可验证示例。代码、命令或配置类指导应给出完整可运行示例；流程、协作或概念类指导应给出可执行场景示例。每个示例标注输入、操作和预期输出。

以下示例标注输入、操作与预期输出，用于校验各步骤判定。

### exampleSingleInput [示例一：单一输入判定]
> 要求：给出 Generator 输入边界的判定场景。

- 输入：一次产物发射任务，开发者同时持有 `.ofsl.ts`、IR 与 JSON IDL。
- 操作：判断 Generator 应消费哪个输入。
- 预期输出：Generator 只读取 `ofsl/idl/<module>/<module>.json`，不解析 `.ofsl.ts`、不消费 IR。若模板读取 DSL 或 IR 则判定违反 P2 / 输入边界。

### exampleFieldProvenance [示例二：字段来源可审计判定]
> 要求：给出模板字段登记一致性的判定场景。

- 输入：模板新增对某 IDL 字段的读取。
- 操作：检查 `idlc-schema-map` 与模板 header 的登记。
- 预期输出：模板 header 的 `READS_FIELDS` 与 `idlc-schema-map` 双向一致，字段来源可追溯。若仅改模板未同步 map 则 template contract 判定漂移。

### exampleArtifactPath [示例三：产物路径合法判定]
> 要求：给出 Generator 写出路径边界的判定场景。

- 输入：一次发射后产生的输出文件集合。
- 操作：检查 Generator 写出的路径。
- 预期输出：只写 `dist/**` 与 `cpp/c_api/**`；不静默写 `cpp/core/`、不人工编辑 `dist/`。若 Generator 写入 `cpp/core/` 则判定越界。

### exampleSemanticBoundary [示例四：语义边界判定]
> 要求：给出 Generator 不承担语义校验的判定场景。

- 输入：模板在发射时遇到 resource / ownership / permission 相关字段。
- 操作：判断 Generator 是否应据此做语义校验。
- 预期输出：resource / ownership / permission 规则仍在 Compiler / VerifyIR，Generator 只做模板依赖 contract check，不做 IDL 语义判断。若模板据此判定语义则判定为下放语义。

## safetyConstraints [安全约束]
> 要求：列出执行本教程时的禁止事项与安全注意点。每行写明禁止动作或风险点及对应的安全做法；明确不得在文档或示例中写入真实密钥、令牌、口令等敏感凭据。

- 禁止 Generator 读取上游书写面：读取 `.ofsl.ts` 会违反 P2 并制造第二输入；安全做法是 Generator 唯一输入为 JSON IDL。
- 禁止 Generator 消费 IR：IR 是 Compiler 内部产物，消费 IR 会越过 IDL 稳定表面；安全做法是只读取已发射的 JSON IDL。
- 禁止 Generator 写核心算法区：静默写 `cpp/core/` 会侵入唯一手写区；安全做法是 C++ Core 保持唯一手写，Generator 只写 `dist/**` 与 `cpp/c_api/**`。
- 禁止人工编辑产物：手改 `dist/` 会脱离模板真源；安全做法是产物问题回到模板修复并重新发射。
- 禁止在模板硬编码业务能力：在模板写死模块业务能力会违反模块边界与自动生成原则；安全做法是业务语义留在 DSL / IDL，模板只做机器式映射。
- 禁止在模板重写核心算法：在模板重写算法会违反 P4；安全做法是核心算法只在 C++ Core 实现一次。
- 禁止在模板、产物、示例或文档中写入真实密钥、令牌、口令等敏感凭据；示例只用占位值。

## validationCommands [验证命令]
> 要求：仅以描述性文本记录读者应自行执行哪些验证命令及预期结果。本节为纯说明，引擎不执行、不解析、不联网，不得演化为可执行槽位。每行写明验证目的与对应命令文本。

当前仓库真实 gate（命令文本仅供读者自行执行）：

- 校验 Generator template contract：执行 `npm run check:generator-template-contracts`，预期模板 header、`READS_FIELDS` 与 map 一致。
- 校验 schema / registry 结构：执行 `npm run validate:schema`，预期 schema / registry / template map 结构校验通过。
- 聚合 executable contracts smoke test：执行 `npm run test:executable-contracts`，预期 schema / registry / template contract 聚合通过。
- 本地 CI 聚合入口：执行 `npm run ci`，预期当前可执行本地 gate 全部通过。

目标态 / 当前未登记 gate（落地前不得作为完成证据）：

- Generator 完整 check：目标命令 `npm run check:generator`，当前 `package.json` 未登记，落地前不得作为完成证据。
- C API shadow diff：目标为对 `cpp/c_api/ofsn_<module>.h` 做结构化 diff。

Generator 变更完成定义（逐项自检）：

- 模板字段来源可审计：判定 `idlc-schema-map` 与模板 header 一致。
- 产物路径合法：判定只写 `dist/**` 与 `cpp/c_api/**`。
- 不承担语义校验：判定 resource / ownership / permission 规则仍在 Compiler / VerifyIR。
- 当前真实 gate 通过：判定运行并记录实际命令输出。
- 目标态差异未宣称完成：判定未落地 check 写入缺口。

当前已知缺口（完成前禁止宣称对应能力闭环）：

- 当前 gate 以 schema / registry / template contract 为主：禁止宣称完整 Generator 回归已覆盖所有产物。
- baseline diff 未落地：禁止宣称 release 级产物漂移保护已完成。

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

本指南的关键决策依据与上游 SSOT：

| 决策 | 论证 | 拒绝的替代方案 |
|---|---|---|
| Generator 唯一输入是 JSON IDL | 单一输入消除 DSL / IR / IDL 多源漂移 | 让 Generator 读取 `.ofsl.ts` 或消费 IR |
| Generator 只发射不校验 | 语义集中在 VerifyIR 避免双重校验死区 | 让模板判断 resource / ownership / 权限语义 |
| 模板字段必须登记 | `idlc-schema-map` 与 header 双向一致才能审计字段来源 | 模板自由读取 IDL 字段而不登记 |
| 产物只写受控路径 | `dist/**` 与 `cpp/c_api/**` 可由 diff 保护 | 静默写 `cpp/core/` 或人工编辑产物 |
| 核心算法只在 C++ Core 实现 | 单一实现避免多语言重写 | 在模板中重写核心算法 |

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

本指南依赖的外部规范概念为 EJS 模板引擎与 JSON Schema 校验；具体规则一律以下方仓库内权威 SSOT 为准，不引入外部链接。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

上游 SSOT 文档：

- `docs/architecture/OFSL-Architecture.md`：Generator 在主链路中的位置。
- `docs/architecture/OFSL-Core.md`：Generator 产出契约（C8）。
- `docs/architecture/SPEC-Compiler.md`：Generator 产出清单与模板规则。
- `docs/architecture/SPEC-Repo.md`：`dist/`、`cpp/c_api/`、`sdk/` 边界。
- `docs/architecture/SPEC-SDK.md`：SDK / WASM / Node / PHP 产物规则。
- `docs/architecture/SPEC-Executable-Contracts.md`：template contract、schema map 与 audit report。

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active 状态，适用于 OFSL v1 主线的 Generator 开发活动。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是把文档对齐 `GuideV1` 当前模板结构（补 `parent` 节、`overview` 四子节、`currentStatus` 三子节），并同步 Generator 产物路径 `generated/` → `dist/`，正文语义保持迁移前含义，仅按指导结构重新归槽，未新增 H1-H5 / P1-P15、未替代任何架构 SSOT。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成模板结构对齐与产物路径迁移；最近验证日期为 2026-06-21。后续若仓库落地 Generator 完整 check、C API shadow diff 或 baseline diff，应同步更新对应步骤与已知缺口。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-06-26 | 增补 SDK 目标注册表前置阅读、步骤一 B（增量登记）、产物路径 java/python；指针 `sdk-target-registry` 架构 SSOT 与开发指南；emit 内联列表待 T1 去除。
- 1.2 | 2026-06-21 | 对齐 `GuideV1` 当前模板：新增 `parent` 节，`overview` 补 `purpose` / `background` / `targetAudience` / `scopeBoundary` 四子节（原 `learningGoals` 内容并入 `targetAudience`），`currentStatus` 补 `stage` / `currentGoal` / `progressSummary` 三子节，`references` 补 `externalReferences` / `authoritativeSources` 子节并对齐 `steps` / `references` guidance；Generator 产物路径引用 `generated/` → `dist/`；正文语义保持不变。
- 1.1 | 2026-06-04 | 从 `UniversalV1` 外壳升级为 `GuideV1` 强模板，正文按概述 / 前提 / 步骤 / 示例 / 安全约束 / 验证命令 / 参考归槽，保持语义保真。
- 1.0 | 2026-06-03 | 迁移为 AIAudit `UniversalV1` 可审计文档外壳，保留原正文语义。
