---
id: ofsl-rfc-0061-v224-app-shell-biometrics-keystore-and-peripherals
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: _cross-module
version: "1.1.0"
datetime: "2026-12-26T19:20:00+08:00"
rfc: "0061"
title: v224-app-shell-biometrics-keystore-and-peripherals
created: "2026-12-26"
owners: OpenFSN
approvers: "OFSL-maintainer"
triggers: new_module, module_dependency, runtime_pal_public_surface
related_prs: none
supersedes: none
superseded_by: none
---

# title [RFC-0061 v2.24 零新库 App Shell 非 UI 边界、生物识别硬件密钥库、外设枚举与 Platform 收口决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

确立 `v2.24` 方案 A 100% 零新增三方库下的 5 项架构边界：`@openfsn/ofsl-app-shell` 新增 4 纯非 UI 单元（`64000`–`67000`）与富剪贴板静链 Layer 0 `ofsl_html_sanitizer`（`picker`/`share`/`push` 移交 `OFSUI`）、`@openfsn/ofsl-secret-store` 新增生物识别原子硬件私钥签验（`68000`–`69000`，零共享旧 `SecretStore` 句柄）、`@openfsn/ofsl-hardware` 新增只读 `hardware_peripherals`（`70000`）并将 `P018 Battery.list` 正式归入 `hardware` 单元，以及 `platform` 增补 `P019` 并以脱敏 `ProcessInfo` 收口 `P022`/`P023`。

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

为 `v2.24`（[Plan0016](../_cross-module/plan/0016-ofsl-v2-24-app-platform-capabilities-plan.md)）冻结 `@openfsn/ofsl-app-shell` 纯非 UI 增量单元与富剪贴板 HTML 清洗复用、`@openfsn/ofsl-secret-store` 生物识别与硬件密钥库隔离、`@openfsn/ofsl-hardware` 独立只读外设枚举单元 `hardware_peripherals` 及 `P018` 正式归属、`platform` 历史项 `P019`/`P022`/`P023` 收口与 100% 零新增三方库平台实现边界。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`v2.20` 已建立 `@openfsn/ofsl-app-shell` 与 `@openfsn/ofsl-secret-store`；`v2.21`–`v2.23` 经 [RFC-0057](RFC-0057-hardware-profile-and-device-identity.md)、[RFC-0059](RFC-0059-format-zero-oss-parsers-and-html-sanitizer.md) 与 [RFC-0060](RFC-0060-intl-zero-icu4c-and-hw-l4-attestation.md) 迁出部分 `platform` 硬件画像并沉淀唯一私有 Layer 0 纯 C++ `ofsl_html_sanitizer`；2026-12-25 核心维护者拍板 **方案 A（`v2.21`–`v2.25` 全程 100% 零新增三方开源库）**，需为 `v2.24` 7 新单元与 [platform/plan/0001](../platform/plan/0001-platform-v2-native-api-implementation-plan.md)/[0002](../platform/plan/0002-platform-v2-api-details-plan.md) 历史遗留项给出最终架构裁决。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL `app_shell`/`secret_store`/`hardware`/`platform` 内核与 PAL 开发者、Generator/CMake 维护者、OFSUI 边界协作方及独立安全审查员。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 7 个新增契约单元（号段 `64000`–`70000`）扩展至 3 个既有组合包（全仓达 **79 契约单元 / 39 activeProfiles**）、`app_shell` 富剪贴板增量、`hardware` 增补 `P018 Battery.list` 及 `platform` 收口 `P019`/`P022`/`P023`。不覆盖 UI 对话框/文件选择器/分享面板/推送接入（`picker`/`share`/`push` 留交 `OFSUI`）、OPFS 持久文件系统合同（见已生效 [RFC-0049](RFC-0049-browser-opfs-persistent-filesystem-provider.md)）或任何新增三方开源库。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

