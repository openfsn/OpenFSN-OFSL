---
id: ofsl-rfc-0039-regexp-module
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: regexp
version: "0.9.0"
datetime: "2026-12-16T15:05:00+08:00"
rfc: "0039"
title: regexp-module
created: "2026-12-06"
owners: OpenFSN
approvers: OFSL-maintainer
triggers: new_module
related_prs: none
supersedes: none
superseded_by: none
---

# title [独立正则表达式模块 regexp 准入与 QuickJS-ng libregexp 开源封装选型决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

提出独立模块 `regexp`，以 QuickJS-ng `libregexp` v0.18.0 服务 OFSC 7.3。三端共享 Core；可观察语义、预算保证及已知偏差须由维护者审批，G1b 前须完成节点 A。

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

为独立模块 `regexp` 提供架构准入与选型决策，规定 OFSC 7.3 三端共享的 ECMA-262 投影与防 ReDoS 验收条件。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSC 7.3 等待正则句柄 RAII、标志、UTF-16、具名/未参与捕获和预算错误。OFSC Plan0046 §7.3 还依赖 7.2 GO、同版三端收据与带权限同步入口；OFSL 负责交付对应组件和可验证的映射。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、实施者、OFSC 7.3 对接方及独立审查者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖独立模块准入、单一引擎与 Core、权限与资源隔离、三端版本化组件。模块错误段拟用 `base=22000`，分配及保留位见附录。目标版本 `2.16.0`（承接已封印的 `2.15.0`），固定 `2.10.1` 与 `2.15.0` 继续只读供既有消费者使用。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

### admission [模块准入与治理边界]

拟以 `contractKind: module`、`coreBinding: generated_core_anchor`、`build.familyProvider: none` 登记 `regexp`。10 个方法共用已有闭集动词，纯计算声明 `requires []`。资源寿命与调用归属仍受 C ABI 和 Runtime 的 owner/实例合同约束。语义可表示范围由 Spec 0002 定义，预算覆盖范围由 Spec 0001 定义。

### engineSelection [开源引擎：QuickJS-ng libregexp v0.18.0（MIT）]
选定 **QuickJS-ng `libregexp` v0.18.0**（`d7215b0ad3fc2c562e8317fd9bca058fd4863804`，MIT 兼容 Apache-2.0），抽取 8 文件至 `third_party/libregexp/`（2 个 C11 单元，Unicode 数据表另载 Unicode License V3），严禁修改 `third_party/libregexp/` 源码；经 `cmake/ofsl-libregexp.cmake` 仅编译 `libregexp.c` 为隐藏符号静态目标 `ofsl_libregexp` 并复用既有 Layer 0 `ofsl_libunicode`（不重编 `libunicode.c`），三端同源编译。

### singleCoreAndZeroDivergence [单一核心、ECMA-262 与 2.16.0]
契约与预算见 [Spec 0001](../regexp/spec/0001-regexp-api-and-semantics-contract.md)，语义与预言机见 [Spec 0002](../regexp/spec/0002-regexp-ecma-semantics-and-verification.md)；唯一手填核心在 `cpp/core/regexp/`，禁分叉或 WASM 回退 JS `RegExp`。G1b–G4 用 `stage: staged`，先于 Windows 完成编译与核心测试，再推进 Linux/WASM 与全量验收；G5 晋升 `activeProfiles` 升 `2.16.0`（`2.10.1`/`2.15.0` 零改动），附 `THIRD_PARTY_NOTICES`。

