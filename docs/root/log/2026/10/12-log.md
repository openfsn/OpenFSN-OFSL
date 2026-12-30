---
id: ofsl-root-log-2026-10-12-local-candidate-evidence
protocol: aiep@1.0
template: LogV1
type: doc.log
status: active
module: root
version: "1.0"
datetime: "2026-10-12T08:47:59.284Z"
---

# title [OFSL 2.0.0 同源候选 S12 失败证据与生成物布局修复及后续新 Source 验收记录]
> 要求：用一句话概括本日志覆盖的项目或范围。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。软件项目示例：开发日志；文档项目示例：修订日志。

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[根级共享日志索引](../../0000-index-log.md)

## overview [说明]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

记录 Plan0042 唯一产品主线的同源候选事实、失败原件及后续修复，供 OFSL 与 OFSC 维护者判断固定兼容组合。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

main 在 S11 布局调用修复后受控冻结 S12。S12 完整链再次发现 baseline WASM 采集读取旧路径；保持原冻结证据，在 main 最小修复后才能创建新 Source。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 与 OFSC 维护者、Plan0042/Plan0046 责任人和独立验收者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

仅记录 Windows x64 本机候选与对应隔离消费者的实际证据；G0/G1、跨平台、formal release-binding 和正式发布分别待闭。无 push、安装升级、系统环境修改或外部 Junction 写入。

## recordFormat [记录格式]
> 要求：给出单条记录的复制即用模板。含 ### 示例行的模板必须放进语言标注为 markdown 的围栏代码块，避免示例标题被解析为真实子节。条目字段：类型、摘要必填；涉及、备注可选。

```markdown
### YYYY-MM-DD-N [标题]
- 类型：验证
- 摘要：记录本次事实与结论边界。
- 涉及：受影响的文档或原始证据入口。
- 备注：说明未验证范围和剩余门禁。
```

## records [记录]
> 要求：每条记录一个三级标题，格式 ### YYYY-MM-DD-N [标题]，N 为同日内从 1 递增的序号，保证 id 全文唯一。新记录写在本节最上方（最近在上）。条目正文用无序列表写：类型（软件项目示例：feat、fix、docs、refactor；文档项目示例：新增、修订、重写、废弃）、摘要（一句话说清发生了什么）、涉及（可选，受影响的文件或章节）、备注（可选）。普通日志及分片须至少保留一条合法记录；metadata.module=root 的规范根索引可在初始化时没有近期条目，但必须使用空分片 sentinel，且近期区唯一内容为 `- 暂无近期条目。`，不得留白或伪造条目。索引近期项只保留紧凑摘要，并逐项链接合法分片及其原始 rawSHA256，不在索引记普通日志正文。维护者通过受管文档流程管理归档与分片。

