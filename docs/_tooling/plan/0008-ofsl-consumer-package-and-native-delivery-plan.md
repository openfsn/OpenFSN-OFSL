---
id: ofsl-tooling-consumer-package-and-native-delivery-plan
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: _tooling
version: "1.16"
datetime: "2026-11-04T03:21:25+08:00"
---

# title [OFSL 宿主中立消费端工具包、版本化 SDK 与 Native 双轨独立交付实施方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本方案规定 OFSL 独立双轨标准库的 consumer manifest、版本化 SDK/Native/WASM 资产、通用 NPM 工具与独立消费验收；OFSC/OFSUI 专用业务和接入由下游负责。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `relatedPlans` | 相邻方案索引与分工 |
| `overview` | 目的、背景、读者与边界 |
| `scope` | 本方案覆盖与不覆盖的交付面 |
| `currentState` | 当前仓库已存在的可复用基础 |
| `architectureDirection` | OFSL 独立双轨产物与下游的单向消费关系 |
| `reusePackageModel` | 可复用源码与工具的 NPM 包化模型 |
| `packagePlan` | NPM 包、CLI 工具、Native 资产和 manifest 设计 |
| `implementationPlan` | 分阶段开发与验证步骤 |
| `timeline` | 里程碑 |
| `risks` | 风险与缓解 |
| `featureList` | 可追踪交付物 |
| `structuredRules` | 可检验规则 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |
## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](../../development/README.md)

## relatedPlans [相关方案]
> 要求：列出与本文相邻的执行方案，并说明本文与这些方案的分工。

| 方案 | 当前职责 |
|---|---|
| [Plan0042](0042-v2-public-naming-freeze-optimization-plan.md) / [Plan0045](0045-plan0042-batched-closure-goal-plan.md) | 产品目标、批次调度与正式验收 |
| [Plan0046](0046-openfsn-ecosystem-config-version-artifact-plan.md) | 唯一版本源、候选身份与版本产物隔离 |
| [Plan0048](0048-library-sdk-convenience-and-optional-service-development-plan.md) / [Plan0049](0049-runtime-authorization-system-development-plan.md) | 库/SDK易用性与通用Runtime、Provider、权限及平台安全合同 |
| 0006 / 0007 / 0012 | 保留原消费场景历史；OFSC/OFSUI专用适配由下游owner负责，不作为OFSL构建、打包或验收前置 |
## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

面向任意合规宿主交付可验证的OFSL标准库。consumer manifest由registry、真实包和资产派生，消费选择依据公开routes/assets，不写死OFSC/OFSUI偏好。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

2026-07原方案记录Node sidecar和OFSUI EXE场景。RFC-0029/Plan0041已退役Node等旧SDK target；现行active仅ts/cpp_sdk，C ABI/Native/WASM always-emit，JS由TS派生。旧Node、无版本dist/sdk及外部交付记录保留原结论与日期，仅作历史，不证明当前产物。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL生成、SDK/Native分发维护者与任意独立消费者；下游仅消费版本化正式包、公开manifest和资产，不依赖OFSL工作区源码。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

依赖方向仅OFSC → OFSL。OFSL不得要求OFSC checkout、源码、程序、配置或接受结果；本批不改下游专用适配。通用Runtime/Provider、identity/capability权限、逐操作授权、真实平台隔离、manifest、独立消费者、安全负例和required平台仍属OFSL，不降为optional。历史phase3–5、downstreamFeatures、外部专用policy仅追溯旧场景，不成为现行OFSL完成条件；历史acceptanceRecords原文不改。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 精确路径 | 本批目的 |
|---|---|
| `scripts/sdk/build-consumer-manifest.mjs` | 删除生成consumerHints及buildConsumerHints中的OFSC/OFSUI专用建议，保持真实routes/assets |
| `scripts/sdk/versioned-delivery.mjs` | 派生副本删除整个consumerHints及两条专用改写，保留通用迁移、source绑定与资产hash，旧输入原件不重写 |
| `packages/ofsl-consumer-kit/test/consumerKit.test.mjs` | 验证无专用提示的通用route，以及显式route/routes提示能力 |
| `tests/sdk/consumerManifestSelection.test.mjs`、`tests/sdk/consumerManifestLayout.test.mjs`、`tests/sdk/versionedDelivery.test.mjs`、`tests/sdk/materialize-delivery-scope.test.mjs` | 真实落盘路径、source、routes/assets和版本化派生负例 |
| `tests/build/check-ofsc-development-unblock.mjs` | 删除仅面向退役dist/node/crypto且无当前代码/CI调用者的检查；历史Plan0018记录保留 |

