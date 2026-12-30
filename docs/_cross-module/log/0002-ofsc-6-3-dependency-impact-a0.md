---
id: ofsl-ofsc-6-3-dependency-impact-a0
protocol: aiep@1.0
template: LogV1
type: doc.log
status: active
module: _cross-module
version: "1.0.4"
datetime: "2026-09-25T07:18:10+08:00"
---

# title [OFSC 6.3 依赖影响 A0 台账]
> 要求：用一句话概括本日志覆盖的项目或范围。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。软件项目示例：开发日志；文档项目示例：修订日志。

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan0004：OFSC 6.3 同步文件系统与增量 SHA-256 交付计划](../plan/0004-ofsc-6-3-sync-filesystem-sha256-plan.md)

## overview [说明]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

记录 filesystem 直接调用、值传递组合、共享运行时与生成交付链及反向消费者的依赖影响；本文是 Plan0004 §dependencyImpact 的 A0 台账，不替代 RFC-0025、Gate 0 或产品验收。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

- 工作树：`main`，HEAD `90db77d458d307aee46a1e299d041688e1c9a42`，核对时 `git status --short --untracked-files=all` 为空；未读取或修改其它 worktree 的内容。
- 读取面：`ofsl/registry/`、filesystem/crypto/memory/binary DSL 与 IDL、`cpp/core/filesystem/`、`cpp/runtime/`、相关 CMake/Generator/SDK manifest 源、当前 tracked `dist` 片段、Plan0004、RFC-0025 与被路由的架构/SPEC 文档。
- 当前证据只证明文中引用的静态定义、源码关系和本地制品快照；未执行产品测试、运行时消费者、构建、打包、readback 或 release gate。
- RFC-0025 仍为 proposed，Gate 0 尚未冻结 release/package/ABI 版本、URI/grant、host lanes 与 required 分母（Plan0004 §89–103；RFC-0025 §decision / §currentStatus）。除注明的本地快照外，所有适用版本、OS/arch/host、demand、required 均为 `unknown`。`matrix.tier1` 不等于 Gate 0 的 required host。
- 不用有限文本检索无结果证明依赖不存在。没有找到可归属的真实调用链时记 `unknown`；`not-affected` 只限有完整权威清单可界定的窄命题。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、后续实施代理和独立审计者；读者可据此定位静态关系、未知项与待执行回归。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

A0 静态首版已建立，部分源码关系为 `confirmed`，其余保持 `unknown`；未进行产品运行、消费者验收或 release 判定。Gate 0 批准后，由责任 owner 将未知项转为实证关系、回归记录或有依据的 `not-affected`。

## recordFormat [记录格式]
> 要求：给出单条记录的复制即用模板。含 ### 示例行的模板必须放进语言标注为 markdown 的围栏代码块，避免示例标题被解析为真实子节。条目字段：类型、摘要必填；涉及、备注可选。

Plan0004 §128 要求字段为：ID、调用方模块/API、被调用能力/组件、关系及反向链、active/staged/frozen、版本与 OS/arch/host/demand/required、源码/声明/符号证据、触发与影响、缺陷分类、回归命令和用例、所有者/修复源码位置、状态、source/artifact/receipt。下表逐项保留这些字段；未知值不得由候选快照推断。

状态采用 Plan0004 允许值：`unknown` / `confirmed` / `not-affected` / `fixed` / `verified` / `blocked`。`confirmed` 仅指表述的静态关系或快照证据已确认，不代表缺陷复现、运行时通过或交付验收；本轮不产生 `fixed` / `verified`。

## records [记录]
> 要求：每条记录一个三级标题，格式 ### YYYY-MM-DD-N [标题]，N 为同日内从 1 递增的序号，保证 id 全文唯一。新记录写在本节最上方（最近在上）。条目正文用无序列表写：类型（软件项目示例：feat、fix、docs、refactor；文档项目示例：新增、修订、重写、废弃）、摘要（一句话说清发生了什么）、涉及（可选，受影响的文件或章节）、备注（可选）。本节须始终保留至少一条合法格式记录。接近容量上限时，把最旧的记录移出至同模板的归档文档（原文档名加 -archive-1 这类后缀），归档文档同样按本模板受审。

### 2026-09-25-3 [A0 当前 OFSC route、Browser demand 与 package 快照复核]

