---
id: ofsl-config-plan-0001-module-implementation
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: config
version: "0.2.5"
datetime: "2026-12-08T09:25:00+08:00"
---

# title [独立配置模块沿既有契约Core双轨ABI生成SDK与版本交付链实施验收计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

RFC-0037已获维护者批准并授权本仓Config候选实施。解析复用 OFSTD Collections，文件读取复用 filesystem，Config Core 承担有序来源查询和状态替换；契约、Core 与 Native 接线已接入，验收门仍未全部闭合。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 开发索引 |
| `overview` | 目标与边界 |
| `scope` | 授权内候选写集 |
| `implementationPlan` | 需求、依赖和原链分批验证 |
| `timeline` | 阶段里程碑 |
| `risks` | 直接风险与处理 |
| `structuredRules` | 可核查约束 |
| `featureList` | 未实施功能 |
| `acceptanceRecords` | 实际证据状态 |
| `currentStatus` | 待批准状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[开发索引](../../development/README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

把用户要求的独立配置 ABI / SDK 实现为 OFSL 正式模块，沿已有 crypto、language、filesystem 和 OFSTD 能力复用，无第二生成器、Provider、矩阵 runner 或产品版本源。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

现有 Collections 普通 JSON 解析返回 `CanonicalJsonValue`，可作为 Config 的按值输入。Commons 提供已有点路径及来源体验参考。准入和依赖边见[RFC-0037](../../rfc/RFC-0037-config-module.md)。实施后公开接口以唯一 `.ofsl.ts` 为准。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 模块实施者、独立审查者和维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

实施范围由 RFC-0037 确定。产品开发须完成 RFC 准入并取得实施授权。本轮修订方案及证据说明，保留现有文件消费示例和待验收状态。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| Owner / 路径 | 必要变更 |
|---|---|
| `ofsl/dsl/modules/config/config.ofsl.ts` | 唯一公开契约、模块错误、resource、requires与public projection。 |
| `ofsl/registry/modules.json`、错误分配及原profile配置 | 按现有声明增量接入独立config；错误登记按正式生成入口。 |
| `ofsl/ir/config/`、`ofsl/idl/config/`、版本化生成输出 | 仅通过Compiler/Generator派生，不手改生成物。 |
| `cpp/core/config/` | 复用 Collections JSON 值入口及 OFSTD codec/storage，负责来源、查询、错误映射及原子替换。 |
| `cpp/core/collections/` 和现有 DAG/CMake | 同一普通 JSON 解析 Core。Collections owner 提供统一内部值入口，沿用 UTF-8 校验及原解析器。现有公开 validate/format/canonicalize 与 Config 复用该入口。 |
| `tests/modules/config/`、必要定向契约测试 | 使用原通用matrix和同源向量；不复制framework/adapter/runner主循环。 |
| 既有Generator/build/pack模块接入点 | 优先只增声明；确认通用链实际缺口后在原owner最小扩展，不按模块另建生成、打包或消费链。 |
| `docs/architecture/`、开发/RFC索引及config消费者说明 | 批准后同步准入、模块定位与使用入口，状态只记本计划；不触碰Junction外部owner。 |
| `openfsn.package.json`及正式派生元数据 | 实施验收阶段按当前版本规则形成新候选身份，保护在用/冻结固定槽，禁止另存版本源。 |
| `temp/config-module-20261205/` | 本轮输入、定向诊断与必要后续证据；可重建草稿按归属清理。 |

衔接 [Plan0010](../../_cross-module/plan/0010-ofsl-v2-16-to-v2-19-ofsc-ofsbt-roadmap-plan.md) `v2.16.0` 晋升与 [RFC-0040](../../rfc/RFC-0040-dsl-target-support-and-web-compile-time-errors.md) `web=supported`。
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### requirements [需求定义]

| 编号 | 可观察结果 |
|---|---|
| R1 | 注册独立 profile，受限TS契约经原Compiler/VerifyIRPass/Generator得到C ABI、C++、TS/WASM；相同文本只由同一Core解析。 |
| R2 | 来源优先级、null与缺失、严格类型、点路径及RFC6901精确入口、数组、UTF-8、重复键、数值与资源预算符合合同；replace失败后读回旧值。 |
| R3 | Windows Native、Linux Native及浏览器WASM以相同向量验证公开ABI/SDK；平台不可执行时明确记录缺口，不用Native替Web。 |
| R4 | 通过filesystem公开入口读取真实UTF-8 JSON文件，再按值传给config查询；覆盖中文键值、低层补值、文件拒绝/错误、解析失败与资源销毁，无跨模块句柄。 |
| R5 | 原build:profiles、pack:sdk、materialize:sdk、readback与独立source-free C++/TS消费者可以仅消费版本化受管包完成文件查询。 |
| R6 | 相关文档、依赖许可、原矩阵、适用CI/audit/hook通过并完成独立审查及三个确认节点后，才提交本任务候选。 |

### contractSemantics [来源与查询合同]

`ConfigSource`拟为`{name:string,data:bytes}`，sources为有序数组，名称唯一、非空且最多128个UTF-8字节；data是完整UTF-8 JSON字节，不是ABI载体JSON文本。filesystem生成SDK的`Uint8Array`或Native字节直接按值输入，不经JS默认TextDecoder。由 Collections 验证 UTF-8 和普通 JSON 语法，拒绝重复键、注释、尾逗号及尾随垃圾。Config 在同一解析所得值上拒绝非对象根。零来源是合法空配置。环境来源由宿主提供显式快照并编码成同一种来源；Core/SDK不扫描环境或自动取数。

`create()`只建立空实例；`replace(request)`接收`ConfigSourcesRequest{sources:ConfigSource[]}`并完整验证后原子切换。Request和Source均声明`rejectUnknownFields=true`；replace复用已有v2.1普通异步、`generatedCoreAnchor`、`legacy_literal`授权路由、`requires=[]`、`capture_entry_time=true`及`canonical_input_max_bytes=8388608`，不使用deferred或asyncPublicMethod。沿现行TS Promise、C++和C ABI普通异步投影，资源借用持续到操作完成；不得在await前dispose。编译器/生成器已支持此类入口，参照database.query与filesystem.readAllAsync，禁止给config另建异步runner。

每次查询在每个来源独立查找同一路径，首个存在值胜出；显式`null/false/0/空字符串/空容器`均是存在值。不同来源不深合并；读取对象返回该来源原对象，查询其缺失子键仍可命中后续来源。读取根对象也遵守首个存在值，不生成合成合并视图。

`get/find/has/getString/getBoolean/getNumber`默认接受点路径，如`app.database.host`；空串读取根。非空点路径禁止前导、尾随或连续点形成空段，不复制Commons的隐式过滤。数组索引为无前导零的非负十进制（零用`0`）。`getPointer/findPointer`显式接受RFC6901，`~0/~1`解码及数组索引同样严格，非法转义拒绝；用于含点、斜线、波浪号或空键名的精确访问。两种语法只负责归一出键段，Core使用同一来源优先级和查询实现，不自动猜测语法。

`get/getPointer`缺失报`KEY_NOT_FOUND`；`find/findPointer`返回`{found,value,source}`，缺失为`false/null/""`，存在null时found为true。严格类型读取只接受对应JSON类型，错类型报`TYPE_MISMATCH`；不隐式转换或用默认值吞掉配置错误。整数超出JS安全区间拒绝，包括指数形式；精确大整数应以字符串配置。解析或替换失败不得改变旧来源及查询结果。

#### configBudgets [普通 JSON 和 ABI 的预算]

解析预算为32来源、每源原始字节1MiB、总原始字节4MiB、嵌套深度32、总值节点32768、每字符串UTF-8字节1MiB、每路径UTF-8字节4096。共享解析检查深度、节点、字符串和重复键。Config 限制来源数及聚合预算，并沿用原数值和编码合同。核对单源节点计数与跨来源剩余额度，输入交给解析前校验大小，发布前校验对象根和输出预算。

闭合request的ABI输入carrier上限为8MiB，在解码/分配前由原Generator入口检查，并用同一上限解码。bytes在canonical carrier内为Base64url；4MiB原始数据约5.34MiB，另加32个来源名最坏转义（每名最多768字节）、对象/数组及bytes载体封套仍低于8MiB。输入封套depth/nodes服从原64/65536预算，source数量及name另由Core校验。G1需按实际生成descriptor核对该上界和恰好/越界向量，不以静态估算替代产品验收。

模块输出carrier预算为8MiB。replace发布前须使用既有OFSTD codec预检每源根对象，要求canonical结果不超过8MiB-1024且满足深度32/节点32768；1024字节给`find`封套和来源名最坏转义留余量，保证已接受文档的根/子树和find结果均能在原64/65536结构预算内返回。Core先验证预算再生成边界输出，超限显式失败；不允许接受后才发现基本根查询不可编码。错误日志不含原文或配置值。共享codec、carrier类型和原预算不变。

### dependencies [依赖与前置条件]

[RFC-0037](../../rfc/RFC-0037-config-module.md)获批并取得用户实施授权后，按原 DAG 准入 Config → Collections。复用现有 parse 产出的 `CanonicalJsonValue`，核对重复键、UTF-8/NUL、深度、节点、数字及聚合预算。若存在真实缺口，回到 Collections owner 补共享能力或修订 RFC。

架构按 [OFSL-Architecture](../../architecture/OFSL-Architecture.md)、OFSL-Core及实际涉及SPEC；模块准入前不把config加入正式白名单/activeProfiles。

公共接线只引用[原模块注册与交付指南](../../development/README.md#moduleextensionroute-新增模块接入入口)。Config 在 G1 核实 whitelist、staged/active、矩阵、错误登记及默认 profile，再用原 DSL/Compiler/Generator。开发时显式选择 `config`，晋升与默认选择按指南执行。

文件安全与授权继续归filesystem原合同；其未完成平台隔离或Provider验收不得由config示例宣称完成。

### steps [实施步骤]

- [x] **G0准入（通过）**：RFC-0037已accepted，维护者批准Config模块及唯一Config→Collections源码/DAG边，且本轮已授权本仓隔离候选开发与验证；G1—G5工程与运行验收仍待完成。
- [ ] **G1 契约和注册**：使用独立 `.ofsl.ts`、现有 modules/errors registry 及 DAG。核对闭合 request 的预解码限长、普通异步 replace 与查询返回 projection。按原接入入口生成 anchor、C ABI 及 SDK。
- [ ] **G2 同源 Core**：Collections owner 提供内部 `CanonicalJsonValue` 和节点计数入口，接受 Config 传入的单源剩余预算，复用现有 UTF-8、语法与错误检查。Config 负责累计额度、查询及替换。双轨核对实际源集和调用。
- [ ] **G3 行为与工程验收**：从原 test:matrix 跑配置与解析边界，验证旧状态保留，复用 Collections 原回归及适用 CI。文件消费者用 managed `File.readAsync(context, owner, request)` 读取受管 `datafile://` 测试文件，验证真实授权允许和拒绝，再把字节传给 Config。
- [ ] **G4 固定包验收**：Config 在隔离候选获批晋升 active 后，走原 build:profiles、pack:sdk、materialize:sdk 和 readback。隔离 Windows/Linux Native C++ 与 Web TS/WASM 消费者，核对固定兼容版本组合中的 Config、filesystem 及依赖闭包。
- [ ] **G5 收口**：核对适用审计和证据。需要正式 release 时按原接入入口的发布 owner 扩展与基线验收，不把本次仓内验收当作正式发布。

### publicInterface [拟议接口设计]

以下声明是供维护者审阅的接口设计输入，**示意，非规范；Config 尚未生成或实现，不能作为可安装、可执行的 SDK 声明使用**。未来获准开发后，唯一接口书写面为 `ofsl/dsl/modules/config/config.ofsl.ts`，C ABI、C++ 与 TypeScript 声明均由原生成链派生；本节示例按生成结果核对，不另行手工维护一套 SDK。此处用 interface 展示 DTO 的字段形状；正式 SDK 的值类型构造方式沿用既有 Generator。

```ts
import type { JsonValue } from "@openfsn/ofsl-runtime";

/** 一个配置来源，data 为原始 UTF-8 JSON 字节。 */
interface ConfigSource {
  name: string;
  data: Uint8Array;
}

/** 来源从前到后依次查询，先声明者优先。 */
interface ConfigSourcesRequest {
  sources: ConfigSource[];
}

interface ConfigLookup {
  found: boolean;
  value: JsonValue;
  source: string;
}

declare class Config {
  private constructor();

  static create(): Promise<Config>;
  replace(request: ConfigSourcesRequest): Promise<void>;

  has(path: string): Promise<boolean>;
  find(path: string): Promise<ConfigLookup>;
  get(path: string): Promise<JsonValue>;

  getString(path: string): Promise<string>;
  getBoolean(path: string): Promise<boolean>;
  getNumber(path: string): Promise<number>;

  findPointer(pointer: string): Promise<ConfigLookup>;
  getPointer(pointer: string): Promise<JsonValue>;

  dispose(): Promise<void>;
}
```

接口的来源、路径、错误、数值和预算语义统一遵守本节上方 `contractSemantics`，不因 SDK 语言分叉。`get` 缺失报 `KEY_NOT_FOUND`，严格类型读取错类型报 `TYPE_MISMATCH`；`find` 通过 `found` 区分缺失和显式 null。初版不承诺同一实例并发使用；等待 replace 完成后再查询、再次替换或销毁，不在等待期间调用 dispose。

C ABI 沿用既有状态码、输出参数、不透明 resource 和普通异步 operation 投影，不手写新 ABI 协议。TS 生成门面沿既有 owner 模板返回 Promise；C++ 普通异步方法沿原包装等待 operation 完成后返回契约结果，操作句柄由原 RAII 包装管理。Config 内存操作不传 filesystem context；文件权限仍由 filesystem 逐操作负责。

对象查询不会自动生成合并视图：高优先级来源只有 `server.port`、低优先级来源有 `server.host` 时，`getString("server.host")` 可回落，但 `get("server")` 返回高优先级来源的原对象。此规则与显式 null 阻止回落一并作为后续真实向量，不能在 SDK 添加深合并或默认值兜底。

### exampleInputs [双语示例共同输入]

以下两个文件仅为示例输入，尚未写入产品或作为运行测试执行。文件 URI 由宿主提供，不在示例中假定宿主根目录或创建权限。

`defaults.json`：

```json
{
  "server": { "host": "127.0.0.1", "port": 8080 },
  "feature": { "enabled": false },
  "display.name": "配置示例",
  "nullable": "后备值"
}
```

`local.json`：

```json
{
  "server": { "port": 9000 },
  "feature": { "enabled": true },
  "nullable": null
}
```

两种 SDK 均按 local、defaults 的顺序传入，预期如下；这些是待验证的期望，不是已取得的测试结果。

示例导出、DTO构造和头文件最终按原Generator确认；filesystem请求字段沿既有DSL，TS的uint64用bigint。可信宿主提供 filesystem context、同一授权会话的 owner 令牌及受管 `datafile://` URI。两份示例借用该会话，Config 只接收返回的字节。文件获取先采用本计划单源1MiB上限加1字节的读取预算，读取后立即拒绝超限。额外1字节用于发现超限；如果既有文件接口先报告预算或授权错误，直接传播且不调用 replace。本例固定两个来源，分别不超过1MiB后总字节自然不超过2MiB，满足4MiB总上限；扩展更多来源时还须累计约束文件获取总预算。该限额是本计划预算的示意投影，不另建limits配置真源。

| 查询 | 预期结果 |
|---|---|
| `getString("server.host")` | `127.0.0.1`，来自 defaults |
| `getNumber("server.port")` | `9000`，来自 local |
| `getBoolean("feature.enabled")` | `true`，来自 local |
| `find("nullable")` | found=true、value=null、source=local，不采用后备值 |
| `find("logging.level")` | found=false、value=null、source为空字符串 |
| `getPointer("/display.name")` | `配置示例`，精确访问含点键名 |

### typescriptExample [TypeScript文件读取与配置查询示例]

**示意，非规范；Config 契约与 Core 已接入；本示意片段未作为独立目标编译或运行，不替代产品验收；前置条件与预算见共同输入。**

```ts
import { Config, ConfigSource, ConfigSourcesRequest } from "@openfsn/ofsl-config";
import { File } from "@openfsn/ofsl-filesystem";
import type { OfslContext } from "@openfsn/ofsl-runtime";

async function readSettings(
  filesystemContext: OfslContext,
  filesystemOwner: Uint8Array,
  localUri: string,
  defaultsUri: string,
) {
  const maxSourceBytes = 1_048_576;
  const localData = await File.readAsync(
    filesystemContext, filesystemOwner,
    { uri: localUri, offset: 0n, length: BigInt(maxSourceBytes + 1) },
  );
  if (localData.byteLength > maxSourceBytes) throw new RangeError("local来源超限");

  const defaultsData = await File.readAsync(
    filesystemContext, filesystemOwner,
    { uri: defaultsUri, offset: 0n, length: BigInt(maxSourceBytes + 1) },
  );
  if (defaultsData.byteLength > maxSourceBytes) throw new RangeError("defaults来源超限");

  const config = await Config.create();
  try {
    await config.replace(
      new ConfigSourcesRequest({
        sources: [
          new ConfigSource({ name: "local", data: localData }),
          new ConfigSource({ name: "defaults", data: defaultsData }),
        ],
      }),
    );

    console.log(await config.getString("server.host"));
    console.log(await config.getNumber("server.port"));
    console.log(await config.getBoolean("feature.enabled"));

    const port = await config.find("server.port");
    console.log(port.source);

    const nullable = await config.find("nullable");
    console.log(nullable.found, nullable.value);

    const missing = await config.find("logging.level");
    console.log(missing.found);

    console.log(await config.getPointer("/display.name"));
  } finally {
    await config.dispose();
  }
}
```

文件获取失败、权限拒绝和配置错误沿原错误链传播，示例不把缺文件当作默认空配置。filesystem 字节按值传入 Config，不跨单元传递文件句柄、context 或 WASM 线性内存指针。之后需要更新时，再显式等待 replace；失败后旧配置保持不变。

### cppExample [C++文件读取与配置查询示例]

**示意，非规范；Config 契约与 Core 已接入；本示意片段未作为独立目标编译或运行，不替代产品验收；前置条件与预算见共同输入。**

```cpp
#include <owners/Config.hpp>
#include <owners/File.hpp>

#include <iostream>
#include <cstdint>
#include <span>
#include <stdexcept>
#include <string>

void read_settings(
    const ofsn_context_t* borrowed_filesystem_context,
    std::span<const std::uint8_t> filesystem_owner,
    const std::string& local_uri,
    const std::string& defaults_uri) {
  namespace fs = openfsn::filesystem;
  namespace cfg = openfsn::config;

  fs::OfslContext filesystem_context(borrowed_filesystem_context);

  constexpr std::uint64_t max_source_bytes = 1'048'576;
  const auto local_data = fs::File::readAsync(
      filesystem_context, filesystem_owner, {local_uri, 0ULL, max_source_bytes + 1});
  if (local_data.size() > max_source_bytes) throw std::length_error("local来源超限");
  const auto defaults_data = fs::File::readAsync(
      filesystem_context, filesystem_owner, {defaults_uri, 0ULL, max_source_bytes + 1});
  if (defaults_data.size() > max_source_bytes) throw std::length_error("defaults来源超限");

  auto config = cfg::Config::create();

  cfg::ConfigSourcesRequest request;
  request.sources = {
      cfg::ConfigSource{"local", local_data},
      cfg::ConfigSource{"defaults", defaults_data},
  };
  config.replace(request);

  std::cout << std::boolalpha;
  std::cout << config.getString("server.host") << '\n';       // 127.0.0.1
  std::cout << config.getNumber("server.port") << '\n';       // 9000
  std::cout << config.getBoolean("feature.enabled") << '\n'; // true

  const auto port = config.find("server.port");
  std::cout << port.source << '\n';                          // local

  const auto missing = config.find("logging.level");
  std::cout << missing.found << '\n';                        // false

  // 作用域结束，由既有生成 RAII 包装释放 Config 实例。
}
```

调用方按既有 OFSLError 合同处理错误。借用的 filesystem context 不因创建 Config 而转移所有权；Config 只拥有自己的来源快照及本单元资源。C++ Native 和 TS/WASM 的配置解析、查询、类型判断及优先级必须进入同一个 C++ Core。

### packageConfigSsot [package-config与config的SSOT职责边界]

`@openfsn/package-config` 与拟议 `@openfsn/ofsl-config` 分属工程和应用运行阶段。两个包并存不自动构成双 SSOT；同一工程事实、schema 或构建决策出现两个权威解释入口才构成冲突。当前 package-config 的正式行为见[包说明](../../../packages/package-config/README.md)和[加载入口](../../../packages/package-config/src/packageConfig.js)：显式 SourceRoot、固定读取 openfsn.package.json、工程字段校验和产物路径解析。

| 维度 | package-config | 拟议 config 模块 |
|---|---|---|
| 使用阶段 | Node.js工程、CLI、构建、打包和安装工具 | 应用运行时的Native与WASM |
| 主要输入 | 显式SourceRoot下的openfsn.package.json | 应用JSON配置字节及有序来源 |
| 权威职责 | 包身份、产品版本、工程schema、目录安全、产物布局、工程扩展校验 | 来源优先级、路径查询、严格类型读取与实例替换。普通 JSON 语法归 Collections |
| 领域知识 | 理解OpenFSN产品配置和路径规则 | 不解释产品版本、构建槽或工程扩展 |
| 交付方式 | 零运行依赖的工程ESM工具包 | 单Core、C ABI和生成的C++/TS SDK |

```text
openfsn.package.json → package-config → 原构建、打包和安装链
应用配置文件 → filesystem → config Core → 生成的 C++ / TS SDK
```

以下约束 MUST 同时成立：

| 约束 | 必须守住的职责 |
|---|---|
| 工程配置单入口 | 构建工具继续通过package-config读取openfsn.package.json。不得用通用Config绕过工程schema、目录安全和扩展校验，也不得让多来源覆盖改变正式构建配置。约束作用于工程调用链；Config Core不识别文件名，不增加文件名特殊拒绝逻辑。 |
| 版本单真源 | 产品版本仍只取根openfsn.package.json。应用展示构建版本时用正式构建链派生的只读元数据，不在应用配置中维护另一份同义产品版本参与构建决策。业务字段由业务owner定义，不能冒充产品版本真源。 |
| 路径规则单owner | resolvePackagePaths、版本槽、产物目录、组件根和工程扩展语义只归package-config。config不复制这些schema、解析规则或构建路径算法。 |
| 运行时规则单Core | 来源优先级、路径语义、类型判断和替换原子性只由config C++ Core实现；package-config不扩展成应用分层配置管理器，TS/C++ SDK不各写查询、深合并或默认值兜底。 |
| 不增加反向运行依赖 | package-config不依赖config Native/WASM产物，config Core不依赖Node.js工程工具。Config自身的构建、打包与其他OFSL模块一样用原工程链，不出现另一套构建配置入口。 |

Node 工程工具继续解释工程配置。应用配置原始 JSON 交给 OFSTD Collections，载体由 canonical codec 负责，来源、查询和替换归 Config Core。应用 schema 继续归业务 owner。

package-config 维持其公开工程入口，不合并进 Config，也不为加载工程配置而先取得 Native/WASM SDK。Commons config 仍仅作本任务的行为参考，本轮不跨仓迁移或修改它。未来若确需调整上述owner、依赖或工程入口，须先修订方案并重新审查，不能以新增便捷方法绕过边界。

### g0Readiness [G0准入事实与门禁]

| 准入项 | 已核实事实 / 未决门禁 |
|---|---|
| 模块与依赖 | RFC-0037已接受，维护者批准独立Config模块及唯一Config→Collections源码/DAG边。不得另加解析库或第二parser；复用OFSTD Collections RFC8259 parser。 |
| JSON结果与预算 | 现有Collections Core facade仅提供布尔jsonValidate或canonical/pretty字节输出，无Config所需内部parsed value与实际节点数结果；G2需Collections owner沿现有parser提供内部值/节点计数入口并接受单源剩余预算。计划上限为32来源、单源1MiB、总4MiB、深度32、节点32768。 |
| Filesystem / package-config | File.readAsync经受管filesystem SDK取UTF-8字节后按值交Config，不增加跨unit C ABI或filesystem DAG边；授权/读取仍归filesystem。package-config继续唯一拥有工程清单、schema、版本与路径；Config只负责运行时配置。 |
| 保护与审计 | G0只读核证时（正式仓库audit前）：受保护AIAudit配置的定向staged/unstaged diff均clean；全仓audit尚未运行，该快照不代表审计通过。0字节.git/index.lock与4个活跃Git进程仍在，本轮未触碰；旧exit2仅属历史证据。 |
| 候选与验收 | 本批候选拟用ID config-uri-20261205-r1、产品版本2.10.1；rc槽由Plan0046正式package-config参数解析，并经共享工程owner确认该ID无受保护占用后使用，不改产品版本或覆盖固定槽。候选保持隔离；active profile/registry晋升另经owner批准。后续沿原Compiler/Generator、matrix、build/pack/materialize/readback及独立消费者链，分别验收Windows Native、Linux Native、Web。|
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| G0 | RFC 与实施授权 | 当前，等待维护者 | proposed RFC / draft Plan |
| G1—G3 | 契约、共享 Core、矩阵与 CI | 准入后 | DSL 生成、双轨构建及真实行为结果 |
| G4—G5 | 固定包和收口 | 行为验收后 | 原交付读回、隔离消费者和审查 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

Collections 普通 JSON 语法、Config 来源与查询语义、ABI canonical 载体由三个原 owner 分别负责。双轨验证共享路径、预算及原子失败。文件读取经现有权限链，冻结产物保留原身份。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/config-plan-gates: 本次授权仅限本仓隔离候选开发与验证；active/default profile晋升、固定槽替换、跨仓消费及正式发布仍须分别通过所属owner与正式门禁; bind=feature/config-core,feature/config-delivery
- policy/config-original-chain: 公开面只在DSL声明，Collections负责普通JSON，Config Core负责配置查询，双轨均沿原生成和交付链; bind=feature/config-core,feature/config-delivery
- policy/config-file-consumer: 文件只经filesystem原公开权限链获取并按值传入，配置缺失/类型/解析/预算错误及替换原子性按RFC同向量验证; bind=feature/config-core,feature/config-file-consumer
- policy/config-evidence: 只记录实际执行及可复用的有效证据，保持Windows/Linux/Web结果和产品/发布结论分别可审查，保护冻结版本身份; bind=feature/config-delivery

- policy/config-ssot-boundary: 工程清单、产品版本、schema和路径规则只经package-config解释；config仅负责运行时配置，双SDK共用Core，禁止工程第二入口和反向运行依赖; bind=feature/config-core,feature/config-delivery
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/config-core: partial: 独立配置契约、Collections解析复用与Config Core源码已接入；本轮Linux development候选显式生成Config错误映射(-20001/-20002)，新鲜Config C++ matrix 5/5通过；G1/G2总体门仍未闭合。; type=code; files=docs/config/plan/0001-config-module-implementation-plan.md,docs/rfc/RFC-0037-config-module.md; tests=docs/config/plan/0001-config-module-implementation-plan.md
- feature/config-file-consumer: partial: Windows真实File→Config Native 1/1及Chromium G3已有验证；Firefox/WebKit Core各87/87但G3未运行；Linux managed File→Config未运行；原D05 runner已尝试但被本地clean-source gate在CMake前拒绝，21项0运行。; type=code; files=docs/config/plan/0001-config-module-implementation-plan.md; tests=docs/config/plan/0001-config-module-implementation-plan.md
- feature/config-delivery: partial: 本轮Linux development候选身份2.10.1/linux-x64/development、candidateId=null；Generator 26模板、Release Native builder 64/64、Config C++ matrix 5/5通过；非RC/正式包，active owner门、RC/包/materialize/readback、独立consumer、正式audit与CI仍未完成。; type=code; files=docs/config/plan/0001-config-module-implementation-plan.md; tests=docs/config/plan/0001-config-module-implementation-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/config-plan-preparation: blocked: 本轮仅方案；受管创建和合同修订已完成，独立只读复审未发现阻止方案交付的缺口；精确四文档AIAudit因既有AiAudit.config.js的protected-files-changed被信任链阻塞(exitCode=2)，Git索引锁阻止暂存，未改治理配置或代码，未引入依赖、运行产品测试或提交; covers=policy/config-plan-gates,policy/config-original-chain,policy/config-file-consumer,policy/config-evidence; reviewed=主控与独立方案审查; datetime=2026-12-05T03:56:27+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

partial/blocked；Config契约、Collections复用及Core/Native实现已接入。本轮Linux G3尝试停在authority创建阶段；受管File→Config读取/撤权未运行。Linux D05既有证据仍在clean-source gate、CMake前，21项未运行。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

先恢复RFC-0037/0038原正式proof/audit链并满足clean-candidate前置；当前Linux G3需先解决authority在/mnt/d v9fs上的创建失败，再完成受管File→Config读取/撤权；随后续跑原D05 runner并按Plan G1–G5完成其余适用门。active晋升、正式包/RC/materialize/readback、固定槽与独立消费者仍按各自owner和正式门禁推进；本轮未授权release。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

RFC-0037准入、Config→Collections边已批。Win历史File→Config Native1/1；Chromium G3通过，Firefox/WebKit Core各87/87、G3未跑。Linux既有Release builder64/64、C++matrix5/5通过。本轮候选2.10.1/linux-x64/development（非RC、candidateId=null）：Generator26模板、Release Native builder64/64、C++matrix5/5且0 fail/skip；错误映射-20001/-20002通过（历史临时记录已清理）。同源Filesystem+Config+NetworkHTTP build422、Batch4D compile/link、修后7项async/HTTP markers通过；G3首次authority创建失败，/mnt/d为v9fs，Linux provider限ext4/tmpfs；未记录错误码，勿记OFSN_ERR_NOT_SUPPORTED。D05预检pass；21项未跑（历史临时记录已清理）。Windows full-dev执行34/34 required，31 passed、另3阶段含6 allowed skips；0 reuse/未跑/failed，计划未入execution.file identity。AIAudit readback proof通过且持久化（[proof](../../../.openfsn/aiaudit/TrustLoop/AcceptanceProofs/c74270cd3ad22b0210fd9eb89d16c41eaf546cb1c2f942c7742280820ed4050d.json)），不代表formal staged audit、G1–G5/RC/release通过。最新128-path staged audit PATH AIAudit 0.2.10 exit1/22 blockers；历史 2.10.1 阶段阻塞日志已归档清理，现承接 2.15.0 基线于 v2.16.0 补齐 Windows/Linux/Web 验收并晋升 activeProfiles。active owner、正式包/RC/materialize/readback/独立consumer/fixed槽未完成；release未授权。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.2.5 | 2026-12-08 | 衔接 Plan0009 `v2.11.0` 晋升与 RFC-0040/Plan0050 `@ofsl.target_support web=supported` 标定。
- 0.2.4 | 2026-12-08 | 记录Linux Config错误映射生成与Release Native C++ matrix 5/5；原D05 runner在clean-source gate于CMake前阻塞，21项未运行，交付门仍未闭。
- 0.2.3 | 2026-12-07 | 记录Config实现接入、示例状态更正及本轮部分验收结果；Linux managed File→Config、D05 VM安全与正式交付门仍未闭合。
- 0.2.2 | 2026-12-05 | 记录维护者通过Config G0准入及Config→Collections边；Collections G2入口、候选构建和三平台验收保持待实施。
- 0.2.1 | 2026-12-05 | 标明用户授权与RFC准入差异，补充Collections真实入口缺口、filesystem/package-config边界及候选验收门禁；产品未实施。
- 0.2.0 | 2026-12-05 | 补充拟议接口、双语文件读取示例和package-config/config的SSOT职责边界；本轮仅文档，产品未开发。
- 0.1.0 | 2026-12-05 | 建立config独立模块唯一实施计划草案；等待RFC准入与开发前确认。
