---
id: ofsl-rfc-0019-freeze-node-php-java-python-sdk-targets
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: accepted
module: _tooling
version: "1.2"
datetime: "2026-09-29T19:05:00+08:00"
superseded_by: "RFC-0029 (partial: frozen asset retention and compatibility entry points)"
---

# title [冻结 Node、PHP、Java 与 Python SDK Target]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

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

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSTD v0.8.0 完整 API 验收计划](../_tooling/plan/0031-ofstd-v0-8-0-full-api-acceptance-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

把OFSL v1默认开发与验收面收敛为C ABI、C++ SDK、TypeScript SDK、Native与WASM，同时保留Node/PHP/Java/Python既有源码、模板、脚本、测试和文档。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Plan0024–0030已用六target完成OFSTD v0.1–v0.7与release receipt。维护者明确批准Node/PHP/Java/Python暂停支持，默认生成、构建、测试、打包和release不再执行这些target。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

面向Generator/registry、SDK、Native/WASM、matrix、CI、package/release、Plan0031–0033与后续普通模块维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

只改变target支持状态和默认命令选择；不删除冻结语言资产，不改变DSL/IR/IDL、ofsn_* C ABI、C++ Core、内存机制、Native/WASM或v0.7 receipt。解冻须新RFC。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

核心结论：唯一sdk-targets.json将ts、cpp_sdk标记active，将node、php、java、python标记frozen；modules.json与默认Generator、matrix、CI、pack/materialize、release只选择active target，显式include-frozen兼容入口才可运行冻结路径。

C ABI/header/glue、Runtime与Core继续always-emit；C++ SDK走Native，TypeScript SDK走WASM并编译派生JavaScript，同一C++ Core同源构建双轨。后续模块使用既有类型/lowering时只手写.ofsl.ts契约与C++ Core。

supportStatus位于既有target registry。冻结模板组、adapter、pack descriptor和测试脚本保留；默认命令不得目录发现冻结产物，显式兼容命令不得复制runner、模板或Core。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 唯一registry标记active/frozen | 是 | 默认成本低且可恢复 | 需拆分命令 | 保留单一真源 |
| 删除四语言资产 | 否 | 仓库更小 | 丢历史且恢复成本高 | 违反保留要求 |
| 六target继续默认但允许skip | 否 | 改动少 | 仍耗时且门禁含糊 | 不满足冻结目标 |
| 新建精简Generator | 否 | 表面隔离 | 第二真源 | 违反H4/P7 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- 默认Generator、matrix、CI与release只处理两种SDK façade，降低构建和语言运行时成本。
- C++ Native与TypeScript WASM继续覆盖服务器、桌面、浏览器和JavaScript。
- 冻结资产保留，未来可在同一registry和模板链恢复。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- 冻结模板可能随active lowering演进而漂移。
- 旧脚本硬编码冻结target时可能继续耗时。
- 历史六SDK证据与当前两个active target可能被混淆。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- frozen明确不承诺持续兼容，解冻前统一生成并完整验收。
- 默认负例证明冻结进程未启动，兼容命令显式命名。
- Architecture/SPEC/Plan同时记录历史六端与当前active口径。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/active-sdk-targets: v1默认SDK target MUST仅为ts与cpp_sdk；C ABI always-emit、TS派生JS、Native/WASM MUST保留; bind=feature/registry-freeze,feature/default-pipeline
- policy/frozen-source-retention: 经RFC-0029部分取代；历史RFC/receipt/baseline MUST保留，Java/PHP/Python当前资产MUST删除，Node当前资产仅在OFSC consumer gate归零前保留; bind=feature/registry-freeze,feature/default-pipeline
- policy/single-target-registry: active/frozen状态MUST只登记于既有sdk-targets.json，禁止第二registry/Generator/Core; bind=feature/registry-freeze,feature/default-pipeline
- policy/explicit-frozen-compatibility: 经RFC-0029部分取代；OFSC consumer gate归零前仅Node MAY经显式include-frozen入口运行且不构成v1门禁，Node删除后该入口MUST删除; bind=feature/frozen-compatibility,feature/default-pipeline
- policy/unfreeze-rfc-required: 解冻任一target MUST新RFC并补完整生成、matrix与release证据; bind=feature/frozen-compatibility
- policy/future-module-authoring: 使用既有lowering的新模块MUST只手写ofsl.ts与C++ Core，Generator机械产出active边界; bind=feature/default-pipeline

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted 的历史冻结基线；已由 RFC-0029 部分取代。默认 pipeline 仍收敛到 `ts` / `cpp_sdk` 与 Native/WASM；Java/PHP/Python 获准删除，Node 在 OFSC consumer gate 归零前继续 frozen/fail-closed。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按 RFC-0029 和 Plan0041 删除 Java/PHP/Python；Node 仅在 OFSC Junction、`workspace:*` 与文档映射全部撤销前保留显式 `--include-frozen` 路径，随后同批删除该 target 与兼容入口。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

v0.7 六 target receipt 作为历史证据保持不变。RFC-0029 已接受分阶段删除：Java/PHP/Python 可先从 registry、模板、adapter、脚本与测试移除；Node 因 OFSC 真实 Junction 和 `workspace:*` 消费继续 frozen，待 consumer gate 归零后再删除。该变更不改变 active `ts` / `cpp_sdk`、C ABI、Native/WASM 与 TS 派生 JavaScript。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.2 | 2026-09-29 | 记录 RFC-0029 partial supersession：历史证据保留，Java/PHP/Python 允许删除；Node 在 OFSC consumer gate 归零前继续 frozen，随后删除 target 与兼容入口。
- 1.1 | 2026-08-16 | 记录 active/frozen 默认 pipeline 已实现及 TS/WASM、C++ Native、双端 matrix 证据。
- 1.0 | 2026-08-16 | 接受ts/cpp_sdk active与node/php/java/python frozen边界，保留资产并要求默认pipeline排除冻结target。
