---
id: ofsl-network-v2-1-shared-contract-provider-plan
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: network
version: "1.4"
datetime: "2026-08-31T04:19:12+08:00"
---

# title [network V2.1 共享契约、Capability 与 Provider 基座方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

目标版本 `2.1.0`；本卡由主控独占公共 API 冻结、组合 registry、`network_capability` 与通用 Provider 基座，签发后六个 network 功能 Lane 才能并行开发。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 总控与架构来源 |
| `overview` | 目标、边界和交付物 |
| `scope` | 独占写集和禁止事项 |
| `publicApi` | 公共类型、verb、错误、权限和 Provider contract |
| `commandProfile` | 固定开发、测试、验收命令与回执 |
| `implementationPlan` | RED→GREEN→测试→验收→集成步骤 |
| `timeline` | 里程碑与 receipts |
| `risks` | 阻塞与缓解 |
| `featureList` | 功能清单 |
| `structuredRules` | 硬约束 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[network V2 并行交付总控方案](0001-network-provider-full-capability-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

先冻结整个 network 家族共同使用的自然 API 词汇、类型、错误、权限、Provider 选择和组合交付规则，把 profile/组合硬编码收敛到现有 registry，并真实交付唯一公共值 owner `network_capability`。此版本不实现 DNS/TCP/UDP/HTTP/WebSocket/server 业务 I/O。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前 `v2-public-surface.json` 缺少网络领域不可替代的 `resolve`、`connect`、`bind`、`listen`、`accept`；`modules.json` 已有通用 `sdkCompositions`，但 active profile 仍有脚本硬编码；仓库没有可复用的 network Provider 基座。直接启动六个功能 Lane 会导致 API 和 shared tooling 多真源。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

负责共享基础的主控、RFC 审查者、后续六个功能 Lane 的实现者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

**交付**：add-only verb RFC/registry、`network_capability` DSL/IDL/C ABI/Core/Native/WASM/active SDK 与公共值类型、统一 Provider SPI、现有 `modules.json` 的 family/composition/profile 元数据、generic build/pack/materialize 路由、28/28 API projection contract、真实 capability library/EXE、focused tests 和两份 Foundation receipts。

**不交付**：DNS/TCP/UDP/HTTP/WebSocket/server I/O、第三方协议库接入、公开 socket/listener resource、Gateway、三个扩展包、full CI 或 release candidate。核心包在本阶段只允许 capability leaf artifact，完整 `@openfsn/ofsl-network` 组合包由 DNS/TCP/UDP leaf 结束后主控聚合。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### exclusiveWriteSet [独占写集]

| 允许修改 | 用途 |
|---|---|
| `docs/network/plan/0002-network-v2-1-shared-contract-provider-plan.md` | 本版本计划和证据 |
| `docs/rfc/RFC-0021-network-v2-public-verbs.md`、`docs/network/spec/000{1,2}-*.md`、`ofsl/registry/v2-public-surface.json` | add-only 自然命名、字段级 API 与 Core/库/SDK/EXE companion SSOT |
| `ofsl/registry/modules.json`、`ofsl/schema/modules.v1.schema.json` | 组合、family、package、active profile 单一 SSOT |
| `scripts/generator/lib/sdk-composition.mjs`、`scripts/generator/load-sdk-targets.mjs`、`cmake/ofsl-module.cmake`、`scripts/native/build-module-native.mjs`、`scripts/sdk/{pack.mjs,materialize-delivery.mjs,build-consumer-manifest.mjs}`、`scripts/build/{build-active-profiles.mjs,build-all.mjs}`、`scripts/release/{module-profiles.mjs,build-manifest.mjs,release-gate.mjs}` 及 focused tests | 移除硬编码，通用生成每 unit library/SDK、组合 package/target 与 family candidate |
| `cpp/pal/network/**`、`packages/ofsl-runtime/src/network-provider*`、必要的 `packages/ofsl-runtime/src/index.{js,d.ts}` export | internal SPI，不实现具体协议 |
| `ofsl/dsl/modules/network_capability/**`、生成的 `cpp/c_api/ofsn_network_capability.h`、`cpp/core/network_capability/**`、`dist/{cpp,cpp_sdk,ts,wasm}/network_capability/**` | 公共值唯一 owner、真实 capability Core/库/SDK/WASM leaf |
| `tests/modules/network/{foundation.test.mjs,delivery-contract.test.mjs}`、`scripts/examples/network-v2/run-foundation-consumers.mjs`、`scripts/modules/network/**` | 固定 API/交付结构测试、内部 Provider probe 和 receipt collector |
| `examples/network-v2/packages/@openfsn/ofsl-network/capability/**` | tgz-only TS/WASM 与 source-free C++ capability EXE；不得伪装完整核心包 |
| `package.json` 中 companion spec 已列出的 network scripts、`reports/network/2.1.0/**`、本计划状态 | 单一根脚本 owner 和受管证据 |

### prohibitedWriteSet [禁止写集]

除 `network_capability` 外的 `ofsl/dsl/modules/network_*`、`cpp/core/network_*`、`cpp/c_api/ofsn_network_*.h`、手写 `packages/ofsl-network*/**`、DNS/TCP/UDP/HTTP/WebSocket/server/Gateway 实现、冻结 target、`reports/migrations/v2/**`、其他模块 Core、Junction/link 目标、版本候选 manifest。只允许使用 `temp/network-v2/foundation/**` 与 `build/network-v2/foundation/**`；不得写功能 Lane 临时/构建路径。

## publicApi [API 契约]

### verbDecision [新增 verb 决策]

| verb | 唯一适用语义 | 禁止代称 | RFC 状态 |
|---|---|---|---|
| `resolve` | 名称解析为地址集合 | 不用 `get` 掩盖 DNS 语义 | accepted |
| `connect` | 主动建立有状态连接 | 不用 `open` 同时表示文件和连接 | accepted |
| `bind` | 绑定本地 datagram endpoint | 不用 `set`/`open` 掩盖绑定 | accepted |
| `listen` | 创建并开始 listener | 不用 `start` 隐去 endpoint | accepted |
| `accept` | 从 listener 接受连接 | 不用 `read` 返回异类 resource | accepted |

RFC 必须说明五个 verb 是 add-only、自然、网络领域专用；若 owner 拒绝任一名字，先更新本卡及所有功能卡再开发，不得由实现者自行取别名。

### publicValueTypes [公共值类型]

字段级 SSOT 是 [`network V2 公共 API 与并行开发契约`](../spec/0001-network-v2-api-contract.md)；本表只保留 owner 和名称摘要，字段变更必须先改 companion spec 并重新审计：

| 类型 | 固定 owner/摘要 |
|---|---|
| `IPAddress` / `IPEndpoint` | `network_capability`；literal IP + port，hostname 只属于 DNS 输入 |
| `NetworkProviderMode` | `auto | native | browser | host_bridge | direct | webtransport_gateway | websocket_gateway` |
| `NetworkProviderIdentity` | `network_capability`；resolved mode/capabilities/limitations/transportSemantics |
| `NetworkOperationOptions` | `network_capability`；有界 timeout/provider；取消仅由本 unit resource 表达 |
| `NetworkErrorInfo` | `network_capability`；稳定 OFSL error + 脱敏 detail |
| `NetworkCapabilitySnapshot` | `network_capability`；已授权 operation/limitation |
| `NetworkBytes` | `network_capability`；仅顶层 raw bytes/TS `Uint8Array`，禁止 JSON/Base64 payload |
| `NetworkHeaders` | `network_capability`；有序、可重复且拒绝 CR/LF 的 header list |
| `NetworkMessage` | `network_capability`；text/binary tagged union |

这些公共值都由 `network_capability` unit 在本卡一次性生成；本阶段先作为 capability leaf 交付，后续由主控聚合到 `@openfsn/ofsl-network` 唯一导出。DNS/TCP/UDP/HTTP/WebSocket/server 只声明值依赖，不复制同名类型。完整默认值、验证、错误和 ABI 规则只能来自 companion spec。

### errorsPermissions [错误与权限]

| 类别 | 固定规则 |
|---|---|
| 参数/状态 | 复用 OFSL 现有稳定错误；不能为每个 Provider 发明私有公开错误 |
| unsupported | provider/platform 不支持时返回统一 unsupported，并在 capability snapshot 可观察 |
| timeout/cancel | 所有可能阻塞的操作必须有 timeout；取消只通过本 unit operation/resource 的显式 cancel，资源释放使用 destroy/RAII/dispose，不得用跨 unit token/id |
| DNS/TCP/UDP/HTTP/WebSocket/server | 每个 declaration 的完整 `attributes.requires` 以 companion spec `declarationTable` 为准，不允许只用粗粒度包权限替代 |
| Gateway | 独立鉴权、default-deny；不得把 SDK context 当成 Gateway 管理凭据 |

全局新增错误码若不可避免，须另走 RFC；本卡默认只做现有错误 registry 映射。

### internalProviderSPI [internal Provider SPI]

SPI 仅供 Runtime/PAL 和生成 SDK 内部使用，不进入公开 DSL owner：

| 接口 | 精确职责 |
|---|---|
| `NetworkProviderFactory.create(unit, context, decision)` | 返回该 unit 的 Provider；只消费已解析 decision |
| `NetworkUnitProvider.identity()` / `capabilities()` | 返回脱敏 provider identity 与已授权 capabilities/limitations |
| `NetworkUnitProvider.dispose()` | 幂等释放 unit 内部状态；不得释放其他 unit 的 handle |
| `NetworkProviderResolver.resolve(unit, platform, requested, authorization)` | 根据 companion spec `autoSelection` 解析并返回 attempts；失败 fail-fast |

Provider 实现接口按 unit 分派；禁止一个 public `NetworkRuntime` resource 或一个巨型 `INetworkProvider` 同时持有所有协议 handle。

`auto` 解析必须逐项实现 companion spec `autoSelection`：Native 只自动选 `native`；Standard Web HTTP/WebSocket 以 `browser` 开始，raw/server 以 `host_bridge` 开始；明确 mode 只尝试自身。WebSocket UDP fallback 的 identity 必须标记 `reliable_tunnel`。

### registryTarget [registry 精确目标]

1. 复用 `modules.json.sdkCompositions`，为四个 package 增加 `family`、`packageName`、`contractUnits`、`sdkTargets`、`matrix`。
2. 在同一 registry 增加唯一 `activeProfiles`（或经 SSOT 复核后的等价单字段），替换 `DEFAULT_ACTIVE_PROFILE_NAMES`；不得新增 `sdk-modules.json`。
3. 登记 network compositions 为 `staged` 且允许显式 `--profile` 构建，但不加入默认 `activeProfiles`；`0007` 不修改 registry，`NETWORK_FAMILY_GREEN` 后若要默认激活，必须由主控另开受管变更并重跑受影响门禁。
4. build/pack/materialize/release 迭代 registry，不增加 network-specific assembler 或 runner。
5. 在同一 schema/registry 冻结 `familyValueBindings`，逐 consumer unit 绑定 `logicalType`、`ownerUnit=network_capability`、非公开 `wireType` 与 `wireShapeDigest`；Generator 仅在 public SDK 层 import/转换核心公开类型，禁止 DSL import、共享 IDL、跨 unit C header/C ABI 调用和重复 public export。

### deliveryBoundary [共享卡的 API/Core/库/SDK/EXE 边界]

本卡必须先接受并冻结完整 companion SSOT：[`公共 API 契约`](../spec/0001-network-v2-api-contract.md)、[`交付契约`](../spec/0002-network-v2-library-sdk-executable-contract.md)、[`异步/生命周期/bytes 契约`](../spec/0003-network-v2-async-resource-byte-contract.md)、`0004`-`0007` 四份语言投影和 [`示例/向量契约`](../spec/0008-network-v2-example-test-vector-contract.md)。它还必须让 registry/generic tooling 能表示七个 contract unit 的 Core owner、C/C++ 共用 shared/static、Generator C++ façade及wrapper object同库、WASM、四个 public package、逐 unit example identity 及 receipt `units/examples` 字段。

`0002` 必须真实交付 `network_capability` contract unit：公开 façade `Network`、`NetworkCore`、C API、C/C++ 共用 `ofsl_network_capability[_static]`、Generator C++ façade、WASM、TS SDK leaf，以及 `ofsl_network_capability_example[.exe]`。out-of-line wrapper object 必须并入同一 unit library，公开产物名不得含 `_cpp_sdk`。`NetworkProviderResolver/Factory` 位于 Core 下方的 PAL/Runtime 基座，不得伪装成 `NetworkRuntime` public API 或第二套 Core；foundation runner 同时运行内部 resolver/factory probe、tgz-only TS/WASM capability case 与 source-free C++ EXE，且不得把 capability leaf 冒充完整核心包。

功能实现前必须 GREEN 的 negative 包括：缺任一 API rowId/Core owner/C ABI symbol family/target/example identity、缺 operation destroy、payload 进入 JSON、generated C++ wrapper object 未并入同一 unit library、出现公开 `_cpp_sdk_static`、缺失/重复/漂移的 `familyValueBindings`、DSL import、共享 IDL 或跨 unit C ABI、组合 target 重新编译源码、package 指向手写 `packages/ofsl-network*`、receipt 缺 projection digests/`units/examples`、示例 runner 可 pack/materialize/源码 fallback。

## commandProfile [固定开发、测试、验收命令与回执]
> 要求：本版本必须执行固定命令并按统一 schema 生成两份 receipt；命令缺失本身是 RED，不得换成口头检查。

| 阶段 | 固定命令/产物 | 通过标准 |
|---|---|---|
| focused RED/GREEN | `node --test tests/modules/network/foundation.test.mjs tests/modules/network/delivery-contract.test.mjs` | RFC/registry/Provider/capability/Core-owner/library/SDK/package/example/receipt negative 与正向向量全部 exit 0；API projection 28/28 |
| schema/generator | `npm run validate:schema`; `npm run check:compiler`; `npm run check:generator`; `npm run check:sdk-target-registry` | 每条命令独立记录 exit code 0 |
| tooling regression | `npm run ci:tooling` | 不引入 frozen target、第二 registry 或 network-specific runner |
| capability build | `npm run build:profiles -- --profile network --release-version 2.1.0` | 仅 staged Network foundation/capability leaf；C/C++共用库、WASM、TS、C++ façade artifact 同 `S0` |
| foundation/capability consumers | `node scripts/examples/network-v2/run-foundation-consumers.mjs -- --ci-json` | internal Provider/registry/collector probe + tgz-only TS/WASM capability case + `ofsl_network_capability_example[.exe]`；C++ implementation source hits=0 |
| acceptance | `reports/network/2.1.0/api-freeze-receipt.json`; `reports/network/2.1.0/foundation-receipt.json` | 符合 companion spec `network-receipt@1`，独立 readback SHA-256 |

两份 receipt 必须绑定同一 accepted `apiSpecDigest`、`deliverySpecDigest`、`projectionSpecDigests` 和 `foundationSourceHead=S0`。真实 gate 在 clean source commit `S0` 上运行，receipts/受管报告只归档到后续 clean commit `F0`；`F0` 上只运行只读 verifier，禁止重跑或重绑。若 Provider/capability 实现晚于 API 审核，`API_FREEZE_GREEN` 可先生成，但任何功能 Lane 必须等待两份 receipt 在同一 `F0` canonical readback。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### batchA [Batch A：决策与 RED]

- [x] 起草并接受五个 verb 的 add-only RFC；记录拒绝替代方案。
- [ ] 审核并接受 unit-local operation、destroy/RAII/dispose、raw bytes channel 和 generated C++ façade同库规则；若需要新增 Compiler/Generator 公共机制，先补 RFC/决策，禁止带着 TBD 开发。
- [ ] 写 public-surface、composition schema、active profile 和 Provider resolver 的失败测试。
- [ ] 写不允许 public `NetworkRuntime`、`NetworkDNS` 等前缀 façade、`*_cpp_sdk_static`、跨 unit resource、payload JSON/Base64 和第二 registry 的 negative fixture。

### batchB [Batch B：registry 与 generic tooling GREEN]

- [ ] 扩展现有 schema/registry，登记四个 staged compositions。
- [ ] 增加并闭合 `familyValueBindings` 与 `wireShapeDigest`，证明六个 consumer unit 可从同一 foundation HEAD 独立生成物理 ABI，同时只在 SDK 层依赖核心公开值类型。
- [ ] 删除 profile 名称硬编码，所有消费者从单一字段读取。
- [ ] 让 generic build/native/pack/materialize 路由识别任意 unit/composition，并冻结七个 unit `ofsl_<unit>`/`ofsl_<unit>_static`/WASM、Generator C++ SDK及wrapper object同库、四包、逐 unit example/receipt identity；本卡不生成 network 功能产物。
- [ ] 对 `spec/0001` 的全部 28 个 API row 建立 owner/subject/verb/C symbol/operation/lifecycle/TS/C++ declaration 投影快照；必须 28/28 对账，缺一保持 RED。

### batchC [Batch C：Capability 与 Provider 基座 GREEN]

- [ ] 落地 factory、resolver、identity、capability、dispose 的 internal SPI。
- [ ] 为 `auto/native/browser/gateway` 写确定性选择、unsupported、错误和脱敏测试。
- [ ] 证明 SPI 不持有跨 unit/WASM handle，不包含任何第三方协议实现。
- [ ] 以 TDD 完成 `network_capability` DSL→IR/IDL→C ABI/Core→C/C++共用库/Generator C++ façade/WASM/TS；只启用 `ts`、`cpp_sdk`，冻结 target 不进入默认 pipeline。
- [ ] 逐项运行 tgz-only TS/WASM capability case 与 source-free C++ `ofsl_network_capability_example[.exe] --ci-json`，证明真实库/EXE、provider identity、permission denied 与 idempotent TS dispose；C destroy 成功后 caller 只调用一次，C++ 由 RAII 唯一拥有。

### batchD [Batch D：测试、验收、集成]

- [ ] 运行 registry/schema/Generator/Runtime focused tests 和 `npm run ci:tooling`。
- [ ] 从受管入口运行 foundation/capability consumers，证明 resolver/factory、delivery contract、collector、真实 capability library/EXE 与 source-free 消费 fail-closed；不得把 capability leaf 标作完整 network 核心包。
- [ ] 独立审计 API 表、写集、第二真源、frozen target 和历史 candidate 保护。
- [ ] 形成 clean Foundation source commit `S0` 后一次性重跑 focused regression；receipt 中 `sourceHead=foundationSourceHead=S0`，只在后续 archive `F0` 写入 `API_FREEZE_GREEN` 与 `NETWORK_FOUNDATION_GREEN` 并运行只读 verifier。

只有 Batch D 全部通过，主控才可给 `0003`-`0006` 发并行启动授权。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 交付物 | 退出条件 |
|---|---|---|
| F0 RFC | accepted RFC + public-surface diff | 五个 verb 无未决命名 |
| F1 registry | schema/registry/generic tooling | focused GREEN，无第二 registry |
| F2 Capability + Provider SPI | 真实 capability unit/library/EXE 与 Runtime/PAL internal interfaces | 28/28 projection、lifecycle/selection/error、TS/WASM+C++ EXE GREEN |
| F3 acceptance | `S0` technical gates + `F0` archive/readback | `API_FREEZE_GREEN`、`NETWORK_FOUNDATION_GREEN` 可读回且无自引用 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解/暂停条件 |
|---|---|
| 新 verb 被认定不够通用 | RFC 审查时一次解决；拒绝后同步所有卡，暂停 production code |
| generic composition 改动影响既有 profile | 先锁定 OFSTD/crypto/filesystem/logger focused fixtures；任一回归立即停止 |
| Runtime/PAL 边界形成第二 Core | SPI 只分派/适配 I/O，算法和公开语义仍在 unit Core |
| 共享文件与其他对话冲突 | 本卡由主控独占；发现 dirty overlap 立即报告，不覆盖 |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/network-v2-verbs: partial: RFC-0021 已 accepted，五个自然网络 verb 待唯一 registry 与投影测试落地; type=doc; files=docs/rfc/RFC-0021-network-v2-public-verbs.md,ofsl/registry/v2-public-surface.json; tests=tests/modules/network/foundation.test.mjs
- feature/network-v2-compositions: pending: 复用 modules registry 提供通用组合、每unit库/SDK/EXE身份与 active profile SSOT; type=config; files=ofsl/registry/modules.json,ofsl/schema/modules.v1.schema.json,docs/network/spec/0002-network-v2-library-sdk-executable-contract.md; tests=tests/generator,tests/modules/network/delivery-contract.test.mjs
- feature/network-v2-provider-spi: pending: 建立不暴露第三方库和跨 unit handle 的内部 Provider 基座; type=code; files=cpp/pal/network,packages/ofsl-runtime/src/network-provider.js,packages/ofsl-runtime/src/network-provider.d.ts; tests=tests/modules/network/foundation.test.mjs
- feature/network-v2-capability: pending: 交付公共值唯一owner、真实C/C++库、TS/WASM、C++ façade与source-free capability EXE; type=code; files=ofsl/dsl/modules/network_capability,cpp/core/network_capability,examples/network-v2/packages/@openfsn/ofsl-network/capability; tests=tests/modules/network/foundation.test.mjs,scripts/examples/network-v2/run-foundation-consumers.mjs
- feature/network-v2-foundation-receipt: pending: 签发 API freeze 与 foundation receipts; type=doc; files=reports/network/2.1.0; tests=tests/modules/network/foundation.test.mjs,scripts/examples/network-v2/run-foundation-consumers.mjs

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/natural-verbs-rfc: 五个新 verb 必须 accepted 后才能进入 DSL/SDK; bind=feature/network-v2-verbs
- policy/single-modules-registry: composition/profile 只能扩展现有 modules registry，不得创建第二 SSOT; bind=feature/network-v2-compositions
- policy/provider-internal-only: Provider SPI 不得成为公开 DSL resource 或泄露第三方实现; bind=feature/network-v2-provider-spi
- policy/no-functional-io: 本卡除只读 capability/Provider identity 外不得实现 DNS/TCP/UDP/HTTP/WebSocket/server I/O 行为; bind=feature/network-v2-provider-spi,feature/network-v2-capability
- policy/foundation-receipt-gate: 后续功能卡必须 readback 两个 receipt 才能进入 production GREEN; bind=feature/network-v2-foundation-receipt
- policy/foundation-capability-real-leaf: 本卡必须真实交付`network_capability`的Network Core/C ABI/C/C++共用库/TS-WASM/C++ façade和source-free EXE，但不得发明NetworkRuntime或冒充完整核心包; bind=feature/network-v2-capability,feature/network-v2-provider-spi,feature/network-v2-compositions
- policy/foundation-api-projection-complete: Foundation contract gate必须对spec/0001全部28个API row完成28/28跨C symbol/C++/TS/operation/lifecycle投影对账; bind=feature/network-v2-compositions,feature/network-v2-capability
- policy/foundation-source-archive-topology: Foundation技术证据只绑定clean `S0`，receipts只在后续`F0`归档，`F0`禁止重跑或重绑且后续全链foundationSourceHead固定为`S0`; bind=feature/network-v2-foundation-receipt
- policy/delivery-contract-before-code: 七个unit的Core owner、统一C/C++ shared/static、Generator C++ façade、WASM、四包与逐unit EXE identity必须在功能production code前通过contract tests; bind=feature/network-v2-compositions,feature/network-v2-foundation-receipt
- policy/family-value-sdk-only: 共享逻辑类型依赖只能通过registry的familyValueBindings在SDK层投影，DSL/IDL/C ABI/Core不得跨unit import/include/call; bind=feature/network-v2-compositions,feature/network-v2-provider-spi

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/network-v2-1-rfc-approval: pass: OFSL-maintainer 已接受 RFC-0021，Foundation production 实施已解锁；本记录不证明 registry、Provider、库、SDK、EXE 或 receipt GREEN; covers=policy/natural-verbs-rfc; reviewed=OFSL-maintainer; datetime=2026-08-31T04:19:12+08:00
- test/network-v2-1-plan: pass: RFC-0021 accepted，Capability/Provider/28-row/S0-F0 companion SSOT与文档 proof 已完成，技术实现转入 RED/GREEN; covers=policy/natural-verbs-rfc,policy/single-modules-registry,policy/provider-internal-only,policy/no-functional-io,policy/foundation-receipt-gate,policy/foundation-capability-real-leaf,policy/foundation-api-projection-complete,policy/foundation-source-archive-topology,policy/delivery-contract-before-code,policy/family-value-sdk-only; reviewed=OFSL-integrator; datetime=2026-08-31T04:19:12+08:00
- test/network-v2-1-technical: pending: registry、Provider SPI、Capability、真实库/SDK/EXE 和 receipts 尚未实现; covers=policy/natural-verbs-rfc,policy/single-modules-registry,policy/provider-internal-only,policy/foundation-receipt-gate; reviewed=pending; datetime=2026-08-30T17:56:01+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

`implementation/foundation-red-green`。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

以 TDD 完成唯一 registry、28/28 投影、Capability、Provider SPI、真实库/SDK/EXE 与 Foundation receipts。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

RFC-0021 已 accepted；Foundation/API production 实施已解锁，当前从失败测试开始落地 registry、Capability、Provider、真实消费与 receipts。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.4 | 2026-08-31 | 记录 RFC-0021 accepted，解除 production 阻塞并进入 Foundation RED/GREEN；技术 GREEN 仍待真实实现与 receipts。
- 1.3 | 2026-08-31 | 将`network_capability`、真实库/TS-WASM/C++ EXE、28/28 API projection和`S0→F0`无自引用 receipts纳入Foundation，六个功能Lane继续等待两份readback。
- 1.2 | 2026-08-30 | 将完整 TS/C++/C ABI、unit-local operation、同名 headers、C/C++同库与 source-free EXE contract tests 固定为功能代码前置门禁。
- 1.1 | 2026-08-30 | 新增 Core/库/SDK/EXE delivery contract、generic target/package/example/receipt 门禁，并明确共享基础卡不得伪造 public module。
- 1.0 | 2026-08-30 | 建立 V2.1 共享 API/registry/Provider 基座独占方案，定义 API freeze 与后续并行启动闸门。
