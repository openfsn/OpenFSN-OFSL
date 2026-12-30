---
id: ofsl-root-index-log-archive-4
type: doc.log
protocol: aiep@1.0
template: LogV1
status: active
module: root
version: "1.0"
datetime: "2026-10-03T07:44:30+08:00"
---

# title [OFSL 根级共享日志归档第四卷：保留最早三十七条历史记录及完整原文]
> 要求：用一句话概括本日志覆盖的项目或范围。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。软件项目示例：开发日志；文档项目示例：修订日志。

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/README.md](../../README.md)

## overview [说明]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文档是 OFSL 根级共享日志历史归档分卷，按完整记录边界保留原始正文与顺序。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

本卷从 HEAD 历史日志按完整记录边界生成，连续保留 2026-08-20-3 至 2026-09-10-4。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 维护者、AI 协作代理和 AIAudit 审计流程。读者应从本文定位根级日志入口，并按需跳转到详细协作日志。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本卷只保存原始根日志中的历史记录；唯一活动入口见根日志索引，原始字节备份由该索引引用。

## recordFormat [记录格式]
> 要求：给出单条记录的复制即用模板。含 ### 示例行的模板必须放进语言标注为 markdown 的围栏代码块，避免示例标题被解析为真实子节。条目字段：类型、摘要必填；涉及、备注可选。

```markdown
### YYYY-MM-DD-N [一句话标题]
- 类型：docs
- 摘要：一句话说清发生了什么
- 涉及：受影响的文件或目录（可选）
- 备注：相关提交、决策依据或链接（可选）
```

## records [记录]
> 要求：每条记录一个三级标题，格式 ### YYYY-MM-DD-N [标题]，N 为同日内从 1 递增的序号，保证 id 全文唯一。新记录写在本节最上方（最近在上）。条目正文用无序列表写：类型（软件项目示例：feat、fix、docs、refactor；文档项目示例：新增、修订、重写、废弃）、摘要（一句话说清发生了什么）、涉及（可选，受影响的文件或章节）、备注（可选）。普通日志及分片须至少保留一条合法记录；metadata.module=root 的规范根索引可在初始化时没有近期条目，但必须使用空分片 sentinel，且近期区唯一内容为 `- 暂无近期条目。`，不得留白或伪造条目。索引近期项只保留紧凑摘要，并逐项链接合法分片及其原始 rawSHA256，不在索引记普通日志正文。维护者通过受管文档流程管理归档与分片。

### 2026-08-20-3 [OFSTD v0.9 post-migration checker]
- 类型：test
- 摘要：新增 Plan0032 post-migration 唯一聚合入口与 fail-closed 模型测试，修正 usageGate 文档状态。
- 涉及：`tests/ofstd/migration/check-post-migration.mjs`、`tests/ofstd/migration/post-migration-model.mjs`、`tests/ofstd/migration/post-migration-model.test.mjs`、`docs/_tooling/plan/0032-ofstd-v0-9-0-module-migration-gates-plan.md`。
- 备注：RED 为缺少 `check-post-migration.mjs` 的 MODULE_NOT_FOUND；GREEN 为 `node --test tests/ofstd/migration/post-migration-model.test.mjs` 4/4。真实 `node tests/ofstd/migration/check-post-migration.mjs` 在缺少 `reports/release/0.9.0/ofstd_post_migration_report.json` 时仍 NO-GO；full `--run`、v0.9 GO 与 Plan0033/V1.0.0 仍 pending。

### 2026-08-20-2 [OFSTD v0.9 migration rebind]
- 类型：test
- 摘要：Plan0031 legal v0.8 GO 后，Plan0032 在 main 上完成 prerequisite、eca preimage inventory/harness、七个 M3 波次与 usage gate focused 重绑复验。
- 涉及：`docs/_tooling/plan/0032-ofstd-v0-9-0-module-migration-gates-plan.md`、`tests/ofstd/migration/**`、`reports/release/0.8.0/**`。
- 备注：`prerequisite-model.test.mjs` 19/19、`check-v0-8-prerequisite.mjs` ready、inventory=801/36/15、usage baseline=793、snapshot=123、七个 M3 与 `npm run check:ofstd-usage` 通过；post-regression、v0.9 GO 与 Plan0033/V1.0.0 仍 pending。

