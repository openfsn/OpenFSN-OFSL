---
id: ofsl-architecture-spec-capi
type: doc.spec
protocol: aiep@1.0
template: SpecV1
status: active
module: docs
version: "1.23"
datetime: "2026-12-21T12:30:00+08:00"
---

# title [SPEC-CAPI：C API 与 Runtime 共享头及模块错误编码和跨语言传播规范]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**版本**：V1.1
**地位**：本文档承载 OFSL **C API（稳定 ABI 跨语言边界）的字段级签名规则、Runtime 共享头清单、内存模型、错误处理完整规则、字符串/日志/RNG 共享能力**。
**前置阅读**：`OFSL-Architecture.md`（主文档）+ `OFSL-Core.md` §C3 内存模型 / §C4 错误模型 / §C7 C API 设计规则。

---

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 本规格的系统介绍、目标读者和地位 |
| `scope` | 本规格涵盖与不涵盖的内容边界 |
| `requirements` | Runtime 共享头、内存模型、跨边界协议、句柄、字符串 / 日志 / RNG 与错误处理的章节速查索引 |
| `principles` | §13–§15 C API / Runtime 共享头与错误处理完整规范条款 |
| `structuredRules` | 可审计的 C API / Runtime 硬约束 |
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

定义 OFSL C API（唯一稳定跨语言二进制边界）的字段级签名规则、Runtime 共享头清单、内存模型、错误处理与字符串/日志/诊断总线/RNG 共享能力。IDL 签名见 `SPEC-IDL-IR`，SDK 见 `SPEC-SDK`，命名全表见 `SPEC-Repo`，ABI 兼容见 `META-Acceptance`。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

集中承载 `ofsn_runtime.h`、`ofsn_alloc`/`ofsn_malloc` 内存模型、两阶段/异步/整数宽度协议、句柄生命周期、日志与 `ofsn_debug_*` 诊断总线、`ofsn_random_bytes`、错误码段位及 `OFSLError` 跨语言契约，防止分散漂移。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

面向 OFSL C API/Runtime 实现者、Generator 模板维护者、SDK 开发者与审计者；前置阅读 `OFSL-Architecture.md` 与 `OFSL-Core.md`。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 Runtime 共享头、内存、跨边界协议、句柄、诊断总线、字符串/日志/RNG 与错误码；`ofsn_context_t` 完整形态见 `SPEC-Runtime-PAL`，IDL/ownership 见 `SPEC-IDL-IR`，SDK 实现见 `SPEC-SDK`。
## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

**涵盖**：`ofsn_runtime.h` 共享头（含 `ofsn_runtime_debug.h`）、`ofsn_alloc`/`ofsn_free`（v2 quartet）、两阶段/异步/整数宽度/`thread_safe`、句柄状态机、UTF-8/UTF-16W、`ofsn_log_*`/`ofsn_debug_*`、CSPRNG `ofsn_random_bytes`、全局错误码与 `OFSLError`。

**不在本文**：IDL/ownership→`SPEC-IDL-IR`；Core/SDK→`SPEC-SDK`；命名全表→`SPEC-Repo`；ABI 矩阵→`META-Acceptance`。
## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

| § | 标题 | § | 标题 |
|---|---|---|---|
| 13.1–13.2 | Runtime 共享头、内存与 ABI 查询 | 13.8–13.10 | 字符串、CSPRNG、v2 breaking 与诊断总线 |
| 13.3–13.5 | 两阶段/异步/宽度/`thread_safe`/句柄 | 14.1–14.6 | 全局错误码、`OFSLError` 与 status 查询 |
| 13.7 | 日志与 Layer 0 诊断总线 | — | 完整正文见 `principles` 节 |
## principles [C API 与错误处理细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

本节承载 §13–§14 完整规范条款。

### capiRuntimeHeaders [13.1–13.5 Runtime 共享头、内存与跨边界协议]

**13.1 Runtime 共享头清单**：各模块公开头须先包含 `ofsn_runtime.h`；共享头仅含 Foundation leaf 与索引，禁依赖业务接口且须 `extern "C"` 守卫。Native 编为独立静态库，每份 WASM 静态链入一份。

