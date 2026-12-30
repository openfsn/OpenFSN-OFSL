---
id: ofsl-rfc-0032-wasm-instance-pure-resource-teardown
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: accepted
module: _tooling
version: "1.0.0"
datetime: "2026-10-20T16:44:57.269Z"
---

# title [WASM 实例级纯计算资源显式回收与共享缓存失效范围的公共合同决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

通过实例级显式 teardown 回收纯计算资源，保留既有 Core 生命周期权威及独立文件安全准入。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `decision` | 决策 |
| `alternatives` | 备选方案 |
| `consequences` | 影响评估 |
| `structuredRules` | 约束规则 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL Runtime/PAL 规范](../architecture/SPEC-Runtime-PAL.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

为 Plan0048 G4 提供已批准的 Runtime 公共面，避免已放弃的 SHA 状态持续占用配额。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

2026-10-21 用户明确批准实例级 OfslWasmModule.teardown(): Promise<void> 合同。现有 Runtime moduleCache 按模块和 URL 共享实例；SDK 资源回收仍由唯一 C++ Core 管理。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

Runtime、Compiler/Generator、Core 与 SDK 维护者及正式包消费者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

仅 WASM 实例的纯计算资源存活与关闭；不批准 RFC-0031 的可信身份、文件授权、撤权或提交合同，不新增服务、权限或公开 SHA destroy/dispose/finalizer。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

| 项目 | 已批准合同与论证 |
|---|---|
| 公共入口 | `OfslWasmModule.teardown(): Promise<void>`，实例级 owner；同实例调用者共享存活及配额，关闭后一并失效，独立 instance 互不影响，避免虚构 consumer 隔离。 |
| 状态 | active → closing → closed；进入 closing 同步拒绝新调用，既有在途调用正常 settle、不取消不重放，随后清理纯计算资源。关闭后业务调用本地以既有 `-4` 拒绝且不下穿 C ABI。 |
| 清理 | 仅由正式 DSL/IR/IDL/Generator 明示的无敏感权限 cleanup 下穿唯一 Core；不以方法名推断终态，不建立第二资源存活权威。禁止敏感 close/flush/commit，不销毁借入 Context。 |
| 错误与幂等 | 并发关闭共享进行中的 Promise；首次清理错误保留并继续清其余资源，最终 closed；closed 重复关闭幂等成功。使用既有 OFSLError，不新增全局错误码。 |
| 缓存 | 关闭仅移除仍指向自身的缓存项，不误清后来替换实例；重载获得新实例。并发加载同键去重，失败不污染后续加载。 |
| 兼容 | 旧调用保持 active 行为；显式实例关闭属于调用者责任，不自动执行、不依赖 GC；Native RAII 保持原链。 |

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

拒绝模拟 consumer 私有关闭：现有共享实例和 Core 配额并未区分 consumer，JS 层伪隔离会误销毁或泄漏。独立 consumer 需要独立 instance。拒绝无限历史 handle 清单：终态只由 Core 与明示契约决定。

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

为 abandoned 计算资源提供明确回收点，同实例失效边界可测试，双轨仍复用唯一 Core。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

关闭共享实例会影响同实例所有调用者；尚未完成的调用会延迟关闭，调用者须避免持续创建新工作。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

测试新调用拒绝、在途等待、重复关闭、异常继续清理、共享缓存和独立实例；不得以 mock 单项通过替代正式 SHA/WASM 与包消费验收。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/instance-owner: teardown 仅关闭所属 WASM 实例的纯计算资源，禁止敏感 I/O、借入 Context 销毁及第二生命周期权威。

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted：用户于本轮明确批准以上实例级合同；批准不代表实现或验收通过。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

沿既有正式生成链实现实例级 teardown 并完成对应定向与真实消费验证。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

合同已批准，实现与验收进行中；RFC-0031 保持 proposed，文件安全及条件服务仍单独准入。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0.0 | 2026-10-21 | 根据用户明确批准记录纯计算实例级 teardown 合同。
