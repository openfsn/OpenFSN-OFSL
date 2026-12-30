---
id: ofsl-root-log-2026-10-14-sdk-efficiency-and-candidate-evidence
protocol: aiep@1.0
template: LogV1
type: doc.log
status: active
module: root
version: "1.0"
datetime: "2026-10-13T17:32:09.556Z"
---

# title [OFSL 2.0.0 本机稳定候选的 SDK 效率整批修复、原门禁与冻结边界事实记录]
> 要求：用一句话概括本日志覆盖的项目或范围。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。软件项目示例：开发日志；文档项目示例：修订日志。

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[根级共享日志索引](../../0000-index-log.md)

## overview [说明]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

记录 Plan0042 唯一产品主线的本机修复、原门禁、同版本冻结与消费者验收事实，提供可验证交付依据。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

S25 原 pre-R3 metadata 在既有90秒预算失败；main归并相关性能和过时测试后集中验证，禁止每次诊断创建新Source。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、主代理与独立验收者，以及后续真实消费 OFSL 的 OFSC 责任人。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本日志只承载本机证据；保持 OFSL 2.0.0 及独立工具版本，旧Source/manifest/receipt/raw保全。完整候选与正式治理、外部消费、跨平台和发布分别判定，不推送或发布。

## recordFormat [记录格式]
> 要求：给出单条记录的复制即用模板。含 ### 示例行的模板必须放进语言标注为 markdown 的围栏代码块，避免示例标题被解析为真实子节。条目字段：类型、摘要必填；涉及、备注可选。

```markdown
### YYYY-MM-DD-N [标题]
- 类型：fix
- 摘要：说明真实修改与适用验收。
- 涉及：权威路径与证据。
- 备注：退出码、范围与未完成项。
```

## records [记录]
> 要求：每条记录一个三级标题，格式 ### YYYY-MM-DD-N [标题]，N 为同日内从 1 递增的序号，保证 id 全文唯一。新记录写在本节最上方（最近在上）。条目正文用无序列表写：类型（软件项目示例：feat、fix、docs、refactor；文档项目示例：新增、修订、重写、废弃）、摘要（一句话说清发生了什么）、涉及（可选，受影响的文件或章节）、备注（可选）。普通日志及分片须至少保留一条合法记录；metadata.module=root 的规范根索引可在初始化时没有近期条目，但必须使用空分片 sentinel，且近期区唯一内容为 `- 暂无近期条目。`，不得留白或伪造条目。索引近期项只保留紧凑摘要，并逐项链接合法分片及其原始 rawSHA256，不在索引记普通日志正文。维护者通过受管文档流程管理归档与分片。

### 2026-10-14-10 [Plan0042本地提交完成与fast预算阻塞]

- 类型：验收
- 摘要：已批G0/G1实施、过时兼容删除与输出隔离已正常提交68042d92bb27bcf407e4c1154ea233655eb6d4cb，共107任务文件；审计配置bf5cd6a77d5ef0d9ebb19d5d0838442c1e4d94e6独立提交。
- 门禁：产品提交前npm audit exit0，官方audit summary.failures=0；正常pre-commit/commit-msg通过。原full CI30/30 exit0、1337.4秒；原3 TAP skip单列，详见上条记录。
- 测试：两个未提交夹具改动分别4/4与14/14、skip0聚焦通过并经独立复核；browser负例保持正式resolver/loader和真实文件变更拒绝，Foundation只复用同worker真实官方编译seed，原关键断言保留。不是新候选完整验收。
- 阻塞：原fast r9 PID26708 exit124，metadata90秒超时，迟到153/153、89.345秒不能回填；r10 PID45556同样exit124，配置合批194项193pass/1原skip/0fail、92.194秒没有净收益，已精确撤销。
- 试验：active14集中编译原4/4、skip0通过，但OFSTD单例135.535秒、总181.436秒不能支持fast90，两个试验文件已精确撤销；仅保留此前两个独立验收dirty。复制补证仅6次叶覆盖1045字节，不能据此删除阶段。独立只读复核未找到新的可授权小写集；代码及环境根因均未证实，不盲重跑或猜测改动。
- 证据：temp/p42-approved-batch-20261014/main-fast-ci-r9-batched-fixture-cost.*、main-fast-ci-r10-original-runner-batch.*；temp/p42-active-sdk-fixture-batch-development-20261014/raw/result.json及独立验收报告；复制补证及两夹具原始记录保持。
- 边界：S28 detached631299fa605153be8bc445b03126210211909da2及原Source/Output/manifest/receipt/raw不变，未创建新Source；Plan0042唯一产品主线、版本2.0.0/kit0.8.0保持。B4/B5新A/B、正式权责签审、跨平台、真实OFSC、release-binding及发布pending，不push或发布。
### 2026-10-14-9 [Plan0042已批实施主仓完整CI通过与后续验收边界]

