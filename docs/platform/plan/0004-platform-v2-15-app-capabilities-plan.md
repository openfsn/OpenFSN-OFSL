---
id: ofsl-platform-plan-0004-v2-15-app-capabilities
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: platform
version: "0.6.3"
datetime: "2026-12-16T10:56:00+08:00"
---

# title [v2.15.0 platform APP 基础系统能力增量封装、权限前置与 Web 编译期分级报错实施方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

在严格守住 `AGENTS.md` 小程序安全边界与 P14 权限前置红线的前提下，衔接 `0001`–`0003` 既有 25 项查询能力，为 `platform` 增量补齐环境变量、标准系统目录、剪贴板、系统通知、OS 凭据库与受控外部 URI 打开能力，并完成 Web 分级编译期报错与多端验收。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 指向 `Plan0009` 语言级标准库演进总方案 |
| `overview` | 本方案目的、背景、小程序安全边界与模块拆分布局 |
| `scope` | 6 项 APP 基础能力清单、`attributes.requires` 与 `@ofsl.target_support` |
| `implementationPlan` | P0 至 P3 四阶段批量实施、PAL 分层与授权验收步骤 |
| `timeline` | 各阶段里程碑、预计节奏与交付物 |
| `risks` | 安全提权/反作弊越界、凭据泄漏与跨平台硬件缺失风险缓解 |
| `structuredRules` | 本方案强约束规则 `policy/*` |
| `featureList` | 契约冻结、PAL 实现、权限测试与 Web 负向报错清单 |
| `acceptanceRecords` | 方案起草与各阶段验收记录 |
| `currentStatus` | 当前阶段、目标与进度摘要 |
| `versionHistory` | 修订历史 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan0009 语言级标准库演进总方案](../../_cross-module/plan/0009-ofsl-language-stdlib-evolution-master-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

将 `v2.15.0` 桌面与 APP 常用基础能力以受控、权限前置方式纳入 `platform`，避免应用直接拼接 OS 调用或绕过沙箱。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`docs/platform/plan/0001`–`0003` 已推进 25 项基础查询接口；应用层需进一步接入白名单环境变量/进程投影、标准目录、剪贴板、通知、凭据库与外部 URI 打开。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

`platform` PAL/Core 开发者、授权维护者、`OFSUI` 对接方与审计者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

衔接 `0001`–`0003`（不改 `P001`–`P025`），增量扩展 `Environment`（`readVariable` + `platform.environment.variable.read`，取消全量 `list`）与 `AppDirectory`（`resolve` + `platform.directory.read`），`ProcessInfo` 受白名单投影。守小程序安全边界、P14、H3/P9 与 `VIR-023`；`archive`（`RFC-0044` `proposed`，复用 `compression`/`bzip2`/`xz` 仅 0BSD `liblzma` 子集）与 `process_exec`（`RFC-0045` `proposed`）独立成模。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### appCapabilitiesMatrix [新增 APP 能力与 `@ofsl.target_support` 分类]

| 能力域 | 方法 / 语义范围（`VIR-023` `public_subject`+`closedVerbs`+`@ofsl.public_method`） | `attributes.requires` | `web` 分级与 `web_reason` |
|---|---|---|---|
| **1. `Environment` 与 `ProcessInfo`** | 取消全量 `Environment.list` 与无白名单 `argv`；`Environment.readVariable`（`get`）与 `ProcessInfo`（`info`/`query`）受白名单投影 | `platform.environment.variable.read`；`platform.process.read` | **`unsupported`**；“浏览器无原生 OS 进程环境变量与命令行” |
| **2. `AppDirectory`** | 扩展 `platform.AppDirectory`（`L437-446` `resolve`）补 Home/Desktop/Documents 等 | `platform.directory.read`（无 `Paths`） | **`unsupported`**；“浏览器无宿主机桌面/主目录/配置目录” |
| **3. 剪贴板** | `Clipboard.readText/writeText`、`readBytes/writeBytes`（上限 4 MiB；`get`/`set`） | `platform.clipboard.read` / `.write` | **`degraded`**；“仅用户手势下受限支持 Clipboard API” |
| **4. 系统通知** | `Notification.send(title, body, options)`（`<=256B`/`<=4 KiB`；`post` 或由 `v2.15` Integrator 单次升序注册 `send`） | `platform.notification.send` | **`degraded`**；“依赖浏览器 Notification 权限且缺原生动作” |
| **5. OS 凭据库** | `SecretStore.set/get/delete`（Key `<=256B`、值 `<=16 KiB`；`set`/`get`/`remove`；DPAPI/Keychain/Secret Service） | `platform.secret.read` / `.write` | **`unsupported`**；“浏览器无原生 OS 加密凭据保管库” |
| **6. 外部 URI** | `ShellOpen.openUri(uri)`（allowlist scheme `<=4 KiB`；`open`；守 H3/P9 禁跨模块句柄） | `platform.shell.open` | **`unsupported`**；“浏览器禁从库层唤起外部程序” |

### writeSet [精确修改写集]

| 层级 | 路径 | 改造说明 |
|---|---|---|
| 契约源 | `ofsl/dsl/modules/platform/platform.ofsl.ts` | `add-only` 增 6 组能力（`Environment`/`ProcessInfo` 仅白名单）、`requires`、`@ofsl.target_support` 与本地错误段（`-4000..-4999`）；优先精细 `public_subject` + 既有 `closedVerbs`（`get`/`set`/`remove`/`query`/`info`/`post`/`open`）+ `@ofsl.public_method` 过 `VIR-023`（或由 `v2.15` Integrator 单次升序向 `v2-public-surface.json` 注册 `send`） |
| Runtime 授权（本方案 F1 正式写集） | `cpp/runtime/ofsn_policy_model.cpp`、`cpp/runtime/ofsn_authority_internal.hpp`、`cpp/runtime/ofsn_context_internal.hpp` | 因 `Plan0049` 已处 `closeout`，**在本批次直接实现**：受控 principal 身份读取（`borrowVerifiedPrincipalIdentity(const ofsn_context_t*)`，非 verified `legacy_literal` 对 `SecretStore` fail-closed 返 `OFSN_ERR_PERMISSION_DENIED`），以及 `platform` 非文件 URI 受管资源域（`Environment` 白名单 key、`SecretStore` service/account 命名空间、`ShellOpen` scheme 白名单）的 `managed_r1` 逐操作重验分支 |
| PAL/Core/Web | `cpp/core/platform/`、`cpp/pal/platform/`（含 `*_wasm.cpp`）、`packages/ofsl-runtime/src/` | 共享 Core/PAL（`DAG:117-120`）与 `Clipboard`/`Notification` `deferred`/provider 桥接；错误全归 `-4000..-4999` 本地段 |
| 测试与交付 | `tests/`（白名单截断、`managed_r1` allow/deny、Scheme 注入、负向 `tsc`）、`modules.json` | 安全边界测试与 `profile=platform` 交付 |
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### stageP0 [阶段 P0：前置门禁、Runtime 权责落地与安全预审]

- [x] **P0.1 前置核验**：确认 `RFC-0040`、`Plan0050`、`0001`–`0003` 对齐及 `Plan0049` `closeout` 状态。
- [x] **P0.2 Runtime 授权纳入本批次与 `VIR-023` 预审**：将 `cpp/runtime/{ofsn_policy_model.cpp,ofsn_authority_internal.hpp,ofsn_context_internal.hpp}` 纳入本方案 F1/F2 写集，规划受控 principal 身份读取与 `platform` 非文件 URI 受管资源域（`Environment` 白名单 key、`SecretStore` service/account 命名空间、`ShellOpen` scheme 白名单）`managed_r1` 逐操作重验；核对 `VIR-023` 动词投影、`-4000..-4999` 错误段及白名单投影规则。

### stageP1 [阶段 P1：单次契约冻结与代码生成]

- [x] **P1.1 更新 `platform.ofsl.ts`**：`add-only` 扩白名单 `Environment`（取消全量 `list`）/`AppDirectory` 与 `ProcessInfo`/`Clipboard`/`Notification`/`SecretStore`/`ShellOpen`（4 MiB/4 KiB/16 KiB/4 KiB 上限，禁跨模块句柄），优先以精细 `public_subject` + 既有 `closedVerbs`（`get`/`set`/`remove`/`query`/`info`/`post`/`open`）+ `@ofsl.public_method` 投影（或由 `v2.15` Integrator 单次升序注册 `send`），补 `requires` 与 `@ofsl.target_support`。
- [x] **P1.2 单次生成**：跑 `compile-dsl` + `generate-from-idl`，过 compiler/generator/schema/sdk-purity 与 `package-api` 校验。

### stageP2 [阶段 P2：Runtime `managed_r1`、跨平台 PAL 与安全防御]

- [x] **P2.1 Runtime 授权实现与 Windows PAL/Core**：在本方案 `cpp/runtime/{ofsn_policy_model.cpp,ofsn_authority_internal.hpp,ofsn_context_internal.hpp}` 实现 `borrowVerifiedPrincipalIdentity` 与 `platform` 非文件 URI 受管资源域（`Environment` 白名单 key、`SecretStore` service/account 命名空间、`ShellOpen` scheme 白名单）`managed_r1` 逐操作重验分支；`cpp/core/platform/` 做预算与 Env/argv 白名单投影过滤；`cpp/pal/platform/` 实现 Win32/Credential Manager/KnownFolder/Clipboard/Toast。
- [x] **P2.2 Linux/macOS PAL**：落地 Linux XDG/`libsecret`/D-Bus/`xdg-open`（无桌面返受控错误）及 macOS Keychain/Pasteboard/NSWorkspace（缺硬件隔离并标 `blocked`）。
- [x] **P2.3 `ShellOpen`/`SecretStore`/Web 桥接**：`ShellOpen` 验 allowlist scheme 去控制字符并经 `managed_r1` 重验；`SecretStore` 经本批次 `borrowVerifiedPrincipalIdentity` + service/account `managed_r1` 隔离（非 verified fail-closed 返 `OFSN_ERR_PERMISSION_DENIED`）；`Clipboard`/`Notification` 复用 `ofsl-runtime` `deferred`/provider + `*_wasm.cpp`，`unsupported` 留 `-5` 防线。

### stageP3 [阶段 P3：授权矩阵、负向 `tsc` 与纯净三槽消费验收]

- [x] **P3.1 授权与负向测试**：`test:matrix -- platform` 测 `managed_r1` allow/deny（`Environment`/`SecretStore`/`ShellOpen` 命名空间越界拒绝）、Env/Process 白名单截断防令牌泄漏与 `ShellOpen` 注入拦截。
- [x] **P3.2 负向 `tsc` 与纯净三槽消费验收**：验 `unsupported` 编译报错与 `Clipboard`/`Notification` 放行；跑 `ci:fast`（含三纯净化门禁）、升号 SOP、`build:profiles --profile platform --output-target <web|windows-x64|linux-x64>` 与 `pack:sdk`/`materialize:sdk`（`dev-2.15.0`）；按纯净三槽（`ts/`/`js/`/`types/{default,web}/`）过三端消费验收、`audit` 与独立审计。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| P0 | Runtime 写集落地与安全对齐 | 阶段一 | `ofsn_policy_model.cpp`/`ofsn_*_internal.hpp` 写集确认、白名单与 `VIR-023` 预审 |
| P1 | 单次契约冻结与代码生成 | 阶段二 | `platform.ofsl.ts` 扩展及纯净三槽 IR/IDL/SDK |
| P2 | Runtime `managed_r1` 与跨平台 PAL | 阶段三 | Runtime 身份/非文件 URI 逐操作重验、Win/Linux/macOS PAL 与安全隔离 |
| P3 | 授权回归、负向 `tsc` 与三槽验收 | 阶段四 | `managed_r1` 越权拦截、`profile=platform` 三槽消费验收与独立审计 |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

1. **环境变量或命令行参数泄漏宿主机令牌**：取消全量 `Environment.list`，`Environment.readVariable` 与 `ProcessInfo` 走宿主白名单投影，并在 `ofsn_policy_model.cpp` 按 `Environment` 白名单 key `managed_r1` 重验。
2. **`ShellOpen` 诱导任意可执行文件或协议处理程序执行**：严格限定 allowlist scheme，剥离控制字符并经 `platform.shell.open` 与 scheme 白名单 `managed_r1` 逐操作重验。
3. **无头/缺硬件失真与跨小程序凭据越权**：无桌面会话或缺 macOS 硬件在 `acceptanceRecords` 如实标 `blocked`；本批次在 `cpp/runtime/` 实现 `borrowVerifiedPrincipalIdentity` 与 `SecretStore` service/account 命名空间 `managed_r1` 隔离。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/plan0004-preserve-p001-p025: 衔接 `0001`–`0003` 不改 `P001`–`P025` 证据；`archive`（`RFC-0044` `proposed` 复用 `compression`/`bzip2`/`xz` 仅 0BSD `liblzma` 子集）与 `process_exec`（`RFC-0045` `proposed`）保持独立; bind=feature/plan0004-platform-contract-freeze
- policy/plan0004-zero-trust-and-no-abuse: 取消全量 `Environment.list` 与无白名单 `ProcessInfo.argv`，仅允许宿主白名单键/投影；正式将 `cpp/runtime/{ofsn_policy_model.cpp,ofsn_authority_internal.hpp,ofsn_context_internal.hpp}` 纳入本方案写集，在本批次实现受控 principal 身份读取与 `platform` 非文件 URI 受管资源域（`Environment` 白名单 key、`SecretStore` service/account 命名空间、`ShellOpen` scheme 白名单）`managed_r1` 逐操作重验；新错误归 `-4000..-4999` 本地段; bind=feature/plan0004-platform-contract-freeze,feature/plan0004-pal-security-impl
- policy/plan0004-web-compile-errors: 优先以精细 `public_subject`+`closedVerbs`（`get`/`set`/`remove`/`query`/`info`/`post`/`open`）+`@ofsl.public_method` 过 `VIR-023`（或由 `v2.15` Integrator 单次升序注册 `send`）；`unsupported` 过负向 `tsc`，`Clipboard`/`Notification` 经 `ofsl-runtime` + `*_wasm.cpp` 桥接；按纯净三槽完成 `ci:fast` 与三端消费验收; bind=feature/plan0004-platform-contract-freeze,feature/plan0004-auth-and-negative-tsc
- policy/plan0004-honest-platform-evidence: 缺桌面会话或 macOS 硬件如实标 `blocked`; bind=feature/plan0004-auth-and-negative-tsc
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/plan0004-platform-contract-freeze: partial: P0–P1 核 VIR-023 与硬上限，扩白名单 Environment/AppDirectory 并增白名单投影 ProcessInfo/Clipboard/Notification/SecretStore/ShellOpen; type=code; files=ofsl/dsl/modules/platform/platform.ofsl.ts,docs/platform/plan/0001-platform-v2-native-api-implementation-plan.md; tests=docs/platform/plan/0004-platform-v2-15-app-capabilities-plan.md
- feature/plan0004-pal-security-impl: partial: P2 实现 Win/Linux/macOS PAL、Env/Process 白名单投影、对接 Plan0049 SecretStore 隔离与 ShellOpen 白名单; type=code; files=docs/platform/plan/0004-platform-v2-15-app-capabilities-plan.md; tests=docs/platform/plan/0004-platform-v2-15-app-capabilities-plan.md
- feature/plan0004-auth-and-negative-tsc: partial: P3 完成 allow/deny、Env/Process 白名单拦截、ShellOpen 负向测试、负向 tsc、build:profiles 与纯净三槽消费验收; type=code; files=docs/platform/plan/0004-platform-v2-15-app-capabilities-plan.md; tests=docs/platform/plan/0004-platform-v2-15-app-capabilities-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/platform-0004-v215-verify: pass: v2.15三端全量与预发布整改通过：ci:fast 24/24、FULL_STAGES 39/39、Win 16KiB SecretStore分片+://root收口+WSL无头Linux(依用户确认无桌面即完成)+Web Chromium桥接与负向tsc全绿；macOS暂缓(非D05/legacy 5模块release); covers=policy/plan0004-preserve-p001-p025,policy/plan0004-zero-trust-and-no-abuse,policy/plan0004-web-compile-errors,policy/plan0004-honest-platform-evidence; reviewed=OFSL-engineer; datetime=2026-12-16T03:25:00+08:00
- test/platform-0004-reaudit-r3: pending: 完成 0.4.0 再审计修订：取消全量 Environment.list 与无白名单 ProcessInfo.argv（收紧为宿主白名单读取/投影）、明确 borrowVerifiedPrincipalIdentity 与 ofsn_policy_model.cpp managed_r1 扩展归 Plan0049 统一统筹验收、注明 archive(RFC-0044) 复用 compression/bzip2/xz(0BSD liblzma 子集) 与 P3.2 纯净三槽消费验收，待再审计复核; covers=policy/plan0004-preserve-p001-p025,policy/plan0004-zero-trust-and-no-abuse,policy/plan0004-web-compile-errors,policy/plan0004-honest-platform-evidence; reviewed=OFSL-engineer; datetime=2026-12-09T08:15:00+08:00
- test/platform-0004-deep-audit-r2: pending: 已按多版本执行深度审计完成 P0-6/P1-1/P1-7 优化，待定向复核; covers=policy/plan0004-preserve-p001-p025,policy/plan0004-zero-trust-and-no-abuse,policy/plan0004-web-compile-errors,policy/plan0004-honest-platform-evidence; reviewed=OFSL-engineer; datetime=2026-12-08T11:40:00+08:00
- test/platform-0004-audit-r1-remediation: pending: 已按首轮独立审计完成 P0-8（改为扩展 platform.Environment/AppDirectory 与既有权限、写集补 cpp/pal/platform/、ShellOpen 去除跨模块文件句柄）及 P1-1/P1-3/P2-3（Spec0002 对齐、VIR-023、载荷硬上限）整改，待定向复核; covers=policy/plan0004-preserve-p001-p025,policy/plan0004-zero-trust-and-no-abuse,policy/plan0004-web-compile-errors,policy/plan0004-honest-platform-evidence; reviewed=OFSL-engineer; datetime=2026-12-08T09:50:00+08:00
- test/platform-0004-draft: pending: 已完成 v2.15.0 platform APP 基础能力增量封装、权限前置与 Web 分级报错方案起草，待 P0–P3 实测验收; covers=policy/plan0004-preserve-p001-p025,policy/plan0004-zero-trust-and-no-abuse,policy/plan0004-web-compile-errors,policy/plan0004-honest-platform-evidence; reviewed=OFSL-engineer; datetime=2026-12-08T09:20:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

v2.15.0（platform/0004）Windows/Linux(无桌面依用户确认完成)/Web 三端全量验收、预发布审计整改与 dist/{web,windows-x64,linux-x64}/2.15.0/ 正式组件固定槽封印均已完成（macOS 暂缓；feature 维持 partial 待正式 acceptance run）。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持已封印的 2.15.0（f406d4099）三端固定槽供 OFSC 消费；后续 platform 扩展（ofsl_libuv 信号、OS 运行态与独立 @openfsn/ofsl-process）交接至 Plan0010 v2.19.0。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已基于干净 HEAD f406d4099 完成 dist/{web,windows-x64,linux-x64}/2.15.0/（31/28/28 包）正式组件固定槽封印并通过全量 SHA-256 核验与 check:sdk-purity（30 包通过）；Windows SecretStore 2048 B 分片覆盖 0–16384 B、ofsn_platform_policy 移除死代码 ://root、platformAppCapabilitiesSecurity.test.mjs 在 Windows 与 WSL Ubuntu-24.04 双端通过并接入 FULL_STAGES；三路预发布独立复审全部 PASS；WSL 无桌面按用户确认标完成，macOS 暂缓，不代表 D05 或旧 5 模块 check:release 签认。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.6.0 | 2026-12-15 | 完成 v2.15.0 P0–P3 实施、首轮审计 P0/P1/P2 闭环、三端实测与 WSL Sanitizer 检测，三项 feature 置 partial 并如实记录 WSL 无桌面与缺 macOS 硬件 blocked。
- 0.5.0 | 2026-12-09 | 闭环审计修订：消除 Plan0049 责任真空，将 cpp/runtime/{ofsn_policy_model.cpp,ofsn_authority_internal.hpp,ofsn_context_internal.hpp} 正式纳入本方案写集并明确 platform 非文件 URI 受管资源域（Environment/SecretStore/ShellOpen）managed_r1 逐操作重验；明确 VIR-023 精细 public_subject+closedVerbs 投影。
- 0.4.0 | 2026-12-09 | 再审计 R3 修订：取消全量 `Environment.list` 与无白名单 `ProcessInfo.argv` 暴露，`Environment` 仅允许宿主白名单键 `readVariable`（列表仅白名单投影），`ProcessInfo` 受宿主白名单投影约束；明确 `cpp/runtime/ofsn_context_internal.hpp` `borrowVerifiedPrincipalIdentity` 与 `cpp/runtime/ofsn_policy_model.cpp` `managed_r1` 扩展归 `Plan0049` 统一统筹验收；注明 `archive`（`RFC-0044` `proposed`）复用 `compression`/`bzip2`/`xz` 仅限 0BSD `liblzma` 子集；P3.2 对齐纯净三槽（`ts/`/`js/`/`types/{default,web}/`）消费验收。
- 0.3.0 | 2026-12-08 | 闭环多版本执行深度审计 P0-6/P1-1/P1-7：P0 补入 `cpp/runtime/ofsn_context_internal.hpp`（`borrowVerifiedPrincipalIdentity` + `SecretStore` fail-closed）与 `ofsn_policy_model.cpp`；明确 `Clipboard`/`Notification` 复用 `packages/ofsl-runtime` `deferred`/browser provider 桥接与 `*_wasm.cpp`；锁定新增错误码归 `-4000..-4999` 本地段；固化 `--` `--output-target`、`ci:fast` 新门禁、升号 SOP 与三端消费验收。
- 0.2.0 | 2026-12-08 | 审计整改：改为增量扩展实仓既有 `platform.Environment`/`platform.AppDirectory` 与既有权限，写集补入 `cpp/pal/platform/`（`DAG:117-120`），`ShellOpen` 删除跨模块文件句柄表述，对齐 `Spec0002` Web 分态、前置 `VIR-023` 核对并补充硬上限预算。
- 0.1.0 | 2026-12-08 | 初版：制定 `v2.15.0` `platform` APP 基础能力增量封装、权限前置与 Web 编译报错实施方案。
