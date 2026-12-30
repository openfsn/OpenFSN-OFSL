---
id: ofsl-rfc-0063-cache-and-observability-whitelist-intake
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: _cross-module
version: "1.2.0"
datetime: "2026-12-27T13:35:04+08:00"
rfc: "0063"
title: cache-and-observability-whitelist-intake
created: "2026-12-26"
owners: OpenFSN
approvers: "OFSL-maintainer"
triggers: new_module, module_dependency, runtime_pal_public_surface
related_prs: none
supersedes: none
superseded_by: none
---

# title [RFC-0063 v2.25 方案 A 零新库媒体移出、Cache 与 Observability 白名单准入及安全封版决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

锁定 2026-12-25 核心维护者批准的方案 A 100% 零新增三方库终态决策：从核心仓移出原 7 个重型多媒体开源库与 `media_image`/`media_audio`（不立 `RFC-0062`，维持既有 22 个三方库 / 21 个生产 SBOM 组件零新增、零改 `third_party/`）；修订 `OFSL-Architecture.md:106` 与 `SPEC-Modules.md` 白名单正式纳入独立零新库单单元模块 `@openfsn/ofsl-cache`（`71000`）与 `@openfsn/ofsl-observability`（`72000`，严禁塞入 `ofstd/debug`）；并冻结全仓 `SEC-01..36`（`36/36`，媒体子项 N/A）、`FIX=17/17`、零 `printf`/`console.log` 门禁（唯一显式管控 `cpp/runtime/ofsn_debug.cpp:660`）及 `2.25.0` `RG-Tech` 三端固定槽封版合同。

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

为 `v2.25`（[Plan0017](../_cross-module/plan/0017-ofsl-v2-25-media-and-release-closure-plan.md)）正式固化 2026-12-25 核心维护者批准的方案 A 100% 零新增三方库终态裁决：确认重型多媒体模块与 7 开源解码库移出通用标准库核心仓（永不立 `RFC-0062`），批准修订 `OFSL-Architecture.md:106` 与 `SPEC-Modules.md` 白名单纳入 `@openfsn/ofsl-cache` 与 `@openfsn/ofsl-observability`，并锁定全仓 `SEC-01..36`、`FIX=17/17`、零裸控制台输出门禁及 `2.25.0` `RG-Tech` 三端固定槽封版标准。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSL 定位为通用型跨平台标准库（对齐 TS/Node.js），`v2.20`–`v2.24` 经 [RFC-0044](RFC-0044-archive-module-zero-oss-container.md)、[RFC-0058](RFC-0058-v222-stdlib-core-and-system-primitives.md)、[RFC-0059](RFC-0059-format-zero-oss-parsers-and-html-sanitizer.md)、[RFC-0060](RFC-0060-intl-zero-icu4c-and-hw-l4-attestation.md) 与 [RFC-0061](RFC-0061-v224-app-shell-biometrics-keystore-and-peripherals.md) 持续坚守仓内 22 个三方库零新增并达成 79 契约单元 / 39 `activeProfiles`。2026-12-25 核心维护者最终批准方案 A，决定移出原 `v2.25` 规划的 7 个重型多媒体库及 `media_image`/`media_audio`（不立 `RFC-0062`），将 `v2.25` 聚焦于零新库缓存、独立可观测性包与全仓安全及三端 `2.25.0` 正式封版。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 架构维护者、`cache`/`observability` 内核与运行时开发者、安全审计员、独立审查员及 Release 封版负责人。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 2 个新增独立零新库单单元模块（`cache` `71000`、`observability` `72000`，全仓达 **81 契约单元 / 41 active profiles**）、`OFSL-Architecture.md:106` 与 `SPEC-Modules.md` 白名单修订、22 个三方库（21 个生产 SBOM 组件）零新增锁定及 `SEC-01..36`/`FIX=17/17`/零 `printf`/`console.log`/`2.25.0` `RG-Tech` 封版口径。不覆盖已移出核心仓的 `media_image`/`media_audio` 及未来独立媒体扩展包、不覆盖 ORM 等业务框架、不覆盖须另行授权的 `RG-Public` 公开发布。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

批准方案 A 100% 零新增三方库终态裁决并放行 `Plan0017` Wave 1/Wave 2 实施与 `2.25.0` `RG-Tech` 封版（完整单元号段、安全收口与门禁映射见附录 A–B）：

