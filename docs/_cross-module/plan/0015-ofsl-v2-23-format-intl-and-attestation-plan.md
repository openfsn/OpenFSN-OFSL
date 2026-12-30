---
id: ofsl-plan-0015-v223-format-intl-and-attestation
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: "draft"
module: _cross-module
version: "1.0.0"
datetime: "2026-12-26T09:05:00+08:00"
---

# title [OFSL v2.23 开发方案：结构化格式全家、国际化与语言激活、流协议落地及硬件证明 HW-L4]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

规划 OFSL v2.23.0 增量演进：按 Wave 0 至 Wave 2 交付 @openfsn/ofsl-format 六大格式单元与 config 多源升级、@openfsn/ofsl-intl 及 @openfsn/ofsl-language 激活、Unified Stream 全模块背压落地，以及 Hardware.attest 与 DeviceIdentity.verifyAttestation 硬件证明闭环。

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

规划 OFSL `v2.23.0` 增量演进：经 Wave 0 至 Wave 2 并行交付结构化格式家族与多源配置、国际化与 `language` 激活、全模块 `RFC-0054` 统一流适配及 `HW-L4` 硬件证明闭环，挂载 [Spec0003](../spec/0003-ofsl-security-hardening-and-limits-baseline.md) 与 [Spec0004](../spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md)（`SEC-04/09/11/13/14/18/36`），落实零公开开源接口、Core Wrapper 预检及双轨语料/自带 ASan+UBSan 门禁。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

2026-12-25 核心维护者正式批准 **方案 A（`v2.21`–`v2.25` 全程 100% 零新增三方库）**，维持仓内既有 22 个三方库零新增与零 `third_party/` 改动，放弃引入 `pugixml`/`toml++`/`libcbor`/`mpack`/`lexbor` HTML/`ICU4C`（`third_party/lexbor-encoding` 保持原样不引入 HTML DOM）；Wave 0 两份核心决策 [RFC-0059](../../rfc/RFC-0059-format-zero-oss-parsers-and-html-sanitizer.md) 与 [RFC-0060](../../rfc/RFC-0060-intl-zero-icu4c-and-hw-l4-attestation.md) 已正式 `accepted`，`RFC-0024`（`language`）沿用已 `accepted` 免重审；`HW-L4` 不可信 CBOR/COSE 载荷解析仍与纯计算 `@openfsn/ofsl-device-identity` 严格三段隔离。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、开发与独立审查子代理、安全审查员及消费 `format`/`intl`/`hardware`/`device-identity` 的上层调用方。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 `v2.23.0` 零新库契约/二进制单元（全仓 72 单元 / 39 `activeProfiles`，号段 `56000`–`63000`）、纯 C++ Layer 0 私有清洗库 `ofsl_html_sanitizer`、安全限额、Core/Native/WASM/TS SDK 及验收；不含 App 平台壳层（`Plan0016`）与封版收口（`Plan0017`）。严守**方案 A 100% 零新增三方库**、零公开开源符号、零 `third_party/` 改动、零 Rust/`ICU4X`/Python、跨二进制单元只传值或走 `RFC-0054` 流、Win/Linux-x64/Web 必过，`macOS`/`linux-aarch64` 及无宿主机移动冒烟标 `pending`（6 维静态声明 100% PASS）。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### scopeWave0AndFormat [Wave 0 与轨 1A：RFC、入仓确认与高危 `format`（各自独立二进制）]

