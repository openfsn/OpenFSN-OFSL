---
id: ofsl-development-sdk-runtime-development
type: doc.guide
protocol: aiep@1.0
template: GuideV1
status: active
module: docs
version: "1.5"
datetime: "2026-07-15T11:11:53+08:00"
---
# title [SDK / Runtime 开发指南]
> 要求：用一句话概括本指导文档教什么、给谁看。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本指南教 OFSL 维护者与协作代理如何开发与验证 TypeScript / C++ / Node.js / PHP / Java / Python SDK 与 WASM runtime，使其作为 Generator 产出的包装层保持跨语言一致、宿主路径无歧义。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级受管文档 |
| `overview` | 本指南的目的、背景、目标读者与范围边界 |
| `prerequisites` | 操作前必须具备的前置阅读、范围与非目标 |
| `steps` | 按开发顺序的 SDK / Runtime 开发步骤：来源确认、宿主路径、模板修改、contract、gate、一致性 |
| `examples` | 宿主路径分流、错误对象、两阶段 buffer 与跨模块组合的可验证场景示例 |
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

本指南教 OFSL 维护者与协作代理如何开发与验证 TypeScript / C++ / Node.js / PHP / Java / Python SDK 与 WASM runtime，使其作为 Generator 产出的包装层保持跨语言一致、宿主路径无歧义。核心要约束的问题是：SDK 必须是 **Generator 模板发射的产物投影**，不是手写能力层；最优开发路径是先确认 IDL / 模板来源，再按宿主路径分流修改模板或 runtime 辅助层，并用 template contract 与跨语言一致性测试守住漂移。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSL SDK 是 Generator 产出的包装层，不是核心能力实现层。Runtime 只服务 WASM 路径；所有 Native 路径（含 Java JNI / Python ctypes）必须走 Native。本指南的开发目标基线如下表：

| 目标 | 开发要求 |
|---|---|
| 启用路径对齐 | `modules.json` 已启用 SDK target 暴露同一 IDL 语义；v1 核心四路径保留为基础概念，当前可包含 Java / Python |
| 路径无歧义 | 浏览器走 WASM；Node / C++ / PHP / Java / Python 走 Native |
| 不重写能力 | SDK 只包装 C API / WASM |
| multi-wasm 合规 | 每契约单元独立 `.wasm`，SDK 模块组合多单元时只传值 |
| 错误一致 | `OFSLError` 四字段跨语言一致 |

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 维护者、SDK / Runtime 开发者、Generator 维护者、AI 协作代理和审查者。读者应已了解 `JSON IDL -> Generator -> SDK / Runtime` 主链路概念，并能在需要字段级或架构级判断时回到 `SPEC-SDK.md` / `OFSL-Core.md`。读完后读者应能判断一项 SDK / Runtime 变更是否合法、从哪个入口发起、需要哪些 gate 与验收证据；具体而言应能：判断 SDK 变更必须来源于 IDL / Generator 模板而非手写 SDK 主体；按宿主路径正确分流（浏览器走 WASM，Node / C++ / PHP / Java / Python 等 Native target 走 Native）；在允许改动面内修改模板或 runtime 辅助层、避开禁止改动面；保证 `OFSLError` 四字段与两阶段 buffer 协议跨语言一致；用本仓库真实 gate 完成验收并区分当前 gate 与目标态发布矩阵。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本指南是开发实施与审查指南；适用范围含 TypeScript、C++、Node、PHP SDK 与 **注册表扩展** Java / Python 路径，以及 WASM runtime。**Java / Python 路径专册**见 [`Java-SDK-Development.md`](Java-SDK-Development.md)、[`Python-SDK-Development.md`](Python-SDK-Development.md)；新增 SDK 路径须先读 `SDK-Target-Registry-Development.md`。

## prerequisites [前提条件]
> 要求：列出操作前必须具备的环境、工具、权限和知识。每项应可独立检查。

开始 SDK / Runtime 开发前必须具备以下前置条件，每项可独立核查：