| `scripts/sdk/versioned-delivery-build.mjs` | 当前 development 到只写新 R 的 from-build 检查按原 package-plan 读取独立包版本、真实归档和依赖；不改变旧 2.0 FINAL 守卫 |
| `scripts/examples/run-source-free-ts-wasm-module.mjs`、`tests/ofstd/consumer/check-fresh-offline.mjs` | 新增 --source-root/只读边界仅适用于 tests/ofstd/consumer/check-fresh-offline.mjs；run-source-free-ts-wasm-module.mjs 保持原独立消费与显式历史版本语义，须独审，不得限为当前 Source。默认本仓根；Source 的 openfsn.package.json/包计划定 suite/组件版本，registry units 取包计划；expected 不取被测 manifest；相对 delivery/artifact roots 按 Source 解析。不执行 Source CMake/源码/Native facts，缺必要 Native facts 即失败关闭；历史检查用 Source 包计划；生产 build/generate/pack 限当前唯一版本；独立消费者无需安装/运行 OFSL 源码。 |
| `scripts/examples/network-v2/chat-asset-server.mjs`、`scripts/examples/network-v2/run-server-gateway-consumers.mjs` | 通用隔离消费例按包计划选择固定 tgz，保留 provenance、依赖和无链接约束 |
| `tests/sdk/versionedBuildDelivery.test.mjs`、`tests/examples/sourceFreeRunnerCommon.test.mjs`、`tests/examples/network-v2-consumer-contract.test.mjs`、`tests/ofstd/release/fresh-offline-consumers-integration.test.mjs` | 独立版本、错配/越界/依赖和显式版本语义的定向回归；精确实际修改以本批 diff 为准，不预称全部已改或已通过 |

本计划只控制上述 manifest、交付 reader 与直接消费者写集；版本配置归 Plan0046，不在此改源码 manifest、registry、Runtime/Provider 或冻结产物。support 源码 manifest 仍为 2.0.0，发行版本 override 取原配置，不能据此手动统一版本。新增直接影响路径须由主代理确认。`dist/releases/2.0.0`、`2.8.0`、`2.8.1`只读；新内容按 Plan0046 形成隔离身份。
## currentState [当前事实]
> 要求：用当前 checkout 的事实说明现状，避免空泛结论。

| 已核事实 | 当前含义 |
|---|---|
| manifest 首批源码 | 生成与版本化派生副本已移除整个 consumerHints；旧输入原件保留，真实 routes/packages/assets/nativeAssets/source 是交付事实，不另造中立提示 schema |
| consumer-kit | 通用 hint.route/routes API 保留；新测试检查显式 hint 与真实 route，旧专用偏好不再生成 |
| 退役 unblock 检查 | 旧 dist/node/crypto 检查无当前代码/CI 调用者，已在本批差异中删除；历史计划与验收不改 |
| 当前配置 | openfsn.package.json 的 suite=2.8.2；runtime/consumer-kit 发行 override=2.8.1，源码 manifest 仍 2.0.0；其他工具各自版本，不统一 bump |
| 独立版本 reader | versioned build delivery、source-free TS/WASM、OFSTD fresh/offline 与 network 示例已有本批差异；独立审查、正式命令绑定与验收尚未闭合 |
| 正式验收入口 | `ofsl.consumer-independence-focused`、`ofsl.independent-package-versions-focused`、`ofsl.network-consumer-package-identity-focused` 已登记于 `config/ofslAcceptanceCommands.cjs`，测试与scope按配置绑定；正式执行与结论见本Plan `acceptanceRecords`，普通log不能代替正式proof |
| 批准与历史 | G0/G1、I0/META §6.6 已签认，Decision0001 当前 366 行摘要有效；filesystem Plan0005 四 proof closeout 已完成，不重做旧八问题；这些均不代替当前独立交付验收 |
## architectureDirection [架构方向]
> 要求：说明各仓库和产物依赖方向。

```text
OFSL DSL → Compiler → IDL → Generator → 单一C++ Core
  → active TypeScript SDK + Runtime + WASM
  → active C++ SDK + C ABI + Native
  → 版本化包/manifest/routes/assets → 独立消费者
OFSC / OFSUI / 任意宿主 → 消费固定OFSL产物 → 下游专用适配及业务验收
```

OFSL生成和验收不得反向依赖下游checkout或业务接受。通用宿主Provider和安全能力仍由OFSL拥有，不能移交下游规避平台隔离。
## reusePackageModel [复用包模型]
> 要求：明确哪些 OFSL 源码与工具可以被消费方复用，以及必须如何包化。

| 层级 | 当前公开边界 |
|---|---|
| Runtime | `@openfsn/ofsl-runtime`公开exports，加载WASM并遵循通用权限/Provider合同 |
| SDK | Generator生成active ts/cpp_sdk；C ABI/Native/WASM为always-emit，JS从TS派生 |
| Consumer工具 | `@openfsn/ofsl-consumer-kit`公开manifest/route/asset verify/copy/CLI，不写业务编排 |
| 交付根 | 由唯一版本源与现有producer确定，consumer manifest记录相对真实资产、平台/架构/hash |

消费者不得复制核心实现、猜内部dist路径或引用sibling源码。Node宿主消费active TS/WASM；不得恢复Node N-API等retired target、alias或fallback。
## packagePlan [包与工具设计]
> 要求：说明要做成哪些 NPM 包或工具，以及 Native 资产如何交付。

### consumerKit [消费者工具包]

沿用`@openfsn/ofsl-consumer-kit`公开API/CLI，保持manifest加载、capability状态、route选择、asset校验和复制职责；内部scripts不是公共API。保留显式通用route/routes hints解析，本批仅停止生成未被该解析消费的专用偏好。包的发行身份由既有 package-plan 派生，runtime/consumer-kit 不要求与 suite 同版；归档名、依赖范围和安装后 package.json 必须核同一受验组合。

### manifest [消费清单]