1. **核心仓移出重型多媒体与零新增三方库终态（不立 `RFC-0062`）**：将原 7 个重型媒体开源库（`libpng`/`libjpeg-turbo`/`libwebp`/`libavif`/`dav1d`/`libopus`/`miniaudio.h`）及 `media_image`/`media_audio` 移出通用标准库核心仓（后续按需作独立扩展包），**不立 `RFC-0062`**；全仓维持既有 **22 个三方库**（**21 个生产 SBOM 组件**，排除测试服务 `mariadb-server`）零新增、严禁修改 `third_party/` 源码或公开三方符号。
2. **修订白名单并纳入 `@openfsn/ofsl-cache`**：修订 `OFSL-Architecture.md:106` 与 `SPEC-Modules.md` 纳入零新库单单元模块 `@openfsn/ofsl-cache`（`cache`/`71000`/`ofsl_cache`，6 端 `supported`）。纯 C++ 有界缓存强限 `10000` 条 / `64 MiB`（计入 `keyLen+valueLen`）；读写与 `close` 均强绑 `ofsn_context_t`（公开 C ABI 沿用 `legacy_literal` 强制 `cache.access` + `cache.tenant.<principalId>` + `cache.runtime.<runtimeId>` fail-closed，Core 内部预留 `managed_r1` 校验路径并禁跨路由接管）；驱逐/过期/删除/清空/销毁全路径 `secure_zero`，≥1000 并发压测 0 UAF。
3. **正式纳入独立包 `@openfsn/ofsl-observability`（严禁塞入 `ofstd/debug`）**：修订 `OFSL-Architecture.md:106` 与 `SPEC-Modules.md`，正式纳入独立零新库单单元模块 `@openfsn/ofsl-observability`（契约单元 `observability`、错误号段 `72000`、`binaryUnit: ofsl_observability`）。统一承载三类基础观测原语：`Metrics`（硬限 `metricsMaxLabelCardinality <= 1024` 防基数爆炸 DoS + CRLF/ANSI/BiDi 与凭据脱敏）、`Stacktrace`（硬限 `<= 64` 帧 + 文件路径与凭据脱敏 + 隐藏原始 ASLR 指针基址）及 W3C Trace Context（`traceparent`/`tracestate` 严格格式解析校验与脱敏透传，对齐 `META-Acceptance §17.2`）；**严禁塞入 `ofstd/debug`**，ORM 等业务框架仍不在白名单内。
4. **锁定全仓安全终态收口与 `2.25.0` `RG-Tech` 封版**：全仓 `SEC-01..36` 达成 **`36/36`**（补齐 `SEC-17` 句柄/连接/缓存耗尽与 `SEC-19` 32 位整数溢出回绕，仅移出核心仓的媒体子项按方案 A 标注 `N/A`）、`FIX=17/17` 零回退；实施全仓零 `printf`/`console.log` 门禁，仅对唯一显式诊断分支 `cpp/runtime/ofsn_debug.cpp:660` 登记明确管控（禁止扩展其他裸控制台输出）；基于干净 `HEAD` 完成 `2.25.0` `RG-Tech` 三端（`windows-x64`/`linux-x64`/`web`）`--mode release` 固定槽封版（`private: true`、21 生产 SBOM 组件、Win/WSL 自带 ASan+UBSan 实跑零报告、6 维静态声明 100% PASS）；`RG-Public` 与 `check:post-publish` 须另行获得维护者授权。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 方案 A：移出重型媒体（无 `RFC-0062`）+ 零新库纳入 `ofsl-cache` 与独立 `ofsl-observability` + `SEC-01..36` & `RG-Tech` 封版 | 是 | 100% 零新增三方库（22 库 / 21 生产 SBOM 组件）与 `third_party/` 零改动；保持标准库纯洁与小体积；守住 `ofstd/debug`、租户隔离、脱敏与零裸输出安全红线 | 图像/音频编解码须待未来独立扩展包承接；缓存与观测能力全由自有零新库纯 C++ 实现 | 完全符合 2026-12-25 核心维护者批准的方案 A 终态决议与全仓安全门禁要求 |
| 方案 B：保留原规划 7 个重型多媒体开源库与 `media_image`/`media_audio` 并立项 `RFC-0062` | 否 | 核心仓内直接提供图片与音频解码 | 剧增构建复杂度、二进制/WASM 体积、第三方供应链 CVE 审计面与解析器攻击面，违背通用标准库定位 | 2026-12-25 核心维护者已正式否决并移出核心仓，不立 `RFC-0062` |
| 方案 C：将 `Metrics`/`Stacktrace`/W3C Trace 塞入 `ofstd/debug` 或放宽缓存限额、租户隔离与裸控制台输出门禁 | 否 | 减少 1 个独立包注册与门禁维护工作量 | 导致 unwind/栈回溯污染基础元包 `ofstd`、破坏租户隔离引发越权泄密或基数爆炸 DoS 与 ASLR/日志注入泄露 | 严重违背模块最小边界与零信任安全基线，直接拒绝 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

