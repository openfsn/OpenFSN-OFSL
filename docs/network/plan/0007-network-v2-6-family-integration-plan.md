---
id: ofsl-network-v2-6-family-integration-plan
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: network
version: "1.7"
datetime: "2026-09-03T14:36:58+08:00"
---

# title [network V2.6 全族集成、跨平台验收与候选收口方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

目标版本 `2.6.0`；本卡不开发功能，只消费两份 Foundation receipts、DNS/TCP/UDP/HTTP/WebSocket/Server-Gateway 六个功能 leaf receipts与transport aggregate，完成四包联合集成、七 capability EXE + family EXE、跨平台证据和一个新的 successor candidate。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 前置版本与架构来源 |
| `overview` | 集成目标、范围和 claim ceiling |
| `scope` | 独占写集与禁止改动 |
| `apiIntegrationContract` | 四包 API 联合验收契约 |
| `testMatrix` | 跨语言、跨平台、Provider、package 矩阵 |
| `commandProfile` | 固定联合消费、全量、候选与 readback 命令 |
| `implementationPlan` | Readback、集成、验收、候选闭环 |
| `timeline` | 单次全量门禁顺序 |
| `risks` | 失效与回退规则 |
| `featureList` | 功能清单 |
| `structuredRules` | 可审计约束 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本历史 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[network V2 并行交付总控方案](0001-network-provider-full-capability-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

证明四个公开 package 在同一 `2.6.0` 集成 HEAD 上 API 一致、无跨 unit handle、可在 Native/WASM/Standard Web/Gateway 工作，并能被真正的 TypeScript 与 C++ 消费者安装使用。所有跨版本修复必须退回所有者卡，本卡只做集成 fixture、证据、staged profile 显式构建和候选收口。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

focused GREEN、文档 audit、leaf receipt、单包消费、跨平台 receipt、联合 matrix、candidate readback 和 release 是不同证据层。功能 leaf 各自绑定 clean `S_i`，并通过固定 `foundationSourceHead=S0` 形成谱系；集成只在新的 clean `S_family` 重建四包/矩阵并 readback leaf，不得把不同来源的旧输出直接拼接或改写 leaf receipt。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

唯一集成对话、独立验收者、候选收集者和 release owner。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

**前置**：必须 readback `API_FREEZE_GREEN`、`NETWORK_FOUNDATION_GREEN`、DNS/TCP/UDP 三份 leaf、`NETWORK_TRANSPORT_GREEN`、`NETWORK_HTTP_GREEN`、`NETWORK_WEBSOCKET_GREEN`、`NETWORK_SERVER_GATEWAY_GREEN`；全部 `foundationSourceHead` 必须等于`S0`，transport aggregate 必须精确引用三份 transport leaf。验收从当前 `META-Acceptance.md`、`META-Governance-Release.md` 与 canonical runner 取规则。

**交付**：四包 API snapshot、联合 TS/C++ consumers、Provider/Gateway 实际联调、cross-language/platform matrix、四个 staged profile 的显式构建、artifact exact set、canonical manifest/receipt/readback。默认 `activeProfiles` 激活不在本卡写集内。

**非目标**：修改功能 API/Core、修复 Provider 语义、创建新兼容层、恢复 frozen target、正式 publish/tag/push/release。发现功能缺陷时记录最小 repro 并退回对应版本卡。

### claimCeiling [声明上限]

全部 required platform/provider 通过后最多声明：`NETWORK_FAMILY_GREEN` 与 `2.6.0` 本地 successor candidate accepted。任一 required 项 blocked/fail 时不得生成 GREEN/candidate acceptance receipt。没有额外授权和 release gate，不得声明已发布、已推送、正式 V2 release 完成或所有未来平台受支持。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### exclusiveWriteSet [独占写集]

| 区域 | 允许内容 |
|---|---|
| `tests/modules/network/integration.test.mjs`、`tests/modules/network/integration/**` | 联合 package、Provider、Gateway、negative matrix |
| `scripts/examples/network-v2/run-family-consumers.mjs` | 真实 packed/public TS/C++ consumer 统一入口 |
| `examples/network-v2/integration/{ts,cpp}/**` | 四包 public-only 消费者源码 |
| `reports/network/2.6.0/**` | clean `S_family` 的 platform evidence、Gateway binding、artifact manifest、family receipt 与 archive readback |
| `temp/network-v2/integration/**`、`build/network-v2/integration/**` | 唯一 collector 的临时与构建目录 |
| 本计划状态和必要的 root progress/log | 最终状态同步；其他对话此时禁止写这些共享文档 |

本卡必须在主控唯一集成 worktree 中执行，且开始前关闭六个功能 Lane 写入窗口。`ofsl/registry/**`、根 `package.json`/lockfile、功能目录、公共 API、Core、Provider、package source、历史 candidate、冻结 target、Junction/link 目标均禁止修改。本卡若必须修生产代码或 registry，即本轮集成失败并退回责任 Lane；修复后按新的 `S_i/F_i` 重建受影响 receipt。

## apiIntegrationContract [API 联合契约]

本卡不重新定义功能 API，避免第二真源；它固定消费者看到的 package/owner/resource 组合，并逐项对照对应计划的 `publicApi`：

| package | 必须出现的 façade | 必须出现的 resource | API/交付 SSOT |
|---|---|---|---|
| `@openfsn/ofsl-network` | `Network.info`、`DNS.resolve`、`TCP.connect`、`UDP.bind` | `TCPSocket`、`UDPSocket` | `spec/0001`-`0004` + `spec/0008` |
| `@openfsn/ofsl-network-http` | `HTTP.execute`、`HTTP.open` | `HTTPExchange` | `spec/0001`-`0003` + `spec/0005` + `spec/0008` |
| `@openfsn/ofsl-network-websocket` | `WebSocket.connect` | `WebSocketConnection` | `spec/0001`-`0003` + `spec/0006` + `spec/0008` |
| `@openfsn/ofsl-network-server` | `Server.listen` | `NetworkListener`、`NetworkSession` | `spec/0001`-`0003` + `spec/0007` + `spec/0008` |

联合 consumer 必须证明：

1. 相同的 `IPAddress`、`IPEndpoint`、Provider identity、operation options、error info、`NetworkHeaders`、`NetworkMessage` 只有一个核心包公开定义/导出路径；扩展包不得复制类型。
2. 四包可同时安装，无 export/header/CMake symbol 冲突；package 依赖只按值/初始化组合。
3. 一个包的 resource 不能传给另一包；TypeScript 类型、C++ 编译和 runtime negative test 三层都拒绝。
4. active API 只含 TS/WASM 与 C++/Native；不存在 Node/PHP/Java/Python 生成或 package 声明。
5. provider/actual placement/capability 在成功和 unsupported 结果中可观察，第三方库路径/编号不外泄。
6. registry `familyValueBindings` 的 `wireShapeDigest` 与 API spec 一致；各物理 IDL/C header 不跨 unit include/call，extension public SDK 映射到核心包唯一逻辑类型且不产生重复声明。

## testMatrix [测试矩阵]

### platformArchitecture [平台/架构]

| 平台 | Native/C++ | TS/WASM | Standard Web/Gateway | receipt |
|---|---|---|---|---|
| Windows x64 | 必跑 | 必跑 | Chromium 路径必跑 | 独立 SHA-256 receipt |
| Linux x64 | 必跑 | 必跑 | Chromium 路径必跑 | 独立 SHA-256 receipt |
| Linux ARM64 | 必跑；无 runner 则 blocked | 必跑 | 可复用 Web runner但 receipt 分离 | 独立 SHA-256 receipt |
| macOS x64 | 必跑；无 runner 则 blocked | 必跑 | WebKit 路径必跑 | 独立 SHA-256 receipt |
| macOS ARM64 | 必跑；无 runner 则 blocked | 必跑 | WebKit 路径必跑 | 独立 SHA-256 receipt |

任何模拟/交叉编译只能证明 build，不得替代目标平台运行 receipt。Browser matrix 还应覆盖项目当前接受的 Firefox/Chromium/WebKit 最小集合；若当前 CI 定义更严格，从当前 SSOT。

### capabilityScenarios [能力联合场景]

| 场景 | Native | Browser direct | Browser Gateway |
|---|---|---|---|
| capability/provider diagnostics | 是 | 是 | 是 |
| DNS/TCP/UDP client | 是 | raw unsupported | WebTransport/WebSocket 受控路径 |
| HTTP client | libcurl | Fetch/Streams | 策略要求时可走 Gateway |
| WebSocket client | libcurl | browser WebSocket | 受控 tunnel |
| TCP/HTTP/WebSocket server local | 是 | stable unsupported | 不适用 |
| server gateway/auto | 是 | 是 | remote listener，actual placement 可观察 |
| Zero Trust negatives | 客户端权限 | client capability | auth/allowlist/DNS/address/quota/audit 全套 |

### packageConsumerMatrix [包消费矩阵]

| consumer | 允许输入 | 禁止输入 | 必须产物 |
|---|---|---|---|
| TypeScript | 四个 tgz、公开 runtime dependency | workspace/sibling/source/Junction | browser bundle + real scenario receipts |
| C++ | 四包公开 headers/CMake/native libs | Core/C API source 直编、私有 include | 独立 EXE + dynamic/static dependency inventory |

### unitLibraryExecutableClosure [七 unit 库/SDK/EXE 闭包]

本卡必须按 [`network V2 Core、库、SDK 与 EXE 交付契约`](../spec/0002-network-v2-library-sdk-executable-contract.md) readback 七个 unit，不能只检查四个组合 package：

| unit 集合 | 必需 library/SDK | 必需 developer runtime |
|---|---|---|
| capability/DNS/TCP/UDP | 每 unit 的 shared/static/Generator C++ façade/WASM + `ofsl_network_static`/package | 四个 `ofsl_network_{capability,dns,tcp,udp}_example[.exe] --ci-json` 与四组 TS/WASM case |
| HTTP | `ofsl_network_http`、`ofsl_network_http_static`、Generator C++ façade、WASM + HTTP package | `ofsl_network_http_example[.exe] --ci-json` + TS/WASM case |
| WebSocket | `ofsl_network_websocket`、`ofsl_network_websocket_static`、Generator C++ façade、WASM + WebSocket package | `ofsl_network_websocket_example[.exe] --ci-json` + TS/WASM case |
| Server | `ofsl_network_server`、`ofsl_network_server_static`、Generator C++ façade、WASM + Server package | `ofsl_network_server_example[.exe] --ci-json` + TS/WASM/Gateway case |
| family | 四包 aggregate CMake target 和 exact dependency closure | `ofsl_network_family_example[.exe] --ci-json` + 四包联合 TS consumer |

逐 unit EXE 是开发者可复制的 public-only 示例，也是验收叶子；family EXE 只证明四包共存，不能替代任何叶子。所有 compile/link inventory 的 Core/C API glue/SDK wrapper source 命中必须为 0。

## commandProfile [固定联合消费、全量、候选与 readback 命令]
> 要求：所有命令在主控唯一集成 worktree 内顺序执行；前一阶段稳定后才运行下一阶段，避免重复全量门禁。

| 阶段 | 固定命令 | 通过标准 |
|---|---|---|
| API/package RED→GREEN | `node --test tests/modules/network/integration.test.mjs` | `NET-PARITY-*`、`NET-PKG-*`、Gateway binding 和 negative fixtures exit 0 |
| 四 profile | `npm run build:profiles -- --profile network --release-version 2.6.0`; 同样依次执行 `network_http`、`network_websocket`、`network_server` | 四包同 source HEAD/version；extension exact 依赖 core `2.6.0` |
| 逐 unit + 联合 consumer | 从leaf artifacts直接运行七个capability EXE/TS case；`node scripts/examples/network-v2/run-family-consumers.mjs -- --ci-json` | 不调用或改写leaf runner；七个逐unit EXE/TS case全readback，TS同时import四tgz，family EXE同时链接四target，implementation source hits=0 |
| 全量门禁 | `npm run ci`; `npm run audit` | 仅在 focused/matrix 稳定后各运行一次，exit 0 |
| family candidate | `npm run build:all -- -- --version 2.6.0 --module network`; `npm run build:release-manifest -- 2.6.0 --module=network`; `npm run check:release -- 2.6.0 --module=network` | `0002` 已使 runner registry-driven；exact artifact set/manifest/release gate exit 0 |
| final readback | `reports/network/2.6.0/network-family-receipt.json` | gate在clean `S_family`运行、receipt只归档到后续`F_family`；`foundationSourceHead=S0`、Gateway SHA/protocol一致、required matrix无skip、只读SHA-256 readback |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### batchA [Batch A：不可变基线与 receipt readback]

- [ ] 记录集成 HEAD、`git status --short`、changed paths、tool versions、runner matrix、两份Foundation、六份功能leaf与transport aggregate canonical JSON/SHA-256；核对spec digests一致、所有`foundationSourceHead=S0`，但不得要求各leaf `sourceHead`相同。
- [ ] 确认功能/API/package artifact digest 与 receipts 完全一致；任一 stale/缺失立即停止。
- [ ] 冻结本轮写集和唯一 collector；从此功能代码只读。

### batchB [Batch B：API/package 联合 RED→GREEN]

- [ ] 先运行四包同时安装、共同类型单一导出、禁止跨 resource、禁止 frozen target 的 negative fixtures。
- [ ] 校验 `familyValueBindings`、七个物理 IDL/C header 的隔离性，以及 TS/C++ 中扩展包对核心逻辑类型的唯一导入/身份一致性。
- [ ] 只读确认四个 staged profile 已由 `0002` 注册且可显式构建；不得修改 registry 或加入 network-specific runner。
- [ ] 构建/pack/materialize 四个 profile，逐 unit 校验 shared/static/Generator C++ façade/WASM、wrapper object同库、版本 `2.6.0`、exact file set、exports、headers、CMake 与 manifest；出现任何公开 `_cpp_sdk_static` 即失败。

目标命令必须以当前 package scripts/readback 为准，预期公共形态为：

```powershell
npm run build:profiles -- --profile network --release-version 2.6.0
npm run build:profiles -- --profile network_http --release-version 2.6.0
npm run build:profiles -- --profile network_websocket --release-version 2.6.0
npm run build:profiles -- --profile network_server --release-version 2.6.0
```

若 `0002` 没有让这些命令通过 generic registry 自然工作，视为 foundation 缺陷，退回 `0002`，不得在本卡增加专用脚本。

### batchC [Batch C：真实集成消费者]

- [ ] 不调用leaf runner，直接从受管artifact逐个运行七个package-first TS/WASM case与七个`ofsl_network_<unit>_example[.exe] --ci-json`，再运行联合TS consumer。
- [ ] `ofsl_network_family_example[.exe]` 同时链接四包 canonical target 并跑等价能力；不得编译 SDK/Core/C API/glue/wrapper source，compile inventory 必须证明公开 target/artifact 名无 `_cpp_sdk`。
- [ ] 检查消费者依赖图、文件访问、source map、CMake cache、绝对路径，证明无 workspace/sibling/Junction 泄漏。

### batchD [Batch D：跨平台/跨语言/安全矩阵]

- [ ] 各 OS/arch 从同一 canonical artifact set 执行，receipt 绑定 artifact digest、source HEAD、toolchain、platform、exit code。
- [ ] C++ Core 与 TS/WASM 同向量对比可观察结果；Provider-specific detail 只能出现在允许字段。
- [ ] Gateway P0 security suite、Browser real runtime/UI/network trace、资源泄漏/并发/长稳 smoke 通过。

### batchE [Batch E：单次全量门禁与候选]

- [ ] 仅在 A-D 稳定后运行一次 `npm run ci`、`npm run audit` 与当前 release gate。
- [ ] 使用 `commandProfile` 的 registry-driven family runner 创建新的 successor candidate 和 release manifest；禁止手写第二 manifest。
- [ ] 对 manifest、artifact exact set、receipts 做纯 readback；HEAD/dirty set/collector/artifact 任一变化即作废并创建新 candidate。
- [ ] required matrix全部通过后形成clean `S_family`；只在后续archive `F_family`归档`NETWORK_FAMILY_GREEN`和本地candidate receipt，`F_family`只读验证且禁止重绑；push/tag/publish/release另行授权。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| Gate | 退出条件 | 失败去向 |
|---|---|---|
| I0 receipts | 两份Foundation、六功能leaf、transport aggregate与artifacts谱系新鲜一致 | 对应责任Lane/主控 |
| I1 package/API | 四包联合安装、API snapshot、generic profile GREEN | `0002` 或对应功能卡 |
| I2 real consumers | TS/C++ 无源码泄漏并完成真实场景 | 对应 package 版本卡 |
| I3 cross-platform | 五个平台/Browser/Gateway receipts 齐全 | 环境 blocked 或对应 Provider 卡 |
| I4 candidate | full/audit/release/readback 全绿 | 新建 candidate，不重试旧 manifest |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 处理 |
|---|---|
| receipt 拼接掩盖不同 source | 不要求leaf sourceHead相同；要求每份leaf独立S/F闭包、相同foundationSourceHead=S0、spec digest一致，aggregate精确引用path+SHA-256 |
| 集成卡顺手修生产代码 | 绝对禁止；最小 repro 退回 owner，之后相关证据重建 |
| 只构建未在目标平台运行 | build 与 runtime receipt 分层，缺 runtime 标 blocked |
| Gateway 测试使用真实公网/凭据 | 使用受控本地/CI fixture 和 secret provider，占位符入库、凭据不落盘 |
| full CI 重复消耗 | focused 稳定后只执行一次全量；失败先定向修复再重新定义候选批次 |
| candidate 路径/runner 漂移 | 执行前从当前 package/runner SSOT 解析，不沿用历史命令或手写 manifest |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/network-api-integration: partial: 当前dirty checkout已通过四包 API、共同类型、resource 隔离及617项Generator产物一致性验证，仍待clean source receipt绑定; type=code; files=tests/modules/network/integration.test.mjs,tests/modules/network/integration; tests=tests/modules/network/integration.test.mjs
- feature/network-cross-platform-matrix: partial: Windows x64、Ubuntu x64及Chromium/Firefox/WebKit真实运行已通过，Linux ARM64与macOS x64/ARM64 receipts仍阻塞; type=code; files=reports/network/2.6.0; tests=tests/modules/network/integration
- feature/network-dual-consumers: partial: 七组package-first TS/WASM与C++叶子、四包联合consumer和family EXE均已本地通过，仍待clean S_family/F_family readback; type=code; files=examples/network-v2/packages,examples/network-v2/integration,scripts/examples/network-v2/run-family-consumers.mjs; tests=scripts/examples/network-v2/run-family-consumers.mjs
- feature/network-successor-candidate: pending: 创建一个 canonical 2.6.0 successor candidate 并纯 readback; type=doc; files=reports/network/2.6.0; tests=reports/network/2.6.0

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/integration-readonly-production: 本卡不得修改功能/API/Core/Provider/package source，缺陷必须退回 owner; bind=feature/network-api-integration,feature/network-cross-platform-matrix
- policy/integration-source-lineage: leaf receipts可绑定各自clean sourceHead，但必须共享foundationSourceHead=`S0`和spec digests；transport/family aggregate精确引用input path+SHA-256且不得调用leaf runner; bind=feature/network-cross-platform-matrix,feature/network-successor-candidate,feature/network-dual-consumers
- policy/integration-real-platform: 交叉编译/模拟不得替代目标 OS/arch/browser runtime receipt; bind=feature/network-cross-platform-matrix
- policy/integration-public-consumers: TS/C++ consumer 只消费 packed/public artifacts 且无 workspace/source 泄漏; bind=feature/network-dual-consumers
- policy/integration-unit-library-closure: 七个unit必须逐个具备shared/static/Generator C++ façade/WASM与artifact digest，wrapper object必须并入C/C++共用库且公开名不得含`_cpp_sdk`，四包存在不得掩盖空壳unit; bind=feature/network-api-integration,feature/network-dual-consumers
- policy/integration-unit-exe-closure: 七个逐unit EXE/TS-WASM case必须全部通过，family EXE不得替代叶子; bind=feature/network-dual-consumers,feature/network-cross-platform-matrix
- policy/integration-value-binding-closure: familyValueBindings必须覆盖全部consumer unit且wireShapeDigest一致，物理ABI不得跨unit依赖，public SDK不得重复逻辑类型; bind=feature/network-api-integration,feature/network-dual-consumers
- policy/integration-single-candidate: 只允许 canonical runner 创建一个新 candidate，失效后新建而非覆盖重试; bind=feature/network-successor-candidate
- policy/integration-claim-ceiling: 通过只代表 NETWORK_FAMILY_GREEN/本地 candidate accepted，不代表 release/publish/push; bind=feature/network-successor-candidate
- policy/integration-source-archive-topology: family技术证据绑定clean `S_family`，receipt只在后续`F_family`归档，F只读验证且foundationSourceHead固定为`S0`; bind=feature/network-successor-candidate

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/network-v2-6-local-integration: blocked: 当前dirty checkout已通过66项Network串行模块测试、ci:fast 16/16、七lane package-first TS/WASM与C++ consumers、四target family EXE、四profile Native/WASM/pack/materialize、Windows Native、Ubuntu x64 Native及Chromium/Firefox/WebKit browser matrix；family EXE compile inventory仅含公开consumer main.cpp且implementation source hits=0；Linux ARM64/macOS矩阵、clean S_family/F_family、leaf/aggregate receipts和successor candidate仍未闭合，changed-set audit另受两项窄范围治理例外阻塞，不得签发NETWORK_FAMILY_GREEN; covers=policy/integration-source-lineage,policy/integration-real-platform,policy/integration-public-consumers,policy/integration-unit-library-closure,policy/integration-unit-exe-closure,policy/integration-single-candidate,policy/integration-claim-ceiling,policy/integration-source-archive-topology; reviewed=Codex; datetime=2026-09-01T09:09:36+08:00
- test/network-v2-6-plan: pending: 两份Foundation、六功能leaf、transport aggregate、七capability EXE+family EXE、S_family-F_family与claim ceiling已定义，仍待RFC/Foundation和文档审计; covers=policy/integration-readonly-production,policy/integration-source-lineage,policy/integration-real-platform,policy/integration-public-consumers,policy/integration-unit-library-closure,policy/integration-unit-exe-closure,policy/integration-single-candidate,policy/integration-claim-ceiling,policy/integration-source-archive-topology; reviewed=pending; datetime=2026-08-31T00:00:00+08:00
- test/network-v2-6-technical: blocked: Foundation/功能/aggregate receipts、跨平台矩阵、联合consumers和successor candidate均不存在; covers=policy/integration-source-lineage,policy/integration-real-platform,policy/integration-public-consumers,policy/integration-single-candidate; reviewed=pending; datetime=2026-08-30T17:56:01+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

`local-integration-passed/formal-evidence-blocked`。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

本卡保持 `2.6.0` 历史只读边界，不再作为当前 Provider 迁移或平台矩阵 SSOT；后续执行与声明范围转交 `0008` 的 `2.7.0` 收窄验收，不回写本卡历史 receipt。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

本卡记录的 `2.6.0` Windows/Ubuntu x64与三浏览器证据仍是历史事实，但其五平台/clean谱系缺口不再约束维护者已收窄的 `2.7.0` 本地 x86 候选。Native Provider 新实现、重新构建的 receipts、供应链和审计结论只记录在 `0008` 与 `reports/network/2.7.0/**`；本卡不据此改写旧 acceptanceRecords 或签发 `2.6.0` 候选。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.7 | 2026-09-03 | 将2.6.0卡冻结为历史证据，当前Provider迁移、收窄x86矩阵与候选声明统一路由到0008，未回写旧receipt。
- 1.6 | 2026-09-01 | 记录四profile完整构建、四target family EXE、Windows npm参数兼容、ci:fast与三浏览器复验；收窄剩余阻塞为目标OS/arch、clean receipts/candidate及两项治理例外。
- 1.5 | 2026-09-01 | 记录 Firefox 沙箱外真实通过并闭合三浏览器矩阵；保留目标 OS/arch、family EXE、receipts 与候选缺口。
- 1.4 | 2026-09-01 | 记录七lane本地集成、Windows/Ubuntu x64与Chromium/WebKit证据，并明确Firefox、Linux ARM64、macOS、family EXE和受管receipt仍阻塞Family GREEN。
- 1.3 | 2026-08-31 | 修正receipt数量与来源语义：保留各leaf独立sourceHead、固定foundationSourceHead=S0，family aggregate只读replay，并以`S_family→F_family`归档七capability EXE+family EXE证据。
- 1.2 | 2026-08-30 | 将完整语言声明、精确 C ABI、同名 headers、统一 C/C++ target 和七个叶子/全族 EXE 对账纳入唯一集成 readback。
- 1.1 | 2026-08-30 | 将统一API权威改回companion spec，并增加七unit独立库/SDK、七个叶子EXE/TS case与family EXE的不可替代验收。
- 1.0 | 2026-08-30 | 建立 V2.6 全族集成卡，定义四包联合 API、跨平台矩阵、真实 consumers、单次 full gate 和单一 successor candidate。
