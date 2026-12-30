---
id: ofsl-network-plan-0012-v2-17-awslc-llhttp-quic
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: network
version: "0.3.0"
datetime: "2026-12-19T13:35:00+08:00"
---

# title [v2.17.0 Network 统一 TLS/HTTP/QUIC 协议栈（AWS-LC+llhttp+nghttp2/ngtcp2/nghttp3）实施方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

落实 `RFC-0051` 与 `Plan0010` P2.1/P2.2：静态引入 `AWS-LC`+`llhttp`+`nghttp2`/`ngtcp2`/`nghttp3` 替换 `mbedTLS`/`CivetWeb`，交付唯一统一单事件循环 `network_server`、独立 `network_quic` 及 `http`/`dns`/`tcp`/`udp`/`websocket` 补全。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级总计划 |
| `overview` | 概述与边界 |
| `scope` | 写集与模块范围 |
| `implementationPlan` | 分阶段实施步骤 |
| `timeline` | 里程碑 |
| `risks` | 风险与缓解 |
| `structuredRules` | 强约束规则 |
| `featureList` | 交付功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan0010 演进总计划](../../_cross-module/plan/0010-ofsl-v2-16-to-v2-19-ofsc-ofsbt-roadmap-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

将 OFSL Network 升级至单事件循环、单 TLS 引擎与合规 RFC 9000/9001/9221 QUIC 架构，全面支撑 OFSBT 传输与代理层替换。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

现有 Network 依赖 `mbedTLS` 与 `CivetWeb`，不支持 QUIC/H2/H3 服务端与 mTLS/SPKI 双 Pin；本方案单批次切齐至 `AWS-LC` + `llhttp` + `nghttp2`/`ngtcp2`/`nghttp3`。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、子代理、独立审查员与 OFSBT 迁移负责人。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

严禁修改 `third_party/` 源码；严禁触碰 `2.10.1`/`2.15.0` 冻结槽；Windows 优先编译验证通过后再推进 Linux/WASM 统一编译验收。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

- 开源依赖与 CMake：`third_party/{aws-lc,llhttp,nghttp2,ngtcp2,nghttp3}`、`cmake/ofsl-{awslc,llhttp,nghttp2,ngtcp2,nghttp3}.cmake`、`cmake/ofsl-network-native-targets.cmake`、`third_party/network-provider-dependencies.json`。
- 契约与 Core/PAL：`ofsl/dsl/modules/network_quic/`、`ofsl/dsl/modules/network_{server,http,tcp,udp,dns,websocket}/`、`cpp/pal/network/`、`cpp/core/network_*/`。
- 测试与矩阵：`tests/modules/network_quic/` 及既有 `tests/modules/network/` 回归与新增 QUIC/mTLS/UDS/H2/H3/SSRF/DoS 测试。
- v2.19 封印前包拓扑与清理：`scripts/native/native-artifact-specs.mjs`、`scripts/sdk/component-package-native.mjs`、`scripts/sdk/materialize-cmake-config.mjs`、`openfsn.package.json`、`cpp/pal/network/network_native_runtime.{cpp,hpp}`、`scripts/cmake/module-third-party-build-plan.mjs`、`cmake/ofsl-awslc.cmake`、`cpp/pal/network/network_tls_socket.cpp`（`third_party/{mbedtls,civetweb}` 目录清理须维护者确认）。
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] **N1 开源库接入与纯 CMake 静态构建**：引入 5 个开源库并验证 Windows MSVC 静态构建与 `libcurl` 绑定 `AWS-LC`+`nghttp2`+`ngtcp2`/`nghttp3`。
- [x] **N2 TLS/Client/Server PAL 切齐**：以 `AWS-LC` 替换 `mbedTLS`，以 `libuv`+`AWS-LC`+`llhttp`+`nghttp2`/`ngtcp2`/`nghttp3` 替换 `CivetWeb`，补全 mTLS/SPKI Pin/UDS/SSRF/抗 DoS。
- [x] **N3 独立 `network_quic` 契约与 Core/PAL**：落地 RFC 9000/9001/9221 QUIC 客户端/服务端、流与 Datagram。
- [x] **N4 Windows 优先测试、独立审查与审计**：跑通全套 network 既有回归 + QUIC/mTLS/UDS/H2/H3/DoS 测试、独立审查与三端编测/安全复审 PASS。
- [x] **N5 v2.19 封印前架构加固与清理**：已完成 C1–C4 独立 Native 包 `@openfsn/ofsl-network-runtime`（精确依赖+`find_dependency`+ABI 主版本+`SOVERSION`/`SONAME`+build ID 不匹配负例）、`mbedTLS`/`CivetWeb` 删除与防回流门禁、`cmake/ofsl-awslc.cmake` 汇编固定（Win `ON`/Linux `OFF`）、Linux 18 `.so` `nm -D` 0 泄漏与 `linuxElfTlsMariadbIsolation.test.mjs`（2/2）并发门禁（注：WSL 无 `libmariadb.so`）。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| N1 | 开源库静态构链 | 批次 2 | 5 个 CMake 适配层与 Windows 静态库验证 |
| N2 | TLS/Server/Client 切齐 | 批次 2 | AWS-LC TLS + 统一单事件循环 Server + Client 补全 |
| N3 | 独立 `network_quic` | 批次 2 | `@openfsn/ofsl-network-quic` 契约、Core、PAL |
| N4 | Windows 验收与独审 | 批次 2 | 全量回归、安全负例与独立审计通过 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

