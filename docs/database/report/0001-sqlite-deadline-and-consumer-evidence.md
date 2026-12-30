---
id: ofsl-database-sqlite-deadline-consumer-evidence
protocol: aiep@1.0
template: ReportV1
type: doc.report
status: draft
module: database
version: "1.0.0"
datetime: "2026-11-13T11:57:21+08:00"
---

# title [Plan0007 SQLite 截止、跨平台消费者与验收边界证据报告]
> 要求：用一句话概括报告核心发现或结论。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

记录 SQLite 截止、双 x64 验证包、独立消费者与 Web future 的已验事实及未闭门槛；不提升为 Plan0007 或 release 完成。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | Plan0007 唯一实施计划 |
| `overview` | 报告目的和边界 |
| `scope` | 本批覆盖平台与验收范围 |
| `methodology` | 原始日志和结果判读方式 |
| `findings` | Windows、Web、Native projection、OPFS、CI/WSL 事实 |
| `conclusions` | 已通过、失败与未验收范围 |
| `recommendations` | 后续 owner 行动 |
| `currentStatus` | 当前阶段及迁移的历史摘要 |
| `versionHistory` | 报告版本 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan0007 唯一实施计划](../../_cross-module/plan/0007-database-sqlite-mysql-unified-api-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

记录本批 SQLite 截止与消费者验证事实、失败和覆盖边界，供 Plan0007 后续门控复核。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

记录 RFC-0030 v0.3 之后的受控 Native/Web 验证；旧物理 50 ms 失败保留，最新按用户裁定允许轻微调度延迟。2026-11-14 已批准最小公开接线，随后收束为原编译链和既有权限体系内的薄封装。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

Plan0007 执行者、审查者及后续 CI、跨平台和正式消费者验收人员。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文汇总产品 `2.8.3` 的历史与本轮局部证据：既有基线 `255895cd6b9c8e45e49c171c4328ad113b322b15` 平台/CI 记录、`c436dfe0` 第一批 Core-only 历史及其后第二批 generated ABI Native 验证；不替代计划、候选、receipt、G0–G6 或 release 验收。

## scope [范围与边界]
> 要求：明确报告覆盖的系统、时间段、数据来源。列出不在范围内的内容。

最终 Native 产品为 `2.8.3`，Source S6=`a6e0e045129e685ac6ff15028b5c4737bd9336d6`，候选 `sqlite-public-native-x64-r6-20261114`。Windows x64 与独立 WSL2 Ubuntu 24.04.5 x64 从同一干净 S6 正式打包；四份显式权限上下文向量也在同一 S6，原制品无构建复验。R5、R3 的产品 Source、测试输入、收据及首次失败各保留原身份。

Web 使用同一 S6 的原生成链、同一 Core、SQLite 3.46.1 和 Windows Chrome 151；受控 WASM SHA-256 `7657ca559cff0581198c11408d31f5ad566343c4adec4d9efb9489b662a9fc40`。WASM 变化后只复验直接受影响的四个真实用例；其余旧用例保留原资产绑定，未声称整套新 WASM 重新运行。

原件入口见本地历史取证目录 `temp/db-formal-native-web-20261113/README.md`、`temp/db-formal-native-web-20261113/windows/README.md`、`temp/db-formal-native-web-20261113/linux/public-r6/README.md`。Ubuntu 26.04 保留，24.04 准入执行在 ext4。arm64、其余 required OS/浏览器、D05/D08 和 G0–G6/release 另列未完成。

## methodology [方法论]
> 要求：说明调查或分析采用的方法、工具、数据来源与验证手段。确保结论可复现。

核对原始 TAP、build/consumer JSON、浏览器 result、reference 与 execution JSON 的命令、退出码、业务结果、输入身份和副作用；保留首次失败与其后复验，不拼接证据。完整命令、哈希、原始路径及原 Plan 状态摘要见本地历史草稿 `temp/db-deadline-doc/report-draft.md` 及各原始 evidence root；该草稿只是辅助材料，正式结论以本报告与 Plan0007 为准。 staged SQLite Native 单轨验收使用 `pack:sdk -- --database-native-validation --module database --mode release --candidate-id <ID> --output-root <已创建的独立根> --output-target <当前 Native 目标>`，从干净源码生成 ZIP、平台索引和候选收据。按同一 Source、候选 ID 和目标绑定矩阵、归档字节与隔离安装。

## findings [发现]
> 要求：按重要性排列报告的核心发现。每条发现应有数据或证据支撑。

- **最终同候选双 x64 Native**：R6 在 Windows 和 Ubuntu 24.04 x64 同 S6 `pack:sdk --database-native-validation` 成功，Generator 各 63 项，Native 32/32、31/31。无构建矩阵 27/27、24/24，均无跳过；独立 `install:sdk`、Release CMake、公开 SDK/C ABI 两个独立写入/重开读回进程均 exit 0。两端读回 `persisted`，无映射、错 owner、越权、撤权等负例保持拒绝。实际上加载 DLL/SO 与安装包身份相同；ZIP 40/39 个项目、manifest/receipt/index/lock 逐字节核对。R6 与向量直接绑定同一 Source，不依赖私有 bootstrap 或另行 patch 测试输入。

- **最终 S6 Web**：正式 Generator 与验证 WASM 构建均 exit 0，JS 字节与旧版相同，新 WASM 修改了严格 C++20 UTF-8 路径转换。使用本仓短 profile `temp/dbwf3`，生成 TS SDK 持久化、迟到写 UNKNOWN、实际在途取消和排空 3/3；真实 OPFS 锁独立 50 ms 1/1。逻辑截止 50 ms，Core 选择 54.05–54.395 ms，Worker 发送 54.765 ms，页面收到 58.205 ms；排空约 1005 ms，原 UNKNOWN 不翻转，旧会话失效，迟到 take BUSY，重开读回为空且无重放。晚提交单次写只读回一行，未发生重复。清理成功、无遗留自有进程。新证据见取证索引。

- **Web 历史分层**：上游 4 秒初始化失败一律保留；缩短 Chromium profile 路径后，原 4 秒不变，真实 xRead 挂起时重入 BUSY 与生成 facade 读回通过。旧 500 ms 竞争用例实际 UNKNOWN（无提交确认），官方锁退避最初 300 ms、其次 600 ms，因此将竞争成功与独立 500 ms 确认分开。旧资产真实持锁 PENDING、释放后在实际 5000 ms 会话内提交、排空及读回已通过；独立 500 ms 的 ACK、完整 wire 与页面迟发、旧业务测试仍保留原资产绑定。

- **共享工程门禁**：先批量修复明确的 OFSTD 行号登记与中文注释；精确旧行和 18 个 Runtime 用途经独审，原 usage 0 处、原负例 8/8。`ci:tooling` r2 原 21/21 执行 exit 0、直接读回 passed，原件当时因原可选 symlink 测试漏报 EPERM 而 `executionComplete=false`；补实际错误码后一行原用例 20 pass/1真实 EPERM，最终 full 复验同一模板阶段，不拼成新的 tooling 证明。full r3 首次暴露 `std::filesystem::u8path` 三处在 MSVC `/WX` 和 em++ `-Werror` 下弃用；S6 改为等价 C++20 路径构造，以原测试严格 Native/WASM 4/4 复验，保留首败。未改权限规则、警告门禁或 VFS。

- **最终 CI 与正式读回**：Source S6 的 `npm run ci` full 33/33 阶段已执行通过、无复用、耗时 3226.2 秒。原执行引用 SHA-256 `360e6eec8080d8b56d73bd13c2f571a5a32a6dd6e705b3ac61bb69113fa51a46`。直接读回 `executionComplete=true`、`notExecuted=[]`；三个项目既定可选跳过阶段明示（package metadata、generator templates、platform P005）。动态输出/复用元数据仍 `partial=true`、`reuseMetadataComplete=false`。全局 AIAudit 原 `ofsl.full-ci` 返回 `ok=true`、`status=passed`、`persistStatus=persisted`，proof `f66aea2edddd2979a72ff44939bbfac0bc3b3b532c8cd11e6f3d8e88b58cc445`。本地 CI/proof 只绑定 S6 实际开发环境，不提升为正式 release 或历史 closeout。

## conclusions [结论]
> 要求：基于发现得出的结论。结论必须由发现直接支撑，不做无据推断。

SQLite 受控可信 Native 已完成 R6 双 x64 同候选正式验证包：打包、官方独立安装、原矩阵、公开 SDK/C ABI 写入及另一进程重开读回、库与包字节读回均通过。受控 Web 已完成 S6 新 WASM 四项直接回归，真实 50 ms 业务预算、独立页面通知、UNKNOWN、安全排空和不重放均有实际证据。复用原七 ABI/R1、同一 C++ Core、生成与交付链；没有另建权限体系、VFS、编译链或测试框架。

完整本地 CI 的 33 个必需阶段实际通过，原执行读回和 AIAudit 登记通过。工具链 r2 的 21 阶段通过与当时的 optional metadata 如实保留，未拼接成新 tooling proof。

D05/D08、arm64 等 required 平台、生产隔离及正式发布仍按所属计划，MySQL 保留 RFC-0026 真实隔离门禁，PostgreSQL 后置。历史 5 份 proof、5 份 receipt 缺失造成的 closeout ENOENT 尚未恢复；不以新 proof 冒充旧原件，4 个原有未暂存候选文件及旧证据保持原样。

## recommendations [建议]
> 要求：基于结论提出的可操作建议。每条建议应指明责任方和优先级。

1. **Runtime 宿主负责人**：D05 提供 Windows 测试主机、准确 OS build、负责人与非管理员 Broker/受限 guest 的真实启动认证、私有 IPC、受保护 root/DACL 及回滚范围。D08 提供 OS/浏览器版本、独立 profile、三个 loopback origin（39071/39072/39073）的许可或已实证强存储分区、可信端与 guest 的隔离拓扑；覆盖其余目标按 [Plan0049](../../_tooling/plan/0049-runtime-authorization-system-development-plan.md) 的准确设备与边界执行。

2. **平台与交付负责人**：提供符合计划基线的真实 arm64 执行机及工具链，补齐其他 required 环境、真实隔离及正式交付后再更新整体 G0–G6。MySQL 等 RFC-0026 隔离通过再验，PostgreSQL 后置。

3. **历史凭证 owner**：恢复缺失 5 份 proof 与 5 份 receipt 原件，或使用正式历史治理。保留现有公用矩阵通过 proof 与 4 个未暂存候选文件，不改旧收据。

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本机 SQLite R6 双 x64 受控 Native 与 S6 Web 定向验收通过，完整本地 CI 和正式读回通过；生产隔离及正式交付依各原门禁。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

沿原编译、权限和交付链完成受控公开消费，不新增平行基础设施，不把局部验收提升为整体发布。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

S6 同候选 Windows 27/27、Ubuntu 24.04 24/24、两端纯公开跨进程读回；新 WASM 真 OPFS 4/4，保留 50 ms 逻辑截止。full 33/33 实跑/无复用，AIAudit proof 已保留。D05/D08、arm64、MySQL、正式跨平台发布和历史 closeout 不在本机通过范围。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

| 版本 | 日期 | 变更摘要 |
|---|---|---|
| 1.0.0 | 2026-11-13 | 首次记录 Plan0007 deadline、消费者局部证据和未闭门槛；不改变整体验收状态。 |

| 1.1.0 | 2026-11-13 | 补记 Windows x64 SQLite open deadline RED/修后 focused 证据与语义边界；修正 Native busy 和 serverRole ABI 拒绝覆盖口径，不改变 Plan0007 完成状态。 |
