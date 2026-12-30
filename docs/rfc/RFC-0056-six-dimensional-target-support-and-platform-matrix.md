---
id: ofsl-rfc-0056-six-dimensional-target-support-and-platform-matrix
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: _cross-module
version: "1.0.0"
datetime: "2026-12-21T12:30:00+08:00"
rfc: "0056"
title: six-dimensional-target-support-and-platform-matrix
created: "2026-12-21"
owners: OpenFSN
approvers: "OFSL-maintainer"
triggers: runtime_pal_public_surface
related_prs: none
supersedes: none
superseded_by: none
---

# title [RFC-0056 6 维统一平台合同（@ofsl.target_support）、C++ 编译期诊断与跨端验收分层决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

承接并升级 RFC-0040：将 @ofsl.target_support 扩展为 6 平台维度 × 4 级语义状态，确立 C++ 默认 [[deprecated]]/抑制/严格开关与 -5 运行时兜底，固定强 SSOT 门禁与 Win/Linux-x64/Web 必过主体口径。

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

贯彻“C++ 原生为主、Web 为扩展目标，一套代码多平台无修改运行”原则：将 `RFC-0040` 的 Web 单维声明升级为覆盖 `windows`/`linux`/`macos`/`web`/`android`/`ios` 的 6 维统一平台合同，统一 TS 与 C++ 的编译期/运行期诊断行为及跨端 CI 验收分层边界。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`RFC-0040` 已落地 Web 端 `@ofsl.target_support` 负向 `tsc` 报错，但桌面/移动原生端（`windows`/`linux`/`macos`/`android`/`ios`）缺少统一的能力分级声明与 C++ 编译期诊断，且多平台扩展缺少与 `package-api.v1.schema.json`、`ofsl-output-layout.mjs`、`check-target-support-matrix.mjs` 及跨端 Sanitizer 矩阵的统一合同。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL Compiler/Generator/SDK/CI 维护者、模块负责人、跨平台交付人员与独立审计员。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 6 维 `@ofsl.target_support` DSL/IR/IDL/Catalog 合同、TS 与 C++ 编译期诊断、全端 `-5` 运行时兜底、`check-target-support-matrix.mjs` 机检门禁、`ofsl-output-layout.mjs` 平台映射及跨端验收分层；不按平台拆分独立包，不迁移既有网络/子进程/文件/数据库包。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

在 `v2.20` 落地 6 维统一平台合同、C++ 编译期诊断宏与强 SSOT 门禁，明确跨端验收分层。

1. **6 维统一平台合同**：不按平台拆包、不迁移既有网络/子进程/文件/数据库包。`@ofsl.target_support` 升级为 **6 平台维度**（`windows`、`linux`、`macos`、`web`、`android`、`ios`）× **4 级语义状态**（`supported`、`degraded`、`gateway`、`unsupported`；非 `supported` 必须附带 `reason`）。
2. **编译期与运行时强制行为**：
   - **TS / Web**：延续 `RFC-0040` 双声明树与 `OfslWebUnsupported<Msg>` `this` 约束，在 `tsc` 编译期阻断（`TS2684`）。
   - **C++ SDK**：基于内置平台宏（`_WIN32`/`__EMSCRIPTEN__`/`__ANDROID__`/`__APPLE__`+`TARGET_OS_IPHONE`/`__linux__` 或 `OFSL_TARGET_PLATFORM`）**默认仅对 `unsupported` API 标 `[[deprecated("unsupported on <target>: <reason>")]]`**（`degraded`/`gateway` 不加），提供 `OFSL_SUPPRESS_TARGET_WARNINGS` 防 `-Werror` 误杀、提供 `OFSL_STRICT_TARGET_CHECK` 升编译错误。
   - **全端运行时兜底**：所有平台对不支持调用统一保留 `OFSN_ERR_UNSUPPORTED`（`-5`）兜底。
