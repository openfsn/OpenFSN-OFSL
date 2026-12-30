---
id: ofsl-spec-0004-security-threat-matrix-and-fix-catalog
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: draft
module: _cross-module
version: "0.5.0"
datetime: "2026-12-22T13:50:00+08:00"
---

# title [OFSL 全谱系威胁负向验收矩阵、源码缺口清零与语料覆盖配套规格]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

承接 Spec0003 定义全谱系 SEC-01 至 SEC-36 威胁负向验收矩阵、版本映射、v2.20 G2 源码缺口清零清单 FIX-01 至 FIX-17 及全解析器语料覆盖与验收矩阵。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围与边界 |
| `requirements` | 需求定义 |
| `structuredRules` | 约束规则 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `appendix` | 附录（SEC-01~36、FIX-01~17、语料覆盖与验收矩阵） |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Spec0003 安全基线](0003-ofsl-security-hardening-and-limits-baseline.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

承载全谱系 `SEC-01`–`SEC-36` 威胁负向验收矩阵、`FIX-01`–`FIX-17` 存量源码缺口清零与全解析器语料覆盖。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

2026-12-25 维护者批准**方案 A（`v2.22`–`v2.25` 100% 零新增三方库，维持既有 22 库零新增、零改 `third_party/`、零公开开源符号，移原 13 组候选库、弃 RAR、核心仓移出重型媒体）**；`0.6.0` 同步该原则并标注媒体裁减项 N/A，保留勘误后 `FIX-01..17`，严控 ≤ 39 KB。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL Core/PAL/Runtime 研发人员、安全回归测试开发者、子代理与独立安全审计员。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 `SEC-01..36` 版本映射与负测、`FIX-01..17` 清零与语料矩阵；限额 SSOT 与 L0 原语见 [Spec0003](0003-ofsl-security-hardening-and-limits-baseline.md)。
## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

与 [Spec0003](0003-ofsl-security-hardening-and-limits-baseline.md) 构成 `v2.20`–`v2.25` 安全验收真源（`G1` 落 L0/限额、`G2` 清 `FIX-01..17`）；不覆盖业务层 IDOR/CSRF/验证码（P11）。

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [ ] `v2.20`：**G1** 前置落地限额生成链与 L0 原语骨架；**G2**（拆分完成后终态目录）一次清零 `FIX-01`–`FIX-17` 并落地通用双轨语料 runner 与 `SEC-01/02/04/06/07/08/10/12/14..16/18/20..27/32..34` 负向回归。
- [ ] `v2.21`：落地 `SEC-28/35/36`（`HW-L0`–`HW-L3` 硬件反 Hook、TPM 限流、`Plan0049` 硬件夹具负测）与 `smbios`/`edid` 语料覆盖。
- [ ] `v2.22`（方案 A 零新库）：落地 `SEC-03..05/13..15/18/30/31`（自研 TAR/ZIP 无 RAR、自研 `Decimal`、`mmap`/`ipc`/SSRF/流边界、`crypto_otp`/`jose` 禁 `alg:none`/白名单）与 `archive`/`fmt`/`jose` 语料。
- [ ] `v2.23`（方案 A 零新库）：落地 `SEC-04/09/11/13/14/18/36`（纯 C++ 自研 `format` 6 单元/零 `ICU4C` `intl`/`HW-L4`）与 `xml`/`html`/`toml`/`cbor`/`msgpack`/`intl` 语料覆盖。
- [ ] `v2.24`：落地 `SEC-05/09/28/29/31/35`（`clipboard_html`/`deeplink`、生物识别硬件私钥绑定、OPFS/移动沙箱负测；`picker/share/push` 已交 `OFSUI`）及语料。
- [ ] `v2.25`（方案 A 零新库，移出媒体）：落地 `SEC-15/17/28/35`（`cache`/`observability`）及 `RG-Tech`/`RG-Public` 全量 `SEC-01..36`（除移出核心仓的媒体子项标裁减/不适用外全绿）收口。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/sec-version-mapping-closure: SEC-01至SEC-36须按版本映射表落地并入tests/security/security-matrix.json，v2.25 RG-Tech/Public收口前除已移出核心仓的媒体子项标注裁减/不适用外须100%全绿; bind=feature/spec0004-catalog-doc,feature/sec-matrix-v220-to-v225,feature/fuzz-corpus-coverage
- policy/fix-17-accurate-remediation: FIX-01~17 须按勘误后源码位置(10 ABA/7 tombstone/13 JSON.parse/CMake硬化/G1 53单元重定位)、v2四件套/哈希页表及默认安全于 v2.20 G2 终态清零固化回归; bind=feature/fix-01-to-08-remediation,feature/fix-09-to-17-remediation
- policy/multi-parser-fuzz-corpus: 所有不可信输入解析器（含 Plan0016 的 clipboard_html 与 deeplink）必须建立 tests/fuzz/<parser>/corpus/ 语料并通过通用双轨（Native+WASM）语料 runner 回归，不崩不超限; bind=feature/fuzz-corpus-coverage,feature/sec-matrix-v220-to-v225
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/spec0004-catalog-doc: pending: Spec0004 v0.3.0 FIX-01~17勘误/53单元重定位/crypto_otp+jose与OFSUI边界; type=doc; files=docs/_cross-module/spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md; tests=docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md
- feature/fix-01-to-08-remediation: pending: v2.20 G2（拆分完成后终态目录）一次清零 FIX-01~08 源码缺口并补负测; type=code; files=cpp/runtime/ofsn_runtime.cpp,cpp/core/crypto/crypto_webcrypto_expansion_core.cpp,cpp/core/crypto/crypto_pkcs8_core.cpp; tests=scripts/ci/ofsl-ci.mjs
- feature/fix-09-to-17-remediation: pending: v2.20 G2（拆分完成后终态目录）一次清零 FIX-09~17 源码缺口并补负测; type=code; files=cpp/core/process/process_core.cpp,cpp/core/collections/collections_concurrent_core.cpp,cpp/core/compression/compression_codecs_core.cpp,cpp/pal/platform/linux/app_capabilities_linux.cpp; tests=scripts/ci/ofsl-ci.mjs
- feature/sec-matrix-v220-to-v225: pending: 跨 v2.20~v2.25 落地 SEC-01~36 全量负向验收与 security-matrix 门禁; type=code; files=docs/_cross-module/spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md; tests=scripts/ci/ofsl-ci.mjs
- feature/fuzz-corpus-coverage: pending: 落地全解析器 tests/fuzz/<parser>/corpus/ 语料与通用双轨 runner; type=config; files=tests/ofstd/fuzz/check-fuzz.mjs; tests=scripts/ci/ofsl-ci.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/spec0004-v060-scheme-a-zero-oss: pending: 0.6.0 同步2026-12-25方案A(100%零新增三方库，维持22库零新增、弃13组候选库/RAR、核心仓移出重型媒体)，更新v2.22-v2.25威胁与语料表并标媒体子项N/A、收紧单文件<=39KB，待逐版验收; covers=policy/sec-version-mapping-closure,policy/multi-parser-fuzz-corpus; reviewed=OFSL-maintainer; datetime=2026-12-25T07:00:00+08:00
- test/spec0004-v050-dependentloadflag-0xa00: pending: 0.5.0 依据 Windows 实测将 SEC-32/FIX-16 从 /DEPENDENTLOADFLAG:0x800 修订为 /DEPENDENTLOADFLAG:0xA00（阻断 CWD/PATH DLL 劫持并允许加载同级 OFSL 自研 DLL），待 G2 终态验收; covers=policy/sec-version-mapping-closure,policy/fix-17-accurate-remediation; reviewed=OFSL-engineer; datetime=2026-12-22T13:50:00+08:00
- test/spec0004-a2-fix15-option-a: pending: 核心维护者已拍板 FIX-15 采用方案 A（强化内置多级公共后缀与例外规则表 + list() 过滤 httpOnly，v2.20 100% 零新增外部库），待 G2 终态清零验收; covers=policy/sec-version-mapping-closure,policy/fix-17-accurate-remediation,policy/multi-parser-fuzz-corpus; reviewed=OFSL-maintainer; datetime=2026-12-21T12:30:00+08:00

### earlyDraftRecords [早期规划验收记录]
- test/spec0004-v030-fix-and-matrix-sync: pending: 0.3.0 逐项勘误FIX-01..17(10 ABA/7 tombstone/pre-lock/13 JSON.parse/CMake硬化/三端上限/G1 53单元重定位)、清app_capabilities/platform_stacktrace旧称并移除OFSUI Picker负测、补crypto_otp/jose白名单防线并控体积≤39.5KB,待推进; covers=policy/sec-version-mapping-closure,policy/fix-17-accurate-remediation,policy/multi-parser-fuzz-corpus; reviewed=OFSL-engineer; datetime=2026-12-21T02:30:00+08:00
- test/spec0004-v020-catalog-alignment: pending: 0.2.0 补全 FIX-03/04/06/11/12/14 源码位置与约束、SEC-04/14/15/18(v2.20) 与 SEC-32(v2.25) 版本标签及 versionToSecMap 对齐、纵深威胁与 G1/G2/RG-Tech/RG-Public 术语统一，待 v2.20 G1/G2 起逐版实施与验收; covers=policy/sec-version-mapping-closure,policy/fix-17-accurate-remediation,policy/multi-parser-fuzz-corpus; reviewed=OFSL-engineer; datetime=2026-12-21T01:25:00+08:00
- test/spec0004-initial-split: pending: 从 Spec0003 独立拆出 SEC-01~36（附版本精确映射）、FIX-01~17（完成全仓源码行号与行为纠偏）及全解析器语料覆盖表，待 v2.20 G1/G2 起逐版实施与验收; covers=policy/sec-version-mapping-closure,policy/fix-17-accurate-remediation,policy/multi-parser-fuzz-corpus; reviewed=OFSL-engineer; datetime=2026-12-20T23:59:00+08:00

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### versionToSecMap [1.0 版本→SEC-* 精确映射总表]

| 实施版本 | 承接 `SEC-*` 编号 | 关键覆盖焦点 |
|---|---|---|
| `v2.20` | `SEC-01/02/04/06/07/08/10/12/14..16/18/20..27/32..34` | **G1** L0 骨架 + **G2** `FIX-01`–`FIX-17` 清零、SQL/命令注入、CRLF/代理项、HTTP 走私/`HTTP/2`/`HTTP/3`、WS/Cookie PSL、压测炸弹、代际句柄 ABA、X.509/PKCS1v15、DLL 劫持、信号安全 |
| `v2.21` | `SEC-28/35/36` | `HW-L0`–`HW-L3` 硬件权限 `attributes.requires`、TPM 限流、反 Hook、内存清零与 `Plan0049` 硬件夹具负测 |
| `v2.22` | `SEC-03/04/05/13/14/15/18/30/31` | 零新库自研 `archive`(TAR/ZIP 无 RAR)/`Decimal`、`crypto_otp`/`jose`(禁 `alg:none`/白名单)、SSRF、IPC/`mmap`/原语 |
| `v2.23` | `SEC-04/09/11/13/14/18/36` | 纯 C++ 自研 `format` 6 单元(无 DTD XML/词法白名单 HTML/TOML/CBOR/MsgPack)防 XXE/mXSS/炸弹、零 `ICU4C` `intl`、`HW-L4` 防伪 |
| `v2.24` | `SEC-05/09/28/29/31/35` | 纯 C++ Layer 0 `clipboard_html`、`deeplink` 白名单、生物识别私钥、OPFS/沙箱(`picker/share/push` 交 `OFSUI`) |
| `v2.25` | `SEC-15/17/28/35` + 全量 `SEC-01..36` 适用项收口 | 移出重型媒体(媒体子项标裁减/N/A)；收口 `cache`/`observability` 与干净 `HEAD` 三端 `--mode release` 封版 `2.25.0` `RG-Tech` |

### secDomain1a [2.1 威胁矩阵 SEC-01~SEC-06（注入 / 越界 / 协议走私）]

| 编号 | 版本 | 威胁名 | 模块 | 强制防线规则 | 必写负向测试用例与预期拒绝 |
|---|---|---|---|---|---|
| `SEC-01` | `v2.20` | SQL/DDL 注入 | `database` | 参数化绑定，`sqlIdentMaxLen`(64)禁拼接；SQLite Authorizer 已禁扩展/ATTACH/PRAGMA，补 `LIKE` 限长与 `parenDepth<=64` | `' OR 1=1;--`、嵌套超64、超长`LIKE`均拒 |
| `SEC-02` | `v2.20` | 命令/环境注入 | `process` | 禁 shell 拼接（直传 `argv`；Win `CreateProcessW` 按 `CommandLineToArgvW` 逆规则转义）；环境变量白名单，禁危险加载变量 | 注入 `PATH`/`LD_PRELOAD`/`DYLD_*`/`LD_AUDIT`/`NODE_OPTIONS`/`OPENSSL_CONF` 等与 `&& id` 拒；尾部 `\`/`"` 转义无注入 |
| `SEC-03` | `v2.22` | 路径穿越/Zip-Slip/保留名 | `uri`/`filesystem`/`archive` | L0 规范化拦 `..`、绝对路径、symlink 逃逸及 Windows 保留名 | `../../etc/passwd`、`../x`、`CON.txt`、`foo.` 均拒 |
| `SEC-04` | `v2.20/22/23` | CRLF/日志/ANSI/代理项 | `network_*`/`logger`/`observability` | 头/日志/堆栈剥离 `CR`/`LF`/ANSI；CSV 公式转义；跨 C++/JS 边界拒孤立 UTF-16 代理项 | 头含`CRLF`、日志`[31m`净化；`0xD800`拒 |
| `SEC-05` | `v2.22/24` | SSRF/DNS Rebinding | `network_{http,ws}`/`app_shell` | 二进制 `in_addr`/`in6_addr` 归一；MiniApp 恒拦、可信宿主默认拦私网/回环/链路本地/云元数据(`169.254.169.254`/`fd00:ec2::254`)/`0.0.0.0/8`/NAT64/6to4/Teredo；限 `http/https/ws/wss` 并检建连 IP | 保留 IP/八进制/NAT64/未授权均拒；授权 `127.0.0.1/32` 过 |
| `SEC-06` | `v2.20` | HTTP 请求走私 | `network_http`/`network_server` | 拒收 `CL+TE` 冲突、重复 `Content-Length`、非法 chunk 与畸形请求行 | `CL+TE` 双头与畸形 chunk 返 `400` 并断连 |

### secDomain1b [2.2 威胁矩阵 SEC-07~SEC-12（WS / Cookie / XML / JSON / Unicode / JS）]

| 编号 | 版本 | 威胁名 | 模块 | 强制防线规则 | 必写负向测试用例与预期拒绝 |
|---|---|---|---|---|---|
| `SEC-07` | `v2.20` | WebSocket CSWSH/0 字节分片 | `network_websocket`/`network_server` | 携 `Origin` 必命中 `allowedOrigins`（默认监听主机）；无 `Origin` 原生放行，`requireOrigin=true` 拒；限 `wsMaxFrameBytes` 与 `1024` 分片 | 跨站 `Origin` 拒 `403`；无 `Origin` 原生过、`requireOrigin=true` 拒；1025 个 0 字节分片断连 |
| `SEC-08` | `v2.20` | Cookie PSL/HttpOnly | `network_http` | **方案 A 锁定**：强化内置多级公共后缀与例外规则表（`v2.20` 零新库）；`list()` 过滤 `httpOnly` | `Domain=co.uk`拒；`list()`无`HttpOnly` |
| `SEC-09` | `v2.23/24` | XXE/mXSS/格式串/危险 Scheme | `format`/`text_utils`/`clipboard`/`app_deeplink` | 自研 XML 禁 DTD/外部实体；纯 C++ Layer 0 HTML 白名单清洗；`ofsl_fmt_header_only` 禁动态格式串；`deeplink` 拒 `javascript:/data:/file:/ms-msdt:` | `<!ENTITY xxe SYSTEM "file://">`、`%s%n`、`onload=`、`javascript:` 拒/剥离 |
| `SEC-10` | `v2.20` | JSON 重复键/深度差异 | `collections`/`json`/`ofsl-runtime` | C++ 与 JS Runtime 确定性处理重复键并按作用域配置上限；`v2.22` `crypto_jose` 复用严格迭代 JSON | `{"role":"user","role":"admin"}`两端一致 |
| `SEC-11` | `v2.23` | Unicode Overlong/BiDi/NFKC | `memory`/`uri`/`filesystem`/`intl` | 拒非最短 UTF-8；滤 BiDi；先归一再鉴权 | `0xC0 0xAF`、`U+202E`、全角 `．．/` 拦截 |
| `SEC-12` | `v2.20` | JS 原型污染 | `ofsl-runtime`/TS SDK | 屏蔽 `__proto__`/`constructor`/`prototype` | `{"__proto__":{"polluted":1}}` 不污染原型 |

### secDomain2 [2.3 威胁矩阵 SEC-13~SEC-17（资源耗尽与算法复杂度 DoS）]

| 编号 | 版本 | 威胁名 | 模块 | 强制防线规则 | 必写负向测试用例与预期拒绝 |
|---|---|---|---|---|---|
| `SEC-13` | `v2.22/23` | 深度与 ZIP/路径异常 | 全解析器/`database`/`archive`/`filesystem` | 守 `structuredMaxDepth`(64/256)、`sqlMaxParenDepth`、`httpMaxHeaderCount`；验 ZIP Local-CD 一致性并拦 `C:relative`/`\\?\` | 257 层 JSON、65 层 XML/SQL、129 头、Local-CD 不符与 `C:rel`/`\\?\` 均拒 |
| `SEC-14` | `v2.20/22/23` | 压缩/归档放大炸弹(媒体 N/A) | `compression`/`archive` | 绝对字节上限 + 输出 > `1 MiB` 后判 `100:1`（硬顶 `10000:1`）；`zstd` 默认 `24`/硬顶 `27`（`media_*` 已移出核心仓标 N/A） | gzip/deflate/zlib/zstd/自研 Zip·Tar 炸弹中止；`zstd` 默认拒 27 |
| `SEC-15` | `v2.20/22/25` | 算法复杂度 DoS | `regexp`/`glob`/`numeric`/`text_utils`/`crypto`/`metrics` | 线性引擎；`BigDecimal`/`BitSet`/`Diff`/`KDF`/`TPM`/`Metrics` 强硬顶 | `(a+)+$`、`BitSet(67108865)`、`PBKDF2(2000001)` 即时拒 |
| `SEC-16` | `v2.20` | 慢速与协议洪泛 | `network_server`/`network_quic` | 头读写超时；`HTTP/2` `h2MaxRstPerWindow` 与单请求 `CONTINUATION` 帧上限；QUIC `3x` + Retry | Slowloris 超时断连；101 帧 `RST_STREAM` 或超限 `CONTINUATION` 帧触发 `GOAWAY`/断连 |
| `SEC-17` | `v2.25` | 句柄/连接/缓存耗尽 | `runtime`/`network_server`/`cache` | `handlesPerInstanceMax` 分层配额（OS/I/O 1024/4096；内存值 65,536/262,144）、`serverMaxSessions`、`cacheMaxEntries/Bytes` 强限 | 超限申请返回 `OFSN_ERR_RESOURCE_EXHAUSTED` |

### secDomain3 [2.4 威胁矩阵 SEC-18~SEC-23（原生内存安全与 WASM ABI）]

| 编号 | 版本 | 威胁名 | 模块 | 强制防线规则 | 必写负向测试用例与预期拒绝 |
|---|---|---|---|---|---|
| `SEC-18` | `v2.20/22/23` | 原生解析器内存破坏 | C++ Core / 自研解析器 | 禁不安全 C 字符串；全用 `span`/长度校验 + Release 必过 Win/WSL 自带 ASan/UBSan + 通用双轨语料 runner | 语料跑畸形报文/归档/XML/CBOR 0 crash、不超限、按合同拒 |
| `SEC-19` | `v2.20/25` | 32 位整数溢出回绕(像素 N/A) | `runtime`/`collections` | `wasm32` 与 Native 用 `uint64_t` `checked_mul_size` 检 `count*elem`（`media_image` 像素子项已移出核心仓标 N/A） | `0x40000001*4`、`0x10000*0x10000` 溢出前拒 |
| `SEC-20` | `v2.20` | UAF / Double-Free | `runtime`/`execution`/`database`/`filesystem` | `dispose()` 幂等置空；回调/游标先 `ownerCleanup` 排空 `busy`；`ValueLease` 先加锁再检 `owner`；并发压测+生命周期回归 | 重复 `dispose()`、`ValueLease`/游标并发析构 0 UAF（ASan 验） |
| `SEC-21` | `v2.20` | 句柄地址复用 ABA | `runtime`/所有句柄表 | 统一迁至 L0 分层代际句柄（`slotBits` 14–16 位 + 退役 + companion）；淘汰 `owner.registry` tombstone | `close(h)` 后复用旧 `h` 报错；`wasm32` 跨槽轮转与退役边界压测不撞不漏 |
| `SEC-22` | `v2.20` | 未初始化填充字节泄漏 | C ABI / IPC / 序列化 | 跨界结构体 `memset(0)` 或逐字段赋值，禁直接写 raw stack bytes | 字节检查跨界返回结构体填充字节全 `0` |
| `SEC-23` | `v2.20` | WASM 越界与 ABI 伪造 | `ofsl-runtime`/`memoryArena` | 检 `ptr/len` 落线性内存无回绕；`memoryArena` 失败 fail-closed 抛错 | `ptr=0xFFFFFFFF,len=64` 或超 `MAXIMUM_MEMORY` 拒 |

### secDomain4 [2.5 威胁矩阵 SEC-24~SEC-27（密码实现与 TLS 链路安全）]

| 编号 | 版本 | 威胁名 | 模块 | 强制防线规则 | 必写负向测试用例与预期拒绝 |
|---|---|---|---|---|---|
| `SEC-24` | `v2.20` | TLS 明文退化 Fail-Open | `database`(MariaDB)/`network_*` | 默认 `verify-full`（系统信任库）；未显式授权明文失败退出 | 无效证书或服务端降级明文拒建连 |
| `SEC-25` | `v2.20` | X.509 用途与吊销 | `crypto` | `usage` 必填，`tlsServer` 必传 hostname；吊销仅用传入 CRL/OCSP（不联网），`requireRevocationInfo=true` 缺时拒 | CA 冒充/空 hostname/CRL 命中/缺吊销信息均拒 |
| `SEC-26` | `v2.20` | 时序侧信道/Bleichenbacher | `crypto` | 常时间比对（含 `v2.22` `crypto_otp`/`jose`）；PKCS1v15 传 `expectedPlaintextBytes` 用 `decrypt_or_random` 隐式拒 | 非法填充与合法密文无分支时序可区分 |
| `SEC-27` | `v2.20` | 随机数/Nonce/KDF/JOSE | `crypto` | CSPRNG；无状态 AEAD 随机 Nonce、流式防重用；KDF 顶 `2M`；密钥禁 `string`；`crypto_jose` 禁 `alg:none`/`jku`/`x5u` 显式白名单 | `pbkdf2=2M+1`返`-2`、`alg:none`与`string`拒 |

### secDomain5 [2.6 威胁矩阵 SEC-28~SEC-31（权限 / 生物识别 / IPC / 文件系统）]

| 编号 | 版本 | 威胁名 | 模块 | 强制防线规则 | 必写负向测试用例与预期拒绝 |
|---|---|---|---|---|---|
| `SEC-28` | `v2.21/24/25` | 提权/沙箱逃逸/缓存投毒 | `ofsn_context`/`cache`/PAL | 守 P14，不可伪造 `context`；缓存键含租户/权限域前缀 | 缺 `requires` 拒；跨 Context 缓存未命中 |
| `SEC-29` | `v2.24` | 生物识别与 Deeplink | `secret_store`/`app_shell` | 原子绑硬件私钥签名，禁布尔假成功/弱 PIN；`app_deeplink` 拒 `javascript:/data:/file:/ms-msdt:`（`picker` 交 `OFSUI`） | 无硬件签名/降级PIN/危险Scheme均拒 |
| `SEC-30` | `v2.22` | IPC 管道抢注与窃听 | `ipc` | Win `FILE_FLAG_FIRST_PIPE_INSTANCE`+独占 DACL；Unix `SO_PEERCRED` | 抢注同名管道或异 UID 连接均拒 |
| `SEC-31` | `v2.22/24` | TOCTOU 与 `mmap` `SIGBUS` | `filesystem`/`mmap` | 已开 `fd`/`HANDLE` `fstat`/`O_NOFOLLOW`；只读私有映射捕获截断 | 开后换软链拒；并发截断不崩返错 |

### secDomain6 [2.7 威胁矩阵 SEC-32~SEC-36（动态库 / 信号 / 凭据 / 硬件证明）]

| 编号 | 版本 | 威胁名 | 模块 | 强制防线规则 | 必写负向测试用例与预期拒绝 |
|---|---|---|---|---|---|
| `SEC-32` | `v2.20` | DLL/共享库劫持(音频 N/A) | `cmake`/PAL | 禁调全局 DLL API；Win `/DEPENDENTLOADFLAG:0xA00`（阻断 CWD/`PATH` 并允许同级 OFSL DLL）+ `libmariadb` `/DELAYLOAD` 绝对路径；Linux 版本化 SONAME + `DT_RUNPATH`（`media_audio_io` 移出标 N/A） | CWD/`PATH` 伪造 DLL/`so` 不加载且同级 OFSL DLL 正常启动 |
| `SEC-33` | `v2.20` | 临时文件与 FD 泄漏 | `filesystem`/`process` | Win `mkdtemp` 设 Protected DACL；POSIX `0700`/`O_CLOEXEC`；子进程仅显式 FD | 临时目录他用户无权；`/proc/self/fd` 无泄露 |
| `SEC-34` | `v2.20` | 异步信号安全（`SignalWatch`） | `platform`/`execution` | 处理器仅写 async-signal-safe 自管道/原子量；配对注销恢复旧 handler | 高频信号无锁/alloc 死锁，析构恢复 |
| `SEC-35` | `v2.21/24/25` | 凭据/堆栈泄漏(EXIF N/A) | `crypto`/`logger`/`observability`/`cache` | `secure_zero` 清密钥（含 `crypto_pqc`/`cache`）；禁 `string` 传密；日志/堆栈脱敏（`media_image` EXIF 移出标 N/A） | 释放全零、`string`拒、`token=`遮蔽 |
| `SEC-36` | `v2.21/23` | 设备伪造/Hook/重放/降级 | `device_identity`/`hardware`/`network_*` | `HW-L0`–`HW-L4` 硬件背书+原生采集防 Hook；`HW-L4` 强制硬件根 CA 锚点+不可导出证明+防中继代签，WSL2/HVCI 物理机不误判 VM；单调时钟+服务端 nonce 防重放 | 伪造 WMI、回拨时钟、重放/中继代签旧证明、缺根 CA 均拒；WSL2/HVCI 物理机识别正常 |

### fixHighA [3.1a 源码缺口清零清单：高危 FIX-01~FIX-03（v2.20 G2 终态目录清零）]

| 编号 | 源码路径与行号 | 缺陷事实（含审计纠偏） | 最小修复要求 | 必补回归用例 |
|---|---|---|---|---|
| `FIX-01` | `network_tls_helpers.cpp`, `network_{http,websocket,tcp}_provider.{hpp,cpp}`, `network_quic_{provider.hpp,connection.cpp,native.inc}`, 4 份 `.ofsl.ts` | PAL 已拦保留 IP/`sockaddr`，缺口为默认关闭(`rejectPrivateIp=false`)及 TCP/QUIC/4 `.ofsl.ts` 未对齐 | 接默认安全分档(MiniApp 恒拦;可信宿主显式授权)，对齐 TCP/QUIC/4 `.ofsl.ts` 及全仓回环测试授权 | 默认`127.0.0.1`/`NAT64`/八进制拒；授权过 |
| `FIX-02` | `cpp/core/database/database_mariadb_tls_factory.cpp:462-464, 526-535` | MariaDB TLS 失败静默退化明文 | 默认 `verify-full`（系统信任库）；本地 D05 测试服务须显式配置 | 缺省连无 TLS 端失败；回环显式 `disabled` 通过 |
| `FIX-03` | `crypto_kdf.cpp:83,105`, `crypto_webcrypto_expansion_core.cpp:319-375(含350-352 scrypt)`, `crypto_pkcs8_core.cpp:205-207,241-271(含266 scrypt)` | `crypto_pkcs8:205-207` 及 `266`/`webcrypto:350-352` `scrypt` 误返 `-6`；`crypto_kdf:83,105` `pbkdf2`/`argon2id` 缺上界(无 `scrypt`) | 对齐 `Spec0003`(`storage 100k`/`pkcs8 50k`/顶 `2M`；Argon2id `65536K/64/8`；scrypt `r<=16,p<=8,64M`)，超硬顶统一返 `-2` | 超 `2M`/Argon2id/scrypt 均返 `-2`；`iter=1` 过 |

### fixHighB [3.1b 源码缺口清零清单：高危 FIX-04~FIX-05（v2.20 G2 终态目录清零）]

| 编号 | 源码路径与行号 | 缺陷事实（含审计纠偏） | 最小修复要求 | 必补回归用例 |
|---|---|---|---|---|
| `FIX-04` | `cpp/runtime/ofsn_{runtime.cpp:46-201,allocator_storage.hpp:27-28,alloc.h}`, `cpp/core/regexp/regexp_budget_callbacks.cpp` | `ofsn_alloc` 无上限/`O(N^2)`/`wasm32` 溢出；`ofsn_alloc.h` 漏曝四件套声明、`regexp_budget_callbacks` 配额未对齐 | 共享 `RuntimeAllocator`、`ofsn_alloc.h` 曝四件套声明+对齐 `regexp`、指针哈希/页表(禁 `ptr-Header`) | 超`256M/1G`、`0x40000001*4`、野指针安全拒 |
| `FIX-05` | `cpp/pal/network/network_unified_server_http1_ws.cpp:354-366, 586-604`, `network_unified_server_h3.cpp:783-856` | WS 缺 Origin/分片限 + `HTTP/3` 漏 Retry | WS 按 Origin 规则并限 `1024` 分片；`HTTP/3` 默认 Retry | 跨站 `Origin` 拒、无 `Origin` 原生过、`requireOrigin=true` 拒、`HTTP/3` Retry 拦截 |

### fixMediumA1 [3.2a 源码缺口清零清单：中危 FIX-06（v2.20 G2 终态目录清零）]

| 编号 | 源码路径与行号 | 缺陷事实 | 最小修复要求 | 必补回归用例 |
|---|---|---|---|---|
| `FIX-06` | `ofsn_context.cpp:386`, `execution_timer.cpp:111`, `filesystem_phase3_core.cpp:523`, `filesystem_ext_core.cpp:42`(G1拆`filesystem_{lock,acl}`), `filesystem_generated_core_anchor.cpp:54`, `database_batch_cursor.cpp:640`, `regexp_core.cpp:38`, `config_core.cpp:355`, `network_{tcp,http,server,udp,websocket,quic}`, `language`, `atomic/memory/deterministic_random/id_snowflake/storage/execution/synchronization(_resource_lifecycle.h:269)` | **10 模块裸指针 ABA**(补 `network_{udp,websocket,quic,http CookieJar}`/`language` 5 处)；**7 处 `tombstone`**(补 `synchronization_resource_lifecycle.h:269`)；**pre-lock 解引用**(`memory` `BufferLease`/`atomic` `ValueLease`/`deterministic_random` `EngineLease` 及 3 处 `*Destroy`)；游标未排空 | 迁 L0 分层代际句柄(`slotBits` 14–16)；7 处清 `tombstone`；全部 Lease/`*Destroy` 先加锁再检 `owner`；游标清 `busy` | 旧句柄报错、`wasm32`轮转压测、7表不泄、并发0 UAF |

### fixMediumA2 [3.2b 源码缺口清零清单：中危 FIX-07~FIX-08（v2.20 G2 终态目录清零）]

| 编号 | 源码路径与行号 | 缺陷事实 | 最小修复要求 | 必补回归用例 |
|---|---|---|---|---|
| `FIX-07` | `crypto_ext_x509.cpp:475-488`(G1后迁`crypto_x509`), `crypto_asymmetric.cpp:216-229` | X.509 `UNSPECIFIED`/吊销盲区 + PKCS1v15 未 `decrypt_or_random` | 按 `SEC-25`/`SEC-26`（公开 API 增 `usage`/`expectedPlaintextBytes`，未发布直接改并同步 P5 与 SDK） | CA冒充/缺hostname/CRL拒；PKCS1v15无oracle |
| `FIX-08` | `cpp/pal/filesystem/filesystem_provider.cpp:211-239`, `cpp/pal/filesystem/filesystem_windows_phase3.inc:459-461` | 漏查 Windows 保留名 + `mkdtemp` 无 Protected DACL | 接 L0 保留名校验；`mkdtemp` 设仅当前用户 Protected DACL | `CON`/`NUL`/`LPT1.txt` 拒；核临时目录 ACL |

### fixMediumB [3.3 源码缺口清零清单：中危 FIX-09~FIX-11（v2.20 G2 终态目录清零）]

| 编号 | 源码路径与行号 | 缺陷事实 | 最小修复要求 | 必补回归用例 |
|---|---|---|---|---|
| `FIX-09` | `cpp/pal/network/network_server_provider.hpp:182-193`, `network_unified_server_h2.cpp:391-411`, `network_unified_server_provider.cpp:702` | Server 缺头数限、`HTTP/2` 缺 RST/`CONTINUATION` 限流、`backlog` 夹紧逻辑缺陷 | 强制限 `httpMaxHeaderCount(128)`、`h2MaxRstPerWindow` 与单请求 `CONTINUATION` 帧上限；`backlog` 夹紧严禁覆写 `limits.maxSessions` | 129 头拒、101 RST 或超限 `CONTINUATION` 断连、超 `backlog` 拒且 `maxSessions` 不突破 |
| `FIX-10` | `database_sql.cpp`, `database_filter_sql.cpp:33-42,505,546-555`, `database_mariadb_native.cpp:26-35` | SQLite Authorizer 已禁 ATTACH/PRAGMA/load_extension；缺口为 `SQLITE_LIMIT_LIKE_PATTERN_LENGTH`、MariaDB `LIKE`、`parenDepth` 与 `sqlIdentMaxLen=64` | 接 `SQLITE_LIMIT_LIKE_PATTERN_LENGTH`、MariaDB `LIKE` 限通配符、`parenDepth<=64` 及两处 `sqlIdentMaxLen=64` | 65层嵌套、`ATTACH`、超长`LIKE`/65字符标识符拒 |
| `FIX-11` | `cpp/core/process/process_core.cpp:219-229`, `cpp/pal/process/windows/process_windows.cpp:36-47` | Win `process_windows` `appendQuoted()` 已按 `CommandLineToArgvW` 逆规则转义(缺单测)；缺口在 `process_core:219-229` 环境变量黑名单 | `process_core` 改白名单阻断 `PATH`/`LD_PRELOAD`/`DYLD_*`/`LD_AUDIT`/`NODE_OPTIONS`/`OPENSSL_CONF` 等；为 `appendQuoted()` 补回归单测 | 危险环境变量剥离/拒；尾部`\`/`"`单测过 |

### fixMediumC [3.4 源码缺口清零清单：中危 FIX-12~FIX-14（v2.20 G2 终态目录清零）]

| 编号 | 源码路径与行号 | 缺陷事实（含审计纠偏） | 最小修复要求 | 必补回归用例 |
|---|---|---|---|---|
| `FIX-12` | `collections_{core:211,concurrent_core:225,generated_core_anchor.cpp}`, `compression_{codecs_core:65,core:355,591}`, `crypto_ext_stream.cpp`(G1后`crypto_stream`) | 容器及 `collections_generated_core_anchor`/`crypto_stream` 句柄缺分层 `handlesPerInstanceMax` 与代际；`compression` 解压缺膨胀比且 `zstd` 冲突 | G2 终态补分层句柄与代际；`compression_*` 接 `compressMaxRatio`；`zstd` 对齐默认 `24`/硬顶 `27` | 超分层句柄拒；`gzip/zlib/zstd` 炸弹与 27/28 门禁过 |
| `FIX-13` | `crypto_{asymmetric:176,symmetric:147}`, `crypto_ext_pqc.cpp:69-72,102-104`(G1后`crypto_pqc`), `logger_core.cpp:105`, `ofsn_debug.cpp:309,375` | 基础 `crypto` 与 `crypto_pqc` 私钥/共享密钥未清零 + `observability`/`logger` 未滤 ANSI/CRLF 或脱敏 | 全量调 `secure_zero`（含 `crypto_pqc`）；`logger`/`observability` 接字符净化与双向脱敏 | 析构全零（含 PQC）；ANSI/CRLF/`secret=` 净化 |
| `FIX-14` | `packages/ofsl-runtime/src/{index.ts(2处),browser-network-{http.ts,websocket.ts:503,server.ts:582,704},browserFilesystemAuthorization.ts,browserNetworkPermissions.ts,browserPlatformProvider.ts,databaseWebLocks.ts,diagnosticBus.ts(2处)}`, `ofsl-network-gateway/src/websocket-server.ts:158` | **13 处 JS 裸 `JSON.parse` / 10 文件**（`index.ts` 与 `diagnosticBus.ts` 各 2 处，行号勘误 `server.ts:704`/`ws.ts:503`） | 全部 13 处统一改用按作用域配置的严格 JSON 解析器校验重复键、深度并拒孤立 UTF-16 代理项 | 重复键/超深/孤立代理项 JSON 两端一致 |

### fixLow [3.5 源码缺口清零清单：低危 FIX-15~FIX-17（v2.20 G2 终态目录清零）]

| 编号 | 源码路径与行号 | 缺陷事实（含审计纠偏） | 最小修复要求 | 必补回归用例 |
|---|---|---|---|---|
| `FIX-15` | `cpp/pal/network/network_http_cookie_support.hpp:73-126`, `network_http_cookie_jar.inc:247-251` | 已有 2-label 启发式表，缺多级公共后缀/例外规则覆盖 + `list()` 漏隐 `httpOnly` | **方案 A 锁定**：强化 `network_http_cookie_support.hpp` 内置多级公共后缀与例外规则表（零新增外部库）；`list()` 过滤 `httpOnly` | `Domain=com.cn`拒；`list()`无`httpOnly` |
| `FIX-16` | `cpp/pal/platform/linux/app_capabilities_linux.cpp:494,531`, `cmake/ofsl-native-plan.cmake:631-642`, `CMakeLists.txt` | Linux 已用版本化 SONAME；Win 缺 DLL 搜索硬化；CMake 缺 `Spec0003 §4.1` 硬化旗标 | Linux 核 `DT_RUNPATH`；Win `/DEPENDENTLOADFLAG:0xA00`（阻 CWD/`PATH` 允同级 OFSL DLL）+`/DELAYLOAD`；补 `/GS /guard:cf /sdl` 与 `-fstack-protector-strong -D_FORTIFY_SOURCE=2 -Wl,-z,relro,-z,now` | CWD/`PATH` 伪造不加载且同级 OFSL DLL 正常启动；硬化旗标生效 |
| `FIX-17` | `filesystem_provider_{windows:381,linux:533,wasm:304}`, `filesystem_core.cpp:234-260`, `memoryArena.ts:146` | Win/Linux/WASM 及 `filesystem_core` 单次同步/异步传输上限未对齐 `64 MiB`；`memoryArena` 未 fail-closed | 三端 PAL 与 `filesystem_core` 统一 `fileSingleIoMaxBytes(64 MiB)`；`memoryArena` 失败立即抛错 | 三端 `64 MiB + 1` 拒；OOM 不降级空视图 |

> **G2 落位**：`G1` 落限额与 L0 骨架；`G2` 终态目录一次清零 `FIX-01`–`FIX-17`。

### fuzzCorpusTable [4.0 全解析器随仓变异语料覆盖表与验收矩阵]

| 解析器 / 目标 (`tests/fuzz/<parser>/corpus/`) | 首投版本 | 单次输入字节预算 | 目标新建测试/运行器与可执行验收命令 |
|---|---|---|---|
| `json`、`uri`、`regexp`、`compression`、`http`、`quic`、`x509`、`sql` | `v2.20` | `16 MiB`（`compression` 含 20 MiB 炸弹） | **G2** 扩写通用双轨 runner（替代仅 `ofstd` 256B 的 `tests/ofstd/fuzz/check-fuzz.mjs`）：`npm run check:security-limits`、`npm run check:security-matrix`、`npm run ci:fast` |
| `smbios`、`edid` | `v2.21` | `1 MiB` | `tests/hardware/` 语料与 `Plan0049` 硬件夹具负测；Win/WSL 自带 ASan+UBSan 零报告 |
| `archive`、`fmt`、`jose` | `v2.22` | `16 MiB`（炸弹 `<=100:1`） | `tests/archive/`、`tests/text_utils/`、`tests/crypto/` 随仓语料 + `Plan0049` 回归 |
| `xml`、`html`、`toml`、`cbor`、`msgpack`、`intl`（零新库自研） | `v2.23` | `16 MiB` | `tests/format/`、`tests/intl/` 双轨语料回归 + `HW-L4` 证明防重放 |
| `clipboard_html`、`deeplink` | `v2.24` | `4 MiB` / `64 KiB` | `tests/app_shell/` mXSS 剥离与 SSRF/Scheme 负测 + `Plan0049` OPFS/移动沙箱回归（不含已移交 `OFSUI` 的 Picker） |
| `media_image`/`media_audio`（**已移出核心仓 N/A**） | `v2.25` 裁减 | N/A | 2026-12-25 决议移出重型媒体；`v2.25` 跑 `tests/cache/`+`tests/observability/`+`npm run ci`+三端 `check:release`（`RG-Tech`） |

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

规范草案（`0.6.0`，严格 ≤ 39 KB，已同步方案 A 零新增三方库），作为 [Spec0003](0003-ofsl-security-hardening-and-limits-baseline.md) 配套规格。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

在方案 A 全程 100% 零新增三方库原则下，按版本映射表逐版验收 `SEC-01`–`SEC-36`（除移出核心仓的媒体子项标 N/A 外全绿）。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

`0.6.0` 同步 2026-12-25 方案 A（维持 22 库零新增、移除 13 组候选库、弃 RAR、核心仓移出重型媒体），更新 `v2.22`–`v2.25` 威胁项与语料覆盖表，标注 `SEC-14/19/32/35` 媒体子项裁减/N/A，保留 `FIX-01`–`17` 与 `/DEPENDENTLOADFLAG:0xA00` 基线。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.6.0 | 2026-12-25 | 同步方案 A（2026-12-25 维护者决议，`v2.22`–`v2.25` 100% 零新增三方库、维持既有 22 库、弃 13 组候选库与 RAR、核心仓移出重型媒体）：更新 `v2.22`–`v2.25` 威胁映射与语料覆盖表（自研 TAR/ZIP、`Decimal`、`format` 6 单元、纯 C++ Layer 0 HTML 清洗、零 `ICU4C` `intl`），标注媒体子项裁减/N/A，单文件控制在 ≤ 39 KB。
- 0.5.0 | 2026-12-22 | 依据 Windows 实测将 `SEC-32`/`FIX-16` 由 `/DEPENDENTLOADFLAG:0x800`（`LOAD_LIBRARY_SEARCH_SYSTEM32`，会以 `0xC0000135` 阻断静态链接同级 OFSL 自研 DLL 如 `ofsl_network_native_runtime_v1.dll`/`ofsl_filesystem.dll`/`ofsl_execution.dll` 启动）修订为 `/DEPENDENTLOADFLAG:0xA00`（`LOAD_LIBRARY_SEARCH_APPLICATION_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32`，严格阻断 CWD 与 `PATH` DLL 劫持，同时允许加载应用同级目录的 OFSL 自研 DLL）。
- 0.4.0 | 2026-12-21 | 同步 A2 决议锁定 `FIX-15` 方案 A（强化内置多级公共后缀与例外规则表 + `list()` 过滤 `httpOnly`，移除离线外部 PSL 快照备选，确立 `v2.20` 100% 零新增外部库）。
- 0.3.0 | 2026-12-21 | FIX-01..17 全量源码勘误与范围对齐：FIX-01 补 TCP/QUIC/4 .ofsl.ts；FIX-03 纠偏 scrypt 误返 -6；FIX-04 补 ofsn_alloc.h/regexp 对齐；FIX-06 补全 10 ABA/7 tombstone/pre-lock；FIX-07/12/13 标注 G1 53 单元重定位与 PQC 清零；FIX-10/11 纠偏 Authorizer/appendQuoted 实态；FIX-14 改 13 JSON.parse/10 文件；FIX-15 优先内置表或 PSL Wave 0；FIX-16 补 CMake 硬化；FIX-17 补 Linux/WASM/core 上限；清旧称并移交 Picker 至 OFSUI，补 crypto_otp/jose。
- 0.2.0 | 2026-12-20 | 精修补全：补齐 FIX-03/04/06/11/12/14 源码位置与约束（5 处 ABA/6 处 tombstone/ValueLease 竞态/7 处裸 JSON.parse/Win argv 转义与环境禁表/gzip zlib ratio 与 zstd 24|27）；补标 SEC-04/14/15/18(v2.20) 与 SEC-32(v2.25) 并对齐 versionToSecMap；补齐 SQLite/SSRF/HTTP2/ZIP/Deeplink/秘密内存/HW-L4 纵深规则及 platform_stacktrace/text_utils/G1/G2/RG-Tech/RG-Public 统一。
- 0.1.0 | 2026-12-20 | 初版：承接 Spec0003 拆出 SEC-01~36 全量矩阵与版本映射表、纠偏后的 FIX-01~17 源码缺口清零清单、Plan0016 clipboard_html/deeplink 语料覆盖表及可执行验收矩阵。
