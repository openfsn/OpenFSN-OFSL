---
id: ofsl-platform-v2-acceptance-details-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: platform
version: "1.6"
datetime: "2026-09-28T08:28:24+08:00"
---

# title [platform v2 逐项验收实施明细]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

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

[验收规范](../spec/0002-platform-v2-acceptance-matrix.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

固定逐API输入与断言、计划测试命令、逐宿主最低能力和交付证据，作为验收规范指定的唯一明细附件。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

SpecV1的requirements槽位不允许自由子节且限2000码点；本附加PlanV1使用支持分节的implementationPlan承载完整明细，不删减判据或绕过门禁。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

契约、Core/PAL、SDK、测试开发者及独立审查者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本附录的P005 `CPU.list`、P006 `RAM.info`与P025 `Capability.list`单元已有实现链和本机局部交付证据；其余20项、非Windows真实宿主、platform浏览器与移动准入仍待实施或取证。任何新增能力必须先修订权威契约及对应验收，不凭聊天补语义。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

本页是父级规格的组成部分，不是另一套API真源。复用和阶段控制见总实施计划；外部系统API仅为候选实现路径，平台支持声明须有实际验收。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### commonVectors [共同向量与错误判据]

每个API至少覆盖：有效auth+正常输入、缺auth、错scope、`_with_auth`/无auth shim 缺失、非法输入、OS不支持、OS拒绝、部分字段未知、非法源数据、ABI probe/容量不足、同源C++与TS/WASM parity。浏览器Promise成功、拒绝和交错完成必须经已冻结的OFSL-owned bridge进入同一WASM Core，先授权再采集；无授权host调用计数为0。TS async不等于同步WASM会等待，bridge未接线时必须blocked，不能以JS facade结果通过；本计划不预选Asyncify等桥接实现，也不批准新公开async API；不得形成第二Core。无输入错误入口不强造参数，标not-applicable并给出契约依据；不能以not-applicable跳过权限或输出校验。

query/options必须显式传参；可选JSON值`null`必须以UTF-8四字节`null`传输并按API规范在Core归一为0/256。有效auth下，输入指针为`NULL`且长度为0（或非`NULL`指针且长度为0）均为空payload并返回-2；`NULL`输入指针配非零长度返回-1；必填`out_len=NULL`或输出指针为`NULL`而要求写出时返回-1。非null对象缺字段或任意层级未知字段返回-2。普通maxAgeMs测试0/1/60000通过，60001/负数/小数/类型错误拒绝；maxItems测试1/256/4096，0/4097/负数拒绝。敏感P020/P022/P023/P024非零maxAgeMs在授权通过后返回-2；同时无权限时先-9，采集计数保持0。

所有list用0/1/maxItems/maxItems+1项固定fixture验证：截断仍为成功，items长度<=maxItems，truncated准确，`totalCount`已知时为过滤后总数、未知时为JSON`null`；逻辑`uint64`的JSON wire值必须是十进制字符串而不是JSON number，C++为`uint64_t`、TS为既有bigint映射，禁止转JS number、binary64或有符号整数；不存在默认分页cursor。C ABI的-3仅表示字节buffer容量不足，out_len允许写所需字节；权限/参数错误不能泄露payload。ABI probe是独立的fresh查询，不承诺与后续data调用共享快照；每次成功响应的data与meta来自同一次查询快照。`meta.visibility`只能是PUBLIC/AUTHORIZED/REDACTED/UNAVAILABLE，`meta.coverage`只能是COMPLETE/PARTIAL；COMPLETE必须表示请求范围均可观测且完整返回；截断或字段/selector受限必须PARTIAL。正常变量不存在与totalCount未知不应误发issue；截断后issue索引不得悬空，聚合问题定位items；visibility按API规定优先级验证混合可见性。两阶段间数据变化允许再次-3，SDK只可按G1批准的有限预算回读重试，不能缓存、无界重试、越界写入或返回旧快照。

每次故障注入的顶层code/name直接对照ofsl/registry/errors.json和生成C宏/SDK错误映射，禁止复制第二错误表。FieldIssue.code同样必须来自该表；`FieldIssue.field`必须是可定位的契约字段路径，selector使用`selector:<enum>`，不得写模糊摘要或敏感原值；issues按输入selector顺序及响应字段规范顺序稳定回读。逐项对照API的reason/code/severity唯一映射，验证INVALID_SOURCE字段可随成功PARTIAL返回、本版不发STALE_REJECTED；reason/severity只属于局部可用性标签，不是顶层错误。SDK失败使用既有错误模型，不新增Result异常包装。

### systemCases [P001—P005]

| ID/API | 成功与边界 | 必测负例/语义 |
|---|---|---|
| P001 System.info | OS名称、版本、内核字段逐项与fake PAL相等；真机核对family与可靠版本来源 | 不新增osFamily/arch等别名；Windows无manifest的兼容版本不能当实际版本；未知字段null+issue |
| P002 Runtime.info | NATIVE/WASM、实际进程架构、pointerBits与构建目标一致，32/64位fixture | 不把hostArchitecture当processArchitecture，不新增isWasm/ABI版本字段；跨架构模拟时两者区别必须保留 |
| P003 Machine.info | manufacturer/model/productName及formFactor等按源契约；虚拟机/实体机各fixture | 不含主机名、序列号、UUID；不可得型号不能回填OS名字；不把模拟器猜测当确证 |
| P004 Firmware.info | vendor/version/releaseDate/bootMode映射，日期和未知模式边界 | 整个接口不存在-5、整体OS拒绝-9；不得调用Identifier补固件序列号 |
| P005 CPU.list | 单/多封装、聚合拓扑、大小核、未知cache及超2^53频率/字节fixture；`architecture`仅允许`X86`/`X64`/`ARM`/`ARM64`/`RISCV64`/`LOONGARCH64`/`UNKNOWN`；WASM返回`OFSN_ERR_NOT_SUPPORTED` | 不新增logicalIndex/stableId；逻辑线程不能推导物理核数；聚合降级使用`FieldIssue.field=items`并有明确issue；禁止通过benchmark估算频率；不得将WASM32/64并入CPU架构 |

### memoryCases [P006—P010]

| ID/API | 成功与边界 | 必测负例/语义 |
|---|---|---|
| P006 RAM.info | installed/usable/available及swap五字段；内存大于2^53；来源KiB换算1024 | installed>=usable>=available只在各值已知时判断；Android totalMem只映射usable而不冒充installed；溢出不回绕；当前已完成独立uint64/null fixture，Windows真实来源为`EnumPageFilesW`、`GlobalMemoryStatusEx`、`GetPhysicallyInstalledSystemMemory`，其他宿主仅静态合同 |
| P007 RAM.listModules | 0/1/多模块、slot/partNumber、capacityBytes和transferRateMTs | 不能将RAM.info复制成单条DIMM；无模块枚举接口-5、权限拒绝-9，未知字段null，不混入serial |
| P008 GPU.list | 集显/独显/多GPU，显存缺失、共享上限与独立显存区分 | 不新增stable ordinal；统一内存不得冒充独显VRAM；浏览器不用渲染结果推断型号 |
| P009 Display.list | 像素尺寸、物理毫米、59.94Hz、1.25缩放、无头/虚拟显示fixture | 单位不可混用；未知物理尺寸null不填0；显示器列表不等于窗口列表；不人为保证各宿主primary唯一 |
| P010 Disk.list | 物理/虚拟设备、removable、逻辑/物理块大小及容量 | 不枚举volume替代物理磁盘，不添加availableBytes/path/stableId；普通列表无serial |

### peripheralCases [P011—P016]

| ID/API | 成功与边界 | 必测负例/语义 |
|---|---|---|
| P011 NetworkAdapter.list | 有线/Wi-Fi/虚拟网卡，MTU与bps，未知驱动/链路速率 | 输出字段白名单明确排除MAC/IP/永久硬件地址/凭据；不调用P024采集；无网卡空列表与-5/-9分开 |
| P012 InputDevice.list | 键盘/鼠标/触屏/复合设备kind数组；选择器顺序变化仍同语义 | 空/重复/非法kind均-2；一个复合设备可匹配多kind但不能因此重复同条；不读输入事件 |
| P013 Peripheral.list | USB/PCI/蓝牙已连接外设，buses过滤和UNKNOWN | 空/重复bus拒绝；不发起蓝牙扫描；可与专项列表覆盖同一物理设备，不虚构全局去重ID |
| P014 AudioDevice.list | INPUT/OUTPUT/ALL查询；端点方向、通道数和采样率 | 输出direction不得为ALL；双向设备可分端点，不录音、不占用设备；OS要求权限时测试拒绝 |
| P015 Camera.list | facing、formats像素/fps、flash未知值；授权下只读描述 | 拒绝后无枚举/开流；不为补字段调用getUserMedia；无图像/视频/设备ID泄漏 |
| P016 Sensor.list | kind、unit、maxRange/resolution/minIntervalUs及单位换算 | 不产生连续样本；空/重复/未知筛选拒绝；未知类型用OTHER但不能猜测单位 |

### environmentCases [P017—P023]

| ID/API | 成功与边界 | 必测负例/语义 |
|---|---|---|
| P017 Power.info | source、batteryPresent、lowPowerMode和thermalState；未知bool为null | 不增加charging字段；未支持热状态不能默认为安全/正常 |
| P018 Battery.list | 无/单/多电池；0/100%边界、Wh/V/degC和cycleCount | 负容量、NaN/Infinity、超范围百分比为无效源数据；不将mAh直接当Wh，不将充电百分比当容量 |
| P019 Environment.info | preferredLanguages顺序、region、timeZoneId；空偏好与未知区域 | 不能枚举环境变量名/值或业务配置；不得与P020权限混用 |
| P020 Environment.readVariable | 名称1/256字节，存在空值exists=true/value空串，不存在exists=false/value=null | 空/257字节/NUL/等号/坏UTF-8为-2；Windows/POSIX大小写差异按OS；scope必须是platform.environment.variable.read；name/value不落日志 |
| P021 Process.info | 只当前进程id/name/architecture/两种内存指标 | 禁止增加parentPid、executable、startTime、目标PID参数；privateMemory语义不得以RSS补造 |
| P022 Process.readArguments | 参数原序、空参数元素、Unicode、引号空格、合法零项fixture | Windows按系统命令行规则解析，不用空格split；不从变量猜测；敏感非零maxAge与无权限负例 |
| P023 Process.readWorkingDirectory | 当前目录含Unicode/空格；系统查询失败时清除本次临时值 | 不从HOME/PWD猜测路径；无权限、已消失目录与系统无接口按API错误规则，不返回旧路径 |

### identityCases [P024—P025]

| ID/API | 成功与边界 | 必测负例/语义 |
|---|---|---|
| P024 Identifier.list | 七种kind逐项验证source/scope/stability/resetConditions映射；返回值未知、无设备、占位值各fixture | kind必须显式非空且无重复；不自动改kind或hash；全零/厂家占位value=null+INVALID_SOURCE；ANDROID_ID/IDFV作用域与复位条件不承诺永久；observationKey仅响应内序号，禁止持久匹配 |
| P025 Capability.list | category=null覆盖全部25API静态描述；按类别过滤；name精确为Owner.method | 不能空表掩盖未实现；available不是授权或设备存在证明，调用不得触发敏感探测 |

混合selector至少测试：全部支持、支持+不支持、全部不支持、支持+OS拒绝、全部OS拒绝、不支持+拒绝。另测资源耗尽、内部故障、超时、忙与不支持的混合全失败及selector顺序置换，按API规定的-9>-6>-999>-8>-7>-5优先级；PARTIAL、`meta.coverage`和逐selector issue必须等于API规范。过滤后合法无设备与失败空结果不得混淆。

### securityAndResources [权限资源与信任边界]

每个方法使用API规定的精确静态scope：通用platform前缀字符串、其他模块scope、filesystem.grant descriptor均不能授权。对唯一原生C `cSymbol` 测试首个非owner参数 `const ofsn_context_t* auth` 的null、错scope、有效scope，预期-9、-9、成功；TS与C++首参数映射相同。有效auth下可选输入的`NULL+0`空payload仍按-2处理，`NULL+非零长度`和必填输出指针错误按-1处理；null auth固定为-9。必填C指针错误优先遵守既有glue，不臆造public context/resource方法，也不保留无auth入口。

捕获Core/PAL/OS调用计数、内存输出、stderr/log/receipt和正式候选产物：拒绝路径的采集计数为0，未出现变量、参数、路径、serial/MAC或授权材料。fake PAL为P020/P022/P023/P024的敏感输入注入唯一sentinel并扫描上述输出介质；fixture输入与测试源码可保留sentinel用于断言，但输出、日志、receipt、manifest、归档和产物中不得出现。测试仅用虚构fixture敏感值；真实机器值只在授权真机内校验，不记录可逆原值或可跨服务关联的原值hash。宿主撤权要停止新调用、等待在途结束、销毁/替换context，新上下文没有scope即拒绝；不测试已销毁指针仍能安全调用，不虚构platform原地revoke。OS permission撤回另做真机测试。

首版无缓存，maxAgeMs不是命中承诺；每次fresh，跨context不能返回旧数据。fake PAL的clock输入、源数据和每个API输出预算在G0冻结；C++与TS/WASM parity只对同一固定fixture精确比较，生产实现不得新增测试时钟API，真实宿主只检查`observedAtUtc`合法RFC3339、fresh响应的`ageMs=0`及新鲜度，不对硬件值或实时戳deepEqual。输出复合JSON bool=true/false、逻辑`uint64`按十进制字符串wire编码并映射为TS bigint/C++`uint64_t`、optional=null；不能将嵌套bool错编码成0/1或大整数转JSON number。逻辑数值类型统一写作`float64`，IDL/DSL/回读不能以`double`作为另一种公共类型名称；C++可用`double`存储但只传递有限值，NaN/Infinity按非法源处理，不以epsilon掩盖单位错误。输出预算复用既有C ABI buffer、`out_len`和SDK读取上限。C层异常不穿ABI，payload按既有alloc/free和SDK RAII归属；用分配失败/OS错误注入检查泄漏。无公开resource，不增加第26生命周期API或v2新的module context生命周期方法或跨unit句柄场景。并发调用验证thread_safe=true及系统桥线程约束，不共享未同步OS临时句柄。

### projectionAndBuild [链路复用与候选交付]

从DSL声明及当前registry生成机器readback，对25项dslFunction/publicOwner/publicSubject/publicVerb/publicMethod/requires/thread_safe、结果结构及25个唯一操作符号做精确集合比较；缺项、多项、别名、`_with_auth` 或无auth绕过均fail。操作符号集合与现有registry/C API runtime声明派生的runtime imports/exports集合分开比较；不得以操作符号代替runtime检查，也不得臆造module init/destroy等新符号。直接对照ofsl/registry/errors.json核对C宏和SDK code/name；Verify仅在IR一次，Generator不读DSL补语义。函数publicMethod与verb不同的四项列为专门回归。

platform接入必须复用原registry/matrix/build/pack流程。父计划buildAdmission所述模块局部PAL CMakeLists是新增通用接入：测试无PAL旧模块行为不变、有PAL新模块Native/WASM收集正确、声明缺失失败、未知宿主失败；检查.obj/.o实际源集、系统库链接及WASM不携带桌面动态库。不能新建platform专用runner主循环。

C++ source-free消费者只取物化交付的headers与prebuilt libs，用独立CMake构建可直接运行的程序；生成`cpp/src`可以作为合法物化源资产保留，但不得被该consumer隐式消费或作为源码fallback。TS消费者从tgz隔离安装并经真实WASM运行；检查无Junction、workspace、开发机绝对路径和隐式源码依赖。P006已验证同源pack/materialize及隔离C++/TS消费者；首个C++消费因沙箱SDK元数据访问失败的receipt冻结，新run通过。构建同一份候选、复用既有candidate manifest绑定版本/source tree digest；各行`consumedArtifacts`可以不同并保留真实消费摘要，但所有binding行的`artifactManifest`必须绑定同一份冻结候选manifest及其digest，禁止伪造或循环摘要；失败receipt冻结，以新run修复，禁止重写或重hash旧receipt；交叉编译通过不得标runtime通过。

### testCommands [计划测试入口与命令]

下表文件均为计划新增，必须先实现并证明测试能检测故意错误的fixture，不能把不存在脚本的命令当通过证据。

| 测试文件（均在tests/modules/platform/） | 命令 | 内容 |
|---|---|---|
| platformApiContract.test.mjs | node --test tests/modules/platform/platformApiContract.test.mjs | 25项契约/字段/参数/名称冻结 |
| platformIdlProjection.test.mjs | node --test tests/modules/platform/platformIdlProjection.test.mjs | DSL/IR/IDL与单次Verify |
| platformSdkProjection.test.mjs | node --test tests/modules/platform/platformSdkProjection.test.mjs | TS async/C++sync/auth、25个唯一C操作入口及独立runtime imports/exports集合；旧双入口必须缺失 |
| platformErrorProtocol.test.mjs | node --test tests/modules/platform/platformErrorProtocol.test.mjs | 错误registry、JSON、截断与ABI buffer |
| platformPermissionContext.test.mjs | node --test tests/modules/platform/platformPermissionContext.test.mjs | 授权、拒绝无采集、context替换、零泄漏 |
| platformOwnership.test.mjs | node --test tests/modules/platform/platformOwnership.test.mjs | 并发、分配、异常与资源释放 |
| platformCrossLanguageVectors.test.mjs | node --test tests/modules/platform/platformCrossLanguageVectors.test.mjs | 同fake PAL向量跨语言、各真机语义 |
| platformRegistryIncrement.test.mjs | node --test tests/modules/platform/platformRegistryIncrement.test.mjs | 通用PAL接入、旧模块与增量注册 |
| platformPackageConsumer.test.mjs | node --test tests/modules/platform/platformPackageConsumer.test.mjs | 同源包、无源码C++及TS/WASM消费者 |
| platformReceiptSchema.test.mjs | node --test tests/modules/platform/platformReceiptSchema.test.mjs | 全矩阵、摘要和声明边界 |

### hostRunnerAndGates [运行矩阵与既有门禁]

计划新增tests/modules/platform/matrix.manifest.json及vectors/{smoke,permission,negative,cross-language}.json，按现有tests/framework/matrix-runner.mjs协议接入；现有matrix schema的module限定必须通过通用schema/registry扩展注册，不能复制platform专用schema或runner主循环。C++/WASM本地语义矩阵继续归现有runner；5个Native宿主和3个浏览器的外部结果通过既有receipt/check机制增量接入，不能由本地smoke替代。公共入口为`npm run test:matrix -- platform --suite=smoke`。新增浏览器入口`node tests/platform/check-platform-wasm-browser.mjs --browser chromium`，另分别传firefox/webkit；这些CLI选项是计划测试runner契约，不是当前已实现命令。每个runner非零退出与blocked receipt都必须阻止签署其lane。

既有入口：契约变更运行`npm run check:compiler`、`npm run check:generator`、`npm run validate:schema`、`npm run check:sdk-target-registry`、`npm run check:ofstd-usage`及focused；工具链变化运行`npm run ci:tooling`，Core/契约变化至少`npm run ci:fast`，Native/全局交付变化运行`npm run ci`。本批次P025记录为platform matrix 39/39、focused 37/37、审查修复回归11/11，full CI 27 stages、983.3s、exit0；该结果仅证明本机回归，不替代required宿主矩阵。

PowerShell的$platformVersion必须从G0记录的已批准版本SSOT取值，非空合法semver且与候选一致，不可擅自填2.0.0。`npm run build:profiles -- --profile platform --release-version $platformVersion`只构建和校验当前宿主，不代表5个Native宿主全部通过。Android/iOS的SDK、toolchain、真实运行或物化路径须在G0/G1明确准入；缺任一项即blocked，不能用交叉编译或Windows产物代替。profile注册后复用既有pack、materialize/readback、CMake和manifest机制，不新增platform专用第二runner。仅单阶段诊断时运行`npm run pack:sdk -- --module platform --release-version $platformVersion`或`npm run materialize:sdk -- --module platform --release-version $platformVersion --skip-build`；禁止为同一证据盲目再跑全链。G5先运行`node --test tests/modules/platform/*.test.mjs`，以Node runner report逐文件readback执行清单；清单必须恰好包含上表10个文件且无重复，每个文件至少有一个实际执行且通过的用例，required向量不得出现skip/todo/cancel/fail，单个Node进程总退出码为0才可汇总，不能伪造每文件独立exitCode，也不能把该聚合当作浏览器或其他host矩阵通过。

### receipts [证据与完成定义]

每项API×Native五宿主/三浏览器至少一条当前实际分支receipt；fake PAL另覆盖所有语义分支。字段包括apiId、host/arch、OS/SDK/browser/toolchain版本、sourceHead与未提交sourceDigest、candidateVersion、产物digest、vectorId、inputClass、expected/observed分支、status code/name、非敏感observation、command、exitCode、reviewer、runId。所有required row必须共同绑定既有冻结候选manifest中的同一candidateVersion、source tree digest与artifactManifestDigest；各行允许按真实消费面记录不同的consumedArtifacts及其digest，但不得用消费子集摘要替代候选manifest摘要，不要求或伪造跨平台消费产物digest相同，也不把manifest自身摘要纳入自身摘要计算。缺设备/权限/环境须说明；未启动命令exitCode=null，不能伪造非零值或成功。Node聚合只记录单进程总退出码和逐文件status/readback，不能虚构逐文件exitCode。真机原值不写receipt，公开schema和值域断言结果足够；相同fake fixture允许计算digest。失败receipt冻结，以新run修复，禁止重写、重hash旧receipt。

25×8实际宿主行全部有据并不代表每种设备都存在；仍须字段级required覆盖与独立review。缺环境blocked不能转skip/pass，partial查询不等于partial测试通过。完整模块结论要求G0—G5全部关闭；pack/文档审计/Windows局部通过不能扩为全平台或release。正式发布另按原release门禁和用户授权。

### minimumHostCoverage [逐宿主最低能力门槛]

本表是实现验收要求，不是当前支持声明。M=必须实现公开系统接口并证明成功查询（无设备可成功空列表）；P=必须实现宿主公开的可用字段子集，其余null+原因；U=本版不承诺直接枚举，必须证明系统/沙箱限制后才可NOT_SUPPORTED。M/P不能因未写Provider、缺桥接、未装SDK或缺测试机改成U，后者均blocked。真实硬件缺少对应设备不妨碍用假PAL完整覆盖契约，但不能代替已要求的真机路径。

| API | Windows | Linux | macOS | Android | iOS | Web |
|---|---|---|---|---|---|---|
| P001 | M | M | M | M | M | P |
| P002 | M | M | M | M | M | M |
| P003 | M | P | M | M | P | U |
| P004 | M | P | P | U | U | U |
| P005 | M | M | P | P | P | U |
| P006 | M | M | P | P | P | U |
| P007 | M | P | P | U | U | U |
| P008 | M | P | M | P | P | P |
| P009 | M | P | M | M | M | P |
| P010 | M | M | P | U | U | U |
| P011 | M | M | P | P | P | U |
| P012 | M | P | P | M | P | P |
| P013 | M | P | P | P | U | U |
| P014 | M | P | M | M | P | P |
| P015 | M | P | M | M | M | P |
| P016 | P | P | P | M | P | U |
| P017 | M | P | M | M | M | U |
| P018 | M | P | M | M | P | P |
| P019 | M | M | M | M | M | M |
| P020 | M | M | M | P | P | U |
| P021 | M | M | P | P | P | U |
| P022 | M | M | M | P | P | U |
| P023 | M | M | M | P | P | U |
| P024 | P | P | P | P | P | U |
| P025 | M | M | M | M | M | M |

Web的P是浏览器合法可见子集：GPU只在公开WebGPU可用时提供实际可读adapter信息，不用WebGL渲染指纹；显示器默认只有当前screen；输入设备只限已连接且浏览器允许枚举的Gamepad等，不伪造键鼠；音视频只限enumerateDevices已允许的元数据，禁止为补字段开启流；Battery仅在getBattery可用的浏览器实现。Chrome/Firefox/WebKit分别实测feature detection并记录支持差异；没有该标准接口才可U，不允许整条Web lane跳过。Android磁盘/存储接口只能报告其确实能表达的设备信息，不能拿volume容量冒充物理磁盘。

### hostBaselineFreeze [版本与权限前置冻结]

本次文档审阅将Android P010从初稿P修正为U：公开StorageManager/StorageVolume仅提供用户逻辑卷，不能证明DiskInfo物理磁盘字段。详见总计划sources官方依据；这是冻结前范围纠错，不允许实现代理因缺Provider降低门槛。以后扩展卷查询须另设计契约，不能复用P010伪装物理设备。

补充定值向量：AudioEndpointDirection只允许1/2，输入AudioDirection可为3但输出拒绝3，检查DSL/IDL/C/TS/C++闭集一致。电池1500mWh=1.5Wh、1500000uWh=1.5Wh、4200mV=4.2V、4200000uV=4.2V、253十分之一摄氏度=25.3C、25300毫摄氏度=25.3C、298.15K=25C。网络1000Mbps=1000000000bps，125000000bytes/s同值；sysfs size=2048且物理块4096时容量仍1048576bytes。另测乘法溢出、单位未知和非有限数，错误/null与API规范一致；浮点期望按规范化有理数最近偶数转binary64，不用任意epsilon掩盖单位错误。

G0必须在`tests/modules/platform/matrix.manifest.json`明确写required OS版本、架构、SDK/API level、浏览器版本、CMake/toolchain、权限/manifest及上述矩阵的字段级实现来源；该manifest是计划新增，不能伪装现有runner已支持额外字段。公共接口表给出的系统候选不是最低版本承诺：运行于低版本时必须用编译/运行时availability guard，缺符号不得崩溃或降格全部API。Android必须同时记录minSdk/targetSdk与真机API level；Apple记录deployment target、entitlement/Info.plist、真实设备系统版本；Windows记录desktop/sandbox与版本manifest；Linux记录发行版/kernel/libc及容器/sysfs可见性；Web记录安全上下文、Permissions-Policy和用户授权状态。

在维护者审查该版本/字段矩阵前，不得DSL freeze或签全平台完成；后续降低M/P门槛必须先修订本规范和审查记录，禁止实施代理自行变更。P025来自模块静态支持描述，不代表已获得敏感授权；至少覆盖已声明方法，不能借“尚未实现Provider”返回空支持表而通过。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 条件 | 状态 |
|---|---|---|
| 文档 | 明细与父规格一致 | 本轮编制 |
| 实施 | 总计划G0依赖项满足后分批执行 | P005/P006/P025已有本机候选链，其余20项待执行；G0整体未关闭，P005 max/max+1预算blocked |
| 验收 | 对应真机与完整交付证据 | P005 Windows C++、Chromium/WebKit TS/WASM本机证据；Firefox及Linux/macOS/Android/iOS blocked；非Windows真实宿主、移动准入与release待执行 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

缺环境必须blocked；框架或权限无法表达的契约必须先停止freeze并修订，不由实现者补SDK、降低门槛或制造通过。文档版本不是产品发布版本。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/detail-source: 本页是父规格指定的唯一明细，API和验收ID必须精确同步; bind=feature/details
- policy/no-false-green: 未执行的代码/命令不得把文档审计当运行验收；P006/P025已有明确本机局部证据，不能外推为全平台验收; bind=feature/details

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/details: partial: P005/P006/P025已有本机实现链；P005覆盖架构闭集、WASM-5、聚合降级、uint64与未知字段，P025覆盖固定25项、过滤、截断、null、权限优先级、非法PAL元数据和隔离C++/TS消费，P003、P004及P007—P024共20项仍待实施; type=code; files=tests/modules/platform,tests/platform; tests=tests/modules/platform/platformApiContract.test.mjs,tests/modules/platform/cpuListCore.test.mjs,tests/platform/cpuListPalContract.test.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/p005-cpu-list-details-20260908: pending: P005 Windows C++ source-free receipt通过，Chromium/WebKit TS/WASM通过且WASM CPU返回-5；8行同一候选聚合为3 pass/5 blocked，Firefox启动崩溃blocked，Linux/macOS/Android/iOS当前宿主不可用blocked。精确架构闭集为`X86`/`X64`/`ARM`/`ARM64`/`RISCV64`/`LOONGARCH64`/`UNKNOWN`；最新P005 focused 27 pass/0 fail/1环境条件skip，full CI 28/28阶段通过，max/max+1仍等待G0预算批准，不标全平台或release; covers=policy/detail-source,policy/no-false-green; reviewed=Codex; datetime=2026-09-08T17:15:00+08:00
- test/p025-capability-list-details-20260908: pass: P025完成真实生成、Windows Native/WASM、2.1.0候选pack/materialize及隔离C++/TS消费；platform matrix 39/39、focused 37/37、审查修复回归11/11、full CI 27 stages（983.3s，exit0），独立审查发现的PAL非法文本错误归类与C++ context异常路径泄漏已补回归修复；仍不代表G0或required矩阵关闭; covers=policy/detail-source,policy/no-false-green; reviewed=Codex; datetime=2026-09-08T10:25:52+08:00
- test/p006-ram-info-details-20260908: pass: P006实现链、pack/materialize及隔离C++/TS消费者完成；复用OFSTD canonical JSON，optional uint64大于2^53与null独立fixture，matrix 25/25、`ci:fast` 16/16；Windows真实来源为`EnumPageFilesW`、`GlobalMemoryStatusEx`、`GetPhysicallyInstalledSystemMemory`，其他宿主仅静态合同；full CI 27/27、952.3s、exit0，crypto matrix 150/150、OFSTD Native/WASM各102 vectors且0 skip；仅证明回归，不等于required宿主矩阵; covers=policy/detail-source,policy/no-false-green; reviewed=Codex; datetime=2026-09-08T09:00:00+08:00
- test/details-runtime: pending: P003、P004及P007—P024共20项、非Windows真实宿主、platform三浏览器和移动准入的实现及测试命令仍待运行；不得以P005/P006/P025局部证据替代; covers=policy/detail-source,policy/no-false-green; reviewed=Codex; datetime=2026-09-07T16:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

P005 `CPU.list`、P006 `RAM.info`与P025 `Capability.list`验收明细已进入本机局部验收阶段；P005受G0预算与非Windows真实宿主阻塞，其余20项仍为计划状态。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按父级规格继续约束其余20项实施、非Windows真实宿主与platform浏览器/移动准入取证；G0批准后再执行P005 max/max+1，不把P005/P006/P025局部证据提升为全平台结论。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

P005/P006/P025已有链路、pack/materialize和隔离消费者局部证据；P005 Windows C++、Chromium/WebKit通过，8行同一候选聚合为3 pass/5 blocked，Firefox与Linux/macOS/Android/iOS保持blocked；最新P005 focused 27 pass/0 fail/1环境条件skip，`ci:tooling` 19/19、`ci:fast` 16/16与full CI 28/28阶段通过，但不等于required宿主矩阵全通过，G0、其余20项、移动准入及release仍未完成。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.6 | 2026-09-28 | 修正遗留验收字段：测试 `_with_auth`/无 auth shim 缺失，并将 SDK 投影期望固定为25个唯一C操作入口。
- 1.5 | 2026-09-28 | 对齐 RFC-0028：每项操作只验同一 cSymbol 条件 auth 签名，exact-set 从50个双入口收敛为25个唯一操作符号。
- 1.4 | 2026-09-08 | 回写P005 CPU.list架构闭集、WASM显式不支持、Windows/Chromium/WebKit与阻塞宿主证据，保留G0预算、2.1.0本地候选、其余20项和release边界。
- 1.3 | 2026-09-08 | 同步P025 Capability.list本机双轨、隔离消费者、matrix 39/39、focused 37/37、full CI与独立审查修复证据；保留21项、G0预算、required矩阵和release边界。
- 1.2 | 2026-09-08 | 同步P006 RAM.info实现链、Windows真实来源、matrix 25/25、`ci:fast` 16/16和隔离C++/TS消费者局部证据；记录full CI 27/27（952.3s，exit0）仅为回归，不替代required宿主矩阵。
- 1.1 | 2026-09-07 | 审计补齐确定向量、ABI/授权负例、分层执行清单、runtime与候选读回；保留25项API和宿主矩阵。
- 1.0 | 2026-09-07 | 在原platform方案基础上新增明细附件，保留全部必要判据并符合受管分节约束。
