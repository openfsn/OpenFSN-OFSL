---
id: ofsl-rfc-rfc-0002-shared-runtime-module-status-coupling
type: doc.decision
protocol: aiep@1.0
template: DecisionV1
status: draft
module: docs
version: "1.0"
datetime: "2026-06-21T00:00:00+08:00"
---
# title [RFC-0002 解除共享运行时对具体模块 C API 头与错误码的反向依赖]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

本 RFC 记录「共享运行时（`cpp/runtime`）硬依赖具体业务模块的 C API 头与错误码」这一架构债的决策依据与备选方案：当前共享设施层 `ofsn_runtime.cpp` 反向 `#include` 了 `crypto` 模块头与其错误码 `.inc`，违背 P2 / P9 的分层精神；v2 多模块进场后该耦合将线性膨胀。本 RFC 列出至少四个备选方向供核心维护者权衡，**不替维护者拍板、不默认推荐**，当前仍为草案（Draft / proposed），尚未被采纳。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 节 | 内容摘要 |
|---|---|
| `parent` | 指向上级受管文档 |
| `overview` | 说明本债的背景、触发因素、当前代码事实与问题范围 |
| `decision` | 给出本 RFC 只记录问题与备选、不预设结论的核心取向 |
| `alternatives` | 比较四个解耦方向各自的 trade-off，均不预先采纳 |
| `consequences` | 评估各方向落地的共同正面影响、负面风险与缓解措施 |
| `structuredRules` | 列出本 RFC 在评审通过前应遵守的可执行约束 policy |
| `currentStatus` | 说明本决策当前处于 proposed（草案）阶段 |
| `versionHistory` | 记录版本变化 |
| `featureList` | 列出受本决策约束的可追踪条目 |
| `acceptanceRecords` | 记录本草案当前的验收结论 |
| `misc` | 保留历史 front matter 以备复核 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[README.md](README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本 RFC 存在是为了显式记录共享运行时（`cpp/runtime`）反向依赖具体业务模块 C API 头与错误码这一架构债，呈现其触发因素与四个备选解耦方向，以便核心维护者在知情条件下做出权衡决策；在草案阶段，本文件本身即是该债的「显式账本」，防止该债随 v2 多模块进场而被忽视或随意扩大。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSL 的 `cpp/runtime` 是共享设施层。`cpp/runtime/ofsn_runtime.h:1-3` 自述其聚合 `ofsn_alloc` / `ofsn_random` / `ofsn_status` 三项基础能力，「这些设施被所有模块的 `.wasm` 静态链入，不属于任何单一业务模块」；`OFSL-Architecture.md:107` 同样将 `runtime` 列为「共享设施（不算业务模块，所有 `.wasm` 静态链入）」，并在 `:282` 明确 Runtime 共享符号「不属于业务模块跨调」。

状态码查询 `ofsn_status_name()` / `ofsn_status_message()` 是稳定 C API 能力（`SPEC-CAPI §14.4 / §14.5`），其错误名 / 消息映射「由 Generator 维护」（`SPEC-CAPI.md:484/494/502`：全局段位 + IDL `errors.values` 自动产出，禁手写宏数值）。当前实现把这份 Generator 产物以 `.inc` 文件形式注入共享运行时的两个 `switch`，由共享运行时手工 `#include`。

本文档为新建草案，仅记录既有架构债与备选方向，**不新增** H1–H5 / P1–P15，**不臆造**新模块 / 新原则，**不替代** `docs/architecture/OFSL-Architecture.md`、`OFSL-Core.md` 或相关 `SPEC-*` / `META-*` 的语义判断。

触发本决策的是当前代码中已存在、且将随 v2 多模块放大的反向依赖事实：

| 代码事实 | 位置 | 说明 |
|---|---|---|
| 共享运行时硬 `#include` crypto 模块头 | `cpp/runtime/ofsn_runtime.cpp:5` | 共享设施层直接引入具体业务模块的 C API 头 |
| crypto 专属错误码经 `.inc` 编入全局状态查询 | `cpp/runtime/ofsn_runtime.cpp:116-119`（`ofsn_status_message`）与 `:137-140`（`ofsn_status_name`） | 全局 `switch` 内联了模块专属错误码分支 |
| Generator 产出该 `.inc` 供共享运行时 include | `scripts/generator/generate-from-idl.mjs:73` | 每个模块各产一份 `.inc`，落点在共享运行时目录 |
| registry 已预分配多模块错误码段位 | `ofsl/registry/errors.json:56-73` | v2 storage / network / platform 进场后各自有错误码集 |

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

读者是 OFSL 核心维护者、AI 协作代理与代码审查者。核心维护者从本文获得四个备选解耦方向的逐维 trade-off，用于做出是否采纳及选择哪个方向的决策；AI 协作代理从本文获得在草案期间不得据此改动代码的约束依据；审查者从本文获得评审该架构债所需的触发因素、既有约束与风险评估。字段级或架构级判断仍回到对应 SSOT（`docs/architecture/`）。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

**覆盖**：共享运行时 `ofsn_status_name()` / `ofsn_status_message()` 如何在不反向依赖具体模块头的前提下，仍能解析模块专属错误码的名称 / 消息；以及该解耦对 C ABI、Generator 模板、确定性、双轨与现有 crypto 产物的影响面。触发因素代码事实（`ofsn_runtime.cpp:5` 的模块头 include 与 `:116-140` 的 `.inc` 注入）与既有约束（C ABI only-add / Generator 维护错误码闭集 / P5 跨语言一致 / P12 确定性 / H3 multi-wasm）详见 `background` 节。

**不覆盖**：不重新设计错误码段位划分（`ofsl/registry/errors.json` 段位不变）；不改动 `OFSLError` 四字段契约；不涉及 RFC-0001 的 `OFSN_ERR_PERMISSION_DENIED` 全局码申请；不实现任何方案——本 RFC 仅记录决策依据与备选，落地实现待采纳后另行执行。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

核心取向：本 RFC **只记录**「共享运行时反向依赖具体模块 C API 头与错误码」这一架构债的事实、为何是债、v2 触发点，并列出至少四个解耦备选方向供核心维护者评审；**本 RFC 不预设采纳任何单一方向、不默认推荐、不替维护者拍板**。

适用范围：评审对象限于共享运行时状态查询面（`ofsn_status_name` / `ofsn_status_message`）与其错误码注入机制（`.inc` include + 全局 `switch`）。本 RFC 明确**不做**：不在草案阶段改任何代码、不改其它文档、不实现任何备选方向、不放宽既有约束。

选择「只记录、不拍板」这一取向的主要理由：该解耦命中 `runtime_pal_public_surface` RFC 触发项（部分备选方向需新增 Runtime 公共面），依 `AGENTS.md` roadmap 须核心维护者评审；`abi_breaking` 取决于方案（多数方向可设计为 add-only）；其余触发项（new_module / module_dependency / cross_module_resource / coverage_threshold / idl_schema_major / global_error_code）均不命中。若不决策，随 v2 模块进场，共享运行时的两个全局 `switch` 将随模块数线性膨胀，与 P2 / P9 分层精神持续背离，且抬高 H5 / P12 的维护成本。任何采纳方向都必须遵守既有约束（C ABI only-add / Generator 维护错误码闭集 / P5 跨语言一致 / P12 确定性 / H3 multi-wasm），详见 `consequences/mitigation`。四个方向在 ABI / 确定性 / 双轨一致 / Generator 复杂度 / 扩展性上各有取舍，按 redlines「不替用户做权衡」应由维护者在知情下选择。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

下表四个方向均**未采纳**（本 RFC 不拍板）；每个方向的逐维 trade-off 见表后展开。论证：四者在 ABI / 确定性 / 双轨 / Generator 复杂度 / 扩展性上互有取舍，需维护者权衡，不存在无代价的「显然之选」。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| A 运行时维护模块错误码注册回退链（新增 `ofsn_status_register_module` 公共面） | 否 | 共享运行时不再 `#include` 任何模块头；多模块零改共享层；扩展性最好 | 新增 Runtime 公共面（命中 `runtime_pal_public_surface`）；引入注册顺序 / 初始化时机，威胁 P12 确定性 | 扩展性强但代价是新公共面 + 运行期状态，须维护者权衡 ABI 与确定性 |
| B 弱符号 / 链接期 hook（模块翻译单元提供弱符号被共享运行时按段位回退调用） | 否 | 共享运行时源码无需 `#include` 模块头；解析在链接期完成，无运行期注册状态 | 弱符号 / 链接序行为依赖工具链，跨 Native 多平台与 WASM（Emscripten）一致性难保证，威胁 H5 / P12 | 免运行期状态但把复杂度转嫁到链接器与双轨一致，须维护者权衡可移植性 |
| C 每模块自带 status 翻译单元，由 SDK / 链接组合而非共享层 include | 否 | 模块错误码解析随模块产物走，共享运行时只保留全局段位；职责回归模块 | 单一进程链入多模块时需约定全局 `ofsn_status_name` 的分发方式，可能要求按模块前缀路由；跨模块组合面变复杂 | 职责清晰但把组合复杂度上移到链接 / SDK 层，须维护者权衡组合模型 |
| D 维持现状到 v2 再统一重构（本债显式记账、暂不动） | 否 | 零即时改动、零 ABI / 确定性风险；待 v2 真实模块进场后用真实约束一次性重构 | 债继续累积；storage / network / platform 进场时共享层仍需逐一改动，重构窗口被推迟 | 风险最低但延后偿债，须维护者权衡偿债时机与累积成本 |

**逐维 trade-off 展开**（维度：C ABI 影响 / 确定性 P12 / 双轨一致 H5 / Generator 复杂度 / 多模块扩展性）：

| 方向 | C ABI 影响 | 确定性 P12 | 双轨一致 H5 | Generator 复杂度 | 多模块扩展性 |
|---|---|---|---|---|---|
| A 注册回退链 | 新增公共函数，须 only-add + 升 `OFSN_ABI_VERSION` | 引入注册时机 / 顺序，需额外约束保证可重复 | 两轨注册路径须同源，初始化时机一致才能保证一致 | Generator 改为产出「注册项」而非直接 `.inc` switch 分支，模板需调整 | 最佳：新增模块零改共享层 |
| B 弱符号 / 链接 hook | 无新增导出函数（签名不变） | 链接期解析，运行期无状态，本身确定 | 风险点：Emscripten 与各 Native 工具链弱符号语义须验证一致 | Generator 产出弱符号定义单元，模板复杂度中等 | 较好：新增模块新增一翻译单元，共享层不改源码 |
| C 每模块翻译单元 + 链接组合 | 无新增导出函数；但全局 `ofsn_status_name` 分发语义需明确 | 链接组合确定，运行期无注册状态 | 两轨均按链接组合，须保证组合规则一致 | Generator 把 `.inc` 改为独立 `.cpp/.o` 单元，落点移出共享目录 | 较好：模块自带，组合规则一次定清后线性扩展 |
| D 维持现状 | 无变化 | 现状已 `--check` 可重复 | 现状双轨同源 | 模板不变 | 最差：每新增模块改共享层两个 switch |

**与现状的差异说明**：A / B / C 的共同目标是让 `cpp/runtime/ofsn_runtime.cpp` 不再出现 `:5` 的模块头 `#include` 与 `:118/:139` 的模块 `.inc` 注入，使 Generator 产物（`SPEC-CAPI.md:494` 所述映射表）以「不反向耦合共享层」的形式落地；D 则显式选择暂不解耦。

以上对 `ofsn_status_register_module`、弱符号、翻译单元等的描述均为示意，非规范：仅用于说明各方向的耦合形态差异，不构成接口签名或实现细节约定；实际接口与落点待采纳后另行规范。

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- 解耦后（A / B / C 任一），共享设施层维护者受益：`cpp/runtime/ofsn_runtime.cpp` 不再随模块数增长改动，可观察结果是新增 storage / network / platform 时该文件 diff 为空。
- 架构一致性受益对象是全体协作者：共享设施层不再反向 `#include` 业务模块头，恢复 `OFSL-Architecture.md:282`「Runtime 共享符号不属于业务模块跨调」的依赖方向，可观察结果是依赖方向核查（共享层 → 模块的 include 计数）归零。
- 评审清晰度受益对象是核心维护者：四个方向的逐维 trade-off 已列明，可观察结果是评审可直接据表选型而无需重新调研。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- 风险 R1（公共面 / ABI）：方向 A 新增 Runtime 公共面，若漏更新 `OFSN_ABI_VERSION` 或未保证 only-add，会让下游消费方出现 ABI 版本不一致，影响 release 流程与 SDK 消费方。
- 风险 R2（确定性 / 双轨）：方向 A 的注册时机、方向 B 的弱符号链接序，可能在 Native 多平台与 WASM（Emscripten）两轨下产生不一致或不可重复结果，威胁 H5 / P12，影响跨语言一致门禁与 CI `--check`。
- 风险 R3（Generator 模板回归）：A / B / C 均需改 `status_module_errors` 相关模板与产物落点（`generate-from-idl.mjs:73`），若模板契约或回归未同步，影响 Generator 模板契约门禁与现有 crypto 产物。
- 风险 R4（草案误用）：本 RFC 仍为 Draft，若被误当作 Accepted 用作 release gate 放行或直接据此改共享层代码，会让尚未审批的方向进入实现，影响 CI / Release 与代码评审流程。
- 风险 R5（偿债延后）：若选方向 D，本债继续累积；v2 模块进场时仍需改共享层，重构成本被推迟且可能与其它 v2 改动交织，影响 v2 阶段维护者。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- 对 R1：若采纳 A，由 Runtime 维护者保证新增公共面 only-add 并在发布前更新 `OFSN_ABI_VERSION`；判定标准是 release gate 校验 ABI 版本随新函数递增、既有签名零改动。
- 对 R2：由 Runtime / 测试维护者在采纳方向落地时补跨语言一致测试向量（Native 与 WASM 对同一 module-scoped code 的 `ofsn_status_name` 返回一致），并纳入 CI `--check`；判定标准是 P5 tier-1 门禁通过且产物可重复。
- 对 R3：由 Generator 模板维护者在落地时同步更新模板契约与回归，跑 `npm run check:generator-template-contracts` 与 crypto 产物回归；判定标准是模板契约门禁绿、现有 crypto 产物字节级不回归（或回归经审查为预期变更）。
- 对 R4：本 RFC `status` 升级为 Accepted（核心维护者审批）前，release gate 与代码评审均不得据此放行或改共享层代码；判定标准是 gate / reviewer 检测到 RFC 处于非 Accepted 时拒绝。
- 对 R5：若选 D，由维护者在本 RFC 显式记账偿债触发点（v2 首个新模块进场），并在 roadmap 标注；判定标准是 v2 模块 PR 引用本 RFC 作为偿债依据。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/no-decision-until-accepted: 本 RFC 在 status 升级为 Accepted 前不得据以改动共享运行时代码或 Generator 模板，Draft 状态不得作为 release gate 放行或代码落地依据; bind=feature/shared-runtime-decoupling
- policy/runtime-no-reverse-include: 采纳方向落地后，`cpp/runtime/ofsn_runtime.cpp` 不得 `#include` 任何具体模块的 C API 头，且全局 `ofsn_status_message`/`ofsn_status_name` 不得内联模块专属错误码分支; bind=feature/shared-runtime-decoupling
- policy/status-mapping-generator-owned: 模块错误码的名称/消息映射必须仍由 Generator 依全局段位 + IDL errors.values 产出，禁退化为各模块或各 SDK 手写映射; bind=feature/status-mapping
- policy/add-only-public-surface: 若采纳新增 Runtime 公共面的方向，该函数必须 only-add 且发布前更新 `OFSN_ABI_VERSION`，不得修改 `ofsn_status_name`/`ofsn_status_message` 既有签名; bind=feature/shared-runtime-decoupling
- policy/dual-track-status-consistency: 采纳方向落地后必须有跨语言一致测试向量，保证 Native 与 WASM 对同一 module-scoped 错误码的 `ofsn_status_name` 返回一致且产物可重复（CI --check）; bind=feature/status-mapping

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

proposed。本 RFC 为新建草案（Draft），仅记录架构债事实与四个备选方向，尚未获得核心维护者审批，**不得**作为 release gate 放行依据，也**不得**据以改动共享运行时代码或 Generator 模板。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是让本 RFC 作为该架构债的「显式账本」进入代码库，供核心维护者在 v2 模块进场前或任意时机发起评审，选定四个备选方向之一并升级 status 为 Accepted。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

**已完成**：架构债记录（背景、触发因素表含 file:line、既有约束、四个备选方向逐维 trade-off、风险与缓解、5 条可执行 policy）。**进行中**：草案等待评审，暂无 reviewer 操作。**待处理**：核心维护者选定方向、升级 status 为 Accepted、落地实现与跨语言一致测试、补充 acceptanceRecords 证据。本轮工作未改任何代码、未改其它文档、未实现任何备选方向。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0 | 2026-06-21 | 新建 `DecisionV1` 草案，记录共享运行时反向依赖具体模块 C API 头与错误码的架构债，列出 A 注册回退链 / B 弱符号链接 hook / C 每模块翻译单元 / D 维持现状四个备选方向及逐维 trade-off，保持 Draft 语义、不拍板。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/shared-runtime-decoupling: pending: 解除共享运行时对具体模块 C API 头与错误码的反向依赖（去除 `ofsn_runtime.cpp` 模块头 include 与全局 switch 内联模块错误码），具体方向待 RFC 采纳后选定; type=code; files=cpp/runtime/ofsn_runtime.cpp,cpp/runtime/ofsn_runtime.h; tests=docs/rfc/RFC-0002-shared-runtime-module-status-coupling.md
- feature/status-mapping: pending: 模块错误码名称/消息映射的落地形态（Generator 产物注入方式），由共享层 include 改为不反向耦合的组合方式; type=code; files=scripts/generator/generate-from-idl.mjs,cpp/runtime/ofsn_status.h; tests=docs/rfc/RFC-0002-shared-runtime-module-status-coupling.md

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc-0002-draft-pending: pending: 本 RFC 仍为草案，落地验收（核心维护者选定方向、共享运行时去除模块头反向依赖、Generator 模板与产物回归、跨语言一致与确定性门禁通过）尚未开始，待 RFC 升级为 Accepted 并选定方向后补齐; covers=policy/no-decision-until-accepted,policy/runtime-no-reverse-include,policy/status-mapping-generator-owned,policy/add-only-public-surface,policy/dual-track-status-consistency; reviewed=OFSL Architecture; datetime=2026-06-21T00:00:00+08:00

## misc [其他项]
> 要求：仅放置暂时无法归入以上各节的零散内容。每项必须说明无法归类的原因、后续应迁入的正式槽位，以及清理条件。

以下为本 RFC 的历史 front matter 快照，按 RFC-0001 惯例保留以便复核与审批关联落地。它不属于 DecisionV1 任何正式槽位（owners / approvers / related_prs 等审批与关联元数据在本模板中由 acceptanceRecords 与 featureList 承载），无法归类原因：DecisionV1 模板无专用审批元数据节；后续应迁入：审批完成后 reviewer 信息迁入 `acceptanceRecords`，PR 关联迁入 `featureList.tests`；清理条件：RFC 升级为 Accepted 且审批与 PR 关联已在正式槽位体现后可删除本快照。

```yaml
rfc: RFC-0002
title: Decouple shared runtime from concrete module C API headers and error codes
status: Draft
created: 2026-06-21
owners:
  - OFSL Architecture
approvers: []
triggers:
  - runtime_pal_public_surface
related_prs: []
supersedes: []
superseded_by: ""
```