- 类型：修订
- 摘要：以 OFSC `main@c65c38ea9063b796aa97e3313c6117c93dc5cfc2` 干净 checkout 复核真实 6.3 示例、Browser demand 和 OFSL package/manifest 快照，补齐 A0 当前边界。
- 涉及：FS-CONSUMER-001、FS-PACKAGE-001、FS-COMPOSE-001、shared Runtime/Generator/SDK。
- 备注：OFSC 仓只读；未运行消费者、产品构建、pack 或 release gate。快照差异只证明 provenance/route 风险，不直接定性产品 BUG。

| route | 当前源码/制品证据 | A0 状态与 required 回归 |
|---|---|---|
| OFSC Windows 同步文件 | `examples/v6.3-windows-sync-bindings/consumer-files/src/index.ts` 有真实同步文件调用；其 `ofsc.native.json` 只列 `windows-x86_64-msvc`。 | Windows demand 静态 confirmed；真实 Provider/package/ABI 与两个无 Junction 隔离消费者运行仍 unknown。 |
| OFSC Windows 增量 SHA | `consumer-hash/src/index.ts` 有 `createHash('sha256').update().digest('hex')`；配置同样只列 Windows。 | Windows demand 静态 confirmed；增量 OFSL context、C ABI route 与运行 receipt unknown。 |
| Browser demand | 6.3 package-consumer corpus 无 `targetHostMatrix`，fixture 源码仅 `value + 3`；`requiredTargets` 含 web-wasm32 不能证明本批 API demand。 | 同步文件与增量 SHA 的 Browser demand/required 均 `unknown`；须由 OFSC owner 提供绑定真实源码摘要的冻结场景和逐 API/host 矩阵，不能填 non-required。 |
| filesystem→crypto 组合 | 两个 OFSC 示例彼此独立；本轮未找到文件 bytes 实际流入 SHA 的同一调用链。 | `FS-COMPOSE-001` 保持 `unknown`；类型可组合不等于真实依赖。 |
| package/manifest | 本地 consumer manifest@1 只列 `id_snowflake`；filesystem 包快照 1.0.0 依赖 Runtime 1.0.0，而当前 Runtime source package 与 crypto 快照为 2.0.0。真实 sync-provider 不存在。 | 快照不一致 confirmed；当前产品缺陷、source/artifact/receipt 与隔离消费仍 unknown。Gate 0 后由唯一生成/pack route 重建并 readback。 |

FS-AUTH-001 仍是源码缺口、运行复现待做；现有 active-handle grant-swap 向量调用 `readFile`，未覆盖已打开句柄。
### 2026-09-25-2 [FS-AUTH-001 已打开句柄的 grant 重验缺口]

- 类型：新增
- 摘要：确认旧 filesystem 句柄读取链只在 open 时检查 URI/grant，后续 read 的 C wrapper 只检查通用 API scope；记录与 G0-2 相关的静态缺口及专门复现要求。
- 涉及：filesystem DSL、生成 C ABI、Core anchor、Runtime context、Native/WASM 与组合消费者。
- 备注：当前是源码级不一致，尚未运行撤权后旧句柄读取负例；不得据此改旧 ABI 或宣称运行时 BUG 已复现。Gate 0 获批后先复现，再定位唯一源码修复并覆盖受影响路径。

| ID | 源码证据与影响链 | 复现和回归（未运行） | 状态 |
|---|---|---|---|
| FS-AUTH-001 | `filesystem.ofsl.ts:164-166` 为 `read` 声明 `filesystem.read`；`dist/cpp/filesystem/filesystem_c_api.part-002.cpp:48-58` 检查该通用 scope；`filesystem_generated_core_anchor.cpp:156-179` 在 open 检查 URI/grant，`:188-199` 的 read 忽略传入 auth。`ofsn_context.cpp:448-476` 仅按被请求 scope 查询，故通用 scope 检查不等于 URI/grant 重验。现有 `permission.json:274-311` 虽名为 active-handle grant swap，却执行 `readFile`，未覆盖已打开句柄。 | 新鲜 context：open 获 URI/grant，随后在同一 broad `filesystem.read` 下用已撤销/过期 grant 或换 context 调 read；校验拒绝与旧资源安全回收。先跑 Windows C ABI/SDK，再按 A0 的真实 shared Runtime、Native/WASM、隔离消费者分母回归；不得只测 filesystem。运行复现待做。 | confirmed |

### 2026-09-25-1 [Windows 回归入口预盘点]

- 类型：新增
- 摘要：按 package.json 盘点 Windows 回归入口及 Gate 0 后待执行的真实验收。
- 涉及：Plan0004 / RFC-0025 OFSC 6.3 OFSL 交付。
- 备注：仅核查 npm scripts 层；脚本存在不代表执行或通过。filesystem 两个 C++ harness 源码入口已确认。

