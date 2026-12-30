---
id: ofsl-rfc-0051-network-awslc-llhttp-quic-unified-stack
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: network
version: "1.0.0"
datetime: "2026-12-16T19:45:00+08:00"
rfc: "0051"
title: network-awslc-llhttp-quic-unified-stack
created: "2026-12-16"
owners: OpenFSN
approvers: OFSL-maintainer
triggers: new_module
related_prs: none
supersedes: none
superseded_by: none
---

# title [Network 统一 TLS/HTTP/QUIC 协议栈（AWS-LC+llhttp+nghttp2/ngtcp2/nghttp3）与独立 network_quic 准入决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

以静态 `AWS-LC` 替换 `mbedTLS`、以 `llhttp`+`nghttp2`+`ngtcp2`+`nghttp3`+`libuv` 替换 `CivetWeb` 构建唯一统一单事件循环 `@openfsn/ofsl-network-server`，并准入独立契约单元 `network_quic`（`@openfsn/ofsl-network-quic`）提供合规 RFC 9000/9001/9221 QUIC 能力，同时升级 `RFC-0022` 支持 mTLS 与 DER/SPKI 双 Pin。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `decision` | 决策 |
| `alternatives` | 备选方案 |
| `consequences` | 影响评估 |
| `structuredRules` | 约束规则 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |
| `featureList` | 关联功能 |
| `acceptanceRecords` | 验收记录 |
| `references` | 参考文档 |
| `appendix` | 附录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL 项目架构](../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

落实 `Plan0010` `v2.17.0` P2.1/P2.2：统一 Native TLS 1.3/ALPN/mTLS/Pinning 引擎、消除 `CivetWeb` 线程模型与 `mbedTLS` 无 QUIC 局限、交付统一单事件循环服务端与独立合规 QUIC 传输包。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSBT 强依赖真实 RFC 9000/9001 QUIC、TLS 1.3 mTLS、DER/SPKI 证书固定、UDS 本地监听/连接、HTTP/2+HTTP/3 服务端与客户端及抗 DoS 预算。原有 `mbedTLS`+`CivetWeb` 无法提供 RFC 9001 QUIC TLS 与同端口 H1/H2/H3 能力。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、Network PAL/Core 开发者、OFSBT 协议迁移团队与独立审计员。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 `third_party/{aws-lc,llhttp,nghttp2,ngtcp2,nghttp3}` 纯 CMake 静态引入（严禁修改上游源码）、`libcurl` 切换 `AWS-LC`+`nghttp2`+`ngtcp2`/`nghttp3`、统一 `network_server`、独立 `network_quic`（`family: network`，Web 端通过编译期/运行期边界明确声明支持策略）以及 `dns`/`tcp`/`udp`/`http`/`websocket` 补齐；严禁双 TLS 栈并行、严禁在裸 UDP 上伪造 QUIC。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

1. 引入 5 个 Apache-2.0/MIT 开源库至 `third_party/`（零修改上游源码）：`AWS-LC v1.73.0`（纯 CMake，Windows 无 NASM 时走 `OPENSSL_NO_ASM=ON` + `DISABLE_PERL=ON` + `DISABLE_GO=ON`，全目标 `C_VISIBILITY_PRESET hidden`）、`llhttp release/v9.5.0`、`nghttp2 v1.69.0`、`ngtcp2 v1.9.1`（`ngtcp2_crypto_boringssl` 接 `AWS-LC`）、`nghttp3 v1.9.0`。
2. 全仓 Native TLS 统一切至 `AWS-LC` 并移除活动构链对 `mbedTLS` 与 `CivetWeb` 的依赖；保留 `libcurl`（`CURL_USE_OPENSSL=ON` 绑定静态 `AWS-LC` + `USE_NGHTTP2=ON` + `USE_NGTCP2=ON`/`USE_NGHTTP3=ON`）驱动 HTTP/1.1+2+3 与 WebSocket 客户端。
3. 以 `libuv` + `AWS-LC` + `llhttp` + `nghttp2` + `ngtcp2` + `nghttp3` 建设唯一统一单事件循环 `network_server`，支持同端口 HTTP/1.1+2+3+WS、TCP TLS/mTLS、UDS 本地监听、`drain`、流式请求/响应与抗 DoS 分段超时/每连接请求上限/强断。
4. 准入独立契约单元 `network_quic`（`@openfsn/ofsl-network-quic`，`family: network`，共享 `network` 错误段 `3000`），提供合规 RFC 9000/9001/9221 QUIC 客户端/服务端、双向/单向流、Datagram、ALPN、mTLS、SPKI Pinning、地址验证与反放大防护。
5. 扩展 `RFC-0022` 与 `network_{tcp,http,websocket,server}`：支持 mTLS 客户端证书/CA 验证、DER/SPKI 双 Pin、目标 IP/SNI 分离、SSRF 校验钩子与 UDS 客户端连接。Linux 共享库强制 `--version-script` + `-Wl,--exclude-libs,ALL` + `-Wl,-Bsymbolic` 隔离动态 `libmariadb.so` 的系统 OpenSSL。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| AWS-LC + llhttp + nghttp2/ngtcp2/nghttp3 + libuv | 是 | 纯 CMake、零 GPL、原生支持 QUIC/H2/H3/TLS1.3/mTLS/UDS | 需处理 Linux ELF 符号隐藏与 Windows 纯 C 配置 | 完全满足红线 16 六原则与 OFSBT 全部协议需求 |
| 保留 mbedTLS + CivetWeb 并另接 QUIC 库 | 否 | 改动小 | 双 TLS 栈膨胀冲突，违反单引擎与无双栈红线 | 违反 Plan0010 拍板决策 |
| 在裸 UDP 上自研简化 QUIC | 否 | 无外部依赖 | 违反 RFC 9000/9001 与红线 12 | 严禁自研冒充 QUIC |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

OFSBT 协议层与代理层可直接替换为 OFSL 统一网络族，覆盖 QUIC/H3/H2/H1/WS/TCP-TLS/mTLS/UDS 与完整抗 DoS 防护。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

AWS-LC 静态符号在 Linux 下若泄露可能与 `libmariadb.so` 动态链接的系统 OpenSSL 发生 ELF 符号抢占崩溃；切换 TLS/Server 底层可能引发既有 HTTP/WS/Server 测试回归。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

全目标开启 `C_VISIBILITY_PRESET hidden`，Linux `.so` 统一施加 `--version-script`/`-Wl,--exclude-libs,ALL`/`-Wl,-Bsymbolic`，并在 Linux 阶段执行 AWS-LC + MariaDB 同进程并发共存门禁；切换完成后跑通全部既有 network 测试与新增 QUIC/mTLS/UDS/H2/H3 测试。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc0051-single-tls-and-no-vendor-patch: 活动构链仅使用静态 AWS-LC 且严禁修改 `third_party/` 源码，Linux 共享库必须隐藏全部 OpenSSL/AWS-LC 符号; bind=feature/rfc0051-network-stack-intake
- policy/rfc0051-real-rfc9000-quic: `network_quic` 必须通过 `ngtcp2`+`AWS-LC` 提供真实 RFC 9000/9001/9221 握手与传输，严禁裸 UDP 伪造; bind=feature/rfc0051-network-stack-intake

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

已批准（accepted），按 `Plan0010` 维护者授权转入实施。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

引入 5 个开源库、完成统一单事件循环服务端、独立 `network_quic` 与网络全族安全补全。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

RFC-0051 已建立并批准，转入 `docs/network/plan/0012-network-v2-17-awslc-llhttp-quic-plan.md` 实施。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0.0 | 2026-12-16 | 按 Plan0010 P2.1/P2.2 批准 AWS-LC+llhttp+nghttp2/ngtcp2/nghttp3 替换方案与 `network_quic` 准入决策。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc0051-network-stack-intake: partial: 准入 AWS-LC/llhttp/nghttp2/ngtcp2/nghttp3 统一协议栈与独立 `network_quic` 单元; type=doc; files=docs/rfc/RFC-0051-network-awslc-llhttp-quic-unified-stack.md; tests=docs/rfc/RFC-0051-network-awslc-llhttp-quic-unified-stack.md

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0051-accepted: pass: 已按 Plan0010 拍板选型完成协议栈边界与红线 16 核验，准入实施; covers=policy/rfc0051-single-tls-and-no-vendor-patch,policy/rfc0051-real-rfc9000-quic; reviewed=OFSL-maintainer; datetime=2026-12-16T19:45:00+08:00

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

[AWS-LC](https://github.com/aws/aws-lc)；[llhttp](https://github.com/nodejs/llhttp)；[nghttp2](https://github.com/nghttp2/nghttp2)；[ngtcp2](https://github.com/ngtcp2/ngtcp2)；[nghttp3](https://github.com/ngtcp2/nghttp3)。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

[Plan0010 总计划](../_cross-module/plan/0010-ofsl-v2-16-to-v2-19-ofsc-ofsbt-roadmap-plan.md)；[RFC-0022 TLS 材料解析](RFC-0022-network-tls-material-resolver.md)。

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### ossPins [锁定版本清单]

`aws-lc` v1.73.0、`llhttp` release/v9.5.0、`nghttp2` v1.69.0、`ngtcp2` v1.9.1、`nghttp3` v1.9.0；全部静态链接、隐藏符号、零上游补丁。
