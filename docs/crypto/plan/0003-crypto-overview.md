---
id: ofsl-crypto-plan-0003-overview
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: crypto
version: "1.34"
datetime: "2026-08-28T08:10:00+08:00"
---

# title [crypto 模块总览执行卡]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**地位**：业务模块总览执行卡；不是架构 SSOT，不替代 `docs/architecture/*`。
**适用范围**：`crypto` v1 模块开发边界、功能执行卡索引、本地 gate 与 release gate 边界。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级开发文档 |
| `overview` | 目的、背景、目标读者、范围与边界 |
| `scope` | 模块总览卡覆盖的文件与配置 |
| `implementationPlan` | 可验证执行步骤 |
| `timeline` | 模块卡和能力落地里程碑 |
| `risks` | 当前剩余风险 |
| `featureList` | AIAudit 可识别交付面 |
| `structuredRules` | 模块执行约束 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前阶段、目标和进度 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/architecture/OFSL-Architecture.md](../../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本卡作为 `crypto` v1 模块总览卡，维护功能执行卡索引、gate 分层和完成边界，防止把本地 MVP、浏览器 WASM gate 或 release gate 混为同一完成状态。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`crypto` 是 OFSL v1 白名单模板模块。当前已建立 `mock-roundtrip.md`、`browser-wasm.md`、`0001-native-build.md`、`0002-symmetric-sdk-pack.md`、`commons-crypto-ofsl-replacement.md`、`0009-botan-migration-execution-card.md` 与 `0010-botan-coverage-matrix-and-contract-split-plan.md` 等执行卡；mock roundtrip 本地链路、Native 三路径、浏览器 WASM 本地集成 gate 和 SDK 打包本地证据均已有通过记录。经 RFC-0006 accepted，C++ Core 单一后端已收敛为 vendored Botan（`crypto_core.cpp` 删除旧 mbedTLS / BCrypt / 软件平台分叉、同源编译 Native+WASM，H5/P4 禁各端实现）；发布级 release gate 仍需独立证据包。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

读者是 `crypto` 模块维护者、审计者和后续功能卡作者；阅读目标是确认哪些能力已完成本地 gate、哪些仍只是 release 风险或后续治理事项。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本卡覆盖 `crypto` 模块总览、功能卡索引、文档与本地 gate 证据；不新增架构原则，不批准白名单外模块，不改 DSL / IR / IDL / C API / Core 语义，不宣称 release gate 已完成。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 路径 | 动作 | 边界 |
|---|---|---|
| `docs/crypto/plan/0003-crypto-overview.md` | 维护模块总览卡 | 只记录索引、状态与验收边界 |
| `docs/crypto/plan/0006-mock-roundtrip.md` | 维护 mock 功能卡 | 不提供生产级 crypto 安全保证 |
| `docs/crypto/plan/0004-browser-wasm.md` | 维护浏览器 WASM 功能卡 | 不替代 release gate |
| `docs/crypto/plan/0001-native-build.md` | 维护 Native 三路径功能卡 | 不替代 release gate |
| `docs/crypto/plan/0002-symmetric-sdk-pack.md` | 维护对称加密与 SDK 打包功能卡 | 阶段① tgz，非 npm 发布 |
| `docs/crypto/plan/0005-commons-crypto-ofsl-replacement.md` | 维护 Commons Crypto 基础算法补齐与 OFSL 替代执行卡 | 只记录方案和验收边界，不跨仓写 Commons |
| `docs/crypto/plan/0010-botan-coverage-matrix-and-contract-split-plan.md` | 维护 Botan 覆盖矩阵与 `crypto` 契约拆分计划 | 不新增公开 `botan` 模块，不宣称 Botan 全库封装完成 |
| `docs/crypto/plan/0008-deferred-crypto-algorithm-contracts.md` | 维护延后算法契约执行卡 | 只记录 DHM/FFDH、Curve25519/448、HKDF extract/expand、PBKDF2-AES-CMAC、Argon2/PQC 等前置 RFC / blocked 边界，不直接批准实现 |
| `package.json` | 记录本地 gate 脚本 | 脚本覆盖不等于发布矩阵 |
| `tests/crypto/**` | 记录本地测试入口 | 发布测试另按 `META-Acceptance.md` |
| `tests/modules/crypto/**` | L2 矩阵 smoke（向量一次 + 薄 Adapter） | `npm run test:matrix -- crypto`；当前已接入 `ci` |
| `docs/_tooling/plan/0004-module-capability-matrix-test-template.md` | 新增公开能力红绿向量接入模板 | 后续能力必须走 registry / manifest / vectors |
| `docs/_tooling/plan/0002-sdk-canonical-surface-generator-migration.md` | SDK canonical surface 迁移记录 | `Crypto` 作为 Generator / delivery / smoke 的公开 SDK surface |
| `docs/development/modules/_tooling/matrix-test-framework.md` | 矩阵测试框架（向量一次 + 薄 Adapter） | L2 集成 smoke；L0 仍为 cpp_core_suite / release |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] 建立 `crypto` 模块总览卡，并保持 `docs/architecture/*` 为唯一架构 SSOT。
- [x] 建立 `mock-roundtrip.md` 功能卡，记录 DSL-first、Generator、C API、Core、SDK 与测试证据。
- [x] 建立 `browser-wasm.md` 功能卡，记录 WASM 构建、runtime MVP 与本地集成 gate。
- [x] 建立 `0001-native-build.md` 功能卡，记录 MSVC 增量构建与 Native 三路径本地 gate。
- [x] 建立 `0002-symmetric-sdk-pack.md` 功能卡，记录 AES-256-GCM/CBC 与 pack:sdk 跨平台预编译打包。
- [x] 建立 `commons-crypto-ofsl-replacement.md` 执行卡，记录 Commons Crypto 基础算法补齐、通用加密库白名单与 OFSL 替代路线。
- [x] 回收此前旧外部后端默认表述与仓内接线说明，保持 `crypto` 后端待重新选型的真实状态。
- [x] 运行占位符检查，确认 `docs/crypto/plan/*.md` 无正文占位符或待办标记。
- [x] 运行 `npm run ci`，确认本地 Compiler / Generator / crypto / WASM 集成 gate 均通过。
- [ ] 发布前补齐浏览器矩阵、coverage、sanitizer、baseline diff、artifact manifest 与 audit report。
- [ ] 在 Commons 仓库按其文档先行规则创建配套受管计划，再执行 `packages/security/src/Crypto` 算法补齐。
- [x] 按 `commons-crypto-ofsl-replacement.md` 扩展 OFSL `crypto` P0 基础原语（CSPRNG/SHA-2/HMAC/HKDF/PBKDF2/AES-128/恒时比较，15 方法），本地 `npm run ci` 全绿、OFSL 内三路径 P5 一致。
- [ ] 完成 Commons WebCrypto/Noble 与 OFSL Native/WASM/Node 双仓同向量 parity，并按 P1/P2/PQC 分层（RFC / 单独执行卡）推进剩余算法。
- [x] 建立 `0008-deferred-crypto-algorithm-contracts.md`，把上一轮未强行包装的算法族拆成契约 / RFC / blocked 执行队列。
- [x] 建立 `0010-botan-coverage-matrix-and-contract-split-plan.md`，把 Botan 覆盖分层、P0 baseline 与 `crypto` family 契约拆分收束为后续实施计划。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| 卡体系 | 模块总览与 mock 功能卡 | 已完成 | `index.md`、`mock-roundtrip.md` |
| 本地 MVP | DSL 到 SDK 源码产物与测试 | 已完成 | `tests/crypto/check-crypto-mvp.mjs` |
| Native 三路径 | C++ / Node / PHP 真编真跑 | 已完成 | `0001-native-build.md`、`test:crypto-native` |
| 浏览器 WASM | runtime、WASM 构建、本地集成 gate | 已完成 | `browser-wasm.md`、`test:crypto-wasm` |
| L2 矩阵 smoke | 同 JSON 向量 × wasm/node/cpp/java/python/php adapter | 已完成并接入 `ci` | `matrix-test-framework.md`、`npm run test:matrix -- crypto` |
| SDK canonical surface | Generator / delivery / smoke 统一公开 `Crypto` 文件与类名 | 已完成 | `0002-sdk-canonical-surface-generator-migration.md` |
| Commons 替代规划 | Commons Crypto 补齐与 OFSL 替代执行合同 | 已完成文档 | `commons-crypto-ofsl-replacement.md` |
| 延后算法契约 | 剩余未包装算法的 RFC / 契约 / blocked 执行队列 | 已完成文档 | `0008-deferred-crypto-algorithm-contracts.md` |
| 通用加密库白名单 | P0/P1/P2/TS-only 算法矩阵和落点 | 已完成文档 | `commons-crypto-ofsl-replacement.md` |
| 后端决策 | C++ Core 单一后端定为 vendored Botan（同源编译 Native+WASM，禁各端实现）；旧 mbedTLS 只保留为 `network` Native Provider 私有 TLS 依赖 | 已落地 | `0009-botan-migration-execution-card.md` |
| Botan 覆盖规划 | 覆盖矩阵、P0 baseline 与 family 契约拆分 | 已建文档，未实施 | `0010-botan-coverage-matrix-and-contract-split-plan.md` |
| 发布验收 | release 证据包 | 未排期 | release 报告 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解 |
|---|---|
| 本地 gate 已通过但 release gate 未闭环 | 文档和验收记录只声明本地完成；发布前按 `META-Acceptance.md` 另建证据 |
| Browser WASM 测试仍使用临时 TS 去类型转译 | 保留真实 TS 编译/打包和浏览器矩阵为后续任务 |
| `@openfsn/ofsl-runtime` 落在 `packages/ofsl-runtime` | 后续如需对齐 `runtime/ts` 目标态，单独建迁移卡 |
| Compiler 仍是 MVP parser | 禁止宣称完整 TypeScript Parser Pass 链已交付 |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### planCards [计划卡]

