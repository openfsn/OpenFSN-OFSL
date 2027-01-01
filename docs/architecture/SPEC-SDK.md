---
id: ofsl-architecture-spec-sdk
type: doc.spec
protocol: aiep@1.0
template: SpecV1
status: active
module: docs
version: "1.30"
datetime: "2026-12-21T12:30:00+08:00"
---

# title [SPEC-SDK：双轨标准库 SDK 生成、资源生命周期与 WASM 消费交付规范]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**版本**：V1.13
**地位**：本文规范 active TypeScript/C++ SDK 与 multi-wasm。active target 为 `ts` / `cpp_sdk`；C ABI / Native / WASM always-emit，JS 由 TS 派生。RFC-0029 / Plan0041 的 target 退役决策与历史 receipt 保留；当前禁止兼容入口、alias、fallback 或 `includeFrozen`。
**前置阅读**：`OFSL-Architecture.md`（主文档）+ `OFSL-Core.md` §C3 / §C6 / §C8 + `SPEC-CAPI.md` + [`spec-compiler/sdk-target-registry.md`](spec-compiler/sdk-target-registry.md)（注册表 SSOT）。

---

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 本规格的系统介绍、目标读者和地位 |
| `scope` | 本规格涵盖与不涵盖的内容边界 |
| `requirements` | 多路径 SDK 与 WASM 编译的章节速查索引 |
| `principles` | §13.5–§13.7 多路径 SDK 与 WASM 编译完整规范条款 |
| `structuredRules` | 可审计的 SDK / WASM 硬约束 |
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

规定双轨 SDK 路径、资源生命周期、纯净三槽布局、Web 编译期报错、O2 dispose 分派与跨语言一致性；target 以 `modules.json` / `sdk-targets.json` 为准，退役按 RFC-0029 / Plan0041。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

同一 C++ Core 经 Native / WASM 双轨交付；active `ts` / `cpp_sdk`，`js` 从 `ts` 派生，SDK 只包装 ABI。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

面向 SDK、Generator、模块维护者与审查者；前置阅读见文首，字段与权限规则见对应 SPEC。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 active TS/C++ SDK、C ABI/WASM、三槽交付布局、多实例隔离与 registry 一致性；C API/错误见 `SPEC-CAPI`，Runtime/PAL 见 `SPEC-Runtime-PAL`，Generator 见 `SPEC-Compiler`，IDL 见 `SPEC-IDL-IR`，命名见 `SPEC-Repo §10`。
## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

**涵盖**：active SDK（`ts`/`cpp_sdk`；C ABI/Native/WASM always-emit；`js` 由 `ts` 派生）、纯净三槽与四条件 `exports`、WASM 加载与 multi-wasm（异常/导出/内存/双指针）、跨模块值组合、C++ SDK 与 `ofsn_context_t` 接线（见 `SPEC-Runtime-PAL`）。

**不在本文**：C API/错误→`SPEC-CAPI`；Runtime/PAL→`SPEC-Runtime-PAL`；Generator→`SPEC-Compiler`；IDL→`SPEC-IDL-IR`；命名全表→`SPEC-Repo §10`。
## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

| § | 标题 | § | 标题 |
|---|---|---|---|
| 13.5 | SDK 路径分流、平台扩展与单元组合 | 13.6.3–13.6.7 | WASM 内存/双指针/红线/跨模块/异步回调 |
| 13.5.1–13.5.2 | TS WASM 加载与资源 owner 生命周期 | 13.6C–13.6D | C++ SDK 与注册表一致性清单 |
| 13.6.0–13.6.2 | multi-wasm 隔离/异常/导出符号 | 13.7–13.9 | 源码组织、v2 投影、纯净三槽与 O2 dispose |

上述条款正文见 `principles` 节。
## principles [多路径 SDK 与 WASM 编译细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

本节定义 active TS / C++ SDK、multi-wasm、纯净三槽与 registry 规则；源码组织见 `SPEC-Repo §13`。

### sdk-path-split [13.5 SDK 路径分流总览]

OFSL SDK 按运行宿主严格分流，不互通运行时：

| SDK | 后端 | Generator 关键产出 | 运行时依赖 |
|---|---|---|---|
| **TS SDK** `@openfsn/ofsl-<sdk-module>` | WASM（multi-wasm；按 `binaryUnit` 独立 `.wasm`） | 纯净三槽（`ts/`、`js/`、`types/{default,web}/`） | `@openfsn/ofsl-runtime`（线性内存/句柄/import 注入） |
| **C++ SDK** | Native（纯 C ABI 动态/导入库，废除 `*_cpp_sdk_static`） | 100% Header-Only `<SdkSurface>.hpp` + `ofsn_cpp_sdk_base.hpp` / `ofsn_cpp_json.hpp` | 无（零 STL / 全 `noexcept` RAII 直调纯 C ABI `1.0.0`） |

active Generator target 仅为 `ts` / `cpp_sdk`；旧语言标识不得重新登记。

### sdkPlatformExtension [13.5.0 SDK 平台扩展与消费者透明]

RFC-0007 固定“统一生成 SDK + OFSL-owned Provider”边界。Generator MUST 为已启用 target 产出完整门面和 Provider / Native 资产接线，消费者 MUST NOT 编写平台判断或底层 adapter。