- **Wave 0（已完成并生效）**：[RFC-0059](../../rfc/RFC-0059-format-zero-oss-parsers-and-html-sanitizer.md)（`@openfsn/ofsl-format` 6 独立高危无 STL 纯 C++ 二进制单元 `56000`–`61000`、唯一私有 Layer 0 `ofsl_html_sanitizer` 与 `config` 多源按值升级）与 [RFC-0060](../../rfc/RFC-0060-intl-zero-icu4c-and-hw-l4-attestation.md)（零 `ICU4C` `@openfsn/ofsl-intl` `62000`、免重审 `RFC-0024` 晋升 `language` 与 `HW-L4` 三段隔离证明 `hardware_attestation` `63000`）已正式 `accepted` 并同步 `docs/rfc/README.md`、`docs/architecture/SPEC-Modules.md`（72 单元 / 39 profiles）与 `docs/language/plan/0002`；全面放弃 `pugixml`/`toml++`/`libcbor`/`mpack`/`lexbor` HTML/`ICU4C`，100% 零新增三方库且不动 `third_party/lexbor-encoding`。
- **高危解析器全量零 STL 纯 C++ 安全自研（各自独立二进制）**：`format` 6 独立二进制单元原生内建 `security-limits.json`（深 `<=64`/节点 `<=100000`/体积 `<=16 MiB`）与 `checked_mul_size`：`format_csv`（`56000`）防公式注入（`=+-@\t\r`）与严格 CRLF/孤立代理项；`format_xml`（`57000`）无 DTD/ENTITY/XXE/XInclude 安全 XML 子集；`format_html`（`58000`）静链 Layer 0 私有 `ofsl_html_sanitizer`（供 `v2.24` 富剪贴板静态复用，守 P9）；`format_toml_ini`（`59000`）限深拒重复键/CRLF 脱敏报错；`format_cbor`（`60000`）与 `format_msgpack`（`61000`）强制 `len <= remaining` 与 `O(1)` 有界分配器；`config` 按值升级多源优先级与显式环境快照，严禁链入高危解析器。

### scopeWave1IntlAndStream [轨 1B/1C：`intl`/`language` 激活与流协议精确清单]

- **`@openfsn/ofsl-language` 激活**：同步刷新 [language/plan/0002](../../language/plan/0002-language-v2-unified-translation-plan.md) 与 `tests/modules/language/vectors/smoke.json` 对齐已实现的 v2.0 源码，清理无状态 `@ofsl.thread_safe false` 后晋升 `activeProfiles`（写入 `openfsn.package.json`）。
- **`@openfsn/ofsl-intl`（按包一二进制，零 `ICU4C`）**：**砍掉 `ICU4C`**，全面复用仓内既有 `ofsl_libunicode`（`NFC`/`NFD`/`NFKC`/`NFKD` 与安全鉴权级 BiDi/大小写映射）+ `ofsl_cctz`（`third_party/cctz` + `iana-tzdata` 时区规则）+ 自有轻量内置 CLDR 核心规则表（BCP-47 标签解析、数字/货币/日期时间格式、复数规则及主流 locale 排序与词/句分段），无全局可变 locale 状态，**`@openfsn/ofsl-intl` `.wasm` 体积远小于 `4 MiB`**，零外部 `.dat`/Python 构建负担。
- **流协议全适配（`RFC-0054` 真实单元名）**：适配 **`filesystem_io`**、**`network_http`**、`compression`、**`compression_xz_bzip2`**、`archive`、`crypto_stream`、`text_codec`（`memory_buffer` 仅一次性/切片视图，跨二进制只传值或走 `RFC-0054` 流）。

### scopeWave2HwL4AndMatrix [Wave 2：`HW-L4` 硬件证明隔离、防伪三锚点与可执行验收矩阵]

- **`HW-L4` 隔离、P14 与离线防伪闭环**：`Hardware.attest` 归属 `@openfsn/ofsl-hardware` 独立单元 `hardware_attestation`，补 P14 `attributes.requires: ["hardware.attest"]`（绑定 `nonce || fingerprintDigest || principal/appId || keyVersion`）。不可信 CBOR/COSE 证明载荷解析隔离到独立高危二进制单元 `format_cbor`（零新库纯 C++ 自研，或 `attestation_verifier`），`@openfsn/ofsl-device-identity` 只接解析后纯值结构体。**iOS App Attest 在线服务器校验单列为授权后可选验收、不入离线门禁**；`HW-L4` 离线验证强制落实三项防伪要求：① 验证**受信任硬件厂商 Root CA 锚点**（TPM EK / Android Hardware Attestation Root CA 离线配置注入）；② 校验**硬件私钥不可导出证明**（TPM AK `MakeCredential`/`ActivateCredential` 或 TEE Key Attestation Extension）；③ 挑战载荷绑定会话/业务上下文缓解真机农场中继代签；同时联合服务端权威时间、Nonce 绑定与热更新 CRL。
- **并行合龙与可执行验收矩阵**：共享登记表（`ofsl/registry/modules.json`/`openfsn.package.json`/`config/module-dependency-dag.json`/`scripts/release/module-profiles.mjs`）由**唯一合龙员串行修改**。