- 类型：验收
- 摘要：已批G0/G1沿唯一DSL/Compiler/Generator实施并删除过时deferred兼容后，主仓原npm run ci通过full30/30；Native及全局交付面适用的本机完整CI已通过。产品版本仍为OFSL2.0.0/codegen-kit0.8.0，0042为产品真源、0045调度、0046布局。
- 完整门禁：PID28380，UTC2026-10-14T11:42:57.610Z至12:05:20.868Z，exit0，profile=full共1337.4秒。metadata82.3秒、模板42/42、可执行契约23+17、SDK owner65/65、crypto矩阵166/166通过；OFSTD Native176.9秒、WASM124.9秒、矩阵159.0秒通过。原stdout/stderr/process见temp/p42-approved-batch-20261014/main-full-ci-r9-original-pack-entry.*，不扩大为未核实的向量数量。
- 原3 TAP skip：当前环境EPERM不能创建文件symlink；platform P005相关source-free C++ --ci-json用例跳过；默认Crypto浏览器因dist/wasm/crypto资产缺失未执行。skip不是实跑浏览器验收，改后新Source真实三浏览器各136仍pending。
- 快门禁：原ci:fast r8 PID35900，UTC2026-10-14T11:37:17.090Z至11:39:35.347Z，exit124，metadata原90秒预算超时；子TAP153/153、suite114604.3584ms及scope2/2不改变父门禁失败。原stdout/stderr/process保全，未放宽预算，full通过不代表fast预算已通过。
- 候选边界：main HEAD仍bd122b17945600dbc23fe9fe4ef4f2bd60fe30e9，本轮未stage/commit或创建新Source。S28 detached631299fa保持clean及冻结原件；旧35/full30/真实三浏览器/四普通消费者/strict2389仅为历史Source证据，不能替代改后候选验收。
- 后续：audit/正常hooks本地检查点、一次新Source冻结及原同源A/B链、正式权责签审、跨平台、release-binding、真实OFSC、发布仍pending；B4/B5保持partial，不作正式OFSL发布完成声明，不push或跨仓写。
### 2026-10-14-8 [Plan0042已批合同集中实施与门禁阻塞保全]

- 类型：实现
- 摘要：用户授权主代理采用原建议推进G0/G1，沿Plan0042唯一产品主线集中实现；OFSL2.0.0/codegen-kit0.8.0保持，0045只调度、0046只承载布局。351行审批映射已记录，不代有权维护者正式签审。
- 实现：G0独立expected关键字面断言、逐字段批准复用、blocked严格null、resource逐叶图、唯一caseAllocation表达及版本守卫；Foundation的Version/Capability owner分开、Status.message/name，C执行符号ofsn_executor_run_one保持SDK runOne语义；生成C++ OFSLError含module/code/name/message；删除deferred旧参数兼容。受限DSL仍是唯一书写面，IR/IDL由原Compiler生成，SDK由原Generator生成。
- 布局：候选dirty-state和formal command receipt绑定各自Output；真实路径拒绝检查保留。当前公开catalog覆盖Foundation真实头闭包；旧测试夹具按原registry/IDL/renderer补齐，不降低产品guard。共享OFSTD编译仅同worker复用真实官方编译结果，原两次Generator和完整输入字节对照保留。
- 聚焦：G0模型26与集成74、C++错误11含真实编译/运行、Output隔离17、Foundation实际生成5、浏览器交付夹具4、关联头夹具43均通过；这些不是新Source完整产品验收。浏览器夹具4不代表真实三浏览器各136。
- 门禁：完整原fast/full尚未通过。fast r5 metadata82.7秒通过后在旧Foundation断言失败，已修；fast r6原90秒超时；full r6 metadata/契约通过后4个browser夹具失败，已修。full r7 PID12708 UTC10:58:03.255Z至11:01:42.758Z exit124，metadata原180秒超时；子TAP153/153与scope2/2不改变父门禁失败。原失败日志保全，不放宽预算或注入静态工具证据；唯一工具摘要读取成本继续有界处理。
- 证据：temp/p42-approved-batch-20261014的各main-fast/full原stdout/stderr/process；各p42-*开发/测试/独立验收目录保留。提交集合只读复核84普通文件及12官方doc-op，未stage/commit。
- 边界：main仍bd122b17945600dbc23fe9fe4ef4f2bd60fe30e9；S28 detached631299fa干净、旧Source/Output/manifest/receipt/raw保持；未创建新Source。必须门禁/audit/正常hook提交后才受控冻结一次新Source并验A/B。正式G0/G1权责签审、跨平台、release-binding、真实OFSC及发布pending，不push或跨仓写。
### 2026-10-14-7 [Plan0042缺口复核与351行审签准备]

