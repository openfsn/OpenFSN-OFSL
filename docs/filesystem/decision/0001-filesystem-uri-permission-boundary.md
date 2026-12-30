---
id: ofsl-filesystem-decision-0001-uri-permission-boundary
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: accepted
module: filesystem
version: "1.4"
datetime: "2026-09-25T09:52:51+08:00"
---

# title [采用受控 FileSystemUri 与 scheme capability 作为 filesystem 路径和权限边界]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

本文决定 `filesystem` 采用受控 `FileSystemUri` 作为公开路径参数，并用 scheme capability 与 grant 模型维持跨平台易用性和安全隔离。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 目的、背景、读者和边界 |
| `decision` | 受控 URI、scheme capability、grant 与动作 URI 结论 |
| `alternatives` | 方案比较 |
| `consequences` | 正面影响、风险与缓解 |
| `structuredRules` | 可执行约束 |
| `featureList` | 可追踪决策条目 |
| `acceptanceRecords` | 决策验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/filesystem/plan/0001-filesystem-overview.md](../plan/0001-filesystem-overview.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文记录 `filesystem` 模块的路径、权限和 URI scheme 边界决策，避免在后续 DSL、C API、SDK、PAL Provider 或 Commons 兼容层中重新设计一套不一致规范。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`filesystem` 是高危基础能力，既要保持跨平台易用性，也必须避免 `osfile://` 或宿主绝对路径绕过权限。用户已确认 C API 使用 URI 字符串简化签名，并接受 `osfile://` 必须严格授权、`miniapp://` 需要提前考虑但不属于文件系统。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 `filesystem` 模块维护者、Runtime / PAL 实现者、Generator / SDK 模板维护者、Commons facade 迁移负责人和安全审查者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

| 项 | 是否覆盖 | 说明 |
|---|---|---|
| `appfile://` | 是 | 表示应用安装目录、应用包资源或应用私有根 |
| `datafile://` | 是 | 表示应用数据目录、用户数据目录或持久化数据根 |
| `osfile://` | 是 | 表示宿主 OS 文件系统授权入口，必须绑定显式 grant |
| C API URI 字符串 | 是 | 降低 C ABI 参数复杂度，仍保持 `ofsn_filesystem_<action>` 命名 |
| `miniapp://` | 只定义边界 | 属于平台或宿主动作用 URI，不进入 `filesystem` API |
| 代码实现 | 否 | 本文只做决策，不批准实现或 release-ready |

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

决定采用受控 `FileSystemUri` 作为 `filesystem` 的公开路径参数，C API 以 UTF-8 URI 字符串简化签名；URI scheme 代表 capability namespace，而不是宿主真实路径。

| 决策 | 论证 | 拒绝的替代方案 |
|---|---|---|
| `FileSystemUri` 只接受文件类 scheme | 文件 API 必须定位文件资源，不能触发宿主动作用 | 在同一 parser 中混收 `miniapp://` |
| `appfile://`、`datafile://`、`osfile://` 为 canonical 文件 scheme | 这三个 scheme 覆盖应用目录、数据目录和授权 OS 文件入口 | 直接暴露 `file://` 或绝对路径 |
| `osfile://` 必须显式 grant | OS 文件系统是最高风险入口，不能默认拥有读写能力 | 允许 `osfile://C:/...` 或 `osfile:///home/...` |
| C API 使用 URI 字符串 | 多 root handle 签名复杂，URI 更适合 C API 和跨语言文档检索 | 在 C API 强制传多个 `FileRoot` resource |
| 底层仍映射到授权根 + 安全相对路径 | 安全边界必须由 Runtime / PAL 可审计执行 | 让 Core 直接接收宿主真实路径 |
| OFSL identity/capability 才是小程序信任主体 | 同一 OS 用户下其他进程仍可能绕过普通库，Windows SID/PID/进程名不能表达小程序 owner | 把宿主用户或调用方自报 ID 当授权证明 |
| 授权一次、每次 I/O 静默重验 | 支持自动保存，同时保证撤销、过期、owner/context 变化后旧句柄 fail-closed | 每次操作重复打扰用户，或只在 open 时检查一次 |
| `miniapp://` 不属于 `filesystem` | 它表示打开小程序等动作，不是文件资源定位 | 文件 API 自动转发给 host runtime |
| `rename` 与跨 scheme `move` 分离 | 跨盘 / 跨 provider move 不是天然原子操作 | 把所有 move 都伪装成原子 rename |

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 多 `FileRoot` resource + `SafePath` | 否 | 安全边界最强，资源生命周期清晰 | C API 参数复杂，跨目录 / 跨盘调用不够易用 | 保留为内部语义和 Provider 映射模型，不作为首选 C API 形态 |
| 原始 `FileSystemUri` / `file://` | 否 | 迁移最容易，接口短 | 容易暴露绝对路径、盘符、UNC、symlink 与编码绕过，权限审计困难 | 安全风险过高，不作为 OFSL canonical 模型 |
| 受控 `FileSystemUri` + scheme capability | 是 | C API 简洁，跨平台表达稳定，可同时保留授权边界和 Commons 迁移路径 | 需要严格 parser、scheme registry、grant 校验和负例测试 | 同时满足安全、通用性和易用性，适合作为正式方案 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- C API 使用单个 URI 字符串表达路径，降低调用复杂度。
- `appfile://`、`datafile://`、`osfile://` 保留跨平台语义，便于 Commons 和 APP 迁移。
- `osfile://` 不直接等价宿主绝对路径，能把授权和审计放在 Runtime / PAL 边界。
- `miniapp://` 提前纳入全局 URI 分类，避免文件 API 触发宿主动作用。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- URI parser 成为安全关键路径，编码、大小写、`.`、`..`、重复分隔符和 symlink 策略都必须一致。
- `osfile://` grant 模型比普通路径复杂，需要 Provider 维护授权状态和诊断。
- Commons 旧 URI 若语义宽松，迁移时可能出现兼容层拒绝旧输入的情况。
- 跨 scheme `move` 不是天然原子操作，调用方需要理解 copy + verify + delete 的风险。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- `filesystem` DSL 前先冻结 URI canonicalization 规则和 path negative vectors，由 Compiler / Generator / Provider 共同遵守。
- Runtime / PAL 负责 `osfile://` grant 注册、解析和过期诊断；文件 Core 只接收已授权的内部路径定位。
- Commons facade 只做旧 URI 到受控 `FileSystemUri` 的转换，无法转换或未授权时返回明确错误。
- `rename` 和 `move` 分开定义：`rename` 只承诺同 provider 可原子语义，跨 scheme `move` 明确为非原子高危操作并要求额外权限或确认字段。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/filesystem-uri-only-file-schemes: `FileSystemUri` MUST 只接受 `appfile://`、`datafile://`、`osfile://` 文件类 scheme，文件 API 收到其它 scheme 必须 fail-closed; bind=feature/filesystem-uri-model
- policy/osfile-grant-required: `osfile://` MUST 绑定显式授权 grant，禁止把宿主绝对路径、盘符或 UNC 直接作为公开 URI 权威语义; bind=feature/osfile-grant-model
- policy/scheme-capability-layer: 文件操作 MUST 同时检查 API scope、scheme scope 和 grant scope，单一 `filesystem.read` 不得代表全宿主文件系统读权限; bind=feature/permission-layering
- policy/ofsl-identity-boundary: 同一 OS 用户下非同一有效 OFSL identity/capability 的进程 MUST 按不可信处理；SID、PID、进程名、自报 ID 和调用方自建 scope context MUST NOT 作为授权证明; bind=feature/permission-layering,feature/miniapp-security-boundary
- policy/handle-grant-revalidation: 句柄 MUST 绑定 opening owner/URI/grant；授权有效时每次 I/O 静默重验且不重复提示，撤销、过期、owner/context 变化或越 scope 时 MUST fail-closed; bind=feature/permission-layering,feature/miniapp-security-boundary
- policy/miniapp-not-filesystem: `miniapp://` MUST 归属平台或宿主动作用 URI，`filesystem` API 不得解析、打开或转发该 scheme; bind=feature/uri-registry-boundary
- policy/capi-uri-signature: `filesystem` C API SHOULD 使用 UTF-8 URI 字符串作为路径参数，并保留 `ofsn_filesystem_<action>` 命名; bind=feature/capi-uri-surface
- policy/cross-scheme-move-nonatomic: 跨 scheme 或跨 provider `move` MUST 明确为非原子高危操作，不得伪装成 `rename` 的原子语义; bind=feature/cross-scheme-operations

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/filesystem-uri-model: done: 文件 URI scheme 集合已确定; type=doc; files=docs/filesystem/decision/0001-filesystem-uri-permission-boundary.md; tests=docs/filesystem/decision/0001-filesystem-uri-permission-boundary.md
- feature/osfile-grant-model: done: `osfile://` grant 必需规则已确定; type=doc; files=docs/filesystem/decision/0001-filesystem-uri-permission-boundary.md; tests=docs/filesystem/decision/0001-filesystem-uri-permission-boundary.md
- feature/permission-layering: done: API / scheme / grant 三层权限模型已确定; type=doc; files=docs/filesystem/decision/0001-filesystem-uri-permission-boundary.md; tests=docs/filesystem/decision/0001-filesystem-uri-permission-boundary.md
- feature/uri-registry-boundary: done: `miniapp://` 非文件边界已确定; type=doc; files=docs/filesystem/decision/0001-filesystem-uri-permission-boundary.md; tests=docs/filesystem/decision/0001-filesystem-uri-permission-boundary.md
- feature/capi-uri-surface: done: C API URI 字符串方向已确定; type=doc; files=docs/filesystem/decision/0001-filesystem-uri-permission-boundary.md; tests=docs/filesystem/decision/0001-filesystem-uri-permission-boundary.md
- feature/cross-scheme-operations: done: 跨 scheme move 非原子语义已确定; type=doc; files=docs/filesystem/decision/0001-filesystem-uri-permission-boundary.md; tests=docs/filesystem/decision/0001-filesystem-uri-permission-boundary.md
- feature/miniapp-security-boundary: partial: 同 SID 不可信与 OFSL identity/capability 信任模型已确定，可信 issuer、owner 绑定及 Native Broker/OS 隔离仍须独立 Runtime/PAL RFC 和产品验收; type=doc; files=docs/filesystem/decision/0001-filesystem-uri-permission-boundary.md,docs/rfc/RFC-0025-sync-filesystem-sha256-resource.md; tests=docs/_cross-module/report/0001-ofsc-6-3-gate0-evidence.md

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/decision-accepted: pass: owner 接受受控 `FileSystemUri`、`osfile://` 严格 grant、C API URI 字符串和 `miniapp://` 非文件边界；不声明代码实现完成; covers=policy/filesystem-uri-only-file-schemes,policy/osfile-grant-required,policy/miniapp-not-filesystem,policy/capi-uri-signature; reviewed=owner; datetime=2026-07-23T23:14:22+08:00
- test/miniapp-threat-model-accepted: pass: owner 确认同一 Windows SID 下其他进程默认不可信，仅同一有效 OFSL identity/capability 可受信；本记录不证明 issuer、Broker 或产品隔离已实现; covers=policy/ofsl-identity-boundary,policy/handle-grant-revalidation; reviewed=owner; datetime=2026-09-25T09:52:51+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted；本文是 owner 已接受的设计决策，但不代表 `filesystem` 代码实现或 RFC 主线化已完成。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

将 URI、OFSL identity/capability、句柄重验和 `miniapp://` 边界固化为长期规范输入；可信 issuer、Native Broker/OS 隔离与产品攻击验收由 Runtime/PAL 安全 RFC 和 Plan0004 继续闭合。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已确认：C API 使用 URI 字符串；`osfile://` 必须严格授权；`miniapp://` 不属于 filesystem；同一 OS 用户下非同一 OFSL identity/capability 的进程不可信，授权有效时 I/O 静默重验。当前公开 context 仍可由调用方自建 scope，可信 issuer/Broker/owner 绑定未实现，故产品安全和 release gate 未完成。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.4 | 2026-09-25 | 接受小程序威胁模型：同 SID 不可信、OFSL identity/capability 为信任主体、授权一次且每次 I/O 静默重验；实现仍依赖 Runtime/PAL 安全 RFC。
- 1.2 | 2026-07-29 | 同步 RFC-0012 accepted、Plan 0002/0003/0004 实现与 release gate 完成状态。
- 1.1 | 2026-07-28 | 同步 `RFC-0012` 主线化草案，明确本决策只是规范输入，不批准代码实现。
- 1.0 | 2026-07-23 | 初版：记录受控 `FileSystemUri`、scheme capability、`osfile://` grant 与 `miniapp://` 边界决策。