| 范围 | 已有 npm scripts（仅入口存在） | 仍需明确 / 执行 |
|---|---|---|
| filesystem | `build:profiles`、通用 `test:matrix`；无专名 6.3 script | 新增 sync exact-set 向量 / 入口；现有 Native 与 coverage C++ harness 仅覆盖生命周期，新增覆盖后再执行并绑定结果 |
| crypto | `build:profiles`、`build:native`、`test:crypto-native`、`build:wasm`、`test:crypto-wasm`、`test:crypto-wasm-browser` | 验收 OFSC SHA-256 bytes 真实消费路径 |
| shared Generator / Runtime / Memory | `check:compiler`、`check:generator`、`validate:schema`、`check:sdk-target-registry`、`test:matrix` | 明确 shared 版本、导出与跨模块向量覆盖 |
| OFSTD | `test:ofstd-collections`、`test:ofstd-time-random`、`test:ofstd-wave1`、`test:ofstd-wave2`、`test:ofstd-aggregate`、`test:ofstd-bindings`、`test:ofstd-concurrency`、`test:ofstd-execution`、`test:ofstd-execution-runtime` | 按 required lanes 构建并运行对应组合 |
| Native / WASM | profile 入口 `build:profiles`；`build:native` / `build:wasm` 为 crypto 专用 | required OS/arch/host 冻结后完成真实运行 |
| pack / readback | `build:sdk`、`pack:sdk`、`materialize:sdk`、`check:release` | 冻结版本 pack/readback，核对 source/artifact/receipt |
| OFSC 隔离 consumer | 无专名 6.3 script | 无 Junction 隔离安装受管包，执行 filesystem 与 crypto exact-set |
| 错误输入拒绝 | `validate:schema`、`check:release`、`test:consumer-kit` | 增补/明确错误 route、schema、package/version 拒绝用例 |

Gate 0 未批准，required 主机分母及 release/package/ABI 版本未决；以上不构成 Gate 0、版本 GO 或通过结论。

### 2026-09-24-12 [A0 静态证据增量]

- 类型：修订
- 摘要：补齐 filesystem 本仓 harness 路径与 OFSC 当前静态消费证据。
- 涉及：filesystem Native/coverage harness；OFSC RealOfslAdapter、binding registry 与 compatibility resolver。
- 备注：更新早先“未读取 OFSC checkout”的观察。OFSC 为 `main@c65c38ea9063b796aa97e3313c6117c93dc5cfc2`，核对时工作树干净。

**静态证据**

- `tests/filesystem/native/cpp_main.cpp:73-89,281-316` 包含 C++ SDK 生命周期检查及 `ofsn_file_write/open/read/close_with_auth` C ABI harness；`tests/coverage/filesystem/cpp_main.cpp:101-138,161` 包含 C ABI/SDK lifecycle harness 与调用入口。只确认源码存在，本轮未执行。
- OFSC `src/adapters/ofsl/RealOfslAdapter.ts:70-80,99-108` 选择并导入 `@openfsn/ofsl-crypto-node`，对 UTF-8 bytes 一次调用 `Crypto.sha256`；该 adapter manifest 仅列 `crypto.sha256`。OFSC `package.json:48-51` 声明 consumer-kit、crypto-node、runtime，没有 sync-provider 直接依赖声明。
- OFSC `src/compiler/bindingRegistry6x.ts:6-15` 静态列出 6.3 exact-set：一个 `node:crypto#createHash:sha256` identity 及八个 `node:fs` sync identities。`src/compiler/apiCompatibility6x.ts:77-96,116-134,349-369` 校验公开 `@openfsn/ofsl-sync-provider`、package identity/version、manifest/target/ABI/assets 与 exact-set；resolved 结果仍 `runtimeExecuted:false`（`:153`）。这是静态合同/resolver，不是实际 filesystem 调用或包已交付证明。

- **结论边界**：确认 OFSC 有 crypto SDK 消费源码；filesystem sync 的实际 OFSC 调用链仍 `unknown`。OFSC/OFSL 包产物、隔离消费、Native/WASM 执行、source/artifact/receipt 绑定、Gate 0 版本及 required host 分母仍 `unknown`；RFC-0025 仍 proposed、Gate 0 未批准，本轮无产品测试或缺陷复现。
### 2026-09-24-11 [恢复并修正受管结构]

- 类型：修订
- 摘要：从原始任务记录恢复因磁盘空间耗尽而变为零字节的 A0 台账，并按 LogV1 契约修正章节结构。
- 涉及：本文元数据、概述和记录结构；A0 影响关系表保留。
- 备注：仅修正文档；产品运行、Gate 0 与发布结论不变。
### 2026-09-24-10 [A0 核对结论与边界]