consumer manifest由registry、package描述和SDK manifest派生。packages/routes/assets/source只记录实际物化内容与包身份，Native/WASM资产保持相对路径、平台/架构和sha256校验，不因路径字符串存在就宣称可运行。不得生成OFSC/OFSUI专用consumerHints；不新增替代schema、兼容层或第二路径表。OFSC专用artifact/fallback manifest属下游，不进入OFSL交付义务。

### nativeAssets [Native与WASM资产]

Native按实际宿主交付C ABI/C++ SDK及真实库；WASM按单元实例隔离，经active TS SDK/Runtime消费。两轨同一Core语义，缺资产、身份错配、路径越界或hash不符必须失败，不回退平台API、其他算法或mock。所有required平台及安全负例保留；版本化候选不得覆盖固定产物。
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### neutralManifest20261103 [宿主中立manifest首批]

- [ ] 按scope精确写集移除专用生成建议及派生改写；派生副本须丢弃旧输入的整个consumerHints，冻结源不重写。保留consumer-kit通用route/routes hints API，不改其源码。
- [ ] 将旧提示字符串断言迁至真实routes/assets、落盘consumer/native-assets与source绑定；保留hash、版本、路径逃逸、缺资产、失败关闭等有效断言。
- [ ] 移除退役Node unblock检查；其历史引用和结论保留。
- [ ] 运行`node --test --test-concurrency=1 packages/ofsl-consumer-kit/test/consumerKit.test.mjs tests/sdk/consumerManifestSelection.test.mjs tests/sdk/consumerManifestLayout.test.mjs tests/sdk/versionedDelivery.test.mjs tests/sdk/materialize-delivery-scope.test.mjs`，按直接影响完成 focused/tooling；源码、测试、配置、方案及环境定稿后集中完整 `npm run ci`，已有组合覆盖不重复运行。全 13 profile 构建已含 pack/materialize/readback 时不重做同链；局部通过不代替独立消费者、required 平台、安全或 release。
- [ ] 独立AI审计本批实际差异与有效安全断言；新候选身份由主代理确认，完成适用正式链后才签发相应范围结论。


### independentVersionReaders20261103 [独立版本 reader 与正式交付边界]

- [ ] 在既有 package-plan owner 上核 suite 与各包版本；归档、consumer manifest、依赖和安装后身份必须一致，拒错版、越界、workspace/link/file 泄漏及伪造归档。禁止要求 runtime/consumer-kit == suite。
- [ ] 对 scope 中 reader 实际差异完成独立审计及登记测试的定向验证；显式历史 releaseVersion 必须保持原支持范围或明确受管迁移，不能借当前包计划读取暗改该语义。正式验收命令已由原 owner 登记，须实际执行并形成适用proof；未执行不写 pass。
- [ ] 当前 `pack:sdk -- --from-build <dist/development/当前suite> --ci-execution <execution.json>` 只接受当前 development 布局和本次 full CI 完整执行、零 reuse；新 R=`dist/releases/2.8.2` 拒覆，旧 R 原字节不动。结果仅为 local-build-delivery，不是 2.0 FINAL/A-B 或全平台 release。
- [ ] 完整稳定冻结身份按 Plan0045 原 owner 链处理：正常提交形成 clean pre-S，`create-source-declaration` 按版本建 anchor 并提交，新 HEAD 才是 S；仅在 S 执行适用 formal gates、manifest/receipts，再经 `create-archive-receipt`、`check-final-release-binding` 和 strict readback 闭合 F。非 2.0 requiredArchivePaths、独立包组合和新 consumer 布局支持仍须真实验证，有具体缺口只修原 owner，不新增 runner、不放宽旧 2.0 guard。
- [ ] 同 Source/tree/commit 与 Native/WASM/SDK 原字节、外 receipt、独立 A/B root、fresh/offline 独立 Native C/C++ 与 Browser WASM/TS 消费者及篡改负例全部闭合；通用 Runtime/Provider 权限、真实强隔离、安全负例和全部 required 平台不降级。缺绑定或必需证据即停止稳定签发。

下列phase0–5为2026-07原始场景的历史实施记录。Node与OFSC/OFSUI专用义务已由现行scopeBoundary取代，不作为当前OFSL验收前置，原勾选仅表示当时结论。
### phase0 [方案与边界冻结]

- [x] 新增本文档，固定 OFSUI EXE、OFSC sidecar、OFSL SDK / Native 资产的分工。
- [x] 将 `0007-ofsc-consumer-support-plan.md` 的真实 SDK / loader 缺口指向本文。
- [ ] 在后续 OFSUI 执行合同中明确 Windows MVP 首选 `embedded-ts-runtime` 或 `native-action-stub`，不得继续只写规格。

### phase1 [consumer manifest 与工具包骨架]

- [x] 把 `scripts/sdk/**`、`examples/offline-smoke/**`、pack / export 公共逻辑抽到 `packages/ofsl-consumer-kit/src/**`。
- [x] 新增 `packages/ofsl-consumer-kit`，提供 API、CLI、README、package exports 和最小单元测试。
- [x] 新增 consumer manifest 生成脚本与最小 registry 输入；module / target / package / asset 必须从 registry、pack 描述和 `dist/sdk/manifest.json` 推导。
- [x] 将 consumer kit 加入根 `workspaces` 和 `scripts/sdk/sdk-packages.mjs` 打包描述，产出 NPM tarball。
- [x] CLI 支持 `ofsl-consumer inspect`、`ofsl-consumer verify-assets`、`ofsl-consumer route --host <profile>`、`ofsl-consumer copy-assets`。
- [x] 根 `scripts/sdk/**` 只作内部 wrapper；消费方文档只引用 NPM package、`bin` 和 manifest。

