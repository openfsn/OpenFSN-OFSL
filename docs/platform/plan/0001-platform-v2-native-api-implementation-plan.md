---
id: ofsl-platform-v2-native-api-implementation-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: platform
version: "1.11"
datetime: "2026-12-26T19:25:00+08:00"
---

# title [platform v2 跨平台原生与浏览器系统 API 直接封装、授权隔离与双轨验收附加实施计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

冻结 `platform` v2 25 项原生与浏览器系统查询 API 的契约、PAL 分层、权限隔离与双轨验收边界。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围 |
| `implementationPlan` | 实施方案 |
| `timeline` | 里程碑 |
| `risks` | 风险 |
| `structuredRules` | 约束规则 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[platform 原模块总览](../../development/modules/platform/index.md)。本计划是原总览的实施附录；不替代架构 SSOT。

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

把用户批准的直接封装系统 API 路线变为可执行、可审查、可验收的 platform 计划；冻结 API、字段、权限、错误和禁止事项，防止实现代理自行补需求。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

2026-09-08 已完成P001 `System.info`、P002 `Runtime.info`、P005 `CPU.list`、P006 `RAM.info`与P025 `Capability.list`五个纵向切片的本机候选链，P003、P004及P007—P024共20项仍未实施。P005已取得DSL→Compiler→IR/IDL→Generator→C ABI/SDK→共享Core与宿主PAL→Windows Native及TS/WASM consumer/readback证据，并复用OFSTD canonical JSON、既有PAL/CMake、profile pack/materialize与source-free consumer入口；P005的CPU架构闭集为`X86`/`X64`/`ARM`/`ARM64`/`RISCV64`/`LOONGARCH64`/`UNKNOWN`，WASM明确返回`OFSN_ERR_NOT_SUPPORTED`，不把WASM32/64混入CPU架构。G0正式版本与容量预算尚未获批准，2.1.0仅为本地候选，P005 max/max+1预算用例因预算冲突保持blocked。Windows Native/C++、Chromium与WebKit通过；Firefox因浏览器启动崩溃blocked，Linux/macOS/Android/iOS Native因当前宿主不可用blocked；上述仅证明局部链路，不等于全平台或release。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 契约、Core/PAL、生成器、SDK、测试开发者与独立审查者。执行者必须先读取本计划及两个子规范，不得凭聊天摘要实现。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

范围：Windows/Linux/macOS/Android/iOS Native 与浏览器 WASM 的系统、运行环境、外设与当前进程查询；依据已批准 [RFC-0053](../../rfc/RFC-0053-v2-20-remove-ext-and-seven-group-module-split.md) 与 [RFC-0057](../../rfc/RFC-0057-hardware-profile-and-device-identity.md)，原规划硬件画像与受控标识子集（`P003`/`P004`/`P007`–`P011`/`P024`，连同 `v2.20` 迁出的 `P005`/`P006`/`P017`）已统一迁入 `@openfsn/ofsl-hardware` 与纯计算防伪造指纹包 `@openfsn/ofsl-device-identity`（[Plan0013](../../_cross-module/plan/0013-ofsl-v2-21-hardware-info-and-device-identity-plan.md)）；依据 `v2.24` 已批准 [RFC-0061](../../rfc/RFC-0061-v224-app-shell-biometrics-keystore-and-peripherals.md)（[Plan0016](../../_cross-module/plan/0016-ofsl-v2-24-app-platform-capabilities-plan.md)），`P012`–`P016` 迁入 `@openfsn/ofsl-hardware` 独立只读单元 `hardware_peripherals`（`70000`，`hardware.peripherals.read`），`P018 Battery.list` 正式归入 `hardware` 单元复用 `hardware.power.read`；`platform` 增补 `P019 Environment.info` 并以最小脱敏 `ProcessInfo` 收口 `P022`/`P023`（绝不恢复全量 `argv`）。非目标：`platform` 自身仍不承担设备指纹生成、用户身份认证、反作弊/机器绑定策略、键鼠监听、录音录像、传感器流、热插拔订阅与安装SDK；移动设备标识不是用户身份凭证。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 范围 | 权威与落点 | 边界 |
|---|---|---|
| API规范入口 | [API契约](../spec/0001-platform-v2-api-contract.md) | 政策与范围；不重复字段 |
| API唯一明细 | [API实施明细附录](0002-platform-v2-api-details-plan.md) P001—P025 | 参数、返回字段、权限、错误、C/SDK映射与系统入口唯一明细 |
| 验收规范入口 | [验收矩阵](../spec/0002-platform-v2-acceptance-matrix.md) | 证据与结论政策 |
| 验收唯一明细 | [验收实施明细附录](0003-platform-v2-acceptance-details-plan.md) | 逐方法用例、宿主最低能力、命令和receipt；P006已有局部执行证据，其余仍待执行 |
| 复用 | Runtime、PAL、OFSTD、Compiler、Generator及既有错误 | 禁止新增Network/Crypto/Storage业务依赖 |
| 开源实现 | 自有薄系统适配器 | 不引入hwinfo；系统SDK、头文件、链接依赖列入manifest及许可证检查 |
| 版本 | platform v2设计序列；2.1.0仅为本地候选，G0正式制品版本仍待冻结 | 文档版本不等于发行版本，release仍须单独门禁与授权 |