批准以下 5 项零新库架构决策并放行 `Plan0016` Wave 1/Wave 2 实施（完整号段表、P14 权限矩阵与 `P012`–`P023` 归属裁决见附录 A–C）：

1. **`@openfsn/ofsl-app-shell` 纯非 UI 边界与富剪贴板**：既有组合包（同二进制单元 `ofsl_app_shell`）新增 4 纯非 UI 单元：`app_lifecycle`（`64000`）、`app_connectivity`（`65000`，代理返回强制剥离 `user:pass@`）、`app_permissions`（`66000`，只读状态查询严禁触发 GUI 弹窗）、`app_deeplink`（`67000`，严格 Scheme 白名单，强拒 `javascript:`/`vbscript:`/`data:`/`file:`/`ms-msdt:` 等危险协议，仅透传净荷禁绕 P14）。现有 `app_shell` 单元增量富剪贴板 HTML 读写，**静态复用 `v2.23` 唯一 Layer 0 纯 C++ `ofsl_html_sanitizer`**（严守 P9 不跨二进制调 `format_html`，单次上限 `4 MiB` 并要求前台焦点/手势门槛）。`app_picker`/`app_share`/`app_push` 属 UI 留交 `OFSUI`；`ofsn_context_t` 绝不引入 GUI 句柄或回调桥。
2. **`@openfsn/ofsl-secret-store` 生物识别与硬件密钥库**：既有组合包（`ofsl_secret_store`）新增 `device_biometrics`（`68000`）与 `hardware_keystore`（`69000`）；严守 [RFC-0048](RFC-0048-miniapp-desktop-host-and-secretstore-profile.md) 桌面/可信宿主边界，与旧 `SecretStore` 零共享裸句柄，启用独立 Layer 0 代际句柄与独立硬件密钥后端；生物识别**强制原子绑定硬件私钥签验**（`allowDevicePinFallback: false`、显式 `securityLevel`、Web 走 WebAuthn 强绑 RP ID 与 Origin），**绝不暴露纯 `boolean` 可绕过验证接口**。
3. **`hardware_peripherals` 与 `P018 Battery.list` 正式裁决**：在 `@openfsn/ofsl-hardware` 组合包新增独立只读单元 `hardware_peripherals`（`70000`，`binaryUnit: ofsl_hardware_peripherals`，`@ofsl.requires hardware.peripherals.read`，`web=unsupported` + `TS2684`/`-5`），覆盖 `P012`–`P016` 脱敏只读外设枚举（严禁开音视频/传感器流或监听输入事件）；正式裁决 **`P018 Battery.list` 归入 `hardware` 单元**（紧邻 `P017 Power.info`，复用 `hardware.power.read`）。
4. **`platform` 历史能力收口**：在 `platform` 单元增补 `P019 Environment.info`（`preferredLanguages`/`region`/`timeZoneId`）；将 `P022`/`P023` 与现有 `ofsl/dsl/modules/platform/platform.ofsl.ts:152-158,303-315` 的最小脱敏 `ProcessInfo`（`whitelistedArguments`/`workingDirectoryName`）统一收口，**绝不恢复无白名单全量 `argv`**。
5. **100% 零新增三方库**：放弃所有外部 UI/解析/硬件库（含 `lexbor` HTML）；Windows 用原生 SetupAPI/Raw Input/Core Audio/Media Foundation/Sensor API/Power API/CNG/WinRT，Linux 用 sysfs/evdev/V4L2/IIO/power_supply/TPM2，Web 用 Emscripten 6.0.1 内建 WasmFS（`RFC-0049`）/WebAuthn/受控降级，**严禁改动 `third_party/`**。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 方案 A：零新库 + 4 纯非 UI 单元 + 静链 `ofsl_html_sanitizer` + 生物识别原子绑私钥 + `hardware_peripherals`（`P018` 归 `hardware`）+ `ProcessInfo` 收口 | 是 | 100% 零新库与 `third_party/` 零改动；守住纯非 UI 与 P9/RFC-0048 安全边界；消除纯 boolean 生物绕过与全量 `argv` 泄露 | 需 OFSUI 承接 `picker`/`share`/`push` UI 对话框；需编写原生 OS 薄 PAL 适配 | 完全满足维护者方案 A 零新库决议与零信任隔离要求 |
| 方案 B：引入 `lexbor` HTML 清洗、保留 `picker`/`share`/`push` 并在 `ofsn_context_t` 增加 GUI 回调桥 | 否 | 表面减少上层 UI 胶水 | 违反方案 A 零新库；污染纯非 UI 标准库与 `ofsn_context_t` 信任边界 | 违背 OFSL 定位与决议 A3，已正式淘汰 |
| 方案 C：生物识别返回 `boolean`、复用旧 `SecretStore` 裸句柄，或恢复 `P022` 全量 `argv` 并将 `P012`–`P018` 堆入 `platform` | 否 | 实现短期最省事 | 易遭调用点篡改绕过生物验证；句柄混用破坏隔离；全量 `argv` 泄露凭据且令 `platform` 膨胀失控 | 严重违反零信任、最小权限与模块边界，直接拒绝 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

