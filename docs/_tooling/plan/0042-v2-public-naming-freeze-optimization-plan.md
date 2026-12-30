---
id: ofsl-tooling-plan-0042-v2-public-naming-freeze-optimization
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: _tooling
version: "0.18"
datetime: "2026-12-01T11:47:01+08:00"
---

# title [OFSL V2 公开命名、VIR 规则验证与正式交付实施治理优化方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本计划约束 OFSL V2 公开命名、资源生命周期与独立双轨交付，并保留正式验收边界。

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

[OFSL 架构](../../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

维护V2公开命名/规则与正式交付唯一实施依据，并补齐基于原OpenFSN配置的独立包、独立版本、模块库与真实依赖闭包增量合同。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

原命名/迁移及本机候选记录保留；当前版本与351行审批以G0和Decision为准，不再把历史根VERSION=1.0.0、Future误称Task.future或全部G0/G1待审当现状。本次仅完善方案，现行正式全量重跑合同须先受管修订，不因计划更新自动放宽。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

维护者与Compiler/Generator/Core/C ABI/SDK/Build/Release owner；据真实源、消费者及receipt区分实现、本地验证、正式签认和release。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

保留active/staged、H1–H5/P1–P15、VIR23/命名/TDD及候选门禁；不新建Core/配置/runner，不恢复retired兼容面。独立包/库合并/增量CI为拟实施；本轮只文档，不改产品/版本/anchor，不重放S28或制造新产品证据。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

本计划覆盖V2命名/规则、双轨交付、独立包/版本/模块库及依赖增量；I0后沿原owner与DSL→IR/VerifyIR→IDL→Generator→Core实施I1–I3。G0 Source批准唯一来源见Decision0001；G1/I0/META§6.6已签认，旧pending不重开，S28及旧证据保留。

| 范围 | 现行约束 |
|---|---|
| 真源 | `openfsn.package.json`/package-config与原OFSL registry分工；DSL唯一产品声明/命名源，v2-public-surface只校验词汇，ledger只记审批/证据，不产生声明；不建第二配置/批准registry/runner |
| 历史中立切片 | VIR23/fixture及active/staged选择的原意图/边界保留于G2；不据旧pending重开已批G0/G1，不把局部GREEN当正式交付 |
| 版本与审批 | 只读openfsn.package.json：suite2.8.2，runtime/consumer-kit2.8.1；工具版本沿原配置。G0 Source批准唯一来源：Decision0001；旧pending解释见G0，不重建VERSION |
| 投影/隔离 | 模板生成SDK/C ABI/exports，生成头不手改；active/staged仍依原registry隔离；Native库拓扑配置不能改变每unit WASM隔离或跨实例传句柄 |
| 受管输出 | candidate/source/roots/receipt沿原入口，Spec0002/Plan0038/RFC0020现行规则未修订前仍执行；S28、旧failed与历史0.x/1.x原件只读，Junction不改，不恢复退役target/alias/fallback |
| 状态 | 独立版本/库合并/精准formal复用待实施；G0/G1/I0已签认。B4/B5、binding、required平台/release待验；OFSC非前置 |
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

本计划管产品，[Plan0045](./0045-plan0042-batched-closure-goal-plan.md)调度，[Plan0046](./0046-openfsn-ecosystem-config-version-artifact-plan.md)管配置/输出。0.7已结束，I0已签认、351项不重审。普通稳定交付按META-Acceptance的currentStableDelivery与Plan0046精确初始baseline提案；未批参考仍NO-GO，禁借2.0迁移批准签发。

### ownerWriteSets [唯一责任与既有写集]

| Owner | 后续写集与职责 | 边界/论证 |
|---|---|---|
| 治理/ledger | active SPEC、RFC、Spec0003/OFSTD迁移台账；现有OpenFSN配置及OFSL扩展合同 | API/签名/词汇由用户或指定维护者批准，代理只备证据；不新批准registry |
| Compiler/规则 | `scripts/compiler/`原compile-dsl/verify-ir、规则/fixture/check与测试 | required取实现映射，不从fixture反推 |
| Generator/SDK | `scripts/generator/lib/`原emit-context/format/v2-projection、logical-type-model、模板及SDK组装/pack/测试 | tokenizer不猜语义、不覆盖metadata |
| Build/Release | 原build-all、load-sdk-targets、Native/WASM/CMake、build-manifest/build-audit-report、candidate-release-gates/formal-gate-receipt及测试 | 原runner/layout/writer/strict reader；共享入口唯一owner串行集成 |
| Candidate/readback | `tests/migration/v2/`原candidateMaterializer/targetReadbackModel/runFinalCandidate/finalCandidateModel/contractReceiptTransition及batchA/batchF/handoff/decision测试 | 原post-cutover链，历史target只读、不接Compiler |
| Runtime/C ABI | `cpp/runtime/ofsn_runtime.cpp`、`tests/ofstd/check-abi-capability.mjs` | 只落实已批DSL/IDL；`ofsn_abi.h`/exports为生成与readback目标，不手改生成头 |
| 主代理 | 独占共享配置/registry/schema、计划与最终验收记录，审核全部owner结果 | 实施前锁定精确无冲突写集；不改Junction、冻结证据或他人dirty |


- [ ] 实施前主代理MUST锁定各owner精确无冲突写集并核对授权与旧证据；本轮只完善方案。

### gate0Decision [G0/G1现行审批与历史任务]

- [ ] MUST以[Decision0001](../../root/decision/0001-plan0042-g0-post-cutover-readback-contract-decision.md)为G0当前Source批准唯一来源；原366/351行审批及证据保留，未审漂移拒绝。G0/G1与I0/META §6.6已签认，不重开同值审批，不代替binding或release。
- [ ] 产品/套件版本只读`openfsn.package.json`，独立包版本按原配置；禁重建根`VERSION`。构建/生成/runner校验candidate，Native/WASM只消费投影；`out_version`保留，删字段/改签名另走原RFC。
- [ ] ledger MUST含`rowId/unit/exposure`、旧C/SDK面、真实行为/副作用、参数/返回/错误/权限、ownership/lifecycle、字段保留/删除、新名、header/exports、变化分类、证据/审查人/结论。active与staged分离，源exact-set中`unmapped/ambiguous/manual`非零即停；旧target/shards/digest只读，人工ledger不作Compiler/Generator输入。

### namingReview [原命名候选及判据追溯]

原待审清单保留为逐符号追溯，下列已批同值不得重复待审；未覆盖的变化仍须审批。所有命名以Core和契约证据判定，名称或bool返回不能证明语义。

| 追溯面 | 原候选/判据及必须保留的行为 |
|---|---|
| Version/Capability、Status | 独立owner与C签名/out_version按Decision；`Status.message/name`及SDK out/NamedResult按已批映射 |
| Atomic、Once、Executor | `load/store`核MemoryOrder/原子向量；`begin/complete/fail`核状态边沿/重试；C `run_one`/SDK `runOne`核处理数量 |
| Random、SecureRandom | `sequence_next`/`uint64_derive`/`secure_random_fill`分别核推进、确定性、entropy及缓冲区；不从名反推 |
| Future | Spec0003已批`Future.create(task)`/`Future::create(task)`、`future/create`、`future_result/read`；同Task每次新建dependent Future，成功take/commit才消费；不是`Task.future` |
| Collections、Memory | `list_rotate`须保留返回新List及副作用；`memory_bytes_equal`/`collections_list_equal`区分predicate和三态；`memory_utf8_is_ascii`核真实判定 |
| Crypto | `constant_time_equal`核返回、one-shot/恒时负例；`ed25519_public_derive`核输入/派生/ownership；ecdh/argon2id/chacha20/poly1305的derive/crypt/mac核payload、权限、算法、one-shot；AES256GCM/SHA256/RSAOAEP的encrypt/digest核owner去重、重载和跨SDK投影 |
| Filesystem、缩写 | handle read/write与整文件`file_contents_write`区分subject/签名/数据；IdSnowflake/IDSnowflake、NetworkDns/DNS按显式owner/tokenizer，不由service名猜class |
| 通用动词 | get仅只读已有属性且不消费/推进/分配/登记；take转移/消费须验重调；next推进；create/acquire核分配/登记/destroy/重调；borrow不转移释放责任，transfer核原持有方后续使用；derive确定性/generate新entropy；query/read/write/run_one/rotate/crypt/mac核对象、数量、返回；subject-only须原规则和逐行证据 |

### batch2Tests [G2规则、投影与中立切片原约束]

- [ ] MUST保留23条`VIR_RULE_IMPLEMENTATIONS`逐条正反fixture及VIR-003/016/020闭合；`profile='v2'`贯通`resolveTypes→emitIr→verifyIr`。删规则/映射/整fixture/唯一正或负例、放宽诊断均失败，拒附加解析/Schema错误；不增规则、固定ID清单、registry或runner。首批与active/staged切片局部通过不代表全部命名/交付完成。
- [ ] owner/file parts仍由`emit-context-v2-projection.mjs`的`toPascalIdentifier/toOwnerFileStem`投影；`v2PublicOwnerSdkSignature.test.mjs`独立golden保留：HTTPBodyKind→http_body_kind、IPFamily→ip_family、DNSAddressFamily→dns_address_family、ServerTLSMode→server_tls_mode、UTF8→utf8、ID→id、WASM→wasm、SHA256→sha256、AES256GCM→aes256_gcm；规范化或Windows大小写冲突拒绝，不加序号掩盖。
- [ ] 隔离fixture替换合法名称、规则、获批版本、candidate root，生产须随权威输入投影或明确拒绝；缺源fail-closed。golden不得由被测代码计算或生产读取，不以grep代替行为验证。focused复用`npm run check:verify-ir-rules`与Compiler/Generator/executable-contracts原测试。
- [ ] active/staged既有切片写集限`build-all.mjs`、`compile-dsl.mjs`、`load-sdk-targets.mjs`、`tests/release/buildAllFoundationStages.test.mjs`、`tests/compiler/compileCli.test.mjs`。重复`--module`在同一子进程显式传unit，拒无效/互斥参数；foundation-first、共享`verificationContext`、一次`publishCompiledArtifacts`、任一失败零写入。clean/compile沿`activeProfiles|requiredProfiles`并集及`listActiveModuleNames`；loader与readback用同一自有registry，无效不fallback。拆多进程会丢共享上下文/原子性，只改build-all不能贯通注入，均不采用；不得扩写targetReadbackModel/root或Compiler语义。

### batch3Delivery [G3/G4候选与验收原合同]

- [ ] MUST由原入口逐阶段传candidate/source/output/delivery roots、manifest/report/receipt/baseline路径和合法lifecycle；缺失/碰撞即停，禁手填/fixture推集合。expected独立来自DSL/IDL，actual observation不可自产expected或补造历史审批/provenance。
- [ ] 原writer/runner须闭合candidate分支AIAudit、正式fresh/offline consumer/readback；install-smoke不能冒充。所有报告/声明、delivery/baseline、receipts绑定同candidate/source/tree/commit，manifest raw由外部receipt绑定；固定版本报告改由原layout传candidate路径，禁覆盖历史/读旧manifest作新输入。
- [ ] A/B同版root隔离、旧字节不变；`deliveryRoot`进入`calculateExternalReceiptEvidence/verifyFreshOfflineConsumerReceipt`，拒旧dist/sdk搭新candidate、缺/换root及篡改manifest/receipt/文件。2.0迁移保留原`CONTRACT_GREEN→OFSTD_GREEN→MODULES_GREEN→CUTOVER_READY→CUTOVER_APPLIED→FINAL_GREEN`。当前suite独立交付沿Plan0045，仍须同源IDL/生成exact-set、C/Native/WASM/TS/C++/package、baseline/旧面absence；`--from-build`不证明旧finalize或新稳定冻结身份。
- [ ] 正式入口`npm run build:all -- -- --version <approved-release-version> --output-root <入口root> --candidate-manifest <入口path>`及原profiles/pack/materialize/consumer/audit/readback不变。promotion只走批准入口。未批变化/映射不闭合/版本错配/staged混入/碰撞/双真源/归属不明/必需gate RED或blocked即停；focused不等于ABI_GREEN/FINAL_GREEN/release GO，主代理最终复核。

### independentPackages [拟实施：独立包、模块库与稳定发布]

以下MUST/SHOULD/MAY为待实施合同，不能描述成当前已具备。归属原`feature/delivery`、`feature/version-surface`、`feature/verification`；不新增长期配置真源。

| 对象 | 可验收合同与论证 |
|---|---|
| module/unit/package | 一个登记的`.ofsl.ts` MUST对应一个contract unit，作为最小生成/隔离边界；稳定unit/package ID不得随文件改名漂移。一个unit MAY含多个实际编译单元`.cpp`；发包可为unit或显式composition，不机械每函数一DLL |
| Native模块底线 | 每个Native能力模块MUST至少有一个归属明确、可独立产出/分发/消费的真实实现库。MUST列模块→包→units→逻辑target/库组→实际库文件映射并验数量≥1；模块含多units/包可多库，显式合并后可映射到同一成员库，不把模块和unit混称 |
| 默认库策略 | 默认每模块、每Native契约能力包MUST独立target、独立编译生成一个逻辑库及平台必要配套；无合并配置不得隐式总库。现有OpenFSN配置/OFSL扩展MAY显式将多个包（含跨模块合法集合）合成一库；仅改变交付/link拓扑，同一Core只编译/归属一次 |
| 库类型/真实实现 | requested linkage为static/shared/both及平台变体须显式受管，默认一个平台合法逻辑库，不强制同时static+shared、不暗fallback、不丢既有用户选择。shared核.dll/.so/.dylib及Windows必要import.lib（配套算一个逻辑库）；static核含实现的.lib/.a；仅import.lib、SDK薄封装staticlib、头文件、INTERFACE或空archive均不算Core库；验exports/符号/依赖与真实最小consumer |
| 合并配置/预检 | 原配置owner解析稳定库组ID、明确成员、输出owner、成员版本/依赖兼容组合至原CMake/pack，不新组registry。MUST先完整预检所有组，重复/unknown成员、unit冲突多重归属、C ABI/exports/ODR/布局、target/路径/Windows大小写冲突、同依赖约束互斥或单库ABI/arch/compiler/CRT/linkage参数真实不兼容均报可定位错误；失败零写，禁加序号/覆盖/任意选版本/fallback/静默去重。合法共享runtime/依赖沿原owner只链接一次；成员版本或各自ABI major不同本身不是冲突 |
| composition | SDK组合MUST引用成员实际库集合；纯工具/元数据且无Native能力的包不造空DLL，该例外不得使Native模块无真实库。Native facade如确需提供，只薄封装不复制Core；WASM仍每unit独立实例，禁止跨unit/实例传句柄 |

### packageVersions [拟实施：原配置责任链与独立版本]

| 对象 | 可验收合同与论证 |
|---|---|
| 配置责任链 | `openfsn.package.json`/package-config＋原OFSL registry MUST为唯一责任链：原owner承载包ID/version、unit映射、runtime/build依赖、兼容范围、platform/arch/compiler/CRT/configuration/feature、static嵌入与dynamic链接区别；`package.json`/CMake exports/产物manifest只派生。字段名未定前只列拟议语义，不冒充可用配置；禁新包管理器/批准registry/runner |
| 独立版本 | 包版本MUST与产品套件版本、构建身份分开；根2.0.0不得强制覆盖所有包及@openfsn依赖。composition须固定受验兼容组合或明确受控范围，不要求版本齐步走；当前0.8.0/1.0.0工具版本保持 |
| 合并版本/迁移 | 合并库group identity/build revision MUST绑定成员独立版本组合，不强迫统一升级；已发布DLL名/SONAME、包入口、target/exports提供者也是消费合同，不能合并后暗删原DLL使旧二进制加载失败。旧版本/交付可固定消费，改变加载/链接身份须受管迁移及必要major，不用alias/fallback绕过 |
| 不可变发布 | 已发`name@version`及制品原字节MUST不可覆盖；兼容bug修复升patch、兼容新增升minor、breaking升major并走既有RFC。新能力SHOULD优先新unit；拆包不得搬已发布resource到另一WASM实例，不恢复retired alias/fallback |
| API/ABI | 已发布旧符号、签名、ownership、错误、边界语义MUST稳定。稳定Native边界仅C ABI，C++SDK为薄封装，不承诺跨compiler/CRT的C++ABI；包级ABI baseline/readback须拒不兼容变化，并验旧消费者链接/运行新库。dynamic兼容替换与static消费者必须relink分别报告 |


版本/不可变发布依据：[SemVer](https://semver.org/)、[npm发布规则](https://docs.npmjs.com/cli/v11/commands/npm-publish/)；只作依据，不引入新分发器。

### incrementalClosure [拟实施：真实依赖闭包与精准失效]

| 输入/动作 | MUST行为与保守边界 |
|---|---|
| 闭包来源 | 从DSL/IR/IDL、原module/composition/family bindings、CMake真实include/link/sharedCore、模板/工具/配置/向量归属机械推导。`.cpp`是实际编译单元，Core变更即使DSL没变也触发owner；禁手工文件名白名单或新CI registry |
| 已知共享源 | memory源仅嵌入collections/synchronization/execution；filesystem在typed request迁移后已移除该边。binary源嵌入crypto/language/logger/storage；Runtime变化影响真实消费者。须追对象重编译、relink与consumer验证；未知闭包fail-closed扩大。 |
| writer前置 | 先改原确定性writer为最终UTF-8/LF字节相同即不写，二次生成bytes和mtime均不变；不得新增第二writer。先隔离Native工具链binary目录与canonical输出、验证不会串库，再收窄clean-first；不可直接删除clean保护 |
| pack/CI | pack只复用匹配输入/工具/配置/环境且已验证的产物，缺失/陈旧即重建或拒绝；原CI入口按stage/unit/真实受影响consumer展开，不增加runner。开发失败先focused，开发阶段无需每次full；完整必需覆盖和原断言/预算/concurrency不得放宽 |
| receipt复用 | 原receipt owner MUST分别记录executed与verified reused；reuse须读原成功证据/raw、inputs/dependency/tool/config/env/output并逐项核对。旧记录缺必要输入不得事后拼证；tampered/missing/failed/skipped或已失效证据均不可reuse |
| 新绑定 | 旧receipt/manifest/raw不改、不换commit重算伪造；新Source/candidate/root绑定、当前产物/consumer/readback/隔离负例MUST真实执行。失败candidate不可原地续成功，按原亲缘链建新candidate，可复用的只是未失效行为证据，不能复制旧receipt冒充本次执行 |
| fresh例外 | 完整验收覆盖不等于每轮所有进程重跑，但冷构建、性能、sanitizer等明确要求真实fresh的gate MUST实际执行，不能由缓存冒充。现行正式合同修订获批前仍全额执行，不能用本方案弱化strict reader |

### currentEvidence [现状依据与必须先修订的合同]

| live入口 | 当前真实能力/缺口；不作已实施声明 |
|---|---|
| `scripts/sdk/pack.mjs:39–41`、`scripts/sdk/sdk-packages.mjs:309–315`、`scripts/sdk/assemble-sdk-composition-package.mjs:48–51` | pack绑根版本，临时统一改包及@openfsn依赖版本，composition要求同version；独立版本需改原owner |
| `scripts/ci/ofsl-ci.mjs:227–232`、`scripts/native/native-cmake-toolchain.mjs:6–8` | 原runner运行整profile；MSVC因canonical输出共享而强制clean，不能先删clean |
| `packages/codegen-kit/src/artifact/index.js:35–43,82–99` | write模式原子写替换，未先比较同bytes；须在原writer补齐 |
| `tests/ofstd/v2/ofstd-stage-cache.mjs:47–83` | 已有stage输入digest复用；仅可复用设计，不直接升级为formal证明 |
| `docs/root/spec/0002-ofsl-v2-migration-manifest-and-candidate-protocol.md:180–202`、[Plan0038](./0038-ofsl-v2-final-candidate-acceptance-plan.md) | 已有分层失效、finalPolicy、失败归档与亲缘链，须保留并受管扩展 |
| `docs/architecture/META-Governance-Release.md`、`docs/rfc/RFC-0020-ofsl-v2-layered-public-surface-breaking-upgrade.md` | I0按授权将原全重跑/全失效条款改为真实闭包、成功证据核验复用及fresh例外；须与Spec0002、Plan0038一起独立核验并audit通过后实施。旧anchor、S28和证据原件保留 |

### incrementalBatches [后续批次、验收与停止条件]

以下为已授权的实施写集与验收；先闭合I0合同，再按真实依赖排序实施I1–I3。

| 批次/前置 | 单一owner写集 | 验收命令/场景 | 停止条件 |
|---|---|---|---|
| I0方案/合同 | 原owner仅修订Spec0002的finalPolicy/分层失效、闭包及executed/reused判据；META255/RFC0020:272全重跑/全final失效条款，保留fresh门禁；Plan0038只修与新亲缘/复用真实冲突条款 | 全局`aiaudit doc diagnose`、定向audit与独立审查；仅这些变更须正式签审，新增依赖边/ABI破坏若实际发生才走原RFC；351项及默认独立/显式合库方向不重批 | 未批合同冲突不实施；G0/G1正式权责、最终binding按原流程的来源/审查人/签认/anchor-receipt-readback证据待闭，不借SDK/Repo/0017笼统扩批 |
| I1生成/构建增量；I0批准 | Generator/Build owner：原artifact writer、生成入口、native/wasm/CMake及原测试 | 先RED再GREEN；`npm run check:generator-template-contracts`、匹配focused、`npm run ci:tooling`；Native/全局交付变更适用`npm run ci`，I1–I3集成后集中一次必需完整覆盖，tooling不替代；同bytes二次mtime不变、logger Core仅相关对象/relink/consumer、memory/binary覆盖真实下游、工具链切换拒旧产物 | bytes漂移、串库、失效漏项，保留clean保护与原预算 |
| I2独立包/版本/库；I1稳定 | 原config/registry owner串行定义；SDK/Native owner改原pack/assemble/CMake/export及测试 | `npm run ci`及对应`build:profiles`、`pack:sdk`、`materialize:sdk`、隔离consumer/readback；模块/包真实库映射、默认独立、合法异版本跨模块合库/共享依赖只链一次；全组冲突预检零写；旧包覆盖/ABI破坏拒绝、旧consumer用新动态库、静态relink | 统一覆盖版本、空/假库、Core重复、旧加载身份丢失、跨实例resource、ABI失败 |
| I3 CI/receipt集成；I0合同与I1/I2局部通过 | 原CI/receipt/strict reader owner，复用stage/case allocation与亲缘机制 | 单unit接口新增不跑无关包；fixture只相关case；未知依赖保守失效；A/B新绑定不复制receipt；篡改/缺失/失败/skip证据拒reuse；fresh项实跑；正式复用前按已批合同执行唯一全链，完整覆盖与fresh门禁必过 | 任一必需覆盖缺失、reuse无证明、原件变化或reader变宽即NO-GO |

- [ ] 冷预算恢复旧约束MUST保留：先按原bindings拆时，证实启动重复后才在`scripts/generator/generate-from-idl.mjs`/`modulesGenerationScope.test.mjs`增精确`--modules`，拒空/重复/unknown/互斥、失败零写；原native/wasm owner集成，Native生成全部→check全部两阶段、WASM严格check；只减启动，不并行/扩集合/改字节/删负载。先RED/GREEN、批量/逐次bytes一致、原CI/独立审查，正常提交后新Source；S14不重放，五回归留在原template-contracts，生态测试、540000ms及stage/90000ms保持。
- [ ] 当前接手MUST以currentStatus和已批Decision为准，旧B0/G0/G1重复待审措辞仅历史追溯；S28及旧失败原件冻结。G0/G1和I0/META §6.6签认已完成；B4/B5、binding、required跨平台及release按当前证据核验；OFSC接入归下游，不构成OFSL完成条件，本文签发不构成产品GO。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 时间依赖 | 交付物 |
|---|---|---|---|
| M0 | 沿用已批351行；修订增量冲突合同 | 实施前 | I0批准、独占写集 |
| M1 | 原ledger/DSL唯一投影 | M0后 | 变化项审批、staged隔离 |
| M2 | CONTRACT_GREEN | M1后 | 同源IDL/生成/readback |
| M3 | OFSTD/MODULES→CUTOVER_READY/APPLIED | M2后 | 原串行receipt、clean source |
| M4 | 唯一新candidate与final验收 | M3后 | 原同候选链，不预设release GO |
| I1–I3 | 生成增量→独立包/库→CI/receipt | I0后按依赖 | 见增量批次表；当前未实施 |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解/停止条件 |
|---|---|
| target/readback漂移 | 原入口适配，旧target只读；缺映射/审批即停 |
| 输入变化沿用GREEN | 现行Spec0002/Plan0038/RFC0020失效/亲缘链不变；拟复用先修订批准 |
| staged混入active | 原profiles/helper选集，参数/输出负例阻断 |
| Runtime留旧定义 | 原owner核DSL/IDL、binding及双轨exports |
| ledger/命名漂移 | source exact-set逐字段比对；歧义/碰撞即停 |
| dirty/Junction/冻结证据 | 不覆盖、清理或重写；S28/旧失败原件只读 |
| failed被续成功/局部报GO | 归档新candidate，主代理分层判定；正式未闭仍pending |
| 合库/增量漏依赖 | 全组冲突零写预检；旧加载身份保护，未知闭包扩大、无证明不reuse |
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/decision-before-code: 沿用351行/Decision批准，未来变化先批；版本取原配置，不重建VERSION; bind=feature/governance,feature/version-surface
- policy/ledger-before-freeze: DSL唯一声明源、词表只校验、ledger只记录审批/证据；原入口适配；旧target只读、staged隔离、歧义非零即停; bind=feature/ledger,feature/semantic-rename,feature/delivery
- policy/single-source: 不从词表/ledger生成声明，不加registry/runner/Compiler接线；Foundation由Runtime owner落实已批DSL/IDL，不手改生成头；验声明/绑定/双轨导出; bind=feature/ledger,feature/compiler-generator,feature/version-surface
- policy/semantic-verbs: SDK不猜C subject/verb/metadata；依DSL/词表/已批ledger/Core向量; bind=feature/semantic-rename,feature/compiler-generator
- policy/verify-ir-rule-closure: 规则/映射/fixture闭合，resolveTypes→emitIr→verifyIr固定；缺映射/删规则/反例失效/放宽诊断均失败; bind=feature/compiler-generator
- policy/direct-major: 原cutover无旧面/alias/shim/fallback/退役target，冻结字节不变；已发API/ABI/加载身份稳定；breaking走major/RFC; bind=feature/semantic-rename,feature/delivery
- policy/active-stage-separation: clean/compile沿原profiles并集/active helper，无硬数量/新registry；staged预检不进active GO; bind=feature/delivery,feature/verification
- policy/evidence-boundary: GREEN须同fresh candidate的exact-set/双轨/SDK/consumer/baseline/audit receipts；smoke不等于验收，未批复用不得代替现行正式全跑; bind=feature/verification,feature/delivery
- policy/candidate-formal-receipts: source/tree/commit与全部输出绑定；Spec0002分层失效、Plan0038/RFC0020恢复/归档/新ID亲缘保留；禁原地重试/复用失效receipt，拟增量规则先修订批准; bind=feature/verification,feature/delivery
- policy/no-hardcode: 版本/符号/路径/profile/数量无权威映射即阻断，不硬编码可变值; bind=feature/version-surface,feature/ledger
- policy/dirty-ownership: 只改授权写集，核对HEAD/dirty及必要hash，保护冻结证据/Junction/他人改动; bind=feature/governance,feature/delivery
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### plannedFeatures [待实施功能]

- feature/governance: pending: 同步获批major与规则；G0/G1核定authority后改DSL，构建/生成/runner读既有openfsn.package.json并校验candidate，Runtime消费版本投影；仅删除out_version或签名变化须独立RFC; type=doc; files=docs/rfc/RFC-0013-ofstd-foundation-abi-and-runtime-boundary.md,docs/architecture/SPEC-Repo.md,docs/architecture/SPEC-CAPI.md,docs/architecture/SPEC-SDK.md,docs/architecture/SPEC-Compiler.md,openfsn.package.json,package.json; tests=tests/release/versionSync.test.mjs,tests/release/candidateDirtyState.test.mjs
- feature/ledger: pending: 在既有评审authority/迁移台账完成active逐符号审定，记录rename/signature-change/semantic-change与字段证据，staged独立且不新增机器注册表; type=doc; files=docs/root/spec/0003-ofsl-v2-cross-language-public-api-review-baseline.md,docs/ofstd/spec/0001-ofstd-v2-dsl-interface-migration-ledger.md,docs/_tooling/plan/0042-v2-public-naming-freeze-optimization-plan.md; tests=tests/migration/v2
- feature/version-surface: pending: 构建/生成/runner从既有openfsn.package.json读取版本并核对获批major及candidate；Foundation候选名称获批后由Runtime/C ABI owner手写ofsn_runtime.cpp。ofsn_abi.h仅为DSL/IDL投影的生成/readback目标，禁止手改。; type=code; files=ofsl/dsl/modules/foundation/foundation.ofsl.ts,cpp/runtime/ofsn_runtime.cpp,cpp/runtime/ofsn_abi.h,cpp/runtime/ofsn_capabilities.inc,scripts/generator/lib/emit-context.mjs,scripts/build/build-all.mjs,scripts/release/build-manifest.mjs,openfsn.package.json,package.json; tests=tests/ofstd/check-abi-capability.mjs,tests/release/versionSync.test.mjs,tests/release/candidateDirtyState.test.mjs
- feature/semantic-rename: pending: 一次性修正 atomic/once/future/random/executor/collections/memory/crypto/filesystem 符号与 SDK owner.method，保持行为/权限/ownership; type=code; files=ofsl/dsl/modules/atomic/atomic.ofsl.ts,ofsl/dsl/modules/synchronization/synchronization.ofsl.ts,ofsl/dsl/modules/execution/execution.ofsl.ts,ofsl/dsl/modules/deterministic_random/deterministic_random.ofsl.ts,ofsl/dsl/modules/collections/collections.ofsl.ts,ofsl/dsl/modules/memory/memory.ofsl.ts,ofsl/dsl/modules/crypto/crypto.ofsl.ts,ofsl/dsl/modules/filesystem/filesystem.ofsl.ts; tests=tests/ofstd,tests/crypto,tests/filesystem

### implementationFeatures [实现与交付功能]

- feature/compiler-generator: partial: 首批规则fixture/check与第二批active/staged clean/compile选择均为局部partial；命名投影、其余Compiler/Generator产品工作和正式交付仍pending；不产生真实candidate，G0/G1仍pending。; type=code; files=ofsl/registry/v2-public-surface.json,ofsl/registry/verify-ir-rules.json,scripts/compiler/lib/v2-public-surface-registry.mjs,scripts/compiler/lib/verify-ir.mjs,scripts/quality/check-verify-ir-rules.mjs,scripts/generator/lib/emit-context-v2-projection.mjs,scripts/build/build-all.mjs,scripts/compiler/compile-dsl.mjs,scripts/generator/load-sdk-targets.mjs; tests=tests/fixtures/verify-ir/ruleFixtures.mjs,tests/compiler/batchB2PublicMetadataVerify.test.mjs,tests/executable-contracts/checkVerifyIrExecution.mjs,tests/executable-contracts/check-executable-contracts.mjs,tests/generator/v2PublicOwnerSdkSignature.test.mjs,tests/release/buildAllFoundationStages.test.mjs,tests/compiler/compileCli.test.mjs; owner=Compiler/规则 owner
- feature/acronyms: pending: 共享tokenizer仅处理词边界、大小写与数字转换，不覆写显式public metadata或由SDK method推C subject/verb；golden精确断言缩写投影并拒绝规范化及Windows大小写冲突; type=code; files=scripts/generator/lib/emit-context-format.mjs,scripts/generator/lib/emit-context-v2-projection.mjs,scripts/generator/lib/logical-type-model.mjs,docs/architecture/SPEC-SDK.md; tests=tests/generator/v2PublicOwnerSdkSignature.test.mjs,tests/generator/networkFamilyPublicTypeProjection.test.mjs,tests/sdk/v2OwnerPartsDelivery.test.mjs
- feature/delivery: partial: 仅第二批active clean/compile显式unit选择局部partial；完整candidate、IDL/readback/root、receipt/consumer交付仍pending，G0/G1仍pending。; type=code; files=scripts/build/build-all.mjs,scripts/compiler/compile-dsl.mjs,scripts/generator/load-sdk-targets.mjs; tests=tests/release/buildAllFoundationStages.test.mjs,tests/compiler/compileCli.test.mjs; owner=Release runner owner
- feature/verification: pending: 主代理复核规则mutation负例、真实v2 fixture、命名golden、无硬编码authority替换、同版本A/B完整receipt与旧面absence；独立审计及本轮验收仍待完成; type=doc; files=docs/_tooling/plan/0042-v2-public-naming-freeze-optimization-plan.md; tests=tests/compiler/batchB2PublicMetadataVerify.test.mjs,tests/generator/v2PublicOwnerSdkSignature.test.mjs,tests/release/candidateDirtyState.test.mjs,tests/release/candidateFreshOfflineReceipt.test.mjs,tests/ofstd/release/fresh-offline-consumers-receipt.mjs,tests/migration/v2

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/plan0042-implementation-acceptance: pass: SourceAE 的同一 S/C 原 R1–R4、33阶段、四新消费者、双 reader 全部通过；R3首次408271≤540000ms、skip0。仅2.0.0本机稳定候选，正式release/accepted另按原门禁; covers=policy/evidence-boundary; reviewed=Codex-main; datetime=2026-10-10T13:34:00Z
- test/plan0042-v04-plan-refresh: blocked: v0.4独立审计两项P2已修并复核，5份文档结构合法。定向audit exit1（1 failure/12 warnings）：既有根日志索引删除阻塞，保留dirty；未测产品/未提交，不签发DOCUMENT_READY/GO; covers=policy/no-hardcode,policy/single-source,policy/verify-ir-rule-closure,policy/candidate-formal-receipts,policy/evidence-boundary; reviewed=Codex-main,independent-readonly-review; datetime=2026-10-01T16:23:42+08:00
- test/plan0042-document-refresh: blocked: v0.3正文已完成独立只读审计，范围矛盾P2已修；五份文档结构合法，proof已刷新。首次定向audit exit1，1 failure/12 warnings：工作区外部删除必需入口 docs/root/log/0000-index-log.md，保留该改动，待owner确认处理后重验和本地提交。未运行产品测试，不签发DOCUMENT_READY或产品GO; covers=policy/decision-before-code,policy/ledger-before-freeze,policy/verify-ir-rule-closure,policy/candidate-formal-receipts,policy/evidence-boundary; reviewed=Codex-main,independent-readonly-review; datetime=2026-10-01T15:07:55+08:00
- test/plan0042-main-review: pass: 主代理逐节复核版本/ABI/capability 分层、全部已知命名问题、逐符号 ledger、直接 major cutover、active/staged 边界、TDD 与同候选验收链；已纠正文档版本漂移、未决版本提前写死和告警计数漂移。仅接受本计划作为实施入口，RFC、命名冻结、代码与 release 仍为 NO-GO; covers=policy/decision-before-code,policy/ledger-before-freeze,policy/single-source,policy/semantic-verbs,policy/direct-major,policy/active-stage-separation,policy/evidence-boundary,policy/dirty-ownership; reviewed=Codex-primary; datetime=2026-09-30T07:21:34+08:00
- test/plan0042-plan-validation: pass: `aiaudit doc diagnose` valid=true；目标范围 `aiaudit audit` exit 0、blocking 0、容量 warning 2（正文长度、原始字节数）；`git diff --check` exit 0 且新文件 no-index 空白检查通过。仅证明文档，未批准 RFC 或实施; covers=policy/decision-before-code,policy/ledger-before-freeze,policy/evidence-boundary; reviewed=Codex-plan-agent; datetime=2026-09-30T07:11:59+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

F/B4/B5本机收口；整Plan及release未完成。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

沿Decision0001的G0 Source批准推进OFSL独立交付；保全S48/F；不要求OFSC源码/程序/配置/接受。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

G0/G1、I0/META6.6已签认；G0 Source批准见Decision0001。S48/F、Root8/六原件及B复用0、optional/partial保留；loader12项/skip0和tooling20阶段记录见Plan0045。OFSL自身required平台、Runtime/Provider权限、安全、manifest及独立消费者仍须验收；OFSC专用适配归下游，release未完。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.18 | 2026-12-01 | G0 Source批准唯一来源见Decision0001；原366/351历史与既有验收边界保留。
- 0.17 | 2026-11-03 | 普通稳定A/B/C合同及初始基准提案；实现待验。
- 0.16 | 2026-11-03 | 区分旧迁移与当前交付，保留冻结要求。
- 0.15 | 2026-11-03 | 更正本批误号0.13。
- 0.13 | 2026-11-03 | 同步当前2.8.1与366行批准入口，明确独立交付边界；保留required平台、安全及历史证据。
- 0.12 | 2026-10-17 | 记录full5/strict不完整及定向补验；新Source/A/B和正式验收待闭。
- 0.11 | 2026-10-17 | 原feature版本入口纠为openfsn.package.json；状态与审批范围不变。
- 0.10 | 2026-10-17 | 记录I1/I2局部证据与I3未闭边界；CI归OFSL，保留旧证据，按用户要求收尾后重启续接。
- 0.9 | 2026-10-17 | I0正文独审通过；旧proof缺口阻提交，先做不依赖其的I1开发，不启用证据复用。
- 0.8 | 2026-10-17 | I0推进：META正式修订、三文23项草案已审；标题门禁阻塞，产品未改，351项批准和S28保留。
- 0.7 | 2026-10-17 | 沿原配置完善独立包/版本、默认模块及包库、显式多包合库与冲突零写预检、真实依赖闭包和增量证据合同；旧调度压缩、已批351行沿用，现行formal冲突先受管修订；仅方案未实施。
- 0.6 | 2026-10-03 | 明确首批规则/fixture闭合与排除边界，G0/G1及后续命名/交付gate保持pending；根日志已恢复，全局audit待主代理。
- 0.5 | 2026-10-02 | 补充G0既有runner迁移适配、GREEN失效与失败候选恢复、获批Foundation Runtime/C ABI写集、active/staged边界；产品项pending，DOCUMENT_READY blocked。
- 0.4 | 2026-10-01 | 增补无硬编码权威输入、完整candidate输出/root隔离、v2 fixture mutation、命名golden与显式deliveryRoot；out_version保留/变更条件化；定向审计因既有根日志索引缺失阻塞，不签发产品GO。
- 0.3 | 2026-10-01 | 校正 RFC/版本与冻结候选；补 Future ownership、VIR-023闭合、正式consumer/AIAudit receipt、生命周期路径和授权签审。
- 0.2 | 2026-09-30 | 汇总命名审计问题、版本决策、逐符号冻结顺序、TDD 与双轨候选验收门槛。
- 0.1 | 2026-09-29 | 由 AIAudit 创建最小 PlanV1 骨架。
