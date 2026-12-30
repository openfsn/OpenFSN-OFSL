---
id: ofsl-plan-0005-filesystem-original-chain-cross-platform
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: _cross-module
version: "1.7.1"
datetime: "2026-12-03T10:35:00+08:00"
---

# title [filesystem 原始编译链同步文件定位读写与 SHA256 真正增量资源交付计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

规划原始编译链的同步文件读写与 SHA256 增量交付。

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

本计划沿 DSL→IR/VerifyIRPass→IDL→Generator→C ABI/SDK→Core→Native/WASM→pack/materialize 唯一链交付 OFSC V6.3 通用文件与增量 SHA，保留旧 API/ABI/布局/语义。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

[RFC-0025](../../rfc/RFC-0025-sync-filesystem-sha256-resource.md) 为 accepted；2026-09-25 已批准 G0 新声明、独立 ABI 与资源上限。Plan0006 于 2026-09-29 签发 ABI_GREEN；本计划旧版的等待签发及全面禁止新增 DSL/生成物限制已过时。2026-10-20 用户明确授权本仓必要合同、实现、生成、测试、公开交付与文档、本地提交，不重审 G0/G1、I0/META §6.6 和既有 351 项批准。

独立crypto module-owner仅表示算法资源归属，不是可信identity；R1公共owner/capability功能证据保留。新增权限与V6.3所需宿主由Plan0049唯一承接，文件由本计划沿原链实施，不补第二owner。SHA不迁移身份；缺可信bootstrap、真实Provider/root绑定或revoke-fence时敏感I/O仍拒绝，不再以任意OS失败零提交作启用条件。

旧候选未证明真增量 SHA 与句柄定位写入；one-shot 保留 live requires/context，proposed 的无 auth 描述不作授权。 2026-10-22补齐独立输出根的浏览器SHA smoke：仅消费layout绑定的generated/wasm/crypto与原Runtime，复用受管Playwright，不自动安装或回退；空输入/abc、probe/短缓冲/retry和原context断言已在真实Chromium通过1/1无skip。公开full与同环境严格读回均exit0，27阶段通过、3含可选skip，metadata incomplete/partial，不能宣称完整CI闭合。旧crypto浏览器卡因H1标题门禁被正式doc update拒绝且禁止直接回退，原件保留，当前用法同步于本计划与Plan0048；这些证据不替代streaming/文件安全/跨平台验收。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

filesystem/crypto、工具链、Runtime/PAL、SDK/pack 与 OFSC 维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

RFC-0025 的 add-only 扩展在本计划内实施：新 mode/range/position 与 SHA resource 通过新增 DSL/IDL declaration、权威 registry 独立 entry 和正式生成物表达；不得原位增加 OpenFileRequest{uri} 字段或改义旧符号。共享编译/生成能力只补本批确证所需缺口，不恢复退役 target，不创建手写 wrapper、第二 Provider/SDK/manifest 真源或 OFSC 专用底层实现。