### nonGoals [明确非目标]
不自造语法/标志；函数替换回调归 OFSC；无 I/O；不增全局码/`closedVerbs`；不恢复 frozen target。
## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| QuickJS-ng `libregexp` v0.18.0（MIT） | 是 | 原生 ECMA-262（ES2025 8 标志/UTF-16/重复具名组/捕获重置/不定长后瞻）；8 文件、三端同源；数据表保留 Unicode 声明 | 需 3 宿主回调控预算；按 commit 升级 | 原生语法覆盖较广，宿主语义与已知偏差按 Spec 0002 验证 |
| PCRE2（BSD-3） | 否 | 发版成熟，内置三重预算 | 与 ECMA-262 存在不可消除的捕获/码元/后瞻裂痕 | 无法兑现零改写目标 |
| SRELL（BSD-2） | 否 | 头文件 C++，内置回溯上限 | 模板与 WASM 体积大；非 `u` 与 Annex B 弱 | 一致性不如 `libregexp` |
| RE2（BSD-3） | 否 | 线性时间零回溯 | 不支持反向引用与前后瞻；依赖 Abseil | 覆盖不足 |
| 自研引擎 | 否 | 可控 | 违红线 12，审计成本不可控 | 禁重复造轮子 |
| WASM 回退 JS `RegExp` | 否 | 体积小 | 破坏 H5/P4/P5，三端分叉 | 违零分叉红线 |
## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

OFSC 可从同一契约取得 Native C++ 与 Web TS 入口，以同一套黄金向量核对捕获、游标与错误，并按目标和版本校验收到的组件。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

引擎的超时回调只覆盖部分执行路径，编译分配出错后仍需检验上游控制流（libregexp.c 的 group_names 追加与 is_duplicate_group_name，以及 seq_prop_cb 的返回处理）。UTF-8/Canonical JSON 不能无损承载全部 JS 字符串。资源隔离、原生静态依赖交付和同步消费须经真实消费者验证。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

1. 按 Spec 0001 的轮询、栈、堆及输出预算和 Spec 0002 的既定性能向量验收，维护者须明确防 ReDoS 的保证范围。编译分配失败须有安全退出证据。若承诺任意输入墙钟硬截止，须另批可中止执行边界；Native 租户归属也须明确。涉及上游源码或隔离边界调整时执行红线 12 确认。
2. 按批准的 owner/宿主边界拥有资源并返回既有生命周期状态；Spec 0002 逐项列出传输、上游及分页边界。OFSC 持有 JS 状态、完成 `null`/`undefined` 映射与带权限的同步接入。
3. 8 个文件的大小及 SHA-256 与 marker 和固定提交原件逐项一致。归档须同时包含项目 LICENSE 的 MIT 声明和 libunicode-table.h 的 Unicode License V3 完整声明；marker.license 只列 MIT。`AiAudit.config.js` 中路径排除和限时规则分别生效，规则项已续期至 2027-06-30。规划中通过三端归档、许可正文、链接和 fresh 消费取证。
## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/regexp-rfc-admission: `regexp` 在本 RFC 获维护者批准并完成开发前弹窗确认前不得修改白名单、registry 或启动产品编码; bind=feature/regexp-admission
- policy/regexp-pcre2-only: 【v0.4.0 已切换选型】`regexp` 必须封装 vendored QuickJS-ng `libregexp` v0.18.0（MIT）静态库，禁止自研引擎、禁止按平台切换后端、禁止 WASM 侧回退宿主 JS RegExp; bind=feature/regexp-pcre2-core
- policy/regexp-redos-budget: 编译检查深度、堆及失败清理，执行按轮询与外层推进计费，输出独立设限；承诺硬时限时须有获批的三端保障; bind=feature/regexp-pcre2-core
- policy/regexp-utf16-parity: `regexp` 必须按 ECMA-262 规范在 Windows/Linux/Web 三端保持 UTF-16 偏移、零宽推进与捕获组一致，并以 V8/test262 差分验证; bind=feature/regexp-tri-platform-delivery
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

已批准（accepted），节点 A 红线 12 开发前确认已完成，进入 v2.16.0（G1b–G5）实施。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

完成 `regexp` 契约、Core、三端验证及 `2.16.0` 交付。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

