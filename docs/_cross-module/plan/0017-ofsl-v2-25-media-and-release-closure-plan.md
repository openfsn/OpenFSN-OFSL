---
id: ofsl-plan-0017-v225-media-and-release-closure
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: "draft"
module: _cross-module
version: "1.0.2"
datetime: "2026-12-29T15:05:00+08:00"
---

# title [OFSL v2.25 开发方案：零新库本地缓存、可观测性与全平台正式 Release 封版收口]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

规划 OFSL v2.25.0 方案 A 100% 零新库增量演进与全平台 Release 总收口：落实 2026-12-25 决议移出重型媒体（不立 RFC-0062）并生效 RFC-0063，按 Wave 0 至 Wave 2 交付独立零新库包 @openfsn/ofsl-cache 与 @openfsn/ofsl-observability（禁入 ofstd/debug），收口 SEC-01..36（36/36，媒体子项 N/A）与 FIX=17/17，继承 Plan0039/0048/0049 可复用子集，达成 2.25.0 RG-Tech 三端固定槽技术封版与授权后 RG-Public 公开收口（解绑历史未闭 Plan）。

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

规划 OFSL `v2.25.0` 零新库收口与全平台正式封版（`RG-Tech`）：经 2026-12-25 核心维护者决议采纳方案 A，将 7 个重型多媒体解码库及 `media_image`/`media_audio` 从通用标准库核心仓移出（不再立 `RFC-0062`），本版聚焦零新库 `@openfsn/ofsl-cache` + 独立包 `@openfsn/ofsl-observability`（`Metrics`/`Stacktrace`/W3C Trace Context，禁入 `ofstd/debug`）、`RFC-0063` 审批、基于干净 `HEAD` 的全量三端 `--mode release` 正式固定槽封版（`2.25.0` `RG-Tech`）及 `SEC-01..36`（除移出媒体裁减项外全绿）收口。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSL 定位为通用型跨平台标准库（对齐 TS/Node.js），`v2.20`–`v2.24` 均坚守仓内既有 22 个三方库零新增；2026-12-25 核心维护者正式决议移出 7 个重型多媒体解码库（`libpng`/`libjpeg-turbo`/`libwebp`/`libavif`/`dav1d`/`libopus`/`miniaudio.h`）及 `media_image`/`media_audio`（后续按需作独立扩展包）；同时解绑 `Plan0033`/`0042`/`0045` 历史线，并在 `v2.25.0` 合龙 `v2.21`–`v2.25` 全量三端 `--mode release` 正式固定槽。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、运行时与安全开发子代理、独立安全/架构审查员及 Release 签审负责人。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

**100% 零新增任何三方库**，覆盖 `@openfsn/ofsl-cache`、`@openfsn/ofsl-observability`、`RFC-0063` 审批、全量三端 `--mode release` 固定槽封版（`RG-Tech` `2.25.0` `private: true`）与授权后 `RG-Public`。不含已移出核心仓的 `media_image`/`media_audio` 及定位/触觉/mDNS/WebRTC/BLE 等远期扩展；Win/Linux-x64/Web 为必过主体，`macOS`/`linux-aarch64` 及无宿主机 Android/iOS 交叉冒烟标 `pending`（6 维静态声明 100% PASS）。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### scopeWave0AndMediaExtraction [Wave 0：移出重型媒体决议与 `RFC-0063` 审批]

- **重型媒体移出核心仓（2026-12-25，无 `RFC-0062`）**：7 个重型多媒体库（`libpng`/`libjpeg-turbo`/`libwebp`/`libavif`/`dav1d`/`libopus`/`miniaudio.h`）及 `media_image`/`media_audio` 移出通用标准库核心仓（后续按需作独立扩展包，不再立 `RFC-0062`）。
- **`RFC-0063` 与零新库核验**：已生效 [RFC-0063](../../rfc/RFC-0063-cache-and-observability-whitelist-intake.md)（`accepted 1.0.0`，同步修订 `OFSL-Architecture.md:106` 与 `SPEC-Modules.md` 纳入 `cache` `71000` 与 `observability` `72000`，全仓 81 单元 / 41 active profiles）；核实 `gcov`/`<llvm-root>` 边界（不装新软件，100% 零新增三方库，维持 22 三方库 / 21 生产 SBOM 组件、零改 `third_party/`、零公开开源符号）。

