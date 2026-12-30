---
id: ofsl-ofstd-v0-8-0-full-api-acceptance-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: _tooling
version: "2.34"
datetime: "2026-08-20T23:06:23+08:00"
---

# title [OFSTD v0.8.0 全 API 统一验收候选计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 以前一版本计划为直接前置 |
| `overview` | 验收目的、输入版本、目标与非目标 |
| `scope` | 验收面、证据层级与 live/待新增入口 |
| `implementationPlan` | 与 feature 一一对应的验收步骤 |
| `timeline` | 批次 E 内部并行 lane 与串行汇总顺序 |
| `risks` | 失败、blocked、回退和并行停止条件 |
| `structuredRules` | 可判定验收与 claim ceiling 规则 |
| `featureList` | 待实施的完整验收能力 |
| `acceptanceRecords` | 当前验收状态，不提前记录通过 |
| `currentStatus` | 当前阶段与下一版本解锁条件 |
| `versionHistory` | 文档版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSTD v0.7.0 Task/Thread Plan](./0030-ofstd-v0-7-0-task-thread-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本计划是 OFSTD 路线“批次 E”的第一段：只有 `v0.1.0` 至 `v0.7.0` 的全部计划 feature、实现和版本级验收均已闭环，才对 OFSTD 的全部函数、类型、常量、错误、资源与线程安全声明执行一次当前 checkout 绑定的统一验收。本版本的唯一产出是可审计的 `v0.8.0 GO/NO-GO`；只有 GO 才解锁 `v0.9.0` 模块迁移。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSTD 按能力域分为七个实现版本：`v0.1.0` Foundation/SSOT，`v0.2.0` Numeric/Math/Binary，`v0.3.0` Memory/Bytes/Buffer/Text/Encoding，`v0.4.0` Value/Collections/Algorithms/Canonical JSON，`v0.5.0` Time/Random，`v0.6.0` Atomic/Synchronization，`v0.7.0` Task/Executor/Thread。每个版本的 focused、生成或单 target 测试只证明对应切片，不能推导完整 API、双轨、全部 SDK、资源竞态或离线消费已经成立。

2026-08-20 live git 复核修正旧记录：`f33aec1d9ecbc82547630b0c83f997b0b300d9ff` 位于 `eca89ca88ca517410a64cadd4e0379e2aa429fa5` 之后，历史已包含 v0.9 迁移源码与 migration harness，MUST NOT 作为 v0.8 GO candidate；`c2f8c1c0ce2ddf14e8c78d281a78a76e47d8927f` 是当前确认的 v0.8 recovery candidate，`13b9797fee6a8648f834a3055c527b0b43778d3d` 仅允许 Plan/receipt closeout，`eca89ca8` 是唯一 v0.9 preimage。现有 v0.9 实现保留为 provisional，必须在合法 v0.8 GO 后重新绑定和复验。

Live checkout 已存在通用 `npm run ci`、matrix runner、SDK pack/materialize/offline 工具及 `scripts/release/**`，但当前 release module 白名单仅支持 `crypto|filesystem`，现有 coverage/sanitizer/manifest/offline consumer 入口也没有 OFSTD profile。因此 `v0.8.0` 必须在现有工具链上增量登记 OFSTD 验收 profile；这些专用入口在实施前均标记“待新增”，不得写入历史通过记录。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSTD Core/C API、Compiler/Generator、Runtime/PAL、Native/WASM、active TS/C++ SDK、测试、CI与审计维护者。Node/PHP/Java/Python按RFC-0019 frozen，不属于本计划默认验收面。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

**目标**：完整验收`v0.1.0`–`v0.7.0`公开面；验证单一DSL→IR→IDL→Generator→`ofsn_*` C ABI→单一C++ Core→Native/WASM→active TS/C++ SDK链；验证负例、fuzz、sanitizer、压力、ABI/export、capability fail-closed与fresh/offline consumer。冻结target不生成、不构建、不测试、不交付。

**非目标**：本版本 MUST NOT 新增、删除、改签名或重设计 API；MUST NOT 为通过验收而改变类型闭集、常量值、错误语义、资源模型或线程模型；MUST NOT 迁移 Runtime/普通模块；MUST NOT 启用禁止 STL 门禁。发现实现缺陷可回到拥有该能力的前序版本修复后重跑；发现设计/API 缺口必须直接 `NO-GO`，退回对应版本及必要 RFC，不得在 `v0.8.0` 打补丁。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### inputVersions [输入版本与硬前置]

| 输入 | 必须提供的当前证据 | 不满足时处理 |
|---|---|---|
| `v0.1.0` | SSOT、基础 ABI、capability、版本与类型 registry 全部 feature done | `v0.8.0 blocked`，退回 Plan 0024 |
| `v0.2.0` | Numeric/Math/Binary 契约、Core、生成与版本验收闭环 | 退回 Plan 0025 |
| `v0.3.0` | Memory/Bytes/Buffer/Text/Encoding 闭环且复用 `ofsn_alloc/free` | 退回 Plan 0026 |
| `v0.4.0` | Value/Collections/Algorithms/Canonical JSON 与必要 RFC 闭环 | 退回 Plan 0027 |
| `v0.5.0` | Time/Random 与 capability 差异闭环 | 退回 Plan 0028 |
| `v0.6.0` | Atomic/Synchronization 生命周期与竞态语义闭环 | 退回 Plan 0029 |
| `v0.7.0` | Task/Executor/Thread、callback/取消/worker/capability 闭环 | 退回 Plan 0030 |

计划文件状态或历史 acceptance record 不能单独满足前置；必须核对各版本全部 feature 状态、当前源码/生成物及其版本级真实命令证据。任何前置仍为 `pending/partial/blocked` 时，本计划只能保持 draft/blocked。

### acceptanceSurface [完整验收面]

| 面 | 验收对象 | 必须证明 |
|---|---|---|
| 公开契约 | 全函数、类型、常量、错误、ownership、resource、thread-safety、capability | 清单与 DSL/IR/IDL/C header/SDK 一一映射，无遗漏、重复或第二真源 |
| Core/C ABI | 单一 C++ Core、glue、分配/释放、异常隔离、两阶段 buffer | 正负向行为、边界值、资源上限、空指针、溢出和销毁竞态一致 |
| Generator | Compiler/Generator/registry/templates/exports | clean checkout 两次生成字节一致；`--check` 无漂移；Generator 不承担语义 |
| Native/WASM | 同一 Core 的两条交付路径、multi-wasm、capability | 可观察行为一致；句柄不跨实例；不支持能力明确 `NOT_SUPPORTED` |
| 全部 SDK | `modules.json` 对 OFSTD 启用的所有 targets | 每个启用 target 产物完整、能运行、错误/所有权/资源释放一致；不得把未运行写成 pass |
| 鲁棒性 | 负例、fuzz、ASAN/UBSAN、可用时 TSan、压力/重复/竞态 | 零 crash、零越界/泄漏/UB；并发与容量上限可复现 |
| 兼容与交付 | IDL/ABI/WASM export baseline、pack/materialize、fresh/offline | add-only、摘要匹配、无 workspace/sibling/绝对路径 fallback、独立消费者可运行 |

### evidenceLevels [证据层级与声明上限]

| 层级 | 证据 | 允许声明 |
|---|---|---|
| L0 | 本 PlanV1 诊断通过 | 仅“验收计划已记录” |
| L1 | 契约/registry/schema/静态清单通过 | “公开面静态闭合”，不含实现 |
| L2 | clean generation 与 shadow diff 通过 | “生成可重复”，不含 runtime |
| L3 | Core/C ABI 真实正负向测试通过 | “Core/C ABI 候选通过” |
| L4 | Native/WASM 共享向量通过 | “双轨候选通过” |
| L5 | 每个启用 SDK 的 runtime matrix 通过 | 仅对应 target 通过 |
| L6 | fuzz/sanitizer/压力/竞态通过 | “已覆盖本计划鲁棒性门禁” |
| L7 | ABI/export 与 fresh/offline consumer 通过 | “候选交付面通过” |
| L8 | L1–L7 同一候选 commit、同一配置汇总且无阻断 | 才可声明 `OFSTD v0.8.0 GO` 并解锁 v0.9 |

任一 focused evidence、单平台结果、历史报告、生成文件存在或测试数量汇总都不得跳级。L8 结果必须绑定干净 checkout 的完整 commit；dirty checkout 只能用于诊断，不能生成 GO。

### liveEntrypoints [已核实入口与待新增项]

| 入口 | 当前状态 | 本版本要求 |
|---|---|---|
| `npm run ci` | 已存在；full 本地等价 CI，不等于 release gate | 作为整体回归之一，不替代 OFSTD 专用验收 |
| `npm run test:matrix -- <module> [--adapter=…] [--build]` | 已存在通用 runner | 登记 OFSTD manifest/vectors 后复用，不另写 runner |
| `npm run pack:sdk` / `npm run materialize:sdk` | 已存在，按 registry/module 迭代 | OFSTD 注册后复用，禁止 OFSTD 私有 pack 编排 |
| `node tests/build/check-independent-install.mjs` | 已存在 active consumer gate | 扩展 OFSTD consumer fixture；历史 export/repro 脚本属于 frozen 兼容资产，不进入默认验收 |
| `node tests/build/check-independent-install.mjs` | 已存在，但当前仅支持 `filesystem|all` | 增量支持 OFSTD，当前不得声称命令可用 |
| `node scripts/release/release-gate.mjs <version> --module=…` | 已存在，但白名单仅 `crypto|filesystem` | 在唯一集成 lane 增加 `ofstd` profile；实施前命令不存在 |
| OFSTD fuzz/pressure/coverage/sanitizer 聚合 | 当前未发现专用入口 | 新增到共享测试/发布框架，不复制 release 编排 |

未来预期入口可命名为 `node tests/ofstd/check-full-acceptance.mjs` 与 `node scripts/release/release-gate.mjs 0.8.0 --module=ofstd --against=<baseline>`，但二者均是待实现目标，不是当前可用命令；最终以实施时 live checkout 的注册入口为准。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

以下 13 个步骤与 `featureList` 的 13 个 feature 同名、一一对应；不得合并状态或用一个总测试替代某一 feature 的独立证据。

### prerequisiteFreeze [feature/prerequisite-freeze]

- [x] 核验 Plan 0024–0030 的全部 feature、版本级 acceptance、必要 RFC 和当前 commit 绑定证据；生成机器可读前置清单，任一非 done/非 pass 时停止所有验收 lane；同时冻结待验收候选的 DSL/IDL/C ABI/capability 清单和测试配置，后续变更使已采集证据全部失效。

### surfaceInventory [feature/surface-inventory]

- [x] 从现有 SSOT 生成“函数/类型/常量/错误/resource/线程安全/capability → IR/IDL/C header/Core binding/各 SDK”覆盖矩阵；校验无文档专属声明、手写派生声明、重复编号或缺失映射；固定每个 resource 的 create/destroy、实例归属、共享/独占访问与销毁竞态预期。

### coreCapi [feature/core-capi-conformance]

- [x] 运行/补齐 Core 与 C ABI 共享向量，覆盖正常、边界、空值、非法 UTF-8、整数溢出、容量不足、allocator failure、异常转 status、两阶段 output、重复 destroy、destroy/use 竞态；验证所有跨边界 buffer 只经 `ofsn_alloc/free`，不以 STL 类型或异常穿越 ABI。

当前候选的写集由 E1 Core/C ABI 证据与 E7 共享测试基础设施共同组成：E7 仅提供 two-phase atomicity、temp cleanup、runner deadline 和公共 receipt 解析支持，不改变 Core 语义。候选提交 `1e26879b` 的 focused 聚合与全新 `gpt-5.6-luna xhigh` 独立复审均通过，P0/P1/P2 为零，本 feature 已关闭；这不构成 v0.8 GO。

### generatorRepro [feature/generator-reproducibility]

- [x] 在隔离的 `temp/**` clean 生成环境中从同一 DSL/IDL 连续生成两次，比较 IR、IDL、C header、glue、SDK、WASM exports 的字节与顺序；运行现有 compiler/generator/schema/registry/template 门禁并验证 shadow C header diff；不得修模板语义来掩盖前序契约缺口。

候选生成链通过真实 Compiler/G​enerator CLI 写入两个独立 temp root，覆盖 17 个模块、35 个 IR/IDL 文件、204 个 active 产物和 239 项逐路径/顺序/字节比较；20 个 C header shadow diff、5 项 focused gate、stale/顺序/header/frozen 负例与 temp cleanup 均通过。默认 frozen 输出为零；这不构成 v0.8 GO。

### nativeWasm [feature/native-wasm-parity]

- [x] 以同一 conformance corpus 运行 Native 与 WASM，覆盖所有确定性 API 的值/字节/错误一致性及时间、随机、并发 API 的规范化可观察结果；验证每契约单元独立 WASM、句柄/内存不跨实例、线程不可用宿主返回 `OFSN_ERR_NOT_SUPPORTED` 且无同步伪装。

候选通过真实 Native/WASM runtime、Foundation 版本源绑定、98 条共同记录/21 条共同错误、WASM-only `-5` 负例、双实例线性内存隔离、Collections canonical receipt（Native 22 / WASM 26）、active/frozen boundary、persistent/provider deadline 与成功/失败 temp cleanup；全新 luna 独立复审 P0/P1/P2=0。随后共享 persistent subprocess JSON 基础设施 corrective commit `cba78ea0` 通过 30/30 回归、Native 100 vectors、WASM parity 98/21、fresh luna P0/P1/P2=0；父侧不可观察 read-end EOF 的 claim ceiling 已由唯一默认 500ms request deadline 明确记录。仅关闭本 feature，不构成 v0.8 GO。

### sdkMatrix [feature/sdk-runtime-matrix]

- [x] 读取实施时registry的active OFSTD `sdkTargets`，对TS/WASM与C++ Native运行真实runtime matrix，核对调用、错误字段、64位数值、buffer所有权、resource释放和capability；同时用负例证明Node/PHP/Java/Python frozen target未被默认命令启动。

候选通过 registry 驱动的 active `wasm/cpp` runtime、Foundation、numeric 64位/错误、Collections resource、capability fail-closed、Execution 双 adapter、frozen 未启动、adapter 过滤、aggregate deadline 与成功/失败 cleanup；P0/P1/P2 findings 已清零。仅关闭本 feature，不构成 v0.8 GO。

### resourceConcurrency [feature/resource-concurrency]

- [x] 为 Buffer/Value/集合/同步/任务/线程等所有有状态资源执行状态机、同实例/异实例、读读/读写/写写、等待/取消、callback 重入、重复销毁、销毁竞态和跨实例滥用向量；结果必须与每类型线程安全声明一致，未声明行为不得通过测试反向定义。

候选通过 active Memory TS/WASM 与 Native、Collections 26/22、Synchronization WASM fail-closed 与 Native lifecycle 172、Execution C++ 23/WASM 13、Memory 明确 use-after-destroy/double-destroy、9/9 receipt、全局 deadline 与强制 timeout cleanup；独立 luna findings 已逐项修复，P0/P1/P2=0。仅关闭本 feature，不构成 v0.8 GO。

### negativeCapability [feature/negative-capability]

- [x] 构建统一负例集，覆盖未知/不兼容 ABI 或 capability version、缺 capability、无 WASM threads、非法 enum/opcode/type/byte-order、超资源上限、畸形 JSON/UTF-8/Base64、错误句柄和跨实例句柄；所有不支持场景必须 fail-closed，禁止默认值、静默降级或 fallback 实现。

候选通过 active WASM/C++ 15 cases / 28 lanes、receipt 精确闭合、Foundation/Memory 完整错误字段、Collections 资源负例、permission contract、实际 adapter 启动记录、frozen 未启动、cleanup、persistent JSON-line fail-closed 与 runtime delivery static preflight；fresh luna findings 已由针对性回归闭合，P0/P1/P2=0。共享 persistent subprocess JSON corrective commit `cba78ea0` 进一步闭合 stdin error/close、strict UTF-8、success/business envelope、FIFO、deadline 与 cleanup fail-closed，fresh luna P0/P1/P2=0。明确保留 ABI version 注入与无 `requires` 方法的 unauthorized runtime 两项 coverage gap；仅关闭本 feature，不构成 v0.8 GO。

### fuzzSanitizer [feature/fuzz-sanitizer]

- [x] 为解析/编码/数值/Binary/Buffer/Value/Collections/C API boundary 建立有种子可复现 fuzz corpus，运行规定时长/样本预算；Core/C API 在 ASAN+UBSAN 下零报告，可用并适合的并发 lane 在 TSan 下零报告。工具链缺失、超时或被 skip 均记 blocked，不得转换为 pass。

候选通过固定 seed `31031`、96 iterations、6 corpus、256-byte 上限、双次 receipt 一致、C ABI status fail-closed 计数与真实子进程 timeout cleanup；统一 sanitizer 已覆盖 `execution`，ASAN/UBSAN、TSan、LSan 均无报告。fresh luna findings 已逐项修复，P0/P1/P2=0。源码注释门禁仍报告写集外既有 9 个文件，保留为后续全局门禁风险；仅关闭本 feature，不构成 v0.8 GO。

### stressReliability [feature/stress-reliability]

- [x] 对分配失败、容量上限、Buffer/Map/Queue 背压、锁/信号量/事件、Task/Future/Channel/Thread 创建销毁、取消和高频重复调用运行固定并发度、时长、随机种子与超时的压力测试；记录峰值资源、死锁/livelock/饥饿、句柄泄漏和可复现命令，禁止无限时测试或仅凭“未崩溃”判定通过。

默认双轨 focused 聚合已通过：WASM Memory/Collections/Execution 四 worker 各 64 次、Synchronization 查询 capability 8 为 unsupported 后 1024 次 `OFSN_ERR_NOT_SUPPORTED` fail-closed；Native resources/execution 各 4 次重复、Atomic/Synchronization lifecycle 172 checks、错误完整元组、重复 destroy、固定 deadline/timeout、liveness 和 temp cleanup 均通过。未改写 Emscripten 同步能力或构建模型。

### abiExport [feature/abi-export-baseline]

- [x] 从实际 C headers 与实际 WASM binary/`exports.cmake` 提取符号，核对函数签名、参数顺序、类型/常量/错误编号及 IDL；对选定基线执行 add-only diff。若 OFSTD 为首个 baseline，必须明确记录 first-release 依据并建立候选 bucket，不得借用其它模块 baseline 或把缺 baseline 自动解释为通过。

### offlineConsumer [feature/fresh-offline-consumer]

- [x] 在 commit `4f11a25e` 上通过现有 pack/materialize/export 机制生成所有启用 SDK/原生/WASM 制品及 SHA-256 清单，在 `temp/**` 创建无 workspace/sibling/绝对路径泄漏的 fresh consumer，完成离线安装、strict 11-unit manifest、WASM 11-unit smoke 与 Foundation C ABI/C++ Native smoke；C++ claim ceiling 仅 Foundation runtime。Cicero 的 findings 已逐项修复；不构成 v0.8 GO。

### evidenceGo [feature/evidence-aggregation-go]

- [ ] 唯一集成 lane 的 evidence aggregation/release profile 已完成公共 RED→GREEN；本轮 recovery 分支已恢复 canonical release receipt binding、audit schema 兼容、L1–L7/release gate 同快照校验、baseline 绑定、有限 release timeout、异常 NO-GO report 与 baseline diff blocked report。历史 `f33aec1d9ecbc82547630b0c83f997b0b300d9ff` receipt 因包含 v0.9 迁移历史而失效，MUST NOT 升级为 v0.8 GO。下一次 L1–L7/formal release gate 必须在合法 recovery candidate 上重新生成，并绑定 `c2f8c1c0ce2ddf14e8c78d281a78a76e47d8927f`；Plan 0032 继续锁定。

### serialRecoveryCorrective [feature/serial-recovery-corrective]

- [ ] 新增可审计 recovery path：`c2→13b` 只允许 Plan/receipt closeout，`13b→eca` 只允许精确 v0.9 preimage 文件集合且不得改变 OFSTD 语义面，`eca` 是唯一 v0.9 preimage；当前 focused RED→GREEN 已覆盖 recovery-chain 模型、祖先关系、外部 EMSDK toolchain 解析、release receipt binding 与异常 NO-GO report。诊断性 full acceptance 在 L1–L7 长流程中被中断且未生成 `ofstd_acceptance_report.json`，不能作为 GO 证据；`check-v0-8-prerequisite.mjs` 在本 checkout 继续 fail-closed，直到 Plan 0031 产生合法 v0.8 GO。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

### batchEParallelLanes [批次 E：v0.8 内部并行]

| lane | 可并行工作 | 独占写入范围 | 禁止写入 |
|---|---|---|---|
| E0 前置/清单 | 前置审计、surface matrix | `tests/ofstd/contracts/**`、本计划证据附件 | Core/API/公共 release scripts |
| E1 Core/C ABI | Core/C ABI conformance 与资源状态机 | `tests/ofstd/core/**`、`tests/ofstd/capi/**` | 契约、Core 实现、SDK 模板 |
| E2 Generator | 重复生成、shadow diff | `tests/ofstd/generator/**` | DSL/IDL/API 设计与公共聚合器 |
| E3 双轨 | Native/WASM parity、multi-wasm/capability | `tests/ofstd/native/**`、`tests/ofstd/wasm/**` | 其它 SDK lane 文件 |
| E4 SDK | 按 target 分子目录并行 runtime matrix | `tests/ofstd/sdk/<target>/**` | `sdk-targets.json` 与共享 runner |
| E5 鲁棒性 | negative/fuzz/sanitizer/pressure | `tests/ofstd/{negative,fuzz,sanitizer,stress}/**` | Core 语义与 release report |
| E6 交付兼容 | ABI/export、fresh/offline consumer | `tests/ofstd/{abi,consumer}/**` | baseline 正式 bucket、manifest 生成器 |
| E7 集成 | 统一 profile、共享 runner/release 扩展、证据汇总 | `tests/ofstd/check-full-acceptance.mjs`、`scripts/release/**` 中 OFSTD 增量、共享配置 | 各 lane 私有 fixture 的语义改写 |

### sharedFileConflictMatrix [共享文件冲突矩阵]

| 共享路径/事实 | 唯一 owner | 其它 lane 行为 | 合并顺序 |
|---|---|---|---|
| `ofsl/registry/modules.json`、`sdk-targets.json` | 前序实现版本；v0.8 默认只读 | 发现缺口即 NO-GO，不就地补 API | 前置冻结前完成 |
| `scripts/release/module-profiles.mjs`、`build-manifest.mjs`、`build-audit-report.mjs`、`release-gate.mjs` | E7 | 只提交需求与 fixture，不各写 profile | E0–E6 fixture 稳定后集成 |
| `tests/framework/matrix-runner.mjs`、adapter registry | E7 | 优先复用；确有通用缺口交 E7 | 所有 SDK 子 lane 先给复现 |
| `baseline/{idl,abi}/0.8.0/**` | E7 | E6 只生成候选到 `temp/**` | GO 前串行生成并审查 |
| `reports/release/0.8.0/**` | E7 | 各 lane 提供原始证据，不手写报告 | 最终候选 commit 串行生成 |
| `docs/architecture/OFSTD-Architecture.md` 与 Plan 0024–0030 | 对应文档 owner | v0.8 验收只读；设计缺口退回 owner | 回退修复后所有证据重跑 |

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| E0 | 锁定前置、候选 commit 与覆盖矩阵 | 批次 E-1，串行 | 前置证明、surface inventory、lane ownership |
| E1–E6 | 并行采集互不重叠验收证据 | 批次 E-2，可并行 | L1–L7 原始证据与阻断清单 |
| E7 | 集成共享入口，重跑受影响 lane | 批次 E-3，串行 | 单一 OFSTD acceptance profile |
| E8 | 干净 checkout 最终汇总 | 批次 E-4，串行 | `v0.8.0 GO/NO-GO` 与 v0.9 移交 |

三个版本严格串行：`v0.8.0 GO → v0.9.0 可启动 → v0.9.0 GO → v1.0.0 可启动`。不得为节省时间预启动 v0.9 迁移或 v1.0 制品冻结。

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险/失败 | 判定 | 缓解或回退 |
|---|---|---|
| 前序版本假闭环 | 任一 Plan feature/必要 RFC/当前证据不完整 | 本计划 blocked，退回对应版本，不允许边验收边补 API |
| surface matrix 缺项 | 契约与任一生成/实现/SDK 面无法映射 | NO-GO；设计缺口退前序 Spec/Plan，纯实现缺陷退 feature owner |
| focused 证据升级 | 用单 lane、单平台或历史日志宣称完整通过 | 证据聚合器拒绝；保持局部 pass、整体 pending |
| capability 伪降级 | 不支持线程等能力时同步执行、返回默认值或跳过 | fail-closed 负例失败；退 v0.5–v0.7 修复 |
| 并发共享文件冲突 | 两个 lane 需要写同一路径/同一 registry/report | 立即暂停相关 lane，交 E7 单 owner 串行集成 |
| 候选变化 | 冻结后任一受验源码、契约、模板、配置变更 | 使受影响及下游证据失效；重新冻结和重跑 |
| fuzz/压力不可复现 | 缺种子、预算、工具版本或超时 | 不接收为证据；固定参数后重跑 |
| sanitizer/平台不可用 | required lane 被 skip 或环境缺工具 | 标记 blocked；补环境，不降低门槛 |
| offline 假隔离 | 依赖 workspace、sibling、绝对路径或未打包源码 | 验收失败；修交付链后从 pack 起重跑 |
| current release profile 缺 OFSTD | 当前命令拒绝 `--module=ofstd` | 由 E7 增量扩展共享机制；禁止复制 `release-gate-ofstd` |

### parallelStopConditions [并行停止条件]

- 任一 lane 发现 API/类型/常量/错误/线程语义需要变更，全部 lane 停止并退回前序版本；不得继续累积即将失效的证据。
- 任一 lane 发现其写集与用户 dirty 文件、其它 lane 或共享 owner 重叠，停止该 lane并重新分配 ownership；不得覆盖、还原或格式化他人改动。
- E1–E6 对相同输入得到不同 oracle、版本、capability 或错误映射时，停止并由 E0/E7 串行归因；不得各自修一套 fixture。
- 共用测试 runner/release/registry 需要修改时，所有子 lane只提交最小复现给 E7；E7 合并后受影响 lane 必须重跑。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### admissionPolicies [前置与公开面约束]

- policy/prerequisite-all-done: Plan 0024–0030 的全部 feature、版本级 acceptance、必要 RFC 与当前 commit 证据 MUST 全部闭环，任一 pending/partial/blocked 时 v0.8 MUST NOT 启动; bind=feature/prerequisite-freeze
- policy/full-surface-inventory: 每个公开函数、类型、常量、错误、resource、线程安全声明和 capability MUST 从唯一 SSOT 映射到全部派生/实现/SDK 面且无第二声明真源; bind=feature/surface-inventory
- policy/capi-memory-error-boundary: C ABI MUST 使用 `ofsn_status_t`、固定宽度类型、显式长度/out 参数和 `ofsn_alloc/free`，异常/STL/跨实例句柄不得穿越边界; bind=feature/core-capi-conformance
- policy/deterministic-generation: 同一冻结输入的 IR/IDL/header/glue/SDK/exports MUST 两次字节级一致且现有 `--check`/shadow diff 通过; bind=feature/generator-reproducibility

### runtimePolicies [双轨、SDK、资源与鲁棒性约束]

- policy/native-wasm-same-core: Native/WASM MUST 使用同一 Core 并保持规范可观察行为一致，multi-wasm 资源不得跨实例，缺 capability MUST fail-closed; bind=feature/native-wasm-parity
- policy/every-enabled-sdk-runtime: 实施时 registry 启用的每个 OFSTD target MUST 有真实 runtime 证据；artifact existence、tier-2 skip 或其它 target pass 不得替代; bind=feature/sdk-runtime-matrix
- policy/resource-thread-contract: 所有有状态资源 MUST 按声明验证状态机、实例归属、读写、等待/取消、callback 与 destroy/use 竞态，未声明即不得声称线程安全; bind=feature/resource-concurrency
- policy/capability-fail-closed: 未知版本、缺 capability、非法操作参数和超资源上限 MUST 返回规定错误且不得默认、猜测、同步伪装或 fallback; bind=feature/negative-capability
- policy/fuzz-sanitizer-required: fuzz MUST 可复现且有固定预算，ASAN+UBSAN required lane MUST 零报告，适用 TSan lane 的未运行/skip MUST 如实标记 blocked; bind=feature/fuzz-sanitizer
- policy/stress-bounded-observable: 压力测试 MUST 固定并发度、时长、seed、timeout 与资源上限，并检查泄漏、死锁、livelock、饥饿和背压；“未崩溃”不得单独判 pass; bind=feature/stress-reliability

### deliveryPolicies [兼容、交付与汇总约束]

- policy/abi-export-add-only: IDL/C ABI/WASM exports MUST 相对合法基线 add-only；首个 OFSTD baseline MUST 显式记录 first-release，禁止借用其它模块或静默忽略缺失; bind=feature/abi-export-baseline
- policy/fresh-offline-no-fallback: fresh/offline consumer MUST 只安装受管制品并验证 SHA-256、版本和加载路径，禁止 workspace/sibling/absolute-path/source fallback; bind=feature/fresh-offline-consumer
- policy/single-go-aggregator: 只有唯一集成 lane 可汇总同一干净候选 commit 的 L1–L7 并作 GO；任一 required fail/blocked/not-run 或证据跨 commit 时整体 MUST NO-GO; bind=feature/evidence-aggregation-go
- policy/no-api-or-migration: v0.8 MUST NOT 实现或设计 API、迁移普通模块或启用 STL 旁路门禁；发现缺口必须回退前序版本并使相关证据失效; bind=feature/prerequisite-freeze,feature/evidence-aggregation-go
- policy/parallel-single-owner: 并行 lane MUST 使用互斥写集；共享 registry/runner/release/baseline/report 只由 E7 修改，冲突即停止并串行归并; bind=feature/generator-reproducibility,feature/sdk-runtime-matrix,feature/fuzz-sanitizer,feature/abi-export-baseline,feature/evidence-aggregation-go
- policy/serial-recovery-chain: v0.8 recovery MUST 绑定 `c2f8c1c0` 候选，`c2→13b` 只能包含 Plan/receipt closeout，`13b→eca` 只能包含精确允许的 v0.9 preimage 文件且不得改变 OFSTD 语义面，`c2→13b→eca` 祖先关系与 `eca` 唯一 preimage MUST 被机器校验；任何 v0.9 后继 commit 的 v0.8 receipt 均 MUST fail-closed; bind=feature/serial-recovery-corrective,feature/evidence-aggregation-go

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### contractFeatures [前置、公开面与生成]

- feature/prerequisite-freeze: done: 已核验 v0.1–v0.7 完整闭环并冻结产品候选 commit、配置、API、命令证据与后置验证器清单; type=code; files=tests/ofstd/contracts,docs/_tooling/plan/0024-ofstd-v0-1-0-foundation-ssot-plan.md,docs/_tooling/plan/0025-ofstd-v0-2-0-numeric-math-binary-plan.md,docs/_tooling/plan/0026-ofstd-v0-3-0-memory-buffer-text-encoding-plan.md,docs/_tooling/plan/0027-ofstd-v0-4-0-value-collections-json-plan.md,docs/_tooling/plan/0028-ofstd-v0-5-0-time-random-plan.md,docs/_tooling/plan/0029-ofstd-v0-6-0-atomic-synchronization-plan.md,docs/_tooling/plan/0030-ofstd-v0-7-0-task-thread-plan.md; tests=tests/ofstd/contracts/check-prerequisites.mjs,tests/ofstd/contracts/prerequisite-model.test.mjs
- feature/surface-inventory: done: 已从冻结候选和既有 Generator lowering 生成 188 个公开函数、52 个类型、132 个常量、11 个错误、22 个 resource 与 12 个 capability 的跨层清单，并以受管 index/JSONL 分片固定精确 Core、生命周期及 active SDK 映射；2026-08-20 recovery candidate `45a943090ef52d56d137ad474e67edb596ec1aa1` formal full acceptance 暴露 `dist/cpp/memory/memory_c_api.cpp` SHA 漂移，本批已用既有 `generate-surface-inventory.mjs` 重建受管 archive/index 并 focused GREEN；仍仅关闭 surface corrective，不构成 v0.8 GO; type=code; files=scripts/generator/lib/emit-context-resource-lifecycle.mjs,tests/ofstd/contracts/surface-inventory.json,tests/ofstd/contracts/surface-inventory; tests=tests/ofstd/contracts/check-surface-inventory.mjs,tests/ofstd/contracts/surface-inventory-model.test.mjs
- feature/core-capi-conformance: done: E1 Core/C ABI 证据与 E7 共享测试基础设施在候选 1e26879b 上通过 focused 聚合和全新 gpt-5.6-luna xhigh 独立复审，P0/P1/P2=0；仅关闭本 feature，不构成 v0.8 GO; type=code; files=tests/framework/native/json_line_driver.h,tests/framework/temp-root.mjs,tests/ofstd/core,tests/ofstd/capi,tests/ofstd/check-atomic-synchronization-core.mjs,tests/ofstd/check-atomic-synchronization-lifecycle.mjs,tests/ofstd/check-binary-core.mjs,tests/ofstd/check-collections-value-core.mjs,tests/ofstd/check-math-core.mjs,tests/ofstd/check-memory-core.mjs,tests/ofstd/check-numeric-core.mjs,tests/ofstd/check-time-random-core.mjs,tests/ofstd/native/atomic_synchronization_core_test.cpp,tests/ofstd/native/foundation_main.cpp,tests/ofstd/native/numeric_core_test.cpp; tests=tests/ofstd/core/check-core-conformance.mjs,tests/ofstd/capi/check-capi-conformance.mjs,tests/ofstd/core/native-conformance-runner.test.mjs
- feature/generator-reproducibility: done: clean 双次生成、IR/IDL 与 active C header/glue/TS/C++/WASM exports 逐路径顺序字节比较、20 个 shadow header、registry/template/compiler/schema gate、frozen 默认不启动及 temp cleanup 均通过；仅关闭本 feature，不构成 v0.8 GO; type=code; files=scripts/compiler/compile-dsl.mjs,tests/ofstd/generator; tests=tests/ofstd/generator/check-reproducibility.mjs

### runtimeFeatures [双轨、SDK、资源和负例]

- feature/native-wasm-parity: done: 同一 conformance corpus 的 Native/WASM 值/错误、multi-wasm 内存/句柄隔离、WASM capability fail-closed 与 active/frozen boundary 已通过，P0/P1/P2=0；共享 persistent subprocess JSON corrective commit `cba78ea0` 另以 30/30、Native 100 vectors、WASM parity 98/21 与 fresh luna P0/P1/P2=0 收口；仅关闭本 feature，不构成 v0.8 GO; type=code; files=tests/ofstd/native,tests/ofstd/wasm,tests/framework/adapters/cpp.mjs,tests/framework/adapters/subprocess-json.mjs,tests/ofstd/run-foundation-runtime-x86.cmd,tests/modules/ofstd/vectors/foundation.json,tests/ofstd/check-abi-capability.mjs; tests=tests/ofstd/native/check-native.mjs,tests/ofstd/wasm/check-wasm.mjs,tests/ofstd/wasm/check-parity.mjs,tests/framework/subprocess-json.test.mjs
- feature/sdk-runtime-matrix: done: registry 驱动 active TS/WASM 与 C++/Native runtime、64位/错误/resource/capability、frozen 未启动、adapter 过滤、deadline/cleanup 已通过，P0/P1/P2=0；仅关闭本 feature，不构成 v0.8 GO; type=code; files=tests/modules/ofstd,tests/ofstd/sdk,tests/framework/matrix-runner.mjs,tests/execution/checkRuntime.mjs; tests=tests/modules/ofstd/check-matrix.mjs,tests/ofstd/sdk/check-sdk-runtime-matrix.mjs
- feature/resource-concurrency: done: active Memory/Collections/Synchronization/Execution 资源状态、跨实例/销毁/取消/线程 capability、receipt/deadline/cleanup 已通过，P0/P1/P2=0；仅关闭本 feature，不构成 v0.8 GO; type=code; files=tests/ofstd/concurrency,tests/execution/wasm/runtimeSmoke.mjs; tests=tests/ofstd/concurrency/check-resource-concurrency.mjs,tests/execution/wasm/runtimeSmoke.mjs
- feature/negative-capability: done: active WASM/C++ 15 cases/28 lanes、receipt/错误三元组/resource/permission/cleanup/frozen boundary、persistent JSON-line fail-closed 与 runtime delivery static preflight 已通过，P0/P1/P2=0；保留 ABI version 注入与 unauthorized runtime 两项 coverage gap，仅关闭本 feature，不构成 v0.8 GO; type=code; files=ofsl/schema/matrix-manifest.v1.schema.json,tests/ofstd/negative,tests/fixtures/ofstd-conformance,tests/collections/native/cpp_main.cpp,tests/execution/native/cpp_main.cpp,tests/memory/native/resource_sdk_smoke.cpp,tests/ofstd/native/foundation_main.cpp,tests/ofstd/check-foundation-runtime.mjs,tests/ofstd/check-runtime-delivery-contract.mjs,tests/framework/adapters/cpp.mjs,tests/framework/adapters/subprocess-json.mjs,tests/framework/subprocess-json.test.mjs,tests/modules/ofstd; tests=tests/ofstd/negative/check-negative-capability.mjs,tests/framework/subprocess-json.test.mjs,tests/build/frozen-sdk-policy.test.mjs,tests/ofstd/check-runtime-delivery-contract.mjs,tests/ofstd/sdk/check-sdk-runtime-matrix.mjs

### resilienceFeatures [鲁棒性与压力]

- feature/fuzz-sanitizer: done: 固定 seed/预算/corpus、C ABI status fail-closed、双次 deterministic receipt、真实 timeout cleanup、execution 纳入统一 sanitizer，ASAN/UBSAN/TSan/LSan 无报告，P0/P1/P2=0；源码注释门禁写集外既有 9 文件失败保留为全局风险，仅关闭本 feature，不构成 v0.8 GO; type=code; files=package.json,scripts/release/ofstd-fuzz.mjs,scripts/release/sanitizerOfstdCpp.mjs,tests/ofstd/fuzz,tests/ofstd/sanitizer; tests=tests/ofstd/fuzz/check-fuzz.mjs,tests/ofstd/sanitizer/check-sanitizers.mjs
- feature/stress-reliability: done: commit `04dfd84f` 上默认双轨 focused stress、真实 WASM timeout abort/wait/destroy/temp probe、Native Memory/Collections/Synchronization 分 lane 完成计数、资源峰值、registry errorCodes、观测 liveness、lifecycle 与 cleanup 通过；2026-08-20 recovery formal full acceptance 在候选 `85b9fd38a22b68f686fd172292e32dbb057bdeee` 上 NO-GO，唯一阻塞为 L6 `tests/ofstd/stress/check-stress.mjs`，本批已补 owner destroy unlock 生成器回归与 stress deadline partition focused GREEN；仍仅关闭 corrective focused evidence，不构成 v0.8 GO; type=code; files=tests/ofstd/stress,scripts/generator/lib/emit-context-resource-lifecycle.mjs,tests/generator/resourceLifecycleLowering.test.mjs; tests=tests/ofstd/stress/check-stress.mjs,tests/ofstd/stress/stress-deadline-partition.test.mjs,tests/generator/resourceLifecycleLowering.test.mjs

### deliveryFeatures [基线、消费与 GO]

- feature/abi-export-baseline: done: commit `8b36b252` 上 focused 14/14、0.6/0.8 add-only、实际 binary/globalErrors/constants/partial/orphan fail-closed 通过，fresh luna audit P0/P1/P2=0；仅关闭本 feature，不构成 v0.8 GO; type=config; files=tests/ofstd/abi,baseline/abi/0.6.0,baseline/idl/0.8.0,baseline/abi/0.8.0,scripts/release; tests=tests/ofstd/abi/check-baseline.mjs,scripts/release/diff-baseline.mjs
- feature/fresh-offline-consumer: done: commit `4f11a25e` 上 post-commit export、independent-install、strict 11-unit manifest、offline install、11-unit WASM smoke、Foundation C ABI/C++ Native smoke 与 SDK/frozen 11/11 通过；默认 frozen target 未启动，C++ claim ceiling 仅 Foundation runtime；Cicero findings 已逐项修复，不构成 v0.8 GO; type=code; files=tests/ofstd/consumer,examples/offline-smoke,scripts/sdk,tests/sdk/verifyOffline.test.mjs,tests/sdk/exportOfflineSmoke.test.mjs; tests=tests/ofstd/consumer/check-fresh-offline.mjs,tests/build/check-independent-install.mjs,tests/sdk/verifyOffline.test.mjs,tests/sdk/exportOfflineSmoke.test.mjs
- feature/evidence-aggregation-go: partial: 唯一 OFSTD 验收/release profile 已恢复 canonical release receipt binding、audit schema 兼容、L1–L7/release gate 同快照校验、baseline 绑定、有限 release timeout、异常 NO-GO report、baseline diff blocked report、Plan0031-only version guard、final tracked dirty fail-closed 与真实编排顺序测试；focused RED→GREEN 已通过，但 `f33aec1d9ecbc82547630b0c83f997b0b300d9ff` receipt 因包含 v0.9 迁移历史失效，仍必须基于合法 recovery candidate 重跑 L1–L7、release gate、manifest、audit 与 clean binding，不能据此声明 v0.8/v0.9/v1.0 technical GO; type=config; files=tests/ofstd/check-full-acceptance.mjs,tests/release/ofstdEvidenceAggregation.test.mjs,scripts/release/build-audit-report.mjs,scripts/release/lib/release-binding.mjs,scripts/release/lib/release-utils.mjs,ofsl/schema/audit-report.v1.schema.json; tests=tests/release/ofstdEvidenceAggregation.test.mjs,node scripts/schema/validate-ofsl-schemas.mjs ofsl/schema/audit-report.v1.schema.json
- feature/serial-recovery-corrective: partial: 已新增 recovery-chain 模型、精确 v0.9 preimage allowlist、祖先关系校验与外部 EMSDK toolchain focused RED→GREEN；Plan 0031 已明确 `f33` 非法、`c2` 为 recovery candidate、`eca` 为唯一 v0.9 preimage；clean temp worktree formal v0.8 recovery 尚未通过; type=code; files=docs/_tooling/plan/0031-ofstd-v0-8-0-full-api-acceptance-plan.md,tests/ofstd/migration/prerequisite-model.mjs,tests/ofstd/migration/check-v0-8-prerequisite.mjs,scripts/cmake/resolve-cmake-tools.mjs; tests=tests/ofstd/migration/prerequisite-model.test.mjs,tests/cmake/ResolveCmakeTools.test.mjs,tests/ofstd/migration/check-v0-8-prerequisite.mjs

上述 `tests/ofstd/**`、`tests/modules/ofstd/**` 和 OFSTD release profile 仍是计划目标；stress、ABI baseline、fresh/offline consumer 与 evidence aggregation 已分别完成 feature acceptance，但不能把局部证据等同于 Plan 0031 闭环或 `v0.8.0 GO`。实施时 MAY 在不改变职责的前提下采用仓库最终受管路径，但 MUST 同步本 Plan，禁止出现第二套 runner/release 编排。

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### activeRecoveryRecords [当前恢复记录]

- test/v0-8-go: pass: legal recovery candidate `de7f83e1bdc00869e1a349356fb24f3ed51b7059` 在独立 clean temp worktree `temp/ofstd-v08-acceptance-de7f83e1` 先执行 `node scripts/sdk/pack.mjs --module ofstd --release-version 0.8.0` exit 0，再执行 `node tests/ofstd/check-full-acceptance.mjs 0.8.0 --against=0.8.0` exit 0/GO；`reports/release/0.8.0/ofstd_acceptance_report.json` 绑定 candidate/current commit 同为 `de7f83e1bdc00869e1a349356fb24f3ed51b7059`，normalized worktreeStatus 为空，L1–L7 共 16 条 evidence 全部 passed/exitCode 0 且 receipt 绑定同一 artifact/config digest；releaseGate exit 0，artifact manifest 43 artifacts 且 gitCommit 同 candidate，audit report passed/blockingItems=0/ERROR=0，Harvey 独立 findings-first review P0/P1/P2=0；claim ceiling 仅允许声明 OFSTD v0.8.0 GO，不得由本入口移交或启动 Plan0032/0033 的 GO; tests=tests/ofstd/check-full-acceptance.mjs,scripts/sdk/pack.mjs; covers=policy/single-go-aggregator,policy/fresh-offline-no-fallback,policy/serial-recovery-chain; reviewed=Codex-main+Harvey; datetime=2026-08-20T23:06:23+08:00
- test/v0-8-surface-corrective: pass: clean temp worktree candidate `45a943090ef52d56d137ad474e67edb596ec1aa1` 先执行 `node scripts/sdk/pack.mjs --module ofstd --release-version 0.8.0` exit 0，随后 formal `node tests/ofstd/check-full-acceptance.mjs 0.8.0 --against=0.8.0` exit 1/NO-GO；L2/L4/L5/L6/L7 通过，blocking 为 L1 `check-surface-inventory.mjs` 与随其 fail-closed 的 L3 Core/C API conformance，根因为 `dist/cpp/memory/memory_c_api.cpp` SHA 从 `a5485f8ed14207af054b6f882908566149704e8e19ea99c85036b70b7b0a0d22` 漂移到 `b56d0acfc244243efcda4ddcfb5a939f0192739743ec6fa708a165d50b567ac4`；本批用既有 `node tests/ofstd/contracts/generate-surface-inventory.mjs` 重建受管 inventory archive，focused `node tests/ofstd/contracts/check-surface-inventory.mjs` exit 0、`node tests/ofstd/core/check-core-conformance.mjs` exit 0、带 EMSDK 6.0.1 环境的 `node tests/ofstd/capi/check-capi-conformance.mjs` exit 0；该记录仅证明 surface corrective，不构成 v0.8 GO; tests=tests/ofstd/contracts/check-surface-inventory.mjs,tests/ofstd/core/check-core-conformance.mjs,tests/ofstd/capi/check-capi-conformance.mjs; covers=policy/full-surface-inventory,policy/single-go-aggregator; reviewed=Codex-main; datetime=2026-08-20T22:00:00+08:00
- test/v0-8-l6-stress-corrective: pass: clean temp worktree formal `node tests/ofstd/check-full-acceptance.mjs 0.8.0 --against=0.8.0` 在 candidate `85b9fd38a22b68f686fd172292e32dbb057bdeee` exit 1/NO-GO，releaseGate/audit/manifest/L1/L2/L3/L4/L5/L7 均通过，唯一 blocking 为 L6 stress；本批补 `resource_cleanup_lock.unlock()` 生成器 SSOT 回归、生成产物 `delete ctx` 前 unlock readback、WASM/Native stress bounded deadline partition，`node --test tests/generator/resourceLifecycleLowering.test.mjs` 18 tests 通过（3 skip）、`node --test tests/ofstd/stress/stress-deadline-partition.test.mjs` 2/2 通过、重新 `pack --module ofstd --release-version 0.8.0` exit 0、`node tests/ofstd/stress/check-stress.mjs` exit 0；该记录仅证明 L6 focused corrective，不构成 v0.8 GO; tests=tests/ofstd/stress/check-stress.mjs,tests/ofstd/stress/stress-deadline-partition.test.mjs,tests/generator/resourceLifecycleLowering.test.mjs; covers=policy/stress-bounded-observable,policy/single-go-aggregator; reviewed=Codex-main+Beauvoir; datetime=2026-08-20T21:01:21+08:00
- test/v0-8-release-binding-corrective: pass: focused RED→GREEN 已恢复唯一 `release-binding.mjs`、audit report receipt schema、audit gate / L1-L7 / release gate 同一 artifact/config 快照绑定、baseline 绑定、audit schema 兼容、有限 release timeout、异常 NO-GO report、baseline diff blocked report、Plan0031-only version guard、final tracked dirty fail-closed 与真实编排顺序测试；`node --test tests/release/ofstdEvidenceAggregation.test.mjs` 32/32、`node scripts/schema/validate-ofsl-schemas.mjs ofsl/schema/audit-report.v1.schema.json` exit 0、`node scripts/release/build-audit-report.mjs 0.8.0 --against=0.8.0 --quick --module=ofstd` exit 0 并写入 failed report（gates=9，blocking=11，所有 gate 带 receipt）；Franklin 最终复审 P0/P1/P2=0；quick 诊断不能作为 formal GO 证据; covers=policy/single-go-aggregator,policy/serial-recovery-chain; reviewed=Codex-main+Franklin; datetime=2026-08-20T20:14:26+08:00
- test/v0-8-serial-recovery-corrective: pass: focused RED→GREEN 已证明 recovery-chain 模型拒绝 f33/v0.9 后继候选、强制 c2→13b→eca chain、限制 c2→13b closeout、限制 13b→eca 为精确 preimage 文件集合，并证明显式外部 EMSDK/EMCC/EMXX 与 toolchain 同源且不匹配组 fail-closed；`check-v0-8-prerequisite.mjs` 在当前 checkout 仍按 Plan 未 GO fail-closed; tests=tests/ofstd/migration/prerequisite-model.test.mjs,tests/cmake/ResolveCmakeTools.test.mjs; covers=policy/serial-recovery-chain; reviewed=Codex-main+Kepler; datetime=2026-08-20T17:06:39+08:00

### historicalFeatureRecords [历史 feature 记录]

- test/prerequisite-freeze: pass: historical feature evidence retained; not a version GO; tests=tests/ofstd/contracts/check-prerequisites.mjs,tests/ofstd/contracts/prerequisite-model.test.mjs; covers=policy/prerequisite-all-done; reviewed=A; datetime=2026-08-16T15:34:00Z
- test/surface-inventory: pass: historical feature evidence retained; not a version GO; tests=tests/ofstd/contracts/check-surface-inventory.mjs,tests/ofstd/contracts/surface-inventory-model.test.mjs; covers=policy/full-surface-inventory; reviewed=A; datetime=2026-08-16T15:34:00Z
- test/core-capi-conformance: pass: historical feature evidence retained; not a version GO; tests=tests/ofstd/core/check-core-conformance.mjs,tests/ofstd/capi/check-capi-conformance.mjs,tests/ofstd/core/native-conformance-runner.test.mjs; covers=policy/capi-memory-error-boundary; reviewed=A; datetime=2026-08-16T15:34:00Z
- test/generator-reproducibility: pass: historical feature evidence retained; not a version GO; tests=tests/ofstd/generator/check-reproducibility.mjs; covers=policy/deterministic-generation; reviewed=A; datetime=2026-08-16T15:34:00Z
- test/native-wasm-parity: pass: historical feature evidence retained; not a version GO; tests=tests/ofstd/native/check-native.mjs,tests/ofstd/wasm/check-wasm.mjs,tests/ofstd/wasm/check-parity.mjs,tests/framework/subprocess-json.test.mjs; covers=policy/native-wasm-same-core; reviewed=A; datetime=2026-08-16T15:34:00Z
- test/sdk-runtime-matrix: pass: historical feature evidence retained; not a version GO; tests=tests/modules/ofstd/check-matrix.mjs,tests/ofstd/sdk/check-sdk-runtime-matrix.mjs; covers=policy/every-enabled-sdk-runtime; reviewed=A; datetime=2026-08-16T15:34:00Z
- test/resource-concurrency: pass: historical feature evidence retained; not a version GO; tests=tests/ofstd/concurrency/check-resource-concurrency.mjs,tests/execution/wasm/runtimeSmoke.mjs; covers=policy/resource-thread-contract; reviewed=A; datetime=2026-08-16T15:34:00Z
- test/negative-capability: pass: historical feature evidence retained; not a version GO; tests=tests/ofstd/negative/check-negative-capability.mjs,tests/framework/subprocess-json.test.mjs,tests/build/frozen-sdk-policy.test.mjs,tests/ofstd/check-runtime-delivery-contract.mjs,tests/ofstd/sdk/check-sdk-runtime-matrix.mjs; covers=policy/capability-fail-closed; reviewed=A; datetime=2026-08-16T15:34:00Z
- test/fuzz-sanitizer: pass: historical feature evidence retained; not a version GO; tests=tests/ofstd/fuzz/check-fuzz.mjs,tests/ofstd/sanitizer/check-sanitizers.mjs; covers=policy/fuzz-sanitizer-required; reviewed=A; datetime=2026-08-16T15:34:00Z
- test/stress-reliability: pass: historical feature evidence retained; not a version GO; tests=tests/ofstd/stress/check-stress.mjs,tests/ofstd/stress/timeout-probe.mjs; covers=policy/stress-bounded-observable; reviewed=A; datetime=2026-08-16T15:34:00Z
- test/fresh-offline-consumer: pass: historical feature evidence retained; not a version GO; tests=tests/ofstd/consumer/check-fresh-offline.mjs,tests/build/check-independent-install.mjs,tests/sdk/verifyOffline.test.mjs,tests/sdk/exportOfflineSmoke.test.mjs; covers=policy/fresh-offline-no-fallback; reviewed=A; datetime=2026-08-16T15:34:00Z

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

 closed；Plan 0031 已在 legal recovery candidate `de7f83e1bdc00869e1a349356fb24f3ed51b7059` 上取得 OFSTD v0.8.0 technical GO。2026-08-20 live git 复核判定 `f33aec1d9ecbc82547630b0c83f997b0b300d9ff` 已包含 v0.9 迁移历史，不能作为 v0.8 GO candidate；`c2f8c1c0ce2ddf14e8c78d281a78a76e47d8927f` 是 recovery candidate，`13b9797f` 仅允许 closeout，`eca89ca8` 是唯一 v0.9 preimage。Plan 0032 可进入重新绑定与复验；Plan 0033 仍等待 Plan 0032 单一 v0.9 candidate GO。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

Plan 0031 已关闭，后续目标转入 Plan 0032：在不回滚 main provisional v0.9 实现、不创建第二真源的前提下，重绑并复验 inventory、七个 M3 波次、shared usage gate、full regression 与单一 v0.9 candidate GO。不得跳到 Plan 0033 或制作 v1 release 制品。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

本批已完成 recovery-chain、外部 EMSDK toolchain、release binding、full acceptance fail-closed、L6 stress、surface inventory 与 clean formal recovery GO corrective。candidate `de7f83e1bdc00869e1a349356fb24f3ed51b7059` 在独立 clean temp worktree `temp/ofstd-v08-acceptance-de7f83e1` 上 pack exit 0，full acceptance exit 0/GO；报告绑定同一 candidate/current commit，normalized worktreeStatus 为空，L1–L7 全部 passed，releaseGate passed，artifact manifest/audit report 同 commit，audit blockingItems=0/ERROR=0，Harvey 独立复审 P0/P1/P2=0。Plan 0031 仅可声明 OFSTD v0.8.0 GO；Plan 0032 需重新绑定和复验，Plan 0033/V1.0.0 仍未开始 GO。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 2.34 | 2026-08-20 | 记录 legal candidate `de7f83e1` clean formal pack/full acceptance GO、manifest/audit/releaseGate/clean binding 与 Harvey 独立复审 P0/P1/P2=0；Plan 0031 关闭，仅声明 OFSTD v0.8.0 GO。
- 2.33 | 2026-08-20 | 记录 candidate `45a94309` formal full acceptance L1 surface inventory/L3 fail-closed NO-GO、既有 surface inventory archive 重建与 L1/L3 focused GREEN；formal v0.8 GO 仍未形成。
- 2.32 | 2026-08-20 | 记录 candidate `85b9fd38` formal full acceptance L6 stress NO-GO、owner destroy unlock 生成器修复、stress deadline partition 与 focused L6 GREEN；formal v0.8 GO 仍未形成。
- 2.31 | 2026-08-20 | 记录 Franklin 最终复审 P0/P1/P2=0；focused/quick 仍不构成 formal v0.8 GO。
- 2.30 | 2026-08-20 | 修复 Franklin 独立审查 P2：audit final tracked dirty fail-closed、release/full-acceptance 真实编排顺序测试；focused aggregation 32/32 通过，formal GO 未形成。
- 2.29 | 2026-08-20 | 修复 Franklin 独立审查 P1：audit baseline/schema 聚合校验、v1 schema 兼容、baseline incomplete code 与 Plan0031-only version guard；focused aggregation 31/31 通过，formal GO 未形成。
- 2.28 | 2026-08-20 | 恢复 recovery 分支 release receipt binding、audit schema、有限 release timeout、异常 NO-GO report 与 baseline diff blocked report；focused aggregation 28/28、schema validator 与 quick failed-report smoke 通过，formal GO 未形成。
- 2.19–2.27 | 2026-08-18/20 | serial recovery 与 formal NO-GO corrective 多批次补齐；f33 非法、c2 为 recovery candidate、eca 为唯一 preimage，GO 未形成。
- 1.3–2.18 | 2026-08-16/17 | 前置冻结、surface、Core/C ABI、generator、Native/WASM、SDK/runtime、stress、ABI、consumer 与聚合先后完成；均不构成 v0.8 GO。
