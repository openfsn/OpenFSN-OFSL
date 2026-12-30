---
id: ofsl-rfc-0034-wasm-asset-identity-and-load-diagnostics
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: _tooling
version: "1.0.3"
datetime: "2026-10-21T08:06:52+08:00"
---

# title [依据原制品凭据投影身份的 WASM 同字节严格加载与可证实错误诊断公共合同]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

已批准复用原 WASM receipt 与包计划投影可选资产身份，校验并加载同一份 WASM 字节，提供有据且默认脱敏的阶段诊断；已完成本机实现与包消费验收。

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

为 Plan0048 G3 固定可选资产身份、正式 SDK strict 接线、同字节执行、ABI 前置核验与真实阶段诊断；包声明、执行 WASM 和产品事实各自有证据边界。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

原 receipt owner 为 scripts/wasm/wasm-artifact-freshness.mjs，记录 unit/inputDigest 与输出 sha256；原包计划提供 packageName/version，bytes 由原包链读取 receipt 所指 WASM。原 ofsn_version_get 提供 C ABI，不能当作产品 semver。正式包 glue 已有 wasmBinary 输入能力，可行性不等于 strict 已实现，也不能证明任意外部工厂会执行传入字节。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

Runtime、WASM 构建/包投影、Generator 和真实 SDK 消费者；按精确身份、缓存/owner 与验收判据实施。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

复用原 receipt、package plan、./assets 与 Runtime，不新增 manifest/receipt/registry、loader、Core、C ABI 或签名系统。RFC0031 保持 proposed；不重开 RFC0032 teardown，不宣称 glue SRI、生产、部署、安全隔离或 release 完成。
## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

采用可选 OfslWasmAssetIdentity 与原 Runtime 严格加载；用户已授权审计优化后实施，以下合同已由主控审查确认，所有实现和验收仍 pending。

### identityAndLoading [身份与加载合同]

