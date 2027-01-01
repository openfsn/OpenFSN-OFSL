---
id: ofsl-crypto-plan-0012-v2-17-botan-full-expansion
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: crypto_ext
version: "0.4.0"
datetime: "2026-12-31T12:40:00+08:00"
---

# title [v2.17.0 crypto_ext 基于 Botan 3.7.1 一次封全现代密码学、流式句柄、国密、PQC 与纯内存 X.509 实施方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

落实 `RFC-0050` 与 `Plan0010` P2.3：零新增开源库且严禁修改 `third_party/botan`，通过独立契约单元 `crypto_ext` 一次交付流式 Hash/HMAC/AEAD、CSPRNG.randomBytes、国密 SM2/3/4、后量子 ML-KEM/ML-DSA/SLH-DSA、纯内存 X.509/PKI 与现代对称/非对称/KDF 算法。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级总计划 |
| `overview` | 概述与边界 |
| `scope` | 能力矩阵与写集 |
| `implementationPlan` | 分阶段实施方案 |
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

为 OFSC、OFSBT 与上层应用提供开箱即用、三端一致、默认线程安全的现代密码学与纯内存 X.509/PKI 能力。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`third_party/botan` 3.7.1 已内置 SM2/3/4、ML-KEM/ML-DSA/SLH-DSA、X.509、XChaCha20-Poly1305、AES-SIV、AES-KW、Ed448/X448、SHAKE/KMAC、Argon2/Bcrypt 及流式接口；通过独立契约单元 `crypto_ext` 避免 `crypto.ofsl.ts` 突破 40 KiB 并零破坏兼容既有 `crypto`。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、子代理、独立审查者与 OFSBT 迁移负责人。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

仅修改 OFSL 自有契约、注册表、CMake、Core、测试与文档；严禁修改 `third_party/botan` 源码；严禁触碰 `2.10.1` 与 `2.15.0` 冻结槽。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

- 契约与注册表：`ofsl/dsl/modules/crypto_ext/crypto_ext.ofsl.ts`、`ofsl/registry/{modules,errors}.json`、`openfsn.package.json`、`config/module-dependency-dag.json`、`config/ofstd-stl-allowlist-crypto-ext.json`。
- C++ Core：`cpp/core/crypto_ext/*`（按职责拆分为流式/MAC/国密/PQC/现代算法/X.509 多个 ≤ 35 KB 文件）。
- 测试与矩阵：`tests/modules/crypto_ext/{matrix.manifest.json,check-matrix.mjs,vectors/core.json}` 及深度安全/往返测试。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [ ] **C1 契约与构建链路接入**：编写 `crypto_ext.ofsl.ts`、注册错误段 `25000` 与模块元信息、接入 CMake `ofsl_botan` 与生成链。
- [ ] **C2 Botan 3.7.1 Core 全量封装**：实现 CSPRNG.randomBytes、流式 Hash/HMAC/AEAD（含 `ownerCleanup`）、HMAC-SHA384/SHA3/SHAKE/KMAC、SM2/3/4、ML-KEM/ML-DSA/SLH-DSA、XChaCha20-Poly1305/AES-SIV/AES-KW/Ed448/X448/Argon2/Bcrypt 与纯内存 X.509。
- [ ] **C3 Windows 优先测试与独立审查**：跑通 Windows Native 编译、矩阵与安全负例测试，完成独立只读审查与 `npm run audit`。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| C1 | 契约与构建接入 | 批次 1 | `crypto_ext.ofsl.ts`、IR/IDL、CMake 绑定 |
| C2 | Botan 3 Core 封装 | 批次 1 | `cpp/core/crypto_ext/*` 全量实现 |
| C3 | Windows 验收与独审 | 批次 1 | 矩阵测试、安全回归与审计通过 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

