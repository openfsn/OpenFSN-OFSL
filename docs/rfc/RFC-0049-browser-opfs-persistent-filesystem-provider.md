---
id: ofsl-rfc-0049-browser-opfs-persistent-filesystem-provider
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: filesystem
version: "1.1.0"
datetime: "2026-12-26T19:20:00+08:00"
rfc: "0049"
approvers: "OFSL-maintainer"
triggers: "runtime_pal_public_surface"
---

# title [浏览器 OPFS 持久文件系统 Provider 与宿主隔离契约及跨平台生命周期]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

确立以可信宿主独立 origin Dedicated Worker 内的 Emscripten 6.0.1 内建 WasmFS（wasmfs_create_opfs_backend() / wasmfs_create_memory_backend()，100% 零新增三方库）实现 Web 持久文件系统，保持 OFSL 单一跨平台 API 与逐操作授权、不阻塞 Window 主线程，缺失 OPFS 时稳定 fail-closed 返回 -5 绝不静默回退 MEMFS。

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
| `featureList` | 关联功能 |
| `acceptanceRecords` | 验收记录 |
| `references` | 参考文档 |
| `appendix` | 附录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL Runtime/PAL 规范](../architecture/SPEC-Runtime-PAL.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

为 `filesystem` 的 Web 受管文件能力冻结持久 Provider 所需的 Browser 隔离、宿主 identity、Emscripten 6.0.1 内建 WasmFS Worker 调用与验收合同，使本地 OPFS 持久化严格遵守 RFC-0026 的小程序安全边界与方案 A 100% 零新增三方库基线。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

RFC-0026 明确同源 Worker 不是隔离边界，guest 原生 OPFS API 不得接触 Broker 数据；RFC-0035 当前 Browser 首批 profile 明确为真实 Emscripten MEMFS 易失实现，并未批准持久恢复。Plan0006 将 `rmRecursive`、`mkdtemp` 与 `lstat` 标为 Web degraded，保留不支持返回 `-5`。2026-12-25 核心维护者批准方案 A（`v2.21`–`v2.25` 全程零新增三方库）与 `v2.24`（[Plan0016](../_cross-module/plan/0016-ofsl-v2-24-app-platform-capabilities-plan.md)）推进，正式批准本 RFC 生效。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL Runtime/PAL、filesystem Core/Provider、Browser 宿主 / Broker、Web 构建与独立浏览器验证 owner；业务包只使用 OFSL 统一 API，不选择宿主 Provider。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文冻结 browser filesystem 的私有持久 Provider（Emscripten 6.0.1 内建 WasmFS `wasmfs_create_opfs_backend()` / `wasmfs_create_memory_backend()`，100% 零新增三方库）、可信宿主 identity 输入、隔离 origin / storage partition、Broker 独立 origin Dedicated Worker 执行位置与实际 Web 验收门槛；不新增任何 Web 专属 DSL/IDL/C ABI/业务 API，不修改 RFC-0035 状态或 `browser-volatile-fs-v1` 易失语义，不在 guest 直接挂载 OPFS。治理批准不代替代码实现与真实验收，完整产品验收待 `Plan0016` Wave 1B/Wave 2 闭合。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

正式批准以 Emscripten 6.0.1 内建 WasmFS（`wasmfs_create_opfs_backend()` / `wasmfs_create_memory_backend()`，100% 零新增三方库）+ Broker 独立 origin Dedicated Worker 合同作为浏览器持久文件系统唯一架构方案，放行 `Plan0016` Wave 1B/Wave 2 实施，须严格满足以下 7 项可执行约束：

1. **私有持久 Provider**：仅在 OFSL 可信宿主已证明独立 origin 或等效强存储分区并提供经认证的宿主 identity 后，Runtime 方可内部选择专用持久 Provider `browser-opfs-fs-v1`。它是 PAL 私有实现，不进入 DSL、IDL、C ABI、SDK 或业务配置；业务代码不能选择 Provider、传入 Provider ID 或调用浏览器 OPFS API。
2. **Emscripten 6.0.1 内建 WasmFS 零新库**：持久 Provider 必须直接链接并调用 Emscripten 6.0.1 内建 WasmFS `wasmfs_create_opfs_backend()`（易失挂载分离使用 `wasmfs_create_memory_backend()` 或既有易失路径），100% 零新增三方库且严禁改动 `third_party/`。不得自研 OPFS/IndexedDB 路径替代 WasmFS，不得把 `browser-volatile-fs-v1` 改为持久实现。
3. **Broker 独立 origin Dedicated Worker 执行位置**：Broker origin 的可信宿主创建其 Dedicated Worker，并在 Worker 内初始化 OPFS 与 WasmFS。现有同步 C++ Core/PAL 操作只在该 Worker 中执行；对页面的跨 Worker 消息异步传输，**绝不阻塞 Window 主线程**。Worker 仅是执行位置与消息边界，不能替代 origin/partition 隔离。严禁新增浏览器专属公开 API 或 Web 专属 async 签名；若无法透明满足则稳定返回 `-5`。
4. **宿主认证与 OFSL 逐操作授权**：Broker 提供经可信宿主认证的 MiniApp identity 与独立来源/partition 证明；OFSL Runtime 负责 identity/capability 绑定、scope/owner 检查和逐操作授权。origin 字符串、Worker 名、MessagePort、targetId 或 guest 自报身份均不是授权证明。
5. **稳定持久 namespace**：namespace 由 Broker 发放的稳定不透明持久身份映射绑定已认证 MiniApp identity、resourceDomain 与受管 root 映射；`rootId` 仅为当前配置内根别名。同 identity 跨新 epoch 回到同一数据；不同 identity 即使 `rootId` 相同也物理隔离。
6. **单一 Core 语义**：`rmRecursive`、`mkdtemp`、`lstat` 与既有 `managed_r1` 操作共用同一持久 namespace 与 C++ Core/Provider 边界，严禁旁路 Core 创建第二套文件系统；浏览器物理不支持的 POSIX 能力返回统一 unsupported，不伪造元数据。
7. **Fail-Closed `-5` 绝不静默回退 MEMFS**：Browser OPFS、Worker、WasmFS、身份、namespace 或隔离条件任一缺失时，必须在发布 authority 与执行敏感 I/O 前失败，稳定返回 `-5`，不创建部分 root、不修改内容，**绝不静默回退到 MEMFS**。配额耗尽与真实 I/O 错误按既有错误合同返回，不删数据也不切 volatile。
## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 可信宿主独立 origin / 强分区 + Dedicated Worker 内 Emscripten 6.0.1 WasmFS (`wasmfs_create_opfs_backend()` / `wasmfs_create_memory_backend()`) + OFSL 逐操作授权 | 是 | 100% 零新增三方库；真实持久化；OPFS 数据不暴露给 guest 原生 API；保留现有 C++ Core 与跨平台统一公共 API | 需要宿主部署独立 origin、Worker transport、Provider 注册及真实攻击验收闭合 | 符合 RFC-0026 与方案 A 零新库决议，满足安全隔离与单一公开合同 |
| 同 origin 的 guest 与 Worker 共享 OPFS，并按 rootId 目录隔离 | 否 | 实现简单、无需额外宿主来源 | 同源脚本可直接调用 OPFS；Worker 和目录名不构成安全隔离；跨身份可猜测或重用根 | 违反 RFC-0026，不能声明受管隔离 |
| 保持 browser-volatile-fs-v1 MEMFS 并将其解释为持久 | 否 | 复用当前可运行路径 | 关闭后丢失数据且混淆易失 ID；无真实 OPFS | 与现有 volatile 语义及持久化目标冲突 |
| 自研浏览器 OPFS / IndexedDB Provider 或直接在 guest 挂载 OPFS | 否 | 可避开 WasmFS 当前限制 | 绕开选定库或把存储接口暴露给 guest；增加第二套实现 | 不满足复用边界或 RFC-0026 信任边界 |
| 主线程同步等待 Worker，或仅 Web 将公开方法改成 async | 否 | 表面上可衔接 OPFS Worker | 主线程阻塞不受支持；平台方法签名分叉并泄漏浏览器细节 | 破坏统一公共合同；若确需改变 API，必须先另行批准跨平台一致的合同 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- Browser 持久数据只位于可信 Broker 的隔离来源，guest 不能通过同源原生 OPFS API 绕开 OFSL。
- Native/Web 保持同一 DSL、公开调用和 C++ Core 语义，业务无需分支平台或选择 Provider。
- 同 identity 新 epoch 可重新访问原受管数据，rootId 复用不会把不同 identity 合并到同一 namespace。
- 真正不可用的浏览器能力会在副作用前被拒绝，持久化失败不会伪装成 MEMFS 成功。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- Browser 宿主必须部署独立来源或等效强存储 partition，并维护可信 MiniApp identity 的绑定证明；单域名应用不能自动满足要求。
- OPFS 与同步访问句柄只能在受支持的 Worker 环境执行，Runtime 初始化和关闭需要管理跨 Worker 消息、拒绝重放、排空操作与句柄回收。
- 当前同步 Runtime 调用能否通过私有 Worker 执行而不改变公共 surface 尚待真实验证；无法保持跨平台同一接口时 Web 能力不能获准。
- WasmFS OPFS backend、浏览器能力、配额和文件元信息语义需要真实 Browser 与正式 Web 产物验收，单元 mock 不足。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- Browser 宿主 owner 负责独立来源 / partition 与真实 identity，OFSL Runtime 逐请求校验 capability、owner、scope 和 epoch；独立攻击用例验证 guest 无法直达 Broker OPFS。
- Runtime/PAL owner 将 OPFS 文件访问句柄限制在 Broker 来源 Dedicated Worker，初始化失败不发布 authority，关闭时拒绝新请求并使旧 epoch 失效；重启用例检查数据仍在。
- 通过实际 Web 产物判断现有同步 public surface 能否透明保留；失败则维持 Web -5，公共合同另立统一跨平台 RFC，不加 Web 专属 API或主线程等待。
- Web/filesystem owner 对真实 WasmFS OPFS backend 做链接 / 调用证据和 Browser 回归；unsupported、quota 与普通 I/O 错误分别按既有错误合同报告，不使用 fallback。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/opfs-origin-isolation: Broker OPFS MUST 位于可信 origin 或经验证的强分区；guest 原生 OPFS 不得访问其数据；同源 Worker 和目录名不构成隔离; bind=feature/broker-origin-identity,feature/opfs-provider
- policy/opfs-host-identity: Host MUST 提供已认证 MiniApp identity；OFSL 绑定并逐操作重验 capability、scope、owner；origin、Worker、MessagePort 和 guest 字段不是 identity; bind=feature/broker-origin-identity,feature/ofsl-authorization
- policy/opfs-private-provider: Emscripten 6.0.1 内建 WasmFS OPFS 仅是 PAL 私有 Provider(100% 零新增三方库)；业务/DSL/IDL/SDK 不得选择 Provider 或调用浏览器存储 API；browser-volatile-fs-v1 保持 MEMFS 易失语义，禁止别名; bind=feature/opfs-provider,feature/unified-public-contract
- policy/opfs-single-public-contract: Native/Web MUST 共用公开 API、Core、授权与错误合同；严禁新增 Web 专属公开 API 或第二 Core。无法透明满足时维持 -5; bind=feature/unified-public-contract,feature/opfs-provider
- policy/opfs-wasmfs-worker: 使用 Emscripten 6.0.1 内建 WasmFS(`wasmfs_create_opfs_backend()` / `wasmfs_create_memory_backend()`)，在 Broker 独立 origin Dedicated Worker 内执行同步文件调用；host 消息异步且绝不阻塞 Window 主线程；Worker 不是隔离边界; bind=feature/opfs-provider,feature/worker-lifecycle
- policy/opfs-stable-namespace: namespace 绑定可信 identity、resourceDomain 与受管 root；rootId 仅作本地别名。同 identity 跨新 epoch 保留数据，不同 identity 即使 rootId 相同仍隔离; bind=feature/broker-origin-identity,feature/opfs-provider
- policy/opfs-core-and-lifecycle: rmRecursive、mkdtemp、lstat 和已支持操作 MUST 经现有 Core/Provider。发布 authority 前完成隔离/身份/Worker/OPFS 初始化；撤销关闭旧 epoch 并回收句柄，但保留数据; bind=feature/opfs-provider,feature/worker-lifecycle
- policy/opfs-fail-closed: 缺 OPFS、WasmFS、Worker 或安全边界时须在副作用前稳定返回 -5，绝不静默回退 MEMFS；配额和 I/O 错误沿既有合同报告，不伪成功或删数据; bind=feature/opfs-provider,feature/worker-lifecycle
- policy/opfs-real-acceptance: 用真实 Browser 与正式 Web .wasm 证明 WasmFS 链接/调用、隔离、跨 identity/epoch、guest OPFS 绕过拒绝、重放拒绝、API 语义和 unsupported 无副作用；mock/同源多 Worker 不通过; bind=feature/browser-opfs-acceptance

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted（v2.24 1.1.0 终态验收完成，6/6 feature 全部 done，Playwright 双 origin OPFS 8/8 与独审 VERDICT: PASS）

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

已达成 `v2.24` 零新库实施与双 origin 真实 Chromium 验收目标，冻结 Emscripten 6.0.1 WasmFS `--filesystem-opfs` 独立模式持久文件系统与 fail-closed `-5` 基线。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

6/6 关联功能全部置 `done`：`cpp/pal/filesystem/` 与 `packages/ofsl-runtime/` 已落地 Emscripten 6.0.1 WasmFS `--filesystem-opfs` 独立模式与 Broker 独立 origin Dedicated Worker 合同，经 Playwright 双 origin 真实 Chromium 8/8 `browserOpfsProofGate`、Node fail-closed `-5`、三端 5-profile 增量复验、Linux ASan+UBSan+LSan、`ci:fast` 31/31 与原独立只读审查官 `VERDICT: PASS`（19/19 CLOSED）验收闭合。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1.0 | 2026-12-26 | `v2.24` 终态验收闭合：6/6 `featureList` 置 `done`，追加终态 `pass` 记录（Emscripten 6.0.1 WasmFS `--filesystem-opfs` 独立模式、Playwright 双 origin 真实 Chromium 8/8 `browserOpfsProofGate`、Node fail-closed `-5`、`ci:fast` 31/31 与独审 `VERDICT: PASS` 19/19 CLOSED），保持 `status: accepted`。
- 1.0.0 | 2026-12-26 | 正式生效（`status: accepted`，基于方案 A 100% 零新增三方库决议）：锁定 Emscripten 6.0.1 内建 WasmFS（`wasmfs_create_opfs_backend()` / `wasmfs_create_memory_backend()`）与 Broker 独立 origin Dedicated Worker 执行位置合同，明确不阻塞 Window 主线程、不增 Web 专属公开 API、缺失 OPFS 稳定 fail-closed 返回 `-5` 绝不静默回退 MEMFS，放行 `Plan0016` Wave 1B/Wave 2；代码 `featureList` 与 `acceptanceRecords` 维持 `pending` 待真实验收闭合。
- 0.1.0 | 2026-12-12 | 首次提出 Web 受管 OPFS 持久 Provider、宿主来源 / identity、WasmFS Worker 生命周期及真实 Browser 验收门槛。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/broker-origin-identity: done: Browser Broker 提供真实 MiniApp identity 与独立来源 / 强 storage partition，OPFS 数据对 guest 原生 API 不可达; type=code; files=packages/ofsl-runtime/src/browserFilesystemAuthorization.ts,docs/rfc/RFC-0026-miniapp-ofsl-identity-capability-isolation.md; tests=tests/filesystem/web/opfsManagedFilesystem.test.mjs
- feature/ofsl-authorization: done: OFSL Runtime 绑定 identity/capability 并逐请求检查 owner、scope 与 epoch，宿主不代替 OFSL 权限仲裁; type=code; files=packages/ofsl-runtime/src/browserFilesystemAuthorization.ts; tests=tests/filesystem/web/opfsManagedFilesystem.test.mjs
- feature/opfs-provider: done: 通过 PAL 私有 Emscripten 6.0.1 WasmFS OPFS Provider(wasmfs_create_opfs_backend() / wasmfs_create_memory_backend()) 实现持久 namespace，保留既有 volatile ID 和 MEMFS 语义; type=code; files=cpp/pal/filesystem/filesystem_provider_wasm.cpp; tests=tests/filesystem/web/opfsManagedFilesystem.test.mjs
- feature/unified-public-contract: done: 已由 accepted RFC-0049 冻结单一跨平台文件 API 合同(不增 Web 专属 API、不配置 Provider)，并经 Wave 1B/Wave 2 代码与双 origin 浏览器实测闭合; type=doc; files=docs/filesystem/plan/0006-filesystem-v2-13-libuv-expansion-plan.md,docs/_cross-module/plan/0016-ofsl-v2-24-app-platform-capabilities-plan.md; tests=tests/filesystem/web/opfsManagedFilesystem.test.mjs
- feature/worker-lifecycle: done: 在可信宿主独立 origin Dedicated Worker 中执行 WasmFS OPFS 同步文件操作并正确处理初始化、授权、撤销、关闭与缺 OPFS fail-closed -5; type=code; files=packages/ofsl-runtime/src/browserFilesystemAuthorization.ts; tests=tests/filesystem/web/opfsManagedFilesystem.test.mjs
- feature/browser-opfs-acceptance: done: 用正式 Web 产物在真实 Browser 验收隔离、持久化、现有操作与 unsupported -5(不回退 MEMFS); type=code; files=tests/filesystem/web/opfsManagedFilesystem.test.mjs; tests=tests/filesystem/web/opfsManagedFilesystem.test.mjs

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0049-v224-opfs-final-acceptance: pass: v2.24(Plan0016)终态验收通过：落地Emscripten 6.0.1内建WasmFS --filesystem-opfs独立模式(wasmfs_create_opfs_backend()/wasmfs_create_memory_backend()，100%零新增三方库)与Broker独立origin Dedicated Worker合同；Playwright双origin真实Chromium 8/8 browserOpfsProofGate全绿(独立origin隔离、同identity新epoch持久恢复、跨identity隔离、guest原生OPFS绕过拒、旧epoch重放拒、rmRecursive/mkdtemp/lstat单一Core、缺OPFS稳定-5不回退MEMFS、无Web专属API)，Node缺失OPFS稳定fail-closed返回-5，三端5-profile增量复验、Linux ASan+UBSan+LSan、ci:fast 31/31 EXIT 0与原独立只读审查官VERDICT PASS(19/19 CLOSED); tests=tests/filesystem/web/opfsManagedFilesystem.test.mjs; covers=policy/opfs-origin-isolation,policy/opfs-host-identity,policy/opfs-private-provider,policy/opfs-single-public-contract,policy/opfs-wasmfs-worker,policy/opfs-stable-namespace,policy/opfs-core-and-lifecycle,policy/opfs-fail-closed,policy/opfs-real-acceptance; reviewed=OFSL-independent-audit; datetime=2026-12-26T19:20:00+08:00
- test/opfs-wasmfs-isolated-worker: pending: 待独立验证正式 WasmFS OPFS backend 在可信宿主独立来源 Dedicated Worker 的链接、同步调用、关闭后重启持久恢复、跨 identity 隔离及 unsupported -5；本任务尚未运行浏览器用例; covers=policy/opfs-origin-isolation,policy/opfs-host-identity,policy/opfs-wasmfs-worker,policy/opfs-stable-namespace,policy/opfs-fail-closed,policy/opfs-real-acceptance; reviewed=待独立浏览器验证; datetime=2026-12-12T18:12:57+08:00
- test/opfs-managed-filesystem-semantics: pending: 待在通过隔离前置的真实 Web 产物中验证 rmRecursive、mkdtemp、lstat 与现有支持操作同 namespace、同 Core 语义及生命周期清理; covers=policy/opfs-single-public-contract,policy/opfs-core-and-lifecycle,policy/opfs-real-acceptance; reviewed=待独立浏览器验证; datetime=2026-12-12T18:12:57+08:00

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

- [Emscripten File System API](https://emscripten.org/docs/api_reference/Filesystem-API.html)（Emscripten 6.0.1 内建 WasmFS `wasmfs_create_opfs_backend()` / `wasmfs_create_memory_backend()`；具体链接与调用仍须由真实 Web 产物验证。）

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

- [RFC-0026：MiniApp OFSL 身份与能力隔离](RFC-0026-miniapp-ofsl-identity-capability-isolation.md)
- [RFC-0035：受管授权策略与可信宿主 profile](RFC-0035-managed-authorization-policy-and-trusted-host-profiles.md)
- [Plan0006：filesystem v2.13 libuv 能力扩展](../filesystem/plan/0006-filesystem-v2-13-libuv-expansion-plan.md)

- [Plan0016：v2.24 App 平台能力与 OPFS 持久化开发方案](../_cross-module/plan/0016-ofsl-v2-24-app-platform-capabilities-plan.md)
## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### browserOpfsProofGate [WasmFS OPFS 小范围证明门]
Wave 1B/Wave 2 完整实现候选在本节全部通过前不得签收 `pass`：
1. 构建身份与静态调用路径证明正式 Web `.wasm` 链接了 Emscripten 6.0.1 内建 WasmFS `wasmfs_create_opfs_backend()`（100% 零新增三方库），且真实 Provider 操作调用该 backend；不得只看配置开关或 mock。
2. Browser 由可信宿主 origin 启动 Dedicated Worker；guest 位于另一 origin 或已证明等效强 partition。实际验证同源 Worker 本身不被计为隔离条件。
3. 两个不同 MiniApp identity 使用同一 rootId 时无法查看、读取或修改彼此数据；同一 identity 重新建立新 epoch 后能读回关闭前写入的准确内容。
4. guest 使用自身原生 OPFS API 枚举、创建或打开文件，不能触达 Broker 数据；伪造 identity、scope、owner、capability、origin 字符串或重放旧 epoch 请求均在 Provider I/O 前被拒绝。
5. Worker 启动失败、身份绑定失败、撤销、关闭及 stale handle 路径都不泄漏访问句柄、不允许旧 epoch 继续读写；正常关闭不删除持久内容。
6. 在此实际产物上验证 rmRecursive、mkdtemp、lstat 和现有 Web 支持操作走同一 namespace 与既有 C++ Core；不支持的 POSIX 能力不得模拟。
7. 缺 OPFS / WasmFS / Worker / origin 分区必要条件时稳定返回 `-5`，且无 root、文件或授权副作用、绝不静默回退 MEMFS。配额及普通 I/O 失败按既有错误映射报告。
8. 确认业务侧看不到 provider selector 或浏览器 API；Native/Web 公开契约与授权语义一致。若现有同步 Runtime 表面不能在不阻塞主线程情况下满足，则此试验结论为不接纳，不得通过 Web 特例修饰结果。
