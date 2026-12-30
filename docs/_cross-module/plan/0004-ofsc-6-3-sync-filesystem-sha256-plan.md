---
id: ofsl-plan-0004-ofsc-6-3-sync-filesystem-sha256
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: superseded
module: _cross-module
version: "1.6.0"
datetime: "2026-09-27T03:51:00+08:00"
---

# title [OFSC 6.3 文件系统与 SHA-256 薄适配纠偏计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级合同 |
| `overview` | 纠偏目的、事实基线与边界 |
| `scope` | 唯一源码、复用面和明确排除项 |
| `implementationPlan` | 九个 identity 的薄适配与分批顺序 |
| `timeline` | 确认门和实施里程碑 |
| `risks` | 语义、环境与验收风险 |
| `structuredRules` | 可执行约束 |
| `featureList` | 功能状态 |
| `acceptanceRecords` | 当前真实验收记录 |
| `currentStatus` | 当前阶段与下一步 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[RFC-0025 OFSC 6.3 薄适配与现有能力复用合同](../../rfc/RFC-0025-sync-filesystem-sha256-resource.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

纠正 Plan0004 先前扩大为新 filesystem ABI、增量 SHA Core、manifest@2 和 Runtime/Broker 重构的实施路线。OFSC 6.3 当前缺口先由一个薄适配包复用 OFSL 已有 filesystem C ABI、one-shot SHA-256、Compiler/Generator 与 SDK pack/materialize 链；只有 RED 证明现有公开能力无法表达 required 行为时，才另提受管合同变更。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

2026-09-26 的 live audit 证实：OFSC 当前公开 exact-set 是 8 个 filesystem identity 加 1 个 SHA identity；OFSL 已有整路径读写、存在性、文件打开/读取/关闭和 one-shot `ofsn_sha256`。缺口集中在 source API 到现有 ABI 的同步适配、fd 状态和 OFSC 运行时接线。当前 OFSC parser 接受 `ofsl-consumer-manifest@1`，不存在已实现的 manifest@2 消费链。

六天前基线 `051caa3d6fe991e976612f106d2605af38f3b04d` 已在独立 worktree 验证：`ci:fast` 通过，Windows Native filesystem/crypto 构建通过，filesystem C++ 矩阵 44/44、crypto C++ 矩阵 75/75 通过。WASM 构建在共享 Emscripten 链接阶段持续等待，未取得通过或源码失败结论。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL filesystem/crypto、SDK/pack、测试维护者，以及 OFSC 6.3 BindingRegistry、V4→V5 绑定和运行时维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本版先冻结纠偏方案，用户确认前不得修改产品代码、生成物或编译链。后续实施默认不改 DSL、IR、IDL、Compiler、VerifyIRPass、Generator、C API、filesystem Core、crypto Core 和现有 manifest schema。RFC-0026 不阻塞薄适配的 RED/实现，但它仍是生产 Provider、相关安全声明与 OFSC 6.3 GO 的必需门禁。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

| 范围 | 唯一落点 | 边界 |
|---|---|---|
| 适配包 | `packages/ofsl-sync-provider/` | 只实现 9 个 OFSC identity 的参数、状态、错误和返回值适配；同步 Native loader seam 先保持未决，不复制 Core |
| OFSL 调用面 | 现有生成 C ABI / active SDK 产物 | 只消费已有 `ofsn_path_exists`、`ofsn_file_contents_read`、`ofsn_file_write`、`ofsn_file_open`、`ofsn_file_read`、`ofsn_file_close`、`ofsn_sha256` 等入口 |
| 打包 | 现有 SDK build/pack/materialize 与 `ofsl-consumer-manifest@1` | 只做现有注册和组装所需的最小接入；不得新增第二个 manifest builder 或手写生成产物 |
| OFSC 集成 | OFSC `bindingRegistry6x.ts`、V4→V5 绑定与 runtime 执行路径 | 跨仓工作单独实施；OFSL 文档不能代替 OFSC 的真实 runtime 证据 |
| 验证 | provider focused tests、现有 module matrix、fresh/offline consumer | 先 RED 后 GREEN；只运行受影响门禁，最终再运行对应完整门禁 |
| 当前批次 | 本计划、RFC-0025、Decision0001 | 仅文档纠偏与基线证据；用户确认前停在此处 |

### currentEvidence [当前证据]

| 事实 | 当前结论 |
|---|---|
| 六天前基线源码和 Windows Native | `ci:fast`、filesystem 44/44、crypto 75/75 通过，可作为继续开发的正常起点 |
| 最近六天编译生成主链 | baseline 之后没有提交修改 `scripts/compiler/**`、`scripts/generator/**`、`generator/**`、DSL、IR、IDL、C API、Core 或 CMake；不得整体回滚 22 个提交 |
| filesystem | 已有整路径读写和 open/read/close；`read(handle,length)` 无 cursor，且没有 handle write |
| crypto | `ofsn_sha256` 已由既有 DSL→IR/IDL→Generator→C ABI→Botan Core 链交付；无需新增增量 Core/ABI |
| manifest | OFSL 与 OFSC 都使用 `ofsl-consumer-manifest@1` 字面版本，但当前结构不同；新增 `@2` 只会扩大迁移并形成第二真源 |
| OFSC runtime | 当前 resolver 仍返回 `runtimeExecuted=false`；provider 包完成后也不能单独宣称 OFSC 6.3 GO |
| Native loader seam | active `ts` target 走 WASM，`node/native_napi` 为 frozen；当前没有 active/default 的 TS/JS→Native C ABI 同步入口 |
| WASM | 本轮 Emscripten 链接等待，当前只标环境阻塞；不得声称 WASM 已通过或源码失败 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### exactSet [公开 exact-set]

公开 exact-set 固定为 OFSC 当前源中的 9 个 identity，不再把 source identity 数量误写为 ABI 符号数量。

| OFSC identity | 复用的 OFSL 能力 | 薄适配职责 |
|---|---|---|
| `node:fs#existsSync:path` | `ofsn_path_exists_with_auth` | path→受管 URI、布尔返回和错误转换 |
| `node:fs#readFileSync:utf8` | `ofsn_file_contents_read_with_auth` | 读取 bytes 并按 UTF-8 解码 |
| `node:fs#writeFileSync:utf8` | `ofsn_file_write_with_auth` | UTF-8 编码后整文件写入 |
| `node:fs#openSync:read` | `ofsn_file_open_with_auth` | 分配 adapter fd，保存 OFSL handle、URI 和 cursor |
| `node:fs#openSync:write` | `ofsn_file_write_with_auth` + `ofsn_file_open_with_auth` | 完成 create/truncate，再登记 fd |
| `node:fs#readSync:Uint8Array` | `ofsn_file_contents_read_with_auth` | 整文件读取后按 position/length 切片，复制到 buffer offset 并维护 cursor |
| `node:fs#writeSync:Uint8Array` | 带 auth 的整路径读写 | 在 fd 串行区内完成局部覆盖并维护 cursor |
| `node:fs#closeSync:fd` | `ofsn_file_close_with_auth` | 关闭并删除 fd 状态，拒绝关闭后使用 |
| `node:crypto#createHash:sha256` | `ofsn_sha256` | `update` 聚合 chunks；`digest('hex')` 调用 one-shot 并输出小写 hex；finalized 后拒绝继续使用 |

每次 filesystem I/O 都必须传可信 context；`readSync` 不使用每次从前缀读取的 handle read 来模拟非零 position。整文件适配只覆盖 6.3 required 子集；并发、原子性或大小上限不满足 RED 时立即停止并提 RFC。

### reuseChain [唯一复用链]

```text
既有 .ofsl.ts
  → 既有 Compiler / VerifyIRPass / IR / IDL
  → 既有 Generator / C ABI / Core / SDK 产物

OFSC BindingRegistry / V4→V5 / runtime
  → 薄适配状态与参数转换
  → 同步 native-c-abi loader seam（A1 待决）
  → 既有 C ABI / filesystem Core / Botan crypto Core

交付统一复用既有 SDK pack / materialize / manifest@1
```

薄适配包只做宿主 API 形状转换。当前文档不假定 TypeScript 可直接调用 Native C ABI；A1 必须先证明可复用的同步 loader/injection seam。不得为此恢复默认 Node target、引入临时 FFI、创建 sidecar 编译链，或复制 DSL、IR、IDL、registry、manifest、Compiler、Generator 与 Core。

### batches [批次]

- [x] **A0 基线与方案纠偏**：保存原方案备份，验证六天前基线，核对最近六天改动，修订本计划/RFC/Decision；完成后等待用户确认。
- [ ] **A1 RED 与接线 seam**：确认后补 9 identity、fd、分块 SHA、manifest@1、auth/no-fallback RED；证明同步 Native loader/injection，并定位现有 pack owner 的增量注册点。
- [ ] **B 薄适配实现**：只在 `packages/ofsl-sync-provider/` 实现状态与转换，复用现有 ABI；不得修改编译生成主链或 Core。
- [ ] **C 单一交付链接入**：由一个 owner 把包接入现有 build/pack/materialize/manifest@1；若现有注册点足够，只增加注册项和模板数据，不改核心循环。
- [ ] **D OFSC 集成与验收**：在 OFSC 修正 manifest 读取、V4→V5 绑定和真实 runtime 执行；完成 fresh/offline consumer、Windows Native 和可用宿主矩阵后才能判断 6.3。

### stopConditions [停止条件]

- 用户未确认本版方案时，停止在 A0。
- RED 证明薄适配无法满足 required 语义时，停止 B，提交最小 RFC；不得先改 DSL/Core/Generator。
- 仓库不存在可复用的 active 同步 Native loader/injection seam 时，停止 B 并提交最小集成决策；不得擅自启用 frozen Node target、增加 FFI 依赖或另建 sidecar。
- 现有 pack/manifest owner 不支持 standalone provider 的增量注册时，停止 C 并提交最小交付决策；不得另建 pack 或 manifest builder。
- 需要修改 Compiler/Generator 核心循环、manifest schema major、公共 C ABI、Runtime/PAL 公共面或新增模块依赖边时，停止并重新审计范围。
- 发现工作区含他人改动、Junction、冻结 candidate/receipt 或受保护 proof 时，保持原状并排除在本批之外。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| M0 原始版本确认 | fast CI、Windows Native 与 focused matrix 有真实退出码 | 已完成 | 基线记录，WASM 阻塞单列 |
| M1 纠偏方案待审 | 三份文档删除错误扩展前提 | 已完成 | Plan/RFC/Decision 待用户确认稿 |
| M2 RED/接线冻结 | 9 identity、auth、manifest@1、loader 与 pack 注册点可判定 | 用户确认后第一批 | focused RED 与接线决策 |
| M3 薄适配 GREEN | provider tests 通过且 Core/Compiler/Generator 未改 | M2 后 | provider package 源码与 GREEN |
| M4 单一交付链接入 | 现有 pack/materialize/readback 可复现 | M3 后 | tgz、manifest@1、readback |
| M5 OFSC 真实消费 | 9 identity 实际执行，生产结论另须 RFC-0026 通过 | M4 与跨仓授权后 | OFSC focused/consumer 证据 |
| M6 版本判断 | `runtimeExecuted=true`、宿主证据与 RFC-0026 安全门齐全 | 所需证据完成后 | 受限 GO/NO-GO |

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 触发条件 | 缓解 | 剩余边界 |
|---|---|---|---|
| fd 语义过度模拟 | 多 writer、外部并发、超大文件或严格原子性进入范围 | 先以 RED 固定 6.3 子集；fd 级串行；超出即停并提 RFC | 薄适配不自动等于完整 Node `fs` 语义 |
| 内存随输入增长 | `writeSync` 整文件改写或 SHA 多次 update | 明确上限/错误前先核对 OFSC workload；不得静默截断 | 若 required workload 不可接受，需新公共合同 |
| manifest 第二真源 | 手写 provider/bindings/assets 清单 | 只消费 canonical manifest@1；identity exact-set 留在 OFSC registry；产物由现有 pack 链生成 | OFSC parser 仍需跨仓修正 |
| 安全宣称越界 | 把 provider-smoke 或进程内检查称为 OS 隔离 | 保留 RFC-0026 独立门禁；验收报告写清 claim ceiling | 生产 Broker/OS 隔离仍未完成 |
| WASM 环境阻塞 | Emscripten 链接持续等待 | 单独保留日志，避免并发构建，后续在干净环境复验 | 本轮无 WASM 通过结论 |
| OFSC 自身链缺口 | provider 已有但 V4→V5/runtime 未接通 | D 批由 OFSC owner 实现和验收 | OFSL 单仓不能给 OFSC 6.3 GO |
| TS→Native seam 不存在 | active TS 仅走 WASM，Node N-API 为 frozen | A1 只核准现有 loader/injection；没有则停并提最小决策 | 不得把 package 存在误报为 Native 已执行 |
| standalone package 接线未证实 | 当前 pack descriptor 未展示 provider 注册入口 | A1 定位现有唯一 owner 的增量注册点；没有则停止 C | 不得以新 pack/manifest builder 绕过 |

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/baseline-preservation: 六天前基线只在独立 worktree 验证；不得 reset、stash、clean 或覆盖主工作区；bind=feature/baseline-verification
- policy/user-confirmation-gate: 本版三份文档更新后停止；用户明确确认前不得进入 RED 或产品实现；bind=feature/corrected-plan
- policy/exact-set-nine: 公开集合固定为 OFSC 当前 8 个 filesystem identity 与 1 个 SHA identity；不得虚构 7 FS symbols 或 3 SHA public entries；bind=feature/provider-thin-adapter
- policy/thin-wrapper-first: 首选在 adapter 内完成 fd/cursor/position/encoding/error 状态转换；RED 未证明不足前不得修改 DSL、C ABI、Core、Compiler 或 Generator；bind=feature/provider-thin-adapter
- policy/reuse-one-shot-sha: `createHash('sha256')` 在 adapter 聚合 chunks，并在 digest 时调用现有 `ofsn_sha256`；不得新增第二 crypto backend 或增量 SHA Core；bind=feature/provider-thin-adapter
- policy/canonical-manifest-v1: 只复用现有 `ofsl-consumer-manifest@1` 和 build/pack/materialize 链；不得引入 manifest@2 或第二 manifest builder；bind=feature/single-delivery-chain
- policy/loader-seam-gate: A1 必须先证明 active/default 可复用的同步 Native loader/injection seam；未证明前不得实现 provider，且不得启用 frozen Node target、增加 FFI 或 sidecar；bind=feature/native-loader-seam,feature/provider-thin-adapter
- policy/pack-registration-gate: A1 必须定位现有唯一 pack/manifest owner 的 provider 增量注册点；未证明前不得另建 pack 或 manifest builder；bind=feature/provider-pack-registration,feature/single-delivery-chain
- policy/auth-on-every-io: adapter 的每次 filesystem I/O 必须调用带 `_with_auth` 的现有入口并传可信 context；bind=feature/provider-thin-adapter
- policy/rfc0026-go-gate: 薄适配可独立开发，但生产 Provider、安全声明和 OFSC 6.3 GO 必须通过 RFC-0026；bind=feature/ofsc-runtime-integration

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/baseline-verification: partial: fast CI 和 Windows Native matrices 通过，WASM blocked; type=code; files=temp/baseline-051caa3d; tests=package.json,tests/framework/matrix-runner.mjs
- feature/corrected-plan: partial: 三份纠偏文档等待用户确认; type=doc; files=docs/_cross-module/plan,docs/rfc,docs/_cross-module/decision; tests=.openfsn/aiaudit,package.json
- feature/native-loader-seam: blocked: 同步 Native loader/injection 未决; type=code; files=ofsl/registry/sdk-targets.json,packages/ofsl-runtime; tests=tests/framework/matrix-runner.mjs
- feature/provider-pack-registration: blocked: provider 增量注册点未决; type=config; files=scripts/sdk,ofsl/registry; tests=packages/ofsl-consumer-kit/test,tests/ofstd/consumer
- feature/provider-thin-adapter: pending: 9 identity 薄适配; type=code; files=packages/ofsl-sync-provider; tests=tests/framework/matrix-runner.mjs
- feature/single-delivery-chain: pending: 接入现有 pack/materialize/manifest@1; type=config; files=scripts/sdk,ofsl/registry; tests=packages/ofsl-consumer-kit/test,tests/ofstd/consumer
- feature/ofsc-runtime-integration: blocked: 当前 `runtimeExecuted=false`; type=code; files=docs/_cross-module; tests=tests/framework/matrix-runner.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/baseline-fast-ci: pass: `051caa3d` 独立 worktree运行 `npm run ci:fast`，16 stages exit 0; covers=policy/baseline-preservation; reviewed=Codex-main; datetime=2026-09-26T19:31:05+08:00
- test/baseline-filesystem-native: pass: Windows Native filesystem build exit 0，C++ matrix 44/44 pass; covers=policy/baseline-preservation; reviewed=Codex-main; datetime=2026-09-26T19:31:05+08:00
- test/baseline-crypto-native: pass: Windows Native crypto build exit 0，C++ matrix 75/75 pass; covers=policy/baseline-preservation; reviewed=Codex-main; datetime=2026-09-26T19:31:05+08:00
- test/baseline-wasm: blocked: filesystem WASM 在共享 Emscripten 链接阶段持续等待并由本轮终止；无测试断言失败，也无通过结论; covers=policy/baseline-preservation; reviewed=Codex-main; datetime=2026-09-26T19:31:05+08:00
- test/thin-adapter-delivery: blocked: 用户尚未确认方案，未编写 RED、实现或消费者验收; covers=policy/user-confirmation-gate; reviewed=planning; datetime=2026-09-26T19:31:05+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

superseded；本方案记录被否决的薄适配路线，不再作为实现入口。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

仅保留审计轨迹；后续方案与开发门统一转到 Plan0005。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

薄适配会在 package/consumer 保存 mode、cursor、position、closed 和 SHA chunks，形成第二资源语义源；其 loader/pack seam 也未获证明。由 Plan0005、Decision0002 与 RFC-0027 取代。未开发产品代码。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 2026-09-27 1.6.0：本薄适配方案因形成第二资源语义与未证明 loader/pack seam 而 superseded；新入口为 Plan0005。
- 1.5.0 | 2026-09-26 | 基于六天前基线实测与 OFSC live source 纠偏：改为 9 identity 薄适配、复用 one-shot SHA 和原 build/pack/manifest@1 链；删除 manifest@2、3 个 SHA ABI、7 个 FS symbols、先行 Runtime/Broker 重构和第二生成链前提；增加用户确认门。
