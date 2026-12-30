---
id: ofsl-library-sdk-convenience-optional-service-development-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: _tooling
version: "0.13"
datetime: "2026-10-22T15:03:26.922Z"
---

# title [OFSL 默认模块库与双轨 SDK 的消费易用性、资源生命周期及有条件共享服务完整增量开发方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

默认库与双轨 SDK 沿既有交付链增量改善消费便利、资源生命周期和有条件服务准入。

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

默认SDK/库、按需工具与准入服务，同Core/原链。G1-G6及RFC31本仓实施测试已批；宿主OFSL，无安装/部署/跨仓权。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

本轮从main feac4365干净基线继续；历史30项dirty已按owner整合，保护外部改动及冻结证据。

consumer-kit/manifest/API catalog已有宿主与包身份；本轮补包内WASM定位、CMake与公开teardown。Runtime为进程内Map，Gateway为JS库；旧SHA证据不替本轮，原D-HOST/materialize冲突与当前结果分报。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 元数据/Generator、Core、Runtime/PAL、SDK/Native、network owner 与独立审计 AI。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

| 唯一 owner | 本方案关系 |
|---|---|
| [Plan0005](../../_cross-module/plan/0005-filesystem-original-chain-cross-platform-plan.md) | SHA/filesystem全部原目标沿原owner，不删/延期/接管；敏感项仅阻自身 |
| [Plan0008](0008-ofsl-consumer-package-and-native-delivery-plan.md) | pack/materialize/manifest/consumer-kit原链，不复制退役target |
| [Plan0042](0042-v2-public-naming-freeze-optimization-plan.md)、[0045](0045-plan0042-batched-closure-goal-plan.md)、[0046](0046-openfsn-ecosystem-config-version-artifact-plan.md)、[0047](0047-consumer-documentation-and-open-source-handoff-plan.md) | 原命名/收口/配置/手册许可owner；独立semver验固定组合 |
| [RFC-0031](../../rfc/RFC-0031-runtime-owner-capability-io-commit.md) | accepted；本仓实施测试已批，真实宿主/安全另验，纯SHA不迁身份 |
| [消费者手册](../../root/universal/0004-ofsl-package-consumer-handbook.md) | 唯一说明，实施后只写真实通过用法 |

沿原owner/链/写集实施；禁安装/PATH/外向/跨仓/Junction写。RFC31/32已批，R1见RFC31附录。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

G1逐文件锁写集；花括号只枚举，无目录写权。

### existingPaths [现有路径与唯一负责人]

| WBS / owner | 现有精确路径 | 允许变更与停止边界 |
|---|---|---|
| W0 主控文档 | 本文件、`docs/development/README.md`、`docs/crypto/plan/0007-ofsl-crypto-full-replacement-roadmap.md` | 方案/模块/导航，最终证据主控统一 |
| W1 合同/元数据 | `ofsl/registry/modules.json`、`ofsl/schema/modules.v1.schema.json`、`openfsn.package.json`、`scripts/lib/ofsl-package-{config,plan,plan-validation,plan-loader}.mjs`、`scripts/lib/ofsl-package-plan-native.mjs` | 模块能力、配置选择与同包计划投影；不另造registry/parser；公共schema越界交主控 |
| W1 规范 owner | `docs/architecture/{OFSL-Architecture,SPEC-SDK,SPEC-Runtime-PAL}.md`、`docs/network/spec/0007-network-v2-server-gateway-sdk-contract.md`、RFC-0031 原文件 | 宿主/API/路由/权限迁移；Runtime公共面先RFC，Plan不批准proposed |
| W2 SDK/Plan0008 | `scripts/sdk/{build-consumer-manifest,materialize-package-api,materialize-package-manifest,package-api-catalog,pack,materialize-delivery,materialize-sdk-composition}.mjs`、`scripts/build/build-active-profiles.mjs`、`generator/templates/ts_sdk/sdk-owner.ejs` | 原DAG生成resolver/CMake/依赖闭包，共享模板单owner |

#### runtimeAndAcceptancePaths [资源与验收路径]