### 2026-08-20-1 [OFSTD v0.8 serial recovery corrective]
- 类型：fix
- 摘要：启动 Plan0031 serial recovery corrective，新增 recovery-chain fail-closed 模型并修复 CMake Emscripten 工具链发现，使外部 `EMSDK/EMCC/EMXX` 可提供受管且同源的 `Emscripten.cmake`。
- 涉及：`docs/_tooling/plan/0031-ofstd-v0-8-0-full-api-acceptance-plan.md`、`docs/_tooling/plan/0032-ofstd-v0-9-0-module-migration-gates-plan.md`、`tests/ofstd/migration/prerequisite-model.mjs`、`tests/ofstd/migration/check-v0-8-prerequisite.mjs`、`scripts/cmake/resolve-cmake-tools.mjs`。
- 备注：RED 为缺少 recovery/toolchain API、缺 recoveryChain 仍放行、完整本地 toolchain 与外部 `EMCC/EMXX` 混用、不同源 `EMSDK/EMCC/EMXX` 未 fail-closed；GREEN 为 `prerequisite-model.test.mjs` 14/14 和 `ResolveCmakeTools.test.mjs` 4/4。Kepler P1/P2 已修复；`check-v0-8-prerequisite.mjs` 当前仍 fail-closed，Plan0031 未 GO，Plan0032/0033 锁定。

### 2026-08-18-2 [OFSTD v0.8 evidence aggregation fresh audit revalidation]
- 类型：test
- 摘要：当前 checkout 的 evidence aggregation 24/24、matrix 23/23、blocker/generator 31/31、usage gate 6/6 与 `npm run ci:fast` 16 stages 通过；fresh luna findings-first 审计 P0/P1/P2=0。
- 涉及：`tests/release/ofstdEvidenceAggregation.test.mjs`、`tests/framework/ofstd-matrix-contract.test.mjs`、`tests/build/generator-clean-checkout.test.mjs`、`scripts/quality/check-ofstd-usage.mjs`、`docs/_tooling/plan/0031-ofstd-v0-8-0-full-api-acceptance-plan.md`。
- 备注：当前 checkout 仍有受控 dirty feature diff，正式 clean-HEAD L1-L8/release gate 未执行，Plan 0032 继续锁定。

### 2026-08-18-1 [OFSTD v0.8 evidence blocker live revalidation]
- 类型：test
- 摘要：当前 checkout 的 evidence aggregation blocker 回归 51/51，`npm run ci:fast` 15/15，相关入口语法检查与 `git diff --check` 通过。
- 涉及：`tests/release/ofstdEvidenceBlockers.test.mjs`、`docs/_tooling/plan/0031-ofstd-v0-8-0-full-api-acceptance-plan.md`。
- 备注：focused/fast 证据仍不构成 clean-HEAD L8；正式 `v0.8.0 GO` 与 Plan 0032 继续锁定。

### 2026-08-17-1 [OFSTD v0.8 Evidence Aggregation feature 收口]
- 类型：feat
- 摘要：完成唯一 OFSTD evidence aggregation/release profile 的公共 RED→GREEN；聚合器对同 commit、配置、registry、artifact、gate 与 worktree 证据执行 fail-closed 校验。
- 涉及：`tests/release/ofstdEvidenceAggregation.test.mjs`、`tests/ofstd/check-full-acceptance.mjs`、`scripts/release/`、`docs/_tooling/plan/0031-ofstd-v0-8-0-full-api-acceptance-plan.md`。
- 备注：RED exit 1 且 8 failures，GREEN 20/20，六文件 syntax、diff check、temp cleanup 通过，最终全新 luna 独立审计 P0/P1/P2=0；clean-HEAD L8/formal `v0.8.0 GO` 未执行，Plan0032 继续锁定。

### 2026-08-17-2 [OFSTD v0.8 release binding corrective 收口]
- 类型：fix
- 摘要：修复 formal release version 贯穿、stale codegen 精确清理、L7 版本绑定与 OFSTD 306 生成叶路径 allowlist，保持现有 registry/Generator 链。
- 涉及：`scripts/sdk/`、`scripts/tooling/pack-codegen-kit.mjs`、`tests/ofstd/`、`tests/release/`。
- 备注：release-version RED 3 项失败后 GREEN 28/28，10 个相关脚本 syntax、diff check、temp cleanup 通过；第二次全新 luna 独立审计 P0/P1/P2=0；clean-HEAD L8/formal `v0.8.0 GO` 未执行，Plan0032 继续锁定。

