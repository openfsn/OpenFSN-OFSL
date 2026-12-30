---
id: ofsl-version-stability-and-ofsc-unblock-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: _tooling
version: "1.6"
datetime: "2026-07-23T17:15:29+08:00"
---

# title [OFSL 0.1.0 版本稳定与 OFSC 解阻计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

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

[docs/_tooling/plan/0005-main-pipeline-implementation-hardening-plan.md](0005-main-pipeline-implementation-hardening-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

尽快建立可被 OFSC 和其他上层项目稳定消费的 OFSL 0.1.0 兼容基线，先恢复当前 OFSC real adapter，再闭合版本真源、baseline、独立包安装、consumer manifest 和 release candidate 门禁；不以历史通过、Junction 可用或局部构建代替稳定交付证据。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSC Node sidecar 最初通过 Junction 消费 OFSL `dist/node/crypto`，package export 曾指向缺失的 `Crypto.js` 并阻塞 real adapter；该派生物已恢复且 OFSC CI 已通过。OFSL 0017 正在推进 composite/optional/typed SDK 闭环且工作区存在未提交实现，不能直接作为稳定版本发布。当前基础包与启用的 npm SDK package release 版本均为 0.1.0，仓内已有按 release 版本分桶的 IDL/ABI baseline；IDL / IR Schema、registry 与 ABI baseline 属独立版本域，不得与 package release 版本强制写成同一数值。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL Compiler、Generator、C API、SDK、consumer delivery、release 维护者，以及依赖 OFSL 公共包、manifest 和 Native 资产的 OFSC/OFSUI/Commons 维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本计划只稳定 OFSL 基础合同和正式交付面：0.1.0 package release 版本域、现有 `ofsn_*` add-only ABI、独立的 IDL/IR/manifest schema 版本域、codegen-kit 与 consumer-kit exports/CLI、SDK/Native 资产、baseline diff、pack/fresh/offline consumer 和 OFSC 兼容 smoke。0017 的 Business-agnostic codec/typed SDK 实现仍由 0017 管理；OFSC Native Profile、Business IR、backend、runtime 与 fallback 继续只归 OFSC plan 0003。未完成跨平台 release gate 前只允许声明 development unblock 或 release candidate，不声明正式 release。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 范围 | 允许修改 | 目标 |
|---|---|---|
| 文档与状态 | docs/_tooling/plan/0012-0018、docs/development/README.md、docs/collaboration/**；OFSC plan 0003 仅同步跨仓状态 | 修正 SSOT、manifest、currentStatus 与稳定化路由 |
| 版本与兼容锚点 | 公共 package metadata、schema、registry、baseline、release/version 校验脚本 | package release 版本域一致；IDL/IR/registry/ABI 各自机检，不强制数值相等 |
| Baseline gate | scripts/build/**、scripts/release/**、对应测试 | 已存在 baseline 时 --against 必填；不存在 baseline fail-fast |
| OFSC 即时解阻 | 正式 build:sdk 产物与 OFSC 既有 CI/smoke | 恢复 Crypto.js/d.ts，证明当前 real adapter 可运行；不把 Junction pass 当 release |
| 稳定交付 | pack:codegen-kit、pack:sdk、materialize、consumer manifest、fresh/offline smoke | OFSC 不依赖 sibling 源码或根脚本即可安装和消费 |
| Release candidate | release manifest/audit/report 与兼容矩阵 | 固定 commit、lock、toolchain、版本和 sha256；required gate 未闭合则保持 pending |
| 明确排除 | 0017 codec/DTO/optional/matrix 代码、OFSC Business IR/backend/runtime、OFSUI UI | 不重复在 0018 实现，不扩大 OFSL 业务边界 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] S0：创建、审计并单独提交本 PlanV1；计划已由独立本地提交 `3cc2d389` 纳入 HEAD，稳定化代码实施可按后续阶段开始。
- [x] S1：修正 0012/0014/0015/0016 与 OFSC plan 0003 的 SSOT、条件性 fallback manifest、tooling-local diagnostics、架构引用和四层状态；同步 development/Progress/Task-Queue/Dev-Log。
- [x] S2：`node scripts/sdk/build-sdk.mjs` exit 0，恢复 `Crypto.js` / 声明文件并使 OFSC `pnpm run ci` exit 0；仅标记 development unblock。公开 `npm run build:sdk` 的 WSL prebuild 超时另行保留为工程阻塞。
- [x] S3：owner 确认 `0.1.0` 从未发布后，RFC-0011 已 accepted；受管脚本一次性重建 IDL/C ABI/WASM exports baseline，随后 `diff-baseline.mjs 0.1.0` 为 add-only，重建后的 bucket 立即恢复不可覆盖。
- [x] S4：已修复 build:all/check:release 的 baseline 防绕过与版本同步；已有 baseline 时 --against 必填，不存在 baseline fail-fast，基础包、启用 SDK、runtime dependency 与 consumer manifest packages 纳入一致性检查。该步骤完成不代表 baseline compatible 或 release 通过。
- [x] S5：codegen-kit/consumer-kit/runtime/crypto/crypto-node release tgz 已物化，consumer manifest/native assets 与 artifact manifest 已刷新；`dist/_artifacts/openfsn-ofsl-crypto-node-0.1.0.tgz` 已重打并包含 win32-x64/linux-x64 prebuild。
- [x] S6：`node scripts/release/release-gate.mjs 0.1.0 --against=0.1.0` exit 0，`reports/release/0.1.0/artifact_manifest.json` 与 `reports/release/0.1.0/audit_report.json` 已生成；composite 六 target product artifacts、C++/Java/PHP/Python runtime roundtrip、coverage 与 sanitizer 均为 passed。
- [x] S7：full CI、formal release gate、受管 proof refresh 与 AIAudit 收尾已执行；按主题本地提交收口，默认不 push。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| S0-S2 | 立即解除 OFSC 开发阻塞 | 当前批次 | 计划提交、合同修正、Crypto.js、OFSC CI/smoke |
| S3-S4 | 冻结兼容合同和硬化 release gate | 紧接当前批次 | 0.1.0 baseline、版本/against 机检 |
| S5 | 独立包与离线消费闭环 | 稳定化第二批 | codegen-kit/consumer-kit/SDK tarball 与 fresh/offline proof |
| S6-S7 | release candidate 收口 | 0017 可审查提交后 | manifest、audit、repro、CI 与跨仓验收 |
| 正式 release | 跨平台 required gate 全部满足 | 不预设日期 | 仅真实 release 证据允许 done |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 / 停止条件 |
|---|---|---|
| 0017 dirty 与稳定化重叠 | 混入未完成 ABI/codec 变化 | 0018 不改 0017 文件；无法隔离即停止，release 等待 0017 独立提交 |
| Junction 恢复被误报为稳定发布 | 其他 checkout 仍不可用 | 明确区分 development unblock、packed consumer pass、release candidate、正式 release |
| baseline 参数遗漏或拼错 | breaking change 被当首发 | 已存在 baseline 时 --against 必填，不存在即失败 |
| 版本真源分散 | 包/IDL/ABI/manifest 漂移 | 单一版本输入 + 跨包/ABI/manifest 机检 |
| artifact manifest 覆盖不足 | 缺包或 Native 资产仍通过 | 强制 consumer manifest、codegen-kit、Node/Native 资产和 required lane 证据 |
| 为 OFSC 解阻引入业务语义 | OFSL 破坏 P11 | 只稳定领域中立 tooling/C API/consumer delivery，发现 Business IR/lowering 立即停止 |
| 环境缺平台工具链 | release 证据不完整 | 标记 toolchain-blocked，禁止以 optional/local pass 替代 required pass |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/plan-before-code: 0018 必须有 create proof、定向审计和独立本地提交，进入 HEAD 后才允许稳定化代码改动; bind=feature/stability-plan
- policy/ofsc-contract-first: OFSC 依赖的 codegen-kit、consumer-kit、manifest、Crypto Node SDK 和 ofsn_* ABI 必须先冻结并有独立消费证据; bind=feature/ofsc-development-unblock,feature/compatibility-baseline,feature/packed-consumer-proof
- policy/no-0017-overlap: 0018 不实现或重写 0017 的 codec、DTO、optional ABI 和 matrix；0017 未独立闭合时不得标记正式 release; bind=feature/compatibility-baseline,feature/release-candidate
- policy/baseline-cannot-bypass: 仓内已有 baseline 时 release/build 命令必须显式指定有效 --against，缺失或不存在均失败; bind=feature/release-gate-hardening
- policy/version-domains-separated: 0.1.0 package release 版本必须覆盖基础包、启用 SDK、consumer manifest packages 与 release manifest；IDL/IR Schema、registry 和 ABI baseline 按独立版本域校验，禁止强制数值相等; bind=feature/compatibility-baseline,feature/release-gate-hardening
- policy/evidence-levels-separated: Junction/本地构建只算 development unblock，pack/fresh/offline 才算 consumer pass，required release gate 全过才算正式 release; bind=feature/ofsc-development-unblock,feature/packed-consumer-proof,feature/release-candidate
- policy/ofsl-boundary-preserved: 0018 不得引入 OFSC Native Profile、Business IR、semantic lowering、业务 runtime 或 fallback 实现; bind=feature/docs-contract-correction,feature/compatibility-baseline,feature/release-candidate
- policy/fallback-manifest-conditional: fallback manifest 仅在 Decision/ADR 与 threat model 接受且 lane 显式启用时生成；未启用不阻塞 required Native gate; bind=feature/docs-contract-correction
- policy/ofsc-official-delivery-only: OFSC 的正式消费证据必须来自 packed exports/CLI、consumer manifest 或稳定 `ofsn_*` C API；Junction / workspace sibling path 只算 development unblock，不算 packed consumer 或 release; bind=feature/ofsc-development-unblock,feature/packed-consumer-proof,feature/release-candidate
- policy/dirty-preservation: 必须保留并隔离既有 dirty 改动，只提交本计划/本批次相关文件，无法分离即停止; bind=feature/stability-plan,feature/docs-contract-correction,feature/release-gate-hardening,feature/docs-closeout

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### foundation-features [计划与基础合同]

- feature/stability-plan: done: 稳定化范围、阶段和证据边界已成文，通过定向 AIAudit 与真实 hook，并由独立本地提交 3cc2d389 纳入 HEAD；不代表构建、测试或 release 通过; type=doc; files=docs/_tooling/plan/0018-ofsl-version-stability-and-ofsc-unblock-plan.md; tests=docs/_tooling/plan/0018-ofsl-version-stability-and-ofsc-unblock-plan.md
- feature/docs-contract-correction: done: OFSL 镜像与 OFSC 唯一实现 SSOT、fallback 和状态边界已修正并定向审计; type=doc; files=docs/_tooling/plan/0012-ofsc-business-native-compilation-plan.md,docs/_tooling/plan/0014-ofsl-reusable-ts-native-tooling-plan.md,docs/_tooling/plan/0015-ofsc-cpp-backend-and-ofsl-capi-plan.md,docs/_tooling/plan/0016-ofsc-native-runtime-and-release-acceptance-plan.md; tests=docs/_tooling/plan/0012-ofsc-business-native-compilation-plan.md
- feature/ofsc-development-unblock: done: Node SDK 派生物、真实 SHA-256、OFSC CI/smoke 已通过; type=code; files=dist/node/crypto; tests=tests/build/check-ofsc-development-unblock.mjs
- feature/compatibility-baseline: done: 11 个 package release 版本与 runtime dependency 已机检；owner 确认 0.1.0 未发布，RFC-0011 授权唯一一次 pre-release reset，IDL/C ABI/WASM exports baseline 已由受管脚本重建并恢复不可覆盖，当前 diff add-only; type=config; files=packages,dist,baseline,ofsl/dsl/modules/crypto/crypto.ofsl.ts,docs/rfc/RFC-0011-unreleased-0.1.0-baseline-reset.md; tests=tests/release/versionSync.test.mjs,scripts/release/diff-baseline.mjs,tests/release/baselineExtractionSafety.test.mjs
### release-features [交付与发布]

- feature/release-gate-hardening: done: baseline 防绕过、版本域同步、tooling/materialize stage、manifest required 覆盖与一基 ABI 诊断已实现，13 项 focused tests、CLI 负例和 changed-set audit 通过；完整 CI/release 归 S6-S7; type=code; files=scripts/build,scripts/release,scripts/quality/check-version-sync.mjs; tests=tests/build,tests/release
- feature/packed-consumer-proof: partial: codegen-kit/consumer-kit 已 pack，并在仓内 `temp/**` 的独立 node_modules 完成 cache-assisted offline fresh install、realpath/工作区路径泄漏检查与 hash 校验；完整 SDK consumer/repro 仍 pending; type=code; files=scripts/tooling,scripts/sdk,packages; tests=tests/build/check-foundation-consumer-install.mjs,tests/release/foundationInstallIsolation.test.mjs
- feature/release-candidate: done: 固定 0.1.0 来源并执行正式 release gate，schema/compiler/generator/registry/baseline/native/wasm/crosslang/composite runtime/coverage/sanitizer 全部 passed，audit report 无 blockingItems; type=config; files=reports/release/0.1.0/artifact_manifest.json,reports/release/0.1.0/audit_report.json,dist/_artifacts; tests=scripts/release/release-gate.mjs
- feature/docs-closeout: done: 0018 当前状态、release evidence、proof refresh 与 AIAudit/本地提交收尾均已纳入 S7；正式发布动作仍需单独授权; type=doc; files=docs/_tooling/plan/0018-ofsl-version-stability-and-ofsc-unblock-plan.md,docs/collaboration,docs/development/README.md; tests=docs/_tooling/plan/0018-ofsl-version-stability-and-ofsc-unblock-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### hardened-gate-evidence [门禁硬化证据]

- test/release-gate-0-1-0: pass: `node scripts/release/release-gate.mjs 0.1.0 --against=0.1.0` exit 0；schema/compiler/generator/registry/baseline/native/wasm/crosslang、composite 六 target artifact、C++/Java/PHP/Python composite runtime roundtrip、TS/Node 与 C++ coverage、C++ sanitizer 全部 passed，audit report blockingItems 为空; covers=policy/no-0017-overlap,policy/evidence-levels-separated,policy/version-domains-separated,policy/ofsc-official-delivery-only; reviewed=Codex-main; datetime=2026-07-23T14:23:49+08:00
- test/unreleased-baseline-reset: pass: owner 确认未发布并接受 RFC-0011；baseline 覆盖保护、缺失/空 exports fail-fast 与 Botan EOL canonical tests 12/12，受管脚本重建后 diff add-only、Botan lock 通过；该证据不等于正式 release; covers=policy/baseline-cannot-bypass,policy/version-domains-separated,policy/evidence-levels-separated; reviewed=Codex-main; datetime=2026-07-19T10:22:00+08:00
- test/release-hardening-audit: pass: release focused tests 13/13、缺少 `--against` 的 CLI 负例 exit 1、scripts/release/build/quality 与 tests/release/build 定向 AIAudit 均无 changed-set blocking；AIAudit 未运行 CI，S3 baseline 仍 blocked; covers=policy/baseline-cannot-bypass,policy/version-domains-separated,policy/evidence-levels-separated; reviewed=Codex-main; datetime=2026-07-19T08:52:20+08:00

### current-evidence [当前实施证据]

- test/foundation-consumer-isolation: pass: 两个基础 tgz 在仓内 `temp/**` 的独立 node_modules 完成 offline-cache-assisted 安装，realpath 越界负例与安装文本工作区绝对路径泄漏检查通过；不代表完整 SDK consumer/release; covers=policy/ofsc-official-delivery-only,policy/evidence-levels-separated; reviewed=Codex-main; datetime=2026-07-19T08:40:51+08:00
- test/compatibility-baseline-current: blocked: `diff-baseline.mjs 0.1.0` 报 Crypto encrypt/decrypt IDL breaking 与对应 C ABI 签名修改；根因是已提交的 `edd25b28` 合同/语义变更，不是 0017 dirty，实现兼容恢复或受管 baseline/version 决策前 S3 保持 blocked; covers=policy/version-domains-separated,policy/evidence-levels-separated; reviewed=Codex-main; datetime=2026-07-19T08:30:10+08:00
- test/version-domain-focused: pass: 11 个 package release 版本、TS SDK runtime dependency 与 consumer manifest 漂移负例共 4 项 focused tests 通过；consumer manifest 当前尚未物化，不代表 release 通过; covers=policy/version-domains-separated,policy/evidence-levels-separated; reviewed=Codex-main; datetime=2026-07-19T08:29:58+08:00
- test/release-hardening-focused: pass: baseline 选择、11 package 版本同步、build stage 顺序与 artifact manifest required 覆盖的 focused tests 通过；未执行完整 release gate; covers=policy/version-domains-separated,policy/evidence-levels-separated; reviewed=Codex-main; datetime=2026-07-19T06:46:58+08:00
- test/foundation-consumer-offline: pass: codegen-kit 与 consumer-kit 0.1.0 tgz 完成 cache-assisted offline fresh install、公开入口 smoke 和 SHA-256；不代表完整 SDK consumer/release; covers=policy/ofsc-official-delivery-only,policy/evidence-levels-separated; reviewed=Codex-main; datetime=2026-07-19T06:45:30+08:00
### prior-evidence [既有阶段证据]

- test/public-build-sdk-wsl-prebuild: blocked: `npm run build:sdk` 在 WSL linux prebuild 超过 184 秒并被终止；底层 SDK 编译与 OFSC 通过不提升该公开全预构建入口状态; covers=policy/evidence-levels-separated; reviewed=Codex-main; datetime=2026-07-19T06:34:40+08:00
- test/ofsc-development-unblock: pass: SDK 编译脚本、真实 N-API SHA-256、OFSC build/5 tests/smoke 均 exit 0；只证明 Junction development unblock; covers=policy/ofsc-contract-first,policy/evidence-levels-separated; reviewed=Codex-main; datetime=2026-07-19T06:33:00+08:00
- test/stability-plan-governance: pass: PlanV1 已通过定向 AIAudit，并经真实 pre-commit / commit-msg hook 后由独立本地提交 3cc2d389 纳入 HEAD；本记录只证明计划文档与治理门禁，不证明构建、SDK、OFSC、packed consumer 或 release 测试通过; covers=policy/plan-before-code,policy/dirty-preservation; reviewed=Codex-main; datetime=2026-07-19T06:15:58+08:00
- test/ofsc-real-adapter-current: blocked: OFSC Junction package export 指向缺失的 dist/node/crypto/Crypto.js，build:sdk 与 OFSC CI/smoke 尚未执行; covers=policy/ofsc-contract-first,policy/evidence-levels-separated; reviewed=Codex-main; datetime=2026-07-19T05:55:00+08:00
- test/formal-release-current: pending: 0017 与 required release gate 未闭合，当前不得宣称 OFSL 0.1.0 正式 release; covers=policy/no-0017-overlap,policy/evidence-levels-separated,policy/version-domains-separated; reviewed=Codex-main; datetime=2026-07-19T05:54:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

implementation

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

在 compatibility baseline 已冻结且 OFSC development unblock 保持通过的前提下，完成 0.1.0 release gate、proof refresh、AIAudit 与本地提交收尾；正式发布动作（push / npm publish / deploy）仍需单独授权。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

计划与合同文档通过；`Crypto.js` 已恢复，真实 N-API SHA-256 和 OFSC `pnpm run ci` 已解除 development blocker。owner 确认 `0.1.0` 从未发布后，RFC-0011 已授权并完成唯一一次 baseline reset，S3 由 blocked 转 done，后续再次覆盖必须失败。2026-07-23，`npm run ci` exit 0（full profile 697.8s），`node scripts/release/release-gate.mjs 0.1.0 --against=0.1.0` exit 0，`reports/release/0.1.0/artifact_manifest.json` 与 `reports/release/0.1.0/audit_report.json` 已刷新，composite 六 target runtime、C++/Java/PHP/Python runtime roundtrip、coverage 与 sanitizer 均通过；正式发布动作尚未执行。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.6 | 2026-07-23 | 完成 full CI、0.1.0 formal release gate、proof refresh 与 AIAudit/本地提交收尾；正式发布动作仍未执行。
- 1.5 | 2026-07-23 | 完成 0.1.0 release gate、artifact manifest 与 audit report；composite runtime roundtrip、coverage、sanitizer 全部通过，进入 AIAudit/提交收尾。
- 1.4 | 2026-07-19 | 接受 RFC-0011 并完成未发布 0.1.0 唯一一次 baseline reset；S3 转 done，formal release 仍 pending。
- 1.3 | 2026-07-19 | 分离 package release、IDL/IR/registry 与 ABI baseline 版本域；补 consumer/runtime 版本负例，并记录已提交 Crypto 合同/语义相对 0.1.0 baseline 的非 add-only 阻塞。
- 1.2 | 2026-07-19 | 完成合同修正与 OFSC development unblock；加入 baseline/version/manifest 门禁和基础包 cache-assisted offline 证据，并保留公开 WSL prebuild blocked、完整 consumer partial、formal release pending。
- 1.1 | 2026-07-19 | S0 完成：记录定向 AIAudit、真实 hook 与独立提交 3cc2d389 的计划文档证据，阶段转为 implementation，并明确四层当前状态与 0017 独立边界。
- 1.0 | 2026-07-19 | 创建 OFSL 0.1.0 版本稳定与 OFSC 解阻 PlanV1，分离即时开发解阻、兼容基线、packed consumer 与正式 release 证据。
