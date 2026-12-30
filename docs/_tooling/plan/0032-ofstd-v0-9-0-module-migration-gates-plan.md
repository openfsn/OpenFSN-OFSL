---
id: ofsl-ofstd-v0-9-0-module-migration-gates-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: closed
module: _tooling
version: "2.29"
datetime: "2026-08-21T08:12:45+08:00"
---

# title [OFSTD v0.9.0 模块迁移与旁路门禁计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 以 v0.8.0 GO 为唯一直接前置 |
| `overview` | 迁移目标、非目标与行为保持边界 |
| `scope` | 迁移对象、allowlist 和证据层级 |
| `implementationPlan` | 按一种能力一波次的实施步骤 |
| `timeline` | 批次 E 内按模块并行、按能力串行的调度 |
| `risks` | 失败、blocked、回退与并行停止条件 |
| `structuredRules` | 唯一门禁和无旁路的可判定规则 |
| `featureList` | 与实施步骤一一对应的迁移 feature |
| `acceptanceRecords` | 当前迁移验收状态 |
| `currentStatus` | v1.0.0 解锁条件 |
| `versionHistory` | 文档版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSTD v0.8.0 Full API Acceptance Plan](./0031-ofstd-v0-8-0-full-api-acceptance-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本计划是 OFSTD 路线“批次 E”的第二段：在 `v0.8.0` 对完整 OFSTD 候选作出当前 commit 绑定的 GO 后，逐种能力移除 Runtime 与普通 OFSL Core 中已经由 OFSTD 接管的直接 STL 用法和同义 helper，使普通 Core 只通过生成的 OFSTD C++ SDK 使用标准能力。每一能力波次内部按 Runtime/模块的互斥文件 ownership 并行，公共扫描门禁、allowlist、报告和 CI 接入只由唯一集成 lane 维护。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Live checkout 定向扫描显示 `cpp/runtime/**` 与 `cpp/core/**` 中存在 `std::vector`、`std::string`、map/unordered_map、`std::optional`、`std::span`、异常边界以及多个 `readU32Be`/`appendU32Be` 同义实现；这些结果只用于证明需要迁移盘点，最终清单必须在 `v0.8.0 GO` 后重新生成。第三方库内部实现、OFSTD Core 自身以及平台/第三方隔离适配层的 STL 使用不等同于普通 Core 旁路，禁止用粗粒度 grep 一律报错。

迁移不能提前到 `v0.8.0`：只有完整 API 和双轨/SDK/鲁棒性/交付已经统一验收，才能判断现有用法是否有语义等价的 OFSTD 落点。否则模块迁移会掩盖 API 缺口、产生临时 wrapper 或逼出第二套 helper。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

Runtime/PAL、`crypto`、`storage`、`filesystem`、`logger`、`language`、`composite` 等普通 Core 维护者，OFSTD C++ SDK/Generator、CI 门禁与代码审查维护者。执行者需按本文建立文件 ownership、行为快照、能力波次和唯一 allowlist，不得各模块自行发明迁移规则。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

**目标**：迁移 OFSTD 已验收覆盖的 `std::vector`、`std::string`、map/unordered_map、`std::optional`、`std::span`、重复 binary endian helper、异常到 status 的同义边界及其等价能力；删除迁移完成后的重复实现；启用可判定、带理由的 OFSTD usage gate。

**非目标**：本版本 MUST NOT 设计、新增或改义 OFSTD API；MUST NOT 改变模块业务语义、公开 DSL/IDL/C ABI、错误码、持久化/wire 格式、排序、性能承诺或权限；MUST NOT 重写第三方库内部实现；MUST NOT 把 OFSTD Core、PAL/第三方隔离适配层和工具链合法使用的 STL 判为违规；MUST NOT 为每个模块创建一套扫描脚本、allowlist 或 wrapper。RFC-0019冻结的Node/PHP/Java/Python不进入默认回归或迁移交付面。发现现有OFSTD无法等价表达目标行为时，该波次blocked并退回对应早期版本。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### hardPrerequisite [唯一启动前置]

Plan 0031 必须存在一条 `test/v0-8-go: pass`，且记录的候选 commit、全部启用 SDK、ABI/export baseline、capability 配置与本计划启动 checkout 可验证一致。以下任一情况禁止启动任何迁移：Plan 0031 仍为 draft/pending/blocked；只有 focused lane 通过；GO 绑定 commit 不可访问；启动 checkout 在 OFSTD 契约/Core/Generator/capability 上已偏离该 commit。

### migrationInventory [迁移盘点分类]

| 类别 | 典型现状 | OFSTD 等价目标 | 必须保持的观察项 |
|---|---|---|---|
| sequence/bytes | `std::vector<uint8_t>`、手写 resize/copy | 已验收 Bytes/Buffer/List 门面 | 容量、顺序、所有权、空值、分配失败 |
| text | `std::string`、手写 UTF-8/拼接 | 已验收 String/Text/Encoding | UTF-8、NUL、字节序、错误、wire 字节 |
| keyed collection | `std::map`/`unordered_map` | 已验收 Map/Set | key 相等/排序、覆盖、不存在、上限 |
| absence | `std::optional`/sentinel | IDL optional/`out_present`、`ofsn_status_t + out` 与已验收 Value copy carrier；不是独立 Option/Result API | null/缺失/空值严格区分 |
| borrowed view | `std::span`、pointer+length helper | 已验收 ByteView/StringView | 借用期、失效、越界、实例归属 |
| binary | `readU32Be`/`appendU32Be` 等 | 参数化 Binary API | endian、宽度、offset、截断与 wire 兼容 |
| exception boundary | 重复 `try/catch`/mapper | 统一 OFSTD/C API boundary | 既有 status、message、无异常越界 |

盘点必须把“直接 STL 语法”与“可观察语义”分开。迁移目标不是把词法命中机械替换成新类名，而是在保持现有行为向量的前提下调用已验收 OFSTD。不存在等价 API、额外拷贝破坏既有明确约束、或第三方接口强制 STL 类型时，先分类为 blocked/allowlist 候选，不得偷偷包装。

### allowlistModel [门禁 allowlist 模型]

| 类别 | 是否允许 | 规则 |
|---|---|---|
| `cpp/core/ofstd/**` 内部实现 | 允许 | OFSTD 是 STL 封装 owner；不得把 STL 泄露到 C ABI |
| OFSL-owned PAL/宿主隔离适配层 | 条件允许 | 必须精确到文件/子树、记录宿主接口理由和 owner；不得宽泛放行整个 Runtime |
| 第三方源码/第三方库内部 | 允许且不扫描 | `third_party`/vendor/包源码按真实边界排除；不得修改第三方以满足 OFSL 规则 |
| 第三方 C++ adapter | 条件允许 | 仅在第三方签名强制 STL 时按精确路径+符号放行，进入普通 Core 前转换为 OFSTD/C ABI 值 |
| Compiler/Generator/测试/构建工具链 | 允许 | 工具链不是普通 OFSL Core；生成的公开 C ABI 仍受 P3 约束 |
| 普通 `cpp/core/<module>/**` | 禁止旁路 | 迁移完成后不得直接实现 OFSTD 已覆盖语义或直接依赖相应 STL |
| 普通 Runtime 语义层 | 禁止旁路 | 除精确 PAL/adapter allowlist 外须迁移；不得用 `cpp/runtime/**` 通配放行 |

Allowlist 单一真源建议为 `config/ofstd-stl-allowlist.json`（待新增，最终路径以项目治理约定为准），每条必须含 `path`、`symbols/categories`、`reason`、`owner`、`reviewByVersion`；禁止无理由 glob、永久 `*`、按报错临时扩张或在源码注释中豁免。门禁只检查本仓手写/生成边界内的目标文件类型，必须排除 `.git`、`node_modules`、`dist`、`build`、`temp`、缓存与真正第三方源码。

### evidenceLevels [证据层级与 claim ceiling]

| 层级 | 证据 | 允许声明 |
|---|---|---|
| M0 | v0.8 GO 已核验 | 仅“允许开始盘点” |
| M1 | 迁移 inventory/ownership/baseline 完成 | “迁移范围已冻结” |
| M2 | 单一能力在一个 module lane RED→GREEN | 仅该模块该能力已迁移 |
| M3 | 同一能力所有在范围 module lane + 集成回归通过 | 该能力波次完成，可进入下一能力 |
| M4 | 所有能力波次完成且无同义 helper | “迁移实现完成”，门禁尚未启用 |
| M5 | 唯一 usage gate/allowlist 正负向 fixture、全 CI/双轨/SDK 回归通过 | 才可声明 `v0.9.0 GO`，解锁 v1.0 |

任一模块的局部迁移不得升级为全仓完成；词法扫描零命中不得替代行为回归；allowlist 存在不得自动证明命中合法。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

13步见 featureList；顺序：`vector/bytes → string/text → map/set → optional → span/view → binary → exception → cleanup/gate`

### prerequisite [feature/v0-8-prerequisite]

- [x] 读取并机器核验 Plan 0031 的 v0.8 GO、候选 commit、registry targets、baseline 与报告摘要；确认启动 checkout 未改变 OFSTD 公开/实现语义。核验失败时本计划 blocked，不得用重新跑一个 focused test 替代完整 GO。

### inventoryOwnership [feature/migration-inventory-ownership]

- [x] 限定 `cpp/runtime/**`、`cpp/core/**` 和必要生成 C++ 边界，按文件、符号、能力、消费者、业务行为、现有测试、第三方/PAL 边界生成 inventory；为每个 Runtime/模块分配互斥文件 owner，冻结公共文件清单和每波次写集。扫描命中必须人工分类，禁止将第三方内部 STL计入迁移欠账。

### migrationHarness [feature/shared-migration-harness]

- [x] 由唯一集成 lane 建立迁移前行为 snapshot、差分 runner、compile/static usage report 与最小负例 fixture；复用现有 module matrix 和 OFSTD corpus，不创建每模块 runner。每个迁移 lane 必须先证明对错误替换/遗留旁路能产生 RED，再开始 GREEN。

### vectorBytes [feature/vector-bytes-migration]

- [x] 只开启 `vector/bytes` 波次：各 module owner 并行迁移 `std::vector` 承载的 OFSTD sequence/bytes/buffer 同义用法，保持容量上限、顺序、copy/move、空值、分配失败和 wire；第三方 API 边界若强制 vector，只能在批准 adapter 内转换。M-Filesystem、M-Collections、M-Synchronization、M-Execution 的 lane、统一集成 smoke 与 scope closure 已通过；残余 owner 已按后续能力波次或 OFSTD owner 边界分类，重复 Base64 helper 为 0，vector/bytes 达到 M3，可进入 string 波次但不得解锁 usage gate。

`tests/ofstd/migration/check-vector-bytes-scope.mjs` 固定检查 13 个 owner 的 inventory 计数、四个已迁移 owner 的排除边界、九个残余 owner 的源码锚点以及重复 Base64 helper 为零。M-Crypto、M-DeterministicRandom、M-Language、M-Logger、M-Storage、M-Runtime、M-Composite 分别保留到 binary/string/语义专属波次；M-Memory、M-Ofstd 属于 OFSTD 自身 owner，不作为向 OFSTD 迁移的欠账。

### stringText [feature/string-text-migration]

- [x] 只开启 `string/text` 波次：迁移普通 Core 的 `std::string` 文本、拼接、UTF-8/encoding 同义逻辑，逐向量保持原始字节、NUL/空串/null、canonical 输出与错误；路径/平台字符串仍由既有 PAL/模块契约拥有，不因类型相同误迁成 OFSTD 业务能力。M-Runtime 的重复 UTF-8 width 判定已委托既有 `ofsl::ofstd::decodeUtf8CodePoint`，9 个模块语义 residual owner 已固定 scope closure，string/text 达到 M3。

`tests/ofstd/migration/check-string-text.mjs` 固定检查 216 条 string-text inventory、M-Runtime 委托关系、禁止第二套 UTF-8 分支以及 M-Collections、M-Composite、M-Crypto、M-Execution、M-Filesystem、M-Language、M-Numeric、M-Ofstd、M-Synchronization 的 residual 锚点；JSON escape、路径、数字格式、第三方算法名和模块协议字符串继续由原 owner 保持。

### mapSet [feature/map-set-migration]

- [x] 只开启 `map/set` 波次：迁移 map/unordered_map/set 同义能力，显式锁定 key 相等、迭代/序列化顺序、覆盖/不存在、上限和并发；如果既有逻辑依赖 unordered iteration 等未定义行为，先将行为契约化或 blocked，禁止凭实现偶然顺序写新规范。39 条命中全部属于 9 个模块 owner 的资源 registry/catalog/path/atomic 状态或 Memory 自身 registry；当前 OFSTD public SDK 无 map/set API，全部保留原 owner，map/set 以 scope-only M3 闭合，不伪造迁移。

`tests/ofstd/migration/check-map-set.mjs` 与 `map-set-scope.json` 固定 inventory 计数、9 个 residual owner 锚点、`migratedOwners=[]` 和 Memory public map/set API=0；无等价能力时按 owner 边界保留，后续不得把模块资源 registry 误迁为 OFSTD 类型。

### optionalValue [feature/optional-value-migration]

- [x] 只开启 `optional/value` 波次：17 条命中全部属于 M-Collections、M-Composite、M-Execution、M-Filesystem 的模块语义 optional；当前 OFSTD public SDK 无独立 Optional API，4 个 owner 以 scope-only M3 闭合，保留顶层 IDL optional/`out_present`、`ofsn_status_t + out`、复合 JSON `null`、缺失字段、空字符串/空 bytes 的既有区分；`Option`/`Result` 仅是 SDK 对这些现有组合的零语义门面，不新增 C ABI 类型、resource 或第二 Value。

`tests/ofstd/migration/check-optional-value.mjs` 与 `optional-value-scope.json` 固定 inventory 计数、4 个 residual owner 锚点、`migratedOwners=[]`、C ABI `out_present` 与 IDL optional schema；无等价能力时按 owner 边界保留，禁止把模块缺失语义伪造为 OFSTD 类型。

### spanView [feature/span-view-migration]

- [x] 只开启 `span/view` 波次：11 条命中全部属于 M-Crypto 的 Botan 第三方接口、RNG override 或 KDF/PBKDF adapter；按批准 adapter 边界 scope-only M3 闭合，保留只读/可写、借用生命周期、长度/offset/overflow 和 WASM 实例归属；第三方调用所需临时 span 不外溢到 OFSL 公共 Core。生成 C++ SDK 的 ByteView 载体仍由 `std::span` 提供。

`tests/ofstd/migration/check-span-view.mjs` 与 `span-view-scope.json` 固定 11 条 inventory、4 个 Botan adapter 文件、`migratedOwners=[]` 和 residual owner；禁止把第三方固定签名伪迁移为不存在的第二套 OFSTD view 类型。

### binaryHelper [feature/binary-helper-migration]

- [x] 只开启 `binary` 波次：43 条 `readU32Be`/`appendU32Be` 命中已迁到现有参数化 Binary API；M-Crypto、M-Language、M-Logger、M-Storage 统一通过 `cpp/core/ofstd/ofstd_binary.h` 调用 `ofsl::binary::readNumeric/writeNumeric`，保留协议/持久化 big-endian bytes，删除四个 owner 的重复 helper；Binary Core golden/截断、offset、溢出、大小端和 length-prefix 负例已通过。

`tests/ofstd/migration/check-binary-helpers.mjs` 与 `binary-helper-scope.json` 固定 43 条 inventory、4 个 migrated owner、唯一 canonical owner 与 duplicateHelpers=0；`cmake/ofsl-module.cmake` 将现有 `cpp/core/binary/binary_core.cpp` 纳入受影响 Native/WASM target，不新增第二 Core、C ABI 或生成链。

### exceptionStatus [feature/exception-status-migration]

- [x] 只开启 `exception/status` 波次：60 条 exception/status inventory 中，M-DeterministicRandom、M-Execution、M-Numeric、M-Runtime、M-Synchronization 的普通 status 边界统一调用 `ofsl::runtime::statusFromException`；M-Crypto 的 Botan adapter、M-Language 的 fallback 保留为语义 residual。既有全局/模块 status、message/name 与 callback status 保持，未新增错误码或把已知错误吞成 INTERNAL。

`tests/ofstd/migration/check-exception-status.mjs` 与 `exception-status-scope.json` 固定 60 条 inventory、5 个 migrated owner、3 个 residual owner 与 mapperCalls=15；`cpp/runtime/ofsn_exception_status.h` 的 MSVC golden/negative probe 与五组普通 Core/PAL translation unit compile 通过。

### usageGate [feature/shared-usage-gate]

- [x] 所有迁移波次达到 M4 后，由唯一集成 lane 实现单一 `check:ofstd-usage`，读取单一 allowlist，扫描普通 Core 的受控 STL/include/同义 helper/旁路模式；建立“普通 Core 命中必须失败、OFSTD/PAL/third-party/toolchain 合法通过、失效 allowlist 必须失败”的正负 fixture，并接入现有 CI/审计。模块 lane不得各写 grep 或私有 allowlist。

### fullRegression [feature/post-migration-regression]

- [x] 在干净 checkout 对每个能力波次的 baseline、普通模块 focused/matrix、OFSTD v0.8 完整验收、Native/WASM、启用 SDK、sanitizer/适用 TSan、压力、pack/materialize/fresh-offline、independent install 和 full `npm run ci` 重跑；latest candidate `0e315f791888d0fd2b4e61cc213739c9a3b12615` 的 `--run` 与非 `--run` 均 exit 0，report 为 GO、55/55 commands 通过，candidate/observed 均绑定该 commit 且 report `worktreeStatus=""`。本项仅关闭 post-migration-regression，不构成 v0.9 GO/V1 GO；仍待主代理独立 final review。

### docsHandoff [feature/docs-v1-handoff]

- [x] latest post-migration rerun 已将 report 绑定到 candidate `0e315f791888d0fd2b4e61cc213739c9a3b12615`：完整 `--run` 与非 `--run` checker 均 exit 0/GO，55/55 commands passed，candidate/observed 与 report `worktreeStatus=""` clean binding；本条更新 latest rerun 证据，前一 candidate 仅保留为历史记录，不构成 v0.9 GO/V1 GO，待主代理独立 final review。

- [x] M5 文档交接已汇总七波次 old→OFSTD、删除/保留项、allowlist 理由和证据绑定：`vector/bytes` 的 Filesystem/Collections/Synchronization/Execution bytes/Base64 → Memory C++ SDK `encodingEncode/encodingDecode`，duplicate Base64=0，allowlist=31，commits=`1e7e3538`,`20d1c5ba`,`dddf2735`,`767d2b5f`,`45d29b34`，tests/reports=`vector-bytes`,`vector-bytes-scope`；`string/text` 的 Runtime UTF-8 → `ofsl::ofstd::decodeUtf8CodePoint`，allowlist=16，commit=`3cef166a`；`map/set` 无 OFSTD public API，`migratedOwners=[]`，allowlist=11，commit=`4a961f7f`；`optional/value` 无 public Optional，四个模块语义 owner 保留，allowlist=6，commit=`0ab3a27a`；`span/view` 保留 Botan/ByteView 所需 `std::span`，allowlist=5，commit=`f1d03b07`；`binary` 四个 `readU32Be`/`appendU32Be` owner → `ofsl::binary::readNumeric/writeNumeric`，duplicateHelpers=0，commit=`e65534d7`；`exception/status` 五个普通 owner → `ofsl::runtime::statusFromException`，3 个 residual、mapperCalls=15、allowlist=24，commit=`6dad2d29`。唯一 gate/allowlist 由 `check:ofstd-usage` 复验为 scannedFiles=60、findings=0；post-migration report candidate=`95ddb6cfdc645f83f812bf67b67aba12649d8484`，`--run`/非 `--run` 均 exit 0，55/55 commands passed。`LanguageCore fallbackLocale_` 是合法语言业务 fallback；exception/status 的 3 个 residual 属于 Botan、Language fallback、Runtime parser 边界；`materialize-delivery.mjs legacyModuleName` 与旧 crypto native copy 是显式兼容物化路径；`pack --skip-prebuild` 是显式消费者源码编译路径，均不构成 OFSTD migration bypass，也不进入默认 formal gate 制品。frozen targets `node/php/java/python` 默认排除，active targets 仅 `ts/cpp_sdk`。本项只表示 M5 文档交接完成，不输出 v0.9 GO/V1 GO；`test/v0-9-go` 仍 pending，Plan 0033 仍 locked/pending，待其单一 clean GO 前不得解锁。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

### moduleOwnership [按模块/Runtime 的并行 ownership]

每个能力波次内部可按以下 lane 并行，但 owner 必须在 inventory 中细化到文件；若一个文件承载多个模块/能力，只能分给一个 lane，其他 lane 等待其提交或交集成 lane。

| lane | 典型只读/写入域 | 职责 | 禁止 |
|---|---|---|---|
| M-Runtime | `cpp/runtime/**` 中非 allowlist 语义层 | 迁移共享 Runtime 旁路，识别 PAL/adapter | 宽放 `cpp/runtime/**`、修改模块 Core |
| M-Crypto | `cpp/core/crypto/**` | 保持密码学 wire/第三方边界 | 修改第三方库或重写算法 |
| M-Storage | `cpp/core/storage/**` | 保持存储格式、权限与资源语义 | 改 key/value/wire |
| M-Filesystem | `cpp/core/filesystem/**` | 保持 path/provider/resource 语义 | 把 filesystem 业务能力移入 OFSTD |
| M-Logger | `cpp/core/logger/**` | 保持日志记录、排序与并发语义 | 改 sink/格式策略 |
| M-Language | `cpp/core/language/**` | 保持语言转换/序列化语义 | 创造第二 codec |
| M-Composite | `cpp/core/composite/**` | 保持组合测试/示例行为 | 把组合逻辑放入 OFSTD |
| M-Integration | 共享 runner、CI、allowlist、Plan/report | 统一门禁和集成回归 | 实现模块业务迁移 |

### sharedFileConflictMatrix [共享文件冲突矩阵]

| 共享路径/事实 | 唯一 owner | 模块 lane 行为 | 合并/停止规则 |
|---|---|---|---|
| `config/ofstd-stl-allowlist.json`（待新增） | M-Integration | 只能提交带证据的增删请求 | 一个版本一份；冲突即暂停 |
| `scripts/quality/check-ofstd-usage.mjs`、`package.json` CI 接口（待新增） | M-Integration | 提供 RED fixture，不自建脚本 | 所有迁移完成后启用阻断 |
| `tests/framework/**`、通用 adapter registry | M-Integration | 优先使用现有 runner | 通用缺口需最小复现后串行改 |
| `cpp/core/ofstd/**`、OFSTD 契约/IDL/C API | v0.1–v0.7 owner；v0.9 只读 | 无等价能力即 blocked | 禁止 v0.9 就地补 API |
| `cpp/runtime/**` 公共文件 | M-Runtime 或 M-Integration 单 owner | 其他模块不得同时改 | 精确文件 ownership 后才开工 |
| 模块 build/registry/shared CMake | M-Integration | 模块 lane不各加 OFSTD 链接方案 | 每能力波次汇总后统一接入 |
| architecture/plan/progress/log | M-Integration/文档 owner | 模块 lane交迁移记录 | M5 后统一同步，避免多份状态 |

### batchSchedule [批次 E：v0.9 调度]

| 阶段 | 并行性 | 解锁条件 | 交付物 |
|---|---|---|---|
| E9-0 前置 | 串行 | v0.8 GO 可验证 | 前置核验 |
| E9-1 盘点/harness | 集成 lane 串行，模块只读协助 | 写集/行为 baseline 冻结 | inventory、ownership、RED |
| E9-2 能力波次 | 波次之间串行；同一波次内模块并行 | 上一波次 M3 | 小批迁移与差分证据 |
| E9-3 gate | 串行 | 所有波次 M4 | 唯一 usage gate/allowlist |
| E9-4 回归/移交 | 测试 lane 可并行，汇总串行 | gate 正负例通过 | v0.9 GO/NO-GO、v1 移交 |

`v0.8.0`、`v0.9.0`、`v1.0.0` 之间不得重叠启动。v1 构建或版本冻结不能以“迁移快结束”为理由提前进行。

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险/失败 | 判定 | 缓解/回退 |
|---|---|---|
| v0.8 证据不成立 | GO 缺失、跨 commit、目标配置已变 | v0.9 blocked，回到 Plan 0031 |
| 机械替换改变行为 | golden/matrix/status/wire/排序/资源测试变化 | 停止当前波次；以可恢复的新 revert commit/精确反向 patch 回退整波次，不保留双路径 |
| OFSTD API 无等价能力 | 需要新增参数、类型、错误或语义 | 当前波次 blocked，退对应 v0.1–v0.7 Plan/RFC；v0.9 不设计 API |
| 各模块自建 wrapper | 出现相同 adapter/helper/扫描规则多份 | 拒绝合并，交唯一 OFSTD/Integration owner |
| allowlist 过宽 | 通配 Runtime/Core、无理由/owner/复核版本 | usage gate 自检失败；缩到精确路径/符号 |
| 第三方误报 | 扫描 `third_party/vendor/node_modules/build/dist` 或库内部 | 修门禁边界，不修改第三方源码 |
| 合法 adapter 滥用 | 普通业务语义藏入 PAL/third-party allowlist | 架构审查失败；转换点必须紧邻外部边界 |
| 模块并行冲突 | 两 lane 修改共享 header/build/registry | 立即停止，重新分配唯一 owner 或串行 |
| 一次多能力迁移 | 单 commit 同时改 vector/string/map 等 | 拒绝验收并拆回单能力波次 |
| 门禁过早启用 | 尚未完成迁移即阻断现有代码 | gate 先以 fixture 验证，M4 后才接 CI blocking |

### rollbackStrategy [回退策略]

- 每个能力波次必须形成独立、可审查、可恢复的提交边界；失败时回退整个波次，不跨波次挑选 hunk，不用 `git reset --hard` 或覆盖用户改动。
- 迁移 branch/批次中不得加入长期 feature flag、旧/new 双实现、隐式 fallback 或“临时 helper”；如果新路径不能通过，恢复上一已验收波次并保持后续 pending。
- 已进入下一波次后发现前一波次回归，停止所有后续 lane；回退/修复前一波次后重跑其下游全部证据。

### parallelStopConditions [并行停止条件]

- 同一能力波次出现共享文件、公共 header/build、allowlist 或测试 oracle 冲突时，相关 lane 全部暂停，由 M-Integration 单点归并。
- 任一模块需要改变公开行为、C ABI、IDL、错误码、wire 或 capability 时，全波次停止并退前序版本。
- 模块 lane 得到不一致的 OFSTD 行为、性能或错误映射时，不得分别加 workaround；提交最小复现给 OFSTD owner。
- 工作树出现未知 dirty 重叠、无法区分用户/其它代理改动或目标文件 ownership 不清时停止，不覆盖、不还原。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### executionPolicies [前置、盘点与波次]

- policy/v0-8-go-hard-prerequisite: v0.9 MUST 只在 Plan 0031 同一候选 commit 的完整 GO 可验证后启动，focused/历史/跨 commit 证据不得解锁; bind=feature/v0-8-prerequisite
- policy/inventory-before-edit: 迁移前 MUST 生成按文件/符号/能力/消费者/行为/测试分类的 inventory 与互斥 owner，第三方内部 STL 不计入普通 Core 欠账; bind=feature/migration-inventory-ownership
- policy/one-shared-harness: 所有模块 MUST 复用同一差分 runner、OFSTD corpus 与 usage report，不得各建 helper、runner、grep 或语义 oracle; bind=feature/shared-migration-harness
- policy/one-capability-wave: vector/string/map/optional/span/binary/exception MUST 按能力波次严格串行；同波次只有互斥模块文件可并行，上一波次未达 M3 时下一波次不得启动; bind=feature/vector-bytes-migration,feature/string-text-migration,feature/map-set-migration,feature/optional-value-migration,feature/span-view-migration,feature/binary-helper-migration,feature/exception-status-migration

### dataMigrationPolicies [容器、文本和值迁移]

- policy/vector-behavior-preserved: vector/bytes 迁移 MUST 保持容量、顺序、copy/move、空值、分配失败和 wire，第三方强制 vector 只允许在批准 adapter 转换; bind=feature/vector-bytes-migration
- policy/string-utf8-preserved: string/text 迁移 MUST 保持 UTF-8/NUL/null/空串/canonical bytes/错误，文件路径等模块语义不得误移入 OFSTD; bind=feature/string-text-migration
- policy/map-semantics-preserved: map/set 迁移 MUST 保持 key equality、规定排序、覆盖/不存在、上限和并发，禁止把偶然 unordered iteration 固化为新语义; bind=feature/map-set-migration
- policy/optional-null-preserved: optional/value 迁移 MUST 保持 IDL optional/out_present、status+out、JSON null、字段缺失、空文本/bytes 的既有区别；Option/Result 只可为 SDK façade，禁止新增 C ABI/resource/类型真源; bind=feature/optional-value-migration
- policy/view-lifetime-preserved: span/view 迁移 MUST 保持 mutability、借用/失效、length/offset/overflow 与 WASM 实例归属，借用不得逃逸; bind=feature/span-view-migration

### boundaryMigrationPolicies [Binary 与异常边界迁移]

- policy/binary-wire-byte-identical: binary helper 迁移 MUST 以协议/存储 golden bytes 证明 endian、width、offset、截断和 length-prefix byte-for-byte 不变后才能删除旧 helper; bind=feature/binary-helper-migration
- policy/exception-status-stable: exception/status 迁移 MUST 保持既有全局/模块错误及 name/message，异常不得越过 C/callback，禁止吞错或新增错误码; bind=feature/exception-status-migration

### gatePolicies [唯一门禁、回归与移交]

- policy/single-gate-allowlist-ssot: 全仓 MUST 只有一个 OFSTD usage gate 和一个带 path/category/reason/owner/reviewByVersion 的 allowlist，M4 前不得启用 blocking，模块不得私有豁免; bind=feature/shared-usage-gate
- policy/allowlist-boundary: OFSTD Core、精确 PAL/third-party adapter、第三方内部及工具链 MAY 使用职责所需 STL；普通 Core/Runtime 语义层 MUST 禁止旁路，第三方源码不得因门禁被修改; bind=feature/shared-usage-gate
- policy/full-regression-after-gate: 门禁启用后 MUST 重跑所有模块、OFSTD v0.8 完整验收、双轨、全部 SDK、sanitizer/压力、交付与 full CI，任一回归阻断 v0.9 GO; bind=feature/post-migration-regression
- policy/no-api-design-or-business-change: v0.9 MUST NOT 新增/设计 OFSTD API或改变模块业务、wire、权限、错误和公开 ABI；缺口必须退前序 Plan/RFC; bind=feature/v0-8-prerequisite,feature/docs-v1-handoff
- policy/v1-handoff-single-commit: 只有所有波次、唯一 gate/allowlist 和全回归在同一干净 commit 通过且无双路径/临时豁免，才可输出 v0.9 GO 并解锁 Plan 0033; bind=feature/docs-v1-handoff

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### foundationFeatures [前置、盘点与共享 harness]

- feature/v0-8-prerequisite: done: Plan0031 legal v0.8 GO 已重绑到 formal candidate `de7f83e1` 与 recovery closeout `5f2d01f6`；模型分开验证历史链 `c2→13b→eca`、recovery 链 `c2→de7→5f2`、当前 main 位于唯一 v0.9 preimage `eca89ca8` 之后且 Plan0031 closeout 内容已同步; type=code; files=tests/ofstd/migration/prerequisite-model.mjs,tests/ofstd/migration/check-v0-8-prerequisite.mjs,reports/release/0.8.0/ofstd_acceptance_report.json; tests=tests/ofstd/migration/prerequisite-model.test.mjs,tests/ofstd/migration/check-v0-8-prerequisite.mjs
- feature/migration-inventory-ownership: done: 生成 801 条命中、36 个文件、15 个互斥 owner 的 capability/consumer/behavior/test/PAL boundary inventory，排除第三方与生成目录; type=code; files=tests/ofstd/migration/inventory-model.mjs,tests/ofstd/migration/generate-inventory.mjs,tests/ofstd/migration/inventory.json; tests=tests/ofstd/migration/inventory-model.test.mjs,tests/ofstd/migration/check-inventory.mjs
- feature/shared-migration-harness: done: 建立唯一 snapshot/differential/usage harness、OFSTD corpus 绑定、793 条迁移前 usage report 与普通 Core RED/PAL/third-party 正例 fixture，blocking gate 保持关闭; type=code; files=tests/ofstd/migration/harness-model.mjs,tests/ofstd/migration/check-harness.mjs,tests/ofstd/migration/harness-manifest.json,tests/ofstd/migration/behavior-snapshot.json,tests/ofstd/migration/usage-report.json,tests/fixtures/ofstd-migration; tests=tests/ofstd/migration/harness-model.test.mjs,tests/ofstd/migration/check-harness.mjs

### containerMigrationFeatures [容器、文本和值迁移]

- feature/vector-bytes-migration: done: M2 compile/smoke/scope/helper；Base64 Native/WASM/插桩，M3; type=code; files=cpp/core/filesystem,cpp/core/collections,cpp/core/synchronization,cpp/core/execution,cmake/ofsl-module.cmake,scripts/release/lib/cpp-instrumented-build.mjs,tests/ofstd/migration/check-vector-bytes-scope.mjs; tests=tests/ofstd/migration/check-vector-bytes.mjs,tests/ofstd/migration/check-vector-bytes-scope.mjs,scripts/release/coverageFilesystemCpp.mjs,tests/collections/native/cpp_main.cpp,tests/synchronization/native/cpp_main.cpp,tests/execution/native/cpp_main.cpp
- feature/string-text-migration: done: UTF-8 width 复用 `decodeUtf8CodePoint`；9 owner，M3; type=code; files=cpp/runtime/ofsn_utf8.h; tests=tests/ofstd/migration/check-string-text.mjs
- feature/map-set-migration: done: 39→9 owner；无 map/set API，未增真源，scope M3; type=code; files=tests/ofstd/migration/check-map-set.mjs,tests/ofstd/migration/map-set-scope.json; tests=tests/ofstd/migration/check-map-set.mjs
- feature/optional-value-migration: done: 17→4 owner；无 Optional API，保留 `out_present`/IDL optional、null/缺失/空值边界，scope M3; type=code; files=tests/ofstd/migration/check-optional-value.mjs,tests/ofstd/migration/optional-value-scope.json; tests=tests/ofstd/migration/check-optional-value.mjs
- feature/span-view-migration: done: 11→M-Crypto Botan owner；保留 `std::span`/借用/ByteView，scope M3; type=code; files=tests/ofstd/migration/check-span-view.mjs,tests/ofstd/migration/span-view-scope.json; tests=tests/ofstd/migration/check-span-view.mjs

### boundaryMigrationFeatures [Binary 与异常迁移]

- feature/binary-helper-migration: done: 43 条 binary helper 命中由 M-Crypto、M-Language、M-Logger、M-Storage 统一迁移到现有 Binary Core，重复定义为 0，golden/negative 通过，binary 波次达到 M3; type=code; files=cpp/core/ofstd/ofstd_binary.h,cpp/core/crypto,cpp/core/language,cpp/core/logger,cpp/core/storage,cmake/ofsl-module.cmake,tests/ofstd/migration/check-binary-helpers.mjs,tests/ofstd/migration/binary-helper-scope.json; tests=tests/ofstd/migration/check-binary-helpers.mjs,tests/ofstd/native/binary_core_test.cpp
- feature/exception-status-migration: done: 60 条 exception/status 命中中 5 个普通 status owner 统一接入唯一 mapper，3 个 Botan/fallback/parser residual 按边界保留，既有 status/message/name/callback 语义与 no-throw boundary 通过 focused 证据; type=code; files=cpp/runtime/ofsn_exception_status.h,cpp/runtime/ofsn_context.cpp,cpp/runtime/ofsn_runtime.cpp,cpp/core/deterministic_random,cpp/core/execution,cpp/core/numeric,cpp/core/synchronization,tests/ofstd/migration/check-exception-status.mjs,tests/ofstd/migration/exception-status-scope.json; tests=tests/ofstd/migration/check-exception-status.mjs

### closeoutFeatures [门禁、回归与移交]

- feature/shared-usage-gate: done: 唯一 OFSTD usage gate、单一理由化 allowlist、正负 fixture 与 CI 接入已存在并 focused 复验通过；本记录不替代 full regression 或 v0.9 GO; type=config; files=config/ofstd-stl-allowlist.json,scripts/quality/check-ofstd-usage.mjs,package.json; tests=tests/ofstd/migration/check-usage-gate.mjs,scripts/quality/check-ofstd-usage.mjs
- feature/post-migration-regression: done: latest candidate `0e315f791888d0fd2b4e61cc213739c9a3b12615` 的 clean `--run` 与非 `--run` 均 exit 0，report 为 GO、55/55 commands 全通过，candidate/observed 与 report `worktreeStatus=""` clean binding，覆盖 prerequisite、inventory/harness、七个 M3、usage gate、11 单元投影、aggregate matrix、full CI、sanitizer/stress、pack/materialize、fresh-offline 与 independent install；证据已纳入 Plan0032 v0.9 local technical GO，仍不构成 V1.0.0 GO; type=code; files=tests/ofstd/migration,reports/release/0.9.0/ofstd_post_migration_report.json,tests/ofstd/stress; tests=tests/ofstd/migration/check-post-migration.mjs,tests/ofstd/migration/post-migration-model.test.mjs,tests/ofstd/stress/stress-deadline-partition.test.mjs,tests/ofstd/stress/check-stress.mjs,tests/modules/ofstd/check-matrix.mjs
- feature/docs-v1-handoff: done: M5 文档已形成单一七波次 handoff、residual/fallback 分类和 Plan0033 前置边界；已与 v0.9 GO 记录完成文档交接，但不构成 V1.0.0 GO; type=doc; files=docs/_tooling/plan/0032-ofstd-v0-9-0-module-migration-gates-plan.md,docs/_tooling/plan/0033-ofstd-v1-0-0-release-plan.md; tests=docs/_tooling/plan/0032-ofstd-v0-9-0-module-migration-gates-plan.md

`tests/ofstd/migration/**`、`config/ofstd-stl-allowlist.json`、`scripts/quality/check-ofstd-usage.mjs` 与 `check:ofstd-usage` 已成为本计划的受管迁移门禁面；runner 与 report validator 已加严。后续 docs-v1-handoff 与 v0.9 GO 必须继续保持单一 owner/单一真源。

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### currentRecords [当前记录]

- test/v0-9-go: pass: clean HEAD=`bfe1f42f7b0d898cbb426f5f0f44e244bdedb08e`；post-migration report candidate=`0e315f791888d0fd2b4e61cc213739c9a3b12615`，result.status=GO、55/55 commands passed、failed=0，candidate/observed 均绑定 candidate 且 `worktreeStatus=""`；usage gate scannedFiles=60、allowlistEntries=112、findings=0；candidate 之后仅有 governance closeout；独立最终审计 Nietzsche 判定 P0=0/P1=0/P2=0。本条仅声明 OFSTD v0.9.0 local technical GO，不声明 V1.0.0 technical GO; covers=policy/full-regression-after-gate,policy/v1-handoff-single-commit; tests=tests/ofstd/migration/check-post-migration.mjs,scripts/quality/check-ofstd-usage.mjs; reviewed=Nietzsche+Codex-docs-closeout; datetime=2026-08-21T08:12:45+08:00
- test/v0-9-post-migration-rerun-binding: pass: latest candidate `0e315f791888d0fd2b4e61cc213739c9a3b12615` 的完整 `node tests/ofstd/migration/check-post-migration.mjs --run` 与非 `--run` checker 均 exit 0/GO；report `result.status=GO`、55/55 commands passed、failed=0，candidate/observed 均绑定该 commit 且 `worktreeStatus=""`，usage findings=0；本条为 Plan0032 v0.9 GO 的 full regression 绑定证据，不构成 V1.0.0 GO; covers=policy/full-regression-after-gate,policy/v1-handoff-single-commit; tests=tests/ofstd/migration/check-post-migration.mjs; reviewed=Codex-docs-closeout; datetime=2026-08-21T07:53:55+08:00
- test/v0-9-validator-governance-allowlist-corrective: pass: docs-v1-handoff closeout 因包含 `docs/_tooling/plan/0033-ofstd-v1-0-0-release-plan.md` 命中非治理文件而形成 RED；将该单一路径精确加入 governance closeout allowlist 后，`node --test tests/ofstd/migration/post-migration-model.test.mjs` 为 17/17 GREEN；源码 dirty 时 `check-post-migration.mjs` exit 1/NO-GO，旧 report 必须在提交后重跑，不构成 v0.9 GO/V1 GO; covers=policy/full-regression-after-gate,policy/v1-handoff-single-commit; tests=tests/ofstd/migration/post-migration-model.test.mjs,tests/ofstd/migration/check-post-migration.mjs; reviewed=Sagan+Codex-docs; datetime=2026-08-21T06:58:44+08:00
- test/v0-9-docs-v1-handoff: pass: M5 文档交接完成；单一汇总绑定七个波次的 old→OFSTD/删除/保留/allowlist/commit/test/report，分类合法 residual/fallback/兼容路径，并明确 active/frozen targets 与 Plan0033 handoff boundary；不构成 V1.0.0 GO; covers=policy/no-api-design-or-business-change,policy/v1-handoff-single-commit; tests=docs/_tooling/plan/0032-ofstd-v0-9-0-module-migration-gates-plan.md,docs/_tooling/plan/0033-ofstd-v1-0-0-release-plan.md; reviewed=Sartre+Popper+Codex-docs-handoff; datetime=2026-08-21T06:38:37+08:00
- test/v0-9-post-migration-regression-closeout: pass: previous candidate `95ddb6cfdc645f83f812bf67b67aba12649d8484` clean `--run`/非 `--run` 均 exit 0，report GO，55 commands 全通过；独立复审 P0/P1/P2=0，唯一 formal-doc P1 已处理。该条保留为历史证据，latest rerun 以 `test/v0-9-post-migration-rerun-binding` 为准；不构成 v0.9 GO/V1 GO; covers=policy/full-regression-after-gate,policy/v1-handoff-single-commit; tests=tests/ofstd/migration/check-post-migration.mjs,tests/ofstd/migration/post-migration-model.test.mjs; reviewed=Gauss+Codex-main; datetime=2026-08-21T06:13:30+08:00
- test/v0-9-post-migration-corrective-chain: pass: required coverage、11 单元投影、stress/matrix、live dirty path、candidate binding 与 required order 均经历 RED→GREEN；最终 clean candidate `95ddb6...` 55/55 passed，旧 report 均因新 required set 或 validator 变更 fail-closed；不构成 v0.9 GO; covers=policy/full-regression-after-gate,policy/v1-handoff-single-commit; tests=tests/ofstd/migration/post-migration-model.test.mjs,tests/ofstd/stress/stress-deadline-partition.test.mjs,tests/ofstd/stress/check-stress.mjs,tests/modules/ofstd/check-matrix.mjs; reviewed=Codex-main+independent-review; datetime=2026-08-21T05:03:56+08:00
- test/v0-9-rebind-prerequisite-m3-usage: pass: Plan0032 在 main `167baaf8858af0c57e4eb19d49721893aaa2d350` 上完成合法 v0.8 前置、eca preimage baseline、七个 M3 波次与 usage gate focused 重绑复验；`node --test tests/ofstd/migration/prerequisite-model.test.mjs` 19/19，`node tests/ofstd/migration/check-v0-8-prerequisite.mjs` ready candidate=`de7f83e1bdc00869e1a349356fb24f3ed51b7059` active=`ts,cpp_sdk` frozen=`node,php,java,python`，eca temp worktree 执行 `generate-inventory.mjs` 与 `check-harness.mjs` 得到 inventory=801/36/15、usage baseline=793、snapshot=123，main `check-inventory.mjs` 通过，vector/string/map/optional/span/binary/exception M3 与 `npm run check:ofstd-usage` PASS（scannedFiles=60，baselineFindings=1124，allowlistEntries=112，findings=0）；post-migration full regression、single clean v0.9 candidate GO 与 docs-v1-handoff 仍 pending，不得解锁 Plan0033; covers=policy/v0-8-go-hard-prerequisite,policy/inventory-before-edit,policy/one-shared-harness,policy/one-capability-wave,policy/full-regression-after-gate,policy/v1-handoff-single-commit; tests=tests/ofstd/migration/prerequisite-model.test.mjs,tests/ofstd/migration/check-v0-8-prerequisite.mjs,tests/ofstd/migration/check-inventory.mjs,tests/ofstd/migration/check-vector-bytes.mjs,tests/ofstd/migration/check-vector-bytes-scope.mjs,tests/ofstd/migration/check-string-text.mjs,tests/ofstd/migration/check-map-set.mjs,tests/ofstd/migration/check-optional-value.mjs,tests/ofstd/migration/check-span-view.mjs,tests/ofstd/migration/check-binary-helpers.mjs,tests/ofstd/migration/check-exception-status.mjs,scripts/quality/check-ofstd-usage.mjs; reviewed=Codex-main+Hume; datetime=2026-08-20T23:38:00+08:00
- test/v0-9-pre-recovery-lock: blocked: 2026-08-20 live recovery 复核撤回旧 v0.9 pre pass；f33 非法，Plan0031 未形成合法 v0.8 GO，当前 v0.9 M3 波次全部降为 provisional，禁止继续 usage/full regression 或解锁 Plan0033; covers=policy/v0-8-go-hard-prerequisite,policy/no-api-design-or-business-change; tests=tests/ofstd/migration/prerequisite-model.test.mjs,tests/ofstd/migration/check-v0-8-prerequisite.mjs; reviewed=Codex-main+Kepler; datetime=2026-08-20T17:06:39+08:00
- test/v0-9-e9-12-exception-status: pass: e60/60；migratedOwners=5；residualOwners=3；mapperCalls=15；普通 Core/PAL translation units 与 status mapper golden/negative 通过，未新增错误码；usage gate 未启用; covers=policy/exception-status-stable; tests=tests/ofstd/migration/check-exception-status.mjs; reviewed=main; datetime=2026-08-18T16:26:51+08:00
- test/v0-9-e9-11-aggregate: pass: vM3；sM3；mM3；oM3；pM3；bM3；FS0,C5/0,S010203/42,E23/0；r22/0；B43/0; covers=policy/vector-behavior-preserved,policy/string-utf8-preserved,policy/map-semantics-preserved,policy/optional-null-preserved,policy/view-lifetime-preserved,policy/binary-wire-byte-identical; tests=tests/ofstd/migration/check-vector-bytes.mjs,tests/ofstd/migration/check-vector-bytes-scope.mjs,tests/ofstd/migration/check-string-text.mjs,tests/ofstd/migration/check-map-set.mjs,tests/ofstd/migration/check-optional-value.mjs,tests/ofstd/migration/check-span-view.mjs,tests/ofstd/migration/check-binary-helpers.mjs,tests/ofstd/native/binary_core_test.cpp,scripts/release/coverageFilesystemCpp.mjs,tests/collections/native/cpp_main.cpp,tests/synchronization/native/cpp_main.cpp,tests/execution/native/cpp_main.cpp; reviewed=main; datetime=2026-08-18T16:00:47+08:00
- test/v0-9-e9-1: pass: foundation=15/15；RED=1；usage=793；inventory=801/36/15; covers=policy/inventory-before-edit,policy/one-shared-harness; tests=tests/ofstd/migration/inventory-model.test.mjs,tests/ofstd/migration/check-inventory.mjs,tests/ofstd/migration/harness-model.test.mjs,tests/ofstd/migration/check-harness.mjs; reviewed=main; datetime=2026-08-18T05:35:15Z
- test/v0-9-pre: blocked: 原 pass 记录已失效；必须等待 Plan0031 基于 c2 recovery candidate 的 formal v0.8 GO 后重新绑定; covers=policy/v0-8-go-hard-prerequisite,policy/no-api-design-or-business-change; tests=tests/ofstd/migration/prerequisite-model.test.mjs,tests/ofstd/migration/check-v0-8-prerequisite.mjs; reviewed=main; datetime=2026-08-18T05:35:15Z
- test/v0-9-go: pending: remaining/M3/gate/regression；no v0.9/v1 GO; covers=policy/one-capability-wave,policy/v1-handoff-single-commit; reviewed=main; datetime=2026-08-12T14:33:16.199Z

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

closed；Plan0031 `de7f83e1`→`5f2d01f6` 已形成 v0.8 GO；Plan0032 已在 clean HEAD `bfe1f42f` 上完成 v0.9.0 local technical GO closeout；Plan0033 已解锁为 active，但 V1.0.0 尚未完成。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

Plan0032 已关闭。下一顺序步骤是按 Plan0033 从 release prerequisite freeze 开始，保持 12 个 V1 feature pending，逐项形成独立证据；不得把本次 v0.9 local technical GO 扩大为 V1.0.0 technical GO。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

前置、七个 M3、usage gate、post-migration-regression 与 docs-v1-handoff 已完成；clean HEAD=`bfe1f42f7b0d898cbb426f5f0f44e244bdedb08e`，latest candidate=`0e315f791888d0fd2b4e61cc213739c9a3b12615` 的 full `--run`/非 `--run` 均 exit 0，report GO、55/55 passed、failed=0、usage findings=0、candidate/observed clean binding；Nietzsche 独立最终审计 P0/P1/P2=0。Plan0032 仅声明 v0.9.0 local technical GO；Plan0033 已 active，全部 V1 feature 仍 pending。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 2.29 | 2026-08-21 | `test/v0-9-go: pass`；55/55、failed=0、usage findings=0、governance-only、Nietzsche P0/P1/P2=0；v0.9 local GO，Plan0033 active，V1 pending。
- 2.27–2.28 | 2026-08-21 | validator governance allowlist 与 `0e315f...` 55/55 clean binding；v0.9 GO 待最终 closeout。
- 2.26 | 2026-08-21 | 完成 docs-v1-handoff 单一七波次汇总、residual/fallback 分类与 Plan0033 locked/pending 边界；`test/v0-9-go` 保持 pending。
- 2.25 | 2026-08-21 | 补严 post-migration report validator 的 live worktree、command candidate 与顺序 fail-closed；`d3e2bd97` clean GO report 需重跑。
- 2.24 | 2026-08-21 | 修复 native stress lifecycle deadline 分段并补 OFSTD aggregate matrix required command；`17bed551` report 继续 NO-GO。
- 2.23 | 2026-08-21 | 补齐 post-migration sanitizer/stress 所需 11 单元 Generator/WASM/SDK preflight；旧 report 继续 NO-GO。
- 2.22 | 2026-08-21 | 按独立 review 加严 post-migration required commands：补 sanitizer、stress、fresh-offline consumer 与 independent install，旧 report 正确 NO-GO。
- 2.21 | 2026-08-21 | 将 post-migration full regression report 重绑到 closeout 后 clean candidate `9cbb04be`；v0.9 GO 与 handoff 仍 pending。
- 2.20 | 2026-08-21 | 修正 post-migration report closeout 绑定：执行 candidate 后只允许治理文件 closeout diff。
- 2.19 | 2026-08-21 | 记录 clean candidate `c83f8d2a` 的 post-migration full regression GO report；v0.9 GO 与 handoff 仍 pending。
- 2.11–2.18 | 2026-08-21 | 汇总 post-migration runner readiness、audit 顺序、Memory/Foundation/Numeric/Math/Binary clean 前置、materialize allowlist 与 tracked dirty fail-closed 修复。
- 2.10 | 2026-08-20 | 建立 `check-post-migration.mjs` 唯一聚合入口与 fail-closed 模型测试，修正 usageGate checklist 状态；full `--run`、v0.9 GO 与 Plan0033 handoff 仍 pending。
- 2.9 | 2026-08-20 | 重绑合法 v0.8 GO candidate `de7f83e1` 与 closeout `5f2d01f6`；eca preimage inventory/harness、七个 M3 波次和 usage gate focused 复验通过，post-regression/v0.9 GO 仍 pending。
- 2.8 | 2026-08-20 | live recovery 复核撤回旧 v0.9 pre pass；全部 M3 波次降为 provisional，等待 Plan0031 合法 v0.8 GO 后重绑复验。
- 2.7 及更早版本见本文件 acceptanceRecords 与 Git 历史。
