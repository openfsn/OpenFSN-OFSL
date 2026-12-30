---
id: ofsl-architecture-meta-acceptance
type: doc.spec
protocol: aiep@1.0
template: SpecV1
status: active
module: docs
version: "1.9"
datetime: "2026-12-21T12:30:00+08:00"
---

# title [META-Acceptance：验收门禁、演进路线与工具链兼容矩阵]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**版本**：V1.3
**地位**：本文档承载 OFSL **发布门禁验收清单、ABI / IDL Schema 演进路线、工具链版本兼容矩阵**——是发布、RFC、版本升级时的强制参考。
**前置阅读**：`docs/architecture/OFSL-Architecture.md`（主文档）+ 任务相关 SPEC。

---

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 本规格的系统介绍、目标读者和地位 |
| `scope` | 本规格涵盖与不涵盖的内容边界 |
| `requirements` | 验收门禁、演进路线与工具链兼容矩阵的章节速查索引 |
| `principles` | 验收门禁、演进路线与工具链兼容矩阵的完整规范条款 |
| `structuredRules` | 可审计的验收 / 演进 / 工具链硬约束 |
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

本文档定义 OFSL 标准库的发布门禁验收清单、阶段演进路线、ABI 与 Schema 演进锚点，以及工具链组件版本兼容矩阵。它是发布、RFC、版本升级时的强制参考，用于判定阶段交付是否满足可发布、可演进、可审计的最低条件。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSL 由 DSL → IR → IDL → Generator → C++ Core → Native / WASM → SDK → 测试审计的主链路交付。缺少统一验收与版本演进锚点时，发布判断、RFC 评审和工具链升级容易混淆局部通过与整体交付；本文集中承载这些门禁与矩阵。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 维护者、发布负责人、AI 协作代理和 Code Review 审查者。建议先读 `OFSL-Architecture.md`（主文档）与任务相关 SPEC，再用本文判定发布门禁、演进规划与工具链版本兼容性。需要字段级或架构级判断时回到对应 SPEC 与架构 SSOT。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文覆盖验收标准、平台 / 路径 tier 矩阵、阶段路线、ABI 与 Schema 演进锚点、工具链组件版本号约定、兼容矩阵、未知字段分层规则、CI 强制校验项与版本号写入位置。它**不**定义字段级规则（见各 SPEC）、命名规则 / 目录结构 / 禁止行为红线（见 SPEC-Repo）、15 条核心原则（见 OFSL-Architecture §4），也不替代 `META-Governance-Release` 的 RFC / baseline / release 报告流程。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

**本文档涵盖**：

- 验收标准（架构 / 单次 Verify / 完整产出 / 内存 / 跨语言一致 / 测试覆盖率等）
- 平台 / 路径优先级（tier 矩阵）
- 阶段路线（v1 / v2 / v3+）
- ABI 与 Schema 演进锚点
- 工具链组件版本号约定
- 兼容矩阵
- 未知字段处理：编译期写入 vs Generator 消费的分层强制规则
- CI 强制校验项
- 版本号写入位置
- 机器可执行契约与 release 报告 schema 的入口（详见 SPEC-Executable-Contracts）
- RFC / baseline / artifact manifest / audit_report 流程（详见 META-Governance-Release）

**不在本文档**：

| 内容 | 去 |
|------|---|
| 字段级规则 | 各 SPEC |
| 命名规则、目录结构、禁止行为红线 | SPEC-Repo |
| 15 条核心原则 | OFSL-Architecture §4 |

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

**章节速查**：

| § | 标题 |
|---|------|
| 15 | 验收标准（发布门禁清单） |
| 17.1 | 平台 / 路径优先级 tier 矩阵 |
| 17.2 | 阶段路线（v1 / v2 / v3+） |
| 17.3 | ABI 与 Schema 演进锚点 |
| 18.1 | 工具链组件版本号约定 |
| 18.2 | 兼容矩阵 + 未知字段分层规则 |
| 18.3 | CI 强制校验 |
| 18.4 | 版本号写入位置 |

## principles [验收与演进规范条款]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### acceptanceGate [15. 验收标准（发布门禁清单）]

引用：必须**全部满足**方可视为阶段交付。

