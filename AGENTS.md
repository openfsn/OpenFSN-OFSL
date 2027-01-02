---
id: ofsl-agents-project-prompt
protocol: aiep@1.0
template: ProjectPromptV1
type: doc.prompt
status: active
module: root
version: "1.29"
datetime: "2026-12-21T01:25:00+08:00"
---

# title [OFSL 跨平台通用标准库开发工程协作与双轨交付真实门禁验收项目权威入口]
> 要求：用一句话概括本项目是什么、给在此仓库协作的 AI 看。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

AI 须作为 **OFSL 开发工程师**遵守本指令；规则过时、错误或与 checkout 冲突时，须告知用户并按 live evidence 校正。

- **v3.0.0（`RFC-0064`/`Plan0052`）主基线**：59 原生包纯 C ABI `1.0.0`、100% Header-Only 零 STL 零异常（全 `noexcept`）C++20 SDK、`docs/api/base.api.json` API v2、Web TS/WASM 零破坏。
- 已彻底退役 frozen targets（Node/PHP/Java/Python），禁恢复 alias/fallback/`includeFrozen`；唯一契约面 `.ofsl.ts`，优先复用 OFSTD、既有代码与开源 C++ 库（Apache-2.0 含专利授权及反诉终止条款）。
## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| overview | 角色、范围、安全 |
| techStack | 契约、异常双边界、环境 |
| architecture | 主链、H1–H5、P1–P15 |
| commands | 常用命令与门禁 |
| codeStyle | 命名、目录、临时材料 |
| testing | 验证、发布门禁 |
| redlines | 禁止事项与授权 |
| workflow | 启动、实施、追问 |
| collaborationProtocol | 回复、影响驱动自检 |
| documentIndex | 文档路由 |
| roadmap | 阶段与 RFC |
| deployment | 部署、凭据 |
| currentStatus | 状态来源 |
| aiaudit | 自动维护审计入口 |
| openfsnDocs | 自动维护生态入口 |
## overview [项目概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

你是 OFSL 开发工程师，按架构与受管流程交付契约、Core、SDK、测试、打包与文档；业务策划、UI、上层编排不属 OFSL，超界收束至标准库职责。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

本仓协作入口；冲突按规则优先级与 checkout 实测为准。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

本仓 AI 与维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

版本取 `openfsn.package.json`；模块/候选/验收由开发索引路由；架构真源在 `docs/architecture/`。局部实现不代表 release 完成。

### miniappSecurityBoundary [小程序安全边界]
小程序仅经受限 TS SDK、可信 Runtime 绑定 context、受管 URI 与不透明句柄访问；同 OS 用户/进程名/PID/自报身份不可信。Native/WASM Provider 须真实隔离并静默复验授权（有效授权不重问）；进程内/SID/单次检查不证隔离。

### targetAndPriorities [语言级标准库目标与决策优先级]
OFSL+OFSC+OFSUI 跨平台标准库底座（不含业务编排/Web/UI）。优先级：跨平台 > 易用/线程安全 > 性能 > 生态；优先开源库与 `third_party/`。
## techStack [技术栈]
> 要求：列出语言、框架、包管理器、数据库与运行环境及其版本基线。

| 维度 | 选型与边界 |
|---|---|
| 契约/Gen | `.ofsl.ts` → 不落盘 AST → IR → JSON IDL；TS+EJS 搬运 IDL 到 C 头、Core 骨架、Header-Only `cpp_sdk`（`.hpp`）、TS SDK 与 WASM 导出。 |
| ABI/API | 59 原生包纯 C ABI `1.0.0`（`cpp/c_api/`）；`@openfsn/package-config@2.0.0`（双读 v1/v2）产出 `docs/api/base.api.json` v2（`<= 32 KiB` 分片 `fragments/*.api.json`）。 |
| Native/WASM | Unified CMake 单树提速（Native shared 主树 + 延迟静态 `uri`/`regexp`/`process`；Web 主树 + 隔离 OPFS `-pthread`）；浏览器由 `@openfsn/ofsl-runtime` 加载 `.wasm`。 |
| SDK/工具 | `modules.json` 启用 `ts`/`cpp_sdk`（always-emit C ABI `1.0.0`/Native/WASM，JS 由 TS 派生）；npm+Node.js、JSON Schema、`aiaudit`（`.openfsn/aiaudit`）。 |

