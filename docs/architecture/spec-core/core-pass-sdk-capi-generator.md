---
id: ofsl-architecture-spec-core-pass-sdk-capi-generator
type: doc.spec
protocol: aiep@1.0
template: SpecV1
status: active
module: docs
version: "1.1"
datetime: "2026-12-21T12:30:00+08:00"
---

# title [SPEC-Core：IR 字段分类、SDK 分流、C API 与 Generator 契约展开规则]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

无损承载 OFSL-Core §C5–§C8 的 IR Class A/B/C 字段分类、SDK 多路径分流、C API 设计规则与 Generator 五类产出契约细则。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 本规格的系统介绍、目标读者和地位 |
| `scope` | 本规格涵盖与不涵盖的内容边界 |
| `requirements` | 展开主题章节速查索引 |
| `principles` | 无损迁入的详细规范条款与规则细表 |
| `structuredRules` | 可审计的约束规则 |
| `featureList` | 本规格覆盖的可追踪规范条目 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前状态和迁移说明 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL-Core.md](../OFSL-Core.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本规格是 `OFSL-Core.md` 的二级规则展开文档，集中承载通用语义规则 §C5（IR 字段分类与 JSON 规范）、§C6（SDK 多路径分流与双轨并行）、§C7（C API 设计与版本化符号）与 §C8（Generator 五类产出与强制规则）的完整正文与细表，保持与父文档总纲同源。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

为解决 `OFSL-Core.md` 单文件超过 40 KB 容量上限的问题，在 v2.20 G1 Wave 0-B0 纯结构预拆中将 §C5–§C8 展开细则无损迁入本子文档；既有约束语义、active/frozen 路径边界与待议目标契约均维持原状，不做任何语义修改。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 编译器与 Generator 维护者、C ABI 与 SDK 开发者、AI 协作代理及 Code Review 审查者。先读 `OFSL-Architecture.md` 与 `OFSL-Core.md` 总纲，再按 §C5–§C8 查阅本展开文档；模板与字段级细则见 `SPEC-Compiler` 与 `SPEC-SDK`。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 `OFSL-Core.md` §C5–§C8 的完整规则展开；不覆盖 §C1–§C4（见 `core-dsl-type-memory-error.md`）、§C9 权限与数据流（见 `OFSL-Core.md`），也不替代 `SPEC-Compiler`、`SPEC-CAPI` 或 `SPEC-SDK`。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

| 范围 | 对应 Core 章节 | 内容边界 |
|---|---|---|
| IR 字段分类 | §C5（C5.2） | Class A/B/C 字段定义、EmitIDLPass 剥离断言、JSON 编码最小规范 |
| SDK 多路径分流 | §C6（C6.1–C6.2） | active（`ts`/`cpp_sdk`）与 frozen compatibility 路径矩阵、双轨并行硬规则、构建期 Fail-Fast |
| C API 设计规则 | §C7（C7.1–C7.2） | 5 条核心 ABI 规则、reserved `foundation` 例外、v2.0 版本化公共符号目标契约 |
| Generator 产出契约 | §C8（C8.1–C8.2） | 每个契约单元 5 类产出表、唯一手填层边界、version/determinism 强制规则 |

**不在本子文档**：主链路 Pass 顺序（C5.1）与跨模块组合（C6.3）保留在 `OFSL-Core.md#dataflow`；§C1–§C4 见同目录 `core-dsl-type-memory-error.md`。

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

| § | 展开主题 | 对应 `principles` 子节 |
|---|---|---|
| C5.2 | IR 三类字段分类与 JSON 编码最小规范 | `c5IrFieldClassification` |
| C6 | SDK 多路径分流与双轨并行硬规则 | `c6SdkPaths` |
| C7 | C API 设计 5 条核心规则与版本化符号 | `c7CApiDesign` |
| C8 | Generator 五类产出契约与强制规则 | `c8GeneratorContract` |

## principles [规范细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### c5IrFieldClassification [C5.2 IR 三类字段分类与 JSON 编码规范]

**C5.2 IR 三类字段（一旦发布不得跨类迁移）**

| 类 | 定位 | 是否入 IDL | 例 |
|----|------|----------|---|
| **Class A** | IDL-永久字段（Generator 与外部消费方稳定契约表面） | 入 | `idlVersion` / `module` / `namespace` / `types.*.kind` / `errors.values` / `services.*.functions.*` / `attributes.async/requires/thread_safe` / 类型引用上的 `ownership` |
| **Class B** | IR 内部字段（Generator 优化提示、审计信息）| 必须剥离 | `_canonical` / `_derivedFrom` / `_canonicalized` / `_passes.*` / `_provenance.*`（如 `_sourceLocation` / `_dslHash`）|
| **Class C** | 永远不入 IR / IDL（语言绑定细节）| 永远禁止 | `ts.exportName` / `cpp.namespace` / `php.classAlias`（由 Generator 内部模板与命名规则推导）|

**强制规则**：

- `EmitIDLPass` 负责剥离所有 Class B 字段并写出 JSON IDL；输出后必须断言 IDL 不包含任何 `_` 前缀字段。Generator 只读取 JSON IDL，不接触 IR。
- IDL 中如果出现 `_` 前缀字段或任何 Class B 字段（手写或污染），`EmitIDLPass` 输出断言 / Generator 输入校验应一律 fail-fast。
- v1 Class A 字段集合冻结；v2.0 新 Class A 字段只进入独立 schema/IDL major，不得修改 v1 baseline；新增 Class B 不影响 IDL 可在对应 major 的 minor 内引入，但字段名必须以 `_` 开头。
- `IRCanonicalize` 后的 `services.*.functions` 顺序即稳定导出顺序；一旦发布不得重排，仅允许末尾追加。

**JSON 编码最小规范**：

- IR / IDL / 复合类型 buffer 均使用 UTF-8 JSON。
- JSON 对象 key 必须按字典序排序，保证 canonical JSON 输出。
- 不输出 `undefined` 字段；缺省语义必须由 schema 明确表达，不得依赖宿主语言的 `undefined`。

引用：`VerifyIRPass` 完整红线清单见 [`../spec-compiler/verify-ir-pass.md`](../spec-compiler/verify-ir-pass.md)；IR / IDL 字段级 schema 见 [`../spec-idl-ir/json-idl.md`](../spec-idl-ir/json-idl.md) 与 [`../spec-idl-ir/ir.md`](../spec-idl-ir/ir.md)。

### c6SdkPaths [C6 SDK 多路径分流与双轨并行规则]

**C6.1 路径矩阵（当前 active 与 frozen compatibility）**

| SDK | 后端 | 关键产出 | 运行时依赖 | 当前状态 |
|-----|------|---------|-----------|-----------|
| **TypeScript SDK**（浏览器 / 同构）`@openfsn/ofsl-<m>` | WASM（按 `binaryUnit` 隔离）| `<SdkSurface>.ts` | `@openfsn/ofsl-runtime` | active Generator target |
| **C++ SDK** | Native（直链 `ofsl_<m>` 静态/动态库） | `<SdkSurface>.{hpp,cpp}` | 无（RAII 直接封装 C API） | active Generator target |
| **Node.js SDK** `@openfsn/ofsl-<m>-node` | Native N-API（`addon.cc` → `.node`） | `addon.cc` + `<SdkSurface>.ts` + `binding.gyp` | Node.js N-API | frozen compatibility |
| **PHP SDK** `openfsn/ofsl-<m>` | Native FFI（PHP 8.0+ `ext-ffi`） | `<SdkSurface>.php` + `<m>.ffi.h` | PHP FFI | frozen compatibility |
| **Java SDK** `openfsn/ofsl-<m>`（注册表扩展） | Native JNI | `<SdkSurface>.java` + JNI glue | JRE + JNI | frozen compatibility |
| **Python SDK** `openfsn-ofsl-<m>`（注册表扩展） | Native ctypes | `<SdkSurface>.py` + `_ffi.py` | Python 3 + ctypes | frozen compatibility |

**注册表启用规则**：`sdk-targets.json` 的 `supportStatus` 是 active/frozen 唯一状态来源；默认 pipeline 只选择 `ts`、`cpp_sdk`。Node/PHP/Java/Python 行仅允许通过显式 frozen compatibility 入口生成、构建、测试、打包或物化，不进入默认 `generate` / `build` / `test` / `matrix` / `pack` / `materialize` / `release`；字段级规则见 [`../spec-compiler/sdk-target-registry.md`](../spec-compiler/sdk-target-registry.md)。

### c6DualTrackRules [C6.2 双轨并行硬规则与构建期 Fail-Fast]

**C6.2 双轨并行硬规则**

| 规则 | 内容 |
|------|------|
| WASM 仅浏览器 | WASM 路径仅用于浏览器与同构 TypeScript SDK；C++ active 路径及 Node / PHP / Java / Python frozen compatibility 路径必须走 Native；禁止复用 WASM 产物 |
| 同源 C++ Core | Native 库与 WASM 产物必须由同一份 C++ Core 源码编译 |
| Native 路径无 runtime 依赖 | C++ active SDK 以及显式生成的 Node.js / PHP / Java / Python frozen compatibility SDK 不依赖 `@openfsn/ofsl-runtime` |
| Generator 完整产出 | Generator 为模块**已启用的 active target**产出完整可用 SDK；C ABI / Native / WASM 始终 emit；frozen target 仅在显式 compatibility 入口机械生成，不进入默认门禁；`cpp/core/<m>/` 中的 C++ Core 业务逻辑是唯一手填层 |
| Node 包名后缀 | Node.js npm 包必须带 `-node` 后缀（`@openfsn/ofsl-crypto-node`），与浏览器 / 同构包（`@openfsn/ofsl-crypto`）区分 |

**构建期 Fail-Fast**：若显式 frozen compatibility 入口生成的 Node.js SDK 或 `-node` 包检测到绑定 / 打包 / 运行依赖指向 WASM 产物或 `@openfsn/ofsl-runtime`，构建必须失败；默认 pipeline 不选择该路径。

引用：各路径完整规范、TS WASM 加载约定、`exports.cmake`、Node N-API 模板、PHP FFI 模板见 **SPEC-SDK**。

### c7CApiDesign [C7 C API 设计与版本化符号规则]

**C7.1 C API 5 条核心规则**

| # | 规则 |
|---|------|
| 1 | 普通契约单元对外 C 函数使用 `ofsn_<unit>_<action>`；reserved `foundation` 仅接管 RFC-0013 批准的既有全局符号与 ABI/capability 查询，禁止生成 `ofsn_foundation_*` wrapper |
| 2 | 不透明句柄类型：`typedef struct ofsn_<m> ofsn_<m>_t;`，内部结构不对外暴露 |
| 3 | 普通 unit 与 Foundation 新可失败函数返回 `ofsn_status_t`；RFC-0013 接收的五个既有入口保持历史签名，不得以 wrapper 改签名；其它接口禁止用返回值直接暴露指针表达错误 |
| 4 | buffer 参数须同时传入长度（`const uint8_t *data, uint64_t data_len`）；禁止依赖 null 终止或隐含长度 |
| 5 | C API 头文件须包含 `extern "C"` 守卫；任何模块的公开 C 头必须先 `#include "ofsn_runtime.h"`（runtime 共享头索引）才能声明本模块函数 |

**C7.2 版本化公共符号规则（目标契约，实施 pending）**：v1 普通 unit 继续使用 `ofsn_<unit>_<action>` 并遵守其已发布 add-only baseline；v2.0 普通公开函数使用 DSL/IR/IDL 派生的全局唯一 `ofsn_<subject>_<verb>`，仅 accepted reviewed-ledger one-shot 可用 `ofsn_<subject>`。subject/verb 只能来自 DSL exposure 元数据，registry 只负责组合与交付，不得维护第二 symbol registry。

命名核心（三层符号空间、跨语言映射约定）见 [`../OFSL-Core.md#versionnaming`](../OFSL-Core.md#versionnaming)。引用：完整命名规则、resource 命名、错误宏命名、文件名禁止后缀见 **SPEC-Repo §10**。

### c8GeneratorContract [C8 Generator 五类产出与强制规则]

**C8.1 五类产出（每个契约单元）**：Generator 从 `ofsl/idl/<m>/<m>.json` 读取后，为每个普通单元产出 5 类文件；其中 TypeScript / C++ SDK 是当前 active Generator target，C ABI / Native / WASM 为 always-emit 交付面；Node/PHP/Java/Python 模板作为 frozen compatibility 资产保留，必须通过显式入口机械生成。reserved `foundation` 使用同一 DSL/IR/IDL 派生链，但 C 头只接管批准的全局符号，禁止 wrapper 或第二实现：

| # | 产出 | 完整度 | 是否提交版控 |
|---|------|-------|-------------|
| 1 | C API 头文件 `cpp/c_api/ofsn_<m>.h` | 完整 | 必须提交 |
| 2 | C API 胶水层 `dist/cpp/<m>/<m>_c_api.cpp` | 完整（句柄管理 / 错误映射 / JSON 编解码自动）| `.gitignore` |
| 3 | C++ Core 初始骨架 `dist/cpp/<m>/<m>_impl.cpp` | 骨架 + TODO（不得作为长期手写实现维护）| 首次生成后由模块负责人复制到 `cpp/core/<m>/`；只有 `cpp/core/<m>/` 是手写并提交的唯一 Core 实现层 |
| 4a | TypeScript SDK `dist/ts/<m>/<SdkSurface>.ts` | 完整可用 | `.gitignore` |
| 4b | C++ SDK `dist/cpp_sdk/<m>/<SdkSurface>.{hpp,cpp}` | 完整可用 | `.gitignore` |
| 4c | PHP SDK `dist/php/<m>/<SdkSurface>.php` | 完整可用（仅显式 frozen compatibility） | `.gitignore` |
| 4d | Node.js SDK `dist/node/<m>/{addon.cc, <SdkSurface>.ts, binding.gyp}` | 完整可用（仅显式 frozen compatibility） | `.gitignore` |
| 4e | Java SDK `dist/java/<m>/{<SdkSurface>.java, jni.cc, pom.xml}`（若模块启用 `java` target） | 完整可用（仅显式 frozen compatibility） | `.gitignore` |
| 4f | Python SDK `dist/python/<m>/{<SdkSurface>.py, _ffi.py, pyproject.toml}`（若模块启用 `python` target） | 完整可用（仅显式 frozen compatibility） | `.gitignore` |
| 5 | WASM 导出清单 `dist/wasm/<m>/exports.cmake`（同 `binaryUnit` 合编时合并导出，RFC-0055） | 完整 | `.gitignore` |

### c8GeneratorRules [C8.2 Generator 强制规则]

**C8.2 Generator 强制规则**

- Generator 只写 `dist/` 下产物 + `cpp/c_api/ofsn_<m>.h`；禁止静默写入 `cpp/core/` 手写区或 `sdk/` 手写源目录。
- "完整可用"：调用方按 SDK 文档使用即可，无需额外修改产物；如发现 bug，应修 Generator 模板并重新生成，禁止直接编辑 `dist/`。
- Generator 必须校验 `idlVersion`；若 IDL 版本高于自身支持版本，必须 fail-fast，禁止降级兼容推测。
- Generator 必须由不可编辑的 reserved Foundation descriptor 区分全局接收面；普通 unit 的 identity、路径、IDL module 与 `ofsn_<unit>_*` prefix 必须同源。
- Generator 禁止解析 `.ofsl.ts`；禁止承担语义归一；禁止重写核心算法；禁止产出非确定性内容。
- 模板渲染输出必须确定性：同一 IDL + 同一模板版本 → 字节级一致（CI `--check`）；C++ SDK 模板依 IDL 6 维 `targetSupport` 默认对 `unsupported` 标 `[[deprecated]]` 并支持 `OFSL_SUPPRESS_TARGET_WARNINGS` / `OFSL_STRICT_TARGET_CHECK`（`RFC-0056`）。

引用：Generator 产出契约见 [`../spec-compiler/generator-contracts.md`](../spec-compiler/generator-contracts.md)；模板引擎选型（EJS）、受限子集、模板目录与命名见 [`../spec-compiler/template-engine.md`](../spec-compiler/template-engine.md)。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/core-ir-class-boundary: EmitIDLPass 必须剥离 Class B 字段且 IDL 禁含 _ 前缀或 Class C 语言绑定字段，services.*.functions 发布后只能末尾追加并输出 canonical UTF-8 JSON; bind=feature/core-c5-ir-class
- policy/core-sdk-dual-track: 默认 pipeline 只启用 ts 与 cpp_sdk target，Native 与 WASM 必须由同一份 C++ Core 编译且 Native 禁依赖 @openfsn/ofsl-runtime 或 WASM 产物; bind=feature/core-c6-sdk-paths
- policy/core-capi-design: 普通单元 C ABI 遵守 ofsn_<unit>_<action>、不透明句柄、ofsn_status_t 返回、显式 uint64_t 长度与 extern C 守卫，reserved foundation 禁生成 wrapper; bind=feature/core-c7-capi
- policy/core-generator-contract: Generator 只读 IDL 并写 dist/ 与 cpp/c_api/ofsn_<m>.h，禁改 cpp/core/、禁解析 DSL、高版本 idlVersion 必须 fail-fast 且渲染须字节级确定性; bind=feature/core-c8-generator

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/core-c5-ir-class: done: 无损承载 OFSL-Core §C5.2 IR 三类字段分类与 JSON 编码规范; type=doc; files=docs/architecture/spec-core/core-pass-sdk-capi-generator.md; tests=docs/architecture/spec-core/core-pass-sdk-capi-generator.md
- feature/core-c6-sdk-paths: done: 无损承载 OFSL-Core §C6.1–§C6.2 SDK 多路径分流与双轨并行规则; type=doc; files=docs/architecture/spec-core/core-pass-sdk-capi-generator.md; tests=docs/architecture/spec-core/core-pass-sdk-capi-generator.md
- feature/core-c7-capi: done: 无损承载 OFSL-Core §C7.1–§C7.2 C API 5 条核心规则与版本化符号约定; type=doc; files=docs/architecture/spec-core/core-pass-sdk-capi-generator.md; tests=docs/architecture/spec-core/core-pass-sdk-capi-generator.md
- feature/core-c8-generator: done: 无损承载 OFSL-Core §C8.1–§C8.2 Generator 五类产出契约与强制规则; type=doc; files=docs/architecture/spec-core/core-pass-sdk-capi-generator.md; tests=docs/architecture/spec-core/core-pass-sdk-capi-generator.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/spec-core-c5-c8-split: pass: 从 OFSL-Core.md 纯结构无损迁移 §C5–§C8 展开细则至 SpecV1 子文档，既有语义零变更且各自由子节控制在 2000 码点内; covers=policy/core-ir-class-boundary,policy/core-sdk-dual-track,policy/core-capi-design,policy/core-generator-contract; reviewed=OFSL-doc-engineer; datetime=2026-12-21T03:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active；已完成从 `OFSL-Core.md` §C5–§C8 的纯结构拆分。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

与 `OFSL-Core.md` 总纲协同作为 §C5–§C8 通用语义规则展开载体，后续如有批准修订再按受管流程同步。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成 C5–C8 细则无损迁移与 `SpecV1` P/F/T 绑定，语义与 `OFSL-Core.md` 原文完全一致。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1 | 2026-12-21 | 生效落地 `RFC-0055`/`0056`：补入按 `binaryUnit` 合编单 `.wasm` 与合并 `exports.cmake`、以及 C++ 6 维诊断宏投影边界。
- 1.0 | 2026-12-21 | 从 `OFSL-Core.md` 纯结构拆分创建本 `SpecV1` 子文档，无损承载 §C5–§C8 展开细则，既有语义零变更。
