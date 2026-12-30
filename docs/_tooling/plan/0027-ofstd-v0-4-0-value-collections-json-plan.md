---
id: ofsl-ofstd-v0-4-0-value-collections-json-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: _tooling
version: "1.2"
datetime: "2026-08-15T08:33:49+08:00"
---

# title [OFSTD v0.4.0 Value、集合、算法与 Canonical JSON 实施计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围 |
| `implementationPlan` | 实施方案 |
| `timeline` | 里程碑 |
| `risks` | 风险 |
| `structuredRules` | 约束规则 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan 0026](./0026-ofstd-v0-3-0-memory-buffer-text-encoding-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

在 OFSTD v0.3.0 闭环后，以现有类型 registry 与 Canonical JSON SSOT 为基础，实现受限 Value、List、Deque、Map、Set、Algorithms 和生成 SDK 门面。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSL 当前 P13 已规定普通模块的 `struct` / `array` / `map` / `optional` 跨 ABI 统一编码为 Canonical UTF-8 JSON；字段级规则、RFC-0009/RFC-0010、Plan 0017、`tests/fixtures/composite/canonical-json-oracle.json` 与 Runtime/Generator 测试共同构成既有实现链。本版本不得另建 JSON parser、wire、oracle 或类型表。OFSTD 总路线要求在 v0.1.0 建立的 primitive/value registry、模块组合 manifest、Generator 扩展点和 `ofsn_*` 命名空间上增量扩展；若这些前置尚未闭合，本版本保持 blocked。

本版本位于批次 C，可与 v0.5.0 的 Time/Random 独立 lane 并行开发，但集成与版本验收必须按 v0.4.0 → v0.5.0 串行。两者能力归属互斥：本版本只拥有 Value、Collections、Algorithms 与现有 Canonical JSON 的适配；不得修改 `ofsn_random_bytes`、Clock、Duration、Instant 或 PRNG 语义。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSTD 契约、Compiler/Schema、Generator/SDK、C API、C++ Core、Runtime、Native/WASM、matrix 与发布维护者。实施者应能从本文判断每个类型和函数是否准入、由哪个 SSOT 派生、由谁持有资源、在哪个阻塞门停止，以及用什么真实证据关闭 v0.4.0。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本计划覆盖受限 `Value` 闭集、`List`、`Deque`、`Map`、`Set`、无 callback Algorithms、Canonical JSON 适配、生成 SDK 门面及本版本验收。它不复制完整 STL，不公开 template/iterator/reference/allocator/exception，不允许任意 comparator/callback，不引入第二套 JSON，不实现并发容器、Time/Random、线程或业务模块迁移；`Queue`/`Stack` 仅是 SDK 对 `Deque` 的零语义门面。

本版本不得自行宣布 P13 例外。若 `ofsn_collections_value_t` 或集合资源要作为普通模块 composite wire 的替代通道，必须停止并先接受 RFC/字段级 SPEC；获批范围也只能允许同一 `collections` unit/实例内资源传递，普通模块 wire 继续使用 Canonical UTF-8 JSON。当前 OFSTD Architecture 草案中的旧符号空间和“禁止 dynamic value”描述必须先由总架构批次收敛为用户已确认的 `ofsn_*` 与“受限闭集 Value”，本计划不得通过实现先行制造事实。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### changeSurface [预计变更面]

| 层级 | 计划目标路径 | 允许变更 | 禁止事项 |
|---|---|---|---|
| 契约/组合 | v0.1.0 注册的 OFSTD contract unit 与 manifest 扩展点 | add-only 登记 value/collections/json capability | 不新建另一份模块 registry，不手改 IR/IDL |
| 类型 SSOT | v0.1.0 的 primitive/value registry 扩展记录 | 增加 Value kind、hashable/orderable 分类及稳定编号 | 不重构 registry 核心，不在 Schema/模板/文档复制闭集 |
| 派生产物 | `ofsl/ir/**`、`ofsl/idl/**`、`cpp/c_api/**`、WASM exports、各 target SDK | 仅由 Compiler/Generator 生成 | 不手填生成文件，不直接编辑 `dist/**` |
| 单一实现 | `cpp/core/ofstd/**` | Value/集合/算法与 Canonical JSON adapter 的唯一手写语义 | 不在 SDK/Runtime/普通模块重写算法或 JSON |
| Generator/SDK | `generator/templates/**`、`scripts/generator/lib/**`、`packages/ofsl-runtime/**` | 通过 v0.1.0 已有注册/模板扩展点增量接线 | 不改 emit/runner 核心循环，不建 OFSTD 专用 Generator |
| 测试 | `tests/ofstd/**`、`tests/fixtures/ofstd/**`、现有 composite oracle/lane | RED/GREEN、C API、Native/WASM、matrix、ABI、离线消费者 | 不改写既有 oracle 以迁就实现 |
| 文档/版本 | OFSTD Architecture、字段级 SPEC、本文及受管版本 SSOT | 仅在对应 feature 完成时同步事实和证据 | 不提前标 v0.5.0、v0.8.0 或 v1.0.0 完成 |

以上为未来实施目标路径；具体 contract unit 名和版本文件必须复用 v0.1.0 已接受的实际路径。若 v0.1.0 未提供可增量注册入口，不得自行创建替代路径。

### referenceFilter [参考 API 过滤]

| 参考源 | 吸收 | 明确拒绝 |
|---|---|---|
| C++20 STL | `vector/deque/map/set` 的值语义、复杂度基线和 algorithms | template/iterator/reference/allocator/exception ABI |
| 安全 C API | `qsort/bsearch` 的显式长度/元素比较目标 | `void*` comparator callback、无类型数组和未检查算术 |
| Java Collections | List/Deque/Map/Set 职责分离、bounded/immutable 设计 | GC identity、Stream/lambda、iterator fail-fast 实现细节 |
| Node.js | Array/Map/Set 的常用门面和 JSON 互操作 | V8 object/prototype/Buffer backing store 与隐式 coercion |

参考源只用于比较；冲突时以 OFSL 现有类型 registry、P13、资源模型、C ABI 和共享向量为准。

### typeMatrix [公共类型候选矩阵]

| C ABI 类型 | SDK 类型 | 语义与准入限制 | 所有权/实例规则 |
|---|---|---|---|
| `ofsn_collections_t` | 内部 `CollectionsContext` | `collections` unit service context，SDK 聚合后隐藏 | 不得跨实例或暴露为通用 OFSTD 总 context |
| `ofsn_collections_value_kind_t` | `ValueKind` | 由唯一 registry 生成的稳定闭集编号 | 值类型，无资源所有权 |
| `ofsn_collections_value_t` | `Value` | 同 unit 内不透明、不可变、受限 tagged value；只允许 `Null`、`Boolean`、已注册 Numeric、`CodePoint`、`String`、`Bytes` 及本版本集合；Numeric/文本/bytes 从 v0.2/v0.3 语义复制，不接收其 context/resource handle | 创建/clone 返回调用方拥有的 unit-local resource；`destroy` 释放；禁跨 unit/WASM 实例 |
| `ofsn_collections_list_t` | `List<T>` | 有序、可重复、按索引访问的有界集合；`T` 来自 registry | 与 Value 在同一 unit；写入 deep copy，不接收其它 unit handle |
| `ofsn_collections_deque_t` | `Deque<T>` | 双端有界集合；`Queue<T>`/`Stack<T>` 仅 SDK 门面 | 同 `List`；不暴露内部 buffer/view/iterator |
| `ofsn_collections_map_t` | `Map<K,V>` | 有界 key/value；key 仅 registry 标记 `hashable` 的 Boolean、整数、CodePoint、String、Bytes；v0.4.0 禁 float 和集合 key | key/value deep copy；句柄绑定本 unit 实例 |
| `ofsn_collections_set_t` | `Set<T>` | 有界唯一集合；元素类型与 Map key 使用同一 `hashable` 分类 | 句柄绑定本 unit 实例；不暴露 bucket/节点 |
| `ofsn_collections_deque_end_t` | `DequeEnd` | `FRONT`/`BACK` 参数化双端操作，避免成对函数爆炸 | 稳定枚举 |
| `ofsn_collections_sort_order_t` | `SortOrder` | `ASCENDING`/`DESCENDING`；只用于 registry 标记 `orderable` 的类型 | 稳定枚举 |

`Value` 不是第二套 OFSL 类型系统：kind、稳定编号、语言映射、JSON 映射和测试向量必须全部从 v0.1.0 唯一 registry 派生。`collections` 是一个状态型 contract unit，Value/List/Deque/Map/Set 全部是同一 service context 下的 resources；这允许集合持有 Value 而不跨 unit 传句柄。来自 Numeric/Memory 的输入必须使用 v0.1.0 copy carrier，String/Bytes 只复用同一内部 C++ storage primitive 和 `ofsn_alloc/free` 语义，不复用 `ofsn_memory_buffer_t`。若现有 DSL/IR/IDL 无法表达该受限 tagged value 或资源泛型约束，必须先做 RFC/Schema 决策；不得以手写 C 头、模板条件分支或 SDK 动态对象旁路。

### apiMatrix [公共函数候选矩阵]

| 能力 | 候选 `ofsn_*` C ABI | 关键参数/结果规则 |
|---|---|---|
| Value | `ofsn_collections_value_create`、`clone`、`destroy`、`get_kind`、`copy_out` | 所有函数第一参数为 `ofsn_collections_t* ctx`；create 使用独立 `kind + scalar_payload + bytes_ptr + bytes_length`，nested composite 用 Canonical JSON；不接收 Numeric/Buffer handle |
| List | `ofsn_collections_list_create`、`destroy`、`get_size`、`clear`、`get`、`set`、`append`、`insert`、`remove` | 同 unit resource；Value 资源仅在同 ctx 使用，跨 unit/instance consumer 必须 copy-out/copy-in |
| Deque | `ofsn_collections_deque_create`、`destroy`、`get_size`、`clear`、`push`、`peek`、`pop` | `ofsn_collections_deque_end_t` 表达 front/back；空集合用 `OFSN_OK + out_found=0` |
| Map | `ofsn_collections_map_create`、`destroy`、`get_size`、`clear`、`put`、`get`、`remove` | create 固定 key/value kind、max entries 与 payload 上限；get/remove 用 found flag；put 用 replaced flag |
| Set | `ofsn_collections_set_create`、`destroy`、`get_size`、`clear`、`add`、`contains`、`remove` | add/remove 返回 inserted/removed flag；禁止隐式 numeric coercion |
| Algorithms | `ofsn_collections_list_sort`、`binary_search`、`reverse`、`rotate`、`equal` | 使用稳定 SortOrder、offset/count 和 registry total order；禁止 comparator callback |
| Canonical JSON | `ofsn_collections_value_encode_canonical_json`、`decode_canonical_json` | 只适配现有 P13/RFC/oracle；encode 两阶段输出；decode 固定 expected registry type/limits |

以上是 SpecV1/RFC 的冻结候选，不授权直接编码。SDK MAY 生成 `Queue`/`Stack`、typed `List<T>` 等便捷面，但只能机械调用上述 C ABI，不能重写容器、比较、JSON 或缺失值语义。

### constantsAndErrors [常量与错误映射]

| 类别 | 候选常量 | 规则 |
|---|---|---|
| capability | `OFSN_CAPABILITY_VALUE`、`OFSN_CAPABILITY_COLLECTIONS`、`OFSN_CAPABILITY_CANONICAL_JSON` | 版本由 v0.1.0 capability SSOT add-only 登记；未知/不满足时 fail-closed |
| Value kind | `OFSN_COLLECTIONS_VALUE_KIND_*` | 全部由 registry 生成，禁止模板重复编号 |
| Deque/排序 | `OFSN_COLLECTIONS_DEQUE_END_FRONT`、`OFSN_COLLECTIONS_DEQUE_END_BACK`、`OFSN_COLLECTIONS_SORT_ORDER_ASCENDING`、`OFSN_COLLECTIONS_SORT_ORDER_DESCENDING` | 名称不使用 `u16/i64` 式缩写；数值发布后 only-add |
| 既有错误 | `OFSN_ERR_NULL_PTR`、`OFSN_ERR_INVALID_ARG`、`OFSN_ERR_BUFFER_TOO_SMALL`、`OFSN_ERR_RESOURCE_EXHAUSTED`、`OFSN_ERR_NOT_INITIALIZED`、`OFSN_ERR_BUSY`、`OFSN_ERR_NOT_SUPPORTED`、`OFSN_ERR_INTERNAL` | v0.4.0 默认不新增全局错误；缺失/空集合使用显式 flag；无效/跨实例/stale handle 按字段级 SPEC 固定映射 |

所有容器默认同一句柄非线程安全，不由本版本“顺手加锁”。不同实例可并发；销毁与任何同句柄操作并发时，资源层必须通过 generation/tombstone 或等价已批准机制拒绝竞态，不能形成 use-after-free。更强并发集合只允许由 v0.6.0 的 `BoundedQueue` 提供。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### feature-governance-gate [feature/governance-gate]

- [x] 验证 v0.1.0–v0.3.0 已闭环；确认唯一 type registry、copy carrier、unit identity、Generator 增量入口和 repo-wide 版本/capability SSOT 已存在。更新并接受总架构、字段级 SPEC 与必要 RFC，冻结单一 `collections` 状态型 unit，明确受限 Value 是 registry 派生、Numeric/Memory 只 copy-in/out、OFSTD resource 不替代普通模块 P13 wire；任一前置缺失则本版本保持 blocked。

### feature-value-contract [feature/value-contract]

- [x] 先新增 Value 正负向契约测试，使旧 checkout 对 kind、未使用 carrier 字段、payload 长度、非法 UTF-8、non-finite float、深度/节点/字节上限、循环构造原因，以及资源结果 relation/dependencies 的缺失、空 dependent、重复、非 resource、非直接、自引用、跨契约 unit/type 静态引用正确地 RED；再通过 DSL→IR→IDL→Generator 生成 `collections` C ABI/SDK，并在单一 Core 实现不可变、受限闭集与显式 clone/destroy。跨 unit/实例/stale/wrong-owner handle 另由生成 C ABI、Native/WASM 与六 SDK 运行时负例先 RED 后 GREEN。

### feature-collection-resources [feature/collection-resources]

- [x] 分别为 List/Deque/Map/Set 建立资源契约和 RED，固定 create 参数中的 type/max limits、插入复制或转移、found/replaced flags、索引/key 等价、clear/destroy、销毁竞态和实例归属；实现不得共享一个万能 collection operation，也不得暴露 iterator/reference/template。

### feature-algorithms [feature/algorithms]

- [x] 为 orderable 类型的 sort/binary search/reverse/rotate/equal 建立稳定向量后实现；排序必须固定稳定性、升降序、字符串按 UTF-8 byte order、整数精确比较和 float 是否准入，禁止宿主 locale、任意 comparator callback 与平台默认比较。

### feature-canonical-json-adapter [feature/canonical-json-adapter]

- [x] 直接复用 RFC-0009/RFC-0010、`spec-idl-ir/types.md` 和 composite oracle，先证明 Value/集合 encode/decode 与既有 Runtime/Generator 字节一致；Native validator 只是同一 canonical spelling/oracle 的 Core 投影，只新增适配和资源上限，不修改 oracle 迁就实现，不创建第二 wire、格式或规则真源。

### feature-generator-sdk [feature/generator-sdk]

- [x] 通过 v0.1.0 registry/templateGroup 增量生成 C 头、C++ SDK、TS/Node/PHP/Java/Python SDK 与 WASM exports；typed collection、`Queue`/`Stack` 只生成零语义包装。运行 `npm run check:compiler`、`npm run check:generator`、`npm run validate:schema`、`npm run check:generator-template-contracts`、`npm run check:sdk-target-registry`，并检查可解释生成 diff。

### feature-conformance [feature/conformance]

- [x] 运行 focused Core/C API/资源生命周期/JSON tests、真实 Native/WASM 与 live registry 启用 target matrix、ABI/header/export baseline、sanitizer/fuzz 可用 lane及 fresh/offline consumer smoke。每个 independent clone/get/peek/pop/mapGet必须证明结果不登记source dependency、source/collection关闭后结果继续可用、wrong-owner、Native/WASM双实例、六SDK显式close和owner dead后拒绝调用；通用owner close失败重试、首错但dead、逆序回收和dead后C调用计数由RFC-0015共享lifecycle回归继续覆盖。MSVC ASAN可用lane通过；当前Windows环境缺Clang UBSan runtime且无LSan，分别记录environment blocked，不提升为通过。同一确定性向量必须字节一致，未安装的tier-2可按既有规则skip但不得提升claim。

### feature-version-closeout [feature/version-closeout]

- [x] 由唯一集成 lane 串行合入共享 registry/manifest/版本/Generator 核心相关变更，更新 OFSTD Architecture、SPEC、版本 SSOT、Plan/进度/日志与 proof；v0.4.0 release gate 已绑定实现提交并生成受管 receipt，现允许按 Plan 0028 进入 v0.5.0。普通模块迁移仍锁定到 v0.9，未启用全仓禁止 STL 门禁。

### parallelBoundary [批次 C 并行与共享所有权]

| lane | 可并行写入 | 互斥/禁止 |
|---|---|---|
| C4-A Value/Collections | 对应 OFSTD contract/Core/focused tests 的独立文件 | 不写 Time/Random；不直接写共享 manifest、版本文件、Generator runner |
| C4-B Algorithms/JSON adapter | 算法 Core、v0.4 fixtures/tests、对既有 JSON API 的薄适配 | 不复制 canonical codec/oracle；不改 v0.5 文件 |
| C4-C Generator/SDK | v0.1.0 已登记的非共享模板组扩展文件和 target focused tests | 不改 Schema、IR/IDL、`emit-context-resource-lifecycle.mjs` 或 emit/runner 核心循环；只能向 Foundation Integrator 提交共享lowering测试/patch建议；不得手改产物 |
| Foundation Integrator（批次 C 唯一） | Schema、IR/IDL、`scripts/generator/lib/emit-context-resource-lifecycle.mjs`、`modules.json`/OFSTD manifest、type/capability registry 条目、共享 CMake/package/version、ABI/export baseline、受管文档索引 | 同一时刻只允许一个 owner；先合 v0.4.0 并验收，再合 v0.5.0 |

若两个 lane 需要修改同一共享文件，后到 lane 只能提交变更说明/patch 建议，由 Foundation Integrator 统一落盘；不得并行解决冲突或复制 registry。后续版本只能新增注册项，不得再次改造 v0.1.0 的 registry/Generator 核心。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| C4-G0 | SSOT/RFC/Schema 前置 | 实施批次 1 | 接受的契约边界、registry 扩展、RED 清单 |
| C4-G1 | Value 与集合 | 实施批次 2 | 单一 Core、生成 C ABI/SDK、生命周期证据 |
| C4-G2 | Algorithms/JSON | 实施批次 2（可并行 lane） | 稳定算法向量、既有 JSON SSOT 适配证据 |
| C4-G3 | 双轨/SDK 验收 | 实施批次 3 | Native/WASM/matrix/ABI/offline evidence |
| C4-G4 | v0.4.0 出口 | 实施批次 3（唯一集成 lane） | 版本/proof/文档同步；放行 v0.5.0 集成 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解/停止条件 |
|---|---|---|
| Value 演变为任意动态对象 | 第二类型系统、FFI 不可控 | 闭集由 registry 生成；拒绝函数/指针/循环引用；Schema 不足则先 RFC |
| 集合绕过 P13 | 普通模块出现第二 wire | OFSTD resource 只在所属实例 API 内；普通模块 composite 仍为 Canonical JSON |
| JSON 实现复制 | byte spelling 漂移 | 复用既有 RFC/oracle/runtime；snapshot 不同即失败 |
| 泛型容器造成符号爆炸 | ABI/SDK 难维护 | type kind 参数化；不为元素类型展开 C 函数 |
| comparator callback/iterator 泄露 | callback 生命周期和 C++ ABI 风险 | v0.4.0 明确禁止；只用 registry total order 和 copy-out |
| 资源销毁竞态 | UAF/stale handle | generation/tombstone、BUSY/INVALID 映射与压力负例先固定 |
| 批次 C 并行冲突 | registry/Generator 二次实现 | 唯一 Foundation Integrator；能力互斥；共享文件串行 |
| 前一版本未闭环 | 在不稳定 SSOT 上叠加 | v0.1.0–v0.3.0 任一未完成即 blocked |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### contractPolicies [SSOT、资源与 ABI]

- policy/prerequisite-closure: v0.1.0–v0.3.0、`ofsn_*` 命名、唯一 registry/manifest/Generator 扩展点与必要 RFC/Schema MUST 先闭合，缺一项本版本 MUST blocked; bind=feature/governance-gate
- policy/value-registry-derived: Value kind、编号、hashable/orderable 分类、语言映射、JSON 映射与测试向量 MUST 从唯一 registry 派生；Numeric 复用同一 uint64 scalar invariant，String/Bytes deep copy 必须复用 v0.3.0 同源内部 storage primitive 与 alloc/free 语义但不得复用其 handle，MUST NOT 复制类型闭集或 owning bytes 算法; bind=feature/value-contract,feature/collection-resources
- policy/p13-single-wire: OFSTD resource MAY 仅在获批范围内作为实例绑定资源使用，普通模块 composite wire MUST 继续使用现有 Canonical UTF-8 JSON；MUST NOT 建第二 JSON/wire/oracle; bind=feature/governance-gate,feature/canonical-json-adapter
- policy/resource-instance-owned: Value/List/Deque/Map/Set MUST 是同一 `collections` unit 的资源并绑定所属 Native/WASM 实例，有显式 clone/destroy、上限和 stale/destroy-race 语义；不得接收或输出其它 unit handle; bind=feature/value-contract,feature/collection-resources,feature/conformance
- policy/cross-unit-copy-carrier: Numeric/Memory 与本 unit 之间 MUST 只用 registry 派生标量/pointer+length/Canonical JSON copy carrier，禁止复用 `ofsn_numeric_t` 或 `ofsn_memory_buffer_t`; bind=feature/value-contract,feature/canonical-json-adapter,feature/conformance
- policy/no-cpp-abi-leak: C ABI MUST NOT 暴露 STL、template、iterator、reference、allocator、exception、任意 comparator/callback 或借用内部节点; bind=feature/collection-resources,feature/algorithms,feature/generator-sdk
- policy/parameterized-capi: 类型、端点和排序方向差异 MUST 通过稳定枚举/参数表达；不得按每个元素类型或 front/back 展开同义 C 函数; bind=feature/value-contract,feature/collection-resources,feature/algorithms
- policy/sdk-zero-semantics: typed collection 与 Queue/Stack MAY 由 SDK 生成，但 MUST 只包装同一 C ABI，MUST NOT 重写集合、比较、缺失值或 JSON 语义; bind=feature/generator-sdk

### deliveryPolicies [并行、增量与证据]

- policy/batch-c-ownership: v0.4.0 与 v0.5.0 MAY 在批次 C 互斥 lane 并行实现，但Schema、IR/IDL、emit-context-resource-lifecycle、共享registry/manifest/version/Generator核心与集成验收MUST由唯一Foundation Integrator按v0.4.0→v0.5.0串行处理，C4-C只能提交共享lowering测试或patch建议; bind=feature/governance-gate,feature/generator-sdk,feature/version-closeout
- policy/incremental-extension-only: 本版本 MUST 只使用 v0.1.0 的 add-only registry/template 扩展机制；若需要重写 registry、emit 或 runner 核心循环 MUST blocked 并回到架构决策; bind=feature/generator-sdk,feature/version-closeout
- policy/evidence-and-claim-ceiling: 文档、生成、Core/C API、Native/WASM、SDK matrix、ABI/export、offline 与版本 evidence MUST 分层记录；v0.4.0 通过不证明全 OFSTD、模块迁移或 v1.0.0 发布完成; bind=feature/conformance,feature/version-closeout

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### contractFeatures [契约与 Core feature]

- feature/governance-gate: done: 前置版本、RFC-0016、resource_result、VIR-022与唯一lifecycle lowering闭合; type=doc; files=docs/rfc/RFC-0016-ofstd-v0-4-value-collections-resource-contract.md,docs/architecture/OFSTD-Architecture.md,docs/_tooling/plan/0027-ofstd-v0-4-0-value-collections-json-plan.md; tests=tests/compiler/resourceResultOwnership.test.mjs,tests/generator/resourceResultOwnership.test.mjs,tests/compiler/resourceThreadSafeDeferral.test.mjs
- feature/value-contract: done: 唯一registry派生19个ValueKind及DSL/IR/IDL、Core、C ABI、六target和optional resource lowering; type=code; files=ofsl/dsl/modules/collections/collections.ofsl.ts,cpp/core/collections,cpp/core/ofstd; tests=tests/compiler/valueKindRegistry.test.mjs,tests/compiler/resourceResultOwnership.test.mjs,tests/ofstd/check-collections-contract.mjs,tests/ofstd/check-collections-value-core.mjs
- feature/collection-resources: done: 有界List/Deque/Map/Set使用deep copy independent结果与单实例归属; type=code; files=ofsl/dsl/modules/collections/collections.ofsl.ts,cpp/core/collections,cpp/c_api/ofsn_collections.h; tests=tests/ofstd/check-collections-value-core.mjs,tests/collections/checkRuntimeMatrix.mjs
- feature/algorithms: done: sort/binarySearch/reverse/rotate/equal使用registry orderable分类且无callback ABI; type=code; files=ofsl/dsl/modules/collections/collections.ofsl.ts,cpp/core/collections; tests=tests/ofstd/check-collections-value-core.mjs,tests/collections/native/resource_sdk_smoke.cpp
- feature/canonical-json-adapter: done: Native严格复用P13 oracle并覆盖UTF-8、float spelling、key、Base64和上限; type=code; files=cpp/core/ofstd/ofstd_canonical_json.h,cpp/core/collections/collections_core.cpp; tests=tests/ofstd/check-collections-value-core.mjs,tests/fixtures/composite/canonical-json-oracle.json

### deliveryFeatures [生成、验收与版本 feature]

- feature/generator-sdk: done: 既有registry/templateGroup统一生成C/C++/TS-Node-PHP-Java-Python与WASM exports，语言保留字和resource optional由共享模型机械映射; type=code; files=ofsl/dsl/modules/collections/collections.ofsl.ts,scripts/generator/lib/logical-type-model.mjs,scripts/generator/lib/emit-context-resource-lifecycle.mjs,ofsl/registry/sdk-targets.json; tests=tests/generator,tests/collections/checkRuntimeMatrix.mjs
- feature/conformance: done: focused、真实Native/WASM、六SDK stateful runtime matrix、0.4 ABI/IDL baseline、Collections MSVC ASAN 88/0与绑定实现提交的release receipt均通过；Collections UBSan/LSan未提升为通过; type=code; files=tests/ofstd,tests/collections,tests/modules/ofstd,baseline/idl/0.4.0,baseline/abi/0.4.0,reports/release/0.4.0; tests=tests/ofstd/check-collections-value-core.mjs,tests/collections/checkRuntimeMatrix.mjs,tests/modules/ofstd/check-matrix.mjs
- feature/version-closeout: done: repo-wide基础包版本、Plan/Architecture/SPEC/索引/proof与0.4.0 release receipt已同步，独立findings-first审计P0/P1/P2为零; type=doc; files=packages,tests/release/versionSync.test.mjs,docs/_tooling/plan/0027-ofstd-v0-4-0-value-collections-json-plan.md,docs/architecture,reports/release/0.4.0; tests=tests/release/versionSync.test.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/version-closeout: pass: 0.4 release gate为add-only，package、matrix、sanitizer、commit binding与receipt通过；独立审计零finding; tests=tests/release/versionSync.test.mjs,reports/release/0.4.0/artifact_manifest.json,reports/release/0.4.0/audit_report.json; covers=policy/batch-c-ownership,policy/incremental-extension-only,policy/evidence-and-claim-ceiling; reviewed=Codex-main+collections_v04_independent_audit; datetime=2026-08-15T08:33:49+08:00
- test/implementation-runtime-matrix: pass: Core与ASAN均88/0，六SDK覆盖所有权边界；Collections UBSan/LSan未提升为通过; tests=tests/compiler/valueKindRegistry.test.mjs,tests/compiler/resourceResultOwnership.test.mjs,tests/ofstd/check-collections-contract.mjs,tests/ofstd/check-collections-value-core.mjs,tests/fixtures/composite/canonical-json-oracle.json,tests/collections/checkRuntimeMatrix.mjs,tests/collections/native/resource_sdk_smoke.cpp,tests/modules/ofstd/check-matrix.mjs,tests/generator; covers=policy/value-registry-derived,policy/resource-instance-owned,policy/sdk-zero-semantics,policy/evidence-and-claim-ceiling; reviewed=Codex-main; datetime=2026-08-15T08:20:00+08:00
- test/value-contract-partial: pass: registry、resource_result、六SDK负例及Core早期里程碑通过，现由完整runtime matrix补齐; covers=policy/value-registry-derived,policy/cross-unit-copy-carrier,policy/resource-instance-owned; reviewed=Codex-main+value_contract_partial_audit; datetime=2026-08-15T06:22:00+08:00
- test/governance-resource-result-gate: pass: 公共RED有效，VIR-022与唯一lifecycle lowering GREEN，独立审计零finding; covers=policy/prerequisite-closure,policy/batch-c-ownership,policy/incremental-extension-only; reviewed=Codex-main+resource_result_milestone_audit; datetime=2026-08-15T05:35:00+08:00
- test/rfc0016-gate: pass: 前置版本闭环，RFC-0016获维护者批准且独立审计零finding; covers=policy/prerequisite-closure,policy/p13-single-wire,policy/resource-instance-owned; reviewed=maintainer-and-rfc0016-independent-audit; datetime=2026-08-15T05:07:19+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

completed；Plan 0027 的 Value、Collections、Algorithms、Canonical JSON、唯一生成链、Native/WASM、六 SDK、所有权负例、baseline、sanitizer 可用 lane、独立审计和 release receipt 已闭环。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持 v0.4 SSOT 与 receipt 不回退；下一版本严格按 Plan 0028 推进 Time/Random，普通 OFSL 模块迁移继续锁定到 v0.9。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

v0.4 实现提交为 `f7bd554d`；release gate 已相对 0.3.0 证明 add-only，并通过 package、matrix、既有 OFSTD sanitizer 与 commit binding，生成 `reports/release/0.4.0`。Collections 自身 Core 与 MSVC ASAN 均 88/0、六 SDK 真实矩阵通过，独立终审 P0/P1/P2 为零；该结论不证明 v0.5、OFSTD v1.0 或普通模块迁移完成。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.2 | 2026-08-15 | clean-checkout release gate与commit binding通过，同步Architecture、Collections SPEC、开发索引、进度日志和proof，正式关闭v0.4。
- 1.1 | 2026-08-15 | 完成Value/Collections/Algorithms/Canonical JSON、direct optional resource lowering与六SDK真实runtime matrix，冻结0.4 baseline并转入最终验收。
- 1.0 | 2026-08-15 | 关闭独立审计的registry directive与六SDK raw resource构造边界，补kind/长度优先级及1 MiB双边界，focused复审P0/P1/P2归零。
- 0.9 | 2026-08-15 | Value唯一registry、契约、primitive Core与单模块Native形成partial证据，集合Canonical JSON与交付验收保持pending。
- 0.8 | 2026-08-15 | 完成governance-gate：resource_result字段SPEC、VIR022、唯一lifecycle lowering及统一生成/check闭环，转入Value公共RED。
- 0.7 | 2026-08-15 | RFC-0016获维护者明确批准并标记accepted；Plan0027由rfc-blocked转为implementation-unlocked。
- 0.6 | 2026-08-15 | 修正静态元数据验证与运行时owner/实例校验分层，后者纳入C ABI、Native/WASM与六SDK负例。
- 0.5 | 2026-08-15 | 将RFC-0016资源结果关系细化为直接依赖清单，补齐independent生命周期验收矩阵与共享lowering串行所有权。
- 0.4 | 2026-08-15 | 同步v0.1至v0.3前置闭环并登记RFC-0016 proposed；冻结显式资源结果关系获批前的protected实现。
- 0.3 | 2026-08-12 | 按独立审计收敛为单一 collections 状态型 unit，跨 unit 仅 copy carrier，消除 Buffer/Numeric handle 复用。
- 0.2 | 2026-08-12 | 细化 Value/Collections/Algorithms/Canonical JSON 能力、P13/RFC 阻塞门、批次 C 并行边界、API/类型/错误矩阵与版本验收出口。
- 0.1 | 2026-08-12 | 通过 AIAudit 受管 create 创建最小 PlanV1 骨架。
