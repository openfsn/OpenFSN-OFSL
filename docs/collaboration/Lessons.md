---
id: ofsl-collaboration-lessons
type: doc.lessons
protocol: aiep@1.0
template: LessonsV1
status: active
module: _collab
version: "1.0"
datetime: "2026-06-06T21:26:04+08:00"
---

# title [OFSL 教训库]
> 要求：用一句话概括本教训库覆盖的项目或范围。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

## overview [说明]
> 要求：说明本教训库的用途：沉淀踩过的坑与得到的教训，防止任何协作者重复犯错。写明消费方式：项目提示词或协作约定应引用本文档，要求动手前先查相关条目。教训在软件项目来自缺陷、误用与踩坑，在文档项目来自返工、口径不一致与流程失误。每次更新本文档须同步 front matter 的 version 与 datetime（datetime 取最后更新时间）。

本库沉淀 `OpenFSN-OFSL` 协作中踩过的坑与教训，防止任何协作者（人类或 AI）重复犯错。消费方式：动手改 Markdown、host config 或运行 AIAudit 前，先按关键词（BOM、门禁、stderr、占位符、探针）检索本库相关条目；`AGENTS.md` 启动规程应引用本文档。新教训按格式新增到 `lessons` 节最上方，被机制根除的条目改 status 为 resolved。

## lessons [教训记录]
> 要求：每条教训一个三级标题，格式 ### LSN-NNN [标题]，NNN 为三位数字序号，从 000 起递增，不复用。新条目写在本节最上方。条目正文用无序列表写：类型（pitfall 或 error）、触发场景、症状、根因、正确做法、关联（可选，相关提交、文档或链接）、状态（active 表示仍需防范，resolved 表示已被机制根除）。LSN-000 建议保留为本库使用说明。本节须始终保留至少一条合法格式条目。接近容量上限时，把已根除的条目移出至同模板的归档文档（原文档名加 -archive-1 这类后缀）。

### LSN-006 [PlanV1 模板指导行误中占位符 gate]
- 类型：pitfall
- 触发场景：执行卡升级强模板后运行卡内声明的占位符检查（grep 尖括号 / TBD / TODO）
- 症状：18 处误报，全部来自 `> 要求：` 指导行里的 `feature/<id>`、`<路径>` 等字面量
- 根因：模板指导行本身含尖括号示例，与「残留占位符」检查目标重叠
- 正确做法：占位符检查命令排除 `> ` 开头的行（`| Where-Object { $_.Line -notmatch '^> ' }`），并在卡内「漂移处理」注明
- 关联：提交 d85d56c，docs/development/modules/ 各卡 gate 表
- 状态：resolved

### LSN-005 [PowerShell 5.1 控制台读 UTF-8 文件乱码]
- 类型：pitfall
- 触发场景：用 `Get-Content` / 管道直接读 AIAudit 模板 JSON 或审计输出再解析
- 症状：中文变成乱码（GBK 控制台解码 UTF-8），`ConvertFrom-Json` 解析失败
- 根因：Windows PowerShell 5.1 默认控制台编码非 UTF-8
- 正确做法：读文件用 `[IO.File]::ReadAllText($path, [Text.Encoding]::UTF8)`；需要管道时先 `[Console]::OutputEncoding=[Text.Encoding]::UTF8`
- 状态：active

### LSN-004 [document-rules 只校验 git 脏文件，「审计通过」不等于存量合规]
- 类型：pitfall
- 触发场景：干净工作区运行 `audit --audit-all` 看到 exit 0 就认为全部受管文档深度合规
- 症状：scope 状态 `document-rules: skipped (NO_OUTPUT)`，存量文档的条目格式 / 引用断裂不会暴露
- 根因：document-rules 仅对真实 git 变更文件执行；`skipped (NO_OUTPUT)` 同时表示「没跑」和「跑了零发现」
- 正确做法：改动受管文档后看变更集审计结果；需要自证监管有效时用故意违规探针（把 `done:` 改 `doneish:` 看是否报 invalid-item-id-format，再还原）
- 关联：docs/feedback/AIAudit-Blackbox-Feedback.md F-02 / F-03
- 状态：active

### LSN-003 [受保护配置必须单独提交，且拒绝提示走 stderr]
- 类型：pitfall
- 触发场景：修改 `.openfsn/aiaudit/AiAudit.config.js` 后直接跑审计
- 症状：exit 2；stdout 重定向得到 0 字节空文件，看起来像「无输出地失败」
- 根因：信任环拒绝未提交的受保护配置（行为正确），但提示只写 stderr
- 正确做法：host config 改动先单独 `git commit` 再复跑审计；脚本里同时检查 `$LASTEXITCODE` 与 stderr
- 关联：提交 3b62d61，docs/feedback/AIAudit-Blackbox-Feedback.md F-09
- 状态：active

### LSN-002 [清空 host config 导致严格门禁静默退化]
- 类型：error
- 触发场景：把 `AiAudit.config.js` 收敛为 `module.exports = {}`（以为宿主默认层会保留 strict 配置）
- 症状：`requireManagedMarkdown` 回落为 false，document-rules 约两天未对任何文档执行，审计无警告、全部「通过」
- 根因：宿主默认层不提供 `requireManagedMarkdown=true`；关键策略随显式声明一起被删除，且审计对退化不发声
- 正确做法：关键审计策略必须在 host config 显式声明（policy/strict-gate-explicit）；清理配置前先 `config explain --json` 对比前后生效值
- 关联：32ac939（引入）、3b62d61（修复），docs/feedback/AIAudit-Blackbox-Feedback.md F-01
- 状态：active

### LSN-001 [PowerShell 写文件默认 BOM 导致 front matter 误判]
- 类型：pitfall
- 触发场景：用 `Out-File` / `Set-Content` 默认编码写 Markdown
- 症状：AIAudit 把首行 `---` 判为缺失 front matter（missing-front-matter）
- 根因：PowerShell 5.1 默认写 UTF-16 / UTF-8 with BOM，BOM 字节使解析器看不到行首 `---`
- 正确做法：统一 UTF-8 without BOM（`[IO.File]::WriteAllText($path, $text, (New-Object Text.UTF8Encoding $false))` 或工具链等价物）；可用首字节 `2D 2D 2D` 验证
- 关联：迁移方案 policy/utf8-no-bom
- 状态：active

### LSN-000 [本库使用说明]
- 类型：pitfall
- 触发场景：新协作者或新会话未读教训库直接动手
- 症状：重复踩已记录的坑（BOM、门禁退化、stderr 空输出等），浪费排查时间
- 根因：教训沉淀后没有被启动规程强制消费
- 正确做法：动手前按关键词检索本库；遇到新坑按 `LSN-NNN` 格式补一条到本节最上方；被机制根除后把状态改为 resolved 而不是删除
- 状态：active
