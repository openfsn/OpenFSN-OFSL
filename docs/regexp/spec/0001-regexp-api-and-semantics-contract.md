---
id: ofsl-regexp-api-and-semantics-contract
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: draft
module: regexp
version: "0.1.0"
datetime: "2026-12-06T13:35:00+08:00"
---

# title [正则表达式模块 regexp 公开契约、语义规则、安全预算与三端一致性规格]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

规定 `@openfsn/ofsl-regexp` 的 DSL、资源与错误合同、libregexp 回调覆盖及待裁定的隔离边界。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围与边界 |
| `requirements` | 需求定义 |
| `interfaces` | 接口与符号映射 |
| `principles` | 核心语义与偏移规则 |
| `structuredRules` | 约束规则 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |
| `appendix` | 附录（预算表、错误码与已知边界） |
| `architecture` | 技术架构 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[RFC-0039](../../rfc/RFC-0039-regexp-module.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本规格是 regexp 接口、资源与预算的依据。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

选定 QuickJS-ng `libregexp` v0.18.0（MIT），对齐 TS `RegExpExecArray` 与分页接口。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 实施者、独立审计者与 OFSC 7.3。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 `regexp.ofsl.ts`、C ABI、`@ofsl.throws`、三回调防线与预算；语义见 [Spec 0002](./0002-regexp-ecma-semantics-and-verification.md)。
## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

本规格定义 regexp 的 DSL、C ABI、生命周期、预算及错误；ECMA 字段语义见 [Spec 0002](./0002-regexp-ecma-semantics-and-verification.md)。

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [ ] R01：单一 DSL 生成 10 方法及 4 DTO。
- [ ] R02：三端共用 vendored C 引擎、回调与 Core。
- [ ] R03：逐 owner 验证清理、失效、竞争与上限。
- [ ] R04：同向量核对输出、错误与容量重试。

## interfaces [接口定义]
> 要求：定义对外接口的输入、输出、错误码与约束条件。

### methodMapping [10 方法签名与 C ABI]

公用：`@ofsl.action add`、`public_owner regexp.RegExp`、`public_method <同DSL名>`、`requires []`、`authorization_route legacy_literal`、`thread_safe`（仅 `escape=true`）；`compile` 标 `resource_result independent`；每方法显式写 `@ofsl.public_subject`、`@ofsl.public_verb`、`@ofsl.c_symbol`；仅 `ownerCleanup` 为 `native_runtime_abi`，余 `portable_api`；`RegExp.{compile,escape}` 静态，借入句柄的方法为实例方法；C ABI `ofsn_<subject>_<verb>`：

```ts
export default abstract class Regexp {
  abstract compile(pattern: string, flags: string, options: RegExpOptions | null): CompiledRegExp; // regexp/create
  abstract dispose(handle: CompiledRegExp): void; // regexp/destroy
  abstract ownerCleanup(): void; // regexp_owner/cleanup
  abstract test(handle: CompiledRegExp, input: string, startUtf16Index: uint32 | null): boolean; // regexp_match/exists
  abstract exec(handle: CompiledRegExp, input: string, startUtf16Index: uint32 | null): RegExpMatch; // regexp_match/find
  abstract matchAll(handle: CompiledRegExp, input: string, startUtf16Index: uint32 | null, maxMatches: uint32 | null): RegExpMatchPage; // regexp_match/list
  abstract search(handle: CompiledRegExp, input: string): int32; // regexp_index/find
  abstract replace(handle: CompiledRegExp, input: string, replacement: string, replaceAll: boolean, startUtf16Index: uint32 | null): string; // regexp_replace/apply
  abstract split(handle: CompiledRegExp, input: string, limit: uint32 | null, startUtf16Index: uint32 | null, maxItems: uint32 | null): RegExpSplitPage; // regexp_split/apply
  abstract escape(literal: string): string; // regexp_literal/format
}
```

TS 方法为 Promise；同步消费由 OFSC 桥验证。

## principles [核心语义与偏移规则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### libregexpCallbacks [编译、执行及内存的预算边界]

1. 模式先验原始 UTF-8 长度，转换后以显式字节数及尾部 NUL 调用。O(n) 预扫识别转义、普通类、v 嵌套类与 \q{…}，计括号/类深度且不下溢，语法仍交引擎。栈回调只在 parser（libregexp.c:1434,2459）触发。入口与回调成对采样真实栈，核对当前线程剩余栈及余量。Native 512 KiB、WASM 总栈 512 KiB/软帽 320 KiB 为待验证配置，分别核对 MSVC、优化和 ASan。
2. lre_poll_timeout 仅在部分 VM 路径轮询，每次 exec 重设计数。每次回调计 10000，外层每次搜索尝试（含失败）计 1 并加推进码元，整次公开调用共用余额，先比再扣。计量不覆盖全部指令、编译或墙钟时间，维护者须明确防 ReDoS 保证级别，承诺硬截止时另批可中止执行边界。
3. lre_realloc 不抛异常，头部保持最大对齐。size=0 配对释放，空指针为空操作。长度加头/净增先查溢出，非零重分配失败保留原块及原账，记首次原因。仅向 Runtime 分配入口申请并配对释放，跨 ABI 缓冲遵守 allocator quartet。分配记账对象的寿命覆盖所持字节码。

| 配额 | 作用域与计费 |
|---|---|
| heapLimitKiB | 每次公开调用中新发生的引擎回调分配峰值，按含头部的请求字节计。成功保留的主/sticky 字节码转为 owner 持有，后续调用不重复收取旧块。 |
| owner 总额/并发 | 汇总主/sticky 缓存、Core 输入转换/捕获/输出及全部在途分配。跨调用预留与释放须同步，超额 -6；数值和并发上限须在节点 A 决定，4096 仅为活句柄数量帽。 |

编译后核查只覆盖已正常返回的路径。上游 group_names 追加未逐次检查结果，后续读取含 strlen 和 scope 字节；seq_prop_cb 也忽略插入返回值。须核实预算拒绝/系统 OOM 时安全退出，不从后置检查推导中间态安全。

### handleAndErrorContract [资源、缓存及输出]

沿既有 owner registry/envelope 验活并持租约，Core 只持 payload/预算状态，不另建判活表；复用不复用身份及统一清理。thread_safe=false 的资源调用按现行合同串行。当前 moduleOwnerToken 为 SDK 单例，多租户 Native 须明确可信身份或隔离宿主。每条目 sticky 缓存同锁读写，成功后发布、失败不缓存。输入、capture、预算和错误属单次调用，清理与在途引用遵守生命周期。

只执行本 Core 编译的字节码。compile 返回指针或 NULL 均先查预算/OOM原因并配对清理，再区分语法错误。成功后 lre_check_bytecode==0 只证明头及长度；有 named 标志时有界读恰 N 条名字，NUL 后含 scope 字节且末端吻合。exec 的 1/0 为命中/未命中，负值按 appendix 映射。输出追加前核算整个 DTO 的节点及 canonical 转义后字节，裸串计最终 UTF-8。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/regexp-spec-closed-verbs: 10 个 C ABI 符号复用既有 `v2-public-surface.json` 闭集动词且不增全局码; bind=feature/regexp-dsl-contract
- policy/regexp-spec-utf16-safety: 按 ECMA-262 换算 UTF-16/UTF-8 双偏移并区分 `u`/`v` 与非 `u`/`v` 零宽推进; bind=feature/regexp-semantics-core
- policy/regexp-spec-budget-caps: 编译深度、执行轮询、引擎堆及 Core 输出分别限额，分配与错误路径逐项验证; bind=feature/regexp-semantics-core
- policy/regexp-spec-null-empty-distinction: `groups`、`namedGroups` 与 `split` 严格区分 `null` 与 `""`; bind=feature/regexp-semantics-core
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/regexp-dsl-contract: pending: `regexp.ofsl.ts` 契约与 closedVerbs C ABI/SDK 自动生成映射待审计后实施; type=code; files=docs/regexp/spec/0001-regexp-api-and-semantics-contract.md; tests=docs/regexp/spec/0001-regexp-api-and-semantics-contract.md
- feature/regexp-semantics-core: pending: UTF-16 换算、零宽推进、libregexp 回调预算、字符串方法与分页语义; type=code; files=docs/regexp/spec/0001-regexp-api-and-semantics-contract.md; tests=docs/regexp/spec/0001-regexp-api-and-semantics-contract.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/regexp-spec1-v7-audit-r1: fail: 独立源码复审检出2P1（stickyMutex非原子shared_ptr双检锁UB、ASan栈探针缺入口/回调成对采样约束）、P1-5超20KiB及P2预扫防下溢/NUL细节，已完成0.7.0整改待新独立复审; covers=policy/regexp-spec-closed-verbs,policy/regexp-spec-utf16-safety,policy/regexp-spec-budget-caps,policy/regexp-spec-null-empty-distinction; reviewed=independent-auditor-v6; datetime=2026-12-07T06:30:00+08:00
- test/regexp-spec1-v6-audit-r1: fail: 独立深审检出5P0与5P1（含孤立代理输出、静默OOM、lre_realloc四边界、stickyMutex、JSON前置判超-22007与预扫状态机），已完成0.6.0整改待独立复审; covers=policy/regexp-spec-closed-verbs,policy/regexp-spec-utf16-safety,policy/regexp-spec-budget-caps,policy/regexp-spec-null-empty-distinction; reviewed=independent-auditor-v5; datetime=2026-12-06T20:42:00+08:00
- test/regexp-spec1-v5-audit-pass: pass: 新独立审计PASS; covers=policy/regexp-spec-closed-verbs,policy/regexp-spec-utf16-safety,policy/regexp-spec-budget-caps,policy/regexp-spec-null-empty-distinction; reviewed=research-auditor-v4; datetime=2026-12-06T16:37:55+08:00
- test/regexp-spec1-v4-audit-r1: fail: 新独立审计检出6P0与6P1，已完成本规格0.5.0全部对应修正待定向复核; covers=policy/regexp-spec-closed-verbs,policy/regexp-spec-utf16-safety,policy/regexp-spec-budget-caps,policy/regexp-spec-null-empty-distinction; reviewed=research-auditor-v4; datetime=2026-12-06T16:24:44+08:00
- test/regexp-spec-v4-libregexp: pending: 已切换libregexp v0.18.0并拆分Spec 0002、补齐TS对齐类型与分页接口，待新独立审计PASS; covers=policy/regexp-spec-closed-verbs,policy/regexp-spec-utf16-safety,policy/regexp-spec-budget-caps,policy/regexp-spec-null-empty-distinction; reviewed=OFSL-engineer; datetime=2026-12-06T16:00:00+08:00

### legacyAudits [早期评审记录]
- test/regexp-spec-audit-pass: pass: 独立审计最终复核签发PASS，零剩余P0/P1; covers=policy/regexp-spec-closed-verbs,policy/regexp-spec-utf16-safety,policy/regexp-spec-budget-caps,policy/regexp-spec-null-empty-distinction; reviewed=research-auditor; datetime=2026-12-06T14:22:01+08:00
- test/regexp-spec-audit-r2: fail: 原独立只读审计子代理第二轮定向复核确认RFC与Plan零阻断，检出Spec 3项P0与3项P1，已完成全部修正待最终复核; covers=policy/regexp-spec-closed-verbs,policy/regexp-spec-utf16-safety,policy/regexp-spec-budget-caps,policy/regexp-spec-null-empty-distinction; reviewed=research-auditor; datetime=2026-12-06T14:16:24+08:00
- test/regexp-spec-audit-r1: fail: 独立只读子代理首轮方案审计检出7项P0与9项P1，已完成本规格全部对应整改待原审计者定向复核; covers=policy/regexp-spec-closed-verbs,policy/regexp-spec-utf16-safety,policy/regexp-spec-budget-caps,policy/regexp-spec-null-empty-distinction; reviewed=research-auditor; datetime=2026-12-06T13:56:16+08:00
- test/regexp-spec-draft: pending: 规格初稿已完成，待独立子代理审计通过后进入实施与三端验收; covers=policy/regexp-spec-closed-verbs,policy/regexp-spec-utf16-safety,policy/regexp-spec-budget-caps,policy/regexp-spec-null-empty-distinction; reviewed=OFSL-engineer; datetime=2026-12-06T13:35:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

正文修订 0.8.1；SpecV1 元数据保留原值（正式入口未开放更新字段）。RFC proposed，G1b 待准入。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

完成预算、owner 与 ECMA 边界决议，获 RFC 批准及节点 A 确认后实施。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已核对调用预算、资源生命周期与 v2.1 字段。历史验收记录保留原结论，产品运行待取证。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.8.1 | 2026-12-07 | 主代理复核预算、生命周期与 v2.1 字段。
- 0.8.0 | 2026-12-07 | 校准资源归属、错误优先级、捕获与预算合同。
- 0.7.0 | 2026-12-07 | 闭环独立复审 P1-1/2/5 与 P2-1/5：消除 `stickyMutex` 非原子 `shared_ptr` 双检锁 UB、冻结 ASan 成对同域栈探针、补全预扫防下溢/`\q{` 优先级与 `c_str()` NUL 终止，精简文档 <20 KiB 消除告警并更正 `aiaudit` 为 0.2.8。
- 0.6.0 | 2026-12-06 | 闭环独立深审全部 P0/P1：新增非空 lre_compile 后置预算与有界 group_names 校验、输出侧孤立代理统一 -2、lre_realloc 四边界、条目级 stickyMutex、Canonical JSON 节点/转义字节前置判超 -22007、O(n) 预扫状态机、ASan 栈探针与 regexp_core.h 自包含头。
- 0.5.0 | 2026-12-06 | 闭环新独立审计全部 P0/P1：预扫深度+栈帽（WASM 320K）、matchLimit=1e7+循环底费、lre_get_alloc_count、regexp_core.h 含 <map>、split 补 DEPTH_LIMIT_EXCEEDED 与 maxItems 默认 256。
- 0.4.0 | 2026-12-06 | 切换 QuickJS-ng libregexp v0.18.0，拆出 Spec 0002，消除接口表缩写，新增分页 struct/groupNames/indices/可选 namedGroups 与三回调预算合同。
- 0.3.0 | 2026-12-06 | 闭环二轮独立审计复核全部 3 P0 + 3 P1 + P2-1：修正 -6 RESOURCE_EXHAUSTED、@ofsl.throws 仅列模块码、TS TextEncoder 孤立代理分层、类型标签与 subject/verb 映射、escape 16 MiB 上限及 CRLF 边界。
- 0.2.0 | 2026-12-06 | 闭环首轮独立审计全部 P0/P1/P2：修正服务类名/标签/无 reject_unknown_fields、移除 INVALID_UTF8 死码、冻结 PCRE2 选项与 (* 预检、补齐节点预算与 replace/split/escape/并发边界。
- 0.1.0 | 2026-12-06 | 建立 `regexp` 模块字段级契约、语义规则、预算与已知边界规格初稿。

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### budgetAndErrors [预算、可达模块错误与 @ofsl.throws]

| 合同 | 默认与范围 | 结果 |
|---|---|---|
| matchLimit | 10⁷，10⁴..2×10⁸ | 协作计量超过限额 -22004 |
| depthLimit | 256，1..1024 | 预扫或栈限 -22005 |
| heapLimitKiB | 4096，64..65536 | 引擎分配超额 -22006，系统分配失败 -6 |
| maxOutputBytes | 16 MiB，1..64 MiB；escape 固定 16 MiB | 超额 -22007，含未替换的原串返回 |
| maxMatches / maxItems | 各 256，显式 0 为 -2 | 分页软目标，节点硬帽 65536 |
| 模式 / 输入与替换串 / 活句柄 | 64 KiB / 各 64 MiB（UTF-8）/ 每 owner 4096 | -22001 / -2 / -6 |

options 或单字段为 null 取默认，零与范围外选项报 -2。参数、句柄和输出指针先按生成 ABI 验证；引擎首个资源失败优先于后续语法诊断，回调正常退出后再解释返回值。`LRE_RET_TIMEOUT`→-22004，`LRE_RET_MEMORY_ERROR` 结合计费原因返回 -22006 或 -6，`LRE_RET_BYTECODE_ERROR`/内部不变量失败返回 -999。NULL 必填指针按 ABI 返回 -1，空、已销毁或 wrong-owner 资源 -4；SDK 重复 dispose 按生成的生命周期接口验证。裸串及 JSON 的可表示性错误 -2。C ABI 查询容量及短缓冲按既有 probe/-3/retry 合同，不推进游标、不重复发布资源。

模块段拟用 base=22000，六个可达码的符号后缀依次为 INVALID_PATTERN、INVALID_FLAGS、MATCH_LIMIT_EXCEEDED、DEPTH_LIMIT_EXCEEDED、HEAP_LIMIT_EXCEEDED、OUTPUT_LIMIT_EXCEEDED（-22001、-22002、-22004..-22007）。-22003 留空。仅模块码进 `@ofsl.throws`：compile 为模式/标志/深度/堆；test、search 为执行/堆；exec、matchAll、replace 为执行/堆/输出；split 为执行/堆/深度/输出（已验证模式的 sticky 再编译）；escape 为输出；dispose、ownerCleanup 无模块码。

## architecture [技术架构]
> 要求：给出结构视图：模块划分、数据流转、信任边界。可用文字描述或列表代替图示。

### dslTypes [服务类、句柄与 4 值类型（零缩写）]

文件头声明六个 `@ofsl.error 名称 正偏移`，偏移见 appendix。采用 `ofsl.regexp`、`idlModule regexp`、`generated_core_anchor_namespace ofsl::regexp`、文件头 version 2.0.0。现行 --profile v2 选 IR 2.1/IDL 2.1.0，与产品版本分属不同字段。类 `Regexp`，sdkSurface=RegExp、public_owner=regexp.RegExp。`cpp/core/regexp/regexp_core.h` 在 `ofsl::regexp` 定义下 4 struct 并自包含 `<cstdint>/<map>/<optional>/<string>/<vector>`。5 类型标 `@ofsl.action add`；4 struct 标 `value_type`/`regexp.<TypeName>`，本契约省略 reject_unknown_fields；Verify 允许 v2.1 struct 声明布尔字段（VIR-004）。

```ts
// CompiledRegExp: @ofsl.kind resource, portable_api, regexp.RegExp, linearized, thread_safe false, create=compile destroy=dispose ownerCleanup=ownerCleanup
export interface CompiledRegExp {}
export interface RegExpOptions { matchLimit: uint32 | null; depthLimit: uint32 | null; heapLimitKiB: uint32 | null; maxOutputBytes: uint32 | null; }
export interface RegExpMatch { matched: boolean; fullMatch: string; index: uint32; endIndex: uint32; startUtf8: uint32; endUtf8: uint32; groups: Array<string | null>; namedGroups: Record<string, string | null> | null; groupNames: Array<string>; indices: Array<int32>; nextIndex: uint32; }
export interface RegExpMatchPage { matches: Array<RegExpMatch>; nextIndex: uint32; done: boolean; }
export interface RegExpSplitPage { items: Array<string | null>; nextIndex: uint32; done: boolean; }
```
