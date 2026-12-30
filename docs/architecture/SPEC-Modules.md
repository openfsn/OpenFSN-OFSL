---
id: ofsl-spec-modules
type: doc.spec
protocol: aiep@1.0
template: SpecV1
status: active
module: docs
version: "1.8"
datetime: "2026-09-09T00:00:00+08:00"
---

# title [SPEC-Modules：OFSL 白名单模块能力边界、权限与阶段准入规范]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**版本**：V1.12
**地位**：本文档是白名单能力族、SDK 模块与契约单元的边界补充规范。它不替代 `.ofsl.ts` 契约源，也不定义方法体。
**适用范围**：`crypto` v1、`storage` / `logger`（`RFC-0046` 部分取代 `RFC-0004`）/ `language` v2、`network` v2、`platform` v2、`id` v2、`filesystem` accepted、`compression` v2.12.0（`RFC-0047`）及 `OFSTD` 12 单元（含 `debug` `23000`）。

---

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 模块边界规格的目的、背景、目标读者与范围 |
| `scope` | 模块边界覆盖范围与非目标 |
| `requirements` | 各白名单模块必须满足的可验证要求 |
| `structuredRules` | 可审计的模块边界硬约束 |
| `featureList` | 本规格覆盖的可追踪模块边界条目 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前状态和迁移说明 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL-Architecture.md](OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

集中定义白名单模块的能力边界、非目标、权限 scope、方案 A 零新库总约束与最低验收，阻止业务编排、未经审批的三方库或跨 `binaryUnit` 非法句柄进入 OFSL 主线。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`OFSL-Architecture.md` 已列出白名单能力；`RFC-0046`/`0047` 准入 `logger`/`debug`/`compression`；`v2.20`/`v2.21` 经 `RFC-0053`/`0055`/`0056`/`0057` 确立 `binaryUnit` 边界与 `hardware`/`device_identity`；2026-12-25 核心维护者批准方案 A（`v2.21`–`v2.25` 全程 100% 零新增三方库，移出重型媒体不立 `RFC-0062`）及 `v2.22` `RFC-0044`/`0054`/`0058`、`v2.23` `RFC-0059`/`0060`、`v2.24` `RFC-0049`/`0061` 与 `v2.25` `RFC-0063` 生效（新增 2 独立单单元包 `@openfsn/ofsl-cache` 与 `@openfsn/ofsl-observability`），同步更新白名单至 **81 契约单元 / 41 active profiles**。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 架构维护者、模块开发者、AI 协作代理与审查者；先读 `OFSL-Architecture.md` 与 `OFSL-Core.md`，再用本文判定模块能力是否越界。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文覆盖模块级边界与 resource 规则；**不**定义 DSL 方法列表、**不**批准新依赖边、**不**替代 H1–H5 / P1–P15 SSOT。详细范围见 `scope` 节。
## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

| 范围 | 规则 |
|---|---|
| 模块定位 | 定义每个白名单模块能承载的基础能力类别 |
| 非目标 | 明确不得进入 OFSL 模块的业务能力 |
| 权限 | 给出 `attributes.requires` 命名边界 |
| 验收 | 给出模块交付前必须满足的测试 / 审计项 |

| 非目标 | 说明 |
|---|---|
| 不定义 DSL 方法列表 | 具体函数必须在 `ofsl/dsl/modules/<contract-unit>/<contract-unit>.ofsl.ts` 中表达 |
| 不批准新依赖边 | 任何新增依赖仍按 RFC |
| 不承诺 v2 / v3 具体排期 | 阶段仍以 `META-Acceptance` 为准 |
| 不替代架构 SSOT | H1-H5 / P1-P15 仍以 `OFSL-Architecture.md` 为准 |

模块边界只影响 DSL 设计前的范围判断。通过后仍必须走 `DSL -> IR -> VerifyIRPass -> IDL -> Generator -> C++ Core -> Native / WASM -> SDK -> Test`。

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### coreWhitelistModules [基础白名单（v1–v2.25）]

- [x] 白名单模块 MUST 守本表与 `structuredRules`；敏感操作声明 `attributes.requires`，长期状态建模为本单元 `resource`，禁跨 `binaryUnit`/`.wasm` 传句柄。
- [x] 已发布面 add-only；**方案 A 零新库**：`v2.21`–`v2.25` 维持 22 库（21 生产 SBOM 组件）零新增、零改 `third_party/`、零公开符号，弃 RAR、移重型媒体（无 `RFC-0062`）。

| 模块 | 阶段 | 能力边界 |
|---|---|---|
| `crypto`/`storage`/`language`/`id` | v1–v2.23 | `crypto` 7+`otp`/`jose`(`51000`/`52000`);`storage`禁ORM;`language`(`6000`);`id_snowflake`/128位 |
| `logger`/`debug`/`network` | v2–v2.22 | `LoggerSession`(`5000`)/`debug`(`23000`,禁观测);`network`禁业务协议,含`tls`/`cidr`(`3000`)/MIME |
| `platform`/`hardware`/`fs`/`comp` | v2–v2.24 | `hardware`(`46000`+`P018`)+`attest`(`63000`)+`peripherals`(`70000`)/`device_identity`(`47000`)/`terminal`(`55000`);`fs`含`glob`/`mmap`/`walkDir`+OPFS;`compression` |

### v222ToV225Additions [v2.22–v2.25 零新库增量（81 单元 / 41 profiles）]

| 单元 | 包 / 号段 | 零新库边界与隔离 |
|---|---|---|
| `archive`/`ipc`/`text_utils` | `48000`–`50000` | 纯C++ TAR/ZIP;`ipc`对端认证/UDS `0600`;`fmt`+自研`Decimal` |
| `format_*` 6/`intl`/`hw_attest` | `56000`–`63000` | `RFC-0059`/`0060`:6高危纯C+++L0 `ofsl_html_sanitizer`;零ICU4C `intl`;HW-L4三段隔离 |
| `app_{life,conn,perm,deep}`+剪贴板 | `app-shell`/`64000`–`67000` | `RFC-0061`:4非UI单元;剪贴板静链`ofsl_html_sanitizer`(4MiB/焦点,P9);UI交OFSUI,零GUI桥 |
| `biometrics`/`hw_keystore` | `secret-store`/`68000`–`69000` | `RFC-0061`:独立L0代际句柄零共享;生物识别原子绑硬件私钥签验(禁纯`boolean`) |
| `hw_peripherals`+`P018`+`platform` | `hardware`/`70000` | 只读外设(`web=unsupported`,禁开流);`P018`归`hardware`;`platform` `P019`/脱敏`ProcessInfo` |
| `cache` | `@openfsn/ofsl-cache`/`71000` | `RFC-0063`:`ofsl_cache`,限`10000`/`64 MiB`,强绑`ofsn_context_t` `principalId`/`runtimeId`(`managed_r1`+`legacy_literal` fail-closed),全路径`secure_zero`,>=1000并发0 UAF |
| `observability` | `@openfsn/ofsl-observability`/`72000` | `RFC-0063`:`ofsl_observability`,`Metrics`(基数`<=1024`+脱敏)、`Stacktrace`(`<=64`帧+脱敏+藏ASLR)与W3C Trace Context,**禁入`ofstd/debug`**(**81单元/41 profiles**) |
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### moduleCoreBoundaryRules [核心模块边界约束]

- policy/crypto-template-module: `crypto` 是 v1 模板模块，首版可 mock，但必须标明不提供生产级密码学安全保证; bind=feature/crypto-boundary
- policy/no-database-in-storage: `storage` 不得提供 SQL、查询优化器、ORM、cache invalidation 或业务数据模型; bind=feature/storage-boundary
- policy/no-handler-in-logger-core: `RFC-0046` 仅部分取代 `RFC-0004` `logger` 面与本旧条款：`logger` v2.12.0 以 `LoggerSession` 零兼容替换 `ofsn_log_write` stub，`pal/logger/` 经扩展后的 `ofsn_async_executor` 使用 `libuv` 逻辑槽轮转，`bindSinkProfile` 限 `logger.admin`/`web=unsupported`/禁 OS 路径（不动 `language`）; bind=feature/logger-boundary
- policy/no-translator-in-language-core: `language` C++ Core MUST NOT 实现机翻或业务词典加载（不受 `RFC-0046` 部分取代 `RFC-0004` 影响）; bind=feature/language-boundary
- policy/no-business-protocol-in-network: `network` 不得实现登录、支付、同步协议或业务 RPC 语义; bind=feature/network-boundary
- policy/network-sdk-platform-transparent: `network` 启用 SDK target 必须自动绑定 OFSL-owned Provider，Standard Web Gateway 必须公开实际代理模式，消费者不得编写平台 adapter; bind=feature/network-boundary
- policy/network-family-sdk-boundary: `network` 能力族必须区分核心 SDK 与 HTTP、WebSocket、服务器扩展 SDK，扩展 SDK 独立生成、版本化、测试与交付; bind=feature/network-boundary
- policy/network-sdk-contract-units: 一个 SDK 模块可通过显式有序清单组合多个契约单元，但每个契约单元必须保持单 `.ofsl.ts`、单 service 和独立 IR/IDL/C ABI/WASM，禁止隐式文件合并; bind=feature/network-boundary
- policy/network-server-independent-sdk: 服务器能力必须位于独立 `@openfsn/ofsl-network-server` SDK；请求必须显式选择 `local|gateway|auto`，Standard Web 仅对 `local` 返回 unsupported，Gateway listener 必须暴露实际 placement/provider/endpoint 且不得伪装成本地监听; bind=feature/network-boundary

### moduleIntakeAndLifecycleRules [准入、号段与资源边界]

- policy/no-pal-leak-in-platform: `platform` 不得暴露 PAL 内部句柄，不得成为业务配置中心; bind=feature/platform-boundary
- policy/filesystem-rfc: `filesystem` 若提前进入主线，必须先走 accepted RFC; bind=feature/filesystem-reference
- policy/id-snowflake-intake: RFC-0023 的模块、Provider 与 matrix 边界 MUST 保持; bind=feature/id-snowflake-boundary
- policy/compression-l2-boundary: `compression` 为独立 L2 白名单模块（`base: 24000`，DAG `"core/compression": 2`，STL 配额 `0`、`web=supported`/`requires=[]`），`v2.12.0` 仅落地 `ZlibStream`/`gzip`/`deflate` 且单次解压/流式单次输出硬上限 16 MiB，由 Layer 0 纯内存 `ofsl_zlib`（去 `gz*` I/O、`THIRD_PARTY_NOTICES`）支撑；远期 `xz` 限 0BSD `liblzma` 子集且 `archive` 禁反向耦合 L1; bind=feature/crypto-boundary,feature/storage-boundary
- policy/ofstd-debug-unit-intake: `OFSTD` 第 12 单元 `debug`（`base: 23000`，`web=supported`/`requires=[]`，DAG `"core/debug": 1`，STL 配额 `0`）仅留 `Console`（256 LRU `<= 128 B`）与有界计时（删 `Assert` 归 `ofsc_thin_wrapper`），不动 `Foundation` 7 符号闭集; bind=feature/logger-boundary
- policy/resource-lifecycle: 所有长期状态对象必须建模为 `resource` 并绑定生命周期; bind=feature/storage-boundary,feature/network-boundary,feature/filesystem-reference
- policy/no-cross-module-resource: 跨 `binaryUnit` 不得声明跨边界 resource、跨 wasm 句柄或直接 C ABI 调用；跨二进制仅值传递或 `RFC-0054` 受控流桥; bind=feature/crypto-boundary,feature/storage-boundary,feature/network-boundary,feature/platform-boundary,feature/filesystem-reference

- policy/v222-zero-oss-and-whitelist-intake: 遵循方案A零新增三方库总原则(维持仓内既有22库零新增、零改third_party/、零公开开源符号、放弃RAR与移出重型媒体核心仓)；准入v2.22白名单单元archive(48000,零新库自研TAR/ZIP直链ofsl_{zlib,zstd,bzip2,liblzma})、ipc(49000)、text_utils(50000,ofsl_fmt_header_only)、crypto_otp(51000)/crypto_jose(52000,Botan 3.7.1禁alg:none/jku/x5u无OAuth/OIDC)、filesystem_glob(53000)/filesystem_mmap(54000)及filesystem_meta walkDir、terminal(55000)、network_tls/network_cidr(共享network:3000)与numeric零新库自研Decimal; bind=feature/crypto-boundary,feature/network-boundary,feature/platform-boundary,feature/filesystem-reference

### v223IntakeAndIsolationRules [v2.23 零新库格式、国际化与 HW-L4 三段隔离约束]

- policy/v223-format-intl-hwl4-intake: 遵循方案A零新增三方库准入v2.23白名单(总计72契约单元/39 activeProfiles)：@openfsn/ofsl-format 6独立高危纯C++二进制(format_csv 56000/format_xml 57000/format_html 58000/format_toml_ini 59000/format_cbor 60000/format_msgpack 61000)+私有Layer 0 ofsl_html_sanitizer(供v2.24复用且config严禁链入高危解析器)、零ICU4C @openfsn/ofsl-intl(62000,复用ofsl_libunicode+ofsl_cctz+轻量CLDR,.wasm远<4MiB)、@openfsn/ofsl-language晋升activeProfiles(沿用RFC-0024免重审)及@openfsn/ofsl-hardware下独立高敏单元hardware_attestation(63000,P14 hardware.attest)与format_cbor/device_identity.verifyAttestation(静链ofsl_botan禁含CBOR)三段隔离; bind=feature/crypto-boundary,feature/language-boundary,feature/platform-boundary

### v224IntakeAndIsolationRules [v2.24 零新库 App 平台能力、OPFS 与外设枚举约束]

- policy/v224-app-platform-opfs-and-peripherals-intake: 遵循方案A 100%零新增三方库准入v2.24白名单(7新单元扩展至3既有组合包，全仓79契约单元/39 activeProfiles)：@openfsn/ofsl-app-shell(ofsl_app_shell)增4纯非UI单元app_lifecycle(64000)/app_connectivity(65000剥user:pass@)/app_permissions(66000只读无弹窗)/app_deeplink(67000白名单拒危险Scheme)与富剪贴板静链L0 ofsl_html_sanitizer(限4MiB/焦点，picker/share/push交OFSUI，ofsn_context_t零GUI桥)；@openfsn/ofsl-secret-store增device_biometrics(68000)/hardware_keystore(69000)独立L0代际句柄零共享旧SecretStore裸句柄且生物识别原子绑硬件私钥签验；@openfsn/ofsl-hardware增独立binaryUnit ofsl_hardware_peripherals(70000,hardware.peripherals.read,web=unsupported,覆盖P012-P016禁开流)并将P018 Battery.list归入hardware复用hardware.power.read；platform增P019并以脱敏ProcessInfo收口P022/P023；filesystem纳入accepted RFC-0049 Emscripten 6.0.1 WasmFS OPFS独立origin Worker(缺OPFS返-5不回退MEMFS); bind=feature/platform-boundary,feature/filesystem-reference

### v225IntakeAndIsolationRules [v2.25 零新库 Cache、Observability 白名单准入与终态收口约束]

- policy/v225-cache-and-observability-intake: 遵循方案A 100%零新增三方库(移出7个重型媒体库与media_image/media_audio不立RFC-0062，维持22三方库/21生产SBOM组件零新增、零改third_party/)经RFC-0063准入v2.25白名单(2独立单单元包，全仓81契约单元/41 activeProfiles，同步OFSL-Architecture.md:106且ORM等业务框架仍禁入)：@openfsn/ofsl-cache(单元cache 71000,binaryUnit=ofsl_cache,硬限cacheMaxEntries=10000与cacheMaxBytes=64 MiB,强绑ofsn_context_t principalId/runtimeId支持managed_r1与legacy_literal fail-closed隔离,LRU驱逐/过期/删除/清理全路径secure_zero,>=1000并发压测0 UAF)与@openfsn/ofsl-observability(单元observability 72000,binaryUnit=ofsl_observability,Metrics基数<=1024+CRLF/ANSI/凭据脱敏,Stacktrace<=64帧+路径凭据脱敏+藏ASLR指针基址,W3C Trace Context traceparent/tracestate严格解析脱敏,严禁塞入ofstd/debug)；全仓SEC-01..36达成36/36(媒体子项标N/A)、FIX=17/17、零printf/console.log(唯一管控cpp/runtime/ofsn_debug.cpp:660)及2.25.0 RG-Tech封版; bind=feature/storage-boundary,feature/logger-boundary,feature/platform-boundary
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/crypto-boundary: done: 定义 `crypto` v1 模板模块边界、mock 安全声明、权限 scope 和最低验收向量; type=doc; files=docs/architecture/SPEC-Modules.md; tests=docs/architecture/SPEC-Modules.md
- feature/storage-boundary: done: 定义 `storage` v2 持久化基础能力边界、resource 和权限要求; type=doc; files=docs/architecture/SPEC-Modules.md; tests=docs/architecture/SPEC-Modules.md
- feature/logger-boundary: partial: 定义 `logger` v2 日志 sink 边界（RFC-0004）; type=doc; files=docs/architecture/SPEC-Modules.md,docs/logger/plan/0001-logger-overview.md; tests=tests/modules/logger/matrix.manifest.json
- feature/language-boundary: partial: 定义 `language` v2 词典查找边界（RFC-0004）; type=doc; files=docs/architecture/SPEC-Modules.md,docs/language/plan/0001-language-overview.md; tests=tests/modules/language/matrix.manifest.json
- feature/network-boundary: partial: 定义 `network` v2 能力族、核心与扩展 SDK、契约单元隔离、统一 Provider、Standard Web Gateway 和业务协议非目标；实现尚未开始; type=doc; files=docs/architecture/SPEC-Modules.md,docs/rfc/RFC-0007-network-sdk-platform-extension.md,docs/rfc/RFC-0008-capability-family-contract-units.md,docs/network/plan/0001-network-provider-full-capability-plan.md; tests=docs/network/plan/0001-network-provider-full-capability-plan.md
- feature/platform-boundary: done: 定义 `platform` v2 平台能力暴露边界和 PAL 非泄露规则; type=doc; files=docs/architecture/SPEC-Modules.md; tests=docs/architecture/SPEC-Modules.md
- feature/filesystem-reference: done: 定义 `filesystem` accepted 主线模块边界、受控 URI、resource 生命周期、Provider profile 与 release-ready 前置要求; type=doc; files=docs/architecture/SPEC-Modules.md; tests=docs/architecture/SPEC-Modules.md
- feature/id-snowflake-boundary: partial: RFC-0023 已准入 `id_snowflake` 首单元并冻结显式时间、Snowflake64、错误/权限、逻辑 family Provider 分离和 typed sequence matrix 边界；实现与技术验收仍待 G1–G5; type=doc; files=docs/architecture/SPEC-Modules.md,docs/rfc/RFC-0023-id-snowflake-module-intake.md; tests=docs/id/plan/0001-id-snowflake-and-module-intake-validation-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/spec-modules-v225-wave0-sync: pass: 同步accepted RFC-0063(方案A零新库移出重型媒体不立RFC-0062，修订OFSL-Architecture.md:106白名单正式纳入独立包@openfsn/ofsl-cache 71000与@openfsn/ofsl-observability 72000禁入ofstd/debug，锁定SEC-01..36 36/36媒体N/A、FIX=17/17、零printf/console.log管控cpp/runtime/ofsn_debug.cpp:660与2.25.0 RG-Tech封版)，全仓反映81契约单元/41 active profiles，未声明技术实现GREEN; covers=policy/v225-cache-and-observability-intake,policy/no-cross-module-resource; reviewed=OFSL-maintainer; datetime=2026-12-26T19:45:00+08:00
- test/spec-modules-v224-wave0-sync: pass: 同步accepted RFC-0049(Emscripten 6.0.1 WasmFS OPFS)与RFC-0061(app-shell 4纯非UI单元64000-67000+富剪贴板静链ofsl_html_sanitizer、secret-store生物识别与密钥库68000-69000独立L0代际句柄隔离、hardware_peripherals 70000与P018归hardware、platform P019/P022/P023收口)，全仓反映79契约单元/39 active profiles，未声明技术实现GREEN; covers=policy/v224-app-platform-opfs-and-peripherals-intake,policy/no-cross-module-resource; reviewed=OFSL-maintainer; datetime=2026-12-26T09:40:00+08:00
- test/spec-modules-v223-wave0-sync: pass: 同步accepted RFC-0059/0060白名单准入(format 6独立单元56000-61000+Layer 0 ofsl_html_sanitizer+config隔离、零ICU4C intl 62000、language晋升activeProfiles及hardware_attestation 63000三段隔离)，全仓反映72单元/39 profiles，未声明技术实现GREEN; covers=policy/v223-format-intl-hwl4-intake,policy/no-cross-module-resource; reviewed=OFSL-maintainer; datetime=2026-12-26T00:05:00+08:00
- test/spec-modules-v222-wave0-sync: pass: 同步2026-12-25方案A全程零新增三方库总原则与accepted RFC-0044/0054/0058白名单准入(archive 48000/ipc 49000/text_utils 50000/crypto_otp 51000/crypto_jose 52000/filesystem_glob 53000/filesystem_mmap 54000/terminal 55000/network_tls与network_cidr共享3000及filesystem_meta walkDir)，未声明技术实现GREEN; covers=policy/v222-zero-oss-and-whitelist-intake,policy/no-cross-module-resource; reviewed=OFSL-maintainer; datetime=2026-12-25T07:00:00+08:00
- test/id-snowflake-governance-sync: pass: RFC-0023 已获 OFSL-maintainer 批准；模块、Provider 与 matrix 边界已同步，未声明技术 GREEN; covers=policy/id-snowflake-intake; reviewed=OFSL-maintainer; datetime=2026-09-09T00:00:00+08:00

### earlyAcceptanceRecords [早期边界审计记录]
- test/network-family-boundary-docs: blocked: 核心/扩展 SDK、server placement 与多契约单元边界已通过结构检查和独立架构复核；正式门禁仍被既有受保护配置和 stale IR/IDL 阻塞; covers=policy/network-family-sdk-boundary,policy/network-sdk-contract-units,policy/network-server-independent-sdk,policy/no-cross-module-resource; reviewed=Codex; datetime=2026-07-15T12:49:35+08:00
- test/network-provider-boundary-docs: pass: RFC-0007、network 计划与模块边界已通过本次定向 AIAudit，阻断项为 0；未批准新的模块依赖边; covers=policy/no-business-protocol-in-network,policy/network-sdk-platform-transparent,policy/resource-lifecycle,policy/no-cross-module-resource; reviewed=Codex; datetime=2026-07-15T10:46:19+08:00
- test/spec-modules-template-migration: pass: AIAudit 黑盒审计已返回 `aiaudit.template-binding.ok`，本文 `SpecV1` 模板绑定通过；全量审计仍被其它历史 Markdown front matter 问题阻断; covers=policy/crypto-template-module,policy/no-database-in-storage,policy/no-business-protocol-in-network,policy/no-pal-leak-in-platform,policy/filesystem-rfc,policy/resource-lifecycle,policy/no-cross-module-resource; reviewed=Codex; datetime=2026-06-03T00:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

**active**（V1.12 已同步 `v2.25 Wave 0` accepted `RFC-0063` 零新库白名单边界，覆盖 **81 契约单元 / 41 active profiles**）。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持模块边界表与 `OFSL-Architecture.md`、`RFC-0024`/`0044`/`0046`–`0049`/`0053`–`0061`/`0063` 同源；严守跨 `binaryUnit` 禁传句柄、三段隔离、纯非 UI 与方案 A 零新增三方库原则。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已同步 `v2.25 Wave 0` accepted `RFC-0063`（移出重型媒体不立 `RFC-0062`，维持 22 三方库 / 21 生产 SBOM 组件零新增），正式纳入独立单单元模块 `@openfsn/ofsl-cache`（`71000`）与 `@openfsn/ofsl-observability`（`72000`，严禁塞入 `ofstd/debug`），全仓反映 **81 契约单元 / 41 active profiles**，放行 `Plan0017` Wave 1/Wave 2 实施与 `2.25.0` `RG-Tech` 封版。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.12|2026-12-26|RFC-0063:81/41
- 1.11 | 2026-12-26 | 同步 `v2.24 Wave 0` accepted `RFC-0049`/`0061`：纳 7 新单元（`64000`–`70000`）扩 3 组合包、富剪贴板静链 `ofsl_html_sanitizer`、`P018 -> hardware`、`platform` 收口与 WasmFS OPFS，全仓 **79 单元 / 39 profiles**。
- 1.10 | 2026-12-26 | 同步 `v2.23 Wave 0` accepted `RFC-0059`/`0060`：纳入 `@openfsn/ofsl-format` 6 独立高危纯 C++ 单元（`56000`–`61000`）与 Layer 0 `ofsl_html_sanitizer`、`@openfsn/ofsl-intl`（`62000`，零 `ICU4C`）、`@openfsn/ofsl-hardware` 下 `hardware_attestation`（`63000`）三段隔离及 `@openfsn/ofsl-language` 晋升 `activeProfiles`，全仓更新至 72 单元 / 39 profiles。
- 1.9 | 2026-12-25 | 同步 2026-12-25 方案 A 全程零新增三方库总原则及 accepted `RFC-0044`/`0054`/`0058`：纳入 `archive`（`48000`）、`ipc`（`49000`）、`text_utils`（`50000`）、`crypto_otp`/`crypto_jose`（`51000`/`52000`）、`filesystem_glob`/`filesystem_mmap`（`53000`/`54000`）、`terminal`（`55000`）与 `network_tls`/`network_cidr`（共享 `3000`），明确 `walkDir` 落 `filesystem_meta.ofsl.ts`、自研 `Decimal`/TAR/ZIP、弃 RAR 与重型媒体移出核心仓。
- 1.8 (RFC-0046/0047) | 2026-12-09 | 同步 accepted RFC-0047（独立 L2 白名单模块 `compression` `base: 24000`）与 RFC-0046（`OFSTD` 第 12 单元 `debug` `base: 23000` 及仅部分取代 `RFC-0004` `logger` 面，保留 `language`）。
- 1.8 | 2026-09-09 | 同步 RFC-0023 accepted：登记 `id_snowflake` 首单元，明确 Snowflake64 契约引用、逻辑 family 与 PAL Provider 分离及 typed scalar/struct/resource sequence matrix 要求。
- 1.7 | 2026-07-29 | 修正 `requirements` 对已移除 `boundaryMatrix` 槽位的引用，保持 strict `SpecV1` 结构一致。
- 1.6 | 2026-07-29 | 同步 `filesystem` RFC-0012 accepted 与 release-ready 前置完成状态。
- 1.5 | 2026-07-15 | 将本地服务器概念修正为独立 server SDK，冻结显式 `local|gateway|auto` placement 与 Standard Web 行为。
- 1.4 | 2026-07-15 | 采纳 RFC-0008：允许 SDK 模块显式组合多个独立契约单元，并将 HTTP、WebSocket、服务器拆为独立扩展 SDK。
- 1.3 | 2026-07-15 | 同步 RFC-0007：`network` 生成 SDK 自动绑定 OFSL-owned Provider，Standard Web 经受控 Gateway 补齐 TCP / UDP。
- 1.2 | 2026-07-06 | 同步 RFC-0004：`logger` / `language` v2 白名单边界、policy 与 feature 条目。
- 1.1 | 2026-06-03 | 迁移为 AIAudit `SpecV1` 可审计模板，补齐 front matter、feature、policy 和 acceptance 记录。
- 1.0 | 2026-05-26 | 建立首阶段模块边界规范。

---
