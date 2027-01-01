# @openfsn/package-config

OpenFSN 产品配置的零运行依赖 ESM 包（Node.js `>=20`）。当前包版本为 `2.0.0`，独立于 OFSL 产品版本。

## 安装与首次使用

在消费者项目先把实际交付的归档放入 `vendor`，执行 `npm install --offline --ignore-scripts --save-exact ./vendor/openfsn-package-config-2.0.0.tgz`。已有项目的其他依赖也须具备离线来源；本命令不会下载缺失依赖。只有该包/版本正式发布后，才改用 `npm install --save-exact @openfsn/package-config@2.0.0`，不要把候选版本或产品版本当作已发布证明。

读取顺序：配置示例 → 字段参考 → JavaScript API → API 清单 → 错误诊断。无需从包的 `src` 深层导入；下面 API 的签名、结果和错误说明是消费者查阅面。配置 schema 用于编辑器/校验，SDK 的 `./api` 是符号清单，本工具包的 `./api` 则导出清单读取代码，两者不要混用。

## 配置示例

```json
{
  "schemaVersion": 1,
  "name": "@openfsn/example",
  "version": "1.2.3",
  "directories": {
    "source": ["src"],
    "output": {
      "default": "dist",
      "targets": {},
      "slots": {
        "development": "dev-{version}",
        "candidate": "rc-{version}-{candidateKey}",
        "release": "{version}"
      },
      "archives": "archives",
      "evidence": "evidence"
    },
    "build": {
      "default": "build",
      "targets": {},
      "slot": "{version}-{key}",
      "generated": "gen",
      "libraries": "lib",
      "sdk": "sdk"
    },
    "modules": {
      "default": "openfsn_modules",
      "targets": {},
      "web": { "js": "js", "ts": "ts", "wasm": "wasm" },
      "native": { "include": "include", "lib": "lib", "bin": "bin" }
    }
  },
  "build": {
    "mode": "development",
    "platforms": ["web"]
  }
}
```

OFSL 仓库根配置会引用此 schema；本文示例不依赖 SourceRoot 之外的文件。唯一产品配置 schema 位于 [`schema/openfsn-package.v1.schema.json`](schema/openfsn-package.v1.schema.json)，公开 schema 子路径为 `@openfsn/package-config/schema`。

## 字段参考

`openfsn.package.json` 的唯一字段清单以 [`schema/openfsn-package.v1.schema.json`](schema/openfsn-package.v1.schema.json) 为准。必填字段缺失、未知字段、非法版本或不安全相对路径都会被拒绝。

| 顶层字段 | 必填 / 默认 | 含义 |
|---|---|---|
| `$schema` | 可选 | 编辑器使用的 schema 地址。 |
| `schemaVersion` | 必填：`1` | 产品配置结构版本。 |
| `name` | 必填 | `@scope/name` 格式的包身份。 |
| `version` | 必填 | 当前产品的 SemVer 版本；生产构建与打包只能使用此版本。 |
| `organization` | 可选；可为 `null` | 组织名称。 |
| `description` | 可选 | 产品说明。 |
| `license` | 可选 | SPDX 等许可证标识。 |
| `private` | 可选 | 是否为私有产品包。 |
| `repositoryURL`、`homepageURL`、`bugsURL` | 可选；可为 `null` | 仓库、主页和问题反馈 URL。 |
| `author`、`authorEmail` | 可选；可为 `null` | 作者姓名和邮箱。 |
| `documentation` | 可选；默认 `README.md` | 产品文档的安全相对路径。 |
| `api` | 可选；默认 `docs/api/base.api.json` | 生成包内 API 清单的安全相对 `.json` 路径；配置加载不会自动读取该文件。 |
| `keywords` | 可选 | 关键字字符串数组。 |
| `dependencies` | 可选 | 产品运行依赖名到版本范围的映射。 |
| `buildDependencies` | 可选 | 构建工具名到精确版本或版本范围的映射。 |
| `directories` | 必填 | 源码和运行产物目录，详见下表。 |
| `build` | 必填 | 构建模式和本次平台选择，详见下表。 |
| `extensions` | 可选 | 按命名空间隔离的扩展对象，详见下表。 |

`directories` 中的路径必须相对对应根目录。产物和构建目录以 `outputBaseRoot` 为基准，默认使用 `sourceRoot`。三个目录对象的可选 `targets` 用完整目标名覆盖 `default`，例如 `"web": "web-dist"`。

