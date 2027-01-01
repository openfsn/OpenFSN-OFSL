---
id: ofsl-root-index-progress
type: doc.progress
protocol: aiep@1.0
template: ProgressV1
status: active
module: root
version: "2.65"
datetime: "2027-01-02T05:05:00+08:00"
---

# title [OFSL 根级共享进度索引、Plan0042 八项状态与完整历史入口]
> 要求：用一句话概括本进度表覆盖的项目或范围。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。软件项目示例：开发进度表；文档项目示例：书稿进度表。

本文是 OFSL 根级共享进度索引，当前摘要 `Plan0042` 历史八项状态并同步 `2.25.0`（`RG-Tech` 三端 179 包冻结槽）与 `2.25.1` 硬化开发及三端验收实态。

## overview [说明]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文档是 OFSL 根级共享进度索引，摘要 Plan0042 featureList 的8项历史状态（6 pending、2 partial，详情见[当前摘要分片](./root-progress.md)，rawSHA256=220f337e84c7ea7c7cf9d21bbfbfda62d2e3151808cab61dea1b8b17440d300b），并同步记录：历史冻结固定槽 `2.10.1`/`2.15.0`/`2.19.0`/`2.20.0`（140 包）、`2.25.0`（179 包，`d72717b33`）与 `2.25.1`（179 包固定槽，`d24640f3b1a6bc460b5d2a4e6964ebafe4d69d17`，Win `cd70d26a...`/Linux `f26d39fa...`/Web `967eb3fc...`）均只读完好；全仓 81 单元 / 954 方法 / 41 `activeProfiles`（方案 A 零新库，22 库/21 SBOM）。当前按 `RFC-0064`/`Plan0052` 已完成 `3.0.0` 全部编码、Unified CMake 单树提速与三端 `dist/{windows-x64,linux-x64,web}/3.0.0/` 本地正式交付槽（`stage: release`, `status: local-component-delivery`）封印及全量门禁验收（Win 59 包 4/4 PASS / 7/7 槽 0 错；Linux 59 包 / 2,708 文件 Unified 4 次 configure / 3 门禁 0 错 / 8/8 槽 0 错；Web 61 包 Unified 17m40s ~6x 提速 / 60/60 purity / 84/84 `.wasm` / 59/59 API v2 / 8/8 槽 0 错），已就绪供 OFSC 消费；`RG-Public` 公开发布与 `git push` 仍保持 `pending`。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

2026-10-08 对旧索引进行结构迁移；2026-12-21 至 2026-12-27 依次闭环 `v2.20.0`（140 包封印）及 `v2.21`–`v2.25.0` 方案 A 零新库全线交付与 `2.25.0` `RG-Tech` 三端 179 包封版；2026-12-28 经维护者授权升版至 `2.25.1` 保护 `2.25.0` 冻结槽并完成全仓硬化与三端全量验收。既有 Plan0042 摘要与原始字节备份完整保留。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 维护者、AI 协作代理和 AIAudit 审计流程；读者可从当期分片核对 Plan0042 的八项状态，并回到对应计划与 `docs/rfc/README.md` 核验最新基线。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本索引提供 Plan0042 八项历史摘要及当前阶段对账入口，不代表正式对外 `RG-Public` release。完整既有各模块状态与全部历史仍按原字节保存在[迁移前完整备份](./0000-index-progress-original-20261008.raw.txt)，rawSHA256=f56178ebae589bc6d6ad8480d5aa9b1e35b05a006348c4c3dd3b6328e01017ee；未删除或重分类任何原历史条目。
## reconciliation [最近对账]
> 要求：记录最近一次对账：写明对账日期（YYYY-MM-DD 格式）、核对方式与结论。对账指逐项核对工作项状态与当前实际产出是否一致。多次对账按时间倒序排列（最新在上），过旧的对账记录移出至同模板的归档文档。

