---
id: ofsl-ofsc-6-3-gate0-replacefile-probe-20260925
protocol: aiep@1.0
template: ReportV1
type: doc.report
status: proposed
module: _cross-module
version: "1.2"
datetime: "2026-09-25T09:52:51+08:00"
---

# title [OFSC 6.3 Gate 0 Windows 文件替换与暂存 Hard-Link 对照]
> 要求：用一句话概括报告核心发现或结论。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围与边界 |
| `methodology` | 方法论 |
| `findings` | 发现 |
| `conclusions` | 结论 |
| `recommendations` | 建议 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan0004：OFSC 6.3 同步文件系统与增量 SHA-256 交付计划](../plan/0004-ofsc-6-3-sync-filesystem-sha256-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

核对文件替换能否为 G0-5 提供 Windows/NTFS 授权根边界候选，并记录旧句柄与根外 hard-link 的真实可见性。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

[Gate 0 总报告](0001-ofsc-6-3-gate0-evidence.md)已用两轮 fresh 原型反证“独占 HANDLE + 单次链接数检查 + 原句柄写入”。另一次 Node 对照确认原生打开句柄之间的截断和写入可见性，并观察到普通 rename 在持有读取句柄时失败。本报告仅追加替换路径的有界实验。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL filesystem/安全 owner、Gate 0 签认人及后续 Windows Provider 验收者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本报告只保留非交付原型的本机结果；不接受 RFC-0025、不修改产品源码或冻结候选，也不以单次路径替换证明完整 Provider 的安全性、同步语义或持久性。

## scope [范围与边界]
> 要求：明确报告覆盖的系统、时间段、数据来源。列出不在范围内的内容。

2026-09-25，在 D: NTFS、Windows 10.0.26200 AMD64 上，使用现有 MSVC 19.44.35226 与 Windows SDK 10.0.22000 核对两组非交付原型：既有 `temp/g05-replacefile-probe-20260925` 验证目标路径替换及旧 HANDLE/别名可见性；新增 `temp/g05-staging-link-probe-20260925` 验证 staging HANDLE 打开后、首次写入前的独立进程 hard-link 竞态。新增原型源码 SHA-256 `928B9EB7FE1F43598EEE6076257D07C906D6AEB0D82E4EE3177906B4D00C1BE3`，EXE SHA-256 `84D8A3498F28FD8037B66840E99048702491201DF269B0646239CF180E28CFF4`。原型、日志与 fixture 均只在本项目 `temp/**`；提交后只清理已核验的本轮临时目录，报告保留摘要。

不在范围：服务身份隔离、SID 字符串逐项比对、根替换/reparse 完整矩阵、虚拟句柄实现、双向并发写排序、崩溃/掉电持久性、Linux/Browser、产品 Provider 与 OFSC 实际消费者。
## methodology [方法论]
> 要求：说明调查或分析采用的方法、工具、数据来源与验证手段。确保结论可复现。

既有替换对照先创建目标文件，以两个独立 `CreateFileW` HANDLE 打开并通过 barrier 让子进程在检查 `NumberOfLinks==1` 后创建根外 hard-link；随后写入旧对象并分别尝试 `ReplaceFileW` 与 `SetFileInformationByHandle`，检查路径、别名和旧 HANDLE 的 SHA-256。代理与主代理各有一轮 fresh 结果；错误 fixture 运行已排除。

新增 staging 对照在空 staging 文件上先打开主写 HANDLE 和第二读取 HANDLE，再由 `CreateProcessW` 启动默认继承父进程主令牌的独立子进程。子进程经两个有界 event barrier 在首次写入前执行 `CreateHardLinkW`；父进程核对链接数 `1→2` 后，经原 HANDLE 写入 18 字节并 `FlushFileBuffers`，再从 alias 与第二 HANDLE 顺序读回。最后在主/第二 staging HANDLE 和旧目标 HANDLE 仍打开时只调用一次 `ReplaceFileW(current, staging, ..., flags=0)`，失败不重试。所有 barrier 上限 5000 ms，无 sleep。

新增原型正式编译 exit 0（3 条未使用变量警告），父进程 exit 0，stderr 为空；`results.log`、`run-status.txt`、`child.log` 与文件 SHA-256 由主代理逐项复核。原型内部对 fixture 子目录调用 `GetVolumeInformationW` 返回错误 123；NTFS 结论仅来自独立只读 `DriveInfo('D:\\')` 查询，不把该失败调用当成功证据。
## findings [发现]
> 要求：按重要性排列报告的核心发现。每条发现应有数据或证据支撑。

| 检查 | 已复核结果 |
|---|---|
| hard-link 交错 | 既有两组 fresh 对照中，子进程均以退出码 0 创建根外别名，目标链接数从 1 到 2，无 barrier 超时。 |
| 原句柄写入 | 既有对照里旧 HANDLE-1 原地写入后，旧 HANDLE-2 与根外别名均为 SHA-256 `4A7921255A889A9D81451B60A3749008B29A8E1332A3CEB63CAC61D3B8B40DCC`；这一步已越过授权根边界。 |
| 既有 `ReplaceFileW` 成功对照 | flags=0，返回非零、`GetLastError=0`；两个旧 HANDLE 与别名仍指向旧对象，目标路径变为 replacement SHA-256 `1A6F58EFE9A50A4BCDC225A49CCD8C0FDF35ABF33CDA564849079B180AB45021`。该结果不满足旧句柄跟随新路径的已观察语义。 |
| 既有 `SetFileInformationByHandle` 对照 | `FileRenameInfo` 组合返回 FALSE、`ERROR_ACCESS_DENIED (5)`；目标、旧 HANDLE、别名仍为旧对象，replacement 源路径仍在；未换参数重试。 |
| staging 写入前链接 | 新原型 `temp/g05-staging-link-probe-20260925` 中，staging HANDLE 与第二读取 HANDLE 已打开时，独立默认令牌子进程仍在首次写入前创建根外 hard-link；链接数 `1→2`，barrier 未超时，子进程 exit 0。SID 未单独字符串化核对。 |
| staging 写入可见性 | 原 staging HANDLE 写入并 flush 18 字节后，根外 alias 与第二 HANDLE 顺序读回均为 SHA-256 `B31A13708D185BD02DCE21340EA48BD6B1D5B94A007BBF468845948D08DEA696`。这不证明并发写排序或掉电持久性。 |
| staging `ReplaceFileW` 失败 | 保持 staging 主/第二 HANDLE 与旧目标 HANDLE 打开时，单次调用返回 FALSE、`ERROR_SHARING_VIOLATION (32)`，未重试；目标仍为旧对象，staging/alias 仍为新对象。此运行不能算替换成功。 |

新原型编译和父进程均 exit 0；`results.log` SHA-256 为 `C1D66648546D980F7F21E13375CD158A89B8828B4C1C424F7E2D4CAB29251FBF`，`fixture-33776/child.log` 为 `BAEF03DA1B181CF9FEEB20BBD02CB7F0121C82604F9F94F0B8029BADB36C4970`，源码为 `928B9EB7FE1F43598EEE6076257D07C906D6AEB0D82E4EE3177906B4D00C1BE3`，EXE 为 `84D8A3498F28FD8037B66840E99048702491201DF269B0646239CF180E28CFF4`。

[Microsoft ReplaceFileW 文档](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-replacefilew)列出的失败分支仍未完整覆盖；[CreateHardLinkW 文档](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-createhardlinkw)不能替代本机独立进程复验。
## conclusions [结论]
> 要求：基于发现得出的结论。结论必须由发现直接支撑，不做无据推断。

两类对照共同证明当前候选思路仍不能闭合 G0-5：成功的目标路径切换会让旧 HANDLE 继续指向旧对象，不能直接满足已观察的多句柄可见性；而 staging 写入前即可能被独立进程建立根外 hard-link，随后原 staging HANDLE 的写入会经别名暴露。用户现已确定同一 Windows SID 下非同一有效 OFSL identity/capability 的进程也按不可信处理；当前原型没有可信 issuer、owner 绑定或 Broker/OS 隔离，故 `ReplaceFileW`/share mode 路线不能单独满足该边界，G0-5 保持 **NO-GO**。
## recommendations [建议]
> 要求：基于结论提出的可操作建议。每条建议应指明责任方和优先级。

P0 / OFSL Runtime/PAL 与 filesystem 安全 owner：先冻结可信 OFSL identity/capability issuer、resource owner 绑定和 Native Broker/OS 隔离，再覆盖 staging 首写前 hard-link、多句柄、grant 重验、共享冲突与失败清理；同 SID 第二进程必须作为攻击者运行。P0 / Gate 0 签认人：安全 RFC、攻击负例与 required Windows consumer 证据闭合前，G0-5 维持 NO-GO，不接受 RFC-0025。
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

proposed；仅为 Gate 0 非交付补证。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

为 G0-5 提供可复核的路径替换、旧句柄与 staging 首写前 hard-link 对照，界定下一批必要的安全和多句柄语义实验。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

既有替换对照已由代理与主代理各执行一轮 fresh；新增 staging 对照的正式编译与父进程均 exit 0，首写前 hard-link 和写入经别名可见得到复核，但 ReplaceFileW 因错误 32 失败。完整边界策略、产品实现、Native/WASM、消费者与发布验收均未完成。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.2 | 2026-09-25 | 记录同 SID 非同 OFSL identity 进程不可信的威胁模型，以及可信 issuer、owner 绑定与 Native Broker/OS 隔离前置；原型仍只作反证。
- 1.1 | 2026-09-25 | 增补 staging 首次写入前可被独立进程建立根外 hard-link、写入经别名可见及 `ReplaceFileW` 共享冲突 32 的原始摘要；区分成功替换对照与失败 staging 对照，G0-5 仍 NO-GO。front matter 版本/时间不属于 `doc update` 可定位 H2，完成受管 section apply 后仅窄更新并 refresh-proof。
- 1.0 | 2026-09-25 | 保留两轮 Windows/NTFS 替换对照、原始 hash、失败路径和 G0-5 NO-GO 边界。
