---
id: ofsl-batch4-fullstack-primitives-and-dag-gate-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: _cross-module
version: "0.10"
datetime: "2026-12-04T06:15:00+08:00"
---

# title [OFSL 全栈高频基础原语分批扩展与模块依赖 DAG 门禁实施计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

在不引入新第三方库的前提下，复用仓内已有基础设施按 4A/4B/4C/4D 分批补齐 ISO-8601、UUID v4/v7、通用 RFC 8259 JSON、压缩、URL、目录创建、定时器、通用非阻塞 `@ofsl.async` 与异步文件读写双路由等高频基础原语，并将 C++ 模块依赖 DAG 防环门禁接入 CI 快速阶段。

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

[OFSL-Architecture](../../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

面向全栈前后端 APP 及下游消费项目（含 OFSC v6.4 异步 I/O 链路），按 4A/4B/4C/4D 四个可控批次补齐跨平台（TypeScript/WASM + C++20/Native）高频基础原语与真正的 Native 非阻塞异步执行模型，并将全仓 C++ 模块依赖 DAG 防环检查纳入 CI 快速门禁，消除跨模块重复造轮子与循环依赖风险。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Batch 1 至 Batch 3B 已完成数据库 SOCI/MariaDB 统一接入、HTTP 重定向、共享 Botan 3 加密原语与全仓 C++ DAG 检查脚本；Batch 4A（`7c661f06d`）、Batch 4B（`7225e31fc`）与 Batch 4C（`5da32999e`）均已本地提交；Batch 4D 针对下游 OFSC v6.4（`0039` 异步 I/O 合同）将产品版本同步至 `2.10.0`（不动 `2.9.0` 冻结制品），通过复用 `third_party/libuv` 1.49.2（零自研线程池）将通用 `@ofsl.async` 升级为 Native 真 `PENDING` 非阻塞执行器，交付方案 B 异步文件读写双路由（PAL 安全打开移交描述符 + `uv_fs_read`/`uv_fs_write`/`uv_fs_close`），并完成 `network_http` 逐项合同核对。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 核心维护者、C ABI/Core/Generator/CI 工程师、安全审计员与下游消费端接入方。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本计划覆盖 Batch 4A（`time` ISO-8601、`id_snowflake` UUID、`collections` 迭代 JSON、DAG 接入 `FAST_STAGES`）、Batch 4B（`ofsl_zlib` 封装 `third_party/zlib` 1.3.1 交付 `binary.Compression`；`network_http` 双轨 RFC 3986 `HTTPURL` 与 Native `libcurl` `CURLU` 差分）、Batch 4C（`ofsl_libuv` 私有静态封装 `third_party/libuv` 1.49.2 交付 Native `execution.Timer` + WASM 单调时钟同源状态机；`filesystem` Legacy URI + Managed R1 `mkdir` 双路径；`platform` 白名单 Env、只读 `AppDirectory` 与 `activeProfiles` 晋升）及 Batch 4D（`2.10.0` 版本同步、`ofsn_async_executor` 通用 `@ofsl.async` Native 真 `PENDING` 非阻塞、方案 B `filesystem` Managed R1 + Legacy URI 异步读写双路由、A1' `network_http` 0039 合同核对）。不引入新第三方库，不在 Core 编写业务编排（P11），不修改 `third_party/` 与 `dist/**/2.9.0` 等冻结发行包，本批不含 A2 固定槽打包。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 文件或模块 | 变更 |
|---|---|
| Batch 4A（`7c661f06d`）、4B（`7225e31fc`）与 4C（`5da32999e`） | 已提交的 ISO-8601、UUID、迭代 JSON、DAG 门禁、`zlib` 双轨压缩、`HTTPURL`、`libuv` Timer、`mkdir` 双路径与 `platform` 晋升 |
| `openfsn.package.json`、`package.json`、`cpp/runtime/ofsn_abi.h` | Batch 4D A0 版本同步至 `2.10.0`（不动 `dist/**/2.9.0` 冻结产物） |
| `cpp/runtime/ofsn_async_executor.{hpp,cpp}`、`cmake/ofsl-{libuv,native-plan,network-native-targets,runtime-objects}.cmake` | 复用 `third_party/libuv` 1.49.2（`uv_queue_work`，immortal 堆单例防 Loader Lock 死锁，零自研线程池，零 `uv_*` 公开符号）构建通用 Native 非阻塞异步执行器 |
| `scripts/generator/lib/{operation-native-async,operation-model,operation-nullable-json,c-abi-glue-sharding,emit-context-sdk-v2-methods}.mjs`、`generator/templates/cpp_sdk/sdk.cpp.ejs` | 通用 `@ofsl.async` Native 真 `PENDING` 并发状态机（唯一终态锁串行化 `detached`/`ContextLease`/资源销毁、C++ SDK 2ms `yield` + `1ms sleep` 退避）与 C ABI 胶水分片 |
| `ofsl/dsl/modules/filesystem/filesystem.ofsl.ts` 及派生 IR/IDL/C API、`cpp/pal/filesystem/**`、`cpp/core/filesystem/filesystem_async_core.cpp` | 方案 B 异步文件读写双路由（Managed R1 `ofsn_file_async_{read,write}` + Legacy URI `ofsn_file_contents_async_{read,write}`；PAL 唯一安全锚定打开移交原生 fd + `uv_fs_read`/`uv_fs_write`/`uv_fs_close`，严禁 `uv_fs_open`；WASM 同源走 Provider） |
| `tests/filesystem/{asyncFilesystemDualTrack.test.mjs,native/*}`、`tests/database/native/**`、`tests/network_*/native/*`、`tests/generator/permissionCatalog.test.mjs` | 通用 `PENDING` 并发/取消/销毁、HTTP 0039 核对、`filesystem` 双路由（含重解析点/2 MiB 短读/目录 `length=0`/`appfile` 拒绝）、WASM 打包 JS SDK 双轨及既有 async 夹具适配 |
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] Batch 4A（`7c661f06d`）：完成 `time` ISO-8601、`id_snowflake` UUID v4/v7/parse、`collections` 迭代 RFC 8259 JSON、C++ DAG 接入 CI `FAST_STAGES` 及二轮独立审计 PASS。
- [x] Batch 4B（`7225e31fc`）：履行红线 12 三次确认，通过 `ofsl_zlib` 静态封装 `third_party/zlib` 1.3.1 交付 `binary.Compression` 双轨压缩，交付 `network_http.HTTPURL` 及 Native `libcurl` `CURLU` 差分验证，独立审计 `7fd9203b` 二轮 PASS。
- [x] Batch 4C（`5da32999e`）：履行红线 12 三次确认，通过 `ofsl_libuv` 私有静态封装 `third_party/libuv` 1.49.2 交付 `execution.Timer`、`filesystem.mkdir` 双路径及 `platform` 白名单 Env/只读 `AppDirectory`/晋升 `activeProfiles`，独立审计 `578f2104` 二轮 PASS 并完成本地提交。
- [x] Batch 4D-1（红线 12 开发前与测试前确认）：完成 A0 `2.10.0` 版本同步、通用 `@ofsl.async` Native 真 `PENDING` 非阻塞执行器与生成链改造、方案 B `filesystem` Managed R1 + Legacy URI 异步读写双路由（PAL 安全打开 + `uv_fs_read`/`write`/`close`），经构建产物与 `dumpbin` 符号隐藏/静态调用闭包核验获准启动测试。
- [x] Batch 4D-2（双轨回归、HTTP 0039 核对与独立审计三轮 PASS）：完成通用 `PENDING` 并发/在途 `cancel`/`destroy`、A1' `network_http` 对照 OFSC 0039 逐项实测、`filesystem` Native/WASM 双轨（72/72 + 专项 2/2）、`database` Native（34/34）、`network_{http,tcp,udp}`、`execution`（182+23）、生成器单测（23/23）与全套静态门禁，并经独立审计员 `89c76e6d` 三轮复核 PASS（闭合 2 P0 + 6 P1 + 适用 P2）。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| Batch 4A | 完成 ISO-8601、UUID v4/v7、迭代 JSON 与 DAG CI 门禁 | 2026-11-27（已提交 `7c661f06d`） | 三模块双轨 Core/SDK、测试矩阵、CI 门禁与二轮独立审计 PASS |
| Batch 4B | 复用 `zlib` 1.3.1 交付双轨压缩，交付 `HTTPURL` 与 `libcurl` 差分校验 | 2026-11-27（已提交 `7225e31fc`） | 经红线 12 三次确认的 `binary` 压缩、`network_http` URL 双轨 SDK 及二轮独立审计 PASS |
| Batch 4C | 补齐 `mkdir`、`libuv` Timer 与受管目录/白名单 Env 并晋升 `platform` | 2026-11-28（已提交 `5da32999e`） | 经红线 12 三次确认的文件/定时/平台原语双轨 SDK、并发压测与二轮独立审计 PASS |
| Batch 4D | `2.10.0` 通用非阻塞 `@ofsl.async`、方案 B 异步文件双路由与 HTTP 0039 核对 | 2026-11-28（已验收待红线 12 完成后确认并提交） | `ofsn_async_executor`、双路由异步文件双轨 SDK、HTTP 0039 核对表与三轮独立审计 PASS |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

