---
id: ofsl-filesystem-public-error-consumer-contract
protocol: aiep@1.0
template: UniversalV1
type: doc.universal
status: active
module: filesystem
version: "1.0"
datetime: "2026-11-01T19:00:00+08:00"
---

# title [OFSL 2.8.1 同步文件公开错误编码和关闭生命周期及 Native/WASM 消费合同手册]
> 要求：用一句话概括文档核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

按同版生成错误码区分失败阶段与原因，并明确授权和关闭终态。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| parent | 消费总手册 |
| overview | 范围与读者 |
| mainContent | 规范化错误合同 |
| appendix | 消费及验证边界 |
| currentStatus | 本批状态 |
| versionHistory | 记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL 包与库消费者手册](../../root/universal/0004-ofsl-package-consumer-handbook.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。



### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

公开同步文件失败的操作、规范化原因、关闭终态和消费者责任；不要求消费者读取 Core 源码或解析错误文本。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

OFSC 6.3 源文件接口接入需要区分 OS 文件失败与 OFSL 授权拒绝。本批以原 C ABI status 和 OFSLError 四字段合同补齐模块错误。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSC 编译器与 Runtime 维护者、C++ 和 TypeScript SDK 消费者及可信宿主集成者。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

适用 2.8.1 七个受管同步文件入口；旧 2.8.0 固定产物保留。本文是 DSL/生成公开头的读者投影，不定义第二错误注册表，不表示 OFSC 接入、跨平台安全或正式 release 已完成。

## mainContent [正文]
> 要求：写出本文档的主体内容。必须围绕文档目的展开，至少包含核心事实、关键步骤、设计说明、决策依据、结论或可执行要求中的一种；不要只写占位句、泛泛背景或跳转到参考文档。

### filesystemErrors281 [2.8.1 同步文件公开错误合同]

2.8.1 在原七个受管同步文件入口公开下表。错误唯一来自 DSL，经 Generator 生成公开 ofsn_filesystem.h 宏及 Runtime 查询；本表是该版本合同的读者投影。宏名为 OFSN_FILESYSTEM_ERR_<操作>_<原因>，表中数值为 OFSLError.code；“—”表示未声明组合，不允许按偏移自行构造。原 NOT_FOUND=-8001、ALREADY_EXISTS=-8002 保留供原接口使用。消费者只按 code/生成宏分支，不解析 name/message，也不把它们转换为路径或系统错误原文。

| 规范化原因 | OPEN | READ | WRITE | CLOSE | STAT | FSTAT |
|---|---|---|---|---|---|---|
| NOT_FOUND | -8033 | — | — | — | -8161 | — |
| PARENT_NOT_DIRECTORY | -8034 | — | — | — | -8162 | — |
| IS_DIRECTORY | -8035 | -8067 | -8099 | — | — | — |
| ACCESS_DENIED | -8036 | -8068 | -8100 | — | -8164 | -8196 |
| OPERATION_NOT_PERMITTED | -8037 | -8069 | -8101 | — | -8165 | -8197 |
| BAD_DESCRIPTOR | -8038 | -8070 | -8102 | -8134 | -8166 | -8198 |
| INVALID_ARGUMENT | -8039 | -8071 | -8103 | — | -8167 | -8199 |
| NO_SPACE | -8040 | — | -8104 | — | — | — |
| READ_ONLY_FILESYSTEM | -8041 | — | -8105 | — | — | — |
| TOO_MANY_OPEN_FILES | -8042 | — | — | — | — | — |
| FILE_TABLE_FULL | -8043 | — | — | — | — | — |
| OUT_OF_MEMORY | -8044 | -8076 | -8108 | — | -8172 | -8204 |
| BUSY | -8045 | -8077 | -8109 | — | -8173 | -8205 |
| IO | -8046 | -8078 | -8110 | -8142 | -8174 | -8206 |
| NAME_TOO_LONG | -8047 | — | — | — | -8175 | — |
| UNSUPPORTED | -8048 | -8080 | -8112 | — | -8176 | -8208 |
| TOO_MANY_LINKS | -8049 | — | — | — | -8177 | — |
| FILE_TOO_LARGE | -8050 | -8082 | -8114 | — | — | — |
| ALREADY_EXISTS | -8051 | — | — | — | — | — |
| INTERRUPTED | -8052 | -8084 | -8116 | -8148 | -8180 | -8212 |
| UNCLASSIFIED | -8053 | -8085 | -8117 | -8149 | -8181 | -8213 |

## appendix [附录]
> 要求：放置长 JSON、数据表、规范原文、代码块等不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### filesystemErrorLifecycle281 [错误传播与关闭边界]

操作是实际失败阶段，整文件 readSync/writeSync 也可能返回 OPEN 或 FSTAT 错误；未知系统条件保守返回该操作的 UNCLASSIFIED。Windows NTSTATUS、Win32 和 WASM errno 只在 Provider 内转换，错误对象仍只有静态 module/code/name/message，无原始 OS 数值、路径、URI、句柄或 token。

existsSync 对缺失、父组件非目录及访问/授权拒绝按布尔合同返回 false；其它错误继续传播。readSync 对目录返回 READ_IS_DIRECTORY；只读打开目录后读取同样拒绝，写打开在截断前返回 OPEN_IS_DIRECTORY。参数合法的只读文件句柄写返回 WRITE_BAD_DESCRIPTOR，不修改文件。writeSync 的 bufferLength 必须等于实际传入字节数，offset/requested 仅选择其中范围；不匹配返回全局 OFSN_ERR_INVALID_ARG（-2），未进入真实写入，不能将其当作只读操作码。OFSL 的 w 模式维持原可读写句柄合同，源 Node w 的只写限制须由 OFSC 的源 fd 层维护。

成功 close 与声明的 CLOSE_* 错误都终结本次资源；首次错误原样抛出，SDK 清空 handle/token，重复 close 本地幂等，后续 I/O 本地返回 -4。关闭前鉴权/撤权/owner 失败保持资源，不能把全局 -9 翻译成 EBADF/EACCES，也不能盲重试已尝试的 OS close。OFSC 对其源 fd 表、已关闭代数和受支持源错误等价负责。

Node 22.14.0 Windows 实测：父组件为文件的 readFileSync 报 ENOENT/open；OFSL 的 Windows/WASM Provider 可明确给出 OPEN_PARENT_NOT_DIRECTORY。该源平台差异须在 OFSC 明示转换，不能改变 OFSL 码义。稀有 OS 故障的受控传播测试与真实 OS 正常关闭分列，未伪称真实磁盘/句柄故障。

2.8.1 本机固定入口为 dist/releases/2.8.1，包含25个消费包与13组profile SDK。公开C++ DLL及真实Browser WASM七接口功能检查已通过；最终Source工程验收、独立审计及受管收口以 filesystem [Plan0005](../../filesystem/plan/0005-filesystem-public-error-contract-plan.md) 的正式记录为准。旧2.8.0原件保留；本合同不代表OFSC接入、生产强隔离、其他平台或npm发布完成。

Native 消费生成 ofsn_filesystem.h 中的 OFSN_FILESYSTEM_ERR_* 宏；TS 直接比较同版表列 code。错误 name/message 仅为静态诊断。真实授权、资源 URI 和 Provider 由可信宿主绑定，不允许用进程名、PID、SID 或自报 identity 代替。

多 profile 的 Native DLL 各有独立 Runtime；一次授权域中的 policy、authority、context 和 filesystem 入口必须来自同一物理实例。不要把 ofstd/numeric DLL 的同名 C ABI 与 filesystem token 拼接；Version/ofstd 与文件宿主可分别在独立进程验证。

整文件 readSync/writeSync 在成功 I/O 后显式关闭；关闭失败原样返回 CLOSE_*，不发布输出/count。写入可能已经发生，错误不保证磁盘回滚，消费者不可据此盲重试。若 I/O 与关闭都失败，保留先发生的 I/O 错误。
## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。



### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

本批合同、固定2.8.1及公开双轨SDK功能检查已形成，最终验收记录归所属计划。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

供消费者固定同版包、SDK与平台资产；由OFSC owner完成源API校验、错误映射和接入验收。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

本文件公开模块码、全局参数/授权错误边界及关闭语义。固定R仅本机交付，最终Source CI及正式proof/closeout均以同一Plan和原始delivery receipt为准。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

1.0 | 2026-11-02 | 复核固定2.8.1公开C++/Browser错误合同；当前Source工程及正式验收统一归Plan0005。
- 1.0 | 2026-11-01 | 建立 2.8.1 文件公开错误码和关闭语义的消费者专题。

