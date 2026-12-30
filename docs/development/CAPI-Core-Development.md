---
id: ofsl-development-capi-core-development
type: doc.guide
protocol: aiep@1.0
template: GuideV1
status: active
module: docs
version: "1.2"
datetime: "2026-06-21T10:00:00+08:00"
---
# title [C API / C++ Core 开发指南]
> 要求：用一句话概括本指导文档教什么、给谁看。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本指南教 OFSL 维护者与协作代理如何开发与验证 C API 稳定边界与 C++ Core 实现，保护 ABI、内存所有权、错误模型与 Native / WASM 同源实现。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级受管文档 |
| `overview` | 本指南的目的、背景、目标读者与范围边界 |
| `prerequisites` | 操作前必须具备的前置阅读、范围与非目标 |
| `steps` | 按开发顺序的 C API / Core 开发步骤：契约确认、header 来源、Core 实现、异常转换、测试、gate |
| `examples` | C API 返回约定、buffer 协议、resource 生命周期与 Core 边界的可验证场景示例 |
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

本指南教 OFSL 维护者与协作代理如何开发与验证 C API 稳定边界与 C++ Core 实现，保护 ABI、内存所有权、错误模型与 Native / WASM 同源实现。核心要约束的问题是：C API 必须是 **从 IDL 发射的稳定 ABI 边界**，C++ Core 必须是 **唯一手写算法层**；最优开发路径是先确认契约从 DSL / IDL 合法产生、header 来自 Generator，再在 Core 实现算法并在边界转换异常，最后用 ABI / 单元 / 安全 gate 守住红线。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

C API 是 OFSL 唯一稳定二进制边界，C++ Core 是真实算法与资源管理的唯一长期手写层。开发必须保护 ABI、内存所有权、错误模型和 Native / WASM 同源实现。本指南的开发目标基线如下表：

| 目标 | 开发要求 |
|---|---|
| ABI 稳定 | `ofsn_*` 符号 only-add，破坏性变更走 major + shim |
| 内存可控 | 跨边界只用 `ofsn_alloc` / `ofsn_free` |
| Core 唯一 | 核心能力只在 `cpp/core/<module>/` 实现一次 |
| 异常隔离 | C++ 异常不得穿越 C API |
| 双轨同源 | Native 与 WASM 使用同一份 C++ Core |

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 维护者、C API / C++ Core 开发者、Runtime / PAL 维护者、AI 协作代理和审查者。读者应已了解 `JSON IDL -> Generator -> C API -> C++ Core` 主链路概念，并能在需要字段级或 ABI 级判断时回到 `SPEC-CAPI.md` / `OFSL-Core.md`。读完后读者应能判断一项 C API / Core 变更是否合法、从哪个入口发起、需要哪些 gate 与验收证据；具体而言应能：判断 C API header 必须来自 Generator、契约从 DSL / IDL 合法产生；在 `cpp/core/<module>/` 实现唯一算法与资源管理，不写业务编排；在 C API 边界把 C++ 异常转换为 `ofsn_status_t`，不让异常穿越；用 `ofsn_alloc` / `ofsn_free` 管理跨边界 buffer 并落实两阶段协议；用本仓库真实 gate 完成验收，并把 sanitizer / coverage 发布门禁标为缺口。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本指南是开发实施与审查指南；不是架构 SSOT，不替代 `SPEC-CAPI.md`、`SPEC-Repo.md` 或 `OFSL-Core.md` 的语义判断。适用范围是 `cpp/c_api/`、`cpp/core/`、`cpp/runtime/`、`cpp/pal/` 与 C API / ABI / C++ Core 实现相关开发；不覆盖产品业务编排与 SDK 跨语言矩阵判断，需要字段级或 ABI 级判断时回到对应 SSOT。

## prerequisites [前提条件]
> 要求：列出操作前必须具备的环境、工具、权限和知识。每项应可独立检查。

开始 C API / C++ Core 开发前必须具备以下前置条件，每项可独立核查：

- **契约来源认知**：明确契约从 `.ofsl.ts -> IR -> IDL -> Generator` 合法产生；C API header 来自 Generator，不手写。
- **手写边界认知**：明确 C++ Core 是唯一手写算法层；C API header 不由人工编辑。
- **前置阅读到位**：完成下表 SSOT 与前置阅读，需要字段级或 ABI 级判断时回到对应文档。
- **范围边界清晰**：明确本指南覆盖范围与非目标，避免在 Core 写业务编排或平台分支。

SSOT 与前置阅读：

