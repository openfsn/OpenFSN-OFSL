---
id: ofsl-filesystem-plan-0001-overview
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: filesystem
version: "1.21"
datetime: "2026-08-02T02:37:04+08:00"
---

# title [filesystem 模块概览执行卡]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**地位**：`filesystem` accepted 主线模块总览；不是架构 SSOT，不替代 `docs/architecture/*`。
**适用范围**：参考 `crypto` 模块的受管执行流程，为 `filesystem` 从 RFC 到 DSL / Core / SDK / matrix / package / release gate 的实施路径定义边界。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级架构文档 |
| `overview` | 目的、背景、读者和边界 |
| `cryptoFlowReference` | 从 `crypto` 复用的实施流程 |
| `scope` | `filesystem` 做什么和不做什么 |
| `architectureFit` | 与 OFSL 主链路、H1-H5、P1-P15 的对齐 |
| `resourceModel` | 文件、目录、stream 与句柄生命周期 |
| `standardLibraryCoverage` | 以 C++ 标准库文件系统能力为长期覆盖目录 |
| `uriModel` | 受控 `FileSystemUri`、scheme capability 与跨 scheme 操作 |
| `actionUriBoundary` | `miniapp://` 等动作 URI 与文件 URI 的边界 |
| `permissionModel` | Zero Trust 权限分层与 `osfile://` grant |
| `contractPlan` | DSL、IR、IDL、C API 与 Core 落点 |
| `sdkTargets` | SDK target、宿主路径和交付面 |
| `matrixPlan` | matrix tier 与测试向量策略 |
| `packagePlan` | 包交付与 fresh install 验收 |
| `implementationPlan` | 分阶段实施步骤 |
| `timeline` | 里程碑与交付物 |
| `risks` | 风险与缓解 |
| `structuredRules` | 可审计规则 |
| `featureList` | 可追踪交付物 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/architecture/OFSL-Architecture.md](../../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本卡为 `filesystem` 模块建立开发方案：先冻结 RFC、受控 `FileSystemUri`、权限分层与资源模型，再按 `crypto` 已验证的 DSL-first、Generator 全 target、Native/WASM 双轨、matrix 向量和受管验收记录推进，避免直接从宿主文件 API 或 SDK 手写实现倒推公共契约。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`OFSL-Architecture.md` 将 `filesystem` 标为 v3 资源模型参考，不在 v1 主线；`SPEC-Modules.md` 已定义 `filesystem` 的边界：文件句柄与 stream 必须为 `resource`，提前进入主线必须先有 accepted RFC。用户要求新增文件系统模块，并明确参考 `crypto` 实现流程、C++ 标准库文件系统能力、Commons 的 URI 经验和严格权限隔离。`RFC-0012-filesystem-mainline-gate.md` 已由 owner/core maintainer accepted，仅放行实现启动；Plan 0002/0004 当前仍 partial/blocked，历史 release / consumer 记录不作为当前完成证据。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL `filesystem` 维护者、架构审查者、测试与打包负责人，以及后续执行本模块的 AI 协作代理。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

| 项 | 结论 | 论证 |
|---|---|---|
| 模块阶段 | v3 | 当前架构将 `filesystem` 定位为资源模型参考，不属于 v1 / v2 正在推进主线 |
| 白名单状态 | RFC accepted + implementation active | `SPEC-Modules.md` 已定义边界，`RFC-0012` 已 accepted，代码落地仍受 Plan 0002 验收 |
| 基础能力 | yes | 文件与目录 I/O、metadata、stream 生命周期属于底层能力 |
| 长期覆盖目录 | C++ 标准库文件系统能力 | 以 `std::filesystem` 的路径、metadata、目录、copy、rename、remove、space、symlink 等能力作为覆盖索引，但不原样暴露危险宿主语义 |
| 路径公开面 | 受控 `FileSystemUri` | C API 使用 URI 字符串简化签名，URI scheme 是 capability namespace，不是宿主真实路径 |
| 业务编排 | no | 备份策略、同步策略、用户工作流和应用数据模型不进入 OFSL Core |
| `storage` 替代 | no | `filesystem` 不作为 `storage` v2 的替代实现入口 |
| `miniapp://` | no | 它是宿主动作用 URI，不属于文件系统资源 URI |
| release gate | 本地通过 | 本卡记录 filesystem release-ready 前置证据；不等同 npm 发布、push 或跨仓消费完成 |

## cryptoFlowReference [crypto 流程参考]
> 要求：说明从已落地模块复用的开发流程，避免复制模块特有实现细节。

| `crypto` 流程 | `filesystem` 复用方式 | 不复制的部分 |
|---|---|---|
| 受管 PlanV1 先行 | 本卡作为 Phase0 方案，代码前先完成 RFC 与边界审批 | 不把 `crypto` 的算法后端、Botan、密钥语义带入文件系统 |
| DSL-first add-only | 先写 `filesystem.ofsl.ts`，再由 Compiler / Generator 生成 IR、IDL、C API、SDK | 不手改 `ofsl/ir/**`、`ofsl/idl/**` 或 `dist/**` 语义 |
| 单一 Core 双轨 | Native / WASM 共用 `cpp/core/filesystem/**` 中的资源语义 | 不按 Windows / Linux / Web 各写一套 Core 语义 |
| Generator 全 target 同步 | 只启用有宿主证据的 target，启用后必须完整生成 | 不机械照抄 `crypto` 六 target |
| matrix 向量闭合 | 按 `smoke`、`error`、`permission`、`resource-lifecycle` 分 suite | 不用单次 smoke 代替跨语言一致性 |
| acceptanceRecords | 每阶段记录真实命令和证据边界 | 不把文档完成写成实现完成 |

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### inScope [做什么]

| 能力 | 描述 | 验收方式 |
|---|---|---|
| RFC 与模块边界 | 批准 `filesystem` 从 v3 参考进入可实施模块，并冻结非目标 | accepted RFC + AIAudit |
| 契约源 | `filesystem.ofsl.ts` 定义文件、目录、metadata、stream 的最小公共面 | `npm run check:compiler`、`npm run validate:schema` |
| 资源生命周期 | 文件句柄 / stream 建模为 `resource`，绑定 create / destroy | resource lifecycle 向量 |
| Core 实现 | 唯一手填层在 `cpp/core/filesystem/**`，经 PAL / Provider 访问宿主能力 | Native / WASM / provider fake suite |
| SDK 与 matrix | 已启用 target 的生成产物和跨语言向量 | `npm run test:matrix -- filesystem` |
| 包交付 | 独立消费包、fresh install、离线 smoke | pack / fresh install / path leak check |

### nonGoals [不做什么]

| 非目标 | 原因 | 替代落点 |
|---|---|---|
| 数据库、ORM、索引查询 | 违反 OFSL 基础能力边界 | 上层业务包或专用 DB 库 |
| 替代 `storage` 加密 KV | `filesystem` 与 `storage` 生命周期、权限和语义不同 | `storage` v2 |
| 备份、同步、冲突合并 | 属于产品策略和业务编排 | Commons / APP |
| 跨模块 resource 传递 | 违反 H3 / P9 与 `SPEC-Modules` 约束 | SDK 层值传递 |
| 宿主 API 类型泄露 | 会破坏跨语言契约稳定性 | C++ Core / Provider 内部封装 |
| 原始 `file://` / 绝对路径直通 | 破坏 capability 边界，难以审计 | 受控 `FileSystemUri` + Runtime / PAL grant |
| 打开小程序或其它宿主动作用 | 不是文件资源能力 | `platform` / host runtime 的动作 URI registry |

## architectureFit [架构对齐]

| 约束 | 本模块处理 | 结论 |
|---|---|---|
| H1 单一书写面 | 每个契约单元一个 `.ofsl.ts`、一个 default abstract service；如需拆分，必须 manifest 显式组合独立契约单元 | pass |
| H2 单次 Verify | IR 由 Compiler 生成并由 `VerifyIRPass` 校验一次 | pass |
| H3 multi-wasm | `filesystem` 独立 WASM；resource 句柄不得跨实例传递 | pass |
| H4 SDK 路径对齐 | `modules.json` 启用 target 后必须 Generator 直出完整产物 | pass |
| H5 双轨并行 | Native / WASM 共享 Core 状态、生命周期、错误和公开语义 | pass |
| P4 单一 Core | 资源管理首批基线只在 `cpp/core/filesystem/**` | pass |
| P11 基础能力 | 不写同步、备份、产品数据策略 | pass（方案层） |
| P14 权限前置 | 所有敏感文件操作已在 DSL / IDL 声明 `attributes.requires`；grant-valid、revoked grant、rotated grant root、destroyed context、context rebind、grant swap 与销毁后 handle 调用已通过权限 / 生命周期门禁验证 | pass |
| RFC 触发 | `filesystem` 提前进入主线必须 accepted RFC；`RFC-0012` 已 accepted | pass |

## resourceModel [资源模型]

| 资源 | 是否必须为 `resource` | 生命周期 | 说明 |
|---|---|---|---|
| `FileHandle` | yes | open / close 映射到 `lifecycle.create` / `lifecycle.destroy` | 持有外部文件资源，不可序列化为 JSON 值 |
| `DirectoryHandle` | yes | open / close 或 iterator destroy | 目录遍历状态跨调用存在 |
| `FileStream` | yes | create / destroy，读写游标由 Core 管理 | stream 不得伪装为 bytes 值 |
| `FileMetadata` | no | 值类型 | 可用 struct / JSON 编码表达 |
| `FileSystemUri` | no | 值类型 | 公开路径参数，必须 canonical，不泄露宿主绝对路径对象 |
| `InternalFileLocation` | no | Runtime / PAL 内部值 | 由 URI 解析到授权根 + 安全相对路径；不得进入 IDL 公共类型 |

`filesystem` 的第一条硬边界是 resource：所有 handle / stream MUST 建模为 `resource`，不得以普通 integer、bytes token 或 SDK 私有对象绕过生命周期。

## standardLibraryCoverage [C++ 标准库覆盖目录]
> 要求：说明 `filesystem` 长期能力覆盖目标与首批收敛范围。

`filesystem` 长期以 C++ 标准库文件系统能力作为覆盖目录，但 OFSL 不原样公开 `std::filesystem` 的危险宿主语义。所有能力必须先经过 URI、权限、Provider 和跨语言错误模型归一。

| 能力组 | 参考能力 | OFSL 处理 |
|---|---|---|
| 路径处理 | path、filename、parent、extension、lexically_normal | 可作为纯值能力，但输入必须是受控 `FileSystemUri` 或 URI path 片段 |
| metadata | exists、status、symlink_status、file_size、last_write_time | 需要 `filesystem.stat` 与 scheme/grant 检查 |
| 目录 | create_directory、create_directories、directory_iterator、recursive_directory_iterator | 目录 iterator 必须为 `resource`，递归枚举需单独负例测试 |
| 文件变更 | copy、copy_file、rename、remove、remove_all、resize_file | write/delete/rename 分权；递归删除与跨 scheme move 视为高危 |
| 链接 | create_symlink、read_symlink、create_hard_link | MVP 默认不开放；后续单独 scope 与 RFC |
| 权限位 | permissions | 不等同 OFSL capability 权限；后续单独高危 scope |
| 空间与临时目录 | space、temp_directory_path | 只在授权 scheme/provider 内暴露，不读取任意全局路径 |
| 文件内容 | fstream / platform file IO | 通过 `FileHandle` / `FileStream` resource 表达 |

## uriModel [FileSystemUri 模型]
> 要求：定义文件 URI scheme、跨目录 / 跨盘表达和 C API 简化原则。

[docs/filesystem/decision/0001-filesystem-uri-permission-boundary.md](../decision/0001-filesystem-uri-permission-boundary.md) 已 accepted：`filesystem` 采用受控 `FileSystemUri` 作为公开路径参数，C API 以 UTF-8 URI 字符串简化签名；URI scheme 代表 capability namespace，而不是宿主真实路径。

| scheme | 定位 | 默认规则 |
|---|---|---|
| `appfile://` | 应用安装目录、应用包资源或应用私有根 | 默认只读；写入必须额外声明 |
| `datafile://` | 应用数据目录、用户数据目录或持久化数据根 | 允许读写但必须受 app/session scope 限制 |
| `osfile://` | 宿主 OS 文件系统授权入口 | 必须绑定显式 grant，禁止直通绝对路径、盘符或 UNC |

跨目录和跨盘操作通过源 URI 与目标 URI 表达。`copy` 可跨 scheme / provider；`rename` 只承诺同 provider 可原子语义；`move` 跨 scheme 时必须定义为 copy + verify + delete 的非原子高危操作，不得伪装为原子 rename。

URI canonicalization MUST 固定 percent encoding、大小写、`.` / `..`、重复分隔符、空 path、尾部分隔符和平台保留名处理；symlink 默认不 follow，除非后续 RFC 批准显式 scope。

## actionUriBoundary [动作 URI 边界]
> 要求：说明 `miniapp://` 等非文件 URI 的归属，防止 scheme 混淆。

`miniapp://` 必须提前纳入全局 URI registry，但它不是 `FileSystemUri`。它表示打开小程序等宿主动作用，归属 `platform` / host runtime / 上层 APP，不属于 `filesystem` 文件资源定位。

| URI 类型 | 示例 | 归属 | `filesystem` 行为 |
|---|---|---|---|
| 文件资源 URI | `appfile://`、`datafile://`、`osfile://` | `filesystem` + Runtime / PAL | 解析、授权、执行文件能力 |
| 宿主动作用 URI | `miniapp://` | `platform` / host runtime | 必须返回 invalid scheme，不得转发或触发动作 |

若 `miniapp://` 后续需要携带文件参数，只能引用已经授权的文件 URI，不得嵌入宿主绝对路径。

## permissionModel [权限模型]

权限分三层，缺一不可：

| 层 | 检查内容 | 示例 |
|---|---|---|
| API scope | 调用者能否执行该类文件操作 | `filesystem.read`、`filesystem.write`、`filesystem.delete`、`filesystem.rename` |
| scheme scope | 调用者能否访问该 URI scheme | `filesystem.scheme.appfile`、`filesystem.scheme.datafile`、`filesystem.scheme.osfile` |
| grant scope | 调用者能否访问具体授权根、模式和期限 | `osfile` grant id、read-only、read-write、expiresAt |

| 操作 | `attributes.requires` 草案 | 额外约束 |
|---|---|---|
| read | `filesystem.read` | scheme 可读，grant 未过期 |
| write / append / truncate | `filesystem.write` | scheme 可写，grant 允许写 |
| stat | `filesystem.stat` | metadata 也需要授权 |
| list | `filesystem.list` | 目录枚举需要授权，递归枚举可单独扩展 |
| mkdir | `filesystem.mkdir` | 目标 scheme 可写 |
| remove | `filesystem.delete` | 删除与写入分权；递归删除需高危确认 |
| rename | `filesystem.rename` | 只承诺同 provider 原子语义 |
| copy | `filesystem.read` + `filesystem.write` | 源读、目标写分别校验 |
| move | `filesystem.read` + `filesystem.write` + `filesystem.delete` | 跨 scheme 非原子，高危确认 |

权限 MUST 在 DSL / IDL 层声明；scheme 与 grant 在 Runtime / PAL Provider 边界检查。Core / SDK 只执行生成后的上下文检查结果，不得事后补一套不一致权限系统。

## contractPlan [契约与实现落点]

| 层级 | 路径 | 规则 |
|---|---|---|
| DSL | `ofsl/dsl/modules/filesystem/filesystem.ofsl.ts` | 唯一手写契约面；先 RFC 后新增 |
| IR | `ofsl/ir/filesystem/filesystem.ir.json` | 仅由 Compiler 生成 |
| IDL | `ofsl/idl/filesystem/filesystem.json` | 仅由 EmitIDLPass 发射 |
| C API | `cpp/c_api/ofsn_filesystem.h` | Generator 维护稳定 ABI；路径参数优先使用 UTF-8 `FileSystemUri` 字符串 |
| Core | `cpp/core/filesystem/**` | 唯一手填资源语义层 |
| PAL / Provider | `packages/ofsl-runtime/**` 或 OFSL-owned provider 路径 | 只补宿主能力差异，不承载第二套 Core 语义 |
| WASM | `dist/wasm/filesystem/` | 独立 wasm 单元，禁止跨实例句柄 |
| Tests | `tests/modules/filesystem/**`、`tests/filesystem/**` | matrix、native、provider fake 和负例 |

首批契约应优先冻结最小面：URI 解析与规范化、metadata、open/read/write/close、list、remove、copy、rename、move。是否拆分为 `filesystem-core` / `filesystem-stream` 等多个契约单元，必须在 RFC 中说明，并通过 manifest 显式组合。

## sdkTargets [SDK target 与宿主]

| target | 初始建议 | 宿主路径 | tier | 论证 |
|---|---|---|---|---|
| `ts` | yes-after-rfc | WASM + runtime provider | tier-1 | 浏览器 / APP 需要受控 provider，能验证权限和 path 模型 |
| `node` | yes-after-rfc | Native N-API | tier-1 | Node 有真实文件系统宿主能力，适合 native smoke |
| `cpp_sdk` | yes-after-rfc | Native | tier-1 | C++ Core 资源生命周期的直接验收面 |
| `php` | no-initial | Native / FFI | tier-2 later | 无当前消费证据，先不扩大 |
| `java` | no-initial | Native | tier-2 later | 无当前消费证据，先不扩大 |
| `python` | no-initial | Native | tier-2 later | 无当前消费证据，先不扩大 |

初始 target 不机械复制 `crypto`。任何 target 一旦写入 `modules.json`，必须 Generator 完整产出并进入注册表门禁。

## matrixPlan [矩阵与向量]

| suite | 文件 | 覆盖目标 | 阶段 |
|---|---|---|---|
| smoke | `tests/modules/filesystem/vectors/smoke.json` | open / write / read / close / stat 基本闭环 | Phase2 |
| error | `tests/modules/filesystem/vectors/error.json` | not found、permission denied、closed handle、invalid path | Phase2 |
| permission | `tests/modules/filesystem/vectors/permission.json` | `filesystem.*` allow / deny、missing context、expired grant、revoked grant、rotated grant root、wrong scheme | Phase2 |
| resource-lifecycle | `tests/modules/filesystem/vectors/resource-lifecycle.json` | double close、use after close、跨实例句柄拒绝、销毁后 module handle 调用 | Phase2 |
| path-model | `tests/modules/filesystem/vectors/path-model.json` | Windows / POSIX / URL-like 输入归一与拒绝规则 | Phase2 |
| package-smoke | `tests/modules/filesystem/vectors/package-smoke.json` | fresh install 后 Node / TS 包可运行 | Phase3 |

Matrix manifest：`tests/modules/filesystem/matrix.manifest.json`。首批 tier-1 仅覆盖 `wasm` / `node` / `cpp`，后续 target add-only 扩展。

## packagePlan [包交付计划]

| 包 | 类型 | 依赖策略 | 发布前验收 |
|---|---|---|---|
| `@openfsn/ofsl-filesystem` | Module SDK（TS / WASM） | 依赖 `@openfsn/ofsl-runtime` 和受控 provider；不直连工作区源码 | pack 后 fresh install、离线 smoke、路径泄漏检查 |
| `@openfsn/ofsl-filesystem-node` | Module SDK（N-API） | 只携带必要 native 资产；禁止任意路径加载 native lib | native asset smoke、fresh install |

本卡不宣称 npm 发布。包验收只到本地 pack / fresh install / offline smoke，release 仍需 `META-Acceptance` 与治理证据包。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### phase0 [Phase0 - RFC 与边界冻结]

- [x] 创建 `filesystem` 提前进入主线的 RFC 草案，说明阶段、能力、非目标、依赖边和 target。
- [x] 审批 `RFC-0012-filesystem-mainline-gate.md`；owner/core maintainer 已 accepted。
- [x] 接受 `FileSystemUri` + scheme capability + `osfile://` grant + `miniapp://` 非文件边界决策。
- [x] 基于已接受 URI 决策和 `RFC-0012` 草案冻结 resource 类型、错误语义、URI canonicalization、权限 scope 和 provider 边界；执行入口为 `docs/filesystem/plan/0003-filesystem-uri-grant-provider-closure-plan.md`。
- [x] 决定是否单契约单元或 manifest 显式组合多个契约单元；当前实现采用单契约单元，后续拆分必须另行 RFC。
- [x] 将 RFC 结论同步到 `SPEC-Modules.md` 或相邻受管文档。

### phase1 [Phase1 - 契约与生成链]

- [x] 创建 `ofsl/dsl/modules/filesystem/filesystem.ofsl.ts`，只写最小公共契约。
- [x] 运行 Compiler 生成 IR / IDL，禁止手改派生产物语义。
- [x] 更新 `ofsl/registry/modules.json` 与 target registry，仅登记已批准 target。
- [x] Generator 产出 C API / SDK / WASM 清单，保持 deterministic check 绿。

### phase2 [Phase2 - Core、Provider 与资源生命周期]

- [x] 实现 `cpp/core/filesystem/**` 的 in-memory fake provider 基线，先闭合确定性向量。
- [x] 接入受控测试根真实宿主 provider smoke；Native `node` / `cpp` 路径可读写 `osfile://provider-smoke`，WASM 不声明宿主文件系统直连。
- [x] 补齐 resource lifecycle、permission、path-model 和 smoke 向量。
- [x] 验证跨实例 / 跨契约单元句柄传递 fail-closed。

### phase3 [Phase3 - SDK、matrix 与包交付]

- [x] `npm run check:sdk-target-registry` 通过。
- [x] `node tests/modules/filesystem/check-matrix.mjs` tier-1 全绿。
- [x] 执行 build / pack / materialize / fresh install / offline smoke 的聚焦门禁。
- [x] 记录 acceptanceRecords，明确本地通过、环境阻塞或真实失败。

### phase4 [Phase4 - 消费者集成与发布前置]

- [ ] 如 Commons / APP 需要消费，另建对应仓库受管计划，不在本卡跨仓直接写代码。
- [x] 完成消费者 smoke，并验证无工作区绝对路径或源码直连。
- [x] 准备 release 证据包：audit_report、artifact_manifest、baseline diff、回归结果。
- [x] 只有 release gate 真实通过后，才声明 release-ready。
- [x] 按 `docs/filesystem/plan/0004-filesystem-release-consumer-closure-plan.md` 闭合 grant 生命周期、Provider profile、consumer smoke、native delivery 与 release gate。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| Phase0 | RFC 与边界冻结 | TBD | accepted RFC、path/resource/permission 决策 |
| Phase1 | DSL / IR / IDL / Generator | TBD | 契约源、生成产物、registry |
| Phase2 | Core / Provider / resource lifecycle | TBD | Core、provider、matrix 向量 |
| Phase3 | SDK / matrix / package smoke | TBD | tier-1 matrix 绿、pack / fresh install 证据 |
| Phase4 | 消费者集成与 release 前置 | TBD | 消费者计划、smoke、release 证据包 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| 跳过 Plan 0002 直接实现 | 架构违规，accepted RFC 被误当 release-ready | Phase0 已解除，但每个实现 feature 仍必须 RED/GREEN 验收 |
| 宿主文件 API 差异泄露到契约 | 破坏跨语言一致性 | OFSL path / metadata 模型先冻结，宿主差异留 Provider |
| URI parser 变成安全关键点 | 编码、路径归一或 scheme 混淆可能绕过权限 | 增加 canonicalization 规则与负例向量，文件 API 对非文件 scheme fail-closed |
| `osfile://` 授权过宽 | 可能访问任意宿主路径或跨盘越权 | `osfile://` 必须绑定显式 grant，且 grant 限制 root、模式、期限和 symlink 策略 |
| handle / stream 被伪装成普通值 | 生命周期泄漏，违反 resource 规则 | 所有长期状态对象 MUST 为 `resource` |
| Web 文件能力不足 | WASM 路径无法等价 | 受控 provider / capability gate；不可用时稳定 unsupported |
| 跨 scheme move 被误认为原子 | copy + delete 中途失败会造成部分迁移 | `rename` / `move` 语义分离，跨 scheme move 记录非原子和高危确认 |
| matrix 只测成功路径 | 权限和生命周期缺陷漏掉 | error、permission、resource-lifecycle suite 必须 tier-1 |
| 把 storage 权限闭环误当 filesystem 放行 | `storage` matrix 只能证明通用权限链，不证明文件 URI / grant / resource 生命周期安全 | 记录 Plan 0022 已完成，filesystem 仍按 Plan 0002 补文件专属负例 |
| 初始 target 过多 | 生成与打包成本失控 | 只启用有宿主证据的 target，后续 add-only |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### gatePolicies [准入与契约约束]

- policy/filesystem-rfc-first: `filesystem` 提前进入主线 MUST 先有 accepted RFC，accepted RFC 只能放行实现启动，不能作为 release-ready 依据; bind=feature/rfc-boundary
- policy/single-dsl-source: 每个契约单元 MUST 只有一个 `.ofsl.ts` 和一个 default abstract service; bind=feature/contract-source
- policy/no-manual-ir-idl: IR / IDL MUST 只由 Compiler / EmitIDLPass 生成; bind=feature/generated-contracts
- policy/resource-lifecycle: 文件 handle、目录 handle 与 stream MUST 建模为 `resource` 并绑定生命周期; bind=feature/resource-model,feature/core-provider

### permissionPolicies [权限与边界约束]

- policy/no-storage-substitution: `filesystem` MUST NOT 作为 `storage` v2 加密 KV 的替代实现入口; bind=feature/module-scope
- policy/no-business-file-workflow: Core MUST NOT 承载备份、同步、冲突合并或应用数据模型; bind=feature/module-scope
- policy/provider-not-second-core: Provider MAY 补宿主能力差异，但 MUST NOT 承载第二套 Core 语义; bind=feature/core-provider
- policy/permission-declared-in-dsl: 敏感文件操作 MUST 在 DSL / IDL 声明 `attributes.requires`; bind=feature/permission-model,feature/contract-source
- policy/filesystem-uri-controlled: `filesystem` 公开路径参数 MUST 使用受控 `FileSystemUri`，禁止原始 `file://`、盘符、UNC 或绝对路径直通成为权威语义; bind=feature/uri-permission-decision,feature/resource-model
- policy/osfile-grant-required: `osfile://` MUST 绑定显式 grant，并按 API scope、scheme scope、grant scope 三层检查; bind=feature/uri-permission-decision,feature/permission-model
- policy/runtime-context-required: 含非空 `attributes.requires` 的 `filesystem` API 发布前 MUST 闭合 `ofsn_context_t` 与 `OFSN_ERR_PERMISSION_DENIED` 运行时链路; bind=feature/permission-model
- policy/miniapp-not-filesystem: `miniapp://` MUST NOT 被 `filesystem` API 解析、打开或转发; bind=feature/uri-permission-decision
- policy/cross-scheme-move-nonatomic: 跨 scheme / provider `move` MUST 标注非原子高危语义，不能等同 `rename`; bind=feature/uri-permission-decision,feature/contract-source

### deliveryPolicies [验证与交付约束]

- policy/matrix-resource-negative: matrix MUST 覆盖 resource 生命周期、deny、expired grant、wrong scheme、missing context 与 cross-scheme move 负例; bind=feature/matrix-vectors
- policy/package-independent-consumption: 公开包 MUST fresh install 且无工作区绝对路径或源码直连; bind=feature/package-delivery

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### planningFeatures [方案与边界功能]

- feature/module-scope: done: `filesystem` v3 范围与非目标已记录; type=doc; files=docs/filesystem/plan/0001-filesystem-overview.md; tests=docs/filesystem/plan/0001-filesystem-overview.md
- feature/uri-permission-decision: done: URI、scheme、grant 与动作 URI 边界已接受; type=doc; files=docs/filesystem/decision/0001-filesystem-uri-permission-boundary.md; tests=docs/filesystem/decision/0001-filesystem-uri-permission-boundary.md
- feature/rfc-boundary: done: `RFC-0012` 主线化准入已由 owner/core maintainer accepted; type=doc; files=docs/rfc/RFC-0012-filesystem-mainline-gate.md,docs/filesystem/plan/0001-filesystem-overview.md; tests=docs/rfc/RFC-0012-filesystem-mainline-gate.md
- feature/resource-model: done: `FileHandleRef` 已由真实 `kind=resource` ABI、owner-first close 与 fail-closed 资源生命周期验收闭合; type=doc; files=docs/filesystem/plan/0001-filesystem-overview.md,ofsl/dsl/modules/filesystem/filesystem.ofsl.ts,cpp/core/filesystem; tests=tests/filesystem/resource-abi/checkResourceContract.mjs,tests/modules/filesystem/check-matrix.mjs
- feature/permission-model: done: 通用权限三层模型、RFC-0001、错误码、Context ABI、Generator add-only 入口、SDK wrapper、`storage` matrix 与 filesystem grant revoked/expired runtime 判定已闭合；Plan 0021 的通用权限治理尾项仍单独保留; type=doc; files=docs/filesystem/plan/0001-filesystem-overview.md,docs/filesystem/plan/0003-filesystem-uri-grant-provider-closure-plan.md,docs/filesystem/plan/0004-filesystem-release-consumer-closure-plan.md,docs/_tooling/plan/0021-zero-trust-permission-runtime-closure-plan.md,docs/_tooling/plan/0022-permission-sdk-storage-runtime-closure-plan.md; tests=tests/framework/CheckOFSNContext.mjs,tests/modules/storage/check-matrix.mjs,tests/modules/filesystem/check-matrix.mjs

### implementationFeatures [实现与交付功能]

- feature/contract-source: done: `filesystem.ofsl.ts` 已完成 Plan 0002 Phase 1; type=code; files=ofsl/dsl/modules/filesystem/filesystem.ofsl.ts; tests=scripts/compiler/compile-dsl.mjs
- feature/generated-contracts: done: IR / IDL / C API / SDK 已由 Compiler / Generator 生成; type=code; files=ofsl/ir/filesystem/filesystem.ir.json,ofsl/idl/filesystem/filesystem.json,cpp/c_api/ofsn_filesystem.h; tests=scripts/generator/generate-from-idl.mjs
- feature/core-provider: done: Core 受控 Provider、Runtime Provider profile 与资源语义已由当前 release evidence 闭合; type=code; files=cpp/core/filesystem,tests/framework/filesystem-provider-root.mjs; tests=tests/modules/filesystem/check-matrix.mjs,tests/filesystem/resource-abi/checkResourceContract.mjs
- feature/matrix-vectors: done: smoke、permission、path-model、provider、resource lifecycle 已在 WASM/Node/C++ 当前 matrix 中闭合; type=config; files=tests/modules/filesystem/vectors,tests/modules/filesystem/check-matrix.mjs; tests=tests/modules/filesystem/check-matrix.mjs

### packageFeatures [包交付与 release 前置功能]

- feature/package-delivery: done: pack、materialize、fresh install、离线 smoke、路径泄漏、Node native delivery 与 manifest 产物均有当前证据; type=code; files=dist/ts,dist/node,dist/wasm,dist/cpp_sdk,examples/offline-smoke,scripts/sdk; tests=tests/build/check-independent-install.mjs,scripts/sdk/repro-offline-smoke.mjs,examples/offline-smoke/package.json
- feature/release-consumer-plan: done: Plan 0004 的 grant/resource、Provider profile、packed consumer、native delivery 与 release gate 已完成当前 accepted scope; 正式 npm 发布与跨仓消费不在范围内; type=doc; files=docs/filesystem/plan/0004-filesystem-release-consumer-closure-plan.md; tests=docs/filesystem/plan/0004-filesystem-release-consumer-closure-plan.md,tests/modules/filesystem/check-matrix.mjs,tests/build/check-independent-install.mjs,tests/build/check-node-native-delivery.mjs,scripts/release/release-gate.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### currentEvidence [本轮证据]

- test/current-focused-closure: pass: 当前批次重建后，Node/C++ smoke/path-model 11/11、Provider Node 15/15、Provider C++ 16/16、permission/path/resource-lifecycle Node/C++ 各 23/23，negative-red 与 preconditions-red 各 2/2 通过；不证明 resource ABI、Runtime/PAL、WASM 或 release-ready; covers=policy/osfile-grant-required,policy/matrix-resource-negative; tests=tests/modules/filesystem/check-matrix.mjs,tests/modules/filesystem/check-negative-red.mjs,tests/modules/filesystem/check-preconditions-red.mjs,tests/filesystem/resource-abi/checkResourceContract.mjs; reviewed=codex; datetime=2026-08-01T16:00:00+08:00
- test/plan-0004-release-gate-provider-profile: pass: Provider release-profile 8/8、filesystem matrix 115/115、filesystem release gate 通过；audit report blocking 0；不声明 npm 发布或 push; covers=policy/osfile-grant-required,policy/matrix-resource-negative,policy/package-independent-consumption; tests=tests/modules/filesystem/check-matrix.mjs,scripts/release/release-gate.mjs; reviewed=codex; datetime=2026-07-29T20:37:20+08:00
- test/plan-0004-grant-lifecycle-phase-1b: pass: context-rebind、destroyed-context 与 filesystem matrix 107/107 通过；不声明 release-ready; covers=policy/osfile-grant-required,policy/matrix-resource-negative; tests=tests/modules/filesystem/check-matrix.mjs; reviewed=codex; datetime=2026-07-29T20:16:18+08:00
- test/plan-0004-package-consumer-native-delivery: pass: fresh install、offline repro、Node native delivery 与 filesystem matrix 通过；不声明 release-ready; covers=policy/package-independent-consumption; tests=tests/build/check-independent-install.mjs,tests/build/check-node-native-delivery.mjs,scripts/sdk/repro-offline-smoke.mjs,examples/offline-smoke/package.json; reviewed=codex; datetime=2026-07-29T20:01:44+08:00
- test/plan-0004-lifecycle-first-slice: pass: 首批 grant / resource lifecycle 与 filesystem matrix 98/98 通过；不声明 release-ready; covers=policy/osfile-grant-required,policy/matrix-resource-negative; tests=tests/modules/filesystem/check-matrix.mjs; reviewed=codex; datetime=2026-07-29T15:54:06+08:00
- test/plan-0004-created: pass: Plan 0004 已创建为 release / consumer 前置入口; covers=policy/package-independent-consumption,policy/filesystem-rfc-first; tests=docs/filesystem/plan/0004-filesystem-release-consumer-closure-plan.md; reviewed=codex; datetime=2026-07-29T15:43:12+08:00

### providerEvidence [Provider 证据]

- test/filesystem-provider-smoke: pass: Plan 0003 受控测试根真实宿主 Provider smoke 完成，`node tests/modules/filesystem/check-matrix.mjs --suite=provider` 21/21 通过，全量 filesystem matrix 87/87 通过，并覆盖 link escape read/write 拒绝；`wasm` 对 provider suite 明确 skip，不声明浏览器宿主文件系统直连; covers=policy/osfile-grant-required,policy/matrix-resource-negative; tests=tests/modules/filesystem/check-matrix.mjs; reviewed=codex; datetime=2026-07-29T15:34:32+08:00
- test/matrix-package: pass: Plan 0002 已建立包交付 smoke，Plan 0003 已将 `filesystem` matrix 扩展到 87/87；release gate 仍不在本记录声明范围内; covers=policy/matrix-resource-negative,policy/package-independent-consumption; reviewed=Codex; datetime=2026-07-29T15:34:32+08:00

### implementationEvidence [实现证据]

- test/filesystem-uri-grant-closure: pass: Plan 0003 URI / grant 批次完成，`node tests/modules/filesystem/check-matrix.mjs` 66/66 通过，generator check、template contracts、source comments、SDK registry、DSL compiler check、schema 与 error registry 均通过；真实宿主 Provider smoke 仍 pending; covers=policy/filesystem-uri-controlled,policy/osfile-grant-required,policy/miniapp-not-filesystem,policy/matrix-resource-negative; tests=scripts/generator/generate-from-idl.mjs,tests/modules/filesystem/check-matrix.mjs,scripts/compiler/compile-dsl.mjs; reviewed=codex; datetime=2026-07-29T14:39:18+08:00
- test/filesystem-implementation-closure: pass: Plan 0002 首批实现闭环完成，`node tests/modules/filesystem/check-matrix.mjs` 42/42 通过，compiler/generator check、`npm run pack:sdk`、materialize、fresh install、offline smoke export 与 `ci:tooling` 通过；不宣称 release-ready 或真实 OS Provider 完成; covers=policy/single-dsl-source,policy/no-manual-ir-idl,policy/resource-lifecycle,policy/matrix-resource-negative,policy/package-independent-consumption; tests=scripts/compiler/compile-dsl.mjs,scripts/generator/generate-from-idl.mjs,tests/modules/filesystem/check-matrix.mjs,tests/build/check-independent-install.mjs,scripts/sdk/export-offline-smoke.mjs; reviewed=codex; datetime=2026-07-29T13:54:05+08:00
- test/contracts-generated: pass: Plan 0002 已完成 DSL / IR / IDL / C API / SDK 生成链，生成物由 compiler / generator check 复核，不再保留实现前 pending; covers=policy/single-dsl-source,policy/no-manual-ir-idl; reviewed=Codex; datetime=2026-07-29T13:54:05+08:00

### admissionEvidence [准入证据]

- test/rfc-0012-owner-accepted: pass: owner/core maintainer 已接受 RFC-0012，将 filesystem 主线化准入状态升级为 accepted，并授权按 Plan 0002 开始实现; covers=policy/filesystem-rfc-first,policy/runtime-context-required; tests=docs/rfc/RFC-0012-filesystem-mainline-gate.md,docs/filesystem/plan/0002-filesystem-implementation-closure-plan.md; reviewed=owner; datetime=2026-07-29T11:30:00+08:00
- test/filesystem-precondition-vectors: pass: `node --test tests/modules/filesystem/check-preconditions-red.mjs` 通过，证明准入负例已覆盖权限拒绝、过期 osfile grant、错误 scheme、缺失 context、跨 scheme move 和关闭后 resource 调用；在当时 RFC 未 accepted 前仍禁止实现文件; covers=policy/matrix-resource-negative,policy/filesystem-rfc-first; tests=tests/modules/filesystem/check-preconditions-red.mjs; reviewed=codex; datetime=2026-07-29T10:20:00+08:00
- test/filesystem-negative-red: fail: `node tests/modules/filesystem/check-negative-red.mjs` 与 `node tests/modules/filesystem/check-matrix.mjs --suite=permission` 均因缺少真实 filesystem DSL/IDL/C API/Core/产物失败；这是实现前 RED，不是完成证据; covers=policy/matrix-resource-negative,policy/filesystem-rfc-first; tests=tests/modules/filesystem/check-negative-red.mjs,tests/modules/filesystem/check-matrix.mjs; reviewed=codex; datetime=2026-07-29T10:20:00+08:00
- test/rfc-0012-owner-acceptance-pending: pass: 历史阻塞已由 2026-07-29T11:30:00+08:00 owner acceptance 解除; covers=policy/filesystem-rfc-first; reviewed=codex; datetime=2026-07-29T00:24:08+08:00
- test/plan-0022-permission-prerequisite-closed: pass: Plan 0022 已通过 focused wrapper、runtime、`storage` permission matrix 与 `ci:tooling` 证据，通用权限前置已闭合；本记录不替代 `filesystem` RFC accepted; covers=policy/runtime-context-required; reviewed=Codex; datetime=2026-07-28T21:20:19+08:00

### priorEvidence [既有记录]

- test/rfc-0012-draft-created: pass: `filesystem` 主线化 RFC 草案已创建并登记，后续已由 owner/core maintainer accepted; covers=policy/filesystem-rfc-first; reviewed=Codex; datetime=2026-07-28T00:00:00+08:00
- test/uri-permission-decision: pass: owner 已接受受控 `FileSystemUri`、`appfile://` / `datafile://` / `osfile://` scheme、`osfile://` 严格 grant、C API URI 字符串和 `miniapp://` 非文件边界；本文仅声明设计决策，不声明代码实现; covers=policy/filesystem-uri-controlled,policy/osfile-grant-required,policy/miniapp-not-filesystem; reviewed=owner; datetime=2026-07-23T23:14:22+08:00
- test/plan-created: pass: 已创建 `filesystem` 受管方案草案，明确 v3 参考模块、RFC-first、resource 生命周期和 `crypto` 流程复用边界；未声明实现完成; covers=policy/filesystem-rfc-first,policy/resource-lifecycle,policy/no-storage-substitution; reviewed=Codex; datetime=2026-07-23T21:56:39+08:00
- test/rfc-accepted: pass: `filesystem` 提前进入主线的 `RFC-0012` 已由 owner/core maintainer accepted，代码实现可按 Plan 0002 启动; covers=policy/filesystem-rfc-first; reviewed=Codex; datetime=2026-07-23T21:56:39+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active；`RFC-0012`、Plan 0002/0003/0004 与当前 filesystem release gate 均已完成 accepted scope；本总览继续保留 v3 资源模型边界，不等同 npm 发布或跨仓消费完成。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持已完成的 resource ABI、Runtime/PAL grant 生命周期、WASM/完整 matrix 与 required release gate 证据；symlink API、permission bits、目录递归、正式 npm 发布和跨仓消费不在当前 accepted scope 内。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成：建立 PlanV1、接受受控 URI/grant 边界、接受 RFC-0012、完成 DSL/IR/IDL/Generator/Core/SDK、resource ABI、Runtime/PAL grant 生命周期、WASM/Node/C++ matrix、coverage/sanitizer、pack/fresh/offline consumer、Node native delivery 与 formal release gate。未完成项仅为本 accepted scope 外的正式 npm 发布、跨仓消费，以及未获 RFC 的 symlink API、permission bits 和目录递归。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.21 | 2026-08-02 | 同步当前 release report 14/14 gates passed、0 blocking，完成 filesystem accepted scope 状态收口。
- 1.20 | 2026-08-01 | 记录当前 Core/Provider focused 修复与 Node/C++ 验收，撤回历史 release-ready 完成上限。
- 1.19 | 2026-07-29 | 同步单契约单元决策与 `SPEC-Modules` RFC-0012 结论同步完成状态。
- 1.18 | 2026-07-29 | 同步 Plan 0004 Provider release-profile、filesystem release gate 与 115 项 matrix 验收。
- 1.17 | 2026-07-29 | 同步 Plan 0004 grant lifecycle Phase 1b 与 107 项 filesystem matrix 验收。
- 1.16 | 2026-07-29 | 同步 offline smoke README / repro 总入口修复与 package consumer 复验。
- 1.15 | 2026-07-29 | 同步 Plan 0004 packed consumer、离线 smoke 与 Node native delivery 验收。
- 1.14 | 2026-07-29 | 同步 Plan 0004 首批 grant / resource lifecycle 切片与 98 项 matrix 验收。
- 1.13 | 2026-07-29 | 新增 Plan 0004 作为 release / consumer 闭环入口。
- 1.12 | 2026-07-29 | 同步 Provider link escape 负例与 87 项 filesystem matrix 验收。
- 1.11 | 2026-07-29 | 同步 Plan 0003 受控测试根 Provider smoke 与 72 项 filesystem matrix 验收。
- 1.10 | 2026-07-29 | 同步 Plan 0003 URI canonicalization、scheme/grant scope 与 66 项 filesystem matrix 验收。
- 1.9 | 2026-07-29 | 新增 Plan 0003 作为 URI / grant / Provider 前置闭环入口。
- 1.8 | 2026-07-29 | 同步 Plan 0002 首批实现闭环、matrix、pack 与 `ci:tooling` 验收。
- 1.7 | 2026-07-29 | RFC-0012 accepted，filesystem 总览进入 Plan 0002 实施阶段。
- 1.6 | 2026-07-29 | 同步 Plan 0002 已创建为 gated 实现卡，RFC accepted 前仍不得进入代码阶段。
- 1.5 | 2026-07-29 | 新增 filesystem 准入负例向量预检，覆盖 permission、grant、scheme、move 与 resource lifecycle。
- 1.4 | 2026-07-29 | 校准 Plan 0022 已完成：通用权限前置闭合，filesystem 仍受 RFC-0012 未 accepted 阻塞。
- 1.3 | 2026-07-28 | 校准权限前置为部分闭合，并路由到 Plan 0022；修复 feature tests 为仓库证据路径。
- 1.2 | 2026-07-28 | 登记 `RFC-0012` 主线化草案，明确 URI decision 不是实现批准，并补权限负例与 Runtime / PAL 依赖缺口。
- 1.1 | 2026-07-23 | 同步受控 `FileSystemUri`、scheme capability、`osfile://` grant、`miniapp://` 边界和 C++ 标准库覆盖目录。
- 1.0 | 2026-07-23 | 初版：参考 `crypto` 流程建立 `filesystem` v3 参考模块开发方案草案。
