---
id: ofsl-network-v2-delivery-master-plan
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: network
version: "2.8"
datetime: "2026-11-27T07:10:00+08:00"
---

# title [OFSL V2 network 能力家族并行交付、Provider 迁移与激活总控方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本计划把 network 能力拆为互斥写集的独立版本方案，统一 API、Provider、跨平台、测试和验收边界；它是交付路由，不替代架构 SSOT、RFC 或各版本方案。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级规范与已接受决策 |
| `overview` | V2 基线、目标、范围和非目标 |
| `scope` | 权威来源与总体写入范围 |
| `versionRoute` | 独立版本、依赖、写集与并行规则 |
| `apiGovernance` | API 一致性、命名冻结和 Provider 边界 |
| `deliveryLoop` | 每个版本的开发、测试、验收和集成闭环 |
| `handoffPrompts` | 多对话启动顺序与可复制交接模板 |
| `implementationPlan` | 总控闸门与交接方式 |
| `timeline` | 里程碑与可并行窗口 |
| `risks` | 阻塞、风险和暂停条件 |
| `featureList` | 受管功能条目 |
| `structuredRules` | 可审计硬约束 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前真实状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[network 模块总览执行卡](../../development/modules/network/index.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

把原来的单体 network 计划拆为可分别交给多个 AI 对话的版本卡。每张卡必须有明确 API、独占写集、测试矩阵、验收证据和集成入口，主控对话只负责公共契约冻结、交叉审查和最终集成。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前 OFSL 已进入 V2：active Generator target 只有 `ts`、`cpp_sdk`，C ABI / Native / WASM 为 always-emit，JavaScript 从 TypeScript 派生；Node/PHP/Java/Python 已 frozen。当前仓库已有一个 `2.0.0` `FINAL_GREEN` predecessor candidate，但 network 尚未进入 `modules.json`、DSL、Core、Provider、package 或 matrix，不能把 V2 基线写成 network 已交付。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

维护总控方案的主对话、分别实施 network 子版本的开发对话、独立测试/验收对话和最终集成者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

**范围**：network capability、DNS、TCP、UDP、HTTP、WebSocket、server、Native Provider、Standard Web Gateway、七个物理 unit 的独立库/SDK、四个公开包及跨平台验收。

**非目标**：业务协议、代理产品、负载均衡策略、业务鉴权、ORM、缓存、跨 unit handle、冻结语言 target、正式发布/push。TLS、事件循环和 HTTP/server 库只作为 Provider 实现依赖，不形成第二套 Core 或公开第三方 API。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### authoritySources [权威来源]

| 文档 | 本计划采用的约束 |
|---|---|
| `OFSL-Architecture.md` / `OFSL-Core.md` | H1-H5、P1-P15、V2 public metadata、资源和 C ABI |
| `SPEC-Modules.md` / `SPEC-Runtime-PAL.md` / `SPEC-SDK.md` | network、Provider、active target、SDK/package 边界 |
| `RFC-0007` / `RFC-0008` | 统一 Provider/Gateway、四包七 unit、server placement |
| V2 public spec `0001` / name governance `0003` | owner/subject/verb、simple façade/resource、封闭 verb registry |
| `docs/network/spec/0001-network-v2-api-contract.md` | network 字段级 public API、Provider、package、receipt 唯一 SSOT |
| `docs/network/spec/0002-network-v2-library-sdk-executable-contract.md` | 七 unit Core owner、统一 C/C++ 库、四包与逐 unit EXE/TS 示例唯一交付 SSOT |
| `docs/network/spec/0003-network-v2-async-resource-byte-contract.md` | unit-local operation、destroy/RAII/dispose 和 raw bytes 唯一机制 SSOT |
| `docs/network/spec/0004-network-v2-capability-transport-sdk-contract.md` | Network/DNS/TCP/UDP 的 C ABI、C++、TS 与完整示例投影 |
| `docs/network/spec/0005-network-v2-http-sdk-contract.md` | HTTP/HTTPExchange 的 C ABI、C++、TS 与完整示例投影 |
| `docs/network/spec/0006-network-v2-websocket-sdk-contract.md` | WebSocket 的 C ABI、C++、TS 与完整示例投影 |
| `docs/network/spec/0007-network-v2-server-gateway-sdk-contract.md` | Server/listener/session 与 Gateway 非公开边界投影 |
| `docs/network/spec/0008-network-v2-example-test-vector-contract.md` | package-first、source-free、EXE、fixture、向量与分层 GREEN SSOT |

预计写入 `docs/network/plan/0001`-`0008` 及必要的 development/root 路由；后续实现写集由主控 Foundation/Integration、六个历史功能 Lane 与 `0008` Provider 迁移 Lane 分配。冲突时按 SSOT 与当前 checkout 处理，不覆盖 RFC 或历史 candidate。

## versionRoute [版本路由]

### versionSplit [版本拆分]

后续模块闭环实施见 [0010 模块闭环与公共运行时修复方案](0010-network-production-capability-expansion-plan.md)。G0已分配`2.8.0`并冻结required集合及独占写集，正在实施共享runtime、keep-alive、权限职责和消费者版本参数化；尚未取得完整运行验收。本地HTTPS仍必做，resolver/trust公共面及CivetWeb Mbed TLS内存加载适配见待批准RFC-0022；其阻塞不停止独立A批。增强按低工作量门，Server HTTP2不接入或试验。不重签历史`2.7.0` receipt，具体版本和验收仍以`0010`为准。

| 方案 | 目标版本 | 独立闭环 | 开发前置 | GREEN/包验收前置 | 是否可并行 |
|---|---:|---|---|---|---|
| `0002-network-v2-1-shared-contract-provider-plan.md` | `2.1.0` | API 冻结、verb RFC、组合 registry、`network_capability`、通用 Provider 基座 | V2 predecessor 只读确认 | API owner/RFC 审核 + capability real library/EXE | 否；主控先完成两份 Foundation receipts |
| `0003-network-v2-2-core-transport-plan.md` | `2.2.0` | DNS、TCP、UDP 三个独立 Lane + 主控核心包聚合 | `API_FREEZE_GREEN` + `NETWORK_FOUNDATION_GREEN` | 三份 leaf receipts + exact capability artifact | DNS/TCP/UDP 三 Lane 可并行；聚合由主控串行 |
| `0004-network-v2-3-http-plan.md` | `2.3.0` | HTTP client + `@openfsn/ofsl-network-http` | 两份 foundation receipt | 再加 `NETWORK_TRANSPORT_GREEN` 的 `@openfsn/ofsl-network@2.2.0` artifact | 是；package 阶段等待核心包 |
| `0005-network-v2-4-websocket-plan.md` | `2.4.0` | WebSocket + `@openfsn/ofsl-network-websocket` | 两份 foundation receipt | 再加 `NETWORK_TRANSPORT_GREEN` 的 `@openfsn/ofsl-network@2.2.0` artifact | 是；package 阶段等待核心包 |
| `0006-network-v2-5-server-gateway-plan.md` | `2.5.0` | server + Gateway + `@openfsn/ofsl-network-server` | 两份 foundation receipt | 再加 `NETWORK_TRANSPORT_GREEN` 的 `@openfsn/ofsl-network@2.2.0` artifact | 是；package 阶段等待核心包 |
| `0007-network-v2-6-family-integration-plan.md` | `2.6.0` | 四包 fresh consumers、七 capability EXE + family EXE、跨平台/跨语言矩阵、单一候选 | 六个功能 leaf receipts + transport aggregate accepted | 同开发前置 + required platform 无 skip | 否；只做集成与候选收口 |
| `0008-network-v2-7-native-provider-migration-plan.md` | `2.7.0` | 复用既定公开 API，以 libuv/libcurl/CivetWeb 替换 Native 自实现并补基础静态网站 | `2.6.0` 本机实现基线 + 依赖 inventory + CivetWeb compatibility spike | 新 Provider receipts、公开 API compat、五平台真实运行与 clean S/F | 否；Native Provider/Core/CMake 共享写集由单一 owner 顺序完成 |

这里的版本是顺序集成版本，不授权提前发布。功能 Lane 只有在两份 Foundation receipts 都完成 canonical readback 后才能并行开发；HTTP/WebSocket/Server-Gateway 可以先完成 contract/Core/provider focused GREEN，但 packed extension consumer 和最终 receipt 必须等待主控根据 DNS/TCP/UDP 三份 leaf receipts 生成的 exact 核心包 artifact。共享版本号、聚合 package、canonical vector manifest 和 receipt collector 始终由主控独占。

### parallelWriteLanes [并行写集]

| Lane | 唯一写入所有者 | 精确路径前缀 | 禁止触碰 |
|---|---|---|---|
| 主控 Foundation | `0002` | RFC/spec、registry/schema、generic tooling、`network_capability` DSL/Core/C API/PAL/生成面、Provider 基座、foundation/delivery tests、capability example、collector、`reports/network/2.1.0/**` | DNS/TCP/UDP/HTTP/WebSocket/server/Gateway 功能语义 |
| N-DNS | `0003` DNS Lane | `network_dns` DSL/Core/C API/PAL/生成面、`dns.test.mjs`、`vectors/dns/**`、DNS example/runner、`reports/network/2.2.0/dns/**` | capability、聚合包、canonical vectors、其他 unit、collector |
| N-TCP | `0003` TCP Lane | `network_tcp` DSL/Core/C API/PAL/生成面、`tcp.test.mjs`、`vectors/tcp/**`、TCP example/runner、`reports/network/2.2.0/tcp/**` | capability、聚合包、canonical vectors、其他 unit、collector |
| N-UDP | `0003` UDP Lane | `network_udp` DSL/Core/C API/PAL/生成面、`udp.test.mjs`、`vectors/udp/**`、UDP example/runner、`reports/network/2.2.0/udp/**` | capability、聚合包、canonical vectors、其他 unit、collector |
| N-HTTP | `0004` | HTTP DSL/Core/PAL/生成面、HTTP tests/example/runner、`reports/network/2.3.0/**` | registry、其他 network unit、手写 public SDK package |
| N-WS | `0005` | WebSocket DSL/Core/PAL/生成面、WebSocket tests/example/runner、`reports/network/2.4.0/**` | registry、其他 network unit、手写 public SDK package |
| N-SERVER | `0006` | Server DSL/Core/PAL/生成面、`packages/ofsl-network-gateway/**` infrastructure、server tests/example/runner、`reports/network/2.5.0/**` | registry、client unit、手写 server public SDK package |
| 主控 Core/Family Integration | `0003` 聚合 + `0007` | 核心 package/CMake aggregate、canonical vector manifest、transport/family aggregate receipts、integration tests、七 capability EXE + family EXE、`reports/network/2.6.0/**` | 已验收 leaf source、registry、历史 candidate |
| Native Provider Migration | `0008` | `cpp/pal/network/**`、受影响 Core 内部协作、third-party/CMake/build plan、Provider tests/examples、`reports/network/2.7.0/**` | 公开 API/旧 receipt、Standard Web Provider、历史 `2.2`-`2.6` 证据 |

六个功能 Lane 必须各自在独立 Git worktree/branch 中运行；每个 worktree 只使用语义化专属 `temp/network-v2/<dns|tcp|udp|http|websocket|server>/**` 与 `build/network-v2/<...>/**`，不得并发写共享 `dist/_artifacts/**`、根 `package.json`、canonical vector manifest 或锁文件。主控集成只能在六个功能写入窗口关闭后进入唯一 checkout，按 receipt 谱系逐个整合。任一实际路径或 dirty set 发生重叠时立即暂停，由主控重新分配；不得靠复制、临时兼容层或手工覆盖掩盖冲突。

### worktreeIdentities [固定分支与起始点]

表内 `{a,b}` 只表示封闭路径枚举，不是授权 shell glob。并行对话使用固定分支/worktree 身份：

| Lane | 建议分支 | 起始点 | 并发规则 |
|---|---|---|---|
| 主控 Foundation | `codex/network-v2-1-foundation` | 当前受控 V2 predecessor HEAD | 形成 clean `S0`，receipt 归档在后续 `F0`，全链 `foundationSourceHead=S0` |
| N-DNS | `codex/network-v2-dns` | 含 `F0` 的共同基线 | 可与其余五个功能 Lane 并行 |
| N-TCP | `codex/network-v2-tcp` | 含 `F0` 的共同基线 | 可与其余五个功能 Lane 并行 |
| N-UDP | `codex/network-v2-udp` | 含 `F0` 的共同基线 | 可与其余五个功能 Lane 并行 |
| N-HTTP | `codex/network-v2-http` | 含 `F0` 的共同基线 | 可先完成代码/focused；包验收等待 transport artifact |
| N-WS | `codex/network-v2-websocket` | 含 `F0` 的共同基线 | 可先完成代码/focused；包验收等待 transport artifact |
| N-SERVER | `codex/network-v2-server-gateway` | 含 `F0` 的共同基线 | 可先完成代码/focused；包验收等待 transport artifact |
| 主控 Integration | `codex/network-v2-6-integration` | 主控整合六个 leaf archive 后的唯一 HEAD | 禁止与任何功能写入并发 |

若用户不使用 Git worktree，则六个功能 Lane 必须顺序执行。计划中的分支名不授权 push；本地 commit 仅由主控按验收拓扑执行。

### sourceArchiveTopology [Foundation 谱系与 S/F 提交拓扑]

1. Foundation 技术源码形成 clean commit `S0`；所有 Foundation gates 在 `S0` 上运行，`API_FREEZE_GREEN` 与 `NETWORK_FOUNDATION_GREEN` 只写入后续 archive commit `F0`。
2. 每个功能 Lane 形成自己的 clean source commit `S_i`，再由后续 `F_i` 仅归档该 Lane receipt/受管报告；receipt 使用 `sourceHead=S_i`、`foundationSourceHead=S0`。
3. transport/family aggregate 各自使用新的集成 source `S_i` 与 archive `F_i`，但 `foundationSourceHead` 永久保持 `S0`；aggregate 只 readback leaf receipts，不重新调用 leaf runner。
4. `S_i→F_i` 只能命中计划声明的 archive 白名单，`F_i` 上只运行只读 verifier；receipt 不记录 `F_i` 自身 SHA，任何字段不得通过重写绑定 archive HEAD。

### packageContractUnits [统一包与 contract unit]

| 公开包 | contract unit | 公开 owner | 说明 |
|---|---|---|---|
| `@openfsn/ofsl-network` | `network_capability`、`network_dns`、`network_tcp`、`network_udp` | `Network`、`DNS`、`TCP`、`UDP` | 核心包，资源为 `TCPSocket`、`UDPSocket` |
| `@openfsn/ofsl-network-http` | `network_http` | `HTTP` | HTTP client 扩展 |
| `@openfsn/ofsl-network-websocket` | `network_websocket` | `WebSocket` | WebSocket 扩展 |
| `@openfsn/ofsl-network-server` | `network_server` | `Server` | listener/server 扩展，placement 可观察；Gateway 不另出公开 API |

## apiGovernance [API 治理]

### apiFreezeRules [API 冻结规则]

1. `0002` 必须先冻结公共类型、错误、权限、Provider 选择、命名和资源生命周期；字段级 SSOT 是 [`API 契约`](../spec/0001-network-v2-api-contract.md)，Core/库/SDK/EXE SSOT 是 [`交付契约`](../spec/0002-network-v2-library-sdk-executable-contract.md)。共享逻辑值由 `network_capability` unit 唯一公开导出，其他对话不得复制 public 定义。
2. 每张功能卡的 `publicApi` 小节是实现路由摘要；若与 companion spec 冲突，以 companion spec 为准并停止实现、发起 API change request，不得自行选择一版。
3. 每个声明必须明确 `owner`、`subject`、`verb`、参数、返回、resource、权限、provider mode、错误和测试向量。
4. `v2-public-surface.json` 当前没有 `resolve`、`connect`、`bind`、`listen`、`accept`。这些名字比 `get/open/read` 的强行代称更自然，因此必须先以 add-only RFC/registry 变更获批；未获批前所有功能代码保持 RED/blocked。
5. `NetworkRuntime` 不得作为公开 resource。capability/provider 信息是只读值；每个 unit 的 socket、stream、listener、exchange 只属于本 unit 和本 WASM instance。
6. 公开方法在 TypeScript 与 C++ SDK 中保持同一概念模型；同步 C++ 可用阻塞包装，但错误、取消、超时和资源生命周期必须等价。
7. canonical DSL 禁止 `import`，RFC-0008 也未批准共享 IDL import；因此每个 consumer unit 只能按 registry `familyValueBindings` 定义非公开 `*Wire` 物理类型，Generator 在 public SDK 层映射为核心包逻辑类型。DSL import、跨 unit C header/C ABI 调用或扩展包重复 public export 必须 fail-fast。

### sharedPublicTypes [统一公共类型]

| 类型 | 固定语义 |
|---|---|
| `IPAddress` / `IPEndpoint` | literal IP + port；DNS hostname 与 socket endpoint 分离，不把 URL 混入 socket |
| `NetworkOperationOptions` | `timeoutMs?: u32; provider?: NetworkProviderMode`；不引入跨 unit cancel token/id |
| `NetworkProviderMode` | `auto | native | browser | host_bridge | direct | webtransport_gateway | websocket_gateway`；不暴露第三方库名 |
| `NetworkPlacement` | `local | gateway | auto`；只用于 server，结果必须回报 resolved placement |
| `NetworkErrorInfo` | 稳定 OFSL error code + operation + retryable + provider + 可脱敏 detail |
| `NetworkBytes` | 仅顶层 raw bytes；TS=`Uint8Array`；metadata 使用 UTF-8 JSON，payload 禁止 JSON/Base64 |
| `NetworkHeaders` | 有序 `{name,value}[]`，由核心包唯一导出；HTTP/WebSocket/server 不复制 header 类型 |
| `NetworkMessage` | tagged text/binary payload，由核心包唯一导出；WebSocket client/server 共用值语义 |

完整字段、默认值、错误映射和测试向量由 [`network V2 公共 API 与并行开发契约`](../spec/0001-network-v2-api-contract.md) 冻结；功能卡不得自行扩展同名类型。

## deliveryLoop [闭环模板]

每张版本卡必须完整执行以下闭环，缺一项不得标记 accepted：

| 阶段 | 必须产物 | 最低证据 |
|---|---|---|
| 开发 RED | DSL/API fixture、Provider contract fixture、失败向量 | 目标行为在生产代码前真实失败 |
| Core freeze/GREEN | companion spec 指定的 Core class/file owner + Provider boundary | 单一 Core，无平台/第三方类型外泄，无第二语义 owner |
| 库/SDK GREEN | DSL → IR/IDL → Generator → C ABI/Core → shared/static/C++ façade/WASM | generated C++ wrapper object 并入 C/C++ 共用 `ofsl_<unit>[_static]`，无公开 `_cpp_sdk_static`，artifact digest 闭合 |
| 单元测试 | 正常、边界、超时、取消、错误、资源关闭 | C++ Core 与 TS/WASM 同向量 |
| 组件集成 | unit + Provider + SDK/package | Native 与 Standard Web/Gateway 路径各有真实运行证据 |
| 独立验收 | package-first TS/WASM + source-free C++ EXE、公开 import/header、无 sibling/source 泄漏 | 七个 unit EXE/case 逐个 `--ci-json` PASS，implementation source hits=0 |
| 版本集成 | 与上一 accepted version 合并，回归前序 API | 前序 matrix 不回退，版本 receipt 可读回 |

功能卡只运行 companion spec `commandProfiles` 中自己的 focused gate；全量 `npm run ci`、全族 matrix、四包联合 consumer 和候选 readback 只在 `0007` 的唯一集成 worktree 运行一次。

## handoffPrompts [并行对话交接模板]

### launchOrder [启动顺序]

1. 先只由主控执行 `0002`；拿到 `API_FREEZE_GREEN` 和 `NETWORK_FOUNDATION_GREEN` 前，其他对话只能读计划、不能写 production code。
2. 两个 receipt readback 通过后，创建 DNS/TCP/UDP/HTTP/WebSocket/Server-Gateway 六个互斥功能 Lane；`0003` 同一计划内的 DNS/TCP/UDP 必须使用三个独立写集和 receipt。
3. DNS/TCP/UDP leaf receipts 完成后，由主控生成 transport aggregate/exact 核心包；扩展 Lane 再闭合 package receipt。
4. 六个功能 leaf receipts 与 transport aggregate 均通过后，关闭功能写入窗口，再由主控执行唯一 `0007` 集成。

### copyablePrompt [可复制提示词]

```text
在 <repo-root> 执行 OFSL network V2 版本方案。
唯一执行入口：docs/network/plan/0008-network-v2-7-native-provider-migration-plan.md；先只读回查 0002-0007 的公开契约、本机功能历史与 stale receipt 边界，不回写历史验收。
先读取 AGENTS.md、.codex/config.toml、.codex/hooks.json、该方案 parent、docs/network/spec/0001-network-v2-api-contract.md、docs/network/spec/0002-network-v2-library-sdk-executable-contract.md、与本 unit 对应的 spec/0003-0008 投影/示例契约和方案明确列出的最小 SSOT；禁止全仓扫描。
开始前 readback 方案声明的前置 receipts，并记录 HEAD、git status --short、允许写集、禁止写集；前置不满足立即停止。
六个功能 Lane 必须使用各自独立 Git worktree/branch，并只写方案列出的精确 unit/test/example/report 子树；共享路径、聚合 package、canonical vectors、collector、根 package.json/lockfile、其他 contract unit/package、历史 candidate、冻结 target、Junction/link 目标一律只读。发现重叠 dirty 文件立即停止并报告，不覆盖、不回滚。
严格逐 rowId 实现 API companion spec，并逐项实现 operation/destroy/raw-bytes、语言投影、Core owner、familyValueBindings、C/C++ 共用库与固定 EXE；公开 façade 只能是 Network/DNS/TCP/UDP/HTTP/WebSocket/Server，禁止 `NetworkDNS` 等前缀类、公开 `_cpp_sdk_static`、DSL import、跨 unit C ABI、重复 public 类型、别名、overload、跨 unit resource、平台专用公开 API 或第二 registry/Core。中文注释只解释必要 WHY。
按一个完整 RED 批次→Core/Provider GREEN→逐unit库/SDK GREEN→真实组件集成→package-first TS/WASM + source-free C++ EXE→独立验收→network-receipt@1 的顺序闭环；不要改一点测一点，不运行无关 full CI。
输出必须区分已证实、未证实、环境阻塞、真实失败和 claim ceiling。禁止 commit、push、tag、publish、release，除非用户另行明确授权。
```

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [ ] G0：由 `0002` 冻结公共 API 和新增 verb RFC；签发 `API_FREEZE_GREEN`。
- [ ] G1：由 `0002` 落地单一 registry/Provider 基座并签发 `NETWORK_FOUNDATION_GREEN`。
- [ ] G2：DNS/TCP/UDP/HTTP/WebSocket/Server-Gateway 六个功能 Lane 按互斥写集并行实施，各自产出开发、测试、EXE 和 leaf receipt。
- [ ] G3：主控先用 DNS/TCP/UDP leaf receipts 形成 exact 核心包与 transport aggregate，再逐个集成扩展版本；发生 API 漂移时退回责任 Lane，不在集成卡修实现。
- [ ] G4：`0007` 执行跨平台、跨语言、Standard Web/Gateway、四包联合 consumer 和回归矩阵。
- [ ] G5：基于当前 HEAD 创建一个新的 `2.6.0` successor candidate；不得修改或重用 `reports/migrations/v2/**` 的历史最终证据。
- [ ] G6：全部 required platform 无 skip 且 canonical manifest/readback 通过后，最多声明 `NETWORK_FAMILY_GREEN`/本地集成候选通过；release、tag、push 另需授权。
- [ ] G7：`0008` 在独立 `2.7.0` 批次复用 RFC-0007/`0003`/`0004`/`0006` 边界，完成 libuv/libcurl/CivetWeb Native Provider 迁移；静态网站先过源码兼容门，失败则转 breaking RFC；不得把 `2.6.0` 证据重绑定。

每个开发对话的首条任务提示必须包含：方案路径、目标版本、允许写集、禁止写集、前置 receipt、focused 命令、证据格式、暂停条件、禁止 commit/push/release。中文注释仅解释 WHY，保持自解释代码优先。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 里程碑 | 依赖 | 可并行关系 | 完成条件 |
|---|---|---|---|
| M0 API freeze | 无 | 独占 | 新 verb 决策 accepted，公共类型/错误/权限/Provider contract 冻结 |
| M1 shared foundation | M0 | 独占 | registry、generic composition、Provider base focused GREEN |
| M2-M7 六功能 Lane | M1 | DNS/TCP/UDP/HTTP/WebSocket/Server-Gateway 互斥写集并行 | 每 Lane 独立 Core/SDK/EXE/leaf receipt，transport aggregate 后扩展包闭合 |
| M8 family integration | M2-M7 | 独占 | cross-platform/full matrix、七 capability EXE + family EXE、联合 consumer、successor readback 通过 |
| M9 Native Provider migration | M8 本机实现基线 | 独占 | `0008` 的 dependency/API/libuv/libcurl/CivetWeb/五平台/S-F 门禁通过；static-site 为独立后置 WEB Server GREEN |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险/阻塞 | 处理 | 暂停条件 |
|---|---|---|
| 封闭 verb registry 不含五个自然网络动词 | 先 RFC，采用 add-only 变更 | 未 accepted 禁止写正式 DSL/API |
| 共享 API 未冻结却并行开发 | 只允许 RED fixture 和调研，不写生产实现 | 任一签名/错误/公共类型仍有两个版本 |
| `modules.json` 外再建 `sdk-modules.json` | 扩展现有 `sdkCompositions` 和唯一 active profile 字段 | 出现第二 registry SSOT |
| 依赖库被假设已安装/缺失 | 先做 PATH、绝对路径、版本、registry/IDE/package manager、项目配置的只读盘点 | 未盘点不得安装或改 PATH |
| 资源跨 unit/WASM | 只传值；每 unit 自有 resource/provider adapter | 发现共享 handle 或跨实例传递 |
| 多对话写同一 shared file | 由主控 Foundation/Integration 独占，共享变更走主控排队 | `git status` 出现不明重叠改动 |
| 平台名义支持没有 runner 证据 | 每个平台签独立 receipt | 缺 runner/SDK 时标环境阻塞，不标通过 |
| 当前 Native 实现偏离 RFC-0007 Provider 栈 | 由 `0008` 迁移并以 source/symbol/runtime identity 三重证据验收 | 旧 raw/socket/parser 仍在 production source set 时禁止 Provider GREEN |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/network-v2-master-route: partial: 已建立六个历史版本卡和0008迁移卡的路由依赖写集，正式验收仍待实现; type=doc; files=docs/network/plan/0001-network-provider-full-capability-plan.md; tests=docs/network/plan/0001-network-provider-full-capability-plan.md
- feature/network-v2-api-freeze: pending: 冻结公共API以及七unit Core/库/SDK/EXE交付契约; type=doc; files=docs/network/spec/0001-network-v2-api-contract.md,docs/network/spec/0002-network-v2-library-sdk-executable-contract.md,docs/network/plan/0002-network-v2-1-shared-contract-provider-plan.md; tests=tests/modules/network/delivery-contract.test.mjs,tests/modules/network/integration.test.mjs
- feature/network-v2-parallel-delivery: partial: DNS/TCP/UDP/HTTP/WebSocket/Server-Gateway 六个功能 Lane 按互斥写集独立完成开发测试EXE与leaf receipt; type=code; files=ofsl/dsl/modules,cpp/core,packages; tests=tests/modules/network/http.test.mjs,tests/modules/network/provider.test.mjs,tests/runtime/browser-network-http.test.mjs; owner=ofsl-network
- feature/network-v2-family-integration: pending: 完成跨平台、跨语言、四包联合消费和 successor candidate; type=code; files=docs/network/plan/0007-network-v2-6-family-integration-plan.md; tests=tests/modules/network/integration
- feature/network-v2-native-provider-migration: partial: 按0008以libuv/libcurl/CivetWeb替换Native自实现并重建2.7.0验收; type=code; files=docs/network/plan/0008-network-v2-7-native-provider-migration-plan.md,cpp/pal/network,cmake/ofsl-module.cmake; tests=tests/modules/network/http.test.mjs,tests/modules/network/provider.test.mjs,tests/build/moduleThirdPartyBuildPlan.test.mjs; owner=ofsl-network

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/api-freeze-before-code: `API_FREEZE_GREEN` 前不得实现 production network DSL/Core/SDK; bind=feature/network-v2-api-freeze,feature/network-v2-parallel-delivery
- policy/exclusive-write-lanes: 任一共享路径只允许表中唯一 Lane 写入，其他对话只读; bind=feature/network-v2-parallel-delivery
- policy/companion-api-delivery-ssot: `spec/0001` 是字段级API唯一SSOT，`spec/0002` 是Core/库/SDK/EXE唯一交付SSOT；功能卡只做路由摘要不得重定义; bind=feature/network-v2-api-freeze,feature/network-v2-parallel-delivery
- policy/per-unit-library-exe: 七个unit必须各有独立shared/static/Generator C++ façade/WASM与package-first TS/WASM+C++ EXE叶子，generated wrapper object必须并入C/C++共用库且公开名不得含`_cpp_sdk`，组合包/family EXE不得掩盖缺失; bind=feature/network-v2-parallel-delivery,feature/network-v2-family-integration
- policy/family-value-sdk-only: 共享逻辑类型只由核心包公开；consumer unit必须用registry绑定的非公开Wire物理类型，并仅在SDK层映射，禁止DSL import、共享IDL、跨unit C ABI或重复public export; bind=feature/network-v2-api-freeze,feature/network-v2-parallel-delivery,feature/network-v2-family-integration
- policy/no-cross-unit-resource: resource、callback、context 和 Provider handle 不得跨 contract unit 或 WASM instance; bind=feature/network-v2-parallel-delivery
- policy/active-target-only: 只新增 `ts`、`cpp_sdk`，C ABI/Native/WASM always-emit，冻结 target 不得恢复; bind=feature/network-v2-parallel-delivery
- policy/cross-platform-proof: Windows、Linux、macOS 与 Standard Web 必须分别有真实 receipt；缺失只能标 blocked; bind=feature/network-v2-family-integration
- policy/single-successor-candidate: 最终只从集成 HEAD 创建一个新 successor candidate，不修改历史 V2 证据; bind=feature/network-v2-family-integration
- policy/network-source-archive-topology: 每批技术证据必须绑定clean source `S_i`并只在后续archive `F_i`归档，所有功能与aggregate receipt的foundationSourceHead永久等于Foundation `S0`，`F_i`只允许只读验证; bind=feature/network-v2-parallel-delivery,feature/network-v2-family-integration
- policy/native-provider-migration-route: Native Provider迁移只能由`0008`承载并复用既有API SSOT，旧`2.2`-`2.6` receipt不得改写或重绑定; bind=feature/network-v2-native-provider-migration

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/batch3a-network-http-redirect-and-active-promotion: pass: Batch 3A 沿原版 libcurl 8.10.1 + libuv + Mbed TLS 3.6.3 收口 HTTP redirect:FOLLOW（9 组 loopback 覆盖 300/302/303/307/308、POST/DELETE 方法切换、HTTPS 全量防降级、localhost→127.0.0.1 跨主机 Authorization+Cookie 双剥离与 file:// 拦截）并对齐 Browser Provider（7/7），将 id 与 network 四包晋升 activeProfiles（http 6/6、id_snowflake 40/40、关联单测 39/39、check:generator 1010/23、check:sdk-target-registry 27/27、二轮独立审计 PASS）；formal release 与 ARM64/macOS 仍 pending; covers=policy/active-target-only,policy/no-cross-unit-resource,policy/native-provider-migration-route; reviewed=独立审计员+主代理; datetime=2026-11-27T07:10:00+08:00
- test/network-v2-provider-migration-plan: pending: 已建立0008及三路独立核查，等待定向文档审计与依赖/compatibility实证; covers=policy/native-provider-migration-route; reviewed=Codex; datetime=2026-09-02T19:18:00+08:00
- test/network-v2-master-plan: pending: 总控、八份companion SSOT与六个历史版本卡已建立；本机实现完成但正式证据及Provider迁移未闭合; covers=policy/api-freeze-before-code,policy/exclusive-write-lanes,policy/companion-api-delivery-ssot,policy/per-unit-library-exe,policy/no-cross-unit-resource,policy/active-target-only,policy/cross-platform-proof,policy/single-successor-candidate; reviewed=pending; datetime=2026-08-30T19:45:47+08:00
- test/network-v2-technical-acceptance: pending: network 尚无 DSL/Core/Provider/package/cross-platform 实跑证据; covers=policy/no-cross-unit-resource,policy/active-target-only,policy/cross-platform-proof; reviewed=pending; datetime=2026-08-30T17:56:01+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

`batch3a-http-redirect-and-active-profiles-promoted/formal-release-pending`。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保留 `2.6.0`/`2.7.0`/`2.9.0` 历史与冻结交付；在 Batch 3A 完成 HTTP `redirect: FOLLOW` 收口及 `id`/`network` 四包晋升 `activeProfiles` 后，按后续批次推进 `storage` 与多平台验收，不改写旧 receipt 或宣称 formal release 就绪。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Batch 3A 已沿原版 libcurl 8.10.1 + libuv + Mbed TLS 3.6.3 补齐 HTTP `redirect: FOLLOW` 与 Browser Provider 校验，并将 `id` 与 `network` 四包晋升 `activeProfiles`；`http.test.mjs` 6/6、`browser-network-http.test.mjs` 7/7、`id_snowflake` 40/40、关联单测 39/39、`check:generator` 1010/23 与二轮独立审计均 PASS；formal release 与 ARM64/macOS 真实宿主验收仍 pending。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 2.8 | 2026-11-27 | Batch 3A：沿原版 libcurl/libuv/Mbed TLS 收口 HTTP redirect:FOLLOW 并对齐 Browser Provider，晋升 id 与 network 四包至 activeProfiles，二轮独立审计 PASS；formal release 仍 pending。
- 2.7 | 2026-09-05 | 同步0010 G0分配2.8.0及实施启动，保留RFC-0022/HTTPS阻塞和未验收状态。
- 2.6 | 2026-09-05 | 同步0010执行包、前置门禁和限定范围证据规则；实现与生产验收仍待执行。
- 2.5 | 2026-09-05 | 新增0010模块闭环规划路由，纠正Native尚未封装开源库的过时摘要，区分历史候选与当前缺口。
- 2.4 | 2026-09-02 | 路由新增`0008`/`2.7.0` Native Provider迁移卡，复用原API/Provider决策但禁止回写旧receipt。
- 2.3 | 2026-08-31 | 将 Foundation/capability 与最终集成收回主控，把 DNS/TCP/UDP/HTTP/WebSocket/Server-Gateway 拆为六个互斥功能 Lane，并固定 `S0` 与逐批 `S_i→F_i` receipt 谱系。
- 2.2 | 2026-08-30 | 冻结七个简洁 façade、完整 TS/C++/C ABI、同名 headers、C/C++ 同库、operation/bytes/lifecycle 与逐模块 TS/C++ EXE 示例，消除实现阶段自行补 API 的空间。
- 2.1 | 2026-08-30 | 增加七unit Core/库/SDK/EXE companion SSOT，移除手写public SDK包路径，并把逐unit package-first EXE设为不可替代验收叶子。
- 2.0 | 2026-08-30 | 按 OFSL V2 重写为总控方案，拆分六个独立版本卡，新增 API freeze、并行互斥写集、每版本闭环和单一集成候选规则。
- 1.2 | 2026-07-15 | 历史单体方案：统一 SDK Provider、Web Gateway、四 SDK/七 unit；已由 2.0 路由取代。