| 层级 | 允许 | 禁止 |
|---|---|---|
| 生成 SDK | 包装 IDL、初始化 Runtime/Native 资产、调用确定性 Provider resolver | 各语言重写 TCP/UDP 或其它缺失能力 |
| Runtime/PAL Provider | 封装宿主 API、Host Bridge、Direct API 或受控 Gateway | 改变 Core 业务语义、泄露内部 handle 到 IDL |
| 消费者配置 | 统一配置资源 URL、Gateway endpoint、凭据提供器与 provider mode | 按 Web/Native 分别接线实现 |
| 能力诊断 | 暴露实际 provider mode、capability 与结构化失败原因 | 用 `supported=true` 隐藏代理/降级语义 |

默认 `auto` Provider resolver MUST 按 RFC/SPEC 固定顺序执行并有向量测试；P15 禁止依异常文本或调用结果猜测意图。

### sdkModuleComposition [13.5.0A SDK 模块与契约单元组合]

RFC-0008 固定“能力族 → SDK 模块 → 契约单元”模型。SDK 只能使用 `ofsl/registry/modules.json.sdkCompositions` 的显式有序清单；active `ts` / `cpp_sdk` 生成 façade，禁止目录发现与第二 registry/版本源。每契约单元独立拥有单 `.ofsl.ts`、service、`idlModule`、IR、IDL 与 C ABI；WASM 与原生库按 `binaryUnit` 编译，同 `binaryUnit` 内可受控共享实例与句柄，跨 `binaryUnit` 禁调用 C ABI 或共享 resource handle；扩展 SDK 独立版本化、测试与交付，只能通过值类型依赖基础 SDK。

OFSTD 显式组合 reserved `foundation` 与普通 units；跨 unit/实例仅传固定宽度标量、pointer+length 或 Canonical JSON，门面名不产生第二 ABI。Network server 的 `local|gateway|auto` 与 `requestedPlacement`/`actualPlacement`/`provider`/`endpoint` 跨 target 一致；Standard Web 对 `local` 返回 unsupported，禁静默换位。

### scalarNamedResult [13.5.0B fixed scalar、named enum 与 named result]

RFC-0014 的 fixed scalar、named enum 与显式 out 只做无损宿主载体转换。active `ts`/`cpp_sdk` 隐藏 C out-pointer；含显式 out 的方法返回生成的 PascalCase `<MethodName>Result`，字段名与顺序严格等于 IDL 尾部 out 参数，禁 tuple/匿名 map/数组/JSON fallback。

| IDL 类型 | TS SDK | C++ SDK |
|---|---|---|
| `bool` | `boolean` | `bool` |
| `int8`/`int16`/`int32`/`uint8`/`uint16`/`uint32` | 范围校验 `number` | 对应定宽整型 |
| `int64`/`uint64` | `bigint` | `int64_t`/`uint64_t` |
| `float32`/`float64` | 有限 `number` | `float`/`double` |
| named enum | string literal union 与生成常量对象 | `enum class` |

进入 C ABI 前须校验范围与枚举成员闭集；仅 C API 返回 `OFSN_OK` 时构造 `<MethodName>Result`，失败不返回部分对象；TS/WASM 临时槽位经 `ofsn_alloc`/`ofsn_free` 管理，SDK 不重算 Core 结果。

### ts-wasm-loading [13.5.1 TypeScript SDK WASM 加载约定]

- `@openfsn/ofsl-runtime` 统一管理 `.wasm` 加载与线性内存，SDK 包装类禁止自实现内存管理。
- TS SDK 业务方法暴露为 `async` 返回 `Promise<T>`。
- 复合类型经 UTF-8 JSON 跨 WASM 边界，由 Runtime 编解码；依 RFC-0009，composite 内 `bytes` 用 canonical Base64、`int64`/`uint64` 用规范十进制字符串并按 expected IDL type 严格解码，不改变顶层 `bytes`/`int64`/`uint64` 映射或 C ABI。
- `OFSLError` 由 `@openfsn/ofsl-runtime` 导出，固定 4 字段 `module/code/name/message`（`name` 来自 `ofsn_status_name`，`network_server` 监听失败另附只读 `route`），禁 SDK 自建映射。
- 多模块组合按 `binaryUnit` 加载与缓存单 `.wasm` 实例，跨 `binaryUnit` 实例仅值传递（bytes/JSON 或 `v2.22` `RFC-0054` 流），禁传句柄。

### sdkResourceOwnerLifetime [13.5.2 active SDK resource owner 生命周期边界]

| 维度 | active target 规则 |
|---|---|
| owner identity | 同 owner 创建的 resource 共享按对象身份区分、单调 live→dead 的 owner token；不同 owner 不得共享 token |
| owner close | 下穿前标 dead 并清空本地 handle；TS 首个清理错抛 `OFSLError(first_error)`，C++ 返回 `openfsn::Status(first_error)`，owner 永久 dead，重复 close 幂等成功 |
| resource close | 成功后标 closed 并清空 handle/token，重复 close 本地幂等；一般失败保 live；`resourceCompanion` destroy 按 DSL 显式 `throws` 终态错误由 TS 抛出或由 C++ `Status` 返回并永久 closed，鉴权/前置未声明全局错保 live；终态后不再下穿 |
| 本地拒绝 | dead owner / closed resource / wrong-owner：TS 抛 `OFSLError`（`code=-4`），C++ 返回 `openfsn::Status`/`Result<T>`（`code=-4`），owner dead 后 C 调用计数为 0 |
| 实例隔离 | Native 动态库与各 `binaryUnit` `.wasm` 实例独立 context/registry/token；同 `binaryUnit` 可受控共享，跨 `binaryUnit` 禁传 resource（`RFC-0055`） |