| 文档 | 用途 |
|---|---|
| `OFSL-Architecture.md` | H4 / H5、C API 与 Core 在主链路中的位置 |
| `OFSL-Core.md` C3 / C4 / C7 / C8 | 内存、错误、C API、Generator 产出 |
| `SPEC-CAPI.md` | C API 签名、runtime header、错误、buffer 协议 |
| `SPEC-Repo.md` | 目录、命名、C++ Core 红线 |
| `SPEC-SDK.md` | Native / WASM 双轨对 SDK 的影响 |
| `META-Acceptance.md` | sanitizer、coverage、跨语言一致性门禁 |

本指南覆盖的范围与对应非目标（操作前需先确认不期望从本文获得这些内容）：

| 范围 | 非目标 |
|---|---|
| C API 头与胶水规则 | 不在 C 头暴露 C++ 类型 |
| C++ Core 算法与资源管理 | 不写产品业务编排 |
| runtime 共享头与 PAL 边界 | 不把平台差异散落进 Core |
| C API ABI 测试 | 不替代 SDK 跨语言矩阵 |

## steps [操作步骤]
> 要求：按执行顺序列出步骤。每步包含操作说明和预期结果。复杂步骤用子节拆分。 可选用 GFM 复选框 `- [ ]` 标注可执行项；流程定义不强制。

按开发顺序执行以下步骤。每步给出操作动作与预期结果。

### step1Contract [步骤一：确认契约已从 DSL / IDL 合法产生]
> 要求：先确认契约来源合法，确保 C API 是 IDL 投影。

操作：确认契约已从 DSL / IDL 合法产生，并沿下表主链路定位落点。预期结果是契约可追溯，C API 是 IDL 的发射结果而非手写。

```text
JSON IDL
  -> Generator
  -> cpp/c_api/ofsn_<module>.h
  -> dist/cpp/<module>/<module>_c_api.cpp
  -> cpp/core/<module>/
  -> Native library + WASM build
  -> SDK / tests
```

### step2Header [步骤二：确认 C API header 来自 Generator]
> 要求：header 必须由 Generator 产出，不手写。

操作：确认 `cpp/c_api/ofsn_<module>.h` 来自 Generator 合法产出，并能通过 diff 证明。预期结果是 header 无手写漂移。

### step3Core [步骤三：在 cpp/core 实现算法或资源管理]
> 要求：在允许改动面内实现唯一 Core，避开禁止改动面。

操作：在下列允许改动面内于 `cpp/core/<module>/` 实现算法或资源管理，并遵守禁止改动面。预期结果是核心能力实现一次、无业务编排、无平台分支。

允许改动面：

| 路径 | 条件 |
|---|---|
| `cpp/core/<module>/` | 模块核心算法与资源管理任务 |
| `cpp/runtime/` | Runtime 公共面任务；新增公共面通常触发 RFC |
| `cpp/pal/` | 平台差异隔离任务 |
| `cpp/c_api/ofsn_<module>.h` | 仅 Generator 合法产出并通过 diff 证明 |
| `tests/unit/cpp/` | Core 单元测试 |
| `tests/integration/` | C API ABI / Native 测试 |

禁止改动面：

| 禁止 | 原因 |
|---|---|
| 在 C 公开头使用 STL 类型 | C API 是稳定 C ABI |
| 向 C 层抛 C++ 异常 | 跨 C ABI 异常是未定义行为 |
| 用 host `malloc/free` 释放 C API buffer | 必须使用 `ofsn_alloc` / `ofsn_free` |
| 在 C++ Core 写业务编排 | 违反 P11 |
| 在 Core 持有全局可变状态 | 破坏资源隔离和并发语义 |
| 在 Core 直接写平台 `#ifdef` | 平台差异必须进入 PAL |
| 为 Native / WASM 写两套 Core | 违反 H5 |

### step4Exception [步骤四：在 C API 边界转换异常]
> 要求：把 C++ 异常转换为 `ofsn_status_t`，隔离异常。

操作：在 C API 边界把 C++ 异常捕获并转换为 `ofsn_status_t`。预期结果是 C++ 异常不穿越 C ABI，错误以状态码返回。

### step5Tests [步骤五：补 Core 单元测试和 C API ABI 测试]
> 要求：覆盖 Core 算法与 C API ABI 行为。

操作：补充 `tests/unit/cpp/` Core 单元测试和 `tests/integration/` C API ABI 测试。预期结果是核心能力与 ABI 协议具备可重复测试。

### step6Gate [步骤六：跑 Native / WASM / 一致性相关 gate]
> 要求：用当前仓库真实 gate 验证并记录目标态缺口。

