---
id: ofsl-network-plan0010-acceptance-history
protocol: aiep@1.0
template: UniversalV1
type: doc.universal
status: active
module: network
version: "0.1.0"
datetime: "2026-12-05T04:30:00+08:00"
---

# title [Network Plan0010 历史验收原文、来源身份与结论范围的受管归档快照说明]
> 要求：用一句话概括文档核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

保留Plan0010拆分前acceptanceRecords原文，仅用于历史追溯，不将旧记录升级为当前版本验收。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `mainContent` | 正文 |
| `appendix` | 附录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Network Plan0010](../plan/0010-network-production-capability-expansion-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

保留Plan0010拆分前acceptanceRecords原文，仅用于历史追溯，不将旧记录升级为当前版本验收。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

原Plan0010约79KB；按40KB上限拆分职责，不改变原receipt、制品或验收身份。本文由原受管正文转存，不新增产品运行结论。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

Network维护者、消费者和审查者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

只维护原Plan0010拆分后的正文；产品状态归父计划，固定证据和receipt不变。


## mainContent [正文]
> 要求：写出本文档的主体内容。必须围绕文档目的展开，至少包含核心事实、关键步骤、设计说明、决策依据、结论或可执行要求中的一种；不要只写占位句、泛泛背景或跳转到参考文档。

完整历史原文及来源摘要保留在appendix，按原顺序分段展示。本文只用于追溯；原回执和冻结制品未修改，当前产品状态仍以父计划和实际回执为准。

## appendix [附录]
> 要求：放置长 JSON、数据表、规范原文、代码块等不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

原始来源：`docs/network/plan/0010-network-production-capability-expansion-plan.md`，拆分前原始字节SHA-256为`46c996b4f01b8c59c77fb70b946f4960b81730cb39a83a4dd6f608d65fce8869`。固定receipt和制品未修改；最新状态与实际回执仍从父计划进入。以下为原文快照，内部日期、失败、pending和claim均保留，不是本轮执行记录。

### history-001 [历史原文片段1]

````text
## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### acceptanceFinal20260907Batch10 [2026-09-07 ARM64与clean-source candidate闭合批次]

- test/linux-arm64-clean-source-cross-link: pass: 从clean commit `e84b6bf7a4b9a17378db35bf9cc3767fccb3ca20`的`git archive`恢复源码，仓库Generator生成`network_server` 38项及`network_capability` 29项制品；WSL Ubuntu以GNU 15.2.0 `aarch64-linux-gnu-gcc/g++`完成Network Server、CivetWeb、libuv、libcurl、MbedTLS及公开C++ SDK编译/链接，`file`确认为GNU/Linux ARM aarch64 ELF，SHA256=`1cb3800cde208027a1212c08d56058c80c9481c74317f7b958af2f8bb7ec1376`。本机无ARM运行器，结论仅为compile/link pass; tests=tests/build; covers=policy/minimal-closure,policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-07T12:37:14+08:00
- test/clean-source-family-candidate: pass: clean source `e84b6bf7a4b9a17378db35bf9cc3767fccb3ca20`运行完整2.8.0 family入口，七lane TS/WASM与C++、familyCpp及Gateway六项observation全部pass，独立readback退出0；回执`reports/network/2.8.0/network-2.8.0-e84b6bf7-20260907/family.json`的digest=`feaa8b37429022e461ddf2d7a4aa418b7f2ec8f3dae2afb605b3af440caadd0e`、`diagnostic=false`、`worktreeStatus=""`，并保持`candidate=false`/`consumer-execution-only`，不替代正式release; covers=policy/real-behavior,policy/immutable-receipts,policy/honest-scope; reviewed=Codex; datetime=2026-09-07T12:37:14+08:00

### acceptanceFinal20260907Batch9 [2026-09-07 TLS边界与Linux WASM闭合批次]


````

### history-002 [历史原文片段2]

````text
- test/firefox-custom-ca-https-wss: pass: Playwright Firefox 1.62.1在非沙箱GUI进程环境通过`PLAYWRIGHT_FIREFOX_POLICIES_JSON`指向的独立enterprise policy导入项目测试CA，真实访问公开Server SDK的`https://localhost`并完成WSS消息往返；输出明确`bypassedCertificateErrors=false`。同一Firefox在受限沙箱内复现SWGL启动超时，非沙箱HTTP/WS基线6秒退出0，故未把沙箱图形阻塞误判为TLS失败; tests=tests/browser; covers=policy/https-required,policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-07T11:31:24+08:00
- test/rfc0022-tls-edge-cases: pass: Native公开SDK真实覆盖证书/私钥错配、端口占用、明文误连、半握手停止有界清理、HTTPS同listener顺序keep-alive及32768字节多次读取流式响应；修复MbedTLS key-pair校验初始化顺序及CivetWeb握手停止唤醒后focused退出0，vendor patch SHA256=`183ad93a...01a7`与两份锁定元数据一致; tests=tests/framework/CheckOFSNContext.mjs,tests/modules/network,tests/runtime; covers=policy/https-required,policy/real-behavior,policy/managed-enhancements; reviewed=Codex; datetime=2026-09-07T11:31:24+08:00
- test/linux-x64-wasm-family: pass: WSL Ubuntu使用`/usr/bin/node`对2.8.0受管tgz运行`--ts-only --ci-json`，七lane TS/WASM全部pass，HTTP/WS真实往返、Server显式NOT_SUPPORTED边界及Gateway六项observation均通过；`family.json`二次读回退出0，且明确`diagnostic=true`、`candidate=false`、`consumer-execution-only`，不替代Native或candidate; covers=policy/real-behavior,policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-07T11:31:24+08:00

### acceptanceFinal20260907Batch8 [2026-09-07 RFC-0022 Windows TLS 实施批次]

- test/full-ci-rfc0022-current-source: pass: 最终源码状态的当前checkout使用本仓EMSDK 6.0.1、Node 22.16.0、Python 3.13.3与BuildTools MSVC14.44.35207完成`npm run ci` full profile，824.0秒、退出0；此前运行分别在stale全量Generator产物、OFSTD allowlist与源码拆分后新增header中文WHY注释门禁真实失败，逐项修复后从头重跑。该证据不替代required平台、浏览器可信正例、clean candidate或release; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-07T07:20:00+08:00

````

### history-003 [历史原文片段3]

````text
- test/rfc0022-public-sdk-native-tls: pass: 公开C++ Server SDK和公开`ofsn_context_set_tls_material_resolver`真实启动内存证书HTTPS/WSS listener；Native HTTP/WSS客户端以显式trustRef完成请求响应与消息，并覆盖未知ref、非法/过期证书、默认不信任、hostname不匹配及非法trust bundle，解析token均配对release；计划指定命令4/4退出0; covers=policy/https-required,policy/real-behavior,policy/single-pipeline; reviewed=Codex; datetime=2026-09-07T06:59:38+08:00
- test/rfc0022-runtime-browser-focused: pass: context resolver专项3/3、HTTP 6/6、WebSocket 7/7、浏览器runtime 6/6及vendor构建计划4/4均退出0；Standard Web在显式custom CA无法隔离注入时返回NOT_SUPPORTED且无验证绕过，required浏览器可信正例仍blocked; covers=policy/https-required,policy/honest-scope,policy/provider-private; reviewed=Codex; datetime=2026-09-07T06:59:38+08:00

### acceptanceFinal20260907Batch7 [2026-09-07 runner 与 Server stop 生命周期批次]

- test/full-ci-current-source-run13: pass: 完成审计要求的源码拆分与Windows构建锁瞬时`EPERM`保守处理后，当前checkout使用本仓EMSDK 6.0.1、Node 22.16.0、Python 3.13.3与BuildTools MSVC14.44.35207运行`npm run ci`，27 stages在797.4秒内全部通过并退出0；日志SHA256=`2B5C9759...C492`。run-12因继承的`EMSDK*`错误指向空`build/emsdk`在Crypto WASM阶段退出1，纠正进程级工具链路由后从头重跑，不安装或修改PATH。这是full本地等价门禁，不替代Network required平台、HTTPS、candidate或release; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-07T04:45:00+08:00

````

### history-004 [历史原文片段4]

````text
- test/linux-x64-native-final-run10: pass: 从SHA256=`6C1B2F0C...4959`的base HEAD `f5e68f56`归档加18文件overlay构造隔离Linux x64源树；Generator/check、42项toolchain focused、31项chat contract、POSIX source-free/link trace、七Network module Native build、capability/DNS/TCP/UDP/HTTP与TCP/UDP resource运行时、WebSocket/Server权威测试均退出0。修复前Server直接重复捕获7/10通过、3/10因“HTTP stop快照未包含当前代连接”失败；stop-gate注销顺序修复后20/20通过。receipt SHA256=`9D45DAE4...A289`；环境无`emcc`，故Linux WASM保持blocked; covers=policy/real-behavior,policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-07T04:10:00+08:00
- test/browser-runner-process-lifecycle-run20: pass: runner将每个Playwright投影隔离为有界单JSON子进程并在JSON输出后收口残留句柄；focused 31/31与Windows关联focused 42/42通过。Chromium/WebKit完整34/34分别退出0，SHA256=`B8C10878...AF8BC`/`9A1B4601...A222`；Firefox仅跑basic向量，Native通过但Web在30秒launch timeout及SWGL framebuffer错误下blocked，子进程输出后被SIGTERM收口且PID不再存活，SHA256=`0DC3DE35...E9A7`。按门禁未运行Firefox full；不得沿用历史Firefox GREEN宣称当前环境通过; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-07T04:10:00+08:00
- test/civet-stop-snapshot-order-red-green: pass: Linux直接重复首先捕获3个失败样本；新增确定性源码顺序测试RED退出1，修复`civetConnectionClosed`仅在成功进入Civet gate后注销当前代连接，同一测试GREEN退出0。Windows关联focused 42/42、Linux Server权威与20/20重复及当前源码full CI run-13均通过; covers=policy/real-behavior,policy/minimal-closure; reviewed=Codex; datetime=2026-09-07T04:10:00+08:00

### acceptanceFinal20260906Batch6 [2026-09-06 跨平台与最终源码绑定批次]


````

### history-005 [历史原文片段5]

````text
- test/linux-x64-native-final-run7: pass: 从SHA256=`6C1B2F0C...4959`的base HEAD `f5e68f56`归档加11文件摘要一致overlay构造隔离Linux x64源树；toolchain focused、Generator、全部Native build、capability/DNS/TCP/UDP/HTTP、TCP/UDP资源、Server连续10次、WebSocket权威7/7及Server权威入口均退出0，`overall=0`。环境为WSL2 Ubuntu x86_64、Node 22.22.2、CMake 4.2.3、GCC/G++ 15.2.0；`emcc=not-found`，所以仅证明Linux x64 Native，不证明Linux WASM/profile/package、HTTPS、candidate或release。证据为`temp/network-plan0010-20260905/linux-server-final-run-7/{exit-codes.tsv,linux-x64-platform-receipt.json}`; covers=policy/real-behavior,policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-06T16:15:00+08:00
- test/full-ci-close-state-run8: pass: `npm run ci`使用本仓EMSDK 6.0.1及其Node 22.16.0/Python 3.13.3，并使用BuildTools MSVC14.44.35207完成27 stages、823.2秒、退出0；日志为`temp/network-plan0010-20260905/full-ci-emsdk601-buildtools1444-close-state-run-8.log`。这是Windows本机全局回归，不替代Network required平台、HTTPS、candidate或release; covers=policy/honest-scope; reviewed=Codex; datetime=2026-09-06T16:15:00+08:00
- test/family-consumer-final-run10: pass: 对final run-16物化产物运行完整入口，未使用`--ts-only`或`--cpp-only`；七lane TS/WASM+C++、四target七unit familyCpp与Gateway全部通过，生产回执与独立磁盘读回均退出0。`family.json` raw SHA256=`8AFE24A7...1FC`、sidecar raw SHA256=`D7F1FB52...C678`，回执明确保持`candidate:false`/`consumer-execution-only`; covers=policy/real-behavior,policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-06T16:15:00+08:00
- test/chat-three-browser-final-run16: pass: Chromium、Firefox、WebKit分别对final run-16物化产物完成18/18 Web TS/WASM+Native C++ chat projection并退出0；Native client/server均读回Professional MSVC14.36.32532。三引擎结果不代表HTTPS或其余required平台; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T16:15:00+08:00

````

### history-006 [历史原文片段6]

````text
- test/four-network-profile-final-run16: pass: `build-active-profiles`对四个Network staged profile完成build、pack、materialize并退出0；manifest SHA256=`02F6A091...FAC5`，五个2.8.0 tgz摘要分别为runtime `76692136...F50C`、network `3A87A9A8...9025`、HTTP `EBC09C7F...226B`、WebSocket `8C36FB7E...DCB3`、Server `A90565DA...63BC`。四份shared runtime DLL与import lib摘要分别一致为`307C2365...052A`与`F5471F3B...3C53`; covers=policy/minimal-closure,policy/immutable-receipts,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T16:15:00+08:00
- test/network-focused-close-state-run8: pass: Native CMake owner-lock恢复、工具链cache回读、HTTP/WebSocket/Server关闭状态统一focused共21/21且退出0；构建超时由统一SSOT派生，不再由各测试硬编码，陈旧锁只在确认owner死亡或legacy无owner超过宽限期时回收; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T16:15:00+08:00

### acceptanceFinal20260906Batch5 [2026-09-06 最终验收第五批]

- test/full-ci-latest-run6: pass: `npm run ci`使用本仓EMSDK 6.0.1及其Node 22.16.0/Python 3.13.3，并使用BuildTools MSVC14.44.35207完成27 stages，969.4秒、退出0；Crypto Native 3/3、Crypto matrix 150/150、OFSTD Native/WASM各102向量及OFSTD matrix均通过。Network五个2.8.0 tgz、manifest、四份runtime DLL、四份import lib及family run-7回执共15项raw SHA256在full CI前后差异为0；日志与摘要位于`temp/network-plan0010-20260905/full-ci-emsdk601-buildtools1444-latest-run-6.log`及`final-full-ci-{pre,post}-hashes-latest-run-6.json`，仍非required平台、HTTPS、candidate或release; covers=policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-06T07:22:39+08:00

````

### history-007 [历史原文片段7]

````text
- test/family-consumer-run7: pass: 完整入口未使用`--ts-only`或`--cpp-only`，七lane TS/WASM+C++、四target七unit familyCpp与Gateway全部通过并退出0；只读回执校验退出0。`family.json` raw SHA256=`5C2D3511C5FB507726B26C6819AC12D1D9B07DECB1BB70B3D192B60D1721D9E3`，sidecar raw SHA256=`B9BA02B5388D69A77F685FCD0B878578D4993033E93BE3C43AFC7915E9EFDA22`，回执仍为`candidate:false`/`consumer-execution-only`; covers=policy/real-behavior,policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-06T07:22:39+08:00
- test/chat-three-browser-final-run10: pass: Chromium run-10直接完成18/18并退出0；Firefox sandbox run-10因SWGL framebuffer映射失败且残留子进程而退出1，保留日志并精确终止该测试进程树，非沙箱run-11完成18/18并退出0；WebKit sandbox run-10因asset server监听端口`EACCES`退出1，非沙箱run-11完成18/18并退出0。全部Native client/server均读回Professional MSVC14.36.32532，未复现`0xC0000005`；三引擎结果不代表HTTPS或required平台; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T07:22:39+08:00
- test/four-network-profile-run10: pass: `build-active-profiles`对network/network_http/network_websocket/network_server四profile执行build、pack、materialize并退出0；五个tgz摘要保持runtime `76692136...F50C`、network `3A87A9A8...9025`、HTTP `EBC09C7F...226B`、WebSocket `8C36FB7E...DCB3`、Server `A90565DA...63BC`，最终manifest=`D334F2CE...E05FCF`。最终四份shared runtime DLL与import lib各自摘要完全一致，分别为`73F531FB...AC83`与`3340122E...6683`; covers=policy/minimal-closure,policy/immutable-receipts,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T07:22:39+08:00

````

### history-008 [历史原文片段8]

````text
- test/server-timeout-keepalive-final: pass: 新增真实HTTP RED验证accept超时504后同一keep-alive连接不得继续承载请求，RED两轮均为2/3且报“504后重连响应错误”；修复后Provider写入`Connection: close`、标记session关闭、完成回调并关闭连接，CivetWeb handler返回504终止默认处理。最终Native build与harness均退出0并输出`NETWORK_SERVER_NATIVE_HARNESS_GREEN`，覆盖原连接EOF及新连接恢复200; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T07:22:39+08:00

### acceptanceFinal20260906Batch4 [2026-09-06 最终验收第四批]

- test/full-ci-post-review-run5: pass: `npm run ci`使用本仓EMSDK 6.0.1及其Node 22.16.0/Python 3.13.3，并使用BuildTools MSVC14.44.35207完成27 stages，749.7秒、退出0；Crypto与OFSTD Native cache回读的compiler/linker均来自同一BuildTools实例。Network五个2.8.0 tgz、manifest、四份runtime DLL、四份import lib及family run-6回执共15项raw SHA256在full CI前后差异为0；日志与摘要位于`temp/network-plan0010-20260905/full-ci-emsdk601-buildtools1444-post-review-run-5.log`及`final-full-ci-{pre,post}-hashes-post-review-run-5.json`，仍非required平台、HTTPS、candidate或release; covers=policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-06T05:07:13+08:00
- test/family-consumer-run6: pass: 完整入口未使用`--ts-only`或`--cpp-only`，七lane TS/WASM+C++、四target七unit familyCpp与Gateway全部通过并退出0；只读回执校验退出0。`family.json` raw SHA256=`93084792CEBB794E930D0FE2C3C65B796591011DB74E107A4974B136E02341E7`，sidecar raw SHA256=`8DD9BB619C1CE085545CB817273F8FD0B4AA7A1BC1150A22E9E5ADC678BA1F1E`，回执仍为`candidate:false`/`consumer-execution-only`; covers=policy/real-behavior,policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-06T05:07:13+08:00

````

### history-009 [历史原文片段9]

````text
- test/chat-three-browser-post-review: pass: Chromium run-8、WebKit run-8及Firefox非沙箱run-9均对run-8产物完成18/18 Web TS/WASM+Native C++ chat projection并退出0，Native compile/link/cache均回读Professional MSVC14.36.32532；Firefox沙箱运行因SWGL framebuffer映射失败而阻塞浏览器projection，保留日志并在不改浏览器安全策略的非沙箱环境通过。三浏览器结果不代表HTTPS或required平台; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T05:07:13+08:00
- test/four-network-profile-run8: pass: `build-active-profiles`对network/network_http/network_websocket/network_server四profile执行build、pack、materialize并退出0；五个tgz摘要分别为runtime `76692136...F50C`、network `3A87A9A8...9025`、HTTP `EBC09C7F...226B`、WebSocket `8C36FB7E...DCB3`、Server `A90565DA...63BC`，manifest=`0B708E00...327C`。四份shared runtime DLL与import lib各自摘要完全一致，分别为`5EE2855E...A2DC`与`3340122E...6683`; covers=policy/minimal-closure,policy/immutable-receipts,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T05:07:13+08:00
- test/server-lifecycle-final-review: pass: 复审新增慢速未知长度请求在读body前占用`maxSessions`、chunked/read错误清理及transport关闭唤醒测试；reservation RED构建退出0且运行退出2，修复后Native Server harness输出`NETWORK_SERVER_NATIVE_HARNESS_GREEN`并退出0。统一post-review focused首轮122/123，唯一失败为Windows临时目录rename `EPERM`；原日志保留，隔离重跑对应SDK composition 14/14退出0，不把首轮写成全绿; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T05:07:13+08:00

### acceptanceFinal20260906Batch3 [2026-09-06 最终验收第三批]


````

### history-010 [历史原文片段10]

````text
- test/full-ci-final-run4: pass: `npm run ci`使用本仓EMSDK 6.0.1及其Node 22.16.0/Python 3.13.3，并使用现场核实的BuildTools MSVC14.44.35207完成27 stages，876.8秒、退出0；cache读回compiler/linker同一BuildTools实例。run-3因输入了不存在的D盘BuildTools路径在`test:crypto-native`退出1，失败日志保留；修正前后未安装依赖或修改PATH。五个2.8.0 tgz、manifest、四份runtime、import lib和family回执在full CI前后12项raw SHA256差异为0；仍非required平台、HTTPS、candidate或release; covers=policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-06T03:34:35+08:00
- test/family-consumer-run5: pass: 完整入口未使用`--ts-only`或`--cpp-only`，七lane TS/WASM+C++、四target七unit familyCpp与Gateway全部通过并退出0；只读回执校验退出0。`family.json` raw SHA256=`32824E2D6353B4450695D36AB2D002DA92AB8DBCC423EEE3E973BA3911346B95`，sidecar声明同一摘要且自身raw SHA256=`5171CE824B9C9F54D8B11C368BB3EFC998D8BF20D177878871E65324B98564D5`；回执仍为`candidate:false`/`consumer-execution-only`; covers=policy/real-behavior,policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-06T03:34:35+08:00

### acceptanceFinal20260906Batch2 [2026-09-06 最终验收第二批]

- test/chat-three-browser-final-run6: pass: Chromium、Firefox、WebKit均对run-7重新绑定产物完成18/18 Web TS/WASM+Native C++ chat projection并退出0；Native client/server均读回Professional MSVC14.36.32532 compiler/linker/cache，runtime SHA256=`3D13313111DCA7EF7A66F404A7F1810946C8CDF7B7AD4898D4FF27DEBF1659C8`。Firefox仅有既有非致命pattern warning，pageErrors为空；不代表HTTPS或required平台; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T03:34:35+08:00

````

### history-011 [历史原文片段11]

````text
- test/four-network-profile-run7: pass: `build-active-profiles`对network/network_http/network_websocket/network_server四profile执行build、pack、materialize并退出0；五个tgz摘要分别为runtime `76692136...F50C`、network `3A87A9A8...9025`、HTTP `EBC09C7F...226B`、WebSocket `8C36FB7E...DCB3`、Server `A90565DA...63BC`，manifest=`A642DC61...A670`。四份shared runtime DLL与import lib各自摘要完全一致，分别为`3D133131...59C8`与`1F084725...FD58`; covers=policy/minimal-closure,policy/immutable-receipts,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T03:34:35+08:00
- test/server-limit-cors-focused-final: pass: 有界Native harness最终输出`NETWORK_SERVER_NATIVE_HARNESS_GREEN`并退出0，覆盖keep-alive关闭/复用、maxSessions=1第二物理连接503、请求体413、accept超时504及三类错误CORS；最终交付focused 135/135退出0。历史RED依次暴露错误Core鉴权断言、第二连接未拒绝和单worker饥饿，均保留且未用放宽安全策略规避；公开授权继续由C ABI在I/O前执行，Core不重复决策; tests=tests/modules/network,tests/examples,tests/runtime; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T03:34:35+08:00

### acceptanceFinal20260906Batch1 [2026-09-06 最终验收第一批]

- test/full-ci-run2: pass: `npm run ci`使用本仓`temp/tools/emsdk-6.0.1`、其Node 22.16.0/Python 3.13.3及BuildTools MSVC14.44完成27 stages，898.0秒、退出0；Crypto/OFSTD真实Native/WASM/matrix与清理门禁通过。Network四包、runtime、manifest及family回执在full CI前后raw SHA256逐项一致；这是本机full CI证据，不是Network required平台、HTTPS、candidate或正式release; covers=policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-06T01:44:28+08:00
- test/chat-three-browser-run2: pass: Chromium、WebKit及Firefox完整chat各18个projection全部通过并退出0；Firefox须在非沙箱环境执行，原沙箱SWGL framebuffer阻塞日志继续保留为环境证据。Native客户端统一锁定Professional MSVC14.36并核验compiler/linker/cache，HTTP关闭后不再复用disposed session；不代表required平台或HTTPS; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T01:44:28+08:00


````

### history-012 [历史原文片段12]

````text
### acceptanceFinal20260906Batch0 [2026-09-06 最终验收起始批]

- test/family-consumer-run4: pass: `family-2.8.0-run-4`完整执行七lane TS/WASM+C++、四target七unit familyCpp及Gateway并退出0，读回退出0；`family.json` raw SHA256=C5CD4B88A72340DF5AB121D1FE09914A7A2CDC2E5093848569882931D3F7E629，仍为`candidate:false`与`consumer-execution-only`，不绑定最终clean源码或正式验收; covers=policy/real-behavior,policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-06T01:44:28+08:00
- test/network-post-fix-focused: pass: CivetWeb Server lifecycle 3/3、统一Native/Network focused 59/59及交付focused 123/123均退出0；交付focused在沙箱内121/123仅因Microsoft SDK目录访问被拒而失败，非沙箱同命令123/123通过，原失败日志保留。该证据覆盖本机修复与接线，不覆盖HTTPS或required平台; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-06T01:44:28+08:00

### acceptanceHistory20260905Batch1 [2026-09-05 历史验收第一批]

- test/handoff-unverified-server-lifecycle: fail: 收尾接续：用户要求子代理结束后换新对话；代理均已结束，无运行中的本轮session。原chat消费者cache确认为BuildTools14.44，而临时同源码/同包的Professional14.36客户端据代理回报连续5次通过，原EXE连续5次0xC0000005；工具链差异已证实，CRT/ABI混用仍是待确认推断，不得直接删除旧cache。最后四个CivetHTTP/Server文件留下未编译未GREEN的生命周期补丁；red-1/2均退出0未命中，red-3退出1但未达第二请求边界，不是目标504 RED。下一对话先审这四文件与消费者实际工具链，再修复并整批重验；full CI、HTTPS、required平台、最终audit及本地提交均未闭合。 精确HEAD、dirty写集、四文件raw SHA及历史8项校验保存在temp/network-plan0010-20260905/handoff-20260905.json；不宣称目标完成; covers=policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-05T14:31:02Z

````

### history-013 [历史原文片段13]

````text
- test/chat-three-browser-run1: fail: temp/network-plan0010-20260905/chat-2.8.0-browser-batch-run-1.json记录三引擎完整chat命令均退出1；Chromium为18pass/16fail，Firefox及WebKit为19pass/15fail，各34项。Native客户端正常I/O路径以0xC0000005退出；Web HTTP消息与超限返回504且无CORS响应头，已定位到关闭后复用disposed HTTP session。Chromium另遇asset动态端口2049被浏览器拒绝；高位动态端口保护已有真实HTTP RED→7/7 GREEN，日志chat-asset-port-red.log与green.log。原始三引擎JSON保留，崩溃及会话关闭修复进行中，不能以family run-2通过代替chat验收; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-05T14:09:05Z
- test/network-post-toolchain-focused: pass: WebSocket原入口最新7/7、Node授权5/5退出0；network-focused-professional-14.36-elevated-run-1.log为21/21退出0，SHA256=911511a3446531043f7fa6f96c71de5ca3eceb60f37f33a411cd2124d7ec1b9c。此前非提升权限的临时CMake配置MSB4184访问失败保留；该证据不覆盖随后新增的chat修复; covers=policy/honest-scope,policy/real-behavior; reviewed=Codex; datetime=2026-09-05T14:09:05Z
### acceptanceHistory20260905Batch2 [2026-09-05 历史验收第二批]

- test/family-consumer-run2: pass: temp/network-plan0010-20260905/family-2.8.0-run-2-summary.json记录完整命令退出0（未使用ts-only/cpp-only），七lane TS/WASM及C++、四target七unit familyCpp和Gateway全pass。family-2.8.0-run-2/family.json的raw SHA256=e25ab74efb2e1454032498107dd41c702be5ffdcd788d9b4c7edfd9703471cb2，missing=[]；代理独立verify与root只读verify均退出0，root输出为family-2.8.0-root-readback.json。回执diagnostic=false、candidate=false、claim=consumer-execution-only；不代表required平台、HTTPS或正式发布; covers=policy/real-behavior,policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-05T13:45:07Z

````

### history-014 [历史原文片段14]

````text
- test/four-network-profile-delivery: pass: temp/network-plan0010-20260905/four-network-profile-build-active-profiles-2.8.0-run-5-summary.json记录四profile入口退出0，四包pack/materialize全部通过；four-network-package-validation-2.8.0.json确认version=2.8.0与七unit。root独立读回四DLL均为afa59400139cdf120a25941b0fa50c3e78978ab8af2bb8c2dfb66615e2a0140d、四import library均为5962849d8a2087cf68d56c413aa1d80541379492de7d8d2ac4860cba20edc237。run-3缺MbedTLS target、run-4缺Winsock链接与旧cache混用均保留为失败；不代表完整消费或发布; covers=policy/honest-scope,policy/minimal-closure; reviewed=Codex; datetime=2026-09-05T13:39:59Z
- test/package-history-preservation: pass: run-5暴露既有pack清理会删除同包全部旧版本；四份2.7.0 tgz已从旧消费者npm cache恢复原始字节，predecessor-artifact-byte-restoration.json记录来源和原SHA，G0八项摘要一致，未重打旧包或修改历史receipt。cleanOwnedPackageArtifacts现要求明确releaseVersion且只清理本次版本；package-history-preservation-red.log退出1且两测试失败，green.log退出0且28/28通过; covers=policy/immutable-receipts,policy/honest-scope; reviewed=Codex; datetime=2026-09-05T13:39:59Z
### acceptanceHistory20260905Batch3 [2026-09-05 历史验收第三批]

- test/family-consumer-nested-result: fail: family-2.8.0-run-1-summary.json退出1，错误发生于所有lane/server/familyCpp执行后的receipt写入；嵌套结果未解包导致证据路径误报缺失，原运行聚合结果未输出，不能判消费通过。family-consumer-nested-lane-red.log退出1，green.log五测试通过退出0；完整run-2继续，未缩小正式要求; covers=policy/honest-scope,policy/real-behavior; reviewed=Codex; datetime=2026-09-05T13:39:59Z

````

### history-015 [历史原文片段15]

````text
- test/native-notification-close: pass: temp/network-plan0010-20260905/close-wakeup-green-build.log退出0；close-wakeup-green-run.stdout.log完整HTTP运行在60s硬预算内退出0，新增CLOSE-WAKEUP与WAKEUP-GENERATION及既有HTTP行为全PASS，pause/resume各50次、queuePeakBytes=1048576，lease/loop/cache/reaper归零，stderr为0B；stdout SHA256=12FFD06A796642D5E7E50DB303A69600FF764FDD4C48CBFA5EDF4E4181CD7C6F。wakeup-red-run.log与close-wakeup-red-v2-run.log均真实退出1；早期wakeup-green-run.log卡在RESOURCE-ZERO后120s中断退出1，保留失败，不作为GREEN。只证明本机HTTP同步修复，不能签完整四包或候选; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-05T12:45:08Z
- test/native-supporting-gates: pass: temp/network-plan0010-20260905/websocket-native-family-postbuildfix.log为原入口7/7退出0，Node授权node-authorization-native.log为5/5退出0，构建接线focused-network-build-wiring-professional-rerun.log为24/24退出0；属于对应源码批次的本机专项证据，后续共享runtime变更仍需统一复验; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-05T12:45:08Z
### acceptanceHistory20260905Batch4 [2026-09-05 历史验收第四批]

- test/full-ci-and-profile-attempt: fail: temp/network-plan0010-20260905/full-ci-native-owner-rerun.log退出1，错误EMSDK继承使WASM前置失败；已通过four-network-profile-toolchain-verify.log确认本仓temp/tools/emsdk-6.0.1及Node bin/Python可用，未安装或修改系统环境。独立Crypto Native为3tests/2pass/1fail，Botan触发MSVC14.36 C1001；OFSTD在execution嵌套WASM处失败。四Network profile run-3日志与summary记录85秒退出1，network包在单DNS Native配置缺MbedTLS target，其余三profile未运行。保留失败并修复，不把缺制品矩阵或跳过项签绿; covers=policy/honest-scope,policy/minimal-closure; reviewed=Codex; datetime=2026-09-05T12:45:08Z

````

### history-016 [历史原文片段16]

````text
- test/native-a-run3: pass: `temp/network-plan0010-20260905/runtime-owner-run-3/results.json` 中 capability/DNS/TCP/UDP/HTTP/Server/authorization 七个 EXE 均 exit0 且`timedOut=false`；7EXE+DLL 八个运行副本 raw SHA-256 与 manifest 匹配且 stderr 均为0B，HTTP全量背压/限额/超时/取消隔离/迟到回调/资源归零断言通过，资源归零计数全为0；`runtime-a-native-family/build-owner-after-upload-fix.log` 的八targets构建 exit0，同VS17Professional/MSVC14.36 family已无混用阻塞。压力 fixture 保留初始150ms和总1s有界慢读节奏，未放宽5s或4MiB要求，`maincontext` RAII已加入。旧2.7三份reports、四个tgz与Gateway2.5.0 tgz共8项已与`g0-source-observation` raw SHA复核全部匹配，旧candidate未改写。该记录只证明Windows Native七项局部通过，WebSocket独立fixture、Node auth、2.8.0新四包消费、required平台和正式candidate仍未完成；旧run1/run2 HTTP真RED保留为历史。`temp/network-plan0010-20260905/consumer-delivery-final-focused.log` 仍为84 tests、83 pass、0 fail、1 skip，skip为缺少2.8.0 capability tgz。; covers=policy/real-behavior,policy/honest-scope,policy/immutable-receipts; reviewed=Codex; datetime=2026-09-05T10:52:08Z
- test/consumer-delivery-final-focused: pass: 统一 focused 为84 tests、83 pass、0 fail、1 skip，退出0；覆盖consumer/chat/manual/sdk composition/build-active/materialized-scope，skip为缺少2.8.0 capability tgz；仅为入口与回执校验，不代表完整四包消费、required平台或正式candidate。日志为`temp/network-plan0010-20260905/consumer-delivery-final-focused.log`; covers=policy/honest-scope,policy/minimal-closure; reviewed=Codex; datetime=2026-09-05T09:46:03Z
### acceptanceHistory20260905Batch5 [2026-09-05 历史验收第五批]


````

### history-017 [历史原文片段17]

````text
- test/native-final-2: fail: `temp/network-plan0010-20260905/native-run-results.json`中capability/DNS/TCP/UDP/Server退出0；HTTP anchor与same-connection先通过但PRE-END报错后timeout124，授权fixture出现两个GREEN标记后timeout124，均不能记为通过；WebSocket仍运行且无结论。另有诊断build出现MSVC`__std_find_end_1`混用链接失败，属于该历史运行记录，已由后续同VS17Professional/MSVC14.36 family的run3构建解决；HTTP真RED与WebSocket无结论仍保留; covers=policy/real-behavior,policy/honest-scope; reviewed=Codex; datetime=2026-09-05T09:46:03Z
- test/consumer-entry-batch: pass: 三个消费者接线test文件47通过0失败1因缺2.8包跳过，退出0；build-active/materialize入口21通过，退出0；仅入口及防篡改校验，不代表新四包消费。日志位于temp/network-plan0010-20260905; covers=policy/honest-scope,policy/minimal-closure; reviewed=Codex; datetime=2026-09-05T08:40:16Z
- test/executable-plan-review: pass: 独立审计问题已转为执行门禁；npm run audit退出0、阻断0、告警8；diff/UTF8/LF检查通过。仅文档，网络构建测试未运行; covers=policy/https-required,policy/managed-enhancements,policy/minimal-closure,policy/honest-scope; reviewed=Codex; datetime=2026-09-05T04:40:16Z
- test/capability-revision: pass: 独立文档复核通过；npm run audit退出0、阻断0、告警6；diff及UTF8/LF检查通过；仅文档验证，不代表实现或生产验收; covers=policy/https-required,policy/managed-enhancements,policy/minimal-closure,policy/honest-scope; reviewed=Codex; datetime=2026-09-05T04:11:01Z


````

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active；原文职责拆分。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

让父计划与附属正文均低于40KB，保留原执行与取证边界。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

本轮仅受管文档转存，未复跑历史产品测试。


## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.1.0 | 2026-12-05 | 从Plan0010正式拆分对应正文，保持原记录语义与固定证据身份。
