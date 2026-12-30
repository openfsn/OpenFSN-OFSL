---
id: ofsl-architecture-meta-governance-release
type: doc.spec
protocol: aiep@1.0
template: SpecV1
status: active
module: docs
version: "1.9"
datetime: "2026-12-21T03:00:00+08:00"
---

# title [META-Governance-Release：RFC、Baseline、Release 与 Audit Report 规范]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

**版本**：V1.4
**地位**：本文档补充 `META-Acceptance.md`，作为治理、发布归档、baseline diff 与审计报告的流程 SSOT。
**适用范围**：RFC、ABI / IDL baseline、release workflow、artifact manifest、`audit_report`。

---

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级文档 |
| `overview` | 本规格的系统介绍、目标读者和地位 |
| `scope` | 本规格涵盖与不涵盖的内容边界 |
| `requirements` | RFC / baseline / release / audit report 的章节速查索引 |
| `principles` | §1–§13 RFC / baseline / release / audit report 完整规范条款 |
| `structuredRules` | 可审计的治理 / 发布 / 报告硬约束 |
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

本文档定义 OFSL 的治理与发布流程规范：RFC 编号与状态机、触发项到 CI 判定的映射、IDL / ABI / WASM baseline 目录与 diff 规则、release artifact manifest 与 audit report 的 schema 字段与阻断项枚举。它补充 `META-Acceptance.md` 的发布门禁，把治理要求落成目录、状态机、schema、source/archive binding 与 CI 判定，不替代代码审查、不降低发布门禁。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`OFSL-Architecture §6` 已定义 RFC 触发条件、`META-Acceptance §15` 已要求 release 包含 `audit_report`、构建产物与回归测试结果，但这些要求分散时缺少可离线审计的落地形态。本规格规定 RFC（编号、front matter、状态机、审批、触发项判定、过期与撤销）、baseline（IDL / ABI / WASM exports 的已发布基线与 diff 规则）、release（workflow 顺序、artifact manifest、checksum / SBOM 最低字段、source/archive binding）与 audit report（JSON schema、阻断项枚举、归档目录），把治理要求落成目录、状态机、schema 与 CI 判定。`gitCommit`/receipt `commit` 的既有 schema 字段统一表示 clean release source `S`；最终 archive `F` 由只读 verifier 绑定，避免报告自引用。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 维护者、发布负责人、RFC 提案人、CI 维护者、AI 协作代理和 Code Review 审查者。建议先读 `OFSL-Architecture.md`（主文档）§6 治理与 `META-Acceptance.md` §15 发布门禁，再用本文判定 RFC 流程、baseline diff、release 归档与审计报告合规性。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文覆盖 RFC 流程、baseline diff、release artifact manifest 与 audit report 的目录、状态机、schema 与 CI 判定。它**不**替代代码审查（RFC accepted 只允许落地，不代表实现已通过），**不**降低 `META-Acceptance §15` 发布门禁（不得跳过 sanitizer / coverage / crosslang），**不**允许用本地环境变量绕过 breaking diff。它依赖 `OFSL-Architecture §6` 的 RFC 触发条件与 `META-Acceptance §15` 的 release 内容要求。详尽的范围与相邻系统接口分界见下文 `scope` 节。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

**本规格涵盖**：

| 范围 | 规则 |
|---|---|
| RFC | 编号、front matter、状态机、审批、过期与撤销 |
| baseline | IDL / ABI / WASM exports 的已发布基线与 diff 规则 |
| release | workflow 顺序、artifact manifest、checksum / SBOM 最低字段 |
| audit report | JSON schema、阻断项枚举、归档目录 |

**不在本规格（非目标）**：

| 非目标 | 说明 |
|---|---|
| 不替代代码审查 | RFC accepted 只允许落地，不代表实现已通过 |
| 不降低发布门禁 | 本文补充 `META-Acceptance §15`，不得跳过 sanitizer / coverage / crosslang |
| 不允许环境变量放行 | release gate 禁止用本地环境变量绕过 breaking diff |

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

本节按功能域索引治理与发布规范条款。章节速查：

