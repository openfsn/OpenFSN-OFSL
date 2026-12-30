---
id: ofsl-rfc-0024-language-v2-unified-translation-deferred-callback
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: accepted
module: language
version: "1.3"
datetime: "2026-09-09T19:46:30.783Z"
rfc: "0024"
title: language-v2-unified-translation-and-deferred-callback
created: "2026-09-10"
owners: owner
approvers: OFSL-maintainer
major: "2.0.0"
triggers: abi_breaking,runtime_pal_public_surface,idl_schema_major
related_prs: none
supersedes: none
superseded_by: none
---

# title [RFC-0024 language v2 统一翻译与 deferred completion]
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
| `featureList` | 决策与实施状态 |
| `acceptanceRecords` | G0-D 审查与批准记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[META-Governance-Release](../architecture/META-Governance-Release.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

批准 language v2.0.0 统一 `trans`/`transAsync`、动态 `JsonValue` carrier、deferred completion、资源预算与双轨投影，并预先冻结 v2.1.0 词典 load/save、CAS、幂等和 dirty 恢复边界，使后续实现只沿唯一 DSL→Compiler→IR/IDL→Generator→C ABI/SDK→Core→Native/WASM 主链推进。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`RFC-0004` 只接受 language 白名单与 Phase1 平面词典接口；`RFC-0020` 的 v2 breaking 实施范围明确不含 language。当前 checkout 的 language 仍只有 `registerMessages`、`setLocaleState`、`trans` 三个同步 bytes 方法，动态 JSON 与 deferred callback 均无可生成契约。Plan0002 因此要求先闭合 G0-D。本 RFC 是对 `RFC-0004` 的 language 增量，不改写历史接受记录，也不把既有 OFSL v2 候选当作 language 证据。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 架构维护者、language、Compiler/Generator、Runtime/PAL、C ABI、C++ Core、TypeScript/C++ SDK、Native/WASM、测试与 release 维护者。读者据此判断 G0-D 是否可转为 accepted，以及 G0-T 可验证的唯一公共合同。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本 RFC 覆盖 language v2.0.0/v2.1.0 公共管理面、动态 JSON codec、异步完成协议、调度、权限、错误、所有权、预算和存储幂等；不批准 AI、HTTP、鉴权、模型、文件/网络 Provider、业务加载策略、跨 unit 句柄或第二套 SDK/Core。accepted 只允许实施，不能替代 G0-T、模块测试、双轨消费或正式发布证据。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

核心结论（已由 OFSL-maintainer 接受）：language 使用一个生成的 `language.Language` resource；翻译入口只有 `trans` 与 `transAsync`，管理面为 `create/configure/dispose`。v2.0.0 交付动态值、内存 catalog 与 process；v2.1.0 累计增加 load/save。

| 冻结面 | 决定 |
|---|---|
| 数据 | 新增通用 `json_value` logical kind，ABI carrier 固定为 Canonical UTF-8 JSON bytes；SDK映射 TS `JsonValue` 与 C++ `openfsn::JsonValue`，不得宿主自行 stringify |
| 单一实现 | 现有 OFSTD Canonical JSON 抽为内部 shared leaf，编译进各 unit；不新增跨模块 C ABI 依赖 |
| 配置 | v2.0 `catalogs/process/scheduling/limits`；v2.1新增 `load/save/pendingWrites/storageNamespace/idempotencyRetentionMs`；未知或越版本字段拒绝，configure原子替换 |
| 调度 | process并发默认4/硬64；排队默认1024/硬65536；超时默认30000ms/硬600000ms；Core不读时钟，由宿主scheduler通知 |
| 重入 | 已冻结 A=生成 scoped invoker 显式携带 causal token，保留同 identity inflight 共享；B 为未采纳备选 |
| deferred | 通用元数据生成 dispatch/request-take/complete/poll/take/cancel/destroy；pending→ready/failed/cancelled，ready→consumed；complete一次，迟到不污染 |
| 权限 | 所有language声明 `requires=[]`；宿主回调不等同文件/网络权限，不新增context ABI或依赖边 |
| 错误 | 保留KEY_NOT_FOUND=-6001；增量分配INVALID_DATA=-6002、INVALID_OPTIONS=-6003、LIMIT_EXCEEDED=-6004、CALLBACK_PROTOCOL_ERROR=-6005、STORAGE_CONFLICT=-6006；通用取消/超时/BUSY复用全局错误 |
| 存储 | namespace匹配`[A-Za-z0-9._-]{1,128}`；scope为namespace+双locale；operationId=`op_`+32位小写hex，由Runtime CSPRNG生成且不复用；retention默认7天、最小24h、最大30天 |
| 治理 | `json_value`与deferred metadata均绑定现有`idl_schema_major` trigger；本RFC不臆造`idl_schema_extension`新trigger |

公开投影固定为 TS/C++ `Language.create/configure/trans/transAsync/dispose`；C ABI 为 `ofsn_language_create/configure/trans/destroy`，异步机械面为 `ofsn_language_trans_operation_{start,request_take,complete,poll,take,cancel,destroy}`。C++ `transAsync` 返回生成 operation，TS `transAsync` 返回 Promise。输入/响应、catalog、占位符、字段、代际、CAS、unknown/notApplied及dirty细节以两份 language spec 为字段级SSOT；冲突先修规格再实现。
## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 通用 `json_value` + 通用 deferred completion + 单一 Core | 是 | 满足动态输入、自动 SDK 与双轨一致 | 需扩 Schema/Compiler/Generator/Runtime | RFC 主方案，已由维护者接受并放行 G0-T |
| language 专用 bytes/runner/TS stringify | 否 | 局部实现快 | 第二 codec、第二语义真源、无法可靠摘要 | 违反 P2/P4/P7/P12/P15 |
| 复用 execution Callback resource | 否 | 可少写部分 callback 壳 | 跨 unit handle 且回调形状/生命周期不匹配 | 违反 H3/P9 |
| 实例级 in-callback 标志识别重入 | 否 | 实现简单 | Promise 等待期间误拒独立调用 | 不能满足独立并发合同 |
| A：scoped invoker + causal token | 是 | 保留同 identity 共享及独立并发 | callback API 多一个显式 scope | OFSL-maintainer 本轮明确选择 A，冻结为 accepted 合同 |
| B：同 identity 并发统一 `BUSY` | 否 | 无 ambient async context，最易双轨实现 | 独立重复调用也不能共享 | 本轮未选择，保留为未采纳备选 |

### reentrancyCandidate [重入候选机械合同]

- **A / scoped invoker**：generated handler 同时收到 request 与 `CallbackScope`，scope 不进入规范 request bytes；`request_take` 另行返回不透明 owner+generation+request token，C ABI operation start 接受 nullable scope handle，TS/C++ wrapper 隐藏 carrier。仅经 scope 发起的同实例调用属于因果重入，并在同步或跨 `await` 时返回 `BUSY`；普通 `Language.trans/transAsync` 不携带 scope，按独立调用处理。complete/cancel/destroy 使 scope 失效；伪造、跨实例或迟到 scope 返回 `CALLBACK_PROTOCOL_ERROR` 且零写入。
- **B / same-identity BUSY**：未采纳。不生成 scope/token；其同 key 并发统一 `BUSY` 的语义不得混入 A 的实现。
## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- language 消费者只面对两个翻译入口和同构 TS/C++ 动态值，不维护标签 ID 或私有 bytes 协议。
- Compiler/Generator/Runtime 获得可被后续模块复用的动态 JSON 与 deferred completion，不形成 language 特例。
- Core 统一拥有选择、占位符、代际、结果校验和存储状态机，Native/WASM 可用同一向量做字节级裁决。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- v2 Schema、Compiler、Generator、Runtime 与 shared JSON leaf 同时变化，G0-T 前不能证明端到端可用。
- 已采纳的 A 会增加 callback API 的显式 `CallbackScope` 与 causal token 学习成本。
- v2.1 provider 必须兑现幂等保留窗口；窗口过短会削弱 unknown 重放恢复。
- 新 source 会要求新 candidate；既有不含 language 的 v2 候选不能证明本 RFC 的交付面。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- 先以独立通用 fixture 做 Compiler/Generator/Native/WASM G0-T RED→GREEN；任一 required lane 缺失保持 blocked。
- Generator 统一生成 `CallbackScope`，TS/C++ SDK 隐藏 carrier；用跨 `await` 重入 `BUSY`、普通同 key inflight 共享及独立并发向量验证，不允许宿主自行推断因果链。
- configure 校验 `idempotencyRetentionMs`，consumer fake provider 验证同 ID 同字节重放、不同字节拒绝及过窗失败；Core 不伪造提交结果。
- 新候选绑定新 source/tree/toolchain/manifest；失败候选冻结，不覆盖或拼接旧 receipt。
## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/single-language-surface: language翻译入口MUST仅为trans/transAsync，管理面MUST仅为create/configure/dispose; bind=feature/language-contract
- policy/generic-json-value: 动态JsonValue MUST由通用canonical codec经显式IDL元数据投影，禁止language或SDK私有解析/stringify; bind=feature/json-value-codec,feature/language-contract
- policy/deferred-completion: deferred callback MUST由通用DSL/IR/IDL元数据生成并复用单一owner/generation/complete-once状态机; bind=feature/deferred-runtime,feature/language-contract
- policy/reentrancy-choice: A scoped invoker MUST 携带 CallbackScope+causal token 覆盖同步与异步续体；B same-identity BUSY 未采纳；G0-T MUST 验证 Native/WASM 一致; bind=feature/g0d,feature/deferred-runtime
- policy/no-provider-or-permission-expansion: language MUST requires=[]且不得内置AI/HTTP/文件/网络Provider或新增模块依赖边; bind=feature/language-contract,feature/storage-contract
- policy/storage-idempotency: v2.1 MUST按冻结scope/window实现CAS、unknown/notApplied、同ID同字节重放及dirty修订隔离; bind=feature/storage-contract
- policy/evidence-ceiling: accepted只允许实施，G0-T/双轨/consumer/正式release缺证据MUST分别标blocked或pending; bind=feature/g0t,feature/verification
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted / G0-D done / G0-T 通用链 focused 通过但实际 WASM required lane blocked / language 产品 pending / v2.0、v2.1 未启动

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

在 accepted RFC 与完成的 G0-D 基础上，保留通用 JSON/deferred focused 通过证据；补齐实际 WASM required lane 前不启动 language 产品或 v2.0/v2.1。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

G0-D 已完成。通用 JSON/deferred Compiler、Generator、Native、TS mock、Runtime focused 已通过：deferred40/40、JSON10、Runtime35、tooling19阶段、fast16阶段；memory64 空指针、dispatcher 端到端超时清理、unknown JSON 安全整数一致性三项 P1 已修复，独立复核 P0/P1=0。npm run ci 仍 exit=1 于 test:crypto-wasm，缺 build/emsdk/upstream/emscripten/cmake/Modules/Platform/Emscripten.cmake，实际 WASM required lane 与 G0-T 总体 blocked；language 产品、v2.0/v2.1 未启动或验收。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-09-10 | 更新 common-chain 证据为 deferred40/40；三项 P1 已修复且独立复核 P0/P1=0；full ci 仍在 test:crypto-wasm 因缺 Emscripten CMake 文件失败，WASM required/G0-T blocked，language/v2 未启动。
- 1.2 | 2026-09-10 | 保留 RFC accepted 与 G0-D done；登记 common-chain JSON/deferred focused 通过及 full ci 在 test:crypto-wasm 因 Emscripten CMake 文件缺失而失败，实际 WASM required lane/G0-T blocked，language/v2未启动。
- 1.1 | 2026-09-10 | OFSL-maintainer 本轮明确选择 A 并接受 RFC-0024；冻结 CallbackScope+causal token、scoped invoker 与跨 await 因果重入合同，G0-D 闭合，G0-T 尚待验证。
- 1.0 | 2026-09-10 | 提出 language v2 统一入口、通用 JsonValue/deferred completion、调度、权限、错误、所有权与 v2.1 存储幂等冻结表。

## featureList [功能清单]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/g0t: blocked: Native、TS mock、Runtime 与 Compiler/Generator focused 已通过；实际 WASM required lane 因 Emscripten CMake 文件缺失而 blocked，G0-T 总体 blocked; type=code; files=scripts/compiler/,scripts/generator/,cpp/runtime/,packages/ofsl-runtime/; tests=tests/compiler/,tests/generator/,tests/runtime/
- feature/g0d: done: RFC 已由 OFSL-maintainer 选择 A 并 accepted；CallbackScope+causal token 与 G0-D 已冻结，G0-T 尚待验证; type=doc; files=docs/rfc/RFC-0024-language-v2-unified-translation-and-deferred-callback.md; tests=docs/language/plan/0002-language-v2-unified-translation-plan.md
- feature/json-value-codec: partial: 通用 Canonical JSON codec 与 Compiler/Generator focused 已通过；Native/TS mock 通过，实际 WASM required lane 缺失; type=code; files=ofsl/schema/,scripts/compiler/,scripts/generator/,cpp/core/; tests=tests/compiler/,tests/generator/,tests/ofstd/
- feature/deferred-runtime: partial: 通用 deferred completion 已实现并通过 focused；实际 WASM required lane 缺失，双轨 G0-T 未闭合; type=code; files=cpp/runtime/,scripts/generator/,packages/ofsl-runtime/; tests=tests/runtime/,tests/generator/
- feature/language-contract: pending: language v2.0.0 统一入口、内存 catalog 与 process 待 G0-T 后实施; type=code; files=ofsl/dsl/modules/language/,cpp/core/language/; tests=tests/modules/language/
- feature/storage-contract: pending: language v2.1.0 load/save、CAS、幂等与 dirty 恢复待 v2.0.0 验收; type=code; files=cpp/core/language/; tests=tests/modules/language/catalog.test.mjs
- feature/verification: blocked: Native、TS mock、Runtime 与 Compiler/Generator focused 已通过；pack、materialize、source-free consumer 及实际 WASM required lane 未闭合，G0-T 总体 blocked; type=code; files=tests/modules/language/,examples/language-v2/,reports/language/; tests=tests/modules/language/matrix.manifest.json

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/g0t-common-chain: pass: focused JSON/deferred：deferred40/40、JSON10、Runtime35、tooling19、fast16，Compiler/Generator/Native/TS mock通过；memory64空指针、dispatcher超时清理、unknown JSON安全整数一致性已修复，独立复核P0/P1=0；ci exit=1 于 test:crypto-wasm，缺 build/emsdk/upstream/emscripten/cmake/Modules/Platform/Emscripten.cmake；WASM required/G0-T blocked，language/v2未启动; covers=policy/deferred-completion,policy/generic-json-value,policy/evidence-ceiling; reviewed=Codex-main-and-independent-review; datetime=2026-09-10T20:09:04+08:00
- test/g0d-proposal-review: pass: 主代理与三个独立只读子任务核实当前 checkout、旧 Phase1、RFC 边界、typed JSON 与 deferred 缺口；本记录只证明 proposed 决策包可审阅; covers=policy/evidence-ceiling; reviewed=Codex-main-and-independent-review; datetime=2026-09-10T04:00:58+08:00
- test/g0d-maintainer-approval: pass: OFSL-maintainer 已在本轮明确选择 A，接受 RFC-0024；CallbackScope+causal token、scoped invoker 与跨 await 因果重入合同完成 G0-D 冻结，G0-T 尚未验证，不代表实现完成; covers=policy/single-language-surface,policy/generic-json-value,policy/deferred-completion,policy/reentrancy-choice,policy/no-provider-or-permission-expansion,policy/storage-idempotency; reviewed=OFSL-maintainer; datetime=2026-09-10T15:30:00+08:00