两个Spec入口及其各自明细附录组成不可分割的规范集合；执行者必须读取全部，不得仅凭总览或聊天摘要实现。拆分仅因受管模板正文上限，不产生第二套字段或测试真源。

v2.15.0 APP 基础系统能力增量扩展（环境变量/标准目录/剪贴板/通知/凭据库/ShellOpen，保留原 P001–P025 进度与证据不覆盖）见 [Plan0004](0004-platform-v2-15-app-capabilities-plan.md)；Web 编译期 `targetSupport` 标定衔接 [RFC-0040](../../rfc/RFC-0040-dsl-target-support-and-web-compile-time-errors.md)。 依据 `RFC-0053`/`RFC-0057` 与 `Plan0013`，`P005`/`P006`/`P017`（`v2.20`）及 `P003`/`P004`/`P007`–`P011`/`P024`（`v2.21`）已统一归口迁入 `@openfsn/ofsl-hardware`（`P024` 改用 `hardware.identifier.raw.read` 且禁向 guest 透传），脱敏指纹计算归口 `@openfsn/ofsl-device-identity`；`platform` 原 `P001`/`P002`/`P005`/`P006`/`P025` 历史证据完整保留不覆写。

依据 `v2.24` 已批准 [RFC-0061](../../rfc/RFC-0061-v224-app-shell-biometrics-keystore-and-peripherals.md) 与 [Plan0016](../../_cross-module/plan/0016-ofsl-v2-24-app-platform-capabilities-plan.md)，`P012`–`P016` 归口迁入 `@openfsn/ofsl-hardware` 独立只读单元 `hardware_peripherals`（`70000`，`binaryUnit: ofsl_hardware_peripherals`，`hardware.peripherals.read`）；`P018 Battery.list` 正式归入 `hardware` 单元（紧邻 `P017 Power.info`，复用 `hardware.power.read`）；`platform` 增补 `P019 Environment.info` 并以 `ofsl/dsl/modules/platform/platform.ofsl.ts:152-158,303-315` 的最小脱敏 `ProcessInfo`（`whitelistedArguments`/`workingDirectoryName`）统一收口 `P022`/`P023`（绝不恢复无白名单全量 `argv`），完成 `P001`–`P025` 全量去向闭环。
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### g0 [G0 基线与停止条件]

