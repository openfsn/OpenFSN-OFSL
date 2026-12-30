---
id: ofsl-development-tooling-matrix-test-framework
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: docs
version: "1.9"
datetime: "2026-11-13T13:16:08+08:00"
---

# title [OFSL 矩阵测试框架（单一向量与轻量 Adapter 协作规范）]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**地位**：跨模块工具链执行卡；不是架构 SSOT，不替代 `docs/architecture/*` 或 `META-Acceptance.md`。
**适用范围**：白名单业务模块（首试点 `crypto`）的集成测试、跨路径 smoke、攻击性向量与 CI 命令约定。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级开发文档 |
| `overview` | 目的、背景、读者、范围与边界 |
| `scope` | 目录、脚本与 gate 落点 |
| `implementationPlan` | 分层门禁、框架结构、向量格式、命令与迁移步骤 |
| `timeline` | 分阶段落地里程碑 |
| `risks` | 风险与缓解 |
| `featureList` | 可追踪交付面 |
| `structuredRules` | 执行硬约束 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前阶段与进度 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](../../README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

定义 OFSL **矩阵测试框架**：算法语义权威仍在 **C++ Core + C API** 的 L0 gate，**同一份 JSON 向量**经 **极薄 Adapter** 在 tier-1 SDK / Native 路径上做 smoke 一致性验证，避免为 wasm / node / cpp / java / python / php 各复制一套测试代码。测试栈 **仅使用 Node 内置能力**（`node:test`、`node:assert/strict`、`node:child_process`、`node:fs`），不引入 Jest / Vitest / Cucumber 等额外 runner。

**架构锚点**：`META-Acceptance.md` §15、`SPEC-Executable-Contracts.md`、`SPEC-SDK.md` §13.6D、`spec-compiler/sdk-target-registry.md`（`modules.json` matrix SSOT，目标态）。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSL 主链路为受限 TS 契约源 → IR / IDL → Generator → **唯一手填 C++ Core** → Native + WASM → **模块已启用的 SDK 路径**（现行 crypto 矩阵为 WASM/TS 与 Native/C++ 两条 tier-1；历史 adapter 配置见版本记录）。`crypto` 已有 `check-crypto-wasm.mjs`、`check-crypto-native.mjs`、`check-crypto-symmetric.mjs` 等脚本，逻辑与向量存在重复，维护成本高且易违反 P5（跨语言行为一致）。维护者要求：**TS 开发、C++ 实现，算法语义集中在 Core 验证**；Generator 已产出 SDK，测试层应 **复用 IDL 与生成物**，用同向量验证绑定层和跨路径可观测行为，而非手写多套集成脚本。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

读者为模块维护者、测试/CI 维护者与 AI 协作代理。阅读后应能：新增模块测试时只写 **manifest + JSON 向量**；理解 L0/L1/L2 gate 分工；知道现有 `check-crypto-*` 与矩阵框架的过渡关系。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

| 覆盖 | 不覆盖 |
|---|---|
| 目录约定、`matrix-runner` 职责、向量 JSON 字段、npm 命令 | 不修改 H1–H5 / P1–P15；不替代 `META-Acceptance` 发布门槛数值 |
| tier-1 薄 smoke 矩阵（同向量、多 Adapter） | 不宣称替代 release 全平台矩阵（browser 多版本、预编译 SDK 全矩阵等） |
| `crypto` 试点迁移步骤 | 不在本文定义 `storage` / `network` 业务语义 |
| Node 内置测试栈约定 | 不引入 fuzz 常驻 CI（libFuzzer 等须单独 RFC） |
| IDL / `errors.json` 只读校验 | 不把向量 JSON 升格为第二契约书写面（向量是测试制品，不是 IDL） |

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 路径 | 动作 | 说明 |
|---|---|---|
| `tests/framework/matrix-runner.mjs` | 新增 | 读 manifest + vectors + IDL，驱动 `node:test` |
| `tests/framework/load-idl.mjs` | 新增 | 从 `ofsl/idl/<m>/<m>.json` 解析 methods / errors |
| `tests/framework/decode-input.mjs` | 新增 | `hex` / `utf8` / `concat` 输入解码 |
| `tests/framework/assert-expect.mjs` | 新增 | 比对 bytes / `OFSLError` 与 `errors.json` |
| `tests/framework/adapters/wasm.mjs` | 新增 | TS SDK + `@openfsn/ofsl-runtime` |
| `tests/framework/adapters/node.mjs` | 新增 | N-API addon 同步调用 |
| `tests/framework/adapters/cpp.mjs` | 新增 | 子进程调生成的 C++ SDK smoke 驱动；不得替代 L0 Core coverage / sanitizer |
| `tests/framework/adapters/php.mjs` | 新增 | 可选 tier-2；调用 `tests/crypto/native/run.php` 扩展 |
| `tests/modules/<module>/matrix.manifest.json` | 每模块一份 | 构建脚本、tier、suite 列表 |
| `tests/modules/<module>/vectors/*.json` | 每模块多文件 | `smoke.json` / `attack.json` 等 |
| `tests/modules/<module>/check-matrix.mjs` | 每模块 ~3 行 | `import { runModuleMatrix } from '../../framework/matrix-runner.mjs'` |
| `package.json` | 增补脚本 | `test:matrix`、`test:matrix:init` |
| `docs/development/README.md` | 路由一行 | 任务路由指向本文 |
| `docs/_tooling/plan/0004-module-capability-matrix-test-template.md` | 新增 | 新增公开能力接入 matrix / registry 的通用模板 |
| `docs/crypto/plan/0003-crypto-overview.md` | 索引一行 | 指向矩阵框架与迁移状态 |

**不修改（过渡期并存）**：`tests/crypto/check-crypto-mvp.mjs`（契约形态）、`tests/crypto/native/cpp_core_suite.cpp`（release coverage / sanitizer 驱动）、`scripts/release/*`（直至矩阵报告接入 `audit_report` 的后续卡）。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### designSummary [设计摘要]
> 要求：用表格或短段落给出核心设计结论，便于审查。

**核心原则（一句话）**：**向量与语义测一次（Core/C API）→ 同一份向量用极薄 Adapter 过一遍各路径。**

| 问题 | 决策 | 论证 |
|---|---|---|
| 算法测几次？ | **一次**，权威在 `cpp/core/<module>/` + `cpp_core_suite` / coverage / sanitizer | P4 单一 Core 实现 |
| SDK 测几次？ | **不测第二遍算法**；同向量 **smoke invoke** 各 tier-1 路径 | 验证 Generator 绑定，非重写 mbedTLS |
| 用例写几次？ | **每个场景 1 条 JSON** | 禁止复制 wasm/node/cpp 三套脚本 |
| 方法列表维护？ | **只读 IDL** + `ofsl/registry/errors.json` | 与 Generator 同源，防 drift |
| Runner | **`node:test` 单进程编排** | 零额外测试框架依赖 |
| Oracle | RFC / NIST 等固定向量为主；Node `crypto` 仅可作为 `crypto` 向量生成或交叉核对辅助 | 不在 Adapter 或 SDK smoke 中实现 Core 算法（P4） |

### gateLayers [Gate 分层]
> 要求：与 `Testing-Acceptance-Development.md` smoke / integration / release 分层对齐。

```mermaid
flowchart TB
  subgraph L0 [L0 语义权威 - 测一次]
    CORE[cpp_core_suite.cpp]
    COV[coverage-cpp]
    SAN[sanitizer-cpp]
  end
  subgraph L1 [L1 契约 - 不测算法]
    MVP[check-crypto-mvp / IDL 形态]
    EC[executable contracts]
  end
  subgraph L2 [L2 矩阵 smoke - 同向量多 Adapter]
    V[vectors/*.json]
    R[matrix-runner]
    R --> AD[adapters: wasm / node / cpp / php / java / python]
  end
  L0 --> RG[release-gate]
  L1 --> CI[npm run ci]
  L2 --> CI
  L2 --> RG
```

| 层级 | 内容 | 命令（目标态） | 向量来源 | 可宣称 |
|---|---|---|---|---|
| **L0 语义** | C++ Core 全分支、ASAN+UBSAN、行/分支覆盖率 | 目标态：coverage / sanitizer 专用脚本；当前不得写成已落地 | C++ 驱动内联 + 与 JSON **语义对齐**（不要求字节级 1:1 重复） | Core 算法正确、§15 覆盖率 / sanitizer |
| **L1 契约** | IDL / 错误码 / Generator 产物形态 | `npm run test:crypto`（mvp）、`npm run ci` 前几项 | IDL 静态断言 | 接口未 drift |
| **L2 矩阵** | tier-1 同向量 smoke；attack suite 全量在 L0+L2 共用 JSON | `npm run test:matrix -- crypto` | **`tests/modules/crypto/vectors/*.json` 唯一维护** | 绑定层一致（P5 smoke） |
| **Release** | baseline、manifest、audit | `npm run check:release` | 汇总 L0–L2 结果 | 发布 |

**分工说明**：L2 **不重复** L0 的全部分支覆盖；L2 的 `smoke.json` 保持 **小集合**（建议 ≤20 条），覆盖每公开方法至少 1 正向 + 关键负向。`attack.json` 攻击性向量在 L0（C++ 驱动）与 L2（JSON）**共用同一 id**，避免两套描述。

**当前真实 gate（本卡修正时 `package.json` 已存在）**：

| 命令 | 当前用途 | 与矩阵框架关系 |
|---|---|---|
| `npm run ci` | 聚合当前 compiler / generator / schema / quality / crypto smoke / matrix | 当前本地 CI；已包含 `test:matrix:crypto` |
| `npm run test:crypto` | `check-crypto-mvp.mjs` 契约形态 smoke | L1 当前 gate |
| `npm run test:crypto-wasm` | `check-crypto-wasm.mjs` 浏览器 / WASM 路径 smoke | L2 迁移来源之一 |
| `npm run test:crypto-native` | `check-crypto-native.mjs` Native / Node 路径 smoke | L2 迁移来源之一 |
| `npm run test:crypto-symmetric` | Commons wire 双向兼容 gate | 兼容性补充，不作为新增红绿向量主入口 |
| `npm run test:matrix -- crypto` | 通用 matrix runner 主入口 | 新增公开能力红绿向量 MUST 优先使用 |
| `npm run check:release` | 当前 release gate 脚本入口 | 未来读取矩阵摘要；本卡不宣称已接入 |

coverage-cpp / sanitizer-cpp 仍为目标态或后续 PR 内容；`test:matrix` / `test:matrix:init` / `test:matrix:crypto` 已写入 `package.json`，可以作为当前完成证据。

### directoryLayout [目录结构]

```
tests/
  framework/                         # 全仓库一份，模块零复制
    matrix-runner.mjs
    load-idl.mjs
    decode-input.mjs
    assert-expect.mjs
    adapters/
      wasm.mjs
      node.mjs
      cpp.mjs
      php.mjs                        # tier-2 可选
      java.mjs                       # matrix tier-1（RFC 0002 Scope A 已落地）
      python.mjs                     # matrix tier-1（RFC 0002 Scope A 已落地）
      registry.mjs                   # 目标态：从 modules.json + sdk-targets 加载
      subprocess-json.mjs            # 目标态：子进程 JSON 基类
  modules/
    crypto/
      matrix.manifest.json
      vectors/
        smoke.json
        attack.json
      check-matrix.mjs               # 薄入口
    storage/                         # v2：仅增目录 + 向量
      matrix.manifest.json
      vectors/smoke.json
      check-matrix.mjs
```

### manifestFormat [matrix.manifest.json]

**目标态**：tier / build / adapter 配置以 `ofsl/registry/modules.json` 的 `matrix` 段为 SSOT；`matrix.manifest.json` 由 `npm run sync:matrix-manifest -- <module>` 生成（`--check` 比对 drift），或由 Runner 直接读 `modules.json`。**过渡期**（当前 crypto）：hand-written manifest 须与 `modules.json` matrix 段字段一致（`check-sdk-target-registry` 比对，T1 后启用）。

| 字段 | 类型 | 必须 | 说明 |
|---|---|---|---|
| `module` | string | 是 | 与 `ofsl/idl/<module>/<module>.json` 的 `module` 一致 |
| `idl` | string | 是 | 相对仓库根，如 `ofsl/idl/crypto/crypto.json` |
| `tier1` | string[] | 是 | 参与 smoke 的 adapter 名：`wasm` / `node` / `cpp` / `java` / `python` |
| `tier2` | string[] | 否 | 如 `php`；失败不阻塞 matrix tier-1；release tier-1 仍不包含 Java/Python |
| `suites` | string[] | 是 | 向量文件名（无 `.json`），如 `smoke`、`attack` |
| `build` | object | 否 | `wasm` / `native` 脚本路径；runner 在 `--build` 时调用 |
| `adapters` | object | 否 | 覆盖默认 adapter 配置（addon 路径、cpp 驱动路径） |

示例：

```json
{
  "module": "crypto",
  "idl": "ofsl/idl/crypto/crypto.json",
  "tier1": ["wasm", "node", "cpp", "java", "python"],
  "tier2": ["php"],
  "suites": ["smoke", "attack"],
  "build": {
    "wasm": "scripts/wasm/build-module-wasm.mjs",
    "native": "scripts/native/build-module-native.mjs"
  }
}
```

### vectorFormat [向量 JSON 格式]

向量文件为 **UTF-8 JSON 数组**，每项一条用例。Runner 启动时用 IDL 校验 `method` 存在；用 `errors.json` 校验 `expect.error.name` 与 `code` 一致。

| 字段 | 类型 | 必须 | 说明 |
|---|---|---|---|
| `id` | string | 是 | 稳定标识，用于 `--id=` 过滤与红绿 PR 引用 |
| `method` | string | 是 | IDL `services.*.functions` 的 key，如 `aes256GcmDecrypt` |
| `input` | object | 是 | 单参数 bytes shorthand 或 `args` 参数对象；见下表 |
| `expect` | object | 是 | `bytes` 成功 或 `error` 失败（二选一） |
| `tags` | string[] | 否 | 如 `attack`、`/rfc5869`；`--tag=attack` 过滤 |
| `adapters` | string[] | 否 | 可选 inclusion；仅列出的 adapter 执行此向量，未指定时按 manifest 与运行筛选确定。 |
| `skipAdapters` | string[] | 否 | 某条向量跳过特定 adapter（极少用） |
| `context` | object | 否 | 向量与步骤共用同一闭集（仅 `permissions` / `rawJson`，可选 `owner: "other"`）；该值仅由受控 Native database 夹具选择第二个真实测试 owner。 |
| `lifecycle` | object | 否 | 只要求对象；字段由 adapter / 夹具解释，步骤提供时覆盖向量级值。 |

**`input` 编码（可组合）**：

| 键 | 说明 |
|---|---|
| `args` | 参数名到编码对象的映射；方法有多个参数或非单 bytes 参数时 MUST 使用 |
| `hex` | 单段十六进制 → `Uint8Array` |
| `utf8` | UTF-8 字符串 |
| `concat` | 数组，元素为 `{ "hex": "..." }` / `{ "utf8": "..." }` / `{ "be32": n }` |

**`expect` 成功**：

```json
{ "bytes": { "hex": "ba7816bf..." } }
```

或仅断言长度 / 前缀（smoke 弱断言）：

```json
{ "bytes": { "length": 32 } }
```

**`expect` 失败（P15）**：

```json
{
  "error": {
    "code": -1001,
    "name": "OFSN_CRYPTO_ERR_INVALID_CIPHERTEXT"
  }
}
```

**示例（攻击性：GCM tag 翻转）**：

```json
{
  "id": "aes256-gcm-tag-flip",
  "method": "aes256GcmDecrypt",
  "tags": ["attack"],
  "input": {
    "concat": [
      { "hex": "00112233445566778899aabbccddeeff" },
      { "hex": "ffeeddccbbaa99887766554433221100" }
    ]
  },
  "expect": {
    "error": { "code": -1001, "name": "OFSN_CRYPTO_ERR_INVALID_CIPHERTEXT" }
  }
}
```

> **说明**：首版不接受未登记的 `"setup"` / `"mutate"` 隐式扩展字段。依赖随机 IV 的 encrypt-then-mutate 用例首版 MUST 手工写死 `hex` wire；若后续需要 setup/mutate，必须先在本卡补字段表、feature / policy 与 runner 显式解析规则。

### runnerBehavior [matrix-runner 行为]

- [ ] 解析 CLI：`npm run test:matrix -- <module> -- [--suite=smoke] [--adapter=wasm] [--id=...] [--build]`；模块薄入口仅用于兼容。
- [ ] 读取 `matrix.manifest.json`、IDL、`ofsl/registry/errors.json`。
- [ ] 合并请求的 `suites` 下所有向量。
- [ ] 对每个 **向量 × tier1 adapter** 注册一个 `node:test` 用例，命名：`crypto/aes256-gcm-tag-flip/wasm`。
- [ ] Adapter 接口（全模块统一）：

```javascript
// adapters/*.mjs 导出
export async function createAdapter(ctx) { /* 返回 { invoke(method, args) } */ }
export async function destroyAdapter(handle) { /* 释放句柄 */ }
```

- [ ] `invoke` **禁止** 内含算法；只允许调用已生成 SDK / binding。
- [ ] 失败输出：向量 `id`、adapter、method、expected vs actual code/hex。
- [ ] 进程退出码：任一 subtest 失败 → `1`（与现 CI 一致）。

### adapterScope [Adapter 职责边界]

| Adapter | 依赖产物 | `invoke` 实现要点 |
|---|---|---|
| `wasm` | `dist/wasm/crypto/*` + `dist/ts/crypto` | 与现 `check-crypto-wasm.mjs` 相同加载路径；剥离为 ~40 行 |
| `node` | `dist/node/crypto/build/Release/ofsl_crypto.node` | `create` + `*Sync(handle, buf)` |
| `cpp` | 生成的 C++ SDK + Native 库 | 子进程调 C++ SDK smoke driver；stdin / stdout 协议若扩展，必须先在本卡登记，避免形成第二套 ABI（首版可只跑 smoke 子集） |
| `php` | tier-2 | FFI 同 `run.php`；不参与 tier-1 release 阻断 |
| `java` | matrix tier-1（RFC 0002 Scope A 已落地；release tier-1 不含 Java） | 子进程调 Generator 产出的 matrix driver；复用 `subprocess-json` 基类；`shell: false` |
| `python` | matrix tier-1（RFC 0002 Scope A 已落地；release tier-1 不含 Python） | 同上；ctypes SDK smoke driver |

### commands [npm 命令约定]

本小节描述目标态命令约定；当前已落地命令以 `gateLayers` 的“当前真实 gate”表为准。

| 脚本 | 行为 |
|---|---|
| `npm run test:matrix -- <module>` | 跑该模块 manifest 中全部 suite × tier1 / tier2 |
| `npm run test:matrix -- <module> -- --suite=smoke` | 仅 smoke |
| `npm run test:matrix -- <module> -- --adapter=wasm` | 单路径调试 |
| `npm run test:matrix -- <module> -- --build` | 先 manifest.build 再跑 |
| `npm run test:matrix:init -- <module>` | 脚手架：复制 manifest 模板 + 空 `vectors/smoke.json` |

**当前 `package.json` 约定**：

```json
"test:matrix": "node tests/framework/matrix-runner.mjs",
"test:matrix:crypto": "npm run test:matrix -- crypto --build",
"ci": "node scripts/ci/ofsl-ci.mjs --profile full"
```

过渡期：`tests/modules/<module>/check-matrix.mjs` 只作为薄兼容入口；新增能力验收与汇报 MUST 优先使用 `npm run test:matrix -- <module>`。`check-crypto-wasm.mjs`、`check-crypto-symmetric.mjs` 等保留为路径 / 兼容性补充 gate，不再作为新增红绿向量主入口。

### redGreen [红绿测试纪律]

- [ ] **先**在 `vectors/*.json` 增加 failing case（或修改 `expect`），提交后 CI **应红**。
- [ ] **仅**修改 `cpp/core/<module>/` 或 C API 胶水（Generator 模板若涉及映射则走 DSL→IDL 流程）。
- [ ] L0（`cpp_core_suite`）与 L2（JSON）对同一 `id` 对齐期望。
- [ ] 矩阵全绿后合并。

### idlReuse [IDL / Generator 复用]

| 来源 | 用途 |
|---|---|
| `ofsl/idl/<m>/<m>.json` | 校验 `vector.method`；未来可从 `params[0].type` 断言必须为 bytes |
| `ofsl/registry/errors.json` | 校验 `expect.error.code` ↔ `name` |
| Generator 产出 SDK | Adapter 直接 `sdk[method](input)`，**不**为测试再生成一套 wrapper |

**可选后续（非 v1 阻塞）**：Generator 模板增加 `tests/modules/<m>/generated-method-list.json` 仅当 IDL 解析在 Runner 内不够时考虑；**默认不增加** 生成物。

### cryptoMigration [crypto 试点迁移]

- [x] 落地 `tests/framework/*` 与 `tests/modules/crypto/matrix.manifest.json`。
- [x] 从 `check-crypto-wasm.mjs` 与后续公开能力验收抽取 smoke / attack 入 `vectors/*.json`（当前 33 smoke + 20 attack）。
- [x] 实现 `wasm` + `node` + `cpp` adapter（cpp 经 `crypto_cpp_test --matrix` JSON 行协议）；`php` 为 tier-2 可选。
- [x] 新增 `npm run test:matrix:crypto` 与 `test:matrix` / `test:matrix:init`；矩阵已接入 `npm run ci`。
- [x] 新增 [0004-module-capability-matrix-test-template.md](../../../_tooling/plan/0004-module-capability-matrix-test-template.md)，后续公开能力按通用模板接入红绿向量。
- [x] 更新 [0003-crypto-overview.md](../../../crypto/plan/0003-crypto-overview.md) 索引与本卡 `acceptanceRecords`。
- [ ] 后续 PR：release-gate 读取矩阵摘要写入 `audit_report`（`TEST_MATRIX_FAILED` 已有）。

### newModuleScaffold [新模块接入（storage 等）]

- [ ] 先确认模块已进入 `modules.json` / SDK target registry；若模块初始化命令已存在，运行 `npm run test:matrix:init -- <module>`，否则按既有 manifest 约定最小补齐，不以脚本缺失伪造通过。
- [ ] 编辑唯一 DSL 书写面 `ofsl/dsl/...`，经 Compiler 产出 IR/IDL，再由 Generator 产出 C ABI、SDK、Native/WASM；不得手改 IR/IDL/生成物，也不得为模块维护第二份 method 或错误真源。
- [ ] 只维护 `tests/modules/<module>/vectors/*.json` 与 `matrix.manifest.json`（每公开方法至少一个正向和稳定错误负向）；Runner 从 IDL 校验 method，Adapter 只做薄路径转接。
- [ ] manifest 复用既有 `cmake`/PAL、`build-active-profiles`、pack、materialize/readback 与 source-free C++/TS consumer 入口；模块只声明 provider/build 配置，不新增 platform 专用 runner 主循环或复制 `framework/` / `adapters/`。
- [ ] 按宿主逐项记录 `pass` 或 `blocked`：缺环境不得转 `skip`/`pass`；显式不支持能力（例如 platform P005 在 WASM 返回-5）必须是向量断言，不得把 WASM32/64混入 CPU 架构集合。
- [ ] 最小验收顺序为 `npm run test:matrix -- <module>`、模块 focused tests、对应 profile pack/materialize/readback 与隔离 consumer；未实跑的 matrix、full CI、audit 或 release 不得写成完成证据。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| T0 | 固定方案与目录约定 | 已完成 | 本文档 |
| T1 | 跑通 crypto 最小 smoke 矩阵 | 已完成 | `framework/`、crypto `smoke.json`、wasm/node/cpp adapter |
| T2 | 补齐 attack 与 C++ SDK 路径 | 已完成 | `attack.json`、cpp adapter、`test:matrix:crypto` |
| T3 | 接入 release 证据 | 后续 PR | release-gate 矩阵摘要 |
| T4 | 推广到 v2 模块 | v2 阶段 | `storage` manifest / vectors 样板 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| L2 smoke 过薄，漏绑 bug | tier-1 发布信心不足 | smoke 覆盖每方法 + 关键 error；L0 保 Core 全分支 |
| L2 与 L0 向量 drift | 同一 id 期望不一致 | 共享 `id` 命名；PR 检查清单 |
| cpp adapter 子协议膨胀 | 第二套 ABI | 首版 cpp 用 C++ SDK smoke driver；任何 stdin/stdout 协议扩展先修订本卡 |
| 随机 IV 用例难静态 JSON | attack 向量难写 | 首版手工写死 `hex` wire；`setup`/`mutate` 未登记前不得使用 |
| 与 §15 字面「相同测试向量」解读 | 审计争议 | L2=smoke 全路径同 JSON；L0=Core 全量；与 `META-Acceptance` 一致 |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/matrix-test-framework-spec: done: 矩阵测试方案（L0语义权威、L2同向量薄Adapter、Node内置栈）; type=doc; files=docs/development/modules/_tooling/matrix-test-framework.md; tests=docs/development/modules/_tooling/matrix-test-framework.md
- feature/matrix-gate-boundary: done: 当前gate与目标矩阵命令边界; type=doc; files=docs/development/modules/_tooling/matrix-test-framework.md; tests=package.json,docs/development/modules/_tooling/matrix-test-framework.md
- feature/matrix-runner-core: done: IDL runner/helper；向量 schema、目标选择和 typed I/O 由正式入口校验; type=code; files=tests/framework/matrix-runner.mjs,tests/framework/load-idl.mjs,tests/framework/decode-input.mjs,tests/framework/assert-expect.mjs; tests=tests/framework/matrix-typed-io.test.mjs,tests/framework/target-matrix.test.mjs,tests/modules/crypto/check-matrix.mjs
- feature/matrix-adapters-tier1: done: crypto tier1 wasm/cpp、tier2空; type=code; files=tests/framework/adapters/cpp.mjs,tests/framework/adapters/wasm.mjs,tests/framework/adapters/registry.mjs,tests/framework/adapters/subprocess-json.mjs; tests=tests/modules/crypto/check-matrix.mjs
- feature/crypto-matrix-vectors: done: crypto 四 suite 共 83 条向量，现行两条 tier-1 路径预期 166 项; type=code; files=tests/modules/crypto/matrix.manifest.json,tests/modules/crypto/vectors/smoke.json,tests/modules/crypto/vectors/attack.json,tests/modules/crypto/vectors/noble-gap-green.json,tests/modules/crypto/vectors/coverage-regression.json; tests=tests/modules/crypto/check-matrix.mjs

### otherFeatures [其他功能]
- feature/npm-test-matrix-scripts: done: `test:matrix` / `test:matrix:init` / `test:matrix:crypto`已接入CI; type=config; files=package.json,scripts/matrix/init-module.mjs; tests=package.json
- feature/capability-matrix-template: done: 公开能力matrix/registry接入模板; type=doc; files=docs/_tooling/plan/0004-module-capability-matrix-test-template.md; tests=docs/_tooling/plan/0004-module-capability-matrix-test-template.md
- feature/generic-module-chain-reuse: partial: 新模块复用DSL→Compiler→Generator→PAL/CMake→pack/materialize→consumer；P005示范host blocked与WASM-5，不新增runner；codegen-kit 0.8.0独立版本域，versionSync 16/16; type=doc; files=docs/development/modules/_tooling/matrix-test-framework.md,packages/codegen-kit; tests=tests/release/versionSync.test.mjs,tests/modules/platform/platformApiContract.test.mjs

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/semantic-once-core: 算法语义与全分支覆盖只在 C++ Core（L0）权威验证；L2 不得重复实现算法; bind=feature/matrix-test-framework-spec,feature/matrix-runner-core
- policy/vectors-single-source: 集成测试用例只维护 JSON 向量；禁止为每个 adapter 复制测试脚本; bind=feature/crypto-matrix-vectors,feature/matrix-adapters-tier1
- policy/node-builtin-test-stack: 矩阵 Runner 只使用 node:test、node:assert/strict、node:child_process、node:fs；禁止为矩阵引入 Jest/Vitest; bind=feature/matrix-runner-core
- policy/idl-driven-methods: Runner 必须从 IDL 校验 method 名；禁止手写与 IDL 脱节的 method 表; bind=feature/matrix-runner-core
- policy/no-oracle-in-sdk-tests: 测试 Adapter 不得重写 Core 算法；crypto 对照仅允许 RFC 向量或 Node crypto 交叉验证; bind=feature/matrix-adapters-tier1
- policy/p15-deterministic-errors: 负向向量必须断言稳定 error code/name；禁止断言隐式修复成功; bind=feature/crypto-matrix-vectors
- policy/current-vs-target-gates: 未写入 `package.json` 的矩阵、coverage、sanitizer 脚本必须标为目标态或后续 PR，禁止作为当前完成证据; bind=feature/matrix-gate-boundary,feature/npm-test-matrix-scripts
- policy/generic-matrix-entry: 新增公开能力验收 MUST 优先使用 `npm run test:matrix -- <module>`；`tests/modules/<module>/check-matrix.mjs` 仅保留薄兼容入口; bind=feature/npm-test-matrix-scripts,feature/capability-matrix-template
- policy/no-module-specific-runner: 新模块 MUST 复用通用 Compiler/Generator、PAL/CMake、profile pack/materialize与consumer入口；禁止复制matrix runner、第二method/error真源或platform专用主循环; bind=feature/generic-module-chain-reuse
- policy/blocked-is-not-skip: 缺少真实宿主或浏览器时 receipt 必须为blocked；显式不支持必须由稳定错误向量断言，不能通过改写宿主集合或架构名称获得绿色; bind=feature/generic-module-chain-reuse,feature/matrix-gate-boundary

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### closeout-batch-73f814bcf64544ae [本批验收记录]

- test/closeout-73f814bcf64544ae: pass: verified AcceptanceProofV1; receiptId=sha256:73f814bcf64544ae3c9b18b74c49b677ee19683a669d604482bcda4960a4bc6b; receiptRef=.openfsn/aiaudit/TrustLoop/AcceptanceCloseoutReceipts/73f814bcf64544ae3c9b18b74c49b677ee19683a669d604482bcda4960a4bc6b.json; proofHash=sha256:1d2e98468686797a47f730bbcbe45d259b1d52922d1e4250a4c0fee3f3bb5af4; proofRef=.openfsn/aiaudit/TrustLoop/AcceptanceProofs/1d2e98468686797a47f730bbcbe45d259b1d52922d1e4250a4c0fee3f3bb5af4.json; commandId=ofsl.matrix-framework; commandSpecHash=sha256:71fca588085205dfa666e3839abfba76a6c5661cf90ade4f995f6bb0ce7b044e; scope=changed-set; tests=tests/framework/matrix-typed-io.test.mjs,tests/framework/target-matrix.test.mjs,tests/modules/crypto/check-matrix.mjs; covers=policy/semantic-once-core,policy/vectors-single-source; reviewed=proof-verifier; datetime=2026-11-15T04:14:09.351Z

### currentRecords [当前记录]

- test/platform-p005-generic-chain-20260908: pending: P005已沿通用生成、PAL/CMake、profile pack/materialize与source-free consumer路径取得Windows C++、Chromium/WebKit证据；8行同一候选final aggregate为3 pass/5 blocked并正确传播blocked，诊断参数才允许零退出；最新P005 focused为27 pass/0 fail/1环境条件skip，full CI 28/28阶段通过；Firefox及Linux/macOS/Android/iOS仍为blocked，G0预算尚未闭合；该记录不宣称audit或release通过; covers=policy/no-module-specific-runner,policy/blocked-is-not-skip,policy/generic-matrix-entry; reviewed=Codex; datetime=2026-09-08T17:15:00+08:00
- test/matrix-crypto-full-ci-20260908: pass: `npm run ci` 以 exit 0 完成 28/28 阶段，通用入口 `tests/modules/crypto/check-matrix.mjs` 的 Native/WASM 150/150 用例通过，精确验收 matrix runner、tier-1 adapters 与 crypto vectors; tests=tests/modules/crypto/check-matrix.mjs; covers=policy/semantic-once-core,policy/vectors-single-source,policy/node-builtin-test-stack,policy/idl-driven-methods,policy/no-oracle-in-sdk-tests,policy/p15-deterministic-errors; reviewed=Codex; datetime=2026-09-08T17:00:00+08:00

- test/matrix-capability-template-sync: pass: 新增公开能力接入模板已落地，`test:matrix:crypto` 口径收敛为通用 runner，crypto 当前 33 smoke + 20 attack 向量由 `modules.json` / manifest / registry 闭合配置承载; covers=policy/vectors-single-source,policy/idl-driven-methods,policy/generic-matrix-entry; reviewed=Codex; datetime=2026-06-29T00:00:00+08:00
- test/matrix-crypto-t1-implementation: pass: 落地 `tests/framework/*`、crypto manifest/vectors（当时 15 smoke + 10 attack）、wasm/node/cpp/php adapter；`npm run test:matrix:crypto` 100/100 通过；当时 `npm run ci` 全绿但矩阵尚未接入 ci；cpp 经 `crypto_cpp_test --matrix` JSON 行协议; covers=policy/semantic-once-core,policy/vectors-single-source,policy/node-builtin-test-stack,policy/idl-driven-methods,policy/no-oracle-in-sdk-tests,policy/p15-deterministic-errors; reviewed=Cursor; datetime=2026-06-26T22:30:00+08:00
- test/matrix-framework-doc-audit-20260626: pass: 审计并修正矩阵测试框架执行卡：补当前真实 gate / 目标态边界，收紧 cpp adapter 为 C++ SDK smoke driver，禁止未登记 setup/mutate 隐式字段；实现项仍为 pending; covers=policy/semantic-once-core,policy/vectors-single-source,policy/node-builtin-test-stack,policy/current-vs-target-gates; reviewed=Cursor; datetime=2026-06-26T18:56:00+08:00
- test/matrix-framework-spec-published: pass: 矩阵测试框架执行卡 v1.0 落盘，定义 L0/L1/L2 分层、目录、向量/manifest 格式、Node 内置栈与 crypto 迁移步骤；实现项仍为 pending; covers=policy/semantic-once-core,policy/vectors-single-source,policy/node-builtin-test-stack; reviewed=Cursor; datetime=2026-06-26T18:50:00+08:00

### historyRecords [历史记录]

（无）

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

closeout

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前命令的可信验收证据已验证并完成收口。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

AcceptanceProofV1 已逐项通过 freshness 校验；commandIds=ofsl.matrix-framework。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.9 | 2026-11-13 | 补充 `vectorFormat` 的 adapter 选择、context 闭集与生命周期字段说明；修复现行 PlanV1 标题及步骤清单格式。
- 1.8 | 2026-09-08 | 补充通用新模块接入的PAL/CMake、profile pack/materialize、source-free consumer与blocked边界；以P005验证无模块专用runner，并记录codegen-kit 0.8.0独立版本域与versionSync 16/16。
- 1.7 | 2026-06-29 | 按 live registry 与 RFC 0002 Scope A 修正 Java/Python tier 口径：matrix tier-1 为 `wasm` / `node` / `cpp` / `java` / `python`，`php` 仍 tier-2；release tier-1 不含 Java/Python。
- 1.6 | 2026-06-29 | 收敛新增公开能力红绿测试入口：新增通用 matrix / registry 接入模板，记录 `test:matrix` 已接入 ci，当前 crypto 33 smoke + 20 attack。
- 1.5 | 2026-06-27 | T6：`build-module-wasm.mjs`、`sync:matrix-manifest --check` 说明；manifest 示例 build.wasm 路径更新。
- 1.4 | 2026-06-27 | manifest `build.native` 指向 `build-module-native.mjs`（T5）。
- 1.3 | 2026-06-27 | 对齐 RFC 0001 / sdk-target-registry：`modules.json` matrix SSOT 关系、tier-2 java/python adapter、目录目标态；§13.6D 锚点更新。
- 1.2 | 2026-06-26 | T1/T2 落地：`tests/framework/`、crypto 向量与 adapter、`test:matrix:crypto` 100/100；更新 featureList / acceptanceRecords / 迁移勾选；CI 接入仍为后续 PR。
- 1.1 | 2026-06-26 | 审计修正：补当前真实 gate / 目标态边界，明确 `test:matrix`、coverage、sanitizer 脚本尚未落地不得作为完成证据；收紧 `cpp` adapter 为 C++ SDK smoke driver，禁止未登记 `setup` / `mutate` 隐式向量字段。
- 1.0 | 2026-06-26 | 首版：矩阵测试框架执行卡（向量一次 + 薄 Adapter、IDL 驱动、Node 内置栈、crypto 试点与命令约定）。