- feature/crypto-overview-card: done: 维护 `crypto` v1 总览卡; type=doc; files=docs/crypto/plan/0003-crypto-overview.md; tests=package.json
- feature/crypto-mock-roundtrip-card: done: 维护 mock roundtrip 卡; type=doc; files=docs/crypto/plan/0006-mock-roundtrip.md; tests=tests/crypto/check-crypto-mvp.mjs
- feature/crypto-browser-wasm-card: done: browser-wasm 本地集成; type=code; files=docs/crypto/plan/0004-browser-wasm.md,packages/ofsl-runtime; tests=tests/crypto/check-crypto-wasm.mjs
- feature/crypto-native-build-card: done: Native 三路径本地集成; type=code; files=docs/crypto/plan/0001-native-build.md,scripts/native; tests=tests/crypto/check-crypto-native.mjs
- feature/crypto-symmetric-sdk-pack-card: done: 对称加密与 SDK 打包; type=code; files=docs/crypto/plan/0002-symmetric-sdk-pack.md,scripts/sdk; tests=tests/crypto/check-crypto-symmetric.mjs
- feature/crypto-commons-replacement-card: done: Commons Crypto 补齐与 OFSL 替代卡; type=doc; files=docs/crypto/plan/0005-commons-crypto-ofsl-replacement.md; tests=docs/crypto/plan/0005-commons-crypto-ofsl-replacement.md
- feature/crypto-deferred-algorithm-card: done: 延后算法契约执行卡; type=doc; files=docs/crypto/plan/0008-deferred-crypto-algorithm-contracts.md; tests=docs/crypto/plan/0008-deferred-crypto-algorithm-contracts.md
- feature/crypto-botan-coverage-plan: done: Botan 覆盖矩阵与 family 契约拆分方案; type=doc; files=docs/crypto/plan/0010-botan-coverage-matrix-and-contract-split-plan.md; tests=docs/crypto/plan/0010-botan-coverage-matrix-and-contract-split-plan.md

