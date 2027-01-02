---
id: ofsl-architecture-spec-compiler-generator-contracts
type: doc.spec
protocol: aiep@1.0
template: SpecV1
status: active
module: docs
version: "1.9"
datetime: "2026-08-23T08:29:26+08:00"
---

# title [SPEC-Compiler：Generator 产物、普通异步入口与稳定性等级的投影契约]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本规格定义 OFSL 编译器 Pass 边界规则、Contract Source of Truth 分层、Generator 五类产出清单与版控策略、SDK 行为一致性、IDL 结构契约映射与三类稳定性等级（internal / abi / experimental）。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 声明本文档的上级受管文档 |
| `overview` | 本规格的目的、背景、目标读者与范围边界 |
| `scope` | 本规格涵盖与不涵盖的内容边界 |
| `requirements` | Pass 边界、Generator 产出、IDL 映射与稳定级别的规范速查 |
| `principles` | §9.3-9.5 各分项的完整规范条款细则 |
| `structuredRules` | 可审计的 Pass 边界与 Generator 产出硬约束 |
| `featureList` | 本规格覆盖的可追踪规范条目 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前状态和迁移说明 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[../SPEC-Compiler.md](../SPEC-Compiler.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文由 `SPEC-Compiler.md` 在 P4 阶段机械拆分而来，承载原文 `9.3-9.5 Pass 边界、Generator 产出与稳定级别` 的正文内容。它定义 OFSL 编译器 Pass 之间的边界规则与 Generator 的产出契约，约束 Pass 单向数据流、Contract Source of Truth 分层、五类产出与稳定级别，避免内部字段与 ABI / 模板细节相互误用。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

本文与入口索引共同保持原 SPEC 的 SSOT 地位；从 `SPEC-Compiler.md` P4 机械拆分而来，并先后升级为 SpecV1 强模板与本轮 SpecV1 节集对齐。历次升级只重组文档结构、补齐 P/F/T 三元追踪，不新增、不删除、不改写字段级规范语义。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 编译器与 Generator 维护者、SDK 实现者和 CI 维护者。读者需要判断 Pass 边界、Contract Source of Truth、Generator 五类产出、IDL 映射和稳定级别时，读取本文；需要 Pass 链全貌时回到同目录 pass-chain，需要字段级语义时回到 SPEC-IDL-IR。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本规格涵盖 Pass 单向数据流、Contract Source of Truth 分层职责、Generator 按模块产出的五类文件与版控策略、SDK 行为一致性规则、Generator IDL 结构契约映射（template dependency contract），以及 internal / abi / experimental 三类稳定性等级。它**不**定义 Pass 链整体顺序与各 Pass 职责（见同目录 pass-chain）、VerifyIRPass 红线规则（见同目录 verify-ir-pass）、模板引擎选型（见同目录 template-engine）或 IDL / IR 字段级规范（见 SPEC-IDL-IR）。详尽的范围与相邻系统接口分界见下文 `scope` 节。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

**本文档涵盖**：

- Pass 边界规则（单向数据流、语义一致、失败终止、禁止未声明副作用）
- Contract Source of Truth 分层职责与禁止事项
- Generator 按模块产出的五类文件清单、完整度与版控策略
- SDK 行为一致性规则
- Generator IDL 结构契约映射（idlc-schema-map.json）
- Contract Stability Level（internal / abi / experimental）

**不在本文档**：

| 内容 | 去 |
|------|---|
| Pass 链整体顺序与各 Pass 职责 | 同目录 pass-chain |
| VerifyIRPass 红线规则编号 | 同目录 verify-ir-pass |
| Generator 模板引擎选型 | 同目录 template-engine |
| IDL / IR 字段级规范 | SPEC-IDL-IR |

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

本节为 Pass 边界、Generator 五类产出、IDL 结构契约映射与稳定级别的规范速查；完整规范条款见 `principles` 节。

| 条目 | 规范要点 |
|------|---------|
| 9.3 Pass 边界规则 | 单向数据流、IR/IDL 同槽位语义一致、失败立即终止、禁止未声明运行时副作用 |
| Contract Source of Truth | `SPEC-IDL-IR` 字段真源、`VerifyIRPass` 唯一语义 gate、`EmitIDLPass` 只读投影、Generator 只做 projection/formatting/emit |
| 9.4 Generator 产出清单 | 每模块 5 类产出（C API 头 / 胶水 / Core 骨架 / active SDK 与 frozen compatibility 模板 / WASM 导出）、完整度与版控策略及强制规则 |
| SDK 行为一致性 | 不改 IDL 错误 / ownership / optional / resource / 权限语义，禁 fallback / 自动补字段 / 吞错，复合 JSON 用 canonical |
| 9.4.1 IDL 结构契约映射 | `idlc-schema-map.json` 为 template dependency contract，只做路径检查，不承担语义验证 |
| 9.5 Contract Stability Level | `internal` / `abi` / `experimental` 三类稳定级别及应用规则 |

## principles [Pass 边界与产出契约细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

本节承载 §9.3-9.5 的完整规范条款，`requirements` 节速查表是其索引。各条均为可判定硬约束，正文规范语义与迁移前一致。

### req-pass-boundary [9.3 Pass 边界规则]

- Pass 之间**单向数据流**：每个 Pass 只读上游输出，产出下游输入；禁止回溯修改已完成的 Pass 产物。
- IR 与 IDL **同一物理 schema 槽位的字段语义必须一致**；Generator 拒绝读取在 IR / IDL 之间存在语义偏移的字段。
- Pass 失败立即终止，**禁止**继续执行下游 Pass 收集更多错误（这是为了避免误诊断的连锁反应；用户须先修复上游再继续）。
- Pass 实现**禁止**有未声明运行时副作用（网络、`Date.now()`、`Math.random()`、写非本 Pass 产物等）；唯一允许的副作用是本 Pass 明确声明的产物落盘与诊断日志输出。

**Contract Source of Truth（强制）**：

| 层级 | 角色 | 禁止事项 |
|------|------|----------|
| `SPEC-IDL-IR` | IDL / IR 字段级唯一语义真源 | 不得被 Generator 本地 map 或模板注释替代 |
| `VerifyIRPass` | 唯一语义 gate，负责结构 schema 与红线语义 fail-fast | 不得把语义判断下放到 `EmitIDLPass` 或 Generator |
| `EmitIDLPass` | 只读投影与 Class B 剥离 | 不得二次验证、补字段、重排语义数组或修复结构 |
| Generator | 只做 projection、formatting 与 emit | 不得判断 IDL 语义对错，不得成为第二个 compiler / validator |

如果出现"IR 已通过 `VerifyIRPass`，但 Generator 以语义理由拒绝 IDL"的情况，视为 Generator 设计错误；应将该规则上移到 `VerifyIRPass`，或将 Generator 检查降级为模板依赖契约检查。

### req-generator-outputs [9.4 Generator 产出清单（按模块）]

Generator 从 `ofsl/idl/<unit>/<unit>.json` 读取后，**为每个普通契约单元产出 5 类文件**（与主链路硬约束 4 一致：除 C++ Core 实现外，其余均为完整可用产物）。reserved `foundation` 仍消费同一 IDL，但 C ABI 产出由不可编辑 descriptor 接管 RFC-0013 批准的全局符号，禁止 `ofsn_foundation_*` wrapper：

| # | 产出 | 路径（相对仓库根） | 完整度 | 版控策略 |
|---|------|-----------------|-------|---------|
| 1 | C API 头文件 | `cpp/c_api/ofsn_<module>.h` | **完整** | **必须提交** |
| 2 | C API 胶水层 | `dist/cpp/<module>/<module>_c_api.cpp` | **完整**（句柄管理 / 错误映射 / JSON 编解码全自动） | 默认 `.gitignore` |
| 3 | C++ Core 初始骨架 | `dist/cpp/<module>/<module>_impl.cpp` | **骨架 + TODO**（不得作为长期手写实现维护） | 同上；首次生成后由模块负责人复制到 `cpp/core/<module>/`，只有 `cpp/core/<module>/` 是手写并提交的唯一 Core 实现层 |
| 4a | TypeScript SDK | `dist/ts/<module>/<SdkSurface>.ts` | **完整可用**（封装 `@openfsn/ofsl-runtime` 单 wasm 实例 / 方法映射 / 错误类） | 同上 |
| 4b | C++ SDK | `dist/cpp_sdk/<module>/<SdkSurface>.{hpp,cpp}` | **完整可用**（RAII 封装 C API；不含业务逻辑） | 同上 |
| 4c | PHP SDK | `dist/php/<module>/<SdkSurface>.php` | **完整可用**（PHP FFI + Native 二进制） | 同上 |
| 4d | Node.js SDK | `dist/node/<module>/{addon.cc, <SdkSurface>.ts, binding.gyp}` | **完整可用**（N-API 绑定 + TS 类型声明；非 WASM） | 同上 |
| 4e | Java SDK（注册表扩展） | `dist/java/<module>/<SdkSurface>.java` + JNI glue | **完整可用**（JNI + Native；见 SPEC-SDK §13.6E） | 同上；须登记 `sdk-targets.json` |
| 4f | Python SDK（注册表扩展） | `dist/python/<module>/<SdkSurface>.py` 等 | **完整可用**（ctypes + Native；见 SPEC-SDK §13.6F） | 同上；须登记 `sdk-targets.json` |
| 5 | WASM 导出清单 | `dist/wasm/<module>/exports.cmake` | **完整**（供 Emscripten 链接：`-sEXPORTED_FUNCTIONS=...` 内容驱动） | 同上 |

**注册表扩展路径（强制）**：

- 当前默认 emit 集为 C API / Native / WASM always-emit 与 active Generator target `ts` / `cpp_sdk`；JavaScript 由 TypeScript 派生。Node / PHP / Java / Python 的模板、adapter 与 pack 描述可作为 frozen compatibility 资产保留，显式 `include-frozen` 入口才可选择；它们默认不得进入 `generate` / `build` / `test` / `matrix` / `pack` / `materialize` / `release`。所有物理 SDK 路径仍 **MUST** 在 `ofsl/registry/sdk-targets.json` 登记，并由 `ofsl/registry/modules.json` 声明模块启用子集后，Generator **只读注册表** 展开模板，**禁止**在 `generate-from-idl.mjs` 内联维护第二份清单。
- 字段级规则与注册表边界唯一见 [sdk-target-registry.md](sdk-target-registry.md)。

Module Delivery Profile 的 `coreBinding` 只控制 C ABI glue 到唯一 Core 的生成期调用形态，字段 owner、默认值、受限支持域与 fail-closed 规则唯一见 [sdk-target-registry.md](sdk-target-registry.md) `coreBindingContract`。Generator 必须沿 `modules.json → loader → CLI emit job → emit context → shared C ABI body` 单向传递；缺省 `method_value` 不得改变既有生成内容，显式 `direct_status` 不得新增 target、templateGroup、C ABI、私有模板或第二 registry。

**强制规则**：

- Generator **只写** `dist/` 下的产物与 `cpp/c_api/ofsn_<module>.h`；**禁止**静默写入 `cpp/core/` 手写区或 `sdk/` 手写源目录。
- 普通 unit 的 identity、IDL module、路径与 `ofsn_<unit>_*`/`ofsn_<unit>_t` 必须同源；reserved `foundation` 只能接管既有五个全局入口及批准的 ABI/capability 查询，禁止可编辑 prefix、alias、wrapper 或第二实现。
- Foundation C 类型、C 头、SDK 与 exports 必须从同一 `.ofsl.ts→IR→IDL` 契约派生；Generator 只投影，不得把手写 Runtime 头变成独立类型真源。
- Generator 在渲染任何模板前，必须先用 `generator/src/idlc-schema-map.json` 检查模板依赖契约；该检查只确认模板声明读取的 IDL 路径是否可用，禁止承担 IDL 语义验证。
- `cpp/c_api/ofsn_<module>.h` 为稳定 ABI 头，由 Generator 维护并**必须提交**版控（外部消费者必须能从仓库直接拿到）。
- v2.0 的 C symbol、owner 与 exposure 只能由 DSL→IR→IDL 派生；普通 C symbol 使用全局唯一 `ofsn_<subject>_<verb>`，仅 accepted reviewed-ledger one-shot 可 subject-only。`sdk-target` registry 只负责交付组合，不得维护第二 symbol registry。v1 `ofsn_<unit>_*` add-only baseline 与 v2.0 breaking baseline/cutover 分开管理，v2.0 实现仍 pending。
- CI 必须对 `cpp/c_api/ofsn_<module>.h` 执行 shadow generation：从 JSON IDL 重新生成临时 C API 头并与仓库提交版做 AST 级或规范化文本 diff；任意差异 fail-fast。
- `exports.cmake` 由 Generator 产出，CMake 通过 `include(${exports_cmake})` 装载导出函数清单；**禁止**手写维护导出列表。
- "完整可用"的含义：调用方按 SDK 文档使用即可，**无需**额外修改 Generator 产物；如发现产物有 bug，应修 Generator 模板并重新生成，**禁止**直接编辑 `dist/` 下的产物。

**SDK 行为一致性规则（强制）**：

- Generator 产出的所有 SDK 不得改变 IDL 定义的错误语义、`ownership`、`optional`、resource 生命周期或权限语义。
- SDK 不得在语言层引入 fallback、自动补字段、自动吞错或契约语义修复；唯一允许的自动重试是 SPEC-CAPI §13.3.1 定义的 `OFSN_ERR_BUFFER_TOO_SMALL` 两阶段扩容重试。
- SDK 可做语言友好包装（如 RAII / Promise / typed union），但包装不得改变 C ABI 状态码、JSON 解码失败条件或跨语言可观察行为。
- SDK / Runtime / C API glue 输出复合 JSON 时必须使用 canonical JSON；CI 必须包含 canonical JSON snapshot test，覆盖 Native / WASM / active SDK；显式 frozen compatibility target 可追加对应 snapshot，但不属于默认门禁。

### req-idl-contract-map [9.4.1 Generator IDL 结构契约映射]

`generator/src/idlc-schema-map.json` 是 Generator 的 template dependency contract，用于在模板读取字段前确认模板依赖路径与 `READS_FIELDS` 声明一致。它不是 validation layer，不是新的 schema 真源，不得替代 `SPEC-IDL-IR` 或 `VerifyIRPass`；它只描述 Generator 当前模板实际读取哪些 IDL 路径。

### req-scalar-enum-result [9.4.2 fixed scalar、named enum 与 named result 投影]

Generator 只消费已经 `VerifyIRPass` 通过的统一 scalar/enum/out descriptor。唯一共享 bridge 必须驱动 C header、C++ glue、WASM、active `ts` / `cpp_sdk`；Node N-API、PHP FFI、Java JNI 与 Python ctypes 作为 frozen compatibility 模板保留，显式生成时必须复用同一 bridge。`numeric`、`math`、`binary` 不得拥有私有 cast、pack/unpack、enum 表、out-pointer 或 result 生成器。

每种 fixed scalar 必须覆盖 in 和 out 投影；named enum 必须从 IDL values array 生成同一 `int32_t` carrier、`OFSN_*` 常量和 target string/value 闭集；多个显式 out 必须从同一字段列表生成 C 指针与 `<MethodName>Result`。任一 active target 缺少 carrier、范围 guard、enum 或 named-result mapping 时，closure gate 必须 fail-fast；显式 frozen compatibility target 若被选择，也必须满足同一机械映射，禁止降级为 JSON、tuple、匿名 map、数组位置协议或 target 私有实现。

Generator 不得重新判断 out 的类型、顺序、returns 或 ownership 合法性；这些属于 `SPEC-IDL-IR`/`VerifyIRPass`。glue 只机械生成一次性 NULL guard、局部暂存和 `OFSN_OK` 后原子写回。shadow generation 默认比较 typedef、常量值、参数顺序、out pointer spelling、exports 与 active target snapshot；显式 frozen compatibility 验证可追加对应 snapshot。

最小结构：

```json
{
  "required_paths": [
    "services.*.functions",
    "types.*",
    "errors.values"
  ],
  "forbidden_paths": [
    "_provenance.*",
    "_passes.*"
  ]
}
```

**强制规则**：

- `required_paths` 缺失、`forbidden_paths` 命中、或模板 `READS_FIELDS` 未被 contract map 覆盖，均属于模板依赖契约不一致，必须使 `generator --check` fail-fast。
- contract map 只能做路径存在性 / 禁止路径检查，禁止推断缺失值、补默认值、重写字段名或承担语义归一。
- contract map 的失败诊断必须指向模板依赖问题，不得宣称 IDL 语义非法；若检查项需要判断类型闭集、ownership、resource 生命周期、权限或错误码语义，必须迁移到 `VerifyIRPass`。
- 修改 IDL schema 或模板 `READS_FIELDS` 时，必须同步更新 contract map；CI 只校验三者的依赖一致性，不把 contract map 作为 schema 判定依据。

### req-stability-levels [9.5 Contract Stability Level]

OFSL 同时存在三类稳定性边界：IR 是 internal stable，IDL 是 external stable，Generator output 是 implementation stable。为避免把内部字段误当 ABI 或把 ABI 字段误作模板细节，编译器与生成器必须识别以下稳定性等级：

| Stability | 含义 | 典型对象 | 变更约束 |
|-----------|------|----------|----------|
| `internal` | 仅工具链内部可见，不构成外部承诺 | IR Class B 字段、`_passes.*`、`_provenance.*` | 可随工具链演进；不得进入 IDL 或 Generator 对外输出 |
| `abi` | 对外稳定契约或二进制边界 | JSON IDL 字段、`cpp/c_api/ofsn_<module>.h` 符号与签名 | 遵守 only-add / ABI checker / release gate |
| `experimental` | 明确试验中，未进入稳定承诺 | 尚未发布的 Generator 输出扩展、候选 SDK helper | 必须显式标注，发布前转为 `abi` 或移除 |

**应用规则（强制）**：

- IDL 字段、IR 字段与 Generator 输出契约必须能归类到 `internal` / `abi` / `experimental` 之一。
- `internal` 字段不得被 `EmitIDLPass` 投影到 IDL，不得被模板作为公开 API 输入。
- v1 `abi` 字段或输出一旦发布，变更必须走 OFSL-Architecture 的 C ABI add-only baseline；v2.0 breaking 字段或输出只能进入独立 major baseline/cutover，不能修改 v1 bucket，且不得通过 alias/fallback 形成并行 active surface。
- `experimental` 不得出现在稳定 C API 头或正式 SDK 公共类型中；如需公开，必须先完成稳定性升级。

### ordinaryAsyncBoundary [普通异步入口时限投影]

Generator MUST 机械消费已验证的 v2.1 `capture_entry_time` 和 `canonical_input_max_bytes`，字段级合同见 [IR 规范](../spec-idl-ir/ir.md#ordinaryasyncboundary-v21-普通异步调用边界)。不得按模块名推导起点或入参预算。

普通异步 `managed_r1` 的授权与 Core anchor MUST 共享唯一有界 owned typed 输入、同一次 ABI 入场单调起点和原 operation 生命周期。Generator MUST 将该起点与输入保持到排队、执行及终态选定；同步投影与 future 投影不得因路由不同而漏掉预算、重新解码、重置截止或重放 I/O。已有 managed 入口未声明这些属性时保持原合同，不从模块名推断预算或时限。

入口起点沿现有 generated Core anchor 传递。闭合 JSON 的未知字段拒绝、规范化及载体预算由原生成链完成，Core 保有业务时限与结果终态。operation 的 `poll/take/cancel/destroy`、TS Promise 与 C++ 投影继续使用同一 unit 的 canonical.future。同步入口可能迟返，正式 Web 可取消与独立截止仍须真实宿主验证。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/pass-unidirectional-dataflow: Pass单向读写，禁回溯；IR/IDL同槽同义; bind=feature/pass-boundary
- policy/pass-fail-terminate: 失败即止，禁走下游; bind=feature/pass-boundary
- policy/pass-no-undeclared-side-effect: 只写声明产物/诊断; bind=feature/pass-boundary
- policy/contract-source-of-truth: SPEC-IDL-IR是字段SSOT，VerifyIRPass是唯一语义gate；EmitIDLPass只投影，Generator只格式发射; bind=feature/contract-ssot
- policy/generator-output-scope: Generator仅写dist/和C API头；禁写Core/SDK手写区，C头提交、shadow diff; bind=feature/generator-outputs
- policy/foundation-reserved-projection: 普通unit映射ofsn符号/句柄；reserved foundation仅映射获批符号与同契约类型，禁wrapper、可编辑prefix、手写真源或第二实现; bind=feature/generator-outputs
- policy/generated-no-hand-edit: dist产物含exports.cmake禁手改；修模板重生成; bind=feature/generator-outputs
- policy/sdk-behavior-consistency: SDK保持IDL错误/ownership/optional/resource/权限；禁fallback/补字段/吞错/改语义，只可按SPEC-CAPI重试BUFFER_TOO_SMALL；复合JSON须canonical且CI snapshot; bind=feature/sdk-consistency
- policy/shared-scalar-enum-result-bridge: scalar/enum/out/result共用bridge生成C/WASM/active `ts` / `cpp_sdk`；frozen compatibility target 显式生成时复用同一 bridge；缺mapping即失败，禁私有bridge、降级、SDK重算; bind=feature/scalar-enum-result-bridge,feature/sdk-consistency
- policy/module-core-binding-projection: coreBinding只允许由modules profile经loader/CLI/context传入shared C ABI body，缺省method_value零漂移，direct_status受限域外fail-closed且不得新增target/templateGroup/ABI/私有模板/registry; bind=feature/module-core-binding-projection
- policy/template-dependency-contract: idlc-schema-map只查模板路径；缺required、命中forbidden或漏READS_FIELDS即generator --check失败；禁充validation/schema真源及推断/默认/改名/语义归一; bind=feature/idl-contract-map
- policy/stability-level-classification: IDL/IR字段与Generator输出须标internal/abi/experimental；v1 abi遵守add-only baseline，v2.0 ABI不兼容变更只能进入独立major baseline/cutover且不得保留active alias/fallback，internal禁入IDL/API，experimental禁入稳定C API/SDK; bind=feature/stability-levels

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/pass-boundary: done: 定义 Pass 边界规则（单向数据流、语义一致、失败终止、禁止未声明副作用）; type=doc; files=docs/architecture/spec-compiler/generator-contracts.md; tests=docs/architecture/spec-compiler/generator-contracts.md
- feature/contract-ssot: done: 定义 Contract Source of Truth 四层职责与禁止事项; type=doc; files=docs/architecture/spec-compiler/generator-contracts.md; tests=docs/architecture/spec-compiler/generator-contracts.md
- feature/generator-outputs: done: 定义 Generator 按模块产出的五类文件清单、完整度与版控策略及强制规则; type=doc; files=docs/architecture/spec-compiler/generator-contracts.md; tests=docs/architecture/spec-compiler/generator-contracts.md
- feature/sdk-consistency: done: 定义 SDK 行为一致性规则（不改语义、禁 fallback、canonical JSON snapshot test）; type=doc; files=docs/architecture/spec-compiler/generator-contracts.md; tests=docs/architecture/spec-compiler/generator-contracts.md
- feature/scalar-enum-result-bridge: done: 共享descriptor、active target closure与可选 frozen compatibility shadow snapshot规则已通过独立复核; type=doc; files=docs/architecture/spec-compiler/generator-contracts.md; tests=docs/_tooling/plan/0025-ofstd-v0-2-0-numeric-math-binary-plan.md
- feature/module-core-binding-projection: done: 定义module profile到shared C ABI body的单链投影与非扩张边界，字段细则只由sdk-target-registry承载; type=doc; files=docs/architecture/spec-compiler/generator-contracts.md,docs/architecture/spec-compiler/sdk-target-registry.md; tests=tests/generator/directStatusCoreBinding.test.mjs
- feature/idl-contract-map: done: 定义 Generator IDL 结构契约映射（idlc-schema-map.json）的角色与强制规则; type=doc; files=docs/architecture/spec-compiler/generator-contracts.md; tests=docs/architecture/spec-compiler/generator-contracts.md
- feature/stability-levels: done: 定义 Contract Stability Level（internal/abi/experimental）及应用规则; type=doc; files=docs/architecture/spec-compiler/generator-contracts.md; tests=docs/architecture/spec-compiler/generator-contracts.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc-0014-shared-bridge-sync: pass: 共享scalar/enum/result bridge与禁私有降级经独立修后审计P0/P1为零; covers=policy/shared-scalar-enum-result-bridge,policy/sdk-behavior-consistency; reviewed=Codex-main+v02-spec-fresh-audit; datetime=2026-08-13T18:04:31+08:00
- test/rfc-0013-generator-contract-sync: pass: 已同步 reserved Foundation 单一 ABI 投影、同契约派生与禁 wrapper/第二实现规则；只证明文档同步; covers=policy/contract-source-of-truth,policy/generator-output-scope,policy/foundation-reserved-projection; reviewed=Codex; datetime=2026-08-13T09:00:05+08:00
- test/generator-contracts-specv1-migration: pass: AIAudit 黑盒审计返回 `aiaudit.template-binding.ok`，本文 `SpecV1` 模板绑定通过；Pass 边界/Contract SSOT/Generator 产出/SDK 一致性/IDL 映射/稳定级别的全部 policy 已绑定本文件 feature，P/F/T 交叉引用自洽; covers=policy/pass-unidirectional-dataflow,policy/pass-fail-terminate,policy/pass-no-undeclared-side-effect,policy/contract-source-of-truth,policy/generator-output-scope,policy/foundation-reserved-projection,policy/generated-no-hand-edit,policy/sdk-behavior-consistency,policy/template-dependency-contract,policy/stability-level-classification; reviewed=Claude; datetime=2026-06-04T22:23:39+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active 状态，运行在 `SpecV1` 强模板之上（Pass 边界、Contract SSOT、Generator 五类产出、SDK 一致性、IDL 映射、稳定级别各成 feature 与 policy），并已对齐 SpecV1 当前节集（`parent` / `overview` 四子节 / `currentStatus` 三子节）。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是维持本文为 Pass 边界、共享 scalar/enum/result bridge 与 Generator 产出契约的可审计 SSOT。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

RFC-0014 的共享 scalar/enum/result bridge、active target closure 和 shadow snapshot 已同步；frozen target 模板仍保留机械一致性规则但不进入默认 pipeline；字段语义仍只归 SPEC-IDL-IR。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.10 | 2027-01-02 | 移除已退役清理的 `SDK-Target-Registry-Development.md` 引用，统一指向 `sdk-target-registry.md`。
- 1.9 | 2026-08-23 | 对齐 RFC-0019：默认 Generator pipeline 收敛到 active `ts` / `cpp_sdk` 与 C ABI/Native/WASM，保留 frozen target 模板的显式机械一致性规则。
- 1.8 | 2026-08-14 | 同步 module coreBinding 的单链投影、默认兼容与禁止新增target/templateGroup/ABI/私有模板/registry边界。
- 1.7 | 2026-08-13 | 同步 RFC-0014：固定共享 scalar/enum/result bridge、六 target closure与禁止capability私有投影。
- 1.6 | 2026-08-13 | 同步 RFC-0013：固定普通 unit identity 投影、reserved Foundation 全局接收、同契约 C 类型派生与禁 wrapper 规则。
- 1.5 | 2026-06-28 | §9.4 SDK 输出契约改用 OpenFSN canonical `<SdkSurface>` 文件名，与 `SPEC-SDK` 1.8 / `SPEC-Repo` 1.7 同源；Generator 模板实现迁移另行跟进。
- 1.4 | 2026-06-27 | requirements 速查「四类 SDK」改为 v1 核心 + 注册表扩展路径表述；与 RFC 0001 同源。
- 1.3 | 2026-06-26 | §9.4 产出表增 4e Java / 4f Python（注册表扩展）；增「注册表扩展路径」强制段落，指针 `sdk-target-registry.md`；正文其余语义不变。
- 1.2 | 2026-06-21 | 对齐 SpecV1 当前节集：`type` 改为 `doc.spec`，新增 `parent` 节，`overview` 补 `purpose` / `background` / `targetAudience` / `scopeBoundary` 四子节，`requirements` 拆 `###` 子节并改 guidance，`currentStatus` 补 `stage` / `currentGoal` / `progressSummary` 三子节，产物路径 `generated/` → `dist/`；正文规范语义不变。
- 1.1 | 2026-06-04 | 从 `UniversalV1` 升级为 `SpecV1` 强模板，补齐 P/F/T，正文语义不变。
- 1.0 | 2026-06-03 | 从 `SPEC-Compiler.md` P4 机械拆分为子文档，保留原章节正文语义。