| WBS / owner | 现有精确路径 | 允许变更与停止边界 |
|---|---|---|
| W3 Runtime/Generator | `packages/ofsl-runtime/src/index.{js,d.ts}`、`generator/templates/{ts_sdk/sdk-owner.ejs,cpp_sdk/sdk-owner.hpp.ejs}`、`scripts/generator/lib/emit-context-{sdk-v2-methods,v2-projection}.mjs` | 同Runtime显式teardown、Native RAII，不造第二owner registry |
| 原 leaf Plan0005 | `ofsl/dsl/modules/{crypto/crypto,filesystem/filesystem}.ofsl.ts`、`cpp/core/crypto/sha256_context_core.{h,cpp}`、`cpp/core/filesystem/filesystem_core.{h,cpp}`、`cpp/runtime/ofsn_context.cpp`、`cpp/runtime/ofsn_context_internal.hpp` 与原计划生成 anchors/测试 | SHA/文件完整目标沿原卡；IR/IDL/C ABI正式生成，敏感Provider无可信原语即停 |
| W4 条件工具/服务 | `packages/ofsl-network-gateway/{package.json,src/index.js,src/gateway.js}`、`cpp/pal/network/network_civetweb_server_provider.cpp`；`packages/ofsl-consumer-kit/src/{index,cli}.js` | Gateway由network owner改，consumer-kit公共身份G1定；不造第二WebServer/Core |
| W5 文档/消费 | `docs/root/universal/0004-ofsl-package-consumer-handbook.md`、`examples/quickstart/{README.md,native/CMakeLists.txt,native/main.cpp}` | 只写真实用法；TS/JS示例由G1逐文件锁定 |
| 验收 owner | `tests/executable-contracts/checkOfstdManifest.mjs`、`tests/browser/checkOfstdWasmChromium.test.mjs`、`tests/framework/adapters/{wasm.mjs,wasm-owner-dispatch.test.mjs}`、`tests/config/{packageConfig,packageConfigConsumer}.test.mjs`、`tests/build/build-active-profiles.test.mjs`、`tests/sdk/{consumerManifestLayout,consumerManifestSelection,materialize-delivery-scope}.test.mjs`、`packages/ofsl-consumer-kit/test/consumerKit.test.mjs`、`tests/modules/network/{server,server-gateway}.test.mjs`、`tests/runtime/browser-network-server.test.mjs` | 扩展原runner；crypto/generator沿Plan0005，不复制卡 |

### proposedPaths [拟议新增路径]

G1先锁名称/输入输出/owner：`scripts/lib/ofsl-delivery-components.mjs`（同包计划选择投影）、`scripts/sdk/materialize-cmake-config.mjs`、`scripts/sdk/materialize-component-installers.mjs`、`packages/ofsl-network-gateway/src/service-cli.js`（准入后）；`tests/config/deliveryComponents.test.mjs`、`tests/sdk/{packageWasmAssetResolution,nativeCmakePackageConsumer,libraryServiceModeIsolation,componentInstallerLifecycle}.test.mjs`、`tests/runtime/resourceOwnerTeardown.test.mjs`。其他新增先更新精确写集，无目录写权。正式证明配置追加`config/ofslAcceptanceCommands.cjs`，沿既有sourceAcceptanceCommands唯一注册。

G1合同：`docs/rfc/RFC-0033-wasm-default-module-url.md`、`docs/rfc/RFC-0034-wasm-asset-identity-and-load-diagnostics.md`；2026-10-21已批实施，RFC31本仓实施测试已批。

本轮精确追加写集：`packages/ofsl-runtime/src/{moduleLoading,wasmAssetIdentity,loadDiagnostics}.js`、`tests/runtime/{defaultModuleUrl,wasmAssetIdentity,wasmLoadDiagnostics}.test.mjs`、`generator/templates/foundation/{Version,Capability,Status,SecureRandom}.ts.ejs`、`tests/generator/{foundationPublicSdk,v2PublicOwnerSdkSignature}.test.mjs`、`scripts/wasm/wasm-artifact-freshness.mjs`、`tests/wasm/wasmArtifactFreshness.test.mjs`、`tests/sdk/{materializePackageApi,materializeEfficiency}.test.mjs`。 浏览器：`tests/crypto/check-crypto-wasm-browser.mjs`、`tests/browser/{cryptoBrowserSmokeSurface.test,cryptoWasmBrowserSupport}.mjs`。

版本/锁/共享元数据/证据单owner；外部package-config/Commons/Junction禁写。测试仅本仓temp独立包/受管产物，不改旧冻结B/S48/F/receipt。

本批精确追加 `packages/ofsl-runtime/src/browser-network-server.js`、`tests/runtime/browser-network-server.test.mjs`；仅认证/失败终态，SHA原leaf仍Plan0005。

补充写集：`scripts/sdk/materialize-delivery-inventory.mjs`、`tests/sdk/nativeCppMaterialize.test.mjs`。仅修原family值类型头闭包，禁造兼容头。

路由追加：`packages/ofsl-runtime/src/network-provider.{js,d.ts}`、`generator/templates/cpp_sdk/sdk.hpp.ejs`、`tests/generator/cppSdkErrorContract.test.mjs`、`tests/network_server/native/{network_server_fixture_support.h,cpp_main.cpp}`及RFC-0007；沿W1/W3。已批四键/null/实际路由时点/IPEndpoint/原权限顺序，双轨分验，不增Core/PAL/ABI。RFC7旧标题仅阻文档同步；更新稿/失败原件保留，不称RFC收口。
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### deliveryModel [唯一交付模型]

