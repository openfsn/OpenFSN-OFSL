---
id: ofsl-rfc-0058-v222-stdlib-core-and-system-primitives
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: _cross-module
version: "1.1.0"
datetime: "2026-12-25T20:00:00+08:00"
rfc: "0058"
title: v222-stdlib-core-and-system-primitives
created: "2026-12-25"
owners: OpenFSN
approvers: "OFSL-maintainer"
triggers: new_module, module_dependency, runtime_pal_public_surface
related_prs: none
supersedes: none
superseded_by: none
---

# title [RFC-0058 v2.22 零新增三方库标准库核心增量、crypto_otp/jose 与系统原语架构决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

确立 `v2.22` 在方案 A 100% 零新增三方库原则下的全部标准库核心增量与零 `_ext` 系统原语边界：放弃 `mpdecimal` 改用零 STL 纯 C++ 自研有界 `Decimal`、复用 `soci` 内置 `fmt` 与 Botan 3.7.1 交付 `text_utils` 与 `crypto_otp`/`crypto_jose`，并冻结 `network_tls`/`network_cidr`/`filesystem_glob`/`filesystem_mmap`/`terminal`/`ipc` 的号段（`49000`–`55000` 与 `network: 3000`）、安全硬顶、6 维合同与 P14 权限。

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

为 `v2.22`（[Plan0014](../_cross-module/plan/0014-ofsl-v2-22-async-model-and-stdlib-core-plan.md)）一次性锁定除归档（`RFC-0044`）与异步流（`RFC-0054`）之外的全部标准库核心增量、密码认证扩展（`crypto_otp`/`crypto_jose`）与零 `_ext` 系统原语的模块归属、错误号段、零新库实现路线、安全硬顶与 6 维平台合同。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`v2.20` 已完成 53 单元去 `_ext` 拆分，`v2.21` 已以 100% 零新库完成 `HW-L0`–`HW-L3`。2026-12-25 核心维护者正式批准 **方案 A（`v2.22`–`v2.25` 全程 100% 零新增任何三方开源库）**，维持仓内既有 22 个三方库零新增与零 `third_party/` 改动。据此放弃原候选 `mpdecimal` 与独立 `fmt`，以既有 `numeric_bigint_core.cpp` 范式自研有界 `Decimal`，并最大化复用仓内 Botan 3.7.1、`third_party/soci` 内置 `fmt`、`ofsl_awslc` 与 `ofsl_libuv`。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL OFSTD/Crypto/Network/Filesystem/IPC 研发人员、Generator 与安全回归工程师及独立安全审计员。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 `v2.22` OFSTD 增量（`numeric` `Decimal`、`collections`、`text_utils`、`text_codec`、`binary`、`time`）、`ofsl_crypto` 下 `crypto_otp`/`crypto_jose` 及系统原语（`network_http` MIME/multipart、`network_tls`、`network_cidr`、`filesystem_glob`/`walkDir`/`filesystem_mmap`、`terminal`、`ipc`）。严禁引入 OAuth2/OIDC 业务编排（P11）、严禁实现十进制超越函数、严禁新增任何三方库或 `_ext` 命名。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

批准以下四项架构决策并放行 `Plan0014` Wave 1C/1D 实施（号段表、限额与 6 维权限矩阵详见附录 A–C）：

1. **OFSTD 零新库增量（6 端 `supported`）**：
   - `numeric` `Decimal`：弃 `mpdecimal`，仿 `numeric_bigint_core.cpp` 零 STL 纯 C++ 自研有界十进制大数（`prec<=1024`/`exp<=999999`，超顶返 `-2`），覆盖四则/取模/比较/8 舍入/`quantize`/格式化，**不做超越函数**。
   - `collections`：直接增量既有 `collections`（不建新单元，守 40 KiB），补 `OrderedMap`/`OrderedSet`/`PriorityQueue`/`BitSet`（`<=67,108,864`）。
   - `text_utils`（`base: 50000`）：经新建 `cmake/ofsl-fmt.cmake`（`ofsl_fmt_header_only`，不定义 `fmt::fmt`）私有接入 `soci` `fmt v12.1.0` 或标准接口（禁动态格式串、宽 `<=4096`）、Myers `Diff`（`<=4 MiB`+取消）、`SemVer 2.0.0`、纯 `string[]` `ArgParser`（禁触 OS `argv`）。
   - 既有小增量：`text_codec` 补 `Base32`（同步 `crypto_otp`）与 Percent-Encoding；`binary` 补 `Varint`/`BitReader`/`BitWriter`；`time` 补 `addMonths`/`addYears`（月末/DST）与 ISO Duration。