| § | 标题 |
|---|------|
| 1 | 背景与目标 |
| 3 | 主链路定位 |
| 4 | 模块 / 层级影响面 |
| 5 | 关键决策 |
| 6 | 接口契约要点（RFC / baseline / artifact manifest / audit report） |
| 7 | 资源模型与生命周期 |
| 8 | 权限与 Zero Trust |
| 9 | 内存 / 编码 / ABI 影响 |
| 10 | 跨语言一致性策略 |
| 11 | 演进策略 |
| 12 | 风险与缓解 |
| 13 | 验收清单 |

上表各条的完整规范条款见 `principles` 节（§1–§13 治理与发布规范）。

## principles [治理与发布细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

本节承载 §1–§13 的主体规范条款与 §6.6–§6.8 核心摘要；`requirements` 节为其章节索引，§6.6 refreeze/2.0.0 归档、§6.7 与 §6.8 的完整展开细则见 [`meta-governance/v2-breaking-and-archive-binding.md`](meta-governance/v2-breaking-and-archive-binding.md)。

### rfcGovernance [1–6.2 背景、主链路、关键决策与 RFC 状态机]

**1. 背景与目标**：`OFSL-Architecture §6` 已定义 RFC 触发条件，`META-Acceptance §15` 已要求 release 包含 `audit_report`、构建产物和回归测试结果。本文把这些要求落成目录、状态机、schema、CI 判定和归档规则。

**3. 主链路定位**：契约变更前判断是否触发 RFC → PR 阶段 CI 检查 RFC 引用/schema/baseline diff → release 阶段生成 artifact manifest 与 audit report → 发布后 baseline 归档为下一版本比较基准。

**4. 模块 / 层级影响面**

| 类型 | 影响面 |
|---|---|
| 新模块 / 新依赖边 | `docs/rfc/**`、`SPEC-Repo §12.6`、SDK package metadata |
| ABI breaking | `cpp/c_api/**`、`baseline/abi/**`；当前以 release baseline add-only diff 为门禁，未物化的 `OFSN_ABI_VERSION` 不作为完成证据 |
| IDL Schema major | `ofsl/schema/**`、`ofsl/idl/**`、Compiler / Generator compatibility |
| release artifact | `output/**`、`reports/release/<version>/**` |

**5. 关键决策**：(1) RFC 使用文件 front matter 以便 CI 离线审计；(2) baseline 按 release 版本分桶避免覆盖；(3) audit report 必须 JSON schema 校验；(4) source/archive 两阶段绑定：`S` 生成真实制品与 gate receipts，`F` 只承载 version-scoped 归档并由只读 verifier 证明拓扑与 clean 状态；(5) 受管报告进入 archive `F` 以便离线复核；(6) archive `F` 禁止重绑生成。

**6.1 RFC 目录与状态机**：目录 `docs/rfc/RFC-0001-short-title.md`，模板 `docs/rfc/templates/rfc-template.md`，4 位递增不复用；front matter 必填 `rfc, title, status, created, owners, approvers, triggers, related_prs`。状态机：`draft -> proposed -> accepted`、`draft -> withdrawn`、`proposed -> rejected|expired`、`accepted -> superseded`（必须指向替代 RFC）；CI 比较必须按小写 canonical 值，仅 `accepted` 可作为批准依据。

**6.2 RFC 触发项到 CI 判定**

| 触发项 | CI 判定 |
|---|---|
| 主线白名单外模块新增 | PR 必须引用 `status: accepted` 且 `triggers` 包含 `new_module` |
| 模块依赖图新增边 / 跨模块 resource / 覆盖率门槛 / IDL Schema major / ABI breaking / 全局错误码 | 分别引用 `module_dependency` / `cross_module_resource` / `coverage_threshold` / `idl_schema_major` / `abi_breaking` / `global_error_code` |
| Runtime / PAL 公共面新增 | 必须引用 `runtime_pal_public_surface`；reserved Foundation 新全局符号还必须闭合 Schema/VerifyIR、Generator、C ABI/WASM baseline add-only 与跨语言运行证据 |

