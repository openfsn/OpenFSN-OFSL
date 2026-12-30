---
id: ofsl-ofstd-v1-0-0-release-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: _tooling
version: "6.1"
datetime: "2026-08-23T03:22:39+08:00"
---

# title [OFSTD v1.0.0 正式发布计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 以 v0.9.0 GO 为唯一直接前置 |
| `overview` | 正式发布目标、非目标和冻结边界 |
| `scope` | 发布面、证据层级与当前工具事实 |
| `implementationPlan` | 与 feature 一一对应的发布步骤 |
| `timeline` | 可并行构建/复验与串行冻结/GO |
| `risks` | NO-GO、回退、恢复和并行停止条件 |
| `structuredRules` | 发布完整性、摘要与 claim ceiling 规则 |
| `featureList` | 待实施的发布 feature |
| `acceptanceRecords` | 当前 GO/NO-GO 状态 |
| `currentStatus` | 发布阶段与完成定义 |
| `versionHistory` | 文档版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSTD v0.9.0 Module Migration/Gates Plan](./0032-ofstd-v0-9-0-module-migration-gates-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本计划是 OFSTD 路线“批次 E”的第三段和正式发布收口：只有 `v0.9.0` 的模块迁移、唯一 usage gate/allowlist 与完整回归作出同一 commit 绑定的 GO 后，才冻结 `v1.0.0` release candidate；随后完成版本同步、可重复构建、Native/WASM 双轨、全部启用 SDK/package/materialize、fresh/offline consumer、兼容回归、IDL/ABI/capability baseline、artifact manifest、audit report、SHA-256 摘要及正式 release GO/NO-GO。最终绑定采用两阶段协议：干净 release source commit `S` 生成并验证真实制品、报告和 gate receipts，归档 commit `F` 只承载受管版本归档并由只读 verifier 复核；`manifest.gitCommit` 与每个 gate receipt 的 `commit` 均表示 `S`，不表示 `F`。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前仓库已有 `npm run ci`、`npm run build:all -- -- --version <semver>`、SDK pack/materialize/offline、version-sync、baseline diff、artifact manifest、audit report 与 release gate；但 live `build:all` 和 release profile 仍以既有模块为中心，`scripts/release/module-profiles.mjs` 当前只允许 `crypto|filesystem`，independent install 也尚不支持 `ofstd`。这些缺口必须已由 v0.8 验收基础设施闭合并在 v0.9 后保持通过；若进入 v1 时仍存在，v1 直接 NO-GO 并退回对应前序 feature，禁止复制一个临时 OFSTD release 脚本。

当前受管完整性机制是 artifact/consumer manifest 内的十六进制小写 SHA-256；没有发现已经治理和实现的 detached signature、Sigstore、GPG 或等价签名链。因此本计划只要求“按现有机制生成并复验 SHA-256 摘要”，不得把 checksum 描述成数字签名。若 v1 前另有 Accepted RFC 和唯一签名实现，则本计划消费该机制；不得在发布阶段临时引入第二套签名系统。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSTD/OFSL release owner、Compiler/Generator/Runtime、Native/WASM、active TS/C++ SDK与包维护者、CI/AIAudit审计者和外部消费者。Node/PHP/Java/Python按RFC-0019 frozen，不属于v1默认release交付面。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

**目标**：把 v0.9 GO 的唯一候选完整、可重复、可离线消费地发布为 `OFSTD v1.0.0`，冻结只增不改的 ABI/IDL/capability 基线，生成可校验制品与报告，并给出单点串行 GO/NO-GO。

**非目标**：v1.0.0 release 阶段 MUST NOT 新增、删除、改签名或重设计 API；MUST NOT 修补 Core 算法、资源/线程语义、普通模块迁移或业务功能；MUST NOT降低/skip required gate；MUST NOT 为赶发布引入 shim、fallback、临时 allowlist、第二套 package/release/signing 机制。发现设计/API/实现/迁移缺口必须 NO-GO 并退回拥有该事实的 v0.1–v0.9 版本，修复后重新冻结候选和重跑全部发布证据。

本计划定义未来正式发布流程，不授权当前任务执行 push、tag、npm/Maven/PyPI/Composer publish 或部署。实际外向动作必须在技术 GO 后由维护者显式授权，并使用现有凭据管理；任何凭据不得写入仓库、日志或 manifest。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### hardPrerequisite [唯一启动前置]

Plan 0032 必须记录 `test/v0-9-go: pass`，并提供单一干净 commit、OFSTD usage gate/allowlist 版本、全部迁移波次、重跑后的 v0.8 完整验收、full CI 和交付证据。`feature/docs-v1-handoff: done` 只表示 M5 文档交接完成，不替代该 GO 记录；在 `test/v0-9-go: pass` 前本计划保持 locked，所有 12 个 feature 保持 pending。启动 checkout 必须精确等于或仅含预先批准的 release metadata 变更；任何 Core/契约/Generator/迁移源差异都使前置失效。

### releaseSurfaces [正式发布面]

| 发布面 | 必须制品/证据 | 失败含义 |
|---|---|---|
| 版本域 | OFSTD/公共 package/Runtime/consumer manifest 版本同步；IDL/IR/registry 版本域不误绑 package semver | NO-GO，退版本 SSOT owner |
| Compiler/Generator | DSL→IR→IDL、全部派生面 clean 两次生成一致，`--check` 通过 | NO-GO，退 v0.1/对应实现版本 |
| Native | 受管平台/架构动态/静态库与C ABI/C++ SDK资产 | required平台缺失即NO-GO；冻结binding不得进入默认制品 |
| WASM | 独立 OFSTD wasm、JS glue、exports、浏览器 runtime | 任一 required 浏览器/exports/multi-wasm 失败即 NO-GO |
| SDK/package | registry 启用的所有 target、包 metadata、prebuild、materialized SDK | 不能因 tier 标签漏掉已承诺交付物 |
| consumer | fresh/offline 安装、加载、全能力 smoke、版本/摘要/路径隔离 | repo fallback/缺包/摘要不符即 NO-GO |
| 兼容性 | v0.8/v0.9 corpus、ABI/IDL/export/capability add-only、旧候选消费者回归 | breaking/行为回归即 NO-GO |
| 治理报告 | `S` 上生成的 `artifact_manifest.json`、`audit_report.json`、baseline diff、build report、AIAudit proof；`F` 上的受管归档 | schema/source-commit/摘要/required gate 或 archive verifier 不完整即 NO-GO |

### versionAndBaselineFreeze [版本与基线冻结]

- package release 版本使用 `1.0.0`；IDL Schema、IR Schema、registry contract version 继续各自独立，除非已有前序 Accepted RFC/实现要求，不得为了数字整齐改成 `1.0.0`。
- 版本唯一真源必须来自 v0.1.0 已验收的 version/manifest 机制；现有 `scripts/quality/check-version-sync.mjs --version 1.0.0` 用于机械核对公共 package 和 consumer manifest，不得在每个模板手填版本。
- IDL、C API symbols 与 WASM exports 按 `baseline/{idl,abi}/1.0.0/**` 冻结。v1.0.0 发布后永久不可覆盖；未来 minor/patch 只允许 add-only，breaking 进入未来 major + RFC。
- capability 名称、编号、version 和 target 支持矩阵随候选冻结；运行时必须拒绝未知/不兼容 capability，不允许发布脚本改写能力声明。

### liveToolingTruth [当前工具事实与最终入口条件]

| 入口 | live 事实 | v1 使用条件 |
|---|---|---|
| `npm run ci` | 已存在 full profile；文档明确其不等于 release gate | required 回归，之后仍须 formal gate |
| `npm run build:all -- -- --version 1.0.0` | 已存在；artifact version gate 现在接受显式 `--module` 并传递当前 profile | 仅当 v0.8 已将完整 build/release 链 registry/profile 驱动且覆盖 OFSTD 时可作为正式入口；当前仍不可据此声明 GO |
| `npm run pack:sdk`、`npm run materialize:sdk` | 已存在，按 module/target registry 物化 | OFSTD 登记完整后复用，不创建 OFSTD 私有 pack |
| `node tests/build/check-independent-install.mjs` | 已存在 active consumer gate | 正式证据必须执行真实 pack/install/smoke；历史 export/repro 脚本属于 frozen 兼容资产 |
| `scripts/quality/check-version-sync.mjs` | 已支持无 `--module` 的全局校验及 `--module ofstd` 的现有 `sdkCompositions.ofstd` profile 校验；按 manifest 的 module/target 字段闭合边界 | 必跑 `--version 1.0.0 --module ofstd`；strict 仍要求真实 OFSTD profile package 与 consumer manifest |
| `scripts/release/diff-baseline.mjs` | 已存在并接受 `--module=ofstd`（canonical profile=`foundation`）的 baseline 选择 | 正式 gate 仍必须显式选择 against/first release，并等待 OFSTD formal profile 完整闭合 |
| `scripts/release/release-gate.mjs` | 已接受 `--module=ofstd`（canonical profile=`foundation`）并会执行 OFSTD usage/package/matrix 相关 gate；禁止 `--quick` | OFSTD formal profile 仍未闭合，required Native/browser/consumer/full regression 与最终 source/archive binding 未齐；当前不可据此声明 GO |
| artifact manifest/audit report | 已有 schema 和生成器；`S` 上生成并绑定 clean source，且必须消费预先存在于 `S` 的 `reports/release/<version>/source-declaration.json` anchor；`F` 只归档，不重生成 | 必须覆盖 OFSTD 全制品/required gates，不手写 JSON；manifest、audit gate receipts、build report 的 `releaseBinding` 必须一致，由 `F` 上只读 verifier 复核 source binding、摘要和归档拓扑 |

### evidenceLevels [证据层级与 claim ceiling]

| 层级 | 证据 | 允许声明 |
|---|---|---|
| R0 | v0.9 GO 可验证、candidate frozen | “允许开始 release build” |
| R1 | 版本同步和 clean reproducible generation/build | “release source/build 输入已闭合” |
| R2 | 单个平台/轨道/SDK package 通过 | 仅该 lane artifact ready |
| R3 | 全部 required 双轨、SDK/package/materialize、consumer/compat 通过 | “完整制品候选 ready”，未正式 GO |
| R4 | 在 clean source `S` 上 baseline、manifest、SHA-256、audit/full release gate 通过，并在 clean archive `F` 上只读 final archive verifier 通过；`S` 为 `F` 祖先且归档 diff 只命中白名单 | “technical release GO” |
| R5 | 获显式授权后完成外向发布并从公开制品做 post-publish smoke | 才可声明“OFSTD v1.0.0 已正式发布” |

`R4` 不自动授权或证明 `R5`；局部平台、历史 manifest、手工 checksum、未提交/跨 source commit 报告、`--quick`/skip 输出，以及在 `F` 上重生成报告的输出，都不能升级为 technical GO。`F` 只验证归档，不重跑会改写 manifest/audit 的 formal gate。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

以下 12 个步骤与 `featureList` 一一对应。`releaseFreeze` 必须最先串行完成；`nativeArtifacts` 至 `compatibilityRegression` 可在互斥 staging 目录并行推进。WASM、SDK、consumer、compat lane 可在对应制品已就绪且不伪造缺失 Native 依赖证据的前提下继续收集 R1/R2/局部证据，但该并行不改变 `META-Acceptance` required Native matrix，也不把 x86 checkpoint 变成正式 release scope；缺失 required Native receipts/readback 时，R3/R4、final manifest、formal gate 与 technical GO 均保持 NO-GO。`baselineFreeze`、`manifestIntegrity`、`formalReleaseGate` 与 `releaseGoArchive` 必须按顺序单点串行。

### releaseFreeze [feature/release-prerequisite-freeze]

- [x] 核验 Plan 0032 的 v0.9 GO、commit、allowlist、所有迁移/回归和 v0.8 复验；确认无 pending/blocked/临时豁免/双路径。clean source checkpoint 的 `--write` 已生成同一 `reports/release/1.0.0/ofstd_release_freeze.json`；模型修复 commit=`ea267e041bca77b39021a0d38a4625bd63a8dd9c` 后，在 freeze record commit/head=`1080518197b02fd3bead655e6db00fefdb4d0d26` 执行 `node tests/ofstd/release/check-prerequisite-freeze.mjs --refresh` exit 0，随后 checker exit 0/GO，source=head=`ea267e041bca77b39021a0d38a4625bd63a8dd9c`。该项关闭 release prerequisite freeze；不构成 V1.0.0 technical GO。

### versionSync [feature/version-sync]

- [x] 通过 v0.1 已验收版本 SSOT 将 OFSTD/公共 package/runtime/生成 SDK/consumer manifest 的 package release version 统一为 `1.0.0`；version/materialization commit=`5e9760dcf195acba0be8105c19ea2f21134313ca`，model fix commit=`ea267e041bca77b39021a0d38a4625bd63a8dd9c`。显式 `--module ofstd` 从现有 `sdkCompositions.ofstd` 推导 contract units/active targets；strict checker exit 0，14 个 source/materialized package 与 consumer manifest 13 个 package 同步；focused regression `node --test tests/ofstd/release/release-prerequisite-freeze-model.test.mjs tests/release/versionSync.test.mjs tests/release/buildAllFoundationStages.test.mjs tests/cmake/ResolveCmakeTools.test.mjs` exit 0、44/44 pass。`dist/sdk` 已有 active TS/C++/WASM/native consumer evidence，frozen Node/PHP/Java/Python 未进入默认 materialized artifacts。该 batch 关闭 version-sync/materialization closeout，但不关闭后续 `feature/sdk-package-materialization` 或 V1.0.0 technical GO。

### reproducibleBuild [feature/reproducible-release-build]

- [x] 从干净 checkout 和受管工具版本在两个独立 `temp/**` release sandbox 执行相同 Compiler/Generator/build，比较 IR/IDL/header/glue/SDK/exports 和可确定制品；记录允许的编译器时间戳/平台差异字段。不得依赖 sibling、全局未声明包、网络 fallback 或工作区缓存证明可重复。foundation 专用 `generator/templates/foundation/wasm-exports.cmake.ejs` 已加入受控 `_free` runtime export，与 JS/WASM 实际契约对齐；MSVC native compile/link/static archive 规则已接入 `/Brepro`、`/experimental:deterministic` 与 `/pathmap:${OFSL_ROOT}=.`，用于约束 path hash 与 object stamp。clean HEAD `23e5223296a0` 完整 `check-reproducible-build.mjs --version 1.0.0 --module ofstd` 已返回 GO；该结论只关闭 reproducible double-clean，不构成 V1.0.0 technical GO。

### nativeArtifacts [feature/native-release-artifacts]

- [ ] 按`META-Acceptance`与实施时registry/release profile并行构建required Native动态/静态库、C ABI/C++ SDK；运行ABI、sanitizer与smoke并产出toolchain/平台/arch/sha256/size证据，同时证明冻结binding未被默认构建。2026-08-22 本地 Windows x64 checkpoint 已证明现有 active native lane 可通过；native 构建入口遗留 post-link binary scrub 已移除；Plan 指定 `tests/ofstd/release/check-native-artifacts.mjs` 已落地，native artifact 规格已上移到受管 release lib `scripts/release/lib/native-artifacts.mjs`，并接入 `scripts/release/build-manifest.mjs`。clean HEAD `e65a65c112cc` 运行 `node tests/ofstd/release/check-native-artifacts.mjs --version 1.0.0 --module ofstd` exit 0，生成 `win32-x64` receipt。随后复用 `scripts/tooling/pack-codegen-kit.mjs --release-version 1.0.0` 补齐受管 `openfsn-codegen-kit-1.0.0.tgz`，`node scripts/release/build-manifest.mjs 1.0.0 --module ofstd` 在 source commit `b9452405fea9` exit 0，生成 107 artifact checkpoint。required native readback 已并入同一 checker 的 `--readback-required-platforms` 模式。WSL2 Ubuntu x86_64 已修正 clean-status、Foundation cpp harness Linux 兼容与 Linux EMSDK 6.0.1 payload。clean HEAD `8afdb94ce1b8` 复跑 `win32-x64` 与 `linux-x64` host receipt 均 exit 0：Windows receipt SHA-256=`33FCBD7CE5078BA8B9EC9A4D2579E1816DBD6788131D2C431A92FDF0F5806E6B`，64 artifacts；Linux receipt SHA-256=`1BCE397378EDA6AA83E45F3ECD122B4BA0A90985824824BB9C8E55E35035EF54`，53 artifacts；两者均记录 11 units、active targets=`cpp_sdk,ts`、frozen targets 默认未启动=`java,node,php,python`。随后 required readback 仍 exit 1/NO-GO，剩余缺 `linux-aarch64`、`macos-x86_64`、`macos-aarch64` receipts。该 checkpoint 仍非最终 V1 manifest，且未覆盖全部 required 多平台/架构 runtime，因此本 feature 仍为 NO-GO/blocked，不构成 V1.0.0 technical GO。

### wasmArtifacts [feature/wasm-release-artifacts]

- [ ] 构建独立 OFSTD WASM、JS glue 与实际 exports，在 required Chromium/Firefox/Safari 范围或受管等价 CI 验证加载、全能力向量、内存、multi-wasm、capability fail-closed；产物必须来自同一 Core/candidate，不得使用预存 wasm 或单独实现。2026-08-22 已修复 materialization import closure，补齐 Types sidecars 与 runtime `canonicalJson`；重物化 exit 0、closure failures=0。随后 Chromium、Firefox、WebKit browser full-vector gate 均 exit 0，Playwright `1.62.1`，11 units，coverage=`foundation=10/vectorCorpus=100/collections=26/execution=10/total=146/multiWasmIsolation=11`，`skipped=2`，WebKit `equivalentFor=safari`；browser capability blocker 已解除。该证据仍不是 clean source `S` 的 formal WASM receipt：当前 checkout dirty，尚无 clean `S` wasm release receipt，因此本 feature 仍 pending/blocked，不得标记 done。

### sdkPackages [feature/sdk-package-materialization]

- [ ] 读取 OFSTD `sdkTargets`，通过唯一 Generator/pack/materialize 链为全部启用 target 生成受管 SDK/package；逐项验证 package metadata、入口、类型声明、native allowlist、runtime dependency、版本、最小示例与制品存在。C/JS 等交付面按现有 materialize 规则呈现，不新增未登记 target 或手写 SDK。2026-08-22 已修复 materialization import closure，补齐 Types sidecars 与 runtime `canonicalJson`；重物化 exit 0、closure failures=0，实际 materialized SDK import closure 为 GREEN。尚无同一 clean source `S` 的 formal materialization receipt，因此本 feature 仍 pending，不得标记 done。

### freshOffline [feature/fresh-offline-consumers]

- [ ] 对每个已交付语言/包建立独立 fresh consumer；只安装本次 staging 的受管制品，在离线模式运行最小全能力、错误、resource、thread/capability smoke，并检查 `node_modules`/加载库/wasm/包路径不指向 workspace、sibling、绝对开发路径或未声明缓存。现有 skip 参数只用于诊断，正式 lane全部关闭。当前 path/junction/offline 与 Windows `shell=false` protocol logic 已接受；完整 resource/compiler evidence 缺失（本机 compiler lane 仍为真实 skip），因此本 feature 未完成。

### compatibilityRegression [feature/compatibility-regression]

- [ ] 重跑v0.8全API corpus、v0.9迁移/usage gate、Native/WASM/active SDK matrix、fuzz/sanitizer/压力/full CI，并用上一合法候选/消费者验证add-only和行为兼容；冻结target只验证默认未启动。当前 formal command wiring、historical candidate fail-closed logic 已接受；缺 v0.8 archive/candidate consumer 的真实复跑证据，因此本 feature 未完成。

### baselineFreeze [feature/release-baseline-freeze]

- [ ] 唯一 release owner 先从当前候选的实际 IDL、C headers、WASM binary/exports 生成可重建的 candidate baseline，写入 `temp/**` 并显式选择合法 against 或记录 OFSTD first release，运行 add-only diff，人工审查函数签名、类型/常量/错误/capability 编号；candidate baseline 可随候选变更重生成，不得写入或冒充 `baseline/{idl,abi}/1.0.0/**`。仅当全部 required Native receipts/readback 与 R3 证据在同一干净最终 commit 闭合后，才由唯一 owner 将该候选精确提升为 `baseline/{idl,abi}/1.0.0/**` 的 technical-GO immutable baseline，供 R4/formal gate 消费；R4/technical GO 后永久不可覆盖，任何更改必须退回并重新产生候选。

### manifestIntegrity [feature/artifact-manifest-integrity]

- [ ] 串行将各 lane staging 物化为唯一 `dist/**`/release output，在 clean source `S` 上使用现有生成器产生 `reports/release/1.0.0/artifact_manifest.json`，覆盖所有 required artifact、完整 `gitCommit=S`、tool versions、platform/arch、size 与小写 SHA-256；逐文件从磁盘重算摘要并按 schema 校验。随后把 manifest、报告和规定的 baseline/build/Plan/index 归档到 clean archive `F`，由只读 final archive verifier 校验 `S` 为 `F` 祖先、`S→F` diff 仅在 archive 白名单且 `F` clean。当前机制不是数字签名，报告 MUST 只声明 checksum；若已有 Accepted 签名机制则额外验证，不得临时自建。

### formalReleaseGate [feature/formal-release-gate]

- [ ] 在 clean source `S` 运行不带 quick/skip 的 OFSTD formal release profile、完整 `npm run ci`、AIAudit、报告 schema/commit binding 与 artifact readback；生成 `audit_report.json`，所有 gate receipt 的既有 `commit` 字段必须为 `S`，且至少覆盖 schema/compiler/generator/registry/baseline/native/wasm/crosslang/all-enabled-SDK/coverage/sanitizer/stress/offline/usage-gate。任一 ERROR、failed、blocked、not-run 或 required `skipped/not_delivered` 均为 NO-GO。提交归档后在 `F` 只运行只读 final archive verifier，禁止重跑会重写报告的 release gate；technical GO 必须同时引用 `S` 的 formal gate 与 `F` 的 verifier。

### releaseGoArchive [feature/release-go-archive]

- [ ] 唯一 release owner 串行审查 R0–R4、`S` 上的 gate receipts、`F` 上的只读 archive verifier、git diff/status、敏感信息、报告与制品清单，作 technical GO/NO-GO；不得在 `F` 上重生成 manifest/audit。GO 后同步受管 Plan/architecture/version/changelog/consumer migration 说明和 baseline 索引。只有获得维护者对具体 remote/registry/tag 的显式授权后才执行外向发布，并从已发布地址重新安装/下载、复算 SHA-256、运行 post-publish smoke；成功后记录 R5 和不可变发布引用，否则保持 technical GO/发布未完成或 NO-GO。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

### batchEReleaseLanes [批次 E：v1 内部并行]

| lane | 可并行工作 | 独占 staging/写入 | 禁止写入 |
|---|---|---|---|
| R-Source | 前置、版本、候选冻结 | release freeze/version 记录 | Core/API/模块业务实现 |
| R-Native-<platform> | 各 required Native 平台构建/测试 | `temp/ofstd-release/1.0.0/native/<platform>-<arch>/**` | 共享 `dist/**`、manifest |
| R-WASM | WASM/browser 构建与运行 | `temp/ofstd-release/1.0.0/wasm/**` | Native staging、共享报告 |
| R-SDK-<target> | 各 SDK/package 验证 | `temp/ofstd-release/1.0.0/sdk/<target>/**` | registry/templates/API |
| R-Consumer-<target> | fresh/offline/readback | `temp/ofstd-release/1.0.0/consumer/<target>/**` | 重打包或修改制品 |
| R-Compat | v0.8/v0.9/full regression | `temp/ofstd-release/1.0.0/evidence/compat/**` | 源码修补 |
| R-Integration | candidate baseline、物化、`S` 上 manifest/audit、`F` archive、GO | candidate 只写 `temp/**`；`S` 生成真实制品和报告；`F` 只写 version-scoped `baseline/**/1.0.0/**`、`reports/release/1.0.0/**`、`reports/build/build-all-1.0.0.json`、Plan，以及明确索引 `docs/development/README.md`、`docs/root/log/0000-index-log.md`、`docs/root/progress/0000-index-progress.md` | 在证据汇总时改实现；缺 Native receipts/readback 不得提升 R3/R4；`F` 禁止重生成报告 |

### sharedFileConflictMatrix [共享文件冲突矩阵]

| 共享路径/事实 | 唯一 owner | 并行 lane 行为 | 串行/停止规则 |
|---|---|---|---|
| version SSOT、package versions、consumer manifest version | R-Source | 只读期望版本 | 冻结前一次更新；后续变化全重跑 |
| `ofsl/registry/**`、OFSTD DSL/IDL/C API/Core/Generator | 前序版本 owner；v1 只读 | 发现缺口提交 NO-GO | 禁止 v1 修补 |
| `dist/**` / `output/**` | R-Integration | 只写各自 `temp/**` staging | R3 后单点物化 |
| `baseline/{idl,abi}/1.0.0/**` | R-Integration | 只在 `temp/**` 生成可重建 candidate baseline/diff；required Native receipts/readback 与 R3 完整后才精确提升 | manifest/formal gate 前单点提升；R4/technical GO 后不可覆盖 |
| `reports/release/1.0.0/**` | R-Integration | `S` 上生成并校验报告；`F` 只归档 | source gate 完成后串行归档，`F` 禁止重生成 |
| release/build/package scripts | v0.8 owner；v1 默认只读 | 缺 profile 即 NO-GO | 退 v0.8，不现场复制脚本 |
| Plan/architecture/changelog/consumer docs | R-Integration/文档 owner | lane 提交事实摘要 | GO 后统一同步 |
| external registry/tag/remote | release owner | 不并行调用 | technical GO + 明确授权后串行 |

| 阶段 | 并行性 | 目标 | 交付物 |
|---|---|---|---|
| E10-0 | 串行 | v0.9 前置、版本和候选冻结 | R0、release candidate |
| E10-1 | Native/WASM/SDK lane 并行 | 构建与 target 验证 | R1/R2 staging artifacts |
| E10-2 | Consumer/compat lane 可在对应 staging 制品就绪后并行 | 离线消费与完整回归 | 形成 R3 原始证据；任一 required Native receipt/readback 缺失时 R3 仍为 NO-GO |
| E10-3 | 串行 | candidate baseline→required matrix/R3 核对→immutable baseline 提升→materialize→在 source `S` 生成 manifest/audit/formal gate→archive `F`→只读 final archive verifier | Native receipts/readback 或 R3 不完整时 R4/formal gate/technical GO 保持 NO-GO；`F` 不重跑生成器或 formal gate |
| E10-4 | 串行且需授权 | 外向发布与 post-publish readback | R5 正式发布记录 |

版本阶段必须严格 `v0.8 GO → v0.9 GO → v1.0 release`，不得重叠。v1 的并行仅发生在 release freeze 之后且不写共享产物。

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险/失败 | 判定 | 处理/回退 |
|---|---|---|
| v0.9 GO 不可验证 | commit/allowlist/迁移/回归任一不一致 | v1 blocked，退 Plan 0032 |
| release 阶段发现 API/设计缺口 | 需要改函数/类型/常量/错误/capability/resource/thread 语义 | NO-GO，退 v0.1–v0.7 对应 owner/RFC；不得 v1 patch |
| release 阶段发现迁移/旁路缺口 | usage gate/普通模块仍旁路或业务回归 | NO-GO，退 v0.9，重跑后再冻结 |
| OFSTD release profile仍未实现 | 当前正式 release 链拒绝 `--module=ofstd` 或漏 gates/artifacts | NO-GO，退 v0.8 集成 feature；禁止私有脚本 |
| 平台 lane假绿 | 用非 required 平台、预存 artifact、skip 或 cross-compile 未运行替代 | lane failed/blocked，补真实环境 |
| 并行覆盖 `dist/reports/baseline` | 多 lane 写共享输出导致不可复现 | 立即停止，清点各 lane staging，由 R-Integration 从头物化 |
| version 域混淆 | package/IDL/IR/registry 强行同号或模板散布 | version-sync/架构审计失败，退 version owner |
| checksum 被称为签名 | 只有 SHA-256 而声明已签名/可鉴权 | 审计失败；改为准确 checksum 声明；签名需 Accepted 机制 |
| dirty/跨 source commit 报告 | manifest.gitCommit 或 gate receipt.commit 与 `S` 不同，或 `S` 生成时不 clean | formal gate 必须失败；回到 clean `S` 重建全部制品/报告 |
| 归档自引用循环 | 要求 `gitCommit=F` 且 `F` 同时包含会记录自身 hash 的 manifest/report，提交后字段必然过时 | 拒绝该协议；保留 schema 字段但令其绑定 `S`，在 `F` 只读验证拓扑、内容摘要和 receipt |
| 未跟踪或反复重绑报告 | 报告不进入受管 `F`，或每次提交后重写 source/commit 字段导致无限提交 | 受管报告必须纳入 `F` 的 archive 白名单；`F` 禁止重生成，重绑必须回到新的 `S` 并重新走 R0–R4 |
| fresh/offline 泄漏 | workspace/sibling/absolute-path/cache fallback | consumer lane失败；退 package/delivery owner |
| 外向发布部分成功 | 多 registry 中途失败 | 停止后续发布，记录已发布不可变引用；按现有 registry 恢复/撤回策略处理，不覆盖同版本制品 |

### rollbackStrategy [回退与重新候选]

- freeze 后任何需要改源码、契约、模板、registry、allowlist 或 release scripts 的问题都不在原候选上热修；标记 NO-GO，退对应前序 feature，新 commit 重新执行 R0–R4。
- 只有日志丢失、环境短暂不可用或报告生成未改变输入时可重跑同一 frozen commit；重跑必须保留失败证据并新建执行记录，不覆盖失败事实。
- `1.0.0` 一旦对外发布到任一不可覆盖 registry，不得替换同版本 bytes；缺陷修复使用未来 patch 版本并遵守 add-only/安全发布策略。

### parallelStopConditions [并行停止条件]

- freeze 后任一 lane检测到 source hash、registry、toolchain lock 或 version 变化，所有 release lane停止，候选失效。
- 两 lane 需要写同一 staging、`dist/**`、baseline、report、version 或文档时停止，由 R-Integration 重新分配；不得用最后写入者覆盖。
- 各平台/SDK对同一向量、错误、capability 或 package metadata得出不一致结果时停止汇总，退拥有语义的前序版本；不得在 binding 中做特例。
- required 平台/工具/凭据不可用时如实 blocked；不得降 tier、skip 或把未发布平台从 manifest 删除。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### freezePolicies [前置、冻结与版本]

- policy/v0-9-go-hard-prerequisite: v1 release MUST 只在 Plan 0032 同一干净 commit 的完整 GO、usage gate/allowlist、全部迁移与回归可验证后启动; bind=feature/release-prerequisite-freeze
- policy/frozen-candidate-no-feature-work: freeze 后 MUST NOT 改 API/Core/资源线程语义/模块迁移/业务功能或 release profile；任何此类缺口 NO-GO 并退前序版本; bind=feature/release-prerequisite-freeze,feature/formal-release-gate
- policy/version-domain-separation: package `1.0.0` MUST 由唯一版本机制同步；IDL/IR/schema/registry 版本域保持独立并由现有 check/schema 机械校验，禁止模板散布; bind=feature/version-sync
- policy/reproducible-clean-build: 同一 frozen commit/受管工具在两个独立 temp sandbox MUST 产生可解释一致的生成/构建结果且无 workspace/network fallback; bind=feature/reproducible-release-build

### artifactPolicies [双轨、SDK 与消费者]

- policy/native-required-matrix: 所有实施时 required Native 平台/架构及依赖其资产的 SDK MUST 真实构建、加载、运行并通过 ABI/sanitizer；单机或 cross-compile 不替代 runtime; bind=feature/native-release-artifacts
- policy/wasm-required-matrix: OFSTD WASM/glue/actual exports MUST 来自同一 Core，并在 required browser/CI 验证全能力、multi-wasm、内存和 capability fail-closed; bind=feature/wasm-release-artifacts
- policy/all-enabled-targets-packaged: registry 启用的每个 OFSTD SDK target MUST 通过唯一 Generator/pack/materialize 生成完整 package/入口/metadata/version/资产，不得手写或漏交付; bind=feature/sdk-package-materialization
- policy/fresh-offline-artifacts-only: 每个交付面 MUST 从本次受管制品 fresh/offline 消费并禁止 workspace/sibling/absolute path/cache/source fallback，所有 skip 参数在正式证据中 MUST false; bind=feature/fresh-offline-consumers
- policy/full-compat-regression: v0.8 corpus、v0.9 migration/usage gate、双轨、active SDK、fuzz/sanitizer/压力/full CI与旧消费者兼容MUST全部重跑，任一回归NO-GO; bind=feature/compatibility-regression

### integrityPolicies [基线、摘要与 formal gate]

- policy/baseline-immutable-add-only: candidate baseline MUST 从实际候选生成于 `temp/**`、允许在 R3 前重建且不得冒充 release baseline；只有 required Native receipts/readback 与 R3 在同一 clean source `S` 闭合后，才可精确提升为 `baseline/{idl,abi}/1.0.0` immutable baseline 并归档到 `F`；R4/technical GO 后不可覆盖，未来版本只允许 add-only; bind=feature/release-baseline-freeze,feature/formal-release-gate
- policy/manifest-sha256-current-mechanism: artifact manifest MUST 在 clean source `S` 生成并以既有 `gitCommit` 字段绑定完整 40 位 `S`，覆盖全部 required artifact/tool/platform/arch/size 和重算小写 SHA-256；归档 commit `F` 不写入该字段，现有 checksum MUST NOT 被声明为数字签名; bind=feature/artifact-manifest-integrity
- policy/source-declaration-anchor-binding: `reports/release/<version>/source-declaration.json` MUST 预先存在于 `S` tree 并由 `git show S:<path>` 读取，canonical 声明 version、sourceTree、sessionId 与 required gate 集合；manifest、audit receipts、build report MUST 绑定同一 anchor digest/sourceTree/sessionId，`F` verifier MUST 拒绝 anchor 不存在、被篡改或证据 session/tree 不一致；该绑定不证明无签名本地 Git 的绝对墙钟执行时间; bind=feature/artifact-manifest-integrity,feature/formal-release-gate,feature/release-go-archive
- policy/no-ad-hoc-signing: 仅在已有 Accepted RFC、唯一实现和验收证据时 MAY 增加签名验证；v1 release MUST NOT 临时引入 GPG/Sigstore/自定义签名第二机制; bind=feature/artifact-manifest-integrity
- policy/formal-gate-no-skip: formal OFSTD release gate MUST 在 clean source `S` 覆盖 schema/compiler/generator/registry/baseline/native/wasm/crosslang/active SDK/coverage/sanitizer/stress/offline/usage 及冻结target未启动负例，禁止 quick/skip；archive `F` 只允许运行只读 final archive verifier，不得重生成报告; bind=feature/formal-release-gate
- policy/single-serial-release-go: 版本冻结、baseline、manifest、audit 和最终 GO MUST 由唯一 owner 串行；构建/包/consumer 只可在互斥 staging 并行，所有 gate receipt 的 `commit` 必须为同一 `S`，`S` 必须是 clean archive `F` 的祖先且 `S→F` diff 只能命中 archive 白名单; bind=feature/release-prerequisite-freeze,feature/release-baseline-freeze,feature/artifact-manifest-integrity,feature/formal-release-gate,feature/release-go-archive
- policy/release-source-archive-binding: `manifest.gitCommit` 与每个 audit gate receipt 的既有 `commit` 字段 MUST 表示 clean release source `S`；`F` MUST clean、不同于 `S`、包含受管 version-scoped baseline/reports/build report/Plan/明确索引，且只读 verifier MUST 证明 `S` 为 `F` 祖先和 `S→F` diff 在白名单内; bind=feature/artifact-manifest-integrity,feature/formal-release-gate,feature/release-go-archive
- policy/release-binding-no-self-reference: MUST NOT 要求把含自身 manifest/report 的 archive `F` 写入 `gitCommit` 或反复重绑；该数学自引用不可闭合，未跟踪报告也不构成归档证据；任何输入变化必须产生新的 `S` 并重跑 R0–R4; bind=feature/artifact-manifest-integrity,feature/release-go-archive
- policy/external-release-explicit-authorization: technical GO 不授权 push/tag/publish/deploy；只有维护者明确授权具体目标后才可外向发布，发布后必须 readback/checksum/smoke 才能声明正式发布; bind=feature/release-go-archive

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### freezeFeatures [前置、版本与重现]

- feature/release-prerequisite-freeze: done: clean `--refresh` 已在 freeze record commit/head=`1080518197b02fd3bead655e6db00fefdb4d0d26` 复用同一 `reports/release/1.0.0/ofstd_release_freeze.json`，exit 0；随后 checker exit 0/GO，source=head=`ea267e041bca77b39021a0d38a4625bd63a8dd9c`。该项关闭 prerequisite-freeze，不构成 V1.0.0 technical GO; type=doc; files=reports/release/1.0.0/ofstd_release_freeze.json,docs/_tooling/plan/0033-ofstd-v1-0-0-release-plan.md,tests/ofstd/release/check-prerequisite-freeze.mjs,tests/ofstd/release/release-prerequisite-freeze-model.mjs; tests=tests/ofstd/release/check-prerequisite-freeze.mjs,tests/ofstd/release/release-prerequisite-freeze-model.test.mjs
- feature/version-sync: done: version/materialization commit=`5e9760dcf195acba0be8105c19ea2f21134313ca`，model fix commit=`ea267e041bca77b39021a0d38a4625bd63a8dd9c`；strict version-sync exit 0，14 个 source/materialized package 与 consumer manifest 13 个 package 同步，44/44 focused regression 通过；`dist/sdk` active TS/C++/WASM/native consumer evidence 存在且默认 materialized artifacts 排除 frozen Node/PHP/Java/Python。该 batch 关闭 version-sync/materialization closeout，不关闭后续 `feature/sdk-package-materialization` 或 V1.0.0 technical GO; type=config; files=packages/ofsl-runtime/package.json,packages/ofsl-consumer-kit/package.json,packages/codegen-kit/package.json,dist/sdk/consumer/consumer-manifest.json,dist/sdk/manifest.json,scripts/quality/check-version-sync.mjs,scripts/build/build-all.mjs,tests/release/versionSync.test.mjs,tests/release/buildAllFoundationStages.test.mjs; tests=scripts/quality/check-version-sync.mjs,tests/ofstd/release/release-prerequisite-freeze-model.test.mjs,tests/release/versionSync.test.mjs,tests/release/buildAllFoundationStages.test.mjs,tests/cmake/ResolveCmakeTools.test.mjs
- feature/reproducible-release-build: done: clean HEAD `23e5223296a0` 完整 `node tests/ofstd/release/check-reproducible-build.mjs --version 1.0.0 --module ofstd` exit 0/GO；lane-a/lane-b 四个 entrypoint 均 exit 0，`typescriptSource=EXTERNAL_MANAGED_TOOL` version=`5.9.3` hash=`62d2e3bbc12536c7f1f59c089fdeeb41ca7e51857a7d1cf97dd541de5bca7009`，`emsdkVersion=6.0.1`，`realAcceptance=RUN`。本记录只关闭 reproducible double-clean sandbox；`toolchainReceipt=NOT-RECORDED`，artifact receipts、fresh/offline consumers、full regression、audit、独立 review 与 V1.0.0 technical GO 仍 pending; type=code; files=CMakeLists.txt,cmake/ofsl-module.cmake,generator/templates/foundation/wasm-exports.cmake.ejs,temp/ofstd-release/1.0.0/repro; tests=tests/release/foundationWasmExportsTemplate.test.mjs,tests/release/wasmExportNormalization.test.mjs,tests/ofstd/release/reproducible-build-command-profile.test.mjs,tests/ofstd/release/reproducible-build-layout.test.mjs,tests/ofstd/release/reproducible-build-msvc-rules.test.mjs,tests/ofstd/release/reproducible-build-toolchain.test.mjs,tests/ofstd/release/check-reproducible-build.mjs

### buildFeatures [双轨与 SDK 制品]

- feature/native-release-artifacts: blocked: 本地 Windows x64 active native checkpoint、post-link scrub removal、Plan 指定 checker、manifest native artifact 规格接入与 source commit `b9452405fea9` 的 107-artifact manifest checkpoint 已通过；required readback 模式已接入同一 checker并 fail-closed。clean HEAD `8afdb94ce1b8` 的本机可运行 `win32-x64` 与 WSL `linux-x64` host receipts 均通过并绑定同一 source commit，Windows SHA-256=`33FCBD7CE5078BA8B9EC9A4D2579E1816DBD6788131D2C431A92FDF0F5806E6B`，Linux SHA-256=`1BCE397378EDA6AA83E45F3ECD122B4BA0A90985824824BB9C8E55E35035EF54`。2026-08-22 按维护者最新 x86-only 范围，clean HEAD `38d8e61cb15e` 重跑 `win32-x64` 与 WSL `linux-x64` receipts 均 exit 0 并绑定当前 HEAD，Windows receipt SHA-256=`9D2F35E49CBFFD1D18675FFAC0580A37A9B91A45D5A9D0B9AAD15E6867E24B97`，Linux receipt SHA-256=`E3F4EAB5E55C789A2205E4E286E822E6B9B648C12F772DE4F7F1B38C19E1F42C`；随后 required readback exit 1/NO-GO，剩余仅缺 `linux-aarch64` 与 macOS x64/arm64 receipts。required 多平台/架构 runtime 未闭合；manifest checkpoint 亦不是最终 closeout commit-bound manifest。按 Plan0033 保持 NO-GO/blocked；不得把当前 x86-only GREEN、source-commit checkpoint manifest、WSL 前置检查、双 host receipts 或负向 readback 写成 feature done; type=config; files=temp/ofstd-release/1.0.0/native,scripts/native/build-module-native.mjs,scripts/release/build-manifest.mjs,scripts/release/lib/native-artifacts.mjs,tests/ofstd/release; tests=tests/ofstd/release/check-native-artifacts.mjs,tests/ofstd/native/check-native.mjs,tests/ofstd/release/native-artifacts-model.test.mjs,tests/ofstd/release/reproducible-build-msvc-rules.test.mjs,tests/release/foundationReleaseProfile.test.mjs
- feature/wasm-release-artifacts: partial: clean source checkpoint `64471a987e6e` 的正式 checker exit 0/GO，11 units、33 artifacts，Chromium/Firefox/WebKit 各 146 observations、11 multi-WASM isolation；receipt SHA-256=`AD5B73A39AC5C31AC3BB79CF6D6C0B84F421A018108A2C4021C8E736CE64E288`。后续修复推进 HEAD，最终 source `S` 仍须重跑同源 receipt，因此当前不标 done; type=config; files=temp/ofstd-release/1.0.0/wasm; tests=tests/ofstd/release/check-wasm-artifacts.mjs
- feature/sdk-package-materialization: partial: clean source checkpoint `64471a987e6e` 的正式 SDK checker exit 0/GO，13 packages、active TS/C++ 与 frozen 默认不启动均通过，receipt SHA-256=`6EB9210D57DCD4D5984CA01B8818BA5EB6495A8A7DD2E300013E0F3E48BB69F6`；最终 source `S` 仍须重跑同源 receipt，因此当前不标 done; type=config; files=temp/ofstd-release/1.0.0/sdk,dist/sdk; tests=tests/ofstd/release/check-sdk-packages.mjs

### verificationFeatures [消费者与兼容回归]

- feature/fresh-offline-consumers: partial: clean source checkpoint `64471a987e6e` 正式 checker exit 0/GO，13 包离线安装、C/C++ 双可执行、5 delivery surfaces、capability/error/thread 与 22 条 resource observations 均通过最终磁盘 readback，receipt SHA-256=`7CD67F68911E073EDDB0D819E25200EA3C6A87A0DF9C3233BA53C24D4C388876`；最终 source `S` 仍须重跑同源 receipt，因此当前不标 done; type=code; files=temp/ofstd-release/1.0.0/consumer,tests/ofstd/release; tests=tests/ofstd/release/check-fresh-offline-consumers.mjs
- feature/compatibility-regression: blocked: clean source `64471a987e6e` 的正式 checker 在受管 EMSDK 下完成真实运行并写 NO-GO receipt，SHA-256=`64FD952E1022E0D69974DAC658309B3DB4A13029BF9D9C043330D8E23EE597DC`；v0.8 full acceptance 失败，后续 independent-install/v0.9 migration 未运行，immutable v0.8 archive 缺 consumer manifest、14 个 tgz 与 delivery/WASM 历史 artifacts，旧 formal report/manifest 亦不满足当前 15 required gates。不得修改历史 tree 或伪造 consumer 关闭该项; type=code; files=temp/ofstd-release/1.0.0/evidence/compat; tests=tests/ofstd/release/check-compatibility-regression.mjs

### closeoutFeatures [基线、报告与发布]

- feature/release-baseline-freeze: pending: 从最终实际 IDL/C ABI/WASM exports 生成并验证不可覆盖的 1.0.0 baseline; type=config; files=baseline/idl/1.0.0,baseline/abi/1.0.0; tests=scripts/release/diff-baseline.mjs
- feature/artifact-manifest-integrity: pending: 在 clean source `S` 消费预先存在的 source-declaration anchor，物化全部制品，生成 `gitCommit=S` 且带 `releaseBinding` 的 artifact manifest 并逐文件重算 SHA-256/schema 校验；归档 commit `F` 仅纳入受管 version-scoped archive，由只读 verifier 复核; type=config; files=dist,reports/release/1.0.0/artifact_manifest.json,reports/release/1.0.0/source-declaration.json; tests=tests/ofstd/release/check-artifact-readback.mjs
- feature/formal-release-gate: pending: 在 clean source `S` 运行无 quick/skip 的 OFSTD formal gate、full CI/AIAudit，并由同一 source-declaration anchor/session 生成零阻断 audit report 与 build receipt；在 `F` 只运行 final archive verifier，不重生成报告; type=config; files=reports/release/1.0.0/audit_report.json,reports/build/build-all-1.0.0.json; tests=scripts/release/release-gate.mjs,tests/release/releaseBinding.test.mjs
- feature/release-go-archive: pending: 串行审查 `S` gate 与 `F` verifier 后作 technical GO/NO-GO，归档文档/baseline 索引，并在明确授权后发布和 post-publish readback; type=doc; files=docs/_tooling/plan/0033-ofstd-v1-0-0-release-plan.md,reports/release/1.0.0,baseline/release/1.0.0; tests=tests/ofstd/release/check-post-publish.mjs

`tests/ofstd/release/**`、OFSTD-aware `build:all/release-gate/independent-install` 与完整 `--module=ofstd` release profile 仍是前序版本/后续集成目标；当前 version-sync checker 与 build-all artifact gate 已支持 profile 参数，但这不等于完整 release 链或 V1 GO。实施时 MAY 复用最终受管等价入口，但不得创建并行 release 编排。

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### currentRecords [当前记录]

- test/plan0033-formal-artifact-consumer-checkpoint: pass: clean source `64471a987e6e83816cf885c726c2e7a9368edb82` 上 SDK、WASM、fresh/offline 三个正式 checker 均 exit 0/GO。SDK=13 packages；WASM=11 units/33 artifacts，三浏览器各 146 observations 与 11 multi-WASM isolation；fresh=13 包离线安装、C/C++ 双可执行、5 surfaces、22 条 resource observations 及 receipt/external digest readback。随后 receipt canonical object/target set 与 Linux tool symlink 修复推进 HEAD，因此这些是 formal checkpoint 而非最终同源 `S` closeout，不关闭 V1 technical GO; covers=policy/wasm-required-matrix,policy/all-enabled-targets-packaged,policy/fresh-offline-artifacts-only,policy/single-serial-release-go; reviewed=Codex-main; datetime=2026-08-23T03:22:39+08:00
- test/plan0033-compatibility-archive-no-go: fail: clean source `64471a987e6e83816cf885c726c2e7a9368edb82` 在显式受管 EMSDK 6.0.1 下运行正式 compatibility checker，最终 exit 1/NO-GO 并写 receipt。v0.8 full acceptance 失败，independent-install/v0.9 migration 未运行；immutable archive 缺 consumer manifest、14 个 materialized tgz、delivery/WASM artifacts，旧 report/manifest 不满足当前 formal gates。checker 产生的 tracked v0.8 report dirty 已精确还原为 HEAD；历史缺项不可由当前候选伪造; covers=policy/full-compat-regression,policy/formal-gate-no-skip,policy/single-serial-release-go; reviewed=Codex-main; datetime=2026-08-23T03:22:39+08:00
- test/plan0033-receipt-canonical-readback-fixes: pass: fresh/native receipt 的 active/frozen target 对象或数组经 canonical JSON 排序后曾被旧 validator 按顺序误判；RED 覆盖 object key reorder 与 target set reorder，修复后仍精确拒绝 missing/extra/registry drift。fresh focused 21 pass、1 个环境夹具 skip；native/release evidence 31/31。Windows x64 正式 native checkpoint `3603b5bf4ce8` exit 0/GO，11 units、64 artifacts，receipt SHA-256=`9D2B14FA9C7DDBC1D952A08E701461B3B5315985DBBE45F73B220A743714A93F`; covers=policy/native-required-matrix,policy/fresh-offline-artifacts-only,policy/single-serial-release-go; reviewed=Codex-main; datetime=2026-08-23T03:22:39+08:00
- test/plan0033-linux-managed-tool-symlink: pass: WSL Linux EMSDK 6.0.1 的官方内部 `corepack` symlink 曾在 tool root digest 阶段 fail-closed；唯一 toolVersions owner 现只允许解析后仍位于同一受管 root 的 symlink，并将 link/target 内容纳入 digest，越界/断链/循环仍拒绝。Windows+WSL 模型各 7/7；WSL `collectToolVersions` exit 0，六个 required keys 完整，Emscripten=`6.0.1`、rootDigest=`8b6b78013d520ebf46fd7e8bf0a8b6edbe7a17d634dce87e05f6598c2500d955`; covers=policy/native-required-matrix,policy/manifest-sha256-current-mechanism,policy/single-serial-release-go; reviewed=Codex-main; datetime=2026-08-23T03:22:39+08:00
- test/plan0033-fresh-native-delivery-closure: pass: fresh/offline 正式 checker 的三个既有前置命令均 exit 0 后，staged scan 先 fail-closed 识别 runtime JS 合法反斜杠转义被旧规则误报为 UNC；RED→GREEN 后仅 `\\host\share`、盘符与受管开发机 POSIX 前缀被拒。继续执行真实 CMake consumer 时，MSVC 先因 UTF-8 头在 code page 936 下解析破坏，再依次发现非 Foundation delivery 缺 `ofsn_runtime.h` 传递依赖 `ofsn_random.h` 与生成器 `*Types.hpp` sidecar。唯一 fresh CMake 入口现对 MSVC 声明 `/utf-8`；唯一 materialize owner 将两类头纳入 C/C++ expected paths 与复制闭环。重新物化/version-sync 通过；模型合计 32 pass、0 fail、1 个既有 compiler PATH skip；隔离 Windows C 与 C++ consumer 各 11/11 exit 0，`cpp_sdk`/C/C++ surface 均 passed。正式 fresh receipt 待本批 clean commit 重跑；不关闭 compatibility、required native matrix 或 V1 technical GO; covers=policy/all-enabled-targets-packaged,policy/fresh-offline-artifacts-only,policy/formal-gate-no-skip,policy/single-serial-release-go; reviewed=Codex-main; datetime=2026-08-22T23:50:57+08:00
- test/plan0033-fresh-empty-directory-owner: pass: clean HEAD `bf9ef7d776014dbb8aec5834676219267660240f` 的 fresh/offline 正式 checker 在三个既有前置命令完成后 fail-closed，`commandResults=[]`、failure=`createEmptyDirectory is not defined`；根因是主入口调用已存在于唯一 I/O helper 的空目录创建函数，但拆分时未导出/导入。RED 先证明 checker export 为 `undefined`，最小 GREEN 仅导出并接回同一 helper，不创建第二实现；两份脚本 syntax 通过，integration 12 pass、0 fail、1 个既有 compiler PATH skip。正式 fresh receipt 待本批 clean commit 重跑；本记录不把 checker 修复写成 `feature/fresh-offline-consumers` done，也不关闭 V1 technical GO; covers=policy/fresh-offline-artifacts-only,policy/formal-gate-no-skip,policy/single-serial-release-go; reviewed=Codex-main; datetime=2026-08-22T23:25:16+08:00
- test/plan0033-playwright-managed-version-alignment: pass: 正式 WASM checker 首轮在三浏览器阶段 fail-closed，原因是受管 browser payload 为 Playwright `1.62.1` revisions，而默认 package 候选仍落到 `build/playwright-deps` 的 `1.49.1`。唯一 browser runner 现由同一 `MANAGED_PLAYWRIGHT_VERSION=1.62.1` 派生 package/browser 两个仓内 `temp/**` 受管根，不下载、不安装、不放宽 browser requirement；显式受管覆盖仍优先且必须位于 `temp/**`。模型 3/3、脚本 syntax 通过；不注入覆盖变量直接实跑 Chromium/Firefox/WebKit 均 exit 0，每个覆盖 11 units、146 observations、11 multi-WASM isolation、2 个受管 skip，package 与 payload 均为 `1.62.1`。正式 WASM receipt 待本批 clean commit 重跑；本记录不把 browser GREEN 写成 `feature/wasm-release-artifacts` done，也不关闭 V1 technical GO; covers=policy/wasm-required-matrix,policy/formal-gate-no-skip,policy/single-serial-release-go; reviewed=Codex-main; datetime=2026-08-22T23:07:38+08:00
- test/plan0033-emscripten-version-readback: pass: WASM 正式 checker 完成构建/运行后在最终 toolVersions fail-closed：受管 `emcc.exe` 是不可重定位 launcher，仍内嵌已删除的 `build/emsdk/python`；同一 EMSDK 根的 bundled Python + `emcc.py`/`em++.py` 真实 `--version` exit 0。唯一 toolVersions owner 现先探测声明 launcher，失败时只允许同根 Python 脚本候选，实际 command/path/sourceDigest 均绑定脚本而非伪装为 launcher。模型 6/6、脚本 syntax 与真实 collector 通过，记录 Emscripten 6.0.1；formal WASM checker 待本批 clean commit 重跑。本记录不放宽工具版本要求，也不关闭 V1 technical GO; covers=policy/wasm-required-matrix,policy/formal-gate-no-skip,policy/manifest-sha256-current-mechanism,policy/single-serial-release-go; reviewed=Codex-main; datetime=2026-08-22T22:55:15+08:00
- test/plan0033-foundation-wasm-free-conformance: pass: WASM 正式 checker 在 clean HEAD 完成构建后 fail-closed 识别 Foundation runtime conformance 仍期望旧 `_free=undefined`，与已接受的唯一受管 `_free` export 契约冲突；最小修复仅把该旧断言收敛为 `function`。`alloc-zero` 与 `free-null` WASM focused 均 exit 0，Foundation export 模型 2/2 通过；正式 WASM checker 待本批 clean commit 重跑。本记录不把 focused GREEN 写成 `feature/wasm-release-artifacts` done，也不关闭 V1 technical GO; covers=policy/wasm-required-matrix,policy/formal-gate-no-skip,policy/single-serial-release-go; reviewed=Codex-main; datetime=2026-08-22T22:43:52+08:00
- test/plan0033-sdk-clean-rebuild-fixed-point: pass: 正式 SDK checker 的 pack/materialize/version-sync 四步均 exit 0 后，fail-closed 发现 tracked `generatedAt` 每次变化且 host pack 清理跨宿主 Native 资产，使“构建前后 clean”不可满足；本批通过 RED→GREEN 收敛到既有 pack/materialize owner。materialize 对同一受管快照保留首次合法时间，连续两次真实物化的 438 文件 SHA-256 集合一致；pack 在 clean 期间临时保全并 finally 恢复受管 delivery，materialize 仅补回缺失的已登记跨宿主 C/C++ Native 文件且不覆盖本机新构建。模型 19/19、两份脚本 syntax 与 WSL GNU 15.2.0 的 11 单元 Linux x64 源码恢复均通过。该记录修复 SDK checker 的 clean fixed point，但 clean source `S` formal receipt 仍须在提交后重跑；不关闭 compatibility、required native matrix 或 V1 technical GO; covers=policy/all-enabled-targets-packaged,policy/reproducible-clean-build,policy/fresh-offline-artifacts-only,policy/single-serial-release-go; reviewed=Codex-main; datetime=2026-08-22T22:29:56+08:00
- test/plan0033-foundation-delivery-refresh: pass: 显式绑定受管 Emscripten 6.0.1 后，唯一 `pack.mjs --module ofstd --release-version 1.0.0` exit 0；WSL GNU 15.2.0 从源码补齐 11 个单元的 Linux x64 动态/静态库，随后唯一 `materialize-delivery.mjs --skip-build` exit 0。受管 `dist/sdk` 已同步 Foundation `_free` 公开导出与 `@openfsn/ofsl-runtime@1.0.0` runtime dependency；SDK package/materialization 模型 17/17、strict version-sync（14 个 source/materialized package、consumer manifest 13 个 package）与 `git diff --check` 均通过。该记录只接受交付面刷新，不替代同一 clean source `S` 的 SDK/WASM/fresh receipts，不关闭 compatibility、required native matrix 或 V1 technical GO; covers=policy/all-enabled-targets-packaged,policy/fresh-offline-artifacts-only,policy/single-serial-release-go; reviewed=Codex-main; datetime=2026-08-22T22:01:17+08:00
- test/plan0033-prerequisite-surface-refresh: pass: full CI 已真实通过 OFSTD native、WASM、fresh consumer，并在最终 executable prerequisite stage fail-closed 识别旧 candidate 漂移；随后以 clean implementation candidate=`298195fdb62fedba59d25d3f1a3a93ace4837c29` 复用唯一 `freeze-prerequisites.mjs` 与 `generate-surface-inventory.mjs` 刷新机器记录。`check-prerequisites.mjs` exit 0；prerequisite/surface 模型 17/17 通过；surface readback 为 188 public functions（181 service + 7 Foundation global）、52 types、132 constants、11 errors、22 resources、20 archive parts。该记录只关闭本轮 prerequisite/surface 派生漂移，不补造 compatibility 历史包，不替代 required native receipts、formal source `S` gate 或 archive `F` verifier，V1 technical GO 仍为 NO-GO; covers=policy/v0-9-go-hard-prerequisite,policy/frozen-candidate-no-feature-work,policy/formal-gate-no-skip,policy/single-serial-release-go; reviewed=Codex-main; datetime=2026-08-22T21:32:52+08:00
- test/plan0033-final-safety-review: pass: 两轮独立审查 P0=0，累计 P1=5/P2=3 均已通过 TDD 修复；final changed suite 覆盖 73 个 MJS、22 个 test files、201 tests，结果 200 pass、0 fail、1 个 compiler PATH fixture skip。新增 formal sourceBinding、SDK closure root boundary、root realpath、symlink/junction 与 CI current-version 负例均 fail-closed；该结论只接受 checker/protocol 与安全逻辑，不关闭 compatibility、formal feature 或 V1 technical GO; covers=policy/full-compat-regression,policy/fresh-offline-artifacts-only,policy/formal-gate-no-skip,policy/source-declaration-anchor-binding,policy/release-binding-no-self-reference,policy/single-serial-release-go; reviewed=Codex-main+Codex-subagent; datetime=2026-08-22T20:26:45+08:00
- test/plan0033-materialization-browser-full-vector: pass: materialization import closure 修复后补齐 Types sidecars 与 runtime `canonicalJson`，重物化 exit 0、closure failures=0；Chromium/Firefox/WebKit browser full-vector gate 均 exit 0，Playwright `1.62.1`，11 units，coverage=`foundation=10/vectorCorpus=100/collections=26/execution=10/total=146/multiWasmIsolation=11`、`skipped=2`，WebKit `equivalentFor=safari`。该记录解除 WASM browser capability blocker，并证明实际 materialized SDK import closure GREEN，但当前 checkout dirty，尚无 clean source `S` 的 WASM 或 SDK formal receipt；不关闭 `feature/wasm-release-artifacts`、`feature/sdk-package-materialization` 或 V1 technical GO。source `S` 的 `sourceTree` 排除自身 anchor，archive `F` 的 `archiveTree` 排除自身 receipt，annotated `v<version>` tag 绑定 `F`; covers=policy/wasm-required-matrix,policy/fresh-offline-artifacts-only,policy/single-serial-release-go; reviewed=Codex-main; datetime=2026-08-22T19:28:04+08:00
- test/plan0033-feature-logic-checkpoint: pass: 当前 checker/protocol logic checkpoint 已接受：SDK post-publish 从 artifact manifest 与 registry package plan 重建 `packageSpecs`；WASM `browserFullCapabilityStatus=blocked` 会 fail-closed 为 NO-GO；compat formal 使用本轮 `--version`/`--against=0.8.0` full-run wiring；Native/WASM target contract 来自唯一 registry；fresh Windows npm 使用 validated `ComSpec` 且 `shell=false`。最终 changed MJS=73；changed test files=22、201 tests、200 pass、0 fail、1 skip（compiler PATH fixture），全 changed suite=201/201；focused=42/42 与 33/33；`npm run audit` exit 0、changed-set blocking=0；archive-tree protocol tests=27/27。两轮最终审查 P0=0，累计 P1=5/P2=3 均已修复：CI version SSOT、统一 symlink/junction path owner、formal source binding、SDK closure root boundary 与 root realpath。compat historical archive commit=`bcfdfa96d93e63f9041968c15ff22c689ded698e`，manifest=43 artifacts、29 bytes missing，未发现历史 v0.8 consumer manifest 或 tgz；live compatibility checker exit 1/NO-GO 且未写 receipt。该记录只证明 checker/protocol logic 与 fail-closed 证据，不关闭 compatibility feature、任何 formal feature 或 V1 technical GO。当前 source `S` 的 `sourceTree` 必须排除自身 `source-declaration.json` anchor；archive `F` 的 `archiveTree` 必须排除自身 `archive_receipt.json`；annotated `v<version>` tag 必须绑定 `F`；`F` verifier 只读且不得重生成 manifest/audit; covers=policy/native-required-matrix,policy/wasm-required-matrix,policy/all-enabled-targets-packaged,policy/fresh-offline-artifacts-only,policy/full-compat-regression,policy/formal-gate-no-skip,policy/source-declaration-anchor-binding,policy/release-binding-no-self-reference,policy/single-serial-release-go; reviewed=Codex-main; datetime=2026-08-22T18:55:10+08:00
- test/native-host-receipts-x86-current-head: pass: clean HEAD `38d8e61cb15e2dab205479ce8fe219f3802268ea` 按维护者 x86-only 范围重跑本机可运行 host receipts：Windows 显式 `EMSDK/EMCC/EMXX=temp/tools/emsdk-6.0.1` 运行 `node tests/ofstd/release/check-native-artifacts.mjs --version 1.0.0 --module ofstd` exit 0，生成 `temp/ofstd-release/1.0.0/native/win32-x64/native-artifacts-receipt.json`，SHA-256=`9D2F35E49CBFFD1D18675FFAC0580A37A9B91A45D5A9D0B9AAD15E6867E24B97`，platform=`win32`，arch=`x64`，units=11，artifacts=64；WSL 显式 `EMSDK/EMCC/EMXX=temp/tools/emsdk-linux-6.0.1` 运行同一 checker exit 0，生成 `temp/ofstd-release/1.0.0/native/linux-x64/native-artifacts-receipt.json`，SHA-256=`E3F4EAB5E55C789A2205E4E286E822E6B9B648C12F772DE4F7F1B38C19E1F42C`，platform=`linux`，arch=`x64`，units=11，artifacts=53；两者 active targets=`cpp_sdk,ts`，frozen targets 默认未启动=`java,node,php,python`。随后 `node tests/ofstd/release/check-native-artifacts.mjs --version 1.0.0 --module ofstd --readback-required-platforms` exit 1/NO-GO，剩余缺 `linux-aarch64`、`macos-x86_64`、`macos-aarch64` receipts。本记录只证明当前 HEAD x86 receipts，不关闭 `feature/native-release-artifacts` 或 V1 GO; covers=policy/native-required-matrix,policy/single-serial-release-go; reviewed=Codex-main; datetime=2026-08-22T12:16:43+08:00
- test/native-host-receipts-win-linux-x64-same-head: pass: clean HEAD `8afdb94ce1b87a2452d804d7378b414559a15751` 复跑本机可运行 host receipts：Windows 显式 `EMSDK/EMCC/EMXX=temp/tools/emsdk-6.0.1` 运行 `node tests/ofstd/release/check-native-artifacts.mjs --version 1.0.0 --module ofstd` exit 0，生成 `temp/ofstd-release/1.0.0/native/win32-x64/native-artifacts-receipt.json`，SHA-256=`33FCBD7CE5078BA8B9EC9A4D2579E1816DBD6788131D2C431A92FDF0F5806E6B`，platform=`win32`，arch=`x64`，units=11，artifacts=64；WSL 显式 `EMSDK/EMCC/EMXX=temp/tools/emsdk-linux-6.0.1` 运行同一 checker exit 0，生成 `temp/ofstd-release/1.0.0/native/linux-x64/native-artifacts-receipt.json`，SHA-256=`1BCE397378EDA6AA83E45F3ECD122B4BA0A90985824824BB9C8E55E35035EF54`，platform=`linux`，arch=`x64`，units=11，artifacts=53；两者 active targets=`cpp_sdk,ts`，frozen targets 默认未启动=`java,node,php,python`。随后 `node tests/ofstd/release/check-native-artifacts.mjs --version 1.0.0 --module ofstd --readback-required-platforms` exit 1/NO-GO，剩余缺 `linux-aarch64`、`macos-x86_64`、`macos-aarch64` receipts。本记录只证明两个本机可运行 host receipts，不关闭 `feature/native-release-artifacts` 或 V1 GO; covers=policy/native-required-matrix,policy/single-serial-release-go; reviewed=Codex-main; datetime=2026-08-22T11:00:48+08:00
- test/native-artifact-host-receipt-linux-x64: pass: WSL clean HEAD `fdbe98129666bafc22fb1ddd00ce346f248660f2` 首次直接运行 `node tests/ofstd/release/check-native-artifacts.mjs --version 1.0.0 --module ofstd` exit 1，失败点为 `execution active runtime` 的 WASM build 缺 WSL Emscripten；随后在 `temp/tools/emsdk-linux-6.0.1` 安装/activate emsdk `6.0.1` Linux payload，显式 `EMSDK/EMCC/EMXX` 绑定该受管 temp 工具链复跑同一 checker exit 0，输出 `HOST_NATIVE_RECEIPT`，receipt=`temp/ofstd-release/1.0.0/native/linux-x64/native-artifacts-receipt.json`，SHA-256=`96EF83388E963FB88D8A5D4F96A992309748AA0EE32BA4E274EA8B49CF5492E6`，platform=`linux`，arch=`x64`，units=11，artifacts=53，active targets=`cpp_sdk,ts`，frozen targets 默认未启动=`java,node,php,python`；随后 `--readback-required-platforms` exit 1/NO-GO，readback SHA-256=`13C50514F91625FE8BA95C5E29F7929FDBDE247B04A3C895636B59EB1AA0FC9C`，剩余缺 `linux-aarch64`、`macos-x86_64`、`macos-aarch64` receipts 且 `windows-x86_64` receipt commit 不匹配。本记录只证明 Linux x64 host receipt，不关闭 `feature/native-release-artifacts` 或 V1 GO; covers=policy/native-required-matrix,policy/single-serial-release-go; reviewed=Codex-main; datetime=2026-08-22T10:31:53+08:00
- test/native-foundation-linux-harness: pass: WSL release checker 首次运行到 native conformance 后 exit 1，失败点为 `tests/ofstd/check-foundation-runtime.mjs` 对非 Windows `cpp` adapter 直接抛出“当前 Foundation overflow harness 需要 Windows x86 MSVC”。本批改为非 Windows 复用既有 `tests/ofstd/core/native-conformance-runner.mjs` 的 `runFoundationVectors()`，并给 `tests/ofstd/native/foundation_main.cpp` 增加 POSIX `getenv` 拷贝分支；`node --check tests/ofstd/check-foundation-runtime.mjs` exit 0，WSL `node --check tests/ofstd/check-foundation-runtime.mjs && node tests/ofstd/check-foundation-runtime.mjs --adapter=cpp --id=alloc-zero` exit 0，WSL `node tests/ofstd/check-foundation-runtime.mjs --adapter=cpp --id=capability-unknown` exit 0。该记录只解除 Linux Foundation cpp vector harness blocker，完整 Linux release checker 待 clean commit 后复跑，不关闭 feature 或 V1 GO; covers=policy/native-required-matrix; reviewed=Codex-main; datetime=2026-08-22T09:29:00+08:00
- test/native-wsl-clean-status-preflight: pass: WSL2 Ubuntu x86_64 可用，`node -v`=`v22.22.2`、`npm -v`=`10.9.7`，`git/cmake/ninja/c++/cc` 均存在；初始 WSL `git status --porcelain=v1 --untracked-files=all -- packages/docs` 报 `?? packages/docs`，原因是 Windows Junction 在 WSL 视为 symlink，而既有 `.gitignore` 只匹配目录形式。最小增加 `packages/docs` 后，WSL `git check-ignore -v packages/docs` 命中 `.gitignore:104`，全仓 WSL status 仅剩本次 `.gitignore` 修改。该记录只解除 Linux x64 receipt 前置 clean-status blocker，不关闭 `feature/native-release-artifacts` 或 V1 GO; covers=policy/native-required-matrix; reviewed=Codex-main; datetime=2026-08-22T08:58:48+08:00
- test/native-required-readback-gate: fail: `tests/ofstd/release/native-artifacts-model.test.mjs` 先 RED，因 `scripts/release/lib/native-artifacts.mjs` 未导出 required native runtime 矩阵 readback API 而 exit 1；实现后 `node --check scripts/release/lib/native-artifacts.mjs` exit 0，`node --check tests/ofstd/release/check-native-artifacts.mjs` exit 0，`node --test tests/ofstd/release/native-artifacts-model.test.mjs` exit 0、4/4。clean HEAD `1a24644ac0a9` 运行 `node tests/ofstd/release/check-native-artifacts.mjs --version 1.0.0 --module ofstd --readback-required-platforms` exit 1/NO-GO，写出 `temp/ofstd-release/1.0.0/native/native-required-readback.json`，报告缺 `linux-x86_64`、`linux-aarch64`、`macos-x86_64`、`macos-aarch64` receipts，且现有 `windows-x86_64` receipt commit 不匹配。该 gate 只证明 required native matrix 会 fail-closed，不关闭 `feature/native-release-artifacts` 或 V1 GO; covers=policy/native-required-matrix,policy/single-serial-release-go; reviewed=Codex-main; datetime=2026-08-22T08:42:55+08:00
- test/native-artifact-manifest-codegen-checkpoint: pass: 在 clean source commit `b9452405fea9f0e362b091c2672ad1310bb7cb08` 复用受管入口 `node scripts/tooling/pack-codegen-kit.mjs --release-version 1.0.0`，exit 0，生成 `dist/_artifacts/openfsn-codegen-kit-1.0.0.tgz`，SHA-256=`458A75141AC0D879F5D6C99FF0587F950FD3BB8D3CE567675BB173BBB69EFBA3`；随后 `node scripts/release/build-manifest.mjs 1.0.0 --module ofstd` exit 0，写出 `reports/release/1.0.0/artifact_manifest.json`，manifest SHA-256=`9D734E54A1DF559FC6E946D2ADC6DDEEBF697B36DE5DB68E4CA243635F5047A4`，version=`1.0.0`，gitCommit=`b9452405fea9f0e362b091c2672ad1310bb7cb08`，artifacts=107，kind counts native=33/header=14/package=14/sdk=34/wasm=12，包含 `openfsn-codegen-kit-1.0.0.tgz`。该记录只证明 source-commit manifest checkpoint；后续 docs closeout 会改变 HEAD，final commit-bound manifest、多平台 runtime 与 V1 GO 仍未闭合; covers=policy/native-required-matrix,policy/manifest-sha256-current-mechanism,policy/single-serial-release-go; reviewed=Codex-main; datetime=2026-08-22T08:31:34+08:00
- test/native-artifact-manifest-coverage: fail: 将 native artifact 规格从测试目录上移为受管 release lib `scripts/release/lib/native-artifacts.mjs`，`tests/ofstd/release/check-native-artifacts.mjs` 与 `scripts/release/build-manifest.mjs` 共用同一 `expectedNativeArtifactSpecs()`；`node --check scripts/release/lib/native-artifacts.mjs` exit 0，`node --check tests/ofstd/release/check-native-artifacts.mjs` exit 0，`node --check scripts/release/build-manifest.mjs` exit 0，`node --test tests/ofstd/release/native-artifacts-model.test.mjs` exit 0、3/3，`node --test --test-name-pattern "OFSTD release manifest 覆盖" tests/release/foundationReleaseProfile.test.mjs` exit 0、1/1，`node --test tests/release/ofstdEvidenceAggregation.test.mjs` exit 0、25/25，`node --test tests/release/artifactManifestCoverage.test.mjs` exit 0、3/3。随后 `node scripts/release/build-manifest.mjs 1.0.0 --module ofstd` exit 1，输出生成 106 个产物但缺 `dist/_artifacts/openfsn-codegen-kit-1.0.0.tgz`，并由 `validateOfstdArtifactManifest()` 报 `artifact 缺失当前 OFSTD 预期产物`；该结果证明 manifest owner 已覆盖 native/C++ SDK artifacts 且对缺失包 fail-closed，但 final manifest integrity、多平台 runtime 与 V1 GO 仍未闭合; covers=policy/native-required-matrix,policy/manifest-sha256-current-mechanism,policy/single-serial-release-go; reviewed=Codex-main; datetime=2026-08-22T08:22:05+08:00
- test/native-artifact-host-receipt-win32-x64: pass: clean HEAD `e65a65c112ccdb7ef36ee3ae34a279c61a52d88a` 显式 `EMSDK/EMCC/EMXX=temp/tools/emsdk-6.0.1` 后运行 `node tests/ofstd/release/check-native-artifacts.mjs --version 1.0.0 --module ofstd`，exit 0；输出 `HOST_NATIVE_RECEIPT`，receipt=`temp/ofstd-release/1.0.0/native/win32-x64/native-artifacts-receipt.json`，receipt SHA-256=`796E376DD12744F4BC9D290CE3B96FC4A3F1A6DDCC89735BA3D8BFDB228B925E`，platform=`win32`，arch=`x64`，units=11，artifacts=64，其中 native=33、sdk=31，failures=0，active targets=`cpp_sdk,ts`，frozen targets 默认未启动=`java,node,php,python`。本记录只证明当前 Windows x64 host native receipt；final artifact manifest、多平台/架构 runtime readback、sanitizer/final gate 与 V1 GO 仍未闭合; covers=policy/native-required-matrix,policy/single-serial-release-go; reviewed=Codex-main; datetime=2026-08-22T08:13:50+08:00
- test/native-artifact-checker-model: pass: 新增 Plan 指定 `tests/ofstd/release/check-native-artifacts.mjs` 与 `tests/ofstd/release/native-artifacts-model.mjs`，checker 仅复用现有 `scripts/native/build-module-native.mjs`、`tests/ofstd/native/check-native.mjs --build`、`ofstdReleaseUnits()`、`release-utils` 与 `temp/ofstd-release/1.0.0/native/<platform>-<arch>/native-artifacts-receipt.json`，不新增第二套 runner/manifest/registry；`node --check tests/ofstd/release/check-native-artifacts.mjs` exit 0，`node --check tests/ofstd/release/native-artifacts-model.mjs` exit 0，`node --test tests/ofstd/release/native-artifacts-model.test.mjs` exit 0、3/3；dirty checkout 负例 `node tests/ofstd/release/check-native-artifacts.mjs --version 1.0.0 --module ofstd` exit 1 并拒绝绑定 receipt。clean-host receipt、final artifact manifest 与多平台 runtime 仍 pending，feature 仍 blocked; covers=policy/native-required-matrix,policy/single-serial-release-go; reviewed=Codex-main+Codex-subagent; datetime=2026-08-22T08:03:18+08:00
- test/native-no-post-link-normalization: pass: 移除 `scripts/native/build-module-native.mjs` 中遗留 `scrubAbsoluteBuildPaths` post-link byte scrub；`node --test tests/ofstd/release/reproducible-build-msvc-rules.test.mjs` exit 0、4/4，新增断言锁定 native release 构建入口不得执行 post-link binary normalization；`node scripts/native/build-module-native.mjs --module foundation --skip-node-addon --skip-java-jni --force` exit 0，输出 frozen Node addon 与 Java JNI 未进入默认 Native 构建且无 scrub 日志；显式 `EMSDK/EMCC/EMXX=temp/tools/emsdk-6.0.1` 后 `node tests/ofstd/native/check-native.mjs --build` exit 0。本记录只移除 native release blocker，不关闭 `feature/native-release-artifacts` 或 V1 GO; covers=policy/native-required-matrix,policy/reproducible-clean-build,policy/single-serial-release-go; reviewed=Codex-main; datetime=2026-08-22T07:56:31+08:00
- test/native-release-artifacts-no-go: fail: `node tests/ofstd/native/check-native.mjs --build` 初始 exit 1，原因是 `tests/modules/ofstd/vectors/foundation.json` 的 `capability-known` 仍期望旧 `0.7.0` 编码 `30064771072`，而唯一版本源 `cpp/runtime/ofsn_abi.h` 已为 `1.0.0` 编码 `281474976710656`；最小修复后 `node tests/ofstd/check-abi-capability.mjs` exit 0，`node --test tests/release/ofstdReleaseVersion.test.mjs` exit 0、8/8，显式受管 EMSDK env 后 `node tests/ofstd/native/check-native.mjs --build` exit 0，输出本机 active native lane 通过且 frozen targets 默认未启动。但 `tests/ofstd/release/check-native-artifacts.mjs` 仍不存在，未生成 `temp/ofstd-release/1.0.0/native/**` release receipt，未把 native 动态/静态库/C++ SDK artifacts 纳入 commit 绑定 manifest 与多平台/架构 runtime readback；因此 `feature/native-release-artifacts` 为 NO-GO/blocked，V1.0.0 technical GO 不成立; covers=policy/native-required-matrix,policy/frozen-candidate-no-feature-work,policy/single-serial-release-go; reviewed=Codex-main+Codex-subagent; datetime=2026-08-22T07:33:54+08:00
- test/reproducible-double-clean-acceptance: pass: clean HEAD `23e5223296a0` 运行 `node tests/ofstd/release/check-reproducible-build.mjs --version 1.0.0 --module ofstd`，exit 0，输出 `GO mode=acceptance`、`sourceCommit=23e5223296a05ef75305a2feb1ea82b0c8a1227b`、`runRoot=<repo-root>\temp\ofstd-release\1.0.0\repro\run-23e5223296a0-1787321202786`；lane-a/lane-b command-1/2/3/4 均 exit 0，package shasum 分别稳定为 `6e2d9c6f2bbc9a47c691503fa587dff2c7d73ce8` 与 `3aeb49ad2ed477a5aa429faa22cb99114fecc78b`，install-smoke active ofstd passed，`realAcceptance=RUN`。该记录关闭 reproducible acceptance，不关闭 V1.0.0 technical GO; covers=policy/reproducible-clean-build,policy/fresh-offline-artifacts-only; tests=tests/release/foundationWasmExportsTemplate.test.mjs,tests/release/wasmExportNormalization.test.mjs,tests/ofstd/release/reproducible-build-command-profile.test.mjs,tests/ofstd/release/reproducible-build-layout.test.mjs,tests/ofstd/release/reproducible-build-msvc-rules.test.mjs,tests/ofstd/release/reproducible-build-toolchain.test.mjs,tests/ofstd/release/check-reproducible-build.mjs; reviewed=Codex-main; datetime=2026-08-21T22:40:00+08:00
- test/reproducible-msvc-pathmap-checkpoint: pass: `cl.exe` 本机探测确认 `/pathmap:` 受支持且要求 `/experimental:deterministic`；compile path handling 已从 lane-specific `/d1trimfile:${OFSL_ROOT}` 收敛为 `/pathmap:${OFSL_ROOT}=.`，focused rule test 3/3，foundation native build exit 0，实际 Ninja flags 含 `/Brepro /experimental:deterministic /pathmap:<repo-root>=.`，且未触发既有 absolute path scrub 日志；随后 clean HEAD `23e5223296a0` 完整 double-clean checker exit 0/GO。本记录只证明该 checkpoint 支撑 reproducible acceptance，不声明 V1.0.0 technical GO; covers=policy/reproducible-clean-build,policy/fresh-offline-artifacts-only; reviewed=Codex-main; datetime=2026-08-21T22:40:00+08:00
- test/reproducible-msvc-object-deterministic-checkpoint: pending: clean HEAD `0700000f856f` full checker 四个 entrypoint 均 exit 0，但 snapshot mismatch 已缩小为 Windows static LIB 与 manifest SHA；execution/synchronization DLL 不再 mismatch。剩余差异为 static archive 内 COFF object header 4 字节 stamp/hash 与 8 字节 object 记录；当前 batch 在同一 helper 中追加 `/experimental:deterministic`，focused rule test 3/3，foundation native build exit 0，实际 Ninja flags 含 `/Brepro /experimental:deterministic /d1trimfile:<repo-root>`。完整 double-clean checker 待该 batch clean commit 后复跑；不声明 feature done 或 V1.0.0 technical GO; covers=policy/reproducible-clean-build,policy/fresh-offline-artifacts-only; reviewed=Codex-main; datetime=2026-08-21T22:05:00+08:00
- test/reproducible-msvc-path-trim-checkpoint: pending: clean HEAD `9d88381364e1` 的完整 checker 已真实运行，四个 entrypoint 均 exit 0，但 snapshot 因 materialized Windows native artifacts NO-GO：static LIB 普遍不一致，execution/synchronization DLL 亦不一致；字节定位显示 MSVC unnamed namespace/internal symbol 含路径派生 `?A0x...` hash。当前 batch 在同一 `ofsl_apply_msvc_reproducible` helper 中追加 `/d1trimfile:${OFSL_ROOT}`，focused `node --test tests/ofstd/release/reproducible-build-msvc-rules.test.mjs` exit 0、3/3，foundation native build exit 0 且实际 `build.ninja` compile flags 含 `/Brepro /d1trimfile:<repo-root>`；完整 double-clean checker 待该 batch clean commit 后复跑。本记录不声明 `feature/reproducible-release-build` done 或 V1.0.0 technical GO; covers=policy/reproducible-clean-build,policy/fresh-offline-artifacts-only; reviewed=Codex-main; datetime=2026-08-21T21:45:00+08:00
- test/reproducible-msvc-brepro-native-checkpoint: pass: MSVC CMake/Ninja rules 已覆盖 compile、shared/module/executable link 与 static archive `lib.exe` 三类规则：root `ofsl_runtime`、foundation shared/static/node/jni、module shared/static/test/demo/node/jni 均经现有 helper 接入 `/Brepro`；模型 `node --test tests/ofstd/release/reproducible-build-msvc-rules.test.mjs` exit 0、3/3，focused release model `node --test tests/ofstd/release/reproducible-build-command-profile.test.mjs tests/ofstd/release/reproducible-build-layout.test.mjs tests/ofstd/release/reproducible-build-msvc-rules.test.mjs tests/ofstd/release/reproducible-build-toolchain.test.mjs` exit 0、44/44；foundation native `node scripts/native/build-module-native.mjs --module foundation --skip-node-addon --skip-java-jni --force` 双 clean exit 0，DLL SHA-256=`31D248E6DDCE32C6D1E304A6AF3F38058093E281E62D3F3A6CEAD9F8FE4E764B`、import LIB SHA-256=`F064A3AAE47980C4747266D97589DCE63C34659745320A1F9173198B3D863DE1`、static LIB SHA-256=`3E0F5C628637F98460362E0CA2F932BFE257228AB23CAA781D762C0C1D3823F8` 两次一致；未加入 `/timestamp:0`、`ZERO_AR_DATE` 或新的 post-link binary normalization。本记录只关闭 Windows native reproducibility blocker 的 focused checkpoint，完整 double-clean acceptance 与 V1.0.0 technical GO 仍 pending; covers=policy/reproducible-clean-build,policy/fresh-offline-artifacts-only; reviewed=Codex-main+Codex-subagent; datetime=2026-08-21T21:18:00+08:00
- test/foundation-wasm-exports-template: pass: foundation 专用 Generator 模板已加入受控 `_free` runtime export；`node --test tests/release/foundationWasmExportsTemplate.test.mjs tests/release/wasmExportNormalization.test.mjs` exit 0、5/5，`node --test tests/ofstd/release/reproducible-build-command-profile.test.mjs tests/ofstd/release/reproducible-build-layout.test.mjs tests/ofstd/release/reproducible-build-msvc-rules.test.mjs tests/ofstd/release/reproducible-build-toolchain.test.mjs` exit 0、41/41，foundation 单模块 Generator exit 0；`ofsn_*` 缺失/多余仍 fail-closed。不全局放宽 checker；真实 double-clean acceptance 仍未通过且本批未重跑，不声明 `feature/reproducible-release-build` done 或 V1.0.0 technical GO; covers=policy/wasm-required-matrix,policy/reproducible-clean-build; reviewed=Codex-subagent; datetime=2026-08-21T17:10:19+08:00
- test/reproducible-managed-typescript-checkpoint: pending: 已建立受管 TypeScript checkpoint `temp/tools/typescript-5.9.3`，tree SHA-256=`62d2e3bbc12536c7f1f59c089fdeeb41ca7e51857a7d1cf97dd541de5bca7009`；dry-run `node tests/ofstd/release/check-reproducible-build.mjs --version 1.0.0 --module ofstd --dry-run --allow-non-acceptance-zero` exit 0，输出 `sourceRepoRoot=<repo-root>`、`managedToolsRoot=<repo-root>\temp\tools`、`typescriptSource=EXTERNAL_MANAGED_TOOL`、`typescriptToolRoot=<repo-root>\temp\tools\typescript-5.9.3`、`toolchainReceipt=NOT-RECORDED`、`realAcceptance=NOT-RUN`；仅为工具来源 checkpoint，不关闭 `feature/reproducible-release-build`，不构成 V1.0.0 technical GO; covers=policy/reproducible-clean-build,policy/fresh-offline-artifacts-only; reviewed=Codex-subagent; datetime=2026-08-21T15:34:38+08:00
- test/reproducible-offline-policy-checkpoint: pass: 已完成 offline policy/fail-closed checkpoint：formal lane 已移除 root bootstrap；`build-sdk` 不执行包内 `npm install` 或 `npx`；`independent-install` 使用严格 `--offline`；checker 已隔离 `NPM_CONFIG_USERCONFIG`、`npm_config_userconfig` 及明显用户 npm 配置入口；该记录不证明 clean lane TypeScript supply 或 formal acceptance; covers=policy/reproducible-clean-build,policy/fresh-offline-artifacts-only; reviewed=Codex-main; datetime=2026-08-21T14:31:37+08:00
- test/reproducible-formal-offline-acceptance: fail: 最新真实 reproducible acceptance 因 npm `ENOTCACHED` 失败，formal acceptance 未通过；问题已推进到受控 dependency supply 闭合，当前不声明 reproducible feature done，也不声明 V1.0.0 technical GO; covers=policy/reproducible-clean-build,policy/fresh-offline-artifacts-only,policy/formal-gate-no-skip; reviewed=Codex-main; datetime=2026-08-21T14:31:36+08:00
- test/reproducible-clean-lane-typescript-source: pending: clean lane 的 TypeScript supply 仍为 P1 NO-GO/pending；focused model 只证明当前 checkout 本地 compiler 解析与 `typescriptSource=CHECKOUT_LOCAL_REQUIRED` 证据，不证明 clean lane 已具备受控来源; covers=policy/reproducible-clean-build,policy/fresh-offline-artifacts-only; reviewed=Codex-main; datetime=2026-08-21T14:31:35+08:00
- test/v1-release-prerequisite-freeze-refresh: pass: `node tests/ofstd/release/check-prerequisite-freeze.mjs --refresh` exit 0，复用同一 `reports/release/1.0.0/ofstd_release_freeze.json`；随后 checker exit 0，输出 `GO source=ea267e041bca77b39021a0d38a4625bd63a8dd9c head=1080518197b02fd3bead655e6db00fefdb4d0d26`，freeze record commit/head=`1080518197b0`；prerequisite-freeze batch closed，不构成 V1.0.0 technical GO; covers=policy/v0-9-go-hard-prerequisite,policy/frozen-candidate-no-feature-work,policy/single-serial-release-go; reviewed=Codex-subagent; datetime=2026-08-21T11:38:26+08:00
- test/v1-version-sync-materialization-closeout: pass: version/materialization commit=`5e9760dcf195acba0be8105c19ea2f21134313ca`，model fix commit=`ea267e041bca`；`node scripts/quality/check-version-sync.mjs --version 1.0.0 --module ofstd --require-materialized` exit 0，14 个 source/materialized package 与 consumer manifest 13 个 package 同步；`node --test tests/ofstd/release/release-prerequisite-freeze-model.test.mjs tests/release/versionSync.test.mjs tests/release/buildAllFoundationStages.test.mjs tests/cmake/ResolveCmakeTools.test.mjs` exit 0、44/44 pass；`dist/sdk` active TS/C++/WASM/native consumer evidence 存在，默认 materialized artifacts 排除 frozen Node/PHP/Java/Python。batch closed，不关闭后续 `feature/sdk-package-materialization` 或 V1.0.0 technical GO; covers=policy/version-domain-separation,policy/frozen-candidate-no-feature-work,policy/single-serial-release-go; reviewed=Codex-subagent; datetime=2026-08-21T11:38:26+08:00
- test/v1-version-sync-module-profile: pass: `node scripts/sdk/pack.mjs --module ofstd --release-version 1.0.0` exit 0；`node scripts/sdk/materialize-delivery.mjs --module ofstd --skip-build --release-version 1.0.0` exit 0；`node scripts/quality/check-version-sync.mjs --version 1.0.0 --module ofstd --require-materialized` exit 0，14 个 source/materialized package 与 consumer manifest 13 个 package 同步；本批 materialized version evidence 限定为 `dist/sdk/consumer/consumer-manifest.json`、`dist/sdk/manifest.json`，不关闭 `feature/sdk-package-materialization`；`node --test tests/release/versionSync.test.mjs tests/release/buildAllFoundationStages.test.mjs` 16/16，resolver+freeze model 25/25，`git diff --check` exit 0。只关闭 `feature/version-sync` 第二项，旧 `72a8418d` freeze checkpoint 后的 source changes 仍需同一 record `--refresh`，待本批 source commit 后由主代理执行；后续 10 项与 V1.0.0 technical GO 仍 pending; covers=policy/version-domain-separation,policy/frozen-candidate-no-feature-work,policy/single-serial-release-go; reviewed=Codex-subagent; datetime=2026-08-21T10:50:37+08:00
- test/v1-version-sync-recovery: blocked: Mendel P1 复核确认旧 `72a8418d` / source=`5aee4e9934619ece0ba9a378818e84a4d3fb6178` freeze checkpoint 仅为历史输入；当前 version-sync source/config/test changes 不得被旧 metadata allowlist 放行，必须在 clean HEAD 使用 `--refresh` 复用 `reports/release/1.0.0/ofstd_release_freeze.json`。模型测试 18/18、version/build focused 10/10、source-only exit 0；严格物化因 17 个 active SDK package 与 `dist/sdk/consumer/consumer-manifest.json` 缺失 exit 1，当前 dirty checkout 的真实 refresh exit 1；feature 保持 partial，不构成 V1.0.0 technical GO; covers=policy/version-domain-separation,policy/frozen-candidate-no-feature-work,policy/single-serial-release-go; reviewed=Codex-subagent; datetime=2026-08-21T09:54:16+08:00
- test/v1-version-sync-source: pass: 三份 workspace source package 已为 `1.0.0`；`node --test tests/release/versionSync.test.mjs tests/release/buildAllFoundationStages.test.mjs` 9/9 exit 0，`node scripts/quality/check-version-sync.mjs --version 1.0.0` exit 0，严格 `--require-materialized` 因 17 个 active TS package 尚未物化而 exit 1；本记录只证明版本源/传播模板、build:all strict wiring 与 frozen/schema fail-closed，不证明 SDK/consumer 产物或 V1.0.0 technical GO; covers=policy/version-domain-separation; reviewed=Codex-subagent; datetime=2026-08-21T09:31:33+08:00
- test/v1-release-prerequisite-freeze: pass: clean source checkpoint `5aee4e9934619ece0ba9a378818e84a4d3fb6178` 执行 `node tests/ofstd/release/check-prerequisite-freeze.mjs --write` exit 0，生成 `reports/release/1.0.0/ofstd_release_freeze.json`；parent report candidate=`0e315f791888d0fd2b4e61cc213739c9a3b12615`、55/55，allowlist 不含 checker/model/test。仅关闭第一项 feature，第二段 metadata commit 后最终 checker 由主代理执行，其余 11 个 feature 与 `test/v1-release-go` 仍 pending，不构成 V1.0.0 technical GO; covers=policy/v0-9-go-hard-prerequisite,policy/frozen-candidate-no-feature-work,policy/single-serial-release-go; reviewed=Codex-subagent; datetime=2026-08-21T01:16:18.519Z
- test/v1-release-go: pending: Plan0032 已记录 `test/v0-9-go: pass` 的 OFSTD v0.9.0 local technical GO，但尚未冻结 v1.0.0 候选、构建制品、生成 manifest/audit 或执行外向发布；当前不得声明 V1.0.0 technical GO 或已发布; covers=policy/v0-9-go-hard-prerequisite,policy/formal-gate-no-skip,policy/single-serial-release-go,policy/external-release-explicit-authorization; reviewed=unassigned; datetime=2026-08-12T14:33:17.009Z

### featureLogicCheckpoint [checker/protocol 与 formal feature 分界]

本轮只接受 checker/protocol logic 的闭环，不把 logic GREEN 记为 formal feature done；当前 live evidence ceiling 如下：

| feature | checker/protocol logic | formal feature/evidence ceiling |
|---|---|---|
| Native | 唯一 registry target contract、required readback 与 fail-closed 缺口判断已接受 | NO-GO：仍缺 `linux-aarch64`、`macos-x86_64`、`macos-aarch64` receipts/readback |
| WASM | artifact contract 与 browser capability gate 已接受；`64471a98` formal receipt GO | partial：checkpoint 已闭合，最终 source `S` 仍须重跑同源 receipt |
| SDK/package | registry/package plan、metadata/runtime dependency readback logic 已接受；`64471a98` formal receipt GO | partial：13 packages checkpoint 已闭合，最终 source `S` 仍须重跑同源 receipt |
| fresh/offline | resource/path/junction/offline、C/C++ 与 target-specific unsupported logic 已接受；`64471a98` formal receipt GO | partial：22 resource observations checkpoint 已闭合，最终 source `S` 仍须重跑同源 receipt |
| compatibility | formal full-run 与 immutable archive fail-closed logic 已接受 | NO-GO/blocked：真实 checker 已确认 v0.8 archive/consumer/formal evidence 不完整 |
| baseline/manifest/formal/archive | S/F 绑定、只读 verifier 与 no-self-reference protocol 已接受 | NO-GO：尚无 clean `S`/`F` baseline、manifest、formal、archive receipts；不构成 V1 technical GO |

协议固定为：source `S` 计算 `sourceTree` 时排除自身 `reports/release/<version>/source-declaration.json` anchor；archive `F` 计算 `archiveTree` 时排除自身 `reports/release/<version>/archive_receipt.json`；annotated `v<version>` tag 必须绑定 `F`。`F` verifier 只读，不得通过重生成 manifest/audit 修复绑定问题。

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active；Plan0032 v0.9 GO、Plan0033 freeze、version-sync/materialization 与 reproducible double-clean 已有证据。clean checkpoint `64471a98` 的 SDK/WASM/fresh formal receipts 均 GO，Windows native checkpoint `3603b5bf` GO；随后 canonical readback 与 Linux tool symlink 修复推进 HEAD，最终 source 仍须重跑。compatibility 已真实 NO-GO：v0.8 immutable archive/consumer/formal evidence 不完整。native 仍缺 linux-aarch64 与 macOS x64/arm64；baseline/manifest/formal/archive 不得启动。V1.0.0 technical GO=NO-GO。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

在本版文档 commit 后选定最终 source `S`，重跑 Windows/WSL x64、SDK、WASM、fresh receipts 与 required readback。Native 必须补齐 linux-aarch64/macOS receipts，compatibility 必须有真实 v0.8 archive/candidate consumer；两者未闭合前禁止 baseline、manifest、formal gate 与 archive `F`。V1 technical GO 保持 NO-GO。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成 SDK/WASM/fresh formal checkpoint，修复 Windows offline npm、target-specific resource smoke、canonical receipt readback、native target set 与 Linux EMSDK internal symlink 摘要；Windows x64 native checkpoint GO。compatibility 真实 NO-GO 已定位为不可变 v0.8 archive/consumer/formal 缺项。最终同源 receipts、WSL x64、required 三平台、baseline/manifest/formal/archive 仍未闭合；V1 technical GO=NO-GO。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 6.1 | 2026-08-23 | SDK/WASM/fresh formal checkpoint GO；compatibility 真实 NO-GO；canonical receipt、native target set 与 Linux tool symlink readback 修复，保持 V1 technical NO-GO。
- 5.5–6.0 | 2026-08-22 | SDK/WASM clean fixed point、tool readback 与 browser 完成；fresh I/O、path scan、MSVC UTF-8、runtime/Types header closure GREEN，formal receipts 串行重跑中。
- 5.4 | 2026-08-22 | 刷新 Foundation `_free`、runtime dependency 与双宿主 Native 交付物；17/17 package 模型及 strict version-sync 通过，formal receipts 仍 pending。
- 5.2–5.3 | 2026-08-22 | 同步 73/22/201 最终回归、第二轮审查修复与 prerequisite surface refresh；保持 V1 technical GO=NO-GO。
- 5.1 | 2026-08-22 | 同步最终 73/22/198、审查 P0/P1/P2、focused/audit 与 compatibility NO-GO 证据，保持 V1 technical GO=NO-GO。
- 5.0 | 2026-08-22 | 同步 changed-set、archive-tree 与 compatibility NO-GO 证据，保持 V1 technical GO=NO-GO。
- 4.7–4.9 | 2026-08-22 | browser/materialization 证据、AIAudit 长度与 acceptance `covers` 收敛；clean S 缺口与 V1 NO-GO 保留。
- 4.4–4.6 | 2026-08-22 | 固定 S/F 两阶段、no-self-reference、archive 白名单与 lane 并行边界；Native/R3/R4 仍 fail-closed。
- 4.3 | 2026-08-22 | 当前 HEAD x86-only receipts 通过；readback 仅剩 linux-aarch64/macOS。
- 4.2 | 2026-08-22 | 同 HEAD Win/Linux x64 receipts 通过；readback 缺 linux-aarch64/macOS。
- 4.1 | 2026-08-22 | WSL Linux x64 native receipt 通过；required readback 仍 NO-GO。
- 4.0 | 2026-08-22 | Foundation cpp harness 改用既有 native conformance runner。
- 3.1–3.9 | 2026-08-22 | native checker、manifest coverage、readback gate、WSL blocker 与 Windows/Linux x64 checkpoints 收敛；V1 pending。
- 3.0 | 2026-08-21 | `23e5223296a0` reproducible double-clean GO；V1 pending。
- 2.6–2.9 | 2026-08-21 | MSVC deterministic native rules checkpoint。
- 2.5 | 2026-08-21 | foundation WASM exports template 加入受控 `_free`，focused GREEN。
- 2.0–2.4 | 2026-08-21 | version-sync/materialization、managed TypeScript 与 offline checkpoints；V1 pending。
- 1.x | 2026-08-12..21 | 早期 freeze/version-sync/docs-handoff 细节见本文件 acceptanceRecords 与 Git 历史。