### 2026-08-17-3 [OFSTD v0.8 formal stale ordinary dist corrective 收口]
- 类型：fix
- 摘要：formal 首次 NO-GO 定位为 `--skip-clean` 保留普通模块生成叶；OFSTD gate 改为先 pack 清理重建、再 codegen、materialize 与 independent-install。
- 涉及：`scripts/release/build-audit-report.mjs`、`tests/release/ofstdReleaseVersion.test.mjs`。
- 备注：RED 命中 gate 顺序后 GREEN 28/28，普通模块叶路径负例、node check、diff check 通过；第三次全新 luna 独立审计 P0/P1/P2=0；修复后 clean-HEAD L8/formal `v0.8.0 GO` 未执行，Plan0032继续锁定。

### 2026-08-16-1 [OFSTD v0.7 Execution 正式闭环]
- 类型：feat
- 摘要：完成Execution唯一实现链、双轨、六SDK、聚合matrix、sanitizer与add-only release receipt，按序解锁Plan0031。
- 涉及：`docs/_tooling/plan/0030-ofstd-v0-7-0-task-thread-plan.md`、OFSTD Architecture/SPEC、`reports/release/0.7.0/`。
- 备注：clean-HEAD九项release gate全过，artifact manifest绑定`a509414d`；独立复审P0/P1/P2为零。该结论只关闭v0.7，不证明完整OFSTD、普通模块迁移或正式发布。

### 2026-08-15-5 [OFSTD v0.7 Execution 实现完成]
- 类型：feat
- 摘要：完成Task/Future/Cancellation/Channel/Thread、唯一callback registry/envelope、WorkerProvider、Native/WASM与六SDK实现，独立复审P0/P1/P2为零。
- 涉及：`docs/_tooling/plan/0030-ofstd-v0-7-0-task-thread-plan.md`、execution DSL/Core/C ABI、Runtime、Generator、SDK与`tests/execution/`。
- 备注：公共RED→GREEN、Generator574产物、Native23、Node12、WASM10、PHP12、Python9、Java9、direct-string 298项及ASAN通过；release/offline回执待统一执行，Plan0031仍锁定。

### 2026-08-15-4 [OFSTD v0.6 Atomic/Synchronization 正式闭环]
- 类型：feat
- 摘要：完成Atomic、七类Synchronization资源、统一resource lifecycle linearization、Native/WASM、六SDK、sanitizer、add-only release gate与独立终审，按序解锁Plan0030。
- 涉及：`docs/_tooling/plan/0029-ofstd-v0-6-0-atomic-synchronization-plan.md`、Atomic/Synchronization DSL、Core、Generator、runtime、测试及`reports/release/0.6.0/`。
- 备注：实现提交`008b7c83`且release receipt绑定其完整commit；P0/P1/P2为零。该结论只关闭v0.6，不证明Task/Thread、完整OFSTD v1.0或发布完成。

### 2026-08-15-3 [OFSTD v0.5 Time/Random 正式闭环]
- 类型：feat
- 摘要：完成Time/Random六SDK stateful KAT、正式add-only release gate、六模块sanitizer、commit binding与独立终审，按序解锁Plan0029。
- 涉及：`docs/_tooling/plan/0028-ofstd-v0-5-0-time-random-plan.md`、`docs/architecture/spec/ofstd/time-random.md`、`reports/release/0.5.0/`。
- 备注：实现修复提交`5ee3882a`、manifest路由修复提交`3f0150ed`；release receipt绑定`3f0150ed`，P0/P1/P2为零。该结论只关闭v0.5，不证明并发或OFSTD v1.0完成。

### 2026-08-15-2 [OFSTD v0.5 Time/Random 实现完成]
- 类型：feat
- 摘要：完成 Time、Duration、secure random、deterministic PRNG 的唯一生成链实现，以及 Native/WASM 和六 SDK 真实运行验证。
- 涉及：`docs/_tooling/plan/0028-ofstd-v0-5-0-time-random-plan.md`、`docs/architecture/spec/ofstd/time-random.md`、Time/DeterministicRandom DSL、Core、runtime、Generator 与测试。
- 备注：公共 RED→GREEN、Generator 457 artifacts、Core 51/51、MSVC ASAN、WSL UBSAN/LSan 与 `ci:tooling` 已通过；release closeout 与独立终审仍待完成，Plan 0029 保持锁定。

