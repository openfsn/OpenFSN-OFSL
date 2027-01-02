---
id: ofsl-consumer-kit-readme
protocol: aiep@1.0
template: UniversalV1
type: doc.universal
status: active
module: ofsl-consumer-kit
version: "1.1"
datetime: "2026-06-30T22:15:00+08:00"
---
# title [OFSL 消费端工具包说明]
> 要求：用一句话概括文档核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 文档上级、边界与入口 |
| `overview` | 本包目的、背景、读者与范围 |
| `mainContent` | API、CLI、Manifest 输入与禁止事项 |
| `currentStatus` | 文档与交付的当前状态 |
| `versionHistory` | 版本变化与修订记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](../../docs/development/README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

定义 `@openfsn/ofsl-consumer-kit` 的功能边界、消费方式与验收要求，避免消费方直接依赖 OFSL 仓库源码或根脚本。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

0008 计划已完成 consumer kit、manifest 与 native 资产链路的打包化，文档用于同步接口与 CLI 的消费约定。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

面向 OFSC / OFSUI / 宿主打包方，以及维护者需要理解 package 与 manifest 接口的同事。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖：manifest 读取、route 选择、`nativeAssets` 校验与拷贝、CLI 参数、README。
不覆盖：OFSUI EXE 或 OFSC 业务编排实现、C API 新增语义、跨仓库安装脚本细节。

## mainContent [正文]
> 要求：写出本文档的主体内容。必须围绕文档目的展开，至少包含核心事实、关键步骤、设计说明、决策依据、结论或可执行要求中的一种；不要只写占位句、泛泛背景或跳转到参考文档。

### publicApi [公共 API]

本包 `2.0.0` 是零运行依赖 Node ESM 工具包，不实现 OFSL Core。当前元数据仍含 `private: true`；以下本地归档用法不代表已经公开发布。

```powershell
npm install --offline --ignore-scripts --save-exact ./vendor/openfsn-ofsl-consumer-kit-2.0.0.tgz
./node_modules/.bin/ofsl-consumer inspect --manifest ./sdk/consumer/consumer-manifest.json
```

在消费者项目执行，先替换为实际收到的归档和 SDK 路径；离线安装要求现有项目其他依赖也有离线来源。未来 registry 发布后才可用精确包名/版本安装。根导出为 `@openfsn/ofsl-consumer-kit`，不从 `src/**` 深层导入。完整应用接入、Native 库及生命周期见 [v3.0.0 C ABI 与零异常 C++ SDK 消费说明](../../docs/_tooling/universal/0002-ofsc-v3-c-abi-consumer-guide.md) 与[项目说明](../../README.zh-CN.md)。本 README 随本工具包提供下面的参数、结果和 CLI 说明，不要求消费者读实现。

| API | 说明 |
|---|---|
| `loadConsumerManifest(source)` | 读取 consumer manifest（文件路径或已解析对象）。 |
| `resolveCapability(manifest, capabilityId)` | 返回能力状态：`real/mock/blocked/not-required/unavailable`。 |
| `selectSdkRoute(manifest, options)` | 按 `host/capabilityId` 选择 SDK route；Native profile 不做静默降级。 |
| `verifyNativeAssets(manifest, options)` | 校验 `nativeAssets[]` 的 `sha256` 与路径可用性。 |
| `copyNativeAssets(manifest, options)` | 通过 hash 校验后拷贝资源到目标目录。 |
| `readArtifactManifest(source)` | 读取 `dist/sdk/manifest.json` 或同类产物。 |
| `formatCapabilityStatus(capability)` | 输出可用于日志/展示的能力状态文本。 |

`loadConsumerManifest(source, options)` 同步接收 manifest 文件路径、文件 URL 或对象；对象输入配合 `{ path: manifestPath }` 指定资产解析基准。`selectSdkRoute` 的 options 使用 `host`、`capabilityId`；`verifyNativeAssets` 使用 `assetRoot`，`copyNativeAssets` 另用 `targetDir`。本表 API 都是同步调用，下面 CLI 输出均为 JSON。

### cli [CLI]

```bash
ofsl-consumer inspect --manifest ./consumer-manifest.json
ofsl-consumer verify-assets --manifest ./consumer-manifest.json --asset-root ./sdk
ofsl-consumer route --manifest ./consumer-manifest.json --host browser --capability-id crypto.sha256
ofsl-consumer copy-assets --manifest ./consumer-manifest.json --asset-root ./sdk --to ./bundle/ofsl
```

| 操作 | 成功业务结果 | 失败判定 |
|---|---|---|
| `inspect` | 输出实际 manifest 中的 packages、nativeAssets、capabilities | 不能把读取成功当作能力真实可用 |
| `route` | `status: available`，退出 0 | 无可用 route 退出 2，不静默换宿主 |
| `verify-assets` | `status: pass`，退出 0 | 缺文件或摘要不符退出 1 |
| `copy-assets` | `status: copied`，退出 0 | 验证或复制失败退出 1；仅向消费者指定目录写入 |

### manifestInput [Manifest 输入]

```json
{
  "schemaVersion": "ofsl-consumer-manifest@1",
  "capabilities": [
    {
      "id": "crypto.sha256",
      "status": "real",
      "routes": [
        { "host": "browser", "target": "wasm", "status": "available" }
      ]
    }
  ]
}
```

路径字段需使用相对路径，禁止 `..`。复制前必须先通过 SHA256 校验。

### restrictions [禁止事项]

- 禁止消费方从 sibling 源码、`scripts/sdk/**`、示例代码读取实现细节。
- 资产路径以实际交付的 SDK profile 根、包 manifest、CLI 与 `ofsl-consumer-kit` 导出为消费入口；`dist/sdk` 只是历史布局示例，不能硬编码为当前制品唯一位置。

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active；文档用于 0008 收口阶段的消费侧交付说明。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持 consumer kit 作为消费入口最小稳定面，并用文档与命令界定 OFSL 不参与业务层编排。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成：测试、CLI、manifest 与资产校验能力；未完成：OFSUI EXE 运行证据为仓外约束，不在本仓内完成。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1 | 2026-06-30 | 补齐 UniversalV1 必需章节（tableOfContents/parent/mainContent/currentStatus/versionHistory）与子节，修复 heading 与 guidance 缺失。
- 1.0 | 2026-06-30 | `@openfsn/ofsl-consumer-kit` 功能与 CLI 使用说明。
