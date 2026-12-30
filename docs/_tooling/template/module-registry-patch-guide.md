---
id: ofsl-module-registry-patch-guide
protocol: aiep@1.0
template: UniversalV1
type: doc.universal
status: active
module: _tooling
version: "1.0"
datetime: "2026-07-03T00:00:00+08:00"
---

# title [模块 registry patch 指南]
> 要求：用一句话概括文档核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本文说明新增或扩展 OFSL 模块时如何更新 `modules.json`、`sdkTargets`、matrix tier 与包命名，并明确禁止手改 IR / IDL。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级计划 |
| `overview` | 目的、背景、读者与边界 |
| `mainContent` | 修改前检查、registry patch、target、matrix、包名和审查清单 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[0011-module-template-and-official-package-ecosystem-plan.md](../plan/0011-module-template-and-official-package-ecosystem-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

`ofsl/registry/modules.json` 是模块启用、SDK target 和 matrix tier 的机器可读入口。新增模块时必须让 registry、DSL、Generator 产物、测试和包命名对齐。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`crypto` 已启用多条 SDK target，但后续模块不能机械照抄。每个 target 都会增加 Generator、测试、包交付和维护成本，必须按宿主需求选择。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是模块开发者、SDK target 维护者、审查者和 AI 协作代理。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文是 patch 指南，不是机器 gate。`package.json.openfsn` schema、依赖树审计和 fresh install gate 属于后续 P2，不在本文实现。

## mainContent [正文]
> 要求：写出本文档的主体内容。必须围绕文档目的展开，至少包含核心事实、关键步骤、设计说明、决策依据、结论或可执行要求中的一种；不要只写占位句、泛泛背景或跳转到参考文档。

### preflight [修改前检查]

| 检查项 | 必须结论 |
|---|---|
| 模块白名单 | `crypto` / `storage` / `network` / `platform` / `filesystem` 内可继续；白名单外必须 RFC |
| 依赖边 | 新增业务模块依赖边必须 RFC |
| resource | 不跨模块引用 resource，不跨 `.wasm` 实例传句柄 |
| 权限 | 敏感操作先在 DSL / IDL 层声明 `attributes.requires` |
| 书写面 | 先改 `.ofsl.ts`，再生成 IR / IDL |

### modulesJson [modules.json patch 要点]

`modules.json` 必须声明模块启用状态、`sdkTargets`、matrix tier 和包交付状态；字段以当前 schema 和 registry 结构为准。

### sdkTargets [SDK target 选择]

| target | 启用条件 | 包 / 产物 |
|---|---|---|
| `ts` | 浏览器 / 同构 SDK 需要 WASM | `@openfsn/ofsl-<module>` |
| `node` | Node.js 需要 Native N-API | `@openfsn/ofsl-<module>-node` |
| `cpp_sdk` | C++ 消费者需要 Native SDK | `dist/cpp_sdk/<module>/` |
| `php` | PHP FFI 消费者明确需要 | `dist/php/<module>/` |
| `java` | JVM 消费者明确需要 | `dist/java/<module>/` |
| `python` | Python 消费者明确需要 | `dist/python/<module>/` |

新模块必须证明 target 有宿主和测试向量；不得为“看起来完整”启用无维护计划的 target。

### matrixTier [matrix tier 选择]

| tier | 含义 | 要求 |
|---|---|---|
| tier-1 | 合并和验收必须通过 | 当前模块承诺支持的核心 SDK |
| tier-2 | 可选或环境依赖路径 | 可 skip，但必须有原因和计划 |
| out-of-scope | 当前模块不承诺支持 | 不进入 registry target，不写成已支持 |

跨语言一致性至少覆盖 C++ Core 与 TS/WASM；新增 target 后用同一向量扩展 matrix。

### packageNames [包命名规则]

| 交付面 | 命名 |
|---|---|
| 浏览器 / 同构 TS SDK | `@openfsn/ofsl-<module>` |
| Node.js Native SDK | `@openfsn/ofsl-<module>-node` |
| PHP SDK | `openfsn/ofsl-<module>` |
| C++ SDK | `<Module>.hpp` / `<Module>.cpp` 作为 SDK surface |

Node.js 包必须带 `-node` 后缀，避免与 WASM 后端 TS 包混用。

### forbiddenEdits [禁止手改项]

禁止手改 IR / IDL / `dist/**`，禁止 SDK 重写核心语义，禁止在 C++ Core 补权限，禁止跨模块传 resource。正确做法是回到 `.ofsl.ts`、Generator 模板、C++ Core 或 RFC。

### reviewChecklist [审查清单]

- [ ] 模块在白名单内；否则已附 RFC。
- [ ] `sdkTargets` 只包含本模块承诺维护的 target。
- [ ] matrix tier 与 `sdkTargets` 对齐。
- [ ] NPM 包命名符合 `@openfsn/ofsl-<module>` / `@openfsn/ofsl-<module>-node`。
- [ ] 未手改 IR / IDL / `dist/**` 产物。
- [ ] 未新增未批准的模块依赖边。
- [ ] 敏感操作已在 DSL / IDL 声明权限。
- [ ] 公开包计划包含 fresh install smoke。

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

作为人工 patch 与后续脚手架的稳定说明，降低新增模块时 registry、SDK target、matrix 和包命名漂移风险。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

本文只提供指南，不实现 schema、脚本或 gate。P2 会继续把 `package.json.openfsn`、依赖树和 fresh install 检查机器化。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0 | 2026-07-03 | 创建模块 registry patch 指南。
