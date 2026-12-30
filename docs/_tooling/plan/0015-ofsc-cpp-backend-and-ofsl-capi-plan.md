---
id: ofsl-tooling-ofsc-cpp-backend-and-ofsl-capi-plan
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: _tooling
version: "1.2"
datetime: "2026-07-19T06:19:16+08:00"
---

# title [OFSC C++ Backend 与 OFSL C API 消费子方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本文件是 OFSL 侧的 OFSC C++ backend / C API 消费合同镜像；真实实现、代码 feature 与测试状态只由 `OpenFSN-OFSC/docs/plan/0003-business-native-compilation-plan.md` 管理。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 总方案入口 |
| `scope` | Backend、ABI 和生成产物边界 |
| `overview` | C++ backend 的目的、背景、读者和边界 |
| `architecture` | 生成与消费链路 |
| `versionPlan` | 四版本 backend 能力 |
| `dependencies` | backend 与 C API 的前置合同 |
| `implementationPlan` | C++ 生成实施步骤 |
| `timeline` | 里程碑 |
| `acceptance` | C++ consumer 和 ABI 验收 |
| `risks` | 风险与缓解 |
| `featureList` | 可追踪交付物 |
| `structuredRules` | 生成与消费约束 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[0012-ofsc-business-native-compilation-plan.md](0012-ofsc-business-native-compilation-plan.md)

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| OFSC 负责 | OFSL 负责 |
|---|---|
| Business IR lowering、C++ 业务代码、CMake 输入、OFSC 内部生成 facade、生成诊断 | 跨语言稳定 C API 语义、句柄、内存、错误码、Native/WASM Core、asset manifest、库文件 |

目标目录由 OFSC plan 0003 管理；本文不把 OFSC sibling 路径登记为 OFSL 仓内可执行 feature。

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

本子方案只镜像 OFSC Business IR 到 C++ 的生成边界，以及生成业务代码如何调用 OFSL C API。它不修改 OFSL C++ Core，也不把业务状态写入 OFSL。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

固定可被同版本、同工具链 C++ smoke consumer 调用的业务 Native 产物合同，并明确跨语言稳定 ABI 只使用 OFSL `ofsn_*` C API；OFSC generated C++ API 是版本绑定的私有接口，不是第二套稳定 ABI。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSL 已经提供 C API、Native 资产和 consumer manifest；OFSC 需要把业务 IR 安全地降低为 C++ 调用层。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSC compiler/backend 维护者、OFSL C API 维护者和跨平台 C++ consumer 验收者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

业务 C++ 由 OFSC 生成；OFSL 能力和内存/错误/句柄语义由 OFSL C API 所有。

## architecture [架构边界]
> 要求：说明 Business IR、C++ 生成物、OFSL C API 和 consumer 的依赖方向。

```text
OFSC Business IR
  -> C++ business source / generated headers
  -> OFSL C API headers
  -> OFSL native library
  -> C++ consumer smoke
```

OFSL 跨语言公共边界以 `OFSL-Architecture` P3 / P6 / P13 / P14、`SPEC-CAPI` 与 `SPEC-Runtime-PAL` 为锚点：P3 固定 `ofsn_*` C API 为唯一稳定二进制边界，P6 固定跨边界 allocator / 所有权，P13 固定 composite canonical UTF-8 JSON，P14 固定 `attributes.requires` / `ofsn_context_t` 权限入口。实现必须使用 `extern "C"`、固定宽度类型、明确 buffer 长度、显式 `ofsn_alloc/ofsn_free` 所有权和稳定错误码。OFSC generated C++ API 只服务同版本、同编译器/标准库/构建配置的业务产物与 smoke，不承诺跨语言、跨工具链或跨版本 ABI；生成业务 C++ 不得传递 STL 容器跨 OFSL ABI，不得跨 ABI 抛出 C++ 异常。

OFSC build / runtime 先通过 OFSL consumer kit 把 manifest 解析为版本化 include、link、route 与 asset metadata；C++ backend 只消费已解析元数据，不实现或猜测 OFSL manifest resolver 语义。

| C API 合同 | 必须行为 |
|---|---|
| 两阶段返回 | 返回 string / bytes / composite 时先查询长度再取值；收到 `BUFFER_TOO_SMALL` 最多扩容重试一次，再失败即返回稳定错误 |
| composite 编码 | struct / array / map / optional 经 OFSL ABI 一律使用 canonical UTF-8 JSON |
| buffer 所有权 | 只允许 `ofsn_alloc` / `ofsn_free` 成对；pointer / handle 禁止跨 OFSL 实例传递 |
| handle 生命周期 | service / resource handle 不跨模块或实例；create / borrow / destroy 生命周期必须可测试 |
| context 与权限 | 权限只来自 OFSL IDL `attributes.requires`，经模块自己的 `ofsn_context_t` borrow 传入；OFSC 与 fallback 不解析、缓存或暴露 context / 内部 handle |

