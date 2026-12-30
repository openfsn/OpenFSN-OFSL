---
id: ofsl-root-index-progress
type: doc.progress
protocol: aiep@1.0
template: ProgressV1
status: active
module: root
version: "2.63"
datetime: "2026-12-29T15:05:00+08:00"
---

# title [OFSL 根级共享进度索引、Plan0042 八项状态与完整历史入口]
> 要求：用一句话概括本进度表覆盖的项目或范围。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。软件项目示例：开发进度表；文档项目示例：书稿进度表。

本文是 OFSL 根级共享进度索引，当前摘要 `Plan0042` 历史八项状态并同步 `2.25.0`（`RG-Tech` 三端 179 包冻结槽）与 `2.25.1` 硬化开发及三端验收实态。

## overview [说明]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文档是 OFSL 根级共享进度索引，摘要 Plan0042 featureList 的8项历史状态（6 pending、2 partial，详情见[当前摘要分片](./root-progress.md)，rawSHA256=220f337e84c7ea7c7cf9d21bbfbfda62d2e3151808cab61dea1b8b17440d300b），并同步记录：历史冻结固定槽 `2.10.1`/`2.15.0`/`2.19.0`/`2.20.0`（140 包）与 `2.25.0`（`RG-Tech` 三端 179 包，`sourceCommit=d72717b33`）完好未改；方案 A 零新库（22 库/21 生产 SBOM，重型多媒体移出且跳过 `RFC-0062`）全仓达 81 单元 / 954 方法 / 41 `activeProfiles`（`ofstd` 14 单元）。`2.25.1` 已完成本地合规提交（`d24640f3b1a6bc460b5d2a4e6964ebafe4d69d17`）、原独立只读终审 `VERDICT: PASS`（11/11 CLOSED）及三端 41-profile `--mode release` 正式固定槽封印（179 包全量 SHA-256 读回 0 误差：Win 59 / Linux 59 / Web 61，详见 `reconciliation` 三份 `delivery-receipt.json` SHA-256）；仍未执行 `RG-Public`、`check:post-publish` 与 `git push deploy main`。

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

- 2026-12-29（2.25.1 本地合规提交、终审 PASS 与三端 179 包正式固定槽封印）：提交 `d24640f3b1a6bc460b5d2a4e6964ebafe4d69d17`，原独立只读终审 `VERDICT: PASS`（11/11 CLOSED），`dist/*/2.25.0/` 冻结槽完好未改。完成三端 41-profile `--mode release` 179 包封印与全量 SHA-256 读回 0 误差：`dist/windows-x64/2.25.1/` 59 包/2,562 组件文件（`v2251-win-final`，`delivery-receipt.json` SHA-256=`cd70d26a3ca13e5f7d801fe94bd45e98ff3abaaf89c074716f70a24949200b39`）；`dist/linux-x64/2.25.1/` 59 包/2,472 清单文件（`v2251-linux-final`，WSL ext4 两轮完全比特可复现，`delivery-receipt.json` SHA-256=`f26d39fa3a36fd58ca68809ca2105a26a483728e2028833713bdce8b3ea85b6d`）；`dist/web/2.25.1/` 61 包/5,639 组件文件/84 `.wasm` 全过 `WebAssembly.validate`（含 `@openfsn/ofsl-filesystem` OPFS 双产物与 `check:sdk-purity` PASS，`v2251-web-final`，`delivery-receipt.json` SHA-256=`967eb3fc06c985768fb93cc391b5ff7d4beadfa67caaa0118acd2bf8017e3822`）。仍未执行 `RG-Public`、`check:post-publish` 与 `git push deploy main`；历史 `baseline/release/` 缺失与无宿主机扩展平台仍 `pending`。
- 2026-12-28（2.25.1 全仓硬化与三端验收全绿）：授权升版 `2.25.1`，完成 SSOT/硬编码/5 处依赖漂移清零与 54 条新 `vectors/`、`network_http` 真 HTTP/2 与 `ofsn_context` 并发锁修复、Win/Linux 硬件持久化与安全 PAL（CNG/TPM2/AEAD/`TPM2_Quote`/`webauthn.dll`）、`app_deeplink` 四端真深链、Browser OPFS 双变体（Chromium 8/8）及 CI 54 阶段（Win/WSL/WASM 与 4 套 `clang-cl` + 3 套 GCC 13.3 Sanitizer 全绿）。
- 2026-12-27（v2.25.0 RG-Tech 封版）：Plan0017 1.0.0/RFC-0063 1.2.0 方案 A 零新库（81 单元/954 方法/41 profiles，ofstd 14 单元，22 库/21 SBOM），三端 179 包（d72717b33）读回 0 误差、ci 48/48 与独审 PASS。
- 2026-12-21..26（v2.20.0–v2.24 逐版交付与独审 PASS）：v2.20.0（140 包，0cbe51754）与 v2.21–v2.24（54→64→72→79 单元）均零新库通过三端验证、Fuzz、Sanitizer 与独审。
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