- 类型：新增
- 摘要：汇总本轮静态关系与未闭合的宿主、版本和消费者边界。

- 静态确认的实际共享点为：OFSTD Memory 源组合进入 filesystem/collections/synchronization/execution 构建；模块 Native/WASM 通过 common Runtime/context/allocator/status 链接；所有活动 `ts` / `cpp_sdk` target 共用 Generator/SDK 路径；C ABI、Native link 与 WASM export 快照存在 filesystem 符号。
- filesystem bytes 与 crypto SHA-256 / OFSTD bytes APIs 形状兼容，但本轮未确认真实跨 API 值传递；OFSTD composition 本身不含 filesystem。不得把类型可传当成实际消费者依赖。
- 本地 package/manifest 快照的生成时间与版本不一致，且 manifest 不枚举 filesystem；这是 route 未闭合证据，不是“当前不存在 route”的证明。
- WASM 文件 imports 含 WASI/Emscripten 文件系统接口；只证实该 tracked snapshot 的导入需求。Host 能力、loader resolver、实际可运行范围与风险分类均待运行态确认。
- 现有注册 registry 的 active/staged 与 SDK target frozen 状态可读；Gate 0 的实际发布版本、宿主 OS/arch/host、demand、required 分母及所有者仍须维护者明确。所有必需未知项继续阻止 delivery-ready / OFSC GO。
### 2026-09-24-9 [FS-CONSUMER-001 静态关系]

- 类型：新增
- 摘要：记录 FS-CONSUMER-001 的静态证据、未知项与待执行回归。
- 备注：运行验收未完成，不将静态关系推断为交付结论。

**依赖影响台账**

| ID | 调用方/API → 能力/组件；关系与反向链 | 阶段；版本 / OS / arch / host / demand / required | 源码、声明、符号证据；source/artifact/receipt | 触发影响与缺陷分类 | 回归命令 / 用例（状态） | 所有者 / 修复位置 | 状态 |
|---|---|---|---|---|---|---|---|
| FS-CONSUMER-001 | OFSC 6.3 → filesystem 同步 API 与 crypto 增量 SHA exact-set；反向链应为 OFSC consumer → approved OFSL package/manifest route → OFSL public SDK/ABI/Core。当前仅有要求合同，真实消费 route 未闭合。 | RFC-0025/Plan0004 的目标消费者；required OS/arch/host/demand 与 release/package/ABI version 均待 Gate 0 冻结，标 unknown。 | RFC-0025 §overview / §decision 冻结 required `existsSync/readFileSync/writeFileSync/openSync/readSync/writeSync/closeSync` 与 `createHash('sha256').update(bytes).digest('hex')`；OFSL 本地 consumer manifest 快照不含 filesystem route 且不能代表完整当前资产（Plan0004 §81-84）。本轮未读取 OFSC checkout/consumer runtime；跨仓 source/artifact/receipt binding unknown。 | 无真实 package consumer/route 则不能满足 6.3；OFSC required set 不得被 provider smoke、OFSL 模块单测或旧 manifest 替代。分类：confirmed consumer requirement; implementation/route unknown。 | Gate 0 后对完整 exact-set 做 OFSC 隔离 consumer、错误 route/schema/package/version 拒绝、Native/WASM required lanes 与 source/artifact/receipt 绑定；未运行。 | OFSC 真实调用 owner 与 OFSL packaging owner 均 unknown；后续按各仓授权计划核实。 | unknown |
### 2026-09-24-8 [FS-OFSTD-002 静态关系]

- 类型：新增
- 摘要：记录 FS-OFSTD-002 的静态证据、未知项与待执行回归。
- 备注：运行验收未完成，不将静态关系推断为交付结论。

**依赖影响台账**