- **来源认知**：明确 SDK 改动只能来源于 IDL / Generator 模板；禁止手写模块 SDK 主体。
- **宿主路径认知**：明确浏览器走 WASM；Node / C++ / PHP / Java / Python 走 Native；Runtime 只服务 WASM 路径。
- **前置阅读到位**：完成下表 SSOT 与前置阅读，需要字段级或架构级判断时回到对应文档。
- **范围边界清晰**：明确本指南覆盖范围与非目标，避免越层重写核心能力。

SSOT 与前置阅读：

| 文档 | 用途 |
|---|---|
| `OFSL-Architecture.md` | 宿主路径映射、H3 / H4 / H5 |
| `OFSL-Core.md` C3 / C6 / C8 / C9 | multi-wasm、SDK 分流、Generator 产出、权限 |
| `SPEC-SDK.md` | SDK、WASM、Node、PHP、Java、Python 规则 |
| `spec-compiler/sdk-target-registry.md` | SDK 路径注册表 |
| `SDK-Target-Registry-Development.md` | 增量登记新 SDK 路径 |
| `Java-SDK-Development.md` | Java JNI 专册 |
| `Python-SDK-Development.md` | Python ctypes 专册 |
| `SPEC-Runtime-PAL.md` | Runtime / PAL / `ofsn_context_t` |
| `SPEC-CAPI.md` | C API buffer、错误、runtime 共享头 |
| `META-Acceptance.md` | 跨语言一致性与 tier 矩阵 |

本指南覆盖的范围与对应非目标（操作前需先确认不期望从本文获得这些内容）：

| 范围 | 非目标 |
|---|---|
| Generator 产出的 SDK 使用与验证 | 不手写模块 SDK 主体 |
| `@openfsn/ofsl-runtime` WASM 加载 | 不让 Native SDK target 依赖 runtime |
| Node N-API / PHP FFI / Java JNI / Python ctypes Native 路径 | 不加载 `.wasm` |
| 跨语言一致性测试 | 不替代 C++ Core 单元测试 |

## steps [操作步骤]
> 要求：按执行顺序列出步骤。每步包含操作说明和预期结果。复杂步骤用子节拆分。 可选用 GFM 复选框 `- [ ]` 标注可执行项；流程定义不强制。

按开发顺序执行以下步骤。每步给出操作动作与预期结果。

### step1Source [步骤一：确认改动来源于 IDL / Generator 模板]
> 要求：明确 SDK 改动的合法来源，确保 SDK 是模板发射的投影。

操作：确认本次 SDK 改动来源于 IDL / Generator 模板，沿下表主链路定位产物落点。预期结果是 SDK 表面可追溯到同一 IDL，不出现手写修补。

```text
JSON IDL
  -> Generator
  -> dist/ts/<module>/
  -> dist/cpp_sdk/<module>/
  -> dist/node/<module>/
  -> dist/php/<module>/
  -> runtime/ts/ for WASM loading
  -> tests/crosslang/
```

### step2HostPath [步骤二：确认目标宿主路径]
> 要求：按宿主区分 WASM 与 Native 路径，避免路径错配。

操作：确认目标宿主路径——Browser=WASM，Node / C++ / PHP / Java / Python 等 Native SDK target=Native。预期结果是路径无歧义，Native SDK target 不依赖 runtime / WASM，浏览器 TS SDK 走 WASM runtime。

### step3Modify [步骤三：修改模板或 runtime 辅助层]
> 要求：在允许改动面内修改，避开禁止改动面。

操作：在下列允许改动面内修改对应模板或 runtime 辅助层，并遵守禁止改动面。预期结果是改动落在合法路径，不重写核心能力、不破坏跨语言一致性。

允许改动面：

| 路径 | 条件 |
|---|---|
| `generator/templates/ts_sdk/` | TS SDK 模板任务 |
| `generator/templates/cpp_sdk/` | C++ SDK 模板任务 |
| `generator/templates/node/` | Node N-API 模板任务 |
| `generator/templates/php/` | PHP FFI 模板任务 |
| `runtime/ts/` | WASM runtime 任务 |
| `sdk/` | 非契约共享辅助层，不能承载模块 SDK 主体 |
| `tests/crosslang/` | 跨语言一致性测试 |

