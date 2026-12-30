---
id: ofsl-database-trusted-native-host
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: draft
module: database
version: "0.1.0"
datetime: "2026-11-14T03:34:22.835Z"
---

# title [SQLite受控可信Native宿主的公开映射、授权接线与独立包消费者验收合同]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

限定既有编译链上的 SQLite 薄封装如何经现有公开管理入口供可信 Native 应用消费，不把受控功能验收扩大为生产隔离或正式发布。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| parent | 唯一实施计划与批准来源 |
| overview | 本轮目标、受众及可信范围 |
| scope | 本轮允许和保留的门禁 |
| requirements | 可观察的完成条件 |
| architecture | 既有组件职责与依赖方向 |
| interfaces | 私有可信配置与公开调用合同 |
| principles | 输入、权限、时限及生命周期 |
| relations | 与既有 Runtime 规格的关系 |
| extensionPolicy | 准入和变更边界 |
| appendix | 必需验证与证据复用 |
| structuredRules | 可追踪规则 |
| featureList | 实施项与所属路径 |
| acceptanceRecords | 真实验证状态 |
| currentStatus | 当前范围与进度 |
| versionHistory | 本规格修订记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan0007 数据库统一 API 实施计划](../../_cross-module/plan/0007-database-sqlite-mysql-unified-api-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

用最小公开宿主接线关闭“包已生成但独立消费者只能得到 NOT_SUPPORTED”的缺口，复用既有 Core、SQLite 与编译交付链，不重建存储或权限体系。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

[RFC-0030](../../rfc/RFC-0030-database-sqlite-mysql-unified-api.md) 已批准受控 Native SQLite，2026-11-14 用户另明确批准最小公开 Runtime/PAL 扩展，随后要求收束为原链路上的薄封装。原 trusted-application 合同将 Native 调用者、胶水及配置纳入 TCB；这是本轮受控范围的既有前提，不是用户新作出的安全豁免。先前完整 VFS 的审阅建议不实施。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

数据库、Runtime、Compiler/Generator、包工程维护者和独立可信 Native 消费者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本规格只定义 SQLite 受控可信 Native 公开消费切片。D05/D08、面向不可信方的生产 SQLite、MySQL、其他 required 平台和正式 release 仍按原计划，不由本规格宣布完成。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

MUST 复用受限 DSL → Compiler → IR/IDL → Generator → C ABI/SDK → 同一 C++ Core → 既有 SQLite Native VFS。不得为本切片新增 VFS、全局 syscall hook、第二引擎、第二授权注册表、手写 SDK 或新管理 ABI。

可信宿主管理配置、目录及 Native 进程。沿用现有路径拒绝和 SQLITE_OPEN_NOFOLLOW；本轮不证明固定 OS 对象、TOCTOU、恶意目录 writer、sidecar 或同用户隔离。不得把路径映射包装成生产隔离证明；相关生产准入继续受 RFC-0026 约束。

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] **N01**：合法可信宿主可经现有公开入口创建 authority、策略、owner、grant 和 Context，不调用私有测试 bootstrap。
- [x] **N02**：同一候选在 Windows x64 和 Ubuntu 24.04 x64 打包、矩阵、独立安装及文件读回通过；公开消费者只依赖安装包。
- [x] **N03**：消费者建表、参数写入、关闭，另一进程重建可信宿主后重开并读回原值。
- [x] **N04**：未知字段、重复映射、无映射、错 owner/unit、撤权及关闭生命周期按合同拒绝，不产生未授权 SQL 副作用。
- [x] **N05**：保留绝对截止、完整 UNKNOWN、旧会话失效、安全排空和不重放；有效既有证据只在相关输入不变时复用。
## architecture [技术架构]
> 要求：给出结构视图：模块划分、数据流转、信任边界。可用文字描述或列表代替图示。

| owner | 职责 |
|---|---|
| DSL/Compiler/Generator | 显式 managed 路由、动作、入参预算和入场时间；机械生成，不按模块名推断 |
| Runtime authority | 保存唯一不可变映射，关联真实 owner、grant 与 Context，复用原 R1 资源及撤权 fence |
| 可信宿主配置/已有 Provider | 提供受控根与私有 Native 路径；业务请求不能提供路径或身份 |
| database Core | 同一 SQLite、SQL/绑定/会话/事务及结果语义；调用 Runtime，不让 Runtime 反向依赖数据库 Core |
| 原打包与安装链 | 交付公开头、库、SDK、目录及收据；独立进程验证公开调用和持久化 |