- 类型：文档
- 摘要：沿Plan0042核查B4/B5/G0/G1；B4/B5改partial，本机S28验收及cc9ced29正常提交已证，完整同源A/B、正式binding和全Plan closeout仍pending。无新已证实产品故障，未重跑产品链或建Source。
- G0：Source freshness、resourceResult null比较、candidate roots传播和生态版本入口已实现，既有Report纠正旧事实并列expected同算法独立性、历史authority范围、row/null/resource叶、roots/caseAllocation表达及版本守卫等签审项；Decision保持draft。
- G1：原入口只读提取14 units/351行（262method/68type/7global/14container）；expected历史decision-reviewed351，不代当前批准。Future已批合同与crypto/filesystem/owner-local既有授权保留；Foundation owner、SecureRandom/Executor候选及剩余逐符号authority待审。
- 限制：两ledger官方currentStatus start被title-regexp拒绝，原件未改，旧标题加固后置；Report findings初始2479/2106>2000拒绝后以1959字答案通过官方流程，原失败及答案保留，无直接编辑或门禁放宽。
- 证据：temp/plan0042-gap-review-20261014-01/g1-live-review-preparation.json及README是只读审查事实，不是方案/ledger/approval/registry/runner或Compiler输入；官方过程raw保存在temp/p46retry28/final-governance/gaps-*。两个独立只读核查已由主代理甄别复核。
- 边界：S28 Source631299fa、Output及冻结manifest/receipt/raw保留；跨平台、真实OFSC、正式release-binding/发布单列pending。本轮仅受管文档与精确doc-op，提交须再过audit/正常hook，不push/发布或跨仓写入。
### 2026-10-14-6 [OFSL 2.0.0 本机稳定候选完整验收通过]

- 类型：验收
- 摘要：Plan0042唯一产品主线本机验收闭合；OFSL2.0.0/kit0.8.0。S为冻结检查点，同版本Source28仅因真实browser布局源码修复创建；治理HEAD前进不重建。旧失败Source/Output/manifest/receipt/raw保持原状态。
- 身份：Source `temp/p46fresh/s28`，HEAD631299fa605153be8bc445b03126210211909da2，Output=Source/temp/run-final-1，candidate ofsl-v2-4a067e0f6741d56a。完整Git tree、排除anchor声明树及迁移投影摘要分别比较，详见strict reader原记录。
- 前置：原十三步到R2通过（inventory exit2为预期RED）；冷R3四executed386638/540000ms、102/102向量及skip0；R4十条exit0、modules Native130/WASM114/skip0、28204/120000ms、SDK14/version39/skip0；cutover两条exit0。
- 完整链：无--module，35/35passed，2802064ms；顶层PID41428 UTC2026-10-13T21:28:42.5866634Z–22:15:27.7093998Z exit0。fullCI30/30、1069.2s；原TAP3skip（EPERM、platform --ci-json、默认crypto浏览器缺资产）保留。候选crypto Chromium另实跑；第34三browser各136/full-vector/11units/skip0/exit0，WASM receipt GO；最终15 gate通过。
- 最终：原capture/finalize各0；36008B cutover-applied原件保全。final-green revision6，35项及2389对象（packages17/sdk2369/releaseReports3），manifest/receipt完整摘要见原记录，不回填旧候选。
- 消费者：原四checker/observer各一次均0，PID crypto54580/ofstd45032/filesystem41324/logger54396；普通目录、独立node_modules、无links，包2.0.0及scan违规0。crypto/ofstd实跑WASM SHA256/SecureRandom；filesystem/logger仅function smoke，无typecompile/full运行语义。指定7env键父进程缺席，实际剥离6构建键，KEEP1；不扩大为空cache/userconfig专门闭包。
- strict reader：PID20464 UTC22:20:07.5225922Z–22:20:14.1749280Z exit0/validated；Source clean、IR/IDL unchanged，cutover/final身份、35/2389及四profile版本通过。额外consumer observations由独立验收证明。
- 证据：`temp/p46retry28/`的full-chain-independent-acceptance/report.md、crypto-ofstd-consumer-acceptance/report.md、filesystem-logger-consumer-acceptance/report.md，以及s28-build-all/strict-reader原日志、final-readback、s28-isolated-consumers与final-governance原件。辅助验收JSON键顺序误拒绝经结构比较修正，不是产品漂移。
- 治理：只官方answer/preview/apply、真实audit和正常hook本地提交；G0/G1、B4/B5、跨平台、正式binding、真实OFSC及发布pending。不强制Plan done，不push/发布或跨owner/Junction写入。
### 2026-10-14-5 [S27失败保全与browser候选输出布局修复]

