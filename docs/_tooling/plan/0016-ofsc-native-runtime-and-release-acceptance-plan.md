---
id: ofsl-tooling-ofsc-native-runtime-and-release-acceptance-plan
type: doc.plan
protocol: aiep@1.0
template: PlanV1
status: active
module: _tooling
version: "1.2"
datetime: "2026-07-19T06:19:16+08:00"
---

# title [OFSC Native Runtime 与 3.0 交付验收子方案]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本文件是 OFSL 侧的 OFSC Native runtime / release contract mirror；真实实现、代码 feature 与测试状态只由 `OpenFSN-OFSC/docs/plan/0003-business-native-compilation-plan.md` 管理。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 总方案入口 |
| `overview` | runtime 的目的、背景、读者和边界 |
| `scope` | runtime、fallback、交付和验收边界 |
| `architecture` | Native / fallback 分层 |
| `versionPlan` | 四版本 runtime 与 release 能力 |
| `dependencies` | runtime、fallback 和 release 的前置条件 |
| `implementationPlan` | runtime、打包和矩阵实施步骤 |
| `timeline` | 里程碑 |
| `acceptance` | 3.0 完成定义 |
| `structuredRules` | 安全、性能和交付约束 |
| `currentStatus` | 当前状态 |
| `risks` | 风险与缓解 |
| `featureList` | 可追踪交付物 |
| `acceptanceRecords` | 当前验收记录 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[0012-ofsc-business-native-compilation-plan.md](0012-ofsc-business-native-compilation-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

固定 Native runtime、两类必需 manifest 与一类条件性 fallback manifest、fallback Decision 前置、资源权限和 release acceptance 的跨仓合同，确保 3.0 的“全部完成”有机器可读且可复现的实证。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

MVP 和 1.0 应优先走无 Node 的 Native 路径；只有经 2.0/3.0 安全和兼容性验收后，才允许对声明范围内的动态标准 JS 能力提供隔离 fallback。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSC runtime、C++ backend、打包发布、安全测试和跨平台 consumer 维护者，以及 OFSL consumer kit、manifest 和 Native 资产维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文只覆盖业务 Native runtime、fallback 决策边界和交付验收；Node 仅允许作为编译期工具宿主，运行产物不引入 Node、浏览器、UI 或未声明的宿主权限。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 覆盖 | 不覆盖 |
|---|---|
| OFSC C++ runtime、动态值、Promise/async 支持、Native artifact manifest、性能、安全、库打包、离线安装、平台矩阵；fallback 仅保留受管决策槽 | Node runtime/API、浏览器 API、UI、Host installer UI、未登记外部服务；未接受 DecisionV1 / threat model 的 JS fallback 实现 |

## architecture [架构边界]
> 要求：说明 Native runtime、fallback、能力桥和交付层的依赖方向。

```text
Native business module
  -> C++ runtime helper
  -> OFSL C API

Dynamic business module
  -> explicit JS fallback runtime
  -> restricted capability bridge
  -> OFSL C API
```

OFSC 以 Native route 为主要交付目标，但实际路由必须按宿主、能力和 manifest 选择，不设全局默认。fallback 当前为 blocked：只有 JS engine/许可证/供应链、host profile、导入表、权限、资源预算、逃逸面和关闭条件的 DecisionV1 与 threat model 被接受后，才可按模块显式实现、单独计量和验收；它不得接触未授权文件、网络、进程、密钥、`ofsn_context_t` 或 OFSL 内部句柄。

| Manifest | Owner / 路径 | 允许内容 | 禁止混入 |
|---|---|---|---|
| OFSL consumer manifest | OFSL `dist/sdk/consumer/**` | capability、route、OFSL package / Native asset、sha256 | OFSC Business IR、业务 library、fallback 权限 |
| OFSC Native artifact manifest | OFSC `dist/native/ofsc-native-artifact-manifest.v1.json` | Business IR/schema 版本、generated headers/libs、target/toolchain、OFSL manifest 引用、sha256 | OFSL registry 真源、fallback 权限 |
| OFSC fallback capability manifest（条件性） | OFSC `dist/fallback/ofsc-fallback-capability-manifest.v1.json` | 仅在 DecisionV1 / threat model 接受且至少一个模块 lane 显式启用后生成；包含 Decision id、engine、模块 opt-in、host profile、权限和资源预算 | OFSL context / handle、隐式启用；Decision 未接受或 fallback 未启用时不得生成可发布 manifest，且其缺席不阻塞 required Native 3.0 |

## versionPlan [版本方案]
> 要求：列出版本阶段、能力范围和升级门槛。

| 版本 | runtime / release 交付 |
|---|---|
| MVP | 无 JS runtime；基础对象、数组、字符串、JSON 和 TypedArray helper；Windows/Linux smoke |
| 1.0 | Native library、CMake、manifest、asset hash、fresh install/offline smoke、基础安全扫描 |
| 2.0 | Promise/async、复杂标准库；fallback 仅在 DecisionV1 / threat model 接受后可选，否则保持 blocked |
| 3.0 | machine-readable ECMAScript 业务矩阵、固定 required Native lanes、性能/安全/ABI/reproducible release gate 全部通过 |

## dependencies [依赖]
> 要求：列出本方案依赖的外部系统、团队或前置条件。

1. OFSC plan 0003 已冻结 Native Profile、Business IR、C++ backend 和同工具链私有 generated API。
2. 0015 的 P13/P14、two-phase、allocator、handle 与 context 合同已具备真实 consumer 测试。
3. 0008 的 OFSL consumer manifest / asset hash 是只读输入；OFSC 业务产物使用独立 manifest。
4. fallback 依赖单独 DecisionV1 与 threat model；未接受时 `feature/ofsc-js-fallback-decision` 必须 blocked。

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] 将 OFSL 侧 runtime / release 合同镜像路由到 OFSC plan 0003。
- [ ] 由 OFSC plan 0003 明确 C++ runtime 的对象、数组、字符串、JSON、Map/Set、TypedArray 所有权和异常模型。
- [ ] 由 OFSC plan 0003 生成 `contracts/business-native/release-matrix.v1.json`、`contracts/business-native/performance-budget.v1.json` 与 OFSC Native artifact manifest。
- [ ] 复用 OFSL `consumer-kit` 解析 OFSL manifest / asset hash / route，但不得把 OFSC 业务产物写入 OFSL `dist/sdk/consumer/**`。
- [ ] 对所有 required Native lanes 建立真实构建和同工具链 C++ consumer；任一 lane blocked 时禁止 3.0 done。
- [ ] fallback 继续 blocked，直到 DecisionV1 与 threat model 接受；接受后才能实现独立 manifest、sandbox、资源预算和诊断。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| MVP | 无 JS runtime 的 Native smoke | 后续批次 | 基础 C++ helper、Windows/Linux consumer |
| 1.0 | Native SDK 可交付 | 后续批次 | pack、manifest、hash、fresh/offline smoke |
| 2.0 | fallback 决策可审计 | 后续批次 | DecisionV1、threat model；未接受则 blocked，接受后才有 sandbox、资源预算、runtime matrix |
| 3.0 | 全量 release closure | 后续批次 | 平台、语言、性能、安全、reproducible gate |

