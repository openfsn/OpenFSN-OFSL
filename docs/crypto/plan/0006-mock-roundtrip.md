---
id: ofsl-development-modules-crypto-mock-roundtrip
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: crypto
version: "1.13"
datetime: "2026-06-26T16:45:00+08:00"
---

# title [crypto / mock-roundtrip 执行卡]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**地位**：业务功能开发执行卡；不是架构 SSOT，不替代 `docs/architecture/*`。
**适用范围**：`crypto` v1 mock roundtrip 能力的开发、测试与验收。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级执行卡 |
| `overview` | 目的、背景、目标读者、范围与边界 |
| `scope` | mock roundtrip 允许和禁止的改动面 |
| `implementationPlan` | 可验证实施步骤 |
| `timeline` | 能力落地里程碑 |
| `risks` | 剩余风险 |
| `featureList` | AIAudit 可识别交付面 |
| `structuredRules` | 约束规则 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前阶段、目标和进度 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/architecture/OFSL-Architecture.md](../../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本卡约束 `crypto` v1 mock roundtrip 能力，确保 `decrypt(encrypt(x)) == x` 的试点能力从 DSL、Compiler、Generator、C API、Core、SDK 到测试都有可审计证据。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`crypto` 是 v1 模板模块，mock roundtrip 是首个用于打通主链路的功能。当前本地 MVP、Native C++ / Node / PHP 三路径与浏览器 WASM 本地集成 gate 已完成；生产级 crypto 与 release gate 不属于本卡已完成范围。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

读者是 `crypto` 功能开发者、Generator / SDK 维护者与验收者；阅读目标是确认 mock 能力的本地证据、非目标和发布前剩余风险。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本卡覆盖 mock encrypt / decrypt roundtrip、bytes buffer、错误映射和本地跨语言证据；不覆盖具体生产后端选型、密钥托管、TLS、证书链、用户认证、业务授权或生产级密码学安全保证。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 路径 | 动作 | 边界 |
|---|---|---|
| `ofsl/dsl/modules/crypto/crypto.ofsl.ts` | 契约源 | 变更必须 DSL-first |
| `ofsl/ir/crypto/crypto.ir.json`、`ofsl/idl/crypto/crypto.json` | Compiler 产物 | 禁止手工修补 |
| `generator/templates/**`、`scripts/generator/**` | Generator 与模板 | 只在产物缺陷需要时修改 |
| `cpp/c_api/ofsn_crypto.h`、`cpp/core/crypto/**` | C API 与 Core | 不提供生产级 crypto |
| `tests/crypto/check-crypto-mvp.mjs` | MVP 与 Native 测试 | 不替代 release gate |
| `docs/crypto/plan/0006-mock-roundtrip.md` | 本执行卡 | 不替代架构 SSOT |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] 从 `ofsl/dsl/modules/crypto/crypto.ofsl.ts` 发起 mock roundtrip 契约，不手写 IR / IDL。
- [x] 运行 Compiler 与 Generator，生成 IR / IDL、C API、SDK 源码产物和 WASM exports。
- [x] 在 `cpp/core/crypto/**` 实现 mock 能力，保留 v1 mock 非生产安全边界。
- [x] 用 `tests/crypto/check-crypto-mvp.mjs` 覆盖 DSL 顺序、SDK 源码产物、C API 两阶段签名、mock roundtrip 与 invalid ciphertext。
- [x] 用本地 Native 三路径验证 C++ / Node / PHP 同向量一致性。
- [x] 由 `browser-wasm.md` 补齐浏览器 WASM 本地集成 gate。
- [ ] 发布前补齐 coverage、sanitizer、browser matrix、baseline diff 与 release report。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| 执行卡 | mock 功能卡可审计 | 已完成 | `mock-roundtrip.md` |
| 本地 MVP | DSL 到 SDK 源码产物 | 已完成 | `test:crypto` |
| Native 三路径 | C++ / Node / PHP 真跑 | 已完成 | `tests/crypto/check-crypto-mvp.mjs` |
| Browser WASM | 本地 WASM 集成 gate | 已完成 | `browser-wasm.md`、`test:crypto-wasm` |
| 发布验收 | release 证据包 | 未排期 | release 报告 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解 |
|---|---|
| v1 mock 容易被误读为生产 crypto | feature、policy、验收记录均保留 mock 非生产边界 |
| 本地 gate 不等于 release gate | 发布前必须补 `META-Acceptance.md` 要求的证据 |
| Compiler 仍是 MVP parser | 禁止宣称完整 TypeScript Parser Pass 链已交付 |
| Browser WASM 测试仍非真实浏览器矩阵 | 由 browser-wasm 卡保留 release 缺口 |
| PHP SDK 最低支持版本声明须与实测一致 | **已实测坐实 `>=8.1`**：用 WAMP 各版本 `php -l` 校验生成的 `OFSLCryptoSdk.php`，其 `public readonly` 属性（PHP 8.1 引入）令 7.4 / 8.0 parse error、8.1 / 8.2 / 8.5 通过；故将 `composer.json.ejs` 的 `require.php` 由 `>=8.0`（错误声明）收紧至 `>=8.1`，并同步 `check-crypto-mvp.mjs` 断言。FFI 运行时行为（`$this->ffi->cast`、const char* 返回 string）仍待 Native 库（本机缺 `cl`/`clang`/`g++`）实跑覆盖 |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/crypto-mock-roundtrip-card: done: 建立并维护 mock roundtrip 功能执行卡; type=doc; files=docs/crypto/plan/0006-mock-roundtrip.md; tests=package.json
- feature/crypto-mock-roundtrip-impl: done: mock roundtrip 本地 MVP、Native 三路径与 browser-wasm 本地 gate 已完成; type=code; files=ofsl/dsl/modules/crypto/crypto.ofsl.ts,cpp/c_api/ofsn_crypto.h,cpp/core/crypto/crypto_core.cpp; tests=tests/crypto/check-crypto-mvp.mjs,tests/crypto/check-crypto-wasm.mjs
- feature/crypto-release-evidence: pending: 发布级 coverage、sanitizer、browser matrix、baseline 与 release report 未完成; type=doc; files=docs/crypto/plan/0006-mock-roundtrip.md; tests=package.json

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/dsl-first: 契约变更必须从 `.ofsl.ts` 发起，不得在下游层手工补契约; bind=feature/crypto-mock-roundtrip-impl
- policy/no-bypass-generated: 不得手工修改 `ofsl/ir/**`、`ofsl/idl/**`、`dist/**` 制造通过状态; bind=feature/crypto-mock-roundtrip-impl
- policy/mock-not-production: v1 mock 不得宣称生产级密码学安全保证; bind=feature/crypto-mock-roundtrip-impl
- policy/crosslang-vector: 本地完成声明必须覆盖 C++ / Node / PHP / WASM 同向量 roundtrip 与错误映射; bind=feature/crypto-mock-roundtrip-impl
- policy/no-release-overclaim: 本地 gate 不得写成 release gate; bind=feature/crypto-release-evidence

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/browser-wasm-local-gate: pass: `test:crypto-wasm` 通过，证明 mock 向量在 WASM 本地集成 gate 下 roundtrip 与 `-1001` 错误映射通过; covers=policy/crosslang-vector,policy/no-release-overclaim; reviewed=Codex; datetime=2026-06-19T23:12:06+08:00
- test/native-three-path-run: pass: C++ / Node / PHP 三路径本地真跑通过，同向量 roundtrip、空输入与 invalid ciphertext 通过; covers=policy/crosslang-vector,policy/no-bypass-generated,policy/mock-not-production; reviewed=Claude; datetime=2026-06-19T20:52:36+08:00
- test/mock-roundtrip-local-mvp: pass: `npm run ci` 与 `npm run ci` 曾通过，覆盖 Compiler / Generator / crypto MVP 本地 gate; covers=policy/dsl-first,policy/no-bypass-generated,policy/mock-not-production; reviewed=Codex; datetime=2026-06-19T15:32:48+08:00
- test/planv1-upgrade-gates: pass: 升级为 PlanV1 后占位符检查无输出且 `npm run ci` exit 0; covers=policy/no-bypass-generated; reviewed=Claude; datetime=2026-06-06T20:42:02+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