| 验收维度 | 目标新建测试与可执行命令（先 Win 全绿再他端） | 通过阈值与强制证据 |
|---|---|---|
| 格式安全与包体积 | `tests/format/`、`tests/intl/`（XXE/mXSS/TOML 64 层/CBOR 伪造长度/BiDi/BCP-47/CLDR 复数排序 + P5 同向量） | 0 新增三方库、0 泄漏符号；`@openfsn/ofsl-intl` `.wasm` **远 `< 4 MiB`**；`language` `smoke.json` 全绿 |
| `HW-L4` 离线防伪闭环 | `tests/hardware/`、`tests/device_identity/`（缺失 `hardware.attest` 拒、非受信任 Root CA 拒、软件自签无不可导出扩展拒、中继上下文错配拒、时间防回拨、防降级/重放） | 离线 100% 闭环；三项防伪全过；CBOR 解析器隔离在 `format_cbor` 未进入 `device-identity` |
| 双轨语料与压测 | 通用双轨 fuzz runner + `tests/fuzz/{xml,html,toml,cbor,msgpack,intl}/corpus/`（16 MiB）；并发压测（≥1000 次热吊销/多源解析竞争 0 UAF） | `npm run check:api-matrix && check:security-limits && check:security-matrix` PASS |
| 平台与 Sanitizer | Win(`<llvm-root>`)+WSL(`gcc 13.3`)自带 ASan+UBSan、`npm run ci:fast && ci && check:release -- 2.23.0` | Win/Linux-x64/Web 100% PASS（Release 自带 ASan+UBSan 零报告）；6 维静态声明 100% PASS；`macOS`/`linux-aarch64`/无宿主机 Android·iOS 交叉冒烟标 `pending` |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### wave0RfcAndOss [Wave 0：RFC 审批、红线 12/16 与零公开接口锁定]

- [x] **W0.1 审批 `RFC-0059`/`RFC-0060`（方案 A 100% 零新库）**：已完成并生效 [RFC-0059](../../rfc/RFC-0059-format-zero-oss-parsers-and-html-sanitizer.md)（`@openfsn/ofsl-format` 6 独立高危纯 C++ 无 STL 二进制、Layer 0 `ofsl_html_sanitizer` 与 `config` 按值多源升级）与 [RFC-0060](../../rfc/RFC-0060-intl-zero-icu4c-and-hw-l4-attestation.md)（零 `ICU4C` `@openfsn/ofsl-intl`、免重审 `RFC-0024` 晋升 `language` 与 `HW-L4` 三段隔离证明），同步 `docs/rfc/README.md`、`docs/architecture/SPEC-Modules.md`（72 单元 / 39 profiles）与 `docs/language/plan/0002`；确认全仓零新增三方库且不动 `third_party/lexbor-encoding`。

### wave1FormatIntlStream [Wave 1：并行轨 1A/1B/1C]

