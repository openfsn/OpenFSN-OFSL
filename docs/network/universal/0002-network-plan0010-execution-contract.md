---
id: ofsl-network-plan0010-execution-contract
protocol: aiep@1.0
template: UniversalV1
type: doc.universal
status: active
module: network
version: "0.1.1"
datetime: "2027-01-02T09:35:00+08:00"
---

# title [Network Plan0010 前置责任写集、红绿验证以及正式构建消费命令的唯一附属合同]
> 要求：用一句话概括文档核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

承接Plan0010的executionPackage与usageAndRelease正文；父计划通过链接引用，不复制第二份执行规则。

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

承接Plan0010的executionPackage与usageAndRelease正文；父计划通过链接引用，不复制第二份执行规则。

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

原executionPackage与usageAndRelease的唯一正文见appendix；父计划只通过链接引用。本轮仅拆分文档，保留原权限、前置、命令和验收范围，不代表重新执行或放宽门禁。

## appendix [附录]
> 要求：放置长 JSON、数据表、规范原文、代码块等不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

以下两部分是从父计划迁入的唯一执行正文，原责任边界、命令和历史语境继续有效；当前已完成状态见父计划最新记录，不能把历史前置描述重新当作未完成事实。

### executionPackage [开发测试验收执行包]
> 要求：把方案拆成可交接的开发包；每包必须有责任、写集、前置、红绿测试、通过标准和失败阻塞，不能用文档状态替代运行证据。

#### gate0 [G0实施前冻结]

| 项目 | G0动作 | 未满足时 |
|---|---|---|
| 版本 | 已核对registry、候选、receipt、artifact manifest和clean起点HEAD并分配`2.8.0`；候选仍需绑定完成验证后的clean source HEAD | 分配不等于完成，缺运行证据不得签候选 |
| required平台 | 维护者于2026-09-07批准本轮冻结为Windows x64 Native、Linux x64 Native/WASM、Linux ARM64真实交叉编译/链接、Chromium/Firefox/WebKit Standard Web、Firefox自定义CA HTTPS/WSS及required Gateway；macOS x64/ARM64移为外部平台后续，不进入本轮候选门禁，也不得产生macOS运行声明 | required运行项缺环境记`blocked`；Linux ARM64只允许真实AArch64产物证明编译/链接，不得冒充运行 |
| 可选增强 | 已据 Network 依赖锁、`CURL_ZLIB=OFF`、`NO_ZLIB` 与动态响应边界决定三项均暂缓；CivetWeb Server HTTP/2 保留 `NOT_SUPPORTED`，不接入也不安排实验 | 本批取舍完成；不阻塞独立 A 批 |
| HTTPS前置 | RFC-0022 已由维护者明确批准，可按冻结的 resolver/trust 公共面实施。材料生命周期、授权/不存在/过期/不匹配的稳定错误、释放与机密擦除保持硬约束；提供原生/浏览器可信 CA fixture，禁止关闭验证、修改系统信任库或明文回退 | HTTPS 分支进入实现；未获真实运行证据前不得标完成 |
| 治理 | A 批同步 `spec/0003:209`、`spec/0005:467`、`spec/0007:403/474` 的权限归属：公共授权入口/每跳授权负责决策，Core 只负责输入、限额、状态和生命周期；入口不足先 RFC，禁止直接打开 libcurl 自动 follow | 相关实现 `blocked`，不得盲删 Core 中已有校验 |

#### workPackages [三包交接]

G0 实施回读（2026-09-05）：起始 HEAD 为 `00078e2883ab0b8a8dce7c28b323e1ad65caa5f9`，起点工作区干净、`git diff --check` 退出 0；本地 Git `core.autocrlf=false`、`core.eol=lf`，任务路径属性为 `text=auto/eol=lf`。当前仍为该 HEAD，但工作区已因本批实现与证据变为 dirty，不能作为正式 source receipt。`2.7.0` 回执、四个旧 tgz 与 Gateway 2.5.0 tgz 已按 `g0-source-observation.json` 重算并全部匹配，仍不作为本次源码/运行证据。required 集合保持本节完整列表；Native run3 已使 capability/DNS/TCP/UDP/HTTP/Server/authorization 七个 EXE 在 Windows 同一 VS17Professional/MSVC14.36 family 下均 exit 0 且未超时，WebSocket 独立真实 fixture 与 Node auth 仍在进行，尚无本次正式平台验收结果。

独占写集：runtime owner 持有 `cpp/pal/network/**`、两份 module CMake、Network Native harness 和模块/build focused；delivery owner 持有 `scripts/examples/network-v2/**` 与 `tests/examples/**`；授权 owner 持有 HTTP/Server Core 与单独授权测试；主代理统一 Decision/spec、canonical vectors、版本登记、集成与最终验收。构建共用既有 Network 全局锁，四 profile 物化串行运行。

