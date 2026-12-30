---
id: ofsl-rfc-0060-intl-zero-icu4c-and-hw-l4-attestation
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: _cross-module
version: "1.1.0"
datetime: "2026-12-26T09:05:00+08:00"
rfc: "0060"
title: intl-zero-icu4c-and-hw-l4-attestation
created: "2026-12-26"
owners: OpenFSN
approvers: "OFSL-maintainer"
triggers: new_module, module_dependency, runtime_pal_public_surface
related_prs: none
supersedes: none
superseded_by: none
---

# title [RFC-0060 v2.23 零 ICU4C @openfsn/ofsl-intl、@openfsn/ofsl-language 晋升与 HW-L4 三段式隔离硬件证明决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

确立 `v2.23` 方案 A 100% 零新增三方库下三项核心边界：零 `ICU4C` `@openfsn/ofsl-intl`（`base: 62000`，复用仓内既有 `ofsl_libunicode` + `ofsl_cctz` 含嵌入式 IANA tzdata + 轻量内置 CLDR 核心规则，`.wasm` 远小于 `4 MiB` 并落实 `SEC-11`）、`@openfsn/ofsl-language` 沿用已 `accepted` `RFC-0024` 免重审晋升 `activeProfiles`，以及 `HW-L4` 三段式物理隔离硬件证明架构（`hardware_attestation` `63000` + `format_cbor` 隔离解码 + `device_identity.verifyAttestation` 纯值静链 `ofsl_botan` 与防伪三锚点）。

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

为 `v2.23`（[Plan0015](../_cross-module/plan/0015-ofsl-v2-23-format-intl-and-attestation-plan.md)）冻结零 `ICU4C` 国际化模块 `@openfsn/ofsl-intl`、既有 `@openfsn/ofsl-language` 晋升 `activeProfiles` 路径，以及 `HW-L4` 硬件证明的三段式隔离架构、P14 `hardware.attest` 权限、防伪三锚点与离线闭环验收边界。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`v2.21` 通过 [RFC-0057](RFC-0057-hardware-profile-and-device-identity.md) 交付了 `HW-L0`–`HW-L3` 硬件画像与纯计算 `@openfsn/ofsl-device-identity`，并将 `HW-L4` 硬件私钥签名挑战留至 `v2.23`；`RFC-0024` 已 `accepted` 且 `cpp/core/language/` 已落地 v2.0 实现。2026-12-25 核心维护者正式批准 **方案 A（`v2.21`–`v2.25` 全程 100% 零新增三方开源库）**，彻底放弃引入重型 `ICU4C` 与外部 `.dat` 裁剪流程，最大化复用仓内既有 `ofsl_libunicode`、`ofsl_cctz`（含嵌入式 IANA tzdata `2026f`）与 `ofsl_botan`（Botan 3.7.1）。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 国际化、硬件/安全内核研发人员、`cpp/core/{intl,language,hardware,device_identity}/` 维护者、CI/Fuzz 工程师及独立安全审查员。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 `@openfsn/ofsl-intl`（`62000`）、`@openfsn/ofsl-language` 晋升 `activeProfiles`、`@openfsn/ofsl-hardware` 组合包下新增 `hardware_attestation`（`63000`）及 `device_identity.verifyAttestation` 纯值校验接口。不覆盖机器翻译/业务词典编排（P11）、全量长尾 ICU 历法（如稀有非公历小众变体）或 iOS App Attest 在线服务器强耦合验证（单列为授权后可选验收、不入离线门禁）。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

批准以下三项零新库架构决策并放行 `Plan0015` Wave 1B/Wave 2 实施（号段、三段链路与 6 维/P14 矩阵详见附录 A–C）：