mock roundtrip 本地能力已完成，发布级 release gate 未完成。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前目标是把 mock roundtrip 的本地证据与 browser-wasm 补齐结果同步到可审计 PlanV1 结构。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成 DSL-first 本地 MVP、Native 三路径和 WASM 本地集成 gate；仍待 release 级 coverage、sanitizer、浏览器矩阵、baseline diff 与 release report。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.11 | 2026-06-24 | 回收非目标中的旧外部后端当前态表述，改为 mock-roundtrip 不覆盖具体生产后端选型，避免把已删除依赖继续写成活动背景。
- 1.12 | 2026-06-26 | 修正 `npm.cmd` 命令口径并统一父级引用路径；保持 mock-roundtrip 发布前 release gate 边界不变。
- 1.10 | 2026-06-24 | 同步 `crypto` 后端决策：将非目标中的旧后端候选表述改为特定外部库方案未覆盖，避免 mock roundtrip 被误读为生产后端实现。
- 1.9 | 2026-06-21 | Generator 产物目录 `generated/` 全量改名为 `dist/`：同步本文档内所有指向产物根的路径引用 `generated/` → `dist/`（英文名词 `Generator`/`generated`、`generator/` 源目录与 policy 标识符不变）；仅路径引用同步，规范 / 流程语义不变。详见 `docs/development/Rename-Generated-To-Dist-Plan.md`。
- 1.8 | 2026-06-21 | P3-3 收口：用 WAMP 各版本 `php -l` 实测，`public readonly`（8.1）令 7.4/8.0 parse error，坐实最低版本 `>=8.1`；将 `composer.json.ejs` 的 `require.php` 由错误的 `>=8.0` 收紧至 `>=8.1` 并同步测试断言，风险表更新为已解决。
- 1.7 | 2026-06-21 | 风险表登记 PHP SDK 仅在 8.5 本地验证、而 `composer.json` 声明 `require.php: ">=8.0"` 宽于已验证范围（crypto MVP 审计 P3-3）；二选一（补 8.0–8.4 验证 / 收紧至 `>=8.5`）待用户裁定，本卡不擅改。
- 1.6 | 2026-06-19 | 迁移为当前 `PlanV1` / `doc.plan` 结构，补 `parent` 与状态子节；同步 browser-wasm 本地 gate 已完成但 release gate 未完成。
- 1.5 | 2026-06-19 | 记录 Native 三路径在 dev 机真编真跑通。
- 1.4 | 2026-06-19 | 修正新增文件审计发现并增强 `test:crypto`。
- 1.3 | 2026-06-19 | 修正 Generator 与 SDK 源码产物测试覆盖。
- 1.2 | 2026-06-19 | 落地 mock roundtrip 本地 MVP。
- 1.1 | 2026-06-06 | P6 升级为 `PlanV1` 强模板。
- 1.0 | 2026-06-03 | 迁移为 AIAudit `UniversalV1` 可审计文档外壳。