| 头文件 | 唯一职责 |
|---|---|
| `ofsn_status.h` | `ofsn_status_t`、全局状态码、status name/message |
| `ofsn_alloc.h` | buffer 分配 / 释放（v2 暴露 `ofsn_malloc`/`calloc`/`realloc`/`free` 四件套 + `O(1)` 槽表校验，`RFC-0055`） |
| `ofsn_log.h` | 日志 sink 接口（v2.12.0 由诊断总线与 `LoggerSession` 分层） |
| `ofsn_runtime_debug.h` | Layer 0 诊断总线的宿主 C ABI（配置、sink、故障快照与 Console 写入）；内部故障钩子留在私有头 |
| `ofsn_random.h` | PAL CSPRNG |
| `ofsn_abi.h` | Foundation ABI / capability 查询 |
| `ofsn_context.h` | v2 权限载体（完整形态见 `SPEC-Runtime-PAL`） |
| `ofsn_security_limits.h` | 由 `ofsl/registry/security-limits.json` 唯一派生的 L0 安全限额与代际句柄常量（`RFC-0055`） |
| `ofsn_runtime.h` | 上述共享头聚合索引 |

status name/message 由 `ofsl/registry/errors.json` 机械生成；Foundation leaf 仅依赖 libc/PAL，不依赖 Context 或业务头。

**13.2 `ofsn_alloc.h` 内存分配与零公开三方符号（RFC-0013 / RFC-0055）**：v1 active caller 配对 `ofsn_alloc`/`ofsn_free`；`ofsn_alloc.h` 暴露 v2 allocator 四件套（`ofsn_malloc`/`calloc`/`realloc`/`free`，TS/JS 不暴露，采用 `O(1)` 指针哈希槽表/固定页登记表校验 provenance 禁 `ptr - sizeof(Header)` 解引用；禁混用宿主/wasm `_malloc`/C++ `new` 或跨 `binaryUnit` 传指针）。Native 动态库（`.dll`/`.so`/`.dylib`）强制 `-fvisibility=hidden` 仅导出 `ofsn_*` C ABI，严禁暴露任何第三方开源库头文件、类型或符号。`ofsn_version_t`（`uint64_t`: major:16/minor:16/patch:32）与 `ofsn_capability_t`（`uint32_t`: Foundation=1,Memory=2,Status=3,Random=4）经 `ofsn_abi_get_version`/`ofsn_abi_get_capability_version` 查询，版本只读 repo SemVer。

**13.3 跨边界协议**：
- **13.3.1 两阶段调用**：返回 string/bytes/composite 须提供 `out_buf,out_cap,out_len`；Probe(`NULL,0`) 返回 OK 与所需字节，不足返回 `BUFFER_TOO_SMALL` 并回写 `out_len`，至多扩容重试一次。string 显式 UTF-8 长度、禁 NUL 推断；composite 为非空长度 UTF-8 JSON（RFC-0009 leaf 规则见 SPEC-IDL-IR）。顶层 `optional<T>` 在 `T` out 后追加 `int32_t* out_present`（0/1），Probe 也写 `out_present`。
- **13.3.2 异步 callback（v1 锁定）**：签名 `callback(status,result_json,result_len,userdata)`；`result` 仅 callback 期借用，异常禁穿越；同步返回 OK 恰好回调一次。
- **13.3.3–13.3.3A 整数宽度与标量 out**：ABI 长度/容量/偏移统一 `uint64_t`，状态码 `int32_t`，`size_t` 限 Core 内部与 Native-only 头。`bool` 用 `int32_t`(0/1)；`named enum` 用 `int32_t` typedef；显式 out 限 `returns:void`，非空 `requires` 在 index 0 插 Context，先全校验、局部暂存、仅 OK 后原子提交。
- **13.3.4 `attributes.thread_safe`**：默认 `false`；仅已验收 Atomic/Synchronization resource 解除 VIR-021。调用持 owner/envelope 活性租约，context destroy 先 shutdown/wake 再等 active op 归零；CAS failure order 禁 release/acq_rel 且不强于 success；Thread 仅由 OFSL WorkerProvider 创建，禁 inline fallback。

**13.4–13.5 不透明句柄与 owner 生命周期**：`ofsn_<m>_t` 仅前置声明，`create` 失败不写 out，`destroy(NULL)` 安全。每 context 仅一个跨类型创建序 registry/envelope（active/tombstone + dependent count），父有 live dependent 时 destroy 返回 `BUSY`，close 失败保 live 可重试，重复 destroy 返回 `NOT_INITIALIZED`；wrong-owner/dead 在进 Core 前拒绝；context destroy 按逆序 best-effort 清理并永久终止。

### runtimeBusAndTransport [13.6–13.10 日志、诊断总线、编码、RNG 与 v2 breaking]