OFSL 全程保持 22 个既有三方库（21 个生产 SBOM 组件）零新增与 `third_party/` 零改动，彻底消除重型媒体解码器带来的供应链与体积膨胀；`ofstd/debug` 保持极简纯洁；`@openfsn/ofsl-cache` 与 `@openfsn/ofsl-observability` 均以独立 `binaryUnit` 接入全仓 81 契约单元 / 41 `activeProfiles`，为 `2.25.0` `RG-Tech` 封版提供清晰可审计的安全终态。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

高并发场景下 `ofsl-cache` 若锁粒度或驱逐/清理生命周期处理不当易产生 UAF 或跨租户键碰撞；`ofsl-observability` 的标签/路径/指针脱敏若覆盖不全可能泄露敏感路径、凭据或 ASLR 基址，或因高基数标签耗尽内存；全仓收口阶段若遗漏 `ofsn_debug.cpp:660` 之外的裸 `printf`/`console.log` 或脏工作区封版，将阻断 `RG-Tech` 门禁。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

`ofsl-cache` 强制绑定 `ofsn_context_t`（公开 C ABI 沿用 `legacy_literal` 强制 `cache.access` + `cache.tenant.<principalId>` + `cache.runtime.<runtimeId>` fail-closed，Core 内部预留 `managed_r1` 校验路径且禁跨路由接管）、全路径 `secure_zero` 与硬限 `10000`/`64 MiB`（计入 `keyLen+valueLen`），经 ≥1000 并发压测与 Win/WSL ASan+UBSan 零报告验证；`ofsl-observability` 补齐基数超限、CRLF/ANSI/C1/BiDi/凭据、ASLR 基址与畸形 `traceparent`/`tracestate` 负向回归；Wave 2 接入零裸输出门禁与 `check:final-release-binding` 干净 `HEAD` 检查，全绿后由独立只读审查官复核方可封印 `2.25.0` `RG-Tech`。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc0063-scheme-a-zero-oss-no-media: 落实2026-12-25方案A终态决议：移出7个重型多媒体库(libpng/libjpeg-turbo/libwebp/libavif/dav1d/libopus/miniaudio.h)与media_image/media_audio(不立RFC-0062)，全仓维持22个三方库(21个生产SBOM组件，排除测试服务mariadb-server)零新增、零改third_party/、零公开开源符号，并同步修订OFSL-Architecture.md:106与SPEC-Modules.md白名单(全仓81契约单元/41 activeProfiles，ORM等业务框架仍禁入); bind=feature/rfc0063-cache-bounded-tenant-isolated,feature/rfc0063-observability-metrics-stacktrace-trace,feature/rfc0063-security-closure-and-zero-stdout-gate,feature/rfc0063-v225-rg-tech-three-platform-seal
- policy/rfc0063-cache-bounded-tenant-zeroize: 准入独立零新库单单元模块@openfsn/ofsl-cache(单元cache、号段71000、binaryUnit=ofsl_cache、6端supported)：强制硬顶cacheMaxEntries=10000与cacheMaxBytes=64 MiB(计入keyLen+valueLen)，强绑ofsn_context_t principalId/runtimeId租户隔离(公开C ABI沿用legacy_literal强制cache.access+cache.tenant.<principalId>+cache.runtime.<runtimeId> fail-closed，Core内部预留managed_r1校验路径且禁跨路由接管，含close均缺权/跨租户一律拒绝)，LRU驱逐/过期/删除/清理/销毁全路径执行secure_zero，通过>=1000并发压测0 UAF与Win/WSL ASan+UBSan零报告; bind=feature/rfc0063-cache-bounded-tenant-isolated
- policy/rfc0063-observability-isolated-and-sanitized: 准入独立零新库单单元模块@openfsn/ofsl-observability(单元observability、号段72000、binaryUnit=ofsl_observability)，统一承载Metrics(metricsMaxLabelCardinality<=1024+CRLF/ANSI/BiDi与凭据脱敏)、Stacktrace(<=64帧+路径与凭据脱敏+隐藏原始ASLR指针基址)及W3C Trace Context(traceparent/tracestate严格解析与脱敏透传)，严禁塞入ofstd/debug; bind=feature/rfc0063-observability-metrics-stacktrace-trace
- policy/rfc0063-security-closure-and-rg-tech-seal: 全仓SEC-01..36达成36/36(补齐SEC-17与SEC-19，仅媒体子项按方案A标N/A)、FIX=17/17、执行零printf/console.log门禁(唯一显式诊断分支cpp/runtime/ofsn_debug.cpp:660明确管控禁扩展)，并基于干净HEAD完成2.25.0 RG-Tech三端(windows-x64/linux-x64/web)--mode release正式固定槽封版(private:true，21生产SBOM组件，Win/WSL自带ASan+UBSan实跑零报告，6维声明100% PASS；RG-Public另行授权); bind=feature/rfc0063-security-closure-and-zero-stdout-gate,feature/rfc0063-v225-rg-tech-three-platform-seal

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted（1.2.0 4/4 feature 全部 done，2.25.0 三端 179 包 RG-Tech 正式固定槽封版完成，全新独立只读终审 VERDICT: PASS）

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

