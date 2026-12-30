---
id: ofsl-rfc-0035-managed-authorization-policy-and-trusted-host-profiles
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: _tooling
version: "1.0.0"
datetime: "2026-12-21T12:30:00+08:00"
rfc: "0035"
title: managed-authorization-policy-and-trusted-host-profiles
created: "2026-10-23"
owners: OpenFSN
approvers: "OFSL-maintainer"
triggers: Runtime/PAL公共面与IR/IDL权限合同新增
related_prs: none
supersedes: none
superseded_by: none
---

# title [基于唯一权限目录与原Runtime的受管策略封顶、显式授权路由及可信应用宿主增补合同]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

拟新增明确版本的权限元数据、七个 Runtime C ABI 和受限 trusted-application profile，复用原 R1 authority、grant、Context、Provider 与仲裁；本稿仅为待批准决策，不表示实施或平台准入完成。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 原 Runtime/PAL 规范 |
| `overview` | 问题、现状与批准范围 |
| `decision` | 字段、版本、七 ABI、策略和宿主合同 |
| `alternatives` | 方案取舍 |
| `consequences` | 影响与对应风险控制 |
| `structuredRules` | 可判定约束 |
| `acceptanceRecords` | 尚未运行的验收项 |
| `currentStatus` | 草案状态与待批准项 |
| `versionHistory` | 本稿版本 |
| `featureList` | 实施 owner 和范围 |
| `appendix` | 正式落点与验收判据 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL Runtime/PAL 规范](../architecture/SPEC-Runtime-PAL.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

为 Plan0049 G0 的 D01/D02 及必要 D05 明确新增公共合同，使可信宿主策略封顶全部受管签发，并使新文件入口同时验证动作与可信条件；D03/D06 持久化与配额沿规格0001维护。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

当前 requires 是字符串数组；Context 字面 scope 检查不能证明 `filesystem.grant_valid`。生产 `ofsn_host_authority_bind_v1` 尚无合格 bootstrap，返回 NOT_SUPPORTED。`emit:compiler` 和 `check:compiler` 均以 `--all-modules --profile v2` 读取 `ofsl/registry/modules.json` 全量契约单元（2026-10-23 历史盘点快照为 26 单元/14 activeProfiles，现行实时清单以 `modules.json` SSOT 为准，无缝对接 v2.20 36→53 拆分）；只迁 active 单元会破坏正式入口。原 R1 合法 ABI/layout 保留，本增补不得重写历史验收。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

Compiler/Generator、Runtime/PAL、文件 Provider、宿主集成、交付与审查 owner；OFSC 仅消费正式版本组合，不持有本 RFC 的实现所有权。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本稿不增加业务权限引擎、第二 Core、第二 issuer 或第二 token/receipt/manifest，不引入系统服务。全 registry 元数据闭合仅作契约结构迁移；2026-10-23 G0 历史盘点快照为 26 单元、14 activeProfiles、240 live 方法、77 非空需求方法、76 权限 ID（75 action + 1 condition），现行实时单元/组合清单统一以 `ofsl/registry/modules.json` SSOT 为准（对接 `v2.20` 36→53 拆分），上述快照非未来固定数量或六平台验收结论。staged 不因迁移进入 active 交付或平台准入。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

拟以 DSL 唯一声明、IR 单次 Verify、IDL 机械发射和原 Generator 投影建立受管授权；七个新增 ABI 复用同一 R1 authority/grant/fence，全部新公共面须字段级批准后实施。

字段、版本、目录兼容身份、七个 ABI、统一封顶、宿主配置及对象语义以本 RFC 附录为唯一公共决策；策略模型与数值细则见规格0001，平台实现和准入见规格0002。全 registry 契约源（以 `ofsl/registry/modules.json` 为实时 SSOT，2026-10-23 历史快照 26 单元）完成纯元数据迁移，active 交付集合沿既有 profile；所有新接口沿同一 R1 authority，只增加受管能力。

2026-10-23 用户批准 D01、D02、D03 内存发布及 D06。首批选择 Windows Native trusted-application 与 Browser 真实 Emscripten MEMFS 易失 Provider，实际根/实例准备后以新 epoch 和空策略创建原 authority；rename 保留稳定对象和原 owner/root/授权 URI/grant 约束，不自动授予新 URI。Native/JS 胶水属 TCB，原强隔离门不降；持久恢复、复合资源及其余平台 required 独立保留。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 全 registry 元数据迁移、active 目录按原 profile 收口 | 是 | 正式 all-modules 可闭合且不扩大交付 | 需迁全量契约源及正式生成对 | 正式编译集合（`modules.json` SSOT）与交付集合职责不同。 |
| 只迁 active 子集并让 Compiler 跳过其余单元 | 否 | 表面改动少 | 正式入口失效或隐藏源错误 | 不能改变门禁选择口径掩盖缺口。 |
| 明确新旧格式、单目录兼容摘要、同 R1 封顶 | 是 | 可判定迁移并保留唯一 owner | 新消费者须升级精确格式映射 | 防止目录身份漂移和 legacy 旁路。 |
| 扩旧 schema 接受任意混合字段或权限字符串组 | 否 | 临时兼容宽松 | 未知权限、旧证明可混入 managed | 必须显式版本及可信条件。 |
| 新 trusted-app 分阶段验收并保留强隔离 required | 是 | 对真实可信应用能力可独立交付 | TCB 更大且需明确声明 | 属本 RFC 待批提案，不代签强保护。 |
| 新建权限服务/issuer 或用测试 bootstrap 打开生产 | 否 | 可快速演示 | 第二真源、可信身份缺失 | 原 Runtime 承担授权，生产必须真实准入。 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

编译与交付 owner 可分别证明 `modules.json` 全量语义闭合（2026-10-23 快照 26 源，对接 v2.20 36→53）与 active 目录边界；Runtime 把动作、可信条件与实际 I/O 同域衔接；消费者获得显式格式、目录身份和准确宿主能力声明。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

R1：新增格式影响 Compiler/Generator、旧产物读取和包组合。R2：目录选择/排序错误可能误判兼容。R3：全部 issue 或旧 route 遗漏会形成封顶旁路。R4：trusted-app 容易被误读为恶意 guest 隔离。R5：存储确认未知和 OS 部分 I/O 可能被误当“没有发生”。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

R1 由原 format owner 集中升级 `modules.json` 全量契约源与生成对，运行精确版本负例、旧 layout 回归及防混版本检查。R2 只用既有 canonical 工具、单对象与确定排序。R3 对原 R1 直接签发、旧 Context、新入口及 deny 竞争做回归，沿单 evaluator/fence 复核。R4 规格0002明确 TCB/威胁模型，真实 bootstrap/profile 逐项准入且保留六平台清单。R5 规格0001分列 saved/applied/durability/unknown，Provider 断点观测实际提交，未知位置 handle 禁止继续读写。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/registry-scope: `ofsl/registry/modules.json` 全量单元（2026-10-23 历史盘点为 26 源，对接 v2.20 36→53 拆分）仅迁元数据，正式 all-modules 保持；active 目录沿实时 profile，staged 不自动交付或签发。; bind=feature/catalog-format
- policy/version-boundary: 新IR2.1/IDL2.1.0字段闭合，旧2.0/2.0.0仅精确legacy读取；混搭/未知拒绝，旧格式不能进入managed。; bind=feature/catalog-format
- policy/catalog-identity: 六根字段和canonical单对象SHA256唯一，兼容值与policy精确相等；复用原工具/产物链，不造平行receipt或整树摘要。; bind=feature/catalog-format,feature/managed-policy
- policy/seven-abi: 原六面去重另增真实trusted-app原子创建，共七符号；保留R1合法旧ABI/layout，无host孤儿token或第二authority。; bind=feature/managed-policy
- policy/managed-ceiling: managed所有旧新issue同policy封顶；旧route拒managed，新route拒legacy；未知权限/条件整体拒绝。; bind=feature/managed-policy
- policy/proof-and-snapshot: action和可信condition全部AND，condition不授组或issue；mode/URI和Core消费同一owned输入。; bind=feature/catalog-format,feature/managed-policy
- policy/single-authority: 来源/发布/失活沿同R1状态与fence；PREPARED/CAS/COMMITTED、限额和时间细则归规格0001，不声称磁盘内存原子。; bind=feature/managed-policy
- policy/profile-ceiling: 已批trusted-app仅当前可信应用TCB合同；强保护Bind缺真实proof仍拒绝，六平台required保持。; bind=feature/host-profile
- policy/resource-io: 已批rename保留稳定对象能力及原owner/root/URI/grant/Context；授权拒绝零敏感副作用，OS部分提交如实报告，未知位置停读写且不重试回滚。; bind=feature/host-profile
- policy/approval: 本增补proposed，字段级批准及相应G0前置满足后才实施；草案、独审与局部测试均不得代签accepted或平台/release完成。; bind=feature/catalog-format,feature/managed-policy,feature/host-profile

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0035-accepted: pass: 核心维护者正式批准 RFC-0035 合同基准生效，放行按 ofsl/registry/modules.json 实时 SSOT 与七 ABI 边界实施 v2.20（代码落地与全平台安全门禁由对应计划闭环）; covers=policy/registry-scope,policy/version-boundary,policy/catalog-identity,policy/seven-abi,policy/managed-ceiling,policy/proof-and-snapshot,policy/single-authority,policy/profile-ceiling,policy/resource-io,policy/approval; reviewed=OFSL-maintainer; datetime=2026-12-21T12:30:00+08:00
- test/g0-contract-review: pending: 待主控核对字段、全registry迁移、兼容摘要和七ABI，取得新增合同批准；本稿未运行测试/CI/build/audit。; covers=policy/registry-scope,policy/version-boundary,policy/catalog-identity,policy/seven-abi,policy/managed-ceiling,policy/proof-and-snapshot,policy/single-authority,policy/profile-ceiling,policy/resource-io,policy/approval; reviewed=主控待复核; datetime=2026-10-23T21:34:01+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted（核心维护者已于 2026-12-21 正式批准生效，放行按实时 SSOT 实施与后续门禁验收）。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

按 `ofsl/registry/modules.json` 实时 SSOT（兼容 `v2.20` 36→53 拆分）与七 ABI 边界推进 `Plan0012` / `Plan0049` 实施及全平台门禁验收。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

核心维护者已于 2026-12-21 正式批准 `RFC-0035` 生效（`status: accepted`）；全仓集中 CI 与持久恢复/强隔离平台门禁按后续 Wave 计划验证。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0.0 | 2026-12-21 | 核心维护者正式批准 `RFC-0035` 生效（`status: accepted`），放行按 `modules.json` 实时 SSOT 与七 ABI 合同推进 `v2.20` 实施。
- 0.2.0 | 2026-12-21 | 审批前清洁：标明 26/14/15 为 2026-10-23 历史盘点快照并统一对接 `ofsl/registry/modules.json` 实时 SSOT（兼容 v2.20 36→53），拆分 `appendix/catalogIdentity` 消除预警并压减体积至 ≤36 KB；保持 `status: proposed`。
- 0.1.0 | 2026-10-23 | 合并G0三提案为待批准公共合同，修正全registry迁移、兼容身份和显式格式边界；保留原R1、强隔离与六平台required。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/catalog-format: partial: 26源新格式与唯一目录已实现、定向通过；完整tooling/候选未闭合; type=code; files=scripts/compiler/compile-dsl.mjs,scripts/compiler/lib/type-registry.mjs,scripts/compiler/lib/canonicalize-ir.mjs,scripts/generator/lib/context-permission-checks.mjs,ofsl/registry/modules.json
- feature/managed-policy: partial: 原authority七ABI及内存发布/来源/租约/预算/审计已双轨定向通过；持久化及总验收保留; type=code; files=cpp/runtime/ofsn_authority_state.hpp,cpp/runtime/ofsn_context.h,docs/_tooling/spec/0001-runtime-authorization-policy-contract.md
- feature/host-profile: partial: 当前Windows可信应用与Browser真实MEMFS已可公开消费；生命周期/其他平台及强隔离另验; type=doc; files=docs/_tooling/spec/0002-runtime-authorization-platform-integration.md,docs/rfc/RFC-0031-runtime-owner-capability-io-commit.md

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### metadata [D01 唯一元数据与全registry迁移]

| 字段 | 精确合同与理由 |
|---|---|
| DSL 定义 | 文件头可重复 `@ofsl.permission_definition <JSON object>`；对象仅 `id`、`kind`、可选 `proofKind`。`id` 沿 canonical 权限命名及本 unit 所有权；`kind` 仅 `assignable_action` 或 `verification_condition`（禁混用 proofKind，condition 固定 `runtime.filesystem.grant_current.v1`）。 |
| IR/IDL 根 | 必填 `permissionDefinitions`（无权限写 `[]`），`unit` 取自同根 `module`。`ofsl/registry/modules.json` 全量源（含 staged/无权限/仅历史 delete 引用）均完成定义/route/requires 迁移；仅被 delete 引用的历史定义可 Verify 但不进 live 目录。 |
| 方法属性 | 必填 `attributes.authorizationRoute`（DSL `@ofsl.authorization_route`），仅 `legacy_literal` 或 `managed_r1`，禁按符号/JSON/Context 推断；contextless 入口亦显式标 metadata 但不加 Context 参数。 |
| requires | 唯一对象 `{all:PermissionId[],select?:{parameter,field,cases:[{value,all}]}}`；`all` 与 `case.all` 排序去重，结果为 base AND 选中 case。DSL `@ofsl.requires` 填 base，至多一个 `@ofsl.requires_when` 填 select。 |
| selector 首版 | 仅新 managed 文件 open，`parameter='request'`、`field='mode'`；cases 恰为 `r→filesystem.read`、`w→filesystem.write`，base 含 grant_valid；其他值/缺项/重复 key 均 INVALID_ARG，不扩旧符号。 |
| Verify 拒绝 | 未定义/跨 unit/重复 ID、非法 kind/proofKind/route/selector、未排序/重复需求或版本错配均 fail-fast；共享 verificationContext 闭合跨 unit 冲突，不在 Generator 复验。 |

全 registry 迁移按 `emit:compiler` / `check:compiler` 的 `ofsl/registry/modules.json` 全量集合执行（2026-10-23 历史盘点为 26 单元/14 activeProfiles/15 份目录，现行实时清单以 `modules.json` SSOT 为准，对接 v2.20 36→53 拆分）。可消费目录按 profile 展开 `activeProfiles` 与 `sdkCompositions.*.contractUnits`，仅含 live canonical 方法（`action != delete`）及其引用定义，无需求 unit 仍列入 `contractUnits`。

### formatVersions [显式新旧格式界线]

| 输入 | 判别、输出与允许范围 |
|---|---|
| 旧 IR `2.0` / IDL `2.0.0` | 保留 `ir.v2.schema.json` / `idl.v2.schema.json`；仅精确读取器把旧 `string[]` 视为 `{all:旧值}` legacy 语义，未知/混搭拒绝，不生成 managed 目录，旧冻结制品不重写。 |
| 新 IR `2.1` / IDL `2.1.0` | `ofsl/schema/{ir,idl}.v2.1.schema.json`（`$id`: `https://openfsn.org/schemas/ofsl/{ir,idl}/v2.1.0/schema.json`）要求新字段必填、`requires` 只认对象且缺字段不 fallback。 |
| 其他版本 | 精确版本不支持即拒绝，禁正则或字段猜版本；composition 内禁混旧新 IDL，保留旧制品受限读取、不加降级生产 flag。 |

C ABI 仍沿 v1 只增不改；IR/IDL 格式、目录 schema 与软件包 semver 独立演进，旧契约兼容不能绕过 managed-route 与统一 policy 封顶。

### catalogIdentity [D01 目录schema与唯一兼容身份]

`ofsl/schema/permission-catalog.v1.schema.json` 根仅以下六字段（全部必填，`additionalProperties:false`）：

| 字段 | 内容 |
|---|---|
| `schema` | 常量 `ofsl.permission-catalog@1` |
| `schemaVersion` | 常量字符串 `1`，对应 `PolicySnapshot.catalog.schemaVersion` |
| `contractUnits` | 选中 profile 展开去重后的 unit 字符串数组；非空、UTF-8 字节序升序 |
| `definitions` | `{id,unit,kind,proofKind?}` 数组，按 ID UTF-8 字节序，精确对应 operations 引用 |
| `operations` | `{unit,service,method,cSymbol,authorizationRoute,requires,contextParameterIndex}` 数组，按 unit+cSymbol 排序；Context 固定 index 0，无 Context 为 null |
| `compatibilityId` | 64 位小写 hex、无 `sha256:` 前缀；由唯一算法派生，禁手填 |

计算算法：投影前五字段并拒重复/未知项，全部集合数组按 UTF-8 byte order 升序；调用 `canonicalizeIr` 递归键排序（不含 functions 顺序例外），`JSON.stringify(canonicalObject) + LF` 编码 UTF-8 无 BOM 后计算 SHA-256 raw hex。输入排除 `compatibilityId` 自身、provenance、路径、时间、包版本、文案与 grant；不做隐式 Unicode/换行归一。Runtime 装载时按同合同复算核对，policy 仅比较 `{schemaVersion:'1',compatibilityId}`，任一变动即生新 ID；不匹配/未知/legacy 冒充 managed 整体拒绝。

### catalogPathAndRuntime [D01 目录路径与静态Runtime绑定]

目录逻辑路径为 `dist/metadata/permission-catalog/<unit或profile>.json`（物理根 `paths.generated/metadata/permission-catalog`），按 `modules.json` 实时 active units 与 profiles 一次写出（2026-10-23 历史盘点为 active 14 + ofstd 共 15 份）。`buildPermissionCatalog` 为静态共用 Native Runtime 机械生成 `native-runtime.json`；DLL/独立 WASM 按自身 owner 集合选目录，CMake 逐字节嵌入并核集合。目录复算复用既有 `ofsl_botan` / `Botan::SHA_256`（无 crypto 构建最小启用 `sha2_32`，**注：后续 v2.20 Wave 1B 若切至内部无三方依赖最小 SHA-256 原语，由 RFC-0053/Plan0012 统一承接**），不手写算法或调 crypto Core/C ABI。含 staged 的默认物理 Runtime 不注入目录，trusted create 返回 NOT_SUPPORTED；SQLite 例外见[数据库受控宿主规格](../database/spec/0001-database-trusted-native-host.md)。`static.link.json` 的 `physicalRuntime={target,units,policyCatalog}` 随原依赖闭包搬运，含 staged 时 `policyCatalog` 为 `null`。

### runtimeABI [D02 七个新增公共符号]

2026-10-23 批准 D02 签名规范：全部返回 `ofsn_status_t`，仅增补、不改原 R1 公开面；公共头建议 `cpp/runtime/ofsn_policy.h`，两个 Context 函数归 `ofsn_context.h`，由聚合头唯一索引（去重原六面加 trusted-app 原子创建共七符号）：

```c
ofsn_status_t ofsn_trusted_application_authority_create_v1(
    const uint8_t* config_json, uint64_t config_len,
    uint8_t* out_authority, uint64_t out_capacity, uint64_t* out_length);
ofsn_status_t ofsn_host_authority_bind_managed_v1(
    const uint8_t* bootstrap_json, uint64_t bootstrap_len,
    uint8_t* out_authority, uint64_t out_capacity, uint64_t* out_length);
ofsn_status_t ofsn_resource_owner_create_managed_v1(
    const uint8_t* authority, uint64_t authority_len,
    const uint8_t* owner_json, uint64_t owner_json_len,
    uint8_t* out_owner, uint64_t out_capacity, uint64_t* out_length);
ofsn_status_t ofsn_policy_publish_v1(
    const uint8_t* authority, uint64_t authority_len,
    const uint8_t* publication_json, uint64_t publication_len,
    uint8_t* out_result_json, uint64_t out_capacity, uint64_t* out_length);
ofsn_status_t ofsn_policy_query_v1(
    const uint8_t* authority, uint64_t authority_len,
    uint8_t* out_state_json, uint64_t out_capacity, uint64_t* out_length);
ofsn_status_t ofsn_context_check_authorization_route_v1(
    const ofsn_context_t* context, uint32_t route);
ofsn_status_t ofsn_context_verify_condition_v1(
    const ofsn_context_t* context, const char* condition_id,
    uint64_t condition_len, int32_t* out_satisfied);
```

### runtimeOutput [公共函数结果与输出所有权]

| 函数/常量 | 成功、失败与 ownership |
|---|---|
| trusted-app create | JSON 为 TrustedApplicationConfig（非隔离证明）；实际创建/持有 root 与 Provider 并校验 policy/limits 后原子返回 AuthorityToken32；失败先清本次准备、不留半激活状态，guest 禁转调。 |
| managed bind | Bootstrap 字段归规格0001 `interfaces/r1Mapping`；仅读取私有 bootstrap proof 关联状态，任一失败不发布 authority。 |
| managed owner create | 规格0001同节定义 Principal/resourceDomain/maximumContexts；由认证通道验证后写入 OwnerState 并返回 Token32，owner 不授动作。 |
| publish/query | Publication/AppliedResult/QueryState 归规格0001；publish 仅内存同域 CAS/失活（上限 4096 B 先 reserve 再 CAS）；query 不回 token/私人资源且两次 probe 不承诺 revision 不变。 |
| route / condition | route 常量 `LEGACY_LITERAL=1`、`MANAGED_R1=2`（非法 INVALID_ARG，无效/错 route 报 PERMISSION_DENIED）；condition 仅认有效 VerifiedContext，不支持 proofKind 拒整候选，成功仅写 `out_satisfied=1`。 |

输入 buffer 调用期借用；JSON 输出 caller 提供容量（UTF-8 无 BOM、canonical 序、单 LF、无 NUL）；Token32 不足写 `out_length=32`，失败不改 out（`BUFFER_TOO_SMALL` 写所需 length 除外）。错误码沿用 `-1..-7, -9, -999`，不新增全局码。

### managedRoute [统一封顶、可信条件与输入快照]

| 边界 | 必须行为与理由 |
|---|---|
| 激活 | 强保护 managed Bind 须真实 bootstrap；trusted-app create 原子激活同 managed AuthorityState，禁先暴露 unmanaged 再切换，旧 Bind/owner_create 分别保持 NOT_SUPPORTED/PERMISSION_DENIED。 |
| 签发与路由 | managed 全部 grant_issue 经同 evaluator 证明完整 allow 且无 deny 孔洞（禁空/重复/verification 入 scopes）；所有入口先 route guard，legacy 拒 managed、managed 拒 legacy，contextless 维持原 ABI。 |
| 条件 | `filesystem.grant_valid` 仅 verification（禁入组/binding/issue），`verify_condition` 在同锁核验 authority/owner/grant/Context/generation/期限/Principal/root，动作 AND 条件全过方继续。 |
| mode 快照与真实 I/O | marshalling 一次解析为 owned typed JSON 并供 selector/URI/Core 同源消费；begin/commit 沿 ticket/fence 重验真实资源与期限（锁内不回调 guest），拒绝后 cleanup 只释放不隐式 flush/commit。 |

### policyOwnership [D03/D06 细则唯一所有权]

`PermissionGroup`、`PolicyBinding`、`Principal/Selector`、`Bootstrap`、`Snapshot`、`Publication`、`AppliedResult`、`QueryState`、来源索引、`limits` 及时间字段只在[规格0001](../_tooling/spec/0001-runtime-authorization-policy-contract.md)维护（`schemaVersion='1'`，uint64 用无前导零十进制字符串）。绑定安全 revision/来源失效/deny 扩张使相交 GrantState 终态失活。publish 锁外 prepare、锁内复核并沿 fence 原子交换 snapshot；D03 首版单 writer（`PREPARED → Runtime CAS → COMMITTED`），重启未知记录拒 Bind，具体上限与 TTL 见规格0001。

### hostProfiles [D05/D08 新trusted-application提案]

保留原 RFC-0031 强保护 `productionBind` 与 `isolated-guest` 门禁；trusted-application profile 下 Native 应用/宿主/胶水与 Browser 宿主 JS 均属 TCB，不防同 SID/UID、进程内 guest 或同 origin 恶意脚本。

| 首批宿主 | 具体 bootstrap 最低合同（未满足不激活） |
|---|---|
| Windows / Linux Native trusted-application | 接收业务前调 create 实际打开持有 root/Provider 核对 policy/catalog/limits 后原子激活；Principal 来自可信会话；Linux 细则见[规格0002 Linux](../_tooling/spec/0002-runtime-authorization-platform-integration.md#linux)。 |
| Browser WASM trusted-application | 同 WASM owner 初始化真实 Provider 后 create，仅可绑定 dedicated worker/private MessagePort，首批选用 Emscripten MEMFS 易失文件系统（OPFS 另依 RFC-0049 评估）。 |
| isolated-guest 原门 | 仍须真实 OS/执行引擎或 origin/storage 隔离与攻击验证，trusted-app 通过不代签。 |

### trustedApplicationConfig [可信应用初始化配置]

`TrustedApplicationConfig` 易失支闭合为 `{schemaVersion:'1',targetId,limits,providerId,roots,initialization:{mode:'new_volatile_epoch'}}`（上限 1048576 B，禁传入 epoch/snapshot/policy/proof/secret）；`providerId` 仅 `windows-native-file-v1`、`linux-native-file-v1` 或 `browser-volatile-fs-v1`。`roots` 1..64 项 `{rootId,resourceDomain,uriRoot,nativePath?}`（Windows/Linux 必填 ≤16384 B 绝对 UTF-8 现存路径并持有 root/volume 句柄，Browser 禁填）；参数或打开失败立即退出不发布 authority。

### volatileInitialization [易失初态与持久恢复边界]

易失支以 CSPRNG 生成新 epoch/incarnation 及 revision=`1` 空策略 snapshot（`QueryState` 直接返回 `managerEpoch`），实例结束旧 token 永不恢复；持久恢复仍 blocked（须正式 store 与 COMMITTED 校验）。当前 Win Native 与 Browser MEMFS 易失切片已定向通过公开七接口，不声明 OPFS、持久恢复或强隔离；六平台 required 见规格0002。

### resourcesAndFailure [D07 对象能力提案与已批准失败合同]

2026-10-23 批准 rename 对象语义：已打开资源保留稳定对象能力并受原 owner/root/URI/grant 约束，新 URI 不自动获权、跨授权域拒绝；Provider 逐级持句柄并拒符号链接/重解析点。已批准 OS I/O 失败合同：参数/授权拒绝在副作用前零提交；进入真实 OS I/O 后如实报告部分失败，位置未知 handle 停止业务读写仅留 close/cleanup，不自动重试/回滚（废弃“所有 non-OK 均零提交”不实表述）。

### formalTargets [正式文档与单一所有权]

| 目标 | 必要同步 |
|---|---|
| 本 RFC `appendix` | 字段/版本、目录身份、七 ABI、route/proof 与增补 profile 唯一决策 |
| 规格0001 / 0002 / Plan0049 | 规格0001 承接 JSON/CAS/D06 配额；规格0002 承接 bootstrap/TCB/平台；Plan0049 同步元数据迁移与 OS 失败合同 |
| SPEC-Compiler/IDL-IR/Runtime-PAL 与 Plan0005/OFSC/Plan0042 | 获批后同步字段/ABI 索引（`modules.json` SSOT）；各消费者回链唯一决策，不在旧 freeze 补证 |

### acceptance [获批后验证判据]

后续测试复用规格0003 T01-T24 编号（本稿未运行）：(1) Compiler/目录：`modules.json` 全量（2026-10-23 快照 26 源，对接 v2.20 36→53）`emit/check` 闭合、`compatibilityId` 确定且防篡改；(2) Runtime/route：`verify_condition` 与 route guard 正负测零绕过；(3) 发布/恢复：CAS 并发与重启不扩权；(4) Provider/宿主：真实 bootstrap、OS 部分提交/rename、六平台与 isolated-guest 实测；(5) 工程/交付：`ci:tooling`/`ci:fast`/`ci` 与 pack/materialize/readback/aiaudit。