| 层 | 输入→输出/owner | 不变量与论证 |
|---|---|---|
| 原主链 | 受限 TS→AST/IR→单次 VerifyIRPass→IDL→Generator→C ABI/ts/cpp_sdk→唯一 C++ Core | Native/WASM always-emit，JS 从 TS 派生；服务不是 SDK target，不恢复 N-API/frozen/alias/fallback |
| 默认库 | 应用→公开 SDK→同 Runtime/所属实例 C ABI→Core→合法 Provider | 普通计算无服务/endpoint 前置；句柄不跨 WASM 实例；Native/WASM 按宿主选，不设优先级 |
| 元数据 | modules.json 对应 module/sdkCompositions 声明→根配置选择→既有 package plan→build/pack/materialize/readback | 一个声明源、一套通用解析，不另建模块表、manifest 或执行链 |
| 工具/服务 | 可执行工具由真实需要选配；常驻/远端/受保护执行才形成服务组件→安装部署→运行配置 | 编译仅产物/安装包，绝不注册、启停服务或修改系统；运行配置不编译硬编码 |
| 生命周期 | DSL lifecycle→Generator descriptor→同 Runtime owner→所属 C ABI/Core cleanup | owner 是存活/配额范围，不是身份；借入 Context 无销毁权；资源语义仍由 Core 拥有 |
| 分发 | 原 pack/materialize→独立 semver 与明确兼容组合→可选缓存 | 重复加载、共享磁盘/缓存不构成服务需求；不锁步版本 |


G1冻结`options.delivery={components:[],installer:"none"}`；引用`unit:<name>/<id>`/`composition:<name>/<id>`复用对应声明，无准入包拒绝。`./assets`导出`resolveWasmAsset(unit,{assetBaseURL?})→{moduleUrl,wasmUrl,assetIdentity}`；Native用`find_package(OFSL CONFIG REQUIRED COMPONENTS <unit>)`/`OFSL::<unit>`，OFSTD复用组合闭包。[RFC-0032](../../rfc/RFC-0032-wasm-instance-pure-resource-teardown.md)只回收同实例纯计算资源，共享同失效、独立互不影响。精确写集含该RFC、`scripts/sdk/materialize-package-assets.mjs`、`packages/ofsl-runtime/src/resourceOwner.js`；ownerCleanup的DSL/Schema/Compiler/Core/Generator/生成资产仍Plan0005，测试`tests/compiler/resourceOwnerCleanup.test.mjs`。
### moduleRecommendations [逐模块建议与就绪边界]

仅交付建议；支持矩阵仍依现有准入/G1，staged/中间资产不升active/release-ready。

| 模块/组合 | 默认交付 | 有条件选配与边界 |
|---|---|---|
| OFSTD：foundation/numeric/math/binary/memory/collections/time/deterministic_random/atomic/synchronization/execution | 11 units 库与组合 SDK | 包含并发/执行单元仍是库，不要求 daemon |
| crypto | 库/SDK | CLI 仅真实需求时后置，不把计算 RPC 化；原 SHA 必需工作仍 Plan0005 |
| filesystem | 库/SDK + 合法宿主 Provider | 受限 guest 的保护访问必须 RFC-0031 可信宿主/安全门；不能称普通库已提供隔离，原完整安全范围保留 |
| storage | 持久化基础库 | 不扩数据库、ORM、cache 或后台存储服务 |
| logger | 日志库 | 不提供采集/聚合常驻服务 |
| language | 库 + 字典等资源 | 不提供机器翻译服务 |
| platform | 平台能力库 | 不变为业务配置中心 |
| id/id_snowflake | ID 计算库 | 无 ID 分配服务；staged 不因选择而获得发布资格 |
| network 核心 DNS/TCP/UDP | 库 + 合法 Provider | 浏览器逐能力列明 unsupported，或经已批准 Gateway 扩展；不承诺浏览器全支持/raw socket |
| HTTP/WebSocket client | 客户端库 | 不要求 OFSL 常驻服务；沿现有 libcurl 等 Provider |
| network_server | Native 可嵌入服务器库 | 独立常驻、浏览器远端 listener 才可选服务，复用既有 Gateway/CivetWeb 与同 Server Core，不造第二 WebServer |
| composite | 保持现有注册用途 | 不自动选择、构建或默认安装额外组件 |

### configurationContract [配置、schema 与选择合同]

字段曾为拟议；G1须冻结模型/枚举/引用/错误/兼容再实现schema与解析，不能据表推断可用；已实现范围见下方delivery记录。

| 权威位置/拟议字段 | 合同 | 验收要求 |
|---|---|---|
| `ofsl/registry/modules.json` 的 module 或 `sdkCompositions` 对应条目：`delivery`/`optionalComponents` | 模块声明SDK/库/CLI/服务/installer及平台/准入；optionalComponents不放根全局包表 | 引用实际owner；组合不隐增optional；schema拒绝未知/重复/无效引用 |
| `openfsn.package.json` 的 `extensions.openfsn.ofsl.options` | 复用profiles与native.defaultLinkage（shared/static/both）；delivery.components/installer选择 | 附加默认[]/none；精确选CLI/服务，不另造profile/链接选择 |
| 唯一服务包 owner 的包元数据 | 入口/运行依赖/平台架构/独立版本/协议；模块只引用身份，不复制版本依赖路径 | 原package plan闭包，依赖/平台/版本不匹配构建前失败 |
| 运行时配置 | endpoint/端口/数据目录/凭据来源/授权context/部署主体独立输入 | 不入编译常量/客户端/日志/receipt；安装不授调用权 |

delivery已沿原allowlist/schema/package plan实现并验43/43；新增字段先红测，禁止静默接受、修改外部schema或另起解析链。