| 维度 | 标准 |
|------|------|
| 架构 | 与主链路一致：DSL → AST → IR → JSON IDL → Generator → C++ Core → Native / WASM 双轨 → 注册表已启用 SDK 路径 → 测试审计 |
| 单次 Verify | 编译期**唯一** Verify 步骤为 `VerifyIRPass`（SPEC-Compiler §9.1）；JSON IDL 由 EmitIDLPass 直出，**无**独立 IDL Verify |
| Generator 完整产出 | 对每个交付模块产出 OFSL-Core §C8 表中**全部 5 类**文件；`modules.json` 已启用的 active SDK target 均为**完整可用**产物；当前 active target 为 `ts` / `cpp_sdk`，C ABI、Native、WASM 为 always-emit 交付面，JS 由 TypeScript 派生；Node/PHP/Java/Python 为 frozen 兼容资产，不进入默认生成 / 构建 / 测试 / matrix / pack / materialize / release；唯一手写层是 `cpp/core/<module>/` 中的 C++ Core 实现 |
| 功能 | `decrypt(encrypt(x)) == x`（在约定类型与错误码语义下） |
| 内存 | 无明确泄漏；`ofsn_<module>_create` / `ofsn_<module>_destroy` 配对释放可验证；`ofsn_alloc` / `ofsn_free` 强配对，**禁止**与 host `malloc` / `free`、wasm `_malloc` / `_free`、C++ `new` / `delete` 混用 |
| 跨语言一致（tier-1，发布门禁） | **C++ SDK（Native直链）+ TypeScript SDK（WASM）**在相同测试向量下行为一致；任一不一致都阻塞发布 |
| 冻结兼容路径 | Node/PHP/Java/Python不交付且不进入默认matrix/release；显式兼容运行的结果单独报告，不提升v1门禁声明 |
| `binaryUnit` 与 `.wasm`（RFC-0055） | 按 `binaryUnit` 产单 `.wasm` 与原生库；CI 必过同/跨 `binaryUnit` 句柄正负测、`wasmAssetIdentity` 与 `.wasm` 体积对比、安全限额及双轨语料（SPEC-SDK §13.6） |
| 可重复生成 | DSL → IDL 与 Generator 的 `--check` 模式通过；同一 IDL + 同一模板版本字节级一致（SPEC-Compiler §13.10.4） |
| IDL 合规 | IDL 通过 VerifyIRPass 红线检查（SPEC-Compiler §9.2）；SPEC-IDL-IR §7 结构与字段完整；不出现 v1 禁用字段（`attributes.encoding` / `sync` / `_passes.*` / `_provenance.*` 等）；IDL 中不得出现任何 `_` 前缀字段 |
| C API 一致性 | CI 从 JSON IDL shadow generation 生成 C API 头，并与仓库中的 `cpp/c_api/ofsn_<module>.h` 做 AST / 规范化文本 diff；任意差异阻塞发布 |
| 命名 | 符合 SPEC-Repo §10 命名规则；跨语言映射一致；Node.js npm 包带 `-node` 后缀 |
| 禁止行为 | 无 SPEC-Repo §12 所列任何红线违反 |
| 错误处理 | 非零错误码可通过 `ofsn_status_message()` 获取描述，并通过 `ofsn_status_name()` 获取稳定宏名；各 SDK 正确映射为 `OFSLError`（含 `module` / `code` / `name` / `message` 字段，SPEC-CAPI §14.3）；BUFFER_TOO_SMALL 重试协议（SPEC-CAPI §13.3.1）行为符合规范 |
| Canonical JSON | 复合 JSON 输出满足 canonical JSON 规则；Native / WASM / tier-1 SDK snapshot 字节级一致 |
| 静态门禁 | `check:package-metadata`、`check:source-comments` 与 `check:compiler` 通过；不得引用当前 checkout 不存在的 hygiene / DSL meta 脚本作为证据 |
| 机器契约 | `ofsl/schema/*.schema.json`、`ofsl/registry/verify-ir-rules.json`、`ofsl/registry/errors.json` 均通过 schema 校验；`VIR-*` registry 与 SPEC-Compiler §9.2 一致 |
| 模板门禁 | `check:generator-template-contracts` 与 `check:generator` 通过（EJS 受限子集合规，SPEC-Compiler §13.10.2） |
| WASM 合规 | `exports.cmake` 由 Generator 产出且与当前 C API 头文件一致；Emscripten 构建启用 `-fexceptions`；浏览器 SDK 通过 `@openfsn/ofsl-runtime` 加载，无直接 `_malloc` / `_free` 调用 |
| Native 合规 | active C++ SDK不依赖`@openfsn/ofsl-runtime`；C ABI动态/静态库覆盖§17.1 active release矩阵；冻结binding仅显式兼容时检查 |
| C++ 运行时安全 | C++ Core 单元测试和 C API ABI 测试**必须**在 ASAN（AddressSanitizer）+ UBSAN（UndefinedBehaviorSanitizer）下全部通过（零报告）；CI 中须有专用 sanitizer 构建矩阵 |
| 静态分析 | C++ Core 须通过 `clang-tidy` 静态检查（至少启用 `clang-analyzer-*` / `bugprone-*` / `cppcoreguidelines-*` 规则集），零 warning 零 error 方可合并；可在首阶段以子集规则起步并逐步收紧 |
| 测试覆盖率 | **第一阶段**：C++ Core行覆盖≥80%、分支覆盖≥70%；TypeScript/C++ SDK行覆盖≥75%、分支覆盖≥65%；CI由`gcov`/`llvm-cov`与`c8`报告并强制门禁。后续门槛只升不降；降低须RFC |
| 日志合规 | 全组件无直接 `printf` / `std::cout` / `std::cerr` / `console.log`（除 sink 实现内部）；CI 由 grep / lint 拦截 |
| 审计报告 | release 必须包含 `audit_report` 与 `artifact_manifest`，产物路径为 `reports/release/<version>/audit_report.json` 与 `reports/release/<version>/artifact_manifest.json`；两者必须通过 `ofsl/schema/*.schema.json` 校验；任一阻断项为 `ERROR` 时禁止发布 |

