---
id: ofsl-language-plan-0002-v2-unified-translation
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: language
version: "1.9"
datetime: "2026-12-26T09:05:00+08:00"
---

# title [language v2 统一翻译与外部回调开发测试验收及双宿主回归方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本方案统一 language v2 的跨语言翻译入口、异步回调和词典存储合同，并规定治理、实现及双宿主测试验收路径。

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

[language 模块概览](./0001-language-overview.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

把language升级为跨语言一致、自然语言驱动的国际化基础库。对外只提供trans/transAsync两个翻译入口，统一接受字符串、数组及嵌套JSON；回调和词典存储可注入。本文是唯一开发执行计划，两份子规格分别拥有字段级合同。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

历史 2026-09-10 启动基线为 `e40803c6786390e0e13b9f0ae0e74d44b352154f`；经 2026-12-26 实时源码核验，**当前 `ofsl/dsl/modules/language/language.ofsl.ts` 与 `cpp/core/language/`（`language_core.h`/`language_core.cpp`）已是 v2.0 `create`/`configure`/`trans`（`transAsync`）/`destroy`（`dispose`）实现（不再是旧 `registerMessages`/`setLocaleState` 接口）**。当前真实缺口为 `tests/modules/language/vectors/smoke.json` 仍残留旧 Phase1 向量及无状态 `@ofsl.thread_safe false` 注解。据此衔接 [Plan0015](../../_cross-module/plan/0015-ofsl-v2-23-format-intl-and-attestation-plan.md) 与已 `accepted` 的 [RFC-0060](../../rfc/RFC-0060-intl-zero-icu4c-and-hw-l4-attestation.md) / [RFC-0024](../../rfc/RFC-0024-language-v2-unified-translation-and-deferred-callback.md)，登记于 `v2.23` Wave 1B 刷新 `tests/modules/language/vectors/smoke.json` 对齐 v2.0 入口、清理无状态注解并正式晋升 `@openfsn/ofsl-language` 进入 `activeProfiles`；Commons 桥接仍仅作只读参考。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

主代理负责范围、集成和最终证据；子代理分别负责可隔离的Core、通用链/SDK、统一测试和独立审查。开发者通过生成SDK配置外部处理和词典读写回调；实施者必须以当前checkout的命令、路径、registry和receipt为准。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本次仅修订draft计划/规格和导航记录，不实现代码、不改registry/DSL/ABI、不安装工具、不修改Commons或`packages/docs` Junction，不发布；该限制只约束本次文档修订轮，不得被解释为永久禁止后续实现。后续实现必须先通过治理批准`G0-D`，再完成批准后的通用链探针`G0-T`；用户确认的产品行为不等同维护者接受RFC。所有目标合同继续标为pending，未有当前源码、测试、候选或消费receipt不得宣称已交付。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 类别 | 当前入口与边界 |
|---|---|
| 合同 | [spec0001](../spec/0001-language-v2-data-and-selection-contract.md)负责数据/选择；[spec0002](../spec/0002-language-v2-callback-and-catalog-contract.md)负责回调/词典；两者是唯一字段级SSOT |
| 契约链 | `ofsl/dsl/modules/language/`→`ofsl/ir/language/`→`ofsl/idl/language/`→`ofsl/registry/`，DSL唯一书写源，禁止手改IR/IDL |
| G0-D 决策 | [RFC-0024](../../rfc/RFC-0024-language-v2-unified-translation-and-deferred-callback.md) 已 accepted（`v2.23` [RFC-0060](../../rfc/RFC-0060-intl-zero-icu4c-and-hw-l4-attestation.md) 免重审确认晋升 `activeProfiles`），A=CallbackScope+causal token 与冻结表完成 |
| C API/Core | 当前C头为`cpp/c_api/ofsn_language.h`，`cpp/core/language/` 已是 v2.0 `create`/`configure`/`trans`/`destroy` 实现；`dist/cpp/language/`是生成物 |
| 通用链 | `generator/`、`scripts/{compiler,generator,build,sdk}/`、`packages/ofsl-runtime/`；禁止language专用runner或TS语义实现 |
| 验收 | `v2.23` 已刷新 `tests/modules/language/vectors/smoke.json` 对齐 v2.0 入口、清零无状态 `thread_safe false` 并晋升 `activeProfiles`，通过 `test:language-core-v2` / `test:language-generated-core-anchors-v2` 与 WASM 端到端验收 |
| 外部消费 | `OpenFSN-Commons/packages/language`只读参考，跨仓修改另行授权 |

### governanceGate [G0 前置治理]

- [x] **G0-D 治理批准**：OFSL-maintainer 已接受 RFC-0024 并明确选择 A=CallbackScope+causal token；accepted 仅放行 G0-T，不能代替实现、测试、消费或 release 证据。
- [x] **G0-D 冻结表**：RFC-0024 已冻结管理面 `create/configure/dispose`、catalog 注入、`pendingWrites`、业务 options、实例 limits、调度配置、TS/C++/C ABI 映射、权限、错误、预算、所有权、v2.1 存储幂等及 A 重入规则。
- [ ] **G0-T 通用链探针**：仅在 G0-D accepted 后，复用 callback owner/release、operation poll/take/cancel/destroy 与通用 canonical JSON bytes，完成最小 TS/WASM 与 C++/Native probe，形成方法→IDL→C ABI→SDK 映射、所有权、负例和退出码证据。两条 lane 均 required；skip、环境缺失、超时或未验证均为 blocked。G0-T 只证明公共机制可复用，不实现 language 业务语义。
- [x] **G0-D 接口/版本/预算**：`json_value` logical kind、deferred completion 元数据扩展、DSL 版本派生、release-version 匹配、预算、错误、权限及 allocator 迁移已由 accepted RFC-0024 冻结；language 不得独立删除旧 runtime ABI。
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

G0-D治理批准和G0-T通用链探针未完成前，不进入language v2公共实现。

### versionTwo [v2.0.0 开发批次]
- [ ] G0-D/G0-T通过后先补旧Core失败回归和新合同负例，确认失败可定位，再完成一批内聚实现；允许红→绿开发，冻结代码后才统一跑完整门禁。
- [ ] 修改DSL并复用`DSL→Compiler→VerifyIRPass→IDL→Generator→C ABI/SDK→同一Core→Native/WASM`；生成SDK只接线，Core拥有递归、规则、回退、缓存和结果校验。
- [ ] 更新language registry的Core binding、profile和matrix声明；不扩大全局activeProfiles。显式profile复用`build:profiles`，缺失字段先修注册表/通用链。
- [ ] 新增合同、生命周期、预算和双宿主向量；fake回调不接外网。v2.0只承诺内存词典，未支持load/save必须显式报错。
- [ ] 新增`examples/language-v2/cpp/main.cpp`、CMakeLists和`examples/language-v2/ts/src/case.ts`，只消费正式包/头文件，不import仓库源码或现场编译Core。

### testRegistry [测试注册表]

| caseId | spec条款 | 入口 | 输入/期望 | lane / required |
|---|---|---|---|---|
| `smoke-set-locale` | 旧Phase1；spec0001 `entrySemantics` | `tests/modules/language/vectors/smoke.json`→`tests/framework/matrix-runner.mjs` | `setLocaleState(en,en-US)`→空bytes | wasm、cpp / 是 |
| `smoke-register-messages` | 旧Phase1；spec0001 `optionsAndIdentity` | 同上 | 注册`en:{greet:"Hello :name"}`→空bytes | wasm、cpp / 是 |
| `smoke-trans-params` | spec0001 `entrySemantics` | 同上 | `greet,{name:"World"}`→`Hello World` | wasm、cpp / 是 |
| `smoke-trans-key-not-found` | spec0001 `errorsAndVectors` | 同上 | `missing,{}`→`OFSN_LANGUAGE_ERR_KEY_NOT_FOUND` | wasm、cpp / 是 |

现有4条smoke仅作旧行为oracle；v2替换旧接口时把语义迁移到新入口，不要求重建旧ABI或shim。v2逐条登记caseId/条款/入口/输入与期望/lane/required；计数取真实报告，tier1缺失或skip为blocked。

### versionNext [v2.1.0 累计扩展]
- [ ] 仅在v2.0统一测试、独立验收、包消费和本地提交闭合后启动；实现load/save、revision冲突、operationId幂等、dirty恢复和实例重建持久化，并重跑v2.0矩阵。

### acceptance [冻结后验收]
- [ ] 冻结后运行focused合同/生命周期、Compiler/Generator/schema/registry、Native/WASM同向量matrix、profile build/pack/materialize和双source-free consumer；未跑required lane不计pass。
- [ ] unifiedTesting必须检查零污染、完整JSON、去重/释放、配置代际、存储幂等、预算压力与部分失败；独立审计P0/P1=0且由主代理复核。
- [ ] 每版绑定新candidate、source HEAD/tree/hash、工具版本、命令、双生成摘要、manifest、matrix和consumer receipts；失败候选冻结，保护dirty状态，不重签或拼接证据。分别记录DATA、CALLBACK、STORAGE（仅v2.1）、MODULE、CHAIN、CONSUMER、DOC_AUDIT、FORMAL_RELEASE；各项用pass/fail/blocked/pending，不混用文档与运行结论。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 版本 | 完成条件 |
|---|---|---|
| 文档修订 | 1.1 | 受管诊断、独立复核、定向审计 |
| G0-D | 2.0.0前置 | RFC/冻结表与维护者批准 |
| G0-T | 2.0.0前置 | 批准后的通用链双宿主验证 |
| 开发→验收 | 2.0.0 | 统一入口、内存词典、回调与双宿主包 |
| 累计开发→验收 | 2.1.0 | 2.0.0闭合后增加load/save恢复 |
| 正式发布 | 未定 | 独立多平台证据与授权 |

### commandMatrix [执行命令与证据]
以下在仓库根执行；2.1.0替换所有版本号并创建新candidate。拟新增测试、language profile及manifest接入完成前，相关命令不代表可通过。

- v2.0 focused：`node --test tests/modules/language/contract.test.mjs tests/modules/language/lifecycle.test.mjs`；v2.1追加`tests/modules/language/catalog.test.mjs`。
- 全suite矩阵：`npm run test:matrix -- language`。注册requiredEvidenceRows后追加`--evidence-file <本候选已存在的证据JSON> --final-aggregate`；evidence-file是读回输入，不是报告输出参数，禁止allow-blocked-evidence。
- profile：`npm run build:profiles -- --profile language --release-version 2.0.0`。
- pack：`npm run pack:sdk -- --module language --release-version 2.0.0`。
- materialize：`npm run materialize:sdk -- --module language --release-version 2.0.0 --skip-build`；读回`dist/sdk/manifest.json`、consumer manifest、tgz身份/版本/入口。
- artifact manifest：`node scripts/release/build-manifest.mjs 2.0.0 --module=language`；当前支持集不含language，必须先接入通用期望清单，禁止伪造manifest。
- C++：`node scripts/examples/run-source-free-cpp-module.mjs --module language --release-version 2.0.0 --artifact-manifest <本候选manifest路径> --artifact-manifest-digest <SHA256>`。
- TS/WASM：`node scripts/examples/run-source-free-ts-wasm-module.mjs --module language --package @openfsn/ofsl-language --release-version 2.0.0 --example-dir examples/language-v2/ts --artifact-manifest <本候选manifest路径> --artifact-manifest-digest <SHA256>`。

manifest路径必须是temp/reports下的真实文件；双方读回同一manifest摘要和源码绑定。C++默认main.cpp/CMakeLists.txt，执行--ci-json；TS默认src/case.ts导出runCase。runner选择temp/examples下运行目录，记录实际runRoot/receipt。
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 处置及验收 |
|---|---|
| 回调通用能力未证明 | G0-D批准后做G0-T双宿主probe；缺口修通用链，禁止language专用TS/C++双实现 |
| 旧ABI/Commons漂移 | 列旧调用点，按批准major迁移；Commons另行授权，未迁移不宣称生态完成 |
| 错误翻译或回调不确定 | 只按显式规则选字段；generation隔离、operationId/revision/dirty向量；不实现AI/HTTP/文件适配器 |
| 测试与required判定不足 | 正/负例、部分失败、格式错误零污染、完整JSON、结构保持、去重/回调计数、请求泄漏、释放、配置代际、存储幂等和超预算拒绝均须断言；Native/WASM required lane缺失或skip为blocked |
| 证据覆盖或候选漂移 | 失败候选冻结；新候选绑定source HEAD/tree/hash、工具版本、cwd/args/exit、生成摘要、manifest、matrix和双consumer receipt；提交后等价source绑定可核对，不重签或拼接 |
| AIAudit日志capacity-lock | 与命令退出、文档`valid`和产品结果分开记录；不以日志告警代替功能失败，也不以refresh-proof代替正文apply |

### unifiedVerification [统一测试与独立验收]
- [ ] 开发先证实失败向量再成批实现；冻结后统一执行。工具链局部用`npm run ci:tooling`，模块/Core用`npm run ci:fast`；本功能触及Native和通用异步面，最终批次必须`npm run ci`，不以smoke代替。
- [ ] 运行`npm run check:compiler`、`npm run validate:schema`、`npm run check:verify-ir-rules`、`npm run check:generator`、`npm run check:sdk-target-registry`；定向生成两次，比较最终UTF-8/LF字节及摘要零差异。
- [ ] 压力向量包括输入1MiB/100000节点边界、10000重复与唯一文本、4并发批次、1000次取消/销毁；分别构造合法输入，记录超队列上限的预期拒绝，不把预算拒绝当正常吞吐通过。记录耗时、峰值内存、请求数，结束后活跃句柄/请求归零且无后台遗留；不预设未经测量的毫秒目标。
- [ ] 独立代理核对两份规格的逐条case映射、正负例可失败性、Native/WASM结果/错误/副作用一致、双包消费者隔离；P0/P1清零后主代理裁决。缺required lane为blocked，真实断言失败为fail，不能用exit=0或skip计数替代。
- [ ] v2.1用确定性内存存储和消费者自写JSON文件回调证明实例重建命中已保存译文；重跑2.0完整矩阵。所有产品代码和每文件40KiB限制、SDK禁止语义旁路保持不变。
- [ ] 长期冻结证据进入`reports/language/<version>/<candidate>/`，临时输入/日志进入本轮temp子目录。只归档本候选原始字节；失败后新candidate重验受影响门禁，不覆盖旧manifest或重签摘要。通过后更新计划/导航/日志，核对main与dirty归属，再本地按主题提交；push/tag/publish另行授权。

### commonChainRepair [通用链缺口归属]
- [ ] RFC-0004增量必须明确允许纯词典load/save状态机而不含I/O；不得默认新增network/filesystem依赖或改为storage实现。IDL闭集通过显式JSON bytes codec表达，禁止动态JsonValue隐式进入IDL或手写SDK补语义。
- [ ] 复用OFSTD Canonical JSON、`cpp/runtime/ofsn_callback_bridge.hpp`、`scripts/generator/lib/operation-model.mjs`；记录唯一owner、触发向量、修复前失败/修复后通过及受影响模块回归。E1–E8注册、分层、单责、扩展、唯一清单、安全、有界错误、自动矩阵均需证据；不另建language runner或第二manifest。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/user-scope: 本轮文档同步 MUST 遵守 G0-D accepted→G0-T→产品实现顺序；用户方向确认不得替代维护者接受; bind=feature/plan-doc,feature/governance
- policy/rfc-first: RFC-0024 accepted 后才允许进入 G0-T；产品公共契约、ABI、Runtime/PAL 面、全局错误或新增依赖边仍 MUST 等待实现审查; bind=feature/governance
- policy/governance-d: G0-D 已完成并冻结管理面 `create/configure/dispose`、catalog 注入、`pendingWrites`、业务 options、实例 limits、调度、TS/C++/C ABI 映射、权限/error/预算、所有权及 A=CallbackScope+causal token 重入规则; bind=feature/governance
- policy/governance-t: G0-T 仍 MUST 验证通用 callback/JSON bytes 双宿主；Native/WASM 均 required，skip、未验证或环境缺失 MUST 保持 blocked; bind=feature/governance,feature/callback-v2
- policy/common-chain: 新能力 MUST 复用`DSL→Compiler→IR/IDL→Generator→C ABI/SDK→Core→Native/WASM→pack/materialize→consumer`，禁止language专用旁路; bind=feature/core-v2,feature/callback-v2
- policy/test-registry: v2测试 MUST 以caseId→spec条款→入口→输入/期望→lane/required登记；现有4条smoke仅作旧行为oracle，count MUST 来自真实报告; bind=feature/core-v2,feature/verification
- policy/storage-state: v2.1 MUST 显式处理存储失败、冲突、幂等和dirty恢复; bind=feature/storage-v2
- policy/evidence: required lane、负例、格式错误零污染、释放、预算和source-free receipt缺失 MUST 判blocked且禁止签GREEN; bind=feature/verification
- policy/no-provider-product: MUST 不实现AI/HTTP/文件适配器; bind=feature/callback-v2,feature/storage-v2
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/plan-doc: done: 三份受管方案与导航已完成，独立文档复核及审计通过；G0-D/G0-T 双宿主通用链探针及 full CI runner 技术流程通过，runner 身份元数据不完整、未形成正式 CI receipt，Language 产品实现仍未启动; type=doc; files=docs/language/plan/0002-language-v2-unified-translation-plan.md,docs/language/spec/; tests=.openfsn/aiaudit/doc-ops/docop_1788938469681_d2b0247e_docs-language-spec-0001-language-v2-data-and-selection-contract-md_tableOfContents.json,.openfsn/aiaudit/doc-ops/docop_1788938758699_e62b0841_docs-language-spec-0002-language-v2-callback-and-catalog-contract-md_requirements.json
- feature/governance: done: RFC-0024 已 accepted，OFSL-maintainer 已选择 A 并完成 G0-D 冻结；G0-T 通用双宿主探针及 full CI runner 技术流程通过，runner 身份元数据不完整，Language 产品实施仍未启动; type=doc; files=docs/rfc/,docs/architecture/; tests=docs/language/plan/0002-language-v2-unified-translation-plan.md
- feature/core-v2: pending: v2.0数据、规则、词典及模板统一Core; type=code; files=cpp/core/language/,ofsl/dsl/modules/language/; tests=tests/modules/language/
- feature/callback-v2: pending: G0-T 真实生成 Native/TS-WASM 同实例 scoped 跨 await 续体 BUSY -7 探针通过（Native 15/15、Core continuation 5/5、Runtime 12/12、真实 WASM 1/1）；主线定向集成 38/38；full runner 34 executed、31 passed、3 skipped、notExecuted=0，但执行身份元数据不完整、未形成正式 CI receipt；Language 异步实现及 RFC-0024 完整产品错误语义仍待完成; type=code; files=cpp/core/language/,generator/,packages/ofsl-runtime/; tests=tests/modules/language/
- feature/storage-v2: pending: v2.1累计增加load/save及失败恢复; type=code; files=cpp/core/language/; tests=tests/modules/language/
- feature/verification: pending: 主线最终定向集成 38/38、无 skip；full runner 34/34 executed、31 passed、3 skipped、notExecuted=0，但 execution/reuse metadata 不完整且无正式 CI receipt；Language 产品专项矩阵、独立包消费/readback 与 release 验收尚未完成; type=code; files=tests/modules/language/,examples/language-v2/; tests=tests/modules/language/matrix.manifest.json

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/v223-language-activation-acceptance: pass: v2.23(Plan0015/RFC-0060)完成@openfsn/ofsl-language激活验收：已刷新tests/modules/language/vectors/smoke.json对齐v2.0 create/configure/trans/destroy入口、清零无状态@ofsl.thread_safe false注解、正式晋升activeProfiles(openfsn.package.json与modules.json)，并通过test:language-core-v2、test:language-generated-core-anchors-v2、WASM端到端验收、ci:fast 31/31与独立只读审查VERDICT PASS; covers=policy/common-chain,policy/test-registry,policy/evidence; reviewed=OFSL-independent-audit; datetime=2026-12-26T09:05:00+08:00
- test/v223-wave0-source-sync: pass: 核实cpp/core/language/与language.ofsl.ts已是v2.0 create/configure/trans/destroy实现，修正background过时描述并登记v2.23 Wave 1B刷新tests/modules/language/vectors/smoke.json与晋升activeProfiles计划(衔接accepted RFC-0060/0024)；仅证明文档同步，不代表运行测试或产品验收通过; covers=policy/user-scope,policy/rfc-first,policy/test-registry; reviewed=OFSL-engineer; datetime=2026-12-26T00:05:00+08:00
- test/g0t-common-chain: pass: G0-T/G1-T 通用链26文件双向对齐、独审P0/P1=0 PASS；定向9/9+45/45+botan4/4全绿；ci:tooling22/22、full-static-repair-r7 34/34 stages通过(1978s,0 notExecuted,6 skip,sha256:384a3879)；metadata不完整非正式receipt，Language产品未启动; covers=policy/common-chain,policy/governance-t,policy/evidence; reviewed=OFSL-main-and-independent-audit; datetime=2026-12-03T08:03:00+08:00
- test/g0d-rfc-0024-proposal: pass: RFC-0024 已由 OFSL-maintainer 在本轮明确选择 A 并 accepted；G0-D 管理、映射、预算、错误、所有权及存储边界冻结，G0-T 尚未运行; covers=policy/rfc-first,policy/governance-d; reviewed=OFSL-maintainer; datetime=2026-09-10T15:40:00+08:00

### earlyDocAuditRecords [早期文档审计记录]
- test/doc-revision-1-1: pass: 文档修订校验 valid:true，UTF-8无BOM/LF，git diff --check通过；仅证明文档层，不证明产品实现。; covers=policy/user-scope,policy/evidence; reviewed=Codex-main-and-independent-review; datetime=2026-09-09T19:26:36Z
- test/doc-audit: pass: npm run audit exit=0，changed-set blocking=0、warning=5；三份新文档UTF-8无BOM/LF且小于40KiB，git diff --check通过；审计不含产品CI/构建/runtime; covers=policy/user-scope,policy/evidence; reviewed=Codex; datetime=2026-09-09T07:29:54Z
- test/doc-independent-review: pass: 独立复核完成，规格与通用边界无新增阻断；仅证明文档层; covers=policy/user-scope,policy/rfc-first; reviewed=language-plan-audit; datetime=2026-09-09T07:27:49Z
- test/doc-diagnose: pass: 八份本轮文档逐份diagnose为valid:true，git diff --check通过；未运行产品测试; covers=policy/user-scope,policy/evidence; reviewed=Codex; datetime=2026-09-09T07:27:49Z
- test/doc-write-tool-repair: pass: AIAudit doc update 与 diagnose 已按受管流程完成；失败 preview 证据保留。; covers=policy/user-scope; reviewed=Codex; datetime=2026-09-09T07:27:49Z
- test/implementation-not-run: pending: 本轮仅文档规划，所有产品测试、构建、包消费与runtime验收未运行; covers=policy/common-chain,policy/storage-state,policy/evidence; reviewed=Codex; datetime=2026-09-09T15:00:00+08:00
- test/governance-gate: blocked: 未申请或获得本次RFC增量批准，不得视为实现放行; covers=policy/rfc-first; reviewed=Codex; datetime=2026-09-09T15:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

draft（1.9 已于 v2.23 完成 smoke.json v2.0 刷新、清零无状态 thread_safe false、晋升 activeProfiles 与核心/WASM 端到端验收）

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持 `@openfsn/ofsl-language` 在 `activeProfiles` 中的 v2.0 双轨基线，后续推进 v2.1 存储持久化、独立包 source-free 消费与 `v2.25.0` 统一封版。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

`v2.23`（`Plan0015` / `RFC-0060`）已刷新 `tests/modules/language/vectors/smoke.json` 对齐 v2.0 `create`/`configure`/`trans`/`destroy` 入口、清零 `language.ofsl.ts` 无状态 `@ofsl.thread_safe false`、正式将 `@openfsn/ofsl-language` 晋升至 `activeProfiles`，并通过 `test:language-core-v2`、`test:language-generated-core-anchors-v2`、WASM 端到端验收、`ci:fast` 31/31 与独审 `VERDICT: PASS`（`status` 保持 `draft`，v2.1 存储持久化与全量三端固定槽封版延至后续推进）。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.9 | 2026-12-26 | 登记 `v2.23`（`Plan0015` / `RFC-0060`）激活验收通过：刷新 `tests/modules/language/vectors/smoke.json`、清零无状态 `@ofsl.thread_safe false`、晋升 `activeProfiles`，通过 `test:language-core-v2`、`test:language-generated-core-anchors-v2`、WASM 端到端及独审 `VERDICT: PASS`；保持 `status: draft`。
- 1.8 | 2026-12-26 | 修正 `background` L50 过时描述：核实 `cpp/core/language/` 与 `language.ofsl.ts` 已是 v2.0 `create`/`configure`/`trans`/`destroy` 实现，登记 `v2.23` Wave 1B 刷新 `tests/modules/language/vectors/smoke.json` 与晋升 `activeProfiles` 计划（衔接 `Plan0015` 与已 `accepted` `RFC-0060`/`RFC-0024`），保持 `status: draft`。
- 1.7 | 2026-12-03 | 完成 Language 通用链双向同步（26 文件）、独立审计终审 P0/P1=0 PASS、修复后定向 9/9 与 full-static-repair-r7 34/34 stages 通过（1978.2s，notExecuted=0，reused=0，内层 6 skip，executionMetadataComplete=false 非正式 CI 记录）；Language 产品、独立消费与 release 仍 pending。
- 1.6 | 2026-12-02 | G0-T 真实生成 Native/TS-WASM 双宿主探针通过，主线定向集成 38/38 无 skip；full CI retry 2 runner exit 0，34 executed、31 passed、3 skipped、notExecuted=0（1859.5 秒）；execution/reuse metadata 不完整、27 个动态输入闭包未证完整，未形成正式 CI/release receipt；Language 产品、完整错误语义、独立包消费与 release 仍 pending。
- 1.5 | 2026-09-10 | 更新 common-chain 证据为 deferred40/40；三项 P1 已修复且独立复核 P0/P1=0；full ci 仍在 test:crypto-wasm 因缺 Emscripten CMake 文件失败，WASM required/G0-T blocked，language/v2 未启动。
- 1.4 | 2026-09-10 | G0-D done；common-chain JSON/deferred focused 通过；实际 WASM required lane 因 Emscripten CMake 文件缺失 blocked，G0-T 总体 blocked，language/v2未启动。
- 1.3 | 2026-09-10 | RFC-0024 accepted 且 A=CallbackScope+causal token 冻结；G0-D 标记完成，G0-T 保持 blocked，产品实现与运行验收仍 pending。
- 1.2 | 2026-09-10 | 登记 RFC-0024 proposed 冻结候选，对齐 G0-D 管理、映射、预算、错误与存储边界；重入 A/B 和维护者 accepted 仍阻断 G0-T。
- 1.1 | 2026-09-10 | 审计修订分段准入、字段与模板边界、异步代际、保存恢复及开发测试验收执行条件；产品实现仍待治理批准。
- 1.0 | 2026-09-09 | 根据用户确认建立统一入口、动态JSON、规则、外部回调与词典存储的累计版本开发测试验收方案。