**13.6–13.9 multi-wasm、日志、编码与 CSPRNG**：
- **13.7 日志与诊断总线（RFC-0046）**：全组件禁 `printf`/`console.log`/`std::cout`/`std::cerr`。内部未公开 `ofsn_log_{set_sink,emit}` 由 L1/诊断总线替换（同步 `batchDRuntimeFoundation.test.mjs`）。Layer 0 `ofsn_debug_{configure,set_sink,read_faults}` **限宿主调用**（`read_faults` 遵守 P6 两阶段协议，`Console` 禁写配置）；`ofsn_debug_assert` 仅内部 C++ 钩子。遵循 `ofsl-runtime-objects.cmake:99` 与 H3/P9，禁建进程级共享 DLL，**每模块/WASM 实例拥有独立 `RuntimeDiagnosticBus` 与 64 槽零 STL POD 故障环**（Native 由宿主聚合、Web 由 `@openfsn/ofsl-runtime` 粘性聚合）；环使用 `constinit` + `std::atomic_flag`（**禁锁内回调**），默认 `PROD_SILENT`（与宿主 `Console` 标准输出 Provider 物理分离）。O1 覆盖 `ofsn_exception_status.h` 全部 3 个入口（122 处调用），双条件探测 `__has_include(<source_location>) && __cpp_lib_source_location >= 201907L`。`cpp/runtime/ofsn_async_executor.{hpp,cpp}` 为每模块 DLL 实例常驻单例 loop，在 `v2.12.0` 扩展提供不暴露 `<uv.h>` 的 loop-thread 串行投递与等待 `uv_close` 能力供 `cpp/pal/logger/` 调用。
- **13.8 字符串编码**：direct string 为 UTF-8 `const char* + uint64_t`；bytes/JSON 为 `const uint8_t* + uint64_t`；Windows PAL 内部转换 UTF-16W 走 `ofsn_alloc`，非法 UTF-8 返回 `INVALID_ARG`。
- **13.9 CSPRNG**：统一经 `ofsn_random_bytes(out_buf,out_len)`，PAL 用平台 CSPRNG；`out_len=0` 返回 OK。

**13.10 v1 add-only 与 v2 breaking 例外**：v1 只允许 add-only；v2.0.0 仅在 accepted RFC-0020 单次 cutover 移除旧 active surface（禁 alias/fallback/shim）。v2 allocator 唯一为 `ofsn_malloc/calloc/realloc/free` quartet（删 `ofsn_alloc` alias，TS/JS 不暴露）；C symbol 由 `publicSubject/publicVerb` 生成（C++ namespace `openfsn::<owner path>`）；非空 `requires` 在 index 0 插借用 `const ofsn_context_t* context`（删 `_with_auth` 双入口，resource 不存借用 Context）。`v2.12.0` `logger` 以 `LoggerSession` 零兼容替换 `ofsn_log_write` stub（`bindSinkProfile` 限 `logger.admin`、`web=unsupported`、禁 OS 路径），`ofsn_log_set_sink`/`ofsn_log_emit` 保持独立 `native_runtime_abi` 或由诊断总线按 RFC-0046 边界承载。

### errorHandling [14. 错误处理（C ABI 层）]

**14.1 错误码段位**：`ofsn_status_t` 为 `int32_t`。`0` 为 `OFSN_OK`；`-1..-9` 为全局通用错误（`NULL_PTR=-1`、`INVALID_ARG=-2`、`BUFFER_TOO_SMALL=-3`、`NOT_INITIALIZED=-4`、`NOT_SUPPORTED=-5`、`RESOURCE_EXHAUSTED=-6`、`BUSY=-7`、`TIMEOUT=-8`、`PERMISSION_DENIED=-9`）；`-10..-998` 预留；`-999` 为 `INTERNAL`；`-1000` 以下每模块 1000 槽，Generator 按 `-(module_base + local_value)` 生成，IDL 禁列全局码名。

**14.2–14.6 错误边界与跨语言错误契约（RFC-0064 修订）**：C ABI `1.0.0` 保持零破坏并作为全部 59 个原生包的唯一二进制边界（彻底废除 `*_cpp_sdk_static.{lib,a}`），完整 C ABI 符号、编解码、资源 `create`/`destroy`、错误码与权限元数据统一内联至 `package-api` v2（`docs/api/base.api.json` 及分片 `fragments/*.api.json`）。C API glue 捕获全部 Core C++ 异常（`bad_alloc`→`RESOURCE_EXHAUSTED`，`invalid_argument`→`INVALID_ARG`，其它→`INTERNAL`）。TS/WASM SDK 维持 4 字段 `OFSLError`（`module`/`code`/`name`/`message`，零变化）；C++ SDK 依 `RFC-0064` 废除 `OFSLError : std::runtime_error`，改为 100% Header-Only 全 `noexcept` 零异常 `openfsn::Result<T>` / `openfsn::Status` 携带 4 字段 `openfsn::Error`；两端 `name`/`message` 均来自 `ofsn_status_name_get(code)` 与 `ofsn_status_message_get(code)`（静态不释放 UTF-8 字符串，未知分别返回 `UNKNOWN` / `unknown error`），机器控制流只用 `code`。`filesystem` 模块错误与安全 `-9` 边界见[消费者手册](../filesystem/universal/0001-filesystem-public-error-contract.md)。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### capi-runtime-rules [C API 与 Runtime 共享头约束]