HTTPS 前置回读：既有 RFC-0007/0021 只批准 Provider/verb；维护者已于 2026-09-07 明确批准 RFC-0022 的受管 TLS secret resolver/trust 公共面及 HTTPS Server/WSS 实施，B 批进入实现。三个可选增强已完成本批取舍：客户端 HTTP/2 因 Network lock 无 nghttp2、离线交付需新增供应链而暂缓；客户端 gzip/deflate 因 Network lock 无 zlib、现有构建显式 `CURL_ZLIB=OFF`，接入还需供应链和四包验证而暂缓；服务端 gzip 因 `NO_ZLIB` 且现有 CivetWeb 文件压缩不能覆盖动态 response 而暂缓。不得借用宿主偶然安装的库；保持未支持编码的明确拒绝，并验证未解压原始字节的限额。Server HTTP/2 不接入、不试验。

| 包 | 责任与独占写集 | 前置 | 红测 → 绿测 | 通过 / 阻塞 |
|---|---|---|---|---|
| A runtime/deviation | Runtime/PAL owner：`cpp/pal/network/`、必要 CMake/Core；迁移独立 loop 和 exchange multi/cache，保持 CivetWeb worker 边界 | G0 版本/平台/治理冻结 | 在下述 http/server/integration/provider 和 build focused 落 RED；canonical vectors 新增 `NET-RUNTIME-SAME-CONNECTION`、`PRE-END-CHUNK`、`LATE-CALLBACK`、`RESOURCE-ZERO`、`BUDGET-TIMEOUT`、`CANCEL-ISOLATION` | 满足 behaviorOracle；缺 case 为 fail |
| B contract/HTTPS | Contract/Core/PAL owner：`cpp/core/network_http`、`cpp/core/network_server`、`cpp/pal/network`、必要 `docs/network/spec`/decision；重定向每跳走唯一授权服务，不由 Provider 自行放行 | A 绿；HTTPS 另需 resolver+可信 CA fixture | 既有 `http/server` focused 先红后绿；规划 `tests/modules/network/https.test.mjs`、`tests/examples/network-v2-https-consumer-contract.test.mjs`；覆盖 TLS 握手、keep-alive、流式、证书/私钥负例、取消和 WSS | 真实 TLS listener、验证开启、无明文回退；缺 resolver/可信 CA 仅 B blocked |
| C delivery/consumer | Delivery owner：`scripts/generator/`（入口为 `generate-from-idl.mjs`）与 `scripts/sdk/`、`scripts/examples/network-v2/`；不得手改 `dist/`/IR/IDL | A/B 适用项绿，版本已分配 | `tests/examples/network-v2-consumer-contract.test.mjs` 及新版本参数测试；补 runner 持久 receipt 到 `reports/network/<version>/<candidate-id>/` 并做 schema/readback/immutability | `Gateway` 的 `gateway-2.5.0` 是独立受管依赖，需冻结 version/hash/source、兼容与部署授权；不得静默排除 required lane。当前 consumer 固定 `2.7.0`，修复前 `blocked` |

#### behaviorOracle [可量化行为 oracle]

每个 case 的 receipt 至少记录 `caseId/host/profile/source/artifact/artifactSha256/command/exitCode/status`。同一连接至少两次请求，session 稳定但每个 `requestId` 必须不同且响应一一关联；流式用同进程 fixture 事件因果证明 `writeStart → chunkObserved → writeEnd`；取消或 dispose 后迟到 callback 不得再次完成 operation；shutdown 后 lease/handle/watcher 计数为 0；timeout/bytes/chunk/queue 预算超限必须给稳定错误且不越界；取消 A 不得改变 B。缺 case 或断言缺失为 `fail`，缺环境为 `blocked`，两者都不能记 `pass`。

A/B 编码前在上述 Decision/spec 和 canonical vectors 冻结输入、预期稳定错误、重复次数、每例 deadline 与队列字节上限。流式规定 write 的字节复制/接收语义、pause/resume 与空读/EOF；连接池 key 隔离 origin、凭据、proxy、trust。授权对账区分 resource 绑定 context、后续业务调用和 operation 清理，拒绝时 I/O 计数为零。先用旧实现实跑 RED，再完整实现后跑 focused；源码正则/mock 只证明接线，真实 Native/WASM 消费才证明行为。

### usageAndRelease [使用条件与验证命令]
> 要求：明确已有命令、待新增门禁、包消费要求和发布权限边界。

#### existingChecks [复用已有命令]

以下入口均已核对；尖括号参数不是可直接运行值，必须由 G0 的已分配版本卡替换，未替换不得宣称可执行：