### phase2 [物化与打包链复用]

- [x] 扩展 `materialize-delivery.mjs`，在 `dist/sdk/consumer/` 写入 manifest、asset list、README、schema version 和 smoke 指南。
- [x] 扩展 `scripts/sdk/pack.mjs`，把 `@openfsn/ofsl-consumer-kit` 放入 `dist/_artifacts`。
- [x] 扩展 `scripts/sdk/export-offline-smoke.mjs`，导出 consumer kit tarball 与 manifest。
- [x] 保持 `sdk-packages.mjs` 为单一描述源，禁止消费方复制 OFSL 路径清单。
- [x] 新增 fresh install smoke：仅通过 tarball / manifest / `dist/sdk/consumer/**` 验证 consumer kit（含 `package-lock` 更新与离线安装）。

### phase3 [OFSC real adapter 接入]

- [x] 在 `OpenFSN-OFSC` 中使用 `@openfsn/ofsl-consumer-kit` 解析 manifest，并选择 `node` native route。
- [x] 将 `MockOfslAdapter` 替换为 real OFSL Node SDK adapter；若资产缺失，返回 `blocked` / `unavailable`，不得静默降级。
- [x] `npm run ci` 已证明 `crypto.sha256` 走真实 OFSL SDK；`capability.status` 不再为 `mock`。

### phase3b [storage / language / logger Node Native 交付闭合]

- [x] 从现有 registry / Generator 配置驱动三个模块的 Node addon / prebuild 生成、打包和 consumer manifest 资产登记；不得以 wrapper、占位入口或复制 crypto addon 冒充模块交付。
- [x] 对每个模块执行 clean build、动态 import、create / destroy、一个最小真实方法、tier-1 matrix、pack 与仓外 fresh install；每一步均验证模块自身 `.node`、入口和 sha256。
- [x] Node Native 路径缺少 addon、导出或方法时返回 `blocked` / `unavailable`；不得改走 WASM、平台 API、第三方库或 mock，Commons 也不得自行补实现。

### phase4 [OFSUI EXE MVP 接入]

- [ ] 在 `OpenFSN-OFSUI` 或 Windows host 示例中创建 EXE MVP 执行合同。
- [ ] EXE 必须能启动 OFSC sidecar，调用 `health.ping` 与 `crypto.sha256`，显示输入、摘要、能力状态和错误信息。
- [ ] 打包脚本必须复制 OFSL Native 资产、OFSC dist、manifest 与 OFSUI EXE，并校验 sha256。
- [ ] 验收必须包含 `.exe` 直接运行证据、截图或 geometry 报告；Node / Web smoke 只能作为支持证据。

### phase5 [外部消费与离线复现]