### baselineAndReports [6.3–6.5 Baseline、Artifact Manifest 与 Audit Report]

**6.3 Baseline 目录**

```text
baseline/
  idl/<version>/<module>.json
  abi/<version>/<module>/c_api_symbols.json
  abi/<version>/<module>/wasm_exports.json
  release/<version>/artifact_manifest.json
```

| baseline | 生成来源 | 比较规则 |
|---|---|---|
| IDL | release 时提交的 `ofsl/idl/<module>/<module>.json` | `types.fields`、`services.functions`、`errors.values` 只允许末尾追加 |
| C API symbols | 规范化解析 `cpp/c_api/ofsn_<module>.h` | 符号删除、改签名、改参数顺序均 breaking |
| WASM exports | `dist/wasm/<module>/exports.cmake` 与实际 wasm exports | 缺少 C API / runtime 稳定符号均 fail |
| artifact manifest | release workflow 生成 | checksum / 平台矩阵 / tool versions 必填 |

**6.4 Artifact Manifest**：`reports/release/<version>/artifact_manifest.json` MUST 满足 `ofsl/schema/artifact-manifest.v1.schema.json`，必填 `version`、`gitCommit`（40 位 clean source `S`，不写 `F`）、`toolVersions`、`artifacts[]`（`path`/`kind`/`module`/`platform`/`arch`/`sha256`/`sizeBytes`）、`sbom`（v1 MAY 为空数组）。

**6.5 Audit Report**：`reports/release/<version>/audit_report.json` MUST 满足 `ofsl/schema/audit-report.v1.schema.json`，包含 `status`（`passed`/`failed`）、`blockingItems[]`（任一 `ERROR` 必 fail）、`gates[]`（覆盖 schema/compiler/generator/baseline/native/wasm/crosslang/coverage/sanitizer，receipt `commit` 绑定 `S`）、`baselines`、`artifacts`。阻断项枚举：`SCHEMA_INVALID`、`COMPILER_CHECK_FAILED`、`GENERATOR_CHECK_FAILED`、`ABI_BREAKING_CHANGE`、`IDL_BREAKING_CHANGE`、`RFC_REQUIRED`、`ARTIFACT_MISSING`、`TEST_MATRIX_FAILED`、`COVERAGE_BELOW_THRESHOLD`。

### bindingAndV2Summary [6.6–6.8 Source/Archive 绑定、v2 治理与增量证据摘要]

**6.6 Source/archive binding 与最终归档**

| 对象 | 绑定规则 |
|---|---|
| clean release source `S` | 真实制品、`artifact_manifest.json`、`audit_report.json`、build report 与 required gate receipts 在 `S` 生成验证，既有 `commit` 记录 `S` |
| clean archive `F` | 不同于 `S` 且以 `S` 为祖先的干净 commit；只包含 version-scoped `baseline/{idl,abi,release}/<version>/**`、`reports/release/<version>/**`、`reports/build/build-all-<version>.json`、Plan 及 required 三索引 |
| formal gate | 在 `S` 由原 owner 验证完整 required 覆盖；必须 fresh 项实跑，其余仅按 §6.8 判据记 executed 或 verified reused，不得在 `F` 重生成 |
| final archive verifier | 只读读取 `F` 验证 clean、`S` 祖先关系、白名单 diff、required 路径及 manifest/report/receipt digest 与 schema |

