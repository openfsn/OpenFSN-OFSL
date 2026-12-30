---
id: ofsl-root-index-tasklist
type: doc.tasklist
protocol: aiep@1.0
template: TaskListV1
status: active
module: root
version: "1.84"
datetime: "2026-12-21T17:45:00+08:00"
---

# title [OFSL 根级共享任务索引、原有二十项任务身份优先级状态映射和完整历史入口]
> 要求：用一句话概括本任务队列覆盖的项目或范围。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本文是 OFSL 根级共享任务索引，保留原有 20 项任务身份与状态映射并同步 `2.25.0`（`RG-Tech` 三端 179 包冻结槽）与 `2.25.1` 硬化验收、待收口及待授权任务入口。

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/README.md](../../README.md)

## overview [说明]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文档是 OFSL 根级共享任务索引；原有20个TaskID及已记录状态摘要见[当前任务分片](./2026/10-tasklist.md)，rawSHA256=56e1549bf0e9c89695e6824b2035da93697fc6a16e5df692c367cec2b48d992e。当前仓库历史冻结槽 `2.10.1`/`2.15.0`/`2.19.0`/`2.20.0`（140 包）与 `2.25.0`（`RG-Tech` 三端 179 包：Win 59 / Linux 59 / Web 61，`sourceCommit=d72717b33`，全部 SHA-256 读回 0 误差）原封完好；2026-12-28 经维护者授权升版至 `2.25.1` 完成全仓硬化与三端全量验证（81 单元 / 954 方法 / 41 `activeProfiles`，`ofstd` 14 单元，22 仓内三方库 / 21 生产 SBOM 零新增），当前待办聚焦独立只读终审、红线 12 收口确认及经授权后的提交、`2.25.1` 封印、`RG-Public` 与发布。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

2026-10-08 对旧索引进行结构迁移；2026-12-21 至 2026-12-27 依次完成 `v2.20.0`（140 包封印）及 `v2.21`–`v2.25.0` 方案 A 零新库全线交付与 `2.25.0` `RG-Tech` 三端 179 包封版；2026-12-28 授权升版 `2.25.1` 完成 SSOT/硬编码清零、HTTP/2、Win/Linux 硬件持久化与安全 PAL、`app_deeplink`/WASM/Browser OPFS 双变体及 `FAST_STAGES` 33 / `FULL_STAGES` 54 三端全绿验证。原有 20 个任务身份、标题及已记录优先级/状态保持逐项完整。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 维护者、AI 协作代理和 AIAudit 审计流程；读者可从当期分片核对原有任务身份与记录状态，并通过 `Plan0011`/`Plan0017`、根进度索引与 `docs/rfc/README.md` 追踪 `2.25.0` 冻结槽及 `2.25.1` 收口与待授权事项。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本索引仅列出原有20项中最近10个具备优先级和状态记录的任务，不创建、删除、重分类或更新原任务分片。task-015 原文缺少优先级与状态，仍完整保留在当前分片及[迁移前完整备份](./0000-index-tasklist-original-20261008.raw.txt)，rawSHA256=8c86ca3f2cdfaac8ff0461f7df6be0c0f1b2b6c388540eb3b10dd4296d5c916e。
## tasks [任务队列]
> 要求：每个任务一个三级标题，格式 ### task-NNN [标题]，NNN 为三位数字序号，从 001 起递增，不复用已删除的序号。条目正文用无序列表写：优先级（用说明节声明的词表）、状态（用说明节声明的词表）、关联项（可选，引用进度表工作项的 id）、验收（写可验证的完成判据）。普通任务文档须至少保留一条合法任务；metadata.module=root 的规范根索引可在初始化时没有近期条目，但必须使用空分片 sentinel，且近期区唯一内容为 `- 暂无近期条目。`，不得留白或伪造条目。根索引近期任务须简短，并链接合法 TaskListV1 分片及目标原始 rawSHA256。已完成任务的归档由维护者通过受管文档流程执行。任务子项中的步骤仍用 GFM 复选框 `- [ ]` 和 `- [x]`；不改变 `### task-NNN` 标题格式。