### scopeWave1CacheObservability [Wave 1：`ofsl-cache` 与 `@openfsn/ofsl-observability`]

- **`@openfsn/ofsl-cache`（按包一二进制，`SEC-17/28/35`）**：纯 C++ 并发有界缓存，强限 `10000` 条/`64 MiB`、`principalId/runtimeId` 隔离、驱逐 `secure_zero` 及 ≥1000 并发压测（6 端 `supported`）。
- **`@openfsn/ofsl-observability`（独立包，`SEC-04/15/35`）**：统一承接 `Metrics`（基数 `<=1024`+脱敏）、`Stacktrace`（脱敏/藏 ASLR/`<=64` 帧）与 W3C Trace Context（`traceparent`/`tracestate` 解析透传，对齐 `META-Acceptance §17.2`），**禁进 `ofstd/debug`**。

### scopeWave2ReleaseSeal [Wave 2：解绑历史线、干净 `HEAD` 三端正式封版与 `RG-Tech`/`RG-Public`]

- **解绑与合龙**：解绑 V1 `Plan0033`/`0042`/`0045`，仅继承 `Plan0039`/`0048`/`0049` 可复用子集；将 `cache`/`observability` 纳入 release 清单与 `sbom[]`（22 库零新增），共享登记表由唯一合龙员串行修改。
- **封版门禁**：基于干净 `HEAD` 跑通 `check:final-release-binding`、禁 `printf`/`console.log`、自有 `cpp/{core,pal,runtime}/` 增量 `clang-tidy`/覆盖率、Win/WSL 自带 ASan+UBSan **实跑零报告**（禁 `not-run`）、`SEC-01..36`（除移出媒体裁减项外全绿）、6 维声明 100% PASS 及三端（`windows-x64`/`linux-x64`/`web`）`--mode release` 正式固定槽 readback（`macOS`/`aarch64`/无宿主机移动冒烟标 `pending`），独审 PASS 达成 **`RG-Tech`（`2.25.0` `private:true`）**；授权后再行 `RG-Public` 与 `check:post-publish`。
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### wave0RfcAndToolchain [Wave 0：`RFC-0063` 审批、媒体移出确认与工具链边界核实]

- [x] **W0.1 审批 `RFC-0063` 与核实零新库收口边界**：已落实 2026-12-25 决议（移出 7 个重型多媒体库与 `media_image`/`media_audio`，不立 `RFC-0062`），新建生效 [RFC-0063](../../rfc/RFC-0063-cache-and-observability-whitelist-intake.md)（`accepted 1.0.0`，同步修订 `OFSL-Architecture.md:106` 与 `SPEC-Modules.md` 白名单纳入 `cache` `71000` 与 `@openfsn/ofsl-observability` `72000`，全仓 81 单元 / 41 active profiles）并核实 `gcov`/`<llvm-root>` 边界与 100% 零新增三方库（22 库 / 21 生产 SBOM 组件）。

### wave1CacheAndObservability [Wave 1：零新库缓存与可观测性并行交付]

- [x] **W1A.1 `@openfsn/ofsl-cache`（按包一二进制，零新库）**：交付 `10000` 条/`64 MiB` 硬顶、`principalId/runtimeId` 租户隔离、驱逐 `secure_zero` 与 ≥1000 并发压测回归。
- [x] **W1B.1 `@openfsn/ofsl-observability`（独立包，零新库）**：交付 `Metrics`（基数 `<=1024`+脱敏）、`Stacktrace`（脱敏/藏 ASLR/`<=64` 帧）与 W3C Trace Context（`traceparent`/`tracestate` 严格解析与脱敏透传），严禁进 `ofstd/debug`。

### wave2ReleaseClosure [Wave 2：干净 `HEAD` 三端 `--mode release` 正式封版与 `SEC-01..36` 收口]

