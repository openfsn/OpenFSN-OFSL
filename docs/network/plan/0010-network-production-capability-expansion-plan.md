---
id: ofsl-network-production-capability-expansion-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: network
version: "2.8"
datetime: "2026-09-07T12:37:14+08:00"
---

# title [Network模块公共运行时与生产能力修复的范围、实施合同及分阶段真实验收计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本计划优先闭合共享libuv loop、方案偏差、嵌入式HTTPS服务器与必要消费链路；成熟且低工作量增强可纳入，高工作量保留后续，实验性不接入。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| parent | 总控入口 |
| overview | 目标与克制边界 |
| versionAllocation | 一个后续版本及前驱 |
| scope | 四包七unit和最小写集 |
| architecture | 公共loop及复用链路 |
| existingContract | 已知偏差与契约缺口 |
| executionPackage | G0前置、责任写集、红绿测试和阻塞规则 |
| implementationPlan | 三批闭环及暂缓项 |
| acceptanceCriteria | 必要验收与诚实声明 |
| platformEvidence | 目标平台与原始字节 |
| usageAndRelease | 既有命令与范围 |
| timeline | 推进顺序 |
| risks | 主要风险 |
| structuredRules | 可核验约束 |
| featureList | 六项待实施任务 |
| acceptanceRecords | 文档验证 |
| currentStatus | 当前阶段 |
| references | 权威与官方参考 |
| versionHistory | 修订记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Network 能力家族总控方案](0001-network-provider-full-capability-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

以最小必要改动完成Network模块闭环，供其他项目通过OFSL使用跨平台底层能力；共享libuv loop与方案偏差优先，按需接入成熟的HTTP/2与基础压缩，其他扩展和性能优化后置。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前051a9532已封装libuv/libcurl/CivetWeb，但仍有runtime、keep-alive、权限和流式行为偏差。用户明确要求克制，以全OFSL模块闭环为总体目标；本轮只规划Network，不扩大其他模块写集。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

供Network实现、公共运行时、生成与打包、消费者验收维护者接手，明确必做项、暂缓项与真实闭环条件。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

保留四包七unit与现有编译交付链。只修已知偏差、必要公共能力和当前消费者需要的契约；不逐库暴露全部函数，不预建调度/指标框架，不改其他模块或历史候选。

## versionAllocation [版本占用与候选规则]
> 要求：记录目标版本是否已被占用，以及如何防止历史候选被重绑定。

本节唯一正文见[Plan0010执行合同](../universal/0002-network-plan0010-execution-contract.md#versionAllocation)；保留原要求，本轮仅机械拆分。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

本节唯一正文见[Plan0010执行合同](../universal/0002-network-plan0010-execution-contract.md#scope)；保留原要求，本轮仅机械拆分。
## architecture [架构与所有权]
> 要求：说明主链路、模块关系、依赖方向和第三方边界。

本节唯一正文见[Plan0010执行合同](../universal/0002-network-plan0010-execution-contract.md#architecture)；保留原要求，本轮仅机械拆分。
## existingContract [现有契约与缺口]
> 要求：用 live evidence 说明复用的 API、当前行为和不得重复造 API 的边界。

本节唯一正文见[Plan0010执行合同](../universal/0002-network-plan0010-execution-contract.md#existingContract)；保留原要求，本轮仅机械拆分。
## executionPackage [开发测试验收执行包]
> 要求：把方案拆成可交接的开发包；每包必须有责任、写集、前置、红绿测试、通过标准和失败阻塞，不能用文档状态替代运行证据。

本节唯一正文见[Plan0010执行合同](../universal/0002-network-plan0010-execution-contract.md#executionPackage)；原前置、命令、权限与发布范围保持。
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [ ] 按[Plan0010执行合同](../universal/0002-network-plan0010-execution-contract.md#implementationPlan)的原实施步骤与验收门执行；本轮仅拆分，不更新功能状态。
## acceptanceCriteria [专项验收矩阵]
> 要求：为每个阶段定义独立证据与禁止替代；任一必需项未过时不得签发总 GREEN。

本节唯一正文见[Plan0010执行合同](../universal/0002-network-plan0010-execution-contract.md#acceptanceCriteria)；保留原要求，本轮仅机械拆分。
## platformEvidence [平台与来源证据]
> 要求：规定独立平台 receipt、来源绑定和跨平台 claim ceiling。

本节唯一正文见[Plan0010执行合同](../universal/0002-network-plan0010-execution-contract.md#platformEvidence)；保留原要求，本轮仅机械拆分。
## usageAndRelease [使用条件与验证命令]
> 要求：明确已有命令、待新增门禁、包消费要求和发布权限边界。

本节唯一正文见[Plan0010执行合同](../universal/0002-network-plan0010-execution-contract.md#usageAndRelease)；原前置、命令、权限与发布范围保持。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

本节唯一正文见[Plan0010执行合同](../universal/0002-network-plan0010-execution-contract.md#timeline)；保留原要求，本轮仅机械拆分。
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

本节唯一正文见[Plan0010执行合同](../universal/0002-network-plan0010-execution-contract.md#risks)；保留原要求，本轮仅机械拆分。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### scopePolicies [范围与架构]

- policy/minimal-closure: 优先公共运行时、HTTPS、已知偏差和必需消费闭环；成熟且低工作量的增强可纳入，其余保留后续; bind=feature/runtime,feature/contract,feature/consumers
- policy/single-pipeline: 四包七unit复用DSL/Compiler/Generator/CMake/SDK，不建第二真源; bind=feature/runtime,feature/consumers
- policy/provider-private: 第三方句柄不进公开面，权限由DSL和生成glue在I/O前检查; bind=feature/deviations
- policy/https-required: 本地HTTPS Server必须由公开SDK完成真实入站TLS访问，先闭合受管resolver RFC，不以NOT_SUPPORTED或关闭证书验证签完成; bind=feature/https,feature/consumers
- policy/managed-enhancements: 仅接入成熟且低工作量的客户端HTTP2与基础压缩；工作量过大保留后续，实验性Server HTTP2不接入也不试验; bind=feature/enhancements,feature/consumers

### evidencePolicies [正确性与证据]

- policy/real-behavior: 流式、复用、配额、取消清理与既有协议必须实跑; bind=feature/runtime,feature/contract
- policy/honest-scope: 合法平台限制、暂缓承诺和失败分别登记，不以NOT_SUPPORTED冒充完成; bind=feature/contract,feature/consumers
- policy/immutable-receipts: 版本分配后创建候选，旧回执原始字节不改写; bind=feature/consumers
- policy/no-expansion-authority: 本轮授权本计划实施与本地验证提交，不授权系统依赖安装升级、外部Junction写入、其他模块改造、push、tag或发布; bind=feature/contract,feature/consumers

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

条目按本批实际进展登记；partial 不代表运行验收通过，新向量接入既有目录。

- feature/runtime: done: 共享runtime与Provider接线已实现；Windows/Linux x64 Native、Linux x64 TS/WASM七lane、Linux ARM64 clean-source交叉编译/链接、WebSocket、授权、HTTP错误CORS、session限额、三浏览器及Windows full CI均闭合到冻结范围; type=code; files=cpp/pal/network,cmake/ofsl-native-module.cmake; tests=tests/modules/network,tests/build
- feature/deviations: done: keep-alive失效session复用、504后transport终止、maxSessions原子登记/拒绝、权限职责、有界流式、资源归零和Native消费者工具链/锁/超时SSOT已完成Windows RED到GREEN、Linux x64复验及Linux ARM64编译/链接; type=code; files=cpp/pal/network,cpp/core/network_http,cpp/core/network_server,scripts/native,scripts/examples/network-v2; tests=tests/modules/network,tests/examples,tests/runtime
- feature/contract: done: 必要HTTP/WS trustRef、公开resolver、流式/复用/关闭与稳定限制已沿单一契约链闭合并回写spec; type=code; files=cpp/core/network_http,cpp/pal/network,docs/network/spec; tests=tests/modules/network
- feature/https: done: RFC-0022 resolver/trust公共面、CivetWeb Mbed TLS内存加载、公开SDK真实HTTPS/WSS、Firefox自定义CA可信正例及证书材料/端口/明文/半握手停止/keep-alive/流式正负例均通过，无验证绕过或明文回退; type=code; files=cpp/runtime,cpp/core/network_server,cpp/pal/network,ofsl/dsl/modules/network_http,ofsl/dsl/modules/network_websocket,docs/rfc/RFC-0022-network-tls-material-resolver.md; tests=tests/framework/CheckOFSNContext.mjs,tests/modules/network,tests/browser,tests/runtime
- feature/enhancements: done: G0低工作量门已完成，客户端HTTP2、客户端gzip/deflate和服务端gzip均受管暂缓，Server HTTP2不接入或试验; type=doc; files=docs/network/plan/0010-network-production-capability-expansion-plan.md; tests=tests/modules/network,tests/build
- feature/consumers: done: 2.8.0四包、三浏览器、七lane TS/WASM+C++、familyCpp、Gateway、Linux x64 Native、Linux环境七lane TS/WASM、Linux ARM64编译/链接及clean-source完整family回执与读回均通过; type=code; files=scripts/examples/network-v2,docs/network/spec,reports/network/2.8.0; tests=tests/examples,tests/modules/network

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### acceptanceFinal20260907Batch10 [2026-09-07 ARM64与clean-source candidate闭合批次]

- test/linux-arm64-clean-source-cross-link: pass: 从clean commit `e84b6bf7a4b9a17378db35bf9cc3767fccb3ca20`的`git archive`恢复源码，仓库Generator生成`network_server` 38项及`network_capability` 29项制品；WSL Ubuntu以GNU 15.2.0 `aarch64-linux-gnu-gcc/g++`完成Network Server、CivetWeb、libuv、libcurl、MbedTLS及公开C++ SDK编译/链接，`file`确认为GNU/Linux ARM aarch64 ELF，SHA256=`1cb3800cde208027a1212c08d56058c80c9481c74317f7b958af2f8bb7ec1376`。本机无ARM运行器，结论仅为compile/link pass; tests=tests/build; covers=policy/minimal-closure,policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-07T12:37:14+08:00
- test/clean-source-family-candidate: pass: clean source `e84b6bf7a4b9a17378db35bf9cc3767fccb3ca20`运行完整2.8.0 family入口，七lane TS/WASM与C++、familyCpp及Gateway六项observation全部pass，独立readback退出0；回执`reports/network/2.8.0/network-2.8.0-e84b6bf7-20260907/family.json`的digest=`feaa8b37429022e461ddf2d7a4aa418b7f2ec8f3dae2afb605b3af440caadd0e`、`diagnostic=false`、`worktreeStatus=""`，并保持`candidate=false`/`consumer-execution-only`，不替代正式release; covers=policy/real-behavior,policy/immutable-receipts,policy/honest-scope; reviewed=Codex; datetime=2026-09-07T12:37:14+08:00

### acceptanceFinal20260907Batch9 [2026-09-07 TLS边界与Linux WASM闭合批次]

- test/firefox-custom-ca-https-wss: pass: Playwright Firefox 1.62.1在非沙箱GUI进程环境通过`PLAYWRIGHT_FIREFOX_POLICIES_JSON`指向的独立enterprise policy导入项目测试CA，真实访问公开Server SDK的`https://localhost`并完成WSS消息往返；输出明确`bypassedCertificateErrors=false`。同一Firefox在受限沙箱内复现SWGL启动超时，非沙箱HTTP/WS基线6秒退出0，故未把沙箱图形阻塞误判为TLS失败; tests=tests/browser; covers=policy/https-required,policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-07T11:31:24+08:00
- test/rfc0022-tls-edge-cases: pass: Native公开SDK真实覆盖证书/私钥错配、端口占用、明文误连、半握手停止有界清理、HTTPS同listener顺序keep-alive及32768字节多次读取流式响应；修复MbedTLS key-pair校验初始化顺序及CivetWeb握手停止唤醒后focused退出0，vendor patch SHA256=`183ad93a...01a7`与两份锁定元数据一致; tests=tests/framework/CheckOFSNContext.mjs,tests/modules/network,tests/runtime; covers=policy/https-required,policy/real-behavior,policy/managed-enhancements; reviewed=Codex; datetime=2026-09-07T11:31:24+08:00
- test/linux-x64-wasm-family: pass: WSL Ubuntu使用`/usr/bin/node`对2.8.0受管tgz运行`--ts-only --ci-json`，七lane TS/WASM全部pass，HTTP/WS真实往返、Server显式NOT_SUPPORTED边界及Gateway六项observation均通过；`family.json`二次读回退出0，且明确`diagnostic=true`、`candidate=false`、`consumer-execution-only`，不替代Native或candidate; covers=policy/real-behavior,policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-07T11:31:24+08:00

### acceptanceFinal20260907Batch8 [2026-09-07 RFC-0022 Windows TLS 实施批次]

- test/full-ci-rfc0022-current-source: pass: 最终源码状态的当前checkout使用本仓EMSDK 6.0.1、Node 22.16.0、Python 3.13.3与BuildTools MSVC14.44.35207完成`npm run ci` full profile，824.0秒、退出0；此前运行分别在stale全量Generator产物、OFSTD allowlist与源码拆分后新增header中文WHY注释门禁真实失败，逐项修复后从头重跑。该证据不替代required平台、浏览器可信正例、clean candidate或release; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-07T07:20:00+08:00
- test/rfc0022-public-sdk-native-tls: pass: 公开C++ Server SDK和公开`ofsn_context_set_tls_material_resolver`真实启动内存证书HTTPS/WSS listener；Native HTTP/WSS客户端以显式trustRef完成请求响应与消息，并覆盖未知ref、非法/过期证书、默认不信任、hostname不匹配及非法trust bundle，解析token均配对release；计划指定命令4/4退出0; covers=policy/https-required,policy/real-behavior,policy/single-pipeline; reviewed=Codex; datetime=2026-09-07T06:59:38+08:00
- test/rfc0022-runtime-browser-focused: pass: context resolver专项3/3、HTTP 6/6、WebSocket 7/7、浏览器runtime 6/6及vendor构建计划4/4均退出0；Standard Web在显式custom CA无法隔离注入时返回NOT_SUPPORTED且无验证绕过，required浏览器可信正例仍blocked; covers=policy/https-required,policy/honest-scope,policy/provider-private; reviewed=Codex; datetime=2026-09-07T06:59:38+08:00

### acceptanceFinal20260907Batch7 [2026-09-07 runner 与 Server stop 生命周期批次]

- test/full-ci-current-source-run13: pass: 见[原文](../universal/0001-network-plan0010-acceptance-history.md#history-003); covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-07T04:45:00+08:00
- test/linux-x64-native-final-run10: pass: 见[原文](../universal/0001-network-plan0010-acceptance-history.md#history-004); covers=policy/real-behavior,policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-07T04:10:00+08:00
- test/browser-runner-process-lifecycle-run20: pass: 见[原文](../universal/0001-network-plan0010-acceptance-history.md#history-004); covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-07T04:10:00+08:00
- test/civet-stop-snapshot-order-red-green: pass: Linux直接重复首先捕获3个失败样本；新增确定性源码顺序测试RED退出1，修复`civetConnectionClosed`仅在成功进入Civet gate后注销当前代连接，同一测试GREEN退出0。Windows关联focused 42/42、Linux Server权威与20/20重复及当前源码full CI run-13均通过; covers=policy/real-behavior,policy/minimal-closure; reviewed=Codex; datetime=2026-09-07T04:10:00+08:00

### acceptanceFinal20260906Batch6 [2026-09-06 跨平台与最终源码绑定批次]

- test/linux-x64-native-final-run7: pass: 见[原文](../universal/0001-network-plan0010-acceptance-history.md#history-005); covers=policy/real-behavior,policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-06T16:15:00+08:00
- test/full-ci-close-state-run8: pass: `npm run ci`使用本仓EMSDK 6.0.1及其Node 22.16.0/Python 3.13.3，并使用BuildTools MSVC14.44.35207完成27 stages、823.2秒、退出0；日志为`temp/network-plan0010-20260905/full-ci-emsdk601-buildtools1444-close-state-run-8.log`。这是Windows本机全局回归，不替代Network required平台、HTTPS、candidate或release; covers=policy/honest-scope; reviewed=Codex; datetime=2026-09-06T16:15:00+08:00
- test/family-consumer-final-run10: pass: 对final run-16物化产物运行完整入口，未使用`--ts-only`或`--cpp-only`；七lane TS/WASM+C++、四target七unit familyCpp与Gateway全部通过，生产回执与独立磁盘读回均退出0。`family.json` raw SHA256=`8AFE24A7...1FC`、sidecar raw SHA256=`D7F1FB52...C678`，回执明确保持`candidate:false`/`consumer-execution-only`; covers=policy/real-behavior,policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-06T16:15:00+08:00
- test/chat-three-browser-final-run16: pass: Chromium、Firefox、WebKit分别对final run-16物化产物完成18/18 Web TS/WASM+Native C++ chat projection并退出0；Native client/server均读回Professional MSVC14.36.32532。三引擎结果不代表HTTPS或其余required平台; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T16:15:00+08:00
- test/four-network-profile-final-run16: pass: `build-active-profiles`对四个Network staged profile完成build、pack、materialize并退出0；manifest SHA256=`02F6A091...FAC5`，五个2.8.0 tgz摘要分别为runtime `76692136...F50C`、network `3A87A9A8...9025`、HTTP `EBC09C7F...226B`、WebSocket `8C36FB7E...DCB3`、Server `A90565DA...63BC`。四份shared runtime DLL与import lib摘要分别一致为`307C2365...052A`与`F5471F3B...3C53`; covers=policy/minimal-closure,policy/immutable-receipts,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T16:15:00+08:00
- test/network-focused-close-state-run8: pass: Native CMake owner-lock恢复、工具链cache回读、HTTP/WebSocket/Server关闭状态统一focused共21/21且退出0；构建超时由统一SSOT派生，不再由各测试硬编码，陈旧锁只在确认owner死亡或legacy无owner超过宽限期时回收; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T16:15:00+08:00

### acceptanceFinal20260906Batch5 [2026-09-06 最终验收第五批]

- test/full-ci-latest-run6: pass: 见[原文](../universal/0001-network-plan0010-acceptance-history.md#history-006); covers=policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-06T07:22:39+08:00
- test/family-consumer-run7: pass: 完整入口未使用`--ts-only`或`--cpp-only`，七lane TS/WASM+C++、四target七unit familyCpp与Gateway全部通过并退出0；只读回执校验退出0。`family.json` raw SHA256=`5C2D3511C5FB507726B26C6819AC12D1D9B07DECB1BB70B3D192B60D1721D9E3`，sidecar raw SHA256=`B9BA02B5388D69A77F685FCD0B878578D4993033E93BE3C43AFC7915E9EFDA22`，回执仍为`candidate:false`/`consumer-execution-only`; covers=policy/real-behavior,policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-06T07:22:39+08:00
- test/chat-three-browser-final-run10: pass: 见[原文](../universal/0001-network-plan0010-acceptance-history.md#history-007); covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T07:22:39+08:00
- test/four-network-profile-run10: pass: 见[原文](../universal/0001-network-plan0010-acceptance-history.md#history-007); covers=policy/minimal-closure,policy/immutable-receipts,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T07:22:39+08:00
- test/server-timeout-keepalive-final: pass: 新增真实HTTP RED验证accept超时504后同一keep-alive连接不得继续承载请求，RED两轮均为2/3且报“504后重连响应错误”；修复后Provider写入`Connection: close`、标记session关闭、完成回调并关闭连接，CivetWeb handler返回504终止默认处理。最终Native build与harness均退出0并输出`NETWORK_SERVER_NATIVE_HARNESS_GREEN`，覆盖原连接EOF及新连接恢复200; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T07:22:39+08:00

### acceptanceFinal20260906Batch4 [2026-09-06 最终验收第四批]

- test/full-ci-post-review-run5: pass: 见[原文](../universal/0001-network-plan0010-acceptance-history.md#history-008); covers=policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-06T05:07:13+08:00
- test/family-consumer-run6: pass: 完整入口未使用`--ts-only`或`--cpp-only`，七lane TS/WASM+C++、四target七unit familyCpp与Gateway全部通过并退出0；只读回执校验退出0。`family.json` raw SHA256=`93084792CEBB794E930D0FE2C3C65B796591011DB74E107A4974B136E02341E7`，sidecar raw SHA256=`8DD9BB619C1CE085545CB817273F8FD0B4AA7A1BC1150A22E9E5ADC678BA1F1E`，回执仍为`candidate:false`/`consumer-execution-only`; covers=policy/real-behavior,policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-06T05:07:13+08:00
- test/chat-three-browser-post-review: pass: Chromium run-8、WebKit run-8及Firefox非沙箱run-9均对run-8产物完成18/18 Web TS/WASM+Native C++ chat projection并退出0，Native compile/link/cache均回读Professional MSVC14.36.32532；Firefox沙箱运行因SWGL framebuffer映射失败而阻塞浏览器projection，保留日志并在不改浏览器安全策略的非沙箱环境通过。三浏览器结果不代表HTTPS或required平台; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T05:07:13+08:00
- test/four-network-profile-run8: pass: `build-active-profiles`对network/network_http/network_websocket/network_server四profile执行build、pack、materialize并退出0；五个tgz摘要分别为runtime `76692136...F50C`、network `3A87A9A8...9025`、HTTP `EBC09C7F...226B`、WebSocket `8C36FB7E...DCB3`、Server `A90565DA...63BC`，manifest=`0B708E00...327C`。四份shared runtime DLL与import lib各自摘要完全一致，分别为`5EE2855E...A2DC`与`3340122E...6683`; covers=policy/minimal-closure,policy/immutable-receipts,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T05:07:13+08:00
- test/server-lifecycle-final-review: pass: 见[原文](../universal/0001-network-plan0010-acceptance-history.md#history-009); covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T05:07:13+08:00

### acceptanceFinal20260906Batch3 [2026-09-06 最终验收第三批]

- test/full-ci-final-run4: pass: 见[原文](../universal/0001-network-plan0010-acceptance-history.md#history-010); covers=policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-06T03:34:35+08:00
- test/family-consumer-run5: pass: 完整入口未使用`--ts-only`或`--cpp-only`，七lane TS/WASM+C++、四target七unit familyCpp与Gateway全部通过并退出0；只读回执校验退出0。`family.json` raw SHA256=`32824E2D6353B4450695D36AB2D002DA92AB8DBCC423EEE3E973BA3911346B95`，sidecar声明同一摘要且自身raw SHA256=`5171CE824B9C9F54D8B11C368BB3EFC998D8BF20D177878871E65324B98564D5`；回执仍为`candidate:false`/`consumer-execution-only`; covers=policy/real-behavior,policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-06T03:34:35+08:00

### acceptanceFinal20260906Batch2 [2026-09-06 最终验收第二批]

- test/chat-three-browser-final-run6: pass: Chromium、Firefox、WebKit均对run-7重新绑定产物完成18/18 Web TS/WASM+Native C++ chat projection并退出0；Native client/server均读回Professional MSVC14.36.32532 compiler/linker/cache，runtime SHA256=`3D13313111DCA7EF7A66F404A7F1810946C8CDF7B7AD4898D4FF27DEBF1659C8`。Firefox仅有既有非致命pattern warning，pageErrors为空；不代表HTTPS或required平台; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T03:34:35+08:00
- test/four-network-profile-run7: pass: `build-active-profiles`对network/network_http/network_websocket/network_server四profile执行build、pack、materialize并退出0；五个tgz摘要分别为runtime `76692136...F50C`、network `3A87A9A8...9025`、HTTP `EBC09C7F...226B`、WebSocket `8C36FB7E...DCB3`、Server `A90565DA...63BC`，manifest=`A642DC61...A670`。四份shared runtime DLL与import lib各自摘要完全一致，分别为`3D133131...59C8`与`1F084725...FD58`; covers=policy/minimal-closure,policy/immutable-receipts,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T03:34:35+08:00
- test/server-limit-cors-focused-final: pass: 见[原文](../universal/0001-network-plan0010-acceptance-history.md#history-011); tests=tests/modules/network,tests/examples,tests/runtime; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T03:34:35+08:00

### acceptanceFinal20260906Batch1 [2026-09-06 最终验收第一批]

- test/full-ci-run2: pass: `npm run ci`使用本仓`temp/tools/emsdk-6.0.1`、其Node 22.16.0/Python 3.13.3及BuildTools MSVC14.44完成27 stages，898.0秒、退出0；Crypto/OFSTD真实Native/WASM/matrix与清理门禁通过。Network四包、runtime、manifest及family回执在full CI前后raw SHA256逐项一致；这是本机full CI证据，不是Network required平台、HTTPS、candidate或正式release; covers=policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-06T01:44:28+08:00
- test/chat-three-browser-run2: pass: Chromium、WebKit及Firefox完整chat各18个projection全部通过并退出0；Firefox须在非沙箱环境执行，原沙箱SWGL framebuffer阻塞日志继续保留为环境证据。Native客户端统一锁定Professional MSVC14.36并核验compiler/linker/cache，HTTP关闭后不再复用disposed session；不代表required平台或HTTPS; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T01:44:28+08:00

### acceptanceFinal20260906Batch0 [2026-09-06 最终验收起始批]

- test/family-consumer-run4: pass: `family-2.8.0-run-4`完整执行七lane TS/WASM+C++、四target七unit familyCpp及Gateway并退出0，读回退出0；`family.json` raw SHA256=C5CD4B88A72340DF5AB121D1FE09914A7A2CDC2E5093848569882931D3F7E629，仍为`candidate:false`与`consumer-execution-only`，不绑定最终clean源码或正式验收; covers=policy/real-behavior,policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-06T01:44:28+08:00
- test/network-post-fix-focused: pass: CivetWeb Server lifecycle 3/3、统一Native/Network focused 59/59及交付focused 123/123均退出0；交付focused在沙箱内121/123仅因Microsoft SDK目录访问被拒而失败，非沙箱同命令123/123通过，原失败日志保留。该证据覆盖本机修复与接线，不覆盖HTTPS或required平台; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T01:44:28+08:00

### acceptanceHistory20260905Batch1 [2026-09-05 历史验收第一批]

- test/handoff-unverified-server-lifecycle: fail: 见[原文](../universal/0001-network-plan0010-acceptance-history.md#history-012); covers=policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-05T14:31:02Z
- test/chat-three-browser-run1: fail: 见[原文](../universal/0001-network-plan0010-acceptance-history.md#history-013); covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-05T14:09:05Z
- test/network-post-toolchain-focused: pass: WebSocket原入口最新7/7、Node授权5/5退出0；network-focused-professional-14.36-elevated-run-1.log为21/21退出0，SHA256=911511a3446531043f7fa6f96c71de5ca3eceb60f37f33a411cd2124d7ec1b9c。此前非提升权限的临时CMake配置MSB4184访问失败保留；该证据不覆盖随后新增的chat修复; covers=policy/honest-scope,policy/real-behavior; reviewed=Codex; datetime=2026-09-05T14:09:05Z
### acceptanceHistory20260905Batch2 [2026-09-05 历史验收第二批]

- test/family-consumer-run2: pass: 见[原文](../universal/0001-network-plan0010-acceptance-history.md#history-013); covers=policy/real-behavior,policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-05T13:45:07Z
- test/four-network-profile-delivery: pass: 见[原文](../universal/0001-network-plan0010-acceptance-history.md#history-014); covers=policy/honest-scope,policy/minimal-closure; reviewed=Codex; datetime=2026-09-05T13:39:59Z
- test/package-history-preservation: pass: run-5暴露既有pack清理会删除同包全部旧版本；四份2.7.0 tgz已从旧消费者npm cache恢复原始字节，predecessor-artifact-byte-restoration.json记录来源和原SHA，G0八项摘要一致，未重打旧包或修改历史receipt。cleanOwnedPackageArtifacts现要求明确releaseVersion且只清理本次版本；package-history-preservation-red.log退出1且两测试失败，green.log退出0且28/28通过; covers=policy/immutable-receipts,policy/honest-scope; reviewed=Codex; datetime=2026-09-05T13:39:59Z
### acceptanceHistory20260905Batch3 [2026-09-05 历史验收第三批]

- test/family-consumer-nested-result: fail: family-2.8.0-run-1-summary.json退出1，错误发生于所有lane/server/familyCpp执行后的receipt写入；嵌套结果未解包导致证据路径误报缺失，原运行聚合结果未输出，不能判消费通过。family-consumer-nested-lane-red.log退出1，green.log五测试通过退出0；完整run-2继续，未缩小正式要求; covers=policy/honest-scope,policy/real-behavior; reviewed=Codex; datetime=2026-09-05T13:39:59Z
- test/native-notification-close: pass: 见[原文](../universal/0001-network-plan0010-acceptance-history.md#history-015); covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-05T12:45:08Z
- test/native-supporting-gates: pass: temp/network-plan0010-20260905/websocket-native-family-postbuildfix.log为原入口7/7退出0，Node授权node-authorization-native.log为5/5退出0，构建接线focused-network-build-wiring-professional-rerun.log为24/24退出0；属于对应源码批次的本机专项证据，后续共享runtime变更仍需统一复验; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-05T12:45:08Z
### acceptanceHistory20260905Batch4 [2026-09-05 历史验收第四批]

- test/full-ci-and-profile-attempt: fail: 见[原文](../universal/0001-network-plan0010-acceptance-history.md#history-015); covers=policy/honest-scope,policy/minimal-closure; reviewed=Codex; datetime=2026-09-05T12:45:08Z
- test/native-a-run3: pass: 见[原文](../universal/0001-network-plan0010-acceptance-history.md#history-016); covers=policy/real-behavior,policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-05T10:52:08Z
- test/consumer-delivery-final-focused: pass: 统一 focused 为84 tests、83 pass、0 fail、1 skip，退出0；覆盖consumer/chat/manual/sdk composition/build-active/materialized-scope，skip为缺少2.8.0 capability tgz；仅为入口与回执校验，不代表完整四包消费、required平台或正式candidate。日志为`temp/network-plan0010-20260905/consumer-delivery-final-focused.log`; covers=policy/honest-scope,policy/minimal-closure; reviewed=Codex; datetime=2026-09-05T09:46:03Z
### acceptanceHistory20260905Batch5 [2026-09-05 历史验收第五批]

- test/native-final-2: fail: 见[原文](../universal/0001-network-plan0010-acceptance-history.md#history-017); covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-05T09:46:03Z
- test/consumer-entry-batch: pass: 三个消费者接线test文件47通过0失败1因缺2.8包跳过，退出0；build-active/materialize入口21通过，退出0；仅入口及防篡改校验，不代表新四包消费。日志位于temp/network-plan0010-20260905; covers=policy/honest-scope,policy/minimal-closure; reviewed=Codex; datetime=2026-09-05T08:40:16Z
- test/executable-plan-review: pass: 独立审计问题已转为执行门禁；npm run audit退出0、阻断0、告警8；diff/UTF8/LF检查通过。仅文档，网络构建测试未运行; covers=policy/https-required,policy/managed-enhancements,policy/minimal-closure,policy/honest-scope; reviewed=Codex; datetime=2026-09-05T04:40:16Z
- test/capability-revision: pass: 独立文档复核通过；npm run audit退出0、阻断0、告警6；diff及UTF8/LF检查通过；仅文档验证，不代表实现或生产验收; covers=policy/https-required,policy/managed-enhancements,policy/minimal-closure,policy/honest-scope; reviewed=Codex; datetime=2026-09-05T04:11:01Z

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

2.8.0历史消费验收已有通过记录；当前版本及release未据此验收。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

复用原计划执行合同，后续候选逐目标验收。URI准入归RFC-0038，本轮仅文档。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Batch10：ARM64 clean-source仅编译/链接通过，无运行证据；2.8.0 family七lane及familyCpp通过。回执仍为candidate=false/consumer-execution-only，不代签release；HTTP/2与压缩按Batch7暂缓。历史原文和冻结证据保留。

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

外部资料见下方执行合同。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

[完整参考资料](../universal/0002-network-plan0010-execution-contract.md#references)。
## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 2.8 | 2026-09-07 | 闭合ARM64编译/链接与clean-source family回执；release独立。
- 2.7 | 2026-09-07 | 闭合Firefox CA、TLS边界和Linux WASM；冻结ARM64/macOS范围。
- 2.6 | 2026-09-07 | 记录RFC-0022 resolver、HTTPS/WSS正负例及full CI。
- 2.5 | 2026-09-07 | 记录维护者明确批准RFC-0022 resolver/trust公共面及HTTPS Server/WSS实施，B批由blocked转入pending；尚无TLS实现或运行结论。
- 2.4 | 2026-09-07 | 记录源码拆分、Windows构建锁处理与current-source full CI run-13；保留Firefox、跨平台、HTTPS和candidate边界。
- 2.3 | 2026-09-07 | 记录浏览器投影子进程生命周期、当前Firefox basic blocked、CivetWeb stop快照竞态RED/GREEN、Linux x64 run-10与Windows full CI run-11；保留Linux WASM、其余required平台、HTTPS、candidate与release边界。
- 2.2 | 2026-09-06 | 记录Native构建锁/超时SSOT、Windows final run-16/10/8源码重绑定和Linux x64 Native run-7；保留Linux WASM、其余required平台、HTTPS、candidate与release边界。
- 2.1 | 2026-09-06 | 记录504 keep-alive连接关闭最终修复、四profile run-10、三浏览器最新复验、family run-7与full CI run-6；15项字节绑定一致，保留HTTPS、required平台和candidate边界。
- 2.0 | 2026-09-06 | 记录最终生命周期复审、四profile run-8、三浏览器post-review、family run-6与full CI run-5；15项字节绑定一致，保留HTTPS、required平台和candidate边界。
- 1.9 | 2026-09-06 | 记录maxSessions/CORS复核、四profile run-7、family run-5及full CI run-4证据。
- 1.8 | 2026-09-06 | 记录Native工具链与CivetWeb生命周期修复、三浏览器chat、四profile run-6、family run-4、focused及full CI通过；保留HTTPS、required平台和candidate边界。
- 1.6 | 2026-09-05 | 记录Native run3在Windows同一VS17Professional/MSVC14.36 family下七个EXE与八targets构建通过、HTTP资源/背压断言通过；明确A/C继续、全目标未完成，保留旧run1/run2 HTTP真RED历史。
- 1.6 | 2026-09-05 | 补充两处Native通知缺口红绿、完整HTTP退出与资源归零、WS/授权专项、FullCI及四profile真实失败记录，保持实施中。
- 1.5 | 2026-09-05 | live G0分配2.8.0、冻结写集与required集合，进入A和独立消费者实施；记录RFC-0022及HTTPS内存适配阻塞，保留未验收状态。
- 1.4 | 2026-09-05 | 补 G0 冻结、三包责任/写集/红绿测试、行为 oracle、receipt 证据和真实命令；修正 Generator、权限、loop/worker 与新版本 consumer 边界，保留 pending。
- 1.3 | 2026-09-05 | 按维护者最终边界限定成熟且低工作量增强；高工作量保留后续，实验性Server HTTP2排除实施及试验。
- 1.2 | 2026-09-05 | 纳入客户端HTTP2与基础压缩；服务端HTTP2单列上游实验性风险和验证/决策门，保持基础能力优先。
- 1.1 | 2026-09-05 | 纠正TLS条件项偏差，将本地HTTPS Server、受管resolver前置和真实客户端访问设为本轮必做。
- 1.0 | 2026-09-05 | 建立方案后按维护者反馈收缩为公共loop、方案偏差和必要消费闭环，扩展与性能优化暂缓。