- policy/runtime-shared-header: 公开 C 头须先 `#include "ofsn_runtime.h"`、共享头禁含业务接口且须 `extern "C"` 守卫，每 wasm 静态链接 Runtime、Native 编为 `libofsl_runtime`; bind=feature/runtime-headers
- policy/foundation-leaf-and-abi-query: Foundation leaf 仅依赖 libc/PAL、状态映射由 errors registry 派生；ABI/capability 查询由同一契约生成且 only-add，OFSTD 版本读 repo SemVer; bind=feature/runtime-headers,feature/foundation-abi
- policy/alloc-free-pairing: 跨 C API buffer 一律 `ofsn_alloc`/`ofsn_free` 配对，禁混用 malloc/wasm `_malloc`/new，禁跨 wasm 传指针; bind=feature/memory-model
- policy/alloc-size-guard: `ofsn_alloc` 收窄前须拒绝 `size > SIZE_MAX` 并返回 NULL; bind=feature/memory-model
- policy/two-phase-call: string/bytes/复合返回须两阶段协议，收到 BUFFER_TOO_SMALL 至多扩容重试一次，复合 JSON 须 canonical; bind=feature/two-phase
- policy/optional-out-present-after-value: 顶层 `optional<T>` 在完整 `T` out 后追加 `int32_t* out_present`，Probe 也写 present bit，空值时 SDK 忽略 `T` out; bind=feature/two-phase
- policy/composite-special-leaf-wire: 复合 JSON 内 bytes/int64/uint64 按 RFC-0009 用 canonical Base64/十进制字符串并按 expected IDL type 严格解码; bind=feature/two-phase
- policy/async-callback: 异步 callback 中 result_json 仅借用须当场复制，禁阻塞、异常穿越或跨 wasm 传指针; bind=feature/async-callback
- policy/abi-integer-width: 长度/容量/偏移/计数用 `uint64_t`，状态码 `int32_t`，指针禁转整数，`size_t` 限 Core 内部与 Native-only 头; bind=feature/integer-width
- policy/fixed-scalar-enum-out-abi: fixed scalar/named enum 用精确 C spelling；显式 out 限 returns:void，非空 requires 在 index 0 插 context，先校验、OK 后原子提交; bind=feature/scalar-enum-out-abi
- policy/thread-safe-default: `attributes.thread_safe` 缺省 false；仅已验收 Atomic/Synchronization resource 解除 VIR021；context destroy 先 shutdown 唤醒再等 active op 归零; bind=feature/thread-safe,feature/resource-handle

### capi-lifecycle-and-bus-rules [句柄、诊断总线与 v2 边界]