`@openfsn/ofsl-app-shell` 保持纯粹非 UI 契约边界，富剪贴板静态复用 `ofsl_html_sanitizer` 实现零新库防 mXSS 且零跨模块调用；`@openfsn/ofsl-secret-store` 彻底阻断纯 `boolean` 生物鉴权绕过与旧句柄混用；`@openfsn/ofsl-hardware` 与 `platform` 完成 `P001`–`P025` 全量权威去向闭合，全仓维持 39 `activeProfiles` 清晰分层并达 79 契约单元。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

Windows（SetupAPI/Core Audio/MF/CNG/WinRT）与 Linux（sysfs/evdev/V4L2/IIO/TPM2）无头或沙箱环境下部分外设与生物硬件不可用；富剪贴板 HTML 清洗与 Deep Link 解析面对恶意畸形载荷可能触发边界越界；跨二进制多单元注册表修改若并行冲突易致构建矩阵漂移。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

无头/沙箱缺失原生能力时统一 fail-closed 返回 `-5` 或结构化受控降级，严禁静默伪造数据；Wave 2 为 `clipboard_html`（`4 MiB`）与 `deeplink`（`64 KiB`）补齐随仓双轨 Fuzz 语料并执行 Win/WSL 自带 ASan+UBSan 零报告验收及 ≥1000 次并发压测（0 UAF）；共享注册表由唯一合龙员串行合龙并通过 `check:api-matrix`、`check:target-support-matrix` 与 `check:security-matrix` 门禁。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc0061-app-shell-non-ui-and-clipboard: @openfsn/ofsl-app-shell(ofsl_app_shell)仅新增4纯非UI单元app_lifecycle(64000)/app_connectivity(65000,代理剥user:pass@)/app_permissions(66000,只读无GUI弹窗)/app_deeplink(67000,Scheme白名单拒javascript:/vbscript:/data:/file:/ms-msdt:且禁绕P14)；app_shell富剪贴板HTML静态复用Layer 0 ofsl_html_sanitizer(守P9限4MiB与焦点)；picker/share/push留交OFSUI，ofsn_context_t严禁GUI句柄或回调桥; bind=feature/rfc0061-app-shell-non-ui-and-clipboard
- policy/rfc0061-secret-store-biometrics-hardware-bind: @openfsn/ofsl-secret-store(ofsl_secret_store)新增device_biometrics(68000)与hardware_keystore(69000)，严守RFC-0048并采用独立L0代际句柄与密钥后端、零共享旧SecretStore裸句柄；生物识别强制原子绑定硬件私钥签验(allowDevicePinFallback=false、显式securityLevel、WebAuthn强绑RP ID与Origin)，绝不暴露纯boolean验证接口; bind=feature/rfc0061-secret-store-biometrics-keystore
- policy/rfc0061-hardware-peripherals-and-battery-ruling: @openfsn/ofsl-hardware新增独立只读单元hardware_peripherals(70000,binaryUnit=ofsl_hardware_peripherals,@ofsl.requires hardware.peripherals.read,web=unsupported+TS2684/-5)覆盖P012-P016脱敏静态外设枚举(禁开音视频/传感器流与监听输入)；正式裁决P018 Battery.list归入hardware单元紧邻P017 Power.info复用hardware.power.read; bind=feature/rfc0061-hardware-peripherals-and-battery
- policy/rfc0061-platform-p019-and-process-closure: platform单元增补P019 Environment.info(preferredLanguages/region/timeZoneId)，并以现有ofsl/dsl/modules/platform/platform.ofsl.ts:152-158,303-315最小脱敏ProcessInfo(whitelistedArguments/workingDirectoryName)统一收口P022/P023，绝不恢复无白名单全量argv; bind=feature/rfc0061-platform-closure-and-zero-oss-gate
- policy/rfc0061-zero-oss-native-web-boundaries: 严格执行方案A 100%零新增三方库(放弃所有外部UI/解析/硬件库与lexbor HTML，严禁改动third_party/)；Win采用原生SetupAPI/Core Audio/MF/CNG/WinRT，Linux采用sysfs/evdev/V4L2/IIO/TPM2，Web采用Emscripten 6.0.1 WasmFS(RFC-0049)/WebAuthn/受控降级; bind=feature/rfc0061-app-shell-non-ui-and-clipboard,feature/rfc0061-secret-store-biometrics-keystore,feature/rfc0061-hardware-peripherals-and-battery,feature/rfc0061-platform-closure-and-zero-oss-gate

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted（v2.24 1.1.0 终态交付完成，4/4 feature 全部 done，独审 VERDICT: PASS）

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

