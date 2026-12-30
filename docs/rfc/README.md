---
id: ofsl-rfc-readme
type: doc.universal
protocol: aiep@1.0
template: UniversalV1
status: active
module: docs
version: "1.55"
datetime: "2026-12-28T23:55:00+08:00"
---
# title [OFSL 架构决策提案目录、审批状态追踪、模块依赖准入与公开接口治理入口]
> 要求：用一句话概括文档核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本目录索引 OFSL 架构决策，供维护者核对模块、依赖和公共契约的提案状态、批准依据及实施门槛。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | RFC 目录目的、读者与边界 |
| `mainContent` | RFC 索引与模板入口 |
| `appendix` | 已放行与未放行RFC全量索引 |
| `currentStatus` | 当前 AIAudit 可审计化状态 |
| `versionHistory` | 记录版本变化 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[../architecture/META-Governance-Release.md](../architecture/META-Governance-Release.md)
## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本目录索引记录影响 OFSL 架构主链路、模块边界、ABI/IDL、权限或发布门禁的 **RFC 决策**；本文是目录入口，不承载具体 RFC 正文。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

历史 Markdown 已迁移为 AIAudit `UniversalV1` 受管文档；迁移只调整元数据与章节外壳，原 RFC 正文保留在各自文件中。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 维护者、AI 协作代理与审查者；架构判断仍回到 `OFSL-Architecture.md` 与相关 `SPEC-*` / `META-*`。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

**覆盖**：RFC 文件索引与模板路径。**不覆盖**：H1–H5 / P1–P15 语义（见架构 SSOT）；不替代各 RFC 决策正文。

## mainContent [正文]
> 要求：写出本文档的主体内容。必须围绕文档目的展开，至少包含核心事实、关键步骤、设计说明、决策依据、结论或可执行要求中的一种；不要只写占位句、泛泛背景或跳转到参考文档。

