---
id: ofsl-development-sdk-target-registry-development
type: doc.guide
protocol: aiep@1.0
template: GuideV1
status: active
module: docs
version: "1.6"
datetime: "2026-06-29T00:00:00+08:00"
---
# title [SDK 目标注册表开发指南]
> 要求：用一句话概括本指导文档教什么、给谁看。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本指南教维护者与协作代理如何通过 **SDK 目标注册表** 增量交付 Java / Python（及未来）SDK 路径，并通用化 Generator emit、打包、构建与矩阵测试，避免每次新增 SDK 大改主链路。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级受管文档 |
| `overview` | 目的、背景、读者与范围边界 |
| `prerequisites` | 前置阅读与环境 |
| `steps` | 增量注册、Java/Python 落地、门禁与矩阵接入步骤 |
| `examples` | 注册 target、启用模块、跑 gate 的示例 |
| `safetyConstraints` | 禁止项与工程自检 E1–E8 |
| `validationCommands` | 真实 gate 与完成定义 |
| `references` | SSOT 与执行卡指针 |
| `currentStatus` | 当前实现态与缺口 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

教协作者按 **注册表增量** 扩展 SDK 交付面：新增 Java / Python 或未来路径时，只改 `sdk-targets.json`、`modules.json`、EJS 模板与薄 adapter，**不改** Generator emit 主循环与矩阵 runner 主循环。最优路径：先读架构 SSOT → 评估 RFC → 登记 target → 模板与 map → 门禁 → 矩阵 tier。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前 Generator 在 `generate-from-idl.mjs` 内联 18 个模板映射，与 `idlc-schema-map.json` 双份维护；SDK 打包在 `sdk-packages.mjs` 硬编码 `crypto` 与 node/ts 两轨。本指南与架构 SPEC [`spec-compiler/sdk-target-registry.md`](../architecture/spec-compiler/sdk-target-registry.md) 及执行卡 [`modules/_tooling/sdk-target-registry-plan.md`](modules/_tooling/sdk-target-registry-plan.md) 同源：本文负责 **怎么动手**，架构 SPEC 负责 **字段与规则真源**。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 Generator 维护者、SDK 路径维护者、矩阵测试维护者、CI 维护者与 AI 协作代理。读完后应能：新增一条 SDK target；为 `crypto` 启用 Java / Python；跑闭合门禁；判断改动是否违反 E1–E8 工程自检。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

| 覆盖 | 不覆盖 |
|---|---|
| 注册表 JSON 编辑与 Generator 去内联 | DSL / IR / IDL 语义变更 |
| Java JNI / Python ctypes 模板落地步骤 | C++ Core 算法 |
| 矩阵 adapter 注册与子进程基类 | L0 coverage / sanitizer |
| `check:sdk-target-registry` 门禁 | release gate 全矩阵数值 |

## prerequisites [前提条件]
> 要求：列出操作前必须具备的环境、工具、权限和知识。每项应可独立检查。

| 前提 | 判定 |
|---|---|
| 已读架构 SSOT | [`sdk-target-registry.md`](../architecture/spec-compiler/sdk-target-registry.md) |
| 已读执行卡里程碑 | [`sdk-target-registry-plan.md`](modules/_tooling/sdk-target-registry-plan.md) |
| 理解 map 与 target 分界 | `reads_fields` 只改 map；target 只引用模板 `path` |
| Java 路径（当前已启用） | JDK、JNI 构建已接入 CMake；`java` 为 crypto matrix tier-1 |
| Python 路径（当前已启用） | Python 3.x CLI、ctypes；`python` 为 crypto matrix tier-1 |
| 工程自检 | `AGENTS.md` E1–E8 |

**前置阅读表**：

| 文档 | 用途 |
|---|---|
| `SPEC-Compiler.md` → `sdk-target-registry.md` | 注册表字段与闭合规则 |
| `SPEC-SDK.md` §13.6E–F | Java / Python 路径规范 |
| `Generator-Development.md` | 模板与 map 修改纪律 |
| `SDK-Runtime-Development.md` | 各路径宿主与包装规则 |
| `matrix-test-framework.md` | 矩阵 adapter 与 tier |

## steps [操作步骤]
> 要求：按执行顺序列出步骤。每步包含操作说明和预期结果。复杂步骤用子节拆分。 可选用 GFM 复选框 `- [ ]` 标注可执行项；流程定义不强制。