C++ 用 `noexcept` RAII，TS resource 仅显式 destroy 与 `Symbol.asyncDispose`/`Symbol.dispose`（§13.9），无 SDK finalizer；`OfslWasmModule.teardown()` 见 RFC-0032。

### wasm-isolation [13.6.0 `binaryUnit` 物理隔离（RFC-0055 修订，强制）]

| 规则 | 内容 |
|---|---|
| 一 `binaryUnit` 一 `.wasm` | 按 `modules.json` 的 `binaryUnit` 编译单 `.wasm`/原生库（如 `ofsl_crypto` 合编 4 单元、`ofsl_filesystem` 合编 4 单元）；同 `binaryUnit` 共享单实例与受控句柄，跨 `binaryUnit` 禁合并与传句柄 |
| 跨 `binaryUnit` 只传值 | 跨 `binaryUnit` 组合仅复制标量、pointer+length 或 Canonical JSON（或 `v2.22` `RFC-0054` 流）；禁跨 `binaryUnit` 传句柄/指针 |
| Runtime 静态链入 | `ofsn_alloc`/`ofsn_free`、`ofsn_alloc.h` 四件套、`ofsn_security_limits.h`、`ofsn_log_*`、`ofsn_random_bytes`、`ofsn_status_*` 静态链入各 `binaryUnit` |
| 按 `binaryUnit` 缓存与校验 | `@openfsn/ofsl-runtime` 按 `binaryUnit` 缓存单实例与独立 `MemoryArena`，`wasmAssetIdentity` 校验同 `binaryUnit` 多单元共用同一 `.wasm` 资产身份 |

### wasm-exceptions [13.6.1 Emscripten 异常处理（必须显式开启）]

WASM 编译与链接须启用 `-fexceptions` 与 `-sDISABLE_EXCEPTION_CATCHING=0`；禁止以 `-fno-exceptions` 编译含 C API 边界函数的翻译单元。

### wasm-exports [13.6.2 WASM 导出符号列表（Generator 强制产出）]

Generator 须从 IDL 与 Runtime 需求产出 `dist/wasm/<module>/exports.cmake`（同 `binaryUnit` 合编时按 `binaryUnit` 合并导出符号清单，RFC-0055）并注册 `getValue`/`setValue`，禁止手动维护。`_malloc`/`_free` 仅保留给 `@openfsn/ofsl-runtime` 私有底层实现，C API buffer MUST 经 `ofsn_alloc`/`ofsn_free`。

### wasm-memory [13.6.3 WASM 跨边界内存传递模板]

- `mem.alloc`/`mem.free` 仅经 `MemoryArena` 调用 `ofsn_alloc`/`ofsn_free`，禁直调 `wasm.exports._malloc`/`_free`。
- 长度槽位按 `uint64_t` 分配 8 字节，用 `mem.readU64`（返回 `bigint`，禁 `readU32` 截断）与 `BigInt` 字面量传递 `out_cap`/长度。
- `call()` 作用域结束释放全部临时 buffer，禁提前释放。
- 输出遵守两阶段协议（Probe 得 `out_len` → 分配写入；遇 `OFSN_ERR_BUFFER_TOO_SMALL` 按新 `out_len` 扩容重试至多一次），禁固定 `out_cap` 单次调用。

### wasm-double-ptr [13.6.4–13.6.7 双指针、红线、跨模块与异步回调]

- **双指针 ctx（13.6.4）**：`create()` 槽位按目标指针宽（wasm32 4B / wasm64 8B），句柄在 `destroy()` 前有效且禁跨实例传递。
- **红线与跨模块（13.6.5–13.6.6）**：可测红线见 `policy/wasm-redline`；跨模块仅通过值（`Uint8Array`/JSON）传递，不得共享线性内存或传句柄。
- **异步 callback（13.6.7）**：v1 锁定 `attributes.async: false`；v2 由 `@openfsn/ofsl-runtime` 封装 `addFunction` 注册，JS 侧 `userdata` 为数字 ID（禁跨实例），callback 内须经 `mem.readUtf8(ptr, len)` 读结果。

### cpp-sdk [13.6C C++ SDK（100% Header-Only 零 STL 零异常，RFC-0064）]

保留 `cpp_sdk` active target（`openfsn::<namespace>::<Class>` OOP/RAII 体验），依 `RFC-0064`（v3.0.0）全面重构为 **100% Header-Only、零 STL 容器、零 C++ 异常（全 `noexcept`）** 的纯 C ABI 封装，彻底废除全部 `*_cpp_sdk_static.{lib,a}` 静态包装库与 `OFSLError : std::runtime_error` 异常类（不留兼容层/alias/fallback）：