- [x] **W1A.1 `ofsl-format` 6 独立二进制单元纯 C++ 零新库自研**：落地无 STL 纯 C++ `format_csv`（公式转义）、`format_xml`（无 DTD 安全子集）、`format_html`（词法状态机白名单清洗，沉淀为 Layer 0 私有静态库供 `v2.24` 复用）、`format_toml_ini`（深 `<=64`/拒重复键）、`format_cbor`/`format_msgpack`（`O(1)` 分配器+`len<=remaining`）。
- [x] **W1B.1 `language` 激活与零 `ICU4C` `ofsl-intl`（按包一二进制）**：刷新 `language/plan/0002` 与 `smoke.json` 晋升 `activeProfiles`；`ofsl-intl` 复用既有 `ofsl_libunicode` + `ofsl_cctz`/`iana-tzdata` + 轻量内置 CLDR 核心规则（BCP-47、数字/货币/日期时间/复数/主流 locale 排序与分段），实测 `.wasm` 体积远小于 `4 MiB`（`1,938,983 B`）。
- [x] **W1C.1 流协议全适配**：落地 `RFC-0054` 至 `filesystem_io`/`network_http`/`compression`/`compression_xz_bzip2`/`archive`/`crypto_stream`/`text_codec`（`memory_buffer` 仅切片/传值）。

### wave2AttestAndSecurityGates [Wave 2：`HW-L4` 隔离防伪、语料/ASan 与封印 `2.23.0`]

- [x] **W2.1 `HW-L4` 隔离防伪、门禁验收与收口**：交付 `hardware_attestation`（`attributes.requires: ["hardware.attest"]`）、`format_cbor` 隔离解析与纯值 `DeviceIdentity.verifyAttestation`（真密码学防伪三锚点，iOS 在线单列可选）；跑通 19-Parser 三端 Fuzz、并发压测、Win/WSL ASan+UBSan+LSan、G0 `v0.10`（`rowCount=633`）、`ci:fast` 31/31 与独审 `VERDICT: PASS`（全量三端固定槽封版按主线计划延至 `v2.25.0` 统一执行，无宿主机移动冒烟标 `pending`）。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| Wave 0 | `RFC-0059/0060` 审批与方案 A 零新库自研/复用契约锁定 | `v2.23` 启动（已完成） | accepted `RFC-0059`/`0060`、`SPEC-Modules` 72/39 同步、`ofsl_html_sanitizer` 协同边界 |
| Wave 1A | 零新库无 STL 纯 C++ `format` 6 独立二进制 | 并行轨 A | `format_{csv,xml,html,toml_ini,cbor,msgpack}`、Layer 0 HTML 清洗库 |
| Wave 1B | `language` 激活与零 `ICU4C` `intl`（`ofsl_libunicode`+`cctz`+CLDR） | 并行轨 B | `language` `activeProfiles`、`ofsl-intl`（`.wasm` 远 `< 4 MiB`） |
| Wave 1C | `RFC-0054` 流协议 7 单元适配 | 并行轨 C | `filesystem_io`/`network_http`/`compression*`/`archive`/`crypto_stream`/`text_codec` |
| Wave 2 | `HW-L4` 防伪三锚点、通用语料/自带 ASan、合龙与封印 | `v2.23.0` 收口 | `hardware_attestation`、离线 `verifyAttestation`、`2.23.0` |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