2. **`ofsl_crypto` 增 `crypto_otp`/`crypto_jose`（零新库复用 Botan 3.7.1）**：同二进制新增 `crypto_otp`（`51000`，RFC 4226/6238）与 `crypto_jose`（`52000`，JWS 验签 + JWT Claims 时间窗），6 端 `supported`；永久禁 `alg: none`、显式算法白名单与密钥类型绑定、纯内存禁 `jku`/`x5u`、ECDSA P1363、常时间比对、严格 JSON、秘密 `Uint8Array`+`secure_zero`、无 OAuth2/OIDC。
3. **零 `_ext` 网络与文件系统原语**：`network_http` 补 MIME 白名单表 + 有界 `multipart/form-data`；`network_tls`/`network_cidr` 共享 `network: 3000`（`network_tls` 复用 `ofsl_awslc`/`RFC-0022`，`TLS>=1.2`/SAN/`STARTTLS`+IP pinning/3xx 复验）；`filesystem_glob`（`53000`，线性 `<=4 KiB`）；有界 `walkDir`（`maxDepth`/`maxEntries`/`O_NOFOLLOW`）落 `filesystem_meta.ofsl.ts`（因 `filesystem_io` 已 35.5 KB）；`filesystem_mmap`（`54000`，常规只读 `MAP_PRIVATE <=256 MiB`+`F_SEAL_SHRINK`/`SIGBUS`）。
4. **`terminal` 与 `@openfsn/ofsl-ipc`**：统一 `terminal`（`55000`，复用 `uv_tty_t`，禁 OSC 52/8+`secure_zero`）；独立包 `@openfsn/ofsl-ipc`（`ipc`/`ofsl_ipc`/`49000`，衔接/淘汰 `connectLocalProfile`），强制 P14 `requires`、对端认证（`SO_PEERCRED`/`LOCAL_PEERCRED`/`GetNamedPipeClientProcessId`）、Win `FIRST_PIPE_INSTANCE`+`PIPE_REJECT_REMOTE_CLIENTS`+独占 DACL、Unix UDS `0600`。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 方案 A：零新库自研有界 `Decimal` + 复用 `soci` `fmt` / Botan 3.7.1 / `aws-lc` / `libuv` 交付全量标准库与原语 | 是 | 100% 零新增三方库；代码风格与既有 `numeric_bigint_core.cpp` 一致；严格隔离安全边界与包体积 | `Decimal` 需自有编写四则/舍入/格式化测试矩阵且不覆盖十进制超越函数 | 完全满足 TS/Node.js 对齐与金融/通用场景需求，契合维护者方案 A 零新库拍板 |
| 方案 B：引入 `mpdecimal` 与独立 `fmt` 库 | 否 | 现成十进制超越函数与独立格式化目标 | 新增三方源码与 CMake `fmt::fmt` 符号冲突风险，违反方案 A 零新库原则 | 标准库不需要十进制超越函数且仓内已有 `soci` `fmt`，引入属过度设计 |
| 方案 C：将 `Ordered*`/`BitSet` 拆为独立新单元，或在 `crypto_jose` 中内置 OAuth2/OIDC 与 `jku` 远程拉取 | 否 | 表面功能更多 | 单元碎片化、引入 SSRF 攻击面且违反 P11 业务编排禁令 | 违背契约粒度与零信任安全红线 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

`v2.22` 全量标准库与系统原语零新增外部开源依赖，彻底杜绝 `fmt::fmt` ODR 冲突与新供应链维护成本；补齐金融高精度十进制、安全 JWT/OTP、线性 Glob、受控只读 `mmap`、安全终端与对端认证 IPC 等高频标准库刚需，同时严格守住 SSRF、`SIGBUS`、管道抢注与算法混淆等高危防线。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

自研 `Decimal` 的 8 种舍入模式与大指数乘法/除法若实现疏漏可能引入边界精度误差；`filesystem_mmap` 在并发截断下可能触发 `SIGBUS`/Win SEH 异常；`ofsl-ipc` 跨平台权限模型差异（Win DACL vs POSIX `SO_PEERCRED`）若校验不一致可能出现越权连接；`soci` 内置 `fmt` CMake 私有链接若作用域外泄会污染其他目标。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

