---
id: ofsl-filesystem-public-error-contract-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: filesystem
version: "1.2"
datetime: "2026-11-02T08:25:53Z"
---

# title [文件系统错误公开合同补齐与真实双轨传播及版本隔离交付验收实施方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本方案只补齐 OFSL 文件失败的公开语义，并以真实双轨、公开消费和原有门禁验证交付。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| parent | 原始文件链 owner |
| overview | 需求、现状与授权 |
| scope | 精确范围和非目标 |
| implementationPlan | 合同、实现与验证顺序 |
| timeline | 本批阶段 |
| risks | 隐私、关闭与平台差异 |
| structuredRules | 强制规则 |
| featureList | 实施状态 |
| acceptanceRecords | 实际验收 |
| currentStatus | 当前状态 |
| versionHistory | 修订 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[原始文件资源主链计划](../../_cross-module/plan/0005-filesystem-original-chain-cross-platform-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

补齐 OFSC 冻结 node:fs 调用映射所需的文件失败原因与失败操作。OFSL 只提供基础文件语义和可机器判断的公开错误，OFSC 自行完成源 API 转换、编译及接入验收。本计划是该错误合同增量的唯一实施依据，原资源、授权与文件实现 owner 仍为父计划。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

2026-11-01 用户明确授权只在 OFSL 完成方案、开发、测试、独立审计和验收；OFSC 仅作为只读需求证据。当前 Windows/POSIX Provider 把不同系统错误折叠为 INVALID_ARG、BUSY、RESOURCE_EXHAUSTED 或 INTERNAL；整文件读和真实关闭还缺少完整传播。消费者冻结要求见 OFSC 0038 与 migration-sync-api-6_3.v1.json。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、独立审计者、SDK 消费者和 OFSC 接入 AI。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

保留现有 C 签名、OFSLError 四字段、权限和单一资源表。错误声明只从 filesystem.ofsl.ts 进入 Compiler、IR/IDL 与 Generator；不增加全局错误码、不新增 Runtime/PAL 公共面，不改变 schema major，故本方案不触发这些 RFC 条件。若实施证据证明必须跨上述边界，先停止对应变更并完成具体 RFC。用户本次已授权该模块合同增量，不重复申请一般开发许可。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| owner | 本批允许内容 |
|---|---|
| DSL/Compiler/Generator | filesystem 模块本地错误及逐函数 throws；使用原生成链更新错误表、头、导出、SDK 和 API 清单；只修真实通用缺口 |
| Core/Provider | Windows NTSTATUS/Win32 与 WASM errno 在真实失败点规范化；七同步入口、目录类型、只读句柄和关闭终态 |
| 私有 Runtime | 仅为真实 close 终态修订原 ticket 的私有关闭提交机制，不能新增公开 ABI 或第二活性表 |
| 测试/工程 | 复用现有 Native/真实 Browser WASM 和公开 C++/TS 消费夹具；增量调整 scripts/ci、scripts/sdk/typeScriptCompiler.mjs、tests/ofstd、tests/modules/ofstd 和 tests/executable-contracts 原运行器、tests/ofstd/bounded-cpp-build.test.mjs 的预算及清树夹具、tests/release/ofstdEvidenceBlockers.test.mjs 的共享调度合同、验收配置和CI说明，落实逐执行单元预算；config/ofstd-stl-allowlist.json 仅迁移本批三个源码文件既有授权行号；独立审查本批DSL增量后，仅经受管机制更新现行 docs/root/decision/0001-plan0042-g0-post-cutover-readback-contract-decision.md 的当前Source批准，保留旧批准沿革和冻结原件；运行 focused、tooling、真实full、profile/pack/materialize/readback ；本轮Provider进程树范围为 `tests/framework/run-command.mjs`、`tests/framework/windows-command-job.ps1`、`tests/framework/run-command.test.mjs`，复用本feature已登记的 `tests/filesystem/native/trustedProviderRunner.mjs` 与 `config/ofslAcceptanceCommands.cjs`；仅Provider WASM compile显式启用私有Job。 |
| 文档/版本 | 同步本批直接相关 SPEC、消费者说明、开发导航及正式验收；新 2.8.1 身份隔离交付必要包闭包 |

不写 OFSC 或任何外部 Junction；不变更未归属的 AGENTS.md；不覆盖 dist/releases/2.8.0、旧 Source/A/B、receipt、manifest、失败原件；不 push、发布或部署。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### contract [公开错误合同]

- [x] MUST 在唯一 DSL 以 @ofsl.error 声明有限的 operation/condition 组合，保留既有 NOT_FOUND=1、ALREADY_EXISTS=2。操作闭集为 OPEN、READ、WRITE、CLOSE、STAT、FSTAT；每项错误均有固定本地编号和生成宏。
- [x] 原因按真实边界选择：不存在、父组件非目录、目标目录、OS 访问拒绝、OS 操作不允许、无效描述符、非法参数、无空间、只读介质、进程/系统句柄耗尽、内存耗尽、占用、I/O、名称过长、不支持、链接限制、文件过大、已存在、中断、未分类。每操作仅声明实际可发生的组合；未知组合 MUST 保守返回该操作的未分类错误，禁止猜测为 NOT_FOUND 或 I/O。
- [x] 机器控制流 MUST 使用 Generator 生成的 code/宏；name/message 仅诊断。消费者文档公开 code 对应的规范化操作和原因及平台差异，不要求消费者解析 name 或 message。原始 errno、NTSTATUS、GetLastError 数值/文本、路径、URI、句柄、owner/grant/token MUST NOT 进入错误对象。
- [x] 授权拒绝、错误 owner/代数/实例、撤权与关闭 token 的原安全拒绝 MUST 保持；不能把通用 -9 猜成 EBADF/EACCES。OFSC 自己的源 fd/generation 由 OFSC owner 管理。OS 拒绝与 OFSL 授权拒绝须可区分。
- [x] existsSync 的缺失和权限拒绝仍返回 false；受管 I/O 的已知不存在/非目录路径按该布尔合同处理。其它调用只在真实失败时返回对应操作错误。容量探测和 BUFFER_TOO_SMALL MUST 不进行破坏性 I/O、不推进 cursor，不以全局重试掩盖错误。
- [x] 目录读 MUST 提供 READ/IS_DIRECTORY；只读打开目录若原资源边界允许，应持同一受限文件资源、禁止读取目录内容并可关闭；写模式打开目录 MUST 在截断前拒绝 OPEN/IS_DIRECTORY。该项不得绕过 root confinement/reparse/hardlink 防护；若已有权威合同禁止该资源形态，保留明确缺口并先裁决，不伪造源等价。

- [x] 受管文件 destroy 的终态错误集唯一来自同一 DSL 方法显式 @ofsl.throws，经 IR/IDL 的 fn.errors 传递；resourceCompanion + destroy + 已声明模块错误共同表示已进入关闭后的永久终态。Generator 仅按这些既有字段机械生成 TS/C++ 的 code 判断，不按错误名称、数值范围或方法名猜测。成功及声明的终态错误清空 SDK handle/token；鉴权、前置及未声明的全局错误保留 live 状态。错误继续原样抛出，重复 close 本地幂等，后续业务调用本地拒绝，dispose/析构不得再下穿。其它资源既有失败重试规则保持。该规则须同步 SPEC-SDK 生命周期表及 policy，并以 TS/C++ C 调用计数正反例和真实关闭验证；不新增 DSL/IDL 字段或 schema major。

### implementation [实现顺序]

- [x] 在现有真实七接口夹具补 RED：缺失路径、缺失父目录、父组件为文件、目录读/写、只读句柄写、真实锁定读写失败；断言具体 code、同步返回/抛出、哨兵和 cursor/文件内容。Node 22.14.0 Windows 实测原件保存在本任务 temp，仅用于消费者差异依据。
- [x] DSL 增量错误和 throws 经 Compiler/VerifyIRPass 发射 IR/IDL，再由 Generator 生成；禁止手改派生物。私有共享错误映射只归 filesystem owner；不在 SDK 实现系统错误表，不增加临时旁路 runner。
- [x] Provider 在每个失败点立即规范化原因和真实失败操作，使用生成错误宏；清理不覆盖第一次失败。Windows/POSIX 共用 Core 语义，平台层只处理宿主错误与安全打开。
- [x] File 显式 close MUST 先交还底层句柄所有权，关闭失败亦进入不可再次 I/O/关闭的终态，禁止盲重试 fd/handle。原 Runtime ticket 仅在鉴权成功且实际进入关闭 callback 后回收资源，即使 OS close 报错；鉴权/前置失败仍不触碰资源。关闭错误按原值返回，cleanup 不误关复用句柄。
- [x] 同步文档并形成 2.8.1 的新候选/版本根；至少提供 filesystem、runtime 和必要消费支持包。旧 2.8.0 不改、不重签，不把该局部交付称为全模块新版本验收或生产强隔离。

### verification [验证与完成标准]

| 范围 | 必须证据 |
|---|---|
| 合同与生成 | check:compiler、check:generator、schema、error-registry、受影响 Generator/SDK tests；错误项/throws/生成宏完整一致 |
| 真实 Native | 原七接口 runner 与公开 C++ SDK：路径/目录/只读/系统读写失败、关闭、撤权、错误 owner/代数；具体 code、输出哨兵、文件内容、cursor 与资源归零 |
| 真实 WASM | 原真实 Browser 入口消费正式生成 File.ts 与同一 Core；同向量的规范化错误与生命周期。Node WASM 不能代替 Browser |
| 稀有 OS/关闭错误 | 最小受控故障验证传播与终态；与真实 OS 正常关闭、已关闭状态分列，不冒充真实硬件故障 |
| 独立审计 | 未参与实施、不继承实施讨论的新 GPT-6.1-sol/high 分别审查实质方案及最终差异；按用户最新要求，每个新增单元和修正复核都新建不继承实施上下文的审计代理，不复用旧代理 |
| 工程 | 按 CI 分层运行受影响 focused、ci:tooling 与 npm run ci；复用组合命令已覆盖的检查。Native/共享 Runtime 的本批完整 CI 必须完成 |
| 固定公开交付 | build:profiles、pack:sdk、materialize:sdk、严格读回和无 Junction 物理 C++/TS 消费；同源版本/SDK/库/DLL/WASM 一致，最小真实错误用例通过 |
| 收口 | 当前正式 aiaudit audit、受管 closeout 与正常 hooks；只暂存本批文件并本地 commit；最终列明未测目标、错误合同及 OFSC 自身剩余工作 |

### executionBudgets [逐执行单元预算与真实完整CI读回]

用户最新要求：总构建/完整CI不得设置固定累计超时；仅对具体模块、SDK、平台的执行单元限制时间。2.8.0的1059236毫秒是全部阶段之和，不代表某个单元超时；本批撤回固定60分钟总预算。

- [x] 保持原完整CI入口真实执行全部必需阶段，无固定总超时。聚合build:sdk及OFSTD多模块/多平台构建与矩阵不再套外层累计预算；独立检查与原单元Native700000ms、WASM400000ms等局部预算保持，不删除断言或降低验收标准。
- [x] TypeScript每个SDK项目拥有独立截止时间，沿原Compiler API传递取消令牌并在阶段边界检查；保持CompilerHost/DocumentRegistry批次复用和生成字节，不引入第二编译链。该取消机制属于编译器协作式检查，不能冒充独立进程强杀。
- [x] 正式aiaudit0.1.79实测拒绝timeoutMs=0，硬上限900000ms；只改OFSL，不修改或安装AIAudit。原full runner无总限执行并写现有execution/reference；AIAudit仅以有限的短时读回命令验证该次引用。复用原verifyOfslCiExecution，必须完整、当前源码/工具/环境/布局与raw身份匹配，拒绝affected-partial、真实执行不完整、必需阶段缺失、身份或raw失配以及复用；沿既有from-build本机门槛，partial/复用元数据字段原样报告，不增设全元数据或全平台GO，不把摘要或手写receipt当执行。 正式读回与真实full同用npm run ci入口；每次工具调用会变化的CODEX_TOOL_CALL_ID在新执行及后续读回的子进程环境中统一固定为空字符串；本轮PowerShell 7.6.5/.NET 10.0.11实际把env-r3中的null设置为空串而非删除；正式CLI打包器另设置PKG_EXECPATH空串。r4在实际full开始前显式固定这两个空串，正式与直接子进程逐键摘要预检无差异，后续复用env-r4原始输入，其他未知变量仍进入严格摘要。旧r2完整执行通过但环境身份无法读回，保留为失败读回原件；r3因预见的PKG包装身份失配提前停止，保留记录；新r4重新真实执行，不改签旧记录。tooling 0.8.0归档通过原pack owner移入独立版本目录，保存原字节和路径映射，消费包exact-set不放宽。
- [x] 在原CI/TypeScript测试中先补失败用例，覆盖聚合无总限而单元预算仍在、单SDK独立截止与批次复用、引用缺失/摘要篡改/不完整或复用拒绝。更新CI说明、定向回归、独立审计后，再完成本批2.8.1的tooling、真实full、读回、固定分发与公开消费。

SDK契约测试组合也不设置累计编译上限；独立静态契约子命令分别使用90000ms局部预算，同步命令及固定pair中每个子进程独立计时，超时失败仍等待close并清除计时器。已有Compiler/Generator/tsc组合沿其原逐调用预算，不再套组合父命令累计cap；断言、首错、输出上限和必需命令集合保持。

生产cpp-instrumented-build helper保持原字节，不新增任何依据根退出的放行分支；新增status=1受控退出次序负例保持原残余未知语义，真实子孙树清理及持续失败断言不变。预算/普通失败夹具使应清理无后代根存活至实际清树，另有30秒有限退出；finally使用本次ChildProcess原生句柄逐根回收并等待close。原helper的timer观察明确核验4000ms总预算：前四TU用2400ms后第五TU仅1600ms、link仅1599ms，禁止逐调用重置。 Provider WASM compile预算仍为60000ms，Native caller180000ms、Provider test150000ms不变；仅此compile使用私有Windows Job，普通run-command无Job开销。子进程在Job内启动；超时或异常必须回收整树并等待无活动后代，失败显式报错，禁止裸spawn/只杀根。新增真实多代迟写sentinel及同名独立sentinel回归；Engineering原有4个测试文件全部保留，新增`tests/framework/run-command.test.mjs`为第5个。Code features的`tests`共9个路径（原8个加本批1个）；delivery另有1个公开SDK测试路径，featureList中的测试路径并集为10个。四组正式proof分别绑定本轮对应的真实验收入口。Source compile仍可能受外部CPU负载超过60秒；不得放宽预算或宣称通过。Job仅管本次测试编译树，不是生产隔离、小程序安全边界或跨平台交付证据；不新增Core/Runtime/PAL公共面、不触发RFC。Full无累计超时。

### fixedProducerEvidence [固定产物与最终Source分列]

2.8.1固定入口为dist/releases/2.8.1，原owner已验证26契约单元、13profile与25消费包精确集合，receipt状态local-build-delivery，SHA-256为74d655720d00cea5020082bc744e8b10583fc32062c57868c7f4a3d9ae3817f1。它绑定完整实际执行r4的原件：33阶段、1415.7秒、无复用，executionComplete=true；executionMetadataComplete=false、partial=true及三个原条件skip保持，不称全平台、可复用或release GO。

固定R生成后仅修正公开消费夹具：保留缓冲区长度不匹配的全局-2负例，另以真实data长度在C++/Browser两轨断言WRITE_BAD_DESCRIPTOR=-8102。Native进程身份/残余查询沿已有Provider夹具30秒局部预算，编译与运行预算及身份、残余断言保持。CIM曾有取消/超时，失败原件保留；原查询五次恢复至约3秒后，本轮公开SDK三项检查通过，见temp/filesystem-error-contract-20261101/public-sdk-fixture-r6.log。

产品Core、DSL、生成器与固定R原字节未因夹具修正改变；不重签r4 receipt。r5并行evidence组失败后仅改原12份文件为串行，原内部并发、预算与断言保持，定向127/127通过；但r6完整CI仍因真实taskkill清理未知失败，124/127通过。独立ready探针又复现调用取消/配额违规，具体配额根因及与r6是否同根因未证实。2026-11-02用户明确授权仅重启Winmgmt：首次PS5因UTF-8读取解析失败，未执行服务操作；改用已有PS7执行原已审脚本，检查依赖后重启成功、回到Running。恢复后taskkill三次status0，CIM789ms成功，原失败测试入口17/17通过且无跳过/取消，见bounded-cpp-post-restart-r1.log。r6带精确fixture标记及当前父图未见存活；无标记孤立后代仍不据此宣称全清理。生产helper及5000ms预算原样，旧失败原件保留。历史Source r7的完整实际CI在当时已通过，正式proof和closeout绑定该历史执行；这些旧凭证只证明对应历史批次，不作为本轮当前Source证明。

历史r7批次完整CI与读回显式固定CODEX_TOOL_CALL_ID和PKG_EXECPATH空串。调用from-build时复用原resolveCiChildEnvironment产出的OPENFSN_OFSL_OUTPUT_LAYOUT序列化值；历史r7批次读回确认仅该键原始表示不同，规范化后的完整环境摘要与r4实际记录一致。原输入、失败打包与派生canonical环境均保留，未知变量仍严格入摘要。

2026-11-02历史Source r7原full通过：33个必需阶段全部实际执行，notExecuted为空、无复用，1827519ms。原记录为temp/ci-execution-2keMHp/execution.json；npm消费纯证据路径选项后使用原默认temp，首次引用交回原ciExecutionReference与确定性writer生成，不修改execution/raw。npm留下的两个实际键npm_config_evidence_parent和npm_config_execution_reference_output均为字符串true；派生readback环境保留它们，完整归一化环境摘要与实际001.json精确匹配，未知变量严格入摘要。三个原条件skip及executionMetadataComplete=false保持，历史Source全执行通过不提升为全metadata可复用、全平台、安全或release GO。tooling未受影响的独立focused/pack证据继续复用；受影响共享门禁由本轮full重验。实施状态done表示本批实现和真实回归完成，正式命令proof、受管closeout与最终证据审计仍由本Plan后续记录收口。 本轮当前Source唯一执行引用为`temp/fpc3-1102/r5-run/ref.json`，该引用指向`temp/fpc3-1102/r5-run/evidence/ci-execution-2cPQoJ/execution.json`，raw SHA-256=`7aa2e46e3da3a547659da08ed69298344de2032269e0552b223648c6fb6460a9`；实际elapsedMs=1185181，33个必需阶段全部执行、0复用、0未执行，另有3个条件skip，executionMetadataComplete=false。正式proof和closeout以`acceptanceRecords`最新状态为准。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 退出条件 |
|---|---|
| A 方案 | 正式文档 valid:true，独立方案审计无阻塞，权限与 RFC 边界明确 |
| B 实现 | 真实 RED→GREEN，生成链闭合，关闭终态和安全回归通过 |
| C 验收 | 本批必需工程/双轨/公开候选证据通过且独立复审无阻塞 |
| D 交付 | 受管收口、正常本地提交及 OFSC 可消费交接清楚 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | MUST 处理 |
|---|---|
| 错误信息泄露 | 仅返回规范化静态 code/name/message，不返回系统原文/路径/token |
| Windows 与 POSIX 差异 | Windows Node 父路径为文件实测 ENOENT/open，不能统一推成 ENOTDIR；按明确规范化条件和平台映射交接 |
| 错误串扰 | 错误通过本次调用的 status 传值，无 TLS/global last-error，cleanup 不覆写 |
| close 状态不明 | OS close 一旦尝试即消费句柄；保留错误但资源不可复用或误重试 |
| 目录与别名防护 | 类型错误传播不得削弱 reparse/硬链接/root identity 校验 |
| 验收越界 | 功能/本机候选不提升为强隔离、全平台、OFSC 或正式 release |

既有工程风险：生产helper首次taskkill status=128恢复路径仍仅等待根close，静态审查不能由此证明独立管道后代全部退出。该路径本批未修改、未作更强验收；后续shared-build进程身份/生命周期专项处理，不属于本批文件错误合同或单元预算通过结论。不得以本批本机绿色宣称进程隔离完成。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/source: 错误和throws唯一从DSL经原Compiler/Generator派生，不手改生成物或建立SDK映射表; bind=feature/contract,feature/provider
- policy/security: 原授权零副作用、resource owner和实例边界保持；不泄露路径或系统信息; bind=feature/provider,feature/lifecycle
- policy/terminal-close: 已开始的真实close无论结果均终结资源，前置拒绝不关闭，禁止重试复用fd; bind=feature/lifecycle
- policy/evidence: 真实双轨与公开消费、适用CI和独立审计通过才关闭本批；旧冻结原件不变; bind=feature/verification,feature/delivery
- policy/ownership: 只改OFSL本批拥有路径，不修改OFSC、外部Junction或未归属AGENTS，不push发布; bind=feature/contract,feature/delivery

- policy/unit-budgets: 总构建与完整CI无固定累计超时；原编译及测试执行预算保留；公开Native夹具进程元数据查询复用既有Provider30秒预算，身份/残余断言不变，完整执行原件必须经原reader严格校验，不改AIAudit或旧版本冻结证据; bind=feature/verification
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### contractFeatures [契约项]

- feature/contract: done: 模块错误与throws、生成宏及公开说明; type=code; files=ofsl/dsl/modules/filesystem/filesystem.ofsl.ts,ofsl/ir/filesystem/filesystem.ir.json,ofsl/idl/filesystem/filesystem.json,cpp/c_api/ofsn_filesystem.h,cpp/runtime/ofsn_status_all_errors.inc,cpp/runtime/ofsn_status_filesystem_errors.inc,cpp/runtime/ofsn_abi.h; tests=tests/filesystem/syncFilesystem.test.mjs

### providerFeatures [Provider 项]

- feature/provider: done: 双轨Provider与Core错误传播; type=code; files=cpp/core/filesystem/filesystem_sync_core.cpp,cpp/core/filesystem/filesystem_sync_io.hpp,cpp/pal/filesystem/filesystem_errors.hpp,cpp/pal/filesystem/filesystem_provider.hpp,cpp/pal/filesystem/filesystem_provider_wasm.cpp,cpp/pal/filesystem/filesystem_provider_windows.cpp,tests/filesystem/native/syncFilesystem.cpp,tests/filesystem/native/trustedProvider.cpp; tests=tests/filesystem/trustedProvider.test.mjs

### lifecycleFeatures [生命周期项]

- feature/lifecycle: done: 关闭终态与SDK机械投影; type=code; files=cpp/runtime/ofsn_authority_internal.hpp,cpp/runtime/ofsn_authority_operations.cpp,scripts/generator/lib/emit-context-sdk-v2-methods.mjs,scripts/generator/lib/resource-close-errors.mjs,generator/templates/cpp_sdk/sdk-owner.hpp.ejs,generator/templates/ts_sdk/sdk-owner.ejs,tests/generator/managedFileTransport.test.mjs,tests/generator/managedResourceCloseErrors.test.mjs; tests=tests/generator/managedResourceCloseErrors.test.mjs,tests/generator/v2ResourceLifecycleProjection.test.mjs

### verificationFeatures [验证项]

- feature/verification: done: 逐执行单元预算及真实工程回归; type=code; files=scripts/ci/ofsl-ci-identity.mjs,scripts/ci/ofsl-ci-stages.mjs,scripts/ci/ofsl-ci.mjs,scripts/sdk/typeScriptCompiler.mjs,config/ofslAcceptanceCommands.cjs,config/ofstd-stl-allowlist.json,.openfsn/aiaudit/AiAudit.config.js,tests/filesystem/native/publicSyncFilesystem.cpp,tests/filesystem/native/trustedProviderRunner.mjs,tests/filesystem/publicSyncFilesystem.test.mjs,tests/runtime/native/authorizationPolicy.cpp,tests/build/ci-profile-contract.test.mjs,tests/build/ci-production-identity.test.mjs,tests/ofstd/bounded-cpp-build.test.mjs,tests/ofstd/native/check-native.mjs,tests/ofstd/native/conformance-build-lane.test.mjs,tests/ofstd/native/conformance-corpus.mjs,tests/ofstd/wasm/check-wasm-build-orchestration.test.mjs,tests/ofstd/wasm/check-wasm.mjs,tests/modules/ofstd/check-matrix.mjs,tests/executable-contracts/check-executable-contracts.mjs,tests/sdk/typeScriptCompilation.test.mjs,tests/release/ofstdEvidenceBlockers.test.mjs,tests/framework/run-command.mjs,tests/framework/windows-command-job.ps1,tests/framework/run-command.test.mjs; tests=tests/ofstd/bounded-cpp-build.test.mjs,tests/build/ci-profile-contract.test.mjs,tests/build/ci-production-identity.test.mjs,tests/sdk/typeScriptCompilation.test.mjs,tests/framework/run-command.test.mjs

### deliveryFeatures [交付项]

- feature/delivery: done: 2.8.1固定公开包、SDK及交付资料; type=doc; files=openfsn.package.json,package.json,README.md,docs/architecture/SPEC-CAPI.md,docs/architecture/SPEC-Runtime-PAL.md,docs/architecture/SPEC-SDK.md,docs/ci/OFSL-CI-MVP.md,docs/development/README.md,docs/filesystem/plan/0005-filesystem-public-error-contract-plan.md,docs/filesystem/universal/0001-filesystem-public-error-contract.md,docs/filesystem/universal/0002-filesystem-error-restart-handoff.md,docs/root/decision/0001-plan0042-g0-post-cutover-readback-contract-decision.md,docs/root/universal/0004-ofsl-package-consumer-handbook.md; tests=tests/filesystem/publicSyncFilesystem.test.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### closeout-batch-63117198bf8049fa [本批验收记录]

- test/closeout-63117198bf8049fa: pass: verified AcceptanceProofV1; receiptId=sha256:63117198bf8049fab930bc9924b30ba1dc88fc91f71bd2ad6d54ad357b954f6b; receiptRef=.openfsn/aiaudit/TrustLoop/AcceptanceCloseoutReceipts/63117198bf8049fab930bc9924b30ba1dc88fc91f71bd2ad6d54ad357b954f6b.json; proofHash=sha256:8aa091f35a1bd39d4c50743afe3751a299bfba23f864e8b0e13072fb8194eb5d; proofRef=.openfsn/aiaudit/TrustLoop/AcceptanceProofs/8aa091f35a1bd39d4c50743afe3751a299bfba23f864e8b0e13072fb8194eb5d.json; commandId=ofsl.filesystem-engineering-errors; commandSpecHash=sha256:bd8f658893ebd0ded73b5ab8224de1f2258c4504464f0195e71f9cff9262f9df; scope=changed-set; tests=tests/ofstd/bounded-cpp-build.test.mjs,tests/build/ci-profile-contract.test.mjs,tests/build/ci-production-identity.test.mjs,tests/sdk/typeScriptCompilation.test.mjs,tests/framework/run-command.test.mjs; covers=policy/source,policy/security; reviewed=proof-verifier; datetime=2026-11-02T10:35:53.672Z
- test/closeout-b49e45453e3e4cda: pass: verified AcceptanceProofV1; receiptId=sha256:b49e45453e3e4cdad8eee09bbb86eefd95a7893d20953360f488e1f77b86141d; receiptRef=.openfsn/aiaudit/TrustLoop/AcceptanceCloseoutReceipts/b49e45453e3e4cdad8eee09bbb86eefd95a7893d20953360f488e1f77b86141d.json; proofHash=sha256:caae9b9622157753bc72b081bf3356e19cfe3a2dddfcf53bccc713dc109bacb2; proofRef=.openfsn/aiaudit/TrustLoop/AcceptanceProofs/caae9b9622157753bc72b081bf3356e19cfe3a2dddfcf53bccc713dc109bacb2.json; commandId=ofsl.filesystem-public-sdk-errors; commandSpecHash=sha256:4231c95f5647d32cb79e97f1e0baf475516fe79fee022d593977362cf884bed1; scope=changed-set; covers=policy/source,policy/security; reviewed=proof-verifier; datetime=2026-11-02T10:32:31.506Z

### closeout-batch-e9b576b4f03e2cc3 [本批验收记录]

- test/closeout-e9b576b4f03e2cc3: pass: verified AcceptanceProofV1; receiptId=sha256:e9b576b4f03e2cc366b42a13407428e6a94c0dade7c034e3483c185f938ac89e; receiptRef=.openfsn/aiaudit/TrustLoop/AcceptanceCloseoutReceipts/e9b576b4f03e2cc366b42a13407428e6a94c0dade7c034e3483c185f938ac89e.json; proofHash=sha256:c9c9b37b21aeb7da251bf0293ff693ddc8f31218eb2bd0359960d6371a7459a2; proofRef=.openfsn/aiaudit/TrustLoop/AcceptanceProofs/c9c9b37b21aeb7da251bf0293ff693ddc8f31218eb2bd0359960d6371a7459a2.json; commandId=ofsl.filesystem-public-errors; commandSpecHash=sha256:4d8bc2be755afff0f9eac3e6dbb8289854a10dab978bbfecc781a3b7c7728f6b; scope=changed-set; tests=tests/filesystem/syncFilesystem.test.mjs,tests/filesystem/trustedProvider.test.mjs,tests/generator/managedResourceCloseErrors.test.mjs,tests/generator/v2ResourceLifecycleProjection.test.mjs; covers=policy/source,policy/security; reviewed=proof-verifier; datetime=2026-11-02T10:31:26.465Z
- test/closeout-54f615d0ba449611: pass: verified AcceptanceProofV1; receiptId=sha256:54f615d0ba449611cbc76f4d4fe18c4c496edcc1e0389126e893f6aae073e1ee; receiptRef=.openfsn/aiaudit/TrustLoop/AcceptanceCloseoutReceipts/54f615d0ba449611cbc76f4d4fe18c4c496edcc1e0389126e893f6aae073e1ee.json; proofHash=sha256:3fe45f0db18dc2af0418bd6ecee37516a0eeb20591ccf28754de15aee37600e8; proofRef=.openfsn/aiaudit/TrustLoop/AcceptanceProofs/3fe45f0db18dc2af0418bd6ecee37516a0eeb20591ccf28754de15aee37600e8.json; commandId=ofsl.full-ci; commandSpecHash=sha256:9bef30e1685e945c48b0869174970fd59700bb83a5d9b62986d642d01d75333b; scope=changed-set; covers=policy/source,policy/security; reviewed=proof-verifier; datetime=2026-11-02T10:29:22.669Z

### previous-acceptance-records [先前验收记录]

- test/plan-start: pass: 本批实现与已执行的真实Source/公开SDK、预算和工程回归路径精确对应；正式命令最终身份仍由closeout绑定; covers=policy/source,policy/security,policy/terminal-close,policy/evidence,policy/ownership,policy/unit-budgets; tests=tests/filesystem/syncFilesystem.test.mjs,tests/filesystem/trustedProvider.test.mjs,tests/generator/managedResourceCloseErrors.test.mjs,tests/generator/v2ResourceLifecycleProjection.test.mjs,tests/ofstd/bounded-cpp-build.test.mjs,tests/build/ci-profile-contract.test.mjs,tests/build/ci-production-identity.test.mjs,tests/sdk/typeScriptCompilation.test.mjs,tests/filesystem/publicSyncFilesystem.test.mjs; reviewed=主代理; datetime=2026-11-01T20:28:11.670Z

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

AcceptanceProofV1 已逐项通过 freshness 校验；commandIds=ofsl.full-ci,ofsl.filesystem-public-errors,ofsl.filesystem-public-sdk-errors,ofsl.filesystem-engineering-errors。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

| 版本 | 日期 | 说明 |
|---|---|
| 1.2 | 2026-11-02 | 增补Provider WASM compile测试进程树生命周期范围与原预算边界；不表示实施、验收或release完成。 |
| 1.1 | 2026-11-02 | 精确登记本批功能路径与实现状态，定稿当前候选及待集中验收阶段；不表示正式凭证已通过。 |
| 1.0 | 2026-11-01 | 建立文件错误公开合同最小增量方案，保留冻结交付与OFSC边界 |