## interfaces [接口定义]
> 要求：定义对外接口的输入、输出、错误码与约束条件。

### trustedMappings [可信宿主映射]

现有 TrustedApplicationConfig 新增可选 `databaseMappings`；缺省为空，原 filesystem 配置保持既有行为。存在时 MUST 为最多 64 项的数组。每项仅允许 `logicalDatabaseId,resourceDomain,rootId,uri,schemaVersion`；前四项为字符串，`schemaVersion` 为规范无前导零十进制字符串且范围为 1..UINT32_MAX，不允许未知字段。`Database.open` 通过 SOCI 读取 `PRAGMA user_version`，精确匹配受信 `schemaVersion` 后才发布 Session；版本为 0 或不匹配返回 `OFSN_DATABASE_ERR_SCHEMA_MISMATCH`。G3 Web database mapping 的 OPFS 文件身份只取可信 authority `targetId`、`resourceDomain`、`rootId`、canonical `uri`；按该顺序将每项 UTF-8 字节长度以 4-byte unsigned big-endian 前缀编码后接入字节，连接元组并用现有 Runtime Botan SHA-256。文件名固定为平铺绝对 `/ofsl-db-v1-<64 lowercase hex>.sqlite3`。`schemaVersion`、catalog、`accessMode`、owner token、authority/policy epoch 不参与摘要；相同信任元组跨 authority epoch 稳定。仅此 Database OPFS 映射派生该文件名；Native 仍遵守既有 `root.nativePath` 要求与路径校验，不改通用 Browser 文件 Provider 或持久 authority。

`logicalDatabaseId` 为有效 UTF-8、非空、无控制/NUL、最多 64 字节。其余沿原 identity/URI 预算；`rootId` 和 `resourceDomain` 必须命中本 authority 的同一可信 root，`uri` 必须是该 root 内的 canonical 普通文件 URI。拒绝 URI 参数、路径越界、设备/ADS 和非法路径分量。不得新增业务请求中的 nativePath、owner、backend、DSN 或凭据；私有路径只从已有可信 roots 与受管 URI 派生。

同 authority 的逻辑 ID 或物理 URI 重复为 INVALID_ARG，整个候选原子拒绝。映射随 authority 创建一次，运行中不替换、不动态注册；更换映射须关闭旧 authority 并创建新 authority。配置与存储计入原输入、保留内存及资源预算，不另设无界表。

### publicFlow [公开调用与错误]

MUST 复用 RFC-0035 既有七个管理 ABI，以及原策略、grant、Context 和 shutdown 入口；不增加符号。Database.open 继续只接受逻辑 ID、options 与生成的 Context，Session 与 dispose 的公开签名不变。

| 情况 | 合同 |
|---|---|
| 空指针、格式/未知字段/重复映射 | 原 NULL_PTR/INVALID_ARG，不发布半活 authority 或执行数据库 I/O |
| 超预算 | RESOURCE_EXHAUSTED，原子拒绝 |
| 无映射、错 owner/domain/root/unit、撤权 | PERMISSION_DENIED，SQL 敏感副作用前拒绝 |
| 未准入平台、包目的或缺必需能力 | NOT_SUPPORTED；不降级为内存或私有测试入口 |
| 在途操作或原资源生命周期冲突 | 原 BUSY；不得静默重试延长截止 |
| 写入或提交状态不确定 | 原完整 typed UNKNOWN，旧 Session 失效并安全排空，禁止重放 |

短 buffer、输出原子性及其他状态沿现有管理 ABI，不由本规格改义。日志与 SafeInfo 不输出私有路径、秘密或可信配置。

## principles [设计原则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### authorization [授权与资源坐标]

复用 FileSelector 作为资源坐标，数据库签发只接受映射的 exact URI。按目录中真实 `unit=database` 识别六个原数据库动作；database 权限不能替代 filesystem 权限，反向亦然。不得按字符串前缀猜 unit，不增加或冒用 filesystem proofKind。每次数据库敏感操作复用同一 R1 当前性、owner、策略与撤权仲裁。

### timing [同一输入与绝对截止]

