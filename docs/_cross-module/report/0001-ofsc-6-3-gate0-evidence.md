---
id: ofsl-ofsc-6-3-gate0-evidence-20260925
protocol: aiep@1.0
template: ReportV1
type: doc.report
status: active
module: _cross-module
version: "1.6"
datetime: "2026-09-25T12:29:07.867+08:00"
---

# title [OFSC 6.3 Gate 0 补证与批准记录]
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

为 Plan0004 的 G0-1 至 G0-8 汇总批准前真实证据、最终裁定值、正式回执与批准后仍未闭合的产品条件，供实施和验收追溯。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

批准前，用户确认本批已知交付消费者仅 OFSC V6.3，并授权 Gate 0 必要补证及 2.1.0/ABI 1.1.0/manifest v2/provider 包方向；随后 `OpenFSN` 于记录时间正式批准 G0-1 至 G0-8 并接受 RFC-0025/0026。本轮 Windows/NTFS 原型仍只是 OFSL temp 非交付证据，OFSC 源码和冻结矩阵保持只读。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 与 OFSC 维护者、Gate 0 签认人及后续独立验收者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

这是补证与批准记录，不修改旧候选或冻结证据。NTFS 实验不是产品 Provider 验收；OFSC 核对不修改消费者仓。Gate 0 批准已解除治理阻断，但可信身份/Provider、G0-5 攻击验证和 G0-7 required 宿主运行证据仍阻断产品 GO。

## scope [范围与边界]
> 要求：明确报告覆盖的系统、时间段、数据来源。列出不在范围内的内容。

核对基线：OFSL `main@7aa8e9063b5d643215c8babcf61b48aa0e2cafe3`（本轮受管文档更新前）、OFSC `main@c65c38ea9063b796aa97e3313c6117c93dc5cfc2`（只读）。范围为 Plan0004 G0、G0-6 Decision、A0 台账、OFSC 0038 与 6.3 场景；本机 D: NTFS、MSVC x64。未执行产品 Native/WASM 构建、pack、消费者或其他平台验收。

### authorityVersions [OFSC 源码绑定与权威版本]

- OFSC 0038 v1.7.1 draft 锁定 8 个同步文件 identity 与增量 SHA 链，并要求 Browser WASM I/O 依 host+demand；共用 Spec0001 v1.0 draft 要求 required exact-set 从 `introducedVersion` 和 `targetHostMatrix.required` 派生。
- OFSC `tests/business-native/fixtures/v6.3-package-consumer/corpus.v1.json` 有 v6.3 标记却没有 `targetHostMatrix`；`src/index.ts` 仅有 `value+3`。`ofsc.native.json` 的 `requiredTargets` 列出 web-wasm32，不证明本批两项 Browser API demand。Windows binding fixture 与 Node 异步 one-shot adapter 也不能填 Browser non-required。
- 批准对象：Plan0004 v1.4.6、RFC-0025 v1.0.5、RFC-0026 v1.0.1；当前记录版分别为 v1.4.7、v1.0.6、v1.0.2。其余依据为 A0 v1.0.4、filesystem URI Decision v1.4、RFC-0020 v1.7、root Spec0001 v1.11、Spec0003 v1.37、OFSC 0038 v1.7.1 与共用 Spec0001 v1.0。
- Plan0004 §gateZeroReceipts 已填写八行批准人、角色、UTC 时间、最终值和批准对象版本。G0-5/G0-7 的策略和 required 范围已裁定；实现、攻击验证、Browser demand 的真实消费者绑定及运行证据仍未闭合。
## methodology [方法论]
> 要求：说明调查或分析采用的方法、工具、数据来源与验证手段。确保结论可复现。

核对 Git、受管文档、错误注册表和 OFSC 源码；Windows 原型均只写 OFSL `temp/**`，用于本机反证，不作为产品 Provider 或交付验收。

### proofReceipts [实测回执与反证边界]