已达成 `v2.24` 方案 A 100% 零新增三方库实施与验收目标，冻结 79 单元 / 934 方法 / 39 profiles 与 App Shell、生物识别硬件密钥库、外设枚举及 Platform 收口基线。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

4/4 关联功能全部置 `done`：7 新单元（`64000`–`70000`）、`app_shell` 富剪贴板静链 Layer 0 `ofsl_html_sanitizer` 与焦点强门禁、`device_biometrics`/`hardware_keystore` 强制主体绑定与独立句柄隔离、`hardware_peripherals` 与 `P018` 归 `hardware`、`platform` `P019` 与 `ProcessInfo` 收口全部落地，经三端 5-profile 增量复验、21-Parser 三端逐位一致 Fuzz、Linux ASan+UBSan+LSan、`ci:fast` 31/31 与原独立只读审查官 `VERDICT: PASS`（19/19 CLOSED）验收闭合。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1.0 | 2026-12-26 | `v2.24` 终态验收闭合：4/4 `featureList` 置 `done`，追加终态 `pass` 记录（79 单元 / 934 方法 / 39 profiles、富剪贴板静链 `ofsl_html_sanitizer` 与焦点强门禁、强制主体绑定生物识别硬件密钥库、21-Parser 三端 Fuzz、ASan+UBSan+LSan、`ci:fast` 31/31 与独审 `VERDICT: PASS` 19/19 CLOSED），保持 `status: accepted`。
- 1.0.0 | 2026-12-26 | 正式生效（`status: accepted`，基于 2026-12-25 核心维护者批准的方案 A 100% 零新增三方库决议）：锁定 `@openfsn/ofsl-app-shell` 4 纯非 UI 单元与富剪贴板静链 `ofsl_html_sanitizer`、`@openfsn/ofsl-secret-store` 生物识别原子硬件私钥签验、`hardware_peripherals`（`70000`）与 `P018 Battery.list` 归 `hardware` 裁决、`platform` `P019`/`P022`/`P023` 收口及全端零新库实现路径，放行 `Plan0016` Wave 1/Wave 2。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc0061-app-shell-non-ui-and-clipboard: done: 落地@openfsn/ofsl-app-shell 4纯非UI单元(app_lifecycle 64000/app_connectivity 65000去user:pass@/app_permissions 66000只读无弹窗/app_deeplink 67000白名单拒危险Scheme)及app_shell富剪贴板HTML静链Layer 0 ofsl_html_sanitizer(限4MiB与焦点,移交picker/share/push至OFSUI,ofsn_context_t零GUI桥); type=code; files=ofsl/dsl/modules/app_shell/app_shell.ofsl.ts,ofsl/registry/modules.json,ofsl/registry/errors.json; tests=scripts/ci/ofsl-ci.mjs
- feature/rfc0061-secret-store-biometrics-keystore: done: 落地@openfsn/ofsl-secret-store新增device_biometrics(68000)与hardware_keystore(69000)，独立L0代际句柄与密钥后端零共享旧SecretStore裸句柄，强制生物识别原子绑定硬件私钥签验(禁纯boolean接口，守RFC-0048与WebAuthn RP ID/Origin绑定); type=code; files=ofsl/dsl/modules/secret_store/secret_store.ofsl.ts,ofsl/registry/modules.json,ofsl/registry/errors.json; tests=scripts/ci/ofsl-ci.mjs
- feature/rfc0061-hardware-peripherals-and-battery: done: 落地@openfsn/ofsl-hardware新增独立只读单元hardware_peripherals(70000,binaryUnit=ofsl_hardware_peripherals,hardware.peripherals.read,web=unsupported,覆盖P012-P016禁开流)，并将P018 Battery.list归入hardware单元紧邻P017复用hardware.power.read; type=code; files=ofsl/dsl/modules/hardware/hardware.ofsl.ts,ofsl/registry/modules.json,ofsl/registry/errors.json; tests=scripts/ci/ofsl-ci.mjs
- feature/rfc0061-platform-closure-and-zero-oss-gate: done: 落地platform增补P019 Environment.info并以最小脱敏ProcessInfo收口P022/P023(绝不恢复全量argv)，严守方案A零新增三方库与third_party/零改动并完成clipboard_html/deeplink双轨Fuzz、并发压测与Win/Linux-x64/Web+ASan+UBSan验收; type=code; files=ofsl/dsl/modules/platform/platform.ofsl.ts,docs/platform/plan/0001-platform-v2-native-api-implementation-plan.md,docs/platform/plan/0002-platform-v2-api-details-plan.md; tests=scripts/ci/ofsl-ci.mjs

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0061-v224-final-acceptance: pass: v2.24(Plan0016)零新库终态验收通过：79单元/934方法/39 activeProfiles(64000-70000)，app_shell 4纯非UI单元与富剪贴板复用ofsl_html_sanitizer(限4MiB与焦点强门禁)、生物识别强制主体绑定硬件私钥签验与独立句柄隔离、hardware_peripherals/P018与platform P019/ProcessInfo收口；三端5-profile复验、21-Parser三端Fuzz、Linux ASan+UBSan+LSan、ci:fast 31/31与独审VERDICT PASS(19/19 CLOSED); tests=scripts/ci/ofsl-ci.mjs; covers=policy/rfc0061-app-shell-non-ui-and-clipboard,policy/rfc0061-secret-store-biometrics-hardware-bind,policy/rfc0061-hardware-peripherals-and-battery-ruling,policy/rfc0061-platform-p019-and-process-closure,policy/rfc0061-zero-oss-native-web-boundaries; reviewed=OFSL-independent-audit; datetime=2026-12-26T19:20:00+08:00
- test/rfc0061-accepted: pass: 依据2026-12-25核心维护者批准的方案A 100%零新增三方库决议正式生效RFC-0061：冻结app-shell 4纯非UI单元与富剪贴板静链ofsl_html_sanitizer、secret-store生物识别原子硬件私钥签验与句柄隔离、hardware_peripherals(70000)及P018归hardware、platform P019/P022/P023收口及零新库原生实现路径，放行Plan0016 Wave 1/Wave 2，不代替代码实现或运行验收; covers=policy/rfc0061-app-shell-non-ui-and-clipboard,policy/rfc0061-secret-store-biometrics-hardware-bind,policy/rfc0061-hardware-peripherals-and-battery-ruling,policy/rfc0061-platform-p019-and-process-closure,policy/rfc0061-zero-oss-native-web-boundaries; reviewed=OFSL-maintainer; datetime=2026-12-26T09:40:00+08:00
- test/rfc0061-wave1-wave2-impl: pending: 待Wave 1与Wave 2实施后完成7新单元与富剪贴板/P018/P019双轨实现、ofsl_html_sanitizer mXSS与4MiB限额、deeplink危险Scheme拒绝、connectivity去user:pass@、生物识别原子硬件私钥签验与旧SecretStore句柄隔离、hardware_peripherals只读与web=unsupported、ProcessInfo白名单收口及Win/Linux-x64/Web+ASan+UBSan+Fuzz独立审查验收; covers=policy/rfc0061-app-shell-non-ui-and-clipboard,policy/rfc0061-secret-store-biometrics-hardware-bind,policy/rfc0061-hardware-peripherals-and-battery-ruling,policy/rfc0061-platform-p019-and-process-closure,policy/rfc0061-zero-oss-native-web-boundaries; reviewed=OFSL-engineer; datetime=2026-12-26T09:39:00+08:00

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

