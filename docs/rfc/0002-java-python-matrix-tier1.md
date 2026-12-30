---
id: ofsl-rfc-0002-java-python-matrix-tier1
type: doc.decision
protocol: aiep@1.0
template: DecisionV1
status: approved
module: docs
version: "1.1"
datetime: "2026-06-28T00:30:00+08:00"
---
# title [RFC 0002：Java / Python 矩阵 tier-1 升格]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

本 RFC 提议将 `crypto` 模块矩阵中的 Java JNI / Python ctypes adapter 从 tier-2 升格为 tier-1，使缺失工具链或 adapter 加载失败时阻塞矩阵而非静默 skip；**不**在本 RFC 内扩展 `META-Acceptance` §17.1 发布 tier-1 路径集合。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级治理文档 |
| `overview` | 目的、背景、读者与范围 |
| `decision` | tier 升格结论与边界 |
| `alternatives` | 备选方案比较 |
| `consequences` | 影响评估 |
| `structuredRules` | policy 约束 |
| `currentStatus` | 当前阶段 |
| `versionHistory` | 版本记录 |
| `featureList` | feature 清单 |
| `acceptanceRecords` | 验收记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[../architecture/META-Governance-Release.md](../architecture/META-Governance-Release.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

落实 [RFC 0001](0001-sdk-target-registry-h4-p7.md) `policy/rfc0001-tier2-default`：Java / Python 自 tier-2 升为 **矩阵 tier-1** 须单独 RFC 并留审计证据；本 RFC 锁定升格范围、门禁语义与实现清单，避免与发布 tier 矩阵混谈。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

| 事实 | 说明 |
|---|---|
| T3 / T4 已落地 | Java JNI / Python ctypes 模板、adapter、`sdk-targets.json` 登记完成 |
| 当前矩阵 tier | `modules.json`：`tier1` = wasm/node/cpp；`tier2` = php/java/python |
| tier-2 语义 | `matrix-runner` 对 tier-2 adapter：非断言失败可 `[tier-2 skip]` 警告后通过 |
| 本地证据 | Windows dev：`test:matrix -- crypto --adapter=java|python --suite=smoke` 各 15/15（T3/T4 验收） |
| RFC 0001 | Java/Python **默认** tier-2；升 tier-1 **须 RFC** |
| T6 完成 | 注册表 / build / manifest 同步已闭合；升格为独立治理项 |

**tier 概念分层（MUST 区分）**：

| 名称 | SSOT | 本 RFC |
|---|---|---|
| **矩阵 tier** | `modules.json` `matrix.tier1/2` + `sdk-targets.matrixTierDefault` | **覆盖** |
| **发布 tier** | `META-Acceptance.md` §15 / §17.1（C++ / TS WASM / Node 为 release tier-1） | **不覆盖** |

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、矩阵测试 / CI 维护者与 AI 协作代理；读者应获得升格结论、平台边界、批准后须改哪些注册表字段，以及哪些宣称仍禁止。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

| 覆盖 | 不覆盖 |
|---|---|
| `crypto` 模块 `matrix.tier1/2` 调整 | C++ Core 算法语义 |
| `sdk-targets.json` `matrixTierDefault` 对 java/python | DSL / IR / IDL / C API 变更 |
| `matrix.manifest.json` 同步（`sync:matrix-manifest`） | `META-Acceptance` §17.1 发布 tier-1 路径扩列 |
| 可选：`ci:full` 纳入 `test:matrix:crypto` | JNI 全平台 release 矩阵（另 RFC） |
| 文档：执行卡 / 矩阵框架 / Java·Python 专册 tier 表述 | macOS / 多架构 CI 预置 |

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

**结论（已批准 Scope A）**：`crypto` 矩阵 tier-1 升格——`java`、`python` 已从 `matrix.tier2` 移至 `tier1`；`sdk-targets` 两 target 的 `matrixTierDefault: 1`；**不**修改 `META-Acceptance` 发布 tier-1 三元组（C++ / TS / Node）。

**Scope A 批准后须执行的注册表变更**：

| 文件 | 变更 |
|---|---|
| `ofsl/registry/modules.json` | `tier1`: 追加 `java`、`python`；`tier2`: 移除二者（`php` 仍为 tier-2） |
| `ofsl/registry/sdk-targets.json` | `java` / `python` 的 `matrixTierDefault`: `2` → `1` |
| `tests/modules/crypto/matrix.manifest.json` | 与 `modules.json` matrix 段一致（`npm run sync:matrix-manifest -- crypto`） |

**门禁语义变更**：

- tier-1 adapter 加载失败、子进程驱动异常、JDK/Python 缺失等 **MUST** 导致矩阵失败，**禁止** `[tier-2 skip]` 吞掉。
- `php` **保持** tier-2（与 RFC 0001 / `META-Acceptance` tier-2 可选交付一致）。

**CI 建议（批准后 PR，非本 RFC 阻塞项）**：

| 项 | 建议 | 论证 |
|---|---|---|
| `ci:full` 增加 `test:matrix:crypto` | SHOULD | 升格后矩阵 tier-1 与现有 crypto 集成测试同级 fail-fast |
| 平台范围 | v1 仍 **Windows + Linux x64 dev** 实证 | JNI 全平台 release 矩阵成本高，另 RFC |

**明确不做**：

- 不把 Java / Python 写入 `META-Acceptance` §17.1 release tier-1 表格（发布仍不阻塞于 java/python 矩阵）。
- 不宣称 multi-platform JNI / pip wheel 矩阵已闭合。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| Scope A：仅矩阵 tier-1 升格 | 是 | 对齐 T3/T4 证据；落实 RFC 0001 升格流程；不改发布 SSOT | dev 机须备 JDK/Python | 风险可控、可审计 |
| Scope B：同步扩 `META-Acceptance` release tier-1 | 否 | 发布与矩阵口径统一 | 须全平台 JNI 证据；阻塞 release | 平台矩阵未就绪 |
| 维持 tier-2 | 否 | CI 宽松 | 与「已启用 H4 路径」门禁不一致；违反升格意图 | T3/T4 已证明 smoke |
| 仅改 `matrixTierDefault` 不改 modules | 否 | 改动小 | modules 显式 tier 与默认不一致；门禁比对 drift | 违反 SSOT 单一性 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

- 已启用 Java / Python SDK 路径在 `test:matrix` 中与 wasm/node/cpp **同等 fail-fast**，减少 tier-2 skip 造成的假绿。
- 注册表 tier 与 RFC 0001 升格流程闭合，后续模块可复用同一模式。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

- R1：无 JDK / Python 的开发者本地 `test:matrix` 失败率上升。
- R2：读者混淆「矩阵 tier-1」与「发布 tier-1」。
- R3：`ci:full` 纳入矩阵后 CI 时长与工具链前置增加。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

- R1：文档与 `Java-SDK-Development.md` / `Python-SDK-Development.md` 写明前置；tier-2 仍保留 `php` 作可选路径样板。
- R2：本 RFC 与 `META-Acceptance` §17.1 显式分层表；执行卡 `currentStatus` 引用 RFC 0002。
- R3：`ci:full` 纳入矩阵作为 **独立 PR**；`ci:fast` 仍不跑 matrix。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc0002-matrix-tier1-only: java/python 升格仅指 modules.json 矩阵 tier，不得在本 RFC 批准范围内修改 META-Acceptance release tier-1 定义; bind=feature/rfc0002-registry-tier-promotion
- policy/rfc0002-php-stays-tier2: php 保持 matrix tier-2，与 META-Acceptance tier-2 可选交付一致; bind=feature/rfc0002-registry-tier-promotion
- policy/rfc0002-no-tier2-skip-java-python: 批准后 crypto 的 java/python adapter 在 matrix-runner 中 MUST 按 tier-1 失败，不得 tier-2 skip; bind=feature/rfc0002-registry-tier-promotion
- policy/rfc0002-supersedes-tier2-default: 本 RFC approved 后，RFC 0001 policy/rfc0001-tier2-default 对 crypto 已启用 java/python 的「默认 tier-2」解读由本 RFC 覆盖; bind=feature/rfc0002-doc-sync

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

**approved**（`status: approved`）；Scope A 注册表升格已执行。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

维护矩阵 tier-1 fail-fast 门禁；`ci:full` 已纳入 `test:matrix:crypto`。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Scope A 已落地：`modules.json` / `sdk-targets.json` / manifest 同步；java/python 矩阵 tier-1。待办：`ci:full` 在 CI runner 预置 JDK/Python；Maven/wheel 打包另里程碑。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1 | 2026-06-28 | approved：Scope A 注册表升格；ci:full 纳入 test:matrix:crypto。
- 1.0 | 2026-06-27 | 首版 proposed：Scope A 矩阵 tier-1 升格；明确不扩 META-Acceptance release tier。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc0002-doc-sync: done: RFC 0002 正文与 tier 分层说明; type=doc; files=docs/rfc/0002-java-python-matrix-tier1.md; tests=docs/rfc/0002-java-python-matrix-tier1.md
- feature/rfc0002-registry-tier-promotion: done: modules/sdk-targets tier1 升格与 manifest 同步; type=config; files=ofsl/registry/modules.json,ofsl/registry/sdk-targets.json,tests/modules/crypto/matrix.manifest.json; tests=scripts/quality/check-sdk-target-registry.mjs

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0002-scope-a-registry: pass: Scope A 注册表升格与 check:sdk-target-registry 通过; covers=policy/rfc0002-matrix-tier1-only,policy/rfc0002-no-tier2-skip-java-python; reviewed=Cursor; datetime=2026-06-28T00:30:00+08:00
- test/rfc0002-proposed-doc: pass: DecisionV1 结构合规，status=proposed 落盘; covers=policy/rfc0002-matrix-tier1-only,policy/rfc0002-supersedes-tier2-default; reviewed=Cursor; datetime=2026-06-28T00:00:00+08:00
