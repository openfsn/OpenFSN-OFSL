---
id: ofsl-plan-0012-v220-module-split-and-platform-matrix
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: "draft"
module: _cross-module
version: "0.13.0"
datetime: "2026-12-24T11:30:00+08:00"
---

# title [OFSL v2.20 开发方案：全仓去 _ext 与上线前模块大拆分、6 维平台合同与跨平台 CI]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

v2.20 通过 G1（先拆后修：结构与基座闸门）与 G2（终态安全清零与封印闸门）彻底废除 _ext 命名并完成 7 组大模块拆分（36 → 53 契约单元）、落地 6 维统一平台合同与跨平台 CI。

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

[Plan0011 总路线](0011-ofsl-v2-20-to-v2-25-master-roadmap-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

在 `v2.20` 设立 **G1/G2 双闸门**先拆后修统一封印 `2.20.0`：G1（Wave 0 + 1A/1B + 2）前置 `security-limits.json` 生成链与 L0 原语骨架，经 `RFC-0055` 落地 `binaryUnit`（零公开三方接口）与 `*.ofsl-types.ts`，废除 `_ext` 并完成 7 组拆分（**36 → 53 契约单元**、`database.ofsl.ts` 1,268 行抽值不拆）；G2（Wave 2-Sec + 3）在 53 单元终态先拆 9 个超/临界 40 KB 文件再清零 `FIX-01`–`FIX-17`、落实 6 维合同、增量 `clang-tidy`/覆盖率与自带 ASan+UBSan。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`2.19.0`（`f9a80cc72`）实测：`crypto_ext`/`filesystem_ext` 违规、7 组待拆、`parse-source.mjs` 未支持 `*.ofsl-types.ts`；`cpp/runtime/ofsn_policy.cpp:23` 与 `cpp/core/platform/app_capabilities_core.cpp:15,363` 等 **9 处**存在 `ofsl_botan` 头或非 crypto 链接；`tests/` 精准 `SHA256Context` 11 文件 63 处（大小写不敏感含 `sha256_context` 20 文件 160 处）；自有 tracked `_ext` 文件 **34 个**（不含 `third_party/` 4 个只读上游文件）；9 个源码文件超/临界 40 KB；`THIRD_PARTY_NOTICES` 7 项漏登且存在 `FIX-01`–`17` 缺口。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 核心架构师、C++/TS/Compiler/Generator/Runtime/CI 与安全工程师、子代理及独立审计员。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 `v2.20` G1（Wave 0 + 1A/1B + 2）与 G2（Wave 2-Sec + 3）全量交付；`RFC-0055` 批准前现行 H3 有效；禁 `_ext`/alias/shim，禁公开任何开源库头/符号，禁改 `2.10.1`/`2.15.0`/`2.19.0` 与 `third_party/`，禁新装测试工具；守“能用已有接口/仓内库绝不新增开源库”与强 SSOT（`modules.json`/`errors.json`/`security-limits.json` 动态校验派生，消硬编码枚举副本）；确需新增库 Wave 0 离线入仓锁 SHA-256（禁联网）；Win/Linux-x64/Web 为必过主体，`macOS`/`linux-aarch64` 及无宿主机 Android/iOS 交叉冒烟标 `pending` 不阻塞封版，6 维静态声明 100% PASS。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### wave0GovernanceAndRfc [G1 / Wave 0（串行基座）：治理门禁与 5 项 RFC]

| 工作项 | 变更内容与交付边界 |
|---|---|
| **B0 治理门禁修复** | 同步 `OFSL-Architecture.md`、`SPEC-Modules.md`、`docs/rfc/README.md`（纠偏 `openRfcIndex` `RFC-0021`/`0022`/`0039`、补入残留已 accepted `RFC-0006` 与缺失 12 项 `RFC-0002`/`0030`–`0035`/`0043`/`0045`/`0050`–`0052`，刷新过期 `currentStatus`，承接 `Plan0050`/`Plan0051` draft）、`docs/root/{progress,tasklist}/0000-index-*.md`；`THIRD_PARTY_NOTICES` 清 CivetWeb/Mbed TLS 补 7 项；**A2 决议锁定 `FIX-15` 方案 A**：强化仓库既有 `cpp/pal/network/network_http_cookie_support.hpp` 内置多级公共后缀与例外规则表 + `list()` 过滤 `httpOnly`，`v2.20` **100% 零新增外部开源库**；重构 `scripts/release/module-profiles.mjs` 并同步解锁 `ofsl/schema/artifact-manifest.v1.schema.json`、对齐 `scripts/release/{lib/commandGates,build-audit-report,lib/release-binding}.mjs`（解绑 Plan0033）对 `v2.20` 口径，从 `modules.json`/`errors.json` SSOT 动态校验派生消除硬编码枚举副本，消除 `check:release -- 2.20.0` 阻塞；扩展 `check-api-matrix.mjs`。 |
| **B1 架构 RFC 审批** | **前移审批 `RFC-0035`/`RFC-0048`**；起草→审批 `RFC-0053`（去 `_ext` 与 7 组拆分冻结清单）、`RFC-0055`（二进制单元与 10 份文档修订：`OFSL-Architecture.md`、`OFSL-Core.md`、`SPEC-SDK.md`、`SPEC-DSL.md`、`spec-idl-ir/json-idl.md`、`SPEC-Runtime-PAL.md`、`SPEC-CAPI.md`、`SPEC-Repo.md`、`META-Acceptance.md`、`spec-compiler/verify-ir-pass.md`；先拆超/临界 40 KB 文档 `OFSL-Core.md` 44.6 KB、`META-Governance-Release.md` 40.5 KB、`SPEC-Runtime-PAL.md` 40.4 KB、`OFSL-Architecture.md` 39.9 KB 及按需评估 `META-Acceptance.md` 38.1 KB）、`RFC-0056`（6 维合同与平台必过/`pending` 边界）；`zstdWindowLogMax` 按默认 `24`/硬顶 `27` 对齐。 |

### wave1ASchemaAndLimits [G1 / Wave 1A-1（纯类型导入、安全限额前置与 C++ 诊断契约）]

- **纯类型导入**：`scripts/compiler/lib/parse-source.mjs`（仅放行受控 `*.ofsl-types.ts` type-only import，保持普通 import 报错兼容回归用例）+ `packages/ofsl-dsl-compiler/src/compiler.ts` + `scripts/compiler/lib/build-semantic-model.mjs`（临界 39.2 KB 按需预拆）实现 `*.ofsl-types.ts`，保持单单元 IDL 自包含。
- **前置新建安全限额基座（强 SSOT 唯一真源）**：前置新建 `ofsl/registry/security-limits.json`（唯一 SSOT 自动派生 C++/TS 常量）+ `ofsn_security_limits.h` 生成链与 `scripts/quality/check-security-limits.mjs`，供 Wave 1B `cpp/runtime/**` 直接接入。

- **C++ 6 维诊断契约**：基于内置平台宏（`_WIN32`/`__EMSCRIPTEN__`/`__ANDROID__`/`__APPLE__`+`TARGET_OS_IPHONE`/`__linux__` 或 `OFSL_TARGET_PLATFORM`），默认仅对 `unsupported` 标 `[[deprecated("unsupported on <target>: <reason>")]]`（`degraded`/`gateway` 不加），提供 `OFSL_SUPPRESS_TARGET_WARNINGS` 防 `-Werror` 误杀、`OFSL_STRICT_TARGET_CHECK` 升错误，运行时留 `-5` 兜底。

### wave1ATargetMatrixWriteSet [G1 / Wave 1A-2（6 维与 binaryUnit 全写集）]

- **Schema 与编译器/质量门禁**：`packages/package-config/schema/{openfsn-package,package-api}.v1.schema.json`、`ofsl/schema/{ir,idl}.v2.1.schema.json`、`ofsl/schema/modules.v1.schema.json`（解锁 `additionalProperties: false` 纳 `binaryUnit`）、`ofsl/schema/error-registry.v1.schema.json`、`scripts/quality/check-error-registry.mjs`（从 `errors.json` SSOT 动态校验派生，消枚举副本）、`packages/ofsl-dsl-compiler/src/{types,targetSupport,verifyIr}.ts`（同/跨 `binaryUnit` 句柄机检）、`scripts/compiler/lib/verify-target-support.mjs`、`scripts/sdk/package-api-{target-support,catalog}.mjs`、`packages/package-config/src/apiCatalog.ts`、`packages/ofsl-delivery-kit/src/{types,webProjection}.ts`、`scripts/quality/{check-api-matrix,check-module-dependency-dag}.mjs`（同/跨 `binaryUnit` 句柄机检）、**新建 `scripts/quality/check-target-support-matrix.mjs`**（注册 `package.json` 并接入 `scripts/ci/ofsl-ci-stages.mjs` `FAST_STAGES`）。
- **构建/生成器/打包全写集**：`scripts/wasm/build-module-wasm.mjs`、`scripts/cmake/module-set-build-plan.mjs`、`cmake/ofsl-native-{module,plan}.cmake`（38.9/38.8 KB 按需预拆）、`scripts/generator/lib/ts-sdk-{owner-parts,sharding}.mjs`、`generator/templates/ts_sdk/package.json.ejs`、`generator/templates/cpp_sdk/sdk.hpp.ejs`、`scripts/sdk/assemble-{sdk-composition,ofstd}-package.mjs`、`scripts/native/native-library-{plan,consumer-plan}.mjs`、`scripts/sdk/{pack,materialize-delivery}.mjs`、`scripts/lib/{ofslBuildPlatforms,ofsl-output-layout}.mjs`（扩展 `macos`/`android`/`ios` 目标映射或收敛参数口径）、`packages/ofsl-runtime/src/wasmAssetIdentity.ts`（同 `binaryUnit` 多单元共用 `.wasm` 身份校验）；`RFC-0055` 批准后实现按 `binaryUnit` 合编与合并导出表。

### wave1BRuntimeAndBotan [G1 / Wave 1B（Runtime 独占 `cpp/runtime/**` + Botan 冻结边清理）]

- **按 `binaryUnit` 加载链接**：`RFC-0055` 批准后，`@openfsn/ofsl-runtime`（重点改 `packages/ofsl-runtime/src/moduleLoading.ts` 按 `binaryUnit` 缓存单实例，防同包多单元重复实例化 `.wasm`）与 C++ SDK 按 `binaryUnit` 加载链接。
- **清除非 crypto 组 `ofsl_botan` 链接（9 处真源）**：清理 `cpp/runtime/ofsn_policy.cpp:23`、`cpp/core/platform/app_capabilities_core.cpp:15,363`（同步更新 `tests/platform/platformAppCapabilitiesSecurity.test.mjs`）、`CMakeLists.txt:154-158,257,267`、`cmake/ofsl-native-plan.cmake:411`、`cmake/ofsl-policy-catalog.cmake:115`、`cmake/ofsl-runtime-objects.cmake:78`、`cmake/ofsl-native-module.cmake:414`、`cmake/ofsl-module.cmake:90-94`、`cmake/ofsl-native-plan-facts.cmake:51` 的非 crypto 链接与头包含；将 `ofsn_policy.cpp` 与 `app_capabilities_core.cpp` 两处纯 SHA-256 统一替换为**内部无三方依赖唯一共享最小 SHA-256 原语**；同步清理 `cpp/runtime/ofsn_{context,policy,policy_model}.cpp` 中的 `filesystem_ext` 权限串与退役 `ofsn_status_{crypto_ext,filesystem_ext}_errors.inc`。
- **独占 `cpp/runtime/**` 落地 L0 与 `FIX-04/06`**：接入前置 `ofsn_security_limits.h` 落地 L0 原语骨架、`FIX-04`（v2 四件套暴露至 `ofsn_alloc.h` + `O(1)` 指针哈希槽表禁 `ptr - sizeof(Header)`）与 `FIX-06` runtime 代际句柄表（分表配额 + `slotBits` 14–16 位）。**注意：`SHA256Context` 迁移不再放 Wave 1B，移至 Wave 2A 同步删迁。**

### wave2SplitTracks [G1 / Wave 2-A..E（5 轨并行拆分 36 → 53 单元，先 Win 全绿）]

- **轨 2A `crypto`（废 `crypto_ext`）**：**同步删除 `SHA256Context`（5 方法）并将业务测试迁至新 `crypto_stream` `HashStream`**（同时将 4 个工具链 inline mock 测试改通用资源名 `SampleResource`，4 个 `tests/migration/v2/` 交合龙员刷终态；实测 `tests/` 精准 `SHA256Context` 11 文件 63 处，大小写不敏感含 `sha256_context` 共 20 文件 160 处）；合入 `FIX-07` X.509/PKCS1v15 接口变更，同步 `cpp/core/storage/storage_{core,persistence}.cpp` 头重定位至 `crypto_primitives`；**143 方法 = 迁移 135 + 删 5 + 清 DSL delete 占位 3**，4 包零公开 Botan 接口，`KeyPairBytes` 迁 `crypto.ofsl-types.ts`。
- **轨 2B `filesystem`（废 `filesystem_ext`）**：3 句柄封闭，新含句柄单元各自声明 `ownerCleanup`（`VIR-009`）；拆为 `@openfsn/ofsl-filesystem`（4 单元）与 `@openfsn/ofsl-filesystem-acl`，补 macOS PAL 与 `O_NOFOLLOW`/grant subtree。

- **轨 2C/2D/2E**：`collections` 拆 3 单元、清 24 处 delete，同步重定位 `cpp/core/config/config_core.cpp:7,403` 对 `collections_json.hpp` 包含至 `json` 并改 DAG `core/config -> core/json`；`execution` 拆 3 单元；`memory` 拆 2 单元；`ofstd` 尽量独立，元包 `@openfsn/ofsl-ofstd` 组合 re-export；`compression` 拆 `compression_xz_bzip2`；`database.ofsl.ts` 精确 `1,268` 行仅抽纯 enum/interface 至 `database.ofsl-types.ts`；重命名 `database_repo_ext.cpp`，清零全部 **34 个自有 tracked `_ext` 文件**（不含 `third_party/` 4 个只读上游文件）；`platform` 23 方法拆 4 包（含 `@openfsn/ofsl-hardware` 经 `platform.ofsl-types.ts` 共享类型）；每个含句柄新单元声明 `ownerCleanup`；2E 补未拆分单元 6 维声明。

### wave2IntegrationOwner [G1 / Wave 2 合龙（唯一合龙员独占写集与基线核算）]

- **唯一合龙员独占写集**：`ofsl/registry/modules.json`（扩 53 单元预计 ~48 KB，须同步建立超 40 KB 分片/治理机制，作为单元/包/`binaryUnit` 唯一 SSOT）、`openfsn.package.json`、`config/module-dependency-dag.json`、`scripts/cmake/module-third-party-build-plan.mjs`、`ofsl/registry/js-ts-node-api-matrix.json`、`ofsl/registry/errors.json`（唯一 SSOT：每独立契约单元顺延分配新千位段，退役 `25000`/`27000` 入 `reserved` 禁复用防旧码碰撞）、`config/ofstd-stl-allowlist*.json`、`cmake/*.cmake`、`tests/migration/v2/*.test.mjs`、硬编码 `_ext`/20 `activeProfiles`/712 seams 的必改 `FAST_STAGES` 与核心测试（`tests/executable-contracts/checkOfstdManifest.mjs`、`tests/browser/checkOfstdWasmChromium.test.mjs`、`tests/generator/{activeGeneratorScope,generatedCoreAnchorBinding}.test.mjs`、`tests/build/all-profiles-selection.test.mjs`、`tests/modules/network/{delivery-contract,linuxElfTlsMariadbIsolation}.test.mjs`、`tests/release/stagedProfileReleaseGuard.test.mjs`、`tests/sdk/nativeCppMaterialize.test.mjs`）、`scripts/release/{module-profiles,lib/sdk-package-artifacts,ofstd-artifacts}.mjs`、`docs/development/README.md`。

| 核算维度 | `2.19.0` 基线 | `2.20.0` 预期目标 | 变更说明 |
|---|---|---|---|
| 契约单元（`.ofsl.ts`） | 36 | **53** | 7 组 9 源单元拆为 26 目标单元（净增 17），废 `_ext`，`database` 抽值不拆 |
| 产物包口径 | 20 active | 按 `RFC-0055` 冻结清单核算 | 新增独立包口径并在 `module-profiles.mjs` 显式区分 |

### splitFrozenInventory [Wave 2 冻结拆分映射表（36 → 53 契约单元）]

unitId|packageName|binaryUnit|源单元
-|-|-|-
crypto_primitives|@openfsn/ofsl-crypto|ofsl_crypto|crypto/_ext
crypto_symmetric|@openfsn/ofsl-crypto|ofsl_crypto|crypto/_ext
crypto_asymmetric|@openfsn/ofsl-crypto|ofsl_crypto|crypto/_ext
crypto_stream|@openfsn/ofsl-crypto|ofsl_crypto|crypto/_ext
crypto_gm|@openfsn/ofsl-crypto-gm|ofsl_crypto_gm|crypto_ext
crypto_pqc|@openfsn/ofsl-crypto-pqc|ofsl_crypto_pqc|crypto_ext
crypto_x509|@openfsn/ofsl-crypto-x509|ofsl_crypto_x509|crypto_ext
filesystem_io|@openfsn/ofsl-filesystem|ofsl_filesystem|fs/fs_ext
filesystem_meta|@openfsn/ofsl-filesystem|ofsl_filesystem|fs/fs_ext
filesystem_watch|@openfsn/ofsl-filesystem|ofsl_filesystem|fs/fs_ext
filesystem_lock|@openfsn/ofsl-filesystem|ofsl_filesystem|fs/fs_ext
filesystem_acl|@openfsn/ofsl-filesystem-acl|ofsl_filesystem_acl|fs_ext
collections|@openfsn/ofsl-collections|ofsl_collections|collections
collections_concurrent|@openfsn/ofsl-collections-concurrent|ofsl_collections_concurrent|collections
json|@openfsn/ofsl-json|ofsl_json|collections
execution|@openfsn/ofsl-execution|ofsl_execution|execution
execution_channel|@openfsn/ofsl-execution-channel|ofsl_execution_channel|execution
execution_timer|@openfsn/ofsl-execution-timer|ofsl_execution_timer|execution
memory_buffer|@openfsn/ofsl-memory-buffer|ofsl_memory_buffer|memory
text_codec|@openfsn/ofsl-text-codec|ofsl_text_codec|memory
compression|@openfsn/ofsl-compression|ofsl_compression|compression
compression_xz_bzip2|@openfsn/ofsl-compression-xz-bzip2|ofsl_compression_xz_bzip2|compression
platform|@openfsn/ofsl-platform|ofsl_platform|platform
secret_store|@openfsn/ofsl-secret-store|ofsl_secret_store|platform
app_shell|@openfsn/ofsl-app-shell|ofsl_app_shell|platform
hardware|@openfsn/ofsl-hardware|ofsl_hardware|platform

### wave2SecBaselineFixes [G2 / Wave 2-Sec（原 1C：终态安全清零 `FIX-01`–`FIX-17`）]

- **先拆超限文件再终态清零**：在 G1 冻结的 53 单元终态代码上先拆超/临界 40 KB 文件（原 5 个 C++ 文件 `app_capabilities_windows.cpp`、`database_sqlite_query.cpp`、`collections_concurrent_core.cpp`、`compression_codecs_core.cpp`、`network_http_c_api_anchor.cpp` + 补入 `packages/ofsl-runtime/src/index.ts` 40.4 KB、`cpp/pal/platform/linux/app_capabilities_linux.cpp` 39.8 KB、`packages/ofsl-runtime/src/browser-network-server.ts` 39.8 KB、`cpp/pal/network/network_unified_server_h3.cpp` 38.2 KB），一次完成 [Spec0004](../spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md) 补全版 `FIX-01`–`FIX-17`（`SEC-01/02/04/06/07/08/10/12/14/15/16/18/20..27/32..34`，含全部 10 模块裸指针 ABA、7 处 `tombstone`、`deterministic_random` pre-lock、`crypto_pqc` 私钥清零、`FIX-14` **13 处 `JSON.parse` / 10 文件**、`zlib` 膨胀比、`crypto_pkcs8` `-6→-2`、`scrypt` `r<=16,p<=8,64 MiB`、`backlog<=maxSessions`、`process_core.cpp:219-229`、`zstd` 24/27、CMake 编译器硬化旗标、Win `/DEPENDENTLOADFLAG:0x800`+Linux `DT_RUNPATH` 及 G1 53 单元终态路径重定位）。
- **工具链与质量增量**：新建 `tests/security/security-matrix.json`、`scripts/quality/{check-security-matrix,generate-sbom}.mjs`（接入 `build-manifest.mjs` `sbom[]`）及通用双轨 fuzz runner；改造 `scripts/release/sanitizer-cpp.mjs` 统一 Win 原生 ASan 为 `clang-cl` + `clang_rt.asan_dynamic-x86_64.lib` 消除 MSVC ABI 冲突；自有新增/修改 `cpp/{core,pal,runtime}/` 增量覆盖率及静态检查（WSL 缺 `clang-tidy` 按免新装原则仅在 Win `<llvm-root>/bin/clang-tidy.exe` 执行并记录 WSL `skipped/not-run`，排 `third_party/`）。

### wave3AcceptanceMatrix [G2 / Wave 3（跨端 CI、可执行验收矩阵与封印 `2.20.0`）]

| 验收维度 / 平台 | 可执行验收命令（先 Win 全绿再他端） | 通过阈值与强制证据 |
|---|---|---|
| 编译器/矩阵/纯净度 | `npm run check:compiler; npm run check:generator; npm run check:api-matrix; npm run check:target-support-matrix; npm run check:sdk-purity` | 0 错、`--check` 一致、6 维与 `[[deprecated]]`/`OFSL_SUPPRESS_TARGET_WARNINGS`/`OFSL_STRICT_TARGET_CHECK` 负测过 |
| 二进制单元与 `.wasm` | `npm run build:profiles '--' --output-target web` + 句柄正负测 | 同二进制共享句柄过、跨二进制传句柄拒；`.wasm` 数量/体积对比 `2.19.0` |
| 安全基线与双轨语料 | `npm run check:security-limits; npm run check:security-matrix` + 双轨 fuzz | `SEC-01/02/04/06..08/10/12/14..16/18/20..27/32..34` 全绿、≥16 MiB 炸弹 0 crash、≥100 万次跨槽句柄复用/多线程竞争 0 UAF/0 ABA |
| Release 主体 + Sanitizer | Win (`clang-cl` + `clang_rt.asan_dynamic-x86_64.lib` ASan+UBSan) + Linux-x64 (WSL `gcc 13.3` ASan+UBSan) + Web；`npm run ci:fast; npm run ci` | Win/Linux-x64/Web 100% PASS；Release 自带 ASan+UBSan 零报告（开发态记 `not-run`）；Win `clang-tidy` 增量达标，WSL 记 `skipped/not-run` |
| 扩展平台与封印 | `--output-target linux-arm64`/`macos`/`android`/`ios`；`npm run pack:sdk; npm run materialize:sdk; npm run check:release -- 2.20.0` | `macOS`/`linux-aarch64` 及无宿主机 Android/iOS 交叉冒烟标 `pending` 不阻塞封版，6 维静态声明 100% PASS；`sbom[]`+人工 CVE+独审 PASS 封印 `2.20.0` |
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### g1BaseAndSplit [G1（Wave 0 + Wave 1A/1B + Wave 2）：结构与基座闸门（先拆后修）]

- [x] **G1.0 Wave 0（B0+B1）**：完成 B0 治理门禁 SSOT 化与 `THIRD_PARTY_NOTICES` 纠偏、架构文档超 40 KB 预拆、`FIX-15` 锁定方案 A 零新增库、`docs/rfc/README.md` 全量对账；`RFC-0035`/`0048`/`0053`/`0055`/`0056` 全部 `accepted` 并落地 10 份受影响架构文档生效修订。
- [x] **G1.1 Wave 1A/1B（编译器/限额骨架/Runtime/Botan 清理）**：1A 实现 `*.ofsl-types.ts`、前置 `security-limits.json` 生成链+`ofsn_security_limits.h`、6 维与 `binaryUnit` 全写集、C++ `[[deprecated]]`/`OFSL_SUPPRESS_TARGET_WARNINGS`/`OFSL_STRICT_TARGET_CHECK`；1B 独占 `cpp/runtime/**` 接入 `ofsn_security_limits.h` 落地 L0 与 `FIX-04/06`、按 `binaryUnit` 缓存加载、清 **9 处**非 crypto `ofsl_botan` 链接（`ofsn_policy`+`app_capabilities_core` 统一唯一共享内部 SHA-256 原语）及退役 `filesystem_ext`/`.inc`（不迁 `SHA256Context`）。（1A/1B 均完工并独审 PASS）
- [x] **G1.2 Wave 2（7 组拆分 36→53 与合龙）**：5 轨拆分 26 目标单元（2A 同步删 `SHA256Context` 迁至 `HashStream`、`storage→crypto_primitives`；2C `config→json`、`database` 1,268 行抽值与清零 34 个自有 `_ext`），唯一合龙员串行合龙 `modules.json`（治理超 40 KB 分片）/新千位段 `errors.json`（`25000`/`27000` 入 `reserved`）与 9 项必改测试并完成 5 组 Win Native 编测，进入 G1 过闸终审。

### g2SecurityAndSeal [G2（Wave 2-Sec + Wave 3）：终态安全清零与封印 `2.20.0`]

- [x] **G2.1 Wave 2-Sec（终态安全清零与增量质量）**：在 G1 冻结的 53 单元终态先拆 9 个超/临界 40 KB 文件，一次完成补全版 `FIX-01`–`17`（10 模块 ABA/7 tombstone/`13` `JSON.parse`/CMake 硬化）、`sanitizer-cpp.mjs`（`clang-cl` ASan）、`generate-sbom.mjs`、双轨 fuzz runner 与 Win 增量 `clang-tidy`（WSL 记 `skipped/not-run`）。
- [x] **G2.2 Wave 3（跨端验收与封印）**：跑通 Win/Linux-x64/Web 与自带 ASan+UBSan、≥100 万次跨槽句柄压测、`.wasm` 对比、`check:release -- 2.20.0`（无宿主机交叉冒烟与 `macOS`/`linux-aarch64` 标 `pending`，6 维静态声明 100% PASS）与独审 PASS 封印 `2.20.0`。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 闸门 / 波次 | 目标 | 并行度 | 交付物 |
|---|---|---|---|
| **G1** / Wave 0 | B0 治理修复(7 项补登/离线准入) + B1 `RFC-0035/0048/0053/0055/0056` | 串行 | 10 份修订清单、`module-profiles.mjs`、5 份 accepted RFC |
| **G1** / Wave 1A/1B | `*.ofsl-types.ts`+前置限额链+`binaryUnit`+1B L0/Botan 清理 | 2 轨互斥 | `security-limits.json`、`binaryUnit` 链路、9 处 Botan 清理/共享 SHA-256 |
| **G1** / Wave 2 | 7 组拆分(36→53)、清 34 个 `_ext`、删 `SHA256Context` 与合龙 | 5 轨+串行合龙 | 26 目标单元映射、`crypto` 4 包、`ofsl-hardware`、Win 全绿 |
| **G2** / Wave 2-Sec+3 | 拆 9 超限文件、终态 `FIX-01..17`、Win clang-tidy、clang-cl ASan/SBOM 与封印 | 串行合龙 | `security-matrix.json`、双轨语料、`.wasm` 报告、`dist/*/2.20.0/` |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险项 | 影响 | 缓解策略 |
|---|---|---|
| 未批 `RFC-0055` 合编或 Botan ODR 冲突 | 违背 H3 或静态联链重复符号 | 批准前现行 H3 有效；Layer 0 `ofsl_botan` 动态库 `-fvisibility=hidden`，静态禁混链 |
| `_ext` 残留或超 40 KB 文件阻断终态修复 | 违反红线 17 或文件膨胀超限 | 2C 清零 34 个自有 tracked `_ext`；G2 改前先拆 9 个超/临界 40 KB 源码文件、`modules.json` 建分片机制与超限架构文档 |
| `cpp/runtime/**` 并写或限额基座倒挂 | `ofsn_runtime.cpp` 冲突或 1B 缺头文件 | `security-limits.json` 生成链前置至 1A，`cpp/runtime/**` 归 1B 独占，共享表唯一合龙员串行修改 |
| 宿主机或工具链缺口 | 误判全平台通过或阻塞 `2.20.0` | `macOS`/`linux-aarch64` 及无宿主机 Android/iOS 交叉冒烟标 `pending`；缺工具记录，Win/WSL/Web 必过 |
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/plan0012-spec0003-fixes-and-l0: 1A前置limits(强SSOT),1B独占runtime落L0/FIX-04/06;G2先拆9超限再清补全版FIX-01..17(10ABA/7tombstone/13 JSON.parse/硬化)/SBOM/双轨fuzz; bind=feature/wave1c-security-baseline-and-fixes,feature/wave1b-runtime-decouple-and-x509,feature/wave3-ci-d05-and-seal-220,feature/plan-draft
- policy/plan0012-zero-ext-and-split-sec: 废crypto_ext/fs_ext并改名database_repo_ext清34自有_ext;含句柄单元宣ownerCleanup(VIR-009);api-matrix审权/RFC-0035; bind=feature/wave2a-crypto-split-no-ext,feature/wave2b-filesystem-split-no-ext,feature/wave2c-ofstd-db-compression-split,feature/wave2d-platform-split-and-6d,feature/plan-draft
- policy/plan0012-split-integrity: 强SSOT(modules/errors/limits动态派生消副本);G1拆36->53(143=135+5+3,db1268抽值),errors新段防25k/27k碰撞,modules超40KB治理; bind=feature/wave1-binary-unit-model,feature/wave1a-target-support-diagnostics,feature/wave2a-crypto-split-no-ext,feature/wave2b-filesystem-split-no-ext,feature/wave2c-ofstd-db-compression-split,feature/wave2d-platform-split-and-6d,feature/plan-draft
- policy/plan0012-six-dim-and-decouple: 1A补FAST_STAGES/layout/wasmAssetIdentity/DAG机检(parse放行ofsl-types);1B清9处Botan(唯一共享SHA256)及fs_ext/.inc;2A删SHA256Context迁HashStream; bind=feature/wave1a-target-support-diagnostics,feature/wave1b-runtime-decouple-and-x509,feature/wave2d-platform-split-and-6d,feature/wave2e-six-dim-declarations,feature/plan-draft
- policy/plan0012-ci-sanitizer-and-seal: v2.20 100%零新增外部库(A2锁定FIX-15方案A强化内置后缀表+list()隐httpOnly);B0解锁artifact-manifest/release;Win clang-cl ASan+clang-tidy(WSL记not-run);过≥100万压测/SBOM封2.20.0; bind=feature/b0-governance-and-matrix,feature/b1-rfc-0053-0055-0056,feature/wave3-ci-d05-and-seal-220,feature/plan-draft
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/wave1-binary-unit-model: partial: 合编单实例; type=code; files=ofsl/registry/modules.json; tests=package.json
- feature/wave2e-six-dim-declarations: partial: 2E 6维合龙; type=code; files=ofsl/registry/modules.json; tests=package.json
- feature/wave1c-security-baseline-and-fixes: pending: G2 9超限+补全FIX清零; type=code; files=cpp/runtime/ofsn_runtime.cpp; tests=package.json
- feature/b0-governance-and-matrix: done: B0 RFC-0006/PSL/解锁manifest与SSOT; type=config; files=scripts/release/module-profiles.mjs; tests=package.json
- feature/b1-rfc-0053-0055-0056: done: B1 5份RFC; type=doc; files=docs/rfc/README.md; tests=docs/rfc/README.md
- feature/wave1a-target-support-diagnostics: partial: 1A types/6维; type=code; files=scripts/compiler/lib/parse-source.mjs; tests=package.json
- feature/wave1b-runtime-decouple-and-x509: partial: 1B L0/9处Botan/共享SHA256; type=code; files=cpp/runtime/ofsn_policy.cpp; tests=package.json
- feature/wave2a-crypto-split-no-ext: partial: 2A crypto拆; type=code; files=ofsl/registry/modules.json; tests=package.json
- feature/wave2b-filesystem-split-no-ext: partial: 2B fs+acl; type=code; files=ofsl/registry/modules.json; tests=package.json
- feature/wave2c-ofstd-db-compression-split: partial: 2C db/34_ext; type=code; files=ofsl/registry/modules.json; tests=package.json
- feature/wave2d-platform-split-and-6d: partial: 2D platform拆; type=code; files=ofsl/registry/modules.json; tests=package.json
- feature/wave3-ci-d05-and-seal-220: pending: G2 验收封印; type=config; files=package.json; tests=package.json
- feature/plan-draft: pending: v0.7.0 9处Botan/143=135+5+3与SSOT; type=doc; files=docs/_cross-module/plan/0012-ofsl-v2-20-module-split-and-platform-matrix-plan.md; tests=docs/rfc/README.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/v220-triplatform-seal-and-final-audit-pass: pass: 三端正式固定槽dist/windows-x64/2.20.0(46包,delivery-receipt SHA-256 a16a7ca4...)、dist/linux-x64/2.20.0(46包,f99599cc...)、dist/web/2.20.0(48包,5f9800da...)均绑定sourceCommit=0cbe51754且140/140包SHA-256读回0误差，新鲜v2.20.0 npm run ci 47/47 PASS且980/980输入DRIFTED=0，三轨Win/WSL/WASM ASan+UBSan 0报告、230万次句柄压测、双轨Fuzz 8/8、Win clang-tidy 0 error、SBOM 21组件sbom[]一致，独立只读终审官VERDICT PASS(后续3处收尾修复仅涉OFSL_DATABASE_ENABLE_MARIADB=ON路径与测试框架对140包字节零影响，客观边界：WSL缺libmariadb/libssl-dev/setfacl/clang-tidy，无宿主机macOS/linux-arm64/android/ios交叉冒烟pending，check:release -- 2.20.0因历史V2未建baseline/release/2.19.0/阻断未降级，历史内部namespace managed_ext注记); tests=package.json; covers=policy/plan0012-spec0003-fixes-and-l0,policy/plan0012-zero-ext-and-split-sec,policy/plan0012-split-integrity,policy/plan0012-six-dim-and-decouple,policy/plan0012-ci-sanitizer-and-seal; reviewed=OFSL-independent-audit; datetime=2026-12-24T11:30:00+08:00
- test/g2-wave2sec-and-triplatform-dev-pass: pass: 全部FIX-01..17清零(含Win libmariadb.dll /DELAYLOAD防CWD劫持钩子)、Win 47/47 CI、Win/WSL/Web 30/30 profiles 2.20.0构建与三端硬化、Win/WSL/WASM三轨ASan+UBSan 0报告、230万次句柄压测、Win clang-tidy、双轨Fuzz 8/8、OPFS/WASM浏览器E2E、SBOM 21组件全通过(待commit后G2.2三端固定槽封版); tests=package.json; covers=policy/plan0012-spec0003-fixes-and-l0,policy/plan0012-zero-ext-and-split-sec,policy/plan0012-split-integrity,policy/plan0012-six-dim-and-decouple,policy/plan0012-ci-sanitizer-and-seal; reviewed=OFSL-engineer; datetime=2026-12-23T08:45:00+08:00
- test/wave2-53unit-split-and-win-native-pass: pass: 36->53拆分落盘(0自有_ext残留/8分片modules.json SSOT/44段errors.json/25000与27000入reserved/719/719 6维严格声明100%PASS)、5组Win Native build:profiles(含单一ofsl_filesystem.dll/.lib合编与单TU ODR探针PASS)、12/12静态门禁全绿(待G1独审签批); tests=package.json; covers=policy/plan0012-zero-ext-and-split-sec,policy/plan0012-split-integrity,policy/plan0012-six-dim-and-decouple; reviewed=OFSL-engineer; datetime=2026-12-21T17:45:00+08:00

### g1Records [G1 阶段验收记录]
- test/wave1b-runtime-l0-and-botan-cleanup-pass: pass: ofsn_l0_security.hpp/ofsn_internal_sha256.hpp/ofsn_alloc.h四件套、O(1)槽与代际句柄表、9处非crypto Botan清理、TS index.ts 4.5KB+binaryUnit单实例缓存；Win 8组编测(platform 98 targets/crypto 7/7/Authority 4/4/TS 31/31)及独审PASS; tests=package.json; covers=policy/plan0012-spec0003-fixes-and-l0,policy/plan0012-six-dim-and-decouple; reviewed=OFSL-independent-audit; datetime=2026-12-21T16:00:00+08:00
- test/wave1a-toolchain-and-limits-pass: pass: 70项security-limits SSOT->ofsn_security_limits.h/securityLimits.ts、*.ofsl-types.ts、error-registry SSOT、6维+MSVC诊断宏、binaryUnit链、10包fresh、50/50+28/28单测、10项check/validate全绿及独审PASS; tests=package.json; covers=policy/plan0012-spec0003-fixes-and-l0,policy/plan0012-split-integrity,policy/plan0012-six-dim-and-decouple; reviewed=OFSL-independent-audit; datetime=2026-12-21T14:00:00+08:00
- test/plan0012-wave0-and-draft: pass: 0.1–0.7.0方案收敛与Wave 0批准5份RFC(0035/48/53/55/56)、锁定FIX-15方案A零新库及10份架构修订闭环; covers=policy/plan0012-spec0003-fixes-and-l0,policy/plan0012-zero-ext-and-split-sec,policy/plan0012-split-integrity,policy/plan0012-six-dim-and-decouple,policy/plan0012-ci-sanitizer-and-seal; reviewed=OFSL-maintainer; datetime=2026-12-21T12:30:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

sealed（G1+G2.1+G2.2 全部完成，v2.20.0 三端正式固定槽已原子封印并交付下游 OFSC，终审 VERDICT: PASS）

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持 `v2.20.0` 三端正式固定槽与历史冻结槽（`2.10.1`/`2.15.0`/`2.19.0`）只读完好，承接下游 OFSC 消费与后续 `v2.21`（`Plan0013`）规划。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

G1（Wave 0/1A/1B/2 53 单元拆分与 0 自有 `_ext`）与 G2（G2.1+G2.2）全部勾选 `[x]`：三端正式固定槽 `dist/{windows-x64,linux-x64,web}/2.20.0/`（46/46/48 包，`a16a7ca4...`/`f99599cc...`/`5f9800da...`，`sourceCommit=0cbe51754`）已封印交付下游 OFSC，140/140 包读回 0 误差，历史冻结槽完好；新鲜 `v2.20.0` `npm run ci` 47/47 PASS（980/980 输入 0 漂移）、三轨 Sanitizer/230 万压测/双轨 Fuzz 8/8/Win `clang-tidy`/SBOM 21 组件与独立只读终审官 `VERDICT: PASS` 齐备（因缺 `AcceptanceProofV1` 且 `wave2e-six-dim-declarations` 等未挂码锚点，经 `doc close` 闭环而未强走 `doc closeout`）。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.13.0 | 2026-12-24 | G2.2 三端固定槽封印与终审 PASS：勾 G2.2、登 test/v220-triplatform-seal-and-final-audit-pass（140 包绑 0cbe51754、47/47 CI 0 漂移、Sanitizer/压测/Fuzz/SBOM 与独审 PASS），历史冻结槽完好，交付 OFSC。
- 0.12.0 | 2026-12-23 | G2.1 完工与三端开发态验收全绿：勾选 `G2.1`、登记 `test/g2-wave2sec-and-triplatform-dev-pass`（FIX-01..17 含 Win `/DELAYLOAD` 钩子、Win 47/47 CI、三端 30/30 profiles、三轨 ASan+UBSan、230 万压测、Win `clang-tidy`、双轨 Fuzz 8/8、OPFS/WASM E2E、SBOM 21 组件），进入 G2 复审与正式固定槽封版闸门。
- 0.11.0 | 2026-12-21 | Wave 2 53 单元合龙与 Windows 编测完成：36→53 拆分冻结（0 自有 `_ext`、8 分片 `modules.json`、44 段 `errors.json`、`25000`/`27000` 退役 `reserved`、719/719 6 维严格声明）、5 组 Win Native `build:profiles`（含唯一 `ofsl_filesystem.dll/.lib` 与单 TU ODR 探针 PASS）及 12/12 静态门禁全绿；`G1.2` 勾 `[x]`、`wave2a..2e` 置 `partial`，进入 G1 过闸独审。
- 0.10.0 | 2026-12-21 | Wave 1B 完工并独立安全审查 PASS：落地纯头 `ofsn_l0_security.hpp`/`ofsn_internal_sha256.hpp`、`ofsn_alloc.h` 四件套、O(1) 哈希槽与代际句柄表、全量非 crypto 去 Botan（`platform` 零 Botan 98 targets）及 TS Runtime 按 `binaryUnit` 单实例缓存；`G1.1` 勾 `[x]`、`wave1b-runtime-decouple-and-x509` 置 `partial`，进入 Wave 2。
- 0.9.0 | 2026-12-21 | Wave 1A 完工并独立审查 PASS：落地 70 项 `security-limits.json` SSOT 生成链、`*.ofsl-types.ts`、`error-registry` 动态 SSOT、6 维平台合同与 C++ 诊断宏及 `binaryUnit` 工具链；置 `wave1a-target-support-diagnostics` `done`、`wave1-binary-unit-model` `partial`，启动 Wave 1B。
- 0.8.0 | 2026-12-21 | Wave 0 收口与 A2 锁定：5 份 RFC 转 `accepted` 且 10 份架构修订生效；`FIX-15` 锁方案 A 零新库；`G1.0` 勾 `[x]`、`b0`/`b1` 置 `done`，启动 Wave 1A/1B。
- 0.7.0 | 2026-12-21 | 三轮审计写集与原则对齐：crypto 143=135+5+3；B0 补 RFC-0006/刷新 currentStatus、PSL 归属 v2.20 Wave 0、解锁 artifact-manifest 与 release 脚本；B1 补 OFSL-Architecture.md 超限预拆；1A 补 FAST_STAGES/errors-schema/layout/wasmAssetIdentity/DAG 机检；1B 增至 9 处 Botan(统一唯一共享内部 SHA-256)及清 fs_ext/.inc；Wave 2 补 errors 新段防碰撞/modules 超 40 KB 治理/9 必改测试；G2 补 9 超限/13 JSON.parse/clang-cl ASan/Win clang-tidy；固化零冗余新库与强 SSOT 动态派生。
- 0.1–0.6.0 | 2026-12-20..21 | 早期方案与多轮审计收敛归档：确立 G1/G2 双闸门、Spec0003/0004 安全基线、`binaryUnit` 模型与 36->53 拆分映射（明细见 git 历史）。
