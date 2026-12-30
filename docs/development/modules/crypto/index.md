---
id: ofsl-development-modules-crypto-dev-index
type: doc.universal
protocol: aiep@1.0
template: UniversalV1
status: active
module: crypto
version: "1.6"
datetime: "2026-08-28T01:24:47+08:00"
---

# title [OFSL crypto 模块 Plan0042 命名迁移与验收状态开发索引]
> 要求：用一句话概括文档核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本文是 `docs/development/modules/crypto/` 的开发文档索引，用于把 `crypto` 模块的实现执行卡与 `docs/crypto/plan/` 路线图、`docs/rfc/` 治理文件和架构 SSOT 对齐。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级开发文档 |
| `overview` | 本索引的目的和边界 |
| `mainContent` | 当前 crypto 开发执行卡索引 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](../../README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本索引用于记录 `crypto` 模块开发执行卡入口，避免新增执行卡散落在 `docs/development/modules/crypto/` 后缺少可发现入口。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`crypto` 模块已有 `docs/crypto/plan/` 路线图与 RFC 文档，但开发文档入口此前缺少 `docs/development/modules/crypto/` 索引。本索引补齐开发执行卡层的入口，不改变既有架构或路线图判断。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL `crypto` 模块维护者、执行代理和审计者。读者应从本文定位当前 `crypto` 开发执行卡，以及这些执行卡与架构 SSOT、计划文档、RFC 的关系。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本索引只记录 `crypto` 模块开发执行卡入口，不替代 `docs/architecture/OFSL-Architecture.md`、`docs/architecture/OFSL-Core.md`、`docs/architecture/SPEC-Modules.md`、`docs/crypto/plan/*.md` 或 `docs/rfc/*.md` 的判定。算法能力是否允许落地，仍必须按 DSL-first、[RFC-0006](../../../rfc/RFC-0006-botan-unified-backend.md) 的 Botan 单一后端、Native/WASM 双轨一致和 RFC 状态共同判断。

按 [Plan0046](../../../_tooling/plan/0046-openfsn-ecosystem-config-version-artifact-plan.md) 独立构建 Crypto 的 Web 与 Native。快速构建 `npm run build:wasm` 与 `npm run build:native` 分别使用 `build/web/<version>-<key>/` 和宿主实际目标（Windows 默认为 `build/windows-x64/<version>-<key>/`）。用 `pack:sdk` 显式选 `web` 或 Native 目标，在对应 `dist/<target>/dev-<version>/` 生成组件包和归档。CMake 调用 Botan 的 `configure.py` 时指定 `--link-method=copy`。历史产物和证据按原路径只读核验。

## mainContent [正文]
> 要求：写出本文档的主体内容。必须围绕文档目的展开，至少包含核心事实、关键步骤、设计说明、决策依据、结论或可执行要求中的一种；不要只写占位句、泛泛背景或跳转到参考文档。

| 执行卡 | 用途 | 状态 |
|---|---|---|
| [crypto-algorithm-gap-closure.md](crypto-algorithm-gap-closure.md) | 核对 `@openfsn/security` 相对 OFSL 的算法缺口，并约束后续补齐顺序、RFC 阻断与验收 gate | active |
| [docs/_tooling/plan/0004-module-capability-matrix-test-template.md](../../../_tooling/plan/0004-module-capability-matrix-test-template.md) | 新增公开能力红绿向量接入模板；后续 `crypto` 功能必须优先使用 `npm run test:matrix -- crypto` | active |
| [Plan0042 V2 公开命名冻结与优化计划](../../../_tooling/plan/0042-v2-public-naming-freeze-optimization-plan.md) | V2 公开命名迁移实施权威；四 profile 同源最终候选仍待验证 | active |

### nativeBuild [Crypto Native 构建与验证入口]

本批 Native 拓扑调整未改变 Crypto 公开语义或稳定 C ABI。产品候选版本取 `openfsn.package.json` 的 `version`；工具包独立版本不变，兼容组合按原包计划解析。布局见上文范围。

| 职责 | 当前源码与使用边界 |
|---|---|
| Native plan 与 runner | `scripts/native/native-library-plan.mjs` 读包计划的 CMake owner、导出和依赖；`cmake/ofsl-native-plan.cmake` 按预检建库，按 owner 汇集并去重 Crypto C ABI/Core/PAL/family/binary/Runtime 源。runner 构建后读正式 Native package plan，按 `shared`/`static`/`both` 推导必需产物；缺失在 baseline/demo/resource 启动前失败。默认 `shared`，不隐式回退。 |
| baseline 与 SDK | `cmake/ofsl-native-module.cmake` 让 baseline/demo 复用 producer 私有 OBJECT（不构成 DLL ABI）；公开 C++ SDK 从 manifest 取源并链接计划声明库。 |
| 编译闭包与交付 | `scripts/native/native-compile-inputs.mjs` 以 CMake/Ninja 命令、对象和依赖确认编译闭包，不猜源码；pack/materialize、静态闭包与隔离消费走原入口。私有 harness 不替代真实包消费/静态 relink 验证。 |
| Linux Chromium 临时目录 | 使用宿主 `TMP`/`TEMP`/`TMPDIR`；`0700` 由宿主保证，脚本不主动 `chmod`。 |

| 既有命令 | 用途与结论边界 |
|---|---|
| `node --test tests/crypto/check-crypto-native.mjs` | 核对工具链发现、SHA256Context Core/C ABI、baseline/demo、C++ SDK resource smoke；断言 `SHA256_CONTEXT_SDK=passed`。`--run-only` 要求产物齐全且不重建，不替代完整候选验收。 |
| `npm run test:matrix -- crypto` | 同向量比较 Native/WASM；单侧通过不证明一致。 |
| `npm run build:profiles -- -- --profile crypto --release-version <version>` | `<version>` 取 `openfsn.package.json` 唯一版本源；继续 `pack:sdk`/`materialize:sdk`/`check:release` 验产物、消费者和读回。 |

完整 Linux 2.8.3 交付与验收按 [Plan0045](../../../_tooling/plan/0045-plan0042-batched-closure-goal-plan.md) 执行。

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

覆盖工作负载开发验证通过，等待新 Source 最终候选

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

依据 Plan0042 原完整验收链，以新 Source 复验四 profile 同源最终候选。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Plan0042 仍为唯一产品方案。当前 DSL 的 70 个 active ABI 方法、68 个 portable SDK 方法及两个 native_runtime_abi 清理方法口径不变，语义复用唯一 CryptoCore；Native/WASM 矩阵各 83 条及 R4 120000ms 总预算不变。S=8f8c2b10、C=ofsl-v2-88bbad675b120931 已完成 R1–R4、SDK14、cutover 与原 full CI36；完整 DAG 在第16项因 TS/C++ coverage 低于原门槛失败，未推进 finalize。现原 C++ driver 接回已有 SHA256Context suite，TS 工作负载补真实 HTTP 完整性/诊断/失败重试测试，并修复既有 10ms 测试竞态。开发验证 TS 行75.73%/分支73.19%、C++行90.29%/分支71.90%，同 driver ASAN/UBSAN 零报告；Root 修正迟到断言后 Runtime 聚焦11项通过。阈值与统计口径不改，旧候选仍 failed，新 Source 完整链待验；开发探针不构成 release 结论。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.6 | 2026-08-28 | 将Crypto V2 WASM门禁从Plan0036前pending断言更新为真实鉴权负例与SHA256正向Core向量，并记录隔离交付闭合。
- 1.5 | 2026-08-27 | 同步Plan0003 crypto 65方法唯一Core绑定、Native/WASM 75/75与MODULES_GREEN/r4交接状态。
- 1.4 | 2026-08-14 | 记录共享Generator/lifecycle批次对crypto既有公开语义的回归验证，未新增能力。
- 1.3 | 2026-06-29 | 合并算法缺口闭环与公开能力 matrix 模板口径，保持 `npm run test:matrix -- crypto` 为新增能力优先验收入口。
- 1.2 | 2026-06-29 | 登记新增公开能力 matrix / registry 接入模板，并要求后续 `crypto` 红绿验收优先使用 `npm run test:matrix -- crypto`。
- 1.1 | 2026-06-29 | 同步新增对称 / AEAD 公开 API 与红绿 matrix 向量闭合状态。
- 1.0 | 2026-06-28 | 新增 `crypto` 开发索引并登记算法缺口闭环执行卡。