- [x] **W2.1 Release 全量扩展与可复用子集继承**：将 `cache`/`observability` 纳入 release 清单与 `sbom[]`（22 库零新增）；解绑 `Plan0033`/`0042`/`0045`，继承 `Plan0039`/`0048`/`0049` 可复用消费与授权子集。
- [x] **W2.2 `RG-Tech` 正式封印 `2.25.0` 与授权后 `RG-Public`**：基于干净 `HEAD` 跑通 `check:final-release-binding`、仅自有 `cpp/{core,pal,runtime}/` 增量 `clang-tidy`/覆盖率（缺项记环境边界）、禁 `printf`/`console.log`、Win/WSL 自带 ASan+UBSan 实跑零报告、人工 CVE 清单、`SEC-01..36`（除移出媒体裁减项外全绿）、6 维声明 100% PASS 与全量三端（`windows-x64`/`linux-x64`/`web`）`--mode release` 正式固定槽 readback（`macOS`/`aarch64`/无宿主机移动冒烟 `pending`），唯一合龙员合龙并独审 PASS 达成 `RG-Tech`（`2.25.0` `private:true`）；后续另行授权再执行 `RG-Public` 与 `check:post-publish`。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| Wave 0 | 落实移出媒体决议（无 `RFC-0062`）、审批 `RFC-0063` 与核实工具边界 | 已完成 | accepted `RFC-0063`、`OFSL-Architecture.md:106`/`SPEC-Modules.md` 白名单同步、零新库核验 |
| Wave 1 | 零新库并行交付 `ofsl-cache` 与 `@openfsn/ofsl-observability` | 并行轨 A/B | `ofsl-cache`、`@openfsn/ofsl-observability`（Metrics/Stacktrace/W3C Trace） |
| Wave 2 | Release 扩展、`SEC-01..36` 适用项全绿、干净 `HEAD` 三端 `--mode release` 封版 | `v2.25.0` 收口 | `RG-Tech`(`dist/*/2.25.0/`+完整 evidence)、可选 `RG-Public` |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

