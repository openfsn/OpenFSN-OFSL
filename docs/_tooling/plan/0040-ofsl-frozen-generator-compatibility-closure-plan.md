---
id: ofsl-frozen-generator-compatibility-closure-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: _tooling
version: "1.0"
datetime: "2026-09-19T19:00:05.290Z"
---

# title [OFSL frozen v1 兼容生成器与 CallbackScope 归一收口计划]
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

[SDK 制品共存与 Active Target 精确构建计划](./0034-sdk-artifact-coexistence-and-active-target-build-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

记录当前 9 文件跨 Generator、registry、schema、模板与工具链的最小修复边界，固定 frozen v1 IDL 安全路由与 CallbackScope namespace 生成合同，并把通用 Generator 修复与冻结 Node addon 资产缺失严格分成 GO 与 NO-GO。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前 Generator 的 v2 C++ public projection 会在同一 cpp namespace 的多个 owner 中重复发射 CallbackScope；显式 include-frozen 入口也需要从唯一 registry 读取可追溯 v1 IDL，不能把 active v2 IDL、绝对路径、越界路径或 reparse point 当作旧兼容输入。NodeNext 工具链还需要 @types/node。此次变更对应 9 个已存在的 dirty 文件，不能借文档门禁掩盖 v2 C ABI、IDL、C++ Core 或 frozen v1 C API/Native 资产的真实缺口。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

Generator、registry/schema、C++ SDK 模板、Node frozen compatibility、测试维护者和 OFSC 消费接入维护者；读者需要据此区分通用生成器修复已覆盖的范围、批量验收证据和 Node addon 仍然 blocked 的资产边界。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本计划只覆盖下列 9 文件及其文档证据：CallbackScope namespace 去重、frozenIdl registry 路由与路径安全、Node 类型开发依赖、对应负向/正向测试。不得修改 v2 C ABI、IDL、C++ Core、C API/Core/Native frozen v1 资产或另建第二套 registry、IDL loader、CallbackScope carrier。通用 Generator 修复可以 GO；Node addon/frozen v1 资产不齐只能 NO-GO。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

9 文件精确写集：1 generator/templates/cpp_sdk/sdk.hpp.ejs：按 cppNamespace 首次声明 CallbackScope；2 ofsl/registry/modules.json：登记 crypto 的 frozenIdl；3 ofsl/schema/modules.v1.schema.json：允许 frozenIdl 字段；4 package.json：增加 @types/node 开发类型；5 scripts/generator/generate-from-idl.mjs：向 IDL 路径解析传递 includeFrozen 选项；6 scripts/generator/lib/emit-context-v2-projection.mjs：生成 namespace 去重标志；7 scripts/generator/load-sdk-targets.mjs：实现 frozenIdl v1 安全校验；8 tests/build/frozen-sdk-policy.test.mjs：补 frozen 路由、路径、reparse、稳定错误和权限 seam；9 tests/generator/v2CppProjectionTypeGraph.test.mjs：补 CallbackScope namespace 图验证。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

Batch A 文档与边界冻结；Batch B 仅保留上述 9 文件的通用 Generator/registry/schema/template/tooling 修复；Batch C 批量运行 RED/GREEN 与既有公共门禁；Batch D 记录 GO/NO-GO：通用 Generator 修复可独立 GO，Node addon/frozen v1 C API/Core/Native 资产缺失保持 NO-GO。不得通过删除失败样本、改预期、改 v2 C ABI/IDL/Core 或补第二套底层实现获得通过。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

A｜范围与合同冻结｜当前批次｜0040 PlanV1、9 文件清单、CallbackScope/frozenIdl 安全合同；B｜实现闭合｜当前 dirty batch｜9 文件最小修改；C｜批量验收｜待主代理复核｜18/18、38/38、check:generator、ci:tooling 19 stages、schema/error/template/registry、diff check；D｜资产判定｜持续 blocked｜generate crypto --include-frozen 因 auth unsupported，Node addon/frozen v1 C API/Core/Native 资产不得误报 GO。

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

CallbackScope 若按 owner 而非 cppNamespace 发射会造成同命名空间重复定义；frozenIdl 若直接拼接 registry 字符串会引入绝对路径、越界路径、符号链接/junction 越界、目录或 active v2 IDL 误用；测试 seam 只能在创建 link 权限不足时使用，其他错误必须重新抛出；@types/node 只能解决工具链类型依赖，不能伪造 Node addon；generate --include-frozen 的 auth unsupported 是已知真实阻塞，不能通过 fallback、复制 v1 资产或修改 v2 ABI 绕过。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/no-v2-abi-idl-core-change: 本计划不得改 v2 C ABI、IDL、C++ Core 或生成语义；bind=feature/callback-scope-namespace,feature/frozen-idl-routing
- policy/callback-scope-namespace-unique: 每个 cppNamespace 只由第一个 public owner 声明 CallbackScope，后续 owner 复用声明；bind=feature/callback-scope-namespace
- policy/frozen-idl-root-boundary: frozenIdl 必须是 registry root 内的相对普通文件，realpath 仍在 root 内，并拒绝 drive、UNC、越界、目录和 reparse 越界；bind=feature/frozen-idl-routing
- policy/frozen-idl-v1-only: includeFrozen 只能读取模块匹配且版本符合 frozen v1 的 IDL，默认 active 路径不改变；bind=feature/frozen-idl-routing
- policy/stable-frozen-errors: 路径、JSON、模块和版本错误必须返回稳定脱敏 frozenIdl 错误，不泄露绝对路径或 JSON parser 位置；bind=feature/frozen-idl-routing
- policy/no-frozen-asset-fallback: v1 C API/Core/Native/Node addon 资产缺失或 auth unsupported 时保持 blocked/NO-GO，不复制资产、不改 v2 ABI、不静默降级；bind=feature/node-addon-frozen-assets
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/callback-scope-namespace: partial: CallbackScope 已按 cppNamespace 统一首个 public owner 声明并复用；代码变更待批量 GREEN 证据。; type=code; files=generator/templates/cpp_sdk/sdk.hpp.ejs,scripts/generator/lib/emit-context-v2-projection.mjs; tests=tests/generator/v2CppProjectionTypeGraph.test.mjs
- feature/frozen-idl-routing: partial: frozenIdl 已改为 registry 驱动并执行相对路径、仓库内 realpath、常规文件、JSON 与 v1 IDL 校验；批量 GREEN 证据待补。; type=code; files=ofsl/registry/modules.json,ofsl/schema/modules.v1.schema.json,scripts/generator/generate-from-idl.mjs,scripts/generator/load-sdk-targets.mjs; tests=tests/build/frozen-sdk-policy.test.mjs
- feature/node-tooling-types: partial: @types/node 已纳入 NodeNext 工具链；check:generator 与 ci:tooling 的 19 stages 尚待本轮批量证据。; type=config; files=package.json; tests=check:generator,ci:tooling
- feature/batch-generator-acceptance: pending: 批量复核 18/18、38/38、check:generator、ci:tooling 19 stages、schema/error/template/registry 与 diff check; type=test; files=tests/build/frozen-sdk-policy.test.mjs,tests/generator/v2CppProjectionTypeGraph.test.mjs; tests=tests/build/frozen-sdk-policy.test.mjs,tests/generator/v2CppProjectionTypeGraph.test.mjs
- feature/node-addon-frozen-assets: blocked: frozen v1 C API/Core/Native/Node addon 资产及 auth capability 尚未公开可用; type=code; files=baseline/idl/0.1.0/crypto.json,cpp/c_api,cpp/core,build/native; tests=scripts/generator/generate-from-idl.mjs
## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/red-baseline: pending: RED 负向合同固定为路径越界、Windows drive/UNC、缺失/目录/非法 JSON、模块不匹配、v2 IDL 版本、缺 frozenIdl、symlink/junction realpath 越界、非权限 link 错误重新抛出；本轮文档代理未代替主代理实跑。; covers=policy/frozen-idl-root-boundary,policy/frozen-idl-v1-only,policy/stable-frozen-errors; reviewed=OFSL doc agent; datetime=2026-09-20T16:04:00+08:00
- test/callback-scope-green: pending: GREEN 需主代理批量复核 CallbackScope namespace 归一，目标 38/38；不得改 v2 C ABI、IDL 或 Core。; covers=policy/callback-scope-namespace-unique,policy/no-v2-abi-idl-core-change; reviewed=OFSL doc agent; datetime=2026-09-20T16:03:00+08:00
- test/frozen-policy-green: pending: GREEN 需主代理批量复核 frozenIdl 路由与安全策略，目标 18/18；覆盖 schema、error registry、registry 路由与 diff check。; covers=policy/frozen-idl-root-boundary,policy/frozen-idl-v1-only,policy/stable-frozen-errors; reviewed=OFSL doc agent; datetime=2026-09-20T16:02:00+08:00
- test/tooling-gates: pass: focused frozen policy 18/18 与四组 Node 测试合计 38/38 均 exit0；npm run emit:generator exit0 生成 756 个模板产物、26 个模块，随后 npm run check:generator exit0 且 stale 从 12 清零；npm run ci:tooling exit0，19 stages，约 92.4s；validate:schema、check:error-registry、check:generator-template-contracts、check:sdk-target-registry、git diff --check 均 exit0。; covers=policy/no-v2-abi-idl-core-change,policy/no-frozen-asset-fallback; reviewed=OFSL acceptance reviewer; datetime=2026-09-20T03:56:18+08:00
- test/frozen-node-addon: blocked: node scripts/generator/generate-from-idl.mjs --module crypto --include-frozen exit1，原因是 direct status auth unsupported；frozen v1 C API/Core/Native/Node addon 资产缺失，保持 NO-GO，不复制资产、不改 v2 ABI、不静默 fallback。GO 仅限 CallbackScope、frozenIdl 路由/路径安全与生成器 tooling，不包含 Node addon 恢复。; covers=policy/no-frozen-asset-fallback; reviewed=OFSL acceptance reviewer; datetime=2026-09-20T03:52:22+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

文档已创建，9 文件实现处于 dirty batch；受管文档内容和门禁正在收口，通用 Generator 修复与 Node addon/frozen asset 结论分层。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

为当前 9 文件变更建立唯一可审计计划，记录 CallbackScope namespace 合同、frozenIdl root/v1 安全合同、批量 RED/GREEN 门禁和真实 blocked 边界；不把 Node addon 资产缺失误报为通用 Generator 通过。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已确认 9 文件精确写集和不得改 v2 C ABI/IDL/Core 的范围；已记录 18/18、38/38、check:generator、ci:tooling 19 stages、schema/error/template/registry、diff check 作为批量验收项，其中未由本文档代理重跑的条目保持 pending；generate crypto --include-frozen 因 auth unsupported，frozen v1 C API/Core/Native/Node addon 仍 blocked；当前最高声明为通用 Generator 修复 GO 候选、Node addon NO-GO。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

1.0｜2026-09-20｜创建受管 PlanV1，冻结 9 文件范围、CallbackScope namespace 与 frozenIdl 安全合同，登记批量验收项和 Node addon/frozen asset blocked 边界。