### roadmap [17. 演进路线（路线图，非验收）]

引用：本节为**规划性参考**，不构成验收标准；版本演进的强约束以 §15 验收 + OFSL-Architecture §6.2 治理为准。

### tierMatrix [17.1 平台 / 路径优先级（tier 矩阵）]

| Tier | 内容 | 行为 |
|------|------|------|
| **Tier-1 active** | C++ SDK（Native直链）、TypeScript SDK（浏览器/同构WASM） | 发布门禁；CI必须全绿 |
| **Frozen** | Node.js、PHP、Java、Python | 不交付、不默认运行；解冻须新RFC与完整矩阵 |

**Tier-1 平台 / 架构最小覆盖**：

- **Native**：`linux-x86_64`、`linux-aarch64`、`windows-x86_64`、`macos-x86_64`、`macos-aarch64`；
- **WASM**：`wasm32`（浏览器主流：Chromium / Firefox / Safari 最近两个稳定版）；
- **冻结binding**：Node/PHP/Java/Python平台矩阵不进入默认release；显式兼容运行单独记录。

### stageRoadmap [17.2 阶段路线]

| 阶段 | 内容 |
|------|------|
| **v1** | `crypto` 跑通完整链路（DSL → IR → IDL → Generator → C++ Core → multi-wasm + Native → active `ts` / `cpp_sdk` SDK 路径 → 跨语言测试矩阵）；同步 `crypto` 内部周边能力（如 hash 子能力，不作为独立白名单模块）；同步规则用尽（v1 全部 `attributes.async: false`） |
| **v2** | 异步函数（`attributes.async: true`，SPEC-CAPI §13.3.2 规则启用）；`storage` / `network` / `platform` 模块分期落地；`bytes_passthrough` 等性能编码 override（在 IDL Schema major 升级时引入）；跨模块 resource 协作仅允许经 RFC 引入值传递 / tokenized marshal 协议，仍禁止跨 `.wasm` 实例共享裸句柄 |
| **v3+** | 生产级 CI / CD（含 AI 审计）；`filesystem` 的原始 v3 资源模型路线已由 RFC-0012 提前 accepted/implemented，当前候选交付仍受 Plan0033 V1.0.0 release gate 约束；OpenTelemetry / W3C Trace Context 接入；其它模块仅经 RFC + 白名单 |

### abiSchemaEvolution [17.3 ABI 与 Schema 演进锚点]

- 当前 checkout 的 C ABI 兼容锚点是 `baseline/abi/<release-version>/`；`scripts/release/diff-baseline.mjs` 必须证明 `ofsn_*` 符号与 WASM exports add-only。RFC-0013 已批准 `ofsn_abi_get_version`、`ofsn_abi_get_capability_version` 与 `OFSN_ABI_VERSION_*`/`OFSN_OFSTD_VERSION_*`，但在 Plan 0024 生成、运行和 baseline 通过前仍不得写成已执行门禁。
- `idlVersion` 升 major 时所有 IDL 实例需迁移；Generator 必须在同一 minor 周期内同时支持 N 与 N-1。
- `irVersion` 升级**不**对外可见（IR 是内部产物）；只在编译器 / Generator 之间协商。

### v2BreakingAcceptance [17.4 v2 accepted breaking 与唯一候选门禁]

v1 的 release baseline、C API symbols、WASM exports 与 IDL 仍只允许 add-only。v2.0.0 是维护者接受的 RFC-0020 breaking 例外：只有在同一 frozen IDL、`CONTRACT_GREEN`、同 digest 的 `OFSTD_GREEN` 与 `MODULES_GREEN` 全部成立后，才允许一次 cutover 删除旧 active surface；不得通过 alias、fallback、deprecated forwarder、compat shim 或旧新双真源降低 breaking 语义。

allocator quartet 固定为 `ofsn_malloc/calloc/realloc/free`，v2 不得保留 `ofsn_alloc` alias；C++ canonical namespace 为 `openfsn::<owner path>`，C symbol 由 `publicSubject/publicVerb` 机械投影，subject-only 仅限 accepted one-shot。Node/PHP/Java/Python frozen targets、源码与历史证明保持不变且不进入默认 v2 pipeline。portable `Logger.write(LogRecord)` 只投影 `ofsn_log_write`，Runtime `ofsn_log_set_sink/ofsn_log_emit` 保持独立 `native_runtime_abi`。