- W3C Web Authentication (WebAuthn) Level 2/3、Windows CNG / WinRT / SetupAPI / Core Audio / Media Foundation、Linux sysfs / evdev / V4L2 / IIO / TCG TPM 2.0 规范

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

- [Plan0011 总路线](../_cross-module/plan/0011-ofsl-v2-20-to-v2-25-master-roadmap-plan.md)
- [Plan0016 v2.24 开发方案](../_cross-module/plan/0016-ofsl-v2-24-app-platform-capabilities-plan.md)
- [Spec0003 安全基线](../_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md)
- [Spec0004 威胁矩阵与修复目录](../_cross-module/spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md)
- [RFC-0048 桌面可信宿主与 SecretStore](RFC-0048-miniapp-desktop-host-and-secretstore-profile.md)
- [RFC-0049 浏览器 OPFS 持久文件系统](RFC-0049-browser-opfs-persistent-filesystem-provider.md)
- [RFC-0057 硬件画像与设备指纹](RFC-0057-hardware-profile-and-device-identity.md)
- [RFC-0059 零新库 Format 与 HTML 清洗](RFC-0059-format-zero-oss-parsers-and-html-sanitizer.md)

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### v224UnitAndNumberAllocation [附录 A：v2.24 7 新单元与 3 组合包号段分配表]

