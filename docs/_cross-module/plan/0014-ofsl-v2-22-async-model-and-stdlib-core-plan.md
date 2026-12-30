---
id: ofsl-plan-0014-v222-async-model-and-stdlib-core
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: "draft"
module: _cross-module
version: "1.0.0"
datetime: "2026-12-25T20:00:00+08:00"
---

# title [OFSL v2.22 开发方案：统一异步与流协议、核心语言标准库与系统原语]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

v2.22 审批 RFC-0054/RFC-0044/RFC-0058，落地统一异步完成模型与跨模块流背压协议，交付归档包 @openfsn/ofsl-archive、OFSTD 增量核心库及 CIDR/TLS/Glob/MIME/mmap/TTY/IPC 系统原语。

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

[Plan0011 总路线](0011-ofsl-v2-20-to-v2-25-master-roadmap-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

在 `v2.22` 严格落实 **方案 A（100% 零新增三方库）**，承接 Wave 0 获批生效的 [RFC-0044](../../rfc/RFC-0044-archive-module-zero-oss-container.md)、[RFC-0054](../../rfc/RFC-0054-unified-async-and-stream-backpressure.md) 与 [RFC-0058](../../rfc/RFC-0058-v222-stdlib-core-and-system-primitives.md)，落地统一异步与流背压、纯 C++ 自研 `ofsl-archive`/有界 `Decimal`、`text_utils`(`ofsl_fmt_header_only`)、`crypto_otp`/`crypto_jose`(Botan)及零 `_ext` 系统原语，挂载 [Spec0003](../spec/0003-ofsl-security-hardening-and-limits-baseline.md)/[Spec0004](../spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md)（`SEC-03..31`）。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Native 存在 **4 处**独立 `uv_loop_t`（`cpp/runtime/ofsn_async_executor.cpp:460`、`cpp/pal/network/network_native_runtime.hpp:208`、`cpp/core/execution_timer/execution_timer_core.cpp:518`、`cpp/pal/network/network_unified_server_provider.cpp:280` `probeLoop`）及 `SignalWatch`/`process_posix.cpp:105`/SDK 轮询；现网普查 `@ofsl.thread_safe false` 共 309 处（22 resource 接口 + 162 含 resource 方法 + 14 `ownerCleanup` + **111 处无 `resource` 纯值方法**）。2026-12-25 核心维护者批准**方案 A（100% 零新增三方库）**，放弃 `libarchive`/`mpdecimal`/RAR，改以无 STL 纯 C++ 自研 TAR/ZIP 与有界 `Decimal`，并经 `cmake/ofsl-fmt.cmake`(`ofsl_fmt_header_only`)私有接入 `soci` `fmt v12.1.0`。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL L0–L3 内核与标准库工程师、Runtime 异步桥维护者、子代理与独立安全审计员。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

承接 `v2.21` 基线；**`v2.22` 100% 零新增任何三方开源库**（维持仓内既有 22 库零新增、禁 `_ext`/公开三方符号/改 `third_party/`）；共享注册表由唯一合龙员串行修改；Win/Linux-x64/Web 必过（自带 ASan+UBSan），`macOS`/`aarch64` 及无宿主机 Android/iOS 交叉冒烟 `pending`（6 维静态 100% PASS）；`Plan0049` 夹具负测。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### wave0RfcAndOssGate [Wave 0（RFC 审批、离线入仓与红线 12/16 选型）]

- **架构 RFC 与白名单（Wave 0 已完成）**：2026-12-25 核心维护者已正式批准 [RFC-0044](../../rfc/RFC-0044-archive-module-zero-oss-container.md)（零新库归档容器）、[RFC-0054](../../rfc/RFC-0054-unified-async-and-stream-backpressure.md)（统一异步与流背压，自 `v2.22` 起生效）、[RFC-0058](../../rfc/RFC-0058-v222-stdlib-core-and-system-primitives.md)（零新库标准库核心增量与系统原语）直接转 `accepted`，并同步 `docs/rfc/README.md` 与 `docs/architecture/SPEC-Modules.md` 白名单及 10 单元无冲突号段（`archive=48000`、`ipc=49000`、`text_utils=50000`、`crypto_otp=51000`、`crypto_jose=52000`、`filesystem_glob=53000`、`filesystem_mmap=54000`、`terminal=55000`、`network_tls`/`network_cidr` 共享 `network: 3000`）。
- **方案 A 100% 零新增三方库拍板（Wave 0 已锁定，零公开开源接口）**：核心维护者已于 2026-12-25 拍板方案 A——放弃 `libarchive`、`mpdecimal`、独立 `fmt` 与专有格式 RAR，**维持仓内既有 22 个三方库零新增、零改 `third_party/`**：`archive` 采用零 STL 纯 C++ 自研 TAR/ZIP 容器直链既有 Layer 0 私有 `ofsl_{zlib,zstd,bzip2,liblzma}`；`numeric` `Decimal` 仿 `numeric_bigint_core.cpp` 零 STL 纯 C++ 自研；`text_utils` 经新建 `cmake/ofsl-fmt.cmake`（`ofsl_fmt_header_only`，不定义 `fmt::fmt`）私有接入 `third_party/soci` 内置 `fmt v12.1.0`；`crypto_otp`/`crypto_jose` 复用 Botan 3.7.1；`network_tls` 复用仓内 `ofsl_awslc`；异步/`terminal`/`ipc` 复用 `ofsl_libuv`。

### wave1AsyncAndStream [Wave 1（轨 1A：统一异步模型、`@ofsl.thread_safe` 与 `RFC-0054` 流语义）]

- **Native 与 WASM 异步模型**：Native 将 **4 处**独立 `uv_loop_t`（`cpp/runtime/ofsn_async_executor.cpp:460`、`cpp/pal/network/network_native_runtime.hpp:208`、`cpp/core/execution_timer/execution_timer_core.cpp:518`、`cpp/pal/network/network_unified_server_provider.cpp:280` `probeLoop`）合并为**单模块二进制单元内唯一 `ofsn_async_executor` loop**（**绝非跨动态/静态模块进程级全局共享 loop，严守 `SPEC-CAPI §13.7` 与 P9**）；消除 `SignalWatch`（`<=10ms` 轮询）、`cpp/pal/process/posix/process_posix.cpp:105`（`5ms` 轮询改 `poll`/`eventfd`/自管道）及 C++ SDK 阻塞 `1ms` 轮询；`cpp/core/database/database_sqlite_native.cpp:32` busy hook 保持受控有界退避。WASM 中 `ofsn_async_executor` 维持单线程 `deferred` continuation 与微任务/回调驱动（消 `setTimeout(0)` 空转）；C++ SDK 新增异步 API 须用独立 `*Async` 包装。

- **`@ofsl.thread_safe false` 收敛与跨单元取消**：严守 `VIR-021`（`verify-ir.mjs:368-421`）与 `SPEC-CAPI.md:106`，清理全仓全部无 `resource` 状态的纯值方法（**现网实测 111 处**；全仓 309 处中保留受 `VIR-021` 管辖的 22 处 resource 接口、162 处含 resource 方法及 14 处 `ownerCleanup`）；`CancellationToken` 为 `execution` 句柄禁跨二进制单元传递，跨单元取消改传无状态取消令牌 ID/回调。
- **`RFC-0054` 跨二进制流内存语义（防 `wasm32` OOM）**：`fileSingleIoMaxBytes`（`64 MiB`）仅为单 Chunk 硬顶上限，**默认推荐 Chunk `64 KiB`–`1 MiB`、默认高水位背压 `maxBufferedBytes = 4 MiB`（`wasm32` 硬顶 ≤ `16 MiB`）**，避免两阶段值拷贝打穿 `256 MiB`；TS/C++ SDK 门面充当值拷贝桥（严守各自单元 P6 分配器，零跨实例指针）；取消或异常时确定性释流。

### wave1ArchiveAndOfstd [Wave 1（轨 1B `@openfsn/ofsl-archive` + 轨 1C OFSTD 自然增量）]

- **`@openfsn/ofsl-archive`（独立二进制单元 `ofsl_archive`，`base: 48000`，`SEC-03/13/14/18`）**：**放弃 `libarchive` 与 RAR**，采用纯内存/流式零 STL 纯 C++ 自研 **TAR**（USTAR/PAX/GNU）+ **ZIP**（含 ZIP64 与 **Local Header-CD 一致性校验**）容器层，直链仓内 Layer 0 私有 `ofsl_{zlib,zstd,bzip2,liblzma}` 支持 `.zip`/`.tar`/`.tar.{gz,zst,bz2,xz}`；强制拒绝 `symlink`/`hardlink`/设备节点/`setuid`/Win 保留名、ADS/UNC 及 **`C:relative`/`\\?\`**；接入 `security-limits.json`（内存 `64 MiB`/`256 MiB`/`10000`；流式落盘 `4 GiB`/硬顶 `64 GiB`；膨胀比 `100:1`/硬顶 `10000:1` 输出 `>1 MiB` 后判定，禁嵌套）。
- **OFSTD 零新库增量与 `crypto_otp`/`crypto_jose`（`SEC-13/15`）**：`numeric` 补 `Decimal`（**放弃 `mpdecimal`**，仿 `cpp/core/numeric/numeric_bigint_core.cpp` 零 STL 纯 C++ 自研有界十进制大数，`prec<=1024`/`exp<=999999`，覆加减乘除/取模/比较/8 舍入/`quantize`/格式化，**不做超越函数**）；既有 `collections` 直接增量 `OrderedMap`/`OrderedSet`/`PriorityQueue`/`BitSet`（`<=67,108,864`，守 40 KiB）；`text_utils`（`base: 50000`）经 `cmake/ofsl-fmt.cmake`(`ofsl_fmt_header_only` 不定义 `fmt::fmt`)私有接入 `soci` `fmt v12.1.0`（禁动态格式串、宽 `<=4096`）+ Myers `Diff`（`<=4 MiB`+取消）+ `SemVer 2.0.0` + 纯 `string[]` `ArgParser`；`text_codec` 补 `Base32`（同步 `crypto_otp`）与 Percent-Encoding；`binary` 补 `Varint`/`BitReader`/`BitWriter`；`time` 补日历 `addMonths`/`addYears`（月末/DST）与 ISO Duration；`ofsl_crypto` 同二进制增 `crypto_otp`（`51000`，RFC 4226/6238）与 `crypto_jose`（`52000`，JWS 验签+JWT Claims 显式时间窗，复用 Botan 3.7.1 零新库，永久禁 `alg: none`/`jku`/`x5u`、显式白名单、P1363/常时间/严格 JSON/`Uint8Array`+`secure_zero`、无 OAuth/OIDC）。

### wave1SystemPrimitives [Wave 1（轨 1D：零 `_ext` 系统原语与命名收口）]

- **网络与文件系统增量（`SEC-04/05/15`）**：`network_http` 增量 `MIME` 查表白名单与**有界 `multipart/form-data` 解析**；`network_tls` 与 `network_cidr` 共享 `network: 3000` 号段（`network_tls` 复用 `ofsl_awslc`/`RFC-0022`，`TLS>=1.2`/SAN/`STARTTLS`+IP pinning/3xx 复验）；`filesystem_glob`（`base: 53000`，替代 `uri_glob`，线性防 `**` 回溯）零 `_ext` 交付；**有界 `walkDir`（`maxDepth`/`maxEntries`+`O_NOFOLLOW`）落在 `filesystem_meta.ofsl.ts`（14.4 KB，避开 35.5 KB `filesystem_io.ofsl.ts`）**。
- **`mmap`/`terminal`/`ofsl-ipc`（`SEC-30/31`）**：`filesystem_mmap`（`base: 54000`）仅常规文件 `PROT_READ` `MAP_PRIVATE` `<=256 MiB`+只读 `grant`+`F_SEAL_SHRINK`/`SIGBUS`；统一命名 **`terminal`**（`base: 55000`，废除 `tty` 混用，复用 `uv_tty_t`，禁 OSC 52/8+`secure_zero`）；`ofsl-ipc`（单元 `ipc`/`ofsl_ipc`/`base: 49000`）覆盖命名管道/UDS/Shm，衔接或淘汰 `network_tcp.connectLocalProfile`，强制 `attributes.requires`、对端认证（`SO_PEERCRED`/`LOCAL_PEERCRED`/`GetNamedPipeClientProcessId`）、Win `FILE_FLAG_FIRST_PIPE_INSTANCE`+`PIPE_REJECT_REMOTE_CLIENTS`、UDS `0600`。

### wave2PlatformMatrixAndAcceptance [Wave 2（6 维 `@ofsl.target_support` 矩阵、合龙与可执行验收表）]

| 新增单元 / 能力域 | `web` 状态与诊断 | Native 5 端边界与说明 |
|---|---|---|
| `network_cidr`、`decimal`、`Ordered*`、`text_utils`、`crypto_otp`/`crypto_jose`、`Base32`/`Percent`、`Varint`/`Bit*`、`time` 日历、`filesystem_glob`/`walkDir`、`archive(内存)`、`network_http(MIME/multipart)` | `supported` | 全 6 端同向量（P5；`crypto_otp`/`jose` 禁 `alg: none`/`jku`/`x5u`） |
| `archive(落盘)`、`network_tls(裸Socket)`、`filesystem_mmap`、`terminal`、`ofsl-ipc` | `unsupported`（`TS2684` + `-5` + C++ `[[deprecated]]`/`OFSL_STRICT_TARGET_CHECK`） | `ofsl-ipc` iOS 标 `degraded`；Win/Linux 必全绿，`macOS`/`aarch64` 及无宿主机 Android/iOS 交叉冒烟标 `pending`（6 维静态 100% PASS） |

- **并行合龙与可执行验收矩阵**：与 `v2.21` 并行时，共享登记文件（`ofsl/registry/modules.json`、`openfsn.package.json`、`config/module-dependency-dag.json`、`scripts/release/module-profiles.mjs`、`ofsl/registry/errors.json`）由**唯一合龙员串行修改**。

| 验收维度 | 目标新建测试与可执行命令（先 Win 全绿再他端） | 通过阈值与强制证据 |
|---|---|---|
| 统一异步与流背压 | `tests/execution/`、`tests/archive/`；单二进制单元唯一 loop 验证（含 `probeLoop`）、取消令牌跨单元 ID 传递、默认 `64K-1M`/`4 MiB` 背压与 `wasm32` `<=16 MiB` | 0 `setTimeout(0)`/`1ms` 轮询，全部无 `resource` 纯值方法（实测 111 处）清 `thread_safe false` |
| `SEC-03/04/05/13..15/18/30/31` | `tests/archive/`、`tests/network/`、`tests/ipc/`、`tests/ofstd/`、`tests/crypto/`；Zip-Slip/Header-CD/`C:relative`/DNS Rebinding/管道抢注/`SIGBUS`/`crypto_otp` RFC 4226/6238/`crypto_jose` 拒 `alg:none`/`jku`/`x5u`/算法混淆与严格 JSON | `npm run check:api-matrix; npm run check:target-support-matrix; npm run check:security-limits; npm run check:security-matrix` PASS |
| 双轨语料与并发压测 | 通用双轨 fuzz runner + `tests/fuzz/archive/corpus/`（`16 MiB` 炸弹 `<=100:1`）；高并发流/IPC/容器压测（≥1000 并发流取消/背压无死锁无 UAF） | 0 crash、0 UAF、0 数据竞争 |
| `Plan0049` 与 Release Sanitizer | 基于既有夹具新增 IPC/mmap/归档越权负测；Win(`<llvm-root>`)+WSL(`gcc 13.3`)自带 ASan+UBSan、`npm run ci:fast; npm run ci; npm run check:release -- 2.22.0` | Win/Linux-x64/Web 100% PASS（Release 自带 ASan+UBSan 零报告）；`macOS`/`linux-aarch64` 及无宿主机 Android/iOS 交叉冒烟 `pending`（6 维静态 100% PASS） |
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### wave0 [Wave 0（RFC 审批、离线入仓与开源选型确认）]

- [x] **0.1 审批 RFC 与方案 A 零新库拍板（已完成）**：2026-12-25 核心维护者正式批准方案 A（`v2.22`–`v2.25` 全程 100% 零新增三方库，放弃 `libarchive`/`mpdecimal`/RAR）并批准 [RFC-0044](../../rfc/RFC-0044-archive-module-zero-oss-container.md)、[RFC-0054](../../rfc/RFC-0054-unified-async-and-stream-backpressure.md)、[RFC-0058](../../rfc/RFC-0058-v222-stdlib-core-and-system-primitives.md) 直接转 `accepted`，同步 `docs/rfc/README.md`、`docs/architecture/SPEC-Modules.md` 及 10 单元无冲突号段（`48000`–`55000` 与 `network: 3000`），锁定 `ofsl_{zlib,zstd,bzip2,liblzma}`、`ofsl_fmt_header_only`（`soci` `fmt v12.1.0`）、Botan 3.7.1、`ofsl_awslc` 与 `ofsl_libuv` 复用边界。


### wave1 [Wave 1（4 轨并行开发与安全防线）]

- [x] **1A 统一异步、`thread_safe` 收敛与 `RFC-0054` 流语义**：Native 单模块二进制单元内合并 4 处 `uv_loop_t`（`ofsn_async_executor.cpp:460`/`network_native_runtime.hpp:208`/`execution_timer_core.cpp:518`/`probeLoop`）至 `ofsn_async_executor` 并消轮询；WASM 保持单线程微任务+`*Async`；清全部无 `resource` 纯值方法（现网实测 111 处，保留 `resource` 闭包与 14 处 `ownerCleanup`）`thread_safe false`；落地推荐 `64 KiB`–`1 MiB`/`maxBufferedBytes=4 MiB`（`wasm32` ≤ `16 MiB`、硬顶 `64 MiB`）值拷贝桥与跨单元 ID 取消。
- [x] **1B `@openfsn/ofsl-archive`（独立二进制 `ofsl_archive`，`base: 48000`）**：零 STL 纯 C++ 自研 TAR（USTAR/PAX/GNU）+ ZIP（含 ZIP64 与 Local-CD 一致性校验）直链仓内私有 `ofsl_{zlib,zstd,bzip2,liblzma}`（无 RAR），拒 `symlink`/`hardlink`/设备/`setuid`/保留名/ADS/UNC/`C:relative`/`\\?\`，接入 `security-limits.json`。
- [x] **1C OFSTD 零新库增量与 `crypto_otp`/`crypto_jose`**：交付 `numeric` 自研有界 `Decimal`（仿 `numeric_bigint_core.cpp`，`prec<=1024`/`exp<=999999`，无超越函数）、既有 `collections` 增量(`Ordered*`+`BitSet`)、`text_utils`(`50000`, `cmake/ofsl-fmt.cmake` `ofsl_fmt_header_only`+`Diff`+`SemVer`+`string[]` `ArgParser`)、`text_codec`(`Base32`+Percent)、`binary`/`time` 增量；`ofsl_crypto` 同二进制增 `crypto_otp`(`51000`)与 `crypto_jose`(`52000`, Botan 3.7.1，禁 `alg:none`/`jku`/`x5u`、显式白名单、无 OAuth/OIDC)。
- [x] **1D 零 `_ext` 系统原语**：`network_http`(`MIME`+`multipart/form-data`)、`network_tls`/`network_cidr`(共享 `3000`)、`filesystem_glob`(`53000`)、`filesystem_meta.ofsl.ts` `walkDir`、`filesystem_mmap`(`54000`)、`terminal`(`55000`)、`ofsl-ipc`(`49000`，衔接/淘汰 `connectLocalProfile`)。


### wave2 [Wave 2（安全验收、合龙与封印 `2.22.0`）]

- [x] **2.1 门禁验收、唯一合龙与封印**：过 `SEC-03/04/05/13..15/18/30/31`、6 维矩阵（64 单元/841 方法 6 维全绿）、三轨 13/13 Fuzz 语料、量化并发压测、`Plan0049` 负测、G0 `sourceApprovalDigest` 重签（`30ea7655...`, 617 行）、Win/Web/WSL 14 profiles + 双端 ASan+UBSan 0 报告、`ci:fast` 31/31 PASS 与原独审官 `VERDICT: PASS`（全量三端 release 槽按授权合龙至 `v2.25.0`）。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 波次 | 目标 | 并行度 | 交付物 |
|---|---|---|---|
| Wave 0（已完成） | `RFC-0044/0054/0058` 直接 `accepted`、方案 A 100% 零新库拍板与 `SPEC-Modules`/号段同步 | 已闭环 | 3 份 accepted RFC、10 单元无冲突号段、零新库自研/复用边界 |
| Wave 1 | 单单元唯一 loop/WASM 流 + `archive` + OFSTD/`crypto_otp`/`jose` + 原语 | 4 轨并行 | `RFC-0054` 流、`ofsl-archive`、`crypto_otp`/`jose`、标准库增量、原语 |
| Wave 2 | 安全负测、通用语料、`Plan0049` 夹具、合龙与封印 | 串行合龙 | ASan/语料/压测/SBOM 报告、`dist/*/2.22.0/` |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险项 | 影响 | 缓解策略 |
|---|---|---|
| 跨模块全局共享 loop 或 WASM `64 MiB` 默认 OOM | 违反 P9/`SPEC-CAPI §13.7` 或击穿 `256 MiB` 内存 | 严格按单模块二进制单元合并 4 处 loop；流默认 `64 KiB`–`1 MiB`/`4 MiB`（`wasm32` ≤ `16 MiB`） |
| 自研 TAR/ZIP/`Decimal` 边界缺陷或 `soci` `fmt` 作用域泄漏 | 畸形归档越界、舍入精度偏差或 `fmt::fmt` ODR 冲突 | `archive` 与 `Decimal` 零 STL 定长校验 + `checked_mul_size` + 黄金向量与 `tests/fuzz/archive/corpus/` 双轨 Fuzz/ASan；新建 `cmake/ofsl-fmt.cmake`(`ofsl_fmt_header_only` 不定义 `fmt::fmt`)私有接入 `soci` `fmt v12.1.0` |
| 清理 `thread_safe false` 误伤资源状态 | 破坏 `VIR-021` 线程安全保证 | 严守 `verify-ir.mjs:368-421` 仅清全部无 `resource` 纯值方法（实测 111 处，保留 `resource` 闭包与 14 处 `ownerCleanup`），跑量化并发压测 |
| 宿主机交叉链缺口或与 `v2.21` 写冲突 | 缺 macOS/NDK 阻塞封版或共享注册表覆盖 | 无宿主机交叉冒烟与 `macOS`/`linux-aarch64` 标 `pending`（6 维静态 100% PASS）；共享表由唯一合龙员串行修改 |
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/plan0014-no-ext-and-archive-sec: 方案A 100%零新增三方库(禁_ext/公开三方符号/改third_party/)：放弃libarchive/mpdecimal/RAR；ofsl_archive(48000)零STL纯C++自研TAR(USTAR/PAX/GNU)+ZIP(ZIP64+Local-CD一致性校验)直链ofsl_{zlib,zstd,bzip2,liblzma}并拒symlink/hardlink/设备/setuid/保留名/ADS/UNC/C:relative/\\?\；numeric Decimal仿numeric_bigint_core.cpp零STL自研；text_utils(50000)经cmake/ofsl-fmt.cmake ofsl_fmt_header_only私有接入soci fmt v12.1.0；crypto_otp(51000)/jose(52000)复用Botan 3.7.1; bind=feature/wave0-rfc-and-oss-confirm,feature/wave1b-archive-package,feature/plan-draft
- policy/plan0014-ssrf-tls-ipc-mmap-dos: 依SEC-03..31：MIME+multipart归network_http；network_tls/cidr共享3000(tls强挂IP pinning+3xx+STARTTLS)；filesystem_glob(53000)/walkDir落filesystem_meta.ofsl.ts/mmap(54000,<=256M)/terminal(55000)/ipc(49000,强requires+对端认证)；既有collections直接增量Ordered*+BitSet；ofsl_crypto增crypto_otp(51000)/jose(52000)(同步Base32，禁alg:none/jku/x5u、显式白名单、P1363/常时间/严格JSON/Uint8Array+secure_zero、无OAuth/OIDC)与自研Decimal/text_utils(50000)限额; bind=feature/wave1c-ofstd-decimal-collections-text,feature/wave1d-net-fs-tty-ipc-primitives,feature/plan-draft
- policy/plan0014-async-concurrency-and-sandbox: Native在单模块二进制单元内合并4处uv_loop_t(ofsn_async_executor.cpp:460/network_native_runtime.hpp:208/execution_timer_core.cpp:518/probeLoop)至ofsn_async_executor(禁进程级全局共享loop)并消轮询，WASM维持单线程微任务；清全部无resource纯值方法thread_safe false(现网实测111处，保留resource闭包与14处ownerCleanup)；RFC-0054流默认Chunk 64K-1M/高水位4 MiB(wasm32<=16 MiB，64 MiB仅硬顶)/值拷贝桥，CancellationToken禁跨二进制；Wave 2跑双轨fuzz/并发压测/Plan0049负测/自带ASan+UBSan，无宿主机移动与macOS/aarch64标pending(6维静态100% PASS)，唯一合龙员合龙; bind=feature/wave1a-async-stream-protocol,feature/wave2-security-p5-and-seal-222,feature/plan-draft
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/wave0-rfc-and-oss-confirm: done: Wave0 审批RFC/离线入仓(mpdecimal/libarchive)/零冗余库确认; type=doc; files=docs/rfc/README.md; tests=docs/rfc/README.md
- feature/wave1a-async-stream-protocol: partial: 1A 单二进制单元合并 4 处 uv_loop_t/WASM 单线程/111 处无 resource 纯值 thread_safe 与 RFC-0054(64K-1M/4M/wasm<=16M)流; type=code; files=cpp/runtime/ofsn_async_executor.cpp,cpp/pal/network/network_native_runtime.hpp,cpp/core/execution_timer/execution_timer_core.cpp,cpp/pal/network/network_unified_server_provider.cpp; tests=scripts/ci/ofsl-ci.mjs
- feature/wave1b-archive-package: partial: 轨 1B ofsl-archive 独立二进制（64M/256M/10000，4G/64G，100:1，ZIP Header/CD 一致性，拒 C:relative/\\?\）; type=code; files=ofsl/registry/modules.json; tests=scripts/ci/ofsl-ci.mjs
- feature/wave1c-ofstd-decimal-collections-text: partial: 1C decimal/collections增量/text_utils(soci fmt)/crypto_otp+jose/Base32; type=code; files=ofsl/registry/modules.json; tests=scripts/ci/ofsl-ci.mjs
- feature/wave1d-net-fs-tty-ipc-primitives: partial: 1D network_http(MIME+multipart)/tls/cidr、filesystem_glob+walkDir/mmap、terminal 与 ipc; type=code; files=ofsl/registry/modules.json,cpp/pal/process/posix/process_posix.cpp; tests=scripts/ci/ofsl-ci.mjs
- feature/wave2-security-p5-and-seal-222: partial: SEC 负测/通用语料/并发压测/自带 ASan/Plan0049 夹具/唯一合龙封 2.22.0; type=code; files=package.json,docs/_tooling/plan/0049-runtime-authorization-system-development-plan.md; tests=scripts/ci/ofsl-ci.mjs
- feature/plan-draft: done: Plan0014 v0.7.0 crypto_otp+jose/collections增量/复用soci fmt对齐; type=doc; files=docs/_cross-module/plan/0014-ofsl-v2-22-async-model-and-stdlib-core-plan.md; tests=docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md,docs/_cross-module/spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/plan0014-v222-acceptance: pass: v2.22(Plan0014/RFC-0044,0054,0058)严格按方案A 100%零新增三方库全量交付统一异步与流背压(4 loop单单元合并+111无resource纯值thread_safe收敛)、自研ofsl-archive(TAR/ZIP+ZIP64/Local-CD直链私有Layer 0)、自研Decimal/collections增量/text_utils(ofsl_fmt_header_only)/crypto_otp+jose(Botan 3.7.1)及零_ext系统原语(network_http MIME+multipart/network_tls+cidr/filesystem_glob+walkDir/filesystem_mmap/terminal/ipc)并获原独立只读审查官复核VERDICT PASS；实测：64单元/841方法6维全绿、100%零新库(维持22库零改third_party/)、G0 sourceApprovalDigest重签(30ea7655..., rowCount=617)、Win/Web/WSL 14 profiles编测PASS、Win/WSL双端ASan+UBSan 0报告、三轨13/13 Fuzz零崩溃、ci:fast 31/31 PASS；按授权全量三端release槽统一合龙至v2.25.0，无宿主机macOS/linux-arm64/android/ios交叉冒烟pending; tests=scripts/ci/ofsl-ci.mjs; covers=policy/plan0014-no-ext-and-archive-sec,policy/plan0014-ssrf-tls-ipc-mmap-dos,policy/plan0014-async-concurrency-and-sandbox; reviewed=OFSL-independent-audit; datetime=2026-12-25T20:00:00+08:00
- test/plan0014-wave0-accepted: pass: 2026-12-25 维护者批准方案A(100%零新库：自研TAR/ZIP直链ofsl_{zlib,zstd,bzip2,liblzma}、自研Decimal、ofsl_fmt_header_only，弃libarchive/mpdecimal/RAR)与RFC-0044/0054/0058直接accepted，校准4 loop/111纯值/walkDir与10单元号段，放行Wave 1; covers=policy/plan0014-no-ext-and-archive-sec,policy/plan0014-ssrf-tls-ipc-mmap-dos,policy/plan0014-async-concurrency-and-sandbox; reviewed=OFSL-maintainer; datetime=2026-12-25T07:00:00+08:00
- test/plan0014-v070-crypto-and-reuse: pending: ofsl_crypto下增crypto_otp(HOTP/TOTP)与crypto_jose(JWS验签+JWT Claims时间窗，禁alg:none/jku/x5u、显式白名单、P1363/常时间/Uint8Array+secure_zero、零OAuth/OIDC)复用Botan 3.7.1零新库并与Base32同步；明确Ordered*+BitSet直接增量扩充既有collections单元；固化零冗余开源库原则(优先复用soci内置fmt或标准接口，不重复引独立fmt)，待推进; covers=policy/plan0014-no-ext-and-archive-sec,policy/plan0014-ssrf-tls-ipc-mmap-dos,policy/plan0014-async-concurrency-and-sandbox; reviewed=OFSL-engineer; datetime=2026-12-21T02:30:00+08:00

### earlyDraftRecords [早期规划验收记录]
- test/plan0014-v060-loop-and-stdlib-fixes: pending: 修正 4 处 uv_loop_t（补 network_unified_server_provider.cpp:280 probeLoop）并限单模块二进制单元合并粒度、明确 RFC-0054 默认 64K-1M/4 MiB(wasm32 <=16 MiB)防 OOM、确立独立 ofsl_fmt+FMT_HEADER_ONLY 防 soci 冲突与 libarchive 锁 6 项 OFF+Wave 0 离线入仓、补入既有单元标准库小增量、统一无宿主机交叉冒烟 pending 口径并全绑 feature/plan-draft，待推进; covers=policy/plan0014-no-ext-and-archive-sec,policy/plan0014-ssrf-tls-ipc-mmap-dos,policy/plan0014-async-concurrency-and-sandbox; reviewed=OFSL-engineer; datetime=2026-12-21T01:25:00+08:00
- test/plan0014-v050-audit-convergence: pending: 重写 Native 单模块二进制单元唯一 uv_loop_t/WASM 单线程微任务与 145 处无 resource 收敛规则、补全 RFC-0054 流内存语义、对齐 MIME/terminal/filesystem_glob 命名、修正 SEC-03/04/05/13..15/18/30/31 与 Plan0049 夹具负测、改用通用双轨 fuzz runner 与修正 featureList 路径并补充唯一合龙员/验收矩阵，待推进; covers=policy/plan0014-no-ext-and-archive-sec,policy/plan0014-ssrf-tls-ipc-mmap-dos,policy/plan0014-async-concurrency-and-sandbox; reviewed=OFSL-engineer; datetime=2026-12-20T23:59:00+08:00
- test/plan-draft: pending: 已采纳二进制单元模型（archive 独立二进制单元、RFC-0054 流协议为跨二进制单元组合标准方式、跨二进制单元只传值）并同步审计修正与 Spec0003 门禁，待推进; covers=policy/plan0014-no-ext-and-archive-sec,policy/plan0014-ssrf-tls-ipc-mmap-dos,policy/plan0014-async-concurrency-and-sandbox; reviewed=OFSL-engineer; datetime=2026-12-20T22:40:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

completed (v2.22 方案 A 零新库代码/三端/ASan/Fuzz/ci:fast 31/31/独审 PASS；全量三端 release 槽按授权合龙至 v2.25.0)

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持 v2.22（64 单元 / 841 方法 6 维全绿 / 100% 零新增外部开源库）基线完好，进入下一里程碑 v2.23（Plan0015），并在 v2.25.0 统一合龙三端 --mode release 正式固定槽。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Wave 0/1A/1B/1C/1D/2.1 已全部勾选 `[x]`：100% 零新增三方库交付统一异步流（4 loop 合并 + 111 无 `resource` 纯值 `thread_safe`）、自研 `ofsl-archive`、自研 `Decimal`/`collections`/`text_utils`(`ofsl_fmt_header_only`)/`crypto_otp`+`jose` 与零 `_ext` 系统原语；实测 64 单元 / 841 方法 6 维全绿、G0 `sourceApprovalDigest` 重签（`30ea7655...`, `rowCount=617`）、Win/Web/WSL 14 profiles、双端 ASan+UBSan 0 报告、三轨 13/13 Fuzz、`ci:fast` 31/31 PASS 并获原独审官 `VERDICT: PASS`（参考 `Plan0013` 同口径，5 项 `type=code` feature 置 `partial` 并保持 `status: draft`；全量三端 release 槽按授权合龙至 `v2.25.0`）。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0.0 | 2026-12-25 | v2.22 方案 A 零新库终态交付与独审 PASS。
- 0.8.0 | 2026-12-25 | Wave 0 完成与方案 A 零新库落盘：批准 `RFC-0044`/`0054`/`0058` 直接转 `accepted`；放弃 `libarchive`/`mpdecimal`/RAR，改用零 STL 纯 C++ 自研 TAR/ZIP（直链 `ofsl_{zlib,zstd,bzip2,liblzma}`）与有界 `Decimal`；对齐 4 处 `uv_loop_t` 精确路径、111 处无 `resource` 纯值 `thread_safe`、`cmake/ofsl-fmt.cmake`(`ofsl_fmt_header_only`)、`filesystem_meta.ofsl.ts` `walkDir` 及 10 单元无冲突号段，勾选 `0.1` 并放行 Wave 1。
- 0.7.0 | 2026-12-21 | 决议 A4 与零冗余库/归属消歧：ofsl_crypto 下增 crypto_otp(HOTP/TOTP)与 crypto_jose(JWS 紧凑验签+JWT Claims 显式时间窗)，复用 Botan 3.7.1 零新增库，禁 alg:none/jku/x5u、显式白名单、P1363/常时间/严格 JSON/Uint8Array+secure_zero、无 OAuth/OIDC，与 text_codec Base32 同步；OrderedMap/OrderedSet/PriorityQueue/BitSet 明确直接增量扩既有 collections 单元；固化零冗余库原则，格式化优先复用 soci 内置 fmt 或标准接口不重复引独立 fmt。
- 0.6.0 | 2026-12-21 | 源码工程陷阱与标准库增量补强：Native loop 修正为 4 处(补 probeLoop)且明确限单模块二进制单元合并粒度；RFC-0054 明确默认 64K-1M/4 MiB(wasm32 <=16 MiB)防 OOM；独立 fmt 改用 ofsl_fmt+FMT_HEADER_ONLY 防与 soci 冲突；libarchive 锁 6 项 OFF 与 Wave 0 离线入仓；既有单元补 Base32/Percent-Encoding/Varint/Bit*/日历与 ISO Duration/walkDir/SemVer 2.0.0/ArgParser/multipart/ZIP Header-CD 校验；统一无宿主机交叉冒烟口径及 structuredRules 补绑 feature/plan-draft。
- 0.5.0 | 2026-12-20 | 审计收敛：重写 Native 唯一 uv_loop_t+消轮询/WASM 单线程异步模型与 145 处无 resource 收敛；补全 RFC-0054 流内存语义与跨单元 ID 取消；对齐 MIME(network_http)/terminal/filesystem_glob/decimal/Ordered* 归属与 6 维矩阵；修正 SEC-03/04/05/13..15/18/30/31、Plan0049 夹具负测、通用双轨 fuzz runner、featureList 错误路径并补充唯一合龙员与可执行验收矩阵。
- 0.4.0 | 2026-12-20 | 采纳二进制单元模型：明确 archive 独立二进制单元、RFC-0054 流协议为跨二进制单元组合标准方式，将跨单元/H3/P9 传句柄表述统一同步为跨二进制单元只传值。
- 0.3.0 | 2026-12-20 | 审计修正：细化 archive 限额为内存(64 MiB/256 MiB/10000)与流式落盘(4 GiB/硬顶 64 GiB)及膨胀比(100:1/硬顶 10000:1，>1 MiB 判定)、衔接 execution 单元，并将 TSan/LibFuzzer/CVE 扫描替换为并发压测/随仓语料/自带 ASan/人工 CVE 清单。
- 0.2.0 | 2026-12-20 | 挂载 Spec0003 SEC-03..31，嵌入 SSRF/TLS/IPC/归档/mmap/算法 DoS 硬指标及 Wave 2 TSan/LibFuzzer/CVE/Plan0049 门禁，feature 全置 pending。
- 0.1.0 | 2026-12-20 | 初版：建立 OFSL v2.22 统一异步与流协议、核心语言标准库与系统原语方案。
- 0.1 | 2026-12-20 | 创建最小 PlanV1 骨架。
