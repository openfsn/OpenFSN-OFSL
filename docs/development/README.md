---
id: ofsl-development-readme
type: doc.universal
protocol: aiep@1.0
template: UniversalV1
status: active
module: docs
version: "2.47"
datetime: "2026-12-28T23:55:00+08:00"
---
# title [OFSL 项目开发文档总索引、流程路由、受管治理与协作入口说明]
> 要求：用一句话概括文档核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

按开发任务路由到唯一权威方案、规范与实际工程门禁。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 说明本文档的目的、背景、读者和迁移边界 |
| `mainContent` | 文档目的、标准读取顺序与任务路由 |
| `appendix` | 执行卡路径矩阵、开发总规则、禁止事项与完成定义 |
| `currentStatus` | 说明当前 AIAudit 可审计化状态 |
| `versionHistory` | 记录版本变化 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/architecture/OFSL-Architecture.md](../architecture/OFSL-Architecture.md)
## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文档是 OFSL 开发文档入口：把架构 SSOT 转换为可执行的开发流程，给出 AI / 维护者执行开发、修复、测试、审查与验收前的标准读取顺序与任务路由。它存在的意义是让协作者按统一入口确定「先读哪些文档、按什么顺序开发、可写哪些目录、用什么证据声明完成」，避免各自臆测路由。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

本文档由 OFSL 历史 Markdown 迁移为 AIAudit 可识别的 `UniversalV1` 受管文档。迁移只调整元数据和章节外壳，原有导航正文作为 `mainContent` 保留；本文不新增 H1-H5 / P1-P15，不替代 `docs/architecture/OFSL-Architecture.md`、`OFSL-Core.md` 或相关 `SPEC-*` / `META-*` 的语义判断。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 维护者、AI 协作代理和审查者。读者从本文获取标准读取顺序、任务到开发文档的路由表、执行卡路径矩阵、AI 开发总规则与禁止事项，以及当前开发文档的完成定义。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文档负责指导 AI 读取哪些文档、明确开发顺序与可写目录、区分真实 gate 与目标态 gate、给出完成定义与证据要求；不负责新增 H1-H5 / P1-P15、不替代字段级 `SPEC-*`、不宣称未落地能力完成、不承载模块能力白名单。`docs/development/**` 是历史开发入口与迁移桥接目录，不再作为新增开发方案或执行卡的默认落点；新受管文档 MUST 进入 `docs/<scope>/<type>/...`。需要字段级或架构级判断时，仍应回到正文引用的架构 SSOT 和任务相关 SPEC。

## mainContent [正文]
> 要求：写出本文档的主体内容。必须围绕文档目的展开，至少包含核心事实、关键步骤、设计说明、决策依据、结论或可执行要求中的一种；不要只写占位句、泛泛背景或跳转到参考文档。

**OFSL 开发文档入口**：本文是开发文档导航，不替代 `docs/architecture/OFSL-Architecture.md`、`OFSL-Core.md` 或任何 `SPEC-*` / `META-*`。

---

**1. 文档目的与边界**

本目录把架构 SSOT 转为可执行开发流程；先按任务意图与实际影响选择读取范围，需要架构判断时回到对应真源。不新增 H1-H5/P1-P15，不替代 SPEC。本目录保留历史入口和迁移桥接；新增方案、执行卡或专题仍进入 `docs/<scope>/<type>/...`。

**CI 分层规则**：统一使用 [CI 工作流](../ci/OFSL-CI-MVP.md) §ciLayering 的触发表；纯文档做内容/链接/格式与文档审计，行为变更按实际影响选择现有 profile。用户要求、适用 hook/CI 与正式计划的必需门禁保留；本导航不另维护第二张命令选择表。

**2. 按任务读取**

| 顺序 | 入口 | 触发条件与用途 |
|---|---|---|
| 1 | `AGENTS.md` | 首次项目工作核对角色、输出和路由；已完整读取且未变的内容复用 |
| 2 | `.codex/config.toml` / `.codex/hooks.json` | 检查存在/缺失与适用设置；文件存在不等于 hook 启用，不自动改设置 |
| 3 | `docs/architecture/OFSL-Architecture.md` | 架构判断、边界变更及正式验收需引用 H/P 时读取；纯命令复跑不强制全文 |
| 4 | `docs/architecture/OFSL-Core.md` | 实现/故障涉及通用语义、Pass、内存、SDK 或权限时追加 |
| 5 | 任务相关 `SPEC-*` / `META-*` | 需要具体字段、目录、C API、SDK 或正式验收/发布规则时读取 |
| 6 | 本目录对应开发文档 | 开发/修复/审查按任务读对应指南；纯复跑先看 package.json、脚本与失败文件 |

**3. 任务路由**

任务到开发文档的路由表见 `appendix` 的 `taskRouting` 子节。

执行卡路径矩阵、开发总规则、禁止事项与完成定义见 `appendix` §A–B。

---

### platformRoute [platform系统API开发入口]

`platform` 系统 API 仍以[附加实施计划](../platform/plan/0001-platform-v2-native-api-implementation-plan.md)、[API契约](../platform/spec/0001-platform-v2-api-contract.md)与[验收矩阵](../platform/spec/0002-platform-v2-acceptance-matrix.md)为基线；`platform`/`hardware`/`app_shell` 已晋升 `activeProfiles`，经 `Plan0013`/`Plan0016`/`Plan0017` 收口硬件画像、外设/生物识别、`P018`/`P019`/`ProcessInfo` 并于 `2.25.0` `RG-Tech` 封版，`2.25.1` 补全 Win/Linux 硬件持久化与安全 PAL 及 `app_deeplink` 四端真启动；无宿主机平台（`macOS`/`linux-aarch64`/`Android`/`iOS`）仍 `pending`，验收结论以对应计划为准。