RFC-0027 与 Decision0002 仍 proposed，不自动 accepted 或实施其替代旧 ABI、去除 one-shot auth 等未决提案；其单真源与禁止薄 Provider 边界仅在与当前用户授权及 accepted 合同一致时复用。RFC-0026 的真实隔离与安全门仍独立验收；功能通过不代表 SECURITY_GREEN、OFSC runtime、跨平台或 release 完成。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 范围 | 允许改动 | 边界与论证 |
|---|---|---|
| 权威合同与 registry | RFC-0020 G2、filesystem/crypto SPEC 与既有 registry 的本批必要同步 | 复用 RFC-0025 和既有批准；不改其他模块、冻结记录或 proposed 状态，避免重复审批与第二真源。 |
| filesystem 公开面 | ofsl/dsl/modules/filesystem、对应正式 IR/IDL/生成 C ABI 与 SDK | 仅新增 mode/position/write entry；旧 OpenFileRequest、open/read/close 和整文件 API 保持布局、签名与原义；共享 FileHandleRef。 |
| crypto 公开面 | ofsl/dsl/modules/crypto、正式 IR/IDL、registry、生成 ABI/SDK | 单一 crypto-owned bounded SHA resource；保留 one-shot live requires/context 及旧签名，复用现有算法后端。 |
| Compiler/Generator | 仅确需的 resource/entry/transport 通用能力、对应模板和 focused tests | 完整生成 active ts/cpp_sdk 与 always-emit Native/WASM；禁名称特判、手写生成头、第二执行循环。 |
| Core/Provider | cpp/core/filesystem、cpp/core/crypto 及现有私有 Provider/资源机制 | OFSL 持真实文件句柄、cursor、权限和 SHA state；envelope 管 owner/liveness，Core 不建第二 registry。 |
| I/O 与授权 | 既有可信context、URI、grant、Provider及tests | 逐操作及提交点重验；参数/授权/撤销拒绝零副作用，OS失败可部分提交且无有效count，不重试/回滚；真实安全另验。 |
| 交付 | 现有 scripts/sdk、共享 manifest writer、pack/materialize、public-only consumer | 新候选独立身份；同候选公开头、库、DLL、WASM、manifest 不混用；不复活 sync-provider/manifest2。 |
| 临时与进程 | 本轮 temp/v63-20261020 各职责目录及 README/原始日志 | 长进程按 PID、ParentPID、CreationDate 记录和复核，串行高内存构建；不清理他人 temp/冻结材料。 |
| 仓库外与发布 | OFSC 仅接口沟通和独立消费，其他仓库与 Junction 只读 | 不修改 OFSC/OFSUI/外部目标，不安装软件、不改 PATH、不 push/发布/部署。 |

| RFC-0031 R1 | `cpp/runtime/ofsn_authority{.h,.cpp,_internal.hpp,_state.hpp,_tokens.cpp,_operations.cpp}`、`ofsn_context.cpp`、`ofsn_context_internal.hpp`、聚合头、既有 CMake/Generator/SDK/freshness 入口及 `tests/runtime` | 用户已批准本仓实现与测试；精确 ABI/写集以 RFC-0031 附录为准。公共 bootstrap 缺可信证明时拒绝，功能夹具不替代真实安全。 |

| R1 工程质量 | `config/ofstd-stl-allowlist.json`、`config/ofslAcceptanceCommands.cjs`及已有CI门禁 | 仅登记本批底层私有存储精确path/category/line，其他132条语义保持；正式R1向量并入既有Plan0048验收入口，不另建执行链。 |
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### governanceAndBaseline [治理与基线]

- [x] **G0**：RFC-0025 accepted、既有 G0/G1、I0/META §6.6 与 351 项批准继续有效，不重审。
- [x] **ABI_GREEN**：Plan0006 2026-09-29 D1 pass 已签发；复用 canonical owner/auth/签名，不重开 cutover。
- [ ] **A0 SSOT**：同步本批必要 SPEC/registry、SHA closed verb 与资源上限；保留旧布局/签名/语义、one-shot requires/context；新能力独立声明/entry。RFC-0027/Decision0002 仍 proposed。
- [ ] **A1 接口与基线**：Plan0049权限基础及所需宿主先行，再补V6.3接口，最后Plan0042集中验收。核实HEAD/dirty owner与旧候选；对齐操作/参数返回/owner/终态/错误/ABI/机器入口，旧API/layout不变；新字段及宿主profile待RFC-0035裁定，不猜测descriptor或补第二模型。

### redAndImplementation [RED 与实施]

- [ ] **B1 SHA RED**：空/abc/多块/零块/二进制、重复 digest、finalize 后 update、失效 owner/异常释放；用独立向量/参考。
- [ ] **B2 文件 RED**：r/w、position/null、短I/O/EOF/零字节、buffer范围、close及授权/撤销；区分副作用前拒绝与OS部分失败，无伪count/重试/回滚；位置未知停止读写仍可cleanup/鉴权close。
- [ ] **C1 正式生成**：DSL→IR/VerifyIRPass→IDL→Generator→ABI/SDK；新旧操作共享 FileHandleRef/envelope；仅补确需通用模板，禁止手写产物、名称特判与第二执行链。
- [ ] **C2 Core/Provider**：SHA复用后端真增量，不缓存完整输入；真实句柄局部I/O，position不改cursor、null按成功count推进，位置未知handle停读写。授权、真实Provider/root安全打开与slot准备先于创建/truncate；同fence重验至I/O终态，缺可信准入仍阻塞。
- [ ] **C3 资源/传输**：envelope管lifecycle、Core管payload，crypto64/fs128及-6副作用前；probe/短buffer中立。成功短写OK+准确count，OS失败可部分提交且count无效，不重试/回滚。cleanup无auth且不调用鉴权close，shutdown回收abandoned资源。