| ID | 调用方/API → 能力/组件；关系与反向链 | 阶段；版本 / OS / arch / host / demand / required | 源码、声明、符号证据；source/artifact/receipt | 触发影响与缺陷分类 | 回归命令 / 用例（状态） | 所有者 / 修复位置 | 状态 |
|---|---|---|---|---|---|---|---|
| FS-OFSTD-002 | OFSTD SDK composition package membership → filesystem unit；明确命题仅为“OFSTD 的 contractUnits 包含 filesystem”。 | OFSTD/filesystem 均在 activeProfiles；具体版本、OS/arch/host/demand/required unknown。 | `ofsl/registry/modules.json:555-565` 的 OFSTD 显式 11-unit 清单不含 filesystem，且 `sdkCompositions` 是组合权威输入。此窄范围不覆盖 consumer 在 SDK host 层把 bytes 传给 OFSTD 的可能性；source/artifact/receipt 不适用/unknown。 | 对“OFSTD contractUnits 直接包含 filesystem”判 not-affected；任何 consumer-level bytes 组合仍由 `FS-COMPOSE-001` 保持 unknown。分类：非直接 composition membership，不扩张为全局无依赖。 | 若发现真实 SDK consumer 同时调用 filesystem 与 OFSTD bytes API，补同一输入向量的调用链与 parity；当前未发现可确认调用链，未运行。 | OFSTD composition owner unknown；权威入口 `ofsl/registry/modules.json`。 | not-affected |
### 2026-09-24-7 [FS-PACKAGE-001 静态关系]

- 类型：新增
- 摘要：记录 FS-PACKAGE-001 的静态证据、未知项与待执行回归。
- 备注：运行验收未完成，不将静态关系推断为交付结论。

**依赖影响台账**

| ID | 调用方/API → 能力/组件；关系与反向链 | 阶段；版本 / OS / arch / host / demand / required | 源码、声明、符号证据；source/artifact/receipt | 触发影响与缺陷分类 | 回归命令 / 用例（状态） | 所有者 / 修复位置 | 状态 |
|---|---|---|---|---|---|---|---|
| FS-PACKAGE-001 | filesystem TS/C++ SDK outputs → runtime package、consumer manifest、pack/materialize route；反向终端 consumer 包与 asset route。 | filesystem active source profile；本地 `dist` 包版本显示 1.0.0、manifest 包含 2.9.0、当前 Runtime source package 为 2.0.0，彼此 provenance/version compatibility unknown。OS/arch/host/demand/required unknown。 | route 由 `scripts/sdk/build-consumer-manifest.mjs:47-90,184-258` 从 registry、SDK pack descriptors、`dist/sdk/manifest.json` 推导；本地 consumer manifest generatedAt `2026-09-09` 且 modules 仅 `id_snowflake`；filesystem snapshot `package.json` 为 1.0.0 并依赖 Runtime 1.0.0；当前 `packages/ofsl-runtime/package.json:2-14` 为 2.0.0。Plan0004 §84 明确旧 manifest 是局部历史快照；真实 filesystem pack/route、source/artifact/receipt binding unknown。 | 版本错配或 manifest/schema/route 不一致会阻断隔离消费者；快照缺项不能证明当前 route 不存在。分类：confirmed snapshot mismatch; current package defect unknown。 | Gate 0 冻结 Schema、package/entry/route/ABI 与版本后生成新 manifest，执行 pack/materialize、readback、无 Junction fresh consumer 及负向错误版本/缺资产验证；未运行。 | SDK package/manifest owner unknown；`scripts/sdk/`、`packages/ofsl-consumer-kit/`、`packages/ofsl-runtime/`。 | unknown |
### 2026-09-24-6 [FS-WASM-001 静态关系]

- 类型：新增
- 摘要：记录 FS-WASM-001 的静态证据、未知项与待执行回归。
- 备注：运行验收未完成，不将静态关系推断为交付结论。

**依赖影响台账**

| ID | 调用方/API → 能力/组件；关系与反向链 | 阶段；版本 / OS / arch / host / demand / required | 源码、声明、符号证据；source/artifact/receipt | 触发影响与缺陷分类 | 回归命令 / 用例（状态） | 所有者 / 修复位置 | 状态 |
|---|---|---|---|---|---|---|---|
| FS-WASM-001 | filesystem WASM snapshot → Emscripten/WASI imports 与 `@openfsn/ofsl-runtime` loader；反向消费者 host 为 TS/WASM SDK。 | `ts` target active；浏览器/同构 host 的本次 demand 与 required lane unknown；快照来源 commit `bbf49afb`，批准版本 unknown。 | `WebAssembly.Module.imports` 静态读得 `env.__syscall_openat/getdents64/readlinkat/fstat64/stat64/newfstatat/lstat64/mkdirat/unlinkat/rmdir/renameat` 与 `wasi_snapshot_preview1.fd_read/fd_write/fd_seek/fd_close`；同一快照 exports 有 filesystem ABI。`dist/sdk/modules/filesystem/wasm/filesystem.wasm` source/artifact/receipt digest 未核对；实际 loader import resolver 未核。 | 静态导入表证明 binary 对这些 host imports 有链接需求，不证明浏览器可实例化、宿主获得文件能力、或当前获批 route 有风险。分类：host import compatibility/security review candidate；实际缺陷 unknown。 | Gate 0 后核对 loader/import allowlist 与 browser、Node/WASI 的真实 host route；按 approved demand 测实例化、未支持 host 拒绝和不得回退任意宿主文件系统。未运行。 | WASM/SDK Runtime owner unknown；源码 `cmake/wasm.cmake`、`packages/ofsl-runtime/`、filesystem Generator/template。 | unknown |
### 2026-09-24-5 [FS-CABI-001 静态关系]