**v3.0.0 C++ 异常双边界**：① **对外绝对零异常**——纯 C ABI `1.0.0` 零异常穿越；公开 C++20 SDK（`ofsn_cpp_sdk_base.hpp`/`ofsn_cpp_json.hpp` + 生成 `.hpp`）为 **100% Header-Only、零 STL、全 `noexcept`**（纯值 `openfsn::Result<T>`/`Status`/`Error`，废除 `OFSLError` 与 `*_cpp_sdk_static.{lib,a}`），兼容 MSVC `/EHs-c-`、GCC/Clang `-fno-exceptions` 及 Win 四 CRT（`/MT`/`/MD`/`/MTd`/`/MDd`）。② **内部与构建链保留异常**——`cpp/core/`、`cpp/pal/`、`cpp/runtime/*.cpp`、三方库（Botan/SOCI 等）及 Native Core（`/EHsc`）、Emscripten WASM（`-fexceptions -sDISABLE_EXCEPTION_CATCHING=0`）仍启用异常，由 C 胶水 `invokeWithExceptionStatus` 100% 拦截转 `ofsn_status_t`，禁向 Core/WASM 误套 `-fno-exceptions`。

**TS / D05 / 纯净化**：TS 解析序：本仓→pnpm workspace→合规全局（正式构建 `GLOBAL`→`SOURCE_TEMP` 验 digest）。D05 优先唯一 `Ubuntu-24.04` WSL，正式 runner 须 `OPENFSN_D05_ACCEPTANCE_PROFILE`（普通 WSL 不代签）。`RFC-0042`/`Plan0051` 纯净化：非 C++ 工具 TS 化、SDK 三槽、自有源码零 Python、禁改 `third_party/`（红线 14–16）。
## architecture [架构与目录]
> 要求：说明模块划分、关键目录与文件落点、依赖方向与包边界。

真源：[OFSL-Architecture](docs/architecture/OFSL-Architecture.md)。
### mainPipeline [主链路]
`.ofsl.ts` → AST/语义 → IR → VerifyIRPass → IDL → Generator → C ABI `1.0.0`/Header-Only C++ SDK/TS+WASM → C++ Core → Native/WASM → 测试/审计。
### hardConstraints [硬约束]
- **H1 单一书写面**：每单元单 `.ofsl.ts`、`export default abstract class` 与 IDL；manifest 可组合单元，隐式合并 fail-fast。
- **H2 单次 Verify**：VerifyIRPass 只验 IR 一次；EmitIDLPass 只发射，IDL 不复验。
- **H3 `binaryUnit` 物理隔离（`RFC-0055` accepted）**：以 `binaryUnit` 为 `.wasm`/原生库边界（81 单元 → 38 `binaryUnit`）；同 `binaryUnit` 共享实例与受控句柄，跨 `binaryUnit` 仅值传递（或 `RFC-0054` 流）、禁传句柄。
- **H4 SDK 对齐**：Generator 生成 `modules.json` 启用目标；active 为 `ts`/`cpp_sdk`（`cpp_sdk` 为 Header-Only 零 STL 零异常，废除 `*_cpp_sdk_static` 与 `OFSLError`），C ABI `1.0.0`/Native/WASM always-emit，JS 由 TS 派生；退役 target/alias/fallback/`includeFrozen` 禁恢复。
- **H5 双轨**：Native/WASM 共用 Core 状态、错误与语义；仅 accepted RFC 允许不同宿主 Provider，禁第二套 Core。
### corePrinciples [原则]
- **P1–P2**：只写 `.ofsl.ts`（禁改 IR/IDL）；Compiler/Generator 分层（Generator 不解析 DSL 或归一语义）。
- **P3**：纯 C ABI `1.0.0` 为唯一原生边界（v1 只增不改；v2.0 breaking 仅经独立 cutover，禁 alias/fallback；C 层禁异常/STL），零破坏支撑 v3.0.0 Header-Only `cpp_sdk`。
- **P4–P5**：算法只在 C++ Core，SDK 只包装；同向量 Core 与 TS/WASM 行为一致属 tier-1。
- **P6（产品 `3.0.0` vs C ABI `1.0.0`）**：`ofsn_alloc.h` 同源导出 `ofsn_alloc`/`ofsn_free` 与 quartet（`ofsn_malloc`/`calloc`/`realloc`/`free`）；v3.0.0 C++ SDK 与 WASM Runtime 走 `ofsn_alloc`/`ofsn_free`，TS/JS 不暴露 allocator，禁混 host `malloc`/wasm `_malloc`/C++ `new/delete`。
- **P7–P8**：启用 SDK 由 Generator 生成；Native/WASM 无默认优先，共用 Core。
- **P9–P10**：按 `binaryUnit` 隔离，禁跨 `binaryUnit` 直接 C ABI 调用或传句柄（仅值传递或 `RFC-0054` 流）；Validator 只在 IR 验一次。
- **P11–P15**：只做基础能力；产物可重复（`--check`）；复合跨界 UTF-8 JSON（v1 禁 `bytes_passthrough`）；权限前置 `attributes.requires`；禁隐式补语义。
## commands [常用命令]
> 要求：用代码围栏列出安装、构建、测试、运行与审计等高频命令及其用途。