- 类型：fix
- 摘要：S27固定Source59bf02f0060ef1bf4853d7f32bbde1fca47e2915，candidate ofsl-v2-19672e1f31e40de1。原pre-R3十三步、冷R3四mode executed480462/540000ms、R4十命令与cutover通过；原35为33pass/第34 OFSTD release fail/第35 audit未运行，fullCI30/30、1422.4s、3原TAP skip。顶层PID51416 UTC2026-10-13T19:40:40.7141480Z–20:39:59.2525781Z exit1；原Source/Output/receipt/manifest/raw保留NO-GO，未capture/finalize。
- 涉及：唯一browser checker在validateBrowserDelivery调用原manifest validator时漏layout，三个engine均回读Source/dist而非分离Output/candidate的C++ source manifest。main仅现有checker与既有test两文件修复：复用严格输出binding resolver，显式传同Source的layout/registry/consumer。没有新增兼容alias/fallback、第二validator或版本后缀函数；测试临时目录改稳定语义名并核realpath后清理。
- 验证：focused RED PID55060 exit1、12pass/4fail；GREEN PID55088 exit0、16/16/skip0；owner dispatch5/5/skip0。两独立只读审查未发现第二个同类漏参或本批已证实缺陷。main三个真实browser顺序各一次：Chromium52484、Firefox49508、WebKit15764，UTC20:44:06.384Z–20:44:34.381Z，全部exit0、full-vector136/11units/实例隔离11/skip0。仅main诊断读取旧制品，不能回填S27或签新候选。
- 验证：main原fast PID38480 UTC20:44:50.875Z–20:48:42.345Z exit0、17/17、230.9s；最后证据85/85/skip0、62.7/90s，全TAP313tests/312pass/1原EPERMskip。断言、原预算、full30/动态35不减。匹配验证后正常audit/hook提交，再一次受控同版本refreeze，原冷链及最终验收待新Source。
- 证据：`temp/p46retry27/full-chain-independent-acceptance/report.md`、`browser-delivery-layout-development/*`、`delivery-layout-related-callers-review/report.md`、`browser-delivery-layout-independent-review/report.md`、`browser-delivery-layout-runtime-acceptance/summary.json`及`temp/p46retry25/main-preflight/fast-browser-layout.*`。三browser记录helper初次元数据路径错误发生在runner启动前，单列保留，不计浏览器重试。
- 备注：保持OFSL2.0.0/kit0.8.0及Plan0042唯一产品主线；G0/G1、B4/B5、跨平台、正式binding、真实OFSC及发布pending。新Source只因真实源码修复，不因治理HEAD前进或每个诊断创建；无push/发布、安装或旧冻结原件改写。
### 2026-10-14-4 [S26原门禁超时保全，元数据文件worker批次验证]