| `directories` 字段 | 含义 |
|---|---|
| `source` | 相对 SourceRoot 的一个或多个源码根目录。 |
| `output` | 交付根、开发/候选/固定版本槽及归档、证据目录。 |
| `build` | 按实际目标选择的构建根、缓存槽及生成、库、SDK 组装目录。 |
| `modules` | 产物与消费项目共用的组件根。Web 包分 `js`、`ts`、`wasm`，Native 包分 `include`、`lib`、`bin`。 |

`source` 用于声明源码所在目录及检查输出路径是否与源码重叠。具体文件仍由项目原有 registry 和构建器选择；仅修改此字段不会自动移动源码或重写导入路径。

| `build` 字段 | 必填 / 默认 | 含义 |
|---|---|---|
| `mode` | 必填；`development` 或 `release` | 选择隔离运行目录；`release` 需要候选 ID。 |
| `platforms` | 必填；无默认值 | 本次构建目标选择，不声明真实平台支持或验收结果。 |

`extensions` 的键是扩展 owner 的命名空间，例如 `openfsn.ofsl`；每个值必须为 `{"schemaVersion": 1, "required": true, "options": {}}` 形状。`schemaVersion` 是正整数，`required` 是布尔值，`options` 的字段由该命名空间 owner 定义。没有注册校验器的 required 扩展会使配置加载失败；未知 optional 扩展会保留并产生警告，不会执行扩展代码。
## JavaScript API

```js
import {
  loadPackageConfig,
  resolveComponentPackagePaths,
  resolveInstalledModules,
  resolvePackagePaths,
} from "@openfsn/package-config";

const sourceRoot = "D:/src/example";
const { config } = loadPackageConfig({ sourceRoot });
const outputTarget = "web";
const paths = resolvePackagePaths(config, { sourceRoot, outputTarget });
const modulesRoot = resolveInstalledModules(config, { projectRoot: sourceRoot, outputTarget });
const component = resolveComponentPackagePaths(config, {
  modulesRoot,
  packageName: "@openfsn/ofsl-filesystem",
});
```

`validatePackageConfig(value, { extensionValidators = {} } = {})` 是纯校验，返回 `{ valid, errors, warnings }`。诊断项含 `code`、`path` 和 `message`。

`loadPackageConfig({ sourceRoot, extensionValidators = {} })` 要求显式绝对 `sourceRoot`，只读取该目录的 `openfsn.package.json`，返回 `{ config, warnings }`。如果配置声明 `required: true` 的扩展，调用方须在 `extensionValidators` 中提供该扩展 owner 的校验器；包不会从配置加载或执行代码。

`resolvePackagePaths(config, { sourceRoot, outputBaseRoot = sourceRoot, mode = config.build.mode, candidateId, outputTarget })` 返回绝对路径。对象式目录配置要求提供 `outputTarget`。

- `runRoot` 对应 `<output>/<target>/dev-<version>` 或 `<output>/<target>/rc-<version>-<candidateKey>`。候选要求提供原 `candidateId`。目录使用其 SHA-256 的前 16 个十六进制字符作为 `candidateKey`。
- `paths.modules`、`paths.packages`、`paths.evidence` 解析到该槽的组件、归档和证据目录。`paths.fixed` 解析固定版本槽及相同的三个子目录。
- `paths.generated`、`paths.libraries`、`paths.sdk` 是构建根内的生成和组装路径。OFSL CMake 使用实际编译目标和构建身份选择 `<build>/<actual-target>/<version>-<key>`。
- `resolveInstalledModules` 解析当前消费项目的安装根。`resolveComponentPackagePaths` 接受产物侧或消费侧的组件根，将 `@scope/name` 解析成 `<scope>/<name>`，并返回组件清单与 Web、Native 目录路径。

解析过程只读，危险相对路径、输出链接和重叠目录会被拒绝。旧式字符串目录配置仍可读取。

生产 build/generate/pack 的产品版本来源是当前 SourceRoot 的 `openfsn.package.json`。显式命令版本只能与配置值匹配；历史 archive/readback/check 可以指定旧版本做只读核验。

`PackageConfigError` 的 `diagnostics` 保存结构化失败原因。配置的 `platforms` 只选择本次目标，不代表平台支持或验收已经完成。

各项目构建器消费其目标选择并报告无法执行的组合。OFSL 现有完整 SDK 入口仍选择 `web` 和当前桌面宿主两条轨道，独立的 Native/WASM 快速入口检查各自的目标。目录解析与组件组装、固定交付以及消费者安装分属不同步骤。