禁止改动面：

| 禁止 | 原因 |
|---|---|
| 在 SDK 中重写 crypto / storage / network 核心能力 | 违反 P4 / P7 |
| Node.js SDK 依赖 `@openfsn/ofsl-runtime` | Node 走 Native N-API |
| PHP SDK 加载 `.wasm` | PHP 走 Native FFI |
| TS SDK 直接调用 wasm `_malloc/_free` | 必须通过 runtime `MemoryArena` |
| 跨 wasm 实例传递 handle 数字地址 | 违反 H3 / P9 |
| SDK 改变 IDL 方法名或错误语义 | 破坏跨语言一致性 |
| SDK 事后追加权限检查语义 | 权限必须在 DSL / IDL 前置 |

### step4Contract [步骤四：更新 template contract]
> 要求：保持模板依赖字段登记与实现一致。

操作：更新对应 template contract，使模板依赖字段登记与改动一致。预期结果是 contract check 可证明模板字段来源可审计。

### step5Gate [步骤五：运行 Generator / template gate]
> 要求：用当前仓库真实 gate 验证改动。

操作：运行 Generator / template gate（见验证命令节）。预期结果是 template contract 与 executable contracts smoke test 通过。

### step6Consistency [步骤六：运行跨语言一致性测试或记录缺口]
> 要求：覆盖 tier-1 一致性或显式记录当前缺口。

操作：运行跨语言一致性测试，覆盖 C++ SDK Native、TS WASM 与 Node N-API；未覆盖部分记录为当前缺口。预期结果是各语言路径行为一致，或缺口被显式标注、未被宣称完成。

## examples [示例]
> 要求：提供可验证示例。代码、命令或配置类指导应给出完整可运行示例；流程、协作或概念类指导应给出可执行场景示例。每个示例标注输入、操作和预期输出。

以下示例标注输入、操作与预期输出，用于校验各步骤判定。

### exampleHostPath [示例一：宿主路径分流判定]
> 要求：给出不同宿主下 WASM / Native 路径的判定场景。

- 输入：同一模块需在浏览器与 Node.js 两个宿主下使用。
- 操作：判断各宿主应走的 SDK 路径。
- 预期输出：浏览器走 WASM 路径并经 `@openfsn/ofsl-runtime` 加载；Node.js 走 Native N-API 路径，包名带 `-node`，且不依赖 runtime / WASM。若 Node SDK 引入 runtime 依赖或 PHP SDK 加载 `.wasm` 则判定为错误。

### exampleErrorObject [示例二：错误对象四字段一致性判定]
> 要求：给出 `OFSLError` 跨语言一致的判定场景。

- 输入：模块 `modules.json` 已启用 SDK target 各自抛出的 `OFSLError`。
- 操作：检查错误对象字段。
- 预期输出：所有已启用 SDK target（当前 `crypto` 为 TS / C++ / Node / PHP / Java / Python）的 `OFSLError` 均包含 `module` / `code` / `name` / `message`。任一路径缺字段或改写错误语义则判定为破坏跨语言一致性。

### exampleTwoStageBuffer [示例三：两阶段 buffer 调用判定]
> 要求：给出 `BUFFER_TOO_SMALL` 重试协议的判定场景。

- 输入：一次复合返回值调用，首轮 buffer 容量不足。
- 操作：按两阶段调用协议处理 `BUFFER_TOO_SMALL`。
- 预期输出：按协议重试至多一次，覆盖 Probe / 容量不足 / 正常调用三种路径且行为一致；TS SDK 通过 runtime `MemoryArena` 管理内存，不直接调用 wasm `_malloc/_free`。

### exampleCrossModule [示例四：跨模块组合判定]
> 要求：给出 multi-wasm 跨模块只传值的判定场景。