预检构建前拒绝未知/重复/不支持/未准入staged组件、未选依赖、缺包/运行依赖、错平台架构、版本/ABI/协议不兼容及非法service/installer组合。G1明确显式依赖或已安装先决条件；禁暗补选/启服，选择不提升staged发布资格。

### publicContracts [消费 API、状态与兼容合同]

G1冻结公开loader/resolver、CMake target、teardown、选择/安装入口的准确声明/参数返回/状态/错误/兼容/迁移窗口与测试，不留公共行为待定。Runtime公共面/全局错误码先RFC，Plan授权不替批准。

| 决策 | 成功合同 | 失败/兼容边界 |
|---|---|---|
| D-ASSET | TS/JS exports定位本包版本WASM/glue；Node无document，浏览器只需一处asset baseURL | 无逐unit URL/仓库路径猜测；分别诊断缺资产/版本/ABI/CSP/MIME/跨域；无JS/Native/远端fallback，保留旧显式URL兼容窗口 |
| D-CMAKE | 原链生成OFSLConfig.cmake/版本/targets；find_package+imported target闭合include/wrapper/Core/运行库/DLL | G1据package plan定target；错平台架构/版本/运行库在配置或链接阶段失败；不编源码/手拼lib DLL/任意加载 |
| D-VERSION | 产品、各 SDK semver、sourceCommit、C ABI、服务协议分别读回，验证固定组合 | `ofsn_version_get` 是 `OFSN_ABI_VERSION`，不与产品 2.0.0 混比；不强制各包同步版本 |
| D-NATIVE | Native-only子交付必须沿原package plan/pack/materialize/manifest声明身份范围闭包 | 临时native-cpp缺API catalog/完整consumer/native-assets/sourceCommit；r02禁冻结复制给OFSC、手造manifest或改flag缩双轨义务 |
| D-HOST | 当前Architecture hostRouting与SPEC-SDK已规定Node.js经active TS/JS→WASM、C++→Native | 原规范一致，无新裁定；Node WASM不恢复N-API，固定组合沿原链验证 |
| D-ROUTE | 用户2026-10-21批准null=auto；显式local/gateway/auto仍可选 | Gateway需配置授权；local无远端fallback；省略/undefined≠null；完整路由仍沿原链验收 |
| D-SEC/D-COMMIT | 可信Host/OS或origin隔离→OFSL authority/grant/generation/fence→Provider每操作/提交点重验 | RFC0031 accepted；legacy JSON/同SID/PID/自报身份不可信，token非文件authority；授权拒绝≠普通OS partial I/O，无任意非OK回滚承诺；无证明停destructive open/write |

### lifecycleContract [首批资源生命周期]

| 状态/场景 | 不变量与验收 |
|---|---|
| SHA 原目标 | create/update/final验已知向量、0/1/分块/大输入；成功final/真异常释放；probe/短buffer不消费且仍可final；终态/错owner/重复调用确定 |
| 配额 | 上限64，第65次-6；异常/显式teardown归零并能再建满额，不靠GC |
| D-LIFE | TS/WASM显式teardown、Native RAII；无public SHA destroy/dispose/finalizer，不强绑文件身份 |
| 公开 Runtime teardown | G1固定持有者、实例/consumer owner、声明、active→closing→closed、在途完成/取消、新begin拒绝、重复/异常终态；双consumer/shared cache失效范围明确 |
| 资源隔离 | 仅自身/所属实例，双consumer不误毁；错owner/跨实例不泄句柄，借入Context不毁；不以私有destroyHandle替公开验证 |
| 文件 cleanup | 原句柄/cursor/模式/定位I/O/安全全目标沿Plan0005；授权close/flush/commit与finally/析构cleanup-only分开，不暗作敏感I/O/提交 |
| 权限 | 有效权限不重弹窗；每操作静默验revoke/expiry，提交点定并发撤销顺序；CancelIoEx/补偿删除/整文件模拟非原子提交证明 |

### serviceAdmission [条件工具/服务与安装生命周期]

| 准入项 | 必需合同与停止条件 |
|---|---|
| 真实需求 | CLI按需；服务须证常驻/远端/保护执行或两个独立consumer共享权威状态且local不满足。缓存非理由，无准入pending/未实施 |
| 当前 Gateway 事实 | `@openfsn/ofsl-network-gateway@2.5.0`为JS库，Node>=22，exports ./src/index.js、files src；无EXE/installer；UNLICENSED公开分发准入待核 |
| 服务包闭包 | 单owner声明service-cli/Node运行时或先决条件/npm及native依赖/平台版本/许可证；验无workspace源码泄漏，不把JS库称服务制品 |
| 编译与部署 | build/pack只产所选制品/安装包，不注册启动/占端口/改权限；install/start/stop/upgrade/uninstall分别部署授权，运行配置独立 |
| 安装/升级失败 | G1定installer/路径权限/版本探测/冲突缺运行时/部分失败/回滚及重复安装卸载语义；升级失败可恢复、不删用户数据 |
| 状态/隔离 | 安装不授权；记录PID/parent/creation，脱敏日志与状态/版本/协议；stop证进程端口终态，仅按身份处理 |
| 双 consumer/恢复 | 共享状态且owner隔离，remote ID不泄指针/跨WASM handle；定租约/重启世代/重连，禁默认重放write/commit；跨origin/旧generation/重放/撤权拒绝 |
| 卸载 | 停本组件，移除自身注册/程序；默认保留数据/用户配置，删除数据须另明确授权。服务不可用时 local SHA/库计算继续成功；选 gateway 缺 endpoint/授权则明确失败 |