### languageUnifiedRoute [language统一翻译开发入口]

`language` 与零 ICU4C `intl` 分别路由至 [Plan0002](../language/plan/0002-language-v2-unified-translation-plan.md) 与 [Plan0015](../_cross-module/plan/0015-ofsl-v2-23-format-intl-and-attestation-plan.md)（`RFC-0024`/`RFC-0060` 均已 `accepted`）。两者均已于 `v2.23` 激活并纳入 `activeProfiles`，随 `2.25.0` `RG-Tech` 三端 179 包封版交付；不提供 AI/HTTP/文件适配器，详细验收结论以所属计划为准。
## appendix [附录]
> 要求：放置长 JSON、数据表、规范原文、代码块等不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

当前公开命名与资源生命周期实施见 [Plan0042](../_tooling/plan/0042-v2-public-naming-freeze-optimization-plan.md)，批次推进及验收见 [Plan0045](../_tooling/plan/0045-plan0042-batched-closure-goal-plan.md)。既有批准、阻塞、候选身份和有效证据均以计划最新记录为准；本导航不复制历史 GO，也不解除计划要求的 fresh/完整验收。包与库使用者读 [消费者手册](../root/universal/0004-ofsl-package-consumer-handbook.md)，其他项目参考 [文档模板](../_tooling/universal/0001-package-consumer-documentation-template.md)。
### sharedTypeScriptToolchainRoute [同仓 worktree TypeScript 依赖]

同一仓库 detached worktree 显式复用已安装 TypeScript、保持正式 external-managed lane 不变，并隔离 fresh consumer builder-only 来源变量，按 [Plan0044](../_tooling/plan/0044-shared-typescript-link-build-plan.md) 执行。resolver 与 producer/consumer focused 用例、41 项整合测试（41/41、0 skip）及 `ci:tooling`（20 stages PASSED）均通过；正式 clean HEAD pack/materialize/fresh offline consumer gate 尚未执行。

### plan0006CanonicalAbiRoute [Plan0006 canonical ABI 路由]

Plan0006 已完成 canonical Context C ABI 切换，并于 2026-09-29 按其受管验收签发 `ABI_GREEN`。该门禁不等同正式 V1 release GO；后续跨模块影响与启动条件见 [task-018](../root/tasklist/0000-index-tasklist.md) 和 [Plan0005](../_cross-module/plan/0005-filesystem-original-chain-cross-platform-plan.md)。

### ofscSyncDeliveryRoute [OFSL独立稳定版与下游消费边界]

OFSL 独立跨平台稳定版按 [Plan0042](../_tooling/plan/0042-v2-public-naming-freeze-optimization-plan.md) 产品目标、[Plan0045](../_tooling/plan/0045-plan0042-batched-closure-goal-plan.md) 批次验收、[Plan0008](../_tooling/plan/0008-ofsl-consumer-package-and-native-delivery-plan.md) manifest/分发和 [Plan0046](../_tooling/plan/0046-openfsn-ecosystem-config-version-artifact-plan.md) 版本/产物边界推进。依赖仅 OFSC → OFSL；OFSL 不要求 OFSC checkout、源码、程序、配置或接受结果，OFSC 专用适配由下游 owner 实施。通用 Runtime/Provider/权限、manifest、独立消费者、安全断言与 required 平台仍属 OFSL；[Plan0049](../_tooling/plan/0049-runtime-authorization-system-development-plan.md) 的通用权限职责和既有 RFC 安全约束不因移除外部前置而取消。filesystem Plan0005 的现行公开错误验收不重做旧问题，历史V6.3调度不覆盖本边界。
### frozen-generator-compatibility [frozen v1 兼容生成器与 CallbackScope 收口]

[Plan0040](../_tooling/plan/0040-ofsl-frozen-generator-compatibility-closure-plan.md) 仅保留为历史记录；其现行兼容入口已由 [RFC-0029](../rfc/RFC-0029-remove-frozen-sdk-targets.md) / [Plan0041](../_tooling/plan/0041-remove-frozen-sdk-targets-plan.md) 取代。当前 Generator active target 仅为 `ts`、`cpp_sdk`，C ABI / Native / WASM 为 always-emit；不得把 Plan0040 或 `--include-frozen` 当作现行命令，也不得据此恢复 retired target、资产、alias、shim 或 fallback。

### taskRouting [任务路由]

