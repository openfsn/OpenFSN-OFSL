---
id: ofsl-runtime-authorization-acceptance-execution
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: draft
module: _tooling
version: "0.1.0"
datetime: "2026-10-23T05:15:00+08:00"
---

# title [OFSL统一授权体系的测试场景、真实平台安全证据与AI分批执行及完成判据详细规格]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

把完整权限方案转成明确的失败反例、实际命令入口、分平台证据和执行停止条件，避免静态检查或功能夹具被误报为安全交付。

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

为主计划G0-G7提供可执行测试映射、可观察结果和证据要求。每个测试都对应真实故障或关键不变量，不以用例数量、存在测试文件、编译成功或绿色退出码替代完成判断。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前基线R1已有`tests/runtime/authorityContract.test.mjs`及Native runner/fixture；原代码与用例只证明其实际覆盖范围。权限组、整组发布、真实bootstrap、文件R2和六平台安全不可从这些现存用例推断已通过。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

主控、实现子代理、测试与平台维护者。派发任务时必须把本规格中的测试编号、实际命令、输入/期望、副作用观测点和未验证范围一起传递。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

包括Native/WASM共用向量、编译生成契约、真实Provider/保护宿主、六平台公开消费和原正式门禁。新场景尚未实现，不在本次文档任务运行产品CI。后续测试只在批准写集和合法环境进行，不自动安装SDK/设备工具、不改系统身份或外仓。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

| 测试层 | 证明范围 | 不得替代 |
|---|---|---|
| 纯策略/契约测试 | 有界输入、求值和发布语义 | 真实宿主认证与OS隔离 |
| Native/WASM共用向量 | 同一可观察契约一致 | Android/iOS真机、外部consumer与release |
| 真实I/O竞争 | 当前Provider提交与撤销的顺序和副作用 | 其他平台/其他Provider |
| 保护宿主攻击 | 已声明profile中攻击无法越界 | 未测试guest形态或被控制的TCB |
| 公开包consumer | 当前候选可被正式入口消费 | 生产部署和全平台安全 |
| doc diagnose/audit | 文档合法性及审计实际范围 | 产品实现、功能或安全通过 |

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### testDesign [V01 测试设计与观测]

- [ ] **V01**：G0-C把下表每项绑定到实际输入、用例文件、runner、目标平台和期望结果；新文件创建前明确标记拟新增，不引用不存在路径作为已运行证据。

统一观测包括：返回status/结构化结果、输出buffer/token是否改变、实际文件内容/目录状态、敏感bytes是否交付、真实Provider提交次数、grant/Context存活、额度和资源泄漏、策略应用revision。使用现有夹具的可信同步点控制竞争，不能mock掉发生问题的实际授权/I/O边界。

Node测试可编排Native/WASM，但不得在JS重写一个策略求值器作为产品替身。共享向量描述输入和期望，C++同一Core分别运行Native/WASM。异常注入用于有明确失败点的资源预留/发布测试；真实安全测试不能通过替换bootstrap证明为始终成功的回调。

### policyTests [V02 目录、范围与主体场景]

- [ ] **V02**：覆盖T01-T05，断言允许范围和拒绝时无信息/敏感副作用。

| ID | 输入/触发 | 期望与观测 | 必需层 |
|---|---|---|---|
| T01 | 未知权限、重复ID、非法分类、把grant_valid加入组、多个requires只满足一项；合法read与可信绑定 | 非法候选/操作拒绝且无grant/敏感调用；合法read可通过可信条件检查；目录生成确定 | Compiler/Generator+Native/WASM |
| T02 | 发布组新revision；SDK新增一个权限；删除后试图复用组/绑定ID | 新API不自动加入旧组；扩权旧grant不增权；删除引用不复活 | Native/WASM |
| T03 | 同名subject但不同issuer/audience/app/tenant/session，换owner重用token | 请求身份与owner不匹配拒绝；无跨租户数据/句柄；requestId改变不产生新身份 | Native/WASM+宿主集成 |
| T04 | read@A、write@B；一个调用需多个权限；多个来源同资源 | 写A/读B拒绝；仅完整满足该资源必要动作才允许；来源映射不丢失 | Native/WASM+真实文件 |
| T05 | allow A subtree、deny A/private；请求宽grant/exact外部对象；list/exists/stat泄露探测 | 宽grant拒绝；明确且可证明的小范围按策略处理；未经授权无名称/metadata/存在性差异泄露 | Native/WASM+新文件route |

