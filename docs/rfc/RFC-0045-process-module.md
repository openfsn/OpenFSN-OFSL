---
id: ofsl-rfc-0045-process-module
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: process
version: "1.1.1"
datetime: "2026-12-18T10:25:00+08:00"
rfc: "0045"
title: process-module
created: "2026-12-18"
owners: OpenFSN
approvers: OFSL-maintainer
triggers: runtime_pal_public_surface
related_prs: none
supersedes: none
superseded_by: none
---

# title [v2.19.0 独立 process 模块（受控子进程）与 filesystem 私有 ACL / platform 信号演进决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

批准新增独立 `@openfsn/ofsl-process`（错误段 `26000`，`web=unsupported`），以 P14 权限前置、严格白名单环境与句柄继承、进程树收口替代裸 `uv_spawn`，并同批交付 `filesystem` 私有 ACL 核验与 `platform` 信号监听，替换 OFSBT 系统层。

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

落实 `Plan0010` `v2.19.0` P4.1/P4.2，使 OFSBT 守护进程的子进程编排、私有文件 ACL 校验与优雅停机信号全部由 OFSL 原生标准库提供。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSBT `ProcessSupervisor` 以 Node `child_process` 拉起 10 个常驻服务并用 `taskkill /T` 收口；`PrivateFileAccess` 通过 PowerShell 读取 DACL；`GracefulIpcStop` 依赖 Node IPC。`platform` 已有 Environment/ProcessInfo 白名单但无信号与进程控制，`filesystem` 无私有 ACL 校验。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、Process/Filesystem/Platform 开发者、OFSBT 迁移团队与独立审查员。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 `process` 新模块、`filesystem` 私有 ACL 与进阶句柄、`platform` 信号。不提供通用 shell、不继承父进程环境、不暴露裸 `uv_spawn`、不修改 `third_party/`。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

1. `process`（新独立单元，add-only）：权限 `process.spawn`、`process.signal`、`process.inspect` 默认拒绝且逐操作复验；可执行文件仅按绝对路径白名单，参数以数组传递并拒绝控制字符，环境变量仅接受显式白名单键值（不继承任何父进程变量）；Windows 以 `CreateProcessW` + `PROC_THREAD_ATTRIBUTE_HANDLE_LIST` 严格句柄白名单 + 每子进程 Job Object（`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`）收口进程树，POSIX 以 `posix_spawn` + 新进程组（`setpgid`）+ `FD_CLOEXEC`；标准输出/错误为有界管道捕获；优雅停止先发 `SIGTERM`/Ctrl-Break，超时再强杀进程树；进程身份由 PID+启动时间双因子防 PID 复用。
2. `filesystem`（add-only）：Win32 创建态原子 Protected DACL 与句柄 `GetSecurityInfo` 核验，POSIX `0600`/`fchmod` 与扩展 ACL（`system.posix_acl_access`）核验，拒绝组/其他/扩展 ACL 泄漏；补齐 `FileStatEx`、句柄 `fsync`/`ftruncate`/`fstat`/独占创建、`writeAtomic`、`mkstemp`、`cpRecursive`、文件锁与 `statfs`。
3. `platform`（add-only）：基于 `ofsl_libuv` 增补 `SignalWatch`（`SIGINT`/`SIGTERM`/`SIGHUP`/`SIGBREAK`，`ownerCleanup`）、OS 运行态信息与 `Power.info`，Web 端 `unsupported` 并保留 WASM `-5` 兜底。（实现方式已由第 4 点修订）
4. 1.1.0 修订补充：`spawn` 契约明确为异步结构化 `SpawnRequest`（`executable`、`args: string[]`、`env: Record<string,string>`、`workingDirectory: string|null`、`outputLimitBytes`），须标注 `@ofsl.reject_unknown_fields true`、`@ofsl.async true` 与 `@ofsl.canonical_input_max_bytes` 以满足 `VIR-023`，严禁换行分隔字符串传参，并在 Windows 预检 32767 字符命令行上限；重申 `process` 不得包含 `SignalWatch` 与私有路径/ACL 核验，私有 ACL 唯一归属 `filesystem_ext`（受管 URI + 句柄态 + `managed_r1` 授权），`SignalWatch` 唯一归属 `platform`，禁止任何接收宿主裸路径、绕过受管 URI 授权的接口；`platform` `SignalWatch` 本版实际采用 `sigaction`/`SetConsoleCtrlHandler` + ≤10ms 分片轮询而非 `ofsl_libuv`，本版接受该实现，事件驱动化留待 `v2.20`「统一异步模型」RFC。
## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 平台原生 spawn + Job Object/进程组 + 严格白名单 | 是 | 零继承泄漏、可证明的进程树收口 | 需分平台实现 | 满足小程序零信任与 OFSBT 守护语义 |
| 直接暴露 `uv_spawn` | 否 | 代码少 | 默认继承句柄与环境，无进程树控制 | 违反 P14 与零信任边界 |
| 复用 Node `child_process` | 否 | 开发快 | 绑定 Node 运行时，无法三端对齐 | 与 OFSL 标准库定位冲突 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

OFSBT 守护进程可全量使用 OFSL 原生子进程、ACL 与信号能力，进程树停机行为可测试、可复现。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

子进程能力是最高危面：命令/环境注入、句柄泄漏、僵尸与孤儿进程、PID 复用误杀都会直接影响宿主。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

