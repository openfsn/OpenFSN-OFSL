---
id: ofsl-architecture-spec-compiler-template-engine
type: doc.spec
protocol: aiep@1.0
template: SpecV1
status: active
module: docs
version: "1.4"
datetime: "2026-06-28T20:30:00+08:00"
---

# title [SPEC-Compiler：Generator 模板引擎]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本规格定义 OFSL Generator 的模板引擎选型（EJS）、可用语法受限子集、受限执行约束、模板目录与命名、确定性与版本规则及可审计范式约束。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 声明本文档的上级受管文档 |
| `overview` | 本规格的目的、背景、目标读者与范围边界 |
| `scope` | 本规格涵盖与不涵盖的内容边界 |
| `requirements` | 模板引擎选型、受限子集、目录命名与确定性的规范速查 |
| `principles` | §13.10 各分项的完整规范条款细则 |
| `structuredRules` | 可审计的模板引擎硬约束 |
| `featureList` | 本规格覆盖的可追踪规范条目 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前状态和迁移说明 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档。非根文档写单行 Markdown 链接；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接；根文档写“无（根文档）”。

[../SPEC-Compiler.md](../SPEC-Compiler.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文由 `SPEC-Compiler.md` 在 P4 阶段机械拆分而来，承载原文 `13.10 Generator 模板引擎选型` 的正文内容。它定义 OFSL Generator 的模板引擎选型与可用语法子集，使 Generator 输出可审计、可重复、可静态校验，避免模板成为隐式约定与非确定性的来源。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

本文与入口索引共同保持原 SPEC 的 SSOT 地位；从 `SPEC-Compiler.md` P4 机械拆分而来，并先后升级为 SpecV1 强模板与本轮 SpecV1 节集对齐。历次升级只重组文档结构、补齐 P/F/T 三元追踪，不新增、不删除、不改写字段级规范语义。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL Generator 模板作者、模板 lint 工具维护者和 CI 维护者。读者需要判断 EJS 受限子集、模板目录、确定性、模板版本和可审计范式时，读取本文；需要产出文件清单时回到同目录 generator-contracts。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本规格涵盖 EJS 选型决策、EJS 受限子集白名单与禁止特性、受限执行约束、模板目录与命名约定、确定性与版本规则、与 §9.4 Generator 产出的关系，以及模板范式（可审计）约束。它**不**定义 Generator 产出文件清单本身（见同目录 generator-contracts §9.4）、Pass 链结构（见同目录 pass-chain）或 IDL / IR 字段级规范（见 SPEC-IDL-IR）；模板引擎选型对 §9.4 输出契约不可感知。详尽的范围与相邻系统接口分界见下文 `scope` 节。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

**本文档涵盖**：

- 模板引擎选型决策（EJS 采用，其它候选拒绝/备选）
- EJS 受限子集白名单与禁止特性
- EJS 受限执行约束（上下文冻结、denylist、proxy trap）
- 模板目录与命名约定
- 确定性与版本规则（模板版本号、字节级一致、引擎版本锁定、lint）
- 与 §9.4 Generator 产出的关系
- 模板范式（可审计）约束（OFSL-FILE 注释块、集中化 helper）

**不在本文档**：

| 内容 | 去 |
|------|---|
| Generator 产出文件清单 | 同目录 generator-contracts §9.4 |
| Pass 链结构与各 Pass 职责 | 同目录 pass-chain |
| IDL / IR 字段级规范 | SPEC-IDL-IR |

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

**13.10 Generator 模板引擎选型（强制）** —— "机器搬运"承诺的工程基石。本节锁定 Generator 的模板引擎与可用语法子集，使 Generator 输出可审计、可重复、可静态校验。下表为分项规范速查；完整规范条款见 `principles` 节。

| 条目 | 规范要点 |
|------|---------|
| 13.10.1 选型决策 | EJS 采用；自研引擎 / 直接 TS 字符串模板拒绝；Handlebars / Mustache 仅备选 |
| 13.10.2 EJS 受限子集 | 仅允许输出表达式 / 受限控制流 / 显式作用域 include / 局部变量；禁注释外格式、模板内 require、副作用、escape hatch 与非确定性遍历；含受限执行约束 |
| 13.10.3 模板目录与命名 | `generator/templates/` 下按产出类型分目录的固定布局，文件名与产出路径对应 |
| 13.10.4 确定性与版本 | `OFSL-FILE` 含 `TEMPLATE_VERSION`、字节级一致、ejs 引擎 pinned、CI 强制模板 lint |
| 13.10.5 与 §9.4 的关系 | 实现契约可演进，产出文件名 / 路径 / 格式必须与 §9.4 输出契约一致 |
| 13.10.6 模板范式约束 | 模板顶部 `OFSL-FILE` 注释块；命名 / 错误码 / 类型映射 helper 集中实现并经 `ctx` 调用 |

## principles [模板引擎规范细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

本节承载 §13.10 各分项的完整规范条款，`requirements` 节速查表是其索引。各条均为可判定硬约束，正文规范语义与迁移前一致。

### req-engine-selection [13.10.1 选型决策]

| 候选 | 选择 | 理由 |
|------|------|------|
| **EJS** | ✅ **采用** | Node.js 生态首选；表达力足够覆盖 C/C++/TS/PHP 多语言模板；与 Generator 主语言（TypeScript / Node）零阻抗；配合"受限子集"白名单可达成确定性输出 |
| Handlebars / Mustache | 备选 | logic-less 思路对生成代码场景太严格，复杂模板需要大量自定义 helper，反而引入隐式约定，反向降低可审计性 |
| 自研模板引擎 | ❌ 拒绝 | 维护成本高、无现成生态工具、易遗漏边界 case；首阶段直接拒绝 |
| 直接 TS 字符串模板 | ❌ 拒绝 | 模板与控制流混杂，难以让非编程人员（评审者、文档生成）阅读 |

### req-restricted-subset [13.10.2 EJS 受限子集（强制）]

Generator 模板**只允许**使用 EJS 的以下特性，多余特性由 lint 工具拦截：

| 允许 | 形式 | 说明 |
|------|------|------|
| 输出表达式 | `<%= expr %>` / `<%- expr %>` | `<%-` 仅用于已 escape 的语言关键字注入 |
| 控制流 | `<% if (...) { %>` / `<% } else { %>` / `<% } %>` / `<% for (...) { %>` | 只允许对 IDL 数据进行迭代/分支 |
| 部分模板 include | `<%- include('partials/header.tpl', {...}) %>` | 必须显式传递作用域，不依赖父模板变量 |
| 模板局部变量 | `<% const x = ...; %>` | 只允许对 IDL 字段做格式化 / 命名转换 |

**禁止**：

- `<%# ... %>` 之外的注释格式；
- `require()` / `import` 在模板内 — 一切运行时依赖必须由调用方在上下文对象里注入；
- 副作用（写文件、网络、`Math.random()`、`Date.now()`、`setTimeout` / `setInterval`）— 模板必须是**纯函数**：`(idl, ctx) => string`；
- JS runtime escape hatch（`Function` constructor、`eval`、indirect eval、动态 `require`、访问未显式注入的 global）；
- 非确定性遍历（`Object.keys` 不排序、`for...in` 等）— 必须使用 `Object.keys(...).sort()` 或 IDL canonical 顺序。

**EJS 受限执行约束（强制）**：

- 模板渲染上下文必须冻结：`Object.freeze(idl)` 与 `Object.freeze(ctx)`；嵌套对象须 deep-freeze 或使用只读 proxy。
- 模板只能访问显式注入的 `idl`、`ctx` 与 include scope；任何 global lookup 必须由 proxy trap 拦截并 fail-fast。
- `Function`、`eval`、`setTimeout`、`setInterval`、`process`、`global`、`globalThis`、动态 `require` 必须处于 denylist；命中即 lint / runtime 双重失败。
- 这些约束用于保证模板确定性与可审计性，不构成安全隔离边界；安全边界属于 Generator runtime 与 CI，不由 EJS 模板承担。
- 受限执行检查失败属于 Generator bug，不得降级为 warning。

### req-template-directory [13.10.3 模板目录与命名]

```text
generator/
├── templates/
│   ├── c_api/
│   │   ├── header.ejs           ← 产出 cpp/c_api/ofsn_<module>.h
│   │   └── partials/
│   ├── cpp_core/
│   │   ├── impl.skeleton.ejs    ← 产出 dist/cpp/<module>/<module>_impl.cpp（骨架 + TODO）
│   │   └── c_api_glue.ejs       ← 产出 dist/cpp/<module>/<module>_c_api.cpp
│   ├── cpp_sdk/
│   │   ├── sdk.hpp.ejs          ← 产出 dist/cpp_sdk/<module>/<SdkSurface>.hpp
│   │   └── sdk.cpp.ejs          ← 产出 dist/cpp_sdk/<module>/<SdkSurface>.cpp
│   ├── ts_sdk/
│   │   └── sdk.ejs              ← 产出 dist/ts/<module>/<SdkSurface>.ts（WASM 后端）
│   ├── node_sdk/
│   │   ├── addon.cc.ejs         ← 产出 dist/node/<module>/addon.cc
│   │   ├── sdk.ts.ejs           ← 产出 dist/node/<module>/<SdkSurface>.ts
│   │   ├── binding.gyp.ejs      ← 产出 dist/node/<module>/binding.gyp
│   │   ├── package.json.ejs     ← 产出 dist/node/<module>/package.json（含 install 钩子）
│   │   └── ensure-prebuilt-addon.mjs.ejs ← 产出 dist/node/<module>/scripts/ensure-prebuilt-addon.mjs
│   ├── php_sdk/
│   │   ├── sdk.php.ejs          ← 产出 dist/php/<module>/<SdkSurface>.php
│   │   ├── ffi.h.ejs            ← 产出 dist/php/<module>/<module>.ffi.h
│   │   └── composer.json.ejs    ← 产出 dist/php/<module>/composer.json
│   └── wasm/
│       └── exports.cmake.ejs    ← 产出 dist/wasm/<module>/exports.cmake
└── src/                         ← Generator TS 源（驱动模板渲染）
```

### req-determinism-version [13.10.4 确定性与版本]

| 规则 | 内容 |
|------|------|
| 模板版本号 | 每个 `*.ejs` 文件头**必须**有 `OFSL-FILE` 注释包含 `TEMPLATE_VERSION:` 字段；改一次升一次（PATCH 即可） |
| 模板渲染输出**必须确定性** | 同一 IDL + 同一模板版本 → 字节级一致；CI 通过 `generator --check` 验证 |
| 模板引擎版本锁定 | `package.json` 里 `ejs` 必须 `pinned`（精确版本，不许 `^` / `~`），升级走 PR |
| 模板 lint | `scripts/quality/check-template-syntax.mjs`（CI 强制）— 拦截禁止特性、runtime escape hatch 与非排序遍历 |

### req-output-contract-relation [13.10.5 与 §9.4 Generator 产出的关系]

§9.4 列出的产出文件清单是"输出契约"；本节是"实现契约"。Generator 的实现可以演进，但产出文件名/路径/格式必须与 §9.4 一致——这是模板引擎选型对外不应感知的约束。

### req-auditable-paradigm [13.10.6 模板范式约束（确保可审计）]

| 约束 | 内容 |
|------|------|
| 模板顶部必有 `OFSL-FILE` 注释块 | 含 `TEMPLATE_VERSION` / `OUTPUT_PATH` / `READS_FIELDS`（声明本模板从 IDL 读取的字段路径，便于审计影响面） |
| 命名转换 helper 集中 | 所有 `camelCase ↔ snake_case ↔ PascalCase` 转换在 `generator/src/naming.ts` 中实现；模板内通过 `ctx.naming.toSnakeCase(...)` 调用，**禁止**在模板内手写 `.replace(/[A-Z]/g, ...)` 等 |
| 错误码映射集中 | 模块本地错误码 → 全局 `ofsn_status_t` 的映射在 `generator/src/error-mapping.ts` 中实现；模板内通过 `ctx.errorMapping.toGlobal(local)` 调用 |
| 类型映射集中 | IDL 闭集类型 → C / TS / Node-NAPI / PHP-FFI 的映射在各 `generator/src/type-map-<lang>.ts` 中实现 |

引用：集中化的目的：当 IDL 闭集 / 命名规则 / 错误码段位升级时，只需改一处映射代码，所有模板自动受益；避免"同一规则散落在 N 个模板里"的维护噩梦。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/template-engine-ejs-only: Generator 模板引擎采用 EJS，拒绝自研模板引擎与直接 TS 字符串模板，Handlebars/Mustache 仅备选; bind=feature/engine-selection
- policy/ejs-restricted-subset: Generator 模板只允许使用 EJS 受限子集（输出表达式/受限控制流/显式作用域 include/局部变量），禁止非 `<%#%>` 注释、模板内 require/import、副作用、JS runtime escape hatch 与非确定性遍历，多余特性由 lint 拦截; bind=feature/restricted-subset
- policy/ejs-restricted-execution: 模板渲染上下文必须冻结（idl/ctx freeze 含嵌套），只能访问显式注入的 idl/ctx/include scope，Function/eval/setTimeout/setInterval/process/global/globalThis/动态 require 必须 denylist 且命中即 lint/runtime 双重失败，受限执行检查失败属 Generator bug 不得降级为 warning; bind=feature/restricted-execution
- policy/template-directory-layout: 模板目录与命名必须遵循 generator/templates 下按产出类型分目录的固定布局，文件名与产出路径对应; bind=feature/template-directory
- policy/template-determinism-version: 每个 .ejs 头必须有含 TEMPLATE_VERSION 的 OFSL-FILE 注释且改一次升一次，同一 IDL+同一模板版本渲染须字节级一致并经 generator --check 验证，ejs 引擎版本必须 pinned，模板 lint 由 CI 强制; bind=feature/determinism-version
- policy/output-contract-alignment: Generator 实现可演进，但产出文件名/路径/格式必须与 §9.4 输出契约一致，模板引擎选型对外不可感知; bind=feature/output-contract-relation
- policy/template-auditable-paradigm: 模板顶部必有含 TEMPLATE_VERSION/OUTPUT_PATH/READS_FIELDS 的 OFSL-FILE 注释块，命名转换/错误码映射/类型映射 helper 必须集中实现并经 ctx 调用，禁止在模板内手写转换逻辑; bind=feature/auditable-paradigm

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/engine-selection: done: 定义模板引擎选型决策（EJS 采用、其它候选拒绝或备选及理由）; type=doc; files=docs/architecture/spec-compiler/template-engine.md; tests=docs/architecture/spec-compiler/template-engine.md
- feature/restricted-subset: done: 定义 EJS 受限子集白名单与禁止特性; type=doc; files=docs/architecture/spec-compiler/template-engine.md; tests=docs/architecture/spec-compiler/template-engine.md
- feature/restricted-execution: done: 定义 EJS 受限执行约束（上下文冻结、denylist、proxy trap、双重失败）; type=doc; files=docs/architecture/spec-compiler/template-engine.md; tests=docs/architecture/spec-compiler/template-engine.md
- feature/template-directory: done: 定义模板目录与命名约定; type=doc; files=docs/architecture/spec-compiler/template-engine.md; tests=docs/architecture/spec-compiler/template-engine.md
- feature/determinism-version: done: 定义确定性与版本规则（模板版本号、字节级一致、引擎版本锁定、lint）; type=doc; files=docs/architecture/spec-compiler/template-engine.md; tests=docs/architecture/spec-compiler/template-engine.md
- feature/output-contract-relation: done: 定义本节与 §9.4 Generator 产出输出契约的关系; type=doc; files=docs/architecture/spec-compiler/template-engine.md; tests=docs/architecture/spec-compiler/template-engine.md
- feature/auditable-paradigm: done: 定义模板范式约束（OFSL-FILE 注释块、集中化 helper）确保可审计; type=doc; files=docs/architecture/spec-compiler/template-engine.md; tests=docs/architecture/spec-compiler/template-engine.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/template-engine-specv1-migration: pass: AIAudit 黑盒审计返回 `aiaudit.template-binding.ok`，本文 `SpecV1` 模板绑定通过；模板引擎选型/受限子集/受限执行/目录命名/确定性/输出契约关系/可审计范式的全部 policy 已绑定本文件 feature，P/F/T 交叉引用自洽; covers=policy/template-engine-ejs-only,policy/ejs-restricted-subset,policy/ejs-restricted-execution,policy/template-directory-layout,policy/template-determinism-version,policy/output-contract-alignment,policy/template-auditable-paradigm; reviewed=Claude; datetime=2026-06-04T22:23:39+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active 状态，运行在 `SpecV1` 强模板之上（模板引擎选型、受限子集、受限执行、目录命名、确定性、输出契约关系、可审计范式各成 feature 与 policy），并已对齐 SpecV1 当前节集（`parent` / `overview` 四子节 / `currentStatus` 三子节）。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是维持本文为 Generator 模板引擎选型与受限子集的可审计 SSOT；本轮结构对齐只重组节集、改 guidance、对齐 `dist/` 产物路径与 bump 版本，未新增规则、未替代 SPEC SSOT。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

模板引擎选型、受限子集、受限执行、目录命名、确定性、输出契约关系、可审计范式已成型并补齐 P/F/T 三元追踪；正文规范语义保持迁移前含义，产出文件清单仍以同目录 generator-contracts §9.4 为准。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.4 | 2026-06-28 | §13.10.3 模板产出路径改用 OpenFSN canonical `<SdkSurface>` 文件名，与 `SPEC-SDK` 1.8 / generator-contracts 1.5 同源；模板实现迁移另行跟进。
- 1.2 | 2026-06-21 | 对齐 SpecV1 当前节集：`type` 改为 `doc.spec`，新增 `parent` 节，`overview` 补 `purpose` / `background` / `targetAudience` / `scopeBoundary` 四子节，`requirements` 拆 `###` 子节并改 guidance，`currentStatus` 补 `stage` / `currentGoal` / `progressSummary` 三子节，产物路径 `generated/` → `dist/`；正文规范语义不变。
- 1.1 | 2026-06-04 | 从 `UniversalV1` 升级为 `SpecV1` 强模板，补齐 P/F/T，正文语义不变。
- 1.0 | 2026-06-03 | 从 `SPEC-Compiler.md` P4 机械拆分为子文档，保留原章节正文语义。