- 输入：浏览器路径下两个独立 `.wasm` 模块需要组合调用。
- 操作：判断跨模块传递的数据形态。
- 预期输出：跨模块只传 bytes / JSON 值，不跨 wasm 实例传递 handle 数字地址；resource wrapper 在 destroy 后置 invalid。若跨实例传句柄地址则判定违反 H3 / P9。

## safetyConstraints [安全约束]
> 要求：列出执行本教程时的禁止事项与安全注意点。每行写明禁止动作或风险点及对应的安全做法；明确不得在文档或示例中写入真实密钥、令牌、口令等敏感凭据。

- 禁止在 SDK 中重写核心能力：在 SDK 重写 crypto / storage / network 会违反 P4 / P7 并制造第二实现；安全做法是 SDK 只包装 C API / WASM，核心能力留在 C++ Core。
- 禁止宿主路径错配：任一 Native SDK target 依赖 `@openfsn/ofsl-runtime` 或加载 `.wasm` 会破坏 Native 路径；安全做法是 Node / C++ / PHP / Java / Python 等 Native target 走 Native，仅浏览器 TS SDK 走 WASM runtime。
- 禁止 SDK 直接管理 wasm 内存：TS SDK 直接调用 wasm `_malloc/_free` 会绕过内存协议；安全做法是统一通过 runtime `MemoryArena`，不向调用方暴露 `_malloc/_free`。
- 禁止跨 wasm 实例传句柄：跨实例传递 handle 数字地址会违反 H3 / P9；安全做法是 multi-wasm 下跨模块只传 bytes / JSON 值。
- 禁止 SDK 改写 IDL 语义：改变 IDL 方法名或错误语义会破坏跨语言一致性；安全做法是方法名、错误语义、ownership、optional、resource 生命周期与权限保持与 IDL 一致。
- 禁止 SDK 事后追加权限：在 SDK 补权限检查会下放权限语义；安全做法是权限必须在 DSL / IDL 前置声明。
- 禁止在 SDK、runtime、示例或文档中写入真实密钥、令牌、口令等敏感凭据；示例只用占位值。

## validationCommands [验证命令]
> 要求：仅以描述性文本记录读者应自行执行哪些验证命令及预期结果。本节为纯说明，引擎不执行、不解析、不联网，不得演化为可执行槽位。每行写明验证目的与对应命令文本。

当前仓库真实 gate（命令文本仅供读者自行执行）：

- 校验 Generator template contract：执行 `npm run check:generator-template-contracts`，预期模板 header、`READS_FIELDS` 与 map 一致。
- 聚合 executable contracts smoke test：执行 `npm run test:executable-contracts`，预期 schema / registry / template contract 聚合通过。
- 本地 CI 聚合入口：执行 `npm run ci`，预期当前可执行本地 gate 全部通过。

目标态 / 发布门禁（落地前不得作为完成证据）：

- 跨语言一致性 tier-1：目标为 C++ SDK Native + TS WASM + Node N-API 同向量；PHP 为 tier-2，交付 PHP 时纳入同一矩阵。
- WASM 加载与内存安全：目标为浏览器主流版本 + multi-wasm 用例。

SDK / Runtime 变更完成定义（逐项自检）：

- SDK 表面来自同一 IDL：判定生成路径和 template contract 可追溯。
- 宿主路径正确：判定 Browser=WASM，Node / C++ / PHP / Java / Python 等 Native target=Native。
- 内存协议合规：判定不直接暴露 `_malloc/_free` 给 SDK 调用方。
- 错误语义一致：判定四字段错误对象跨语言一致。
- tier-1 一致性可验证：判定 C++ / TS WASM / Node 同向量测试通过。

当前已知缺口（完成前禁止宣称对应能力闭环）：

- 当前本地 gate 不等价于完整跨语言矩阵：禁止宣称 SDK release 门禁完整。
- PHP 为 tier-2：未交付 PHP 时不得把 PHP 一致性写入 tier-1 完成项。

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

本指南的关键决策依据与上游 SSOT：