### deliveryAndGateFeatures [交付与门禁]

- feature/crypto-backend-reset: done: 旧外部后端当前态依赖已移除; type=code; files=docs/crypto/plan/0003-crypto-overview.md,cpp/core/crypto,scripts/native; tests=package.json
- feature/crypto-secure-random-v2-abi-adaptation: partial: Foundation 当前 `ofsn_random_bytes` Runtime/PAL CSPRNG 机械投影为 v2 `ofsn_random_fill`；不新增 alias、熵源或 Plan0036 Crypto Core 语义; type=code; files=ofsl/dsl/modules/foundation/foundation.ofsl.ts,ofsl/ir/foundation/foundation.ir.json,ofsl/idl/foundation/foundation.json; tests=tests/ofstd/check-time-random-contract.mjs
- feature/crypto-v2-contract-rebind: done: Generator通用资源句柄/复合结果bridge修复后，crypto 65个active方法与3个delete保持同一CONTRACT_GREEN/r2读回；不以合同重签冒充Plan0003 Core语义完成; type=code; files=scripts/generator,reports/migrations/v2; tests=tests/generator/scalarArtifactLowering.test.mjs,tests/generator/v2CppCanonicalTypedAdapter.test.mjs,tests/migration/v2/contractReceiptHandoff.test.mjs
- feature/crypto-release-gate: pending: 发布级矩阵与 release 证据未完成; type=doc; files=docs/crypto/plan/0003-crypto-overview.md; tests=package.json
- feature/crypto-matrix-l2-smoke: done: 通用 matrix runner 覆盖 408/408 且已接入 ci; type=code; files=tests/framework,tests/modules/crypto,ofsl/registry/modules.json; tests=package.json
- feature/crypto-canonical-sdk-surface: done: 公开 SDK surface 统一为 `Crypto`; type=code; files=docs/_tooling/plan/0002-sdk-canonical-surface-generator-migration.md,generator/templates; tests=tests/crypto/check-crypto-mvp.mjs

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/no-bypass-generated: 不得手工修改 `ofsl/ir/**`、`ofsl/idl/**`、`dist/**` 制造通过状态; bind=feature/crypto-mock-roundtrip-card,feature/crypto-browser-wasm-card
- policy/crypto-scope-only: `crypto` 权限 scope 只能是 `crypto.*`; bind=feature/crypto-mock-roundtrip-card
- policy/gate-layering: 本地 gate、目标态 gate、发布 gate 必须分开记录; bind=feature/crypto-overview-card,feature/crypto-commons-replacement-card,feature/crypto-release-gate
- policy/backend-selection-boundary: C++ Core 单一后端为 RFC-0006 accepted 的 vendored Botan（同源编译双轨）；公开契约仍由 OFSL `crypto` 定义，不得新增公开 `botan` 模块；发布级闭环仍以 release gate 证据为准，本地 gate 不等于 release 完成; bind=feature/crypto-backend-reset,feature/crypto-release-gate,feature/crypto-botan-coverage-plan
- policy/secure-random-v2-abi-mechanical-adaptation: `ofsn_random_fill` MUST仅为当前 `ofsn_random_bytes` Runtime/PAL CSPRNG 的 v2 target 投影；不得新增 alias、第二熵源或暗示 Plan0036 Crypto Core 已实现; bind=feature/crypto-secure-random-v2-abi-adaptation
- policy/v2-contract-not-core-green: CONTRACT_GREEN重签只证明crypto生成投影与运行绑定闭合，不得替代Plan0003 focused语义或MODULES_GREEN; bind=feature/crypto-v2-contract-rebind
- policy/no-ssot-drift: 本卡不新增 H1-H5 / P1-P15，不替代 `docs/architecture/*`; bind=feature/crypto-overview-card,feature/crypto-commons-replacement-card,feature/crypto-backend-reset
- policy/canonical-sdk-surface: crypto SDK 公开文件名、类名与包消费入口必须使用 `Crypto`；不得把 `OFSLCryptoSdk` 作为 canonical 交付面; bind=feature/crypto-canonical-sdk-surface
- policy/deferred-algorithms-rfc-first: DHM/FFDH、Curve25519/448、HKDF extract/expand、PBKDF2-AES-CMAC、Argon2/PQC 等延后算法必须先按 `0008` 完成契约 / RFC / 后端支持判定; bind=feature/crypto-deferred-algorithm-card

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### currentRecords [当前记录]

