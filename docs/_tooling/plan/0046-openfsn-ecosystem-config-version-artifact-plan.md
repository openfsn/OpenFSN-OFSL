---
id: ofsl-openfsn-package-config-version-output-plan
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: draft
module: _tooling
version: "0.14"
datetime: "2026-11-08T10:02:34+08:00"
---

# title [OFSL OpenFSN 产品清单、版本真源、运行目录与公共配置包完整迁移计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

统一产品配置与版本隔离，规范本地候选及其消费交付。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围 |
| `implementationPlan` | 实施方案 |
| `timeline` | 里程碑 |
| `risks` | 风险 |
| `structuredRules` | 约束规则 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](../../development/README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

把用户已确认的 OpenFSN 产品清单、OFSL 版本真源和输出目录语义落实为可验证路径，并由 OFSL 内的零依赖 @openfsn/package-config 包提供单一 schema、读取、校验和路径解析来源。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

产品字段和统一目录经用户批准。2.0.0 为历史；产品版本见 scope，工具独立。命名归 Plan0042，本计划管配置、版本及产物；本机固定交付与正式发行分开。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、实现代理、AIAudit 审查者和后续本机验收者；读者需据此完成四个批次并区分局部证据与整体候选验收。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

OFSL 的共享配置、产物与消费归本计划，配置包零运行依赖。复用原 registry、Generator、构建和历史读回。保护旧 Source、SDK、库、Junction、固定交付和证据；生态规范经 Docs owner 修改，其他仓接入与对外发布另办。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 路径 / 范围 | 计划用途 | 边界 |
|---|---|---|
| `openfsn.package.json` | 生产/包版本真源：suite 2.8.3，runtime/consumer-kit 2.8.1；web/windows/linux，profile 为 ofstd/crypto/filesystem/logger，--all-profiles 覆盖26单元且不改 staged | 字段读配置；metadata/路径见下节，schema 归 package-config |
| `packages/package-config` | `@openfsn/package-config` 唯一源码 owner；零运行时依赖的 schema、读取/校验与路径解析 | 检查路径和 link 状态后实现；其他仓接入不在本计划 |
| `packages/package-config/schema/openfsn-package.v1.schema.json` | @openfsn/package-config 唯一物理 schema，npm 子路径导出为 @openfsn/package-config/schema | 根 openfsn.package.json 的 `$schema` 只引用该文件，不留副本 |
| 根 `package.json`、`VERSION` 和精确盘点出的消费者 | npm 工具配置、单向共享元数据派生和版本迁移 | 所有读取者迁移、读回一致前不得删除 `VERSION` |
| build/pack/materialize | 接通目标优先布局 | 复用 profile、generator、candidate、manifest/receipt |
| `ofsl/registry/modules.json`、`ofsl/registry/sdk-targets.json` | extensions.openfsn.ofsl 引用的现有 registry | 只消费，不复制 |
| 经盘点确认的 `tests/**` | schema/版本/目录负例及 pack consumer | 不覆盖冻结证据 |
| `README.md`、`docs/development/README.md` | 根入口与计划索引 | 按实际纳管范围同步 |
| `dist/**`、`build/**` | 新写按目标隔离 | 旧固定产物只读；清理前核 producer/consumer/link/证据 owner |

### sharedPackageMetadata [标准包元数据投影]
根package.json仅npm工具。标准metadata由产品配置单向投影至生成SDK package.json，license=Apache-2.0须替换模板UNLICENSED。codegen-kit0.8.0/package-config1.0.0保持独立，不改为产品2.0.0；不得宣称所有SDK metadata已一致。

### apiCatalog [跨语言 API 清单范围]
生态配置的 `api` 为安全相对路径，缺省 `docs/api/base.api.json`。`validatePackageApi(value, { packageMetadata, fragments } = {})` 执行纯校验，返回 `{ valid, errors, warnings }`；`loadPackageApi({ packageRoot, apiPath = 'docs/api/base.api.json', packageMetadata })` 显式加载并返回 `{ catalog, symbols, warnings }`，失败抛 `PackageConfigError`。有 `package.json` 时以其核验包身份；无 `package.json` 的 Native 交付须由调用方传入已物化身份。

根 catalog 包含 `schemaVersion`、`package{name,version}`、`bindings`、`symbols`、`includes`。binding 描述 `id`、可选 `language`、`format`、可选 `runtime` 与相对实际 package root 的 `entry`；`language` 与 `format` 分开，未来语言名不封闭。symbols 可用作公开方法清单，保留 `id/kind/name`、可选 `owner/summary` 和 `bindings[{id,name,declaration?}]`；声明类型从实际 `.d.ts`、`.js`、`.h`、`.hpp` 或 WASM binary export/readback 读取，不复制完整类型树。WASM binding 必须有实际导出核验，不能以存在 `.wasm` 文件自报。

`includes[{category,file}]` 指向 base 文件所在目录下的分类 fragment；fragment 仅有 `{schemaVersion,symbols}`，禁止嵌套 includes。路径拒绝 glob、越界与循环，并拒绝重复文件、重复 symbol id、悬空 binding。SDK 聚合根只列它实际携带的 bindings；每个 npm 包的 catalog 只列该包真实包含的 API。catalog 从 IDL 与已生成 SDK 输入派生，不是第二接口真源、不提供通用 invoker；无时间戳和自引用最终 manifest digest，最终交付 manifest 收录 API 文件。OFSL producer 复用现有 Generator/package 输入与 materialize 链，不新增 runner。
## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

路径以生态工程基线 §5（`@openfsn/docs`）为准。
API：loadPackageConfig({sourceRoot,extensionValidators={}})、validatePackageConfig(value,{extensionValidators={}})、resolvePackagePaths(config,{sourceRoot,outputBaseRoot=sourceRoot,mode=config.build.mode,candidateId,outputTarget})。
sourceRoot 为绝对路径；只读其 openfsn.package.json，禁 cwd/package.json/VERSION/产物回退。拒未知字段；严格 SemVer。validate 返回 {valid,errors,warnings}；诊断 {code,path,message}。load 复用校验，成功 {config,warnings}，失败 PackageConfigError.diagnostics。
extensionValidators={name:(value,{config})=>diagnostics[]}；未知 required 拒绝，optional 保留告警；禁止安装或执行扩展。
源码相对 SourceRoot。经核验的 outputBaseRoot 默认 SourceRoot。directories.output/build/modules 按 default 和 targets 解析，短槽按工程基线 §5。Web 和 Native 分别生成、构建、打包与验收。候选使用原 ID 的 16 位 SHA-256 前缀，读回保留原 ID。
解析只读，拒绝绝对路径、越界、环境引用、重叠及链接。构建暂存归实际目标，产出和消费共用 openfsn_modules；索引源自收据，消费锁定目标、版本、槽、来源及摘要。旧产物和证据原位只读。
唯一 schema 由 package-config 导出 @openfsn/package-config/schema，根 $schema 引用其物理文件；共享包无 OFSL handler。

- [ ] A 配置链：实现契约、完整 schema、单向元数据派生；补 tests/config/packageConfig.test.mjs、tests/config/packagePaths.test.mjs 和 npm pack 隔离消费。
- [ ] B 版本迁移：迁移 feature/version-migration 列出的全部读者；VERSION 无生产读取且读回一致后才删除，补错配测试。
- [ ] C 接通 generate/build/pack/materialize/clean，复用 registry 与生成包 metadata。按目标收据更新索引，以隔离消费验证锁及最小依赖闭包。
- [ ] D 按 Plan0042/0045 验全 profile、CI、release 和隔离消费。staged 不升格，固定槽拒覆，本机固定交付核同目标与原字节。保留 2.8.0 全 26 单元/13 profile 和旧 A/B；原 2.0 from-candidate 仅派生副本，保留 raw/map 及 R1–R4/final 边界。

### apiCatalogImplementation [跨语言 API catalog 实施批次]
- [ ] E 配置包：唯一schema=`packages/package-config/schema/package-api.v1.schema.json`；`src/apiCatalog.js`按scope.apiCatalog实现reader/validator，导出`./api`、`./api-schema`。根`.`API不变，配置loader不读catalog；identity及错误沿scope，reader不执行用户代码。
- [ ] F 唯一producer `scripts/sdk/package-api-catalog.mjs`按scope.apiCatalog由IDL/实际SDK输入生成base/fragments；相对根、真实WASM exports/readback、各包API范围及禁止项均沿该合同。
- [ ] G `generator/templates/{ts_sdk,foundation}/package.json.ejs`的files含目录项`docs/api`（非glob）；`scripts/sdk/materialize-package-manifest.mjs`保留并纳入manifest。composition仅自身API，SDK license取配置Apache-2.0。
- [ ] H tests/config/packageApi.test.mjs、tests/sdk/packageApiCatalog.test.mjs及原materialize-package-manifest/network-composition-package/v2PublicOwnerSdkSignature测试，验来源、解析拒绝、identity、WASM exports、pack/metadata；tests/release/repositoryVersionDefaults.test.mjs、buildAllFoundationStages.test.mjs验唯一版本/历史readback。focused不替代D全链。

### productionVersionSource [生产版本约束]
生产build/generate/pack版本仅取openfsn.package.json；参数只可精确匹配，禁override。历史archive/readback/check仅可指定旧版只读核验。

### initialV2BaselineProposal [当前V2基准参考]
状态：四 profile 参考已完成采集、复验与独立审查，正式签发待 required receipts。用户原文：“批准使用该2.8.1基准”；登记时间=2026-11-03T05:28:47Z。批准对象=Source 2.8.1 commit `983fcd983861c774ca83c8b11f7e049f7a085f97`+Decision0001已批366行摘要SHA256 `e17462fc1657117bc418a1f725909345620b938cbc7dd18c56a14c3ff5f7edf7`，仅作首个initial baseline独立参考。原Compiler/Generator机械投影该Source真实DSL/IR/IDL/header并独立复核；新候选actual不作expected。签发须独立采集/readback、逐项语义复核且required门禁全通过；不追认正式release/V1 0.8 add-only，不批准新breaking/cutover，不重批G0/G1/I0。稳定A归档/B基准/C重现见[合同](../../architecture/META-Acceptance.md#currentstabledelivery-185-普通稳定交付验收合同)；原owner实施，正式V2 baseline前禁自动首发。参考原件 temp/ib281-1109/reference。extract-baseline.mjs 的 --readback-initial-reference 可校验已登记的参考；采集与审前复验显式绑定原 Source、Output、候选及 profile。
2.8.3 声明 web/windows/linux，macos 映射按项目启用。公开 `--output-target` 按 web 或 Native 宿主单轨；portable 用于平台无关制品，双轨组合只作独立校验快照。未声明、未准入和宿主无法构建的目标拒绝。Win/Linux 按目标和候选隔离。Linux Native 先产 Botan 供七 API/.so；native-cpp 不代 pack/readback/隔离消费，复用须绑定原 DAG。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| A | 共享配置契约、唯一 schema/reader、focused tests 与公共包隔离消费闭合 | 以门禁完成为准 | schema、零依赖 package-config、字段/扩展负例、pack consumer |
| B | 所有 VERSION 消费者迁移并移除旧来源 | 以读回和测试完成为准 | 精确消费者迁移及版本一致性证据 |
| C | development / candidate / release runRoot 贯通现有产物链 | 以各 profile 完成读回为准 | 生成、打包、物化和目录隔离证据 |
| D | fresh Plan0042 链、新配置负例、多版本隔离和消费验收 | 以完整验收链完成为准 | 本机稳定候选与完整 receipt 集 |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

- 防VERSION漏迁分叉：先列消费者，删除前复查/readback/错配负例。
- 防schema双真源：A批确认package-config唯一owner并同步$schema。
- 防覆盖历史candidate/误删外链：复用现有链，清理前核producer/consumer/link/owner。
- platforms 可能被误解为支持矩阵；验收仍须跑全套受管 profile。
- 版本组合、平台、ABI 和 hash 若手填会漂移；版本组合读现有 receipt，制品事实读生成 manifest。
- 工具包版本若随 OFSL 版本统一 bump 会影响 codegen-kit；工具包各自 semver，OFSL 目标组合单独锁 2.0.0。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/manifest-version-source: 生产命令仅用 SourceRoot 的 `openfsn.package.json` 版本且参数只可匹配；根 `package.json` 仅作 npm 工具，标准 metadata 单向派生; bind=feature/manifest-config-package,feature/version-migration,feature/output-lanes
- policy/package-config-owner: `packages/package-config` 为零依赖唯一 owner，唯一配置 schema 由此包导出; bind=feature/manifest-config-package
- policy/version-before-delete: `VERSION` 全部读者迁移且无生产读取、读回一致后才删除；tooling semver 独立; bind=feature/version-migration
- policy/output-bases: 源、授权输出根、目标/版本/候选及实际目标缓存按 implementationPlan；release 构建只写候选，固定产物禁止覆盖; bind=feature/output-lanes
- policy/reuse-current-chain: 复用 registry/profile/generator/candidate/manifest/receipt；SDK package.json 由生成链发出。工具优先用满足既有版本及可用性门禁的全局实例，否则回退源码所有者的 temp/tools；构建与读回核验相同真实路径、版本、身份摘要。旧 managed-only 位置限制不否决合规全局工具；禁止安装升级、复制/Junction工具树或改系统环境，工具环境仅传构建子进程，隔离消费者剥离该环境。新策略仅绑定新候选，冻结证据不变; bind=feature/manifest-config-package,feature/output-lanes,feature/fresh-acceptance
- policy/extensions-and-platforms: 未知required扩展拒绝，optional保留警告；生产入口遵守implementationPlan平台合同；纯配置/路径读取不受宿主限制；本批增Linux不升格历史Windows/Web证据; bind=feature/manifest-config-package,feature/fresh-acceptance
- policy/artifact-truth: 平台/ABI/hash 以现有 manifest 为准；清理前核对 producer/consumer/link/owner 并保护冻结证据; bind=feature/output-lanes,feature/fresh-acceptance
- policy/plan0042-and-scope: Plan0042 是命名迁移 SSOT；不改写冻结验收；本计划限 OFSL 本机候选，不跨仓或发布; bind=feature/fresh-acceptance
- policy/documentation-only-proof: doc create/update/diagnose/refresh-proof 只证明文档合规，不代表实现或验收; bind=feature/manifest-config-package,feature/version-migration,feature/output-lanes,feature/fresh-acceptance
- policy/api-catalog-contract: `packages/package-config` 独占 API schema/reader（`./api-schema`、`./api`），主配置不隐式加载；catalog 派生 IDL/真实 SDK并拒绝越界及悬空引用；`package.json.files` 含目录项 `docs/api`，最终 manifest 覆盖文件；WASM 核验真实 exports/readback; bind=feature/package-api-catalog
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/package-api-catalog: partial: 已实现跨语言 API catalog schema、显式 loader/validator、OFSL 生成与打包接线，并通过 focused 与 tooling 门禁及独立代码复审；真实多 profile 归档消费和 fresh 全链验收待完成; type=code; files=packages/package-config,scripts/sdk, generator/templates/ts_sdk,generator/templates/foundation; tests=tests/config,tests/sdk,tests/generator
- feature/manifest-config-package: partial: 已实现配置 schema、load/validate/resolve 与 npm metadata 单向同步，配置包定向和隔离消费已通过；完整交付验收待完成; type=code; files=packages/package-config,openfsn.package.json,package.json; tests=tests/config
- feature/version-migration: pending: 迁移 VERSION 消费者并在无生产读取且读回一致后移除旧来源; type=code; files=VERSION,scripts,tests/release,tests/build; tests=tests/release,tests/build
- feature/output-lanes: partial: 将生成、候选、pack 和 materialize 接通至按版本隔离的 runRoot; type=code; files=openfsn.package.json,packages/package-config,scripts/build,scripts/generator,scripts/sdk,scripts/clean; tests=tests/config,tests/sdk
- feature/fresh-acceptance: pending: fresh 同源 Source 跑配置负例、多版本隔离、受管 profile 与 Plan0042 完整 offline consumer 链; type=code; files=docs/_tooling/plan/0042-v2-public-naming-freeze-optimization-plan.md,tests; tests=tests/config,tests/sdk,tests/release

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/initial-v2-reference-2-8-1: pass: 14单元三目标复验 sourceCommit=983fcd983861c774ca83c8b11f7e049f7a085f97 references=crypto:5788b682af938f65ec4993f61271de1dc8e5655572e5562376d9be39d8d34106,filesystem:0386986704f6cad8e5153f8f99b052a621e6a6f9937716fe3c4a419b628d6863,logger:a11da2d88f5a7fadbf2c6da6c910f50a51177edbc87ef3178c23809fb24488b0,ofstd:25dfc6b60fc1dfa5ecb54ca9d5e711f4ce37f12f7040883fb1ecd9d0e97ecd7b; covers=policy/artifact-truth; reviewed=independent:baseline-audit-sol; datetime=2026-11-08T19:11:48Z
- test/all-280-local: pass: 26单元/13profile/25包；CI与隔离消费通过，skip见原件；temp/p64-allmodules-280-20261030/final-closeout.json；限本机; covers=policy/artifact-truth; reviewed=Root; datetime=2026-10-30T10:49:10Z
- test/s19-offline: fail: S19@8126bf13：30pass/第31 ENOTCACHED/4未跑；冻结NO-GO，原件Log13-9。; covers=policy/reuse-current-chain,policy/artifact-truth,policy/plan0042-and-scope; reviewed=Codex-primary; datetime=2026-10-12T23:16:34Z
- test/s18-ofstd-materialize: fail: S18@fbe4ab99原35项27pass、第28项缺docs/api失败、7未跑；冷R3/R4/full CI局部通过，未finalize/四consumer/reader，冻结NO-GO；原件Log13; covers=policy/reuse-current-chain,policy/artifact-truth,policy/plan0042-and-scope; reviewed=Codex-main,independent-readonly-review; datetime=2026-10-12T21:08:29Z
- test/plan0046-main-msvc-environment-reuse: pass: 2.0.0；共享native owner同次完整MSVC环境，Binary16/16、Math14/14，碰撞回归RED→GREEN2/2/skip0；原60s/flags/全部负断言保留。原tooling20stage、生态133/133/skip0，package-config原EPERM skip1；PID41304/OS0。原件temp/p46retry17/main-s17-*及Log13-5；独立review无阻塞。仅main局部通过，新S18与正式门禁待; covers=policy/reuse-current-chain; reviewed=Codex-primary; datetime=2026-10-12T19:33:44Z
- test/plan0046-s17-cold-r3-no-go: blocked: 2.0.0；S17@b59d8456，13前置逐项GREEN但outer最终OS退出未证实。冷R3 PID36568/OS1：Binary normalized1/180081ms，Math0/152336ms，余wave1过；后三stage及余链未跑，预算540000不变。main原Binary实际cmd ETIMEDOUT/OS1。原件temp/p46retry17/s17-r3.*、main-s17-binary-core-baseline-01.*及Log13-5。冻结NO-GO不重放; covers=policy/artifact-truth; reviewed=Codex-primary; datetime=2026-10-12T19:01:52Z
### main-path-fix [main release生成输入路径修复]
- test/plan0046-main-release-generated-input-paths: pass: 产品2.0.0；main最小复用layout与WSL转换；CPP回归真实RED→9/9，新增默认/候选路径回归由ecosystem131/131/skip0覆盖。FS实际coverage85.27/75.86达80/70，FS sanitizer通过；OFSTD原fuzz缺旧dist实际RED→两次相同receipt GREEN，九模块ASAN/UBSAN、TSan、LSan零报告。原ci:tooling 20/20 OS0，PID40448，root UTC 2026-10-12T18:18:15.8397821Z–2026-10-12T18:21:26.5988323Z；package-config原EPERM skip1。空Output前置遗漏的首次CI OS1保留，原Generator14/566后重跑通过。原件temp/p46retry16/main-s16-*、temp/ofsl-s16-path-repair-20261013/main-path-fix-local-observation.json。仅main局部验证；S16冻结NO-GO；正常audit/commit与新S17同源完整链仍待，不发布; covers=policy/artifact-truth,policy/reuse-current-chain,policy/plan0042-and-scope; reviewed=Codex-primary; datetime=2026-10-12T18:21:26Z
### s16-checkpoint [S16 filesystem 路径失败检查点]
- test/plan0046-s16-filesystem-path-no-go: blocked: 产品2.0.0；S16@8b39df17f11035cff939a3802d87c25138682e10 clean，candidate ofsl-v2-97bf404db3511673。冷R3四mode全部executed，376713/540000ms，Native102/WASM102/shared112/public158/skip0；R4六direct构建、SDK14/版本39、模块Native130/WASM114/skip0均通过。cutover通过；原不带--module完整35项实际19pass、第20filesystem release失败、15未跑，OS1，PID31404，root进程UTC17:03:25.459–17:29:04.783Z。full CI自身30/30通过，原3项skip不算实跑；candidate-root Chromium另实测通过；crypto release覆盖率通过。filesystem clang++仍读旧dist/cpp/memory，LSan把Windows绝对generated路径直传WSL g++；原audit含两项blocking。原件temp/p46retry16/s16-build-all.{log,json,launch.json,process.json}、s16-failed-chain-observation.json及Source/temp/run-final-1/reports。S16冻结NO-GO，不重放/capture/finalize/四最终消费者/strict reader。main复用现有layout与WSL转换修复，原FS C++coverage85.27/75.86及ASAN/UBSAN/LSan真实通过；OFSTD原fuzz实际RED em++缺dist/cpp/binary，后续同根因修复由Plan0042主线统一验收。G0/G1、跨平台、formal release-binding与正式发布未闭; covers=policy/artifact-truth,policy/reuse-current-chain,policy/plan0042-and-scope; reviewed=Codex-primary; datetime=2026-10-12T17:47:22Z
### s15-checkpoint [S15 WASM 合同失败检查点]
- test/plan0046-s15-wasm-contract-no-go: blocked: 产品2.0.0；S15@ec8a8348bf4adb5e51d97e9b55cb2756d6513f56 clean，candidate ofsl-v2-1a4b2060840eb71a。冷R3四mode全部executed，466036/540000ms；Native102/WASM102/shared112/public158。R4六direct构建、SDK14/版本39/39通过，MODULES_GREEN 41183/120000ms，Native130/WASM114；receipt skip0，原成功runner不保留逐profile TAP skip行。cutover通过；原完整35项6pass、第7fullCI的test:crypto-wasm 1pass/2fail/skip0，28项未跑，实际OS1；logger UTC15:21:59.564–15:31:36.155Z，build report571109ms、CI失败stage546379ms，PID24036。原件temp/p46retry15/s15-build-all.{log,json,launch.json,process.json}及s15-failed-chain-observation.json，Source/temp/run-final-1/reports/build/build-all-2.0.0.json。旧static guard仍要求逐模块helper；main原定向RED0pass/1fail/skip0捕获同错误，修复只更新tests/crypto/check-crypto-wasm.mjs及对应变异负例，不改batch实现、check/layout/receipt守卫或预算。S15冻结NO-GO，不重放、不capture/finalize/四最终fresh消费者/strict reader；匹配验证与正常commit后取新Source。G0/G1、跨平台、formal release未闭; covers=policy/artifact-truth,policy/reuse-current-chain,policy/plan0042-and-scope; reviewed=Codex-primary; datetime=2026-10-12T15:40:52Z
### generator-batch-local [Generator 精确批量编排局部验收]
- test/plan0046-generator-exact-batch-local: pass: 产品2.0.0，main@bc76dff7后的本批源码；Generator精确--modules及API来源互斥写前拒绝，批量/逐模块raw bytes一致、成功/失败check零改写。Native全生成→全check/WASM严格check均保留，仅33次子进程收敛为3次，不改变选中集合、模板、DSL/IDL/ABI、CMake及540000ms。中央focused62+补充8全部passed/skip0；conformance父CI布局实际RED exit1→同绑定GREEN5/5与无绑定5/5。ci:tooling原20stage实际exit0、自报200.9s、wrapper204105ms；生态128、物化2、新回归23通过，package-config35pass/1原Windows EPERM skip。首轮90s超时124与限并发4诊断83.339s原件保留；五回归按owner入既有Generator checker后metadata40.9s/Generator21.6s，原预算与全部工作量保留。temp/p46retry14/main-generator-build-batch-{focused-02,focused-complement-01,ci-tooling-01,ci-tooling-02}.log/.json；独立只读review无阻塞。仅本机局部验收，S14不重放，S15候选全链/四消费者/reader及G0/G1等待验最终调用形状安全等价修复保留真实CLI/全部断言，完整env79键逐值相等，focused11/11 skip0；audit-03 UTC14:33:56.540Z实际exit0/failures0/warnings18。最终ci-tooling-04 UTC14:34:14.502–14:37:40.471Z exit0/self204.8s/wrapper205969ms，metadata45.2s/Generator20.6s/executable70.4s，全部原90s内；原20stage/FAST17及覆盖保留。audit-02安全形状失败、ci-tooling-03 executable原90s超时124保留，不计通过。安全规则/allowlist/执行路径均未改；仅本机局部通过，候选仍待新S15。; covers=policy/artifact-truth,policy/reuse-current-chain,policy/plan0042-and-scope; reviewed=Codex-primary; datetime=2026-10-12T14:37:40Z
### s14-checkpoint [S14 冷 R3 预算失败检查点]
- test/plan0046-s14-cold-budget-no-go: blocked: 2.0.0；S14@bc76dff7a062121d5bd2d23e168384eb36e0d85d，R1/R2及SDK14通过。冷R3四stage全部executed，时长168068/54551/20847/366408ms，总609928>540000ms，实际exit1；Native102/WASM102/shared112/public158/skip0。logger UTC12:35:22.130–12:45:38.814Z/616684ms；原件temp/p46retry14/s14-r3.log/.json及Source/temp/run-final-1/temp/ofstd/v2-green/ofstd-green-failure.json。launch的LLVM路径仅意图，未实际设置且继承值未保存，新增environment-observation说明；不确认工具绑定。S14冻结NO-GO，不R4/cutover/35项/finalize/四fresh消费者或strict reader，不缓存重放；main独立原bindings拆时定位中; covers=policy/artifact-truth,policy/reuse-current-chain,policy/plan0042-and-scope; reviewed=Codex-primary; datetime=2026-10-12T13:05:00Z
### s13-checkpoint [S13 coverage 失败检查点]
- test/plan0046-s13-coverage-workload-no-go: blocked: 2.0.0；S13@52271bb0，candidate=ofsl-v2-a646fc6333488608。冷R3四mode521228/540000ms、R4、version39与cutover通过；原35项链13pass/第14项crypto release coverage工作负载fail/21未运行。HTTP测试读旧dist/ts；C++对象路径含Windows绝对源路径，均未得覆盖率数值。full CI与candidate Chromium通过不关闭候选；完整身份、skip和原件见docs/root/log/2026/10/12-log.md。未finalize、四fresh消费者或strict reader。S13冻结NO-GO，main定向修复中; covers=policy/artifact-truth,policy/reuse-current-chain,policy/plan0042-and-scope; reviewed=Codex-primary; datetime=2026-10-12T11:41:21.967Z

### s12-s11-checkpoints [S12 与 S11 历史检查点]
- test/plan0046-s12-baseline-layout-no-go: blocked: 2.0.0；S12@b2b2829d，candidate=ofsl-v2-d1dfba930634589c。35项链13pass/第14项crypto release fail/21未运行；baseline误读Source旧dist/wasm。冷R3、R4及full CI通过不关闭候选。完整身份、skip和原件见docs/root/log/2026/10/12-log.md；未finalize、四fresh消费者或strict reader。S12冻结NO-GO; covers=policy/artifact-truth,policy/reuse-current-chain; reviewed=Codex-primary; datetime=2026-10-12T09:53:00Z
- test/plan0046-s11-audit-report-layout-no-go: blocked: 产品版本2.0.0；S11 Source=temp/p46fresh/s11@7555d420eb06d2c1a5993d4d47390a0dead63bc7，candidate=ofsl-v2-34dc4580793ef4ab，Output=Source/temp/run-final-1。cold R3四mode=455406/540000ms（Native102/WASM102/shared112/skip0/public158）；R4六direct build、SDK14、modules Native130/WASM114/skip0、version39/39及precutover/第二次apply通过。release build-all按要求未传--module以执行动态完整35项，UTC04:47:52.060–05:07:20.447Z exit1：13通过/第14项profile:crypto:check:release失败/21未运行；根因仅为scripts/release/build-audit-report.mjs两处assertValidatedBuildReuse调用未传已有layout/outputRoot，日志及build report见temp/p46retry11/s11-build-all-release.log/.json、temp/p46fresh/s11/temp/run-final-1/reports/build/build-all-2.0.0.json。focused真实CLI修复前4例全失败（0pass/4fail），修复后6pass/0fail/0skip；四profile均进入缺Native输入guard，wrong-root与wrong-candidate负例均拒绝；仅验证布局参数传递和拒绝边界，不证明真实产物交付。npm run ci:tooling exit0/175.362s（CI自报174.7s），ecosystem-delivery 117/117含新增6例，package-config 35pass/1skip（Windows EPERM symlink）；完整摘要见temp/p46retry11/main-release-audit-layout-ci-tooling-01.log及同名json。独立review无P0/P1/P2阻塞，未重跑测试。fullCI stage 1052.5s PASS；legacybrowser 0pass/1skip不计通过，独立candidate Chromium实测PASS。未capture/finalize、4个fresh consumers或strict reader，S11仍NO-GO；先本地提交修复，再新Source同版本refreeze并重跑完整链。G0/G1、跨平台、release-binding和正式发布未闭; covers=policy/reuse-current-chain,policy/artifact-truth,policy/plan0042-and-scope,policy/extensions-and-platforms,policy/documentation-only-proof; reviewed=Codex-primary,independent-review; datetime=2026-10-12T05:37:45Z
### s10-checkpoint [S10 历史检查点]
- test/plan0046-s10-pack-reuse-guard-no-go: blocked: 产品版本2.0.0；S10 Source=temp/p46fresh/s10@c21244516e73cba352fd2e617f155164ab1aa1b2，candidate=ofsl-v2-739270987f8e21dd，Output=Source/temp/run-final-1。cold R3四mode均实跑，receipt=436239/540000ms、wrapper=444726ms、Native102/WASM102/skip0；R4六项direct Native/WASM build、SDK14、modules Native130/WASM114/skip0、version focused39/39及precutover/apply通过。release build-all attempt PID40424（2026-10-12T03:06:04.561Z–03:22:48.911Z）exit1：35-stage为8通过/第9项profile:crypto:pack:sdk失败/26未运行；失败守卫提前要求仅后续materialize产生的candidate sdk/modules/crypto，证据temp/p46retry10/s10-build-all-release.log:1567–1587及末尾；首次development wrapper失败原件保留。fullCI stage exit0/986.7s，但legacybrowser TAP=0pass/0fail/1skip且candidate browser未执行，不计browser通过；未finalize、四consumers或原strictreader。main仅局部pack输入守卫修复；首次focused RED exit1/2fail，修复后继承环境两文件RED→GREEN14/14、fail0/skip0，命令node --test tests/build/clean-generated-scope.test.mjs tests/build/pack-reuse-inputs.test.mjs；使用官方Generator与TS compiler，release夹具为新生成TS编译输入复制到候选布局、Native/WASM为stub，不是真实release/native验收；package.json仅登记两测试文件。中央ci:tooling首次RED exit1（111=110pass/1fail/0skip），唯一失败是clean-generated-scope空SDK fixture未显式layout导致继承输出环境outputBaseRoot不一致；fixture补显式layout后由root核实实际CLI拒绝错布局，生产guard未改。最终官方npm run ci:tooling exit0，2026-10-12T03:54:36.248Z–03:56:39.422Z，[OFSL ci] PASSED profile=tooling（122.2s）；独立增量review无P0/P1，生产guard未改。旧RED记录保留。S11仅7 scripts身份替换准备，未建Source/candidate。G0/G1签审、跨平台、formal release-binding与正式发布未闭；S10保持NO-GO; covers=policy/reuse-current-chain,policy/artifact-truth,policy/plan0042-and-scope,policy/extensions-and-platforms,policy/documentation-only-proof; reviewed=Codex-primary; datetime=2026-10-12T03:57:26Z
### current-checkpoint [本轮候选检查点]

- test/plan0046-s9-fullci-no-go: blocked: 产品2.0.0；S9 Source=f102ee1f9b3d34bdc5ca7f08f3cc950502d3ac1d，candidate=ofsl-v2-b3cf39ae0219bc38，Output=temp/p46fresh/s9/temp/run-final-1；冷R3=507835/540000ms（4阶段，Native102/WASM102/skip0）；R4六直接build、SDK14、matrix skip0、version39/39、precutover/apply通过。原35-stage为6通过/CI失败/28未运行；fullCI PID37792，2026-10-12T01:27:47.633Z–01:37:34.856Z，exit1，crypto-wasm测试套件1通过/1失败/0跳过；assertWasmCmakeIntegration旧regex未识别新layout签名/receipt.generatedRoot，证据见temp/p46retry9/s9-build-all.log、s9-build-all.json、s9-build-all-launch.json。S9未finalize、4 consumers、strict reader，保持NO-GO。main只修tests/crypto/check-crypto-wasm.mjs（中文提示和4个拒绝反例）；focused=1/1、run-only=3/3、skip0，见temp/wasm-layout-assertion-fix-rerun/focused-green.log、run-only-green.log；run-only读旧S9输入/main临时consumer，不是新cold/fullCI。main ci:fast exit0/PASSED profile=fast 133.2s，见temp/p46retry9/main-wasm-layout-ci-fast.json及同名.log，不替代S9 fullCI。20项S9 receipt/manifest/tgz前后SHA无差、HEAD/status未变，见temp/wasm-layout-assertion-fix-rerun/s9-output-sha256-before-after.txt。helper s9-14 crypto exit0；s9-15 filesystem compile+pack后materialize exit1（共享development/sdk根跨profile CAS拒覆）；pack写过development/_artifacts；旧logs/receipts/crypto manifest保留，六条build-module jobs已恢复，build-all独立profile deliveryRoot仍待实跑。tests/build/build-active-profiles.test.mjs仅mock spawn/validation、未覆盖真实CAS，是后置P2。check-crypto-wasm-browser固定Source根dist/wasm/crypto，缺文件可skip且未绑定candidate layout；S9未到该stage，后续须报告实跑结果/绑定。修复后新Source完整链、G0/G1、跨平台、正式release仍未闭; covers=policy/reuse-current-chain,policy/artifact-truth,policy/plan0042-and-scope,policy/extensions-and-platforms,policy/documentation-only-proof; reviewed=Codex-primary,independent-review; datetime=2026-10-12T09:59:54+08:00

### history-records [历史验收记录]
- test/plan0046-p005-local-checkpoint: blocked: 产品版本2.0.0，工作树HEAD及原S8 Source=39ef763ad213729867525b93f479bfb6df9af5f8。当前fixture test SHA256=7ca7bfd8248414aff634bbac899136f1c403090a6af96401bb2a1eeb744f4565（15923B）；dev PID17264与release PID34088各1通过/0失败/0跳过，focused六文件PID34380为27通过/0失败/1既有skip，记录见temp/p005-cold-green-dev-final-30958615/process.json、temp/p005-cold-green-release-9a87f912/process.json、temp/p005-focused-58d31145/process.json。process.json未记录runtime SHA，未建立测试文件与进程的密码学绑定。中央ci:fast profile=fast exitCode0、158.7s，argv=scripts/ci/ofsl-ci.mjs --profile fast --mode development --output-root temp/p005-integration-fast-20261012，JSON/log见temp/p46retry8/main-p005-ci-fast-02.json和同名.log；空Output首次失败原记录保留，Compiler26/Generator14 jobs566前置后本次通过。以上仅为脏工作树上的局部本机验证，没有新Source身份；原S8 Source继续NO-GO，full-chain、4 consumers、strict reader及finalize待新Source复跑; covers=policy/reuse-current-chain,policy/artifact-truth,policy/plan0042-and-scope; reviewed=Codex-primary; datetime=2026-10-12T08:16:35+08:00
- test/plan0046-s8-intermediate-checkpoint: blocked: 产品2.0.0，Source=39ef763ad213729867525b93f479bfb6df9af5f8，candidate=ofsl-v2-f728058c5e7ff7ac；precutover/apply通过，冷R3四阶段422716/540000ms，`crypto`、`filesystem`、`logger` 三个 profile 的六次 Native/WASM 构建及 R4-02 通过。原35-stage报告7项（6通过/1失败），其余28未运行；fullCI因MSVC C1083缺candidate generated/cpp/platform/platform_canonical_adapter.cpp失败。P005 focused=26pass/1fail/1skip，两个全新emptyOutput布局各1fail/0skip；runGenerator显式moduleName=platform的隔离probe有80 templates且生成adapter。4 consumers、strict reader、finalize未运行；当前仅本机中间checkpoint，P005 fixture前置待修; covers=policy/reuse-current-chain,policy/artifact-truth,policy/plan0042-and-scope; reviewed=Codex-primary,independent-review,implementation-agent; datetime=2026-10-12T08:00:27+08:00
- test/plan-create-preview: pass: AIAudit 0.1.39 PlanV1 create preview 返回 ok=true、diagnostics=[]、validation.ok=true；仅证明文档模板校验，不是产品验收; covers=policy/documentation-only-proof; reviewed=Codex; datetime=2026-10-10T21:46:27.117Z

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

2.8.3 短槽与单目标组件链已接通。Web/Windows active 开发包及 Linux filesystem 开发包已生成。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按 [Plan0045](0045-plan0042-batched-closure-goal-plan.md) 核对同源证据与正式候选门禁。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

filesystem 的 Web/Windows 隔离候选运行及固定槽安装通过，Linux 开发槽 CMake 消费通过。正式候选、全平台和 release 仍待验收。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.14 | 2026-11-08 | 登记组件交付与隔离消费进度。
- 0.13 | 2026-11-08 | 用户批准统一目录、独立交付及版本锁。
- 0.12 | 2026-11-04 | 2.8.3 Windows收口；本批验后提交/PUSH获授权。
- 0.11 | 2026-11-03 | 2.8.3显式平台选择；声明与交付分离，host输出隔离。
- 0.10 | 2026-11-03 | 普通稳定A/B/C合同及初始基准提案；实现待验。
- 0.9 | 2026-11-03 | 固定suite/support，新R拒覆，冻结待闭。
- 0.8 | 2026-11-03 | 2.8.1；产物只读，OFSC接受非前置。
- 0.7 | 2026-10-30 | 全模块2.8.0本地构建分发，保全旧原件。
- 0.6 | 2026-10-30 | 本地版本交付，保全冻结原件。
- 0.5 | 2026-10-17 | 区分历史与本轮配置/版本/产物证据；保留独立版本及正式验收边界。
- 0.4 | 2026-10-12 | 记录Source f102ee1及candidate ofsl-v2-b3cf39ae0219bc38的本机fullCI真实失败与main断言修复/fast局部验证；S9保持NO-GO，待修复后新Source完整冷链、35-stage、finalize、4 consumers和strict reader；G0/G1、跨平台及正式release仍待闭，产品总版本2.0.0。
- 0.3 | 2026-10-12 | P005 fixture 局部本机检查通过；原 S8 Source=39ef763ad213729867525b93f479bfb6df9af5f8 保持 NO-GO 且不重用，新 Source 全链及 finalize、4 consumers、strict reader、G0/G1、跨平台和正式 release 待完成；产品版本仍为 2.0.0。
- 0.2 | 2026-10-12 | 记录 Source 39ef763 的本机中间checkpoint；35-stage fullCI/P005阻塞，finalize、4 fresh consumers、strict reader、G0/G1、跨平台及正式release未闭合。
- 0.1 | 2026-10-11 | 创建草稿，记录批准字段、版本权威、输出目录和分批验收边界；不代表实现或验收通过。
