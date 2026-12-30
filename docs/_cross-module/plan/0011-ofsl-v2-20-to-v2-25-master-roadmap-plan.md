---
id: ofsl-plan-0011-v220-to-v225-master-roadmap
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: "draft"
module: _cross-module
version: "1.0.0"
datetime: "2026-12-27T13:35:04+08:00"
---

# title [OFSL v2.20–v2.25 跨平台演进、上线前模块拆分与全栈能力完备总开发方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

承接 v2.19.0 三端基线，规划 v2.20–v2.25 六个版本实现全仓去 _ext 与上线前大拆分（36 → 53 契约单元）、6 维统一平台合同、安全前置与硬件指纹、统一异步流协议与核心标准库、结构化格式/国际化/硬件证明、App 平台能力及媒体与全平台正式 Release。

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

[开发索引](../../development/README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

承接 `2.19.0`（`f9a80cc72`，36 单元、20 activeProfiles）基线，挂载 [Spec0003](../spec/0003-ofsl-security-hardening-and-limits-baseline.md) 与 [Spec0004](../spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md)，规划 `v2.20`–`v2.25`：确立 C++ 原生为主、Web 扩展支持与一套代码跨端运行，以二进制单元解耦契约与隔离边界，上线前完成去 `_ext` 与 7 组拆分（36 → 53 单元）及六道安全防线。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`2.10.1`/`2.15.0`/`2.19.0` 固定槽只读禁改。自审计发现 `crypto_ext`/`filesystem_ext` 违规、7 组待拆（`database.ofsl.ts` 1,268 行抽值不拆）、`*.ofsl-types.ts` 缺失、缺 6 维合同与 `FIX-01`–`17` 缺口；已批准二进制单元、Layer 0 零公开三方接口、`v2.20` G1/G2 双闸门及 `v2.25` `RG-Tech`/`RG-Public` 分层。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、C++/TS 研发、子代理、独立安全与架构审计员及消费方团队。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

规划跨版本路由、二进制单元、零公开三方接口、6 维合同、`HW-L0`..`HW-L4`、**方案 A 零新库总原则**（OFSL 定位通用型跨平台标准库对齐 TS/Node.js，2026-12-25 维护者批准 `v2.20`–`v2.25` 全程维持仓内既有 22 个三方库零新增、零改 `third_party/`、零公开开源符号，移除原 13 组候选库、弃 RAR、移出重型媒体）及六道防线（Win/Linux-x64/Web 必过，`macOS`/`aarch64` 及无宿主机移动冒烟 `pending`，6 维静态 100% PASS）。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### absoluteProhibitions [绝对禁止规则]

1. **严禁使用 `_ext` 命名方式**：任何新增模块、契约单元、C ABI 前缀、目录、包名严禁使用 `_ext` 或产品迭代小版本号后缀；存量 `crypto_ext` 与 `filesystem_ext` 必须在 `v2.20` 上线前彻底拆解并废除，不保留 alias/shim（项目 `private: true` 尚未正式对外发布）。
2. **上线前先完成所有必要拆分**：实测 36 个契约单元后，7 组大模块（`crypto`、`filesystem`、`collections`、`execution`、`memory`、`compression`、`platform`）必须在 `v2.20` 一次拆分到位（**36 → 53 契约单元**：废 2 个 `_ext`，7 组 9 源单元拆为 26 目标单元净增 17；`crypto` 143 方法 = 迁移 135 + 删 `SHA256Context` 5 + 清 DSL delete 占位 3；`database.ofsl.ts` 1,268 行本版抽值不拆）。
3. **严禁公开任何开源库接口、头文件或符号**：`ofsl_botan`、`ofsl_lexbor`、`ofsl_zlib`、`ofsl_libunicode` 等**仅为仓库内部 CMake DAG Layer 0 私有静态构建目标名**，绝不向消费者暴露任何三方头或符号；Native 动态库（`.dll`/`.so`/`.dylib`）对外仅导出 `ofsn_*` C ABI 并隐藏全部内部符号（`-fvisibility=hidden`）；Native 静态联链禁止同进程混链不同 Botan 子集以防 ODR/重复符号冲突。
4. **方案 A 全程 100% 零新增三方库与强 SSOT 原则**：OFSL 定位为通用型跨平台标准库（对齐 TS/Node.js），2026-12-25 核心维护者拍板 `v2.20`–`v2.25` 全程维持仓内既有 **22 个三方库（~450 MB）零新增**、零改 `third_party/`、零公开开源符号，移除原计划 13 组候选库（`libarchive`/`mpdecimal`/`pugixml`/`toml++`/`libcbor`/`mpack`/`lexbor` HTML/`ICU4C`/`libpng`/`libjpeg-turbo`/`libwebp`/`libavif`/`dav1d`/`libopus`/`miniaudio.h`），放弃专有格式 RAR 并将重型媒体解码移出核心仓；不恢复退役 target、不增自有 Python；**强 SSOT**：`modules.json`/`errors.json`/`security-limits.json` 动态派生校验，非 crypto 内部 SHA-256 唯一原语；先 Win 编测再他端。


### binaryUnitModel [二进制单元模型与包形态原则]

- **契约与二进制解耦**：**契约单元**（`.ofsl.ts`、IDL、C ABI 前缀）与**二进制单元**（一个 `.wasm`/`.dll`/`.so`）解耦；同二进制单元内可共享句柄，**跨二进制单元仅传值（`v2.20`–`v2.21`），`RFC-0054` 流协议自 `v2.22` 起生效**。
- **包形态原则**：`crypto` 保持 4 个独立包：`@openfsn/ofsl-crypto`（基础 4 单元 + `v2.22` `crypto_otp`/`crypto_jose` 合为 `ofsl_crypto`）、`@openfsn/ofsl-crypto-{gm,pqc,x509}`（各 1 独立包 + 独立二进制单元）；WASM 按二进制单元裁剪 Botan 子集，Native 分发形态与红线 15 边界由 `RFC-0055` 锁定。`ofstd` 与子模块按 `RFC-0055` 保持独立包并通过 `@openfsn/ofsl-ofstd` 元包组合；高危解析器（`archive` 与 `format` 6 单元）各自独立二进制单元（`media_image`/`media_audio` 已移出核心仓）。
- **生效门禁**：H3/P9/`SPEC-SDK §13.6.0` 修订由 `v2.20` Wave 0 `RFC-0055` 完成；**批准前现行 H3 仍有效**。

### securityAndHwLayers [六道安全防线与 HW-L0..HW-L4 硬件能力分层]

挂载 [Spec0003](../spec/0003-ofsl-security-hardening-and-limits-baseline.md) 与 [Spec0004](../spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md) 六道防线（`ofsl/registry/security-limits.json` 生成链与 L0 原语骨架在 `v2.20` G1 1A/1B 前置落地、`ofsn_alloc` 与 v2 四件套、默认安全、编译硬化+通用双轨语料 runner+开发/Release 分档自带 ASan/UBSan+`v2.20` 起自有 `cpp/{core,pal,runtime}/` 增量 `clang-tidy`/覆盖率+SBOM 接入 `build-manifest.mjs`、`Plan0049` 基于既有夹具越权负测、`FIX-01`–`17` 在 G2 终态清零）。硬件能力分层统一为 `HW-L0`..`HW-L4`：

| 分层 | 名称 | 定义与核心范围 |
|---|---|---|
| `HW-L0` | 基础环境与信号实测 | Win/Linux/macOS/移动可用性矩阵与 OEM 占位黑名单定稿 |
| `HW-L1` | 原生采集与交叉核验 | 内核/ioctl/SMBIOS/CPUID/永久 MAC/IOKit/sysfs 多源原始采集与交叉核对 |
| `HW-L2` | 完整性信号与纯计算指纹 | VM/调试器/Secure Boot/HVCI/`LD_PRELOAD`/`DYLD` 检测、熵门槛与 `scopeSalt` HMAC |
| `HW-L3` | 硬件根信任摘要 | TPM 2.0 方案 A 零新库（Win `Tbs.dll` + Linux `/dev/tpmrm0` 共用无 STL 纯 C++ 原始命令帧 + `InternalSha256`）与 30 次/分限流（macOS/移动/Web 标 `unsupported`） |
| `HW-L4` | 可验证硬件证明 | 非对称硬件私钥签名挑战+服务端 `nonce` 远端证明闭环（`v2.23` 交付） |


### platformContract [6 维统一平台合同与 CI/Sanitizer 矩阵]

| 层面 | 规范与边界（`windows`/`linux`/`macos`/`android`/`ios`/`web`） |
|---|---|
| DSL / IDL 与 TS/Web | `@ofsl.target_support` 6 维（`supported`/`degraded`/`gateway`/`unsupported`+原因）；TS 保持双槽+`TS2684`，OFSC 静态诊断。 |
| C++ SDK 诊断 | 保留统一可编译声明，默认仅对当前目标 `unsupported` API 标 `[[deprecated("unsupported on <target>: <reason>")]]` 编译期告警，`OFSL_SUPPRESS_TARGET_WARNINGS` 可抑制，`OFSL_STRICT_TARGET_CHECK` 升错误，运行时保留 `-5` 兜底。 |
| 必过主体与边界 | **Windows / Linux-x64 / Web** 为必过验收主体；正式 Release 态本机 Win `<llvm-root>` + WSL `gcc 13.3` 自带 ASan+UBSan 必实跑零报告（开发态缺运行库允许 `not-run` 不判过）；`v2.20` 起自有 `cpp/{core,pal,runtime}/` 增量启用 `clang-tidy`/覆盖率（排除 `third_party/`，缺工具按免新装原则记录不强装）。`--output-target linux-arm64` ↔ `linux-aarch64`；`macOS`/`linux-aarch64` 缺 runner 标 `pending` 并修订 `META-Acceptance §17.1`。**Android/iOS 无 macOS/Xcode 或未配置 Android NDK 宿主机时同口径标 `pending` 不阻塞封版，6 维静态声明检查 100% PASS**（真机列授权后可选验收）。 |

### versionRouteTable [分版本总路线与并行关系]

| 版本 | 权威 Plan | 核心交付、闸门与 `SEC-*` 精确映射 | 待建 RFC（Wave 0 起草→审批） | 并行与依赖 |
|---|---|---|---|---|
| `v2.20` | [Plan0012](0012-ofsl-v2-20-module-split-and-platform-matrix-plan.md) | **已封印交付 `2.20.0`**：G1(36→53 拆分、0 自有 `_ext`)+G2(`FIX-01..17`、6 维合同、三端固定槽 140 包与独审 PASS)；`SEC-01/02/04/06/07/08/10/12/14/15/16/18/20..27/32..34` | **全部 `accepted` 并交付**：`RFC-0035`/`0048`/`0053`/`0055`/`0056` | 全路线基座(已完成) |
| `v2.21` | [Plan0013](0013-ofsl-v2-21-hardware-info-and-device-identity-plan.md) | **已交付并获独审 PASS（100% 零新库）**：`ofsl-hardware` 与 `device-identity`(`47000` 段) `HW-L0`–`HW-L3`、方案 A 零新库 TPM 原始帧、Layer 0/1 脱敏下沉 + `Plan0049` 负测（全量三端 release 槽按授权合龙至 `v2.25.0`）；`SEC-28/35/36` | **`RFC-0057` 已 `accepted` 并实测验收** | 依赖 `v2.20`(已完成) |
| `v2.22` | [Plan0014](0014-ofsl-v2-22-async-model-and-stdlib-core-plan.md) | **已交付并获独审 PASS（100% 零新库）**：64 单元/36 profiles/`ci:fast` 31/31 PASS，异步流+自研 `archive`/`Decimal`+`text_utils`+`otp`/`jose`+原语；`SEC-03..31` | **`RFC-0044/54/58` 已 `accepted` 并验收** | 已完成(下步 `v2.23` `Plan0015`) |
| `v2.23` | [Plan0015](0015-ofsl-v2-23-format-intl-and-attestation-plan.md) | **已交付独审 PASS(零新库)**：72 单元/904 方法/39 profiles，自研 `format` 6 单元+`intl`(`1.94M`)+`language`+流+`HW-L4`；`SEC-04/09/11/13/14/18/36` | **`RFC-0059/60` 已 `accepted` 并验收** | 已完成(下步 `v2.24` `Plan0016`) |
| `v2.24` | [Plan0016](0016-ofsl-v2-24-app-platform-capabilities-plan.md) | **已交付独审 PASS(零新库)**：79 单元/934 方法/39 profiles，`app-shell` 4 非 UI+HTML 清洗+`secret-store`+OPFS 8/8+外设；`SEC-05/09/28/29/31/35` | **`RFC-0049/61` 已 `accepted` 并验收** | 已完成(下步 `v2.25` `Plan0017`) |
| `v2.25` | [Plan0017](0017-ofsl-v2-25-media-and-release-closure-plan.md) | **已封印 `2.25.0` `RG-Tech`(零新库)**：81 单元/41 profiles，`cache`+`observability`+三端 179 包+`ci` 48/48+`SEC=36/36`+独审 PASS | **`RFC-0063` 已 `accepted` 并验收** | 全线收官(待 `RG-Public`) |

### ossSelectionTable [全量开源库选型总表（均为内部 Layer 0 私有目标，零公开接口）]

| 类别 | 库名（精确许可） | 定位与硬约束（Wave 0 离线源码入仓锁版本与 SHA-256，禁联网下载；开发前/收口前红线 12 弹窗） |
|---|---|---|
| 维持既有 22 库 | `aws-lc`, `botan`, `brotli`, `bzip2`, `cctz`, `iana-tzdata`, `lexbor-encoding`, `libcurl`, `libregexp`, `libuv`, `llhttp`, `mariadb-connector-c`, `mariadb-server`, `musl-libm`, `nghttp2`, `nghttp3`, `ngtcp2`, `soci`(含 `fmt v12.1.0`), `sqlite3`, `xz`(`ofsl_liblzma`), `zlib`, `zstd` | **零新增、零改 `third_party/`、零公开开源符号**；均为 Layer 0 私有静态目标。`ofsl_{zlib,zstd,bzip2,liblzma}` 供 `v2.22` 自研 `archive`；`soci` `fmt v12.1.0` 经 `cmake/ofsl-fmt.cmake`(`ofsl_fmt_header_only`)供 `text_utils`；`botan` 供 `crypto_otp`/`jose`；`ofsl_libunicode`+`ofsl_cctz` 供 `v2.23` `intl`；`ofsl_lexbor_encoding` 保持原样不引入 HTML/DOM。 |
| 方案 A 全程零新增 | 无（**`v2.20`–`v2.25` 全程 100% 零新增三方库**） | 2026-12-25 核心维护者正式拍板方案 A：延续 `v2.20`/`v2.21` 零新库成果，`v2.22`–`v2.25` 全部自研或复用仓内既有 22 库——`v2.22` 自研 TAR/ZIP 与 `Decimal`（无 RAR）；`v2.23` 自研 `format` 6 单元与纯 C++ Layer 0 HTML 白名单清洗库，复用 `ofsl_libunicode`+`cctz`+内置 CLDR 做 `intl`；`v2.24` 剪贴板复用该纯 C++ 清洗库；`v2.25` 移出重型媒体专注 `cache`/`observability` 与正式封版。 |
| 方案 A 已移除（`v2.22`） | `libarchive`, `mpdecimal`（及独立 `fmt`、专有 RAR） | 放弃引入：`archive` 改用零 STL 纯 C++ 自研 TAR/ZIP 直链既有 `ofsl_{zlib,zstd,bzip2,liblzma}`；`numeric` `Decimal` 仿 `numeric_bigint_core.cpp` 纯 C++ 自研有界十进制大数。 |
| 方案 A 已移除（`v2.23`/`v2.24`） | `pugixml`, `toml++`, `libcbor`, `mpack`, `lexbor` HTML, `ICU4C` | 放弃引入：`format` 6 单元全量紧凑无 STL 纯 C++ 安全自研（含共享 Layer 0 私有 HTML 白名单清洗库供 `v2.23`/`v2.24`）；`intl` 复用 `ofsl_libunicode`+`ofsl_cctz`+轻量内置 CLDR 核心规则（远 `< 4 MiB`）。 |
| 方案 A 移出核心仓（`v2.25`） | `libpng`, `libjpeg-turbo`, `libwebp`, `libavif`, `dav1d`, `libopus`, `miniaudio.h` | 2026-12-25 决议将 7 个重型多媒体解码库及 `media_image`/`media_audio` 从通用标准库核心仓移出（后续按需作独立扩展包，不立 `RFC-0062`）。 |
| 明确禁用/放弃 | `hwinfo`, `dmidecode`/`lshw`, `tpm2-tss`(由方案 A 替代), `ICU4X`, `libaom` | WMI 易 hook；GPL 传染；TPM 2.0 方案 A 零新库替代避 OpenSSL 依赖；破坏纯 C++/TS 链；AVIF 编码器过重。 |
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### phaseV220 [阶段 1（v2.20 已封印）：G1/G2 双闸门、去 _ext 拆分与 FIX-01–17 清零]

- [x] **S1.1 G1 结构与基座闸门（已完成）**：Wave 0 5 份 RFC 全部 `accepted`、10 份架构修订落盘；Wave 1A/1B 交付 `*.ofsl-types.ts`、`binaryUnit`、`security-limits.json` 生成链、L0 安全原语与 9 处 Botan 清理；Wave 2 完成 7 组拆分（36 → 53 单元、0 自有 `_ext`）。
- [x] **S1.2 G2 安全清零与封印闸门（已完成）**：完成 9 超限文件治理、`FIX-01`–`17` 清零、6 维平台合同、47/47 CI 0 漂移、三轨 ASan+UBSan 0 报告、230 万次句柄压测、双轨 Fuzz 8/8、SBOM 21 组件与独立终审 PASS，正式封印 `dist/{windows-x64,linux-x64,web}/2.20.0/`（140 包，`sourceCommit=0cbe51754`）交付下游 OFSC。

### crossVersionIntegration [阶段 2（v2.21–v2.25）：跨版本验收与合龙总规]

- [x] **S2.1 唯一合龙员与方案 A 零新库推进（已完成）**：`v2.21`–`v2.25` 全部 5 版（方案 A 100% 零新库，22 库 / 21 生产 SBOM 组件）均已完成交付与独审 PASS，并于 `2.25.0` 基于干净 `HEAD`（`d72717b33`）封印三端 41-profile `--mode release` 正式固定槽 179 包、通过全量 `npm run ci` 48/48 与全新 `RG-Tech` 独审 `VERDICT: PASS`。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| `v2.20` G1/G2 (Plan0012) | `RFC-0035/0048/0053/0055/0056`、7 组拆分(36→53)、6 维合同、`FIX-01..17` | 批次 1 | `dist/*/2.20.0/`（`ofsl-hardware`、`xz-bzip2`、`crypto` 4 包）、`security-limits.json` |
| `v2.21` (Plan0013) | 硬件采集与设备指纹 `HW-L0`–`HW-L3` + `Plan0049` 硬件夹具负测 | 批次 2 | `@openfsn/ofsl-hardware` 扩展、`device-identity`、`Plan0049` 负测、`2.21.0` |
| `v2.22` (Plan0014) | 方案 A 零新库：统一异步流(`RFC-0054`)+自研 `archive`/自研 `Decimal`/`text_utils`(`ofsl_fmt_header_only`)+`crypto_otp`/`jose`+系统原语 | 批次 3(已完成) | `RFC-0044/54/58`、`@openfsn/ofsl-archive`、`@openfsn/ofsl-ipc`、标准库与原语 |
| `v2.23` (Plan0015) | 方案 A 零新库：纯 C++ 自研 `format` 6 单元、零 `ICU4C` `intl`、`language` 激活、`HW-L4` 防伪与流全适配 | 批次 4 | 独立自研 `format_*`、轻量 `intl`、`HW-L4` 证明闭环 |
| `v2.24` (Plan0016) | A3 裁切+方案 A 零新库：`app-shell` 4 非 UI 单元/纯 C++ Layer 0 HTML 清洗、`secret-store`、OPFS 与 `Plan0049` | 批次 5 | `app-shell`(4 非 UI)/`secret-store`、`RFC-0049` OPFS、移动交叉冒烟 |
| `v2.25` (Plan0017) | 方案 A 零新库(移出重型媒体)：`cache`/`observability`、`SEC-01..36` 适用项全绿与三端 `--mode release` 正式封版 | 批次 6 | `ofsl-cache`、`ofsl-observability`、`RG-Tech` (`dist/*/2.25.0/`)、可选 `RG-Public` |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险项 | 影响 | 缓解策略 |
|---|---|---|
| 未批 `RFC-0055` 前提前合编或泄漏三方符号 | 违背现行 H3 或造成 ODR/符号冲突 | 批准前现行 H3 有效；Layer 0 私有静态目标加 `-fvisibility=hidden` 零公开三方头/符号 |
| `v2.20` 大拆与 17 项修复叠加回归 | 53 单元迁移与 `crypto` 143 方法重排引入错误 | G1 先拆后修、G2 终态清零；先 Win 后他端，`check-api-matrix.mjs` 逐项核验 + 同/跨二进制用例 |
| 宿主机交叉链或工具缺口 | 缺 macOS/Xcode/NDK/aarch64 或 clang-tidy 导致误判 | 无对应宿主机交叉冒烟与 `macOS`/`linux-aarch64` 统一标 `pending`；缺静态工具按免新装记录，Win/WSL/Web 必全绿含自带 ASan |
| 并行合龙冲突或历史 Plan 拖累 `v2.25` | `v2.21`/`v2.22` 写集碰撞或 `Plan0033` 阻塞封版 | 共享注册表指定唯一合龙员；`v2.25` 解绑 `Plan0033`/`0042`/`0045` 历史线、仅继承 `Plan0039`/`0048`/`0049` 可复用子集，区分 `RG-Tech`/`RG-Public` |
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/plan0011-spec0003-six-defenses: 挂载 Spec0003/0004 六道防线：limits 链与 L0 骨架前置 v2.20 G1 1A/1B（ofsn_alloc+v2 四件套），G2 终态清 FIX-01..17；v2.20 起自有 cpp/{core,pal,runtime}/ 增量 clang-tidy/覆盖率（排 third_party/）；过双轨 fuzz/Release 自带 ASan+UBSan/SBOM 接 build-manifest.mjs 及 Plan0049 负测; bind=feature/v220-split-and-matrix,feature/v221-hardware-and-identity,feature/v222-async-and-stdlib,feature/v223-format-intl-attestation,feature/v224-app-platform-and-opfs,feature/v225-media-and-release,feature/plan-draft
- policy/plan0011-no-ext-and-pre-release-split: 禁公开三方符号(动态库仅导ofsn_*)；强SSOT：modules/errors/security-limits为唯一SSOT动态派生Schema/枚举/常量(消硬编码)，非crypto内部SHA256唯一原语；v2.22增crypto_otp/jose(复用Botan零新库,禁alg:none/jku/x5u,无OAuth/OIDC)；v2.20拆36->53(143=135+5+3,db1268不拆); bind=feature/v220-split-and-matrix,feature/v221-hardware-and-identity,feature/v222-async-and-stdlib,feature/v223-format-intl-attestation,feature/v224-app-platform-and-opfs,feature/v225-media-and-release,feature/plan-draft
- policy/plan0011-six-dim-target-contract: `@ofsl.target_support` 覆盖 6 维；TS 走双槽+TS2684，原生走 OFSC；C++ 默认仅对 unsupported 标 [[deprecated]] 告警、OFSL_SUPPRESS_TARGET_WARNINGS 可抑制、OFSL_STRICT_TARGET_CHECK 升报错并留 -5；Win/Linux-x64/Web 必过，macOS/linux-aarch64 及无对应宿主机 Android/iOS 交叉冒烟标 pending 不阻塞封版（6 维静态声明 100% PASS）; bind=feature/v220-split-and-matrix,feature/v221-hardware-and-identity,feature/v222-async-and-stdlib,feature/v223-format-intl-attestation,feature/v224-app-platform-and-opfs,feature/v225-media-and-release,feature/plan-draft

- policy/plan0011-arch-redlines-and-oss-gate: 禁退役target/Python/改third_party；方案A总原则(2026-12-25)：v2.20-v2.25全程维持既有22库零新增/零公开开源符号，移原13组候选库、弃RAR、移出重型媒体(不立RFC-0062)；v2.22自研TAR/ZIP与Decimal；v2.23自研format与零ICU4C intl；v2.24剪贴板用纯C++清洗并交picker等至OFSUI；v2.25分RG-Tech/Public; bind=feature/v220-split-and-matrix,feature/v221-hardware-and-identity,feature/v222-async-and-stdlib,feature/v223-format-intl-attestation,feature/v224-app-platform-and-opfs,feature/v225-media-and-release,feature/plan-draft
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/v220-split-and-matrix: partial: v2.20 G1/G2、*.ofsl-types.ts、7 组拆分(36->53)、6 维与 FIX 清零; type=code; files=docs/_cross-module/plan/0012-ofsl-v2-20-module-split-and-platform-matrix-plan.md; tests=docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md
- feature/v221-hardware-and-identity: partial: v2.21 安全前置、ofsl-hardware 与 device-identity HW-L0-L3; type=code; files=docs/_cross-module/plan/0013-ofsl-v2-21-hardware-info-and-device-identity-plan.md; tests=docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md
- feature/v222-async-and-stdlib: partial: v2.22 异步流、标准库(复用soci fmt)、crypto_otp/jose(复用Botan)与Plan0049; type=code; files=docs/_cross-module/plan/0014-ofsl-v2-22-async-model-and-stdlib-core-plan.md; tests=docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md
- feature/v223-format-intl-attestation: partial: v2.23 format(RFC-0059)、Intl/HW-L4(RFC-0060)与流全适配; type=code; files=docs/_cross-module/plan/0015-ofsl-v2-23-format-intl-and-attestation-plan.md; tests=docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md
- feature/v224-app-platform-and-opfs: partial: v2.24 移交picker/share/push至OFSUI、4非UI单元/ofsl_lexbor/OPFS; type=code; files=docs/_cross-module/plan/0016-ofsl-v2-24-app-platform-capabilities-plan.md; tests=docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md
- feature/v225-media-and-release: partial: v2.25 媒体(AVIF)/cache/Metrics 与 RG-Tech/RG-Public; type=code; files=docs/_cross-module/plan/0017-ofsl-v2-25-media-and-release-closure-plan.md; tests=docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md
- feature/plan-draft: pending: Plan0011 v0.7.0 决议A3/A4、143=135+5+3、PSL、ofsl_lexbor与强SSOT; type=doc; files=docs/_cross-module/plan/0011-ofsl-v2-20-to-v2-25-master-roadmap-plan.md; tests=docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md,docs/_cross-module/spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/plan0011-v225-rg-tech-closure: pass: v2.21-v2.25全线方案A 100%零新库收官与2.25.0 RG-Tech封版通过(Plan0017 1.0.0/RFC-0063 1.2.0)：81单元/954方法/41 profiles，三端固定槽dist/{windows-x64,linux-x64,web}/2.25.0/共179包(Win 59 be27fa37.../Linux 59 cd64f489.../Web 61 a1c7d73e...，sourceCommit=d72717b33f6f771971b8c75b1897ee74480f8352)全量SHA-256读回验真；SBOM 02347ac0...(22库/21生产组件)；SEC=36/36、FIX=17/17、零stdout 0违规、全量npm run ci 48/48 PASS(4861.2s)与全新RG-Tech独审VERDICT PASS(无宿主机扩展平台pending，RG-Public与git push待另行授权); tests=docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md; covers=policy/plan0011-spec0003-six-defenses,policy/plan0011-no-ext-and-pre-release-split,policy/plan0011-six-dim-target-contract,policy/plan0011-arch-redlines-and-oss-gate; reviewed=OFSL-RG-Tech-independent-audit; datetime=2026-12-27T13:35:04+08:00
- test/plan0011-v224-delivery: pass: v2.24(Plan0016/RFC-0049,0061)方案A 100%零新库交付app-shell 4纯非UI单元与富剪贴板静链ofsl_html_sanitizer(焦点强门禁)、Emscripten 6.0.1 WasmFS OPFS独立模式(Playwright双origin真实Chromium 8/8与Node -5)、secret-store强制主体绑定生物识别硬件私钥签验与独立句柄隔离、hardware_peripherals只读/P018归hardware及platform P019/ProcessInfo收口，获原独立只读审查官VERDICT PASS(19/19 CLOSED；79单元/934方法/39 activeProfiles、三端5-profile增量复验、21-Parser三端逐位一致Fuzz、Linux ASan+UBSan+LSan 0报告、ci:fast 31/31 PASS；全量三端固定槽封版按主线延至v2.25.0一次性执行，无宿主机交叉冒烟pending)，并回绑Spec0003共享安全基线验收; tests=docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md; covers=policy/plan0011-spec0003-six-defenses,policy/plan0011-no-ext-and-pre-release-split,policy/plan0011-six-dim-target-contract,policy/plan0011-arch-redlines-and-oss-gate; reviewed=OFSL-independent-audit; datetime=2026-12-26T19:20:00+08:00
### v222AndV223Records [v2.22-v2.23 交付验收记录]
- test/plan0011-v223-delivery: pass: v2.23(Plan0015/RFC-0059,0060)方案A 100%零新库交付format 6独立单元+Layer 0 ofsl_html_sanitizer+config隔离、零ICU4C ofsl-intl(ofsl_intl.wasm=1,938,983 B <<4 MiB)+language激活、RFC-0054流7单元全适配与HW-L4三段隔离防伪三锚点，获原独立只读审查官VERDICT PASS(26/26 CLOSED；72单元/904方法/39 activeProfiles/61错误号段、G0 v0.10 rowCount=633 b63c0fbe...、Win/Web/Linux增量验收、19-Parser三端逐位一致Fuzz、双端ASan+UBSan+LSan 0报告、ci:fast 31/31 PASS；全量三端固定槽按主线延至v2.25.0统一封版，无宿主机交叉冒烟pending)，并回绑Spec0003共享安全基线验收; tests=docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md; covers=policy/plan0011-spec0003-six-defenses,policy/plan0011-no-ext-and-pre-release-split,policy/plan0011-six-dim-target-contract,policy/plan0011-arch-redlines-and-oss-gate; reviewed=OFSL-independent-audit; datetime=2026-12-26T09:05:00+08:00
- test/plan0011-v222-delivery: pass: v2.22(Plan0014/RFC-0044,0054,0058)在方案A 100%零新增三方库下全量交付统一异步流(4 loop合并+111无resource纯值)、自研ofsl-archive(TAR/ZIP直链既有Layer 0)、自研Decimal/collections/text_utils(ofsl_fmt_header_only)/crypto_otp+jose(Botan)与零_ext系统原语(network_tls/cidr,filesystem_glob/walkDir/mmap,terminal,ipc)，获原独立只读审查官VERDICT PASS(64单元/841方法6维全绿、36 profiles、G0 sourceApprovalDigest重签30ea7655... rowCount=617、Win/Web/WSL 14 profiles编测、双端ASan+UBSan 0报告、三轨13/13 Fuzz、ci:fast 31/31 PASS；全量三端--mode release槽按授权合龙至v2.25.0，无宿主机交叉冒烟pending)，并回绑Spec0003共享安全基线验收; tests=docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md; covers=policy/plan0011-spec0003-six-defenses,policy/plan0011-no-ext-and-pre-release-split,policy/plan0011-six-dim-target-contract,policy/plan0011-arch-redlines-and-oss-gate; reviewed=OFSL-independent-audit; datetime=2026-12-25T20:00:00+08:00

### v222Wave0Records [v2.22 Wave 0 验收记录]
- test/plan0011-v222-wave0-scheme-a: pass: 2026-12-25 批准方案A(v2.22-v2.25零新增三方库，维持22库、弃13候选/RAR、移出媒体不立0062)与v2.22 Wave 0 RFC-0044/54/58直接accepted，同步子Plan/Spec放行Wave 1; covers=policy/plan0011-spec0003-six-defenses,policy/plan0011-no-ext-and-pre-release-split,policy/plan0011-six-dim-target-contract,policy/plan0011-arch-redlines-and-oss-gate; reviewed=OFSL-maintainer; datetime=2026-12-25T07:00:00+08:00

### v220AndV221Records [v2.20-v2.21 交付验收记录]
- test/plan0011-v221-delivery: pass: v2.21(Plan0013/RFC-0057)交付@openfsn/ofsl-hardware与@openfsn/ofsl-device-identity(base=47000，100%零新库TPM 2.0方案A与Layer 0/1脱敏HMAC)并闭环13项独审修复，获原独立只读审查官VERDICT PASS(三端增量编测、Win/WSL双端ASan+UBSan零报告、P5同向量、11/11双轨Fuzz、Win增量clang-tidy 9/9、ci:fast 31/31、54单元726/726 6维静态声明PASS；按维护者授权全量三端--mode release固定槽统一合龙至v2.25.0或指定里程碑；客观边界：WSL缺clang-tidy/libmariadb/libssl-dev/setfacl，无宿主机macOS/linux-arm64/android/ios交叉冒烟pending)，并回绑v2.20/v2.21共享安全基线Spec0003验收; tests=docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md; covers=policy/plan0011-spec0003-six-defenses,policy/plan0011-no-ext-and-pre-release-split,policy/plan0011-six-dim-target-contract,policy/plan0011-arch-redlines-and-oss-gate; reviewed=OFSL-independent-audit; datetime=2026-12-24T23:55:00+08:00
- test/plan0011-v220-seal-and-v221-wave0: pass: v2.20.0三端固定槽140包封印交付OFSC且独审PASS；v2.21 Wave 0批准RFC-0057并拍板TPM 2.0方案A零新库(放弃tpm2-tss)，完成HW-L0实测与旧文档同步，放行v2.21 Wave 1/2; covers=policy/plan0011-spec0003-six-defenses,policy/plan0011-no-ext-and-pre-release-split,policy/plan0011-six-dim-target-contract,policy/plan0011-arch-redlines-and-oss-gate; reviewed=OFSL-maintainer; datetime=2026-12-24T19:00:00+08:00
- test/plan0011-wave0-a2-lock: pass: 核心维护者批准Wave 0 5份RFC(0035/48/53/55/56)并锁定FIX-15方案A(强化内置后缀表+list()隐httpOnly，v2.20零新库)，同步10份架构文档并放行Wave 1A/1B; covers=policy/plan0011-spec0003-six-defenses,policy/plan0011-no-ext-and-pre-release-split,policy/plan0011-six-dim-target-contract,policy/plan0011-arch-redlines-and-oss-gate; reviewed=OFSL-maintainer; datetime=2026-12-21T12:30:00+08:00

### earlyDraftRecords [早期规划验收记录]
- test/plan0011-v070-audit-and-decisions: pending: 落地三轮审计纠偏与A3/A4：crypto 143=135+5+3、ofsl_lexbor合并、otp/jose复用Botan与soci fmt、v2.24移交OFSUI、强SSOT与零新库，待推进; covers=policy/plan0011-spec0003-six-defenses,policy/plan0011-no-ext-and-pre-release-split,policy/plan0011-six-dim-target-contract,policy/plan0011-arch-redlines-and-oss-gate; reviewed=OFSL-engineer; datetime=2026-12-21T02:30:00+08:00
- test/plan0011-v060-alignment: pending: 统一G1/G2/RG术语、36->53/db1268/text_utils、RFC-0053/59/60、增量clang-tidy、Wave0入仓与移动冒烟pending口径，待推进; covers=policy/plan0011-spec0003-six-defenses,policy/plan0011-no-ext-and-pre-release-split,policy/plan0011-six-dim-target-contract,policy/plan0011-arch-redlines-and-oss-gate; reviewed=OFSL-engineer; datetime=2026-12-21T01:25:00+08:00
- test/plan0011-v050-audit-convergence: pending: 挂载Spec0003/0004、零公开接口、G1/G2双闸门、C++ [[deprecated]]/STRICT、Win/WSL/Web必过与v2.25分层，待推进; covers=policy/plan0011-spec0003-six-defenses,policy/plan0011-no-ext-and-pre-release-split,policy/plan0011-six-dim-target-contract,policy/plan0011-arch-redlines-and-oss-gate; reviewed=OFSL-engineer; datetime=2026-12-20T23:59:00+08:00
- test/plan-draft: pending: 已采纳二进制单元模型（用户 2026-12-20 批准方向，RFC-0055 修订 H3/P9/SPEC-SDK §13.6.0，批准前现行 H3 仍有效）并全量同步至 Plan0011–Plan0017，待各版推进; covers=policy/plan0011-spec0003-six-defenses,policy/plan0011-no-ext-and-pre-release-split,policy/plan0011-six-dim-target-contract,policy/plan0011-arch-redlines-and-oss-gate; reviewed=OFSL-engineer; datetime=2026-12-20T22:40:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

draft（1.0.0 v2.20–v2.25 全线收官，2.25.0 三端 179 包 RG-Tech 技术封版完成，全新独审 VERDICT: PASS）

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

`v2.21`–`v2.25` 全部 5 版及 `2.25.0` 三端 179 包 `RG-Tech` 正式技术封版均已完成；下一步待维护者独立授权决定 `git push` 或启动 `RG-Public` 对外发布。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

`v2.20.0`（140 包）及 `v2.21`–`v2.25` 全部 5 版在方案 A 100% 零新库（22 库 / 21 生产 SBOM 组件 `02347ac0...`）下全线交付（81 单元 / 954 方法 / 41 `activeProfiles`）；`2.25.0` 三端固定槽 179 包（`sourceCommit=d72717b33`）全量 SHA-256 读回验真，终态全量 `npm run ci` 48/48 PASS（`4861.2s`），`SEC=36/36`、`FIX=17/17`、零 stdout 门禁 0 违规并获全新 `RG-Tech` 独审 `VERDICT: PASS`；待维护者授权决定 `git push` 或 `RG-Public`。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.10.0 | 2026-12-24 | `v2.21`(`Plan0013`/`RFC-0057`)终态交付与独审 PASS，置 `v221` `done` 并登验收，下步 `v2.22`。
- 0.9.0 | 2026-12-24 | 同步 `v2.20.0` 封印交付（`v220-split-and-matrix` 置 `done`、勾 `S1.1`/`S1.2`）与 `v2.21` Wave 0 闭环（`RFC-0057` `accepted`、TPM 2.0 方案 A 放弃 `tpm2-tss` 实现零新库），拆分 `versionRouteTable` 消除超长告警。
- 0.8.0 | 2026-12-21 | Wave 0 收口与 A2 锁定：5 份 RFC 转 `accepted`；锁定 `FIX-15` 方案 A（强化内置后缀表 + `list()` 隐 `httpOnly`，`v2.20` 零新库）并放行 Wave 1A/1B。
- 0.7.0 | 2026-12-21 | 审计纠偏与用户拍板决议 A3/A4：修正 crypto 143=135+5+3；PSL(MPL-2.0) 明确归属 v2.20 Wave 0 离线入仓锁 SHA-256；v2.23/v2.24 先合龙者升级合并 ofsl_lexbor_encoding 为 ofsl_lexbor 并同步 THIRD_PARTY_NOTICES；v2.22 ofsl_crypto 增 crypto_otp/crypto_jose（复用 Botan 零新库，禁 alg:none/jku/x5u、显式白名单、无 OAuth/OIDC）；v2.24 移交 app_picker/share/push 至 OFSUI 仅留 4 非 UI 单元；固化零冗余三方库（优先复用 soci fmt/内置表）与强 SSOT 动态派生原则。
- 0.6.0 | 2026-12-21 | 术语与条款对齐：G1/G2 与 RG-Tech/RG-Public 替换旧称；36->53 单元、database 1268 行、text_utils 修正；补 RFC-0053/0059/0060 主题与 v2.20/v2.25 SEC-* 全集；明确 G1 先拆后修(1A/1B 前置限额与 L0 原语骨架)/G2 终态清零、v2.20 增量 clang-tidy/覆盖率、Wave 0 离线三方库入仓、无宿主机 Android/iOS 交叉冒烟 pending 口径及 structuredRules 补绑 feature/plan-draft。
- 0.5.0 | 2026-12-20 | 审计收敛：挂载 Spec0004；新增 HW-L0..HW-L4 与 HTTP/2、HTTP/3 术语；锁死零公开开源接口/符号、crypto 4 独立包与 ofstd 独立包可行性原则；前移 RFC-0035/0048 至 v2.20、设 M1/M2 双闸门、C++ [[deprecated]]+STRICT 诊断、Win/Linux-x64/Web 必过(含 Release 自带 ASan)、v2.24 ofsl_lexbor 静态清洗、fmt/ICU4C/AVIF/miniaudio/tpm2-tss 细化、v2.25 解绑历史线区分 R4/R5 及 36->52 单元/143 方法数值修正。
- 0.4.0 | 2026-12-20 | 采纳二进制单元模型：确立契约单元与二进制单元解耦、同二进制共享句柄与跨二进制只传值/RFC-0054 流规则、高危解析器独立划分原则及 RFC-0055 修订 H3/P9/SPEC-SDK §13.6.0 生效门禁。
- 0.3.0 | 2026-12-20 | 审计修正：8 组改 7 组且 database 本版不拆、*.ofsl-types.ts 列为 v2.20 前置、同步 execution 3 单元/v2.20 建 ofsl-hardware/compression-xz-bzip2/Botan 子集裁定、补 tpm2-tss 裁剪与 PSL 快照，并统一切为免新装测试工具验收规则。
- 0.2.0 | 2026-12-20 | 挂载 Spec0003 六道安全防线横切门禁、FIX-01–17 清零与 Plan0049 沙箱前移，补齐 AVIF (libavif+dav1d) 选型，统一 feature/验收为 pending。
- 0.1.0 | 2026-12-20 | 初版：建立 OFSL v2.20–v2.25 跨平台演进、上线前模块拆分与全栈能力完备总开发方案。
- 0.1 | 2026-12-20 | 创建最小 PlanV1 骨架。
