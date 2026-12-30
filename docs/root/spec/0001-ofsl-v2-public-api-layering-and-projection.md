---
id: ofsl-spec-public-api
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: active
module: root
version: "1.13"
datetime: "2026-09-28T11:34:47+08:00"
---

# title [OFSL v2 公共 API 分层、跨语言投影、资源与权限边界统一规格]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

规定 v2 公共 API 分层、跨语言投影与资源权限边界。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 已接受 RFC-0020 |
| `overview` | 治理规格地位、目的、读者和边界 |
| `scope` | 公共表面、类型、线程安全与投影范围 |
| `requirements` | 可独立验证的字段级目标规格 |
| `principles` | 唯一字段 owner、exposure、命名、值、Runtime、并发与交付细则 |
| `structuredRules` | 可审计的规格约束 |
| `featureList` | 规格审查与实施状态 |
| `acceptanceRecords` | 当前待审记录 |
| `currentStatus` | active 治理状态和声明上限 |
| `versionHistory` | 文档版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[RFC-0020 OFSL v2 分层公共表面不兼容升级](../../rfc/RFC-0020-ofsl-v2-layered-public-surface-breaking-upgrade.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

定义 RFC-0020 同步到 active SSOT 的字段级公共 API 规格：declaration 分类投影、`publicOwner`/`publicSubject`/`publicVerb` 映射、类型/所有权/错误/权限/线程安全、`dispose` 分派与验收规则。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

统一规范 v2 per-declaration exposure、`openfsn` C++ canonical namespace、`ofsn_<subject>[_<verb>]` 投影、VIR-023 精细 subject 与 capability 线性化边界。在 active SSOT 与 readback 同步前，不以本文证明 v2 已实现。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

DSL/IR/IDL、Compiler/VerifyIRPass、Generator、C ABI/Core、C++/TS SDK、WASM runtime、测试与 release 维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖公共语义元数据与 active target（C/C++/TS/派生 JS/Native/WASM）投影，不定义算法实现体；frozen 资产不在本规格范围。已落实 Batch 0 边界及 `Spec0003` 评审输入，现同步 RFC-0046 O2 与 VIR-023 精细 `public_subject` 投影规则。
## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

| 范围 | 本规格定义 | 不定义/禁止 |
|---|---|---|
| 语义真源 | DSL declaration exposure、public owner/subject/verb、contract resource capability | registry/template/目录的重复声明 |
| IR/IDL | 字段存在性、枚举、交叉约束与单次 Verify | 二轮 IDL validator 或 Generator 语义推断 |
| 类型 | primitive 复用、logical value、宿主映射、ownership/borrow/transfer | `Memory`/`Collections` service 或自制容器类型 |
| API | Portable Application Contract 的名称、输入、输出、错误、权限和线程安全 | 每语言手写实现/手写 façade |
| Runtime | allocator quartet 的 Native Runtime ABI 和 WASM glue 边界 | TS/JS public allocator API |
| resource | 现有 owner envelope/lease/lifecycle 的 capability 驱动通用化 | 第二 registry、第二 allowlist、全局锁 |
| 物理交付 | C/C++ header、binary/WASM export、SDK/package export 分类 | 用 physical export 推导 public API |
| 版本 | 新 major 的一次 breaking cutover 与负向旧 API 测试 | alias、fallback、旧新双真源 |

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] RFC-0020 与目标 major 已接受；本规格作为治理输入 active，但实现仍 blocked，直至机器矩阵/readback闭合。
- [ ] 每个 declaration MUST 由 DSL 中唯一 exposure/public owner/subject/verb/capability 机械投影全部 active 目标。
- [ ] logical value、Runtime ABI、resource lifecycle 与独立模块 MUST 复用既有单一实现并满足下列细则。
- [ ] 任一 required 质量、consumer、平台或 release 证据缺失 MUST 保持 pending/blocked。

## principles [公共 API 设计细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### sourceOfTruth [字段与 owner]

| 事实 | 唯一 owner | IR/IDL 行为 | Consumer |
|---|---|---|---|
| primitive 与基础 lowering | `scripts/compiler/lib/type-registry.mjs` | Compiler 引用 descriptor，不复制数组 | C/SDK type lowerer |
| declaration exposure | `.ofsl.ts` `@ofsl.exposure` | MUST 原样规范化并 schema 校验 | export/header/SDK/bridge allowlist |
| public 认知 owner | `.ofsl.ts` `@ofsl.public_owner` | MUST 是稳定、非目录推断的逻辑路径 | C++ namespace/class、TS ESM/export |
| C subject/verb | `.ofsl.ts` `@ofsl.public_subject`/`@ofsl.public_verb` | repo-wide uniqueness pass 检查 | `ofsn_<subject>[_<verb>]` |
| method thread safety | `.ofsl.ts` `@ofsl.thread_safe` | v2 public method MUST 显式 true/false | C/SDK 文档、conformance vectors |
| resource linearization capability | `.ofsl.ts` file tag `@ofsl.file.resource_thread_safety` | 只允许 `none` 或 `linearized` | VerifyIRPass 与 Generator 共用 |
| unit 组合与 target 状态 | `modules.json`/`sdk-targets.json` | 只登记组合/交付 | build/pack/matrix，不拥有语义 |