T05要分别测试deny同动作、不同动作、边界相邻路径和不同root/domain；加入只改变隐藏条目存在/不存在的成对目录，公开status、输出和诊断必须符合相同可见性合同。不得把“read deny”未经合同自动解释成“所有metadata隐藏”；D07确定的可见性规则是断言依据。

### integrationTests [V05 真实宿主和复合操作]

- [ ] **V05**：覆盖T16-T18；功能fixture通过与生产bootstrap通过分别记录。

| ID | 输入/触发 | 期望与观测 | 必需层 |
|---|---|---|---|
| T16 | 假trusted参数/环境开关、复制宿主程序、错启动通道、同SID/UID或错误origin访问 | 无保护证明的Bind维持拒绝；真实profile认证成功；伪造宿主拿不到受保护资源 | 每平台真实保护宿主 |
| T17 | 不同WASM实例/Runtime/DLL接入、错域token/owner/context、合法IPC后换会话 | 跨实例裸引用拒绝；跨DLL只回同Runtime状态所有者；认证映射不串域/会话 | Native跨DLL+多WASM+宿主 |
| T18 | copy/move源允许目标拒绝、缺组合权限、第二leg过期/撤销、跨owner/tenant/authority | 任一必要leg失败无敏感提交；同域合法操作按Provider合同；不能证明数据语义则提前unsupported | Native/WASM+实际Provider |

T18必须记录授权原子性和数据原子性各自结果，不能用两个单操作都通过证明复合原子性。

## architecture [技术架构]
> 要求：给出结构视图：模块划分、数据流转、信任边界。可用文字描述或列表代替图示。

### publicationTests [V03 发布、竞争与恢复场景]

- [ ] **V03**：覆盖T06-T11，所有竞争至少验证两种先后顺序，不用随机压力代替可重复反例。

| ID | 输入/触发 | 期望与观测 | 必需层 |
|---|---|---|---|
| T06 | 同expectedRevision并发更新；缩权与宽候选交错保存/应用；删binding、新增deny，含直接签发旧grant | 至多一个预期更新成功；失效集合与快照同发布；冲突候选不取得恢复资格；旧grant失效，无部分发布 | Native真并发+WASM等价顺序 |
| T07 | 候选解析、索引/输出预分配各失败点 | 发布前失败保留旧快照/旧grant，输出不变、额度不泄漏；不存在新token先返回后补来源 | Native/WASM |
| T08 | grant求值后、发布前插入策略缩权；签发与shutdown并发 | stale求值不能签发；有限重试/忙结果明确；authority关闭后无新grant | Native真并发+WASM |
| T09 | begin后撤销先赢；commit先赢且Provider暂停；慢I/O撤销及系统I/O失败 | 前置拒绝零副作用；commit先赢等待真实终态，成功count有效；OS失败可部分提交且count无效，位置未知停读写但可cleanup/鉴权close；不重试/回滚，撤销完成后旧授权拒绝 | Native真实I/O+WASM对应路径 |
| T10a | grant撤销/到期且owner仍存活，保留已开handle与旧Context | 业务拒绝；同owner纯cleanup成功并清零，无flush/写入；错owner清理拒绝 | Native/WASM+真实Provider |
| T10b | owner有活Context/资源/票据时调用close | 返回原BUSY且保留状态；不得用close隐式释放或忽略在途工作 | Native/WASM |
| T10c | shutdown完成后重用旧非零owner/resource及已清零引用 | 资源恰好回收；旧非零引用拒绝；全零引用仅按R1合同幂等，不重复释放 | Native/WASM+真实Provider |
| T11 | 保存/应用/确认各窗口崩溃；两候选同基线，缩权成功而宽候选冲突失败后重启；旧token重放/损坏策略 | saved/applied/unknown准确；冲突候选不覆盖缩权；状态不明拒绝准入；不恢复旧token或宽授权，去重不重复提交 | 宿主集成+实际进程重启 |

T11的故障注入只操作本任务独立临时策略数据，不能破坏用户真实配置或冻结证据。持久化成功和内存应用分别断言，不能把任何非OK一概解释成“没有生效”。

### lifetimeTests [V04 寿命、容量和令牌场景]

- [ ] **V04**：覆盖T12-T15，使用现有额度语义并验证边界前后真实状态。