- test/crypto-v2-release-coverage-current: pass: Plan0038诊断候选已验证V2 active Runtime coverage行80.08%/分支75.5%、七个手写Crypto Core源行87.92%/分支70.11%，Emscripten ASAN+UBSAN零报告；Generator anchor仅参与编译链接、不计入手写Core coverage分母，最终release结论仍待新clean candidate; tests=tests/runtime/check-ofsl-runtime.mjs,tests/crypto/native/cpp_core_suite.cpp,scripts/release/coverage-ts.mjs,scripts/release/coverage-cpp.mjs,scripts/release/sanitizer-cpp.mjs; covers=policy/gate-layering,policy/no-bypass-generated,policy/backend-selection-boundary,policy/no-ssot-drift; reviewed=main-agent; datetime=2026-08-28T08:10:00+08:00
- test/crypto-v2-contract-rebind: pass: 最新protected restart保持crypto 65个active方法、3个delete及旧面缺失，同run CONTRACT_GREEN/r2与OFSTD_GREEN/r3已恢复；Crypto Core/MODULES_GREEN仍待Plan0003; tests=tests/generator/scalarArtifactLowering.test.mjs,tests/generator/v2CppCanonicalTypedAdapter.test.mjs,tests/migration/v2/contractReceiptHandoff.test.mjs; covers=policy/v2-contract-not-core-green,policy/no-bypass-generated,policy/gate-layering; reviewed=integrator; datetime=2026-08-27T20:37:12+08:00
- test/crypto-secure-random-v2-abi-adaptation: pass: Crypto Native3/3；`ofsn_random_bytes`→`ofsn_random_fill`仅机械投影，v1/v2 lane隔离，Plan0036 Core/跨语言仍pending; tests=tests/crypto/check-crypto-native.mjs; covers=policy/secure-random-v2-abi-mechanical-adaptation,policy/gate-layering; reviewed=integrator; datetime=2026-08-25T20:49:00+08:00
- test/crypto-botan-coverage-plan-created: pending: 已新增 `0010-botan-coverage-matrix-and-contract-split-plan.md`，登记 Botan 覆盖矩阵、P0 baseline 与 family 契约拆分方案；未开始代码拆分，不宣称 Botan 全库封装完成; covers=policy/backend-selection-boundary,policy/gate-layering,policy/no-ssot-drift; reviewed=Codex; datetime=2026-07-18T14:00:23+08:00
- test/crypto-deferred-algorithm-card: pass: 已新增 `0008-deferred-crypto-algorithm-contracts.md`，把上一轮未强行包装的算法族登记为契约 / RFC / blocked 队列，未宣称实现完成; covers=policy/deferred-algorithms-rfc-first,policy/gate-layering,policy/no-ssot-drift; reviewed=Codex; datetime=2026-06-29T14:41:27+08:00
- test/crypto-matrix-template-sync: pass: 当前 crypto matrix 红绿向量已按通用模板注册在 `ofsl/registry/modules.json` / `tests/modules/crypto/matrix.manifest.json` / `tests/modules/crypto/vectors/*.json`，推荐验收入口为 `npm run test:matrix -- crypto`，兼容别名 `test:matrix:crypto` 仅委托通用 runner; covers=policy/gate-layering,policy/no-ssot-drift; reviewed=Codex; datetime=2026-06-29T00:00:00+08:00
- test/crypto-overview-code-tests-current: pass: 当前 code feature tests 已复验并精确对账：`tests/crypto/check-crypto-native.mjs,package.json`、`tests/crypto/check-crypto-symmetric.mjs,package.json`、`npm run test:matrix -- crypto`；最终 `npm run ci` profile=full 通过; covers=policy/gate-layering,policy/no-ssot-drift; reviewed=Codex; datetime=2026-06-28T23:46:00+08:00
- test/crypto-canonical-sdk-surface: pass: SDK canonical surface 迁移完成：Generator / delivery / release / native / browser / matrix 公开面统一为 `Crypto`，`.tgz` 包含 `Crypto.js` 与 `crypto.wasm.js`；`npm run ci` profile=full 通过，`npm run pack:sdk` 通过，browser / independent install / offline delivery verifier 通过; tests=tests/crypto/check-crypto-mvp.mjs; covers=policy/canonical-sdk-surface,policy/gate-layering,policy/no-ssot-drift; reviewed=Codex; datetime=2026-06-28T23:45:00+08:00
- test/crypto-matrix-l2-smoke: pass: L2 矩阵框架落地：`tests/framework/` + crypto vectors（当时 31 向量 × 6 adapter）；`npm run test:matrix:crypto` 186/186；`npm run ci` 全绿且已包含矩阵阶段；详见 `matrix-test-framework.md`; tests=package.json; covers=policy/gate-layering,policy/no-ssot-drift; reviewed=Cursor; datetime=2026-06-26T22:30:00+08:00
- test/crypto-mbedtls-release-verify: pass: 本轮在本机真跑验证 mbedTLS 双轨可发布闭环：`build:wasm` reconfigure 成功（不再误链 Windows `kernel32`），`test:crypto-wasm` 经真实 WASM C++ Core 的 RFC4231/5869/6070 权威向量 + Node 内置 crypto 交叉验证通过；`npm run ci` 全量门禁全绿（compiler/generator/schema/quality×3/template-contracts/executable-contracts/test:crypto/-wasm/-native/-symmetric）；`emit:generator` 直出四类 SDK（ts/cpp_sdk/node/php）与 `dist/wasm/crypto/exports.cmake` 均为生成态、`build:sdk` 编译通过；`diff:release` 对 baseline `0.1.0` 为 add-only 无 breaking；`scripts/wasm/build-crypto-wasm.mjs` 同步修复 reconfigure 误链以保证重复构建确定性（P12）。`prebuild:sdk`/`pack`/`materialize` 因 WSL Linux 跨平台预编译工具链缺失而环境受限（win32-x64 主机预编译已成功），不计入通过；发布级 coverage/sanitizer/浏览器矩阵仍未完成; covers=policy/no-bypass-generated,policy/gate-layering,policy/backend-selection-boundary,policy/no-ssot-drift; reviewed=Cursor; datetime=2026-06-26T12:30:00+08:00
- test/crypto-mbedtls-backend-cutover: pass: OFSL `crypto` C++ Core 后端由 BCrypt/软件平台分叉统一切换为 vendored mbedTLS 单一实现，同源编译 Native+WASM，CMake link mbedcrypto 进四目标，third_party 零改动，CSPRNG 仍走 `ofsn_random_bytes`；`npm run ci` 全绿，满足 H5/P4 禁各端实现。详见 `0005-commons-crypto-ofsl-replacement.md` 1.8; covers=policy/backend-selection-boundary,policy/no-bypass-generated,policy/crypto-scope-only,policy/no-ssot-drift; reviewed=Cursor; datetime=2026-06-26T11:30:00+08:00
- test/crypto-p0-addonly-local-gate: pass: OFSL `crypto` P0 基础原语 add-only 落地（15 方法），双轨同源 C++ Core，`npm run ci` 全部子门禁通过（含 WASM/Node/Native 三路径 P5 一致性向量）；未引入新外部后端、未触发 RFC；Commons 双仓 parity 与 release gate 仍未完成。详见 `0005-commons-crypto-ofsl-replacement.md` 1.7; covers=policy/no-bypass-generated,policy/crypto-scope-only,policy/gate-layering,policy/backend-selection-boundary,policy/no-ssot-drift; reviewed=Cursor; datetime=2026-06-26T05:00:00+08:00
- test/crypto-backend-reset-doc-sync: pass: 已回收旧外部后端当前态依赖、脚本和文档口径，`crypto` 生产后端回到待选型状态；本地 gate 与 release gate 边界保持不变; tests=package.json; covers=policy/backend-selection-boundary,policy/gate-layering,policy/no-ssot-drift; reviewed=Codex; datetime=2026-06-24T21:20:00+08:00
- test/commons-crypto-universal-matrix: pending: 白名单已记，未实现; covers=policy/gate-layering,policy/no-ssot-drift; reviewed=Codex; datetime=2026-06-24T10:27:39+08:00
- test/commons-crypto-index-sync: pass: 索引已同步; covers=policy/gate-layering,policy/no-ssot-drift; reviewed=Codex; datetime=2026-06-24T10:27:39+08:00
- test/commons-crypto-replacement-plan: pending: 替代执行卡已建立，未进入实现或双仓验收; covers=policy/gate-layering,policy/no-ssot-drift; reviewed=Codex; datetime=2026-06-24T09:18:27+08:00