- [ ] 核对原总览、API和验收规范、`ofsl/registry/modules.json`、`ofsl/registry/v2-public-surface.json`、`ofsl/registry/errors.json`及现有DSL/Core/PAL占位；在实现receipt记录HEAD、dirty路径、工具版本和实际版本SSOT，并列出真实未知项：25项公共投影/权限、Runtime `platform.*` scope、公共PAL/ABI、matrix schema模块闭集、当前宿主build、Android/iOS物化、module/SDK target/CMake准入，以及carrier/size是否有总字节、字符串和嵌套列表限额。无checkout证据标`unknown/pending`，不得假设已实现。不得覆盖现有改动。
- [ ] 固定25个API ID与完整公共投影清单，运行公开符号碰撞检查。`System`等owner或subject冲突时先修订契约并审查，不得悄悄加前缀、别名或重复方法。
- [ ] 逐项核对API规范的系统入口与最低OS/API level，记录required宿主/架构、编译器、SDK和浏览器版本。目标包含五种Native宿主及三浏览器；缺环境登记blocked，禁止改成不支持来通过。
- [ ] 新`platform.*` scope须核对现有权限登记与声明规则；PAL公共面、模块依赖新增边、资源模型或全局错误变化触发现行RFC条件时先获得批准。本计划不是RFC批准，也不凭新增scope本身制造额外RFC门槛；公共API、公共PAL、工具链准入及输出容量均未因本计划列出目标路径而变成已支持，未闭合条目阻止对应实现。
- [ ] G0须冻结OFSL-owned异步采集到WASM Core的桥接、授权先于采集、结果同一快照及并发/错误顺序；WebGPU、`enumerateDevices`、`getBattery`等宿主接口不能由TS `async`标记推断同步WASM C ABI已支持。当前adapter分派不证明platform已接线；无法复用时按公共面/RFC条件审批，未闭合阻塞G1/G2。本计划不预选Asyncify等实现，也不批准新公共API；不得形成第二Core。

### g1 [G1 契约与复用接入]

- [ ] API唯一书写面在`ofsl/dsl/modules/platform/platform.ofsl.ts`，每单元一default abstract class；默认一个platform单元、多个V2 publicOwner投影。拆单元必须显式manifest及审核，不得多文件隐式合并。
- [ ] 为全部P001—P025建立授权拒绝基线：25项均保留非空`requires`，逐API在缺失/拒绝scope时预期`OFSN_ERR_PERMISSION_DENIED`并验证无越权数据；P006已覆盖缺权、错scope和缺权优先于非法`maxAgeMs`，其余API仍待证据；记录API ID、scope、宿主和receipt，未取得证据不得标为通过。
- [ ] 先写验收规范中计划新增测试的失败用例，再补明确的requires、输入输出结构、closed枚举、publicOwner/publicSubject/publicVerb/publicMethod及唯一dslFunction；复合值走既有UTF-8 JSON，uint64走既有跨SDK映射。
- [ ] 复用Compiler一次VerifyIR与Generator模板；不手改IR/IDL/SDK/C ABI生成面。P006已按该链路生成并回读；增量启用module/profile及ts、cpp_sdk目标，C ABI/Native/WASM always-emit；不得解冻Node/PHP/Java/Python target。
- [ ] 在G1准入表逐项关闭G0真实未知：公共API投影、公共PAL接入点/ABI、matrix schema模块闭集、当前宿主build、Android/iOS物化、`modules.json`/SDK target registry及CMake Native/WASM接入能力；状态只能依据当前checkout证据记录为supported、unknown或pending，未知项不得在代码、registry或生成结果中当作已实现。现有通用carrier/size约束若没有总字节、字符串或嵌套列表限额，先提出通用预算并审查，未批准则阻塞G1，不擅自设定阈值或新增serializer/公开API。
- [ ] 运行`npm run check:compiler`、`npm run check:generator`、`npm run validate:schema`、`npm run check:sdk-target-registry`；命名未闭合或返回字段丢失不得进入PAL实现。

### g2 [G2 最小真实纵向切片]

- [ ] 在`cpp/core/platform/`实现共享规范化与值结果，在`cpp/pal/platform/`增加薄系统采集适配；P001/P002/P005/P006/P025已有本机候选链，P003、P004及P007—P024共20项及其拒绝路径仍待实施。
- [ ] 同一Core经Native公开C++ SDK与TS/WASM公开SDK跑通；P006与P025已完成Windows Native与WASM公开消费者、pack/materialize及隔离C++/TS消费，其他宿主仅静态合同，无真机证据。浏览器仅使用合法可用宿主API，不能调用任意本机系统API。
- [ ] 增量复用已有build/pack/materialize/profile机制；若必须新增通用类型能力，在工具链层做可复用修订并补独立回归，不新增platform专用runner主循环。

### g3 [G3 硬件与环境完整批次]