维护者已批准 RFC-0039 与 `third_party/libregexp` 封装边界（严禁修改 `third_party/` 源码），按 Windows 先行节奏实施。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.8.1 | 2026-12-07 | 主代理验收保留全部章节、方法及历史记录，汇总轮询、owner 与 ECMA 决策前提。
- 0.8.0 | 2026-12-07 | 校准模块准入条件、资源错误和引擎预算证据。
- 0.7.0 | 2026-12-07 | 闭环独立复审 2 P0+5 P1+5 P2：更正 u/v 代理回退（仅 matchAll/split 拒中段游标）、补充上游 2 处 XXX 宽松与 4 项编译硬顶（含 124B/127B 组名上限）、明确成对实栈 ASan 探针与持锁/atomic stickyMutex、对齐 proposed 准入与节点 A 最终确认并压入 20 KiB 容量门禁。
- 0.6.0 | 2026-12-06 | 闭环独立深审全部 P0/P1/P2：补充 libregexp 静默 OOM/中段代理防回退、非 u/v 孤立代理输出统一 -2、AiAudit.config.js 豁免清理与 Web THIRD_PARTY_NOTICES metadata.files 约束，同步四件套状态至 G1a 已落位待复审。
- 0.5.0 | 2026-12-06 | 闭环新独立审计全部 P0/P1：改为预扫真实嵌套深度+平台栈帽（WASM 512K/320K）、matchLimit=1e7+循环底费、纳入 AiAudit.config.js 豁免与打包脚本触点。
- 0.4.0 | 2026-12-06 | 采纳第 4 轮语义审计意见并按维护者决策切换引擎为 QuickJS-ng libregexp v0.18.0（MIT），拆分 Spec 0002、纳入 THIRD_PARTY_NOTICES 与 2.11.0 版本策略。
- 0.3.0 | 2026-12-06 | 闭环首轮独立审计全部 P0/P1：移除不可达 `INVALID_UTF8`、补齐 PCRE2 10.44 选项与 `(*` 拦截、统一分层句柄错误与 staged→2.11.0 路径。
- 0.2.0 | 2026-12-06 | 同步用户已确认选型（PCRE2 10.44）、`groups[0..N]` 对齐、零新增闭集动词、`2.10.1` 冻结槽保护（拟晋升 `2.11.0`）及 Spec 0001 链接；等待方案独立审计。
- 0.1.0 | 2026-12-06 | 起草 RFC-0039：提出独立 `regexp` 模块准入、PCRE2 vs RE2 开源选型评估与三端零分叉架构约束。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/regexp-admission: partial: 提出独立 regexp 模块与 QuickJS-ng libregexp 准入，待维护者批准; type=doc; files=docs/rfc/RFC-0039-regexp-module.md; tests=docs/rfc/RFC-0039-regexp-module.md
- feature/regexp-pcre2-core: pending: 封装 QuickJS-ng libregexp v0.18.0，通过唯一 C++ Core 接入生成链; type=code; files=docs/rfc/RFC-0039-regexp-module.md,docs/regexp/plan/0001-regexp-module-implementation-plan.md; tests=docs/regexp/plan/0001-regexp-module-implementation-plan.md
- feature/regexp-tri-platform-delivery: pending: Windows/Linux(ASan+UBSan)/Web(WASM) 三端验证与版本化交付待实施; type=code; files=docs/regexp/plan/0001-regexp-module-implementation-plan.md; tests=docs/regexp/plan/0001-regexp-module-implementation-plan.md

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/regexp-rfc-v7-audit-r1: fail: 独立复审检出2P0、5P1与5P2（u/v代理回退、replace起止契约、shared_ptr并发UB、ASan栈探针、上游XXX宽松、G1b/G5联动与治理状态自洽），已改v0.7.0待新独立复审PASS与维护者批准; covers=policy/regexp-rfc-admission,policy/regexp-pcre2-only,policy/regexp-redos-budget,policy/regexp-utf16-parity; reviewed=independent-auditor-v6; datetime=2026-12-07T06:30:00+08:00
- test/regexp-rfc-v6-audit-r1: fail: 独立深审检出5P0与5P1（语义边界、libregexp静默OOM与中段代理、AiAudit豁免、Web打包与G5联动），已完成四件套v0.6.0与配置整改待新独立复审PASS; covers=policy/regexp-rfc-admission,policy/regexp-pcre2-only,policy/regexp-redos-budget,policy/regexp-utf16-parity; reviewed=independent-auditor-v5; datetime=2026-12-06T20:42:00+08:00
- test/regexp-rfc-v5-audit-pass: pass: 新独立只读审计子代理定向复核签发PASS，全部6P0/6P1/4P2已闭环且四件套零矛盾; covers=policy/regexp-rfc-admission,policy/regexp-pcre2-only,policy/regexp-redos-budget,policy/regexp-utf16-parity; reviewed=research-auditor-v4; datetime=2026-12-06T16:37:55+08:00
- test/regexp-rfc-v4-audit-r1: fail: 新独立只读审计子代理检出libregexp方案6项P0与6项P1，已完成v0.5.0对应修正待定向复核; covers=policy/regexp-rfc-admission,policy/regexp-pcre2-only,policy/regexp-redos-budget,policy/regexp-utf16-parity; reviewed=research-auditor-v4; datetime=2026-12-06T16:24:44+08:00
- test/regexp-rfc-v4-libregexp: pending: 第4轮语义审计后已改选QuickJS-ng libregexp v0.18.0（MIT）并同步四件套，待新独立只读子代理审计PASS; covers=policy/regexp-rfc-admission,policy/regexp-pcre2-only,policy/regexp-redos-budget,policy/regexp-utf16-parity; reviewed=OFSL-engineer; datetime=2026-12-06T16:00:00+08:00