1. **`Metrics`/`Stacktrace` 污染 `ofstd` 或历史 Plan/`clang-tidy` 告警阻塞**：unwind 污染元包、`Plan0033`（NO-GO）或全量历史静态告警将阻塞封版。缓解：观测与 W3C Trace 统一归属独立包 `@openfsn/ofsl-observability`；解绑 `Plan0033`/`0042`/`0045` 并区分 `RG-Tech`/`RG-Public`；`clang-tidy`/覆盖率仅扫自有 `cpp/{core,pal,runtime}/` 增量执行，缺工具记环境边界。
2. **缓存租户隔离失效或并发 UAF**：高并发驱逐/跨 `Context` 键碰撞将导致越权泄密或 UAF。缓解：键强制绑定 `principalId/runtimeId`、驱逐 `secure_zero`、跑 ≥1000 并发压测与 Win/WSL 自带 ASan+UBSan 零报告。
3. **Release `sbom[]` 缺失、脏工作区封版或 `not-run` 放行 Sanitizer**：违反 `META-Acceptance §15`。缓解：严格基于干净 `HEAD` 执行三端 `--mode release` 封版，确认 `sbom[]`（22 库零新增）非空且 Win/WSL 自带 ASan+UBSan 实跑零报告方可达成 `RG-Tech`。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/plan0017-rfc-and-oss-zero-gpl: 落实2026-12-25方案A(100%零新增三方库，移出7个重型多媒体解码库与media_image/media_audio至未来独立扩展包，不立RFC-0062)；起草审批RFC-0063(同步修订OFSL-Architecture.md:106与SPEC-Modules.md纳入cache与observability)，严禁公开开源符号、改third_party/或擅自装新软件，核实gcov/<llvm-root>工具边界; bind=feature/v225-wave0-rfc-and-oss,feature/v225-wave1c-cache-observability,feature/plan-draft
- policy/plan0017-media-bombs-overflow-and-fuzz: media_image与media_audio已于2026-12-25决议移出核心仓(v225-wave1a-media-image/v225-wave1b-media-audio标记裁减/不适用，保留未来独立扩展包参考限额与防线，不阻塞2.25.0 RG-Tech封版); bind=feature/v225-wave1a-media-image,feature/v225-wave1b-media-audio,feature/plan-draft
- policy/plan0017-cache-metrics-stacktrace-hardening: 零新库交付ofsl-cache(按包一二进制，10000/64 MiB/租户隔离/secure_zero/压测)与独立包@openfsn/ofsl-observability(Metrics基数<=1024/Stacktrace脱敏藏ASLR<=64帧/W3C Trace Context)，严禁进ofstd/debug; bind=feature/v225-wave1c-cache-observability,feature/plan-draft
- policy/plan0017-release-security-total-gate: 解绑Plan0033(docs/_tooling/plan/0033-ofstd-v1-0-0-release-plan.md)/42/45，仅继承Plan0039/48/49可复用子集；基于干净HEAD执行全量三端--mode release正式固定槽封版(2.25.0 RG-Tech)，核对sbom[](22库零新增)、仅自有cpp增量clang-tidy/覆盖率与Win+WSL自带ASan+UBSan实跑零报告(禁not-run)；SEC-01..36除移出媒体项标注裁减/不适用外全绿；6维声明100% PASS，无宿主机移动冒烟标pending；授权后再执行RG-Public与check:post-publish; bind=feature/v225-wave2-vault-closure,feature/v225-wave2-security-closure,feature/v225-wave2-release-seal,feature/plan-draft
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/v225-wave2-release-seal: partial: 全量收口扩展/增量clang-tidy+gcov/ASan+UBSan/零裸输出/2.25.0 RG-Tech+RG-Public; type=code; files=scripts/release/build-manifest.mjs,scripts/release/build-audit-report.mjs,scripts/release/lib/commandGates.mjs; tests=docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md
- feature/v225-wave2-security-closure: partial: 继承Plan0048/0049授权回归、SEC-01..36(36/36媒体N/A)与FIX=17/17收口; type=code; files=docs/_tooling/plan/0049-runtime-authorization-system-development-plan.md; tests=docs/_cross-module/spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md
- feature/v225-wave2-vault-closure: partial: 继承Plan0039可复用包消费测试子集(解绑docs/_tooling/plan/0033-ofstd-v1-0-0-release-plan.md与42/45); type=code; files=docs/_tooling/plan/0039-ofsl-v2-vault-realworld-acceptance-plan.md; tests=docs/_tooling/plan/0039-ofsl-v2-vault-realworld-acceptance-plan.md
- feature/v225-wave1c-cache-observability: partial: RFC-0063零新库ofsl-cache(71000)与独立ofsl-observability(72000,禁入ofstd/debug); type=code; files=ofsl/registry/modules.json; tests=scripts/ci/ofsl-ci.mjs
- feature/v225-wave1b-media-audio: pending: [核心仓裁减/不适用，2026-12-25 决议移出]; type=code; files=ofsl/registry/modules.json; tests=scripts/ci/ofsl-ci.mjs
- feature/v225-wave1a-media-image: pending: [核心仓裁减/不适用，2026-12-25 决议移出]; type=code; files=ofsl/registry/modules.json; tests=scripts/ci/ofsl-ci.mjs
- feature/v225-wave0-rfc-and-oss: done: RFC-0063(含OFSL-Architecture.md:106与SPEC-Modules.md)/工具链边界核验与100%零新增三方库确认（无RFC-0062）; type=doc; files=docs/rfc/README.md,docs/rfc/RFC-0063-cache-and-observability-whitelist-intake.md,docs/architecture/OFSL-Architecture.md,docs/architecture/SPEC-Modules.md; tests=docs/rfc/README.md
- feature/plan-draft: done: Plan0017 v0.9.0 Wave 0治理收口：关联RFC-0063、清理旧媒体残留并校正OFSL-Architecture.md:106; type=doc; files=docs/_cross-module/plan/0017-ofsl-v2-25-media-and-release-closure-plan.md; tests=docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/plan0017-v100-v225-rg-tech-final-seal: pass: 2.25.0 RG-Tech三端41-profile --mode release正式固定槽封版通过(W0.1/W1A.1/W1B.1/W2.1/W2.2全部[x])：dist/{windows-x64,linux-x64,web}/2.25.0/共179包(Win 59 be27fa37... / Linux 59 cd64f489... / Web 61 a1c7d73e...，sourceCommit=d72717b33f6f771971b8c75b1897ee74480f8352)全量SHA-256读回验真；终态全量npm run ci 48/48 PASS(4861.2s)；SEC=36/36(媒体N/A)、FIX=17/17、零stdout门禁0违规(仅管控ofsn_debug.cpp:660)、SBOM SHA-256=02347ac0...(22库/21生产组件零新增)、全新RG-Tech独立只读终审VERDICT PASS；已知客观边界：baseline/release/历史缺失、无宿主机扩展平台(macOS/linux-aarch64/Android/iOS)交叉冒烟pending(6维静态声明100% PASS)、WSL缺免新装工具、未执行RG-Public与git push; covers=policy/plan0017-rfc-and-oss-zero-gpl,policy/plan0017-media-bombs-overflow-and-fuzz,policy/plan0017-cache-metrics-stacktrace-hardening,policy/plan0017-release-security-total-gate; reviewed=OFSL-RG-Tech-independent-audit; datetime=2026-12-27T13:35:04+08:00
- test/plan0017-v095-v225-preseal-dev-acceptance: pass: 仅代表v2.25预封版开发与安全门禁验收通过：全仓达81单元/954方法/41 activeProfiles，零新库交付@openfsn/ofsl-cache(71000)与独立@openfsn/ofsl-observability(72000,禁入ofstd/debug)，SEC=36/36(媒体N/A)、FIX=17/17、check:no-direct-stdout 0违规(仅管控ofsn_debug.cpp:660)，完成2-profile三端复验、Linux ASan+UBSan+LSan 0报告、增量Win clang-tidy、ci:fast 32/32 EXIT 0并获原独立只读审查官VERDICT PASS(19/19 CLOSED)；W2.2基于干净HEAD执行41-profile三端--mode release 2.25.0 RG-Tech固定槽封版与npm run ci待下一步完成; covers=policy/plan0017-rfc-and-oss-zero-gpl,policy/plan0017-media-bombs-overflow-and-fuzz,policy/plan0017-cache-metrics-stacktrace-hardening,policy/plan0017-release-security-total-gate; reviewed=OFSL-independent-audit; datetime=2026-12-26T22:55:00+08:00
### wave0AndSchemeARecords [Wave 0 与方案 A 规划验收记录]
- test/plan0017-v090-wave0-rfc-closure: pass: 仅代表2026-12-26 Wave 0治理文档与RFC-0063闭合通过：新建生效RFC-0063(accepted 1.0.0，100%零新增三方库维持22三方库/21生产SBOM组件、移出重型媒体不立RFC-0062)，同步修订OFSL-Architecture.md:106(1.27)、SPEC-Modules.md(V1.12，81单元/41 profiles)、docs/rfc/README.md(64份)与Plan0017(0.9.0，清理顶层旧媒体摘要/featureList残留/校正:106/勾W0.1)且aiaudit doc diagnose 0 diagnostics，代码与三端封版验收待Wave 1/Wave 2执行; covers=policy/plan0017-rfc-and-oss-zero-gpl,policy/plan0017-media-bombs-overflow-and-fuzz,policy/plan0017-cache-metrics-stacktrace-hardening,policy/plan0017-release-security-total-gate; reviewed=OFSL-maintainer; datetime=2026-12-26T19:45:00+08:00
- test/plan0017-v080-scheme-a-media-extracted: pass: 仅代表2026-12-25维护者批准方案A(100%零新增三方库)规划同步已通过：7个重型多媒体解码库与media_image/media_audio移出核心仓(不再立RFC-0062)，v2.25聚焦零新库ofsl-cache+ofsl-observability+RFC-0063+干净HEAD全量三端--mode release封版2.25.0 RG-Tech与SEC-01..36收口，代码实施待v2.25推进; covers=policy/plan0017-rfc-and-oss-zero-gpl,policy/plan0017-media-bombs-overflow-and-fuzz,policy/plan0017-cache-metrics-stacktrace-hardening,policy/plan0017-release-security-total-gate; reviewed=OFSL-maintainer; datetime=2026-12-25T07:00:00+08:00
- test/plan0017-v070-observability-and-release: pending: 收敛Metrics/Stacktrace/W3C Trace统一归独立@openfsn/ofsl-observability(RFC-0063入白名单)消二选一悬空，并同步artifact-manifest/commandGates/build-audit-report已前移v2.20解锁、v2.25仅做全量收口扩展与RG-Tech/Public验收，待推进; covers=policy/plan0017-cache-metrics-stacktrace-hardening,policy/plan0017-release-security-total-gate; reviewed=OFSL-engineer; datetime=2026-12-21T02:30:00+08:00