1. **零 `ICU4C` `@openfsn/ofsl-intl`（按包一二进制，`base: 62000`）**：彻底放弃 `ICU4C`/Rust/`ICU4X`/外部 `.dat` 与 Python 脚本；独立契约单元 `intl`、`binaryUnit: "ofsl_intl"`、全 6 维 `supported`、`requires: []`。私有静链仓内既有 `ofsl_libunicode`（`NFC`/`NFD`/`NFKC`/`NFKD` 与大小写映射）与 `ofsl_cctz`（含嵌入式纯内存 IANA tzdata `2026f`，零宿主文件/外网访问），叠加紧凑静态只读 CLDR 核心规则（BCP-47、数字/货币/日期时间、复数及主流 locale 排序与词句分段），零全局可变 locale 状态，**`.wasm` 体积远小于 `4 MiB`**；落实 `SEC-11`（拒 Overlong UTF-8 与孤立代理项、滤 BiDi 控制符、强制先归一化再鉴权）。
2. **`@openfsn/ofsl-language` 晋升 `activeProfiles`（免重审 `RFC-0024`）**：沿用已 `accepted` 的 [RFC-0024](RFC-0024-language-v2-unified-translation-and-deferred-callback.md) 免重复审批；于 Wave 1B 刷新 [language/plan/0002](../language/plan/0002-language-v2-unified-translation-plan.md) 与 `tests/modules/language/vectors/smoke.json` 对齐已实现的 v2.0 `create`/`configure`/`trans`/`destroy` 源码，清理无状态 `@ofsl.thread_safe false` 后晋升 `activeProfiles`（全仓达 72 单元 / 39 profiles）。
3. **`HW-L4` 三段式物理隔离证明与防伪防线（严守 H3/P9，单元间仅值传递）**：
   - 第 1 段：`hardware_attestation`（`63000`，`ofsl_hardware_attestation`，归属 `@openfsn/ofsl-hardware` 组合包）声明 P14 `hardware.attest`、`web=unsupported`（`TS2684` + `-5`）与 `tpmMaxCallsPerMin = 30` 限流；采集 TPM/TEE 原始证明载荷。
   - 第 2 段：`format_cbor`（`60000`，见 [RFC-0059](RFC-0059-format-zero-oss-parsers-and-html-sanitizer.md)）独立隔离解析不可信 CBOR/COSE 信封。
   - 第 3 段：`device_identity.verifyAttestation`（`47000`，6 端 `supported`）仅收纯值并私有静链仓内既有 `ofsl_botan`（**严禁 CBOR 代码进入 `ofsl_device_identity`**），强制三项防伪锚点（受信任厂商 Root CA 离线锚点、TPM AK/TEE 硬件私钥不可导出扩展、会话上下文绑定）+ 服务端权威时间防回拨 + Nonce/`keyVersion` 防重放降级 + 纯内存热更新 CRL 吊销；iOS 在线校验单列可选、不入离线门禁。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 方案 A：零 `ICU4C`（`ofsl_libunicode`+`ofsl_cctz`+轻量 CLDR）+ 免重审晋升 `language` + `HW-L4` 三段隔离（`ofsl_botan` 纯值校验） | 是 | 100% 零新增三方库；`.wasm` 远 `< 4 MiB`；无 `.dat`/Python 维护负担；彻底隔离 CBOR 高危解析与 `device_identity` | 轻量内置 CLDR 聚焦主流 locale 与核心规则，不覆盖极少数小众历法 | 完全符合维护者方案 A 决议、体积预算与零信任隔离要求 |
| 方案 B：引入 `ICU4C` 并离线裁剪静态 `.dat` 入仓 | 否 | 覆盖极长尾 locale 与全部历法 | 违反方案 A 零新库原则；上游源码与构建链庞大、跨平台裁剪维护复杂且逼近 `4 MiB` 体积红线 | 仓内已有 `ofsl_libunicode` 与嵌入式 `ofsl_cctz`，引入 `ICU4C` 性价比极低 |
| 方案 C：在 `device_identity` 内直接集成 CBOR 解析器，或将 `hardware_attestation` 合并进已有只读 `hardware` 单元 | 否 | 减少一次单元间值传递 | CBOR 漏洞直击纯计算验签核心；高敏签名权限与只读画像权限混杂在同一高权限二进制内 | 违背最小权限原则、P14 细粒度隔离与 H3/P9 故障隔离边界 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