不新增全生态总服务、业务 WebServer、业务编排或跨仓 Host 实现。现有 Gateway/transport/listener auth 与 Native libuv/CivetWeb 继续复用同 Server Core；文件 Broker 必须 D-SEC/RFC 安全门。已被用户选定为必需的服务不能擅自延期；缺准入/许可/平台证据不得 mark done。

### workPackages [依赖顺序、owner 与停止条件]

- [x] G0 历史文档批次已完成；产品验收分项记录。
- [ ] G1 W1核dirty/链接/owner，冻结schema/API/状态/错误/兼容/写集；遵D-HOST/已批D-ROUTE，Runtime及D-SEC/D-COMMIT循RFC；逐项批准，Plan不批RFC，未决仅阻自身。
- [ ] G2 元数据：W1先失败用例，再接声明→根选择→原package plan→build/pack/materialize/readback。默认无附加/隐式依赖；验正反例/精确闭包/编译不启服。schema/引用/准入构建前拒绝，无第二registry/parser。
- [ ] G3 消费：SDK/Native依G1/G2，复现路径/缺资产/版本/CLI缺陷，再沿W2/build:profiles DAG生成公开resolver/CMake闭包；独立Node/浏览器/C++验结果并同步手册。缺ABI/资产/闭包停交付，临时native-cpp非正式包。
- [ ] G4 资源：获批teardown循W3；Plan0005全部SHA/文件leaf先复现再修，验双consumer/cache/在途/幂等/异常/双轨同向量/配额。focused按源码影响复验；文件合同只停相关破坏项，不删目标/阻SHA或G3。
- [ ] G5 条件组件：需求/许可/运行闭包/平台/合同/部署权限全准入后，owner循W4/G1实现组件/installer；先验编译无安装和失败，再验install/start/stop/upgrade/uninstall/数据保留隔离。未准入未实施，不伪通过/强作库前置。
- [ ] G6 主控复核/独审，按影响验CI/profile/pack/readback/fresh consumer/安全；分报失败/跳过/未运行及全部未完项；安装/跨仓/发布另授权，局部通过非full/release。

主线G1→G2→G3→G4→条件G5→G6。纯SHA原卡与无交集元数据/资产可在依赖明确、共享模板/Runtime单owner时并行；文件安全/服务未决仅阻自身，全部原目标保留。

### verification [开发测试与验收清单]

占位值绑定同候选，历史不替当前 Source/产物。行为变化复用或补真实失败，记录 RED→修复→GREEN，接现有 runner。

| 批次 | 定向命令/用例 | 必须观察的结果 |
|---|---|---|
| G1/G2 schema/选择 | `npm run test:package-config`、`npm run test:ecosystem-delivery`；新增 deliveryComponents 接现有 runner；`node --test tests/build/build-active-profiles.test.mjs` | 默认/显式组件精确闭包；未知、重复、不支持、staged、缺依赖/错误平台/版本/installer 组合拒绝，正例通过；构建前失败无生成/安装副作用 |
| G1 生成合同 | `npm run check:compiler`、`npm run check:generator`、`npm run validate:schema`、`npm run check:generator-template-contracts`、`npm run check:sdk-target-registry` | 单次 Verify/同 DSL 派生；active targets 不变；schema/API/兼容模型可读回 |
| G3 包 | `npm run test:consumer-kit`、`npm run test:sdk-owner-parts`；WASM resolver/CMake 新用例接 runner | 公开 exports/清单/本包资产一致；服务依赖仅选中时存在；错版本/ABI/平台、缺 WASM/glue/DLL、受管资产篡改在正确阶段失败 |
| G4 原 SHA/owner | `node --test tests/crypto/cryptoV2CoreBinding.test.mjs tests/generator/v2ResourceLifecycleProjection.test.mjs tests/generator/v2ResourceOwnerExceptionSafety.test.mjs`；`npm run test:crypto-native`、`npm run test:crypto-wasm`；公开 teardown 新用例 | 同候选同向量实际结果，probe 不消费、64/-6、异常终态/RAII/teardown 释放；双 consumer/cache/在途不误毁；非静态检查或私有调用替代 |
| Windows DLL 导出探针 | `node tests/crypto/sha256ContextExports.test.mjs <同候选crypto-DLL绝对路径>` | 先按既有layout/Native构建确定真实DLL；该探针读process.argv[2]，不得塞入无参node --test或借用历史DLL |
| 原检查/文件 | `npm run check:ofstd-usage`、`npm run check:source-comments`；Plan0005 原双轨/安全命令 | 复用本轮最终源码已复验的focused/check，后续相关变化再验；不放宽 allowlist；真实句柄/cursor/定位/权限/提交可观察结果，不漏原任务 |
| G5 服务 | 既有 network server/server-gateway/browser-network-server 与新 installer lifecycle 用例 | local 无服务仍可用；两个独立进程/浏览器 consumer 共享状态且隔离；安装/启停/升级失败恢复/卸载保留数据/重放/撤权/断连/重启均有状态、实际结果和进程终态 |

