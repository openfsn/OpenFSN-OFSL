---
id: ofsl-development-java-sdk-development
type: doc.guide
protocol: aiep@1.0
template: GuideV1
status: active
module: docs
version: "1.3"
datetime: "2026-06-28T20:30:00+08:00"
---
# title [Java SDK 开发指南]
> 要求：用一句话概括本指导文档教什么、给谁看。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本指南教 OFSL 维护者与协作代理如何开发与验证 **Java SDK（JNI / Native 路径）**：从注册表登记、Generator 模板、JNI glue、Maven 打包到 matrix tier-1 测试，禁止在 Java 层重写 Core 算法；release tier-1 仍不含 Java。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级受管文档 |
| `overview` | 目的、背景、读者与范围边界 |
| `prerequisites` | 前置阅读、工具链与环境 |
| `steps` | Java SDK 开发步骤（登记 → 模板 → 构建 → 测试） |
| `examples` | JNI 加载、错误映射、buffer 场景示例 |
| `safetyConstraints` | 禁止项与安全默认值 |
| `validationCommands` | gate 命令与完成定义 |
| `references` | 架构 SSOT 与相关指南 |
| `currentStatus` | 当前实现态与缺口 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

专册指导 **Java SDK 路径** 的落地：绑定选型为 **JNI + 同一份 C++ Core 编译的 Native 库**；产物由 Generator 从 JSON IDL 发射；开发顺序为 **先完成 SDK 目标注册表登记**，再改 `generator/templates/java_sdk/`，最后接 native 构建与矩阵 adapter。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Java 路径属于 **注册表扩展 SDK**（`backend: native_jni`），非 v1 初始四条路径之一。架构规范见 `SPEC-SDK.md` §13.6E；注册表规则见 `spec-compiler/sdk-target-registry.md`。通用登记流程见 `SDK-Target-Registry-Development.md`；本文只覆盖 **Java / JNI 专册**。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

Java SDK 模板作者、JNI glue 维护者、Maven 打包与 CI 维护者、矩阵测试维护者。读完后应能：在注册表启用 `java` target；修改 EJS 模板而不破坏跨语言一致性；配置 allowlist 加载 native lib；跑 matrix tier-1 smoke，并区分 release tier-1 不含 Java。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

| 覆盖 | 不覆盖 |
|---|---|
| `dist/java/<module>/` 模板与产物 | C++ Core 算法 |
| JNI ↔ C API 边界 | WASM / `@openfsn/ofsl-runtime` |
| Maven / native classifier 交付 | release tier-1 升格（须 RFC） |
| `tests/framework/adapters/java.mjs` | Node N-API / PHP FFI（见 SDK-Runtime 总册） |

## prerequisites [前提条件]
> 要求：列出操作前必须具备的环境、工具、权限和知识。每项应可独立检查。

| 前提 | 判定 |
|---|---|
| 注册表已读 | 已完成 `SDK-Target-Registry-Development.md` 步骤零–二 |
| JDK | JDK 17+（与 CI 矩阵一致，具体版本以 RFC / META 为准） |
| Native 构建 | 模块 `build.native` 可产出 `build/native/<module>/` 下 `.so` / `.dll` / `.dylib` |
| 架构锚点 | `SPEC-SDK.md` §13.6E、`sdk-target-registry.md` |

**前置阅读**：

| 文档 | 用途 |
|---|---|
| `SDK-Target-Registry-Development.md` | 登记 `java` target |
| `SPEC-SDK.md` §13.6E | JNI 强制规则 |
| `SPEC-CAPI.md` | buffer、错误、`ofsn_alloc` |
| `Generator-Development.md` | 模板与 map 纪律 |
| `matrix-test-framework.md` | matrix tier-1 adapter |

## steps [操作步骤]
> 要求：按执行顺序列出步骤。每步包含操作说明和预期结果。复杂步骤用子节拆分。 可选用 GFM 复选框 `- [ ]` 标注可执行项；流程定义不强制。

### step1Register [步骤一：注册表启用 java target]
> 要求：必须先登记，禁止手写 SDK 主体。

- [x] `sdk-targets.json` 中 `id: java`、`backend: native_jni`、`templateGroup: java_sdk`、`matrixAdapter: java`、`matrixTierDefault: 1`（`crypto` 已由 RFC 0002 Scope A 升为 matrix tier-1）。
- [x] `modules.json` 为 `crypto` 模块 `sdkTargets` 追加 `"java"`，`matrix.tier1` 追加 `"java"`。
- [ ] `buildRequires` 含 `native`、`native_jni`（目标态）。
- 预期：`check:sdk-target-registry` 闭合（T1 落地后）。