- **零异常与零 STL**：所有公开方法与 RAII 析构/移动均声明 `noexcept`（析构吞错），非零 `ofsn_status_t` 通过 `openfsn::Result<T>`/`openfsn::Status` 携带 `openfsn::Error` 返回，严禁 `throw` 及在公开签名中出现任何 STL 容器（`std::string`/`std::vector`/`std::map`/`std::optional`/`std::variant`/`std::shared_ptr`/`std::function`/`std::runtime_error`），兼容 `-fno-exceptions` 与 `/EHs-c-`。
- **统一底座头（禁露内部头）**：底座头固定为 `ofsn_cpp_sdk_base.hpp`（`openfsn::Error` / `Result<T>` / `Status` / `String` / `Bytes` / `Array<T>` / `Map<V>` / `Optional<T>` / `Variant<Ts...>` / `StringView` / `ByteSpan`，动态内存全部基于 `ofsn_alloc`/`ofsn_free` 严守 P6）与 `ofsn_cpp_json.hpp`（零 STL Canonical JSON v2 + `openfsn::JsonValue`），**严禁暴露 `ofstd_canonical_json.h`**；头文件须带 `#pragma once` 守卫并对接 `cpp/c_api/ofsn_<m>.h`。
- **纯 C ABI 唯一二进制边界**：全部 59 个原生包仅交付纯 C ABI `1.0.0` 动态/导入库（`OFSL::<unit>` 直连纯 C ABI 目标），解除 Windows `/MT`/`/MD` Debug/Release 与编译器 STL ABI 耦合，跨 ABI buffer 严守 `ofsn_alloc`/`ofsn_free`（P6），不依赖 `@openfsn/ofsl-runtime`。

### consistency-checklist [13.6D 注册表已启用路径一致性检查清单]

| 维度 | active `ts` / `cpp_sdk` 要求 |
|---|---|
| 类名/方法 | OpenFSN canonical `<SdkSurface>`；方法名、参数顺序与返回语义跨路径一致 |
| 构造/析构 | TS `static async create()` / `destroy()` + §13.9 `dispose` 符号；C++ 构造 / `noexcept` RAII；禁 finalizer 或 `close` 别名 |
| 错误/异步/内存 | TS 维持 4 字段 `OFSLError` 零变化；C++ 零异常 `openfsn::Result<T>`/`Status` + 4 字段 `openfsn::Error`；TS 全 `async`，C++ 同步 `noexcept`；跨 C ABI buffer 走 `ofsn_alloc`/`ofsn_free` |
| 注册表 | 路径须在 `sdk-targets.json` 登记且模块已启用，禁手写未登记路径 |

### sdk-source-organization [13.7 SDK 源码组织与注释规范]

遵循 `SPEC-Repo §13` 与 `policy/sdk-class-file-first`：active TS/C++ 使用 PascalCase canonical 类、一类一文件（C++ 为 100% Header-Only 单 `.hpp`，不再生成 `.cpp` 与静态包装库）、简体中文注释。

### v2PublicProjection [13.8 v2 accepted public projection 与 target 边界]

active target 为 `ts`/`cpp_sdk`，C ABI/Native/WASM always-emit，JS 由 TS 派生；RFC-0029 / Plan0041 已退役旧 target 与兼容入口，禁恢复 alias/fallback/`includeFrozen`。

v2.0.0 起公开投影来自同一 frozen IDL 与唯一 metadata：C++ namespace 为 `openfsn::<owner path>`，C symbol 由 `publicSubject`/`publicVerb` 机械生成（`ofsn_<subject>_<verb>`，subject-only 限 accepted one-shot），禁从目录/模块猜名或加兼容 shim。依 `RFC-0064`（v3.0.0），C++ 表面切换为 100% Header-Only 零 STL 零异常并废除 `*_cpp_sdk_static` 与 C++ `OFSLError`；C ABI `1.0.0` 及 TS/WASM 侧 `OFSLError` 与公开接口保持零变化。TS/JS 不暴露 allocator，WASM glue 仅 package-private 使用 `ofsn_malloc/calloc/realloc/free` quartet（禁留 `ofsn_alloc` alias）。`logger` 唯一可移植面为 `openfsn::logger::Logger::write(LogRecord)`，`ofsn_log_set_sink`/`ofsn_log_emit` 保持独立 `native_runtime_abi`。

### threeSlotAndTargetSupport [13.9 纯净三槽、6 维平台诊断与 O2 dispose（RFC-0040/0042/0046/0056）]

1. **纯净三槽（RFC-0042 / RFC-0040）**：TS/JS SDK 包产物按 **`ts/`**、**`js/`**、**`types/{default,web}/`** 物理分离，严守红线 14：
   - **`ts/`**：纯 `.ts`（`moduleResolution: "Bundler"`），保持完整原始参数与真实 `Promise<T>` 返回类型（**不含** Web 锁死 `this` 约束，保护 `openfsn-src` Native/Node 直连消费者；WASM Core 返回 `-5` `OFSN_ERR_NOT_SUPPORTED` 兜底）；零相对 `.js` 导入（允许 `new (?:globalThis\.)?URL('.../*.wasm.js', import.meta.url)`）、零 `.d.ts`/`node:*`。`foundation/tsconfig.json.ejs` 须含 `"types": []`。
   - **`js/`**：纯 `.js` ESM（由 `tsc` 编译 `ts/` 仅重写相对 `.js` 派生），**保留 Emscripten `.wasm.js` glue**（供 `@openfsn/ofsl-runtime` `await import(moduleUrl.href)`，部分修订 `RFC-0033` 并同步 `relocateWasmUrls` 正则）；零 `.ts`/`.d.ts`/Node/CJS。
   - **`types/{default,web}/`**：纯 `.d.ts`；`types/default/` 由 `tsc` 产出，**`Assets.d.ts` 与 support `.d.ts` 统一归入 `types/{default,web}/`**（禁入 `ts/`/`js/`）；`types/web/` 确定性注入 `this: OfslWebUnsupported<"<module>.<method> 不支持 Web 目标：<webReason>">` 并**保留原返回类型**（TS `5.9.3` 对零参/多参均报 `TS2684` 且保 `Parameters<>`）。
