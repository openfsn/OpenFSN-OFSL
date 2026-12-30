---
id: ofsl-architecture-ofsl-core
type: doc.architecture
protocol: aiep@1.0
template: ArchitectureV1
status: active
module: docs
version: "1.10"
datetime: "2026-12-21T12:30:00+08:00"
---

# title [OFSL 核心架构规则（Core）：DSL、类型内存错误模型与代码生成边界]
> 要求：用一句话概括本文档描述的架构对象。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本文承载 OFSL 通用语义规则——多数任务都会用到的"系统如何运作"层规则，覆盖类型系统、内存模型、错误模型、主链路 Pass 流程、SDK 分流、C API、Generator 产出契约与权限模型的组件地图、数据流与信任边界。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `versionNaming` | 本文档遵循的版本规约、三层符号空间命名核心与跨语言命名映射约定 |
| `overview` | Core 规则的目标、范围、非目标、阅读路径与目标读者 |
| `componentMap` | DSL→IR→IDL、类型系统、内存模型、错误模型、Pass 链、SDK 多路径、C API、Generator 各组件职责 |
| `dataFlow` | 主链路 Pass 流程、两阶段调用协议、异步 callback 与跨模块组合的数据流动 |
| `trustBoundary` | Zero Trust 权限模型、multi-wasm 物理隔离与跨边界安全假设 |
| `dependencies` | Core 与主架构 SSOT 及 SPEC / META 子文档的关系与二级路由 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL-Architecture.md](OFSL-Architecture.md)

## versionNaming [版本与命名]
> 要求：说明本架构文档遵循的版本规约与命名约定。包括版本号格式、命名空间、术语缩写表。

**版本**：正文为 OFSL V1.0 基线，v2.0 边界另述；元数据 `version` 仅表示文档修订。

**地位**：本文承载 OFSL 通用语义规则——多数任务都会用到的"系统如何运作"层规则。本文不重复主文档（`OFSL-Architecture.md`）的项目主链路、模块划分、15 条原则；本文聚焦"规则正文"，不到字段级（字段级见 SPEC）。

**三层符号空间（不得混用）**：

| 前缀 / 空间 | 含义 | 典型用途 |
|------------|------|---------|
| `ofsl.*` | IDL 逻辑命名空间 | JSON `namespace`、文档、生成包逻辑名 |
| `ofsn_*` | 稳定 C ABI 函数与类型前缀 | 头文件、导出符号、WASM 导出；唯一跨语言二进制边界 |
| `OFSN_*` | C 宏与枚举常量（全大写）| `#define`、`enum` 成员、错误码族 |

OFSTD 是语言级标准库与 SDK 聚合名称，不构成第四符号空间；公开函数、类型、常量和错误仍分别使用 `ofsn_*`、`ofsn_*_t`、`OFSN_*`。

**跨语言命名映射核心约定**：

| 层级 | 命名规则 | 例 |
|------|---------|----|
| 模块名 | 小写单数英文，可下划线分隔 | `crypto`、`network_dns` |
| service 名 | 等于 `<Module>` 的 OpenFSN PascalCase；缩写段全大写 | `crypto` → `Crypto`；`network_dns` → `NetworkDNS` |
| SDK 公开名 | 文件 / 类 / 类型用 OpenFSN PascalCase；归属看命名空间，不用 `OFSL` 前缀或 `Sdk` 后缀 | `Crypto`、`MD5`、`SHA256`、`AES256GCM` |
| C API 函数 | `ofsn_<module>_<snake_action>` | `ofsn_crypto_encrypt` |
| C 不透明类型 | `ofsn_<module>_t` | `ofsn_crypto_t` |
| 生命周期函数 | `ofsn_<module>_create` / `ofsn_<module>_destroy` | 固定约定 |
| 方法名（IDL / TS） | `camelCase` | `setKey`、`encrypt` |
| C 形参（由 IDL camelCase 映射） | `snake_case` | `keyLen` → `key_len` |
| npm 包（浏览器） | `@openfsn/ofsl-<m>` | `@openfsn/ofsl-crypto` |
| npm 包（Node.js） | `@openfsn/ofsl-<m>-node` | `@openfsn/ofsl-crypto-node` |
| Composer 包 | `openfsn/ofsl-<m>` | `openfsn/ofsl-crypto` |
| C++ SDK 头 | `<SdkSurface>.{hpp,cpp}` | `Crypto.hpp`、`AES256GCM.hpp` |

