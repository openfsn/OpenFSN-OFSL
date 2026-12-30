---
id: ofsl-module-vector-template
protocol: aiep@1.0
template: UniversalV1
type: doc.universal
status: template
module: _tooling
version: "1.0"
datetime: "2026-07-03T00:00:00+08:00"
---

# title [模块测试向量模板]
> 要求：用一句话概括文档核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本文定义 OFSL 模块向量文件的标准分类、字段约定和示例结构，供 `storage` / `network` / `platform` 及后续获批模块复用。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级计划 |
| `overview` | 目的、背景、读者与边界 |
| `mainContent` | 向量分类、文件落点、JSON 结构、示例和验收用法 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[0011-module-template-and-official-package-ecosystem-plan.md](../plan/0011-module-template-and-official-package-ecosystem-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

模块向量必须让同一输入在 C++ Core、WASM / TS SDK、Native SDK 和其它启用 target 上产生一致可观察结果，避免每个模块临时发明测试格式。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`crypto` 已形成 matrix 验证闭环，后续模块需要稳定模板来描述成功路径、错误路径、权限路径、资源生命周期和跨语言一致性。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是模块开发者、测试维护者、SDK target 维护者和 AI 协作代理。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文只定义向量分类和结构，不定义具体业务模块能力，不引入模块实现，也不替代 `tests/executable-contracts/**` 的可执行契约。

## mainContent [正文]
> 要求：写出本文档的主体内容。必须围绕文档目的展开，至少包含核心事实、关键步骤、设计说明、决策依据、结论或可执行要求中的一种；不要只写占位句、泛泛背景或跳转到参考文档。

### vectorCategories [向量分类]

| 类别 | 必需性 | 覆盖内容 | 适用模块 |
|---|---|---|---|
| `smoke` | MUST | 最小成功路径、基础输入输出 | 所有模块 |
| `error` | MUST | 非法输入、边界值、错误码映射 | 所有模块 |
| `cross-language` | MUST | C++ Core 与 TS/WASM、Native target 的一致结果 | 所有启用 SDK target 的模块 |
| `permission` | SHOULD / MUST | `attributes.requires` 允许 / 拒绝路径 | 敏感操作模块 |
| `resource-lifecycle` | SHOULD / MUST | create / destroy / double close / use-after-close | 含 `resource` 的模块 |
| `package-smoke` | SHOULD | pack 后 fresh install 的最小调用 | 公开包模块 |

### jsonShape [JSON 结构模板]

字段名稳定后由后续 gate 固化；当前仅是模板约定。

```json
{
  "module": "<module>",
  "version": "1.0",
  "category": "smoke",
  "cases": [
    {
      "id": "<module>.smoke.001",
      "method": "<methodName>",
      "requires": [],
      "input": { "args": {} },
      "expect": { "status": "OFSN_OK", "result": {} },
      "targets": ["wasm", "node", "cpp"]
    }
  ]
}
```

### examples [非业务示意]

错误、权限和资源生命周期向量可复用同一外壳，只替换 `category`、`requires`、`input`、`expect` 与 `resource`。

```json
{
  "module": "<module>",
  "version": "1.0",
  "category": "permission",
  "cases": [
    {
      "id": "<module>.permission.denied",
      "method": "<methodName>",
      "requires": ["<permission.name>"],
      "context": { "grants": [] },
      "input": { "args": {} },
      "expect": { "status": "OFSN_ERR_PERMISSION_DENIED" },
      "targets": ["wasm", "node", "cpp"]
    }
  ]
}
```

### acceptanceUse [验收使用]

| 场景 | 记录方式 |
|---|---|
| 文件落点 | `tests/modules/<module>/vectors/*.json` |
| 新增模块 | 在 `acceptanceRecords` 写入向量路径和 matrix 命令 |
| 新增 SDK target | 同一向量必须覆盖新 target，或在计划中说明 tier-2 skip |
| 权限 / resource | 覆盖允许、拒绝、释放、重复释放和已释放后调用 |
| 公开包 | 在 fresh install 环境运行 package smoke |

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

template。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

提供稳定向量分类和 JSON 结构，作为后续脚手架和 matrix gate 的输入样板。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

本模板不引入具体模块实现。实际模块必须复制本结构并补真实方法、输入、预期结果和 target 证据。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0 | 2026-07-03 | 创建模块测试向量模板。
