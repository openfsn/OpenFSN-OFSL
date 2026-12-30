---
id: ofsl-architecture-spec-runtime-pal
type: doc.spec
protocol: aiep@1.0
template: SpecV1
status: active
module: docs
version: "1.13"
datetime: "2026-12-21T12:30:00+08:00"
---

# title [SPEC-Runtime-PAL：Runtime / PAL / `ofsn_context_t` 规范]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**版本**：V1.6
**地位**：本文档是 OFSL Runtime、PAL 与 Zero Trust 运行时权限载体的补充 SSOT。
**适用范围**：`cpp/runtime/`、`cpp/pal/`、`@openfsn/ofsl-runtime` 与 Generator 产出的 SDK 权限传递层。

---

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 本规格的系统介绍、目标读者和地位 |
| `scope` | 本规格涵盖与不涵盖的内容边界 |
| `requirements` | Runtime / PAL / `ofsn_context_t` 的章节速查索引 |
| `principles` | Runtime / PAL / `ofsn_context_t` 的接口契约、生命周期、权限与演进条款 |
| `structuredRules` | 可审计的 Runtime / PAL / context 硬约束 |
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

本文档定义 OFSL Runtime、PAL（Platform Abstraction Layer）与 Zero Trust 运行时权限载体 `ofsn_context_t` 的补充规范。它补齐 `SPEC-CAPI` 未定义的 `ofsn_context_t` C ABI 形态、传参位置、生命周期与 SDK 传递方式，并固定 PAL 内部边界、初始化顺序与测试替身规则。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`OFSL-Core §C9` 已规定敏感操作必须通过 `attributes.requires` 前置声明并由 `ofsn_context_t` 在运行时强制；Runtime / PAL 还需要稳定的 C ABI、权限检查位置、错误码落地、平台抽象边界与测试替身规则，避免权限语义散落到 C++ Core 或 SDK。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL Runtime / PAL 实现者、Generator 模板维护者、SDK 实现者、AI 协作代理和 Code Review 审查者。建议先读 `OFSL-Architecture.md`（主文档）与 `OFSL-Core.md §C9`（Zero Trust 权限前置），再读 `SPEC-CAPI.md`（Runtime 共享头与错误码），最后用本文判定 context 绑定与 PAL 边界合规性。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文覆盖 `ofsn_context_t` 不透明类型与创建 / 销毁 / 查询入口、Generator 在 C API glue 中执行权限检查的传参位置与顺序、权限拒绝错误码落地规则、PAL 平台抽象边界 / 平台矩阵 / 错误映射 / 初始化关闭顺序，以及当前默认 active SDK target（`ts`、`cpp_sdk`）如何绑定或传入 context。Node/PHP/Java/Python 的 context 映射仅作为 frozen compatibility 规则保留，不进入默认 pipeline。本文**不**定义业务权限策略语言、**不**做跨模块 context 传递、**不**把 PAL 暴露为业务 API。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

| 范围 | 规则 |
|---|---|
| `ofsn_context_t` | 定义不透明 C ABI 类型、创建 / 销毁 / 查询权限入口、传参位置 |
| 权限检查入口 | 定义 Generator 在 C API glue 中执行检查，C++ Core 不实现权限语义 |
| PAL | 定义平台抽象边界、平台矩阵、错误映射、初始化 / 关闭顺序 |
| SDK 传递 | 定义当前 active `ts` / `cpp_sdk` 如何绑定或传入 context；Node / PHP / Java / Python 仅保留显式 frozen compatibility 映射 |

| 非目标 | 说明 |
|---|---|
| 不定义业务权限策略语言 | v1 context 只承载 `attributes.requires` scope 集合 |
| 不做跨模块 context 传递 | 每个模块入口独立检查权限，不跨 `.wasm` 实例传 context 句柄 |
| 不把 PAL 暴露为业务 API | PAL 是 runtime 内部层，公开平台能力必须进 `platform` 模块 DSL / IDL |

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

**章节速查**：

