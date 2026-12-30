---
id: ofsl-architecture-spec-repo
type: doc.spec
protocol: aiep@1.0
template: SpecV1
status: active
module: docs
version: "1.15"
datetime: "2026-12-21T12:30:00+08:00"
---

# title [SPEC-Repo：仓库命名规则、目录结构与代码评审禁止行为红线]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**版本**：V1.9
**地位**：本文档承载 OFSL **完整命名规则、仓库目标态目录规范、Code Review 禁止行为红线索引**——是 Code Review、目录维护、命名变更的主参考；字段级规则与发布门禁以对应 SPEC / META 为准。
**前置阅读**：`docs/architecture/OFSL-Architecture.md`（主文档）+ `docs/architecture/OFSL-Core.md` §C7 C API 设计规则与命名核心。

---

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 本规格的系统介绍、目标读者和地位 |
| `scope` | 本规格涵盖与不涵盖的内容边界 |
| `requirements` | 命名规则、目录结构、红线的章节速查索引 |
| `principles` | §10–§13 命名 / 目录 / 红线 / 源码组织完整规范条款 |
| `structuredRules` | 可审计的命名 / 目录 / 红线硬约束 |
| `featureList` | 本规格覆盖的可追踪规范条目 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前状态和迁移说明 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/architecture/OFSL-Architecture.md](OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

定义 OFSL 仓库三层符号空间命名、分层映射、目标态目录结构（含 `packages/` 10 个 TS 生态标杆包与 `THIRD_PARTY_NOTICES`）、7 类开发红线（含零 Python 与纯 JSON 边界）及源码组织规范。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

集中承载仓库命名、目录布局与 Code Review 红线 SSOT，避免分散漂移；字段级规则与发布门禁仍由 `SPEC-CAPI`/`SPEC-Compiler`/`SPEC-IDL-IR`/`META-Acceptance` 承载。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

面向 OFSL 维护者、模块开发者、工具链作者、AI 代理与 Code Review 审查者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖符号命名、目录与 10 包 DAG、7 类开发红线、两层依赖 DAG 及源码/零 Python 纪律；C API/Generator/IDL/验收细则见对应 SPEC/META。
## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

**涵盖**：三层符号空间（`ofsl.*`/`ofsn_*`/`OFSN_*`）、命名映射全表与禁止项、仓库目录（含 `packages/` 10 TS 生态包与 `THIRD_PARTY_NOTICES`）、7 类红线（含零 Python）、模块依赖 DAG 与源码组织规范。

**不在本文**：C API→`SPEC-CAPI`；Generator→`SPEC-Compiler`；IDL/IR→`SPEC-IDL-IR`；验收→`META-Acceptance`。
## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

| § | 标题 | § | 标题 |
|---|---|---|---|
| 10.1–10.3 | 三层符号空间、分层命名与禁止项 | 12.6–12.8 | 模块 DAG、权限前置与 v2 命名 |
| 11 | 仓库目录、`packages/` 10 TS 包与 `THIRD_PARTY_NOTICES` | 13.1–13.3 | 源码单一职责、中文注释与类文件优先 |
| 12.1–12.5 | 契约/ABI/Core/Generator/测试红线（含零 Python） | — | 完整正文见 `principles` 节 |
## principles [命名、目录与红线细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

本节承载 §10–§13 完整规范条款。

### naming-core [10. 命名规则（§10.1–§10.3）]

**10.1 符号空间（不得混用）**：`ofsl.*` 为 IDL 逻辑命名空间；`ofsn_*` 为唯一稳定 C ABI 函数与类型前缀；`OFSN_*` 为 C 宏与枚举常量；`openfsn::<...>` 为 v2 accepted C++ canonical public namespace。OFSTD 不建立 `ofstd_*`/`OFSTD_*` 第四空间。

**10.2 分层命名全表**：公开 SDK 类/文件/类型使用 **OpenFSN PascalCase**（缩写全大写，禁 `OFSL` 前缀或通用 `Sdk` 后缀）。

| 层级 | 规则 | 示例 |
|---|---|---|
| 模块名 / OpenFSN PascalCase | 小写单数下划线 → PascalCase（缩写全大写） | `network_dns` → `NetworkDNS` |
| service / `<SdkSurface>` | 一模块一 service，必须来自 IDL/registry 明确声明 | `Crypto`、`FileHandle`、`AES256GCM` |
| C API（v1 / v2） | v1 `ofsn_<unit>_<snake_action>`；v2 `ofsn_<publicSubject>[_<publicVerb>]` | `ofsn_crypto_encrypt`、`ofsn_file_read`、`ofsn_sha256` |
| C 句柄 / 生命周期 | `ofsn_<unit>_t`、`ofsn_<unit>_create/destroy`；resource `ofsn_<unit>_<snake_res>_t/create/destroy` | `ofsn_storage_file_handle_t` |
| 方法名 / 形参 / 宏 / 头 / 包 | IDL/TS `camelCase`；C 形参 `snake_case`；常量 `OFSN_<M>_<NAME>`；错误 `OFSN_<M>_ERR_<NAME>`；头 `ofsn_<unit>.h`；npm `@openfsn/ofsl-<sdk-module>` | `setKey`→`key_len`、`OFSN_CRYPTO_ERR_INVALID_KEY` |

`foundation` 只接管 RFC-0013 批准的既有全局入口及 ABI/capability 查询，禁生成 `ofsn_foundation_*` wrapper。

**10.3 命名禁止项**：C API 禁 `camelCase` 或非 `ofsn_` 前缀；C 公开头禁出现 STL/`std::`；禁 `_api`/`Core`/`Sdk` 冗余后缀；IDL 标识符禁空格/连字符/非 ASCII；同模块禁多 service；DSL 方法名禁 `_`。

### directory-layout [11. 仓库目录、TS 生态包与 `THIRD_PARTY_NOTICES`]

Plan0046 管版本化 `runRoot`，`SPEC-Compiler` 管生成相对路径，过渡目录不得成第二 SSOT。

| 位置 | 职责 |
|---|---|
| `docs/` | 受管文档 `docs/<module-or-scope>/<type>/...`（`_tooling`/`_cross-module` 为非业务 scope，`docs/development/**` 仅作迁移桥接） |
| `ofsl/dsl/modules/<unit>/` | 唯一契约源（可附受控 `*.ofsl-types.ts`）；`ofsl/{schema,registry}/` 中 `modules.json`/`errors.json`/`security-limits.json` 为强 SSOT 动态派生源 |
| `packages/`、`generator/{src,templates}/` | 10 个本仓纯 TS 生态标杆包（`src/**/*.ts → dist/`）与模板；`packages/docs` Junction 禁改 |
| `runRoot/generated/{cpp,cpp_sdk,ts,wasm}/` | Generator 产物（TS 交付三槽 `ts/`、`js/`、`types/{default,web}/`），禁手改 |
| `cpp/{c_api,core,runtime,pal}/` | 生成 C ABI 头、唯一手写 Core、共享 Runtime、平台适配 |
| `sdk/`、`runtime/ts/`、`wasm/`、`scripts/`、`tests/` | 共享辅助层、active WASM Runtime、构建脚本与测试；`baseline/`、`output/` 为基线与制品 |
| `THIRD_PARTY_NOTICES`（根） | 集中登记全部 Layer 0 / 第三方开源许可声明（含 Botan、`libunicode` `MIT AND Unicode-3.0`、`zlib` MIT/zlib），随交付链打包 |

**`packages/` 10 包 TS 生态标准与显式 `workspaces`（RFC-0042，`v2.12.0` 合并）**：
- `packages/` 内可复用生态工具包 MUST 为强类型 TypeScript 源码包（`src/**/*.ts → dist/`），严禁交付手写纯 `.js` 包（已废弃 `packages/ofsl-sync-provider`）。
- 根 `package.json` `workspaces` MUST **显式列举 10 个本仓包**，严禁 `"packages/*"` 通配符误触 `packages/docs` Junction：
  - **Layer A（零互赖）**：`package-config`、`ofsl-runtime`、`codegen-kit`、`ofsl-log-kit`
  - **Layer B（仅赖 A）**：`ofsl-dsl-compiler`、`ofsl-generator`
  - **Layer C（赖 A/B）**：`ofsl-consumer-kit`、`ofsl-delivery-kit`、`ofsl-matrix-kit`、`ofsl-network-gateway`
- `build-packages.mjs` 仅用 `node:*`（零 `@openfsn/*`）自举并在 `FAST_STAGES` 首步前置（`ofsl-ci.mjs` 只读）；`AiAudit` `scopeFiles` 跟踪 `packages/*/src/*.ts`（禁改 `dist/`）。

### redline-contract-abi [12.1–12.2 契约、编译器与 C ABI 红线]

- **12.1 契约/编译器**：① 禁绕过 DSL 手改 IR/IDL 提交；② 禁 Generator 解析 `.ofsl.ts` 或承担编译器语义职责；③ IDL 严守 Class A 字段集，禁混入 Class B/C；④ IRCanonicalize 禁改语义；⑤ VerifyIRPass 后禁静默修正；⑥ 唯一开发顺序 `DSL → IR → IDL → Generator → C++ Core`。
- **12.2 C API/ABI**：① v1 禁破坏已发布 `ofsn_*`，v2 accepted RFC-0020 仅允许一次 cutover 删旧面且禁 shim/alias/fallback；② 禁 C++ 异常穿越 C 边界；③ 公开头禁 STL；④–⑤ buffer 唯一配对为 v1 `ofsn_alloc/free`、v2 `ofsn_malloc/calloc/realloc/free` quartet（禁混宿主 `malloc`/wasm `_malloc`/C++ `new`）；⑥ 已发布 IDL `struct.fields`/`functions`/`errors.values` 只许末尾 add-only；⑦ 长度用 `uint64_t`（禁 `size_t`）；⑧ 字符串用 UTF-8 + 显式长度（禁 `wchar_t*`）。

### redline-cpp-core [12.3 C++ Core 红线]

1. 禁在 Core 写业务编排或第二套核心实现；2. 算法依赖须经安全评估与 `THIRD_PARTY_NOTICES` 登记；3. 统一 **C++20**（禁非稳定 C++23+ 特性）；4. 内部用 RAII（禁业务裸 `new`/`delete`），禁悬空指针，析构 `noexcept`；5. 禁全局可变 `static`、全局锁、`thread_local` 跨调用上下文；6. 平台差异隔离于 `cpp/pal/`（Core 禁 `#ifdef _WIN32`），内部 PAL 不泄露至 IDL/C ABI；7. 异步线程须在 `destroy` 前 join。

### redline-generator-tooling [12.4–12.5 Generator、测试与零 Python 纪律]

- **12.4 Generator / SDK**：①–③ 禁在 SDK 重写核心能力、偏离 IDL 或手写替代 Generator 产物；④ TS SDK 禁直调 `wasm.exports._malloc/_free`，须经 `@openfsn/ofsl-runtime` `MemoryArena`；⑤ 禁手改 `exports.cmake`；⑥ 禁 `-fno-exceptions` 编译 C API 边界；⑦ 禁跨 WASM 传 `handle`；⑧ 禁恢复退役 SDK target。
- **12.5 测试、交付与零 Python（RFC-0042）**：①–④ 禁无契约源宣称完成、静默绕开测试或绕过 OFSL API；每交付模块须维护 Core 单测、C API ABI、TS/WASM vs C++ 一致性及 WASM 内存安全测试并过 `META-Acceptance`。⑤ **常规构建/CI 100% 零 Python 脚本**（移除 `cmake/botan_configure.py` 与 Python 测试，`check:no-python-scripts` 静态门禁强制；Botan 采用纯 CMake 统一头与源清单直编 `src/lib`）；仅当 Botan 升级或算法白名单变更时，允许维护者离线手动运行上游只读 `third_party/botan/configure.py` 导出清单，再由纯 Node/TS 校验器（`check:botan-baseline-lock`）冻结，严禁自写 TS 解析器。

### redline-module-boundary [12.6–12.8 模块 DAG、权限与 v2 命名]

- **12.6 模块 DAG 与零公开三方接口（RFC-0055）**：物理层以 `binaryUnit` 为 `.wasm`/原生库隔离边界，跨 `binaryUnit` 零句柄/直接调用依赖；Layer 0 开源库（`ofsl_botan`/`ofsl_zlib`/`ofsl_lexbor` 等）仅作私有静态目标，Native 动态库 `-fvisibility=hidden` 仅导 `ofsn_*`、静态联链禁同进程混链不同 Botan 子集。逻辑层按白名单 DAG，坚持零冗余新增开源库原则。
- **12.7 Zero Trust**：敏感权限必须在 DSL `attributes.requires` 声明，禁事后追加或全局静态持有密钥/句柄。
- **12.8 v2 命名、去 `_ext` 与强 SSOT（RFC-0053）**：C++ 用 `openfsn::<owner path>`，C 用 `ofsn_<subject>[_<verb>]`；**红线 17 彻底废除 `_ext` 命名与迭代小版本号后缀**（严禁留 alias/shim）；`modules.json`/`errors.json`/`security-limits.json` 唯一 SSOT 动态校验派生并消硬编码副本（`errors.json` 退役段位入 `reserved` 禁复用）。

### source-organization [13. 源码组织与注释规范（全仓手写源码）]

- **13.1 单一职责**：每源文件只承载单一职责（紧耦合辅助类型可同文件）；**13.2 中文注释**：手写源码（`cpp/{core,runtime,pal}`、`packages/*/src`、`scripts`、`generator/{src,templates}`、`tests`）与模板生成产物注释须简体中文为主（标识符/命令/路径保留原文），由 `check:source-comments` 门禁强制（带「请勿手改」头的生成产物由对应模板担保，按过滤/EXEMPT 排除）；**13.3 类文件优先**：指向 `SPEC-SDK §13.7`。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### naming-directory [命名、目录与生态包约束]

- policy/symbol-space-no-mixing: 三层符号空间 `ofsl.*`/`ofsn_*`/`OFSN_*` 绝对不混用，OFSTD 不建立 `ofstd_*`/`OFSTD_*` 第四空间; bind=feature/symbol-space
- policy/foundation-reserved-naming: reserved foundation 只接管 RFC-0013 批准的既有全局符号与 ABI 查询，禁 `ofsn_foundation_*` wrapper; bind=feature/layered-naming
- policy/layered-naming-map: 模块/service/SDK surface/C 函数/句柄/宏/包/文件名须严格遵守分层命名全表与 OpenFSN PascalCase 规则; bind=feature/layered-naming
- policy/naming-forbidden: C API 禁 camelCase/非 ofsn_，公开头禁 STL，红线 17 彻底禁 _ext 与迭代小版本号后缀(禁 shim/alias)，同单元禁多 service，DSL 方法禁 _; bind=feature/naming-forbidden
- policy/directory-layout: 仓库目录按目标态归位；根 `THIRD_PARTY_NOTICES` 集中登记 Botan/`libunicode`/`zlib` 等开源许可并随包交付; bind=feature/directory-structure
- policy/packages-ts-dag-explicit: `packages/` 10 个生态工具包须为纯 TS 源码包（`src/**/*.ts → dist/`，禁手写纯 `.js`），根 `workspaces` 显式列举 10 包（禁 `"packages/*"` 触 `packages/docs` Junction），`build-packages.mjs` 纯 `node:*` 自举前置 `FAST_STAGES`，`AiAudit` `scopeFiles` 限 `packages/*/src/*.ts`; bind=feature/directory-structure
- policy/docs-managed-path: 受管文档须进入 `docs/<module-or-scope>/<type>/...`，`_tooling`/`_cross-module` 仅作非业务 scope，旧 `docs/development/**` 仅作迁移桥接; bind=feature/docs-managed-path

### redline-source [红线、零 Python 与源码约束]

- policy/contract-compiler-boundary: 禁绕过 DSL 手改 IR/IDL 提交，禁 Generator 承担编译器职责，唯一顺序 DSL→IR→IDL→Generator→C++ Core; bind=feature/redline-contract
- policy/capi-abi-stability: v1 禁破坏已发布 `ofsn_*`，v2 accepted RFC-0020 仅一次 cutover 且禁 alias/fallback/shim；异常禁穿越 C 边界，公开头禁 STL，buffer 走 v1 `ofsn_alloc/free` 或 v2 quartet，长度 `uint64_t`、字符串 UTF-8; bind=feature/redline-capi-abi,feature/v2-naming-projection
- policy/cpp-core-discipline: C++20 Core 禁业务编排、全局可变静态、全局锁、裸 new/delete、悬空指针、析构抛异常、平台 #ifdef 与未 join 后台线程; bind=feature/redline-cpp-core
- policy/generator-sdk-discipline: SDK 禁重写核心、偏离 IDL 或替代 Generator；禁直调 wasm `_malloc`/`_free`、手改 exports.cmake、`-fno-exceptions` 或跨 wasm 传 handle; bind=feature/redline-generator-sdk
- policy/test-delivery-gate: 禁无契约源宣称完成或静默绕开校验；每交付模块维护四类测试并过 META-Acceptance; bind=feature/redline-test-delivery
- policy/zero-python-build-ci: 常规构建、CI（`check:no-python-scripts`）与自研脚本 100% 零 Python，Botan 用纯 CMake 统一头与源清单直编；仅升级或改白名单允许离线手跑上游只读 `configure.py` + TS 校验器（`check:botan-baseline-lock`），禁自写 TS 解析器; bind=feature/redline-test-delivery
- policy/module-dependency-dag: 物理层按 binaryUnit 隔离且跨 binaryUnit 零句柄依赖；Layer 0 ofsl_* 仅私有静态目标(-fvisibility=hidden 零公开三方符号)，强 SSOT 动态派生与零冗余新库; bind=feature/redline-module-boundary
- policy/permission-design-first: 敏感权限必须在 DSL `attributes.requires` 声明，禁事后追加或全局静态持资源; bind=feature/redline-permission
- policy/v2-naming-projection: v2 C++ namespace 为 `openfsn::<owner path>`，C symbol 由 `publicSubject/publicVerb` 投影，subject-only 限 accepted one-shot; bind=feature/v2-naming-projection
- policy/frozen-target-retirement: RFC-0029 / Plan0041 已退役旧 SDK target 与兼容入口，禁 alias/fallback/`includeFrozen`; bind=feature/v2-naming-projection
- policy/source-single-responsibility: 全仓手写源码每文件单一职责，辅助类型按耦合度归属或独立; bind=feature/source-organization
- policy/source-comments-cjk: 源码与模板注释以简体中文为主（标识符保留原文），`check:source-comments` 门禁强制（生成件由模板担保并排除）; bind=feature/source-comments
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### feature-naming-directory [命名与目录功能]

- feature/symbol-space: done: 定义三层符号空间 `ofsl.*` / `ofsn_*` / `OFSN_*` 的含义、用途与不混用强制规则; type=doc; files=docs/architecture/SPEC-Repo.md; tests=docs/architecture/SPEC-Repo.md
- feature/layered-naming: done: 定义模块名 / service / SDK surface / C 函数 / 类型 / 宏 / 包名 / 文件名分层命名映射全表与 OpenFSN PascalCase 跨语言对齐规则; type=doc; files=docs/architecture/SPEC-Repo.md; tests=docs/architecture/SPEC-Repo.md
- feature/naming-forbidden: done: 定义命名禁止行为清单（camelCase C 函数、STL 泄露、同义后缀、非法标识符、多 service、方法名下划线等）; type=doc; files=docs/architecture/SPEC-Repo.md; tests=docs/architecture/SPEC-Repo.md
- feature/directory-structure: done: 定义仓库目标态目录结构与各目录核心约定（契约面 / 产物 / Core 区 / 共享头 / 构建脚本分界）; type=doc; files=docs/architecture/SPEC-Repo.md; tests=docs/architecture/SPEC-Repo.md
- feature/docs-managed-path: done: 定义新增受管文档必须进入 `docs/<module-or-scope>/<type>/...` 的目录规则、AIAudit type 到路径段的映射、`_tooling` / `_cross-module` 非业务 scope 与旧 `docs/development/**` 历史桥接边界; type=doc; files=docs/architecture/SPEC-Repo.md,docs/development/README.md; tests=docs/architecture/SPEC-Repo.md,docs/development/README.md

### feature-redline-source [红线与源码功能]

- feature/redline-contract: done: 定义契约与编译器边界红线（12.1）; type=doc; files=docs/architecture/SPEC-Repo.md; tests=docs/architecture/SPEC-Repo.md
- feature/redline-capi-abi: done: 定义 C API 与 ABI 红线（12.2）; type=doc; files=docs/architecture/SPEC-Repo.md; tests=docs/architecture/SPEC-Repo.md
- feature/redline-cpp-core: done: 定义 C++ Core 红线（12.3）; type=doc; files=docs/architecture/SPEC-Repo.md; tests=docs/architecture/SPEC-Repo.md
- feature/redline-generator-sdk: done: 定义 Generator 与 SDK 红线（12.4）; type=doc; files=docs/architecture/SPEC-Repo.md; tests=docs/architecture/SPEC-Repo.md
- feature/redline-test-delivery: done: 定义测试与交付红线（12.5）; type=doc; files=docs/architecture/SPEC-Repo.md; tests=docs/architecture/SPEC-Repo.md
- feature/redline-module-boundary: done: 定义模块边界与独立性两层 DAG 红线（12.6）; type=doc; files=docs/architecture/SPEC-Repo.md; tests=docs/architecture/SPEC-Repo.md
- feature/redline-permission: done: 定义权限与安全设计前置红线（12.7 Zero Trust）; type=doc; files=docs/architecture/SPEC-Repo.md; tests=docs/architecture/SPEC-Repo.md
- feature/v2-naming-projection: partial: 已同步 v2 accepted 的 `openfsn` C++ namespace、subject/verb C projection、allocator quartet 无 alias 与 RFC-0029 target-retirement 边界；代码/Generator/SDK projection 与 receipts 仍 pending; type=doc; files=docs/architecture/SPEC-Repo.md,docs/rfc/RFC-0020-ofsl-v2-layered-public-surface-breaking-upgrade.md; tests=docs/_tooling/plan/0037-ofsl-v2-common-contract-foundation-plan.md,docs/root/spec/0001-ofsl-v2-public-api-layering-and-projection.md
- feature/source-organization: done: 定义全仓手写源码单一职责规则与类文件优先指针（§13.1 / §13.3）; type=doc; files=docs/architecture/SPEC-Repo.md; tests=docs/architecture/SPEC-Repo.md
- feature/source-comments: done: 定义全仓源码中文注释规范（§13.2）并以 `check-source-comments.mjs` 门禁强制注释存在性; type=code; files=docs/architecture/SPEC-Repo.md,scripts/quality/check-source-comments.mjs; tests=scripts/quality/check-source-comments.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/docs-managed-path-rule: pass: WP0 文档目录规则已同步到 `SPEC-Repo.md` 与 `docs/development/README.md`，并保留旧 `docs/development/**` 为历史入口 / 迁移桥接，不宣称旧文档已完成搬迁; covers=policy/docs-managed-path; reviewed=Codex; datetime=2026-06-28T22:00:00+08:00
- test/source-organization-comments-audit: pass: `node scripts/quality/check-source-comments.mjs` 通过，已校验 105 个手写源 / 模板文件均含简体中文注释; tests=scripts/quality/check-source-comments.mjs; covers=policy/source-single-responsibility,policy/source-comments-cjk; reviewed=Codex; datetime=2026-06-28T20:45:00+08:00
- test/spec-repo-specv1-migration: pass: AIAudit 黑盒审计返回 `aiaudit.template-binding.ok`，本文 `SpecV1` 模板绑定通过；命名 / 目录 / 红线全部 policy 已绑定本文件 feature，P/F/T 交叉引用自洽; covers=policy/symbol-space-no-mixing,policy/layered-naming-map,policy/naming-forbidden,policy/directory-layout,policy/contract-compiler-boundary,policy/capi-abi-stability,policy/cpp-core-discipline,policy/generator-sdk-discipline,policy/test-delivery-gate,policy/module-dependency-dag,policy/permission-design-first; reviewed=Claude; datetime=2026-06-04T00:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本文处于 active 状态，已同步 RFC-0042 常规零 Python、10 包 TS 生态 DAG 与 `THIRD_PARTY_NOTICES` 规范。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

维持命名/目录/7 类红线 SSOT，推进 Plan0051 零 Python 静态门禁、10 包 TS 化与显式 `workspaces` 自举（严守 `packages/docs` 只读）。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

命名/目录/红线及 RFC-0042 常规零 Python、`packages/` 10 包 TS 化与 `THIRD_PARTY_NOTICES` 规则已同步；`check:no-python-scripts`、`build-packages.mjs` 与 10 包迁移待 Plan0051 实施验收。
## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.15 | 2026-12-21 | 生效落地 `RFC-0053`/`0055`：补入红线 17 彻底禁 `_ext` 与小版本号后缀、Layer 0 零公开三方接口/`-fvisibility=hidden`、`binaryUnit` 物理边界、强 SSOT 与零冗余新增开源库原则。
- 1.14 (RFC-0042) | 2026-12-09 | 同步 RFC-0042 常规构建/CI 零 Python 脚本、packages/ 10 个 TS 生态包显式 workspaces 与 DAG 及根 THIRD_PARTY_NOTICES 规范。
- 1.14 | 2026-09-29 | 记录 RFC-0029 / Plan0041 target 退役与 V1-final exact-set / tooling 通过；release 与跨平台结论仍按正式门禁判定。
- 1.11 | 2026-08-23 | 激活 Batch0 v2 命名 SSOT：`openfsn` namespace、subject/verb projection、v1 add-only / v2 breaking 与 allocator quartet 无 alias。
- 1.10 | 2026-08-13 | 同步 RFC-0013 reserved Foundation 命名例外与禁 wrapper 规则。
- 历史 | — | 更早版本记录见 Git 历史；当前规范以正文及对应 RFC / Plan 为准。