### historyRecords [历史记录]

- test/crypto-symmetric-sdk-pack: pass: AES-256-GCM/CBC 与 SDK tgz 本地 / WSL smoke 通过; tests=tests/crypto/check-crypto-symmetric.mjs; covers=policy/no-bypass-generated,policy/gate-layering,policy/no-ssot-drift; reviewed=Cursor; datetime=2026-06-21T22:30:00+08:00
- test/crypto-native-implemented: pass: `test:crypto-native` C++ / Node / PHP 三路径通过并纳入 `ci`; tests=tests/crypto/check-crypto-native.mjs; covers=policy/no-bypass-generated,policy/gate-layering,policy/no-ssot-drift; reviewed=Cursor; datetime=2026-06-21T18:00:00+08:00
- test/crypto-browser-wasm-implemented: pass: `ci` 覆盖 `test:crypto-wasm` 本地集成 gate; tests=tests/crypto/check-crypto-wasm.mjs; covers=policy/no-bypass-generated,policy/gate-layering,policy/no-ssot-drift; reviewed=Codex; datetime=2026-06-19T23:12:06+08:00
- test/crypto-native-matrix-run: pass: Native C++ / Node / PHP 同向量与 `-1001` 映射通过; covers=policy/no-bypass-generated,policy/crypto-scope-only,policy/gate-layering; reviewed=Claude; datetime=2026-06-19T20:52:36+08:00
- test/crypto-local-mvp: pass: `ci` / `ci` 曾通过 crypto MVP 本地 gate; covers=policy/no-bypass-generated,policy/gate-layering; reviewed=Codex; datetime=2026-06-19T15:32:48+08:00
- test/planv1-upgrade-gates: pass: PlanV1 升级后占位符检查与 `ci` 通过; covers=policy/no-ssot-drift,policy/gate-layering; reviewed=Claude; datetime=2026-06-06T20:42:02+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