### 2026-08-15-1 [OFSTD v0.4 Collections 完成]
- 类型：feat
- 摘要：完成 Value、List/Deque/Map/Set、Algorithms、Canonical JSON、唯一生成链、Native/WASM、六 SDK 与所有权负例闭环；release gate 相对 0.3.0 为 add-only并绑定实现提交。
- 涉及：`docs/_tooling/plan/0027-ofstd-v0-4-0-value-collections-json-plan.md`、`docs/architecture/spec/ofstd/collections.md`、`reports/release/0.4.0/`。
- 备注：实现提交 `f7bd554d`；Collections Core 与 MSVC ASAN 均 88/0，独立终审 P0/P1/P2 为零。该结论只关闭 v0.4，不证明 v0.5 或 OFSTD v1.0 完成。

### 2026-07-22-10 [0017 plan0017 product materialize profile]
- 类型：fix
- 摘要：修复 `ci:plan0017` 的 product delivery 编排：`build:node:all` 增加 `copy-native-sources --node-only`，并在 product delivery gate 前显式执行 `materialize-delivery --skip-build`，避免依赖残留 `dist/sdk/nodejs/**` 或把 pack/release 链混入 focused profile。
- 涉及：`package.json`、`scripts/ci/ofsl-ci.mjs`、`scripts/sdk/copy-native-sources.mjs`、`tests/build/ci-profile-contract.test.mjs`、`docs/ci/OFSL-CI-MVP.md`、`docs/_tooling/plan/0017-ofsl-low-risk-ts-contract-closure-plan.md`。
- 备注：RED 为 `npm run ci:plan0017` exit 1，product gate 缺 `dist/sdk/nodejs/composite`；GREEN 后 `npm run ci:plan0017` exit 0（23 stages，393.4s）。仍不代表 release、0018 RC 或六 target runtime。

### 2026-07-22-9 [0017 G1 fail-fast fixture closure]
- 类型：test
- 摘要：继续按 Plan 0017 派 GPT-5.4 子代理推进 G1，新增端到端 compiler 负向 fixture，证明一般 union、tuple、intersection、conditional type、Promise 与 nested resource composite 继续 fail-fast；编译器补齐 `@ofsl.kind resource` / lifecycle 解析以让 `VerifyIRPass` 真实拦截 nested resource。
- 涉及：`scripts/compiler/lib/build-semantic-model.mjs`、`scripts/compiler/lib/resolve-types.mjs`、`tests/compiler/compileDsl.test.mjs`、`tests/fixtures/composite/fail-fast/`、`docs/_tooling/plan/0017-ofsl-low-risk-ts-contract-closure-plan.md`。
- 备注：主代理复核 `node --test tests/compiler/compileDsl.test.mjs` 15/15、`node scripts/compiler/compile-dsl.mjs --check --all-modules` 通过、`git diff --check` 无 whitespace error；本记录只证明 G1 compiler/fixture fail-fast，不代表 matrix、runtime、六 target、0018 RC 或 release。

### 2026-07-22-8 [0017 composite Node product delivery conformance]
- 类型：feat
- 摘要：将 composite 作为 Plan 0017 product-delivery conformance module 接入正式产品 delivery 链，登记 `modules.json`，生成 DSL/IR/IDL/C API/Core/Node SDK/Node prebuild，并让 focused gate、`test:node-native-delivery`、`ci:plan0017` 21 stages / 144.3s 与 `ci` 23 stages / 564.3s 验证 `dist/node/composite/**` 与 `dist/sdk/nodejs/composite/**`；正式 product manifest 与 fixture manifest 已分离。
- 涉及：`ofsl/dsl/modules/composite/`、`ofsl/registry/modules.json`、`cpp/core/composite/`、`tests/build/check-composite-product-delivery-gap.mjs`、`tests/build/check-node-native-delivery.mjs`、`scripts/sdk/`、`scripts/generator/`、`scripts/native/`、`docs/_tooling/plan/0017-ofsl-low-risk-ts-contract-closure-plan.md`、`docs/ci/OFSL-CI-MVP.md`。
- 备注：该模块用于闭合 0017 composite product delivery conformance，不是新增白名单业务能力；仍不代表 release、0018 RC 或六 target runtime 完成。