RFC-0063 全部 4 项工程与技术封版目标已 100% 闭环；`2.25.0` 三端固定槽与终态全量 `npm run ci` 48/48 均已验真，后续 `git push` 与 `RG-Public` 对外发布待维护者独立授权。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

4/4 关联代码功能全部置 `done` 并绑定精确 `tests=`：81 契约单元 / 954 方法 / 41 `activeProfiles`，22 三方库（21 生产 SBOM 组件，SHA-256 `02347ac0...`）零新增；三端固定槽 `dist/{windows-x64,linux-x64,web}/2.25.0/`（59+59+61=179 包，`sourceCommit=d72717b33f6f771971b8c75b1897ee74480f8352`）全量 SHA-256 读回验真；终态全量 `npm run ci` 48/48 PASS（`4861.2s`）；全新 `RG-Tech` 独立只读终审官签发 `VERDICT: PASS`。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.2.0 | 2026-12-27 | `2.25.0` `RG-Tech` 三端 41-profile 正式封版收口：`feature/rfc0063-v225-rg-tech-three-platform-seal` 置 `done`（达成 4/4 全 `done`），顶部追加全量 `tests=` 绑定终态 `pass` 记录（`sourceCommit=d72717b33`、三端 179 包读回、SBOM `02347ac0...`、全量 `npm run ci` 48/48 `4861.2s` 与全新 `RG-Tech` 独审 `VERDICT: PASS`），保持 `status: accepted`。
- 1.1.0 | 2026-12-26 | `v2.25` 预封版开发验收收口：前 3 项代码 feature 置 `done` 并补齐精确 `tests=` 绑定，三端封版 feature 置 `partial`，同步 `currentStatus` 并追加预封版 `pass` 记录（81 单元 / 954 方法 / 41 profiles、`SEC=36/36`、`FIX=17/17`、`check:no-direct-stdout` 0 违规、`ci:fast` 32/32 与独审 `VERDICT: PASS` 19/19 CLOSED），保持 `status: accepted`。
- 1.0.1 | 2026-12-26 | 校准 `@openfsn/ofsl-cache` 公开 C ABI 鉴权口径（沿用 `legacy_literal` 强制 `cache.access`+`cache.tenant.<principalId>`+`cache.runtime.<runtimeId>` fail-closed，Core 内部预留 `managed_r1` 校验路径且禁跨路由接管，含 `close` 鉴权）及字节计费口径（计入 `keyLen+valueLen`）。
- 1.0.0 | 2026-12-26 | 正式生效（`status: accepted`，基于 2026-12-25 核心维护者批准的方案 A 100% 零新增三方库终态决议）：移出 7 个重型多媒体库与 `media_image`/`media_audio`（不立 `RFC-0062`，维持 22 三方库 / 21 生产 SBOM 组件零新增）；修订 `OFSL-Architecture.md:106` 与 `SPEC-Modules.md` 白名单纳入独立包 `@openfsn/ofsl-cache`（`71000`）与 `@openfsn/ofsl-observability`（`72000`，禁入 `ofstd/debug`）；锁定 `SEC-01..36`（`36/36`，媒体 N/A）、`FIX=17/17`、零 `printf`/`console.log` 门禁（唯一管控 `cpp/runtime/ofsn_debug.cpp:660`）与 `2.25.0` `RG-Tech` 三端固定槽封版，放行 `Plan0017` Wave 1/Wave 2。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc0063-cache-bounded-tenant-isolated: done: 落地@openfsn/ofsl-cache(71000,ofsl_cache)：硬顶10000/64 MiB(含keyLen+valueLen)、强绑ofsn_context_t租户隔离(legacy_literal+Core预留managed_r1)、全路径secure_zero与>=1000并发0 UAF; type=code; files=ofsl/dsl/modules/cache/cache.ofsl.ts,cpp/core/cache/cache_core.cpp,ofsl/registry/modules.json,ofsl/registry/errors.json; tests=tests/cache/cacheTenantIsolationAndConcurrency.test.mjs,tests/cache/cacheObservabilityWasmParity.test.mjs,tests/cache/native/cache_tenant_concurrency_suite.cpp
- feature/rfc0063-observability-metrics-stacktrace-trace: done: 落地独立包@openfsn/ofsl-observability(72000,ofsl_observability,禁入ofstd/debug)：Metrics(基数<=1024+脱敏)、Stacktrace(<=64帧藏ASLR+脱敏)与W3C Trace Context严格解析脱敏; type=code; files=ofsl/dsl/modules/observability/observability.ofsl.ts,cpp/core/observability/observability_metrics_core.cpp,cpp/core/observability/observability_stacktrace_trace_core.cpp,ofsl/registry/modules.json; tests=tests/observability/observabilityMetricsStacktraceW3c.test.mjs,tests/cache/cacheObservabilityWasmParity.test.mjs,tests/observability/native/observability_native_suite.cpp
- feature/rfc0063-security-closure-and-zero-stdout-gate: done: 达成全仓SEC-01..36 36/36(媒体N/A)、FIX=17/17、22三方库零新增与零printf/console.log门禁(唯一管控cpp/runtime/ofsn_debug.cpp:660); type=code; files=cpp/runtime/ofsn_debug.cpp,scripts/quality/check-no-direct-stdout.mjs,scripts/quality/check-security-matrix.mjs,tests/security/security-matrix.json; tests=tests/quality/checkNoDirectStdout.test.mjs,scripts/quality/check-no-direct-stdout.mjs,scripts/quality/check-security-matrix.mjs
- feature/rfc0063-v225-rg-tech-three-platform-seal: done: 已完成基于干净HEAD(d72717b33)41-profile三端--mode release 2.25.0 RG-Tech固定槽封版(179包,private:true,21生产SBOM,全量ci 48/48,RG-Tech独审PASS); type=code; files=scripts/release/build-manifest.mjs,scripts/release/build-audit-report.mjs,scripts/release/lib/commandGates.mjs; tests=scripts/ci/ofsl-ci.mjs

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0063-v225-rg-tech-final-seal: pass: 2.25.0 RG-Tech三端41-profile --mode release正式固定槽封版验收通过(4/4 feature done)：绑定干净sourceCommit=d72717b33f6f771971b8c75b1897ee74480f8352，三端179包(Win 59 be27fa37... / Linux 59 cd64f489... / Web 61 a1c7d73e...)100%落盘且全量SHA-256读回验真；SBOM SHA-256=02347ac0...(22库/21生产组件零新增)；终态全量npm run ci 48/48 PASS(4861.2s，仅测试向量改动、0字节产品源码改动)；全新RG-Tech独立只读终审官签发VERDICT PASS(RG-Public与git push待另行授权); tests=tests/cache/cacheTenantIsolationAndConcurrency.test.mjs,tests/cache/cacheObservabilityWasmParity.test.mjs,tests/cache/native/cache_tenant_concurrency_suite.cpp,tests/observability/observabilityMetricsStacktraceW3c.test.mjs,tests/observability/native/observability_native_suite.cpp,tests/quality/checkNoDirectStdout.test.mjs,scripts/quality/check-no-direct-stdout.mjs,scripts/quality/check-security-matrix.mjs,scripts/ci/ofsl-ci.mjs; covers=policy/rfc0063-scheme-a-zero-oss-no-media,policy/rfc0063-cache-bounded-tenant-zeroize,policy/rfc0063-observability-isolated-and-sanitized,policy/rfc0063-security-closure-and-rg-tech-seal; reviewed=OFSL-RG-Tech-independent-audit; datetime=2026-12-27T13:35:04+08:00
### presealAcceptanceRecords [v2.25 预封版开发验收记录]
- test/rfc0063-v225-preseal-dev-acceptance: pass: v2.25预封版开发验收通过：81单元/954方法/41 profiles，cache(71000)/observability(72000)2-profile三端复验、Linux ASan+UBSan+LSan、Win clang-tidy、SEC=36/36、FIX=17/17、零裸输出0违规、ci:fast 32/32、独审VERDICT PASS(19/19)；41-profile三端封版待下步执行; tests=tests/cache/cacheTenantIsolationAndConcurrency.test.mjs,tests/cache/cacheObservabilityWasmParity.test.mjs,tests/cache/native/cache_tenant_concurrency_suite.cpp,tests/observability/observabilityMetricsStacktraceW3c.test.mjs,tests/observability/native/observability_native_suite.cpp,tests/quality/checkNoDirectStdout.test.mjs,scripts/quality/check-no-direct-stdout.mjs,scripts/quality/check-security-matrix.mjs; covers=policy/rfc0063-scheme-a-zero-oss-no-media,policy/rfc0063-cache-bounded-tenant-zeroize,policy/rfc0063-observability-isolated-and-sanitized,policy/rfc0063-security-closure-and-rg-tech-seal; reviewed=OFSL-independent-audit; datetime=2026-12-26T22:55:00+08:00