### earlyDraftRecords [早期规划验收记录]
- test/plan0017-v060-audit-convergence: pending: 全篇统一改称 RG-Tech/RG-Public、补齐 SEC-32 与 Plan0033 真实路径、新增 Wave 0 媒体库离线入仓锁 SHA-256 与 dav1d 纯 CMake 预研/RFC-0062 裁拆兜底、明确 media_audio_io 不介入音频焦点调度、在 observability/logger 补入 W3C Trace Context、明确 clang-tidy/覆盖率仅扫自有 cpp/{core,pal,runtime}/ 并承接 v2.20 增量且无宿主机移动冒烟标 pending(6 维声明 100% PASS)并补绑 feature/plan-draft，待推进; covers=policy/plan0017-rfc-and-oss-zero-gpl,policy/plan0017-media-bombs-overflow-and-fuzz,policy/plan0017-cache-metrics-stacktrace-hardening,policy/plan0017-release-security-total-gate; reviewed=OFSL-engineer; datetime=2026-12-21T01:25:00+08:00
- test/plan0017-v050-audit-convergence: pending: 锁定 AVIF 纯解码零 libaom/禁 Meson-NASM、miniaudio.h(MA_NO_DEVICE_IO)+libopus 与 media_audio_io P14 权限、Metrics/Stacktrace 禁入 ofstd/debug、解绑 Plan0033/42/45 并继承 0039/48/49 可复用子集、扩展 release 脚本与 sbom[] 填充、强制 Release 实跑 Win/WSL 自带 ASan+UBSan 及区分 RG-Tech/RG-Public，待推进; covers=policy/plan0017-rfc-and-oss-zero-gpl,policy/plan0017-media-bombs-overflow-and-fuzz,policy/plan0017-cache-metrics-stacktrace-hardening,policy/plan0017-release-security-total-gate; reviewed=OFSL-engineer; datetime=2026-12-20T23:59:00+08:00
- test/plan-draft: pending: 已采纳二进制单元模型（media_image 与 media_audio_codec 各自独立二进制单元、cache 按包一二进制单元、跨二进制单元只传值）并同步 media_image 限额与免新装测试工具门禁，待推进; covers=policy/plan0017-rfc-and-oss-zero-gpl,policy/plan0017-media-bombs-overflow-and-fuzz,policy/plan0017-cache-metrics-stacktrace-hardening,policy/plan0017-release-security-total-gate; reviewed=OFSL-engineer; datetime=2026-12-20T22:40:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