#### deliveryGates [交付与最终门禁]

| 交付/门禁 | 执行方式与通过标准 |
|---|---|
| 唯一 profile DAG | `npm run build:profiles -- --profile <受影响profile> --release-version <version>`；`scripts/build/build-active-profiles.mjs:159-169` pack后materialize --skip-build；output-root/mode/candidate-id隔离新候选，各层一次 |
| materialize CLI 缺陷 | pack 接受正式 `--artifact-root`；真实crypto非skip-build自构建通过，Generator/WASM/Native/TS/pack/物化各一次；原profile读回422文件、Native资产10/10；两包事务原字节恢复 |
| 正式包/安装闭包 | 沿Plan0008核pack:sdk/materialize/readback真实DAG，不重复上游、不以DAG替独立修复；installer含运行依赖/许可，不覆盖旧name@version字节 |
| fresh consumer | 正式包+独立package.json/node_modules，查sibling/workspace/绝对源码泄漏；TS/JS Node计算、真浏览器结果、CMake配置/build/运行；普通计算无服务endpoint，import/exit0不替结果 |
| 分层 CI | tooling/模板/registry跑ci:tooling；契约/Core/SDK/WASM跑ci:fast+focused；Native/全局交付跑ci。集中记录skip/覆盖；full不替profile/pack/readback/security/release |
| 安全/平台 | RFC-0026 Windows/Browser 真实隔离门、获批 RFC-0031 相关门；按声明平台/架构覆盖，未实测范围不 ready，不用本机产物宣称跨平台 |
| 审计/release | 提交前npm run audit核PATH全局aiaudit路径版本、blocking=0及warning；release另授权check:release <version>与META原链（audit_report/artifact_manifest/baseline diff/回归/真实消费者） |

### auditHandoff [独立审计交接]

独立审计只读核Plan/AGENTS及相关源码/SPEC/原卡：唯一owner/元数据/DAG、配置/API、原SHA文件全目标与服务闭包。按行号交事实/影响/最小修订P0/P1/P2，分证实/未证实/阻塞/风险，由主控甄别；禁写入/构建测试/安装PATH/提交外向/批准合同。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

> 要求：列出主要里程碑与完成时间；时间可采用依赖顺序，不得虚构日期。

| 项 | 依赖与产物 | 验收边界 |
|---|---|---|
| G0 | 历史文档批次已完成 | 原doc-op非产品验收 |
| G1 | 冻结合同/写集并逐项获批 | 敏感未决保留，无日历承诺 |
| G2 | G1后接原声明→选择→DAG | 原G2全部门禁 |
| G3 | G1/G2后交付resolver/CMake/正式包 | 原G3全部消费门禁 |
| G4 | 必要合同后完成teardown与Plan0005 | 原G4全部门禁；纯库可并行 |
| G5 | 全部准入后交付组件 | 安装/启停/升级恢复/卸载真实证据 |
| G6 | 实现后集中集成 | 原G6全部门禁，分报skip |

原SHA/文件不删不延期。安全/服务只阻自身，未准入不算完成、不作库前置；发布/跨仓/部署另授权。
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 停止条件/原owner |
|---|---|
| 安全P0 | Runtime/PAL遵RFC0026/0031及D-SEC/D-COMMIT，证明不足停破坏操作，禁暗提交 |
| 扩围P1 | 主控复用原registry/plan/DAG，禁第二真源；缓存非服务理由 |
| 路由P1 | SDK/network遵D-HOST/D-ROUTE；Gateway先配置授权，禁NAPI/暗扩权 |
| 交付P1 | SDK/network遇缺资产/运行时/许可或错版本/ABI/平台停交付，验fresh；服务另准入 |
| ownerP1 | Runtime验双consumer/cache/在途、64/-6/probe/借入Context |
| 证据P1 | 主控核最终源/输出/进程/平台，旧pass不替full/安全/release |
| 工具P2 | 全局CLI串行；PID/parent/creation/exit/remaining；UTF-8无BOM LF、文件<40000bytes，只清本轮temp |