## versionPlan [版本方案]
> 要求：列出版本阶段、能力范围和升级门槛。

| 版本 | Backend 交付 |
|---|---|
| MVP | 同步函数、固定对象、数组、字符串、TypedArray、OFSL C API call、Windows/Linux consumer |
| 1.0 | 类、Map/Set、异常、静态 library/shared library、CMake、OFSC 内部生成 facade |
| 2.0 | async state machine、闭包环境、Promise/Iterator/Generator、runtime binding |
| 3.0 | 完整声明范围 lowering、跨平台库和 C++ consumer matrix、无 ABI 泄漏 |

## dependencies [依赖]
> 要求：列出本方案依赖的外部系统、团队或前置条件。

1. OFSC plan 0003 已冻结 `NativeProfileV1`、Business IR schema 和稳定编译诊断。
2. 0008 已交付 OFSL consumer manifest、正式 C API header、资产 hash 与 route 诊断；OFSC 不猜测 `dist/**`。
3. P3 / P6 / P13 / P14、`SPEC-CAPI`、`SPEC-Runtime-PAL` 分别是稳定 C ABI、allocator / 所有权、composite canonical JSON、权限 context 以及 two-phase / handle 细则的权威锚点。
4. Node 可作为 TypeScript compiler / codegen 的构建期宿主，但生成 library 与 Native runtime 不得依赖 Node API 或 Node runtime。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] 将 OFSL 侧 C++ backend / C API 合同镜像路由到 OFSC plan 0003。
- [ ] 由 OFSC plan 0003 定义 Business IR 到 C++ 类型、函数、错误和 capability call 的映射表。
- [ ] 由 OFSC plan 0003 生成 C++ 头 / 源 / CMake 输入与同工具链私有 generated API；OFSC build / runtime 使用 OFSL consumer kit 解析 manifest，backend 只消费解析结果。
- [ ] 由 OFSC plan 0003 覆盖 two-phase、canonical JSON、allocator、handle、context、诊断和加载失败测试。
- [ ] 由 OFSC plan 0003 建立 required target C++ consumers、静态分析、ASan/UBSan、fuzz 和 golden vectors。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| MVP | 一个业务函数调用 OFSL C API | 后续批次 | C++ source、CMake、Windows/Linux consumer |
| 1.0 | Native library 可交付 | 后续批次 | OFSL C API binding、manifest、static/shared library |
| 2.0 | 异步和 runtime binding | 后续批次 | state machine、runtime bridge、fallback contract |
| 3.0 | 全平台可复现 backend | 后续批次 | matrix、ABI report、reproducible library delivery |

## acceptance [验收]
> 要求：说明生成代码、ABI、consumer 和失败路径的真实验收证据。

