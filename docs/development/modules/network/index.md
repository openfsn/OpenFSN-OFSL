---
id: ofsl-development-modules-network-index
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: network
version: "1.12"
datetime: "2026-09-03T14:36:58+08:00"
---

# title [network 模块总览执行卡]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**地位**：业务模块总览执行卡；不是架构 SSOT，不替代 `docs/architecture/*`。
**适用范围**：`network` v2 历史模块边界与迁移索引；实施入口为总控卡 `docs/network/plan/0001-network-provider-full-capability-plan.md`、`0002`-`0007` 历史版本卡及 `0008` Native Provider 迁移卡。

---

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 目的、背景、目标读者、范围与边界 |
| `scope` | 范围与非目标、允许 / 禁止改动面、并发协作边界 |
| `implementationPlan` | 主链路定位、契约要点、gate 分层、开发 / 测试清单与完成定义 |
| `timeline` | 模块卡体系与能力落地的里程碑状态 |
| `risks` | 当前已知缺口与完成前禁止宣称事项 |
| `featureList` | feature 条目，供 AIAudit 识别本卡交付面 |
| `structuredRules` | policy 条目，绑定 feature |
| `acceptanceRecords` | test 条目，记录当前验证证据 |
| `currentStatus` | 当前阶段与进度摘要 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](../../README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

`network` 是 OFSL v2 白名单网络基础能力模块，需要一张模块总览执行卡锁定开发边界、gate 分层和完成证据。本卡是普通执行卡，用于验证模块总览卡推广到网络基础能力模块。本卡不是架构 SSOT，不替代 `docs/architecture/*`。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`network` 是 OFSL v2 白名单能力族。本卡由 P6 执行卡强模板推广批次创建，验证模块总览卡推广。RFC-0007 已接受“统一 SDK + OFSL-owned Provider + Standard Web Gateway”，RFC-0008 已接受“SDK 模块显式组合多契约单元 + 扩展 SDK 独立交付”，新实施计划迁移到 `docs/network/plan/0001-network-provider-full-capability-plan.md`。本卡继续保留历史边界：能力必须从契约单元 `.ofsl.ts` 发起；权限 scope 只能是 `network.*` + `ofsn_context_t`；长期对象必须建模为所属单元的 `resource`；新增 Core / C ABI 依赖边仍须 RFC。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

读者是 `network` v2 模块开发者与审查者。读者需从本卡获取模块级开发边界、允许 / 禁止改动面与功能执行卡索引，以确认 `network` 模块总览约束。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本卡覆盖 `network` 模块级边界、功能卡索引与普通执行卡推广验证；不定义新 DSL 方法、不写 C++ Core 实现、不宣称 `network` 已交付；不实现登录、支付、同步协议或业务 RPC 语义。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

**3. 范围与非目标**
| 范围 | 判定 |
|---|---|
| 包含 | `network` 模块级边界、功能卡索引、普通执行卡推广判定 |
| 不包含 | `crypto` / `storage` / `platform` / `filesystem` 具体开发；任何白名单外模块；业务协议编排 |
| 卡型 | 业务模块总览卡 |
| RFC 状态 | 不触发 RFC；若新增模块依赖边、全局错误码、ABI breaking、Runtime / PAL 公共面或白名单外能力，必须先 RFC |
| 路径状态 | `network` 是 `OFSL-Architecture.md` 白名单 v2 模块 |

**5. 允许改动面**
| 路径 | 允许动作 |
|---|---|
| `docs/development/modules/network/index.md` | 维护模块总览卡 |
| `docs/network/plan/*.md` | 按当前路由新增或维护 `network` 功能执行卡 |
| `docs/development/modules/network/*.md` | 只维护历史索引与迁移说明 |
| `ofsl/dsl/modules/network_*/network_*.ofsl.ts` | 仅按 SDK module manifest 中登记的契约单元修改；每单元一个入口 |
| `cpp/core/network_*/**` | 仅在所属契约单元 Core 实现执行卡中修改 |

**6. 禁止改动面**
| 路径 / 层级 | 禁止原因 |
|---|---|
| `ofsl/ir/**` | IR 只能由 Compiler 产出，禁止手工修补 |
| `ofsl/idl/**` | JSON IDL 只能由 `EmitIDLPass` 产出 |
| `dist/**` | 产物问题应修 Generator 模板并重新生成 |
| `sdk/**` 模块 SDK 主体 | 违反 H4 / P7；模块 SDK 应由 Generator 直出 |
| `docs/architecture/**` | 本卡不是架构变更入口；需要改 SSOT 时必须单独提出 |

**7. 并发协作边界**
| 边界 | 判定 |
|---|---|
| 独占写入面 | 本索引只由network主控维护；实现分为主控Foundation/Integration与DNS/TCP/UDP/HTTP/WebSocket/Server-Gateway六个语义化互斥Lane |
| 只读参考面 | `docs/architecture/**`、`docs/development/*.md`、`package.json` |
| 不得并行触碰 | 共享 registry/Generator/Runtime 基座、同一 contract unit、同一 package 或同一 receipt collector |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

主链路（总览卡范围）：`0001`只做总控；`0002`-`0007`承载V2.1-V2.6契约、功能和family集成历史；`0008`从本机2.6.0实现基线出发，复用公开API并以libuv/libcurl/CivetWeb替换Native自实现，所有Provider/native/package变化生成新的2.7.0 receipts，不回写旧证据。

| 版本卡 | 路由 |
|---|---|
| `0002` / `2.1.0` | 共享 API freeze、registry、generic tooling、Provider SPI |
| `0003` / `2.2.0` | capability、DNS、TCP、UDP、核心包 |
| `0004` / `2.3.0` | HTTP client 包 |
| `0005` / `2.4.0` | WebSocket client 包 |
| `0006` / `2.5.0` | Server/Gateway 与安全门禁 |
| `0007` / `2.6.0` | 全族集成、跨平台矩阵与候选 readback |
| `0008` / `2.7.0` | libuv/libcurl/CivetWeb Native Provider迁移、基础静态网站与全新验收 |

Gate（当前真实）：
- [ ] 七张计划 + 两份 companion spec 通过定向 AIAudit 与链接/结构检查
- [ ] `0002` 的五个自然 verb RFC accepted，并签发 `API_FREEZE_GREEN` 与 `NETWORK_FOUNDATION_GREEN`

Gate（目标态 / 发布，不得用当前 gate 替代）：完整 Compiler / Generator 回归；baseline diff；crosslang / sanitizer / coverage 矩阵；release 报告（见 `META-Acceptance.md` / `META-Governance-Release.md`）。

开发检查项：
- [x] 已把历史单体计划拆为总控 + 六个版本卡，并定义并行互斥写集
- [ ] 五个自然 verb 的 add-only RFC 已 accepted
- [ ] 已确认变更从 `.ofsl.ts` 发起；未手工修改 IR / IDL / generated
- [ ] 已同步更新本模块总览卡功能卡索引

完成定义：(1) 总览卡存在；(2) 无占位符；(3) gate 表分层可审查；(4) 模块语义保持在具体执行卡内。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| 卡体系建立 | 模块总览卡可审计 | 已完成（2026-06） | `index.md` |
| V2 版本卡 | 总控 + `2.1.0`-`2.6.0` 历史六卡 + `2.7.0` Provider迁移卡 | `0008`方案已建立，实施待开始 | `docs/network/plan/0001`-`0008`、`docs/network/spec/0001`-`0008` |
| API freeze | 新 verb RFC、共享类型/错误/Provider/registry | RFC accepted，技术实施中 | `0002` receipts |
| 并行功能 | DNS/TCP/UDP/HTTP/WebSocket/Server-Gateway六个互斥Lane | 待实施 | 六份leaf receipts + transport aggregate |
| 集成验收 | Windows/Linux x86、四包、双 consumer、Gateway、三浏览器、本地候选 | 运行已通过、治理baseline阻塞 | `0008` 与 `reports/network/2.7.0/**` |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

**13. 当前已知缺口**（缓解策略统一为：完成前禁止宣称对应能力，并保持缺口表与功能卡索引同步）
| 缺口 | 完成前禁止宣称 |
|---|---|
| 基础静态站点尚未通过独立兼容门 | 禁止宣称 `NETWORK_STATIC_SITE_GREEN` 或 `NETWORK_NATIVE_WEB_SERVER_GREEN` |
| Linux ARM64 与 macOS 不在本轮 required matrix | 禁止把 x86 候选扩写为所有平台均已支持 |
| 当前工作树非 clean archive 谱系 | 禁止把本地 x86 candidate 写成正式 release 或 clean `S→F` receipt |
| 若后续引入 SDK 层 `crypto` 依赖，仍须 RFC 备案 | 禁止把本卡当作新增依赖边批准记录 |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/network-overview-card: done: 建立并维护 `network` v2 模块总览执行卡，验证普通执行卡推广; type=doc; files=docs/development/modules/network/index.md; tests=package.json
- feature/network-feature-card: done: RFC-0007/0008与network能力族总控已建立; type=doc; files=docs/rfc/RFC-0007-network-sdk-platform-extension.md,docs/rfc/RFC-0008-capability-family-contract-units.md; tests=docs/network/plan/0001-network-provider-full-capability-plan.md
- feature/network-v2-version-cards: done: 建立V2.1-V2.6六张独立可交接版本卡; type=doc; files=docs/network/plan; tests=docs/network/plan
- feature/network-v2-api-contract: done: 冻结rowId逻辑API、Provider、package、receipt及七个简洁公开类名; type=doc; files=docs/network/spec/0001-network-v2-api-contract.md; tests=docs/network/spec/0001-network-v2-api-contract.md
- feature/network-v2-delivery-contract: done: 冻结七unit Core、统一C/C++库、Generator SDK、四包和逐unit EXE; type=doc; files=docs/network/spec/0002-network-v2-library-sdk-executable-contract.md; tests=docs/network/spec/0002-network-v2-library-sdk-executable-contract.md
- feature/network-v2-language-projections: done: 冻结operation、lifecycle、raw bytes及C ABI/C++/TS投影; type=doc; files=docs/network/spec; tests=docs/network/spec
- feature/network-v2-example-contract: done: 冻结逐unit示例、自然EXE名、source-free CMake、tgz-only TS/WASM和向量门禁; type=doc; files=docs/network/spec/0008-network-v2-example-test-vector-contract.md; tests=docs/network/spec/0008-network-v2-example-test-vector-contract.md
- feature/network-v2-7-native-provider: blocked: 实现与x86运行已通过但AIAudit受保护配置需要独立治理baseline commit; type=code; files=docs/network/plan/0008-network-v2-7-native-provider-migration-plan.md,reports/network/2.7.0; tests=tests/modules/network,scripts/examples/network-v2/run-family-consumers.mjs

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/no-bypass-generated: 不得手工修改 `ofsl/ir/**`、`ofsl/idl/**`、`dist/**` 制造通过状态; bind=feature/network-overview-card
- policy/network-scope-context: `network` 必须使用 `ofsn_context_t` 强制权限且 scope 只能是 `network.*`; bind=feature/network-feature-card
- policy/resource-no-handle-leak: socket、connection、stream、listener 等长期对象必须建模为 `resource`，不得跨 `.wasm` 实例传递句柄; bind=feature/network-feature-card
- policy/network-contract-unit-route: 核心 SDK 必须由显式 manifest 组合四个核心契约单元，HTTP/WebSocket/server 扩展独立交付，禁止恢复单一巨型 `network.ofsl.ts`; bind=feature/network-feature-card
- policy/network-server-placement-route: server SDK 必须统一暴露显式 `local|gateway|auto` placement，Standard Web 仅对 `local` 返回 unsupported，Gateway listener 不得冒充本地 listener; bind=feature/network-feature-card
- policy/gate-layering: 当前真实 gate 不得写成发布 gate；交付声明必须回到 `META-Acceptance.md` 核对; bind=feature/network-overview-card
- policy/network-api-freeze-route: `0002` 两份 foundation receipt readback 前，`0003`-`0006` 不得进入 production GREEN; bind=feature/network-v2-version-cards,feature/network-v2-api-contract
- policy/network-parallel-write-route: 六功能Lane只能从同一Foundation谱系使用独立worktree和语义化互斥写集并行，foundationSourceHead永久为S0，共享冲突必须暂停; bind=feature/network-v2-version-cards
- policy/network-unit-delivery-route: 七个contract unit必须各自闭合Core/shared/static/Generator C++ façade/WASM与package-first EXE/TS-WASM叶子，generated wrapper object必须并入C/C++共用库且公开名不得含`_cpp_sdk`，组合包不得掩盖缺失; bind=feature/network-v2-version-cards,feature/network-v2-delivery-contract,feature/network-v2-language-projections,feature/network-v2-example-contract

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/network-v2-7-x86-runtime: pass: Provider迁移、四profile、Windows/Linux x86 family、Chromium/Firefox/WebKit、focused/fast/full CI通过; covers=policy/no-bypass-generated,policy/network-contract-unit-route,policy/network-unit-delivery-route; reviewed=Codex; datetime=2026-09-03T14:36:58+08:00
- test/network-v2-7-governance: blocked: changed-set audit exit2且受保护AIAudit配置需要独立baseline commit，当前未获提交授权; covers=policy/gate-layering; reviewed=Codex; datetime=2026-09-03T14:36:58+08:00
- test/network-v2-version-route: pending: 七张版本计划和八份spec已通过AIAudit blocking 0，仍待独立复核且技术实现被API freeze阻塞; covers=policy/network-contract-unit-route,policy/network-server-placement-route,policy/resource-no-handle-leak,policy/network-api-freeze-route,policy/network-parallel-write-route; reviewed=pending; datetime=2026-08-30T17:56:01+08:00
- test/network-family-route: blocked: RFC-0008、四 SDK 模块、七契约单元与 server placement 路由已通过历史结构检查；当前实现仍未开始; covers=policy/network-contract-unit-route,policy/network-server-placement-route,policy/resource-no-handle-leak; reviewed=Codex; datetime=2026-07-15T12:49:35+08:00
- test/network-plan-route: pass: RFC-0007、当前 plan 路由与历史索引已通过本次定向 AIAudit，阻断项为 0；历史索引不作为执行 SSOT; covers=policy/no-bypass-generated,policy/network-scope-context,policy/resource-no-handle-leak,policy/gate-layering; reviewed=Codex; datetime=2026-07-15T10:46:19+08:00

- test/p7-planv1-structure-fix: pass: P7 补齐 PlanV1 必备结构后 aiaudit audit --audit-all 对本文返回失败：无; covers=policy/no-bypass-generated,policy/gate-layering; reviewed=Claude; datetime=2026-06-21T16:30:00+08:00
- test/planv1-upgrade-gates: pass: 升级为 PlanV1 后占位符检查无输出且 `npm run ci` exit 0，AIAudit strict managed audit 对本卡变更集 document-rules 实际执行并通过; covers=policy/no-bypass-generated,policy/gate-layering; reviewed=Claude; datetime=2026-06-06T20:42:02+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active route-index 状态；`2.7.0` Native Provider x86运行证据已闭合，最终候选受AIAudit治理baseline commit阻塞，静态站点与正式release仍是后置工作。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是取得窄范围AIAudit配置baseline commit授权后重跑changed-set审计；静态站点、clean archive和release需独立授权与门禁。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

**已完成运行层**：libuv/libcurl/CivetWeb迁移、四profile、Windows/Linux x86、七lane/双消费者/Gateway、三浏览器、供应链和full CI通过。**治理阻塞**：changed-set audit exit2，受保护配置需独立baseline commit；当前未获提交授权，故不签发候选。静态站点、clean`S→F`与release未纳入本轮完成声明；ARM64/macOS不在本轮验收范围。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.12 | 2026-09-03 | 同步2.7.0 Native Provider迁移、x86与三浏览器运行、供应链证据及AIAudit治理baseline阻塞。
- 1.11 | 2026-09-02 | 新增0008/2.7.0路由，记录Native实现与RFC-0007 Provider栈漂移及全新验收要求。
- 1.10 | 2026-09-01 | 同步 Network V2 七能力、Gateway、真实消费者和 Windows/Ubuntu x64/三浏览器本机证据；保留目标平台、receipts 与候选缺口。
- 1.9 | 2026-08-31 | 将Capability纳入主控Foundation，拆出六个语义化功能Lane，并固定S0/逐批S_i-F_i、leaf receipts和replay-only aggregate路由。
- 1.8 | 2026-08-30 | 路由扩展为八份 companion specs，冻结完整 TS/C++/C ABI、同名 headers、统一 C/C++ 库、逐模块示例/EXE 与测试向量。
- 1.7 | 2026-08-30 | 路由新增七unit Core/库/SDK/逐unit EXE交付SSOT，并把两份companion spec纳入API freeze前置。
- 1.6 | 2026-08-30 | 路由升级为 V2 总控 + 六个独立版本卡，新增 API freeze、互斥写集、每版本闭环和最终集成卡。
- 1.5 | 2026-07-15 | 路由补充 server SDK 的显式 `local|gateway|auto` placement 与 Standard Web local unsupported 边界。
- 1.4 | 2026-07-15 | 对齐 RFC-0008：核心 SDK 组合四个契约单元，HTTP/WebSocket/server 独立 SDK，历史单一 `network.ofsl.ts` 路径废止。
- 1.3 | 2026-07-15 | 登记 RFC-0007 与 `docs/network/plan/0001-network-provider-full-capability-plan.md`，本文件转为历史边界和迁移索引；不宣称实现完成。
- 1.2 | 2026-06-21 | P7 迁移至 PlanV1 最新结构：type 改为 `doc.plan`，补 `parent` 节、`overview` 四子节、`currentStatus` 三子节；正文压缩至 body-maxlength 合规；aiaudit 失败归零。
- 1.1 | 2026-06-06 | P6 升级为 `PlanV1` 强模板：正文语义复核重排，新增 feature / policy / test 条目；能力状态与缺口语义不变。
- 1.0 | 2026-06-03 | 迁移为 AIAudit `UniversalV1` 可审计文档外壳，保留原正文语义。