`@openfsn/ofsl-intl` 摆脱了 `ICU4C` 数十 MB 数据包与复杂跨平台交叉构建包袱，实现极小 `.wasm` 体积与零宿主文件系统依赖；`@openfsn/ofsl-language` 顺利晋升补齐完整国际化闭环；`HW-L4` 三段式物理隔离将不可信 CBOR/COSE 解码、高敏硬件签名采集与纯密码学验证严格解耦，离线即可 100% 验证防伪三锚点与热更新 CRL。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

轻量内置 CLDR 规则在长尾罕见 locale 复数/排序上可能存在覆盖盲区；`HW-L4` 并发热更新 CRL 时若锁/快照管理不当可能引发 UAF 或撕裂读；无宿主机真实 TPM/移动设备环境下部分平台硬件采集路径仅能依靠离线夹具验证。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

Wave 1B 为 `ofsl-intl` 明确主流 locale 确定性规则集、BCP-47 父标签回退与 Unicode 根规则，补齐 `tests/fuzz/intl/corpus/` 与 P5 六端同向量；Wave 2 为 `verifyAttestation` 的热更新 CRL 采用不可变快照替换并执行 ≥1000 次并发热吊销压测 + 双端 ASan+UBSan 零 UAF 验收；在 `tests/hardware/` 与 `tests/device_identity/` 建立全套离线防伪三锚点/回拨/重放/降级负测，无宿主机移动真机与 iOS 在线校验显式标注 `pending`/可选，绝不伪造通过。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc0060-intl-zero-icu4c-and-sec11: 彻底放弃ICU4C/ICU4X/外部.dat与Python裁剪；@openfsn/ofsl-intl(单元intl, binaryUnit ofsl_intl, base=62000, 全6维supported, requires=[])私有复用仓内既有ofsl_libunicode与ofsl_cctz(含嵌入式IANA tzdata)并内置轻量静态只读CLDR核心规则，零全局可变locale状态、.wasm体积远小于4 MiB，严格落实SEC-11(拒Overlong UTF-8与孤立代理项、滤BiDi控制符、先归一化再鉴权); bind=feature/rfc0060-intl-zero-icu4c
- policy/rfc0060-language-active-promotion: 沿用已accepted的RFC-0024免重复审批；同步刷新language/plan/0002与v2.0 smoke.json、清理无状态@ofsl.thread_safe后将@openfsn/ofsl-language正式晋升至activeProfiles; bind=feature/rfc0060-language-active-promotion
- policy/rfc0060-hw-l4-three-stage-isolation: HW-L4强制三段式物理隔离(守H3/P9零跨单元句柄与C ABI互调)：独立高敏单元hardware_attestation(base=63000,归属@openfsn/ofsl-hardware组合包,强制P14 hardware.attest权限、web=unsupported与tpmMaxCallsPerMin限流)负责采集；format_cbor(60000)独立解析不可信CBOR/COSE；device_identity.verifyAttestation(47000,6端supported)仅收纯值并私有静链仓内ofsl_botan，严禁任何CBOR解析代码进入ofsl_device_identity; bind=feature/rfc0060-hw-l4-attestation-unit,feature/rfc0060-device-identity-verify-and-gate
- policy/rfc0060-hw-l4-anti-forgery-anchors: device_identity.verifyAttestation离线验证强制Fail-Closed落实三项防伪锚点(受信任厂商Root CA离线锚点、TPM AK/TEE硬件私钥不可导出扩展、会话/业务上下文绑定)叠加服务端权威时间防回拨、一次性Nonce与单调keyVersion防重放降级及纯内存热更新CRL吊销(并发压测0 UAF)；iOS App Attest在线服务器校验单列可选不入离线门禁; bind=feature/rfc0060-device-identity-verify-and-gate

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted（v2.23 1.1.0 终态交付完成，4/4 feature 全部 done，独审 VERDICT: PASS）

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