| 任务 | 开发文档 | 架构锚点 |
|---|---|---|
| AI 开发流程、回执、完成声明 | `AI-Development-Workflow.md` | `AGENTS.md`、`OFSL-Architecture.md` |
| 新增或维护开发文档 | `Development-Doc-Template.md` | `OFSL-Architecture.md`、`SPEC-Repo.md` |
| 模块 / 功能执行卡体系 | `Execution-Card-Plan.md` | `OFSL-Architecture.md`、`OFSL-Core.md`、`SPEC-Repo.md` |
| 模块 / 功能执行卡模板 | `Module-Feature-Execution-Card-Template.md` | `Development-Doc-Template.md`、`Testing-Acceptance-Development.md` |
| 主链路实现加固（Compiler / Generator / Core / CI 风险闭环） | `docs/_tooling/plan/0005-main-pipeline-implementation-hardening-plan.md` | `OFSL-Architecture.md`、`SPEC-Compiler.md`、`SPEC-CAPI.md`、`SPEC-SDK.md` |
| DSL、AST、IR、Pass、`VerifyIRPass` | `DSL-Compiler-Development.md` | `SPEC-DSL.md`、`SPEC-IDL-IR.md`、`SPEC-Compiler.md` |
| V2公开命名规则与资源生命周期 | [Plan0042](../_tooling/plan/0042-v2-public-naming-freeze-optimization-plan.md)、[批次验收0045](../_tooling/plan/0045-plan0042-batched-closure-goal-plan.md) | 批准、阻塞与证据时效查计划最新记录；导航不宣称本机、跨平台、OFSC 或 release 已完成。 |
| JSON IDL 开发与审查 | `IDL-Development.md` | `SPEC-IDL-IR.md`、`META-Acceptance.md` |
| Generator、模板、`dist/` 产物 | `Generator-Development.md` | `SPEC-Compiler.md`、`SPEC-Repo.md` |
| C API、C++ Core、runtime header | `CAPI-Core-Development.md` | `SPEC-CAPI.md`、`SPEC-Repo.md` |
| active SDK、WASM 与 Runtime | `SDK-Runtime-Development.md` | `SPEC-SDK.md`、`SPEC-Runtime-PAL.md`；仅 ts/cpp_sdk active，旧 Node/PHP/Java/Python 章节按 RFC-0029/Plan0041 历史退役边界阅读 |
| SDK 目标注册表开发 | `SDK-Target-Registry-Development.md` | `spec-compiler/sdk-target-registry.md` |
| 历史 Java SDK（JNI，已退役） | `Java-SDK-Development.md` | 仅查历史设计；不得作为当前开发入口或恢复 target，现行边界见 RFC-0029 / Plan0041 |
| 历史 Python SDK（ctypes，已退役） | `Python-SDK-Development.md` | 仅查历史设计；不得作为当前开发入口或恢复 target，现行边界见 RFC-0029 / Plan0041 |
| 业务层跨平台 adapter 模式 | `docs/_tooling/plan/0006-cross-platform-business-layer-adapter-plan.md` | `OFSL-Architecture.md` P4 / P11、`SPEC-SDK.md` |
| OFSL宿主中立manifest与独立分发 | [Plan0008](../_tooling/plan/0008-ofsl-consumer-package-and-native-delivery-plan.md) | active ts/cpp_sdk与C ABI/Native/WASM；OFSC消费是下游责任，0007/0006仅作历史场景追溯 |
| OFSL consumer package / manifest / Native 资产交付 | `docs/_tooling/plan/0008-ofsl-consumer-package-and-native-delivery-plan.md` | `SPEC-SDK.md`、`META-Acceptance.md`、`docs/_tooling/plan/0007-ofsc-consumer-support-plan.md` |
| SDK 制品共存、精确清理与 active target 构建 | `docs/_tooling/plan/0034-sdk-artifact-coexistence-and-active-target-build-plan.md` | `docs/_tooling/plan/0008-ofsl-consumer-package-and-native-delivery-plan.md`、`RFC-0019-freeze-node-php-java-python-sdk-targets.md` |
| 构建命令收敛、`build:all` 参数闭合与重复命令门禁 | `docs/_tooling/plan/0035-build-command-convergence-plan.md` | `docs/_tooling/plan/0034-sdk-artifact-coexistence-and-active-target-build-plan.md`、`OFSL-CI-MVP.md` |
| OFSL v2 通用类型/DSL/C ABI/机器清单阻塞项 | `docs/_tooling/plan/0037-ofsl-v2-common-contract-foundation-plan.md` | accepted/closed（证据见计划最新记录） |
| OFSTD v2 Core 优先升级 | `docs/ofstd/plan/0036-ofstd-v2-0-0-breaking-public-surface-upgrade-plan.md` | accepted/closed（历史基线只读，见计划） |
| OFSTD v2 TypeScript 与 C++ 消费者示例 | `docs/ofstd/plan/0037-ofstd-v2-console-executable-example-plan.md` | active（状态与阻塞见计划最新记录） |
| OFSL v2 breaking cutover 与唯一final candidate | `docs/_tooling/plan/0038-ofsl-v2-final-candidate-acceptance-plan.md` | 只在`CONTRACT_GREEN+OFSTD_GREEN+MODULES_GREEN`后执行`CUTOVER_READY→CUTOVER_APPLIED→FINAL_GREEN` |
| OFSL v2 Vault可复用库驱动实战开发、测试与验收 | `docs/_tooling/plan/0039-ofsl-v2-vault-realworld-acceptance-plan.md` | 实战验收边界见计划最新记录 |
| 通用 codegen kit 抽包与 OFSUI Windows UI codegen 接入 | `docs/_tooling/plan/0009-openfsn-codegen-kit-extraction-plan.md` | `docs/_tooling/plan/0005-main-pipeline-implementation-hardening-plan.md`、`docs/_tooling/plan/0008-ofsl-consumer-package-and-native-delivery-plan.md` |
| 本地 CI、测试、验收、完成证据 | `Testing-Acceptance-Development.md` | `META-Acceptance.md`、`docs/ci/OFSL-CI-MVP.md` |
| 矩阵测试（向量 + 薄 Adapter） | `modules/_tooling/matrix-test-framework.md` | `META-Acceptance.md` §15 |
| 新增公开能力矩阵测试接入模板 | `docs/_tooling/plan/0004-module-capability-matrix-test-template.md` | `modules/_tooling/matrix-test-framework.md`、`SDK-Target-Registry-Development.md` |
| 模块扩展模板与官方包生态治理 | `docs/_tooling/plan/0011-module-template-and-official-package-ecosystem-plan.md` | `OFSL-Architecture.md` H1-H5 / P1-P15、`SPEC-Repo.md`、`SPEC-SDK.md`、`SPEC-Modules.md` |
| ID Snowflake64 模块与通用接入链验证 | `docs/id/plan/0001-id-snowflake-and-module-intake-validation-plan.md` | 方案入口：RFC accepted 前保持 G0 blocked；执行、命令和 verdict 以主计划为准 |
| OFSC 业务 TypeScript 原生编译跨仓合同与四版本路线 | `docs/_tooling/plan/0012-ofsc-business-native-compilation-plan.md` | `0014` 是 OFSL tooling 执行方案；`0013` / `0015` / `0016` 是合同镜像；真实 OFSC 实现见 sibling repo plan 0003 |
| OFSL 0.1.0 版本稳定与 OFSC 解阻 | `docs/_tooling/plan/0018-ofsl-version-stability-and-ofsc-unblock-plan.md` | 历史版本稳定与 baseline reset 归档，见计划 |
| storage v2 模块总览与分阶段计划 | `docs/storage/plan/0001-storage-overview.md` | `SPEC-Modules.md`、`OFSL-Architecture.md` v2 主线；历史总览见 `docs/development/modules/storage/index.md` |
| network V2 分版本交付、Provider 迁移与 Web Gateway | `docs/network/plan/0001-network-provider-full-capability-plan.md` | `0002`-`0007`保留V2.1-V2.6历史实施/集成边界；`0008`复用RFC-0007和公开API，以libuv/libcurl/CivetWeb迁移Native Provider并重建2.7.0验收；API/交付/投影/示例SSOT仍为`spec/0001`-`0008` |
| logger v2 模块（RFC-0004/0046） | `docs/logger/plan/0001-logger-overview.md`、`docs/logger/plan/0002-logger-diagnostic-and-log-kit-plan.md` | `RFC-0004`/`RFC-0046`、`0002-commons-ofsl-facade-bridge.md` |
| language v2 模块（RFC-0004） | `docs/language/plan/0001-language-overview.md` | `RFC-0004-logger-language-whitelist.md`、`0002-commons-ofsl-facade-bridge.md` |
| Commons TS 门面 + OFSL SDK 总卡 | `docs/_cross-module/plan/0002-commons-ofsl-facade-bridge.md` | `RFC-0004`、security 0007 桥接模式 |
| active 独立 profile v2 不兼容升级 | `docs/_cross-module/plan/0003-independent-modules-v2-0-0-breaking-upgrade-plan.md` | `CONTRACT_GREEN+OFSTD_GREEN`前置已闭合，现承接`crypto/filesystem/logger`并只签发`MODULES_GREEN` |
| OFSL 模块准入、context 与权限策略 | `docs/_cross-module/spec/0001-ofsl-module-intake-and-context-policy.md` | `SPEC-Modules.md`、`SPEC-CAPI.md`、`SPEC-Runtime-PAL.md` |
| Runtime 授权子系统与权限组 | [Plan0049](../_tooling/plan/0049-runtime-authorization-system-development-plan.md)；历史 [Plan0021](../_tooling/plan/0021-zero-trust-permission-runtime-closure-plan.md) 已 superseded | Plan0049只承接组/策略增量；复用RFC-0031 R1，文件leaf沿Plan0005，现阶段从G0合同准备进入。历史权限闭环不能代替生产隔离或新组验收。 |
| 权限 SDK wrapper 与 storage 真实 matrix | `docs/_tooling/plan/0022-permission-sdk-storage-runtime-closure-plan.md` | 已完成权限闭环首个真实验收样板；后续作为 filesystem 权限实现输入 |
| OFSL 边界语义与分层基础设施 | `docs/_tooling/plan/0023-boundary-semantics-support-foundation-plan.md` | UTF-8、Canonical JSON、安全 XML、C++ 缺口准入、C API helper 与显式并发安全的 docs-first 实施入口；代码尚未开始 |
| OFSTD v0.1.0–v1.0.0 版本路线 | `docs/_tooling/plan/0024-ofstd-v0-1-0-foundation-ssot-plan.md` | 历史 v0.x–v1.0.0 路线与多平台 receipt 证据归属 Plan0024/0033 |
| filesystem 实现闭环计划 | `docs/filesystem/plan/0002-filesystem-implementation-closure-plan.md` | RFC-0012 accepted 后的 DSL、Generator、Core、SDK、matrix 与包交付执行卡；Plan 0002 已完成 |
| filesystem URI/grant/Provider 前置 | `docs/filesystem/plan/0003-filesystem-uri-grant-provider-closure-plan.md` | URI canonicalization、scheme/grant evaluator、受控 Provider smoke 与 87 项 matrix 已完成 |
| filesystem release / consumer 闭环 | `docs/filesystem/plan/0004-filesystem-release-consumer-closure-plan.md` | 当前 accepted scope 已完成：grant 生命周期、Provider profile、packed consumer、Node native delivery 与 release gate 均有当前证据；正式 npm 发布与跨仓消费不在范围内 |
| 历史 SDK 注册表与 Java/Python 增量交付方案 | `modules/_tooling/sdk-target-registry-plan.md` | 注册表职责及 E1–E8 仍可参考；Java/Python 交付状态已由 RFC-0029 / Plan0041 退役，不能据此恢复目标 |
| release / SDK / WASM 全闭环 build | `modules/_tooling/release-build-all-closure.md` | `META-Acceptance.md`、`META-Governance-Release.md` |
| executable contracts 落地状态 | `SPEC-Executable-Contracts-Implementation.md` | `SPEC-Executable-Contracts.md` |

