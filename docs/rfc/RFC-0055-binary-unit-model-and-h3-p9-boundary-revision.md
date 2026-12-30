---
id: ofsl-rfc-0055-binary-unit-model-and-h3-p9-boundary-revision
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: _cross-module
version: "1.0.0"
datetime: "2026-12-21T12:30:00+08:00"
rfc: "0055"
title: binary-unit-model-and-h3-p9-boundary-revision
created: "2026-12-21"
owners: OpenFSN
approvers: "OFSL-maintainer"
triggers: runtime_pal_public_surface, module_dependency
related_prs: none
supersedes: none
superseded_by: none
---

# title [RFC-0055 二进制单元（binaryUnit）隔离模型、H3/P9/SPEC-SDK §13.6.0 架构修订与零公开三方接口决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

将 multi-wasm 与原生隔离边界从契约单元上移至二进制单元（binaryUnit），冻结零公开第三方开源库接口、v2 allocator 四件套与 security-limits 生成链边界，并列出 10 份架构文档精确修订草案。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `decision` | 决策 |
| `alternatives` | 备选方案 |
| `consequences` | 影响评估 |
| `structuredRules` | 约束规则 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |
| `featureList` | 关联功能 |
| `acceptanceRecords` | 验收记录 |
| `references` | 参考文档 |
| `appendix` | 附录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL 项目架构](../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

解决 7 组大模块拆分（`36 → 53` 契约单元）后若强制“每契约单元一 `.wasm`/一动态库”带来的句柄割裂与包体/实例化膨胀问题，确立**契约单元与二进制单元解耦**模型，同步固化 Layer 0 零公开三方接口原则及 Runtime/C ABI 公共面安全增量。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

现行 H3/P9/`SPEC-SDK §13.6.0` 要求每契约单元独立 `.wasm` 且禁跨单元共享句柄。`v2.20` 拆分后（如 `crypto_{primitives,symmetric,asymmetric,stream}` 属于同一 `@openfsn/ofsl-crypto` 包、`filesystem_{io,meta,watch,lock}` 属于同一 `@openfsn/ofsl-filesystem` 包），需要按 `binaryUnit` 共享单一 `.wasm` 实例与内部句柄，同时继续严守跨 `binaryUnit` 物理隔离；此外需引入 `security-limits.json` 生成链与 `ofsn_alloc.h` v2 allocator 四件套支撑安全基线。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 核心架构师、Compiler/Generator/Runtime/CMake/SDK 维护者与独立审计员。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 H3/P9/`SPEC-SDK §13.6.0` 修订、`binaryUnit` Schema/Compiler/Runtime/机检契约、Layer 0 零公开三方接口、Runtime C ABI 增量（`ofsn_alloc.h` 四件套与 `ofsn_security_limits.h`）及 10 份受影响架构文档修订草案清单。**硬生效红线**：本 RFC 获核心维护者正式批准前，现行 H3/P9 约束继续完全有效，严禁任何 Wave 1A/1B 代码提前合编二进制单元。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

确立 `binaryUnit` 作为 Native/WASM 共享二进制产物与句柄隔离的唯一物理边界，**批准前现行 H3/P9 保持完全有效**。

1. **修订 H3 / P9 / `SPEC-SDK §13.6.0`**：将多单元隔离边界从“契约单元”上移至 **“二进制单元（`binaryUnit`）”**。同一 `binaryUnit` 内多契约单元合编同一原生库与单一 `.wasm` 实例，允许内部共享句柄与受控状态（如 `@openfsn/ofsl-crypto` 4 单元合编 `ofsl_crypto`，`@openfsn/ofsl-filesystem` 4 单元合编 `ofsl_filesystem`）；跨 `binaryUnit` 严禁传递句柄或直接 C ABI 调用，只允许值传递（`v2.20–v2.21`）或 `v2.22` `RFC-0054` 定义的受控流。
2. **包形态划分原则**：`crypto` 保持 4 独立包（基础 4 单元共 `ofsl_crypto`，`gm`/`pqc`/`x509` 各独立包与 `binaryUnit`）；`ofstd` 尽量保持独立包（以句柄封闭性、跨二进制只传值、`.wasm` 体积实测为准），`@openfsn/ofsl-ofstd` 作元包组合 re-export；高危解析器（`format`/`media_image`/`media_audio_codec`/`archive`）各自独立 `binaryUnit`。
3. **零公开第三方开源库接口原则**：`ofsl_botan`、`ofsl_lexbor`、`ofsl_zlib`、`ofsl_libunicode` 等仅作仓库内部 DAG Layer 0 私有静态目标名；Native 动态库（`.dll`/`.so`/`.dylib`）强制 `-fvisibility=hidden` 仅导出 `ofsn_*` C ABI 并隐藏全部内部符号；Native 静态联链禁止同进程混链不同 Botan 子集以防 ODR/重复符号冲突；严禁暴露任何第三方头、类型或符号。
4. **Schema、Compiler、Runtime 与机检契约**：`ofsl/registry/modules.json` 与 `ofsl/schema/modules.v1.schema.json` 增加 `binaryUnit` 声明；`packages/ofsl-runtime/src/{moduleLoading,wasmAssetIdentity}.ts` 按 `binaryUnit` 缓存单实例并校验多单元共用同一 `.wasm` 资产身份；`verifyIr` 与 `scripts/quality/check-module-dependency-dag.mjs` 机检同/跨 `binaryUnit` 句柄边界。
5. **Runtime/C ABI 公共面增量**：`cpp/runtime/ofsn_alloc.h` 暴露 v2 allocator 四件套（`ofsn_malloc`/`ofsn_calloc`/`ofsn_realloc`/`ofsn_free`，严守 P6 禁混用、TS/JS 不暴露 allocator、采用 `O(1)` 指针哈希槽表/固定页登记表禁 `ptr - sizeof(Header)` 解引用）；新增由 `ofsl/registry/security-limits.json`（唯一 SSOT）生成的 `ofsn_security_limits.h` 及 L0 安全原语、分层代际句柄表边界（`slotBits` 14–16 位）。
6. **10 份受影响架构文档**：获批后按附录逐文档修订草案同步更新主/子文档。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 引入 binaryUnit 上移物理隔离边界并保持跨 binaryUnit 零共享 | 是 | 兼顾多单元职责拆分与包内句柄/实例复用，降低 wasm 冗余体积 | 需升级 Schema/Runtime/DAG 机检与 10 份架构文档 | 唯一同时满足拆分需求、multi-wasm 隔离与性能约束的方案 |
| 维持每契约单元一 .wasm 且禁止包内共享句柄 | 否 | 无需修改 H3/P9 | 53 单元将导致同包跨单元句柄不可共享且 wasm 体积与加载开销成倍膨胀 | 无法支撑 crypto/filesystem 等同包多单元协作 |
| 合并全仓所有模块进单一 .wasm | 否 | 调用零边界 | 彻底丧失隔离屏障与独立更新粒度 | 违反 H3/P9 最小隔离初衷 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

允许同包多契约单元（如 `crypto` 4 基础单元、`filesystem` 4 基础单元）合理共享 `.wasm` 实例与内部句柄，同时通过跨 `binaryUnit` 零共享句柄、`-fvisibility=hidden` 隐藏全部三方符号、`O(1)` 校验分配器与代际句柄表加固安全边界。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

修订架构基线 H3/P9 影响 10 份受管文档与 Compiler/Runtime/CMake/SDK 工具链；若未批前抢跑合编或未同步更新 10 份文档与机检门禁，将导致文档与实现脱节或引入句柄越界。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

设立硬生效红线（获批前严禁提前合编）；Wave 0-B0 已预先将超限架构文档无损拆分为主/子文档；获批后由 Wave 1A/1B 同步落地 `binaryUnit` 机检与 Runtime 缓存，并在验收中强制运行同/跨 `binaryUnit` 句柄正负测及 `.wasm` 体积对比。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc0055-approval-gate-before-merge: 本 RFC 获核心维护者正式批准前，现行 H3/P9 约束继续完全有效，严禁任何 Wave 1A/1B 代码提前合编 binaryUnit; bind=feature/rfc0055-binary-unit-boundary,feature/rfc0055-arch-docs-revision
- policy/rfc0055-binary-unit-isolation: 同 binaryUnit 内多契约单元可共享单一 .wasm/原生库与受控句柄，跨 binaryUnit 严禁传递句柄或直接 C ABI 调用，仅限值传递或 v2.22 受控流; bind=feature/rfc0055-binary-unit-boundary,feature/rfc0055-schema-runtime-checks
- policy/rfc0055-zero-public-oss-symbols: Layer 0 开源库（ofsl_*）仅为内部私有静态目标，Native 动态库强制 -fvisibility=hidden 只导 ofsn_* 符号，静态联链禁同进程混链不同 Botan 子集; bind=feature/rfc0055-zero-public-oss
- policy/rfc0055-runtime-alloc-and-limits: ofsn_alloc.h 暴露 v2 allocator 四件套并严守 P6 禁混用与禁 ptr-sizeof(Header) 解引用，security-limits.json 唯一派生 ofsn_security_limits.h 与分层代际句柄表（slotBits 14-16 位）; bind=feature/rfc0055-runtime-cabi-l0
- policy/rfc0055-schema-runtime-machine-checks: modules.json/modules.v1.schema.json 声明 binaryUnit，ofsl-runtime 按 binaryUnit 缓存单实例并校验 wasmAssetIdentity，verifyIr 与 DAG 机检跨 binaryUnit 句柄边界; bind=feature/rfc0055-schema-runtime-checks,feature/rfc0055-arch-docs-revision

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted（核心维护者已于 2026-12-21 正式批准生效，10 份架构文档修订同步落地并放行 Wave 1A/1B）。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

完成 10 份受影响架构文档修订落盘，并放行 Wave 1A/1B 落地 `binaryUnit` Schema/Runtime/DAG 机检与 `ofsn_alloc.h`/`ofsn_security_limits.h` 增量。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

核心维护者已批准 `RFC-0055` 生效（`status: accepted`）；架构修订随 Wave 0 收口同步落盘，代码与隔离门禁交 Wave 1–3 执行闭环。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0.0 | 2026-12-21 | 核心维护者正式批准 `RFC-0055` 生效（`status: accepted`），放行 10 份架构文档同步修订与 Wave 1A/1B 实施。
- 0.1.0 | 2026-12-21 | 初版提案（`status: proposed`），待核心维护者审签后放行 `v2.20` 对应实施。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc0055-binary-unit-boundary: pending: 确立 binaryUnit 作为 Native/WASM 隔离与单实例边界并修订 H3/P9/SPEC-SDK §13.6.0; type=doc; files=docs/architecture/OFSL-Architecture.md,docs/architecture/SPEC-SDK.md; tests=tests/browser/
- feature/rfc0055-zero-public-oss: pending: Layer 0 私有静态目标、动态库 -fvisibility=hidden 隐藏内部符号与静态联链防 ODR 约束; type=code; files=CMakeLists.txt,cmake/ofsl-native-module.cmake; tests=tests/sdk/
- feature/rfc0055-schema-runtime-checks: pending: modules.v1.schema.json binaryUnit 字段、ofsl-runtime 按 binaryUnit 缓存单实例、wasmAssetIdentity 与 verifyIr/DAG 句柄机检; type=code; files=ofsl/schema/modules.v1.schema.json,packages/ofsl-runtime/src/moduleLoading.ts,packages/ofsl-runtime/src/wasmAssetIdentity.ts,scripts/quality/check-module-dependency-dag.mjs; tests=tests/runtime/
- feature/rfc0055-runtime-cabi-l0: pending: cpp/runtime/ofsn_alloc.h v2 四件套（O(1) 哈希槽表校验）与 security-limits.json->ofsn_security_limits.h 生成链及 L0 分层代际句柄表; type=code; files=cpp/runtime/ofsn_alloc.h,ofsl/registry/security-limits.json,scripts/quality/check-security-limits.mjs; tests=tests/runtime/
- feature/rfc0055-arch-docs-revision: pending: 批准后同步修订 10 份受影响架构主/子文档; type=doc; files=docs/architecture/OFSL-Architecture.md,docs/architecture/OFSL-Core.md; tests=docs/rfc/RFC-0055-binary-unit-model-and-h3-p9-boundary-revision.md

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0055-accepted: pass: 核心维护者正式批准 RFC-0055 生效，确立 binaryUnit 隔离边界、零公开三方接口、ofsn_alloc.h v2 四件套与 security-limits 生成链，并同步 10 份架构文档修订; covers=policy/rfc0055-approval-gate-before-merge,policy/rfc0055-binary-unit-isolation,policy/rfc0055-zero-public-oss-symbols,policy/rfc0055-runtime-alloc-and-limits,policy/rfc0055-schema-runtime-machine-checks; reviewed=OFSL-maintainer; datetime=2026-12-21T12:30:00+08:00
- test/rfc0055-approval-and-isolation: pending: 待核心维护者批准本 RFC 后，同步落地 10 份文档修订与同/跨 binaryUnit 句柄正负测、-fvisibility=hidden 符号检查、O(1) 分配器与 100 万次代际句柄压测; covers=policy/rfc0055-approval-gate-before-merge,policy/rfc0055-binary-unit-isolation,policy/rfc0055-zero-public-oss-symbols,policy/rfc0055-runtime-alloc-and-limits,policy/rfc0055-schema-runtime-machine-checks; reviewed=待核心维护者审阅; datetime=2026-12-21T04:00:00+08:00

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

无新增外部依赖参考；Compiler/Runtime/CMake 机制基于仓库既有 Emscripten、CMake visibility 与 JSON Schema 工具链。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

- [Plan0011 总路线](../_cross-module/plan/0011-ofsl-v2-20-to-v2-25-master-roadmap-plan.md)
- [Plan0012 v2.20 开发方案](../_cross-module/plan/0012-ofsl-v2-20-module-split-and-platform-matrix-plan.md)
- [Spec0003 安全基线](../_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md)

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### archDocsRevisionDraft1To5 [10 份受影响架构文档修订草案清单（1–5）]

注：Wave 0-B0 已预拆超限主文档，下表分别写明修订落点与改前→改后口径（仅在本 RFC 获批后实施）：

| # | 文档（含 B0 子文档落点） | 涉及章节 | 改前（现行有效） → 改后（获批生效） |
|---|---|---|---|
| 1 | `OFSL-Architecture.md` | `dataFlow/hardConstraints` (H3)、`extensionPoints/corePrinciplesP9ToP15` (P9)、`trustBoundary` | 每契约单元独立 `.wasm` 且禁跨契约单元传句柄 → 按 `binaryUnit` 独立 `.wasm` 与原生库，同 `binaryUnit` 内可共享句柄，跨 `binaryUnit` 禁传句柄 |
| 2 | `OFSL-Core.md` + `spec-core/{core-dsl-type-memory-error,core-pass-sdk-capi-generator}.md` | `trustBoundary/wasmIsolation` (M1–M5)、`dataFlow` (C6.3)、`C3.2–C3.3`、`C6` | 每业务模块/契约单元独立 `.wasm` → 按 `binaryUnit` 编译独立 `.wasm` 与分配 `MemoryArena`，`ofsn_alloc.h` 暴露 v2 四件套与 `ofsn_security_limits.h` |
| 3 | `SPEC-SDK.md` | `§13.5` / `§13.6.0` / `§13.6.2` | multi-wasm 每单元实例隔离 → 按 `binaryUnit` 合编与合并 `exports.cmake`，`wasmAssetIdentity` 校验同 `binaryUnit` 多单元共用资产 |
| 4 | `SPEC-DSL.md` | 类型导入与跨单元边界章节 | 禁止跨文件导入 → 仅放行受控 `*.ofsl-types.ts` `import type`（普通 import 仍报错），IDL 保持自包含 |
| 5 | `spec-idl-ir/json-idl.md` | `attributes` / `resource` 跨边界约束 | 禁止任意跨单元资源语义 → 区分同 `binaryUnit` 受控协作与跨 `binaryUnit` 严禁传递句柄 |

### archDocsRevisionDraft6To10 [10 份受影响架构文档修订草案清单（6–10）]

| # | 文档（含 B0 子文档落点） | 涉及章节 | 改前（现行有效） → 改后（获批生效） |
|---|---|---|---|
| 6 | `SPEC-Runtime-PAL.md` + `spec-runtime-pal/{context-c-abi-and-lifecycle,pal-provider-and-teardown}.md` | `§8` / `§10` / `§14`（`v2RuntimeBoundary`） | 按单元加载与缓存实例 → 按 `binaryUnit` 缓存单实例，同 `binaryUnit` 内共享 `MemoryArena`，`ofsn_alloc.h` 暴露 v2 四件套禁混用 |
| 7 | `SPEC-CAPI.md` | `§13.2`（allocator）、`§13.4`（句柄）、安全限额章节 | 仅列旧 v1/待定四件套与无统一限额头 → 明确 `ofsn_alloc.h` v2 四件套、`O(1)` provenance 校验与 `ofsn_security_limits.h` 共有边界 |
| 8 | `SPEC-Repo.md` | `§11`（目录）、`§12.6`（DAG 与符号隐藏） | 仅列模块 DAG → 增加 Layer 0 `ofsl_*` 私有静态目标、动态库 `-fvisibility=hidden` 零公开三方符号、禁 `_ext`/小版本号后缀 |
| 9 | `META-Acceptance.md` | `§15`（发布门禁）/ `§17`（矩阵） | 仅单模块跨语言矩阵 → 增加同/跨 `binaryUnit` 句柄正负测、`.wasm` 体积对比、安全限额与双轨语料门禁 |
| 10 | `spec-compiler/verify-ir-pass.md` | `VerifyIRPass` 红线与规则边界 | 仅单单元静态校验 → 增加跨 `binaryUnit` 句柄越界与 `ownerCleanup`（`VIR-009`）对含句柄新单元的校验口径 |
