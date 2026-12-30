---
id: ofsl-architecture-spec-runtime-pal-provider-teardown
type: doc.spec
protocol: aiep@1.0
template: SpecV1
status: active
module: docs
version: "1.1"
datetime: "2026-12-21T12:30:00+08:00"
---

# title [SPEC-Runtime-PAL：PAL 边界、Provider 契约、Teardown 与 v2 边界规范]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

无损承载 SPEC-Runtime-PAL.md §12–§15 的 PAL 接口边界、Provider 契约与 server placement、纯计算实例关闭、初始化关闭顺序与 v2/authority 边界细则。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 本规格的系统介绍、目标读者和地位 |
| `scope` | 本规格涵盖与不涵盖的内容边界 |
| `requirements` | 展开主题章节速查索引 |
| `principles` | 无损迁入的详细规范条款与规则细表 |
| `structuredRules` | 可审计的约束规则 |
| `featureList` | 本规格覆盖的可追踪规范条目 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前状态和迁移说明 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[SPEC-Runtime-PAL.md](../SPEC-Runtime-PAL.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本规格是 `SPEC-Runtime-PAL.md` 的二级展开子文档，集中承载 §12（PAL 风险缓解与接口边界）、§12.1.1（OFSL-owned Provider 契约、network Native 栈与 server placement）、纯计算实例关闭（`RFC-0032`）、§12.2（初始化/关闭顺序）、§13（验收清单）、§14（v2 Runtime allocator/logger 边界）与 §15（RFC-0031 可信资源 Runtime 边界）。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

为使 `SPEC-Runtime-PAL.md` 保持在 28 KB 以下且消除 `>2000 码点` 预警，在 v2.20 G1 Wave 0-B0 纯结构预拆中将 §12–§15 展开细则无损迁入本子文档；所有 PAL 边界、server placement 批准结论与 RFC-0031/0032 合同表述保持原状。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL Runtime / PAL 工程师、network/filesystem 模块开发者、AI 协作代理与安全/架构审查者。先读 `SPEC-Runtime-PAL.md` 总纲，涉及 PAL 接口、Provider 栈、server placement、WASM teardown 或 v2/authority 边界时查阅本文。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 `SPEC-Runtime-PAL.md` §12–§15 完整展开规范；Context C ABI、index 0 传参位置与 §7–§11 见同目录 `context-c-abi-and-lifecycle.md`。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

| 范围 | 对应章节 | 内容边界 |
|---|---|---|
| PAL 风险与接口边界 | §12, §12.1 | 权限检查模板绑定、PAL 错误映射禁泄露原始 OS 码、test double 门禁与内部入口表 |
| Provider 契约与 Placement | §12.1.1 | OFSL-owned Provider MUST/MUST NOT、libuv/libcurl/CivetWeb/Mbed TLS 栈、`local|gateway|auto` placement |
| 实例关闭与启停顺序 | teardown, §12.2, §13 | `OfslWasmModule.teardown()`、`ownerCleanup`、初始化/关闭五步顺序与验收清单 |
| v2 Runtime 与 Authority | §14–§15 | v2 allocator quartet、logger 两层 ABI 与 RFC-0031 `ofsn_authority.h` 边界 |

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

| § | 展开主题 | 对应 `principles` 子节 |
|---|---|---|
| 12–12.1 | PAL 风险缓解与内部接口边界 | `s12PalRisksAndBoundary` |
| 12.1.1a | OFSL-owned Provider 契约与 network Native 栈 | `s1211ProviderAndStack` |
| 12.1.1b | `@openfsn/ofsl-network-server` placement 规则 | `s1211ServerPlacement` |
| teardown / 12.2 / 13 | 纯计算实例关闭、初始化关闭顺序与验收清单 | `s122TeardownOrderChecklist` |
| 14–15 | v2 Runtime allocator/logger 与 RFC-0031 Authority | `s14To15V2AndAuthority` |

## principles [规范细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### s12PalRisksAndBoundary [12–12.1 Runtime/PAL 风险缓解与接口边界]

**12. Runtime / PAL 风险与缓解**

| 风险 | 缓解 |
|---|---|
| 权限检查散落到 Core | C API glue 模板必须由 `READS_FIELDS` 声明读取 `attributes.requires` |
| PAL 错误码不一致 | PAL 返回必须映射到既有全局码或所属 DSL 声明的模块规范化错误；filesystem 保留真实失败操作与原因，安全拒绝不冒充 OS 失败；不得泄露原始 `errno` / `GetLastError` / `NTSTATUS`、路径或句柄 |
| 测试替身进入 release | `OFSL_TEST_PAL=1` 或等效编译标记只允许测试构建；release gate 必须阻断 |

**12.1 PAL 接口边界**

| PAL 能力 | 内部入口 | 对外暴露规则 |
|---|---|---|
| 随机数 | `pal_random_bytes` | 只通过 `ofsn_random_bytes` 暴露 |
| UTF-8 / UTF-16W 路径转换 | `pal_path_*` | 不暴露 `wchar_t*` 到 C API |
| 文件 / socket / env | `pal_file_*` / `pal_socket_*` / `pal_env_*` | 只能被 `storage` / `network` / `platform` Core 通过契约能力间接使用；宿主差异由 OFSL-owned Provider 实现 |
| 时间 / 线程 | `pal_clock_*` / `pal_thread_*` | 不构成 IDL 类型 |

### s1211ProviderAndStack [12.1.1 Provider 契约与 network Native 栈]

| 维度 | MUST | MUST NOT |
|---|---|---|
| 所有权 | Provider 由 OFSL 实现、测试、打包并随 SDK / Runtime / Native 资产交付 | 要求消费者提供底层 adapter |
| 注册 | Runtime 在模块 create 前完成注册；Native 由构建 / 链接确定，Web 可注入受控 Direct / Bridge / Gateway Provider | 模块运行中无序替换持有资源的 Provider |
| 解析 | `auto` 解析顺序必须由 RFC / SPEC 固定并可执行测试 | 根据异常文本、重试次数或环境猜测意图 |
| 能力 | 暴露 provider mode、capability 和结构化 unavailable / unsupported 诊断 | 泄露 OS handle、errno、Gateway token 或跨 wasm 指针 |
| 语义 | Provider 只实现宿主 I/O 与桥接，Core 保持统一状态 / 生命周期 / 错误语义 | 在 Provider 内形成第二套业务状态机或网络业务协议 |
| Web Gateway | 标准 Web 可使用 WebTransport / WebSocket 代理；Gateway 独立鉴权和 default-deny policy | 把代理描述为浏览器本地 raw socket |

`network` Native Provider 的冻结实现栈如下。第三方库只在 Provider 内部可见，不进入 `.ofsl.ts`、IDL 或 SDK 公共类型：

| 库 | Provider 职责 | 边界 |
|---|---|---|
| libuv | TCP、UDP、DNS、event loop 与异步资源生命周期 | 不承载 HTTP / WebSocket 协议语义 |
| libcurl | HTTP(S)、WebSocket client、transfer | 不提供本地 listener |
| CivetWeb | `@openfsn/ofsl-network-server` 的 `local` HTTP(S) / WebSocket server Provider | 不进入核心 `@openfsn/ofsl-network` SDK，也不实现 `gateway` placement |
| Mbed TLS | network Provider 私有 TLS / 证书能力 | 不新增 `network -> crypto` 模块依赖，不对当前 `crypto` 后端作断言 |

Provider 实现 MAY 在同一能力族内共享 event loop、线程、连接池等内部设施，但 MUST 按 `binaryUnit` 维持独立原生/WASM 资源所有权隔离（同 `binaryUnit` 内按合约受控共享，跨 `binaryUnit` 禁止共享或转移 SDK 可见 resource handle）。不同宿主可使用不同 I/O Provider；所有 Provider 必须服从同一 Core 状态、生命周期、错误与权限语义，不能形成第二套 Core。

### s1211ServerPlacement [12.1.1 Server Placement 路由与诊断规则]

`@openfsn/ofsl-network-server` 的 `placement` 必填、可为 `null`；2026-10-21 用户批准保留 `null=auto` 兼容语义，缺字段/`undefined` 不等于 `null`。`local` 仅本地，Standard Web 返回 unsupported，禁止远端 fallback；`gateway` 仅已配置且获授权的 Gateway。目标 `auto` 顺序仍为合法可用 local → 已配置且获授权 gateway → fail-fast，不由异常触发切换。当前 Native 的 null/auto/local 仅本地、gateway unsupported；Browser 的 null/auto/gateway 仅走已配置 WebSocketGateway，Host Bridge/完整顺序未实现。须有有效 Context，Gateway 独立鉴权且 default-deny；endpoint/token 不替代授权、部署或隔离验收。成功结果与诊断 MUST 暴露 `requestedPlacement`、`actualPlacement`、`provider`、`endpoint`；null的requested归一Auto；已批准只读route四键快照，未知为null，listener未建立不报实际placement/provider/endpoint，Runtime转换保留且不提前解析未授权请求；详见 network spec 0007。本批准不接受 RFC-0031/0033/0034。

### s122TeardownOrderChecklist [纯计算实例关闭、启停顺序与验收清单]

**纯计算实例关闭**

[已批准 RFC-0032](../../rfc/RFC-0032-wasm-instance-pure-resource-teardown.md) 定义 `OfslWasmModule.teardown(): Promise<void>`：实例 active→closing→closed，拒绝新业务、等待已准入整段操作及回调完成，再调用唯一 Core 的纯计算 cleanup。相同缓存实例的调用者一同失效，独立 instance 互不影响；重复关闭幂等，异常后仍 closed。不销毁借入 Context、不隐式 close/flush/commit。DSL lifecycle 的可选 `ownerCleanup` 必须显式引用本 unit 的同步、空参、void、`requires=[]`、`native_runtime_abi` 函数，符号固定 `ofsn_<unit>_owner_cleanup`；由单次 Verify 校验并正式生成，不保存 JS 历史 handle 清单。此合同不批准 RFC-0031 的文件可信授权。

**12.2 初始化 / 关闭顺序**

| 顺序 | 初始化 | 关闭 |
|---|---|---|
| 1 | Runtime allocator | 模块实例全部销毁后关闭 |
| 2 | Log sink / status registry | 最后释放，保证 shutdown 期间可诊断 |
| 3 | PAL provider | 在模块 create 前准备好 |
| 4 | Module handle / resource | caller 按 lifecycle 销毁 |
| 5 | Context handle | caller 在不再调用模块后销毁 |

**13. 验收清单**

- [ ] `cpp/runtime/ofsn_context.h` 被 `ofsn_runtime.h` 索引。
- [ ] `ofsl/registry/errors.json` 记录 `OFSN_ERR_PERMISSION_DENIED` 的 RFC 状态。
- [ ] Generator 模板在 `requires` 非空时仅在参数 index 0 插入保留名 `const ofsn_context_t* context`，保持其他参数顺序不变并对同名业务参数 fail-fast。
- [ ] C API glue 在 C++ Core 前执行权限检查。
- [ ] 当前 active SDK target（`ts`、`cpp_sdk`）有一致 context 绑定模型；显式 frozen compatibility target 复用同一模型且不进入默认门禁。
- [ ] PAL test double 只在测试构建启用，release gate 可阻断。

### s14To15V2AndAuthority [14–15 v2 Runtime 边界与 RFC-0031 可信资源]

**14. v2 accepted Runtime allocator 与 logger 边界**

v1 Runtime ABI 继续以 `ofsn_alloc/ofsn_free` 为准；`ofsn_alloc.h` 暴露 `ofsn_malloc/calloc/realloc/free` v2 四件套（删 `ofsn_alloc` alias、禁混用、TS/JS 不暴露 allocator）。`@openfsn/ofsl-runtime` 按 `binaryUnit` 缓存单实例（`wasmAssetIdentity` 校验同 `binaryUnit` 多单元共源），同 `binaryUnit` 内共享 `MemoryArena` 与 `ofsn_security_limits.h` 派生配额；指针/句柄严禁跨 `binaryUnit` 或跨 CRT 传递（`RFC-0055`）。

Runtime 日志只有 `ofsn_log_set_sink` / `ofsn_log_emit` 这一层 `native_runtime_abi`。portable `Logger.write(LogRecord)` 由模块/SDK 以 `ofsn_log_write` 表达，再将完整 canonical、已脱敏的 record JSON 交给 `ofsn_log_emit`；Runtime/PAL 不新增第二结构化 sink ABI，logger Core 不建立 sink registry，context 不得被丢弃。

**15. RFC-0031 可信资源 Runtime**

共享头清单和聚合头增补 `cpp/runtime/ofsn_authority.h`；十个符号、Token32、创建型 probe 和完整生命周期 MUST 采用 accepted RFC-0031 附录，沿唯一 Native/WASM Runtime，不新增业务模块或授权 registry。

旧 JSON/Context 指针 ABI 保留且不提升信任。可信 Context 以 owner 显式累计预算限内存并防 owner 有效期内地址复用；ticket 只 pin 状态，commit/revoke/shutdown 同 fence、发布前不释放仲裁。cleanup 不敏感提交。生产缺 protected bootstrap 时 -5、不发布 out；私有夹具不证明认证/隔离，缺 non-OK 零提交原语的 mutation 在副作用前拒绝。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/runtime-pal-boundary-detail: PAL 能力只经指定 runtime 入口、禁 wchar_t*、错误映射到 ofsn_status_t 且禁泄露原始 OS 错误，test double 禁进 release，启停严格按五步顺序; bind=feature/runtime-pal-boundary
- policy/runtime-provider-and-placement: OFSL-owned Provider 随 SDK/Runtime 交付并保持唯一 Core 语义，network Native 栈限 libuv/libcurl/CivetWeb/Mbed TLS 且不进契约，server placement 暴露 requested/actual/provider/endpoint; bind=feature/runtime-provider-detail
- policy/runtime-teardown-v2-authority: WASM 纯计算 teardown 按 active->closing->closed 与 ownerCleanup 固定执行，v2 allocator 仅保留 quartet 且 logger 维持两层唯一 ABI，authority 沿唯一 Runtime; bind=feature/runtime-teardown-v2

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/runtime-pal-boundary: done: 无损承载 SPEC-Runtime-PAL §12–§12.2 与 §13 PAL 边界、启停顺序与验收清单; type=doc; files=docs/architecture/spec-runtime-pal/pal-provider-and-teardown.md; tests=docs/architecture/spec-runtime-pal/pal-provider-and-teardown.md
- feature/runtime-provider-detail: done: 无损承载 SPEC-Runtime-PAL §12.1.1 Provider 契约、Native 栈与 server placement 规则; type=doc; files=docs/architecture/spec-runtime-pal/pal-provider-and-teardown.md; tests=docs/architecture/spec-runtime-pal/pal-provider-and-teardown.md
- feature/runtime-teardown-v2: done: 无损承载 SPEC-Runtime-PAL RFC-0032 teardown、§14 v2 Runtime 边界与 §15 authority 规则; type=doc; files=docs/architecture/spec-runtime-pal/pal-provider-and-teardown.md; tests=docs/architecture/spec-runtime-pal/pal-provider-and-teardown.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/spec-runtime-pal-provider-split: pass: 从 SPEC-Runtime-PAL.md 纯结构无损迁移 §12–§15 至 SpecV1 子文档，自由子节均低于 2000 码点且既有语义零变更; covers=policy/runtime-pal-boundary-detail,policy/runtime-provider-and-placement,policy/runtime-teardown-v2-authority; reviewed=OFSL-doc-engineer; datetime=2026-12-21T03:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active；已完成从 `SPEC-Runtime-PAL.md` §12–§15 的纯结构拆分。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

与 `SPEC-Runtime-PAL.md` 总纲协同作为 PAL 边界、Provider 契约、teardown 与 v2/authority 展开规范。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成 §12–§15 无损迁移与 `SpecV1` P/F/T 绑定，语义与父文档原文完全一致。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1 | 2026-12-21 | 生效落地 `RFC-0055`：明确 `ofsl-runtime` 按 `binaryUnit` 单实例缓存、`wasmAssetIdentity`、同 `binaryUnit` 共享 `MemoryArena` 及 `ofsn_security_limits.h` 边界。
- 1.0 | 2026-12-21 | 从 `SPEC-Runtime-PAL.md` 纯结构拆分创建本 `SpecV1` 子文档，无损承载 §12–§15 细则。