### exposureProjection [分类投影]

| `exposure` | C header | Native binary export | C++ SDK | TS/JS SDK | WASM export | package public export |
|---|---|---|---|---|---|---|
| `value_type` | 仅必要 carrier/type definition | 否 | public value mapping | public value mapping | 仅 carrier 需要 | 类型/DTO public |
| `portable_api` | public stable C function/type | 是 | public | public | glue 调用所需稳定 export | public |
| `native_runtime_abi` | public runtime header | Native 是 | 仅 RAII/internal use，除非明确为 C++ runtime API | 否 | MAY 供 glue 使用但不进 TS/JS public | C/C++ runtime package only |
| `bridge` | package-private/generated header MAY | 仅所需平台 | 否 | 否 | MAY | 否 |
| `internal` | 否 | 否/hidden | 否 | 否 | 否 | 否 |

分类表达 API 意图，不等同物理 visibility；扩物理 export 仍须负例证明未升为 public contract。

### metadataRequirements [声明元数据]

- [ ] `@ofsl.exposure` MUST 成为所有 v2 declaration 的必填 enum，且一个 declaration 恰有一类。
- [ ] `portable_api` function/type MUST 声明稳定 `publicOwner` 与 `publicSubject`；普通 operation MUST 声明 `publicVerb`，one-shot 算法 subject-only 例外必须在审查清单显式登记。
- [ ] `value_type` MUST 声明 public value owner，不得拥有 service lifecycle/context。
- [ ] `native_runtime_abi`/`bridge`/`internal` MUST 被 public SDK/package 负例拒绝；不得因 WASM export 存在自动升级为 `portable_api`。
- [ ] 缺失、未知、互相冲突或目标无法投影的 metadata MUST 在 VerifyIRPass fail-fast；Generator MUST NOT 补默认 public owner/verb。
- [ ] `modules.json`/`sdk-targets.json` MUST NOT 新增 exposure/public owner/public subject/public verb 副本。

### metadataTagTable [元数据标签与 VIR-023 精细 subject 投影]

元数据沿用现有 JSDoc tag 解析通道，不新增 decorator、第二 IDL 或 sidecar registry；VIR-023 优先以精细 @ofsl.public_subject + 既有 closedVerbs（Spec0003 / ofsl/registry/v2-public-surface.json）+ @ofsl.public_method 投影（如 debug Console 映射 console_*+write/egin/complete/info 零新动词，logger 映射 logger_{session,event,span,diagnostics,recent,sink}，compression 映射 compression_{gzip,deflate}/zlib_stream），确需新通用动词由当批唯一 Integrator 单次升序合入 2-public-surface.json。tag 名称与值域固定如下：

| 附着点 | tag | 必填值/语法 | 交叉约束 |
|---|---|---|---|
| declaration | `@ofsl.exposure` | `value_type\|portable_api\|native_runtime_abi\|bridge\|internal` | 每个 declaration 恰一项 |
| public declaration | `@ofsl.public_owner` | `(<lower_snake>\.)*<PublicTypeName>`；末段为 PascalCase，或仅 `[A-Z][A-Z0-9]*_[0-9]+` | runtime/bridge/internal 禁止借此进入 SDK export |
| portable function | `@ofsl.public_subject` | 全仓稳定 `lower_snake` | 与 verb 机械组成 C symbol |
| portable function | `@ofsl.public_verb` | Spec0003 approved registry 的 `lower_snake`，subject-only 写 `[]` | `[]` 仅允许已登记 one-shot declaration |
| public method | `@ofsl.thread_safe` | `true\|false` | 不允许 Compiler/Generator 依 module 名补默认值 |
| resource-return method | `@ofsl.resource_result` | 现有 resource type ID | 必须同时闭合 ownership 与 dependency |
| contract unit | `@ofsl.file.resource_thread_safety` | `none\|linearized` | unit 无 resource 时必须为 `none` |
| sensitive method | `@ofsl.requires` | 现有 permission list 语法 | 非空时同一 `cSymbol` 在参数 index 0 插入保留名 `const ofsn_context_t* context`，其余参数顺序不变；冲突 fail-fast，禁止 `_with_auth` 第二入口 |

`@ofsl.public_owner` 末段是唯一公开类/类型，前缀只能是 `lower_snake` logical package path：`crypto.hash.SHA256`→`openfsn::crypto::hash::SHA256`、TS ESM `crypto/hash` 的 `SHA256`。`SHA3_224` 是缩写+数字的窄末段例外；中间 PascalCase、多公开末段均非法。C ABI 只读取 subject/verb。service container 是 `internal` composition，不得成为公开 God Service。

### migrationMatrixRequirements [逐声明改造矩阵]

逐声明字段、状态机、digest 规范、readback 与候选 receipt 链的唯一规格是 [OFSL v2 迁移清单与候选协议](0002-ofsl-v2-migration-manifest-and-candidate-protocol.md)。人工台账只负责目标决策；Compiler/Generator/Runtime 不得读取人工台账补语义，机器清单必须从 live DSL→IR→IDL→generated artifacts readback 形成。`unmapped`、`ambiguous`、`manual` 或任一 digest/coverage 不闭合均阻塞一次性 DSL freeze。

