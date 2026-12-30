---
id: ofsl-runtime-authorization-policy-contract
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: draft
module: _tooling
version: "0.1.0"
datetime: "2026-10-23T05:15:00+08:00"
---

# title [OFSL授权体系的权限组、主体资源绑定、策略求值与运行期撤销一致性详细合同草案]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

为计划0049定义策略、来源与生命周期，沿R1防止越权和恢复歧义。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| parent | 父级文档 |
| overview | 概述 |
| scope | 范围与边界 |
| requirements | 需求定义 |
| architecture | 技术架构 |
| interfaces | 接口定义 |
| principles | 设计原则 |
| relations | 系统关系 |
| extensionPolicy | 扩展机制 |
| appendix | 附录 |
| structuredRules | 约束规则 |
| featureList | 功能清单 |
| acceptanceRecords | 验收记录 |
| currentStatus | 当前状态 |
| versionHistory | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Runtime授权体系开发计划0049](../plan/0049-runtime-authorization-system-development-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

以组管理动作、绑定管理主体/资源关系，沿原R1执行受限授权。用户已授权Plan0049 G0准备及权限基础/可信宿主→V6.3文件接口→集中Plan0042新候选验收顺序；本文具体公共合同仍待批准，不表示accepted或已实施。D01目录字段、schema版本、catalog兼容标识及七新增ABI签名唯一见[RFC-0035](../../rfc/RFC-0035-managed-authorization-policy-and-trusted-host-profiles.md)，平台/验收分别见规格0002/0003。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

现R1原authority实现为唯一状态owner：一个Context引用一个GrantState，grant只有一个URI范围；现无策略来源，生产Bind无合格保护宿主仍NOT_SUPPORTED。新增策略进入原AuthorityState/GrantState和提交fence，不复制token表、issuer或Core。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

Runtime、Compiler/Generator、SDK及安全/测试维护者；概念名不等于已批公共符号。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

首版平面组、有界绑定、受管签发及同域生命周期；业务认证由宿主核验接入，不实现用户库/组织系统/脚本策略/通用delegation/跨authority事务。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

| 所有者 | 负责 | 禁止/论证 |
|---|---|---|
| DSL/IR/IDL | 权限ID、分类、requires、资源角色声明 | 单一源防目录漂移 |
| Runtime policy层 | 校验不可变策略、匹配绑定、管理来源和发布 | 不存业务账户口令、不执行任意用户脚本 |
| R1 authority | grant/owner/Context存活、generation、唯一提交fence | 不复制授权快照或再建issuer |
| 平台Provider | 真实资源身份、根锚定、系统I/O | 不自行发放逻辑权限、不绕过fence |
| 可信宿主 | 认证接入、策略管理、私有凭据、调用会话 | 不允许guest自行决定可信subject/tenant |
| OFSTD/Foundation | 已准入的基础能力 | Runtime不得反向进入生成OFSTD SDK或私有Core |
| 业务应用 | 用户、租户、角色及审批，映射为绑定 | 不向OFSL注入另一套grant/撤销状态机 |

可信计算基包括受保护的宿主、Runtime/Provider实现、受信OS/执行引擎与身份验证源。威胁包括恶意请求/guest、同用户其他进程、旧token、错域引用、路径替换和并发撤销。恶意同进程Native代码、被控制的宿主/内核不在普通库可隔离范围；相应guest形态必须另有真实保护机制。

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### terminology [R01 术语与单一所有权]

- [ ] **R01**：组/绑定/策略属于原AuthorityState，来源属于原GrantState；每项只有一个权威所有者。

| 概念 | 内容与理由 |
|---|---|
| PermissionDefinition | DSL/IDL的稳定ID、unit、分类与requires来源；目录只是投影 |
| PermissionGroup/PolicyBinding | 动作集合/主体资源关系；组本身不带subject/root，不产生权力 |
| Principal | 宿主验证的issuer/audience/application/subject/tenant/session；同名跨源不串权 |
| PolicySnapshot | 域内不可变revision、目录身份、组/绑定/拒绝索引；一次求值用同一快照 |
| Grant来源 | 逐动作binding/group版本、policy revision、root/身份关联，支持精确失活 |
| Grant/VerifiedContext | 原Token32/owner/URI/scopes/expiry/generation及引用同一GrantState的实例内代理 |
| ResourceOwner/ResourceBinding | 原R1生命周期/额度及Provider真实root/object、URI/实例关联；存活不等于授权 |

以上不是可自由序列化的句柄。跨边界沿原R1字节/借用合同，不把STL、指针或句柄塞入JSON或跨WASM实例传递。

### groups [R03 组、绑定和版本]

- [ ] **R03**：首版平面组、显式动作，拒绝通配符、递归、脚本与通用子授权；整体校验候选。

精确字段、版本与删除规则见本文附录 policyShapes；同一字段只有该处规范。

## architecture [技术架构]
> 要求：给出结构视图：模块划分、数据流转、信任边界。可用文字描述或列表代替图示。

### catalog [R02 权限目录与分类]

- [ ] **R02**：DSL/IDL唯一权限源，Compiler只在VerifyIRPass校验，Generator机械投影；精确字段、requires、route及proofKind由RFC-0035唯一冻结。

`filesystem.grant_valid`为可信verification条件，不能入组或issue；不按grant_前缀猜分类，不塞普通scopes让旧字面检查通过。managed要求可信proof与全部action合取，合法read通过及伪造拒绝均为必需向量。非空requires保留canonical context@index0；mode选择使用RFC唯一模型，输入解析为一次owned snapshot供选择和Core共同消费。新requires为{all:[]}且无select时保持contextless；旧数组只按RFC旧格式读取。

全registry的26源单元进行纯元数据迁移以闭合格式，不扩大14 active单元的物化/签发/交付集合。旧格式只legacy，不能加载managed；未知/重复ID、非法分类或目录不兼容使策略整体无效，删除/重命名走兼容审查。

### resources [R05 资源类型与范围]

- [ ] **R05**：首版仅FileSelector，按路径段证明exact/subtree；可信Provider绑定root身份，host绝对路径、drive、UNC/设备路径不得直接作授权URI。

| 类型 | 边界/理由 |
|---|---|
| 文件 | 受管scheme、resourceDomain/rootId、canonical URI、exact/subtree；appfile只读/datafile限根/osfile显式grant保持 |
| 网络/设备/密钥等 | 后续获批typed selector与各自DNS/重定向/设备身份合同后扩展，不能靠字符串kind开放 |
| 无资源动作 | 显式模块级合同，不伪造万能global URI/文件根套用R1 |

跨模块组可组织已有动作；FileSelector默认只投影目录unit为filesystem的action，空投影INVALID_ARG。SQLite受控Native仅按[数据库宿主规格](../../database/spec/0001-database-trusted-native-host.md)接入exact URI，不产生filesystem权限。unit不按ID前缀猜测，组合不产生跨unit resource引用；对象rename/替换语义由规格0002负责。

### domains [R12 authority域与多实例]

- [ ] **R12**：域为物理Runtime incarnation+内部authority身份；owner.domain仅资源域，不重编码Token32。

独立WASM默认分域，Native跨DLL只有回同一Runtime owner才同域。共享policy源可作明确逐域投影，grant/generation/commit仍由各域原R1掌权。无共同fence只逐域applied/failed/unknown，不循环调用冒充同时撤权。

严格全应用原子须把敏感I/O收束同一已验收保护authority并验认证映射；不能远端许可后guest本地I/O。会话/实例身份无法确认fail closed，但网络分区不保证另一独立域立即撤销。跨域撤权时限须另验租约/时钟/断连，不先承诺。

## interfaces [接口定义]
> 要求：定义对外接口的输入、输出、错误码与约束条件。

### identity [R04 身份与请求绑定]

- [ ] **R04**：Principal来自可信宿主接受的认证通道；guest参数只能作请求，不能直接转管理输入。

Principal字段：`issuer,audience,applicationId,subjectId,tenantId:string|null,sessionId,authenticatedAtMs:u64str,validUntilMs:u64str`。首版只接受有限会话，工作负载亦由宿主发行；必需字段非空，authenticatedAt<=当前可信时间<validUntil。issuer/audience、认证时效/撤销接入由规格0002冻结；Runtime fence不远程查询身份。

| 输入/事件 | 规则与理由 |
|---|---|
| app/tenant/subject请求 | 先由宿主验证，JSON本身不是claims凭证 |
| PID/进程名/SID/UID/origin | 仅平台证据，不能单独建立可信issuer |
| requestId、owner/grant token | 追踪/能力引用，不替代业务认证 |
| 会话撤销/用户禁用 | 认证源通知宿主使关联owner/grant失活；通知前受有限认证/授权时效限制 |
| tenant/session切换 | 新可信关联与独立owner，不改共享Context全局tenant |

每请求核对与owner的可信会话关联；认证源或新鲜事实不可确认时停止新授权，不延长旧会话。

### r1Mapping [R08 R1接入与管理分权]

- [ ] **R08**：显式managed一次激活后才发布Token32；不先暴露未受管authority再切换。

七ABI签名、route常量、proofKind和通用输出合同引用RFC-0035；本文只冻结数据/行为。Bootstrap为`schemaVersion:'1',profileId,targetId,policyEpoch,managerEpoch,limits,initialSnapshot`，domain/incarnation由Runtime产生，initialSnapshot恢复资格由规格0002私有proof验证。ManagedOwnerInput为`schemaVersion:'1',principal:Principal,resourceDomain,maximumContexts:u64str`；输入期借用，Runtime复制必要值至原OwnerState。

| 状态/入口 | 规则与理由 |
|---|---|
| 未受管R1 fixture | 原owner/issue/Context/生命周期不改义，仅私有测试入口，不作生产fallback |
| 强保护managed Bind | 原AuthorityState、policy、limits、私有proof一次建立后发布Token32，无激活窗口；无proof -5 |
| 生产profile | 强保护配置固定managed_r1，旧Bind -5，guest不能选unmanaged |
| 激活失败 | 不发布authority/owner/token，out不变（短buffer例外） |
| 运行中 | 不换target/epoch/profile/mode/limits/Provider/bootstrap或不兼容目录；须新实例 |
| 原owner_create_v1 | managed下token形状后-9，自报subject不能建Principal |
| managed owner create | 仅可信管理通道，复制已核验Principal和值域/额度至原OwnerState，owner不授权 |
| 原grant_issue_v1 | managed全部走同evaluator/root/expiry/来源，无直接调用或wrapper旁路 |
| 原verified_context_bind_v1 | 验同grant/Principal/总cap，引用同一GrantState，不另发Context能力 |

所有有Context生成entry先check route再全部requires：legacy拒managed，managed拒legacy JSON/未受管Verified；contextless不加Context。旧合法legacy/R1 ABI及expiry0原义保持，私有fixture不得作为生产fallback。

trusted-application新增创建入口由RFC-0035/规格0002冻结配置，原子准备OFSL-owned Provider/root与同一managed authority，返回原Token32，沿authority_shutdown统一关闭。它与强保护入口使用同一内部policy/limits/来源；首批new_volatile_epoch由Runtime CSPRNG生成policyEpoch/managerEpoch并绑定编译目录的空rev1快照，caller不供epoch/snapshot；不保存/恢复，D03真实store未准入则required/blocked；全Native/胶水属TCB，不声称阻止同SID/同进程恶意代码。强保护managed bind未证明仍-5，trusted-app的TCB边界须具体批准，不能称isolated-guest。

policy管理与业务入口隔离，guest不持authority管理token；管理权来自保护控制通道，不是组内admin字符串。route仅验类别/存活；verification在原Registry锁内验managed Owner/Grant/Context、generation、绝对+单调期限、会话与root关联，只接受编译时proof allowlist，不探测对象存在或替代具体URI的begin/commit。

### issuance [R09 签发与输出原子性]

- [ ] **R09**：同快照求值、同fence签发；来源/索引/输出全部预留后才发布原token/Context。

URI/scopes/expiry都是申请，部分不能授权即整体拒绝，不改根、剔scope或截期限。scopes非空、互异且全assignable_action，未知/verification为INVALID_ARG。probe/短buffer无签发/扣额，沿RFC仅写length；其余非OK输出不变。

每action按binding ID顺序选一项完整覆盖请求范围及整个期限的allow，不拼多个子树成宽树；不同action可不同binding。原GrantState私有来源为`issuedPolicyRevision`、逐action `{actionId,bindingId,bindingRevision,groupId,groupRevision}`、可信rootId、Principal/域关联和单调deadline，与token一次发布；来源索引只引用原GrantState，不增第二存活状态。

锁外求值后入fence重验policy revision、身份/owner/root及mutation sequence；漂移BUSY，Runtime内部自动重试0次。失败不残留token/来源/索引占位。范围、动作和期限不得超过使用allow、身份、profile及系统准入交集。

## principles [设计原则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### evaluation [R06 完整求值与范围覆盖]

- [ ] **R06**：完整Binding求值，默认拒绝、deny优先；解析、条件、证明失败或预算耗尽不能返回allow。

| 判定 | 必需条件 |
|---|---|
| 身份/声明 | Principal/会话、owner、authority/实例/root匹配，所有requires/mode/资源leg明确 |
| Allow | 对每action完整覆盖exact/subtree及整个期限，不产生动作×资源笛卡尔积 |
| Deny | 同action/typed域/root范围无有效deny相交；关系不明拒绝 |
| 活性/支持性 | grant/owner/Context/实例/Provider、expiry/generation及operation capability有效 |

allow A subtree、deny A/private read时，覆盖A的read grant整体-9；明确exact A/public仅完整证明时允许。read@A与write@B不能得write@A/read@B。不同root/domain/kind不能靠URI前缀比较，不发行宽grant只检查根。

条件仅限不可变可信事实及明确期限；无发布事件即可变义的脚本、远端查询、环境谓词不准入。定时deny须另冻结截期限/同fence失活，首版不开放。

### confidentiality [R07 枚举与存在性]

- [ ] **R07**：list/stat/exists数据可见性由D07冻结，拒绝不得通过错误、日志或部分输出泄露。

list不等于read；名称/类型/大小分别按声明与获批合同。首版不做过滤枚举：读取成员前按策略覆盖证明全部可能输出可披露，否则统一拒绝且无结果；不能因实际隐藏条目存在与否改变成功/拒绝，不能先流出再拒绝。过滤需另定稳定分页与测试。

exists/stat先验可见性再判定，未授权不能借not-found/permission差异探测存在。公开可区分参数/拒绝/unsupported，私有存在性只向获准方返回。旧API保持原合同，强保密仅已准入新route。

## relations [系统关系]
> 要求：说明本规格与相邻系统、运行时依赖或 Trust Loop 等协作关系。可用表格列出依赖类型与边界；禁止与 architecture 槽位重复整段技术拓扑。

### lifetime [R13 Context复用、额度与关闭]

- [ ] **R13**：Context仅缓存同一可信关联，不缓存永久allow；每次敏感提交仍验活性/generation。

键至少含issuer/audience/app/subject/tenant/session、owner/grant/generation/实例，可用不可混淆内部ID，不用显示名/请求字符串。单grant单范围，多根多有界关联。

issuedContexts累计，destroy不返；默认不按HTTP请求bind。耗尽拒新bind，宿主在authority总cap内轮换新owner、切换新请求、排空旧在途、纯cleanup后终止旧owner；不得移旧资源/token或重置计数，旧owner未回收仍占额度并受轮换速率限制。

策略变化退休受影响Context，旧引用仍在R1拒绝；异步借用沿ContextLease/envelope，不长期保存借入裸指针。shutdown active→closing→closed停新业务、等票据、按原合同清理；析构仅abort/release，不隐式flush/commit。

### lockingAndAudit [R15 提交、锁序与审计]

- [ ] **R15**：锁序authority→owner→resource→Provider；authority内不取host store/policy锁、不重入、不等待另一域。Context registry先取安全lease并释放锁再入authority，禁止反向等待。

host锁外准备不可变投影，原fence校版本并持续到真实I/O/约定输出发布；慢I/O可推迟撤销，撤销完成后旧授权不能再赢，不保证瞬时取消已赢操作。参数/授权/撤销前置拒绝零敏感副作用；OS后失败可部分提交，count仅OK有效，位置不明handle停读写、保留cleanup/close，不自动重试/回滚。取消在commit前abort，已赢如实返回；不能在超时后改报零提交，不能安全给结果的同步操作先限制准入或冻结未确认合同。

审计只记非秘密主体关联、域、policy/binding版本、动作、资源别名、结果/原因；token/密钥/口令/私有路径/内容禁入日志。必达事件在副作用前预留有界槽，满则拒；外发锁外，提交后日志失败另报，不把成功I/O改报失败/零提交。

## extensionPolicy [扩展机制]
> 要求：说明契约或实现的扩展路径：允许变更的位置、PR/CI 流程、禁止行为（如运行时注入、双 SSOT）。

### publication [R10 策略发布与来源失效]

- [ ] **R10**：expectedRevision CAS、快照交换及原grant失活在同一authority fence完成。

Publication为`schemaVersion:'1',targetId,policyEpoch,managerEpoch,candidateId,operationId,operationSequence:u64str,expectedRevision:u64str,snapshot:PolicySnapshot`；snapshot.revision=expected+1，max为-6。operationId=`managerEpoch:operationSequence`，最多57 ASCII字节；同managerEpoch严格递增，仅成功推进high-water。

AppliedResult为`schemaVersion:'1',targetId,runtimeDomainId,policyEpoch,managerEpoch,candidateId,operationId,operationSequence,previousRevision,appliedRevision,invalidatedGrantCount,state:'applied'`，数值u64str，仅证明内存应用。QueryState为`schemaVersion:'1',targetId,runtimeDomainId,policyEpoch,managerEpoch,revision,authorityState:'active'|'closing',lastApplied:AppliedResult|null`；已关闭/错域-9，无token/私有资源。

| 发布变化 | 原grant终态规则 |
|---|---|
| 使用的binding/group任一安全revision改变、删除/收缩/主体约束收紧 | 整张grant失活，有替代allow亦失活，重申请重选 |
| 新增/扩展deny | 针对所有相关root/action/grant范围相交检查，包括旧快照和直接v1签发；整张相交grant失活 |
| allow扩张或deny缩小 | 旧grant绝不增加scope/root/expiry。若使用来源revision变化可保守失活；否则保持原有限grant |
| 未使用binding/无关group变化 | 不误失活其他已证明不相关grant |
| 来源不完整受管grant | 该发布相关域内保守失活；正常新签发不允许产生这种grant |
| 原未受管fixture | 不进入managed发布对象；不能挂到managed authority规避封顶 |

原AuthorityState中维护binding→grant、group→binding、Principal/root/action→grant有界索引。prepare锁外完成候选、影响数组（容量=live-grant cap）、全部索引/结果/必要审计/去重预留；锁内取快照只复制至已预留空间，不假定unordered_map.reserve消除节点分配。

首版采用私有authorityMutationSequence：prepare捕获，最终锁内相等才发布；所有issue/revoke/bind/owner关闭等目标集合变化推进它，漂移BUSY且不自动重试。sequence耗尽停止新准入/发布并要求新实例，仍允许撤权终态和纯cleanup，不能因耗尽保留权限；不拿policy revision/generation替代。

全部可能失败点结束后，最终fence核对authority/manager/epoch、expected revision、sequence及输出容量；只执行不可失败的snapshot/index交换、原grant终态、revision/high-water推进及预备输出复制。不能边扫边失活、先返token后补来源；旧shared_ptr锁外析构，resource payload不在policy publish销毁，磁盘/guest/外发日志不进fence。

R1终态为alive=false、generation推进、token退出活动表，旧Context/ticket立即观察同一状态；generation=max时永久失活并保持max，不环绕。原revoke清零/全零幂等/旧非零副本拒绝保留。

最近成功1条保留规范输入及结果：同ID/sequence/内容返原结果不重发；同ID不同内容-2；低于high-water且不在缓存内-7。新请求不复用ID；失败CAS候选rejected，新基线/新operation重新批准才可提案。响应丢失先query；query短buffer无快照租约，重查可见更新。

### persistence [R11 保存、生效与崩溃恢复]

- [ ] **R11**：首版每target一个受保护单writer控制器；保存、内存应用、耐久分别报告，不声称磁盘/跨域原子。

每次耐久转换storeRevision恰好+1且不回绕；store/Runtime一致性比对target/epoch/catalog、policy revision与候选，旧runtimeDomainId不复用为新incarnation。全部管理入口取同一保护写lease，复用宿主唯一保护策略存储，不增grant/Core/业务数据库。多writer须另获批存储CAS/lease；文件rename不能自证保护或耐久。

存储record闭合字段：`storeSchemaVersion:'1',storeRevision:u64str,targetId,policyEpoch,managerEpoch,committed,pending`。committed=`{revision,candidateId,operationId,operationSequence,approvedByRef,approvedAtMs,snapshot,appliedResult}`；pending=null或`{candidateId,operationId,operationSequence,expectedRevision,baseCandidateId,approvedByRef,approvedAtMs,snapshot,state}`，state=`prepared|applied_unknown|rejected`，数字u64str。批准引用只为非秘密审计关联，candidateId不是能力。首次未创建Runtime的初始committed须保护部署批准且appliedResult可null；其他committed须关联真实AppliedResult。

| 步骤/窗口 | 规则与失败边界 |
|---|---|
| 0 串行入口 | 验认证操作者+operationId+规范内容，同ID异内容拒绝；store committed与Runtime query一致、无pending，否则停止更新/新敏感准入 |
| 1 Prepare | 验批准/target/epoch/catalog/候选/基线，完成预留；未保存未应用 |
| 2 PREPARED | 以storeRevision及committed候选/revision作存储CAS，耐久写pending=prepared且保留旧头；确认前不调Runtime，失败/未知即停 |
| 3 Runtime CAS | publish(expectedRevision)明确拒绝/BUSY为未应用，pending记rejected；保存失败保留不明守卫；OK为该域applied、旧grant永失活 |
| 4 COMMITTED | 保存完整新头+AppliedResult、清pending并取得正式耐久确认；失败报applied_confirmation_unknown，不回滚内存/复活grant |
| 5 响应 | 分列saved/applied/durability及各域actualRevision；丢响应查Runtime+store，不盲重发 |

自动恢复只接受：已批准、完整耐久committed、无pending、target/epoch/catalog及来源可验。prepared/applied_unknown/rejected未清、损坏/截断/缺失、身份不可验或顺序不明，拒敏感Bind，不能回退更宽旧头。存储须把失败/未知与无pending区分；没有可验入口则自动恢复blocked，不用普通JSON替代。状态守卫必须耐崩溃，不能只驻内存。

管理员显式恢复先停止旧Runtime敏感准入，核实状态，使用新operation/明确候选完成协议或获批新epoch；删除pending不是恢复。重启不恢复token/grant/Context，回滚为新revision并重新授权。

反例必须成立：缩权A与宽B同基线，A PREPARED→CAS→COMMITTED；B旧基线拒绝且不得写头。旁置B无被选pending身份/恢复资格；重启只认A，A应用后COMMITTED不明则拒Bind，不回退旧宽头，不按mtime/最后写入选候选。

管理类别：`not_saved_not_applied|saved_pending_apply|apply_failed|applied|applied_confirmation_unknown`，附saved/applied/durability与actualRevision，不是新增status。跨域逐域applied/failed/unknown，无全局原子成功。取消仅在CAS前终止，已赢则如实applied；管理去重不改变R1可复制引用语义。

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### policyShapes [R03 字段与版本规则]

所有object闭合，字段必需除明确可选者。未知字段/枚举、重复key/ID、非法UTF-8/NUL/孤立surrogate、NaN/Infinity或浮点revision拒绝。`u64str`为`0`或无前导零的十进制uint64字符串；revision从1开始。数组按ID、来源按actionId稳定排序，集合不得重复；Runtime只解析和规范化一次。

| 类型 | 精确字段/取值 |
|---|---|
| PrincipalSelector | `issuer`、`audience`、`applicationId`、`subjectId`、`tenantId:string|null`精确匹配；`session:{mode:'exact',sessionId}`或`{mode:'any_authenticated'}`。无隐式通配、前缀或缺字段代表任意；null tenant只匹配无tenant |
| PermissionGroup | `id`、`revision:u64str`、`displayName`、`description`、`actions:string[]`；组不带资源/主体；actions只接目录assignable_action。display字段不参与安全判定 |
| FileSelector | `kind:'filesystem'`、`resourceDomain`、`rootId`、`uri`、`scopeKind:'exact'|'subtree'`；首版仅此kind，URI按原canonical规则，rootId由保护Provider根注册解析匹配，非caller自证 |
| PolicyBinding | `id`、`revision:u64str`、`principal:PrincipalSelector`、`groupId`、`resource:FileSelector`、`effect:'allow'|'deny'`、`validUntilMs:u64str`。无notBefore、脚本、条件表达式、递归组。binding revision含全部安全字段 |
| PolicySnapshot | `schemaVersion:'1'`、`targetId`、`policyEpoch`、`revision:u64str`、`catalog:{schemaVersion,compatibilityId}`、`groups:PermissionGroup[]`、`bindings:PolicyBinding[]`、`retiredIds:{groups:string[],bindings:string[]}` |

catalog身份与新旧格式判别引用RFC-0035 `appendix/catalogIdentity`，不生成policy自有hash。group/binding/candidate/epoch ID为小写规范UUID。安全内容变化的group/binding revision恰好+1，未变保留；显示信息不参与安全revision，但policy仍产生新revision。Binding只引用同快照group，不接受旧revision逃避缩权；删group须同批删除或改绑全部引用。

删除进入只增retiredIds，当前epoch内永不复用；满时拒新ID，压缩须明确新epoch/authority迁移。预置组只列动作，不带主体/root，也不自动取得grant_valid；目录新增动作不加入旧组。allow.validUntilMs非0；deny可0永久，否则立即生效后到期，不开放notBefore/脚本/条件表达式。deny到期不扩大旧grant；来源allow到期由grant期限限制闭合。

### expiry [R14 有效期与受信时间]

- [ ] **R14**：原R1 expires_at_ms仍Unix毫秒且0原义不变；managed首版有限租约。

默认grant请求TTL=300000ms，profile最大TTL default/hard=3600000/3600000ms，Principal会话最大3600000ms。默认仅助宿主构造请求，不替caller填缺字段。managed expiry0=-2，越min(可信当前墙钟+profile最大TTL、各使用allow.validUntil、Principal.validUntil)整体-9，不截断；过期/无可信时间拒绝。

保护宿主提供准入墙钟+计入休眠的单调elapsed；managed保存准入单调deadline，每次begin/commit同时受绝对和单调期限，以先到期为准。回拨停止新敏感准入并要求可信校准，不延长旧deadline；前跳可提前失效。单调异常/倒退拒绝，不降级墙钟；不计休眠的平台在恢复事件失活owner/grant，未验保持blocked。被控制OS/宿主不在库可防御范围；无限期例外另冻结，不由实现默认开放。

### limits [R16 输入与资源限制]

- [ ] **R16**：2026-10-23用户已批准D06并授权主代理裁定缺失字段。`limits`为必需闭合对象，表中英文键均可省略取default，显式值均为正整数u64str；未知键、重复键、0或超hard拒绝，运行中不可调大。`maxGrantTtlMs`、`maxSessionTtlMs`的default/hard均3600000，`auditRecordBytes`为1024/1024；首版快照/去重保留及原owner资源额度固定，不开放同名配置。`contextsPerOwner`累计不返。Runtime全局数量/字节上限取活跃authority冻结值的最小值；新实例使既有占用超过该最小值时在激活前返回-6，不驱逐旧实例。各键按下表顺序对应原数量/字节/速率语义，错误规则和预算计量保持。

| 项目 | default / hard |
|---|---|
| `identityBytes / uriBytes` | 256/4096；4096/16384（hard沿R1，超长-2） |
| `idBytes / displayNameBytes / descriptionBytes` | 64/256/1024；hard同值（显示不授权） |
| `policyJsonBytes / jsonDepth` | 262144/1048576；16/32（深度超限-2） |
| `groups / actionsPerGroup / bindings` | 128/64/512；hard512/256/2048 |
| `grantScopes / sourcesPerGrant` | 64/64；hard256/256（每action一来源） |
| `selectorPathSegments` | 64/256 |
| `retiredIds` | 4096/16384（只增不驱逐，满拒新ID） |
| `evaluationSteps` | 65536/1048576（每候选匹配或范围比较计1） |
| `policyWorkingBytes` | 8388608/33554432 |
| `authoritiesPerRuntime` | 8/32（原Registry共享总计） |
| `ownersPerAuthority` | 16/256（旧owner至实际回收仍占额） |
| `liveGrantsPerOwner / liveGrantsPerAuthority` | 64/1024；hard128/4096 |
| `contextsPerOwner / retainedContextsPerAuthority` | 64/1024；hard1024/4096（maximumContexts仍显式正整数且封顶） |
| `原owner固定额度 / resourcesPerAuthority` | owner原crypto64/fs128不变；authority1024/4096 |
| `ticketsPerOwner / ticketsPerAuthority` | 128/256；hard1024/4096（begin前reserve） |
| `ownerRotationsPerMinute / ownerRotationBurst` | 16/2；hard256/16（单调计时，旧owner仍计额） |
| `policyPublicationsPerSecond / policyPublicationBurst` | 1/1；hard10/4（query/probe不扣令牌） |
| snapshot/去重保留 | current+1 prepare；最近成功1条+high-water；hard同值；并发prepare -7 |
| `auditSlotsPerAuthority` | 256/4096；每条1024B（副作用前reserve） |
| `managementResultBytes` | 4096/4096（无grant明细，短buffer-3） |
| `managedBytesPerRuntime` | 67108864/268435456 |

数量/字节/步骤/速率耗尽为-6；默认规模覆盖有限平面组和多根会话，hard限制有界索引。数量hard不保证同时可达，字节账户优先。policy预算计入current/candidate/解析临时/规范字符串/来源/索引/准备数组/retired IDs；Runtime总预算另计原令牌表、resource payload、Context，不含guest buffer与Provider外部OS资源。实际Native/WASM峰值须校准，不默默提高额度或原crypto64/fs128。

所有上限在副作用/输出前检查，非法UTF-8/NUL、重复键、未知枚举、整数/乘加溢出明确拒绝，异常不跨ABI。累计Context不因destroy返还，其他字节reserve在失败/释放时返还。

| 既有status | managed触发 |
|---|---|
| -1 NULL_PTR | 必需指针空，RFC允许probe除外 |
| -2 INVALID_ARG | schema/分类/编码/形状/配置、同operation异内容、managed0期限 |
| -3 BUFFER_TOO_SMALL | 输入/身份通过但容量不足，仅写length，零签发/发布/扣额 |
| -4 NOT_INITIALIZED | 必需目录/内部配置未初始化，不替代权限拒绝 |
| -5 NOT_SUPPORTED | 无合格bootstrap/Provider/kind/持久化能力，副作用前拒绝 |
| -6 RESOURCE_EXHAUSTED | 数量/字节/步骤/速率/审计/代次预算及bad_alloc |
| -7 BUSY | CAS/sequence冲突、重入、并发prepare、关闭中、旧管理sequence |
| -9 PERMISSION_DENIED | 无allow/deny相交、身份/域/活性/期限/proof/route拒绝、managed旧owner入口 |
| -999 INTERNAL | 其余异常沿statusFromException，不跨ABI |

policy签发/发布非OK（短buffer length例外）不改输出/快照/grant；文件OS I/O后错误的部分提交不套用该零发布规则。

### contractVectors [合同反例与有效向量]

以下复用规格0003编号，均为未运行预期；Native/WASM用同一C++路径，JS不重写求值器。

| 编号 | 输入与关键观测 |
|---|---|
| T01/T20 | 组/issue含grant_valid -2；伪造proof/错route -9且无Provider调用；合法managed read通过；旧合法legacy保持 |
| T02/T04/T05 | read@A/write@B不串权；A subtree含private deny拒宽grant；exact public可过；来源缩权整grant失活，无关grant保持 |
| T03 | 同subject异issuer/aud/app/tenant/session、managed旧owner入口拒，无owner/grant副作用 |
| T06/T08 | 同基线至多一CAS成功；prepare后issue使sequence漂移-7且零部分失活；直接v1不能绕deny |
| T07/T19 | 解析/索引/来源/审计/输出逐预留失败、hard±1与revision/sequence/generation max；无半发布，耗尽撤权仍终态 |
| T09/T21 | 发布先赢零敏感提交；commit先赢暂停真实Provider，发布等待；回调重入-7，无锁反转；OS失败如实部分提交 |
| T10/T12/T13 | 撤权旧Context/handle拒业务但纯cleanup可用；累计bind/destroy及轮换/多authority不可绕总cap，不UAF |
| T11 | PREPARED/CAS/COMMITTED各窗口实际重启；缩权A赢宽B输，B不能恢复；pending/损坏/不明拒Bind，旧token拒 |
| T14/T15 | managed0 -2、越session/allow -9；时钟跳变/休眠不延长；短buffer零额度；同操作重放不重发，异内容-2、旧sequence-7 |
| T22 | 两真实域一applied一断连，逐域unknown，不报全局原子 |

平台/Provider及正式门禁仍按规格0002/0003与Plan0049，表中预期不作验收记录。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/catalog: 权限唯一来源DSL/IDL并区分可分配动作与可信验证条件; bind=feature/policy-model
- policy/binding: 按完整绑定匹配且发行整个grant范围不穿越deny，不产生动作资源笛卡尔积; bind=feature/policy-model
- policy/identity: subject和tenant来自可信认证映射，token/requestId不替代身份; bind=feature/identity-lifetime
- policy/atomic: 同域来源失活与policy发布同fence，跨域逐域报告; bind=feature/publication
- policy/persistence: 单writer PREPARED与内存CAS及COMMITTED分别报告，失败不明拒恢复，重启不恢复活动token; bind=feature/publication
- policy/lifetime: 单grant Context、有界复用、累计预算不返还、owner轮换不转移旧资源; bind=feature/identity-lifetime
- policy/commit: 真实I/O与撤销共仲裁，纯清理无隐式flush，日志失败不伪造零提交; bind=feature/publication
- policy/proposal: 已批D01/D02、D03内存部分/D06与首批可信应用/R2按原RFC合同实施；持久恢复及其他未批公共面保持待裁定，不从当前切片扩大授权; bind=feature/policy-model,feature/publication,feature/identity-lifetime

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/policy-model: partial: 目录、组及typed范围约束已在现Runtime实现并定向验证；全规格与其他授权形态未闭合; type=code; files=cpp/runtime/ofsn_authority.cpp; tests=tests/runtime/authorityContract.test.mjs
- feature/publication: partial: 内存CAS、来源失活、同fence与有界审计已实现；持久存储/恢复仍required且blocked; type=code; files=cpp/runtime/ofsn_authority_state.hpp,cpp/runtime/ofsn_authority_operations.cpp; tests=tests/runtime/authorityContract.test.mjs
- feature/identity-lifetime: partial: 有限租约、Context复用、资源绑定与预算双轨定向通过；系统休眠及全部边界门禁仍保留; type=code; files=cpp/runtime/ofsn_context.cpp,packages/ofsl-runtime/src/index.js; tests=tests/runtime/check-ofsl-runtime.mjs

现存测试为新增用例的接入锚点，不代表新增需求已覆盖。

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/implementation-pending: pending: 本规格尚未实施，真实安全和产品测试未运行; covers=policy/proposal,policy/catalog,policy/binding,policy/identity,policy/atomic,policy/persistence,policy/lifetime,policy/commit; reviewed=主控; datetime=2026-10-23T05:15:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

已批准的内存易失切片已实现并通过Native/WASM定向；全规格仍partial。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

维持原authority内目录、发布、来源、有限租约与预算，按Plan0049接入当前七接口；工程及全新候选结果统一见Plan0045受管记录。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

D01/D02、D03内存CAS/来源失活与D06已按原条目批准实施；26源IR2.1/IDL2.1.0及active14/ofstd目录沿唯一生成链落地。原Runtime内有界审计环、锁外drain、Context/资源绑定、租约与预算已完成双轨定向，公开verified OfslContext及真实七接口消费成功。证据在temp/p49-development-20261023/resumed-runtime、resumed-seven、resumed-managed-context。持久存储/恢复、系统sleep/BFCache、复合资源、强隔离及其余required平台仍未闭合；不把当前切片当全部T01–T24或正式release完成。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 2026-10-23 0.1.0 内容修订：G0具体模型、managed分流、来源/CAS、单writer恢复及有限TTL/配额草案，待批未实施。
- 2026-10-23 0.1.0：由完整方案细化R01-R16，建立原R1复用与新增合同裁定边界。