- **§6.6 Refreeze 与 2.0.0 归档摘要**：`reports/release/<version>/source-declaration.json` 为唯一活动 anchor（`version`/`sourceTree`/`sessionId`/`requiredGates`），仅受控 same-version refreeze 校验旧 commit 祖先链与 raw SHA-256 逐字节一致后替换；`gitCommit` 禁写 `F` 防自引用循环。2.0.0 `candidateArchive`、required 六文档字节链与 2026-10-20 签认细则见 [`meta-governance/v2-breaking-and-archive-binding.md`](meta-governance/v2-breaking-and-archive-binding.md#sourcedeclarationrefreeze-66-source-declarationjson-与-same-version-refreeze)。
- **§6.7 v2 accepted breaking 与唯一候选摘要**：RFC-0020 v2.0.0 例外只允许一次 cutover 删除旧 active surface（禁 alias/fallback/shim），C++ 用 `openfsn` namespace、C symbol 由 `publicSubject/publicVerb` 投影、allocator 用 `ofsn_malloc/calloc/realloc/free`、Logger 只对应 `ofsn_log_write`，`CUTOVER_APPLIED` 后仅建一个 clean post-cutover candidate。完整细则见 [`meta-governance/v2-breaking-and-archive-binding.md`](meta-governance/v2-breaking-and-archive-binding.md#v2breakinggovernance-67-v2-accepted-breaking-与唯一候选治理)。
- **§6.8 精准失效、证据复用与新候选绑定摘要**：2026-10-20 正式签认保留 351 项原批准；按真实闭包定位最早失效 owner，原 owner 逐项核对成功 receipt/raw/inputs/env 一致方记 verified reused（executed 与 reused 分列），冷构建/sanitizer/fresh 门禁必实跑，failed candidate 不可变归档。完整规则表见 [`meta-governance/v2-breaking-and-archive-binding.md`](meta-governance/v2-breaking-and-archive-binding.md#incrementalevidencebinding-68-精准失效证据复用与新候选绑定)。

### currentStableGovernance [普通稳定交付与当前 V2 基准]

普通 Source S→archive F 的 sourceArchive、currentV2 baseline 及双 clean Source 重现合同见 [META-Acceptance currentStableDelivery](META-Acceptance.md#currentstabledelivery-185-普通稳定交付验收合同)；沿 §6.6 S/F、required、白名单、doc-op 字节链及拒覆规则增量实施。Plan0046 初始参考仅待裁定提案，未批准不得签发，实现及真实验收 pending，不能生成 FINAL_GREEN。

### governanceBoundaries [7–13 资源、权限、ABI、跨语言、演进与验收清单]

| § | 主题 | 关键约束 |
|---|---|---|
| 7 | 资源模型 | 本文不定义业务 resource；Baseline 与 release artifact 生命周期由 release workflow 管理 |
| 8 | 权限与 Zero Trust | 跨模块权限/context ABI/全局权限错误码须 RFC；审计报告记录 `attributes.requires`；非空 requires 须检查 context RFC 状态 |
| 9 | 内存 / 编码 / ABI | baseline JSON 用 UTF-8 无 BOM canonical 排序；checksum 用十六进制小写 SHA-256；ABI diff 只比 C API / WASM exports |
| 10 | 跨语言一致性 | release `audit_report` MUST 收集 tier-1（C++ Native / TS WASM）摘要；Node/PHP/Java/Python 已退役不计 active exact-set |
| 11 | 演进策略 | RFC 模板变更不影响已 accepted RFC；baseline/audit schema 同 major add-only，breaking 须 tooling major |
| 12 | 风险与缓解 | CI 读取 RFC front matter 不信 PR 文本；baseline 仅由 release workflow 更新；报告缺字段报 `SCHEMA_INVALID` |

**13. 验收清单**：(1) `docs/rfc/templates/rfc-template.md` 字段完整；(2) RFC 状态机由 CI 校验且只认 canonical `accepted`；(3) `baseline/{idl,abi}/**` 按版本分桶；(4) `artifact_manifest.json` 与 `audit_report.json` 过 schema 校验；(5) release gate 阻断项枚举与本文一致。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### rfc-baseline-rules [RFC 与 baseline 约束]

- policy/rfc-frontmatter-statemachine: RFC 必须置于 `docs/rfc/RFC-<4位递增>-short-title.md`、编号发布后不复用、front matter 字段完整，canonical status 只用小写且按 draft→proposed→accepted 等状态机迁移，protected change 只能引用 `accepted`; bind=feature/rfc-process
- policy/rfc-trigger-ci-mapping: 每个 RFC 触发项的 PR 必须引用对应 `status: accepted` 且 `triggers` 匹配的 RFC；reserved Foundation 新全局符号还须闭合 Schema/VerifyIR、Generator、ABI/WASM baseline 与跨语言运行证据，CI 读取 front matter 而非信任 PR 文本; bind=feature/rfc-process,feature/risk-mitigation
- policy/baseline-versioned-buckets: IDL / ABI / WASM exports baseline 必须按 release 版本分桶归档于 `baseline/`，IDL 与 ABI diff 只允许末尾 add-only（删除 / 改签名 / 改顺序 / 缺符号均 breaking），baseline 仅由 release workflow 生成、普通 PR 改 baseline 须标记高风险; bind=feature/baseline-diff
- policy/unreleased-baseline-reset: 仅当 owner 明确确认目标版本从未发布、Accepted RFC 记录旧 SHA-256 且受管脚本显式校验 reset token 时，允许一次性重建该 bucket；重建后立即恢复不可覆盖，已发布 bucket 永久不可重置; bind=feature/baseline-diff

### release-audit-rules [release 与审计治理约束]

- policy/artifact-manifest-schema: `reports/release/<version>/artifact_manifest.json` 必须满足 `artifact-manifest.v1.schema.json`，含 `version/gitCommit/toolVersions/artifacts[]/sbom` 必填字段；`gitCommit` 是 clean source `S`，checksum 用十六进制小写 SHA-256; bind=feature/release-artifact
- policy/audit-report-schema-blocking: `reports/release/<version>/audit_report.json` 必须满足 `audit-report.v1.schema.json`，`gates[]` 至少覆盖 schema/compiler/generator/baseline/native/wasm/crosslang/coverage/sanitizer，且每个 receipt 的既有 `commit` 必须为同一 clean source `S`；任一 `severity: ERROR` 阻断项 release MUST fail，阻断项 code 枚举须与本文一致; bind=feature/audit-report
- policy/release-gate-no-bypass: release gate 只在 clean source `S` 运行，禁止用本地环境变量绕过 breaking diff、在 archive `F` 重生成报告或降低 `META-Acceptance §15` 门禁（不得跳过 sanitizer / coverage / crosslang），RFC accepted 不代表实现已通过代码审查; bind=feature/release-gate
- policy/release-source-archive-binding: `artifact_manifest.gitCommit` 与每个 audit gate receipt 的既有 `commit` 字段 MUST 记录 clean source `S`；clean archive `F` MUST 与 `S` 不同、以 `S` 为祖先、仅包含版本归档/报告/build report/Plan 及 required 索引 `docs/development/README.md`、`docs/root/log/0000-index-log.md`、`docs/root/progress/0000-index-progress.md`，且 final verifier 必须只读复核 `F` 的 clean 状态、白名单 diff 和 digest; bind=feature/release-artifact,feature/audit-report,feature/release-gate
- policy/release-binding-no-self-reference: 不得令 `gitCommit`/receipt `commit` 等于包含自身报告的 `F`，不得把未跟踪报告当作治理证据；提交后重绑必须回到新 `S`，禁止通过循环提交伪造 final binding; bind=feature/release-artifact,feature/release-gate

### v2-governance-rules [权限、演进与 v2 唯一候选治理约束]

- policy/crosslang-tier1-collected: release audit_report 必须收集active tier-1（C++ Native / TS WASM）完整跨语言摘要；RFC-0029/Plan0041退役Node/PHP/Java/Python，不恢复target/alias/fallback，历史证明只读; bind=feature/audit-report
- policy/permission-change-rfc: 跨模块权限 / context ABI / 全局权限错误码变更须 RFC，审计报告须记录 `attributes.requires` 静态门禁结果，release gate 对含非空 requires 的 storage/network/platform 须检查 context RFC 状态; bind=feature/permission-governance
- policy/schema-evolution-add-only: baseline schema 与 audit report schema 同 major 内只允许 add-only，breaking 需 release tooling major，release reader 必须同 major forward-compatible; bind=feature/evolution-policy
- policy/v2-breaking-rfc-exception: v1 baseline/IDL/C ABI/WASM exports 只允许 add-only；v2 accepted RFC-0020 仅在一次 cutover 中允许删除旧 active surface，且禁止 alias/fallback/shim/旧新双真源; bind=feature/v2-breaking-governance,feature/rfc-process,feature/baseline-diff
- policy/v2-allocator-quartet: v2 active Runtime allocator 只允许 `ofsn_malloc/calloc/realloc/free`，`ofsn_alloc` 必须删除且不得以 alias、fallback 或 public allocator 暴露; bind=feature/v2-breaking-governance
- policy/v2-public-projection: v2 C++ 使用 `openfsn` canonical namespace，C symbol 只由 `publicSubject/publicVerb` 机械投影，subject-only 仅限 accepted one-shot; bind=feature/v2-breaking-governance
- policy/v2-frozen-targets: Node/PHP/Java/Python frozen assets 与历史证明必须保留且不进入默认 v2 pipeline; bind=feature/v2-breaking-governance
- policy/v2-single-post-cutover-candidate: `CUTOVER_APPLIED` 后所有full/profile/package/release gate MUST在一个clean post-cutover candidate上验证完整覆盖，按incrementalEvidenceBinding分别记executed与verified reused，fresh及当前身份绑定必须实跑，输入变化创建新candidate，禁止修改旧receipt、重复计数或在archive `F`重绑; bind=feature/v2-breaking-governance,feature/release-gate,feature/release-artifact
- policy/v2-logger-two-layer: portable `Logger.write(LogRecord)` 只对应 `ofsn_log_write`，Runtime `ofsn_log_set_sink/ofsn_log_emit` 保持独立 native_runtime_abi，禁止第二 sink registry/API; bind=feature/v2-breaking-governance,feature/permission-governance

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc-process: done: RFC 目录、编号、front matter、状态机与 CI 触发映射; type=doc; files=docs/architecture/META-Governance-Release.md; tests=docs/architecture/META-Governance-Release.md
- feature/baseline-diff: done: IDL/ABI/WASM baseline 分桶与 add-only; type=doc; files=docs/architecture/META-Governance-Release.md; tests=docs/architecture/META-Governance-Release.md
- feature/release-artifact: done: artifact manifest schema、必填字段、checksum/SBOM; type=doc; files=docs/architecture/META-Governance-Release.md; tests=docs/architecture/META-Governance-Release.md
- feature/audit-report: done: audit report schema、gates、阻断项与 tier-1 摘要; type=doc; files=docs/architecture/META-Governance-Release.md; tests=docs/architecture/META-Governance-Release.md
- feature/release-gate: done: release gate 不可绕过且 RFC accepted 不等于验收; type=doc; files=docs/architecture/META-Governance-Release.md; tests=docs/architecture/META-Governance-Release.md
- feature/permission-governance: done: 权限/context/全局错误码的 RFC 与 requires 审计; type=doc; files=docs/architecture/META-Governance-Release.md; tests=docs/architecture/META-Governance-Release.md
- feature/evolution-policy: done: RFC、baseline、audit schema 同 major add-only/forward-compatible; type=doc; files=docs/architecture/META-Governance-Release.md; tests=docs/architecture/META-Governance-Release.md
- feature/risk-mitigation: done: RFC、baseline、报告完整性风险缓解; type=doc; files=docs/architecture/META-Governance-Release.md; tests=docs/architecture/META-Governance-Release.md
- feature/v2-breaking-governance: partial: Batch0 accepted breaking、allocator/projection、frozen target、唯一 candidate 已同步；GREEN/release receipts pending; type=doc; files=docs/architecture/META-Governance-Release.md,docs/rfc/RFC-0020-ofsl-v2-layered-public-surface-breaking-upgrade.md,docs/_tooling/plan/0038-ofsl-v2-final-candidate-acceptance-plan.md; tests=docs/root/spec/0002-ofsl-v2-migration-manifest-and-candidate-protocol.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/unreleased-baseline-reset-governance: pass: RFC-0011 记录 owner 未发布确认与旧 SHA-256，受管脚本只接受精确 reset token，重建后默认覆盖再次失败；本例外不适用于任何已发布 bucket; covers=policy/baseline-versioned-buckets,policy/unreleased-baseline-reset; reviewed=Codex-main; datetime=2026-07-19T10:24:00+08:00
- test/meta-governance-release-specv1-migration: pass: AIAudit 黑盒审计返回 `aiaudit.template-binding.ok`，本文 `SpecV1` 模板绑定通过；RFC / baseline / artifact / audit report / release gate / 权限治理 / 演进策略全部 policy 已绑定本文件 feature，P/F/T 交叉引用自洽; covers=policy/rfc-frontmatter-statemachine,policy/rfc-trigger-ci-mapping,policy/baseline-versioned-buckets,policy/artifact-manifest-schema,policy/audit-report-schema-blocking,policy/release-gate-no-bypass,policy/crosslang-tier1-collected,policy/permission-change-rfc,policy/schema-evolution-add-only; reviewed=Claude; datetime=2026-06-04T00:00:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

active；2026-10-20维护者已正式签认既有G0/G1、I0及META§6.6补充合同，351项原批准不重审。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持原合同、S/archive F与真实gate证据同源；本轮签认沿Decision0001记录，不更改S48/F历史文档或原receipt。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

本次正式签认不替代metadata原90000ms门禁；B5最新技术结果以Plan0042/0045/0046 currentStatus为准。351行原批准继续有效，S48/F原件保持；跨平台/OFSC外部验收及release不属于本次签认结论。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.9 | 2026-12-21 | 纯结构预拆：将 §6.6 refreeze/2.0.0 归档、§6.7 与 §6.8 展开细则无损迁入 `meta-governance/v2-breaking-and-archive-binding.md`，拆分 `principles`/`structuredRules` 子节消除超长预警，既有约束与 2026-10-20 签认边界零变更。
- 1.8 | 2026-10-17 | I0合同补充：以真实闭包和完整成功输入核验区分executed/verified reused；保留fresh、预算、strict reader、旧原件及正式权责门禁，其他三份合同标题阻塞、实施与独立审查待闭。
- 1.8 | 2026-08-29 | 同步v2唯一候选`FINAL_GREEN`本地证据，并显式保留历史failed manifest、正式archive `F`与外向release未闭合边界。
- 1.7 | 2026-08-23 | 激活 Batch0 v2 Governance SSOT：同步 v1 add-only/v2 accepted breaking 例外、allocator quartet 无 alias、`openfsn`/subject+verb projection、frozen targets 与 single clean post-cutover candidate；实现与 receipts 仍 pending。
- 1.6 | 2026-08-22 | 固定 clean source `S` 与 clean archive `F` 的两阶段 release binding；既有 `gitCommit`/receipt `commit` 保持 schema 字段但只表示 `S`，`F` 只读复核归档拓扑，拒绝自引用、未跟踪报告和反复重绑。
- 1.5 | 2026-08-13 | 固定 RFC canonical 小写状态，并将 reserved Foundation 新全局符号纳入 RFC、Schema/Generator、baseline 与跨语言闭合门禁。
- 1.4 | 2026-07-19 | 固定未发布版本一次性 baseline reset 的受管例外与已发布 bucket 永久不可变边界。
- 1.3 | 2026-07-19 | 按 live checkout 将 ABI breaking 证据明确为 `baseline/abi/**` add-only diff；尚未物化的 `OFSN_ABI_VERSION` 不再被写成现行完成证据。
- 1.2 | 2026-06-21 | 迁移至当前 `SpecV1` 模板：`type` 改 `doc.spec`、补 `parent` 节、`overview` 补 purpose / background / targetAudience / scopeBoundary 四子节、`requirements` 收薄为章节速查并将条款移入新增 `principles` 节、`structuredRules` 超长正文拆子节、`currentStatus` 补 stage / currentGoal / progressSummary 三子节、产物路径 `generated/` → `dist/`；治理语义不变。
- 1.1 | 2026-06-04 | 从 `UniversalV1` 升级为 `SpecV1` 强模板，补齐 feature / policy / test 三元追踪，正文治理语义不变。
- 1.0 | 2026-06-03 | 迁移为 AIAudit `UniversalV1` 可审计文档外壳，保留原正文语义。