已达成 `v2.23` 零 `ICU4C` Intl、`language` 激活与 `HW-L4` 三段隔离硬件证明验收目标，维持 72 单元 / 39 `activeProfiles` 零新库基线。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

4/4 关联功能全部置 `done`：`ofsl_intl.wasm` 实测 `1,938,983 B`（远小于 `4 MiB`），`@openfsn/ofsl-language` 已正式激活进入 `activeProfiles`，`HW-L4` 三段隔离与真密码学防伪三锚点离线闭环全部通过三端验收、ASan+UBSan+LSan、`ci:fast` 31/31 及独审 `VERDICT: PASS`（26/26 CLOSED；iOS 在线与无宿主机移动真机单列可选/`pending`）。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1.0 | 2026-12-26 | `v2.23` 终态验收闭合：4/4 `featureList` 置 `done`，追加终态 `pass` 记录（`ofsl_intl.wasm = 1,938,983 B << 4 MiB`、`language` 晋升 `activeProfiles`、`HW-L4` 真密码学防伪三锚点、三端 Fuzz/ASan+UBSan+LSan 与独审 `VERDICT: PASS`），保持 `status: accepted`。
- 1.0.0 | 2026-12-26 | 正式生效（`status: accepted`，基于 2026-12-25 核心维护者批准的方案 A 零新增三方库决议）：冻结零 `ICU4C` `@openfsn/ofsl-intl`（`62000`）、免重审 `RFC-0024` 晋升 `@openfsn/ofsl-language` 及 `HW-L4` 三段式隔离证明（`hardware_attestation` `63000` + `format_cbor` + `device_identity.verifyAttestation` 静链 `ofsl_botan`）与防伪三锚点，放行 `Plan0015` Wave 1B/Wave 2。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc0060-intl-zero-icu4c: done: 落地零ICU4C @openfsn/ofsl-intl(62000，复用ofsl_libunicode+ofsl_cctz含嵌入式IANA tzdata+轻量内置CLDR核心规则，落实SEC-11与.wasm远<4MiB); type=code; files=ofsl/registry/modules.json,ofsl/registry/errors.json,cmake/ofsl-libunicode.cmake,cmake/ofsl-cctz.cmake; tests=scripts/ci/ofsl-ci.mjs
- feature/rfc0060-language-active-promotion: done: 刷新language/plan/0002与v2.0 smoke.json、清理无状态@ofsl.thread_safe并晋升@openfsn/ofsl-language进入activeProfiles(沿用accepted RFC-0024免重审); type=code; files=ofsl/dsl/modules/language/language.ofsl.ts,ofsl/registry/modules.json,tests/modules/language/vectors/smoke.json; tests=tests/modules/language/vectors/smoke.json
- feature/rfc0060-hw-l4-attestation-unit: done: 落地@openfsn/ofsl-hardware组合包下独立高敏单元hardware_attestation(63000,P14 hardware.attest,web=unsupported,tpmMaxCallsPerMin限流与上下文绑定挑战); type=code; files=ofsl/registry/modules.json,ofsl/registry/errors.json,ofsl/dsl/modules/hardware/hardware.ofsl.ts; tests=scripts/ci/ofsl-ci.mjs
- feature/rfc0060-device-identity-verify-and-gate: done: 落地device_identity.verifyAttestation纯值校验(私有静链ofsl_botan禁含CBOR、防伪三锚点、服务端权威时间/Nonce/keyVersion/热更新CRL)与intl语料/并发压测/ASan+UBSan验收; type=code; files=ofsl/dsl/modules/device_identity/device_identity.ofsl.ts,tests/security/security-matrix.json; tests=scripts/ci/ofsl-ci.mjs

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0060-v223-final-acceptance: pass: v2.23(Plan0015)零ICU4C与HW-L4终态验收通过：@openfsn/ofsl-intl(62000)复用ofsl_libunicode+ofsl_cctz+轻量CLDR，实测ofsl_intl.wasm=1,938,983 B(<<4 MiB)且SEC-11/P5全绿；@openfsn/ofsl-language刷新smoke.json并正式晋升activeProfiles；HW-L4三段物理隔离(hardware_attestation 63000+format_cbor+device_identity静链ofsl_botan)落实真密码学防伪三锚点、权威时间/Nonce/keyVersion/热更新CRL并发0 UAF，双端ASan+UBSan+LSan、19-Parser三端Fuzz与ci:fast 31/31通过，原独立只读审查官签发VERDICT PASS(26/26 CLOSED); tests=scripts/ci/ofsl-ci.mjs,tests/modules/language/vectors/smoke.json; covers=policy/rfc0060-intl-zero-icu4c-and-sec11,policy/rfc0060-language-active-promotion,policy/rfc0060-hw-l4-three-stage-isolation,policy/rfc0060-hw-l4-anti-forgery-anchors; reviewed=OFSL-independent-audit; datetime=2026-12-26T09:05:00+08:00
- test/rfc0060-accepted: pass: 依据2026-12-25核心维护者批准的方案A零新增三方库决议正式生效RFC-0060：冻结零ICU4C @openfsn/ofsl-intl(62000)、免重审RFC-0024晋升@openfsn/ofsl-language及HW-L4三段式隔离硬件证明(hardware_attestation 63000+format_cbor+device_identity.verifyAttestation静链ofsl_botan)与防伪三锚点，放行Plan0015 Wave 1B/Wave 2，不代替代码实现或验收; covers=policy/rfc0060-intl-zero-icu4c-and-sec11,policy/rfc0060-language-active-promotion,policy/rfc0060-hw-l4-three-stage-isolation,policy/rfc0060-hw-l4-anti-forgery-anchors; reviewed=OFSL-maintainer; datetime=2026-12-26T00:05:00+08:00
- test/rfc0060-wave1-wave2-impl: pending: 待Wave 1B与Wave 2实施后完成intl .wasm远<4MiB与SEC-11/BCP-47/CLDR P5同向量、language smoke.json全绿、HW-L4缺失hardware.attest/非Root CA/软件自签/中继错配/时钟回拨/重放降级/热更新CRL负测、intl语料及双端ASan+UBSan零报告验收; covers=policy/rfc0060-intl-zero-icu4c-and-sec11,policy/rfc0060-language-active-promotion,policy/rfc0060-hw-l4-three-stage-isolation,policy/rfc0060-hw-l4-anti-forgery-anchors; reviewed=OFSL-engineer; datetime=2026-12-26T00:04:00+08:00

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