### productAndAcceptance [产品与验收]

- [ ] **D1 集中回归**：先 focused，再按影响运行 ci:fast；Native/全局交付运行 npm run ci，提交前 npm run audit。共享构建一次，最终必需门禁不放宽。
- [ ] **D2 Windows 公开消费**：正式新候选 pack/materialize，公开头+同候选库/DLL public-only Native；不编译 Core/内部 wrapper。核验 exports、声明、manifest/native-assets/API catalog、依赖闭包与缺失/错版本/ABI/篡改准确失败。
- [ ] **D3 分门**：功能/授权修订不等于SECURITY_GREEN；安全仍验可信identity/generation、撤销与逐I/O/fence、根handle隔离和攻击反例。OS部分失败不作授权拒绝，普通进程内/SID不足。
- [ ] **E 交付**：Windows MSVC 先闭环；Native/WASM 同向量与 required 平台分别取证。给 OFSC 提交、新候选唯一根、各包版本、公开入口/ABI/状态合同、日志退出码与进程清理；OFSC 独立验编译器包→V5→C++→真实 Provider，不代签 V6.3 GO/release。
- [ ] **停止门**：旧 API 破坏、范围外 Runtime/PAL/权限模型、第二状态/Provider/manifest、外仓写入、冻结证据改写或退役 target 恢复均停；本批 add-only 声明/生成不构成停止原因。

- [x] 2026-10-21 SHA WASM 独立验收前置修复：普通 `tests/crypto/check-crypto-wasm.mjs` 按 WASM 构建→既有 `scripts/sdk/build-sdk.mjs --module crypto` 编译→fresh package 物化执行，布局参数原样透传；`--run-only` 不隐式构建。原入口本机 3/3，原断言/子限时未变；组合外层预算覆盖原子步骤。crypto 同步文档门禁精确接纳本卡这个已有 SHA owner，不泛化为任意跨模块文档；正式证明以本卡 receipt 为准，RFC-0031、文件安全与跨平台/release 边界不变。

### runtimeAuthorityBatch [R1 公共 Runtime 批次]

- [x] **R1 功能实现**：accepted RFC-0031 的唯一 authority/owner/grant/可信 Context、revoke/commit、资源发布与清理已实现；有效 RED 后 Native/WASM 2/2 无 skip，含 Native 真竞争。独立审查的发布窗口及回调 abort 崩溃已分别复现并修复；正式交付和真实安全仍分验。
- [ ] **R1 交付**：共享头机械导出与 Native/WASM/SDK 物化已接通；filesystem/network_server 正式 profile、fresh公开 Native 消费及filesystem包内WASM/十符号核验通过。full32阶段与同shell严格读回exit0，executionComplete=true，2项可选skip且metadata partial；正式proof沿原命令刷新。完整证据、真实宿主/Provider/隔离、OFSC、平台及release门保持未闭。
- [ ] **R2**：Plan0049权限基础与V6.3所需宿主完成后，由本计划沿G0原链补文件新entry、真实句柄/cursor、prepare-copy-commit及无auth cleanup，再交Plan0042集中验收。OS失败分阶段合同已批、实现/真实验收未完；新增权限/宿主字段按RFC-0035，文件descriptor沿RFC-0031 R2由唯一Compiler owner冻结，不整体接受R2候选。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| A0/A1 | 复用已签 ABI_GREEN/既有批准，同步 SSOT 并对齐 OFSC 接口 | 本批实施前 | add-only 合同、registry 与精简接口表；不重审历史批准 |
| B/C | 按资源 owner 隔离 SHA 与文件写集，统一生成后集成 | 合同与 RED 稳定后 | 真增量 SHA、真实句柄定位读写、状态/错误/权限回归 |
| D | 集中必要门禁并正式构建/pack/materialize 新 Windows 候选 | 代码集成后 | 同候选 public-only Native 消费、机器入口与准确失败证据 |
| E | 分平台 receipts、OFSC 独立消费与正式安全/release 门 | 按各门真实依赖推进 | 各自结论；本机通过不外推其他目标 |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解与停止条件 |
|---|---|---|
| 算法owner误当可信identity | 绕过文件授权 | SHA不迁移身份；复用R1，新增权限与所需宿主由Plan0049承接。可信bootstrap、真实Provider/root隔离与revoke-fence未验时不开放敏感route，禁止第二owner。 |
| proposed 提案被当作 accepted | 错改旧 SHA auth 或替代旧 ABI | 仅 RFC-0025/既有批准/最新用户指令授权 add-only；RFC-0027 与 Decision0002 状态不变，旧签名/layout/语义回归。 |
| truncate/write与撤销或OS失败 | 越权提交或错误假报零副作用 | 准备先于I/O，同fence重验；拒绝零副作用，OS失败如实报错可部分提交，无有效count/重试/回滚；位置未知停读写。 |
| 第二资源状态真源 | cursor、owner 或 SHA state 不一致 | envelope 唯一 lifecycle；OFSL Core 管真实 payload；OFSC 仅 opaque token，禁缓存全部内容模拟。 |
| 输出 probe 消费终态 | retry 重复/丢失数据或 digest | prepare/copy/commit，容量不足不推进；精确覆盖二次调用与异常 cleanup。 |
| 新旧候选混用 | 假阳性消费与旧 evidence 被污染 | 新候选独立生成/打包，同源头/库/DLL/WASM/manifest；旧 B/S48/F receipt 原字节只读。 |
| Windows 通过被外推 | 误宣称跨平台、安全、OFSC 或 release | 平台/功能/安全/runtime/release 分门记录；无 receipt 不标通过。 |
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### governanceRules [治理规则]