**A. 执行卡路径矩阵**

新增执行卡或开发方案 MUST 使用 `docs/<scope>/<type>/...`。旧 `docs/development/modules/**` 仅用于维护已存在路由和迁移说明，不再作为新文档默认路径。

| 卡型 | 路径 | 何时使用 |
|---|---|---|
| 业务模块总览卡 | `docs/<module>/plan/index.md` | 单个白名单业务模块的开发边界和试点总览 |
| 业务功能执行卡 | `docs/<module>/plan/<capability>.md` | 单个业务模块能力或功能开发 |
| 工具链执行卡 | `docs/_tooling/plan/<capability>.md` | Compiler / Generator / schema / gate / hook 等工具链开发 |
| 跨模块执行卡 | `docs/_cross-module/plan/<capability>.md` | 只记录跨模块值传递、测试或治理工作；不得新增跨模块 resource |

`<module>` MUST 是 `OFSL-Architecture.md` 白名单业务模块名；`_tooling` 与 `_cross-module` 只是不代表业务模块的保留伪范围。`doc.plan -> plan`、`doc.spec -> spec`、`doc.architecture -> architecture`、`doc.universal -> universal` 的映射以 `SPEC-Repo.md` §11 为准。

**A.1 历史路径迁移桥接**

| 旧路径 | 当前定位 | 新增文档规则 |
|---|---|---|
| `docs/development/*.md` | 历史开发入口 / 指南桥接 | 只维护现有路由，不再新增同类默认落点 |
| `docs/development/modules/<module>/*.md` | 历史业务执行卡路径 | 新卡进入 `docs/<module>/plan/...` |
| `docs/development/modules/_tooling/*.md` | 历史工具链执行卡路径 | 新卡进入 `docs/_tooling/plan/...` |
| `docs/development/modules/_cross-module/*.md` | 历史跨模块执行卡路径 | 新卡进入 `docs/_cross-module/plan/...` |