draft（1.0.0 全部 5 步 W0.1/W1A.1/W1B.1/W2.1/W2.2 均已 [x]，2.25.0 三端 179 包 RG-Tech 正式固定槽封版完成，全新独立只读终审 VERDICT: PASS）

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

`v2.25.0` `RG-Tech` 三端技术封版与全量 `npm run ci` 48/48 验收已全部达成；保持 `status: draft` 与 `type=code` 有效项 `partial`（媒体裁减项保持裁减/不适用），后续 `git push` 与 `RG-Public` 对外发布待维护者独立授权。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Wave 0–Wave 2 全部 5 步已 `[x]`：`2.25.0` `RG-Tech` 三端 179 包（`d72717b33`，81 单元/954 方法/41 `activeProfiles`，22 三方库/21 生产 SBOM 零新增）冻结槽完好未改。`2.25.1` 已完成本地合规提交（`d24640f3b1a6bc460b5d2a4e6964ebafe4d69d17`）、原独立只读终审 `VERDICT: PASS`（11/11 CLOSED）及三端 41-profile `--mode release` 正式固定槽封印（179 包全量 SHA-256 读回 0 误差）：Win `dist/windows-x64/2.25.1/` 59 包/2,562 组件文件（`v2251-win-final`，receipt `cd70d26a3ca13e5f7d801fe94bd45e98ff3abaaf89c074716f70a24949200b39`）；Linux `dist/linux-x64/2.25.1/` 59 包/2,472 清单文件（`v2251-linux-final`，WSL ext4 两轮完全比特可复现，receipt `f26d39fa3a36fd58ca68809ca2105a26a483728e2028833713bdce8b3ea85b6d`）；Web `dist/web/2.25.1/` 61 包/5,639 组件文件/84 `.wasm` 全过 `WebAssembly.validate`（含 OPFS 双产物与 `check:sdk-purity` PASS，`v2251-web-final`，receipt `967eb3fc06c985768fb93cc391b5ff7d4beadfa67caaa0118acd2bf8017e3822`）。仍未执行 `RG-Public`、`check:post-publish` 与 `git push deploy main`；已知客观边界（`baseline/release/` 历史缺失、无宿主机扩展平台 `pending`、WSL 缺免新装工具）保持不变（`versionHistory` 已满 1999/2000 码点未追加新行）。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.9.0|2026-12-26|W0 RFC63
- 0.8.0 | 2026-12-25 | 落实方案 A（2026-12-25 核心维护者决议，100% 零新增三方库）：将 7 个重型多媒体库与 `media_image`/`media_audio` 移出通用标准库核心仓（后续按需独立扩展包，不再立 `RFC-0062`），`v2.25` 聚焦零新库 `ofsl-cache` + `ofsl-observability` + `RFC-0063` 审批 + 基于干净 `HEAD` 的全量三端 `--mode release` 正式固定槽封版（`2.25.0` `RG-Tech`）与 `SEC-01..36`（除移出媒体裁减项外全绿）收口，同时消除 `scope` 超长告警。
- 0.7.0 | 2026-12-21 | 归属收敛与 Release 前移衔接：明确 Metrics/Stacktrace/W3C Trace 统一归属独立包 @openfsn/ofsl-observability（经 RFC-0063 入白名单），消除二选一悬空；同步 artifact-manifest.v1.schema.json/commandGates.mjs/build-audit-report.mjs 已前移 v2.20 解除封版阻塞，v2.25 仅做媒体/缓存/观测全量收口扩展与最终 RG-Tech/RG-Public 验收。
- 0.6.0 | 2026-12-21 | 精修收敛：全篇统一采用 RG-Tech/RG-Public 术语；补齐 SEC-32 与 Plan0033 真实路径；新增媒体库 Wave 0 离线源码入仓锁 SHA-256、dav1d 纯 CMake 预研与经 RFC-0062 裁定剥离可选包兜底、media_audio_io 不介入音频焦点调度、observability/logger 补入 W3C Trace Context、clang-tidy/覆盖率仅扫自有 cpp/{core,pal,runtime}/ 增量执行且缺工具记边界、无宿主机 Android/iOS 交叉冒烟标 pending(6 维声明 100% PASS)；structuredRules 补绑 feature/plan-draft。
- 0.5.0 | 2026-12-20 | 审计收敛：AVIF 固定仅解码零 libaom（纯 C 禁 Meson/NASM）、libjpeg-turbo 关 SIMD、去重 sharpyuv、libpng 绑私有 ofsl_zlib；audio_codec 走 miniaudio.h(MA_NO_DEVICE_IO)+libopus，audio_io 补 P14；Metrics/Stacktrace 禁入 ofstd/debug；解绑 Plan0033/42/45 仅继承 0039/48/49 子集；前置扩展 release 脚本并确认 build-manifest sbom[]；补充 check:final-release-binding/clang-tidy/覆盖率/实跑自带 ASan+UBSan 与 RG-Tech/RG-Public 双阶段及验收矩阵。
- 0.4.0 | 2026-12-20 | 采纳二进制单元模型：明确 `media_image`、`media_audio_codec` 各自独立二进制单元，`cache` 按包一个二进制单元，跨二进制单元只传值。
- 0.3.0 | 2026-12-20 | 审计修正：细化 media_image 限额（单边<=16384 px/单帧默认 32M 硬顶 64M px/64 位缓冲<=allocSingleMaxBytes 256 MiB/动图 256M px），并将 TSan/LibFuzzer/CVE 扫描替换为并发压测/随仓 corpus 语料/自带 ASan/自有 SBOM+人工 CVE 清单。
- 0.2.0 | 2026-12-20 | 挂载 Spec0003 安全基线（SEC-14/15/17/18/19/28/35）：补齐 AVIF libavif+dav1d 选型、图像/音频防炸弹与 64 位溢出/LibFuzzer、Cache 隔离 TSan、Metrics/Stacktrace 脱敏及 SBOM+CVE+全量 Spec0003 Release 总闸门。
- 0.1.0 | 2026-12-20 | 初版：建立 OFSL v2.25.0（音视频基础原语、本地有界缓存与观测及全平台正式 Release 总收口）Wave 0 至 Wave 2 方案。
- 0.1 | 2026-12-20 | 创建最小 PlanV1 骨架。