- policy/original-chain-only: Plan0005 不新增或变更公开 ABI；另行批准的未来公共面必须沿唯一原链物化；bind=feature/filesystem-contract
- policy/pre-abi-green-readonly: 历史只读门仅保留证据；已签 ABI_GREEN 不再阻塞本批授权；bind=feature/governance
- policy/abi-green-prerequisite: 复用已签 Plan0006 owner/auth/签名；新 entry 正式链增量生成，不重审；bind=feature/governance,feature/filesystem-contract,feature/sha256-streaming
- policy/a1-not-product: A1 只定位真实缺口；实施由最新明确用户授权及 accepted RFC-0025 承接，RED 通过不代表产品 GREEN；bind=feature/governance,feature/filesystem-contract,feature/sha256-one-shot
- policy/baseline-integrity-first: 保留 dirty owner 与既有 lifecycle/异常保护基线；旧冻结证据不改写，新增实现使用新候选；bind=feature/governance,feature/canonical-delivery
- policy/version-axes-separated: 产品/C ABI/schema/候选/采用独立记录，不强制各包版本锁步；bind=feature/governance,feature/canonical-delivery
- policy/rfc0026-compat-reconciliation: 保留旧 API/ABI/layout/语义，新声明独立 entry；proposed RFC 不授权替旧面/去 auth；bind=feature/governance,feature/filesystem-contract,feature/sha256-one-shot

### lifecycleAndIoRules [生命周期与 I/O 规则]

