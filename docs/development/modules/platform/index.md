---
id: ofsl-development-modules-platform-index
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: platform
version: "1.9"
datetime: "2026-09-08T16:30:00+08:00"
---

# title [platform 模块总览执行卡]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**地位**：业务模块总览执行卡；不是架构 SSOT，不替代 `docs/architecture/*`。
**适用范围**：`platform` v2 模块开发边界、普通执行卡推广验证与后续功能执行卡索引。

---

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 本卡的上级受管文档 |
| `overview` | 目的、背景、目标读者、范围与边界 |
| `scope` | 范围与非目标、允许 / 禁止改动面、并发协作边界 |
| `implementationPlan` | 主链路定位、契约要点、开发 / 测试清单与完成定义 |
| `timeline` | 模块卡体系与能力落地的里程碑状态 |
| `risks` | 当前已知缺口与完成前禁止宣称事项 |
| `featureList` | feature 条目，供 AIAudit 识别本卡交付面 |
| `structuredRules` | policy 条目，绑定 feature |
| `acceptanceRecords` | test 条目，记录当前验证证据 |
| `dependencies` | SSOT 前置阅读与本卡固定依赖断言 |
| `resources` | gate 与命令分层 |
| `currentStatus` | 当前阶段与进度摘要 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](../../README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

`platform` 是 OFSL v2 白名单运行环境与平台能力暴露模块，本卡是其模块总览执行卡，锁定开发边界、gate 分层和完成证据。SSOT 前置阅读与本卡固定依赖断言见 `dependencies` 节，gate 与命令分层见 `resources` 节。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本卡为 `platform` v2 运行环境与平台能力暴露模块建立模块总览，约束后续功能卡的开发边界、gate 分层与完成证据，并验证模块总览卡推广到平台能力暴露模块。它不定义新 DSL 方法、不写 C++ Core 实现、不宣称 `platform` 已交付。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

**1. 背景与目标**
| 项 | 内容 |
|---|---|
| 范围 | `platform` |
| 范围类型 | 业务模块 |
| 能力 | 模块总览 |
| 阶段 | v2 |
| 试点 / 推广状态 | 普通执行卡；用于验证模块总览卡推广到平台能力暴露模块 |
| 目标 | 锁定 `platform` 作为 v2 运行环境与平台能力暴露模块的开发边界、gate 分层和完成证据 |
| 非目标 | 不定义新 DSL 方法、不写 C++ Core 实现、不宣称 `platform` 已交付；不读取业务配置、不做设备指纹业务策略、不暴露 PAL 内部句柄 |

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

主要读者是开发 `platform` 模块能力的协作 AI 与核心维护者。读者需从本卡获取模块开发边界、允许 / 禁止改动面、PAL 边界、gate 分层、完成定义与当前缺口，以决定能否落地具体功能卡。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本卡覆盖 `platform` 模块级开发边界、功能卡索引与普通执行卡推广判定；不覆盖具体 DSL 契约定义、C++ Core / PAL 实现与发布交付。非目标：不定义新 DSL 方法、不写 C++ Core 实现、不宣称 `platform` 已交付；不读取业务配置、不做设备指纹业务策略、不暴露 PAL 内部句柄。本卡不是架构 SSOT，不新增 H1-H5 / P1-P15；架构判断回到 `docs/architecture/*`。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 范围 | 判定 |
|---|---|
| 本总览 | platform模块边界和功能计划路由，不复制API字段 |
| 新开发文档 | `docs/platform/plan/`与`docs/platform/spec/`；不再在旧development目录新建功能卡 |
| 本次写集 | 原总览、附加计划、两份Spec、开发入口及root任务/进度/日志 |
| 后续实现 | 仅获得实现授权后按附加计划G0—G5修改DSL、Core/PAL、注册配置和测试 |
| 不包含 | 其他业务模块实现；配置中心、设备指纹、绑定/反作弊策略；SDK/依赖安装或发布 |
| RFC | 本次文档不是批准记录；新scope与公共面是否需RFC必须按现行规则在G0关闭，未批准不得实现 |
| 生成面 | IR/IDL/dist只能由Compiler/Generator产生，不手填SDK、C ABI或生成代码 |
| 外部链接 | 不修改`packages/docs`及其他非本仓所有的Junction目标 |
| 并发 | 文档分配互不重叠写集，由主代理统一受管集成与验证 |
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### currentRoute [当前实施入口]

- [x] 在原总览基础上建立[系统API附加实施计划](../../../platform/plan/0001-platform-v2-native-api-implementation-plan.md)。
- [x] 将25项API的签名、字段、授权和错误固定在[API契约](../../../platform/spec/0001-platform-v2-api-contract.md)，详细测试固定在[验收矩阵](../../../platform/spec/0002-platform-v2-acceptance-matrix.md)。
- [ ] G0已有核对材料但未获维护者批准，2.1.0仅为本地候选；JSON预算、Web异步桥、移动宿主和required矩阵仍未冻结，P005 max/max+1预算保持blocked。
- [ ] 按G1—G5执行契约、真实纵向切片、分类硬件、敏感授权与统一交付；当前P001/P002/P005/P006/P025有本机候选链，P005 Windows C++、Chromium/WebKit通过，Firefox与Linux/macOS/Android/iOS blocked；P003、P004及P007—P024共20项、required宿主和release未完成。

### pipeline [主链路与完成边界]

| 层 | 规则 |
|---|---|
| DSL | 从`ofsl/dsl/modules/platform/platform.ofsl.ts`发起，25项操作必须与API规范精确对应 |
| Compiler/Generator | 单次IR Verify、IDL机器发射、自动生成C ABI和SDK；禁止手改生成物 |
| 公开ABI | 依照V2 publicSubject/publicVerb生成`ofsn_*`，不得沿用旧总览的隐式module前缀规则 |
| Core/PAL | 共享Core只实现规范化语义；平台差异隔离在薄PAL适配；不暴露OS句柄 |
| 权限/错误 | DSL声明requires，生成glue调用现有context检查后进入Core；复用错误注册表 |
| SDK | ts/cpp_sdk自动生成；Native/WASM always-emit；冻结target不进入默认链路 |
| 验收 | 假PAL确定向量、真实宿主、公开消费者、package、release分别提供证据 |

具体字段只维护于API子规范；本总览不复制第二清单。旧验收记录只证明当时文档门禁，不证明本次硬件API实现。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 时间/状态 | 交付物 |
|---|---|---|---|
| 总览建立 | 保留历史模块边界 | 2026-06已建立 | 本总览及历史验收 |
| 附加方案 | 具体API与逐项验收 | 2026-09-07文档编制 | `docs/platform/plan/0001-platform-v2-native-api-implementation-plan.md`及两份Spec |
| G0—G1 | 复用核对、治理与契约 | G0 blocked，局部链已核对 | G0版本/容量未批准；P001/P002/P005/P006/P025 DSL/生成与通用链有局部证据，Web异步桥、移动宿主准入未关闭 |
| G2—G4 | 双轨切片、硬件和敏感查询 | P001/P002/P005/P006/P025首个切片部分完成 | 共享Core、宿主PAL文件及CMake条件路由已复用；P005 Windows C++、Chromium/WebKit consumer通过，其他宿主为静态合同或blocked；其余20项和required真实宿主待实施 |
| G5 | 同源真实消费验收 | 待实施 | 宿主矩阵、包与consumer receipts |
| release | 正式发布 | 未授权 | 现行发布门禁证据 |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险/缺口 | 控制与声明上限 |
|---|---|
| 单切片不等于模块实现 | P001/P002/P005/P006/P025仅证明局部链路；P003、P004及P007—P024共20项、Firefox及required宿主仍待执行或blocked |
| 移动/浏览器不能提供全部硬件 | 逐字段区分null、PARTIAL、NOT_SUPPORTED、PERMISSION_DENIED；缺环境为blocked，不能伪造值或降低required矩阵 |
| 普通列表泄露敏感标识 | 序列号和MAC仅在经授权Identifier API；变量、参数、工作目录独立授权，默认不记录 |
| 权限扩展被误当既有功能 | platform scope当前精确匹配，撤回通过宿主停用并销毁/替换context；不宣称filesystem grant descriptor适用于platform |
| 复制底层基础设施 | 复用Runtime/PAL、错误、OFSTD和生成/构建/打包；禁止第二权限、错误或模块专用runner |
| 新公共面/RFC | 新Runtime/PAL公共面、依赖边和全局错误按现行规则先批准后实现 |
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/platform-overview-card: done: 建立并维护 `platform` v2 模块总览执行卡，验证普通执行卡推广; type=doc; files=docs/development/modules/platform/index.md; tests=package.json
- feature/platform-feature-card: done: 建立platform系统API附加实施计划与API/验收子规范并回写首个切片证据; type=doc; files=docs/platform/plan/0001-platform-v2-native-api-implementation-plan.md,docs/platform/spec/0001-platform-v2-api-contract.md,docs/platform/spec/0002-platform-v2-acceptance-matrix.md; tests=docs/platform/spec/0002-platform-v2-acceptance-matrix.md
- feature/platform-runtime-info: partial: P002 Runtime.info已完成Windows Native/C++、WASM与隔离TS消费；其余20项和required宿主仍未闭合; type=code; files=ofsl/dsl/modules/platform/platform.ofsl.ts,cpp/core/platform/runtime_core.cpp,cpp/pal/platform; tests=tests/modules/platform,tests/platform
- feature/platform-system-info: partial: P001 System.info已完成契约、Core、PAL/CMake与Windows/WASM证据；P003、P004及P007—P024共20项、required宿主和release仍未闭合; type=code; files=ofsl/dsl/modules/platform/platform.ofsl.ts,cpp/core/platform/system_core.cpp,cpp/pal/platform; tests=tests/modules/platform,tests/platform
- feature/platform-ram-info: partial: P006 RAM.info已完成全生成链、Native/WASM、pack/materialize与隔离消费者；其他宿主仅静态合同; type=code; files=ofsl/dsl/modules/platform/platform.ofsl.ts,cpp/core/platform,cpp/pal/platform; tests=tests/modules/platform,tests/platform
- feature/platform-cpu-list: partial: P005 CPU.list完成全生成链、PAL/CMake及Windows C++/Chromium/WebKit consumer；架构闭集固定且WASM为-5，8行同一候选聚合为3 pass/5 blocked，Firefox及Linux/macOS/Android/iOS保持blocked；focused与full CI已通过，G0预算及required矩阵全通过未闭合; type=code; files=ofsl/dsl/modules/platform/platform.ofsl.ts,cpp/core/platform,cpp/pal/platform,tests/modules/platform,tests/platform,scripts/matrix; tests=tests/modules/platform/platformApiContract.test.mjs,tests/modules/platform/cpuListCore.test.mjs,tests/platform/cpuListPalContract.test.mjs,tests/framework/target-matrix.test.mjs

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/no-bypass-generated: 不得手工修改 `ofsl/ir/**`、`ofsl/idl/**`、`dist/**` 制造通过状态; bind=feature/platform-overview-card
- policy/platform-scope-permission: 敏感平台信息必须使用非空 `platform.*` scope 并通过 `ofsn_context_t` 检查; bind=feature/platform-feature-card
- policy/pal-no-handle-leak: 平台能力必须通过 PAL 获取，不得把 PAL 内部句柄暴露到 DSL / IDL / C API; bind=feature/platform-feature-card
- policy/gate-layering: 当前真实 gate 不得写成发布 gate；交付声明必须回到 `META-Acceptance.md` 核对; bind=feature/platform-overview-card

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/p005-cpu-list-20260908: pending: P005 Windows C++、Chromium/WebKit通过且WASM CPU为-5；8行同一候选聚合为3 pass/5 blocked，Firefox及Linux/macOS/Android/iOS保持blocked。架构闭集固定，最新P005 focused 27 pass/0 fail/1环境条件skip，full CI 28/28阶段通过；max/max+1待G0，不代表全平台或release; covers=policy/no-bypass-generated,policy/platform-scope-permission,policy/gate-layering; reviewed=Codex; datetime=2026-09-08T17:15:00+08:00
- test/p006-ram-info-20260908: pass: P006 RAM.info实现链、pack/materialize及隔离C++/TS消费者完成；复用OFSTD canonical JSON，optional uint64大于2^53与null独立fixture，Windows真实来源为`EnumPageFilesW`、`GlobalMemoryStatusEx`、`GetPhysicallyInstalledSystemMemory`，其他宿主仅静态合同；matrix 25/25、`ci:fast` 16/16；首个C++ receipt因沙箱SDK元数据访问失败冻结，新run通过；不代表20项、三浏览器、移动准入或release; covers=policy/no-bypass-generated,policy/platform-scope-permission,policy/gate-layering; reviewed=Codex; datetime=2026-09-08T09:00:00+08:00
- test/p001-p002-platform-current-20260908: pass: P001 Windows Native matrix 4/4、WASM 4/4，P002 Native 3/3、WASM 4/4；2.1.0候选profile pack/materialize exit 0且无header-guard warning；最新TS/WASM runRoot=`temp/examples/ts-wasm/run-2.1.0-1788820025901-26136`，source-free C++ PASS receipt=`temp/examples/source-free-cpp/platform-1788820003490-27312/receipt.json`且只编译`main.cpp`；仅证明当前单元与公共链，不代表20项、required宿主或release; covers=policy/no-bypass-generated,policy/platform-scope-permission,policy/gate-layering; reviewed=Codex; datetime=2026-09-08T09:00:00+08:00
- test/p002-wasm-package-consumer-20260908: pass: P002 `Runtime.info` WASM成功+3负例4/4通过；2.1.0候选profile pack/materialize/readback exit 0，platform/runtime tgz digest前缀为`aad28023...`/`d2146f20...`；候选tgz隔离source-free TS/WASM runner exit 0，旧receipt见`temp/examples/ts-wasm/run-2.1.0-eff6ac43-1788808804927-3040/consumer-receipt.json`，缺权-9且fresh `ageMs=0`。仅证明P002与公共交付链，不代表全平台、其余23项或release; covers=policy/no-bypass-generated,policy/platform-scope-permission,policy/gate-layering; reviewed=Codex-integrator-and-independent-agents; datetime=2026-09-08T03:20:04+08:00

## dependencies [依赖]
> 要求：列出本方案依赖的外部系统、团队或前置条件。

**2. SSOT 与前置阅读**
| 文档 | 用途 |
|---|---|
| `docs/architecture/OFSL-Architecture.md` | 主链路、H1-H5、P1-P15、模块白名单、RFC 条件 |
| `docs/architecture/OFSL-Core.md` | 类型、内存、错误、Pass、SDK、权限通用语义 |
| `docs/architecture/SPEC-Modules.md` | `platform` v2 模块边界、非目标、权限与验收样板 |
| `docs/architecture/SPEC-Repo.md` | 目录、命名、禁止行为红线、模块依赖 DAG |
| `docs/architecture/META-Acceptance.md` | 发布门禁、跨语言一致性、coverage 与 sanitizer 要求 |
| `docs/development/README.md` | 开发文档入口与执行卡路径矩阵 |
| `docs/development/Execution-Card-Plan.md` | 执行卡触发条件、路径、gate 分层、缺口声明 |
| `docs/development/Testing-Acceptance-Development.md` | 当前真实 gate、目标态 gate 与完成声明规则 |

**2.1 本卡固定依赖断言**

本表只锁定执行本卡所需的稳定断言；字段级规则仍以 SSOT 为准。若上游文档变更导致本表任一断言不再成立，必须先修订本卡或提出对应 RFC，不得静默沿用旧 checklist。
| 断言 | 本卡固定判定 | 来源类型 |
|---|---|---|
| 模块身份 | `platform` 是 v2 白名单主线模块；本卡不批准任何白名单外能力 | 架构 SSOT |
| 文档地位 | 本卡是模块总览执行卡，不是架构 SSOT，不新增 H1-H5 / P1-P15 | 开发文档治理 |
| 主链路 | 后续 `platform` 能力必须落在 `DSL -> IR -> IDL -> Generator -> C API -> C++ Core -> SDK -> tests` | 架构 SSOT |
| 写入边界 | 本卡只允许维护 `docs/development/modules/platform/index.md` 与索引相关内容 | 本卡自带判定 |
| 禁止绕过 | `ofsl/ir/**`、`ofsl/idl/**`、`dist/**` 不得手工修补 | 架构 SSOT |
| 权限边界 | `platform` 涉及敏感平台信息时必须使用非空权限；权限 scope 只能是 `platform.*` | 模块边界 SSOT |
| PAL 边界 | 平台能力必须通过 PAL 获取；不得把 PAL 内部句柄暴露到 DSL / IDL / C API | 模块边界 SSOT |
| 依赖边界 | `platform` 只依赖 runtime + PAL；不得反向依赖 `crypto` / `storage` / `network` 业务模块 | 架构 SSOT / 模块边界 SSOT |

## resources [资源]
> 要求：列出执行本方案所需的人力、工具、环境等资源。

| 改动/验收层 | 当前入口 | 用法边界 |
|---|---|---|
| 本次文档 | `aiaudit doc diagnose`、`npm run audit`、`git diff --check` | 只证明文档结构与变更审计，不证明API实现 |
| Compiler/Generator | `npm run check:compiler`、`npm run check:generator`、`npm run validate:schema` | 既有命令，具体变更按附加计划与验收规范运行 |
| 工具链修改 | `npm run ci:tooling` | 工具链/模板/注册表相应风险门禁 |
| 模块行为修改 | `npm run ci:fast`和platform focused检查 | 新测试入口以验收规范计划清单为准，不把计划命令当已存在测试 |
| Native/全局交付 | `npm run ci` | 唯一full入口，不是本次纯文档默认执行项 |
| profile/package/consumer | `npm run build:profiles`、`npm run pack:sdk`、`npm run materialize:sdk` | 参数、版本及启用条件先核对；完整打包与隔离消费证据单独提供 |
| 发布 | `META-Acceptance.md`和`META-Governance-Release.md` | audit_report、artifact_manifest、baseline和回归证据；本次未授权发布 |
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

platform v2首个纵向切片实施阶段。P001 `System.info`、P002 `Runtime.info`、P005 `CPU.list`、P006 `RAM.info`与P025 `Capability.list`已有局部双轨/consumer证据；P005 Windows C++、Chromium/WebKit通过，Firefox与Linux/macOS/Android/iOS blocked，六宿主PAL/CMake条件路由仅有非Windows静态合同。P003、P004及P007—P024共20项、required宿主、G0预算和release尚未闭合。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持P001/P002/P005/P006/P025为本机候选单元，继续按既定G1—G5推进其余20项与真实宿主证据；复用OFSTD及公共PAL/CMake/Generator、pack/materialize链，不在总览复制字段第二真源。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

本轮已回写P005 DSL→Compiler→IR/IDL→Generator→C ABI/C++ SDK→共享Core/PAL→Windows Native与TS/WASM consumer证据；P005复用OFSTD canonical JSON、既有PAL/CMake、pack/materialize和source-free入口，Windows C++、Chromium/WebKit通过，WASM CPU显式-5，8行同一候选聚合为3 pass/5 blocked，Firefox与Linux/macOS/Android/iOS保持blocked。最新P005 focused 27 pass/0 fail/1环境条件skip，`ci:tooling` 19/19、`ci:fast` 16/16与full CI 28/28阶段通过；2.1.0仅本地候选，G0预算、required矩阵全通过、P003、P004及P007—P024共20项与release未完成。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.9 | 2026-09-08 | 回写P005 CPU.list本机候选链、精确架构闭集、WASM显式不支持、Windows/Chromium/WebKit与阻塞宿主证据；纠正G0未批准与2.1.0本地候选边界，保留20项及release边界。
- 1.8 | 2026-09-08 | 同步P006 RAM.info实现链、Windows真实来源、matrix 25/25、`ci:fast` 16/16及隔离C++/TS消费者证据；记录full CI 27/27（952.3s，exit 0）及全局回归边界，保留22项、非Windows宿主、浏览器、移动准入和release边界。
- 1.7 | 2026-09-08 | 同步P001/P002两项完成、23项未做、六宿主PAL/CMake条件路由、最新矩阵/pack/consumer/full CI历史状态及失败候选边界。
- 1.6 | 2026-09-08 | 回写P002 Windows Native/C++ SDK、WASM 4/4、2.1.0正式tgz隔离TS/WASM消费及通用链路回归；保留其余24项、真实required宿主、浏览器可见验收与release边界。
- 1.5 | 2026-09-08 | 回写P002 Windows Native/C++ SDK首个纵向切片、OFSTD与通用链路复用证据及WASM/required矩阵边界。

- 1.4 | 2026-09-07 | 同步方案审计后的G0准入、输出预算与G4敏感成功采集边界；不改变25项API和实现pending状态。
- 1.3 | 2026-09-07 | 新增系统API附加实施计划及API/验收子规范入口；复用现有权限和错误，明确敏感授权与平台限制，修正旧ABI和CI描述；只交付文档不声明能力实现。
- 1.2 | 2026-06-21 | 对齐 AIAudit `PlanV1` v1.1.3：`type` 改为 `doc.plan`，补 `parent` 节；overview 重排为 purpose / background / targetAudience / scopeBoundary 四子节、currentStatus 补 stage / currentGoal / progressSummary 三子节；SSOT 前置阅读与固定依赖断言迁入 `dependencies`、gate 与命令迁入 `resources` 以满足正文长度上限；语义与缺口不变。
- 1.1 | 2026-06-06 | P6 升级为 `PlanV1` 强模板：正文语义复核重排，新增 feature / policy / test 条目；能力状态与缺口语义不变。
- 1.0 | 2026-06-03 | 迁移为 AIAudit `UniversalV1` 可审计文档外壳，保留原正文语义。