```text
node --test tests/modules/network/http.test.mjs tests/modules/network/server.test.mjs tests/modules/network/integration.test.mjs tests/modules/network/provider.test.mjs
node scripts/build/build-active-profiles.mjs --profile network --release-version <allocated-version>
node scripts/build/build-active-profiles.mjs --profile network_http --release-version <allocated-version>
node scripts/build/build-active-profiles.mjs --profile network_websocket --release-version <allocated-version>
node scripts/build/build-active-profiles.mjs --profile network_server --release-version <allocated-version>
node scripts/examples/network-v2/run-family-consumers.mjs --release-version <allocated-version> --ci-json
node scripts/examples/network-v2/run-chat-consumers.mjs --release-version <allocated-version> --ci-json
npm run check:compiler
npm run check:generator
npm run validate:schema
npm run ci:fast
npm run ci
node --test tests/build/network-native-build-wiring.test.mjs tests/build/moduleThirdPartyBuildPlan.test.mjs tests/build/moduleFamilySourcePlan.test.mjs tests/build/build-active-profiles.test.mjs
node --test tests/examples/network-v2-consumer-contract.test.mjs
npm run check:release -- <allocated-version>
npm run audit
```

四个 profile 当前为 staged；每条 build-active 命令已包含 pack/materialize，核对 tgz、物化入口和子步骤输出，不重复打包。`check:release` 属上位门禁，不能据其通过宣称 Network 正式发布。Native/runtime 整批改动需 full `npm run ci`；仅文档运行 audit。候选 consumer 命令须先通过版本参数化测试；`--ts-only` 仅作局部诊断。

消费者入口已改为显式必填 `--release-version`，同步 family/chat/manual runner、`tests/browser/checkNetworkV2Chat.mjs`，并将版本传入浏览器包安装和编译。最新统一 focused 为 84 tests、83 pass、0 fail、1 skip，退出 0；日志为 `temp/network-plan0010-20260905/consumer-delivery-final-focused.log`，覆盖 consumer/chat/manual/sdk composition/build-active/materialized-scope。跳过项为缺少新的 2.8.0 capability tgz；该批仍是入口、接线和回执校验，不代表完整四包消费、required 平台或正式 candidate。

Gateway 独立依赖在既有 Server `example.json.gatewayDependency` 冻结 version/hash/source；2.5.0 tgz 的五个文件已与 `0c8811a06fc29e128dee5756dbf3793cec1c7716` 逐字节核对。增强 smoke 使用旧 2.7.0 SDK 做测试入口基线回归，实际通过管理鉴权、错误 token、SDK 权限拒绝、listener quota、HTTP 往返和停止后零资源；记录为 `temp/network-plan0010-20260905/gateway-baseline-consumer-batch-2.json`，退出 0。这不是 2.8.0 消费证据，必须使用本次新四包重跑。

C 批在既有 family runner 接入 `--receipt-dir` 与 `--verify-receipt`：独占写入、raw/语义摘要、历史 2.7.0/越界/覆盖拒绝及只读读回已实现。校验从七 lane 的既有 descriptor 重建 required cases，对账实际 case、文件角色、HEAD、TS/WASM/CMake/EXE/runtime、Gateway 依赖与六项 observations；删证据后重算摘要仍须失败。当前仅为 `consumer-execution-only`、`candidate:false`，diagnostic/partial 只能进 temp；reports 写入及读回均检查 clean source。本版全家族 run-2 已真实退出0且只读回执校验通过；required 平台尚未闭合，不能据此签候选。写入命令为 `node scripts/examples/network-v2/run-family-consumers.mjs --release-version <allocated-version> --receipt-dir <new-directory>`，用同一入口 `--verify-receipt <family.json>` 读回。临时日志/证书进 `temp/`，秘密不进报告。

#### plannedGates [补测而不扩建框架]

新增 HTTPS 测试落地后必须运行 `node --test tests/modules/network/https.test.mjs tests/examples/network-v2-https-consumer-contract.test.mjs`；缺文件/漏 case 为 fail，可信 CA 或平台缺失为 blocked。C 批复用 `run-server-gateway-consumers.mjs` 的真实 Gateway 启动/WASM 通路，拒绝/配额/清理向量、endpoint/protocol/policyRevision、包摘要与 observations 已接入；旧包基线通过仍不能关闭本版 required Gateway，须随新四包重跑及读回。

本轮已授权实施、真实测试、受管构建和验证批次的本地提交。系统依赖安装/升级、系统环境修改、push、tag、publish、release 未获授权；正式发布另走完整上位门禁。


### scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

#### packageAndUnitMap [既有交付范围]