### task-020 [Plan0042 v2公开命名规则与资源生命周期]
- 优先级：P1
- 状态：todo
- 验收：原文条件见[当前分片](./2026/10-tasklist.md)，rawSHA256=56e1549bf0e9c89695e6824b2035da93697fc6a16e5df692c367cec2b48d992e。
### task-019 [canonical Context C ABI 单接口切换]
- 优先级：P0
- 状态：done
- 验收：原文条件见[当前分片](./2026/10-tasklist.md)，rawSHA256=56e1549bf0e9c89695e6824b2035da93697fc6a16e5df692c367cec2b48d992e。
### task-018 [filesystem 依赖影响与跨模块回归]
- 优先级：P1
- 状态：todo
- 验收：原文条件见[当前分片](./2026/10-tasklist.md)，rawSHA256=56e1549bf0e9c89695e6824b2035da93697fc6a16e5df692c367cec2b48d992e。
### task-017 [OFSC 6.3 所需 OFSL 同步 SDK 交付]
- 优先级：P1
- 状态：todo
- 验收：原文条件见[当前分片](./2026/10-tasklist.md)，rawSHA256=56e1549bf0e9c89695e6824b2035da93697fc6a16e5df692c367cec2b48d992e。
### task-016 [frozen v1 兼容生成器与 CallbackScope 收口]
- 优先级：P0
- 状态：done
- 验收：原文条件见[当前分片](./2026/10-tasklist.md)，rawSHA256=56e1549bf0e9c89695e6824b2035da93697fc6a16e5df692c367cec2b48d992e。
### task-014 [ID Snowflake64 与通用接入链验针]
- 优先级：P1
- 状态：doing
- 验收：原文条件见[当前分片](./2026/10-tasklist.md)，rawSHA256=56e1549bf0e9c89695e6824b2035da93697fc6a16e5df692c367cec2b48d992e。
### task-013 [platform系统API封装与编译链复用验收]
- 优先级：P1
- 状态：doing
- 验收：原文条件见[当前分片](./2026/10-tasklist.md)，rawSHA256=56e1549bf0e9c89695e6824b2035da93697fc6a16e5df692c367cec2b48d992e。
### task-012 [OFSTD v2 TypeScript 与 C++ 消费者示例]
- 优先级：P1
- 状态：doing
- 验收：原文条件见[当前分片](./2026/10-tasklist.md)，rawSHA256=56e1549bf0e9c89695e6824b2035da93697fc6a16e5df692c367cec2b48d992e。
### task-011 [OFSL v2 Vault可复用库驱动实战验收]
- 优先级：P0
- 状态：todo
- 验收：原文条件见[当前分片](./2026/10-tasklist.md)，rawSHA256=56e1549bf0e9c89695e6824b2035da93697fc6a16e5df692c367cec2b48d992e。
### task-010 [OFSL v2 Breaking Public Surface]
- 优先级：P0
- 状态：doing
- 验收：原文条件见[当前分片](./2026/10-tasklist.md)，rawSHA256=56e1549bf0e9c89695e6824b2035da93697fc6a16e5df692c367cec2b48d992e。

## shardingPolicy [分片策略]
> 要求：根任务索引的实际摘要写在 overview.purpose；近期区最多 10 条紧凑任务，每条都链接合法 TaskListV1 分片及目标原始字节 rawSHA256。初始索引使用 currentShard: empty; rawSHA256=empty，近期区唯一内容为 `- 暂无近期条目。`，不编造分片或摘要。维护者按既有 maxEntries 与原始 UTF-8 容量约定通过受管文档流程滚动分片；默认读取摘要、近期入口和命中分片。

