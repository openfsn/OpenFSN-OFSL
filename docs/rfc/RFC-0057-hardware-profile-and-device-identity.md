---
id: ofsl-rfc-0057-hardware-profile-and-device-identity
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: _cross-module
version: "1.1.0"
datetime: "2026-12-24T23:55:00+08:00"
rfc: "0057"
title: hardware-profile-and-device-identity
created: "2026-12-24"
owners: OpenFSN
approvers: "OFSL-maintainer"
triggers: runtime_pal_public_surface, module_dependency, new_module
related_prs: none
supersedes: none
superseded_by: none
---

# title [RFC-0057 硬件全量画像、零新增三方库 TPM 2.0 方案 A 与防伪造设备指纹架构决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

确立 `@openfsn/ofsl-hardware` 与 `@openfsn/ofsl-device-identity` 双包隔离边界、Layer 0/1 私有脱敏 HMAC 下沉、版本化黑名单与基准权重状态机，以及零新增外部开源库的 TPM 2.0 方案 A 与六端防误封/降级/隐私合规基线。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `decision` | 决策 |
| `alternatives` | 备选方案 |
| `consequences` | 影响评估 |
| `structuredRules` | 约束规则 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |
| `featureList` | 关联功能 |
| `acceptanceRecords` | 验收记录 |
| `references` | 参考文档 |
| `appendix` | 附录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL 项目架构](../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

为 `v2.21`（[Plan0013](../_cross-module/plan/0013-ofsl-v2-21-hardware-info-and-device-identity-plan.md)）冻结硬件画像与防伪造设备指纹的模块边界、脱敏哈希下沉、基准权重、权限矩阵、移动合规以及零新增三方库的 TPM 2.0 采集协议，同时正式收回 `platform/plan/0001–0002` 中硬件与受控标识的历史路由并统一归口。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`v2.20` 已通过 `RFC-0053`/`0055`/`0056` 建立 `@openfsn/ofsl-hardware` 独立包、`binaryUnit` 物理隔离边界与 6 维平台合同，并封印交付 `2.20.0`。原方案拟在 Linux 侧引入 `third_party/tpm2-tss`，经 2026-12-24 架构复审存在 OpenSSL 传递依赖与构建链维护负担；核心维护者已明确拍板采纳零新增三方库的 **TPM 2.0 方案 A** 并批准本 RFC 直接生效。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 硬件/安全内核工程师、`cpp/pal/hardware/` 与 `cpp/core/{hardware,device_identity}/` 开发者、CI/Fuzz 维护者与独立安全审计员。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 `HW-L0`–`HW-L3` 双包边界、Layer 0/1 脱敏 HMAC、黑名单/熵/权重与比对公式、TPM 2.0 方案 A、P14 `hardware.*` 权限、6 维 Web 矩阵、移动隐私合规与 `HW-L0` 本机实测基线。不覆盖 `HW-L4` 硬件私钥签名挑战与服务端 `nonce` 远端证明（归 `v2.23` `Plan0015`）及上层反作弊/风控策略编排（P11）。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

批准以下六项决策并放行 `Plan0013` Wave 1/2（权重表、黑名单、权限矩阵与 `HW-L0` 实测详见附录 A–D）：

1. **双包与错误段边界**：冻结 `@openfsn/ofsl-hardware`（`binaryUnit: "ofsl_hardware"`，`base: 46000`，承接 `P003`/`004`/`007`–`011`/`024` 与 `v2.20` `cpuList`/`ramInfo`/`powerInfo`）与 `@openfsn/ofsl-device-identity`（`binaryUnit: "ofsl_device_identity"`，纯计算零 PAL，6 端 `supported`，顺延 `base: 47000`/`[-47000, -47999]`）；跨 `binaryUnit` 禁传句柄与原始标识，仅传脱敏摘要值（H3/P9）。
2. **Layer 0/1 脱敏 HMAC 下沉**：原始序列号/MAC/SMBIOS 不出 `ofsl-hardware`；复用唯一 `ofsl::runtime::InternalSha256` 与 `l0::secure_zero`/`ct_equal` 计算长度前缀 `HMAC-SHA256(scopeSalt, "ofsl.fp.v1|" || kind || "|" || len || "|" || val)`。`scopeSalt` 经可清零 `bytes`/`Uint8Array` 传入且 `>= 16B`/非全零/非低熵，缺盐返 `OFSN_ERR_INVALID_ARG`（禁固定默认盐），派生后立即 `secure_zero` 仅输出 `componentDigests[]`。
3. **黑名单、香农熵与权重状态机**：冻结 `blacklistVersion: "2026.12.v1"`（不区分大小写）、香农熵门槛（`< 2.0 bits/char` / 唯一字符 `< 4` / 连续重复 `>= 60%`）、Wi-Fi 随机 MAC（`octet0 & 0x02 != 0` 且单播）与 USB/Type-C 扩展坞降权（权重 `0` 忽略）；冻结 10 项基准权重表、最低熵状态机（有效 `Unique=0` 返 `insufficientEntropy: true` + `confidence: LOW`）及 `DeviceIdentity.compare` 纯计算公式（P5 六端同向量）。
4. **TPM 2.0 方案 A（零新增外部库）**：放弃 `third_party/tpm2-tss`；Win 直调 System32 `Tbs.dll`，Linux 直连 `/dev/tpmrm0`（`open`/`write`/`read`），共用极简无 STL 纯 C++ 原始命令帧编解码器（`TPM2_ReadPublic(0x81010001)` + `InternalSha256`，零 OpenSSL 依赖，入双轨 Fuzz）；macOS/移动/Web 标 `unsupported`/`null`；加互斥锁与 `tpmMaxCallsPerMin = 30`，超限返 `OFSN_ERR_BUSY` 仅降级 TPM。
5. **防误封与无特权降级**：`HW-L2` 禁仅凭 `CPUID ECX bit 31` 判作弊 VM（须结合 SMBIOS + Hyper-V Root Partition + 物理设备树防误封 WSL2/HVCI）；Win Session 0 跳 EDID 记 `UNAVAILABLE`；Linux `/dev/tpmrm0` `0660` 正常降级并纳 `/etc/machine-id` 为低权重 `OS_MACHINE_ID`。
6. **P14 权限、Web 矩阵与移动合规**：落地 `hardware.*` 权限与 Web 6 维 `TS2684`+`-5`（禁浏览器指纹）；`P024` `Identifier.list` 禁向 guest 透传；Android `MediaDrm` 限披露后反欺诈/禁与广告 ID 混用；iOS 用 `IDFV` 并自带可合并 `PrivacyInfo.xcprivacy` 模板且守 Required Reason API。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 方案 A：零新库 TPM 2.0 原生通道（Win `Tbs.dll` + Linux `/dev/tpmrm0`）+ 极简纯 C++ 原始命令帧 + Layer 0/1 脱敏下沉 | 是 | 100% 零新增开源库与零 OpenSSL 传递依赖；原始标识不出包；编解码器极简可控且可纳入双轨 Fuzz | 需自有维护极简 TPM 2.0 封包/解包与严格边界校验 | 兼顾零三方污染、最高安全审计可控性与最小体积，已获维护者拍板采纳 |
| 方案 B：Linux 离线入仓 `third_party/tpm2-tss`（`sys`/`mu`/`tcti-device`）+ Win `Tbs.dll` | 否 | 复用外部协议编解码 | 需长期离线托管上游源码、防 OpenSSL 传递依赖与 CMake 适配负担重 | `v2.21` 仅需极少数标准 TPM 2.0 只读命令，引入完整 TSS 库过度设计 |
| 方案 C：引入 `hwinfo` 或将原始序列号跨包传给 `ofsl-device-identity` | 否 | 初期编码略快 | `hwinfo` 依赖 WMI 易被 hook；裸序列号出包违反 P9 与零明文暴露红线 | 安全边界不可接受且违反架构硬约束 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

延续 `v2.20` 100% 零新增外部开源库成果，彻底杜绝 `tpm2-tss`/OpenSSL 符号冲突与供应链维护负担；原始硬件标识封闭在 `ofsl-hardware` Layer 0/1 内部并强校验 `scopeSalt`，显著降低隐私泄露与彩虹表枚举面；防误封 WSL2/HVCI 与非 root/Session 0 降级规则保障桌面/容器真实可用性。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

自有 TPM 2.0 原始命令帧编解码器若缺乏严格长度/偏移边界检查，面对异常设备响应可能产生越界解析风险；SMBIOS/EDID 原始二进制解析同样暴露于畸形固件表输入；Android `MediaDrm` 与 iOS 隐私清单若未准确集成，可能引发应用商店审核退回；`platform/plan/0001–0002` 历史读者若未察觉迁移去向可能产生重复实现。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

Wave 1 实现阶段对 TPM 2.0 原始命令帧与 SMBIOS/EDID 解析强制采用定长边界校验与零 STL 缓冲访问，并在 Wave 2 将三类解析器全部纳入 `tests/fuzz/{smbios,edid,tpm}/corpus/` 双轨 Fuzz 及 Win/WSL ASan+UBSan 零报告门禁；iOS SDK 随仓交付可合并 `PrivacyInfo.xcprivacy` 模板并由单测验证；Wave 0 同步修订 `docs/platform/plan/0001–0002` 明确归口路由。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc0057-dual-pkg-and-error-range: ofsl-hardware(binaryUnit=ofsl_hardware,base=46000)与ofsl-device-identity(binaryUnit=ofsl_device_identity,纯计算零PAL,6端supported,顺延base=47000)严格隔离，跨binaryUnit禁传句柄与原始硬件标识; bind=feature/rfc0057-dual-pkg-and-l0-hmac,feature/rfc0057-p14-matrix-and-compliance
- policy/rfc0057-l0-hmac-and-scope-salt: 原始序列号/MAC/SMBIOS不出ofsl-hardware，复用InternalSha256与l0::secure_zero/ct_equal计算长度前缀HMAC-SHA256，scopeSalt须经可清零bytes/Uint8Array传入且>=16B/非全零/非低熵，缺盐返OFSN_ERR_INVALID_ARG并立即secure_zero; bind=feature/rfc0057-dual-pkg-and-l0-hmac
- policy/rfc0057-blacklist-entropy-weights: 执行blacklistVersion=2026.12.v1不区分大小写过滤、香农熵<2.0/唯一字符<4/连续重复>=60%筛除、随机MAC(octet0&0x02!=0且单播)与USB/Type-C扩展坞网卡权重0忽略、10项基准权重表及有效Unique=0返insufficientEntropy+LOW状态机; bind=feature/rfc0057-dual-pkg-and-l0-hmac,feature/rfc0057-hw-l0-baseline-and-docs
- policy/rfc0057-tpm-plan-a-zero-oss: 采纳TPM 2.0方案A放弃tpm2-tss实现v2.21零新库，Win调Tbs.dll、Linux直连/dev/tpmrm0复用极简无STL纯C++原始命令帧编解码器+InternalSha256并入双轨Fuzz，macOS/移动/Web标unsupported/null，tpmMaxCallsPerMin=30超限返OFSN_ERR_BUSY仅降级TPM; bind=feature/rfc0057-tpm-plan-a-and-pals
- policy/rfc0057-anti-false-positive-and-degrade: HW-L2严禁仅凭CPUID ECX bit 31判作弊VM须交叉核验SMBIOS/Root Partition/物理设备树，Win Session 0跳EDID记UNAVAILABLE，Linux /dev/tpmrm0 0660非特权正常降级并纳OS_MACHINE_ID低权重信号; bind=feature/rfc0057-tpm-plan-a-and-pals,feature/rfc0057-hw-l0-baseline-and-docs
- policy/rfc0057-p14-web-and-mobile-privacy: 落地hardware.* P14权限与Web 6维TS2684+-5，P024 Identifier.list禁向guest透传，Android MediaDrm限披露后反欺诈/禁广告，iOS IDFV自带可合并PrivacyInfo.xcprivacy并守Required Reason API; bind=feature/rfc0057-p14-matrix-and-compliance,feature/rfc0057-hw-l0-baseline-and-docs

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted（v2.21 已全量实施落地并通过独立只读终审 VERDICT: PASS，100% 零新增外部开源库）

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

作为 `@openfsn/ofsl-hardware` 与 `@openfsn/ofsl-device-identity` 的已落地权威架构决策长期生效，承接 `v2.23`（`Plan0015`）`HW-L4` 远端证明演进。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

本 RFC 六项决策已在 `Plan0013` `v2.21` 全量实施并通过 13 项独审修复闭环与原独立只读终审官 `VERDICT: PASS`（三端增量编测、Win/WSL 双端 ASan+UBSan 零报告、P5 同向量、11/11 双轨 Fuzz、Win 增量 `clang-tidy` 9/9 0 error、`ci:fast` 31/31 与 6 维 726/726 静态声明 PASS；全量三端 `--mode release` 固定槽按授权合龙至 `v2.25.0` 或指定里程碑）。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1.0 | 2026-12-24 | `v2.21` 实施验收闭环：同步 `Plan0013` 全量交付、13 项独审修复闭环与原独立只读终审官 `VERDICT: PASS`，更新代码关联 feature 并登记 `test/rfc0057-v221-verified` `pass`。
- 1.0.0 | 2026-12-24 | 核心维护者正式批准 `RFC-0057` 生效（`status: accepted`）：确立双包与 `47000` 错误段边界、Layer 0/1 脱敏 HMAC 与 `scopeSalt` 约束、`2026.12.v1` 黑名单与 10 项权重公式、零新库 TPM 2.0 方案 A、防误封/降级规则、P14/Web/移动合规及 `HW-L0` 实测基线，放行 Wave 1/Wave 2。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc0057-hw-l0-baseline-and-docs: done: 完成HW-L0本机Win/WSL2实测基线采集、RFC-0057签批与platform/plan/0001-0002及Plan0013/Plan0011同步; type=doc; files=docs/rfc/RFC-0057-hardware-profile-and-device-identity.md,docs/rfc/README.md,docs/_cross-module/plan/0013-ofsl-v2-21-hardware-info-and-device-identity-plan.md; tests=docs/rfc/RFC-0057-hardware-profile-and-device-identity.md
- feature/rfc0057-dual-pkg-and-l0-hmac: done: 落地Layer0/1脱敏HMAC(InternalSha256+secure_zero+scopeSalt校验)、2026.12.v1黑名单/熵筛与ofsl-device-identity(base=47000)纯计算compare; type=code; files=ofsl/registry/modules.json,ofsl/registry/errors.json,CMakeLists.txt; tests=scripts/ci/ofsl-ci.mjs
- feature/rfc0057-tpm-plan-a-and-pals: done: 落地方案A零新库TPM 2.0原始命令帧编解码器(Win Tbs.dll+Linux /dev/tpmrm0)、30次/分OFSN_ERR_BUSY限流、防WSL2/HVCI误封与Session0/0660降级; type=code; files=ofsl/registry/modules.json,CMakeLists.txt; tests=scripts/ci/ofsl-ci.mjs
- feature/rfc0057-p14-matrix-and-compliance: done: 落地hardware.* P14权限、6维Web TS2684+-5、P024禁向guest透传、Android MediaDrm合规与iOS PrivacyInfo.xcprivacy模板及双轨Fuzz; type=code; files=ofsl/registry/modules.json,ofsl/registry/js-ts-node-api-matrix.json; tests=scripts/ci/ofsl-ci.mjs

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0057-v221-verified: pass: Plan0013 v2.21 全量实施 RFC-0057 六项架构决策并闭环 13 项独审修复，获原独立只读审查官 VERDICT PASS：双包隔离(@openfsn/ofsl-hardware 与 @openfsn/ofsl-device-identity base=47000)、Layer 0/1 脱敏 HMAC 与 scopeSalt 强校验、2026.12.v1 黑名单与权重状态机、零新库 TPM 2.0 方案 A、防 WSL2/HVCI 误封与降级、P14 hardware.* 权限/Web TS2684/-5 及 iOS PrivacyInfo.xcprivacy 均实测通过（三端增量编测、Win/WSL 双端 ASan+UBSan 零报告、P5 同向量、11/11 双轨 Fuzz、Win 增量 clang-tidy 9/9、ci:fast 31/31、6 维 726/726 PASS；无宿主机 macOS/linux-arm64/android/ios 交叉冒烟 pending）; tests=scripts/ci/ofsl-ci.mjs; covers=policy/rfc0057-dual-pkg-and-error-range,policy/rfc0057-l0-hmac-and-scope-salt,policy/rfc0057-blacklist-entropy-weights,policy/rfc0057-tpm-plan-a-zero-oss,policy/rfc0057-anti-false-positive-and-degrade,policy/rfc0057-p14-web-and-mobile-privacy; reviewed=OFSL-independent-audit; datetime=2026-12-24T23:55:00+08:00
- test/rfc0057-accepted: pass: 核心维护者正式批准RFC-0057生效并拍板TPM 2.0方案A零新库，冻结双包与47000错误段、Layer 0/1脱敏HMAC、2026.12.v1黑名单与权重状态机、防误封/降级规则、P14/Web/移动合规及HW-L0本机实测基线; covers=policy/rfc0057-dual-pkg-and-error-range,policy/rfc0057-l0-hmac-and-scope-salt,policy/rfc0057-blacklist-entropy-weights,policy/rfc0057-tpm-plan-a-zero-oss,policy/rfc0057-anti-false-positive-and-degrade,policy/rfc0057-p14-web-and-mobile-privacy; reviewed=OFSL-maintainer; datetime=2026-12-24T19:00:00+08:00
- test/rfc0057-wave1-wave2-impl: pending: 待Wave 1/Wave 2落地后完成Layer 0/1 HMAC与scopeSalt负测、ofsl-device-identity六端P5同向量、TPM 2.0方案A Win/Linux实测与smbios/edid/tpm双轨Fuzz、P024禁透传及Win/WSL ASan+UBSan零报告验收; covers=policy/rfc0057-dual-pkg-and-error-range,policy/rfc0057-l0-hmac-and-scope-salt,policy/rfc0057-blacklist-entropy-weights,policy/rfc0057-tpm-plan-a-zero-oss,policy/rfc0057-anti-false-positive-and-degrade,policy/rfc0057-p14-web-and-mobile-privacy; reviewed=OFSL-engineer; datetime=2026-12-24T18:50:00+08:00

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

- TCG TPM 2.0 Library Specification（Part 3 Commands `TPM2_ReadPublic` / EK 持久化句柄 `0x81010001`）
- Win32 TPM Base Services（`Tbs.dll`）、`GetSystemFirmwareTable('RSMB')` 与 DMTF DSP0134 SMBIOS 规范
- Linux 内核 TPM 资源管理器设备节点 `/dev/tpmrm0` 与 `systemd` `/etc/machine-id`
- Apple `PrivacyInfo.xcprivacy` 与 Required Reason API 规范；Android `Settings.Secure.ANDROID_ID` 与 `MediaDrm` 隐私披露指南

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

- [Plan0011 总路线](../_cross-module/plan/0011-ofsl-v2-20-to-v2-25-master-roadmap-plan.md)
- [Plan0013 v2.21 开发方案](../_cross-module/plan/0013-ofsl-v2-21-hardware-info-and-device-identity-plan.md)
- [Spec0003 安全基线](../_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md)
- [Spec0004 威胁矩阵与修复目录](../_cross-module/spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md)

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### weightsAndCompareFormula [附录 A：基准权重表、最低熵状态机与 DeviceIdentity.compare 公式]

| 信号种类（`kind`） | 基准权重 | 类别 | 说明与典型来源 |
|---|---|---|---|
| `TPM_EK_DIGEST` | 35 | Unique | 方案 A 读取 EK 公钥经 `InternalSha256` 摘要（Win `Tbs.dll` / Linux `/dev/tpmrm0`） |
| `SYSTEM_SERIAL` | 25 | Unique | SMBIOS Type 1 / Linux DMI / macOS IOPlatformSerialNumber |
| `MAINBOARD_SERIAL` | 20 | Unique | SMBIOS Type 2 / Linux DMI board_serial |
| `DISK_SERIAL` | 15 | Unique | 主系统物理磁盘序列号（Win storage ioctl / Linux sysfs / macOS IOKit） |
| `APP_SCOPED_ID` | 15 | Unique | Android SSAID（或披露后反欺诈 `MediaDrm`）/ iOS `IDFV` |
| `PERMANENT_MAC` | 10 | Unique | 永久烧录 MAC（排除随机 MAC 与 USB/Type-C 扩展坞热插拔网卡） |
| `OS_MACHINE_ID` | 5 | Non-Unique | Win `MachineGuid` / Linux `/etc/machine-id`（非 root 无 DMI/TPM 降级兜底） |
| `CPU_SIGNATURE` | 5 | Non-Unique | CPUID 家族/型号/步进与特征掩码 |
| `PCI_TOPOLOGY` | 3 | Non-Unique | 板载 PCIe 设备厂商/设备号拓扑摘要 |
| `EDID_PANEL` | 2 | Non-Unique | 显示器面板 EDID 摘要（Win Session 0 跳过并记 `UNAVAILABLE`） |

- **最低熵门槛状态机**：统计通过黑名单与熵筛的有效 `Unique` 信号数量 `U` 与总有效权重 `W`：
  - `U == 0`：置 `insufficientEntropy = true`、`confidence = LOW`，禁止当作高置信度唯一硬件锚点；
  - `U >= 2` 且 `W >= 40`（或含 `TPM_EK_DIGEST` 且 `W >= 35`）：`insufficientEntropy = false`、`confidence = HIGH`；
  - 其余 `U >= 1`：`insufficientEntropy = false`、`confidence = MEDIUM`。
- **`DeviceIdentity.compare(stored, current, policy)` 纯计算公式**：
  - 前置校验 `scopeId`/`blacklistVersion` 兼容；可覆盖基准权重但 `Unique` 类别不可伪造；
  - 仅对 `stored` 与 `current` 均存在有效脱敏摘要的信号集合 `C` 计算 `comparableWeight = sum(w_i, i in C)` 与 `matchedWeight = sum(w_i, i in C 且 ct_equal(stored_i, current_i))`；
  - `similarity = comparableWeight > 0 ? matchedWeight / comparableWeight : 0`；若关键锚点（如 `TPM_EK_DIGEST`）在两侧均存在却不匹配则由 `policy` 标记 `anchorMismatch = true`；全部数值经确定性规则运算，保证 C++ Core 与 TS/WASM 六端同向量零偏差（P5）。

### blacklistAndFilterRules [附录 B：版本化 OEM 黑名单（2026.12.v1）、香农熵与网卡降权规范]

- **`scopeSalt` 强约束**：调用方必须以可清零字节缓冲（C++ `ofsn_bytes` / TS `Uint8Array`）传入 `scopeSalt`，长度 `>= 16` 字节，且禁止全零字节与低熵重复模式（同香农熵/唯一字节门槛）；缺失、为空或不达标直接返 `OFSN_ERR_INVALID_ARG`，不回退库内默认盐。HMAC 计算遵循长度前缀域分离：`HMAC-SHA256(scopeSalt, "ofsl.fp.v1|" || kind || "|" || byteLen(val) || "|" || val)`，复用唯一 `ofsl::runtime::InternalSha256`，计算后立即对明文与内部密钥副本执行 `l0::secure_zero`。
- **版本化 OEM 占位黑名单（`blacklistVersion: "2026.12.v1"`）**：在去首尾空白与规范化后执行**大小写不敏感**精确/模式匹配，命中者一律丢弃并记 `INVALID_SOURCE`：
  - 全零串（如 `00000000`、`00000000-0000-0000-0000-000000000000`）、全 `F` 串（如 `FFFFFFFF`、`FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF`）；
  - 常见 OEM/BIOS 占位符：`To Be Filled By O.E.M.`、`Default string`、`System Serial Number`、`System Product Name`、`Base Board Serial Number`、`Chassis Serial Number`、`Not Specified`、`Not Applicable`、`None`、`N/A`、`Unknown`、`Invalid`、`OEM`、`0123456789`、`1234567890`、`ABCDEFGHIJ`。
- **香农熵与重复度门槛**：对通过黑名单的候选原始串计算逐字符香农熵 `H`、唯一字符数 `uniq` 与最大连续重复字符占比 `repRatio`；若满足 `H < 2.0 bits/char`、`uniq < 4` 或 `repRatio >= 0.60` 任一条件，则判定低熵占位并过滤。
- **Wi-Fi 随机 MAC 与扩展坞网卡降权**：
  - 检测 MAC 首字节：若满足 `(octet0 & 0x02) != 0` 且单播（`(octet0 & 0x01) == 0`），判定本地管理/随机 MAC，权重强制置 `0` 并忽略；
  - 经总线/设备属性识别为 USB 或 Type-C 扩展坞热插拔网卡（含虚拟/环回/隧道网卡），权重强制置 `0` 并忽略，避免插拔扩展坞触发误判漂移。

### p14AndWebMatrixAndCompliance [附录 C：P14 hardware.* 权限表、6 维 Web 矩阵、P024 与移动隐私合规]

| 接口 / 能力域 | P14 `attributes.requires` | Web 6 维状态与编译期诊断 | 归属包与合规边界 |
|---|---|---|---|
| `Hardware.cpuList` / `ramInfo` / `powerInfo` | `hardware.cpu.read` / `hardware.ram.read` / `hardware.power.read` | `degraded` 或 `unsupported` | `@openfsn/ofsl-hardware`（承接 `v2.20` 迁移） |
| `Hardware.inventory`（基础 / 深度 PCIe·EDID） | `hardware.inventory.read` / `hardware.inventory.deep.read` | `unsupported`（`TS2684` + `-5`） | `@openfsn/ofsl-hardware`（承接 `P003`/`004`/`007`–`011`，**不含序列号/MAC**） |
| `Hardware.integritySignals` | `hardware.integrity.read` | `unsupported`（`TS2684` + `-5`） | `@openfsn/ofsl-hardware`（VM/调试器/Hook 信号，防误封 WSL2/HVCI） |
| `Hardware.fingerprint`（脱敏摘要） | `hardware.fingerprint.read`（`maxAgeMs=0`） | `unsupported`（`TS2684` + `-5`，禁浏览器指纹） | `@openfsn/ofsl-hardware`（强校验 `scopeSalt`，仅出 `componentDigests[]`） |
| `Identifier.list`（`P024` 受控原值） | `hardware.identifier.raw.read`（`maxAgeMs=0`） | `unsupported`（`TS2684` + `-5`） | `@openfsn/ofsl-hardware`（**仅可信宿主，严禁向 guest 透传**） |
| `DeviceIdentity.compare`（纯计算） | 无敏感采集权限 | **`supported`**（六端全支持，P5 同向量） | `@openfsn/ofsl-device-identity`（零 OS PAL） |

- **`P024` 零透传与沙箱边界**：`Identifier.list` 归入 `@openfsn/ofsl-hardware`，受 `hardware.identifier.raw.read` 约束并须配合宿主边界审计；小程序/不可信 guest 上下文严禁授予该 scope，`Plan0049` 夹具须含 `P024` 跨权拒绝对照负测。
- **Android 合规**：采用应用+签名隔离的 `Settings.Secure.ANDROID_ID`（SSAID）；Widevine `MediaDrm` 设备 ID **仅限完成明确用户隐私披露后的反欺诈场景**，严禁与广告 ID（AAID）混用或关联追踪，不可用时安全降级；不采集 IMEI/硬件序列号。
- **iOS 合规**：采用 `UIDevice.identifierForVendor`（IDFV）与公开 `hw.machine`，不读取私有序列号；OFSL iOS SDK 产物随仓自带可合并的 `PrivacyInfo.xcprivacy` 清单模板，全部访问严格遵守 Apple Required Reason API 声明。

### tpmPlanAAndHwL0Baseline [附录 D：TPM 2.0 方案 A 原始命令帧规范与 HW-L0 本机实测基线（2026-12-24）]

- **方案 A 原始命令帧契约**：
  - **零新增外部开源库**：彻底放弃 `third_party/tpm2-tss`，不引入任何 OpenSSL/外部 TSS 依赖。
  - **原生传输层**：Windows 侧通过 System32 `Tbs.dll`（`Tbsi_Context_Create` / `Tbsip_Submit_Command` / `Tbsip_Context_Close`）提交命令帧；Linux 侧直连内核资源管理器 `/dev/tpmrm0`（`open(O_RDWR | O_CLOEXEC)` / `write` / `read` / `close`）；macOS/Android/iOS/Web 显式标 `unsupported`/`null`。
  - **共用纯 C++ 无 STL 编解码器**：封装大端定长报文构造与解析（`TPM_ST_NO_SESSIONS`、`TPM2_CC_ReadPublic`，查询持久化 EK 句柄 `0x81010001` 及其标准回退槽位，按规范校验返回 `responseSize`、`responseCode == TPM_RC_SUCCESS` 与 `TPM2B_PUBLIC` 嵌套长度），提取公钥字节后直接经仓库唯一 `ofsl::runtime::InternalSha256` 计算 `TPM_EK_DIGEST`，立即 `secure_zero` 临时缓冲；编解码器纳入 `tests/fuzz/tpm/corpus/` 双轨 Fuzz 门禁。
  - **限流与防阻塞**：PAL 对 TPM 通道加进程内互斥锁，`tpmMaxCallsPerMin = 30`；超限时返回 `OFSN_ERR_BUSY` 并**仅降级 TPM 信号**（记入 `FieldIssue`），其余硬件画像与指纹信号照常输出。
- **`HW-L0` 本机实测事实摘要（2026-12-24，严禁包含任何真实序列号）**：
  - **Windows 宿主机**：OS `Microsoft Windows NT 10.0.26300.0`，物理机 `LENOVO 82SF`，交互式 `Session 1`，`C:\Windows\System32\tbs.dll` 存在，`HypervisorPresent=True`（宿主机启用 WSL2/Hyper-V/HVCI，直接印证 `HW-L2` 严禁仅凭 `CPUID ECX bit 31` 判作弊 VM）；非管理员权限下 WMI `Win32_Tpm`/`Win32_DeviceGuard` 返回空，但 Win32 原生 `GetSystemFirmwareTable('RSMB')` 与 `Tbs.dll` 均可在普通用户态工作。
  - **Linux WSL2（Ubuntu-24.04）**：无 `/dev/tpm*` 与 `/sys/class/dmi/id`，存在 `/etc/machine-id`（33 字节含换行），验证非 root/容器/无 TPM 与无 DMI 环境下的正常降级基线及 `OS_MACHINE_ID` 低权重降级路径。
