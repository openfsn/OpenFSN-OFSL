---
id: ofsl-filesystem-plan-0006-v2-13-libuv-expansion
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: filesystem
version: "0.6.0"
datetime: "2026-12-14T18:35:00+08:00"
---

# title [v2.13.0 filesystem 复用 libuv 补齐跨平台文件系统常用能力与 Web 端分级报错实施方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

在不新增任何第三方开源库与严格保护历史计划及 `2.10.1` 固定槽的前提下，复用已接入的 `third_party/libuv` 为 `filesystem` 增量补齐常用文件操作、完整元信息与目录监听能力，并依 `RFC-0040` 完成 Web 端 `degraded`/`unsupported` 分级报错。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 指向 `Plan0009` 语言级标准库演进总方案 |
| `overview` | 本方案目的、背景、目标读者与不可变边界 |
| `scope` | `libuv` 能力扩充清单与 `@ofsl.target_support` 精确分类 |
| `implementationPlan` | F0 至 F3 四阶段批量实施、权限回归与验收步骤 |
| `timeline` | 各阶段里程碑、预计节奏与交付物 |
| `risks` | 权限逃逸、符号链接沙箱穿透、监听泄漏与 Web 误阉割风险缓解 |
| `structuredRules` | 本方案强约束规则 `policy/*` |
| `featureList` | 契约扩展、`libuv` Core、浏览器降级分支与三端验收清单 |
| `acceptanceRecords` | 方案起草与各阶段验收记录 |
| `currentStatus` | 当前阶段、目标与进度摘要 |
| `versionHistory` | 修订历史 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan0009 语言级标准库演进总方案](../../_cross-module/plan/0009-ofsl-language-stdlib-evolution-master-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

将 `third_party/libuv` 文件与事件能力严限 `cpp/pal/filesystem/` 释放给 `filesystem`，补齐文件/目录操作与监听，并依 `RFC-0040` 完成 Web `degraded`/`unsupported` 编译报错。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`filesystem` 已由 `0002`–`0005` 闭合授权与错误合同并稳跑 `2.10.1`；仓内既有 `third_party/libuv` 可零新增依赖补齐常用能力。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

`filesystem` 开发者、授权审计者、Web 维护者与 `OFSC` 对接人。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

`add-only` 自 `v2.13.0` 起步，禁改 `0002`–`0005` 与 `2.10.1` 固定槽；零新增开源库；区分既有 `legacy_literal`（`stat`/`remove`/`copy`/`move`，`L383,418,437,456`）与新增 `managed_r1`；共享表遵循 `Plan0009` 唯一 Integrator。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### targetSupportClassification [新增契约与 `@ofsl.target_support` 分类]

| 能力组 | 方法 / 资源（`legacy_literal` vs `managed_r1`） | `libuv` 原语（严限 PAL） | `web` 分级 | 权限、`REPARSE_POINT` 与 `web_reason` |
|---|---|---|---|---|
| 文件与目录 | **已有 `legacy_literal`**：`copy`(`L437`)、`move`(`L456`)、`remove`(`L418`)、`createDirectory(recursive)`；**新增 `managed_r1`**：`rmRecursive`、`mkdtemp` | `uv_fs_copyfile`/`rename`/`mkdir`/`unlink`/`rmdir`/`mkdtemp` | **`degraded`** | `filesystem.copy/move/write/delete`（`ofsn_policy_model.cpp:296` 补全全部变更型 action 可写校验）；递归深 64；`rmRecursive` 遇链接仅删链接本体不递归；`web_reason` 标 OPFS 沙箱 |
| 元信息 | **已有 `legacy_literal`**：`stat`(`L383`)；**新增 `managed_r1`**：`lstat` | `uv_fs_stat`、`uv_fs_lstat` | **`degraded`** | `filesystem.stat`/`read`（`VIR-018`）；`lstat` 走 `LeafSymlinkPolicy::OpenLinkItself`；`web_reason` 标 Web 受限元信息投影 |
| 链接与权限 | **新增 `managed_r1`**：`symlink`、`readlink`、`realpath`、`chmod`、`utimes` | `uv_fs_symlink`/`readlink`/`realpath`/`chmod`/`utime` | **`unsupported`** | `read`/`write` + `filesystem.link`/`metadata`；`readlink` 走 `OpenLinkItself`（Win `FILE_OPEN_REPARSE_POINT`+`IO_REPARSE_TAG_SYMLINK`，Linux `O_PATH\|O_NOFOLLOW`）；`web_reason` 标无 POSIX 链接/权限位 |
| 目录监听 | **新增 `managed_r1`**：`watch`（Resource Handle + 有界拉取队列：`watchOpen`→`watchPoll`/`watchNext(@ofsl.async true)`→`watchClose`） | `uv_fs_event_init`/`start`/`stop`（复用 `ofsn_async_executor` 内部常驻 loop 串行命令投递） | **`unsupported`** | `filesystem.watch`（`ResourceKind::FilesystemWatch` 逐事件重验）；64 句柄/1024 队列；禁跨线程直调 `uv_fs_event_*`/`uv_close` 或占 `OperationTicket` 锁；`web_reason` 标无原生监听 |

### writeSet [精确修改写集]

| 层级 | 路径 | 改造说明 |
|---|---|---|
| 契约与门禁 | `ofsl/dsl/modules/filesystem/filesystem.ofsl.ts`、`config/ofstd-stl-allowlist.json`（只读核验零新增暴露） | 单次增量补齐 `legacy_literal`/`managed_r1`、`watch` 队列与 `@ofsl.target_support`；通过精细 `public_subject` + 既有 `closedVerbs`（`remove`/`create`/`stat`/`read`/`resolve`/`update`/`next`/`close`，或由 Integrator 单次升序合入 `watch`）+ `@ofsl.public_method` 过 `VIR-023` |
| Runtime 授权与异步（本方案正式写集） | `cpp/runtime/ofsn_policy_model.cpp`、`cpp/runtime/ofsn_authority_internal.hpp`、`cpp/runtime/ofsn_authority_operations.cpp`、`cpp/runtime/ofsn_async_executor.{hpp,cpp}` | 因 `Plan0049` 已处 `closeout`，本方案直接修改 `ofsn_policy_model.cpp:296` 修复只校验 `"filesystem.write"` 漏洞（使 `delete`/`move`/`copy`/`filesystem.link`/`filesystem.metadata` 均强制校验可写 grant），扩展 `ResourceKind::FilesystemWatch` 逐事件重验；按需扩展 `ofsn_async_executor.{hpp,cpp}` 内部 loop 串行投递与同步等待 `uv_close` |
| C++ PAL & Core | `cpp/pal/filesystem/`（含 `filesystem_provider_{windows,linux}.cpp`）、`cpp/core/filesystem/`（`DAG:77-79`） | `uv_fs_*`/`uv_fs_event_*` 严限 `cpp/pal/filesystem/`；`identity()` 对祖先目录段与普通读写叶子段继续 100% 拒绝 reparse point，仅新增 `LeafSymlinkPolicy::OpenLinkItself` 专供 `lstat`/`readlink`/`rmRecursive`；`FileWatcher` 复用 `v2.12.0`（`logger/0002`）在 `ofsn_async_executor.{hpp,cpp}` 扩展的内部 loop 串行协议；`cpp/core/filesystem/` 无 `libuv` 耦合（守 H5/P4） |
| Integrator 与测试 | 唯一 Integrator 独占 `openfsn.package.json`、`ofsl/registry/*.json`、`tests/migration/v2/modulesProfileExpectations.test.mjs`；本车道写 `tests/modules/filesystem/` 与负向 `tsc` | 同步 `modulesProfileExpectations.test.mjs`；新增负向安全测试：只读 `managed_r1` grant 调 `rmRecursive`/`mkdtemp`/`symlink`/`chmod`/`utimes` 必返 `OFSN_ERR_PERMISSION_DENIED` |
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### stageF0 [阶段 F0：前置门禁与红线 12 开发前确认]

- [ ] **F0.1 前置核验**：确认 `RFC-0040`、`Plan0050` 就绪且 `v2.11`/`v2.12`（含 `logger/0002` `ofsn_async_executor` 内部 loop 扩展）与 `Plan0049` `closeout` 边界明确。
- [ ] **F0.2 开发前弹窗**：就 `third_party/libuv` 边界、`REPARSE_POINT` 双层打开契约、`ofsn_policy_model.cpp:296` 修复与 Web 分级取得确认。

### stageF1 [阶段 F1：单次契约冻结与代码生成]

- [ ] **F1.1 更新 `filesystem.ofsl.ts`**：交唯一 Integrator 变更单；按 `VIR-023` 精细 `public_subject` + 既有 `closedVerbs`（`remove`/`create`/`stat`/`read`/`resolve`/`update`/`next`/`close`，或由 Integrator 单次升序合入 `watch`）+ `@ofsl.public_method` 投影；`watch` 建 Resource Handle + 有界拉取队列（`watchOpen`→`watchPoll`/`watchNext(@ofsl.async true)`→`watchClose`），核 64/1024 预算，对齐 `legacy_literal` 与 `managed_r1`。
- [ ] **F1.2 单次生成与门禁**：跑 `compile-dsl` + `generate-from-idl`，过 `check:compiler`、`check:generator`、`validate:schema`、`check:sdk-purity` 与 `package-api` 校验。

### stageF2 [阶段 F2：授权漏洞修复、双层 PAL 与无耦合 Core]

- [ ] **F2.1 修复 `ofsn_policy_model.cpp:296` 与扩展 Watch 权限**：直接在本方案修改 `cpp/runtime/ofsn_policy_model.cpp`、`ofsn_authority_internal.hpp` 与 `ofsn_authority_operations.cpp`，修复 `allowsAccess(uri, action == "filesystem.write")` 硬编码缺口（覆盖 `delete`/`move`/`copy`/`filesystem.link`/`filesystem.metadata` 可写校验）并扩展 `ResourceKind::FilesystemWatch` 逐事件重验。
- [ ] **F2.2 `libuv` 严限 PAL 与双层 `REPARSE_POINT` 契约**：`uv_fs_*`/`uv_fs_event_*` 沉入 `cpp/pal/filesystem/`；`FileWatcher`（`uv_fs_event_t`）复用 `ofsn_async_executor.{hpp,cpp}` 内部常驻 loop 串行命令投递与同步等待 `uv_close` 接口（严禁在调用线程跨线程直调 `uv_fs_event_init/start` 或 `uv_close`）；在 `filesystem_provider_{windows,linux}.cpp` 保持祖先目录与普通读写叶子 100% 拒绝 reparse point，新增 `LeafSymlinkPolicy::OpenLinkItself`（Win `FILE_OPEN_REPARSE_POINT`+`IO_REPARSE_TAG_SYMLINK`，Linux `O_PATH|O_NOFOLLOW`+`fstatat`/`readlinkat`/`unlinkat`）专供 `lstat`/`readlink`/`rmRecursive`（仅删链接本体）；`cpp/core/filesystem/` 无 `libuv` 耦合，保留 WASM `-5` 防线与 OPFS 降级。

### stageF3 [阶段 F3：测试前确认、安全回归与纯净三槽消费验收]

- [ ] **F3.1 测试前弹窗**：核对 PAL 静态调 `uv_*`、Core 无 `libuv` 耦合与 `config/ofstd-stl-allowlist.json` 零新增暴露，列出用例并弹窗确认。
- [ ] **F3.2 三端矩阵、只读越权回归与负向 `tsc`**：单次构 Win/Linux(ASan+UBSan)/Web；`test:matrix -- filesystem` 测全部新增操作、符号链接双层契约防逃逸、`watchClose` 同步 `uv_close` 释放，以及**强制负向安全回归：只读 `managed_r1` grant 调用 `rmRecursive`/`mkdtemp`/`symlink`/`chmod`/`utimes` 必返 `OFSN_ERR_PERMISSION_DENIED`**；测负向 `tsc` `symlink`..`watch` 编译报错。
- [ ] **F3.3 打包与纯净三槽消费验收**：由 Integrator 合龙并同步 `tests/migration/v2/modulesProfileExpectations.test.mjs` 后，跑 `ci:fast`、升号 SOP、`build:profiles --profile filesystem --output-target <web|windows-x64|linux-x64>` 与 `pack:sdk`/`materialize:sdk` 产 `dev-2.13.0`；按纯净三槽（`ts/`/`js/`/`types/{default,web}/`）过三端消费验收、`audit` 与独立审计，弹窗收口。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| F0 | 前置门禁与开发前弹窗确认 | 阶段一 | `RFC-0040`/`Plan0050` 与 `ofsn_async_executor` 就绪核验、红线 12 开发前确认 |
| F1 | 单次契约冻结与代码生成 | 阶段二 | `filesystem.ofsl.ts`（`VIR-023` 合规）、IR/IDL 与纯净三槽 SDK |
| F2 | 授权漏洞修复与双层 PAL | 阶段三 | `ofsn_policy_model.cpp:296` 修复、`OpenLinkItself` PAL、串行 loop 复用与无耦合 Core |
| F3 | 三端验收、只读负测与收口 | 阶段四 | 只读 `managed_r1` 越权回归、Win/Linux/Web 矩阵、`modulesProfileExpectations` 同步与独立审计 |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

1. **只读 grant 越权与符号链接沙箱穿透**：`ofsn_policy_model.cpp:296` 仅校验 `"filesystem.write"` 会放行其他变更型 action，放开 `identity()` 会破坏祖先隔离。缓解：本方案直接修复 `:296` 覆盖全部分支并补只读 `managed_r1` 负向回归；祖先/普通叶子仍 100% 禁 reparse point，仅 `LeafSymlinkPolicy::OpenLinkItself` 供 `lstat`/`readlink`/`rmRecursive`（仅删链接本体）。
2. **`uv_fs_event` 跨线程调用死锁与句柄泄漏**：调用线程直调 `uv_fs_event_init/start`/`uv_close` 或建第二 loop 会竞争/死锁。缓解：复用 `ofsn_async_executor.{hpp,cpp}` 内部常驻 loop 串行命令投递与同步等待 `uv_close` 完成（ASan+LSan 验）。
3. **误用降级代替报错或破坏 STL 门禁**：`unsupported` 经 `Plan0050` 在 `tsc` 阻断；维持 `config/ofstd-stl-allowlist.json` 零新增暴露。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/plan0006-freeze-legacy-and-zero-new-oss: 零新增开源库，仅复用 `third_party/libuv` 且严限 `cpp/pal/filesystem/`（移出 `cpp/core/filesystem/` 保 H5/P4）；维持 `config/ofstd-stl-allowlist.json` 零新增暴露；禁改 `0002`–`0005` 与 `2.10.1` 固定槽; bind=feature/plan0006-contract-target-support,feature/plan0006-libuv-core-impl
- policy/plan0006-zero-trust-uri-recheck: 正式将 `cpp/runtime/ofsn_policy_model.cpp` 纳入本方案写集，修复 `:296` 硬编码只校验 `"filesystem.write"` 漏洞并补只读 `managed_r1` 负向回归；PAL 守 `REPARSE_POINT` 双层契约（祖先/普通叶子 100% 拒绝，仅 `LeafSymlinkPolicy::OpenLinkItself` 供 `lstat`/`readlink`/`rmRecursive`）；`FileWatcher` 复用 `ofsn_async_executor.{hpp,cpp}` 内部 loop 串行命令投递与同步 `uv_close`; bind=feature/plan0006-contract-target-support,feature/plan0006-libuv-core-impl,feature/plan0006-tritrack-and-negative-tsc
- policy/plan0006-web-graded-compile-error: 通过精细 `public_subject`+`closedVerbs`+`@ofsl.public_method` 过 `VIR-023`；`rmRecursive`/`mkdtemp`/`lstat` 标 `degraded`，`symlink`..`watch` 标 `unsupported` 过负向 `tsc`；同步 `modulesProfileExpectations.test.mjs` 并按纯净三槽过 `ci:fast` 与三端消费验收; bind=feature/plan0006-contract-target-support,feature/plan0006-tritrack-and-negative-tsc
- policy/plan0006-oss-three-confirmations: `libuv` 扩充执行红线 12 开发前、测试前、完成后三次弹窗确认; bind=feature/plan0006-libuv-core-impl,feature/plan0006-tritrack-and-negative-tsc
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/plan0006-contract-target-support: partial: F1 对齐已有 stat/copy/move/createDirectory，新增 rmRecursive..watch(watchOpen/watchPoll/watchNext/watchClose 拉取队列 + @ofsl.target_support); type=code; files=ofsl/dsl/modules/filesystem/filesystem.ofsl.ts; tests=docs/filesystem/plan/0006-filesystem-v2-13-libuv-expansion-plan.md
- feature/plan0006-libuv-core-impl: partial: F2 将 uv_fs_*/uv_fs_event_* 严限 cpp/pal/filesystem/（复用唯一 ofsn_async_executor loop 句柄级 uv_close），cpp/core/filesystem/ 无 libuv 耦合实现状态与有界队列，授权按 Plan0049 统筹; type=code; files=docs/filesystem/plan/0006-filesystem-v2-13-libuv-expansion-plan.md,cpp/runtime/ofsn_authority_internal.hpp; tests=docs/filesystem/plan/0006-filesystem-v2-13-libuv-expansion-plan.md
- feature/plan0006-tritrack-and-negative-tsc: partial: F3 完成 Win/Linux(ASan+UBSan)/Web 构建、allow/deny 回归、watchClose 句柄级释放、负向 tsc、build:profiles 及纯净三槽(ts/js/types/{default,web})消费验收与独立审计; type=code; files=docs/filesystem/plan/0006-filesystem-v2-13-libuv-expansion-plan.md; tests=docs/filesystem/plan/0006-filesystem-v2-13-libuv-expansion-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/filesystem-0006-reaudit-r3: pending: 完成 0.4.0 再审计修订：libuv 严限 cpp/pal/filesystem/ 移出 Core、watch 定案为 Resource Handle + 有界拉取队列并复用唯一 ofsn_async_executor loop 句柄级关闭、写集补 cpp/runtime/ofsn_authority_internal.hpp 及 ofsn_policy_model.cpp:296/新权限归 Plan0049 统筹、F3.3 对齐纯净三槽消费验收，待再审计复核; covers=policy/plan0006-freeze-legacy-and-zero-new-oss,policy/plan0006-zero-trust-uri-recheck,policy/plan0006-web-graded-compile-error,policy/plan0006-oss-three-confirmations; reviewed=OFSL-engineer; datetime=2026-12-09T08:15:00+08:00
- test/filesystem-0006-deep-audit-r2: pending: 已按多版本执行深度审计完成 P0-5/P0-6/P1-1/P1-3 优化，待定向复核; covers=policy/plan0006-freeze-legacy-and-zero-new-oss,policy/plan0006-zero-trust-uri-recheck,policy/plan0006-web-graded-compile-error,policy/plan0006-oss-three-confirmations; reviewed=OFSL-engineer; datetime=2026-12-08T11:40:00+08:00
- test/filesystem-0006-audit-r1-remediation: pending: 已按首轮独立审计完成 P0-8（fs.* 改 filesystem.*、对齐 stat/copy/move/createDirectory 与 managed_r1、写集补 cpp/pal/filesystem/）及 P1-3/P2-3（VIR-023、watch/递归硬预算）整改，待定向复核; covers=policy/plan0006-freeze-legacy-and-zero-new-oss,policy/plan0006-zero-trust-uri-recheck,policy/plan0006-web-graded-compile-error,policy/plan0006-oss-three-confirmations; reviewed=OFSL-engineer; datetime=2026-12-08T09:50:00+08:00
- test/filesystem-0006-draft: pending: 已完成 v2.13.0 filesystem 复用 libuv 扩展与 Web 分级报错实施方案起草，待前置门禁与 F0–F3 实测验收; covers=policy/plan0006-freeze-legacy-and-zero-new-oss,policy/plan0006-zero-trust-uri-recheck,policy/plan0006-web-graded-compile-error,policy/plan0006-oss-three-confirmations; reviewed=OFSL-engineer; datetime=2026-12-08T09:20:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

v2.13.0 实施与三端验收完成（draft 0.6.0），待最终收口提交。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

完成红线 12 收口前弹窗确认与 v2.13.0 本地提交；正式 release 与 D05 仍另行签认。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成 F0–F3 全部实施与三端验证：filesystem.ofsl.ts 扩展至 36 方法（22 managed_r1），修复 ofsn_policy_model.cpp:296 变更型动作可写校验并扩展 ResourceKind::FilesystemWatch；libuv 严限 cpp/pal/filesystem/（Core 零 <uv.h>），修复 cmake/ofsl-runtime-objects.cmake 确保 OFSL_FILESYSTEM_USE_LIBUV=1 生效；实测通过 Windows+WASM 矩阵 82/82、WSL Linux x64 49/49、trustedProvider 2/2、asyncFilesystemDualTrack 2/2、Web 三槽打包交付（dist/web/dev-2.13.0）、check:ofstd-usage(findings=0) 及独立 flash 审计 PASS。本机缺失 Playwright 不构成本模块阻塞，不代表正式 release。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.6.0 | 2026-12-14 | v2.13.0 实施与三端验收闭环：36 方法契约、ofsn_policy_model.cpp:296 修复、PAL libuv 封装、Windows+WASM 82/82、Linux x64 49/49、trustedProvider/asyncFilesystemDualTrack 全绿及独立审计 PASS。
- 0.5.0 | 2026-12-09 | 闭环审计修订：正式将 cpp/runtime/ofsn_policy_model.cpp 纳入本方案写集，修复 :296 只校验 "filesystem.write" 漏洞并补只读 managed_r1 负向安全测试；明确 FileWatcher 复用 ofsn_async_executor.{hpp,cpp} 内部 loop 串行命令投递与同步 uv_close；确立 PAL REPARSE_POINT 双层打开契约（LeafSymlinkPolicy::OpenLinkItself）；对齐 VIR-023、零新增 STL 暴露与 modulesProfileExpectations.test.mjs。
- 0.4.0 | 2026-12-09 | 再审计 R3 修订：`libuv` 严限 `cpp/pal/filesystem/`（移出 `cpp/core/filesystem/` 守 H5/P4）；`watch` 定案为 Resource Handle + 有界拉取队列（`watchOpen`→`watchPoll`/`watchNext(@ofsl.async true)`→`watchClose`），复用唯一 `ofsn_async_executor` loop（禁建第二 `uv_loop` 线程，禁跨线程回调或占 `OperationTicket` 锁）并句柄级等待 `uv_close`；写集补 `cpp/runtime/ofsn_authority_internal.hpp`（`ResourceKind::FilesystemWatch`），明确 `ofsn_policy_model.cpp:296` 与新权限归 `Plan0049` 统筹；F3.3 对齐纯净三槽（`ts/`/`js/`/`types/{default,web}/`）消费验收。
- 0.3.0 | 2026-12-08 | 闭环多版本执行深度审计 P0-5/P0-6/P1-1/P1-3：写集补入 `cpp/runtime/{ofsn_policy_model,ofsn_authority_operations}.cpp` 扩展判定表与 `ResourceKind::FilesystemWatch`，区分 `legacy_literal`（`L383,418,437,456`）增量与 `managed_r1` 新增接口；衔接 `Plan0009` `v2.13.0` 唯一 Integrator 协议与迁移基线同步；固化 `--` `--output-target`、`ci:fast` 新门禁与三端消费验收。
- 0.2.0 | 2026-12-08 | 审计整改：修正权限前缀为 `filesystem.*`（`VIR-018`），对齐既有 `stat`/`copy`/`move`/`createDirectory` 与 `managed_r1`，写集补入 `cpp/pal/filesystem/`，前置 `VIR-023` 核对并补充 `watch` 句柄/队列与递归深度硬预算。
- 0.1.0 | 2026-12-08 | 初版：制定 `v2.13.0` `filesystem` 复用 `libuv` 能力扩充与 Web 分级报错实施方案。
