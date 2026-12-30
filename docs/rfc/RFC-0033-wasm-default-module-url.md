---
id: ofsl-rfc-0033-wasm-default-module-url
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: _tooling
version: "1.0.3"
datetime: "2026-10-21T08:06:52+08:00"
---

# title [由包内默认地址与显式配置共同决定的 WASM 模块定位及覆盖优先级公共合同]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

已批准以 SDK 包内默认 URL 补齐零配置加载，保持显式地址、全局映射与 resolver 的覆盖顺序；已完成本机实现与包消费验收。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `decision` | 决策 |
| `alternatives` | 备选方案 |
| `consequences` | 影响评估 |
| `structuredRules` | 约束规则 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |
| `featureList` | 关联功能 |
| `appendix` | 附录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL Runtime/PAL 规范](../architecture/SPEC-Runtime-PAL.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

为 Plan0048 G3 明确包内默认 URL、全局部署覆盖及既有加载分支的可实施合同，使 Foundation 静态入口与生成 owner 使用同一 Runtime 选择链。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

2026-10-21 复核的旧 Runtime 依次使用显式 moduleUrl、全局 moduleUrls、全局 resolveModuleUrl 与环境 fallback，尚无 defaultModuleUrl。既有正式包浏览器证据显示 Version 零配置导入 foundation.js 失败而 Numeric 返回 5，显式 resolver 后两者成功；它只证明入口接线缺口，不能证明本案实现通过。Foundation 原模板包括 Version、Capability、Status、SecureRandom；v2 owner 的真实方法体生成者为 scripts/generator/lib/emit-context-sdk-v2-methods.mjs，sdk-owner.ejs 只消费 body。RFC0032 的生命周期批准不覆盖本新增字段。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

Runtime、Generator、SDK 包维护者和正式包消费者；按选择判定、缓存身份、模板写集与真实公开业务验收执行。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

仅新增默认地址及原生成链接线，不改 DSL/Core/C ABI 或 Native/WASM 选路，不新增资产表、manifest、Provider、包解析器或计划。RFC0032 canonical owner 与 teardown 保持原义；可选 strict 的外部实例/工厂拒绝条件归 RFC0034，普通无 identity 调用继续兼容。
## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

采用可选 `LoadOfslWasmOptions.defaultModuleUrl?: URL | string`，由 SDK 传入本包默认资产 URL；用户已授权审计优化后实施，以下为本轮确认合同，功能尚待实现与验收。

### addressSelection [地址选择与兼容]

| 条目 | 合同与论证 |
|---|---|
| 地址选择 | 顺序为 truthy `options.moduleUrl`、`runtimeConfig.moduleUrls.has(unit)`、已配置 `resolveModuleUrl`、truthy `options.defaultModuleUrl`、原环境 fallback。映射按 has 判定，resolver 按存在判定，不能改成返回值 truthy 链；因此空串/null/undefined 的旧解析结果或错误仍由原 toUrl/new URL 决定，不自动下降默认值。 |
| 解析与失败 | 复用原 toUrl/new URL，不顺带收紧旧合法输入。选中层的解析、resolver、import 或加载失败直接传播，不吞错选择下一资产。没有配置该层才进入下一判定；已配置 resolver 返回空值也不降级。 |
| 单次 URL 选择 | URL lane 每次加载只选择、解析一次 URL，以同一结果建立缓存 key、dynamic import 和 locateFile 基址；有状态 resolver 不得因缓存计算和工厂接线而被调用两次并产生不同资产。缓存命中同样只执行该次必要选择。 |
| 实例与工厂 | 普通 instance 直接借入，不能新增 URL 解析；moduleFactory 保持绕过共享 cache，configuredFactory 保持按函数身份建立共享 cache，noCache 仅维持旧缓存开关。工厂所需 URL 沿原分支传递，canonical raw instance owner、失败清理与 RFC0032 teardown 不变。RFC0034 的有效 strict 调用另按其拒绝不能证明字节的外部 instance/factory，不将该规则扩大到旧普通调用。 |
| 包内默认来源 | 默认 URL 仅由本包 import.meta.url 投影相邻受管资产，不猜仓库、sibling、cwd、dist 或服务器根。Version、Capability、Status、SecureRandom 均传入 new URL('./foundation.wasm.js', import.meta.url) 作为 defaultModuleUrl，包内默认值不能伪装成显式 moduleUrl。 |
| v2 生成 owner | scripts/generator/lib/emit-context-sdk-v2-methods.mjs 产生的原包内默认 moduleUrl 改归 defaultModuleUrl；generator/templates/ts_sdk/sdk-owner.ejs 只消费 body，不为形式修改。真实消费者提供的显式 moduleUrl 不得被模板重写。 |
| 公开资产返回 | resolveWasmAsset 的公开返回字段仍为 moduleUrl，不改名。消费者显式将该返回值传给 load.options.moduleUrl 时仍最高优先级；本案只区分 SDK 内置默认值与调用者显式覆盖。 |
| owner 与兼容 | Runtime 的 index.js/index.d.ts 负责唯一选择及类型；Generator 负责接线，原 package plan/pack/readback 决定位置。Compiler 保持 DSL→IR→单次 Verify→IDL。无 defaultModuleUrl 的旧调用继续原 fallback；不新增 target、Core、Verify 或第二资源解析链。 |
## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

下表记录已确认取舍；采纳方案仍须实现并逐项验收。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| SDK defaultModuleUrl 作为低于全局配置的默认值 | 是 | 零配置与部署覆盖兼容，复用 Runtime resolver | 需更新模板并重验公开入口 | 唯一原链可表达默认与显式两种意图。 |
| 所有 SDK 默认值继续作为 moduleUrl | 否 | 无需新增字段 | 默认值压过全局 map/resolver | 不能满足统一自定义资源覆盖合同。 |
| 在 Runtime 猜包目录或失败后遍历候选 | 否 | 开发环境偶尔可成功 | 依赖仓库布局且掩盖错误资产 | 违反显式定位和 fail-fast。 |
| 要求每位消费者手工配置 Version | 否 | 不改公开类型 | 零配置仍不一致，部署重复接线 | 将生成链缺口转嫁给消费者。 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

正式包消费者获得一致的零配置路径，部署者的现有 map/resolver 保持覆盖权限；Runtime 与 Generator 各保留原职责，加载结果可用真实请求和业务返回值核验。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

风险 R1：把现有显式 moduleUrl 错迁成默认值会改变消费者优先级。风险 R2：只修 Version 会留下其他 owner 与全局覆盖不一致。风险 R3：包计划与 import.meta.url 投影不符会在安装后暴露缺资产。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

R1 由 Runtime/Generator owner 区分调用者显式值与模板默认值，并运行冲突配置和旧 instance/factory/noCache 回归；R2 由 Generator owner 盘点原模板入口并通过同包 Version/Numeric 公共调用覆盖 map/resolver；R3 由包 owner 经正式 pack/readback 与浏览器请求核对，缺失必须 fail-fast。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/default-priority: defaultModuleUrl 可选 URL|string；选择按 moduleUrl truthy、map.has(unit)、resolver 存在、defaultModuleUrl truthy、原 fallback，复用原 toUrl；resolver 空返回不下降，选中层失败不回退。; bind=feature/default-resolution
- policy/single-selection: URL lane 同一次选择贯穿 cache key/import/locateFile；普通 instance 不解析 URL，moduleFactory 绕 cache，configuredFactory 按函数身份 cache，noCache/canonical owner/teardown 保持原义。; bind=feature/default-resolution
- policy/package-owner: 四个 Foundation 模板均传本包 './foundation.wasm.js' 默认值，v2 由 emit-context-sdk-v2-methods.mjs 接线，sdk-owner.ejs 仅消费 body；禁止手改生成物或另建资产真源。; bind=feature/generated-wiring
- policy/public-return: resolveWasmAsset 继续公开 moduleUrl，显式用作 options.moduleUrl 时最高优先级不变；原包链决定位置。; bind=feature/default-resolution,feature/generated-wiring
- policy/acceptance-ceiling: 合同确认不等于实现或验收；功能保持 pending，正式包 Version/Numeric 零配置/map/resolver 真实业务及四 Foundation 生成测试逐项通过后才可记录完成，不替代 release。; bind=feature/default-resolution,feature/generated-wiring

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/p48-library-local-0033: pass: 原Runtime69/69、资产7/7、物化3/3、ci:fast17阶段；正式包Node6/6与Chromium11/11、双profile读回通过。证据沿Plan0048及temp/p48-main-20261021/assets-runtime-final-green、assets-package-identity-final、assets-fixture-repair-01与temp/p48-assets-20261021原消费记录；产品相关文件自014dc1b后未变，复用原证据；仅本机非release。; tests=tests/runtime/defaultModuleUrl.test.mjs,tests/runtime/resourceOwnerTeardown.test.mjs,tests/generator/foundationPublicSdk.test.mjs,tests/generator/v2PublicOwnerSdkSignature.test.mjs; covers=policy/default-priority,policy/single-selection,policy/package-owner,policy/public-return,policy/acceptance-ceiling; reviewed=主控与独立审查; datetime=2026-10-21T08:06:52+08:00
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

已获用户授权并完成实现、原定向与本机正式包消费验收；通过受管Decision metadata与可信验收节入口记录accepted及逐测试pass绑定。RFC0031保持proposed，跨平台、生产、安全隔离与release不在本结论内。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

本批实现与本机消费验收完成；保留 Plan0048 的文件可信合同、条件服务、跨平台及正式发布边界。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Runtime 69/69；四 Foundation/v2 生成接线回归通过。crypto/OFSTD 正式包隔离安装，Node 6/6、Chromium 11/11，零配置、map 与 resolver 公开业务通过；两 profile 原读回通过，ci:fast 17阶段通过。证据沿 Plan0048；RFC0031仍proposed，跨平台/生产/release未验。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0.3 | 2026-10-21 | 受管工具补齐Decision显式metadata与可信验收节后，正式同步accepted与本机验收记录；未升级跨平台或release结论。
- 1.0.2 | 2026-10-21 | 完成实现、正式包 Node/Chromium 及 ci:fast 验收；header 迁移仍受 CLI 保护限制。
- 1.0.1 | 2026-10-21 | 独立审计后明确单次 URL 选择、旧解析兼容、四 Foundation/v2 owner 写集及正式包业务验收；合同确认，功能仍 pending。
- 1.0.0 | 2026-10-21 | 将已提报的包内默认 URL 与覆盖优先级整理为 proposed 公共合同，未实施。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/default-resolution: done: 已实现并经原定向测试、正式包读回与Node/Chromium本机业务验收；本记录不代表跨平台/生产/release; type=code; files=packages/ofsl-runtime/src/index.js,packages/ofsl-runtime/src/index.d.ts,packages/ofsl-runtime/src/moduleLoading.js; tests=tests/runtime/defaultModuleUrl.test.mjs,tests/runtime/resourceOwnerTeardown.test.mjs
- feature/generated-wiring: done: 已实现并经原定向测试、正式包读回与Node/Chromium本机业务验收；本记录不代表跨平台/生产/release; type=code; files=generator/templates/foundation/Version.ts.ejs,generator/templates/foundation/Capability.ts.ejs,generator/templates/foundation/Status.ts.ejs,generator/templates/foundation/SecureRandom.ts.ejs,scripts/generator/lib/emit-context-sdk-v2-methods.mjs; tests=tests/generator/foundationPublicSdk.test.mjs,tests/generator/v2PublicOwnerSdkSignature.test.mjs

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### implementationScope [实施写集]

| 精确实施写集 | 内容与判据 |
|---|---|
| packages/ofsl-runtime/src/index.js；packages/ofsl-runtime/src/index.d.ts | 新字段、单次 URL 选择及既有分支兼容；资产身份与诊断追加按 RFC0034 的 owner。 |
| generator/templates/foundation/Version.ts.ejs；Capability.ts.ejs；Status.ts.ejs；SecureRandom.ts.ejs | 同目录四个 Foundation 模板均传本包 './foundation.wasm.js' 默认地址；只改 Version 不构成完成。 |
| scripts/generator/lib/emit-context-sdk-v2-methods.mjs | 修正实际生成方法体中的默认值接线；不手改 generated SDK，也不修改仅消费 body 的 sdk-owner.ejs。 |
| tests/runtime/check-ofsl-runtime.mjs；tests/runtime/resourceOwnerTeardown.test.mjs；tests/generator/foundationPublicSdk.test.mjs | 在既有测试 owner 覆盖选择/状态 resolver、工厂/cache/noCache/teardown、四个 Foundation 模板与 v2 生成接线；正式包业务证据由原 Plan0048 记录。 |

### acceptance [本机验收]

以下合同由本轮 focused、原 pack/materialize/readback 与正式包 Node/Chromium 消费证据覆盖；只代表本机范围，完整 Plan、跨平台、生产与 release 分别未闭合。

- [x] 正式打包安装后，Version 与 Numeric 零 Runtime 配置均通过公开业务方法，真实请求指向本包 glue/WASM，无仓库路径泄漏。
- [x] 同一正式包分别配置 moduleUrls 与 resolveModuleUrl，Version 和 Numeric 均通过公开业务并使用覆盖资产；不能只测底层 loader。
- [x] 冲突配置逐层移除验证完整优先级，含 map.has(unit) 的空值、resolver 返回空串/null/undefined、defaultModuleUrl 空值与原 toUrl 语义。
- [x] 有状态 resolver 每次 URL lane 只调用一次，缓存 key、import 与 locateFile 使用同一选择；选中资产缺失、解析失败或 resolver 抛错均不请求后续 fallback。
- [x] 普通 instance 不解析 URL；moduleFactory 绕 cache，configuredFactory 按函数身份 cache，noCache、失败重试、unit/实例隔离和 RFC0032 teardown 保持原义。
- [x] 四个 Foundation 模板及 v2 方法体生成测试均覆盖 defaultModuleUrl；resolveWasmAsset 返回字段仍为 moduleUrl，显式传入优先级不变。
- [x] 按原正式生成、pack/readback 与真实浏览器包消费者链验收；文档诊断、focused 单测或本机证据不代替 release。
