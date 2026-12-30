---
id: ofsl-rfc-0020-v2-layered-public-surface-breaking-upgrade
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: accepted
module: root
version: "1.9"
datetime: "2026-09-29T19:05:00+08:00"
rfc: "0020"
title: ofsl-v2-layered-public-surface-breaking-upgrade
created: "2026-08-23"
owners: owner
approvers: OFSL-maintainer
major: "2.0.0"
triggers: abi_breaking,runtime_pal_public_surface,idl_schema_major,module_dependency,cross_module_resource
related_prs: none
supersedes: "RFC-0013 (partial, effective only when accepted)"
superseded_by: "RFC-0028 (partial: permission/_with_auth only); RFC-0029 (partial: frozen asset retention and compatibility entry points)"
---

# title [RFC-0020 OFSL v2 分层公共表面不兼容升级与增量证据复用验收决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

裁定 v2 公共面。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | RFC 治理与发布父规范 |
| `overview` | breaking upgrade 的事实、目的、读者和边界 |
| `decision` | 拟议分层、命名、类型、并发与一次切换决策 |
| `appendix` | 当前证据与分层、命名、类型、Runtime、并发、切换细则 |
| `alternatives` | 关键方案与拒绝理由 |
| `consequences` | 正面影响、迁移成本和缓解措施 |
| `structuredRules` | 可审计的拟议硬约束 |
| `featureList` | 决策、同步和实施放行状态 |
| `acceptanceRecords` | 当前仅待审的治理记录 |
| `currentStatus` | accepted 状态和声明上限 |
| `versionHistory` | 文档版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[META-Governance-Release](../architecture/META-Governance-Release.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

为拟议的 OFSL/OFSTD `2.0.0` 建立一次不兼容公共表面决策：保留唯一 DSL→IR→IDL→Generator→`ofsn_*` C ABI→C++ Core 主链，把应用 API、Native Runtime ABI、WASM bridge 与 internal symbol 分层，把逻辑值类型从 `Memory`/`Collections` service 中剥离，并由同一元数据机械投影 C、C++、TypeScript 与 TypeScript 派生 JavaScript。目标是消除当前 God Class、冗长符号、模块名推断与线程安全特判，而不是新增第二套 façade、registry、lowerer 或兼容层。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

本草案建立时，live checkout 为 `main...deploy/main` 且工作树 clean。primitive/numeric lowering、resource lifecycle 和当前 Runtime 可以复用，但 exposure、God Surface、通用 thread-safety capability、allocator quartet 与跨语言 public projection 尚未闭合。Plan0023 已 `superseded`，Plan0029 只闭合其既定 resource lifecycle 范围；详细 live 证据见 `evidenceBaseline`，不得据此宣称 v2 已实现。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 架构维护者、DSL/Compiler/Generator、C ABI/Runtime/PAL、C++ Core、active TS/C++ SDK、Native/WASM、package/release、测试与安全审查维护者。读者需要据此决定是否接受 major breaking及本草案已选择的canonical JSON/bytes-only边界、审查命名投影，并判断四张实施Plan何时可以解锁。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本 RFC 限定 `2.0.0` 公共表面、类型、命名、资源并发、Runtime ABI 与一次切换，范围为 OFSTD 和 active `crypto`/`filesystem`/`logger`。目标仅 C、C++、TypeScript、派生 JavaScript 与 WASM。RFC-0029 要求删除 Java/PHP/Python；Node 仅在 OFSC consumer gate 归零前保留，均不进入 v2 验收。`storage`/`network`/`platform`/`language` 不在本批范围。

本 RFC 本批次仅激活受管决策文档，不修改任何 active Architecture/SPEC、Schema、Compiler、Generator、Runtime、Core、SDK、命令或 baseline。`status: accepted`、唯一 major 与 verb ledger 已由维护者裁定；active SSOT 同步和机器 target readback 仍是实现前置，RFC accepted 不等于实现、验收、发布或外向动作授权。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

**核心结论（已接受）**：OFSL/OFSTD 2.0.0 MUST继续只有一个受限TypeScript契约书写面、一次`VerifyIRPass`、一个`ofsn_*` C ABI与一个C++ Core；先完成逐声明改造矩阵并一次冻结全部active DSL，再由同一冻结IDL先生成/readback C ABI、后生成SDK/bridge/skeleton，随后依次闭合OFSTD与`crypto/filesystem/logger` Core。三层GREEN后先breaking cutover，再只对一个clean post-cutover candidate执行全面生成和验收。应用只消费一套Portable Application Contract；不得按类或模块反复运行完整链，也不保留alias、fallback、shim或并行façade。

### acceptedBatch0Decisions [Batch 0 已接受决策]

| 决策域 | 已接受边界 |
|---|---|
| major/carrier | major 固定为 `2.0.0`；composite 唯一使用 `canonical_json`；Hash bytes-only one-shot，RFC-0025 仅增补 SHA-256 bytes context |
| API 基线 | V1公共能力默认改造保留；C/C++/JavaScript/Java是合理并集参考池，不机械求交集或复制全集；一次任务优先简单façade，连续状态才公开高级resource |
| verb/symbol | public verb只来自Spec0003版本化闭集；本次只增补`normalize/add/subtract/difference/now/info`；subject逐行冻结，冲突时扩大subject，禁止alias/fallback |
| permission | 经 RFC-0028 部分取代：默认无敏感权限时 `requires=[]`；非空 `requires` 仍由 DSL 机械决定 auth，但公开面只保留同一 `cSymbol`，不得生成 `_with_auth` 或无 auth shim |
| resource | `Q` 统一映射 `linearized` capability；owner/dependency 必须显式记录并绑定同一 unit/WASM instance |
| deletion/logger | cutover 旧 public surface 统一 `oldSurfaceAction=delete`；Logger 只保留 `Logger.write(LogRecord)` 与既有 Runtime sink，不保留 packed bytes/`critical=4` |

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### evidenceBaseline [当前证据基线]

| 现行事实 | 已证实边界 | v2 需要裁决的缺口 |
|---|---|---|
| primitive/type owner | 固定宽度整数、浮点、`string`、`bytes` 已登记；TS `int64/uint64` 为 `bigint` | logical value owner 与 exposure 尚未统一 |
| composite | `array/map/optional` 已存在，v1 wire 为 Canonical UTF-8 JSON | 本草案已选择canonical JSON，仍待RFC accepted/SSOT同步 |
| Numeric | Core 2526/0 | contract 仅 6/8，存在 frozen target 与旧 stage parser 漂移 |
| resource | RFC-0015/Plan0029 envelope、active/waiter/destroy wait 已实现，相关 focused 通过 | Verify/Generator 仍有模块名特判 |
| Runtime | Native/WASM 同源，现有 `ofsn_alloc/free` 有收窄检查与 `free(NULL)` no-op | allocator quartet与bytes-only公共projection尚未实现 |
| target/SDK | `ts/cpp_sdk` active，C ABI/Native/WASM always-emit | 无 per-declaration exposure，God Class 仍存在 |

### decisionMatrix [公共表面决策矩阵]

| 维度 | 已接受决定 | 明确禁止 | 字段级 owner |
|---|---|---|---|
| 主链 | 单一 DSL→IR→IDL→Generator→`ofsn_*`→C++ Core，同源 Native/WASM | 第二 façade/lowerer/Core 或目标端语义推断 | 公共 API 规格 |
| exposure | 每个 declaration 恰有 `value_type/portable_api/native_runtime_abi/bridge/internal` 一类 | registry/template 重复语义 | DSL/IDL |
| 命名 | C++ `openfsn`、TS ESM、C 为最短全局唯一 `ofsn_` subject+verb | 手填 symbol registry、旧 alias、`delete` | DSL/IDL + generated collision gate |
| 逻辑值 | `string/bytes/list/map/set` 映射宿主 owned value | `Memory/Collections` service、OFString/OFList、ThreadSafe 容器 | type registry + canonical JSON |
| hash | 保留 `ofsn_sha256` / `SHA256.hash(bytes)`；RFC-0025 仅增补 `SHA256Context` | file Provider、其他算法 Stream/update/finalize | bytes-only 公共 API 规格 |
| unit/SDK | unit 按 resource/WASM owner，SDK owner 按开发者职责 | 目录推断、跨 unit handle、手写 SDK | DSL publicOwner + Generator |

完整 exposure 投影、宿主类型、动词闭集、ownership 与负向 allowlist 由 [公共 API 规格](../root/spec/0001-ofsl-v2-public-api-layering-and-projection.md) 唯一定义；RFC 只裁决方向，不复制字段级规则。

### compositeCarrierDecision [G1：Canonical JSON 单一 Composite Carrier]

| 选项 | ABI/实现影响 | 结论 | 论证 |
|---|---|---|---|
| G1-A：Canonical UTF-8 JSON | C carrier 继续使用 bytes+length；SDK 投影为宿主 owned value | 选择 | 复用 P13、现有 codec/向量和 Native/WASM 通道，最小化 v2 blocking surface |
| G1-B：typed carrier | 新增递归 layout、alignment、endianness、WASM memory 与全套 baseline | 本次拒绝 | 扩大 ABI/Schema/consumer 改造面，不符合快速完成 v2 的优先级；未来若有性能证据另立 RFC |

G1 的已接受唯一值为 `canonical_json`。map key 按 UTF-8 字节序排序，set 按元素 canonical JSON 字节序排序；decoder 深度、总字节、元素数、重复 key/set element、unknown field 与 numeric spelling 必须由公共 API 规格和共享向量冻结。Generator 不得同时发射 typed carrier。该选择随本 RFC accepted 作为治理决策生效；实现仍须等待 active SSOT、DSL/IR/IDL 与 readback 门禁。

### bulkInputDecision [G2：v2 Hash 仅接受 Owned Bytes]

Hash one-shot 入口及 owned/borrowed-call-scope bytes 原义不变，retained/async 必须复制。RFC-0025 accepted 仅增补 crypto-owned `SHA256Context.create/update/digestHex` bytes resource；digest/error 释放、Native RAII 回收 abandoned context，owner destroy 兜底；`destroy` 仅 `native_runtime_abi`，SDK 不公开。其余算法仍禁止 Stream/update/finalize 与用户循环分块。

v2 不引入 file URI、filesystem handle、跨模块 Provider、条件文件权限或第二个 file hash C symbol。文件读取由应用/SDK 按值组合 bytes 与 SHA context；crypto 不直调 filesystem C ABI、不传跨模块 resource。one-shot 算法复用内部 bytes validation/dispatch helper，不产生第二实现。

公共 API 规格、Plan0003、closed verb registry 与向量 MUST 同步 RFC-0025 窄例外；实施走 Plan0005，禁其他算法 streaming、file Provider、第二 backend 或 Node target；实现、打包与消费者验收未完。

### runtimeAndConcurrencyDecision [Runtime、并发与模块边界]

| 维度 | 已接受决定 | 实施前仍需验证 |
|---|---|---|
| allocator | 以 `ofsn_malloc/calloc/realloc/free` 替换 `ofsn_alloc`，C/C++ public、TS/JS hidden、WASM glue internal | checked conversion/overflow、realloc failure、NULL/zero、owner/instance |
| concurrency | 普通值实例隔离；resource 复用 RFC-0015/Plan0029 唯一 envelope/lease/lifecycle，并删除模块名特判 | `linearized` capability、竞态向量、WASM fail-closed、禁止全局锁/持锁外部工作 |
| unit/SDK | unit按resource/provider/WASM owner，SDK class按认知职责；跨unit只复制canonical JSON/primitive/raw bytes owned value | publicOwner projection、无跨实例handle |
| 模块接力 | 通用类型/DSL/C ABI/Generator 先闭合，再完成 OFSTD，最后迁移 `crypto/filesystem/logger` | `CONTRACT_GREEN`、`OFSTD_GREEN`、`MODULES_GREEN` 三张串行 receipt |

allocator、resource、模块职责的字段级要求分别由公共API规格与Plan0037/0036/0003/0038承载，本RFC只批准breaking方向和门禁。

### executionSequenceDecision [完整矩阵、契约冻结与唯一候选]

| 阶段 | 唯一工作内容 | 允许的验证 | 明确禁止 |
|---|---|---|---|
| S0 决策与机器台账 | 固定canonical JSON、bytes-only Hash、bool=`int32_t`、`synchronization`、`Logger.write(LogRecord)`、`Path.remove`；生成全部active v1 inventory并逐行完成target decision | 文档诊断、inventory completeness、人工审查 | `unmapped/ambiguous/manual`行进入DSL改造 |
| S1 通用基础 | 先用 fixtures 实现 v2 Schema、DSL metadata grammar、Compiler/VerifyIR、C ABI emitter、multi-owner SDK projection、resource dependency、candidate manifest 与既有 runner 复用协议 | 工具链 focused、negative fixture、determinism double-run | 修改 active DSL、运行 profile/full、创建第二 registry/runner |
| S2 CONTRACT_GREEN | 一次修改全部 active `.ofsl.ts` 并冻结 source digest；从同一 IDL 先生成 C header/glue/export，再生成 C++/TS/JS/WASM 投影，逐行 readback 无差异 | Schema/Compiler/Generator/C/C++ compile、symbol/ownership/readback | 按 class/unit 重复 generate/build，手改 IR/IDL/generated |
| S3 OFSTD_GREEN | 消费CONTRACT_GREEN，批量实现OFSTD pure/value Wave与resource/concurrency Wave的唯一`cpp/core`语义 | 每Wave一次focused及一次OFSTD aggregate共享向量 | OFSTD未GREEN即实现独立模块Core |
| S4 MODULES_GREEN | 在冻结契约和通用生成链上批量实现 `crypto/filesystem/logger` Core | 模块 focused、密码学/权限/并发负例 | 模块内修改 DSL/Schema/Generator/C ABI；发现缺口必须废弃候选并回 S1/S2 |
| S5 CUTOVER_APPLIED | 先完成CUTOVER_READY审计，再在同一受管变更中删除v1 active symbol/import/command/生成特例并更新v2 baseline/manifest；历史与frozen资产保留 | old-surface negative、cutoverDigest、manifest completeness、clean diff | 在删除前创建final candidate、保留alias/fallback |
| S6 FINAL_GREEN | post-cutover clean candidate依Spec0002 evidenceReuse闭合full/profile/consumer/package/readback/release全覆盖 | required失败NO-GO；唯一新receipt集 | 禁重复生成/计数、按profile签candidate |

“生成 C++”只指 Generator 直出的 SDK、adapter、bridge 与 Core-facing skeleton；真实算法/语义仍只允许在 `cpp/core/<module>/` 手填一次。C ABI 与 C++ 交付面都 MUST 来自同一冻结 IDL；执行顺序不得被解释为允许手写 C ABI 或生成第二套 Core。

改造矩阵是迁移与验收台账，不是第二语义真源：v2 语义列必须由 DSL/IR/IDL readback 填充，人工只记录迁移动作、状态和证据。DSL freeze 后任何 declaration 改动 MUST 废弃当前 IR/IDL/C++/C ABI/SDK/WASM candidate；不得只局部重跑一个类继续沿用旧 digest。

### breakingCutover [一次不兼容切换]

实施 MUST 先取得 `CONTRACT_GREEN`、`OFSTD_GREEN` 与 `MODULES_GREEN`，再于一个受管 cutover 批次删除旧 `Memory`/`Collections`/`Crypto` God Surface、旧 `ofsn_memory_*`/`ofsn_collections_*`/冗长 `ofsn_crypto_*`、`ofsn_alloc`、旧 `ofsl` C++ namespace、旧 import path/命令和生成特例，并更新 v2 baseline/manifest。只有完成删除后的 clean candidate 才允许运行唯一 FINAL_GREEN 全门禁；不得使用删除前的 GREEN 结果证明最终交付，不得让 v1/v2 两套公开面同时成为真源，不提供 alias、fallback、兼容 shim 或 page-private façade。

历史 RFC、Plan、receipt、baseline 与 changelog MUST 保留；当前 frozen asset 服从 RFC-0029：删除 Java/PHP/Python，Node 在 OFSC gate 归零后连同兼容入口删除。旧 public symbol/import/command 在 active package、export allowlist 和真实 consumer 中 MUST fail-closed。

### openSourceReleaseBaseline [开源库最低门禁]

v2 technical/release GO 必须逐项提供真实证据，未实现项保持 pending/blocked：SemVer major 与 ABI/IDL/WASM baseline、稳定错误模型、所有权/内存安全、输入校验、权限与 secret redaction、crypto 常量时间要求、可移植性与无未定义行为、异常安全、确定性、性能预算与 benchmark regression、ASan/TSan/UBSan/LSan、fuzz/property/negative tests、Native/WASM/真实 C/C++/TS/JS consumer matrix、文档示例/迁移说明/changelog、reproducible builds、依赖/license/third-party/SBOM/supply-chain、symbol export allowlist、package 完整性以及贡献者可读性/维护性审查。

### supersessionBoundary [与现行决策的关系]

| 现行决策/规范 | accepted 后的关系 | 保留内容 | 已接受修订方向 |
|---|---|---|---|
| RFC-0013 | partial supersession，不删除历史 RFC | 单一 `ofsn_*` C ABI、Foundation leaf、单一版本、无第二实现 | 普通 unit 必须 `ofsn_<unit>_*` 改为全局唯一 subject+verb；`ofsn_alloc` 改为 allocator quartet |
| RFC-0015/Plan0029 | retain/reuse | owner context、唯一 registry/envelope、active/waiter/destroy wait 与竞态语义 | 删除模块名特判，改为 DSL/IDL capability 驱动 |
| RFC-0019 | RFC-0029 部分取代 | active/always-emit 面与历史证据 | 删除 Java/PHP/Python；Node 等 OFSC gate 归零 |
| RFC-0028 | partial supersession | 本 RFC 的单一主链、subject/verb、resource owner、breaking cutover 与无兼容层规则 | 仅取代 permission 行的 `_with_auth` 双符号投影；非空 `requires` 改为同一 `cSymbol` 接收借用 auth |
| RFC-0029 | partial supersession | active 面与历史证据 | 取代 frozen 资产永久保留和兼容入口规则；Node 受 consumer gate 约束 |
| `SPEC-SDK`/`SPEC-Repo` | accepted 后受控同步 | PascalCase、自动生成、类文件优先、单一 C ABI | C++ canonical namespace `ofsl` 改为 `openfsn`，新增 exposure/public owner 投影 |

本 RFC 已 accepted；现行 RFC/SPEC 的历史约束继续保留。本文件和 [Spec0001 公共 API 分层与投影规格](../root/spec/0001-ofsl-v2-public-api-layering-and-projection.md) 作为本批次治理输入，但在 active SSOT、DSL/IR/IDL 与 readback 闭合前，不得被代码或 release gate 当作已实现的运行时事实。

### versionPolicy [版本绑定]

目标版本固定为 OFSL/OFSTD `2.0.0`。implementation MUST 在首个代码变更前绑定该唯一 major SemVer，并同步 package、ABI/IDL/WASM baseline 与 release plan；MUST NOT 在 active v1 baseline 上原地破坏。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| DSL exposure + 单一机械投影 | 是 | 一个声明驱动所有 public/bridge/internal 输出 | 需要 Schema/Compiler/Generator 全链 major 变更 | 唯一满足单一真源和跨语言一致性 |
| 由 registry 或目录维护公开面 | 否 | 初期实现简单 | 重复 DSL 事实，易产生 target/目录推断漂移 | registry 只负责组合和交付 |
| 保留 v1 façade 并新增 v2 façade | 否 | 迁移表面平滑 | 双真源、双测试、双文档且违背明确无兼容要求 | breaking major 应一次切换 |
| 手写 C++/TS 友好 façade | 否 | 可快速改善局部体验 | 绕过 IDL/Generator，跨语言漂移 | 所有投影必须机器生成 |
| 公开 ThreadSafe 容器 wrapper | 否 | 类型名看似表达并发 | 无法替代资源所有权/竞态语义，扩大 API | 普通值隔离，resource 复用唯一 envelope |
| 用全局锁统一资源安全 | 否 | 实现简单 | callback/I/O 死锁、吞吐和重入风险 | 必须实例级 lease/linearization |
| `ofsn_malloc/calloc/realloc/free` 替换旧 allocator 且无 alias | 是 | C/C++ 语义完整、命名清晰 | 需要全链 breaking 改名与 baseline 更新 | 2.0 major 正是唯一允许切换窗口 |
| 保留 `ofsn_alloc` alias | 否 | 旧 consumer 可继续编译 | 形成永久第二入口和兼容负担 | 用户已明确禁止 alias/fallback |
| 在implementation中改回typed/双composite carrier | 否 | 可能优化部分wire性能 | 会让Schema/ABI/SDK/benchmark失去已审目标 | 本RFC只接受canonical JSON；新方案另立RFC |
| 公开算法专用Stream处理大输入 | 仅 RFC-0025 SHA-256 例外 | crypto-owned bytes context | 其他算法仍会重复接口与生命周期 | 保留 bytes one-shot；SHA256Context 仅按 Plan0005 实施 |
| 隐藏引入hash file权限/Provider | 否 | 表面上保持一个方法 | 违反P14，并产生未批准依赖边或跨unit handle | v2只接受bytes；file source另立RFC |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- public exposure、命名、SDK owner、bridge 与 symbol allowlist 由 DSL/IDL 单一链生成，消费者和审计者可从一个声明追溯全部目标。
- `Memory`/`Collections`/`Crypto` 等 God Surface 被值类型与职责清晰的 SDK owner 替代，不再以 module/unit 物理边界冒充开发者 API 边界。
- Native Runtime allocator 与 Portable Application API 分开，TS/JS 不再看到不应直接使用的低层内存入口。
- 既有 resource lifecycle 经过复用和通用化，避免重建第二并发框架，同时去除 module-name allowlist。
- 2.0.0 一次切换与负向 consumer 测试让版本、ABI、文档、package 和 import path 的声明上限清晰。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

| 风险编号 | 负面影响 |
|---|---|
| R1 | 所有 active consumer 都必须迁移名称、import、namespace 和 allocator；没有兼容窗口。 |
| R2 | exposure/public owner/capability 扩展会同时触及 DSL、Schema、Compiler、IR/IDL、Generator 和 baseline，集成面大。 |
| R3 | canonical JSON若缺少统一限制、codec与benchmark，可能出现性能、DoS或target spelling漂移。 |
| R4 | contract unit 与 SDK class 解耦后，若 metadata 不完整，Generator 可能重新退化为推断。 |
| R5 | `crypto` 按职责拆分可能产生跨 unit key/resource 需求，违反 multi-wasm 句柄隔离。 |
| R6 | allocator quartet 的 zero-size/realloc 细节若未冻结，会造成 C/C++/WASM 可观察差异或内存错误。 |
| R7 | 删除旧命令/表面时可能误删 RFC-0019 frozen 历史资产或既有 receipt。 |

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

| 风险 | 缓解措施 | 完成判定 |
|---|---|---|
| R1 | 先发布完整 migration guide/changelog/consumer fixtures，再在同一 cutover 删除旧面 | 旧 consumer 负例失败，新 C/C++/TS/JS consumer 全部通过 |
| R2 | 由唯一 Integrator 串行修改共享 Schema/registry/Generator 核心，模块 lane 只改各自契约/Core/测试 | 无第二 registry/lowerer，source-to-generated freshness 与 diff 通过 |
| R3 | 复用一套canonical codec模板/向量，冻结byte/depth/item/key/numeric规则并设置benchmark regression预算 | 所有target property/fuzz/negative/benchmark同源 |
| R4 | `attributes.exposure/publicOwner/publicSubject/publicVerb` 缺失、冲突或无法投影时 VerifyIRPass fail-fast | negative tests 覆盖缺失/重复/冲突/目录推断 |
| R5 | 在 crypto 拆 unit 前做 key/resource owner 图；跨 unit 只传 owned value，否则保持同 unit | 无跨 `.wasm` handle，真实多实例负例通过 |
| R6 | 在 active `SPEC-CAPI` 同步时冻结 checked conversion、overflow、failure preservation、NULL/zero semantics | Native/WASM allocation conformance、sanitizer、fuzz 通过 |
| R7 | cutover allowlist 区分 active source、generated/package 和 historical/frozen asset；删除集合先由 readback 验证 | diff 不删除历史 RFC/receipt/baseline/frozen source |

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### decisionPolicies [拟议决策规则]

- policy/accepted-before-implementation: RFC-0020 已 accepted，但 active Architecture/SPEC 尚待 Batch 0 统一 audit/proof 与受管同步前，任何 v2 implementation MUST blocked; bind=feature/rfc-approval,feature/ssot-synchronization,feature/v2-implementation
- policy/single-portable-contract: C/C++/TS/JS 可观察语义 MUST 由同一 DSL→IR→IDL→Generator→C ABI→Core 链产生，禁止手写语言实现或 façade; bind=feature/public-surface-spec,feature/exposure-metadata,feature/v2-implementation
- policy/exposure-dsl-owner: 每个 declaration MUST 在 DSL 恰有一个 exposure，public owner/subject/verb 与 resource capability MUST 机械进入 IR/IDL；registry MUST NOT 重复声明; bind=feature/public-surface-spec,feature/exposure-metadata
- policy/exposure-layer-separation: portable_api、native_runtime_abi、bridge、internal 的 binary/header/SDK/WASM/package export MUST 分别由 allowlist 验证，value_type MUST NOT 生成 service; bind=feature/exposure-metadata,feature/v2-acceptance
- policy/openfsn-public-naming: C++ MUST 使用`openfsn` namespace，TS/JS MUST使用ESM/package path，C MUST使用`ofsn_`加最短全局唯一subject+verb；公开动词MUST属于Spec0003版本化闭集; bind=feature/naming-projection,feature/v2-acceptance
- policy/canonical-context-single-symbol: permission 投影 MUST 服从 RFC-0028；每个函数仅公开同一 `cSymbol`，非空 `requires` 只增加固定位置的借用 auth，禁止 `_with_auth`、无 auth wrapper、alias、shim 或 fallback; bind=feature/exposure-metadata,feature/v2-implementation,feature/v2-acceptance
- policy/public-api-review-baseline: V1能力MUST先改造评审，C/C++/JavaScript/Java只作为合理并集参考；一次任务MUST优先正式simple façade，连续状态才MAY公开advanced resource且二者共用同一DSL/IDL/Core语义; bind=feature/public-surface-spec,feature/migration-matrix,feature/v2-implementation
- policy/logical-values-not-services: string/bytes/list/map/set MUST 是宿主 owned logical values，MUST NOT 建立 Memory/Collections service 或自制 OFString/OFList/OFMap/ThreadSafe 容器; bind=feature/logical-value-types,feature/breaking-cutover
- policy/composite-carrier-gate: 本RFC MUST只接受canonical UTF-8 JSON并同步SPEC/Plan/baseline，typed或双carrier需要新RFC; bind=feature/rfc-approval,feature/logical-value-types
- policy/bulk-input-task-gate: Hash MUST保持bytes-only one-shot及内部validation/dispatch helper；RFC-0025仅例外允许SHA256Context bytes resource，禁其他算法Stream/file Provider/跨模块resource及crypto直调filesystem C ABI; bind=feature/rfc-approval,feature/bulk-input-contract,feature/independent-module-plan

### runtimeAndCutoverPolicies [Runtime 与切换规则]

- policy/runtime-allocator-major-cutover: 2.0 MUST 使用 `ofsn_malloc/calloc/realloc/free` Native Runtime ABI 并删除 `ofsn_alloc`，不得保留 alias/fallback；checked conversion、calloc overflow、realloc failure preservation 和 free(NULL) MUST 验证; bind=feature/runtime-allocation-abi,feature/breaking-cutover,feature/v2-acceptance
- policy/resource-concurrency-single-framework: thread_safe resource MUST 复用 RFC-0015/Plan0029 唯一 envelope/lease/lifecycle，并由 DSL/IDL capability 驱动；MUST 删除模块名特判且禁止第二 allowlist/并发框架; bind=feature/resource-concurrency-generalization,feature/v2-acceptance
- policy/no-global-lock-or-locked-external-work: implementation MUST NOT 使用全局大锁或持锁执行 callback、I/O、跨模块调用，WASM capability 不足 MUST fail-closed; bind=feature/resource-concurrency-generalization,feature/v2-acceptance
- policy/unit-sdk-boundary-explicit: contract unit 按 resource/C ABI/WASM owner，SDK owner 按认知/职责；二者关系 MUST 由 DSL/IDL/Generator 明确，不得手写 façade 或目录推断; bind=feature/public-surface-spec,feature/naming-projection,feature/independent-module-plan
- policy/breaking-single-cutover: 新全链未 GREEN 前 MUST NOT 删除旧面；cutover 后 active 交付 MUST NOT 保留旧 symbol/import/command/特例或 v1/v2 并行真源; bind=feature/breaking-cutover,feature/v2-acceptance
- policy/frozen-and-history-retained: 历史证据MUST保留；按RFC-0029删除Java/PHP/Python，Node等OFSC gate归零后删除；frozen语言MUST NOT进入v2验收; bind=feature/breaking-cutover,feature/independent-module-plan
- policy/new-major-binding: implementation MUST 绑定 `2.0.0` 或维护者审核时指定的唯一新 major，MUST NOT 原地破坏 active v1 baseline; bind=feature/rfc-approval,feature/ssot-synchronization,feature/v2-acceptance

### sequencingPolicies [冻结、候选与实施顺序规则]

- policy/complete-matrix-before-dsl: 全部active declaration MUST先进入唯一v1→v2改造矩阵且无unmapped/ambiguous/manual，再一次冻结全部DSL；targetDecision只供迁移审查，Generator不得读取，freeze后语义必须由DSL/IR/IDL readback取代; bind=feature/migration-matrix,feature/v2-implementation
- policy/single-generation-candidate: C ABI与C++/TS/WASM MUST来自同一sourceDigestMap/idlDigestMap/aggregateSourceDigest/aggregateIdlDigest/generationRunId；先产生C header/glue/export再编译其上的SDK；DSL freeze后受保护输入变更使对应receipt及下游失效，MUST NOT按class/module/profile重复完整generate/build/test/matrix; bind=feature/migration-matrix,feature/v2-implementation,feature/v2-acceptance
- policy/ofstd-before-independent-core: 全部active DSL可在同一freeze中确定，但数据类型与OFSTD MUST先达到OFSTD_GREEN，之后才允许crypto/filesystem/logger Core实现; bind=feature/logical-value-types,feature/independent-module-plan,feature/v2-implementation
- policy/post-cutover-final-candidate: breaking删除及v2 baseline/manifest更新MUST先于唯一post-cutover clean candidate；执行/复用、fresh/当前绑定、失效新ID及旧证据禁改/禁拼均依Spec0002 evidenceReuse; bind=feature/breaking-cutover,feature/v2-acceptance
- policy/open-source-release-baseline: v2 release MUST 提供 SemVer/ABI、错误/所有权/安全/常量时间、portability/UB/exception/determinism、performance/sanitizer/fuzz/matrix/docs/reproducibility/SBOM/supply-chain/export/package/maintainability 真实证据; bind=feature/v2-acceptance,feature/independent-module-plan

## featureList [功能清单]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### decisionFeatures [治理交付条目]

- feature/rfc-approval: done: 维护者`OFSL-maintainer`已接受breaking决策、major `2.0.0`、canonical JSON、bytes-only Hash、公共API评审基线、版本化verb registry及permission/resource/deletion/logger边界; files=docs/rfc/RFC-0020-ofsl-v2-layered-public-surface-breaking-upgrade.md; tests=docs/rfc/RFC-0020-ofsl-v2-layered-public-surface-breaking-upgrade.md; type=doc
- feature/public-surface-spec: partial: Spec0001负责投影，Spec0003负责评审/标杆；机器readback未闭合；type=doc; files=docs/root/spec/0001-ofsl-v2-public-api-layering-and-projection.md,docs/root/spec/0003-ofsl-v2-cross-language-public-api-review-baseline.md; tests=docs/root/spec/0003-ofsl-v2-cross-language-public-api-review-baseline.md
- feature/migration-matrix: pending: 迁移 manifest 规格定义currentInventory/targetDecision/targetReadback三层和逐行readback，OFSTD与独立模块台账承载人工目标映射; type=doc; files=docs/root/spec/0002-ofsl-v2-migration-manifest-and-candidate-protocol.md,docs/ofstd/spec/0001-ofstd-v2-dsl-interface-migration-ledger.md,docs/_cross-module/plan/0003-independent-modules-v2-0-0-breaking-upgrade-plan.md; tests=docs/root/tasklist/0000-index-tasklist.md,docs/root/progress/0000-index-progress.md
- feature/ssot-synchronization: done: active Architecture/SPEC/META 已同步 v1/v2 版本边界、单一 metadata 真源、ABI/SDK/Runtime 与候选治理规则；27份受管文档 proof 刷新成功且统一 audit blocking=0; files=docs/architecture; tests=docs/architecture; type=doc
- feature/exposure-metadata: blocked: 在 v2 DSL/IR/IDL 建立唯一 exposure/public owner/subject/verb/resource capability并由Generator产生分层allowlist；v1 Schema保持只读兼容；type=code; files=ofsl/schema/ir.v2.schema.json,ofsl/schema/idl.v2.schema.json,scripts/compiler,scripts/generator; tests=tests/compiler,tests/generator,tests/executable-contracts
- feature/logical-value-types: blocked: 复用primitive owner，建立canonical JSON list/map/set宿主值投影并拒绝typed第二carrier；type=code; files=scripts/compiler/lib/type-registry.mjs,ofsl/schema,ofsl/dsl/modules/memory,ofsl/dsl/modules/collections; tests=tests/compiler,tests/ofstd,tests/generator
- feature/bulk-input-contract: blocked: bytes-only one-shot 保留；RFC-0025 SHA256Context 窄例外由 Plan0005 实施，完整验收未完成; files=docs/root/spec/0001-ofsl-v2-public-api-layering-and-projection.md,ofsl/dsl/modules/crypto,cpp/core/crypto; tests=tests/crypto,tests/runtime; type=code

### implementationFeatures [实施与验收条目]

- feature/runtime-allocation-abi: blocked: 以 allocator quartet 替换 `ofsn_alloc` 并保持 Native/WASM 同源实现；type=code; files=cpp/runtime/ofsn_alloc.h,cpp/runtime/ofsn_runtime.cpp,ofsl/dsl/modules/foundation/foundation.ofsl.ts,ofsl/schema/ir.v2.schema.json,ofsl/schema/idl.v2.schema.json; tests=tests/runtime,tests/ofstd,tests/release
- feature/resource-concurrency-generalization: blocked: 复用既有 envelope/lease/lifecycle，移除 module-name 特判并改为 DSL/IDL capability 单一门禁；type=code; files=scripts/compiler/lib/verify-ir.mjs,scripts/generator/lib/emit-context-thread-safety.mjs,scripts/generator/lib/emit-context-resource-lifecycle.mjs; tests=tests/compiler,tests/generator,tests/ofstd
- feature/naming-projection: blocked: 生成 `openfsn` C++、TS ESM 与全局唯一 C subject+verb，并负向拒绝旧命名；type=code; files=generator/templates,scripts/generator,ofsl/dsl/modules; tests=tests/generator,tests/sdk,tests/ofstd
- feature/independent-module-plan: pending: crypto/filesystem/logger 独立模块 Plan 已建立但受本 RFC 与 OFSTD 公共基础阻塞；type=doc; files=docs/_cross-module/plan/0003-independent-modules-v2-0-0-breaking-upgrade-plan.md; tests=docs/_cross-module/plan/0003-independent-modules-v2-0-0-breaking-upgrade-plan.md
- feature/breaking-cutover: blocked: 全链 GREEN 后删除 v1 active 旧面并保留历史；frozen 资产按 RFC-0029 分阶段删除；type=code; files=ofsl,cpp,generator,scripts,packages,dist; tests=tests/build,tests/sdk,tests/release
- feature/v2-implementation: blocked: 仅在RFC accepted、major/verb ledger闭合和active SSOT同步后按Plan0037→0036→0003→0038进入TDD；type=code; files=ofsl,scripts,generator,cpp,packages; tests=tests
- feature/v2-acceptance: pending: 尚未形成 2.0.0 ABI/IDL/WASM、consumer、quality、supply-chain 或 release 证据；type=test; files=tests,baseline,reports; tests=tests

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

### pendingAcceptance [待审记录]

- test/batch0-ssot-audit: pass: active SSOT 已同步；27/27受管文档proof刷新成功，`npm run audit`退出0且changed-set blocking=0；该证据不包含机器row/readback、源码、构建或技术GREEN; covers=policy/accepted-before-implementation,policy/single-generation-candidate; reviewed=OFSL-integrator; datetime=2026-08-23T22:41:22+08:00
- test/maintainer-decision: pass: `OFSL-maintainer` 已接受 major `2.0.0`、canonical JSON、bytes-only Hash 及专用 verb/subject-only/permission/resource/deletion/logger 边界；本记录仅证明治理决策接受，不证明代码、机器 row 或 readback; covers=policy/accepted-before-implementation,policy/composite-carrier-gate,policy/bulk-input-task-gate,policy/new-major-binding; reviewed=OFSL-maintainer; datetime=2026-08-23T22:12:25+08:00
- test/spec-and-plan-review: pass: 治理输入已接受，机器readback与技术门禁未闭合; covers=policy/single-portable-contract,policy/exposure-dsl-owner,policy/unit-sdk-boundary-explicit,policy/complete-matrix-before-dsl,policy/single-generation-candidate,policy/post-cutover-final-candidate; reviewed=OFSL-maintainer; datetime=2026-08-23T22:12:25+08:00
- test/v2-technical-acceptance: pending: 尚未执行 exposure、命名、值类型、allocator、resource、cutover 与开源 release 全链验收; covers=policy/exposure-layer-separation,policy/openfsn-public-naming,policy/logical-values-not-services,policy/runtime-allocator-major-cutover,policy/resource-concurrency-single-framework,policy/no-global-lock-or-locked-external-work,policy/breaking-single-cutover,policy/open-source-release-baseline; reviewed=pending; datetime=2026-08-23T12:05:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted；Batch 0 决策与 active SSOT 同步已通过文档治理验收，不等于源码实现、机器 readback、技术验收或 release。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

维护者2026-10-20正式签认G0/G1、I0/META§6.6，沿Decision0001；351项不重审。本次正式签认不替代metadata原90000ms门禁；B5最新技术结果以Plan0042/0045/0046 currentStatus为准。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

治理规格已接受；RFC-0028 取代 permission/`_with_auth` 行，RFC-0029 取代 frozen asset 永久保留与兼容入口规则；其余 v2 决策有效。治理同步不等于代码或 release 完成。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.10 | 2026-10-17 | I0证据复用合同；实施待门禁。
- 1.9 | 2026-09-29 | RFC-0029 部分取代 frozen asset 保留与兼容入口；Node 受 OFSC consumer gate 约束。
- 1.8 | 2026-09-28 | 记录 RFC-0028 partial supersession：permission 只保留同一 `cSymbol`，非空 `requires` 增加固定位置 auth；删除双符号与兼容 shim，不改变其余 accepted v2 决策。
- 1.7 | 2026-08-24 | 接受V1+四语言评审基线、六个Time verb、Time/Random标杆与simple/advanced模式；实现仍blocked。
- 1.6 | 2026-08-23 | active SSOT同步通过proof与统一audit；机器row/readback和实现仍未闭合。
- 1.5 | 2026-08-23 | `OFSL-maintainer` 接受 `2.0.0` 治理决策，固定专用 verb ledger、subject-only、permission/resource/deletion/logger 边界；仅激活治理输入，不声称实现或 readback。