- 2027-01-02（3.0.0 Unified 提速与三端正式槽封印验收）：完成 Unified CMake 单树提速（Linux 4 次 configure；Web 实测 **17m40s** 提速 ~6x，2 次 configure），三端 `dist/*/3.0.0`（`stage: release`, `status: local-component-delivery`）封印并通过全量门禁：Win（59 包 `6d6c41a3` `v300-win-final`，`delivery` `a3010317...`）4/4 PASS / 7/7 槽 0 错；Linux（59 包/2,708 文件 `d36f2a44` `v300-linux-final`，`delivery` `216888bd...`）3 门禁 `failureCount: 0` / 8/8 槽 0 错；Web（61 包 `6109167b` `v300-web-final`，`delivery` `2b438ae2...`）60/60 purity / 84/84 `.wasm` / 59/59 API v2 / 8/8 槽 0 错（完整收据字节与 SHA-256 见 `appendix` `v300SealedReceipts`、`0052` 与 `0002`）。`2.25.1` 冻结槽字节未动；`RG-Public` 与 `git push` 仍 `pending`。
- 2026-12-31（3.0.0 初轮联调）：按 `RFC-0064`/`Plan0052` 完成 Batch 1–4 与三端 `dev-3.0.0` 全绿，产出 OFSC 指南 `docs/_tooling/universal/0002-ofsc-v3-c-abi-consumer-guide.md`。
- 2026-12-29（2.25.1 提交、终审 PASS 与三端 179 包封印）：提交 `d24640f3b1a6bc460b5d2a4e6964ebafe4d69d17`，独审 PASS（11/11 CLOSED），`2.25.0` 冻结槽未改。三端 `--mode release` 179 包 SHA-256 读回 0 误差：Win `dist/windows-x64/2.25.1/` 59 包/2,562 文件（`v2251-win-final`，`cd70d26a3ca13e5f7d801fe94bd45e98ff3abaaf89c074716f70a24949200b39`）；Linux `dist/linux-x64/2.25.1/` 59 包/2,472 文件（`v2251-linux-final`，`f26d39fa3a36fd58ca68809ca2105a26a483728e2028833713bdce8b3ea85b6d`）；Web `dist/web/2.25.1/` 61 包/5,639 文件/84 `.wasm`（`v2251-web-final`，`967eb3fc06c985768fb93cc391b5ff7d4beadfa67caaa0118acd2bf8017e3822`）。`RG-Public`/`git push deploy main`/无宿主机平台仍 `pending`。
- 2026-12-28（2.25.1 硬化与三端全绿）：升版 `2.25.1`，清零 SSOT/硬编码/5 处依赖漂移+54 向量、HTTP/2 与并发锁修复、Win/Linux 安全 PAL、`app_deeplink`、OPFS 双变体及 CI 54 阶段+Sanitizer 全绿。
- 2026-12-27（v2.25.0 RG-Tech 封版）：Plan0017/RFC-0063 方案 A 零新库（81 单元/954 方法/41 profiles，22 库/21 SBOM），三端 179 包（`d72717b33`）读回 0 误差、ci 48/48 与独审 PASS。
- 2026-12-21..26（v2.20.0–v2.24）：v2.20.0（140 包，`0cbe51754`）与 v2.21–v2.24（54→79 单元）均零新库通过三端验证、Fuzz、Sanitizer 与独审。
- 2026-10-08/20：S48 本机双根通过；下表八项及分片为 2026-10-08 Plan0042 历史快照（6 pending、2 partial），完整旧索引见附录备份。
## statusLegend [状态图例]
> 要求：声明状态符号图例，四个符号必须齐备：✅ 已落地、🟡 简化形态、❌ 未实现、📋 后续项。工作项状态表的状态列只使用这四个符号。

- ✅ 已落地
- 🟡 简化形态
- ❌ 未实现
- 📋 后续项
## itemStatus [工作项状态]
> 要求：每个工作项一个三级标题，格式 ### itemId [名称]，itemId 用简短英数 id 且全文唯一。子节正文放该工作项的状态表，表头为 项、状态、备注三列，状态列只使用状态图例中的符号。普通进度文档须至少保留一个工作项；metadata.module=root 的规范根索引可在初始化时没有近期条目，但必须使用空分片 sentinel，且近期区唯一内容为 `- 暂无近期条目。`，不得留白或伪造条目。根索引近期表每条工作项都要紧凑，并在备注中链接合法进度分片及其原始 rawSHA256。本节接近容量上限时，维护者通过受管文档流程迁移已完结工作项。