| 公开包 | 契约单元 |
|---|---|
| `@openfsn/ofsl-network` | `network_capability`、`network_dns`、`network_tcp`、`network_udp` |
| `@openfsn/ofsl-network-http` | `network_http` |
| `@openfsn/ofsl-network-websocket` | `network_websocket` |
| `@openfsn/ofsl-network-server` | `network_server` |

继续复用 `ofsl/registry/modules.json`。仅在现有 registry/spec 上核对能力与限制，不新建手工矩阵或平行 runner。

#### plannedWriteSets [最小写集]

| 所有者路径 | 必要改动 |
|---|---|
| `cpp/pal/network/` | 共享 loop/lease、异步 I/O、关闭清理、keep-alive、真实流式与连接复用 |
| `cpp/core/network_http/`、`cpp/core/network_server/` | 修正权限职责、已有状态与流式/会话语义 |
| `cmake/ofsl-module.cmake`、`cmake/ofsl-native-module.cmake` | 公共 runtime 唯一链接和四包共存；不改独立编译链 |
| `third_party/` 与现有依赖清单/构建入口 | 优先复用既有 zlib；nghttp2 先核对受管来源、版本、许可证和离线构建，再接入唯一 CMake target，不使用系统偶然依赖 |
| `ofsl/dsl/modules/network_*/`、`docs/network/spec/` | 只做经核对必要的契约/权限与压缩选项对齐，禁止同义新 API |
| `docs/network/decision/`、`docs/architecture/` | HTTPS 所需受管 secret-ref resolver 的最小 RFC/决策及规范对齐；先核对复用入口，不扩建通用密钥管理系统 |
| `scripts/generator/`、`scripts/sdk/` | 只有生成 glue 或交付缺陷需要时才修上游 |
| `tests/modules/network/`、`tests/build/`、`scripts/examples/network-v2/` | 在既有测试/消费者入口补失败向量和受管版本参数 |
| `tests/examples/`、`tests/browser/`、`generator/`、`reports/network/<version>/<candidate-id>/` | 消费测试、必要模板修复及新候选；不改历史证据 |

`ofsl/ir/`、`ofsl/idl/` 由 Compiler 产生，`dist/` 由既有 Generator/构建链生成；均不手改。`packages/docs` 及其他外部 Junction 不在写集，其他模块只读核对，不顺手迁移。

### architecture [架构与所有权]
> 要求：说明主链路、模块关系、依赖方向和第三方边界。

#### mainPipeline [复用主链路]

`.ofsl.ts → Compiler → IR → VerifyIRPass → IDL → Generator → C ABI/SDK → Core/Provider → Native/WASM`。

| 层 | 必须守住的职责 |
|---|---|
| DSL/IDL 与生成 glue | 声明权限和公开语义，在 Provider I/O 前检查授权 |
| Core | 状态、顺序、限额、稳定错误和生命周期，不补做权限决策 |
| Runtime/PAL | 统一网络 loop、lease、队列、generation 和停止清理 |
| Provider | libuv 负责网络 I/O，libcurl 负责客户端，CivetWeb 负责服务端，TLS 复用受管 Mbed TLS |
| SDK | 由 Generator 生成薄包装，不复制底层能力 |

#### runtimeModel [优先解决公共 loop]

按 `0008` 恢复唯一 `NetworkNativeRuntime` owner，四包取得 lease；libuv handle 仅在所属 loop thread 操作。DNS/TCP/UDP/Server bridge 与每 exchange 的 `LibcurlUvMulti` 纳入迁移；CivetWeb 保留自有 worker 和 callback I/O，不阻塞 OFSL loop。A 批先在既有所有权 Decision 冻结内部 acquire/release、dispatch、generation 和 stop 契约：停止接收→取消→排空 callback→关闭 handle→join；禁止 loop 自己 join、持锁等待 callback 或一包 dispose 停掉其他包。四包静态/共享组合必须证明 runtime 实体唯一，不能只靠同名符号证明。

libuv 支持多个 loop；当前偏差是实现与既定所有权方案不一致，不等于多个 loop 必然错误。现阶段按既定方案统一；不把多 loop 分片或通用调度框架加入本轮。未来其他模块需要复用时，先核对其 owner 和真实需求，再决定内部接口复用，公共 Runtime/PAL 面新增按 RFC 处理。

第三方句柄与原始选项不进入 DSL/IDL/C ABI/SDK；不跨 unit 传递句柄。libuv 的文件、进程等功能不塞进 Network，也不替换已闭环模块的实现。

### existingContract [现有契约与缺口]
> 要求：用 live evidence 说明复用的 API、当前行为和不得重复造 API 的边界。