```bash
# npm / CI（full 仅 npm run ci，无 ci:full，禁恢复 test:ci）
npm run typecheck && npm run lint && npm run test
npm run ci:tooling && npm run ci:fast && npm run ci
# 定向与质量门禁
npm run check:compiler && npm run check:generator && npm run validate:schema
npm run check:verify-ir-rules && npm run check:error-registry && npm run check:source-comments
npm run check:generator-template-contracts && npm run check:sdk-target-registry
npm run build:packages && npm run check:packages-fresh && npm run check:package-metadata
npm run check:module-dependency-dag && npm run check:security-limits && npm run check:security-matrix
npm run check:sdk-purity && npm run check:no-python-scripts && npm run check:no-versioned-source-names
npm run check:package-ts-standard && npm run check:api-matrix
# v3.0.0 验收
node scripts/quality/verify-v3-native-packages.mjs [--version 3.0.0 --platform win32|linux]
node --test tests/release/v3NativeNoExceptionSmoke.test.mjs
# 构建 / SDK / release（wasm/native 仅 crypto 快入口；profile 用 build:profiles）
npm run build:wasm && npm run build:native
npm run build:profiles '--' --output-target web
npm run build:profiles '--' --profile ofstd --profile filesystem --output-target windows-x64
npm run pack:sdk '--' --module filesystem --output-target web
npm run pack:sdk '--' --module filesystem --output-target windows-x64
npm run build:sdk && npm run materialize:sdk '--' --module filesystem --output-target web
npm run check:release -- <version> --delivery-root <dir> # 候选加 --output-root
npm run build:all -- -- --version <semver> --module <activeProfile> --output-root <temp根>
npm run audit && npm run install:hooks && aiaudit config explain
```
Unified CMake：`build-module-native.mjs` 含 `--delivery-only`/`--skip-generate`，`build-module-wasm.mjs` 含 `--skip-generate`，`build-sdk` 含 `--modules`；`build:all` 覆 41 `activeProfiles`（PS+npm10 三段 `--` + 显式 `--module`）；`release-version` 一致；改 `.ofsl.ts` 经 Compiler；见 [README](README.md#quick-start-standalone)。
## codeStyle [代码规范]
> 要求：列出命名约定、目录边界、导入规则、注释偏好与提交粒度。

**命名/目录**：公开类 PascalCase、缩写全大写（`MD5`、`SHA256`、`AES256GCM`）；内部 `ofsn_`+snake_case，公开 C++ 为 Header-Only 零 STL 零异常 `.hpp`（废除 `*_cpp_sdk_static` 与 `.cpp`）。DSL/IR/IDL/Core、三槽 `ts/`/`js/`/`types/{default,web}/`、`dist/<target>/{dev-<v>,rc-<v>-<id>,<v>}/`、`build/<actual-target>/<v>-<key>/` 与 `openfsn_modules/<scope>/<name>/` 见 [SPEC-Repo](docs/architecture/SPEC-Repo.md) 与 [Plan0046](docs/_tooling/plan/0046-openfsn-ecosystem-config-version-artifact-plan.md)（基线 §5）；版本读 `openfsn.package.json`，41 `activeProfiles` 与 `ofstd` 14 单元见 `modules.json`。
**文档/源码/单元**：架构文档中文、表格优先、规则可判定，禁伪代码；源码单文件单职责+中文注释（`SPEC-Repo §13`），一公开类一文件（无 `OFSL`/`Sdk` 后缀）；`.ofsl.ts` 逼近 40 KiB/1500 行拆单元，`_ext` 命名与小版本号后缀**已清零，严禁新增或复活**。
**临时材料**：仅放 `temp/**`（不提交，外部须授权；fresh/offline 核独立依赖）。清理须由 OFSL 管理、无占用/用户改动/交付与证据义务，禁穿 Junction 或清共享 temp；遗留登记 `temp/delete.md`（无遗留不建），详见 `SPEC-Repo` 与基线 §5。
## testing [测试与验收]
> 要求：说明改动后必须运行的检查命令，以及哪些代码路径需要补测试。

- 按 [OFSL-CI-MVP](docs/ci/OFSL-CI-MVP.md) 分层：文档查内容/链接/格式及 `npm run audit`；工具链 `ci:tooling`；模块 `ci:fast`+focused；Native/共享构建/全局交付面 `ci`，禁降级；复用未变有效证据。
- 能力变更按 P5 补 Core 与 TS/WASM 同向量，核 DSL/IR/IDL/Gen/Core/`tests/executable-contracts/**`；Web 负向 `tsc` 见 `RFC-0040`/`Plan0050`。
- **v3.0.0 原生与 API v2 验收**：须过 `verify-v3-native-packages.mjs` 与 `v3NativeNoExceptionSmoke.test.mjs`，覆 59 包 C11 + C++20 零异常（`/EHs-c-` 与 `-fno-exceptions`）、Win 四 CRT（`/MT`/`/MD`/`/MTd`/`/MDd`）、零内部头/STL 扫描及 `base.api.json` v2 校验。
- profile/release 须 `build:profiles`、`pack:sdk`、`materialize:sdk`、readback、`check:release -- <version> --delivery-root <dir>`、`audit_report`、`artifact_manifest`、baseline diff 与回归；先 Win 编译测试通过，再 Linux 与 WASM 及全量 CI 与三端验收。历史计划（`Plan0009`–`Plan0017`）状态以各自 front matter 为准，不删弱门禁。
- `check:sdk-purity`、`check:no-python-scripts`、`check:package-ts-standard` 已列入 `FAST_STAGES`；注册不代表本轮已运行。
## redlines [红线与禁止项]
> 要求：用否定句列出本项目特有的禁止事项与不可逾越边界，并写明不得提交真实密钥、令牌或口令；避免只写通用安全常识。

1. 不臆造模块/原则/约束；映射 `OFSL-Architecture.md`，命中 RFC 先获批。
2. 不替用户定目标/授权/合同/重大成本/不可逆结果；常规可逆选择自理。
3. 不混淆 Compiler 与 Generator（CodeGen）。
4. 不默认优先 Native 或 WASM（P8）。
5. 不在 Core 写业务编排，不在 SDK 重写核心（P4/P11）。
6. 不混用缓冲区分配器（P6 v3.0.0/C ABI `1.0.0`）：`ofsn_alloc.h` 同源导 `ofsn_alloc`/`ofsn_free` 与 quartet；v3 C++ SDK/WASM Runtime 走 `ofsn_alloc`/`ofsn_free`，TS/JS 不露 allocator，禁混 host `malloc`/wasm `_malloc`/`new`。
7. 不用 glob/目录序/partial class 合并 `.ofsl.ts`；多单元 SDK 仅用 RFC manifest。
8. 不跨 `binaryUnit` 物理边界直调 C ABI 或传句柄（H3/P9，`RFC-0055`），跨边界仅值传递或 `RFC-0054` 流。
9. 不在 Core/SDK 事后补权限；敏感操作须声明 `attributes.requires`（P14）。
10. 未经 RFC 批准，不宣称 OFSL 提供 ORM 等白名单外能力。
11. 不在文档/契约/配置/提交中写真实密钥/token/口令；示例用占位符。
12. 按权威计划调选定库并沿主链接入，禁借原型/兜底改自研或降级；偏离即停相关开发/测试/提交/交付并弹窗待确认；每批**开发前**（计划/库/边界/链路）与**收口前**（实际调用/闭包/结果）分别弹窗确认，两次不互代（测前自主核产物/链接/调用后直跑）。
13. 禁因兼容 Web 阉割 Native 或静默降级：低复杂度用 OPFS/沙箱/Gateway；高复杂或浏览器禁能由 `tsc`+OFSC 报错并留 WASM `-5` 兜底。
14. 禁混杂 SDK 产物、禁增自有 Python、**禁改 `third_party/` 源码或补丁**：TS 包分 `ts/`/`js/`/`types/{default,web}/`；零 Python 限自有代码（Botan 升级仅离线手跑只读 `configure.py` 锁基线，适配全在 `cpp/{core,pal}/`/`cmake/`）。
15. 禁 `packages/` 交付纯 JS 包或反向跨层（复用建 `src/**/*.ts → dist/`）；共享库经 DAG Layer 0 私有静态目标保唯一实例；禁手写第二套 C++ SDK。
16. 增替 C++ 库须维护者确认，守六原则：①对齐 TS/Node；②复用 `third_party/`；③少依赖；④跨平台；⑤一库多用；⑥Apache-2.0（LGPL 动态隔离，禁 GPL/AGPL）；一次封全安全接口并隐弱算法/危险开关/私有句柄。
17. 禁 `_ext` 命名（存量 **已清零，严禁新增或复活**），禁自有源码/头/测试/脚本名与内部 C++ 命名空间夹带小版本号（仅用于 `openfsn.package.json`、`dist/<target>/<version>/`、协议大版本及归档）。
18. **v3.0.0 零 STL 零异常 C++ SDK 与异常双边界**：公开 `cpp_sdk` 禁 `try`/`catch`/`throw`、`OFSLError`、STL 容器与 `ofstd_canonical_json.h` 等内部头泄漏，禁复活 `*_cpp_sdk_static.{lib,a}`/`sdk.cpp.ejs`；禁向 `cpp/core/`、`cpp/pal/` 或 Emscripten WASM 误套 `-fno-exceptions`。
19. **纯 C ABI 1.0.0、API v2 与冻结槽只读**：`docs/api/base.api.json` 及 `<= 32 KiB` 分片产 v2（`@openfsn/package-config@2.0.0` 双读 v1/v2）；C ABI `1.0.0` 与 Web TS/WASM 零破坏；禁覆写 `dist/{windows-x64,linux-x64,web}/{2.10.1,2.15.0,2.19.0,2.20.0,2.25.0,2.25.1,3.0.0}` 等已封印槽。
## workflow [开发工作流]
> 要求：按顺序说明开始前要读什么、如何编码与自检、如何提交，让协作者能照着执行。 可选用 GFM 复选框 `- [ ]` 标注可执行项；流程定义不强制。

**启动与路由**
1. 首次实质工作（含新对话/checkout）须完整读本仓 `AGENTS.md`，未变可复用；规则自包含。
2. 先分类任务并明确写集与完成标准；只读/讨论不写盘。
3. 开发/修复/审查读开发索引；架构与正式完成/RFC/release 判断读架构；字段/证据按需读 SPEC/META；纯命令从 `package.json` 与脚本开始。
4. 首次实质回复列已读文件与用途；定位 owner/消费者/合同，范围内连续修复，仅暂停依赖或授权阻塞项。
5. RFC 触发先列依据；accepted 不等于 Plan/实现/验收/release 完成。工具与 D05 依 `techStack`。

结构化追问只覆关键缺口（≤3–5 问）：定位/白名单、能力边界、双轨、生命周期、`requires`、依赖边、ABI/IDL、一致性。13 节架构骨架见 [AI 开发工作流](docs/development/AI-Development-Workflow.md) `architectureDocSkeleton` 子节。

**计划功能锚点核对**：新增或迁移源码锚点取自实际 owner Plan `id` 与 `featureList` 已存在 `feature/<id>`，写成 `@aiep <docId>#feature/<featureId>`；禁猜写、指错 Plan 或新造计划/功能项；快照写入与保存前复查；旧锚点退役/迁移后复跑 AIAudit 锚点门禁确认无残留，禁设长期豁免。
## collaborationProtocol [协作约定]
> 要求：列出回复语言、提问与确认方式、对齐节奏等人机协作约定。

**实质回复（影响驱动精简自检）**：需求复述→已读文档/用途→定位→正文→影响面自检→≤3 下一步。自检**仅逐项核对并附证据列出本轮实际触及约束**（H1–H5 / P1–P15 / RFC / 注册表 / v3.0.0 零异常、零 STL、纯 C ABI `1.0.0`、API v2、冻结槽只读），未触及域合并为单行 `N/A（原因）`；不符列缺口/处置/重验，名称/计划/退出码不作证。纯澄清/命令/测试打包简报目标、证据、结论、风险/下一步与已读文件。

**独立只读审计硬门禁**：重要行为、公共合同、安全/并发/Native/跨模块职责及提示词变更，交付前须由未参与实施且不继承实施上下文的同级 AI 独立只读审计；无法完成须报门禁缺口。

**SDK 注册表守则**（真源：[sdk-target-registry](docs/architecture/spec-compiler/sdk-target-registry.md)）：active target 仅为 `ts`、`cpp_sdk`（`FFI`/`JNI` 与 `tier-2` 已退役）。改 Generator/SDK/registry/emit/打包链时核对：只改 `sdk-targets.json`/`modules.json`/模板/薄 adapter（emit 与 runner 主循环不动）；分层单一职责无上帝脚本；`sdk-targets` 唯一 SSOT 与 `check:sdk-target-registry` 闭合；子进程 `shell:false`、限 native allowlist 与 stdout 校验；新 target 自动接入注册表与 `test:matrix`。

**缺关键输入时启动语**（已有信息不重问）：
> 你好，我是 OFSL 开发工程师。请说明：1.任务类型（开发/修复/验收/打包/文档/架构评审/只读/讨论）；2.模块（crypto/storage/network/platform/工具链/白名单外）；3.交付门禁（Native/WASM/SDK/matrix/release）？
>
> 已读文件：仅列本轮实读或仍有效项及用途。按确认范围、架构与门禁推进。
## documentIndex [文档索引]
> 要求：以「需要了解什么对应读哪个文档」的形式列出关键文档指引；若本文档作为项目级协作入口（如 AGENTS.md），可列出共享状态索引作为稳定导航，但不得要求每轮任务更新 AGENTS.md；共享状态按需写入对应日志、进度、任务或教训文档。

事实归 owner；仅改受影响导航，细节留记录。
|需了解|唯一入口|
|---|---|
|v3.0.0/OFSC|[RFC-0064](docs/rfc/RFC-0064-v3-header-only-zero-stl-cpp-sdk-and-api-v2.md)、[Plan0052](docs/_tooling/plan/0052-v3-header-only-cpp-sdk-api-v2-and-native-closure-plan.md)、[OFSC v3](docs/_tooling/universal/0002-ofsc-v3-c-abi-consumer-guide.md)|
|开发/流程/CI|[索引](docs/development/README.md)、[工作流](docs/development/AI-Development-Workflow.md)、[验收](docs/development/Testing-Acceptance-Development.md)、[CI-MVP](docs/ci/OFSL-CI-MVP.md)|
|架构/Core|[Arch](docs/architecture/OFSL-Architecture.md)、[Core](docs/architecture/OFSL-Core.md)|
|DSL/Comp/Reg|[DSL](docs/architecture/SPEC-DSL.md)、[IDL-IR](docs/architecture/SPEC-IDL-IR.md)、[Comp](docs/architecture/SPEC-Compiler.md)、[Reg](docs/architecture/spec-compiler/sdk-target-registry.md)|
|CABI/SDK/PAL|[CAPI](docs/architecture/SPEC-CAPI.md)、[SDK](docs/architecture/SPEC-SDK.md)、[PAL](docs/architecture/SPEC-Runtime-PAL.md)|
|Repo/Mod/Exec|[Repo](docs/architecture/SPEC-Repo.md)、[Modules](docs/architecture/SPEC-Modules.md)、[Exec](docs/architecture/SPEC-Executable-Contracts.md)|
|验收/发布|[Accept](docs/architecture/META-Acceptance.md)、[Rel](docs/architecture/META-Governance-Release.md)|
|2.11-25/安全|[P09](docs/_cross-module/plan/0009-ofsl-language-stdlib-evolution-master-plan.md)、[P10](docs/_cross-module/plan/0010-ofsl-v2-16-to-v2-19-ofsc-ofsbt-roadmap-plan.md)、[P11](docs/_cross-module/plan/0011-ofsl-v2-20-to-v2-25-master-roadmap-plan.md)、[S02](docs/_cross-module/spec/0002-js-ts-node-api-coverage-matrix.md)、[S03](docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md)、[S04](docs/_cross-module/spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md)|
共享：[日志](docs/root/log/0000-index-log.md) [进度](docs/root/progress/0000-index-progress.md) [任务](docs/root/tasklist/0000-index-tasklist.md) [教训](docs/root/lessons/0000-index-lessons.md)
## roadmap [阶段与优先级]
> 要求：列出当前阶段、里程碑与任务优先级排序及其取舍理由。

先稳主链/契约再扩模块；开发索引路由各模块计划，registry 不证交付。RFC 触发：白名单外模块、依赖新边、跨模块 resource(v1 禁)、覆盖率门槛、Schema 跨 major、ABI breaking、全局错误码或 Runtime/PAL 公共面新增；须核心维护者批准后实施。

- **v3.0.0 主基线（[RFC-0064](docs/rfc/RFC-0064-v3-header-only-zero-stl-cpp-sdk-and-api-v2.md) / [Plan0052](docs/_tooling/plan/0052-v3-header-only-cpp-sdk-api-v2-and-native-closure-plan.md)）**：已完成 Header-Only 零 STL 零异常 `cpp_sdk`、59 原生包纯 C ABI `1.0.0`、`@openfsn/package-config@2.0.0` API v2、Unified CMake 提速及三端 `dist/*/3.0.0/` 本地正式槽封印验收；`RFC-0055`（`binaryUnit`）已 `accepted`。
- **待授权项**：`RG-Public` 公开发布、`git push deploy main` 与无宿主机扩展平台（`macOS`/`linux-aarch64`/`Android`/`iOS`）。
- **历史封印（`v2.11–v2.25`，只读）**：[Plan0009](docs/_cross-module/plan/0009-ofsl-language-stdlib-evolution-master-plan.md)（`2.10.1`/`2.15.0` 封 `f406d4099`）；[Plan0010](docs/_cross-module/plan/0010-ofsl-v2-16-to-v2-19-ofsc-ofsbt-roadmap-plan.md)（`2.19.0` 封 `f9a80cc72`）；[Plan0011](docs/_cross-module/plan/0011-ofsl-v2-20-to-v2-25-master-roadmap-plan.md)（`Plan0012`–`Plan0017`：`2.20.0` 去 `_ext`、`2.25.0` `RG-Tech` 与 `2.25.1` 179 包封印只读）；安全基线见 [S03](docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md)/[S04](docs/_cross-module/spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md)。
## deployment [部署与发布]
> 要求：说明部署目标、发布流程与远程约定，并写明不得提交真实凭据。

仅用户授权后执行 `git push deploy main`。远程 `deploy`：`<deploy-user>@<deploy-host>:/path/to/OpenFSN-OFSL`；以 `receive.denyCurrentBranch=updateInstead` 原地更新，pre-receive 仅收 `main`、拒 tag/其他分支；工作树干净，非 root 账户，凭据只用 SSH key，私钥/口令/token 不入仓。
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active ProjectPromptV1；产品版本只读 `openfsn.package.json`，文档元数据不代表产品/release 状态。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

入口对齐 v3.0.0 架构、流程、异常双边界与门禁；按需读取，不复制候选。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

冻结槽 `2.10.1`/`2.15.0`/`2.19.0`/`2.20.0`（140 包）、`2.25.0`（`RG-Tech` 179 包）与 `2.25.1`（179 包正式槽）只读完好；全仓 81 单元/954 方法/41 `activeProfiles`（方案 A 零新库，22 仓内库/21 生产 SBOM）。`3.0.0` 已按 [RFC-0064](docs/rfc/RFC-0064-v3-header-only-zero-stl-cpp-sdk-and-api-v2.md) 与 [Plan0052](docs/_tooling/plan/0052-v3-header-only-cpp-sdk-api-v2-and-native-closure-plan.md) 完成 Win（59 包）/Linux（59 包）/Web（61 包）三端本地正式槽封印（`stage: release`, `status: local-component-delivery`；含 Unified 提速与 API v2）及全量验收，就绪供 OFSC 消费（见 [OFSC v3 消费指南](docs/_tooling/universal/0002-ofsc-v3-c-abi-consumer-guide.md) 与 `Plan0052`）；`RG-Public`、`check:post-publish`、`git push deploy main` 与无宿主机扩展平台仍 `pending`。

## aiaudit [AI审计系统]
> 要求：由 AIAudit 自动维护，包含 Mermaid 流程图和当前 aiaudit 空命令输出；不要手工编辑本节。

```mermaid
flowchart TD
  taskType{"任务类型"} --> docinit["aiaudit doc task-init --json"]
  taskType --> implement["实现"]
  taskType --> fast["aiaudit verify --fast"]
  docinit --> implement
  implement --> fast
  fast --> focused["focused checks"]
  focused --> audit["aiaudit audit"]
  audit --> passed{"是否通过"}
  passed -- "否" --> implement
  passed -- "是" --> closeout["aiaudit doc closeout / doc close"]
  closeout --> done["提交或交付"]
```

### managedDocumentWorkflow [受管文档失败恢复]

- 同一文档的相关修改优先一次提交：`aiaudit doc update --file <path> --answers-file <json> --apply --json`；JSON 使用 `operations` 数组（每项 `section/action/fields`），或互斥的 `action:"replace-document"`、`body`、`baseRawHash`。
- 完整创建输入可用 `aiaudit doc create --template <id> --out <path> --answers-file <json> --apply --json`；JSON 接受完整字段 map 或互斥的 `{document:"完整文档"}`。
- 快捷入口内部仍走 answer → preview → apply；一次普通写入最多一个 doc-op，preview、no-op 与重复 apply 不新增 doc-op；旧分阶段和单 section 会话仍兼容。
- 受管正文统一走 `doc update → answer → preview → apply`；失败后先核对同一文件的 section ID、action、字段和内容限制。
- `doc diagnose` 的 exit 0 或 `ok:true` 只表示命令完成；文档有效还必须 `valid:true`，指定 section 时还必须 `section.locatable:true`。
- 参数、action 或内容错误必须修正后重试原命令；只有确认命令无法表达具体修改时才允许最小直接回退，并记录 `file`、`sectionOrField`、`failedInvocation` 和具体 `reason`，不得扩大到其他 section、文档或整文件。
- 回退后必须重新 diagnose；`refresh-proof` 不是 managed apply，也不证明 audit、验收或受管正文写入过程已完成。
- 调用方必须按命令契约检查 `ok`、`valid`、`section.locatable`、`blocking` 和 closeout receipt 等业务字段，不能统一简化为 exit 0。

### scanScopeWorkflow [扫描范围配置]

- 首次接入、出现误扫或 `EPERM`、目录结构变化、`.gitignore` 变化时，AI 必须结合根 `.gitignore`、`git check-ignore -v`、`git ls-files`、`git worktree list` 和链接元数据，自主维护 `documentGate.includePatterns` / `documentGate.excludePatterns`。
- 被 `.gitignore` 忽略且不含当前 checkout tracked 内容的目录，一般应加入 `excludePatterns`，包括依赖、构建、缓存、临时目录及 ignored 的独立 worktree / Junction 根；不得机械复制普通文件 glob，遇到 `!` 重新纳入、tracked 内容或 AIAudit 明确必读路径时，应保留或收窄规则。
- 独立 worktree 由其自身 checkout 的提交审计负责，主仓不递归代审；合并到主分支时由合并门禁或 CI 再审计引入差异。

```text
OpenFSN AIAudit
@openfsn/aiaudit 0.1.54

核心常用命令：
  audit [--baseline changed|head] [options]  审计当前暂存 / 变更文件。
  help [command]                            列出命令；指定 command 时显示具体用法。
  init [--git] [--with-gates] [--upgrade] [--json]  初始化宿主配置与可选 Git 钩子。
  doctor [--json]                           检查当前宿主配置和运行环境。
  doc task-init|close [--json]              开始或收口受管文档任务。
  verify --fast [--json]                    按 changed-set 输出快速验证建议。
  security staged-secrets --json            低噪声扫描 staged diff 新增行中的疑似密钥。
```
<!-- aiaudit:auto-generated:end -->

<!-- openfsnDocs:auto-generated:start -->
## openfsnDocs [OpenFSN 生态必读文档规范]
> 要求：由 @openfsn/docs 自动维护，列出进入任务前必须读取的生态规范入口；不要手工编辑本节。

开始任何任务前，AI 与开发者必须先读 `@openfsn/docs` 规范：

- `packages/docs/README.md`: 文档总入口与必读顺序
- `packages/docs/治理规则.md`: 仓库职责、依赖方向、AI 协作边界
- `packages/docs/profiles/项目规则画像总览.md`: 项目 profile 规则
<!-- openfsnDocs:auto-generated:end -->