| § | 标题 | 展开归属 |
|---|---|---|
| 1–5 | 背景与目标、主链路定位、模块影响面、关键决策 | 本主文档 |
| 6.1–6.3 | `ofsn_context.h` C ABI、index 0 传参位置、`-9` 拒绝码 | [`spec-runtime-pal/context-c-abi-and-lifecycle.md`](spec-runtime-pal/context-c-abi-and-lifecycle.md) |
| 7–11 | 资源生命周期、Zero Trust、内存编码 ABI、跨语言一致性与演进 | [`spec-runtime-pal/context-c-abi-and-lifecycle.md`](spec-runtime-pal/context-c-abi-and-lifecycle.md) |
| 12–13 | PAL 风险/边界、Provider 契约、`teardown`、启停顺序与验收清单 | [`spec-runtime-pal/pal-provider-and-teardown.md`](spec-runtime-pal/pal-provider-and-teardown.md) |
| 14–15 | v2 Runtime allocator/logger 边界与 RFC-0031 可信资源 | [`spec-runtime-pal/pal-provider-and-teardown.md`](spec-runtime-pal/pal-provider-and-teardown.md) |

## principles [Runtime / PAL 规范条款]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### backgroundGoal [1. 背景与目标]

`OFSL-Core §C9` 已规定敏感操作必须在 DSL / IDL 通过 `attributes.requires` 前置声明，并通过 `ofsn_context_t` 在运行时强制。但 `SPEC-CAPI` 原先只列出 runtime 共享头，没有定义 `ofsn_context_t` 的 C ABI 形态、传参位置、生命周期和 SDK 传递方式。本文补齐该运行时阻塞项，同时固定 PAL 内部边界、初始化顺序、Provider 契约与测试替身规则。

### mainPipelinePosition [3. 主链路定位]

| 阶段 | 落点 |
|---|---|
| DSL / IDL | `attributes.requires` 明确列出 scope |
| Generator | 根据 `requires` 决定 C API glue 是否检查 context |
| C API glue | 按IDL显式route验证来源；新格式requires按all/select执行AND及verification condition，随后原Runtime ticket在I/O同fence重验；旧格式维持受限legacy行为。字段与ABI以RFC-0035为准 |
| C++ Core | 只接收已通过权限检查的业务调用，不读取 context |
| SDK | 按宿主路径绑定 context，保持跨语言 API 语义一致 |

### moduleLayerImpact [4. 模块 / 层级影响面]

| 模块 / 层级 | v1 / v2 行为 |
|---|---|
| `crypto` v1 | 必须在 IDL 保留 `attributes.requires`；C ABI 首阶段不强制 context 参数 |
| `storage` / `network` / `platform` v2 | 任何非空 `requires` 的函数 MUST 接受 context 并执行检查 |
| `filesystem` accepted/implemented | RFC-0012 已接受并实现的资源模块沿用同一 context 入口；该状态不代表 OFSTD V1 release 已完成 |
| `@openfsn/ofsl-runtime` | 在 WASM / TS 路径封装 context、内存、模块加载，以及 RFC-0007 批准的 OFSL-owned Provider 注册 / 解析 / 能力诊断 |

### keyDecisions [5. 关键决策]

| 决策 | 论证 | 拒绝的替代方案 |
|---|---|---|
| `ofsn_context_t` 是不透明 runtime 句柄 | C ABI 必须稳定，权限集合内部表示可演进 | 把 JSON 或 struct 字段直接暴露到每个模块 C API |
| 权限检查由 C API glue 执行 | Generator 可从 IDL 机械生成检查，避免 C++ Core / SDK 事后补权限 | 在 C++ Core 内部散落权限判断，违反 P14 |
| context 按 borrow 传入 | 调用方持有生命周期，模块不持有引用，避免跨模块 / 跨 wasm 句柄泄漏 | C++ Core 缓存 context 指针，破坏生命周期边界 |
| PAL 不暴露到 IDL | PAL 是内部平台适配层，公开平台能力必须通过 `platform` 模块建模 | 业务层直接调用 PAL，绕过 OFSL 契约 |
| Provider 对消费者透明 | 生成 SDK 自动接线 OFSL-owned Provider，消费者无需编写平台 adapter | 只生成接口并把平台实现转嫁给消费者 |