- policy/single-filesystem-resource: 唯一 FileHandleRef/generated envelope；add-only 新操作共享其 lifecycle，禁第二文件 handle/SDK/registry；bind=feature/filesystem-contract,feature/filesystem-core
- policy/abi-baseline-first: 记录旧公开输入并验证旧布局/签名/语义保持；新增 mode/range/position 走独立 entry，不原位扩 OpenFileRequest；bind=feature/filesystem-contract,feature/filesystem-core
- policy/c-symbol-exact-set: cSymbol 由权威 DSL/registry 派生并验证唯一性及 unit/header/artifact 映射；保留 one-shot ofsn_sha256 当前 requires/context；bind=feature/sha256-one-shot,feature/sha256-streaming,feature/filesystem-contract
- policy/canonical-context-lowering: requires 非空的 canonical entry 借用 context 在 index 0，owner 不兼任 auth；通用生成链增量支持新声明，禁手写 symbol/header；bind=feature/filesystem-contract,feature/sha256-streaming
- policy/owner-auth-separation: owner/liveness/wrong-owner/instance isolation 复用 Plan0006 G0-3A；资源不保存借用裸 context，cleanup 不隐式调用敏感 close；bind=feature/filesystem-core,feature/filesystem-security,feature/sha256-streaming
- policy/single-lifecycle-authority: envelope 独占 lifecycle，Core 仅管理真实 Provider/hash payload；crypto owner64/fs owner128 与既有 -6 副作用前失败，终态回收；bind=feature/filesystem-core,feature/sha256-streaming
- policy/transport-commit-lowering: read/digest prepare/copy/commit，probe 与容量不足不消费 cursor 或 finalize 状态；bind=feature/filesystem-core,feature/sha256-streaming
- policy/write-commit: 显式position不改cursor，null成功按count推进；短写OK+准确count，参数/授权/撤销拒绝零副作用；OS失败如实报错可部分提交、count无效，禁重试/回滚/整文件补偿；位置未知停止读写但可cleanup/鉴权close; bind=feature/filesystem-core
- policy/provider-private-boundary: 复用现有私有 Provider 与真实持久句柄；未批准公共 Runtime/PAL 扩张停止对应项，禁第二 Provider 包；bind=feature/filesystem-core
- policy/destructive-open-stop: 创建/truncate前完成授权、根handle安全及slot预留，同fence重验；缺可信bootstrap/授权仲裁/目标隔离仍阻塞，不以任意OS错误零提交作启用条件; bind=feature/filesystem-security
- policy/per-io-auth: 每次 I/O 重验 scope/expiry/revocation/generation 与 Provider 生命周期；静态权限/SID 不等于安全隔离；bind=feature/filesystem-security

### deliveryAndEvidenceRules [交付与证据规则]

- policy/sha-context-separation: one-shot 保持 live requires/context 与旧签名；增量只归 crypto 单一 bounded resource，复用既有算法后端；bind=feature/sha256-one-shot,feature/sha256-streaming
- policy/sha-streaming-independent: SHA 是本计划独立 owner 工作包，create/update/finalize/cleanup 通过正式 add-only 链交付；禁缓存全部 chunks 再 one-shot；bind=feature/sha256-streaming
- policy/consumer-manifest-owner: manifest/API 元数据只由现有权威 writer/registry 派生，pack/materialize/readback 分验，不创建 sync-provider/manifest2；bind=feature/canonical-delivery
- policy/no-hidden-fallback: OFSC 仅 opaque token 与 Node 形状/编码/错误映射；禁底层 fs/crypto 实现、FFI/sidecar/fallback、退役 target 或手工 wrapper；bind=feature/ofsc-consumer
- policy/evidence-ceiling: 本地功能、public-only 消费、平台矩阵、OFSC runtime、安全与 release 分门；未运行/失败/跳过独立报告；bind=feature/cross-platform,feature/canonical-delivery
- policy/security-claim-ceiling: FILESYSTEM_FUNCTIONAL_GREEN及合同修订均非SECURITY_GREEN；安全仍依可信identity/revocation/提交仲裁、根handle隔离和攻击反例; bind=feature/filesystem-security,feature/cross-platform