## acceptance [验收]

### releaseGate [3.0 必须全部满足]
> 要求：列出 3.0 完成必须同时满足的全部门禁，并为每项指定可复核证据。

| 门禁 | 证据要求 |
|---|---|
| 语言 | 声明范围内 ECMAScript 语法、类型和模块矩阵通过 |
| 标准库 | 声明范围内标准库向量通过；缺失能力必须有明确状态 |
| 宿主边界 | Node、Browser、UI import 扫描为零 |
| Native | 各平台库可被独立 C++ consumer 调用 |
| fallback | 仅当 2.0+ DecisionV1 / threat model 接受并启用 fallback 时，模块才可显式声明、生成 fallback manifest、隔离、资源受限且可审计；未启用时状态保持 blocked、不生成可发布 fallback manifest、不进入 required Native pass 统计，也不阻塞 required Native 3.0 |
| OFSL | 只经正式 C API、NPM exports、manifest 和 asset hash 消费 |
| 安全 | 无动态未授权能力、无敏感数据泄漏、静态分析和 fuzz 达标 |
| 性能 | Native 业务路径达到版本化预算，fallback 单独记录性能 |
| 交付 | pack、fresh install、offline smoke、reproducible manifest 通过 |
| 文档 | 总方案、子方案、progress、log、acceptance record 同步 |

### requiredNativeBaseline [Required Native 基线]

| Lane | 要求 |
|---|---|
| `windows-x86_64-msvc` | required |
| `linux-x86_64-gnu` | required |
| `linux-aarch64-gnu` | required |
| `macos-x86_64-appleclang` | required |
| `macos-arm64-appleclang` | required |
| `android-arm64-v8a-ndk` | required |
| `ios-arm64-xcode` | required |
| `wasm32-wasi` | optional；只有独立 host-profile、导入表和权限 ADR 接受后才能声明支持；Browser WASM 不计入 OFSC 3.0 |

每个 lane 的 compiler、stdlib、SDK 和 toolchain 精确版本必须写入 `release-matrix.v1.json` 与 release manifest 并锁定；required lane 任何 `blocked` 都禁止 3.0 `done`。

### quantitativeGates [量化门禁]