- BCP 47（RFC 5646 语言标签）、Unicode UAX #15（规范化）、UAX #9（BiDi 双向算法）与 Unicode CLDR 核心复数/格式规范
- TCG TPM 2.0 Library Specification（`TPM2_MakeCredential`/`ActivateCredential`/`Quote`）、Android Hardware-backed Key Attestation 与 Apple App Attest 规范

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

- [Plan0011 总路线](../_cross-module/plan/0011-ofsl-v2-20-to-v2-25-master-roadmap-plan.md)
- [Plan0015 v2.23 开发方案](../_cross-module/plan/0015-ofsl-v2-23-format-intl-and-attestation-plan.md)
- [Spec0003 安全基线](../_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md)
- [Spec0004 威胁矩阵与修复目录](../_cross-module/spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md)
- [RFC-0024 Language v2 统一翻译](RFC-0024-language-v2-unified-translation-and-deferred-callback.md)
- [RFC-0057 硬件画像与设备指纹](RFC-0057-hardware-profile-and-device-identity.md)
- [RFC-0059 零新库 Format 与 HTML 清洗](RFC-0059-format-zero-oss-parsers-and-html-sanitizer.md)

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### intlAndHwUnitAllocation [附录 A：v2.23 Intl、Language 与 HW-L4 单元及号段表]