### 2026-10-12-6 [Generator 精确批量编排通过局部门禁，待S15完整链]
- 类型：修复
- 摘要：产品2.0.0；main本批新增精确--modules，空项/重复/unknown/互斥输入写前拒绝。批量与逐模块生成raw bytes相同；Native全生成→全check两阶段、WASM严格check不减，原OFSTD11units所需33次Generator子进程归并3次，不改模板/契约/ABI/CMake/540000ms。测试夹具自有temp生成，候选evidence不复制主仓旧产物；conformance显式布局在真实父绑定RED→GREEN，原守卫不变。
- 涉及：中央focused62+8全部pass、0skip。ci:tooling首轮metadata组合90s超时124，151测试已过仍不能当CI过；同环境限并发4定向151过83.339s，无改善不采用。五回归迁入既有Generator checker，生态原HEAD脚本及全部断言保留、FAST17/tooling20原预算不变。最终ci:tooling UTC13:59:48.526–14:03:12.631Z，exit0、wrapper204105ms、自报200.9s；metadata40.9s、Generator21.6s；生态128、原物化2、新回归23通过，package-config35pass/1原Windows EPERM skip。原件temp/p46retry14/main-generator-build-batch-{focused-02,focused-complement-01,ci-tooling-01,ci-tooling-02}.log/.json及main-ecosystem-concurrency-4-diagnostic-01；独立review无P0/P1/P2阻塞。
- 备注：S14冷预算NO-GO证据保持；S15七helper仅身份映射（原reason改S15文案），尚未创建Source。正常hook提交后受控同版本新冻结，实际注入现有LLVM并执行全新同源原冷R3/R4/35项、finalize、四隔离消费者、strict reader。局部门禁不替代候选/G0/G1/跨平台/formal release；无push或正式发布。
### 2026-10-12-5 [S14 冷 R3 超出原预算，冻结 NO-GO]
- 类型：验证
- 摘要：产品2.0.0；Source=temp/p46fresh/s14@bc76dff7a062121d5bd2d23e168384eb36e0d85d，Output=Source/temp/run-final-1。原R1/R2与13项前置通过（inventory预期exit2；readback351行/20片；migration36/36、SDK14/14）。冷R3四stage全executed且功能通过，wave1=168068、wave2=54551、aggregate=20847、bindings=366408ms；Native102/WASM102/shared112/public158/skip0。总609928>540000ms，原预算assert真实exit1，不能关闭候选。
- 涉及：logger实际UTC12:35:22.130–12:45:38.814Z、616684ms，OS exit1；原件temp/p46retry14/s14-r3.log/.json/.launch.json/.process.json及Source/temp/run-final-1/temp/ofstd/v2-green/ofstd-green-failure.json。代理launch记录LLVM意图路径却漏实际注入，继承值未保存；root此前确认绑定的结论撤回。新增s14-r3.environment-observation.json说明，未改原件。R3实际Native用VS14.44 cl.exe、WASM用Emscripten em++.exe，尚无证据把超时归因于LLVM变量。首次前置outer argv多传node.exe，13项原runner未启动；确认无stage产物后修正argv执行尚未运行过的前置，保留outer及outer-02两个记录。
- 备注：S14不R4/cutover/35项/finalize/四fresh消费者/strict reader，不缓存重放；S6–S14证据保护。main@bc76dff7独立原bindings性能拆时诊断在本轮temp进行，不是新候选证据。先定位并补最小回归、匹配门禁和正常hook提交，再同版本新Source完整链。G0/G1、跨平台、formal release未闭，无push或发布。
### 2026-10-12-4 [main coverage 工作负载修复与原门禁预检通过]
- 类型：fix
- 摘要：shared C++插桩编译按既有翻译单元序号分配对象路径，消除Windows绝对源路径与同名源碰撞；coverage仅用本仓temp普通目录，校验realpath、独立mkdtemp、自述及self-clean。HTTP原helper从当前Registry/IDL沿唯一emit context与owner模板生成自身fixture，保留原7case、真实loopback/流读写/权限断言，未扩Networkprofile。
- 涉及：CPP路径RED exit1捕获非法对象与同名碰撞，GREEN8/8；HTTP RED PID21028 exit1、3项ENOENT，GREEN PID3576 exit0、7/7；Generator projection PID29532 exit0、5/5，均无skip。原件见temp/release-coverage-cpp-fix-20261012及temp/release-coverage-http-fix-20261012。独立main crypto输入构建exit0，原coverage-cpp实际11:49:25.052–11:50:58.821Z，行87.92≥80/分支70.11≥70%。首组合preflight因root漏SDK编译前置导致TS无SDK.js而exit1，CPP独立passed；补原14个active SDK编译后TS于11:52:57.379–11:53:22.284Z实测行75.07≥75/分支70.93≥65%，followup exit0，不重跑已通过CPP。日志temp/p46retry13/main-coverage-preflight-build-01、main-coverage-preflight-gates-01、main-coverage-ts-preflight-02的.log/.json；不作为候选proof。
- 备注：npm run ci:tooling UTC11:56:15.104–11:58:55.886Z，exit0、wrapper160782ms、自报159.7s，日志temp/p46retry13/main-coverage-layout-ci-tooling-01.log/.json。独立review无P0/P1；temp标准容器自述分支与Junction专项负例两P2后置，非实测逃逸。root复核未改flags/输入/阈值/失败分类。准备正常hook本地提交后再冻结S14；S13原件仍NO-GO，S14未创建，完整链及四fresh消费者/strict reader待执行，G0/G1、跨平台与正式release未闭。
### 2026-10-12-3 [S13 原候选完整链因 coverage 工作负载保持 NO-GO]
- 类型：验证
- 摘要：版本2.0.0；Source=temp/p46fresh/s13@52271bb015f847de0fdd505b2d0c3b8e5d8afa75，candidate=ofsl-v2-a646fc6333488608，Output=Source/temp/run-final-1。R1/R2、SDK14/14、冷R3四mode全部executed（521228/540000ms；Native102/WASM102/shared112/public158/skip0）、R4六direct build、modules Native130/WASM114/skip0、version39/39及precutover/apply通过。
- 涉及：原release build-all未传--module，动态35项；PID27208，UTC10:55:14.514–11:23:49.467，logger1714953ms、exit1；OS waiter11:24:16Z确认exit1，该时刻仅观察值。13项通过，第14项profile:crypto:check:release失败，21项未运行。前baseline/WASM路径修复已通过；coverage-ts的HTTP测试读旧dist/ts/network_http/owners/HTTP.ts失败；coverage-cpp把Windows绝对源路径拼入对象文件名导致clang++ invalid argument。两项均未得覆盖率数值，不降低阈值。原件temp/p46retry13/s13-build-all-release.log/.json/-process.json及Source Output/reports/build/build-all-2.0.0.json、reports/release/2.0.0/audit_report.json。
- 备注：full CI自身1297.3s exit0，允许skip另按原报告；candidate Chromium通过。局部通过不关闭候选。冻结S13原件保留，不capture/finalize、执行四fresh消费者或strict reader；main最小修复后才能取新Source。G0/G1、跨平台和正式release未闭，无push/发布。
### 2026-10-12-2 [候选 baseline 与 WASM 物理路径修复通过 main 门禁]
- 类型：fix
- 摘要：沿既有 release layout resolver 修正 baseline collector、diff/audit 与 OFSTD WASM checker 的物理路径；Source 的 IDL/C API 和 receipt 逻辑路径保持原合同，未增加旁路或跳过候选 WASM gate。
- 涉及：四 profile 回归先因读取旧 dist 路径失败；WASM RED 四个失败中一项捕获真实制品路径故障，三项为既有内部步骤的测试导出入口缺失。最终 focused 44/44、fail0、skip0；7个相关脚本 node --check 均exit0。原件见 temp/release-wasm-layout-fix/red.txt、focused.txt、node-check.txt。
- 备注：中央 npm run ci:tooling 实际exit0，PID19436，UTC09:56:34.807–10:00:17.095，wrapper222288ms、自报221.0s。ecosystem-delivery128/128、package-config35pass/1symlink权限skip、evidence-blockers36/36。原日志 temp/p46retry13/main-release-baseline-wasm-layout-ci-tooling-01.log/.json。独立复核无P0/P1；候选hash/size篡改负例和legacy专项补测为非阻塞P2后置。尚未创建S13 Source，S12原件仍NO-GO；不据局部修复声明最终候选或正式release通过。
### 2026-10-12-1 [S12 完整候选链保持 NO-GO]
- 类型：验证
- 摘要：版本2.0.0；Source=temp/p46fresh/s12@b2b2829d7f33d02314ce8bc381f36da5b2ed8845，candidate=ofsl-v2-d1dfba930634589c，Output=Source/temp/run-final-1。R1/R2、SDK14/14、冷R3四mode全部executed（471587/540000ms；Native102/WASM102/shared112/public158/skip0）、R4六direct Native/WASM build、modules Native130/WASM114/skip0、version39/39及precutover/apply通过。
- 涉及：原release build-all未传--module，动态35项；PID15292，UTC08:46:46.148–09:05:30.837，OS与logger均exit1。13项通过，第14项profile:crypto:check:release失败，21项未运行；extract-baseline:159误读Source dist/wasm/crypto/exports.cmake，真实制品在候选generated/wasm。原件为temp/p46retry12/s12-build-all-release.log/.json/-process.json及Source Output/reports/build/build-all-2.0.0.json。
- 备注：full CI自身30步骤通过（自报1034.3s），独立candidate Chromium/WASM通过；CI中package-metadata symlink EPERM、P005一项和legacy crypto browser各skip一项，未计作通过。未capture/finalize、四个fresh消费者、strict reader或最终AIAudit；Source HEAD与clean状态保持。S12不重放使绿。main新回归先4个profile失败后31/31focused通过，仅证明布局修复；OFSTD WASM检查的同类下游读取仍在本批修复。G0/G1、跨平台和formal release未闭。
- 关联：[Plan0042](../../../../_tooling/plan/0042-v2-public-naming-freeze-optimization-plan.md)、[Plan0046](../../../../_tooling/plan/0046-openfsn-ecosystem-config-version-artifact-plan.md)。