| ID | 输入/触发 | 期望与观测 | 必需层 |
|---|---|---|---|
| T12 | 大量同授权请求、反复bind/destroy、达到累计预算、连续owner轮换 | 同授权复用不持续bind；destroy不返预算；总owner/资源/速率限制不可绕过；耗尽副作用前拒绝 | Native/WASM+SDK |
| T13 | 两消费者共享模块实例、异步借用中销毁/teardown、策略更新后保留缓存 | Context不串主体；在途借用安全；新操作拒绝；旧缓存不能续权；无裸指针UAF | Native/WASM+SDK |
| T14 | 到期前后、请求expiry超过来源/会话、0期限例外、时钟跳变/休眠 | 按D06冻结规则截断或拒绝；不擅改R1时间含义；未知可信时间不扩权 | Native/WASM+适用平台 |
| T15 | token短缓冲/probe、复制token、清零后重复revoke、旧非零副本、跨实例重放 | probe无签发/额度；活副本同一grant；全零幂等；旧副本拒绝；旧实例token不恢复 | 原R1+Native/WASM |

## interfaces [接口定义]
> 要求：定义对外接口的输入、输出、错误码与约束条件。

### robustnessTests [V06 稳健性与交付场景]

- [ ] **V06**：覆盖T19-T24，重点验证真实边界，不为覆盖率重复实现断言。

| ID | 输入/触发 | 期望与观测 | 必需层 |
|---|---|---|---|
| T19 | 大策略/深JSON/重复键/非法UTF-8/溢出/来源和去重缓存上限 | 有界拒绝、不分配失控、不发布半成品；C ABI无异常泄漏 | Native/WASM |
| T20 | 原cSymbol/context位置、旧scope Context、生成目录/SDK、多语言同向量 | 原ABI/layout/语义保持；新强保护route拒绝伪造Context；声明与包装一致 | Compiler/Generator+C ABI+SDK |
| T21 | 回调重入、宿主锁反转、audit缓冲耗尽、日志外发失败、取消发生于commit前后 | 无死锁；重入明确拒绝；必需日志槽不足提前拒绝；提交后日志故障不伪造零提交 | Native真并发+SDK |
| T22 | 两authority域一成功一断连/失败，管理查询重试 | 逐域applied/failed/unknown准确；不能报全局已撤销；恢复后按当前版本接入 | 多Runtime/进程集成 |
| T23 | 符号链接/hardlink/reparse/ADS/root替换/目录交换/rename、系统撤销/卸载、云Provider断连/pipe | 无越界数据/副作用；对象语义按D07；不支持seek/atomic等在操作前报告 | 六平台各自适用真实攻击 |
| T24 | fresh公开包、头库/WASM/ABI/版本错配、缺资产、跨DLLContext、Provider能力差异 | 正式消费者可运行；错配准确失败；完整必需门禁与实际supported矩阵一致 | 原pack/materialize/consumer/CI |

解析器专项可加入定向fuzz/内存检查，但须围绕T19真实输入风险；不把昂贵全仓专项强加给普通文档或局部无关任务。

### evidence [V10 证据与完成标准]

- [ ] **V10**：复用项目已有acceptance proof/receipt/日志机制，不新造另一套manifest或冻结证据格式。

每条证据应能定位：任务ID/测试ID、源码候选、正式产物根/版本、运行环境、实际命令/退出码、执行用例及副作用结果、skip/未运行、解释与主控复核。只在既有制品/冻结合同要求时计算hash；普通方案阅读或文本修改不整树hash。

| 状态 | 含义 |
|---|---|
| 方案已审/文档valid | 本文逻辑与受管结构通过，不等于API accepted |
| 功能完成 | 当前声明的行为及Native/WASM向量通过 |
| 本地交付完成 | 当前平台正式包与公开consumer通过 |
| 平台安全完成 | 指定profile/guest/Provider真实隔离与攻击验收通过 |
| 跨平台目标完成 | G0-P所有required平台/架构/能力证据完整 |
| 正式release完成 | 原发布完整门禁、外部owner验收和制品证据全部满足 |

任何一层通过不能替代下一层。已有证据仅在相关源码/产物/配置/环境未变化且仍满足时效时复用；变化只使受影响部分失效，不机械重跑全仓。

## principles [设计原则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### platformMatrix [V09 必需平台证据矩阵]

- [ ] **V09**：每个平台用明确的OS/CPU/工具链/Provider/profile/guest形态行记录，禁止只填平台名称和pass。