- [ ] 新增或扩展仓外 smoke 项目，证明只通过 NPM tarball / `dist/sdk` / manifest 即可消费 OFSL。
- [ ] 离线验收链必须覆盖：安装、资产校验、OFSC sidecar smoke、OFSUI EXE smoke。
- [ ] 验收报告区分 `local pass`、`consumer pass`、`EXE pass`、`release blocked`。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 当前交付物 | 完成条件 |
|---|---|---|
| 首批 | 中立manifest、路径派生与旧检查退役 | 精确focused、适用工程门禁及独立审计 |
| 独立消费 | 新身份版本化SDK/Native/WASM及公开manifest | pack/materialize/readback、无sibling源码的独立消费者 |
| 稳定验收 | OFSL自身required平台与安全矩阵 | 原合同的真实平台、安全、候选及release证据；OFSC接入不作为前置 |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| 依赖下游源码或业务接受 | OFSL 构建/验收失去独立性 | 仅下游单向消费公开包与 manifest；不要求 OFSC checkout/source/program/config/acceptance |
| 版本被统一或 reader 误读当前版本 | support 与 suite 错配，历史显式版本语义改变 | 按原 package-plan/独立包身份核归档、依赖和安装 readback，实际差异独审 |
| manifest 路径与真实资产脱节 | 离线消费失败或资产被替换 | 实际 routes/assets/source、相对路径、平台/架构、sha256 与集合读回闭合 |
| local-build-delivery 被当成稳定冻结 | 缺 Source/tree/commit、A/B 或外 receipt 绑定 | 按 Plan0045 原来源/归档/final-binding 链核验，缺字段停止签发 |
| 下游前置移除时连带删安全门禁 | 权限或平台隔离失真 | 通用 Runtime/Provider、逐操作授权、真实隔离及全部 required 平台保留 |
| Node 历史条款被误恢复 | 退役 target/alias/fallback 回流 | phase0–5、旧记录仅历史；现行 active ts/cpp_sdk 与 always-emit 合同不变 |
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/ofsl-consumer-delivery-plan: done: 历史记录：锁定消费包交付边界和禁止项; type=doc; files=docs/_tooling/plan/0008-ofsl-consumer-package-and-native-delivery-plan.md; tests=docs/_tooling/plan/0008-ofsl-consumer-package-and-native-delivery-plan.md
- feature/ofsl-consumer-kit-package: partial: 既有通用manifest/route/asset工具与CLI保留；本批真实公开路由需重新验证，不以旧目录done冒领; type=code; files=packages/ofsl-consumer-kit/src/index.js,packages/ofsl-consumer-kit/src/cli.js; tests=packages/ofsl-consumer-kit/test/consumerKit.test.mjs,tests/sdk/consumerManifestSelection.test.mjs,tests/sdk/consumerManifestLayout.test.mjs,tests/sdk/versionedDelivery.test.mjs,tests/sdk/materialize-delivery-scope.test.mjs
- feature/ofsl-reusable-tooling-extraction: partial: 通用工具仍由consumer-kit唯一owner实现；本批无新增实现，通用hint与路由回归待验; type=code; files=packages/ofsl-consumer-kit/src/index.js; tests=packages/ofsl-consumer-kit/test/consumerKit.test.mjs
- feature/ofsl-consumer-manifest: partial: registry派生manifest及真实资产登记保留，本批生成与派生交付不再输出consumerHints，当前证明待完成; type=code; files=scripts/sdk/build-consumer-manifest.mjs; tests=tests/sdk/consumerManifestSelection.test.mjs,tests/sdk/consumerManifestLayout.test.mjs,tests/sdk/materialize-delivery-scope.test.mjs; owner=ofsl-sdk-delivery
- feature/ofsl-sdk-pack-integration: partial: 沿现有pack/materialize/versioned入口提供独立交付；本批源/副本身份与hash回归待验; type=code; files=scripts/sdk/sdk-packages.mjs,scripts/sdk/materialize-delivery.mjs,scripts/sdk/versioned-delivery.mjs,scripts/sdk/versioned-delivery-build.mjs,scripts/lib/ofsl-npm-dependency-identity.mjs,config/ofslAcceptanceCommands.cjs; tests=tests/sdk/materialize-delivery-scope.test.mjs,tests/sdk/versionedDelivery.test.mjs,tests/sdk/versionedBuildDelivery.test.mjs; owner=ofsl-sdk-delivery
- feature/ofsl-sdk-linux-c-assets: partial: 历史 Linux native 资产证据保留；当前版本跨平台 Native 资产与独立 C/C++ 消费验证待闭合; type=code; files=scripts/sdk/materialize-delivery.mjs; tests=tests/build/check-sdk-linux-native-delivery-rules.mjs; owner=ofsl-sdk-delivery

### downstreamFeatures [下游交付项]