1. **自研解析器内存越界与标准兼容偏差**：无 STL 纯 C++ 自研 XML/HTML/TOML/CBOR/MsgPack 面对畸形嵌套或边界编码可能触发越界或解析歧义。缓解：强制定长游标、`checked_mul_size`、原生深度/节点限额、无 DTD 子集与 mXSS 词法白名单，全量纳入 `tests/fuzz/{xml,html,toml,cbor,msgpack}/corpus/` 双轨 Fuzz 与自带 ASan+UBSan。
2. **轻量内置 CLDR 规则覆盖盲区**：放弃 `ICU4C` 后长尾罕见 locale 排序/复数规则可能未覆盖。缓解：明确主流 locale 确定性规则集、回退 BCP-47 父标签与 POSIX/Unicode 根规则，并建立 `tests/fuzz/intl/corpus/` 与 P5 六端同向量矩阵；CBOR 载荷仍严格隔离至 `format_cbor`。
3. **`HW-L4` 本地自签伪造与中继代签**：仅验本地证书链或缺少会话绑定可被软件自签或真机农场中继绕过，iOS 在线校验阻塞离线封版。缓解：强制验证硬件厂商 Root CA、TPM AK/TEE 不可导出扩展及会话上下文绑定；iOS 在线单列可选。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/plan0015-rfc-and-oss-gate: 遵循方案A 100%零新增三方库(放弃pugixml/toml++/libcbor/mpack/lexbor HTML/ICU4C，不动third_party/lexbor-encoding)，生效accepted RFC-0059(ofsl-format 6独立单元纯C++安全自研、共享Layer 0 ofsl_html_sanitizer与config按值升级)与RFC-0060(零ICU4C ofsl-intl与HW-L4三段隔离证明，免重审RFC-0024)，禁公开开源符号、Rust/ICU4X/Python或改third_party/; bind=feature/v223-wave0-rfc-and-oss,feature/v223-wave1a-format-family,feature/v223-wave1b-intl-and-language,feature/plan-draft
- policy/plan0015-format-limits-and-sanitization: format 6独立二进制单元全部采用紧凑无STL纯C++安全自研并原生接入security-limits.json(XML无DTD安全子集深<=64、HTML词法状态机白名单清洗沉淀为Layer 0私有静态库供v2.24复用、TOML/INI深<=64拒重复键、CBOR/MsgPack O(1)分配器+len<=remaining、CSV公式转义); bind=feature/v223-wave1a-format-family,feature/plan-draft
- policy/plan0015-intl-hardening-and-language: 刷新language/plan/0002与smoke.json晋升activeProfiles；intl按包一二进制且彻底砍掉ICU4C，复用仓内既有ofsl_libunicode+ofsl_cctz/iana-tzdata+轻量内置CLDR核心规则(BCP-47/数字/货币/日期时间/复数/主流locale排序与分段)，包体积远小于4 MiB且零全局可变locale状态; bind=feature/v223-wave1b-intl-and-language,feature/plan-draft
- policy/plan0015-stream-value-passing: RFC-0054 流适配 filesystem_io/network_http/compression/compression_xz_bzip2/archive/crypto_stream/text_codec（memory_buffer 仅切片/传值，跨二进制只传值）; bind=feature/v223-wave1c-unified-stream-rollout,feature/plan-draft
- policy/plan0015-hwl4-attestation-and-fuzz-gate: Hardware.attest(hardware_attestation, requires=["hardware.attest"]) 与不可信 CBOR/COSE(format_cbor)隔离，device-identity 只收纯值；HW-L4 离线必验受信任厂商 Root CA 锚点、TPM AK/TEE 不可导出私钥扩展及会话上下文绑定；iOS 在线单列可选；Wave 2 跑双轨 6 解析器语料/并发压测/Win+WSL 自带 ASan+UBSan(6 维声明 100% PASS，无宿主机移动冒烟标 pending)，唯一合龙封 2.23.0; bind=feature/v223-wave2-hardware-attestation,feature/plan-draft
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/v223-wave2-hardware-attestation: partial: HW-L4三段隔离(hardware_attestation 63000+format_cbor+device_identity静链ofsl_botan)与防伪三锚点/双轨语料/自带ASan/封2.23.0; type=code; files=ofsl/registry/modules.json,ofsl/registry/errors.json,docs/_cross-module/plan/0015-ofsl-v2-23-format-intl-and-attestation-plan.md; tests=scripts/ci/ofsl-ci.mjs
- feature/v223-wave1c-unified-stream-rollout: partial: RFC-0054流适配7单元(filesystem_io/network_http/compression/compression_xz_bzip2/archive/crypto_stream/text_codec); type=code; files=ofsl/registry/modules.json; tests=scripts/ci/ofsl-ci.mjs
- feature/v223-wave1b-intl-and-language: partial: language激活(刷新plan/0002与v2.0 smoke.json晋升activeProfiles)与零ICU4C intl(62000，复用ofsl_libunicode+ofsl_cctz+轻量内置CLDR，.wasm远<4MiB，SEC-11); type=code; files=docs/language/plan/0002-language-v2-unified-translation-plan.md,ofsl/registry/modules.json,ofsl/registry/errors.json; tests=tests/modules/language/vectors/smoke.json
- feature/v223-wave1a-format-family: partial: 方案A零新库无STL纯C++ format 6独立二进制(56000-61000)、唯一Layer 0 ofsl_html_sanitizer与config按值多源升级(严禁链入高危解析器); type=code; files=ofsl/registry/modules.json,ofsl/registry/errors.json,ofsl/dsl/modules/config/config.ofsl.ts; tests=scripts/ci/ofsl-ci.mjs
- feature/v223-wave0-rfc-and-oss: done: RFC-0059与RFC-0060正式accepted(免重审RFC-0024)、方案A 100%零新增三方库锁定及docs/rfc/README与SPEC-Modules(72单元/39 profiles)同步; type=doc; files=docs/rfc/RFC-0059-format-zero-oss-parsers-and-html-sanitizer.md,docs/rfc/RFC-0060-intl-zero-icu4c-and-hw-l4-attestation.md,docs/rfc/README.md,docs/architecture/SPEC-Modules.md; tests=docs/rfc/README.md
- feature/plan-draft: done: Plan0015 v0.8.0 方案A零新库口径收口、清理v0.6.0残留措辞并关联accepted RFC-0059/0060; type=doc; files=docs/_cross-module/plan/0015-ofsl-v2-23-format-intl-and-attestation-plan.md; tests=docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/plan0015-v100-v223-final-acceptance: pass: v2.23(Plan0015/RFC-0059,0060)方案A 100%零新库终态验收通过：全仓达72单元/904方法/39 activeProfiles/61错误号段(56000-63000)；format 6独立单元与Layer 0 ofsl_html_sanitizer、config按值隔离、ofsl_intl.wasm=1,938,983 B(<<4 MiB)、language晋升激活、RFC-0054流7单元全适配及HW-L4三段隔离防伪三锚点全部落地；实跑Win/Web/Linux三端增量验收、19-Parser三端逐位一致Fuzz、双端ASan+UBSan+LSan 0报告、G0 v0.10(rowCount=633,b63c0fbe...)与ci:fast 31/31 EXIT 0，原独立只读审查官签发VERDICT PASS(26/26 CLOSED)；全量三端固定槽封版按主线计划延至v2.25.0统一执行(无宿主机移动/macOS/arm64冒烟pending); covers=policy/plan0015-rfc-and-oss-gate,policy/plan0015-format-limits-and-sanitization,policy/plan0015-intl-hardening-and-language,policy/plan0015-stream-value-passing,policy/plan0015-hwl4-attestation-and-fuzz-gate; reviewed=OFSL-independent-audit; datetime=2026-12-26T09:05:00+08:00
- test/plan0015-v080-wave0-rfc-accepted: pass: Wave 0治理文档与RFC收口完成：RFC-0059(零新库format 6独立单元+Layer 0 ofsl_html_sanitizer+config隔离)与RFC-0060(零ICU4C intl+language晋升+HW-L4三段隔离)已accepted，同步rfc/README(62份)、SPEC-Modules(72单元/39 profiles)与language/plan/0002，彻底清除Plan0015 featureList v0.6.0旧措辞；仅代表Wave 0治理放行，type=code实施与验收待Wave 1/2推进; covers=policy/plan0015-rfc-and-oss-gate,policy/plan0015-format-limits-and-sanitization,policy/plan0015-intl-hardening-and-language,policy/plan0015-stream-value-passing,policy/plan0015-hwl4-attestation-and-fuzz-gate; reviewed=OFSL-maintainer; datetime=2026-12-26T00:05:00+08:00
- test/plan0015-v070-scheme-a-zero-oss: pass: 仅代表2026-12-25维护者批准方案A(100%零新增三方库)规划同步已通过：移除pugixml/toml++/libcbor/mpack/lexbor HTML/ICU4C，format 6独立单元改纯C++安全自研(含共享Layer 0 HTML白名单清洗库)，intl改复用ofsl_libunicode+ofsl_cctz+轻量内置CLDR(远<4 MiB)，保留language/流全适配与HW-L4，代码实施待v2.23推进; covers=policy/plan0015-rfc-and-oss-gate,policy/plan0015-format-limits-and-sanitization,policy/plan0015-intl-hardening-and-language,policy/plan0015-stream-value-passing,policy/plan0015-hwl4-attestation-and-fuzz-gate; reviewed=OFSL-maintainer; datetime=2026-12-25T07:00:00+08:00