### namingRequirements [跨目标命名]

能力取舍、approved verb 与首批逐行命名以 [Spec0003](0003-ofsl-v2-cross-language-public-api-review-baseline.md) 为准；本文仅规定机械投影。

| 语义 declaration | C | C++ | TypeScript/JavaScript | 约束 |
|---|---|---|---|---|
| SHA-256 one-shot | `ofsn_sha256` | `openfsn::crypto::hash::SHA256` | ESM `crypto/hash` 的 `SHA256` | 不生成 `digest/update/finalize/destroy` 或 `SHA256Stream` |
| file read | `ofsn_file_read` | `openfsn::filesystem::File::read` | `File.read` | subject=`file`，verb=`read` |
| directory list | `ofsn_directory_list` | `openfsn::filesystem::Directory::list` | `Directory.list` | directory 与 file SDK owner 分离 |
| logger write | `ofsn_log_write` | `openfsn::logger::Logger::write` | `Logger.write` | 不保留 `logWrite` 双名 |
| UTF-8 encode | `ofsn_utf8_encode` | `openfsn::text::UTF8::encode` | `UTF8.encode` | UTF8 是 codec，不是 String 类型 |

- [ ] C++ canonical root namespace MUST 为 `openfsn`；`ofsl` MUST 只保留在历史文档/receipt，不得存在于 v2 active public headers。
- [ ] TypeScript MUST 使用 ESM/package path；restricted DSL MUST NOT 使用 TypeScript `namespace`，JavaScript MUST 只由 TypeScript 构建派生。
- [ ] C symbol candidate MUST 由 `publicSubject` 与 `publicVerb` 机械产生，并在全仓 public/runtime symbol 集合中证明唯一；冲突时扩大 subject，MUST NOT 用 unit prefix 或 alias 静默遮蔽。
- [x] public verb MUST 来自 Spec0003 的版本化 closed registry；逐行 subject 审核后冻结，冲突时扩大 subject，不新增 verb；Generator 不得推断、alias 或 fallback。
- [ ] public API MUST NOT 使用 `delete`；资源终止用 `destroy` 或 `close`，集合/文件移除用 `remove`。

### primitiveValueRequirements [Primitive 类型投影]

| DSL 类型 | C ABI carrier | C++ 投影 | TS/JS 投影 | 生命周期/线程语义 | v2 动作 |
|---|---|---|---|---|---|
| `void` | 无 payload，仅 status | `void`/status wrapper | `void` | 无值状态 | 保留 primitive |
| `bool` | 固定 `int32_t` | `bool` | `boolean` | copied value | 只接受 `0/1`，其他值 fail-fast |
| `int8` | `int8_t` | `std::int8_t` | `number` | copied value | 保留 primitive/range check |
| `uint8` | `uint8_t` | `std::uint8_t` | `number` | copied value | 保留 primitive/range check |
| `int16` | `int16_t` | `std::int16_t` | `number` | copied value | 保留 primitive/range check |
| `uint16` | `uint16_t` | `std::uint16_t` | `number` | copied value | 保留 primitive/range check |
| `int32` | `int32_t` | `std::int32_t` | `number` | copied value | 保留 primitive/range check |
| `uint32` | `uint32_t` | `std::uint32_t` | `number` | copied value | 保留 primitive/range check |
| `int64` | `int64_t` | `std::int64_t` | `bigint` | copied value | 复用现有 integer-string/bigint lowering |
| `uint64` | `uint64_t` | `std::uint64_t` | `bigint` | copied value | 复用现有 integer-string/bigint lowering |
| `float32` | `float` | `float` | `number` | copied value | 冻结 NaN/Infinity/-0 规则 |
| `float64` | `double` | `double` | `number` | copied value | 冻结 NaN/Infinity/-0 规则 |

### logicalScalarValueRequirements [String/Bytes 逻辑值投影]

| DSL 类型 | C ABI carrier | C++ 投影 | TS/JS 投影 | 生命周期/线程语义 | v2 动作 |
|---|---|---|---|---|---|
| `string` | UTF-8 pointer+length/批准 carrier | `std::string`，输入 MAY 用只读 view | `string` | 输入调用期 borrow，输出 owned | 禁止 `OFString`；UTF8 只做 codec |
| `bytes`/`Uint8Array` | byte pointer+length/批准 carrier | `span<const uint8_t>`→`vector<uint8_t>` | `Uint8Array` | retained/async 必须复制或转移 | DSL 输入/结果统一成一个 canonical bytes 类型 |

### compositeValueRequirements [Composite 逻辑值投影]