- policy/opaque-handle: `ofsn_<m>_t` 完全不透明、`create` 失败不写 out、`destroy(NULL)` 安全、禁跨 wasm 传句柄; bind=feature/opaque-handle,feature/resource-handle
- policy/resource-owner-lifetime: owner context 终止全部 raw resource；唯一创建序 registry/envelope 管理 active/tombstone/dependent count，live dependent 阻父 destroy 返回 BUSY，wrong-owner/dead 进 Core 前拒绝; bind=feature/resource-handle
- policy/resource-result-lowering: resource 返回按 IDL `resource_result` 建边，independent 不建父边，dependent 仅连同 owner live 输入; bind=feature/resource-handle
- policy/string-encoding: direct string 用 UTF-8 `const char* + uint64_t`，bytes/JSON 用 `const uint8_t* + uint64_t`，Windows PAL 转换走 `ofsn_alloc`; bind=feature/string-encoding
- policy/log-sink: 全组件禁 printf/console.log/std::cout/cerr，日志走 `ofsn_log_emit`/诊断总线; bind=feature/log-interface
- policy/runtime-debug-bus-host-boundary: Layer 0 `ofsn_debug_{configure,set_sink,read_faults}` 限宿主（`read_faults` 守 P6 两阶段），`ofsn_debug_assert` 仅内部钩子；遵守 `ofsl-runtime-objects.cmake:99` 与 H3/P9 每实例独立 `RuntimeDiagnosticBus` 与 64 槽 `constinit`+`atomic_flag` 故障环（禁回调、禁共享 DLL、默认 `PROD_SILENT` 分离 `Console` Provider）；O1 覆 `ofsn_exception_status.h` 3 入口+双探测；`ofsn_async_executor` 扩展不曝 `<uv.h>` 投递与等待 `uv_close` 供 `pal/logger` 调用; bind=feature/log-interface,feature/runtime-headers
- policy/csprng: 随机数一律走 `ofsn_random_bytes`、PAL 用平台 CSPRNG，`out_len=0` 返回 OK; bind=feature/csprng
- policy/v1-add-only-v2-breaking-exception: v1 只许 add-only；v2.0.0 仅在 accepted RFC-0020 单次 cutover 删旧 active surface，禁 alias/fallback/shim; bind=feature/v2-breaking-abi
- policy/canonical-context-single-symbol: accepted RFC-0028 权限函数只公开 IDL `cSymbol`，非空 requires 在 index 0 加 `const ofsn_context_t* context`，删 `_with_auth`/双入口; bind=feature/v2-breaking-abi,feature/opaque-handle
- policy/context-permission-chain-lifecycle: Generator 复用 `buildContextPermissionChecks` 调 `ofsn_context_has_permission`；resource 不存借用 Context，cleanup destroy requires=[]; bind=feature/v2-breaking-abi,feature/opaque-handle
- policy/allocator-quartet-no-alias: ofsn_alloc.h 暴露 v2 四件套(O(1)槽表校验禁 ptr-sizeof(Header))且禁 alias/混用，TS/JS 不暴露；动态库 -fvisibility=hidden 零公开三方符号，配 ofsn_security_limits.h; bind=feature/v2-breaking-abi,feature/memory-model
- policy/public-subject-verb-projection: v2 C symbol 由 `publicSubject+publicVerb` 机械生成（subject-only 限 accepted one-shot），C++ namespace `openfsn`; bind=feature/v2-breaking-abi,feature/opaque-handle
- policy/logger-two-layer-boundary: v2.12.0 `logger` 以 `LoggerSession` 零兼容替换 `ofsn_log_write` stub（`bindSinkProfile` 限 `logger.admin`/`web=unsupported`），Runtime 总线与 `ofsn_log_set_sink/emit` 保持分层边界; bind=feature/v2-breaking-abi,feature/log-interface

### error-handling-rules [错误处理约束]

- policy/error-code-registry: 全局与模块码段由 Generator 维护、禁手写宏数值、IDL errors 用本地正整数禁列全局码名; bind=feature/error-codes
- policy/error-handling-layers: C API 只返回 `ofsn_status_t`、Core 异常在 C 边界捕获、未识别映射 INTERNAL; bind=feature/error-layers
- policy/ofslerror-contract: 4 字段错误契约（module/code/name/message，`name` 经 `ofsn_status_name_get` 查得）在 TS/WASM 经 `OFSLError`、在 C++ Header-Only SDK 经零异常 `openfsn::Result<T>`/`Status`+`openfsn::Error` 一致呈现，C ABI 1.0.0 为唯一原生二进制边界且零破坏; bind=feature/ofslerror,feature/status-name
- policy/status-message: `ofsn_status_message_get` 返回不释放静态 UTF-8 字符串，未知返回 `"unknown error"`，不作机器判断; bind=feature/status-message
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### feature-capi-runtime [C API 与 Runtime 共享头功能]

