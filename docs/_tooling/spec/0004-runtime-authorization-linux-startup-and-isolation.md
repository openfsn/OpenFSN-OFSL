---
id: ofsl-runtime-authorization-linux-startup-and-isolation
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: draft
module: _tooling
version: "0.1.0"
datetime: "2026-11-22T00:33:55+08:00"
---

# title [OFSL Linux D05可信启动、用户隔离、消息认证与SQLite受保护root协议规格]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

定义Linux Native protected guest profile的可信启动、host/guest隔离、逐消息认证、重放/帧边界、预置SQLite root及UNKNOWN关闭协议；这是待实测合同，不表示D05/G4已通过。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| parent | P07 Linux父级协议 |
| overview | 目的、事实基线与范围 |
| scope | 进程角色及安全边界 |
| requirements | 启动、隔离、通道、数据库与关闭要求 |
| architecture | 启动顺序、权限和FD所有权 |
| interfaces | 私有消息帧、重放与SQLite生命周期 |
| principles | fail-closed与证据约束 |
| relations | Plan、P07与验收规格 |
| extensionPolicy | 允许变更及禁止事项 |
| appendix | 威胁模型、现状与依据 |
| structuredRules | 可检查约束 |
| featureList | 待实现功能 |
| acceptanceRecords | 未运行的验收记录 |
| currentStatus | 草案状态及未验证范围 |
| versionHistory | 本规格变更记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[P07 Linux平台接入规格0002](0002-runtime-authorization-platform-integration.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

为Plan0049 D05冻结Linux Native保护宿主的真实bootstrap、OS隔离、私有FD、逐消息认证与SQLite root合同，供实现和T16/T17/T22/T23使用。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

RFC-0031选择A路线：唯一OFSL Runtime authority嵌入受保护host，不选择独立全局服务。经审查的设计记录生产启动证明尚不存在，`ofsn_host_authority_bind_v1`仍为`NOT_SUPPORTED`，Native SQLite入口也仍为`NOT_SUPPORTED`。本文只冻结待实施协议，不表示实现、D05、G4或G2已通过。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

Linux Native Runtime、PAL/Provider、Database/SOCI、公开SDK及平台安全验收维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

仅适用于Linux Native protected guest session。P07其余Linux范围、RFC-0035 trusted-application有限准入、Plan0049其他G门及六平台required保持原状；D08非Linux范围不因本文变化。本文不批准新ABI、launcher、daemon、service、Broker、Runtime、Provider、VFS或系统账户/权限变更。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

| 角色 | 所有权与允许持有 | 禁止与信任边界 |
|---|---|---|
| A：发起用户 | 既有可信集成提供的经过验证主体事实 | 不得直接激活受保护entry或取得特权、authority、root/DB FD；自报UID/claims/argv/env不是授权 |
| P：OFSL entry启动阶段 | 管理员认证的现有OS上下文；仅短暂创建H/G并切换身份 | 不以PID、`/proc`、image hash或业务报文授权；不得作为长期特权第三进程 |
| H：host | 每session唯一Runtime authority、既有Provider/SOCI、root/ancestor/DB/lock FD、child pidfd及channel端点 | 不承载其他应用；不导出FD；不新增第二authority |
| G：guest | 固定不可写trusted bootstrap/image、获准stdio及自己的channel端点 | 不得持有H侧root/DB/sidecar/lock/pidfd/config FD、H UID/capability或其他Runtime引用 |

同G UID sibling必须纳入测试，覆盖bootstrap窗口至关闭。部署管理员/root、host UID及恶意同进程TCB不在承诺抵御范围；不能假设`/proc`元数据不可见。

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- **R01 管理员启动**：只允许部署管理员认证的现有OS上下文直接启动固定OFSL entry；entry、配置、动态库及不可写祖先受保护，A不能写入或直接激活该权限。部署owner须在G0-P冻结可审计的实际上下文与权限落点；无法提供即拒绝，Bind维持`-5`，不得新建launcher/service。
- **R02 身份降权**：H/G专用不可登录UID/GID，彼此及A互异；real/effective/saved/fs UID/GID收敛，无补充组。业务阶段effective/permitted/inheritable/ambient四组为空，`PR_SET_NO_NEW_PRIVS`成功。bounding set由现有部署上下文预先收敛且不超出`CAP_SETUID`/`CAP_SETGID`；不新增`CAP_SETPCAP`或尝试清空bounding set。核验失败不建authority。
- **R03 固定exec与OS隔离**：P建`AF_UNIX, SOCK_SEQPACKET|SOCK_CLOEXEC` socketpair后fork；H先记录direct child并持有pidfd才开gate。G只exec固定、guest不可写bootstrap。初始user namespace维持Yama `ptrace_scope=2`；G在业务代码前设`PR_SET_DUMPABLE=0`并装不可移除、fork/clone继承的seccomp，拒绝后续exec、恢复dumpable及创建/进入user namespace。须覆盖全线程并按目标ABI验证；clone3/兼容ABI或TSYNC无法受控即拒绝，不降级。
- **R04 私有FD与ready**：P/H/G无长期root/capability。exec前仅暂清G端唯一endpoint的`FD_CLOEXEC`；可信bootstrap继承后首指令恢复，余FD按既有allowlist。G仅持该endpoint及获准stdio，不继承H的root/DB/sidecar/lock/pidfd/config FD。G完成R03防护并恢复其endpoint的`FD_CLOEXEC`后才允许发送READY；在此之前不发READY、不处理敏感业务。H收READY且内核凭据匹配后建/激活authority或处理帧。`SO_PEERCRED`不证明fork/exec后发送者身份。
- **R05 逐消息认证**：每次`recvmsg`须恰有一份内核`SCM_CREDENTIALS`，PID等于launch record中的direct G child，UID/GID等于G real身份。缺失/重复/错误凭据、`SCM_RIGHTS`、未知ancillary、`MSG_TRUNC`或`MSG_CTRUNC`均须在Provider/SOCI/文件副作用前拒绝并关闭channel。
- **R06 重放与长度**：每session随机epoch、sequence严格递增、operation id唯一；有限分片同凭据/epoch/sequence且连续有序。整条消息验证完整前不得执行。重复/跳号/错序、超限、EOF、缺片或超时拒绝。mutation不自动重放；重复operation id只返当前session缓存结果或`UNKNOWN`，重启后不恢复去重。
- **R07 预置SQLite与既有VFS**：OS先保护专用物理root、全部祖先及挂载身份，再由现有SOCI打开可信预置主库；公开open不得create/truncate，原版SOCI `nocreate`须真实生效。G0-P须查实并冻结现有Native VFS的实际接线，本文不认定其已启用或取得新批准；复用现有SOCI 4.1.4和仓内SQLite，不得自研/替换VFS或另建Provider。不能证明则Native SQLite仍NOT_SUPPORTED、生产Bind仍`-5`。
- **R08 sidecar与终态**：主库及实际存在的`-journal`/`-wal`/`-shm`检查regular-file、owner/mode/mount identity及`st_nlink==1`；目录不按link count准入，缺失sidecar由G0-P核实并冻结的既有VFS在保护root内管理。断连先拒新请求、撤销grant/generation、排空已赢commit；未知终态报`UNKNOWN`，不重放/补偿/回滚。SOCI事务/connection与WAL/journal/checkpoint/close完成后才释放lock/root/channel/pidfd，纯cleanup不发业务I/O。

## architecture [技术架构]
> 要求：给出结构视图：模块划分、数据流转、信任边界。可用文字描述或列表代替图示。

主链路：管理员认证现有上下文直接启动固定entry → 读取保护配置/root/image → socketpair+fork → H/G分设身份、清组/能力并设NNP → H取得pidfd → G exec bootstrap并完成dumpable/seccomp → G发送ready → H逐消息认证后建立唯一Runtime authority。任何失败均不得发布authority。

H持唯一root/ancestor dirfd、数据库连接/锁、Provider/Runtime状态、child pidfd及channel。G不得得到这些句柄；P不保留长期特权。复用现有Runtime/PAL/Provider/Core与SOCI/SQLite链，不增加Broker、第二Runtime或独立launcher/service。

必须真实支持P07所需`openat2`约束、`CLOCK_BOOTTIME`/`clock_gettime`、pidfd、AF_UNIX `SO_PASSCRED`、seccomp同步及文件系统身份检查。Yama、挂载/root或OS FD隔离任一不符时拒绝，不由生产Provider mount或创建测试环境。

2026-12-02隔离D05 OFSTD候选已在固定受保护Host路径包含并运行H私有activation；候选静态链接同一 `ofsl_database_native_objects` OBJECT及唯一 `ofsl_runtime_common_objects` Runtime闭包，含生成C ABI和静态SOCI/SQLite依赖，H无 `libofsl_database.so` 动态依赖，G无数据库依赖，公有数据库DSO未新增私有activation导出（本地历史候选静态读回 `temp/d05-ofstd-candidate-20261202/static-readback-isolated-20261202.md`）。该结论只描述隔离候选，不表示G0-P/G4或正式矩阵通过，生产authority仍未开放，公开及managed Bind仍返回 `-5`。不得新建自定义OBJECT target、静态第二Runtime或让H装载数据库DSO；proof仍只由受保护H路径构造和调用，executeBatch保持关闭，也不新增ABI、SDK、DSL、Provider、VFS、Broker、Runtime或Registry。
## interfaces [接口定义]
> 要求：定义对外接口的输入、输出、错误码与约束条件。

### channelAndReplay [通道、帧与重放]

使用匿名`SOCK_SEQPACKET`并启用`SO_PASSCRED`。固定头至少含version/type、epoch、sequence、operation id、fragment index/count、logical total bytes和payload bytes。每帧、逻辑总长、分片数、累计缓存及超时均有硬上限；所有片逐一认证且同epoch/sequence，整条消息完整、有序、长度一致后才执行业务。

本地首批仅覆盖现有业务11项，不启用`executeBatch`。线上帧上限为16,384B（含64B头，载荷至多16,320B）；头部按大端定宽排列：`magic[4]/version u16/type u16/opCode u32/epoch[16]/sequence u64/operationId u64/fragmentIndex u16/fragmentCount u16/logicalTotal u32/payloadLen u16/flags u16/reserved[8]`，头部`reserved`恒为零。每个逻辑体以32B应用信封起始，字段顺序为`resourceId u64/status i32/part1Len u32/part2Len u32/flags u32/reserved u64`；随后原样拼接两段字节并精确校验总长度，不传C指针。两段请求原始体合计上限1,048,576B、响应原始体上限16,777,216B；加32B信封后`logicalTotal`上限分别1,048,608B/16,777,248B，对应最多65/1029帧。此聚合线帧限额不得改变现有SQL、bind、row、value或result合法限额；当前11项合同连同真实Generator最大编码扩张若超限即保持`blocked`，不改公共合同、不fallback。H仅为当前授权会话维护有界且不跨会话复用的opaque `resourceId`映射及重放结果；每端最多1个在途请求和1个响应，用户态为两者合计及各一帧RX/TX预留上限17,858,624B，另计固定元数据、既有capabilities内存和核实过的内核socket缓冲；高水位拒绝新请求，不作无界缓存，无结果时重放mutation返回`UNKNOWN`。READY握手及每个逻辑传输各设绝对30,000ms期限，分片不续期，业务截止和错误沿既有合同。候选环境中`SO_SNDBUF`请求65,536B、内核读回131,072B仅为本地观测，不升格为跨平台合同。

### sqliteLifecycle [SQLite生命周期]

root和祖先由OS权限/所有权/挂载保护；核验目录身份、mount id、`fstatfs`、`stat`、ext4/tmpfs及`openat2`约束，目录不要求`st_nlink==1`。仅主库及实际存在sidecar须满足regular-file及单硬链合同；缺失sidecar由G0-P核实并冻结的既有VFS在该root按SQLite原生命周期创建/管理。主库预置且不得create/truncate。SOCI/VFS的open、事务、WAL/journal/checkpoint/close须证明只访问该root；不得用`/proc/self/fd`、`fchdir`或打开后检查替代对象边界。

11项opcode及两段/资源映射见附录 `databasePrivateOpcodes`。异步entry `OK`仅表示接受；poll调用 `OK`后看 `out_state` 的 `Pending/Ready/Failed`，Pending不take；仅Ready/Failed对同handle typed take，业务状态取operation `->status`；`BUFFER_TOO_SMALL`只同handle重取，禁止重发start，create在take成功后才发布ID。同步dispose返回原status，BUSY保留映射。find absent的C ABI结果是 `out_present=0,length=0`，仅Host adapter映射JSON `null`。
## principles [设计原则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

- 管理员启动授权、image完整性、OS隔离、逐消息身份和OFSL grant是不同证明，不能相互代替。
- 唯一执行链沿RFC-0031 A路线复用；不建立第二Core、Runtime、Broker、权限表、Provider或VFS。
- 缺可信上下文、内核能力、Yama/seccomp、FD保护或SQLite合同即fail closed。
- 同G UID攻击覆盖启动窗口到关闭；`/proc`可见性与FD是否可复制分别实测。
- WSL、fixture、静态检查和公开consumer不代签目标Linux D05/G4或正式矩阵。

- `resourceId`是Host私有、有界、session内不复用的opaque u64；0表示无资源。Host map严格区分Session与Repository，并绑定owner/session及对应C opaque handle。错session/kind/失效ID须在C ABI start前拒绝；线帧不含C指针、FD、路径、authority/grant token或SQLite句柄。
- 授权沿现有DSL scope：1=`database.open`；2=`database.open`加既有entity authorization；3–5=`database.transaction`；7=`database.query`；8–10=`database.execute`；6/11仅owner检查（`requires=[]`）。不得新增权限类或在SDK/Core事后补权。单次start后仅轮询同operation；`BUFFER_TOO_SMALL`同handle取回，不重发mutation。Core update已在 `database_repository_core.cpp:213` 检查 `entityIdWireSize + patchWireSize <= 1,048,576`，超限用既有 `OFSN_ERR_RESOURCE_EXHAUSTED`；Generator单参数上限不单独构成批次blocker，仍须候选核11项实际wireSize与输出长度，不缩公开限额。
- UNKNOWN保留两种既有语义：Core真实mutation可返回原status `OFSN_OK`及原receipt `outcome=2,commitState=3`；缺少可复用operation缓存或交付不确定时才用既有 `OFSN_DATABASE_ERR_OUTCOME_UNKNOWN (-19004)`，断线无帧可送时仅本地记状态。禁止重放、补偿、持久去重或跨session恢复。
- 关闭顺序为停新请求并撤grant/context→排空同handle operations与Runtime tickets（已赢commit等终态）→先dispose owner所持Repository子句柄（Repository是Session child且未单独注册Runtime owner resource）→Session仍有有效事务时dispose须返回BUSY，空闲时再dispose→`ofsn_resource_owner_shutdown_v1`及Session cleanup callback→最后释放maps/root lock/channel/pidfd。任一BUSY/close失败保留mapping与锁并fail closed；撤销后不发新业务rollback。SOCI transaction析构rollback属于吞异常的RAII cleanup，不证明业务rollback成功。
## relations [系统关系]
> 要求：说明本规格与相邻系统、运行时依赖或 Trust Loop 等协作关系。可用表格列出依赖类型与边界；禁止与 architecture 槽位重复整段技术拓扑。

| 文档 | 关系及边界 |
|---|---|
| [Plan0049](../plan/0049-runtime-authorization-system-development-plan.md) | D05/G0-P和G4；真实T16/T17/T22/T23；本文不代表完成 |
| [P07平台规格0002](0002-runtime-authorization-platform-integration.md#linux) | 本规格是Linux D05具体协议，P07其他Linux范围不缩减 |
| [验收规格0003](0003-runtime-authorization-acceptance-execution.md) | 通用测试及矩阵；D05具体验收映射留在其relations |
| [策略规格0001](0001-runtime-authorization-policy-contract.md)、[RFC-0031](../../rfc/RFC-0031-runtime-owner-capability-io-commit.md) | 复用唯一authority、grant/fence与commit/close语义 |
| [Runtime-PAL](../../architecture/SPEC-Runtime-PAL.md)、[数据库trusted-host](../../database/spec/0001-database-trusted-native-host.md)、[SOCI规格](../../database/spec/0002-database-soci-orm-api.md) | Bind fail closed；实施前查实并冻结现有Native VFS接线，复用现有库链和DB合同，不批准新VFS |

## extensionPolicy [扩展机制]
> 要求：说明契约或实现的扩展路径：允许变更的位置、PR/CI 流程、禁止行为（如运行时注入、双 SSOT）。

本地首批Linux x64候选固定为同VM Ubuntu 24.04.5/x86_64、6.8.0-147-generic、ext4、初始user namespace、Yama `ptrace_scope=2`；H/G锁定UID/GID值为61010/61011，仅用于此候选，不形成通用UID/GID。候选由可信管理员经现有systemd transient `Type=exec`、`User=H`启动；H启动上下文`CapInh/Prm/Eff/Bnd/Amb`均仅`0xc0`且`NNP=1`。该环境已实测匿名`SOCK_SEQPACKET`、`SO_PASSCRED`/`SCM_CREDENTIALS`、16,384B完整帧且无`MSG_TRUNC`/`MSG_CTRUNC`及`pidfd_open`；这些仅界定本地G0-P候选依据，不表示产品通过或可外推到其他系统。仓内`sqlite3.c`静态显示Linux默认VFS为`unix`；首次真实构建/运行须在同一SQLite实例核验实际VFS接线及生命周期，不以VFS替代/补丁。R02/R04要求和T23既定先后保持不变；真实管理员启动、guest exec-window内seccomp、authority/SOCI及16MiB整体响应传输仍待正式候选验证，生产Bind关闭。ABI、grant语义、DB公开限额或Runtime公共面变化仍走原RFC/Plan门禁。

禁止信任自报/PID/image hash、弱化不支持路径、缩小合法限额、扩大trusted-application范围、把DB root注册为guest文件root或以fixture/static evidence启用生产Bind。

本地候选预置已完成但仅是G0-P前置：专用根 `/opt/ofsl-d05-sqlite-g0p/data/acceptance.sqlite`；`/`、`/opt`及前缀为root:root 0755，目标挂载为ext4 `/dev/vda1`、mount ID 29、st_dev 64769；`data`为H UID/GID 61010的0700目录，主库为H-owned 0600 regular file、nlink=1。管理员在产品启动前以同版上游SQLite 3.46.1 CLI预置；SQL仅复用 `matrix_support.hpp` 的 `user_version=1` 与7张STRICT空表，不复用Fixture或测试authority；CLI为root-owned 0700，仅管理员工具、不入OFSL产物，H umask为0077。只读回读为journal_mode=delete且无journal/wal/shm；这不证明实际VFS的sidecar创建/清理。MariaDB保持OFF，系统SQLite 3.45.1不代替仓内SQLite 3.46.1。
源码 `cpp/core/database/database_sqlite_native.cpp` 配置SOCI `nocreate=true`并从同一SOCI session backend借用 `conn_`；Linux分支未传VFS名，仓内 `sqlite3.c` 默认 `unix`仅为静态读回，本轮未直接读取/打印运行时 `pVfs`。四项诊断中的DELETE/WAL rollback观察到副件创建和close回收，但缺库早拒不是SOCI nocreate直测；G0-P仍需验证实际VFS接线、预置主库/no-create、root/祖先/mount及sidecar合同和正式T22 commit-winner/提交路径。本诊断阶段测试仍限11项正常业务/关闭/事务与防御拒绝，不做漏洞利用、fuzz/压力/故障注入。
## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

本批仅将经审查D05设计转为draft；未修改产品代码、测试/构建或运行Linux攻击。目标Linux、OS账户/权限、部署配置和外部测试均未由本文配置。root/部署管理员、host UID及恶意同进程TCB属威胁模型边界外；同G UID sibling为必测主体。

WSL、ext4/tmpfs及Provider探测不外推到生产Linux、其他CPU、sleep或同UID强隔离。当前Bind和Native SQLite保持fail closed，直至全部前置及真实证据满足。

- [RFC-0031 A路线](../../rfc/RFC-0031-runtime-owner-capability-io-commit.md)
- [Plan0049](../plan/0049-runtime-authorization-system-development-plan.md)
- [Linux unix(7)](https://man7.org/linux/man-pages/man7/unix.7.html)、[Yama](https://docs.kernel.org/admin-guide/LSM/Yama.html)、[seccomp(2)](https://man7.org/linux/man-pages/man2/seccomp.2.html)
- [recvmsg(2)](https://man7.org/linux/man-pages/man2/recvmsg.2.html)、[pidfd_open(2)](https://man7.org/linux/man-pages/man2/pidfd_open.2.html)、[openat2(2)](https://man7.org/linux/man-pages/man2/openat2.2.html)

### databasePrivateOpcodes [私线数据库操作映射]

Start=`ofsn_database_`+suffix；A=同handle start→`_operation_poll`→typed `_operation_take_*`→`_operation_destroy`，D=sync status；S/R/J/V=take_session/repository/json/void。`sid/rid`=Session/Repository ID，ID UTF-8原始逻辑值，JSON=canonical UTF-8，`-`=0字节。表内为`resourceId;part1;part2`，status沿用现有envelope。

| op | kind/suffix | request `resource;part1;part2` → success |
|---:|---|---|
| 1 | A/S session_open | `0;databaseId≤64B;OpenOptions|null JSON → sid;-;-` |
| 2 | A/R repository_get | `sid;entityId≤64B;- → rid;-;-` |
| 3 | A/V session_begin | `sid;-;- → sid;-;-` |
| 4 | A/V session_commit | `sid;-;- → sid;-;-` |
| 5 | A/V session_rollback | `sid;-;- → sid;-;-` |
| 6 | D session_dispose | `sid;-;- → sid;-;-` |
| 7 | A/J repository_find | `rid;EntityId JSON;- → rid;EntityRow JSON/null;-` |
| 8 | A/J repository_insert | `rid;EntityRecord JSON;- → rid;EntityMutationResult JSON;-` |
| 9 | A/J repository_update | `rid;EntityId JSON;EntityPatch JSON → rid;EntityMutationResult JSON;-` |
| 10 | A/J repository_remove | `rid;EntityId JSON;- → rid;EntityMutationResult JSON;-` |
| 11 | D repository_dispose | `rid;-;- → rid;-;-` |
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/launch: 仅冻结的管理员认证现有OS上下文能启动固定entry，切换或清权失败不创建authority; bind=feature/linux-launch
- policy/isolation: Yama、dumpable及不可移除seccomp须先于业务代码成立，缺一项均fail closed; bind=feature/linux-isolation
- policy/message: 完整消息逐片核验凭据、长度、epoch/sequence及顺序，异常在副作用前拒绝; bind=feature/linux-message
- policy/sqlite: 预置主库、SOCI nocreate、OS保护root及G0-P核实冻结的现有VFS接线同时成立，现存sidecar按对象合同检查; bind=feature/linux-sqlite
- policy/unknown: 先撤销并排空已赢commit；未知结果报UNKNOWN且不重放，真实SQLite关闭后才释放FD; bind=feature/linux-close

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/linux-launch: pending: G0-P冻结并实现管理员启动、H/G分离及ready gate; type=doc; files=docs/_tooling/spec/0004-runtime-authorization-linux-startup-and-isolation.md; tests=docs/_tooling/spec/0003-runtime-authorization-acceptance-execution.md
- feature/linux-isolation: pending: 真实证明Yama/seccomp及同G UID攻击防护; type=doc; files=docs/_tooling/spec/0004-runtime-authorization-linux-startup-and-isolation.md; tests=docs/_tooling/spec/0003-runtime-authorization-acceptance-execution.md
- feature/linux-message: pending: 冻结线帧并验证逐消息认证/重放拒绝; type=doc; files=docs/_tooling/spec/0004-runtime-authorization-linux-startup-and-isolation.md; tests=docs/_tooling/spec/0003-runtime-authorization-acceptance-execution.md
- feature/linux-sqlite: pending: 预置主库、SOCI nocreate、批准VFS及sidecar全周期; type=doc; files=docs/_tooling/spec/0004-runtime-authorization-linux-startup-and-isolation.md; tests=docs/_tooling/spec/0003-runtime-authorization-acceptance-execution.md
- feature/linux-close: pending: 验证撤权、commit竞争、UNKNOWN及SQLite关闭顺序; type=doc; files=docs/_tooling/spec/0004-runtime-authorization-linux-startup-and-isolation.md; tests=docs/_tooling/spec/0003-runtime-authorization-acceptance-execution.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/linux-d05-formal-vm-20261203: pass: 受控Ubuntu24.04.5/6.8.0-147-generic/ext4(mountId=29)/Yama=2 VM完成单次正式构建(d05h-20261203t000150z-92a33c35ac)及全量21项正式安全用例+vfs_nocreate_probe直测(d05h-20261203t005744z-907bd37b44): bind=-5、default/runtime_vfs=unix、schema=1、SOCI nocreate ro/rw=-999零创建; positive(11 opcodes)/restricted(-9)/missing(exit78)/T16(2x16 sibling拒)/T17(坏帧+错序+旧epoch+伪造凭据内核拒)/T22(commit持久化+跨会话读回+revoke/exit回滚+eof-race一致)/T23(DELETE/WAL副件61010:61010:600:1+回收+symlink早拒)全绿; VM closeout零残留; 独审P0/P1=0 PASS; 生产Bind保持-5、Native SQLite保持NOT_SUPPORTED、六平台/G0-P外部owner/release未完; covers=policy/launch,policy/isolation,policy/message,policy/sqlite,policy/unknown; reviewed=OFSL-main-and-independent-audit; datetime=2026-12-03T09:17:00+08:00
- test/linux-d05-product-not-run: pending: 本规格编制未运行产品测试或构建；D05/G4及T16/T17/T22/T23真实验收未完成，production Bind保持关闭; covers=policy/launch,policy/isolation,policy/message,policy/sqlite,policy/unknown; reviewed=规格编制; datetime=2026-11-22T00:33:55+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

受控VM正式安全验收21/21+VFS/nocreate通过；生产Bind保持-5，G0-P外部owner与六平台/release待闭环。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持现有单次正式构建与21项受控VM安全证据可追踪，推进G0-P外部/人类owner冻结、MariaDB G4/G5/G6及六平台正式准入。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

2026-12-03隔离干净候选(clean-wt HEAD b386cd0b55ca512d61a135b3e82e0bf4a0ce0ad0，复用原版SOCI 4.1.4+仓内SQLite 3.46.1，OFSL_DATABASE_ENABLE_MARIADB=OFF)在既定受控Ubuntu 24.04.5 LTS VM(6.8.0-147-generic/x86_64/ext4 mountId=29/Yama=2)完成单次正式构建(d05h-20261203t000150z-92a33c35ac)与全量21项正式安全验收+vfs_nocreate_probe直测(d05h-20261203t005744z-907bd37b44)：7份ELF64 x86_64产物SHA-256逐字节可复现(H=94bc8a3f..., product G=0cec47fc...零test marker，test G=ae67189e..., libofsl_database.so=1f276225...零MariaDB与私有激活导出)；vfs_nocreate_probe证实bind_status=-5、default_vfs=unix、runtime_vfs=unix、schema_version=1、nocreate_ro/rw=-999零创建；positive/restricted/missing/T16(2x16 sibling隔离拒)/T17(坏帧、错序、旧epoch重放、伪造SCM_CREDENTIALS内核拒)/T22(commit持久化+跨会话读回、revoke/exit活跃事务RAII rollback、commit-eof-race一致)/T23(DELETE/WAL副件61010:61010:600:1与关闭回收、symlink root早拒)全部通过；VM closeout零残留；独立审计终审P0/P1=0 PASS。生产Bind保持-5、Native SQLite保持NOT_SUPPORTED，G0-P外部/人类owner、六平台、MariaDB G4/G5/G6与正式release仍未完成。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.2.0 | 2026-12-03 | 记录受控Ubuntu 24.04.5 LTS VM单次正式构建与21项正式安全验收(positive/restricted/missing/T16/T17/T22/T23)+vfs_nocreate_probe直测全绿、VM closeout零残留及独立审计PASS；保持生产Bind=-5与未完成外部准入边界。
- 0.1.0 建档 | 2026-11-22 | 记录Linux D05启动、隔离、消息、SQLite及UNKNOWN关闭合同；保持draft并保留真实验收前置。