`crypto` 的v2 C ABI/SDK projection、65个active方法唯一Core anchor、Native/WASM focused语义与Plan0003模块receipt已闭合为MODULES_GREEN；Plan0038唯一final candidate仍在执行，full CI与release仍NO-GO。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持v1 frozen compat语义与v2 active surface隔离；由Plan0038复验Crypto候选WASM/Native与交付制品，不恢复3个delete旧alias，不把focused MODULES_GREEN提升为release结论。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

最新合同读回保持crypto 65个active方法、3个delete、统一generatedCoreAnchor与旧面缺失；CONTRACT_GREEN/r2、OFSTD_GREEN/r3、MODULES_GREEN/r4同run有效。Plan0038诊断候选full CI已在891.1秒内通过；release现按同一candidate stage ledger复用已验证CI/matrix，真实TS/WASM coverage为80.08%/75.5%，七个手写Crypto Core源coverage为87.92%/70.11%，Emscripten ASAN+UBSAN零报告。新clean candidate尚未闭环，release仍为NO-GO。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.34 | 2026-08-28 | 记录V2 release coverage/sanitizer真实通过值、手写Core统计边界和candidate stage ledger复用；保持新clean candidate前NO-GO。
- 1.33 | 2026-08-28 | 记录候选release的Emscripten base free归一与Botan重复编译修复；同一DAG复用只移除重复构建，不降低语义及receipt门禁。
- 1.32 | 2026-08-28 | 对齐crypto WASM当前CMake双参数入口，并将冻结V1文本证据改为跨平台LF规范化摘要。
- 1.31 | 2026-08-28 | 同步Plan0003 MODULES_GREEN，并记录crypto WASM测试改为直接复用唯一old-surface摘要owner。
- 1.30 | 2026-08-27 | 同步Generator通用bridge修复后的crypto合同重签与Plan0003当前边界；65 active/3 delete保持不变。
- 1.29 | 2026-08-25 | 刷新 Crypto Native3/3 的当前受管回执；SecureRandom ABI保持机械投影，Core仍pending。
- 1.28 | 2026-08-25 | 同步Crypto Native3/3的SecureRandom ABI机械投影证据；Core保持pending。
- 1.27 | 2026-08-25 | 同步 Foundation Runtime/PAL CSPRNG 的 `ofsn_random_bytes`→`ofsn_random_fill` v2 ABI 机械投影；Plan0036 Core 语义保持 pending。
- 1.26 | 2026-07-18 | 新增 `0010-botan-coverage-matrix-and-contract-split-plan.md`，同步后端当前态为 vendored Botan，并明确不新增公开 `botan` 模块、不宣称 Botan 全库封装完成。
- 1.25 | 2026-06-29 | 新增 `0008-deferred-crypto-algorithm-contracts.md`，并收敛 matrix 红绿验收入口为 `npm run test:matrix -- crypto`，登记当前 318/318 与通用接入模板。
- 1.24 | 2026-06-28 | 登记 SDK canonical surface 迁移：公开 SDK surface 统一为 `Crypto`，`test:matrix:crypto` 186/186 并接入 `ci`。
- 1.23 | 2026-06-26 | 登记 L2 矩阵 smoke：`test:matrix:crypto` 100/100；矩阵尚未接入 `ci`。
- 1.22 | 2026-06-26 | 新增 `test/crypto-mbedtls-release-verify`：真跑构建 + 全门禁 + SDK 直出 + diff:release add-only。
- 1.21 | 2026-06-26 | mbedTLS 单一后端决策与 `test/crypto-mbedtls-backend-cutover`。
- 1.20 | 2026-06-26 | OFSL P0 add-only 落地与 `test/crypto-p0-addonly-local-gate`。
- 1.19 | 2026-06-26 | 修正 gate 盘点路径与 `npm run` 口径。

### priorVersions [更早版本]

- 1.16 | 2026-06-24 | 回收旧外部后端依赖；生产后端待重新选型。
- 1.15 | 2026-06-24 | Native AES 切旧后端后回退（见 1.16）。
- 1.14–1.12 | 2026-06-24 | 同步 `0005` 与 Commons 替代执行卡索引。
- 1.11–1.10 | 2026-06-21 | 对称加密/SDK 打包与 Native 构建功能卡。
- 1.9 | 2026-06-21 | `generated/` 改名为 `dist/`。
- 1.8–1.0 | 2026-06-03–19 | PlanV1 迁移、WASM/Native gate 与 mock MVP 记录。
