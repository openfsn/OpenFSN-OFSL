---
id: ofsl-tooling-module-capability-matrix-test-template
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: docs
version: "1.0"
datetime: "2026-06-29T00:00:00+08:00"
---

# title [模块能力矩阵测试接入模板]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**地位**：工具链执行卡模板；不是架构 SSOT，不替代 `docs/architecture/*`、`SPEC-*` 或 `META-Acceptance.md`。
**适用范围**：任何白名单模块新增公开能力时，按统一模板接入 `ofsl/registry/modules.json`、`tests/modules/<module>/vectors/*.json` 与 `npm run test:matrix -- <module>`。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级开发文档 |
| `overview` | 目的、背景、读者和范围边界 |
| `scope` | 本模板覆盖的注册、向量、脚本和文档落点 |
| `implementationPlan` | 新增能力接入步骤、向量模板和命令 |
| `timeline` | 推荐执行阶段 |
| `risks` | 风险与缓解 |
| `featureList` | 可追踪交付面 |
| `structuredRules` | 执行硬约束 |
| `acceptanceRecords` | 模板验收记录 |
| `currentStatus` | 当前阶段与进度 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](../../development/README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本文定义“新增公开能力如何接入通用矩阵测试”的固定模板，避免后续功能又新增一套模块专用红绿脚本。新增能力必须把正向绿向量、失败红向量和 adapter 覆盖都落入现有 matrix runner 与 SDK target registry 闭合链路。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`crypto` 已落地 `tests/framework/matrix-runner.mjs`、`tests/framework/adapters/registry.mjs`、`ofsl/registry/sdk-targets.json`、`ofsl/registry/modules.json` 与 `tests/modules/crypto/vectors/*.json`。2026-06-29 的 AES-192、CTR、CCM、ChaCha20、Poly1305、ChaCha20-Poly1305 扩展已证明红绿用例可以进入通用 matrix 向量仓，但执行和文档口径仍需要统一为 `npm run test:matrix -- <module>`。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 模块开发者、测试维护者、SDK target 维护者和 AI 协作代理。读者应能按本文新增公开方法，并知道必须修改哪些注册表、向量文件、文档记录和验证命令。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

| 覆盖 | 不覆盖 |
|---|---|
| 新增公开方法的 matrix 向量接入模板 | 不新增 H1-H5 / P1-P15 |
| `modules.json` / `matrix.manifest.json` 同步关系 | 不替代 L0 C++ Core coverage / sanitizer |
| `smoke.json` / `attack.json` 红绿向量最小要求 | 不把 JSON 向量升格为第二契约源 |
| `npm run test:matrix -- <module>` 通用命令口径 | 不保留模块专用重复 runner 作为主入口 |

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 路径 | 动作 | 说明 |
|---|---|---|
| `ofsl/dsl/modules/<module>/<module>.ofsl.ts` | 按需修改 | 新增公开能力唯一书写面 |
| `ofsl/registry/modules.json` | 按需修改 | 新模块或 target/tier 变化时登记 matrix profile |
| `tests/modules/<module>/vectors/smoke.json` | 必改 | 每个新增公开方法至少 1 条正向向量 |
| `tests/modules/<module>/vectors/attack.json` | 必改 | 每个新增失败语义至少 1 条红向量 |
| `tests/modules/<module>/matrix.manifest.json` | 由同步脚本维护 | 过渡期 manifest 必须与 `modules.json` 一致 |
| `docs/<module>/plan/*.md` 或历史执行卡 | 必改 | 记录功能、验收命令和剩余风险 |
| `tests/framework/**` | 默认禁止修改 | 只有新增 adapter 能力时才改通用框架 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### capabilityFlow [能力接入流程]

| 步骤 | 动作 | 验收 |
|---|---|---|
| 1 | 从 `.ofsl.ts` add-only 新增公开方法 | `npm run check:compiler` |
| 2 | 通过 Compiler / Generator 更新 IR、IDL、C API、SDK 产物 | `npm run check:generator` |
| 3 | 在 C++ Core 唯一实现层补语义 | 目标方法进入 Native / WASM 同源构建 |
| 4 | 在 `smoke.json` 写正向绿向量 | `npm run test:matrix -- <module> -- --suite=smoke --adapter=node` |
| 5 | 在 `attack.json` 写失败红向量 | `npm run test:matrix -- <module> -- --suite=attack --adapter=node` |
| 6 | 确认 matrix profile 来自注册表 | `npm run sync:matrix-manifest -- <module> --check` 与 `npm run check:sdk-target-registry` |
| 7 | 跑跨 adapter 矩阵 | `npm run test:matrix -- <module> -- --build` |
| 8 | 跑聚合门禁 | `npm run ci` |

### vectorMinimum [向量最小集]

| 能力类型 | `smoke.json` 最小要求 | `attack.json` 最小要求 |
|---|---|---|
| 确定性函数 | 1 条固定输入 / 固定输出 | malformed payload 或非法参数 |
| 加密函数 | 1 条固定输入 / 长度或固定 wire 断言 | 短 key、非法 nonce、非法 AAD 长度等 |
| 解密函数 | 1 条固定 wire / 固定明文 | tag flip、短 payload、malformed ciphertext |
| 随机函数 | 长度 / 格式断言 | 非法长度、超过上限 |
| 签名 / 验证 | 固定 key / message / signature | malformed key、签名翻转、曲线不支持 |

### commandTemplate [命令模板]

带 `--adapter` / `--suite` / `--id` / `--build` 等 runner flag 时，npm 10 / PowerShell MUST 使用第二个 `--` 把参数传给 `matrix-runner`；否则 flag 会被 npm 包装层吞掉并可能误跑全矩阵。

| 场景 | 命令 |
|---|---|
| 单 adapter 正向调试 | `npm run test:matrix -- <module> -- --suite=smoke --adapter=node` |
| 单 adapter 红向量调试 | `npm run test:matrix -- <module> -- --suite=attack --adapter=node` |
| 指定向量调试 | `npm run test:matrix -- <module> -- --id=<vector-id> --adapter=node` |
| 构建并跑全矩阵 | `npm run test:matrix -- <module> -- --build` |
| 兼容旧别名 | `npm run test:matrix:<module>` MUST 只委托到 `npm run test:matrix -- <module>` |

### reportingTemplate [汇报模板]

| 必报项 | 格式 |
|---|---|
| 新增方法 | 方法列表来自 IDL / DSL |
| 向量位置 | `tests/modules/<module>/vectors/smoke.json` 与 `attack.json` |
| 注册配置 | `ofsl/registry/modules.json` + `matrix.manifest.json` 同步状态 |
| 验收命令 | 优先写 `npm run test:matrix -- <module>`，模块薄入口仅作兼容说明 |
| 边界 | 区分 matrix smoke、L0 Core coverage、release gate |

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 交付物 |
|---|---|---|
| T0 | 模板落地 | 本文档、README 路由 |
| T1 | crypto 现有红绿向量口径收敛 | `test:matrix:crypto` 委托通用 runner，文档更新 |
| T2 | 后续模块复用 | 新模块只新增 manifest / vectors / docs，不复制 runner |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| 新能力只写专用脚本 | 后续模块无法复用 | PR 必查 `tests/modules/<module>/vectors/*.json` |
| `matrix.manifest.json` 与 `modules.json` 漂移 | adapter/tier 口径失真 | `sync:matrix-manifest --check` 与 `check:sdk-target-registry` |
| 把 Node 对照逻辑写进 adapter | 违反 P4，测试层重写算法 | adapter 只能调用生成 SDK / binding |
| 只跑单 adapter | 跨语言一致性未证实 | 完成声明必须含 `test:matrix -- <module>` 或明确未完成 |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/capability-matrix-template: done: 新增公开能力接入 matrix / registry 的通用模板; type=doc; files=docs/_tooling/plan/0004-module-capability-matrix-test-template.md; tests=docs/_tooling/plan/0004-module-capability-matrix-test-template.md
- feature/crypto-redgreen-template-alignment: pending: crypto 既有红绿向量入口统一为 `npm run test:matrix -- crypto`; type=config; files=package.json,docs/development/modules/_tooling/matrix-test-framework.md,docs/development/modules/crypto/crypto-algorithm-gap-closure.md; tests=package.json

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/use-generic-matrix-entry: 新增能力验收 MUST 优先使用 `npm run test:matrix -- <module>`，模块专用脚本只能作为薄兼容入口; bind=feature/capability-matrix-template,feature/crypto-redgreen-template-alignment
- policy/vector-single-source: 红绿用例 MUST 写入 `tests/modules/<module>/vectors/*.json`，禁止为同一能力新增第二套 adapter 专用测试脚本; bind=feature/capability-matrix-template
- policy/registry-manifest-sync: `ofsl/registry/modules.json` 与 `tests/modules/<module>/matrix.manifest.json` MUST 通过同步脚本和闭合门禁保持一致; bind=feature/capability-matrix-template
- policy/no-adapter-oracle: matrix adapter MUST 只调用生成 SDK / binding，不得实现或对照 Core 算法; bind=feature/capability-matrix-template

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/capability-matrix-template-doc: pass: 模板已定义新增公开能力的 registry、manifest、smoke/attack 向量、通用 runner 命令和汇报口径; covers=policy/use-generic-matrix-entry,policy/vector-single-source,policy/registry-manifest-sync,policy/no-adapter-oracle; reviewed=Codex; datetime=2026-06-29T00:00:00+08:00
- test/crypto-redgreen-template-alignment: pending: 待本轮代码与文档改动完成后复验 `sync:matrix-manifest --check`、`check:sdk-target-registry` 与 `test:matrix -- crypto`; covers=policy/use-generic-matrix-entry,policy/vector-single-source,policy/registry-manifest-sync; reviewed=Codex; datetime=2026-06-29T00:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active；模板已落地，正在同步 crypto 既有红绿向量的通用 runner 入口和文档口径。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是让后续新增公开能力只改 DSL / Core / vectors / registry / docs，不再新增第二套测试 harness。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成模板定义。待处理：本轮完成 `package.json`、matrix 框架执行卡、crypto 执行卡和 AGENTS 开发工程师模式同步，并用真实命令验证。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0 | 2026-06-29 | 首版：新增公开能力 matrix / registry 接入模板，要求红绿向量进入 `tests/modules/<module>/vectors/*.json` 并通过 `npm run test:matrix -- <module>` 验收。
