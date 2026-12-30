---
id: ofsl-ofsc-6-3-sync-provider-package-contract
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: superseded
module: _cross-module
version: "1.4"
datetime: "2026-09-27T03:51:00+08:00"
---

# title [OFSC 6.3 薄适配包与原交付链合同]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级计划 |
| `overview` | 包合同的目的、背景和边界 |
| `decision` | 包身份、运行职责与 manifest 决策 |
| `alternatives` | 交付方案比较 |
| `consequences` | 收益、风险与缓解 |
| `structuredRules` | 可判定规则 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSC 6.3 文件系统与 SHA-256 薄适配纠偏计划](../plan/0004-ofsc-6-3-sync-filesystem-sha256-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

定义 `@openfsn/ofsl-sync-provider` 作为 OFSC 6.3 的薄适配包，并规定它必须复用 OFSL 现有 ABI/Core、TypeScript 派生和 SDK build/pack/materialize/manifest@1 链。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Decision0001 v1.2 固定了 `2.1.0`、manifest@2、C ABI `1.1.0`、7 个 filesystem symbols 和 3 个 SHA operations。这些字段没有当前 producer/consumer 或 public ABI 的实现依据。live source 的真实边界是：OFSC registry 有 9 个 source identity；OFSL crypto 已有 one-shot SHA；filesystem fd 语义可先在 adapter 状态中表达；canonical consumer manifest 仍为 @1。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL provider/SDK/pack 维护者和 OFSC BindingRegistry/runtime 维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文只定义薄适配包的职责和交付约束。它不定义新 ABI、manifest major、Generator target、Node SDK target 或 release 版本；同步 Native loader seam 保持未决。RFC-0026 仍是生产 Provider、安全声明和 OFSC 6.3 GO 的必需门禁。用户确认前不得修改包源码。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

**决定：保留包名 `@openfsn/ofsl-sync-provider`，版本由现有 release tooling 注入；包只提供 9 identity 的薄适配，并通过现有 OFSL SDK 交付链生成和打包。**

### packageIdentity [包身份]

| 字段 | 合同 |
|---|---|
| `name` | `@openfsn/ofsl-sync-provider` |
| `version` | 等于受管候选 release version，不固定为 `2.1.0` |
| 源码 | `packages/ofsl-sync-provider/src/**`；adapter 逻辑从 active TypeScript 路径派生 |
| 产物 | A1 先证明现有 pack owner 的增量注册点，再由该 owner 组装 |

`exports`/物化路径从现有 registry/readback 取得并以 RED 固定；没有注册点则停止，禁止新建 pack、Node target 或预造 exact-set。

### loaderContract [loader seam]

`ts` backend 是 WASM，`node/native_napi` 为 frozen；当前无 active/default TS/JS→Native 同步入口。A1 先证明 runtime 可注入 `native-c-abi` provider；否则停止，禁止 frozen Node、FFI 或 sidecar。

### runtimeContract [运行职责]

| 适配面 | package 职责 |
|---|---|
| path/URI | 经核准 seam 转换受管 URI；每次 I/O 调 `_with_auth` 并传可信 context |
| fd/I/O | 保存 `{fd, mode, uri, ofslHandle, cursor, closed}`；readSync 整文件切片，writeSync 串行读改写 |
| hash | 保存 chunks/finalized；digest 调用一次 `ofsn_sha256` 并转小写 hex |
| errors/lifecycle | 确定性转换错误；close/digest/失败与 owner teardown 回收状态 |

### manifestContract [Manifest 合同]

1. canonical `ofsl-consumer-manifest@1` 只由现有 builder/pack 链生成；A1 须先证明 provider 注册点。
2. 9 identity 的 SSOT 保持在 OFSC `bindingRegistry6x.ts`；package 不发布第二份 bindings 清单。
3. OFSC 校验 canonical manifest 的真实 package/route/asset 字段，再路由到单一 adapter entry；其自定义 @1 parser 属跨仓待修项。
4. 最终打包字节的 digest、readback、tamper 和缺资产测试必须 fail-closed；不得新增同名异构 @1 或 manifest@2。

### operationMap [运行映射]

| identity 组 | OFSL 复用入口 | adapter 状态 |
|---|---|---|
| exists/readFile/writeFile | 对应 `_with_auth` 整路径入口 | URI、编码、错误转换 |
| open read/close | `ofsn_file_open_with_auth`、`ofsn_file_close_with_auth` | fd、handle、cursor、closed |
| open write/readSync/writeSync | 带 auth 的 open/整路径读写 | mode、position、buffer offset、fd 串行区 |
| createHash SHA-256 | `ofsn_sha256` | chunks、finalized、hex encoding |

该表只解释设计；实现测试从 OFSC exact-set 驱动，package 不保存可独立漂移的 identity 清单。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 薄适配包接入现有 manifest@1/pack 链 | 是 | 复用最多；改动和真源数量最少 | 需要修正 OFSC parser/runtime | 与现有 producer、ABI 和架构一致 |
| manifest@2 + C ABI 1.1.0 | 否 | 可容纳旧计划自定义字段 | 无现成 producer/consumer；扩大 schema 和 ABI | 为适配问题引入第二交付协议 |
| 包内手写 bindings/assets manifest | 否 | 初期实现快 | 与 registry、header、pack 产物漂移 | 形成第二机器真源 |
| 单独的 provider 编译器/生成器 | 否 | 可从新描述文件生成 glue | 复制现有 Compiler/Generator 职责 | 产生第二编译链 |
| 在 OFSC 内直接实现 I/O/hash | 否 | 不需要包 | 重复 OFSL 能力 | 破坏基础能力所有权 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- package 只承载兼容 glue，已有 Compiler/Generator/Core 保持稳定。
- package version、manifest、assets 和 digest 继续由现有 release tooling 管理。
- OFSC registry 与 OFSL manifest 各自只有一个明确职责，避免 identity/asset 混成第二真源。
- crypto 不再重复已完成的封装和验收工作。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- OFSC parser 必须迁移到 canonical manifest@1 的真实形状。
- active/default 同步 Native loader/injection seam 尚未选定。
- fd whole-file 适配有性能、内存和外部并发边界。
- 现有 pack 链是否已支持该 adapter package 需要在实现前用 focused RED 确认。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- 先写 canonical manifest 正例、同名异构反例、tamper、缺资产和无 fallback RED。
- A1 先核准现有 runtime loader/injection；不存在则停止，不启用 frozen Node/FFI/sidecar。
- 对 fd 状态补 cursor/position/EOF/create/truncate/局部覆盖/重复 close 测试；超出当前子集即停止并提 RFC。
- 包接入只允许增加现有 registry/composition 数据；若必须修改核心循环，先回到方案审查。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/package-name: package name 精确为 `@openfsn/ofsl-sync-provider`，版本由本次 release tooling 注入；bind=feature/provider-thin-adapter
- policy/adapter-only: package 只做参数、状态、编码、错误和生命周期转换；不得实现第二套 filesystem/crypto Core；bind=feature/provider-thin-adapter
- policy/no-new-generator-target: 不新增 Node Generator target 或 provider 专用 compiler/generator；JavaScript 从 active TypeScript 路径派生；bind=feature/single-delivery-chain
- policy/manifest-v1-only: 只接受 canonical `ofsl-consumer-manifest@1`；不得新增 @2 或同名异构 @1；bind=feature/single-delivery-chain
- policy/loader-seam-gate: active 同步 Native loader/injection 未证明前不得实现 provider；不得启用 frozen Node target、增加 FFI 或 sidecar；bind=feature/native-loader-seam,feature/provider-thin-adapter
- policy/pack-registration-gate: 现有唯一 pack/manifest owner 的 provider 增量注册点未证明前不得新建 pack 或 manifest builder；bind=feature/provider-pack-registration,feature/single-delivery-chain
- policy/auth-on-every-io: adapter 每次 filesystem I/O 必须调用带 `_with_auth` 的现有入口并传可信 context；bind=feature/provider-thin-adapter
- policy/no-binding-duplication: 9 identity SSOT 位于 OFSC registry；package/manifest 不复制机器 bindings 列表；bind=feature/ofsc-runtime-integration
- policy/existing-pack-owner: package、manifest、asset digest 和 tgz 必须由现有 build/pack/materialize owner 生成并 readback；bind=feature/single-delivery-chain
- policy/no-product-code-before-confirmation: 本决策保持 proposed，用户确认前不得创建 provider 源码或改 registry；bind=feature/corrected-plan
- policy/runtime-proof-required: 只有 OFSC `runtimeExecuted=true` 且 9 identity 实际运行，才能声称集成通过；bind=feature/ofsc-runtime-integration
- policy/rfc0026-go-gate: 生产 Provider、安全声明和 OFSC 6.3 GO 必须通过 RFC-0026；bind=feature/ofsc-runtime-integration

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

superseded；本决策中的 standalone 薄适配包与 adapter 状态机路线不再有效。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

仅保留失败方案的审计轨迹；跨仓消费合同转到 Decision0002。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

`@openfsn/ofsl-sync-provider` 不再作为语义所有者或必需聚合包；canonical OFSL 模块产物、最小 fd→opaque handle 映射和 loader fail-closed 边界由 Decision0002 规定。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 2026-09-27 1.4：standalone 薄适配包与 adapter 状态机路线 superseded；新入口为 Decision0002。
- 1.3 | 2026-09-26 | 提议改为薄适配包 + canonical manifest@1 + 原 build/pack/materialize 链；删除固定 2.1.0、manifest@2、C ABI 1.1.0、7 FS/3 SHA symbols 和第二机器清单。
- 1.2 | 2026-09-25 | 旧扩展合同；经 live source 复核后暂停作为开发依据，等待本修订确认。