Wave 1C 为自研 `Decimal` 编写基于 IEEE 754-2008 十进制测试向量的 8 种舍入、`quantize` 与 `prec=1024`/`exp=999999` 边界及 P5 六端同向量套件；`text_utils` 通过私有接口目标隔离 `soci` `fmt` 零导出符号；Wave 1D 为 `mmap` 实施 Linux `F_SEAL_SHRINK`/安全信号恢复与 Win SEH 截断负测，为 `ipc` 实施抢注/异 UID 拒连负测；Wave 2 跑全 `fmt`/`jose` 语料、并发压测、`Plan0049` 夹具负测与双端 ASan+UBSan。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc0058-zero-oss-ofstd-increments: 100%零新增三方库：放弃mpdecimal，仿numeric_bigint_core.cpp零STL纯C++自研有界Decimal(prec<=1024,exp<=999999，覆盖四则/取模/比较/8种舍入/quantize/格式化，不做超越函数)；既有collections直接增量OrderedMap/OrderedSet/PriorityQueue/BitSet(<=67108864)；新增text_utils(base=50000，经cmake/ofsl-fmt.cmake ofsl_fmt_header_only私有接入soci fmt v12.1.0不定义fmt::fmt，禁动态格式串宽<=4096、Diff<=4MiB、SemVer、纯string[] ArgParser)；补text_codec Base32+Percent、binary Varint+Bit*、time日历+ISO Duration; bind=feature/rfc0058-ofstd-decimal-and-core,feature/rfc0058-v222-security-and-p5-gate
- policy/rfc0058-crypto-otp-and-jose: ofsl_crypto同二进制新增crypto_otp(base=51000,RFC4226/6238,同步Base32)与crypto_jose(base=52000,JWS紧凑验签+JWT Claims显式时间窗)，复用Botan 3.7.1零新库；永久禁alg:none、强制显式算法白名单与密钥类型绑定、纯内存禁jku/x5u、ECDSA P1363定长、常时间比对、严格JSON、秘密Uint8Array+secure_zero、禁OAuth2/OIDC; bind=feature/rfc0058-crypto-otp-jose,feature/rfc0058-v222-security-and-p5-gate
- policy/rfc0058-net-fs-primitives: 零_ext交付：network_http补MIME查表白名单+有界multipart；新增network_tls与network_cidr共享network错误段base=3000(network_tls复用ofsl_awslc与RFC-0022，TLS>=1.2/SAN/STARTTLS+IP pinning/3xx复验)、filesystem_glob(base=53000线性<=4KiB)、walkDir落filesystem_meta.ofsl.ts(maxDepth/maxEntries/O_NOFOLLOW)、filesystem_mmap(base=54000，常规只读MAP_PRIVATE<=256MiB+F_SEAL_SHRINK/SIGBUS); bind=feature/rfc0058-net-fs-primitives,feature/rfc0058-v222-security-and-p5-gate
- policy/rfc0058-terminal-and-ipc: 统一命名terminal(base=55000，复用uv_tty_t，禁OSC 52/8且secure_zero)；新增@openfsn/ofsl-ipc(单元ipc，独立二进制ofsl_ipc，base=49000，衔接/淘汰connectLocalProfile)强制P14 requires、对端认证(SO_PEERCRED/LOCAL_PEERCRED/GetNamedPipeClientProcessId)、Win FIRST_PIPE_INSTANCE+PIPE_REJECT_REMOTE_CLIENTS+独占DACL、Unix UDS 0600; bind=feature/rfc0058-terminal-and-ipc,feature/rfc0058-v222-security-and-p5-gate

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted（v2.22 已全量实施落地并通过独立只读终审 VERDICT: PASS，100% 零新增外部开源库）

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

作为 `v2.22` 零新库 OFSTD 增量、`crypto_otp`/`crypto_jose` 与零 `_ext` 系统原语的已落地权威架构决策长期生效，承接 `v2.23`（`Plan0015`）演进与 `v2.25.0` 三端正式固定槽合龙。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