### contextAbiCoreOutline [6–11 `ofsn_context_t`、index 0 与跨语言总纲]

- **§6.1 `ofsn_context.h` 与物理分层**：`ofsn_runtime.h` 索引 `ofsn_context.h`、`ofsn_alloc.h`（v2 四件套 `O(1)` 槽表校验）与 `ofsn_security_limits.h`（`ofsl/registry/security-limits.json` 唯一生成，`RFC-0055`）；Foundation leaf 只依赖 libc/PAL 禁 include `ofsn_context.h`，权限治理与可信宿主隔离引用已生效的 [RFC-0035](../rfc/RFC-0035-managed-authorization-policy-and-trusted-host-profiles.md) 与 [RFC-0048](../rfc/RFC-0048-miniapp-desktop-host-and-secretstore-profile.md)。TLS resolver 默认拒绝、材料 1 MiB 有界、token 恰好释放一次。
- **§6.2–§6.3 index 0 传参与 `-9` 错误码**：非空 `requires` 在唯一 `cSymbol` 参数 index 0 固定传入 `const ofsn_context_t* context`（保留名冲突 fail-fast，其余参数相对顺序不变，禁 `_with_auth`/shim）；cleanup 型 `destroy`/`dispose` 必须 `requires=[]`，敏感 `close`/`commit` 保留 `requires`；按五步强制顺序检查，拒绝映射 `OFSN_ERR_PERMISSION_DENIED = -9`（RFC-0028）。
- **§7–§11 生命周期、Zero Trust 与 `binaryUnit` 缓存**：context 仅 borrow 且不跨 `binaryUnit` `.wasm` 实例复用裸句柄；`@openfsn/ofsl-runtime` 按 `binaryUnit` 缓存单实例（`wasmAssetIdentity` 校验多单元同源），分层代际句柄表按 `slotBits` 14–16 位+L0 安全原语隔离；`ts`/`cpp_sdk` active 路径保持同 scope 判断与错误一致。
- 展开 C ABI 签名、五步检查顺序与 §6.1–§11 全量细则见 [`spec-runtime-pal/context-c-abi-and-lifecycle.md`](spec-runtime-pal/context-c-abi-and-lifecycle.md)。

### palProviderCoreOutline [12–15 PAL 边界、Provider、Teardown 与 v2 边界总纲]