- feature/ofsc-real-node-adapter: partial: 历史Node或下游专用场景追溯，原结论与范围见acceptanceRecords；不作为当前OFSL完成前置，不解除通用独立消费者验收; type=doc; files=docs/_tooling/plan/0008-ofsl-consumer-package-and-native-delivery-plan.md; tests=docs/_tooling/plan/0008-ofsl-consumer-package-and-native-delivery-plan.md
- feature/ofsui-windows-exe-mvp: partial: 历史Node或下游专用场景追溯，原结论与范围见acceptanceRecords；不作为当前OFSL完成前置，不解除通用独立消费者验收; type=doc; files=docs/_tooling/plan/0008-ofsl-consumer-package-and-native-delivery-plan.md; tests=docs/_tooling/plan/0008-ofsl-consumer-package-and-native-delivery-plan.md
- feature/offline-consumer-exe-smoke: partial: 保留当前通用独立消费者职责；按包计划区分suite与包版本，历史EXE场景不作前置，显式历史版本语义与正式验收待闭；对应正式focused命令已登记，执行及正式proof待完成; type=code; files=scripts/examples/run-source-free-ts-wasm-module.mjs,tests/ofstd/consumer/check-fresh-offline.mjs,scripts/examples/network-v2/chat-asset-server.mjs,scripts/examples/network-v2/run-server-gateway-consumers.mjs,scripts/examples/network-v2/run-consumers.mjs,scripts/lib/ofsl-npm-dependency-identity.mjs,config/ofslAcceptanceCommands.cjs; tests=tests/examples/sourceFreeRunnerCommon.test.mjs,tests/examples/network-v2-consumer-contract.test.mjs,tests/ofstd/release/fresh-offline-consumers-integration.test.mjs,tests/examples/sourceFreeLayout.test.mjs,tests/examples/idSnowflakeV2ConsumerContract.test.mjs,tests/examples/sourceFreeTsWasmBrowser.test.mjs; owner=ofsl-sdk-delivery
- feature/node-native-three-module-assets: partial: 历史Node或下游专用场景追溯，原结论与范围见acceptanceRecords；不作为当前OFSL完成前置，不解除通用独立消费者验收; type=doc; files=docs/_tooling/plan/0008-ofsl-consumer-package-and-native-delivery-plan.md; tests=docs/_tooling/plan/0008-ofsl-consumer-package-and-native-delivery-plan.md

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/ofsui-exe-required: 历史OFSUI场景须真实EXE；不作当前OFSL前置; bind=feature/ofsui-windows-exe-mvp,feature/offline-consumer-exe-smoke
- policy/ofsl-no-ui-or-control: 只做标准库、SDK和工具，不做下游业务; bind=feature/ofsl-consumer-kit-package,feature/ofsl-consumer-manifest
- policy/reuse-through-npm-only: 消费者只用公开包/manifest/固定版本资产，禁sibling源码; bind=feature/ofsl-consumer-kit-package,feature/ofsl-reusable-tooling-extraction,feature/ofsc-real-node-adapter,feature/ofsui-windows-exe-mvp
- policy/scripts-are-internal-wrappers: 内部scripts不作公共API; bind=feature/ofsl-reusable-tooling-extraction,feature/ofsl-sdk-pack-integration
- policy/manifest-not-dist-guess: 从公开manifest选择真实资产，不猜dist路径; bind=feature/ofsl-consumer-manifest,feature/ofsc-real-node-adapter,feature/ofsui-windows-exe-mvp
- policy/native-route-no-wasm-fallback: 历史Node不恢复；当前双轨缺能力失败关闭，不回退平台API/其他算法/mock; bind=feature/ofsl-consumer-kit-package,feature/ofsc-real-node-adapter,feature/node-native-three-module-assets
- policy/enabled-node-target-must-ship: 仅追溯历史Node addon/prebuild，不恢复旧target; bind=feature/node-native-three-module-assets
- policy/consumer-manifest-generated: manifest由registry/pack/SDK派生，不承载下游业务或fallback权限; bind=feature/ofsl-consumer-manifest,feature/ofsl-sdk-pack-integration
- policy/package-descriptor-single-source: 版本/依赖取原package-plan，归档和安装readback核同组合; bind=feature/ofsl-sdk-pack-integration
- policy/capability-status-visible: 消费状态如实区分real/mock/blocked/not-required; bind=feature/ofsl-consumer-manifest,feature/ofsc-real-node-adapter,feature/ofsui-windows-exe-mvp
- policy/native-assets-hash-checked: 复制前核真实native/wasm资产sha256; bind=feature/ofsl-consumer-manifest,feature/offline-consumer-exe-smoke,feature/ofsl-sdk-linux-c-assets
- policy/host-neutral-delivery: 生成/派生不输出consumerHints；通用hint.route/routes保留，不要求OFSC源码/程序/配置/接受; bind=feature/ofsl-consumer-manifest
- policy/independent-required-gates: active ts/cpp_sdk及always-emit不变；权限/强隔离/安全/required平台与独立双轨消费者必验；local不代稳定绑定; bind=feature/offline-consumer-exe-smoke
## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### closeout-batch-072923bb05d9d07d [本批验收记录]

- test/closeout-072923bb05d9d07d: pass: verified AcceptanceProofV1; receiptId=sha256:072923bb05d9d07d3d956beecc973101e761fb510c67723ea739d66090bec253; receiptRef=.openfsn/aiaudit/TrustLoop/AcceptanceCloseoutReceipts/072923bb05d9d07d3d956beecc973101e761fb510c67723ea739d66090bec253.json; proofHash=sha256:76707d8b5e3460f73db737a6bce267ee1e004623cb3a834081f61ef890521adb; proofRef=.openfsn/aiaudit/TrustLoop/AcceptanceProofs/76707d8b5e3460f73db737a6bce267ee1e004623cb3a834081f61ef890521adb.json; commandId=ofsl.network-consumer-package-identity-focused; commandSpecHash=sha256:ec401a61b15ac282def216e92c346796b9fe3b5f690445d866a2bb9753f58142; scope=changed-set; covers=policy/ofsui-exe-required,policy/ofsl-no-ui-or-control; reviewed=proof-verifier; datetime=2026-11-15T04:04:03.666Z
- test/closeout-857cebd764fa9d70: pass: verified AcceptanceProofV1; receiptId=sha256:857cebd764fa9d7003c242c0e714cc1f1b0bc104eee98db8e3d6cfa332f4b9cf; receiptRef=.openfsn/aiaudit/TrustLoop/AcceptanceCloseoutReceipts/857cebd764fa9d7003c242c0e714cc1f1b0bc104eee98db8e3d6cfa332f4b9cf.json; proofHash=sha256:f1244002cebaa69f69ed57c78e553727417a27ef473fc2b6dc03cc29e73586a4; proofRef=.openfsn/aiaudit/TrustLoop/AcceptanceProofs/f1244002cebaa69f69ed57c78e553727417a27ef473fc2b6dc03cc29e73586a4.json; commandId=ofsl.independent-package-versions-focused; commandSpecHash=sha256:58d5b497d3b9b23ab440099d94fa5dc6800f7e54648695673caea846754daba7; scope=changed-set; tests=tests/sdk/versionedBuildDelivery.test.mjs,tests/examples/sourceFreeRunnerCommon.test.mjs,tests/ofstd/release/fresh-offline-consumers-integration.test.mjs,tests/examples/sourceFreeLayout.test.mjs,tests/examples/idSnowflakeV2ConsumerContract.test.mjs,tests/examples/sourceFreeTsWasmBrowser.test.mjs; covers=policy/ofsui-exe-required,policy/ofsl-no-ui-or-control; reviewed=proof-verifier; datetime=2026-11-15T04:03:40.509Z