### step0Rfc [步骤零：评估 RFC]
> 要求：RFC 触发条件须先记录决策。

- [ ] 若新增 `backend` 枚举值（如未来 `native_ruby`）或新增路径升为 tier-1，**先**在 `docs/rfc/` 记录 RFC 并获核心维护者批准；`crypto` 的 Java/Python matrix tier-1 已由 RFC 0002 Scope A 批准并落地。
- 预期：架构文档与 `META-Acceptance` tier 表述已同步。

### step1RegistryJson [步骤一：登记 sdk-targets.json（目标态 T1）]
> 要求：全局 target 定义。

- [ ] 在 `ofsl/registry/sdk-targets.json` 增加 target 条目（或 T1 脚手架文件首次创建）。
- [ ] 在 `templateGroups` 列出模板 path（与 `idlc-schema-map` 一致）。
- [ ] 设置 `matrixAdapter`、`matrixInvoke`、`matrixTierDefault`、`pack`、`buildRequires`、`security`。
- 预期：`validate:schema` 通过；target id 稳定且与 `distSegment` 一致。

### step2ModulesJson [步骤二：模块启用 modules.json]
> 要求：每模块子集。

- [ ] 在 `modules.<name>.sdkTargets` 追加新 target id。
- [ ] 更新 `matrix.tier1` / `tier2`（新增路径默认先 tier-2；`crypto` 的 Java/Python 已按 RFC 0002 Scope A 进入 matrix tier-1，`php` 仍为 tier-2）。
- [x] 填写 `build.wasm` / `build.native`（参数化脚本路径：`build-module-wasm.mjs` / `build-module-native.mjs`）。
- 预期：启用的 target 均为 `sdk-targets` 子集。

### step3Templates [步骤三：EJS 模板与 idlc-schema-map]
> 要求：与 Generator-Development 相同纪律。

- [ ] 新增 `generator/templates/java_sdk/` 或 `python_sdk/`（及可选 `matrix_driver/`）。
- [ ] 同步 `generator/src/idlc-schema-map.json` 每条模板的 `path`、`output`、`reads_fields`。
- [ ] 同步模板 header `OFSL-FILE` / `OUTPUT_PATH` / `READS_FIELDS`。
- 预期：`check:generator-template-contracts` 通过。

### step4GeneratorEmit [步骤四：Generator 注册表驱动 emit（目标态 T1）]
> 要求：禁止内联 templates 数组。

- [ ] `load-sdk-targets.mjs` 根据 module + `sdkTargets` 展开 `[template, output]`。
- [ ] `generate-from-idl.mjs` 调用 load 层；支持 `--module` / `--all-modules`。
- 预期：`emit:generator` 与 `check:generator` 行为与重构前字节级一致（crypto）。

### step5PackBuild [步骤五：打包与构建挂钩（T3–T5）]
> 要求：从注册表推导，不硬编码模块名。

- [x] `sdk-packages.mjs` 读取 `pack.kind` 生成 `javaPackage()` / `pythonPackage()`。
- [x] `build-module-native.mjs --module <m>` 构建 JNI / native lib。
- [x] CMake `ofsl_add_module` 从 `OFSL_MODULE` 推导 target 名。
- 预期：`pack:sdk` 可产出 Java / Python 交付物（tier-2 不阻塞 CI 时可为可选步骤）。

### step6WasmManifest [步骤六：WASM 构建与 manifest 同步（T6）]
> 要求：WASM 与 manifest 与 native 同级参数化。

- [x] `build-module-wasm.mjs --module <m>` 构建 `ofsl_<m>_wasm`；`build-crypto-wasm.mjs` 保留薄包装。
- [x] `modules.json` / manifest 的 `build.wasm` 指向 `scripts/wasm/build-module-wasm.mjs`。
- [x] `scripts/matrix/sync-manifest.mjs <module> [--check]` 从 `modules.json` 同步 manifest（保留 `adapters`）。
- [x] `package.json` 增 `sync:matrix-manifest`。
- 预期：`check:sdk-target-registry` manifest 比对通过；`npm run sync:matrix-manifest -- crypto --check` 无 drift。

### step7MatrixAdapter [步骤七：矩阵 adapter（T2–T4）]
> 要求：薄 adapter，复用子进程基类。

