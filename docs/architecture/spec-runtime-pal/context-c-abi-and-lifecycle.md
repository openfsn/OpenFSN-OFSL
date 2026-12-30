---
id: ofsl-architecture-spec-runtime-pal-context-abi
type: doc.spec
protocol: aiep@1.0
template: SpecV1
status: active
module: docs
version: "1.1"
datetime: "2026-12-21T12:30:00+08:00"
---

# title [SPEC-Runtime-PAL：Context C ABI、传参位置与生命周期展开规范]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

无损承载 SPEC-Runtime-PAL.md §6.1–§6.3 与 §7–§11 的 ofsn_context_t C ABI、TLS resolver、index 0 传参、错误码与跨语言一致性细则。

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

[SPEC-Runtime-PAL.md](../SPEC-Runtime-PAL.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本规格是 `SPEC-Runtime-PAL.md` 的二级展开子文档，集中承载 §6.1（`ofsn_context.h` C ABI 与 TLS 材料解析规则）、§6.2（index 0 Context 传参位置与五步检查顺序）、§6.3（`OFSN_ERR_PERMISSION_DENIED`）及 §7–§11（生命周期、Zero Trust、内存编码、跨语言一致性与演进策略）的完整细则。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

为使 `SPEC-Runtime-PAL.md` 保持在 28 KB 以下且消除 `>2000 码点` 预警，在 v2.20 G1 Wave 0-B0 纯结构预拆中将 §6.1–§6.3 与 §7–§11 展开条款无损迁入本子文档；既有 C ABI 签名、index 0 规则与 `-9` 错误语义零变更。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL Runtime / Generator / C API / SDK 开发者、AI 协作代理与安全审查者。先读 `SPEC-Runtime-PAL.md` 总纲，涉及 `ofsn_context.h` 签名、TLS 材料 resolver、index 0 传参或跨语言一致矩阵时查阅本文。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 `SPEC-Runtime-PAL.md` §6.1–§6.3 与 §7–§11 完整展开规范；PAL 接口边界、Provider 契约、teardown 与 v2 Runtime 边界见同目录 `pal-provider-and-teardown.md`。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

| 范围 | 对应章节 | 内容边界 |
|---|---|---|
| Runtime 共享头与 `ofsn_context.h` | §6.1 | Foundation leaf 分层、`ofsn_context_t` 与 TLS 材料 resolver C ABI 签名及强制规则 |
| C API Context 传参位置 | §6.2 | 非空 `requires` 固定 index 0、保留名 `context`、cleanup/close 规则与五步检查顺序 |
| 权限拒绝错误码 | §6.3 | `OFSN_ERR_PERMISSION_DENIED = -9` 与 RFC-0028 同源规则 |
| 生命周期、Zero Trust、ABI 与一致性 | §7–§11 | context borrow 生命周期、内存编码、active/frozen 跨语言形态与演进规则 |

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

| § | 展开主题 | 对应 `principles` 子节 |
|---|---|---|
| 6.1a | `ofsn_context.h` 共享头分层与稳定 C ABI 签名 | `s61HeaderAndContextAbi` |
| 6.1b | `ofsn_context_t` 与 TLS 材料 resolver 强制规则 | `s61ContextAndTlsRules` |
| 6.2–6.3 | 模块 C API Context 传参位置、检查顺序与 `-9` 错误码 | `s62To63PositionAndDenied` |
| 7–9 | 资源生命周期、Zero Trust 与内存/编码/ABI 影响 | `s7To9LifecycleAndAbi` |
| 10–11 | 跨语言一致性策略与演进策略 | `s10To11CrossLangAndEvolution` |

## principles [规范细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### s61HeaderAndContextAbi [6.1 ofsn_context.h 共享头分层与稳定 C ABI]

`cpp/runtime/ofsn_runtime.h` MUST 继续作为兼容聚合索引头，并新增包含：

| 头文件 | 提供能力 | 阶段 |
|---|---|---|
| `cpp/runtime/ofsn_context.h` | `ofsn_context_t` 权限载体、查询函数与按 context 隔离的 TLS 材料 resolver | v2 启用，v1 可先落头文件 |

Foundation leaf（v1 alloc/free、v2 allocator quartet、status/random/ABI/capability）与 Context/PAL orchestration 必须物理分层：leaf 只依赖 libc/PAL 最小实现，禁止 include `ofsn_context.h` 或业务模块；Context/Provider 可以依赖 leaf，但不得反向进入 OFSTD Core 私有实现。`ofsn_runtime.h` 同时索引二者只用于兼容，不构成 leaf 反向依赖许可。模块状态映射必须由 errors registry 机械生成或注册。新权限管理位于`ofsn_policy.h`及Context/Provider层；七ABI、目录与准入见[RFC-0035](../../rfc/RFC-0035-managed-authorization-policy-and-trusted-host-profiles.md)，策略见[规格0001](../../_tooling/spec/0001-runtime-authorization-policy-contract.md)。

`ofsn_context.h` 的稳定 C ABI 形态如下：

```c
typedef struct ofsn_context ofsn_context_t;

ofsn_status_t ofsn_context_create_from_json(
    const uint8_t* permissions_json,
    uint64_t permissions_len,
    ofsn_context_t** out_context);

ofsn_status_t ofsn_context_destroy(ofsn_context_t* context);

ofsn_status_t ofsn_context_has_permission(
    const ofsn_context_t* context,
    const char* scope,
    uint64_t scope_len,
    int32_t* out_allowed);

typedef enum ofsn_tls_material_purpose {
  OFSN_TLS_MATERIAL_PURPOSE_CERTIFICATE = 1,
  OFSN_TLS_MATERIAL_PURPOSE_PRIVATE_KEY = 2,
  OFSN_TLS_MATERIAL_PURPOSE_TRUST_BUNDLE = 3
} ofsn_tls_material_purpose_t;

typedef ofsn_status_t (*ofsn_tls_material_resolve_fn)(
    void* user_data,
    const char* reference,
    uint64_t reference_length,
    uint32_t purpose,
    uint64_t maximum_bytes,
    const uint8_t** out_bytes,
    uint64_t* out_length,
    void** out_token);

typedef void (*ofsn_tls_material_release_fn)(void* user_data, void* token);

ofsn_status_t ofsn_context_set_tls_material_resolver(
    ofsn_context_t* context,
    ofsn_tls_material_resolve_fn resolve,
    ofsn_tls_material_release_fn release,
    void* user_data);
```

### s61ContextAndTlsRules [6.1 ofsn_context_t 与 TLS 材料 resolver 强制规则]

- `permissions_json` MUST 是 canonical UTF-8 JSON string array，例如 `["storage.read","storage.write"]`。
- scope 字符串 MUST 与 `attributes.requires` 使用相同格式，且不含 NUL。
- `out_allowed` MUST 只写 `0` 或 `1`。
- `ofsn_context_destroy(NULL)` MUST 返回 `OFSN_OK`，不得 crash。
- 模块 C++ Core MUST NOT 保存、复制或解析 `ofsn_context_t*`。
- TLS resolver 两个 callback MUST 同时提供；首次解析前只允许登记一次，重复登记、解析后登记及同一 context 并发/重入解析 MUST 返回 `OFSN_ERR_BUSY`。
- TLS reference MUST 是非空、无 NUL、最多 4096 字节的 UTF-8；材料 MUST 有界为 1 MiB。解析前输出清零，所有非空 token 在成功、失败或超限路径 MUST 恰好 release 一次。
- resolver MUST default-deny；ref 不得解释为路径或 URL，材料原文不得进入日志、回执或连接池键。显式 trust bundle 不得关闭证书链、hostname 或有效期验证。

### s62To63PositionAndDenied [6.2–6.3 C API Context 传参位置与权限拒绝错误码]

**6.2 模块 C API 传参位置**

当函数 `attributes.requires` 非空时，Generator MUST 在同一 IDL `cSymbol` 的唯一签名参数 index 0 使用 `const ofsn_context_t* context`；`requires=[]` 时该签名不带 Context。所有其余原参数保持相对顺序不变，owner/resource 位置不得例外。`context` 是受保护公开操作保留的隐式参数名，业务参数冲突必须 fail-fast。不得派生 `_with_auth`、无 Context wrapper、alias、shim 或 fallback。

| 函数类型 | context 位置 | 规则 |
|---|---|---|
| 任意函数且 `requires=[]` | 不带 Context | 保持现有全部 C 参数不变 |
| 任意函数且 `requires` 非空 | 参数 index 0 | `ofsn_<subject>_<verb>(const ofsn_context_t* context, <原参数顺序...>)`；service/resource owner 与其他参数相对顺序不变 |
| cleanup 型 `destroy` / `dispose` | 不带 Context | 必须 `requires=[]`，只做资源清理；resource state 不保存借用的裸 Context |
| 显式敏感 `close` / `commit` | 参数 index 0（requires 非空时） | 保留操作自身 `requires`；Filesystem `close` 是敏感 close 例外，析构不得隐式调用 |

**检查顺序（强制）**：

1. 校验必填指针与 handle 状态。
2. 若 `attributes.requires` 非空，校验 `auth != NULL`。
3. 逐项调用 `ofsn_context_has_permission(context, scope, len, &allowed)`。
4. 任一 scope 不允许则返回权限拒绝状态码。
5. 全部通过后调用 C++ Core。

**6.3 权限拒绝错误码**

权限拒绝使用全局错误码 `OFSN_ERR_PERMISSION_DENIED = -9`。RFC-0028 已接受该 canonical ABI 拒绝语义；registry、runtime status 与 SDK snapshot 必须同源。

| 状态 | 规则 |
|---|---|
| RFC 未 accepted | `ofsl/registry/errors.json` 只能在 `reserved` 区记录该候选；Generator MUST NOT 发布依赖此错误码的稳定 ABI |
| RFC-0028 accepted | 该项必须位于 `global`，并更新 `ofsn_status_name()` / `ofsn_status_message()` / SDK `OFSLError` snapshot |
| 模块发布 | 任一 `storage` / `network` / `platform` 模块含非空 `requires` 时，release gate MUST 要求该 RFC 已 accepted |

### s7To9LifecycleAndAbi [7–9 资源生命周期、Zero Trust 与内存编码 ABI]

**7. 资源模型与生命周期**

| 对象 | 生命周期 |
|---|---|
| `ofsn_context_t` | caller 创建并销毁；传入模块为 borrow；模块不得持有 |
| PAL handle | runtime / C++ Core 内部 RAII 管理；不得进入 C API / IDL |
| module resource | 仍按 `types.<Resource>.lifecycle.create/destroy` 管理，不用 `ofsn_context_destroy` |

**8. 权限与 Zero Trust**

| 规则 | 说明 |
|---|---|
| `attributes.requires` 是唯一权限声明源 | SDK / Core 不得按方法名自动补权限 |
| 空权限写 `[]` | 缺失字段仍 fail-fast |
| context 不跨 `binaryUnit` 复用裸句柄 | TS 层 MAY 复用同一权限 JSON 创建不同 `binaryUnit` context，同 `binaryUnit` 共享单实例（`wasmAssetIdentity` 校验），跨 `binaryUnit` 严禁传递句柄/指针（`RFC-0055`）；受管授权与宿主物理绑定遵循已生效 `RFC-0035`/`0048` |
| 检查在入口完成 | C API glue 检查失败时 C++ Core 不得被调用 |

**9. 内存 / 编码 / ABI 影响**

| 项 | 规则 |
|---|---|
| `permissions_json` | UTF-8 JSON buffer；调用期借用；函数返回后可释放 |
| scope | `const char* + uint64_t`，不得依赖 NUL |
| context 指针 | 不透明句柄；禁止作为整数、JSON 或 bytes 传递 |
| ABI 演进与安全限额 | v1 给已发布函数新增 context 参数是 ABI breaking；v2 唯一 cutover 删旧面禁 shim；`ofsl/registry/security-limits.json` 唯一生成 `ofsn_security_limits.h`，句柄表采用 `slotBits` 14–16 位分层代际结构（`RFC-0055`） |

### s10To11CrossLangAndEvolution [10–11 跨语言一致性与演进策略]

**10. 跨语言一致性策略**

默认 pipeline 只选择 active `ts` / `cpp_sdk`；C ABI / Native / WASM always-emit。Node.js 消费 active TS/JS WASM；下表旧语言专用映射仅为历史记录，禁止恢复 frozen target、兼容入口或据此验收。

| SDK | context 形态 |
|---|---|
| TypeScript WASM | `OfslContext` 由 `@openfsn/ofsl-runtime` 创建；SDK 实例绑定 context；方法签名不因 context 漂移 |
| C++ SDK | `OFSLSdk` 构造时接受 `OfslContext&` 或等效 wrapper；wrapper 只持有 `ofsn_context_t*` borrow |
| Node.js SDK | Native addon 创建 / 销毁 context，TS wrapper 绑定 context 实例 |
| PHP SDK | FFI wrapper 创建 `OFSLContext`，SDK 构造时绑定；`__destruct` 仅作兜底 |
| Java SDK | JNI 层创建 / 销毁 native context，Java wrapper 绑定 context 实例；`finalize` 仅作兜底 |
| Python SDK | ctypes wrapper 创建 / 销毁 context，Python wrapper 绑定 context 实例；`__del__` 仅作兜底 |

跨语言测试 MUST 覆盖：

- 同一 permissions JSON 对同一 scope 返回一致 allowed / denied。
- context 缺失、scope 非法、权限拒绝三类错误映射一致。
- WASM 多实例下 context pointer 不可跨实例传递。

**11. 演进策略**

| 变更 | 规则 |
|---|---|
| 新增全局权限错误码 | 必须 accepted RFC |
| context JSON 从数组升级为对象 | 需要 `ofsn_context_create_from_json_v2` 或 ABI major |
| 跨模块权限 scope | v1 禁止；如需支持，先 RFC 并升级权限模型 |
| SDK per-call context | MAY 作为语言友好封装，但不得改变 IDL / C ABI 语义 |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/runtime-context-abi-detail: ofsn_context.h 固定 create/destroy/has_permission/set_tls_material_resolver ABI，Foundation leaf 与 Context/PAL 物理分层，TLS resolver 默认拒绝且材料有界 1 MiB、token 恰好释放一次; bind=feature/runtime-context-abi
- policy/runtime-capi-index0-order: 非空 requires 在唯一 cSymbol index 0 固定传入 const ofsn_context_t* context 并按五步检查顺序执行，permission denied 固定映射 -9 且禁派生 shim/alias; bind=feature/runtime-capi-position
- policy/runtime-context-lifecycle-consistency: context 仅 borrow 且不跨 wasm 实例传递，active ts/cpp_sdk 保持相同权限判断与错误语义且不恢复 frozen 语言 target; bind=feature/runtime-crosslang-evolution

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/runtime-context-abi: done: 无损承载 SPEC-Runtime-PAL §6.1 ofsn_context.h C ABI 与 TLS resolver 规则; type=doc; files=docs/architecture/spec-runtime-pal/context-c-abi-and-lifecycle.md; tests=docs/architecture/spec-runtime-pal/context-c-abi-and-lifecycle.md
- feature/runtime-capi-position: done: 无损承载 SPEC-Runtime-PAL §6.2–§6.3 index 0 传参位置、五步检查与 -9 错误码; type=doc; files=docs/architecture/spec-runtime-pal/context-c-abi-and-lifecycle.md; tests=docs/architecture/spec-runtime-pal/context-c-abi-and-lifecycle.md
- feature/runtime-crosslang-evolution: done: 无损承载 SPEC-Runtime-PAL §7–§11 生命周期、Zero Trust、跨语言一致性与演进规则; type=doc; files=docs/architecture/spec-runtime-pal/context-c-abi-and-lifecycle.md; tests=docs/architecture/spec-runtime-pal/context-c-abi-and-lifecycle.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/spec-runtime-pal-context-split: pass: 从 SPEC-Runtime-PAL.md 纯结构无损迁移 §6.1–§6.3 与 §7–§11 至 SpecV1 子文档，自由子节均低于 2000 码点且既有语义零变更; covers=policy/runtime-context-abi-detail,policy/runtime-capi-index0-order,policy/runtime-context-lifecycle-consistency; reviewed=OFSL-doc-engineer; datetime=2026-12-21T03:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active；已完成从 `SPEC-Runtime-PAL.md` §6.1–§6.3 与 §7–§11 的纯结构拆分。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

与 `SPEC-Runtime-PAL.md` 总纲协同作为 Context C ABI、传参位置、生命周期与跨语言一致性的展开规范。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成 §6.1–§6.3、§7–§11 无损迁移与 `SpecV1` P/F/T 绑定，语义与父文档原文完全一致。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1 | 2026-12-21 | 生效落地 `RFC-0035`/`0048`/`0055`：更新跨实例 context 边界为 `binaryUnit`，补入 `ofsn_security_limits.h`、分层代际句柄表与受管宿主授权引用。
- 1.0 | 2026-12-21 | 从 `SPEC-Runtime-PAL.md` 纯结构拆分创建本 `SpecV1` 子文档，无损承载 §6.1–§6.3 与 §7–§11 细则。