3. **强 SSOT 派生与机检门禁**：DSL 为唯一真源 → IR/IDL v2.1 → `package-api.v1.schema.json` → `scripts/quality/check-target-support-matrix.mjs`（注册 `package.json` 并接入 `scripts/ci/ofsl-ci-stages.mjs` `FAST_STAGES`）100% PASS。
4. **目标布局与跨端验收分层**：扩展 `scripts/lib/ofsl-output-layout.mjs` 输出目标映射口径（含 `macos`/`android`/`ios`/`linux-arm64`）；明确 **Windows / Linux-x64（本机唯一 `Ubuntu-24.04` WSL）/ Web** 为 Release 必过主体（含自有 ASan+UBSan：Win 统一 `clang-cl` + `clang_rt.asan_dynamic-x86_64.lib`，WSL 用 `gcc 13.3` ASan+UBSan）；无 macOS/Xcode 或未配置 Android NDK 宿主机时，`macos`/`linux-arm64`/移动交叉冒烟显式标 `pending` 不阻塞封版，但 **6 维静态声明检查必须 100% PASS**。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 6 维单一包模型 + C++ 默认对 unsupported 标 [[deprecated]]（带抑制/严格开关） | 是 | 一套代码跨端无修改编译，误用立即可见且不误杀 -Werror 与 degraded/gateway | 需扩展 Schema/Compiler/C++ 模板与矩阵门禁 | 兼顾多平台表达力、C++ 编译兼容性与强 SSOT |
| 为 Windows/Linux/macOS/移动各自拆出平台专属包 | 否 | 平台包内无需条件标注 | 破坏“一套代码跨平台”目标，包数量爆炸 | 违背 OFSL 统一跨平台标准库定位 |
| 在 C++ 中对 degraded/gateway 也标 [[deprecated]] 或直接 #error | 否 | 警告更激进 | 误伤合法降级/代理调用或阻断正常 -Werror 编译 | 必须严格仅对 unsupported 默认标 [[deprecated]] 并留抑制与严格开关 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

实现 6 平台能力声明与文档/Catalog/C++/TS SDK 同源派生，开发者在原生与 Web 编译期即可捕获 `unsupported` 误用，同时在无对应宿主机条件下清晰区分 `pending` 交叉冒烟与必过主体。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

扩维涉及 IR/IDL v2.1 Schema、53 单元标注补齐及 `sdk.hpp.ejs` 平台宏投影；若 `[[deprecated]]` 错加在 `degraded`/`gateway` 或缺少 `OFSL_SUPPRESS_TARGET_WARNINGS` 将破坏上游 `-Werror` 构建。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

由 `check-target-support-matrix.mjs` 在 `FAST_STAGES` 强制核对 53 单元 6 维完整性，并在测试中分别覆盖 `[[deprecated]]`、`OFSL_SUPPRESS_TARGET_WARNINGS` 与 `OFSL_STRICT_TARGET_CHECK` 正负例；`clang-cl` 统一 Windows ASan ABI 消除 MSVC 冲突。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc0056-six-dim-single-package: "@ofsl.target_support 覆盖 windows/linux/macos/web/android/ios 六维与 supported/degraded/gateway/unsupported 四态，禁止按平台拆包或迁移既有模块包"; bind=feature/rfc0056-six-dim-schema-matrix
- policy/rfc0056-cpp-compile-diagnostics: C++ SDK 基于平台宏或 OFSL_TARGET_PLATFORM 默认仅对 unsupported 标 [[deprecated]]（degraded/gateway 不加），提供 OFSL_SUPPRESS_TARGET_WARNINGS 与 OFSL_STRICT_TARGET_CHECK，运行时统一留 -5; bind=feature/rfc0056-cpp-target-macros
- policy/rfc0056-ssot-and-fast-gate: 6 维声明严格由 DSL->IR/IDL v2.1->package-api 单向派生，check-target-support-matrix.mjs 接入 FAST_STAGES 且静态声明检查须 100% PASS; bind=feature/rfc0056-six-dim-schema-matrix
- policy/rfc0056-release-platform-tiering: Windows/Linux-x64(Ubuntu-24.04 WSL)/Web 为 Release 必过主体（含 Win clang-cl ASan 与 WSL gcc 13.3 ASan+UBSan），缺 macOS/Xcode/NDK 宿主机时对应交叉冒烟显式标 pending 不阻塞封版; bind=feature/rfc0056-layout-and-ci-tiering

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted（核心维护者已于 2026-12-21 正式批准生效，放行 Wave 1A/2E/3 实施）。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按 `RFC-0056` 在 Wave 1A/2E/3 落地 6 维 Schema、C++ 诊断宏、`check-target-support-matrix.mjs` 门禁及跨端验收分层。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

