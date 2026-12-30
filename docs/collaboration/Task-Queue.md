---
id: ofsl-collaboration-task-queue
type: doc.tasklist
protocol: aiep@1.0
template: TaskListV1
status: active
module: _collab
version: "1.9"
datetime: "2026-07-19T08:52:20+08:00"
---

# title [OFSL 任务队列]
> 要求：用一句话概括本任务队列覆盖的项目或范围。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/root/tasklist/0000-index-tasklist.md](../root/tasklist/0000-index-tasklist.md)

## overview [说明]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文档维护 `OpenFSN-OFSL` 仓库的协作任务队列，帮助协作者按优先级识别待办、进行中和已完成事项。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

本文档随 OFSL 协作文档体系建立，并在 2026-07-18 对齐 `TaskListV1` 当前模板结构；既有任务保留原状态词表和验收边界。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 维护者、AI 协作代理和审计流程。读者应从本文获取任务优先级、状态、关联进度项和可验证验收条件。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文覆盖协作层任务队列，按重要性排序，最重要的在最上方。优先级词表：P0 紧急、P1 重要、P2 一般。状态词表：todo 待办、doing 进行中、done 已完成。关联项引用 `Progress.md` 工作项 id；完成后更新状态并在 `Dev-Log.md` 记录事实。

## tasks [任务队列]
> 要求：每个任务一个三级标题，格式 ### task-NNN [标题]，NNN 为三位数字序号，从 001 起递增，不复用已删除的序号。条目正文用无序列表写：优先级（用说明节声明的词表）、状态（用说明节声明的词表）、关联项（可选，引用进度表工作项的 id）、验收（写可验证的完成判据）。本节须始终保留至少一条合法格式任务。已完成的任务可移出至同模板的归档文档（原文档名加 -archive-1 这类后缀）。 任务子项中的可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`；不改变 `### task-NNN` 标题格式。

### task-001 [跟进 AIAudit 黑盒反馈报告的系统侧处理]
- 优先级：P1
- 状态：done
- 关联项：aiaudit-feedback
- 验收：`OpenFSN-AIAudit` 项目对 `docs/feedback/AIAudit-Blackbox-Feedback.md` 的 F-01 ~ F-09 给出处理结论（修复 / 不修 / 待定），并回写该报告 currentStatus 与对应 finding 条目状态。**已完成（2026-06-08）**：上游分四批落地修复（A 26e6122 / B 2cd552a / C 08ef75b / D 0d2fb0b），F-02 结案、F-08 关闭；报告 v1.2 已回写全部 finding 处理结论与 currentStatus。

### task-007 [稳定 OFSL 0.1.0 并解除 OFSC 开发阻塞]
- 优先级：P0
- 状态：doing
- 关联项：ofsl-version-stability
- 依赖：`0018` 已由独立提交 `3cc2d389` 完成 S0；后续实施不得覆盖 `0017` 的 codec、DTO、optional ABI 和 matrix 改动。
- 验收：计划文档、OFSC development unblock 与 release gate hardening focused 验收已通过；已提交 Crypto 合同相对 0.1.0 baseline 的 IDL/C ABI diff 非 add-only，兼容基线 blocked；0017 是独立 release 前置项而非本次 breaking 根因。codegen-kit/consumer-kit 已在仓内 `temp/**` 独立安装并通过 realpath/路径泄漏检查，packed smoke 仍为 partial；公开 `npm run build:sdk` 的 WSL prebuild blocked；完整 SDK consumer/repro 与 formal release required gate pending。

### task-006 [OFSC 业务 TypeScript 原生编译四版本落地]
- 优先级：P1
- 状态：todo
- 关联项：ofsc-business-native
- 依赖：0014 公共原语 → OFSC plan 0003 frontend / Business IR → C++ backend / OFSL C API → runtime / release；fallback 另依赖 DecisionV1 与 threat model，未接受时 blocked。
- 验收：OFSL `0012` 跨仓 SSOT、`0013`/`0015`/`0016` contract mirror 与 sibling repo `docs/plan/0003-business-native-compilation-plan.md` 同步；真实实现状态只在 OFSC plan 0003 维护。3.0 required Native lanes、machine-readable release matrix、安全/repro gate、冻结性能预算和真实 consumer 未全部通过前不得改为 done。

### task-002 [crypto mock-roundtrip 能力实现]
- 优先级：P2
- 状态：doing
- 关联项：crypto-chain
- 验收：`docs/development/modules/crypto/mock-roundtrip.md` 已完成本地 MVP 验收与新增文件审计修复（DSL 发起、Compiler / 模板驱动 Generator check、IR/IDL schema、C API / SDK 源码产物、mock roundtrip、错误映射、两阶段签名、C++/Node/PHP buffer 分配、Node async work / binding / error、PHP Composer、C++ error message、runtime CSPRNG 与临时目录产物检查静态覆盖，`test:crypto` exit 0）；Native / WASM 二进制矩阵仍因本机缺少 `cl` / `clang` / `g++` / `emcc` 阻塞，完成前不得改为 done。

### task-003 [storage value-roundtrip 能力实现]
- 优先级：P2
- 状态：todo
- 关联项：storage-chain
- 验收：`docs/development/modules/storage/value-roundtrip.md` 完成定义 4 项全部满足，卡内 `test/value-roundtrip-impl-evidence` 由 pending 改为 pass。

### task-004 [network 与 platform 首张功能执行卡]
- 优先级：P2
- 状态：todo
- 关联项：network-chain
- 验收：两个模块各建立一张功能执行卡（PlanV1），各自总览卡 featureList 中 `feature/*-feature-card` 由 pending 改为 done，且 AIAudit audit exit 0。

### task-005 [评估剩余 UniversalV1 文档的专用契约]
- 优先级：P2
- 状态：todo
- 关联项：docs-auditable
- 验收：对 3 个 README、2 个 SPEC 拆分索引、3 个模板样例文档逐篇给出结论——升级到 AIAudit 新增的导航 / 模板类契约，或在迁移方案中记录长期保留 `UniversalV1` 的理由。
