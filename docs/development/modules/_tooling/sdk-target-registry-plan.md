---
id: ofsl-development-tooling-sdk-target-registry-plan
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: docs
version: "1.12"
datetime: "2026-06-28T20:30:00+08:00"
---

# title [SDK 目标注册表与 Java/Python 增量交付方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**地位**：跨模块工具链执行卡；不是架构 SSOT，不替代 `docs/architecture/*`。架构字段级变更须同步 `SPEC-SDK.md`、`SPEC-Compiler.md` generator-contracts 与 RFC 记录。
**适用范围**：Generator 正式交付 Java / Python SDK；将「新增 SDK 路径」从全链路大改改为 **注册表增量注册**；同步矩阵测试、打包、构建与质量门禁的通用化。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级开发文档 |
| `overview` | 目的、背景、读者、范围与边界 |
| `scope` | 预计改动路径与禁止项 |
| `implementationPlan` | 注册表设计、分层职责、Java/Python 路径、迁移与门禁 |
| `timeline` | 分阶段里程碑 |
| `risks` | 风险与缓解 |
| `featureList` | 可追踪交付面 |
| `structuredRules` | 执行硬约束与工程自检项 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前阶段与进度 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](../../README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

定义 OFSL **SDK 目标注册表（SDK Target Registry）** 与 **模块交付清单（Module Delivery Profile）** 两层 SSOT，使新增 Java / Python（及未来 SDK）只需：**注册 target → 补模板组 → 跑门禁**，而不再每次修改 `generate-from-idl.mjs` 内联数组、`sdk-packages.mjs`、`matrix-runner.mjs`、`CMakeLists.txt` 与 `build-crypto-*.mjs` 等多处硬编码。

**相关文档**：开发指南 `SDK-Target-Registry-Development.md`；专册 `Java-SDK-Development.md` / `Python-SDK-Development.md`；架构 SSOT `spec-compiler/sdk-target-registry.md`；锚点 `SPEC-SDK.md`、`generator-contracts.md`、`matrix-test-framework.md`、`META-Acceptance.md` §15。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

基线状态（2026-06-26 代码实证；当前已由 T1–T7 / RFC 0002 Scope A 收口）：

| 问题 | 现状 | 后果 |
|---|---|---|
| 模板清单双份 | `generate-from-idl.mjs` 内联 `templates[]` 与 `idlc-schema-map.json` 手工对齐 | 增 SDK 易漏改、违反 P12 |
| SDK 路径硬编码 | 当时仅 TS / C++ SDK / Node / PHP 四类模板与 `dist/` 子目录；当前已由注册表启用 `java` / `python` 并落到 `dist/java` / `dist/python` | 新路径必须继续走注册表，不得回退硬编码 |
| 模块名硬编码 | 默认 IDL、`CMakeLists.txt`、`build-crypto-*` 全绑 `crypto` | 新模块无法平移 |
| 矩阵 Adapter 硬编码 | `matrix-runner.mjs` 内 `ADAPTER_LOADERS` 固定 4 项 | 新路径须改 Runner |
| 子进程协议重复 | `cpp.mjs` / `php.mjs` 各实现 `hexToBytes` + JSON 行协议 | 维护与安全边界分散 |
| 打包清单分散 | `sdk-packages.mjs` 仅 node + ts；PHP 已生成无 pack | 交付面不一致 |

架构上 H4 / P7 原表述为「四类 SDK」；扩展为 **可注册的多路径交付** 已由 RFC 0001 收口，将「四类」解释为 **v1 核心四条物理路径**，当前 `modules.json` 对 `crypto` 启用 `ts` / `cpp_sdk` / `node` / `php` / `java` / `python`，新增路径仍走注册表 **add-only** 扩展，不改动 C API / Core 边界。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

读者为 Generator 维护者、SDK / 构建脚本维护者、矩阵测试维护者、CI 门禁维护者与 AI 协作代理。阅读后应能：按注册表新增 SDK target；理解 Java / Python 绑定选型；知道门禁脚本如何闭合注册表与产物、测试、打包的一致性。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

| 覆盖 | 不覆盖 |
|---|---|
| `sdk-targets.json` / `modules.json`  schema 与门禁 | 不修改 C++ Core 算法语义 |
| Generator 从注册表驱动 emit（消除内联 templates 双份） | 不引入 Generator 解析 DSL（P2） |
| Java（JNI）/ Python（ctypes）模板与构建挂钩 | 不在 Core 事后补权限（P14） |
| 矩阵 Adapter 注册表 + 子进程 JSON 基类 | 不替代 L0 coverage / sanitizer |
| `AGENTS.md` 工程自检项增补 | 不宣称未落地 gate 已完成 |
| RFC 触发与 SPEC 同步清单 | 不在本文定义 storage / network 业务语义 |

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### newArtifacts [新增制品]

| 路径 | 说明 |
|---|---|
| `ofsl/registry/sdk-targets.json` | SDK Target 注册表 SSOT |
| `ofsl/schema/sdk-targets.v1.schema.json` | 注册表 JSON Schema |
| `ofsl/registry/modules.json` | 模块交付清单（IDL 路径、启用的 target、矩阵 tier、构建脚本） |
| `ofsl/schema/modules.v1.schema.json` | 模块清单 Schema |
| `generator/templates/java_sdk/*.ejs` | Java SDK + JNI glue 模板组 |
| `generator/templates/python_sdk/*.ejs` | Python SDK + ctypes 包装模板组 |
| `generator/templates/matrix_driver/*.ejs` | 子进程矩阵驱动（java / python / 可选统一 native） |
| `scripts/generator/load-sdk-targets.mjs` | 读取注册表、展开模板列表（单一职责） |
| `scripts/generator/emit-from-registry.mjs` | 或重构 `generate-from-idl.mjs` 调用 load 层 |
| `scripts/quality/check-sdk-target-registry.mjs` | 注册表闭合门禁 |
| `tests/framework/adapters/registry.mjs` | Adapter 名 → 模块加载（单一职责） |
| `tests/framework/adapters/subprocess-json.mjs` | 子进程 JSON 协议基类 |
| `tests/framework/adapters/java.mjs` | 薄包装：调基类 + java 驱动 |
| `tests/framework/adapters/python.mjs` | 薄包装：调基类 + python 驱动 |
| `scripts/native/build-module-native.mjs` | 参数化 `build-crypto-native.mjs`（`--module`） |
| `scripts/wasm/build-module-wasm.mjs` | 参数化 wasm 构建 |
| `cmake/ofsl-module.cmake` | `ofsl_add_module(<name>)` 宏（从 `modules.json` 推导 target） |
| `docs/rfc/0001-sdk-target-registry-h4-p7.md` | RFC：H4/P7 措辞扩展、tier-1 矩阵范围 |

### modifyArtifacts [修改制品]

| 路径 | 改动要点 |
|---|---|
| `scripts/generator/generate-from-idl.mjs` | 删除内联 `templates[]`；改读注册表 + `idlc-schema-map` |
| `generator/src/idlc-schema-map.json` | 增补 java / python / matrix_driver 模板条目 |
| `scripts/generator/check-template-contracts.mjs` | 校验 map 与 `sdk-targets` 引用的模板闭合 |
| `scripts/sdk/sdk-packages.mjs` | 从 `modules.json` + `sdk-targets` 生成 pack 描述 |
| `tests/framework/matrix-runner.mjs` | `ADAPTER_LOADERS` → `import registry.mjs` |
| `package.json` | `validate:schema`、`check:sdk-target-registry`、`ci` 增补 |
| `AGENTS.md` | 工程自检项（见 `structuredRules`） |
| `docs/architecture/SPEC-SDK.md` | 增 Java / Python 路径表；H4 改为「注册表路径」表述 |
| `docs/development/README.md` | 任务路由一行 |

**禁止**：手写长期 Java / Python SDK 于 `sdk/`；绕过注册表在脚本中硬编码新 `dist/` 路径。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### designSummary [设计摘要]

**核心原则（一句话）**：**契约仍只有 IDL；SDK 路径、模板组、矩阵 Adapter、打包与构建钩子全部在注册表增量声明，工具链只读注册表执行。**

```mermaid
flowchart TB
  subgraph SSOT [注册层 SSOT]
    IDL[ofsl/idl/m/m.json]
    MAP[idlc-schema-map.json]
    TARGETS[sdk-targets.json]
    MODS[modules.json]
  end
  subgraph Emit [Generator emit]
    LOAD[load-sdk-targets.mjs]
    EMIT[generate-from-idl.mjs]
    TPL[EJS templates by group]
  end
  subgraph Downstream [下游只读注册表]
    CMAKE[ofsl_add_module]
    PACK[sdk-packages]
    MATRIX[matrix-runner + adapters]
    QA[check-sdk-target-registry]
  end
  IDL --> EMIT
  MAP --> LOAD
  TARGETS --> LOAD
  MODS --> CMAKE
  MODS --> PACK
  MODS --> MATRIX
  LOAD --> EMIT
  EMIT --> TPL
  TARGETS --> QA
  MODS --> QA
  MAP --> QA
```

### responsibilityLayers [分层与单一职责]

| 层 | 文件 / 目录 | 职责 | 禁止 |
|---|---|---|---|
| **契约** | `ofsl/idl/**` | 模块对外语义 | 测试向量升格为契约 |
| **模板契约** | `idlc-schema-map.json` | 模板 ↔ IDL 字段 `reads_fields` | 不承担「启用哪些 SDK」 |
| **SDK Target** | `sdk-targets.json` | 路径 id、backend、模板组、矩阵 adapter、pack、构建需求 | 不解析 IDL 语义 |
| **模块交付** | `modules.json` | 每模块启用哪些 target、tier、构建脚本路径 | 不定义全局 target 属性 |
| **Emit 编排** | `generate-from-idl.mjs` | IDL 校验 + ctx 构建 + 调渲染器写盘 | 内联 target 列表 |
| **注册表加载** | `load-sdk-targets.mjs` | 展开模板组 → 绝对路径列表 | 渲染模板 |
| **渲染** | `renderTemplate()` | EJS 受限子集渲染 | 读注册表 |
| **矩阵编排** | `matrix-runner.mjs` | manifest / modules + vectors + IDL | 子进程协议细节 |
| **Adapter 注册** | `adapters/registry.mjs` | adapter id → 动态 import | 向量断言 |
| **子进程基类** | `subprocess-json.mjs` | JSON 行协议、hex、spawn 安全默认值 | SDK 业务逻辑 |
| **薄 Adapter** | `java.mjs` 等 | `createAdapter` / `destroyAdapter` | 算法、重复协议代码 |
| **质量门禁** | `check-sdk-target-registry.mjs` | 注册表闭合、无孤儿路径 | 跑测试 |

### sdkTargetsSchema [sdk-targets.json 字段]

每个 **SDK Target** 描述一条物理交付路径（与 `SPEC-SDK` 路径矩阵一行对应）：

| 字段 | 类型 | 必须 | 说明 |
|---|---|---|---|
| `id` | string | 是 | 稳定标识：`ts` / `cpp_sdk` / `node` / `php` / `java` / `python` |
| `distSegment` | string | 是 | `dist/` 下子目录名，如 `java`、`python` |
| `backend` | enum | 是 | `wasm` / `native_napi` / `native_ffi` / `native_link` / `native_jni` / `native_ctypes` |
| `templateGroup` | string | 是 | 指向同文件 `templateGroups.<name>` 的模板列表 |
| `matrixAdapter` | string | 否 | 矩阵 adapter id；缺省则不参与 L2 |
| `matrixInvoke` | enum | 否 | `in_process` / `subprocess_json` / `in_process_wasm` |
| `matrixTierDefault` | number | 否 | `1` tier-1 / `2` tier-2 |
| `pack` | object | 否 | `{ "kind": "npm|maven|pypi|composer|none", "packageTemplate": "..." }` |
| `buildRequires` | string[] | 否 | `wasm` / `native` / `native_jni` / `native_ctypes` |
| `security` | object | 否 | 见下表 |

**`security` 子字段（健壮性 / 安全默认值；与架构 SSOT 字段名一致）**：

| 键 | 说明 |
|---|---|
| `subprocessNoShell` | spawn 必须 `shell: false`（MUST） |
| `nativeLibAllowlistRoot` | 仅允许加载 `build/native/<module>/` 下库（禁任意路径 FFI/JNI） |
| `maxSubprocessBuffer` | 子进程 stdout 上限（默认 16MB，与现 php adapter 一致） |

> `matrixInvoke=subprocess_json` 时子进程驱动默认启用；无需单独 `subprocessAllowed` 字段。

**`templateGroups`**：与 `idlc-schema-map.templates[]` **条目引用同一 `path`**，不在两处重复 `reads_fields`：

```json
{
  "templateGroups": {
    "java_sdk": [
      "generator/templates/java_sdk/sdk.java.ejs",
      "generator/templates/java_sdk/jni.cc.ejs",
      "generator/templates/java_sdk/pom.xml.ejs"
    ]
  }
}
```

展开规则：`output` 路径仍只来自 `idlc-schema-map.json` 的 `output` 字段（`<module>` / `<Module>` 占位符替换），保证 **map 仍是模板字段契约的唯一真源**。

### modulesSchema [modules.json 字段]

| 字段 | 说明 |
|---|---|
| `modules.<name>.idl` | 相对仓库根 IDL 路径 |
| `modules.<name>.sdkTargets` | 启用的 `sdk-targets.id` 列表（子集） |
| `modules.<name>.matrix.tier1` | adapter id 数组（可由 target 默认 tier 推导，显式覆盖优先） |
| `modules.<name>.matrix.tier2` | 同上 |
| `modules.<name>.matrix.suites` | 默认 `["smoke"]` |
| `modules.<name>.build.wasm` | wasm 构建脚本相对路径 |
| `modules.<name>.build.native` | native 构建脚本相对路径 |

**与 `matrix.manifest.json` 关系**：

- **目标态**：`matrix.manifest.json` 由 `modules.json` **生成**（`npm run sync:matrix-manifest -- crypto`），或 Runner 直接读 `modules.json` 的 `matrix` 段。
- **过渡期**：保留 hand-written manifest；门禁要求 manifest 与 `modules.json` **字段一致**（`check-sdk-target-registry` 比对）。

### javaPythonBinding [Java / Python 绑定决策]

| 路径 | 绑定 | 论证 | 拒绝方案 |
|---|---|---|---|
| **Java** | **JNI** + Generator 产出 `jni.cc` + `<SdkSurface>.java` | 与 Node N-API 同级：Native 直链 C API；Maven 可交付 jar + 平台 classifier native lib；公开类名使用 OpenFSN PascalCase，缩写全大写 | JNA 纯反射：类型与生命周期难与 C API 对齐；GraalVM 仅备选 |
| **Python** | **ctypes** + Generator 产出包装类 + `ffi` 声明片段 | 无消费者侧编译；与 PHP FFI 同属「加载 `.so` 调 C API」；pip 包可带 wheel 内嵌 native lib | CPython 扩展模块：构建矩阵复杂；cffi 可作为 v2 备选 target |

两条路径 **MUST**：

- 只调用 `ofsn_*` C API；**禁止**在 JNI / ctypes 层重写算法（P4）。
- 生命周期 `create` / `destroy` 与错误码映射与 Node / PHP 模板 **共用 helper**（Generator `ctx` 集中函数，P15）。
- 复合类型仍走 UTF-8 JSON 编码（P13）。

### incrementalRegistrationFlow [增量注册流程（新 SDK 标准操作）]

新增一条 SDK 路径（以未来 `ruby` 为例）时 **只允许** 以下步骤，**禁止**改 Runner 主循环 / emit 主循环：

1. **RFC**（若新 backend 类型或 tier-1 范围变化）。
2. `sdk-targets.json` 增加 `id: ruby` + `templateGroup`。
3. `idlc-schema-map.json` 增加模板条目 + `generator/templates/ruby_sdk/*.ejs`。
4. （可选）`matrix_driver/ruby.ejs` 子进程驱动模板。
5. `adapters/ruby.mjs` 薄包装（或复用 `subprocess-json` + 驱动模板 id；`registry.mjs` 由门禁闭合自动发现）。
6. `modules.json` 为目标模块追加 `sdkTargets` 与 matrix tier。
7. 跑 `npm run emit:generator`、`check:sdk-target-registry`、`test:matrix`。

### generatorRefactor [Generator 重构步骤]

- [x] **G0 RFC**：`docs/rfc/0001-sdk-target-registry-h4-p7.md` 记录 H4/P7/META-Acceptance §15 措辞扩展。
- [x] **G1 Schema**：`sdk-targets.v1.schema.json`、`modules.v1.schema.json` + `validate:schema` 纳入。
- [x] **G2 load-sdk-targets.mjs**：输入 moduleName + enabled targets → 输出 `[templatePath, outputPath][]`。
- [x] **G3 generate-from-idl.mjs**：删除内联 `templates[]`；`--module crypto` / `--all-modules`；默认读 `modules.json`。
- [x] **G4 check-template-contracts**：target 引用的每个 template 必须在 map 中存在且 header 一致。
- [x] **G5 check-sdk-target-registry**：闭合校验（见下节）。
- [x] **G6 Java 模板组**：`dist/java/<m>/` + JNI 进 native 构建。
- [x] **G7 Python 模板组**：`dist/python/<m>/` + ctypes 包装。
- [x] **G8 matrix 子进程驱动**：java / python 的 `MatrixMain` 由各自 `*_sdk` 模板组 emit（独立 `matrix_driver` 组留 T5+）。

### registryQualityGate [check-sdk-target-registry 闭合规则]

| # | 规则 | 失败含义 |
|---|---|---|
| 1 | 每个 `sdk-targets.id` 的 `templateGroup` 模板均存在于磁盘且在 `idlc-schema-map` | 注册表漂移 |
| 2 | 每个 `modules.*.sdkTargets[]` 条目存在于 `sdk-targets` | 模块启用幽灵 target |
| 3 | 每个 `matrixAdapter` 有 `tests/framework/adapters/<id>.mjs` 或声明的 `matrixInvoke` | 矩阵无法加载 |
| 4 | `matrix.tier1/2` 中 adapter 均可解析到 target 的 `matrixAdapter` 或 wasm/node 特例 | tier 配置错误 |
| 5 | `buildRequires` 与 `modules.build` 脚本路径存在 | 构建钩子悬空 |
| 6 | `pack.kind != none` 的 target 在 `sdk-packages` 有 pack 描述 | 交付链断裂 |
| 7 | manifest 与 `modules.json` matrix 段一致（过渡期） | 双 SSOT 漂移 |
| 8 | 禁止 `sdk-targets` 出现 `reads_fields`（字段契约只在 map） | 职责混淆 |

### matrixGeneralization [矩阵框架通用化]

- [x] **M1** `decode-input.mjs` 导出 `hexToBytes`（删除 cpp/php 重复）。
- [x] **M2** `subprocess-json.mjs`：`spawnSubprocessJsonInvoke({ executable, args, inputLine, security })`。
- [x] **M3** `registry.mjs`：读 `sdk-targets` + `modules` 构建 `ADAPTER_LOADERS`。
- [x] **M4** `java.mjs` / `python.mjs`：仅配置 executable / 驱动路径 / tier。
- [x] **M5** `crypto` manifest：RFC 0002 Scope A 已落地，`tier1` 为 `wasm` / `node` / `cpp` / `java` / `python`，`tier2` 仅保留 `php`。

### buildCmakePack [构建 / CMake / 打包参数化]

- [x] **B1** `ofsl_add_module(crypto)`：CMake `cmake/ofsl-module.cmake` 按 `OFSL_MODULE` 生成 `ofsl_<m>_*` targets（含 JNI；ctypes 无独立 target）。
- [x] **B2** `build-module-native.mjs --module <m>` 替代 crypto 硬编码；`build-crypto-native.mjs` 保留薄包装。
- [x] **B3** `sdk-packages.mjs`：`javaPackage()` / `pythonPackage()` / `collectModulePackDescriptors()` 从注册表推导。
- [x] **B4** `pack:sdk` 按 `modules.json` 启用的 pack kind 迭代打包。
- [x] **B5** `build-module-wasm.mjs --module <m>` 替代 crypto 硬编码；`build-crypto-wasm.mjs` 保留薄包装；`sync:matrix-manifest` 从 `modules.json` 同步 manifest。

### specSync [架构文档同步（RFC 后）]

- [x] **S1** `SPEC-SDK.md`：路径矩阵增 Java / Python 两行；§13.6D 扩展为「注册表路径一致性」。
- [x] **S2** `generator-contracts.md`：产出清单改为「核心 5 类 + 注册表扩展路径」。
- [x] **S3** `OFSL-Architecture.md` H4：「四类」→「注册表已启用的 SDK 路径须完整可用」。
- [x] **S4** `matrix-test-framework.md`：adapter 表增 java/python；manifest 与 `modules.json` 关系。

### commands [npm 命令约定（目标态）]

| 脚本 | 行为 |
|---|---|
| `npm run emit:generator -- --module crypto` | 仅 emit 该模块启用的 targets |
| `npm run emit:generator -- --all-modules` | 遍历 `modules.json` |
| `npm run check:sdk-target-registry` | 注册表闭合门禁 |
| `npm run sync:matrix-manifest -- crypto` | 从 `modules.json` 生成 `matrix.manifest.json` |
| `npm run test:matrix -- crypto -- --adapter=java` | 单路径调试 |

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| T0 | RFC + 本执行卡 | 已完成 | RFC 0001、本文档、`docs/rfc/README.md` |
| T1 | 注册表 Schema + 门禁（无新 SDK） | 已完成 | `sdk-targets.json`、`modules.json`、check 脚本、Generator 去内联 |
| T2 | 矩阵通用化 | 已完成 | subprocess-json、registry、hex 复用 |
| T3 | Java SDK + JNI 构建 | 已完成 | java 模板、native JNI target、matrix tier-1 adapter |
| T4 | Python SDK + ctypes | 已完成 | python 模板、pip 包描述、matrix tier-1 adapter |
| T5 | CMake / build 参数化 | 已完成 | `ofsl-module.cmake`、`build-module-*` |
| T6 | WASM 构建参数化 + manifest 同步 | 已完成 | `build-module-wasm.mjs`、`sync-manifest.mjs` |
| T7 | 矩阵 tier-1 升格（Scope A） | 已完成（RFC 0002 approved） | `java` / `python` 已升 matrix tier-1，`php` 仍 tier-2；release tier-1 不扩 Java/Python |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| 注册表与 map 双文件 | 仍有两处维护 | target 只引用 map 的 `path`；禁止在 target 重复 `reads_fields` |
| JNI / 多平台构建矩阵 | CI 成本高 | Java/Python 已升 matrix tier-1；release tier-1 仍不含 Java/Python，JNI 全平台 release 矩阵另 RFC |
| Python ctypes 与 C API 结构体 | 手写 ffi 声明易错 | Generator 从 IDL 生成 ctypes 签名片段；门禁比对 |
| `modules.json` 与 manifest 双写 | 漂移 | 同步脚本 + 门禁比对；目标态 manifest 生成 |
| 扩展 H4 解读争议 | 审计分歧 | RFC 明确「注册表路径 = H4 交付面」 |
| 子进程驱动安全 | 命令注入 | `shell: false`、固定 executable、输入仅 hex JSON |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/sdk-target-registry-spec: done: 执行卡 SSOT T0–T6; type=doc; files=docs/development/modules/_tooling/sdk-target-registry-plan.md; tests=docs/development/modules/_tooling/sdk-target-registry-plan.md
- feature/java-sdk-templates: done: Java JNI 模板; type=code; files=generator/templates/java_sdk/; tests=tests/framework/adapters/java.mjs
- feature/python-sdk-templates: done: Python ctypes 模板; type=code; files=generator/templates/python_sdk/; tests=tests/framework/adapters/python.mjs
- feature/build-module-native: done: ofsl_add_module 参数化; type=code; files=cmake/ofsl-module.cmake,scripts/native/build-module-native.mjs; tests=tests/crypto/check-crypto-native.mjs
- feature/build-module-wasm: done: build-module-wasm 参数化 + sync-manifest; type=code; files=scripts/wasm/build-module-wasm.mjs,scripts/matrix/sync-manifest.mjs; tests=scripts/quality/check-sdk-target-registry.mjs
- feature/sdk-pack-registry-driven: done: pack:sdk 注册表驱动; type=code; files=scripts/sdk/sdk-packages.mjs,scripts/sdk/pack.mjs; tests=scripts/quality/check-sdk-target-registry.mjs

## structuredRules [执行硬约束]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/incremental-registration-only: 新增 SDK 路径只改注册表、map、模板与薄 adapter，禁止改 emit/runner 主循环; bind=feature/registry-driven-emit
- policy/registry-map-boundary-plan: reads_fields 仅存在于 idlc-schema-map，sdk-targets 只引用模板 path; bind=feature/registry-map-boundary
- policy/registry-closure-plan: modules 启用 target 必须是 sdk-targets 子集，闭合门禁 fail-fast; bind=feature/registry-closure-gate

### architectureRedlines [架构红线（不变）]

- MUST 遵守 H1–H5、P1–P15；新增 SDK 路径不得绕过 IDL（P1）或 Generator（P7）。
- MUST 保持 C API 为唯一稳定 ABI；Java JNI / Python ctypes 只包装 `ofsn_*`（P3）。
- MUST 同源 C++ Core 编译双轨（H5 / P4）；Java / Python 走 Native，禁止 WASM 复用（P8）。

### registryRules [注册表规则]

- MUST：新增 SDK 路径 **只** 改 `sdk-targets.json`、`idlc-schema-map.json`、模板目录、（可选）薄 adapter；**禁止**改 `matrix-runner` 主循环与 `generate-from-idl` 内联 target 列表（重构后）。
- MUST：`reads_fields` 仅存在于 `idlc-schema-map.json`；`sdk-targets.json` 不得声明 IDL 字段。
- MUST：`modules.json` 启用 target 必须是 `sdk-targets` 的子集。
- MUST：子进程矩阵驱动 `shell: false`、`nativeLibAllowlistRoot` 限制加载路径。

### engineeringSelfCheck [工程自检（协作与 Code Review 必查）]

完成本方案相关 PR 时，除 H1–H5 / P1–P15 外，**MUST** 逐项自检：

| # | 维度 | 自检问句 | 不合规示例 |
|---|---|---|---|
| E1 | **增量注册** | 新增 SDK 是否仅增量改注册表 + 模板组，未改 emit/runner 核心循环？ | 又在 `generate-from-idl.mjs` 手写 `templates.push` |
| E2 | **模块化** | 注册表 / 加载 / 渲染 / 门禁 / adapter 是否分层，无「上帝脚本」？ | check 脚本里顺带 emit |
| E3 | **单一职责** | 每个 `.mjs` 是否只做一件事且文件名可反映？ | adapter 内嵌 hex 解析 + IDL 校验 |
| E4 | **可扩展** | 下一个 SDK 是否复用同一 `templateGroup` + `subprocess-json` 模式？ | 为 Java 复制一整份 cpp.mjs |
| E5 | **可维护** | 清单是否只有一份 SSOT，门禁是否闭合？ | map 与 emit 列表不一致 |
| E6 | **安全** | 子进程、FFI/JNI 路径是否 allowlist、无 shell、无任意库路径？ | `spawn(..., { shell: true })` |
| E7 | **健壮** | tier-2 失败是否可 skip、buffer 上限、驱动输出 JSON 是否校验？ | 子进程 stderr 静默吞掉 |
| E8 | **可测试** | 新 target 是否自动接入 `test:matrix` 与 `check:sdk-target-registry`？ | Java 无矩阵 adapter |

上述 E1–E8 已写入 `AGENTS.md` `collaborationProtocol` 工程自检表，与 H/P 自检并列。

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/sdk-target-registry-t6-wasm-manifest: pass: T6 build-module-wasm + sync-manifest + modules/manifest 路径同步；精确覆盖 `tests=scripts/quality/check-sdk-target-registry.mjs`; covers=policy/incremental-registration-only,policy/registry-closure-plan; reviewed=Cursor; datetime=2026-06-27T23:30:00+08:00
- test/sdk-target-registry-t5-build-pack: pass: T5 ofsl-module.cmake + build-module-native + sdk-packages/pack 注册表驱动；精确覆盖 `tests=tests/crypto/check-crypto-native.mjs` 与 `tests=scripts/quality/check-sdk-target-registry.mjs`; covers=policy/incremental-registration-only,policy/registry-closure-plan; reviewed=Cursor; datetime=2026-06-27T22:00:00+08:00
- test/sdk-target-registry-t4-python: pass: T4 python_sdk 模板 + python.mjs + 首轮 smoke 15/15（后续 RFC 0002 Scope A 已升为 matrix tier-1）；精确覆盖 `tests=tests/framework/adapters/python.mjs`; covers=policy/incremental-registration-only,policy/registry-closure-plan; reviewed=Cursor; datetime=2026-06-27T21:10:00+08:00
- test/sdk-target-registry-t3-java: pass: T3 java_sdk 模板 + java.mjs + 首轮 smoke 15/15（后续 RFC 0002 Scope A 已升为 matrix tier-1）；精确覆盖 `tests=tests/framework/adapters/java.mjs`; covers=policy/incremental-registration-only,policy/registry-closure-plan; reviewed=Cursor; datetime=2026-06-27T20:30:00+08:00
- test/sdk-target-registry-t1-code: pass: T1 Schema/注册表/Generator 去内联/闭合门禁落地，ci:fast 通过; covers=policy/registry-closure-plan,policy/incremental-registration-only; reviewed=Claude; datetime=2026-06-27T12:00:00+08:00
- test/sdk-target-registry-plan-doc: pass: 执行卡 v1.3 落盘，G0/S1–S4 文档同步完成，T1 代码 pending; covers=policy/incremental-registration-only; reviewed=Claude; datetime=2026-06-27T01:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

**T7 完成 / RFC 0002 Scope A 已落地**：`build-module-wasm.mjs`、`sync-manifest.mjs` 已落地；[RFC 0002](../../../rfc/0002-java-python-matrix-tier1.md) **approved**，`java` / `python` 已升为 matrix tier-1，`php` 仍为 tier-2，release tier-1 不扩 Java/Python。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

维护 RFC 0002 Scope A 后的 registry / matrix 闭合：`modules.json` 与 `sdk-targets.json` 中 Java/Python matrix tier-1 必须保持一致，release tier-1 仍按 `META-Acceptance` 分层另行治理。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

- 已完成：T0–T7（含 CMake 模块宏、build-module-native/wasm、sync-manifest、注册表驱动 pack:sdk，以及 Java/Python matrix tier-1 升格）。
- 待办：OpenFSN canonical `<SdkSurface>` 命名规则已落入 `SPEC-SDK`，Generator 模板 / 打包脚本迁移另行收口；release tier-1 扩列不在 RFC 0002 Scope A 内。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.12 | 2026-06-29 | 按 live registry 与 RFC 0002 Scope A 修正 tier 状态：Java/Python 已升 matrix tier-1，`php` 仍 tier-2；release tier-1 不扩 Java/Python。
- 1.11 | 2026-06-28 | Java/Python 目标态同步 OpenFSN canonical `<SdkSurface>` 命名；标明 Generator 模板 / 打包脚本迁移另行收口。
- 1.10 | 2026-06-27 | 登记 RFC 0002（Java/Python 矩阵 tier-1 初始草案）；currentStatus 指向 Scope A。
- 1.9 | 2026-06-27 | T6 build-module-wasm、sync-manifest、manifest 同步；B5 勾选；tier 升格仍待 RFC。
- 1.8 | 2026-06-27 | T5 CMake ofsl_add_module、build-module-native、sdk-packages/pack 注册表驱动；B1–B4 勾选。
- 1.7 | 2026-06-27 | T4 Python SDK/ctypes/adapter 落地；G7/M4/M5（python 部分）勾选；G8 收口为 MatrixMain 随 *_sdk 组 emit。
- 1.6 | 2026-06-27 | T3 Java SDK/JNI/adapter 落地；G6/M4/M5（java 部分）勾选。
- 1.2 | 2026-06-27 | featureList 增 Java/Python 独立开发指南；parent 链补专册链接。
- 1.1 | 2026-06-26 | 交叉链接架构 SPEC 与开发指南。
- 1.0 | 2026-06-26 | 首版：SDK Target Registry、`modules.json`、Java JNI / Python ctypes 路径、矩阵/构建/打包通用化、工程自检 E1–E8 与 AGENTS 同步计划。