- 环境：D: NTFS；Windows 10.0.26200 AMD64；MSVC 19.44.35226 与 SDK 10.0.22000.0，无安装。
- 既有独占/链接数原型有两轮 fresh 结果：主进程 exit 0、状态 `REVIEW_REQUIRED`，分别观察 `links_before=1 links_after=2`、根外 alias 可见原 HANDLE 写入、barrier 0 超时。stdout SHA-256 分别为 `E70E4F274EFD07427ACA4B586E089FC039076A095418CCC74EBD902ED67C58A9`、`B5DFCDB393A253C52A3D56CF70679087D906AF8034D91BA8921854F57795155F`；两轮 child log SHA-256 均为 `66B7B20E1C2A69387B50FAD102F8CC260D4F306A131B641634178B87663EF4A2`。这不推断所有 Windows/NTFS。
- Node 22.14.0 对照显示同文件 `r`/`w` 句柄可并存，截断/写入后旧读句柄看到新字节；持有读句柄时普通 rename 返回 `EPERM`。两轮 Win32 替换对照另见 [0002 报告](0002-ofsc-6-3-gate0-replacefile-probe.md)：成功 `ReplaceFileW` 后旧 HANDLE/旧 alias 留在旧对象，不能直接满足已观察的多句柄可见性。

### stagingProbe [暂存首写前 hard-link 对照]

- `temp/g05-staging-link-probe-20260925` 正式编译 exit 0，父进程 exit 0，stderr 为空。staging 主写 HANDLE 与第二读取 HANDLE 已打开后，默认父令牌启动的独立子进程在首次写入前成功调用 `CreateHardLinkW`，链接数 `1→2`，barrier 无超时；写入并 flush 后 alias 与第二 HANDLE 顺序读回同一 18 字节，SHA-256 `B31A13708D185BD02DCE21340EA48BD6B1D5B94A007BBF468845948D08DEA696`。
- 随后 `ReplaceFileW` 单次返回 FALSE、错误 32，未重试。`results.log` SHA-256 `C1D66648546D980F7F21E13375CD158A89B8828B4C1C424F7E2D4CAB29251FBF`，child log `BAEF03DA1B181CF9FEEB20BBD02CB7F0121C82604F9F94F0B8029BADB36C4970`，源码 `928B9EB7FE1F43598EEE6076257D07C906D6AEB0D82E4EE3177906B4D00C1BE3`，EXE `84D8A3498F28FD8037B66840E99048702491201DF269B0646239CF180E28CFF4`。
- 新原型使用 READ/WRITE/DELETE 共享打开，不是独占 HANDLE 试验；SID 未字符串化核对，读回是顺序观测，replacement 未成功，也未证明并发写、根替换/reparse 或掉电持久性。
## findings [发现]
> 要求：按重要性排列报告的核心发现。每条发现应有数据或证据支撑。

| ID | 建议裁定值或当前判定 | 本轮证据与闭合条件 |
|---|---|---|
| G0-1 | 已批准：release/package `2.1.0`、C ABI `1.1.0`；另发 digest，旧候选不改。 | 批准对象 Plan0004 v1.4.6；当前记录版 v1.4.7；尚无新候选。 |
| G0-2 | 已批准：canonical URI；owner/URI/grant/generation 绑定；逐 I/O 静默重验；跨 context 重新 open。 | 批准对象 RFC-0026 v1.0.1；当前记录版 v1.0.2；实现待做。 |
| G0-3 | OFSC 只消费宿主无关 TypeScript SDK；8 个 FS identity 对应 7 个新增 C symbol，SHA 一条 identity 对应 create/update/digest_hex 3 个 symbol；旧 OpenFileRequest/ABI 保持原义。 | TS 是唯一契约定义面，C++ Core 是唯一实现面，其他 SDK 自动生成；Node target 继续 frozen。 |
| G0-4 | 已批准：SHA 每 crypto owner 64；sync file 每 filesystem owner 128；超限在副作用前返回 `-6`；全终态回收。 | 须验 64/65、128/129、并发预留和回收。 |
| G0-5 | 用户确认同 Windows SID 下其他进程默认不可信，只有同一有效 OFSL identity/capability 可受信；授权有效时 I/O 静默重验，不重复提示。当前仍 NO-GO。 | context/TS Runtime 允许调用方自建 scope，filesystem handle 未绑定 owner，且无可信 issuer、Native Broker/AppContainer 或同 SID 进程隔离；现有 hard-link 反证继续有效。 |
| G0-6 | 已批准 provider 包 2.1.0、manifest@2、唯一 public exports、Windows/Linux Native route、ABI `1.1.0` 与资产闭包。 | 批准对象 Plan0004 v1.4.6 / Decision v1.1；Decision 当前记录版 v1.2；包和新资产仍不存在。 |
| G0-7 | 已批准 Windows/Linux Native FS+SHA、Browser WASM SHA 与 Worker+OPFS 为 required；用户本地文件按 host capability。 | 真实 Browser 不能由 Node/WASM 模拟；运行证据待做。 |
| G0-8 | 已接受 RFC-0025；旧 ABI 不改；文件字节仅在 TS/消费者层按值传给独立 crypto SHA context。 | 批准对象 RFC-0025 v1.0.5；当前记录版 v1.0.6；窄 SSOT 同步和实现待做。 |

