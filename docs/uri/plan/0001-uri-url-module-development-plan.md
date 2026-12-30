---
id: ofsl-uri-url-module-development-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: uri
version: "0.1.9"
datetime: "2026-12-09T09:40:00+08:00"
---

# title [独立 URI 与 URL 解析模块代码复用、接口迁移以及 TS/C++ 双轨仓内交付实施计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

按需求和 RFC 依赖组织实现、旧接口迁移、Native/WASM及固定包验收；URI源码、同源纯值解析叶与 Native 接线已接入，mixed Native 无 Provider 闭包有双目标实测结果；其余消费、active 与正式交付门仍未全部闭合，HTTPURL/URLQueryEntry 旧公开面保持不变。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围与边界 |
| `implementationPlan` | 实施方案 |
| `timeline` | 里程碑与验收 |
| `risks` | 风险 |
| `structuredRules` | 约束规则 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[RFC-0038](../../rfc/RFC-0038-uri-url-module.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

形成能连续执行且不扩展为MVC的实施顺序，先解决独立地址能力，再沿现有计划核实网络组合场景。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

已核实17端点ORM、URL纯计算Core、Network七lane/聊天和2.8.0消费者证据；开发索引与Network摘要存在失鲜。本轮修正摘要但不改写历史验收或冻结产物。OpenFSN-AI仅用于需求参考，不跨仓接入。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

主控、URI/HTTP契约和Core owner、Generator/CMake维护者、仓内消费者与独立审查者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

维护者已授权本仓 URI 隔离候选开发与验证，写集及临时消费者仍限本仓 temp；不授权跨仓接入、旧 HTTPURL breaking 移除或版本/ABI切换。源码和正式向量归本仓，不依赖外部临时副本。


## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

唯一需求见[需求规格](../spec/0001-uri-url-requirements.md)，准入及共享语法叶子见[RFC-0038](../../rfc/RFC-0038-uri-url-module.md)。本计划维护批次与验收顺序，不复制字段合同。

拟议实现面：`ofsl/dsl/modules/uri/`、派生 IR/IDL、`cpp/core/uri/`、原 URL Core 迁移、registry/生成/CMake/包脚本接线、`tests/modules/uri/` 与同仓消费者。不得手改生成物；HTTPURL 旧公开面变更限定在批准切换批次；不新增 ORM、wire parser、MVC、OFSUI、OFSC 或跨仓迁移。

G0 准入遵循[原模块注册与交付指南](../../development/README.md#moduleextensionroute-新增模块接入入口)，随 [Plan0009](../../_cross-module/plan/0009-ofsl-language-stdlib-evolution-master-plan.md) `v2.11.0` 与 [RFC-0040](../../rfc/RFC-0040-dsl-target-support-and-web-compile-time-errors.md)/[Plan0050](../../_tooling/plan/0050-target-support-web-compile-error-pipeline-plan.md) 同步补标 `@ofsl.target_support web=supported`。

### v212PromotionAndPathScope [v2.12.0 晋升 activeProfiles 与 PosixPath/Win32Path 范围]

按 [Plan0009](../../_cross-module/plan/0009-ofsl-language-stdlib-evolution-master-plan.md)/[Spec0002](../../_cross-module/spec/0002-js-ts-node-api-coverage-matrix.md) `v2.12.0` 演进规划，纯值路径计算 `PosixPath`/`Win32Path`（严禁“宿主默认风格”或读取 OS cwd）及 RFC 8089 `file://` URI 互转从 `ofstd/memory` 划归 `uri` 单元承接（守 `OFSTD-Architecture.md:151`）：
1. **晋升前置**：先清零 G2/G3 Linux mixed readback extra 7 符号与 staged audit，将 `uri` 从 `ofsl/registry/modules.json` `"stage": "staged"` 正式晋升入 `activeProfiles` 与 `openfsn.package.json`（同步 `tests/generator/{activeGeneratorScope,permissionCatalog}.test.mjs` 与 `tests/release/stagedProfileReleaseGuard.test.mjs`），以 `@openfsn/ofsl-uri` 正式 active SDK 交付。
2. **`PosixPath`/`Win32Path` 契约（`@ofsl.thread_safe true`、`web=supported`、`requires=[]`）**：覆盖 `normalize`、`join`、`dirname`、`basename`、`extname`、`isAbsolute`、`relative`、`parse`、`format`、`toFileUri`、`fromFileUri`；采用精细 `public_subject`（如 `posix_path*`/`win32_path*`）+ `closedVerbs`（`normalize`/`join`/`parse`/`format`/`convert`/`query`）+ `@ofsl.public_method` 遵守 `VIR-023`。
3. **RFC 8089 `file://` 与向量**：覆盖 Windows 盘符 `C:\a\b` ↔ `file:///C:/a/b`、UNC `\\server\share\a` ↔ `file://server/share/a`、POSIX `/` 根路径及 `\` 编码 `%5C`；拒绝相对路径、含 NUL/`%00` 或非法盘符（返 `21000` 段错误码）；配套 `tests/modules/uri/vectors/path-and-file-uri.json` 双轨 P5 向量。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### requirements [场景与优先级]
必须：URI-only 独立消费；URL/Query 原向量保留；相对引用与基址组合；Native/WASM 及 TS/C++ 同向量；旧接口迁移；`v2.12.0` `PosixPath`/`Win32Path` 与 `file://` 互转。排除：ORM、业务路由、RPC、运行时下载及自研协议栈。

### baseline [G0现状与准入]
- [x] **G0准入（通过）**：RFC-0038 已 accepted，批准无 Provider URI 模块及 `network_http→URI` 纯值源码边，授权本仓隔离候选（按 Plan0046 解析）；HTTPURL breaking 切换另批。
- [ ] G0 exact-set（有界）：已核 `ofsl/dsl,cpp,tests,examples,packages` 及固定 Web/Linux 2.10.1 SDK 与 5 份 receipt，禁止 HTTP 调用 URI C ABI 或 WASM 跨实例句柄。

### stages [G1—G5实施顺序]
- [ ] G1：补失败边界/相对引用向量，迁移唯一算法至 URI 内部叶子；保留原 HTTP 专属视图，禁双实现。
- [ ] G2：接 Compiler/IR/IDL/Generator 生成独立 C ABI、TS/C++ SDK 与 Native/WASM（Provider=none）。
- [ ] G3（隔离候选）：完成 URI 矩阵与旧 HTTPURL 差分回归，保留旧 API、固定包与 receipt。
- [ ] G4（隔离包验收）：通过 active owner 与隔离 `profile/build/pack/materialize/readback`，独立前缀检查零源码/workspace 泄漏。
- [ ] G5：用正式 Network 包做 HTTPS/SSE 与 WS 组合 fixture（归属 Network 组合验收，不代签 URI）。

### v212PathAndPromotion [v2.12.0 晋升 activeProfiles 与 PosixPath/Win32Path 实施]
- [ ] **U-P1 晋升前置清零**：清零 G2/G3 Linux mixed readback extra 7 符号与 staged audit，将 `uri` 从 `modules.json` `"stage": "staged"` 晋升入 `activeProfiles` 与 `openfsn.package.json`，同步 `activeGeneratorScope.test.mjs`、`stagedProfileReleaseGuard.test.mjs` 与 `permissionCatalog.test.mjs`，以 `@openfsn/ofsl-uri` 正式 active SDK 交付。
- [ ] **U-P2 `PosixPath`/`Win32Path` 契约与 Core**：在 `uri.ofsl.ts` 新增 `PosixPath`/`Win32Path`（`@ofsl.thread_safe true`、`web=supported`、`requires=[]`，严禁“宿主默认风格”或读取 OS cwd），含 `normalize`/`join`/`dirname`/`basename`/`extname`/`isAbsolute`/`relative`/`parse`/`format`/`toFileUri`/`fromFileUri`，以精细 `public_subject`（`posix_path*`/`win32_path*`）+`closedVerbs`（`normalize`/`join`/`parse`/`format`/`convert`/`query`）+`@ofsl.public_method` 遵守 `VIR-023`。
- [ ] **U-P3 RFC 8089 `file://` 边界与 P5 向量**：Core 实现盘符 `C:\a\b` ↔ `file:///C:/a/b`、UNC `\\server\share\a` ↔ `file://server/share/a`、POSIX `/` 与 `%5C` 编码，拒绝相对路径/NUL/`%00`/非法盘符（返 `21000` 段错误码）；落地 `tests/modules/uri/vectors/path-and-file-uri.json` 并过三端矩阵。

### cutoverChecklist [旧接口迁移与证据]
迁移映射：`HTTPURL.parse/format→URL.parse/format`，`parseQuery/formatQuery→FormQuery.parse/format`，`URLQueryEntry→QueryEntry`。移除旧 active HTTPURL 需独立 major baseline 或治理特批（RFC-0020 排除 Network）。旧 HTTPURL 非空 `(null,0)` 返 `BUFFER_TOO_SMALL`，新普通 anchor `(null,0)` 返 `OK` 填所需长度；预算覆盖 64KiB 字符串、256KiB 结构化输入与 512KiB 输出。`normalizeRequest` 先校验原始 `http://`/`https://` 再复用解析叶子。

### g0ExactSetSources [G0已核实源码、生成投影、测试与 receipt 身份]

| 范围 | 已核实 owner / 身份 | G0 边界 |
|---|---|---|
| Contract/Core/C ABI | `network_http.ofsl.ts` → `network_http.{ir,json}`；`cpp/core/network_http/network_http_url*`；`cpp/c_api/ofsn_network_http.h:86-92` | `ofsn_http_url_{parse,format,query_parse,query_format}` 仍归 `network_http`；`URLParts` 留兼容视图 |
| 固定 SDK 与测试 | Web/Linux `2.10.1` `ofsl-network-http`；`tests/network_http/{native/url_differential_fixture.hpp,urlWasmSmoke.test.mjs}` | 索引根 `dist/<target>/openfsn.index.json`；5 份 `2.10.0`/`2.10.1` `local-component-delivery` receipt 保护只读，`Windows 2.10.1` 缺失 |

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 前置/交付物 |
|---|---|---|
| G0–G1 | 准入核验与共享纯值叶子迁移 | G0 批准；迁移源码和可信向量 |
| G2–G3 | 双轨生成、无 Provider 闭包与矩阵回归 | 独立 SDK/C ABI、URI 矩阵与旧 HTTPURL 差分回归 |
| G4–G5 | 隔离包验收与 Network 组合场景 | `build:profiles`/`pack:sdk`/`materialize:sdk` 独立消费与 HTTPS/WS fixture |
| `v2.12.0` U-P1–U-P3 | 清零 Linux extra 7 晋升 active 与 `PosixPath`/`Win32Path` | `activeProfiles` 晋升、`uri.ofsl.ts`/`Core` 与 `path-and-file-uri.json` 双轨向量 |

### matrixAndCommands [仓内验收矩阵与正式命令]
Win/Linux/Web 三端同向量运行；后续经 `check:compiler`、`check:generator`、DAG 门禁、`test:matrix -- uri`、`build:profiles`/`pack:sdk`/`materialize:sdk`、readback 与独立消费验收。

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

主要风险为归一变化、旧调用方遗漏、静态复用误变跨C ABI、独立包意外携带Provider、旧证据误绑新源码。每项分别由需求向量、exact-set清单、DAG/符号检查、独立包依赖读回、候选身份与结果范围解决。保护冻结包和既有dirty；不以安装/重写第三方或放宽断言解阻。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/uri-plan-gates: 当前接受仅允许本仓无Provider URI隔离候选与共享纯值源码边；HTTPURL旧面breaking切换和跨仓接入不在授权内，须各自另批; bind=feature/uri-core,feature/uri-cutover
- policy/uri-plan-reuse: 原算法/生成/构建/矩阵/包链唯一，同源纯叶子不跨unit调用C ABI; bind=feature/uri-core
- policy/uri-plan-cutover: 候选切换必须核对exact-set和baseline，保护旧固定产物; bind=feature/uri-cutover
- policy/uri-plan-evidence: 仓内独立消费者逐目标验证，历史证据不代替当前候选，URI与Network/app结论分开; bind=feature/uri-delivery

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/uri-core: partial: URI与PosixPath/Win32Path契约/Core/RFC8089互转已实现，Windows x64 + Web 93/93 双端绿；Linux x64 / 集中满额验收未开始; type=code; files=docs/uri/plan/0001-uri-url-module-development-plan.md,docs/uri/spec/0001-uri-url-requirements.md; tests=docs/uri/plan/0001-uri-url-module-development-plan.md
- feature/uri-cutover: pending: HTTPURL/URLQueryEntry旧公开面保持不变；RFC-0038未批准breaking移除或ABI切换，消费者迁移与cutover尚未实施。; type=code; files=docs/uri/plan/0001-uri-url-module-development-plan.md,docs/rfc/RFC-0038-uri-url-module.md; tests=docs/uri/plan/0001-uri-url-module-development-plan.md
- feature/uri-delivery: partial: Phase 2 已晋升 activeProfiles（@openfsn/ofsl-uri）且 Windows x64 + Web 93/93 双端绿；Linux x64 / 集中满额验收及 doc closeout 未开始; type=code; files=docs/uri/plan/0001-uri-url-module-development-plan.md; tests=docs/uri/plan/0001-uri-url-module-development-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/uri-plan-preparation: pending: 本轮文档准备，独立审查与文档门禁另行核对；产品实现和运行验收未执行; covers=policy/uri-plan-gates,policy/uri-plan-reuse,policy/uri-plan-cutover,policy/uri-plan-evidence; reviewed=方案编写者; datetime=2026-12-05T04:30:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

Phase 2 已晋升 `activeProfiles`（`@openfsn/ofsl-uri`）且 `PosixPath`/`Win32Path` 完成，Windows x64 + Web 93/93 双端绿；Linux x64 / 集中满额验收未开始（`draft 0.2.0`）。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保留旧 HTTPURL 兼容面不变，待 Linux x64 与集中满额验收及 `doc closeout`；release 未授权。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Phase 2 完成 `uri` 晋升 `activeProfiles`（`@openfsn/ofsl-uri`）、`PosixPath`/`Win32Path` 契约与 Core 及 RFC 8089 `file://` 互转，Windows x64 + Web 矩阵 93/93 双端绿；Linux x64 / 集中满额验收及 HTTPURL breaking cutover 尚未开始。保留历史 `2.10.1` mixed 证据索引与 proof 归档。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.2.0 (Phase2) | 2026-12-09 | Phase 2 完成 `uri` 晋升 active 与 `PosixPath`/`Win32Path`，Windows x64 + Web 93/93 双端绿；Linux x64 / 集中满额验收未开始。
- 0.1.9 | 2026-12-09 | 扩充 `v2.12.0` `uri` 晋升 `activeProfiles` 与 `PosixPath`/`Win32Path` 实施专节：明确清零 Linux mixed extra 7 符号与 staged audit 前置并交付 `@openfsn/ofsl-uri`；补全 11 个纯值路径方法契约（`VIR-023` 投影、`@ofsl.thread_safe true`、`web=supported`、`requires=[]`）与 RFC 8089 `file://`（盘符/UNC/POSIX/`%5C` 及拒绝规则）双轨 P5 向量，并精炼正文控制体积 < 25 KB。
- 0.1.8 | 2026-12-09 | 补充 `v2.12.0` 演进衔接：纯值路径计算 `PosixPath`/`Win32Path`（禁“宿主默认风格”）及 `file://` URI 互转从 `ofstd/memory` 划归 `uri` 单元承接（严守 `OFSTD-Architecture.md:151`）。
- 0.1.7 | 2026-12-08 | 衔接 Plan0009 `v2.11.0` 晋升路线与 RFC-0040/Plan0050 `@ofsl.target_support web=supported` 标定要求。
- 0.1.6 | 2026-12-07 | 补充0.1.5的旧R2退出码引用：命令exit 1见本地历史记录 `temp/uri-runtime-closure-r2-dec07/linux-native-output/README.md`，原raw日志仅记录符号集合差异、没有外层命令退出码；本轮mixed readback exit 0、expected36全部存在、actual43、missing0、extra7，集合不全等，非strict pass。
- 0.1.5 | 2026-12-07 | 更正0.1.4条目的归属：旧R2 URI-only Linux strict comparator exit 1见本地历史日志 `temp/uri-runtime-closure-r2-dec07/linux-native-output/linux-abi-readback.log`；本轮mixed readback整体exit 0、expected36全部存在、actual43、missing0、extra7为原Runtime alloc/log/clock，exact=false（集合不等）。计划整体G1–G5与正式交付未闭。
- 0.1.4 | 2026-12-07 | 记录mixed Native双目标无Provider闭包及typed/C++矩阵实证，保留Linux多出的7个原Runtime导出与strict exact-set失败；URI整体交付、旧HTTPURL breaking切换未完成或获批。
- 0.1.3 | 2026-12-05 | 记录RFC-0038受限准入及候选授权；将URI矩阵/包验收与未来HTTPURL breaking迁移拆开。
- 0.1.2 | 2026-12-05 | 补充当前源码、生成投影、固定SDK与五个索引包/receipt的有界身份；历史/外部消费者仍须对账，准入与breaking gate保持blocked。
- 0.1.1 | 2026-12-05 | 区分隔离候选准入与旧HTTPURL breaking cutover，记录有界exact-set结果、版本/ABI事实及待核receipt；产品未实施。
- 0.1.0 | 2026-12-05 | 建立独立URI/URL开发计划，明确复用、接口迁移与仓内双轨验收。