- **§12–§12.1.1 PAL 与 Provider**：PAL 禁暴露 `wchar_t*` 或原始 OS 错误码，`OFSL_TEST_PAL=1` 仅限测试构建；OFSL-owned Provider（network Native 栈固定 libuv/libcurl/CivetWeb/Mbed TLS）保持单一 Core 语义，server `placement`（`null=auto` / `local` / `gateway`）暴露四键路由与诊断。
- **纯计算 teardown、§12.2 启停顺序与 §13 清单**：[RFC-0032](../rfc/RFC-0032-wasm-instance-pure-resource-teardown.md) 定义 `OfslWasmModule.teardown()` 与可选 `ownerCleanup`（`ofsn_<unit>_owner_cleanup`）；启停严格按五步顺序。
- **§14–§15 v2 Runtime 与 Authority**：`ofsn_alloc.h` 暴露 `ofsn_malloc/calloc/realloc/free` 四件套（删 `ofsn_alloc`，禁混用），同 `binaryUnit` 共享 `MemoryArena` 与代际句柄表；日志保持 `ofsn_log_set_sink/ofsn_log_emit` 与 `ofsn_log_write` 两层；`ofsn_authority.h` 沿唯一 Native/WASM Runtime 采用 `RFC-0031`/`RFC-0035`/`RFC-0048` 生效边界。
- 展开表格、placement 批准细节与 §12–§15 全量细则见 [`spec-runtime-pal/pal-provider-and-teardown.md`](spec-runtime-pal/pal-provider-and-teardown.md)。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/context-abi: `ofsn_context_t` 不透明；固定 create/destroy/has_permission/set_tls_material_resolver ABI，JSON 为 canonical UTF-8，out_allowed 为 0/1，destroy(NULL)=OK，Core 不保存/解析; bind=feature/context-type,feature/runtime-header-aug,feature/tls-material-resolver
- policy/tls-material-resolver: resolver按context/purpose default-deny；材料有界，非空token恰好release一次，同context并发/重入BUSY，材料不落盘或进入日志/回执; bind=feature/tls-material-resolver
### canonicalContextCutover [Canonical Context 切换规则]
- policy/capi-context-position: 非空 `requires` 只在同一 `cSymbol` 的参数 index 0 增加 `const ofsn_context_t* context`，其余参数顺序不变且 owner 无例外；`context` 名冲突 fail-fast; bind=feature/capi-position,feature/check-order
- policy/permission-denied-rfc: RFC-0028 已接受 `OFSN_ERR_PERMISSION_DENIED=-9`；registry、runtime、SDK 同源; bind=feature/permission-error-code
- policy/glue-checks-permission: C API glue MUST 复用共享 `buildContextPermissionChecks` 并通过 `ofsn_context_has_permission` 检查全部 `attributes.requires` scope；失败不得调用 Core，Core 不读 Context；实现与门禁待 Plan0006 验收; bind=feature/glue-check
- policy/context-borrow-lifecycle: caller 管理 Context，模块只 borrow 且 resource 不保存裸指针；cleanup `destroy` / `dispose` MUST `requires=[]`，显式敏感 `close` / `commit` 保留鉴权；Filesystem `close` 例外不得由析构隐式调用；PAL handle RAII 不进 C API/IDL; bind=feature/lifecycle-model
- policy/requires-single-source: `attributes.requires` 唯一声明源；空权限写 `[]`，缺失 fail-fast，SDK/Core 不补权限，裸 context 不跨 wasm; bind=feature/zero-trust
- policy/context-abi-evolution: 已发布 ABI 新增 Context 须 major；未发布切换授权来自维护者明确指令，registry/tag 仅证明未见正式发布且不穷尽外部源码复制；出现稳定采用反证即停下改走新 major；禁止 shim/alias/fallback; bind=feature/abi-impact,feature/evolution
- policy/pal-boundary: PAL 不进 IDL；能力经指定 runtime 入口，禁 `wchar_t*`，错误映射 `ofsn_status_t` 全局码或所属DSL模块码，保留本次调用值且禁止原始OS码/last-error槽，按序启停; bind=feature/pal-interface,feature/init-shutdown
- policy/foundation-leaf-layering: leaf 只依赖 libc/PAL，状态由 registry 派生；Context/Provider 单向依赖 leaf，不进 Core 私有实现; bind=feature/runtime-header-aug,feature/pal-interface
- policy/v2-allocator-quartet-no-alias: ofsn_alloc.h 暴露 v2 四件套(O(1)槽表校验)且禁 alias/混用；按 binaryUnit 缓存单实例共享 MemoryArena 与 wasmAssetIdentity，指针/句柄禁跨 binaryUnit; bind=feature/v2-runtime-boundary,feature/abi-impact
- policy/v2-logger-two-layer: Runtime 只提供 `ofsn_log_set_sink/ofsn_log_emit`，portable Logger 只经 `ofsn_log_write` 提交 canonical record，禁第二 sink API; bind=feature/v2-runtime-boundary,feature/pal-interface

### providerRules [Provider 规则]

- policy/provider-consumer-transparent: Provider 由 OFSL 随 SDK/Runtime/Native 交付；auto 顺序可测，mode/capability 可诊断，handle 不进 IDL，消费者不写 adapter; bind=feature/provider-contract
- policy/network-provider-stack: Native Provider 按 libuv/libcurl/CivetWeb/Mbed TLS 分工；第三方库不进契约，resource 不跨 unit; bind=feature/provider-contract
- policy/provider-single-core-semantics: Provider 可因宿主采用不同 I/O，但必须共享 Core 状态、生命周期、错误、权限语义; bind=feature/provider-contract
- policy/network-server-placement-mode: placement 必填可 null=auto，缺字段/undefined 拒绝；local 禁远端 fallback，gateway 须配置及双端授权，目标顺序与当前支持分列，成功结果与诊断暴露 requested/actual placement、provider、endpoint，失败不得伪造实际值; bind=feature/provider-contract
- policy/pal-test-double-gated: PAL test double 仅测试构建可用，release 必须阻断; bind=feature/test-double
- policy/crosslang-context-consistency: active `ts/cpp_sdk` context 模型一致；frozen 仅显式兼容，跨语言覆盖同 scope、多实例隔离; bind=feature/crosslang-context

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### contextPermissionFeatures [Context 与权限 feature]