### 2026-10-12-7 [Generator 批量编排最终源码通过工具链与安全审计]
- 类型：修复
- 摘要：保持2.0.0；两份测试用固定脚本入口、有限CLI分支、显式父环境与布局绑定，保留真实argv、零写/原始字节/后续漂移断言及30000/60000ms、2/4MiB。env79键逐键逐值相等，focused11/11、skip0；独立只读复核无新增阻塞，不改安全规则/allowlist。
- 涉及：audit-02仍因危险shell调用形状失败，原件保留；修正后audit-03 UTC14:33:56.540Z exit0、changed28/failures0/warnings18。ci-tooling-03在与审计并行的一轮于executable-contracts原90s超时124，原件保留，不推断必然根因或计为通过；审计结束后单独执行ci-tooling-04，UTC14:34:14.502–14:37:40.471Z exit0/self204.8s/wrapper205969ms，metadata45.2s/Generator20.6s/executable70.4s，原20stage/全部覆盖与各90s预算不变。证据temp/p46retry14/main-generator-batch-audit-{02,03}.json、main-generator-build-batch-ci-tooling-{03,04}.log/.json及真实launch绑定；codegen-kit0.8.0仅本地pack，不发布。
- 备注：S14冷R3仍NO-GO，不重放或改写；下一步正常hook本地提交、同版本受控S15新Source与原完整链。局部通过不等于稳定候选、G0/G1、跨平台或正式release闭合；无push/发布。

