---
id: ofsl-shared-typescript-link-build-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: _tooling
version: "1.1"
datetime: "2026-10-01T01:55:24Z"
---

# title [OFSTD 1.0.0 受控 TypeScript 链接构建计划]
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

[主链路实现加固计划](./0005-main-pipeline-implementation-hardening-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

为 OFSTD 1.0.0 完整 SDK 分发构建提供受控的同仓 TypeScript 链接依赖入口，随后执行正式 pack、materialize 与 fresh/offline consumer 验收。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

SDK builder 当前要求 TypeScript compiler 与包根 realpath 留在候选 checkout 内；detached worktree 通过合法包链接复用同仓已安装 TypeScript 时会被拒绝。本计划只解决显式来源绑定、包身份/metadata/bin 精确验证，以及 fresh consumer 环境隔离。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL build-sdk、工具链测试与 fresh/offline consumer gate 的维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

只改 TypeScript 本地 resolver、其 focused tests，以及 fresh consumer 环境对 builder-only 来源变量的隔离。正式 external-managed lane 四个环境变量、hash 与 regular-tree 验证保持原样；不迁移 npm@10.9.2、不安装或复制依赖、不改 DSL/API/registry/Plan0042、历史制品、系统 PATH 或 Junction 目标。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 类型 | 路径 | 说明 |
|---|---|---|
| 修改 | `scripts/sdk/build-sdk.mjs` | 仅受控 TypeScript 来源解析职责 |
| 新增 | `scripts/sdk/typescript-source.mjs` | 校验同仓 Git common-dir 与共享包、compiler 精确身份 |
| 修改 | `tests/ofstd/release/reproducible-build-toolchain.test.mjs` | resolver 正反例与身份边界 |
| 修改 | `tests/ofstd/release/fresh-offline-consumers-io.mjs` | builder/consumer env 边界 |
| 修改 | `tests/ofstd/release/check-fresh-offline-consumers.mjs` | consumer 子进程环境边界 |
| 修改 | `tests/ofstd/release/fresh-offline-consumers-integration.test.mjs` | producer 保留、所有 consumer 子进程清除变量 |
| 修改 | `docs/development/README.md` | 增加本计划路由入口 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] 先写 RED：仅允许显式 `OPENFSN_SOURCE_REPO_ROOT` 绑定同仓 Git common-dir 来源；候选 TypeScript 链接 realpath 必须精确匹配来源已安装包，并校验包 `name`、`version`、`bin` 与所选 compiler 的精确绑定；禁止自动安装。
- [x] 覆盖来源缺失、Git common-dir 不同、链接包逃逸、metadata/bin 身份不匹配、畸形 package 等 fail-closed 负例；默认本 checkout 解析行为保持不变。
- [x] `sdk-package-materialization` 是 fresh/offline 命令表首个 producer；该命令保留 builder-only 来源绑定。其后的 fresh consumer 命令及 checker 内的 npm、JS、CMake、C 与 C++ consumer 子进程剥离 `TYPESCRIPT_EXTERNAL_ENV_KEYS`、`MANAGED_TOOLS_ROOT_ENV_KEY`、`SOURCE_REPO_ROOT_ENV_KEY` 对应六键，并用 focused tests 证明 producer 保留、consumer 清除。
- [x] 按 RED→GREEN 完成最小同仓 TypeScript resolver；external-managed lane 的四环境变量、hash、regular-tree 与 `temp/tools` 验证保持原样。
- [x] 按 RED→GREEN 完成 fresh consumer 环境隔离；producer 与 consumer 的环境边界已分别验证，完整 `ci:tooling` 已通过。
- [x] 主代理已运行 `node --test --test-reporter=spec tests/ofstd/release/fresh-offline-consumers-integration.test.mjs tests/ofstd/release/reproducible-build-toolchain.test.mjs`（41/41、0 skip、exit 0）及 `npm run ci:tooling`（20 stages PASSED、exit 0）；真实 C/C++ fixture configure/build 与双程序运行、TypeScript CompilerAPI 产出 JS 和 `.d.ts` 均通过。
- [ ] 改动进入新的 clean HEAD 后，核对本轮临时 worktree 无受管改动，保留共享依赖链接；只运行一次 `node tests/ofstd/release/check-fresh-offline-consumers.mjs --version 1.0.0 --module ofstd --delivery-root temp/sdk-current`。该入口复用唯一 pack、materialize、版本同步及离线消费链，不另跑 profile 构建或重复 pack；保留主工作区原 `dist/sdk` 的 id-profile 2.9.0 manifest 和旧 OFSTD tgz。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| 方案审核 | 审核本计划边界后进入 HEAD | 由主代理安排 | active Plan0044 |
| 实施验证 | RED→GREEN、focused tests、tooling gate | 审核通过后 | 受控 resolver 与隔离测试 |
| 候选构建 | 使用实现后的 clean HEAD 进行真实 SDK 构建 | 代码合入后 | 独立候选构建记录 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