### 2026-07-22-7 [0017 composite product delivery gap gate]
- 类型：test
- 摘要：新增 focused gap proof，锁定 composite 当前尚未进入正式 product delivery 链：`build-sdk`、`copy-native-sources`、`prebuild`、`pack` 与 `materialize` 仍按 `modules.json` 驱动，`test:node-native-delivery` 只覆盖正式已登记模块。
- 涉及：`tests/build/check-composite-product-delivery-gap.mjs`、`tests/build/ci-profile-contract.test.mjs`、`scripts/ci/ofsl-ci.mjs`、`docs/_tooling/plan/0017-ofsl-low-risk-ts-contract-closure-plan.md`、`docs/ci/OFSL-CI-MVP.md`。
- 备注：RED 为缺失 focused product delivery gap gate；GREEN 后单项 gap proof exit 0、Node native delivery baseline exit 0、CI contract 5/5、`ci:plan0017` 21 stages 214.1s。结论是正式产品 delivery 缺口已被显式锁定，不代表 composite 已进入 `dist/node` / `dist/sdk/nodejs`、六 target runtime matrix 或 release。

### 2026-07-22-6 [0017 composite Node native fixture prebuild proof]
- 类型：test
- 摘要：新增 fixture-scoped Node prebuild delivery proof：composite 临时包生成 `prebuilds/<platform-arch>/ofsl_composite.node`，测试删除 `build/` fallback 后仍通过生成 SDK 加载真实 `.node`。
- 涉及：`tests/framework/composite-node-native-fixture.mjs`、`tests/framework/adapters/node-native-fixture.mjs`、`tests/modules/composite/check-node-native-runtime.mjs`、`tests/modules/composite/check-node-native-prebuild-delivery.mjs`、`scripts/ci/ofsl-ci.mjs`、`docs/_tooling/plan/0017-ofsl-low-risk-ts-contract-closure-plan.md`。
- 备注：RED 为缺失 prebuild 形态 addon；GREEN 后 prebuild focused 3/3、runtime 3/3、完整 composite matrix 12/12、`ci:plan0017` 20 stages 172.0s。仍不代表正式产品 Native delivery、六 target runtime matrix 或 release。

### 2026-07-22-5 [0017 composite Node native fixture runtime lane]
- 类型：feat
- 摘要：新增 fixture-scoped Node N-API runtime lane，在仓内 `temp/**` 渲染生成 Node SDK 与 `addon.cc`，编译并加载真实 `.node`，用 composite typed vectors 验证 typed JSON 入参、两阶段 buffer、`out_present` 与 JSON parse 穿过二进制边界。
- 涉及：`tests/framework/composite-node-native-fixture.mjs`、`tests/framework/adapters/node.mjs`、`tests/framework/adapters/node-native-fixture.mjs`、`tests/modules/composite/check-node-native-runtime.mjs`、`tests/modules/composite/matrix.manifest.json`、`scripts/ci/ofsl-ci.mjs`、`docs/_tooling/plan/0017-ofsl-low-risk-ts-contract-closure-plan.md`。
- 备注：RED 为 matrix manifest 指向缺失 adapter；GREEN 后 focused Node runtime 3/3、`node tests/modules/composite/check-matrix.mjs --adapter=node-native-fixture` 3/3、完整 composite matrix 12/12、`ci:plan0017` 19 stages 240.0s。仍不代表产品模块 Native delivery、六 target runtime matrix 或 release。

### 2026-07-22-4 [0017 composite Node addon artifact gate]
- 类型：test
- 摘要：按用户要求派 GPT-5.4 子代理推进 0017 后续切片，新增单一 DSL composite fixture 的 Node addon bridge artifact executable contract，检查 typed JSON 入参、两阶段 buffer、`out_present`、JSON parse 与 not-supported fallback 边界。
- 涉及：`tests/executable-contracts/checkGeneratorCompositeFixtureNodeAddonArtifact.mjs`、`tests/executable-contracts/check-executable-contracts.mjs`、`docs/_tooling/plan/0017-ofsl-low-risk-ts-contract-closure-plan.md`。
- 备注：子代理记录 RED 为缺失入口 MODULE_NOT_FOUND；主代理复核 GREEN：单项 2/2、executable contracts 15/15、`ci:plan0017` 19 stages。仍不代表真实 `.node` runtime、产品 Native runtime bridge、六 target runtime matrix 或 release。