| DSL 类型 | C ABI carrier | C++ 投影 | TS/JS 投影 | 生命周期/线程语义 | v2 动作 |
|---|---|---|---|---|---|
| `enum` | 固定宽度整数 + range gate | scoped enum | generated enum/union | copied value | owner-qualified；registry-derived 空 enum 不手填成员 |
| `struct` | canonical UTF-8 JSON pointer+length | generated struct/value class | object/interface | owned aggregate | unknown field 拒绝；字段规则由 Schema 冻结 |
| `optional<T>` | JSON `null` 或 `T` | `std::optional<T>` | `T | null` | owned | 禁止目标端自行选择 `undefined` |
| `list<T>`/readonly array | canonical JSON array | `std::vector<T>` | `ReadonlyArray<T>`→`Array<T>` | owned sequence | 禁止 `OFList`、resource List、ThreadSafeList |
| `map<string,T>` | canonical JSON object | `std::map<std::string,T>` | `Readonly<Record<string,T>>`→`Record<string,T>` | owned map | key 按 UTF-8 byte order 排序，禁止 `OFMap` |
| `set<T>` | canonical-sorted JSON array，重复项拒绝 | `std::set<T>` | `ReadonlySet<T>`→`Set<T>` | owned set | 只扩展唯一 Schema/Compiler，不借 resource Set |

### callbackResourceRequirements [Callback/Resource 投影]

| DSL 类型 | C ABI carrier | C++ 投影 | TS/JS 投影 | 生命周期/线程语义 | v2 动作 |
|---|---|---|---|---|---|
| `WorkCallback` | bridge token/context，不暴露 host pointer | generated callable adapter | generated callback | 由 owner context 管理 | `bridge`；禁止保存 raw host callback pointer |
| `Callback` | opaque registration handle + owner context | RAII registration | disposable registration | `linearized` resource | `portable_api` resource；必须有 create/destroy 与 dependent readback |
| resource handle | opaque handle + owner context | RAII handle | generated disposable owner | `linearized` capability | 只用于共享可变状态；不得伪装逻辑值、跨 unit/WASM |

- [ ] primitive/value kind MUST 继续只有一个 type registry；`list/map/optional` 复用现有 type model，`set` 只通过同一 Schema/Compiler extension 增加。
- [ ] 普通 logical value MUST 通过 owned/immutable/read-only/copy-on-boundary 保证隔离；线程安全只绑定共享 mutable resource 的 owner/lifecycle，不为普通值生成 ThreadSafe wrapper。
- [ ] retained/async/callback 输入 MUST 在调用期内复制或显式转移；输出 MUST 先复制为宿主 owned value，再释放 C/WASM carrier。
- [ ] map/set iteration 与 canonical JSON ordering MUST 按本规格冻结，不得依赖宿主 hash order。
- [ ] UTF8 MUST 只提供 `encode/decode/validate` strict codec；通用 string operation SHOULD 使用宿主标准库，新增 `openfsn::text` operation MUST 有跨语言确定性差异证据与共享向量。

### compositeCarrierRequirements [唯一 composite carrier]

- [ ] `compositeCarrier` MUST 固定为 `canonical_json`；typed carrier、target-specific carrier 与双发射均禁止进入 v2 active surface。
- [ ] carrier MUST 为 UTF-8 pointer+length；decoder MUST 校验 UTF-8、完整消费、最大 byte/depth/item count、重复 key、unknown field、enum/range 与 trailing data，失败不得产生部分对象。
- [ ] object key MUST 按 UTF-8 byte order 排序；`int64/uint64` 字段复用 type registry 的十进制字符串 codec；嵌套 `bytes` 使用 RFC 4648 base64url no-padding；NaN/Infinity 禁止，`-0` 规范化为 `0`。
- [ ] 顶层 raw `bytes` 参数继续使用 byte pointer+length，不先包装 JSON；只有嵌入 composite 时才使用 base64url。所有 target MUST 复用同一 encoder/decoder vectors、property/negative/benchmark 门禁。

### bulkInputRequirements [bytes-only Hash 边界]

- [ ] Hash 保留 bytes-only one-shot。RFC-0025 仅允许 `SHA256Context.create/update/digestHex` bytes resource；digest/error 释放，Native RAII/owner destroy 兜底；destroy 仅 Native ABI、SDK 隐藏。禁 HashSource/file URI/Provider/SHA256Stream、其他算法 update/finalize。
- [ ] one-shot hash MUST 共享内部 bytes validation/dispatch；input limit、empty input、copy/borrow、error、secret cleanup 与 Native/WASM vectors 同源，不逐算法复制；SHA context 同样复用唯一 Core。
- [ ] crypto 禁直调 filesystem C ABI、接收其 handle 或跨 WASM pointer；文件仅按值组合 bytes 与 SHA context。RFC-0025 不批准 file hash API/Provider/条件权限/新依赖边、第二 backend 或 Node target；实施与验收走 Plan0005。

### errorOwnershipSecurity [错误、所有权与安全]

- [ ] fallible portable/native runtime C function MUST 使用稳定 `ofsn_status_t` 或规格批准的 nullable allocation result；C++ exception MUST NOT 跨 C ABI。
- [ ] C++/TS SDK MUST 从同一 status registry 生成相同 code/name/message/module 语义；不得返回部分 success object。
- [ ] 所有 pointer+length、count、capacity、offset、radix、enum、URI/path、crypto key/nonce/tag 参数 MUST 在进入 Core 或分配前校验；失败不得修改 caller-owned 输出。
- [ ] 敏感 operation MUST 继续以 DSL `@ofsl.requires` 为唯一权限真源；secret/key/token MUST NOT 写日志、异常消息、receipt 或测试快照。
- [ ] crypto secret compare/primitive dispatch/key handling MUST 有 constant-time 审查与测试策略；不允许将“使用算法库”自动视为常量时间已证明。