- policy/module-owner-not-identity: crypto module-owner 非可信身份；缺公共 owner/capability 按 Plan0006 停止、另立 Runtime/PAL RFC，不补第二模型；bind=feature/sha256-streaming,feature/filesystem-security
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/governance: partial: 已复核 accepted RFC-0025 与已签 ABI_GREEN、最新实施授权；本计划范围修订不自动接受 RFC-0027/Decision0002，必要 SPEC/registry 待同步; type=doc; files=docs/rfc/RFC-0025-sync-filesystem-sha256-resource.md,docs/_cross-module/plan/0005-filesystem-original-chain-cross-platform-plan.md; tests=.openfsn/aiaudit
- feature/filesystem-contract: pending: 保留 FileHandleRef 和旧 API/ABI，增量生成 mode/position/write 独立声明与 entry; type=code; files=ofsl/dsl/modules/filesystem,ofsl/registry; tests=tests/modules/filesystem
- feature/filesystem-core: partial: 七接口Native/Browser定位读写、Context/预算/撤权/cleanup已验；其余平台与完整验收保留; type=code; files=cpp/core/filesystem; tests=tests/modules/filesystem
- feature/filesystem-security: blocked: Windows根锚定/Browser MEMFS可信应用已验；R1复用原撤权关闭接入SQLite Session；强保护Bind仍-5，guest隔离及平台安全待验; type=code; files=cpp/core/filesystem,cpp/runtime; tests=tests/runtime/authorityContract.test.mjs,tests/framework/filesystem-permission-context.mjs,tests/database/**
- feature/sha256-one-shot: partial: 旧签名/requires/context本机双轨已验；完整平台另验; type=code; files=cpp/core/crypto,ofsl/dsl/modules/crypto; tests=tests/crypto/check-crypto-native.mjs,tests/crypto/check-crypto-wasm.mjs
- feature/sha256-streaming: partial: 真增量/64槽/cleanup本机双轨已验；owner非身份，完整平台另验; type=code; files=ofsl/dsl/modules/crypto,cpp/core/crypto; tests=tests/crypto/check-crypto-native.mjs,tests/crypto/check-crypto-wasm.mjs
- feature/canonical-delivery: partial: filesystem两轨目录/包闭包及公开C++/TS已验；新HEAD完整候选待验; type=config; files=scripts/sdk; tests=packages/ofsl-consumer-kit/test
- feature/ofsc-consumer: blocked: 由 OFSC 独立完成编译器包到真实 Provider 运行，本仓只交付公开合同与资产，不代签 V6.3 GO; type=doc; files=docs/_cross-module; tests=docs/_cross-module/decision/0002-ofsc-consumes-canonical-filesystem-contract.md
- feature/cross-platform: pending: Windows MSVC 首闭环；Native/WASM 与各 required 平台分别取证，无 receipt 不标完成; type=code; files=tests/modules/filesystem,tests/framework/matrix-runner.mjs; tests=tests/modules/filesystem/matrix.manifest.json,tests/framework/matrix-runner.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### closeout-batch-b07b02f5adfa9ba9 [本批验收记录]

- test/closeout-b07b02f5adfa9ba9: pass: verified AcceptanceProofV1; receiptId=sha256:b07b02f5adfa9ba9349bfb5ddf43c36236648339c8436322fdab80e1c157d850; receiptRef=.openfsn/aiaudit/TrustLoop/AcceptanceCloseoutReceipts/b07b02f5adfa9ba9349bfb5ddf43c36236648339c8436322fdab80e1c157d850.json; proofHash=sha256:2ce8c9a1bda0d7b9d2317b2301d7a33e53c7a485716ae4e173fdc75a838eb402; proofRef=.openfsn/aiaudit/TrustLoop/AcceptanceProofs/2ce8c9a1bda0d7b9d2317b2301d7a33e53c7a485716ae4e173fdc75a838eb402.json; commandId=ofsl.plan0048-independent; commandSpecHash=sha256:60bffff4bc130315255fa09edf16617617d431aa93efbeb07a112706bd0a327e; scope=changed-set; tests=tests/runtime/authorityContract.test.mjs,tests/crypto/check-crypto-native.mjs,tests/crypto/check-crypto-wasm.mjs; covers=policy/original-chain-only,policy/pre-abi-green-readonly; reviewed=proof-verifier; datetime=2026-10-22T19:04:07.633Z

### previous-acceptance-records [先前验收记录]

- test/plan-v1-5-document-validation: blocked: 7 份文档 valid 且 proof 刷新成功；scoped audit 仅因既有 resource-handle-lifetime 锚点回归 exit 1，未运行产品测试; covers=policy/baseline-integrity-first,policy/evidence-ceiling; reviewed=Codex-main; datetime=2026-09-28T04:50:07+08:00
- test/plan-v1-5-scope-review: pass: 最终独立复核无 P0/P1/P2；仅覆盖 v1.5.0 文档，未运行产品测试; covers=policy/pre-abi-green-readonly,policy/abi-green-prerequisite,policy/evidence-ceiling; reviewed=GPT-6-Luna-final; datetime=2026-09-28T04:42:18+08:00
- test/plan-v1-4-independent-review: pass: 当前 v1.4.0 最终只读复核无 P0/P1；RFC-0026 二分兼容、owner/auth、production V2、保护 GREEN/canonical RED 和分层 claim ceiling 已对齐，结论仅覆盖方案文本; covers=policy/rfc0026-compat-reconciliation,policy/owner-auth-separation,policy/security-claim-ceiling; reviewed=GPT-6-Luna-independent-final; datetime=2026-09-28T02:26:03+08:00
- test/postedit-contract-review: fail: superseded；此前 pass 误把未发布候选 ABI baseline 当作正式 ABI，并据此要求保留或分类旧面；本次纠正为唯一 canonical v1 C API `ofsn_sha256`，不构成实现或产品 GO; covers=policy/a1-not-product,policy/single-filesystem-resource,policy/c-symbol-exact-set,policy/evidence-ceiling; reviewed=Codex-main; datetime=2026-09-27T07:31:00+08:00
- test/independent-plan-review: fail: superseded；历史复核发现 lowering/lifecycle/Runtime 阻塞，并误判候选 ABI。A1 只固定 baseline/真实 RED；本记录不证明产品 GO; covers=policy/a1-not-product,policy/single-filesystem-resource,policy/abi-baseline-first,policy/destructive-open-stop; reviewed=GPT-6-SOL-independent; datetime=2026-09-27T05:54:41+08:00
- test/product-implementation: blocked: 未开发产品代码，RFC 接受、A1 baseline/RED 与 P0 停止门前保持 blocked; covers=policy/a1-not-product,policy/transport-commit-lowering,policy/write-commit,policy/per-io-auth; reviewed=Codex-main; datetime=2026-09-27T05:54:41+08:00
- test/release-go: blocked: 未执行平台矩阵、OFSC runtime、GO 或 release; covers=policy/no-hidden-fallback,policy/evidence-ceiling; reviewed=Codex; datetime=2026-09-27T04:17:29+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

R2七接口当前Windows可信应用/Browser易失切片已实现并完成定向公开消费，正式交付与安全总门未完成。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

汇合Plan0049当前权限与宿主切片，闭合集中CI/audit/hooks，按新HEAD完成Plan0042全新候选；不代签OFSC V6.3与未准入平台。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

原AcceptanceProofV1及scope原件保留。七同步接口已沿DSL→IR2.1/IDL2.1.0→生成C ABI/SDK→唯一Core/Runtime资源表→真实Provider闭环；Native定位/rename/撤权/预算、真实Browser MEMFS、公开C++ SDK经DLL及严格File.ts经verified OfslContext和真实WASM均得XYcdef。2026-12-03完成Botan配置缓存修复（`cmake/botan_configure.py` 仅在生成物字节真实变化或上游失败时更新 `mtime`，新增 `tests/native/botanConfigureCache.test.mjs` 4/4 PASS 并接入 `tests/crypto/check-crypto-native.mjs`）。真实Browser生命周期见temp/p49-development-20261023/resumed-cdp-lifecycle，文件与公开消费见resumed-seven、resumed-managed-context。集中工程与全新Source完整候选结果统一见Plan0045；系统sleep/BFCache、强隔离、其他required平台、复合资源、OFSC外部验收与正式release分列未完成。

本批在 `tests/crypto/check-crypto-wasm-browser.mjs` 原入口显式启用 `--browser-modules=config`，用真实受管 `File.readAsync` 返回的字节调用 Config：Windows Chromium 151 G3 中许可读取成功；拒绝读取后不调用 `Config.replace`；坏 JSON 与超预算 replace 均失败并保留旧配置值。Firefox/WebKit仅运行 Config 核心向量，未运行 G3。Config 与 Filesystem 均为 2.10.1/development、无 `formalReceipt`，此结果不构成正式包验收；Crypto 默认入口原运行目的仍适用。证据见本地历史临时日志 `temp/config-uri-candidates-20261205/final-dec06/config-browser-retry.log` 与[Config 原计划](../../config/plan/0001-config-module-implementation-plan.md)。

### nextSteps [下一步]
> 要求：说明当前阶段允许执行的下一步及其前置条件。

1. RFC-0031已获用户批准本仓实现与测试；沿Plan0048和本计划推进R1公共Runtime，再接R2文件正式新entry，既有G0/G1/351与SHA批准不重审。
2. 纯SHA不迁移身份；宿主owner为OFSL，真实保护运行体、认证/隔离及Provider零提交证据仍待验。缺原语的写入/截断在副作用前拒绝，功能夹具不当安全通过。
3. 原失败及B/S48/F冻结证据保留；本机功能、公开消费、OFSC、跨平台、安全与release分验。上一批full/readback虽exit0仍含3项skip与partial metadata，不能代签本批完整CI。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.7.0 | 2026-10-22 | RFC-0031 获批本仓实施测试，锁定 R1 Runtime 写集与有效行为 RED；保留 R2、真实安全和全部原验收目标。
- 1.6.4 | 2026-10-22 | 同步受管输出根与Playwright浏览器门禁；full/readback仅部分覆盖，旧浏览器卡标题门禁阻塞，原文件目标与安全边界保留。
- 2026-10-21 1.6.3：同步用户恢复 Plan0048 非 RFC-0031 实施授权及 SHA 真增量、本机双轨/生命周期和 fresh 消费已验证事实；两个 SHA feature 保持 partial 待主控正式绑定，保留完整文件/交付/平台目标、文件安全 blocked、proposed 状态和历史证据。
- 2026-10-20 1.6.2：按最新用户要求停止现有实施，转 Plan0048 完整开发方案、AI 审计后再决定；此前 A 仅部署方向；明确 fullCIr01 失败、最新源码未验及 WASM owner teardown 未闭环，保留历史验收原文。
- 2026-10-20 1.6.1：链接 RFC-0031 proposed，保留部署、公共合同与准入待裁定及缺可信原语文件写入 blocked；记录 SHA Windows 局部通过与完整候选 CI、TS/WASM owner destroy 兜底未闭环，不迁移身份或改写历史验收。
- 2026-10-20 1.6.0：依据 RFC-0025 accepted、Plan0006 已签 ABI_GREEN 与用户最新授权，纳入 add-only DSL/registry/生成链、真增量 SHA 与文件句柄定位读写；保留旧签名/布局/语义与 one-shot requires/context，不自动接受 RFC-0027/Decision0002，旧验收证据不变。
- 2026-09-28 1.5.1：同步 RFC-0028 accepted canonical Context 单符号决策；Plan0006 ABI_GREEN 前 filesystem 产品继续只读阻塞。
- 2026-09-28 1.5.0：将 Plan0005 改为 Plan0006 `ABI_GREEN` 与 canonical artifact/contract 冻结后独立启动；ABI_GREEN 前只允许只读准备；禁止改共享 Compiler/Generator/registry/生成物；删除与 Plan0006 B0-B4/C2 并行实施安排，并同步 SHA、功能、安全、OFSC 与 release 的后续 claim ceiling。
- 2026-09-28 1.4.0：增加 dirty 基线保护、版本五轴、owner/auth 分离、保护 GREEN/canonical RED、功能/安全 claim ceiling 与分平台 receipt；SHA streaming 拆为独立工作包。
- 2026-09-27 受管纠正：1.3.0 中 SHA ABI baseline 的发布状态判断有误，误将未发布候选当正式 ABI；该判断已 superseded。当前仅 canonical v1 C API `ofsn_sha256`，首发 semver `1.0.0`；v1 为标签归一，非 ABI 回滚。本次文档更新不构成代码实现或产品 GO。
- 2026-09-27 1.3.0：写回 GPT-6-SOL live-source P0；固定既有 `FileHandleRef` 为唯一公开资源，补 generated lowering、单 lifecycle authority、两阶段 commit、Provider/Runtime 停止门与 SHA 双 ABI baseline。
- 2026-09-27 1.2.0：写回复核 P0/P1；固定单一 resource registry、二阶段输出、写入/close/identity、revoke/truncate 顺序、Runtime/PAL 边界和共享 manifest writer。
- 2026-09-27 1.1.0：写回三路独立审计 findings；补 destructive-open 提交边界、完整 I/O、envelope/payload 所有权、one-shot/streaming SHA 分离、materialize/pack/loader 与 active matrix 门。
- 2026-09-27 1.0.0：建立 filesystem 原始主链跨平台改造计划；禁止薄适配第二语义源，开发保持暂停。