| 已核对的事实 | 本轮处理 |
|---|---|
| `libcurl_uv_multi.hpp:49`、DNS/UDP provider 的 loop、CivetWeb provider 的 TCP loop 各自初始化；HTTP 每 exchange 持有 `LibcurlUvMulti` | 统一 owner、multi/cache、队列上限与清理，不把 worker 或所有 I/O 强行并入一个 loop |
| `network_civetweb_server_provider.cpp:610` 关闭 keep-alive | 修正方案偏差，验证同连接多请求与 session/requestId |
| `network_http_core.cpp:15`、`:202` 与 ServerCore 存在权限查询 | 对账公共授权入口；Core 保留输入/限额/状态校验，不能盲删拒绝行为 |
| `network_http_provider.cpp:497–523` 累积上传至 end 才开始，response 路径需有界 | 补 pause/resume、copy/consume、队列和取消隔离测试 |
| HTTP 已有 proxy/cookies/multipart/redirect/version/stream；TCP 已有 noDelay/keepAliveMs，UDP 已有 broadcast/reuseAddress | 优先复用这些入口，不设计第二套 options |
| HTTP follow 和 HTTP2 在 `network_http_core.cpp:185–190` 返回 NOT_SUPPORTED | follow 纳入既有常用契约闭环；HTTP2 客户端按成熟度与低工作量门纳入；CivetWeb 服务端实验性 HTTP2 不接入、不安排试验 |
| Server TLS terminate 在 `network_server_core.cpp:925` 拒绝；静态服务尚未闭合 | HTTPS listener 是维护者明确要求的核心能力，必须补齐；静态文件托管另按既有必需门禁和消费者判定 |
| CMake 当前关闭 nghttp2/zlib/Brotli/Zstd | 低工作量门通过后接入受管 nghttp2 和既有 zlib；Brotli/Zstd 后置，不依赖宿主偶然安装或构建时下载 |

本轮在 `65c1afe7` 复核了这些源码定位；实施时仍按符号核对。旧 `network_server_provider.cpp` 不在当前 Native source set。

### implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

#### batch0 [A：公共运行时与方案偏差]

- [x] 核对当前 HEAD、dirty state、已占用版本和四包链接关系，分配 `2.8.0` 并冻结独占写集；保留前驱证据。
- [x] 完成 Windows Native A 批首轮真实里程碑：capability/DNS/TCP/UDP/HTTP/Server/authorization 七个 EXE 均 exit 0 且 `timedOut=false`，7EXE+DLL 八个运行副本 raw SHA-256 均与 manifest 匹配、stderr 均为 0B；HTTP anchor/sameconnection/pre-end/UPLOAD-BACKPRESSURE/RESPONSE-BACKPRESSURE/WRITE-LIMIT/BUDGET-TIMEOUT/CANCEL-ISOLATION/LATE-CALLBACK/RESOURCE-ZERO 全部 PASS，`pauseCount=62`、`resumeCount=62`、`queuePeakBytes=1048576`，RESOURCE-ZERO 的 activeLeases/loopInitialized/accepting/stopping/loopCloseStatus/cacheEntries/reaperRunning 均为 0；八 targets 构建日志 exit 0。该项只证明本次 Windows Native 局部里程碑，不关闭 A 批、C 批或全目标。
- [x] 在 `cpp/pal/network/` 与既有 CMake target 中统一 loop owner、lease、generation、取消及 shutdown；不另建编译链或跨模块调度系统。本机 Windows 批次已由 Native/focused 与三浏览器消费回归验证，required 平台另行闭合。
- [x] 修复 keep-alive 与权限职责偏差；真实失败保留，CivetWeb transport close/session复用补丁已由Server 3/3、Network 59/59和三浏览器完整chat验证。
- [x] 继承 `0008` 的 DNS/TCP/UDP、HTTP 和 WebSocket 回归，包括 upgrade/control/fragment/ping/pong/close、headers/subprotocol/maxMessage 与生命周期；本机完整family run-4与专项门禁通过。

#### batch1 [B：已有契约的必要闭环]

- [ ] 对照现有 DSL/spec 逐项列为“可用且有证据”“合法平台限制”“未完成承诺”；不因可以返回 NOT_SUPPORTED 就把未完成承诺标完成。
- [x] 用现有 HTTPExchange 实现真正有界的流式传输；结束前发送、慢端、背压、部分 I/O、timeout/cancel/dispose及资源归零已在本机Native回归通过。其余平台继续按required集合取证。
- [x] 完成本批已暴露的必要连接复用：同一物理keep-alive连接不重复占用session配额，transport关闭摘除失效session并唤醒pending操作；未扩建公开连接池框架。proxy/信任配置等未证明项仍由下一条保持未完成。
- [ ] 对齐已有 proxy/cookies/multipart/follow 和 maxResponseBytes/maxRedirects/maxChunkBytes/decompress/setCookies 的语义及负例；重定向每跳校验目标、权限与凭据。gzip/deflate 按低工作量门纳入；未纳入或其他没有编译支持的解压类型明确报告，不掩盖未完成承诺。
- [ ] 客户端 HTTP/2 通过下面的低工作量门后，Native 沿现有 version 偏好接入 HTTP/2 与 HTTP/1.1，明确协商和允许回退语义，响应报告实际版本；Web Auto 由浏览器协商，不可强制的选项明确拒绝。parity 使用可控制协议的服务端，分别验证 HTTP/1.1 和实际 HTTP/2。