### allocatorRequirements [Native Runtime allocator]

| 函数 | 输入验证 | 成功 | 失败/特殊值 |
|---|---|---|---|
| `ofsn_malloc` | `size <= SIZE_MAX` | 返回同 runtime owner 的 aligned block | oversize 返回 NULL；zero-size 结果须在 accepted SPEC 固定 |
| `ofsn_calloc` | checked `count*size` 且结果 `<= SIZE_MAX` | 返回零初始化 block | overflow/oversize 返回 NULL，不分配 |
| `ofsn_realloc` | pointer 属于同 owner；size checked | 返回新 owner pointer并保留 `min(old,new)` bytes | failure MUST 保留旧 pointer/content；NULL/zero 语义须冻结 |
| `ofsn_free` | pointer 必须属同 runtime/instance | 释放一次 | NULL no-op；foreign/cross-instance pointer 禁止 |

- [ ] `ofsn_alloc` MUST 在 2.0 cutover 被删除，active header/export/package/SDK MUST 无 alias/fallback。
- [ ] C/C++ consumer MAY 使用 Native Runtime header；C++ SDK MUST 以 RAII 封装 scratch/output ownership；TS/JS MUST 无 public allocator export，WASM glue MAY package-private 使用。
- [ ] Native 与每个 WASM instance MUST 同源编译 allocator；pointer MUST NOT 跨 CRT、runtime、unit 或 WASM instance。

### concurrencyRequirements [线程安全与资源生命周期]

- [ ] v2 public function MUST 显式声明 `@ofsl.thread_safe true|false`；缺省不得解释为安全。
- [ ] pure/stateless function MAY 直接声明 thread-safe；带直接 resource/lifecycle 的 function 只有 contract `capabilities.resourceThreadSafety="linearized"` 时 MAY 声明 true。
- [ ] `linearized` MUST 复用现有唯一 registry/envelope/lease、active operation、waiter、dependent count、destroy wait、stale/wrong-owner 与逆序回收；不得按 type/unit 再建 registry。
- [ ] VerifyIRPass 和 Generator MUST 读取同一 capability；`atomic`/`synchronization`/`execution` module-name bypass 与任何第二 allowlist MUST 删除。
- [ ] 每个 resource method MUST 用 conformance vector 明确同实例 read/read、read/write、write/write、destroy/use、destroy/destroy、context destroy、callback/reentrancy 与 retry 结果。
- [ ] implementation MUST NOT 使用全局大锁，MUST NOT 持锁执行 callback、I/O 或跨模块调用；WASM concurrency capability 不足 MUST 返回 not supported/fail-closed。
- [ ] handle MUST 绑定 owner unit/instance，MUST NOT 跨 `.wasm`；SDK 只能跨 unit 复制 canonical JSON 或 primitive/raw bytes 表达的 owned values。

### unitSdkRequirements [Unit、SDK owner 与模块表面]

- [ ] Contract Unit MUST 由 resource/provider owner、C ABI context 与独立 WASM 生命周期决定；SDK owner MUST 由 `publicOwner` 决定。
- [ ] 一个 SDK owner MAY 聚合多个 unit 的 value-only operation，但 manifest 只列 unit 顺序，不得复制 public mapping；任何 resource 跨 unit 需求 MUST 停止并重审 unit owner。
- [ ] OFSTD v2 MUST 删除 public `Memory`/`Collections` God Service；primitive/value/codec/runtime 能力由对应 exposure 分类投影。
- [ ] `crypto` MUST 审查 hash/mac/kdf/symmetric/asymmetric/key owner；one-shot hash 不公开 stream；key/resource 跨 unit 未解决时不得拆物理 unit。
- [ ] `filesystem` SDK MUST 分离 `File` 与 `Directory` 认知 owner并补真实目录 interface；物理 unit 是否拆分只由 resource/provider owner 决定。
- [ ] `filesystem` 删除操作 MUST 投影为 `Path.remove`/`ofsn_path_remove`，权限固定为 `filesystem.delete`，只删除 file 或 empty directory；recursive remove 与 metadata mutation 不得被顺手补入。
- [ ] `logger` MUST 保持单一 `Logger.write(LogRecord)` portable owner；`LogRecord` 至少包含 `level`、`message` 与 optional string context map，并走 canonical JSON。`Logger.write` 必须把已校验、已脱敏、已规范化的完整 `LogRecord` canonical JSON 作为 `ofsn_log_emit(record.level, json, json_len)` 的 UTF-8 `msg` 提交，Runtime sink 因而可观察 `context` 且无需新增第二结构化 sink ABI；`ofsn_log_emit` 仍是独立 `native_runtime_abi`。不得只传原始 `message` 丢失 `context`，不得制造 `Sink`/`Formatter` 或把 opaque bytes 当 portable record。
- [ ] OFSTD logical namespace MUST 使用完整 `synchronization`；`sync` 仅可出现在历史 receipt，不得成为 active alias。

### freezeAndGenerationRequirements [冻结与生成顺序]