### 2026-07-22-3 [0017 composite fixture six target artifact gate]
- 类型：test
- 摘要：新增 executable contract，证明单一 DSL composite fixture 可在仓内 `temp/**` 物化 ts/cpp_sdk/node/php/java/python 关键 SDK artifacts；同时接入 test-only Node SDK fake binding lane。
- 涉及：`tests/executable-contracts/checkGeneratorCompositeFixtureSixTargetArtifacts.mjs`、`tests/framework/generated-node-sdk-fixture.mjs`、`tests/framework/adapters/test-node.mjs`、`tests/executable-contracts/check-executable-contracts.mjs`、`docs/_tooling/plan/0017-ofsl-low-risk-ts-contract-closure-plan.md`。
- 备注：RED 为缺失入口 MODULE_NOT_FOUND；GREEN 后单项 1/1、executable contracts 14/14、composite harness 9/9、`ci:plan0017` 19 stages 通过；仍不代表真实 N-API、产品 Native bridge、六 target runtime matrix 或 release。

### 2026-07-22-2 [0017 composite test-only matrix harness]
- 类型：feat
- 摘要：补齐单一 DSL composite fixture 到 matrix manifest/vectors/local adapter 的 test-only harness；`test-wasm` 与 `test-native` 两条 lane 均通过生成 TS SDK 的 canonical JSON typed args roundtrip。
- 涉及：`tests/framework/load-idl.mjs`、`tests/framework/matrix-runner.mjs`、`tests/framework/adapters/test-composite-harness.mjs`、`tests/modules/composite/`、`scripts/ci/ofsl-ci.mjs`、`docs/_tooling/plan/0017-ofsl-low-risk-ts-contract-closure-plan.md`。
- 备注：`npm run ci:plan0017` 19 stages、`npm run ci:tooling` 15 stages 与 `npm run ci` 23 stages 均 exit 0；仍不代表产品 Native bridge、六 target runtime matrix、0018 release candidate 或正式 release 完成。

### 2026-07-22-1 [0017 typed args SDK 调用分发前置]
- 类型：feat
- 摘要：按用户要求派 GPT-5.4 子代理推进 plan 0017 最小切片，新增 matrix SDK 调用辅助，使 typed args 按 IDL 参数顺序展开到 generated SDK 多参数方法；WASM adapter 复用该分发，旧 bytes lane 保持兼容。
- 涉及：`tests/framework/invoke-sdk-method.mjs`、`tests/framework/matrix-typed-io.test.mjs`、`tests/framework/adapters/wasm.mjs`、`docs/_tooling/plan/0017-ofsl-low-risk-ts-contract-closure-plan.md`。
- 备注：focused tests 与一个旧 crypto wasm matrix 向量通过；一次带 `--build` 的 wasm 单向量命令 240s 超时，仅记录为构建耗时/环境阻塞。test-only Native/WASM harness、真实 typed composite matrix lane、六 target runtime roundtrip 与正式 release 仍 pending。

### 2026-07-19-3 [CI tooling profile 与 stage timeout]
- 类型：fix
- 摘要：定位 `npm run ci` 变慢来自 full profile 的 WASM/native/matrix/prebuild 链路；新增 `ci:tooling` 短门禁并让 CI stage budget 具备硬超时，避免局部工具链改动每次跑几十分钟。
- 涉及：`scripts/ci/ofsl-ci.mjs`、`packages/codegen-kit/src/ci/index.js`、`package.json`、`AGENTS.md`、`docs/development/README.md`。
- 备注：`npm run ci:tooling` exit 0，耗时 38.2s；此前 `npm run ci` 在 `build:node:all` 阶段超过 20 分钟被中断，不记录为通过。

### 2026-07-19-2 [0014 reusable TS Native tooling MVP]
- 类型：feat
- 摘要：`@openfsn/codegen-kit/restricted-ts` 落地 canonical AST projection、type/effect facts、schema allowlist、确定性序列化与 semantic leakage fail-fast，并通过 pack 与 fresh/offline package export smoke。
- 涉及：`docs/_tooling/plan/0012-ofsc-business-native-compilation-plan.md`、`docs/_tooling/plan/0014-ofsl-reusable-ts-native-tooling-plan.md`、`packages/codegen-kit/src/restricted-ts/`、`packages/codegen-kit/test/`、`tests/build/check-foundation-consumer-install.mjs`。
- 备注：`src/native/**` 因缺少两个领域中立消费者证据未新增；OFSC Native Profile / Business IR / C++ backend 仍由 OFSC plan 0003 后续实现。

