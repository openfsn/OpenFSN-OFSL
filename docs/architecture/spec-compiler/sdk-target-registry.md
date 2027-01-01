---
id: ofsl-architecture-spec-compiler-sdk-target-registry
type: doc.spec
protocol: aiep@1.0
template: SpecV1
status: active
module: docs
version: "1.9"
datetime: "2026-09-29T23:50:00+08:00"
---

# title [SPEC-Compiler：OFSL SDK 目标注册表、模板分组与模块交付配置闭合规范]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本规格定义 OFSL **SDK Target Registry**（`ofsl/registry/sdk-targets.json`）与 **Module Delivery Profile**（`ofsl/registry/modules.json`）的字段、职责分层、闭合门禁与增量注册规则，使 Generator、打包、构建与矩阵测试通过注册表增量扩展 SDK 路径，而非每次大改主链路脚本。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级受管文档 |
| `overview` | 目的、背景、读者与范围边界 |
| `scope` | 涵盖与不涵盖的内容 |
| `requirements` | 注册表字段与分层职责速查 |
| `principles` | 注册表、模块清单、闭合门禁与增量注册完整条款 |
| `structuredRules` | 可审计硬约束 |
| `featureList` | 可追踪规范条目 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/architecture/OFSL-Architecture.md](OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

定义 SDK 路径的 **唯一注册机制**：当前 Generator target 集、后端、模板组、矩阵 adapter、打包形态与构建需求均由 JSON 注册表声明；Generator emit、质量门禁、SDK 打包与矩阵测试 **只读注册表执行**。active target 仅为 `ts`、`cpp_sdk`；C ABI / Native / WASM always-emit，JS 为 TS 派生面。RFC-0029 / Plan0041 已退役 Node/Java/PHP/Python frozen target 与兼容入口，当前不存在 frozen target，且不得恢复 alias / fallback / `includeFrozen`；历史 RFC / receipt 仅说明旧状态。禁止在 `generate-from-idl.mjs` 内联维护第二份 target 清单。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

历史背景：OFSL 曾交付 TS / C++ SDK / Node / PHP / Java / Python 六路径，且 **RFC 0002（approved）** 曾将 `crypto` 矩阵 tier-1 扩展为 `wasm`、`node`、`cpp`、`java`、`python`（`php` 为 tier-2）。当前状态以 live `ofsl/registry/sdk-targets.json` 与 RFC-0029 为准：默认 pipeline 仅选择 `ts` / `cpp_sdk`，Node/Java/PHP/Python target 与兼容入口已退役；RFC-0002 矩阵和历史 receipt 仅记载旧状态，不授权重新启用 retired target。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 Generator 维护者、SDK 路径维护者、CI 门禁维护者与 AI 协作代理。读者应能判断：新增 SDK 路径应改哪些 JSON、哪些文件 **禁止** 改；`idlc-schema-map` 与 `sdk-targets` 的职责边界；闭合门禁应校验什么。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

| 覆盖 | 不覆盖 |
|---|---|
| `sdk-targets.json` / `modules.json` 字段与 SSOT 关系 | IDL / IR 字段语义（SPEC-IDL-IR） |
| 与 `idlc-schema-map.json` 的职责分界 | EJS 受限子集细则（template-engine） |
| 闭合门禁规则 | 各语言 SDK 方法级规范（SPEC-SDK §13.6） |
| 增量注册流程与 RFC 触发 | C++ Core 算法实现 |

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

**本文档涵盖**：

- SDK Target 与 Module Delivery Profile 的 JSON 结构与 SSOT 关系
- Generator / 打包 / 构建 / 矩阵测试对注册表的只读消费规则
- `check-sdk-target-registry` 闭合门禁条目
- 增量注册新 SDK 路径的强制步骤

**不在本文档**：

| 内容 | 去 |
|------|---|
| 模板 `reads_fields` 契约 | `idlc-schema-map.json` + [generator-contracts.md](generator-contracts.md) §9.4.1 |
| 已退役语言的历史规则 | [SPEC-SDK.md](../SPEC-SDK.md) 历史记录；不构成当前 target 契约 |
| 矩阵向量 JSON 格式 | [matrix-test-framework.md](../../development/modules/_tooling/matrix-test-framework.md) |

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

| 条目 | 规范要点 |
|------|---------|
| R1 双层 SSOT | `sdk-targets` 定义全局 target；`modules` 定义每模块启用子集 |
| R2 与 map 分界 | `reads_fields` 只在 `idlc-schema-map`；target 只引用模板 `path` |
| R3 emit 驱动 | Generator 从注册表展开模板列表，禁止内联 `templates[]` |
| R4 下游只读 | 打包 / CMake / 矩阵 adapter 注册从 `modules` + `sdk-targets` 推导 |
| R5 闭合门禁 | `check:sdk-target-registry` 校验注册表与磁盘 / adapter 一致 |
| R6 增量注册 | 新 target 只允许注册表 + 模板 + 薄 adapter，禁止改 emit 主循环 |
| R7 RFC | 新 `backend` 枚举值或 tier-1 矩阵范围扩展须 RFC |

## principles [注册表规范细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### layerResponsibility [职责分层]

| 制品 | 路径 | 职责 | 禁止 |
|---|---|---|---|
| JSON IDL | `ofsl/idl/<m>/<m>.json` | 模块契约语义 | 声明启用哪些 SDK |
| 模板字段契约 | `generator/src/idlc-schema-map.json` | 模板 ↔ IDL `reads_fields` | 声明启用哪些 SDK |
| SDK Target 注册表 | `ofsl/registry/sdk-targets.json` | 全局 SDK 路径定义 | `reads_fields`、IDL 语义 |
| 模块交付清单 | `ofsl/registry/modules.json` | 每模块启用的 target、tier、构建脚本与 Core invocation binding | 定义 target 全局属性或 IDL 语义 |
| Generator emit | `scripts/generator/generate-from-idl.mjs` | IDL 校验 + ctx + 渲染写盘 | 内联 target 列表 |
| 注册表加载 | `scripts/generator/load-sdk-targets.mjs` | 展开 `templateGroup` → 输出路径 | 渲染、IDL 校验 |
| 闭合门禁 | `scripts/quality/check-sdk-target-registry.mjs` | 注册表闭合 | emit 或测试执行 |

### sdkTargetFields [sdk-targets.json：SDK Target 字段]

每个 target 描述一条 **物理 SDK 交付路径**（与 `SPEC-SDK` 路径矩阵一行对应）：

| 字段 | 类型 | 必须 | 说明 |
|---|---|---|---|
| `id` | string | 是 | 当前稳定标识：`ts`、`cpp_sdk` |
| `distSegment` | string | 是 | 当前 `dist/` 下子目录：`ts`、`cpp_sdk` |
| `backend` | enum | 是 | 见下表 |
| `templateGroup` | string | 是 | 键名，指向同文件 `templateGroups.<name>` |
| `matrixAdapter` | string | 否 | 当前 active 矩阵 adapter id |
| `matrixInvoke` | enum | 否 | `in_process` / `in_process_wasm` / `subprocess_json` |
| `matrixTierDefault` | number | 否 | `1` = tier-1；`2` = tier-2 |
| `pack` | object | 否 | 当前 `{ "kind": "npm|none" }` |
| `buildRequires` | string[] | 否 | 当前 `wasm`、`native` |
| `security` | object | 否 | 子进程与 native 加载安全默认值 |

**`backend` 枚举（v1.0）**：

| 值 | 含义 | 典型路径 |
|---|---|---|
| `wasm` | TS SDK + multi-wasm | `dist/ts/` |
| `native_link` | Header-Only C++ SDK 直连纯 C ABI 动态/导入库（RFC-0064，废除 `*_cpp_sdk_static`） | `dist/cpp_sdk/` |
| 其他旧 native backend | 历史值 | N-API / FFI / JNI / ctypes 后端已退役，不属于当前枚举 |

旧 backend 标识 `native_napi` / `native_ffi` / `native_jni` / `native_ctypes` 仅用于解释历史 registry；当前 schema / registry 不接受。

**`security` 默认值（MUST）**：

| 键 | 要求 |
|---|---|
| `subprocessNoShell` | spawn 必须 `shell: false` |
| `nativeLibAllowlistRoot` | 仅 `build/native/<module>/`（禁任意路径加载） |
| `maxSubprocessBuffer` | 默认 16MB |

**`templateGroups`**：数组元素为 `idlc-schema-map.templates[].path` 的引用；**`output` 路径只来自 map**，展开时替换 `<module>` / `<Module>` 占位符。依 `RFC-0064`（v3.0.0）：`templateGroups.foundation_cpp` 移除 `OFSLError.hpp.ejs`，仅保留 `Foundation.hpp.ejs`/`SecureRandom.hpp.ejs`/`Version.hpp.ejs`/`Capability.hpp.ejs`/`Status.hpp.ejs`（配套底座头 `ofsn_cpp_sdk_base.hpp` 与 `ofsn_cpp_json.hpp`）；`templateGroups.cpp_sdk` 移除 `sdk.cpp.ejs`，改为 Header-Only 模板组 `dto.hpp.ejs`/`sdk.hpp.ejs`/`sdk-owner.hpp.ejs` + 内部测试驱动 `MatrixMain.cpp.ejs`；`cpp_sdk` 保持 active target，Native 仅交付纯 C ABI 动态/导入库（及静态链接组）+ Header-Only 头文件，不再产出 `*_cpp_sdk_static.{lib,a}`。

### modulesFields [modules.json：模块交付字段]

| 字段 | 说明 |
|---|---|
| `modules.<name>.idl` | IDL 相对仓库根路径 |
| `modules.<name>.coreBinding` | 可选 Core invocation binding；schema 只允许显式 `direct_status`，缺省由 loader 归一为 `method_value` |
| `modules.<name>.sdkTargets` | 启用的 `sdk-targets.id` 列表（**子集**） |
| `modules.<name>.matrix.tier1` | adapter id 数组；RFC-0002 的 `node` / `java` / `python` 值仅作历史矩阵记录，不得在当前调度器中注册 |
| `modules.<name>.matrix.tier2` | adapter id 数组；RFC-0002 的 `php` 条目仅作历史矩阵记录，不得在当前调度器中注册 |
| `modules.<name>.matrix.suites` | 默认 `["smoke"]` |
| `modules.<name>.build.wasm` | wasm 构建脚本路径 |
| `modules.<name>.build.native` | native 构建脚本路径 |

#### coreBindingContract [Core invocation binding 契约]

`coreBinding` 的唯一 owner 是 `modules.<module>.coreBinding`。它是 Generator 内部交付配置，不进入 DSL、IR、IDL、C ABI 或 SDK 公共类型；论证是 Core 调用形态属于生成期装配差异，不得污染接口语义或建立第二 registry。

| 维度 | `method_value` | `direct_status` |
|---|---|---|
| registry spelling | 必须省略；schema 不接受显式值 | 必须显式写为 `"direct_status"` |
| loader 归一 | 字段缺省时归一为 `method_value`，不得回写 registry | 保留显式值并向下游传递 |
| 适用范围 | 既有普通 module 的兼容路径 | 当前只允许 RFC-0014 授权的 `numeric`、`math`、`binary` |
| Core 调用模型 | 成员方法返回值/异常适配 | free function 返回 status，消费精确 C carrier |
| 兼容要求 | 缺省路径的生成内容不得因新增字段而漂移 | 只能复用共享 C ABI body，不得新增 capability 私有模板 |

`direct_status` 的数据流固定为：

| 顺序 | 唯一职责 |
|---:|---|
| 1 | `modules.<module>.coreBinding` 声明 opt-in；schema 拒绝未知值 |
| 2 | `load-sdk-targets.mjs` 读取并归一缺省值 |
| 3 | `generate-from-idl.mjs` 将值随 emit job 传递 |
| 4 | emit context 保存归一值并从统一 C ABI model 形成机械 carrier 投影 |
| 5 | shared C ABI body 选择调用形态；target、templateGroup、公开 ABI 均不增加 |

`direct_status` 首版支持域与拒绝边界如下；论证是只接受已经具备精确 C carrier 且不会改变权限、资源或复合编码语义的形态：

| 类别 | 规则 |
|---|---|
| scalar / named enum input | 原样传递精确 C carrier；glue 不重算 enum、domain 或 finiteness |
| direct `string` / `bytes` input | 原样传递 pointer + `uint64_t` length，不复制、不持有 |
| scalar return / 显式 scalar 或 named enum out | glue 先整体 NULL guard，再用精确类型 candidate 调用 Core；仅 `OFSN_OK` 后按 IDL 顺序提交 |
| `string` / `bytes` return | 原样传递 `out_buf`、`out_cap`、`out_len`，两阶段状态由 Core 裁决 |
| MUST fail-closed | auth/`requires`、resource/lifecycle carrier、optional input/return、struct/array/map/`utf8_json`、显式 out 与非 void return 混合、非 scalar/enum out、未知 binding |

新增 `coreBinding` 不新增 SDK target、templateGroup、C ABI symbol、`ofstd_*` wrapper、第二 Core 或第二 registry。若未来扩展到 fail-closed 类别或允许 per-function 混合 binding，必须先形成新的 RFC；当前三 unit 的 opt-in 仅使用 RFC-0014 已批准的 Foundation Integrator 权限。

**矩阵 tier vs 发布 tier（MUST 区分）**：

| 名称 | SSOT | 说明 |
|---|---|---|
| **矩阵 tier** | `modules.json` `matrix.tier1/2` + `matrixTierDefault` | RFC-0002 的 java/python tier-1 是历史记录，不得重新调度已退役 target |
| **发布 tier** | `META-Acceptance.md` §17.1 | 当前默认 release 只覆盖 active `ts` / `cpp_sdk` 与 C ABI / Native / WASM；不存在 frozen target |

**规则**：`modules.*.sdkTargets` 中每一项 **MUST** 存在于 `sdk-targets.targets[]`；`matrix.tier1/2` 中每个 active adapter **MUST** 可解析到 target 的 `matrixAdapter`。闭合校验不得保留或重新调度已退役的 Node/Java/PHP/Python adapter，也不得提供 compatibility 入口。

### registrySpecCochange [注册表变更文档 cochange（AIAudit）]

修改 `ofsl/registry/modules.json` 或 `ofsl/registry/sdk-targets.json` 时，**MUST** 在同一 commit 内同步更新本文档（`docs/architecture/spec-compiler/sdk-target-registry.md`）中对应字段说明、矩阵 tier 表或 `versionHistory`；**禁止** 仅改 JSON 而不更新 SPEC。AIAudit `cochangeRules` 会对注册表路径触发该警告。

### registryClosureGate [闭合门禁（check-sdk-target-registry）]

| # | 规则 |
|---|---|
| 1 | 每个 target 的 `templateGroup` 模板存在于磁盘且在 `idlc-schema-map` 中 |
| 2 | 每个 `modules.*.sdkTargets[]` 存在于 `sdk-targets` |
| 3 | 每个 `matrixAdapter` 有 `tests/framework/adapters/<id>.mjs` 或声明的 `matrixInvoke` |
| 4 | `matrix.tier1/2` 中当前 adapter 均可解析到 active target 的 `matrixAdapter`；历史矩阵值不得进入调度 |
| 5 | `pack.kind != none` 的 target 在 SDK 打包描述中有对应条目 |
| 6 | `buildRequires` 与 `modules.build` 脚本路径存在 |
| 7 | （过渡期）`tests/modules/<m>/matrix.manifest.json` 与 `modules.json` matrix 段一致 |
| 8 | `sdk-targets.json` **不得** 出现 `reads_fields` 键 |

### incrementalRegistration [增量注册流程（强制）]

新增 SDK 路径时 **MUST** 按序执行，**禁止**修改 Generator emit 主循环或 `matrix-runner` 主循环：

1. RFC（新 `backend` 或 tier-1 范围变化时）
2. `sdk-targets.json` 增加 target + `templateGroup`
3. `idlc-schema-map.json` + `generator/templates/<group>/`
4. （可选）`matrix_driver` 子进程驱动模板
5. 薄 `adapters/<id>.mjs` 或复用 `subprocess-json` 基类（`adapters/registry.mjs` 由门禁闭合自动发现）
6. `modules.json` 为目标模块启用 target
7. `emit:generator` + `check:sdk-target-registry` + `test:matrix`

### relationshipH4 [与 H4 / P7 的关系]

- **H4 / P7 不变量**：每条 **active** SDK target（`ts` / `cpp_sdk`）必须由 Generator 产出 **完整可用** 产物；C ABI / Native / WASM always-emit，Native 仅交付纯 C ABI 动态/导入库（及静态链接组）+ Header-Only `cpp_sdk` 头文件（不再产出 `*_cpp_sdk_static.{lib,a}`，`RFC-0064`）；`cpp/core/` 仍是唯一手填层。当前无 frozen compatibility target。
- **措辞演进**：「四类 SDK」与「六路径」均为历史交付/兼容表述；当前模块 H4 默认交付面由 active `ts` / `cpp_sdk` 与 C ABI / Native / WASM 构成，扩展须 add-only 登记，不得手写长期 SDK 主体。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/registry-dual-ssot: sdk-targets 定义全局 target，modules 定义每模块启用子集，禁止第三处手写 target 清单; bind=feature/registry-ssot
- policy/registry-map-boundary: reads_fields 仅存在于 idlc-schema-map，sdk-targets 只引用模板 path，output 路径只来自 map; bind=feature/registry-map-boundary
- policy/registry-driven-emit: Generator 必须从注册表展开模板列表，禁止在 generate-from-idl 内联 templates 数组; bind=feature/registry-driven-emit
- policy/registry-closure-gate: check:sdk-target-registry 必须校验 target/template/adapter/pack/build 闭合，失败须 fail-fast; bind=feature/registry-closure-gate
- policy/registry-incremental-only: 新增 SDK 路径只允许注册表+模板+薄 adapter 增量，禁止改 emit/runner 主循环; bind=feature/incremental-registration
- policy/registry-security-defaults: subprocess_json adapter 必须 shell:false、native lib allowlist、stdout buffer 上限; bind=feature/registry-security
- policy/registry-rfc-backend: 新增 backend 枚举或 tier-1 矩阵范围扩展必须先 RFC; bind=feature/registry-rfc
- policy/registry-spec-cochange: 修改 modules.json 或 sdk-targets.json 须同 commit 更新 sdk-target-registry.md; bind=feature/registry-ssot
- policy/module-core-binding-owner: coreBinding唯一owner为modules.<module>，schema只接受显式direct_status，缺省由loader归一method_value且不回写；direct_status仅限RFC-0014三unit和受限carrier域，其他形态fail-closed，禁止新增target/templateGroup/ABI/registry; bind=feature/module-core-binding-profile

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/registry-ssot: done: 定义 sdk-targets 与 modules 双层 SSOT 职责; type=doc; files=docs/architecture/spec-compiler/sdk-target-registry.md; tests=docs/architecture/spec-compiler/sdk-target-registry.md
- feature/registry-map-boundary: done: 定义与 idlc-schema-map 的职责分界; type=doc; files=docs/architecture/spec-compiler/sdk-target-registry.md; tests=docs/architecture/spec-compiler/sdk-target-registry.md
- feature/registry-driven-emit: done: Generator 从注册表驱动 emit（T1 代码）; type=code; files=scripts/generator/generate-from-idl.mjs,scripts/generator/load-sdk-targets.mjs; tests=scripts/generator/generate-from-idl.mjs
- feature/registry-closure-gate: done: check-sdk-target-registry 闭合规则（T1 代码）; type=code; files=scripts/quality/check-sdk-target-registry.mjs; tests=scripts/quality/check-sdk-target-registry.mjs
- feature/incremental-registration: done: 定义增量注册强制步骤; type=doc; files=docs/architecture/spec-compiler/sdk-target-registry.md; tests=docs/architecture/spec-compiler/sdk-target-registry.md
- feature/registry-security: done: 定义子进程与 native 加载安全默认值; type=doc; files=docs/architecture/spec-compiler/sdk-target-registry.md; tests=docs/architecture/spec-compiler/sdk-target-registry.md
- feature/registry-rfc: done: RFC 0002 java/python 矩阵 tier-1 升格保留为历史治理记录；当前不得重新注册已退役 adapter; type=doc; files=docs/architecture/spec-compiler/sdk-target-registry.md; tests=docs/architecture/spec-compiler/sdk-target-registry.md
- feature/module-core-binding-profile: done: 定义module级Core invocation binding唯一owner、默认兼容、direct_status受限支持域与单链传递规则，不提升Plan 0025阶段; type=doc; files=docs/architecture/spec-compiler/sdk-target-registry.md,docs/architecture/spec-compiler/generator-contracts.md; tests=tests/generator/directStatusCoreBinding.test.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

以下 RFC-0002 registry 验收为历史记录，不表示旧 adapter 仍受支持。

- test/rfc0002-matrix-tier1-registry: pass: java/python tier1 升格与 check:sdk-target-registry 通过; covers=policy/registry-rfc-backend; reviewed=Cursor; datetime=2026-06-28T01:00:00+08:00
- test/sdk-target-registry-code: pass: 注册表 JSON、load 层、check 脚本与 Generator 去内联落地; tests=scripts/generator/generate-from-idl.mjs,scripts/quality/check-sdk-target-registry.mjs; covers=policy/registry-driven-emit,policy/registry-closure-gate; reviewed=Claude; datetime=2026-06-27T12:00:00+08:00
- test/sdk-target-registry-spec-doc: pass: 架构 SPEC 文档落盘，P/F/T 自洽; covers=policy/registry-dual-ssot,policy/registry-map-boundary,policy/registry-incremental-only; reviewed=Claude; datetime=2026-06-26T23:45:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

**规范 active；Plan0041 删除实现与最终验收均已完成**；live `ofsl/registry/sdk-targets.json` 当前仅有 active `ts` / `cpp_sdk`。RFC-0029 / Plan0041 已退役 Node/Java/PHP/Python target 与兼容入口；V1-final exact-set/tooling 门禁已通过。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持 active Generator target 仅 `ts` / `cpp_sdk`，C ABI / Native / WASM always-emit，JS 由 TS 派生；同步落地 `RFC-0064` 零 STL 零异常 Header-Only `cpp_sdk` 模板组与纯 C ABI 原生交付（废除 `*_cpp_sdk_static` 与 `OFSLError.hpp.ejs`/`sdk.cpp.ejs`），严禁恢复已退役 target 或任何 alias/fallback/`includeFrozen`。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

T1 注册表 JSON、load 层、闭合门禁与 Generator 去内联已完成；**RFC 0002 Scope A**（java/python 矩阵 tier-1）仅保留为历史记录；T2 subprocess-json 基类与 active adapter registry 已交付。Plan0041 删除实现与 V1-final exact-set/tooling acceptance 已完成，当前无 Node/Java/PHP/Python target、frozen template/adapter 或兼容入口。历史 RFC / receipt 不变。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.10 | 2026-12-30 | 生效落地 `RFC-0064`（满足 `policy/registry-spec-cochange`）：同步 `templateGroups.foundation_cpp`（移除 `OFSLError.hpp.ejs`，保留 `Foundation`/`SecureRandom`/`Version`/`Capability`/`Status.hpp.ejs`）与 `templateGroups.cpp_sdk`（移除 `sdk.cpp.ejs`，改为 Header-Only 模板组 `dto`/`sdk`/`sdk-owner.hpp.ejs` + 内部测试驱动 `MatrixMain.cpp.ejs`）；明确 `cpp_sdk` 保持 active target，Native 仅交付纯 C ABI 动态/导入库（及静态链接组）+ Header-Only 头文件，不再产出 `*_cpp_sdk_static.{lib,a}`。
- 1.9 | 2026-09-29 | 同步 Plan0041 V1-final exact-set/tooling 门禁通过；保持 active-only registry 与历史证据边界。
- 1.8 | 2026-09-29 | 同步 RFC-0029 / Plan0041 实施状态：四 frozen target 与兼容入口已退役；V1-final exact-set/tooling acceptance pending，历史 RFC / receipt 保留。
- 1.6 | 2026-08-23 | 对齐 RFC-0019：明确 active `ts` / `cpp_sdk`、C ABI/Native/WASM always-emit、frozen compatibility 资产与 RFC-0002 历史矩阵边界。
- 1.5 | 2026-08-14 | 同步 module coreBinding：冻结唯一 owner、method_value 缺省、direct_status 受限支持域、fail-closed 与单链传递规则。
- 1.4 | 2026-06-28 | 增补 registrySpecCochange 与 policy/registry-spec-cochange（AIAudit 注册表 cochange 闭合）。
- 1.3 | 2026-06-28 | RFC 0002 java/python 矩阵 tier-1 升格同步；补矩阵 tier vs 发布 tier 分层表。
- 1.2 | 2026-06-27 | T1 代码落地：featureList/acceptanceRecords/currentStatus 刷新为 done/pass。
- 1.0 | 2026-06-26 | 首版：SDK Target Registry 与 Module Delivery Profile 架构 SSOT、职责分层、闭合门禁与增量注册规则。