`CUTOVER_APPLIED` 之后只允许创建一个 clean post-cutover candidate；`build:all`、full CI、每 profile build、pack/materialize、consumer/matrix、quality、package 与 release readback 只能在该 candidate 上按既有 stage planner 各执行一次。任一 source/tree/toolchain/manifest 输入变化都必须创建新的 candidate，未形成 `FINAL_GREEN` 不得写成 release 完成。

### toolchainCompatibility [18. 工具链版本兼容矩阵]

引用：本节解决"DSL Compiler X 是否能产出 IDL Schema Y、Generator Z 是否能消费"的版本依赖问题；任何工具版本升级前先核对本表。

### componentVersioning [18.1 组件版本号约定]

| 组件 | 版本号字段 | 起源位置 | 语义 |
|------|----------|---------|------|
| **IDL Schema** | `idlVersion`（IDL 实例根字段） | `ofsl/idl/<m>/<m>.json`、`ofsl/schema/idl.v1.schema.json` | **对外稳定契约版本**；遵循 semver；**仅 major** 升级允许破坏性变更 |
| **DSL 语法** | `@ofsl.file.version`（contract 源） | `ofsl/dsl/modules/<m>/<m>.ofsl.ts` 元数据头 | 每模块独立 semver；与 IDL Schema **解耦** |
| **DSL Compiler** | 随 OFSL release commit 固定 | `scripts/compiler/**` | 当前没有独立 npm 包或独立 semver；`packages/ofsl-dsl-compiler/` 是目标态而非 live 路径 |
| **Generator** | 随 OFSL release commit 固定 | `scripts/generator/**`、`generator/**` | 当前没有独立 npm 包或独立 semver；模板与 runner 由 release commit 锁定 |
| **`@openfsn/codegen-kit`** | `version` | `packages/codegen-kit/package.json` | 可复用 tooling 原语包版本；不等同 Compiler / Generator 实现 SSOT |
| **`@openfsn/ofsl-consumer-kit`** | `version` | `packages/ofsl-consumer-kit/package.json` | 消费 manifest、route 与 native asset 校验工具版本 |
| **`@openfsn/ofsl-runtime`** | `version` | `packages/ofsl-runtime/package.json` | 独立semver，由openfsn.package.json原包计划投影；TS SDK dependency精确匹配受验Runtime组合，不强制suite齐步 |
| **OFSTD 产品版本** | repo-wide OFSL release SemVer | package metadata + `check-version-sync` | 不设第二产品版本真源；manifest、descriptor、模板、SDK 只消费派生值 |
| **C ABI 兼容锚点** | release baseline bucket + Foundation query | `baseline/abi/<release-version>/<module>/`、生成 `ofsn_abi.h` | C API symbols、capability id 与 WASM exports **只允许 add-only**；查询实现须经 Plan 0024 验收 |

### compatibilityMatrix [18.2 兼容矩阵（v1）]

| 输入 / 输出 | 当前 release commit 的 DSL Compiler | 当前 release commit 的 Generator | Runtime按原包计划固定版本 | C ABI baseline |
|------------|-----------------|--------------|-------------|---------|
| IDL Schema 1.0 | ✅ 产出 | ✅ 消费 | — | — |
| IDL Schema 1.x（同 major） | ✅ 产出（向后兼容） | ✅ 消费（add-only 扩展字段未识别时**警告**而非报错） | — | — |
| IDL Schema 2.0+ | ❌（必须由同一 release 明确升级 Compiler） | ❌（必须由同一 release 明确升级 Generator） | — | — |
| 当前 Generator 产出的浏览器 TS SDK | — | — | `dependencies.@openfsn/ofsl-runtime`精确匹配原包计划Runtime版本 | — |
| Node / PHP / Java / Python SDK target（RFC-0029 / Plan0041已退役） | — | — | 历史证明只读；不恢复target/alias/fallback | — |
| 当前 Generator 产出的 C 头 | — | — | — | 必须通过上一 release 的 `baseline/abi` add-only diff |

**升级规则**：

1. **Compiler / Generator 当前随 release commit 锁定**：不得引用不存在的独立 package 版本证明兼容；独立打包前须先落受管计划并闭合消费测试。
2. **公共 package 任一组件升 major**：触发 RFC 评审（OFSL-Architecture §6.2）；其余组件须提供兼容路径或 shim。
3. **IDL Schema 升 major**（例如 1.0 → 2.0）：所有 IDL 实例需迁移；Generator 必须同时支持 N 与 N-1 两个 major 至少一个 minor 周期，便于灰度。
4. **C ABI 升级**：当前以 `baseline/abi` add-only diff 为硬门禁；移除、改签名、换号或重排均 breaking。RFC-0013 已允许的 Foundation query 仍须同时通过 Schema/Generator、Native/WASM、SDK 与 baseline 门禁。