- [ ] G3范围仅按API规范补齐P003—P019和P021，分类完成内部硬件、外设、电源和当前进程；P020/P022/P023/P024的成功采集、允许授权及授权验收统一归G4，G3不得以敏感实际查询作为完成条件。不得查询其他进程、监听输入事件、开启摄像头/录音、读取传感器流。
- [ ] Linux只读受约束系统入口，Windows使用Unicode API，Apple采用公开SDK，Android JNI与Apple ObjC++仅为薄宿主桥，不形成第二SDK/Core语义实现。
- [ ] 对OS不提供、权限拒绝、临时不可用、截断和合法空集合分别返回确定结果；不可用字段null必须带规定原因，不将缺失值转0或空串。每API的字段单元/大小边界与枚举映射按规范执行。

### g4 [G4 敏感授权与标识]

- [ ] G4负责P020/P022/P023/P024的成功采集和授权验收：只在显式静态scope及OS权限允许时采集，requires检查复用生成C glue与`ofsn_context_has_permission`，Core不接管授权；同时记录允许、拒绝、撤回与零泄漏结果。敏感方法maxAgeMs只能为0，普通字段禁止夹带序列号、MAC、变量值或原始设备路径。
- [ ] `platform.identifier.read`授予API规范列明标识种类的查询资格；kinds只缩小采集范围，不是细粒度ACL。环境变量读取同样是总类权限，宿主不得向不可信代码授予其不应获得的总类权限。
- [ ] 原运行时platform scope只有字符串精确匹配；`filesystem.grant.*`的到期/撤回descriptor不能移植宣称已支持。撤回采取宿主停止调用、等待在途调用结束并销毁/替换context；不得复用已失效context。需要原地撤回或selector授权必须另行RFC。
- [ ] `platform` 自身不生成合成硬件指纹，不把Android ID/IDFV当永久设备号，不暴露IMEI/广告ID/SIM号码，不绕过移动OS/商店限制；依 `RFC-0057` 与 `Plan0013`，`P024` `Identifier.list` 已迁入 `@openfsn/ofsl-hardware`（`hardware.identifier.raw.read`，严禁向 guest 透传），脱敏设备指纹计算统一归口 `@openfsn/ofsl-device-identity`，上层绑定/反作弊编排仍不进入OFSL。

### g5 [G5 统一验收与交付]

- [ ] 按验收规范先完成一致性/负例/故障注入、真实宿主、权限和资源批次，再运行匹配风险门禁：契约/Core至少`npm run ci:fast`；Native/全局交付变更运行`npm run ci`，不得以局部通过替代。
- [ ] 用同源候选构建、pack、materialize、无Junction隔离安装，C++消费者只用公开头与预编译库；TS消费者走真实WASM，验证无源码/绝对开发路径泄漏。命令及参数以验收规范的核实清单为准。
- [ ] 记录每API×宿主实际结果、源与产物摘要、命令退出码和未闭合项；日志/receipt禁止真实标识值、参数和变量明文。完成独立审计与读回，再同步本计划feature、原总览及root任务/进度/日志。
- [ ] 未取得所有required宿主运行证据不得签platform全平台GREEN；交叉compile/link不等于runtime；模块完成不等于正式发布，发布需单独授权与现有release门禁。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 前置 | 交付物 | 完成条件 |
|---|---|---|---|
| G0 | 文档审查 | 冻结清单和RFC决策 | 无未批准范围/命名/权限变化 |
| G1 | G0 | DSL和自动生成链 | 精确API投影和负例通过 |
| G2 | G1 | 最小真实双轨切片 | Native+WASM真实公开消费者 |
| G3 | G2 | 分类硬件/环境查询 | API逐项字段/失败/宿主覆盖 |
| G4 | G1、G3 | 敏感信息查询 | 授权、拒绝、撤回与零泄漏测试 |
| G5 | G2—G4 | 同源候选及隔离消费者证据 | 必选矩阵全闭合后才签模块结论 |

阶段是同一版本内的执行批次，不独立声称新版本已完成；无日历工期承诺。

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

### reuse [复用核对与禁止复制]

