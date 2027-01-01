---
id: ofsl-tooling-plan-0052-v3-header-only-cpp-sdk-api-v2-and-native-closure
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: _tooling
version: "1.3.0"
datetime: "2027-01-02T02:02:00+08:00"
---

# title [OFSL v3.0.0 零异常零 STL Header-Only C++ SDK、API Catalog v2 与 59 原生包纯 C ABI 闭环实施方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

执行 `RFC-0064` 已批决策，分五个可独立验收批次完成 `@openfsn/package-config@2.0.0` 与 `package-api` v2 元数据内联、100% Header-Only 零 STL 零异常 `cpp_sdk` 重构、59 原生包纯 C ABI 交付与 7 网络包依赖闭包、`3.0.0` 升版与全量跨 CRT/无异常测试迁移，以及先 Windows 后 Linux/Web 的 `dist/*/3.0.0` 正式封版与 OFSC 消费说明输出。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 指向 `RFC-0064` 权威决策文档 |
| `overview` | 方案目的、背景、目标读者与只读保护边界 |
| `scope` | 五个交付批次的精确写集、接口与契约改造范围 |
| `implementationPlan` | 按五批次拆分的可独立验证实施复选步骤 |
| `timeline` | 五批次里程碑与可验收交付物 |
| `risks` | 零 STL 编解码漂移、跨 CRT 兼容性与冻结槽误改风险缓解 |
| `structuredRules` | 本方案强制执行的 `policy/*` 约束规则 |
| `featureList` | 五项核心 `feature/*` 交付锚点清单 |
| `acceptanceRecords` | 方案立项与各批次实测验收记录 |
| `currentStatus` | 当前阶段、目标与进度摘要 |
| `versionHistory` | 修订历史 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[RFC-0064 v3.0.0 零异常零 STL Header-Only C++ SDK 与 API Catalog v2 决策](../../rfc/RFC-0064-v3-header-only-zero-stl-cpp-sdk-and-api-v2.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

将 2026-12-30 批准的 [RFC-0064](../../rfc/RFC-0064-v3-header-only-zero-stl-cpp-sdk-and-api-v2.md) 拆解为五项带精确 `@aiep` 功能锚点的可独立验收批次：升级 `package-api` v2、重构 100% Header-Only 零 STL 零异常 C++ SDK、统一 59 原生包纯 C ABI 交付与网络闭包、完成 `3.0.0` 升版与跨 CRT/无异常全量测试迁移，并交付 `dist/{windows-x64,linux-x64,web}/3.0.0` 正式封版与 OFSC 消费指引。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`2.25.1` 原生交付遗留静态 `*_cpp_sdk_static.{lib,a}` 包装库与含 STL/异常的 C++ SDK 头文件，造成 Windows `/MT`/`/MD` 与编译器 STL ABI 耦合、`ofstd_canonical_json.h` 内部头泄漏、10 个网络包漏静态库、7 个网络包缺 `@openfsn/ofsl-network_capability` 依赖闭包，且 API 目录 v1 缺少完整 C ABI/资源/错误码/权限元数据。`RFC-0064` 已决定以 `3.0.0` 一次切净。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL Generator、CMake 原生构建与打包链路开发者、`@openfsn/package-config` 维护者、独立只读终审官及 OFSC 下游集成工程师。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

严格聚焦 `RFC-0064` 批准的五项交付面；C ABI `1.0.0` 保持二进制与符号零破坏，Web TS/WASM 公开接口与行为语义零破坏；不新增三方库、不改 `third_party/` 源码、不触碰 `packages/docs` Junction；`dist/{windows-x64,linux-x64,web}/2.25.1` 及全部历史冻结槽保持绝对只读。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### batch1PackageApiV2 [批次 1：Package API v2（`feature/package-api-v2`）]

- `packages/package-config/`：升版至 `2.0.0`，新增 `schema/package-api.v2.schema.json`，更新 `src/apiCatalog.ts`、`src/index.ts` 与 `dist/` 实现 v1/v2 双读校验兼容。
- `scripts/sdk/package-api-catalog.mjs`、`scripts/sdk/materialize-package-api.mjs`、`scripts/sdk/package-api-foundation.mjs`：生成器统一产出 v2，在 `docs/api/base.api.json` 及 `<= 32 KiB` 自动分片 `fragments/*.api.json` 内联 `cSymbol`、参数与 `utf8_json`/bytes/两阶段 buffer 编解码契约、`contextParameterIndex`、资源 `create`/`destroy` 配对、模块/全局错误码及权限 `requires.all`/`requires.select`。
- 配套测试：`tests/sdk/packageApiCatalog.test.mjs`、`tests/sdk/materializePackageApi.test.mjs`、`tests/sdk/packageApiCatalogPaths.test.mjs`。

### batch2HeaderOnlyCppSdk [批次 2：Header-Only 零 STL 零异常 C++ SDK（`feature/header-only-zero-stl-cpp-sdk`）]

- 新增共享底座头：`ofsn_cpp_sdk_base.hpp`（零 STL 视图/自有缓冲区/状态结果/RAII 句柄，严守 P6 `ofsn_alloc`/`ofsn_free`）与 `ofsn_cpp_json.hpp`（零 STL 零异常 UTF-8 JSON 编解码，彻底替代 `ofstd_canonical_json.h`）。
- 重构 Generator 模板与发射器：`generator/templates/cpp_sdk/{sdk.hpp.ejs,dto.hpp.ejs,sdk-owner.hpp.ejs,MatrixMain.cpp.ejs}`、移除 `sdk.cpp.ejs` 编译输出；更新 `scripts/generator/lib/{emit-context-sdk-model.mjs,emit-context-sdk-methods.mjs,emit-context-sdk-v2-*.mjs,emit-context-cpp-canonical-json.mjs,cpp-sdk-sharding.mjs}`，全公开接口声明 `noexcept`，彻底移除 `OFSLError` 及一切 STL 容器类型。

### batch3NativeClosure [批次 3：59 原生包纯 C ABI 交付与网络闭包（`feature/native-c-abi-packaging-closure`）]

- 构建与打包脚本：`cmake/ofsl-native-module.cmake`、`cmake/ofsl-native-plan.cmake`、`cmake/ofsl-network-native-targets.cmake`、`scripts/sdk/component-package-native.mjs`、`scripts/sdk/materialize-cmake-config.mjs`、`scripts/sdk/materialize-package-manifest.mjs`。
- 全面移除 `*_cpp_sdk_static.{lib,a}` 与 network embedded 静态分支，使 `OFSL::<unit>` 直连纯 C ABI 目标；修复 7 个网络原生包在 `openfsn.package.json` 与 CMake `find_dependency` 中对 `@openfsn/ofsl-network_capability`（`OFSLNetworkConfig.cmake`）的依赖闭包，并消除 `config`/`language` 等包的内部头泄漏。

### batch4VersionAndTests [批次 4：`3.0.0` 升版、文档同步与跨 CRT/无异常全量测试（`feature/version-3-0-0-and-test-migration`）]

- 升版与规范同步：`openfsn.package.json` 及受管包版本基线升至 `3.0.0`；同步 `docs/architecture/{SPEC-SDK.md,SPEC-CAPI.md,OFSL-Architecture.md,META-Acceptance.md}` 与相关开发指南。
- 测试与门禁迁移：迁移 `tests/generator/cpp*.test.mjs`、`tests/sdk/native*.test.mjs`、`tests/build/native*.test.mjs`、`tests/release/{versionSync,cmakeVersionReadback,independentPackageReadback}.test.mjs`；新增 59 包 C11 + C++20（GCC/Clang `-fno-exceptions` 与 MSVC `/EHs-c-`）头文件自包含、零 STL 扫描及 Windows `/MT`+`/MD` Debug/Release 跨 CRT 全量冒烟。

### batch5TriPlatformSeal [批次 5：三端构建、CI、`3.0.0` 封版与 OFSC 说明（`feature/v3-tri-platform-release-seal`）]

- 严格按「先 Windows 编译与测试全绿 → 再 Linux 与 Web 三端全量构建与完整 `npm run ci`」顺序推进。
- 产出 `dist/{windows-x64,linux-x64,web}/3.0.0/` 正式固定槽、完整 SHA-256 读回、`audit_report` 与 `artifact_manifest` 收据；经全新未参与实施的独立只读终审官签发 `VERDICT: PASS` 后，输出 OFSC 消费 `3.0.0` 与 API v2 的简明对接说明。

- 全端 Unified CMake 单树构建提速与正式打包解耦（`CMakeLists.txt`、`cmake/ofsl-module.cmake`、`scripts/native/build-module-native.mjs`、`scripts/wasm/build-module-wasm.mjs`、`scripts/sdk/{build-sdk,component-delivery,component-package-build,component-package-utils}.mjs`、`tests/build/{unifiedSingleTreeDelivery,nativeGeneratorPlan}.test.mjs`）：Native 将纯 `shared` 单元合并单树并启用 `--delivery-only`/`--skip-generate`/`OFSL_NATIVE_DELIVERY_SHARED_ONLY=ON`（含超长命令行 `-C ofsl-native-plan-cache.cmake` 预加载与防越权校验），对 `uri`/`regexp`/`process` 含静态闭包的物理库维持打包前最小独立构建以杜绝 `native-runtime.json` 跨构建碰撞与权限目录膨胀；Web 保持默认非 pthread 单树与 `filesystem_io --filesystem-opfs` 独立 `-pthread` 变体严格隔离，并以 `build-sdk --modules` 与 `packagedSignatures`（`profile`/`units`/`support` 严格一致性校验）实现单轮生成与同槽无重复打包。
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### step1PackageApiV2 [阶段 1：Package API v2 落地与校验]
- [x] 升级 `packages/package-config@2.0.0` 并新增 `package-api.v2.schema.json`，实现 v1/v2 双读校验与 `dist/` 重编。
- [x] 更新 `package-api-catalog.mjs` 与 `materialize-package-api.mjs`，统一输出 v2 与 `<= 32 KiB` 分片（内联 C ABI/资源/错误码/权限）。
- [x] 通过 `packageApiCatalog`、`materializePackageApi` 与 `packageApiV2Contract` 双读与负向校验。

### step2HeaderOnlyCppSdk [阶段 2：零 STL 零异常 Header-Only C++ SDK 重构]
- [x] 交付 `ofsn_cpp_sdk_base.hpp` 与 `ofsn_cpp_json.hpp`（零 STL、全 `noexcept`、严格 P6 `ofsn_alloc`/`ofsn_free`）。
- [x] 重构 `generator/templates/cpp_sdk/*` 与发射链，废除 `OFSLError`、旧 STL 容器与 `sdk.cpp.ejs`。
- [x] 通过 `check:generator`、`check:generator-template-contracts` 及零 STL/零异常单测。

### step3NativeClosure [阶段 3：59 原生包纯 C ABI 交付与依赖闭包]
- [x] 移除全部 `*_cpp_sdk_static` 与 network embedded 分支，`OFSL::<unit>` 直连纯 C ABI 动态/导入库。
- [x] 闭合 7 网络包对 `@openfsn/ofsl-network_capability`（`OFSLNetworkConfig.cmake`）依赖，清零 `config`/`language` 内部头泄漏。
- [x] 通过原生 CMake 与网络包消费定向门禁。

### step4VersionAndTests [阶段 4：升版 `3.0.0` 与全量跨 CRT/无异常冒烟]
- [x] 升版 `3.0.0`（C ABI `1.0.0` 与 Web 零破坏、`2.25.1` 冻结槽只读），同步架构规范与仓内测试。
- [x] Windows 59 原生包通过 C11 + C++20 `/EHs-c-`、零 STL 扫描及 `/MT`/`/MD`/`/MTd`/`/MDd` 四 CRT 冒烟。

### step5TriPlatformSeal [阶段 5：三端全量验证、`3.0.0` 封版与独立终审]
- [x] 完成初轮 Win/Linux WSL（59 包 `-fno-exceptions`）与 Web（61 包纯净三槽）`dev-3.0.0` 验收、OFSC 消费说明 `0002` 输出及终审 P0-1/P0-2/P1-1/P2-1/P2-2/P2-5 源码与文档修复落盘。
- [x] 完成全端 Unified CMake 单树构建提速与正式交付打包解耦（含 `--delivery-only`/`--skip-generate`/`OFSL_NATIVE_DELIVERY_SHARED_ONLY`、`uri`/`regexp`/`process` 精确权限目录零膨胀与 `packagedSignatures` 冲突防线）及单测/Windows 双子集回归实测。
- [ ] 完成 P1-2 三端 `dev-3.0.0` 统一刷新落盘与全量复验、独立只读终审复核（`VERDICT: PASS`）、本地提交与 `dist/{windows-x64,linux-x64,web}/3.0.0/` 正式固定槽封印及 SHA-256 读回。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| 阶段 1 | `package-api` v2 与 `package-config@2.0.0` | Batch 1 | `package-api.v2.schema.json`、双读校验器、v2 API 目录与分片生成器 |
| 阶段 2 | Header-Only 零 STL 零异常 `cpp_sdk` | Batch 2 | `ofsn_cpp_sdk_base.hpp`、`ofsn_cpp_json.hpp`、重构后的 Generator 模板与发射器 |
| 阶段 3 | 59 原生包纯 C ABI 与网络依赖闭包 | Batch 3 | 去 `*_cpp_sdk_static` 的 CMake/打包链、7 网络包依赖闭包、零内部头泄漏 |
| 阶段 4 | `3.0.0` 升版与 Windows 跨 CRT 全量验证 | Batch 4 | `3.0.0` 版本与规范同步、迁移测试集、59 包 C11+C++20 `/EHs-c-` + `/MT`/`/MD` 冒烟 |
| 阶段 5 | 三端全量 CI、`3.0.0` 封版与 OFSC 对接 | Batch 5 | `dist/{windows-x64,linux-x64,web}/3.0.0/` 收据、全量 CI、独立终审与 OFSC 消费说明 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

1. **零 STL JSON 编解码与 Core/WASM 语义偏差（P5 回归）**：自研轻量 `ofsn_cpp_json.hpp` 处理转义、空值或深层嵌套时若与 `ofstd_canonical_json` 行为不一致将破坏 P5 同向量一致性。缓解：以全仓现有 C++/TS 向量与边界用例执行交叉比对，并覆盖嵌套结构与窄整型回归。
2. **隐式 STL 头文件或内部头残留**：重构模板或共享头时可能误包含 `<string>`/`<vector>`/`ofstd_canonical_json.h`。缓解：在 Windows `/EHs-c-` 与 Linux `-fno-exceptions` 下对全部 59 包逐一执行独立预处理与无异常编译门禁。
3. **Windows 跨 CRT（`/MT`/`/MD` Debug/Release）堆跨越崩溃**：若某处绕过 `ofsn_alloc`/`ofsn_free` 直接 `new`/`delete` 跨 DLL 释放将触发堆损坏。缓解：静态门禁强制校验 P6 分配器闭环，并用 `/MT`/`/MD` 与 Debug/Release 四象限跨 CRT 冒烟实测 59 包。
4. **误改 `2.25.1` 冻结槽或破坏 `package-api` v1 既有消费者**：缓解：`@openfsn/package-config@2.0.0` 保留 v1/v2 双读单测；所有 `3.0.0` 构建与交付严格隔离至 `dist/*/3.0.0/`，发布前核验 `2.25.1` 只读零变更。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/plan0052-package-api-v2-compat-and-cabi-inline: 升级@openfsn/package-config至2.0.0并落地package-api.v2.schema.json，读取校验器必须双读兼容v1/v2且生成器统一输出v2与<=32 KiB自动分片，完整内联cSymbol、参数编解码契约、contextParameterIndex、资源create/destroy、错误码与权限声明; bind=feature/package-api-v2
- policy/plan0052-zero-stl-noexcept-header-only-cpp-sdk: 全部cpp_sdk头文件必须100% Header-Only、零STL容器、零异常(全noexcept)且移除OFSLError与旧STL头不留兼容层，内存严格经P6 ofsn_alloc/ofsn_free并基于ofsn_cpp_sdk_base.hpp与ofsn_cpp_json.hpp通过MSVC /EHs-c-与GCC/Clang -fno-exceptions编译; bind=feature/header-only-zero-stl-cpp-sdk
- policy/plan0052-native-c-abi-only-and-network-closure: 移除全部*_cpp_sdk_static与network embedded分支使59原生包统一纯C ABI动态/导入库边界且OFSL::<unit>直连纯C ABI目标，闭合7网络包对@openfsn/ofsl-network_capability的openfsn.package.json与CMake find_dependency依赖并消除config/language等包内部头泄漏; bind=feature/native-c-abi-packaging-closure
- policy/plan0052-v3-cutover-and-cross-crt-smoke: 升版至3.0.0时保持C ABI 1.0.0与Web TS/WASM零破坏且dist/*/2.25.1冻结槽只读，必须先在Windows通过全部59包C11+C++20 /EHs-c-+Win /MT与/MD跨CRT全量冒烟及规范测试迁移后再推进Linux与Web全量构建; bind=feature/version-3-0-0-and-test-migration
- policy/plan0052-tri-platform-seal-and-independent-audit: 在Windows全绿后完成Linux(-fno-exceptions+ASan/UBSan)与Web三端全量构建和完整npm run ci，封印dist/{windows-x64,linux-x64,web}/3.0.0/收据并获全新独立只读终审VERDICT PASS，输出OFSC消费说明后方可收口; bind=feature/v3-tri-platform-release-seal

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/package-api-v2: partial: 升级package-config@2.0.0与v2 schema(双读v1/v2)，补齐async operationSymbols(P0-2)与ofsn_status.h归属(P2-2)，待刷新dev-3.0.0与封版; type=code; files=packages/package-config/src/apiCatalog.ts,scripts/sdk/package-api-catalog.mjs; tests=tests/sdk/packageApiCatalog.test.mjs,tests/sdk/packageApiV2Contract.test.mjs; owner=OFSL-engineer
- feature/header-only-zero-stl-cpp-sdk: partial: 交付ofsn_cpp_sdk_base.hpp与ofsn_cpp_json.hpp(含P0-1 CallbackOwner与P1-1空载荷探测修复)及零STL零异常重构，待刷新dev-3.0.0与封版; type=code; files=cpp/runtime/ofsn_cpp_sdk_base.hpp,generator/templates/cpp_sdk/sdk.hpp.ejs; tests=tests/runtime/ofsnCppSdkBase.test.mjs,tests/generator/cppSdkErrorContract.test.mjs; owner=OFSL-engineer
- feature/native-c-abi-packaging-closure: partial: 移除*_cpp_sdk_static统一59原生包纯C ABI 1.0.0，闭合7网络包依赖与零内部头泄漏(含P2-1示例修正)，待刷新dev-3.0.0与封版; type=code; files=cmake/ofsl-native-module.cmake,scripts/sdk/component-package-native.mjs; tests=tests/sdk/nativeCmakePackageConsumer.test.mjs,tests/sdk/network-composition-package.test.mjs; owner=OFSL-engineer
- feature/version-3-0-0-and-test-migration: partial: 升版3.0.0(保C ABI 1.0.0/Web/2.25.1冻结槽)，同步规范测试与API硬门禁并通过初轮59包冒烟；待三端刷新后复验与封版; type=code; files=openfsn.package.json,docs/architecture/SPEC-SDK.md,scripts/quality/verify-v3-native-packages.mjs; tests=tests/release/versionSync.test.mjs,tests/release/v3NativeNoExceptionSmoke.test.mjs; owner=OFSL-engineer
- feature/v3-tri-platform-release-seal: partial: 完成0002/RFC-0064/Plan0052受管文档同步(P0-2/P2-1/P2-2/P2-5)，正待P1-2三端dev-3.0.0刷新、全量复验、终审PASS、提交与dist/*/3.0.0封印; type=code; files=scripts/ci/ofsl-ci.mjs,docs/_tooling/universal/0002-ofsc-v3-c-abi-consumer-guide.md; tests=tests/release/independentPackageReadback.test.mjs,tests/release/outputLayoutReadback.test.mjs; owner=OFSL-engineer

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/plan0052-p0-p1-p2-remediation: pending: 已落盘P0-1(CallbackOwner)、P0-2(async operationSymbols与0002同步)、P1-1(runTwoPhase空载荷)、P2-1(0002 OFSLOfstd)、P2-2(ofsn_status.h)与P2-5(状态对齐)；P1-2三端dev-3.0.0刷新、复验、终审PASS与3.0.0封印待执行; covers=policy/plan0052-package-api-v2-compat-and-cabi-inline,policy/plan0052-zero-stl-noexcept-header-only-cpp-sdk,policy/plan0052-native-c-abi-only-and-network-closure,policy/plan0052-v3-cutover-and-cross-crt-smoke,policy/plan0052-tri-platform-seal-and-independent-audit; reviewed=OFSL-engineer; datetime=2027-01-01T12:30:00+08:00
- test/plan0052-batch1-4-and-dev-triplatform-pass: pass: Batch 1–4（package-api v2 双读与内联、零 STL/零异常 Header-Only C++ SDK、59 原生包纯 C ABI 1.0.0 与 7 网络包闭包、3.0.0 升版与测试迁移）实测全绿；Win/Linux WSL/Web dev-3.0.0 全通且 2.25.1 冻结槽只读，已产出 OFSC 消费说明 0002-ofsc-v3-c-abi-consumer-guide.md，待独立终审与 dist/*/3.0.0 封印; tests=tests/sdk/packageApiCatalog.test.mjs,tests/sdk/packageApiV2Contract.test.mjs,tests/runtime/ofsnCppSdkBase.test.mjs,tests/generator/cppSdkErrorContract.test.mjs,tests/sdk/nativeCmakePackageConsumer.test.mjs,tests/sdk/network-composition-package.test.mjs,tests/release/versionSync.test.mjs,tests/release/v3NativeNoExceptionSmoke.test.mjs; covers=policy/plan0052-package-api-v2-compat-and-cabi-inline,policy/plan0052-zero-stl-noexcept-header-only-cpp-sdk,policy/plan0052-native-c-abi-only-and-network-closure,policy/plan0052-v3-cutover-and-cross-crt-smoke; reviewed=OFSL-engineer; datetime=2026-12-31T12:45:00+08:00
- test/plan0052-init-pending: pending: 已完成Plan0052受管立项与五批次功能锚点定义，待按序实施package-api v2、零STL零异常Header-Only C++ SDK、59原生包纯C ABI与网络闭包、3.0.0升版与跨CRT/无异常冒烟及先Win后Linux/Web三端封版与独立终审; covers=policy/plan0052-package-api-v2-compat-and-cabi-inline,policy/plan0052-zero-stl-noexcept-header-only-cpp-sdk,policy/plan0052-native-c-abi-only-and-network-closure,policy/plan0052-v3-cutover-and-cross-crt-smoke,policy/plan0052-tri-platform-seal-and-independent-audit; reviewed=OFSL-engineer; datetime=2026-12-30T23:35:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active（1.3.0：5 项 feature/* 统一保持 partial；Batch 1–4 代码实现、终审 P0–P2 修复与全端 Unified CMake 单树构建提速改造及 Windows 双子集回归均已落盘，正待 P1-2 三端 dev-3.0.0 刷新落盘、全量复验与独立终审复核 PASS 后执行本地提交与 dist/*/3.0.0 正式封印）

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

完成 P1-2 三端 dev-3.0.0（Win/Linux WSL/Web）统一刷新物化与全量复测，移交独立只读终审官复核签发 VERDICT: PASS 后执行本地提交与 dist/{windows-x64,linux-x64,web}/3.0.0/ 正式固定槽封印。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

5 项 feature/* 统一处于 partial（未交付终审封版，禁止宣称 done）：Batch 1–4 核心实现、独立终审指出的 P0–P2 修复，以及本次全端 Unified CMake 单树构建提速与正式交付打包解耦改造（含 --delivery-only/--skip-generate、OFSL_NATIVE_DELIVERY_SHARED_ONLY=ON、uri/regexp/process 独立静态防碰撞、collections→memory_buffer 与 binaryUnit 闭包、packagedSignatures 冲突防线及 Windows 五域双子集回归实测）均已落盘并同步（2.25.1 与 3.0.0 历史槽及 third_party 零修改）。尚待 P1-2 三端 dev-3.0.0 按最新修复统一刷新落盘、全量复验、独立终审复核 PASS、本地提交与 dist/*/3.0.0/ 正式封印。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3.0 | 2027-01-02 | 补充全端 Unified CMake 单树构建提速与正式打包解耦（`--delivery-only`、`--skip-generate`、`OFSL_NATIVE_DELIVERY_SHARED_ONLY`、`packagedSignatures` 校验与静态库精确目录防膨胀）实现范围、单元测试及 Windows 五域跨子集回归实测记录。
- 1.2.0 | 2027-01-01 | 对齐 `currentStatus` 与五项 `featureList`（统一保持 `partial`），明确区分 Batch 1–4 代码实现及终审 P0-1/P0-2/P1-1/P2-1/P2-2/P2-5 修复与待执行的 P1-2 三端 `dev-3.0.0` 统一刷新落盘、全量复验、独立终审复核 PASS、本地提交及 `dist/*/3.0.0` 正式封印；在 `acceptanceRecords` 补充 P0/P1/P2 专项修复与复验追踪条目。
- 1.1.0 | 2026-12-31 | 补齐五项 `feature/*` 的 `owner=OFSL-engineer` 可执行映射，同步 Batch 1–4 完成状态与 Win/Linux/Web `dev-3.0.0` 全绿实测证据，`feature/v3-tri-platform-release-seal` 保持 `partial` 待终审与 `3.0.0` 封印，新增 OFSC 消费说明 `0002-ofsc-v3-c-abi-consumer-guide.md`。
- 1.0.0 | 2026-12-30 | 依据 `RFC-0064` 正式立项（`status: active`），定义 `feature/package-api-v2`、`feature/header-only-zero-stl-cpp-sdk`、`feature/native-c-abi-packaging-closure`、`feature/version-3-0-0-and-test-migration`、`feature/v3-tri-platform-release-seal` 五批次写集、约束与验收路径。