- index: summary=overview.purpose; recentEntries=tasks; currentShard=shardingPolicy.currentShard; rawSHA256=shardingPolicy.currentShard.rawSHA256
currentShard: [root-tasklist.md](./2026/10-tasklist.md); rawSHA256=56e1549bf0e9c89695e6824b2035da93697fc6a16e5df692c367cec2b48d992e

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### originalBytes [迁移前完整原始字节]
- 来源：[0000-index-tasklist-original-20261008.raw.txt](./0000-index-tasklist-original-20261008.raw.txt)；长度 22732 bytes；rawSHA256=8c86ca3f2cdfaac8ff0461f7df6be0c0f1b2b6c388540eb3b10dd4296d5c916e。该文件保留本次迁移前完整20项任务、全部验收文本、关联项、子项和历史。

### migration [本次结构迁移记录]
- 2026-10-08：本次只迁移根索引结构与既有20个TaskID摘要；本次迁移无新增任务状态。
- failedInvocation：aiaudit doc repair-index --file docs/root/tasklist/0000-index-tasklist.md --json 返回 doc-index-repair-target-invalid（TaskListV1 不受该命令支持，仅支持 LogV1）；未写源文件。
- failedInvocation：aiaudit doc update --file docs/root/tasklist/0000-index-tasklist.md --section tasks --json 因旧索引未通过 Document Gate 被拒绝；未写源文件。

### v2251CloseoutAndPending [2026-12-28 2.25.0 冻结槽与 2.25.1 收口及待授权事项]
- 历史冻结固定槽：`2.10.1`、`2.15.0`、`2.19.0`、`2.20.0`（140 包，基线 `0cbe51754`）与 `2.25.0`（`RG-Tech` 三端 179 包：Win 59 / Linux 59 / Web 61，`sourceCommit=d72717b33`，全部 SHA-256 读回 0 误差）原封未动；方案 A 零新增三方库（22 仓内三方库 / 21 生产 SBOM，7 个重型多媒体库及 `media_image`/`media_audio` 移出且跳过 `RFC-0062`），全仓 81 单元 / 954 方法 / 41 `activeProfiles`（`ofstd` 14 单元）。
- `2.25.1` 已完成（三端全绿）：①SSOT/7 处旧版本硬编码/5 处清单依赖漂移清零、7 处 `<llvm-root>` 收敛至 `llvm-toolchain.mjs`、补齐 10 模块 54 条 `vectors/` 并强制非空校验；②`network_http` 真 HTTP/2（`libcurl+nghttp2+aws-lc+libuv`、`CURLPIPE_MULTIPLEX`，修 `ofsn_context.cpp` 并发 TLS 解析 `try_to_lock` 缺陷，Win/Linux 9 项 H2 场景全绿）；③Win/Linux 硬件持久化与安全 PAL（CNG PCP TPM 2.0/KSP/DPAPI、`/dev/tpmrm0`、Botan AEAD、`TPM2_Quote`、Windows Hello `webauthn.dll`，不含 Android/iOS）；④`app_deeplink` 四端真启动、WASM `app_*` 真状态及 `@openfsn/ofsl-filesystem@2.25.1` Browser OPFS 双变体（默认 `ofsl_filesystem.wasm` + `ofsl_filesystem_opfs.wasm`，Chromium 双 origin 8/8 通过）；⑤CI 接入 `FAST_STAGES` 33 / `FULL_STAGES` 54，`ci:fast` 33/33、`ci:tooling` 额外 3 阶段、Win Native FULL（含 4 套 `clang-cl` ASan+UBSan）、WASM & Browser 13/13 FULL（含 42 包 `check:sdk-purity`）与 WSL `Ubuntu-24.04` 跨端全绿（含 `http2-e2e`、11 项自包含、3 套 GCC 13.3 ASan+LSan+UBSan）。
- 待决策与待授权项：①独立只读终审；②红线 12 收口确认；③经维护者授权后的 Git 提交、`2.25.1` 三端固定槽封印、`RG-Public`、`check:post-publish` 与 `git push deploy main`；④客观边界：历史 `baseline/release/` 缺失及无宿主机扩展平台（`macOS`/`linux-aarch64`/`Android`/`iOS`）保持 `pending`。