- [ ] 全部 active declaration MUST 先完成改造矩阵，再在一个 DSL freeze 批次修改；禁止按 class、method 或 profile 分别 freeze。
- [ ] frozen DSL MUST 按 Spec0002 只记录 per-unit `sourceDigestMap`/`idlDigestMap` 与全候选 `aggregateSourceDigest`/`aggregateIdlDigest`；不得另造 `sourceDigest`、`idlDigest` 或 `*SetDigest` alias。单次 Compiler/VerifyIRPass 发射的 declaration/type/method 数量必须与矩阵一一对应。
- [ ] Generator MUST 先从同一 `idlDigestMap`/`aggregateIdlDigest` 产生 C header/glue/export并通过 symbol/signature/ABI readback，再产生 C++ SDK/adapter/bridge/Core-facing skeleton并通过 freshness/compile/ownership readback；全部 target 必须记录同一 `generationRunId`。
- [ ] Generator 产生的 C++ 不是业务语义实现；只有 `cpp/core/<module>/` MAY 手填算法和状态语义，且 Native/WASM 共用该实现。
- [ ] 数据类型与 OFSTD MUST 先达到 `ofstd-green`，独立模块 Core 才可开始；独立模块发现需要修改 DSL/Schema/Generator/C ABI 时，当前候选 MUST 作废并回到完整 DSL freeze。
- [ ] full generate/build/test/matrix 只对一个 `full-green` 候选执行；开发中 MAY 跑 Schema/Compiler/Generator fixture、Core/C ABI focused，不得每改一个类运行 `build:profiles`、`npm run ci`、pack/materialize/release。

### deliveryAcceptanceRequirements [交付与开源验收]

| 维度 | v2 MUST 证据 |
|---|---|
| API/ABI | 2.0.0 SemVer、IDL/C ABI/WASM baseline、symbol/header/package export allowlist、旧面负例 |
| 行为 | C++ Core 与 TS/WASM shared vectors、C/C++/TS/JS real consumer、稳定 error/ownership/thread semantics |
| 安全 | input negative、permission、secret redaction、crypto constant-time review、fuzz/property |
| 内存/并发 | ASan/LSan/UBSan/TSan、destroy/use model/stress、allocator fuzz、无 UB 与 exception safety |
| 可移植 | required Native platforms、WASM real browser/runtime、32/64-bit carrier/readback，unsupported capability fail-closed |
| 性能 | 每个 hot path 的预算、代表性 benchmark、baseline regression threshold；不得只记录单次耗时 |
| 发布 | reproducible builds、artifact digest/package integrity、dependencies/license/third-party/SBOM/supply-chain、offline install |
| 文档维护 | API reference、examples、migration guide、changelog、contribution/ownership map、生成 freshness |

- [ ] 任一 required evidence 缺失 MUST 保持 pending/blocked；focused GREEN、文档诊断或本机 Windows candidate 均不得单独声明 2.0.0 release GO。
- [ ] 维护者可在 RFC review 改目标 major，但 implementation 前 MUST 绑定唯一新 major；MUST NOT 原地改写 v1 baseline。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### publicApiRules [公共 API 规则]

- policy/draft-non-authoritative: 本文即使 status=active 也仅是治理输入；active SSOT、DSL/IR/IDL 与 readback 未闭合时 MUST NOT 作为 runtime implementation 授权; bind=feature/spec-review,feature/spec-activation
- policy/declaration-exposure-complete: v2 declaration MUST 恰有一个 exposure，并由 DSL 机械进入 IR/IDL/allowlist；缺失/冲突 MUST fail-fast; bind=feature/metadata-schema,feature/spec-activation
- policy/registry-non-semantic: modules/sdk-target registry MUST 只组合/交付，MUST NOT 重复 exposure/public owner/subject/verb/capability; bind=feature/metadata-schema
- policy/target-projection-closed: C/C++/TS/JS/WASM projection MUST 从同一 semantic declaration 生成并分别验证 public/runtime/bridge/internal exports; bind=feature/target-projection,feature/quality-contract
- policy/naming-canonical: C++ root MUST 为 openfsn，TS/JS MUST 为 ESM（resource 按 dispose() 返回分派 sync [Symbol.asyncDispose]/[Symbol.dispose] + static {}），C MUST 为最短全局唯一 ofsn_<subject>[_<verb>]（VIR-023 优先精细 subject + 既有 closedVerbs）且禁 delete/旧 alias; bind=feature/api-naming,feature/target-projection
- policy/public-api-review-basis: 能力retain/add/delete、四语言参考、approved verb与simple/advanced形态 MUST以Spec0003为唯一评审依据，本文只负责机械投影; bind=feature/spec-review,feature/api-naming,feature/target-projection
- policy/owned-logical-values: string/bytes/list/map/set MUST 投影为宿主 owned values，借用不得逃逸，MUST NOT 生成Memory/Collections或ThreadSafe service wrappers; bind=feature/value-projection,feature/target-projection
- policy/declaration-matrix-complete: 全部active declaration MUST在唯一改造矩阵中一一映射，语义列由DSL/IR/IDL readback产生；unmapped/ambiguous/manual MUST阻塞DSL freeze; bind=feature/migration-matrix,feature/metadata-schema

### runtimeAndQualityRules [Runtime 与质量规则]