### step2Templates [步骤二：Generator 模板（java_sdk 组）]
> 要求：只改模板，不手写 `dist/java/`。

| 模板（目标态） | 产出 |
|---|---|
| `generator/templates/java_sdk/sdk.java.ejs` | `dist/java/<m>/<SdkSurface>.java` |
| `generator/templates/java_sdk/jni.cc.ejs` | `dist/java/<m>/jni.cc` 或并入 native 目标 |
| `generator/templates/java_sdk/pom.xml.ejs` | `dist/java/<m>/pom.xml` |
| `generator/templates/java_sdk/OFSLError.java.ejs` | 4 字段异常类（可选独立文件） |

- [x] 同步 `idlc-schema-map.json` 与模板 header。
- [x] `<SdkSurface>` 公开类独占 `<SdkSurface>.java`；`<SdkSurface>` 使用 OpenFSN PascalCase，缩写段全大写；JNI glue 单独文件（§13.7）。
- [ ] 方法名、参数类型、参数顺序与 IDL / 其它 SDK 路径一致；`create()` / `destroy()` 生命周期。
- 预期：`emit:generator` 产出完整可用 Java 源 + JNI；`check:generator-template-contracts` 通过。

### step3JniBoundary [步骤三：JNI 边界实现要点]
> 要求：与 Node N-API 同级，只包装 C API。

|  concern | 规则 |
|---|---|
| 算法 | 只调 `ofsn_*`；禁 Java 重写（P4） |
| buffer | `byte[]` → 复制到 `ofsn_alloc` scratch → 调 C API → 复制出 → `ofsn_free` |
| 错误 | JNI 层读 `ofsn_status_t` → 抛 `OFSLError(module,code,name,message)` |
| 句柄 | `long` 或 dedicated 类型持有 opaque handle；禁跨模块传递 |
| 加载 | `System.loadLibrary` 路径须在 allowlist（`build/native/<m>/` 或 jar 内 `native/`） |

### step4NativeBuild [步骤四：Native + JNI 链接（目标态 T3）]
> 要求：与 crypto native 构建同源 Core。

- [ ] CMake / native 脚本增加 JNI 目标（如 `ofsl_<m>_java`）或链入现有 shared lib + 注册 JNI_OnLoad。
- [ ] `build-module-native.mjs --module <m>` 产出 JNI 可加载库。
- 预期：Java `create()` 可加载 native 并 `ofsn_<m>_create` 成功。

### step5Pack [步骤五：Maven 交付（目标态）]
> 要求：从注册表 `pack.kind: maven` 推导。

- [ ] `pom.xml` 坐标 `openfsn:ofsl-<module>`；platform classifier 携带 native lib。
- [ ] `sdk-packages` 读取 target 描述打包（T5）。
- 预期：消费者 `mvn` 依赖即可加载 allowlist 内 native lib。

### step6Matrix [步骤六：矩阵 tier-1 smoke]
> 要求：薄 adapter，无算法。

- [ ] `tests/framework/adapters/java.mjs` 复用 `subprocess-json`（T2）。
- [ ] 子进程驱动：Generator 模板 `matrix_driver/java.ejs` 或等价 main 类。
- [ ] `npm run test:matrix -- crypto -- --adapter=java`（JDK 可用时）。
- 预期：与 `vectors/*.json` 同向量 smoke；失败阻断 matrix tier-1，但不扩展 release tier-1。

## examples [示例]
> 要求：提供可验证示例。代码、命令或配置类指导应给出完整可运行示例；流程、协作或概念类指导应给出可执行场景示例。每个示例标注输入、操作和预期输出。

### exampleNativeLoad [示例：native lib 加载 allowlist]
> 要求：判定加载路径是否合规。

- 输入：开发者在任意目录放置 `libofsl_crypto.so` 并用绝对路径 `System.load`。
- 操作：对照 §13.6E 与注册表 `security.nativeLibAllowlistRoot`。
- 预期：判定为 **违规**；合法路径为 `build/native/crypto/` 或 Maven 包内 `native/linux-x64/` 等登记路径。