### plan0042 [Plan0042 八项 feature 状态摘要]
- 分片：[root-progress.md](./root-progress.md); rawSHA256=220f337e84c7ea7c7cf9d21bbfbfda62d2e3151808cab61dea1b8b17440d300b
| 项 | 状态 | 备注 |
|---|---|---|
| feature/governance | 📋 | Plan0042 原始状态摘要见当前分片；[root-progress.md](./root-progress.md); rawSHA256=220f337e84c7ea7c7cf9d21bbfbfda62d2e3151808cab61dea1b8b17440d300b |
| feature/ledger | 📋 | Plan0042 原始状态摘要见当前分片；[root-progress.md](./root-progress.md); rawSHA256=220f337e84c7ea7c7cf9d21bbfbfda62d2e3151808cab61dea1b8b17440d300b |
| feature/version-surface | 📋 | Plan0042 原始状态摘要见当前分片；[root-progress.md](./root-progress.md); rawSHA256=220f337e84c7ea7c7cf9d21bbfbfda62d2e3151808cab61dea1b8b17440d300b |
| feature/semantic-rename | 📋 | Plan0042 原始状态摘要见当前分片；[root-progress.md](./root-progress.md); rawSHA256=220f337e84c7ea7c7cf9d21bbfbfda62d2e3151808cab61dea1b8b17440d300b |
| feature/compiler-generator | 🟡 | Plan0042 原始状态摘要见当前分片；[root-progress.md](./root-progress.md); rawSHA256=220f337e84c7ea7c7cf9d21bbfbfda62d2e3151808cab61dea1b8b17440d300b |
| feature/acronyms | 📋 | Plan0042 原始状态摘要见当前分片；[root-progress.md](./root-progress.md); rawSHA256=220f337e84c7ea7c7cf9d21bbfbfda62d2e3151808cab61dea1b8b17440d300b |
| feature/delivery | 🟡 | Plan0042 原始状态摘要见当前分片；[root-progress.md](./root-progress.md); rawSHA256=220f337e84c7ea7c7cf9d21bbfbfda62d2e3151808cab61dea1b8b17440d300b |
| feature/verification | 📋 | Plan0042 原始状态摘要见当前分片；[root-progress.md](./root-progress.md); rawSHA256=220f337e84c7ea7c7cf9d21bbfbfda62d2e3151808cab61dea1b8b17440d300b |

## shardingPolicy [分片策略]
> 要求：根进度索引的实际摘要写在 overview.purpose；近期区最多 10 条紧凑工作项，每条都链接合法 ProgressV1 分片及目标原始字节 rawSHA256。初始索引使用 currentShard: empty; rawSHA256=empty，近期区唯一内容为 `- 暂无近期条目。`，不编造分片或摘要。维护者按既有 maxEntries 与原始 UTF-8 容量约定通过受管文档流程滚动分片；默认读取摘要、近期入口和命中分片。

- index: summary=overview.purpose; recentEntries=itemStatus; currentShard=shardingPolicy.currentShard; rawSHA256=shardingPolicy.currentShard.rawSHA256
currentShard: [root-progress.md](./root-progress.md); rawSHA256=220f337e84c7ea7c7cf9d21bbfbfda62d2e3151808cab61dea1b8b17440d300b

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### originalBytes [迁移前完整原始字节]
- 来源：[0000-index-progress-original-20261008.raw.txt](./0000-index-progress-original-20261008.raw.txt)；长度 39935 bytes；rawSHA256=f56178ebae589bc6d6ad8480d5aa9b1e35b05a006348c4c3dd3b6328e01017ee。该文件保留本次迁移前完整索引，包含所有既有模块状态与历史。

### migration [本次结构迁移记录]
- 2026-10-08：本次只迁移根索引结构与 Plan0042 八项当期摘要；本次迁移无新增状态记录。
- failedInvocation：aiaudit doc repair-index --file docs/root/progress/0000-index-progress.md --json 返回 doc-index-repair-target-invalid（ProgressV1 不受该命令支持，仅支持 LogV1）；未写源文件。
- failedInvocation：aiaudit doc update --file docs/root/progress/0000-index-progress.md --section itemStatus --json 因旧索引未通过 Document Gate 被拒绝；未写源文件。

### v300SealedReceipts [3.0.0 三端正式交付槽封印收据表]

三端正式槽均为 `stage: release`、`status: local-component-delivery`（`RG-Public` 与 `git push` 仍 `pending`）：

