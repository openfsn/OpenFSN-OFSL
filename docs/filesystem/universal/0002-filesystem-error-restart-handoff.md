---
id: ofsl-filesystem-error-restart-handoff-20261102
protocol: aiep@1.0
template: UniversalV1
type: doc.universal
status: active
module: filesystem
version: "1.0"
datetime: "2026-11-01T21:34:16.106Z"
---

# title [OFSL 文件错误公开合同完成验收后的重启主线目标交接提示词和经验教训]
> 要求：用一句话概括文档核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

供重启后核对本批真实交付，再推进最新版本剩余主线；不重复已经完成的重验。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| parent | 本批公开合同 |
| overview | 交接范围 |
| mainContent | 可直接粘贴的目标与经验教训 |
| appendix | 证据和保护边界 |
| currentStatus | 恢复时的核验入口 |
| versionHistory | 交接记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[文件公开错误合同](0001-filesystem-public-error-contract.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

避免重启后遗失主线、重新误跑旧版本或混淆源码验收与固定包验收。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

用户要求补齐 OFSL 阻塞 OFSC 的文件错误合同，随后要求新代理提交全部变更，直接清理无用文件与 temp，不归档、不迁移；十分必要的原件先保留。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

接手续办 OFSL 的 AI、维护者，以及仅需了解 producer 状态的 OFSC AI。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

只处理 OFSL。OFSC 升级、源 fd/generation、源错误映射与接入验收归 OFSC 自己的 AI。用户已纠正 2.0.0 过时，不再继续其开发；保护原有冻结证据与仍被消费的 2.8.0。

## mainContent [正文]
> 要求：写出本文档的主体内容。必须围绕文档目的展开，至少包含核心事实、关键步骤、设计说明、决策依据、结论或可执行要求中的一种；不要只写占位句、泛泛背景或跳转到参考文档。

当前Source、固定包及三项正式proof分列见附录；下节保留本次实际经验。

### lessons [为什么验收拖得很久及下次改进]

1. 先执行重CI、后定稿夹具与正式证据绑定，导致部分已经通过的Source记录失鲜；早期focused proof未包含目标Plan也不能直接closeout。下次先把方案、批准、候选、命令、绑定范围与环境口径补齐，再集中验收。
2. 把累计CI预算与单模块预算混在一起。2.8.0历史总耗时约17.7分钟已超过15分钟包装器，固定60分钟也会随能力增长失效。本批改为原full无累计cap、实际单元预算保留，r7实际约30.5分钟通过。
3. 执行环境处理不够早：CODEX_TOOL_CALL_ID每调用变化、PKG_EXECPATH、PowerShell7/.NET10空串与null、layout JSON表示、npm消费选项，都影响严格身份。r7保留两个实际npm_config键为字符串true，未放宽未知变量摘要。Source隔离夹具误继承full layout另造成一次正式失败。
4. Windows taskkill/CIM曾独立复现调用取消和配额违规；串行测试并未独自解决。用户授权重启Winmgmt后原预算17/17及full原失败组127/127通过。PS5读取UTF-8无BOM恢复脚本先解析失败，改用已有PS7执行原脚本才成功。不能把环境失败改成产品成功，也不能降低残余unknown断言。
5. 多AI资源协调和容量发现过晚。共享D盘最终不足几十KiB，其他项目出现C1085，OFSL也出现ENOSPC；部分WASM超时与资源压力的逐项因果未完全证实。本批仅回收自有可重建CMake对象约595MiB，并在确认的错峰窗口保持原60秒预算通过。以后重负载前核容量/负载，直接回复已授权协调链，结束即报。
6. 普通格式和防御性重复检查也消耗时间。受管writer保留的文末空行不是产品行为缺陷，不能因此重开全产品验收；适用硬门禁仍必须通过。后续只追加被新修改、真实失败或具体未决问题触发的检查，严格区分本机功能、正式命令收口、固定包、全平台安全和发布。

7. 治理前置和受管模板安排过晚。受保护AIAudit配置须先纯治理baseline再业务审计，本次到收尾才处理，增加了事务和证据时效核验。新交接未先逐字复用模板guidance及槽位上限，也造成无效预览。以后先核正式模板/恢复命令，长提示词放附录，失败恢复同一session；不把工具预期拒绝当BUG。

8. 到提交前才核对AIAudit对feature.files的精确文件要求和commandInvokesTest的直接Node入口限制，先后重复刷新三proof仍未消除8项绑定阻断。目录不能直接等同展开后的scope文件，full包装器的真实通过也不会自动变成四个文件的直接凭证。下次先用正式审计验证登记合同，再集中正式验收；门禁拒绝时先查合同，不盲目重复已通过测试。
## appendix [附录]
> 要求：放置长 JSON、数据表、规范原文、代码块等不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### nextChatPrompt [新对话目标提示词]

~~~text
请接手 OFSL，工作目录 <repo-root>。先读 AGENTS.md、.codex/config.toml、.codex/hooks.json、docs/development/README.md、本交接和 filesystem Plan0005；架构或正式验收结论按项目入口追加架构正文及相关 SPEC/META。不要把索引当全读清单。

主线：
1. 先核对实际 branch/HEAD、dirty/index、openfsn.package.json 和 PATH 中的工具。交接时产品配置为2.8.1，以最新版本源为准；2.0.0不再开发。OFSC仍固定消费2.8.0，不能因上游更新自动切换它。
2. 文件错误合同已实现，r7 full 33阶段全部实跑、无复用/漏项，1827519ms；r13严格读回、Source/Provider和固定包Native/Browser三项proof及首次closeout通过。但npm run audit随后仍有8项done-code-test-proof-unverified，正式feature关联未闭合，本批最终验收尚未完成。当前提交应为重启检查点，不能因三proof通过或Git已提交而称整体验收完成。
3. 主线先完成filesystem Plan0005的受管feature绑定：files改为真实受影响精确文件；按当前AIAudit合同，为4项工程测试登记直接node --test入口并绑定相应源码，保留全部原测试和断言。先把登记/范围定稿并独审，避免反复使proof失鲜。现有config/ofslAcceptanceCommands.cjs是r7的5阶段实际输入，变更会影响相应CI身份；严格读回仍匹配才复用，失效时按原入口处理真实受影响门禁，不手改CI或降低freshness。补齐有效proof、closeout和正常audit/hook后才能标本批最终验收完成。之后再由开发索引定位Plan0042/0045产品主线、Plan0046分发配置和权限/宿主所属计划。
4. 分开列清 OFSL 自身剩余工作与 OFSC 接入验收。已知范围外缺口包括：完整跨平台/真实隔离与安全验收、full元数据闭包与既有条件跳过、正式npm/release，以及各模块所属计划未闭合能力。具体未实现项必须读实际owner计划/源码确认，不编造清单。OFSC接入交它自己的AI，本聊天不改OFSC。

必须遵守：
- 受限.ofsl.ts是接口唯一书写面；沿原Compiler发射IR/IDL，再由Generator生成。Native/WASM共用Core，C ABI唯一稳定边界；active SDK仅ts/cpp_sdk，不恢复退役target、alias或fallback。
- 保留本批公开错误合同：模块错误按生成code/宏判断；授权/owner/generation拒绝的全局-9不能猜成OS错误；已实际尝试close的终态、首错、写入不保证回滚和缓冲区参数边界按专题手册。
- 总构建/full CI不设固定累计cap；只限制真实模块、SDK、平台执行单元。保留既有Native/WASM/TS及清理预算、断言和门禁。full仅用npm run ci；先冻结必要实现/夹具/环境口径，再集中跑所需完整链。普通文案不追加产品运行测试。
- 全局aiaudit交接时实际0.1.81，只用PATH正式入口；受管文档用doc create/update/closeout，核对ok/valid/applied/receipt等业务字段。不能手改receipt、重签旧CI或用refresh-proof冒充managed apply/验收。
- full严格读回使用该次实际环境与布局；Source隔离夹具使用自己的显式输出根，不能继承full固定输出layout。未知环境变量仍严格入摘要，不为绿灯扩张过滤。
- 子代理绝不重复使用。按AGENTS指定模型；独立审计必须新建、不继承实施上下文。主代理负责整合和真实结论。本批用户特别要求派新子代理提交全部变更；不绕过正常hook，不push/PR/发布/部署。
- 不reset/clean/stash或覆盖dirty；不写外部Junction目标。版本产物固定到明确版本/候选，当前2.8.0和2.8.1固定R保持可用。OFSL_TEST_BOTAN_BUILD引用2.8.0目录中的同版Botan3.7.1依赖，不等于混用旧OFSL产品。
- 用户要求无用临时文件直接删除、不归档、不迁移；唯独必要冻结/验收原件原地保留。不要沿链接删除外部目标，也不要把“旧版本不开发”当删除冻结Source/A/B的授权。删不掉的给经过绝对路径核验的具体命令。
- 用户已要求直接回复本次OFSUI/OFSC资源协调消息。现有协调链可直接通报状态和负载，不要只在当前chat写回复等对方读取；这不授予跨仓修改权限。

重启后优先核验：
当前提交及Plan收口、必要保留原件可读、磁盘余量、CIM/taskkill能力、实际工具版本和仍运行的任务。只把相关输入变化导致的证据失效范围重验；不为“再稳一点”重复全部流程。已授权且范围内的真实问题持续完成修复、回归、独审和验收。
~~~

### evidence [必要证据与保护]

- 本批唯一方案和验收记录：[filesystem Plan0005](../plan/0005-filesystem-public-error-contract-plan.md)。
- 固定交付：dist/releases/2.8.1，26契约单元、13profile、25消费包，状态local-build-delivery。receipt仍绑定r4，executionMetadataComplete=false/partial=true及三个条件skip原样保留，不称npm或release GO。
- 当前Source：temp/ci-execution-2keMHp/execution.json；首次引用由原owner生成，SHA-256为82f833ef62ddd57ae044133cdb018618d86d52bcad6dac462b4da73c2f1117da。
- r13通过proof（随后feature关联audit仍失败；历史对象，不代表检查点最终验收）：full a4017e53c6d91bce935a0d57e6eeb23e68a8f466b879393d9259b36771c3eeab；Source/Provider b943bec4e3fe4739ad6b97ac2a964f4afe5566fa744864e076dfee2f7a318a23；公开SDK 4be0932e8858e0e01e7e26fdf743d3449e82413032788723d5872a625c02b115。原件位于.openfsn/aiaudit/TrustLoop/AcceptanceProofs，最终有效身份统一查Plan。
- 已知原工程风险：生产cpp-instrumented-build helper未改，首次taskkill status128等待根close仍不能证明所有独立管道后代退出；本批没有宣称修复该既有隔离缺口。
- temp/p59s、temp/p60s为既有冻结Source，p60s含Plan0045引用的A3/B2原件；必要原件按本次清理例外留原地，不再开展2.0工作。清理后实际保留范围和删除失败命令由最终回执说明。
- 2.8.0 receipt SHA-256：9310a09dc23751ca6230ec74d964b668d9c61c427e5130063b5d786c7bac56ad；2.8.1：74d655720d00cea5020082bc744e8b10583fc32062c57868c7f4a3d9ae3817f1。

纯治理基线本地提交：f29eebfe5bfc14c7d00604fa35a5bbc5851fd8c6，仅AiAudit.config.js，正常pure-governance hook通过。业务提交和最终证据以本文件所在提交及Plan为准。
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

重启检查点：实现及行为证据通过，正式feature关联仍未验收完成。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

先核对检查点提交与清理结果，再修复Plan0005的精确文件/直接测试凭证关联并完成正式验收。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

r13三proof/首次closeout通过后，正常audit仍拒绝8个code测试关联。已把4个code feature如实标partial以保存未完成工作；交接不声明最终验收。全部变更提交和必要原件保留以实际Git与清理回执为准。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0 | 2026-11-02 | 汇总重启目标、必要证据、规范、清理边界及本次验收经验。