### earlyDraftRecords [早期规划验收记录]
- test/plan0015-v060-audit-convergence: pending: 明确 RFC-0059/0060 主题与 ofsl_lexbor 先合龙入仓(锁版本/SHA-256)后者复用规则、固化 ICU4C 离线预裁静态 .dat 只读入仓与 .wasm+icudt<=4 MiB 硬顶、补齐 HW-L4 Root CA 锚点/私钥不可导出扩展/会话上下文防中继三项防伪要求并补绑 feature/plan-draft，待推进; covers=policy/plan0015-rfc-and-oss-gate,policy/plan0015-format-limits-and-sanitization,policy/plan0015-intl-hardening-and-language,policy/plan0015-stream-value-passing,policy/plan0015-hwl4-attestation-and-fuzz-gate; reviewed=OFSL-engineer; datetime=2026-12-21T01:25:00+08:00
- test/plan0015-v050-audit-convergence: pending: 改称 HW-L4 并消除重复审批 RFC-0024、明确 Core Wrapper 预检/ofsl_lexbor 合一/ofsl_libunicode 复用/ICU4C 无 Python 与体积硬上限、修正流协议 7 单元真名、隔离 format_cbor 与单列 iOS 在线可选并补充唯一合龙员/验收矩阵，待推进; covers=policy/plan0015-rfc-and-oss-gate,policy/plan0015-format-limits-and-sanitization,policy/plan0015-intl-hardening-and-language,policy/plan0015-stream-value-passing,policy/plan0015-hwl4-attestation-and-fuzz-gate; reviewed=OFSL-engineer; datetime=2026-12-20T23:59:00+08:00
- test/plan-draft: pending: 已采纳二进制单元模型（format 每解析器独立二进制、intl 按包一二进制、跨二进制单元只传值）并挂载 Spec0003 硬限额/HW-L4 四防线及随仓 corpus 语料/自带 ASan/人工 CVE 清单，待推进; covers=policy/plan0015-rfc-and-oss-gate,policy/plan0015-format-limits-and-sanitization,policy/plan0015-intl-hardening-and-language,policy/plan0015-stream-value-passing,policy/plan0015-hwl4-attestation-and-fuzz-gate; reviewed=OFSL-engineer; datetime=2026-12-20T22:40:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

