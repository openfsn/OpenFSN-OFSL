---
id: ofsl-process-plan-0001-v2-19-ofsbt-system-layer-parity
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: process
version: "0.3.0"
datetime: "2026-12-19T13:35:00+08:00"
---

# title [v2.19.0 Filesystem 私有 ACL、Platform 信号与独立 Process 模块（OFSBT 系统层替换）实施方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

落实 `RFC-0045` 与 `Plan0010` P4.1/P4.2：交付 `filesystem` 私有 ACL 与进阶句柄、`platform` 信号监听与 OS 运行态、独立 `process` 受控子进程模块，完整替换 OFSBT `PrivateFileAccess`/`ProcessSupervisor`/`GracefulIpcStop` 系统层。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级总计划 |
| `overview` | 概述与边界 |
| `scope` | 模块与写集范围 |
| `implementationPlan` | 分阶段实施步骤 |
| `timeline` | 里程碑 |
| `risks` | 风险与缓解 |
| `structuredRules` | 强约束规则 |
| `featureList` | 交付功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan0010 演进总计划](../../_cross-module/plan/0010-ofsl-v2-16-to-v2-19-ofsc-ofsbt-roadmap-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

在 Windows 优先快节奏下完成 `v2.19.0` 全部代码，并在批量开发后集中测试、独立审查与三端验收。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`v2.16`/`v2.17` 已提交，`v2.18` 实现中；OFSBT 守护层仍依赖 Node `child_process`、PowerShell ACL 与 Node IPC。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者与独立审计员。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

严禁修改 `third_party/` 源码与 `dist/` 冻结槽；严禁新增 Python 脚本；单文件 `< 40,960 B`；`process` 严禁裸 `uv_spawn`。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

- `filesystem_ext`：`ofsl/dsl/modules/filesystem_ext/filesystem_ext.ofsl.ts`、`cpp/core/filesystem_ext/*`、`cpp/pal/filesystem/*`、`tests/filesystem_ext/*`。
- `platform`：`ofsl/dsl/modules/platform/platform.ofsl.ts`、`cpp/core/platform/*`、`cpp/pal/platform/*`、`tests/platform/*`。
- `process`：`ofsl/dsl/modules/process/process.ofsl.ts`、`cpp/core/process/*`、`cpp/pal/process/*`、`ofsl/registry/modules.json`、`tests/process/*`。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] **P1 `filesystem` 私有 ACL 与进阶句柄**：Win32 Protected DACL/POSIX `0600` 与 `fsetxattr` 扩展 ACL 核验、`FileStatEx`、`fsync`/`ftruncate`/`fstat`、`writeAtomic`、`LinuxRoot::statfs`。
- [x] **P2 `platform` 信号与运行态**：`SignalWatch`、OS 运行态信息与 `Power.info`。
- [x] **P3 `process` 独立模块**：受控 spawn（`CreateProcessW`+Job Object/`posix_spawn`+`killpg`+`FD_CLOEXEC`）、白名单环境、有界管道捕获、优雅停止与进程树收口、PID+启动时间探测。
- [x] **P3.1 封印前架构纠偏**：已执行 A/B1 纠偏（删 `process` 重复 `SignalWatch`/`verifyPrivatePath`，`spawn` 改异步结构化 `SpawnRequest` 并预检 Windows 32767 命令行上限），重生成 IR/IDL/C ABI 并通过相关门禁与 Web `-5`/`TS2684` 负向 `tsc` 用例。
- [x] **P4 批量测试与审查**：已完成 Windows/WASM/Linux WSL 编测（含 POSIX `0600`/`fsetxattr` 负例、`LinuxRoot::statfs`、`posix_spawn`/`killpg`/`FD_CLOEXEC`、ASan/UBSan smoke）、C3/C4/M2–M5/M7 修复与独立安全复审 PASS。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| P1 | Filesystem v2.19 | 批次 4 | 私有 ACL 与进阶句柄 |
| P2 | Platform v2.19 | 批次 4 | 信号与运行态 |
| P3 | Process | 批次 4 | 受控子进程模块 |
| P4 | 测试与审查 | 批次 4 | 全套测试与独立审查 PASS |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