| 契约单元 | 归属组合包 | `binaryUnit` | 号段 `base` | 零新库核心边界 |
|---|---|---|---|---|
| `app_lifecycle` | `@openfsn/ofsl-app-shell` | `ofsl_app_shell` | `64000` | 应用前后台/挂起状态只读与生命周期信号，纯非 UI |
| `app_connectivity` | `@openfsn/ofsl-app-shell` | `ofsl_app_shell` | `65000` | 网络可达性与代理摘要，强制剥离 `user:pass@` |
| `app_permissions` | `@openfsn/ofsl-app-shell` | `ofsl_app_shell` | `66000` | 宿主机权限只读状态查询，严禁触发 OS GUI 弹窗 |
| `app_deeplink` | `@openfsn/ofsl-app-shell` | `ofsl_app_shell` | `67000` | 严格 Scheme 白名单，拒 `javascript:/vbscript:/data:/file:/ms-msdt:`，仅透传净荷 |
| `device_biometrics` | `@openfsn/ofsl-secret-store` | `ofsl_secret_store` | `68000` | 生物鉴权原子绑定硬件私钥签验，禁纯 `boolean` 返回，守 `RFC-0048` |
| `hardware_keystore` | `@openfsn/ofsl-secret-store` | `ofsl_secret_store` | `69000` | 独立 L0 代际句柄与 CNG/TPM2/Keychain/Keystore/WebAuthn 后端，零共享旧句柄 |
| `hardware_peripherals` | `@openfsn/ofsl-hardware` | `ofsl_hardware_peripherals` | `70000` | `P012`–`P016` 脱敏只读静态外设枚举，严禁开流与输入监听 |