| 契约单元 | 所属包 | `binaryUnit` | 错误号段 `base` | 零新库复用与边界 |
|---|---|---|---|---|
| `intl` | `@openfsn/ofsl-intl` | `ofsl_intl` | `62000` | 私有复用 `ofsl_libunicode` + `ofsl_cctz`（嵌入式 IANA tzdata `2026f`）+ 轻量内置 CLDR 核心规则，`.wasm` 远 `< 4 MiB` |
| `language`（晋升） | `@openfsn/ofsl-language` | `ofsl_language` | 既有 `6000` | 沿用 `RFC-0024`（accepted），刷新 `smoke.json` 与 `plan/0002` 晋升 `activeProfiles` |
| `hardware_attestation` | `@openfsn/ofsl-hardware`（组合包） | `ofsl_hardware_attestation` | `63000` | 独立高敏单元；Win `Tbs.dll`/Linux `/dev/tpmrm0`/Android KeyStore/iOS App Attest 原始载荷；P14 `hardware.attest` |
| `device_identity`（扩展） | `@openfsn/ofsl-device-identity` | `ofsl_device_identity` | 既有 `47000` | 新增纯值 `verifyAttestation`，私有静链 `ofsl_botan`（Botan 3.7.1），**禁含任何 CBOR 解析代码** |

### hwL4ThreeStageFlow [附录 B：HW-L4 三段式隔离链路与防伪校验清单]

- **三段调用链**：`hardware_attestation`（高敏采集，P14 `hardware.attest`，Win `Tbs.dll`/Linux `/dev/tpmrm0`/Android KeyStore/iOS App Attest，复用 `tpmMaxCallsPerMin = 30` 限流） → 纯值输出不可信载荷 → `format_cbor`（独立高危二进制解码 CBOR/COSE） → 规范纯值结构体 → `device_identity.verifyAttestation`（纯计算静链 `ofsl_botan`，6 端 `supported`，严禁含 CBOR 代码）。
- **必过防伪检查项**：① 厂商 Root CA 离线信任锚点命中（TPM EK / Android Hardware Attestation Root CA，`x509MaxCertBytes <= 1 MiB`、`x509MaxChainDepth <= 16`）；② TPM AK `MakeCredential`/`ActivateCredential` 或 TEE 硬件私钥不可导出扩展校验（拒软件密钥）；③ 挑战摘要匹配 `nonce || fingerprintDigest || principal/appId || keyVersion || sessionContext`（防真机农场中继代签）；④ 服务端权威时间有效期校验（防客户端时钟回拨）；⑤ Nonce 一次性与 `keyVersion` 单调性防重放降级；⑥ 纯内存热更新 CRL 吊销核验（离线不联网、`requireRevocationInfo=true` 缺 CRL 必拒、并发热换 ≥1000 次 0 UAF）。

### sixDimAndP14Matrix [附录 C：6 维 @ofsl.target_support 与 P14 权限矩阵]

| 单元 / 能力域 | P14 `attributes.requires` | `web` 状态与诊断 | Native 5 端边界 |
|---|---|---|---|
| `intl`（`@openfsn/ofsl-intl`） | `[]` | **`supported`** | 全 6 端 `supported`（P5 同向量；零全局 locale；`SEC-11` 全覆盖） |
| `language`（`@openfsn/ofsl-language`） | `[]` | **`supported`** | 全 6 端 `supported`（P5 同向量；晋升 `activeProfiles`） |
| `hardware_attestation` | `["hardware.attest"]` | `unsupported`（`TS2684` + `-5`） | Win/Linux TPM 裸帧必绿；Android/iOS 无宿主机冒烟标 `pending`（6 维声明 PASS）；iOS 在线校验单列可选 |
| `device_identity.verifyAttestation` | `[]` | **`supported`** | 全 6 端 `supported`（纯值静链 `ofsl_botan`，离线 100% 闭环验证防伪三锚点与热更新 CRL） |