### 2026-07-19-1 [未发布 0.1.0 基线重建与 clean checkout 门禁]
- 类型：fix
- 摘要：owner 确认 `0.1.0` 从未发布后，RFC-0011 授权受管脚本完成唯一一次 IDL/C ABI/WASM exports baseline reset；同时修复 clean checkout 无 `dist/` 时的 Generator check，并删除误导性的 `ci:release` 别名。
- 涉及：RFC-0011、计划 0017/0018、baseline、release safety、Generator check、CI profile 与 Botan lock。
- 备注：`ci:plan0017`、release safety 12/12、WASM browser/smoke 与 reset 后 add-only diff 已通过；0017、完整 consumer/repro、跨平台 required gates 和正式 release 仍 pending。

### 2026-07-15-3 [network server SDK placement 决策]
- 类型：docs
- 摘要：owner 批准将“本地服务器 SDK”修正为统一 server SDK；所有平台使用同一 `local|gateway|auto` 公共契约，Standard Web 仅对 `local` 返回 unsupported，`gateway` / 显式 `auto` 可使用远端 Gateway。
- 涉及：RFC-0007/0008、Architecture / Modules / SDK / Runtime-PAL、network 计划、开发路由与根状态。
- 备注：Gateway listener 始终暴露实际 placement/provider/endpoint，不冒充宿主本地监听；结构检查和独立架构复核通过，正式 AIAudit 被既有受保护配置阻塞，`ci:fast` 被既有 stale IR/IDL 阻塞；本轮不宣称实现或正式门禁完成。

### 2026-07-15-2 [network 能力族与独立扩展 SDK 决策]
- 类型：docs
- 摘要：owner 保持跨语言跨平台统一 API 原则，同时批准一个 SDK 模块由显式 manifest 组合多个 `.ofsl.ts` 契约单元；network 拆为四个 SDK 模块、七个契约单元，server 独立交付。
- 涉及：RFC-0008、H1、DSL / Modules / SDK / Runtime-PAL、RFC-0007、network 计划、开发路由和根状态。
- 备注：Native Provider 栈恢复为 libuv/libcurl/CivetWeb/Mbed TLS；Standard Web 的本地 placement 为 unsupported，Gateway 远程 listener 不冒充本地监听；结构检查与独立架构复核通过，正式 AIAudit 被受保护配置既有改动阻塞，本轮不宣称实现或文档门禁完成。

### 2026-07-15-1 [network 统一 SDK Provider 与 Web Gateway 决策]
- 类型：docs
- 摘要：owner 确认 OFSL 消费者只使用统一生成 SDK，平台缺失能力由 OFSL-owned Runtime / PAL Provider 自动处理；Standard Web 通过 WebTransport / WebSocket 与受控 Gateway 补齐 TCP / UDP。
- 涉及：`docs/rfc/RFC-0007-network-sdk-platform-extension.md`、`docs/network/plan/0001-network-provider-full-capability-plan.md`、Architecture / SDK / Runtime-PAL / Modules、开发路由与根状态。
- 备注：本轮只落文档，不宣称 `network`、Provider、Gateway 或 Web TCP / UDP 已实现。

### 2026-07-06-2 [RFC-0004 logger/language 白名单 + TS 门面总卡]
- 类型：docs
- 摘要：owner 裁定 logger/language 纳入 OFSL v2 白名单；落盘 RFC-0004、模块概览卡、Commons 桥接总卡；同步 SPEC-Modules / Architecture / AGENTS。
- 涉及：`docs/rfc/RFC-0004-logger-language-whitelist.md`、`docs/logger/plan/`、`docs/language/plan/`、`docs/_cross-module/plan/0002-commons-ofsl-facade-bridge.md`
- 备注：0001 边界卡标记 superseded；编码子代理接续 Phase1。

