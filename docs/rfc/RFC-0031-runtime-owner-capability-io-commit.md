---
id: ofsl-rfc-0031-runtime-owner-capability-io-commit
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: _cross-module
version: "1.1.1"
datetime: "2026-10-23T21:44:37+08:00"
rfc: "0031"
title: runtime-owner-capability-io-commit
created: "2026-10-20"
owners: OpenFSN
approvers: none
triggers: Runtime/PAL公共面新增
related_prs: none
supersedes: none
superseded_by: none
---

# title [可信宿主签发与资源所有者分离的逐次文件授权及撤销提交线性化最小合同提案]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

提议逐次文件授权、所有者分离与撤销提交合同。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| parent | 权威上级 |
| overview | 目标、源码缺口与范围 |
| decision | 拟议公共操作及唯一权威链 |
| alternatives | 两种待裁定部署选择 |
| consequences | 风险、攻击验收与停止条件 |
| structuredRules | 可判定约束 |
| currentStatus | 状态、待批准事项与实施依赖 |
| versionHistory | 提案记录 |
| appendix | I/O、平台前提及官方依据 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL Runtime/PAL 规范](../architecture/SPEC-Runtime-PAL.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

2026-10-22用户已批准本RFC公共owner、可信Context、grant/generation、revoke/commit及路径隔离在OFSL本仓实现与测试；宿主owner为OFSL、A路线。合同accepted，真实保护运行体与安全验收未完成；不含安装、部署或跨仓，不自动接受RFC-0027或豁免RFC-0026。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

| 当前源码事实 | 缺口及影响 |
|---|---|
| `cpp/runtime/ofsn_context.cpp:408-434` 接受调用方 scope JSON | context 创建成功不是可信 issuer，不得升级为 capability |
| 同文件 `235-277` 解析静态 revoked/expiry 字符串 | 无可变 generation 或提交仲裁，不能证明撤权顺序 |
| `cpp/runtime/ofsn_context_internal.hpp:4-43` 的 ContextCacheIdentity | 仅内部 TLS cache 存活，不是 owner 或可信 identity |
| `cpp/core/filesystem/filesystem_generated_core_anchor.cpp:39-61` 与 `filesystem_core.cpp:213-263` | wrapper activeHandles/Core URI 映射没有所需可信 owner、真实持久句柄与 cursor |
| `cpp/core/filesystem/filesystem_core.cpp:125-164` | env root/weakly_canonical 后路径重开，不是 root-handle confinement |
| Plan0006 `docs/_cross-module/plan/0006-canonical-context-c-abi-cutover-plan.md:87` | 公共 owner 无法表达时须另立 Runtime/PAL RFC，不由 Generator 私补模型 |

当前共享 Generator 只有 resource 类型/lifecycle 模型与 direct Core anchors；不能宣称通用 generated envelope 已落地。定向检索 `cpp/runtime`、`cpp/pal`、`packages/ofsl-runtime/src` 未发现 Broker/AppContainer/TrustedIssuer/HostAuthority/GrantRevoke/CreateNamedPipe 实现；不穷尽外部宿主，但不能把其存在写成 ready。OFSC 也没有已验收的宿主 owner/capability 接口。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

可信宿主、OFSL Runtime/PAL、filesystem、Compiler/Generator、SDK、OFSC 消费及 RFC-0026 安全验收负责人。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本RFC只补文件安全公共面，不迁移SHA身份或改签名；保留旧ABI/layout/语义、one-shot requires/context、crypto64/fs128、G0/G1与351批准。Plan0049唯一承接新增权限与所需宿主，Plan0005唯一承接文件实施；不建第二Broker/Provider/manifest/registry，不恢复退役target，不改冻结B/S48/receipt。

| 唯一 owner | 责任与边界 |
|---|---|
| 可信宿主（owner：OpenFSN-OFSL） | 用户指定本仓并允许测试；承担主体认证、授权策略、可信启动与OS/origin隔离。当前已核入口为进程内Runtime，受保护运行体待实现/验收；不按PID/SID/自报appId信任 |
| OFSL Runtime/PAL authority | 唯一 issuer/grant/generation/commit fence；若无合格宿主，专用受保护服务须另获本 RFC 的具体范围批准 |
| 模块 lifecycle/SDK 实例机制及拟补公共 owner | 管 liveness/instance；owner 本身不授予文件权限，不伪称已有可信 owner |
| filesystem Core/既有 OFSL-owned Provider | Core 统一语义与 payload，Provider 真实句柄 I/O；不复制授权策略或资源状态机 |
| DSL→IR/VerifyIRPass→IDL→Generator→SDK→OFSC | requires 唯一来源；OFSC 仅 opaque 资源和 Node 形状映射，不能保存第二 cursor/hash/权限或提供基础 Provider |

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

用户已批准本仓实施与测试：唯一可信authority绑定主体与grant，公共resource owner管理生命周期，I/O与撤销在同fence线性化；A路线、宿主owner为OFSL。R1精确共享ABI见附录；真实隔离、认证接入与Provider准入分别验收。

下表给出已接受的操作语义；R1共享Runtime精确类型、符号和终态见附录，文件新entry沿已批G0的DSL/registry正式生成。禁止手写generated header/export或把PAL当业务IDL。

| 拟议操作 | 输入顺序/角色 | 输出与 owner/错误 |
|---|---|---|
| HostAuthorityBindV1 | 可信启动实例、认证 issuer、A/B 接入 | opaque authority；只宿主可达，运行中替换 -7，未支持 -5 |
| ResourceOwnerCreateV1 | 实例、资源域；文件域必须有可信主体绑定 | opaque owner；复用 lifecycle/SDK 实例机制补公共缺口，分配失败 -6 |
| VerifiedContextBindV1 | authority、认证主体、owner、获批 grant | 新可信 ofsn_context_t；只宿主创建，旧 JSON context 不升级，来源不可信 -9 |
| GrantIssueV1 | authority、主体/owner、canonical URI及exact/subtree范围、DSL verb、expiry | opaque grant/current generation；guest只申请，不能决定授权 |
| GrantRevokeV1 | authority、grant、预期generation | 幂等撤销，递增代次；旧代次不可再赢commit |
| 新FileOpen声明 | context@index0、owner、URI、r/w等业务参数 | 原FileHandleRef；独立entry，旧request/layout不扩；slot/授权/安全目标先于创建/截断 |
| 新FileRead/FileWrite声明 | context@index0、owner、原handle、buffer/length、position或null | OK+实际count/read bytes；每次静默重验，resource不存借用裸Context |
| 敏感close | context@index0、owner、handle | 保留原requires，不由析构隐式调用，不同owner拒绝 |
| ResourceOwnerCloseV1 | 所属owner，无auth | 空owner幂等关闭；有子资源或在途操作 -7，状态保留 |
| ResourceCleanupV1/OwnerShutdownV1 | 所属owner及resource或owner，无auth | requires=[]，仅幂等回收；shutdown禁止新begin，等待已赢commit，再回收abandoned资源 |

owner身份必须绑定实例、不可复用incarnation及代次；防猜测、地址重用、错owner/instance和序列化重放，不只比较裸指针。跨进程仅可信宿主认证消息映射；禁止跨WASM实例传context/resource/owner句柄。owner不兼任auth；Context只调用期borrow，新可信Context引用唯一authority而非独立权限快照。

grant绑定issuer/主体、owner、instance、canonical URI/边界、DSL verb、expiry/generation；URI不接受host absolute/drive/UNC/设备路径。appfile只读、datafile限根、osfile显式grant；每次I/O同时重验requires与grant，不能自填revoked=0续权。失联/轮换/关闭/过期/旧代次均fail closed，有效时静默校验。

错误复用registry：空指针-1、非法形状-2、容量-3、失活-4、unsupported-5、耗尽-6、busy/重入-7、权限/错主体或owner/instance/代次-9；普通I/O沿现有filesystem映射，不造全局码。合法重复cleanup幂等；伪造/错owner引用拒绝，不清理他人资源。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

A已选，宿主owner为OFSL，公共合同本仓实施与测试已批准；进程内Runtime不证明受保护运行体已可用。B未选，不自动新建独立常驻服务或部署。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| A：唯一OFSL authority嵌入受保护可信宿主服务，宿主认证启动，fence到同服务Provider完成 | 是 | 复用OFSL Runtime/PAL与Provider原链，不增加第二Broker | 当前只有进程内Runtime证据；OFSL须补可信启动、独立OS主体/ACL/IPC及抗同SID注入/复制handle验收 | 用户指定OpenFSN-OFSL为宿主owner并允许测试；运行体与接口待落实，不把库加载当安全交付 |
| B：同一OFSL Runtime/PAL authority作为专用受保护服务，认证IPC接入且独占grant/撤销/真实Provider I/O | 否 | 同一OFSL owner负责身份/授权/句柄和故障边界，可独立验收 | 增加该唯一服务部署、IPC、隔离与运维成本，需批准范围；不是已存在接口 | 条件合规待裁定；不另建第二Provider/权限表/Broker，不能只远程检查后在guest本地I/O |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

OFSL 和消费端获得可核对的主体、资源、生命周期和副作用顺序；源码缺口不再由scope容器/TLS cache/consumer状态机掩盖。旧ABI与one-shot保持，SHA算法owner不随文件安全合同迁移。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

| 风险 | 影响 |
|---|---|
| 宿主/OS隔离未交付 | 新公共面不能启用；功能通过不能标安全 |
| fence内I/O阻塞、重入或IPC断连 | 撤销延迟、死锁或提交结果不确定 |
| OS I/O失败可部分提交 | 必须如实报错；失败count无效，位置不确定停止该句柄读写 |
| slot/分配晚于truncate | 返回失败却破坏文件，属阻断缺陷 |
| namespace竞态/多链接 | root内路径可能指向未授权对象 |
| 新旧候选混用 | 虚假的ABI/公开消费通过 |

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

锁序authority→owner→resource→Provider，commit不回调guest；shutdown等在途终态，不超时释放在用handle。IPC断连不重放不确定mutation。参数/授权/撤销前置拒绝零副作用；进入OS I/O后如实失败及可能部分提交，仅成功count有效，不自动重试/回滚。位置未知handle停读写，仍可cleanup或鉴权close。分配/slot/输出准备前置；root/链接隔离由原Provider与宿主owner证明，同源新候选取证。

| 必须发生的攻击/故障 | 必须观测的结果 |
|---|---|
| guest伪造scope/capability/issuer、PID/SID或旧ABI fallback | 新敏感route拒绝；旧scope容器不获新权限 |
| 错owner/instance、旧地址/代次重放、主体重绑 | 不泄露、不修改、不释放他人资源 |
| revoke在begin后/prepare后/commit竞争先赢，或commit前到期 | 内容/长度/目录项/输出/cursor原样；无handle发放，准备态及slot回收 |
| commit先赢后revoke/shutdown | 等待I/O终态；成功才发布准确count/handle，失败如实报错并保留可能部分提交；后续授权失效操作拒绝 |
| quota满、分配失败、容量probe/不足、非法offset | -6/-3/-2准确，副作用前拒绝，不创建/截断/推进cursor |
| 短I/O、EOF、OS失败、position/null并发 | 成功短写OK+准确count，EOF为0；失败无有效count且不重试/回滚，位置未知停止读写；显式position不推进cursor |
| reparse/junction/hard-link置换、目录rename、ADS/设备路径 | 实测root外文件未读写/截断，不只看返回失败 |
| 同SID第二进程直访、注入/伪造IPC/复制handle | RFC-0026要求的真实OS拒绝；普通同进程库不足 |
| Browser跨origin/partition/Worker及原生OPFS绕过 | 真实隔离域拒绝，Worker本身不足 |
| 异常、失效auth cleanup、重复shutdown、abandoned资源 | 恰好释放/幂等，无隐式close/flush/额外commit |

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/proposed-only: 未接受不实施，不自动接受RFC0027，不重审G0/G1、quota或351批准; bind=feature/runtime-contract
- policy/authority-owner: owner不授予权限，issuer/grant/generation/commit仅一authority，OFSC不存第二状态; bind=feature/runtime-contract
- policy/dsl-borrow: requires仅来自DSL/IDL，Context固定index0并borrow，resource不存裸Context; bind=feature/runtime-contract
- policy/legacy-boundary: 旧JSON context不升级，新敏感route无fallback，旧ABI/layout/one-shot auth保持; bind=feature/runtime-contract
- policy/linearized-commit: 参数/授权/撤销先赢零副作用；同fence等待I/O终态，OS失败如实报错且可部分提交，仅成功count有效；不重试/回滚，位置未知停止读写但保留cleanup/鉴权close; bind=feature/per-io
- policy/prepare-first: slot/安全目标/输出分配先于创建截断，probe及容量不足不消费状态; bind=feature/per-io
- policy/cleanup-only: 无auth cleanup仅回收，禁隐式敏感close/flush/commit，shutdown等待已赢提交; bind=feature/runtime-contract
- policy/root-handle: 真实handle由可信宿主既有Provider独占，root-handle锚定，禁check-then-open，多链接不明则停止; bind=feature/per-io
- policy/separate-gates: Windows功能、Windows安全、Browser、Linux、OFSC runtime和release分别取证，保留RFC0026全部门; bind=feature/security-gates

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted保留原R1与已批准OS失败合同；R2七接口及TS可信Context桥接已实现并定向通过，全局/安全门未闭合。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

汇合Plan0049当前切片与Plan0005七接口，完成集中正式门禁和Plan0042全新候选；不豁免真实Provider/root与revoke fence。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

原R1双轨、full32阶段及partial metadata历史结论保留，见原acceptance记录。2026-10-24 R2七接口Native定位/rename/预算/撤权和Browser真实MEMFS通过；公开C++ SDK→DLL、严格File.ts→verified OfslContext→真实WASM均通过，证据见temp/p49-development-20261023/resumed-seven/HANDOFF.md及resumed-managed-context/HANDOFF.md。强保护production Bind仍-5；集中工程与新Source候选进度统一见Plan0045；强隔离、其他平台、复合资源、系统sleep/BFCache、OFSC和release保留。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 2026-10-23 1.1.1：同步已批OS I/O分阶段失败合同与0049→0005→0042次序；R1历史及原验收记录保留，新公共权限/宿主与文件descriptor各归原owner。
- 2026-10-22 1.1.0：用户批准本仓实现与测试；接受owner/可信Context/授权撤销提交及路径隔离合同，冻结R1共享ABI与写集，真实宿主/安全/Provider及跨平台仍另验。
- 2026-10-22 1.0.2：用户指定OpenFSN-OFSL承接宿主、允许本仓未完实现测试；区分实现owner、进程内功能与真实受保护运行体，公共合同仍proposed。
- 2026-10-22 1.0.1：用户选A复用现有受保护宿主；owner/接口及其余合同待核，保持proposed与原安全门禁。
- 2026-10-20 1.0.0：提出最小公共owner/authority与文件逐次授权、撤销提交合同；A/B待裁定，未实现、未接受、未豁免RFC-0026。

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### ioProtocol [I/O顺序与结果]

begin校验参数/handle/owner/instance及requires并捕获generation；prepare预留slot/输出/输入分配与安全root/父handle，不创建/截断/写入或交付敏感bytes。commit在同authority fence重验主体/owner/URI/verb/expiry/generation与Provider，持有仲裁至真实I/O终态及结果发布；禁检查后解锁再I/O。

revoke/shutdown与commit争同fence：撤销先赢-9且零副作用；commit先赢则等I/O终态，expiry在commit点判断。成功才发布有效count/handle；OS失败如实报错并保留可能部分提交，不承诺事务/耐久/回滚，不自动重试、删除补偿、整文件重写或取消syscall伪造零提交。

| 情况 | 行为 |
|---|---|
| r/w | r不创建/不写；w创建或截断前授权、安全目标、slot与分配全部完成，提交后handle发布不得失败 |
| position/null | 显式位置不改cursor；null由OFSL串行化按成功count推进；失败后位置不确定则停止该句柄读写，仍可cleanup/鉴权close；无OFSC第二cursor |
| 短I/O/EOF/OS失败 | 成功短写OK+准确count，EOF为0；明确失败无有效count且可部分提交，不自动重试/回滚；参数/授权/撤销拒绝仍零副作用 |
| 零长度 | 仍验参数/owner/auth，OK+0且不推进；不绕过w-open自身副作用规则 |
| probe/容量不足 | 仅容量信息，不读出敏感bytes/推进cursor；真实调用prepare/copy/commit，有效C ABI buffer为调用者前提 |
| cleanup | 只释放未提交准备/slot/handle与abandoned资源，幂等无auth；不能用敏感close/flush/commit代替 |

### rootAndWindows [安全目标与Windows事实边界]

root必须来自可信授权，非guest环境变量；既有Provider在可信宿主独占OS handle，以root/逐级父目录真实handle锚定单组件解析，拒绝..、ADS、设备/UNC、reparse/symlink/junction，最终I/O使用同一handle，禁止check-then-reopen。拒绝多链接目标，并以ACL/OS隔离阻止guest/同SID创建链接或替换目录；查询link count=1不是竞态证明。既有导入文件或无法证明链接控制时写/截断停止；允许hard-link需另给同对象授权/竞态证明并批准。

| 官方原始依据 | 能证明/不能推出 |
|---|---|
| [NtCreateFile](https://learn.microsoft.com/en-us/windows/win32/api/winternl/nf-winternl-ntcreatefile) | 有RootDirectory相对打开与FILE_OPEN_REPARSE_POINT；不是全路径无竞态证明，具体flags/share mode须实测，不能假定OBJ_DONT_REPARSE足够 |
| [Hard links](https://learn.microsoft.com/en-us/windows/win32/fileio/hard-links-and-junctions) | 多路径可指同一文件；no-reparse不等于no-hard-link |
| [WriteFile](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-writefile) | 分别报告完成/字节数；不能推断任意磁盘或驱动错误零副作用，partial/error支持集合须实证 |
| [CancelIoEx](https://learn.microsoft.com/en-us/windows/win32/api/ioapiset/nf-ioapiset-cancelioex) | 不等待取消且可能正常完成；不能作为撤销先赢/回滚保证 |

### acceptedRuntimeABI [R1共享Runtime精确合同]

2026-10-22用户批准本仓实现与测试。以下为共享Runtime规范，位于`cpp/runtime/ofsn_authority.h`，不创建业务IDL模块，不改变旧Context/FileHandleRef或已批G0文件symbols。后续文件新entry沿原DSL正式链生成；其owner参数使用下述opaque bytes，不伪造本unit resource。

| 项目 | 规范与论证 |
|---|---|
| token表示 | authority/owner/grant及通用resource token均为32字节CSPRNG opaque bytes；只用`uint8_t*`与`uint64_t`长度/容量，不公开struct/union、不编码指针。它是bytes primitive，不引入复合类型第二carrier。业务不得解析或自签。 |
| 身份 | 唯一authority保存active token与instance/incarnation/主体/代次绑定；每次重新取现有Foundation CSPRNG，拒全零及活动碰撞；token不因地址复用而复活。复制仍有效token不构成新身份，跨进程必须由可信宿主认证协议映射。 |
| 输出 | 创建型out_capacity小于32（含NULL/0 probe）返回BUFFER_TOO_SMALL且仅写out_length=32，不签发/分配/消耗代次。先完成输入、身份、状态检查；其他非OK不改任何out。OK才原子发布token、generation或Context。 |
| cleanup | inout token成功清零；全零32字节重复cleanup/close/shutdown为OK。旧非零拷贝与伪造/错instance/错owner统一拒绝，不释放他人状态；不保留无限token墓碑。BUSY/失败保持inout原样。 |
| Context ABA | 新Context仍为`ofsn_context_t*`，只由可信bind创建，资源仅调用期borrow。owner创建时显式给`maximum_contexts`正整数预算；该owner累计签发耗尽为-6。destroy立即失活，wrapper地址留到owner终态再回收，防同owner地址复用。旧JSON不升级，旧destroy不销毁新可信Context；新owner-aware destroy才清调用方指针。此预算不改变crypto64/fs128资源上限。 |
| bootstrap | public Bind不接受JSON、PID/SID、caller callback或trusted开关，只读取受保护宿主的私有启动证明；当前无已验保护运行体时返回-5且不发布输出。测试binary可私有链接功能bootstrap并调用同一内部状态机，禁止生产导出test hook/环境变量开关；功能通过不代表认证/隔离通过。 |
| scope/URI | grant的scopes为UTF-8 JSON string array，复用现有Context解析；实际scope来自DSL requires。URI为规范scheme URI，拒绝host absolute/drive/UNC/device、反斜杠、控制字符、点段及未规范编码；exact=1、subtree=2，子树匹配按完整路径段。expiry为Unix毫秒，0仅表示host明确签发不过期，仍逐操作重验撤销/代次。 |
| grant终态 | 每新grant generation=1；revoke在同fence内失活、推进代次、删除active token并清零inout，成功发布新代次。全零token重复revoke为OK且保留out_generation；旧非零拷贝拒绝。Context/ticket pin的同一grant立即看到失活，不保留第二权限快照。 |
| Context生命周期 | bind复制唯一authority/owner/grant绑定，不保存caller裸Context；destroy使在途未提交ticket失效，已赢commit先完成。shutdown禁止新begin并等待所有会碰Provider的ticket释放，再回收payload和Context wrapper；不超时释放仍在用对象。 |

### runtimeABISymbols [共享Runtime符号]

所有下列C函数返回`ofsn_status_t`；const token为`const uint8_t*`，inout/out token为`uint8_t*`；length/capacity/maximum_contexts/generation/expiry为`uint64_t`，out_length/out_generation为`uint64_t*`；subject/domain/URI为`const char*`加显式长度，scope_kind为`int32_t`稳定常量。状态复用现有-1/-2/-3/-4/-5/-6/-7/-9；异常沿既有statusFromException映射INTERNAL=-999，不新增错误码。

| 精确symbol | 输入输出顺序 |
|---|---|
| `ofsn_host_authority_bind_v1` | out_authority, out_capacity, out_length |
| `ofsn_resource_owner_create_v1` | authority, authority_len, authenticated_subject, subject_len, resource_domain, domain_len, maximum_contexts, out_owner, out_capacity, out_length |
| `ofsn_grant_issue_v1` | authority, authority_len, owner, owner_len, canonical_uri, uri_len, scope_kind, scopes_json, scopes_len, expires_at_ms, out_grant, out_capacity, out_length, out_generation |
| `ofsn_grant_revoke_v1` | authority, authority_len, grant_inout, grant_len, expected_generation, out_generation |
| `ofsn_verified_context_bind_v1` | authority, authority_len, owner, owner_len, grant, grant_len, expected_generation, out_context（`ofsn_context_t**`） |
| `ofsn_verified_context_destroy_v1` | owner, owner_len, context_inout（`ofsn_context_t**`）；NULL Context幂等；零owner只清调用方指针，不释放其他owner状态 |
| `ofsn_resource_cleanup_v1` | owner, owner_len, resource_inout, resource_len；resource由模块内部唯一envelope注册，cleanup只释放不敏感提交 |
| `ofsn_resource_owner_close_v1` | owner_inout, owner_len；有活跃Context/资源/ticket则-7，状态不变 |
| `ofsn_resource_owner_shutdown_v1` | owner_inout, owner_len；阻止新begin，等待ticket后回收全部abandoned资源 |
| `ofsn_host_authority_shutdown_v1` | authority_inout, authority_len；串行关闭全部owner、撤销全部grant并回收 |

内部move-only `OperationTicket` pin活性与generation，资源不存裸Context；begin/prepare不发布输出。commit/revoke/shutdown同fence重验owner/Context/grant/URI/verb/expiry，直至I/O终态和结果发布；锁序authority→owner→resource→Provider，禁回调guest，重入-7。析构仅abort/release。前置拒绝零副作用；OS失败如实报错及可能部分提交，仅成功count有效，不自动重试/回滚；位置未知handle停读写仍可cleanup/鉴权close。

### runtimeImplementationScope [R1实现与验收写集]

| 唯一owner | 精确路径与范围 |
|---|---|
| Runtime实现 | `cpp/runtime/ofsn_authority.h`、`ofsn_authority_internal.hpp`、`ofsn_authority_state.hpp`、`ofsn_authority.cpp`、`ofsn_authority_tokens.cpp`、`ofsn_authority_operations.cpp`；`ofsn_context.cpp`、`ofsn_context_internal.hpp`、`ofsn_runtime.h`仅接可信Context生命周期/聚合，不改变旧合法调用语义 |
| 正式生成/交付 | 现有`emit-context-native-exports.mjs`、Native/WASM共享sources/headers、SDK物化inventory与freshness输入只接同一共享ABI；不得手填generated产物或另建Runtime registry |
| 功能验证 | `tests/runtime/authorityContract.test.mjs`、`tests/runtime/native/authorityContract.cpp`、`tests/runtime/native/authorityContractRunner.mjs`；同一C++向量通过Native与WASM真实入口，功能bootstrap只链接隔离测试binary，不随SDK物化 |
| 必验不变量 | production Bind=-5；JSON Context拒新route；token错形/猜测/错owner/错instance/旧代次；probe零签发；close BUSY保状态；清零后幂等及旧拷贝拒绝；Context累计预算/ABA；真实revoke前后竞争、到期、重入、异常abort、shutdown等待及恰好释放 |

R1通过仅表示公共合同与功能状态机实现；R2文件新entry、真实Provider及Windows根handle/no-reparse/多链接攻击、保护宿主、Browser隔离、跨平台与正式交付分别验收，不以R1替代任何原目标。

### pendingFileTransport [R2 文件传输合同增补候选（待裁定）]

2026-10-23主代理依据用户范围内自主裁定授权冻结以下R2字段；仅增补七个文件入口，R1及旧API/ABI/layout/合法语义保留。IR 2.1/IDL 2.1.0原链承载，不增加另一Compiler/Generator。 2026-10-24补齐既有R1的公开TS机械桥接：OfslWasmModule.bindVerifiedContext(authority:Uint8Array,owner:Uint8Array,grant:Uint8Array,expectedGeneration:bigint):Promise<OfslContext>仅调用所属实例ofsn_verified_context_bind_v1；三token均32字节，销毁保留owner副本并调用ofsn_verified_context_destroy_v1，失败不清本地活性、成功幂等。沿原Context私有品牌/实例归属/销毁检查，不能raw adopt、伪造Context或升级legacy信任；不新增C ABI、签发器或权限。新七接口公开消费须用该OfslContext实际闭环。

| 缺口与当前证据 | 最小候选合同及论证 |
|---|---|
| token companion | `@ofsl.resource_companion <JSON>`机械投影函数顶层`resourceCompanion`，闭合为`{ownerParameter:"owner",resource:"return"或"handle",companionParameter:"companion",byteLength:32,cleanup:"ofsn_resource_cleanup_v1"}`。owner为直接input bytes；return仅managed同步独立resource_result，返回旧FileHandleRef且恰一个尾部bytes out；handle仅直接旧FileHandleRef input及bytes companion input。不开放其它混合return/out。 |
| 资源关联 | descriptor显式关联owner/resource/companion，旧resource类型lifecycle不改。新wrapper保存三者，RAII/dispose仅调用共享cleanup；身份先按同Runtime token/kind/owner核验，再比较FileHandleRef值，不解引用未经验证指针；不新token表或手写SDK。 |
| mode权限 | `@ofsl.owned_request request`投影`attributes.ownedRequest:{parameter:"request"}`，仅managed直接struct input；复用原canonical decoder一次严格解析owned typed值，selector/URI/Core消费同对象。新open复用D01 request.mode r/w selector及grant_valid；缺字段、未知mode、重复key、非法UTF-8、未知字段拒绝，r不强加write。 |
| exists拒绝映射 | `@ofsl.permission_denied false`投影`attributes.permissionDenied:"false"`，只限managed boolean返回；route/action/condition的PERMISSION_DENIED机械映射OK+false，missing=false，其他错误传播；保留requires，不按函数名推断。 |
| R1资源借用 | 原ResourceState增typed kind/原URI/真实payload字节预算，reserve先扣限额，原ticket commit成功才发布。owned-resource begin在同fence核owner/token/kind/handle值，从资源自身URI建立ticket；commit仅回调期借payload并重验活性，close成功原表退役，cleanup仅释放。Core不得裸查registry或另建映射。 |

本批仅以上通用组合；先用失败测试表达不变量，再沿原Compiler/Generator及Native/WASM/SDK验证。此字段裁定不代签真实认证、隔离、Provider或release。

### pendingFileEntryShape [R2 新入口字段形态候选（待裁定）]

| 已批新 symbol | 字段与结果形态 |
|---|---|
| ofsn_file_sync_exists/read/write | `syncExists(owner:bytes,request:SyncPathRequest):bool`；`syncRead(owner,request):bytes`；`syncWrite(owner,request,data:bytes):uint64`。SyncPathRequest仅uri:string；owner/token不经JSON。 |
| ofsn_file_sync_open | `syncOpen(owner:bytes,request:SyncOpenRequest,companion:bytes):FileHandleRef`，尾参以原@ofsl.out声明。SyncOpenRequest仅uri:string、mode:string（r/w）；resourceCompanion指return。 |
| ofsn_file_handle_read/write | `handleRead(owner:bytes,handle:FileHandleRef,companion:bytes,offset:uint64,length:uint64,bufferLength:uint64,position:uint64或null):bytes`；handleWrite在前三参数后增加data:bytes，返回uint64 count。read返回slice供caller按offset回写；null成功推进唯一cursor，显式position不改cursor。 |
| ofsn_file_handle_close | `handleClose(owner:bytes,handle:FileHandleRef,companion:bytes):void`；三个handle方法resourceCompanion指handle。七入口base grant_valid；exists沿原filesystem.stat，read/handleRead需read，write/handleWrite需write，close需close，open按mode选动作；敏感close与纯cleanup分离。 |

敏感entry保留Context@index0，合法授权静默重验。offset/length检查防溢出；probe/短buffer/参数授权撤销拒绝不读敏感bytes、不改cursor或占slot。128 quota/分配准备先于副作用；成功结果同fence发布。OS失败无有效count、可部分提交，不重试/回滚；位置未知停止读写但可cleanup/鉴权close。

DSL不收宿主路径；私有可信bootstrap持受保护root/父handle，由唯一Provider绑定根，缺证明生产Bind仍-5。功能夹具不证明隔离；真实root/no-reparse/多链接安全另验。OS错误可部分提交不豁免授权与目标隔离，禁重试/补偿/回滚。

### runtimeInfrastructureStorage [R1 底层存储与用法登记]

R1 authority、Context proxy及ticket的私有活性表属于共享Runtime基础设施；M-Runtime沿现有机制使用C++标准容器/智能指针/锁和既有异常状态屏障，不通过OFSTD业务契约单元或SDK反向调用。STL不进入公开ABI，跨边界buffer仍使用唯一OFSL分配入口；此例外不授权业务算法、编码或第二状态机。

`config/ofstd-stl-allowlist.json`必须逐文件/类别/精确行登记本批七个实现/私有头，不能glob或整体目录放行；现有其余132条语义保持，过期和新增未登记用法继续失败。仅将清单记录改为逐条单行以满足40K，不改Schema、扫描器、测试断言或门槛。后续源码行位/类别变化须再核真实用途，不能以自动扫描结果无条件扩权。

### nativeContextProviderOwnerRepair [Native Context 与共享 Provider 归属修复]

本节修复 R1 引入的既有 Native 调用回归，不新增 Runtime/PAL 公共 ABI，不改变 legacy Context 的信任等级。正式独立验收已复现：合法 module/EXE Context 进入另一 DLL 的 Provider factory 后，被该 DLL 的本地活性表拒绝为 -9；生产 Ninja 与 import/export 已确认各物理 Runtime，TLS 格式断言只是首先暴露问题的位置。

| 决策 | 可判定要求与论证 |
|---|---|
| 所属 Runtime 租约 | 从原 Context registry 校验并 pin 当前活性对象，沿既有私有 PAL 参数传递受控 lease/view；Provider 的 permission、TLS、cache identity 全部回到该 owner，不拷贝授权状态。理由：保留单一 authority 与实例归属。 |
| 生命周期与内存 | 逐操作查询 active/binding，Context 销毁失活仍生效；长期资源不保存借入裸 Context。跨 DLL 的租约和临时材料由所属 owner 配对析构/释放，敏感材料有界复制并清理，禁止跨 CRT 错配。 |
| 物理边界 | 保持各模块静态 Runtime 和唯一共享 Network Provider；不改公开 Context/authority 头、DSL/IDL 或生产 bootstrap。全局 shared Runtime、外来裸指针 fallback、Provider 再登记及改错误断言均不属于修复。 |
| 验证 | 先让新增公开 DLL Context→Provider 回归在原实现上真实失败；再通过原 network_server Native TLS/loopback、HTTP/WS cache 与 Context 销毁、DNS/TCP/UDP、R1双轨。Native全局门禁和原正式 proof 在最终源码后刷新，不沿用受影响旧候选。 |

精确写集：`cpp/runtime/ofsn_context.cpp`、`cpp/runtime/ofsn_context_internal.hpp`；`cpp/pal/network/network_provider.{hpp,cpp}`、`network_{dns,tcp,udp,http,websocket}_provider.{hpp,cpp}`、`network_server_provider.{hpp,cpp}`、`network_civetweb_server_provider.cpp`、`network_standard_web_provider.cpp`、`network_tls_material.hpp`；`tests/network_server/native/public_context_owner_scenarios.h`、`tests/network_server/native/cpp_main.cpp`、`tests/modules/network/server.test.mjs`。主控统一维护原 `config/ofstd-stl-allowlist.json`、`config/ofslAcceptanceCommands.cjs`、`scripts/ci/ofsl-ci.mjs`、`tests/build/ci-profile-contract.test.mjs`、`tests/modules/network/provider.test.mjs` 和本 RFC/Plan0005/Plan0048 的验证状态；不授予目录通配写权。私有签名在现有 Core 调用点可由受控 Runtime 租约转换衔接，不在 Core 追加权限规则。

### nativePublicProfileOwnerClosure [公开单 profile 的 SDK owner 生成闭包]

本轮 network_server 冷构建在正式 pack 入口复现：只生成 network_server 后，WASM 输入校验按既有 familyValueBindings 要求 network_capability 的生成物，全部缺失而拒绝；尚未进入 Native 构建。此为既有单 profile 生成与校验闭包不一致，不能靠旧输出、手工补文件或关闭 freshness 通过。

| 决策 | 可判定要求与论证 |
|---|---|
| 唯一依赖来源 | pack 的 Generator 选择 MUST 复用 load-sdk-targets.mjs 的 resolveModuleSdkDependencyUnits，将显式所选 unit 与已声明 SDK owner 去重；不得另建依赖表或解析第二份 registry。理由：与既有 WASM/Native 输入检查同源。 |
| 选择边界 | 仅扩生成闭包；WASM/Native 构建、包及物化的所选 profile/unit MUST 保持原选择，不新增模块依赖边、跨实例句柄或发布准入。理由：owner 值类型生成不等于承接另一个 profile 的运行资源。 |
| 写集与验证 | 编码唯一写集为 scripts/sdk/pack.mjs 和 tests/sdk/network-composition-package.test.mjs；后者已有本批夹具改动须保留。主控在 package.json 的既有 test:sdk-owner-parts 接入 focused 文件，维护 tests/build/ci-profile-contract.test.mjs，并将 focused 用例、pack 源及 package.json 纳入原正式验收命令的 scope，维持预算和原构建前置。真实失败日志作 RED，修复后须在新短输出根直接运行原 network_server profile，再验公开 CMake/Provider 依赖闭包及原 full CI。 |

本项不采用先打另一个包再补齐环境的人工前置，不把 Native-only 内部 API 或合成夹具称为正式完整 profile 通过。

### materializedPackageIdentityRepair [物化公开包身份投影]

原 network_server profile 在修复生成闭包后已完成 WASM、Native 与 npm pack，却在 materialize 的正式 WASM 资产身份检查中失败：复制的 package.json 沿用内部 unit 名，findOfslPackage 无法匹配包计划的 @openfsn/ofsl-network-server。unit:network_server 与 composition:network_server 已由同一计划映射到该正式名称；此项不是新增 package alias。

| 决策 | 可判定要求与论证 |
|---|---|
| 唯一公开身份 | 物化 package.json MUST 按调用点已有明确 packageId，从现有包计划取得 name/version/dependencies；内部源 metadata 不改。理由：公开 SDK 与已打包 npm 产物的身份必须一致。 |
| 保留拒绝 | 不修改或放宽 findOfslPackage、WASM 资产名/版本/字节校验；不硬编码模块名、增加 alias/fallback 或绕过受管入口。 |
| 唯一编码写集 | scripts/sdk/materialize-delivery.mjs（保留既有 R1 头复制改动）和 tests/sdk/materializePackageApi.test.mjs。测试须证明 TS/JS 物化名称来自计划、内部名称不泄漏、源 metadata 不变，并保留既有非法身份拒绝。 |
| 验证 | 以原正式 profile 失败作 RED，定向合同转绿后重跑原 network_server build:profiles；公开 CMake/Provider 消费、原正式 proof 与 full CI 仍须验证，不把 pack 单独成功称为 profile 成功。 |