有权限数据库入口使用 managed_r1。`capture_entry_time`、`canonical_input_max_bytes` 沿 [IR 属性规范](../../architecture/spec-idl-ir/ir.md#ordinaryasyncboundary-v21-普通异步调用边界)，保留同一次 ABI 起点、每 carrier 的 UTF-8 字节预算及唯一 owned 输入。解码、排队、授权、映射和 Core 不得重新起钟或重放 I/O。不支持的 selector 组合 MUST 编译期拒绝，既有 filesystem selector 不变。

Web 保留 50 ms 业务预算；本机小幅调度延迟如实记录，页面通知另计。终态、失效、排空与不重放仍为硬条件，不能把逻辑 deadline 写成实际发布时刻。

### lifecycle [Session 与关闭]

Session 内部注册为原 R1 的精确资源类别，绑定 owner incarnation、URI 和原 authority 映射；不增加公开 companion 参数。准备、提交、撤权及 shutdown 复用原唯一状态与额度。open 失败取消本次准备并关闭本次连接，成功才发布 Session。

敏感操作的锁序 MUST 统一为原 authority fence 再进入 Session 状态；不得先持 Session busy 等待 authority，而 shutdown 又反向等待 busy。contextless dispose 只取消、排空、回滚及关闭，不隐式提交。清理失败须保留可诊断的真实 ownership，禁止先丢失资源再谎称排空成功。WASM 受控桥的装配不属于公开 Native 正例，也不得通过绕过 managed 检查制造 future 通过。

## relations [系统关系]
> 要求：说明本规格与相邻系统、运行时依赖或 Trust Loop 等协作关系。可用表格列出依赖类型与边界；禁止与 architecture 槽位重复整段技术拓扑。

Runtime 策略仍由[规格0001](../../_tooling/spec/0001-runtime-authorization-policy-contract.md)、宿主与资源安全由[规格0002](../../_tooling/spec/0002-runtime-authorization-platform-integration.md)维护；本规格独占数据库映射扩展字段及受控消费合同。原文件、生产隔离与其他模块的既有合同不因本切片变更。

## extensionPolicy [扩展机制]
> 要求：说明契约或实现的扩展路径：允许变更的位置、PR/CI 流程、禁止行为（如运行时注入、双 SSOT）。

database 仍为 staged。只在原显式 `database-native-validation`、standalone Native 候选范围接入其精确 compiled catalog，不移除其他 staged、固定槽或生产拒绝门禁。缺目录或目的不匹配仍拒绝，不能从文件存在或调用方布尔推断准入。

将来生产对象安全、真实隔离或其他宿主能力沿所属 Runtime 计划另验；本轮不提前建设。新行为走正式 DSL/Compiler/Generator 与原交付链，不产生平台分叉 Core。

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

开发期先验证原失败入口和直接合同，修复成批后集中执行必要 Native 构建、矩阵、双平台打包、公开消费者及回读，再执行适用 ci:tooling/full、独审和审计。相同输入的有效证据复用，不为调度几毫秒反复抽样，不用完整 CI 逐个发现夹具问题。

独立消费者不得包含仓库 Core/Runtime 私有头或私有 bootstrap；安装包头、库、收据身份与实际加载库一致。Windows/Ubuntu 使用同一源码候选与候选 ID，跨进程读回不能只读当前进程缓存。原件、首次失败和受保护旧产物保留。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/trusted-slice: 只验既有TCB中的受控Native薄封装，生产隔离和required平台另列; bind=feature/native-host
- policy/mapping: 复用七ABI和authority-owned不可变有界映射，业务不能自报path或owner; bind=feature/native-host
- policy/route: 原六动作按真实unit与exactURI授权，managed入口同一输入和绝对截止; bind=feature/native-host
- policy/lifecycle: Session复用原R1资源与fence，关闭无死锁、失效、排空和不重放; bind=feature/native-host
- policy/public-consumer: 同候选双x64安装包纯公开跨进程CRUD和回读，不以私有fixture代替; bind=feature/public-consumer

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/native-host: partial: R6 双 x64 原七 ABI、受管路由与 Session 已验；正式平台另按原门禁; type=code; files=cpp/runtime/**,cpp/core/database/**,scripts/generator/lib/native-runtime-catalog.mjs,scripts/sdk/**,cmake/**; tests=tests/database/**,tests/modules/database/**,tests/runtime/**
- feature/public-consumer: done: R6 同 S6 的双 x64 纯公开写入、关闭和跨进程读回通过; type=code; files=tests/database/native/public_consumer.cpp; tests=tests/database/native/public_consumer.cpp

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/x64-trusted-native-290: pass: 2.9.0(dd6a2a89e)双 x64 可信应用宿主 SQLite（原版 SOCI 4.1.4 + ofsl_sqlite 3.46.1，11 API）封版固定槽 windows-x64(15包,c8fd2098) 与 linux-x64(15包,23a7fada)（保2.8.3，0 build/0泄漏）；G5 独立离线 install:sdk + CMake OFSL::database 跨进程 write/read 及独立 SQLite 磁盘读回 INT64 9007199254740995 全通过（Linux 拒绝 9p 挂载并在 tmpfs/ext4 双通过），并修正 public_consumer.cpp 的 policy JSON 布尔编码（"0"/"1"）。; covers=policy/trusted-slice,policy/mapping,policy/route,policy/lifecycle,policy/public-consumer; tests=tests/database/native/public_consumer.cpp; reviewed=主代理及独立只读审计(PASS_WITH_NOTES); datetime=2026-11-25T07:50:00+08:00
- test/x64-trusted-native-r6: pass: 同 S6 a6e0e045 的 R6 Windows 27/27、Ubuntu 24.04 x64 24/24，无构建复验；原公开 SDK 和七 ABI 跨进程写入重开读回、越权拒绝，双端安装归档读回与本地 full 33/33 通过。; covers=policy/trusted-slice,policy/mapping,policy/route,policy/lifecycle,policy/public-consumer; tests=tests/database/native/public_consumer.cpp; reviewed=主代理及独立 Sol 审阅者; datetime=2026-11-14T07:57:09.674Z
- test/x64-trusted-native-r5: pass: S=d17bb63e、候选 sqlite-public-native-x64-r5-20261114。Windows 27/27、Ubuntu 24.04 x64 24/24。两平台公开 SDK 与七管理 ABI 真实写入、跨进程重开读回、权限拒绝、安装和文件字节读回成功；仅受控 Native。见验收报告。; covers=policy/trusted-slice,policy/mapping,policy/route,policy/lifecycle,policy/public-consumer; reviewed=主代理及独立 Sol 审阅者; datetime=2026-11-14T05:19:00Z
- test/native-public-pending: pending: 旧验证包公开create为-5证明入口缺口；本规格实施和新候选验收尚未完成，既有矩阵及私有正例不替代; covers=policy/trusted-slice,policy/mapping,policy/route,policy/lifecycle,policy/public-consumer; reviewed=待实施后独立审计; datetime=2026-11-14T03:34:22.835Z

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

2.9.0 可信应用宿主 SQLite Native（原版 SOCI 4.1.4 + `ofsl_sqlite` 3.46.1）已完成 Windows x64 与 Linux x64 固定槽封版及 G5 独立离线 CMake 跨进程消费验收；D05/RFC-0026 OS 强隔离与 MySQL 保持延期。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保留 `dist/{windows-x64,linux-x64}/2.9.0/` 固定交付槽供下游独立消费；其余平台与强隔离保持原门。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Windows x64（`c8fd2098`）与 Linux x64（`23a7fada`）均已完成 15 包固定槽封版（0 路径泄漏，保留 2.8.3）并通过 G5 独立离线 CMake 跨进程写入/读回与撤权拒绝实测（Linux `9p` 拒绝、`tmpfs`/`ext4` 通过），同时修正 `tests/database/native/public_consumer.cpp` 布尔编码。历史原件见[验收报告](../report/0001-sqlite-deadline-and-consumer-evidence.md)；D05/D08、arm64 与 MySQL 保持原门。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.1.0 | 2026-11-25 | 记录 2.9.0 双 x64 固定槽封版与 G5 离线 CMake 跨进程消费（Win/Linux ext4+tmpfs）通过，修正 public_consumer.cpp policy JSON 布尔编码。
- 0.1.0 | 2026-11-25 | 同步 2.9.0 Windows x64 / Linux x64 可信宿主 SQLite（SOCI 4.1.4）active 准入与双平台矩阵通过状态；D05/RFC-0026 与 MySQL 保持延期。
- 0.1.0 | 2026-11-14 | 明确最小可信Native公开消费切片，保留原隔离和交付门禁，不实施新增VFS方案。