H1–H5/P1–P15/E1–E8遵AGENTS及架构SSOT，自检不替实现验收。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/authority: Plan0048仅增量消费便利与服务准入，leaf回Plan0005、分发复用Plan0008，不复制旧职责; bind=feature/plan-boundary
- policy/library-default: local库无需服务，按宿主Native/WASM同Core且仅active ts/cpp_sdk，不恢复NAPI或隐式fallback; bind=feature/direct-library
- policy/component-selection: modules或sdkCompositions唯一声明与根delivery精确选择，默认附加空和installer none，schema预检拒绝非法组合/staged/缺依赖; bind=feature/direct-library
- policy/package-convenience: 包内WASM定位及CMake依赖闭包必须由既有registry/pack/materialize派生并公开隔离消费验证; bind=feature/package-dx
- policy/lifecycle: 首批显式owner teardown验双consumer缓存与在途，保留SHA64/-6/probe，cleanup不暗中close/flush/commit或销毁借入Context; bind=feature/resource-cleanup
- policy/service-admission: 工具按需选配，常驻远端保护执行服务准入后安装；复用Gateway及运行闭包，编译不注册启动，token不是文件authority; bind=feature/optional-service
- policy/security-gate: D-SEC和D-COMMIT未裁定或无法证明则停对应破坏操作，保留RFC0026且不把proposed合同当批准; bind=feature/trusted-file-boundary
- policy/evidence: focused/check新证据与full待终态分开，security/consumer/release分别报告，不改旧冻结证据; bind=feature/layered-acceptance
- policy/draft-only: 2026-10-21已获恢复实施授权；新增公共面逐项批准，不接受未决文件可信合同，不安装改PATH或执行外向/跨仓写入; bind=feature/plan-boundary

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/plan-boundary: partial: 本机批次已收口；完整目标保留; type=doc; files=docs/_tooling/plan/0048-library-sdk-convenience-and-optional-service-development-plan.md; tests=docs/_tooling/plan/0048-library-sdk-convenience-and-optional-service-development-plan.md
- feature/direct-library: partial: 默认SDK/库已验；固定组合保留; type=code; files=packages/ofsl-consumer-kit/src/index.js; tests=packages/ofsl-consumer-kit/test/consumerKit.test.mjs

### consumption-and-resources [消费与资源]
- feature/package-dx: partial: 本机纯库已验；发布未闭; type=code; files=scripts/sdk/materialize-package-api.mjs,scripts/sdk/materialize-delivery.mjs,scripts/sdk/materialize-package-assets.mjs; tests=tests/runtime/defaultModuleUrl.test.mjs,tests/runtime/wasmAssetIdentity.test.mjs,tests/runtime/wasmLoadDiagnostics.test.mjs,tests/generator/foundationPublicSdk.test.mjs,tests/generator/v2PublicOwnerSdkSignature.test.mjs,tests/sdk/packageWasmAssetResolution.test.mjs,tests/wasm/wasmArtifactFreshness.test.mjs,tests/sdk/materializePackageApi.test.mjs,tests/sdk/nativeCmakePackageConsumer.test.mjs,tests/sdk/consumerManifestLayout.test.mjs,tests/build/build-active-profiles.test.mjs,tests/sdk/nativeCppMaterialize.test.mjs
- feature/resource-cleanup: partial: 纯计算已验；敏感文件未闭; type=code; files=packages/ofsl-runtime/src/index.js,packages/ofsl-runtime/src/resourceOwner.js,generator/templates/ts_sdk/sdk-owner.ejs; tests=tests/runtime/check-ofsl-runtime.mjs,tests/runtime/resourceOwnerTeardown.test.mjs,tests/generator/v2ResourceLifecycleProjection.test.mjs
- feature/optional-service: pending: 认证本机已验；服务未准入; type=code; files=packages/ofsl-network-gateway/src/gateway.js,packages/ofsl-runtime/src/browser-network-server.js; tests=tests/sdk/network-consumer-manifest.test.mjs,tests/runtime/browser-network-server.test.mjs
- feature/trusted-file-boundary: blocked: R1本机已验；R2/真实安全未闭; type=doc; files=docs/rfc/RFC-0031-runtime-owner-capability-io-commit.md; tests=docs/rfc/RFC-0031-runtime-owner-capability-io-commit.md
- feature/layered-acceptance: partial: 当前源码、双轨/安全/公开产物/full/audit分层证据; type=code; files=scripts/ci/ofsl-ci.mjs; tests=tests/crypto/check-crypto-wasm.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### closeout-batch-49682e4ab25dbd45 [本批验收记录]

- test/closeout-49682e4ab25dbd45: pass: verified AcceptanceProofV1; receiptId=sha256:49682e4ab25dbd457ad96769d04859da449eb3de88bcb7aca459f421ae41b4c9; receiptRef=.openfsn/aiaudit/TrustLoop/AcceptanceCloseoutReceipts/49682e4ab25dbd457ad96769d04859da449eb3de88bcb7aca459f421ae41b4c9.json; proofHash=sha256:2ce8c9a1bda0d7b9d2317b2301d7a33e53c7a485716ae4e173fdc75a838eb402; proofRef=.openfsn/aiaudit/TrustLoop/AcceptanceProofs/2ce8c9a1bda0d7b9d2317b2301d7a33e53c7a485716ae4e173fdc75a838eb402.json; commandId=ofsl.plan0048-independent; commandSpecHash=sha256:60bffff4bc130315255fa09edf16617617d431aa93efbeb07a112706bd0a327e; scope=changed-set; tests=tests/wasm/wasmArtifactFreshness.test.mjs,tests/generator/v2ResourceLifecycleProjection.test.mjs,tests/runtime/browser-network-server.test.mjs,tests/crypto/check-crypto-wasm.mjs; covers=policy/authority,policy/library-default; reviewed=proof-verifier; datetime=2026-10-22T19:04:07.633Z

### closeout-batch-3a84e5bc07de35ab [本批验收记录]