| 平台 | 最少证据 | 未完成的准确状态 |
|---|---|---|
| Windows | 正式Native公开消费、保护宿主、DACL/IPC及同SID/handle攻击、相关WASM语义 | 缺保护宿主标安全blocked，普通EXE通过只记功能 |
| Linux | 真Linux内核/用户域、root dirfd/受限解析、同UID/预开FD/目录攻击、能力探测及D05 T16/T17/T22/T23真实证据；rollback-journal模式观测预置主库与-journal全生命周期，WAL模式观测主库、-wal、-shm全生命周期，四项文件缺任一项不给pass | 同候选真实隔离及T16/T17/T22/T23通过后才启动11项接口及新增find的正式矩阵；矩阵实际通过后才标完成。WSL与目标Linux分列、未验目标不推断生产，详见[规格0004](0004-runtime-authorization-linux-startup-and-isolation.md) |
| macOS | 实际目标构建消费、签名/sandbox/资源授权和guest边界 | 非macOS主机不能代签 |
| Android | 准确ABI/API/NDK包、JNI/SAF、真机授权撤销/Provider死亡及guest边界 | 模拟器和真机分列，缺required真机为blocked |
| iOS | 正式目标与应用宿主、entitlement/scoped资源/文件协调、真机生命周期与guest边界 | 模拟器/编译不是移动安全GO |
| Browser/WASM | 实际支持浏览器、origin/storage隔离、OPFS绕过、多实例/宿主断开 | 只测WASM内存不记强隔离 |

CPU/最低版本/浏览器集合由G0-P冻结，不能由实现代理临时减少。required操作矩阵逐项列read/stat/list/create/write/truncate/delete/copy/move/seek/cleanup及适用性；unsupported须有合法能力边界及用例，不是把失败改标支持。

### stopConditions [V12 停止与恢复]

- [ ] **V12**：按具体依赖停止，说明证据与合法恢复路径，不把审计拒绝/工具输出错误立即认定工具BUG。

| 触发 | 立即处理 | 可继续 |
|---|---|---|
| 新公共面未批准或D项含歧义 | 停相关产品改动，补精确合同/决策 | 只读、测试设计和不依赖它的已批任务 |
| 无真实宿主/设备/必要OS能力 | 标相应profile blocked/unsupported | 已具备环境的平台与功能任务 |
| 参数/授权/撤销拒绝有副作用，或OS失败虚报count/擅自重试回滚 | 停该缺陷；按已批分阶段合同修复，位置未知句柄停止读写；OS部分失败本身不构成拒绝Provider准入的理由 | 合法独立操作、纯cleanup与鉴权close |
| 旧ABI破坏、第二Core/Provider/registry | 停该变更并交主控复核 | 无冲突任务 |
| frozen receipt/外仓/Junction/他人dirty受影响 | 停越界动作，保留原件 | 已确认独立写集 |
| 全局aiaudit入口/版本/参数问题 | 先核工作目录、PATH、帮助、正式恢复流程 | 不绕过门禁，不安装替换CLI |
| 全量门禁失败来自既有范围外内容 | 原样报告与本任务范围关系 | 可完成本任务诊断；不能伪报全工作区通过 |

本地提交前按仓库要求核对diff和正式审计，仅提交本任务文档及匹配doc-op。push/发布/安装/系统权限变更独立授权。临时数据仅使用本项目temp和自述文件，清理核对绝对路径/归属/link；不能删除其他任务或冻结材料。

## relations [系统关系]
> 要求：说明本规格与相邻系统、运行时依赖或 Trust Loop 等协作关系。可用表格列出依赖类型与边界；禁止与 architecture 槽位重复整段技术拓扑。

### testFiles [V07 文件与runner落点]

- [ ] **V07**：优先扩展现有测试；下列拟新增文件只有G0批准且开始实现后创建，并接入原runner/CI。