| 验收项 | 要求 |
|---|---|
| C API | 只使用 OFSL 已登记头文件和 manifest；不 import sibling 源码 |
| 内存 | 跨边界只使用 OFSL 规定的 allocator / owner |
| ABI | OFSL C ABI、版本、错误码、two-phase buffer、allocator、句柄和 context 合同可被同工具链 C++ smoke consumer 验证；OFSC 不导出第二套稳定 ABI |
| 产物 | 生成 C++、静态/动态库、manifest、hash 和 CMake 输入可复现 |
| 行为 | TS reference、生成 C++、OFSL C API 结果通过同一 golden vectors |
| 编译失败 | 不支持的源码返回 `OFSC_UNSUPPORTED_SYNTAX`、`OFSC_FEATURE_REQUIRES_VERSION`、`OFSC_TYPE_NOT_CLOSED` 等稳定诊断 |
| 交付失败 | manifest / Native 资产缺失或加载失败才返回 `blocked` / `unavailable`；不得把编译错误归类为交付不可用，也不得静默 fallback |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| 生成代码绕过 C API | ABI 和内存模型失控 | 只允许登记的 C header / manifest |
| 业务逻辑进入 OFSL Core | 跨仓职责污染 | OFSL audit 负向检查业务符号和路径 |
| 只验证本仓生成、不验证 consumer | 发布后无法链接 | 每个版本都建立同版本同工具链的独立 C++ consumer |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/ofsc-cpp-capi-contract-mirror: done: C++ lowering、私有 generated API、OFSL C API two-phase / memory / handle / context 合同镜像已成文；不代表 OFSC 实现完成; type=doc; files=docs/_tooling/plan/0015-ofsc-cpp-backend-and-ofsl-capi-plan.md; tests=docs/_tooling/plan/0015-ofsc-cpp-backend-and-ofsl-capi-plan.md

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/c-api-only: OFSC generated business code 只能通过 OFSL 稳定 C API 消费基础能力；OFSC generated C++ API 不得成为第二套稳定 ABI; bind=feature/ofsc-cpp-capi-contract-mirror
- policy/abi-contract-anchors: OFSL ABI bundle 必须精确映射 P3 稳定 C ABI、P6 allocator / 所有权、P13 composite canonical UTF-8 JSON、P14 `attributes.requires` / `ofsn_context_t` 权限入口，不得用 P13/P14 概括全部 ABI 语义; bind=feature/ofsc-cpp-capi-contract-mirror
- policy/no-core-business: OFSL `cpp/core/**` 不得接收 OFSC 业务编排和状态; bind=feature/ofsc-cpp-capi-contract-mirror
- policy/two-phase-bounded-retry: string / bytes / composite 必须按 OFSL two-phase 合同调用，`BUFFER_TOO_SMALL` 最多扩容重试一次; bind=feature/ofsc-cpp-capi-contract-mirror
- policy/canonical-json-composite: struct / array / map / optional 经 OFSL ABI 只使用 canonical UTF-8 JSON; bind=feature/ofsc-cpp-capi-contract-mirror
- policy/abi-memory-explicit: buffer 只允许 `ofsn_alloc/ofsn_free` 配对；pointer、service/resource handle 不跨模块或实例，生命周期可测试; bind=feature/ofsc-cpp-capi-contract-mirror
- policy/context-borrow-only: 权限只来自 IDL `attributes.requires` 并经模块 `ofsn_context_t` borrow；OFSC / fallback 不解析、缓存或暴露 context / 内部 handle; bind=feature/ofsc-cpp-capi-contract-mirror
- policy/compile-vs-delivery-errors: compile unsupported 使用稳定 `OFSC_*` 诊断；`blocked` / `unavailable` 只用于交付或加载失败; bind=feature/ofsc-cpp-capi-contract-mirror
- policy/native-fail-closed: 已按宿主、能力和 manifest 选择 Native route 后，route 缺失或加载失败不得回退 WASM、Node、平台 API 或 mock; bind=feature/ofsc-cpp-capi-contract-mirror

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/abi-contract-anchor-doc: pass: 定向文档断言与 git diff check 通过，确认 ABI bundle 精确映射 P3 / P6 / P13 / P14；未运行或宣称 OFSC backend、consumer 或 ABI 行为测试通过; covers=policy/abi-contract-anchors,policy/c-api-only,policy/abi-memory-explicit,policy/context-borrow-only; reviewed=Codex-subagent; datetime=2026-07-19T06:21:26+08:00
- test/ofsc-cpp-capi-contract-audit-correction: pass: 已完成 P13/P14、two-phase、canonical JSON、allocator、handle、context、私有 API 与错误分类的文档审计修正；未运行或宣称 OFSC backend 测试通过; covers=policy/c-api-only,policy/two-phase-bounded-retry,policy/abi-memory-explicit,policy/context-borrow-only,policy/compile-vs-delivery-errors; reviewed=Codex; datetime=2026-07-18T15:48:09+08:00
- test/ofsc-cpp-backend-plan-created: pass: C++ backend 子方案已创建并通过定向 AIAudit；C++ lowering 和独立 consumer 仍待实现; covers=policy/c-api-only,policy/abi-memory-explicit; reviewed=Codex; datetime=2026-07-18T00:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

OFSL 合同镜像已成文；OFSC Business IR、业务 C++ backend、同工具链 consumer 与 ABI 行为测试仍由 plan 0003 标记 pending。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持本文与 OFSC plan 0003 同步；先用一个无状态业务函数验证 two-phase、allocator、handle/context 禁止泄漏和无 Node runtime 的 C++ consumer 闭环。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

OFSL C API / Native delivery 已存在；本轮仅修正文档中的 ABI bundle 锚点，精确对应 P3 / P6 / P13 / P14；OFSC Business IR、C++ lowering、CMake、私有 generated API 和独立 consumer 尚未实现。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.2 | 2026-07-19 | 将 ABI bundle 权威引用精确拆为 P3 稳定 C ABI、P6 allocator / 所有权、P13 composite canonical JSON、P14 权限 context。
- 1.1 | 2026-07-18 | 审计修正：改为 OFSC contract mirror，固定 P13/P14、two-phase、canonical JSON、allocator、handle/context、私有 generated API 和错误分类。
- 1.0 | 2026-07-18 | 创建 OFSC C++ backend 与 OFSL C API 消费子方案。