### exampleErrorMapping [示例：JNI 错误四字段]
> 输入：C API 返回 `OFSN_CRYPTO_ERR_INVALID_CIPHERTEXT`。
- 预期：Java 抛 `OFSLError`，`name` 来自 `ofsn_status_name`，非 Java 本地字符串表。

## safetyConstraints [安全约束]
> 要求：列出执行本教程时的禁止事项与安全注意点。每行写明禁止动作或风险点及对应的安全做法；明确不得在文档或示例中写入真实密钥、令牌、口令等敏感凭据。

| 禁止 | 原因 |
|---|---|
| Java 层实现 crypto 等算法 | P4 |
| 任意路径 `System.load` | E6 / allowlist |
| 依赖 `@openfsn/ofsl-runtime` 或 WASM | P8 |
| 手写长期 SDK 于 `sdk/` | H4 / P7 |
| `close()` / `dispose()` 生命周期别名 | §13.6D |
| 未登记 target 即宣称 Java SDK 已交付 | 注册表闭合 |

## validationCommands [验证命令]
> 要求：仅以描述性文本记录读者应自行执行哪些验证命令及预期结果。本节为纯说明，引擎不执行、不解析、不联网，不得演化为可执行槽位。每行写明验证目的与对应命令文本。

| 命令 | 说明 |
|---|---|
| `npm run emit:generator -- --module crypto` | 含 java 模板时 emit |
| `npm run check:generator-template-contracts` | map ↔ header |
| `npm run check:sdk-target-registry` | 目标态 T1 |
| `npm run test:matrix -- crypto -- --adapter=java` | matrix tier-1 smoke |
| `npm run build:native` | 当前 crypto；目标态 `build-module-native.mjs` |

**完成定义（Java 路径）**：

- [x] `java` target 在注册表且 `crypto` 模块已启用
- [x] Generator 已产出 `dist/java/crypto/Crypto.java` canonical `<SdkSurface>` 公开类
- [ ] JNI 只包装 C API；OFSLError 四字段
- [x] 矩阵 tier-1 smoke 可跑（环境具备时）
- [ ] E1–E8 工程自检（见 `AGENTS.md`）

## references [参考资料]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

本专册不引入外部 JNI / Maven 规范链接；实现规则以仓库内 SSOT 为准。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

| 文档 | 用途 |
|---|---|
| `SPEC-SDK.md` §13.6E | Java JNI 架构规范 |
| `spec-compiler/sdk-target-registry.md` | 注册表 SSOT |
| `SDK-Target-Registry-Development.md` | 通用登记流程 |
| `SDK-Runtime-Development.md` | 跨路径总册 |
| `modules/_tooling/sdk-target-registry-plan.md` | 里程碑 T3 |

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

**指南 active**；Java target 已在注册表启用，Generator 模板已产出 `dist/java/crypto/Crypto.java` canonical `<SdkSurface>` 公开类、`jni.cc`、`MatrixMain.java`、`OFSLError.java` 与 `pom.xml`。OpenFSN canonical `<SdkSurface>` 生成状态已落地；剩余未完成边界收束为 Maven / native classifier 打包、发布交付目录与更完整的矩阵验收。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

与当前 Generator 产物对齐：Java `<SdkSurface>` 生成已完成，后续目标是收束 Maven / native classifier 打包、发布交付目录与矩阵验收缺口。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Java SDK（JNI）Generator 模板、CMake `ofsl_crypto_jni`、`java` matrix tier-1 smoke 与 canonical `Crypto.java` 产物已落地；剩余缺口为 Maven / native classifier 打包、发布交付目录与 release tier-1 升格（如需，须另走 RFC）。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-06-29 | 根据 `dist/java/crypto/Crypto.java` 与 RFC 0002 Scope A 证据，更正 Java `<SdkSurface>` 迁移状态为 Generator 已落地，并将 Java 从旧 matrix tier-2 口径更新为 crypto matrix tier-1；剩余缺口限定为 Maven / native classifier 打包、发布交付目录与 release tier-1 升格。
- 1.2 | 2026-06-28 | Java 模板目标态同步 OpenFSN canonical `<SdkSurface>` 命名；当日 currentStatus 记录迁移前状态，后续 1.3 已更新为 Generator 产物落地。
- 1.1 | 2026-06-27 | currentStatus 对齐 T3 代码落地（模板/JNI/java adapter/smoke）。