- 类型：fix
- 摘要：S26固定Source447c509ec7c072d03c63330a77255a95112370c9，原01–08符合合同，inventory2为RED；09-fast124，metadata90秒超时，9pass/1timeout/7未跑，10–13未运行，R2/R3未开，保持NO-GO。顶层PID41104 UTC18:12:10.686Z exit1；迟到137/137及scope2/2不回填，原Source/Output/receipt/raw全保。
- 涉及：main仅package.json原生态21文件第一组worker限4，137断言、scope2及原90预算/17/full30/动态35均不减；另删唯一TypeScript编译入口一行EOF空行，无行为变化、新API或版本后缀。原私有micro确定pack guard realpath9901次/6.366s，但仪器不能外推组合86.094s。
- 备注：Windows native resolver候选合同36/36/skip0，受控每版10000guard原JS4.771s/native8.436s（慢76.8%）；独立review复核，不推荐。候选owner、新测试及CI登记已全部撤销，不冻结、不将其GREEN签性能成功。当前优化版并发2对照PID34904，137/137/skip0、105.914s超过90，scope未跑，该参数不采用。详见`temp/p46retry26/metadata-remaining-hotspots-diagnosis/report02.md`、`owned-path-native-resolution-development/final.report.json`、`owned-path-resolution-code-review/report.md`、`optimized-metadata-concurrency-acceptance/report.md`。
- 备注：worker4当前原fast PID42816，UTC18:40:48.380Z–18:44:55.286Z，exit0、17/17、246.4s，metadata88.1/90s、第17组60.5s；raw见`temp/p46retry25/main-preflight/fast-workers4.*`。余量仍小，不宣称稳定性能；主仓前置不等于冷R2/R3或最终候选。正常audit/hook提交后按原受控同版本refreeze，保持2.0.0/kit0.8.0与Plan0042唯一主线。
- 备注：现有AIAudit0.1.45外部同版制品最新观测SHA ca977ffb8349e419b504cbbaa5d170658834913c6e32f932b2314da17d716fc6/48180400B、mtimeUTC18:20:52.5526592Z；前序178707.../48177941B另身份保留，新官方会话不串旧proof，本任务未安装升级。G0/G1、B4/B5、跨平台、正式binding、真实OFSC和发布仍pending。
### 2026-10-14-3 [提交审计拒绝子进程，物化测试改用正式编译 API]

- 类型：fix
- 摘要：原npm run audit PID29928、UTC17:54:22.981Z–17:55:16.146Z、exit1，changed-set blocking1/warning21及既有warning1；安全规则命中新增物化测试的固定argv、shell:false子进程。真实拒绝保留，未提交、未新增allowlist、不绕过hook、不创建新Source。
- 涉及：`tests/sdk/materializeEfficiency.test.mjs`；删除child_process/spawnSync，直接使用compileTypeScriptSdkPackage、正式工具链/API加载及当次batch，参数对齐build-sdk唯一编译链，不伪造JS。编译异常直接传播；仅删除进程专属error/status断言，复制、mode、刷新、回滚、hardlink、identity和owner-plan断言保留。
- 备注：定向node --test tests/sdk/materializeEfficiency.test.mjs，PID36988，UTC17:58:50.5878722Z–17:59:00.3796954Z，exit0、2pass/0fail/0skip、stderr0B；raw见`temp/p46retry25/materialize-test-direct-compilation/test.*`，失败审计见`main-docs/sdk-batch-audit.*`。主代理已复核参数及断言，后续审计/正常commit等待实测。原17/17发生在本次测试调用改造前，仅补跑受影响2项；最终Source仍跑原完整门禁。
- 备注：外部AIAudit0.1.45再次同版替换，旧docupdate_1791914313714_6b66bf63被E_ENGINE_VERSION_CHANGED正式拒绝，无直接编辑fallback。新EXE SHA774774f631807eef90b541ccb3e38cc32067b587b4d0d1d43bd29751fb141a3a/48178030B，mtimeUTC17:58:05.2201546Z，engineBuildId655c88b8ffe107e8a9d9dd0a156af610ea970ca650f6ca2f8a811297e9c1e6f0；仅用新会话继续，旧proof/raw不改，本任务未安装升级。
### 2026-10-14-2 [外部审计制品身份变化与本轮诊断证据边界]