1. 子进程与 ACL 是最高危面，注入或句柄泄漏会击穿宿主：白名单默认拒绝、Windows 句柄白名单与 Job Object、POSIX 进程组与 `FD_CLOEXEC`，并做独立安全审查。
2. `filesystem.ofsl.ts` 已接近 40 KB 上限：新增能力放独立契约单元，不撑大既有文件。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/v219-process-no-bare-spawn-and-allowlist: `process` 严禁裸 `uv_spawn` 与父环境继承，可执行路径、参数、环境与句柄必须白名单并默认拒绝; bind=feature/v219-process-module
- policy/v219-private-acl-fail-closed: 私有 ACL 核验必须在创建态与句柄态双重进行，任何组/其他/扩展 ACL 泄漏即拒绝; bind=feature/v219-filesystem-private-acl
- policy/v219-signal-owner-cleanup: `SignalWatch` 等资源必须具备 `ownerCleanup` 且 Web 端为 `unsupported`; bind=feature/v219-platform-signals
- policy/v219-process-no-bare-path-or-duplicate-signal: `process` 禁止接收宿主裸路径、绕过受管 URI 授权的私有路径/ACL 接口（私有 ACL 唯一归 `filesystem_ext`）及重复 `SignalWatch`（唯一归 `platform`）; bind=feature/v219-process-module
- policy/v219-process-structured-async-spawn: `process.spawn` 必须采用异步结构化 `SpawnRequest`（`args: string[]`、`env: Record<string,string>`，`@ofsl.async true`、`@ofsl.reject_unknown_fields true`、`@ofsl.canonical_input_max_bytes`）并预检 Windows 32767 命令行上限，严禁换行分隔字符串传参; bind=feature/v219-process-module
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/v219-filesystem-private-acl: partial: `filesystem` 私有 ACL 核验与进阶句柄能力; type=code; files=ofsl/dsl/modules/filesystem_ext/filesystem_ext.ofsl.ts,cpp/core/filesystem_ext/filesystem_ext_core.cpp,cpp/core/filesystem_ext/filesystem_ext_core.h; tests=tests/filesystem_ext/filesystemExtWindows.test.mjs
- feature/v219-platform-signals: partial: `platform` SignalWatch/OS 运行态/Power.info; type=code; files=ofsl/dsl/modules/platform/platform.ofsl.ts; tests=tests/platform/platformSignalsRuntimePower.test.mjs,tests/platform/native/platform_signals_runtime_test.cpp
- feature/v219-process-module: partial: 独立 `process` 受控子进程模块; type=code; files=ofsl/dsl/modules/process/process.ofsl.ts; tests=tests/process/processControlledWindows.test.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/v219-p31-and-posix-pass: pass: 完成 P1-P4 与 P3.1 A/B1 纠偏（删 process 重复 SignalWatch/verifyPrivatePath，spawn 改异步结构化 SpawnRequest）、C3/C4/M2/M3/M4/M5/M7 修复与独立安全复审 PASS，Windows 与 Linux WSL(Ubuntu-24.04：POSIX 0600/fsetxattr system.posix_acl_access 负向拒绝、LinuxRoot::statfs、posix_spawn/killpg/FD_CLOEXEC、ASan/UBSan smoke)实测通过及 Web -5/TS2684 负向通过（注：WSL 缺 setfacl CLI，macOS 暂缓）; covers=policy/v219-process-no-bare-spawn-and-allowlist,policy/v219-private-acl-fail-closed,policy/v219-signal-owner-cleanup,policy/v219-process-no-bare-path-or-duplicate-signal,policy/v219-process-structured-async-spawn; reviewed=OFSL-engineer+独立安全审查; datetime=2026-12-19T13:35:00+08:00
- test/v219-architecture-audit: fail: 独立架构审计检出 verifyPrivatePath 零信任越界与 RFC-0045 偏离（重复 SignalWatch/私有 ACL）、spawn 换行字符串违反 P13，待 P3.1 纠偏后复审; covers=policy/v219-process-no-bare-spawn-and-allowlist,policy/v219-private-acl-fail-closed,policy/v219-signal-owner-cleanup,policy/v219-process-no-bare-path-or-duplicate-signal,policy/v219-process-structured-async-spawn; reviewed=独立架构审计; datetime=2026-12-18T10:00:00+08:00
- test/v219-plan-init: pending: 方案已立项，待实施与批量测试后更新; covers=policy/v219-process-no-bare-spawn-and-allowlist,policy/v219-private-acl-fail-closed,policy/v219-signal-owner-cleanup; reviewed=OFSL-engineer; datetime=2026-12-18T06:21:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

P1-P4（含 P3.1）全部完成（v2.19.0），三端编测与独立安全复审 PASS，进入全量 CI 与固定槽封印。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

随 v2.19.0 全量 CI 与三端固定槽封印完成交付。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成 filesystem_ext/platform/process 主体、P3.1 A/B1 纠偏与 C3/C4/M2/M3/M4/M5/M7 安全修复，Windows/Linux WSL(POSIX 0600/fsetxattr 负例、statfs、posix_spawn/killpg/FD_CLOEXEC、ASan/UBSan) 与 Web -5/TS2684 负向实测通过，独立安全复审 PASS；注：WSL 缺 setfacl CLI，macOS 暂缓。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.3.0 | 2026-12-19 | 勾选 P1-P4（含 P3.1），新增 test/v219-p31-and-posix-pass 验收记录（A/B1 纠偏、C3/C4/M2-M5/M7 闭环、Windows/Linux POSIX/ASan/UBSan 与 Web -5/TS2684 通过），同步 currentStatus。
- 0.2.1 | 2026-12-18 | 清理 P1/P3.1/P4 控制字节损坏并合并 P4 为单行；将背景修正为 `v2.16`/`v2.17` 已提交与 `v2.18` 实现中；补充 P3.1 门禁、spawn/负向 `tsc` 用例及 `tests/platform/*`/`tests/filesystem_ext/*` 覆盖承接验收条件；将 3 项 feature 状态置为 `partial` 并统一空行风格。
- 0.2.0 | 2026-12-18 | 对齐 `RFC-0045` 1.1.0 与独立架构审计：修正 `filesystem_ext` 实际单元路径与真实 `tests=` 路径，增补 P3.1 纠偏步骤（删 `process` 重复 `SignalWatch`/`verifyPrivatePath`、`spawn` 改 B1 结构化异步）及 `acceptanceRecords` 审计记录。
- 0.1.0 | 2026-12-18 | 初版：创建 `v2.19.0` Filesystem 私有 ACL、Platform 信号与 Process 模块实施方案。
