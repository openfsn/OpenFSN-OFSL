---
id: ofsl-tooling-universal-0002-ofsc-v3-c-abi-consumer-guide
protocol: aiep@1.0
template: UniversalV1
type: doc.universal
status: active
module: _tooling
version: "1.2.0"
datetime: "2027-01-02T05:05:00+08:00"
---

# title [给 OpenFSN-OFSC 的 OFSL v3.0.0 纯 C ABI、零异常 Header-Only C++ SDK 与 API v2 交付消费说明]
> 要求：用一句话概括文档核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

面向 OpenFSN-OFSC 编译器与运行时团队，给出消费 OFSL `3.0.0` 纯 C ABI `1.0.0` 原生包、零 STL/零异常 Header-Only C++ SDK、`docs/api/base.api.json` v2 机器契约及 `2.25.1 -> 3.0.0` 迁移边界的唯一权威硬事实。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级实施方案入口（Plan0052） |
| `overview` | 目的、背景、目标读者与消费边界 |
| `mainContent` | OFSC 接入总览与核心消费路线 |
| `appendix` | 产物布局、纯 C ABI、零异常 SDK、API v2、网络闭包、多 DLL 权限域、迁移表与示例 |
| `references` | 相关架构规范与决策入口 |
| `currentStatus` | 当前阶段、目标与三端验证摘要 |
| `versionHistory` | 修订记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan0052 OFSL v3.0.0 零异常零 STL Header-Only C++ SDK、API Catalog v2 与 59 原生包纯 C ABI 闭环实施方案](../plan/0052-v3-header-only-cpp-sdk-api-v2-and-native-closure-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

让 OpenFSN-OFSC 维护者、代码生成后端与运行时工程师仅依据 OFSL `3.0.0` 已交付的原生/Web 包、纯 C ABI `1.0.0` 头文件、Header-Only C++20 SDK 与 `docs/api/base.api.json` v2 机器契约完成自动桥接生成、跨 CRT 链接、权限上下文绑定与三端部署，无需读取 OFSL 源码仓内部实现。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

依据 2026-12-30 批准的 `RFC-0064` 与 `Plan0052`，OFSL `3.0.0` 一次性废除 `2.25.1` 遗留的全部 `*_cpp_sdk_static.{lib,a}` 静态包装库、`OFSLError` 异常类及公开 C++ SDK 签名中的 STL 容器，统一以纯 C ABI `1.0.0` 为唯一原生二进制边界，并升级 `@openfsn/package-config@2.0.0` 与 `package-api.v2.schema.json` 以在包内 API 目录内联完整 C ABI、权限、资源生命周期与错误码契约。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OpenFSN-OFSC 编译器前端/后端工程师、Native/WASM 运行时维护者、构建系统集成工程师以及从 `base.api.json` v2 驱动零异常纯 C ABI 桥接生成的自动化工具与 AI 代理。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 OFSL `3.0.0` 原生/Web 交付布局、纯 C ABI `1.0.0` 二进制边界、零 STL/零异常 Header-Only C++ SDK、`base.api.json` v2 机器契约、7 个网络包依赖闭包、多 DLL 权限作用域约束及 `2.25.1 -> 3.0.0` 迁移对照。OFSC 侧专用语法映射与自身验收归 OFSC 仓 owner；`dist/*/2.25.1` 及历史冻结槽保持绝对只读。

## mainContent [正文]
> 要求：写出本文档的主体内容。必须围绕文档目的展开，至少包含核心事实、关键步骤、设计说明、决策依据、结论或可执行要求中的一种；不要只写占位句、泛泛背景或跳转到参考文档。

OFSC 消费 OFSL `3.0.0` 时遵循「**纯 C ABI `1.0.0` 为唯一原生二进制边界、Header-Only 零 STL/零异常为唯一 C++ SDK 消费面、`base.api.json` v2 为唯一机器元数据真源**」三项原则。各接入环节按以下索引查阅附录硬事实：

| OFSC 消费任务 | 关键结论 | 附录规范节 |
|---|---|---|
| 锁定三端交付目录 | `dist/{windows-x64,linux-x64,web}/3.0.0/`（59 原生包 / 61 Web 包）；`2.25.1` 冻结槽只读 | `artifactLayout` |
| 原生 CMake 与跨 CRT 链接 | 0 `*_cpp_sdk_static.{lib,a}`；`OFSL::<unit>` 直连纯 C ABI，Win 四 CRT 与 Linux `-fno-exceptions` 全通 | `pureCAbiBoundary` |
| 零 STL/零异常 C++ 包装 | `ofsn_cpp_sdk_base.hpp` + `ofsn_cpp_json.hpp`；全 `noexcept` + `Result<T>`/`Status` + P6 分配器 | `headerOnlyCppSdk` |
| 机读 API 目录生成桥接 | `schemaVersion: 2`（`package-api.v2.schema.json`）+ `fragments/part-*.api.json` 全量内联 C ABI/权限/资源/错误 | `apiCatalogV2`、`foundationContract` |
| 网络包闭包与头文件净化 | 7 个网络包闭合 `ofsl-network_capability` + `ofsl-network-runtime`；零 `ofstd_canonical_json.h` 泄漏 | `networkAndHeaderClosure` |
| 多 DLL 联合链接上下文 | `ofsn_context_t*` 归属各自 `binaryUnit` 物理 DLL（`RFC-0055`），严禁跨 DLL 传句柄 | `multiDllContextScope` |
| 从 `2.25.1` 升级至 `3.0.0` | 移除静态包装与 `OFSLError`/STL 签名，切至纯 C ABI / Header-Only 与 API v2 | `migrationMatrix` |

## appendix [附录]
> 要求：放置长 JSON、数据表、规范原文、代码块等不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### sealedV3Receipts [0.1 三端 dist/*/3.0.0 正式交付槽收据表]

三端本地正式固定槽状态均为 `stage: release`、`status: local-component-delivery`，均已封印验收就绪可供 OFSC 下游直接消费（`RG-Public` 公开发布与 `git push` 仍保持 `pending`）：

| 平台正式槽 | `sourceCommit` / `sourceCandidateId` | `delivery-receipt.json` (B / SHA-256) | `evidence/candidate-receipt.json` (B / SHA-256) | `evidence/installed.lock.json` (B / SHA-256) |
|---|---|---|---|---|
| `dist/windows-x64/3.0.0`（59 包） | `6d6c41a37c96793ef0694b044c5f7e96db209a2f` / `v300-win-final` | `34036` / `a3010317e110f81e813fd4a7935d7fd28e85f763bbd0c71b30a77405330148df` | `33622` / `c439fbe8080fe1b40749d5d073f207d65676db66ccebfe2af9dee1df63725ad2` | `38557` / `320d8fcdf38a9fcaed7fc58d019a78d9b2c9b7a6e2ae9d2e48463b26960b10d9` |
| `dist/linux-x64/3.0.0`（59 包 / 2,708 文件） | `d36f2a44d9f04dbfb3c6e2bc8be08f5380b3ee61` / `v300-linux-final` | `33921` / `216888bd0fa5354933cbd2a64000882eff61dc9f37c2a054d004ffe4d80a9d98` | `33507` / `7d248749855b0cac31f7386bc5756dc0552d6e1473fc90a3aeb10e3cb55a63f0` | `38442` / `a3c87e32e2a3f2e364f9b1c9d51c525d17de9fa70bdee6b9074161a6784d1214` |
| `dist/web/3.0.0`（61 包） | `6109167be337d1816b3c20912fe25aca68ea1a7d` / `v300-web-final` | `34406` / `2b438ae2c7b5cef87b929e399ed4977d04392b6e2e8764fe7561e5e8f5541a57` | `33992` / `16010bca944e521383bd2f372928608c2a59c8f75a60b97e4bc8267dc211bafa` | `41359` / `4a8701725389e08da7352bd44b3e4b6ad771b182d0edab0af199dc67078f93d1` |

历史 `2.25.1` 冻结槽全程字节未动：Win `cd70d26a3ca13e5f7d801fe94bd45e98ff3abaaf89c074716f70a24949200b39`、Linux `f26d39fa3a36fd58ca68809ca2105a26a483728e2028833713bdce8b3ea85b6d`、Web `967eb3fc06c985768fb93cc391b5ff7d4beadfa67caaa0118acd2bf8017e3822`。
### sealedV3Verification [0.2 三端 3.0.0 构建提速与全量门禁验收结果]

- **Windows（59 包）**：`node --test tests/release/v3NativeNoExceptionSmoke.test.mjs` **4/4 PASS / 0 skip**（Gate 1: 59 包/0 静态包装库/1748 头 0 禁词 0 悬空/58 API v2 2506 符号精确匹配/7/7 网络闭包；Gate 2: 59/59 C11；Gate 3: 58/58 C++20 `/EHs-c-`；Gate 4: 4/4 Windows CRT 矩阵 `/MT` `/MD` `/MTd` `/MDd`）；`openfsn.index.json` 7/7 槽回读 0 错。
- **Linux（59 包 / 2,708 文件）**：`d36f2a44` 仅较 `6d6c41a3` 增加 Unified CMake 单树构建提速改造，产品 C ABI/SDK/API v2 源码 0 差异；Unified 单树 4 次 CMake configure（1 棵 shared 主树 + 3 棵延迟静态库 `uri`/`regexp`/`process`）；`verify-v3-native-packages.mjs --platform linux` **3 门禁 `failureCount: 0`**（Gate 1: 59 包/0 静态包装库/1748 头/58 API v2 2506 符号/7/7 网络闭包；Gate 2: 59/59 GCC C11；Gate 3: 58/58 `g++ -std=c++20 -fno-exceptions`）；`openfsn.index.json` 8/8 槽回读 0 错。
- **Web（61 包）**：`6109167b` 仅较 `d36f2a44` 增加多目标 WASM 弹性超时预算，产品源码 0 差异；Unified 单树实测 **17m40s**（此前 1h43m，提速 ~6x），Emscripten configure 2 次（27.0s 主树 + 2.5s 隔离 OPFS 变体），support 包各打包 1 次；`check-sdk-purity` **60/60 PASS**；`84/84` `.wasm` 通过 `WebAssembly.validate`（默认 `ofsl_filesystem.wasm` 非 pthread 零污染 + 独立 `ofsl_filesystem_opfs.wasm`）；`59/59` Web API v2（2,759 符号、89/89 async `operationSymbols`、6 deferred、0 错）；`openfsn.index.json` 8/8 槽回读 0 错。
### artifactLayout [1. 交付产物布局与版本隔离]

OFSL `3.0.0` 按三端目标隔离交付；`2.25.1` 及更早历史冻结槽原封未动，严禁混用跨版本头文件、导入库或运行库。

| 目标平台 | 已封印正式固定槽路径（`stage: release`） | 交付包总数 | 核心交付内容 |
|---|---|---|---|
| Windows x64 | `dist/windows-x64/3.0.0/` | 59 原生包（58 功能包 + `ofsl-network-runtime`） | `openfsn_modules/openfsn/<pkg>/`、`archives/`、`delivery-receipt.json`、`evidence/` |
| Linux x64 | `dist/linux-x64/3.0.0/` | 59 原生包（58 功能包 + `ofsl-network-runtime` / 2,708 文件） | `openfsn_modules/openfsn/<pkg>/`、`archives/`、`delivery-receipt.json`、`evidence/` |
| Web / WASM | `dist/web/3.0.0/` | 61 Web 包（含 `ofsl-runtime`、`ofsl-consumer-kit`） | 纯净三槽 `ts/`、`js/`、`types/{default,web}/`、84 独立 `.wasm`、`docs/api/`、`delivery-receipt.json` |

- **正式固定槽封印就绪说明**：三端 `dist/{windows-x64,linux-x64,web}/3.0.0/` 本地正式固定槽（`stage: release`, `status: local-component-delivery`）均已封印并通过全部门禁验收，已就绪可供 OFSC 直接消费（精确收据表与门禁结果见本节首部 `sealedV3Receipts` 与 `sealedV3Verification`；`RG-Public` 公开发布与 `git push` 仍保持 `pending`）；`2.25.1`（Win `cd70d26a3ca13e5f7d801fe94bd45e98ff3abaaf89c074716f70a24949200b39` / Linux `f26d39fa3a36fd58ca68809ca2105a26a483728e2028833713bdce8b3ea85b6d` / Web `967eb3fc06c985768fb93cc391b5ff7d4beadfa67caaa0118acd2bf8017e3822`）及更早历史冻结槽全程字节未动、保持绝对只读。
- **原生包目录结构**：`openfsn_modules/openfsn/<pkg>/` 含 `openfsn.package.json`、`OFSL<Surface>Config.cmake`（如 `OFSLOfstdConfig.cmake`、`OFSLHTTPConfig.cmake`、`OFSLNetworkConfig.cmake`、`OFSLNetworkRuntimeConfig.cmake`、`OFSLConfigConfig.cmake`、`OFSLLanguageConfig.cmake`、`OFSLFilesystemConfig.cmake`）、`OFSL<Surface>ConfigVersion.cmake`、`OFSLRuntimeDependencies.cmake`、`include/`（纯 C ABI 头 + Header-Only C++20 头）、`lib/`（Win `.lib` 导入库或 Linux `.so`）、`bin/`（Win `.dll`）、`docs/api/base.api.json`（及 `fragments/part-*.api.json`）、`LICENSE` 与 `THIRD_PARTY_NOTICES`。

### pureCAbiBoundary [2. 纯 C ABI 1.0.0 唯一二进制边界]

- **零静态 C++ 包装库**：全仓 59 个原生包产出 `0` 个 `*_cpp_sdk_static.{lib,a}`、`0` 个 `OFSLError.hpp` 与 `0` 个 `.sources.json`。
- **直连纯 C ABI 目标**：`OFSL::<unit>` 为 `INTERFACE IMPORTED` 目标，直接链接对应单元的纯 C ABI 动态库/导入库（`OFSL_LINKAGE=shared`，`OFSL_C_ABI_VERSION="1.0.0"`），不再引入任何预编译 C++ 包装归档。
- **全矩阵跨 CRT 与无异常兼容**：Windows 消费者可在 `/MT`（Release）、`/MD`（Release）、`/MTd`（Debug）、`/MDd`（Debug）四象限及 `/std:c++20 /EHs-c- /W4 /WX /utf-8` 下直接链接同一份 `3.0.0` 纯 C ABI 动态库，零 CRT 冲突；Linux 消费者在 GCC/Clang `-std=c11` 与 `-std=c++20 -fno-exceptions -Wall -Wextra -Werror` 下全量通过。
- **C ABI 零破坏**：所有既有 `ofsn_*` 函数签名、`ofsn_status_t` 数值与 `ofsn_alloc`/`ofsn_free` 分配器契约保持 C ABI `1.0.0` 向后兼容。

### headerOnlyCppSdk [3. 零 STL / 零异常 Header-Only C++ SDK 用法]

全部生成的 C++ SDK 头文件均为 100% Header-Only，基于随包交付的两个共享底座头构建，严禁包含任何 STL 容器或异常头文件：

- **`include/ofsn_cpp_sdk_base.hpp`**：提供 `openfsn::Error`、`openfsn::Status`（`Result<void>`）、`openfsn::Result<T>`、`openfsn::Optional<T>`（配合 `openfsn::nullopt`）、`openfsn::Variant<Ts...>`（`holds<T>()`/`get_if<T>()`）、`openfsn::StringView`、`openfsn::ByteSpan`、`openfsn::RawBuffer`、`openfsn::String`、`openfsn::Bytes`、`openfsn::Array<T>`、`openfsn::Map<V>`、`openfsn::OfslContext` 与 `openfsn::CallbackScope`。
- **`include/ofsn_cpp_json.hpp`**：提供零 STL 零异常 Canonical JSON v2 编解码与公开 `openfsn::JsonValue` / `openfsn::JsonMember` / `openfsn::JsonBudget`，字节级对齐 Core/WASM，彻底替代原内部头 `ofstd_canonical_json.h`。
- **严格 P6 分配器守恒**：`RawBuffer`/`Bytes`/`String`/`Array`/`Map` 及两阶段输出辅助（`callBytesOutput`/`callStringOutput`/`callOptionalBytesOutput`）统一经 `ofsn_alloc`/`ofsn_free` 申请与释放跨界内存，绝不混用 `new/delete` 或宿主 `malloc/free`；OOM 通过 `.valid()` 与 `bool` 返回值显式暴露。
- **全 `noexcept` 错误处理**：所有公开方法与资源 `dispose()` 声明 `noexcept` 并返回 `openfsn::Result<T>` 或 `openfsn::Status`；调用方检查 `res.ok()` / `res.code()` / `res.error().name()` / `res.error().message()`，不再捕获 `OFSLError`。

### apiCatalogV2 [4. docs/api/base.api.json v2 完整机器契约]

OFSC 直接消费各包 `docs/api/base.api.json`（`schemaVersion: 2`，由 `@openfsn/package-config@2.0.0` 的 `schema/package-api.v2.schema.json` 约束）与分片 `fragments/part-*.api.json`（单文件超 32 KiB 自动分片），无需人工维护绑定表：

| 顶层 / 符号字段 | 机器契约语义 | OFSC 自动生成用途 |
|---|---|---|
| `base.api.json` + `includes[]` | 含 `schemaVersion: 2`、`package.{name,version}`、`bindings[]` 与分片索引 `includes[].{category,file}` | 先读 `base.api.json`，再按 `includes[].file` 合并全部 `symbols[]`（主目录 `symbols` 可为空） |
| `cAbi`（`method`/`function`） | 含 `cSymbol`、`header`（精确指向声明头文件，如 `ofsn_status_*` 指向 `include/ofsn_status.h`）、`prototype`、`contextParameterIndex`（`0` 或 `null`）、`parameters[]`、`returns`、`asyncKind`、`operationSymbols`、`deferredSymbols`、`resourceLifecycle` | 自动生成零异常纯 C ABI 声明、参数封送、两阶段缓冲探测、异步 operation 轮询/取数/取消/销毁与 RAII 资源绑定 |
| `permissions`（`method`/`function`） | 含可选 `authorizationRoute`、必填 `requires.all[]` 与条件权限 `requires.select.{parameter,field,cases[{value,all}]}` | 推导所需权限集合与 `ofsn_context_t*` 注入点 |
| `resource`（`kind: "resource"`） | 含 `cType`、可选 `cTag`、`createCSymbols[]`、`destroyCSymbol`、`ownerCleanupCSymbol` | 为句柄类型生成所有权转移与 `dispose()` 生命周期守卫 |
| `error`（`kind: "error"`） | 含 `module`、`cMacro`、`code`（整数） | 自动映射模块与全局错误码常量，不硬编码数值 |
| `targetSupport` | 声明六端四态（`supported/degraded/gateway/unsupported`）及非 `supported` 原因 | 驱动 OFSC 目标平台编译期校验与显式诊断 |

#### asyncKindContract [4.1 asyncKind 三态与 operationSymbols 硬约束]

- **`asyncKind === "async"`**：`cAbi.prototype` 必须与真实 `include/ofsn_*.h` 中以 `out_operation` 结尾的启动函数声明逐字符一致；`cAbi.returns.cDecls` 必须为 `["<handleType>** out_operation"]`（`returns.abiKind` 保留逻辑返回载体类型，异步 `parameters[]` 不包含 `out_operation`）；**必填 `cAbi.operationSymbols`**（必填 `handleType`、`stateType`、`poll`、`take`、`cancel`、`destroy`、`resultKind`［枚举 `void|bytes|string|json|nullable_json|scalar|resource|metadata_payload`］；可选 `payloadTake`［当 `resultKind === "metadata_payload"` 时提供第二段载荷读取符号］与 `nullableJson`［布尔，当 `resultKind === "nullable_json"` 时为 `true`］），且严禁同时出现 `deferredSymbols`。
- **`asyncKind === "deferred"`**：必填 7 符号 `deferredSymbols`（`start`、`requestTake`、`complete`、`poll`、`take`、`cancel`、`destroy`），严禁声明 `operationSymbols`。
- **`asyncKind === "sync"`**：严禁声明 `operationSymbols` 或 `deferredSymbols`。

### foundationContract [5. foundation 权威符号与全局错误码]

位于 `@openfsn/ofstd` 的 `foundation` 分片（`fragments/part-*.api.json`）完整导出底座 5 个纯 C ABI 符号（`cAbi.header` 精确指向各自直接声明头文件，不经 `#include` 传递误指聚合头 `include/ofsn_abi.h`）与 11 个全局错误码：

- **5 个纯 C ABI 公开方法**（`contextParameterIndex: null`，`permissions.requires.all: []`）：
  - `ofsn_capability_query`（`foundation.Capability.query`，`cAbi.header`: `include/ofsn_abi.h`）
  - `ofsn_random_fill`（`foundation.SecureRandom.fill`，`cAbi.header`: `include/ofsn_random.h`）
  - `ofsn_status_message_get`（`foundation.Status.message`，`cAbi.header`: `include/ofsn_status.h`）
  - `ofsn_status_name_get`（`foundation.Status.name`，`cAbi.header`: `include/ofsn_status.h`）
  - `ofsn_version_get`（`foundation.Version.get`，`cAbi.header`: `include/ofsn_abi.h`）
- **11 个全局错误码**（`kind: "error"`，`owner: "foundation.errors"`）：`OFSN_OK`（`0`）、`OFSN_ERR_NULL_PTR`（`-1`）、`OFSN_ERR_INVALID_ARG`（`-2`）、`OFSN_ERR_BUFFER_TOO_SMALL`（`-3`）、`OFSN_ERR_NOT_INITIALIZED`（`-4`）、`OFSN_ERR_NOT_SUPPORTED`（`-5`）、`OFSN_ERR_RESOURCE_EXHAUSTED`（`-6`）、`OFSN_ERR_BUSY`（`-7`）、`OFSN_ERR_TIMEOUT`（`-8`）、`OFSN_ERR_PERMISSION_DENIED`（`-9`）、`OFSN_ERR_INTERNAL`（`-999`）。

### networkAndHeaderClosure [6. 网络包依赖闭包与零内部头泄漏]

- **7 个网络消费包完整闭合**：以下 7 个原生包均已在 `openfsn.package.json` 的 `dependencies` 及各自 `OFSL*Config.cmake` 的 `find_dependency(...)` 中同时闭合 `@openfsn/ofsl-network_capability`（`OFSLNetworkConfig.cmake`）与 `@openfsn/ofsl-network-runtime`（`OFSLNetworkRuntimeConfig.cmake`）：
  - `@openfsn/ofsl-network-http`、`@openfsn/ofsl-network-quic`、`@openfsn/ofsl-network-server`、`@openfsn/ofsl-network-websocket`
  - `@openfsn/ofsl-network_dns`、`@openfsn/ofsl-network_tcp`、`@openfsn/ofsl-network_udp`
- **CMake 解析要求**：将同级解包目录 `openfsn_modules/openfsn/` 纳入 `CMAKE_PREFIX_PATH` 并设置 `-DOFSL_LINKAGE=shared`，`find_package(OFSLHTTP 3.0.0 EXACT REQUIRED CONFIG)` 会自动通过同级 `HINTS` 解析 `OFSLNetwork` 与 `OFSLNetworkRuntime`，并经 `ofsl_copy_runtime_dependencies(<target>)` 复制完整运行库闭包。
- **零内部头泄漏**：`@openfsn/ofsl-config`（`OFSLConfigConfig.cmake`）与 `@openfsn/ofsl-language`（`OFSLLanguageConfig.cmake`）及全部 58 功能包已彻底消除 `ofstd_canonical_json.h` 依赖，统一改用公开头 `ofsn_cpp_json.hpp`，静态扫描实现 0 悬空包含与 0 内部头泄漏。

### multiDllContextScope [7. 多 DLL 联合链接下 ofsn_context_t* 权限域边界]

依据 `RFC-0055` 的 `binaryUnit` 物理二进制边界，同一进程联合链接多个 OFSL 原生 DLL（如 `ofsl_network_server.dll` + `ofsl_network_tcp.dll`，或 `ofsl_filesystem.dll` + `ofsl_database.dll`）时必须遵守：

1. **权限上下文归属物理 DLL 实例**：每个独立 `binaryUnit` DLL 各自维护其上下文注册表；由 A 模块 DLL 创建的 `ofsn_context_t*` **不得跨物理 DLL 边界传入** B 模块 DLL 的 C ABI 函数，否则目标 DLL 会因未知上下文拒绝调用。
2. **多 DLL 场景精确绑定**：单进程同时调用多个物理 DLL 的受权接口时，OFSC 运行时须为每个目标物理 DLL 分别创建并销毁属于该 DLL 的 `ofsn_context_t*`（Windows 侧按目标 `HMODULE` 如 `GetModuleHandleA("ofsl_network_server.dll")` 与 `GetModuleHandleA("ofsl_network_tcp.dll")` 解析各自导出的 `ofsn_context_create_from_json`/`ofsn_context_destroy`；Linux 侧注意动态符号作用域隔离）。
3. **同 `binaryUnit` 内共享**：同一 `binaryUnit` 合并交付的单元（如 `ofsl_crypto` 4 合 1 或 `ofstd` 组合）共享同一物理库内上下文与句柄；跨 `binaryUnit` 只允许值传递（标量、字节、UTF-8 JSON）。

### migrationMatrix [8. 2.25.1 -> 3.0.0 破坏性变更迁移对照表]

| 变更维度 | `2.25.1` 旧形态（已废除） | `3.0.0` 新形态（唯一有效） | OFSC 必要迁移动作 |
|---|---|---|---|
| C++ 链接库 | 依赖 `*_cpp_sdk_static.{lib,a}`，强绑 CRT/STL ABI | 0 静态包装库；`OFSL::<unit>` 直连纯 C ABI `1.0.0` | 移除静态包装链接逻辑，统一 `-DOFSL_LINKAGE=shared` |
| 错误处理 | 抛出 `OFSLError : std::runtime_error` | 全 `noexcept`，返回 `openfsn::Result<T>` / `Status` | 移除 `try/catch`，改查 `res.ok()`/`code()`/`error()` |
| 字符串与字节 | `std::string` / `std::string_view` / `std::vector<uint8_t>` | `openfsn::String` / `StringView` / `Bytes` / `ByteSpan` | 切换值容器与视图，不再传入 STL 容器 |
| 集合与代数类型 | `std::vector` / `std::map` / `std::optional` / `std::variant` | `openfsn::Array` / `Map` / `Optional`（`nullopt`） / `Variant` | 替换容器与变体访问（`holds<T>()`/`get_if<T>()`） |
| 动态 JSON 与头 | 泄漏内部头 `ofstd_canonical_json.h` | 公开头 `ofsn_cpp_json.hpp` 与 `openfsn::JsonValue` | 移除内部头引用，改用公开头 |
| 编译器开关 | 依赖异常与固定 CRT | 兼容 Win `/EHs-c-` 四 CRT 及 Linux `-fno-exceptions` | 可在无异常与任意 CRT 下直接编译链接 |
| API 元数据目录 | `schemaVersion: 1`，缺 C ABI/资源/错误码详情 | `schemaVersion: 2`（`package-config@2.0.0`）全量内联 | 升级消费器读取 `schemaVersion: 2` 与分片 |
| Web / C ABI | Web 61 包纯净三槽与 C ABI `1.0.0` | 零破坏保持兼容 | Web 锁版升至 `3.0.0`，调用语义不变 |

### apiV2Sample [附录 A：base.api.json v2 典型符号片段（示意）]

以下脱敏示例严格符合修复后的 `package-api.v2.schema.json`，分两段展示 `asyncKind: "async"` 方法、`resource` 与 `error` 三类核心机读节点。

#### apiV2AsyncMethodSample [A.1 asyncKind=async 方法示例（ofsn_http_execute）]

```json
{"schemaVersion":2,"symbols":[{"id":"ofsl:network_http:method:network_http.HTTP:execute:ofsn_http_execute","kind":"method","name":"execute","owner":"network_http.HTTP","cAbi":{"cSymbol":"ofsn_http_execute","header":"include/ofsn_network_http.h","prototype":"ofsn_status_t ofsn_http_execute(const ofsn_context_t* context, const uint8_t* request, uint64_t request_len, const uint8_t* request_body, uint64_t request_body_len, const uint8_t* options, uint64_t options_len, ofsn_http_execute_operation_t** out_operation);","contextParameterIndex":0,"parameters":[{"name":"request","cName":"request","direction":"in","cDecls":["const uint8_t* request","uint64_t request_len"],"abiKind":"utf8_json","marshalKind":"buffer","logicalType":"HTTPRequest"},{"name":"requestBody","cName":"request_body","direction":"in","cDecls":["const uint8_t* request_body","uint64_t request_body_len"],"abiKind":"bytes","marshalKind":"buffer","logicalType":"bytes"},{"name":"options","cName":"options","direction":"in","cDecls":["const uint8_t* options","uint64_t options_len"],"abiKind":"utf8_json","marshalKind":"buffer","logicalType":"optional<HTTPExecuteOptions>"}],"returns":{"abiKind":"utf8_json","cDecls":["ofsn_http_execute_operation_t** out_operation"]},"asyncKind":"async","operationSymbols":{"handleType":"ofsn_http_execute_operation_t","stateType":"ofsn_network_http_operation_state_t","poll":"ofsn_http_execute_operation_poll","take":"ofsn_http_execute_operation_take_head_json","payloadTake":"ofsn_http_execute_operation_take_body_bytes","cancel":"ofsn_http_execute_operation_cancel","destroy":"ofsn_http_execute_operation_destroy","resultKind":"metadata_payload"}},"permissions":{"authorizationRoute":"legacy_literal","requires":{"all":["network.http.execute"]}},"bindings":[{"id":"c:network_http:ofsn_network_http.h","name":"ofsn_http_execute"},{"id":"cpp:network_http:HTTP.hpp","name":"openfsn::network_http::HTTP::execute"}]}]}
```

#### apiV2ResourceAndErrorSample [A.2 resource 与 error 符号示例]

```json
{
  "schemaVersion": 2,
  "symbols": [
    {
      "id": "ofsl:filesystem_io:type:FileHandle",
      "kind": "resource",
      "name": "FileHandle",
      "owner": "filesystem_io.FileHandle",
      "resource": { "cType": "ofsn_file_t", "cTag": "ofsn_file", "createCSymbols": ["ofsn_file_open", "ofsn_file_sync_open"], "destroyCSymbol": "ofsn_file_close", "ownerCleanupCSymbol": "ofsn_filesystem_io_owner_cleanup" },
      "bindings": [
        { "id": "c:filesystem_io:ofsn_filesystem_io.h", "name": "ofsn_file_t" },
        { "id": "cpp:filesystem_io:FilesystemIo.hpp", "name": "openfsn::filesystem_io::FileHandle" }
      ]
    },
    {
      "id": "ofsl:foundation:error:OFSN_ERR_PERMISSION_DENIED",
      "kind": "error",
      "name": "OFSN_ERR_PERMISSION_DENIED",
      "owner": "foundation.errors",
      "error": { "module": "foundation", "cMacro": "OFSN_ERR_PERMISSION_DENIED", "code": -9 },
      "bindings": [{ "id": "c:foundation:ofsn_status.h", "name": "OFSN_ERR_PERMISSION_DENIED" }]
    }
  ]
}
```

### cmakeAndCppSample [附录 B：零异常 C++20 与 CMake 消费示例（示意）]

示意，非规范；实际路径替换为解包后的 `openfsn_modules/openfsn/` 固定包目录（CMake 包名严格对应各包 `OFSL<Surface>Config.cmake`，如 `OFSLOfstd`、`OFSLHTTP`、`OFSLNetwork`、`OFSLNetworkRuntime`、`OFSLConfig`、`OFSLLanguage`、`OFSLFilesystem`）：

```cmake
cmake_minimum_required(VERSION 3.21)
cmake_policy(SET CMP0091 NEW)
project(OfscV3Consumer LANGUAGES CXX)
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(OFSL_LINKAGE shared)

find_package(OFSLOfstd 3.0.0 EXACT REQUIRED CONFIG HINTS "${OFSL_ROOT}/ofstd")
find_package(OFSLHTTP 3.0.0 EXACT REQUIRED CONFIG HINTS "${OFSL_ROOT}/ofsl-network-http")

add_executable(ofsc_consumer main.cpp)
target_link_libraries(ofsc_consumer PRIVATE OFSL::ofstd OFSL::network_http)
if(MSVC)
  target_compile_options(ofsc_consumer PRIVATE /std:c++20 /EHs-c- /W4 /WX /utf-8)
else()
  target_compile_options(ofsc_consumer PRIVATE -std=c++20 -fno-exceptions -Wall -Wextra -Werror)
endif()
ofsl_copy_runtime_dependencies(ofsc_consumer)
```

```cpp
#include "ofsn_cpp_sdk_base.hpp"
#include "Version.hpp"
#include "HTTP.hpp"

int main() noexcept {
  const auto ver = ::openfsn::foundation::Version::get();
  if (!ver.ok() || ver->outVersion == 0U) return 1;
  const auto parsed = ::openfsn::network_http::HTTPURL::parse("https://example.com/api?v=3");
  if (!parsed.ok()) return static_cast<int>(parsed.code());
  return 0;
}
```

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

- ISO/IEC 9899 (C11 ABI 边界规范)、ISO/IEC 14882 (C++20 `noexcept` 规范)、JSON Schema Draft 2020-12

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

- [RFC-0064 v3.0.0 零异常零 STL Header-Only C++ SDK 与 API Catalog v2 决策](../../rfc/RFC-0064-v3-header-only-zero-stl-cpp-sdk-and-api-v2.md)
- [SPEC-CAPI C ABI 稳定边界规范](../../architecture/SPEC-CAPI.md)
- [SPEC-SDK 跨语言 SDK 规范](../../architecture/SPEC-SDK.md)
- [package-api.v2.schema.json](../../../packages/package-config/schema/package-api.v2.schema.json)
- [OFSL 开源包消费者手册（历史 2.x 基线）](../../root/universal/0004-ofsl-package-consumer-handbook.md)

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active（1.2.0：Win/Linux/Web 三端 dist/*/3.0.0 本地正式交付槽［stage: release, status: local-component-delivery］均已封印并通过全部门禁验收，已就绪可供 OFSC 直接消费；RG-Public 公开发布与 git push 仍保持 pending）

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

为 OpenFSN-OFSC 提供与三端已封印 dist/{windows-x64,linux-x64,web}/3.0.0/ 正式固定槽、package-api.v2.schema.json 及真实 *Config.cmake 100% 一致的权威消费基线与 SHA-256 收据校验依据。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Win（`dist/windows-x64/3.0.0`，59 包，`6d6c41a3` / `v300-win-final`，`delivery` `a3010317...`，`v3NativeNoExceptionSmoke` 4/4 PASS、7/7 槽 0 错）、Linux（`dist/linux-x64/3.0.0`，59 包 / 2,708 文件，`d36f2a44` / `v300-linux-final`，`delivery` `216888bd...`，Unified 4 次 configure、3 门禁 0 错、8/8 槽 0 错）与 Web（`dist/web/3.0.0`，61 包，`6109167b` / `v300-web-final`，`delivery` `2b438ae2...`，Unified 17m40s 提速 ~6x、purity 60/60、84/84 `.wasm`、59/59 API v2、8/8 槽 0 错）三端本地正式槽均已封印就绪可供 OFSC 消费，完整收据表见 `sealedV3Receipts`；`2.25.1` 冻结槽字节未动，`RG-Public` 与 `git push` 仍 `pending`。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.2.0 | 2027-01-02 | 回填 Win/Linux/Web 三端 `dist/{windows-x64,linux-x64,web}/3.0.0/` 本地正式交付槽（`stage: release`, `status: local-component-delivery`）精确 `sourceCommit`、`sourceCandidateId`、bytes 与 SHA-256 收据表（含 `delivery-receipt.json`、`candidate-receipt.json`、`installed.lock.json`）、全量验收结论及 Unified CMake 单树构建提速实测，标明三端本地正式槽均已就绪可供 OFSC 消费（`RG-Public` 与 `git push` 仍 `pending`）。
- 1.1.0 | 2027-01-01 | 同步独立终审 P0-2/P2-1/P2-2 与 P1-2：将 CMake 示例包名修正为 `OFSLOfstd` 并核对全文 `*Config.cmake` 名称一致；更新 `apiCatalogV2` 与 `apiV2Sample`，准确说明 `asyncKind === "async"` 的 `out_operation` `cAbi.prototype`、`returns.cDecls` 与必填 `operationSymbols` 并对齐 `package-api.v2.schema.json`；明确 `foundation` 的 `ofsn_status_*` 指向 `include/ofsn_status.h` 及三端 `dev-3.0.0` 落盘刷新边界。
- 1.0.0 | 2026-12-31 | 初版：创建面向 OpenFSN-OFSC 的 OFSL `3.0.0` 纯 C ABI `1.0.0`、零 STL/零异常 Header-Only C++ SDK、`base.api.json` v2 机器契约、网络依赖闭包、多 DLL 上下文域与 `2.25.1 -> 3.0.0` 迁移指南。