| 路径 | 当前状态 | 责任 |
|---|---|---|
| `tests/runtime/authorityContract.test.mjs` | 已存在 | 原R1及新增授权runner的公共编排入口 |
| `tests/runtime/native/authorityContract.cpp`、`authorityContractRunner.mjs` | 已存在 | Native真实状态、竞争及IO夹具；接近40KB时按职责拆分 |
| `tests/runtime/authorizationPolicyVectors.mjs` | 拟新增 | 数据向量，不实现另一套策略算法 |
| `tests/runtime/authorizationPolicy.test.mjs` | 拟新增 | T01-T08/T19跨Native/WASM求值和发布 |
| `tests/runtime/authorizationPolicyLifecycle.test.mjs` | 拟新增 | T09-T15/T21/T22，复用原运行设施 |
| `tests/runtime/authorizationSessionIsolation.test.mjs` | 拟新增 | T03/T13/T17身份与多消费者 |
| `tests/compiler/permissionDefinitionMetadata.test.mjs` | 拟新增 | 元数据分类/引用/非法声明RED |
| `tests/generator/permissionCatalogProjection.test.mjs` | 拟新增 | 目录和包装投影、确定性及新增API不扩旧组 |
| `tests/generator/canonicalContextPublicSurface.test.mjs` | 已存在 | 原canonical符号/Context回归 |
| `tests/runtime/check-ofsl-runtime.mjs`、`resourceOwnerTeardown.test.mjs`、`tests/runtime/browserAuthorizationHost.test.mjs` | 已存在；Browser BFCache开发切片partial | SDK生命周期回归；Browser用例对应T14的真实pagehide/pageshow persisted BFCache、旧授权零副作用及新epoch七接口，固定2.8.1资产不替代sleep、持久恢复或2.8.2候选 |
| `tests/sdk/authorizationPublicConsumer.test.mjs` | 拟新增 | 正式Native/WASM包的权限能力消费 |
| 平台真实攻击runner | 拟增或扩展现有平台测试，由G0-P确定准确文件 | T16/T23，绑定真实宿主和设备，不能以测试文件缺失自动skip required |

拟新增路径只是已限定职责的候选落点，不是绕过当前文件owner、命名或测试框架的许可。若已有更合适runner则复用，并在G0-C更新映射；不能因为名称不同再建重复执行链。

### executionCard [V11 AI执行卡必填项]

- [ ] **V11**：每个任务启动前形成精确执行卡，结束时按相同结构交回主控。

| 字段 | 必填内容 |
|---|---|
| 目标 | 一个G任务与对应R/P/T编号，明确可观察结果 |
| 基线 | 当前HEAD、相关dirty owner、输入合同和准确文件 |
| 前置 | 已批准决策ID/来源，已通过证据和未决项 |
| 写集 | 精确文件/目录、共享文件唯一owner及外部/Junction禁止区 |
| 步骤 | 真实RED→最小实现→聚焦测试→批次门禁→文档同步 |
| 验收 | 实际命令、预期状态/输出/副作用，平台与候选要求 |
| 停止 | 触发条件及仅被阻塞的依赖项，不扩大为全项目停止 |
| 交付 | 差异、行为、命令退出码、未验证、剩余风险及清理身份 |

在同一批中发现相关真实缺陷可按共同owner解决；无关非阻塞项记录后置，不中途重构或缩小原目标。子代理不得修改共享schema/registry/索引/版本或他人dirty，除非明确交给它唯一所有权。

### linuxTrustedTests [Linux本机G0-C绑定]

本批复用下表现有入口并适配原Windows限定编译/进程观测，不能新建重复runner；未适配前不得把skip记pass。Linux真实运行，dataRoot必须在已准入文件系统的本批临时根，编译/log/evidence在挂载外。实现完成后按原入口运行，字段和命令须与实际runner一致；当前登记不代表已运行。

| 现有入口/文件 | T编号与必须观测 |
|---|---|
| `tests/filesystem/trustedProvider.test.mjs` → `native/trustedProvider.cpp` / `native/trustedProviderRunner.mjs` | T09/T10/T14/T16/T23：prepare无create/truncate，撤销赢零副作用、commit赢等终态；symlink/magiclink/hardlink/no-xdev/traversal拒绝；casefold置位/查询失败均拒绝，普通目录flags观测不能代签+F产品负例；root/目录交换不重定向，rename旧对象与新URI无权；真实pread/pwrite/cursor/短I/O/失败count/errno，撤销后业务拒绝且纯cleanup无I/O；坏配置/重复root/时钟或FS不支持不发布authority，强保护Bind仍-5。 |
| `tests/filesystem/syncFilesystem.test.mjs` → `native/syncFilesystem.cpp` / `native/syncFilesystemRunner.mjs` | T04/T09/T10/T20：同一生成C ABI/Runtime authority真实链路create→publish→owner→grant→verified Context→七API，动作与条件齐备才允许；拒绝结果、实际文件及资源清理。 |
| `tests/filesystem/publicSyncFilesystem.test.mjs` → `native/publicSyncFilesystem.cpp` | T17/T20/T24：使用本轮固定物化的生成C++ SDK并链接实际Linux .so，仅编译公开consumer；真实七API及受管身份链成功，版本/目录/库一致，不链接Core/Runtime源码。Browser原用例仍单独required。 |

