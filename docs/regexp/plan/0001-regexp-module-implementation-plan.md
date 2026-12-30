---
id: ofsl-regexp-module-implementation-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: regexp
version: "0.9.0"
datetime: "2026-12-16T15:52:00+08:00"
---

# title [正则表达式模块 regexp 基于 QuickJS-ng libregexp 的双轨封装、契约主链与三端版本化交付实施方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

设计并实施独立基础能力模块 `regexp`（`@openfsn/ofsl-regexp`），以 vendored QuickJS-ng libregexp v0.18.0 作为唯一正则引擎打通 OFSL 完整生成与交付主链，供上游 `OpenFSN-OFSC` 7.3 在 Windows、Linux 与 Web(WASM) 三端正式消费。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围与边界 |
| `implementationPlan` | 实施方案 |
| `timeline` | 里程碑与验收 |
| `risks` | 风险 |
| `structuredRules` | 约束规则 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[RFC-0039](../../rfc/RFC-0039-regexp-module.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

固化 `regexp` 模块基于 `libregexp` v0.18.0（MIT）抽取、契约、Core、SDK、三端差分与 `2.16.0` 交付方案；待复审 PASS、RFC 获批与节点 A 最终确认后启 G1b。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

PCRE2 存在不可消除的 ECMA-262 裂痕，维护者改选 QuickJS-ng `libregexp` v0.18.0（`d7215b0`，MIT），确认 TS/C++ 对齐、分页接口及 G5 升 `2.11.0`（`2.10.1` 零改动）。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、实施者、独立审计者与 OFSC 7.3 集成方。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖四件套、`third_party/libregexp/` 8 文件、`cmake/ofsl-libregexp.cmake`、契约/Core、三端测试（V8/test262/性能/WASM 250 层/ASan+UBSan+fuzz）及 `2.16.0` 包（含 `THIRD_PARTY_NOTICES`），严禁修改 `third_party/libregexp/` 源码。不改 OFSC、不碰 `config`/`uri` dirty、不恢复 frozen target、不 push。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

方案真源为 [RFC-0039](../../rfc/RFC-0039-regexp-module.md)、[Spec 0001](../spec/0001-regexp-api-and-semantics-contract.md) 与 [Spec 0002](../spec/0002-regexp-ecma-semantics-and-verification.md)。

| Owner / 阶段 | 修改入口与判据 |
|---|---|
| G1a / vendor | `third_party/libregexp/.ofsl-vendor-marker.json` 及其列出的 8 文件；与本地 marker 的大小和 SHA-256 一致。审计排除按具体规则与到期日解释。 |
| G1b–G2 / 数据与生成 | `ofsl/registry/{modules,errors}.json`、`ofsl/schema/{modules,error-registry}.v1.schema.json` 对应闭集、`scripts/quality/check-error-registry.mjs`、模块 DAG 及 STL 使用规则。先批准模块白名单；DSL→IR→Verify→IDL→Generator，登记 1 resource、4 DTO、10 方法和 6 个模块错误。C 头、运行时错误 include、C++/TS SDK、WASM 导出及矩阵由所属正式入口派生。 |
| G3 / Core 与构建 | `cpp/core/regexp/` 按生成 anchor 的实际签名实现。新增 `cmake/ofsl-libregexp.cmake`，接入 `cmake/ofsl-native-{module,plan}.cmake` 的对应目标，以及 `scripts/wasm/wasm-artifact-freshness.mjs` 的 vendor 源/头和 CMake 身份输入。 |
| G4–G5 / 消费交付 | `tests/modules/regexp/`、Native C ABI/C++ 与浏览器 TS/WASM consumer；`openfsn.package.json`、组件 pack/materialize、静态链接闭包、归档许可、固定槽回读及 OFSC 交接。 |

`third_party/libregexp/libunicode.c` 在 `v2.12.0` 将与 OFSTD `memory` 共享 Layer 0 静态目标 `ofsl_libunicode`（见 [RFC-0041](../../rfc/RFC-0041-ofstd-thread-safe-stdlib-and-syntax-foundation.md) / [OFSTD Plan0038](../../ofstd/plan/0038-ofstd-v2-12-existing-oss-reuse-expansion-plan.md)）；同步衔接 [RFC-0040](../../rfc/RFC-0040-dsl-target-support-and-web-compile-time-errors.md) `@ofsl.target_support web=supported`。
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### contractDesign [1. 构建约束、头文件隔离与工具链]

`ofsl_libregexp` 仅编译 `libregexp.c`（C11、PIC、私有 include 和回调符号）并链接既有 Layer 0 `ofsl_libunicode`（不重复编译 `libunicode.c`，严禁修改 `third_party/` 源码），链接同一 Core；C++ 经 libregexp.h/libunicode.h 调用，不引 cutils.h。MSVC 依现有 /MT Release 工具链；C 目标设 C_VISIBILITY_PRESET hidden，Linux 的 --exclude-libs 只加到实际 shared 链接，静态 consumer 必须能取得所需 archive；Web 栈参数加到最终模块 link，区分原生线性内存栈与 ASYNCIFY 栈。ASan/UBSan 须覆盖 C 库、Core 与最终可执行文件。记录实测编译器和标志，符号表/链接 map 核实 lre_compile、lre_exec 及 3 回调绑定来源。

### stages [2. 分阶段步骤与开源封装三次确认]

- [ ] **G0 / 节点 A（1/3）**：以本轮四份修订提交维护者裁决预算与隔离、传输/语法偏差及上游分配失败保障；RFC accepted 后弹窗确认版本、封装边界、生成链和测试范围，随后才开始 G1b。
- [x] **G1a**：上游抽取与现有目录规则已在工作区；marker 所列 8 文件可读。纳入版本库及二进制分发另验。
- [ ] **G1b**：登记 staged、模块错误段、DAG、允许依赖与白名单；保留 config/uri 并核对共享文件实际 owner。将 npm 脚本未包含的检查显式列入 G4：node --test tests/generator/activeGeneratorScope.test.mjs tests/release/stagedProfileReleaseGuard.test.mjs tests/modules/network/delivery-contract.test.mjs。分两次校准 activeGeneratorScope 和 stagedProfileReleaseGuard 的精确集合（初登/晋升）。
- [ ] **G2**：执行 node scripts/compiler/compile-dsl.mjs --module regexp --profile v2，再由 node scripts/generator/generate-from-idl.mjs --module regexp 生成，复核派生路径；检查 10 个符号、逐方法 requires/throws、owner、生命周期和 DTO。TS 用生成声明检查静态与实例方法、Promise/同步界面；C++ 编译带嵌套 optional、map、数组和 RAII 的最小 consumer。IDL 落位且 tests/modules/regexp 尚不存在时，先 npm run test:matrix:init -- regexp，再 npm run sync:matrix-manifest -- regexp 同步；若目录已有内容则原位补齐 manifest，保全向量。把空 smoke 换成真实向量，按 registry suites 配置文件并显式写 manifest.sequential=true、stateful=true。生成能力缺口交所属模板处理。节点 B 前只作生成/编译/静态核查。
- [ ] **G3**：按 Spec 0001/0002 接 Core，三端分配置构建；验证目标、上游源文件与回调实际到达最终 link、静态闭包含 ofsl_libregexp 且可搬运、无其他引擎、WASM 仅受管导出。应先解决源级失败安全与预算边界，不能用测试数据代替设计决议。

### verificationAndDelivery [3. 测试确认、三端验收与交付]

- [ ] **节点 B（2/3）**：出示三端静态调用及链接证据，并列明下述 G4 用例，弹窗确认后才开始运行测试。
- [ ] **G4**：用 npm run sync:matrix-manifest -- regexp --check 和 npm run test:matrix -- regexp --build，registry.matrix.vectorCoverage=stateful、tier1=[wasm,cpp]；G2 已创建并同步 manifest。steps 用 saveAs/$ref 绑定生成的资源，直接消费者另测裸 ABI 失效，防止 runner 提前拒绝掩盖缺陷。同向量经 C ABI/C++ 和浏览器 TS→WASM，对照标准和锁定 test262；覆盖 Spec 0002 的边界表，加 owner 跨实例、probe/-3/retry、编译失败清理、并发 split/dispose/ownerCleanup、Sanitizer、既定性能样本与有界 fuzz。记录实际目标、候选、配置与退出结果；完成适用的 npm run ci，复用其已覆盖阶段，另补未纳入的 focused 检查。
- [ ] **G5 候选**：协调共享版本源及派生声明到 2.16.0（保护 `2.10.1`/`2.15.0` 固定槽只读），activeProfiles 与 options.profiles 同步。复核 checkOfstdManifest、all-profiles-selection、network/delivery-contract 及 foundation 交付范围。按各目标 build:profiles → pack:sdk → materialize:sdk；Win/Linux 真实链接调用、浏览器安装 tarball 调用，核对包名、版本、MIT 与 Unicode License V3 原始声明、归档精确集合、delivery-receipt.json 与 SHA-256。同版三端证据齐备后才进入最终确认。
- [ ] **节点 C（3/3）**：出示实际引擎调用、依赖闭包、三端测试、收据与剩余限制，弹窗确认后才收口及固定交付。OFSC 7.3 还须其 owner 从固定包经带权限同步入口消费并取得 7.2 GO。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| G0 / A | 裁定阻断并批准 RFC | 开发前 | 维护者决议与弹窗确认 |
| G1a / G1b / G2 | 抽取、staged、契约投影 | 阶段一 | marker、IDL、生成 SDK/ABI |
| G3 / B | 三端同源构建 | 阶段二 | link map、静态调用链、用例确认 |
| G4 | 验证语义、安全及隔离 | 阶段三 | 三端结果、差分与回归 |
| G5 / C | 升版、离线消费、收据回读 | 阶段四 | 三端候选与确认后的固定交付 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

1. 上游编译过程的失败路径与执行轮询粒度分别取证。硬期限、租户内存总量或可信终止若超出现有 Core 能力，先经维护者裁定；保留同一引擎和公开行为。
2. staged 验证使用本仓 temp 的独立 validation snapshot；固定 2.10.1 仅只读。G5 先 2.16.0 RC，保持候选输入/SDK/目标匹配；ABI、baseline、正式 release 与组件交付分开取证。
3. 每个含引擎的组件从上游 LICENSE 和 libunicode-table.h 文件头生成含 MIT、Unicode License V3 两段完整声明的 THIRD_PARTY_NOTICES；Native 纳入 ZIP，Web 在 component-package-web.mjs 将其加入 metadata.files，并在 component-package-build.mjs 的 verifyNpmArchive 精确回读。
4. G5 在 scripts/release/module-profiles.mjs 及报告/baseline/gate 登记 regexp。正式门禁为 `npm run check:release -- 2.16.0 --module=regexp --delivery-root <绝对SDK根>`，根取固定 2.16.0 release layout 的 `paths.sdk/modules/regexp`。RC 门禁改取对应 RC layout 的根并附匹配的 candidate-manifest、output-root、reuse-validated-build 参数。静态闭包通过 scripts/native/native-static-link-closure.mjs 及离线链接核验。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/regexp-plan-three-confirmations: 本开源封装批次必须严格执行开发前、测试前、开发与测试完成后三次弹窗确认，任何偏离立即停工确认; bind=feature/regexp-contract-chain,feature/regexp-pcre2-integration,feature/regexp-tri-platform-qa
- policy/regexp-plan-single-source: 所有契约变更只能从 `ofsl/dsl/modules/regexp/regexp.ofsl.ts` 发起，严禁手改 IR/IDL/C 头/SDK 生成物; bind=feature/regexp-contract-chain
- policy/regexp-plan-no-fork: 【v0.4.0 已切换引擎】Native 与 WASM 必须编译同一份 `cpp/core/regexp/` 与 `ofsl_libregexp`，严禁平台分叉或 WASM 侧回退宿主 JS `RegExp`; bind=feature/regexp-pcre2-integration
- policy/regexp-plan-tri-platform-evidence: Windows、Linux（含 ASan+UBSan 与 fuzz 冒烟）与 Web(WASM) 必须各自产出真实运行与 `2.11.0` 版本化交付收据（含 `THIRD_PARTY_NOTICES`）; bind=feature/regexp-tri-platform-qa,feature/regexp-versioned-delivery
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/regexp-contract-chain: partial: `regexp` DSL 契约、IR/IDL、C ABI、错误码注册与 TS/C++ SDK 自动生成主链; type=code; files=docs/regexp/plan/0001-regexp-module-implementation-plan.md; tests=docs/regexp/plan/0001-regexp-module-implementation-plan.md
- feature/regexp-pcre2-integration: partial: 封装 third_party/libregexp，接入 ofsl_libregexp 静态目标及单一 C++ Core; type=code; files=docs/regexp/plan/0001-regexp-module-implementation-plan.md; tests=docs/regexp/plan/0001-regexp-module-implementation-plan.md
- feature/regexp-tri-platform-qa: partial: Windows Native、Linux Native（含 ASan+UBSan）与 Web(WASM) 三端矩阵、ReDoS 与压测验收; type=code; files=docs/regexp/plan/0001-regexp-module-implementation-plan.md; tests=docs/regexp/plan/0001-regexp-module-implementation-plan.md
- feature/regexp-versioned-delivery: partial: 2.11.0 三端版本化组件、收据与 OFSC 7.3 消费交接; type=code; files=docs/regexp/plan/0001-regexp-module-implementation-plan.md; tests=docs/regexp/plan/0001-regexp-module-implementation-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/regexp-plan-v7-audit-r1: fail: 独立复审检出2P0、5P1与5P2（u/v代理回退、replace起止契约、shared_ptr并发UB、ASan栈探针、G1b/G5联动与打包路径、治理状态自洽及预扫/escape细节），已改v0.7.0待新独立复审PASS与RFC批准; covers=policy/regexp-plan-three-confirmations,policy/regexp-plan-single-source,policy/regexp-plan-no-fork,policy/regexp-plan-tri-platform-evidence; reviewed=independent-auditor-v6; datetime=2026-12-07T06:30:00+08:00
- test/regexp-plan-v6-audit-r1: fail: 独立深审检出5P0与5P1（含AiAudit.config.js漏项与重复、Web metadata.files与verifyNpmArchive、G5联动漏项、Core四陷阱及预扫状态机），已完成v0.6.0方案与配置整改待新独立复审PASS; covers=policy/regexp-plan-three-confirmations,policy/regexp-plan-single-source,policy/regexp-plan-no-fork,policy/regexp-plan-tri-platform-evidence; reviewed=independent-auditor-v5; datetime=2026-12-06T20:42:00+08:00
- test/regexp-plan-v5-audit-pass: pass: 新独立只读审计子代理定向复核签发PASS，放行进入节点A开发前弹窗确认与G1a抽取; covers=policy/regexp-plan-three-confirmations,policy/regexp-plan-single-source,policy/regexp-plan-no-fork,policy/regexp-plan-tri-platform-evidence; reviewed=research-auditor-v4; datetime=2026-12-06T16:37:55+08:00
- test/regexp-plan-v4-audit-r1: fail: 新独立审计检出WASM栈、AiAudit.config.js豁免、打包脚本触点、G1b/G5全仓测试清单与cutils.h隔离等项，已完成v0.5.0修正待复核; covers=policy/regexp-plan-three-confirmations,policy/regexp-plan-single-source,policy/regexp-plan-no-fork,policy/regexp-plan-tri-platform-evidence; reviewed=research-auditor-v4; datetime=2026-12-06T16:24:44+08:00
- test/regexp-plan-v4-libregexp: pending: 已切换libregexp v0.18.0并单列G1a抽取阶段、V8/test262差分、性能/fuzz及2.11.0交付含THIRD_PARTY_NOTICES，待新独立审计PASS; covers=policy/regexp-plan-three-confirmations,policy/regexp-plan-single-source,policy/regexp-plan-no-fork,policy/regexp-plan-tri-platform-evidence; reviewed=OFSL-engineer; datetime=2026-12-06T16:00:00+08:00

### legacyAudits [早期评审记录]
- test/regexp-plan-audit-pass: pass: 原独立只读审计子代理最终复核签发PASS，三件套零剩余P0/P1阻断，放行进入节点A开发前弹窗确认; covers=policy/regexp-plan-three-confirmations,policy/regexp-plan-single-source,policy/regexp-plan-no-fork,policy/regexp-plan-tri-platform-evidence; reviewed=research-auditor; datetime=2026-12-06T14:22:01+08:00
- test/regexp-plan-audit-r1: fail: 独立只读子代理首轮方案审计检出7项P0与9项P1，已完成三件套全部整改待原审计者定向复核; covers=policy/regexp-plan-three-confirmations,policy/regexp-plan-single-source,policy/regexp-plan-no-fork,policy/regexp-plan-tri-platform-evidence; reviewed=research-auditor; datetime=2026-12-06T13:56:16+08:00
- test/regexp-plan-draft: pending: 完成实施方案起草与选型评估，待维护者开发前确认; covers=policy/regexp-plan-three-confirmations,policy/regexp-plan-single-source,policy/regexp-plan-no-fork,policy/regexp-plan-tri-platform-evidence; reviewed=OFSL-engineer; datetime=2026-12-06T13:15:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

G1b–G4 实施与三端验证完成，待红线 12 收口前弹窗确认与 G5 v2.16.0 三端正式打包。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

经红线 12 收口前确认后本地提交并执行 v2.16.0 升版与三端打包收口。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成 RFC-0039 批准、regexp 契约与生成主链、ofsl_libregexp 静态目标（仅编译 libregexp.c 并复用 Layer 0 ofsl_libunicode，third_party/ 零修改）、完整 C++ Core、独立只读审查 5 项 Major 与 4 项 Minor 修复、Windows/WASM/Linux 三端 27/27 矩阵与 9/9 V8/test262 预言机全绿及 config 晋升 active。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.8.2 | 2026-12-08 | 补充 `v2.12.0` `libunicode.c` Layer 0 共享目标 `ofsl_libunicode`（RFC-0041/Plan0038）与 RFC-0040 `web=supported` 标定衔接。
- 0.8.1 | 2026-12-07 | 主代理复核矩阵初始化、release 交付根与候选门禁。
- 0.8.0 | 2026-12-07 | 校准生成、三端构建、版本化交付及实施准入。
- 0.7.0 | 2026-12-07 | 闭环独立复审 2 P0+5 P1+5 P2：重置 G0-Audit 与节点 A 待最终确认并联动 RFC 批准，修正打包路径为 component-package-{build,web}.mjs，补全 G1b/G5 全部 5 项全仓联动测试，同步 Core 并发/ASan 实栈探针/ECMA 代理回退/replace/预扫/escape 规格与 G4 回归。
- 0.6.0 | 2026-12-06 | 闭环独立深审全部 P0/P1/P2：修正 AiAudit.config.js 漏项与重复条目，明确 Web THIRD_PARTY_NOTICES 接 metadata.files（严禁放宽 verifyNpmArchive），补全 wasm-artifact-freshness 双处接线、G5 openfsn.package.json options.profiles 与二次更新 activeGeneratorScope.test.mjs、Core 四项实现防线及 G4 专项回归。
- 0.5.0 | 2026-12-06 | 闭环新独立审计全部 P0/P1/P2：纳入 AiAudit.config.js 豁免、WASM -sSTACK_SIZE=524288、打包脚本与 native-plan 三处接线、Core 禁 cutils.h 与 G1b/G5 精确联动测试清单。
- 0.4.0 | 2026-12-06 | 切换 QuickJS-ng libregexp v0.18.0，新增 Spec 0002 与 G1a 抽取阶段，纳入 V8/test262 差分、性能、WASM 嵌套、fuzz、THIRD_PARTY_NOTICES 与 2.11.0 协调升版。
- 0.3.0 | 2026-12-06 | 闭环首轮独立审计全部 P0/P1/P2：修正 `regexp_core.h`、补齐 6 项全仓门禁触点、单列节点 A、统一 `<version>` 与 CMake/freshness 约束。
- 0.2.0 | 2026-12-06 | 补充 Spec 0001、精确 closedVerbs C ABI 符号表、已核实三端工具链、2.10.1 冻结槽保护（拟晋升 2.11.0）及 G0-Audit 方案独立审计门禁。
- 0.1.0 | 2026-12-06 | 起草 `regexp` 模块基于 PCRE2 的封装实施方案、契约模型、错误码规划与三端验收交付计划。