**B. AI 开发总规则**

| 规则 | 判定 |
|---|---|
| MUST 先读任务路由文档 | 回复中列出已读取文件和用途 |
| MUST 保持单一书写面 | 契约变更从 `ofsl/dsl/modules/<module>/<module>.ofsl.ts` 发起 |
| MUST 按主链路开发 | 合同变化按 `DSL -> IR -> IDL -> Generator -> C API -> Core -> SDK -> tests`；内部修复只动受影响 owner/消费者，不制造无关合同改动 |
| MUST 区分当前态与目标态 | 未落地 gate 不得写成已完成 |
| MUST 用证据声明完成 | 命令、diff、报告、测试输出至少一种可复查证据 |
| MUST 保护用户已有改动 | 不回滚未授权文件，不整理无关 dirty state |

**C. 禁止事项**

| 禁止项 | 原因 |
|---|---|
| 禁止绕过 DSL 手改 IR / JSON IDL | 违反 H1 / P1 |
| 禁止新增第二轮 Verify | 违反 H2 / P10 |
| 禁止让 Generator 解析 `.ofsl.ts` | 混淆编译器与生成器边界 |
| 禁止直接编辑 `dist/` 修复语义问题 | 应修改 Generator 模板或上游契约 |
| 禁止在 `sdk/` 手写模块 SDK 主体 | 违反 H4 / P7 |
| 禁止用 C++ Core / SDK 事后补权限 | 违反 P14 |
| 禁止只跑 smoke test 就宣称 release gate 完整 | 与 `META-Acceptance` 发布门禁不一致 |

**D. 当前开发文档完成定义**

| # | 验收项 | 判定 |
|---|---|---|
| 1 | 本目录有总入口 | 存在 `docs/development/README.md` |
| 2 | AI 工作流有独立文档 | 存在 `AI-Development-Workflow.md` |
| 3 | 新开发文档有统一模板 | 存在 `Development-Doc-Template.md` |
| 4 | 主链路各开发面均有指南 | DSL/Compiler、IDL、Generator、C API/Core、SDK/Runtime、Testing/Acceptance 均覆盖 |
| 5 | 每份文档标注 SSOT 来源 | 文档顶部或前置阅读表可查 |
| 6 | 每份文档区分真实 gate 与目标态 | 不把未落地能力写成完成 |
| 7 | 模块 / 功能执行卡有方案和模板 | 存在 `Execution-Card-Plan.md` 与 `Module-Feature-Execution-Card-Template.md` |
| 8 | 后续执行卡有固定路径 | 使用 `docs/<scope>/plan/<capability>.md`；`<scope>` 为白名单模块名或 `_tooling` / `_cross-module` |

---

### canonicalContextAbiRoute [canonical Context C ABI 切换入口]

[RFC-0028](../rfc/RFC-0028-canonical-context-c-abi-single-symbol.md) 与 [Plan0006](../_cross-module/plan/0006-canonical-context-c-abi-cutover-plan.md) 的切换工作已完成；当前 ABI 状态以 Plan0006 的验收记录为准。该状态不提升 Plan0033 所管的 V1 release 结论。

### codegenKitPackIsolation [Tooling pack 隔离]

tooling pack 的受保护目标拒绝及恢复按正式 output owner 处理；独立输出参数见 [CI 工作流](../ci/OFSL-CI-MVP.md) §scriptLayout。历史 `OPENFSN_CODEGEN_KIT_ARTIFACT_DIR` 验证不作为当前必填环境变量，也不授权覆盖已冻结归档。临时目录须有 README，结束时按归属和证据用途清理。