- feature/context-type: done: 定义 `ofsn_context_t` 不透明类型与 create/destroy/has_permission C ABI 形态（6.1）; type=doc; files=docs/architecture/SPEC-Runtime-PAL.md; tests=docs/architecture/SPEC-Runtime-PAL.md
- feature/runtime-header-aug: done: 定义 Runtime 共享头增补（`ofsn_context.h` 索引，6.1）; type=doc; files=docs/architecture/SPEC-Runtime-PAL.md; tests=docs/architecture/SPEC-Runtime-PAL.md
- feature/tls-material-resolver: done: RFC-0022批准的context绑定TLS材料resolver已写入Runtime C ABI并完成有界复制、default-deny、配对release与重入保护; type=code; files=cpp/runtime/ofsn_context.h,cpp/runtime/ofsn_context.cpp,cpp/runtime/ofsn_context_internal.hpp; tests=tests/framework/CheckOFSNContext.mjs
- feature/capi-position: done: 按 RFC-0028 定义 canonical 单符号 Context 参数 index 0、保留名和 owner 无例外（6.2）；Generator/readback 实施待 Plan0006 验收; type=doc; files=docs/architecture/SPEC-Runtime-PAL.md,docs/rfc/RFC-0028-canonical-context-c-abi-single-symbol.md; tests=tests/generator/canonicalContextPublicSurface.test.mjs
- feature/check-order: done: 定义权限检查顺序（6.2 强制五步）; type=doc; files=docs/architecture/SPEC-Runtime-PAL.md; tests=docs/architecture/SPEC-Runtime-PAL.md
- feature/permission-error-code: done: 定义权限拒绝错误码 `OFSN_ERR_PERMISSION_DENIED` 与 RFC 落地规则（6.3）; type=doc; files=docs/architecture/SPEC-Runtime-PAL.md; tests=docs/architecture/SPEC-Runtime-PAL.md
- feature/glue-check: done: 定义权限检查由 C API glue 执行、C++ Core 不读取 context（3 / 5 / 12）; type=doc; files=docs/architecture/SPEC-Runtime-PAL.md; tests=docs/architecture/SPEC-Runtime-PAL.md
- feature/lifecycle-model: done: 定义 context / PAL handle / module resource 资源模型与生命周期（7）; type=doc; files=docs/architecture/SPEC-Runtime-PAL.md; tests=docs/architecture/SPEC-Runtime-PAL.md
- feature/zero-trust: done: 定义权限与 Zero Trust 规则（`attributes.requires` 唯一来源，8）; type=doc; files=docs/architecture/SPEC-Runtime-PAL.md; tests=docs/architecture/SPEC-Runtime-PAL.md

### palAndConsistencyFeatures [PAL 与一致性 feature]