| 决策 | 论证 | 拒绝的替代方案 |
|---|---|---|
| SDK 是 Generator 产出的包装层，不是能力层 | 单一核心实现可消除多语言重写漂移 | 在各语言 SDK 中重写 crypto / storage / network |
| 宿主路径严格分流 | 浏览器与 Native 内存 / 加载模型不同，混用会破坏安全边界 | 让任一 Native SDK target 依赖 runtime 或加载 `.wasm` |
| 内存统一经 runtime `MemoryArena` | 集中管理 wasm 内存避免裸 `_malloc/_free` 泄漏 | 让 SDK 调用方直接操作 wasm 内存 |
| 错误对象四字段跨语言一致 | 同一错误可在模块已启用 SDK target 间字节级比较 | 各语言自定义错误结构 |
| 权限在 DSL / IDL 前置声明 | Zero Trust 不能依赖 SDK 事后补权限 | 在 SDK 追加权限检查语义 |

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

本指南依赖的外部规范概念为 WASM 线性内存模型、Node.js N-API 与 PHP FFI 调用约定；具体规则一律以下方仓库内权威 SSOT 为准，不引入外部链接。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

上游 SSOT 文档：

- `docs/architecture/OFSL-Architecture.md`：宿主路径映射与主链路位置。
- `docs/architecture/OFSL-Core.md`：multi-wasm、SDK 分流、Generator 产出与权限。
- `docs/architecture/SPEC-SDK.md`：SDK / WASM / Node / PHP / Java / Python 规则。
- `docs/architecture/spec-compiler/sdk-target-registry.md`：SDK Target Registry。
- `docs/architecture/SPEC-Runtime-PAL.md`：Runtime / PAL / `ofsn_context_t`。
- `docs/architecture/SPEC-CAPI.md`：C API buffer、错误与 runtime 共享头。
- `docs/architecture/META-Acceptance.md`：跨语言一致性与 tier 矩阵。

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active 状态，适用于 OFSL v1 主线的 SDK / Runtime 开发活动。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是把文档对齐 `GuideV1` 当前模板结构（补 `parent` 节、`overview` 四子节、`currentStatus` 三子节），并同步 Generator 产物路径 `generated/` → `dist/`，正文语义保持迁移前含义，仅按指导结构重新归槽，未新增 H1-H5 / P1-P15、未替代任何架构 SSOT。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成模板结构对齐与产物路径迁移；最近验证日期为 2026-06-21。后续若仓库落地完整跨语言矩阵或 WASM 内存安全门禁，应同步更新对应步骤与已知缺口。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.5 | 2026-07-15 | 对齐 RFC-0008：SDK module manifest 可组合多契约单元，multi-wasm 与 resource 隔离粒度为契约单元。
- 1.4 | 2026-06-27 | 指针 Java-SDK-Development / Python-SDK-Development 独立专册；scopeBoundary 明确专册分工。
- 1.3 | 2026-06-26 | 范围扩展 Java/Python 注册表路径；前置阅读增 sdk-target-registry 与开发指南指针；四路对齐表述改为「模块已启用路径」。
- 1.2 | 2026-06-21 | 对齐 `GuideV1` 当前模板：新增 `parent` 节，`overview` 补 `purpose` / `background` / `targetAudience` / `scopeBoundary` 四子节（原 `learningGoals` 内容并入 `targetAudience`），`currentStatus` 补 `stage` / `currentGoal` / `progressSummary` 三子节，`references` 补 `externalReferences` / `authoritativeSources` 子节并对齐 `steps` / `references` guidance；Generator 产物路径引用 `generated/` → `dist/`；正文语义保持不变。
- 1.1 | 2026-06-04 | 从 `UniversalV1` 外壳升级为 `GuideV1` 强模板，正文按概述 / 前提 / 步骤 / 示例 / 安全约束 / 验证命令 / 参考归槽，保持语义保真。
- 1.0 | 2026-06-03 | 迁移为 AIAudit `UniversalV1` 可审计文档外壳，保留原正文语义。