1. required matrix cells 通过率必须为 100%，forbidden imports 必须为 0。
2. ASan/UBSan findings 必须为 0，fuzz crash / UB 必须为 0；每个 parser、IR verifier、backend input fuzz target 的 release run 不少于 60 分钟。
3. 同 commit、lock 与 toolchain 的两次 clean build，其规范化 manifest 和产物 SHA-256 必须一致。
4. 性能 absolute ceiling 与相对回归预算必须最迟在 1.0 基线验收时写入 `performance-budget.v1.json` 并冻结；缺字段、未冻结或超预算时 3.0 必须 blocked。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/fallback-decision-first: JS fallback 的 DecisionV1 与 threat model 未接受前必须 blocked，不得生成可发布 fallback manifest 或实现; bind=feature/ofsc-js-fallback-decision,feature/ofsc-runtime-release-contract-mirror
- policy/fallback-sandboxed: Decision 接受后的 fallback 仍不得获得未声明的文件、网络、进程、密钥、`ofsn_context_t` 和 OFSL 内部句柄权限; bind=feature/ofsc-js-fallback-decision,feature/ofsc-runtime-release-contract-mirror
- policy/manifest-ownership-separated: OFSL consumer manifest 与 OFSC Native artifact manifest 是必需且必须分离的产物；OFSC fallback capability manifest 仅在 Decision 接受且 lane 启用时生成，生成后必须分离并单向引用，未生成不阻塞 required Native 3.0; bind=feature/ofsc-runtime-release-contract-mirror
- policy/platform-matrix-honest: required lane 缺工具链或平台环境必须标记 `toolchain-blocked`，不得改写成 pass；Browser pass 不属于 OFSC 3.0 证据; bind=feature/ofsc-runtime-release-contract-mirror
- policy/no-node-browser-delivery: Node 只允许作为编译期工具宿主；运行产物和业务依赖不得包含 Node / Browser API; bind=feature/ofsc-runtime-release-contract-mirror
- policy/release-evidence-required: 3.0 完成必须满足 required matrix 100%、量化安全/repro gate、冻结性能预算、Native consumer、pack、offline 和 audit 证据; bind=feature/ofsc-runtime-release-contract-mirror

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

OFSL 合同镜像已成文；OFSC Native runtime、machine-readable matrix、required lanes 和全版本 acceptance 仍由 plan 0003 标记 pending；fallback Decision / threat model 未接受，状态为 blocked，fallback manifest 不生成且不阻塞 required Native 3.0。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持本文与 OFSC plan 0003 同步；先建立无 JS runtime 的 MVP smoke 和 1.0 性能预算，再通过独立 DecisionV1 决定 2.0 是否允许 fallback。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

OFSL consumer kit、Native 资产、consumer manifest 和离线交付基础已存在；本轮仅修正文档中的条件性 fallback manifest 与 required Native 3.0 统计边界，OFSC Native runtime、Native artifact manifest、required platform matrix 和 release gate 尚未实现，fallback 仍 blocked。

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 影响 | 缓解 |
|---|---|---|
| fallback 获取未声明能力 | 安全边界失效 | capability manifest、sandbox 和 deny-by-default |
| 平台缺工具链被误报通过 | release 结论失真 | 记录 `toolchain-blocked`，不替代真实证据 |
| 只测生成文件不测安装 | 外部消费者失败 | pack、fresh install、offline smoke 前置 |

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/ofsc-runtime-release-contract-mirror: done: runtime、两类必需 manifest、一类条件性 fallback manifest、required lanes、量化 gate 和 OFSC plan 0003 路由的合同镜像已成文；不代表实现完成; type=doc; files=docs/_tooling/plan/0016-ofsc-native-runtime-and-release-acceptance-plan.md; tests=docs/_tooling/plan/0016-ofsc-native-runtime-and-release-acceptance-plan.md
- feature/ofsc-js-fallback-decision: blocked: DecisionV1 与 threat model 未接受，禁止实现或发布 JS fallback; type=doc; files=docs/_tooling/plan/0016-ofsc-native-runtime-and-release-acceptance-plan.md; tests=docs/_tooling/plan/0016-ofsc-native-runtime-and-release-acceptance-plan.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/fallback-manifest-required-native-boundary-doc: pass: 定向文档断言与 git diff check 通过，确认两类 manifest 必需、fallback manifest 条件生成且未启用不阻塞 required Native 3.0；未运行或宣称 runtime、matrix 或 release 测试通过; covers=policy/fallback-decision-first,policy/manifest-ownership-separated,policy/platform-matrix-honest,policy/release-evidence-required; reviewed=Codex-subagent; datetime=2026-07-19T06:21:26+08:00
- test/ofsc-runtime-release-contract-audit-correction: pass: 已完成三类 manifest、fallback Decision 前置、required lanes 与量化 gate 的文档审计修正；未运行或宣称 runtime / release 测试通过; covers=policy/fallback-decision-first,policy/manifest-ownership-separated,policy/platform-matrix-honest,policy/release-evidence-required; reviewed=Codex; datetime=2026-07-18T15:48:09+08:00
- test/ofsc-runtime-release-plan-created: pass: runtime / fallback / release 子方案已创建并通过定向 AIAudit；runtime、sandbox、平台矩阵和 release gate 仍待实现; covers=policy/fallback-decision-first,policy/release-evidence-required; reviewed=Codex; datetime=2026-07-18T00:00:00+08:00

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.2 | 2026-07-19 | 明确 OFSL consumer / OFSC Native artifact manifest 为必需产物，fallback manifest 仅在 Decision 接受且 lane 启用时生成；未启用 fallback 不阻塞 required Native 3.0。
- 1.1 | 2026-07-18 | 审计修正：改为 OFSC contract mirror，分离三类 manifest，固定 required Native baseline、量化 gate 和 fallback Decision / threat model 前置。
- 1.0 | 2026-07-18 | 创建 OFSC Native runtime 与 3.0 交付验收子方案。