#### httpsServer [B：必做的本地 HTTPS 服务器]

HTTPS 入站监听是本轮核心交付：其他项目通过 OFSL Server SDK 在本机启动嵌入式服务器，浏览器、原生程序及其他获授权客户端能通过 `https://` 请求它。仅支持 HTTP Client 发出 HTTPS 请求不能满足此项；HTTP/1.1 over TLS 即满足首轮协议范围，不依赖 HTTP/2。

- [x] 复用现有 `NetworkListenOptions.tls` 和 `ServerTLSOptions.mode/certificateRef/privateKeyRef`，由 CivetWeb 与受管 Mbed TLS 完成真正 TLS termination，再进入现有 HTTP session/request/response 流程，不创建第二套 HTTPS Server API。
- [x] 先核对可复用的宿主 secret-ref 注入入口；RFC-0022 已获维护者批准并按精确 Runtime/PAL add-only ABI 实施。
- [x] 契约只传证书/私钥引用；宿主受管 resolver 在授权边界内解析并执行有界复制/配对释放，引用不解释为路径，材料不进 SDK 浏览器包、日志或receipt。首轮采用启动时配置、更换后重启，不实现热更新、自动签发或通用证书管理服务。
- [x] 沿现有 listen endpoint 与权限声明控制监听地址和端口；本机loopback已由公开SDK真实消费，HTTPS配置失败会在bind前失败且不回退明文。浏览器/WASM仍不冒充本地listener。
- [x] 提供可直接运行的 Native 本地 HTTPS Server fixture，由Firefox真实浏览器与原生客户端验证成功握手、请求/响应、keep-alive、有界流式和关闭回收。Firefox通过独立enterprise policy导入项目测试CA，未使用`ignoreHTTPSErrors`；正式部署仍由宿主提供有效证书链和信任配置，不自动修改系统证书库。
- [x] 负例覆盖引用不存在或无权访问、证书与私钥不匹配、客户端拒绝过期/不受信/身份不符证书、端口占用、明文误连、半握手中停止清理；错误脱敏且无明文回退。WSS复用同一TLS listener与公开Server SDK完成握手和消息回归。

#### protocolEnhancements [B：HTTP/2 与基础压缩]

- [x] G0 已分别登记客户端 HTTP/2、客户端 gzip/deflate、服务端 gzip 的暂缓结论、依据、改动路径与验证成本；未缩减HTTPS及其他必做项。
- [ ] 纳入客户端 HTTP/2 时复用 HTTPVersionPreference、multi/socket/timer 与 HTTPExchange；受管 nghttp2 必须通过来源/version/hash/license/SBOM、离线静态链接和四包共存检查。验证 TLS/ALPN 实际协商、实际 response version、HTTP/1.1 回退、多流和单流取消隔离。
- [ ] 纳入解压时复用 decompress 与既有 zlib，覆盖开关、gzip/deflate、截断/损坏、分块慢端、解压后 maxResponseBytes 和有界缓存。Web 记录自动解压/受限 header，不重复解压。
- [ ] 纳入 Server gzip 时复用动态写响应链，必要 options 沿 DSL/Compiler/Generator only-add，默认兼容旧调用。测试 Accept-Encoding 的 q=0/identity、Content-Encoding/Vary、长度/流式、重复压缩以及 HEAD/无正文/Range；不以静态文件托管为前提。

受管 CivetWeb 1.16 的 docs/Building.md:166 明确 USE_HTTP2 为实验性；本轮不启用、不封装、不试验，HTTPS 只要求 HTTP/1.1 over TLS。该文:173 的 USE_ZLIB 仅描述文件压缩，不能证明动态响应压缩。优先复用 third_party/zlib；nghttp2 先作有界盘点，无合规实例则依赖接入保持 blocked，不安装系统软件。HTTP/3、Brotli/Zstd、WebSocket 压缩、Server push 和性能框架后置。

#### batch2 [C：供其他项目消费的模块交付]

