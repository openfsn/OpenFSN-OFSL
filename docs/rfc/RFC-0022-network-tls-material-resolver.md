---
id: ofsl-rfc-0022-network-tls-material-resolver
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: accepted
module: network
version: "1.2"
datetime: "2026-09-07T06:59:38+08:00"
rfc: "0022"
title: network-tls-material-resolver
created: "2026-09-05"
owners: OFSL-maintainer
approvers: OFSL-maintainer
triggers: runtime_pal_public_surface
related_prs: none
supersedes: none
superseded_by: none
---

# title [RFC-0022 Network 受管 TLS 材料解析与客户端信任]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

为 Plan0010 必做 HTTPS 提供最小、按 context 隔离的 TLS 材料解析入口；维护者已批准本 RFC，Windows Native 实施与真实 TLS 验收已通过，required 浏览器与跨平台证据仍待闭合。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| parent | 上级治理入口 |
| overview | 缺口与边界 |
| decision | 已批准公共契约 |
| alternatives | 取舍 |
| consequences | 风险与缓解 |
| structuredRules | 可判定规则 |
| featureList | 实施与剩余证据 |
| acceptanceRecords | 批准与运行状态 |
| currentStatus | 当前进展与阻塞 |
| versionHistory | 修订 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[RFC 目录](README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

现有 ServerTLSOptions 只有 certificateRef/privateKeyRef，无法安全解析实际材料；提供可复用宿主入口以实现真实 HTTPS/WSS listener。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

RFC-0007/0021 未批准 TLS secret resolver；现有 ofsn_context 只持有权限，NetworkProviderResolver 是 Provider 内部 SPI。新增 Runtime/PAL 公共面触发本 RFC，不能复用 Provider resolver 名义绕过审批。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

维护者、Runtime/PAL、Network Provider 与公开 SDK 消费测试维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

只增补 context 的 TLS 材料绑定和 HTTP/WS 客户端显式 trust 引用；复用既有 ServerTLSOptions、Mbed TLS 和生成链。不新增业务模块、通用密钥库、自动签发、热更新、mTLS、路径解析或系统信任修改。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

**已批准**：context 登记同步 TLS 材料 callback，Network取得有界副本；材料与trust cache按context隔离。批准不替代实现、真实运行或 release 验收。

| 面 | 已批准契约 |
|---|---|
| C ABI | add-only：`ofsn_status_t ofsn_context_set_tls_material_resolver(ofsn_context_t* context, ofsn_tls_material_resolve_fn resolve, ofsn_tls_material_release_fn release, void* user_data)`。resolve为`ofsn_status_t (*)(void*, const char*, uint64_t, uint32_t, uint64_t, const uint8_t**, uint64_t*, void**)`，参数依次user_data/reference/reference_length/purpose/maximum_bytes/out_bytes/out_length/out_token；release为`void (*)(void*, void*)`（user_data/token）。沿既有调用约定，禁止异常跨ABI。 |
| 登记 | 两callback必填；首次TLS解析前仅登记一次，重复或解析后登记BUSY，不限制先前非TLS使用。callback/user_data活到context销毁，context按既有规则活到借用资源结束。 |
| 生命周期 | 调用线程解析，不在libuv/CivetWeb callback中调用宿主；有界复制后release。同context resolve/复制/release竞争或重入BUSY，不等宿主、不持loop锁；不同context可并行。callback禁止销毁使用中的context；listener drain后擦除私钥副本。 |
| 输入 | purpose：certificate=1/private_key=2/trust_bundle=3。ref非空UTF-8、最多4096字节且无NUL，不解释为路径/URL。材料最多1MiB；私钥限无口令PEM/DER。 |
| 授权 | 先执行生成C ABI网络权限检查，再由宿主default-deny reference/purpose；拒绝时不解析/bind/handshake。材料授权不代替目标授权。 |
| 释放 | 调用前bytes/length/token清零；成功须非空bytes、正length、非空token，否则INVALID_ARG。错误时不用bytes；所有非空token（含错误、超限、复制失败）恰好release一次，空token不release。release不抛异常；取消/迟到callback不再次完成。 |
| trustRef | HTTPExecuteOptions、HTTPOpenOptions、WebSocketConnectOptions末尾加`trustRef: string \| null`，由DSL生成TS/C++，C ABI仍用原options JSON。缺字段/null沿平台验证，空串非法；禁止新增必填字段计数破坏旧JSON。显式bundle保留chain/hostname/date验证；不支持注入则NOT_SUPPORTED且不回退。pool key含不复用context身份、bundle摘要、origin、凭据及proxy；同ref异材料不复用，材料原文不入key/receipt。 |
| Server/Web | certificateRef/privateKeyRef在bind前解析配对，不落盘私钥。Standard Web用浏览器自身验证及独立临时profile受支持trust配置；禁止ignoreHTTPSErrors、ignore-certificate-errors、系统信任库修改、明文回退；无合规配置的required engine为blocked。 |
| 错误 | 未知ref/用途拒绝及握手chain/hostname/date拒绝：PERMISSION_DENIED(-9)；材料格式/过期/错配：INVALID_ARG(-2)；超时TIMEOUT(-8)，超限RESOURCE_EXHAUSTED(-6)。detail不回显ref/材料。 |

ABI、错误、补丁或浏览器配置若改变上述语义，须修订并重新批准；批准不代替运行。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| context 材料 callback 与内存副本 | 是 | 宿主控制材料来源，隔离权限和生命周期 | 需要 Runtime/PAL add-only 实现与 callback 生命周期验收 | 维护者已批准的最小可复用公共面 |
| 将 ref 当文件路径 | 否 | 接线简单 | 隐式文件访问与私钥泄漏风险 | 违反既有 Decision |
| 全局 resolver 或系统 trust 修改 | 否 | 接线较少 | 污染其他消费者及信任域 | 不满足 context 隔离和用户约束 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

HTTPS/WSS 与客户端信任使用宿主明确授予的材料，不需要消费者依赖 Mbed TLS/CivetWeb 原始 API。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

callback ABI、密钥副本擦除与连接池 trust 隔离已取得 Windows Native 真实验证；required 浏览器可信 profile 和其余 required 平台仍存在环境与跨平台验证成本。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

Windows Native 已补解析授权、配对释放、上限、过期、未知 CA、hostname 与非法 trust bundle 负例；证书/私钥错配、端口占用、握手取消与停止清理仍由 Plan0010 后续矩阵闭合。required 浏览器继续使用独立临时 profile 验证可信 fixture，缺合规 trust 配置时标 blocked。

CivetWeb Mbed TLS路径绕过init_ssl callback，使用parse_keyfile/parse_file；实施owner须验证受管内存加载窄补丁。

补丁来源继续以 `third_party/network-provider-dependencies.json` 为唯一依赖锁：CivetWeb 1.16.0 原始源码 SHA-256 为 `f0e471c1bf4e7804a6cfb41ea9d13e7d623b2bcc7bc1e2a4dd54951a24d60285`。现有 interrupt-server-connection 补丁已在同一文件追加 TLS 内存加载窄补丁，raw SHA-256 为 `705ff391391ee0e2dfbe63627c44cb06d956bf9095baa710a829c0fc70a728c5`；依赖锁、vendor marker 与构建计划测试已同步。正式候选仍须记录原始归档、补丁重放命令、最终源码摘要与离线构建回执，本地源码构建不替代候选证据。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/approval-before-public-code: 本RFC获维护者明确批准前不得修改resolver/trust公共面或标记accepted; bind=feature/tls-material
- policy/context-bound-material: 材料必须按context和用途default-deny解析、有界复制、配对释放，私钥在TLS回调排空后擦除; bind=feature/tls-material
- policy/verified-tls-only: HTTPS/WSS必须开启链主机名有效期验证，禁止系统信任修改和明文回退; bind=feature/tls-material
- policy/real-sdk-proof: 必须由公开Server SDK创建TLS listener并由真实Native和required浏览器消费，缺环境为blocked、缺断言为fail; bind=feature/tls-material

## featureList [功能清单]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/tls-material: partial: resolver/trust公共面、CivetWeb内存TLS、Native HTTPS/WSS和浏览器显式custom CA fail-closed已实现并通过Windows本机验收；required浏览器可信正例、其余required平台及Plan0010剩余TLS负例待闭合; type=code; files=cpp/runtime,cpp/pal/network,ofsl/dsl/modules/network_http,ofsl/dsl/modules/network_websocket; tests=tests/framework/CheckOFSNContext.mjs,tests/modules/network,tests/examples

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/windows-native-tls: pass: 公开C++ Server SDK配合公开context resolver真实启动内存证书HTTPS/WSS listener；受管Native客户端完成HTTPS请求响应与WSS消息，且未知ref、非法证书、过期证书、默认不信任、hostname不匹配及非法trust bundle稳定失败，成功解析与release计数相等；`node --test tests/modules/network/https.test.mjs tests/examples/network-v2-https-consumer-contract.test.mjs`为4/4、退出0; covers=policy/context-bound-material,policy/verified-tls-only,policy/real-sdk-proof; reviewed=Codex; datetime=2026-09-07T06:59:38+08:00
- test/runtime-and-full-ci: pass: context resolver专项3/3、HTTP 6/6、WebSocket 7/7、浏览器runtime 6/6、vendor构建计划4/4均退出0；最终源码状态的完整`npm run ci`在824.0秒通过full profile并退出0。此前运行分别暴露stale全量Generator产物、OFSTD allowlist缺口，以及源码拆分后新增header缺少中文WHY注释；逐项修正并从头重跑，失败事实保持可见; covers=policy/context-bound-material,policy/verified-tls-only; reviewed=Codex; datetime=2026-09-07T07:20:00+08:00
- test/required-browser-custom-trust: blocked: Standard Web显式trustRef在无隔离自定义CA引擎时已验证NOT_SUPPORTED且不会降级；当前未取得required浏览器独立可信profile正例，不能把Native HTTPS/WSS或浏览器fail-closed替代为该证据; covers=policy/verified-tls-only,policy/real-sdk-proof; reviewed=Codex; datetime=2026-09-07T06:59:38+08:00
- test/maintainer-approval: pass: OFSL-maintainer在当前Codex任务中明确批准RFC-0022公开secret-ref resolver/trust注入接口，并授权实施HTTPS Server、WSS及可信证书正负例；批准不替代实现和运行验收; covers=policy/approval-before-public-code; reviewed=OFSL-maintainer; datetime=2026-09-07T05:28:00+08:00
- test/tls-runtime: blocked: resolver未实现，可信浏览器fixture与真实HTTPS/WSS运行均未验收; covers=policy/context-bound-material,policy/verified-tls-only,policy/real-sdk-proof; reviewed=Codex; datetime=2026-09-05T06:13:25Z

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted / Windows Native implemented / required-browser-and-platform-evidence-pending。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

继续闭合 required 浏览器可信证书正例、其余 required 平台及 Plan0010 尚未覆盖的证书/私钥错配、端口、取消和停止清理负例。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Runtime C ABI、DSL/IR/IDL、Native HTTP/WebSocket trust、CivetWeb Mbed TLS内存证书加载与测试fixture已经实现；Windows公开SDK真实HTTPS/WSS、负例和full CI通过。浏览器显式custom CA在无合规隔离引擎时稳定NOT_SUPPORTED，required浏览器可信正例及跨平台/候选证据仍未完成。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.2 | 2026-09-07 | 记录Windows公开SDK resolver、HTTPS/WSS、可信证书正负例与full CI通过；required浏览器可信正例、跨平台及Plan0010剩余TLS负例继续保持未完成。
- 1.1 | 2026-09-07 | 记录维护者明确批准resolver/trust公共面及HTTPS Server/WSS实施授权，进入实现待验收状态。
- 1.0 | 2026-09-05 | 记录context绑定材料解析、客户端trust、生命周期、稳定失败和可信测试边界，保持draft待批准。