### wave0AcceptanceRecords [Wave 0 决策生效验收记录]
- test/rfc0063-accepted: pass: 依据2026-12-25核心维护者批准的方案A 100%零新增三方库终态决议正式生效RFC-0063：确认移出7个重型媒体库与media_image/media_audio(不立RFC-0062，维持22三方库/21生产SBOM组件零新增)，同步修订OFSL-Architecture.md:106与SPEC-Modules.md白名单纳入独立单单元包@openfsn/ofsl-cache(71000)与@openfsn/ofsl-observability(72000，禁入ofstd/debug)，并冻结SEC-01..36(36/36，媒体N/A)/FIX=17/17/零printf-console.log门禁(管控cpp/runtime/ofsn_debug.cpp:660)/2.25.0 RG-Tech封版合同，放行Plan0017 Wave 1/Wave 2，不代替代码实现或运行验收; covers=policy/rfc0063-scheme-a-zero-oss-no-media,policy/rfc0063-cache-bounded-tenant-zeroize,policy/rfc0063-observability-isolated-and-sanitized,policy/rfc0063-security-closure-and-rg-tech-seal; reviewed=OFSL-maintainer; datetime=2026-12-26T19:45:00+08:00
- test/rfc0063-wave1-wave2-impl: pending: 待Wave 1与Wave 2实施后完成ofsl-cache(10000/64 MiB、managed_r1+legacy_literal租户隔离、全路径secure_zero、>=1000并发压测0 UAF)、ofsl-observability(Metrics基数<=1024/Stacktrace<=64帧藏ASLR/W3C Trace Context脱敏、禁入ofstd/debug)、SEC-01..36(36/36含SEC-17/19、媒体N/A)、FIX=17/17、零printf/console.log门禁与干净HEAD 2.25.0 RG-Tech三端固定槽封版及独立审查验收; covers=policy/rfc0063-scheme-a-zero-oss-no-media,policy/rfc0063-cache-bounded-tenant-zeroize,policy/rfc0063-observability-isolated-and-sanitized,policy/rfc0063-security-closure-and-rg-tech-seal; reviewed=OFSL-engineer; datetime=2026-12-26T19:44:00+08:00

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