realpath/Junction 可能使候选依赖越出 checkout；只对显式声明且 Git common-dir 一致的来源开放严格包身份验证。共享来源只供 producer 构建使用，fresh consumer 必须清除相关 builder-only 键，否则验收环境不再隔离。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/explicit-source-binding: 共享 TypeScript 仅接受显式 `OPENFSN_SOURCE_REPO_ROOT`；声明根须为真实普通 checkout，候选与来源的 canonical Git common-dir 精确相等；候选 TypeScript realpath 须精确对应该来源的 `node_modules/typescript` realpath，来源缺失、异仓或路径漂移时拒绝; bind=feature/shared-typescript-source
- policy/compiler-package-identity: 校验链接包 `name`、`version`、`bin` 与所选 compiler 的精确绑定，禁止自动安装; bind=feature/shared-typescript-source
- policy/formal-lane-preserved: external-managed 四环境变量、hash、regular-tree 与 `temp/tools` 验证保持不变; bind=feature/shared-typescript-source
- policy/consumer-env-isolation: producer 保留 builder-only 键；fresh consumer 的 npm install、JS smoke、CMake configure/build、C/C++ executable 子进程均移除现有四个 `OPENFSN_TYPESCRIPT_*`、`OPENFSN_MANAGED_TOOLS_ROOT` 与 `OPENFSN_SOURCE_REPO_ROOT`，其他 PATH/CMake/toolchain 环境保持原样; bind=feature/fresh-consumer-isolation
- policy/no-historical-side-effects: 不复制依赖、不改 package manager/PATH/Junction 目标/Plan0042 或历史制品; bind=feature/shared-typescript-source

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/shared-typescript-source: done: 仅从显式绑定的同仓包受控复用 TypeScript，并核验精确包身份与 compiler；resolver focused、41 项整合测试及 `ci:tooling` 通过; type=code; files=scripts/sdk/build-sdk.mjs,scripts/sdk/typescript-source.mjs; tests=tests/ofstd/release/reproducible-build-toolchain.test.mjs
- feature/fresh-consumer-isolation: done: producer 保留来源绑定，fresh consumer 的 npm、JS、CMake、C 与 C++ 子进程清除 builder-only 六键；focused、41 项整合测试及 `ci:tooling` 通过; type=code; files=tests/ofstd/release/fresh-offline-consumers-io.mjs,tests/ofstd/release/check-fresh-offline-consumers.mjs; tests=tests/ofstd/release/fresh-offline-consumers-integration.test.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/combined-focused-tooling-pass: pass: 整合测试 41/41、0 skip、exit 0；`npm run ci:tooling` 20 stages PASSED、exit 0；C/C++ fixture 构建和双程序运行、TypeScript CompilerAPI 生成 JS/`.d.ts` 通过；pack-codegen-kit 写入本轮 `temp` 隔离目录，未覆盖历史制品; tests=tests/ofstd/release/reproducible-build-toolchain.test.mjs,tests/ofstd/release/fresh-offline-consumers-integration.test.mjs; covers=policy/explicit-source-binding,policy/compiler-package-identity,policy/consumer-env-isolation,policy/formal-lane-preserved,policy/no-historical-side-effects; reviewed=Codex-main; datetime=2026-10-01T01:55:24Z
- test/ofstd-sdk-1-0-0-delivery: pending: clean HEAD 上的完整 pack/materialize 与 fresh/offline consumer gate 待执行；保留既有 manifest 与历史 tgz; covers=policy/explicit-source-binding,policy/compiler-package-identity,policy/formal-lane-preserved,policy/consumer-env-isolation,policy/no-historical-side-effects; reviewed=Codex-main; datetime=2026-10-01T01:55:24Z
- test/fresh-consumer-portability-batch: fail: 首轮 41 项测试 38 通过、3 失败，源于 Windows mock 的 npm 参数和 `Path` 大小写假设；fixture 修复后 41/41 通过，首轮失败已关闭; covers=policy/consumer-env-isolation; reviewed=Codex-main; datetime=2026-10-01T01:47:54Z
- test/fresh-consumer-env-focused: pass: producer 保留来源绑定、consumer 剥离 builder-only 六键；TypeScript metadata 与 SemVer focused 各 1/1 通过; covers=policy/consumer-env-isolation,policy/compiler-package-identity; reviewed=Codex-test-agent; datetime=2026-10-01T01:43:48Z
- test/shared-typescript-focused: pass: 默认解析、显式同仓来源及 alias、跨 common-dir、链接逃逸和错误 package/compiler 身份等 4 项 resolver focused tests 通过；positive 用例先 RED 后 GREEN; covers=policy/explicit-source-binding,policy/compiler-package-identity; reviewed=Codex-implementer; datetime=2026-10-01T01:37:27Z
- test/shared-link-old-code-red: fail: 旧 clean HEAD `ccccfe01` 的同仓候选链接构建 exit 1；TypeScript package realpath 越出 checkout root，未进入构建; covers=policy/explicit-source-binding; reviewed=Codex-main+test-agent; datetime=2026-09-30T12:19:10Z

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

实施验证完成：两项实现 feature 的 focused 用例、41 项整合测试（41/41、0 skip）及 `ci:tooling`（20 stages PASSED）均通过；正式 clean HEAD pack/materialize/fresh offline consumer gate 尚未执行。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

在 clean HEAD 上完成 OFSTD 1.0.0 pack/materialize 与 fresh/offline consumer gate，并保护既有 id-profile 2.9.0 manifest 和 OFSTD 历史 tgz。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

shared resolver 的正反例、producer 保留来源绑定及 consumer 子进程剥离六键的 focused 用例通过；主代理整合测试 41/41、0 skip，真实 C/C++ fixture configure/build 和双程序运行、TypeScript CompilerAPI 输出 JS 与 `.d.ts` 均通过；`ci:tooling` 20 stages PASSED。首轮 38/41 的三项失败源于 Windows mock 参数与 `Path` 大小写假设，修复 fixture 后复验关闭。pack-codegen-kit 使用本轮 `OPENFSN_CODEGEN_KIT_ARTIFACT_DIR` 写入 `temp` 独立目录，未覆盖历史制品。正式 clean HEAD pack/materialize/fresh offline consumer gate 尚未执行。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1 | 2026-10-01 | 记录 focused、41 项整合测试与 `ci:tooling` 通过，并拆分 clean HEAD 正式消费门禁为待办。
- 1.0 | 2026-09-30 | 定义共享链接、消费者隔离及 1.0.0 完整分发验收边界。