- feature/abi-impact: done: 定义内存 / 编码 / ABI 影响（9）; type=doc; files=docs/architecture/SPEC-Runtime-PAL.md; tests=docs/architecture/SPEC-Runtime-PAL.md
- feature/evolution: done: 定义演进策略（11）; type=doc; files=docs/architecture/SPEC-Runtime-PAL.md; tests=docs/architecture/SPEC-Runtime-PAL.md
- feature/pal-interface: done: 定义 PAL 接口边界（12.1）; type=doc; files=docs/architecture/SPEC-Runtime-PAL.md; tests=docs/architecture/SPEC-Runtime-PAL.md
- feature/init-shutdown: done: 定义初始化 / 关闭顺序（12.2）; type=doc; files=docs/architecture/SPEC-Runtime-PAL.md; tests=docs/architecture/SPEC-Runtime-PAL.md
- feature/test-double: done: 定义 PAL 测试替身只允许测试构建并由 release gate 阻断（12）; type=doc; files=docs/architecture/SPEC-Runtime-PAL.md; tests=docs/architecture/SPEC-Runtime-PAL.md
- feature/crosslang-context: done: 定义跨语言一致性策略与必覆盖测试（10）; type=doc; files=docs/architecture/SPEC-Runtime-PAL.md; tests=docs/architecture/SPEC-Runtime-PAL.md
- feature/v2-runtime-boundary: partial: 已同步 v2 accepted allocator quartet 无 alias 与 logger portable/runtime 双层边界；Runtime/PAL/SDK 实施与 `CONTRACT_GREEN` 仍 pending; type=doc; files=docs/architecture/SPEC-Runtime-PAL.md,docs/rfc/RFC-0020-ofsl-v2-layered-public-surface-breaking-upgrade.md; tests=docs/_tooling/plan/0037-ofsl-v2-common-contract-foundation-plan.md,docs/root/spec/0001-ofsl-v2-public-api-layering-and-projection.md

- feature/provider-contract: partial: 定义 RFC-0007 OFSL-owned Provider 所有权、注册、解析、Native 开源库栈、能力族内部共享边界与 server placement，代码与 matrix 尚未实现; type=doc; files=docs/architecture/SPEC-Runtime-PAL.md,docs/rfc/RFC-0007-network-sdk-platform-extension.md,docs/rfc/RFC-0008-capability-family-contract-units.md; tests=docs/network/plan/0001-network-provider-full-capability-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

### plan0006ContextPolicyDocSync [Plan0006 Context 策略文档同步]
- test/plan0006-context-policy-doc-sync: pass: Context index-0、共享权限链 MUST、借用资源与 cleanup/close 规则已对齐 RFC-0028；仅文档同步，Generator/readback 与 ABI_GREEN 仍 pending; covers=policy/capi-context-position,policy/glue-checks-permission,policy/context-borrow-lifecycle,policy/context-abi-evolution; reviewed=Codex-subagent; datetime=2026-09-28T11:34:47+08:00

### existingRuntimeAcceptance [既有 Runtime 验收记录]
- test/rfc-0022-tls-material-resolver: pass: 公开C ABI header检查与真实C++ probe覆盖首次/重复登记、解析后登记、成功/失败/超限token release、非法ref、default-deny及同context重入BUSY，3/3退出0；Windows公开SDK HTTPS/WSS与full CI另在RFC-0022和Plan0010记录; tests=tests/framework/CheckOFSNContext.mjs; covers=policy/context-abi,policy/tls-material-resolver; reviewed=Codex; datetime=2026-09-07T06:59:38+08:00
- test/rfc-0013-runtime-layer-sync: pass: 已同步 Foundation leaf、Context/PAL 单向依赖和 registry 状态映射边界；只证明文档同步; covers=policy/foundation-leaf-layering,policy/pal-boundary; reviewed=Codex; datetime=2026-08-13T09:00:05+08:00
- test/network-provider-stack-docs: blocked: Native 库栈、单一 Core、资源隔离和 server placement 已通过结构检查和独立架构复核；正式门禁仍被既有受保护配置和 stale IR/IDL 阻塞; covers=policy/network-provider-stack,policy/provider-single-core-semantics,policy/network-server-placement-mode; reviewed=Codex; datetime=2026-07-15T12:49:35+08:00
- test/provider-contract-docs: pass: RFC-0007 Provider 契约、network 计划和相关 SPEC 已通过本次定向 AIAudit，阻断项为 0；Provider 实现与 matrix 仍为 pending; covers=policy/pal-boundary,policy/provider-consumer-transparent; reviewed=Codex; datetime=2026-07-15T10:46:19+08:00
- test/spec-runtime-pal-specv1-migration: pass: AIAudit 黑盒审计返回 `aiaudit.template-binding.ok`，本文 `SpecV1` 模板绑定通过；context C ABI / 传参位置 / 检查顺序 / 错误码 / 生命周期 / PAL 边界 / 跨语言一致性全部 policy 已绑定本文件 feature，P/F/T 交叉引用自洽; covers=policy/context-abi,policy/capi-context-position,policy/permission-denied-rfc,policy/glue-checks-permission,policy/context-borrow-lifecycle,policy/requires-single-source,policy/context-abi-evolution,policy/pal-boundary,policy/foundation-leaf-layering,policy/pal-test-double-gated,policy/crosslang-context-consistency; reviewed=Claude; datetime=2026-06-04T00:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