- W3C Trace Context Level 1/2（`traceparent`/`tracestate` 规范）、SPDX/CycloneDX SBOM 组件清单规范

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

- [Plan0011 总路线](../_cross-module/plan/0011-ofsl-v2-20-to-v2-25-master-roadmap-plan.md)
- [Plan0017 v2.25 开发与封版方案](../_cross-module/plan/0017-ofsl-v2-25-media-and-release-closure-plan.md)
- [Spec0003 安全基线](../_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md)
- [Spec0004 威胁矩阵与修复目录](../_cross-module/spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md)
- [SPEC-Modules 模块白名单边界](../architecture/SPEC-Modules.md)
- [META-Acceptance 验收规范](../architecture/META-Acceptance.md)
- [RFC-0046 运行时调试控制台与诊断日志](RFC-0046-runtime-debug-console-and-diagnostic-logger.md)
- [RFC-0055 二进制单元隔离模型](RFC-0055-binary-unit-model-and-h3-p9-boundary-revision.md)
- [RFC-0061 v2.24 零新库 App Shell 与外设决策](RFC-0061-v224-app-shell-biometrics-keystore-and-peripherals.md)

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### v225UnitAndNumberAllocation [附录 A：v2.25 2 新独立单单元包号段与白名单分配表]

| 契约单元 | 独立包名 | `binaryUnit` | 号段 `base` | 零新库核心边界与隔离 |
|---|---|---|---|---|
| `cache` | `@openfsn/ofsl-cache` | `ofsl_cache` | `71000` | 纯 C++ 有界内存缓存（`10000` 条 / `64 MiB`，计入 `keyLen+valueLen`），强绑 `ofsn_context_t`（公开 C ABI 沿用 `legacy_literal` 强制 `cache.access`+`cache.tenant.<principalId>`+`cache.runtime.<runtimeId>` fail-closed，Core 预留 `managed_r1` 校验路径，含 `close` 鉴权），全路径 `secure_zero`，≥1000 并发压测 0 UAF，6 端 `supported` |
| `observability` | `@openfsn/ofsl-observability` | `ofsl_observability` | `72000` | 统一承载 `Metrics`（`metricsMaxLabelCardinality <= 1024`+CRLF/ANSI/凭据脱敏）、`Stacktrace`（`<= 64` 帧+路径/凭据脱敏+藏 ASLR 指针基址）与 W3C Trace Context（`traceparent`/`tracestate` 严格解析脱敏）；**严禁塞入 `ofstd/debug`** |