### legacyAudits [早期评审记录]
- test/regexp-rfc-audit-pass: pass: 原独立只读审计子代理最终复核签发PASS，RFC-0039、Spec 0001与Plan 0001交叉一致且零剩余P0/P1阻断; covers=policy/regexp-rfc-admission,policy/regexp-pcre2-only,policy/regexp-redos-budget,policy/regexp-utf16-parity; reviewed=research-auditor; datetime=2026-12-06T14:22:01+08:00
- test/regexp-rfc-audit-r1: fail: 独立只读子代理首轮方案审计检出7项P0与9项P1，已完成三件套对应整改待原审计者定向复核; covers=policy/regexp-rfc-admission,policy/regexp-pcre2-only,policy/regexp-redos-budget,policy/regexp-utf16-parity; reviewed=research-auditor; datetime=2026-12-06T13:56:16+08:00
- test/regexp-rfc-proposal: pending: 本轮仅完成 RFC-0039 提案与选型评估文档，待维护者批准与开发前确认弹窗; covers=policy/regexp-rfc-admission,policy/regexp-pcre2-only,policy/regexp-redos-budget,policy/regexp-utf16-parity; reviewed=OFSL-engineer; datetime=2026-12-06T13:15:00+08:00

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

[QuickJS-ng](https://github.com/quickjs-ng/quickjs)；[ECMA-262](https://tc39.es/ecma262/#sec-regexp-regular-expression-objects)；[test262](https://github.com/tc39/test262)。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

[SPEC-Modules](../architecture/SPEC-Modules.md)；[Spec 0001](../regexp/spec/0001-regexp-api-and-semantics-contract.md)；[Spec 0002](../regexp/spec/0002-regexp-ecma-semantics-and-verification.md)；[Plan 0001](../regexp/plan/0001-regexp-module-implementation-plan.md)。
## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### engineComparison [开源引擎对比]

8 个抽取文件包含许可证和 Unicode 数据表，两份 C 翻译单元由同一目标编译。具体取舍见 `alternatives`，禁另建并行引擎。

### errorCodeAllocation [模块错误码段与保留位]

`errors.json` 拟登记 `base=22000` 与区间 `[-22000,-22999]`。`-22001/-22002` 为模式/标志错误；`-22004/-22005/-22006/-22007` 分别为执行计数、深度、引擎堆、输出预算。为避免重编号，`-22003` 留空，不发射宏或列入 throws。无效资源遵守 SPEC-CAPI §13.5 的 `OFSN_ERR_NOT_INITIALIZED`。完整可达性和优先级见 Spec 0001。