### 2026-07-06-1 [storage / logger / language 子代理编排]
- 类型：docs
- 摘要：并行派发 `ofsl-plan`（`0001-storage-overview` + Commons logger/language 边界）、`ofsl-coding`（Phase2 Native）、`ofsl-testing`（matrix / ci:fast）、`ofsl-docs`（根 progress / log 与开发路由）；`storage` Phase1 契约与 WASM matrix 已绿。
- 涉及：`docs/storage/plan/0001-storage-overview.md`、`docs/_cross-module/plan/0001-commons-logger-language-ofsl-boundary.md`、`docs/root/`、`docs/development/README.md`
- 备注：`logger` / `language` 不在 OFSL 白名单；Phase2 Native 与真实 Core 由编码 / 测试子代理接续，未宣称 release gate 完成。

### 2026-07-03-3 [package metadata gate 审计增强]
- 类型：fix
- 摘要：审计修复官方包元数据门禁的标准化和易用性缺口，强制模块归属 / 宿主面、补依赖说明、扩展零依赖阻断范围并加入负向契约测试。
- 涉及：ofsl/schema/package-metadata.v1.schema.json、scripts/quality/check-package-metadata.mjs、tests/executable-contracts/checkPackageMetadata.test.mjs、packages/*/package.json、docs/_tooling/plan/0011-module-template-and-official-package-ecosystem-plan.md、docs/root。
- 备注：`node --test tests/executable-contracts/checkPackageMetadata.test.mjs`、`npm run check:package-metadata`、`npm run validate:schema`、`npm run test:executable-contracts`、`npm run ci:fast`、`npm run audit` 与 `git diff --check` 已通过；后续仍需 `npm ls --all` 依赖树审计、fresh install gate、离线 smoke 和官方扩展 registry。

### 2026-07-03-2 [package metadata gate 最小切片]
- 类型：feat
- 摘要：新增标准化模块模板文件，并为 OpenFSN 官方 workspace 包落地 `package.json.openfsn` 元数据门禁，覆盖必填字段、枚举值和 `dependencyTier=zero` runtime dependency cap。
- 涉及：docs/_tooling/template、ofsl/schema/package-metadata.v1.schema.json、scripts/quality/check-package-metadata.mjs、tests/executable-contracts/checkPackageMetadata.test.mjs、package.json、packages/*/package.json、scripts/ci/ofsl-ci.mjs、docs/_tooling/plan/0011-module-template-and-official-package-ecosystem-plan.md。
- 备注：`npm run check:package-metadata`、`npm run test:executable-contracts`、`npm run ci:fast` 与 `npm run audit` 已通过；`npm ls --all` 依赖树审计、fresh install gate 和离线 smoke 仍为后续项。

### 2026-07-03-1 [模块扩展模板与官方包生态方案]
- 类型：docs
- 摘要：新增模块扩展模板与官方包生态方案，把 `crypto` 标杆沉淀为开源后扩展模块的标准入口，并定义官方 NPM 包、依赖最小化与内置扩展准入规则。
- 涉及：docs/_tooling/plan/0011-module-template-and-official-package-ecosystem-plan.md、docs/development/README.md、docs/root。
- 备注：`npm run audit`、`npm run ci:fast`、`git diff --check` 已通过；模块脚手架、package metadata gate、依赖树门禁仍是后续实现项。

### 2026-07-02-1 [Restricted TS Core 最小切片落地]
- 类型：feat
- 摘要：`@openfsn/codegen-kit` 新增领域中立 Restricted TS Core 最小 API，并补齐根级共享状态索引以闭合 AIAudit 必备路径。
- 涉及：packages/codegen-kit、docs/_tooling/plan/0010-restricted-ts-core-reuse-plan.md、docs/root。
- 备注：聚焦包测、子路径导出检查、`ci:fast` 与 `audit` 作为本轮验收证据。

### 2026-09-10-4 [language G0-T审计收口]

- 类型：文档审计 / 质量门禁
- 结果：9 份受管文档 `diagnose` 均 `valid:true`；最终 `npm run audit` 退出 0、changed-set blocking 0，同时保留 22 条 changed-set warning 与 4 条 pre-existing warning，不把警告提升为通过结论或忽略。
- 证据处理：恢复 `refresh-proofs` retention 曾标删的 8 份已跟踪历史 proof，并验证与最新 proof 共存时审计仍通过；未删除、覆盖或重签失败 candidate/receipt。
- 结论：DOC_AUDIT 通过；actual WASM 与 G0-T 仍由 Emscripten 缺失阻塞，本记录不代表 MODULE、CONSUMER 或 FORMAL_RELEASE 通过。
