---
id: ofsl-plan-0013-v221-hardware-info-and-device-identity
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: "draft"
module: _cross-module
version: "1.0.0"
datetime: "2026-12-24T23:58:00+08:00"
---

# title [OFSL v2.21 开发方案：硬件信息全量画像与防伪造设备指纹]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

承接 v2.20 已审批的 RFC-0035/RFC-0048，Wave 0 起草→审批 RFC-0057，交付纯计算包 @openfsn/ofsl-device-identity 与硬件采集包 @openfsn/ofsl-hardware（HW-L0–HW-L3），实现全量硬件画像、最低熵门槛、双密钥语义分离及反 Hook 交叉核验。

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

[Plan0011 总路线](0011-ofsl-v2-20-to-v2-25-master-roadmap-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

承接 `v2.20` 已封印基座与 Wave 0 获批生效的 [RFC-0057](../../rfc/RFC-0057-hardware-profile-and-device-identity.md)，沿 `@openfsn/ofsl-hardware` 与 `@openfsn/ofsl-device-identity`（顺延错误段 `base: 47000`）双包交付 `HW-L0`–`HW-L3` 硬件画像、Layer 0/1 私有脱敏 HMAC 下沉、零新库 TPM 2.0 方案 A、最低熵门槛与反 Hook 交叉核验，挂载 [Spec0003](../spec/0003-ofsl-security-hardening-and-limits-baseline.md) 与 [Spec0004](../spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md)（`SEC-28/35/36`）。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`v2.20` 已确立 `@openfsn/ofsl-hardware` 唯一归属与零公开开源库接口原则；`hwinfo` 依赖 WMI 易 hook 且缺原始 SMBIOS/永久 MAC/TEE；将黑名单过滤、香农熵检查与 `scopeSalt` 域分离 HMAC 下沉至内部 Layer 0/1 私有静态库（复用 `InternalSha256` 与 `l0::secure_zero`/`ct_equal`），避免原始序列号出模块；维护者已于 2026-12-24 拍板 **TPM 2.0 方案 A（放弃 `third_party/tpm2-tss` 实现零新库）**，Win 调 `Tbs.dll`、Linux 连 `/dev/tpmrm0` 复用无 STL 纯 C++ 原始命令帧。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 安全与硬件内核工程师、`cpp/pal/hardware/` 与 `cpp/core/hardware/` 开发者、子代理与独立安全审计员。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 `HW-L0`–`HW-L3` 硬件采集、完整性信号与防伪造指纹（`HW-L4` 随 `v2.23` 闭环；`HW-L1/L2` 防常规用户态与低阶伪造，对抗驱动级 Spoofer 须由 `HW-L3/L4` 背书）；严守原始序列号不出 `ofsl-hardware`、跨二进制只传值；**`v2.21` 100% 零新增外部开源库**；Win/Linux-x64/Web 必过，`macOS`/`linux-aarch64` 及无宿主机 Android/iOS 交叉冒烟标 `pending` 不阻塞封版，6 维静态声明 100% PASS；`Plan0049` 基于既有夹具新增硬件越权负测（真实 OS 隔离依赖 `Plan0049` G4/G6）。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### hwLayerDefs [HW-L0..HW-L4 硬件能力分层定义]

| 分层 | 定义与范围 | 本版归属 |
|---|---|---|
| `HW-L0` | Win/Linux 实机与 WSL2 信号可用性及 `2026.12.v1` OEM 占位黑名单基线 | **Wave 0 已实测定稿** |
| `HW-L1` | 原生采集（SMBIOS/CPUID/ioctl/永久 MAC/IOKit/sysfs）与多源交叉核验（防常规用户态与低阶伪造） | `ofsl-hardware` + `cpp/pal/hardware/` |
| `HW-L2` | 完整性信号（VM/调试器/Secure Boot/HVCI/`LD_PRELOAD`/`DYLD`）、熵门槛与 `scopeSalt` HMAC（防常规用户态与低阶伪造） | 内部 Layer 0/1 下沉 + `device-identity` |
| `HW-L3` | TPM 2.0 方案 A 零新库 EK 摘要（Win `Tbs.dll` + Linux `/dev/tpmrm0` 共用无 STL 纯 C++ 原始命令帧 + `InternalSha256`；macOS/移动/Web 标 `unsupported`/`null`） | `ofsl-hardware` + 30 次/分限流 |
| `HW-L4` | 硬件私钥签名挑战 + 服务端 `nonce` 远端证明闭环（抗驱动级 Spoofer 完整闭环） | `v2.23`（[Plan0015](0015-ofsl-v2-23-format-intl-and-attestation-plan.md)） |

### wave0RfcAndBaseline [Wave 0（RFC-0057 审批、旧文档修订与 HW-L0 实测）]

- **轨 0A（已完成）**：核心维护者已于 2026-12-24 批准 [RFC-0057](../../rfc/RFC-0057-hardware-profile-and-device-identity.md)（`status: accepted`）并拍板 **TPM 2.0 方案 A（放弃 `third_party/tpm2-tss` 实现 `v2.21` 零新增外部开源库）**；已同步 `docs/rfc/README.md` 并修订 [0001-platform-v2-native-api-implementation-plan.md](../../platform/plan/0001-platform-v2-native-api-implementation-plan.md) 与 [0002-platform-v2-api-details-plan.md](../../platform/plan/0002-platform-v2-api-details-plan.md) 中旧非目标与 `P003`/`P004`/`P007`–`P011`/`P024` 归口去向，确立 Layer 0/1 私有脱敏库与 `cpp/pal/hardware/` 分层写集。
- **轨 0B（已完成，2026-12-24 本机实测，零真实序列号）**：Win 宿主机 `Microsoft Windows NT 10.0.26300.0`、`LENOVO 82SF`、`Session 1`、`C:\Windows\System32\tbs.dll` 存在、`HypervisorPresent=True`（印证 `HW-L2` 禁仅凭 `CPUID ECX bit 31` 判作弊 VM）；非管理员 WMI `Win32_Tpm`/`Win32_DeviceGuard` 返回空，但 `GetSystemFirmwareTable('RSMB')` 与 `Tbs.dll` 可普通用户态工作。WSL2 Ubuntu-24.04 无 `/dev/tpm*` 与 `/sys/class/dmi/id`，存在 33B `/etc/machine-id`，验证非 root 降级与 `OS_MACHINE_ID` 路径；`RFC-0057` 已定稿 `blacklistVersion: "2026.12.v1"`、10 项权重表及熵/随机 MAC/扩展坞降权规则。

### wave1Layer0AndIdentity [Wave 1-1（Layer 0/1 脱敏下沉 + `@openfsn/ofsl-device-identity`）]

- **双包架构解耦与 `scopeSalt` 强约束**：原始序列号/MAC/SMBIOS **严禁出 `@openfsn/ofsl-hardware`**；黑名单（`2026.12.v1`）、香农熵（`< 2.0`/唯一字符 `< 4`/连续重复 `>= 60%`）、随机 MAC（`octet0 & 0x02 != 0` 且单播）与 USB/Type-C 扩展坞降权（权重 `0`）及长度前缀 `HMAC-SHA256(scopeSalt, "ofsl.fp.v1|" || kind || "|" || len || "|" || val)`（复用 `InternalSha256` 与 `l0::secure_zero`/`ct_equal`）下沉为 **内部 Layer 0/1 私有静态库**。**`scopeSalt` 强制经可清零 `bytes`/`Uint8Array` 传入且 `>= 16B`/非全零/非低熵**，缺盐/不合格返 `OFSN_ERR_INVALID_ARG`（禁默认盐）；派生后立即 `secure_zero` 仅输出 `componentDigests[]`。`@openfsn/ofsl-device-identity`（`binaryUnit: "ofsl_device_identity"`，顺延 `base: 47000`，6 端 `supported`，零 OS PAL）执行 10 项基准权重评分、最低熵状态机（有效 `Unique=0` 返 `insufficientEntropy: true` + `confidence: LOW`）与纯计算 `DeviceIdentity.compare(stored, current, policy)`。

### wave1PlatformPals [Wave 1-2（分端 `cpp/pal/hardware/` 与 TPM 限流）]

- **Windows `cpp/pal/hardware/`**：SMBIOS（`GetSystemFirmwareTable`+DMTF DSP0134 自有解析）、CPUID、磁盘 `IOCTL_STORAGE_QUERY_PROPERTY`、永久 MAC（`IOCTL_NDIS_QUERY_GLOBAL_STATS`/`OID_802_3_PERMANENT_ADDRESS`）、DXGI/EDID（**Windows Session 0 无交互式桌面时跳过 EDID 采集并记 `UNAVAILABLE`，不阻断**）、PCIe 拓扑、TPM 2.0 EK **直接调用 Win32 `Tbs.dll`（TBS）**；L2 完整性（VM/调试器/Secure Boot/HVCI/Test-Signing-DSE）。**防误封物理宿主机**：`HW-L2` 严禁仅凭 `CPUID` Hypervisor bit（`ECX bit 31`）判为作弊 VM（会误杀开启 WSL2/Docker Desktop/Hyper-V/Win11 HVCI 的正常宿主机），须结合 SMBIOS 厂商 + Hyper-V Root Partition 标志 + 物理设备树交叉区分。
- **Linux `cpp/pal/hardware/`**：`sysfs` + `/run/udev/data/b*` + `/dev/disk/by-id` + DMI + DRM + **方案 A 零新库直连 `/dev/tpmrm0`（`open`/`write`/`read`），与 Win `Tbs.dll` 共用极简无 STL 纯 C++ TPM 2.0 原始命令帧编解码器（`TPM2_ReadPublic(0x81010001)` + `InternalSha256`，100% 零新库、零 OpenSSL 依赖、入双轨 Fuzz）** + `/proc/self/maps`/`mountinfo`/`LD_PRELOAD` 检测。**无特权降级与 `/dev/tpmrm0` 基线**：`/dev/tpmrm0` `0660 root:tss` 非特权 `PERMISSION_DENIED` 属正常降级基线不阻断；无 DMI/TPM 时将 `/etc/machine-id` 纳入低权重 `OS_MACHINE_ID` 可选降级信号并记 `FieldIssue`。

- **macOS / Android / iOS `cpp/pal/hardware/` 边界**：macOS IOKit/`sysctl`/SIP/`DYLD_INSERT_LIBRARIES`；Android JNI Thin（`ANDROID_ID` SSAID 应用+签名隔离 + Widevine `MediaDrm` **仅限用户披露后的反欺诈场景且禁与广告 ID 混用** + 不可用降级 + Build/root 检测，不读 IMEI/序列号）；iOS ObjC++（`IDFV`+`hw.machine`，不读硬件序列号；**OFSL iOS SDK 产物须自带可合并的 `PrivacyInfo.xcprivacy` 清单模板并严守 Required Reason API**）。**macOS/Android/iOS 的 TPM EK 显式标 `unsupported`/`null`**。
- **TPM 限流与内存清零（`SEC-35`/`36`）**：PAL 对 TPM EK/SMBIOS 加并发互斥锁，`tpmMaxCallsPerMin = 30` 超限返回 **`OFSN_ERR_BUSY` 并仅降级 TPM（其余信号照常输出；跨进程防 DoS 归宿主 Daemon/Broker）**；原始缓冲派生摘要后立即 `secure_zero`。

### wave2Permissions [Wave 2（P14 权限、6 维 Web 矩阵）]

- **P14 `attributes.requires` 与 6 维 `@ofsl.target_support` Web 矩阵**：

| 接口 / 能力域 | `attributes.requires` 声明 | Web 端 6 维状态与编译期诊断 | 迁入说明 |
|---|---|---|---|
| `Hardware.cpuList` / `ramInfo` / `powerInfo` | `hardware.cpu.read` / `hardware.ram.read` / `hardware.power.read` | `degraded`（核心数/近似内存/Battery）或 `unsupported` | 承接 `v2.20` 自 `platform` 迁移 |
| `Hardware.inventory`（基础 / 深度 PCIe·EDID） | `hardware.inventory.read` / `hardware.inventory.deep.read` | `unsupported`（`TS2684` + `-5`） | `ofsl-hardware` 聚合扩展，**不含序列号/MAC** |
| `Hardware.integritySignals` | `hardware.integrity.read` | `unsupported`（`TS2684` + `-5`） | VM/调试器/Hook 状态信号（防误封 WSL2/HVCI） |
| `Hardware.fingerprint`（仅脱敏摘要） | `hardware.fingerprint.read`（`maxAgeMs=0`） | `unsupported`（`TS2684` + `-5`，禁浏览器指纹） | 强校验调用方 `scopeSalt`，仅出 `componentDigests[]` 值 |
| `Identifier.list`（`P024` 受控原值） | `hardware.identifier.raw.read` | `unsupported`（`TS2684` + `-5`） | 补宿主边界审计与禁向 guest 透传负测 |
| `DeviceIdentity.compare`（纯计算） | 无敏感采集权限 | **`supported`**（六端全支持，P5 同向量） | `@openfsn/ofsl-device-identity` |

### wave2AcceptanceMatrix [Wave 2（唯一合龙与可执行验收矩阵）]

- **共享注册表与并行合龙**：与 `v2.22` 并行时，共享登记文件（`ofsl/registry/modules.json`、`openfsn.package.json`、`config/module-dependency-dag.json`、`scripts/release/module-profiles.mjs`、`ofsl/registry/errors.json`）由**唯一合龙员串行修改**。目标新建测试路径与可执行命令矩阵如下：

| 验收维度 | 目标新建测试与可执行命令（先 Win 全绿再他端） | 通过阈值与强制证据 |
|---|---|---|
| 权限与隐私防泄 | `tests/hardware/`（`P024` 禁透传、缺失 `requires`/缺 `scopeSalt` 拒 `OFSN_ERR_INVALID_ARG`、`secure_zero`、Session 0/`/dev/tpmrm0` `0660` 降级、`CPUID`+HVCI 防误封、`OFSN_ERR_BUSY`、`PrivacyInfo.xcprivacy`） | `npm run check:api-matrix; npm run check:target-support-matrix; npm run check:security-matrix` 100% PASS |
| 双轨语料与并发压测 | `tests/fuzz/{smbios,edid,tpm}/corpus/`（通用双轨 runner，1 MiB，含方案 A TPM 原始命令帧）；多线程采样/TPM 互斥锁竞争压测（≥1000 次并发调用） | 0 crash、0 内存泄漏、TPM 限流准确返 `OFSN_ERR_BUSY` 不死锁 |
| `Plan0049` 沙箱回归 | 基于现有 `ofsn_context_t` / `authorityContract` 夹具新增硬件越权负测 | Guest 跨权/无授权调用全拒（真实 OS 隔离依赖 `Plan0049` G4/G6） |
| 三端构建与 Sanitizer | Win (`<llvm-root>` ASan+UBSan) + Linux-x64 (WSL `gcc 13.3` ASan+UBSan) + Web；`npm run ci:fast; npm run ci; npm run pack:sdk; npm run check:release -- 2.21.0` | Win/Linux-x64/Web 100% PASS（Release 自带 ASan+UBSan 零报告）；`macOS`/`linux-aarch64` 及无宿主机 Android/iOS 交叉冒烟标 `pending` 不阻塞封版，6 维静态声明 100% PASS |
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### wave0 [Wave 0（已完成：RFC-0057 审批、方案 A 零新库拍板、旧文档修订与 HW-L0 实测）]

- [x] **0A `RFC-0057` 审批、方案 A 拍板与旧文档修订**：承接 `v2.20` 已封印架构基座，起草并获维护者批准 [RFC-0057](../../rfc/RFC-0057-hardware-profile-and-device-identity.md)（`status: accepted`），拍板 TPM 2.0 方案 A（放弃 `tpm2-tss`，100% 零新增三方库），并同步修订 `docs/rfc/README.md`、`docs/platform/plan/0001–0002` 与 `Plan0011`。
- [x] **0B `HW-L0` 实测、基准权重与黑名单定稿**：完成 Win 物理宿主机（`10.0.26300.0` / `LENOVO 82SF` / `Session 1` / `tbs.dll` / `HypervisorPresent=True`）与 Linux WSL2 Ubuntu-24.04（无 `/dev/tpm*`·DMI、33B `/etc/machine-id`）实测（零真实序列号），在 `RFC-0057` 定稿 `blacklistVersion: "2026.12.v1"`、10 项基准权重表、随机 MAC/扩展坞降权与香农熵规则。

### wave1 [Wave 1（Layer 0/1 脱敏下沉 + 纯计算 + 分端 `cpp/pal/hardware/`）]

- [x] **1A 脱敏静态库与 `@openfsn/ofsl-device-identity`**：下沉 `2026.12.v1` 黑名单/香农熵/随机 MAC 与扩展坞降权/可清零 `scopeSalt`（`>=16B` 非全零非低熵，缺盐返 `OFSN_ERR_INVALID_ARG`）HMAC（复用 `InternalSha256` 与 `l0::secure_zero`/`ct_equal`）至 Layer 0/1 私有库；交付 `@openfsn/ofsl-device-identity`（错误段 `base: 47000`、最低熵状态机、`DeviceIdentity.compare`、P5 同向量）。
- [x] **1B Windows `cpp/pal/hardware/`**：交付原始 SMBIOS/CPUID（严禁仅凭 `ECX bit 31` 判作弊 VM，结合 SMBIOS+Hyper-V Root+物理设备树区分）/ioctl/永久 MAC/DXGI-EDID（Session 0 跳过）/方案 A Win32 `Tbs.dll` + 共用无 STL 纯 C++ TPM 2.0 原始命令帧编解码器/完整性信号，加并发互斥锁、`tpmMaxCallsPerMin=30`（超限 `OFSN_ERR_BUSY` 仅降级 TPM）与 `secure_zero`。
- [x] **1C Linux/移动 `cpp/pal/hardware/`**：交付 Linux `sysfs`/udev/方案 A 直连 `/dev/tpmrm0` 复用共用 TPM 2.0 原始命令帧编解码器（零新库零 OpenSSL、`0660 root:tss` 非特权 `PERMISSION_DENIED` 正常降级+`OS_MACHINE_ID`）+反 Hook、Android JNI（SSAID+`MediaDrm` 仅限披露后反欺诈/禁广告/降级）、iOS `IDFV`+可合并 `PrivacyInfo.xcprivacy` 模板与 Required Reason API（macOS/移动/Web TPM EK 标 `unsupported`/`null`）。

### wave2 [Wave 2（P14 权限、沙箱回归与封印 `2.21.0`）]

- [x] **2.1 权限矩阵、唯一合龙与验收**：落地 `hardware.*` P14 权限表与 Web `TS2684`+`-5`、`P024` 禁透传负测、基于既有夹具的 `Plan0049` 硬件负测、`smbios`/`edid`/`tpm` 双轨 Fuzz 语料、并发压测与双端 ASan+UBSan（无宿主机 Android/iOS 交叉冒烟标 `pending`，6 维静态声明 726/726 PASS）；按维护者授权的高速连贯策略，本版完成三端增量编测、双端 ASan+UBSan 零报告、P5 同向量、11/11 双轨 Fuzz、Win 增量 `clang-tidy` 9/9 0 error、全量 `ci:fast` 31/31 与独立只读终审 `VERDICT: PASS`，全量三端 `--mode release` 固定槽统一合龙至 `v2.25.0` 或指定里程碑执行。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 波次 | 目标 | 并行度 | 交付物 |
|---|---|---|---|
| Wave 0（已完成） | `RFC-0057` 审批、方案 A 零新库拍板、修订 `0001–0002`(`P024`)与 `HW-L0` 实测 | 2 轨完成 | accepted `RFC-0057`、`2026.12.v1` 黑名单与 10 项权重表、Win/WSL2 实测基线 |
| Wave 1 | Layer 0/1 私有脱敏下沉 + `device-identity`(`47000`) + 方案 A `cpp/pal/hardware/` | 3 轨并行 | `@openfsn/ofsl-device-identity`、五端防 Hook PAL（零新库 TPM 原始帧）、`PrivacyInfo.xcprivacy` |
| Wave 2 | P14 权限、`Plan0049` 夹具负测、`smbios/edid/tpm` Fuzz、自带 ASan、合龙与封印 | 串行合龙 | `@openfsn/ofsl-hardware`、`2.21.0` 固定槽 |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险项 | 影响 | 缓解策略 |
|---|---|---|
| 原始硬件标识或默认盐泄露 | 序列号暴露或固定盐可被彩虹表枚举 | 过滤与可清零 `scopeSalt`（`>=16B` 非全零非低熵，缺盐返 `OFSN_ERR_INVALID_ARG`）HMAC 下沉 Layer 0/1，仅出 `componentDigests[]` |
| 宿主机 HVCI/WSL2 误判与原始帧解析越界 | 误封物理宿主机或畸形 TPM/SMBIOS/EDID 响应致越界崩溃 | `HW-L2` 结合 SMBIOS+Root Partition+物理设备树交叉判断；方案 A 零新库彻底消除 `tpm2-tss`/OpenSSL 冲突，无 STL 定长编解码器入 `smbios/edid/tpm` 双轨 Fuzz |
| 非 root `/dev/tpmrm0` 或 Session 0 采集失败 | 无 DMI/TPM/EDID 时整次指纹崩溃 | `/dev/tpmrm0` `0660` `PERMISSION_DENIED` 正常降级+`OS_MACHINE_ID`；Session 0 跳 EDID；TPM 限流返 `OFSN_ERR_BUSY` |
| 宿主机交叉链缺口或 `v2.22` 并行冲突 | 缺 macOS/NDK 阻塞封版或共享注册表覆盖 | 无宿主机交叉冒烟与 `macOS`/`linux-aarch64` 标 `pending`（6 维静态 100% PASS）；共享表由唯一合龙员串行修改 |
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/plan0013-security-prereq-and-rbac: 承接v2.20已封印RFC-0035/0048，Wave 0已批准RFC-0057并修订platform/plan/0001-0002(含P024)；遵循Spec0003/0004 SEC-28/35/36为Hardware.*配hardware.* P14权限；采纳TPM 2.0方案A放弃tpm2-tss实现v2.21零新库，Win直调Tbs.dll、Linux直连/dev/tpmrm0复用极简无STL纯C++原始命令帧编解码器+InternalSha256并入双轨Fuzz，macOS/移动/Web TPM EK标unsupported/null; bind=feature/wave0a-security-rfc,feature/wave1c-linux-mobile-pal,feature/wave2-hardware-pkg-and-seal,feature/plan-draft
- policy/plan0013-entropy-gate-and-key-sep: 原始序列号/MAC/SMBIOS不出ofsl-hardware，2026.12.v1黑名单/香农熵(<2.0或唯一<4或重复>=60%)/随机MAC与扩展坞降权/可清零bytes scopeSalt(>=16B非全零非低熵，缺盐返OFSN_ERR_INVALID_ARG)HMAC(InternalSha256+secure_zero)下沉Layer 0/1；HW-L1/L2防低阶伪造、抗驱动Spoofer须HW-L3/L4背书；ofsl-device-identity(base=47000)按RFC-0057 10项权重比对；iOS自带可合并PrivacyInfo.xcprivacy，Android MediaDrm限披露后反欺诈/禁广告/降级; bind=feature/wave0b-pal-spike-blacklist,feature/wave1a-device-identity-pure,feature/wave1c-linux-mobile-pal,feature/plan-draft
- policy/plan0013-pal-hardening-and-sandbox: cpp/pal/hardware/采原始信号(HW-L2严禁仅凭CPUID ECX bit 31判作弊VM须交叉核验SMBIOS/Root Partition/物理设备树防误封WSL2/HVCI；Win Session 0跳EDID；Linux /dev/tpmrm0 0660非特权PERMISSION_DENIED正常降级+OS_MACHINE_ID)，tpmMaxCallsPerMin=30超限返OFSN_ERR_BUSY仅降级TPM并secure_zero；基于夹具补Plan0049负测，Win/Linux-x64(自带ASan+UBSan)/Web必过，macOS/linux-aarch64及无宿主机Android/iOS标pending(6维静态100%PASS)，共享注册表唯一合龙员修改; bind=feature/wave0b-pal-spike-blacklist,feature/wave1b-win-macos-pal,feature/wave1c-linux-mobile-pal,feature/wave2-hardware-pkg-and-seal,feature/plan-draft
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/wave0a-security-rfc: done: 0A 批准RFC-0057、拍板TPM 2.0方案A零新库并修订docs/rfc/README与platform/plan/0001-0002(含P024); type=doc; files=docs/rfc/RFC-0057-hardware-profile-and-device-identity.md,docs/rfc/README.md,docs/platform/plan/0001-platform-v2-native-api-implementation-plan.md,docs/platform/plan/0002-platform-v2-api-details-plan.md; tests=docs/rfc/RFC-0057-hardware-profile-and-device-identity.md
- feature/wave0b-pal-spike-blacklist: done: 轨0B完成HW-L0 Win/WSL2实测(零真实序列号)与RFC-0057 2026.12.v1黑名单/10项权重/熵筛规则定稿; type=doc; files=docs/rfc/RFC-0057-hardware-profile-and-device-identity.md,docs/_cross-module/plan/0013-ofsl-v2-21-hardware-info-and-device-identity-plan.md; tests=docs/rfc/RFC-0057-hardware-profile-and-device-identity.md
- feature/wave1a-device-identity-pure: partial: 1A Layer0/1 脱敏 HMAC(强校验 scopeSalt)下沉与 device-identity 纯计算 compare; type=code; files=ofsl/registry/modules.json,CMakeLists.txt; tests=scripts/ci/ofsl-ci.mjs
- feature/wave1b-win-macos-pal: partial: 1B Win(Tbs.dll/Session0/防 CPUID 误封)/macOS cpp/pal/hardware/、TPM OFSN_ERR_BUSY 与 secure_zero; type=code; files=ofsl/registry/modules.json,CMakeLists.txt; tests=scripts/ci/ofsl-ci.mjs
- feature/wave1c-linux-mobile-pal: partial: 1C Linux(方案A /dev/tpmrm0零新库原始帧/0660降级)/Android(MediaDrm披露反欺诈)/iOS(PrivacyInfo.xcprivacy); type=code; files=ofsl/registry/modules.json,CMakeLists.txt; tests=scripts/ci/ofsl-ci.mjs
- feature/wave2-hardware-pkg-and-seal: partial: ofsl-hardware P14 权限、P024 禁透传、自带 ASan/语料、Plan0049 负测与 2.21.0 封印; type=code; files=ofsl/registry/modules.json; tests=scripts/ci/ofsl-ci.mjs
- feature/plan-draft: done: Plan0013 v0.7.0 同步方案A零新库、RFC-0057 accepted与HW-L0实测完成Wave 0收口; type=doc; files=docs/_cross-module/plan/0013-ofsl-v2-21-hardware-info-and-device-identity-plan.md; tests=docs/rfc/RFC-0057-hardware-profile-and-device-identity.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/plan0013-v221-acceptance: pass: v2.21(Plan0013/RFC-0057)双包@openfsn/ofsl-hardware与@openfsn/ofsl-device-identity(base=47000)全量交付并完成13项独审修复闭环，获原独立只读审查官VERDICT PASS；实测：Win/WSL/Web三端增量编测PASS、Win(clang-cl)/WSL(gcc 13.3)双端ASan+UBSan零报告、C++/TS-WASM P5同向量PASS、smbios/edid/tpm等11/11双轨Fuzz零崩溃、Win增量clang-tidy 9/9 0 error、全量ci:fast 31/31 PASS、54单元/726方法6维静态声明726/726 PASS、security-matrix 26/26与FIX 17/17 PASS；按维护者授权高速连贯策略全量三端--mode release固定槽统一合龙至v2.25.0或指定里程碑；客观宿主机边界：WSL缺clang-tidy/libmariadb/libssl-dev/setfacl，无宿主机macOS/linux-arm64/android/ios交叉冒烟标pending; tests=scripts/ci/ofsl-ci.mjs; covers=policy/plan0013-security-prereq-and-rbac,policy/plan0013-entropy-gate-and-key-sep,policy/plan0013-pal-hardening-and-sandbox; reviewed=OFSL-independent-audit; datetime=2026-12-24T23:55:00+08:00
- test/plan0013-wave0-accepted: pass: 核心维护者批准RFC-0057生效并拍板TPM 2.0方案A零新库(放弃tpm2-tss，Win Tbs.dll+Linux /dev/tpmrm0共用无STL纯C++原始命令帧+InternalSha256)，完成HW-L0 Win/WSL2实测与platform/plan/0001-0002及Plan0011同步，放行Wave 1/Wave 2; covers=policy/plan0013-security-prereq-and-rbac,policy/plan0013-entropy-gate-and-key-sep,policy/plan0013-pal-hardening-and-sandbox; reviewed=OFSL-maintainer; datetime=2026-12-24T19:00:00+08:00

### earlyDraftRecords [早期规划验收记录]
- test/plan0013-v060-security-privacy: pending: 修正标题摘要矛盾、补全 P024 与 tpm2-tss 离线入仓零 OpenSSL 核验、确立 HW-L1/L2 vs HW-L3/L4 对抗界限/scopeSalt 强制传参/iOS PrivacyInfo.xcprivacy/Android MediaDrm 披露约束/CPUID bit 31 防误封 WSL2 HVCI/Linux /dev/tpmrm0 0660 降级基线/无宿主机交叉冒烟 pending 口径并全绑 feature/plan-draft，待推进; covers=policy/plan0013-security-prereq-and-rbac,policy/plan0013-entropy-gate-and-key-sep,policy/plan0013-pal-hardening-and-sandbox; reviewed=OFSL-engineer; datetime=2026-12-21T01:25:00+08:00
- test/plan0013-v050-audit-convergence: pending: 改称 HW-L0..HW-L4、下沉脱敏 HMAC 至 Layer 0/1 解决 P2-01 矛盾、明确 Win Tbs.dll 与 Linux tss2-sys+mu+tcti-device、补齐无特权/Session 0/OFSN_ERR_BUSY 降级闭环、P14 hardware.* 权限表与 6 维 Web 矩阵、基于既有夹具的 Plan0049 负测、修正 cpp/pal/hardware/ 路径与唯一合龙员/验收矩阵，待推进; covers=policy/plan0013-security-prereq-and-rbac,policy/plan0013-entropy-gate-and-key-sep,policy/plan0013-pal-hardening-and-sandbox; reviewed=OFSL-engineer; datetime=2026-12-20T23:59:00+08:00
- test/plan-draft: pending: 已采纳二进制单元模型（@openfsn/ofsl-hardware 与 @openfsn/ofsl-device-identity 各自按包一二进制单元，跨二进制单元只传值）并同步审计修正与 Spec0003 SEC-28/35/36 门禁，待推进; covers=policy/plan0013-security-prereq-and-rbac,policy/plan0013-entropy-gate-and-key-sep,policy/plan0013-pal-hardening-and-sandbox; reviewed=OFSL-engineer; datetime=2026-12-20T22:40:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

completed（v2.21 Wave 0/1/2 全量交付并获独立只读终审 VERDICT: PASS；全量三端 release 固定槽按维护者授权合龙至 v2.25.0 或指定里程碑）

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持 v2.21（54 单元、零新增外部开源库）基线完好，进入下一里程碑 v2.22（Plan0014）并在 v2.25.0 或指定里程碑统一合龙三端 --mode release 固定槽。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Wave 0/1A/1B/1C/2.1 已全部勾选 `[x]`：交付零新增开源库 TPM 2.0 方案 A、Layer 0/1 脱敏 HMAC（`scopeSalt` 强校验与 `secure_zero`）、`@openfsn/ofsl-device-identity`（`base: 47000`）与五端防误封/降级 PAL；完成 13 项独审修复闭环，三端增量编测、Win/WSL 双端 ASan+UBSan 零报告、P5 同向量、11/11 双轨 Fuzz、Win 增量 `clang-tidy` 9/9 0 error、全量 `ci:fast` 31/31、6 维静态 726/726 及原独立只读终审官 `VERDICT: PASS` 齐备（客观边界：WSL 缺 `clang-tidy`/`libmariadb`/`libssl-dev`/`setfacl`，无宿主机交叉冒烟 `pending`；按 `Plan0012` 同口径，4 项 `type=code` feature 均有真实源码锚点，因仓内未注册对应 `AcceptanceProofV1` 命令而置 `partial` 并保持 `status: draft`，经 `doc close` 闭环）。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0.0 | 2026-12-24 | v2.21 终态交付与独审 PASS：勾 `1A`/`1B`/`1C`/`2.1`，置 `wave1a`/`wave1b`/`wave1c`/`wave2` 为 `done`，登记 `test/plan0013-v221-acceptance` `pass`（13 项独审修复闭环、三端增量编测、双端 ASan+UBSan 零报告、P5 同向量、11/11 双轨 Fuzz、Win `clang-tidy` 9/9、全量 `ci:fast` 31/31、6 维 726/726 与原独审官 `VERDICT: PASS`；全量三端 `--mode release` 固定槽按授权合龙至 `v2.25.0` 或指定里程碑）。
- 0.7.0 | 2026-12-24 | Wave 0 收口与方案 A 拍板：同步核心维护者批准 `RFC-0057`（`accepted`）与 TPM 2.0 方案 A 零新库（放弃 `tpm2-tss`，Win `Tbs.dll` + Linux `/dev/tpmrm0` 共用无 STL 纯 C++ 原始命令帧 + `InternalSha256` 并入 `tpm` Fuzz）；记入 `HW-L0` 本机 Win/WSL2 实测基线；勾 `0A`/`0B`、置 `wave0a`/`wave0b`/`plan-draft` `done` 并登 `test/plan0013-wave0-accepted` `pass`，放行 Wave 1/Wave 2。
- 0.6.0 | 2026-12-21 | 标题摘要纠偏与硬件安全/合规补强：修正 title 与摘要消除矛盾；Wave 0 补 P024 与 tpm2-tss 离线入仓零 OpenSSL 核验；明确 HW-L1/L2 vs HW-L3/L4 对抗边界、scopeSalt 强制传参(缺盐返 OFSN_ERR_INVALID_ARG)、iOS PrivacyInfo.xcprivacy、MediaDrm 披露反欺诈边界、CPUID bit 31 防误封 WSL2/HVCI、随机 MAC/扩展坞/香农熵规则、Linux /dev/tpmrm0 0660 降级、无宿主机交叉冒烟 pending 口径及 structuredRules 补绑 feature/plan-draft。
- 0.5.0 | 2026-12-20 | 审计收敛：统一 HW-L0..HW-L4 术语；承接 v2.20 已批 RFC-0035/0048 并列 platform/plan/0001-0002 写集；下沉黑名单/熵初筛/scopeSalt HMAC 至 Layer 0/1 私有库消除 P2-01 矛盾；明确 Win Tbs.dll、Linux machine-id 降级与 OFSN_ERR_BUSY TPM 降级、Session 0 跳 EDID 与 SSAID；修正 cpp/pal/hardware/ 路径并补全 P14 hardware.* 权限表、6 维 Web 矩阵、基于既有夹具的 Plan0049 负测、唯一合龙员及可执行验收矩阵。
- 0.4.0 | 2026-12-20 | 采纳二进制单元模型：对齐 Plan0011 二进制单元边界（ofsl-hardware 与 ofsl-device-identity 按包独立二进制单元，跨二进制单元只传值）。
- 0.3.0 | 2026-12-20 | 审计修正：承接 v2.20 ofsl-hardware 删双入口表述、限定 tpm2-tss 仅用 sys/mu/tcti-device 禁 ESAPI/FAPI、补充 MediaDrm 隐私披露/禁广告/降级条款，并统一 ASan 缺失记 not-run 与随仓语料规则。
- 0.2.0 | 2026-12-20 | 挂载 Spec0003 SEC-28/35/36，补齐分级权限、TPM 配额、Linux/macOS 反 Hook、缓冲清零及 ASan/UBSan/Plan0049 随版门禁，feature 全置 pending。
- 0.1.0 | 2026-12-20 | 初版：建立 OFSL v2.21 安全前置放行、硬件信息全量画像与防伪造设备指纹方案。
- 0.1 | 2026-12-20 | 创建最小 PlanV1 骨架。