**未知字段处理：编译期写入 vs Generator 消费必须分层（强制）**：

| 阶段 | 工具 | 输入 | 对未知字段的行为 | 强度 |
|------|------|------|----------------|------|
| **编译期 / 写入期**（DSL → IR → IDL 发射） | VerifyIRPass | 当前编译器版本所知 IR Schema | **`additionalProperties: false`，未知字段 fail-fast**（写出未知字段视为编译器实现 bug 或 schema 滞后） | **强制** |
| **消费期 / 同 major**（已发布 IDL → 各语言绑定） | Generator（可能比 IDL 实例旧或新） | 任意 `idlVersion` 同 major 内 IDL 实例 | 同 major 内 add-only 扩展字段（如 Generator 1.0 遇到 IDL 1.x 新增可选 `attributes.*`）→ **打印 `unknown_field_warning` 但继续生成**，跳过该字段对应的产物路径；**禁止** fail-fast | **强制** |
| **消费期 / 跨 major** | Generator | 跨 major IDL 实例（如 Generator 1.x 拿到 `idlVersion: 2.x`） | **fail-fast**，要求升级 Generator 到对应 major | **强制** |

**职责边界**：

- **写入侧 fail-fast**：保证 VerifyIRPass **永远不会**让未在 schema 中的字段流出到 IDL 制品仓。
- **消费侧 forward-compat warning**：保证生态中"旧 Generator + 新 IDL"在同一 major 内仍可工作；这是 add-only 演进策略可执行的前提。
- **绝不允许**的反向行为：消费侧 fail-fast（破坏 add-only），或写入侧 silent allow（污染制品）。

### ciMandatoryChecks [18.3 CI 强制校验]

| 校验项 | 实施位置 |
|--------|---------|
| IDL 实例 `idlVersion` 与 Schema 文件版本一致 | DSL Compiler `--check` 模式 |
| `ofsl/schema/*.schema.json` 自身合法且 `$id` 唯一 | `scripts/schema/validate-ofsl-schemas.mjs` |
| `ofsl/registry/verify-ir-rules.json` 与 `SPEC-Compiler §9.2` 一致 | `scripts/quality/check-verify-ir-rules.mjs` |
| `ofsl/registry/errors.json` 错误码段位无冲突 | `scripts/quality/check-error-registry.mjs` |
| TS SDK runtime依赖、公共包和consumer manifest与原包计划各自版本一致 | `scripts/quality/check-version-sync.mjs` |
| C API symbols / WASM exports 相对上一 release add-only | `scripts/release/diff-baseline.mjs <version>` |
| Foundation ABI/capability 查询、编号、版本派生与未知 capability fail-closed | Plan 0024 的 Foundation executable contract + Native/WASM/SDK matrix |
| Generator 模板契约与语法可渲染 | `scripts/generator/check-template-contracts.mjs` + `check:generator` |
| DSL meta 与受限语法 | `scripts/compiler/compile-dsl.mjs --check --all-modules` |
| 代码卫生（包 metadata / 源码注释） | `scripts/quality/check-package-metadata.mjs` + `scripts/quality/check-source-comments.mjs` |
| ASAN + UBSAN 构建矩阵 | release required gate；live CI job 未闭合时必须报告 `pending` / `blocked` |
| 测试覆盖率门禁 | release required gate；live coverage job 未闭合时必须报告 `pending` / `blocked` |

### versionSyncLocations [18.4 版本号写入位置（避免散布）]

每次 release 须按版本域分别更新，禁止把 OFSL package release 版本、IDL / IR Schema 版本与 ABI baseline 版本误写成同一个数字：

| 位置 | 字段 |
|------|------|
| 公共/tooling `package.json`与active TS SDK package | 各包version由openfsn.package.json唯一包计划派生；TS SDK runtime dependency匹配该组合 |
| OFSTD manifest / descriptor / templates / SDK | 禁止独立 product version；只消费上述 repo-wide release SemVer 派生值 |
| 当前版本layout解析的`<sdkRoot>/consumer/consumer-manifest.json` | `packages[].version`匹配原包计划各包独立版本；`schemaVersion`独立，旧dist/sdk非当前输入 |
| `reports/release/<version>/artifact_manifest.json` | 顶层 `version` 与 release 参数一致，artifact 文件名 / SHA-256 对应该版本 |
| `ofsl/schema/idl.v1.schema.json`、`ofsl/idl/**` | IDL Schema 独立版本域；同 major add-only，不能强制等于 package release 版本 |
| `ofsl/schema/ir.v1.schema.json`、`ofsl/ir/**` | IR Schema 独立内部版本域，由 Compiler / Generator 同 release commit 协商 |
| `ofsl/registry/errors.json`、`verify-ir-rules.json` | registry 独立版本域，按各自 schema 校验 |
| `baseline/{idl,abi}/<release-version>/` | 以 release 版本分桶；内容通过 add-only diff，不充当 package semver 真源 |

