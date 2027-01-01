---
id: ofsl-architecture-ofsl-architecture
type: doc.architecture
protocol: aiep@1.0
template: ArchitectureV1
status: active
module: docs
version: "1.27"
datetime: "2026-12-26T19:45:00+08:00"
---

# title [OFSL（OpenFSN Standard Library）项目架构]
> 要求：用一句话概括本文档描述的架构对象。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本文是 OFSL 工程架构决策唯一真源（SSOT），描述跨语言标准库的项目主链路、模块划分、分层职责、核心原则与全局约束这一整套架构对象。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档（本文为根文档） |
| `versionNaming` | 架构文档版本规约、SSOT 地位、适用范围与一句话命名策略 |
| `overview` | OFSL 架构的目标、范围、非目标、本质总结与目标读者阅读路径 |
| `componentMap` | 业务模块 / 共享设施划分与各层级（DSL→IR→IDL→Generator→C API→C++ Core→SDK）的职责与边界 |
| `dataFlow` | 自上而下的主链路顺序、五条硬约束、宿主选路映射与契约变更数据流 |
| `trustBoundary` | multi-wasm 隔离、Zero Trust、ABI 稳定、Fail-Fast 与跨模块调用禁止的安全假设 |
| `dependencies` | 文档地图、大型 SPEC 二级导航、关键词索引与模块依赖原则 |
| `extensionPoints` | 15 条核心原则、治理与变更流程、RFC 触发条件与架构违规处理 |
| `references` | 任务路由表与 AI 行为约束 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[AGENTS.md](../../AGENTS.md)

## versionNaming [版本与命名]
> 要求：说明本架构文档遵循的版本规约与命名约定。包括版本号格式、命名空间、术语缩写表。

**版本**：V1.0 语义基线；本文档元数据版本当前为 `1.23`，独立递增。

**地位**：本文件为 OFSL 工程架构决策唯一真源（SSOT）。

**适用范围**：OpenFSN 跨语言标准库及其首阶段主线模块。

**命名策略**：SDK 公开类 / 类型使用 PascalCase、缩写段全大写；命名空间与包路径承载归属。C 标识符使用 `ofsn_` + snake_case，完整规则见 OFSL-Core §C7 / SPEC-Repo §10。

**首发 C ABI**：release semver 为 `1.0.0`，唯一稳定 ABI 是 canonical v1 C API；发布后只允许兼容增量。IDL / IR Schema `2.0.0` 是独立格式版本，不代表 C API v2 或第二套 ABI / SDK。

**符号与归属**：普通符号为 `ofsn_<subject>_<verb>`；显式登记的一次性函数可用 `ofsn_<subject>`，当前 SHA-256 符号为 `ofsn_sha256`。归属由 DSL→IR/IDL 的 `publicOwner` / `publicSubject` / `publicVerb` 及 contract unit、生成头和产物映射确定。active composition 必须 exact-set 校验符号唯一性，collision 必须 fail-fast。

旧 `ofsn_<contract-unit>_<action>` 仅是未发布候选 / 历史迁移输入，不是 active 或 frozen ABI；不得保留 alias、fallback、forwarder、shim 或第二套 C API。
## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文是架构 SSOT，固定主链路、模块职责、边界、原则与文档路由。

**架构本质**：OFSL 的本质不是「无代码」，而是：

- **用受限 TS 书写契约 + IR 内部中间层 + JSON IDL 对外制品统一多语言接口，消除搬运工式重复开发**；
- **用 C API 固定二进制边界，支撑 Native 与 multi-wasm 双轨并行交付**；
- **用 Generator 与质量门禁保证可重复、可审计、可演进；active `ts` / `cpp_sdk` + C ABI / Native / WASM 交付面 + C++ Core 唯一手填层**；
- **用 C++ Core 承载真实能力，各语言 SDK 是 Generator 产出的薄包装层**。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSL 是 OpenFSN 跨语言标准库。本文固定架构唯一真源，`OFSL-Core.md` 与各 `SPEC-*` / `META-*` 展开语义和字段细节，禁止另建架构真源。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 维护者、模块开发者、AI 协作代理和审查者。读者应从本文获得主链路、硬约束、模块边界、文档路由和正式验收判断依据；纯命令型测试按 `AGENTS.md` 的最小读取策略执行。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

**本文档承载什么**：项目 mental model——架构、原则、边界、文档导航。

**本文档不承载什么**：数据结构字段、函数签名、字段级规则、代码示例、实现细节（按 `dependencies` 文档地图去对应文档）。

本文不替代 `OFSL-Core.md` 或相关 `SPEC-*` / `META-*` 的语义判断；需要字段级或架构级细节时，回到原正文引用的架构 SSOT 与任务相关 SPEC。

## componentMap [组件地图]
> 要求：列出架构内所有组件，给出每个组件的职责、输入、输出、依赖关系。可用列表或表格组织。复杂组件可用 ### subId [本地化标题] 拆子节。

本节按"业务模块 / 共享设施 / 层级分工 / 名词术语 / 层次边界"六个子节列出 OFSL 架构内的全部组件与边界，详见下列子节。