操作：运行 Native / WASM / 跨语言一致性相关 gate（见验证命令节）；sanitizer / coverage / shadow diff 未落地的记录为缺口。预期结果是当前 gate 通过，目标态缺口被显式标注、未被宣称完成。

## examples [示例]
> 要求：提供可验证示例。代码、命令或配置类指导应给出完整可运行示例；流程、协作或概念类指导应给出可执行场景示例。每个示例标注输入、操作和预期输出。

以下示例标注输入、操作与预期输出，用于校验各步骤判定。

### exampleReturnConvention [示例一：C API 返回约定判定]
> 要求：给出 C API 函数返回与 ABI 约束的判定场景。

- 输入：一个 C API 函数及其返回值与 string 输出。
- 操作：检查函数返回类型与边界约束。
- 预期输出：函数返回 `ofsn_status_t`；C 公开头不使用 STL 类型；string 返回不依赖 NUL 终止而用显式 `uint64_t` 长度。若头中出现 STL 类型或异常穿越 C ABI 则判定为 ABI 红线。

### exampleBufferProtocol [示例二：两阶段 buffer 协议判定]
> 要求：给出 buffer 协议与内存配对的判定场景。

- 输入：一次复合返回值调用，需要分配跨边界 buffer。
- 操作：按两阶段调用协议与内存约定处理。
- 预期输出：覆盖 Probe / too small / success 三种路径；buffer 用显式 `uint64_t` 长度；跨边界只用 `ofsn_alloc` / `ofsn_free` 配对，不用 host `malloc/free`。若用 host `malloc/free` 释放 C API buffer 则判定为内存协议违规。

### exampleResourceLifecycle [示例三：resource 生命周期判定]
> 要求：给出 resource create / destroy 幂等的判定场景。

- 输入：一个需要生命周期的句柄对象及其重复 destroy 调用。
- 操作：检查 create / destroy 语义。
- 预期输出：resource 具备 create / destroy 生命周期；destroy 幂等且不 double free。若重复 destroy 触发 double free 则判定为生命周期错误。

### exampleCoreBoundary [示例四：Core 边界判定]
> 要求：给出 C++ Core 不写业务编排与平台分支的判定场景。

- 输入：Core 中需要处理平台差异与业务编排的代码片段。
- 操作：判断这些逻辑应落在哪一层。
- 预期输出：Core 没有业务编排，平台差异进入 PAL 而非 Core 的 `#ifdef`；Native 与 WASM 共用同一份 Core。若 Core 写业务编排或平台 `#ifdef` 则判定违反 P11 / H5。

## safetyConstraints [安全约束]
> 要求：列出执行本教程时的禁止事项与安全注意点。每行写明禁止动作或风险点及对应的安全做法；明确不得在文档或示例中写入真实密钥、令牌、口令等敏感凭据。

- 禁止在 C 公开头使用 STL 类型：C 头出现 STL 会破坏稳定 C ABI；安全做法是 C API 只用 C ABI 兼容类型。
- 禁止 C++ 异常穿越 C ABI：向 C 层抛异常是未定义行为；安全做法是在 C API 边界捕获并转换为 `ofsn_status_t`。
- 禁止混用内存分配器：用 host `malloc/free` 释放 C API buffer 会破坏所有权；安全做法是跨边界只用 `ofsn_alloc` / `ofsn_free` 配对。
- 禁止在 Core 写业务编排：在 Core 写编排会违反 P11；安全做法是 Core 只做算法与资源管理。
- 禁止 Core 持有全局可变状态：全局可变状态破坏资源隔离与并发语义；安全做法是状态进入 resource 句柄或显式上下文。
- 禁止在 Core 写平台 `#ifdef`：平台分支散落进 Core 会破坏可移植性；安全做法是平台差异统一进入 PAL。
- 禁止为 Native / WASM 写两套 Core：双实现会违反 H5 并制造漂移；安全做法是 Native 与 WASM 共用同一份 C++ Core。
- 禁止在 Core、C API、示例或文档中写入真实密钥、令牌、口令等敏感凭据；示例只用占位值。

## validationCommands [验证命令]
> 要求：仅以描述性文本记录读者应自行执行哪些验证命令及预期结果。本节为纯说明，引擎不执行、不解析、不联网，不得演化为可执行槽位。每行写明验证目的与对应命令文本。

当前仓库真实 gate（命令文本仅供读者自行执行）：

- 本地 executable contracts 聚合入口：执行 `npm run ci`，预期当前可执行本地 gate 全部通过。

目标态 / 发布门禁（落地前不得作为完成证据）：

