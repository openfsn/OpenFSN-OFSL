---
id: ofsl-boundary-semantics-support-foundation-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: superseded
module: _tooling
version: "1.7"
datetime: "2026-08-13T03:09:45+08:00"
---

# title [OFSL 边界语义与分层基础设施计划]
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

[OFSL Architecture](../../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

建立 OFSL 的分层基础设施实施计划，优先闭合 UTF-8、Canonical JSON、安全 XML、C++ 边界基础能力与并发安全支撑，减少后续模块、Generator、Runtime 与 SDK 重复实现，并以共享语义、共享向量和确定性门禁屏蔽语言、编译器与平台差异。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

用户已确认采用“B：分层基础设施”路线，并要求把 UTF-8、JSON、XML、C++ 标准库缺失能力与线程安全放到优先阶段。现有架构已定义 UTF-8、Canonical JSON、C ABI、`attributes.thread_safe` 和 Runtime/PAL 边界；Plan 0017 的 Canonical JSON codec 当前仍是 partial，完整跨 target formatter 与真实 runtime matrix 尚未闭合。

C++ 标准库为不同对象、只读并发和部分专用类型提供既定线程安全保证，但不会自动同步同一共享对象的并发修改；因此本计划不采用“给全部 STL 容器统一加锁”的粗粒度方案，而是建立显式共享状态、作用域锁访问、受限引用生命周期、资源状态机和可证明并发语义。

Java SE 标准库作为成熟参考模型，用于比较包级分层、Charset coder、buffer/channel、并发契约、不可变时间值、XML 多解析模型和 Provider 边界；它不是 OFSL API 模板。OFSL 只吸收能通过 C++20、C ABI、Native/WASM、确定性与资源上限过滤的设计。JSON Processing 属于 Jakarta EE 规范而非 Java SE 核心 API，因此 Canonical JSON 的规范真源仍是 OFSL RFC、IDL wire 与 Plan 0017。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL Runtime、C++ Support、Generator、SDK、PAL、测试与验收维护者。读者需要从本文获得分层依赖方向、首批能力白名单、线程安全保证、实施顺序、停止条件与真实验收门禁。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本计划建立并分阶段实现内部 `cpp/support/**`、跨语言语义向量、Generator/SDK adapter 复用和确定性门禁。本批只创建受管计划，不写实现代码。后续实现 MUST 不重写 C++ STL、不新增公开 `xml`/`json` 业务模块或 IDL 类型、不把 PAL 暴露为业务 API、不修改既有 C ABI、不绕过 DSL、IR、IDL 或 Generator。

本计划的实施授权已被 OFSTD Plan 0024–0033 取代。下表给出逐 feature 唯一归属；除已完成的历史计划/参考记录外，不得再按本计划创建 `cpp/support/**` 或推进实现。

UTF-8、Canonical JSON 与安全 XML 的首批定位是 OFSL 内部基础设施及生成 adapter 的共同语义：XML 经 ABI 传递时仍使用 UTF-8 string/bytes，不新增 XML DOM 跨 ABI 类型。若未来需要面向消费者公开独立 XML/JSON SDK、公共 Runtime C ABI、全局错误码或新业务模块，必须停止当前实现并单独进入 RFC、包边界与 ABI 评审。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 范围 | 允许修改或新增 | 目标 |
|---|---|---|
| 受管计划 | `docs/_tooling/plan/0023-boundary-semantics-support-foundation-plan.md`、必要路由索引 | 固定边界、阶段、policy/feature/acceptance |
| C++ 基础层 | `cpp/support/base/**` | checked cast、result/scope guard、byte/span 边界等经准入的 C++20 缺口 |
| 编码层 | `cpp/support/encoding/**` | UTF-8 校验、计数、受控 UTF 转换基础；Windows UTF-16W OS 边界仍归 PAL |
| 数据格式层 | `cpp/support/data/**` | schema-directed Canonical JSON primitive 与安全 XML profile；不暴露跨 ABI DOM |
| 并发层 | `cpp/support/concurrency/**` | 作用域同步共享状态、资源表与经真实消费者证明需要的有界并发 primitive |
| C API 边界层 | `cpp/support/capi/**` | 两阶段输出、异常隔离、整数宽度与受管 C++ SDK buffer helper |
| 构建接入 | `CMakeLists.txt`、`cmake/ofsl-module.cmake`、必要 package/materialize 脚本 | 同源接入 Native/WASM，内部符号不形成公共 C++ ABI |
| Generator/Runtime | `generator/templates/**`、`scripts/generator/lib/**`、`packages/ofsl-runtime/src/**` | 调用共享 primitive 或生成目标语言 adapter，禁止复制语义真源 |
| 共享向量 | `tests/fixtures/support-conformance/**` | UTF-8、JSON、XML、整数、buffer、并发与错误的正负向语料 |
| focused 验收 | `tests/support/**` | C++、Native、WASM、Generator、SDK adapter 与导出边界验证 |

禁止直接编辑 `dist/**`；禁止把模块业务算法、权限策略、路径 scheme、网络/文件 Provider 或宿主 event loop 放入 `cpp/support/**`。当前工作区已有 Generator、SDK、CI 与测试 dirty 改动，后续实施 MUST 先按批次核对重叠；无法形成独立可审查 hunk 时停止，不覆盖或回滚既有改动。

### ofstdDisposition [与 OFSTD 版本计划的逐项归属]

| Plan 0023 feature | 处置 | 唯一 owner / 边界 |
|---|---|---|
| `plan-contract` | retain | 仅保留 docs-first 历史证据；Plan 0024 `plan-governance` 接管实施治理 |
| `java-reference-model` | retain | 仅保留参考调研，不得触发 `cpp/support/**` 实现 |
| `foundation-layout` | cancel | 不创建平行 Support；Plan 0024 在既有 Runtime 路径建立 Foundation leaf |
| `utf8-foundation` | migrate | Plan 0026 v0.3 Memory/Buffer/Text/Encoding；v0.1 前保持 blocked |
| `canonical-json-foundation` | migrate | Plan 0027 只拥有 OFSTD Value/Collections adapter；RFC-0009/0010、Plan 0017 与既有 oracle 继续拥有 wire/codec 真源 |
| `safe-xml-foundation` | cancel | 不进入 v0.1，也不保留活动 `cpp/support/**` 路线；未来须有独立、获批 owner |
| `cpp-gap-primitives` | split/cancel | checked cast 归 Plan 0025；byte/view 归 Plan 0026；泛化 result/scope guard 取消，除非后续真实消费者另行准入 |
| `capi-boundary` | split/cancel | representation/two-phase/carrier 归 Plan 0024；Buffer API 归 Plan 0026；通用异常 helper 未获准，不得偷渡 |
| `concurrency-foundation` | migrate | Atomic/Synchronization 归 Plan 0029；Task/Thread 归 Plan 0030；Plan 0024 只冻结 descriptor 与跨 unit 禁令 |
| `generator-adapters` | migrate | Plan 0024 Integrator 唯一拥有共享 registry/emit 扩展点；后续版本只增量注册 |
| `conformance-corpus` | split/migrate | 共享 OFSTD harness 归 Plan 0024，各版本只拥有本域 vectors；Canonical JSON oracle 仍归既有 owner |
| `build-delivery` | migrate | Foundation 参数化 Native/WASM/SDK/pack/baseline 归 Plan 0024；全 API/release 编排归 Plan 0031/0033 |
| `docs-closeout` | migrate | Plan 0024 记录本表、开发索引与 v0.1 解锁结论 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

以下步骤仅保留为历史设计记录，不再可执行；实际工作必须按上表进入唯一 OFSTD Plan，Safe XML 等取消项不得自行恢复。

### phase0 [G0 - 现状证据与不可变边界]

- [ ] 盘点 Runtime、C API glue、C++ SDK、TS/WASM Runtime 和六 target 模板中的重复实现，按“规范语义、内部 C++ 实现、目标语言 adapter、PAL/Provider”分类；没有两处真实消费者或跨 ABI 安全依据的 helper 不准入。
- [ ] 冻结依赖方向：`support/base` 不依赖 Runtime/PAL/module；`encoding` 只依赖 base；`data` 依赖 base/encoding；`concurrency` 依赖 base 与标准线程原语；`capi` 依赖 base/encoding/data 与 Runtime 公开头；Core 不依赖 `support/capi`；PAL 可消费 base/encoding/concurrency，但 Support 不反向依赖业务模块。
- [ ] 核对当前 C++ 语言/编译器基线、异常/RTTI、Emscripten、MSVC/GCC/Clang 和打包约束；C++ 标准已有且满足需求的能力 MUST 直接使用标准库，不创建同义替代品。
- [ ] 明确内部稳定级别、命名和交付：代码命名使用 `ofsl::support`，目录使用 `cpp/support/**`；不得使用暗示 STL 替代的 `ofstd`，不得导出内部 C++ ABI。

### javaReferenceModel [Java SE 参考模型]

| Java SE 参考面 | OFSL 对应落点 | 借鉴内容 | 不复制内容 |
|---|---|---|---|
| `java.lang` / `java.util` | `support/base` | 基础类型职责分离、失败前置、稳定值语义 | GC 对象模型、boxing、反射、Java exception 跨 C ABI |
| `java.nio.charset` | `support/encoding` | Charset/coder/result/error-action 分层、显式 malformed/unmappable 处理 | UTF-16 `String` 中心语义、运行时任意 Charset provider 发现、隐式替换 |
| `java.nio` / channels | `support/capi`、PAL | byte buffer、只读 view、字节序、I/O 连接与内存容器分离 | 把 position/limit 对象暴露到 ABI、跨边界借用 view、Support 直接执行宿主 I/O |
| `java.util.concurrent` | `support/concurrency` | 明确 thread-safety 与 happens-before、bounded queue、executor/future/synchronizer 的职责拆分 | 给全部容器统一加锁、单全局 mutex、无界队列、直接复刻 JVM memory model |
| `java.time` | 后续准入候选 | 不可变值对象、Instant/local/offset/zoned 概念分离、系统边界优先 ISO-8601 | 在本计划首批实现完整 calendar/time-zone 数据库或宿主 locale |
| `java.xml` / JAXP | `support/data` Safe XML | DOM/SAX/StAX 的 tree/event/pull 模型分离、parser 与 serializer 职责分离 | 隐式 factory/provider 查找、系统属性配置、默认外部资源解析、XSLT/XPath/C14N 全家桶 |
| `java.security` Provider | Runtime/PAL Provider | 稳定接口与可替换实现分离 | classpath/`ServiceLoader` 动态发现、未声明 provider fallback、绕过权限声明 |
| Jakarta JSON Processing | Canonical JSON / Plan 0017 | object/streaming API 的职责划分可作比较材料 | 误称 Java SE 核心 API、引入第二套 JSON wire、运行时 provider 猜测 |

- [ ] G0 准入表 MUST 为每个 Java 借鉴项记录“所借语义、OFSL 落点、未采用部分、C++20/C ABI/Native/WASM/确定性/资源上限结论”；未通过任一硬门禁的模式不得进入实现。
- [ ] Java API 中处于 preview、依赖 JVM/GC/classpath、使用隐式全局配置或不满足有界资源要求的能力只能列为调研材料，不得写入首批交付承诺。
- [ ] Java 参考版本只用于设计溯源，OFSL 行为由本仓库受管 SPEC、RFC、IDL、共享向量与实际门禁固定；Java 后续版本变化不得隐式改变 OFSL 契约。

### phase1 [G1 - UTF-8 与基础编码 P0]

- [ ] 先建立共享 UTF-8 正负向向量，覆盖 ASCII、多字节、边界码点、截断序列、overlong、surrogate、非法 continuation、嵌入 NUL 与长度溢出；旧实现缺口必须先形成原因正确的 RED。
- [ ] 实现无隐式修复的 UTF-8 validate/count/safe-view primitive；非法输入稳定映射现有 `OFSN_ERR_INVALID_ARG`，不得自动替换为 U+FFFD。
- [ ] Windows UTF-8/UTF-16W 转换继续由 PAL 承担；Support 只提供纯转换 primitive，不直接调用文件、注册表、网络或其它 OS API。
- [ ] 把 Base64、Hex 等编码能力纳入同一准入门禁：仅在已有 wire/模块真实使用时实现，默认 canonical 输出、strict decode、显式大小上限。

### phase2 [G2 - Canonical JSON P0]

- [ ] 复用 RFC-0009、RFC-0010 与 Plan 0017 的既有 wire 决策，不建立第二套 JSON 规范；先扩共享 oracle/vector，再实现 C++ schema-directed primitive。
- [ ] JSON encode/decode MUST 覆盖 UTF-8 byte-order key、optional null、Base64 bytes、规范十进制 int64/uint64、Ryu32/Ryu64、重复 key、深度/节点/输入大小上限和 higher-minor 已批准兼容规则。
- [ ] Generator 为各 target 生成 schema-directed adapter；C++ Support 不能替代 TS/PHP/Java/Python 的语言侧 codec，跨语言统一由同一向量与 byte-for-byte snapshot 证明。
- [ ] Plan 0017 继续拥有 composite wire 与六 target codec/runtime matrix；本文只提供可复用基础 primitive 和集成门禁，更新状态时双方文档必须同源，禁止重复宣称完成。

### phase3 [G3 - 安全 XML P0]

- [ ] 先冻结 OFSL Safe XML Profile：UTF-8 输入输出、namespace/attribute/text 基本模型、确定性 serializer、资源上限与错误分类；首批不宣称 XML Digital Signature/C14N、XPath、XSLT 或 schema validation。
- [ ] 默认禁止 DTD、外部实体、外部 schema、XInclude、文件/网络解析和隐式编码探测，覆盖 XXE、entity expansion、深度、节点数、属性数、文本长度和总输入上限负例。
- [ ] XML 内部树/reader/writer 只存在于 C++ Support；经 C ABI 传递时使用 UTF-8 buffer，不暴露指针、STL 容器或 DOM handle。
- [ ] 如需新增第三方 XML/JSON 库，先执行依赖许可证、Native/WASM 可移植性、确定性、二进制体积、安全维护与离线构建评估；未通过评估不得安装或接入。

### phase4 [G4 - C++ 缺口白名单与 C API 边界 P0]

- [ ] 建立 C++ 基础能力准入表：至少两处真实消费者，或属于跨 ABI 安全/确定性硬约束；不得承载模块业务语义，不得复制当前 C++ 基线已满足的能力。
- [ ] 首批候选固定为 checked integer cast、非异常 expected/result、scope guard、受限 byte view、two-phase out buffer、exception-to-status boundary 与 C++ SDK 私有 owned buffer；每项在实现前仍须以 live 重复证据确认。
- [ ] `ExceptionToStatus` 只隔离 C++ 异常，已声明模块错误由显式 mapper 处理，未知异常映射现有 `OFSN_ERR_INTERNAL`；不得猜测或新增错误码。
- [ ] `OutBufferWriter` 不做无上限分配，必须覆盖 probe、空值、`out_len`、容量不足、整数溢出和 allocator failure。

### phase5 [G5 - 并发安全 P0/P1]

- [ ] 为每个 Support 组件声明可判定并发保证：pure/reentrant、不同实例并发、同实例并发读、同实例读写、销毁竞态、callback/reentrancy 和异常安全；未声明即按非线程安全处理。
- [ ] P0 实现作用域访问的 `Synchronized<T>` 或等价 primitive：锁内 callback 不得返回引用、指针、iterator、span 或其它借用视图；不得暴露手动 lock/unlock 作为常规调用面。
- [ ] resource/handle 并发安全单独采用受管 handle table/envelope 与 generation/tombstone 决策；简单 RAII guard 不得宣称能解决 stale pointer、重复 destroy 或 destroy/use 竞态。
- [ ] 禁止为每个 STL 容器建立 `ThreadSafeVector/Map/...` 包装，禁止单一全局 mutex，禁止持锁执行未知用户 callback、阻塞 I/O 或跨模块调用。
- [ ] bounded queue、reader/writer state、原子状态机等 P1 primitive 仅在 logger/network/scheduler 等真实消费者和背压语义确定后准入；无界队列不进入基础层。
- [ ] Native 与 WASM 必须保持相同公开行为；若 WASM 线程能力、Emscripten 配置或锁实现不能满足同源构建，feature 标记 blocked，不得平台分叉 Core。

### phase6 [G6 - Generator、交付与收口]

- [ ] 每次只迁移一种重复逻辑，Generator 模板只调用 helper/adapter，不把语义真源复制进 EJS；对生成产物做可解释 diff。
- [ ] 运行 focused C++/Runtime/Generator/SDK tests、ABI header/export baseline、Native/WASM byte-level conformance、sanitizer/TSan 可用 lane 和 fresh/offline consumer smoke；区分本地通过、环境阻塞与未运行。
- [ ] 只有影响全局 Native/WASM/SDK 交付面时运行 full `npm run ci`；提交前运行 `npm run audit`、文档诊断、diff/secret 检查并窄范围提交。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| G0 | 计划与重复证据 | 当前文档批次/实施批次 1 | PlanV1、依赖图、准入表、RED 清单 |
| G1 | UTF-8/编码基础 | 实施批次 1 | UTF-8 primitive、共享向量、Native/WASM focused 证据 |
| G2 | Canonical JSON | 实施批次 2 | C++ primitive、生成 adapter、Plan 0017 同源 matrix |
| G3 | Safe XML Profile | 实施批次 3 | 安全 parser/serializer、XXE/资源上限负例 |
| G4 | C++/C API helper | 实施批次 4 | checked cast、result、scope、buffer、异常边界 |
| G5 | 并发安全 | 实施批次 5 | scoped shared state、handle 决策、竞态/TSan 证据 |
| G6 | 迁移与交付 | 后续小批次 | 薄模板、ABI/export、matrix、offline package 证据 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 / 停止条件 |
|---|---|---|
| Support 演变为 STL 替代品 | 维护面无限扩张 | 两消费者/跨 ABI 安全准入；优先标准库；禁止 `ofstd` |
| JSON 与 Plan 0017 重复治理 | 两套 wire/feature 状态 | RFC-0009/0010 与 Plan 0017 为既有真源；本文只补复用 primitive |
| XML 默认能力过宽 | XXE、资源耗尽、跨平台漂移 | Safe XML Profile、危险特性默认禁用、输入资源上限 |
| 线程安全包装产生虚假安全感 | 引用逃逸、死锁、竞态仍存在 | scoped access、禁止借用逃逸、组件级 guarantee、TSan/压力测试 |
| 粗粒度全局锁 | 性能下降和锁反转 | per-instance 状态、锁顺序、持锁禁 I/O/callback/跨模块调用 |
| C++ helper 泄露 ABI | 编译器/STL 版本绑定消费者 | 静态链接/隐藏符号、export scan、公共边界仍只认 C API |
| 第三方依赖不可移植 | WASM/离线/许可阻塞 | 依赖评估先行，失败即 blocked，不临时手写替代 |
| dirty 文件重叠 | 混入其他工作 | 新文件优先、精确 hunk、无法分离时停止 |
| 一次性全量迁移 | 难以定位回归 | 一种语义一批次、focused RED/GREEN、生成 diff |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### architecturePolicies [分层与准入约束]

- policy/layered-foundation: Support MUST 分为 base/encoding/data/concurrency/capi 并遵守本文依赖方向，Runtime C ABI、PAL、Core、Generator 与 SDK adapter MUST 保持独立职责; bind=feature/foundation-layout,feature/build-delivery
- policy/internal-cpp-abi: `cpp/support/**` MUST 是内部实现层，不得新增或泄露公共 C++ ABI；公共跨语言二进制边界仍只有 `ofsn_*` C API; bind=feature/foundation-layout,feature/build-delivery
- policy/stdlib-admission: C++ helper MUST 有至少两处真实消费者或跨 ABI 安全依据，且当前 C++ 基线已有满足能力时 MUST 使用标准库，不得重造 STL 或使用 `ofstd`; bind=feature/cpp-gap-primitives
- policy/java-reference-filter: Java SE 仅作为比较参考；借鉴项 MUST 记录映射与拒绝项并通过 C++20、C ABI、Native/WASM、确定性和有界资源门禁，受管 SPEC/RFC/IDL/向量优先于 Java API; bind=feature/java-reference-model,feature/foundation-layout,feature/conformance-corpus
- policy/java-no-runtime-clone: OFSL MUST NOT 复制 JVM/GC/UTF-16 String/exception/classpath/ServiceLoader/隐式全局配置语义，不得让 Java 版本变化隐式改变 OFSL 契约; bind=feature/java-reference-model,feature/build-delivery

### dataPolicies [编码与数据格式约束]

- policy/utf8-strict-first: UTF-8 MUST 优先实现 strict validate/count/view 与共享负向向量，非法输入不得静默替换或按平台默认编码解释; bind=feature/utf8-foundation,feature/conformance-corpus
- policy/canonical-json-single-source: Canonical JSON MUST 复用 RFC-0009/RFC-0010/Plan 0017，按 expected IDL type 编解码并以共享向量证明跨 target 字节一致，不得建立第二 wire 真源; bind=feature/canonical-json-foundation,feature/conformance-corpus
- policy/java-json-boundary: JSON Processing MUST 识别为 Jakarta EE 参考面而非 Java SE 核心 API，OFSL Canonical JSON MUST 继续以 RFC-0009/RFC-0010/Plan 0017 和 IDL wire 为真源; bind=feature/java-reference-model,feature/canonical-json-foundation
- policy/xml-safe-profile: XML 首批 MUST 使用 UTF-8 Safe Profile，默认禁用 DTD/外部实体/XInclude/文件网络解析并限制输入资源；不得宣称 C14N/XPath/XSLT/schema validation; bind=feature/safe-xml-foundation,feature/conformance-corpus
- policy/xml-no-public-surface: XML DOM/reader/writer MUST 保持 C++ 内部，跨 ABI 只允许 UTF-8 buffer；新增公开 XML/JSON SDK、IDL type 或 Runtime C ABI MUST 停止并进入 RFC; bind=feature/safe-xml-foundation,feature/build-delivery

### concurrencyPolicies [并发与资源约束]

- policy/scoped-thread-safety: 并发 wrapper MUST 使用作用域访问并禁止引用/指针/iterator/span 逃逸，禁止全局粗粒度锁和持锁执行未知 callback、I/O 或跨模块调用; bind=feature/concurrency-foundation
- policy/thread-guarantee-explicit: 每个 Support 组件 MUST 声明并测试 pure/reentrant、实例并发、读写、销毁竞态与 callback/reentrancy 保证；未声明即视为非线程安全; bind=feature/concurrency-foundation,feature/conformance-corpus
- policy/resource-race-decision: resource 并发与 stale handle MUST 先完成 handle table/envelope/generation 决策，简单 RAII guard 不得宣称解决重复 destroy 或 destroy/use 竞态; bind=feature/concurrency-foundation
- policy/bounded-resources: JSON/XML/buffer/queue MUST 有明确大小、深度、节点、重试和内存上限，无界队列与无上限临时分配不得进入基础层; bind=feature/canonical-json-foundation,feature/safe-xml-foundation,feature/capi-boundary,feature/concurrency-foundation
- policy/native-wasm-source-parity: Support MUST 同源构建 Native/WASM 并保持错误、状态、编码和生命周期可观察行为一致；无法满足时 feature MUST blocked，不得平台分叉 Core; bind=feature/build-delivery,feature/conformance-corpus

### executionPolicies [实施与证据约束]

- policy/red-green-migration: 每项行为 MUST 先有原因正确的 focused RED，再实现 GREEN；Generator 每批只迁移一种重复逻辑并解释产物 diff; bind=feature/utf8-foundation,feature/canonical-json-foundation,feature/safe-xml-foundation,feature/cpp-gap-primitives,feature/capi-boundary,feature/concurrency-foundation,feature/generator-adapters
- policy/dirty-preservation: 实施 MUST 保留当前及后续既有 dirty 改动，只使用独立新增文件或可独立审查 hunk；无法分离即停止; bind=feature/plan-contract,feature/generator-adapters,feature/docs-closeout
- policy/evidence-ceiling: 文档、生成 artifact、runtime lane、matrix、ABI 与 release 证据 MUST 分开记录，未运行或环境阻塞不得标记 pass/done; bind=feature/conformance-corpus,feature/build-delivery,feature/docs-closeout

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### foundationFeatures [计划与分层功能]

- feature/plan-contract: done: 固化分层基础设施、UTF-8/JSON/XML 优先级、C++ 缺口准入、线程安全模型、dirty 边界与分阶段验收，并通过文档诊断与定向 AIAudit; type=doc; files=docs/_tooling/plan/0023-boundary-semantics-support-foundation-plan.md; tests=docs/_tooling/plan/0023-boundary-semantics-support-foundation-plan.md
- feature/java-reference-model: done: 已固化 Java SE 包级参考映射、移植过滤器、不复制项与 Jakarta JSON 边界，并通过文档诊断、定向 AIAudit 与 diff check; type=doc; files=docs/_tooling/plan/0023-boundary-semantics-support-foundation-plan.md; tests=docs/_tooling/plan/0023-boundary-semantics-support-foundation-plan.md
- feature/foundation-layout: blocked: cancelled，禁止建立平行 `cpp/support/**`；Foundation leaf 归 Plan 0024; type=code; files=cpp/support,CMakeLists.txt,cmake/ofsl-module.cmake; tests=tests/support/check-layout.mjs

### dataFeatures [编码与数据格式功能]

- feature/utf8-foundation: blocked: migrated to Plan 0026，v0.1 前不得实施; type=code; files=cpp/support/encoding; tests=tests/support/check-utf8.mjs,tests/support/cpp/utf8_test.cpp
- feature/canonical-json-foundation: blocked: migrated to Plan 0027 的受限 adapter，wire/codec 真源仍归 RFC-0009/0010 与 Plan 0017; type=code; files=cpp/support/data,packages/ofsl-runtime/src/canonicalJson.js,generator/templates; tests=tests/support/check-canonical-json.mjs,tests/runtime/check-ofsl-runtime.mjs
- feature/safe-xml-foundation: blocked: cancelled，未来无独立获批 owner 前不得实现; type=code; files=cpp/support/data; tests=tests/support/check-safe-xml.mjs,tests/support/cpp/safe_xml_test.cpp

### runtimeFeatures [C++ 与并发功能]

- feature/cpp-gap-primitives: blocked: split/cancelled，checked cast 归 Plan 0025、byte/view 归 Plan 0026，其余泛化 helper 取消; type=code; files=cpp/support/base; tests=tests/support/cpp/base_primitives_test.cpp
- feature/capi-boundary: blocked: split/cancelled，Foundation carrier 归 Plan 0024、Buffer 归 Plan 0026，通用异常 helper 未获准; type=code; files=cpp/support/capi,generator/templates/c_api_glue.ejs,generator/templates/cpp_sdk; tests=tests/support/check-capi-boundary.mjs,tests/support/cpp/capi_boundary_test.cpp
- feature/concurrency-foundation: blocked: migrated to Plan 0029/0030；Plan 0024 只冻结 descriptor 与跨 unit 规则; type=code; files=cpp/support/concurrency,cpp/support/capi; tests=tests/support/check-concurrency.mjs,tests/support/cpp/concurrency_test.cpp

### deliveryFeatures [生成、测试与交付功能]

- feature/generator-adapters: blocked: migrated to Plan 0024 Integrator 的共享扩展点，后续版本只增量注册; type=code; files=generator/templates,scripts/generator/lib,packages/ofsl-runtime/src; tests=tests/executable-contracts,tests/support/check-generator-adapters.mjs
- feature/conformance-corpus: blocked: split/migrated to Plan 0024 共享 harness 与各版本本域 vectors; type=code; files=tests/fixtures/support-conformance,tests/support; tests=tests/support/check-conformance.mjs
- feature/build-delivery: blocked: migrated to Plan 0024 Foundation delivery 与 Plan 0031/0033 全 API/release; type=config; files=CMakeLists.txt,cmake/ofsl-module.cmake,scripts/sdk,scripts/native; tests=tests/support/check-build-delivery.mjs
- feature/docs-closeout: blocked: migrated to Plan 0024，本文不再形成独立 closeout; type=doc; files=docs/_tooling/plan/0017-ofsl-low-risk-ts-contract-closure-plan.md,docs/_tooling/plan/0023-boundary-semantics-support-foundation-plan.md,docs/development/README.md; tests=docs/_tooling/plan/0023-boundary-semantics-support-foundation-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/java-reference-model: pass: Java SE 包级参考映射、移植过滤器、不复制项与 Jakarta JSON 边界已通过文档诊断、隔离定向 AIAudit 与 diff check；本记录只证明参考模型计划完成，不证明任何 Support 代码或跨语言 runtime 已实现; covers=policy/java-reference-filter,policy/java-no-runtime-clone,policy/java-json-boundary,policy/evidence-ceiling; reviewed=codex; datetime=2026-07-30T00:10:00+08:00
- test/plan-contract: pass: PlanV1 受管 create proof、文档诊断、定向 AIAudit 与 diff check 均通过；开发入口路由审计无阻断，保留其既有体量和历史路径 warning；本记录只证明 docs-first 计划完成，不证明任何 Support 代码已实现; covers=policy/layered-foundation,policy/stdlib-admission,policy/utf8-strict-first,policy/canonical-json-single-source,policy/xml-safe-profile,policy/scoped-thread-safety,policy/dirty-preservation,policy/evidence-ceiling; reviewed=codex; datetime=2026-07-30T00:08:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

superseded；docs-first 历史计划保留，但所有代码 feature 已按 migrate/retain/cancel 收口，不再是活动实施入口。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

后续只允许从 Plan 0024 A0 治理继续；RFC-0013 未 accepted 前不得进入 Foundation RED 或任何后续 OFSTD 版本。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成逐 feature 去重：历史计划与 Java 参考仅 retain 为证据；UTF-8/JSON/并发/Generator/交付迁入对应 OFSTD 版本；平行 Foundation layout、Safe XML 活动路线及无 owner 的通用 helper 已取消。未发现需迁移的 Plan 0023 实现代码。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.7 | 2026-08-13 | 标记旧实施路线 superseded，逐项记录 migrate/retain/cancel 唯一归属并阻止平行 `cpp/support/**` 真源。
- 1.6 | 2026-07-30 | 记录 Java 参考模型文档诊断、隔离定向 AIAudit 与 diff check 通过。
- 1.5 | 2026-07-30 | 增补 Java SE 标准库参考映射、跨平台移植过滤器、不复制项与 Jakarta JSON 边界。
- 1.4 | 2026-07-30 | 记录文档诊断、定向 AIAudit 与 diff check 通过，关闭 plan-contract。
- 1.3 | 2026-07-30 | 在最终 AIAudit 通过前保持 plan-contract pending，避免提前声明完成。
- 1.2 | 2026-07-29 | 按 PlanV1 体量门禁拆分 policy 与 feature 子节并修正模板 guidance。
- 1.1 | 2026-07-29 | 固化分层基础设施路线、数据格式优先级、C++ 缺口准入、并发安全模型与分阶段验收。
- 1.0 | 2026-07-29 | 通过受管 create 创建最小 PlanV1 骨架。
