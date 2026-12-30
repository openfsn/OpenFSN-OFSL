---
id: ofsl-cross-module-plan-0006-canonical-context-c-abi-cutover
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: completed
module: _cross-module
version: "1.7"
datetime: "2026-09-29T18:13:10+08:00"
---

# title [canonical Context C ABI 单接口切换计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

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

[OFSL 开发文档入口](../../development/README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

在可信基线、版本身份、owner/lifecycle 合同和生产 V2 编译入口冻结后，一次性删除 `_with_auth` 双接口，使每个逻辑操作只保留 IDL `cSymbol` 指定的 canonical C ABI；权限操作直接在该签名借用 `ofsn_context_t`，但 auth 不承担资源 owner 职责。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前 Generator 将非空 `attributes.requires` 展开为 contextless 默认拒绝门面和 `_with_auth` 授权入口，119 个后缀符号进入头文件、Native/WASM export、SDK 与测试，形成未发布候选阶段的双公开面。维护者已明确要求开发期选择唯一、通用、稳定接口，不保留兼容别名。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

Compiler、Generator、C ABI、SDK、Native/WASM、模块实现、测试与消费端维护者，以及审核 RFC-0025/RFC-0027/Decision0002/Plan0005 的维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本批删除 `_with_auth` 双接口，以唯一 `cSymbol` 按 `attributes.requires` 生成签名并验收 `ABI_GREEN`；`requires` 仍是唯一权限真源，不改授权要求或新增 `contextPolicy`。filesystem DSL/Core/Provider 与资源语义留待 Plan0005 在 `ABI_GREEN` 后独立实施，不阻塞本批。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 范围 | 实施边界 |
|---|---|
| 治理与规格 | G0 分别冻结产品 release semver、C ABI 版本、IDL/IR schema 版本、历史 candidate/evidence 身份和外部采用事实，再冻结唯一 canonical 签名、owner/lifecycle 语法及获批 `requires`；局部 supersede 旧双接口规则，同批同步 `SPEC-CAPI`、`SPEC-Runtime-PAL`、跨模块规格与 RFC 引用。RFC-0027 仍 proposed，不把草案写成 accepted。 |
| Compiler/IR/IDL | 已授权：Composite 2 项仅进 synthetic V2 fixture，产品 DSL 为 delete tombstone；Storage 为 V2 resource `create/set/get/remove/clear`，缺键 `remove` 返回 `NOT_FOUND`；Language 按 RFC-0024 为 `create/configure/trans/transAsync/dispose` 且 `requires=[]`。Storage/Language 只经现有 DSL→IR/IDL→Generator 链迁移；V1 仅限显式 fixture，禁止第二编译链、反推 profile 或手写 symbol。 |
| Generator/产物 | 共同 emit model 中 `cName=IDL cSymbol`；非空 `requires` 仅改变唯一名称的签名与校验。同步 header、glue、Native/WASM exports、SDK、adapter 与 readback；无 alias、无 auth shim、无第二 Core。 |
| 业务面 | 109 项 currentV2 保留 `cSymbol`。历史 10 项 V1 不等于 10 项产品 API：Composite 2 项 synthetic-only，Storage 5 项转 V2 resource，Language 3 项由 RFC-0024 取代；Crypto 的 Legacy 命名仍属 currentV2。 |
| 调用与测试 | 真实 caller 逐一迁移；先证明既有 owner/lifecycle/异常保护 suite 在未改行为时 GREEN，再建立只因双符号、签名顺序和旧调用面而 RED 的 canonical gate。安全正负例、资源生命周期、V1 拒绝负例迁移保留。旧名负向扫描只针对 current/staged 活动面，历史文字证据可保留。 |
| filesystem 后续批次 | 本批禁止修改 filesystem DSL/Core/Provider 或专用业务 vectors。Plan0005 仅可在 `ABI_GREEN` 后作为独立批次实施并消费 canonical ABI；不得与本批共享实施窗口或成为 `ABI_GREEN` 的前置条件。 |
| 排除 | 不新增 Runtime/PAL 公共 API、第二权限表、模块名称特判；不恢复 frozen 默认 target，不发布/push。冻结 candidate/receipt/manifest/baseline 与既有 dirty 证据不删改。 |

逐项候选见 [Report0003](../report/0003-canonical-context-permission-compatibility-inventory.md)；其 119 条附件是授权前历史 inventory，只读保留，不作为当前合同、生成输入或 gate 固定数量。
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### governanceAndRed [治理与 RED]

- [x] **G-1 基线完整性门**：在任何 RED、生成或产品编辑前记录 HEAD、全部 dirty/untracked 路径、文件 owner、拟接续 patch 的 raw digest 和当前测试入口；禁止 reset/clean/stash、覆盖或把既有改动认领为本批成果。先恢复并运行 `resource-handle-lifetime`、owner/wrong-owner/dependent/exception 等保护 suite：若无法证明它们在待接续基线上 GREEN，必须转到隔离 worktree 或精确基线复现，确认集成策略后才可继续；不得删除历史文档、伪造锚点或降低门禁。
- [x] **G0-V 版本、采用与 RFC-0026 对账门**：分别记录产品 release semver、C ABI 版本、IDL/IR schema 版本、历史 `2.0.0` candidate/report 身份、拟议 `1.0.0` 归一以及已知外部稳定采用事实。当前架构/RFC 的首发 product/C ABI `1.0.0` 与 IDL/IR schema `2.0.0` 不能混称；registry/release/tag 证据只证明未见正式发布，不能穷尽外部源码复制。维护者本轮明确确认目标未发布、直接删除且不采用兼容模式，该书面指令构成本候选切换授权，并据此记录 RFC-0026 的已发布 ABI add-only 条款不适用于该候选面；不得扩张为“任意外部副本不存在”。一旦后续出现正式发布或稳定采用反证，立即停止同版本删除，改由新 major/显式版本化迁移合同承接。历史报告保持原字节。
- [x] **G0-1 冻结唯一决策**：新建 RFC-0028（编号以 live 索引为准）作为全局 canonical Context C ABI 决策，明确部分 supersede RFC-0020 `permission` 行和关联 `_with_auth` 规则；`requires=[]` 时 canonical `cSymbol` 不带 context，`requires` 非空时同一 `cSymbol` 在参数 index 0 接收 `const ofsn_context_t* context`，其余参数相对顺序不变且 owner 无例外；受保护操作保留参数名 `context`，冲突 fail-fast；RFC-0020 其他已接受决策继续有效。
- [x] **G0-2 原子治理切换**：同一治理批次同步 RFC-0020 的 partial supersession 关联、RFC-0026 兼容条款对账记录、`SPEC-CAPI`、`SPEC-Runtime-PAL`、`docs/_cross-module/spec/0001-*`、RFC-0027、Decision0002、Plan0005 及开发/root 导航；不得改写 RFC-0026 的历史 accepted 事实。RFC-0027 只负责原子 supersede RFC-0025 的 filesystem 旧合同，Plan0021/0022 的 add-only 双接口规则只作为历史证据保留。禁止新旧 auth ABI 规则同时 active。

### signatureFreeze [签名冻结]

- [x] **G0-3 完整签名语法冻结**：新决策先按无状态函数、service operation、resource create/op/destroy、async、buffer probe/retry、复合输入输出冻结确定性签名语法，再由 live registry/获批 DSL/IDL 机器展开 exact-set、返回类型、全部形参顺序和 SDK 实参顺序；禁止按历史 119 快照手写 prototype。V1 IDL 无 `cSymbol` 时必须由正式 DSL/RFC 定义，不能由旧 header 反推；RFC-0027 保持 proposed。
- [x] **G0-3A owner/lifecycle ABI 决策**：明确 service owner/module context 的 canonical 来源、resource create/op/destroy 的 owner 参数语法、借用 Context 固定在 index 0（其余参数顺序保留、owner 不构成例外），以及 owner shutdown、liveness、wrong-owner、dependent resource 和 Native/WASM instance 隔离行为。cleanup 型 `destroy` / `dispose` 使用 `requires=[]`；显式敏感 `close` / `commit` 保留授权，filesystem `close` 例外不得由析构隐式调用；resource 不得保存借用的裸 Context。`ofsn_context_t` 只承载授权，不得兼作 owner；若现有公共面无法表达 owner，立即停止并另立 Runtime/PAL RFC，禁止由 filesystem 或 Generator 私下补第二 owner 模型。
- [x] **G0-3B 唯一生产编译入口**：Composite tombstone、Storage V2、Language RFC-0024 已进入 registry/DSL 驱动的 production V2；V1 仅限 fixture/拒绝负例。scope/registry 5/5 通过；本门不证明 Core anchor 已闭合。
- [x] **G0-4 清理边界审批**：仅在源调用和测试向量迁移已分配 owner 后批准旧权限兼容代码删除。Report0003 分类为只读审计候选，不是生成配置或删改授权。普通历史文档须先定位真实门禁失败并迁移引用；冻结 receipt/candidate/manifest/baseline 和既有 dirty 证据不得为过门禁删除。

### baselineAndRed [基线与 RED]

- [x] **A0 保护基线 GREEN**：在不修改产品行为的精确基线上运行并保留 `resource-handle-lifetime`、owner/wrong-owner/dependent/exception、allow/deny 和 Core-before-reject 现有有效断言；任何失败先按既有回归处理，不得算作 canonical ABI RED。只有保护基线 GREEN，才允许建立新失败测试。
- [x] **A1-1 当前基线清单**：从 live registry、正式 V2 IDL、current/staged header 和真实调用自动计算函数、`cSymbol`、`requires`、index-0 Context、owner 与 export exact-set；历史 119 快照仅作定位，当前数量和旧面由脚本实测，不手填固定行数。
- [x] **A1-2 配置驱动 canonical RED**：优先修改既有 `generatedCoreAnchorBinding.test.mjs`、`nativeExportSurface.test.mjs` 和 migration operational contract 的通用遍历断言，使失败只由双符号、旧 SDK 调用、签名/实参顺序或 exact-set 漂移触发。新建 `tests/generator/canonicalContextPublicSurface.test.mjs`，owner 为 Generator 测试线，输入为 registry、获批 IDL 和 current/staged 生成物，输出为 C++/TS SDK/adapter exact-set；缺目标、存在旧方法/旧 call target 或顺序不一致即失败。不得把无关 lifecycle/anchor 回归包装为本迁移 RED。
- [x] **A1-3 lowering 等价类 RED**：用共享 synthetic fixture 覆盖六类公共 lowering：无 context 纯函数、带 context 静态函数、resource create/op/destroy、buffer probe/retry、async operation、复合输入输出；每类验证 header/glue/Native/WASM/SDK 一致，不为每个实际函数复制测试体。
- [x] **A1-4 权限快照与 RED**：保存获批 DSL/IDL 的自动 `requires` 快照作为只读证据，断言未经批准的权限增删/重排为零，不建立第二配置。共享 fixture 覆盖空 auth、缺任一 scope、多 scope 全满足、检查错误；拒绝必须在 Core 前发生且不提交业务输出。本批不得改变任何模块的权限声明或 filesystem 授权语义；测试动态读取当前配置，不硬编码数量。

### generatorCutover [Generator 切换]

- [x] **B0 三组源合同迁移**：Composite synthetic-only；Storage V2 resource 与 Language RFC-0024 source/Core anchor 已闭合，focused tests 通过。
- [x] **B1 Generator 单点改造**：canonical `cName` 直出唯一签名与实现体；权限检查仍位于 Core 调用前。
- [x] **B2 投影与观察面收敛**：active `ts/cpp_sdk`、C ABI、Native/WASM、observation/readback 已收敛；frozen targets 保持未改。
- [x] **B3 手写调用迁移**：active caller 已迁 canonical 名称和 context 实参，无旧门面转发。
- [x] **B4 旧面精确退出**：active public surface 已删除双名称、shim、双导出和旧观察字段。
- [x] **B5 保留及 caller 迁移**：typed/async/resource 通道保留，active caller 与 runtime 已迁移。

### downstreamProductBatches [下游产品批次]

- [ ] **C1 filesystem 后续批次**：`ABI_GREEN` 后按 Plan0005 独立实施 filesystem DSL/Core/Provider 与 vectors；当前批次不改这些文件、不验收该业务。后续必须消费 canonical ABI。
- [x] **C2 单次受管重生成**：26 组 Compiler check 与 431/14 Generator check 闭合；未改 frozen targets。

### acceptanceAndConsumer [验收与消费者]

- [x] **D1 `ABI_GREEN`**：本批唯一完成门。配置驱动 exact-set、Compiler/Generator/schema、focused 与 `ci:tooling` 均通过；结论只证明 canonical ABI 与 active 生成投影。
- [ ] **D2 `FILESYSTEM_FUNCTIONAL_GREEN`**：后续独立验收 filesystem 业务、owner/liveness/wrong-owner、URI grant、probe/retry、零提交、close cleanup、Native/WASM parity 与 pack/materialize；不是本批内容或 `ABI_GREEN` 前置条件。
- [ ] **D3 `SECURITY_GREEN`**：后续安全 claim ceiling。仅在 RFC-0026 trusted issuer/identity、generation、可变 revocation、逐操作重验、原子 commit/Broker 与攻击反例通过后签发；静态 permission 或普通进程内检查不足以证明安全，也不阻塞 `ABI_GREEN`。
- [ ] **D4 全局 ABI baseline**：复用唯一 baseline owner，从 registry/获批 IDL 自动建立受影响 profile 的 symbol、签名、Native/WASM export、artifact digest 与 provenance readback；旧 candidate/receipt/manifest 保持原始字节与历史 verdict。

### migrationAndConsumerAcceptance [迁移与消费者验收]

- [x] **D5 删除与保留测试核查**：active 断言已迁通用 suite；历史 fixture 与 frozen 资产不计入 current public surface。
- [x] **D6 ABI 产物核对**：active header/glue/Native/WASM/SDK call target 已核对；frozen targets 未改且未恢复默认。
- [ ] **E `OFSC_RUNTIME_GREEN`**：ABI 与所需 filesystem gate 通过后，OFSC 独立真实运行并记录 `runtimeExecuted=true`；无 fallback、私有映射或复制头文件。本门不属于或阻塞 `ABI_GREEN`。
- [ ] **F `RELEASE_GO`**：仅在版本身份、平台 receipts、`SECURITY_GREEN`、声明所需的 OFSC 与正式 artifact/source 绑定闭合后判定；属于后续门，不阻塞 `ABI_GREEN`。

### parallelExecution [并行执行边界]

| 工作线 | 文件所有者 | 可并行工作 | 汇合条件 |
|---|---|---|---|
| A：治理与基线 | 主代理/维护者 | G-1、G0-V、G0-1 至 G0-4；先恢复保护 GREEN 再建立 canonical RED | 版本/采用分支、owner/auth 契约与真实 RED 有证据 |
| B：10 项 V1 源合同 | 对应 DSL/模块所有者 | 仅修改正式 DSL，按既有 Compiler 规则准备 V2 输入 | 不新增转换器或编译入口；由唯一最终重生成确认 V2 loader/readback |
| C：Generator 与自动化 | Generator/测试所有者 | 共同 emit model、registry/IDL 派生 exact-set、真实 caller 迁移 | 不维护第二清单；输出唯一 canonical surface 与真实 RED→GREEN |
| 主代理集成 | 主代理 | 冲突复核、唯一 Compiler/Generator、单次重生成、分层门禁和最终 verdict | A/B/C 的输入全稳定后进入一次生成与 `ABI_GREEN` 验收；Plan0005 不并行进入本批 |

### automatedTestModel [配置驱动测试模型]

1. **真源与 oracle**：模块来自 registry，签名/权限来自获批 V2 IDL；按 G0-3 语法机器展开 live set，禁止手写数量或表。逐项比较 current/staged header、glue、export、SDK，旧后缀必须不存在。
2. **跨产物 exact-set**：复用 active module 循环检查 header、`.def`、WASM 与 emit model；新 SDK surface 测试独立检查 C++/TS/adapter 方法、call target 和实参顺序。
3. **等价类与 runtime**：共享 fixture 只覆盖六类 lowering；业务 allow/deny/revoke 继续走模块 matrix/vectors/common runner，filesystem 不建第二 runner。
4. **扫描边界**：`_with_auth` 仅可出现在活动面缺失断言和历史证据，历史文字不得误计为公开接口。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| G-1/G0 | 保护既有基线，冻结版本、签名、owner 和生产编译入口 | 本批首阶段 | baseline receipt、accepted 决策/RFC 与同步规格 |
| A0/A1 | 保护 suite GREEN，再用 registry/IDL 派生 canonical RED | G0 后 | 归因明确的 exact-set RED |
| B | 正式 DSL 迁移 10 项 V1、Generator 单点切换并迁移 caller | A1 失败原因确认后 | 生产 V2-only、唯一 canonical surface、无 shim |
| C/D1/D4/D6 | 唯一 Compiler/Generator 单次重生成并完成 `ABI_GREEN` | B 的输入全部稳定后 | focused/tooling 与受影响 Native/WASM/SDK/ABI baseline 证据 |
| 后续 D2/D3/E/F | 独立推进 filesystem、security、OFSC 与 release claim | `ABI_GREEN` 后，分别满足各自依赖门 | 各自功能、安全、runtime 或 release 证据；均不阻塞本批 `ABI_GREEN` |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解与停止条件 |
|---|---|---|
| RFC-0020 权限行仍 active | 新旧 auth ABI 规范同时有效 | RFC-0028 明确 partial supersede 范围、版本与关联字段；规格和 Plan 同批切换 |
| 版本轴混称或只查本地 tag | 同版本破坏 ABI、历史 evidence 被误写 | G0-V 分别核实 product/C ABI/schema/candidate/adoption；外部采用须维护者/消费者确认，历史报告只读 |
| 未对账 RFC-0026 add-only | 删除已发布符号违反 accepted 决策 | G0-V 形成“未发布候选不适用”或“已发布走新 major/版本化迁移”二选一证据分支；未闭合即停 |
| dirty 基线已删 lifecycle 锚点 | 新 RED 混入旧回归，生成覆盖他人改动 | G-1 记录 owner/digest，先跑保护 GREEN；无法建立基线即用隔离 worktree，禁止 reset/clean/stash |
| auth 被当作 resource owner | wrong-owner/实例隔离无法表达 | G0-3A 分离 owner 与 auth；缺公共 owner 模型即停并另立 RFC |
| Compiler 从生成 IDL 猜 profile | 循环真源与重复编译链 | G0-3B 固定 production V2，V1 仅显式 synthetic fixture；冲突 fail-fast |
| 只重命名 `_with_auth`，仍保留 contextless wrapper | 表面单名、实质双语义 | exact-set 同时检查声明、定义、export 和 SDK 调用；发现 alias/shim 即 RED |
| 新增 `contextPolicy` 或手写权限表 | 出现第二权限真源 | 只认 `attributes.requires`；无法表达的所有权问题回到 resource envelope 或另立 RFC，不在本计划加字段 |
| 119 个手写测试/期望表 | 维护成本与漂移 | inventory/oracle 从 registry/IDL 动态派生；手写只覆盖 lowering 等价类和业务向量 |
| 全仓字符串替换 | 破坏历史证据、函数参数或 frozen 文档 | 先分类 generated/handwritten/test/history；只改活动面，历史记录保持原字节 |
| filesystem 等待全模块业务闭环 | 主线被全局迁移拖住 | shared Generator 完成后 filesystem 立即接入；其他模块业务语义不是 filesystem Core 实施前置 |
| filesystem 代理同时改 Generator | 共享文件冲突与第二 lowering | 文件所有者隔离；共享 Generator 仅主代理集成 |
| 自动化 exact-set 通过但权限行为错误 | 把结构 GREEN 当安全 GREEN | 全局 ABI gate 与模块 runtime matrix 分开；filesystem 必须另跑 allow/deny/revoke/grant 语义 |
| 旧消费者依赖 contextless 候选符号 | 一次性破坏性迁移 | A1 inventory 显式列出；开发期不保兼容，逐调用迁移并以新的 baseline 冻结 |
| 重生成覆盖 dirty worktree | 丢失用户或其他代理改动 | 生成前重新核对 status/owner；不 reset/clean/stash，不覆盖未归属改动，冲突即停 |
| 冻结 candidate/receipt 被重写 | 证据失真 | 旧证据只读；内容变化生成新 candidate/baseline/receipt |
| full CI/构建再次填满 D 盘 | 测试中断或证据不完整 | 每个昂贵阶段前检查项目 `temp/**` 与剩余空间；只清理已核实的可再生项目临时目录 |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### publicAbiRules [公开 ABI 规则]

- policy/single-public-symbol: 每个 live IDL 函数只允许公开 `cSymbol` 一个 C ABI 名称，current header/glue/Native/WASM/SDK 中不得存在其 `_with_auth` 别名或 contextless duplicate; bind=feature/generator-canonical-abi,feature/generated-surface
- policy/requires-single-source: `attributes.requires` 是唯一权限真源；空数组生成无 context canonical 签名，非空数组生成带 context canonical 签名，禁止 `contextPolicy`、模块名推断或第二权限清单; bind=feature/governance,feature/generator-canonical-abi
- policy/no-compatibility-surface: 新 canonical baseline 前执行一次破坏性切换，不提供 alias、forwarder、default-deny shim、fallback 或旧 SDK 方法; bind=feature/generator-canonical-abi,feature/consumer-migration
- policy/original-chain-only: 所有接口变化必须由 DSL/IR/IDL 与共同 Generator 投影，禁止手改 IR/IDL、C header、`dist` 或 materialized SDK; bind=feature/generated-surface
- policy/config-derived-tests: 全量 ABI inventory、expected symbol 和 context 判定必须从 live registry/IDL 自动派生，不得手写数量、测试或配置副本; bind=feature/automated-red,feature/automated-green
- policy/exact-export-set: C header、Windows `.def`、WASM exports、SDK call target 与 emit model 必须 exact-set 一致且每个 module symbol 恰好一次; bind=feature/generated-surface,feature/abi-baseline

### baselineAndVersionRules [基线与版本规则]

- policy/baseline-integrity-first: RED 前记录 HEAD、dirty owner/digest 并保持 lifecycle/owner/exception 保护 suite GREEN；禁止 reset、clean、stash 或用旧回归冒充迁移 RED; bind=feature/baseline-integrity,feature/automated-red
- policy/version-axes-separated: product semver、C ABI、IDL/IR schema、candidate/evidence 与外部采用分别取证；历史 evidence 不原位改写; bind=feature/governance,feature/abi-baseline
- policy/rfc0026-compat-reconciliation: registry/tag 只证明未见正式发布，不能穷尽外部源码复制；本次切换授权来自维护者明确“未发布、直接删除、无兼容”。如出现稳定采用反证 MUST 停止同版本切换并改走新 major/显式版本迁移; bind=feature/governance,feature/consumer-migration
- policy/owner-auth-separation: 非空 `requires` 时借用 `const ofsn_context_t* context` MUST 位于 index 0，owner 参数相对顺序不变且无位置例外；owner/liveness/wrong-owner/实例隔离由 G0-3A 单一合同表达，`ofsn_context_t` 不兼任 owner; bind=feature/governance,feature/filesystem-downstream
- policy/production-v2-only: 10 项 V1 合同迁完后 production 编译固定 V2；V1 仅显式 synthetic/test fixture，禁止从生成 IDL 反推 profile; bind=feature/production-v2-migration,feature/generator-canonical-abi

### integrationRules [集成规则]

- policy/core-no-context-policy: Generator glue MUST 复用共享 `buildContextPermissionChecks` 并调用 `ofsn_context_has_permission`，在 Core 前校验全部 `requires` scope；Core 不解析、保存或决定 context/permission。实现与门禁待验收; bind=feature/generator-canonical-abi,feature/filesystem-downstream
- policy/context-name-reserved: `context` MUST 是受保护公开操作的保留隐式参数名；业务参数同名时 Compiler/Generator MUST fail-fast，不得静默改名; bind=feature/generator-canonical-abi,feature/automated-red
- policy/borrowed-context-lifecycle: resource MUST NOT 保存借用裸 Context；cleanup 型 `destroy` / `dispose` MUST 为 `requires=[]`，显式敏感 `close` / `commit` 继续鉴权，filesystem `close` 不得由析构隐式调用; bind=feature/generator-canonical-abi,feature/filesystem-downstream
- policy/filesystem-downstream: Plan0005 是 `ABI_GREEN` 后的独立批次，不与本计划并行，不修改本批 filesystem DSL/Core/Provider；后续必须消费同一 canonical ABI 并单独通过 resource gate; bind=feature/filesystem-downstream
- policy/red-before-green: 产品改造前必须看到由当前双符号导致的真实 RED 并核对失败原因，禁止通过删断言或降低范围换 GREEN; bind=feature/automated-red,feature/generator-canonical-abi
- policy/history-immutable: 历史 candidate、receipt、manifest、baseline 的验收正文与原始字节不重写；新表面使用新证据。G0 可按正式决策同批更新 RFC 治理 supersession 关联字段，但不得改写历史验收事实或原位重签; bind=feature/governance,feature/abi-baseline
- policy/rfc0020-partial-supersession: 新 RFC 必须明确 partial supersede RFC-0020 的 permission/_with_auth 决策并保留其他 v2 决策；正式版本事实不明或已发布时禁止实施; bind=feature/governance,feature/abi-baseline
- policy/ofsc-after-ofsl: OFSC 仅在 ABI 与其所需 filesystem gate 闭合后消费新 baseline；禁止私有映射、复制头文件和 fallback，且 OFSC 不作为 `ABI_GREEN` 前置条件; bind=feature/ofsc-consumer
- policy/evidence-ceiling: `ABI_GREEN`、filesystem runtime、`SECURITY_GREEN`、consumer GREEN 与 release GO 分别判定；D2/D3/E/F 是后续 claim ceiling，不阻塞 `ABI_GREEN`; bind=feature/automated-green,feature/filesystem-downstream,feature/ofsc-consumer
- policy/security-claim-ceiling: `SECURITY_GREEN` 依赖 RFC-0026 trusted identity/revocation/atomic commit 与攻击反例；静态 permission 或功能 allow/deny 不足以签发，也不阻塞 `ABI_GREEN`; bind=feature/security-green,feature/filesystem-downstream

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### governanceAndTestFeatures [治理与测试功能]

- feature/baseline-integrity: done: HEAD/dirty owner 与保护门已核对; type=config; files=docs/root/log/0001-canonical-context-plan-audit.md; tests=tests/generator,tests/executable-contracts
- feature/governance: done: RFC-0028 与 active Context ABI 规格同源; type=doc; files=docs/rfc,docs/architecture/SPEC-CAPI.md,docs/architecture/SPEC-Runtime-PAL.md; tests=.openfsn/aiaudit/docs/Protocol.md
- feature/automated-red: done: canonical、anchor、async 与 exact-set RED 已归因并转绿; type=code; files=tests/generator,tests/migration/v2; tests=tests/generator/canonicalContextPublicSurface.test.mjs

### implementationFeatures [实现功能]

- feature/production-v2-migration: done: Composite、Storage、Language production V2 与 Core anchors 闭合; type=code; files=ofsl/dsl/modules,ofsl/registry/modules.json,cpp/core; tests=tests/compiler,tests/language,tests/storage
- feature/generator-canonical-abi: done: 单一 canonical symbol、共享权限链与 deferred 投影闭合; type=code; files=scripts/generator/lib,generator/templates; tests=tests/generator
- feature/generated-surface: done: active C ABI/Native/WASM/TS/C++ SDK exact-set 闭合; type=code; files=cpp/c_api,scripts/generator/lib,generator/templates; tests=tests/generator/canonicalContextPublicSurface.test.mjs,tests/executable-contracts
- feature/consumer-migration: done: active Runtime/caller 已迁 canonical 入口; type=code; files=packages/ofsl-runtime/src,tests; tests=tests/runtime,tests/modules
- feature/filesystem-downstream: pending: `ABI_GREEN` 后按 Plan0005 独立闭合 filesystem resource/security/Core/Provider 并在 canonical ABI 上验收；不属于当前批次; type=code; files=docs/_cross-module/plan/0005-filesystem-original-chain-cross-platform-plan.md,ofsl/dsl/modules/filesystem,cpp/core/filesystem,tests/modules/filesystem; tests=tests/modules/filesystem,tests/framework/filesystem-permission-context.mjs

### acceptanceFeatures [验收功能]

- feature/automated-green: done: active ABI focused/tooling 与 Native/WASM/SDK 核对通过; type=config; files=package.json,tests/framework,tests/modules; tests=tests/generator,tests/executable-contracts
- feature/abi-baseline: blocked: 复用唯一 baseline owner 按 registry 覆盖受影响 profile，生成 exact-set/signature/export/artifact baseline/readback 并保留旧证据原字节; type=config; files=scripts/release/extract-baseline.mjs,scripts/release/diff-baseline.mjs,baseline/abi,baseline/idl,reports; tests=tests/release/canonicalContextAbiBaseline.test.mjs,tests/ofstd/abi/check-baseline.mjs
- feature/security-green: blocked: 后续按 RFC-0026 完成 trusted issuer/identity、generation、可变 revocation、逐操作重验、原子 commit 与攻击反例后签发；不是 `ABI_GREEN` 前置条件; type=code; files=docs/rfc/RFC-0026-miniapp-ofsl-identity-capability-isolation.md,cpp/runtime,cpp/core; tests=tests/framework,tests/security
- feature/ofsc-consumer: blocked: filesystem 后续门满足后，由 OFSC 独立消费 canonical package/manifest/loader/runtime；不是 `ABI_GREEN` 前置条件; type=code; files=docs/_cross-module/decision/0002-ofsc-consumes-canonical-filesystem-contract.md; tests=packages/ofsl-consumer-kit/test,tests/executable-contracts

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### finalD1Acceptance [D1 最终验收]
- test/plan0006-d1-abi-green: pass: fresh ci:tooling 19 stages exit 0；Compiler 26、Generator 431/14、schema72/15、usage81/0；canonical14/14、deferred31/31、assembly19/19、active permission16/16；既有 Native55/55、WASM14/14、D6 pass 保留。frozen targets 零 diff且不在 active 门禁。D4 formal baseline unchanged，Batch F provenance 6/9；allocator quartet、Language process callbacks、SECURITY/OFSC/RELEASE/cross-platform 均未验收; tests=tests/generator/canonicalContextPublicSurface.test.mjs,tests/compiler,tests/language,tests/storage,tests/generator,tests/executable-contracts,tests/runtime,tests/modules; covers=policy/single-public-symbol,policy/no-compatibility-surface,policy/exact-export-set,policy/evidence-ceiling; reviewed=Codex-main+independent-acceptance-audit; datetime=2026-09-29T18:13:10+08:00

### contextPolicyDocSync [Context 策略文档同步]
- test/plan0006-final-d1-d6: blocked: all-modules 757/26; six npm gates exit 0; focused G/R/SDK 34/34,51/51,47/47; Native 55/55; WASM 14/14; D6 pass. D1 ci:tooling exit 1: current dirty Language/Storage/deferred runtime usage findings 110/49/24 + 1 Language stale (HEAD 0/0); no in-scope repair without unauthorized Core/gate changes, so ABI_GREEN withheld. D4 temp-only; formal baseline unchanged; SECURITY/OFSC/RELEASE/cross-platform NO-GO; covers=policy/single-public-symbol,policy/evidence-ceiling,policy/security-claim-ceiling; reviewed=Codex-main+independent-ci-audit; datetime=2026-09-29T13:58:00+08:00
- test/plan0006-core-anchor-preflight: blocked: preflight 精确拒绝 Language 4 项与 Storage 6 项缺失 Core anchor；Composite tombstone未投影。Generator未启动，`ABI_GREEN` 不成立; covers=policy/production-v2-only,policy/evidence-ceiling; reviewed=Codex-main+independent-core-anchor-audit; datetime=2026-09-28T22:28:13+08:00
- test/plan0006-source-focused: pass: Compiler60/60、Generator22/22、Runtime38/38、Platform11/11、schema72/15与VIR-001..023通过；不证明正式产物或Core语义; covers=policy/single-public-symbol,policy/evidence-ceiling; reviewed=Codex-main+independent-subagents; datetime=2026-09-28T22:28:13+08:00
- test/context-governance-doc-sync: pass: RFC-0028 与 active 规则已同步参数 index 0、保留名、共享权限链与借用生命周期；本记录仅验收治理文本，后续合同迁移与实现状态以上方 live 记录为准; covers=policy/owner-auth-separation,policy/core-no-context-policy,policy/context-name-reserved,policy/borrowed-context-lifecycle,policy/rfc0026-compat-reconciliation; reviewed=Codex-subagent; datetime=2026-09-28T11:34:47+08:00

### existingGovernanceRecords [既有治理与测试记录]
- test/p0-a0-baseline: pass: clean HEAD `6bccbbe1` 的保护 suite 19/19、22/22、1/1，均 exit 0; covers=policy/baseline-integrity-first,policy/red-before-green; reviewed=Codex-main; datetime=2026-09-28T08:28:24+08:00
- test/g0-governance: pass: owner 书面确认未发布/直接删除/无兼容构成候选切换授权；tag 为空与 npm E404 只证明未见正式发布，不宣称穷尽外部源码复制；RFC-0028/active SSOT 已同步，历史 evidence 未改; covers=policy/rfc0020-partial-supersession,policy/single-public-symbol; reviewed=Codex-main+p0-governance-auth+p0-postfix-governance; datetime=2026-09-28T08:28:24+08:00
- test/plan-v1-2-document-validation: blocked: 7 份文档 valid 且 proof 刷新成功；scoped audit 仅因既有 resource-handle-lifetime 锚点回归 exit 1，未运行产品测试; covers=policy/baseline-integrity-first,policy/evidence-ceiling; reviewed=Codex-main; datetime=2026-09-28T04:50:07+08:00
- test/plan-v1-2-scope-realignment: pass: 最终独立复核无 P0/P1/P2；仅覆盖 v1.2 文档范围一致性，未运行产品测试; covers=policy/single-public-symbol,policy/production-v2-only,policy/filesystem-downstream,policy/evidence-ceiling; reviewed=GPT-6-Luna-final; datetime=2026-09-28T04:42:18+08:00
- test/plan-v1-1-independent-review: pass: v1.1 只读复核无 P0/P1；结论仅覆盖 v1.1 文本，不能替代本版复核; covers=policy/rfc0026-compat-reconciliation,policy/owner-auth-separation,policy/production-v2-only,policy/security-claim-ceiling; reviewed=GPT-6-Luna-independent-final; datetime=2026-09-28T02:26:03+08:00
- test/plan-document-validation: blocked: 历史 scoped audit 因既有 resource-handle-lifetime anchor 缺失 exit 1；不代表产品 RED; covers=policy/single-public-symbol,policy/evidence-ceiling; reviewed=Codex-main; datetime=2026-09-27T19:01:22+08:00
- test/plan-independent-review: fail: superseded by v1.1，不能验收当前文本; covers=policy/requires-single-source,policy/rfc0020-partial-supersession; reviewed=Codex-main; datetime=2026-09-27T18:59:21+08:00
- test/product-implementation: blocked: 本轮只完成受管计划、独立复核和文档诊断；尚未写 RED、修改 Generator、重新生成、构建或运行模块验收; covers=policy/red-before-green,policy/evidence-ceiling; reviewed=Codex-main-plan-only; datetime=2026-09-27T18:25:22+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

completed；D1/D6 已闭合并签发 `ABI_GREEN`，仅覆盖 canonical ABI 与 active 本机生成投影。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

Plan0006 已完成。D4 formal baseline、Plan0037 Batch F、完整 allocator quartet 与 Language process callbacks 保持独立未完成。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

2026-09-29：fresh `ci:tooling` 19 stages exit 0；Compiler26、Generator431/14、schema72/15、usage81/0，canonical14/14、deferred31/31、assembly19/19、active permission16/16；frozen targets 未改。D1 `ABI_GREEN` 已签；D4/SECURITY/OFSC/RELEASE/跨平台仍 NO-GO。2026-09-30（实施后回归补充）：三份来源校正 IR 经 `check:compiler`（26 pairs）与 `ci:tooling`（20 stages，含当前 `ci:fast` 17 stages）通过；仅 `_dslHash` 同步到 DSL 原始哈希，DSL/API 未变、IDL 零差异。保留既有 `ABI_GREEN` 判定，不扩展为 release GO。

### nextSteps [下一步]

Plan0006 无剩余实施项。frozen Node/Java/PHP/Python SDK 删除按维护者 2026-09-29 授权另立受管批次；Plan0005、D4 与 release 继续独立验收。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.7 | 2026-09-29 | 闭合 Language/Storage/runtime usage 与 frozen 边界，签发 D1 `ABI_GREEN`。
- 1.6 | 2026-09-28 | 同步三组授权、Compiler写入与10个anchor NO-GO。
- 1.5 | 2026-09-28 | 固定 Context index 0/保留名、共享权限链和借用生命周期。
- 1.4 | 2026-09-28 | 校准未发布候选切换授权与外部采用证据上限。
- 1.3 | 2026-09-28 | 接受 RFC-0028、同步 active SSOT 与 A0 保护基线。
- 1.2 | 2026-09-28 | 收敛 canonical ABI/`ABI_GREEN`，分离 filesystem、安全、消费与 release。
- 1.1 | 2026-09-28 | 增加 dirty 保护、版本/owner合同、双门与分层 claim。
- 1.0 | 2026-09-27 | 新建全局 canonical Context C ABI 切换计划：确定单一 `attributes.requires` 真源、配置驱动全量测试、无兼容切换及与 Plan0005 并行集成边界。