### v224P14AndTargetMatrix [附录 B：P14 权限声明与 6 维平台支持矩阵]

| 单元 / 能力增量 | P14 `attributes.requires` | Web 边界 | Native 原生零新库路径 |
|---|---|---|---|
| `app_shell`（富剪贴板 HTML 增量） | `app_shell.clipboard.{read,write}` | `degraded`（手势门槛 + `ofsl_html_sanitizer` `<= 4 MiB`） | Win32/Linux/Cocoa 原生剪贴板 + 静链 `ofsl_html_sanitizer`（严守 P9） |
| `app_lifecycle` / `app_connectivity` / `app_permissions` / `app_deeplink` | `app.{lifecycle,connectivity,permissions}.*` / `app.deeplink.handle` | `degraded`（纯非 UI 受控子集，零 GUI 桥） | Win32/WinRT、Linux sysfs/DBus-free 原生探测；移动缺宿主机冒烟标 `pending` |
| `device_biometrics` / `hardware_keystore` | `secret.biometrics.use` / `secret.hardware_key.sign` | `degraded`（WebAuthn 强绑 RP ID + Origin） | Win CNG/WinRT、Linux TPM2 (`/dev/tpmrm0`)；无头返回 `-5` |
| `hardware_peripherals`（`P012`–`P016`） | `hardware.peripherals.read` | **`unsupported`（`TS2684` + `-5`）** | Win SetupAPI/Raw Input/Core Audio/MF/Sensor API；Linux sysfs/evdev/V4L2/IIO |
| `hardware`（`P018 Battery.list`） | `hardware.power.read` | `unsupported`（`TS2684` + `-5`） | Win Power API；Linux `/sys/class/power_supply` |
| `platform`（`P019`/`P022`/`P023` 收口） | `platform.environment.read` / `platform.process.read` | `P019` `degraded`；`ProcessInfo` `unsupported` | Win Locale/TZ、Linux locale/tzdata；`ProcessInfo` 仅白名单参数与目录名 |

### platformLegacyClosureTable [附录 C：`platform/plan/0001`–`0002` 历史能力全量收口裁决]

- **`P012`–`P016`（InputDevice/Peripheral/AudioDevice/Camera/Sensor）**：归入 `@openfsn/ofsl-hardware` 下独立只读单元 `hardware_peripherals`（`70000`，`binaryUnit: ofsl_hardware_peripherals`，`hardware.peripherals.read`），仅静态枚举、严禁打开流或采集原始序列号。
- **`P018 Battery.list`**：正式裁决归入 `hardware` 单元（紧邻既有 `P017 Power.info`，复用 `hardware.power.read` 与 `ofsl_hardware`），不废止、不另建单元。
- **`P019 Environment.info`**：保留于 `platform` 单元增补实现（仅 `preferredLanguages`/`region`/`timeZoneId`，不读任意环境变量）。
- **`P022 Process.readArguments` & `P023 Process.readWorkingDirectory`**：统一收口至既有 `ofsl/dsl/modules/platform/platform.ofsl.ts:152-158,303-315` 的最小脱敏 `ProcessInfo`（`whitelistedArguments` + `workingDirectoryName`），**绝不恢复无白名单全量 `argv` 或原始完整工作目录路径**。