1. Windows 无 NASM/Perl/Go 时 AWS-LC 构建需保持可复现：汇编模式必须显式固定，禁止按构建机工具静默切换 `OPENSSL_NO_ASM`；维护者已拍板固定方案：Windows 显式固定 `OPENSSL_NO_ASM=ON`（纯 C 确定性构建），Linux x64 显式固定启用 GAS 汇编（`OPENSSL_NO_ASM=OFF`，无需 NASM）。
2. 替换 mbedTLS/CivetWeb 可能影响现有 HTTPS/WS/Server 测试语义：保留既有选项 JSON 兼容并逐项复跑现有测试套件。
3. 多包各自复制同名 runtime DLL/`.so` 导致升级版本错配，以及 `cmake/ofsl-awslc.cmake` 按构建机工具链静默切换 `OPENSSL_NO_ASM` 违反 P12：通过 N5 独立 `@openfsn/ofsl-network-runtime` + ABI 主版本输出名/`SOVERSION`/构建 ID 校验与显式固定 AWS-LC 汇编模式消除。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/network-plan0012-single-tls-no-patch: 活动构链零 `mbedTLS`/`CivetWeb` 依赖，严禁修改 `third_party/` 源码; bind=feature/network-v217-oss-cmake,feature/network-v217-unified-pal
- policy/network-plan0012-quic-and-security: `network_quic` 必须走真实 `ngtcp2`+`AWS-LC`，mTLS/SPKI Pin/SSRF/抗 DoS 均须有负向安全用例; bind=feature/network-v217-quic-unit,feature/network-v217-verification
- policy/network-plan0012-runtime-package-and-abi-guard: 独立 `@openfsn/ofsl-network-runtime` 包交付 runtime 二进制，其余 network 包声明依赖且不复制 runtime；输出名带 ABI 主版本（禁带产品版本号）并设 Linux `SOVERSION`/`SONAME` 与加载期构建 ID 校验; bind=feature/network-v217-oss-cmake,feature/network-v217-unified-pal
- policy/network-plan0012-legacy-cleanup-and-awslc-asm: `mbedTLS`/`CivetWeb` 退役清理（含维护者确认后删目录）须配防回流脚本门禁（禁止活动构建计划出现 `mbedtls`/`civetweb`），`cmake/ofsl-awslc.cmake` 须显式固定汇编模式（禁静默切换 `OPENSSL_NO_ASM`），且 Linux 须通过同进程 AWS-LC TLS+MariaDB 并发门禁; bind=feature/network-v217-oss-cmake,feature/network-v217-verification
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/network-v217-oss-cmake: partial: 引入 AWS-LC/llhttp/nghttp2/ngtcp2/nghttp3 纯 CMake 静态构建并切换 libcurl; type=code; files=cmake/ofsl-network-native-targets.cmake,cmake/ofsl-awslc.cmake,scripts/cmake/module-third-party-build-plan.mjs,scripts/native/native-artifact-specs.mjs,scripts/sdk/component-package-native.mjs,scripts/sdk/materialize-cmake-config.mjs; tests=tests/modules/network/delivery-contract.test.mjs,tests/sdk/network-composition-package.test.mjs,tests/build/network-native-build-wiring.test.mjs
- feature/network-v217-unified-pal: partial: 以 AWS-LC+llhttp+nghttp2/ngtcp2/nghttp3+libuv 重构统一 network_server 与 TLS/mTLS/UDS/SSRF 能力; type=code; files=cpp/pal/network/network_server_provider.cpp,cpp/pal/network/network_native_runtime.cpp,cpp/pal/network/network_tls_socket.cpp; tests=tests/modules/network/https.test.mjs,tests/modules/network/unified-server-e2e.test.mjs
- feature/network-v217-quic-unit: partial: 新增独立契约单元 network_quic 并基于 ngtcp2+AWS-LC 实现 RFC 9000/9001/9221 QUIC; type=code; files=ofsl/dsl/modules/network_quic/network_quic.ofsl.ts; tests=tests/modules/network_quic/check-matrix.mjs
- feature/network-v217-verification: partial: 完成 Windows Native 全量网络回归、QUIC/mTLS/UDS/H2/H3/DoS 测试与独立审查; type=code; files=tests/modules/network_quic/vectors/network-quic.json; tests=tests/modules/network_quic/check-matrix.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/network-v219-n5-and-elf-isolation: pass: 完成 N1-N5 与三端(Windows/WASM Emscripten 6.0.1/Linux WSL Ubuntu-24.04)编测及独立安全复审 PASS，落地 @openfsn/ofsl-network-runtime C1-C4 隔离消费与 build ID 不匹配负例、mbedTLS/CivetWeb 删除与防回流门禁、AWS-LC 汇编模式固定(Win OPENSSL_NO_ASM=ON/Linux OFF)、Linux 18 个 .so nm -D 0 第三方泄漏与同进程 AWS-LC+OpenSSL 3.0 并发门禁(linuxElfTlsMariadbIsolation.test.mjs 2/2 通过)及 ASan/UBSan smoke（注：本机 WSL 缺 libmariadb/libssl-dev，真实 libmariadb.so Linux 链接待正式 CI/D05 补验，macOS 暂缓）; covers=policy/network-plan0012-single-tls-no-patch,policy/network-plan0012-quic-and-security,policy/network-plan0012-runtime-package-and-abi-guard,policy/network-plan0012-legacy-cleanup-and-awslc-asm; reviewed=OFSL-engineer+独立安全审查; datetime=2026-12-19T13:35:00+08:00
- test/network-v219-pre-seal-audit: pending: RFC-0051 主体已提交（dcb4fefb4），独立架构审计检出 runtime 多包复制/缺版本防护、mbedTLS/CivetWeb 未清理净、AWS-LC 静默切换 OPENSSL_NO_ASM 及缺 Linux TLS+MariaDB 并发门禁，待 N5 完成后复审; covers=policy/network-plan0012-single-tls-no-patch,policy/network-plan0012-quic-and-security,policy/network-plan0012-runtime-package-and-abi-guard,policy/network-plan0012-legacy-cleanup-and-awslc-asm; reviewed=独立架构审计; datetime=2026-12-18T10:08:00+08:00
- test/network-v217-plan-init: pending: 方案已立项，待 N1-N4 实施与 Windows 验收后更新; covers=policy/network-plan0012-single-tls-no-patch,policy/network-plan0012-quic-and-security; reviewed=OFSL-engineer; datetime=2026-12-16T19:46:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