引用：任一 required 位置遗漏视为发布 **fail**；`check-version-sync.mjs` 校验 package release 版本域，schema 校验与 `diff-baseline.mjs` 分别校验契约版本域和 ABI 兼容性。

### currentStableDelivery [18.5 普通稳定交付验收合同]

本节为待实施合同；原owner按Plan0045调度，在同一clean Source S执行。普通release沿唯一layout传version/root/candidateId，build:profiles使用--mode release --candidate-id，不传--candidate-manifest、不进入2.0 runFinalCandidate；保留2.0 reader全部迁移guard。source-declaration先在clean pre-S创建并提交，产生S后才运行formal gates，F只归档/只读核验，不造FINAL_GREEN。

| 批次与原owner | MUST合同/拒绝条件 |
|---|---|
| A sourceArchive | 原create-archive-receipt、release-archive-layout、release-binding及release-archive-receipt.v1.schema增量支持sourceArchive，与candidateArchive互斥。字段mode='release'、candidateId、outputRoot='.'、sourceOutputRoot=唯一layout原outputBaseRoot相对Source的安全路径，可为'.'；formal命令须显式绑定同一root，禁读另一个默认根；inputs仅sdkReceipt/freshReceipt，各含path及原件raw SHA-256，SDK取当前version formal-gates/active-sdk/receipt.json、fresh取原fresh receipt，不另造原件。无环境回退、外部产物替代或隐式V1 Plan0033/旧dist/sdk前置 |
| A完整归档 | required=原artifact/audit/build report、全部canonical formal receipts、SDK/fresh原件、当前baseline record及逐unit文件、Plan0042/0045/0046和原三索引。S祖先、S/F clean、anchor、白名单、普通Git blob及官方doc-op before/after字节链全部保留；真实tgz/delivery逐项hash/size、Source/roots及raw引用均须核验。S→F只复制原字节，不重建/重绑；文档未变无需制造doc-op，改变则完整唯一字节链；2.0与V1原required和断言不放宽 |
| B currentV2 baseline | 原release-baseline/ofstd-formal-profile/extract-baseline/diff-baseline/check-release-baseline接精确version/root/layout/against/recordPath上下文，按active profile精确unit集合逐单元采IDL、C symbols、WASM exports；不合并V2 IDL冒充单schema。保留V1 record/reader；必要新record schema major是tooling记录格式变化，不是IDL Schema major批准 |
| B独立参考/提升 | 候选实际值须从同S真实重采集并readback，与独立expected比较；初始V2参考仅Plan0046精确提案，维护者批准前NO-GO。缺baseline不能自动首发；改签/删符号/漏unit/错root/同版本覆盖/基准与产物协同篡改均拒绝。candidate snapshot可先生成供baseline gate使用，不能自证稳定；immutable正式bucket提升/GO须按原owner graph闭合全部required receipts，不把baseline gate自身receipt作为snapshot生成前置，不删gate解循环；后续against须指明受支持正式基准，旧0.8 add-only或2.0 cutover批准不能代替当前首签 |

### currentStableRepro [18.6 双Source重现与原owner]

| 批次与原owner | MUST合同/拒绝条件 |
|---|---|
| C双Source重现 | 原check-reproducible-build在两个clean Source checkout、同逻辑配置C、各独立物理root真实构建；snapshot路径只读唯一layout，包名与各独立version来自原package plan，codegen-kit取自身source。真实包raw及API/exports差异不得归一化抹掉；保留原metadata normalization、7 scopes、exact units、无workspace/sibling/link/network fallback及其拒绝断言 |
| SDK/fresh接线 | 原check-sdk-packages/check-fresh-offline-consumers及各原receipt/readback owner解除普通分支旧temp布局硬编码，只接同一Source/layout/package plan与真实运行；保留隔离消费者、无源码/绝对路径/workspace泄漏、平台/权限/安全与全部required门禁，不以smoke、fixture或新wrapper替代 |