- 类型：docs
- 摘要：本轮工具及诊断事件独立记录，旧冻结凭据不改，不将不同身份或错误尝试串作通过证明。
- 备注：私有AST断言因格式化巨大对象182秒后OOM134自行退出，非有效产品RED；修正后原实现真实RED及新GREEN可回读。文件复制第一私有探针结果被第二次覆盖，第一仅消息摘要，不伪造恢复、不作正式依据；第二原件wx保全。Windows timeout后后代继续写已独立复现，仍为后置CI可靠性缺陷，超时始终NO-GO，迟到结果不签通过。
- 备注：AIAudit现有0.1.45外部同版制品变化：旧SHA c20b15203d8a5edce7a81a306a5b2bcd8268a1f5462fee24e2f9dba7a4321df3，当前 e2c34ce5eeec8ca2e9f5abcc3186341d81d38af90b38fbbcf9805526d97b48a5/48176813B，mtimeUTC17:08:11.8938912Z，engineBuildId 4a5a2479ecf976b8b139bda7a0b398e7f79c578daa55b09c7f961a212e579d95、完整性ok/无issues。后续仅新身份新session/proof，历史绑定保留；本任务未安装升级。

### 2026-10-14-1 [S25 原元数据超时保全与主仓 SDK 效率整批验收通过]

- 类型：fix
- 摘要：保持 OFSL 2.0.0、codegen-kit 0.8.0，以 Plan0042 为唯一产品主线；Source 是冻结检查点，不是版本或新方案。S25 原失败保全后，在 main 集中修复 SDK 物化、标准库编译及过时测试，原 fast 已通过，最终候选链仍未完成。
- 涉及：`scripts/sdk/materialize-delivery.mjs`、`materialize-ofstd-package.mjs`、`build-sdk.mjs`、唯一新 `typeScriptCompiler.mjs` 及相关原测试；CI 只在既有第17组登记回归，17/full30/原动态35及原预算未改，默认文件并发未改。
- 备注：S25 HEAD `420a0057fbf698c71672d1071f2ad5ff51fad281`，原 pre-R3 fast 第10项 metadata 90秒超时，9pass/1timeout/7未跑，R2未签、R3未开。`temp/p46retry25/s25-pre-r3-continued.*`、`s25-09-fast.*` 原件保留。重复依赖初始化触及既有 Docs Junction guard 被拒；改为严格只读依赖验身，不删除 Junction，不写外部 owner。
- 备注：主仓首次原 fast PID36096 exit124，迟到137+2通过不能回填。一次私有文件并发2对照137pass/169.025s，反而比原142.071s慢；不采用、不改预算。详见 `main-preflight/acceptance.md` 与 `metadata-concurrency-diagnosis/acceptance.md`。
- 备注：当次 owner 搬运归并到唯一末尾，2轮变1轮；OFSTD 同调用复用已校验文件集，2遍变1遍。新普通文件使用 COPYFILE_EXCL 并保源mode，已有目标、目录及source link维持原语义；真实中断/hardlink碰撞完整回滚。删除两个正式dist/历史2.9.0依赖旧测试，全部有效files/exports/manifest/WASM数量及同选择版本冲突断言迁入当前隔离夹具，无skip或兼容别名，新改函数无版本后缀。
- 备注：实际 GLOBAL TypeScript5.8.3 的14 SDK仍各完整配置解析、createProgram、preEmitDiagnostics和emit；显式批次仅复用当前标准库AST，全部settings与解析模式隔离，每次现读全文，SDK源不缓存。128次解析/756次复用替代884次库解析，322个JS/d.ts集合及Buffer完全相同；最终顺序探针8.36→4.50秒有暖缓存/负载局限。TYPE2/2、copy2/2、原pack14unit 1/1、toolchain28/28。详见两个开发目录及 `sdk-efficiency-batch-code-review/report-v1.md`；P2版本身份缺口由主代理补回并随原CI验证。
- 备注：最终原 fast PID45832，UTC17:28:13.642Z–17:32:25.585Z，exit0，17/17、250.8s；metadata86.8/90s，原36(35pass/1 EPERM skip)、137/137与2/2完整；第17组81/81/skip0；总309 tests/308pass/0fail/1skip。原 argv、raw与独立记录见 `temp/p46retry25/main-preflight/fast-consolidated.*`、`consolidated-acceptance.md`。仅本机主仓前置，不是最终35/fullCI、finalize、四消费者或strict reader。
- 备注：正常本地提交后一次受控同版本refreeze，再按原冷R1–R4→cutover→动态35/fullCI→capture/finalize→四隔离消费者→原strict reader推进。G0/G1、B4/B5、跨平台、formal release-binding、真实OFSC消费及正式发布仍pending，不强闭Plan；无push/发布。
