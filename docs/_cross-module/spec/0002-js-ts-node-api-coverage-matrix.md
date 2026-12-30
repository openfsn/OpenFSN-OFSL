---
id: ofsl-cross-module-spec-0002-js-ts-node-api-coverage-matrix
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: draft
module: _cross-module
version: "0.1.0"
datetime: "2026-12-08T09:10:00+08:00"
---

# title [JS/TS/Node.js 与跨平台 APP 常用标准库能力覆盖矩阵及 Web 端编译期支持度规范]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

规范 `JS`/`TS`/`Node.js` 与跨平台 APP 常用标准库能力在 `OFSL`、`OFSC` 及生态扩展包中的五类唯一归属枚举、机器清单 `ofsl/registry/js-ts-node-api-matrix.json` 校验规则与 Web 编译期支持度基线。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 指向 `Plan0009` 演进总方案 |
| `overview` | 规格目的、背景、目标读者、5 类归属枚举及边界 |
| `scope` | JS/TS 内置库与 Node.js 内置模块覆盖矩阵 |
| `requirements` | 跨平台 APP 能力、OFSC 生态分界及机器清单校验要求 |
| `structuredRules` | 本规格强制执行的策略约束 `policy/*` |
| `featureList` | 规范、机器清单与静态一致性门禁交付清单 `feature/*` |
| `acceptanceRecords` | 规格起草与矩阵一致性验收记录 |
| `currentStatus` | 当前阶段、目标与进度摘要 |
| `versionHistory` | 版本修订记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan0009 语言级标准库演进总方案](../plan/0009-ofsl-language-stdlib-evolution-master-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

为 `OFSC` 与 `OFSL` `v2.11.0`–`v2.15.0` 提供唯一 API 归属事实源。统一 5 类枚举：`ofstd`、`ofsl_module`、`ofsc_thin_wrapper`、`ecosystem_pkg`、`unsupported`；一对一原子归属。**消除第二事实源**：`ofsl/registry/js-ts-node-api-matrix.json` 仅存不可推导字段（标准 API 名、5 类 `ownership`、目标符号引用或备注）；`webSupport`/`targetModule`/`targetVersion` 不在 JSON 手工抄写，由 `check-api-matrix.mjs` 从 IDL（`@ofsl.target_support`）、`package-api` catalog 与 `ofsl/registry/modules.json` 自动 join 校验输出视图。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

优先级为“跨平台 > 易用性与默认线程安全 > 性能 > 生态包”。审计明确：去 `system`（统一 `platform`）、淘汰 `yyjson`/`EventBus`、`node:path` 归 `uri`（随 `v2.12.0` `uri` 晋升 `activeProfiles` 交付 `PosixPath`/`Win32Path`）、流式 `node:zlib` 归 `compression`、`Promise`/`EventEmitter`/`node:assert` 归 `ofsc_thin_wrapper`、安全随机归 `crypto`、`RFC-0044`/`0045` 标 `proposed`；O2 按 `dispose()` 返回类型分派 `[Symbol.asyncDispose]`/`[Symbol.dispose]`。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

`OFSC` 开发者、`OFSL` 契约/Core 实施者、门禁维护者及独立审计者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 5 类枚举、`js-ts-node-api-matrix.json`（只存不可推导字段+自动 join）与四大矩阵；C ABI 仍以 `.ofsl.ts` 为真源（`SpecV1` frontmatter 由 `aiaudit` 锁为 `0.1.0`，正文标明 `0.5.1`）。新模块与第三方库须经 RFC `accepted` 与红线 12 三次确认。
## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

### jsBuiltinMatrix [1. JS/TS 内置库原子矩阵]
|API|归属|模块/版|开源库/底层|Web|职责/备注|
|---|---|---|---|---|---|
|String/Unicode(NFC/折叠)|ofstd|memory 2.12|ofsl_libunicode|supported|UTF 视图映射|
|RegExp(ES2025)|ofsl_module|regexp 2.11+|libregexp|supported|游标/替换(晋升轨)|
|Number/BigInt|ofstd|numeric 2.12|ofsl_botan|supported|二补码/进制/`asIntN`/4096-bit|
|Math(初等函数)|ofstd|math 2.14|CORE-MATH/openlibm|supported|MSVC实测+`ofsl_apply_math_strict_fp`|
|Array/Map/Set/Concurrent*|ofstd|collections 2.14|shared_mutex|supported|并发句柄包装|
|JSON/JSON Pointer/Patch|ofstd|collections 2.14|CanonicalJsonValue|supported|取消yyjson;值层直实现|
|Date/Calendar/IANA|ofstd|time 2.14|date/CCTZ|supported|时区/Date 桥接|
|Uint8Array/DataView/Buffer|ofstd|binary 2.12|OFSTD|supported|视图/`crc32`/`adler32`|
|多字符集(GBK/UTF16等)|ofstd|memory 2.14|lexbor/encoding|supported|`memory.TextCodec`|
|Error/Status|ofstd|foundation 2.12|OFSTD|supported|Error 双向转换|
|URL/URLSearchParams|ofsl_module|uri 2.12|既有 Core|supported|v2.12晋升activeProfiles|
|Promise|ofsc_thin_wrapper|execution 2.12|execution.Future|supported|建于 `Future` 薄包装|
|Timer|ofstd|exec/time 2.12|execution_timer+libuv|supported|定时器原语|
|EventEmitter|ofsc_thin_wrapper|execution 2.12|execution.Channel|supported|复用Channel;取消EventBus|
|Atomics/Mutex/TaskQueue|ofstd|atomic/sync/exec 2.12|C++20/libuv|degraded|单线程 WASM 标注|
|console.*|ofstd|debug 2.12|标准输出Provider|supported|`Console`/计时;解耦总线|
|确定性随机(uniformInt/uuidFromEngine)|ofstd|deterministic_random 2.12|既有引擎|supported|仅确定性;不含安全随机|
|异步 WASM 资源释放(`await using`)|ofsl_module|异步资源类|O2 `[Symbol.asyncDispose]`|supported|仅 `dispose(): Promise<void>`|
|纯同步资源释放(`using`)|ofstd/ofsl_module|纯同步资源类|O2 `[Symbol.dispose]`|supported|仅 `dispose(): void`|

### ofscAndEcosystemMatrix [2. OFSC 与生态包分界]
|能力类别|归属枚举|职责边界|
|---|---|---|
|控制流/类/泛型/`async`/`Promise`/`EventEmitter`/`node:assert`|ofsc_thin_wrapper|`OFSC` 语法降级与薄包装，禁入 `OFSL`|
|ORM/Web框架/`network_server`路由中间件/`OFSUI`控件|ecosystem_pkg|上层生态扩展包实现，禁入 Core(P11)|
## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### nodeBuiltinMatrix [3. Node.js 模块原子矩阵]
|模块|归属|模块/版|库|Web|备注|
|---|---|---|---|---|---|
|node:path|ofsl_module|uri 2.12|Core|supported|PosixPath/Win32Path;v2.12晋升|
|node:fs(URI)|ofsl_module|filesystem 2.13|libuv|degraded|watch;禁symlink|
|node:crypto|ofsl_module|crypto 2.10/13|Botan3|supported|A 6项;X.509 B|
|安全随机|ofsl_module|crypto 2.13|Botan3|supported|randomInt/Float/uuidV4|
|node:zlib(流)|ofsl_module|compression 2.12|ofsl_zlib|supported|L2;plan/0001|
|node:http(cli)|ofsl_module|network_http 2.13|libcurl|gateway|Gateway/fetch|
|node:http(srv)|ofsl_module|network_server 2.13|CivetWeb|gateway|队列;生态路由;UDS|
|net/tls/udp/dns|ofsl_module|network_tcp/udp/dns|libuv|unsupported|Web报错|
|node:events|ofsc_thin_wrapper|execution 2.12|Channel|supported|Channel;去Bus|
|node:timers|ofstd|exec/time 2.12|libuv|supported|定时器|
|node:os/process|ofsl_module|platform 2.15|PAL|unsupported|白名单;禁Env.list|
|child_process|ofsl_module|process_exec 2.15|libuv|proposed|待RFC-0045|
|node:url|ofsl_module|uri 2.12|Core|supported|v2.12晋升|
|util/stream|ofstd|found/binary 2.12|Core|supported|format/stream|
|worker_threads|ofstd|execution 2.12|libuv|degraded|禁裸线程|
|node:assert|ofsc_thin_wrapper|collections 2.12|Value|supported|if/throw;深比|

### appBuiltinMatrix [4. APP 原子矩阵]
|能力|归属|模块/版|库|Web|备注|
|---|---|---|---|---|---|
|Database.open|ofsl_module|database 2.11|sqlite/my|degraded|仅OPFS|
|Language|ofsl_module|language 2.11|Core|supported|多语言|
|Logger(诊断)|ofsl_module|logger 2.12|Core|supported|总线+log-kit|
|bindSinkProfile|ofsl_module|logger 2.12|libuv|unsupported|宿主槽;报错|
|Config|ofsl_module|config 2.11+|Core|supported|独立晋升|
|platform(硬件)|ofsl_module|platform 2.11|PAL|degraded|权限过滤|
|platform(剪贴/通知)|ofsl_module|platform 2.15|OS/Web|degraded|手势|
|platform(Env/凭据)|ofsl_module|platform 2.15|OS API|unsupported|白名单|
|Archive(zip/bz2/xz)|ofsl_module|archive 2.15|zlib/bz2/lzma|proposed|待RFC-0044|

- [ ] 建 `js-ts-node-api-matrix.json` 与 `check-api-matrix.mjs`。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/matrix-single-ownership: 每个标准 API 在 `js-ts-node-api-matrix.json` 只能对应唯一 `ownership`、目标符号引用或归属备注原子行，严禁多端/多模块合并，且禁止在 JSON 手工冗余抄写可从 IDL/`package-api`/`modules.json` 推导的 `webSupport`/`targetModule`/`targetVersion`; bind=feature/api-coverage-matrix-spec,feature/api-matrix-registry-json
- policy/web-support-consistent-with-dsl: `check-api-matrix.mjs` 在门禁期将不可推导行与 IDL（`@ofsl.target_support`）、`package-api` catalog 及 `modules.json` 自动 join 校验（含 `platform` 白名单、`uri` 随 `v2.12.0` 晋升 `activeProfiles` 交付 `PosixPath`/`Win32Path`、`compression` 见 `docs/compression/plan/0001-compression-v2-12-zlib-module-plan.md`、`crypto` 安全随机、O2 `[Symbol.asyncDispose]`/`[Symbol.dispose]` 及 `RFC-0044`/`0045` `proposed`），不一致则 fail-fast; bind=feature/api-matrix-registry-json,feature/api-matrix-ci-check
- policy/no-business-in-ofsl-core: 凡归属 `ofsc_thin_wrapper`（`Promise`/`EventEmitter`/`node:assert`）或 `ecosystem_pkg`（`network_server` 路由中间件与业务框架）的能力严禁写入 `OFSL` C++ Core（守 P11）; bind=feature/api-coverage-matrix-spec
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/api-coverage-matrix-spec: partial: 完成四大原子矩阵修订（消除第二事实源、Promise/EventEmitter/assert 归 ofsc_thin_wrapper、uri/compression/crypto 归位、RFC-0044/0045 标 proposed）; type=doc; files=docs/_cross-module/spec/0002-js-ts-node-api-coverage-matrix.md; tests=docs/_cross-module/spec/0002-js-ts-node-api-coverage-matrix.md
- feature/api-matrix-registry-json: pending: 落地仅含不可推导字段（API名/ownership/符号引用备注）的 ofsl/registry/js-ts-node-api-matrix.json 与 Schema; type=config; files=docs/_cross-module/spec/0002-js-ts-node-api-coverage-matrix.md; tests=docs/_cross-module/spec/0002-js-ts-node-api-coverage-matrix.md
- feature/api-matrix-ci-check: pending: 实现 check-api-matrix.mjs 自动 join IDL/@ofsl.target_support、package-api catalog 与 modules.json 校验; type=code; files=docs/_cross-module/spec/0002-js-ts-node-api-coverage-matrix.md; tests=docs/_cross-module/spec/0002-js-ts-node-api-coverage-matrix.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/spec0002-reaudit-r4: pending: 完成 0.5.0 修订：消除 JSON 第二事实源改为门禁自动 join 校验、全面校正 Promise/EventEmitter/assert/uri/compression/crypto/CanonicalJsonValue/platform/network_server 归属及 RFC-0044/0045 proposed 状态，待再审计复核; covers=policy/matrix-single-ownership,policy/web-support-consistent-with-dsl,policy/no-business-in-ofsl-core; reviewed=OFSL-engineer; datetime=2026-12-09T08:00:00+08:00
- test/spec0002-deep-audit-r3: pending: 已按多版本执行深度审计完成 P0-4/P1-7/P2-2 优化，待定向复核; covers=policy/matrix-single-ownership,policy/web-support-consistent-with-dsl,policy/no-business-in-ofsl-core; reviewed=OFSL-engineer; datetime=2026-12-08T11:30:00+08:00
- test/spec0002-audit-r1-fix: pending: 已针对首轮独立审计 P0/P1/P2 完成修订，待原独立审计员定向复核; covers=policy/matrix-single-ownership,policy/web-support-consistent-with-dsl,policy/no-business-in-ofsl-core; reviewed=OFSL-engineer; datetime=2026-12-08T09:45:00+08:00
- test/spec0002-matrix-draft: pending: 已起草 JS/TS/Node.js/APP 四大覆盖矩阵与机器清单 Schema 规范，待 RFC-0040/0041 批准及机器清单落地后验收; covers=policy/matrix-single-ownership,policy/web-support-consistent-with-dsl,policy/no-business-in-ofsl-core; reviewed=OFSL-engineer; datetime=2026-12-08T09:10:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

规范草案（`0.5.1` 修订版；`SpecV1` frontmatter 由 `aiaudit` 锁定为 `0.1.0`），已消除 JSON 第二事实源并对齐全量归属、O2 资源释放与 `v2.12.0` 晋升交付口径。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

通过再审计复核并在 `RFC-0040`/`0046`/`0047` 获批后生成仅存不可推导字段的机器清单及 `check-api-matrix.mjs`。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已同步 O2 资源释放（异步 WASM 资源实现 `[Symbol.asyncDispose]` 支持 `await using`，纯同步资源实现 `[Symbol.dispose]` 支持 `using`）、`uri` `PosixPath`/`Win32Path` 随 `v2.12.0` `uri` 晋升 `activeProfiles` 正式交付，以及 `compression` 实施计划 [compression 0001](../../compression/plan/0001-compression-v2-12-zlib-module-plan.md)。
## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.5.1 | 2026-12-09 | 同步 O2 资源释放分派（异步 WASM 资源实现 `[Symbol.asyncDispose]` 支持 `await using`，纯同步资源实现 `[Symbol.dispose]` 支持 `using`）、`uri` `PosixPath`/`Win32Path` 随 `v2.12.0` `uri` 晋升 `activeProfiles` 正式交付，以及 `compression` 实施路径 `docs/compression/plan/0001-compression-v2-12-zlib-module-plan.md`。
- 0.5.0 | 2026-12-09 | 消除 `js-ts-node-api-matrix.json` 第二事实源（仅存不可推导字段，由 `check-api-matrix.mjs` 自动 join IDL/catalog/`modules.json`）；修订 `Promise`/`EventEmitter`/`node:assert` 归 `ofsc_thin_wrapper`、`node:path` 归 `uri`、流式 `node:zlib` 归 `compression`（`RFC-0047`）、安全随机归 `crypto`、取消 `yyjson` 与 `EventBus`、`platform` 白名单、`network_server` 路由归 `ecosystem_pkg`、`Archive`/`child_process` 标 `proposed`。
- 0.4.0 | 2026-12-08 | 对齐 `RFC-0046`：新增 `console.*`/`node:assert` 归 `ofstd(debug 2.12)`（`supported`），按原子归属拆分 `Language`、`Logger(会话/诊断)`（`supported`）与 `Logger.bindSinkProfile`（`unsupported`）。
- 0.3.0 | 2026-12-08 | 闭环多版本执行深度审计 P0-4/P1-7/P2-2：`crypto` 删 PKCS#12 并明晰 Track A/B、多字符集拍板 `memory.TextCodec`、`uri`/`config`/`regexp` 标 `2.11+` 独立晋升轨并规范 `staged` 单元 `promotionTrack` 字段。
- 0.2.1 | 2026-12-08 | 闭环 Round 2 P2-R4：将 `0.2.0` 表述澄清为“已拆分全部语义/版本冲突行，机读 `js-ts-node-api-matrix.json` 严格按 `policy/matrix-single-ownership` 一对一展开”。
- 0.2.0 | 2026-12-08 | 闭环首轮独立审计 P0-2/P1-1/P1-6/P2-2：原子化拆分合并行，删除 `system` 改用 `platform`，修正编码归 `ofstd(memory)`、剪贴板/通知 `degraded`、多后端分支与 `archive` 优先复用已有 `third_party/{zlib,bzip2,xz}`。
- 0.1.0 | 2026-12-08 | 初版：建立 JS/TS/Node.js/APP 标准库能力覆盖矩阵及机器清单规范。