- policy/composite-one-carrier: v2 composite carrier MUST仅为canonical UTF-8 JSON，MUST NOT发射typed或target-specific第二public wire; bind=feature/spec-review,feature/value-projection
- policy/bulk-input-one-task: Hash MUST保留bytes-only one-shot及共享validation/dispatch；仅RFC-0025允许SHA256Context bytes resource；禁其他算法Stream/Provider/file source/跨模块resource及crypto直调filesystem C ABI; bind=feature/spec-review,feature/bulk-input-contract,feature/module-projection
- policy/native-runtime-allocator: native runtime MUST 使用 malloc/calloc/realloc/free quartet并满足checked/overflow/failure/NULL/owner语义，TS/JS MUST 不公开; bind=feature/runtime-abi,feature/quality-contract
- policy/resource-capability-single-gate: resource thread safety MUST 复用唯一 envelope/lease/lifecycle并由同一 DSL/IDL capability 驱动，禁止模块名 bypass、第二 allowlist/registry或全局锁; bind=feature/concurrency-contract,feature/quality-contract
- policy/unit-sdk-explicit-projection: unit与SDK owner MAY不同但关系 MUST 由DSL/IDL/Generator明确，跨unit只复制owned value且handle不跨wasm; bind=feature/module-projection,feature/target-projection
- policy/security-and-error-stability: public input/permission/secret/error/constant-time/ownership MUST 有共享契约与负向证据；非空requires时同一cSymbol MUST在参数index 0插入保留名context、其余参数顺序不变且owner无例外，重名fail-fast并禁止_with_auth别名；C++异常不得跨C ABI; bind=feature/target-projection,feature/quality-contract
- policy/release-evidence-complete: 2.0 GO MUST 闭合ABI/consumer/security/sanitizer/fuzz/portability/performance/docs/reproducibility/SBOM/supply-chain/export/package/maintainability证据; bind=feature/quality-contract,feature/spec-activation
- policy/frozen-candidate-order: 全部DSL MUST一次freeze，C++与C ABI MUST绑定同一sourceDigestMap/idlDigestMap/aggregateSourceDigest/aggregateIdlDigest/generationRunId，OFSTD_GREEN前禁止独立模块Core，full流程只对唯一final candidate执行; bind=feature/migration-matrix,feature/target-projection,feature/quality-contract

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### plannedFeatures [拟议功能]

- feature/spec-review: done: `OFSL-maintainer` 已接受本规格/Spec0003的`2.0.0`评审基线与Time/Random标杆；machine/readback未闭合; type=doc; files=docs/root/spec/0001-ofsl-v2-public-api-layering-and-projection.md,docs/root/spec/0003-ofsl-v2-cross-language-public-api-review-baseline.md; tests=docs/root/spec/0001-ofsl-v2-public-api-layering-and-projection.md,docs/root/spec/0003-ofsl-v2-cross-language-public-api-review-baseline.md
- feature/migration-matrix: pending: 按Spec0002绑定全类型、OFSTD 11 unit、独立模块的digest/readback/receipt; type=doc; files=docs/root/spec/0002-ofsl-v2-migration-manifest-and-candidate-protocol.md,docs/ofstd/spec/0001-ofstd-v2-dsl-interface-migration-ledger.md,docs/_cross-module/plan/0003-independent-modules-v2-0-0-breaking-upgrade-plan.md; tests=docs/root/tasklist/0000-index-tasklist.md,docs/root/progress/0000-index-progress.md
- feature/metadata-schema: done: 唯一v2 schema/Verify owner grammar经B2通过；live DSL=E; type=code; files=ofsl/schema/ir.v2.schema.json,ofsl/schema/idl.v2.schema.json,scripts/compiler; tests=tests/compiler/batchB2PublicMetadataVerify.test.mjs,tests/migration/v2/batchA.test.mjs
- feature/value-projection: blocked: 复用 type registry 生成canonical JSON/string/bytes/list/map/set owned value；type=code; files=scripts/compiler/lib/type-registry.mjs,scripts/generator,ofsl/schema; tests=tests/compiler,tests/generator,tests/ofstd
- feature/bulk-input-contract: blocked: 建立bytes-only one-shot hash、统一validation/dispatch helper和Native/WASM向量；type=code; files=ofsl/dsl/modules/crypto,cpp/core/crypto,scripts/generator; tests=tests/crypto,tests/runtime
- feature/api-naming: blocked: 生成 openfsn C++、TS ESM 与最短全局唯一 C symbol；type=code; files=generator/templates,scripts/generator; tests=tests/generator,tests/sdk

### runtimeAndDeliveryFeatures [Runtime 与交付功能]

