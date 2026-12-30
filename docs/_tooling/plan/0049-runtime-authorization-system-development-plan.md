---
id: ofsl-runtime-authorization-system-development-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: _tooling
version: "0.2.7"
datetime: "2026-12-03T09:17:00+08:00"
---

# title [OFSL跨平台Runtime授权体系与权限组策略、可信宿主接入及分阶段安全验收开发方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

以iOS式可信身份和沙箱边界、Linux式最小权限和对象句柄为基础，复用R1 authority，完整规划权限组、策略、资源授权、撤销、SDK和六类平台的开发与验收。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| parent | 唯一上级入口 |
| overview | 目标、事实基线、授权与原方案保留范围 |
| scope | 文档所有权、实施写集与相邻计划 |
| implementationPlan | 依赖顺序、执行卡、裁定表和交付物 |
| timeline | 阶段与完成门 |
| risks | 已识别执行风险及处理 |
| structuredRules | 可追踪约束 |
| featureList | 功能与实施状态 |
| acceptanceRecords | 方案及产品验收的区别 |
| currentStatus | 当前阶段与下一步 |
| versionHistory | 版本历史 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL开发文档入口](../../development/README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

建立职责独立、实现集中、SDK统一使用、宿主按需部署的Runtime授权子系统。权限组管理动作，PolicyBinding绑定主体和资源，grant承载实际授权，现有Runtime authority负责授权存活与真实提交仲裁，平台机制提供真实隔离。OFSTD/既有Foundation继续提供其已准入基础能力；业务应用负责登录、用户、租户、组织和业务角色规则。

本文是新增授权策略能力的唯一主计划，配套规格只细化本计划，不成为并行计划。保留原完整方案的14部分内容并细化为可执行任务；无代码实现、安装、部署或跨仓授权可从本文的draft状态自动推导。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

源码基线为`dc5b40c5b4e3bd5870b08a946093540c31c90b8d`，核查日期2026-10-23。工作区已有未跟踪`tools/`由外部工作留下，本任务不触碰。此基线用于阅读定位，实施前须刷新HEAD和相关差异，不把旧行号当作当前证据。

| 事实 | 源码/权威入口 | 当前结论 |
|---|---|---|
| RFC-0031 accepted，A路线、OFSL为宿主owner | `docs/rfc/RFC-0031-runtime-owner-capability-io-commit.md` | 已批准的R1本仓实施测试不重新审批；新增策略公共面仍须合同裁定 |
| authority、owner、grant、可信Context与提交仲裁存在 | `cpp/runtime/ofsn_authority.h`及实现族 | 复用原语，不重建issuer/registry/fence |
| 生产Bind返回NOT_SUPPORTED | `cpp/runtime/ofsn_authority.cpp` | 真实保护宿主、认证和隔离尚未完成，测试夹具不代替 |
| 单Context绑定单grant；grant为单URI与exact/subtree | `cpp/runtime/ofsn_authority_state.hpp` | 多根保持多个授权，组合操作须增补合同 |
| Context绑定消耗累计预算 | `cpp/runtime/ofsn_authority.cpp` | destroy不返还；SDK不得逐HTTP请求无限bind |
| 旧JSON Context及部分旧文件入口保留 | `cpp/runtime/ofsn_context.cpp`、文件DSL/Core | 保留兼容语义，不能自动成为新的可信route |
| R2和真实安全未闭 | Plan0005、RFC-0031 | 可信Context存在不代表文件逐I/O授权已接通 |
| 现有构建入口支持web与桌面host选择 | `scripts/lib/ofslBuildPlatforms.mjs` | Android/iOS正式构建、桥接、包与真机证据仍需准入 |

文档记录的R1本地测试、公开消费及full阶段结果只作历史定位；本轮不重新签发这些产品结论。Plan0021为superseded，不能恢复其旧`_with_auth`路径。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

Runtime/PAL、Compiler、Generator、Core、SDK、平台宿主、测试与发布维护者。执行者必须从本计划定位任务，再读该任务要求的规格；不得仅看功能清单后自行猜测接口、授权来源或平台能力。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本轮用户已批准：先完成Plan0049权限基础及V6.3所需宿主能力，再由Plan0005补齐V6.3文件接口，最后集中完成Plan0042全新2.0.0本机候选验收。由GPT-6.1-sol/high执行独立批次、主控把关。六平台其余required目标保留并分列；既有R1与OS I/O失败修订批准继续有效。新公共字段、受管管理面及新增宿主profile仍按G0形成具体RFC合同后裁定，不将顺序批准代替新安全边界批准。

本文不提供用户数据库、OAuth/OIDC实现、租户管理后台、任意策略脚本、首版递归组或通用委托链。不默认安装全局daemon，不自动选择RFC-0031未选的B路线，不恢复Node/N-API等退役SDK target。上述边界不删除六平台、Web服务、多组多资源或撤销等原始目标。

### retainedContent [原方案保留映射]

| 原方案部分 | 保留位置 | 本轮细化重点 |
|---|---|---|
| 1 源码基线 | 本节与规格0001 | accepted R1、生产Bind未开放、旧Context差异 |
| 2 Runtime定位 | 规格0001职责表、规格0002编译链 | OFSTD依赖方向与唯一authority |
| 3 平台与开源借鉴 | 规格0002平台表和参考来源 | iOS/Linux基础，Windows/Android/Tauri/Cedar等优点与边界 |
| 4 核心数据模型 | 规格0001对象、字段、组规则 | 分类、版本、身份、来源及上限 |
| 5 策略求值 | 规格0001范围证明与求值顺序 | 防动作/资源笛卡尔积、deny孔洞、枚举保密 |
| 6 Web服务使用 | 规格0002服务接入 | 可信业务claims、会话/owner映射、无逐请求setuid |
| 7 更新与撤销 | 规格0001发布状态与失效表 | 同fence、持久化与生效分开、失败窗口 |
| 8 多Runtime/多资源 | 规格0001域与规格0002组合操作 | 同域原子性、跨域部分失败、双端完整授权 |
| 9 Context缓存与长期运行 | 规格0001寿命和配额 | 累计预算、有界复用、owner排空与全局限额 |
| 10 平台落实 | 规格0002六平台工作包 | 真实隔离、移动Provider差异、Browser绕过 |
| 11 启动/持久化/运行安全 | 规格0001与0002 | bootstrap证据、重启失效、审计和锁序 |
| 12 编译链/ABI/SDK | 规格0002编译链表 | 唯一DSL、增补ABI、旧路径兼容、同向量 |
| 13 开源采用 | 规格0002参考决策 | 首版不默认引入引擎，未来采用须POC |
| 14 开发/验收 | 本计划G0-G7、规格0003 | 精确任务、前置、命令、结果和停止条件 |

保留全部主题不等于保留歧义。本轮自审和独立审计纠正的语义须在审查记录中列出原问题、修订与理由；禁止静默删除目标来换取计划可执行。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 所有者/路径 | 本计划职责 | 约束 |
|---|---|---|
| 本计划0049 | 新增Runtime权限目录、组、绑定、策略生命周期及统筹平台验收 | 不接管已有文件算法或分发主线 |
| 配套规格0001 | 策略、身份、grant映射与一致性 | 提案细则；待G0批准后同步对应正式SPEC/RFC |
| 配套规格0002 | 可信宿主、平台Provider、SDK和集成 | 每平台显式准入，禁止自动部署 |
| 配套规格0003 | 测试编号、命令入口、证据和执行规程 | 拟增测试明确标识，不能声称已存在 |
| Plan0005 | filesystem R2、真实句柄、copy/move等文件leaf | 0049引用和增加必要依赖，不创建第二文件实施链 |
| Plan0048/Plan0008 | 库/SDK便利交付、条件服务准入、pack/materialize | 0049消费原链，不造manifest2或另一个Provider |
| `cpp/runtime/ofsn_authority*`、`ofsn_context*`、聚合头 | 唯一授权实现与受控增补 | R1符号/layout/语义按冻结合同保留；新模式须显式 |
| `ofsl/dsl`、Compiler、Generator、registry | 权限元数据、目录及包装机械生成 | G0先定位具体文件；只改批准写集，IR/IDL仅正式生成 |
| `cpp/core/filesystem`、既有PAL Provider、`packages/ofsl-runtime/src` | 受控route、句柄与SDK接入 | Core算法不分平台复制，SDK不重新求值策略 |
| `scripts/lib/ofslBuildPlatforms.mjs`及既有构建/SDK脚本 | 移动准入和打包必要增补 | 在原循环扩展，准确架构/SDK版本由G0-P冻结 |
| `tests/runtime`及既有Compiler/Generator/SDK/模块测试 | 增补真正反例、竞争与公开消费 | 不以mock、正则静态断言代替真实I/O/隔离 |
| 文档与必要索引、AIAudit doc-op | 当前轮可写集 | 受管create/update；单文件小于40KB，UTF-8无BOM/LF |
| 外部仓、Junction、tools、冻结receipt/B/S48 | 只读或排除 | 不安装、修改PATH、push、部署、清理他人材料 |

配套文档：

- [策略与生命周期规格](../spec/0001-runtime-authorization-policy-contract.md)
- [平台与集成规格](../spec/0002-runtime-authorization-platform-integration.md)
- [验收与执行规格](../spec/0003-runtime-authorization-acceptance-execution.md)

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### entryProtocol [每个执行批次的入口]

- [ ] **E00**：读取本计划currentStatus、相关规格及对应已批准RFC，刷新HEAD/dirty/link/外部owner。列出本批输入、精确可写文件、预期行为和未授权项。
- [ ] **E01**：核对G0裁定和依赖状态；已有R1批准不重复询问。仅某项未决时阻塞其依赖任务，继续可独立的已授权任务。
- [ ] **E02**：把本批测试编号映射到真实用例与正式runner；新增行为先复用/补真实RED，文件长度和原子写集按实际风险检查。
- [ ] **E03**：按共同owner集中实现，完成聚焦验证后再跑对应批次门禁；禁止每个文件重复全量CI。
- [ ] **E04**：主控审查差异、验收最终行为、更新唯一计划与记录；本地提交与push/安装/部署分开。不得用计划勾选替代证据。

### g0 [G0 合同与实施准备]

- [ ] **G0-A 基线与权限清单**：盘点全部26个registry契约单元并迁移新schema所需的纯权限元数据，保证原all-modules Compiler入口完整；交付和可签发目录仅投影原activeProfiles的14单元，不能把staged纳入交付。标记assignable action与verification condition，绑定requires、cSymbol、Context位置及Provider入口；目录从DSL/IDL机械生成，字段和兼容身份由G0 RFC唯一规定。
- [ ] **G0-B 决策和批准**：依下表完成公共ABI、managed mode、组更新、复合操作和保护宿主合同。新增公共面走RFC；原R1作为依赖，禁止改写accepted事实或把本计划draft当accepted。
- [ ] **G0-C 测试设计**：把规格0003的T01-T24逐项绑定输入、允许/拒绝结果、敏感副作用观测点、Native/WASM/平台要求、真实runner。缺测试工具时先查既有工具，不自行安装。
- [ ] **G0-P 平台准入表**：冻结六平台的宿主/guest形态、CPU架构、最低OS/内核/浏览器/SDK版本、Provider能力、资源保护、真实攻击模型和设备/CI owner。所有required格有明确负责人；缺设备标blocked，不删平台或降低required。
- [ ] **G0-D 交付版本与写集**：核对`openfsn.package.json`及原分发方案，记录各包独立版本/ABI/schema组合、实际文件落点与父计划引用。阶段是依赖工作包，不自动成为可发布软件版本。

| 决策ID | 必须冻结的输出 | 未完成时禁止的动作 |
|---|---|---|
| D01 | 新权限元数据字段、分类、requires的AND语义、生成目录schema及verification可信证明入口 | Compiler/Generator猜测字段或按名字分类，用普通组字符串伪造可信条件 |
| D02 | managed authority激活、管理接口精确输入输出、全部签发入口封顶及错误映射，合法read通过新route的接线 | 仅SDK检查、未配策略生产默认允许；分类完成就假定旧字面scope检查已适配 |
| D03 | 组revision与来源失效；保存/CAS/应用/恢复顺序；候选基线/身份/操作ID/域/恢复资格及冲突结果 | 失败旧候选重启扩权、按最后写入文件恢复、声称跨磁盘/跨域原子事务 |
| D04 | multi-resource新route、各leg角色与context@index0/owner/ABI映射 | 把单grant Context当授权集合，放大根范围 |
| D05 | 真实bootstrap/认证协议、保护边界及各平台实例映射 | 开放生产Bind、信任自报参数/环境开关/测试fixture |
| D06 | 可配置上限的默认值/硬上限/错误、expiry与受信时间来源 | 不限组/owner/重试/预算或擅改R1 expiry含义 |
| D07 | 文件URI、对象身份、rename/rebind、list/exists/stat可见性及mutation提交合同 | 直接开放新安全文件route或靠路径前缀宣称隔离 |
| D08 | Android/iOS/macOS/Browser准确目标和强隔离可支持边界 | 将桌面编译通过当作移动或guest安全通过 |

G0输出必须写入相关受管RFC/SPEC精确条目并链接回本计划。当前执行卡所有实现相关字段、唯一owner及适用T01-T24预期闭合后方可实施；无实际平台条件的任务保持blocked。用户已批准先交付权限基础及V6.3所需宿主，D04复合资源和其余平台准入保持required独立执行，不作为无关当前单资源代码的隐含前置；其字段未批准时仍禁止相关实现或通过声明。

### g1 [G1 权限目录与有界策略模型]

- [ ] **G1-1**：实施获批DSL元数据→IR单次Verify→IDL→Generator目录投影，覆盖未知权限、重复ID、非法分类和新增API不自动进入旧组的负例。
- [ ] **G1-2**：在现有Runtime内部实现不可变策略候选、组、主体绑定、typed selector和deny优先规则。policy parser/validator/evaluator各自单责，所有数据有上限，错误拒绝整个候选。
- [ ] **G1-3**：实施范围覆盖与deny相交证明：宽grant不能包含策略拒绝孔洞；不能证明时缩小到可证明的exact请求或拒绝，不自动改变调用范围。保留动作与资源配对。
- [ ] **G1-4**：给新能力写Native/WASM相同向量与异常/内存失败验证。交付物为正式目录、契约和测试，尚不能宣称生产可信宿主已可用。

按切片检查前置：G1-1仅依赖已批准D01及对应G0-A/C/D；G1-2/3依赖已批准D02/D06和D03内存发布部分。持久存储/恢复仅阻塞G2-4及T11持久恢复子项，不阻塞无恢复声明的易失批次。owner仍为原Compiler/Generator与Runtime，主控维护共享schema/registry；T01-T05、T19/T20按切片验收，纯工具链用ci:tooling，不重复全量。

### g2 [G2 R1上的策略封顶与原子失效]

- [ ] **G2-1**：扩展R1私有GrantState来源关联、索引和managed authority状态；保留同一token/grant/Context，不另发可独立续权的SDK快照。
- [ ] **G2-2**：全部受管签发入口执行相同策略上限，直接R1调用也不能绕过当前deny。managed mode是显式新合同，不无声改义既有R1未受管夹具路径。
- [ ] **G2-3**：prepare候选、预分配索引和输出；在现有authority仲裁内检查expectedRevision并一次发布策略和受影响grant失活。发布前任何失败保留旧有效状态；无需失效的grant不得被误扩权。
- [ ] **G2-4**：落实保存/应用/确认的管理结果及D03冻结的持久化并发顺序；同expectedRevision候选失败后不得借重启生效。内存已发布后的确认失败如实报告已生效或确认未知，不返称未改变、不复活旧grant。
- [ ] **G2-5**：验证issue/update/revoke/begin/commit/shutdown真实竞争、同线程重入、锁序、输出发布、generation耗尽/上限处理及慢Provider行为。

前置：G1及本批所需D02/D03/D06；D03持久化前置仅约束G2-4，其余按实际依赖推进。写集为原authority实现族和Runtime测试，新文件不得超过40KB。T06-T11/T21按切片接入原node --test tests/runtime/authorityContract.test.mjs及获批新用例；Native/全局交付最终仍须npm run ci。

### g3 [G3 SDK、服务身份与长期运行]

- [ ] **G3-1**：生成宿主管理面与guest使用面，凭据不进入guest；按Principal/issuer/audience/应用/租户/认证会话/owner/grant/generation/实例关联复用Context。
- [ ] **G3-2**：实现owner排空/轮换、累计Context预算、authority总owner/资源/来源记录限额和准入速率；不在destroy后返还累计预算，不靠不停建owner规避限制。
- [ ] **G3-3**：Web服务从已验证业务会话取得claims，认证协议把请求绑定到实际owner；没有可信业务claim时不得自建用户/租户信任。多租户同字符串URI必须保持独立资源域。
- [ ] **G3-4**：处理异步借用、取消、异常、close/teardown以及两消费者共享缓存，校验旧Context/旧会话/错实例无法续权。

前置：G2；管理接口批准。owner：Runtime/SDK，业务身份只定义可信集成合同，不改业务仓。验收：T12-T15、T20，沿`tests/runtime/check-ofsl-runtime.mjs`、`resourceOwnerTeardown.test.mjs`与生成签名测试扩展。SDK通过不代替bootstrap完成。

### g4 [G4 真实保护宿主与同域集成]

- [ ] **G4-1**：按A路线实现OFSL-owned保护宿主、实际启动认证、私有Provider资源和受认证调用通道；协议认证绑定到实例/主体/owner/资源域，不接受用户自行注入的trusted callback。
- [ ] **G4-2**：分别验证伪造/复制宿主、错启动实例、同SID/同UID其他进程、错误origin、handle复制/注入和Provider替换；生产Bind仅在对应profile准入通过时开放。
- [ ] **G4-3**：接通现有C ABI/SDK，部署方式按平台profile选择；独立全局服务、系统安装/账户权限变更和跨仓消费分别取得已有或新增明确授权。
- [ ] **G4-4**：跨域管理只报告逐域应用状态；若产品要求全应用原子性，将相关敏感I/O收束到同一真实authority并验认证消息映射。禁止跨WASM指针或远端允许后guest本地I/O。

前置：D05/D08，G2/G3可先用功能夹具进行合同测试，但夹具不进入生产。验收：T16/T17/T22，对应平台真实攻击测试；未具备平台运行体时明确blocked，不以test-only注册让Bind成功。

### g5 [G5 文件R2及组合授权消费]

- [ ] **G5-1**：把本计划策略前置接回Plan0005的R2文件声明/生成/资源envelope。一个操作同时验证requires、grant、owner、root/object绑定及Provider存活。
- [ ] **G5-2**：先闭环只读打开/读取/定位/metadata及纯清理，验证root-handle confinement、符号链接/重解析点、错误资源身份和撤销后已有handle拒绝。
- [ ] **G5-3**：D04/D07批准后新增复合授权route；source/destination/组合动作在同fence验证，不把多个单grant commit串行包装成原子复合授权。
- [ ] **G5-4**：按Provider准入开放create/write/truncate/delete/copy/move。按已批准修订，参数/授权/撤销前置拒绝零副作用；进入系统I/O后如实报告失败及可能部分提交，仅成功status的count有效，位置不明句柄停止后续读写，无自动重试或回滚。保留short-write OK+count；copy/move及跨owner/tenant/authority转移仍须专门合同，未批准不得借单资源写入扩范围。

前置：G2/G3与相关真实宿主；文件实现仍由Plan0005唯一owner执行。验收：T04/T05/T10/T18/T23、现有文件原始runner、Native/WASM同向量及公开消费。不得修改原单符号ABI来偷偷接入多grant。

### g6 [G6 六平台能力与真实安全]

- [ ] **G6-WIN**：Windows保护进程、DACL/IPC/handle归属及同SID攻击；桌面正常运行与isolated-guest分别验。
- [ ] **G6-LNX**：Linux专用保护身份/权限、root dirfd/受限解析；检测openat2/Landlock等真实支持，同UID与预开FD攻击分验。
- [ ] **G6-MAC**：macOS现有目标、签名/sandbox/授权资源生命周期，按实际宿主能力独立准入。
- [ ] **G6-AND**：Android NDK/JNI/CMake原链、UID/SELinux/Binder/SAF，真机撤销/Provider断开、pipe/seek/atomic差异。
- [ ] **G6-IOS**：iOS工具链/ObjC++/应用宿主、entitlement与security-scoped资源/文件协调；真机、应用生命周期、同进程guest边界。
- [ ] **G6-WEB**：Browser/WASM实例、origin/storage隔离、可信宿主通道；同origin脚本和直接OPFS绕过攻击，不能只测WASM内存隔离。

这些是同一项目required目标，各平台可在合同稳定后独立并行，保留未完成清单。可信应用内部模式可先交付对应能力，但不得抬升为isolated-guest通过。任何缺系统特性而无法保证合同的路径，返回unsupported并记录准入缺口。

### g7 [G7 正式交付与收口]

- [ ] **G7-1**：通过原registry/profile/manifest/pack/materialize交付，同候选头/库/DLL/WASM一致，fresh consumer仅消费正式包/公开头/CMake imported targets。
- [ ] **G7-2**：按规格0003执行受影响focused与原完整必需门禁、全局aiaudit及文档诊断；记录实际退出码、跳过、未运行与metadata partial。
- [ ] **G7-3**：分列功能、本地交付、每平台安全、外部consumer与正式release；缺任一required项不得关闭全目标。
- [ ] **G7-4**：更新权威文档/进度/日志，主控核对来源、差异与冻结边界，按授权本地提交。清理只限本任务已确认无用temp；发布/push/系统安装仍需明确授权。

### delegation [代理执行规范]

每张任务书必须含：本计划和相关规格编号、当前HEAD与dirty owner、唯一任务ID、前置证明、允许读/写的精确路径、禁止修改区、测试编号/命令/预期结果、失败停止条件及交付格式。共享ABI/schema/registry/版本/索引/最终验收由主控或唯一指定owner维护。子代理不能把静态检查、fixture或本机测试冒充生产安全；主控必须独立检查关键差异和实际输出。

### firstDevelopmentBatch [首个开发批次与最小决策]

首批G1-1仍按RFC0035 D01原合同执行，2026-10-23用户已明确批准；随后明确批准D02七ABI、D03内存CAS/来源失活/查询去重及D06有限租约/限额。用户再授权范围内自主裁定，首批所需宿主选Windows Native trusted-application与Browser真实MEMFS易失路径，rename选原对象能力语义，精确边界归RFC0035和规格0001/0002。上述批准不扩大动作类别、平台或强隔离声明；持久恢复及其他未批公共面仍proposed/required，目录通过不代签Runtime、文件或候选验收。

RFC-0026首批：Linux profile/部署/启动字段依现有0004 R02及D05台账；沿当前Ubuntu24.04.5/x86_64/kernel6.8.0-147/ext4/Yama2、H/G 61010/61011、strict SSH 127.0.0.1:<ssh-port>及systemd transient Type=exec。新数据根由required profile指定为唯一/opt/ofsl-d05-formal-host-*。旧“owner定新Broker/launch”仅链接0004，不新增Broker/launcher。测试执行/CI owner=OpenFSN-OFSL主代理；生产、外部、人类owner仍由G0-P真实登记，不代填/代签。本批只新增test-only Guest/runner，不改H生产授权链或SOCI/SQLite/MariaDB封装；同一H/G pair跑11项正常业务操作及T16/T17/T22/T23，映射见[规格0003](../spec/0003-runtime-authorization-acceptance-execution.md)。缺profile则required失败、不skip；Bind=-5，其他平台G0-P/G4仍未完成。

### linuxTrustedBatch [Linux可信应用本机批次]

2026-11-03依用户“其他的不懂，本机继续，自己决定”授权本批Linux Native trusted-application；公共配置仅增补[RFC0035](../../rfc/RFC-0035-managed-authorization-policy-and-trusted-host-profiles.md#linuxTrustedApplication)，不新增ABI/DSL/第二Runtime、不代签其他未批范围。D05/D08仅补本profile边界；G0/G1/G6及六平台required未结项。基线2.8.2/候选2.8.3；升版/构建/交付归对应owner及正式证据，本节不表示产物已存在。

| 入口 | 本批固定边界与验收 |
|---|---|
| G0-P 本机 | WSL2 Ubuntu26.04/x86_64;kernel=6.6.87.2-microsoft-standard-WSL2;glibc2.43/uid0;CMake4.2.3/Ninja1.13.2/GCC15.2/Node22.22.2/npm10.9.7/Python3.14.4。WSL证据不外推生产Linux/其他CPU/同UID强隔离。 |
| 文件系统 | 准入ext4/tmpfs；能力/限制见0002 Linux。9p/v9fs探测不符稳定对象合同即拒；非9p不得默认准入；生产Provider不mount/创测试环境。 |
| G0-C | 复用0003 Linux映射及trustedProvider/publicSyncFilesystem/syncFilesystem入口；验root目录、对象rename/同名替换、真实I/O/撤销竞争；公开生成C++ SDK须链接本批Linux .so。静态检查、Windows DLL、OFSTD旧receipt不能代替。 |
| 实施/收口 | 受管增补及独立审查后启新Provider；复用Root/File/PreparedOpen/Metadata及authority ticket/fence。focused后集中Full；固定版本/候选、公开消费者、审计/hooks按原门禁；OFSC仅下游。 |

数据仅存本批临时根；编译/日志/证据留测试挂载外。私有namespace测试不改父namespace/系统账户/ACL/服务，保留失败原件；探测通过不代表OFSL产品/Linux整体验收。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| G0 | 精确合同与可执行准备 | 依裁定和设备可用性，不承诺日历工期 | 已批准字段/ABI/平台表和测试映射 |
| G1-G2 | 目录、策略、R1来源与原子更新 | G0依赖完成后 | 双轨功能与竞争证据 |
| G3-G4 | SDK长期运行与真实可信宿主 | 相关合同完成后 | 公开接入及保护宿主证据 |
| G5 | 原文件链安全消费 | 依R2/Provider合同 | 单资源与复合操作可验结果 |
| G6 | 六平台独立准入 | 可并行但不得遗漏required目标 | 每平台功能/隔离/设备结果 |
| G7 | 原交付链与发布门 | 所有适用前置完成后 | 正式包、公开消费、审计与完整状态 |

版本规则：本文件0.1.0是文档版本；软件版本沿`openfsn.package.json`及独立包计划，不强制生态锁步。产品小版本只有在其声明范围真实闭环后才可发布；阶段半成品不得虚报独立稳定版本。

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 控制与剩余边界 |
|---|---|
| grant范围包含deny孔洞 | 发行前完整范围证明，无法证明则拒绝或由调用方明确申请更窄范围 |
| 已有handle绕过策略变化 | 来源索引失活同一GrantState，逐次I/O重验和真实攻击验收 |
| 宽锁遇到慢I/O | 保持正确仲裁，记录时延与Provider限界；禁止解锁后I/O或伪造取消 |
| 多实例误报原子撤权 | authority域明确，跨域逐一确认；失联保持unknown |
| 保存成功与撤权成功混淆 | 管理结果区分持久化/应用/确认，崩溃恢复不恢复活动token |
| 移动平台能力不等价 | 明确profile/capability，真实设备证明；unsupported不等于整个平台目标完成 |
| 计划过细形成第二真源 | 0049只管新增策略，文件/分发仍引用原owner；支持规格各管一个合同 |
| AI猜测未决字段或跳过门禁 | D01-D08及任务停止条件显式；原14主题保留映射与独立复审 |

### designReview [自审及指定模型独立审查处置]

2026-10-23，主控完成源码对账及首轮改进后，将本主计划、策略规格、平台规格、验收规格的完整草稿交由`GPT-6.1-sol / max`只读审查。代理阅读全文并定向核对R1、文件契约和原计划；主控复核其引用后处置如下。审查对象是开发方案，未运行产品测试，不构成新增公共合同批准。

| 编号 | 审查发现与触发 | 主控判断与修订 | 验证/后续 |
|---|---|---|---|
| SELF-01 | 现有R1累计Context预算、单grant、同fence真实I/O、未开放生产Bind容易被遗漏 | 保留原语，补全G0-G7依赖、额度轮换、真实保护宿主及兼容边界 | 规格0001 R08-R16、规格0002 P01-P16 |
| SELF-02 | 宽subtree穿过deny孔洞、来源变更、跨域撤权和复合操作容易被过度承诺 | 增补范围覆盖证明、逐动作来源、同域原子发布、逐域结果及多leg合同 | T04-T09、T18/T22；未实施 |
| REVIEW-01 P1 | 按实际发现隐藏条目才拒绝list，会通过成功/失败泄露存在性 | 采纳；改为读取成员前按策略判断完整披露资格，不能证明则统一拒绝 | R07及T05存在/不存在成对场景；对账`filesystem_core.cpp`枚举行为 |
| REVIEW-02 P1 | 两候选同revision，失败的较宽desired可能在重启覆盖已生效缩权 | 采纳；expectedRevision覆盖持久化关联顺序，候选保存与恢复资格分开；冲突/未知不得恢复扩权 | R11、D03、G2-4、T06/T11；R1当前无持久化CAS，须新合同补齐 |
| REVIEW-03 P2 | 把grant失效和owner shutdown后清理混成同一期望，可能破坏R1终态 | 采纳；拆成owner存活时纯清理、close BUSY、shutdown后旧引用拒绝 | T10a/T10b/T10c；对账`ofsn_authority.cpp`及现有Native终态测试 |
| REVIEW-04 G0 | verification分类不会自动改变R1按scope字面检查的行为 | 采纳为精确G0输出；证明入口与action合取，补合法read正例，禁止普通组伪造条件 | R02、D01/D02及T01；未新增ABI或改写原语 |
| REVIEW-05 G0 | 真实bootstrap协议、平台边界、rename和同步Provider仍需冻结 | 保留已明确G0门；禁止从方案文字直接开放生产Bind或弱化不支持路径 | D05/D07/D08，规格0002及原Plan0005共同落地 |

审查未提出需要删除的主题或另建authority/Provider。原14个主题及实质设计通过保留映射核对；该结论是主题与合同覆盖审查，不声称原聊天逐字比对。正式排版仅将R01-R16、P01-P16、V01-V13移入受管模板合法槽位，每个原条目恰好保留一次；技术修订以本表列明的安全改进为准。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/single-authority: 复用R1唯一authority/grant/fence并保持Plan0005文件owner及原交付链; bind=feature/contract,feature/policy-runtime,feature/file-integration
- policy/source-only: 权限目录来源DSL/IDL，单次Verify、生成包装和同一Core语义; bind=feature/catalog,feature/sdk
- policy/least-authority: 完整绑定求值、deny优先、宽grant范围证明、默认拒绝; bind=feature/policy-runtime
- policy/atomic-domain: 同域策略发布与受影响grant失活在原fence同一发布点，跨域不宣称原子; bind=feature/policy-runtime,feature/host
- policy/lifecycle: Context累计预算和owner配额有界，清理无隐式敏感副作用; bind=feature/sdk,feature/file-integration
- policy/platform-evidence: 六平台profile逐项准入，真实bootstrap/隔离/Provider证据不能由fixture替代; bind=feature/host,feature/platforms
- policy/authorization: 用户已批准权限基础与所需宿主先行、随后V6.3文件接口及0042集中验收；新增公共面与安全边界按G0具体合同裁定，已有R1和OS失败修订批准继续有效; bind=feature/contract
- policy/evidence: 功能、本地交付、平台安全、consumer、release分列，未运行不记pass; bind=feature/acceptance
- policy/preserve-scope: 原14部分全保留，修订有理由，所有required平台/能力未完成保留清单; bind=feature/contract,feature/platforms

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/contract: partial: D01/D02/D03内存部分/D06及当前trusted-app与R2合同已按原条目批准；持久化与其他未批公共面仍保留; type=doc; files=docs/_tooling/plan/0049-runtime-authorization-system-development-plan.md; tests=docs/_tooling/plan/0049-runtime-authorization-system-development-plan.md
- feature/catalog: partial: 26源新格式与active14/ofstd唯一机械目录已实现，定向回归通过，完整tooling尚待闭合; type=code; files=ofsl/dsl/modules/filesystem/filesystem.ofsl.ts; tests=tests/generator/canonicalContextPublicSurface.test.mjs
- feature/policy-runtime: partial: 原authority内CAS、来源失活、租约/预算/审计；受控SQLite exact动作复用原selector；`DatabaseMapping`逐项赋值；PAL引用全限定，待集成验证；持久化/总验收保留; type=code; files=cpp/runtime/ofsn_authority.cpp,cpp/runtime/ofsn_authority_state.hpp,cpp/runtime/ofsn_policy_model.cpp,cpp/runtime/ofsn_policy.cpp,cpp/runtime/ofsn_policy_state.hpp; tests=tests/runtime/authorityContract.test.mjs,tests/database/**
- feature/sdk: partial: 公开verified Context机械桥接与真实File.ts消费通过；服务认证集成和长期复用总门仍保留; type=code; files=packages/ofsl-runtime/src/index.js; tests=tests/runtime/check-ofsl-runtime.mjs,tests/runtime/resourceOwnerTeardown.test.mjs
- feature/host: partial: Windows可信应用和Browser MEMFS已验；BFCache见记录。Linux Provider与CLOCK_BOOTTIME已接，SQLite映射复用既有roots；EM_JS`''→""`适配WASM编译；Linux完整消费、六平台/强隔离及生命周期总门未闭合; type=code; files=cpp/runtime/ofsn_authority.cpp,cpp/pal/filesystem/filesystem_provider_linux.cpp,cpp/pal/filesystem/filesystem_provider.cpp,cpp/runtime/ofsn_policy_host.cpp,cpp/runtime/ofsn_policy_host.hpp; tests=tests/runtime/authorityContract.test.mjs,tests/runtime/browserAuthorizationHost.test.mjs,tests/runtime/browserAuthorizationHostSupport.test.mjs,tests/filesystem/trustedProvider.test.mjs,tests/database/**

### integrationAndAcceptance [集成与验收]
- feature/file-integration: partial: Plan0005七同步接口Native/Browser及公开C++/TS已通过；复合授权和新候选完整门禁未闭合; type=code; files=cpp/core/filesystem/filesystem_core.cpp; tests=tests/runtime/authorityContract.test.mjs
- feature/platforms: pending: 六平台构建Provider及真实隔离; type=code; files=scripts/lib/ofslBuildPlatforms.mjs; tests=tests/runtime/authorityContract.test.mjs
- feature/acceptance: partial: focused与公开消费已取证；工程和新候选见Plan0045，安全总门及required目标未闭合; type=code; files=scripts/ci/ofsl-ci.mjs,config/ofslAcceptanceCommands.cjs; tests=tests/runtime/authorityContract.test.mjs,tests/runtime/browserAuthorizationHost.test.mjs,tests/runtime/browserAuthorizationHostSupport.test.mjs

上列现存tests仅为拟扩展的runner/回归锚点，不证明尚未开发的新能力或平台已被覆盖。精确新用例清单与准入条件见规格0003，G0-C必须补齐。

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/linux-d05-formal-vm-20261203: pass: D05受控VM 21/21+VFS/nocreate全绿(详见0004)，独审PASS，Bind仍-5; covers=policy/single-authority,policy/atomic-domain,policy/platform-evidence; reviewed=OFSL-main; datetime=2026-12-03T09:17:00+08:00
### closeout-batch-38182171bca556f2 [本批验收记录]

- test/closeout-38182171bca556f2: pass: verified AcceptanceProofV1; receiptId=sha256:38182171bca556f2d2f42300748e156ae57d2512a943b287fe545b662a1fbe1f; receiptRef=.openfsn/aiaudit/TrustLoop/AcceptanceCloseoutReceipts/38182171bca556f2d2f42300748e156ae57d2512a943b287fe545b662a1fbe1f.json; proofHash=sha256:efec2297d881353fbd4762a2d7e4c7ec58702395a8d9795a374e869d8d17da0f; proofRef=.openfsn/aiaudit/TrustLoop/AcceptanceProofs/efec2297d881353fbd4762a2d7e4c7ec58702395a8d9795a374e869d8d17da0f.json; commandId=ofsl.browser-authorization-host; commandSpecHash=sha256:6728423f35c025969645974a9975ad9e74f779186d054ae78cf0fb03534f80fe; scope=changed-set; tests=tests/runtime/browserAuthorizationHost.test.mjs,tests/runtime/browserAuthorizationHostSupport.test.mjs; covers=policy/single-authority,policy/source-only; reviewed=proof-verifier; datetime=2026-11-15T04:11:29.222Z

### closeout-batch-0fc1310d75d4086b [本批验收记录]

- test/closeout-0fc1310d75d4086b: blocked: 历史验收原件缺失，需重新验收; commandId=ofsl.browser-authorization-host; covers=policy/single-authority,policy/source-only; reviewed=proof-verifier; lossRecoveryOp=docop_43551a75005ee127e0ac3d921d912701ddc4e76ce7580602b46fcd9ca5bac3ae; datetime=2026-11-04T03:46:13.909Z

### previous-acceptance-records [先前验收记录]

- test/design-review: pass: 完整四份草稿经主控自审和GPT-6.1-sol/max独立审查，三项必修建议及verification接线改进已采纳，产品与公共合同批准另行验收; covers=policy/preserve-scope,policy/authorization,policy/lifecycle,policy/atomic-domain; reviewed=主控与GPT-6.1-sol/max; datetime=2026-10-23T05:35:00+08:00
- test/product-not-run: pending: 本轮为方案审计与文档创建，未运行产品CI、平台攻击或release验收; covers=policy/evidence,policy/platform-evidence; reviewed=主控; datetime=2026-10-23T05:15:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

closeout

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前命令的可信验收证据已验证并完成收口。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

AcceptanceProofV1通过freshness。2026-12-03 Linux D05受控VM 21/21+VFS/nocreate全绿，详录[规格0004](../spec/0004-runtime-authorization-linux-startup-and-isolation.md)；Bind仍-5，G0-P/六平台未闭环。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.2.7 | 2026-12-03 | 同步D05受控VM 21/21+VFS/nocreate验收PASS；Bind保持-5。
- 0.2.6 | 2026-12-01 | R02
- 0.2.5 | 2026-12-01 | Runtime锚点同步。
- 0.2.4 | 2026-11-30 | D05 R02 P→H细则入Plan。
- 0.2.3 | 2026-11-29 | 补充 RFC-0026 首批顺序、profile 前置和强隔离验证边界。
- 0.2.2 | 2026-11-03 | 登记BFCache开发切片及固定旧资产边界，保留全部required安全和平台缺口。
- 2026-10-23 0.2.1：方案落盘并按实际依赖拆首批，保留新公共合同待批、原权限范围及全部未完验收目标；没有产品实施。
- 2026-10-23 0.2.0：按用户批准调整权限基础、V6.3接口、0042候选验收顺序；明确当前执行卡边界并同步已批OS I/O失败合同。
- 2026-10-23 0.1.0：保留完整原方案，建立唯一增量主计划、配套规格、依赖执行卡和验收边界。