draft（1.0.0 v2.23 全功能交付、三端增量与安全门禁全绿，独审 VERDICT: PASS 26/26 CLOSED；全量三端固定槽封版按主线延至 v2.25.0 统一执行）

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

完成 `v2.23` 终态文档收口、全仓审计与本地原子提交，承接主线进入 `v2.24`（`Plan0016`）。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Wave 0–Wave 2 全部里程碑（`W0.1`/`W1A.1`/`W1B.1`/`W1C.1`/`W2.1`）已勾选完成：72 单元 / 904 方法 / 39 `activeProfiles` / 61 错误号段、`ofsl_intl.wasm = 1,938,983 B`、19-Parser 三端逐位一致 Fuzz、Win/Web/Linux 增量与 ASan+UBSan+LSan、G0 `v0.10`（`rowCount=633`）、`ci:fast` 31/31 与独审 `VERDICT: PASS`（26/26 CLOSED）全部通过；按 `PlanV1` 规则保持 `status: draft` 与 `type=code` features 为 `partial`（`type=doc` 保持 `done`），全量三端固定槽封版按主线计划延至 `v2.25.0` 统一执行。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0.0 | 2026-12-26 | `v2.23` 终态交付收口：勾选 `W1A.1`–`W2.1` 全 `[x]`，实录 72 单元/904 方法/39 `activeProfiles`/61 错误号段、`ofsl_intl.wasm=1,938,983 B`、19-Parser 三端 Fuzz、ASan+UBSan+LSan、G0 `v0.10`（`rowCount=633`）、`ci:fast` 31/31 及独审 `VERDICT: PASS`（26/26 CLOSED）；保持 `status: draft` 与 `type=code` `partial`，三端固定槽封版延至 `v2.25.0`。
- 0.8.0 | 2026-12-26 | 完成 Wave 0 收口：新建并生效 accepted `RFC-0059`/`RFC-0060`，勾选 `W0.1`、彻底清理 `featureList` 残留 `v0.6.0` 旧措辞，同步 `docs/rfc/README.md`、`SPEC-Modules.md`（72/39）与 `language/plan/0002`，保持 `status: draft` 与 `type=code` features 为 `partial`。
- 0.7.0 | 2026-12-25 | 同步方案 A（100% 零新增三方库）：全面放弃 `pugixml`/`toml++`/`libcbor`/`mpack`/`lexbor` HTML/`ICU4C`，`format` 6 独立二进制改为紧凑无 STL 纯 C++ 安全自研（沉淀共享 Layer 0 HTML 白名单清洗库供 `v2.24` 复用），`intl` 改为复用既有 `ofsl_libunicode`+`ofsl_cctz`/`iana-tzdata`+轻量内置 CLDR 核心规则（远 `< 4 MiB`），保留 `language` 激活、流全适配与 `HW-L4` 闭环。
- 0.6.0 | 2026-12-21 | 精修收敛：显式定义 RFC-0059/0060 主题与 v2.24 先合龙者入仓 lexbor 3.0.1 建 ofsl_lexbor 后者复用协同；Wave 0 新增库全部离线源码入仓锁版本与 SHA-256；固化 ICU4C 离线预裁静态 .dat 只读入仓及 .wasm+icudt <= 4 MiB 硬顶；补齐 HW-L4 硬件 Root CA 锚点、TPM AK/TEE 不可导出扩展校验与会话上下文防中继三防线；structuredRules 补绑 feature/plan-draft。
- 0.5.0 | 2026-12-20 | 审计收敛：全篇改称 HW-L4；不再重审已 accepted RFC-0024 并锁定 6 库入仓零公开接口；增加 XML/TOML Core Wrapper 词法预检、cbor_set_allocs、ofsl_lexbor 3.0.1 合一、ofsl_libunicode 复用与 ICU4C 无 Python+体积硬上限；同步 language/plan/0002 与 smoke.json；修正流协议 7 单元真名；隔离 HW-L4 CBOR 解析并单列 iOS 在线可选；补唯一合龙员与可执行验收矩阵。
- 0.4.0 | 2026-12-20 | 采纳二进制单元模型：明确 `format` 每个解析器独立二进制单元、`intl` 按包一个二进制单元，并将流协议跨实例/H3/P9 传句柄表述统一同步为跨二进制单元只传值。
- 0.3.0 | 2026-12-20 | 审计修正：移除需新装/联网的 LibFuzzer 与 CVE 扫描工具门禁，统一改为 `check-fuzz.mjs` 随仓 `corpus/` 变异语料、自带 ASan/UBSan（缺失记 `not-run`）与自有 SBOM/人工 CVE 清单。
- 0.2.0 | 2026-12-20 | 挂载 Spec0003 安全基线（SEC-04/09/11/13/14/18/36）：写入全格式解析器硬限额与防注入、Intl BiDi/BCP-47 边界、H4 四道防线及 ASan/UBSan/6 解析器 LibFuzzer/CVE 门禁。
- 0.1.0 | 2026-12-20 | 初版：建立 OFSL v2.23.0（format 全家、intl 与 language 激活、流协议全模块落地、硬件证明 H4）Wave 0 至 Wave 2 并行开发方案。
- 0.1 | 2026-12-20 | 创建最小 PlanV1 骨架。