### databaseUnifiedApiRoute [数据库统一API封装方案]

[Plan0007](../_cross-module/plan/0007-database-sqlite-mysql-unified-api-plan.md) 是 SOCI database 的唯一实施与验收计划。[接口规范](../database/spec/0002-database-soci-orm-api.md)维护接口和行为，[RFC-0036](../rfc/RFC-0036-soci-database-orm.md)管理准入。当前源码已实现可信 catalog 驱动的 17 个受管 ORM 端点，包括实体 CRUD、受限条件查询/写入、计数、命名只读查询与事务；SQLite/MariaDB、Native/WASM 的已有验收按 Plan0007 最新记录核对。executeBatch 仍关闭，正式隔离、各平台与 release 边界不得由导航提升；历史 R6 仅作显式 SQL 路径追溯。

### ecosystemConfigVersionArtifactRoute [产品配置、版本、产物与跨语言 API 文档]

配置、版本来源、隔离产物布局与 API catalog 按 [Plan0046](../_tooling/plan/0046-openfsn-ecosystem-config-version-artifact-plan.md) 路由；产品配置包用法见 [包 README](../../packages/package-config/README.md)。验收状态以 Plan0046 证据为准，导航不表示实现或 release 完成。

工具链打包隔离入口已同步到 [CI 工作流](../ci/OFSL-CI-MVP.md) §scriptLayout；本导航不再复制参数合同。原短标题的受管更新阻塞已在本次文档维护中修正，不沿旧失败日志继续使用旁路。

### librarySdkConvenienceOptionalServiceRoute [模块交付配置与 SDK 易用性开发方案]

[Plan0048](../_tooling/plan/0048-library-sdk-convenience-and-optional-service-development-plan.md) 是模块交付配置与 SDK 易用性的唯一增量实施方案入口（draft）：默认 SDK/库、模块声明可选组件、根配置选择交付、安装阶段才部署服务。2026-10-21 已获用户恢复开发、测试和验收授权；实例级纯计算 teardown 见 [RFC-0032](../rfc/RFC-0032-wasm-instance-pure-resource-teardown.md)，文件可信授权与条件服务仍各自准入；消费便利、元数据及纯计算资源已有本机实现和验收，整体未闭合。[Plan0008](../_tooling/plan/0008-ofsl-consumer-package-and-native-delivery-plan.md) 分发链、[Plan0047](../_tooling/plan/0047-consumer-documentation-and-open-source-handoff-plan.md) 文档与 [Plan0005](../_cross-module/plan/0005-filesystem-original-chain-cross-platform-plan.md) SHA/文件完整目标的 owner 不变；导航不表示产品、安全或 release 验收完成。

### runtimeAuthorizationRoute [Runtime授权子系统与权限组开发入口]

[Plan0049](../_tooling/plan/0049-runtime-authorization-system-development-plan.md)是权限组与策略增量开发入口，配套[策略合同](../_tooling/spec/0001-runtime-authorization-policy-contract.md)、[平台接入](../_tooling/spec/0002-runtime-authorization-platform-integration.md)和[验收执行](../_tooling/spec/0003-runtime-authorization-acceptance-execution.md)。完整方案已由主控自审及GPT-6.1-SOL/MAX复审并采纳三项必修建议；从G0冻结新增合同、平台条件和执行卡，不能直接据此开放生产Bind。复用RFC-0031的R1，文件实施仍归Plan0005，交付仍归Plan0048/0008；新组能力、六平台安全及release尚未实施或验收。

文件同步错误与关闭终态以 [filesystem Plan0005](../filesystem/plan/0005-filesystem-public-error-contract-plan.md) 为本批唯一方案和验收入口；OFSC 接入仍由其 owner 完成。
### moduleExtensionRoute [新增模块接入入口]

