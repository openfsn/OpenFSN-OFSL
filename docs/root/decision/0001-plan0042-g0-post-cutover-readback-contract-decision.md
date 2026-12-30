---
id: plan0042-g0-post-cutover-readback-contract-decision
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: draft
module: root
version: "0.10"
datetime: "2026-12-25T18:00:00+08:00"
---

# title [OFSL Plan0042 G0 拟议：以获批 DSL 与摘要事实建立 expected，并分层核对产物 readback]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

本决策以获批 DSL 与源摘要建立预期，并分层核对候选产物读回。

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

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan0042](../../_tooling/plan/0042-v2-public-naming-freeze-optimization-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

记录Plan0042 G0 expected/readback审批来源和本轮获授权的G1公共面映射；以同一受管Decision承载决定，不新增产品计划、契约、registry或runner。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

本文件最初是2026-10-03拟案；旧技术观察由既有Report的2026-10-14核查纠正。用户本轮接受建议并授权主代理决定、分批开发/测试/验收。当前Source freshness、null比较、roots传播已有实现；本批补齐独立断言、历史审批边界、资源字段/图校验、Foundation SDK和Executor新名。S28仅证明其冻结Source631299fa，产品变化后必须建立新的受控证据。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

Plan0042维护者、Compiler/Generator/Runtime与交付owner、负责复核和集成的主代理。本文明确当前授权适用范围及必须由真实输出证明的验收边界。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

范围仅本次351 active exact-set及structuredRules的机械规则；审批摘要不是产品生成输入。Architecture/SPEC、唯一DSL及原Compiler/Generator保持原职责。历史target、S28与失败原件只读保留。三份Spec/ledger当前官方更新因旧H1标题门禁被拒、fallback=false，正式同步仍阻塞；不得跨仓修AIAudit或手写doc-op绕过。跨平台、真实OFSC、正式binding与发布分别pending，本机绿色不代替正式门禁。
## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

2026-10-20，用户以项目维护者身份明确声明：“我以项目维护者身份正式签认既有 G0/G1 规则及 I0/META §6.6 补充合同，351 行既有批准继续有效，不重审。”本记录据本轮用户原文登记，不虚构姓名、数字签名或CI通过。2026-10-14实施批准与本Decision既有policy继续有效；I0沿Spec0002 evidenceReuse、RFC0020、Plan0038及META incrementalEvidenceBinding，§6.6补充沿原2.0.0候选归档合同。本次正式签认不替代metadata原90000ms门禁；B5最新技术结果以Plan0042/0045/0046 currentStatus为准。S48/F不重写、不重签，不重复全量构建；跨平台和OFSC外部验收后置，release未执行。

expected只读取当前唯一DSL及原Compiler内存事实；允许复用原Generator的机械投影，不读取已落盘actual observation/renderplan/receipt作期望，必须用独立字面断言及篡改负例核对。历史authority按字段同值复用，变化项由当前授权规则裁决；历史reviewer/status只留provenance。当前授权摘要只绑定受批源语义集合，不用于生产产品声明、candidate ID或Runtime语义。

row阶段、blocked null、resourceResult逐叶与资源图、嵌套caseAllocation及2.0.0迁移守卫采用本轮G0建议。roots沿既有layout/writer/readback关联，不进candidateInputs；split/merge当前0且未批具体关系保持blocked，不新增关系框架。

G1沿现有DSL实现独立Version/Capability owner、Status.message、Executor C run_one/SDK runOne，保留原C ABI参数及Core语义。Foundation active SDK缺面沿既有SPEC-SDK显式out和NamedResult规则补齐：DSL明示direction/publicMethod，Version.get返回GetResult的outVersion；Capability.query保留outVersion/outSupported及其uint64/int32类型；Status.message/name复制既有静态cstring。TS复用原Runtime公开callNoHandle outputs与exports/call/mem；C++沿既有OFSLError，禁止新Runtime/PAL公共入口、新Core或第二ABI。

每批仅删除已证实的当前过时调用、测试夹具与compat；冻结target、S28及旧失败原件保留。真实产品变化通过集中门禁和正常本地提交后，才按原受控流程创建一次新Source/Output并完成适用Native/WASM、浏览器、SDK、隔离consumer、A/B与严格reader验收。局部或本机通过不代替跨平台、真实OFSC、正式binding和发布。

### sha256CurrentReview20261023 [已批SHA增量衔接]

依据RFC-0020/0025/0032、Plan0005/0048逐字段复核：crypto:type:SHA256Context及Crypto.sha256Context的Create/Update/DigestHex/Destroy/OwnerCleanup六行；共同owner=crypto.hash.SHA256Context、requires=[]、threadSafe=false。

类型为linearized resource，lifecycle绑定原create/destroy/ownerCleanup；Create返回caller、independent[]，Update两输入borrow，DigestHex输入borrow/返回caller。Destroy为transfer且仅native_runtime_abi；OwnerCleanup同面，仅清本实例纯SHA并保留借入Context；其余portable_api。C/SDK/WASM沿唯一DSL原机械投影。

旧351原件/provenance保留。2026-10-24审签366行：原SHA六项+RFC0031七方法/两request；历史仅增legacy_literal及已批out。新摘要绑定D01/R2语义，内存重绑坐标；其他漂移拒绝，不作交付通过。
## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

下表保留批准前历史备选分析；“是”是当时的推荐标记。当前批准与2026-10-20维护者正式签认以decision和currentStatus为准，历史待审措辞不覆盖后来决定。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| Live DSL 与 digest 绑定事实作 expected；生成观察和真实产物分层；旧 target/旧 final candidate 仅作历史 provenance；有效当前链 receipt 仍按 Spec0002 交接 | 是 | 保护契约来源，避免 observation 自证；保留已验证前序阶段的复用与失效链 | 需逐字段审来源与 freshness，并补完整 writer/root/readback 证据 | 符合 G0/B1 待审目标；推荐方向仍待有权人审定 |
| 历史 target 行继续提供 expected 或审批值 | 否 | 可复用旧 target rows | 让已冻结历史输入新 runner，或补造审批 | 与 cutover 后历史只读边界冲突 |
| 同一 IDL/renderplan observation 同时作为 expected 与 actual，并以旧 target 填空 | 否 | 短期改动少 | 同源自证；actual 缺字段可能被旧值掩盖 | 现有 materializer 已显示该风险，须由批准后的合同明确失败语义 |
## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- 独立 expected、生成观察、真实 readback 和历史 provenance 分层记录，便于审查证据范围。
- 当前有效 predecessor receipt 继续按 Spec0002 交接/复用/失效；冻结旧 candidate/target 只读保留。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- `current-inventory` 来自落盘内容，同 run freshness 未证；readback 仍以 targetRows 对账，非独立 expected/actual 闭环。
- 路径保护仅部分已证：`extract-baseline.mjs:229–248` 接受 candidateRoot 并回报 written；`release-utils.mjs:84–136` 对调用路径做 realpath/lstat。`build-all.mjs:510–515` 按 version/profile 固定 deliveryRoot，同版同 profile 有 A/B 碰撞风险；`runFinalCandidate.mjs:127,187–203` digest 不含 baseline/temp、快照仅词法检查；`diff-baseline.mjs` 仍读 baseline/{idl,abi}/<version>。OFSTD 1.0.0 baseline 是历史入口，不作 V2 默认。`candidate-dirty-state.mjs:106` 为词法分类。writer/root/baseline/consumer 端到端隔离未证。
- `sourceSignatureDigest/sourceLine` 未列 SPEC_ROW_REQUIRED_KEYS 但 validator 强制；`ordinal` 未列 TARGET_DECISION_REQUIRED_KEYS 但要求正数；`relatedRowIds` 的 Spec/validator 范围不同。均为规格/模型差异待审，不判新产品 BUG。cHeader 已在 TARGET_PROJECTION_KEYS，不登记缺字段问题。
- B0 仍受四 archive 缺 create proof、root log index 五处 rawSHA 失配导致 target-invalid/fallback=false、nextConversationStart/README 路由未同步及 progress/tasklist 结构债阻塞。本轮 RED 未运行。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- 有权维护者逐字段审定 source/expected/observation/actual、required/null、阶段、失败语义及是否修订 Spec0002；分组预检不等于完整 G0 map或批准。
- readback/freshness 与 roots 传播分两个后续 slice；各自开工前锁 writer、路径、测试与写集，再用缺 actual/resourceResult、stale inventory、旧 target、A/B root/跨 candidate、换 digest/root、CLI root 未到 writer及篡改等 RED 核验；本轮未运行。
- B0 文档与路径链由既有 owner 分别闭合；本拟案不改共享索引或其它文件。
## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

用户于2026-10-14接受原建议并授权主代理决定、实施和验收。以下只批准本次active exact-set及机械规则，不批准未来未审变化或正式release。

- policy/current-source-approval: sourceApprovalDigest=b63c0fbede1f2cac50cc504988832f4b459bd73305aee24dd08cd89a7e6a2786; prior351Digest=5fc1da381cb58b76583c40d5732a5ed2c6c4455ea6968be8e33c96cfbbeb3956; reviewer=项目维护者（用户明确批准 v2.23 全套演进）; reviewedAt=2026-12-25T18:00:00+08:00; 当前633行live/192 historical(archived 351)/159 retired/441 added（v2.23 RFC-0054 流协议演进：OFSTD 14单元含text_codec流协议+5方法+1类型共377行、Crypto 6单元含crypto_stream流协议+4方法共135行、Filesystem 5单元含filesystem_io流协议+4方法+2类型共103行、Logger 18行；v2.22 617行30ea7655...与更早摘要留存版本记录）；仅批准当前Source声明集合，未审漂移拒绝。; bind=feature/b1-g0-proposal
- policy/expected-source: 输入仅唯一DSL与原Compiler内存事实；允许复用原Generator机械投影，但须独立literal和篡改负例。落盘actual observation/renderplan/receipt不得自产expected，不新Compiler/Verify/契约。; bind=feature/b1-g0-proposal
- policy/history-provenance: 历史reviewer/status/authority只作provenance；当前批准明确绑定本条。Source审批阶段generationRunId=null，真实生成run只取observation；有效前序receipt按Spec0002交接与失效，不补审批。; bind=feature/b1-g0-proposal
- policy/row-stage: pre-migration add的四源坐标为null，live-source为真实坐标；blocked未批targetDeclarationId/publicOwner/publicSubject/publicVerb/cSymbol/cSignature/wasmExport严格null；delete目标投影null。resourceResult逐叶校验，直接依赖须闭合、同unit且显式type/lifecycle owner一致，无自依赖/环；不把资源类标签当实际WASM实例ID。当前split/merge为0，未批具体关系保持blocked。; bind=feature/b1-g0-proposal
- policy/candidate-roots: roots沿唯一layout/writer/readback，不入candidateInputs；caseAllocation仅receiptCoverageDigestMap.caseAllocation；2.0.0为本次迁移守卫，不造VERSION。; bind=feature/b1-g0-proposal,feature/b4-fresh-delivery
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

G0/G1、I0及META§6.6补充合同已由项目维护者于2026-10-20正式签认；351行既有批准继续有效。标题“拟议”及metadata.status=draft为本模板官方update禁止改写的保留字段，不表示本次签认待定。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

沿本Decision及原合同入口登记正式签认；B5最新技术结果以Plan0042/0045/0046 currentStatus为准。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

2026-12-25，因 v2.23 演进（RFC-0054 流协议扩展：OFSTD 14 单元中 `text_codec` 新增 5 方法与 1 类型共 377 行；Crypto 6 单元中 `crypto_stream` 新增 4 方法共 135 行；Filesystem 5 单元中 `filesystem_io` 新增 4 方法与 2 类型共 103 行；Logger 18 行），重签当前 `sourceApprovalDigest=b63c0fbede1f2cac50cc504988832f4b459bd73305aee24dd08cd89a7e6a2786`（`rowCount=633`：633 行 live / 192 historical（archived 351）/ 159 retired / 441 added）；v2.22（617 行 `30ea7655...`）、v2.20（535 行 `50e7ca43...`）、RFC-0053 初始 535 行（`9a6f25af...`）、v2.18/v2.19（555 行 `5e1e28a6...`）及更早 366/393/473/492/549 行历史摘要均完整保留于下方 `versionHistory`。

本次正式签认不替代 metadata 原 90000ms 门禁；B5 最新技术结果以 Plan0042/0045/0046 `currentStatus` 为准。351 行原批准（`5fc1da38...`）继续有效，S48/F 原件保持；范围仅当前 Source 声明集合，不代表跨平台/OFSC 外部验收及 release 通过。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.10 | 2026-12-25 | v2.23 流协议增量（text_codec/crypto_stream/filesystem_io），重签 b63c0fbede1f2cac50cc504988832f4b459bd73305aee24dd08cd89a7e6a2786（633行）。
- 0.9 | 2026-12-25 | 因 v2.22 方案 A 全套演进（OFSTD 14 单元 371 行含 `text_utils`、Crypto 6 单元 131 行含 `crypto_otp`/`crypto_jose`、Filesystem 5 单元 97 行含 `filesystem_glob` 及 `globScan`/`walkDir` `web=unsupported`、Logger 18 行），重签 `sourceApprovalDigest=30ea76553cc7adb78d62737d1232c14d59c9bae515f52b84e0411ae1967a05b8`（617 live / 192 historical(archived 351) / 159 retired / 425 added）。
- 0.8 | 2026-12-22 | 因 G2 安全加固合法更新 `crypto_x509`(`X509VerifyOptions` 新增 `usage`/`crlPems`/`ocspResponses`/`requireRevocationInfo`)、`crypto_asymmetric`(`rsaPkcs1v15Decrypt` 增可选 `expectedPlaintextBytes`)及 `network_*`(SSRF 默认说明)，重签 `sourceApprovalDigest=50e7ca431cac9bd195c43c63c0d66519ddf7b8d7c7e9c7caf18c5390efc8c38b`（535 live / 192 historical(archived 351) / 159 retired / 343 added）。
- 0.7 | 2026-12-21 | 经 `RFC-0053`（36→53 拆分：535 live/192 historical/159 retired/343 added）与 5 组 Win Native 实测重签 `9a6f25afb822dc11cfa8904d3df2ebe54c26a81b1b75a6690fc121f8e335a3e9`。
- 0.6 | 2026-12-19 | 批准 v2.18/v2.19 555 行 G0 声明（`5e1e28a69a1a58c114b83ed495d59217fb98a70db8c70982a4bc54e878be3cac`），新增 OFSTD 6 项 `ownerCleanup` 收口声明。
- 0.5 | 2026-12-14 | 批准 v2.14.0 549 行 G0 声明（`aea5534a56226351a88e2b9bf2c61d77a4f3ccbcdb97f930c53932d7be536960`），新增 OFSTD Plan0039/RFC-0043 57 行扩展。
- 0.4 | 2026-12-14 | 批准 v2.13.0 492 行 G0 声明（`eef91e19173f6e92d658db478ba7ec316c4f61c4a12af504e1f822eb98da3427`），新增 Filesystem Plan0006 12 方法与 7 类型/资源。
- 0.3 | 2026-12-14 | 批准 v2.12.0 基线 473 行 G0 声明（`a36c73bc4f768ea3ec7e246ccfdd1586ffa2ad2277dfbfd119d16b567d2ecc17`），新增 OFSTD 52/Crypto 14/Logger 15 行并按 RFC-0046 退役 `Logger.logWrite`。
- 0.2 | 2026-12-01 | 批准 393 行 G0 Source（`8369ee1534fe0703e8d5353c31552238c8b883271e813d2ab4825d017d0a71ec`）；原 366 行（`e17462fc1657117bc418a1f725909345620b938cbc7dd18c56a14c3ff5f7edf7`）及 351 行保留。
- 0.1 | 2026-10-03 | 创建 G0 post-cutover readback contract 拟案，保留人工签审与实施边界。