本 RFC 四项零新库决策已在 `Plan0014` `v2.22` 全量实施落地并获原独立只读审查官 `VERDICT: PASS`：维持仓内既有 22 个三方库零新增与零 `third_party/` 修改，完成 64 单元 / 841 方法 6 维全绿、G0 `sourceApprovalDigest` 重签（`30ea7655...`，`rowCount=617`）、Win/Web/WSL 14 profiles 编测、双端 ASan+UBSan 0 报告、三轨 13/13 Fuzz 与 `ci:fast` 31/31 PASS；全部 5 项关联 feature 已置 `done`。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1.0 | 2026-12-25 | `v2.22` 实施验收闭环：同步 `Plan0014` 方案 A 零新库全量交付、64 单元 / 841 方法 6 维全绿、G0 重签（`30ea7655...`, `rowCount=617`）、Win/Web/WSL 14 profiles、双端 ASan+UBSan 0 报告、三轨 13/13 Fuzz、`ci:fast` 31/31 与原独立只读审查官 `VERDICT: PASS`，5 项关联 feature 全部置 `done` 并登记 `test/rfc0058-v222-verified` `pass`。
- 1.0.0 | 2026-12-25 | 核心维护者正式批准 `RFC-0058`（`status: accepted`）：采纳方案 A 零新增三方库，放弃 `mpdecimal` 改用零 STL 纯 C++ 自研有界 `Decimal`，冻结 `collections`/`text_utils`/`text_codec`/`binary`/`time`、`ofsl_crypto` 下 `crypto_otp`/`crypto_jose` 与 `network_tls`/`network_cidr`/`filesystem_glob`/`filesystem_mmap`/`terminal`/`ipc` 的号段（`49000`–`55000` 与 `network: 3000`）、安全硬顶与 6 维/P14 合同。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc0058-ofstd-decimal-and-core: done: 落地零新库自研Decimal、既有collections增量、text_utils(base=50000,ofsl_fmt_header_only)、text_codec/binary/time增量; type=code; files=cpp/core/numeric/numeric_bigint_core.cpp,ofsl/registry/modules.json,ofsl/registry/errors.json; tests=scripts/ci/ofsl-ci.mjs
- feature/rfc0058-crypto-otp-jose: done: 在ofsl_crypto同二进制落地crypto_otp(base=51000)与crypto_jose(base=52000)，复用Botan 3.7.1零新库并落全套安全红线; type=code; files=ofsl/registry/modules.json,ofsl/registry/errors.json; tests=scripts/ci/ofsl-ci.mjs
- feature/rfc0058-net-fs-primitives: done: 落地network_http(MIME/multipart)、network_tls/cidr(共享3000)、filesystem_glob(53000)、filesystem_meta(walkDir)与filesystem_mmap(54000); type=code; files=ofsl/registry/modules.json,ofsl/registry/errors.json,cmake/ofsl-awslc.cmake; tests=scripts/ci/ofsl-ci.mjs
- feature/rfc0058-terminal-and-ipc: done: 落地terminal(55000,uv_tty_t)与独立包@openfsn/ofsl-ipc(ofsl_ipc,49000,对端认证+独占管道+UDS 0600); type=code; files=ofsl/registry/modules.json,ofsl/registry/errors.json,cmake/ofsl-libuv.cmake; tests=scripts/ci/ofsl-ci.mjs
- feature/rfc0058-v222-security-and-p5-gate: done: 完成Decimal/OTP/JOSE/原语P5同向量、fmt/jose双轨语料、Plan0049负测与Win/WSL ASan+UBSan零报告验收; type=code; files=tests/security/security-matrix.json; tests=scripts/ci/ofsl-ci.mjs

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0058-v222-verified: pass: Plan0014 v2.22 全量实施 RFC-0058 四项零新库标准库与系统原语决策并获原独立只读审查官 VERDICT PASS：交付零 STL 纯 C++ 自研 Decimal、collections(Ordered*/BitSet)、text_utils(50000, ofsl_fmt_header_only/Diff/SemVer/ArgParser)、text_codec/binary/time 增量、ofsl_crypto 下 crypto_otp(51000)/crypto_jose(52000, Botan 3.7.1)及零 _ext 系统原语(network_http MIME+multipart/network_tls+cidr 共享 3000/filesystem_glob 53000/walkDir/filesystem_mmap 54000/terminal 55000/ipc 49000)；实测 64 单元/841 方法 6 维全绿、G0 sourceApprovalDigest 重签(30ea7655..., rowCount=617)、Win/Web/WSL 14 profiles 编测、双端 ASan+UBSan 0 报告、三轨 13/13 Fuzz 与 ci:fast 31/31 PASS; tests=scripts/ci/ofsl-ci.mjs; covers=policy/rfc0058-zero-oss-ofstd-increments,policy/rfc0058-crypto-otp-and-jose,policy/rfc0058-net-fs-primitives,policy/rfc0058-terminal-and-ipc; reviewed=OFSL-independent-audit; datetime=2026-12-25T20:00:00+08:00
- test/rfc0058-accepted: pass: 核心维护者正式批准RFC-0058生效并采纳方案A零新增三方库：放弃mpdecimal改用零STL纯C++自研Decimal，锁定OFSTD增量、ofsl_crypto下crypto_otp/crypto_jose(Botan 3.7.1)及network_tls/cidr、filesystem_glob/walkDir/mmap、terminal、ofsl-ipc的49000-55000及network:3000号段与安全/P14/6维合同，放行Plan0014 Wave 1C/1D; covers=policy/rfc0058-zero-oss-ofstd-increments,policy/rfc0058-crypto-otp-and-jose,policy/rfc0058-net-fs-primitives,policy/rfc0058-terminal-and-ipc; reviewed=OFSL-maintainer; datetime=2026-12-25T07:00:00+08:00
- test/rfc0058-wave1-wave2-impl: pending: 待Wave 1C/1D/Wave 2实施后完成Decimal 8种舍入与P5同向量、crypto_otp RFC4226/6238与crypto_jose防alg:none/jku/x5u负测、mmap SIGBUS与ipc抢注/异UID负测、fmt/jose双轨语料及Win/WSL ASan+UBSan零报告验收; covers=policy/rfc0058-zero-oss-ofstd-increments,policy/rfc0058-crypto-otp-and-jose,policy/rfc0058-net-fs-primitives,policy/rfc0058-terminal-and-ipc; reviewed=OFSL-engineer; datetime=2026-12-25T06:55:00+08:00

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

