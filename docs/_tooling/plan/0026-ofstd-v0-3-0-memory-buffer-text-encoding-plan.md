---
id: ofsl-ofstd-v0-3-0-memory-buffer-text-encoding-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: _tooling
version: "1.4"
datetime: "2026-08-15T02:28:26+08:00"
---

# title [OFSTD v0.3.0 Memory、Buffer、Text 与 Encoding 计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

在 v0.1.0 Foundation 与 v0.2.0 Numeric/Binary 基线上，以唯一 `ofsn_alloc` / `ofsn_free` 和有界不透明 Buffer 交付安全 bytes、严格 UTF-8 Text、Hex/Base64 编解码，同时拒绝危险 C 字符串、无界增长、隐式修复和跨实例指针。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | v0.2.0 串行集成前置计划 |
| `overview` | v0.3.0 目标、背景、读者和非目标 |
| `scope` | API/类型/常量、生命周期、并行 ownership 和文件范围 |
| `implementationPlan` | 与 feature 一一对应的实现和验证步骤 |
| `timeline` | 批次 B 并行开发、v0.3 串行集成和版本出口 |
| `risks` | 内存、UTF-8、句柄、重复实现和交付风险 |
| `structuredRules` | 有界内存、严格编码、单一实现、并行和证据规则 |
| `featureList` | v0.3.0 交付物及文件/测试绑定 |
| `acceptanceRecords` | 待执行的独立与版本验收记录 |
| `currentStatus` | 当前阻塞、claim ceiling 和下一目标 |
| `versionHistory` | 本计划版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSTD v0.2.0 Numeric、Math 与 Binary 计划](./0025-ofstd-v0-2-0-numeric-math-binary-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

交付 OFSTD v0.3.0 的安全内存与文本基础：由单一 `memory` contract unit 用 `pointer + uint64_t length` 提供 `string.h` 的有界 bytes 子集，以 `ofsn_memory_buffer_t` 作为该 unit 内唯一拥有通用字节内存的 resource，以严格 UTF-8 API 支撑生成的 `String`/`StringView` 门面，并用同一 Core 提供 canonical Hex、Base64 和 Base64URL。Buffer/Text/Encoding 同 unit 是为了允许 String/Bytes 复用 Buffer resource 而不跨 contract unit 传句柄；所有公开面继续由现有契约/Generator 产出并在 Native/WASM/六 target 上共享语义。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

现有 C API 已规定输入 bytes/string 使用显式 `uint64_t` 长度、返回 bytes/string 走两阶段协议、跨边界内存统一 `ofsn_alloc/free`、string 为严格 UTF-8 且 IDL string 拒绝 U+0000。live checkout 同时存在 Runtime JSON 解析中的私有 UTF-8/hex helper、Generator/各语言 Canonical JSON Base64 逻辑和多处 `memcpy`，证明共享语义存在真实复用需求，但这些既有实现不能被复制成第二套 OFSTD。v0.3 必须建立唯一 Core 后由后续 v0.9 迁移重复消费者；本版本不得提前改写所有普通模块。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者为 Memory/Buffer/Text/Encoding Core、C ABI、Generator/SDK、Runtime/PAL、matrix、打包和安全审计维护者。本文明确函数闭集、Buffer 上限与句柄生命周期、UTF-8/NUL/编码规范、禁止的 C API、并行冲突面和分层验收。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本版本不提供 `malloc/free/realloc/calloc` 的第二命名面，不公开 raw Buffer data/view pointer，不提供 `ofsn_memory_string_t`、通用 Vector、Unicode normalization、locale/collation、大小写、grapheme、regex、压缩、加密或流式 codec。`String` 是 SDK 对严格 UTF-8 bytes/Buffer 的受约束值门面，不拥有第二容器 Core；所有 owning bytes 状态归 `memory` unit 的 `ofsn_memory_buffer_t`。文件、stdio、路径、网络和 process 继续归对应模块/PAL。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### bytesFunctionMatrix [安全 Memory/Bytes 函数矩阵]

| 候选 C ABI | 语义 | 边界/拒绝 |
|---|---|---|
| `ofsn_memory_bytes_copy(ctx, destination, destination_capacity, source, source_length, out_written)` | 有界 `memcpy` 等价；成功写完整 source | 区域重叠、容量不足、非零长度空指针拒绝；不做部分 copy |
| `ofsn_memory_bytes_move(ctx, destination, destination_capacity, source, source_length, out_written)` | 有界 `memmove` 等价 | 允许重叠；容量不足不修改 destination |
| `ofsn_memory_bytes_fill(ctx, destination, destination_length, value)` | 有界 `memset` 等价 | value 为 `uint8_t`；长度 0 可空指针 |
| `ofsn_memory_bytes_compare(ctx, left, left_length, right, right_length, out_order)` | unsigned byte lexicographic；out 仅 -1/0/1 | 不等同 locale/string compare |
| `ofsn_memory_bytes_equal(ctx, left, left_length, right, right_length, out_equal)` | 普通相等比较 | 不承诺 constant-time；密码学比较仍归 crypto |
| `ofsn_memory_bytes_find(ctx, input, input_length, needle, needle_length, start_offset, out_found, out_offset)` | 有界子序列查找 | 未找到为 OK + found=0；空 needle 规则必须冻结 |
| `ofsn_memory_bytes_secure_zero(ctx, destination, destination_length)` | 不可被优化删除的 best-effort 清零 | 不是 secret lifecycle/锁页保证；平台无可靠 primitive 时 fail-closed 评审 |

API 只吸收 C 标准库中能明确长度、容量、重叠和错误的共同语义。禁止提供或包装 `strcpy`、`strcat`、`gets`、无界 `sprintf/scanf`、依赖 NUL 终止的 `strlen/strcmp`、宿主 `malloc/free` 或未检查的 pointer arithmetic。

### bufferTypeAndLifecycle [唯一 owning Buffer]

| 类别 | 候选公共面 | 规范要求 |
|---|---|---|
| service | `ofsn_memory_t` | `memory` unit service context；所有业务函数第一参数固定为 `ctx` |
| resource | `ofsn_memory_buffer_t` | unit 内独立不透明 resource，实例绑定，不可跨契约单元/WASM 实例传递 |
| 创建/销毁 | `ofsn_memory_buffer_create(ctx, max_size, out_buffer)`、`ofsn_memory_buffer_create_copy(ctx, input, input_len, max_size, out_buffer)`、`ofsn_memory_buffer_destroy(ctx, buffer)` | `max_size` 必填且不得小于初值；失败不写 handle；NULL/stale/重复 resource destroy 返回 `OFSN_ERR_NOT_INITIALIZED`，SDK 首次成功后不重复调用 |
| 查询 | `ofsn_memory_buffer_get_size`、`ofsn_memory_buffer_get_capacity`、`ofsn_memory_buffer_get_max_size` | 第一参数为 `ctx`，随后是 buffer；只写 `uint64_t` out，不暴露 data pointer/allocator |
| 容量 | `ofsn_memory_buffer_clear`、`ofsn_memory_buffer_reserve`、`ofsn_memory_buffer_resize` | 永不超过 max_size；失败保持原值；resize 新区用显式 fill byte |
| 修改 | `ofsn_memory_buffer_assign`、`ofsn_memory_buffer_append`、`ofsn_memory_buffer_insert`、`ofsn_memory_buffer_erase` | offset/length checked；caller input borrow 到调用返回；alias 规则显式 |
| 读取 | `ofsn_memory_buffer_read(ctx, buffer, offset, requested_length, out_buf, out_cap, out_len)` | 使用既有两阶段协议；不返回借用 view；越界不得部分读取 |

Buffer Core SHOULD 封装 `std::vector<uint8_t, OfsnAllocator>` 或等价 C++20 容器，但其 allocator adapter 最终必须调用现有 `ofsn_alloc/free`，不得新增 allocator API 或向 ABI 暴露模板。增长策略是内部性能细节，`capacity` 可观察但不得作为跨版本算法合同；`max_size` 和强异常安全是公共合同。每个 handle 的同实例读写默认非线程安全，不同 handle 可并发；同 handle 并发操作、callback 重入和 destroy 竞态禁止，后续同步版本可在外层协调。实现若提供 operation pinning，销毁遇到活动操作返回 `OFSN_ERR_BUSY`，不得 use-after-free。

### utf8TextMatrix [严格 UTF-8/Text 矩阵]

| 候选 C ABI | 语义 | 关键规则 |
|---|---|---|
| `ofsn_memory_utf8_validate(ctx, input, input_len, flags)` | 验证完整 UTF-8 序列 | 默认允许 U+0000；`OFSN_MEMORY_UTF8_REJECT_NUL` 用于 OFSL IDL `string` |
| `ofsn_memory_utf8_is_ascii(ctx, input, input_len, out_ascii)` | 全部字节小于 0x80 | 不暗示可用危险 C string API |
| `ofsn_memory_utf8_get_code_point_count(ctx, input, input_len, out_count)` | 统计 Unicode scalar values | 非法序列直接 INVALID_ARG，不替换 |
| `ofsn_memory_utf8_decode_next(ctx, input, input_len, offset, out_decoded)` | 从 byte offset 解码一个 scalar，返回 `ofsn_memory_utf8_decoded_t` packed scalar+width | offset 必须位于 code point 边界；结尾/截断显式失败；SDK 用 width checked 计算 next offset |
| `ofsn_memory_utf8_encode_code_point(ctx, code_point, out_buf, out_cap, out_len)` | 编码单个 Unicode scalar | surrogate、>U+10FFFF 拒绝；两阶段输出 |
| `ofsn_memory_utf8_compare(ctx, left, left_len, right, right_len, out_order)` | 已验证 UTF-8 的 code point 顺序比较 | 不 normalization、不 locale collation、不大小写折叠 |

解码 MUST 拒绝 overlong、孤立 continuation、截断、多余字节、surrogate 和超最大码点；禁止隐式 U+FFFD、忽略非法字节或宿主默认编码。低层 validator 可通过 flags 允许 U+0000，但生成的 OFSTD `String` 和现有 IDL `string` 必须总是使用 `OFSN_MEMORY_UTF8_REJECT_NUL`；`Bytes` 不做文本假设。

### stringSdkTypes [生成 SDK 类型]

| 门面 | 所有权/实现约束 |
|---|---|
| `OFSTD::ByteView` / `MutableByteView` | 仅调用期借用；不穿越 async/callback/实例；不得由 C API 返回内部 pointer |
| `OFSTD::Bytes` | 小型值门面；需要 Core owning 状态时包装同一 unit 的 `ofsn_memory_buffer_t`，不另写容器算法 |
| `OFSTD::Buffer` | 唯一 `ofsn_memory_buffer_t` RAII/dispose wrapper；move/close 后 fail-fast |
| `OFSTD::StringView` | 已验证 UTF-8 + byte length 的只读调用期门面；默认拒绝 NUL |
| `OFSTD::String` | 严格 UTF-8 bytes/Buffer 的受约束值门面；构造、编码、比较委托同一 C ABI/Core，不新增 `ofsn_string_t` |

Java/Node/PHP/Python MAY 暴露惯用宿主字符串/字节类型，但 boundary adapter 必须先走 OFSTD validation/codec，不能把宿主替换策略、Unicode normalization 或 Base64 实现当作核心语义。SDK 的 host storage 是表示层，不是第二个标准库 Core。

### encodingMatrix [Hex/Base64 编码矩阵]

| 类型/函数 | 候选公共面 | canonical 规则 |
|---|---|---|
| 类型 | `ofsn_memory_encoding_t` | `OFSN_MEMORY_ENCODING_HEX_LOWERCASE/HEX_UPPERCASE/BASE64_STANDARD/BASE64_URL` |
| 编码 | `ofsn_memory_encoding_encode(ctx, encoding, input, input_len, out_buf, out_cap, out_len)` | 两阶段输出；Hex 精确大小写；Base64 standard 使用 RFC 4648 padding；Base64URL 使用 URL alphabet 且无 padding |
| 解码 | `ofsn_memory_encoding_decode(ctx, encoding, input, input_len, out_buf, out_cap, out_len)` | strict canonical：拒绝空白、非法字符、错误 case/padding、noncanonical pad bits；不自动猜 format |

Canonical JSON 内 bytes 现有 SSOT 继续规定 RFC 4648 standard padded Base64；其当前多 target codec 不在 v0.3 开发期直接替换，只有当本版本通过后，v0.9 迁移才可让它调用 `OFSN_MEMORY_ENCODING_BASE64_STANDARD`。不得建立新的 Canonical JSON 格式或改变现有 wire。

### constantsAndErrors [类型、常量与错误]

| 类别 | v0.3.0 候选 |
|---|---|
| 类型 | `ofsn_memory_t`、`ofsn_memory_buffer_t`、`ofsn_memory_code_point_t`（`uint32_t`）、`ofsn_memory_utf8_decoded_t`（`uint64_t` packed code point+1–4 width）、`ofsn_memory_encoding_t` |
| UTF-8 flag | `OFSN_MEMORY_UTF8_REJECT_NUL`；0 表示仅 strict UTF-8 校验 |
| encoding | `OFSN_MEMORY_ENCODING_HEX_LOWERCASE`、`HEX_UPPERCASE`、`BASE64_STANDARD`、`BASE64_URL` |
| 可预期未找到 | `OFSN_OK + out_found=0`，不新增 NOT_FOUND 全局错误 |
| 错误 | NULL_PTR、INVALID_ARG、BUFFER_TOO_SMALL、RESOURCE_EXHAUSTED、BUSY、NOT_INITIALIZED、NOT_SUPPORTED、INTERNAL 全部复用现有全局码 |

所有长度/offset/capacity 使用 `uint64_t`，进入平台 `size_t` 前必须 checked。required size 的加乘运算先做溢出检测；溢出或超过显式 max_size 返回 `OFSN_ERR_RESOURCE_EXHAUSTED`，输入语法/offset/flag/handle 非法按现有 SPEC 映射。

### nativeWasmAndSecurity [Native/WASM 与安全边界]

Native/WASM 编译同一 Core；每个 WASM 契约单元拥有自己的线性内存和 Buffer handle 空间。指针、view、handle 和 allocator ownership 禁止跨实例；两阶段 out buffer 必须在同一实例用 `ofsn_alloc/free` 配对。ASan/UBSan、越界/整数溢出、fuzz UTF-8/decoder、重复 destroy/use-after-destroy、max_size/backpressure 和长输入资源上限是本版本 focused 安全证据；未运行 sanitizer/fuzz 不得宣称内存安全完成。

### parallelOwnership [批次 B 并行和独占能力]

v0.3.0 owned lane 可在 v0.1.0 accepted 后与 v0.2.0 开发并行，但集成/验收 MUST 等 v0.2.0 accepted。v0.3 独占 raw bytes memory operations、owning Buffer、UTF-8 Text 与 Hex/Base64；不得重复 Numeric conversion、endianness、Binary framing。v0.2 只借用 pointer+length，不得另建 Bytes/Buffer；两边共享 length/overflow primitive 必须由 v0.1 Foundation 提供或由 Integrator选择单一 owner，禁止复制 helper。

冲突共享文件为 `modules.json`、`sdk-targets.json`、Generator `logical-type-model`/`emit-context*`、通用 templates、matrix runner、CMake/release profile，以及现有 Runtime/Generator 私有 UTF-8/Base64 实现。能力分支只新增单一 `memory` contract/Core/template group、向量和 focused tests；内部可按 bytes、Buffer、UTF-8、Encoding 文件 lane 并行，共享 registration 由 `OFSTD Foundation Integrator` 在 v0.2 后的 I3 串行合并。若需要改 v0.1 Compiler/Generator 核心或提前迁移普通模块，停止并回 v0.1/RFC/后续 v0.9 lane。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### featurePrerequisiteLock [feature/prerequisite-lock]

- [x] v0.1.0与v0.2.0均已完成串行集成出口；v0.3独占语义、共享文件owner、Buffer resource/跨实例规则和现有Canonical JSON Base64 SSOT边界保持冻结。

### featureBytesMemory [feature/bytes-memory]

- [ ] 为 copy/move/fill/compare/equal/find/secure-zero 先写 overlap、capacity、NULL/zero、别名和不修改失败目标的 RED，再以经准入 STL/C 安全 primitive 实现无状态 Core；删除/迁移必须留到 v0.9，当前普通模块不改。验证：`node tests/ofstd/check-bytes-memory.mjs`、`tests/ofstd/native/bytes_memory_test.cpp` 和可用 sanitizer lane。

### featureBufferContractCore [feature/buffer-contract-core]

- [ ] 在 `memory` 契约冻结 service context、`ofsn_memory_buffer_t` resource、max_size、强异常安全、创建/销毁/查询/容量/修改/read 矩阵和同 handle 线程规则；实现唯一 owning Buffer，allocator adapter 仅调用现有 `ofsn_alloc/free`，不公开 raw view。覆盖 allocation failure、增长上限、offset overflow、alias、NULL/stale/重复 resource destroy 的 NOT_INITIALIZED、use-after-destroy 和 destroy race。验证：`node tests/ofstd/check-buffer-core.mjs`、`tests/ofstd/native/buffer_core_test.cpp`。

### featureUtf8TextContractCore [feature/utf8-text-contract-core]

- [ ] 建立 strict UTF-8 shared corpus，先证明现有私有 helper/宿主 decoder 会产生差异的 RED，再实现 validate/ascii/count/decode-next/encode-code-point/compare；IDL String 总是启用 REJECT_NUL，禁止 replacement/normalization/locale。验证：`node tests/ofstd/check-utf8-text.mjs`、`tests/ofstd/native/utf8_text_test.cpp` 和 fuzz corpus replay。

### featureEncodingContractCore [feature/encoding-contract-core]

- [ ] 冻结四种 encoding 的 canonical alphabet/case/padding/size formula 与两阶段协议，先写 malformed/noncanonical/pad-bit/overflow RED，再实现 Hex/Base64 单一 Core；不得修改 Canonical JSON wire。验证：`node tests/ofstd/check-encoding-core.mjs`、`tests/ofstd/native/encoding_core_test.cpp`，并用既有 Canonical JSON bytes fixture做兼容 oracle。

### featureGeneratorSdkRegistration [feature/generator-sdk-registration]

- [ ] 通过 v0.1 add-only template registration 生成 Buffer RAII/dispose、Bytes/String value façade 和编码/文本便捷方法；wrapper 必须只处理生命周期/表示并委托 C ABI，不得调用宿主 TextDecoder/Base64 形成语义 fallback。共享 registry hunk 由 Integrator 在 I3 串行应用。验证：`npm run check:sdk-target-registry`、`npm run check:generator-template-contracts`、`node tests/executable-contracts/checkOfstdMemoryTextArtifacts.mjs`。

### featureMemoryTextConformance [feature/memory-text-conformance]

- [ ] 将 bytes/buffer/text/encoding suites 加入 OFSTD matrix，共享正负向向量跨 Core/C API/Native/WASM/六 target；验证每实例 handle/指针隔离、两阶段重试、max_size、strict UTF-8 和 canonical codec。运行：`npm run test:matrix -- ofstd --suite=bytes,buffer,text,encoding --build`；tier-2 skip 必须有环境诊断，不得当 pass。

### featureMemoryTextDelivery [feature/memory-text-delivery]

- [ ] 完成 v0.2.0→v0.3.0 C ABI/WASM export add-only diff、参数化构建、pack/materialize 与 fresh/offline consumer，运行可用 ASan/UBSan/fuzz replay 并分开记录。真实入口：`node scripts/native/build-module-native.mjs --module memory`、`node scripts/wasm/build-module-wasm.mjs --module memory`、`node tests/build/check-independent-install.mjs --version 0.3.0 --module ofstd`。

### featureDocsCloseout [feature/docs-closeout]

- [ ] 同步字段级 C API/SDK/类型/内存文档、开发路由、版本和 acceptanceRecords；记录 v0.9 才迁移私有 UTF-8/Base64/bytes helper，并保持后续 Value/Collections/Time/Concurrency 未完成。逐份 diagnose、定向 AIAudit、diff/status 和独立审计通过后才能 accepted v0.3.0。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物/出口 |
|---|---|---|---|
| B0 | v0.1 accepted 后冻结 v0.3 owned lane | 与 v0.2 并行开发前 | 不触碰共享核心的 capability branch |
| B1-M/B | Bytes/Buffer 与 Text/Encoding 分文件并行 | 批次 B | 四组 focused GREEN；不代表集成 |
| Wait-I2 | 等待 v0.2.0 串行集成/验收 | v0.3 集成前 | 无共享基线越权修改 |
| I3 | Foundation Integrator 串行应用 registration/template/CMake/release hunk | v0.2 accepted 后 | clean add-only v0.3 integration |
| A3 | 双轨、matrix、安全、ABI、包和离线消费者验收 | v0.3 串行出口 | v0.3.0 accepted，后续 v0.4 才解锁 |

并行只用于 owned Core/契约/测试，不能拆掉单版本闭环。任一能力、target、实例隔离、内存上限或 offline consumer 未闭合，整个 v0.3.0 保持 pending/blocked。

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 触发证据 | 缓解/回退 |
|---|---|---|
| Buffer 形成第二 allocator/容器真源 | 新 malloc/realloc、host Buffer 运行语义或 `ofsn_string_t` | 只用 OfsnAllocator→现有 alloc/free；String 为 façade，无新资源 |
| 返回内部 data/view 导致悬空或跨实例 | C ABI 暴露 pointer，resize/destroy 后仍可用 | 公共读取只用两阶段 copy；删除 raw view 候选 |
| 同 handle destroy race/use-after-free | 压力或 sanitizer 发现 | 明确非线程安全 + operation pin/BUSY；无法证明则阻塞资源发布 |
| UTF-8 隐式 U+FFFD 或接受非法序列 | 宿主 decoder 与 strict corpus 不一致 | 所有 target 委托 Core；replacement API 不进入版本 |
| NUL 规则与现有文档冲突 | IDL string 接受 U+0000 或低层无 flags | 低层 flags 明确；String 固定 REJECT_NUL；先同步 SSOT |
| Base64 重写 Canonical JSON | wire bytes或旧 fixture变化 | v0.3 只新增公共 codec；现有 wire保持，迁移留 v0.9 |
| secure zero 被编译器优化或过度宣传 | 汇编/平台证明不足 | 使用可验证 primitive；声明 best-effort，不承诺锁页/secret lifecycle |
| 并行与 v0.2 重复 bytes/framing/overflow helper | 两个 Core出现同义代码 | exclusive ownership + Integrator选择单一 leaf；冲突即停 |
| 无界输入耗尽 WASM memory | max_size/size formula缺失 | 所有 owning Buffer 必须 max_size，codec先算 required并checked |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### memoryAndTextPolicies [内存与文本规则]

- policy/serial-integration-prerequisites: v0.3 owned lane MAY 与 v0.2 开发并行，但共享集成和版本验收 MUST 等 v0.1/v0.2 accepted 且按 v0.2→v0.3 串行; bind=feature/prerequisite-lock,feature/docs-closeout
- policy/safe-bytes-only: bytes API MUST 显式 pointer/length/capacity/overlap/partial-write 语义，禁止危险 C string、NUL termination 和 unchecked pointer arithmetic; bind=feature/bytes-memory,feature/memory-text-conformance
- policy/single-owning-buffer: `ofsn_memory_buffer_t` MUST 是 `memory` unit 内唯一 owning 通用 bytes Core，最终经现有 `ofsn_alloc/free`，禁止第二 allocator、string resource 或 host fallback Core; bind=feature/buffer-contract-core,feature/generator-sdk-registration
- policy/buffer-bounded-strong-failure: 每个 Buffer MUST 创建时固定 max_size，所有 size arithmetic checked，失败保持原值并显式映射状态，禁止无界增长; bind=feature/buffer-contract-core,feature/memory-text-conformance
- policy/no-raw-buffer-pointer: C ABI MUST NOT 返回 Buffer 内部 pointer/view，读取只走调用期 borrow 或两阶段 copy，句柄/指针禁跨 WASM 实例; bind=feature/buffer-contract-core,feature/memory-text-conformance,feature/memory-text-delivery
- policy/strict-utf8-no-repair: UTF-8 MUST 拒绝 overlong/surrogate/truncated/out-of-range，禁止 U+FFFD 修复、忽略字节、normalization 和 locale；IDL String固定 REJECT_NUL; bind=feature/utf8-text-contract-core,feature/generator-sdk-registration,feature/memory-text-conformance
- policy/string-facade-no-container: `String`/`StringView` MUST 由 Generator 作为严格 UTF-8 bytes/Buffer façade，不能拥有独立 C resource、容器算法或 target 语义; bind=feature/utf8-text-contract-core,feature/generator-sdk-registration
- policy/canonical-encoding: Hex/Base64/Base64URL MUST 使用固定 alphabet/case/padding 和 strict decoder，禁止自动猜 format、宽松 whitespace/padding或修改 Canonical JSON wire; bind=feature/encoding-contract-core,feature/memory-text-conformance

### ownershipAndEvidencePolicies [所有权与证据规则]

- policy/no-new-global-errors: v0.3 MUST 复用现有全局状态，未找到用 OK+flag，禁止为 Buffer/Text/Encoding新增同义全局错误; bind=feature/bytes-memory,feature/buffer-contract-core,feature/utf8-text-contract-core,feature/encoding-contract-core
- policy/capability-exclusive-no-duplicate: v0.3 独占 Bytes/Buffer/Text/Encoding且不得实现 Numeric/Binary，v0.2 不得另建 owning bytes；重复 helper 必须选单一 Foundation owner; bind=feature/prerequisite-lock,feature/bytes-memory,feature/docs-closeout
- policy/shared-core-integrator-only: 能力分支只写 owned contract/Core/template/vector，共享 registry/Generator/matrix/build/release 只能由 Foundation Integrator 在 I3 串行合并; bind=feature/generator-sdk-registration,feature/memory-text-delivery,feature/docs-closeout
- policy/security-evidence-separated: focused、sanitizer/fuzz、Native、WASM、matrix、ABI、package、offline consumer 证据 MUST 分开；未运行安全 lane 不得宣称内存安全/版本完成; bind=feature/memory-text-conformance,feature/memory-text-delivery,feature/docs-closeout

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### prerequisiteAndMemoryFeatures [前置与 Memory]

- feature/prerequisite-lock: done: v0.1与v0.2串行集成出口均已完成，v0.3 ownership/冲突/SSOT边界正式解锁；后续仍禁止提前进入v0.4; type=doc; files=docs/_tooling/plan/0024-ofstd-v0-1-0-foundation-ssot-plan.md,docs/_tooling/plan/0025-ofstd-v0-2-0-numeric-math-binary-plan.md,docs/_tooling/plan/0026-ofstd-v0-3-0-memory-buffer-text-encoding-plan.md; tests=docs/_tooling/plan/0025-ofstd-v0-2-0-numeric-math-binary-plan.md
- feature/bytes-memory: done: memory unit 已实现有界 copy/move/fill/compare/equal/find/secure-zero 安全 bytes Core; type=code; files=ofsl/dsl/modules/memory/memory.ofsl.ts,ofsl/ir/memory/memory.ir.json,ofsl/idl/memory/memory.json,cpp/core/memory; tests=tests/ofstd/check-memory-core.mjs,tests/ofstd/native/memory_core_test.cpp
- feature/buffer-contract-core: done: 同一 memory unit 已实现复用现有 alloc/free、固定 max_size 和 owner envelope 的唯一 opaque owning Buffer resource; type=code; files=ofsl/dsl/modules/memory/memory.ofsl.ts,cpp/core/memory,scripts/generator/lib/emit-context-resource-lifecycle.mjs; tests=tests/ofstd/check-memory-core.mjs,tests/ofstd/native/memory_core_test.cpp,tests/ofstd/check-memory-resource-sdk-lifecycle.mjs

### textEncodingAndSdkFeatures [Text、Encoding 与 SDK]

- feature/utf8-text-contract-core: done: memory unit 已实现 strict UTF-8 validation/scalar 编解码/计数/比较和 String NUL 约束; type=code; files=ofsl/dsl/modules/memory/memory.ofsl.ts,cpp/core/memory; tests=tests/ofstd/check-memory-core.mjs,tests/ofstd/native/memory_core_test.cpp
- feature/encoding-contract-core: done: memory unit 已实现 canonical Hex/Base64/Base64URL 两阶段编解码、checked size 和严格失败语义; type=code; files=ofsl/dsl/modules/memory/memory.ofsl.ts,cpp/core/memory; tests=tests/ofstd/check-memory-core.mjs,tests/ofstd/native/memory_core_test.cpp
- feature/generator-sdk-registration: done: Generator 已生成 Memory service、Buffer resource 生命周期和六 target façade，并串行登记一个契约单元; type=config; files=ofsl/registry/modules.json,scripts/generator/lib/emit-context.mjs,scripts/generator/lib/emit-context-resource-lifecycle.mjs; tests=tests/executable-contracts/checkOfstdMemoryArtifacts.mjs

### acceptanceAndCloseoutFeatures [验收与收口]

- feature/memory-text-conformance: done: Core/C API/Native/WASM/六 target 已闭合 bytes/buffer/text/encoding 正负向、owner 隔离、上限和两阶段向量; type=code; files=cpp/core/memory/memory_core.cpp,tests/modules/ofstd/check-conformance-contract.mjs,tests/modules/ofstd/memory.matrix.manifest.json,tests/modules/ofstd/vectors/memory.json,tests/ofstd/check-memory-resource-sdk-lifecycle.mjs,tests/memory; tests=tests/modules/ofstd/check-matrix.mjs,tests/ofstd/check-memory-resource-sdk-lifecycle.mjs
- feature/memory-text-delivery: done: sanitizer、ABI/export add-only、完整matrix、build/pack、v0.3.0 fresh consumer和commit binding已由clean-checkout release gate闭合; type=config; files=cmake/ofsl-module.cmake,scripts/release/sanitizerOfstdCpp.mjs,tests/build/check-independent-install.mjs,baseline/idl/0.3.0,baseline/abi/0.3.0,reports/release/0.3.0; tests=tests/build/check-independent-install.mjs,tests/release/foundationReleaseProfile.test.mjs
- feature/docs-closeout: done: 已同步Plan、Architecture、Memory SPEC、开发索引和proof，普通模块迁移继续锁定到v0.9; type=doc; files=docs/_tooling/plan/0026-ofstd-v0-3-0-memory-buffer-text-encoding-plan.md,docs/architecture/OFSTD-Architecture.md,docs/architecture/SPEC-OFSTD-Memory.md,docs/development/README.md; tests=docs/_tooling/plan/0026-ofstd-v0-3-0-memory-buffer-text-encoding-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/version-acceptance: pass: main@4493fb0d的clean-checkout release gate已通过schema、Compiler、Generator、registry、0.2到0.3 add-only、完整Foundation matrix、package/fresh consumer、ASAN/UBSAN/LSan和commit binding，并生成受管report; tests=tests/build/check-independent-install.mjs,tests/release/foundationReleaseProfile.test.mjs,docs/_tooling/plan/0026-ofstd-v0-3-0-memory-buffer-text-encoding-plan.md; covers=policy/serial-integration-prerequisites,policy/buffer-bounded-strong-failure,policy/no-raw-buffer-pointer,policy/string-facade-no-container,policy/security-evidence-separated; reviewed=Codex-main; datetime=2026-08-15T02:28:26+08:00
- test/implementation-batch: pass: 公共RED后完成Memory契约、唯一Core、共享Generator、Native/WASM、六SDK、资源生命周期、sanitizer、Memory 126/126 matrix、tooling、pack、fresh consumer与add-only baseline，独立审计P0/P1/P2归零; tests=tests/ofstd/check-memory-core.mjs,tests/ofstd/native/memory_core_test.cpp,tests/ofstd/check-memory-resource-sdk-lifecycle.mjs,tests/modules/ofstd/check-matrix.mjs; covers=policy/safe-bytes-only,policy/single-owning-buffer,policy/buffer-bounded-strong-failure,policy/no-raw-buffer-pointer,policy/strict-utf8-no-repair,policy/canonical-encoding,policy/security-evidence-separated; reviewed=Codex-main+independent-auditor; datetime=2026-08-15T02:11:29+08:00
- test/prerequisite-acceptance: pass: Plan 0024与0025已依序完成，v0.3共享集成前置解除且普通模块迁移继续锁定; covers=policy/serial-integration-prerequisites,policy/capability-exclusive-no-duplicate,policy/shared-core-integrator-only; reviewed=Codex-main; datetime=2026-08-15T00:25:00+08:00
- test/plan-detail-audit: pending: 等待文档诊断、独立内存/ABI/编码审计和维护者确认；通过不证明 v0.3.0 实现; covers=policy/safe-bytes-only,policy/single-owning-buffer,policy/strict-utf8-no-repair,policy/canonical-encoding,policy/capability-exclusive-no-duplicate,policy/shared-core-integrator-only; reviewed=pending-independent-review; datetime=2026-08-12T14:31:40.121Z

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

completed；Plan 0026 的Memory/Buffer/Text/Encoding契约、唯一Core、生成、双轨、六target、资源生命周期、matrix、sanitizer、package、fresh consumer、add-only baseline和release receipt已闭环。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持v0.3 SSOT与证据不回退；下一版本只能按Plan 0027治理门禁推进，普通OFSL模块迁移继续锁定到v0.9。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

v0.3已在main@4493fb0d完成实现提交，并由clean-checkout release gate生成`reports/release/0.3.0`；独立终审P0/P1/P2=0。该结论只关闭v0.3，不证明v0.4或OFSTD v1.0完成，也未迁移普通OFSL模块。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.4 | 2026-08-15 | clean-checkout release gate与commit binding通过，同步Architecture、Memory SPEC、开发索引和proof，正式关闭v0.3。
- 1.3 | 2026-08-15 | 完成v0.3实现、RED→GREEN、六SDK资源生命周期、sanitizer、Memory matrix、tooling、pack、fresh consumer、add-only baseline和独立审计，进入clean release与文档closeout。
- 1.2 | 2026-08-15 | v0.2.0完成后解除串行前置，激活v0.3；实现与验收仍未开始。
- 1.1 | 2026-08-12 | 按独立审计合并为 memory 状态型 unit、补 service/resource context，并对齐 resource destroy NULL/stale 规则。
- 1.0 | 2026-08-12 | 细化安全 bytes、唯一有界 Buffer、strict UTF-8、canonical encoding、批次 B ownership、验收和版本出口。
- 0.1 | 2026-08-12 | 通过 AIAudit `doc create --template PlanV1 --apply --json` 创建受管 draft 骨架。