- [x] 复用四包物化、安装和消费者入口：本机完整family run-4已执行真实TS/WASM与只链接公开头/库的C++ EXE，familyCpp compile trace未引入Core/PAL源码或第三方原始头。
- [x] 修复消费者显式版本、产物和Native工具链绑定：chat与普通family消费者统一复用受管toolchain helper并对compiler/linker/cache fail-closed，不生成第二套SDK。
- [x] 冻结本轮目标平台/Provider 集合并形成真实证据：Windows/Linux x64运行、Linux x64 WASM、Linux ARM64 clean-source交叉编译/链接及三浏览器；macOS按维护者批准转外部平台后续。
- [x] 同步现有 spec、总控、任务和进度并签发限定范围clean-source consumer candidate；回执保持`candidate=false`/`consumer-execution-only`，正式模块release继续受上位门禁约束。

#### deferred [暂缓与条件项]

HTTP/3、Brotli/Zstd、TCP 半关闭、UDP 组播、指标、吞吐调优和更多协议暂缓，不预分配版本或新增框架；本轮只保留 loop、偏差和消费者正确性。

静态文件托管仅在已批准范围确需时按 `0008` 兼容门实施，否则保留限制；HTTPS listener 与其解耦。resolver 未完成时安全拒绝，不能以编译 Mbed TLS 算可用；自动签发、热更新和双向 TLS 暂缓。

### acceptanceCriteria [专项验收矩阵]
> 要求：为每个阶段定义独立证据与禁止替代；任一必需项未过时不得签发总 GREEN。

| 门禁 | 必要证据 | 不能替代为 |
|---|---|---|
| 公共运行时 | 四包同进程 owner/loop/handle 清单，取消、late callback、drain/shutdown 和资源释放实跑 | 只搜索唯一符号或单次成功 |
| 方案符合性 | keep-alive 多请求/session/requestId；授权拒绝发生在 I/O 前 | 只打开开关或搬动代码 |
| 既有能力 | DNS/TCP/UDP/HTTP/WS 回归；流式结束前发送、缓冲有界、连接复用及身份隔离 | 大量新 API 或只比较最终消息 |
| 本地 HTTPS Server | 公开 Server SDK 启动真实 TLS listener，浏览器和原生客户端启用证书验证访问；受管引用、证书负例、keep-alive/流式、清理及最小 WSS 回归 | 仅 HTTPS Client 成功、仅编译 Mbed TLS、关闭证书验证或退回 HTTP |
| 获准纳入的 HTTP/2 与压缩 | 客户端真实 HTTP/2/多流/回退；gzip/deflate 解压和服务端 gzip 协商、字节限额、动态响应实测；仅验实际纳入项，Server HTTP/2 明确不支持 | 开编译宏、最终内容相同或用 Client 通过替代 Server 可用 |
| 真实消费 | 四包安装、CMake/公开 SDK 入口、TS/WASM 和 C++ EXE，源码/版本/制品同源 | 工程内源码直连或旧 2.7.0 包 |
| 跨平台 | Windows/Linux x64 required运行、Linux x64 WASM、三浏览器/Firefox TLS、Gateway实跑；Linux ARM64按批准范围产出真实AArch64编译/链接制品 | 用交叉编译替代Windows/Linux x64运行、把ARM64编译冒充运行、隐式切换Provider或声称macOS已验收 |
| 范围与记录 | 缺口、暂缓项、目标集合和源码/制品绑定可追踪 | 用文档标记抹掉未完成承诺 |

每批按风险选 focused 与公共门禁；限额、资源回收、取消竞态和长连接测试必保留，性能基准和指标系统后置。

候选须通过适用门禁和全部 required 承诺；HTTPS 缺 resolver、TLS 或实跑证据即 `blocked`。合法限制、批准暂缓和真实失败分开记录；有暂缓只能签范围候选，不能宣称全能力闭环。

### references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

#### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