### closeout-batch-5c2a0c3dd00502f6 [本批验收记录]

- test/closeout-5c2a0c3dd00502f6: pass: verified AcceptanceProofV1; receiptId=sha256:5c2a0c3dd00502f61790adccb832013c1b13d6f65a4b93f4edc55ccab6293683; receiptRef=.openfsn/aiaudit/TrustLoop/AcceptanceCloseoutReceipts/5c2a0c3dd00502f61790adccb832013c1b13d6f65a4b93f4edc55ccab6293683.json; proofHash=sha256:0716db73d0102ed5df04f09074b8f7e404a0045066006820dfe3ec1b39bb750e; proofRef=.openfsn/aiaudit/TrustLoop/AcceptanceProofs/0716db73d0102ed5df04f09074b8f7e404a0045066006820dfe3ec1b39bb750e.json; commandId=ofsl.consumer-independence-focused; commandSpecHash=sha256:2d8bf22b26cd0b16116db7d46b845e09e8109f7ba41bda00e42e2aabf639d468; scope=changed-set; tests=packages/ofsl-consumer-kit/test/consumerKit.test.mjs,tests/sdk/consumerManifestSelection.test.mjs,tests/sdk/consumerManifestLayout.test.mjs,tests/sdk/versionedDelivery.test.mjs,tests/sdk/materialize-delivery-scope.test.mjs; covers=policy/ofsui-exe-required,policy/ofsl-no-ui-or-control; reviewed=proof-verifier; datetime=2026-11-15T04:01:47.157Z

### closeout-batch-3a9659b73524dfbf [本批验收记录]

验收恢复来源： lossRecoveryOp=docop_5bbc3d1ba2d75002429c6fd68c9165a4f30c82896d9f0f9f9819b5e63b48875f

### closeout-batch-e50e66eea80028d7 [本批验收记录]


### currentRecords [当前记录]

- test/linux-c-sdk-materialize-smoke: pass: WSL/CMake 已生成 `build/native/crypto/libofsl_crypto.so`、`libofsl_crypto_static.a` 和 `ofsl_crypto_demo`；`node tests/build/check-sdk-linux-native-delivery-rules.mjs`、`node scripts/sdk/materialize-delivery.mjs --skip-build` 与 `LD_LIBRARY_PATH=dist/sdk/cpp/bin/linux-x64 dist/sdk/cpp/bin/linux-x64/ofsl_crypto_demo --ci` 均 exit 0，consumer native-assets 已登记 Linux `.so/.a`; covers=policy/manifest-not-dist-guess,policy/native-assets-hash-checked,policy/package-descriptor-single-source; reviewed=Codex-main; datetime=2026-07-25T00:00:00+08:00
- test/manifest-boundary-audit-correction: pass: 已完成三类 manifest 所有权、0012 跨仓 SSOT 与 OFSC plan 0003 路由的文档审计修正；未运行或宣称新增实现测试通过; covers=policy/consumer-manifest-generated,policy/ofsl-no-ui-or-control; reviewed=Codex; datetime=2026-07-18T15:48:09+08:00
- test/full-pack-repro-acceptance: pass: `npm run ci` 通过 21/21 stages，`npm run pack:sdk` 完整生成 `dist/_artifacts` 与 Win/Linux Node prebuild tgz，`npm run materialize:sdk` 默认路径通过，`node scripts/sdk/repro-offline-smoke.mjs --skip-build` 导出 `<smoke-root>`，外部 `npm install --offline ...` 与 `npm run acceptance` 通过; covers=policy/package-descriptor-single-source,policy/native-assets-hash-checked,policy/native-route-no-wasm-fallback; reviewed=Codex; datetime=2026-07-18T11:10:19+08:00
- test/node-native-three-module-assets: pass: `npm run build:node:all`、`npm run test:node-native-delivery`、`npm run test:matrix -- storage|language|logger`、`node scripts/sdk/materialize-delivery.mjs --skip-build`、直接 `npm pack`、`node tests/build/check-independent-install.mjs --version 0.1.0` 与 `npm run export:smoke:copy` 通过；Node 路径使用模块自身 `.node` prebuild，不回退 WASM; covers=policy/native-route-no-wasm-fallback,policy/enabled-node-target-must-ship,policy/native-assets-hash-checked; reviewed=Codex; datetime=2026-07-18T04:50:59+08:00

### priorRecords [既有记录]

