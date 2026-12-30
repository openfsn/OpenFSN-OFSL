---
id: ofsl-architecture-spec-idl-ir-json-idl
type: doc.spec
protocol: aiep@1.0
template: SpecV1
status: active
module: docs
version: "1.6"
datetime: "2026-12-21T12:30:00+08:00"
---

# title [SPEC-IDL-IR：对外 JSON IDL 核心结构与 C ABI 绑定规范]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本规格定义 OFSL 对外稳定的 JSON IDL（v1）根结构、types、errors、services 字段级规范与 C API 绑定约束。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级 SPEC 入口 |
| `overview` | 本规格的系统介绍、目标读者与拆分来源 |
| `scope` | 本规格涵盖与不涵盖的内容边界 |
| `requirements` | 根结构、types、errors、services 与 C API 绑定的章节速查 |
| `principles` | 根结构、types、errors、services 与 C API 绑定的具体规范 |
| `structuredRules` | 可审计的 IDL 根 / 类型 / 错误 / 服务 / 绑定硬约束 |
| `featureList` | 本规格覆盖的可追踪规范条目 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前状态和迁移说明 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[SPEC-IDL-IR.md](../SPEC-IDL-IR.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

定义 OFSL 对外稳定的 JSON IDL（v1 基线及 v2.1 扩展）根结构、`types`、`errors`、`services` 与 C API 绑定约束。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

本文承载 `SPEC-IDL-IR.md` 拆分的 JSON IDL 正文，与入口索引维持 SSOT；IR 结构见 `ir.md`，类型闭集见 `types.md`。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

面向 Compiler/Generator 维护者、SDK 开发者、AI 代理与审查者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

JSON IDL 是 Generator 唯一输入；不保留 DSL 语法或运行时代码，语义红线由 `VerifyIRPass` 在 IR 层执行。
## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

**涵盖**：IDL 根结构、未知字段与确定性输出、`types`（struct/enum/resource 状态机与绑定）、`errors`（单容器与全局码段映射）、`services`（参数/方向/`attributes` 与 v2.1 `targetSupport`）、C API 绑定约束。

**不在本文**：IR/Class A-C→`ir.md`；类型闭集/ownership→`types.md`；验收/演进→`META-Acceptance`。
## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

**章节速查**：

| § | 标题 |
|---|---|
| 7.1 | 根结构（所有字段必填） |
| 7.2 | `types`（命名类型） |
| 7.3 | `errors`（错误定义；一模块一容器） |
| 7.4 | `services`（服务与函数） |
| 7.5 | C API 绑定约束（IDL 驱动） |

## principles [IDL 细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

本节承载 JSON IDL v1 字段级规范正文；`requirements` 节仅作为章节速查索引。

### idlOverview [JSON IDL 核心结构]

**定位**：OFSL 对外稳定的 JSON 契约格式
**上游**：IR
**下游**：Generator
**机器 schema**：v1 使用 `ofsl/schema/idl.v1.schema.json`；v2.0 使用独立 Schema major（实现 pending）；语义红线仍由唯一 `VerifyIRPass` 执行

**设计目标**：

1. 作为 Generator 的唯一输入。
2. 对外表达稳定的类型、接口、模块、服务、错误模型等。
3. 与 DSL 解耦，与宿主语言解耦。
4. 显式表达复合类型和错误语义。

版本边界：v1 IDL 是已发布稳定 baseline；v2.0 的 exposure、public owner/subject/verb、logical value 与 canonical composite descriptor 只能进入独立 Schema major，不得通过 v1 minor、unknown-field warning 或 Generator fallback 偷渡。

**非目标**：

1. 不保留 DSL 语法痕迹。
2. 不直接表达语言绑定细节。
3. 不承载运行时代码。

### rootStructure [7.1 根结构]

```json
{
  "idlVersion": "1.0.0",
  "module":     "crypto",
  "namespace":  "ofsl.crypto",
  "types":    {},
  "errors":   {},
  "services": {},
  "encoding": { "composite": "utf8_json" }
}
```

上例仅展示根字段形态；实际 IDL 制品中的 `types` / `errors` / `services` 必须满足本节后续字段闭集、引用完整性与适用位置的非空规则，不得用空对象作为占位契约。

| 字段 | 约束 |
|------|------|
| `idlVersion` | semver 字符串；当前基线为 `"1.0.0"` |
| `module` | `^[a-z][a-z0-9_]{0,63}$` |
| `namespace` | `^ofsl\.[a-z][a-z0-9_.]{0,127}$`；首段必须等于 `ofsl`，第二段必须等于 `module` 字段值 |
| `encoding.composite` | 固定 `"utf8_json"`（v1 唯一合法值） |

根对象 `additionalProperties: false`；所有未声明字段必须校验失败。

**`idlVersion` 语义（强制）**：

- `major`：IDL Schema 或 ABI 破坏性变更；Generator / SDK 不得跨 major 猜测兼容，遇到高于自身支持的 major 必须 fail-fast。
- `minor`：同一 major 内的 add-only schema / 契约扩展，例如新增 struct 字段、新增 enum / error 值、新增函数或新增当前 major 已预留的可选字段；不得删除、重排或改变既有字段语义。
- `patch`：不影响 schema、ABI 或生成产物语义的文档、注释、示例、描述修正。

**未知字段策略（强制）**：IDL/IR 按当前 `idlVersion` schema 执行 `additionalProperties: false`（同 major 更高 minor 按 META-Acceptance §18 走 `unknown_field_warning`）；SDK/Runtime 解析 `struct` JSON 时须忽略更高 minor 未知字段、拒绝缺失已声明字段，输出时仅写自身声明字段。

### deterministicOutputAndWire [7.1.1 确定性输出与复合线编码]

**确定性输出规则（强制）**：EmitIDLPass 写出 JSON IDL 时必须保持字节级稳定（格式化策略固定后）。JSON object key 若不承载 ABI / add-only 顺序语义，按 UTF-8 byte order 字典序输出；`struct.fields`、`services.<Service>.functions` 与函数 `params` 保留 IRCanonicalize 后的发布顺序且只允许末尾追加；`errors.values` 按本地数值升序输出。违反该规则视为编译器 / CI 错误。

**`encoding.composite` 版本化路线**：v1 根字段固定 `"utf8_json"`；v2.0 继续采用 canonical `"utf8_json"`，以保持单一跨语言 carrier。`"binary_flatbuf"`、`"streaming"` 或其它 typed/第二 carrier 不属于当前 v2.0 决策，必须另立 RFC 与 Schema major。**禁止**在同一 major/minor 内修改根字段值。

RFC-0009 在不修改 `encoding.composite`、Schema 字段或类型构造器的前提下，规定 composite 内 `bytes` 使用 RFC 4648 canonical Base64 JSON string、`int64` / `uint64` 使用规范十进制 JSON string，并要求 SDK / Runtime 按 expected IDL type 解码。该规则不适用于顶层标量 / buffer ABI；实现若需要字段、negotiation 或新构造器必须停止并进入 Schema major 评估。

### idlTypes [7.2 types 命名类型]

```json
"types": {
  "CryptoAlgorithm": {
    "kind": "enum",
    "values": [
      { "name": "AES_GCM", "value": 1 },
      { "name": "CHACHA20_POLY1305", "value": 2 }
    ]
  },
  "EncryptResult": {
    "kind": "struct",
    "fields": {
      "ciphertext": { "type": "bytes" },
      "nonce":      { "type": "bytes" }
    }
  }
}
```

- `kind` 可为 `"struct"` / `"enum"` / `"resource"`。
- struct 字段类型使用 §6.2 类型引用结构；`fields` 必须至少包含一个字段，空 struct 在 v1 非法。
- enum 值编号**一经发布不得修改**；v1 enum `values` 是按编号升序的 `{name,value}` 数组，编号必须从 `1` 开始连续递增且不超过 `2147483647`，禁止跳跃、预留或使用 `0`。
- `types` 中声明的每个命名类型都必须被至少一个 service 函数的 `params` / `returns` 或另一个已引用类型递归引用；未引用类型属于死契约，必须 fail-fast。
- struct 类型图必须是 DAG：`struct` 字段不得直接或间接引用自身；递归 / 循环结构属于 v2 议题，v1 必须由 VerifyIRPass fail-fast 拒绝。

**enum 运行时校验（强制）**：

- TS/JS SDK 对外暴露 enum 为 string literal union，但运行时输入仍必须校验：任何 enum 入参字符串必须属于 IDL `types.<Enum>.values` 声明的名称集合；非法字符串（包括通过 `any`、JSON 输入或动态调用绕过 TS 类型系统的值）必须映射为 `OFSN_ERR_INVALID_ARG`，禁止静默透传。
- Generator 生成 enum 的 string ↔ int32 映射表必须是闭集；C API glue 收到未声明的 `int32_t` enum 输入必须返回 `OFSN_ERR_INVALID_ARG`，Core 产生未声明的 enum 输出必须返回 `OFSN_ERR_INTERNAL` 且不得写入 out。

**`resource` kind（不透明句柄类型）**：

`resource` 用于声明一个带生命周期的不透明状态对象（opaque handle），**不可序列化为 JSON**，只能按引用传递。

```json
"types": {
  "FileHandle": {
    "kind":      "resource",
    "lifecycle": { "create": "open", "destroy": "close" }
  }
}
```

| 字段 | 含义 |
|------|------|
| `"lifecycle.create"` | 本模块 service 内创建此资源的方法名（Generator 产出 `ofsn_<module>_<resource>_create`） |
| `"lifecycle.destroy"` | 本模块 service 内销毁此资源的方法名（Generator 产出 `ofsn_<module>_<resource>_destroy`） |

**resource 生命周期一致性校验（强制）**：`lifecycle.create` / `lifecycle.destroy` 指向的方法名必须存在于本模块唯一 service 的 `functions` 中；缺失、拼写不一致或指向其它模块函数均由 `VerifyIRPass` fail-fast 拒绝。`create` 必须直接返回对应 resource，可声明零个或多个普通输入参数；`destroy` 必须恰接收一个对应 resource handle 并返回 `void`。`destroy` 函数是释放该 resource 的唯一稳定入口。

**resource destroy 幂等性（强制）**：Generator 产出的 C API glue 必须保证 resource `destroy` 函数在 ABI 边界幂等：首次成功调用释放资源 payload 并标记句柄已销毁；对已销毁句柄的重复销毁不得 double free、不得 crash、不得产生 UB，必须返回 `OFSN_ERR_NOT_INITIALIZED`。SDK 封装层必须在 destroy 成功后将本地 handle 置为 `null` / invalid，禁止再次将该 handle 传入任何 C API；后续重复 destroy 只能在 SDK 本地短路为已销毁状态。

**resource 使用时序约束（强制）**：

resource handle 必须满足单向状态机：

```text
CREATED → ACTIVE → DESTROYED
```

| 状态 / 输入 | 允许行为 |
|------------|----------|
| `NULL` / 未初始化句柄 | 任意 resource 函数必须返回 `OFSN_ERR_NOT_INITIALIZED` |
| `ACTIVE` | 可传入声明接受该 resource 的函数 |
| `DESTROYED` + destroy | 幂等返回 `OFSN_ERR_NOT_INITIALIZED`，不得 double free / crash |
| `DESTROYED` + 非 destroy 函数 | 必须返回 `OFSN_ERR_NOT_INITIALIZED` |

Generator 必须在 C API glue 层注入 handle 状态校验逻辑；C++ Core 不得假设 resource handle 一定合法，遇到非法内部状态必须保守返回错误，不得触发 UB。

**v1 跨模块 resource 引用（禁止 fail-fast）**：单单元 IDL 保持自包含且禁止跨单元 resource 引用；物理运行时按 `RFC-0055` 区分同 `binaryUnit` 受控协作与跨 `binaryUnit` 线性内存隔离/严禁传句柄（多 `binaryUnit` 组合仅值传递或经 RFC 引入受控流）。

**`services` 命名约束**：

- `services` 字段下**有且仅有**一个键，键名必须等于 `module` 字段的 OpenFSN PascalCase 形态（如 `module: "crypto"` → `services.Crypto`，`module: "network_dns"` → `services.NetworkDNS`；缩写段全大写）；多 service 一律 fail-fast。
- 该唯一 service 的所有函数发射为 C API 后形如 `ofsn_<module>_<snake_action>`，**不**编入 service 段。

**resource vs service context**：service context 隐式位于首参 `ofsn_<module>_t* ctx`（调用方借用）；resource 为 `types` 声明并在 `params`/`returns` 显式映射 `ofsn_<module>_<resource>_t*`（由 `lifecycle.create/destroy` 控制，不用 `ownership`）。

### resourceContextBinding [7.2.2 resource 与 service context 绑定]

**resource 与 service context 绑定规则（强制）**：

- 每个 resource handle 必须绑定创建它的 `ofsn_<module>_t* ctx`；该绑定是 ABI 语义的一部分，Generator 必须在 handle 元数据或等价内部结构中保留所属 ctx / instance 身份。
- 任何接受 resource 的函数都必须要求 `ctx` 与 resource 的创建 ctx 相同；将 `ctx1` 创建的 resource 传给 `ctx2` 调用（即使同属一个模块）必须返回 `OFSN_ERR_INVALID_ARG`，不得进入 C++ Core 业务逻辑。
- WASM 路径下该规则同时表示 resource 绑定所属 `.wasm` 实例线性内存；SDK 不得把 handle 数字、包装对象或内部指针跨实例复用。

**struct 按值 vs 按引用规则**：

- struct 在 IDL 中**永远按值**传递（JSON 序列化跨边界），没有"struct 指针"语义。
- 若需要按引用 / 共享语义，必须将其建模为 `resource`（赋予 lifecycle）；**禁止**通过 `"ownership": "borrow"` 对 struct 模拟引用传递（这会破坏跨 WASM 边界的 JSON 编码语义）。

### idlErrors [7.3 errors 错误定义]

```json
"errors": {
  "kind": "enum",
  "values": {
    "INVALID_KEY":   1,
    "DECRYPT_FAIL":  2,
    "BUFFER_TOO_SMALL": 3
  }
}
```

**v1 强制规则：一模块一 errors 容器**：

- **单一容器**：`errors` 固定为 `kind: "enum"` + `values`（无外层套娃），`errors.values` 为按本地正整数升序的键-值映射（`1` 起不可重复不可改，`0` 保留禁用）。
- **函数引用与输出**：函数 `errors` 显式声明裸名数组（无错写 `[]`），禁列全局错误码；Generator 按 `-(module_base + local_value)` 生成宏，禁手工硬编码；全局错误码段位见 `SPEC-CAPI §14.1`。

### idlServices [7.4 services 服务与函数]

```json
"services": {
  "Crypto": {
    "lifecycle": { "create": true, "destroy": true },
    "functions": {
      "setKey": {
        "params":  [{ "name": "key", "type": { "type": "bytes" } }],
        "returns": { "type": "void" },
        "errors":  [],
        "attributes": {
          "async":    false,
          "requires": []
        }
      },
      "encrypt": {
        "params":  [{ "name": "data", "type": { "type": "bytes" } }],
        "returns": { "type": "EncryptResult" },
        "errors":  ["INVALID_KEY", "BUFFER_TOO_SMALL"],
        "attributes": {
          "async":    false,
          "requires": ["crypto.encrypt"]
        }
      },
      "decrypt": {
        "params":  [{ "name": "data",  "type": { "type": "bytes" } },
                   { "name": "nonce", "type": { "type": "bytes" } }],
        "returns": { "type": "bytes" },
        "errors":  ["INVALID_KEY", "DECRYPT_FAIL"],
        "attributes": {
          "async":    false,
          "requires": ["crypto.decrypt"]
        }
      }
    }
  }
}
```

**字段级规则**：

- `services` 下**有且仅有**一个键，键名必须等于 `module` 字段的 OpenFSN PascalCase 形态（§7.2 命名约束）。
- `services.<Service>.functions` 必须至少包含一个函数；空函数集合在 v1 非法，禁止用空 service 作为占位模块。
- `params` 必须显式存在，无参时写 `[]`。
- `params.name` 在同一函数内必须唯一；重复参数名必须由 VerifyIRPass fail-fast 拒绝，Generator 不得通过重命名或覆盖来修复。
- `params[].direction` 是可选 ABI 字段：缺失的 canonical 语义为 `in` 且 EmitIDLPass 不得发射显式 `"in"`；出现时唯一合法值为 `"out"`。out 参数必须尾部连续、类型限 fixed scalar/named enum、不得携带 ownership/holds，且函数 `returns` 必须 `{ "type": "void" }`。任何其它方向、混合普通 returns、非尾部或复合/resource/buffer out 由 VerifyIRPass fail-fast。
- `returns` 必须显式存在，无返回时写 `{ "type": "void" }`。
- `errors` 必须显式存在；值为 §7.3 `errors.values` 中声明的枚举成员**裸名**列表（不带容器前缀）；**禁止**列出全局错误码名称。
- `string` 的空字符串 `""` 与 `optional<string>` 的 `null` 语义严格区分；SDK / Runtime 不得在任意方向自动转换。
- service context 的 `lifecycle.create/destroy` 为真时，Generator 产出 `ofsn_<module>_create` / `ofsn_<module>_destroy`；被 `types.<Resource>.lifecycle.create/destroy` 引用的 resource lifecycle 函数，Generator 产出 `ofsn_<module>_<resource>_create` / `ofsn_<module>_<resource>_destroy`，不得把 DSL 领域方法名 `open` / `close` / `dispose` 暴露为稳定 ABI 生命周期别名。
- **`attributes.requires`（必填，禁止缺省）**：列出此函数所需的权限能力标识符（格式 `"<module>.<action>"`）；无权限要求时必须写 `[]`，**不允许字段缺失**（缺失视为「权限未声明」，VerifyIRPass Fail-Fast）。这是 Zero Trust 原则的编译期入口。
- **`attributes.requires` 命名空间治理（强制）**：v1 中每个权限字符串的前缀必须等于当前 IDL 的 `module` 字段值，格式固定为 `"<module>.<action>"`，并必须匹配正则 `^<module>\.[a-z][a-z0-9_]{0,63}$`。禁止引用其它模块权限（如 `storage.write` 出现在 `crypto` 模块）、禁止自定义命名空间、禁止多段前缀。`action` 必须与函数名语义一致（如 `encrypt` → `crypto.encrypt`）；CI lint 必须拦截明显漂移。跨模块权限组合若有需求必须经 RFC，落到 v2 权限模型。
- `attributes.requires` 数组必须去重，并按 UTF-8 byte order 字典序稳定输出；重复项必须由 `VerifyIRPass` fail-fast 拒绝，而不是由 EmitIDLPass 静默修复。
- **`attributes.async`（必填，禁止缺省）**：
  - `false` = 同步：C ABI 直接返回 `ofsn_status_t`；
  - `true` = 异步 callback 模式（C ABI 签名见 SPEC-CAPI §13.3.2；callback 内存归属规则在 v1 即锁定）；
  - **v1 阶段所有函数 `async: false`**；v2 引入异步函数时无需 schema 升级。
- `attributes.async` 只表达 C ABI contract；TS SDK 是否暴露为 `Promise` / `async` 方法属于 Generator 策略，不得从 IDL 字段反向推导为语义约束。
- **`attributes.thread_safe`（可选，默认 `false`）**：声明本函数对同一句柄的并发安全性。`true` 表示同一 `ctx` / resource handle 上的并发调用必须数据竞争安全，不要求线性化或全局调用顺序一致，但不得产生 UB、崩溃、内存破坏或跨调用状态污染；`false` 表示同一句柄并发调用属于未定义行为，SDK 可选择检测并返回 `OFSN_ERR_BUSY`，但不得把未声明线程安全的函数包装成看似安全的并发 API。
- `attributes` 为 IR-inlined 语义字段透传区，**禁止**在此添加纯语言绑定细节（语言差异由 Generator 内部模板处理）。
- `attributes` 必须 `additionalProperties: false`；v1 只允许 `async` / `requires` / `thread_safe` 三个字段，任何其它字段必须 fail-fast。

**v2.1 6 维 `targetSupport` 扩展（`RFC-0056` 升级 `RFC-0040`）**：`ofsl/schema/idl.v2.1.schema.json` 同步扩展 `$defs/service.properties.attributes.targetSupport` 与函数级 `$defs/attributes.targetSupport`（Class A），覆盖 `windows`/`linux`/`macos`/`web`/`android`/`ios` 六维四态（非 `supported` 必配 `1..256` B reason，方法级覆盖服务级；`Foundation` 六维均为 `supported` 且 `portable_api` 继承；仅由 `VerifyIRPass` `VIR-024` 单次校验，Generator 禁重解析 DSL）。即使使用 `*.ofsl-types.ts` 纯类型导入，单单元 IDL 仍必须保持完全自包含（`RFC-0053`/`0055`）。
**v2.0 services metadata 目标契约（实施 pending）**：v2.0 独立 Schema 可在函数/类型/resource 的 IDL projection 中承载由 DSL 唯一声明的 `exposure`、`publicOwner`、`publicSubject`、`publicVerb` 与 resource capability。字段缺失、重复、冲突或 symbol collision 由唯一 `VerifyIRPass` fail-fast；Generator 只读取通过 Verify 的 IDL，不从 registry、目录或方法名补语义。v1 `attributes` 闭集与 v1 IDL baseline 保持不变。

**v1 IDL 禁止字段（fail-fast）**：禁 `attributes.encoding`（继承根 `utf8_json`）、禁 `attributes.sync`（由 `async` 表达）、禁 `_passes.*`/`_provenance.*` 等 Class B 字段。

**`errors: []` 与全局错误码（强制）**：函数 `errors` 仅声明本地业务错误（`-1000+`），`errors: []` 不代表只返回 `OFSN_OK`；任何函数均可返回全局通用错误码（`-1..-999`，SPEC-CAPI §14.1），IDL `errors` 禁列全局码名。Generator 生成错误处理须按顺序：先全局 `OFSN_ERR_*` → 再本地 `errors.values` → 最后 `UNKNOWN`（违序 CI fail）。

### capiBinding [7.5 C API 绑定约束]

| IDL 返回类型 | C 函数签名模式 |
|-------------|--------------|
| `void` | `ofsn_status_t ofsn_<m>_<fn>(ofsn_<m>_t* ctx, ...)` |
| `int32` / `bool` | 增加 `int32_t* out_value` 参数 |
| `uint32` | 增加 `uint32_t* out_value` 参数 |
| `int64` | 增加 `int64_t* out_value` 参数 |
| `uint64` | 增加 `uint64_t* out_value` 参数 |
| `float32` | 增加 `float* out_value` 参数 |
| `float64` | 增加 `double* out_value` 参数 |
| `string` / `bytes` | 增加 `uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len`（两阶段调用见 SPEC-CAPI §13.3.1）|
| 复合类型（struct/array/map） | 增加 `uint8_t* out_json, uint64_t out_cap, uint64_t* out_len`（UTF-8 JSON；两阶段调用见 SPEC-CAPI §13.3.1）|
| `optional<T>` | 同 `T` 的模式，但额外增加 `int32_t* out_present`（`0` = 空 / 非零 = 已写入 out 参数）；在 C ABI / WASM 边界，外层 optional 的空值仅由 `out_present` 表达，Generator 不得再用 JSON buffer 的外层 `null` 表达同一状态 |
| `resource`（命名 kind = `resource`，如 `FileHandle`） | 增加 `ofsn_<m>_<resource>_t** out_handle`（双指针 out）；**不**经 JSON 序列化；调用方获得句柄生命周期责任，须配对 `types.<Resource>.lifecycle.destroy` 指向的 C API destroy 函数 |

**显式 scalar/enum out 参数（RFC-0014）**：对 `returns:void` 函数，Generator 将普通 in 参数按原规则投影，再将尾部 `direction:"out"` 参数按声明顺序投影为类型精确的 `T* out_<name>`。C ABI 完整顺序固定为 `ctx`、可选 `auth`、全部 in、全部显式 out；显式 out 不与 `returns` 派生 out 混用。SDK 隐藏 out 形参，并从同一字段列表生成 `<MethodName>Result`。所有 out 指针必须在进入 Core 前一次性非空校验，结果先暂存，只有 `OFSN_OK` 后一次性写回；任意失败不得部分写出。

**resource 返回值的额外强制规则**：

- 返回 `resource` 的函数（典型如 `open()` 返回 `FileHandle`）在 IDL 中 `returns.type` 写命名类型名，且 **禁止**出现 `ownership` 字段；VerifyIRPass 须 fail-fast 拒绝任何 resource 类型引用上的 `ownership`。
- C 签名上 resource 永远走 **out-pointer（双指针）**，**禁止**通过 `bytes` / 复合类型 buffer 序列化句柄地址（违反 §6.3"IDL 无裸指针"）。
- v1 IDL **禁止**跨契约单元返回/引用 resource（单单元 IDL 保持自包含）；物理运行时按 `RFC-0055` 区分同 `binaryUnit` 受控协作与跨 `binaryUnit` 严禁传递句柄。

**C ABI buffer、JSON 输出、签名稳定性与 CI 映射规则**：

- **长度与 buffer**：ABI 容量/长度统一 `uint64_t`（`size_t` 仅限 Core 内部与 Native-only 头）；输入 `string`/`bytes` 守 `ptr + len` 成对非空约束，`string` 为不含 NUL 的精确 UTF-8 长度；输出 Probe 仅允许 `out_buf == NULL && out_cap == 0`，out 指针非 `NULL`。
- **JSON 输出**：复合类型必须为合法 UTF-8 JSON（空 array `[]` `out_len=2`，空 map `{}` `out_len=2`）；遵守两阶段调用，超限返回 `OFSN_ERR_BUFFER_TOO_SMALL` 并写所需 `out_len`，禁单阶段隐式分配。
- **签名稳定性（由发布流程与 ABI checker 校验）**：`struct` 末尾加字段、`errors.values` 末尾加枚举保持 C 签名不变（add-only）；改 `returns`/参数类型/顺序或删除成员属 ABI 破坏须走 major。
- **IDL → C API 可验证映射**：`cpp/c_api/ofsn_<module>.h` 由 IDL 单向生成，CI 执行 shadow generation 与提交头规范化 diff，禁手改头文件。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### idlRootAndTypePolicies [IDL 根结构、类型与错误策略]

- policy/idl-root-required-fields: IDL v1 根对象所有字段必填且 `additionalProperties: false`，`module` / `namespace` 必须匹配各自正则且 namespace 第二段等于 module，`encoding.composite` 固定 `utf8_json`；其特殊 leaf wire 按 RFC-0009 且不新增根字段; bind=feature/idl-root
- policy/idl-version-semantics: `idlVersion` 按 major（破坏性，跨 major 不得猜测兼容）/ minor（add-only 扩展）/ patch（无 schema/ABI 影响）严格区分，未知字段按同 major forward compatibility 处理不得解释为语义; bind=feature/idl-root
- policy/idl-deterministic-output: EmitIDLPass 输出必须字节级稳定，无序 key 按 UTF-8 字典序，`struct.fields` / `functions` / `params` 保留发布顺序且只允许末尾追加，`errors.values` 按本地数值升序; bind=feature/idl-root
- policy/types-closed-and-referenced: `types.kind` 仅 struct/enum/resource，struct 至少一字段且类型图为 DAG，enum 编号从 1 连续不可改，每个命名类型必须被引用否则死契约 fail-fast; bind=feature/idl-types
- policy/resource-lifecycle-and-statemachine: resource 不可 JSON 序列化，lifecycle 只解析本模块唯一 canonical service；create 直接返回对应 resource 并允许 0..N 个普通输入，destroy 恰接收对应 handle 并返回 void；destroy 幂等且遵循 CREATED→ACTIVE→DESTROYED 状态机，非法句柄返回 `OFSN_ERR_NOT_INITIALIZED`; bind=feature/idl-types
- policy/no-cross-module-resource: 单单元 IDL 自包含禁跨单元 resource 引用；物理运行时区分同 binaryUnit 受控协作与跨 binaryUnit 严禁传句柄/共享线性内存，cross-binaryUnit 只值传递且 handle 绑定 ctx; bind=feature/idl-types
- policy/single-service-per-module: 每个契约单元 IDL 的 `services` 有且仅有一个键且等于 module 的 OpenFSN PascalCase，函数集合非空，多 service 一律 fail-fast；SDK 模块可组合多个独立 IDL，struct 永远按值传递不得用 ownership:borrow 模拟引用; bind=feature/idl-services,feature/idl-types
- policy/one-errors-container: `errors` 是单一 `kind:enum`+`values` 容器，本地正整数从 1 起不重复不可改，0 保留禁用，函数 `errors` 列裸名且禁列全局错误码，按数值升序输出; bind=feature/idl-errors
- policy/local-to-global-error-mapping: 本地错误码由 Generator 按段位映射为全局 `ofsn_status_t`（`-(module_base+local)`），禁止手工硬编码全局码，`errors:[]` 不等于只返回 OK，SDK 必须始终覆盖全局错误码; bind=feature/idl-errors

### idlServiceAndAbiPolicies [IDL 服务、方向与 C ABI 策略]

- policy/attributes-strict-fields: `attributes` 必须 `additionalProperties:false` 且仅 async/requires/thread_safe，async 与 requires 必填禁缺省，requires 前缀必须等于 module 且匹配命名正则，禁止 `attributes.encoding`/`attributes.sync`; bind=feature/idl-services
- policy/function-field-explicit: 函数 `params`/`returns`/`errors` 必须显式存在（无值写 `[]`/`{type:void}`），`params.name` 同函数内唯一；direction 缺失即in且不物化、出现仅out，重复或非法方向由 VerifyIRPass fail-fast不得静默修复; bind=feature/idl-services,feature/idl-param-direction
- policy/idl-param-direction: params.direction=out 只允许尾部连续 fixed scalar/named enum 且 returns:void，与ownership/holds互斥；禁止inout、显式in、混合returns及复合/resource/buffer out; bind=feature/idl-param-direction
- policy/capi-binding-and-buffer: C API 签名按 IDL 返回类型映射，长度统一 `uint64_t`，string/bytes/复合走两阶段协议；显式out按ctx/auth→in→out投影且失败原子写回，resource走双指针不经JSON; bind=feature/idl-capi-binding,feature/idl-param-direction
- policy/idl-to-capi-verifiable: `cpp/c_api/ofsn_<module>.h` 必须由 JSON IDL 单向生成，CI 须 shadow generation 后与提交头做规范化 diff，任意差异 fail-fast，禁止手写或直接修改已生成头文件; bind=feature/idl-capi-binding

- policy/idl-v21-target-support: idl.v2.1 同步扩展 $defs/service.properties.attributes.targetSupport 与 $defs/attributes.targetSupport 为 6 维四态闭集（非 supported 必配 1..256 B reason），单单元 IDL 自包含且 Generator 禁重解析 DSL; bind=feature/idl-services

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/idl-root: done: 定义 IDL v1 根结构（所有字段必填）、`idlVersion` 语义、未知字段处理与确定性输出规则; type=doc; files=docs/architecture/spec-idl-ir/json-idl.md; tests=docs/architecture/spec-idl-ir/json-idl.md
- feature/idl-types: done: 定义 `types`（struct/enum/resource）、resource 生命周期与时序状态机、跨模块 resource 禁止与 service 命名约束; type=doc; files=docs/architecture/spec-idl-ir/json-idl.md; tests=docs/architecture/spec-idl-ir/json-idl.md
- feature/idl-errors: done: 定义 `errors`（一模块一容器）与本地错误码到全局 `ofsn_status_t` 映射规则; type=doc; files=docs/architecture/spec-idl-ir/json-idl.md; tests=docs/architecture/spec-idl-ir/json-idl.md
- feature/idl-services: done: 定义 `services`（服务与函数）及 `attributes`（async/requires/thread_safe）字段级规则; type=doc; files=docs/architecture/spec-idl-ir/json-idl.md; tests=docs/architecture/spec-idl-ir/json-idl.md
- feature/idl-param-direction: done: params.direction canonical形态、拒绝集与C/SDK顺序已通过独立复核; type=doc; files=docs/architecture/spec-idl-ir/json-idl.md; tests=docs/_tooling/plan/0025-ofstd-v0-2-0-numeric-math-binary-plan.md
- feature/idl-capi-binding: done: 定义 C API 绑定约束（返回类型映射、buffer 规则、签名稳定性、IDL → C API 可验证映射）; type=doc; files=docs/architecture/spec-idl-ir/json-idl.md; tests=docs/architecture/spec-idl-ir/json-idl.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc-0014-idl-direction-sync: pass: enum values array与显式out投影经独立修后审计P0/P1为零; covers=policy/function-field-explicit,policy/idl-param-direction,policy/capi-binding-and-buffer; reviewed=Codex-main+v02-spec-fresh-audit; datetime=2026-08-13T18:04:31+08:00
- test/rfc-0009-json-idl-sync: pass: 已确认 RFC-0009 不改变 encoding.composite、IDL Schema 字段/构造器或顶层 ABI，新增需求须停止并重新评估 major；只证明文档同步; covers=policy/idl-root-required-fields,policy/idl-version-semantics; reviewed=Codex; datetime=2026-07-18T17:00:00+08:00
- test/json-idl-specv1-migration: pass: AIAudit 黑盒审计返回 `aiaudit.template-binding.ok`，本文 `SpecV1` 模板绑定通过；根结构 / 类型 / 错误 / 服务 / C API 绑定全部 policy 已绑定本文件 feature，P/F/T 交叉引用自洽; covers=policy/idl-root-required-fields,policy/idl-version-semantics,policy/idl-deterministic-output,policy/types-closed-and-referenced,policy/resource-lifecycle-and-statemachine,policy/no-cross-module-resource,policy/single-service-per-module,policy/one-errors-container,policy/local-to-global-error-mapping,policy/attributes-strict-fields,policy/function-field-explicit,policy/capi-binding-and-buffer,policy/idl-to-capi-verifiable; reviewed=Claude; datetime=2026-06-04T22:33:20+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active 状态。本轮将其从 `UniversalV1` 外壳升级为 `SpecV1` 强模板，补齐 P/F/T 三元追踪（根结构 / 类型 / 错误 / 服务 / C API 绑定各成 feature 与 policy）。正文规范语义保持迁移前含义，未新增规则、未替代 SPEC SSOT；IR 内部结构与类型闭集仍以对应子文档为准。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持本文作为 JSON IDL 字段级规则子文档，并固定 enum array、params.direction 与 C/SDK 输出顺序。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已同步 RFC-0014（enum array/out 投影）与 RFC-0040（idl.v2.1 service.attributes.targetSupport 与函数 ttributes.targetSupport）；Schema/Compiler/Generator 实现待 Plan0050 落地。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.6 | 2026-12-21 | 生效落地 `RFC-0053`/`0055`/`0056`：扩展 IR/IDL v2.1 6 维 `targetSupport`、锁定 `*.ofsl-types.ts` 后单单元 IDL 自包含，并区分同/跨 `binaryUnit` 句柄边界。
- 1.5 (RFC-0040) | 2026-12-09 | 同步 accepted RFC-0040：扩展 idl.v2.1 `$defs/service.properties.attributes.targetSupport` 与 `$defs/attributes.targetSupport` 必填规则（v1 baseline 不变），并精简冗余说明。
- 1.5 | 2026-08-13 | 同步 RFC-0014：修正 enum values array 示例，加入 params.direction 受限 out、固定 ABI 顺序与失败原子性。
- 1.4 | 2026-07-18 | 同步 RFC-0009：明确 composite 特殊 leaf wire 不改变 IDL Schema、encoding.composite 或顶层 ABI。
- 1.3 | 2026-07-15 | 对齐 RFC-0008：每契约单元一个 IDL / service / WASM，SDK 模块组合多个 IDL 时只允许值传递。
- 1.2 | 2026-06-28 | service 键名示例对齐 OpenFSN PascalCase：缩写段全大写（`NetworkDNS`），与 `SPEC-Repo` 1.7 同源。
- 1.1 | 2026-06-04 | 从 `UniversalV1` 升级为 `SpecV1` 强模板，补齐 P/F/T，正文语义不变。
- 1.0 | 2026-06-03 | 从 `SPEC-IDL-IR.md` P4 机械拆分为子文档，保留原章节正文语义。