- Emscripten 默认 64 KB C 栈下深层嵌套 JSON 或大块解压易栈溢出：JSON 为 100% 堆迭代实现；`zlib` 采用零异常堆分块缓冲（16 KiB/块），严控 64 KB 栈安全。
- `execution.Timer` 与通用 `@ofsl.async` 多线程竞态、`DLL_PROCESS_DETACH` Loader Lock 死锁及 `detached` 泄漏风险：`ofsn_async_executor` 采用 immortal 堆单例消除卸载期 Loader Lock 死锁；生成状态机在锁外释放 `ContextLease` 后经唯一终态锁原子串行化 `detached`/终态发布/`in_flight` 与资源销毁，经三轮独立审计核验零竞态与零泄漏。
- `filesystem` 异步读写与 `mkdir` 符号链接/重解析点逃逸风险：Managed R1 与 Legacy `osfile://` 统一经 PAL 锚定打开（Windows `NtCreateFile`+`FILE_OPEN_REPARSE_POINT`+`exactComponent`+`nNumberOfLinks==1` / Linux `openat2 RESOLVE_BENEATH|NO_SYMLINKS|NO_MAGICLINKS|NO_XDEV` / WASM `O_NOFOLLOW`），严禁 `uv_fs_open`，I/O 在释放全局仲裁锁后执行；`appfile://` 只读拒绝。
- 本机无 Playwright 浏览器环境，WASM Managed R1 `browser-volatile-fs-v1` 真实浏览器 E2E 未在本轮执行：已如实记录未验证范围，并在 Node 环境实测 `browser-volatile-fs-v1` 非浏览器 fail-closed（`-5`）、未授权 R1 拒绝（`-9`）及打包生成 JS SDK Legacy URI 全路径，后续在具备 Playwright 的浏览器门禁环境补跑 E2E。
- `config/ofstd-stl-allowlist.json` 与测试源码 40 KB 上限：新增 Core 文件保持 0 STL findings，并将 `tests/database/native/cpp_main.cpp` 与 `tests/filesystem/native/asyncFilesystemAndNonblocking.cpp` 拆分控制全部手写文件 < 40 KB。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/plan-draft: 后续 section update 必须补充可验收约束; bind=feature/plan-draft
- policy/zero-new-third-party: Batch 4 全系列禁止新增任何外部第三方库，必须复用仓内已有模块、OFSTD 与既有 third_party 库; bind=feature/plan-draft
- policy/single-dag-no-cycle: 全仓 C++ 跨模块引用必须通过 check:module-dependency-dag 零环门禁并绑定至 CI FAST_STAGES; bind=feature/plan-draft
- policy/dual-track-parity-and-stack-safety: 所有新增能力必须由单一 .ofsl.ts 经 Compiler/Generator 派生，实现 Native/WASM 双轨一致行为，且 JSON 深嵌套 256 层不得触发 Emscripten 64KB 栈溢出; bind=feature/plan-draft
- policy/redline12-open-source-gate: 涉及开源库封装的 Batch 4B、4C 与 4D 必须严格执行开发前、测试前、完成后三次弹窗确认与真实依赖闭包核验，且 Batch 4D 严禁自研线程池与调用 uv_fs_open; bind=feature/plan-draft
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/plan-draft: partial: 创建合法 PlanV1 骨架，后续通过受管 section update 扩充; type=doc; files=docs/_cross-module/plan/0008-batch4-fullstack-primitives-and-dag-gate-plan.md; tests=doc-create-preview

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/batch4d-nonblocking-async-io-audit-r3: pass: 4D(2.10.0) libuv零导出/0 uv_fs_open、双轨2/2、fs 72/72、db 34/34、http 14/14、exec 182+23、审计89c76e6d三轮PASS(无Playwright未跑浏览器R1); covers=policy/zero-new-third-party,policy/single-dag-no-cycle,policy/dual-track-parity-and-stack-safety,policy/redline12-open-source-gate; reviewed=independent-auditor-89c76e6d; datetime=2026-11-28T04:08:00+08:00
- test/batch4c-dual-track-redline12-audit-r2: pass: 4C(5da32999e)红线12确认、libuv零导出、4C 4/4、exec 182+23、fs 72/72、platform 45/45、审计578f2104 PASS; covers=policy/zero-new-third-party,policy/single-dag-no-cycle,policy/dual-track-parity-and-stack-safety,policy/redline12-open-source-gate; reviewed=independent-auditor-578f2104; datetime=2026-11-28T00:31:00+08:00
- test/batch4b-dual-track-redline12-audit-r2: pass: 4B(7225e31fc)红线12确认、binary 98/98、http 14/14+WASM 2/2、审计7fd9203b PASS; covers=policy/zero-new-third-party,policy/single-dag-no-cycle,policy/dual-track-parity-and-stack-safety,policy/redline12-open-source-gate; reviewed=independent-auditor-7fd9203b; datetime=2026-11-27T12:58:00+08:00
- test/batch4a-final-dual-track-and-gates: pass: 4A(7c661f06d) time 34/34、uuid 56/56、json 43+36、DAG 0环全绿; covers=policy/zero-new-third-party,policy/single-dag-no-cycle,policy/dual-track-parity-and-stack-safety; reviewed=ofsl-engineer; datetime=2026-11-27T11:05:00+08:00
- test/batch4a-independent-security-audit-r2: pass: 4A审计a22a43cb二轮PASS(2P1+4P2); covers=policy/zero-new-third-party,policy/single-dag-no-cycle,policy/dual-track-parity-and-stack-safety; reviewed=independent-auditor-a22a43cb; datetime=2026-11-27T11:02:00+08:00
- test/batch4bc-open-source-redline12: pending: Batch 4B（zlib/libcurl）与 Batch 4C（libuv）尚未启动，启动前须执行红线 12 三次确认弹窗与真实链接闭包验收; covers=policy/redline12-open-source-gate; reviewed=ofsl-engineer; datetime=2026-11-27T11:01:00+08:00
- test/plan-draft: pending: 骨架已创建，等待后续 section update 与验证; covers=policy/plan-draft; reviewed=codex; datetime=2026-11-27T03:00:14.081Z

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

