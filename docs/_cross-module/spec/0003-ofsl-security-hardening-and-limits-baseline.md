---
id: ofsl-spec-0003-security-hardening-and-limits-baseline
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: draft
module: _cross-module
version: "0.5.0"
datetime: "2026-12-21T02:30:00+08:00"
---

# title [OFSL 跨平台标准库全谱系安全基线、统一限额注册表与负向验收规格]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

定义 OFSL 全仓统一安全限额 SSOT、六道防线、L0 安全原语、编译硬化/自带 ASan+UBSan/通用双轨语料/SBOM 门禁；SEC-01~36 负向矩阵与 FIX-01~17 缺口清零拆分至配套 Spec0004。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `principles` | 设计原则 |
| `scope` | 范围与边界 |
| `requirements` | 需求定义 |
| `structuredRules` | 约束规则 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `appendix` | 附录（限额生成链、分域限额表与门禁/追踪规格） |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan0011 总路线](../plan/0011-ofsl-v2-20-to-v2-25-master-roadmap-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

为 `v2.20`–`v2.25` 全谱系模块提供唯一可执行的安全基线、限额真源与门禁规格，消除模块自造限额、Fail-Open 默认值、裸指针 ABA 与整数回绕；具体 `SEC-01`–`SEC-36` 负向验收与 `FIX-01`–`FIX-17` 清零由配套 [Spec0004](0004-ofsl-security-threat-matrix-and-fix-catalog.md) 承载。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

承接 `2.19.0` 基线与 [Plan0011](../plan/0011-ofsl-v2-20-to-v2-25-master-roadmap-plan.md) 安全前置要求；2026-12-25 核心维护者正式批准 **方案 A（`v2.22`–`v2.25` 全程 100% 零新增任何三方开源库）**：OFSL 定位通用型跨平台标准库（对齐 TS/Node.js），维持仓内既有 22 个三方库（~450 MB）零新增、零改 `third_party/`、零公开开源符号，移除原计划 13 组候选库（`libarchive`/`mpdecimal`/`pugixml`/`toml++`/`libcbor`/`mpack`/`lexbor` HTML/`ICU4C` 及 7 媒体库），放弃专有 RAR 并将重型媒体移出核心仓；`0.6.0` 全量同步该方案 A 安全边界与自研解析器防线，严格控制单文件 ≤ 39 KB。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL Core/PAL/Generator/Runtime 研发人员、子代理、独立安全与架构审计员，以及 `v2.20`–`v2.25` 各子 Plan 维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖全仓统一安全限额 SSOT、L0 安全原语、默认安全分档、纵深防护、编译硬化/自带 Sanitizer/通用双轨语料/SBOM+人工公告门禁与 `Plan0049` 沙箱回归；`SEC-01`–`SEC-36` 与 `FIX-01`–`FIX-17` 详见 [Spec0004](0004-ofsl-security-threat-matrix-and-fix-catalog.md)；业务层 IDOR/CSRF/验证码归上层生态或应用层（守 P11）。
## principles [设计原则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### sixDefenses [1.1 六道安全防线与默认安全原则（Secure by Default / Fail-Closed）]

1. **统一限额 SSOT**：以 `v2.20` **G1**（Wave 1A/1B）**新建**的 `ofsl/registry/security-limits.json` 为唯一真源；禁模块自造更高默认；参数超硬顶一律返 `OFSN_ERR_INVALID_ARG`（不静默夹紧）；运行累计超限返 `OFSN_ERR_RESOURCE_EXHAUSTED`（-6），模块专用码（如 `OFSN_COMPRESSION_ERR_OUTPUT_LIMIT_EXCEEDED`/`OFSN_REGEXP_ERR_*_LIMIT_EXCEEDED`）沿用；不增全局码（新增须 RFC）。 **强 SSOT**：单元/包/`binaryUnit` 以 `ofsl/registry/modules.json`、错误码与段位以 `ofsl/registry/errors.json`（Schema/`check-error-registry.mjs`/`module-profiles.mjs`/`artifact-manifest` 动态校验派生，消硬编码副本）、安全限额以 `ofsl/registry/security-limits.json` 自动派生 C++/TS 常量为唯一 SSOT，非 crypto 内部 SHA-256 仅建一份共享原语。
2. **L0 安全原语**：于 `v2.20` **G1**（Wave 1A/1B）前置落地骨架：收口路径/保留名校验、分层代际句柄、`O(1)` 有上限分配器（双覆盖 `ofsn_alloc` 与 v2 四件套 `ofsn_malloc`/`ofsn_calloc`/`ofsn_realloc`/`ofsn_free`）、`secure_zero`、字符净化与按作用域配置的严格 JSON。
3. **默认安全分档**：SSRF 托管/MiniApp 恒拦私网/回环/链路本地/云元数据（`169.254.169.254`、`fd00:ec2::254`）与特殊前缀且不可关，可信宿主默认拦且须显式 `allowPrivateNetwork`（可带 CIDR 白名单）与 DSL `network.private.connect`；MariaDB 默认 `tlsMode=verify-full`（无 CA 用系统信任库），`disabled` 限回环/UDS 显式配置；WS 服务端携 `Origin` 必命中 `allowedOrigins`（默认监听主机），无 `Origin` 原生端放行（`requireOrigin=true` 拒）；`HTTP/3` 强制 Retry；X.509 必传 `usage`；生物识别绑定硬件私钥；IPC 强认证与独占管道。
4. **零信任回归门禁**：保留编译硬化旗标；区分开发态（局部无运行库环境允许记 `not-run` 不判过）与正式 Release 态（本机 Windows `<llvm-root>/lib/clang/22/lib/windows/` 与 WSL `gcc 13.3` 自带 ASan/UBSan，WSL 自带 TSan，**无需新装工具**，正式 Release 必实跑零报告，对齐 `META-Acceptance §15`）；在 `v2.20` **G2** 扩写/新建通用多解析器双轨（Native+WASM）语料 runner，支持单 parser 独立字节预算（≥16 MiB 炸弹输入，取代仅支持 `ofstd` 4 模块与 `256B` 的 `tests/ofstd/fuzz/check-fuzz.mjs`）。
5. **供应链与沙箱**：`v2.20` **G2** **新建** `scripts/quality/generate-sbom.mjs` 并接入 `scripts/release/build-manifest.mjs` 填充 `artifact_manifest.sbom[]`；发版人工逐库对照上游安全公告（记版本与公告链接，不装扫描工具/不联网查询）；`Plan0049` 沙箱回归基于既有 `ofsn_context_t`/`authorityContract` 夹具在 `v2.21`/`v2.22`/`v2.24` 新增越权负测（真实 OS 隔离依赖 `Plan0049` G4/G6 完成）。
6. **缺口清零**：[Spec0004](0004-ofsl-security-threat-matrix-and-fix-catalog.md) 所列 `FIX-01`–`FIX-17` 于 `v2.20` **G2**（拆分完成后终态目录）一次清零。

### l0Primitives [1.2 L0 公共安全原语库与统一错误语义]

| 原语组件 | 强制职责与边界 | 适用约束 |
|---|---|---|
| 路径/保留名校验 | 规范化、`..` 拒绝、NUL/控制符及 Windows `CON`/`PRN`/`AUX`/`NUL`/`COM1..9`/`LPT1..9` 与尾随点空格拦截 | 供 `uri`/`filesystem`/`archive` 共用 |
| 代际句柄表 | 句柄编码为 `(generation << slotBits) \| slot`，`slotBits` 扩至 **14–16 位**并实行分层配额：OS/I/O 句柄默认 `1024`/硬顶 `4096`，轻量内存值句柄（`collections.Value` 等）默认 `65,536`/硬顶 `262,144`（受 `allocSingleMaxBytes` 约束）；`wasm32` 代际 `16–18` 位、64 位平台 `48–50` 位，代际耗尽槽位永久退役；保留 32B companion 令牌 | 替换全仓堆地址句柄（`FIX-06`）；`wasm32` 压测须跨槽轮转并测退役边界 |
| `O(1)` 安全分配器 | 双覆盖 `ofsn_alloc` 与 `cpp/runtime/ofsn_runtime.cpp:187-201` v2 四件套（共享 `RuntimeAllocator`），守 `allocSingleMaxBytes` 与 64 位 `checked_mul_size`；**严禁采用 `ptr - sizeof(Header)` 解引用校验 provenance**（野/宿主指针会 segfault/ASan crash），须用指针哈希槽表/固定页登记表（分段锁降竞争） | 守 P6，禁 `wasm32` 回绕；v2 cutover 淘汰 `ofsn_alloc` alias |
| `secure_zero` | `volatile`/`SecureZeroMemory`/`explicit_bzero` 擦除密钥，禁优化消除 | 析构与错误分支必调 |
| 字符净化器 | 剥离/转义 CRLF、ANSI CSI/OSC、BiDi（`U+202A..202E`/`U+2066..2069`）与 Overlong；跨 C++/JS 边界拒孤立 UTF-16 代理项（Lone Surrogates） | 供 `logger`/`observability`/HTTP 共用 |
| 严格 JSON | 同源严格编解码，确定性处理重复键，支持按作用域配置上限（`collections`/`json`/`config` 默认深 `64`/节点 `65,536`，显式大文档档硬顶深 `256`/节点 `100,000`） | 对齐 C++ 与 JS Runtime |

### deepDefenseRules [1.3 纵深安全基线（SQLite / SSRF / 秘密内存 / 时序与静态扫描）]

- **SQLite 纵深防护**：`cpp/core/database/database_sql.cpp` `sqliteAuthorizer` 已拦截 `ATTACH`/`PRAGMA`/`load_extension`；真实缺口为 `SQLITE_LIMIT_LIKE_PATTERN_LENGTH`、MariaDB `LIKE` 通配符、`parenDepth`（≤64）与 `sqlIdentMaxLen=64` 校验。
- **SSRF 与 `HTTP/2` 纵深防护**：`cpp/pal/network/network_tls_helpers.cpp` 已拦截 `0.0.0.0/8`/NAT64/6to4/Teredo 并完成二进制 `sockaddr` 校验；真实缺口为默认关闭（`rejectPrivateIp=false`）及 TCP/QUIC/4 份 `.ofsl.ts` 默认值未对齐；`HTTP/2` 设单请求 `CONTINUATION` 帧上限。
- **秘密内存、JOSE/OTP 与编码边界**：新增密钥/口令 API 禁 TS/JS `string` 传密（强制可 `fill(0)` `Uint8Array`/`bytes`）；无状态 AEAD 提供随机 Nonce 默认安全重载，流式 `AeadStream` 检同流 Nonce 不重用；`v2.22` `crypto_otp`/`crypto_jose` 复用 Botan 3.7.1，永久禁 `alg: none`、强制显式算法白名单与密钥类型绑定、纯内存禁 `jku`/`x5u`、常时间比对、严格 JSON、秘密 `Uint8Array`+`secure_zero`（不含 OAuth/OIDC）；跨 C++/JS 边界拒孤立 UTF-16 代理项。
- **跨 `v2.20` 执行时序对齐**：`security-limits.json` 生成链与 L0 安全原语骨架在 `v2.20` **G1**（Wave 1A/1B）前置落地；业务修复 `FIX-01`–`FIX-17`、通用双轨语料 runner 与 SBOM 生成链在 `v2.20` **G2**（拆分完成后终态目录）一次清零。
- **`clang-tidy` 与覆盖率边界**：仅扫描自有 `cpp/{core,pal,runtime}/`（排除 `third_party/`），自 `v2.20` 起增量按版执行，不新增外部工具安装。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

本规格覆盖全仓统一安全限额 SSOT、L0 公共安全原语、默认安全分档、纵深防护及编译硬化/自带 Sanitizer/通用双轨语料/SBOM+人工公告门禁；全量 `SEC-01`–`SEC-36` 负向矩阵与 `FIX-01`–`FIX-17` 缺口清零清单见配套 [Spec0004](0004-ofsl-security-threat-matrix-and-fix-catalog.md)；业务层 IDOR/CSRF/验证码归上层生态或应用层（守 P11）。

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [ ] `v2.20`：**G1**（Wave 1A/1B）前置落地 `ofsl/registry/security-limits.json` 生成链与 L0 安全原语骨架（含分层代际句柄与哈希/页表 `RuntimeAllocator`）；**G2**（拆分完成后终态目录）一次清零 [Spec0004](0004-ofsl-security-threat-matrix-and-fix-catalog.md) `FIX-01`–`FIX-17`，并落地 `tests/security/security-matrix.json`、`scripts/quality/{check-security-limits,check-security-matrix,generate-sbom}.mjs`（接入 `build-manifest.mjs` `sbom[]`）与通用双轨语料 runner。
- [ ] `v2.21`：落地 `tpmMaxCallsPerMin`、`HW-L0`–`HW-L3` 硬件防 Hook 背书验证及基于 `ofsn_context_t`/`authorityContract` 夹具的首期 `Plan0049` 硬件越权负测（`SEC-28/35/36`）。
- [ ] `v2.22`（方案 A 零新库）：落地零 STL 纯 C++ 自研 TAR/ZIP（直链 `ofsl_{zlib,zstd,bzip2,liblzma}`，无 RAR）与炸弹/Local-CD 限额、自研有界 `Decimal`、`crypto_otp`/`crypto_jose`（Botan 3.7.1，禁 `alg: none`/`jku`/`x5u`、显式白名单、常时间/严格 JSON/清零）、`mmap` `SIGBUS`、IPC 对端认证及 `Plan0049` 负测（`SEC-03..05/13..15/18/30/31`）。
- [ ] `v2.23`（方案 A 零新库）：落地纯 C++ 无 STL 安全自研 `format` 6 单元（`csv`/`xml` 无 DTD/`html` 词法白名单/`toml_ini`/`cbor`/`msgpack`）与零 `ICU4C` `intl`（`ofsl_libunicode`+`cctz`+CLDR）随仓语料回归（`tests/fuzz/{xml,html,toml,cbor,msgpack,intl}/corpus/`）与深度节点上限（`SEC-04/09/11/13/14/18/36`）。
- [ ] `v2.24`（方案 A 零新库）：落地生物识别硬件私钥原子绑定、纯 C++ Layer 0 私有 HTML 白名单清洗库（富剪贴板，不引 `lexbor` HTML）、`app_shell` 4 非 UI 单元（`picker`/`share`/`push` 移交 `OFSUI`）及 `Plan0049` OPFS/移动沙箱负测（`SEC-05/09/28/29/31/35`）。
- [ ] `v2.25`（方案 A 零新库，移出重型媒体）：落地 `ofsl-cache` 与 `@openfsn/ofsl-observability` 安全回归、SBOM（维持 22 库零新增）+人工安全公告核对清单及全谱系 `SEC-01`–`SEC-36`（除移出核心仓的媒体子项标注裁减/不适用外 100% 全绿）收口。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/unified-security-limits-ssot: 强SSOT：modules.json/errors.json(Schema与check-error-registry/module-profiles/artifact-manifest动态派生消副本)/security-limits.json(v2.20 G1新建自动派生C++/TS常量)为唯一真源，非crypto内部SHA-256仅建一份共享原语；超硬顶返OFSN_ERR_INVALID_ARG，累计超限返-6或专用码; bind=feature/spec0003-security-baseline-doc,feature/security-limits-registry,feature/l0-security-primitives
- policy/fail-closed-and-l0-primitives: 敏感边界默认安全（SSRF默认关改开且对齐TCP/QUIC/DSL、MariaDB verify-full、WS Origin、HTTP/2 CONTINUATION/HTTP/3 Retry、SQLite LIKE/parenDepth/sqlIdentMaxLen、crypto_otp/jose禁alg:none/jku/x5u显式白名单、TS禁string传密、流式Nonce、拒孤立代理项）并复用L0原语; bind=feature/l0-security-primitives,feature/v220-fix-01-to-17
- policy/v220-fix17-wave1c-closure: Spec0004 所列 FIX-01 至 FIX-17 须在 v2.20 G2（拆分完成后终态目录）一次清零并按终态模块落位固化回归; bind=feature/v220-fix-01-to-17,feature/threat-matrix-negative-tests
- policy/hardening-sanitizer-fuzz-cve-gate: 强制G2 FIX-16 CMake硬化旗标、仅自有cpp增量Win clang-tidy(WSL记skipped/not-run)、Release改造sanitizer-cpp.mjs统一Win clang-cl+clang_rt.asan_dynamic与WSL gcc13.3实跑零报告、通用双轨语料/SBOM与Plan0049负测; bind=feature/hardening-sanitizer-fuzz-cve-gate,feature/threat-matrix-negative-tests
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/spec0003-security-baseline-doc: pending: Spec0003 v0.5.0 强SSOT/源码现状纠偏/clang-cl ASan与crypto_otp+jose对齐; type=doc; files=docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md,docs/_cross-module/spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md; tests=docs/_cross-module/spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md
- feature/security-limits-registry: pending: 落地限额注册表与夹紧门禁; type=config; files=docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md; tests=docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md
- feature/l0-security-primitives: pending: 落地覆盖 ofsn_alloc 与 v2 四件套的 L0 安全原语与严格 JSON; type=code; files=cpp/runtime/ofsn_runtime.cpp; tests=scripts/ci/ofsl-ci.mjs
- feature/v220-fix-01-to-17: pending: v2.20 G2（拆分完成后终态目录）一次清零 Spec0004 FIX-01~17 并固化回归; type=code; files=docs/_cross-module/spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md; tests=scripts/ci/ofsl-ci.mjs
- feature/threat-matrix-negative-tests: pending: 落地 Spec0004 SEC-01~36 与基于既有夹具的 Plan0049 负测; type=code; files=docs/_cross-module/spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md; tests=scripts/ci/ofsl-ci.mjs
- feature/hardening-sanitizer-fuzz-cve-gate: pending: 落地通用双轨语料 runner、Release 自带 ASan+UBSan 与 SBOM 接入; type=config; files=tests/ofstd/fuzz/check-fuzz.mjs,scripts/release/build-manifest.mjs; tests=scripts/ci/ofsl-ci.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/spec0003-v060-scheme-a-zero-oss: pending: 0.6.0 同步2026-12-25方案A总原则(v2.22-v2.25全程100%零新增三方库，维持22库零新增/零改third_party/零公开符号，移除13组候选库/弃RAR/核心仓移出重型媒体)，对齐自研TAR·ZIP/Decimal/format 6单元/纯C++ Layer 0 HTML清洗/零ICU4C intl与media_*限额核心仓N/A标注，待逐版验收; covers=policy/unified-security-limits-ssot,policy/fail-closed-and-l0-primitives,policy/hardening-sanitizer-fuzz-cve-gate; reviewed=OFSL-maintainer; datetime=2026-12-25T07:00:00+08:00
- test/spec0003-v050-ssot-and-toolchain: pending: 0.5.0 固化强SSOT(modules/errors/limits动态派生消副本+唯一共享SHA256)、修正§1.3 SSRF/SQLite现状与§4.1 clang-cl ASan/Win clang-tidy/G2 FIX-16 CMake硬化、清app_capabilities旧称并收observability、补crypto_otp/jose硬约束及严格≤40KB口径，待推进; covers=policy/unified-security-limits-ssot,policy/fail-closed-and-l0-primitives,policy/hardening-sanitizer-fuzz-cve-gate; reviewed=OFSL-engineer; datetime=2026-12-21T02:30:00+08:00

### earlyDraftRecords [早期规划验收记录]
- test/spec0003-v040-calibration-audit: pending: 0.4.0 校准 pbkdf2Iterations(storage 100k/pkcs8 50k/硬顶 2M/超限 OFSN_ERR_INVALID_ARG)、handlesPerInstanceMax 分层配额(slotBits 14-16 位)、sqlIdentMaxLen/zstd(24|27)、platform_stacktrace/json/format/text_utils 归属、RuntimeAllocator 哈希/页表 provenance 与 SQLite/SSRF/HTTP2/TS 秘密内存/流式 Nonce/孤立代理项纵深规则及 G1/G2 时序，待 v2.20 G1/G2 起逐版验收; covers=policy/unified-security-limits-ssot,policy/fail-closed-and-l0-primitives,policy/v220-fix17-wave1c-closure,policy/hardening-sanitizer-fuzz-cve-gate; reviewed=OFSL-engineer; datetime=2026-12-21T01:25:00+08:00
- test/spec0003-v030-limits-split-audit: pending: 拆出Spec0004控制单文件严格≤40KB，纠偏managedUriMaxBytes/structured*/pbkdf2/scrypt/httpMaxBodyBytes/zstd限额并区分开发态与Release自带ASan+UBSan、通用双轨runner及SBOM清单，待v2.20 G1/G2验收; covers=policy/unified-security-limits-ssot,policy/fail-closed-and-l0-primitives,policy/v220-fix17-wave1c-closure,policy/hardening-sanitizer-fuzz-cve-gate; reviewed=OFSL-engineer; datetime=2026-12-20T23:59:00+08:00
- test/spec0003-draft-baseline: pending: 起草 Spec0003 全谱系安全基线、统一限额注册表、SEC-01~36、FIX-01~17 及编译硬化/随仓语料/SBOM 门禁，待后续版本逐批实施与实测验收; covers=policy/unified-security-limits-ssot,policy/fail-closed-and-l0-primitives,policy/v220-fix17-wave1c-closure,policy/hardening-sanitizer-fuzz-cve-gate; reviewed=OFSL-engineer; datetime=2026-12-20T22:10:00+08:00

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### limitsSchemaAndCodegen [2.0 限额注册表结构与生成链]

- **真源与 Schema（`v2.20` G1 / Wave 1A-1B 新建）**：`ofsl/registry/security-limits.json` + `ofsl/schema/security-limits.schema.json`。
- **条目字段**：`key`、`unit`（`bytes`/`count`/`ratio`/`px`/`ms`/`iterations`）、`scope`（`oneShot` 一次性缓冲/`stream` 流式累计/`perCall`/`perInstance`/`moduleScope`）、`default`、`hardMax`、可选 `hardMin`、可选 `wasm32`/`native` 分档、`modules`。
- **生成与门禁**：Generator 生成 `cpp/runtime/ofsn_security_limits.h`（`constexpr`）与 `packages/ofsl-runtime/src/securityLimits.ts`（生成物禁手改）；新建 `scripts/quality/check-security-limits.mjs`（`npm run check:security-limits`）校验 Schema、生成物最新（`--check`，守 P12）及登记模块禁重复定义同名限额常量。

### limitsUrlNet [2.1 统一限额：URL / URI / 路径与网络]

以下限额落地于 `ofsl/registry/security-limits.json`，调用方参数超过硬顶一律返回 `OFSN_ERR_INVALID_ARG`，不静默夹紧：

| 限额键 | 默认值 | 硬顶（不可突破） | 适用模块与源码对齐说明 |
|---|---|---|---|
| `urlMaxBytes` | `8 KiB` | `64 KiB` | `uri` / `network_http` |
| `managedUriMaxBytes` | `4 KiB` | `16 KiB` | `filesystem` 受管 URI（对齐 `cpp/runtime/ofsn_policy_state.hpp:18` 现行 `4 KiB` 默认，不得放宽） |
| `pathDepthMax` | `64` | `64` | `filesystem` / `archive` |
| `symlinkHopsMax` | `16` | `16` | `filesystem` |
| `globPatternMaxBytes` | `4 KiB`（线性匹配，禁回溯） | `4 KiB` | `filesystem` / `glob` |
| `httpMaxHeaderBytes` | `64 KiB` | `64 KiB` | `network_http` / `network_server` |
| `httpMaxHeaderCount` | `128` | `128` | `network_http` / `network_server` |
| `httpMaxBodyBytes` | `16 MiB`（仅一次性缓冲） | `16 MiB` | `network_http` / `network_server`（由 `network_http` `64 MiB` 收紧至 `16 MiB`；大包须切 `RFC-0054` 流式） |
| `httpStreamMaxTotalBytes` | `1 GiB`（流式按块，可在硬顶内设） | `64 GiB` | `network_http` / `network_server` |
| `httpMaxRedirects` | `5` | `20` | `network_http` |
| `serverMaxSessions` | `1024`（`backlog` 夹紧不得突破） | `8192` | `network_server` |
| `h2MaxConcurrentStreams` | `128` | `128` | `network_server`（`HTTP/2`；含单请求 `CONTINUATION` 帧上限） |
| `h2MaxRstPerWindow` | `100 / 10s`（Rapid Reset） | `100 / 10s` | `network_server`（`HTTP/2`） |
| `wsMaxFrameBytes` | `16 MiB` | `16 MiB` | `network_websocket` / `network_server` |
| `wsMaxFragmentFrames` | `1024` | `1024` | `network_websocket` / `network_server` |
| `quicAntiAmplificationRatio` | `3x` + Retry 默认启 | `3x` | `network_server`(`HTTP/3`) / `network_quic` |

### limitsSql [2.2 统一限额：数据库 SQL]

| 限额键 | 默认值 / 规则 | 硬顶 | 适用模块 |
|---|---|---|---|
| `sqlMaxBytes` | `64 KiB` | `64 KiB` | `database` |
| `sqlMaxParenDepth` | `64` | `64` | `database` |
| `sqlMaxParameters` | `128` | `128` | `database` |
| `sqlMaxFilterConditions` | `64` | `64` | `database` |
| `sqlMaxFilterDepth` | `3` | `3` | `database` |
| `sqlMaxBatchItems` | `256` | `256` | `database` |
| `sqlMaxRows` | `1000` | `1000` | `database` |
| `sqlMaxResultBytes` | `1 MiB` | `1 MiB` | `database` |
| `sqlIdentMaxLen` | `64`（`^[A-Za-z_][A-Za-z0-9_]{0,63}$`，允许驼峰与大写） | `64` | `database` |

### limitsFsArchive [2.3 统一限额：文件 / 压缩 / 归档与 mmap]

| 限额键 | 默认值 / 规则 | 硬顶 | 适用模块与对齐说明 |
|---|---|---|---|
| `fileSingleIoMaxBytes` | `64 MiB`（同步异步统一） | `64 MiB` | `filesystem` |
| `mmapMaxBytes` | `256 MiB`（常规 `PROT_READ` `MAP_PRIVATE`） | `256 MiB` | `filesystem` / `mmap` |
| `compressMaxOutputBytes` | `16 MiB`（一次性 API；流式每块 ≤ `fileSingleIoMaxBytes`） | `16 MiB` | `compression` |
| `compressMaxRatio` | `100:1`（累计输出 > `1 MiB` 后判定，绝对字节上限为首要防线） | `10000:1` | `compression` |
| `zstdWindowLogMax` | `24`（`16 MiB` 窗口；兼容 `zstd -19/--ultra` 显式高配额） | `27`（`128 MiB`） | `compression`（对齐 `compression.ofsl.ts:424`，默认仍保 `16 MiB` 防护） |
| `archiveMaxEntryBytes` | `64 MiB` | `64 MiB` | `archive` |
| `archiveMaxTotalBytes` | `256 MiB`（内存模式） | `256 MiB` | `archive` |
| `archiveStreamMaxTotalBytes` | `4 GiB`（流式落盘模式） | `64 GiB` | `archive` |
| `archiveMaxEntries` | `10000` | `10000` | `archive` |
| `archiveMaxRatio` | `100:1`（累计输出 > `1 MiB` 后判定） | `10000:1` | `archive` |

### limitsStructText [2.4 统一限额：结构化格式 / 文本 / 数学与容器（按作用域分列）]

| 限额键 | 默认值 / 规则（按模块作用域分列，不放宽已有安全默认） | 硬顶 | 适用模块 |
|---|---|---|---|
| `structuredMaxBytes` | `collections`/`json`/`config` `1 MiB`（显式大文档/Patch 档 `4 MiB`）；`format` 6 单元（`csv/xml/html/toml_ini/cbor/msgpack`）`16 MiB` | `1/4/16 MiB` | `collections`/`json`/`config`/`format` |
| `structuredMaxDepth` | `collections`/`json`/`config` 默认 `64`（显式大文档档硬顶 `256`）；`format` 6 单元默认 `64`（`Plan0015` 无 `format_json`） | `64`/`256` | `collections`/`json`/`config`/`format` |
| `structuredMaxNodes` | `collections`/`json`/`config` 默认 `65,536`（显式大文档档硬顶 `100,000`）；`format` 6 单元 `100,000`；`language` 收紧至 `100,000`（显式 AST 档硬顶 `1,000,000`） | `65536`/`100000`/`1000000` | `collections`/`json`/`config`/`format`/`language` |
| `textFormatMaxWidth` | `4096` | `4096` | `text_utils` |
| `diffMaxInputBytes` | `4 MiB` | `4 MiB` | `text_utils` |
| `bigDecimalMaxPrec` / `maxExp` | `1024` / `999999` | `1024` / `999999` | `numeric` |
| `bitSetMaxBits` | `67,108,864`（`8 MiB`） | `67,108,864` | `collections` |
| `cacheMaxEntries` / `cacheMaxBytes` | `10000` / `64 MiB` | `10000` / `64 MiB` | `cache` |
| `metricsMaxLabelCardinality` | `1024` | `1024` | `observability` |
| `stacktraceMaxFrames` | `64`（严禁放进 `ofstd/debug`） | `64` | `observability` |

### limitsMemMedia [2.5 统一限额：内存 / 句柄 / 子进程与媒体]

| 限额键 | 默认值 / 规则 | 硬顶 | 适用模块 |
|---|---|---|---|
| `allocSingleMaxBytes` | `256 MiB`（双覆盖 `ofsn_alloc` 与 v2 四件套 `ofsn_malloc/calloc/realloc/free`） | `wasm32 256 MiB` / `native 1 GiB` | `runtime` |
| `handlesPerInstanceMax` | 分层配额 + `slotBits` 14–16 位：OS/I/O 资源句柄（文件/Socket/进程/会话/流）默认 `1024`；轻量内存值句柄（`collections.Value` 等容器节点）默认 `65,536`（受 `allocSingleMaxBytes` 约束）；`wasm32` 代际压测须跨槽轮转并测退役边界 | `OS/I/O 4096` / `内存值 262,144` | `runtime` / `collections` / `filesystem` / `network_*` |
| `processMaxConcurrent` | `64` | `64` | `process` |
| `processMaxOutputBytes` | `1 MiB` | `16 MiB` | `process` |
| `imageMaxDimensionPx` | `16384`（已随 `media_image` 移出核心仓，仅作独立扩展参考） | `16384` | `media_image`（核心仓 N/A） |
| `imageMaxTotalPixels` | `33,554,432`（32M px，已随 `media_image` 移出核心仓） | `67,108,864` | `media_image`（核心仓 N/A） |
| `imageMaxAnimationPixels` | `268,435,456`（已随 `media_image` 移出核心仓） | `268,435,456` | `media_image`（核心仓 N/A） |
| `audioMaxDecodedBytes` | `64 MiB`（已随 `media_audio` 移出核心仓） | `64 MiB` | `media_audio`（核心仓 N/A） |

### limitsCryptoAuth [2.6 统一限额：密码 / KDF / 口令策略与硬件]

| 限额键 | 默认值 / 规则 | 硬顶 / 下限 | 适用模块与对齐说明 |
|---|---|---|---|
| `pbkdf2Iterations` | `storage` 默认 `100,000`、`crypto_pkcs8` 默认 `50,000`（口令存储 API 依 `passwordHashPolicy` ≥ `600,000`）；显式传参 `1..2,000,000` 兼容 RFC 6070/8018（`tests/crypto/native/cpp_core_suite.cpp:331` `iter=1`），超 `2,000,000` 统一返 `OFSN_ERR_INVALID_ARG`（取代 `-6`） | `1..2,000,000` | `crypto` / `storage` |
| `scryptParams` | `N<=2^20`、`r<=16`、`p<=8`、`128*N*r*p<=64 MiB`（超顶统一返 `OFSN_ERR_INVALID_ARG` 取代 `-6`） | 同左 | `crypto` |
| `argon2Params` | 内存 `8..65536 KiB`（RFC 9106 第二推荐档）/ 轮 `1..64` / 并行 `1..8` | `[8,65536]`/`[1,64]`/`[1,8]` | `crypto` |
| `passwordHashPolicy` | 仅口令存储 API 与托管 MiniApp 强制（原始 KDF 不强制）：PBKDF2-SHA256 ≥ `600,000`、Argon2id `m≥19456 KiB, t≥2`、Bcrypt cost ≥ `10` | 下限同左 | `crypto` / `app_shell` / `secret_store` |
| `x509MaxCertBytes` / `maxChainDepth` | `1 MiB` / `16` | `1 MiB` / `16` | `crypto` |
| `tpmMaxCallsPerMin` | `30` | `30` | `hardware` / `device_identity` |

### threatCatalogLink [3.0 威胁矩阵与缺口清零索引]

全量 `SEC-01`–`SEC-36` 威胁负向验收矩阵（含 `v2.20`–`v2.25` 版本精确映射表）与 `FIX-01`–`FIX-17` 源码缺口清零清单已独立拆分并纠偏维护于 [Spec0004](0004-ofsl-security-threat-matrix-and-fix-catalog.md)。

### hardeningAndGates [4.1 编译硬化、Sanitizer、通用双轨语料与供应链验收矩阵]

| 门禁类别 | 强制要求与可执行验收矩阵 |
|---|---|
| 编译硬化旗标 | MSVC `/GS /DYNAMICBASE /NXCOMPAT /guard:cf /sdl`；GCC/Clang `-fstack-protector-strong -D_FORTIFY_SOURCE=2`（`-O1`+）`-fstack-clash-protection -D_GLIBCXX_ASSERTIONS -Werror=format-security -fPIE`，Linux 链接 `-Wl,-z,relro,-z,now`（落位 `v2.20` G2 `FIX-16` CMake 硬化写集）；Emscripten 固定 `STACK_SIZE`/`MAXIMUM_MEMORY` |
| `clang-tidy`/覆盖率 | 仅扫描自有 `cpp/{core,pal,runtime}/`（排 `third_party/`），自 `v2.20` 起增量执行；WSL 缺 `clang-tidy` 按免新装原则仅在 Win `<llvm-root>/bin/clang-tidy.exe` 执行并记录 WSL `skipped/not-run` |
| ASan/UBSan 门禁 | **开发态**：缺运行库允许 `not-run` 不判过；**正式 Release 态**：须改造 `scripts/release/sanitizer-cpp.mjs` 统一 Win 为 `clang-cl` + `clang_rt.asan_dynamic-x86_64.lib` 消 MSVC ABI 冲突，结合 WSL `gcc 13.3` 自带 ASan/UBSan **实跑零报告**（免新装，对齐 `META-Acceptance §15`） |
| 并发回归 | 使用量化并发压测（多线程分层句柄/分配器/游标竞争回归）与句柄/锁生命周期回归覆盖；WSL TSan 仅作可选诊断 |
| 通用双轨畸形语料 | **不可**直接套用仅支持 `ofstd` 4 模块 WASM 与 `256B` 的 `tests/ofstd/fuzz/check-fuzz.mjs`；`v2.20` **G2** 扩写/新建通用多解析器双轨（Native+WASM）语料 runner，按 [Spec0004](0004-ofsl-security-threat-matrix-and-fix-catalog.md) §4.0 单 parser 独立字节预算（≥16 MiB 炸弹输入）跑全 `tests/fuzz/<parser>/corpus/` |
| 供应链 SBOM/CVE | `v2.20` **G2** **新建** `scripts/quality/generate-sbom.mjs`，接入 `scripts/release/build-manifest.mjs` 填充 `artifact_manifest.sbom[]`；发版对照上游安全公告人工逐库记录版本与公告链接 |
| 随版沙箱回归 | `Plan0049` 沙箱回归基于既有 `ofsn_context_t` / `authorityContract` 夹具在 `v2.21`/`v2.22`/`v2.24` 新增越权负测，真实 OS 隔离依赖 `Plan0049` G4/G6 完成 |

### testTraceability [4.2 安全回归用例落点与追踪（v2.20 G2 新建交付物）]

- **目录与命名**：每个 `FIX-xx`/`SEC-xx` 负向用例放入所属终态模块测试目录（如 `tests/crypto/native/`、`tests/network/`），文件名含 `security_fix_xx_` 或 `sec_xx_` 前缀并注册进对应 runner。
- **新建追踪交付物**：`tests/security/security-matrix.json` 登记 `FIX/SEC -> 用例 id -> 平台`；新建 `scripts/quality/check-security-matrix.mjs`（`npm run check:security-matrix`）校验每项至少一个用例且在对应平台执行；`G1` 新建 `scripts/quality/check-security-limits.mjs`（`npm run check:security-limits`）校验限额生成物最新。
- **可执行验收命令**：`npm run check:security-limits`、`npm run check:security-matrix`、受影响模块 focused tests、`npm run ci:fast`；涉 Native/共享构建加跑 `npm run ci`；发版加跑 `npm run check:release -- <version>`。

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

规范草案（`0.6.0`，严格 ≤ 39 KB，已同步 2026-12-25 方案 A 全程零新增三方库总原则），与配套 [Spec0004](0004-ofsl-security-threat-matrix-and-fix-catalog.md) 共同作为 `Plan0011`–`Plan0017` 安全事实源。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

在方案 A 全程 100% 零新增三方库总原则下，随 `v2.22`–`v2.25` 落地自研安全解析器与全量 `SEC-01`–`SEC-36`（除移出媒体裁减项外全绿）收口。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

`0.6.0` 已同步 2026-12-25 方案 A 总原则（维持既有 22 个三方库零新增、零改 `third_party/`、零公开开源符号，移除原 13 组候选库、弃 RAR、将重型媒体移出核心仓并标明 `media_*` 限额核心仓 N/A），对齐 `v2.22`–`v2.25` 零新库自研解析器与复用防线。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.6.0 | 2026-12-25 | 同步方案 A（2026-12-25 核心维护者决议，`v2.22`–`v2.25` 全程 100% 零新增三方库，维持仓内既有 22 库零新增、移除原 13 组候选库、弃 RAR、移出重型媒体核心仓并标注 `media_*` 限额核心仓 N/A），对齐自研 TAR/ZIP、`Decimal`、`format` 6 单元、纯 C++ Layer 0 HTML 白名单清洗库与零 `ICU4C` `intl` 安全基线。
- 0.5.0 | 2026-12-21 | 强 SSOT 与现状纠偏：固化 modules.json/errors.json/security-limits.json 唯一 SSOT 动态派生与唯一共享内部 SHA-256；修正 §1.3 SSRF(PAL 已拦截/缺口为默认关闭及 TCP/QUIC/DSL) 与 SQLite(Authorizer 已禁/缺口为 LIKE/parenDepth/sqlIdentMaxLen) 源码现状；修正 §4.1 Win clang-cl+clang_rt.asan_dynamic 改造、Win clang-tidy(WSL skipped/not-run) 与 G2 FIX-16 CMake 硬化；清 app_capabilities->app_shell/secret_store、收敛 observability、补 crypto_otp/jose 硬约束及严格 ≤ 40 KB 口径。
- 0.4.0 | 2026-12-20 | 精修校准：修正 pbkdf2Iterations(storage 100k/pkcs8 50k/硬顶 2M/超限 OFSN_ERR_INVALID_ARG)、handlesPerInstanceMax 分层配额与 slotBits 14–16 位、sqlIdentMaxLen 大写支持与 zstdWindowLogMax(默认 24/硬顶 27)；统一 platform_stacktrace/json/format(6 单元)/text_utils 归属；补全 RuntimeAllocator 哈希/页表 provenance、SQLite/SSRF/HTTP2/秘密内存/流式 Nonce/孤立代理项纵深规则、clang-tidy 范围及 v2.20 G1/G2 执行时序。
- 0.3.0 | 2026-12-20 | 审计纠偏与瘦身：拆出 Spec0004；对齐 managedUriMaxBytes(4 KiB)/structured* 分域/pbkdf2(默认 2M)/scrypt(r<=16,p<=8,64 MiB)/httpMaxBodyBytes(16 MiB)/zstd(24)；区分开发态与 Release 自带 ASan+UBSan；替换 check-fuzz.mjs 限制为通用双轨 runner；标明新建交付物与 build-manifest sbom 接入及 Plan0049 夹具边界。
- 0.2.0 | 2026-12-20 | 审计修正：错误码、限额作用域与生成链、PBKDF2 下限、SSRF/WS/MariaDB 分档默认、X.509/PKCS1v15、DLL 加载、句柄编码、PSL、工具链与用例追踪
- 0.1.0 | 2026-12-20 | 初版：建立 OFSL 全谱系安全基线、统一限额注册表 `ofsl/registry/security-limits.json`、`SEC-01`–`SEC-36` 负向验收矩阵、`FIX-01`–`FIX-17` 清单及编译硬化/Sanitizer/LibFuzzer/CVE 门禁规格。
