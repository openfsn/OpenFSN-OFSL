---
id: openfsn-codegen-kit-readme
protocol: aiep@1.0
template: UniversalV1
type: doc.universal
status: active
module: codegen-kit
version: "1.1"
datetime: "2026-07-19T13:42:00+08:00"
---
# title [OpenFSN Codegen Kit 说明]
> 要求：用一句话概括文档核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级计划与边界来源 |
| `overview` | 包目的、背景、读者与范围 |
| `mainContent` | API / CLI 能力与禁止事项 |
| `currentStatus` | 当前实现与验证状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[0009-openfsn-codegen-kit-extraction-plan.md](../../docs/_tooling/plan/0009-openfsn-codegen-kit-extraction-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

定义 `@openfsn/codegen-kit` 的通用代码生成基础设施边界、CLI 用法与禁止事项，避免 OFSL / OFSUI 重复实现 schema、registry、template、artifact、CI 与 smoke 编排工具。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

本包从 OFSL 已验证的工具链基础设施中抽出通用能力；领域语义仍由调用方仓库提供，OFSL consumer 资产消费职责继续归属 `@openfsn/ofsl-consumer-kit`。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 工具链维护者、OFSUI codegen 维护者和 OpenFSN 生成链路维护者。读者应从本文确认包能做什么、不能做什么，以及如何通过 CLI 调用。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

`@openfsn/codegen-kit` 只提供通用基础设施，不包含 OFSL C ABI、crypto、WASM、SDK target、consumer manifest、SDK route、capability status、Native asset 校验 / 复制或 OFSUI window / control / layout 语义。

## mainContent [正文]
> 要求：写出本文档的主体内容。必须围绕文档目的展开，至少包含核心事实、关键步骤、设计说明、决策依据、结论或可执行要求中的一种；不要只写占位句、泛泛背景或跳转到参考文档。

**安装与阅读路线**

本工具包当前为 `@openfsn/codegen-kit@0.8.0`、Node.js `>=20`、ESM；元数据 `private: true`，本地交付不代表公共 registry 已发布。在消费者项目接收正式归档后执行：

```powershell
npm install --offline --ignore-scripts --save-exact ./vendor/openfsn-codegen-kit-0.8.0.tgz
./node_modules/.bin/openfsn-codegen --help
```

归档按既有打包链携带 TypeScript 运行依赖；已有项目的其他依赖仍须有离线来源。未来只有对应版本及依赖正式发布后才改用 `npm install --save-exact @openfsn/codegen-kit@0.8.0`。不要用 OFSL 产品 `2.0.0` 替换本工具包版本。

按下方能力表选择公开根入口或 `./schema`、`./registry`、`./template`、`./artifact`、`./ci`、`./process`、`./smoke`、`./restricted-ts` 子路径；均以包的标准 exports 为准，不导入 `src/**`。先准备自己项目的 schema/registry/context，再使用下方对应 CLI；Restricted TS 只提供领域中立工具，OFSC 6.3 自身的策略、语义和验收仍归 OFSC owner。

| 能力 | 包含 | 不包含 |
|---|---|---|
| schema | JSON 读取、诊断、JSON Schema 子集校验 | OFSL IDL / IR 语义推断 |
| registry | target / module 注册表加载与闭合检查 | SDK route 或 capability status |
| template | 模板头解析、字段契约检查、受控 EJS 子集渲染 | 任意 JS 执行或领域 target 解释 |
| artifact | artifact plan、write / check、缺失或漂移失败 | 直接修复生成语义 |
| CI / process | 固定 stage 编排、fail-fast、subprocess JSON | 未受控命令拼接 |
| smoke | tarball、fixture 与命令编排 | OFSL consumer manifest 或 Native asset 处理 |
| restricted-ts | TypeScript parser wrapper、Restricted TS canonical AST projection、type/effect facts、schema allowlist、确定性序列化 | OFSC NativeProfile policy、action/state、Business IR、semantic lowering、ABI/内存语义、runtime helper、Node/Browser runtime API |

CLI 示例：

```bash
openfsn-codegen validate-schema --schema ./schema.json --data ./data.json
openfsn-codegen check-registry --registry ./targets.json --modules ./modules.json
openfsn-codegen check-template-contracts --templates ./templates --schema-map ./schema-map.json
openfsn-codegen render --templates ./templates --schema-map ./schema-map.json --context ./context.json --out-dir ./dist/generated
openfsn-codegen check-artifacts --plan ./dist/generated/artifact-plan.json
openfsn-codegen ci --profile fast --profile-file ./ci-profiles.json
openfsn-codegen smoke:offline --fixture ./tmp/fixture --command "node,--version"
```

`render` MUST 只按调用方提供的 templates、schema-map 与 context 渲染；调用方 MUST 自己定义 UI / OFSL / 其他领域的 IR、IDL、registry 与模板语义。

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active；首版包骨架、API、CLI、OFSL wrapper 回接、Restricted TS tooling MVP、tooling pack 与 fresh install smoke 已完成。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持 `@openfsn/codegen-kit` 作为通用基础设施包，服务 OFSL 回接、后续 OFSUI codegen 接入和 OFSC 通过正式 package export 消费领域中立 Restricted TS tooling。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成：包级测试、OFSL `validate:schema`、模板契约、Generator check、consumer kit 回归、`pack:codegen-kit`、tgz fresh install CLI smoke、Restricted TS canonical projection / facts / schema / serializer / leakage fail-fast 与 `ci:fast`。待处理：在独立干净切片中完成 OFSUI UI IR / IDL / Windows target / UI smoke 接入；OFSC Native Profile / Business IR / C++ backend 只能在 OFSC 仓库后续实现。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1 | 2026-07-19 | 补充 Restricted TS tooling MVP：canonical AST projection、type/effect facts、schema allowlist、确定性序列化和 semantic leakage fail-fast；明确 OFSC 业务语义不进入本包。
- 1.0 | 2026-07-01 | 新增 `@openfsn/codegen-kit` README，记录通用能力、边界、CLI 与当前验收状态。