- 类型：新增
- 摘要：记录 FS-CABI-001 的静态证据、未知项与待执行回归。
- 备注：运行验收未完成，不将静态关系推断为交付结论。

**依赖影响台账**

| ID | 调用方/API → 能力/组件；关系与反向链 | 阶段；版本 / OS / arch / host / demand / required | 源码、声明、符号证据；source/artifact/receipt | 触发影响与缺陷分类 | 回归命令 / 用例（状态） | 所有者 / 修复位置 | 状态 |
|---|---|---|---|---|---|---|---|
| FS-CABI-001 | filesystem 公开 API → generated C ABI、Native link symbols、WASM exports；反向 consumers 包括 C/C++ SDK 与真实 package consumers。 | 当前 registry targets `ts/cpp_sdk` active；WASM/Native 为交付面；具体 ABI/package semver 与 host lane unknown。快照路径显示 Windows-x64 Native；WASM host unknown。 | DSL `filesystem.ofsl.ts:147-210` 声明符号；`cpp/c_api/ofsn_filesystem.h:24-57` 声明 C API；`dist/sdk/modules/filesystem/wasm/exports.cmake` 列出 exports；本地 Windows `.lib` 经现有 `llvm-nm` 与 `.dll` 经 `llvm-readobj --coff-exports` 可见 file/path/directory/context/alloc/free 符号；WASM binary export 表含对应 file/context/alloc/free。此快照最近记录于 `bbf49afb` (2026-09-23)，source/artifact digest/receipt 绑定 unknown。 | 旧布局/符号兼容、生成签名、C++ SDK 与 WASM exports 如变化会影响每个链接消费者。分类：confirmed snapshot symbols; current candidate binding unknown。 | Gate 0 后按 API 核对 header ↔ static/shared exports ↔ WASM exports ↔ SDK 调用签名，运行 fresh package consumer/readback 与 Native/WASM parity；未运行。 | C ABI/Generator owner unknown；权威输入为 filesystem DSL/IDL 与 Generator，禁止手改 generated output。 | confirmed |
### 2026-09-24-4 [FS-PROVIDER-001 静态关系]

- 类型：新增
- 摘要：记录 FS-PROVIDER-001 的静态证据、未知项与待执行回归。
- 备注：运行验收未完成，不将静态关系推断为交付结论。

**依赖影响台账**

| ID | 调用方/API → 能力/组件；关系与反向链 | 阶段；版本 / OS / arch / host / demand / required | 源码、声明、符号证据；source/artifact/receipt | 触发影响与缺陷分类 | 回归命令 / 用例（状态） | 所有者 / 修复位置 | 状态 |
|---|---|---|---|---|---|---|---|
| FS-PROVIDER-001 | filesystem Core → 本模块 Provider/宿主文件接口；未发现可由本轮证据确认的跨业务模块 Provider caller。`osfile://provider-smoke` 仅映射到经 `OFSL_FILESYSTEM_PROVIDER_ROOT` 指定且位于仓库 `temp/` 下的受控根。 | filesystem active；生产 host / OS / arch / demand / required 与 Provider package route unknown。 | `cpp/core/filesystem/filesystem_core.cpp:24-37,102-160` 定义 scheme/root 映射，`:213-263` 用于 open/read；Runtime/PAL Provider 所有权边界见 `SPEC-Runtime-PAL.md:305-313`。该实现源码证据不等同生产 Provider receipt。 | Provider resolve、授权根和真实消费者 route 可能影响真实文件 I/O；是否存在生产宿主接线 unknown。分类：confirmed controlled provider implementation; production-route status unknown。 | Gate 0 后在批准的隔离根验证允许/拒绝、路径替换与授权撤销，再按 required Host lane 做 Native/WASM consumer smoke；未运行。 | filesystem Provider/Runtime owner unknown；源码 `cpp/core/filesystem/`、`packages/ofsl-runtime/` 及后续获批 Provider route。 | unknown |
### 2026-09-24-3 [FS-GENERATOR-001 静态关系]

- 类型：新增
- 摘要：记录 FS-GENERATOR-001 的静态证据、未知项与待执行回归。
- 备注：运行验收未完成，不将静态关系推断为交付结论。