权限默认拒绝并逐操作复验；可执行路径、参数与环境全部白名单化并有注入负例测试；Windows 句柄白名单与 Job Object、POSIX 进程组与 `FD_CLOEXEC` 由 Native 测试与独立安全审查覆盖；信号目标必须由 PID+启动时间双因子确认。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc0045-process-allowlist-and-no-inherit: `process` 严禁裸 `uv_spawn`、严禁继承父进程环境与未登记句柄，可执行路径/参数/环境必须白名单校验且默认拒绝; bind=feature/rfc0045-v219-intake
- policy/rfc0045-private-acl-and-signal-boundary: 私有 ACL 必须在创建态与句柄态双重核验，信号与进程控制仅作用于 PID+启动时间已确认的目标; bind=feature/rfc0045-v219-intake
- policy/rfc0045-structured-spawn-and-zero-trust-split: `process` 的 `spawn` 必须采用异步结构化 `SpawnRequest`（`@ofsl.async true`、`@ofsl.reject_unknown_fields true`、`@ofsl.canonical_input_max_bytes`）并预检 Windows 32767 命令行上限，严禁换行分隔传参；`process` 不得包含 `SignalWatch` 或接收宿主裸路径/绕过受管 URI 的私有 ACL 接口，私有 ACL 唯一归 `filesystem_ext`（受管 URI + 句柄态 + `managed_r1` 授权），`SignalWatch` 唯一归 `platform`; bind=feature/rfc0045-v219-intake
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

已批准（accepted），按 `Plan0010` 维护者授权转入实施。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

完成 `process` 新模块、`filesystem` 私有 ACL 与 `platform` 信号的 `v2.19.0` 实施与验收。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

RFC-0045 已建立并批准，进入 `docs/process/plan/0001-v2-19-ofsbt-system-layer-parity-plan.md` 实施。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1.1 | 2026-12-18 | 修订审校：将 `test/rfc0045-v110-amendment` 置为 pending（修订已记录，实现待纠偏后验收；修订文本待维护者确认），修正 `appendix/ossPins` 为本版 `process`/`platform` 均未使用 `libuv`，并在决策 3 补充「实现方式已由第 4 点修订」及统一空行风格。
- 1.1.0 | 2026-12-18 | 修订（v2.19 封印前架构对齐）：(1) 明确 spawn 契约为异步结构化 `SpawnRequest`（`executable`、`args: string[]`、`env: Record<string,string>`、`workingDirectory: string|null`、`outputLimitBytes`），标注 `@ofsl.reject_unknown_fields true`、`@ofsl.async true` 与 `@ofsl.canonical_input_max_bytes`（满足 `VIR-023`），禁止换行分隔字符串传参，Windows 预检 32767 命令行上限；(2) 重申 `process` 不得包含 `SignalWatch` 与私有路径/ACL 核验，私有 ACL 唯一归 `filesystem_ext`（受管 URI + 句柄态 + `managed_r1` 授权），`SignalWatch` 唯一归 `platform`，禁止任何接收宿主裸路径、绕过受管 URI 授权的接口（零信任边界）；(3) 记录实现说明：`platform` `SignalWatch` 实际采用 `sigaction`/`SetConsoleCtrlHandler` + ≤10ms 分片轮询而非 `ofsl_libuv`，本版接受，事件驱动化留待 `v2.20`「统一异步模型」RFC。
- 1.0.0 | 2026-12-18 | 按 Plan0010 P4.1/P4.2 批准 `v2.19.0` 独立 process 模块与系统层替换决策。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc0045-v219-intake: partial: 准入 `v2.19.0` process 新模块、filesystem 私有 ACL 与 platform 信号; type=doc; files=docs/rfc/RFC-0045-process-module.md; tests=docs/rfc/RFC-0045-process-module.md

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0045-v110-amendment: pending: 修订已记录，实现待纠偏后验收；修订文本待维护者确认; covers=policy/rfc0045-structured-spawn-and-zero-trust-split; reviewed=用户决定 2026-12-18（文本待维护者确认）; datetime=2026-12-18T10:25:00+08:00
- test/rfc0045-accepted: pass: 已按 Plan0010 拍板选型核验红线 14/16 与零信任约束，准入实施; covers=policy/rfc0045-process-allowlist-and-no-inherit,policy/rfc0045-private-acl-and-signal-boundary; reviewed=OFSL-maintainer; datetime=2026-12-18T06:20:00+08:00

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

[Win32 PROC_THREAD_ATTRIBUTE_HANDLE_LIST](https://learn.microsoft.com/windows/win32/api/processthreadsapi/nf-processthreadsapi-updateprocthreadattribute)；[Job Objects](https://learn.microsoft.com/windows/win32/procthread/job-objects)；[posix_spawn](https://pubs.opengroup.org/onlinepubs/9699919799/functions/posix_spawn.html)。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

[Plan0010 总计划](../_cross-module/plan/0010-ofsl-v2-16-to-v2-19-ofsc-ofsbt-roadmap-plan.md)。

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### ossPins [锁定版本]

本版 `process`/`platform` 均未使用 `libuv`（不用其 `uv_spawn` 与信号循环）；不新增第三方库。1.1.0 实现说明：`platform` `SignalWatch` 本版实际采用 `sigaction`/`SetConsoleCtrlHandler` + ≤10ms 分片轮询而非 `ofsl_libuv`，本版接受，事件驱动化留待 `v2.20` 统一异步模型 RFC。