2. **6 维平台合同与 C++ 编译期诊断（RFC-0056 / RFC-0064）**：`@ofsl.target_support` 覆盖 `windows`/`linux`/`macos`/`web`/`android`/`ios` × `supported`/`degraded`/`gateway`/`unsupported`（`package-api.v2.schema.json` 双读兼容 v1/v2 并内联完整 C ABI 元数据 + `check-target-support-matrix.mjs` 强 SSOT）。TS/Web 延续 `types/web/` `TS2684` 阻断且 `OFSLError` 与公开接口零变化；C++ SDK 基于平台宏（`_WIN32`/`__EMSCRIPTEN__`/`__ANDROID__`/`__APPLE__`+`TARGET_OS_IPHONE`/`__linux__` 或 `OFSL_TARGET_PLATFORM`）**默认仅对 `unsupported` API 标 `[[deprecated("unsupported on <target>: <reason>")]]`**（`degraded`/`gateway` 不加），提供 `OFSL_SUPPRESS_TARGET_WARNINGS` 防 `-Werror` 误杀与 `OFSL_STRICT_TARGET_CHECK` 升编译错误，全端运行时保留 `-5` 兜底。
3. **四条件 `exports` 与多单元路径（RFC-0040）**：单模块根入口 `<RootEntry>` 为 `<SdkSurface>.{d.ts,js,ts}`（仅组合包 `@openfsn/ofstd` 用 `index.{d.ts,js,ts}`）；组合包（`ofstd`/`network`）`./<unit>` 对齐 `./{types/web,types/default,ts,js}/units/<unit>/<SdkSurface>.{d.ts,ts,js}`，`./<unit>/types` 对齐 `./{types/web,types/default,ts,js}/units/<unit>/<SdkSurface>Types.{d.ts,ts,js}`（无 `*Types` 如 `foundation` 不生成）。`exports` 四条件固定：`"ofsl-web"` 与 `"browser"` → `{"types":"./types/web/...","default":"./js/..."}`；`"openfsn-src"` → `"./ts/..."`（同步 `tsSdkRuntimeArtifacts.mjs`）；`"default"` → `{"types":"./types/default/...","default":"./js/..."}`。`openfsn-package.v1` `directoryRoots` 增 `web.types`，`package-api.v1` `SYMBOL_FIELDS` 增可选 `targetSupport`；负向 `tsc` 覆盖锁定 `5.9.3`（`peerDependencies >=5.8.3`）。
4. **O2 严格 `dispose` 分派（RFC-0046 / RFC-0042）**：废弃 `[Symbol.dispose ?? Symbol.for(...)]()`（触发 TS `5.9.3` `TS2850` 丢失 `.d.ts` `unique symbol` 签名）。按 `dispose()` 返回类型分派真实类方法——异步 `Promise<void>`（全 v2 WASM 资源类）生成 `async [Symbol.asyncDispose](): Promise<void>`，纯同步 `void` 生成 `[Symbol.dispose](): void`；并以类局部 `static {}` 在 `this.prototype` 定义 `Symbol.for(...)` fallback；`tsconfig` `lib` 仅配 `["ES2022", "ESNext.Disposable"]`（禁加 `DOM`）。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### wasmAndMultiWasm [WASM 与 multi-wasm]

- policy/path-split-native: WASM 路径仅用于浏览器与同构 TS SDK；C++ SDK 走 Native 且禁复用 WASM；active `ts`/`cpp_sdk` 业务方法签名一致; bind=feature/path-split
- policy/ts-wasm-runtime: TS SDK 业务方法一律 async、内存由 `@openfsn/ofsl-runtime` 管理、错误统一 4 字段 OFSLError（`ofsn_status_name` 填充），禁 SDK 自建内存或错误映射; bind=feature/ts-sdk
- policy/sdk-composite-special-leaf-wire: 所有启用 SDK target 须按 RFC-0009 对 composite 内 bytes/int64/uint64 编解码 canonical Base64/十进制字符串并严格校验，普通 string 与顶层 ABI 不变; bind=feature/ts-sdk,feature/consistency-checklist
- policy/sdk-platform-extension-transparent: 启用 target 的生成 SDK 自动接线 OFSL-owned Provider 或 Native 资产，消费者禁写平台 adapter；Provider 暴露实际 mode/capability; bind=feature/sdk-platform-extension
- policy/sdk-module-contract-manifest: SDK 组合多契约单元须用显式有序清单；按契约单元独立 `.ofsl.ts`/service/IR/IDL/C ABI，按 `binaryUnit` 独立 WASM（同 `binaryUnit` 可受控共享、跨 `binaryUnit` 禁传句柄），Generator 仅在 SDK 层组合 façade; bind=feature/sdk-module-composition
- policy/ofstd-sdk-aggregation: OFSTD SDK 显式组合 reserved foundation 与普通 units；跨 unit 仅传标量、pointer+length 或 Canonical JSON，禁传 handle/callback/context，版本读 repo-wide SemVer; bind=feature/sdk-module-composition
- policy/sdk-extension-resource-isolation: 扩展 SDK 独立生成、版本化、测试与交付，仅值依赖基础 SDK，禁共享 resource handle; bind=feature/sdk-module-composition
- policy/sdk-server-placement-observable: server SDK 跨 target 暴露 `local|gateway|auto`；Standard Web 对 `local` 返回 unsupported，结果暴露 requested/actual placement、provider 与 endpoint; bind=feature/sdk-module-composition,feature/sdk-platform-extension