现存 `scripts/release/{create-archive-receipt,extract-baseline,diff-baseline,lib/*}.mjs`、`tests/release/*.test.mjs` 与 `tests/ofstd/release/{check-release-baseline,check-reproducible-build,check-sdk-packages,check-fresh-offline-consumers}.mjs` 仅为扩展 owner，不代表本节已通过；新测试文件须先标 proposed 再落地。最终真实 ci、全 profile、required 平台、安全与 strict archive readback 仍必需，局部通过不签 GO。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/acceptance-gate-all-pass: §15 全部发布维度必须通过，任一架构、Verify、产出、功能、内存、跨语言、WASM/Native、安全、覆盖率、日志或审计项失败即阻塞; bind=feature/acceptance-gate
- policy/coverage-only-raise: 覆盖率按阶段 80/70→85/75→90/80 只升不降，降低门槛须 RFC; bind=feature/acceptance-gate
- policy/tier-matrix: active仅C++ Native/TS WASM(Win/Linux-x64/Web必过含ASan+UBSan，6维静态100% PASS，无宿主机交叉冒烟pending)；binaryUnit句柄正负测与.wasm对比必过；禁恢复退役target; bind=feature/tier-matrix
- policy/roadmap-non-gate: v1/v2/v3+ 路线仅作规划，验收以 §15 与 Architecture §6.2 为准; bind=feature/roadmap
- policy/abi-schema-anchor: v1 baseline 只允许 add-only；v2 RFC-0020 仅一次 cutover 删除旧面且禁 alias/fallback/shim；Foundation query 在各 major 内 only-add，IDL major 须迁移并同时支持 N/N-1，IR 不对外; bind=feature/abi-schema-evolution,feature/v2-breaking-acceptance
- policy/toolchain-version-source: Compiler/Generator 随 release commit 固定；codegen-kit、consumer-kit、runtime、SDK 版本只读 live package metadata; bind=feature/toolchain-versioning
- policy/unknown-field-layering: 写入侧 `additionalProperties:false` fail-fast；同 major 消费 warning 继续，跨 major fail-fast，禁止反向行为; bind=feature/compat-matrix
- policy/ci-mandatory-checks: §18.3 必须使用 live 路径；未物化 sanitizer/coverage 保持 pending/blocked，不得伪造通过; bind=feature/ci-enforcement
- policy/version-sync-all-locations: release 分别校验 package、IDL/IR、registry、ABI baseline 版本域；禁止第二真源或局部冒充 release 通过; bind=feature/version-sync
- policy/v2-single-post-cutover-candidate: `CUTOVER_APPLIED` 后 full/profile/package/release 只允许一个 clean post-cutover candidate，任何输入变化创建新 candidate，禁止按类/模块重复完整流程或用旧 candidate readback; bind=feature/v2-breaking-acceptance
- policy/v2-frozen-targets-unchanged: 原Node/PHP/Java/Python frozen历史证明保留；RFC-0029/Plan0041已退役target和兼容入口，不进入当前generate/build/test/matrix/pack/materialize/release，不恢复target/alias/fallback; bind=feature/v2-breaking-acceptance
- policy/v2-logger-two-layer: portable `Logger.write(LogRecord)` 只生成 `ofsn_log_write`，Runtime `ofsn_log_set_sink/ofsn_log_emit` 保持独立 native_runtime_abi，禁止第二 sink registry/API; bind=feature/v2-breaking-acceptance

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/acceptance-gate: done: 定义 §15 全维度门禁与覆盖率只升不降; type=doc; files=docs/architecture/META-Acceptance.md; tests=docs/architecture/META-Acceptance.md
- feature/tier-matrix: done: 定义 active tier-1、frozen target 与平台最小集; type=doc; files=docs/architecture/META-Acceptance.md; tests=docs/architecture/META-Acceptance.md
- feature/roadmap: done: 定义 v1/v2/v3+ 非验收路线; type=doc; files=docs/architecture/META-Acceptance.md; tests=docs/architecture/META-Acceptance.md
- feature/abi-schema-evolution: done: 定义 baseline/query only-add 与 IDL/IR 分层; type=doc; files=docs/architecture/META-Acceptance.md; tests=docs/architecture/META-Acceptance.md
- feature/toolchain-versioning: done: 定义工具链版本来源与升级粒度; type=doc; files=docs/architecture/META-Acceptance.md; tests=docs/architecture/META-Acceptance.md
- feature/compat-matrix: done: 定义 v1 兼容矩阵与未知字段分层; type=doc; files=docs/architecture/META-Acceptance.md; tests=docs/architecture/META-Acceptance.md
- feature/ci-enforcement: partial: live 校验已映射，sanitizer/coverage 尚未闭合; type=doc; files=docs/architecture/META-Acceptance.md; tests=scripts/quality,scripts/release
- feature/version-sync: partial: package/manifest 有机检，完整 release 仍待闭合; type=code; files=docs/architecture/META-Acceptance.md,scripts/quality/check-version-sync.mjs; tests=tests/release/versionSync.test.mjs
- feature/v2-breaking-acceptance: partial: 已同步 v1 add-only、v2 accepted 例外、allocator/projection、frozen target 与唯一 candidate；各 GREEN 仍 pending; type=doc; files=docs/architecture/META-Acceptance.md,docs/rfc/RFC-0020-ofsl-v2-layered-public-surface-breaking-upgrade.md,docs/_tooling/plan/0038-ofsl-v2-final-candidate-acceptance-plan.md; tests=docs/root/spec/0002-ofsl-v2-migration-manifest-and-candidate-protocol.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/meta-acceptance-live-version-gates: blocked: live 路径与版本域已校正，package focused 门禁通过；0.1.0 ABI/IDL baseline 当前非 add-only，sanitizer、coverage 与完整 release gate 未闭合，不得声明本规格全部实现完成; covers=policy/abi-schema-anchor,policy/toolchain-version-source,policy/ci-mandatory-checks,policy/version-sync-all-locations; reviewed=Codex-main; datetime=2026-07-19T08:30:10+08:00
- test/meta-acceptance-specv1-migration: pass: AIAudit 黑盒审计返回 `aiaudit.template-binding.ok`，本文 `SpecV1` 模板绑定通过；验收门禁 / tier 矩阵 / 演进路线 / 演进锚点 / 工具链版本 / 兼容矩阵 / CI 校验 / 版本同步全部 policy 已绑定本文件 feature，P/F/T 交叉引用自洽; covers=policy/acceptance-gate-all-pass,policy/coverage-only-raise,policy/tier-matrix,policy/roadmap-non-gate,policy/abi-schema-anchor,policy/toolchain-version-source,policy/unknown-field-layering,policy/ci-mandatory-checks,policy/version-sync-all-locations; reviewed=Claude; datetime=2026-06-04T00:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active 状态，运行在 `SpecV1` 强模板（验收门禁 / tier 矩阵 / 演进路线 / 演进锚点 / 工具链版本 / 兼容矩阵 / CI 校验 / 版本同步的 P/F/T 三元）之上。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是维持本文作为OFSL active SDK发布验收与版本演进的强制参考；冻结target只保留兼容资产，不进入默认门禁。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已同步RFC-0019 active/frozen口径：v1默认跨语言一致性只覆盖 C++ Native 与 TS WASM；Node/PHP/Java/Python 显式兼容结果不能替代 active 门禁或提升 release 声明。RFC-0020 v2链已按同一migration run闭合`CONTRACT_GREEN→OFSTD_GREEN→MODULES_GREEN→CUTOVER_APPLIED`，唯一post-cutover候选`ofsl-v2-d3f9c01446cebb7b`的32个stage与1369个artifact通过并签发`FINAL_GREEN`，允许声明本地最终主线验收通过。历史failed manifest归档、正式archive `F`和外向release仍未闭合或授权；Plan0033 V1.0.0 technical GO=NO-GO是独立历史发布线，不得与本次v2本地候选结论互相替代。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.9 | 2026-12-21 | 生效落地 `RFC-0055`/`0056`：补入 `binaryUnit` 句柄正负测与 `.wasm` 体积对比、安全限额与双轨语料门禁，以及 6 维静态 100% PASS + Win/WSL/Web 必过与无宿主机交叉冒烟 `pending` 口径。
- 1.8 | 2026-08-29 | 同步唯一v2候选`FINAL_GREEN`本地验收事实，并保持历史failed manifest归档、正式archive `F`和外向release声明上限分离。
- 1.7 | 2026-08-23 | 激活 Batch0 v2 Acceptance SSOT：同步 v1 add-only/v2 accepted breaking 例外、allocator quartet 无 alias、`openfsn`/subject+verb projection、frozen targets 不变与 single clean post-cutover candidate；实现与 GREEN 仍 pending。
- 1.6 | 2026-08-23 | 按 RFC-0019 修正 active/frozen target 口径，补充 C ABI/Native/WASM always-emit、JS 派生面及 Plan0033/0034 的候选交付与正式 release 状态边界。
- 1.5 | 2026-08-16 | RFC-0019将release tier-1收敛为C++ Native与TS WASM，Node/PHP/Java/Python转为冻结非门禁路径。
- 1.4 | 2026-08-13 | 同步 RFC-0013：纳入 Foundation ABI/capability 查询、repo-wide OFSTD 版本真源与分层验收门禁。
- 1.3 | 2026-07-19 | 按 live checkout 校正版本域与实施路径：Compiler / Generator 随 release commit 固定，runtime 位于 `packages/ofsl-runtime`，C ABI 当前以 baseline add-only diff 为锚；不存在的 ABI / template / DSL meta / hygiene 脚本不再被写成已执行门禁。
- 1.2 | 2026-06-29 | 按 live registry 修正验收口径：发布验收链路从“4 个完整 SDK”改为注册表已启用 SDK 路径；记录当前 `crypto` 启用 Java / Python，并明确 matrix tier-1 不扩展 release tier-1。
- 1.1 | 2026-06-04 | 从 `UniversalV1` 升级为 `SpecV1` 强模板，补齐 feature / policy / test 三元追踪，正文规范语义不变。
- 1.0 | 2026-06-03 | 迁移为 AIAudit `UniversalV1` 可审计文档外壳，保留原正文语义。