### acceptedRfcIndex [Accepted RFC 总览与索引路由]
因 `UniversalV1` `mainContent` 槽位限 2000 码点，全量 64 份独立决策文档（含 61 份 `RFC-*.md` 与 3 份早期 `0001`–`0003` 编号文档；`RFC-0062` 按 2026-12-25 方案 A 零新库决议跳过未立项）按真实 frontmatter `status` 拆分为三张分表置于[附录索引](#appendix)：

| 状态分区 | 数量 | 覆盖范围 | 锚点 |
|---|---|---|---|
| `approved`（早期）+ `accepted`（0001–0029） | 2 + 25 | `0001`/`0002` + `RFC-0001`–`RFC-0029` | [acceptedRfcIndexPart1](#acceptedrfcindexpart1) |
| `accepted`（0030–0063，跳过未立项 `0062`） | 33 | `RFC-0030`–`RFC-0061`、`RFC-0063` | [acceptedRfcIndexPart2](#acceptedrfcindexpart2) |
| `draft` + `proposed`（未放行） | 2 + 2 | `RFC-0002`/`0005` + `0003`/`0027` | [openRfcIndex](#openrfcindex) |
### openRfcSummary [未放行RFC导航]
[未放行清单](#openrfcindex)单列于附录（仅剩历史 2 份 `draft` 与 2 份 `proposed`；`v2.20` 5 份、`v2.21` `RFC-0057`、`v2.22` `RFC-0044`/`0054`/`0058`、`v2.23` `RFC-0059`/`0060`、`v2.24` `RFC-0049`/`0061` 及 `v2.25 Wave 0` `RFC-0063` 均已 `accepted`，`RFC-0062` 跳过未立项）。
### rfcRules [状态与强制规则]
仅 frontmatter `status: accepted`（或历史 `approved`）且记录于已批准索引者方可实施；`draft` / `proposed` 严禁提前落地或写为已批准。
## appendix [附录]
> 要求：放置长 JSON、数据表、规范原文、代码块等不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### acceptedRfcIndexPart1 [已放行 Accepted RFC（0001–0029）]
|RFC|状态|
|---|---|
| [0001 SDK](0001-sdk-target-registry-h4-p7.md)、[0002 Matrix](0002-java-python-matrix-tier1.md) | approved |
| [0001](RFC-0001-ofsn-context-permission-denied.md)、[0004](RFC-0004-logger-language-whitelist.md)、[0006](RFC-0006-botan-unified-backend.md)、[0007](RFC-0007-network-sdk-platform-extension.md)、[0008](RFC-0008-capability-family-contract-units.md)、[0009](RFC-0009-composite-json-leaf-wire.md) | accepted |
| [0010](RFC-0010-optional-out-present-and-float-canonical-spelling.md)、[0011](RFC-0011-unreleased-0.1.0-baseline-reset.md)、[0012](RFC-0012-filesystem-mainline-gate.md)、[0013](RFC-0013-ofstd-foundation-abi-and-runtime-boundary.md)、[0014](RFC-0014-ofstd-v0-2-numeric-math-binary-contract.md)、[0015](RFC-0015-resource-handle-owner-lifetime.md) | accepted |
| [0016](RFC-0016-ofstd-v0-4-value-collections-resource-contract.md)、[0017](RFC-0017-ofstd-v0-5-time-random-clock-provider.md)、[0018](RFC-0018-ofstd-v0-7-execution-callback-worker.md)、[0019](RFC-0019-freeze-node-php-java-python-sdk-targets.md)、[0020](RFC-0020-ofsl-v2-layered-public-surface-breaking-upgrade.md)、[0021](RFC-0021-network-v2-public-verbs.md) | accepted |
| [0022](RFC-0022-network-tls-material-resolver.md)、[0023](RFC-0023-id-snowflake-module-intake.md)、[0024](RFC-0024-language-v2-unified-translation-and-deferred-callback.md)、[0025](RFC-0025-sync-filesystem-sha256-resource.md)、[0026](RFC-0026-miniapp-ofsl-identity-capability-isolation.md)、[0028](RFC-0028-canonical-context-c-abi-single-symbol.md)、[0029](RFC-0029-remove-frozen-sdk-targets.md) | accepted |
### acceptedRfcIndexPart2 [已放行 Accepted RFC（0030–0063，跳过未立项 0062）]
|RFC|状态|
|---|---|
| [0030](RFC-0030-database-sqlite-mysql-unified-api.md)、[0031](RFC-0031-runtime-owner-capability-io-commit.md)、[0032](RFC-0032-wasm-instance-pure-resource-teardown.md)、[0033](RFC-0033-wasm-default-module-url.md)、[0034](RFC-0034-wasm-asset-identity-and-load-diagnostics.md)、[0035](RFC-0035-managed-authorization-policy-and-trusted-host-profiles.md) | accepted |
| [0036](RFC-0036-soci-database-orm.md)、[0037](RFC-0037-config-module.md)、[0038](RFC-0038-uri-url-module.md)、[0039](RFC-0039-regexp-module.md)、[0040](RFC-0040-dsl-target-support-and-web-compile-time-errors.md)、[0041](RFC-0041-ofstd-thread-safe-stdlib-and-syntax-foundation.md) | accepted |
| [0042](RFC-0042-pure-ts-js-sdk-separation-and-ts-tooling-packages.md)、[0043](RFC-0043-ofstd-v2-14-oss-layer0-and-concurrent-collections.md)、[0044](RFC-0044-archive-module-zero-oss-container.md)、[0045](RFC-0045-process-module.md)、[0046](RFC-0046-runtime-debug-console-and-diagnostic-logger.md)、[0047](RFC-0047-compression-module-and-ofsl-zlib-layer0.md)、[0048](RFC-0048-miniapp-desktop-host-and-secretstore-profile.md)、[0049](RFC-0049-browser-opfs-persistent-filesystem-provider.md) | accepted |
| [0050](RFC-0050-crypto-ext-botan-full-expansion.md)、[0051](RFC-0051-network-awslc-llhttp-quic-unified-stack.md)、[0052](RFC-0052-v2-18-database-compression-and-id128.md)、[0053](RFC-0053-v2-20-remove-ext-and-seven-group-module-split.md)、[0054](RFC-0054-unified-async-and-stream-backpressure.md)、[0055](RFC-0055-binary-unit-model-and-h3-p9-boundary-revision.md)、[0056](RFC-0056-six-dimensional-target-support-and-platform-matrix.md)、[0057](RFC-0057-hardware-profile-and-device-identity.md)、[0058](RFC-0058-v222-stdlib-core-and-system-primitives.md)、[0059](RFC-0059-format-zero-oss-parsers-and-html-sanitizer.md)、[0060](RFC-0060-intl-zero-icu4c-and-hw-l4-attestation.md)、[0061](RFC-0061-v224-app-shell-biometrics-keystore-and-peripherals.md)、[0063](RFC-0063-cache-and-observability-whitelist-intake.md) | accepted |
### openRfcIndex [未放行RFC]
|RFC|状态|
|---|---|
| [RFC-0002](RFC-0002-shared-runtime-module-status-coupling.md)、[RFC-0005](RFC-0005-noble-ofsl-replacement.md) | draft |
| [0003](0003-crypto-rsa-ec-batch1.md)、[RFC-0027](RFC-0027-filesystem-original-chain-resource-contract.md) | proposed |
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active（`v2.20`–`v2.25.0` 方案 A 零新库全线交付与 `2.25.0` `RG-Tech` 三端 179 包封版完成；`2.25.1` 全仓硬化与三端验收全绿，待独立只读终审与红线 12 收口确认）。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

维护 64 份独立决策文档索引与最新状态一致：`v2.25.0`（`Plan0017` / `RFC-0063`，方案 A 零新库 22 仓内三方库 / 21 生产 SBOM，7 个重型多媒体库及 `media_image`/`media_audio` 移出且跳过 `RFC-0062`，全仓 81 单元 / 954 方法 / 41 `activeProfiles`，`ofstd` 14 单元）三端 179 包固定槽（Win 59 / Linux 59 / Web 61，`sourceCommit=d72717b33`，全部 SHA-256 读回 0 误差）原封完好；当前经维护者 2026-12-28 授权升版 `2.25.1` 已完成全仓 SSOT/硬编码清零、`network_http` 真 HTTP/2、Win/Linux 硬件持久化与安全 PAL、`app_deeplink` 四端真启动与 Browser OPFS 双变体及 CI（`FAST_STAGES` 33 / `FULL_STAGES` 54）三端全绿验收，推进独立只读终审、红线 12 收口确认及后续授权封印/`RG-Public`。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

目录内 64 份独立决策文档（58 accepted + 2 approved + 2 draft + 2 proposed；`RFC-0062` 按 2026-12-25 方案 A 决议跳过未立项）全部对齐：`v2.20`–`v2.25` 全部 RFC 均已 `accepted` 并落地交付，`2.25.0` `RG-Tech` 三端 179 包固定槽原封完好；`2.25.1` 硬化开发已获 `ci:fast` 33/33、`ci:tooling` 额外 3 阶段、Windows Native FULL（含 4 套 `clang-cl` ASan+UBSan）、WASM & Browser 13/13 FULL（含 42 包 `check:sdk-purity` 与 Chromium 双 origin 8/8）及 WSL `Ubuntu-24.04` 跨端全绿（含 `http2-e2e`、11 项自包含、3 套 GCC 13.3 ASan+LSan+UBSan）；尚未提交、封印 `2.25.1`、`RG-Public`、`check:post-publish` 或 `git push deploy main`，历史 `baseline/release/` 缺失与无宿主机扩展平台（`macOS`/`linux-aarch64`/`Android`/`iOS`）仍 `pending`；仅余历史 `RFC-0002`/`0005`（`draft`）与 `0003`/`0027`（`proposed`）未放行。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.55 | 2026-12-28 | 同步 `currentStatus` 至 `2.25.0` `RG-Tech` 三端 179 包封版完成与 `2.25.1` 全仓硬化三端验收全绿态（待独立只读终审与红线 12 收口确认）；RFC 索引维持 64 份（58 accepted + 2 approved + 2 draft + 2 proposed，跳过 `RFC-0062`）。
- 1.54 | 2026-12-26 | 新建生效 v2.25 RFC-0063（方案 A 零新库移出重型媒体、cache/observability 白名单准入与 2.25.0 RG-Tech 安全封版；RFC-0062 按决议跳过未立项）并入 Accepted，共 64 份（58 accepted + 2 approved + 2 draft + 2 proposed），放行 Plan0017。
- 1.53 | 2026-12-26 | 批准升级 v2.24 RFC-0049（Emscripten 6.0.1 WasmFS OPFS）并新建生效 RFC-0061（零新库 app-shell/secret-store/hardware_peripherals/platform 收口）并入 Accepted，共 63 份（57 accepted + 2 approved + 2 draft + 2 proposed），放行 Plan0016。
- 1.52 | 2026-12-26 | 批准v2.23 RFC-0059/0060(零新库format/intl/HW-L4)并入Accepted，共62份，放行Plan0015。
- 1.51 | 2026-12-25 | 新增并批准 `v2.22 Wave 0` 三份 RFC：`RFC-0044`（零新库自研 TAR/ZIP 归档容器）、`RFC-0054`（统一异步模型与跨二进制流背压）、`RFC-0058`（零新库标准库核心增量、`crypto_otp`/`jose` 与系统原语），均以 `status: accepted` 纳入 `acceptedRfcIndexPart2`（共 53 accepted + 2 approved + 2 draft + 3 proposed = 60），放行 `Plan0014` Wave 1。
- 1.50 | 2026-12-24 | 新增并批准 `RFC-0057`（硬件全量画像、零新库 TPM 2.0 方案 A 与设备指纹，`status: accepted`）加入 `acceptedRfcIndexPart2`（共 50 accepted + 2 approved + 2 draft + 3 proposed = 57），放行 `v2.21` Wave 1/Wave 2。
- 1.49 | 2026-12-21 | 核心维护者批准 `RFC-0035`/`0048`/`0053`/`0055`/`0056` 全部生效：将 5 份提案由 `openRfcIndex` 迁入 `acceptedRfcIndexPart2`（共 49 accepted + 2 approved + 2 draft + 3 proposed = 56），放行 `v2.20` Wave 1A/1B。
- 1.48 | 2026-12-21 | 全量对账 `v2.20 G1 Wave 0`：将 `0006`/`0021`/`0022`/`0039` 迁入 Accepted；补登 `0002`/`0030`–`0035`/`0043`/`0045`/`0050`–`0052`；登记 `RFC-0053`/`0055`/`0056` 为 `proposed`（共 53 `RFC-*.md` + 3 早期文档零遗漏）。
- 1.24–1.44 | 2026-08-15–2026-12-08 | 历史归档：RFC-0017–0039 提案登记、accepted 准入与导航同步（详细逐条记录留存 git 历史）。