**依赖影响台账**

| ID | 调用方/API → 能力/组件；关系与反向链 | 阶段；版本 / OS / arch / host / demand / required | 源码、声明、符号证据；source/artifact/receipt | 触发影响与缺陷分类 | 回归命令 / 用例（状态） | 所有者 / 修复位置 | 状态 |
|---|---|---|---|---|---|---|---|
| FS-GENERATOR-001 | filesystem DSL/IDL → 共用 Compiler、Generator、SDK target registry/templates；反向链为所有使用相同 active `ts`/`cpp_sdk` targets 的模块。 | filesystem active，targets 为 `ts`/`cpp_sdk`；SDK registry 将二者标 active、`node/php/java/python` 标 frozen。各模块具体消费版次、OS/arch/host/demand/required unknown。 | `ofsl/registry/modules.json:100-115`；`ofsl/registry/sdk-targets.json:99-190`；`generator/templates/ts_sdk/package.json.ejs:8-23,67-69`；`scripts/sdk/build-consumer-manifest.mjs:47-90,184-211`。源树为当前 HEAD；受管生成物绑定与适用 receipt unknown。 | 生成器、C ABI/SDK template 或 registry 改动可能同时改变 active 模块输出；冻结 targets 仅保留兼容影响记录，不能借此恢复默认生成。分类：confirmed shared generation path。 | Gate 0 后跑对应 compiler/generator/schema/template focused checks；对真实 active consumers 做 artifact readback 和 SDK type/API 对齐；未运行。冻结 target 只在明确 compatibility demand 下单独验。 | Compiler/Generator 与模块 owner 的具体责任人 unknown；源码 `scripts/compiler/`、`scripts/generator/`、`generator/templates/`、`ofsl/registry/`。 | confirmed |
### 2026-09-24-2 [FS-RUNTIME-001 静态关系]

- 类型：新增
- 摘要：记录 FS-RUNTIME-001 的静态证据、未知项与待执行回归。
- 备注：运行验收未完成，不将静态关系推断为交付结论。

**依赖影响台账**

| ID | 调用方/API → 能力/组件；关系与反向链 | 阶段；版本 / OS / arch / host / demand / required | 源码、声明、符号证据；source/artifact/receipt | 触发影响与缺陷分类 | 回归命令 / 用例（状态） | 所有者 / 修复位置 | 状态 |
|---|---|---|---|---|---|---|---|
| FS-RUNTIME-001 | filesystem C API/Core → 共用 Runtime/context/allocator/status；Native shared target 编入 `ofsn_context.cpp`、`ofsn_runtime.cpp`，static/WASM target 链接 `ofsl_runtime`。反向影响范围为走相同 CMake helper 的模块目标，逐个实际 build lane 尚未盘清。 | filesystem active；其它模块 active/staged 分母按 registry 逐项复核。Gate 0 semver 和 OS/arch/host/demand/required unknown。 | `cmake/ofsl-native-module.cmake:157-159,216-248`；公共 context ABI `cpp/runtime/ofsn_context.h:1-53`；权限调用语义 `docs/architecture/SPEC-Runtime-PAL.md:124-149,205-220,234-249`。本地 FS `.lib` / `.wasm` 暴露 context、alloc/free 相关符号；artifact/source/receipt 绑定 unknown。 | 权限入口、borrow context、内存分配或状态映射变化会影响使用 shared Runtime 的模块与 SDK。分类：confirmed shared runtime/build dependency；运行影响待验证。 | Gate 0 后检查权限允许/拒绝、context 生命周期与多实例隔离、错误/allocator parity；修改共享层时按真实复用清单扩展 focused 回归。未运行。 | Runtime/PAL owner unknown；源码 `cpp/runtime/`、`packages/ofsl-runtime/`、Generator C ABI glue。 | confirmed |
### 2026-09-24-1 [A0 直接与组合关系]

- 类型：新增
- 摘要：建立 filesystem 直接/组合/共享依赖与反向消费者首版台账；静态依赖已证关系与 Gate 0/运行证据未知项分开记录。
- 涉及：Plan0004 §scope / §dependencyImpact；RFC-0025；本台账。
- 备注：以下所有回归均为计划项、未运行。A0 不接受 RFC、不实现产品能力，不改变或重算现有候选/receipt。

**依赖影响台账**