沿[模块扩展规范](../_tooling/plan/0011-module-template-and-official-package-ecosystem-plan.md#moduletemplate-模块扩展模板)增量接入。Crypto 的当前注册与代码为示例，历史方案列出的退役 SDK 和旧目录不作为本轮输入。下表只定位各环的原 owner。

| 环节 | 权威来源及现有入口 |
|---|---|
| 准入 | [SPEC-Modules](../architecture/SPEC-Modules.md)及获批 RFC 决定白名单和依赖。C++ 层级与共享边登记到[原 DAG 配置](../../config/module-dependency-dag.json)，走 `check:module-dependency-dag`。 |
| 注册与晋升 | [模块注册表](../../ofsl/registry/modules.json)定义单元、`generated_core_anchor`、staged/active、build、SDK 与 matrix。Crypto 的 active SDK 为 `ts`、`cpp_sdk`，C ABI/Native/WASM always-emit。原 [SDK target registry](../../ofsl/registry/sdk-targets.json) 决定目标及 adapter。staged 单元先按原显式构建和矩阵隔离验证。准入及定向行为门通过后，按批准范围在隔离候选进入 `activeProfiles` 并走普通包链。Database 的 staged 打包例外只用于 Database。固定槽提升及外部消费另走原门禁。正式默认构建和包选择归[根配置](../../openfsn.package.json)的 `extensions["openfsn.ofsl"].options.profiles`，按晋升范围同步。 |
| 契约与生成 | 每单元一个受限 `.ofsl.ts` 和 default abstract service。Core、公开投影、权限、资源、错误按原 DSL/registry 合同。复用 `compile-dsl.mjs`、单次 Verify、`generate-from-idl.mjs`、generated anchor 和同源 CMake Native/WASM。IR/IDL、C ABI 与 SDK 为派生物。用现有 compiler、generator、schema 和 registry 检查。 |
| 测试 | `npm run test:matrix:init -- <unit>` 初始化，`npm run sync:matrix-manifest -- <unit>` 从 registry 同步。向量归 `tests/modules/<unit>/vectors/`，`npm run test:matrix -- <unit>` 跑 tier-1 C++/TS-WASM。按[验收指南](Testing-Acceptance-Development.md)选 CI 层，确认该单元实际被选中。 |
| 包与验收 | 保持 `package-config`、原 package plan 和版本化槽。`build:profiles` 编排原 `pack:sdk`、`materialize:sdk` 与制品验证，同候选已覆盖的阶段不重复跑。仓内隔离消费者绑定同一版本、目标及产物身份。正式发布沿 `build:all`、`check:release` 和 baseline/receipt 门禁。原[发布准入](../../scripts/release/module-profiles.mjs)按模块判断，显式打包通过只覆盖对应仓内验收。 |

### configModuleRoute [独立config配置模块方案]

独立配置模块由 [RFC-0037](../rfc/RFC-0037-config-module.md)（`accepted`）路由至 [Plan0001](../config/plan/0001-config-module-implementation-plan.md)。契约、Collections JSON 复用与 Core/Native 源码已接入，已晋升 `activeProfiles`（2.19.0 已交付，[Plan0010](../_cross-module/plan/0010-ofsl-v2-16-to-v2-19-ofsc-ofsbt-roadmap-plan.md)）；工程清单/版本/schema 仍归 `package-config`。

### uriModuleRoute [独立URI与URL解析模块方案]

独立地址解析由 [需求规格](../uri/spec/0001-uri-url-requirements.md) 与 [RFC-0038](../rfc/RFC-0038-uri-url-module.md)（`accepted`）路由至 [开发计划](../uri/plan/0001-uri-url-module-development-plan.md)。`uri` 已于 `v2.12` 晋升 `activeProfiles` 并随 `2.15.0` 三端正式组件固定槽封印，详细验收证据以所属计划为准。

### languageStdlibEvolutionRoute [语言级标准库与生态标杆演进入口]

演进入口：[Plan0009](../_cross-module/plan/0009-ofsl-language-stdlib-evolution-master-plan.md)（v2.11–v2.15 `f406d4099` 封印）、[Plan0010](../_cross-module/plan/0010-ofsl-v2-16-to-v2-19-ofsc-ofsbt-roadmap-plan.md)（`2.19.0` 封印，phase6 转 Plan0011）、[Plan0011](../_cross-module/plan/0011-ofsl-v2-20-to-v2-25-master-roadmap-plan.md)（`v2.20`–`v2.25` 总纲）：[Plan0012](../_cross-module/plan/0012-ofsl-v2-20-module-split-and-platform-matrix-plan.md)（`v2.20` `G1/G2` 去`_ext`/36→53/`FIX-01..17`）、[Plan0013](../_cross-module/plan/0013-ofsl-v2-21-hardware-info-and-device-identity-plan.md)（`v2.21` 硬件画像与指纹 `HW-L0..L3`）、[Plan0014](../_cross-module/plan/0014-ofsl-v2-22-async-model-and-stdlib-core-plan.md)（`v2.22` 异步流与标准库）、[Plan0015](../_cross-module/plan/0015-ofsl-v2-23-format-intl-and-attestation-plan.md)（`v2.23` 格式/`Intl`/`HW-L4`）、[Plan0016](../_cross-module/plan/0016-ofsl-v2-24-app-platform-capabilities-plan.md)（`v2.24` App 平台与跨平台声明验证）、[Plan0017](../_cross-module/plan/0017-ofsl-v2-25-media-and-release-closure-plan.md)（`v2.25` 方案 A 零新库移出重型媒体、`cache`/`observability` 与 `RG-Tech`/`RG-Public` 封版）；[Spec0002](../_cross-module/spec/0002-js-ts-node-api-coverage-matrix.md)、`RFC-0040–43/46–47`、`Plan0050–51`、`compression/0001`、`uri/0001`、`ofstd/0038-39`、`logger/0002`、`filesystem/0006`、`network/0011`、`crypto/0011`、`platform/0004`。 安全基线：[Spec0003 安全基线规格](../_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md) 与 [Spec0004](../_cross-module/spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md)（覆盖 `SEC-01`–`SEC-36`、`FIX-01`–`FIX-17` 清零、统一限额 `ofsl/registry/security-limits.json`、通用双轨语料、Release 自带 ASan+UBSan 及 SBOM/人工 CVE）。

### v219ModuleRoutes [v2.16–v2.19 新增模块与包导航]

- `regexp`：[Plan0001](../regexp/plan/0001-regexp-module-implementation-plan.md)；`crypto_ext`：[Plan0012](../crypto/plan/0012-crypto-v2-17-botan-full-expansion-plan.md)；`network_quic` & `@openfsn/ofsl-network-runtime`：[Plan0012](../network/plan/0012-network-v2-17-awslc-llhttp-quic-plan.md)；`database`/`compression`：[Plan0008](../database/plan/0008-database-v2-18-pool-ddl-and-compression-plan.md)；`process` & `filesystem_ext`：[Plan0001](../process/plan/0001-v2-19-ofsbt-system-layer-parity-plan.md)。
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active 状态，是开发文档导航与历史路径迁移桥接，纳入 UniversalV1 受管审计。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持按任务读取、CI 路由和当前/退役入口清楚；新增文档仍进入 docs/<scope>/<type>/...。产品能力、候选和验收结论由所属计划维护，导航不充当第二份完成清单。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

历史冻结固定槽 `2.10.1`/`2.15.0`/`2.19.0`/`2.20.0`（140 包）与 `2.25.0`（`RG-Tech` 三端 179 包：Win 59 / Linux 59 / Web 61，`sourceCommit=d72717b33`，全部 SHA-256 读回 0 误差）原封完好；方案 A 零新库（22 仓内三方库 / 21 生产 SBOM，7 个重型多媒体库及 `media_image`/`media_audio` 移出且跳过 `RFC-0062`）全仓达 81 单元 / 954 方法 / 41 `activeProfiles`（`ofstd` 14 单元）。当前产品版本经维护者 2026-12-28 授权升至 `2.25.1`（保护 `2.25.0` 冻结槽），已完成 SSOT/硬编码/依赖漂移清零与 54 条向量补齐、`network_http` 真 HTTP/2、Win/Linux 硬件持久化与安全 PAL、`app_deeplink` 四端真启动与 WASM `app_*` 真状态、Browser OPFS 双变体（Chromium 双 origin 8/8）及 CI 全量打通（`FAST_STAGES` 33 / `FULL_STAGES` 54），Win/Linux/WASM 三端全绿（含 4 套 `clang-cl` 与 3 套 GCC 13.3 Sanitizer）；待独立只读终审、红线 12 收口确认及后续授权提交/封印/`RG-Public`（历史 `baseline/release/` 缺失与无宿主机平台仍 `pending`；受 `versionHistory` 2000 码点上限约束未追加旧表新行）。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 2.43 | 2026-12-09 | 补 compression 计划与 uri 晋升说明。
2.42 | 2026-12-09 | 补 RFC-0047 路由(proposed)。
2.41 | 2026-12-08 | 补 RFC-0046 与 logger/0002 路由(draft/proposed)。
2.40 | 2026-12-08 | 登记 Plan0009、RFC-0040/41/42 与子方案路由(draft/proposed)。
2.38 | 2026-11-16 | 更新 Plan0007 路由：RFC-0036 已获维护者批准，开发前确认与 G0 技术核证仍待完成。
2.37 | 2026-11-13 | 补充 Plan0007 SQLite 截止与消费者验证报告导航；Web/OPFS、MySQL 和完整交付仍按原计划门槛执行。
2.36 补充 | 2026-11-11 | RFC-0030 v0.3 已 accepted，Plan0007 G0 技术核证获准启动但尚未通过；受控 Native SQLite 先行，Web/OPFS 与 MySQL 仍受各自门槛约束。
2.36 补充 | 2026-10-29 | 统一按需读取与 CI 导航，标注退役 SDK，移除重复的动态完成声明和已修复的标题阻塞说明。
- 2026-10-20 同版本 2.36 导航补充：登记 Plan0048 增量消费易用性与可选服务待审方案；保持 Plan0008 交付、Plan0047 文档与 Plan0005 leaf 职责，方案经 AI 审计后仍须用户决定是否恢复实施。
2.36 | 2026-10-04 | 登记数据库统一 API 封装草稿与 RFC-0030 准入路由；未实施。
- 2.35 | 2026-10-03 | 将 Plan0042 路由升级至 v0.6，限定首批规则/fixture闭合范围；G0/G1与命名/交付gate仍 pending。
- 2.34 | 2026-10-02 | 将 Plan0042 路由升级至 v0.5，摘要四项实施前置；产品gate仍 pending。
- 2.32 | 2026-10-01 | 增加 Plan0042 v0.3 公开命名规则路由与新对话接手边界；新命名仍 pending，文档登记不代表冻结或验收。
- 2.31 | 2026-10-01 | 同步 Plan0044 focused、整合测试与 tooling 验收通过状态及 clean HEAD 消费门禁边界。
- 2.29 | 2026-09-30 | 更新 RFC-0029 / Plan0041 现行路由和 tooling pack 隔离边界；正式 release 仍按证据链独立判定。
- 2.28 | 2026-09-28 | 登记 RFC-0028 accepted 与 A0 GREEN；Plan0006 转入 canonical RED/实施，ABI_GREEN 及下游产品仍 pending。
- 2.27 | 2026-09-28 | 将 canonical Context 执行入口收敛到 ABI_GREEN；明确 109+10 迁移覆盖、现有 Compiler 主链与 Plan0005/后续验收的顺序。
- 2.26 | 2026-09-28 | canonical Context 路由增加 dirty 基线、版本五轴、owner/auth、production V2 先行迁移与分层 GREEN/GO 边界。
- 2.24 | 2026-09-27 | OFSC/filesystem 开发入口切到 Plan0005、Decision0002 与 proposed RFC-0027；旧薄适配路线 superseded，产品开发暂停。
- 2.23 | 2026-09-25 | 同步 Plan0004 Gate 0 与 RFC-0025/0026 accepted；仅解锁实施，安全、产品、消费者和 release 继续 NO-GO。
- 2.18 | 2026-09-09 | 语言路由。
- 2.16 | 2026-09-08 | 同步P006链路与full CI证据；保留22项及非Windows宿主、浏览器、移动准入和release边界。
- 2.14 | 2026-09-07 | 新增platform方案路由；实现待办。
- 1.90–2.13 | 2026-08-23–2026-08-30 | 历史记录涵盖 v2 契约、OFSTD/独立模块 receipt 链、Plan0034/0035/0037/0039 与 network 路由；逐项证据以对应受管计划和 Git 历史为准。