### 2026-10-12-8 [S15 冷 R3 与 R4 通过，完整候选链在旧 WASM 合同断言失败]
- 类型：验收
- 摘要：产品2.0.0；S15 Source=ec8a8348bf4adb5e51d97e9b55cb2756d6513f56，clean；candidate=ofsl-v2-1a4b2060840eb71a。冷R3四mode全部executed，466036/540000ms，Native102/WASM102/shared112/public158；R4六direct build、SDK14/14及version39/39均pass/skip0，MODULES_GREEN 41183/120000ms，Native130/WASM114。R4成功runner不透出逐profile TAP skip行，receipt为0；不伪称独立核过这些raw行。
- 涉及：precutover/apply通过。原35项6pass，第7fullCI crypto-wasm 1pass/2fail/skip0、实际OS1，28项未跑；PID24036，logger UTC15:21:59.564–15:31:36.155Z。build report571109ms，失败CI stage546379ms；各step实际完整继承环境并只覆盖任务进程LLVM22.1.8，launch记录真实ProcessStartInfo值。原件temp/p46retry15/s15-build-all.{log,json,launch.json,process.json}、s15-failed-chain-observation.json及Source/temp/run-final-1/reports/build/build-all-2.0.0.json。
- 备注：assertWasmBuilderContract仍要求旧逐模块verify形状；当前builder为精确batch planner，一次严格check后进入CMake。main原定向RED0pass/1fail/skip0捕获同错误，开发写集仅tests/crypto/check-crypto-wasm.mjs，保留check/layout/candidate/receipt/先验证后CMake与原SHA256运行语义断言。S15冻结NO-GO；不复跑/改旧产物或摘要，不capture/finalize、四最终fresh消费者或strict reader。匹配门禁、正常提交后同版本新Source继续；G0/G1、跨平台、formal release未闭，无push/发布。
