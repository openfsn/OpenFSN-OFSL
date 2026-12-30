---
id: ofsl-module-template-and-official-package-ecosystem-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: active
module: _tooling
version: "1.3"
datetime: "2026-12-08T09:25:00+08:00"
---

# title [OFSL 模块扩展标准模板、官方 NPM 包生态治理、依赖最小化与扩展准入方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本方案把 `crypto` 的本地验证闭环沉淀为 OFSL 开源后的模块扩展模板，并定义官方 NPM 包、依赖最小化、内置扩展准入和社区包治理规则。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级开发入口 |
| `overview` | 目的、背景、读者与边界 |
| `scope` | 本方案覆盖的文档、包和后续实现面 |
| `relatedPlans` | 与既有计划的分工 |
| `cryptoBenchmark` | `crypto` 作为模板模块的可复用部分和禁止外推边界 |
| `moduleTemplate` | 新模块从文档到包交付的标准清单 |
| `packageEcosystem` | 官方包、模块包、内置扩展与社区扩展分层 |
| `dependencyPolicy` | 依赖最小化、第三方引入和离线验证规则 |
| `officialExtensionPolicy` | 优秀包 / SDK 进入官方内置扩展的准入流程 |
| `implementationPlan` | 后续落地步骤 |
| `timeline` | 里程碑与交付物 |
| `risks` | 风险与缓解 |
| `structuredRules` | 可审计硬约束 |
| `featureList` | 可追踪交付物 |
| `acceptanceRecords` | 当前验收记录 |
| `currentStatus` | 当前阶段与进度 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](../../development/README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

OFSL 开源后需要让新模块贡献者快速理解“怎样从一个能力变成合规模块和可消费 NPM 包”。本文把 `crypto` 已验证出的文档、DSL、IR / IDL、Core、SDK、matrix、包交付和审计路径整理为模板，并补上官方包生态治理，避免每个模块重复造 loader、SDK、矩阵、native 交付和依赖治理。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前 `crypto` 已可作为本地开发和验证标杆，但不能把 local pass 直接宣称为 release complete。OFSL 已有 `@openfsn/ofsl-runtime`、`@openfsn/ofsl-consumer-kit`、`@openfsn/codegen-kit` 等官方包雏形，模块 SDK 命名已在 SDK target registry 中约定为 `@openfsn/ofsl-<module>` 与 `@openfsn/ofsl-<module>-node`。本方案在这些事实基础上建立开源后模板和生态治理。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 维护者、模块贡献者、官方扩展维护者、OpenFSN 包维护者和 AI 协作代理。读者应能据此创建新模块计划、判断是否触发 RFC、选择 SDK / NPM 包落点、控制依赖并提交可审计的验收证据。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文只定义模块扩展模板、官方包生态、依赖治理和后续机器门禁计划；不新增白名单外模块，不批准跨模块依赖边，不修改 Generator、SDK registry、C API 或 Core 语义。白名单外能力、模块依赖新增边、ABI 破坏性变更、Runtime / PAL 公共面新增仍必须按 RFC 处理。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 范围 | 动作 | 说明 |
|---|---|---|
| `docs/_tooling/plan/0011-module-template-and-official-package-ecosystem-plan.md` | 新增 | 本方案的受管计划 |
| `docs/development/README.md` | 更新 | 增加模块扩展模板与官方包生态治理路由 |
| `docs/root/progress/0000-index-progress.md` | 更新 | 记录本方案当前状态和后续项 |
| `docs/root/log/0000-index-log.md` | 更新 | 记录本轮文档方案落地 |
| `docs/_tooling/template/module-overview-template.md` | 新增 | 模块概览受管计划模板 |
| `docs/_tooling/template/module-vector-template.md` | 新增 | 模块测试向量模板 |
| `docs/_tooling/template/module-registry-patch-guide.md` | 新增 | registry、SDK target、matrix 和包命名 patch 指南 |
| 模块脚手架 / 依赖树门禁 / fresh install gate | 后续实现 | 当前不新增模块、不改 SDK registry 语义 |
| package metadata gate | 新增 | 检查官方 workspace 包 `package.json.openfsn` 元数据和零依赖层级 |
| `ofsl/registry/modules.json` / `sdk-targets.json` | 不修改 | 本方案不新增模块、不改 SDK target |

## relatedPlans [相关方案]
| 方案 | 定位 | 与本文关系 |
|---|---|---|
| [0004-module-capability-matrix-test-template.md](0004-module-capability-matrix-test-template.md) | 模块能力矩阵模板 | 本文复用其 matrix 验收方式 |
| [0008-ofsl-consumer-package-and-native-delivery-plan.md](0008-ofsl-consumer-package-and-native-delivery-plan.md) | consumer kit 与 Native 交付 | 模块包 fresh install 和 consumer smoke 后续复用其思路 |
| [0009-openfsn-codegen-kit-extraction-plan.md](0009-openfsn-codegen-kit-extraction-plan.md) | 通用代码生成工具包 | 后续模块脚手架和模板生成优先复用 `@openfsn/codegen-kit` |
| [0010-restricted-ts-core-reuse-plan.md](0010-restricted-ts-core-reuse-plan.md) | 受限 TS Core 复用 | 模块模板不得形成第二套 DSL 编译器 |
| [docs/crypto/plan/0003-crypto-overview.md](../../crypto/plan/0003-crypto-overview.md) | `crypto` 当前状态 | 作为模板来源，但不把 local pass 宣称为 release complete |
| [Plan0009](../../_cross-module/plan/0009-ofsl-language-stdlib-evolution-master-plan.md) | `v2.11`–`v2.15` 语言级标准库演进总方案 | 明确官方包全量 TS 化、纯净 TS/JS SDK 分离与生态包演进路线 |
| [RFC-0042](../../rfc/RFC-0042-pure-ts-js-sdk-separation-and-ts-tooling-packages.md) | 纯净 TS/JS SDK 与生态 TS 包决策（`proposed`） | 规定纯 TS SDK 零 `.js` 后缀/零 JS 混杂、纯 JS SDK 零 TS 混杂及零 Python 标杆 |
| [Plan0051](0051-pure-sdk-ts-packages-and-python-removal-plan.md) | 纯净 SDK、全量 TS 包化与零 Python 实施 | 落实 5 个存量 `packages/*` TS 化、5 个新生态包抽离（含 `ofsl-log-kit`，共 10 包）及 `check:no-python-scripts` 门禁 |
## cryptoBenchmark [crypto 标杆定位]

| 维度 | 可作为模板的内容 | 禁止外推 |
|---|---|---|
| 主链路 | `.ofsl.ts`、IR、IDL、Generator、C++ Core、SDK、matrix | 不把当前 local pass 等同 release complete |
| 能力边界 | 基础密码原语、向量、错误码、跨语言一致性 | 不写业务密钥管理、钱包、登录、支付等上层编排 |
| SDK 目标 | `ts` / `cpp_sdk` / `node` / `php` / `java` / `python` 注册闭合 | 新模块不得无条件照抄全部 target |
| 测试方式 | matrix、WASM、Native、浏览器、离线 consumer smoke | 新模块必须补自己的向量、权限和资源模型 |
| 包生态 | `@openfsn/ofsl-crypto` 与 `@openfsn/ofsl-crypto-node` 命名样板 | generated SDK 不得依赖源码目录或本机绝对路径 |

## moduleTemplate [模块扩展模板]

| 阶段 | 必需产物 | 验收标准 |
|---|---|---|
| 1. 模块立项 | `docs/<module>/plan/0001-<module>-overview.md` | 说明范围、非目标、宿主、权限、资源模型和 RFC 触发点 |
| 2. 契约书写 | `ofsl/dsl/modules/<module>/<module>.ofsl.ts` | 单模块、单 `.ofsl.ts`、单 `export default abstract class` |
| 3. 编译产物 | `ofsl/ir/<module>/<module>.ir.json` 与 `ofsl/idl/<module>/<module>.json` | 只能由 compiler 生成，禁止手改 IR / IDL |
| 4. 注册闭合 | `ofsl/registry/modules.json` | `sdkTargets`、matrix tier 与启用宿主一致 |
| 5. Core 实现 | `cpp/core/<module>/` | 真实语义只在 C++ Core 一处实现 |
| 6. C API / SDK | `cpp/c_api/ofsn_<module>.h` 与 `dist/{ts,cpp_sdk,node,php,java,python}/<module>/` | Generator 注册 target 必须直出完整产物 |
| 7. 测试向量 | `tests/modules/<module>/vectors/*.json` | 至少包含 smoke、错误路径、跨语言一致性向量 |
| 8. matrix 验收 | `npm run test:matrix -- <module>` | tier-1 必须通过，tier-2 可 skip 但不得静默失败 |
| 9. 包交付 | `npm run pack:sdk` / `npm run materialize:sdk` / consumer smoke | 包内无工作区绝对路径、无源码目录直连、可 fresh install |
| 10. 审计收口 | `npm run audit` | 文档、代码、结构化规则与进度日志闭合 |

## packageEcosystem [官方包生态]

| 层级 | 包形态 | 维护者 | 依赖策略 | 示例 |
|---|---|---|---|---|
| Core official | 官方基础运行时 / 工具包 | OpenFSN 官方 | 零依赖或极少依赖，新增依赖需审计 | `@openfsn/ofsl-runtime`、`@openfsn/ofsl-consumer-kit`、`@openfsn/codegen-kit` |
| Module SDK | registry 与 Generator 产出的 SDK 包 | OpenFSN 官方 | 只依赖必要官方 runtime，不得依赖工作区源码 | `@openfsn/ofsl-crypto`、`@openfsn/ofsl-crypto-node` |
| Built-in extension | 被官方接管或共同维护的优秀扩展 | 官方维护者 + 原作者 | 进入前必须 official-review | `@openfsn/ofsl-storage`、`@openfsn/ofsl-network`、`@openfsn/ofsl-platform` |
| Community extension | 社区自行维护的扩展包 | 社区作者 | 不默认进入内置集合 | 第三方 scope 或社区 scope |
| Quarantine / deprecated | 高风险、弃用或未维护包 | 无或历史维护者 | 不推荐安装，不作为模板依赖 | 由后续 registry 标记 |

每个 OpenFSN 官方包必须逐步具备 `package.json.openfsn` 元数据：`kind`、`owner`、`visibility`、`modules`、`supportedHosts`、`dependencyTier`、`officialMaintainer`。新增公开官方包必须在发布前满足这些字段。

## dependencyPolicy [依赖治理]

| 规则 | 要求 | 论证 |
|---|---|---|
| D1 官方基础包默认零依赖 | `runtime` / `consumer-kit` 不得新增 runtime dependency，除非有审计记录 | 基础包被所有模块间接使用，依赖膨胀会放大风险 |
| D2 工具包依赖必须可解释 | `tooling` 包可依赖编译器必需包，但必须记录用途和替代方案 | 工具链依赖仍影响 fresh install 和供应链 |
| D3 generated SDK 不直接吃源码 | NPM 包不得依赖 `ofsl/`、`cpp/`、`tests/` 或本机绝对路径 | 防止包只能在仓库内运行 |
| D4 第三方 native / wasm 依赖先审计 | 引入底层库须证明同源 Native/WASM、许可、安全和可复现构建 | 遵守 H5，避免平台分叉实现 |
| D5 不默认捆绑社区包 | 社区包不因流行度自动进入官方内置扩展 | 避免无人维护依赖成为官方承诺 |
| D6 离线 smoke 是发布门槛 | 公开包必须通过 pack 后 fresh install 与离线 smoke | 证明消费者不依赖工作区和网络环境 |
| D7 依赖升级有变更记录 | 升级第三方依赖必须记录版本、原因、影响与回滚方式 | 供应链风险需要可追踪 |

## officialExtensionPolicy [官方内置扩展准入]

| 阶段 | 输入 | 通过条件 | 输出 |
|---|---|---|---|
| 提名 | 社区包、SDK 或模块实现 | 属于 OFSL 白名单或已有 RFC 批准范围 | official-review issue / 文档 |
| 技术审查 | 源码、依赖树、license、宿主矩阵 | 无密钥、无高危依赖、无业务编排、无平台分叉 Core | review 结论 |
| 契约迁移 | `.ofsl.ts`、IR / IDL、Generator target | 能回到 OFSL 主链路，不依赖手写 SDK 语义 | 模块或扩展迁移计划 |
| 官方维护接管 | 维护者、版本策略、CI、发布权限 | 至少一名官方维护者负责长期维护 | `visibility=official` |
| 内置发布 | NPM 包、SDK、matrix、文档 | fresh install、offline smoke、audit 全部通过 | 进入官方扩展目录 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### phase0Docs [P0 文档方案]

- [x] 创建模块扩展模板与官方包生态受管方案。
- [x] 同步 `docs/development/README.md` 任务路由。
- [x] 同步根级进度和日志入口。
- [x] 运行 `npm run audit` 与 `npm run ci:fast` 验证受管文档和快速门禁闭合。

### phase1TemplateFiles [P1 模板物化]

- [x] 生成 `docs/<module>/plan/0001-<module>-overview.md` 模板。
- [x] 生成模块向量模板和 registry patch 指南。
- [x] 增加模板使用说明，明确白名单外模块先 RFC。

### phase2PackageGates [P2 包门禁]

- [x] 为 `package.json.openfsn` 增加 schema 与 check 脚本。
- [x] 增加 `dependencyTier=zero` 的 runtime dependency cap。
- [ ] 增加 `npm ls --all` 依赖树审计。
- [ ] 将 pack 后 fresh install 与离线 smoke 纳入公开包发布检查。

### phase3ExtensionRegistry [P3 扩展 registry]

- [ ] 增加官方 / 社区 / 隔离状态 registry。
- [ ] 增加 official-review 文档模板。
- [ ] 增加内置扩展查询入口。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| P0 | 文档方案闭合 | 当前批次 | `0011` 方案、开发入口、根进度、根日志 |
| P1 | 模块模板物化 | 已完成 | 模块文档模板、向量模板、registry patch 指南 |
| P2 | 包门禁实现 | 部分完成 | `package.json.openfsn` schema 与 check 脚本已完成；依赖树审计和 fresh install gate 待实现 |
| P3 | 官方扩展 registry | 后续批次 | official-review 模板、扩展状态 registry、查询入口 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| 把 `crypto` local pass 误写成 release complete | 后续模块验收虚高 | 文档和规则明确 `crypto` 是模板，不是 release 完整证明 |
| 模块包依赖膨胀 | 增加供应链、离线安装和宿主兼容风险 | 官方基础包零依赖优先，公开包必须 fresh install |
| 社区包未经审查进入内置扩展 | 官方维护承诺失控 | 必须 official-review 和维护接管 |
| 模块脚手架绕过 RFC | 白名单外能力直接落地 | 脚手架只生成模板，白名单外模块仍先 RFC |
| generated SDK 依赖工作区源码 | NPM 包无法独立消费 | pack 后 fresh install 与路径泄漏检查作为发布门槛 |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/crypto-is-template-not-release: `crypto` 可作为模块模板，但不得把 local pass 宣称为 release complete; bind=feature/module-extension-template
- policy/module-extension-uses-template: 新模块必须先落 `docs/<module>/plan/0001-<module>-overview.md` 并说明范围、非目标、宿主、权限和 RFC 触发点; bind=feature/module-extension-template
- policy/module-package-npm-contract: TS / Node 模块包按 `@openfsn/ofsl-<module>` 与 `@openfsn/ofsl-<module>-node` 命名; bind=feature/package-ecosystem-policy
- policy/official-package-review: 优秀包或 SDK 进入官方内置扩展前必须完成 official-review; bind=feature/official-extension-review
- policy/dependency-minimal: 官方基础包默认零依赖，工具包依赖必须记录用途和替代方案; bind=feature/dependency-minimization-policy
- policy/no-sibling-source-consumption: 发布包不得依赖工作区源码、绝对路径或未打包生成目录; bind=feature/package-manifest-gate
- policy/community-not-builtin-by-default: 社区包不因流行度自动进入官方内置集合; bind=feature/official-extension-review
- policy/package-metadata-required: 新增 OpenFSN 官方公开包必须包含 `openfsn` 元数据; bind=feature/package-manifest-gate
- policy/fresh-install-required: 公开包发布前必须通过 pack 后 fresh install 与离线 smoke; bind=feature/package-manifest-gate
- policy/template-files-materialized: P1 模板物化必须至少包含模块概览模板、向量模板和 registry patch 指南; bind=feature/template-implementation-tools

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/module-extension-template: done: 已定义模块扩展标准清单; type=doc; files=docs/_tooling/plan/0011-module-template-and-official-package-ecosystem-plan.md,docs/development/README.md,docs/root/progress/0000-index-progress.md,docs/root/log/0000-index-log.md; tests=scripts/quality/run-pre-commit-audit.mjs
- feature/package-ecosystem-policy: done: 已定义官方包生态分层; type=doc; files=docs/_tooling/plan/0011-module-template-and-official-package-ecosystem-plan.md; tests=scripts/quality/run-pre-commit-audit.mjs
- feature/dependency-minimization-policy: done: 已定义依赖最小化规则; type=doc; files=docs/_tooling/plan/0011-module-template-and-official-package-ecosystem-plan.md; tests=scripts/quality/run-pre-commit-audit.mjs
- feature/official-extension-review: done: 已定义官方内置扩展准入流程; type=doc; files=docs/_tooling/plan/0011-module-template-and-official-package-ecosystem-plan.md; tests=scripts/quality/run-pre-commit-audit.mjs
- feature/template-implementation-tools: partial: P1 三份模板已物化；脚手架命令未实现; type=doc; files=docs/_tooling/template/module-overview-template.md,docs/_tooling/template/module-vector-template.md,docs/_tooling/template/module-registry-patch-guide.md; tests=scripts/quality/run-pre-commit-audit.mjs
- feature/package-manifest-gate: partial: `package.json.openfsn` schema、check 脚本、workspace 包元数据、模块归属 / 宿主面必填、`dependencyTier=minimal` 依赖说明和 `dependencyTier=zero` runtime / peer / bundled dependency cap 已实现；依赖树审计、fresh install gate 和离线 smoke 仍待实现; type=code; files=ofsl/schema/package-metadata.v1.schema.json,scripts/quality/check-package-metadata.mjs,package.json; tests=tests/executable-contracts/checkPackageMetadata.test.mjs,scripts/quality/check-package-metadata.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/package-metadata-usability-audit: pass: 审计发现 schema 未强制 `modules` / `supportedHosts` 且缺少负向用例，已修复为必填元数据、`minimal` 依赖说明、`zero` tier runtime / peer / bundled 依赖阻断和中文失败提示；`node --test tests/executable-contracts/checkPackageMetadata.test.mjs`、`npm run check:package-metadata`、`npm run validate:schema`、`npm run test:executable-contracts`、`npm run ci:fast`、`npm run audit`、`git diff --check` 均 exit 0; covers=policy/package-metadata-required,policy/dependency-minimal,policy/no-sibling-source-consumption; reviewed=Codex; datetime=2026-07-03T07:19:05+08:00
- test/package-template-gates: pass: 模板文件已物化，package metadata gate 已接入；`checkPackageMetadata.test`、`check:package-metadata`、`test:executable-contracts`、`ci:fast`、`audit`、`diff --check` 均 exit 0; covers=policy/module-extension-uses-template,policy/template-files-materialized,policy/package-metadata-required,policy/dependency-minimal; reviewed=Codex; datetime=2026-07-03T06:58:14+08:00
- test/audit-ci-fast: pass: `npm run audit` exit 0，`npm run ci:fast` exit 0，`git diff --check` exit 0; covers=policy/crypto-is-template-not-release,policy/module-extension-uses-template,policy/module-package-npm-contract,policy/official-package-review,policy/dependency-minimal,policy/no-sibling-source-consumption,policy/package-metadata-required,policy/fresh-install-required; reviewed=Codex; datetime=2026-07-03T06:40:35+08:00
- test/plan-created: pass: 已创建模块扩展模板与官方包生态受管方案，并同步开发入口、根进度和根日志; covers=policy/crypto-is-template-not-release,policy/module-extension-uses-template,policy/module-package-npm-contract,policy/official-package-review,policy/dependency-minimal; reviewed=Codex; datetime=2026-07-03T00:00:00+08:00
- test/implementation-pending: pending: 模块脚手架、依赖树门禁、fresh install gate、离线 smoke 和官方扩展 registry 尚未实现; covers=policy/no-sibling-source-consumption,policy/fresh-install-required; reviewed=Codex; datetime=2026-07-03T00:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

P1 模板物化完成，P2 package metadata gate 最小稳定切片完成。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

把模块扩展从文档合同推进到可复用模板与最小机器门禁：模板文件作为后续模块的标准起点，package metadata gate 作为官方包生态的第一道可执行约束。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已完成文档方案、开发入口路由、根进度和根日志同步，并通过 `npm run audit`、`npm run ci:fast` 与 `git diff --check`。P1 已物化模块概览模板、模块向量模板和 registry patch 指南。P2 已完成 package metadata gate 的稳定化切片：`package.json.openfsn` schema、check 脚本、workspace 包元数据、模块归属 / 宿主面必填、`dependencyTier=minimal` 依赖说明、`dependencyTier=zero` runtime / peer / bundled dependency cap，并接入 `ci:fast` 与可执行契约负向测试。当前未新增模块、未新增 NPM 包、未修改 Generator、SDK registry、C API 或 Core。待处理项是模板脚手架命令、`npm ls --all` 依赖树审计、fresh install gate、离线 smoke 和官方扩展 registry。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-12-08 | 在 `relatedPlans` 补充 `Plan0009`、`RFC-0042` 与 `Plan0051`，明确官方包全量 TS 化、纯净 TS/JS SDK 分离与零 Python 标杆要求；同步补齐 H1 标题。
- 1.2 | 2026-07-03 | 审计修复 package metadata gate：强制模块归属 / 宿主面、补 `minimal` 依赖说明、扩展 `zero` tier 依赖阻断与负向契约测试。
- 1.1 | 2026-07-03 | 物化 P1 模块概览模板、模块向量模板和 registry patch 指南，并落地 P2 package metadata gate 最小稳定切片。
- 1.0 | 2026-07-03 | 创建模块扩展模板与官方包生态方案。