引用：完整命名规则、resource 命名、错误宏命名、文件名禁止后缀见 **SPEC-Repo §10**。

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文承载 OFSL 通用语义规则——多数任务都会用到的"系统如何运作"层规则，覆盖类型系统、内存模型、错误模型、主链路 Pass 流程、SDK 分流、C API、Generator 产出契约与权限模型。本文为所有模块开发者与 AI 协作代理提供跨文档一致的规则正文，避免在各 SPEC 中重复基础语义。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSL 架构由主文档 `OFSL-Architecture.md` 建立主链路、模块划分与 15 条原则；但各 SPEC 子文档各有侧重，公共语义规则分散。本文因此存在，集中承载"系统如何运作"层规则，使多数架构判断任务无需跨多份 SPEC 拼读。

### systemIntro [系统介绍]
> 要求：架构所属系统的功能、范围、边界：做什么、不做什么、与外部系统的关系。

本文档涵盖以下"系统如何运作"层规则：

- 类型系统（IDL v1 闭集 + ownership）
- 命名规则核心（三层符号空间）
- 内存模型（v1 `ofsn_alloc/free`、v2.0 allocator quartet + multi-wasm 隔离 + 异步 callback 归属）
- 错误模型（段位 + `OFSLError` 跨语言契约）
- 主链路 Pass 流程 + IR 字段分类（Class A/B/C）
- SDK 多路径分流规则（active Generator target、always-emit 交付面与 frozen compatibility）
- C API 设计规则
- Generator 产出契约
- 权限模型（Zero Trust）

不在本文档（去对应 SPEC）：

| 内容 | 去 |
|------|---|
| DSL 完整语法 / AST 禁止项 | SPEC-DSL |
| IDL / IR 字段级定义、`types` / `services` / `errors` 完整 schema | [`SPEC-IDL-IR.md`](SPEC-IDL-IR.md)（二级路由见 `dependencies`） |
| Pass 链各 Pass 实现细节、`VerifyIRPass` 红线列表、模板引擎选型 | [`SPEC-Compiler.md`](SPEC-Compiler.md)（二级路由见 `dependencies`） |
| C API 函数签名模板、Runtime 共享头清单、`opaque handle` 完整范例 | SPEC-CAPI |
| Runtime / PAL / `ofsn_context_t` C ABI 形态 | SPEC-Runtime-PAL |
| WASM 编译 cmake、`exports.cmake`、Node N-API 绑定模板、PHP FFI 模板 | SPEC-SDK |
| 完整命名规则、目录结构、禁止行为红线 | SPEC-Repo |
| 验收清单、演进路线、ABI / Schema 兼容矩阵 | META-Acceptance |

本文是规则层文档，不新增 H1-H5 / P1-P15，不替代 `OFSL-Architecture.md` 的语义判断；字段级判断仍以任务相关 SPEC 为准。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 维护者、模块开发者、AI 协作代理和审查者。读者需从本文获取类型系统、内存模型、错误模型、Pass 链、SDK 分流、C API 设计规则、Generator 产出契约与权限模型等通用语义规则。建议阅读路径：先读 `OFSL-Architecture.md` 掌握主链路与原则，再用本文判定"系统如何运作"层规则；需要字段级判断时，回到任务相关 SPEC（见 `dependencies` 的二级路由）。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文是规则层文档，覆盖各 SPEC 共用的通用语义规则（C1~C9）；不新增 H1-H5 / P1-P15，不替代 `OFSL-Architecture.md` 的语义判断。字段级定义、Pass 实现细节、SDK 模板、运行时 C ABI 形态等分散在对应 SPEC，本文不复制，只提供摘要与路由指针。

## componentMap [组件地图]
> 要求：列出架构内所有组件，给出每个组件的职责、输入、输出、依赖关系。可用列表或表格组织。复杂组件可用 ### subId [本地化标题] 拆子节。

主链路组件总览：