### wasmMemoryAndExports [WASM 隔离、内存与导出]

- policy/sdk-scalar-named-result: fixed scalar/named enum 按 active TS/C++ 表无损映射并校验范围；显式 out 返回 PascalCase `<MethodName>Result`，失败不构造部分对象，禁 tuple/map/JSON fallback; bind=feature/sdk-scalar-named-result,feature/consistency-checklist
- policy/multi-wasm-isolation: 按 binaryUnit 编译单 .wasm 并缓存单实例(wasmAssetIdentity 校验多单元同源)，同 binaryUnit 可受控共享句柄，跨 binaryUnit 禁传句柄仅传值，Runtime 静态链入各 binaryUnit; bind=feature/multi-wasm
- policy/wasm-exceptions: WASM 构建须 `-fexceptions` 与 `-sDISABLE_EXCEPTION_CATCHING=0`，禁 `-fno-exceptions` 编译含 C API 边界的翻译单元; bind=feature/wasm-exceptions
- policy/wasm-exports: Generator 产出 `exports.cmake`，禁手动维护；`_malloc`/`_free` 仅供 runtime 内部，禁用于 C API buffer; bind=feature/wasm-exports
- policy/wasm-memory-template: 跨边界 buffer 经 `ofsn_alloc`/`ofsn_free`、长度槽位 `uint64_t` 用 BigInt 传、遵守两阶段协议、call 结束释放; bind=feature/wasm-memory
- policy/wasm-redline: 禁直调 `_malloc`/`_free`、手改 exports.cmake、`-fno-exceptions`、跨实例传 handle、call 外持指针、同步加载 WASM、callback 外保留 result_json; bind=feature/wasm-redline,feature/wasm-double-ptr

### nativeSdkPaths [Native、v2 投影与纯净三槽]

- policy/v2-public-projection: v2 C++ namespace 为 `openfsn`，C symbol 由 `publicSubject/publicVerb` 机械生成（subject-only 限 accepted one-shot），旧 surface 禁 alias/fallback/shim; bind=feature/v2-public-projection
- policy/frozen-target-retirement: RFC-0029 / Plan0041 已退役历史 SDK target 与兼容入口；禁恢复退役 target、alias、fallback 或 `includeFrozen`; bind=feature/v2-public-projection,feature/path-split
- policy/v2-logger-two-layer: portable `Logger.write(LogRecord)` 与 Runtime `ofsn_log_set_sink/emit` 分离，`native_runtime_abi` 不建第二 sink registry; bind=feature/v2-public-projection
- policy/cpp-sdk-raii: C++ SDK 100% Header-Only 零 STL 零异常(全 noexcept 兼容 -fno-exceptions 与 /EHs-c-)、废除 *_cpp_sdk_static 与 C++ OFSLError、基于 ofsn_cpp_sdk_base.hpp 与 ofsn_cpp_json.hpp(禁露 ofstd_canonical_json.h)、RAII 析构吞错、内存走 ofsn_alloc/ofsn_free; bind=feature/cpp-sdk
- policy/sdk-direct-string-carrier: direct IDL string 投影为 char 载体，bytes/JSON 保持 uint8 载体，禁 target 本地猜测; bind=feature/sdk-direct-string-carrier
- policy/sdk-resource-owner-token: active TS/C++ resource 按对象身份共享 owner token；owner 下穿前标 dead，resource close 终态错永久 closed，dead/closed/wrong-owner 由 TS 抛 OFSLError(-4) 或 C++ 返回 Status/Result(-4) 且 dead 后 C 调用为 0; bind=feature/sdk-resource-owner-lifetime,feature/consistency-checklist
- policy/sdk-resource-finalizer-boundary: active C++ 用 noexcept RAII，TS 仅显式 destroy/dispose 符号，不生成 SDK finalizer，dead/closed 后禁下穿; bind=feature/sdk-resource-owner-lifetime,feature/cpp-sdk,feature/ts-sdk
- policy/registry-path-consistency: 启用 sdk-targets 的类名/构造/析构/方法名/错误类/异步性/内存须符合一致性清单并登记; bind=feature/consistency-checklist
- policy/sdk-class-file-first: 类语言 SDK 为 OpenFSN PascalCase 同名文件一类一文件（禁 `OFSL` 前缀或 `Sdk` 后缀），含中文注释; bind=feature/sdk-source-organization
- policy/sdk-three-slot-and-web-compile-fail: TS/JS SDK 按 ts/、js/、types/{default,web}/ 纯净三槽隔离与四条件 exports（types/web/ 触发 TS2684）；C++ SDK 按 6 维 target_support 默认仅对 unsupported 标 [[deprecated]] 并支持 OFSL_SUPPRESS_TARGET_WARNINGS / OFSL_STRICT_TARGET_CHECK，全端保留 -5 兜底; bind=feature/ts-sdk,feature/v2-public-projection,feature/cpp-sdk
- policy/sdk-dispose-strict-dispatch: 废弃 `[Symbol.dispose ?? Symbol.for(...)]()`；按 `dispose()` 返回类型分派 `async [Symbol.asyncDispose](): Promise<void>` 或 `[Symbol.dispose](): void` + 类局部 `static {}` `Symbol.for(...)` fallback（保 `.d.ts` `unique symbol`），`foundation/tsconfig.json.ejs` 含 `"types": []`，`lib` 限 `["ES2022", "ESNext.Disposable"]` 禁 `DOM`; bind=feature/ts-sdk,feature/sdk-resource-owner-lifetime
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### wasmFeatures [WASM 相关 feature]