| 条目 | 合同与论证 |
|---|---|
| 七个字段 | 仅允许 readonly unit、packageName、packageVersion、inputDigest、wasmSha256、wasmBytes、expectedCAbi；wasmBytes 为 number，其余为 string，缺项、未知字段、非法类型均拒绝。unit 匹配 [a-z][a-z0-9_]* 且等于 load unit；包名来自原计划 @openfsn/*，版本严格 SemVer；两个摘要均为64位小写hex无 sha256: 前缀；bytes 为非负 safe integer。expectedCAbi 为无前导零 major.minor.patch，major/minor≤65535、patch≤4294967295，无 range/prerelease/build。 |
| 配置与选择 | ConfigureOfslRuntimeOptions.assetIdentities?: Record<string, OfslWasmAssetIdentity \| null> 为按 unit 的增量 map：undefined 不改，null 只删除该 unit，一批先全验再更新。load.options.assetIdentity 对象优先，undefined 取配置，显式 null 拒绝、不能降级。每次在 cache/await 前私有 copy/freeze 并验证，noCache 不跳过校验；URL 复用 RFC0033 单次选择。 |
| 正式 SDK 接线 | 原包 ./assets 返回 {moduleUrl,wasmUrl,assetIdentity}，unit/inputDigest/hash 来自原 receipt，包名/版本来自原 package plan，bytes 由原包链读回。宿主 configure 同一 Runtime 后，生成 SDK 的真实业务自然 strict；未配置 identity 的旧普通路径保持兼容，不建第二 loader。 |
| 同字节顺序 | snapshot/validate 与单次 URL 选择后，有效 strict 的外部 instance/moduleFactory/configuredFactory 一律在调用前拒绝。WASM 固定 new URL(`${unit}.wasm`, selectedModuleUrl)，不新增 wasmUrl option。单次读取并验证 length/sha256 后才 import 可信 glue，再 factory({wasmBinary:同份bytes})；禁止验证A后执行B。 |
| ABI 与发布 | 工厂成功先查 canonical 冲突，再用现有 ofsn_version_get、8字节 ofsn_alloc/ofsn_free 查询ABI，以 BigInt 精确比较 major<<48、minor<<32 与 patch 按位或；无符号、读取失败、不相等均在业务前拒绝。通过后才建立私有 proof 和发布缓存，ABI 不充当产品版本。 |

### diagnostics [稳定阶段诊断]

保持普通 Error 可行，稳定字段为 code/moduleName/stage/url/cause/reason；reason 无证据为 unknown，URL 无法解析时为 null。六组固定 stage/code 及网络、脱敏规则见附录，JS诊断 code 不新增全局 C 错误码。
## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

下表记录本轮已确认取舍；采纳方案仍须实现并逐项验收。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 原 receipt/包计划身份投影与同字节 wasmBinary | 是 | 保留唯一来源，可证明实际 WASM 字节 | strict 外部工厂需拒绝无法证明的组合 | 证据边界明确且无第二 manifest。 |
| 新建浏览器资产 manifest 或独立 receipt | 否 | 可自定义字段 | 新增身份真源与同步漂移 | 原 receipt 与包链已经承担职责。 |
| 先验证 WASM 再让 glue 自行重读 URL | 否 | 接线简单 | 验证对象与执行对象可能不同 | 无法证明同字节，存在 TOCTOU。 |
| fetch/hash glue 后 import 同 URL 或 blob 执行 | 否 | 表面上可校验脚本 | 同 URL 仍非同次执行；blob 引入 CSP/加载前提 | 不可夸大完整性或引入新执行链。 |
| 失败后额外 fetch 或按异常猜 HTTP/CORS/CSP | 否 | 看似诊断丰富 | 诊断请求不是失败源且可能暴露敏感值 | 只能报告实际可观测证据。 |
| 将 C ABI 当产品版本或信任外部实例自报身份 | 否 | 容易展示版本 | 混淆身份，无法证明执行字节 | 无证据必须 unknown。 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

正式 SDK 消费者可由原 assets 投影配置 strict，区分声明身份、实际 WASM 与实际 ABI；维护者得到真实阶段、默认脱敏的错误。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

R1：strict 增加一次字节驻留/校验并拒绝外部工厂。R2：别名、缓存/失败清理可能错误重绑或关闭既有 owner。R3：URL/cause 可能含凭据。R4：自报产品元数据与同字节 WASM 易被误解为整体供应链证明。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

R1 由 Runtime 保持可选 strict 与单次读取；普通路径兼容。R2：ordinary/strict cache 隔离，strict key 含选定 URL 与七字段固定规范顺序；失败 pending 删除可重试。原 raw 普通 owner 不可晋升，已有 proof 不同不重绑，closing/closed 不复活；失败仅关闭本次新建且未发布 owner，绝不关闭已有 owner，noCache/别名不能绕过。R3：展示 URL 去 userinfo/query/fragment；message 仅静态阶段说明与脱敏 URL，绝不拼 cause 原消息；cause 保留原值供显式调试，不自动记录或安全序列化。R4：Runtime 独立证明结构/unit、实际 WASM 长度/hash、实际 ABI；包名/版本/inputDigest 与 receipt/计划一致由原包投影检查，合法格式自报元数据不能证明 actual product/sourceCommit，无来源保持 unknown。

### implementationOwners [实施所有者与宿主]

| 原 owner | 责任与判据 |
|---|---|
| packages/ofsl-runtime/src/index.js、src/index.d.ts | options/configure、私有 snapshot/proof、cache/owner、阶段错误；Node fileURL 仅真实 Node 分支动态 import fs/promises，HTTP(S) 复用原 fetch 与 WebCrypto，不加顶层 Node 依赖或新库。 |
| scripts/wasm/wasm-artifact-freshness.mjs；scripts/sdk/materialize-package-assets.mjs；原 package plan/pack/readback | 复用 receipt 读取与原包 assets 投影，Generator 仅接线。glue 依赖原 pack/readback 和可信部署；不先hash再import同URL宣称 TOCTOU 闭合，不引入 blob/CSP 第二链。 |
| 原 Plan0048 验收 owner | 组织正式 SDK strict 真实业务、篡改/错ABI业务计数零与单次读取证据，不将底层 loader 通过替代 SDK 验收。 |
## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/identity-source: 身份仅七个readonly字段，严格格式/未知项验证后私有copy/freeze；原receipt和packageplan投影，不把合法格式自报元数据或C ABI当actual product/sourceCommit。; bind=feature/asset-projection
- policy/identity-configuration: configure增量map先全验后更新，null仅删unit；load对象优先，undefined取配置，显式null拒绝，cache/await前snapshot且noCache不跳校验；正式SDK复用同Runtime自然strict。; bind=feature/strict-loading
- policy/same-bytes: strict外部instance/factory调用前拒绝；选定URL固定相邻unit.wasm单次读/验length+sha，可信glue执行同份wasmBinary，业务前用既有8字节ABI查询精确BigInt比对。; bind=feature/strict-loading
- policy/canonical-owner: strict与普通cache隔离且key含URL及七字段固定顺序；原普通owner不晋升，proof不同不重绑，关闭态不复活，失败仅清本次新建未发布owner及pending。; bind=feature/strict-loading
- policy/evidenced-diagnostics: 六stage/code稳定，reason缺证据unknown，仅真实WASM Response附status/mime，零额外诊断fetch；展示去userinfo/query/fragment，message不拼cause，cause不自动日志。; bind=feature/load-diagnostics
- policy/glue-ceiling: 同字节WASM不证明glue SRI或整个供应链，glue保留原pack/readback和可信部署前提，不造manifest/loader/blob链。; bind=feature/strict-loading
- policy/approval-stop: 未获用户或核心维护者明确授权不得实施；本轮已有审计优化后继续开发测试验收授权，header迁移受CLI限制不撤销授权，所有功能未验仍pending。; bind=feature/asset-projection,feature/strict-loading,feature/load-diagnostics

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/p48-library-local-0034: pass: 原Runtime69/69、资产7/7、物化3/3、ci:fast17阶段；正式包Node6/6与Chromium11/11、双profile读回通过。证据沿Plan0048及temp/p48-main-20261021/assets-runtime-final-green、assets-package-identity-final、assets-fixture-repair-01与temp/p48-assets-20261021原消费记录；产品相关文件自014dc1b后未变，复用原证据；仅本机非release。; tests=tests/sdk/packageWasmAssetResolution.test.mjs,tests/wasm/wasmArtifactFreshness.test.mjs,tests/runtime/wasmAssetIdentity.test.mjs,tests/runtime/wasmLoadDiagnostics.test.mjs; covers=policy/identity-source,policy/identity-configuration,policy/same-bytes,policy/canonical-owner,policy/evidenced-diagnostics,policy/glue-ceiling,policy/approval-stop; reviewed=主控与独立审查; datetime=2026-10-21T08:06:52+08:00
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

原 receipt 七字段投影及真实包严格加载已实现；Runtime 69/69、资产7/7、物化夹具3/3。正式包 Node6/6、Chromium11/11，同字节单次读取、篡改/ABI业务前拒绝、失败重试及六阶段诊断通过；ci:fast17阶段通过。合法自报产品身份不等于来源证明，glue SRI/安全隔离/release不在结论内。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0.3 | 2026-10-21 | 受管工具补齐Decision显式metadata与可信验收节后，正式同步accepted与本机验收记录；未升级跨平台或release结论。
- 1.0.2 | 2026-10-21 | 完成实现、正式包 Node/Chromium 及 ci:fast 验收；header 迁移仍受 CLI 保护限制。
- 1.0.1 | 2026-10-21 | 独立审计后固定七字段、configure/正式SDK strict、同字节/ABI、cache/owner失败清理及六阶段诊断；用户已授权实施，功能仍pending。
- 1.0.0 | 2026-10-21 | 将已提报的资产身份、同字节严格加载和可证实诊断整理为 proposed 公共合同，未实施。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/asset-projection: done: 已实现并经原定向测试、正式包读回与Node/Chromium本机业务验收；本记录不代表跨平台/生产/release; type=code; files=scripts/wasm/wasm-artifact-freshness.mjs,scripts/sdk/materialize-package-assets.mjs; tests=tests/sdk/packageWasmAssetResolution.test.mjs,tests/wasm/wasmArtifactFreshness.test.mjs
- feature/strict-loading: done: 已实现并经原定向测试、正式包读回与Node/Chromium本机业务验收；本记录不代表跨平台/生产/release; type=code; files=packages/ofsl-runtime/src/index.js,packages/ofsl-runtime/src/index.d.ts,packages/ofsl-runtime/src/moduleLoading.js,packages/ofsl-runtime/src/wasmAssetIdentity.js; tests=tests/runtime/wasmAssetIdentity.test.mjs
- feature/load-diagnostics: done: 已实现并经原定向测试、正式包读回与Node/Chromium本机业务验收；本记录不代表跨平台/生产/release; type=code; files=packages/ofsl-runtime/src/index.js,packages/ofsl-runtime/src/index.d.ts,packages/ofsl-runtime/src/moduleLoading.js,packages/ofsl-runtime/src/loadDiagnostics.js; tests=tests/runtime/wasmLoadDiagnostics.test.mjs

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### errorCodes [稳定阶段与错误码]

| stage | code |
|---|---|
| resolve | OFSL_WASM_RESOLVE_FAILED |
| import | OFSL_WASM_IMPORT_FAILED |
| wasm-read | OFSL_WASM_READ_FAILED |
| integrity | OFSL_WASM_INTEGRITY_FAILED |
| factory | OFSL_WASM_FACTORY_FAILED |
| abi | OFSL_WASM_ABI_FAILED |

仅真实 WASM fetch Response 才附 status/mime，纯 import/factory 异常不能推断HTTP/CORS/CSP；禁止额外fetch诊断原失败。无法解析URL为null，reason无证据unknown。

### acceptance [本机验收]

以下合同由本轮 focused、原 pack/materialize/readback 与正式包 Node/Chromium 消费证据覆盖；只代表本机范围，完整 Plan、跨平台、生产与 release 分别未闭合。

- [x] 原receipt/packageplan投影读回七字段、包名/版本/inputDigest来源一致及WASM bytes；实际产品/sourceCommit无来源为unknown，C ABI与产品版本分栏。
- [x] 七字段缺失/未知字段/非法类型、unit不符、非SemVer、带前缀或大写hash、不安全bytes、ABI范围/格式均拒绝；有效对象私有copy/freeze，调用后外部改值不能污染key/proof。
- [x] configure先全验后更新，坏批次不产生部分更新；undefined不改/null删除；load对象覆盖配置、undefined继承、null拒绝；noCache不跳校验。
- [x] 正式包./assets的identity配置同一Runtime，正式生成SDK真实业务自然strict；单次WASM读取且拦截/拒绝第二请求后仍成功，实际执行已校验同bytes。
- [x] 篡改length/hash或错ABI/缺ABI符号在业务前失败，业务调用计数为零；合法格式自报package/inputDigest与Runtime能证明的unit/bytes/ABI分开报告，不虚构实际产品证明。
- [x] strict外部instance/moduleFactory/configuredFactory调用前拒绝，工厂计数零；无identity旧显式URL、instance/factory/noCache/teardown保持兼容，错误不自动降级。
- [x] strict/普通cache和不同identity隔离；失败pending删除可重试；普通raw owner不晋升、proof不同不重绑、关闭态不复活；失败只关本次新建未发布owner，既有owner仍可正常用。
- [x] 六stage/code及moduleName/url/cause/reason可观察；只有真实Response附status/mime，纯异常unknown且零额外fetch；URL去userinfo/query/fragment，message无cause原消息，cause原值不自动日志。
- [x] Node fileURL真实分支及HTTP(S) fetch/WebCrypto覆盖，无顶层Node依赖；沿原生成、pack/readback与正式包浏览器真实业务验收，不以loader合成测试、同字节WASM代替glue SRI/生产/隔离/release。