### businessModules [业务模块（首阶段白名单）]

| 模块 | 定位 | 阶段 | 备注 |
|------|------|------|------|
| `crypto` | 必做模板模块 | v1 | 真实原语 + matrix 闭环；C++ Core 保持单一后端并同源编译 Native + WASM，具体后端以当前 accepted crypto RFC 与 live checkout 为准；构建证据按执行卡验收，不等同 release 完整 |
| `storage` | 持久化能力 | v2 | 首阶段主线 |
| `network` family | 网络能力家族 | v2 | RFC-0008：core / HTTP / WebSocket / server 独立 SDK；server 使用显式 `local|gateway|auto` placement，Standard Web 仅对 `local` unsupported |
| `id` family | 确定性 ID 能力家族 | v2 | RFC-0023 已 accepted；首单元为 `id_snowflake`，使用显式时间的 Snowflake64 与 `requires=[]`；profile 不加入默认 `activeProfiles`，G1–G5 证据仍 pending |
| `platform` | 平台能力（运行环境暴露） | v2 | 首阶段主线 |
| `logger` | 日志写入原语（`ofsn_log`） | v2 | RFC-0004 采纳；Commons 门面 + OFSL Core |
| `language` | locale 查找与占位符替换 | v2 | RFC-0004 采纳；Commons 门面 + OFSL Core |
| `filesystem` | 资源模型参考 | accepted（原始路线图 v3） | RFC-0012 已 accepted；当前 checkout 已实现并进入 Windows x64 candidate profile；不等同 OFSTD V1.0.0 正式 release |

引用：ORM 等业务框架仍**不在白名单**；`database`（RFC-0030/0036）、零新库独立模块 `cache`（`@openfsn/ofsl-cache`）与 `observability`（`@openfsn/ofsl-observability`，禁入 `ofstd/debug`）已由 `RFC-0063` 等 accepted RFC 纳入白名单；新增主线外模块仍须经 RFC（见 `extensionPoints`）。

说明：`filesystem` 的原始路线图曾标为 v3，但当前治理状态以 RFC-0012 为准。当前 checkout 已有其 DSL / Core / C API、Native / WASM、TS / C++ SDK 与本机候选物化证据；这不表示 OFSTD V1.0.0 正式发布，正式 release 仍由 Plan0033 决定。

`id` family 的 `family` / `composition` 只表示逻辑组织，不等同 PAL Provider；是否需要 Provider MUST 由 `modules.json` 与 build provider 声明显式决定，不能按 family 名称推断或伪造 Provider。`id_snowflake` 的接口、41/5/5/12 位布局、错误语义和 typed scalar/struct/resource sequence matrix 要求以 RFC-0023 与执行计划为准。

### sharedFacilities [共享设施（不算业务模块，所有 `.wasm` 静态链入）]

| 设施 | 提供能力 | 头文件 |
|------|---------|--------|
| `ofsn_status` | 全局状态码与 `OFSN_OK` / `OFSN_ERR_*` + `ofsn_status_message` / `ofsn_status_name` | `cpp/runtime/ofsn_status.h` |
| `ofsn_alloc`（v1）/ allocator quartet（v2.0） | v1 旧入口；v2.0 quartet，独立 major，pending | `cpp/runtime/ofsn_alloc.h`（v1） |
| `ofsn_log` | 日志注入 sink（无默认输出） | `cpp/runtime/ofsn_log.h` |
| `ofsn_random` | CSPRNG 抽象（PAL 提供） | `cpp/runtime/ofsn_random.h` |
| `ofsn_abi_version` | ABI 兼容版本宏 + 检查函数 | `cpp/runtime/ofsn_abi_version.h` |
| `ofsn_context` | Zero Trust 运行时权限载体（`ofsn_context_t`）| `cpp/runtime/ofsn_context.h` |
| `@openfsn/ofsl-runtime` | WASM 路径专用 JS 运行时（仅浏览器 / 同构 SDK 使用） | npm 包 |

v1 `ofsn_alloc`/`ofsn_free` 与 v2.0 allocator quartet、status/random、ABI/capability 查询组成受控 Foundation leaf，只依赖 libc/PAL，不依赖 `ofsn_context_t` 或业务模块。v2.0 不保留旧 alias/fallback；`ofsn_runtime.h` 是兼容聚合头。模块错误名/消息必须从 errors registry 机械生成，禁止手写业务 include 表。

### layerResponsibility [层级分工表]