N1-N5 全部完成（v2.19.0），三端编测与独立安全复审 PASS，进入全量 CI 与固定槽封印。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

随 v2.19.0 全量 CI 与三端固定槽封印完成交付，并在正式 CI/D05 补验真实 libmariadb.so Linux 链接。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成 AWS-LC+llhttp+nghttp2/ngtcp2/nghttp3 切齐、network_quic、C1-C4 独立 runtime 包与构建 ID 校验、mbedTLS/CivetWeb 删清及防回流门禁、AWS-LC 汇编固定、Linux 18 .so nm -D 0 泄漏与 AWS-LC+OpenSSL 3.0 并发 2/2 通过及三端编测/独立安全复审 PASS；注：本机 WSL 无 libmariadb.so/libssl-dev，真实 libmariadb.so Linux 链接待正式 CI/D05 补验。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.3.0 | 2026-12-19 | 勾选 N1-N5 全部步骤，新增 test/network-v219-n5-and-elf-isolation 验收记录（C1-C4、nm -D 0 泄漏、AWS-LC+OpenSSL 并发 2/2 及 WSL 无 libmariadb.so 注记），同步 currentStatus。
- 0.2.4 | 2026-12-18 | 完成 `third_party/civetweb` 目录退役删除本地提交，进入三端验收。
- 0.2.3 | 2026-12-18 | 完成维护者授权的 `third_party/{mbedtls,civetweb}` 目录退役清理并通过 `check:no-legacy-network-stack` 门禁。
- 0.2.2 | 2026-12-18 | 同步维护者已拍板的 AWS-LC 汇编固定方案：Windows 显式固定 OPENSSL_NO_ASM=ON（纯 C 确定性构建），Linux x64 显式固定启用 GAS 汇编（OPENSSL_NO_ASM=OFF，无需 NASM）。
- 0.2.1 | 2026-12-18 | 修正风险 1 与 N5 汇编模式矛盾（显式固定方式待维护者决定，推荐 NASM 必需），补充 N5 C2/C4/防回流脚本门禁/汇编模式可判定验收条件，并统一空行风格。
- 0.2.0 | 2026-12-18 | 增补 N5（v2.19 封印前步骤：C1–C4 独立 runtime 包与构建 ID/SOVERSION 防护、`mbedTLS`/`CivetWeb` 退役清理与防回流门禁、`AWS-LC` 汇编模式固定、Linux TLS+MariaDB 并发门禁），据实同步 `dcb4fefb4` 进展与 `acceptanceRecords`。
- 0.1.0 | 2026-12-16 | 初版：创建 `v2.17.0` Network 统一 TLS/HTTP/QUIC 协议栈实施方案。