| 既有入口 | MUST复用/核对 | 禁止 |
|---|---|---|
| `cpp/runtime/ofsn_context.cpp`、`cpp/runtime/ofsn_context_internal.hpp` | scope精确匹配、context生存期及已有缓存身份 | Core解析授权；复制权限表；把filesystem grant语法当platform功能 |
| `scripts/generator/lib/emit-context.mjs`及其当前V2投影实现 | requires生成与C glue阻断 | SDK手工补权限或生成之后补业务语义 |
| `ofsl/registry/errors.json` | 0、-1至-9、-999既有错误 | 新建重复错误系统；未批准全局码 |
| `docs/root/spec/0001-ofsl-v2-public-api-layering-and-projection.md` | owner/subject/verb、null、uint64和closed枚举 | 将本卡示例当新命名规范 |
| `scripts/build/build-active-profiles.mjs`、`scripts/sdk/pack.mjs`、`scripts/sdk/materialize-delivery.mjs` | 通用注册和候选产物流程 | platform复制版构建脚本 |

### cache [缓存与撤回]

首版不实现缓存，maxAgeMs表达可接受最大数据年龄而非命中承诺；每次新鲜采集合法，ageMs按API规范定义。避免在已有context单失效回调槽上另注册owner导致覆盖。后续缓存必须独立审查context身份/失效/并发及敏感泄露测试，不是本轮隐含要求。普通API返回设备名称也可能含用户自定义内容，不可默认上传遥测。

### platformLimits [平台限制]

“全部硬件”在移动沙箱和浏览器不可实现。本计划覆盖分类与可访问字段，不承诺每字段每平台可读。OS API说明和限制依据集中在API规范；无真实硬件、权限、SDK或模拟环境时应记blocked，不得安装软件或降低标准。本计划不批准新增公共PAL ABI，若薄适配无法限定在既有内部边界，G0需RFC后继续。

### buildAdmission [独立PAL接入缺口与复用验收]

当前`cmake/ofsl-module.cmake`与`cmake/ofsl-native-module.cmake`已提供模块局部PAL声明入口；root单元`platform`通过自身`cpp/pal/platform/CMakeLists.txt`进入Native/WASM构建，不再依赖family命名伪装。该能力已由独立fixture覆盖无PAL旧模块、有PAL模块、缺声明和未知宿主，仍须以其他既有模块回归证明无行为回归。

模块自有`cpp/pal/<module>/CMakeLists.txt`显式列出当前宿主源文件和系统链接库；通用Native/WASM目标共同接入同一模块声明；不存在模块声明时保持其他模块原行为。`.mm`/JNI只在对应宿主目标启用，WASM不得链接桌面系统库；已补齐空system-libraries声明的通用语义，不把缺省空列表误判为声明缺失。不用`if(module==platform)`复制runner主循环，不利用family命名伪装单unit。

验收`tests/build/moduleFamilySourcePlan.test.mjs`已构造无PAL旧模块/有PAL独立模块/声明缺失/未知宿主及空system-libraries fixture，核对Native与WASM源列表、系统库链接、失败码和旧模块零差异；`tests/sdk/materialize-delivery-scope.test.mjs`覆盖release version物化边界，`tests/framework/matrix-typed-io.test.mjs`覆盖动态结果matcher。真实platform仍须通过构建及公开consumer运行，CMake配置通过不能替代。

### permissionRFC [权限RFC核对口径]

`SPEC-Runtime-PAL`的permissionDeniedError段所称“该RFC”是`OFSN_ERR_PERMISSION_DENIED=-9`对应RFC-0001，不是每个模块必须另建RFC。G0核对该既有accepted状态；25项能力是否另触发公共PAL、依赖边等新RFC，按实际变更单独判定，禁止借本计划审批新公共面，也禁止无依据新增模块审批门槛。

### sources [官方依据]