- feature/runtime-headers: done: 定义 Runtime 共享头清单与强制依赖规则（13.1）; type=doc; files=docs/architecture/SPEC-CAPI.md; tests=docs/architecture/SPEC-CAPI.md
- feature/foundation-abi: done: 定义 Foundation leaf、ABI/capability 标量/常量/查询、版本与错误语义；实现仍由 Plan 0024 验收; type=doc; files=docs/architecture/SPEC-CAPI.md; tests=docs/architecture/SPEC-CAPI.md
- feature/scalar-enum-out-abi: done: fixed scalar、named enum与显式out ABI/原子性已通过独立复核; type=doc; files=docs/architecture/SPEC-CAPI.md; tests=docs/_tooling/plan/0025-ofstd-v0-2-0-numeric-math-binary-plan.md
- feature/memory-model: done: 定义 `ofsn_alloc` / `ofsn_free` 内存模型完整规范（13.2）; type=doc; files=docs/architecture/SPEC-CAPI.md; tests=docs/architecture/SPEC-CAPI.md
- feature/two-phase: done: 定义两阶段调用协议（13.3.1）; type=doc; files=docs/architecture/SPEC-CAPI.md; tests=docs/architecture/SPEC-CAPI.md
- feature/async-callback: done: 定义异步函数 callback 协议（13.3.2，v1 锁定 v2 启用）; type=doc; files=docs/architecture/SPEC-CAPI.md; tests=docs/architecture/SPEC-CAPI.md
- feature/integer-width: done: 定义跨 ABI 整数宽度规则（13.3.3）; type=doc; files=docs/architecture/SPEC-CAPI.md; tests=docs/architecture/SPEC-CAPI.md
- feature/thread-safe: done: 定义 `attributes.thread_safe` 语义与并发模型（13.3.4）; type=doc; files=docs/architecture/SPEC-CAPI.md; tests=docs/architecture/SPEC-CAPI.md
- feature/opaque-handle: done: 定义不透明句柄类型 `ofsn_<m>_t`（13.4）; type=doc; files=docs/architecture/SPEC-CAPI.md; tests=docs/architecture/SPEC-CAPI.md
- feature/resource-handle: done: RFC-0015 owner终止、唯一registry/envelope、dependent、失败重试、wrong-owner、逆序回收及VIR021已实现；隔离snapshot补偿性replay、focused、sanitizer、fresh full CI与独立代码终审共同关闭本批，未新增C ABI或第二registry; type=code; files=cpp/runtime/ofsn_context.cpp,generator/templates/cpp_core/c_api_glue.ejs,scripts/generator/lib/emit-context-resource-lifecycle.mjs,docs/architecture/SPEC-CAPI.md; tests=tests/generator/resourceLifecycleLowering.test.mjs,tests/generator/resourceLifecycleRuntime.test.mjs,tests/compiler/resourceThreadSafeDeferral.test.mjs
- feature/log-interface: done: 定义日志接口 `ofsn_log_*`（13.7）; type=doc; files=docs/architecture/SPEC-CAPI.md; tests=docs/architecture/SPEC-CAPI.md
- feature/string-encoding: done: 定义字符串编码规则（UTF-8 + Windows UTF-16W 边界，13.8）; type=doc; files=docs/architecture/SPEC-CAPI.md; tests=docs/architecture/SPEC-CAPI.md
- feature/csprng: done: 定义 CSPRNG `ofsn_random_bytes`（13.9）; type=doc; files=docs/architecture/SPEC-CAPI.md; tests=docs/architecture/SPEC-CAPI.md
- feature/v2-breaking-abi: partial: 已同步 v1 add-only、v2 accepted breaking 与 RFC-0028 未发布 canonical Context 单符号切换；C ABI/Runtime/Generator 实施、exact-set 与 `ABI_GREEN` 仍 pending; type=doc; files=docs/architecture/SPEC-CAPI.md,docs/rfc/RFC-0020-ofsl-v2-layered-public-surface-breaking-upgrade.md,docs/rfc/RFC-0028-canonical-context-c-abi-single-symbol.md; tests=tests/generator/canonicalContextPublicSurface.test.mjs

### feature-error-handling [错误处理功能]

- feature/error-codes: done: 定义全局错误码段位与宏（14.1）; type=doc; files=docs/architecture/SPEC-CAPI.md; tests=docs/architecture/SPEC-CAPI.md
- feature/error-layers: done: 定义各层错误处理职责与 C++ Core 边界异常处理模板（14.2）; type=doc; files=docs/architecture/SPEC-CAPI.md; tests=docs/architecture/SPEC-CAPI.md
- feature/ofslerror: done: 定义 `OFSLError` 跨语言契约 4 字段（14.3）; type=doc; files=docs/architecture/SPEC-CAPI.md; tests=docs/architecture/SPEC-CAPI.md
- feature/status-message: done: 定义 `ofsn_status_message`（14.4）; type=doc; files=docs/architecture/SPEC-CAPI.md; tests=docs/architecture/SPEC-CAPI.md
- feature/status-name: done: 定义 `ofsn_status_name`（14.5，由 Generator 维护映射表）; type=doc; files=docs/architecture/SPEC-CAPI.md; tests=docs/architecture/SPEC-CAPI.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

### lifecycleAndStringAcceptance [lifecycle 与 direct string 验收]

