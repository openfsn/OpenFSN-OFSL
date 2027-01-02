---
id: ofsl-rfc-0064-v3-header-only-zero-stl-cpp-sdk-and-api-v2
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: _tooling
version: "1.2.0"
datetime: "2027-01-02T06:45:00+08:00"
rfc: "0064"
title: v3-header-only-zero-stl-cpp-sdk-and-api-v2
created: "2026-12-30"
owners: OpenFSN
approvers: "OFSL-maintainer"
triggers: sdk_public_surface, schema_evolution, native_delivery, release_versioning
related_prs: none
supersedes: none
superseded_by: none
---

# title [RFC-0064 v3.0.0 零异常零 STL Header-Only C++ SDK、纯 C ABI 原生交付与 API Catalog v2 决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

锁定 2026-12-30 维护者批准的 `3.0.0` 公开包面架构重构裁决：一次性废除全部 `*_cpp_sdk_static.{lib,a}` 静态包装库、`OFSLError` 异常类及公开 C++ SDK 签名中的 STL 容器，保留 `cpp_sdk` active target 并全面重构为 100% Header-Only、零 STL、零异常（全 `noexcept`）纯 C ABI 包装；全部 59 个原生包以纯 C ABI 动态/导入库为唯一二进制边界并闭合 7 个网络原生包依赖与零内部头泄漏；升级 `@openfsn/package-config` 至 `2.0.0` 与 `package-api` Schema 至 v2 以内联完整 C ABI 元数据；产品版本升至 `3.0.0`（C ABI `1.0.0` 与 Web TS/WASM 公开接口零破坏），严格保护 `dist/*/2.25.1` 及历史冻结槽只读。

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
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |
| `featureList` | 关联功能 |
| `acceptanceRecords` | 验收记录 |
| `references` | 参考文档 |
| `appendix` | 附录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL 项目架构](../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

为 OFSL `3.0.0`（实施方案见 [Plan0052](../_tooling/plan/0052-v3-header-only-cpp-sdk-api-v2-and-native-closure-plan.md)）正式固化 2026-12-30 维护者批准的五项核心决策：将 C++ SDK 彻底重构为 100% Header-Only、零 STL、零异常封装并移除旧静态包装库；统一 59 个原生包为纯 C ABI 二进制边界并修复网络包依赖闭包与内部头泄漏；升级 `@openfsn/package-config@2.0.0` 与 `package-api` Schema v2 以在 API 目录内联完整 C ABI/资源/错误码/权限契约；按公开包面 Major Cutover 升版至 `3.0.0` 并严格保护冻结槽只读。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`2.25.1` 及此前版本在原生交付中同时提供纯 C ABI 动态库与 `*_cpp_sdk_static.{lib,a}` 静态包装库，且 C++ SDK 头文件暴露 `std::string`/`std::vector`/`std::map`/`std::optional`/`std::variant`/`std::shared_ptr`/`std::function` 与 `OFSLError : std::runtime_error`。该形态带来四类长期工程隐患：① 静态 C++ 包装库强耦合 Windows `/MT`/`/MD`、Debug/Release CRT 及编译器 STL ABI，导致下游消费方与 OFSC 跨编译器集成受阻；② `ofstd_canonical_json.h` 等内部头泄漏至公开 SDK 头文件且 10 个网络原生包出现漏静态库与 7 个网络包缺少 `@openfsn/ofsl-network_capability` 依赖闭包；③ 下游编译器与工具链无法仅凭 `docs/api/base.api.json` v1 直接获取完整 C ABI 符号、编解码与资源生命周期元数据；④ 异常与 STL 依赖阻断 `-fno-exceptions`/`/EHs-c-` 嵌入式与系统级消费者。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 架构维护者、Generator 与原生打包链路开发者、`@openfsn/package-config` 维护者、OFSC 下游编译器/工具链消费者及独立只读审查官。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 `cpp_sdk` active target 重构、Generator 模板与发射器、`ofsn_cpp_sdk_base.hpp`/`ofsn_cpp_json.hpp` 共享底座头、59 个原生包 CMake 目标与依赖闭包修复、`@openfsn/package-config@2.0.0` 与 `package-api.v2.schema.json`、产品升版 `3.0.0` 及三端正式封版边界。不改变 C ABI `1.0.0` 公开符号与二进制兼容性（P3 零破坏），不改变 Web TS/WASM 公开接口与运行时行为语义，不新增任何三方开源库，不修改 `third_party/` 源码，亦不覆写 `dist/{windows-x64,linux-x64,web}/2.25.1` 及历史冻结槽。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

批准 OFSL `3.0.0` 零异常零 STL Header-Only C++ SDK、纯 C ABI 原生交付闭包与 `package-api` v2 裁决，放行 `Plan0052` 实施（细节见附录 A–B）：

1. **废除静态包装库与旧 STL/异常表面**：一次性废除全部 `*_cpp_sdk_static.{lib,a}` 静态包装库、`OFSLError : std::runtime_error` 及公开签名中的全部 STL 容器（`std::string`/`std::vector`/`std::map`/`std::optional`/`std::variant`/`std::shared_ptr`/`std::function`/`std::runtime_error`），彻底移除旧 STL `.hpp` 与 `sdk.cpp.ejs` 编译产物，不留兼容层、alias 或 fallback。
2. **重构 `cpp_sdk` 为 100% Header-Only 零 STL 零异常封装**：保留 `cpp_sdk` active target 与 `openfsn::<namespace>::<Class>` OOP/RAII 用法，全面重构为 100% Header-Only、零 STL、零异常（全 `noexcept`，兼容 MSVC `/EHs-c-` 与 GCC/Clang `-fno-exceptions`）；内存严格走 `ofsn_alloc`/`ofsn_free`（P6）并直调纯 C ABI `1.0.0`（P3）。提供共享底座头 `ofsn_cpp_sdk_base.hpp` + `ofsn_cpp_json.hpp`，彻底消除 `ofstd_canonical_json.h` 内部头泄漏与 10 个网络包漏静态库问题。
3. **59 原生包统一纯 C ABI 边界与网络闭包**：全部 59 个原生包以纯 C ABI 动态/导入库为唯一二进制边界，`OFSL::<unit>` 直连纯 C ABI 目标，彻底解除 Windows `/MT`/`/MD` Debug/Release 与编译器/STL ABI 耦合；闭合 7 个网络原生包对 `@openfsn/ofsl-network_capability`（`OFSLNetworkConfig.cmake`）的 `openfsn.package.json` 与 CMake `find_dependency` 依赖闭包。
4. **升级 `@openfsn/package-config@2.0.0` 与 `package-api` v2**：新增 `package-api.v2.schema.json`（双读兼容 v1/v2，生成器统一产出 v2），在 `docs/api/base.api.json` 及 `<= 32 KiB` 自动分片 `fragments/*.api.json` 内联完整 `cSymbol`、参数与 `utf8_json`/bytes/两阶段 buffer 契约、`contextParameterIndex`、资源 `create`/`destroy` 配对、模块/全局错误码及权限 `requires.all`/`select`。
5. **升版 `3.0.0` 与冻结槽只读保护**：按公开包面 Major Cutover 升至 **`3.0.0`**（C ABI `1.0.0` 与 Web TS/WASM 公开接口及行为语义零破坏）；严禁覆写 `dist/{windows-x64,linux-x64,web}/2.25.1` 及历史冻结槽。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 方案 A：废除 `*_cpp_sdk_static` 与旧 STL/异常头 + 重构为 100% Header-Only 零 STL 零异常 `cpp_sdk` + 纯 C ABI 59 包闭包 + `package-api` v2 + 升版 `3.0.0` | 是 | 彻底根除 CRT/STL ABI 耦合与内部头泄漏；保留 C++ OOP/RAII 易用性并支持 `-fno-exceptions`/`/EHs-c-`；让 OFSC 与外部工具从 API v2 直读完整 C ABI 契约；C ABI 1.0.0 与 Web 零破坏 | C++ SDK 调用方需一次性迁移至新零 STL 零异常头，Generator 与测试集需整体重构并推进 Major 升版 | 2026-12-30 维护者已明确拍板批准，最彻底满足跨平台、零耦合与可机读元数据目标 |
| 方案 B：保留 `*_cpp_sdk_static` 与旧 STL/异常 `.hpp`，仅修补 10 个网络包漏静态库与 7 包网络依赖 | 否 | 既有 C++ 测试与调用代码短期改动量小 | 无法解除 Windows `/MT`/`/MD` Debug/Release 与编译器 STL ABI 耦合，无法支持无异常环境，且持续承担 59 套静态包装编译与分发成本 | 治标不治本，无法支撑跨编译器原生消费与 OFSC 统一接入，拒绝 |
| 方案 C：直接退役 `cpp_sdk` active target 仅保留纯 C 头，或双轨并行保留旧 STL `.hpp` 兼容层 | 否 | 退役可减少模板维护；并行兼容可延缓调用方迁移 | 仅留纯 C 丧失 C++ RAII 与面向对象易用性；保留旧 STL 兼容层违背「不留废弃接口与兼容层」工程原则并放大维护与 ABI 风险 | 同时违背易用性目标与单轨无兼容层红线，拒绝 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

原生 C++ 消费者（含 OFSC 与独立 CMake 工程）可在 MSVC `/MT`/`/MD`、Debug/Release、`/EHs-c-` 及 GCC/Clang `-fno-exceptions` 任意编译组合下直接复用同一份 `3.0.0` 纯 C ABI 二进制包与 Header-Only `cpp_sdk`，零 CRT/STL ABI 冲突；59 个原生包构建体积与 CMake 目标拓扑显著简化，彻底消除内部头泄漏与网络包依赖断链；`docs/api/base.api.json` v2 成为机器可读的单一 C ABI/资源/错误码/权限元数据真源，降低下游绑定与编译器对接成本。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

Generator 全部 `cpp_sdk` 模板、发射辅助模块与仓内既有 C++ SDK 测试需同步迁移至零 STL 零异常接口；`ofsn_cpp_json.hpp` 零 STL 编解码器若边界处理不严谨，可能与 Core/WASM 在嵌套对象、转义或大整型上产生 P5 语义漂移；`@openfsn/package-config@2.0.0` 升级若破坏历史 v1 目录读取，会影响既有校验脚本与读回测试；跨 CRT 组合（`/MT`/`/MD` + Debug/Release）及 59 包头文件自包含若缺自动化实测，易遗留隐式 STL 头文件引入或符号缺失。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

在 `Plan0052` 中按 5 个可独立验收批次推进：`@openfsn/package-config@2.0.0` 强制提供 v1/v2 双读单测与 Schema 负向测试；`ofsn_cpp_sdk_base.hpp` 与 `ofsn_cpp_json.hpp` 严守 P6 `ofsn_alloc`/`ofsn_free` 并在 Windows/Linux 下以 `-fno-exceptions`/`/EHs-c-` 与 C++20 严格模式覆盖全量 59 包头文件自包含与零 STL 静态扫描；补齐 59 包 C11 + C++20 零异常 + Windows `/MT`/`/MD` 跨 CRT 全量冒烟及 P5 同向量比对；执行「先 Windows 编译验收，再 Linux 与 Web 三端全量构建与 CI」顺序，并经全新独立只读审查官复核通过后方可封印 `dist/*/3.0.0`。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc0064-header-only-zero-stl-noexcept-cpp-sdk: 保留cpp_sdk active target并重构为100% Header-Only零STL零异常(全noexcept)纯C ABI包装，一次性废除全部*_cpp_sdk_static.{lib,a}、OFSLError异常类与旧STL .hpp且不留兼容层/alias/fallback，提供ofsn_cpp_sdk_base.hpp与ofsn_cpp_json.hpp并严守P6 ofsn_alloc/ofsn_free与MSVC /EHs-c-、GCC/Clang -fno-exceptions兼容; bind=feature/rfc0064-header-only-cpp-sdk-core
- policy/rfc0064-native-c-abi-59-packages-closure: 全部59个原生包以纯C ABI动态/导入库为唯一二进制边界，OFSL::<unit>直连纯C ABI目标，移除全部*_cpp_sdk_static与network embedded静态分支，闭合7个网络原生包对@openfsn/ofsl-network_capability(OFSLNetworkConfig.cmake)的openfsn.package.json与CMake find_dependency依赖闭包，消除ofstd_canonical_json.h等内部头泄漏; bind=feature/rfc0064-native-c-abi-delivery-closure
- policy/rfc0064-package-api-v2-inline-cabi-metadata: 升级@openfsn/package-config至2.0.0并落地package-api.v2.schema.json(双读兼容v1/v2，生成器统一产出v2)，在docs/api/base.api.json及<=32 KiB自动分片fragments/*.api.json内联完整cSymbol、参数与utf8_json/bytes/两阶段buffer编解码契约、contextParameterIndex、资源create/destroy配对、模块/全局错误码与权限requires.all/select; bind=feature/rfc0064-package-api-v2-schema
- policy/rfc0064-v3-cutover-and-frozen-slot-protection: 产品版本升至3.0.0，保持C ABI 1.0.0与Web TS/WASM公开接口及语义零破坏，严禁覆写dist/{windows-x64,linux-x64,web}/2.25.1及历史冻结槽，完成59包C11+C++20零异常+Win /MT与/MD跨CRT全量冒烟、先Win后Linux/Web三端全量CI、dist/*/3.0.0封版与独立只读终审; bind=feature/rfc0064-v3-cutover-and-tri-platform-seal

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted（1.2.0：Win/Linux/Web 三端 dist/*/3.0.0 本地正式交付槽［stage: release, status: local-component-delivery］均已封印并通过全部门禁验收，已就绪供 OFSC 消费；仅 RG-Public 公开发布、git push 及后续 CloseoutReceiptV1 补登保持 pending）

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持 dist/{windows-x64,linux-x64,web}/3.0.0/ 本地正式交付槽及 2.25.1 历史冻结槽只读完好，支撑 OFSC 下游消费（0002-ofsc-v3-c-abi-consumer-guide.md）；等待用户单独授权后执行 RG-Public 公开发布、git push 及后续 CloseoutReceiptV1 补登。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

维护者已于 2026-12-30 批准生效 RFC-0064，实施方案见 Plan0052（1.4.2）。截至 2027-01-02，核心实施、独立终审与 Win/Linux/Web 三端 dist/{windows-x64,linux-x64,web}/3.0.0/ 本地正式交付槽（stage: release, status: local-component-delivery）均已封印并通过全部门禁验收（含 Unified CMake 单树提速：Win 59 包 v3NativeNoExceptionSmoke 4/4 PASS / 7/7 槽 0 错；Linux 59 包 4 次 configure / verify-v3-native-packages 3 门禁 0 错 / 8/8 槽 0 错；Web 61 包 17m40s 提速 ~6x / 60/60 purity / 84/84 .wasm / 59/59 API v2 / 8/8 槽 0 错），2.25.1 历史冻结槽全程字节未动、保持绝对只读，已就绪供 OFSC 消费。4 项关联功能保持 partial（待补登 CloseoutReceiptV1 后转 done），仅 RG-Public 公开发布、git push 与后续 CloseoutReceiptV1 补登仍 pending。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.2.0 | 2027-01-02 | 同步 Plan0052（1.4.1）三端封印进展：更新 `currentStatus`、`featureList` 描述与 `acceptanceRecords`（新增 `test/rfc0064-tri-platform-local-seal`），确认 Win/Linux/Web `dist/*/3.0.0/` 本地正式交付槽已封印通过全量验收且 `2.25.1` 只读完好，仅 `RG-Public`、`git push` 与后续 `CloseoutReceiptV1` 补登保持 `pending`。
- 1.1.0 | 2027-01-01 | 同步真实进展（P2-5）：更新 `currentStatus` 与 `featureList`（4 项关联功能由 `pending` 同步为 `partial`），如实反映核心代码/测试与终审 P0-1/P0-2/P1-1/P2-1/P2-2 修复已落地，并明确待刷新三端 `dev-3.0.0`、独立终审复核 PASS、本地提交及 `dist/*/3.0.0` 正式封印项。
- 1.0.0 | 2026-12-30 | 正式生效（`status: accepted`，依据 2026-12-30 维护者批准）：废除 `*_cpp_sdk_static` 与旧 STL/异常 C++ SDK，重构 `cpp_sdk` 为 100% Header-Only 零 STL 零异常纯 C ABI 封装，统一 59 原生包纯 C ABI 边界并闭合 7 网络包依赖，升级 `@openfsn/package-config@2.0.0` 与 `package-api` v2，升版 `3.0.0` 并保护 `2.25.1` 及历史冻结槽只读。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc0064-package-api-v2-schema: partial: 核心实现、独立终审与三端3.0.0正式槽全量验收已通过(package-config@2.0.0/v2/operationSymbols/ofsn_status.h)，详见Plan0052(待CloseoutReceiptV1/RG-Public); type=code; files=packages/package-config/package.json,packages/package-config/src/apiCatalog.ts,scripts/sdk/package-api-catalog.mjs,scripts/sdk/materialize-package-api.mjs; tests=tests/sdk/packageApiCatalog.test.mjs,tests/sdk/materializePackageApi.test.mjs,tests/sdk/packageApiV2Contract.test.mjs
- feature/rfc0064-header-only-cpp-sdk-core: partial: 核心实现、独立终审与三端3.0.0正式槽全量验收已通过(ofsn_cpp_sdk_base.hpp与ofsn_cpp_json.hpp零STL零异常及P0-1/P1-1修复)，详见Plan0052(待CloseoutReceiptV1/RG-Public); type=code; files=generator/templates/cpp_sdk/sdk.hpp.ejs,generator/templates/cpp_sdk/dto.hpp.ejs,generator/templates/cpp_sdk/sdk-owner.hpp.ejs,scripts/generator/lib/emit-context-sdk-model.mjs; tests=tests/generator/cppSdkHeaderSelfContainment.test.mjs,tests/generator/cppSdkErrorContract.test.mjs,tests/runtime/ofsnCppSdkBase.test.mjs
- feature/rfc0064-native-c-abi-delivery-closure: partial: 核心实现、独立终审与三端3.0.0正式槽全量验收已通过(废除*_cpp_sdk_static、59原生包纯C ABI 1.0.0、7网络包闭包与零内部头泄漏)，详见Plan0052(待CloseoutReceiptV1/RG-Public); type=code; files=cmake/ofsl-native-module.cmake,cmake/ofsl-network-native-targets.cmake,scripts/sdk/component-package-native.mjs,scripts/sdk/materialize-cmake-config.mjs; tests=tests/sdk/nativeCmakePackageConsumer.test.mjs,tests/sdk/nativeStaticDependencies.test.mjs,tests/build/network-native-build-wiring.test.mjs
- feature/rfc0064-v3-cutover-and-tri-platform-seal: partial: 核心实现、独立终审与三端3.0.0正式槽全量验收已通过(Win 4/4 PASS、Linux 3门禁0错、Web 61包全绿、2.25.1只读)，详见Plan0052(待CloseoutReceiptV1/RG-Public); type=code; files=openfsn.package.json,docs/architecture/SPEC-SDK.md,docs/architecture/SPEC-CAPI.md,scripts/ci/ofsl-ci.mjs; tests=tests/release/versionSync.test.mjs,tests/release/independentPackageReadback.test.mjs,tests/release/v3NativeNoExceptionSmoke.test.mjs

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0064-tri-platform-local-seal: pass: 完成Win(59包6d6c41a3/v300-win-final,4/4 PASS)/Linux(59包d36f2a44/v300-linux-final,Unified 4x configure,3门禁0错)/Web(61包6109167b/v300-web-final,17m40s ~6x,60/60 purity,84 wasm,59 API v2)三端dist/*/3.0.0本地正式槽封印与全量验收，2.25.1冻结槽只读完好，已就绪供OFSC消费（RG-Public/git push与CloseoutReceiptV1待授权或补登）; covers=policy/rfc0064-header-only-zero-stl-noexcept-cpp-sdk,policy/rfc0064-native-c-abi-59-packages-closure,policy/rfc0064-package-api-v2-inline-cabi-metadata,policy/rfc0064-v3-cutover-and-frozen-slot-protection; reviewed=OFSL-engineer; datetime=2027-01-02T05:05:00+08:00
- test/rfc0064-accepted: pass: 依据2026-12-30维护者明确拍板批准正式生效RFC-0064：确认废除*_cpp_sdk_static与旧STL/异常C++ SDK、重构cpp_sdk为100% Header-Only零STL零异常纯C ABI包装、统一59原生包纯C ABI边界并闭合7网络包依赖、升级@openfsn/package-config@2.0.0与package-api v2及产品升版3.0.0(保护2.25.1冻结槽只读)，放行Plan0052实施，不代替代码实现或运行验收; covers=policy/rfc0064-header-only-zero-stl-noexcept-cpp-sdk,policy/rfc0064-native-c-abi-59-packages-closure,policy/rfc0064-package-api-v2-inline-cabi-metadata,policy/rfc0064-v3-cutover-and-frozen-slot-protection; reviewed=OFSL-maintainer; datetime=2026-12-30T23:35:00+08:00
- test/rfc0064-v3-impl-and-seal: pending: 待Plan0052五批次实施后完成package-api v2双读与生成校验、零STL零异常Header-Only C++ SDK全量生成与自包含、59包C11+C++20(-fno-exceptions与/EHs-c-)+Win /MT与/MD跨CRT冒烟、先Win后Linux/Web三端全量CI、dist/*/3.0.0封版收据与独立只读终审验收; covers=policy/rfc0064-header-only-zero-stl-noexcept-cpp-sdk,policy/rfc0064-native-c-abi-59-packages-closure,policy/rfc0064-package-api-v2-inline-cabi-metadata,policy/rfc0064-v3-cutover-and-frozen-slot-protection; reviewed=OFSL-engineer; datetime=2026-12-30T23:34:00+08:00

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

- ISO/IEC 14882 (C++20 `noexcept` / freestanding 惯例)、ISO/IEC 9899 (C11 ABI 边界规范)、JSON Schema Draft 2020-12

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

- [Plan0052 v3.0.0 实施方案](../_tooling/plan/0052-v3-header-only-cpp-sdk-api-v2-and-native-closure-plan.md)
- [SPEC-SDK 跨语言 SDK 规范](../architecture/SPEC-SDK.md)
- [SPEC-CAPI C ABI 稳定边界规范](../architecture/SPEC-CAPI.md)
- [META-Governance-Release 治理与发布规范](../architecture/META-Governance-Release.md)
- [META-Acceptance 验收规范](../architecture/META-Acceptance.md)
- [Plan0046 生态配置版本与产物规范](../_tooling/plan/0046-openfsn-ecosystem-config-version-artifact-plan.md)
- [RFC-0029 退役冻结 SDK 目标决策](RFC-0029-remove-frozen-sdk-targets.md)

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### headerOnlyCppSdkContract [附录 A：Header-Only 零 STL 零异常 C++ SDK 核心约束]

| 约束维度 | `3.0.0` 强制规格 | 验收判定 |
|---|---|---|
| 编译模型 | 100% Header-Only，废除全部 `*_cpp_sdk_static.{lib,a}` 与 `sdk.cpp.ejs` 编译单元 | CMake 导出目标无静态 C++ 包装库 |
| 异常与 STL | 零 `throw`/`try`/`catch`，全公开接口 `noexcept`，禁出现任何 `std::string`/`std::vector`/`std::map`/`std::optional`/`std::variant`/`std::shared_ptr`/`std::function`/`std::runtime_error` 与 `OFSLError` | MSVC `/EHs-c-` 与 GCC/Clang `-fno-exceptions` 全量编译通过且静态扫描 0 命中 |
| 共享底座头 | 提供 `ofsn_cpp_sdk_base.hpp`（视图/缓冲/状态结果/RAII 句柄）与 `ofsn_cpp_json.hpp`（零 STL UTF-8 JSON 编解码） | 彻底消除 `ofstd_canonical_json.h` 等内部头泄漏，59 包单头自包含编译通过 |
| 内存与 ABI | 所有动态缓冲区统一走 `ofsn_alloc`/`ofsn_free`（P6）并直调纯 C ABI `1.0.0`（P3），`OFSL::<unit>` 直连纯 C ABI 目标 | Win `/MT`+`/MD` Debug/Release 跨 CRT 冒烟全绿，ASan/UBSan 零报告 |

### packageApiV2AndVersionMatrix [附录 B：Package API v2 元数据与 3.0.0 版本边界矩阵]

| 维度 | `3.0.0` 规格 | 兼容与保护边界 |
|---|---|---|
| `@openfsn/package-config` | 版本升至 `2.0.0`，新增 `package-api.v2.schema.json` | 校验器双读兼容 v1/v2，生成器统一产出 v2 |
| `docs/api/base.api.json` | 内联 `cSymbol`、参数与 `utf8_json`/bytes/两阶段 buffer 契约、`contextParameterIndex`、资源 `create`/`destroy` 配对、模块/全局错误码、权限 `requires.all`/`select` | 超过 32 KiB 自动分片至 `fragments/*.api.json` 并由主目录索引 |
| 网络包依赖闭包 | 7 个网络原生包在 `openfsn.package.json` 与 CMake `find_dependency` 闭合 `@openfsn/ofsl-network_capability`（`OFSLNetworkConfig.cmake`） | 同步移除 10 个网络包原 embedded 静态包装分支 |
| 版本与冻结槽 | 产品版本 `3.0.0`，C ABI `1.0.0` 零破坏，Web TS/WASM 公开接口与行为语义零破坏 | `dist/{windows-x64,linux-x64,web}/2.25.1` 及历史冻结槽只读不覆写 |