聚焦命令为`node --test --test-concurrency=1 tests/filesystem/trustedProvider.test.mjs tests/filesystem/syncFilesystem.test.mjs tests/filesystem/publicSyncFilesystem.test.mjs`；沿原runner显式绑定同候选输出与数据/证据根，缺必需参数应失败。Linux切片可按已有测试名选择原入口，须清楚列出未运行Browser/Windows部分；不运行不适用平台用例冒充成功。最终Full、pack/materialize/readback、公开消费者与审计/hooks仍沿原门禁集中执行；WSL/tmpfs/ext4功能不等于目标生产Linux、其他CPU/全部操作或同UID强隔离验收。

### linuxD05Acceptance [Linux D05验收判据]

Linux D05的进程、消息、重放与SQLite协议唯一见[规格0004](0004-runtime-authorization-linux-startup-and-isolation.md)；本节记录验收意图和正式矩阵门槛。

| T | Linux D05必须观测 |
|---|---|
| T16 | 用真实管理员启动上下文及H/G身份，从bootstrap未ready起覆盖同G UID sibling对ptrace/process_vm、pidfd_getfd、/proc FD实际打开或socket复制、替换image的攻击；实际有效FD获取和调试须被OS拒绝，ready前不得有authority或敏感响应。 |
| T17 | 逐消息验证内核PID/UID/GID只映射到launch record中的直接G child；错误/重复凭据、跨session channel、错owner/context或复制H侧FD均拒绝且不串域。 |
| T22 | child exit、EOF/断连与begin/prepare/commit/revoke/shutdown竞争；已赢commit排空到真实终态，未赢无副作用；不能确定的逐域结果报unknown，不自动重放或虚报全局撤销。 |
| T23 | 攻击root/祖先/挂载及主库和实际sidecar的rename/swap、link、symlink、alias或越权访问；只允许已保护root内VFS行为，主库open零创建/截断；同一候选须在rollback-journal模式实际观测预置主库与-journal全生命周期，并在WAL模式实际观测主库、-wal与-shm全生命周期，四种文件角色各在适用模式下均须实测，缺任一项不给pass。 |

**Linux矩阵封口顺序**：G0-P先冻结部署、内核、bootstrap/VFS和线帧数值。同一候选的真实隔离及T16/T17/T22/T23须全部通过后，才可启动11项接口及新增find的正式矩阵；启动前T23须已按上表实际观察rollback-journal模式下预置主库与-journal、WAL模式下主库、-wal与-shm的全生命周期，四种文件角色各在适用模式下均须实测，缺任一项不给pass。正式矩阵须实际通过、无skip/未运行且证据绑定同一目标Linux环境后，才可把Linux行标为完成。失败、未知、仅fixture或仅WSL证据均不得代签，生产Bind保持关闭。

### linuxD05Runner [Linux D05正式runner与T映射]

正式入口为 `node --test --test-concurrency=1 tests/runtime/linuxD05Acceptance.test.mjs`，验收命令ID为 `ofsl.linux-d05-acceptance`；Windows `npm run ci` full profile 增加必需阶段 `test:runtime-linux-d05-host`。runner 必须读取显式 `OPENFSN_D05_ACCEPTANCE_PROFILE`；变量缺失、字段无效、预检/身份不符、SSH或WSL入口不可用均失败，不得skip。非Windows/WSL运行不能提供本项Linux D05证据。

每轮在仓库 `temp/d05-formal-host-*/runs` 生成隔离候选；使用项目 Native 构建入口及 `EXCLUDE_FROM_ALL` 测试Guest/探针目标。H固定复用已核验的现H候选，G为新编译的test-only Guest；所有case共用同一H/G pair，候选身份记录各SHA-256与动态依赖。远端使用新的 `/opt/ofsl-d05-formal-host-*` 根，沿已有 strict SSH → systemd transient `Type=exec` → H → `SO_PASSCRED`/G链启动，不增服务、账户或启动层；旧候选与冻结证据不覆盖。