- C API shadow diff：目标为 Generator check + normalized diff。
- C++ Core 单元测试：目标命令 `ctest --output-on-failure`。
- sanitizer：目标为 ASAN + UBSAN 零报告。
- static analysis：目标为 `clang-tidy` 零 warning / error。
- coverage：目标为 C++ Core 行覆盖和分支覆盖满足 `META-Acceptance.md`。

C API / Core 变更完成定义（逐项自检）：

- 契约来源合法：判定 `.ofsl.ts -> IR -> IDL -> Generator` 可追溯。
- C API 无 ABI 红线：判定无 STL、无 `size_t` 边界、无异常穿越。
- Core 是唯一实现：判定 SDK / Runtime 未重写核心能力。
- 内存协议可验证：判定 `ofsn_alloc` / `ofsn_free` 配对有测试。
- 发布前安全 gate 覆盖：判定 sanitizer、static analysis、coverage 有报告。

当前已知缺口（完成前禁止宣称对应能力闭环）：

- 当前本地 gate 不等价于 C++ sanitizer / coverage 发布矩阵：禁止宣称 release 级 C++ 安全门禁已完成。
- C API shadow diff 若未落地：禁止宣称 C API header 漂移已被自动保护。

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

本指南的关键决策依据与上游 SSOT：

| 决策 | 论证 | 拒绝的替代方案 |
|---|---|---|
| C API 是唯一稳定二进制边界 | 单一 C ABI 便于跨语言 / 跨平台稳定消费 | 在 C 头暴露 STL 或让异常穿越 C ABI |
| C++ Core 是唯一手写算法层 | 单一实现避免多语言 / 双轨重写漂移 | 为 Native / WASM 写两套 Core |
| 跨边界统一内存分配器 | `ofsn_alloc` / `ofsn_free` 配对可被测试保护 | 用 host `malloc/free` 释放 C API buffer |
| 平台差异进入 PAL | 隔离平台分支保证 Core 可移植 | 在 Core 直接写平台 `#ifdef` |
| 安全 gate 进入发布门禁 | sanitizer / coverage 才能证明 C++ 安全性 | 用本地 smoke test 宣称发布级安全 |

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

本指南依赖的外部规范概念为 C / C++ 标准与平台 CSPRNG（`BCryptGenRandom` / `getrandom` / `arc4random`）；具体规则一律以下方仓库内权威 SSOT 为准，不引入外部链接。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

上游 SSOT 文档：

- `docs/architecture/OFSL-Architecture.md`：H4 / H5 与 C API、Core 的主链路位置。
- `docs/architecture/OFSL-Core.md`：内存、错误、C API 与 Generator 产出（C3 / C4 / C7 / C8）。
- `docs/architecture/SPEC-CAPI.md`：C API 签名、runtime header、错误与 buffer 协议。
- `docs/architecture/SPEC-Repo.md`：目录、命名与 C++ Core 红线。
- `docs/architecture/SPEC-SDK.md`：Native / WASM 双轨对 SDK 的影响。
- `docs/architecture/META-Acceptance.md`：sanitizer、coverage 与跨语言一致性门禁。

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active 状态，适用于 OFSL v1 主线的 C API / C++ Core 开发活动。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是把文档对齐 `GuideV1` 当前模板结构（补 `parent` 节、`overview` 四子节、`currentStatus` 三子节），并同步 Generator 产物路径 `generated/` → `dist/`，正文语义保持迁移前含义，仅按指导结构重新归槽，未新增 H1-H5 / P1-P15、未替代任何架构 SSOT。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成模板结构对齐与产物路径迁移；最近验证日期为 2026-06-21。后续若仓库落地 C API shadow diff、C++ 单元测试、sanitizer / static analysis / coverage 发布门禁，应同步更新对应步骤与已知缺口。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.2 | 2026-06-21 | 对齐 `GuideV1` 当前模板：新增 `parent` 节，`overview` 补 `purpose` / `background` / `targetAudience` / `scopeBoundary` 四子节（原 `learningGoals` 内容并入 `targetAudience`），`currentStatus` 补 `stage` / `currentGoal` / `progressSummary` 三子节；Generator 产物路径引用 `generated/` → `dist/`；正文语义保持不变。
- 1.1 | 2026-06-04 | 从 `UniversalV1` 外壳升级为 `GuideV1` 强模板，正文按概述 / 前提 / 步骤 / 示例 / 安全约束 / 验证命令 / 参考归槽，保持语义保真。
- 1.0 | 2026-06-03 | 迁移为 AIAudit `UniversalV1` 可审计文档外壳，保留原正文语义。