- test/v0-7-execution-closeout: pass: named callback、Task/Future/Cancellation/Channel/Thread经唯一registry/envelope与WorkerProvider实现；六SDK、Native/WASM、聚合matrix、add-only、package及ASAN/UBSAN/LSan通过，release receipt绑定a509414d且独立复审P0/P1/P2为零; tests=tests/ofstd,tests/execution,tests/generator,reports/release/0.7.0/artifact_manifest.json,reports/release/0.7.0/audit_report.json; covers=policy/thread-safe-default,policy/opaque-handle,policy/resource-owner-lifetime,policy/async-callback; reviewed=Codex-main+v07_execution_final_audit; datetime=2026-08-16T01:03:00+08:00
- test/v0-6-resource-linearization: pass: Atomic/Synchronization resource lifecycle、context shutdown唤醒、CAS memory-order校验、Core37项、lifecycle172项、Native/WASM、六端matrix及8模块ASAN/UBSAN/LSan通过；clean-HEAD release receipt绑定008b7c83且独立终审P0/P1/P2为零; tests=tests/ofstd,tests/framework,reports/release/0.6.0/artifact_manifest.json,reports/release/0.6.0/audit_report.json; covers=policy/thread-safe-default,policy/resource-owner-lifetime; reviewed=Codex-main+v06_fresh_independent_audit; datetime=2026-08-15T18:43:36+08:00
- test/resource-result-lowering: pass: independent不登记依赖、dependent仅登记显式直接resource、历史缺字段兼容路径三类focused通过，统一Generator check覆盖11模块340制品; covers=policy/resource-result-lowering,policy/resource-owner-lifetime; reviewed=Codex-main; datetime=2026-08-15T05:35:00+08:00
- test/resource-owner-lifecycle-closeout: pass: finalizer修后fresh full CI为24 stages exit 0、1035.0s，覆盖真实WASM、Chromium、Native、matrix 450/450、build:node:all 508.2s与Node delivery；独立代码终审及最终证据复核P0/P1/P2均为零，若有新finding须按共同根因重开; tests=tests/generator/resourceLifecycleLowering.test.mjs,tests/generator/resourceLifecycleRuntime.test.mjs,tests/compiler/resourceThreadSafeDeferral.test.mjs; covers=policy/thread-safe-default,policy/opaque-handle,policy/resource-owner-lifetime; reviewed=Codex-main+lifecycle_final_audit; datetime=2026-08-14T15:01:20+08:00
- test/direct-string-carrier-spec: pass: direct string与bytes/JSON共享carrier完成统一emit并由focused 47/47和修后fresh full CI验证；结论不覆盖Numeric contract RED、Numeric Core、Math、Binary或v0.2.0完成; covers=policy/string-encoding,policy/alloc-free-pairing; reviewed=Codex-main+independent-code-final; datetime=2026-08-14T14:49:21+08:00
- test/resource-owner-lifecycle-isolated-replay: pass: `c35b0414`加untracked parent `400a3426`的pre-lifecycle snapshot仅overlay公共测试后，lowering为14/17 exit 1且dependent BUSY、唯一registry、transactional rollback owner retry三项纯protected失败，real WASM为0/1 exit 1且缺ParentSession facade；live分别17/17与1/1。该事后replay可复现RED到GREEN，但不是原始terminal chronology; covers=policy/thread-safe-default,policy/opaque-handle,policy/resource-owner-lifetime; reviewed=Codex-main; datetime=2026-08-14T14:03:03+08:00

### priorAcceptance [既有验收]