| runner case | T | 实际观测与结论边界 |
|---|---|---|
| `positive` / `restricted` / `missing` | 11项正常业务诊断 | 同一pair实际执行业务opcode 1–11；拒写实际返回-9且主库hash不变；缺数据库root在触碰数据文件前以78 fail closed。 |
| `t16` | T16 | 同UID G sibling在Guest `GUEST_START`未ready前及READY后、真实SQLite journal事务活跃期尝试ptrace、process_vm、pidfd_getfd、`/proc` FD、image/主库/journal写入及目录/链接/mount操作；读回READY epoch、实际进程/文件元数据，事务回滚后核对主库hash与sidecar清理。 |
| `t17-*` | T17 | 对真实私有socket发送坏帧、错误sequence、上一session旧epoch，以及用`sendmsg`/`SCM_CREDENTIALS`伪造凭据；断言内核拒绝或H按既有消息/身份路径fail closed。跨session覆盖是旧epoch重放；不宣称复制了另一session的H私有channel/FD。 |
| `t22-*` | T22 | 用真实事务barrier分别验证commit ACK后的独立readback、revoke前后与Guest exit后的最终无记录readback；EOF场景在真实commit帧后关闭Guest写端，记录H响应或无响应，并在H/G退出后独立readback。无响应时标为`partial-unknown-response`，不得据此宣称该EOF竞态完整通过、自动重试或代表全局撤销。 |
| `t23-journal` / `t23-wal` / `t23-symlink-root` | T23 | 对同一pair在rollback-journal和WAL模式分别记录预置主库、副件前/活跃期/退出后的元数据与主库hash；journal期实测main+journal，WAL期实测main+wal+shm；同UID sibling对protected root/祖先/mount/主库/实际sidecar做写入、link、rename、symlink和mount拒绝探测，检查rollback/readback、sidecar回收及root symlink fail-closed。 |

该runner的运行结果绑定候选identity和本轮隔离证据，不改变生产Bind状态，不代签其他required平台或owner。T17如需真实跨session channel/FD转移证明、EOF结果unknown、任一真实攻击未被拒绝或T23角色/生命周期缺失，均按partial/失败处理；不得用旧D05诊断或静态检查升级为正式GO。
## extensionPolicy [扩展机制]
> 要求：说明契约或实现的扩展路径：允许变更的位置、PR/CI 流程、禁止行为（如运行时注入、双 SSOT）。

### commands [V08 现有命令和新增命令的区别]

- [ ] **V08**：执行前核验实际命令/参数/工具版本、候选根及runner内容；下表不表示本轮已经运行这些产品命令。

| 命令 | 现有用途/执行条件 | 通过判据 |
|---|---|---|
| `node --test tests/runtime/authorityContract.test.mjs` | 已存在的R1 Native/WASM合同入口；新增测试接入后再验新增范围 | 用例实际执行、无required skip、结果与副作用符合T映射 |
| `node --test tests/runtime/check-ofsl-runtime.mjs tests/runtime/resourceOwnerTeardown.test.mjs` | 当前Runtime/SDK回归 | 生命周期与身份边界断言真实通过 |
| `node --test tests/generator/canonicalContextPublicSurface.test.mjs` | 当前生成ABI回归 | 原公开符号/Context合同保持 |
| `npm run ci:tooling` | Compiler/Generator/schema/registry工具链批次 | 原阶段全部适用结果，不能代替Native/WASM运行 |
| `npm run ci:fast` | 契约/Core/SDK/普通模块行为批次 | 相关行为和原门禁通过 |
| `npm run ci` | Native/全局交付批次最终完整入口 | 必需阶段通过，真实报告metadata和optional skip |
| `npm run audit` | 提交前项目既有审计入口 | 实际调用PATH全局aiaudit，检查blocking/warning/业务结论 |
| `aiaudit doc diagnose --file <本次受管文档> --json` | 文档合法性 | `valid:true`；指定section还须`section.locatable:true` |
| `aiaudit audit --for-agent` | PATH全局审计 | 明确changed-set及与本任务/既有dirty的关系 |

新增用例完成后才可执行`node --test tests/runtime/authorizationPolicy.test.mjs tests/runtime/authorizationPolicyLifecycle.test.mjs tests/runtime/authorizationSessionIsolation.test.mjs`等准确命令；同时接入原CI和配置入口，不能只手工运行后遗漏正式门禁。新增正式acceptance commandId只有在实际runner存在且范围明确后登记，不在当前文档任务伪造可执行命令。

profile构建/pack/materialize/check:release须沿Plan0008/0048及当前帮助确定完整参数，固定本次实际版本和候选根。不得复制旧日志中的候选ID或冻结路径。Windows npm的`build:all`参数透传按项目约定；纯文档不运行产品构建。`typecheck/lint`当前占位状态不得当真实类型/静态验证结论。

