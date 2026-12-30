---
id: ofsl-sdk-artifact-coexistence-active-target-build-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: closed
module: _tooling
version: "1.3"
datetime: "2026-08-23T08:20:00+08:00"
---

# title [SDK 制品共存与 Active Target 精确构建计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级交付计划 |
| `overview` | 问题、目标、边界与受众 |
| `scope` | 当前事实与验收范围 |
| `implementationPlan` | 精确清理、共存物化与 active target 收口 |
| `timeline` | 串行实施批次 |
| `risks` | 风险、停止条件与回退策略 |
| `structuredRules` | 可机械检查的约束 |
| `featureList` | 功能状态、文件范围与测试入口 |
| `acceptanceRecords` | 实际命令和证据记录 |
| `currentStatus` | 当前阶段与声明上限 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL consumer package 与 Native 资产交付计划](./0008-ofsl-consumer-package-and-native-delivery-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

修复共享 `dist/**` 与 `build/native/**` 的全局清理行为，使 OFSTD composition 与独立模块的 TS、C、C++、WASM、Native 和 NPM 制品可在同一 checkout 中并存，并把普通构建入口收敛到 active target。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前 `pack` 会间接执行全局 `clean:generated`，`materialize` 会重建整个 `dist/sdk`。因此后构建 OFSTD 会移除先前独立模块产物，后构建独立模块也会破坏 OFSTD 交付面。RFC-0019 已冻结 Node/PHP/Java/Python，但兼容代码仍存在；本计划只关闭默认与公开执行面，不删除冻结资产。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

面向 OFSL 构建、Generator、SDK、consumer delivery、release tooling 维护者及需要直接消费 OFSTD 或独立模块 SDK 的使用者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本计划只修改生成产物生命周期、公开构建命令、active target 选择与交付物化逻辑；不改变 DSL/IR/IDL、C ABI、C++ Core 算法、模块公开 API 或 Plan0033 required Native 平台矩阵。Node/PHP/Java/Python 源码、模板、adapter、测试和文档按 RFC-0019 保留；彻底删除冻结资产或解冻任一 target 必须另开 RFC。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### liveFacts [当前事实]

| 事实 | 当前影响 | 本计划处理 |
|---|---|---|
| `clean-generated.mjs` 可删除整个 `dist` 与 `build/native` | 模块构建互相覆盖 | 增加模块/target 归属清理，普通构建禁止调用全局清理 |
| `materialize-delivery.mjs` 删除整个 `dist/sdk` | OFSTD 与独立模块不能共存 | 改为按模块更新并维护合并 manifest |
| `_artifacts` 是共享目录 | 后打包可能覆盖或遗留其他 profile | 只清理当前 package descriptor 拥有的文件名 |
| RFC-0019 保留 frozen 资产 | 直接删除脚本会违反 accepted 决策 | 关闭默认/公开命令，保留显式兼容实现但不进入本计划验收 |
| C/C++ SDK 文件按 contract unit 聚合 | 目录数量少容易被误判为 API 少 | 以导出符号、头文件与可编译 consumer 验收，不以文件数量验收 |

### requiredProfiles [必须可见的交付 profile]

首批必须证明 `ofstd`、`crypto`、`filesystem`、`logger` 四个 profile 依次构建后共存；若 `storage`、`language`、`composite` 的当前契约与 Core 已满足同一入口，则同批扩展验证，但不得为追求目录数量伪造空 SDK 或旁路 Core。

### acceptanceCeiling [声明上限]

本计划完成只证明本机 Windows x64 的构建生命周期、SDK/NPM 物化与 focused consumer smoke。它会使 Plan0033 既有 reproducible/artifact checkpoint 失效并要求最终 source `S` 重跑，不关闭 `linux-aarch64`、macOS x64/arm64 receipt 缺口，不构成 OFSTD V1.0.0 technical GO 或发布授权。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### ownedClean [feature/module-target-owned-clean]

建立唯一产物归属模型：模块构建只能删除所选 contract unit 在 `dist/cpp`、`dist/cpp_sdk`、`dist/ts`、`dist/wasm`、`dist/native`、`build/native` 中的路径，以及当前 package descriptor 对应的 `_artifacts` 文件。全局 `clean:generated` 仅保留为维护者显式命令，不得由普通 build/pack 隐式调用。

- [x] 先以 RED 测试复现跨 profile 产物被全局清理，再实现 owned-path clean 并转 GREEN。

### coexistenceMaterialization [feature/profile-coexistence-materialization]

`materialize` 按 selected profile 合并更新 `dist/sdk/modules/<unit>` 与 consumer package，保留其他已物化 profile；根 manifest 必须从实际 registry、当前选择和磁盘交付面确定性重建，不得只记录最后一次构建。需要全量替换时必须使用名称明确的显式选项，并在执行前打印精确删除集合。

- [x] 实现按 profile 合并物化与 manifest 重建，验证正反构建顺序和重复执行。

### activeTargetCommands [feature/active-target-command-closure]

公开 NPM 命令和普通 Generator/pack/materialize/build 入口只运行 `ts`、`cpp_sdk`、C ABI、Native 与 WASM。删除或停用 Node/PHP/Java/Python 专用公开生成命令；内部 frozen 兼容实现继续受 registry `supportStatus=frozen` 约束，不进入默认 CI、matrix、pack、release 或本计划构建命令。

- [x] 删除或停用 frozen 专用公开命令，并以进程负例证明默认路径未启动冻结 target。

### visibleArtifacts [feature/independent-module-artifact-visibility]

提供可复用的按 profile 构建命令，并在完成后输出 NPM 包、C headers、C++ headers/sources、WASM、Native library 和 manifest 的仓库相对位置。OFSTD composition 与独立模块继续共用唯一 registry/Generator/Core，不建立第二套 SDK 工程。

- [x] 增加细化 profile 命令和产物回执，真实构建 required profiles。

### regressionAcceptance [feature/focused-regression-and-build-acceptance]

测试先证明当前“独立模块 -> OFSTD”顺序会丢失产物，再实现精确清理与合并物化；随后验证反向顺序、重复构建幂等性、frozen 默认不启动、package 安装、C/C++ consumer 编译和本机 Native/WASM smoke。

- [x] 运行 focused gate、consumer smoke、AIAudit 并更新验收记录。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| A | RED 与产物归属模型 | 第 1 批 | 失败用例与 owned-path 规则 |
| B | 精确 clean 与 active target 命令 | 第 2 批 | focused tests GREEN，默认进程无 frozen target |
| C | 共存物化与 manifest 合并 | 第 3 批 | 四个 required profile 双顺序构建后均可读回 |
| D | 真实构建与 consumer smoke | 第 4 批 | TS/NPM、C、C++、WASM、Windows Native 真实证据 |
| E | 文档、审计与本地提交 | 第 5 批 | Plan/README/root 状态同源，AIAudit 无阻断 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解 | 停止条件 |
|---|---|---|
| 精确清理漏掉旧文件形成陈旧产物 | 所有输出由 registry/descriptor 计算并校验 manifest | 发现无法归属的生成文件即停止构建并报告 |
| 合并 manifest 形成第二真源 | manifest 只从 registry 与磁盘 readback 重建 | 需要手工维护重复模块清单即拒绝方案 |
| frozen 资产被误删 | 删除前检查 RFC-0019 和精确路径；不递归删除 frozen 源目录 | diff 出现 frozen template/adapter/source 删除即停止 |
| 重建改变 Plan0033 哈希 | 明确将旧 receipt 降为历史 checkpoint | 不在 dirty checkout 刷新 formal release receipt |
| 某独立模块尚未达到可打包状态 | 保留已实现源码并记录真实 blocker | 不生成占位 SDK，不把部分模块写成全部完成 |

### rollbackStrategy [回退策略]

回退只针对本计划新增代码和文档，通过对应本地提交反向提交；不得删除用户或其他协作者产物，不得使用 `git reset --hard`、`git checkout --` 或全局目录清空代替回退。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/module-owned-clean-only: 普通 generate/build/pack/materialize MUST 只删除 selected profile 拥有的生成路径，MUST NOT 递归删除整个 `dist`、`dist/sdk` 或 `build/native`; bind=feature/module-target-owned-clean,feature/profile-coexistence-materialization
- policy/global-clean-explicit-only: 全局 clean MAY 保留为维护者显式命令，但 MUST NOT 被普通 build/pack 隐式调用; bind=feature/module-target-owned-clean
- policy/profile-artifact-coexistence: `ofstd` 与已构建独立模块的 NPM、C、C++、WASM、Native 和 manifest 制品 MUST 在后续 profile 构建后保持可读; bind=feature/profile-coexistence-materialization,feature/independent-module-artifact-visibility
- policy/active-target-public-surface: 默认及公开构建命令 MUST 只运行 `ts`、`cpp_sdk`、C ABI、Native 与 WASM，MUST NOT 启动 Node/PHP/Java/Python generator/adapter/packer; bind=feature/active-target-command-closure
- policy/frozen-assets-retained: Node/PHP/Java/Python 源码、模板、adapter、测试和文档 MUST 按 RFC-0019 保留，删除或解冻 MUST 经新 RFC; bind=feature/active-target-command-closure
- policy/single-registry-generator-core: OFSTD composition 与独立模块 MUST 复用 `modules.json`、`sdk-targets.json`、Generator、C ABI 与 C++ Core，禁止第二 registry、第二 Generator 或手工平行 SDK; bind=feature/profile-coexistence-materialization,feature/independent-module-artifact-visibility
- policy/artifact-acceptance-by-consumption: API 完整性 MUST 通过导出符号、头文件、package metadata 与真实 consumer 编译/运行判断，MUST NOT 以文件数量代替; bind=feature/independent-module-artifact-visibility,feature/focused-regression-and-build-acceptance

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/module-target-owned-clean: done: 普通 generate/build/pack 仅删除 selected contract units 的 active owned paths，共享 artifact 按完整 package identity 清理并拒绝 symlink/Junction 越界；type=code; files=scripts/clean/clean-generated.mjs,scripts/fs/assert-owned-path.mjs,scripts/sdk/pack.mjs,tests/build/clean-generated-scope.test.mjs; tests=tests/build/clean-generated-scope.test.mjs
- feature/profile-coexistence-materialization: done: `dist/sdk` 按 profile 增量更新、异常时 scoped rollback，并从实际模块目录合并重建带 release version 的 manifest；type=code; files=scripts/sdk/materialize-delivery.mjs,tests/sdk/materialize-delivery-scope.test.mjs; tests=tests/sdk/materialize-delivery-scope.test.mjs
- feature/active-target-command-closure: done: 公开和默认路径只选择 TS/C++、C ABI、Native、WASM，frozen 源码/模板/adapter/测试/文档及显式兼容入口保持未删除；type=config; files=package.json,scripts/matrix/init-module.mjs,tests/build/frozen-sdk-policy.test.mjs; tests=tests/build/frozen-sdk-policy.test.mjs,scripts/quality/check-sdk-target-registry.mjs
- feature/independent-module-artifact-visibility: done: 新增 `build:profiles`，顺序构建 OFSTD、crypto、filesystem、logger 并对 manifest、NPM、C、C++、WASM、Native 产物 fail-closed 回读；type=code; files=scripts/build/build-active-profiles.mjs,package.json,dist/sdk,dist/_artifacts; tests=tests/build/build-active-profiles.test.mjs
- feature/focused-regression-and-build-acceptance: done: required profiles 的 Windows Native/WASM/TS/NPM 构建、84 项 focused、tooling CI 与四 profile 严格 offline install 均通过；type=test; files=tests/build,tests/sdk,temp; tests=tests/build/check-independent-install.mjs,tests/generator/scalarArtifactLowering.test.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### currentRecords [当前记录]

- test/tooling-and-focused-gates: pass: 84 项 focused 为 83 pass/0 fail/1 compiler-probe skip，`check:sdk-target-registry` 与 `ci:tooling` 全通过；强化回读另验证当前 `build/native/<module>` 完整库集合与 NPM tgz 内 package name/version; covers=policy/module-owned-clean-only,policy/active-target-public-surface,policy/single-registry-generator-core; reviewed=主代理; datetime=2026-08-23T08:20:00+08:00
- test/aiaudit-and-independent-review: pass: `npm run audit` exit 0、changed-set blocking=0；多轮子代理审查发现的全局 clean、Junction、artifact identity、registry、pack 参数与 readback 风险均已修复并回归; covers=policy/module-owned-clean-only,policy/profile-artifact-coexistence,policy/active-target-public-surface,policy/single-registry-generator-core; reviewed=主代理+子代理; datetime=2026-08-23T07:48:56+08:00
- test/required-profile-offline-install: pass: OFSTD、crypto、filesystem、logger 的 V1.0.0 tgz 均在独立 `temp/**` 项目中严格 offline 安装并导入公开入口; covers=policy/profile-artifact-coexistence,policy/artifact-acceptance-by-consumption; reviewed=主代理; datetime=2026-08-23T07:39:50+08:00
- test/required-profile-build: pass: 显式 EMSDK 6.0.1 下 OFSTD、crypto、filesystem、logger 均完成 WASM、Windows Native、TS、NPM、materialize 和 artifact readback；filesystem C++ DTO sidecar 缺失经 Generator RED/GREEN 修复后由 MSVC 实编译通过; covers=policy/profile-artifact-coexistence,policy/artifact-acceptance-by-consumption,policy/single-registry-generator-core; reviewed=主代理; datetime=2026-08-23T07:39:50+08:00
- test/frozen-default-closure: pass: 默认生成/构建/matrix/pack 未启动 Node/PHP/Java/Python，`dist/{node,php,java,python}` 未生成，RFC-0019 frozen 资产保留; covers=policy/active-target-public-surface,policy/frozen-assets-retained; reviewed=主代理; datetime=2026-08-23T07:39:50+08:00
- test/plan-established: pass: 计划先于实现以本地提交 `1c1d0809` 建立并登记; covers=policy/module-owned-clean-only,policy/active-target-public-surface,policy/profile-artifact-coexistence; reviewed=主代理; datetime=2026-08-23T06:38:55+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

closed，本计划的精确清理、active target 收口、profile 共存和本机 focused 验收已完成。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持 `build:profiles`、scoped clean/materialize 与 registry 单一真源；后续 release 工作回到 Plan0033 的 clean final source 和 required platform receipts。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成 OFSTD 与 `crypto`、`filesystem`、`logger` 的并存构建和 V1.0.0 SDK/NPM 物化；合并 manifest 共 14 个 contract unit/profile module，默认目录未生成 Node/PHP/Java/Python。focused tests、tooling CI、Windows Native/WASM 构建和四 profile offline install 均通过。本计划未重跑或关闭 Plan0033 required Native 五平台矩阵，V1 technical GO 仍为 NO-GO。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-08-23 | 补强跨盘/Junction、完整模块集合、当前 Native 文件与 NPM tgz 元数据回读，focused 更新为 84 项。
- 1.2 | 2026-08-23 | 记录 AIAudit changed-set blocking=0 与多轮子代理风险闭环。
- 1.1 | 2026-08-23 | 完成精确清理、active target 收口、四 profile 共存构建、focused/tooling 门禁与严格 offline 安装；保持 V1 release NO-GO 上限。
- 1.0 | 2026-08-23 | 建立精确清理、active target 命令收口、OFSTD 与独立模块制品共存计划。