Plan0004 §gateZeroReceipts 已记录批准人 `OpenFSN`、角色、UTC 时间、最终值与权威版本；本报告仍不代替产品运行证据。
## conclusions [结论]
> 要求：基于发现得出的结论。结论必须由发现直接支撑，不做无据推断。

Gate 0 已逐项批准，RFC-0025/0026 与 G0-6 合同已接受，A1 解锁。现有 context、Provider/句柄、Broker/OS 隔离、SHA、Browser、包和消费者仍未实施或验收，因此 OFSL 交付、OFSC 6.3 GO 和正式 release 继续 NO-GO。
## recommendations [建议]
> 要求：基于结论提出的可操作建议。每条建议应指明责任方和优先级。

P0 / OFSL：同步 Runtime/PAL 与 hash/filesystem SSOT，以 RED 测试实现可信 issuer、owner/per-I/O、增量 SHA 和 Windows Provider。P0 / OFSC：提供真实调用源码摘要并复验 targetHostMatrix。P1：闭合 Browser/Linux、pack/readback、无 Junction 消费者与 A0 横向回归。
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active；Gate 0 已批准、RFC 已接受，但产品与安全验收未完成，交付仍 NO-GO。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

执行已接受合同：先同步 SSOT 与完成 Windows-first RED/GREEN，再覆盖 Browser/Linux 和消费者。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

A0 v1.0.4 与 Windows 反证保持有效。OpenFSN 已完成八项回执；产品源码、候选和冻结证据尚未因批准而自动变化，运行验收均待做。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.6 | 2026-09-25 | 记录 OpenFSN 逐项批准 Gate 0并接受 RFC-0025/0026 与 G0-6 合同；A1 解锁，交付继续 NO-GO。
- 1.5 | 2026-09-25 | 记录用户确认的同 SID 不可信、TS SDK/Browser 目标和值传递算法复用；补入可信 identity issuer、owner 绑定与 Native Broker 缺口，Gate 0/RFC-0025 继续 NO-GO。
- 1.4 | 2026-09-25 | 校正旧 A0 引用并同步本轮台账 v1.0.4；补入 staging 首写前 hard-link、别名可见与 `ReplaceFileW` 错误 32 的证据和限制，明确 G0-2 不跨 context 句柄复用候选，Gate 0 继续 NO-GO。front matter 与已有 versionHistory 条目不属于可定点替换字段，完成受管 section apply 后仅窄更新并 refresh-proof。
- 1.3 | 2026-09-25 | 关联双 fresh Windows 文件替换对照；旧 HANDLE 可见性与 staging 安全未闭合，G0-5 保持 NO-GO。
- 1.2 | 2026-09-25 | G0-4 独立提议每 owner 128 个新增同步文件句柄，明确预留和回收、旧句柄不改义；维持待签认。
- 1.1 | 2026-09-25 | 补充同文件多句柄可见性与路径替换的本机对照，收窄 G0-5 方案边界。
- 1.0 | 2026-09-25 | 记录本批授权、G0-1 至 G0-8 待签认值、双 fresh NTFS 反证、OFSC Browser 矩阵缺口及 NO-GO 边界。
