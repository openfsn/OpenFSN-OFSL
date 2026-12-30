---
id: ofsl-architecture-spec-ofstd-collections
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: active
module: ofstd
version: "1.3"
datetime: "2026-08-15T08:33:49+08:00"
---

# title [SPEC-OFSTD-Collections：Value 与集合契约]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围与边界 |
| `requirements` | 需求定义 |
| `principles` | ValueKind、carrier、资源与限制 |
| `structuredRules` | 约束规则 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSTD 跨平台标准库架构](../../OFSTD-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

冻结 Plan 0027/RFC-0016 的 collections 单元、registry 派生 ValueKind、Value carrier 与资源所有权，禁止 Core、Generator 或 SDK 自行复制闭集和编号。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

v0.1 已建立唯一 primitive type registry，v0.2/v0.3 已冻结 Numeric raw payload、UTF-8、Bytes 与唯一分配器；RFC-0016 已接受显式 resource_result 与 independent deep copy。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

面向 Compiler/Generator、Collections Core、C ABI、Native/WASM、六 SDK 与 conformance 维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 Value 与本版本集合资源，不改变普通模块 P13 wire，不新增 ofstd_*、全局错误码、第二 registry/Core/allocator、callback、view、iterator 或线程安全承诺。Native Canonical JSON validator只是既有P13/RFC/oracle的Core投影，不拥有第二wire、格式或规则真源。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

唯一手写契约是 ofsl/dsl/modules/collections/collections.ofsl.ts，唯一类型 owner 是 scripts/compiler/lib/type-registry.mjs，唯一 Core 是 cpp/core/collections/**；IR/IDL、C ABI、WASM exports 与六 target 只能由既有 Compiler/Generator 生成。

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] ValueKind 编号、carrier、hashable/orderable、JSON/SDK 分类从唯一 type registry 投影。
- [x] Value primitive kinds 具备 create/clone/destroy/getKind/getScalar/copyBytes 与 independent 资源返回。
- [x] 集合型 Value 复用既有 Canonical JSON 规则真源，并完成UTF-8、canonical spelling、深度、节点和总字节上限。
- [x] List/Deque/Map/Set、Algorithms、Native/WASM与六SDK stateful runtime matrix已完成；v0.4 clean-checkout release receipt与独立审计已通过。

## principles [Value 与集合细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### valueKindRegistry [ValueKind 唯一投影]

`ValueKind` 从 1 起连续发布且 only-add：`NULL=1`、`BOOLEAN=2`、`INT8=3`、`UINT8=4`、`INT16=5`、`UINT16=6`、`INT32=7`、`UINT32=8`、`INT64=9`、`UINT64=10`、`FLOAT32=11`、`FLOAT64=12`、`CODE_POINT=13`、`STRING=14`、`BYTES=15`、`LIST=16`、`DEQUE=17`、`MAP=18`、`SET=19`。DSL 使用空 `ValueKind` enum + `@ofsl.registry value-kind`，禁止复制成员或编号。

| kind | carrier | hashable | orderable | JSON 分类 |
|---|---|---:|---:|---|
| Null | none | 否 | 否 | null |
| Boolean、整数 | scalar | 是 | 是 | boolean/number；int64/uint64 用规范十进制 string |
| Float32/Float64 | scalar | 否 | 是 | finite number |
| CodePoint | scalar | 是 | 是 | string |
| String | bytes | 是 | 是 | UTF-8 string |
| Bytes | bytes | 是 | 是 | canonical Base64 |
| List/Deque/Map/Set | Canonical JSON bytes | 否 | 否 | array/object |

### carrierContract [carrier 与错误优先级]

`valueCreate(kind, scalarPayload, bytesPayload)` 先验证 kind，再验证 payload 长度，再验证该 kind 的 scalar canonical 规则和未使用 carrier 零/空规则。Null 的两个 carrier 均为空；Boolean 只允许 0/1；整数与浮点复用 Numeric canonical raw payload；Float 必须 finite；CodePoint 必须是 Unicode scalar value；String 必须为无 NUL 的合法 UTF-8；Bytes 不解释编码。当前 primitive payload 上限为 1 MiB。非法组合返回 `OFSN_ERR_INVALID_ARG`，分配失败返回既有资源耗尽映射，失败不得创建 registry entry。

集合型Value只接受同一P13/RFC/oracle规定的Canonical UTF-8 JSON bytes；Core投影必须拒绝空白、非canonical number/string/Base64、重复或非UTF-8顺序object key、错误root kind以及超过深度、节点和总字节上限的输入。JSON bytes以immutable copy保存，不引入第二wire或宿主对象identity。

### resourceContract [资源与 API]

Value 是 immutable resource。`valueCreate` 与 `valueClone` 的 `resource_result` 固定为 `independent`；clone 必须 deep copy，source 关闭后 clone 继续可用且不改变 source dependent count。公开读取拆为 `valueGetKind`、`valueGetScalar`、`valueCopyBytes`，因为 IDL v1 禁止非 void return 与 scalar out 混合；SDK 可组合门面但不得改变 C ABI 或复制语义。

List/Deque/Map/Set与Value属于同一collections owner context。集合写入和get/remove/peek/pop结果均deep copy，结果为independent resource；空Deque/Map结果使用direct optional resource返回，C ABI固定为`out_handle + out_present`。Map/Set使用registry派生hashable准入，所有容器固定element/key/value kind与maxEntries/maxPayloadBytes，禁止跨owner或跨WASM实例句柄。

Algorithms仅作用于List：`sort`/`binarySearch`使用registry派生orderable准入和稳定升降序，`reverse`/`rotate`/`equal`不接收callback、locale或宿主比较器。所有offset/count先做有界算术，异常统一映射到既有状态码。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/value-kind-single-owner: ValueKind编号、carrier、hashable/orderable与JSON/SDK分类只来自scripts/compiler/lib/type-registry.mjs，DSL空枚举机械投影，禁止第二闭集; bind=feature/value-registry
- policy/value-carrier-closed: 每个ValueKind只能使用表中carrier，未使用scalar必须0、未使用bytes必须空，Numeric/UTF-8/Bytes复用既有语义且非法组合fail-closed; bind=feature/value-core
- policy/value-independent-resource: valueCreate/valueClone返回independent resource，clone为deep copy且不登记source dependency; bind=feature/value-contract
- policy/value-json-single-contract: 集合型Value只接受既有P13/RFC/oracle定义的Canonical JSON并执行深度/节点/字节上限，Native validator不得拥有第二wire、格式或规则真源; bind=feature/canonical-json
- policy/collections-claim-ceiling: Core、Native/WASM与六SDK matrix通过仍不替代版本release receipt，也不证明OFSTD v1或普通模块迁移完成; bind=feature/value-contract,feature/conformance

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/value-registry: done: 唯一type registry已派生19个ValueKind及DSL空枚举投影; type=code; files=scripts/compiler/lib/type-registry.mjs,scripts/compiler/lib/build-semantic-model.mjs,ofsl/registry/primitive-types.generated.json; tests=tests/compiler/valueKindRegistry.test.mjs
- feature/value-contract: done: Value DSL/IR/IDL、generated C ABI/六target与independent/optional资源返回已形成; type=code; files=ofsl/dsl/modules/collections/collections.ofsl.ts,ofsl/idl/collections/collections.json,cpp/core/collections/collections_core.cpp; tests=tests/ofstd/check-collections-contract.mjs,tests/compiler/resourceResultOwnership.test.mjs
- feature/value-core: done: 19 kinds完成carrier校验、immutable存储、clone/destroy、集合资源与共享UTF-8/allocator复用; type=code; files=cpp/core/collections/collections_core.h,cpp/core/collections/collections_core.cpp,cpp/core/ofstd/ofstd_utf8.h,cpp/core/ofstd/ofstd_value_kind_registry.generated.h; tests=tests/ofstd/check-collections-value-core.mjs,tests/ofstd/check-memory-core.mjs
- feature/canonical-json: done: 既有P13/RFC/oracle的Native投影完成canonical spelling、UTF-8、Base64、key顺序及深度节点字节上限; type=code; files=cpp/core/ofstd/ofstd_canonical_json.h,cpp/core/collections/collections_core.cpp; tests=tests/fixtures/composite/canonical-json-oracle.json,tests/ofstd/check-collections-value-core.mjs
- feature/conformance: done: Native/WASM与六SDK stateful matrix、0.4 baseline、Collections MSVC ASAN 88/0、独立审计和绑定实现提交的release receipt已通过；Collections UBSan/LSan未提升为通过; type=code; files=tests/collections,tests/modules/ofstd,baseline/idl/0.4.0,baseline/abi/0.4.0,reports/release/0.4.0; tests=tests/collections/checkRuntimeMatrix.mjs,tests/modules/ofstd/check-matrix.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/version-closeout: pass: 0.4 add-only、package、matrix、sanitizer、commit binding与receipt通过；独立终审零finding; tests=tests/release/versionSync.test.mjs,reports/release/0.4.0/audit_report.json; covers=policy/value-kind-single-owner,policy/value-independent-resource,policy/value-json-single-contract,policy/collections-claim-ceiling; reviewed=Codex-main+collections_v04_independent_audit; datetime=2026-08-15T08:33:49+08:00
- test/collections-runtime-matrix: pass: Core与ASAN均88/0，六SDK覆盖所有权边界；Collections UBSan/LSan未提升为通过; tests=tests/compiler/resourceResultOwnership.test.mjs,tests/ofstd/check-collections-value-core.mjs,tests/ofstd/check-memory-core.mjs,tests/fixtures/composite/canonical-json-oracle.json,tests/collections/checkRuntimeMatrix.mjs,tests/modules/ofstd/check-matrix.mjs; covers=policy/value-carrier-closed,policy/value-json-single-contract,policy/collections-claim-ceiling; reviewed=Codex-main; datetime=2026-08-15T07:05:00+08:00
- test/value-contract-focused: pass: 有效RED后契约、resource生成、12模块379制品及六SDK构造边界通过，复审零finding; tests=tests/compiler/valueKindRegistry.test.mjs,tests/ofstd/check-collections-contract.mjs,tests/generator/resourceLifecycleSixTargetContract.test.mjs; covers=policy/value-kind-single-owner,policy/value-independent-resource,policy/collections-claim-ceiling; reviewed=Codex-main+value_contract_partial_audit; datetime=2026-08-15T06:22:00+08:00
- test/value-core-focused: pass: primitive Value Core为31/0并覆盖kind优先、超限拒绝与exact 1 MiB接受，抽取共享allocator/UTF-8后Memory回归54/0，collections单模块Native静态库编译通过；后续集合JSON/WASM/六SDK runtime由collections-runtime-matrix补齐; covers=policy/value-carrier-closed,policy/value-json-single-contract,policy/collections-claim-ceiling; reviewed=Codex-main+value_contract_partial_audit; datetime=2026-08-15T06:22:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active/v0.4-accepted。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持 Collections 契约与 v0.4 receipt 不回退；后续 only-add 演进须继续复用唯一 registry、Core、Canonical JSON 与 Generator 链。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

唯一 registry、DSL/IR/IDL、Value/集合/算法/Canonical JSON Core、生成 C ABI、Native/WASM、六 SDK、0.4 baseline、独立审计与 release receipt均已闭环。Plan 0028 已解锁，普通模块迁移继续锁定到 v0.9。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-08-15 | clean-checkout release gate与commit binding通过，独立终审零finding，正式接受v0.4 Collections规格实现。
- 1.2 | 2026-08-15 | 完成Value/集合/算法/Canonical JSON与六SDK stateful matrix，记录sanitizer环境边界并转入最终验收。
- 1.1 | 2026-08-15 | 接受RFC-0016 resource_result并关闭registry directive与六SDK raw resource构造边界。
- 1.0 | 2026-08-15 | 冻结registry派生ValueKind、carrier、primitive Value资源与集合JSON延期边界。