- IEEE Std 754-2008（十进制算术舍入模式参考）与 Semantic Versioning 2.0.0
- RFC 4226（HOTP）、RFC 6238（TOTP）、RFC 4648（Base32）、RFC 3986（Percent-Encoding）、RFC 7515（JWS）、RFC 7519（JWT）与 RFC 7578（`multipart/form-data`）
- POSIX `mmap`/`F_SEAL_SHRINK`/`SO_PEERCRED` 与 Win32 Named Pipe `FILE_FLAG_FIRST_PIPE_INSTANCE`/`PIPE_REJECT_REMOTE_CLIENTS` 规范

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

- [Plan0011 总路线](../_cross-module/plan/0011-ofsl-v2-20-to-v2-25-master-roadmap-plan.md)
- [Plan0014 v2.22 开发方案](../_cross-module/plan/0014-ofsl-v2-22-async-model-and-stdlib-core-plan.md)
- [Spec0003 安全基线](../_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md)
- [Spec0004 威胁矩阵与修复目录](../_cross-module/spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md)
- [RFC-0022 TLS 凭据解析器](RFC-0022-network-tls-material-resolver.md)

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### unitAndErrorBaseAllocation [附录 A：v2.22 新增契约单元、二进制单元与错误号段表]

| 契约单元 | 所属包 | `binaryUnit` | 错误号段 `base` | 零新库依赖与复用途径 |
|---|---|---|---|---|
| `ipc` | `@openfsn/ofsl-ipc` | `ofsl_ipc`（独立二进制） | `49000` | OS 原生 Named Pipe / UDS / Shm + `ofsl_libuv` |
| `text_utils` | `@openfsn/ofsl-ofstd` 族 | `ofsl_text_utils` | `50000` | `cmake/ofsl-fmt.cmake`（`ofsl_fmt_header_only` 封装 `soci` `fmt v12.1.0`，不定义 `fmt::fmt`）+ 纯 C++ Myers Diff/SemVer/ArgParser |
| `crypto_otp` | `@openfsn/ofsl-crypto` | `ofsl_crypto`（同二进制） | `51000` | 复用 `ofsl_botan`（`Botan::HOTP`/`TOTP`） |
| `crypto_jose` | `@openfsn/ofsl-crypto` | `ofsl_crypto`（同二进制） | `52000` | 复用 `ofsl_botan` + `crypto_jwk_core` Base64Url + L0 严格 JSON |
| `filesystem_glob` | `@openfsn/ofsl-filesystem` 族 | `ofsl_filesystem` | `53000` | 线性状态机纯 C++（替代 `uri_glob`）；有界 `walkDir` 落 `filesystem_meta.ofsl.ts`（14.4 KB，避开 35.5 KB `filesystem_io`） |
| `filesystem_mmap` | `@openfsn/ofsl-filesystem` 族 | `ofsl_filesystem` | `54000` | OS 原生 `mmap`/`CreateFileMapping` |
| `terminal` | `@openfsn/ofsl-platform` 族 | `ofsl_terminal` | `55000` | 复用 `ofsl_libuv`（`uv_tty_t`） |
| `network_tls` | `@openfsn/ofsl-network` 族 | `ofsl_network_tls` | `3000`（共享 `network`） | 复用 `ofsl_awslc` + `RFC-0022` |
| `network_cidr` | `@openfsn/ofsl-network` 族 | `ofsl_network_cidr` | `3000`（共享 `network`） | 零 STL 纯 C++ 位运算 |