| § | 组件 | 关键内容 |
|---|------|---------|
| C1 | DSL → IR → IDL 映射规则 | 流程 + 关键归一约束 |
| C2 | 类型系统 | IDL v1 闭集 + ownership 三值 |
| C3 | 内存模型 | v1 `ofsn_alloc/free`、v2.0 allocator quartet + 两阶段调用 + multi-wasm 隔离 + 异步归属 |
| C4 | 错误模型 | 段位 + 全局 vs 本地错误码 + `OFSLError` 4 字段 |
| C5 | Pass 链与 IR 字段分类 | 单次 Verify + Class A/B/C |
| C6 | SDK 多路径分流规则 | active：TS-WASM / C++；always-emit：C ABI / Native / WASM；frozen compatibility：Node-NAPI / PHP-FFI / Java-JNI / Python-ctypes |
| C7 | C API 设计规则 + 命名核心 | 5 条 ABI 规则 + 三层符号空间 |
| C8 | Generator 产出契约 | 5 类产出 + 唯一手填层 |
| C9 | 权限模型（Zero Trust） | `attributes.requires` + `ofsn_context_t`（信任边界，见 `trustBoundary`） |

### compilerMapping [C1 DSL → IR → IDL 映射规则]

**总纲（§C1.2–§C1.3）**：受限 TS 归一为 §C2 IDL 类型引用；`create()`/`destroy()` 与 `@ofsl.lifecycle` 落到 `lifecycle.create/destroy`，其余入 `services.<Service>.functions`；`@ofsl.file.{module,idlModule}` 映射 `namespace`/`module`。`IRCanonicalize` 仅排序、补标记与消别名，禁改契约。**§C1.4 v2.0 exposure 元数据（目标契约，pending）**：`exposure`/`publicOwner`/`publicSubject`/`publicVerb`/capability 仅由 DSL JSDoc 声明并机械进 v2.0 IDL，缺失/冲突/碰撞由 `VerifyIRPass` fail-fast。另 `RFC-0053`/`0056` 生效：放行受控 `*.ofsl-types.ts` `import type`（单单元 IDL 自包含）与 6 维 `@ofsl.target_support`。详见 [`spec-core/core-dsl-type-memory-error.md`](spec-core/core-dsl-type-memory-error.md#c1compilermapping-c1-dsl--ir--idl-映射与-canonicalize-规则)、[`spec-compiler/pass-chain.md`](spec-compiler/pass-chain.md)、[`spec-compiler/verify-ir-pass.md`](spec-compiler/verify-ir-pass.md)。

### typeSystem [C2 类型系统]

**总纲（§C2.1–§C2.4）**：IDL v1 白名单闭集（10 原语 / 3 复合 / 3 `kind`），`optional<T>` 留 key 写 `null`，复合 JSON 按 UTF-8 byte order 排序；`resource` 禁入复合/struct、禁带 `ownership`、走 `lifecycle.create/destroy` 幂等销毁；`ownership`（`caller`/`transfer`/`borrow`）限顶层 `string`/`bytes` 并守无裸指针原则；v2.0 仅进独立 Schema major（pending）。详见 [`spec-core/core-dsl-type-memory-error.md`](spec-core/core-dsl-type-memory-error.md#c2typeclosedset-c21-idl-v1-类型闭集与复合构造器约束) 及 **SPEC-IDL-IR §6 / §7.2**。

### memoryModel [C3 内存模型]

**总纲（§C3.1–§C3.3, §C3.6）**：严守谁分配谁释放与 `attributes.thread_safe`；v1 用 `ofsn_alloc`/`ofsn_free`，`ofsn_alloc.h` 暴露 v2 allocator 四件套（`ofsn_malloc`/`calloc`/`realloc`/`free`，禁 alias/混堆，`O(1)` provenance 校验），`security-limits.json` 唯一生成 `ofsn_security_limits.h`（`RFC-0055`）；跨 ABI 长度用 `uint64_t`（`size_t` 仅限 Core 内部）、状态码用 `int32_t`。详见 [`spec-core/core-dsl-type-memory-error.md`](spec-core/core-dsl-type-memory-error.md#c3memorymodel-c3-内存模型与跨-abi-整数宽度)；§C3.4/§C3.5 见 `dataFlow`，§C3.3 见 `trustBoundary`。

### errorModel [C4 错误模型]

**总纲（§C4.1–§C4.4）**：`ofsn_status_t`（`int32_t`）按 `0`、`-1~-8`（全局）、`-9~-998`（预留）、`-999`（内部）、`-1000+`（每模块千位段）映射；IDL `errors.values` 仅列正整数且禁列全局名；C++ 异常须在 C API 边界捕获并映射 4 字段 `OFSLError`（`module`/`code`/`name`/`message`）。详见 [`spec-core/core-dsl-type-memory-error.md`](spec-core/core-dsl-type-memory-error.md#c4errorranges-c41-错误码全局与模块段位规划) 及 **SPEC-CAPI §14**。

### passClassification [C5 IR 字段分类]

**总纲（§C5.2）**：IR 字段分 Class A（入 IDL）、Class B（`_` 前缀，`EmitIDLPass` 剥离并断言无残留）、Class C（语言绑定细节，禁入 IR/IDL）；`services.*.functions` 发布后仅许末尾追加，IR/IDL 用键排序 UTF-8 canonical JSON。详见 [`spec-core/core-pass-sdk-capi-generator.md`](spec-core/core-pass-sdk-capi-generator.md#c5irfieldclassification-c52-ir-三类字段分类与-json-编码规范)、[`spec-idl-ir/json-idl.md`](spec-idl-ir/json-idl.md)、[`spec-idl-ir/ir.md`](spec-idl-ir/ir.md)。

### sdkPaths [C6 SDK 多路径分流规则]

**总纲（§C6.1–§C6.2）**：`sdk-targets.json` 为唯一状态源：默认仅启用 `ts`（WASM/`@openfsn/ofsl-runtime`）与 `cpp_sdk`（Native 无 runtime），C ABI/Native/WASM 始终 emit，Node/PHP/Java/Python 仅显式 frozen compatibility；双轨同源 Core，Native 禁依赖 WASM。详见 [`spec-core/core-pass-sdk-capi-generator.md`](spec-core/core-pass-sdk-capi-generator.md#c6sdkpaths-c6-sdk-多路径分流与双轨并行规则) 与 **SPEC-SDK**。

### cApiDesign [C7 C API 设计规则]

**总纲（§C7.1–§C7.2）**：普通 unit 用 `ofsn_<unit>_<action>`，reserved `foundation` 禁生成 `ofsn_foundation_*` wrapper；不透明 `ofsn_<m>_t*`、返回 `ofsn_status_t`、buffer 配 `uint64_t` 长度、头文件含 `extern "C"` 且前置 `#include "ofsn_runtime.h"`；v2.0 符号目标契约用 DSL 派生 `ofsn_<subject>_<verb>`（pending）。详见 [`spec-core/core-pass-sdk-capi-generator.md`](spec-core/core-pass-sdk-capi-generator.md#c7capidesign-c7-c-api-设计与版本化符号规则) 与 **SPEC-Repo §10**。

### generatorContract [C8 Generator 产出契约]

**总纲（§C8.1–§C8.2）**：Generator 只读 IDL 产出 5 类文件（版控 `cpp/c_api/ofsn_<m>.h` 及 `.gitignore` 胶水/骨架/SDK/`exports.cmake`），`cpp/core/<m>/` 为唯一手填提交层；禁改手写区、禁解析 DSL、高版本 `idlVersion` fail-fast 且渲染字节级确定性。§C9 权限模型见 `trustBoundary`。详见 [`spec-core/core-pass-sdk-capi-generator.md`](spec-core/core-pass-sdk-capi-generator.md#c8generatorcontract-c8-generator-五类产出与强制规则)、[`spec-compiler/generator-contracts.md`](spec-compiler/generator-contracts.md)。

## dataFlow [数据流]
> 要求：描述数据/控制在组件之间的流动路径、触发条件、关键变换。用文字、列表或顺序步骤代替图示亦可。

**主链路 Pass 流程（C1.1 / C5.1）**

```text
.ofsl.ts → ParsePass → AST → SemanticPass → TypeCheckPass
→ EmitIRPass → IR → IRCanonicalize → VerifyIRPass → EmitIDLPass
→ JSON IDL → Generator（只读 IDL；产出 5 类文件）
```

Pass 链强制规则：(1) v1 Verify 只有 `VerifyIRPass` 一处；(2) `EmitIDLPass` 只做"剥离 Class B + 排序写出"，不做额外校验；(3) Pass 间单向数据流，禁止回溯；(4) 违规立即以非零退出码终止。

**两阶段调用协议（C3.4）**

返回 `string` / `bytes` / 复合类型的 C API 必须支持两阶段协议：`out_buf=NULL, out_cap=0` 时返回 `OFSN_OK` 并写出所需字节数（Probe）；容量不足时返回 `OFSN_ERR_BUFFER_TOO_SMALL` 并写出所需长度。SDK 必须在收到 `BUFFER_TOO_SMALL` 后按 `*out_len` 扩容重试至多一次。`string` 返回不含 `'\0'`；空数组为 `[]`、空 map 为 `{}`、struct 必须含所有字段。

**异步 callback 内存归属（C3.5，v1 锁定）**

v1 所有函数 `attributes.async: false`；v2 启用时：`result_json` 由 callee 持有，callback 期间借用；caller 必须在 callback 内复制数据，禁止在 callback 外保留指针；C++ 异常禁止穿越 callback 边界；`userdata` 由 caller 管理，callee 不解引用。

**跨模块组合（C6.3，multi-wasm）**

跨 `binaryUnit` 仅允许在 SDK 层通过 bytes / JSON 值传递（或 `v2.22` `RFC-0054` 受控流）；句柄不得离开所属 `binaryUnit`（同 `binaryUnit` 内多契约单元可共享单实例与受控句柄，`RFC-0055`）。详见 **SPEC-SDK §13.6**。

## trustBoundary [信任边界]
> 要求：声明信任边界与安全假设：谁信任谁、哪些输入需校验、哪些操作需鉴权、对抗模型与已知威胁。子节可拆出独立威胁类别（如 antiAiBypass、injectionDefense）。

### wasmIsolation [C3.3 `binaryUnit` 物理隔离（5 条强制规则，RFC-0055 修订）]

以 `binaryUnit` 为单位编译独立 `.wasm`/原生库，跨 `binaryUnit` 线性内存物理隔离，构成 OFSL 的核心隔离边界：

| # | 规则 |
|---|------|
| M1 | 每个 `binaryUnit` 必须编译为独立 `.wasm` 实例；同 `binaryUnit` 内多契约单元共享单一 `.wasm`，跨 `binaryUnit` 禁止合并 |
| M2 | 跨 `binaryUnit` 的 `.wasm` 实例线性内存彼此隔离；句柄（`ofsn_<m>_t*`）仅在所属 `binaryUnit` 内有效（同 `binaryUnit` 内可受控共享） |
| M3 | 跨 `binaryUnit` 组合必须在 SDK 层通过 bytes / JSON 值传递；禁止把句柄数字跨 `binaryUnit` 喂给另一 `.wasm` 实例 |
| M4 | Runtime 共享头（v1 `ofsn_alloc/free`、`ofsn_alloc.h` 暴露的 v2 allocator 四件套、`ofsn_security_limits.h`、`ofsn_log_*`、`ofsn_random_bytes`、`ofsn_status_*`）静态链接至每个 `binaryUnit` |
| M5 | `@openfsn/ofsl-runtime` 按 `binaryUnit` 缓存单实例与独立 `MemoryArena`，并校验同 `binaryUnit` 多契约单元共用同一 `wasmAssetIdentity` |

引用：跨模块组合范例、`exports.cmake`、Emscripten 配置见 **SPEC-SDK §13.6**。

### zeroTrustPermission [C9 权限模型（Zero Trust）]

**C9.1 设计前置原则**

- 敏感操作（密钥访问、文件读写、网络连接）的权限语义必须在 DSL / IDL 层通过 `attributes.requires` 声明。
- 禁止事后在 C++ Core 或 SDK 层各自添加权限逻辑。
- 禁止在实现阶段追加权限约束（权限必须在接口设计时声明，不得在 C++ Core 实现完成后补加）。
- 禁止全局资源访问（全局静态变量持有密钥 / 网络句柄 / 文件描述符）；所有有状态资源须通过 `ofsn_<m>_t*` 或 `ofsn_context_t*` 管理。

**C9.2 `attributes.requires` 字段（必填）**：每个 IDL 函数：

```json
"attributes": {
  "async":    false,
  "requires": ["crypto.encrypt"]
}
```

- `requires` 是字符串数组，列出此函数所需的权限能力标识符（格式 `"<module>.<action>"`）；无权限要求时必须写 `[]`。
- v1 中权限标识符必须匹配 `^<module>\.[a-z][a-z0-9_]{0,63}$`，且前缀必须等于当前 IDL 的 `module` 字段值；禁止跨模块权限、禁止自定义命名空间。`requires` 数组必须去重并按 UTF-8 byte order 字典序稳定输出。跨模块权限组合须经 RFC 后进入 v2 权限模型。
- 不允许字段缺失——缺失视为「权限未声明」，`VerifyIRPass` Fail-Fast。
- Generator 据此产出 C API glue / SDK 的权限入口检查代码；C++ Core 不得另行定义权限语义或事后追加权限约束。

**C9.3 `ofsn_context_t`（运行时权限载体）**

| 阶段 | 启用情况 |
|------|---------|
| `crypto`（v1） | 设计时须为 `ofsn_context_t` 预留位置；首阶段不强制 context 参数 |
| `network` / `storage` / `platform`（v2 引入时）| 强制作为运行时权限载体 |

- `ofsn_context_t` 由调用方持有，按 `borrow` 语义传入；C++ Core 不持有 context 引用。
- 跨模块组合不传递 context（见 multi-wasm 隔离 wasmIsolation）；权限检查在调用入口完成。

### crossBoundaryAssumptions [跨边界安全假设汇总]

- 输入校验：`string` 必须是合法 UTF-8，非法 UTF-8 一律映射为 `OFSN_ERR_INVALID_ARG`；`bytes` 视为不透明字节序列，任何层不得假设其文本编码。
- 异常隔离：C++ 异常禁止穿越 C ABI 边界与 callback 边界，必须在边界捕获并转换为 `ofsn_status_t`。
- 句柄边界：句柄（`ofsn_<m>_t*`）只在创建它的 wasm 实例内有效，禁止把句柄数字喂给另一模块或经 `bytes` 传递地址。
- 堆边界：禁止跨 CRT / 跨堆释放；v1 caller 只见 `ofsn_alloc` / `ofsn_free`，v2.0 caller 只见 allocator quartet，不得与宿主 `malloc` / wasm `_malloc` / C++ `new` 混用。

引用：完整权限场景、`attributes.requires` 在不同模块的具体值约定见 **SPEC-IDL-IR §7.4**；`ofsn_context_t` C ABI 形态、传参位置、生命周期、SDK 传递方式见 **SPEC-Runtime-PAL**。

## dependencies [依赖与关系]
> 要求：列出本架构所依赖的外部系统、库或上游组件，以及与同级系统的协作关系。每项注明依赖类型（运行时/构建期/数据/协议）。

本文不重复主文档（`OFSL-Architecture.md`）的项目主链路、模块划分、15 条原则；本文聚焦"规则正文"，不到字段级（字段级见 SPEC）。需要字段级或架构级判断时，按下表二级路由到对应子文档。

**二级路由规则**：

| Core 章节 | 优先子文档 |
|---|---|
| C1–C4 展开规则（映射/类型/内存/错误） | [`spec-core/core-dsl-type-memory-error.md`](spec-core/core-dsl-type-memory-error.md) |
| C5–C8 展开规则（IR 分类/SDK/C API/Generator） | [`spec-core/core-pass-sdk-capi-generator.md`](spec-core/core-pass-sdk-capi-generator.md) |
| C1 / C5 DSL → IR → IDL 与 Pass 边界 | [`spec-compiler/pass-chain.md`](spec-compiler/pass-chain.md)、[`spec-compiler/verify-ir-pass.md`](spec-compiler/verify-ir-pass.md) |
| C2 类型系统与 ownership | [`spec-idl-ir/types.md`](spec-idl-ir/types.md) |
| C5 IR 字段分类 | [`spec-idl-ir/ir.md`](spec-idl-ir/ir.md) |
| C8 Generator 产出契约 | [`spec-compiler/generator-contracts.md`](spec-compiler/generator-contracts.md)、[`spec-compiler/template-engine.md`](spec-compiler/template-engine.md) |
| C9 权限模型 | [`spec-idl-ir/json-idl.md`](spec-idl-ir/json-idl.md)、[`SPEC-Runtime-PAL.md`](SPEC-Runtime-PAL.md) |

**上游 / 协作文档**：

| 文档 | 关系类型 | 说明 |
|------|---------|------|
| `OFSL-Architecture.md` | 架构 SSOT | 主链路、模块划分、H1-H5 / P1-P15 原则的唯一来源 |
| SPEC-DSL | 协议 | DSL 完整语法 / AST 禁止项 |
| SPEC-IDL-IR | 数据 | IDL / IR 字段级 schema、`types` / `services` / `errors` |
| SPEC-Compiler | 协议 | Pass 实现细节、`VerifyIRPass` 红线、模板引擎选型 |
| SPEC-CAPI | 协议 | C API 函数签名模板、Runtime 共享头清单 |
| SPEC-Runtime-PAL | 运行时 | Runtime / PAL / `ofsn_context_t` C ABI 形态 |
| SPEC-SDK | 构建期 | WASM 编译、`exports.cmake`、Node N-API、PHP FFI、注册表扩展 Java/Python 模板 |
| SPEC-Repo | 协议 | 完整命名规则、目录结构、禁止行为红线 |
| META-Acceptance | 数据 | 验收清单、演进路线、ABI / Schema 兼容矩阵 |

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.10 | 2026-12-21 | 生效落地 `RFC-0053`/`0055`/`0056`：修订 C3.3/M1–M5/C6.3 为 `binaryUnit` 隔离边界，补入 `*.ofsl-types.ts`、6 维 `@ofsl.target_support`、`ofsn_alloc.h` 四件套与 `ofsn_security_limits.h`；完整保留 §C1–§C9 与 §C1.4。
- 1.9 | 2026-12-21 | 纯结构预拆：扩写 H1 标题并无损将 §C1–§C8 展开细则迁入 `spec-core/` 两份 `SpecV1` 子文档，主文档保留 §C1–§C9 总纲摘要、数据流与信任边界，既有语义零变更。
- 1.8 | 2026-08-23 | 对齐 RFC-0019：明确 active Generator target、always-emit 交付面与 frozen compatibility 路径，消除当前 SDK 四路径表述歧义。
- 1.7 | 2026-08-13 | 同步 RFC-0013：删除第四符号前缀，固定 reserved Foundation C ABI 接收例外与 Generator 禁 wrapper 规则。
- 1.6 | 2026-06-29 | 根据当前注册表与 `dist/java/crypto/Crypto.java`、`dist/python/crypto/Crypto.py` 产物证据，补齐 Java / Python `<SdkSurface>` 产出状态，并将 `OFSLError` 契约范围改为所有 `modules.json` 已启用 SDK target。
- 1.5 | 2026-06-28 | C7 命名核心改为 OpenFSN canonical SDK 命名：公开 SDK 文件 / 类 / 类型使用 OpenFSN PascalCase 且缩写全大写，命名空间 / 包路径承载归属；C6 SDK 产物路径改用 `<SdkSurface>` 占位。
- 1.4 | 2026-06-27 | C6 演进为多路径分流：路径矩阵增 Java（JNI）/ Python（ctypes）与注册表启用规则；C6.2 Native 路径枚举同步；与 RFC 0001 / SPEC-SDK 同源。
- 1.3 | 2026-06-21 | 对齐 `ArchitectureV1` 新契约：`type` 改为 `doc.architecture`；补 `parent` 节；`overview` guidance 更新，新增 `purpose` / `background` / `scopeBoundary` 子节；`targetAudience` guidance 更新；压缩 `dataFlow` 正文（≤2000 码点）。
- 1.2 | 2026-06-04 | 升级为 AIAudit `ArchitectureV1` 强模板，将原 `mainContent` 正文按组件地图 / 数据流 / 信任边界重新归槽，语义保真不新增规则。
- 1.1 | 2026-06-03 | P5 补充 Core 到大型 SPEC 子文档的二级路由链接，不改通用语义规则。
- 1.0 | 2026-06-03 | 迁移为 AIAudit `UniversalV1` 可审计文档外壳，保留原正文语义。