核心维护者已批准 `RFC-0056` 生效（`status: accepted`）；代码实现与跨端 ASan/UBSan/Web 验收待对应批次执行闭环。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0.0 | 2026-12-21 | 核心维护者正式批准 `RFC-0056` 生效（`status: accepted`），放行 6 维统一平台合同实施。
- 0.1.0 | 2026-12-21 | 初版提案（`status: proposed`），待核心维护者审签后放行 `v2.20` 对应实施。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc0056-six-dim-schema-matrix: pending: 6 维 Schema（ir/idl v2.1、package-api）、verify-target-support 与 check-target-support-matrix.mjs 接入 FAST_STAGES; type=code; files=ofsl/schema/idl.v2.1.schema.json,packages/package-config/schema/package-api.v1.schema.json,scripts/quality/check-target-support-matrix.mjs,scripts/ci/ofsl-ci-stages.mjs; tests=tests/compiler/
- feature/rfc0056-cpp-target-macros: pending: generator/templates/cpp_sdk/sdk.hpp.ejs 6 维平台宏诊断（[[deprecated]]/OFSL_SUPPRESS_TARGET_WARNINGS/OFSL_STRICT_TARGET_CHECK）与 -5 运行时兜底; type=code; files=generator/templates/cpp_sdk/sdk.hpp.ejs; tests=tests/generator/
- feature/rfc0056-layout-and-ci-tiering: pending: scripts/lib/ofsl-output-layout.mjs 目标映射扩展、Win clang-cl ASan 统一与跨端必过/pending 分层门禁; type=code; files=scripts/lib/ofsl-output-layout.mjs,scripts/release/sanitizer-cpp.mjs; tests=tests/release/

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0056-accepted: pass: 核心维护者正式批准 RFC-0056 生效，放行 6 维 @ofsl.target_support 合同、C++ 编译期诊断宏与 Win/Linux-x64/Web 必过分层门禁; covers=policy/rfc0056-six-dim-single-package,policy/rfc0056-cpp-compile-diagnostics,policy/rfc0056-ssot-and-fast-gate,policy/rfc0056-release-platform-tiering; reviewed=OFSL-maintainer; datetime=2026-12-21T12:30:00+08:00
- test/rfc0056-approval-and-matrix: pending: 待核心维护者批准本提案后，验证 53 单元 6 维静态门禁、C++ [[deprecated]]/抑制/严格开关负测、-5 运行时兜底及 Win/WSL/Web 自带 ASan+UBSan 全绿; covers=policy/rfc0056-six-dim-single-package,policy/rfc0056-cpp-compile-diagnostics,policy/rfc0056-ssot-and-fast-gate,policy/rfc0056-release-platform-tiering; reviewed=待核心维护者审阅; datetime=2026-12-21T04:00:00+08:00

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

无新增外部依赖参考；C++ 诊断基于标准 `[[deprecated]]` 属性与目标编译器预定义宏。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

- [RFC-0040 Web 端编译期报错](RFC-0040-dsl-target-support-and-web-compile-time-errors.md)
- [Plan0011 总路线](../_cross-module/plan/0011-ofsl-v2-20-to-v2-25-master-roadmap-plan.md)
- [Plan0012 v2.20 开发方案](../_cross-module/plan/0012-ofsl-v2-20-module-split-and-platform-matrix-plan.md)

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### targetMatrixContract [6 维平台状态与 C++ 诊断行为矩阵]

| 维度 / 语义状态 | TS / Web 行为 | C++ SDK 编译期行为 | 全端运行时行为 |
|---|---|---|---|
| `supported` | 正常生成声明与实现 | 正常声明，无告警 | 正常执行 |
| `degraded` | 保留声明与原因注解 | 正常声明（**不加** `[[deprecated]]`） | 按退化/沙箱实现执行 |
| `gateway` | 保留声明与网关注解 | 正常声明（**仅当当前目标不支持直连且标为 unsupported 时另行标注**；`gateway` 本身不加 `[[deprecated]]`） | 经授权 Gateway 代理执行 |
| `unsupported` | `OfslWebUnsupported<Msg>` 触发 `TS2684` | 默认标 `[[deprecated("unsupported on <target>: <reason>")]]`；`OFSL_SUPPRESS_TARGET_WARNINGS` 抑制；`OFSL_STRICT_TARGET_CHECK` 升为编译错误 | 统一返回 `OFSN_ERR_UNSUPPORTED` (`-5`) |

### platformAcceptanceTiering [Release 验收分层边界]

- **必过主体**：`windows`（`clang-cl` + `clang_rt.asan_dynamic-x86_64.lib` ASan+UBSan）、`linux-x64`（本机唯一 `Ubuntu-24.04` WSL + `gcc 13.3` ASan+UBSan）、`web`（WASM + TS 双槽）。
- **扩展交叉目标**：`macos`、`linux-arm64`（`linux-aarch64`）、`android`、`ios` 在无 macOS/Xcode 或未配置 Android NDK 宿主机时显式标 `pending` 不阻塞封版；但 6 维静态声明与 `check-target-support-matrix.mjs` 必须 100% PASS。