- test/ofsl-consumer-kit-commit-gate: pass: `npm run test:consumer-kit` 与 `npm run audit` 通过，consumer kit / manifest 功能提交具备方案共改证据; covers=policy/scripts-are-internal-wrappers,policy/manifest-not-dist-guess,policy/consumer-manifest-generated; reviewed=Codex; datetime=2026-06-30T23:48:39+08:00
- test/ofsc-real-node-route-smoke: pass: `health.ping` 与 `crypto.sha256` 为 `real`; covers=policy/native-route-no-wasm-fallback; reviewed=Codex; datetime=2026-06-30T18:30:00+08:00
- test/ofsui-exe-mvp: blocked: 无可启动 OFSUI `.exe` + sidecar 证据; covers=policy/ofsui-exe-required; reviewed=Codex; datetime=2026-06-30T18:20:00+08:00
- test/offline-consumer-smoke-export: pass: 离线导出与 install 验收通过; covers=policy/manifest-not-dist-guess,policy/native-assets-hash-checked,policy/native-route-no-wasm-fallback,policy/reuse-through-npm-only; reviewed=Codex; datetime=2026-06-30T17:40:00+08:00
- test/ofsl-consumer-manifest-delivery: pass: manifest 与 asset 清单落地 `dist/sdk/consumer`; verify-assets 通过; covers=policy/manifest-not-dist-guess,policy/package-descriptor-single-source; reviewed=Codex; datetime=2026-06-30T17:35:00+08:00
- test/ofsl-consumer-kit-implementation: pass: `npm run test:consumer-kit` 通过; covers=policy/manifest-not-dist-guess; reviewed=Codex; datetime=2026-06-30T17:30:00+08:00
- test/ofsl-consumer-plan-live-audit: pass: 交付链路本地核验通过; covers=policy/reuse-through-npm-only; reviewed=Codex; datetime=2026-06-30T15:50:29+08:00
- test/ofsl-reusable-npm-package-plan-audit: pass: 复用接口收敛到 NPM 包 / CLI / manifest; covers=policy/reuse-through-npm-only; reviewed=Codex; datetime=2026-06-30T15:41:08+08:00
- test/ofsl-consumer-delivery-plan-doc: pass: 交付分工固定在本文档; covers=policy/ofsl-no-ui-or-control; reviewed=Codex; datetime=2026-06-30T00:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

closeout

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前命令的可信验收证据已验证并完成收口。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

AcceptanceProofV1 已逐项通过 freshness 校验；commandIds=ofsl.consumer-independence-focused,ofsl.independent-package-versions-focused,ofsl.network-consumer-package-identity-focused。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.16 | 2026-11-04 | Source按包计划校验。
- 1.15 | 2026-11-03 | 改为 OFSL 独立双轨交付；登记 manifest、独立版本 reader 与正式绑定边界，保留历史验收及 required 平台、安全门禁。
- 1.14 | 2026-07-25 | 补齐 Linux x64 C/C++ SDK native 资产物化说明和本地 smoke 证据，保持 OFSC 通过 `dist/sdk` / consumer manifest 单向消费。
- 1.13 | 2026-07-18 | 审计修正：分离三类 manifest，路由 OFSC plan 0003，对齐 consumer manifest done 状态和可执行 feature 映射，并清除过期状态。
- 1.12 | 2026-07-18 | 增加 0012 OFSC 业务 TypeScript 原生编译相关方案路由。
- 1.11 | 2026-07-18 | 登记 `ci`、`pack:sdk`、默认 `materialize:sdk`、离线导出、fresh-install 与外部 consumer acceptance 全部通过，移除本机 full rebuild 超时边界。
- 1.10 | 2026-07-18 | 登记本轮 `build:node:all` full rebuild 超时边界，并保留已生成资产、delivery smoke 与 fresh-install 的本地证据。
- 1.9 | 2026-07-18 | 登记 storage / language / logger Node Native 本地交付链通过，并记录默认 full pack/repro 的本机超时边界。
- 1.8 | 2026-07-18 | 为三模块 Node Native 资产闭合补实施步骤、NPM 包交付状态和完整 fail-closed 验收链。
- 1.7 | 2026-07-17 | 登记 storage / language / logger 已启用 Node target 但缺 addon / prebuild 的 live 阻塞，强化 Native route 对 WASM、平台 API、第三方库和 mock 的 no-fallback 约束。
- 1.6 | 2026-06-30 | 追加 consumer kit 功能提交门禁记录：`npm run test:consumer-kit` 与 `npm run audit` 通过，并随功能提交满足方案文档共改规则。
- 1.5 | 2026-06-30 | 压缩 0008 文档超长槽位文本，修正 feature/acceptance 长度问题；补齐消费测试文件命名与 README front matter 约束的对应变更说明；并将 phase3 与 feature/ofsc-real-node-adapter 同步为 real adapter 已对齐。
- 1.4 | 2026-06-30 | 完成跨仓命令核验：`OpenFSN-OFSC` `npm run ci` 与 `npm run smoke` 通过并确认 `crypto.sha256` 为 `real`；`OpenFSN-OFSUI` 仓内仍未发现可直接执行 `.exe` 运行证据，`feature/ofsui-windows-exe-mvp` 仍 blocked。
- 1.3 | 2026-06-30 | 完成 `@openfsn/ofsl-consumer-kit`、consumer manifest 生成、pack/materialize/export 联动，并补充外部离线验收（`verify-assets`/`route`/`npm run acceptance`）。
- 1.2 | 2026-06-30 | 本轮 live checkout 审计修正：补相关方案索引，澄清当前 `dist/sdk/` 未保留、`dist/sdk/consumer/**` 未实现，并将 consumer manifest 收敛为 registry / pack / SDK manifest 推导产物。
- 1.1 | 2026-06-30 | 强化用户要求：OFSL 可复用源码和工具必须 NPM 包化，OFSUI / OFSC 禁止直接依赖 sibling repo 源码或根脚本。
- 1.0 | 2026-06-30 | 新增 OFSL 消费端 NPM 工具包与 Native 交付方案，固定 OFSUI EXE、OFSC sidecar 与 OFSL SDK / Native 资产的复用边界。