2.10.0 三平台固定槽（windows-x64/web/linux-x64）已固化；现推进 2.10.1（support:runtime 2.8.2 + Linux network $ORIGIN RUNPATH 修复）同源双端（web / linux-x64）固定交付与独立实测

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

合入 Linux x64 network 共享库 $ORIGIN RUNPATH 修复与 2.10.1（support:runtime 2.8.2）版本同步，从同一干净提交构建并封印 dist/web/2.10.1 与 dist/linux-x64/2.10.1，完成独立 Chromium 151 与独立 Linux 零 LD_LIBRARY_PATH 消费实测。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Batch 4A–4D 及 Web 文件授权公开 API（`cdb27088b`）均已提交；已在 Ubuntu-24.04 封印全量 25 包 `dist/linux-x64/2.10.0`（receipt SHA-256 `693c7835...0083`）并完成独立客户端 Timer/Filesystem/HTTP 三项实测，实测发现 `cmake/ofsl-native-plan.cmake` 中 Linux network 共享库 `INSTALL_RPATH` 漏 `$ORIGIN` 导致共址 `bin/libofsl_network_native_runtime.so` 需 `LD_LIBRARY_PATH`；本批合入 `$ORIGIN` 修复并将产品版本同步至 `2.10.1`（`support:runtime` 升至 `2.8.2`，`cpp/runtime/ofsn_abi.h` 同步由 Generator 重生成），不覆写冻结 `2.10.0` 槽位。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.10 | 2026-12-04 | 修复 `cmake/ofsl-native-plan.cmake` Linux x64 network 共享库 `INSTALL_RPATH` 补齐 `$ORIGIN` 以闭合共址 `libofsl_network_native_runtime.so`，并将产品版本推进至 `2.10.1`（`support:runtime 2.8.2`，Generator 同步 `cpp/runtime/ofsn_abi.h`），为 `dist/web/2.10.1` 与 `dist/linux-x64/2.10.1` 同源固定交付做准备。
- 0.9 | 2026-12-03 | 在 `@openfsn/ofsl-runtime` 新增公开 `createBrowserFilesystemAuthority` / `OfslBrowserFilesystemAuthority`（封装 `browser-volatile-fs-v1` 全链路受管 C ABI），并补齐独立 Chromium 151 客户端 `File.writeAsync`/`File.readAsync` 读写与拒绝实测（9/9 PASS）及独立审计终审通过。
- 0.8 | 2026-11-28 | 补齐 Web 侧 `composition:network`（`@openfsn/ofsl-network`）组件打包与多单元导出/权限目录投影（`component-package-build.mjs`、`component-package-web.mjs`），并加固 `assertWebComponentManifestName` 非空字符串参数校验，闭合全量 Web 固定槽依赖链。
- 0.7 | 2026-11-28 | 修复 `scripts/sdk/component-package-web.mjs` 自定义公开包名（`id_snowflake`、`network_http`、`network_websocket`、`network_server`）投影校验并补聚焦单测，同步刷新当前阶段进度摘要。
- 0.6 | 2026-11-28 | 登记 Batch 4D 已提交（`f4946687d`）及阶段 A2 打包闭包修复：补齐 6 个 Network 单组件包的 `ofsl_network_native_runtime` 资产与 `GLOBAL` CMake SHA-256 共存校验，修复 `package-api-script-exports.mjs` 分片类 `extends` 继承链成员解析以打通 Web 全量 25 单元交付。
- 0.5 | 2026-11-28 | 修正 Batch 4C 已提交状态（`5da32999e`），登记 Batch 4D（`2.10.0` 通用非阻塞 `@ofsl.async`、方案 B 异步文件双路由、HTTP 0039 核对）与独立审计 `89c76e6d` 三轮 PASS。
- 0.4 | 2026-11-28 | 记录 Batch 4C 红线 12 三次确认、libuv 私有静态封装 Timer、filesystem.mkdir 双路径、platform 晋升与独立审计 578f2104 二轮 PASS。
- 0.3 | 2026-11-27 | 记录 Batch 4B 方案 A 批准决议、红线 12 三次确认、双轨与 libcurl CURLU 差分实测及独立审计员 7fd9203b 二轮 PASS。
- 0.2 | 2026-11-27 | 补全 Batch 4A 已验收交付项、双轨实测与独立审计二轮 PASS 记录，登记 Batch 4B/4C 待实施边界。
- 0.1 | 2026-11-27 | 创建最小 PlanV1 骨架。