- feature/path-split: done: 定义 active TS/C++ 路径及 C ABI/Native/WASM always-emit、JS 派生边界; type=doc; files=docs/architecture/SPEC-SDK.md; tests=docs/architecture/SPEC-SDK.md
- feature/ts-sdk: done: 定义 TypeScript SDK WASM 加载约定与包装类结构; type=doc; files=docs/architecture/SPEC-SDK.md; tests=docs/architecture/SPEC-SDK.md
- feature/sdk-platform-extension: partial: RFC-0007 已定义统一 SDK 平台扩展规范，Generator / Runtime / Gateway 接线尚未实现; type=doc; files=docs/architecture/SPEC-SDK.md,docs/rfc/RFC-0007-network-sdk-platform-extension.md; tests=docs/network/plan/0001-network-provider-full-capability-plan.md
- feature/sdk-module-composition: partial: RFC-0008 已定义 SDK 模块显式组合多契约单元、扩展 SDK 独立交付与资源隔离；manifest、Generator 和 matrix 尚未实现; type=doc; files=docs/architecture/SPEC-SDK.md,docs/rfc/RFC-0008-capability-family-contract-units.md; tests=docs/network/plan/0001-network-provider-full-capability-plan.md
- feature/sdk-scalar-named-result: done: 定义 active TS/C++ scalar 载体、PascalCase named result 与失败时不返回部分结果; type=doc; files=docs/architecture/SPEC-SDK.md; tests=docs/_tooling/plan/0025-ofstd-v0-2-0-numeric-math-binary-plan.md
- feature/sdk-direct-string-carrier: done: 定义 active TS/C++、C ABI/WASM 的 direct string char 语义及 bytes/JSON uint8 载体; type=code; files=docs/architecture/SPEC-SDK.md,scripts/generator/lib/emit-context-sdk-input-marshal.mjs,scripts/generator/lib/emit-context-sdk-methods.mjs; tests=tests/generator/directStringCarrier.test.mjs,tests/generator/directStringRealRuntimeContract.test.mjs
- feature/sdk-resource-owner-lifetime: done: 定义 active TS/C++ owner 生命周期及 Native/WASM 实例隔离; type=code; files=docs/architecture/SPEC-SDK.md; tests=tests/generator/resourceLifecycleRuntime.test.mjs
- feature/multi-wasm: done: 定义 multi-wasm 物理隔离强制规则（13.6.0）; type=doc; files=docs/architecture/SPEC-SDK.md; tests=docs/architecture/SPEC-SDK.md
- feature/wasm-exceptions: done: 定义 Emscripten 异常处理显式开启规则（13.6.1）; type=doc; files=docs/architecture/SPEC-SDK.md; tests=docs/architecture/SPEC-SDK.md
- feature/wasm-exports: done: 定义 WASM 导出符号列表 Generator 强制产出规则（13.6.2）; type=doc; files=docs/architecture/SPEC-SDK.md; tests=docs/architecture/SPEC-SDK.md
- feature/wasm-memory: done: 定义 WASM 跨边界内存传递模板（13.6.3）; type=doc; files=docs/architecture/SPEC-SDK.md; tests=docs/architecture/SPEC-SDK.md
- feature/wasm-double-ptr: done: 定义双指针 ctx 传递规则（13.6.4）; type=doc; files=docs/architecture/SPEC-SDK.md; tests=docs/architecture/SPEC-SDK.md
- feature/wasm-redline: done: 定义 WASM 规范禁止行为红线表与跨模块组合 / 异步 callback 额外规则（13.6.5/13.6.6/13.6.7）; type=doc; files=docs/architecture/SPEC-SDK.md; tests=docs/architecture/SPEC-SDK.md

### nativeAndRegistryFeatures [Native 与注册表扩展 feature]

- feature/cpp-sdk: done: 定义 C++ SDK（直接链接 Native 库）RAII 封装与强制规则（13.6C）; type=doc; files=docs/architecture/SPEC-SDK.md; tests=docs/architecture/SPEC-SDK.md
- feature/consistency-checklist: done: 定义注册表已启用路径一致性检查清单（13.6D）; type=doc; files=docs/architecture/SPEC-SDK.md; tests=docs/architecture/SPEC-SDK.md
- feature/sdk-source-organization: done: 定义 SDK 源码组织与注释规范（§13.7 类文件优先、一类一文件、中文注释）; type=doc; files=docs/architecture/SPEC-SDK.md; tests=docs/architecture/SPEC-SDK.md
- feature/v2-public-projection: partial: 已同步 v2 accepted 的 `openfsn` C++ namespace、subject/verb C projection、allocator quartet 无 alias 与 logger 双层边界；RFC-0029 / Plan0041 的 SDK target 退役独立于 RFC-0020；Generator/SDK 实施与 receipts 仍 pending; type=doc; files=docs/architecture/SPEC-SDK.md,docs/rfc/RFC-0020-ofsl-v2-layered-public-surface-breaking-upgrade.md; tests=docs/_tooling/plan/0037-ofsl-v2-common-contract-foundation-plan.md,docs/root/spec/0001-ofsl-v2-public-api-layering-and-projection.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