[Android标识限制](https://developer.android.com/identity/user-data-ids)、[ANDROID_ID作用域](https://developer.android.com/about/versions/oreo/android-8.0-changes)、[Apple IDFV](https://developer.apple.com/documentation/uikit/uidevice/identifierforvendor)、[Apple隐私](https://developer.apple.com/app-store/user-privacy-and-data-use/)、[Windows内存](https://learn.microsoft.com/en-us/windows/win32/api/sysinfoapi/nf-sysinfoapi-globalmemorystatusex)、[网卡枚举](https://learn.microsoft.com/en-us/windows/win32/api/iphlpapi/nf-iphlpapi-getadaptersaddresses)、[SetupAPI](https://learn.microsoft.com/en-us/windows/win32/api/setupapi/nf-setupapi-setupdigetclassdevsw)、[Linux driver model](https://www.kernel.org/doc/html/latest/driver-api/driver-model/)、[Windows安装内存](https://learn.microsoft.com/en-us/windows/win32/api/sysinfoapi/nf-sysinfoapi-getphysicallyinstalledsystemmemory)、[systemd machine-id](https://man7.org/linux/man-pages/man5/machine-id.5.html)、[W3C设备枚举](https://www.w3.org/TR/mediacapture-streams/)。

[StorageManager](https://developer.android.com/reference/android/os/storage/StorageManager)的getStorageVolumes返回调用用户的共享/外部卷；[StorageVolume](https://developer.android.com/reference/android/os/storage/StorageVolume)明确为逻辑视图，不能当物理磁盘。基于此公开接口与本版普通应用边界，本次独立审阅后将Android P010的草稿门槛P纠正为U，API明确授权后-5；不是因缺机器/Provider而降级。没有据此断言所有Android特权场景永远不能查询硬件。

2026-09-07独立只读审阅提出音频输出枚举、Android磁盘门槛、单位换算三项；本轮分别补闭集数值、公开源依据与scope修正、确定性换算及定值验收。其余权限/错误/无缓存/证据边界未见新增阻断。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/single-contract: P001至P025及字段仅以API子规范为真源，变更须先修订规范和对应验收ID; bind=feature/contract,feature/core-pal
- policy/reuse-security: 复用既有Runtime权限、错误和生成glue，敏感采集需授权，禁止第二权限系统; bind=feature/contract,feature/core-pal
- policy/evidence-boundary: 假PAL、真实runtime、构建、隔离消费和release证据不得互相替代; bind=feature/verification
- policy/docs-only: 本计划文档不替代代码、真实运行或全平台验收证据；各项代码与宿主结论必须以当前命令和receipt为准; bind=feature/contract,feature/core-pal,feature/verification

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/contract: partial: P001/P002/P005/P006/P025已有DSL契约与V2自动生成公开面；P005架构闭集为`X86`/`X64`/`ARM`/`ARM64`/`RISCV64`/`LOONGARCH64`/`UNKNOWN`且WASM为显式-5，P003、P004及P007—P024共20项未实施; type=code; files=ofsl/dsl/modules/platform/platform.ofsl.ts,ofsl/registry/modules.json; tests=tests/modules/platform/platformApiContract.test.mjs,tests/platform/cpuListPalContract.test.mjs
- feature/core-pal: partial: P001/P002/P005/P006/P025及v2.24 P019 Environment.info复用OFSTD并实现共享Core、宿主PAL与CMake条件路由，P022/P023收口至最小脱敏ProcessInfo；宿主层不形成第二Core；G0预算与非Windows移动真实宿主仍未闭合; type=code; files=cpp/core/platform,cpp/pal/platform; tests=tests/modules/platform/cpuListCore.test.mjs,tests/platform/cpuListPalContract.test.mjs
- feature/verification: partial: P005已取得Windows Native/C++ source-free、Chromium/WebKit TS/WASM consumer/readback通过；8行同一候选聚合为3 pass/5 blocked，Firefox、Linux/macOS/Android/iOS保持blocked；最新P005 focused为27 pass/0 fail/1环境条件skip，`ci:tooling` 19/19、`ci:fast` 16/16与full CI 28/28阶段通过；2.1.0仅本地候选，20项API、G0预算、移动准入及release未闭合; type=code; files=tests/platform,tests/modules/platform,scripts/matrix; tests=tests/platform/platformExamplesContract.test.mjs,tests/modules/platform/platformApiContract.test.mjs,tests/framework/target-matrix.test.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/p019-v224-platform-closure-20261226: pass: v2.24(Plan0016/RFC-0061)完成platform增补P019 Environment.info(Core+6端PAL/CMake条件路由)及P022/P023最小脱敏ProcessInfo白名单收口，三端5-profile增量复验、Linux ASan+UBSan+LSan、ci:fast 31/31与原独审官VERDICT PASS(19/19 CLOSED)，不覆盖历史2.1.0候选或G0/移动边界; tests=tests/platform/platformEnvironmentClosure.test.mjs,tests/modules/platform/platformApiContract.test.mjs; covers=policy/single-contract,policy/reuse-security,policy/evidence-boundary,policy/docs-only; reviewed=OFSL-independent-audit; datetime=2026-12-26T19:25:00+08:00
### legacy202609Records [2026-09 历史候选验收记录]
- test/p005-cpu-list-local-candidate-20260908: pending: P005 Windows C++、Chromium/WebKit通过，WASM CPU为-5；8行同一候选final aggregate为3 pass/5 blocked，Firefox及Linux/macOS/Android/iOS保持blocked。架构闭集为`X86`/`X64`/`ARM`/`ARM64`/`RISCV64`/`LOONGARCH64`/`UNKNOWN`；最新P005 focused 27 pass/0 fail/1环境条件skip，full CI 28/28阶段通过；max/max+1与G0预算冲突仍阻塞全量验收; covers=policy/single-contract,policy/reuse-security,policy/evidence-boundary,policy/docs-only; reviewed=Codex; datetime=2026-09-08T17:15:00+08:00
- test/p025-capability-list-20260908: pass: P025完成Windows Native/WASM、2.1.0候选pack/materialize及隔离C++/TS消费；matrix 39/39、focused 37/37、审查修复回归11/11、full CI 27 stages（983.3s，exit0）；C++ receipt=`temp/examples/source-free-cpp/platform-1788835874403-32844/receipt.json`，TS runRoot=`temp/examples/ts-wasm/run-2.1.0-1788835931025-29360`；不代表G0、其他宿主、三浏览器或release通过; covers=policy/single-contract,policy/reuse-security,policy/evidence-boundary; reviewed=Codex; datetime=2026-09-08T10:25:52+08:00
- test/p001-p002-platform-current-20260908: pass: P001/P002 Native/WASM及2.1.0候选pack/materialize通过；候选tgz隔离C++/TS消费、Generator 413/14无差异，历史receipt与摘要仍保留; covers=policy/single-contract,policy/reuse-security,policy/evidence-boundary; reviewed=Codex; datetime=2026-09-08T09:00:00+08:00
- test/p006-ram-info-20260908: pass: P006完成全生成链、本机双轨、pack/materialize与隔离消费；复用OFSTD JSON，覆盖optional uint64大值/null及Windows真实来源；matrix 25/25、`ci:fast` 16/16; covers=policy/single-contract,policy/reuse-security,policy/evidence-boundary; reviewed=Codex; datetime=2026-09-08T09:00:00+08:00
- test/platform-completion-boundary-20260908: pending: P003、P004及P007—P024共20项、Linux/macOS/Android/iOS及platform三浏览器未验收；release未授权，G0/G2整体不关闭; covers=policy/single-contract,policy/evidence-boundary,policy/docs-only; reviewed=Codex; datetime=2026-09-08T09:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

G0已有核对材料但未获批准，仍为blocked；2.1.0仅本地候选，P005 max/max+1预算与G0预算冲突，正式版本、Web异步桥、移动准入与required宿主矩阵尚未冻结。platform仍为staged，P001/P002/P005/P006/P025有局部双轨/consumer证据，非Windows宿主仅有静态合同或blocked receipt。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持 `platform` 既有 `P001`/`P002`/`P005`/`P006`/`P025` 历史候选证据完好不覆写；依据已批准 `RFC-0053`/`RFC-0057`/`RFC-0061` 与 `Plan0013`/`Plan0016`，`P003`–`P011`/`P017`/`P018`/`P024` 归口 `hardware`、`P012`–`P016` 归口 `hardware_peripherals`（`70000`）、指纹归口 `device_identity`，`platform` 增补 `P019` 并以最小脱敏 `ProcessInfo` 收口 `P022`/`P023`（绝不恢复全量 `argv`），不把局部证据提升为全平台或release结论。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

P001/P002/P005/P006/P025已有DSL、IR/IDL、C ABI、共享OFSTD Core、宿主PAL/CMake条件路由及本机交付证据；P005 Windows C++、Chromium/WebKit TS/WASM consumer通过，WASM CPU显式-5，8行同一候选聚合为3 pass/5 blocked，Firefox与Linux/macOS/Android/iOS保持blocked。最新P005 focused 27 pass/0 fail/1环境条件skip，`ci:tooling` 19/19、`ci:fast` 16/16与full CI 28/28阶段通过。P003、P004及P007—P024的架构归属已由RFC-0053/0057/0061全部闭环，G0预算、异步桥、移动准入、required矩阵全通过及release仍未完成。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.11 | 2026-12-26 | 同步 v2.24 P019 Environment.info Core/PAL 与 ProcessInfo 验收闭环（独审 PASS）。
- 1.10 | 2026-12-26 | 衔接 RFC-0061/Plan0016：登记 P012–P016 归 hardware_peripherals(70000)、P018 归 hardware(hardware.power.read)、platform 增 P019 并以脱敏 ProcessInfo 收口 P022/P023（禁全量 argv），保留历史证据。
- 1.9 | 2026-12-24 | 衔接 `RFC-0053`/`RFC-0057` 与 `Plan0013`：修订旧非目标条款，明确 `P003`/`P004`/`P007`–`P011`/`P024`（含 `v2.20` 已迁出的 `P005`/`P006`/`P017`）统一迁入 `@openfsn/ofsl-hardware` 与 `@openfsn/ofsl-device-identity`，`P024` 禁向 guest 透传，完整保留历史证据及 featureList/acceptanceRecords 结构。
- 1.8 | 2026-12-08 | 衔接 `v2.15.0` [Plan0004](0004-platform-v2-15-app-capabilities-plan.md) APP 增量能力与 `RFC-0040` Web `targetSupport` 标定；同步补齐 H1 标题及正文摘要，保留 P001–P025 原进度与证据。
- 1.7 | 2026-09-08 | 回写P005 CPU.list本机候选链、精确CPU架构闭集、WASM显式不支持、Windows/Chromium/WebKit与阻塞宿主证据；保持G0未批准、2.1.0本地候选、预算和focused复跑边界。
- 1.6 | 2026-09-08 | 纠正G0版本状态：2.1.0仅为本地候选，正式制品版本仍待维护者冻结；不改变代码、产物或既有验收结论。
- 1.5 | 2026-09-08 | 同步P025 Capability.list完整本机双轨链、platform matrix 39/39、focused 37/37、审查修复回归11/11、full CI 27 stages（983.3s，exit0）、隔离消费者及collections复用证据；记录三项公共链修复，保留G0决策、21项API、required宿主、浏览器和release边界。
- 1.4 | 2026-09-08 | 同步P006 RAM.info链路、Windows真实来源、matrix 25/25、`ci:fast` 16/16及隔离C++/TS消费者证据；记录full CI 27/27（952.3s，exit0）仅为回归，保留首个失败receipt冻结、新run通过、22项、非Windows宿主、浏览器、移动准入和release边界。
- 1.3 | 2026-09-08 | 同步P001/P002两项完成、23项未做、六宿主PAL/CMake条件路由、Windows/WASM与profile/隔离消费者最新证据、通用回归及full CI历史状态；保留失败候选、required宿主与release边界。
- 1.2 | 2026-09-08 | 回写P002 platform WASM 4/4、2.1.0候选profile pack/materialize/readback、候选tgz隔离TS/WASM消费及通用PAL/JSON/probe/materialize回归；纠正EMSDK陈旧阻塞描述，保留其余24项、required宿主、异步桥、移动准入、浏览器可见验收与release未完成边界。
- 1.1 | 2026-09-07 | 修正G3仅覆盖P003—P019和P021、G4负责P020/P022/P023/P024成功采集与授权验收；补充G1全部25项授权拒绝基线及G0/G1公共API、PAL、工具链和输出容量真实未知项。保留25API、原矩阵和docs-only边界，不宣称实现、验收或release通过。
- 1.0 | 2026-09-07 | 在原platform总览基础上新增系统API实施附录，固定复用、敏感授权和防漂移门禁；不改变历史验收结论。