| 层级 | 书写语言 | 职责 | 禁止 |
|------|---------|------|------|
| 契约书写面 | 受限 TS（`.ofsl.ts`） | 描述「做什么」：service、struct、enum、resource | 写实现细节；写算法逻辑；写方法体 |
| IR | JSON（编译器产出） | 编译器内部稳定中间层；唯一被 Verify 的层 | 手写 IR 绕过 DSL；Verify 后修改 IR |
| JSON IDL | JSON（编译器产出） | 对外稳定契约制品；Generator 唯一输入 | 手写 IDL；IDL 内嵌实现逻辑；二次 Verify |
| Generator | TypeScript / EJS 模板 | 机器式搬运：IDL → C 头 / C++ 骨架 / SDK 与绑定产物 / WASM 导出 | 解析 DSL；承担语义归一；重写核心算法 |
| C API | C | 跨语言稳定 ABI；`ofsn_*` 前缀 | 泄露 C++ 类型；破坏性变更；抛 C++ 异常出边界 |
| C++ Core | C++ | 算法与资源管理；本架构中**唯一**带"骨架 + 人工填"语义的层 | 写产品业务编排；依赖不可审计的第三方实现 |
| SDK（各语言） | active TS / C++（JS为TS派生面；C为C ABI交付面） | Generator 产出 active SDK；RFC-0029 / Plan0041 已退役 Node/Java/PHP/Python frozen target 与兼容入口 | 重复实现核心能力；恢复已退役 target、alias 或 fallback |
| 业务层（产品） | 任意宿主语言 | 产品业务编排与领域规则 | 绕过 OFSL 直调底层能力 |

### coreGlossary [名词术语（高频）]