### priorAcceptance [既有验收]

- test/rfc-0013-ofstd-sdk-sync: pass: 已同步 OFSTD 单一 ABI、版本与跨 unit 句柄禁令; covers=policy/ofstd-sdk-aggregation,policy/multi-wasm-isolation; reviewed=Codex; datetime=2026-08-13T09:00:05+08:00
- test/sdk-module-composition-docs: blocked: 组合与隔离规则已复核，实现门禁仍受既有配置和stale产物阻塞; covers=policy/sdk-module-contract-manifest,policy/ofstd-sdk-aggregation,policy/sdk-extension-resource-isolation,policy/sdk-server-placement-observable,policy/multi-wasm-isolation; reviewed=Codex; datetime=2026-07-15T12:49:35+08:00
- test/sdk-platform-extension-docs: pass: RFC-0007接线规则定向审计通过，仅覆盖文档; covers=policy/sdk-platform-extension-transparent; reviewed=Codex; datetime=2026-07-15T10:46:19+08:00
- test/sdk-source-organization-audit: pending: §13.7仍待AIAudit与CI验收; covers=policy/sdk-class-file-first; reviewed=Claude; datetime=2026-06-20T15:56:58+08:00
- test/spec-sdk-specv1-migration: pass: SpecV1 模板及 active TS/C++、WASM 的 policy / feature 绑定通过; tests=tests/generator/directStringCarrier.test.mjs,tests/generator/directStringRealRuntimeContract.test.mjs,tests/generator/resourceLifecycleRuntime.test.mjs; covers=policy/path-split-native,policy/ts-wasm-runtime,policy/multi-wasm-isolation,policy/wasm-exceptions,policy/wasm-exports,policy/wasm-memory-template,policy/wasm-redline,policy/cpp-sdk-raii,policy/registry-path-consistency; reviewed=Claude; datetime=2026-06-04T00:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active 状态，运行在 `SpecV1` 强模板之上，已同步 §13.7–§13.9。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

维持 active 双轨 SDK、纯净三槽与四条件 exports、O2 严格 dispose 分派及无 alias v2 projection，推进 Plan0050/Plan0051；正式 release 单独验收。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已同步 RFC-0064（v3.0.0）零 STL 零异常 Header-Only C++ SDK（`ofsn_cpp_sdk_base.hpp` + `ofsn_cpp_json.hpp`，废除 `*_cpp_sdk_static` 与 C++ `OFSLError`）与 `package-api` v2 元数据口径，保持 TS/WASM `OFSLError` 与纯净三槽零变化；实现与三端封版按 Plan0052 推进。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.31 | 2026-12-30 | 生效落地 `RFC-0064`（v3.0.0）：修订 §13.5/§13.5.2/§13.6C/§13.6D/§13.7/§13.8/§13.9，将 `cpp_sdk` 转为 100% Header-Only、零 STL、零异常（全 `noexcept`），废除 `*_cpp_sdk_static` 与 C++ `OFSLError`，固定 `ofsn_cpp_sdk_base.hpp` 与 `ofsn_cpp_json.hpp` 底座头（禁露 `ofstd_canonical_json.h`），同步 `package-api` v2；保持 TS/WASM `OFSLError` 与公开接口零变化。
- 1.30 | 2026-12-21 | 生效落地 `RFC-0055`/`0056`：修订 §13.6.0/§13.6.2 为按 `binaryUnit` 打包共享单 `.wasm`、合并 `exports.cmake` 与 `wasmAssetIdentity` 校验；扩展 §13.9 为 6 维 `@ofsl.target_support` 与 C++ `[[deprecated]]`/抑制/严格宏及 `-5` 兜底。
- 1.29 (RFC-0040/0042/0046) | 2026-12-09 | 同步纯净三槽(ts/js/types/{default,web})、四条件 exports、Assets.d.ts 归位、保留 .wasm.js glue、OfslWebUnsupported this 约束与 O2 按 dispose() 分派 asyncDispose/dispose + static {}。
1.29 | 2026-11-01 | 同版本补充文件关闭终态的既有 throws 投影与全局前置拒绝边界；本批验收归 filesystem Plan0005。
- 1.29 | 2026-09-29 | 记录 RFC-0029 / Plan0041 target 退役与 V1-final exact-set / tooling 通过；release 与跨平台结论另按正式门禁判定。
- 1.25 | 2026-08-23 | 激活 v2 SDK SSOT：固定 `openfsn` namespace、subject/verb projection、allocator quartet 无 alias 与 logger 双层边界；实现仍 pending。
- 历史 | — | 更早迁移与决策记录见 Git 历史及对应 RFC / Plan；当前规范以正文和 structuredRules 为准。
