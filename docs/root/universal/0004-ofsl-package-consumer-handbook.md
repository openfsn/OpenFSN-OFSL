---
id: ofsl-package-consumer-handbook
protocol: aiep@1.0
template: UniversalV1
type: doc.universal
status: active
module: root
version: "1.0"
datetime: "2026-10-20T11:56:00+08:00"
---

# title [OFSL 开源包消费者手册：npm 与 C++ Native 的安装、API 查阅、授权和集成]
> 要求：用一句话概括文档核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

依据同版公开包与验收证据说明安装、资产定位、调用及资源生命周期。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| parent | 上级公共包入口 |
| overview | 目的、读者与交付边界 |
| mainContent | 按读者选择最短使用路线 |
| appendix | 完整安装、调用、Native、manifest 与接入步骤 |
| currentStatus | 核对证据与未验证范围 |
| versionHistory | 手册版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL 根目录与公共包入口](../../../README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

让应用开发者和 AI 只凭本手册、公开声明、头文件及同版 manifest 完成包安装、宿主选路、调用、资源释放和排错，无需读取 OFSL 仓库实现。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

本手册依据固定版本交付、tarball、SDK public headers、consumer manifest 与验收证据说明消费。当前入口为2.8.2 `local-build-delivery`；2.8.1历史交付原件只读。生产者开发与消费者使用分开，本手册不重新定义架构或发布资格。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

npm/TypeScript/JavaScript 用户、C++ 应用作者、Browser 与可信 Runtime 集成者，以及所有 OFSL 下游项目的维护者；OFSC 是其中一个消费方示例。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖所选固定包/SDK的消费、API查阅、Native/WASM资产与宿主责任。任一下游可独立消费；OFSL build/test/pack/install/run及稳定验收不要求OFSC checkout、程序、配置或接入。专用适配和自身验收归下游owner。本文不新增API/安全架构或发布资格，也不把local delivery说成稳定冻结、全平台、生产强隔离或OFSC完成。

## mainContent [正文]
> 要求：写出本文档的主体内容。必须围绕文档目的展开，至少包含核心事实、关键步骤、设计说明、决策依据、结论或可执行要求中的一种；不要只写占位句、泛泛背景或跳转到参考文档。

### readerRoute [先选读者路线]

| 你要完成的动作 | 依次阅读 | 交付给调用方的结果 |
|---|---|---|
| JavaScript / TypeScript 调用标准库 | 包与版本 → 安装 → ESM/WASM → 生命周期 | 精确锁定的 npm 包、可加载的 WASM、真实结果 |
| C++ 应用链接 Native 库 | 宿主矩阵 → Native SDK → CMake → DLL 部署 | 仅含本应用源码的 EXE、预编译库及其运行依赖 |
| 宿主或 OFSC 6.3 接入 | consumer manifest → API 查阅 → 安全 → 接入步骤 | 明确的 route、授权 owner、能力与失败边界 |
| AI 生成消费者代码 | 先读本手册，再读所装版本的声明/头文件和 manifest | 从公开符号生成代码，遇到缺口停止并报告 |

消费者不需要 OFSL Compiler、Generator、Core 源码，也不需要运行本仓库构建脚本。下载源码研究、贡献新能力和普通包消费是不同任务。本文的 `./vendor`、`./build` 均指消费者自己的目录。

## appendix [附录]
> 要求：放置长 JSON、数据表、规范原文、代码块等不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### allModules280 [2.8.0 全模块本地构建与固定分发]

本批将 registry 的 26 个契约单元统一构建为 2.8.0，按既有组合形成 13 个 profile；产品模块包及 runtime、consumer-kit 的分发版本均为 2.8.0。codegen-kit 0.8.0 与 package-config 1.0.0 保留工具/配置包版本。下方 2.0.0 章节保留其历史四 profile 范围，旧 Source/A/B 不变，不为本批重跑。

| profile | 契约范围 |
|---|---|
| ofstd | foundation、numeric、math、binary、memory、collections、time、deterministic_random、atomic、synchronization、execution |
| network | network_capability、network_dns、network_tcp、network_udp |
| network_http、network_websocket、network_server | 对应三个网络单元 |
| id、platform、storage、language、composite、crypto、filesystem、logger | 对应单元；id 对应 id_snowflake，composite 为无公开方法的测试单元 |

沿既有入口执行全量构建（PowerShell/npm 10 使用三段 `--`）：

```powershell
npm run build:profiles -- -- --all-profiles --release-version 2.8.0
```

开发输出位于 `dist/development/2.8.0/`，各 profile 的 SDK 位于 `sdk/modules/<profile>/`。完整 CI 及严格读回通过后，通过 `npm run pack:sdk -- -- --from-build dist/development/2.8.0 --ci-execution <本次execution.json>` 将制品固化到 `dist/releases/2.8.0/`；该目录拒绝覆盖，包在 `packages/`，SDK 在 `sdk/modules/<profile>/`，`delivery-receipt.json` 记录本次输入和输出摘要。消费固定分发目录；不把开发区作为下游固定依赖。 固定分发保留原构建 payload 与资产身份；缺少公共 API 导出时，仅派生 package.json，记录源/目标归档摘要，其他成员原字节不变，未变包保留原 tgz。当前 Source 的 CI 不证明原包已绑定当前 receipt；固定包按自身 manifest、Assets 及实际消费者结果验收，不代表全平台正式 release。

网络公开包名为 `@openfsn/ofsl-network`、`@openfsn/ofsl-network-http`、`@openfsn/ofsl-network-websocket`、`@openfsn/ofsl-network-server`；其余包名以本次 receipt 和各包 package.json 为准。离线安装用 `packages/openfsn-ofsl-<包名>-2.8.0.tgz` 与同版 runtime；OFSTD 为 `openfsn-ofstd-2.8.0.tgz`，ID 为 `openfsn-ofsl-id-2.8.0.tgz`。

Native 路线使用同一 profile 下的 CMake 前缀：ofstd 为 `sdk/modules/ofstd/compositions/ofstd/cpp`，network 为 `sdk/modules/network/compositions/network/cpp`，单元包通常为 `sdk/modules/<profile>/modules/<unit>/cpp`；以交付的 OFSLConfig.cmake 为准。按本次真实 producer 的 MSVC 工具集、x64 Release 与 MT 组合消费，不能混用旧库或旧头文件。TS/JS 通过正式包 exports 加载包内 WASM。

全部构建表示既有契约的编译、打包与交付范围完整，不改变 staged 或补齐尚未实现能力。platform 的其余能力、storage 的持久化/生产安全、language 的完整回调、Network Gateway、其他宿主/架构与强隔离仍按所属计划验收；本地分发不代表 npm 发布或全产品正式 release。OFSC V6.3 仍须在其自身仓库锁定本次包与平台并完成集成验收。
### versionedLocalDelivery [2.0.0 本地正式版本入口]

2026-10-30 本地交付固定在 `dist/releases/2.0.0/`：`packages/` 为正式包名和版本的离线 tgz，`sdk/modules/<profile>/` 为同版 SDK；`delivery-receipt.json` 记录原候选、输出校验及适用平台。入口不包含候选哈希目录，内部追溯仍保留。首次交付从 S60 B2 派生，Source/A/B 原件保留且不重跑。

```powershell
# 在 OFSL 仓执行：只读验收候选并派生本地消费交付，不编译或网络发布
npm run pack:sdk -- -- --from-candidate temp/p60s/temp/b2/dist/candidates/2.0.0/ofsl-v2-a52712f4f5aa9900
# 在新消费者项目执行：替换为实际交付目录，不依赖 OFSL temp 或源码
npm install --offline --ignore-scripts --save-exact <交付目录>/packages/openfsn-ofsl-runtime-2.0.0.tgz <交付目录>/packages/openfsn-ofsl-crypto-2.0.0.tgz <交付目录>/packages/openfsn-ofsl-filesystem-2.0.0.tgz
```

Native CMake前缀为 `<交付目录>/sdk/modules/crypto/modules/crypto/cpp`、`<交付目录>/sdk/modules/filesystem/modules/filesystem/cpp`；使用包内 `OFSLConfig.cmake` 与 imported targets，DLL/import library平台为 `windows-x64`。Browser使用同版包内WASM；文件路径仅覆盖可信应用与MEMFS易失宿主。Linux/macOS/移动平台、强隔离、OFSC V6.3自身验收和npm registry发布不在本交付结论内。R2.8.1历史消费使用MSVC工具集14.44.35207、x64 Release、/MT；其旧CMake参数仅适用于该版本。R2.8.2已验证的Native消费使用MSVC 19.44.35226.0、工具集14.44.35207、x64 Release、/MT；选择已安装的VS 2022 Build Tools实例，参数为 `-G "Visual Studio 17 2022" -A x64 -T "v143,version=14.44.35207" -DCMAKE_GENERATOR_INSTANCE="<本机BuildTools根>" -DCMAKE_MSVC_RUNTIME_LIBRARY="MultiThreaded$<$<CONFIG:Debug>:Debug>"`；OFSTD示例另传 `-DOFSTD_SDK_ROOT=<本候选>/dist/releases/2.8.2/sdk/modules/ofstd`。SDK内归档定位读取 `manifest.artifactsDir`（`../../../packages`），安装以本节版本根的 `packages/` 为准。

`openfsn.sdkLayout=owner-parts` 仅描述 SDK 结构，不代替验收状态。新交付去掉过时的 `v2Status`，仅修改包元数据及其派生清单；代码、声明、公开头、DLL、WASM 和 CMake 文件保持冻结原字节，输出自身摘要独立记录，不重写原 receipt。交付目录拒绝覆盖；后续消费使用明确包名、版本、平台及本次清单。
### deliveryStatus [当前可用制品与发布边界]

历史2.8.2固定根 `dist/releases/2.8.2/` 的[receipt](../../../dist/releases/2.8.2/delivery-receipt.json) 标记 `local-build-delivery`，含26个契约单元、13个profile、25个消费包和 `windows-x64`/`wasm32-wasm32`。R6 strict passed，33/33 required执行、reuse/notExecuted均为0；三项条件skip及 `executionMetadataComplete=false`、`reuseMetadataComplete=false`、`partial=true` 保留。4,561文件exact-set字节/hash读回、13 profile pack/materialize/readback、R后13/13 profile及26/26 unit validator通过。2.8.0/2.8.1原件只读；R限本机，稳定冻结、required平台、生产强隔离和npm release另验。

下表2.0.0包表是S48历史快照，不作当前锁版。消费者先读固定根receipt、profile SDK manifest和consumer manifest；逐个tgz按`package.json`的name/version及同版artifact锁定，不从suite或源码版本猜发行版本。

| 包名 | 本次核对版本 | 用途 |
|---|---|---|
| `@openfsn/ofstd` | `2.0.0` | foundation 根导出及 10 个单元的公开子路径组合 |
| `@openfsn/ofsl-numeric`、`@openfsn/ofsl-math`、`@openfsn/ofsl-binary` | 各 `2.0.0` | 独立单元包 |
| `@openfsn/ofsl-memory`、`@openfsn/ofsl-collections`、`@openfsn/ofsl-time` | 各 `2.0.0` | 独立单元包 |
| `@openfsn/ofsl-deterministic_random`、`@openfsn/ofsl-atomic`、`@openfsn/ofsl-synchronization`、`@openfsn/ofsl-execution` | 各 `2.0.0` | 独立单元包；保留下划线的真实包名 |
| `@openfsn/ofsl-crypto`、`@openfsn/ofsl-filesystem`、`@openfsn/ofsl-logger` | 各 `2.0.0` | 独立 profile 包 |
| `@openfsn/ofsl-runtime` | `2.0.0` | TS/JS WASM loader、上下文和错误公共面 |
| `@openfsn/ofsl-consumer-kit` | `2.0.0` | Node ESM 工具包及 `ofsl-consumer` CLI |

包版本独立；runtime/consumer-kit源码仍为2.0.0，当前发行计划为2.8.1。实际版本以tgz、receipt和同版manifest为准；codegen-kit与package-config各用独立版本。

| 宿主 | 正常消费路径 | 本次证据与边界 |
|---|---|---|
| Node ESM | manifest route → TS/JS SDK → Runtime → WASM | 使用固定交付公开exports及实际资产；不假设存在Node N-API target |
| 浏览器 | manifest route → TS/JS SDK → Runtime → glue/WASM URL | 按清单定位真实资产；目标浏览器的加载与调用才是浏览器验证 |
| Windows x64 C++ | public CMake config、headers、import library、wrapper archive（需要时）与DLL | 目录和依赖闭包按同版SDK manifest；编译器、CRT、架构须匹配receipt |
| 其他平台/架构 | 同目标、同版本的已交付Native/WASM制品 | 缺资产即停；[根README](../../../README.md)列新布局和2.8.3旧根 |

active SDK target 为 `ts`、`cpp_sdk`；C ABI、Native、WASM 是交付面，JavaScript 从 TypeScript 派生。Java/PHP/Python 和旧 Node target 已退役，禁止添加 alias、fallback 或 shim。

### install [从交付包安装]

先把维护者提供的包放入消费者 `vendor/ofsl`。下面命令在消费者项目执行；它们是安装说明，本轮文档维护没有执行安装或联网发布。

```powershell
npm init -y
npm install --offline --ignore-scripts --save-exact ./vendor/ofsl/openfsn-ofsl-runtime-2.8.1.tgz ./vendor/ofsl/openfsn-ofstd-2.8.2.tgz ./vendor/ofsl/openfsn-ofsl-filesystem-2.8.2.tgz ./vendor/ofsl/openfsn-ofsl-consumer-kit-2.8.1.tgz
```

前提是目录确实含这些版本的 tarball，且项目的其他依赖已具备离线来源；`--offline` 不会替你下载缺失依赖。示例文件使用 `.mjs`，或把消费者自身 `package.json` 的 `type` 设为 `module`。保留消费者 lockfile，复现时使用同一份锁与同一组已核验归档。单独消费 numeric 等单元时，换为它的真实 tarball并显式提供依赖闭包；不从 sibling 仓库导入源码。

以下为占位模板；只有维护者完成registry发布、registry可访问且所选包和依赖闭包均已发布后，才用各实际package.json核准的版本替换 `<version>`：

```powershell
npm install --save-exact @openfsn/ofstd@<version> @openfsn/ofsl-filesystem@<version> @openfsn/ofsl-runtime@<version> @openfsn/ofsl-consumer-kit@<version>
```

此命令不表示当前可从公共 registry 安装。已核对 runtime/consumer-kit tarball 的元数据仍为 `private: true`、`visibility: internal`；本地 tarball 消费与对外发布资格是不同状态，必须先由包 owner 完成发布治理。禁止为了让命令成功而换用未经确认的同名包或 `latest`。

### esmWasm [ESM、TypeScript 与 WASM 最小调用]

公开包默认定位本包 WASM，零配置与严格示例见 wasmAssets。以下为首次调用前的可选 URL 覆盖：Node ESM 支持 `import.meta.resolve` 和 WebAssembly 时运行 `node main.mjs`。`Version.get()` 输出的 `bigint` 不是 npm semver。

```javascript
import { Version } from '@openfsn/ofstd';
import { configureOfslRuntime, OFSLError } from '@openfsn/ofsl-runtime';

configureOfslRuntime({
  moduleUrls: { foundation: import.meta.resolve('@openfsn/ofstd/wasm') },
});

try {
  const result = await Version.get();
  console.log(result.outVersion.toString());
} catch (error) {
  if (error instanceof OFSLError) {
    console.error(error.module, error.code, error.name, error.message);
  }
  process.exitCode = 1;
}
```

根包没有可实例化的 `OFSTD` 类；根导出实际为 `SecureRandom`、`Status`、`Version`、`Capability`。例如 numeric 由 `@openfsn/ofstd/numeric` 导出，单独包由 `@openfsn/ofsl-numeric` 导出。只使用 `package.json.exports` 声明的路径，不猜测 `@openfsn/ofstd/src` 或 `@openfsn/ofsl-node`。

TypeScript 用相同 import；编译目标至少支持 `bigint`（如 ES2020），Node ESM 项目使用相容的 `module/moduleResolution: NodeNext`，浏览器 bundler 项目使用其对应配置。类型检查读取包的 `.d.ts`，普通消费者不启用 `openfsn-src` 自定义导出条件，也不重新编译 OFSL 的 `.ts` 源码。

公开 `@openfsn/ofstd/assets` 的 `resolveWasmAsset(unit)` 返回 `moduleUrl`、`wasmUrl`、`assetIdentity`。每个 contract unit 仍有独立 WASM 实例；Version 与 Numeric 都使用包内默认 URL，也服从同一个 Runtime 的集中覆盖。URL 选择顺序为调用显式 `moduleUrl` → Runtime `moduleUrls[unit]` → `resolveModuleUrl` → SDK 包内默认值；每次加载仅选择一次，配置失败不静默回退。可选严格加载通过同一 Runtime 的 `assetIdentities` 接线，详见下文 wasmAssets。

浏览器部署须通过 import map 或 bundler 指向真实公开入口，保留 SDK、glue 与 `.wasm` 的包内相对关系；默认同包位置无需 Runtime URL 接线，集中目录使用上述单处覆盖。仍须在目标浏览器核对 HTTP、CORS、CSP、MIME 和真实 WASM 请求；Node 成功不代替浏览器验收。

filesystem 包当前没有 `./wasm` export。Node 中通过其公开根入口定位同包资产：

```javascript
import { configureOfslRuntime } from '@openfsn/ofsl-runtime';

configureOfslRuntime({
  moduleUrls: {
    filesystem: new URL('./filesystem.wasm.js',
      import.meta.resolve('@openfsn/ofsl-filesystem')),
  },
});
```

这是对已交付同包资产的 URL 定位，不是对未公开子路径做 ESM deep import。浏览器由部署方提供相应 HTTP URL。不要发明 `@openfsn/ofsl-filesystem/wasm`。

### filesystemLifecycle [filesystem 授权与资源生命周期]

以下是可直接放入宿主项目的 TypeScript 调用函数；`context` 和 `uri` 由已完成用户授权、绑定真实 identity/capability 与 Provider 的可信宿主传入。它不是自行申请任意目录权限的独立桌面程序。普通消费者不得以字符串自报身份、SID、PID 或 `createContext` 的权限数组替代宿主授权和隔离。

```typescript
import {
  Directory, File, OpenRequest, PathRequest,
} from '@openfsn/ofsl-filesystem';
import type { OfslContext } from '@openfsn/ofsl-runtime';

export async function listGrantedDirectory(context: OfslContext, uri: string) {
  const entries = await Directory.list(context, new PathRequest({ uri }));
  return entries.map(entry => ({
    uri: entry.uri, name: entry.name, kind: entry.kind,
  }));
}

export async function readGrantedFile(context: OfslContext, uri: string) {
  const handle = await File.open(context, new OpenRequest({ uri }));
  try {
    return await File.read(context, handle, 4096n);
  } finally {
    await File.close(context, handle);
  }
}
```

`Directory.list` 返回 `Entry[]`；`File.read` 返回 `Uint8Array`，长度是 `bigint`。URI 必须来自宿主受管资源模型，不把 `C:\...`、任意 `file://` 或用户输入拼接成已授权 URI。相关权限包括 `filesystem.read`；句柄打开等操作还要求 `filesystem.grant_valid`，权限仍有效时由 Provider 静默重验，失效后按宿主流程处理，不能无限重试或自动扩大权限。

`createContext` 的权限数组只创建 legacy scope Context，不能取得 RFC-0031 的可信身份。沿用旧接口时，先 `loadOfslWasm('filesystem')`，并在该实例创建 context；其 owner 在全部借用操作和句柄关闭后 `await context.destroy()`，借用函数不销毁它。不同 unit/实例的 context 和句柄禁止互传；已关闭/销毁资源不得复用。当前 `FileHandle` 仍经 `File.close(context, handle)` 关闭，不提供 `dispose()`，不得伪造 raw handle。R1 公共 `ofsn_authority.h` 的 owner/grant/可信 Context ABI 见 [RFC-0031](../../rfc/RFC-0031-runtime-owner-capability-io-commit.md)；生产缺 protected bootstrap 时 Bind 返回 -5，功能测试夹具不代表宿主隔离。

`OFSLError`仅有`module/code/name/message`；filesystem按生成`code`（操作/规范化原因）控制，不含raw OS错误、路径、URI或token。分别处理权限、缺失、无Provider、非法URI和已销毁句柄；加载错误也可能是普通JS Error。

### nativeSdk [C++ 与 Native SDK 布局]

维护者提供的 Native SDK 与 npm 包是两个消费输入。这里用 `OFSL_OFSTD_ROOT` 表示解包后的 OFSTD profile 根、`OFSL_FILESYSTEM_ROOT` 表示 filesystem profile 根；每个根直接包含 `modules/`、`consumer/` 和 `manifest.json`。这些是消费者选定的 SDK 目录，不是 OFSL 源码根。

| 输入 | OFSTD foundation 相对路径 | filesystem 相对路径 |
|---|---|---|
| public headers | `modules/foundation/cpp/include` | `modules/filesystem/cpp/include` |
| C ABI import library | `modules/foundation/cpp/lib/windows-x64/ofsl_foundation.lib` | `modules/filesystem/cpp/lib/windows-x64/ofsl_filesystem.lib` |
| C++ wrapper archive | foundation 公开面为 header-only，无额外 wrapper archive | `modules/filesystem/cpp/lib/windows-x64/ofsl_filesystem_cpp_sdk_static.lib` |
| 运行 DLL | `modules/foundation/cpp/bin/windows-x64/ofsl_foundation.dll` | `modules/filesystem/cpp/bin/windows-x64/ofsl_filesystem.dll` |
| 资产合同 | `consumer/consumer-manifest.json`、`consumer/native-assets.json` | 相同相对文件名 |

其他 OFSTD unit 需要其自己的 public headers、C ABI 库、DLL 和已交付的 `ofsl_<unit>_cpp_sdk_static.lib`。多个单元不得混用不匹配版本的共享运行时或 context；依赖闭包按当前 manifest 交付。这里的 wrapper archive 是预编译 C++ 薄包装，不表示 Core 已静态链接；`.lib` 既可能是 archive 也可能是 DLL import library，要按 manifest 与交付说明识别。

#### nativeSdkExample [同步纯计算与宿主借用]

下面的可复制 `main.cpp` 用公开 Version 与 SHA256Context 验证分块已知向量，纯计算不要求服务或文件授权；失败非零退出。

```cpp
#include <Version.hpp>
#include <owners/hash/SHA256Context.hpp>
#include <iostream>
#include <stdexcept>
#include <vector>

int main() {
  try {
    std::cout << openfsn::foundation::Version::get().outVersion << '\n';
    auto hash = openfsn::crypto::hash::SHA256Context::create();
    hash.update(std::vector<std::uint8_t>{'a'});
    hash.update(std::vector<std::uint8_t>{'b', 'c'});
    const auto digest = hash.digestHex();
    if (digest != "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad") {
      throw std::runtime_error("SHA256 分块摘要不符合已知向量");
    }
    std::cout << digest << '\n';
    return 0;
  } catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 1;
  }
}
```

以下保留可信宿主接入 filesystem 的独立用法，不属于上述纯库 quickstart，且本轮未实跑；它另需同版 filesystem 包和真实授权 context/URI，不能自行伪造授权。

```cpp
#include <owners/Directory.hpp>
#include <iostream>
#include <string>

void list_granted_directory(const ofsn_context_t* borrowed_context,
                            const std::string& granted_uri) {
  openfsn::filesystem::OfslContext context(borrowed_context);
  try {
    const auto entries = openfsn::filesystem::Directory::list(
        context, openfsn::filesystem::PathRequest{granted_uri});
    for (const auto& entry : entries) {
      std::cout << entry.name << '\n';
    }
  } catch (const openfsn::filesystem::OFSLError& error) {
    std::cerr << error.module << ' ' << error.code << ' '
              << error.name << ' ' << error.message << '\n';
    throw;
  }
}
```

C++ `OfslContext` 借用 `const ofsn_context_t*`，不是自动创建或自动销毁授权的 RAII owner；生命周期由传入方掌握。C API 返回 `ofsn_status_t`，C++ SDK 失败抛 `OFSLError`，不要让 C++ 异常穿过应用自身的 C ABI。原始跨边界缓冲区必须按所收同版公开头的分配与释放合同管理，不与宿主分配器混用；若公开头与对应发行契约冲突，先报告交付 owner，不猜测符号、添加 alias 或改写制品；C++ SDK 返回的 STL 值则由正常 C++ 生命周期管理。

### cmakeConsumer [正式包的 CMake 消费入口]

Plan0048 新物化链从原包计划生成 `OFSLConfig.cmake`、版本与依赖配置；使用收到的正式 C++ 前缀及公开 target，不编译 OFSL 源码或手拼 DLL。旧 S48 不会被回写，若收到的前缀没有该配置，先要求提供相容的新包。2.8.1批次 crypto/OFSTD 正式 profile、打包和物化读回通过，独立 C++ 消费通过；filesystem/logger 未重跑 profile。

本例固定验证 OFSTD 与 crypto 的本地交付 `2.8.1` 组合；包身份以所收SDK `manifest.json` 和 package metadata 为准，C ABI 为另一版本字段。将本例与上面的纯计算 `main.cpp` 放入消费者项目。OFSTD 前缀为 `<sdk>/compositions/ofstd/cpp`，crypto 为 `<sdk>/modules/crypto/cpp`。

```cmake
cmake_minimum_required(VERSION 3.21)
project(OfslConsumer LANGUAGES CXX)
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(OFSL_OFSTD_PREFIX "" CACHE PATH "OFSTD 正式 C++ 前缀")
set(OFSL_CRYPTO_PREFIX "" CACHE PATH "crypto 正式 C++ 前缀")
set(OFSL_LINKAGE shared CACHE STRING "OFSL 链接方式")
if(NOT OFSL_OFSTD_PREFIX OR NOT OFSL_CRYPTO_PREFIX)
  message(FATAL_ERROR "请显式设置 OFSL_OFSTD_PREFIX 和 OFSL_CRYPTO_PREFIX")
endif()

set(OFSL_DIR "${OFSL_OFSTD_PREFIX}/lib/cmake/OFSL")
find_package(OFSL 2.8.1 EXACT CONFIG REQUIRED COMPONENTS ofstd)
set(OFSL_DIR "${OFSL_CRYPTO_PREFIX}/lib/cmake/OFSL")
find_package(OFSL 2.8.1 EXACT CONFIG REQUIRED COMPONENTS crypto)
add_executable(ofsl-consumer main.cpp)
target_link_libraries(ofsl-consumer PRIVATE OFSL::ofstd OFSL::crypto)
ofsl_copy_runtime_dependencies(ofsl-consumer)
```

#### nativeBuild [构建与部署]

```powershell
cmake -S . -B build -A x64 -DOFSL_OFSTD_PREFIX=D:/sdk/ofstd/compositions/ofstd/cpp -DOFSL_CRYPTO_PREFIX=D:/sdk/crypto/modules/crypto/cpp -DOFSL_LINKAGE=shared
cmake --build build --config Release
./build/Release/ofsl-consumer.exe
```

命令要求已具备相容工具链，实际 SDK 路径替换示例值；`-A x64` 仅适用于相应 Visual Studio generator。CRT 必须匹配同次交付事实，不能把 shared Core 的 C++ wrapper archive 当作 static Core；本轮正式包配置仅支持 shared。`ofsl_copy_runtime_dependencies` 从链接 target 闭包复制 DLL，仍须核对包内资产清单、OS/架构、C++ ABI、CRT 及配置；运行库必须与 import library 同候选。缺资产或不支持的 linkage 明确失败，不从系统任意目录补找 DLL。

### consumerManifest [公开 consumer-kit 与 manifest]

安装 consumer-kit 后可从消费者项目的本地 `node_modules/.bin/ofsl-consumer` 运行 CLI。Windows PowerShell 例：

```powershell
./node_modules/.bin/ofsl-consumer.cmd inspect --manifest ./vendor/ofsl/ofstd/consumer/consumer-manifest.json
./node_modules/.bin/ofsl-consumer.cmd route --manifest ./vendor/ofsl/ofstd/consumer/consumer-manifest.json --host browser
./node_modules/.bin/ofsl-consumer.cmd route --manifest ./vendor/ofsl/ofstd/consumer/consumer-manifest.json --host windows
./node_modules/.bin/ofsl-consumer.cmd verify-assets --manifest ./vendor/ofsl/ofstd/consumer/consumer-manifest.json --asset-root ./vendor/ofsl/ofstd
```

macOS/Linux 使用无 `.cmd` 后缀的本地入口。不要用 `npx` 自动下载未知版本代替本地工具。manifest 必须属于同一 SDK；`--asset-root` 指向包含其 `modules/` 的 profile 根，不是 `consumer/` 子目录。`assetRoot` 的 `..` 是交付 manifest 的根定位字段，资产项 `path` 必须留在资产根内，消费者不得改写原 manifest 或重算摘要来消除失败。

| 命令/公开 API | 必须检查的结果 |
|---|---|
| `inspect` / `loadConsumerManifest` | schema、modules、packages、targets、nativeAssets；读取成功不证明运行成功 |
| `route` / `selectSdkRoute(manifest, {host})` | `status: available`、实际 target/kind/资产；CLI 不可用时退出 `2` |
| `verify-assets` / `verifyNativeAssets` | `status: pass` 和逐项结果；失败退出 `1`，不能仅看文件存在 |
| `copy-assets` / `copyNativeAssets` | 校验后复制到调用方授权目录；复制成功不证明 EXE 启动或权限隔离 |
| `resolveCapability(manifest, id)` | 仅查询 manifest 真正声明的能力；没有该 ID 时 `unavailable` |

`node`/`browser`/`web`走WASM/TS/JS；`windows`/`ofsui`要求Native且不降级。当前生成/派生manifest不写`consumerHints`；冻结2.8.1原件可能保留该字段且不修改。路由/资产依据`routes`、`packages`、`assets`、`nativeAssets`、`source`。consumer-kit仍接受通用`consumerHints[host].route/routes`，但hint不证明可用或接受。先检查`route --host <host>`为`available`，再检查`verify-assets`为`pass`。fresh/offline用独立package.json/node_modules和固定tgz；无Junction、sibling/source/workspace或OFSL根scripts依赖。Native看公开CMake/headers/DLL；Browser看TS/Runtime/WASM与真实资产URL。

### apiLookup [不读实现查 API]

| 问题 | 第一查阅面 | 如何使用 |
|---|---|---|
| 包可 import 哪些路径 | 所装包 `package.json.exports` | 只 import 显式入口，按 types/import/default 条件解析 |
| 类、方法、参数、返回值 | `.d.ts` / public `.hpp` | IDE 跳转到声明；看具体 owner，不能从模块名猜类名 |
| 公开符号与多语言映射 | 包的 `./api` catalog | 先读 base，再按 `includes[].file` 读取全部分类文件 |
| C ABI、生命周期、状态 | 同版 public C headers | 按声明管理 owner、borrow、销毁和错误 |
| 可交付宿主与资产 | consumer manifest、native-assets、SDK manifest | 先 route，再校验，再在真实宿主运行 |

Node ESM 可用公开导出解析并读取 catalog，不依赖 JSON import attributes 的版本差异：

```javascript
import { readFile } from 'node:fs/promises';

const apiUrl = new URL(import.meta.resolve('@openfsn/ofstd/api'));
const base = JSON.parse(await readFile(apiUrl, 'utf8'));
const fragments = await Promise.all((base.includes ?? []).map(async item =>
  JSON.parse(await readFile(new URL(item.file, apiUrl), 'utf8'))));
console.log(base.package, fragments.length);
```

base 的 `symbols` 可能为空而 `includes` 非空，不能据此宣布“没有 API”。详细参数仍以同版声明/头文件为准。仓库根 `openfsn.package.json` 中的 API 路径配置不等于仓根已有 catalog；消费者从实际安装包 `./api` 读取。需要通用 catalog 校验器时，可另行获取相容的 `@openfsn/package-config/api` 公共工具，不能从 OFSL 根脚本导入私有 adapter。

### troubleshooting [排错与迁移]

| 现象 | 有界检查 | 正常处置 |
|---|---|---|
| 离线安装缺依赖 | tarball 名称/版本、dependencies、离线来源和 lock | 向交付方取得完整闭包；不改为源码 fallback |
| `ERR_PACKAGE_PATH_NOT_EXPORTED` | 当前包 exports、大小写、下划线 | 改用真实公开入口；没有入口则报告缺口 |
| WASM URL/404/加载失败 | 配置时序、glue/wasm 邻接、HTTP/CORS/CSP、宿主支持 | 修正部署资产 URL；不伪造实现返回值 |
| 只有类型能通过，运行失败 | 是否实际加载 WASM、是否配置对应 unit | 以实际调用结果排查；类型不是行为证据 |
| filesystem 操作失败 | 同版`OFSLError.code`及操作/规范化原因、真实授权与owner | 遵循[文件公开错误合同](../../filesystem/universal/0001-filesystem-public-error-contract.md)；`existsSync`权限拒绝返回`false`，已尝试关闭的终态错误不重试 |
| C++ unresolved external | wrapper archive、C ABI import library、target与候选 | 补齐正式交付依赖；不编译 wrapper/Core 源码 |
| EXE 缺 DLL/无法加载 | manifest、依赖 DLL、架构/CRT、同候选版本 | 部署受控的匹配 DLL；不得靠全局 PATH 碰运气 |
| manifest hash/资产失败 | 资产根、所收制品身份与原清单 | 保全失败并向维护者报告；不改 hash 或冻结证据 |
| 本机成功但其他宿主失败 | 该宿主真实制品与证据 | 记录为该平台未验证/阻塞，不扩大 GO |

迁移时按“锁旧包与原 manifest → 查新公开 exports/声明 → 修改调用与资源管理 → 换成整组新制品 → 验证结果和失败路径”推进。V2 命名/参数/owner 按实际声明迁移，不保留已退役类名、C 符号、SDK target、alias、forwarder 或 shim。安全性和行为不明时向 owner 报告，不能根据旧 README 的历史失败就断言当前制品仍失败。

### ofscIntegration [OFSC 6.3 接入步骤与支持边界]

1. 任一下游可直接消费固定OFSL产物；OFSL无需OFSC checkout、程序、配置或接入。OFSC只是示例。
2. 读取固定根receipt、profile manifest、consumer manifest；逐个tarball按package.json锁包版本，不从suite/source猜。
3. 先检查`route --host <host>`为`available`、`verify-assets`为`pass`，再按public exports和`./api` catalog选入口。
4. Native用匹配SDK的公开CMake/headers/import library/DLL；Browser用公开TS/Runtime/WASM与部署URL。消费方不读OFSL源码、Core、wrapper.cpp或scripts。
5. fresh/offline项目自有package.json与node_modules，只装固定tgz；无Junction、sibling/source/workspace泄漏。按真实宿主结果验收。
6. Node语义映射和专用验收归下游owner。filesystem仅按生成code/规范化原因处理，不提供raw OS字段。OFSL固定包或手册通过不等于下游接受，也不是OFSL稳定前置。

报告问题时提供包/库版本、候选身份、OS/架构/编译器、公开入口、最小调用、实际输出及 `OFSLError` 字段，附脱敏 manifest 与资产校验结果。禁止提交或上传密钥、token、口令、私人路径内容和授权文件数据。仓库采用 Apache-2.0，原文见[根 LICENSE](../../../LICENSE)。已核对的 S48 A 四个 tarball 未包含 LICENSE/NOTICE，本轮新增仓库文档不改变冻结包；正式发布前，交付方必须补齐适用的许可、第三方 notices 与消费者文档闭包。正式支持平台和 release 状态以对应发行记录为准。

### copyableExamples [可复制文件与最小运行核对]

[最小示例目录](../../../examples/quickstart/README.md)提供 Version 最小调用 `version.mjs`、`native/main.cpp` 和 `native/CMakeLists.txt`。将文件复制到消费者项目，按安装与构建前提执行，不以 OFSL 仓库路径替代包入口。

2026-10-20 的 S48 A Version 查验记录保留。2026-10-21 使用本轮正式 crypto/OFSTD 包独立离线安装，Node 与 Chromium 实际验证 SHA256 的 `abc` 向量、分块与 teardown 后拒绝；Windows x64 shared C++ 复制本目录两文件后构建运行，输出 `281474976710656` 和 `ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad`，12 个所需 DLL 自动复制。产品版本为本次固定组合 2.0.0，C ABI 1.0.0 单独核对。受保护 filesystem 未实跑，冻结 S48 包不回写。

### wasmAssets [零配置、严格资产与加载诊断]

普通消费可直接运行，无需 Runtime 接线：

```javascript
import { Version } from '@openfsn/ofstd';

const result = await Version.get();
console.log(result.outVersion.toString());
```

下例在默认包位置启用可选严格校验，并调用两个公开单元。集中部署时，改为 `resolveWasmAsset(unit, { assetBaseURL: 'https://example.invalid/ofstd/' })`；实际目录必须由部署方提供，保留包内相对布局，base 必须是以 `/` 结尾、无 query/fragment 的绝对 `file:`、`http:` 或 `https:` URL。

```javascript
import { Version } from '@openfsn/ofstd';
import { NumericArithmetic, NumericOperation, NumericType } from '@openfsn/ofstd/numeric';
import { resolveWasmAsset } from '@openfsn/ofstd/assets';
import { configureOfslRuntime } from '@openfsn/ofsl-runtime';

const assets = Object.fromEntries(['foundation', 'numeric'].map(unit =>
  [unit, resolveWasmAsset(unit)]));
configureOfslRuntime({
  moduleUrls: Object.fromEntries(Object.entries(assets).map(([unit, asset]) =>
    [unit, asset.moduleUrl])),
  assetIdentities: Object.fromEntries(Object.entries(assets).map(([unit, asset]) =>
    [unit, asset.assetIdentity])),
});
console.log((await Version.get()).outVersion.toString());
const sum = await NumericArithmetic.binary(
  NumericOperation.ADD, NumericType.UINT32, 2n, NumericType.UINT32, 3n);
console.log(sum.payload.toString());
```

不配置 `assetIdentities` 时使用普通加载；按 unit 配置后，生成 SDK 自然走同一 Runtime 严格路径。严格路径验证声明格式、unit、实际 WASM 长度与 SHA-256，执行校验的同份字节，并在业务调用前核对 C ABI；拒绝外部实例或工厂。七字段中的 `packageName`、`packageVersion`、`inputDigest` 是受管包声明，不能仅凭格式合法证明实际产品或源码身份；C ABI 不等于产品版本。此校验不证明 glue 签名、供应链完整性、安全隔离或正式 release。不要修改身份字段来掩盖不匹配；取得正确的整组包和原资产。

### wasmLoadDiagnostics [六阶段加载诊断]

加载异常使用稳定 `code`、`moduleName`、`stage`、`url`、`reason`；`OFSLError` 的 Core 业务错误仍按其 `module/code/name` 处理。六阶段映射如下，不从单个加载异常推断 CORS、CSP 或 MIME 根因：

| `stage` | `code` | 定位范围 |
|---|---|---|
| `resolve` | `OFSL_WASM_RESOLVE_FAILED` | 单元、配置、身份声明或 URL 选择 |
| `import` | `OFSL_WASM_IMPORT_FAILED` | glue 导入与工厂导出 |
| `wasm-read` | `OFSL_WASM_READ_FAILED` | 严格路径的实际字节读取 |
| `integrity` | `OFSL_WASM_INTEGRITY_FAILED` | 严格路径的字节数或 SHA-256 |
| `factory` | `OFSL_WASM_FACTORY_FAILED` | 工厂创建与实例化 |
| `abi` | `OFSL_WASM_ABI_FAILED` | 严格路径的 canonical owner 或 C ABI 核对 |

`url` 与默认 message 去掉 userinfo、query、fragment；无可解析 URL 为 `null`，缺根因证据时 `reason` 为 `unknown`。`status/mime` 仅来自严格路径本次真实 WASM Response；不会为补诊断额外发请求。普通加载的 WASM 网络失败可能发生在 `factory` 阶段。日志应显式选取这些字段，禁止直接记录整个异常、原始 `cause`、原始 URL 或请求凭据；`cause` 保留原值，仅供获授权的显式调试，不保证已脱敏。此处 JavaScript 加载 code 不新增全局 C 错误码。


本轮 Chromium 真实负例中，WASM 404 返回 `wasm-read/http-status`；glue MIME、CORS、CSP 场景均为 `import/unknown`，根因由真实浏览器网络与策略证据确认，不能称作 Runtime 自动诊断。严格模式读取 `application/octet-stream` 的 WASM 成功，不要求流式编译 MIME。

2.8.1文件错误按生成`code`与规范化原因；不含raw errno、NTSTATUS、GetLastError、路径/URI/句柄/token。`existsSync`缺失或访问/授权拒绝返回`false`；close尝试后的终态不重试。详见[文件公开错误合同](../../filesystem/universal/0001-filesystem-public-error-contract.md)。Native授权域共用同一Runtime，不跨profile共享token。
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

2.9.0 已封版 `@openfsn/ofsl-database`（SQLite SOCI 4.1.4+可信宿主，11 API，`executeBatch` 关）三平台固定槽并过 G5 消费实测，2.8.3/2.8.2 只读；MySQL/RFC-0026 延期。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

让任一下游凭固定包、receipt、manifest、exports和API catalog独立完成route/资产核对、安装与真实宿主验收，不依赖OFSC接入。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

2.9.0（dd6a2a89e）已完成 `dist/{web,windows-x64,linux-x64}/2.9.0/` 封版（17/15/15 包）与三平台 G5 离线消费实测；Web 需 COOP/COEP+DedicatedWorker OPFS（Chrome/Edge/FF>=120），Native 经 `install:sdk`+`find_package(OFSLDatabase)`（Linux 数据根须 ext4/tmpfs）；2.8.2/2.8.3 只读。见 [Plan0007](../../_cross-module/plan/0007-database-sqlite-mysql-unified-api-plan.md)、[Plan0008](../../_tooling/plan/0008-ofsl-consumer-package-and-native-delivery-plan.md)。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0 | 2026-11-25 | 登记 2.9.0 三平台固定槽封版及 G5 离线消费实测通过。
- 1.0 | 2026-11-25 | 补充 2.9.0 `@openfsn/ofsl-database`（Web OPFS / Win / Linux）消费说明与边界。
- 1.0 | 2026-10-20 | 新增 npm/Native 消费者路线、真实公共示例、资产与 API 查阅、排错迁移及 OFSC 接入边界。