1. Botan 3.7.1 特定算法名称或参数差异（如 SLH-DSA/ML-KEM/SM2 密钥编码）可能导致跨平台编译失败：通过直接对照 `third_party/botan/src/lib/` 头文件核实 API 并在 Windows 优先编译验证缓解。
2. X.509 链深、证书体积与 Argon2/Bcrypt 参数若无硬上限易致 DoS：在 Core 入口强制链深 `<= 16`、证书 `<= 1 MiB`、Argon2 `<= 64 MiB`、Bcrypt `workFactor in [4, 16]` 与密码 `<= 72 B`。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/crypto-ext-botan-only: 全部算法必须复用 `third_party/botan` 3.7.1 与 `ofsn_random_fill`，严禁自研密码原语或修改 `third_party/botan`; bind=feature/crypto-ext-contract-chain,feature/crypto-ext-botan-core
- policy/crypto-ext-memory-safety-and-budgets: 私钥/口令必须使用 `Botan::secure_vector`，资源句柄必须具备代次防复用与 `ownerCleanup`，高开销操作必须强制内存与尺寸硬顶; bind=feature/crypto-ext-botan-core,feature/crypto-ext-verification

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/crypto-ext-contract-chain: partial: 新增 `crypto_ext` DSL 契约、IR/IDL、错误段 25000、模块注册表与 CMake 链路接入; type=code; files=ofsl/dsl/modules/crypto_ext/crypto_ext.ofsl.ts; tests=tests/modules/crypto_ext/check-matrix.mjs
- feature/crypto-ext-botan-core: partial: 在 `cpp/core/crypto_ext/` 基于 Botan 3.7.1 实现流式/MAC/国密/PQC/现代算法与纯内存 X.509 Core; type=code; files=cpp/core/crypto_ext/crypto_ext_core.h; tests=tests/modules/crypto_ext/check-matrix.mjs
- feature/crypto-ext-verification: partial: 完成 `crypto_ext` 矩阵向量、安全负例与跨端一致性验收; type=code; files=tests/modules/crypto_ext/vectors/core.json; tests=tests/modules/crypto_ext/check-matrix.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/crypto-v220-split-and-security-pass: pass: v2.20.0 按 Plan0012 完成 crypto/crypto_ext 去 _ext 拆分为 crypto_primitives/symmetric/asymmetric/stream/gm/pqc/x509 共 7 单元/4 包（前 4 单元经 ofsl_crypto 4合1 binaryUnit 交付），零修改 third_party/botan；完成 FIX-03/07/12/13 安全清零（含 PQC 私钥清零、X.509/PKCS1v15 边界与 scrypt/pkcs8 限额），Win/WSL/Web 三端开发态构建测试、三轨 ASan+UBSan 与双轨 Fuzz 均通过（正式固定槽 2.20.0 封版待 G2.2）; covers=policy/crypto-ext-botan-only,policy/crypto-ext-memory-safety-and-budgets; reviewed=OFSL-engineer; datetime=2026-12-23T08:45:00+08:00
- test/crypto-ext-plan-init: pending: 方案已立项，待 C1-C3 编码、Windows 实测与独立审计后更新; covers=policy/crypto-ext-botan-only,policy/crypto-ext-memory-safety-and-budgets; reviewed=OFSL-engineer; datetime=2026-12-16T18:51:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

已承接至 v2.20.0 去 _ext 拆分与 G2 安全验收（原 crypto_ext 单元已拆分退役）

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

随 Plan0012 G2.2 完成 2.20.0 三端固定槽封版与独立复审；保持 Botan 3.7.1 零修改与 7 单元/4 包安全契约基线。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

v2.17.0 原 `crypto_ext` 能力已于 `v2.20.0` 按 `Plan0012` 拆分为 `crypto_primitives`/`symmetric`/`asymmetric`/`stream`（`ofsl_crypto` 4 合 1 binaryUnit）及 `crypto_gm`/`crypto_pqc`/`crypto_x509` 并清零自有 `_ext`，`v2.22` 新增 `crypto_otp`/`crypto_jose` 后均随 `2.25.0`/`2.25.1` 三端固定槽封版；`third_party/botan` 3.7.1 始终零修改。`v3.0.0`（`RFC-0064`/`Plan0052`）已将 `crypto` 仓内测试套件与 Native 交付迁至零 STL/零异常 Header-Only C++ SDK + 纯 C ABI `1.0.0` 唯一二进制边界（移除静态包装库与 `OFSLError`），未改变任何 crypto 算法与 C ABI 语义。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.4.0 | 2026-12-31 | 同步 `v3.0.0`（`RFC-0064`/`Plan0052`）：`crypto` 仓内测试与 Native 交付已迁至零 STL/零异常 Header-Only C++ SDK + 纯 C ABI `1.0.0`（未改变 crypto 算法与 C ABI 语义）。
- 0.3.0 | 2026-12-28 | 同步 `2.25.1` 修复：将 `scripts/native/build-crypto-native.mjs` 与 `scripts/wasm/build-crypto-wasm.mjs` 中硬编码的 4 个 crypto 单元改为从 `ofsl/registry/modules.json` 动态读取全部 6 个单元（纳入 `crypto_otp`/`crypto_jose`），`test:matrix:crypto` 6 单元双轨实测通过。
- 0.2.0 | 2026-12-23 | 同步 v2.20.0 拆分去 _ext（crypto_primitives/symmetric/asymmetric/stream/gm/pqc/x509 7 单元/4 包、ofsl_crypto 4合1 binaryUnit）、FIX-03/07/12/13 安全清零与三端开发态构建/测试通过记录。
- 0.1.0 | 2026-12-16 | 初版：创建 `v2.17.0` `crypto_ext` 基于 Botan 3.7.1 一次封全实施方案。
