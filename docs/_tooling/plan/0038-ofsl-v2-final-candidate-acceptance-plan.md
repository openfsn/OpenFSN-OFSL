---
id: ofsl-v2-final-candidate-acceptance-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: _tooling
version: "1.35"
datetime: "2026-10-17T02:48:04.313Z"
---

# title [OFSL v2 最终单候选分层失效、证据复用与完整必需覆盖验收实施方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级计划 |
| `overview` | 候选目标与边界 |
| `scope` | 输入/写集/入口/证据 |
| `implementationPlan` | 分批流水线 |
| `timeline` | 串行里程碑 |
| `risks` | 风险与停止条件 |
| `structuredRules` | 可执行约束 |
| `featureList` | 交付物 |
| `acceptanceRecords` | 验收历史 |
| `currentStatus` | 状态/声明上限 |
| `versionHistory` | 版本记录 |
## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL v2 通用契约基础实施计划](0037-ofsl-v2-common-contract-foundation-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

唯一post-cutover candidate DAG统合生成/full CI、全部required profile build、SDK/package、consumer/matrix、release readback；复用规则=Spec0002 evidenceReuse，依scope及policy/stage-once/final-case-policy，禁第二runner。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSTD/独立模块尾部曾重复final generate/build/test/package；仅扩现有build:all planner的candidate-manifest mode。唯一公开full CI=npm run ci；禁ci:v2/release:v2/第二runner/registry。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

release integrator/build/CI/stage planner/profile/registry/Native/WASM/SDK/package/consumer/matrix/security/performance/reproducibility/SBOM及治理证据owner。Core owner仅失败精确归因后focused repair，禁重复功能开发。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

仅已完成功能breaking cutover/统一验收；禁新API/算法/profile及修DSL/Schema/Generator/C ABI。Node/PHP/Java/Python frozen资产保留，禁默认生成/测试/pack/release。FINAL_GREEN仅本计划v2本地候选证据；publish/tag/push与required remote platform receipt须明确授权及release governance，禁自动执行。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### immutableInputs [不可变输入]
三GREEN同digest链：CONTRACT_GREEN核source/IDL/generation/ABI/readback；OFSTD_GREEN加vectors/semantic Core；MODULES_GREEN加crypto/filesystem/logger receipts。不符各退Plan0037/0036/0003，禁final补contract/跳OFSTD-first/部分放行。target decisions全row cutover-ready且无blockerReason，否则停cutover。四profile依policy/profile-closure显式build/pack/materialize/release-check，缺一停。post-cutover tree digest/toolchain lock/2.0.0变即新ID。
### breakingCutoverWriteSet [breaking cutover 写集]
依policy/cutover-preserves-upstream：DSL/IDL/ABI切v2，禁改v1历史；SDK删旧God Service/namespace/symbols/exports再物化，禁alias/forwarder/shim；package仅v2 canonical，禁deep-import repair/双export；文档/示例/迁移含current API/v1→v2 breaking mapping，禁冒充完成；manifest绑source/tree/toolchain/artifact digest，禁不实receipt；frozen依scopeBoundary保留，禁默认matrix/清理。
### oneOrchestrator [唯一最终入口]
依policy/one-final-runner扩build:all；--candidate-manifest/--module择一，禁回落crypto：
`npm run build:all -- -- --version 2.0.0 --candidate-manifest reports/migrations/v2/candidate-manifest.json`
manifest字段/修订/冻结/追加/封存依Spec0002/candidateIdentity，另必填stage reuse policy；非长期registry；profiles仅modules.json。最终回写后AIAudit仅主checkout changed-set一次，禁sandbox重复；clean candidate隔离主checkout ignored/Junction，仅下表门禁；文档审计不计生成。
### deduplicatedStageGraph [去重 stage graph]
全表MUST依复用规则及policy/stage-once/final-case-policy完整覆盖、fresh/失效实跑、合法复用、当前artifact身份/readback实跑；原预算/并发不变。计数均为required。
|stage |覆盖/实跑；约束 |
|---|---|
|preflight/readback |1；同candidate ID |
|clean/generate全active units |覆盖1、需执行者各1；失效归原owner，fresh clean实跑；保留clean保护/断言，禁profile regenerate |
|npm run ci |唯一1、完整覆盖；禁预跑ci:tooling/ci:fast；profile仅补漏测及pack后delivery/readback，禁重复/提前consumer |
|Native/WASM |各profile/lane覆盖1、需build者1；OFSTD整组Native先WASM后，禁matrix逐unit重建 |
| SDK pack/materialize | 各package覆盖1、需执行者1；同digest直传禁重build，陈旧/缺失拒绝或重建 |
| consumer/matrix | 各target/profile覆盖1，禁workspace/deep import |
| security/perf/repro/SBOM/license/export | 各证据集覆盖1含sanitizer；digest去重禁重复 |
| release/baseline/manifest | 1 aggregate＋各profile检查；仅汇总证据禁重build |
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

> 要求：沿现有链路分步实施，各项须独立验收。

逐项MUST执行同文overview/purpose、scope、structuredRules、risks全部合同；fresh/当前身份实跑、原预算/并发不变。

