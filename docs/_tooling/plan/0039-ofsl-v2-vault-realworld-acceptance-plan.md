---
id: ofsl-v2-vault-realworld-acceptance-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: _tooling
version: "1.2"
datetime: "2026-08-29T12:18:30+08:00"
---

# title [OFSL v2 Vault 可复用库驱动实战开发、测试与验收计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上游最终候选与架构验收依据 |
| `overview` | 从一次性验收应用收敛为可复用库驱动实战的目标与边界 |
| `scope` | 可复用包、真实消费者、验收工具和明确排除项 |
| `productDefinition` | Vault 公共能力、首个真实消费者与工作负载 |
| `liveCapabilityBaseline` | 当前候选真实能力、限制与阻塞路由 |
| `architecture` | 上层产品包、OFSL adapter、消费者与证据层边界 |
| `apiCoverageStrategy` | 业务关键链覆盖与既有候选证据复用 |
| `implementationPlan` | 从能力探测到可复用包和真实产品接入的批次 |
| `testPlan` | 包边界、真实流程、安全故障与后置强化测试 |
| `acceptancePlan` | 五道必要门禁、可选强化门禁和声明上限 |
| `executionProtocol` | AI 执行顺序、单一所有者与失败路由 |
| `timeline` | 最小闭环与后置强化里程碑 |
| `risks` | 主要风险与缓解措施 |
| `structuredRules` | 可审计的强制规则 |
| `featureList` | 开发与验收任务状态 |
| `acceptanceRecords` | 当前方案验收记录 |
| `currentStatus` | 当前阶段、目标与下一接续点 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/_tooling/plan/0038-ofsl-v2-final-candidate-acceptance-plan.md](0038-ofsl-v2-final-candidate-acceptance-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本计划以工作包名`@openfsn/vault`建立可安装、可在其他产品复用的上层Vault库，再由薄CLI或真实产品通过公开OFSL制品完成“受控目录→加密快照→进程重启→校验→恢复比对”闭环。计划首先发现影响产品使用的真实能力缺口，其次才生成候选绑定与验收证据；不新增OFSL API，不改DSL/IDL/C API/Core/Generator。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Plan0038已为`ofsl-v2-d3f9c01446cebb7b`闭合32 stage/1369 artifact并签`FINAL_GREEN`。Plan0039 v1.1把Vault业务开发、双宿主、全API记账、安全/故障、性能、24小时soak和G0-G10证据一次性绑定，能形成严格受控验收，但会先建设大量一次性编排，且`examples/**`交付不能直接供其他产品安装复用。v1.2据此把“可复用库与真实产品使用”提升为主目标，把全矩阵与长稳降为后置强化。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

面向Vault库维护者、首个真实产品接入者、OFSL候选验收者与AI执行者。读者需要明确库、产品、OFSL adapter和证据工具各自的所有权、最小交付闭环及声明上限。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

最高必要结论`REUSABLE_REALWORLD_GREEN`仅表示：绑定候选的公开能力支撑一个可打包Vault库，该包经无workspace污染的fresh install后被至少一个已锁定真实产品或独立产品级消费者完成重启后校验与恢复，并通过本计划的关键安全/故障用例。它不等于OFSL `FINAL_GREEN`、生产备份、安全认证、商业分发或正式release。

`HARDENED_GREEN`是可选强化结论，仅在额外宿主路径、规模、性能与长稳门禁完成后签发；不得用其阻塞第一版可复用闭环。若没有获授权的真实产品接入，只能达到`PACKAGE_GREEN`，内部example或mock不得冒充真实产品复用证据。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### immutableInputs [不可变输入]

| 输入 | 当前锚点 | 执行要求 |
|---|---|---|
| candidate manifest | `reports/migrations/v2/candidate-manifest.json` | 必须为`status=final-green`，锁定candidate ID、manifest digest、source commit、source tree与required profiles |
| aggregate receipt | `reports/migrations/v2/final-receipt.json` | 四个required profile与1369项artifact的聚合SSOT |
| build report | `reports/build/build-all-2.0.0.json` | 锁定32个stage、命令、退出码、版本与四profile构建结果 |
| active profiles | `ofstd`、`crypto`、`filesystem`、`logger` | 只消费candidate闭包中的正式包、C++ headers、Native与WASM资产 |
| first real consumer | Batch A锁定的产品、仓库、宿主路径和用户流程 | 未锁定或未获跨仓写入授权时，不得签`REUSABLE_REALWORLD_GREEN` |
| Vault package identity | 工作名`@openfsn/vault`、格式版本与公开API | Batch A检查本仓及目标消费范围内无同名/同责真源后冻结 |

`reports/release/2.0.0/artifact_manifest.json`当前只描述`module=ofstd`的128项artifact，不得冒充四profile聚合manifest。任一候选、包、source或首个真实消费者绑定变化都必须创建新`runId`，失败run不得原地续写为pass。

### includedDelivery [包含范围]

| 交付 | 位置 | 完成条件 |
|---|---|---|
| 可复用Vault库 | `packages/vault/**` | 有独立package/CMake身份、公开API、版本、README、单元测试与pack/install入口；逻辑上属于上层产品包，不登记为OFSL module |
| 薄参考消费者 | `examples/ofsl-vault-cli/**` | 只做参数、展示和库调用，不持有Vault格式、状态机或安全语义 |
| 真实产品接入 | Batch A锁定的外部产品路径 | 须另有跨仓写入授权；只安装受管包，不复制源码、不deep import |
| 实战验收工具 | `tests/realworld/ofsl-vault/**` | 负责fresh install、故障注入、资源采集和报告，不进入运行时库 |
| 不可变证据 | `reports/realworld/ofsl-vault/<runId>/**` | schema-valid、append-only、绑定candidate/package/consumer/source |

### excludedDelivery [排除范围]

| 排除项 | 原因 |
|---|---|
| OFSL模块或Core扩展 | Vault是`filesystem+crypto+logger+ofstd`上层业务编排，必须遵守P11；发现public capability缺口时单独路由OFSL计划并生成新candidate |
| 一次性example持有业务逻辑 | 会使测试代码成为事实源，其他产品只能复制而不能安装复用 |
| 四profile公开API 100%重跑 | 同candidate的Plan0038 receipt已覆盖库级conformance；本计划只覆盖业务关键链和新增消费风险 |
| 初版强制双宿主、10万文件与24小时soak | 这些属于强化证据，不应阻塞首个真实消费者闭环 |
| 真实用户秘密与非owned目录 | 只允许脱敏、合成或产品结构等价语料，所有写入限制在明确owned root |
| 产品/分发承诺 | 密钥托管、云/账号/GUI、独立安全认证、许可证、publish/deploy/release另行规划和授权 |

### writeSet [计划实施写集]

本仓默认写集为`packages/vault/**`、`examples/ofsl-vault-cli/**`、`tests/realworld/ofsl-vault/**`、append-only `reports/realworld/ofsl-vault/**`、本计划及根级索引状态行。根`package.json`只在登记workspace/script确有必要时最小修改。临时consumer、tgz与日志只进`temp/ofsl-vault/**`。

外部产品仓库不在默认写集内；只有用户对具体仓库明确授权后才能接入。跨仓本地开发遵守OpenFSN Junction与唯一源码所有者规则，最终验收必须使用pack产物并确认无Junction、sibling源码或绝对路径泄漏。

## productDefinition [产品定义]

### product [可复用Vault库]

`@openfsn/vault`是工作包名，代表基于OFSL公开SDK组合出的上层、离线、篡改可检测文件快照能力。它不是OFSL Generator target或新基础模块，也不把candidate、runId、receipt、Playwright、性能采样或证据schema暴露给业务调用方。

公共能力至少包含以下稳定操作；具体语言签名在Batch A根据首个真实消费者宿主冻结：

| 操作 | 输入 | 输出 | 稳定错误语义 |
|---|---|---|---|
| `snapshot` | source、vault、调用方持有的key及预算 | snapshot标识与非秘密摘要 | capability unavailable、invalid input、conflict、I/O failure、resource limit |
| `verify` | vault与key | 完整性和对象统计 | authentication failed、corrupt、unsupported format、I/O failure |
| `restore` | vault、destination与key | 恢复统计和摘要 | authentication failed、path rejected、conflict、I/O failure |
| `inspect` | vault | 非敏感格式、版本与对象metadata | invalid/corrupt manifest、unsupported format |

调用方拥有key、源目录和目标目录；Vault库拥有一次操作的状态机与临时对象；OFSL adapter拥有并负责释放所属context/resource handle。package API不得暴露内部OFSL handle，不得把handle跨WASM实例传递。

### firstConsumer [首个真实消费者]

Batch A必须锁定一个真实产品或产品级独立消费者，并记录：产品标识、仓库/目录、用户动作、宿主、Native或WASM选路、输入结构、成功输出和业务失败表现。选择某一宿主只代表本计划的首个落地范围，不构成Native或WASM的全局优先级。

以下均不能单独算真实消费者：包自身单元测试、`examples/**`演示、只调用probe的脚本、mock/stub Provider、直接读取OFSL workspace源码的fixture。若暂未授权外部产品接入，可先完成`PACKAGE_GREEN`并停止提升声明。

### snapshotModel [快照模型]

| 组成 | 规则 |
|---|---|
| manifest | versioned canonical UTF-8 JSON；记录相对路径、大小、SHA-256、chunk metadata、随机salt、算法ID与加密参数；candidate绑定只进入验收报告，不进入可移植业务格式 |
| object文件 | 使用路径摘要命名，避免把原始路径直接暴露在文件名中 |
| encryption | `AES256GCM`；nonce由公开`SecureRandom`生成且同一派生key下唯一，AAD绑定格式版本、snapshot ID、规范化相对路径摘要、chunk index与明文长度 |
| key derivation | 32字节master key通过`HKDFSHA256`配合每snapshot随机salt和域分离info派生encryption/MAC key |
| integrity | object使用AEAD tag；manifest使用派生MAC key执行`HMACSHA256(canonical manifest)`；普通SHA-256只作内容索引 |
| commit | 先写`.partial`，关闭并readback校验后经公开OFSL同Provider `move`提交；只声明已实测的进程中断语义 |
| cleanup | 只删除当前run创建并位于已验证vault root内的`.partial`，不得递归清理未知路径 |

格式schema、canonical JSON、HKDF salt/info、HMAC输入、nonce/AAD、错误归一和golden vectors必须在GREEN实现前冻结。key不得进入manifest、命令回显、日志、错误或报告；只能声明best-effort缩短生命周期，不宣称runtime无法证明的绝对zeroization。

### realWorkloads [真实负载]

| workload | 必要性 | 数据规模 | 目的 |
|---|---|---:|---|
| `vertical-slice` | required | 1–100个边界文件、重启后重新打开 | 最早发现Provider、package、生命周期与持久化缺口 |
| `product-shaped` | required | 首个产品真实目录结构的脱敏或等价生成语料，默认≤1000文件/≤16MiB | 证明功能贴近实际产品而非只过fixture |
| `adversarial-core` | required | traversal、碰撞、坏manifest/object、错误key、受控中断 | 证明关键安全与恢复语义 |
| `stress` | optional hardening | 1万至10万文件、≥64MiB且受预算限制 | metadata压力、whole-buffer上限与性能 |
| `soak` | optional hardening | 最长24小时循环 | 泄漏、句柄耗尽与累积状态；只在必要门禁全绿后串行运行 |

`large-file`不得伪装成streaming。若当前只有whole-buffer能力，必须报告最大安全规模、峰值内存和明确限制，不得为了通过测试私下增加host fallback。

## liveCapabilityBaseline [当前能力基线]

| 已证实事实 | 对本计划的硬约束 |
|---|---|
| `final-receipt.json`才是四profile聚合artifact SSOT | G0校验candidate→receipt→build→artifact/package链，错配即`BLOCKED_INPUT_DRIFT` |
| filesystem当前公开Provider只接受受控`osfile://provider-smoke` | 必须先实跑owned temp目录；若不能服务首个产品，签`BLOCKED_CAPABILITY`并停止库实现，不以内部env或host API补洞 |
| browser WASM默认不含IDBFS/OPFS | 只有public persistent Provider存在且实测时才声明跨会话；否则选择Native首个消费者或把browser持久化标为后置阻塞 |
| logger TS面只有`Logger.write`且默认sink不保证可见输出 | 库可调用脱敏logger，但业务结果和验收证据不得依赖sink可见性 |
| 模块包含`UNLICENSED`、pending metadata，runtime tgz为`private` | 技术pack/fresh-install可继续；公开发布、商业分发与跨组织消费须另签`BLOCKED_METADATA`或完成独立治理 |

能力探测不是形式化准备，而是第一个实战测试。Batch A必须分别产出能力状态和消费者状态：能力状态为`READY_PACKAGE`或`BLOCKED_INPUT_DRIFT/BLOCKED_CAPABILITY/BLOCKED_METADATA/BLOCKED_ENVIRONMENT`；消费者状态为`BOUND`或`UNBOUND`。只有`READY_PACKAGE`允许进入Batch B；`UNBOUND`不阻止形成`PACKAGE_GREEN`，但必须签`BLOCKED_CONSUMER`并禁止进入Batch C或提升真实产品结论。

## architecture [架构]

### decision [边界决策]

| 方案 | 优点 | 代价/风险 | 结论 |
|---|---|---|---|
| 继续在`examples/**`实现完整Vault | 启动快、验收脚本集中 | 无package身份，其他产品只能复制源码；测试与业务事实源混合 | 拒绝 |
| 把Vault加入OFSL module/Core | 可进入生成SDK链 | Vault是业务编排，违反P11；还会触发新契约、依赖边与RFC | 拒绝 |
| 独立上层包+薄消费者+独立验收 | 单一源码所有者，可pack/fresh install，测试真实package边界 | 需要维护明确port/API和一个真实产品接入 | 采用 |

### componentBoundary [组件边界]

| 组件 | 职责 | 禁止事项 |
|---|---|---|
| `packages/vault` | Vault格式、状态机、预算、错误归一、公开API和OFSL adapter port | 不读取candidate/receipt，不生成验收报告，不成为OFSL module或Core |
| OFSL adapter | 只调用正式SDK/package exports并管理context/resource生命周期 | 不deep import、不读Core、不实现密码/文件系统fallback |
| thin consumer | CLI或真实产品UI/流程中的参数、交互和结果呈现 | 不复制manifest、状态机、加密或路径安全逻辑 |
| scenario corpus | 定义产品形态输入、期望摘要、故障点和安全变体 | 不携带真实密钥或用户数据，不为API覆盖率制造无业务调用 |
| acceptance orchestrator | pack、fresh install、启动消费者、注入故障、采集资源与生成报告 | 不修改candidate或Vault业务实现，不把mock算真实成功 |
| evidence writer | 写schema-valid append-only报告与sidecar | 不写业务逻辑，不记录秘密或未脱敏绝对路径 |

### dependencyFlow [依赖方向]

```text
public OFSL artifacts
  -> OFSL adapter
  -> @openfsn/vault reusable package
  -> thin CLI / authorized real product
  -> product-shaped workflow result
  -> acceptance orchestrator and immutable evidence
```

依赖只能向下：消费者依赖Vault，Vault依赖公开OFSL包；测试和证据工具可以依赖Vault，但Vault不得反向依赖`tests/**`、`reports/**`、candidate manifest或consumer源码。首个消费者使用Native或WASM由真实宿主决定；第二宿主只在强化阶段加入。适用多WASM组合只通过bytes/JSON值传递，句柄留在所属实例。

### errorOwnership [失败归属]

| 失败类型 | owner | 处理 |
|---|---|---|
| Vault格式、状态机或公开API错误 | `packages/vault` | 先补可信RED，再做同一阻塞批次修复 |
| OFSL公开API行为与契约不符 | 对应OFSL profile | 冻结本run为failed，建立独立bug计划；修复后用新candidate重验 |
| package/export/install错误 | Vault packaging或OFSL交付链 | 用fresh consumer最小复现定位owner，不允许workspace绕过 |
| 真实产品接入错误 | consumer adapter | 只修薄接入层，不复制Vault语义 |
| public Provider/持久化能力缺失 | OFSL capability | `BLOCKED_CAPABILITY`；不得用host、第三方、stub或内部env补洞 |
| 工具、资源或外部授权缺失 | environment/consumer | `BLOCKED_ENVIRONMENT`或`BLOCKED_CONSUMER`，不算pass/fail |
| license/visibility不允许外部分发 | metadata | 技术证据与发布声明分开，不阻止有授权的本地pack验证 |

## apiCoverageStrategy [API覆盖策略]

### librarySurface [Vault公共面]

Batch A冻结`vault-public-api.json`，至少记录包名/版本、格式版本、public operations、输入输出、错误语义、宿主支持状态、OFSL依赖与首个真实消费者。任何candidate ID、receipt路径、runId、测试scenario对象或内部handle进入public API都必须fail。

### naturalBusinessCoverage [业务自然覆盖]

| profile | 业务用途 |
|---|---|
| `filesystem` | 首个产品路径所需的open/read/close/readAll/write/exists/stat/list/remove/copy/move及权限、路径、Provider、生命周期错误 |
| `crypto` | `SHA256`、`HMACSHA256`、`AES256GCM`、`HKDFSHA256`、`ConstantTime.constantTimeEqual`和公开`SecureRandom` |
| `logger` | `Logger.write`脱敏调用；输出不可见不得影响业务成功或证据 |
| `ofstd` | 仅自然使用Binary、Collections、Time及必要Foundation能力，不为覆盖率扭曲业务逻辑 |

本计划不要求重新执行四profile所有公开方法。Plan0038同candidate receipt负责库级conformance；本轮只要求Vault业务关键链100%由真实消费者覆盖，并为package边界、权限、组合和失败归一等新增消费风险各提供至少一项正例和一项边界/错误例。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### batchACapabilityConsumerAndRed [Batch A：能力、真实消费者与RED]

- [ ] 核对dirty/HEAD、candidate→receipt→build→artifact/package public surface链及`packages/vault`同名/同责实现。
- [ ] 锁定首个真实消费者、宿主路径、用户流程和跨仓授权；未锁定则最多推进`PACKAGE_GREEN`。
- [ ] 实跑owned temp Provider、重启持久性、logger与metadata probe；能力状态非`READY_PACKAGE`停止。
- [ ] 冻结Vault公开API、格式v1、业务关键OFSL调用账本和可信RED。

### batchBReusableLibrary [Batch B：可复用库最小闭环]

- [ ] 建立`packages/vault`的package/CMake身份、exports、版本、README和focused test入口。
- [ ] 实现格式、路径、状态机、错误归一及公开OFSL adapter；业务代码不得依赖验收输入。
- [ ] 完成`vertical-slice` snapshot→退出→verify→restore与逐字节比对。
- [ ] pack后在`temp/ofsl-vault/<runId>/consumer`fresh install，确认无workspace/Junction/deep import/绝对路径/网络偷取。

### batchCRealProductConsumer [Batch C：真实产品接入]

- [ ] 参考CLI保持薄层，只调用packed Vault public API。
- [ ] 在获授权真实产品中安装同一pack产物，运行`product-shaped`用户流程并记录真实失败。
- [ ] 证明产品移除Vault源码副本后仍可安装运行；消费项目不得修改源包Junction目标。
- [ ] 将OFSL缺陷、Vault缺陷与consumer接入错误分别归属，不在产品层绕过。

### batchDSecurityAndFaults [Batch D：关键安全与故障]

- [ ] 覆盖traversal/reparse、碰撞、恶意manifest/object、错误key、nonce探针和资源上限。
- [ ] 覆盖object/manifest partial及受控进程中断；kill只限owned PID树，cleanup只限realpath确认root。
- [ ] 证明认证失败零plaintext提交、零root外写入、零秘密泄漏和稳定错误语义。
- [ ] 无公开故障注入seam时按可观察真实故障模型执行；不得用mock提升为实战通过。

### batchEOptionalHardening [Batch E：可选双宿主、性能与长稳强化]

- [ ] 仅在G0-G4全绿后决定是否增加第二active宿主路径；不设置Native/WASM全局优先级。
- [ ] 按资源预算运行1万/10万文件、≥64MiB、性能baseline和最长24小时soak。
- [ ] 记录延迟、吞吐、RSS、句柄、WASM pages、残留与恢复率；方差超限签`BLOCKED_ENVIRONMENT`。
- [ ] 强化失败不得回写或撤销已真实成立的较低层结论，但不得签`HARDENED_GREEN`。

### batchFFinalReadback [Batch F：证据回读与判定]

- [ ] 冻结baseCommit、Vault package digest、consumer digest、candidate与运行环境。
- [ ] 单owner串行回读G0-G4报告、退出码、sidecar和claim ceiling。
- [ ] 失败签`FAILED/BLOCKED_*`；只有真实产品证据存在才可签`REUSABLE_REALWORLD_GREEN`。

## testPlan [测试方案]

### testLayers [测试分层]

| 层 | 目标 | 运行时机 | 结论上限 |
|---|---|---|---|
| T0 capability/package | public capability、exports、pack与fresh install | A/B后 | `PACKAGE_GREEN` |
| T1 library domain | 格式、状态机、roundtrip、重启和错误 | B后 | library-functional |
| T2 real consumer | 产品形态输入和实际用户流程 | C后 | realworld-functional |
| T3 security/fault | 路径、篡改、错误key、中断、残留和secret scan | D后 | `REUSABLE_REALWORLD_GREEN`候选 |
| T4 optional hardening | 第二宿主、规模、性能和soak | E后一次 | `HARDENED_GREEN`候选 |

### functionalCases [必要功能用例]

| ID | 场景 | 必须证明 |
|---|---|---|
| F-001 | packed package fresh install | 无workspace/Junction/sibling/deep import即可加载公开API |
| F-002 | 单文件snapshot→进程退出→verify→restore | 重新加载后恢复内容逐字节一致，不依赖内存态或测试stub |
| F-003 | product-shaped多文件/嵌套输入 | 真实产品流程成功，manifest排序确定、路径唯一、重复运行结果可解释 |
| F-004 | 空文件、Unicode、空格和长名称 | 无编码替换、截断或路径逃逸 |
| F-005 | inspect无key | 只显示非敏感metadata，不泄漏key或plaintext |
| F-006 | 覆盖保护和失败恢复 | committed目标不被静默覆盖，失败不留下可识别为有效快照的半提交 |
| F-007 | 第二消费者证据 | reference CLI和至少一个授权真实产品使用同一pack产物，业务语义不复制 |

### securityCases [必要安全与故障用例]

| ID | 攻击/故障 | 期望 |
|---|---|---|
| S-001 | `../`、绝对路径、盘符、UNC、混合分隔符、reparse逃逸 | 任何写入前fail-closed，root外零写入 |
| S-002 | 修改manifest、HMAC、ciphertext、tag或AAD | 认证失败，不进入restore，不提交plaintext |
| S-003 | 错误key或nonce重复 | 稳定认证/生成失败，不暴露可利用细节 |
| S-004 | object/manifest partial阶段中断 | 下次启动不识别半提交为有效快照 |
| S-005 | permission denied、源变化、预算耗尽 | 已存在数据不变，错误稳定，cleanup不越界 |
| S-006 | 日志、错误、报告和package扫描 | key、plaintext、凭据、鉴权头和工作区绝对路径零发现 |

### optionalThresholds [可选强化门槛]

正确性、silent corruption、path escape和required攻击拒绝率仍为零容忍。吞吐、资源上限、规模和24小时soak阈值只在Batch E由维护者基于固定机器、warmup、样本法、方差与host-control baseline冻结；首次校准不能同时充当最终性能通过证据。

## acceptancePlan [验收方案]

### acceptanceGates [必要门禁]

| Gate | 证据 | 通过条件 |
|---|---|---|
| G0 capability/input | `preflight-report.json` | candidate链闭合；首个实现宿主已锁定；public Provider足以完成真实owned目录和重启流程；消费者绑定另记`BOUND/UNBOUND` |
| G1 reusable package | `package-report.json` | package/CMake身份、exports、版本、README、focused tests、pack/fresh install全部通过且无源码路径污染 |
| G2 real consumer | `consumer-report.json` | reference CLI与至少一个授权真实产品使用同一pack产物完成F-001至F-007 |
| G3 security/fault | `safety-report.json` | S-001至S-006全部通过，零越界写入、零半提交、零秘密发现 |
| G4 evidence readback | `evidence-index.json`、`final-report.json`及sidecars | 输入绑定、package/consumer digest、命令、退出码、schema和声明上限闭合 |

### optionalHardeningGate [可选强化门禁]

| Gate | 证据 | 通过条件 |
|---|---|---|
| H1 hardening | `hardening-report.json` | 已选择的第二宿主、stress/performance/soak项目按冻结阈值全部通过；未选择项必须写明不进入本轮声明 |

### evidenceLayout [证据目录]

```text
reports/realworld/ofsl-vault/<runId>/
  run-input.json
  preflight-report.json
  package-report.json
  consumer-report.json
  safety-report.json
  hardening-report.json       # 仅执行Batch E时存在
  evidence-index.json
  evidence-index.sha256
  final-report.json
  final-report.sha256
  logs/
```

所有JSON必须先通过版本化schema。`run-input.json`冻结candidate、receipt、build report、artifact digest map、Vault package source/digest、真实consumer source/digest、阈值和环境。报告不得包含自己的SHA-256；其digest写入父级index，index与final report使用独立sidecar。目录append-only，失败run不得覆盖或改写为pass。

### finalDecision [最终判定]

| 状态 | 条件 | 可声明内容 |
|---|---|---|
| `PACKAGE_GREEN` | G0-G1 pass，尚无授权真实产品证据 | Vault库可打包并由隔离consumer安装；不得称真实产品复用已成立 |
| `REALWORLD_FUNCTIONAL_GREEN` | G0-G2 pass，安全/故障门禁未完成 | 已有真实产品功能闭环；不得称安全恢复验收完成 |
| `REUSABLE_REALWORLD_GREEN` | G0-G4全部pass | 绑定候选在明示产品、宿主、规模和故障边界内支撑可复用Vault库 |
| `HARDENED_GREEN` | `REUSABLE_REALWORLD_GREEN`且H1全部选定项pass | 仅追加声明已实测第二宿主、性能、规模或长稳边界 |
| `FAILED` | 任一required gate真实失败 | 明确失败owner、最小复现和不可提升的声明 |
| `BLOCKED_INPUT_DRIFT` | candidate、receipt、build、artifact、package或source绑定不一致 | 停止，不得重建或替换输入 |
| `BLOCKED_CAPABILITY` | public surface缺少真实Provider、持久化、安全算法或必要语义 | 只报告精确缺口，不得fallback |
| `BLOCKED_CONSUMER` | 未锁定或未获授权的真实产品消费者 | 最多保留`PACKAGE_GREEN`，example不得冒充产品证据 |
| `BLOCKED_METADATA` | license、visibility或包状态与目标分发声明不相容 | 技术结果可保留，不得提升为公开分发/商业结论 |
| `BLOCKED_ENVIRONMENT` | 工具、资源预算或测量稳定性不满足 | 仅报告阻塞，不得算pass/fail |

## executionProtocol [AI执行协议]

### requiredOrder [执行顺序]

1. 读取`AGENTS.md`、本计划、Plan0038、candidate manifest、final receipt、build report、正式package元数据和首个消费者入口。
2. 核对`git status --short`、HEAD、Junction/symlink、工具链、同名/同责实现和candidate摘要；不得安装、升级或改PATH。
3. 先完成Batch A真实Provider与重启vertical slice；能力状态非`READY_PACKAGE`立即停止，不建设报告矩阵或业务fallback；消费者为`UNBOUND`时可进入Batch B但不得进入Batch C。
4. Batch B先形成可pack库和fresh install，再让example与真实产品共同消费同一产物。
5. 每个完整阻塞批次后运行focused checks一次；G0-G4稳定后才选择是否运行Batch E长测。
6. 若发现OFSL缺陷，冻结failed run并建立独立bug计划；OFSL修复必须生成新candidate后重验。
7. 最终由主执行代理核对package、真实consumer和证据绑定；不得把最终判断完全外包。

### executionOwnership [执行所有权]

| 角色 | 唯一职责 | 并发规则 |
|---|---|---|
| 主执行代理 | 范围、首个消费者、输入冻结、集成与最终GO/NO-GO | 最终判断不得外包 |
| Vault package owner | `packages/vault/**`唯一源码所有者 | 其他消费者只通过pack/Junction消费，不修改链接目标 |
| consumer owner | 一个真实产品的薄接入层 | 不与package owner重叠修改Vault业务语义 |
| build/artifact owner | 会清理或重建`dist/build`的命令 | 全程串行；默认只读候选，禁止重建 |
| evidence/run owner | 一个`runId`和对应temp/report目录 | 单owner串行、append-only，失败后不可续写 |
| independent reviewer | 只读核对边界、安全、证据和claim ceiling | 只提交findings，不改共享路径 |

### plannedCommands [计划命令]

以下命令是Batch B落地后的计划入口，当前尚未实现，不得当成现有通过证据：

```powershell
npm --prefix packages/vault run test:focused
npm --prefix packages/vault pack --pack-destination temp/ofsl-vault/packages
node tests/realworld/ofsl-vault/run-acceptance.mjs --package temp/ofsl-vault/packages/<vault-package>.tgz --candidate-manifest reports/migrations/v2/candidate-manifest.json --consumer <authorized-consumer-path>
```

聚合器按G0→G4串行，对每步设置超时并验证schema/失败退出码；G0未签`READY_PACKAGE`立即短路，消费者为`UNBOUND`时在G1后停止并保留`PACKAGE_GREEN`上限。Batch E只有在维护者明确选择强化范围且G0-G4全绿后运行。没有真实命令输出和授权consumer证据前不得提升状态。

### dispatchPrompt [后续AI派发提示词]

```text
在<repo-root>执行Plan0039 v1.2。先实跑public Provider与重启vertical slice并尽早锁定真实消费者；能力非READY_PACKAGE立即BLOCKED，消费者UNBOUND时最多做到PACKAGE_GREEN。Vault业务唯一源码放在packages/vault并以pack产物供reference CLI和获授权真实产品消费；禁止把业务写进examples/tests、禁止Core/内部env/deep import/host fallback。先闭合G0-G4的可复用实战结论，再按维护者选择执行第二宿主、性能或24小时soak强化；不得把PACKAGE_GREEN提升成真实产品或release结论。
```

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---:|---|
| M1 / A | capability、首个消费者与RED | 0.5–1天 | `READY_PACKAGE`或`BLOCKED_*`、`BOUND/UNBOUND`、API/format锁、vertical-slice RED |
| M2 / B | 可复用包与fresh install | 1–2天 | `packages/vault`、pack产物、`PACKAGE_GREEN`候选 |
| M3 / C-D | 真实产品、安全与故障闭环 | 1–3天 | consumer/safety报告、`REUSABLE_REALWORLD_GREEN`候选 |
| M4 / E-F | 可选强化与最终readback | 仅按需，2天起 | hardening报告或明确未选范围、final report |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 表现 | 缓解 |
|---|---|---|
| 先建验收系统后发现能力缺失 | 数天后才发现Provider无法访问真实owned目录 | Batch A先做最小重启vertical slice，非`READY_PACKAGE`立即停止 |
| example成为第二真源 | CLI、测试和产品各复制Vault格式/状态机 | 业务只在`packages/vault`，消费者只调用public API |
| 内部fixture假冒实战 | 全绿但没有任何真实产品安装使用 | G2强制同一pack产物进入获授权真实产品；否则最多`PACKAGE_GREEN` |
| 把业务包误登记为OFSL模块 | 违反P11并引入新契约/依赖边 | 工作包保持上层产品身份；确需OFSL新能力时单独RFC/bug计划 |
| package只在workspace可用 | deep import、Junction或绝对路径造成假绿 | pack后fresh install、路径/link/网络泄漏扫描 |
| 安全格式失真 | nonce/AAD/HMAC/cleanup错误 | 冻结格式与golden vectors，关键负例仍为必要门禁 |
| 可选强化再次膨胀 | 双宿主、10万文件和24小时soak阻塞首版 | H1与G0-G4分离，按维护者选择范围独立签发 |
| 声明越级 | package通过被称为产品、安全或release就绪 | 分层状态与schema强制claim ceiling |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/product-layer-package: Vault MUST作为上层可复用包，不登记为OFSL module或写入Core; bind=feature/vault-package,feature/real-consumer
- policy/single-source-owner: Vault格式、状态机与安全语义 MUST只存在于packages/vault，example/test/consumer不得复制; bind=feature/vault-package,feature/reference-consumer,feature/real-consumer
- policy/no-acceptance-coupling: Vault public API与运行时包 MUST不依赖candidate、receipt、runId、tests或reports; bind=feature/vault-package,feature/package-isolation
- policy/public-artifact-only: package与consumer MUST只消费candidate闭包公开入口，禁止workspace deep import、Core、内部env与host fallback; bind=feature/package-isolation,feature/real-consumer
- policy/capability-first: Batch A能力状态非READY_PACKAGE MUST停止；consumer为UNBOUND时只允许推进至PACKAGE_GREEN，不得用mock/stub补洞; bind=feature/capability-consumer-lock,feature/vault-package
- policy/real-consumer-required: 未有获授权真实产品消费同一pack产物 MUST不得签REUSABLE_REALWORLD_GREEN; bind=feature/real-consumer,feature/final-acceptance
- policy/business-coverage-only: 本计划 MUST覆盖Vault关键业务链与新增消费风险，不重复四profile全API矩阵; bind=feature/vault-package,feature/real-consumer
- policy/authenticated-format: manifest MUST使用域分离HKDF+HMAC，object MUST使用唯一nonce AEAD并fail-closed; bind=feature/vault-package,feature/security-fault
- policy/optional-hardening: 第二宿主、stress、performance与soak MUST在G0-G4后按选定范围运行，不阻塞较低层真实结论; bind=feature/optional-hardening,feature/final-acceptance
- policy/single-owner-evidence: shared path/run MUST单owner串行，证据append-only且hash只写父index/sidecar; bind=feature/final-acceptance
- policy/no-secret-evidence: key、plaintext、凭据与环境秘密 MUST不进入包、输出或git; bind=feature/security-fault,feature/final-acceptance
- policy/claim-ceiling: 只有schema-valid G0-G4全pass且真实consumer存在可签REUSABLE_REALWORLD_GREEN，H1只增加已实测强化声明; bind=feature/final-acceptance

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/capability-consumer-lock: blocked: 尚未实跑public Provider或锁定获授权首个真实消费者; type=config; files=packages/vault/config,tests/realworld/ofsl-vault/check-preflight.mjs; tests=tests/realworld/ofsl-vault/preflight.test.mjs
- feature/vault-package: pending: 工作名@openfsn/vault的公开API、格式、状态机和OFSL adapter; type=code; files=packages/vault; tests=packages/vault/test
- feature/package-isolation: pending: pack、fresh install及workspace/Junction/deep-import泄漏门禁; type=code; files=tests/realworld/ofsl-vault/check-package-isolation.mjs; tests=tests/realworld/ofsl-vault/package-isolation.test.mjs
- feature/reference-consumer: pending: 只调用Vault public API的薄CLI; type=code; files=examples/ofsl-vault-cli; tests=examples/ofsl-vault-cli/test
- feature/real-consumer: blocked: 等待锁定具体产品和跨仓授权后接入同一pack产物; type=code; files=tests/realworld/ofsl-vault/consumer-binding.json; tests=tests/realworld/ofsl-vault/real-consumer.test.mjs
- feature/security-fault: pending: 路径、篡改、错误key、中断、残留与secret scan; type=code; files=tests/realworld/ofsl-vault/fixtures,tests/realworld/ofsl-vault/fault-controller.mjs; tests=tests/realworld/ofsl-vault/safety.test.mjs
- feature/optional-hardening: pending: 按需第二宿主、规模、性能与24小时soak; type=config; files=tests/realworld/ofsl-vault/hardening,packages/vault/config/acceptance-thresholds.json; tests=tests/realworld/ofsl-vault/hardening.test.mjs
- feature/final-acceptance: pending: G0-G4与可选H1的不可变证据和分层判定; type=code; files=tests/realworld/ofsl-vault,reports/realworld/ofsl-vault,packages/vault/README.md; tests=tests/realworld/ofsl-vault/run-acceptance.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/plan-refactor-v1-2: pass: 已将一次性验收应用重构为可复用上层库、薄消费者、真实产品与独立证据层，并把双宿主/性能/soak降为后置强化；仅证明计划审计; covers=policy/product-layer-package,policy/single-source-owner,policy/real-consumer-required,policy/optional-hardening,policy/claim-ceiling; reviewed=main-agent; datetime=2026-08-29T12:18:30+08:00
- test/plan-audit-v1-1: pass: 已校正输入、能力、安全、证据、owner与声明；仅证明历史v1.1计划审计; covers=policy/public-artifact-only,policy/capability-first,policy/authenticated-format,policy/single-owner-evidence,policy/claim-ceiling; reviewed=main-agent-and-independent-reviewer; datetime=2026-08-29T10:17:32+08:00
- test/plan-created: pending: 尚未创建Vault package、运行RED或任何实战门禁，不得声明PACKAGE_GREEN或REUSABLE_REALWORLD_GREEN; covers=policy/public-artifact-only,policy/real-consumer-required,policy/claim-ceiling; reviewed=main-agent; datetime=2026-08-29T08:58:54+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

draft/audited；v1.2方案边界已收敛，可复用库、真实消费者和实战证据均未开始。public Provider、首个真实消费者、宿主路径与package metadata仍须Batch A实跑/锁定。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

从Batch A验证真实owned目录与进程重启能力，尽早锁定首个获授权产品消费者和Vault package public API；仅`READY_PACKAGE`后实现最小可pack库，消费者`UNBOUND`时在`PACKAGE_GREEN`收口，不先建设双宿主、10万文件或24小时soak。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已确认Plan0038候选、四profile聚合receipt与已知Provider/metadata限制；已把v1.1的一次性`examples/**`业务实现改为`packages/vault`唯一源码所有者，把真实产品消费设为必要门禁，并将全API记账与强制长稳移出最小闭环。尚未创建package、运行Provider probe、选择真实产品或产生任何实战证据；release和外部产品写入均未授权。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.2 | 2026-08-29 | 按真实复用目标重构：新增上层Vault包与真实产品门禁，业务移出example/test，G0-G10收敛为G0-G4，双宿主、规模、性能与24小时soak改为后置强化。
- 1.1 | 2026-08-29 | 修正聚合输入、能力、安全、API、owner、证据与声明上限。
- 1.0 | 2026-08-29 | 建立Vault四profile实战验收计划。