| ID | 调用方/API → 能力/组件；关系与反向链 | 阶段；版本 / OS / arch / host / demand / required | 源码、声明、符号证据；source/artifact/receipt | 触发影响与缺陷分类 | 回归命令 / 用例（状态） | 所有者 / 修复位置 | 状态 |
|---|---|---|---|---|---|---|---|
| FS-DIRECT-001 | OFSL 模块调用方与公开消费者 → filesystem `open/read/close/readFile/writeFile/exists`；实际跨模块调用方和反向调用链尚未确定。已确认的本仓消费者入口包括 filesystem Native/coverage C ABI harness；OFSC 6.3 的 required 调用集见 `FS-CONSUMER-001`。 | filesystem 在 `modules.json.activeProfiles` 中为 active；调用方阶段未知。计划版本、OS/arch/host/demand/required 均 unknown。 | 声明：`ofsl/registry/modules.json:4,100-115`；DSL：`ofsl/dsl/modules/filesystem/filesystem.ofsl.ts:135-229`；公开头：`cpp/c_api/ofsn_filesystem.h:24-57`；本地 Native 符号快照见 `dist/sdk/modules/filesystem/cpp/lib/windows-x64/ofsl_filesystem.lib`。source HEAD 为本记录基线；制品与 source 的 digest/receipt 绑定 unknown。 | 变更读/写、权限、生命周期或结果语义会影响真实调用方；未确认跨模块调用不是无依赖结论。分类：调用图待补；没有确认关联 BUG。 | 待获 Gate 0 后按实际调用方添加 focused Native/WASM 向量；文件分块读写、EOF/短读、授权与错误传播。命令按 Plan0004 §160-171 复核后选取；未运行。 | 具体调用模块 owner unknown；filesystem 权威源码 `ofsl/dsl/modules/filesystem/`、`cpp/core/filesystem/`。 | unknown |
| FS-COMPOSE-001 | filesystem `read/readFile` 返回 bytes → crypto `sha256(data)` 收 bytes；DSL 类型可组合，但实际 SDK/OFSC 调用点与值流未证实。反向链候选：调用端 → filesystem SDK/WASM → Uint8Array → crypto SDK/WASM → SHA-256 Core。 | filesystem、crypto 均在 activeProfiles；具体消费方阶段 unknown。版本及 OS/arch/host/demand/required 均 unknown。 | FS DSL `filesystem.ofsl.ts:166,198`；crypto DSL `crypto.ofsl.ts:140-154`；OFSL Architecture §crossModuleBan 与 SPEC-SDK §13.5.0A 限制跨单元只传值，不传 handle。真实调用链、输入归并和 route unknown；source/artifact/receipt 未绑定。 | 分块读若从每次前缀重读，组合摘要可能错误；当前只确认类型形状，未确认真实调用，也未将可能结果错误定为 BUG。分类：组合风险 / 复现待定。 | Gate 0 后仅对实际调用方用多块可区分文件比对增量结果与 one-shot；覆盖空输入、短读、失败传播与 Native/WASM parity。测试未运行。 | filesystem 与 crypto 责任 owner unknown；源码落点分别为 `cpp/core/filesystem/`、`cpp/core/crypto/`，不得在调用端复制算法。 | unknown |
| FS-OFSTD-001 | filesystem target → OFSTD Memory 的构建期值/ABI支持组合；CMake 把 Memory C API、Core 和 C++ SDK 源加入 filesystem Native 与 WASM。反向构建消费者同时列出 `collections`、`synchronization`、`execution`。尚未确认 filesystem 是否实际调用 Memory 公共方法，不能把构建合入说成 SDK 调用。 | OFSTD、filesystem 在 activeProfiles；反向三个模块的 OS/arch/host/demand/required 未由 Gate 0 冻结。版本均 unknown。 | `cmake/ofsl-native-module.cmake:104-116` 收集 `memory_c_api.cpp`、Memory Core sources、`Memory.cpp`；`:141-148` 与 `:208-215` 显式将该源组用于四模块。`ofsl/registry/modules.json:555-565` 的 OFSTD composition 不含 filesystem。source/artifact digest 与 per-lane receipt unknown。 | 修改 Memory bytes/ABI/SDK 或 shared emitter 时需回归 filesystem 及上述三个实际共用构建目标；单独 SDK value flow 仍 unknown。分类：confirmed shared build/source composition；public call relation unknown。 | Gate 0 后复用 Memory 与各消费者的 focused tests；四模块 Native/WASM build、bytes copy/compare/canonical input 以及交付 readback 按实际 lane 选择。未运行。 | OFSTD Memory / filesystem 源码 owner unknown；权威落点 `ofsl/dsl/modules/memory/`、`cpp/core/memory/`、`cmake/ofsl-native-module.cmake`。 | confirmed |