- test/closeout-3a84e5bc07de35ab: pass: verified AcceptanceProofV1; receiptId=sha256:3a84e5bc07de35abe4b70a293e777e04a4500fc1044120961de1f859fdd3de91; receiptRef=.openfsn/aiaudit/TrustLoop/AcceptanceCloseoutReceipts/3a84e5bc07de35abe4b70a293e777e04a4500fc1044120961de1f859fdd3de91.json; proofHash=sha256:ab6576b3e81829dc2548362cd3ce5c3b9040f1e554b0cda11b33e42791708a66; proofRef=.openfsn/aiaudit/TrustLoop/AcceptanceProofs/ab6576b3e81829dc2548362cd3ce5c3b9040f1e554b0cda11b33e42791708a66.json; commandId=ofsl.library-sdk-focused; commandSpecHash=sha256:04191b5bcf72c17d08f4d43e114c1a6b8974808dda70b9d27b90043a48642bc4; scope=changed-set; tests=tests/runtime/defaultModuleUrl.test.mjs,tests/runtime/wasmAssetIdentity.test.mjs,tests/runtime/wasmLoadDiagnostics.test.mjs,tests/generator/foundationPublicSdk.test.mjs,tests/generator/v2PublicOwnerSdkSignature.test.mjs,tests/sdk/packageWasmAssetResolution.test.mjs,tests/wasm/wasmArtifactFreshness.test.mjs,tests/sdk/materializePackageApi.test.mjs,tests/sdk/nativeCmakePackageConsumer.test.mjs,tests/sdk/consumerManifestLayout.test.mjs,tests/build/build-active-profiles.test.mjs,tests/sdk/nativeCppMaterialize.test.mjs,tests/runtime/check-ofsl-runtime.mjs,tests/runtime/resourceOwnerTeardown.test.mjs,tests/generator/v2ResourceLifecycleProjection.test.mjs; covers=policy/authority,policy/library-default; reviewed=proof-verifier; datetime=2026-10-22T19:00:49.799Z

### previous-acceptance-records [先前验收记录]

- test/p48-assets-local: pass: RFC33/34正式包Node6/6、Chromium11/11、双profile读回及fast17阶段通过；仅本机非release。; tests=tests/sdk/consumerManifestLayout.test.mjs; covers=policy/package-convenience,policy/evidence; reviewed=主控; datetime=2026-10-21T07:31:31+08:00
- test/p48-delivery: pending: 定向、双profile/fresh及crypto正式矩阵通过；full30阶段本地运行通过，跨进程读回environment拒绝；零配置/未决合同未闭合，不计发布。; covers=policy/evidence; reviewed=主控; datetime=2026-10-21T03:11:20+08:00
- test/document-review: pass: v0.2已通过正式受管写入与独立方案审计，未发现已证实P0/P1/P2；doc diagnose valid:true，仅2条体量warning。本记录只验方案，不代表配置、SDK、服务、安全或release功能通过；全部工作区Git收口仍受旧批次审计阻断。; covers=policy/authority,policy/evidence,policy/draft-only; reviewed=主控与独立审计代理; datetime=2026-10-20T08:39:07Z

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

AcceptanceProofV1 已逐项通过 freshness 校验；commandIds=ofsl.library-sdk-focused,ofsl.plan0048-independent。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- v0.13（2026-10-22）：批准RFC31本仓实施测试；真实隔离及文件仍待验。
- v0.12（2026-10-22）：宿主owner定为OFSL，准予本仓测试；接口待核。
- v0.11（2026-10-22）：补crypto浏览器布局/工具/skip回归；选A复用宿主，整体未完。
- v0.10（2026-10-21）：记录已批route合同、精确写集；RFC旧标题工具阻塞单列。
- v0.9（2026-10-21）：头闭包按rootDir读registry、sourceRoot取生成物；独立根回归44项通过。
- v0.8（2026-10-21）：修profile包版本读回与family头闭包。
- v0.7（2026-10-21）：补SHA原leaf证明、Gateway认证终态与独立复审；RFC0031及OFSC完整文件依赖保留。
- v0.6（2026-10-21）：保留全部原目标并精简重复说明，补13项纯库测试与精确scope的唯一正式验收配置；Decision工具双缺口已通过源码/候选回归，正式安装、证明与收口按本轮实际结果记录。
- 0.5 | 2026-10-21 | RFC33/34完成实现与本机正式包、fast验收；保留RFC31和发布边界。
- 0.4 | 2026-10-21 | D-ROUTE保留null=auto。
- v0.3（2026-10-21）：恢复实施；RFC-0032 accepted；开发组件预检、包解析/CMake与teardown，分层验收中，未决合同不闭合。
- v0.2（2026-10-20）：补逐模块交付建议、唯一组件声明/选择/schema、原DAG与CLI缺陷、公开API/teardown、条件安装服务闭包和分层验收；澄清本轮Git授权不恢复产品实施。
- v0.1（2026-10-20）：首次形成待独立AI审计的完整增量开发方案；明确默认库/SDK、拟议消费便利、生命周期首批缺口、可选服务准入、原计划职责及用户待决合同。