高频名词术语（能力家族 / SDK 模块 / 契约单元 / DSL / AST / IR / JSON IDL / Generator / C API / C++ Core / SDK / `@openfsn/ofsl-runtime`）完整对照表见 [`spec-architecture/keyword-index-and-history.md`](spec-architecture/keyword-index-and-history.md#coreglossary-g1-核心名词术语高频)。

### layerBoundary [层次边界与跨层修复禁令]

**层次边界（关键认知）**

- **`DSL → IR → JSON IDL`** 属编译器边界；**`JSON IDL → Generator`** 属生成器边界；**不得**混称「CodeGen」模糊两阶段。
- **书写面描述「做什么」**，C++ Core 描述「怎么做」，Generator 负责「机器式搬运」。
- **单一实现原则**：真实核心能力只实现一次（C++ Core）；高层 SDK 是包装层，不得各自重写。
- **资源模型**：资源句柄、stream、连接等长期状态对象是正式契约概念（须映射到 `lifecycle.create` / `lifecycle.destroy` 语义），不得伪装成普通值类型；`open` / `close` / `dispose` 可作为 DSL 领域方法名出现，但不得作为稳定 C ABI 生命周期别名。
- **资源类型强制判定**：满足以下任一条件时，必须定义为 `resource`：需要显式释放（`close` / `dispose`）、持有外部资源（文件、socket、加密上下文等）、生命周期跨多个函数调用、不可序列化为纯 JSON 值。否则必须定义为 `struct` / `enum` / 普通值类型，**禁止**伪 `resource`。
- **禁止跨层语义修复**：

| 错误来源 | 必须修复位置 | 禁止修复位置 |
|---------|-------------|-------------|
| DSL 设计错误 | DSL 层 | Generator / C++ Core |
| IR 结构错误 | Compiler Pass | Generator |
| IDL 字段问题 | DSL → Compiler | SDK / C API |
| ABI 设计问题 | DSL / IDL | C++ Core |

引用：原则：错误必须在其产生层被消灭，不得向下游转嫁。

## dataFlow [数据流]
> 要求：描述数据/控制在组件之间的流动路径、触发条件、关键变换。用文字、列表或顺序步骤代替图示亦可。

### mainPipeline [主链路顺序]

```text
SDK module manifest（显式 contractUnits 顺序）
  → 受限 TS 契约源（ofsl/dsl/modules/<u>/<u>.ofsl.ts；单元唯一书写面）
  → 静态门禁 → AST → 语义 Pass → IR（ofsl/ir/<m>/<m>.ir.json）
  → Canonicalize → VerifyIRPass（唯一 Verify；Fail-Fast）
  → EmitIDLPass（机器发射 JSON IDL：ofsl/idl/<m>/<m>.json）
  → Generator（仅读 IDL）产出 C 头 / 胶水 / Core 骨架 / 已注册 SDK / WASM exports
  → C++ Core（cpp/core/<m>/；唯一手填层）
      ├ [Native] cmake/clang → libofsl_<m>.so/.dll/.a
      └ [WASM] Emscripten(-fexceptions) → <m>.wasm + JS glue → @openfsn/ofsl-runtime → TypeScript SDK
  → 各语言 SDK → 测试与审计
```

### hardConstraints [五条主链路硬约束]

| # | 硬约束 | 一句话规则 |
|---|--------|----------|
| H1 | 单一书写面 | SDK 模块 MAY 由 manifest 组合多契约单元；每单元一个 `.ofsl.ts`、一个 default abstract service 和一个 IDL |
| H2 | 单次 Verify | Verify 仅在 IR 执行一次（`VerifyIRPass`）；EmitIDLPass 机器发射，IDL 无二轮校验 |
| H3 | `binaryUnit` 物理隔离（RFC-0055） | 以 `binaryUnit` 为 `.wasm`/原生库隔离边界：同 `binaryUnit` 内多契约单元可共享单实例与受控句柄；跨 `binaryUnit` 仅值传递（或 `v2.22` `RFC-0054` 受控流）且禁传句柄 |
| H4 | SDK 路径对齐 | 已启用 SDK target 由 Generator 直出完整产物；扩展 add-only 登记注册表；手填层仅 `cpp/core/` |
| H5 | 双轨并行 | 每契约单元 Native / WASM 保持同一 Core 状态、生命周期、错误与公开语义；Provider 不得形成第二套 Core |

### hostRouting [宿主选路映射]

| 宿主 / 部署目标 | 路径 | SDK 终端形态 |
|---|---|---|
| 浏览器（Web、WebView、受控渲染宿主） | **WASM** | TypeScript SDK + `@openfsn/ofsl-runtime`；平台缺失能力由 OFSL-owned Provider / Gateway 扩展处理 |
| Node.js 宿主进程 | **WASM** | 消费 active TypeScript SDK / JS 派生面及 `@openfsn/ofsl-runtime`；退役的 Node N-API SDK target 不恢复 |
| C++ 直接消费（自研服务端 / 工具） | **Native** | C++ SDK（链接 SDK module native bundle / contract-unit C API） |
| 移动原生（iOS / Android） | **Native** | C++ SDK + 平台原生绑定 |
| PHP / JVM / Python | — | RFC-0029 / Plan0041 已退役对应 OFSL SDK target 与兼容入口；本表不定义这些宿主的 SDK 路径 |

### contractChange [契约变更数据流]

编辑 manifest 登记的 `.ofsl.ts` → DSL Compiler 更新 IR/IDL → Generator 组合 SDK 门面 → PR（Schema、compiler/generator check）→ 核心维护者审批。**禁止**绕过 DSL 手改 IR/JSON 或靠 glob 隐式聚合。

## trustBoundary [信任边界]
> 要求：声明信任边界与安全假设：谁信任谁、哪些输入需校验、哪些操作需鉴权、对抗模型与已知威胁。子节可拆出独立威胁类别（如 antiAiBypass、injectionDefense）。

本节按"全局约束概览 / 跨模块调用禁止 / Fail-Fast"三个子节声明 OFSL 的项目级信任边界与安全假设，详见下列子节。

### globalConstraints [全局约束概览]

**全局约束概览**

引用：全局约束是项目级边界，不展开规则正文（详细规则去 Core / SPEC）。

| 约束 | 一句话边界 | 完整规则 |
|------|----------|---------|
| **`binaryUnit` 物理隔离（RFC-0055）** | 按 `binaryUnit` 编译单 `.wasm`/原生库；同 `binaryUnit` 内共享受控句柄；跨 `binaryUnit` 禁传句柄 | OFSL-Core §C3 / SPEC-SDK §13.6.0 |
| **零公开三方接口（RFC-0055）** | `ofsl_*` 仅作 Layer 0 私有静态目标；Native 动态库 `-fvisibility=hidden` 只导 `ofsn_*`，禁露三方头/符号 | SPEC-CAPI / SPEC-Repo §12.6 |
| **6 维合同与强 SSOT（RFC-0053/0056）** | `@ofsl.target_support` 覆盖 6 维×4 态；`modules`/`errors`/`security-limits` 唯一 SSOT 动态派生 | SPEC-DSL §5.6.3 / SPEC-Repo |
| **Native / WASM 双轨并行与零异常 C++ SDK（RFC-0064）** | 同源 C++ Core 编两轨；TS/JS 走 WASM（接口零破坏），`cpp_sdk` 转为 100% Header-Only 零 STL 零异常（全 `noexcept`）并废除 `*_cpp_sdk_static`，C ABI `1.0.0` 为唯一原生二进制边界零破坏，`package-api` v2 内联完整 C ABI 元数据 | OFSL-Core §C6 / SPEC-SDK §13.6C / SPEC-CAPI §14 / RFC-0064 |
| **Zero Trust 权限模型** | `attributes.requires` 在 IDL 显式声明；运行时通过 `ofsn_context_t` 强制（network/storage/platform 模块时启用） | OFSL-Core §C9 / SPEC-IDL-IR §7.4 / SPEC-Runtime-PAL |
| **v1 C ABI 稳定（only-add）** | v1 `ofsn_*` 与 IDL 只允许末尾新增，baseline 不被 v2 改写 | OFSL-Core §C5 / §C7 / META §18 |
| **v2.0 C ABI breaking cutover** | 独立 baseline 的普通函数使用全局 subject+verb；仅 accepted one-shot 可 subject-only；旧 active surface 不保留，实施 pending | RFC-0020 / Plan0037 / META-Governance-Release |
| **版本化 IDL 演进** | v1 只允许末尾追加；v2.0 Class A 进入独立 schema major | OFSL-Core §C5 / SPEC-IDL-IR / META §18 |
| **统一 UTF-8 边界** | IDL `string`、C ABI `const char*`、路径、模块名一律 UTF-8；Windows API 在 PAL 内部转 UTF-16W | SPEC-CAPI §13.8 |
| **统一 CSPRNG** | 所有需要随机数的模块走 `ofsn_random_bytes`，**禁止**直接调用平台 RNG | SPEC-CAPI §13.9 |
| **统一日志注入** | 全组件**禁止** `printf` / `console.log` / `std::cout`；走版本对应的 `ofsn_log_*` sink | SPEC-CAPI §13.7 |

### crossModuleBan [跨模块调用禁止]

**跨模块调用禁止（执行级定义）**

- 不存在任何业务模块导出符号 `ofsn_<moduleA>_*` 直接调用另一业务模块导出符号 `ofsn_<moduleB>_*`。
- 不存在跨 `binaryUnit` 句柄传递（同 `binaryUnit` 内多契约单元合编允许受控共享句柄与状态，`RFC-0055`）。
- 不存在跨 `.wasm` 实例（即跨 `binaryUnit`）共享线性内存。
- SDK host 层跨 `binaryUnit` 仅允许复制固定宽度标量、pointer+length 或 Canonical JSON（或 `v2.22` `RFC-0054` 受控流）；不得跨 `binaryUnit` 传递 service/resource/callback/context handle。

一个模块 A 违反边界，当且仅当：

1. 在其生成产物或链接产物中，出现对业务模块 B（B != A）导出符号 `ofsn_<moduleB>_*` 的引用。
2. 在 WASM import table 中，引入非 runtime 共享符号。
3. 在 SDK 对外 API 中，直接暴露另一模块的句柄类型。

CI 必须通过以下检查阻断违规：

- Native 产物：`nm` / `objdump` 符号引用检查。
- WASM 产物：import table / 导出清单检查。
- SDK 产物：公开类型签名扫描。

引用：Runtime 共享符号按 Core §C3 静态链接进各模块，不属于业务模块跨调；v1/v2 allocator 版本边界与实现状态见 Core §C3，v2.0 pending。

### failFast [Fail-Fast 架构原则]

**Fail-Fast 架构原则（全局约束）**

OFSL 的架构 / 契约 / 语义错误必须具备 **Fail-Fast 能力**：

- **禁止**依赖运行时兜底修复架构或契约错误。
- **禁止**依赖约定式遵守。
- **禁止**依赖文档自觉。

| 层级 | Fail-Fast 手段 |
|------|---------------|
| DSL 层 | 解析 / 语义 Pass 编译失败 |
| IR 层 | `VerifyIRPass` 拦截 |
| Generator 层 | 模板生成失败 |
| CI 层 | 脚本校验失败 |
| ABI 层 | 编译期或加载期失败 |

**原则**：任何可以被静态发现的问题，必须在最早阶段失败。

所有 Fail-Fast 规则必须在以下至少一层实现：

- Compiler（首选）
- CI（补充）
- Generator（仅结构性错误）

**禁止**仅存在于文档描述、人工 review 或代码注释中。

**禁止**：

- 依赖 SDK 或运行时兜底修复 DSL / IDL 契约错误。
- 在 C++ Core 中补救 DSL / IDL 设计问题。
- 在 Generator 中静默修正语义错误。

引用：运行时错误处理（如 `ofsn_status_t`、两阶段 buffer 调用、C API 边界异常转换）只处理合法契约下的运行时状态，不得用于掩盖架构或契约错误。

## dependencies [依赖与关系]
> 要求：列出本架构所依赖的外部系统、库或上游组件，以及与同级系统的协作关系。每项注明依赖类型（运行时/构建期/数据/协议）。

本节按"模块依赖原则 / 文档地图 / 大型架构与 SPEC 二级导航 / 关键词索引"四个子节列出依赖方向与文档协作关系，详见下列子节。

### moduleDependency [模块依赖原则]

**模块依赖原则（DAG，详见 SPEC-Repo §12.6）**

- **物理层（`binaryUnit` 隔离）**：跨 `binaryUnit` 零直接依赖；不同 `binaryUnit` 的 `.wasm` 实例彼此孤岛。
- **逻辑层（SDK 组合）**：DAG，按白名单声明；`crypto` 是底层不得反向依赖；`storage` / `network` 可在 SDK 层依赖 `crypto`；新增依赖边须 RFC。

### documentMap [文档地图]

**文档地图**

| 文档 | 定位 | 何时读 |
|------|------|--------|
| **本文档** | 架构 mental model | 架构判断、开发实现边界、完成声明、release / RFC / 正式验收结论默认读取；纯命令型测试按 `AGENTS.md` 最小读取 |
| **OFSL-Core.md** | 通用语义规则（类型 / 内存 / 错误 / Pass / SDK 路径 / C API / Generator / 权限）| 多数任务必读 |
| **OFSTD-Architecture.md** | active：OFSTD 语言级跨平台标准库、唯一 `ofsn_*` ABI、reserved Foundation 与版本迁移边界 | 评审 OFSTD 契约、Core、Generator、SDK 或其它模块接入时；RFC accepted 只允许实施，不得作为实现完成依据 |
| **SPEC-DSL.md** | DSL 完整语法 + AST 禁止项 + 文件元数据 | 写或改 `.ofsl.ts` 时 |
| **SPEC-IDL-IR.md** | IDL 字段级 + IR Class A/B/C + 类型系统完整 | 改契约结构 / 加字段 / 加错误码时 |
| **SPEC-Compiler.md** | Pass 链各 Pass 职责 + Generator 产出清单 + 模板引擎 | 改编译器 / Generator 时 |
| **SPEC-CAPI.md** | C API 签名规则 + Runtime 共享头 + 内存模型 + 错误处理 + 日志/字符串/RNG | 写 C++ Core / C API 时 |
| **SPEC-SDK.md** | active TS/C++ SDK + WASM 编译规范；已退役语言路径仅作历史记录 | 写 SDK / 处理 WASM 时 |
| **SPEC-Repo.md** | 命名规则 + 目录结构 + 禁止行为红线 | 命名 / 目录 / Code Review 时 |
| **SPEC-Executable-Contracts.md** | JSON Schema / RuleRegistry / AST allowlist / baseline / audit report 的机器可执行契约 | 写 schema、registry、Generator contract、release report 时 |
| **SPEC-Runtime-PAL.md** | Runtime / PAL / `ofsn_context_t` 权限载体与 SDK 传递 | 处理权限运行时、PAL、context ABI 时 |
| **SPEC-Modules.md** | 白名单模块能力边界、非目标、权限与验收样板 | 设计 `crypto` / `storage` / `network` / `platform` / `logger` / `language` / `filesystem` 模块时 |
| **META-Acceptance.md** | 验收 + 演进 + 工具链兼容矩阵 | 发布门禁 / RFC / 调测试门禁时 |
| **META-Governance-Release.md** | RFC 状态机 + baseline diff + artifact manifest + audit_report | 治理、release workflow、发布归档时 |
| **docs/ci/OFSL-CI-MVP.md** | 本地 CI / pre-commit / pre-push 架构门禁目标方案 | 改本地门禁、hook、CI 脚本时 |

### specNavigation [大型架构与 SPEC 二级导航]

| 入口文件 | 子文档 | 读取规则 |
|---|---|---|
| [`OFSL-Architecture.md`](OFSL-Architecture.md) | [`spec-architecture/keyword-index-and-history.md`](spec-architecture/keyword-index-and-history.md) | 术语、关键词表与早期历史 |
| [`OFSL-Core.md`](OFSL-Core.md) | [`spec-core/core-dsl-type-memory-error.md`](spec-core/core-dsl-type-memory-error.md)、[`spec-core/core-pass-sdk-capi-generator.md`](spec-core/core-pass-sdk-capi-generator.md) | 先读总纲再按 §C1–§C4/§C5–§C8 读 |
| [`SPEC-IDL-IR.md`](SPEC-IDL-IR.md) | [`spec-idl-ir/types.md`](spec-idl-ir/types.md)、[`spec-idl-ir/json-idl.md`](spec-idl-ir/json-idl.md)、[`spec-idl-ir/ir.md`](spec-idl-ir/ir.md) | 按类型/JSON IDL/IR 读取 |
| [`SPEC-Compiler.md`](SPEC-Compiler.md) | [`spec-compiler/pass-chain.md`](spec-compiler/pass-chain.md)、[`spec-compiler/verify-ir-pass.md`](spec-compiler/verify-ir-pass.md)、[`spec-compiler/generator-contracts.md`](spec-compiler/generator-contracts.md)、[`spec-compiler/template-engine.md`](spec-compiler/template-engine.md)、[`spec-compiler/sdk-target-registry.md`](spec-compiler/sdk-target-registry.md) | 按 Pass/Verify/Generator/模板/注册表读 |
| [`META-Governance-Release.md`](META-Governance-Release.md) | [`meta-governance/v2-breaking-and-archive-binding.md`](meta-governance/v2-breaking-and-archive-binding.md) | 先读主干再读 §6.6–§6.8 子文档 |
| [`SPEC-Runtime-PAL.md`](SPEC-Runtime-PAL.md) | [`spec-runtime-pal/context-c-abi-and-lifecycle.md`](spec-runtime-pal/context-c-abi-and-lifecycle.md)、[`spec-runtime-pal/pal-provider-and-teardown.md`](spec-runtime-pal/pal-provider-and-teardown.md) | 先读总纲再读 §6–§11/§12–§15 |

### keywordIndex [关键词索引路由]

全仓 36 项高频关键词（allocator、状态码、`ofsn_context_t`、IDL 闭集、VerifyIRPass、multi-wasm、命名/红线/META 门禁等）的完整速查表已无损迁入 [`spec-architecture/keyword-index-and-history.md`](spec-architecture/keyword-index-and-history.md)。

## extensionPoints [扩展点]
> 要求：声明哪些位置允许扩展、扩展契约、注册方式与版本兼容策略。说明扩展的允许边界与禁止行为。

本节按"核心原则（P1–P8）/ 核心原则（P9–P15）/ RFC 触发条件 / 发布门禁"四个子节声明扩展与演进的允许边界，详见下列子节。

### corePrinciplesP1ToP8 [15 条核心原则（P1–P8）]

引用：每条原则是 OFSL 全局必须遵守的硬性约束。下文给出"声明 + 简短论证"；具体规则正文与字段级条目分散在 Core / SPEC 中。

**P1. 契约书写面唯一**
接口设计只认 SDK module manifest 显式登记的 `ofsl/dsl/modules/**/*.ofsl.ts` 契约单元；禁止绕过书写面手改 IR / JSON IDL。
*论证*：多书写面 = 多事实源，必然产生漂移。

**P2. 分层不可跨越**
`DSL → IR → JSON IDL` 属编译器；`JSON IDL → Generator` 属生成器；Generator **禁止**解析 DSL、**禁止**承担语义归一。
*论证*：编译器与生成器各管一段，混用会让"语义错误"和"模板 bug"无法定位。

**P3. C API 为唯一稳定二进制边界**
已发布 v1 公开 C 接口只增不改；v2.0 breaking surface 仅在独立 major baseline/cutover 中出现，且无 active v1 alias/fallback。不向 C 层抛 C++ 异常；不以 STL 类型作 C API 参数/返回值。
*论证*：跨语言、跨 ABI 兼容只能锚在 C 上；C++ ABI 在不同编译器间不稳定。

**P4. 单一核心实现**
真实算法与资源管理只在 C++ Core 实现一次；各语言 SDK 是包装层，**禁止**各自重写核心能力。同一能力**禁止**按平台 / 宿主分支选不同算法或 Core 后端（如 `#if _WIN32` 走系统 API、其余走自写软件实现即"各端实现"，同时违反 H5）；如需第三方密码学库，必须是**同一份可移植实现**编译进 Native 与 WASM 双轨。RFC-0007 只允许把不可消除的宿主能力差异放入 OFSL-owned Runtime / PAL Provider，并由生成 SDK 自动接线；该 Provider 边界不得承载第二套 Core 语义。
*论证*：算法重写与按平台分端实现都必然分叉；安全相关代码（crypto）多份实现 = 多份审计成本，也使"由单一 Core 生成多语言 SDK"失去意义。

**P5. 跨语言行为一致**
同一测试向量下，C++ Core 与 TypeScript SDK（经 WASM）的可观测行为必须一致；这是 tier-1 验收门禁。
*论证*：跨语言一致是 OFSL 的核心承诺；否则 SDK 退化为各自封装层。

**P6. 内存可控**
v1 跨语言缓冲区走 `ofsn_alloc`/`ofsn_free`；v2.0 走 allocator quartet。均**禁止**与 host `malloc/free`、wasm `_malloc/_free`、C++ `new/delete` 混用；v2.0 不向 TS/JS 暴露 allocator API。
*论证*：跨 CRT/堆释放是 UB；Windows 多 CRT 同时存在时会立即崩溃。

**P7. SDK 优先自动生成**
已启用 active SDK module 的每条 target 须由 Generator 从 manifest 登记的全部契约单元直接产出**完整可用产物**。RFC-0019 后 v1 active target 为 `ts` / `cpp_sdk`；C ABI / Native / WASM 为 always-emit 交付面，JS 为 TS 派生面。RFC-0029 / Plan0041 已退役 Node/Java/PHP/Python frozen target 及兼容入口；当前不得恢复 target、alias、fallback 或 `includeFrozen`。手写 SDK 仅在模板未覆盖且经 RFC 批准时允许。
*论证*：手写 SDK 不可避免漂移；机器产出可静态校验；注册表使扩展路径可审计。

**P8. Native / WASM 双轨并行**
Native 与 WASM 是**两条独立交付路径**，**不存在全局"默认优先"**；按宿主选路（见 `dataFlow`）；**禁止**为两条路径写两套 C++ Core 实现。
*论证*：浏览器没有 Native 通道，WASM 是唯一路径；C++ Native 目标按宿主需求使用，不构成 WASM 的别名或 fallback。

### corePrinciplesP9ToP15 [15 条核心原则（P9–P15）]

**P9. `binaryUnit` 物理隔离（RFC-0055 修订）**
以 `binaryUnit` 作为原生库与 `.wasm` 隔离边界：同一 `binaryUnit` 内的多契约单元共享单一 `.wasm` 实例并受控共享句柄与线性内存；跨 `binaryUnit` 严禁直接 C ABI 调用或传递句柄，仅限值传递（或 `v2.22` `RFC-0054` 受控流）。
*论证*：既消除同包多单元（如 `ofsl_crypto`/`ofsl_filesystem`）句柄割裂与包体膨胀，又保持不同职责域间更新粒度与物理隔离屏障。

**P10. 单次 Verify**
Validator 仅在 IR 上执行一次；IDL 是 IR 通过 Verify 后的机器式发射结果，不再做第二轮校验。
*论证*：双 Verify 必然出现"在 IR 通过但在 IDL 拦下"的死区，浪费维护成本。

**P11. OFSL 只做基础能力**
业务编排与领域规则仅在上层业务包中实现，不得写进 C++ Core。
*论证*：OFSL 是标准库，不是业务框架。

**P12. 确定性**
同一契约源、同一工具版本与配置下，IR / JSON IDL / 模板渲染结果须可重复（CI `--check`）。
*论证*：非确定性产物无法做差异审计。

**P13. 复合类型统一编码**
v1/v2.0 复合类型均为 **UTF-8 JSON**；v1 禁止 `bytes_passthrough`，v2.0 canonical JSON 固化于独立 schema major，typed/第二 carrier 需新 RFC。
*论证*：单一编码 = 单一 SDK 模板 = 跨语言行为一致的物理基础。

引用：**P14. 权限设计前置**（Zero Trust，见 `trustBoundary` 全局约束）：敏感操作的权限语义须在 DSL / IDL 层声明（`attributes.requires`），不得事后在 C++ Core / SDK 各自添加。

**P15. 禁止隐式智能修复（No Implicit Smart Fix）**
任何工具链组件（Compiler / Generator / SDK）不得自动推断用户意图、补全缺失语义或重写契约设计。所有行为必须来自 DSL 明确表达、IR / IDL 明确字段，或 Core / SPEC 已定义的确定性归一、派生与映射。
*论证*：AI / 模板的"智能修复"会引入不可审计行为，破坏确定性与一致性；规范明确的机械映射不属于智能修复。

### rfcTriggers [RFC 触发条件]

**RFC 触发条件（必须先 RFC、获核心维护者批准方可落地）**

| 类别 | 触发 |
|------|------|
| 主线白名单外的模块新增 | `componentMap` 业务模块表之外的模块 |
| 模块依赖图新增边 | `dependencies` 模块依赖原则 / SPEC-Repo §12.6 |
| 跨模块 resource 引用 | v1 默认禁止 |
| 调整测试覆盖率硬门槛 | META §15 |
| IDL Schema 跨 major 升级 | META §18 |
| ABI 破坏性变更 | SPEC-Repo §12.2 |
| 全局错误码新增 | SPEC-Executable-Contracts / META-Governance-Release |
| Runtime / PAL 公共面新增 | SPEC-Runtime-PAL |

### releaseGate [发布门禁与违规处理]

**发布门禁**

- 任何 release 必须包含 `audit_report`（自动静态检查结果）、`artifact_manifest`、构建产物、baseline diff 与回归测试结果。
- `audit_report` 与 `artifact_manifest` 必须通过 `ofsl/schema/*.schema.json` 校验。
- 完整验收清单见 **META-Acceptance §15**。
- RFC、baseline、release workflow 与报告归档规则见 **META-Governance-Release**。

**架构违规处理策略**

当发现违反架构原则时：

| 类型 | 处理 |
|------|------|
| 违反 H1–H5 | 直接阻断合并（CI fail） |
| 违反 P1–P15 | 必须修复，不允许绕过 |
| 违反命名 / 目录 | 自动修复或拒绝 PR |
| 临时例外需求 | 必须走 RFC |

**禁止**：

- "先合并后修"。
- "通过代码注释说明例外"。
- 在下游层补救架构问题。

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

OFSL 架构判断的外部参考均为本仓库内的下游 SPEC / META 文档与开发执行文档，按 `dependencies` 文档地图、`dependencies` 大型 SPEC 二级导航与 `authoritativeSources` 任务路由表加载；本节不引入仓库外第三方链接。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

| 任务 | 必读 | 按需追加 |
|---|---|---|
| 架构判断 / 完成声明 / release / RFC | 本文档 | `OFSL-Core.md`、相关 `SPEC-*` / `META-*` |
| 开发、修复、审查 | 本文档 + `docs/development/README.md` | 对应开发文档与失败相关文件 |
| 运行既有测试 / 重新生成产物 | `AGENTS.md` + `package.json` / 被调用脚本 | 失败定位或正式验收时追加本文档和对应 SPEC |

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.28 | 2026-12-30 | 生效落地 `RFC-0064`（v3.0.0）：明确 `cpp_sdk` 转为 100% Header-Only 零 STL 零异常封装、彻底废除 `*_cpp_sdk_static`，确立纯 C ABI `1.0.0` 唯一原生二进制边界（零破坏）与 `package-api` v2 内联完整 C ABI 元数据契约。
- 1.27 | 2026-12-26 | 生效落地 `RFC-0063`：修订 `businessModules`（L106）白名单，正式纳入零新库独立模块 `cache`（`@openfsn/ofsl-cache`）与 `observability`（`@openfsn/ofsl-observability`，禁入 `ofstd/debug`），ORM 等业务框架仍不在白名单内。
- 1.26 | 2026-12-21 | 生效落地 `RFC-0053`/`0055`/`0056`：修订 H3/P9 与信任边界为 `binaryUnit` 隔离模型，补入零公开三方接口、强 SSOT 与 6 维 `@ofsl.target_support` 口径。
- 1.25 | 2026-12-21 | 纯结构预拆：`specNavigation` 补登新建子文档路由，关键词索引、高频术语表与 `1.5–1.23` 早期版本记录无损迁入 [`spec-architecture/keyword-index-and-history.md`](spec-architecture/keyword-index-and-history.md)，拆分超长 `###` 子节消除预警；H1–H5 与 P1–P15 现行语义零变更。
- 1.24 | 2026-09-29 | 同步 RFC-0029 / Plan0041：退役 Node/Java/PHP/Python SDK targets 与兼容入口；active target、always-emit 与 JS 派生边界明确，历史记录保留。

`1.5–1.23` 早期版本修订归档见 [`spec-architecture/keyword-index-and-history.md`](spec-architecture/keyword-index-and-history.md#earlyversionhistory-h1-ofsl-architecturemd-早期版本记录归档)。