| 平台正式槽 | `sourceCommit` / 候选 ID | `delivery-receipt.json` (B / SHA-256) | `evidence/candidate-receipt.json` (B / SHA-256) | `evidence/installed.lock.json` (B / SHA-256) |
|---|---|---|---|---|
| `dist/windows-x64/3.0.0`（59 包） | `6d6c41a37c96793ef0694b044c5f7e96db209a2f` / `v300-win-final` | `34036` / `a3010317e110f81e813fd4a7935d7fd28e85f763bbd0c71b30a77405330148df` | `33622` / `c439fbe8080fe1b40749d5d073f207d65676db66ccebfe2af9dee1df63725ad2` | `38557` / `320d8fcdf38a9fcaed7fc58d019a78d9b2c9b7a6e2ae9d2e48463b26960b10d9` |
| `dist/linux-x64/3.0.0`（59 包 / 2,708 文件） | `d36f2a44d9f04dbfb3c6e2bc8be08f5380b3ee61` / `v300-linux-final` | `33921` / `216888bd0fa5354933cbd2a64000882eff61dc9f37c2a054d004ffe4d80a9d98` | `33507` / `7d248749855b0cac31f7386bc5756dc0552d6e1473fc90a3aeb10e3cb55a63f0` | `38442` / `a3c87e32e2a3f2e364f9b1c9d51c525d17de9fa70bdee6b9074161a6784d1214` |
| `dist/web/3.0.0`（61 包） | `6109167be337d1816b3c20912fe25aca68ea1a7d` / `v300-web-final` | `34406` / `2b438ae2c7b5cef87b929e399ed4977d04392b6e2e8764fe7561e5e8f5541a57` | `33992` / `16010bca944e521383bd2f372928608c2a59c8f75a60b97e4bc8267dc211bafa` | `41359` / `4a8701725389e08da7352bd44b3e4b6ad771b182d0edab0af199dc67078f93d1` |

历史 `2.25.1` 冻结槽字节未动：Win `cd70d26a3ca13e5f7d801fe94bd45e98ff3abaaf89c074716f70a24949200b39`、Linux `f26d39fa3a36fd58ca68809ca2105a26a483728e2028833713bdce8b3ea85b6d`、Web `967eb3fc06c985768fb93cc391b5ff7d4beadfa67caaa0118acd2bf8017e3822`。

### v300BuildAndVerification [3.0.0 Unified 构建提速与三端全量门禁验收摘要]

- **Windows（59 包）**：`node --test tests/release/v3NativeNoExceptionSmoke.test.mjs` **4/4 PASS / 0 skip**（Gate 1: 59 包/0 静态包装库/1748 头 0 禁词 0 悬空/58 API v2 2506 符号精确匹配/7/7 网络闭包；Gate 2: 59/59 C11；Gate 3: 58/58 C++20 `/EHs-c-`；Gate 4: 4/4 Windows CRT 矩阵 `/MT` `/MD` `/MTd` `/MDd`）；`openfsn.index.json` 7/7 槽回读 0 错。
- **Linux（59 包 / 2,708 文件）**：`d36f2a44` 仅较 `6d6c41a3` 增 Unified CMake 单树提速，产品 C ABI/SDK/API v2 源码 0 差异；Unified 单树 4 次 CMake configure（1 棵 shared 主树+3 棵延迟静态库 `uri`/`regexp`/`process`）；`verify-v3-native-packages.mjs --platform linux` **3 门禁 `failureCount: 0`**（Gate 1: 59 包/0 静态包装库/1748 头/58 API v2 2506 符号/7/7 网络闭包；Gate 2: 59/59 GCC C11；Gate 3: 58/58 `g++ -std=c++20 -fno-exceptions`）；`openfsn.index.json` 8/8 槽回读 0 错。
- **Web（61 包）**：`6109167b` 仅较 `d36f2a44` 增多目标 WASM 弹性超时预算，产品源码 0 差异；Unified 单树实测 **17m40s**（此前 1h43m，提速 ~6x），Emscripten configure 2 次（27.0s 主树+2.5s 隔离 OPFS 变体），support 包各打包 1 次；`check-sdk-purity` **60/60 PASS**；`84/84` `.wasm` 通过 `WebAssembly.validate`（默认 `ofsl_filesystem.wasm` 非 pthread 零污染+独立 `ofsl_filesystem_opfs.wasm`）；`59/59` Web API v2（2,759 符号、89/89 async `operationSymbols`、6 deferred、0 错）；`openfsn.index.json` 8/8 槽回读 0 错。
