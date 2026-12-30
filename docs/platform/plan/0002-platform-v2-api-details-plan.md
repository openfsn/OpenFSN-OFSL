---
id: ofsl-platform-v2-api-details-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: platform
version: "1.7"
datetime: "2026-12-26T09:40:00+08:00"
---

# title [platform v2 跨平台系统与硬件 API 逐项实施明细、字段规范与 v2.21 归口迁移附录]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

固定 platform v2 25 项操作签名、字段、权限、错误与系统来源，并同步 P003/P004/P007–P011/P024 依 RFC-0053/RFC-0057 迁入 ofsl-hardware 与 ofsl-device-identity 的权威去向。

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

[API契约](../spec/0001-platform-v2-api-contract.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

固定25项操作的签名、参数、返回字段、权限、错误和系统来源，作为契约页指定的唯一API明细附件。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

SpecV1正文限长，本附录承载完整分节明细。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

契约、Core/PAL、SDK、测试开发者及独立审查者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本附录P005/P006/P025保留历史本机局部交付证据；依已批准[RFC-0053](../../rfc/RFC-0053-v2-20-remove-ext-and-seven-group-module-split.md)与[RFC-0057](../../rfc/RFC-0057-hardware-profile-and-device-identity.md)，`P005`/`P006`/`P017`（`v2.20`）及`P003`/`P004`/`P007`–`P011`/`P024`（`v2.21`）已统一迁入`@openfsn/ofsl-hardware`与`@openfsn/ofsl-device-identity`（[Plan0013](../../_cross-module/plan/0013-ofsl-v2-21-hardware-info-and-device-identity-plan.md)）；依`v2.24`已批准[RFC-0061](../../rfc/RFC-0061-v224-app-shell-biometrics-keystore-and-peripherals.md)（[Plan0016](../../_cross-module/plan/0016-ofsl-v2-24-app-platform-capabilities-plan.md)），`P012`–`P016`归`hardware_peripherals`（`70000`），`P018`归`hardware`（`hardware.power.read`），`platform`增`P019`并以脱敏`ProcessInfo`收口`P022`/`P023`（禁全量`argv`），不改写历史证据。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

本页是父级规格的组成部分，不是另一套API真源。复用和阶段控制见总实施计划；外部系统API仅为候选实现路径，平台支持声明须有实际验收。

`v2.24` 依 `RFC-0061` 正式裁决：`P012`–`P016` 归口 `@openfsn/ofsl-hardware` `hardware_peripherals`（`70000`，`hardware.peripherals.read`）；`P018 Battery.list` 归 `hardware`（复用 `hardware.power.read`）；`platform` 增补 `P019 Environment.info` 并以 `platform.ofsl.ts:152-158,303-315` 最小脱敏 `ProcessInfo` 收口 `P022`/`P023`（绝不恢复全量 `argv`）。
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### migrationRouting [v2.20/v2.21 归口迁移路由]

- [x] **M1/M2 归口迁出**：依 `RFC-0053`/`RFC-0057` 与 `Plan0013`，`P005`/`006`/`017`（`v2.20`）及 `P003`/`004`/`007`–`011`/`024`（`v2.21`，`P024` 用 `hardware.identifier.raw.read` 禁向 guest 透传）已统一迁入 `@openfsn/ofsl-hardware`，脱敏指纹计算归口 `@openfsn/ofsl-device-identity`；其余 `platform` 项沿 G0–G5 演进并保留历史证据。

### inputBoundary [输入边界]

参数显式传入：info 用 `query:QueryOptions|null`，list 用 `options:ListOptions|null`，SDK/Generator 不补参；非 null `QueryOptions` 必填 `maxAgeMs:uint32`，`ListOptions` 必填 `query`/`maxItems:uint32`，缺字段=-2。
`query=null`→0，`options=null`→`query=null,maxItems=256`；`maxAgeMs=0..60000`、`maxItems=1..4096`，越界=-2，由共享 Core 归一，不公开 timeout/cursor/异步/句柄。
首版无缓存，敏感方法须 `maxAgeMs=0`；optional null 仅 4 字节 JSON `null`（缺 payload=-2，必填指针=-1，拒未知键）。

### resultShape [结果结构]

返回具体命名结果（无泛型 `Result<T>`）：单值含 `meta`/`data`，列表含 `meta`/`items`/`truncated:bool`/`totalCount:uint64|null`（必填），类型复用[类型规范](../../architecture/spec-idl-ir/types.md)并由 G1 读回验证。

`PlatformQueryMeta={source,visibility,observedAtUtc,ageMs,coverage,issues}`（必填）；`Visibility=PUBLIC|AUTHORIZED|REDACTED|UNAVAILABLE`；`FieldIssue={field,code,reason,severity,message}`，`IssueReason=UNSUPPORTED|PERMISSION_REQUIRED|REDACTED|OS_ERROR|PARTIAL|STALE_REJECTED|INVALID_SOURCE`，`IssueSeverity=INFO|WARNING|ERROR`，`code` 仅既有 `OFSN_*`，禁含敏感原值或 OS 路径。

visibility按REDACTED > UNAVAILABLE > AUTHORIZED > PUBLIC聚合；正常null不参与提升。除稳定discriminator及结果结构外，信息字段均nullable；不可用字段须有issue，totalCount未知及变量不存在的exists=false/value=null为正常null例外。uint64复用十进制字符串wire、TS bigint与C++ uint64_t。空列表成功、宿主不支持-5与拒绝-9不可混用。

按enumsAndSelectors排序后截取前maxItems项；可返回记录数超过maxItems才truncated=true，totalCount已知为过滤后总数，否则null。截断或任一字段/selector受限时coverage=PARTIAL；请求范围均可观测且完整返回才COMPLETE。截断成功，不返回-3；truncated=false不保证COMPLETE。

### abiProjection [ABI与生成投影]

唯一 C 符号 `ofsn_<publicSubject>_<publicVerb>`；依 RFC-0028 非空 `requires` 在首非 owner 位加 `const ofsn_context_t* auth`（禁 `_with_auth`/无 auth shim/default context），TS 首参 `auth:OfslContext`，C++ `const openfsn::platform::OfslContext&`。
下列 P001–P025 不重复抄录 C symbol、publicOwner/subject/verb/method、dslFunction、thread_safe 和 requires；这些字段以活动父规格及 `ofsl/dsl/modules/platform/platform.ofsl.ts` 为准。本文保留 operation ID、签名、结果字段与实现约束。

返回 `ofsn_status_t`；指针校验后检 auth（缺/错 scope 返 -9）。复合结果走 canonical UTF-8 JSON（`out_buf`/`out_cap`/`out_len`）；probe 允 `NULL/0`，不足写 `out_len` 返 -3；错不提交 payload；业务 null 仅 4B JSON `null`。

probe 与正式调用分别 fresh 采集；单次 `data`/`meta` 同快照，数据增长可再 -3；循 SDK 重试上限禁无界重试；总字节/串/列表预算缺时先审通用方案。

TS async、C++ sync；G1从DSL生成readback核对25项dslFunction/publicOwner/publicSubject/publicVerb/publicMethod及完整类型。

### authorization [授权边界]

25 项在 DSL 声明非空 `requires` 由生成 glue 精确检查 context；敏感调用由宿主先获 OS 授权。`Identifier.list`/`Environment.readVariable` 属总类 scope（`kinds`/`name` 仅筛选），禁授不可信调用者。

现有grant_descriptor_allows的到期/撤回descriptor仅属filesystem.grant.*，platform只精确匹配scope。宿主撤权须停止新调用、等待在途结束并销毁/替换context；不支持原地revoke。OS权限每次采集重新核对。新增scope先登记并经DSL/治理门禁，不臆造selector allowlist。

### enumsAndSelectors [枚举与选择器]

Coverage=COMPLETE|PARTIAL；Source=WINDOWS|LINUX|MACOS|IOS|ANDROID|WEB|UNKNOWN；FormFactor=DESKTOP|LAPTOP|PHONE|TABLET|SERVER|EMBEDDED|UNKNOWN；InputKind=KEYBOARD|MOUSE|TOUCHSCREEN|TOUCHPAD|PEN|GAMEPAD|OTHER；BusKind=USB|BLUETOOTH|PCI|I2C|SPI|INTERNAL|VIRTUAL|UNKNOWN；AudioDirection=INPUT|OUTPUT|ALL；SensorKind=ACCELEROMETER|GYROSCOPE|MAGNETOMETER|LIGHT|PROXIMITY|PRESSURE|TEMPERATURE|HUMIDITY|OTHER；IdentifierKind=ANDROID_ID|APPLE_IDFV|OS_MACHINE_ID|SYSTEM_SERIAL|MAINBOARD_SERIAL|DISK_SERIAL|NETWORK_MAC；DeviceCategory=CPU|RAM|GPU|DISPLAY|DISK|NETWORK|INPUT|AUDIO|CAMERA|SENSOR|POWER|BATTERY|OTHER。
Source=实际Provider；Visibility：PUBLIC=除DSL授权外无额外OS权限，AUTHORIZED=已有host/OS授权，REDACTED=能力存在但字段主动隐藏，UNAVAILABLE=无可用观测。Coverage：COMPLETE=请求范围及支持字段均观测，PARTIAL=字段/记录/selector受平台限制。observedAtUtc为UTC RFC3339毫秒（YYYY-MM-DDTHH:mm:ss.SSSZ）；fresh完成时ageMs=0；不承诺跨snapshot的age或缓存关系。
selector数组非空、无重复且<=32；空/重复/未知=-2。顺序不改语义，issue按输入顺序。全不支持=-5；部分支持返回已支持+PARTIAL，并为每个缺失写 code=-5、reason=UNSUPPORTED、field=selector:<enum>；授权不足 code=-9、reason=PERMISSION_REQUIRED，全授权不足=-9，不得静默遗漏。未知输出仅可用UNKNOWN、OTHER或null；OTHER表示宿主明确发现闭集外类别。
字段顺序与数值wire编码复用现有确定性JSON；普通items按既有canonical UTF-8 JSON字节序排序并保留相同重复；P024按kind声明值及本次Provider枚举序（不用原始identifier，输出临时observationKey）；P025按API编号。排序仅稳定展示，不作跨snapshot身份保证。
### p001 [系统与运行时：System.info]

`P001 System.info(query:QueryOptions|null) -> SystemInfoResult; data=SystemInfo{family:string|null,name:string|null,version:string|null,buildNumber:string|null,kernelName:string|null,kernelVersion:string|null}`。候选：Windows Version Helper/manifest-aware version query，Linux `uname`，Apple `NSProcessInfo`，Android `Build.VERSION`；不得把未声明 manifest 的旧版本查询当作可靠实际版本，兼容层/厂商修改时未知字段为 null。
### p002 [系统与运行时：Runtime.info]

`P002 Runtime.info(query:QueryOptions|null) -> RuntimeInfoResult; data=RuntimeInfo{executionKind:string|null,processArchitecture:string|null,pointerBits:uint32|null,byteOrder:string|null,runtimeName:string|null,runtimeVersion:string|null}`。候选：Windows 编译目标常量和 `IsWow64Process2` 获取 process architecture，host architecture 另行由 Provider 记录但不冒充进程架构；Apple `NSProcessInfo`、Android `Build.SUPPORTED_ABIS`、编译器/运行时常量；WASM/浏览器只能报告 JS/WASM 可见信息。
### p003 [系统与运行时：Machine.info]

[归口迁入 `@openfsn/ofsl-hardware`（`RFC-0057`）] `P003 Machine.info(query:QueryOptions|null) -> MachineInfoResult; data=MachineInfo{manufacturer:string|null,model:string|null,productName:string|null,hostArchitecture:string|null,formFactor:FormFactor|null,virtualizationState:string|null}`。原生 SMBIOS/DMI/IORegistry/Build，缺权限或遮蔽返 null/PARTIAL。
### p004 [系统与运行时：Firmware.info]

[归口迁入 `@openfsn/ofsl-hardware`（`RFC-0057`）] `P004 Firmware.info(query:QueryOptions|null) -> FirmwareInfoResult; data=FirmwareInfo{vendor:string|null,version:string|null,releaseDate:string|null,bootMode:string|null}`。原生 SMBIOS/DMI/IORegistry，Android 返 -5；不输出固件 blob 或序列号。
### p005 [处理器内存与显示：CPU.list]

`P005 CPU.list(options:ListOptions|null) -> CPUListResult; item=CPUInfo{manufacturer:string|null,model:string|null,architecture:string|null,physicalCores:uint32|null,logicalProcessors:uint32|null,baseFrequencyHz:uint64|null,maxFrequencyHz:uint64|null,caches:CPUCache[]|null,instructionSets:string[]|null}; CPUCache={level:uint32|null,sizeBytes:uint64|null,lineBytes:uint32|null}`。`architecture`闭集仅为`X86`、`X64`、`ARM`、`ARM64`、`RISCV64`、`LOONGARCH64`、`UNKNOWN`；WASM明确返回`OFSN_ERR_NOT_SUPPORTED`，不把WASM32/64混入CPU架构。候选：Windows `GetLogicalProcessorInformationEx`/registry，Linux `/proc/cpuinfo`/sysfs，Apple sysctl，Android Runtime/Build；频率和cache可能未知，不用测量替代静态值。max/max+1输出预算用例需待G0预算批准，当前因预算冲突blocked。
### p006 [处理器内存与显示：RAM.info]

`P006 RAM.info(query:QueryOptions|null) -> RAMInfoResult; data=RAMInfo{installedBytes:uint64|null,usableBytes:uint64|null,availableBytes:uint64|null,swapTotalBytes:uint64|null,swapFreeBytes:uint64|null}`。候选：Windows `GlobalMemoryStatusEx` 和 `GetPhysicallyInstalledSystemMemory`，Linux `sysinfo`/`/proc/meminfo`，Apple `sysctl hw.memsize`，Android `ActivityManager.MemoryInfo`；Android totalMem 是 OS 可见内存，不宣称物理安装量。当前P006已完成DSL→Compiler→IR/IDL→Generator→C ABI/SDK→Core/PAL→Native/WASM→pack/materialize→隔离C++/TS消费者链；Windows真实来源另含`EnumPageFilesW`，其他宿主仅静态合同。
### p007 [处理器内存与显示：RAM.listModules]

[归口迁入 `@openfsn/ofsl-hardware`（`RFC-0057`）] `P007 RAM.listModules(options:ListOptions|null) -> RAMModuleListResult; item=RAMModule{manufacturer:string|null,partNumber:string|null,capacityBytes:uint64|null,memoryType:string|null,transferRateMTs:uint64|null,slotLabel:string|null}`。Win SMBIOS/Linux DMI，无接口返 -5、缺权返 -9，不回填 RAM.info。
### p008 [处理器内存与显示：GPU.list]

[归口迁入 `@openfsn/ofsl-hardware`（`RFC-0057`）] `P008 GPU.list(options:ListOptions|null) -> GPUListResult; item=GPUInfo{manufacturer:string|null,model:string|null,vendorCode:string|null,productCode:string|null,driverVersion:string|null,dedicatedMemoryBytes:uint64|null,sharedMemoryLimitBytes:uint64|null,integrated:bool|null}`。Win DXGI/Linux DRM/Apple Metal/Android EGL，不引入额外图形 SDK。
### p009 [处理器内存与显示：Display.list]

[归口迁入 `@openfsn/ofsl-hardware`（`RFC-0057`）] `P009 Display.list(options:ListOptions|null) -> DisplayListResult; item=DisplayInfo{name:string|null,manufacturer:string|null,model:string|null,widthPixels:uint32|null,heightPixels:uint32|null,refreshRateHz:float64|null,scaleFactor:float64|null,widthMillimeters:uint32|null,heightMillimeters:uint32|null,primary:bool|null}`。Win DXGI/EDID(Session 0 跳 EDID 记 UNAVAILABLE)/Linux DRM/CoreGraphics/DisplayManager。
### p010 [磁盘网络与外设：Disk.list]

[归口迁入 `@openfsn/ofsl-hardware`（`RFC-0057`）] `P010 Disk.list(options:ListOptions|null) -> DiskListResult; item=DiskInfo{manufacturer:string|null,model:string|null,busType:string|null,mediaType:string|null,capacityBytes:uint64|null,logicalBlockBytes:uint32|null,physicalBlockBytes:uint32|null,removable:bool|null}`。Win ioctl/Linux sysfs/Apple IOKit；Android 逻辑卷不映射返 -5；不含序列号。
### p011 [磁盘网络与外设：NetworkAdapter.list]

[归口迁入 `@openfsn/ofsl-hardware`（`RFC-0057`）] `P011 NetworkAdapter.list(options:ListOptions|null) -> NetworkAdapterListResult; item=NetworkAdapterInfo{name:string|null,description:string|null,manufacturer:string|null,model:string|null,interfaceKind:string|null,driverVersion:string|null,mtuBytes:uint32|null,linkSpeedBps:uint64|null,operationalState:string|null}`。普通清单不提供 MAC（仅由 `P024` 敏感授权或 Layer 0/1 内部脱敏消费）。
### p012 [磁盘网络与外设：InputDevice.list]

`P012 InputDevice.list(kinds:InputKind[], options:ListOptions|null) -> InputDeviceListResult; item=InputDeviceInfo{name:string|null,manufacturer:string|null,kinds:InputKind[] mandatory,busType:BusKind|null,vendorCode:string|null,productCode:string|null,keyboardType:string|null,buttonCount:uint32|null,axisCount:uint32|null,maxTouchPoints:uint32|null}`。候选：Windows Raw Input/SetupAPI，Linux evdev/sysfs，Apple IOKit，Android `InputDevice`；只枚举静态能力，不读取按键、鼠标移动、触摸内容；浏览器通常 NOT_SUPPORTED。
### p013 [磁盘网络与外设：Peripheral.list]

`P013 Peripheral.list(buses:BusKind[], options:ListOptions|null) -> PeripheralListResult; item=PeripheralInfo{name:string|null,category:string|null,busType:BusKind mandatory,manufacturer:string|null,model:string|null,vendorCode:string|null,productCode:string|null,driverVersion:string|null}`。候选：Windows SetupAPI，Linux sysfs（不得因此静默新增libudev依赖），Apple IOKit，Android USB/系统公开设备接口；空 buses 非法，无 ALL 输入值，未枚举总线能力返回 PARTIAL。
### p014 [音视频传感器与电源：AudioDevice.list]

`P014 AudioDevice.list(direction:AudioDirection, options:ListOptions|null) -> AudioDeviceListResult; item=AudioDeviceInfo{name:string|null,direction:AudioEndpointDirection mandatory,transport:string|null,isDefault:bool|null,channelCounts:uint32[]|null,sampleRatesHz:uint32[]|null}`。候选：Windows Core Audio，Linux已批准的系统音频接口；ALSA/PipeWire依赖若尚未准入必须先审批，不默认为零依赖，Apple CoreAudio，Android AudioManager；只枚举，不打开设备、不采集音频；系统需要 runtime permission 时 PERMISSION_DENIED。
### p015 [音视频传感器与电源：Camera.list]

`P015 Camera.list(options:ListOptions|null) -> CameraListResult; item=CameraInfo{name:string|null,facing:string|null,transport:string|null,formats:CameraFormat[]|null,flashAvailable:bool|null}; CameraFormat={pixelFormat:string|null,widthPixels:uint32|null,heightPixels:uint32|null,fps:float64|null}`。候选：Windows Media Foundation，Linux V4L2，Apple AVFoundation，Android Camera2；必须有 OS camera permission，浏览器仅 HTTPS 且按 `enumerateDevices`/permission 暴露，禁止打开流或返回图像。
### p016 [音视频传感器与电源：Sensor.list]

`P016 Sensor.list(kinds:SensorKind[], options:ListOptions|null) -> SensorListResult; item=SensorInfo{name:string|null,manufacturer:string|null,kind:SensorKind mandatory,version:string|null,maxRange:float64|null,resolution:float64|null,unit:string|null,minIntervalUs:uint64|null}`。候选：Windows Sensor API，Linux IIO，Apple CoreMotion，Android SensorManager；只枚举静态描述，不开始传感器流；浏览器/桌面缺少公开枚举时 NOT_SUPPORTED。
### p017 [音视频传感器与电源：Power.info]

`P017 Power.info(query:QueryOptions|null) -> PowerInfoResult; data=PowerInfo{source:string|null,batteryPresent:bool|null,lowPowerMode:bool|null,thermalState:string|null}`。候选：Windows power APIs，Linux `/sys/class/power_supply`，Apple NSProcessInfo/IOKit，Android PowerManager；电源源和热状态可能无权限或无语义，未知为 null。
### p018 [音视频传感器与电源：Battery.list]

`P018 Battery.list(options:ListOptions|null) -> BatteryListResult; item=BatteryInfo{manufacturer:string|null,model:string|null,technology:string|null,chargePercent:float64|null,chargingState:string|null,designCapacityWh:float64|null,fullChargeCapacityWh:float64|null,voltageV:float64|null,temperatureC:float64|null,cycleCount:uint64|null}`。候选：Windows power APIs，Linux power_supply，Apple IOPowerSources，Android BatteryManager；桌面无电池返回空列表，健康/循环字段常不可用，不以估算值替代。
### p019 [环境与当前进程：Environment.info]

`P019 Environment.info(query:QueryOptions|null) -> EnvironmentInfoResult; data=EnvironmentInfo{preferredLanguages:string[]|null,region:string|null,timeZoneId:string|null}`。候选：Windows locale/time-zone APIs，Linux locale/tzdata，Apple NSLocale/NSCalendar，Android Locale/ZoneId，Web Intl；只返回环境设置，不读任意变量。
### p020 [环境与当前进程：Environment.readVariable]

`P020 Environment.readVariable(name:string, query:QueryOptions|null) -> EnvironmentVariableResult; input name 非空且 <=256 UTF-8 bytes；data=EnvironmentVariable{name:string mandatory,exists:bool mandatory,value:string|null}`。候选：Windows `GetEnvironmentVariableW`，POSIX `getenv`，Android/iOS/Web 常 NOT_SUPPORTED 或受沙箱限制；platform.environment.variable.read 是用户授权的变量读取总类，name 只作用户指定变量选择器，不解释该变量是否为密钥，也不替用户禁止读取；name 禁止 NUL 和等号，长度 1..256 UTF-8 bytes，Windows 名称不区分大小写、POSIX 按系统规则区分；存在但值为空时 exists=true、value=""，不存在时 exists=false、value=null。库不得把 name/value 写入日志、receipt 或上传，敏感总类授权由宿主先取得。
### p021 [环境与当前进程：Process.info]

`P021 Process.info(query:QueryOptions|null) -> ProcessInfoResult; data=ProcessInfo{processId:uint64|null,name:string|null,architecture:string|null,residentMemoryBytes:uint64|null,privateMemoryBytes:uint64|null}`。只允许 CURRENT 进程；候选：Windows `GetCurrentProcessId`/`GetProcessMemoryInfo`，Linux `/proc/self`，Apple task_info，Android Process；不枚举其他进程。
### p022 [环境与当前进程：Process.readArguments]

`P022 Process.readArguments(query:QueryOptions|null) -> ProcessArgumentsResult; data=ProcessArguments{arguments:string[]|null}`。候选：Windows `GetCommandLineW`，POSIX `/proc/self/cmdline`/argv，Apple/Android 受宿主限制；仅 CURRENT 进程，值可能含 secrets，调用方必须明确授权且库不记录。
### p023 [环境与当前进程：Process.readWorkingDirectory]

`P023 Process.readWorkingDirectory(query:QueryOptions|null) -> ProcessWorkingDirectoryResult; data=ProcessWorkingDirectory{path:string|null}`。候选：Windows `GetCurrentDirectoryW`，POSIX `getcwd`，Apple/Android/Web 按沙箱限制；路径属于敏感环境数据，不泄漏原始内部路径到 issues。
### p024 [标识与能力：Identifier.list]

[归口迁入 `@openfsn/ofsl-hardware`（`RFC-0057`，`hardware.identifier.raw.read`，严禁向 guest 透传；脱敏指纹归 `@openfsn/ofsl-device-identity`）] `P024 Identifier.list(kinds:IdentifierKind[], options:ListOptions|null) -> IdentifierListResult; item=IdentifierInfo{kind,value,subjectCategory,source,scope,resetConditions,stability,observationKey}`。`kinds` 非空无重复 <=32；闭集仅 ANDROID_ID/APPLE_IDFV/OS_MACHINE_ID/SYSTEM_SERIAL/MAINBOARD_SERIAL/DISK_SERIAL/NETWORK_MAC（不含 IMEI/广告 ID/浏览器指纹），强制 `maxAgeMs=0` 不缓存，`observationKey` 仅本次快照有效。
### p025 [能力：Capability.list]

`P025 Capability.list(category:DeviceCategory|null, options:ListOptions|null) -> CapabilityListResult; category 为 null 表示全部已实现类别；item=CapabilityInfo{category:DeviceCategory mandatory,name:string mandatory,available:bool mandatory,source:Source mandatory,reason:string|null,version:string|null,requiresPermission:bool|null,notes:string|null}`。候选由已实现 Provider 的静态能力表汇总，不做敏感探测；available 仅表示该 Provider 的静态实现/宿主能力，不证明已获得授权或设备实际可用；`requiresPermission`表示DSL scope之外是否还需宿主/OS额外权限，不表示调用方可以省略`attributes.requires`授权，当前P001/P002/P006/P025均为`false`，尚未接入且宿主要求未确认的项可为`null`；字段固定且不承载 raw OS path、handle 或任意 JSON。

### hostRestrictions [移动与Web限制]

生成 glue 完成 null/context/scope/参数检查后才进 Core，未授权返 `-9`。桌面原生调系统 API；Android/iOS 经 OFSL-owned 薄桥传规范快照（禁解冻退役 target）；WASM 仅走显式 host bridge；Web 仅暴露 W3C 授权设备。`platform` 自身不填默认/不生指纹；依 `RFC-0057`，`P024` 迁入 `@openfsn/ofsl-hardware` 禁向 guest 透传，脱敏指纹归 `@openfsn/ofsl-device-identity`。
官方依据集中于[总计划来源表](0001-platform-v2-native-api-implementation-plan.md#sources-官方依据)。

### fieldSemantics [数值单位与状态词表]

AudioEndpointDirection独立输出枚举INPUT=1、OUTPUT=2；AudioDirection输入枚举INPUT=1、OUTPUT=2、ALL=3；数值由DSL冻结，C/JSON/TS/C++枚举投影复用现有规则，ALL不得作端点方向。
单位换算仅共享 Core 执行一次（禁逐级舍入/SDK 二次换算）：mWh/uWh→Wh、mV/uV→V 除 1e3/1e6；0.1/m℃→℃ 除 10/1e3，K 减 273.15；mAh 不推 Wh；linkSpeedBps 按 Mbps×1e6 或 B/s×8；Linux sysfs size 按 512B。防 uint64 溢出，单位不明 null+(-5/UNSUPPORTED)，越界 null+(-999/INVALID_SOURCE)。
float64须有限；保留系统精度、不主动舍入，单位换算仅共享Core一次。Bytes为字节，来源KiB×1024；Hz为每秒，MHz×1000000后ties-to-even转uint64；MTs为每秒百万传输，不冒充MHz。minIntervalUs由纳秒换算向上取整；整数溢出不回绕，字段null并附-999/INVALID_SOURCE。内存同时可用时availableBytes<=usableBytes<=installedBytes、swapFreeBytes<=swapTotalBytes，部分未知不参与。
refreshRateHz/fps/scaleFactor已知须>0；chargePercent=0..100；Wh/V>=0、temperatureC>=-273.15；设计容量与当前满充容量不等，不用百分比倒推。Sensor单位按kind为m/s^2、rad/s、uT、lx、cm、hPa、degC、%RH；OTHER须有明确单位，否则null。CPU.list按OS可描述的物理封装返回；只有聚合时返回单项并用issues.field=items、code=-5/reason=PARTIAL，禁止伪造封装数或由逻辑线程推导物理核心。
AudioEndpointDirection仅INPUT/OUTPUT，AudioDirection.ALL不出现在输出；双向设备分端点列出。JSON bool为true/false，未知为null；独立primitive C carrier才是int32 0/1。受控string词表：executionKind=NATIVE/WASM，RuntimeInfo.processArchitecture=X86/X64/ARM/ARM64/WASM32/WASM64/UNKNOWN，CPUInfo.architecture=X86/X64/ARM/ARM64/RISCV64/LOONGARCH64/UNKNOWN，byteOrder=LITTLE/BIG，bootMode=UEFI/BIOS/OTHER/UNKNOWN，chargingState=CHARGING/DISCHARGING/FULL/NOT_CHARGING/UNKNOWN，thermalState=NOMINAL/FAIR/SERIOUS/CRITICAL/UNKNOWN，source电源=AC/BATTERY/UPS/UNKNOWN；其余厂商/型号/驱动/总线为系统原文，不作身份认证，空缺null。

### identifierMetadata [标识元数据闭集]

IdentifierScope=KEY_USER_DEVICE/VENDOR_DEVICE/OS_INSTALLATION/SYSTEM/MAINBOARD/DISK/NETWORK_INTERFACE；IdentifierStability=APPLICATION_SCOPED/OS_INSTALLATION/HARDWARE_ASSIGNED/MUTABLE/UNKNOWN。IdentifierResetCondition=FACTORY_RESET/SIGNING_KEY_CHANGE/VENDOR_APPS_REMOVED/OS_REINSTALL/OS_RECONFIGURED/HARDWARE_REPLACED/FIRMWARE_CHANGED/ADDRESS_RANDOMIZED/ADMIN_CHANGED/UNKNOWN；数组表示可能变化条件，不表示每次事件必变。IdentifierSource=ANDROID_SETTINGS/APPLE_UIDEVICE/WINDOWS_MACHINE_GUID/LINUX_MACHINE_ID/SMBIOS_SYSTEM/LINUX_DMI_SYSTEM/MAC_IOREG_SYSTEM/SMBIOS_BOARD/LINUX_DMI_BOARD/WINDOWS_STORAGE/LINUX_SYSFS_DISK/MAC_IOKIT_DISK/NETWORK_ASSIGNED。
公开enum数值按本文顺序从1起冻结，之后只增不重排；string受控词表不是新增ABI错误。
| kind | scope | stability | resetConditions最少集 |
|---|---|---|---|
| ANDROID_ID | KEY_USER_DEVICE | APPLICATION_SCOPED | FACTORY_RESET,SIGNING_KEY_CHANGE |
| APPLE_IDFV | VENDOR_DEVICE | APPLICATION_SCOPED | VENDOR_APPS_REMOVED |
| OS_MACHINE_ID | OS_INSTALLATION | OS_INSTALLATION | OS_REINSTALL,OS_RECONFIGURED |
| SYSTEM_SERIAL/MAINBOARD_SERIAL | SYSTEM/MAINBOARD按kind | HARDWARE_ASSIGNED | HARDWARE_REPLACED,FIRMWARE_CHANGED |
| DISK_SERIAL | DISK | HARDWARE_ASSIGNED | HARDWARE_REPLACED |
| NETWORK_MAC | NETWORK_INTERFACE | MUTABLE | ADDRESS_RANDOMIZED,ADMIN_CHANGED,HARDWARE_REPLACED |

value非null时元数据及实际来源必须非null。subjectCategory按kind为OTHER、OTHER、OTHER、OTHER、OTHER、DISK、NETWORK。observationKey为响应内从1递增的item-序号，仅本次定位，可跨调用重复；禁止持久化、跨调用匹配或身份判断。原始OS_MACHINE_ID是机密，仅授权可信宿主本地使用，不自动上传/暴露给不可信调用者，不生成派生指纹。

### capabilityAndErrorRules [能力与错误精确规则]

P025一项API一条name=Owner.method；category=null返回全部25项描述（仍受maxItems截断）。硬件API按类别，System/Runtime/Machine/Firmware/Environment/Process/Identifier/Capability归OTHER。available仅指当前Provider实现/宿主能力，不证明授权或设备存在；静态描述不得触发敏感探测，不以空表掩盖未实现。

顶层 status 复用 `errors.json`（-1 指针/-9 缺权/-2 参数/-3 容量/-4 未初始化/-5 不支持/-6 耗尽/-7 忙/-8 超时/-999 内部）。selector 部分成功返子集+issue+PARTIAL，全败按 `-9>-6>-999>-8>-7>-5` 选顶层码。

FieldIssue固定映射：UNSUPPORTED=-5/WARNING；PERMISSION_REQUIRED或REDACTED=-9/WARNING；INVALID_SOURCE=-999/ERROR；OS_ERROR仅配-6/-7/-8/-999及ERROR；PARTIAL配0/INFO（截断）或-5/WARNING（拓扑降级）。STALE_REJECTED在无缓存首版不发。字段INVALID_SOURCE允许顶层成功+PARTIAL，不能与顶层不可恢复故障混为一谈。普通maxItems截断成功。

### identifierSources [标识来源]

ANDROID_ID：Android Settings.Secure.ANDROID_ID；签名key、user、device作用域，factory reset或签名key变化可重置；仅Android，其他宿主NOT_SUPPORTED。
APPLE_IDFV：Apple UIDevice.identifierForVendor；vendor作用域；同vendor全部app删除后重装可能变化且短时可nil；仅iOS/iPadOS，其他宿主NOT_SUPPORTED。
OS_MACHINE_ID：Windows MachineGuid、Linux /etc/machine-id；按OS安装/系统语义，可因重装/策略变化；macOS、iOS、Android不符合对应语义时NOT_SUPPORTED，不塞硬件UUID。
SYSTEM_SERIAL：Windows/SMBIOS Type 1、Linux product_serial、macOS IOPlatformSerialNumber；仅公开且获授权桌面/服务器Provider，移动/沙箱可NOT_SUPPORTED。
MAINBOARD_SERIAL：SMBIOS Type 2、Linux board_serial；macOS/mobile不保证，缺接口NOT_SUPPORTED，不回退SYSTEM_SERIAL。
DISK_SERIAL：Windows storage query、Linux sysfs、macOS IOKit；按物理/虚拟磁盘设备作用域，权限/沙箱不足PERMISSION_DENIED/NOT_SUPPORTED。
NETWORK_MAC：当前adapter assigned MAC，可能为本地随机地址，不是永久地址；仅P024敏感授权提供，P011不提供。任何kind不fallback到另一个kind、hash或组合指纹。kind支持但无设备时列表为空；支持但字段不可见时value=null并写issue。全零/厂家默认占位值无效，value=null、code=OFSN_ERR_INTERNAL、reason=INVALID_SOURCE。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 条件 | 状态 |
|---|---|---|
| 文档 | 明细与父规格一致 | 本轮编制 |
| 实施 | 总计划G0依赖项满足后分批执行 | P005/P006/P025已有本机候选链，其余20项待执行；G0整体未关闭 |
| 验收 | 对应真机与完整交付证据 | P006/P025本机局部证据完成；非Windows真实宿主、platform浏览器及移动准入待执行 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

缺环境必须blocked；框架或权限无法表达的契约必须先停止freeze并修订，不由实现者补SDK、降低门槛或制造通过。文档版本不是产品发布版本。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/detail-source: 本页是父规格指定的唯一明细，API和验收ID必须精确同步; bind=feature/details
- policy/no-false-green: 未执行的代码/命令不得把文档审计当运行验收；P006/P025已有明确本机局部证据，不能外推为全平台验收; bind=feature/details

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/details: partial: P005/P006/P025已有本机实现链；P005闭集架构、WASM-5、聚合降级、uint64与未知字段已进入契约/核心验收，P025覆盖固定25项、过滤、截断、null、授权优先级及隔离C++/TS消费者，P003、P004及P007—P024共20项仍待实施; type=code; files=ofsl/dsl/modules/platform/platform.ofsl.ts,cpp/core/platform,cpp/pal/platform; tests=tests/modules/platform/platformApiContract.test.mjs,tests/modules/platform/cpuListCore.test.mjs,tests/platform/cpuListPalContract.test.mjs,docs/platform/plan/0003-platform-v2-acceptance-details-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/p005-cpu-list-details-20260908: pending: P005 Windows C++ source-free receipt通过，Chromium/WebKit TS/WASM通过且WASM CPU返回-5；8行同一候选聚合为3 pass/5 blocked，Firefox因启动崩溃blocked，Linux/macOS/Android/iOS因当前宿主不可用blocked。架构闭集严格为`X86`/`X64`/`ARM`/`ARM64`/`RISCV64`/`LOONGARCH64`/`UNKNOWN`；最新P005 focused 27 pass/0 fail/1环境条件skip，full CI 28/28阶段通过，max/max+1预算仍等待G0批准; covers=policy/detail-source,policy/no-false-green; reviewed=Codex; datetime=2026-09-08T17:15:00+08:00
- test/p025-capability-list-details-20260908: pass: P025完成真实生成、Windows Native/WASM、2.1.0候选pack/materialize及隔离C++/TS消费；platform matrix 39/39、focused 37/37、审查修复回归11/11、full CI 27 stages（983.3s，exit0）；复用OFSTD canonical JSON与既有PAL/CMake/profile入口，但256节点预算仍待G0维护者确认; covers=policy/detail-source,policy/no-false-green; reviewed=Codex; datetime=2026-09-08T10:25:52+08:00
- test/p006-ram-info-details-20260908: pass: P006实现链、pack/materialize及隔离C++/TS消费者完成；复用OFSTD canonical JSON，optional uint64大于2^53与null独立fixture，matrix 25/25、`ci:fast` 16/16；Windows真实来源为`EnumPageFilesW`、`GlobalMemoryStatusEx`、`GetPhysicallyInstalledSystemMemory`，其他宿主仅静态合同；full CI 27/27、952.3s、exit0，crypto matrix 150/150、OFSTD Native/WASM各102 vectors且0 skip；仅证明回归，不等于required宿主矩阵; covers=policy/detail-source,policy/no-false-green; reviewed=Codex; datetime=2026-09-08T09:00:00+08:00
- test/details-runtime: pending: P003、P004及P007—P024共20项、非Windows真实宿主、platform三浏览器和移动准入的实现及测试命令仍待运行；不得以P005/P006/P025局部证据替代; covers=policy/detail-source,policy/no-false-green; reviewed=Codex; datetime=2026-09-07T16:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

P005/P006/P025 保留历史本机局部验收记录；依 `RFC-0053`/`RFC-0057`/`RFC-0061`，`P003`–`P011`/`P017`/`P018`/`P024` 归 `hardware`、`P012`–`P016` 归 `hardware_peripherals`、指纹归 `device_identity`，`platform` 增 `P019` 并以脱敏 `ProcessInfo` 收口 `P022`/`P023`。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持历史局部证据完好，明确 `P001`–`P025` 全量归属（含 `P018 -> hardware`、`P012`–`P016 -> hardware_peripherals` 及 `P019`/`P022`/`P023` 收口），不将局部证据外推为全平台结论。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

P005/P006/P025已有链路、pack/materialize和隔离消费者局部证据；P005 Windows C++、Chromium/WebKit通过，8行同一候选聚合为3 pass/5 blocked，Firefox与Linux/macOS/Android/iOS保持blocked；最新P005 focused 27 pass/0 fail/1环境条件skip，`ci:tooling` 19/19、`ci:fast` 16/16与full CI 28/28阶段通过，但不等于required宿主矩阵全通过，G0、其余20项、移动准入及release仍未完成。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.7 | 2026-12-26 | 衔接 accepted `RFC-0061`/`Plan0016`：登记 `P012`–`P016` 归 `hardware_peripherals`（`70000`）、`P018 Battery.list` 归 `hardware`（`hardware.power.read`）及 `platform` 增 `P019`/脱敏 `ProcessInfo` 收口 `P022`/`P023`（禁全量 `argv`），保留全部历史证据且控于 <=39.5 KB。
- 1.6 | 2026-12-24 | 衔接 `RFC-0053`/`RFC-0057` 与 `Plan0013`：修复历史 PlanV1 Gate 阻塞项并明确 `P003`/`P004`/`P007`–`P011`/`P024`（及 `P005`/`P006`/`P017`）迁入 `@openfsn/ofsl-hardware` 与 `@openfsn/ofsl-device-identity`，压降至 <=40 KB 且完整保留历史证据与 featureList/acceptanceRecords 结构。
- 1.5 | 2026-09-28 | 对齐RFC-0028：25项同一 cSymbol 条件 auth；删除双入口/default context 语义。
- 1.0–1.4 | 2026-09-07–2026-09-08 | 历史归档：初版明细附件、审计补齐逻辑类型/预算、以及 P005/P006/P025 本机双轨、pack/materialize、隔离消费者与 full CI 局部证据同步（完整明细留存 git 历史与上方 acceptanceRecords）。
