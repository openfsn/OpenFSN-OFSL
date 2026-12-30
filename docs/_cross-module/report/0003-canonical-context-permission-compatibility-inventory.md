---
id: ofsl-canonical-context-permission-compatibility-inventory
protocol: aiep@1.0
template: ReportV1
type: doc.report
status: draft
module: _cross-module
version: "1.2"
datetime: "2026-09-28T04:42:18+08:00"
---

# title [canonical Context 权限兼容面事实清单]
> 要求：用一句话概括报告核心发现或结论。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围与边界 |
| `methodology` | 方法论 |
| `findings` | 发现 |
| `conclusions` | 结论 |
| `recommendations` | 建议 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan0006](../plan/0006-canonical-context-c-abi-cutover-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

记录当前权限接口、旧兼容分支及保留边界，作为 Plan0006 G0/A1 只读盘点和实施复核入口。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

2026-09-27 在 main HEAD `6bccbbe162dcf402b0dc0ee02ac5953d12aee304` 的大量既有 dirty 工作树中只读检查。用户决定删除 V1 权限兼容代码和维护旧行为的测试，同时保留全部模块及业务能力。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

负责 DSL、Generator、Runtime、测试、交付和独立审查的维护者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本报告是当前源码快照与拟议清理候选，不是生成输入、权限配置真源、版本结论、获批 RFC 或实施授权；最终接口以 G0 获批 DSL/IDL、owner/lifecycle 合同和 production V2 路由为准。

## scope [范围与边界]
> 要求：明确报告覆盖的系统、时间段、数据来源。列出不在范围内的内容。

覆盖 `ofsl/registry/modules.json` 启用模块、对应当前 IDL、C header 和列出的 Generator/Runtime/测试路径。当前快照有 122 个带 `attributes.requires` 的原始 IDL 函数；其中 `crypto.encrypt/decrypt/randomBytes` 三项 `action=delete` 且 `cSymbol=null`，故接口清单为 119 项。历史 candidate/receipt/manifest/baseline 与已有 dirty 证据仅只读；不盘点生产外部消费者、不宣称运行或发布验收。

**废弃权限接口与分支的已定位候选：** `scripts/generator/lib/emit-context.mjs:548-613` 双 `authCName/authorizedCName/authPrototype/authSignature`，`emit-context-c-abi-body.mjs:14-24,62-64` 无 auth shim，`operation-model.mjs:174-218,354-361` async 双原型，`emit-context-resource-lifecycle.mjs:28-40` destroy 后缀，`emit-context-native-exports.mjs:11-24` 与 `emit-context-v2-projection.mjs:817,837` 双导出，`generation-observation.mjs:497-500,718-720` 的 `permissionVariant`，`deferred-operation-model.mjs:56-93` 的旧 overload；`emit-context-async-operations.mjs:95-99` 只清理已关闭参数。模板只删 V1 分支：`generator/templates/cpp_sdk/sdk.hpp.ejs:131-187`、`sdk.cpp.ejs:57-731`、`dto.hpp.ejs:12-46`、`generator/templates/ts_sdk/sdk.ejs:18-78`；`ts_sdk/package.json.ejs:22-63` 合并重复条件。以上均是未来代码审查范围，本轮不删。
## methodology [方法论]
> 要求：说明调查或分析采用的方法、工具、数据来源与验证手段。确保结论可复现。

### inventoryMethod [清单方法]

按 live registry 读取每模块当前 IDL，提取 `module/service/function/idlVersion/cSymbol/requires`；用 C header 与调用路径交叉核对旧名称。临时枚举位于项目 `temp/plan0006-doc-audit-20260927T122517043Z/live-permission-inventory.json`，仅供本次复核，清理后报告中的列表不作为动态验收常量。G0/A1 必须重跑 live 读取。`${cSymbol}_with_auth` 指当前同源派生旧名。

**入口和门禁证据：** `scripts/compiler/compile-dsl.mjs:226-229` 的单模块/单文件缺省仍为 V1，与 `scripts/generator/lib/load-idl.mjs` 只接 V2 冲突；须在共同入口修复。`listCurrentIdlModuleNames` 只列 V2，会漏 10 项旧 header `_with_auth`；退出检查必须合并 current IDL、旧 header 和真实调用。已有 V2 拒绝 V1/test_fixture 负例保留。`scripts/release/extract-baseline.mjs:140-196` 已校验 WASM 二进制，后续复用；真实 Native 导出 exact-set 仍需与 artifact digest 绑定。

### blockingEvidence [阻塞证据]

本轮 scoped `aiaudit audit --only docs/_cross-module/plan/0006-canonical-context-c-abi-cutover-plan.md --for-agent --json` exit 1，唯一 failure 为 `code-anchor.anchor-regression`：`ofsl-ofstd-v0-2-0-numeric-math-binary-plan#resource-handle-lifetime` 全局缺失。HEAD 的 `emit-context-c-abi-body.mjs:1` 与 `emit-context-resource-lifecycle.mjs:1` 有该锚点，当前既有 dirty 改动移除了它。Plan0025 仍在且被引用，不得删文档、伪造锚点或降门禁；28KB 是容量 warning，未实际触发 commit hook。

后续 live-source 复核确认三个额外停止门：其一，架构/RFC 的首发 product/C ABI `1.0.0`、IDL/IR schema `2.0.0`、历史 `2.0.0` report/candidate 和外部采用事实是不同轴，本地无 tag 不足以判定未采用；其二，当前公共 filesystem header 未表达统一 service/module owner，不能把借用 auth 当 owner；其三，Compiler 单文件/单模块缺省 V1、Generator 只收 V2，且 profile 可从已生成 IDL 推断，存在循环真源。以上事实须由 Plan0006 G-1、G0-V、G0-3A/G0-3B 先收口。

本轮再次逐项以 `cpp/c_api/*.h` 核验 109 个 currentV2 操作：每项现有无 auth `cSymbol` 声明及同基名 `_with_auth` 声明均可检出。附件的 `observedOldHeaderSymbol`/`observedOldAuthHeaderSymbol` 是此时旧头事实；`disposition` 是拟议迁移处置，完整新 prototype 仍待 G0 冻结。

附件 `disposition`：`keep-cSymbol-auth;drop-old-pair` 保留业务/`idlCSymbol`，替换签名并删除旧对；`keep-business;G0-freeze-V2;drop-old-pair` 保留 V1 业务，待 G0 冻结 V2 后迁移，禁止猜符号。

### managedEditNotes [受管编辑记录]

既有受管 CLI 的 H3 定位、2000 码点限制及限点回退已记录在[审计日志](../../root/log/0001-canonical-context-plan-audit.md)；每次回退后须重跑 `doc diagnose`，`refresh-proof` 不等于 audit PASS。
## findings [发现]
> 要求：按重要性排列报告的核心发现。每条发现应有数据或证据支撑。

**改造接口：** 当前 IDL 的 109 个 currentV2 权限业务操作分布如下。每项业务及其 `cSymbol` 均保留；G0 后只删除旧权限变体。完整逐项 `service/function/cSymbol/requires/旧 header` 映射见 [只读审计附件](./0003-canonical-context-permission-interface-inventory.json)，附件不是生成输入或权限真源。
- `crypto` (64)：aes256GcmEncrypt、aes256GcmDecrypt、aes256CbcEncrypt、aes256CbcDecrypt、sha1Legacy、sha224、sha384、sha512、md5Legacy、ripemd160Legacy、fipsSha3224、fipsSha3256、fipsSha3384、fipsSha3512、keccak256、hmacSha256、hmacSha512、cmacAes128、cmacAes256、hkdfSha256、hkdfSha512、pbkdf2Sha256、pbkdf2Sha512、argon2idDerive、aes128GcmEncrypt、aes128GcmDecrypt、aes128CbcEncrypt、aes128CbcDecrypt、aes192GcmEncrypt、aes192GcmDecrypt、aes192CbcEncrypt、aes192CbcDecrypt、aes128CtrCrypt、aes256CtrCrypt、aes128CcmEncrypt、aes128CcmDecrypt、aes256CcmEncrypt、aes256CcmDecrypt、chacha20Crypt、poly1305Mac、chacha20Poly1305Encrypt、chacha20Poly1305Decrypt、constantTimeEqual、rsaGenerateKeyPair、rsaOaepEncrypt、rsaOaepDecrypt、rsaPkcs1v15Encrypt、rsaPkcs1v15Decrypt、rsaPkcs1v15Sign、rsaPkcs1v15Verify、rsaPssSign、rsaPssVerify、ecGenerateKeyPair、ecdsaSign、ecdsaVerify、ecdhDeriveSharedSecret、ed25519GenerateKeyPair、ed25519PublicFromPrivate、ed25519Sign、ed25519Verify、x25519GenerateKeyPair、x25519DeriveSharedSecret、eciesEncrypt、eciesDecrypt
- `filesystem` (11)：open、read、close、readFile、writeFile、exists、stat、listDirectory、remove、copy、move
- `logger` (1)：logWrite
- `network_capability` (1)：info
- `network_dns` (1)：resolve
- `network_http` (6)：execute、open、write、read、info、cancel
- `network_server` (7)：listen、accept、listenerInfo、read、write、sessionInfo、close
- `network_tcp` (4)：connect、read、write、info
- `network_udp` (4)：bind、read、write、info
- `network_websocket` (5)：connect、read、write、info、close
- `platform` (5)：runtimeInfo、systemInfo、ramInfo、cpuList、capabilityList

**V1 业务接口：** Composite 2、Storage 5、Language 3 项仍无 IDL `cSymbol`；旧 header 基名及 `_with_auth` 均见附件。业务保留，最终 V2 名称和 auth 参数位置须经 G0 正式 DSL/RFC 冻结，不能由旧头反推。
## conclusions [结论]
> 要求：基于发现得出的结论。结论必须由发现直接支撑，不做无据推断。

当前 119 是只读审计快照，不是固定验收常量：109 项已有 V2 `cSymbol`，10 项 V1 尚无正式 V2 `cSymbol`；两者合计是兼容面迁移覆盖，不是 119 项新增功能。所有现有模块和业务操作均须保留。10 项 V1 必须先经现有 DSL→IR/VerifyIRPass→IDL→Generator 主链迁到正式 V2，不新增转换器或第二编译链。

**保留与 G0 未决：** `Composite.projectProfile/maybeProfile`、`Storage.init/secureSet/secureGet/secureRemove/secureClear`、`Language.registerMessages/setLocaleState/trans` 的旧头符号与权限变体均见附件，10 项业务保留；旧头名称不是 V1 IDL 的 `cSymbol` 真源。G0 须从获批 DSL/RFC 冻结 canonical 签名语法、owner/auth 位置并机器展开/readback，不能预猜 auth 首参；RFC-0027 仍 proposed。`Crypto.sha1Legacy/md5Legacy/ripemd160Legacy` 是 currentV2 业务操作，`Legacy` 名称不代表 V1 权限兼容层。`callNoHandleWithAuth` 等内部 helper 也不等于公开旧 ABI，禁止凭字符串全仓删除。
## recommendations [建议]
> 要求：基于结论提出的可操作建议。每条建议应指明责任方和优先级。

P0 本批仅推进 Plan0006 的 canonical ABI cutover 与 `ABI_GREEN`：先闭合 dirty 基线、版本五轴、签名/owner/auth 冻结和 production V2 入口；10 项 V1 通过现有 Compiler 主链迁到 V2，再对 109 项 V2 与 10 项 V1 这一迁移覆盖面执行单一 Generator 切换。保护 GREEN、canonical RED、调用迁移和生成产物 readback 都服务于该 ABI 验收，不另建编译器或权限配置。P1 `ABI_GREEN` 只判定唯一 `cSymbol`、签名/参数顺序、调用与生成/导出面的收敛及业务保留。P2 Plan0005 filesystem/SHA 产品实施在 `ABI_GREEN` 后作为独立批次；功能、安全、OFSC runtime 和 release 各自形成后续结论，不作为本批前置或阻塞。历史证据不删改。

**整文件删除候选：** `tests/generator/CheckStoragePermissionGenerator.mjs:50-344` 仅在有效 allow/deny/empty-requires 断言迁入通用 suite 后整文件及入口删除。**分支删除候选：** `tests/generator/batchCGeneratorCAbiFixture.test.mjs:40-98` 删 V1 断言，将 `method_value` fixture 改 `generated_core_anchor`，保留 V2 readback/碰撞。**必须保留：** `directStatusCoreBinding.test.mjs`、`currentIdlGenerationScope.test.mjs` 的 V1 拒绝负例（10 项迁完改 synthetic V1 输入）与 `tests/migration/v2` 旧面缺失检查；安全正负例和资源生命周期向量迁移保留。composite 旧 six-target/product-delivery-gap 脚本需逐个复核，不能只按 frozen 名称删；`*.v1.schema.json`、`manifest@1` 不属本次删除。

**Runtime 候选：** `scripts/generator/lib/emit-context-sdk-methods.mjs:172` 旧 handle WASM body、`emit-context-node-addon.mjs:38` 的 `LegacyBytes` 先迁 caller 再删；`packages/ofsl-runtime/src/index.js:400-427,461-632`、`index.d.ts:299-320` 按引用清旧便利 API。保留 `callNoHandleWithAuth`、`callBytesVector`、`createHandle/destroyHandle` 及 V2 typed/async/resource 通道。历史普通文档只有门禁定位、引用迁移后才最小删除；冻结 receipt/candidate/manifest/baseline 和 dirty 证据不删。

整删前还须迁移 `CheckStoragePermissionGenerator.mjs` 中“拒绝和 scope 检查先于 Core 调用”及 `owner_state` 生命周期的有效静态断言；后续真实运行态 allow/revoke 是新增验收，不冒充该文件现有测试。
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

只读事实清单草案；Plan0006 G-1/G0 尚未批准，保护基线未恢复，产品迁移未开始。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

供 Plan0006 canonical ABI cutover 与独立审查核对 119 项迁移覆盖、单一 Compiler/Generator 边界、G0 前置和 `ABI_GREEN` 验收边界。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

已枚举 109 项 V2 与 10 项 V1 业务操作；119 是迁移覆盖面而非新增功能。10 项 V1 只经现有 Compiler 主链迁到 V2；当前批次限定为 Plan0006 canonical ABI cutover 与 `ABI_GREEN`，Plan0005 filesystem/SHA 实施及功能、安全、OFSC runtime、release 验收后置。未进行产品编辑、构建、重生成、产品测试或正式验收。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.2 | 2026-09-28 | 将当前批次收敛为 canonical ABI cutover 与 ABI_GREEN；明确 119 为 109 V2 + 10 V1 的迁移覆盖、V1 使用现有 Compiler 主链，并将 Plan0005 与后续 claim gates 后置。
- 1.1 | 2026-09-28 | 增补 dirty 基线、版本五轴、owner/auth、production V2 路由与分层验收事实，并固定 10 项 V1 先迁 V2 的实施顺序。
- 1.0 | 2026-09-27 | 建立 current IDL/旧 header 权限兼容事实快照与后续删除候选。