### v225SecurityAndReleaseClosure [附录 B：2.25.0 RG-Tech 安全终态与零新库封版核对矩阵]

| 维度 | `v2.25.0` `RG-Tech` 终态硬指标 | 备注与边界 |
|---|---|---|
| 三方库与 SBOM | 全仓维持既有 22 个三方库（21 个生产 SBOM 组件，排除测试服务 `mariadb-server`）零新增 | 移出原 7 个重型媒体库与 `media_image`/`media_audio`，不立 `RFC-0062`，零改 `third_party/` |
| 契约与 Profile 规模 | 81 契约单元 / 41 `activeProfiles`（由 `v2.24` 79 / 39 增 `cache` 与 `observability`） | 同步 `OFSL-Architecture.md:106` 与 `SPEC-Modules.md`，ORM 等业务框架仍禁入 |
| 安全威胁与源码缺口 | `SEC-01..36` 达成 `36/36`（补齐 `SEC-17`/`SEC-19`，仅媒体子项标 N/A）；`FIX=17/17` | Win/WSL 自带 ASan+UBSan 实跑零报告（禁 `not-run`）；`Plan0049` 沙箱与并发压测回归 |
| 裸控制台输出门禁 | 全仓生产代码零 `printf`/`console.log` | 全仓唯一显式诊断分支 `cpp/runtime/ofsn_debug.cpp:660` 明确登记管控，禁止新增 |
| 三端正式封版 | 干净 `HEAD` 三端（`windows-x64`/`linux-x64`/`web`）`--mode release` 固定槽（`2.25.0` `private: true`） | 6 维静态声明 100% PASS；`macOS`/`aarch64`/无宿主机移动冒烟 `pending`；`RG-Public` 另行授权 |