- [x] 实现 `tests/framework/adapters/subprocess-json.mjs` 与 `registry.mjs`。
- [x] `java.mjs` / `python.mjs` 仅配置 executable 与驱动路径。
- [x] 同步 `modules.json` matrix 段与（过渡期）`matrix.manifest.json`。
- 预期：`npm run test:matrix -- crypto -- --adapter=java` / `--adapter=python` 可调试（环境具备时）；当前 `java` / `python` 为 matrix tier-1，加载失败不得按 tier-2 skip 吞掉。

### step8Gate [步骤八：闭合门禁与 CI]
> 要求：注册表闭合为 tier-1 gate（目标态）。

- [ ] 实现并运行 `npm run check:sdk-target-registry`。
- [ ] 将门禁纳入 `npm run ci`（RFC 后或与 T1 同 PR，按执行卡节奏）。
- [ ] 完成时跑 `AGENTS.md` **E1–E8** 工程自检。
- 预期：孤儿 target、缺 adapter、map 漂移均 fail-fast。

### step9PathGuides [步骤九：按路径阅读专册]
> 要求：Java / Python 有独立开发指南，不重复总册细节。

- Java：继续 [`Java-SDK-Development.md`](Java-SDK-Development.md)（JNI 模板、Maven、java adapter）。
- Python：继续 [`Python-SDK-Development.md`](Python-SDK-Development.md)（ctypes、wheel、python adapter）。
- 预期：路径专册步骤与注册表登记一致，不手写 SDK 主体。

## examples [示例]
> 要求：提供可验证示例。代码、命令或配置类指导应给出完整可运行示例；流程、协作或概念类指导应给出可执行场景示例。每个示例标注输入、操作和预期输出。

### exampleAddPythonTarget [示例：登记 Python target（片段，目标态 JSON）]

```json
{
  "id": "python",
  "distSegment": "python",
  "backend": "native_ctypes",
  "templateGroup": "python_sdk",
  "matrixAdapter": "python",
  "matrixInvoke": "subprocess_json",
  "matrixTierDefault": 1,
  "pack": { "kind": "pypi" },
  "buildRequires": ["native"],
  "security": {
    "subprocessNoShell": true,
    "nativeLibAllowlistRoot": "build/native/<module>/",
    "maxSubprocessBuffer": 16777216
  }
}
```

- 操作：写入 `sdk-targets.json` 后，在 `modules.crypto.sdkTargets` 追加 `"python"`，`matrix.tier1` 追加 `"python"`（已由 RFC 0002 Scope A 覆盖首版 tier-2 默认）。
- 预期：`check:sdk-target-registry` 通过；`test:matrix -- crypto --adapter=python` 可加载 adapter（模板与 SDK 已落地）。

### exampleEngineeringSelfCheck [示例：PR 工程自检勾选]

完成 Java/Python 相关 PR 时，在 PR 描述或回复中勾选：

- [ ] E1 未改 emit / runner 主循环
- [ ] E2 注册表 / load / render / check / adapter 分层
- [ ] E3 每个新增 `.mjs` 单一职责
- [ ] E4 子进程路径复用 `subprocess-json`
- [ ] E5 map ↔ targets ↔ adapters 门禁闭合
- [ ] E6 `shell: false`、native allowlist
- [ ] E7 `php` tier-2 skip、Java/Python tier-1 fail-fast、JSON 输出校验
- [ ] E8 新 target 接入 registry check 与 matrix

## safetyConstraints [安全约束]
> 要求：列出执行本教程时的禁止事项与安全注意点。每行写明禁止动作或风险点及对应的安全做法；明确不得在文档或示例中写入真实密钥、令牌、口令等敏感凭据。

| 禁止 | 原因 |
|---|---|
| 在 `generate-from-idl.mjs` 内联新增 templates 行 | 违反注册表驱动（E1/E5） |
| 在 `sdk-targets` 写 `reads_fields` | 职责混淆 |
| 手写长期 Java/Python SDK 于 `sdk/` | 违反 H4/P7 |
| 子进程 `shell: true` | E6 |
| FFI/JNI 加载非 allowlist 路径的 `.so` | E6 |
| 跳过 `check:sdk-target-registry` 宣称完成 | E8 |