- [libuv Design Overview](https://docs.libuv.org/en/v1.x/design.html)：event loop、handle 和线程模型参考。
- [libcurl multi interface](https://curl.se/libcurl/c/libcurl-multi.html)：multi socket/timer 驱动参考。
- [libcurl Features](https://curl.se/docs/features.html)：HTTP、WebSocket、TLS 和协议能力参考。
- [CivetWeb User Manual v1.16](https://github.com/civetweb/civetweb/blob/v1.16/docs/UserManual.md)：listener、keep-alive、静态文件和 Server 配置参考。
- [CivetWeb Building v1.16](https://github.com/civetweb/civetweb/blob/v1.16/docs/Building.md)：HTTP/2 实验性边界及文件压缩开关。
- [libcurl HTTP version](https://curl.se/libcurl/c/CURLOPT_HTTP_VERSION.html)、[自动解压](https://curl.se/libcurl/c/CURLOPT_ACCEPT_ENCODING.html)、[依赖说明](https://curl.se/docs/libs.html)：HTTP/2 协商、回退与 nghttp2/zlib 集成依据；以受管 libcurl 版本核对细节。

#### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

- [`0008-network-v2-7-native-provider-migration-plan.md`](../plan/0008-network-v2-7-native-provider-migration-plan.md)：Provider 所有权、静态站点兼容门和 `2.7.0` candidate 边界。
- `0009-network-v2-web-exe-chat-integration-plan.md`（已完结归档清理）：package-first 消费者、Native Server owner 和聊天/静态站点边界。
- [`0001-network-native-http-websocket-provider-ownership.md`](../decision/0001-network-native-http-websocket-provider-ownership.md)：受管 Mbed TLS、secret-ref resolver 前置和禁止把引用当路径的边界。
- [`ofsl/registry/modules.json`](../../../ofsl/registry/modules.json)：四 package、七 unit、composition 和 family binding SSOT。

### versionAllocation [版本占用与候选规则]
> 要求：记录目标版本是否已被占用，以及如何防止历史候选被重绑定。

本轮仅推进 Network 及其必要共享设施。

| 项目 | 约定 |
|---|---|
| 文档版本 | `1.5` draft，已进入实施，功能状态仍按运行证据登记 |
| 已分配实施版本 | `2.8.0`；2026-09-05 G0 核对 registry、reports、receipt、manifest、四包 tgz 与计划后未发现占用，分配给本计划四个 staged profile；不改变其他模块版本 |
| 前驱 | 保留 `2.7.0` 原始候选与其限定平台证据，不重写、不重绑定 |
| 版本推进 | 一个后续版本先完成下面三批必做项及经核定纳入的增强；只有其闭环后才规划下一版本，不预先排扩展版本序列 |

下文 `<allocated-version>` 现绑定 `2.8.0`。版本分配不授权签发未验收候选；候选必须另绑定已验证 clean source HEAD 及该源码构建的制品。若占用冲突，先修订本登记；缺失证据如实保留，不以改号跳过问题。

### platformEvidence [平台与来源证据]
> 要求：规定独立平台 receipt、来源绑定和跨平台 claim ceiling。

维护者于2026-09-07在知悉本机无ARM64运行环境、无macOS工具链后批准调整：本轮required为Windows x64与Linux x64真实运行、Linux x64 WASM、Linux ARM64真实交叉编译/链接、Chromium/Firefox/WebKit、Firefox自定义CA TLS及Gateway；Linux ARM64不要求本机运行，macOS x64/ARM64转为外部平台后续。此调整只改变本轮候选门禁，不构成ARM64/macOS运行或正式release证据。

证据绑定版本、source HEAD、DSL/IDL/Provider/依赖、制品摘要、命令、退出码、平台和向量；UTF-8 无 BOM/LF，按最终字节算 raw SHA-256，旧 candidate/receipt 不改写。

实施前核对 git 属性，沿既有确定性入口生成；昂贵构建前做重复生成和包内文本/二进制保真检查，不以换行归一伪造 hash。

### timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| A | 公共 loop 与已发现偏差 | 以最小实现批次估算，不承诺工期 | runtime/权限/keep-alive 修复及回归 |
| B | 必要契约与本地 HTTPS Server 闭环 | A 完成后推进；HTTPS resolver RFC 是实施前置 | 流式、复用、HTTPS 真实访问、现有字段和限制证据 |
| C | 其他项目可消费 | B 完成后推进 | 四包、目标平台消费者、范围与剩余项 |
| 后续 | 全 OFSL 模块闭环后再评估优化 | 暂不排期 | 按真实需求决定扩展 |

### risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 处理 |
|---|---|
| 为封装更多函数扩大范围 | 只做偏差、共享基础和必需消费者能力 |
| 将所有封装视为低成本 | 客户端 HTTP/2/基础压缩先核定低工作量，超出则保留后续；CivetWeb 实验性服务端 HTTP/2 不接入，不静默升级或替换 Provider |
| 以暂缓代替完成 | 保留原承诺，区分限定候选与全量闭环 |
| runtime 改造影响已有协议 | 继承七 unit 回归，不只测新路径 |
| 慢端、取消或长连接耗尽资源 | 必测限额、背压、清理和池隔离 |
| 版本/包与证据不一致 | 同一受管产物消费，保留前驱原始字节 |
| 缺依赖或平台 | 有界盘点并标 blocked，不安装、不缩小正式要求 |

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

- 0.1.1 | 2027-01-02 | 将已完结归档清理的 `0009-network-v2-web-exe-chat-integration-plan.md` 链接去链为纯文本。
- 0.1.0 | 2026-12-05 | 从Plan0010正式拆分对应正文，保持原记录语义与固定证据身份。