implementation

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

沿RFC-0031推进R2裁定及真实宿主/Provider准入。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

R1双轨2/2、filesystem公开Native/WASM及network_server公开共享Provider消费已验；full32阶段与同shell读回exit0，executionComplete=true，2项可选skip、metadata partial。R2、真实宿主/Provider/隔离、平台及release待验。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.13 | 2026-12-21 | 生效落地 `RFC-0035`/`0048`/`0055`：补入按 `binaryUnit` 单实例缓存、`wasmAssetIdentity` 多单元映射、`ofsn_security_limits.h`、L0 安全原语与分层代际句柄表及 `RFC-0035`/`0048` 隔离策略引用。
- 1.12 | 2026-12-21 | 纯结构预拆：将 §6.1–§11 与 §12–§15 展开细则无损迁入 `spec-runtime-pal/` 两份 `SpecV1` 子文档，主文档保留 `ofsn_context_t`/index 0/`-9` 总纲、全部 `policy/*` 与 `feature/*`，既有语义零变更。
1.11 | 2026-11-01 | 同版本补充 PAL 模块规范化错误与原始 OS 信息禁止边界。
- 1.11 | 2026-10-22 | 补充 accepted RFC-0031 共享 authority 合同；实施和真实安全分验。
- 1.11 | 2026-10-21 | 按用户批准保留 placement 的 null=auto，区分缺字段、目标顺序和当前宿主支持；Gateway 配置与双端授权仍前置，其他待审 RFC 不变。
- 1.11 | 2026-09-28 | 固定 Context 参数 index 0/保留名、唯一权限链 MUST 与借用资源生命周期；实现与 ABI_GREEN 仍待验证。
- 1.10 | 2026-09-28 | 同步 RFC-0028 canonical Context 单符号、首个非 owner auth 位置与已接受权限拒绝码；实施与 ABI_GREEN 待验证。
- 1.9 | 2026-09-07 | 同步RFC-0022公开TLS材料resolver C ABI、生命周期、default-deny与Windows专项验收；required浏览器、跨平台和候选证据仍待闭合。
- 1.8 | 2026-08-23 | 激活 Batch0 v2 Runtime SSOT：明确 allocator quartet 无 alias、v1 add-only/v2 breaking 例外与 logger portable/runtime 双层唯一边界；实现与 receipt 仍 pending。
- 1.7 | 2026-08-23 | 对齐 RFC-0019，并将 filesystem 当前态更新为 RFC-0012 accepted/implemented 资源模块；明确默认 active target 与 V1 release 边界。
- 1.6 | 2026-08-13 | 同步 RFC-0013：固定 Foundation leaf、Context/PAL 单向依赖与 registry 状态映射边界。
- 1.5 | 2026-07-15 | 将 server SDK 从“仅本地 listener”修正为显式 `local|gateway|auto` placement，并冻结解析顺序与实际位置诊断。
- 1.4 | 2026-07-15 | 冻结 network Native Provider 的 libuv/libcurl/CivetWeb/Mbed TLS 职责，并明确契约单元资源隔离、单一 Core 语义和本地/远程 server 模式。
- 1.3 | 2026-07-15 | 同步 RFC-0007：定义 OFSL-owned Provider 所有权、确定性解析、能力诊断、消费者透明与 Standard Web Gateway 边界。
- 1.2 | 2026-06-29 | 将 context 绑定范围更正为所有 `modules.json` 已启用 SDK target，并补 Java / Python 绑定形态。
- 1.1 | 2026-06-04 | 从 `UniversalV1` 升级为 `SpecV1` 强模板，补齐 feature / policy / test 三元追踪，正文规范语义不变。
- 1.0 | 2026-06-03 | 迁移为 AIAudit `UniversalV1` 可审计文档外壳，保留原正文语义。