- feature/runtime-abi: blocked: allocator quartet与Native/WASM conformance；type=code; files=cpp/runtime/ofsn_alloc.h,cpp/runtime/ofsn_runtime.cpp,ofsl/ir/foundation/foundation.ir.json,ofsl/schema; tests=tests/runtime,tests/ofstd,tests/release
- feature/concurrency-contract: blocked: 复用resource lowering、无module bypass、统一capability gate；type=code; files=scripts/compiler/lib/verify-ir.mjs,scripts/generator/lib/emit-context-thread-safety.mjs,scripts/generator/lib/emit-context-resource-lifecycle.mjs; tests=tests/compiler,tests/generator,tests/ofstd
- feature/module-projection: blocked: 在 OFSTD/crypto/filesystem/logger 建立 unit→SDK owner 显式映射且不手写 façade；type=code; files=ofsl/dsl/modules,ofsl/registry/modules.json,scripts/generator; tests=tests/ofstd,tests/crypto,tests/filesystem,tests/logger
- feature/target-projection: blocked: 从 IDL 生成 C/C++/TS/JS/WASM 分层表面、单一权限cSymbol和 export allowlist；type=code; files=scripts/generator,generator/templates,scripts/sdk; tests=tests/generator,tests/sdk,tests/build
- feature/quality-contract: pending: 尚未建立 v2 开源质量与 release 全量证据；type=test; files=tests,baseline,reports,docs; tests=tests
- feature/spec-activation: done: RFC-0020与本规格历史激活、active文档同步已验收；本轮SHA256Context边界不声明实现验收; files=docs/root/spec/0001-ofsl-v2-public-api-layering-and-projection.md,docs/architecture; tests=docs/architecture; type=doc

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

### pendingAcceptance [待审记录]

- test/plan0006-context-doc-sync: pass: 规则对齐 RFC-0028；仅文档，不代表实现/ABI_GREEN; covers=policy/security-and-error-stability; reviewed=Codex-subagent; datetime=2026-09-28T11:34:47+08:00
- test/public-owner-grammar-repair: pass: grammar/9 FS；c65/65,m15/15，非DSL/readback/CONTRACT; tests=tests/compiler/batchB2PublicMetadataVerify.test.mjs,tests/migration/v2/batchA.test.mjs; covers=policy/declaration-exposure-complete,policy/naming-canonical,policy/declaration-matrix-complete; reviewed=OFSL-integrator; datetime=2026-08-24T20:11:35+08:00
- test/public-api-benchmark-approval: pass: `OFSL-maintainer` 已接受V1基线、四语言并集、versioned verbs与Time/Random标杆；仅治理，machine/readback/技术证据仍pending; covers=policy/draft-non-authoritative,policy/public-api-review-basis,policy/naming-canonical; reviewed=OFSL-maintainer; datetime=2026-08-24T09:21:16+08:00
- test/spec-approval: pass: 维护者已接受Batch0数据/Hash/permission/resource边界，仅证明治理; covers=policy/draft-non-authoritative,policy/composite-one-carrier,policy/bulk-input-one-task,policy/release-evidence-complete; reviewed=OFSL-maintainer; datetime=2026-08-23T22:12:25+08:00
- test/metadata-and-projection: pending: 未验证逐声明矩阵/freeze/exposure/registry/projection/naming/owned value/unit映射; covers=policy/declaration-matrix-complete,policy/declaration-exposure-complete,policy/registry-non-semantic,policy/target-projection-closed,policy/naming-canonical,policy/owned-logical-values,policy/unit-sdk-explicit-projection,policy/frozen-candidate-order; reviewed=pending; datetime=2026-08-23T12:05:00+08:00
- test/runtime-concurrency-security: pending: 尚未实现或验证 allocator quartet、resource capability 通用门禁与错误/权限/constant-time/ownership; covers=policy/native-runtime-allocator,policy/resource-capability-single-gate,policy/security-and-error-stability; reviewed=pending; datetime=2026-08-23T12:05:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active；治理已接受并同步 RFC-0046 O2 与 VIR-023 精细 subject 投影；实现/readback/release 待验。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

推进 Plan0006 清除 `_with_auth` 双入口，以及 P51-B O2 严格 dispose 分派与 v2.12.0 精细 `public_subject` 投影。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

RFC-0028 与 RFC-0046 O2 / VIR-023 精细 `public_subject` 规则已同步；10 项 V1 与 `ABI_GREEN` pending。
## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.13 (RFC-0046) | 2026-12-09 | 同步 RFC-0046 O2 按 dispose() 返回严格分派 asyncDispose/dispose + static {} 与 VIR-023 精细 public_subject 投影规则。
- 1.13 | 2026-09-28 | 对齐 RFC-0028：受保护操作 Context 固定 index 0、保留名冲突 fail-fast、owner 无例外；实现与 ABI_GREEN 待验。
- 1.12 | 2026-09-28 | 对齐 RFC-0028：权限操作使用单一 cSymbol 条件 auth 签名，删除 `_with_auth` 双公开入口；实现与 ABI_GREEN 待验。
- 1.11 | 2026-08-24 | metadata回执补batchA精确绑定；待文档验收。
- 1.10 | 2026-08-24 | metadata tests绑定；待文档验收。
- 1.9 | 2026-08-24 | B2 grammar/FS owner；非DSL/readback/CONTRACT。
- 1.8 | 2026-08-24 | owner grammar/SHA3规则；B2待验。
- 1.7 | 2026-08-24 | 接入Spec0003公共API评审基线、六个Time verb与Time/Random首批标杆；机器row/readback仍blocked。
- 1.6 | 2026-08-23 | active SSOT同步通过proof与统一audit；实现、machine row与readback仍未闭合。
- 1.5 | 2026-08-23 | `OFSL-maintainer` 接受 Batch 0 治理决策并激活规格输入；实现、machine row 与 readback 仍未闭合。
