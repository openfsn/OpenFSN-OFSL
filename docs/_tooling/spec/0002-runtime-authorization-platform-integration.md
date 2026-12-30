---
id: ofsl-runtime-authorization-platform-integration
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: draft
module: _tooling
version: "0.1.0"
datetime: "2026-10-23T05:15:00+08:00"
---

# title [OFSL授权体系在可信宿主、文件资源、六类平台及原编译交付链中的接入实施详细规格]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

定义A路线保护宿主、平台资源准入、Web身份映射、文件复合操作及Native/WASM/SDK接入，避免把普通库检查当作真实隔离。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| parent | 父级文档与对应可追踪条目 |
| overview | 概述与对应可追踪条目 |
| scope | 范围与边界与对应可追踪条目 |
| requirements | 需求定义与对应可追踪条目 |
| architecture | 技术架构与对应可追踪条目 |
| interfaces | 接口定义与对应可追踪条目 |
| principles | 设计原则与对应可追踪条目 |
| relations | 系统关系与对应可追踪条目 |
| extensionPolicy | 扩展机制与对应可追踪条目 |
| appendix | 附录与对应可追踪条目 |
| structuredRules | 约束规则与对应可追踪条目 |
| featureList | 功能清单与对应可追踪条目 |
| acceptanceRecords | 验收记录与对应可追踪条目 |
| currentStatus | 当前状态与对应可追踪条目 |
| versionHistory | 版本记录与对应可追踪条目 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Runtime授权体系开发计划0049](../plan/0049-runtime-authorization-system-development-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

落实职责独立、实现集中、SDK统一使用、宿主按需部署的授权体系。采用iOS式可信身份/默认沙箱/显式资源授予为逻辑基础，结合Linux式最小进程权力和对象句柄落实实际访问；策略语义在规格0001集中定义。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

RFC-0031已选A：唯一OFSL authority嵌入受保护可信宿主，认证启动，fence持续到同服务Provider完成。B专用全局授权服务未选。当前仅R1进程内功能和部分本机公开消费证据，生产Bind仍NOT_SUPPORTED；Android/iOS正式目标与真实宿主安全仍需准入。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

平台Provider、Runtime、Compiler/Generator、SDK、文件模块、构建和安全验收维护者。每个平台先冻结profile再实现，不从其他OS推断保护能力。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖Windows、Linux、macOS、Android、iOS、Browser/WASM，保留Web服务使用场景。允许同一Core搭配不同宿主I/O Provider；不建立第二Core/权限表/manifest/SDK执行链。网络/设备等扩展资源保留为合同扩展项，首批以filesystem验证整个授权链。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

| 层级 | 职责与调用方向 |
|---|---|
| 受限DSL→IR单次Verify→IDL→Generator | 表达权限/资源角色，机械生成目录与公开包装 |
| SDK/C ABI→同一Core | 传递所属实例Context与不透明资源，维持跨语言一致性 |
| Core/envelope→Runtime authority→Provider | 验证存活与授权，仲裁直到真实I/O/输出发布 |
| 业务鉴权→可信宿主 | 提供经验证的身份事实，宿主管理绑定与请求owner映射 |
| Provider→OS/浏览器 | 使用私有真实句柄/授权资源，平台差异不得变成业务状态机 |

所有Provider由OFSL实现、测试和打包。不能要求应用写底层adapter作为安全闭环的替代，也不能让guest运行中替换Provider。OFSTD遵守Foundation leaf与Context分层，Runtime不能反向调用生成OFSTD SDK。

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### profiles [P01 安全与能力profile]

- [ ] **P01**：每个平台分别声明可信应用内部、isolated-guest、用户选择资源三类使用场景的支持范围。

| profile | 前提 | 可以承诺 | 无法据此承诺 |
|---|---|---|---|
| trusted-application | 应用Native代码及Browser宿主胶水属于可信计算基；具体新增公开入口见待批准RFC0035 | 权限规则执行、资源生命周期与错误一致性 | 阻止同进程恶意Native代码或同用户OS攻击；不得据此声称isolated-guest |
| isolated-guest | OS或已验收执行引擎隔离，敏感I/O只能经受控宿主 | 对实际guest形态执行强边界 | 仅进程内检查/独立WASM内存即可隔离所有脚本 |
| user-selected-resource | 平台合法选择/授予资源，宿主持有能力 | OFSL授权与系统资源准入共同约束 | 任意后台访问、全部Provider支持seek/atomic |

profile不是可由guest传入的安全级别字符串。可信宿主按实际配置/能力选择并对外只读报告。请求需要的保证无法实现时，在副作用前返回unsupported；不能默默降低profile。unsupported代表该能力尚未准入，不代表对应required平台工作已经完成。

### webService [P03 Web服务身份接入]

- [ ] **P03**：Web请求身份通过已验证业务会话映射到Principal和owner，不为每个用户创建OS账号或修改进程身份。

| 阶段 | 责任与行为 |
|---|---|
| 服务启动 | 可信宿主固定authority/Provider/策略上限，OS权限只给实际需要的资源 |
| 业务认证 | 应用验证登录/会话/租户关系，声明issuer/audience和认证有效期 |
| 可信映射 | 宿主验证认证源，把subject/tenant/session绑定资源域与owner |
| 授权申请 | Runtime对具体资源/动作求值，签发最小grant |
| 请求执行 | SDK包装；每个敏感操作在真实I/O前重验 |
| 权限变化 | 业务成员关系变化通过受管绑定更新或owner失活接入同一authority |
| 会话关闭 | 停止新业务、等待在途、纯清理；不会把旧owner移交另一用户 |

资源根由可信部署配置映射到tenant，不由URL参数拼接任意host path。服务进程本来有OS权限不等于当前用户有业务权限。请求可复用同一有效授权关系的Context，但每次必须验证请求会话对应的Principal；authority/owner令牌不作为可发给HTTP客户端的登录token。

### errorsAndDiscovery [P14 能力、错误与交互]

- [ ] **P14**：在不泄露私有资源的前提下报告profile/Provider能力与结构化失败原因，能力查询不等于授权。

权限拒绝、平台不支持、无合格宿主、资源耗尽、关闭/忙、参数非法、版本不兼容分别映射既有status及获批诊断字段。新增全局错误码先RFC。Provider能力是由可信配置/运行时检测得到的只读事实，guest输入不能改变能力；静态能力报告不能绕过实际操作时的对象/权限校验。

用户授权交互由宿主显式发起；服务端管理员预配置无需GUI，移动picker只能在平台允许的交互上下文使用。未授权操作先拒绝，不能通过“尝试I/O失败再请求权限”产生探测或副作用。

## architecture [技术架构]
> 要求：给出结构视图：模块划分、数据流转、信任边界。可用文字描述或列表代替图示。

### bootstrap [P02 可信启动与A路线]

- [ ] **P02**：建立真实保护宿主启动与认证通道，身份与授权状态仍由现有R1 authority掌握。下表B0-B5约束原强保护profile；可信应用内部使用的新增入口与有限声称由RFC0035单独裁定，不能用profile字符串绕过本表。

| 顺序 | 输入/操作 | 成功条件与失败结果 |
|---|---|---|
| B0 固定运行体 | OFSL拥有的受保护宿主及其平台配置 | 程序、配置、私有句柄、IPC和根资源受OS/执行引擎保护 |
| B1 认证启动 | 平台实际创建的受保护启动通道/调用身份 | 绑定实际启动实例、issuer/audience和运行时身份；自报值不能替代 |
| B2 注册Provider | 已准入实现、私有根对象/资源能力 | 模块创建前固定路由；运行中替换拒绝 |
| B3 激活authority | 已认证宿主、受管模式、已批准策略和额度 | 只能走正式bootstrap；缺证明时生产Bind保持NOT_SUPPORTED |
| B4 接受请求 | 已验证会话/平台调用关联 | owner和实际调用方匹配，跨租户/应用/实例拒绝 |
| B5 终止 | 断连/实例关闭/身份失效 | 拒绝新请求，按合同排空和纯回收，旧token不恢复 |

D05须记录每个平台真实协议、认证信息的来源/验证点、重放防护、连接生命周期、消息大小、请求顺序、资源ownership与失联状态。若采用启动密钥或握手挑战，必须由受保护通道产生和保管，不能把硬编码密钥、环境变量、guest回调或公开JSON作为信任根。

普通PID/SID/UID、可复制二进制或同origin字符串本身不构成启动证明。保护边界必须让伪造宿主即使加载同一库也无法读取真实受保护资源。平台账号/ACL/AppContainer/sandbox配置的安装和变更不由库加载自动执行；部署任务另有明确授权与回滚范围。

### objectBinding [P04 路径、根与已打开对象]

- [ ] **P04**：D07明确路径授权和已打开对象授权的关系，Provider同时维护可信root identity、授权URI与实际对象身份。

| 情形 | 拟议首版语义与限制 |
|---|---|
| 新打开/新定位 | 依据当前策略的URI范围，在可信root handle下解析真实目标，禁止检查后用任意绝对路径重开 |
| 已开资源 | 绑定打开时验证的真实对象、owner、root域及授权URI；调用方不能换URI将旧handle移植到另一root |
| 同路径替换为另一文件 | 新打开重新校验；旧handle不能被偷偷重定向到新对象 |
| 对象rename/move | 不因字符串变动自动获得新范围。跨授权根/资源域转移须显式双端合同；首版未支持时拒绝 |
| 已授权对象的路径变化 | D07首批已选保持已打开对象能力并持续受原grant/owner/root约束，rename不产生新URI权限；依据RFC0035本轮范围内裁定实施。跨域转移与离开目录即时失效不由普通FD存活证明 |
| root被替换/卸载/Provider断开 | 不能只比较URI字符串；发现身份失效则停止I/O，纯cleanup另行处理 |
| 外部主体修改目录结构 | 平台保护须限制不可信主体干预；不能证明范围语义的Provider不准入相应profile |

2026-10-23用户授权主代理在任务书范围内自行择优裁定，首批已选已开handle固定对象身份且持续受原grant/策略约束；禁止把rename视为授权转移。若业务要求“离开原目录立即撤权”，必须另有可验证的位置约束/变更仲裁，本次七API不追加该目标。

Windows大小写/ADS/设备路径/重解析点、Linux符号链接/hardlink/挂载穿越与目录交换分别测试。canonical URI检查只解决逻辑格式，不替代OS对象解析与竞态隔离。系统ACL变化不必然撤销已打开FD；OFSL自己的撤销仍靠逐操作grant仲裁。

### trustedApplicationDraft [G0新增可信应用入口提案，待批准]

[RFC0035](../../rfc/RFC-0035-managed-authorization-policy-and-trusted-host-profiles.md)统一定义新增公共入口和精确配置；2026-10-23已按用户自主裁定授权选定本节Windows可信应用与Browser MEMFS易失首批，强隔离及持久恢复门保留。本节仅规定平台映射，不复制第二份ABI/策略schema；实际执行证据另记，文件R2仍由Plan0005实施。

| 提案范围 | 必须实现及验收的行为 | 声称上限 |
|---|---|---|
| 正式初始化 | OFSL-owned Provider实际固定root与实例，原子建立同一managed authority；失败清本次准备，现authority shutdown排空后关闭Provider/root | 不接受guest直接转发配置、Provider回调或trusted布尔；Native调用者/Browser胶水本身属于TCB，配置不认证善意 |
| Windows Native | 实际root handle及volume/object identity；URI映射与根锚定打开，旧handle不被同路径替换重定向；真实定位、r/w、撤销与失败向量 | 不修改账号/ACL/服务，不声称防同SID或恶意进程内代码隔离；原强保护profile仍须原门 |
| Browser首批候选 | 所属WASM的真实Emscripten MEMFS易失VFS；2026-10-23本机当前准入限定Windows Chromium 151，已有实物151.0.7922.34，拒Node与未准入engine/OS，其他Browser目标仍required。独立墙钟与原performance.now单调源，pagehide/freeze/hidden沿原authority fence终态失活，不恢复旧epoch | 满足未知URI同步七API的同次运行需求，不承诺跨刷新持久化。平台检测只选择已核实现，JS仍属TCB，不是身份或强隔离证明；实际Browser公开消费、时钟故障负例及系统休眠实测分别记录，不以源码核对代签全部T14。 |
| Browser持久化 | OPFS首次目录/文件/access handle打开仍为异步；仅预打开集合不满足任意URI同步七API | 未准入保持blocked；不引入未经批准SAB/JSPI/第二Runtime，不降低OFSC required |
| 策略生命周期 | 首批初始化仅new_volatile_epoch，Runtime生成新epoch与空策略，再走统一policy publish；旧token不恢复 | 持久存储/自动恢复须真实D03存储合同与实现，仍required且blocked，不把内存CAS称持久闭环 |

已有公开入口未因此开放；本提案、厂商文档和功能夹具均不代替真实平台或public-only consumer验收。六平台与isolated-guest目标全部保留。
## interfaces [接口定义]
> 要求：定义对外接口的输入、输出、错误码与约束条件。

### ioProtocol [P05 单资源I/O与结果]

- [ ] **P05**：沿RFC-0031 begin→prepare→commit→发布顺序接入R2，维持旧接口原义。

begin验证Context/handle/owner/实例和声明，prepare预留slot/输入输出空间并安全锚定目标；此时不得truncate/create/write或向guest交付敏感bytes。commit在同一authority fence重验身份/owner/URI/动作/expiry/generation/Provider存活，持续到真实I/O与不可失败结果发布。

只有成功才发布有效数据/计数/句柄，短写沿OK+count语义。按用户已批准修订，参数/授权/撤销前置拒绝零副作用；进入系统I/O后如实报错并允许可能部分提交，失败count无效，位置不明的句柄停止后续读写但保留纯cleanup及鉴权close；不自动重试、回滚或补偿删除/回写。此修订不降低真实Provider、根对象与同fence准入要求，复合copy/move另按其合同。

对网络/云Provider异步工作、系统文件协调、用户弹窗或无限等待，不得直接放进当前同步commit回调。必须先定义可适用的有界准备/提交协议和取消/断连结果，不能证明时拒绝相应operation profile。授权交互由宿主显式发起，正常有效授权逐次静默重验，不重复弹窗。

已授权但系统资源准入失效时返回适用错误并失活相关绑定；平台撤销可观察性和时延须明确，不能把Linux权限位更新等同于既有FD即时失效。OS许可只能限制OFSL，不能扩大OFSL grant。

### compound [P06 复合资源授权]

- [ ] **P06**：新增同域复合授权route，保留每个leg角色及grant来源；不能把R1单grant Context冒充多资源能力。

| 操作 | 需要的授权与绑定 |
|---|---|
| copy | 源读取、目标创建/写入及DSL另外要求的copy动作；按D04/D07冻结覆写等条件 |
| move | 源侧移动/删除、目标侧创建及DSL move/cross-scheme条件；不能从copy权限推导move |
| replace/overwrite | 目标原对象与目录角色均按批准合同验证；不可因拥有目录list就覆盖 |
| 跨scheme | 每一侧Provider/资源范围分别准入，不能隐式复制后删除当原子移动 |

首版复合请求的所有leg必须属于同一authority、同一契约unit/实例及允许的同owner资源域组合。不同资源域不等于不同authority，但需要完整绑定；跨owner/tenant/authority转移在专门合同批准前拒绝。

复合ticket在同一fence一次重验所有leg和操作requires。失败不交付敏感输出或执行任何受保护leg。授权原子性不等于文件事务原子性；真实copy/move的部分失败与回滚能力由Provider准入证明。不能简单循环多个begin/commit后宣称整次原子。

D04必须明确新入口的context@index0、owner、每leg的受控授权引用/资源角色、输出和错误；原签名保持，增补route通过正式DSL/共享Runtime合同生成。禁止跨WASM传多个Context指针、把token塞JSON或放大到公共祖先root。具体公共名字在获批契约冻结，不以本文概念名当现有API。

## principles [设计原则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### android [P10 Android]

- [ ] **P10**：在现有构建链准入Android NDK/JNI/CMake与打包，在真机验证UID/SELinux、认证调用和SAF资源。

Android app UID与系统sandbox提供应用边界；Binder身份验证只在真实事务和已批准协议中使用。同app Native插件通常共享应用主体，不能据此宣称插件隔离。需要isolated-guest时必须明确实际可用的隔离进程/执行引擎、权限和消息映射；没有该机制则不开放该profile。

SAF/ContentResolver的URI和授权由可信宿主保管，不把content URI转换成不受控host path。读/写Provider可返回pipe或socket，不能默认支持seek、truncate、并发随机访问或原子替换。每项capability按实际Provider确认，并记录临时/持久URI授权、系统撤销、Provider死亡、应用重启和后台生命周期行为。

交付包括确切ABI架构、最低API级别、工具链版本、JNI边界、Native库依赖闭包、样例宿主与真机结果；这些值由G0-P固定，不能由AI用本机桌面配置猜测。

### ios [P11 iOS]

- [ ] **P11**：准入iOS构建/ObjC++桥接/应用宿主，在真机验证签名sandbox、系统picker和security-scoped资源生命周期。

iOS逻辑基础是可信应用身份、sandbox与显式能力。App Groups允许共享容器，不是业务角色或插件隔离。系统extension是受系统管理的特定模型，不允许把它泛化为任意第三方daemon或按guest创建OS用户。

外部目录/文件由系统选择流程取得受限资源引用，Provider管理start/stop访问与文件协调生命周期。云端/占位文件、协调等待、下载/断连不提供通用seek/atomic保证；准入前须验证各operation。系统授权仍有效时正常调用不重复弹窗，授权失效/重新选择由宿主处理。

同进程不可信Native插件无法靠OFSL检查隔离。使用WASM guest时须验实际可信引擎、导入面和资源通道，不从“使用WASM”推断已安全。真机、模拟器、编译成功分别报告；缺真机不签发移动安全通过。

### browser [P12 Browser/WASM]

- [ ] **P12**：验证origin/分区/宿主通道与存储权限边界，维护multi-WASM实例所有权。

不同WASM实例拥有独立线性内存，Context/owner/resource不得跨实例传指针。可信宿主保管平台文件/OPFS等真实资源能力，guest仅通过批准通道操作。若guest脚本与宿主共享可直接访问受保护存储的origin，普通WASM检查无法构成不可绕过边界；须采用已批准的真实origin/storage隔离或相应受控执行环境。

测试同origin脚本直读OPFS、跨origin/错误消息来源、伪造session、旧实例重放、宿主断开和Provider替换。缓存模块被多个消费者使用时，授权Context和owner不能因共享实例而串主体；teardown沿原资源生命周期合同。 当前Windows Chromium时钟准入依据：本地Emscripten 6.0.1的libwasi clock_time_get沿libcore emscripten_get_now调用performance.now；[对应Chromium版本Performance::now](https://raw.githubusercontent.com/chromium/chromium/151.0.7922.34/third_party/blink/renderer/core/timing/performance.cc)使用TimeTicks，[Windows实现](https://raw.githubusercontent.com/chromium/chromium/151.0.7922.34/base/time/time_win.cc)选QPC或timeGetTime；[Microsoft QPC合同](https://learn.microsoft.com/en-us/windows/win32/sysinfo/acquiring-high-resolution-time-stamps)明确计入休眠。此为实现准入依据，不能改写为已做整机休眠验收。

## relations [系统关系]
> 要求：说明本规格与相邻系统、运行时依赖或 Trust Loop 等协作关系。可用表格列出依赖类型与边界；禁止与 architecture 槽位重复整段技术拓扑。

### linux [P07 Linux]

- [ ] **P07**：实现Linux可信宿主与Provider，分别证明服务身份保护、受限资源解析和guest不能绕过；D05 Linux Native启动与隔离唯一具体协议见[规格0004](0004-runtime-authorization-linux-startup-and-isolation.md)。

采用实际受保护的服务身份与目录/IPC权限，trusted application可直接嵌入同一Runtime；isolated guest需要独立受限执行域。root目录FD和受约束相对解析用于稳定对象锚定。`openat2`等机制须检查真实内核/API支持，不能只检查头文件能编译。

Landlock、namespace、seccomp可作为经批准的纵深防护，具体依赖/最低版本在G0-P固定；缺少某机制时只有另一条已验收且语义等价的显式Provider可用，禁止捕获错误后自动回退到普通路径。Linux capabilities是进程/线程特权拆分，不是OFSL对象grant；UID/GID/ACL不是业务租户系统。

验收包括同UID进程、先打开FD、symlink/hardlink、目录交换、挂载点、root替换、权限位变化、受保护IPC与撤销后已有handle。任何需要新系统账号/权限变更的操作由有授权的部署步骤执行，开发测试不自动改宿主系统。

### windows [P08 Windows]

- [ ] **P08**：实现Windows保护宿主、实际调用认证、root/对象handle关联与同SID攻击验收。

通过受保护主体、对象DACL、认证IPC及实际需要的受限进程/AppContainer配置落实边界。公开SDK只持OFSL不透明引用，真实OS handle保留在受保护宿主。调用者SID/PID是证据组成部分，不能代替可信启动关系。

必须测试未授权进程连接端点、复制令牌/handle、同SID注入/调试路径、reparse/junction、ADS、设备路径、大小写别名与目录替换。只运行库内allow/deny或普通桌面EXE不算isolated-guest安全通过。新服务安装/账号/ACL变更独立授权，普通库加载不注册服务。

### macos [P09 macOS]

- [ ] **P09**：保留现有macOS目标，按实际分发宿主配置签名、sandbox/entitlement与资源授权生命周期。

Provider使用经允许的目录/对象访问和文件协调能力，区分应用内部受信代码与不可信guest。不能从iOS的能力列表推导macOS或反向套用；App Sandbox和用户选择资源按实际应用形态验证。构建、公开消费、授权撤销/断开、路径替换和guest绕过分别记录证据。

### linuxTrustedAdmission [Linux可信应用准入增补]

公共配置唯一值与批准边界归[RFC0035](../../rfc/RFC-0035-managed-authorization-policy-and-trusted-host-profiles.md#linuxTrustedApplication)。本节把D05/D08映射到真实Linux Native trusted-application；其Native调用方、胶水与配置均属TCB，不认证JSON自报身份、不抵御恶意同UID/进程内代码。原P07及isolated-guest、持久恢复、复合授权、六平台required保持。

| 条件 | 必须满足的行为 |
|---|---|
| 平台/时间 | 仅Linux Native，显式排除Android与Emscripten。需编译具备CLOCK_BOOTTIME且实际clock_gettime成功；openat2及所需约束须真实调用成功。缺符号/系统调用、拒绝或时钟失效不激活，禁止steady_clock或普通openat降级；运行中可信时钟异常沿原失活合同。 |
| root准备 | RFC定义的UTF-8绝对nativePath指向现存目录，拒非法分量、符号链接/magiclink。OFSL实际持有根与父目录FD、文件系统及对象身份；不创建根。全部root/配置验证及资源准备成功后才由原create原子发布authority；任一失败关闭本次接管对象，无orphan token。重复rootId或不支持文件系统拒绝。 |
| 受限解析 | 持有root dirfd并限制相对解析的BENEATH、NO_SYMLINKS、NO_MAGICLINKS、NO_XDEV语义；不跨子挂载/绑定挂载。最终对象须符合已批准普通文件/目录边界，拒不受控hardlink和特殊文件。prepare不得create/truncate；敏感I/O只在原ticket/fence仲裁后的commit，对已验证同对象执行。 |
| 对象/错误 | root/目录交换和同名替换不得重定向旧FD。rename保留原对象、owner/root/URI/grant约束，新URI无自动权利。沿原read/write/size与pread/pwrite/cursor语义；短I/O按真实结果，OS失败count无效、未知位置停止业务I/O，保存errno后映射，不自动重试/回滚；撤销后业务拒绝，纯cleanup不I/O。 |
| 文件系统准入 | 初始目标为实际ext4和tmpfs；held root FD的mnt_id须与同namespace可信procfs的mountinfo精确配对，类型只能ext4/tmpfs，并用fstatfs的0xef53/0x01021994交叉核验；procfs、挂载身份或类型无法核实均拒绝。0xef53不能单独区分ext2/3/4；禁止以非9p一概放行。root及逐级资源目录须经实际FS_IOC_GETFLAGS证明未置FS_CASEFOLD_FL；调用失败或casefold开启均拒绝，不能归一化大小写/Unicode后扩大canonical URI。9p/v9fs及未知实现返回NOT_SUPPORTED，不发布authority。 |

### linuxSystemProbes [本机Linux系统能力探测边界]

本机WSL2准入探测在`temp/linux-admission-2.8.3`保留原件；v9fs magic0x01021997在rename+同名替换后held目录FD/held文件ftruncate作用于替换对象，不准入；这不是当前产品漏洞（原Linux仍unsupported）。子进程私有namespace的16MiB tmpfs（0x01021994，nodev/nosuid/noexec）三组探测通过；父namespace/挂载不变。同目录ext4-private-namespace-001.log记录独占64MiB普通ext4镜像、私有namespace及nodev/nosuid/noexec，magic0xef53、任务loop AUTOCLEAR=1；三组同类系统探测通过，rename后的held FD截断/pwrite作用于原对象，替换文件未变；结束关联loop为空，父namespace和/mnt/d的9p挂载不变、无残留。flags-probe-001.log仅观察普通ext4/tmpfs目录GETFLAGS成功且casefold=false，未证明产品已拒+F；原JSON继承的scope标签错误以scope-note.md及真实findmnt/statfs原件解释，不改原件。生产Provider不mount，测试仅用本批临时根，编译/log/evidence保留在挂载外；本机探测不代签真实Provider、系统sleep或同UID强隔离。

依据[openat2官方手册](https://man7.org/linux/man-pages/man2/openat2.2.html)及[Linux v6.6 UAPI](https://raw.githubusercontent.com/torvalds/linux/v6.6/include/uapi/linux/openat2.h)核对上述四项解析约束；不使用当前手册中Linux7.2才有的OPENAT2_REGULAR，不复制GPL selftest代码。目录别名风险参考[ext4逐目录casefold](https://docs.kernel.org/5.3/admin-guide/ext4.html#case-insensitive-file-name-lookups)及[tmpfs官方说明](https://cdn.kernel.org/doc/html/latest/filesystems/tmpfs.html)。
## extensionPolicy [扩展机制]
> 要求：说明契约或实现的扩展路径：允许变更的位置、PR/CI 流程、禁止行为（如运行时注入、双 SSOT）。

### pipeline [P13 编译链、Runtime ABI和SDK]

- [ ] **P13**：复用唯一编译/生成/分发链，新增公开面必须有准确唯一书写源。

| 位置 | 实施职责 | 验收 |
|---|---|---|
| `.ofsl.ts` | 敏感动作requires、必要资源角色及获批元数据 | D01字段与负例明确 |
| Compiler | AST→IR、一次Verify | 只在IR作语义校验，不增加IDL二轮Verify |
| IDL/Generator | 机械目录/ABI/SDK投影 | 不按模块名特判，不手改生成物 |
| Runtime公共原语 | 沿RFC-0031共享Runtime ABI治理 | D02明确新增管理面的唯一声明源与生成投影；若需新描述合同先批准，不造并行JSON接口表 |
| C ABI | add-only、异常转status、既有分配器 | R1符号和旧布局/签名保持，新面明确版本 |
| SDK | active ts/cpp_sdk，JS由TS派生；统一包装与有界借用 | 不实现第二策略求值器，不向guest暴露管理token |
| Core/PAL | 同一Core语义、平台I/O差异集中Provider | Native/WASM相同向量，支持差异明确 |
| Pack/materialize | 现有模块/组合/manifest/头库资产闭包 | 同候选公开消费，独立包版本组合 |

复合类型遵守现有UTF-8 JSON合同；R1明确规定的raw token/owner传输保持，不把opaque bytes反序列化为JSON。跨语言缓冲沿`ofsn_alloc/ofsn_free`，不混host malloc/wasm malloc/STL。新增共享Runtime原语不等于新增业务模块；若确需白名单外模块/新依赖边，走RFC。

旧`createContext(permissions)`保持旧语义；新强保护route必须拒绝旧scope容器伪造可信身份。迁移文档要列旧入口能做什么、新入口前置、明确拒绝结果，不能把旧入口静默转成管理员或默认trusted。

### delivery [P15 交付和工具边界]

- [ ] **P15**：Native/WASM并行同语义，按平台选择路径；沿现有profile/build/pack/materialize及公开CMake/包消费完成交付。

移动目标扩展现有选择器/构建适配层，不建独立主循环或拷贝Core。准确target triple、架构、SDK/sysroot、符号导出和包目录在G0-P/D冻结。没有本机工具/设备先做有界只读盘点并报告；不自动下载NDK/Xcode/模拟器、改PATH或安装依赖。

验证包内头/库/DLL/WASM/manifest身份与公开API一致，跨DLL Context访问回所属Runtime；不以两个库各自复制registry却能单测通过当统一authority。fresh consumer只用受管包/公开头，不编译源码Core补齐缺失资产。

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### references [P16 参考体系与依赖取舍]

- [ ] **P16**：保留参考来源与取舍，不因参考成熟引擎而引入第二授权执行链。

| 来源 | 借鉴 | OFSL采用界限 |
|---|---|---|
| [Apple运行时安全](https://support.apple.com/guide/security/security-of-runtime-process-sec15bfe098e/web) | 可信身份、sandbox、entitlement | 逻辑基础；不是跨平台OS API |
| [Apple目录访问](https://developer.apple.com/documentation/uikit/providing-access-to-directories) | 用户选择与scoped资源 | 交互/生命周期按iOS实现 |
| [Linux open](https://man7.org/linux/man-pages/man2/open.2.html)和[openat2](https://man7.org/linux/man-pages/man2/openat2.2.html) | 对象handle、受限解析 | FD私有，不直接成为跨平台ABI |
| [Linux capabilities](https://man7.org/linux/man-pages/man7/capabilities.7.html)和[Landlock](https://docs.kernel.org/userspace-api/landlock.html) | 最小进程权限、纵深防护 | capabilities不是对象grant，Landlock不代替逐操作撤销 |
| [Windows安全模型](https://learn.microsoft.com/en-us/windows-hardware/drivers/driversecurity/windows-security-model)和[AppContainer](https://learn.microsoft.com/en-us/windows/win32/secauthz/appcontainer-isolation) | token/ACL/隔离 | 结合认证启动，SID本身不足 |
| [Android sandbox](https://source.android.com/docs/security/app-sandbox)和[文档Provider](https://developer.android.com/guide/topics/providers/document-provider) | 应用隔离、SAF资源授权 | 同app插件边界和Provider能力独立判断 |
| [Tauri权限](https://v2.tauri.app/security/permissions/)和[Runtime authority](https://v2.tauri.app/security/runtime-authority/) | 权限集合/scope/宿主执行 | 参考管理和执行边界 |
| [Cedar](https://docs.cedarpolicy.com/auth/authorization.html) | principal/action/resource/context与deny优先 | OFSL错误按严格拒绝合同，不直接复制skip-on-error语义 |
| [Casbin C++](https://github.com/apache/casbin-cpp) | RBAC/ABAC模型 | 采用前验证成熟度、C++/WASM/移动与依赖合同 |
| [OPA WASM](https://www.openpolicyagent.org/docs/wasm) | 策略编译/宿主集成 | 复杂需求明确后再评估；不默认增加引擎 |

首版在现有R1上实现有界策略层。未来依赖引入须以已证实需求、许可证/供应链、体积/性能、错误语义和全目标POC为依据；不能在JS与C++分别采用不同引擎后宣称行为一致。上述资料为设计参考，非本项目平台验收证据。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/host: 原A路线强保护宿主必须真实认证，缺证明原保护Bind不开放；新增可信应用内部入口须按RFC0035独立批准并限制安全声称，不从自报profile推导隔离; bind=feature/host
- policy/platform: 六平台逐项profile准入，trusted应用与isolated-guest分验; bind=feature/platforms
- policy/objects: 私有真实handle/root身份、逐操作授权、URI格式不代替对象隔离; bind=feature/file-routes
- policy/compound: 复合操作各leg同域完整授权，授权原子性不冒充数据事务; bind=feature/file-routes
- policy/pipeline: 既有DSL/单次Verify/生成SDK/同Core/原交付链唯一且保持R1兼容; bind=feature/pipeline
- policy/deployment: 安装账号ACL设备工具部署另有明确授权，不因库加载自动执行; bind=feature/host,feature/platforms
- policy/references: 参考开源模型不默认引依赖，真实安全结论来自本项目测试; bind=feature/platforms,feature/pipeline

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/host: partial: 首批Native/Browser可信应用与生命周期已实测；原强保护及恶意guest隔离仍blocked; type=code; files=cpp/runtime/ofsn_authority.cpp; tests=tests/runtime/authorityContract.test.mjs
- feature/file-routes: partial: 七个单资源同步接口沿原Core/Provider真实消费；复合操作与其他平台仍未闭合; type=code; files=cpp/core/filesystem/filesystem_core.cpp; tests=tests/runtime/authorityContract.test.mjs
- feature/platforms: partial: 当前Windows Native/Chromium151功能切片已验；其余required目标及平台隔离未验; type=code; files=scripts/lib/ofslBuildPlatforms.mjs; tests=tests/runtime/authorityContract.test.mjs
- feature/pipeline: partial: 26源与原Compiler/Generator/Runtime、C++/TS公开消费已接通；最终工程候选记录见Plan0045; type=code; files=packages/ofsl-runtime/src/index.js; tests=tests/generator/canonicalContextPublicSurface.test.mjs

现有tests只定位可扩展入口；平台真实runner由G0-P/C明确，未实现不得记覆盖完成。

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/platform-pending: pending: 未运行本规格平台或产品验收，参考文档不作为安全证明; covers=policy/host,policy/platform,policy/objects,policy/compound,policy/pipeline,policy/deployment,policy/references; reviewed=主控; datetime=2026-10-23T05:15:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

Windows可信应用与Chromium151易失MEMFS当前切片已实现并真实消费；全平台及隔离门仍partial。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持当前已批宿主边界，沿Plan0005验证七接口；工程及Plan0042新候选结果统一回到Plan0045受管记录。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Windows root/Provider与Browser MEMFS七接口公开消费及bindVerifiedContext的既有记录保留；hidden/pagehide、hidden→freeze→resume及时钟故障关闭旧授权，freeze未独立归因。2026-11-03 T14真实BFCache开发复测使用固定2.8.1 WASM资产，原件见Plan0049（本地历史证据 `temp/bfcache-cleanup-fix-1103/production-bfcache-4vZJbO/result.json`、`temp/bfcache-cleanup-fix-1103/tap.txt`）。pagehide/pageshow均trusted且persisted=true，旧handle/Context/token拒绝，MEMFS内容/cursor不变；业务I/O及cleanup I/O调用均为0，cleanupErrors=[]、remaining=[]，新epoch重新授权后七接口得到XYcdef；定向1/1通过、0 skip，新Sol定向B审查已接受。仅为固定2.8.1资产的开发验证，不是2.8.2候选验收或正式proof。系统sleep仍未实测；宿主与同origin JS属TCB，强保护Bind缺proof仍返回-5。跨刷新持久恢复、复合资源、其他required平台及正式release未闭合；OFSC接入归下游。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.1.0 内容修订 | 2026-11-03 | 补充真实BFCache开发证据，保留sleep、强隔离及六平台边界。
- 2026-10-23 0.1.0 内容修订：同步已批OS失败合同；整理待批可信应用公开入口、Browser能力和策略持久化边界，保留原强保护及六平台目标。
- 2026-10-23 0.1.0：以P01-P16完整细化可信宿主、六平台、文件操作及生成交付链。