### batchAPreCutoverAudit [A]
- [x] 同migrationRunId三GREEN：receiptCoverageDigestMap及覆盖/行/资源依赖/权限/用例分配/旧面删除账本全cutover-ready。
- [x] 依immutableInputs闭合唯一注册表/规划器。
- [x] 绑定版本/工具链锁及必需平台/消费者/安全/性能/复现/SBOM计划；禁full。
- [x] CUTOVER_READY；缺项退前序。

### batchBBreakingCutover [B]
- [x] 依breakingCutoverWriteSet切v2，含Schema/WASM基线；保留历史文档。
- [x] 更新迁移/changelog/API/示例/版本；旧API缺席allowlist由target decisions机器回读，禁手写漏项。
- [x] 算cutoverDigest；上游失效亦含Generator/C ABI覆盖变化；越界/残留v1公开面阻塞候选。
- [x] CUTOVER_APPLIED绑切换后快照/负向回读；非构建/测试GREEN。

### batchCCleanCandidate [C]
- [x] 现有runner于temp/**隔离精确快照/锁文件/工具链；禁sibling/未受管生成物。
- [x] 绝对OPENFSN_MANAGED_TOOLS_ROOT推导并覆盖唯一工具owner根。
- [x] 核绝对路径/根，仅清候选受管生成/构建/包输出；禁清用户树/他人temp。
- [x] 同run冻结唯一非空candidateInputs，身份字段依immutableInputs/oneOrchestrator；输入变即失效；封装仅hash链追加阶段结果/最终receipt。
- [x] 唯一当前clean候选。

### batchDFinalOrchestration [D]
- [x] 原规划器先核canonical sourceDigestMap/idlDigestMap及双聚合摘要/generationRunId；C头/glue/导出及符号/签名/所有权/授权readback过才生成/编译C++/TS/JS/WASM；禁SDK-first/第二digest alias/放宽fresh。
- [x] check:ofstd-usage紧跟Generator、聚合stale/未授权findings；Plan0036/0003验收写集绑精确行，禁路径豁免。
- [x] pre-build仅DSL/IDL/Generator静态产物；二进制/glue在对应lane成功物化后验证；禁缺旧dist失败或工作树残留补依赖。
- [x] finalPolicy=rerun按policy/final-case-policy重裁并核上游。
- [x] 依去重图及reuse-generated；补full漏测filesystem/logger语义、各profile交付/回读；制品/新回执绑当前候选。
- [x] 当前隔离负例实跑；offline消费者待当前tgz/制品可用才只装受管产物；禁sibling泄漏/提前入full。
- [x] 依去重图另闭合fuzz/权限/凭据脱敏/供应链/ABI/WASM基线；full已覆盖仅回读。
- [x] 汇总及各profile release检查；禁汇总重生成/构建/打包。

### batchEFinalDecision [E]
- [x] exit/结构化结果/制品/版本/入口/回执/digest/旧面缺席全闭合才FINAL_GREEN。
- [ ] 失败阶段永久failed；按owner退Plan0037/0036/0003 定向修复；禁重试/回落/继续后续阶段。
- [ ] failed manifest原路径归档退出默认；修复重取受影响回执/下游绑定、新ID；覆盖未变复用migrationRunId记parentCandidateId/parentManifestDigest，contract/OFSTD/modules/用例分配覆盖变则新run、从最早失效阶段重建；旧候选/receipt/raw不改、唯一current manifest。
- [x] 依scopeBoundary；不授权提交/推送/tag/publish/release。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 顺序/阶段 | 前置 | 出口 |
|---|---|---|
| 1/Batch A | 三层GREEN | CUTOVER_READY |
| 2/Batch B | deletion ledger/registry closure | CUTOVER_APPLIED＋post-cutover source digest |
| 3/Batch C | exact snapshot | clean candidate ID |
| 4/Batch D | immutable candidate manifest | full evidence set |
| 5/Batch E | all structured results | FINAL_GREEN或immutable failed candidate |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

风险MUST依scope/Batch A–E/structuredRules完整合同处置。Plan0036/0003/profile的final full/pack仅本计划负责。污染须candidate sandbox＋source/artifact path readback；子阶段禁调用方漂移owner。漏logger/回落filesystem须fail-fast、禁建candidate。usage gate须Generator后第一项，一次聚合stale/findings，v2精确行集入受管配置。pre-build禁读dist/wasm/**；依artifact-phase-order仅对应WASM lane物化后检查。aggregate仅消费receipts，禁生产stage。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/three-green-prerequisite: cutover前 MUST验证同一digest链的CONTRACT_GREEN、OFSTD_GREEN、MODULES_GREEN; bind=feature/precutover-audit,feature/final-candidate
- policy/post-cutover-only: final candidate MUST在CUTOVER_APPLIED、旧active surface negative和cutoverDigest闭合后创建; bind=feature/breaking-cutover,feature/final-candidate
- policy/one-final-runner: final流程 MUST只扩展并调用现有build:all和npm run ci，禁止第二public runner/registry; bind=feature/final-orchestrator
- policy/stage-once: shared generate/full CI/pack/materialize/evidence stage MUST按candidate digest去重，profile不得隐式重复; bind=feature/final-orchestrator,feature/final-evidence
- policy/profile-closure: ofstd/crypto/filesystem/logger MUST各有显式profile gate，任何缺失或fallback MUST fail-fast; bind=feature/profile-closure,feature/precutover-audit
- policy/candidate-immutable: candidate输入或stage失败后 MUST失效/immutable failed，禁止原地修补或自动重试; bind=feature/final-candidate,feature/final-decision
- policy/early-fail-diagnostics: Generator后高信号低成本usage gate MUST优先执行，stale与未授权findings MUST一次聚合输出; bind=feature/final-orchestrator,feature/final-decision
- policy/artifact-phase-order: pre-build executable contracts MUST不读取WASM/Native二进制，二进制export/glue检查 MUST在对应build lane后执行; bind=feature/final-orchestrator,feature/final-evidence
- policy/tool-owner-binding: candidate MUST从absolute受管temp/tools机械绑定唯一工具所有者根，禁止复制/Junction工具树或信任漂移的source root环境值; bind=feature/final-candidate,feature/final-orchestrator
- policy/cutover-preserves-upstream: breaking cutover MUST只改变deletion ledger允许的旧surface/baseline/export/docs write set，任一contract/Core/vector coverage digest变化 MUST撤销对应上游GREEN; bind=feature/breaking-cutover,feature/final-candidate
- policy/final-case-policy: 唯一npm run ci MUST按复用规则判定rerun：fresh/失效实跑，成功verified reused，其余readback；executed/reused分列、当前绑定实跑；禁profile重full/复制receipt/复计; bind=feature/final-orchestrator,feature/final-evidence
- policy/release-claim-ceiling: FINAL_GREEN未闭合全部required证据不得宣称2.0 release GO，且不自动授权外向动作; bind=feature/final-evidence,feature/final-decision

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/precutover-audit: done: 已验证同一migrationRunId的三层GREEN、deletion ledger和profile closure并签发CUTOVER_READY; type=code; files=tests/migration/v2/candidateMaterializer.mjs; tests=tests/migration/v2/contractReceiptSourceRoot.test.mjs; owner=Codex-main
- feature/profile-closure: done: 四个active profile已有显式build/pack/materialize/release gate且禁止fallback，并由唯一候选实跑确认; type=code; files=scripts/build/build-all.mjs; tests=tests/release/buildAllFoundationStages.test.mjs; owner=Codex-main
- feature/breaking-cutover: done: CUTOVER_READY已签发，三份基础包版本已一次切换到2.0.0，CUTOVER_APPLIED已绑定最终source commit和tree digest; type=code; files=tests/migration/v2/finalCandidateModel.mjs; tests=tests/migration/v2/finalCandidateModel.test.mjs
- feature/final-candidate: done: clean candidate签发模型、输入校验与外置受管工具owner绑定已实现，并冻结候选`ofsl-v2-d3f9c01446cebb7b`; type=code; files=tests/migration/v2/finalCandidateModel.mjs; tests=tests/migration/v2/finalCandidateModel.test.mjs
- feature/final-orchestrator: done: `build:all --candidate-manifest`已按单次candidate DAG完成全量生成、full CI、四profile交付和release readback; type=code; files=scripts/build/build-all.mjs; tests=tests/release/buildAllFoundationStages.test.mjs; owner=Codex-main
- feature/final-evidence: done: 单次闭合full CI、四profile、SDK/consumer/matrix、sanitizer、stress、offline、usage gate和全部release证据; type=code; files=scripts/release/build-audit-report.mjs; tests=tests/build/check-independent-install.mjs; owner=Codex-main
- feature/final-decision: done: `FINAL_GREEN`已按唯一候选签发，候选manifest、final receipt和artifact manifest闭合; type=code; files=tests/migration/v2/finalCandidateDecision.mjs; tests=tests/migration/v2/finalCandidateDecision.test.mjs; owner=Codex-main
- feature/failed-candidate-archive: blocked: 历史failed manifest原始归档缺失且有界恢复无结果，禁止事后重建; type=code; files=tests/migration/v2/finalCandidateModel.mjs; tests=tests/migration/v2/finalCandidateModel.test.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### closeout-batch-52516b81df514712 [本批验收记录]

- test/closeout-52516b81df514712: pass: verified AcceptanceProofV1; receiptId=sha256:52516b81df51471204fffec4f6c0c0d20a79e99f5a0aef2074ef6bd6aaee773d; receiptRef=.openfsn/aiaudit/TrustLoop/AcceptanceCloseoutReceipts/52516b81df51471204fffec4f6c0c0d20a79e99f5a0aef2074ef6bd6aaee773d.json; proofHash=sha256:ec98586a3dc601286f7d12c94dcba8993d9ed8baf3788c62d4d6861df4c0be73; proofRef=.openfsn/aiaudit/TrustLoop/AcceptanceProofs/ec98586a3dc601286f7d12c94dcba8993d9ed8baf3788c62d4d6861df4c0be73.json; commandId=ofsl.install-smoke-logger; commandSpecHash=sha256:fe428ad0939641af7555eb43a21c7efda42d6fe70b25c1f335e4cf36312e3bbc; scope=changed-set; tests=tests/build/check-independent-install.mjs; covers=policy/three-green-prerequisite,policy/post-cutover-only; reviewed=proof-verifier; datetime=2026-10-17T04:47:54.600Z
- test/closeout-0025ad87b5e4d027: pass: verified AcceptanceProofV1; receiptId=sha256:0025ad87b5e4d0277dd380284c5c062970c9b46f348f28fb9f7c95cdd9d97129; receiptRef=.openfsn/aiaudit/TrustLoop/AcceptanceCloseoutReceipts/0025ad87b5e4d0277dd380284c5c062970c9b46f348f28fb9f7c95cdd9d97129.json; proofHash=sha256:2426c986a68afaa6847a3566a55dca42af2f56535677f2f295caf309a134f70e; proofRef=.openfsn/aiaudit/TrustLoop/AcceptanceProofs/2426c986a68afaa6847a3566a55dca42af2f56535677f2f295caf309a134f70e.json; commandId=ofsl.install-smoke-filesystem; commandSpecHash=sha256:5849c96203c0fa4f882f4f84839def211ba4333b1f3e6a4ceadd3e0c9be2b4fc; scope=changed-set; tests=tests/build/check-independent-install.mjs; covers=policy/three-green-prerequisite,policy/post-cutover-only; reviewed=proof-verifier; datetime=2026-10-17T04:47:44.336Z

### closeout-batch-bc933985e72a9182 [本批验收记录]

- test/closeout-bc933985e72a9182: pass: verified AcceptanceProofV1; receiptId=sha256:bc933985e72a9182e80231610e6e8e873ef10f5575863f5d924fb3815a6f962e; receiptRef=.openfsn/aiaudit/TrustLoop/AcceptanceCloseoutReceipts/bc933985e72a9182e80231610e6e8e873ef10f5575863f5d924fb3815a6f962e.json; proofHash=sha256:4755106959f452376144785a906f99b81fe2b1d4e757975646eb3e678ad776b9; proofRef=.openfsn/aiaudit/TrustLoop/AcceptanceProofs/4755106959f452376144785a906f99b81fe2b1d4e757975646eb3e678ad776b9.json; commandId=ofsl.install-smoke-ofstd; commandSpecHash=sha256:c74d165acd284940e595c141fdb2cb8cc4d61c1dca6239d3bcb7ba43525f8443; scope=changed-set; tests=tests/build/check-independent-install.mjs; covers=policy/three-green-prerequisite,policy/post-cutover-only; reviewed=proof-verifier; datetime=2026-10-17T04:47:32.851Z
- test/closeout-b5a19a65bbc57309: pass: verified AcceptanceProofV1; receiptId=sha256:b5a19a65bbc573093d341632c873fa98fb01f0068e72d0da67347f6a7ab58673; receiptRef=.openfsn/aiaudit/TrustLoop/AcceptanceCloseoutReceipts/b5a19a65bbc573093d341632c873fa98fb01f0068e72d0da67347f6a7ab58673.json; proofHash=sha256:ea60b38fb0a4582166da51e4965edd066f47bdde182368970234d29807944d9c; proofRef=.openfsn/aiaudit/TrustLoop/AcceptanceProofs/ea60b38fb0a4582166da51e4965edd066f47bdde182368970234d29807944d9c.json; commandId=ofsl.install-smoke-crypto; commandSpecHash=sha256:ca96620875059d076d910342af106707e52a24a4abf19529182468d4fa06ed24; scope=changed-set; tests=tests/build/check-independent-install.mjs; covers=policy/three-green-prerequisite,policy/post-cutover-only; reviewed=proof-verifier; datetime=2026-10-17T04:47:16.664Z

### closeout-batch-65e6fd589a0c2154 [本批验收记录]

- test/closeout-65e6fd589a0c2154: pass: verified AcceptanceProofV1; receiptId=sha256:65e6fd589a0c215456a38db1a8810accbe852ab15d37d843d2450396b2665ca4; receiptRef=.openfsn/aiaudit/TrustLoop/AcceptanceCloseoutReceipts/65e6fd589a0c215456a38db1a8810accbe852ab15d37d843d2450396b2665ca4.json; proofHash=sha256:5a3ef61fc60d38e52d9c79e136e6e1d175eee5fa0a01f02e65ccd7eb03b63536; proofRef=.openfsn/aiaudit/TrustLoop/AcceptanceProofs/5a3ef61fc60d38e52d9c79e136e6e1d175eee5fa0a01f02e65ccd7eb03b63536.json; commandId=ofsl.plan0038-models; commandSpecHash=sha256:3f604cb4d6d6bd2108036073dad37ce39fc1a645fd50642cce91dc14c249afca; scope=changed-set; tests=tests/migration/v2/contractReceiptSourceRoot.test.mjs,tests/release/buildAllFoundationStages.test.mjs,tests/migration/v2/finalCandidateModel.test.mjs,tests/migration/v2/finalCandidateDecision.test.mjs; covers=policy/three-green-prerequisite,policy/post-cutover-only; reviewed=proof-verifier; datetime=2026-10-17T04:46:50.970Z

### previous-acceptance-records [先前验收记录]

- test/current-focused-exact-file-references: pass: 分次focused，按tests顺序2/2、25/25、9/9、9/9；原件temp/p42-resume-cases-20261017/（contract-source-size-green.log、current-receipt-model-final.log、final-reader-stable.log）及temp/p42-resume-plan0038-planner-check-20261017/。仅补模型/入口精确tests引用，非原整批一次全绿；旧done/FINAL/原记录保留。本轮full/四profile/新Source/A/B另验。; tests=tests/migration/v2/contractReceiptSourceRoot.test.mjs,tests/release/buildAllFoundationStages.test.mjs,tests/migration/v2/finalCandidateModel.test.mjs,tests/migration/v2/finalCandidateDecision.test.mjs; covers=policy/three-green-prerequisite,policy/profile-closure,policy/one-final-runner,policy/release-claim-ceiling; reviewed=main-agent+subagent-focused-check; datetime=2026-10-17T00:14:28Z
- test/final-evidence-historical-install-entry-trace: pass: 只读核历史安装入口：已提交2c957121的candidate manifest finalEvidence.buildReportDigest=3aaaa72ffd4ae3e7f8bf96a62c5b0c9b1074e01f19514b29913c2e146cb54c8c，按旧Source canonical算法与原32-stage报告一致；四profile artifact:install-smoke passed。旧Source34f5e35fa276bb7adffa6db08d68131aea32f768实跑tests入口加--version 2.0.0 --module <profile>。仅校正历史tests引用，旧FINAL/原记录不动；原offline仍foundation stage readback。本轮fresh/offline/新Source/A/B/release未因此通过。; tests=tests/build/check-independent-install.mjs; covers=policy/profile-closure,policy/release-claim-ceiling; reviewed=main-agent+subagent-historical-binding-review; datetime=2026-10-17T00:11:05Z
### latestCandidateFinal [最新候选最终验收]

- test/failed-candidate-archive-readback: blocked: `reports/migrations/v2/candidates/**`不存在；Git可达历史及不可达对象有界核对未找到failed manifest原始字节，仅余Plan中的ID/digest。当前`FINAL_GREEN`不受影响，但历史失败归档不得标完成或事后伪造; covers=policy/candidate-immutable,policy/release-claim-ceiling; reviewed=main-agent; datetime=2026-08-29T07:55:32+08:00
- test/final-green-ofsl-v2-d3f9c01446cebb7b: pass: 当前checkout已创建并冻结最终候选`ofsl-v2-d3f9c01446cebb7b`，sourceCommit=`34f5e35fa276bb7adffa6db08d68131aea32f768`，sourceTree=`c222986368da92d1e1bd6ceebe3deda4def7e1f1783129e33751d255728498f0`；唯一主线命令`npm run build:all -- -- --version 2.0.0 --candidate-manifest reports/migrations/v2/candidate-manifest.json` exit 0，完成candidate preflight、clean generate、full `npm run ci`、`crypto/filesystem/logger/ofstd`四profile build/pack/materialize/consumer/matrix/release readback，其中`ofstd` release gate闭合schema/compiler/generator/registry/baseline/native/wasm/crosslang/active-sdk/coverage/sanitizer/stress/offline/usage-gate/release-commit-binding。随后`node tests/migration/v2/runFinalCandidate.mjs --finalize-green` exit 0，签发`FINAL_GREEN`，manifestDigest=`09eb71d5f3bfbc1cb6f2026cd5c25d4d53bc272aaa2fba18a4d90afb2137609b`，finalReceiptDigest=`c6d11c332d39427316b869e8572eac7f5140a8866164db6d67f14a657b63a28f`，stageCount=32，artifactCount=1369；本记录不自动授权push/tag/publish/release; tests=tests/build,tests/release,tests/sdk,tests/migration/v2,tests/runtime,tests/ofstd/wasm; covers=policy/one-final-runner,policy/stage-once,policy/profile-closure,policy/candidate-immutable,policy/artifact-phase-order,policy/tool-owner-binding,policy/release-claim-ceiling; reviewed=main-agent+subagent-Descartes+subagent-Volta+subagent-Pascal; datetime=2026-08-28T23:15:04+08:00

- test/current-ofstd-v2-browser-surface: pass: 最终候选在`profile:ofstd:check:release`暴露OFSTD WASM browser receipt缺失full-vector覆盖，随后又暴露单独`foundation` projection被OFSTD package facade污染；现由唯一SDK物化owner补齐V2 owner分片到`ts/src`、`ts/dist`和`js`三面，Foundation V2模板恢复为只发射`SecureRandom.fill`，OFSTD pack只在临时package层追加绑定`_ofsn_abi_get`/`_ofsn_random_fill`等portable符号的根facade并在打包后恢复standalone projection，browser gate改为从raw WASM构造测试facade而不依赖materialized foundation旧导出，scoped materialize跳过不完整的非当前兄弟模块但保持当前模块fail-fast且不把stale兄弟文件写入`manifest.files`。focused测试`node --test tests/sdk/materialize-delivery-scope.test.mjs tests/release/ofstdPackageAssembly.test.mjs tests/browser/checkOfstdWasmChromium.test.mjs`、`node --test tests/sdk/v2OwnerPartsDelivery.test.mjs`、`node tests/executable-contracts/checkOfstdFoundationProjection.mjs`均exit 0；Chromium/Firefox/WebKit三引擎OFSTD full-vector均exit 0，coverage=`foundation=10/vectorCorpus=102/collections=14/execution=10/total=136/multiWasmIsolation=11/skipped=0`。本记录只闭合当前阻塞修复，旧candidate仍不可复用，需重新绑定source并执行唯一final runner后才可判断`FINAL_GREEN`; covers=policy/candidate-immutable,policy/stage-once,policy/release-claim-ceiling; reviewed=main-agent+subagent-Volta+subagent-Pascal; datetime=2026-08-28T22:18:35+08:00

- test/current-cutover-applied: pass: 当前checkout已签发`CUTOVER_APPLIED`并冻结candidate `ofsl-v2-75703d6cc3b3d91e`，sourceCommit=`f26395629841b3126dbda4dd1a43d086b542fd7e`，sourceTree=`a1a09f57d09cd24471b2cd2c8106503309e9f9126a1a34d24a4f1773d2ae0f42`，manifestDigest=`06984e4c95141e3cbf3e3d5e40858c117396009016a4c6b44b9d614b27b6a7d4`；未运行唯一`build:all --candidate-manifest`，不得声明`FINAL_GREEN`; covers=policy/post-cutover-only,policy/candidate-immutable,policy/release-claim-ceiling; reviewed=main-agent; datetime=2026-08-28T18:35:16+08:00
- test/current-ofstd-sanitizer-stress-gates: pass: 当前checkout已按主线阻塞批次修复OFSTD sanitizer/stress门禁的V2迁移缺口：C++ SDK resource依赖改为模块级owner token、Synchronization destroy避免TSan heap-use-after-free、fuzz/sanitizer/stress/lifecycle source closure补齐，atomic/synchronization lifecycle迁到V2 C API；`tests/ofstd/stress/check-stress.mjs` exit 0，`tests/ofstd/sanitizer/check-sanitizers.mjs` exit 0，`check:generator-template-contracts` exit 0，`node --check`覆盖本批脚本。未创建新candidate，浏览器三引擎正式receipt仍受本机Playwright managed payload缺失阻塞，当前不得声明`FINAL_GREEN`; covers=policy/candidate-immutable,policy/stage-once,policy/early-fail-diagnostics,policy/release-claim-ceiling; reviewed=main-agent; datetime=2026-08-28T18:26:26+08:00
- test/candidate-ofstd-release-gate-readback-repair: pass: D8候选`ofsl-v2-0561c43d3f31e3e9`仅在最终`profile:ofstd:check:release`失败，已按主线阻塞批次修复V2版本硬编码、candidate usage/audit readback、同候选兄弟profile包manifest误报、native复用构建checker参数与Emscripten `free`辅助导出误报；focused语法9/9、WASM/compat 36/36、SDK/offline/build/manifest 56 pass + 1 skip。未创建新candidate，sanitizer/stress/三浏览器正式receipt仍待clean source重跑确认; covers=policy/candidate-immutable,policy/stage-once,policy/release-claim-ceiling; reviewed=main-agent; datetime=2026-08-28T14:55:00+08:00
- test/current-ofstd-package-foundation-entry: pass: 当前`edb90981` checkout可复现`@openfsn/ofstd`主入口缺少`Foundation`命名导出；现由OFSTD assembly追加package-level V2 `Foundation` facade，调用当前`_ofsn_abi_get`，并在assembly后重新编译同一TS包。focused测试16/16、`build-sdk --module ofstd`、OFSTD定向pack和隔离offline install smoke均exit 0；`@openfsn/ofstd`仍只含OFSTD 11 units，主入口与`./wasm`同时存在且未混入`crypto/filesystem/logger`。本批次未创建candidate、未运行`build:all`或full CI，最终候选仍需主流程按唯一runner创建; covers=policy/profile-closure,policy/artifact-phase-order,policy/release-claim-ceiling; reviewed=subagent-H; datetime=2026-08-28T13:17:42+08:00
- test/candidate-ofstd-package-wasm-export: fail: D3 候选`ofsl-v2-d4e4d28312eaf87f`在`profile:ofstd:artifact:install-smoke`因`@openfsn/ofstd`缺少`./wasm` export失败；现将OFSTD assembly的V2 package metadata补齐为`./wasm -> ./foundation.wasm.js`，并加入`foundation.wasm`、WASM glue与`units/`，不放开旧路径或混入`crypto/filesystem/logger`。focused release/package测试33/33通过，最小pack产出`@openfsn/ofstd@2.0.0`共66个文件；独立安装 smoke 越过`./wasm`后继续暴露现有主入口缺少`Foundation`命名导出，故本批次只闭合本项修复，候选仍immutable failed、不得复用，不创建新candidate。; covers=policy/candidate-immutable,policy/profile-closure,policy/release-claim-ceiling; reviewed=subagent-G; datetime=2026-08-28T12:57:56+08:00
- test/candidate-ofstd-consumer-manifest-boundary: pass: D2 候选`ofsl-v2-3223138e0e2c057c`唯一失败为`profile:ofstd:test:ofstd-consumer`，fresh consumer manifest 将已物化的`crypto/filesystem/logger`混入，实际14个unit而`modules.json`的`ofstd` composition要求11个；根因是scoped materialize为保留兄弟模块而将`listMaterializedModuleNames()`直接交给consumer manifest。现改为composition使用本次`activeModuleNames`，独立profile保留原兄弟物化集合；focused测试16/16、14→11无写盘readback和`git diff --check`通过。D2候选保持immutable failed、不得复用，需主流程创建新candidate；本轮未运行full CI、`build:all`或新candidate。; covers=policy/candidate-immutable,policy/profile-closure; reviewed=subagent-F; datetime=2026-08-28T12:06:37+08:00
- test/candidate-logger-artifact-manifest-schema: fail: 候选`ofsl-v2-039a70e8f3c737bc`（manifest=`6323d54920fae7beac257905f53a97396d4cc144f721ace1ec47f6cc97b02e02`）的full CI、crypto/filesystem与logger前序交付阶段通过，唯一失败为`profile:logger:check:release`；`artifact_manifest.module=logger`被旧schema枚举拒绝。live registry与`build-manifest`生成逻辑均确认logger为合法active profile，已将`logger`增补至artifact manifest顶层枚举并保留非法值拒绝；focused测试4/4、`validate:schema`、失败候选manifest readback均exit 0。该候选仍immutable failed、不得复用，待主流程创建新candidate；未运行full CI、`build:all`或新candidate。; covers=policy/candidate-immutable,policy/profile-closure,policy/release-claim-ceiling; reviewed=subagent-E; datetime=2026-08-28T11:09:22+08:00
- test/candidate-filesystem-release-coverage-sanitizer: fail: `ofsl-v2-4debf6f2b4dabe5b`候选的full CI、crypto gates、filesystem matrix/package与实际Chrome package gate均通过，唯一失败范围为filesystem release专用coverage/sanitizer夹具；该候选manifest=`34f6b7cc26047c8bbd079af61167fcbd6988a243329cc91d8d89019c5911f1ed`、cutover receipt=`e7b2e4dda7947a627fd2a435c46182793c307226047ec4e9e278ed1f5079d70c`，必须immutable failed且不得复用；filesystem真实matrix保持72/72，不归因于功能实现; covers=policy/candidate-immutable,policy/artifact-phase-order,policy/release-claim-ceiling; reviewed=main-agent; datetime=2026-08-28T10:07:11+08:00

### currentCandidateInputBinding [当前候选输入绑定]

- test/current-filesystem-release-focused: pass: A/B已完成filesystem release专用coverage/sanitizer focused GREEN；TypeScript/WASM覆盖率行97.31%、分支69.09%，C++ Core覆盖率行85.27%、分支75.52%，ASAN/UBSAN/LSan均exit 0且无报告；相关最小Node测试5/5通过。变更未触碰Generator/contract/modules sourceCoverage protected input，未重签modules receipt，当前receipt链保持`CONTRACT_GREEN/r2→OFSTD_GREEN/r3→MODULES_GREEN/r4→CUTOVER_READY`; covers=policy/candidate-immutable,policy/early-fail-diagnostics,policy/stage-once; reviewed=main-agent; datetime=2026-08-28T10:07:11+08:00
- test/current-downstream-reissue: pass: CMake/release修复未改变Generator run或canonical contract test evidence，protected restart模型按规则拒绝伪造新r1；现从原r2重签下游，OFSTD r3前三阶段readback且Bindings实跑99666ms GREEN，modules r4在22560ms GREEN，并重新签发CUTOVER_READY; covers=policy/three-green-prerequisite,policy/stage-once,policy/profile-closure,policy/candidate-immutable; reviewed=main-agent; datetime=2026-08-28T08:39:43+08:00
- test/candidate-single-module-build-tree-collision: fail: ofsl-v2-d04c1a4c077b9d75的full CI在816.6秒内GREEN且真实Chrome通过，随后crypto release发现通用wasm构建树已被Execution重新配置，导致Botan静态库消失；现将单模块Native/WASM构建树按module隔离并保留旧路径兼容读取，聚焦回归28/28且Crypto WASM与Emscripten ASAN+UBSAN实测通过; covers=policy/stage-once,policy/one-final-runner,policy/early-fail-diagnostics; reviewed=main-agent; datetime=2026-08-28T08:26:46+08:00
- test/current-protected-restart: pass: Generator active14产物与freshness evidence已按受保护输入变化重新物化，新链严格重建r1→r2并以同一migrationRunId闭合OFSTD r3和modules r4；OFSTD首次执行303185ms，随后同输入四阶段readback为23ms，modules门禁16329ms，CUTOVER_READY已签发；尚未创建clean candidate或声明FINAL_GREEN; covers=policy/three-green-prerequisite,policy/stage-once,policy/profile-closure,policy/candidate-immutable; reviewed=main-agent; datetime=2026-08-28T08:11:00+08:00
- test/candidate-release-gate-repair: pass: 879542fd候选full CI在891.1秒内GREEN后，release暴露V1 baseline误用、重复生成、LLVM/Emscripten路径误判及coverage分母漂移；现已用candidate stage ledger/readback闭合，TS/WASM coverage=80.08%/75.5%，C++ Core coverage=87.92%/70.11%，Emscripten ASAN+UBSAN零报告，release/runtime focused 77/77与crypto Native 3/3通过；该脏候选仅作诊断，仍待新clean candidate正式验收; covers=policy/candidate-immutable,policy/early-fail-diagnostics,policy/stage-once,policy/one-final-runner; reviewed=main-agent; datetime=2026-08-28T08:10:00+08:00
- test/candidate-derived-dirty-state: fail: 94f6f68c的release直到昂贵门禁末尾才会把受管candidate manifest/生成制品误判为source dirty；现改为preflight先绑定HEAD与source commit，再逐stage登记精确派生路径，源码/配置漂移即时阻断，focused 49/49; covers=policy/candidate-immutable,policy/early-fail-diagnostics,policy/stage-once; reviewed=main-agent; datetime=2026-08-28T07:45:00+08:00

### currentCandidateFailures [当前候选失败记录]

- test/candidate-release-build-reuse: fail: 94f6f68c full CI 808.0秒GREEN后，crypto release再次启动Botan WASM冷编译；已将同一DAG验证令牌扩展到release，Native/WASM仍实跑语义和receipt readback，仅移除重复编译，focused 47/47; covers=policy/stage-once,policy/one-final-runner,policy/early-fail-diagnostics; reviewed=main-agent; datetime=2026-08-28T07:20:00+08:00
- test/candidate-browser-package-surface: fail: e84ea4a6 full 897.8秒GREEN后发现旧Crypto.create及tgz漏装WASM；已改SHA256 owner并经真实Chrome通过; covers=policy/artifact-phase-order,policy/candidate-immutable; reviewed=main-agent; datetime=2026-08-28T05:38:00+08:00
- test/candidate-native-cold-build-budget: fail: 00cf02ae Botan冷构建被300秒误杀；已改独立900秒可配置预算，focused 6/6; covers=policy/early-fail-diagnostics,policy/stage-once; reviewed=main-agent; datetime=2026-08-28T05:10:00+08:00
- test/candidate-pack-build-reuse: fail: bc8291dd full GREEN后pack重复Native；已加DAG复用令牌，focused 36/36; covers=policy/stage-once,policy/candidate-immutable; reviewed=main-agent; datetime=2026-08-28T04:08:00+08:00
- test/candidate-toolchain-preflight: fail: 9223d871缺TypeScript环境；工具校验已前移，focused 11/11; covers=policy/tool-owner-binding,policy/early-fail-diagnostics; reviewed=main-agent; datetime=2026-08-28T03:36:00+08:00
- test/candidate-consumer-phase-order: fail: aa08d67b在pack前运行consumer；已移到materialize后; covers=policy/artifact-phase-order,policy/candidate-immutable; reviewed=main-agent; datetime=2026-08-28T02:51:09+08:00
- test/candidate-ofstd-build-reuse: fail: f8811e38 matrix耗时1225.8秒；整组复用后92.8秒; covers=policy/stage-once,policy/early-fail-diagnostics; reviewed=main-agent; datetime=2026-08-28T02:27:09+08:00
- test/candidate-foundation-version-current: fail: 9fe26ca2误用V1向量；已前置版本检查; covers=policy/stage-once,policy/candidate-immutable; reviewed=main-agent; datetime=2026-08-28T01:44:51+08:00
- test/prerequisite-green: pass: CONTRACT_GREEN/OFSTD_GREEN/MODULES_GREEN已由同一migrationRunId与r4 manifest闭合，CUTOVER_READY已签发; covers=policy/three-green-prerequisite,policy/profile-closure; reviewed=main-agent; datetime=2026-08-27T23:58:01+08:00
- test/final-green: blocked: 尚未执行唯一final runner和全量证据; covers=policy/one-final-runner,policy/stage-once,policy/release-claim-ceiling; reviewed=pending; datetime=2026-08-23T19:32:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

closeout

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前命令的可信验收证据已验证并完成收口。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

AcceptanceProofV1 已逐项通过 freshness 校验；commandIds=ofsl.plan0038-models,ofsl.install-smoke-crypto,ofsl.install-smoke-ofstd,ofsl.install-smoke-filesystem,ofsl.install-smoke-logger。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.35 | 2026-10-17 | 保留历史事实并压缩重复合同；本轮官方模型/四profile proof待取证，产品验收见Plan0042。
- 1.34 | 2026-10-17 | 汇总1.31–1.33容量修订与owner/tests精确关联；保留历史done/FINAL，记录本轮full失败及Crypto定向修复，当前Source/A/B仍待验。
- 1.30 | 2026-10-17 | 仅I0合同补充；Spec/RFC未闭，未测产品。
- 1.29 | 2026-08-29 | 按现有receipt补齐成功路径checklist，并记录历史failed manifest原始归档缺失；保持本地`FINAL_GREEN`与正式release声明上限分离。
- 1.28 | 2026-08-28 | 记录唯一最终候选`ofsl-v2-d3f9c01446cebb7b`通过`build:all --candidate-manifest`并签发`FINAL_GREEN`。
- 1.27 | 2026-08-28 | 修正OFSTD V2 browser surface修复记录：Foundation模板只保留unit projection，package facade归属OFSTD assembly，并补记scoped materialize兄弟模块边界。
- 1.26 | 2026-08-28 | 记录OFSTD V2 browser surface修复与三浏览器GREEN。
- 1.25 | 2026-08-28 | OFSTD gates GREEN并签发CUTOVER_APPLIED。
- 1.24 | 2026-08-28 | 记录OFSTD主入口Foundation命名导出阻塞修复、定向pack与隔离offline smoke GREEN；候选仍待主流程唯一runner。
- 1.22 | 2026-08-28 | 记录logger schema阻塞、最小修复与候选不可复用。
- 1.21 | 2026-08-28 | 记录filesystem release专用coverage/sanitizer阻塞候选的immutable失败、A/B focused GREEN与protected receipt不重签结论。
- 1.20 | 2026-08-28 | 记录Generator/contract输入未变时禁止伪造protected restart，并从原r2重签OFSTD r3、modules r4与CUTOVER_READY。

1.31 | 2026-10-17 | 精确关联原 owner/test；保留历史 done，当前 I1–I3 与新候选验收待闭。
