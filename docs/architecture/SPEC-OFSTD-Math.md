---
id: ofsl-spec-ofstd-math
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: active
module: ofstd
version: "1.6"
datetime: "2026-08-15T00:25:00+08:00"
---

# title [OFSTD Math 字段级契约]
> 要求：用一句话概括规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本文冻结 OFSTD v0.2.0 `math` unit 的本地浮点类型、五项精确一元运算、raw payload、错误、signed-zero 和双轨浮点环境契约；超越函数与二元 Math ABI 明确延期。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级计划与 feature provenance |
| `overview` | 目的、背景、读者和边界 |
| `scope` | v0.2 Math 闭集与明确延期项 |
| `requirements` | 可独立验证的契约出口 |
| `principles` | 类型、操作、签名、行为、错误和双轨规则 |
| `structuredRules` | 可执行硬约束 |
| `featureList` | 契约与 Core 的分层状态 |
| `acceptanceRecords` | 契约 RED、独立审计和 Core 验收门禁 |
| `currentStatus` | 当前阶段、下一目标和证据上限 |
| `versionHistory` | 文档修订记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan 0025 `feature/math-contract-core`](../_tooling/plan/0025-ofstd-v0-2-0-numeric-math-binary-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

在任何 Math DSL、IR、IDL、Generator-context RED 或 Core 实现前，提供唯一字段级真源，避免 `math` 隐式复用 Numeric enum、target 自行选择 rounding、超越函数缺少可移植误差合同，或由一个万能入口承载未冻结的 arity。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Numeric Core focused 批次已完成，但其 `Type` 属于 `numeric` unit，不能被 `math` import、alias 或跨 unit 比较。原 Plan 候选同时列出 rounding/root、power、exp/log、trigonometric 与二元 ABI，却没有独立 reference corpus 或 Native/WASM 有限误差合同；本文将 v0.2 收敛为能够逐 raw bits 判定的五项一元操作。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

Math 契约、Compiler/Generator、C API、C++ Core、Native/WASM、六 target SDK、向量与验收维护者。实现者必须从本文得到唯一的 enum 编号、签名、有效域、错误、浮点环境和延期边界。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本文只定义 `math` 普通 capability unit。Numeric 转换/算术/parse/format、Binary、资源、权限、模块错误、超越函数、二元 Math ABI、普通 OFSL 模块迁移均不在范围内。本文不新增 `ofstd_*` ABI、全局错误码、第二 Core、第二 registry 或 target 私有算法。

## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

v0.2 Math 仅包含 `FLOAT32`、`FLOAT64` 两种本地类型和 `FLOOR`、`CEILING`、`TRUNCATE`、`ROUND_TO_NEAREST_EVEN`、`SQUARE_ROOT` 五项一元操作。每项成功结果必须有限并与 reference raw payload 完全一致，容差固定为 0 ULP。

`POWER`、`EXPONENTIAL`、`LOGARITHM`、`SINE`、`COSINE`、`TANGENT`、`ATAN2` 以及全部 binary ABI 均移出 v0.2。未来只有先形成独立 reference corpus，并为 Native/WASM 两轨冻结有限、可执行的 absolute/relative/ULP 合同，才允许通过同一 `math` 契约 add-only 加入；不得用猜测容差、target 自比或单轨结果解锁。

## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [x] 字段级 SPEC 已冻结本地 `Type`、连续 `Operation`、唯一 `unary`、payload、signed-zero、错误与双轨精确规则。
- [x] 字段级 SPEC 三项 P1 修正已通过未参与修改者复审，P0=0/P1=0/P2=0；只解除契约 RED 门禁。
- [x] Math契约已完成有效RED→GREEN：RED为exit 1、9 tests中5 pass/4 fail且唯一缺DSL/IR/IDL；Compiler单source与focused 9/9均exit 0。IR/IDL只接受Compiler从DSL发射的结果。
- [x] 契约GREEN后由未参与实现的代理完成findings-first最终审计，P0=0/P1=0/P2=0。
- [x] Core公共行为已完成有效RED→GREEN、审计驱动回归和未参与实现者终审；完成上限仅为focused Core，正式clang/WASM/C ABI/full CI仍未验证。

## principles [Math 契约细则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### unitAndContext [unit 与 context]

`math` 是独立普通 capability unit，唯一公开 C prefix 为 `ofsn_math_*`，service context 为 `ofsn_math_t`。所有真实 C 签名第一参数必须为 `ofsn_math_t* ctx`；SDK MAY 隐藏该参数，但不得建立全局隐式实例或绕过 context。

`thread_safe` 默认且固定为 `false`，同一实例由调用方串行使用。本 unit 不声明权限、不持有 resource，也不声明模块错误；所有失败复用既有 Foundation status。错误 unit context 的显式 cast、伪造或悬空指针属于调用方违约，本版不新增跨 unit magic/tag。

### localTypeClosure [本地类型闭集]

| `Type` 值 | 生成 C 常量 | raw payload |
|---:|---|---|
| 1 | `OFSN_MATH_TYPE_FLOAT32` | IEEE 754 binary32 bits 位于低 32 位，高 32 位必须为零 |
| 2 | `OFSN_MATH_TYPE_FLOAT64` | IEEE 754 binary64 bits 占满 `uint64_t` |

`Type` 必须由 `math` 契约本地 `const enum` 生成 `ofsn_math_type_t`，C carrier 固定为 `int32_t`。它不是 Numeric `Type` 的 alias；禁止跨 unit enum 值比较、import、共享 typedef 或依赖编号偶合。未来 add-only 值仍由 `math` 单元独立拥有。

### operationClosure [操作闭集]

| `Operation` 值 | 生成 C 常量 | 有效域与成功语义 |
|---:|---|---|
| 1 | `OFSN_MATH_OPERATION_FLOOR` | 全部 canonical finite Float32/Float64；向负无穷取整 |
| 2 | `OFSN_MATH_OPERATION_CEILING` | 全部 canonical finite Float32/Float64；向正无穷取整 |
| 3 | `OFSN_MATH_OPERATION_TRUNCATE` | 全部 canonical finite Float32/Float64；向零取整 |
| 4 | `OFSN_MATH_OPERATION_ROUND_TO_NEAREST_EVEN` | 全部 canonical finite Float32/Float64；roundTiesToEven |
| 5 | `OFSN_MATH_OPERATION_SQUARE_ROOT` | 数值 `x >= 0`；raw `-0` 明确允许且结果保留 `-0` |

编号必须从 1 连续发布并 only-add。未知 type 或 operation 返回 `OFSN_ERR_INVALID_ARG`；不得为 deferred 操作保留空洞编号、隐藏入口或 target-only 常量。

### methodContract [唯一方法与机械投影]

Math DSL 只允许一个方法：

| DSL 方法 | DSL 参数与方向 | 生成 C 业务参数 |
|---|---|---|
| `unary` | `operation: Operation, type: Type, valuePayload: uint64, @out payload: uint64 -> void` | `operation, type, value_payload, uint64_t* out_payload` |

真实 C ABI 必须为 context-first 的参数化 `ofsn_math_unary(ctx, operation, type, value_payload, out_payload)`。输入字段固定为 `valuePayload`，显式 out 字段固定为 `payload`，从而机械生成 `value_payload` 与 `out_payload` 而不发生同名冲突；禁止增加 C 名覆盖、按操作展开函数族或 binary 万能入口。

### payloadAndDomain [payload、domain 与结果]

入口必须先验证 type 与 canonical raw payload：Float32 高 32 位非零、Float32/Float64 NaN 或 Infinity、未知 type 均为 `OFSN_ERR_INVALID_ARG`。`+0` 与 `-0` 都是合法 raw payload。

五项操作成功结果必须保持目标 type、不改变 payload 宽度、为 canonical finite 值，并逐 raw bits 匹配冻结 reference，容差为 0 ULP。任何 domain 错误或会产生非有限结果的输入返回 `OFSN_ERR_INVALID_ARG`；成功后的内部 postcondition 若无法满足，返回 `OFSN_ERR_INTERNAL`，不得将内部故障伪装为业务输入错误。

### signedZero [signed-zero]

| 场景 | 必须结果 |
|---|---|
| 任意五项操作输入 raw `+0` | 保留 raw `+0` |
| 任意五项操作输入 raw `-0` | 保留 raw `-0` |
| `CEILING`、`TRUNCATE`、`ROUND_TO_NEAREST_EVEN` 的负有限值舍入到零 | 产生 raw `-0` |
| `SQUARE_ROOT(+0)` / `SQUARE_ROOT(-0)` | 分别保留 raw `+0` / raw `-0` |

`FLOOR` 对负非零值按向负无穷取整，只有输入 raw `-0` 时结果为 `-0`。实现和 SDK 不得通过宿主整数转换丢失零符号。

### floatingPointProfile [Native/WASM 浮点 profile]

Native build 必须以 compile-time gate 同时断言：`sizeof(float)==4`、`sizeof(double)==8`、`radix==2`、`digits==24/53`、`min_exponent==-125/-1021`、`max_exponent==128/1024`、`is_iec559==true`，且 `has_denorm==std::denorm_present`。任一不满足必须 build fail，不允许运行时降级、切换实现或降低 0 ULP 声明。

受管 Native profile 固定 MSVC `/fp:strict`，Clang/GCC 固定 `-fno-fast-math -ffp-contract=off -frounding-math -fexcess-precision=standard`，并以编译探针拒绝 `__FAST_MATH__` 或 `FLT_EVAL_METHOD!=0`。每次真实计算还必须建立 roundTiesToEven 环境并在所有返回路径恢复调用方原 rounding mode；无法建立或恢复时返回 `OFSN_ERR_INTERNAL`。禁止 fast-math、FMA contraction 和 excess precision。

WASM 受管工具链 profile 固定 Emscripten/Clang 的 IEEE wasm32 binary32/binary64 与 roundTiesToEven，强制 `-fno-fast-math -ffp-contract=off`，并执行同一 compile-time traits/fast-math/evaluation-width gate；不得尝试修改 WASM rounding mode。两轨都必须以独立预期 raw payload为oracle，不得互相作为reference。

Float32 必须调用 `float` overload 并保持 binary32 中间与结果，禁止先以 binary64 计算后 double-round。`SQUARE_ROOT` 的正确舍入与 0 ULP 声明只对通过上述受管 Native/WASM build profile gate 且通过独立 raw oracle 的产物成立；未通过 gate 的产物不得构建或发布。

### errorsAndAtomicity [错误与失败原子性]

| 条件 | 状态 | out 行为 |
|---|---|---|
| `ctx == NULL` | `OFSN_ERR_NOT_INITIALIZED` | 不写 |
| `out_payload == NULL` | `OFSN_ERR_NULL_PTR` | 无可写输出 |
| unknown/dirty/nonfinite/domain 错误 | `OFSN_ERR_INVALID_ARG` | 不写 |
| 内部浮点环境或成功后 postcondition 破坏 | `OFSN_ERR_INTERNAL` | 不写 |
| 成功 | `OFSN_OK` | 一次性提交 canonical raw payload |

检查顺序固定为 context、业务 out pointer、枚举/payload/domain、计算/postcondition、单次提交。失败不得部分写回，也不得保存 caller payload 或派生状态。

### executableNegativeMatrix [可执行 negative 矩阵]

| 层 | 必须注入的拒绝用例 | 预期 |
|---|---|---|
| 契约/type owner | import或alias Numeric Type；Math使用Numeric编号9/10；Type增加3、使用0或跳号 | `check-math-contract` 非零退出，且不得生成IR/IDL |
| 契约/operation | Operation使用0/6、声明任一deferred常量或形成非连续编号 | 非零退出；deferred policy必须由失败断言覆盖 |
| 契约/method | 增加第二方法或binary方法；输入误名`payload`、out误名`valuePayload`、缺失`@ofsl.out`/方向错误、返回类型非`void` | 非零退出；唯一`unary`及`valuePayload/@out payload`保持不变 |
| Core/入口 | unknown type/op、Float32脏高32位、Float32/Float64 NaN或Infinity、负数square-root | `OFSN_ERR_INVALID_ARG`，out sentinel逐位不变 |
| Core/边界 | NULL context、NULL out | 依次`OFSN_ERR_NOT_INITIALIZED`、`OFSN_ERR_NULL_PTR`；可写sentinel不变 |
| Core/fenv | 故障注入使RNE建立失败或恢复失败 | `OFSN_ERR_INTERNAL`，out sentinel不变；恢复失败不得误报成功 |
| build/profile | 任一IEEE traits、denorm、strict FP flag、fast-math或evaluation-width探针不满足 | Native/WASM受管build非零退出，不产生可验收产物 |

契约、Core 和 build 三层测试都必须保存 mutation 前有效失败退出码与修后 GREEN；只做静态字符串搜索、只比较 target 自己或只验证成功向量均不满足本矩阵。

### deferredEvolution [延期演进]

deferred 操作未来必须同时满足：独立 reference corpus；Float32/Float64 明确 domain；Native/WASM 各自执行的 absolute、relative 和 ULP 上限；边界、signed-zero、非有限与失败原子向量；add-only enum 与 ABI 审计。任何一项缺失都保持 deferred，不得先填经验容差再以实现结果反证合同。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/math-unit-local-type: Math Type必须由math契约本地拥有并生成ofsn_math_type_t，禁止alias/import Numeric Type或跨unit比较枚举值; bind=feature/math-contract-core
- policy/math-operation-v02-closed: v0.2 Operation必须且只能连续编号FLOOR=1、CEILING=2、TRUNCATE=3、ROUND_TO_NEAREST_EVEN=4、SQUARE_ROOT=5; bind=feature/math-contract-core
- policy/math-unary-only: v0.2只允许context-first参数化unary及valuePayload/@out payload字段，禁止操作函数族和binary ABI; bind=feature/math-contract-core
- policy/math-payload-canonical: Float32高32位必须为零且Float32/Float64必须finite，unknown/dirty/nonfinite/domain输入统一INVALID_ARG; bind=feature/math-contract-core
- policy/math-exact-zero-ulp: 五项操作成功输出必须保持类型、canonical finite并逐raw bits等于独立reference，容差固定0 ULP; bind=feature/math-contract-core
- policy/math-signed-zero: 五项操作必须保留输入正负零，ceil/truncate/nearest-even的负值舍入到零必须产生负零，sqrt正负零分别保留; bind=feature/math-contract-core
- policy/math-fp-profile: Native/WASM必须通过sizeof、radix、digits、exponent、IEC559与denorm compile-time gate及各自strict FP flags；Native建立恢复RNE，Float32保持binary32，sqrt正确舍入只对受管profile产物成立; bind=feature/math-contract-core,feature/math-conformance
- policy/math-context-atomic: context优先、NULL out、INVALID_ARG与INTERNAL必须遵守既有状态并保持失败不写，成功仅单次提交; bind=feature/math-contract-core
- policy/math-deferred-corpus-first: deferred超越操作与binary ABI只有在独立corpus和两轨有限abs/rel/ULP合同形成后才能add-only加入，禁止猜测容差; bind=feature/math-contract-core,feature/math-conformance
- policy/math-negative-matrix: 契约、Core和build必须逐项执行本文negative矩阵并验证非零退出、状态与sentinel原子性，禁止以静态搜索或target自比替代; bind=feature/math-contract-core
- policy/math-evidence-ceiling: 本SPEC或契约focused GREEN不证明Core、实际C header、Native/WASM、六SDK、matrix、package或v0.2完成; bind=feature/math-contract-core,feature/math-conformance

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/math-contract-core: done: Math契约与Core focused范围已闭环；Core原始RED、normal/hook矩阵、mode3审计驱动回归和最终独立终审均有分层证据，正式clang/WASM/C ABI/full CI不在本feature完成声明内; type=code; files=docs/architecture/SPEC-OFSTD-Math.md,ofsl/dsl/modules/math/math.ofsl.ts,ofsl/ir/math/math.ir.json,ofsl/idl/math/math.json,cpp/core/math; tests=tests/ofstd/check-math-contract.mjs,tests/ofstd/check-math-core.mjs,tests/ofstd/native/math_core_test.cpp
- feature/math-conformance: done: Math实际C ABI、Native/WASM strict FP、六target、matrix、sanitizer、package/fresh consumer与add-only export均已形成exit 0证据; type=code; files=tests/modules/ofstd/vectors/math.json; tests=tests/modules/ofstd/check-matrix.mjs,scripts/release/sanitizerOfstdCpp.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/math-v020-conformance: pass: 六target、strict FP、sanitizer与fresh package通过; tests=tests/ofstd/check-math-contract.mjs,tests/ofstd/check-math-core.mjs,tests/ofstd/native/math_core_test.cpp,tests/modules/ofstd/check-matrix.mjs,tests/build/check-independent-install.mjs,scripts/release/sanitizerOfstdCpp.mjs; covers=policy/math-unit-local-type,policy/math-exact-zero-ulp,policy/math-fp-profile,policy/math-negative-matrix,policy/math-evidence-ceiling; reviewed=Codex-main; datetime=2026-08-15T00:25:00+08:00
- test/math-generated-delivery-static: pass: 静态RED→GREEN与终审0; covers=policy/math-unit-local-type,policy/math-operation-v02-closed,policy/math-unary-only,policy/math-evidence-ceiling; reviewed=Codex-main+generated-delivery-final-audit; datetime=2026-08-14T22:06:30+08:00
- test/math-core-focused-red-green: pass: Core RED→GREEN与终审0; covers=policy/math-payload-canonical,policy/math-exact-zero-ulp,policy/math-signed-zero,policy/math-fp-profile,policy/math-context-atomic,policy/math-negative-matrix,policy/math-evidence-ceiling; reviewed=Codex-main+numeric_contract_audit; datetime=2026-08-14T18:21:18+08:00
- test/math-contract-red-green: pass: 契约RED→GREEN与终审0; covers=policy/math-unit-local-type,policy/math-operation-v02-closed,policy/math-unary-only,policy/math-negative-matrix,policy/math-deferred-corpus-first,policy/math-evidence-ceiling; reviewed=numeric_contract_audit; datetime=2026-08-14T17:42:16+08:00
- test/math-field-spec-recheck: pass: 复审P0/P1/P2=0; covers=policy/math-fp-profile,policy/math-negative-matrix,policy/math-deferred-corpus-first,policy/math-evidence-ceiling; reviewed=numeric_contract_audit; datetime=2026-08-14T17:19:26+08:00
- test/math-field-spec-independent-audit: fail: P1=3；后续复审已关闭; covers=policy/math-fp-profile,policy/math-negative-matrix,policy/math-deferred-corpus-first,policy/math-evidence-ceiling; reviewed=numeric_contract_audit; datetime=2026-08-14T17:14:23+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

completed；Math v0.2.0 契约、Core、生成、C ABI、Native/WASM strict FP、六 target、matrix、sanitizer与package证据已闭环。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

保持五项 exact unary 与 0 ULP 受管 profile 为 v0.2.0 SSOT；延期的超越函数继续要求独立 corpus 与有限误差合同。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Math契约与Core focused 14/14、normal 473/0、hook 55/0，正式C ABI、Native/WASM strict FP、六target matrix、sanitizer与0.2.0 fresh package均已闭环；统一生成覆盖10 modules/301项。证据只关闭v0.2.0。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.6 | 2026-08-15 | 闭合Math正式C ABI、Native/WASM strict FP、六target、matrix、sanitizer与0.2.0 package证据。
- 1.5 | 2026-08-14 | Math generated artifact static与direct Core binding闭环；runtime与版本证据仍留待conformance。
- 1.4 | 2026-08-14 | Math Core focused闭环；仅解锁Binary字段SPEC与契约RED前置序列。
- 1.3 | 2026-08-14 | Math契约RED→GREEN及独立终审闭环；仅解锁Core RED。
- 1.2 | 2026-08-14 | 三项P1修后独立复审P0/P1/P2清零；仅解锁Math契约RED。
- 1.1 | 2026-08-14 | 修正独立审计3项P1：受管build profile、三层negative矩阵与审计阻塞时序。
- 1.0 | 2026-08-14 | 创建Math字段级SSOT，冻结本地Type、五项exact unary、signed-zero、双轨浮点profile与deferred准入。