### reviewCoverage [V13 方案审查与保留核对]

- [x] **V13 文档审查**：主控先自审修订，已将主计划和三份规格全部交GPT-6.1-SOL/MAX只读复审；三项必修建议已逐项对源码复核并采纳，处置见主计划designReview；不表示产品验收完成。

审查至少覆盖：原14主题是否保留、实际R1限制、deny范围孔洞、所有签发入口、更新/持久化竞争、跨域承诺、额度轮换、对象/rename语义、复合授权与数据事务区别、移动Provider与同步commit、真实bootstrap/隔离、CI/包公开消费、版本/写集/停止条件。

审查意见记录严重性、触发、引用、建议、主控处置和修订位置；未采纳须说明理由，待合同裁定项保留为明确G0门。最终文件必须与被审内容一致或列出后续实质修订；新增实质风险时定向复审，不因格式调整反复全审。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/behavior: 每项测试验证最终行为与敏感副作用，不mock掉实际缺陷边界; bind=feature/vectors
- policy/real-security: fixture/静态断言/构建不替代六平台真实认证隔离; bind=feature/platform-evidence
- policy/commands: 已有命令与拟新增runner明确区分，按影响执行原门禁; bind=feature/execution
- policy/evidence: 功能交付安全release分层，required skip/未运行不得记完成; bind=feature/platform-evidence,feature/execution
- policy/scope: 原14主题保留，精确任务写集/停止条件与唯一owner; bind=feature/execution
- policy/review: 指定GPT-6.1-SOL/MAX审计完整文档包，主控逐项甄别并留处置记录; bind=feature/execution

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/vectors: pending: T01-T24需逐项实现真实用例; type=code; files=tests/runtime/authorityContract.test.mjs,tests/runtime/browserAuthorizationHost.test.mjs,tests/runtime/browserAuthorizationHostSupport.test.mjs; tests=tests/runtime/authorityContract.test.mjs,tests/runtime/browserAuthorizationHost.test.mjs,tests/runtime/browserAuthorizationHostSupport.test.mjs
- feature/platform-evidence: pending: 六平台profile与真实攻击证据; type=doc; files=docs/_tooling/spec/0003-runtime-authorization-acceptance-execution.md; tests=docs/_tooling/spec/0003-runtime-authorization-acceptance-execution.md
- feature/execution: pending: G0映射与批次正式交付门禁；Browser宿主正式命令已登记但未执行、未生成正式proof; type=doc; files=docs/_tooling/plan/0049-runtime-authorization-system-development-plan.md,config/ofslAcceptanceCommands.cjs; tests=docs/_tooling/plan/0049-runtime-authorization-system-development-plan.md,tests/runtime/authorityContract.test.mjs,tests/runtime/browserAuthorizationHost.test.mjs,tests/runtime/browserAuthorizationHostSupport.test.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/product-not-run: pending: 本轮只编制和审查方案，T01-T24新增产品场景未运行; covers=policy/behavior,policy/real-security,policy/commands,policy/evidence,policy/scope,policy/review; reviewed=主控; datetime=2026-10-23T05:15:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

draft；已登记当前开发切片映射，正式验收按同候选证据分列。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按Plan0049首批与后续依赖执行；T11持久恢复仍required并独立阻塞，不阻塞无恢复声明的目录/易失切片。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

T01-T24及六平台完整保留，T09与停止门继续采用已批准OS I/O失败语义。T14真实BFCache用例及原件见Plan0049 currentStatus（本地历史证据 `temp/bfcache-cleanup-fix-1103/production-bfcache-4vZJbO/result.json`、`temp/bfcache-cleanup-fix-1103/tap.txt`）。该开发复测绑定固定2.8.1 WASM资产，1/1通过且0 skip；cleanup业务/I/O调用为0、cleanupErrors=[]、remaining=[]，不代表新2.8.2候选或正式proof。新Sol定向B审查已接受。系统sleep、T11持久恢复、强隔离、复合授权、其他required平台及完整新候选仍未闭合；OFSC验收由下游负责。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.1.0 内容修订 | 2026-11-03 | 映射BFCache到既有Browser runner及T14，开发证据不代替当前候选验收。
- 2026-10-23 0.1.0 内容修订：同步已批准OS I/O失败语义与Plan0049首批切片，保留T01-T24和真实平台验收。
- 2026-10-23 0.1.0：完整细化测试、命令、证据、AI执行卡和审查覆盖规则。
