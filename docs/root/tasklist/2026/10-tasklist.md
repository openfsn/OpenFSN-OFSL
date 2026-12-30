---
id: ofsl-root-task-history-20261008-v2
protocol: aiep@1.0
template: TaskListV1
type: doc.tasklist
status: active
module: root
version: "1.0"
datetime: "2026-10-07T22:36:02.419Z"
---

# title [OFSL 根任务索引既有二十项任务身份优先级状态完整映射迁移摘要分片]
> 要求：用一句话概括本任务队列覆盖的项目或范围。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[根任务索引](../0000-index-tasklist.md)

## overview [说明]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

本分片转录根任务索引原有20个TaskID、标题及已记录的优先级和状态；不创建、删除、重分类或更新任务。完整验收、关联项和子项保留在原始字节备份。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

本次结构迁移将原索引已有任务压缩为当期摘要，原始内容按原字节保存在备份中。迁移依据 rawSHA256=8c86ca3f2cdfaac8ff0461f7df6be0c0f1b2b6c388540eb3b10dd4296d5c916e；本次迁移无新增任务状态。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

目标读者是 OFSL 维护者、AI 协作代理和 AIAudit 审计流程；读者可从本分片核对原有任务身份与已记录状态，并回到原始字节备份查看完整验收细节。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

本分片涵盖原索引全部20个TaskID及原记录标题、优先级/状态；task-015 原文缺少优先级与状态，本次保持缺失。迁移未新增任务或状态。完整正文、验收条件、关联项和子项均保存在原始字节备份；优先级词表：P0 紧急、P1 重要、P2 一般；状态词表：todo 待办、doing 进行中、done 已完成。

## tasks [任务队列]
> 要求：每个任务一个三级标题，格式 ### task-NNN [标题]，NNN 为三位数字序号，从 001 起递增，不复用已删除的序号。条目正文用无序列表写：优先级（用说明节声明的词表）、状态（用说明节声明的词表）、关联项（可选，引用进度表工作项的 id）、验收（写可验证的完成判据）。普通任务文档须至少保留一条合法任务；metadata.module=root 的规范根索引可在初始化时没有近期条目，但必须使用空分片 sentinel，且近期区唯一内容为 `- 暂无近期条目。`，不得留白或伪造条目。根索引近期任务须简短，并链接合法 TaskListV1 分片及目标原始 rawSHA256。已完成任务的归档由维护者通过受管文档流程执行。任务子项中的步骤仍用 GFM 复选框 `- [ ]` 和 `- [x]`；不改变 `### task-NNN` 标题格式。

- 摘要范围：原索引的20个TaskID、标题及已记录的优先级/状态；本次迁移未新增任务状态。完整验收、关联项与复选子项见[原始字节备份](../0000-index-tasklist-original-20261008.raw.txt)，rawSHA256=8c86ca3f2cdfaac8ff0461f7df6be0c0f1b2b6c388540eb3b10dd4296d5c916e。
### task-018 [filesystem 依赖影响与跨模块回归]
- 优先级：P1
- 状态：todo
- 验收：完整原始验收条件见上述原始字节备份。
### task-017 [OFSC 6.3 所需 OFSL 同步 SDK 交付]
- 优先级：P1
- 状态：todo
- 验收：完整原始验收条件见上述原始字节备份。
### task-016 [frozen v1 兼容生成器与 CallbackScope 收口]
- 优先级：P0
- 状态：done
- 验收：完整原始验收条件见上述原始字节备份。
### task-015 [language统一翻译与词典回调]
- 备注：原索引未记录优先级或状态，本次迁移不补设。
- 验收：完整原始验收条件见上述原始字节备份。
### task-014 [ID Snowflake64 与通用接入链验针]
- 优先级：P1
- 状态：doing
- 验收：完整原始验收条件见上述原始字节备份。
### task-013 [platform系统API封装与编译链复用验收]
- 优先级：P1
- 状态：doing
- 验收：完整原始验收条件见上述原始字节备份。
### task-012 [OFSTD v2 TypeScript 与 C++ 消费者示例]
- 优先级：P1
- 状态：doing
- 验收：完整原始验收条件见上述原始字节备份。
### task-011 [OFSL v2 Vault可复用库驱动实战验收]
- 优先级：P0
- 状态：todo
- 验收：完整原始验收条件见上述原始字节备份。
### task-010 [OFSL v2 Breaking Public Surface]
- 优先级：P0
- 状态：doing
- 验收：完整原始验收条件见上述原始字节备份。
### task-009 [Plan0034 SDK artifact coexistence]
- 优先级：P0
- 状态：done
- 验收：完整原始验收条件见上述原始字节备份。
### task-008 [Plan0033 formal evidence closure]
- 优先级：P0
- 状态：doing
- 验收：完整原始验收条件见上述原始字节备份。
### task-007 [OFSC Native 编译后续接入]
- 优先级：P1
- 状态：todo
- 验收：完整原始验收条件见上述原始字节备份。
### task-006 [OFSL 0.1.0 release closure]
- 优先级：P0
- 状态：doing
- 验收：完整原始验收条件见上述原始字节备份。
### task-005 [storage / language / logger Node Native 资产闭合]
- 优先级：P0
- 状态：done
- 验收：完整原始验收条件见上述原始字节备份。
### task-004 [Commons 严格 OFSL 所需 crypto 五项能力]
- 优先级：P0
- 状态：doing
- 验收：完整原始验收条件见上述原始字节备份。
### task-003 [network V2 分版本并行交付、统一 Provider 与 Web Gateway]
- 优先级：P1
- 状态：doing
- 验收：完整原始验收条件见上述原始字节备份。
### task-002 [Restricted TS Core 消费方证明]
- 优先级：P2
- 状态：doing
- 验收：完整原始验收条件见上述原始字节备份。
### task-001 [Restricted TS Core 最小切片]
- 优先级：P1
- 状态：done
- 验收：完整原始验收条件见上述原始字节备份。
### task-019 [canonical Context C ABI 单接口切换]
- 优先级：P0
- 状态：done
- 验收：完整原始验收条件见上述原始字节备份。
### task-020 [Plan0042 v2公开命名规则与资源生命周期]
- 优先级：P1
- 状态：todo
- 验收：完整原始验收条件见上述原始字节备份。