- test/rfc-0014-scalar-out-abi-sync: pass: 精确C spelling、enum typedef/constants及成功原子写回经独立修后审计P0/P1为零; covers=policy/fixed-scalar-enum-out-abi,policy/two-phase-call; reviewed=Codex-main+v02-spec-fresh-audit; datetime=2026-08-13T18:04:31+08:00
- test/plan0006-context-policy-doc-sync: pass: Context 参数 index 0、共享权限链 MUST 与 cleanup/敏感 close 规则已同步；本文因既有 raw-byte 容量超限仍 invalid-managed，未运行产品验收且 ABI_GREEN pending; covers=policy/canonical-context-single-symbol,policy/context-permission-chain-lifecycle; reviewed=Codex-subagent; datetime=2026-09-28T11:34:47+08:00
- test/rfc-0013-capi-sync: pass: 已固定 Foundation leaf、alloc 收窄、ABI/capability 类型/查询、repo-wide 版本与 registry 状态映射规则；只证明文档同步; covers=policy/foundation-leaf-and-abi-query,policy/alloc-size-guard; reviewed=Codex; datetime=2026-08-13T09:00:05+08:00
- test/rfc-0010-capi-sync: pass: 已将 RFC-0010 同步为顶层 optional 在完整 T out 参数组后追加 `out_present`，并将复合 JSON 浮点 canonical spelling 指向 Ryu32/Ryu64；只证明文档同步; covers=policy/optional-out-present-after-value,policy/two-phase-call; reviewed=Codex; datetime=2026-07-18T20:08:41+08:00
- test/rfc-0009-capi-sync: pass: 已将 RFC-0009 限定为复合 JSON payload codec，确认不新增或改变 C ABI 参数、符号和顶层 bytes/int64/uint64 映射；只证明文档同步; covers=policy/composite-special-leaf-wire,policy/two-phase-call; reviewed=Codex; datetime=2026-07-18T17:00:00+08:00
- test/spec-capi-specv1-migration: pass: AIAudit 黑盒审计返回 `aiaudit.template-binding.ok`，本文 `SpecV1` 模板绑定通过；Runtime 共享头 / 内存模型 / 跨边界协议 / 句柄 / 字符串 / 日志 / RNG / 错误处理全部 policy 已绑定本文件 feature，P/F/T 交叉引用自洽; covers=policy/runtime-shared-header,policy/foundation-leaf-and-abi-query,policy/alloc-free-pairing,policy/alloc-size-guard,policy/two-phase-call,policy/async-callback,policy/abi-integer-width,policy/thread-safe-default,policy/opaque-handle,policy/string-encoding,policy/log-sink,policy/csprng,policy/error-code-registry,policy/error-handling-layers,policy/ofslerror-contract,policy/status-message; reviewed=Claude; datetime=2026-06-04T00:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active 状态，已同步 RFC-0046 Layer 0 诊断总线、64 槽故障环与 `ofsn_async_executor` 扩展规范。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持本文与 RFC-0015 owner lifecycle、RFC-0028 canonical Context 单符号、RFC-0046 诊断总线/O1/`ofsn_async_executor` 及共享 carrier 同源。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已同步 `RFC-0064`（v3.0.0）纯 C ABI `1.0.0` 唯一原生二进制边界（零破坏、废除 `*_cpp_sdk_static`）、`package-api` v2 完整 C ABI 元数据内联及 §14.3 零异常 C++ `openfsn::Result<T>`/`Status`+`openfsn::Error` 契约；实施按 `Plan0052` 推进。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.24 | 2026-12-30 | 生效落地 `RFC-0064`（v3.0.0）：明确 C ABI `1.0.0` 为唯一原生二进制边界且零破坏（废除 `*_cpp_sdk_static`），同步 §14.2–14.6 区分 TS/WASM 4 字段 `OFSLError` 与 C++ 零异常 Header-Only `openfsn::Result<T>`/`Status`+`openfsn::Error` 模型，补录 `package-api` v2 内联完整 C ABI 元数据契约。
- 1.23 | 2026-12-21 | 生效落地 `RFC-0055`：补入 `ofsn_alloc.h` v2 allocator 四件套（`O(1)` provenance 校验）、`ofsn_security_limits.h` 生成头及 Native `-fvisibility=hidden` 零公开三方符号约束。
- 1.22 (RFC-0046) | 2026-12-09 | 同步 RFC-0046 Layer 0 ofsn_debug_{configure,set_sink,read_faults} 宿主边界、每实例独立诊断总线与 64 槽 constinit/atomic_flag 故障环、O1 3 入口及 ofsn_async_executor 扩展。
1.22 | 2026-11-01 | 同版本补充 filesystem 模块规范化错误及安全拒绝边界，校正现行 status 查询符号。
- 1.22 | 2026-09-28 | 固定 Context 参数 index 0/保留名、共享权限链 MUST 与借用资源生命周期；实施和 `ABI_GREEN` 仍待 Plan0006 验收。
- 1.21 | 2026-09-28 | 同步 RFC-0028：未发布权限候选只保留同一 `cSymbol`，非空 `requires` 加固定位置 auth；禁止 `_with_auth`、wrapper、双 prototype/export，实施与 ABI_GREEN 待验证。
- 1.20 | 2026-08-23 | 激活 Batch0 v2 ABI SSOT：明确 v1 add-only 与 v2 accepted breaking 例外、allocator quartet 无 alias、subject/verb C projection、`openfsn` C++ namespace 与 logger 双层边界；实现与 receipt 仍 pending。
- 1.19 | 2026-08-23 | 同步 active/frozen C API、错误与内存契约。
- 1.18 | 2026-08-16 | 记录v0.7 clean-HEAD九项release gate、ASAN/UBSAN/LSan与a509414d绑定receipt，关闭Plan0030。
- 历史 | 2026-08-23 | 1.0–1.17 的结构迁移与既有 C API 规则保留于 Git 历史；当前硬约束见正文与 structuredRules。