### decimalJoseAndLimits [附录 B：Decimal 边界、crypto_jose 安全红线与系统原语限额]

- **自研 `Decimal` 规格**：仿 `numeric_bigint_core.cpp` 纯 C++ 零 STL 实现，以有界十进制尾数与 32 位有符号指数表示；`bigDecimalMaxPrec = 1024`、`bigDecimalMaxExp = 999999`，超顶返 `OFSN_ERR_INVALID_ARG`；支持 `add`/`sub`/`mul`/`div`/`rem`/`compare`/`quantize`/`toString`/`parse` 与 8 种舍入模式（`HALF_EVEN`/`HALF_UP`/`HALF_DOWN`/`UP`/`DOWN`/`CEILING`/`FLOOR`/`HALF_ODD`）；明确不做十进制超越函数。
- **`crypto_jose` 与 `crypto_otp` 红线**：`crypto_jose` 永久拒绝 `alg: "none"`、缺失 `alg` 或未命中调用方显式算法白名单的令牌；强制公钥类型与算法族匹配（禁 RSA 公钥作 HMAC 密钥）；纯内存验签不解析不请求 `jku`/`x5u`；ECDSA 强制 IEEE P1363 定长；验签与 OTP 核验全用常时间 `ct_equal`；严格迭代 JSON 拒重复键与孤立代理项；所有密钥/口令参数仅收可清零 `Uint8Array`/`bytes` 并在返回/异常路径立即 `secure_zero`。
- **系统原语限额**：`textFormatMaxWidth = 4096`、`diffMaxInputBytes = 4 MiB`、`bitSetMaxBits = 67,108,864`、`globPatternMaxBytes = 4 KiB`、`mmapMaxBytes = 256 MiB`；`walkDir` 落 `filesystem_meta.ofsl.ts` 并强制 `maxDepth`/`maxEntries` + `O_NOFOLLOW`。

### sixDimAndP14Matrix [附录 C：6 维 @ofsl.target_support 与 P14 权限矩阵]

| 单元 / 能力域 | P14 `attributes.requires` | `web` 状态与诊断 | Native 5 端边界 |
|---|---|---|---|
| `numeric(Decimal)`、`collections` 增量、`text_utils`、`text_codec(Base32/Percent)`、`binary(Varint/Bit*)`、`time(日历/Duration)`、`crypto_otp`/`crypto_jose`、`network_cidr`、`filesystem_glob`/`walkDir`、`network_http(MIME/multipart)` | `[]`（`walkDir` 沿用 `filesystem.read`） | **`supported`** | 全 6 端 `supported`（P5 同向量；`walkDir` 落盘走受管 URI） |
| `network_tls`（裸 Socket TLS/STARTTLS） | `["network.connect"]`（私网另需 `network.private.connect`） | `unsupported`（`TS2684` + `-5`） | Win/Linux 必绿，强挂 IP pinning 与 3xx 复验 |
| `filesystem_mmap` | `["filesystem.read"]` | `unsupported`（`TS2684` + `-5`） | 仅常规文件 `PROT_READ` `MAP_PRIVATE` + 只读 `grant` + `SIGBUS`/SEH 保护 |
| `terminal` | `["terminal.io"]` | `unsupported`（`TS2684` + `-5`） | 禁 OSC 52/8；无头/非 TTY 降级显式返回状态 |
| `ipc`（`@openfsn/ofsl-ipc`） | `["ipc.connect"]` / `["ipc.listen"]` | `unsupported`（`TS2684` + `-5`） | iOS 标 `degraded`；Win 独占管道 + 拒远程；Unix UDS `0600` + 对端认证 |