### API 清单

```js
import { loadPackageApi, validatePackageApi } from "@openfsn/package-config/api";

const { catalog, symbols, warnings } = loadPackageApi({
  packageRoot: "D:/sdk/installed-package",
});
```

`loadPackageApi({ packageRoot, apiPath = "docs/api/base.api.json", packageMetadata })` 显式读取清单和分类文件，返回 `{ catalog, symbols, warnings }`。存在 `package.json` 时核对其实际包名和版本；没有 npm 清单的原生 SDK 必须传入交付方真实的 `packageMetadata: { name, version }`，不得从目录名猜测。读取器不执行 SDK、WASM 或扩展代码。

`validatePackageApi(value, { packageMetadata, fragments } = {})` 仅校验传入对象，返回 `{ valid, errors, warnings }`；`fragments` 是分类相对文件名到已解析对象的映射。格式 schema 从 `@openfsn/package-config/api-schema` 取得。

OFSL 生成器在清单旁维护内部 `.base.api.generated.json` 归属文件，自定义主文件名时按同样规则派生。重建前核对原始摘要，拒绝接管没有归属记录的既有清单或覆盖已被修改的分类文件；摘要仅用于发现意外修改，不证明发布者身份。手写清单及消费者无需创建此文件。

| 清单字段 | 必填 / 含义 |
|---|---|
| `schemaVersion` | 必填；支持 `1` 或 `2`（默认 schema 为 v2，校验器与加载器双读兼容 v1/v2）。 |
| `package` | 必填；实际交付包的 `{ name, version }`，各工具与产品保留独立版本。 |
| `bindings` | 必填非空数组；每项为 `id`、`format`、`entry`，可选 `language`、`runtime`。`entry` 相对包根。 |
| `symbols` | 必填数组；每项为 `id`、`kind`、`name`、`bindings`，可选 `owner`、`summary`、`targetSupport`；v2 支持内联 `cAbi`、`permissions`、`resource`、`error`。 |
| `symbols[].bindings` | 必填非空数组；每项以 `id` 引用根 binding，`name` 为该语言的公开名称，可选 `declaration` 指向包内声明文件。 |
| `includes` | 必填数组；每项为 `{ category, file }`，`file` 相对主清单目录。没有分类时使用空数组。 |

分类文件只包含 `{ schemaVersion: 1 | 2, symbols: [...] }`，且须与根清单 `schemaVersion` 一致，不允许嵌套 `includes`。符号 ID 在全部分类中唯一，binding ID 与引用区分大小写；拒绝未知标准字段、重复引用、越界路径和身份漂移。API 路径使用包内相对路径，声明文件以包根为基准。

`language` 是开放字符串，当前生成面包括 C/C++/TypeScript/JavaScript；WASM 使用 `format: "wasm"`，不作为源码语言。新增语言标识不等于新增生成器或平台支持。TS 专属类型不声明成 JS 运行时值；v2 清单可按需内联 C ABI 签名、编解码契约、权限、资源生命周期配对与错误码元数据。

生成的 npm SDK 通过标准 `exports["./api"]` 指向清单。自定义目录的消费者可从已知包根的 `package.json` 读取该 target，去掉 `./` 后作为 `apiPath` 传入；默认路径无需此步骤。这里的 SDK `./api` 是 JSON 清单，本工具包的 `./api` 是读取器代码。原生 SDK 可按交付清单提供的路径显式传入 `apiPath`。

## 包入口与维护者索引

以下源码链接供包 owner 维护实现；消费者使用上面的公开 API 和 schema，不以这些文件路径作为 import 合同。

- [公开 JavaScript 入口](src/index.js)
- [配置读取与校验](src/packageConfig.js)
- [目录解析](src/packagePaths.js)
- [配置 schema](schema/openfsn-package.v1.schema.json)
- [API 清单读取与校验](src/apiCatalog.ts)
- [API 清单 v2 扩展校验](src/apiCatalogV2.ts)
- [API 清单 schema v2](schema/package-api.v2.schema.json)
- [API 清单 schema v1](schema/package-api.v1.schema.json)
- [包清单](package.json)

当前 `package.json` 导出根配置 API、`./schema`、API 读取器 `./api` 与 `./api-schema`（默认指向 v2，并同时导出 `./api-schema-v1` 与 `./api-schema-v2`）。根入口不会导入或读取 API 清单。

此包由 OFSL 源码仓库维护；消费仓库不直接修改本目录。
