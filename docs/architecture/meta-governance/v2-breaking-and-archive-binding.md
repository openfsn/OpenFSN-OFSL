---
id: ofsl-architecture-meta-v2-breaking-and-archive-binding
type: doc.spec
protocol: aiep@1.0
template: SpecV1
status: active
module: docs
version: "1.0"
datetime: "2026-12-21T03:00:00+08:00"
---

# title [META-Governance：Source/Archive 绑定、v2 Breaking 治理与证据复用展开规范]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

无损承载 META-Governance-Release.md §6.6 refreeze 与 2.0.0 归档、§6.7 v2 accepted breaking 治理及 §6.8 精准失效与证据复用完整细则。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 本规格的系统介绍、目标读者和地位 |
| `scope` | 本规格涵盖与不涵盖的内容边界 |
| `requirements` | 展开主题章节速查索引 |
| `principles` | 无损迁入的详细规范条款与规则细表 |
| `structuredRules` | 可审计的约束规则 |
| `featureList` | 本规格覆盖的可追踪规范条目 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前状态和迁移说明 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[META-Governance-Release.md](../META-Governance-Release.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本规格是 `META-Governance-Release.md` 的二级展开子文档，集中承载 §6.6（source-declaration anchor、same-version refreeze 与 2.0.0 原候选归档）、§6.7（v2 accepted breaking 与唯一候选治理）与 §6.8（精准失效、证据复用与新候选绑定）的完整规范条款。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

为使 `META-Governance-Release.md` 满足单文件 ≤ 30 KB 治理要求并消除 >2000 码点预警，在 v2.20 G1 Wave 0-B0 纯结构预拆中将 §6.6–§6.8 长细则无损迁入本子文档；既有治理合同、2026-10-20 正式签认与 351 项原批准均维持原样。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、发布负责人、CI/Archive 工具链开发者与独立审计员。先读 `META-Governance-Release.md` 主干流程与 `structuredRules`，在涉及 refreeze、v2 cutover 候选或证据复用判定时查阅本子文档。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 `META-Governance-Release.md` §6.6 展开细则、§6.7 与 §6.8 完整条款；`structuredRules`（`policy/*`）、`featureList`（`feature/*`）与主干 §1–§6.5/§7–§13 仍保留在 `META-Governance-Release.md`。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

| 范围 | 对应章节 | 内容边界 |
|---|---|---|
| Source Declaration 与 Refreeze | §6.6 | `source-declaration.json` 唯一活动 anchor、same-version refreeze guard 与 `gitCommit` 自引用防循环说明 |
| 2.0.0 原候选归档 | §6.6 补充 | `candidateArchive`、必需归档原件、required Plan/三索引白名单与 doc-op 字节链 |
| v2 Breaking Governance | §6.7 | RFC-0020 一次 cutover、`openfsn` namespace、allocator quartet、`Logger.write` 与唯一 post-cutover candidate |
| 增量证据与精准失效 | §6.8 | 真实闭包、分层失效、合法复用、当前绑定、必需覆盖、fresh 例外与失败候选不可变归档 |

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

| § | 展开主题 | 对应 `principles` 子节 |
|---|---|---|
| 6.6a | `source-declaration.json` 唯一 anchor 与 same-version refreeze | `sourceDeclarationRefreeze` |
| 6.6b | 2.0.0 原候选归档与 required 六文档字节链 | `candidateArchive200` |
| 6.7 | v2 accepted breaking 与唯一候选治理 | `v2BreakingGovernance` |
| 6.8 | 精准失效、证据复用与新候选绑定 | `incrementalEvidenceBinding` |

## principles [规范细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### sourceDeclarationRefreeze [6.6 source-declaration.json 与 same-version refreeze]

`reports/release/<version>/source-declaration.json` 是唯一活动 source-declaration anchor，必须预先存在于 clean source `S` tree 并由 `git show S:<path>` 读取；schema 固定为 `version`、`sourceTree`、`sessionId`、`requiredGates` 四字段，strict reader 与 canonical required gate 集合保持不变。默认 creator MUST 拒绝覆盖已存在声明。

仅独立、显式的受控 same-version refreeze 操作可替换当前活动 anchor：调用方 MUST 提供旧 Source 完整 commit SHA 和旧声明原始字节 SHA-256；系统 MUST 验证旧 commit 在 Git 中真实存在且为当前 clean pre-S HEAD 的祖先，并验证旧 Source 中四字段有效、`version` 等于本次请求版本、`sourceTree` 符合既有唯一排除 anchor 算法、`sessionId` 非空且 `requiredGates` 与 canonical 集合一致。本批请求版本为 2.0.0。

写入前 MUST 比较工作副本、当前 HEAD tree 与旧 Source tree 中 anchor 原始字节逐字节相同，且匹配获准的旧 raw SHA-256；不得用语义摘要替代 raw-byte 校验。缺参、错误输入、dirty、不一致、旧声明变化或任一写入前 guard/身份验证失败 MUST fail closed，活动声明零写入。开始写入后发生 I/O、rename 或 readback 失败时，必须如实报告 NO-GO 并保留当时已有字节；不得以覆盖回滚掩盖失败。本工具在协作调用范围内使用的 `wx` 临时文件、`fsync`、最终 raw 校验与 rename 仅用于检测并发变化；普通 rename 并非针对任意非协作写者的原子 CAS，操作期间 MUST 串行执行且不得并发编辑活动 anchor。

成功时新 `sessionId` MUST 不同，`sourceTree` MUST 使用同一排除 anchor 算法；唯一可替换对象是将随新 S 提交的活动声明，不得改旧 commit、旧 Source checkout、旧 manifest、receipt 或 candidate。旧原始字节 MUST 可从旧 commit 的 Git blob 持续读取，实际切换前另存原始本地快照；不得新增第二活动 anchor。提交新声明后的干净 HEAD 才是新 S，candidate/session 身份随新 Source 更新。`S` 上的 manifest、audit gate receipts 与 build report MUST 继续通过 `releaseBinding` 绑定 anchor path/digest、sourceTree 和 sessionId；后续 `F` verifier MUST 逐项复核这些值以及 anchor 在 `S`/`F` 间未被篡改。anchor 只证明证据绑定到声明的 source state/session；无签名本地 Git 不能证明真实墙钟执行时间或 gate 确在某绝对时刻运行。新 S 的必需覆盖、精准失效、verified reused 与必须 fresh 实跑按 `incrementalEvidenceBinding` 执行；不得用旧 cache 冒充冷通过。G0/G1 正式签审、跨平台接受与正式 release 仍各自独立，旧候选验收结论不变。

`gitCommit` 与 receipt `commit` 不能改为包含自身报告的 `F`：报告写入 `F` 后会改变其 tree，字段立即过时，反复重绑又会推进 HEAD，形成无固定点的提交循环。报告若留在未跟踪工作树，同样不能形成可离线复核的治理归档。该协议只增加最小 `releaseBinding` schema 结构，不降低 Native/browser/full gate，也不把当前局部 checkpoint 写成完成。

### candidateArchive200 [6.6 补充：2.0.0 原候选归档]

2.0.0 的 `archive_receipt` MAY 增加受 Schema 约束的 `candidateArchive`，固定候选、F 内相对 outputRoot 及原输入 path/raw SHA-256；禁止环境回退、外部产物替代、改写旧报告或重绑 S。必须归档原 artifact/audit/build report、全部 required formal-gates receipt、candidate-manifest/final-receipt/final-raw-receipt、active-sdk receipt 与原 ofstd-fresh-offline-consumers-receipt；前三份候选原件以原字节存入 `reports/release/2.0.0/`。SDK/fresh 摘要必须与实物比较。产物按原布局字节复制到 F 内，逐项验证 hash/size、候选/source/anchor、required gate、原 baseline/cutover 授权和布局隔离，不重新构建。当前候选不强加 V1 的 Plan0033、foundation baseline 或另造 sdk/fresh receipt；发布 baseline 与外部接受仍单列。

本分支 required Plan 为0042/0045/0046，required 三索引不变；仅这三份 Plan 与三索引的官方 doc-op 可随归档加入白名单，必须验证目标与前后字节关系，禁泛放 `.openfsn/**`。V1 required/白名单及断言不变。新版原 owner 工具在 main 维护，对独立 F 只读验证；工具源码不得混入 S→F。2026-10-20维护者已正式签认本§6.6补充合同，来源沿Decision0001登记；跨平台、OFSC与发布仍独立，不以本机归档或签认宣称全Plan/release完成。六份文档在 F 中 MUST 存在并纳入 requiredArchiveDigest；MAY 保持 S 原始字节而不进入 S→F diff，也不要求为未变字节制造 doc-op。发生改变时 MUST 具有唯一完整的官方 before/after 字节链。当前正式进度在 main 受管更新，F 保留原 S 文档不构成当前状态声明；V1 required diff 规则不变。

### v2BreakingGovernance [6.7 v2 accepted breaking 与唯一候选治理]

v1 release baseline、C ABI symbols、WASM exports 与 IDL 继续执行 add-only。维护者已接受 RFC-0020 的 v2.0.0 breaking 例外，但该接受只允许一次受治理的 cutover：同一 frozen IDL、`CONTRACT_GREEN`、同 digest `OFSTD_GREEN` 与 `MODULES_GREEN` 成立后，删除旧 active surface；禁止 alias、fallback、deprecated forwarder、compat shim、旧新双真源和用文档替代 receipt。

v2 C++ canonical namespace 为 `openfsn::<owner path>`，C symbol 只由 `publicSubject/publicVerb` 机械投影，subject-only 仅限 accepted one-shot；allocator quartet 只允许 `ofsn_malloc/calloc/realloc/free`，不得保留 `ofsn_alloc` alias。Node/PHP/Java/Python frozen assets、历史证明与默认 pipeline 边界不因 v2 改写。portable `Logger.write(LogRecord)` 只对应 `ofsn_log_write`，`ofsn_log_set_sink/ofsn_log_emit` 保持独立 Runtime `native_runtime_abi`，不得建立第二 sink registry/API。

`CUTOVER_APPLIED` 后只能创建一个 clean post-cutover candidate。full CI、profile build、pack/materialize、consumer/matrix、quality、package、release 与最终 readback MUST以当前candidate的source/tree/toolchain/manifest身份验证完整必需覆盖，按 `incrementalEvidenceBinding` 区分executed与verified reused，必须fresh及当前绑定项真实执行；禁止按profile重复执行或重复计数。candidate输入变化仍使其失效并要求新candidate；不得在archive `F`重绑、修改旧receipt或把未经当前核验的多候选结果拼成 `FINAL_GREEN`。

### incrementalEvidenceBinding [6.8 精准失效、证据复用与新候选绑定]

本节2026-10-17修订授权保留。2026-10-20用户以项目维护者身份正式签认既有G0/G1、I0及META§6.6补充合同，沿Decision0001登记原文和批准对象；351项原批准继续有效、不重审，不虚构姓名、数字签名或CI通过。Spec0002、RFC0020与Plan0038保持原合同入口，原runner/receipt owner及其核验边界不变，不另建registry或宽松reader。

| 对象 | MUST规则与论证 |
|---|---|
| 真实闭包 | 从原DSL/IR/IDL、module/composition bindings、Core实际编译单元及CMake include/link/sharedCore、Runtime、模板/工具/配置/向量归属追踪反向消费者。Core变化即使DSL不变也使owner及真实依赖闭包失效；静态嵌入须重编/relink，动态链接须验证兼容及consumer；未知/不完整闭包保守扩大，不能靠文件名白名单漏项 |
| 分层失效 | 在原receiptCoverageDigestMap与case allocation中定位最早受影响owner，只使对应行为及真实下游证据失效；新Source/roots/candidate身份绑定永远需重新执行。任何coverage变化仍按原migrationRunId/parentCandidateId/parentManifestDigest亲缘规则处理，禁止更改旧原件 |
| 合法复用 | 原owner逐项核对原成功receipt及raw、完整inputs/dependency/tool/config/env、当前output身份均一致且可验证，才可记verified reused；必须保留原来源引用及当前核验结果。旧记录缺必要输入不得回溯拼证，failed/skipped/missing/tampered/已失效证据不得reuse；executed与verified reused分别报告，不重复计数 |
| 当前绑定 | 每个新S/candidate须真实执行新Source/roots/candidate绑定、当前artifact/consumer/readback及隔离负例。新formal receipt在新S生成，既有commit字段仍绑定新S；所引用的旧receipt/raw/commit保持原字节，不能复制、改commit重算后冒充本次执行 |
| 必需覆盖 | R1/R2、active SDK、R3/R4、full CI及consumer/strict reader/formal receipt的完整必需覆盖、原断言与concurrency不变；仅满足上行条件的未失效行为可由原owner验证复用，其余真实执行。35-stage为既有阶段记录，未来按canonical required集合取实际覆盖，不硬编码未来数量 |
| fresh例外 | 冷构建、性能、sanitizer及其他明确要求fresh的gate必须实跑，禁止缓存冒充；冷R3≤540000ms、metadata/stage原90000ms及各原预算不放宽。完整覆盖不等于每轮全部进程重跑，也不能以复用漏掉fresh负载 |
| 失败候选 | failed candidate须按原机制immutable归档，新candidate ID绑定原亲缘；仅未失效成功行为可验证复用，不能原地续成成功或复制receipt。S28、旧失败、历史anchor/receipt/raw及commit保持冻结 |

本节治理合同已由项目维护者于2026-10-20正式签认；实现、原owner核验、独立审查和最终binding仍以各自真实证据为准。本次正式签认不替代metadata原90000ms门禁；B5最新技术结果以Plan0042/0045/0046 currentStatus为准。跨平台与OFSC外部验收后置，release不属于本次签认结论。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/meta-source-declaration-refreeze: source-declaration.json 为唯一活动 anchor，refreeze 必须校验旧 commit 祖先链与 raw SHA-256 逐字节一致且 fail closed，不得修改旧 commit/receipt 或造成 gitCommit 自引用循环; bind=feature/meta-source-refreeze
- policy/meta-v2-single-candidate: v2 accepted breaking cutover 只允许一次删除旧 active surface 并创建一个 clean post-cutover candidate，禁止 alias/fallback/shim 与多候选拼装 FINAL_GREEN; bind=feature/meta-v2-cutover-detail
- policy/meta-incremental-evidence-binding: 新 Source/candidate 证据复用须由原 owner 逐项核验真实闭包、raw/inputs/dependency/env 一致性并区分 executed 与 verified reused，冷构建与 fresh 门禁不得缓存冒充; bind=feature/meta-incremental-evidence

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/meta-source-refreeze: done: 无损承载 META-Governance-Release §6.6 anchor refreeze 与 2.0.0 原候选归档细则; type=doc; files=docs/architecture/meta-governance/v2-breaking-and-archive-binding.md; tests=docs/architecture/meta-governance/v2-breaking-and-archive-binding.md
- feature/meta-v2-cutover-detail: done: 无损承载 META-Governance-Release §6.7 v2 accepted breaking 与唯一候选治理细则; type=doc; files=docs/architecture/meta-governance/v2-breaking-and-archive-binding.md; tests=docs/architecture/meta-governance/v2-breaking-and-archive-binding.md
- feature/meta-incremental-evidence: done: 无损承载 META-Governance-Release §6.8 精准失效、证据复用与新候选绑定规则; type=doc; files=docs/architecture/meta-governance/v2-breaking-and-archive-binding.md; tests=docs/architecture/meta-governance/v2-breaking-and-archive-binding.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/meta-governance-subdoc-split: pass: 从 META-Governance-Release.md 纯结构无损迁移 §6.6 refreeze/2.0.0 归档、§6.7 与 §6.8 至 SpecV1 子文档，既有语义与 2026-10-20 签认边界零变更; covers=policy/meta-source-declaration-refreeze,policy/meta-v2-single-candidate,policy/meta-incremental-evidence-binding; reviewed=OFSL-doc-engineer; datetime=2026-12-21T03:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active；已完成从 `META-Governance-Release.md` §6.6–§6.8 展开细则的纯结构拆分。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持 source-declaration refreeze、2.0.0 原候选归档、v2 cutover 与精准失效证据复用细则的唯一展开视图。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成 §6.6 补充/§6.7/§6.8 无损迁移与 `SpecV1` P/F/T 绑定，既有限制与签认结论保持原状。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0 | 2026-12-21 | 从 `META-Governance-Release.md` 纯结构拆分创建本 `SpecV1` 子文档，无损承载 §6.6 refreeze/2.0.0 归档、§6.7 与 §6.8 细则。