## validationCommands [验证命令]
> 要求：仅以描述性文本记录读者应自行执行哪些验证命令及预期结果。本节为纯说明，引擎不执行、不解析、不联网，不得演化为可执行槽位。每行写明验证目的与对应命令文本。

| 命令 | 当前态 | 目标态 |
|---|---|---|
| `npm run validate:schema` | 已存在；T1 纳入新 schema | 含 `sdk-targets` / `modules` schema |
| `npm run check:generator-template-contracts` | 已存在 | 须覆盖 java/python 模板 |
| `npm run check:generator` | 已存在 | 注册表驱动后仍须 P12 一致 |
| `npm run check:sdk-target-registry` | T1 已落地 | 注册表闭合 tier-1 |
| `npm run sync:matrix-manifest -- crypto` | T6 已落地 | 从 `modules.json` 生成 manifest；`--check` 比对 drift |
| `npm run test:matrix -- crypto` | 已存在（wasm/node/cpp/java/python/php） | 新能力红绿向量主入口 |
| `npm run ci` | 已包含 registry check 与 `test:matrix:crypto` | full profile fail-fast；`ci:fast` 跳过慢速 matrix |

**完成定义（本指南范围）**：

- [ ] `sdk-targets.json` / `modules.json` 与架构 SPEC 字段一致
- [ ] 增量注册步骤可复现（文档 + 门禁）
- [ ] Java/Python 模板与 SPEC-SDK §13.6E–F 一致（落地后）
- [ ] E1–E8 自检可逐条判定

## references [参考资料]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

本指南不引入外部注册表或包管理规范链接；字段与流程以仓库内架构 SSOT 为准。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

| 文档 | 用途 |
|---|---|
| [`spec-compiler/sdk-target-registry.md`](../architecture/spec-compiler/sdk-target-registry.md) | 架构 SSOT |
| [`sdk-target-registry-plan.md`](modules/_tooling/sdk-target-registry-plan.md) | 执行卡与里程碑 |
| [`matrix-test-framework.md`](modules/_tooling/matrix-test-framework.md) | 矩阵 adapter |
| [`Generator-Development.md`](Generator-Development.md) | 模板纪律 |
| [`SDK-Runtime-Development.md`](SDK-Runtime-Development.md) | 跨路径 SDK 总册 |
| [`Java-SDK-Development.md`](Java-SDK-Development.md) | Java JNI 落地专册 |
| [`Python-SDK-Development.md`](Python-SDK-Development.md) | Python ctypes 落地专册 |
| [`SPEC-SDK.md`](../architecture/SPEC-SDK.md) §13.6E–F | Java / Python 架构规范 |

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

**指南 active**；T1–T7 注册表、矩阵、Java/Python、build-module-*、sync-manifest 与 RFC 0002 Scope A 已落地；Java/Python 为 crypto matrix tier-1，`php` 仍为 tier-2。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

与执行卡对齐：维护 RFC 0002 Scope A 后的 matrix tier-1 闭合；release tier-1 不含 Java/Python，若要扩列须另走 release 级 RFC。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

`build-module-wasm.mjs`、`sync-manifest.mjs` 已落地；`ci` full profile 已包含 `check:sdk-target-registry` 与 `test:matrix:crypto`；Java/Python matrix tier-1 升格已按 RFC 0002 Scope A 落地，release tier-1 仍不扩 Java/Python。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.6 | 2026-06-29 | 按 live registry 与 RFC 0002 Scope A 修正 Java/Python tier 状态：Java/Python 已为 crypto matrix tier-1，`php` 仍 tier-2；release tier-1 不扩 Java/Python。
- 1.5 | 2026-06-29 | 同步当前 CI 与矩阵事实：`npm run ci` 已包含 registry check 与 `test:matrix:crypto`，新增能力红绿向量主入口为 `npm run test:matrix -- crypto`。
- 1.4 | 2026-06-27 | step6 T6：build-module-wasm、sync-manifest、sync:matrix-manifest；step 编号顺延。
- 1.3 | 2026-06-27 | step5 T5 勾选：build-module-native、ofsl_add_module、pack:sdk 注册表驱动。
- 1.2 | 2026-06-27 | currentStatus 对齐 T1 代码落地；T2 矩阵通用化为下一目标。
- 1.0 | 2026-06-26 | 首版：SDK 目标注册表开发步骤、Java/Python 落地顺序、E1–E8 自检与 gate 表。
