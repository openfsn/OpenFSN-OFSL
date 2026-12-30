---
id: ofsl-regexp-ecma-semantics-and-verification
protocol: aiep@1.0
template: SpecV1
type: doc.spec
status: draft
module: regexp
version: "0.1.0"
datetime: "2026-12-06T07:53:22.504Z"
---

# title [正则表达式模块 regexp 的 ECMA-262 对齐语义、分页游标推进与 V8 差分验证规格]
> 要求：用一句话概括本规格定义的核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

定义 QuickJS-ng libregexp v0.18.0 对 ES2025 的映射、UTF-8 传输边界、显式游标和三端共用的标准预期。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围与边界 |
| `requirements` | 需求定义 |
| `structuredRules` | 约束规则 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |
| `appendix` | 附录 |
| `principles` | 设计原则 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[RFC-0039](../../rfc/RFC-0039-regexp-module.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

与 Spec 0001 分工，唯一冻结 `regexp` 对 ECMA-262/TS 语义的精确映射、无状态分页游标、已知边界及双层预言机验收标准，杜绝私设方言规则。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

因 PCRE2 存在不可消除的 ECMA-262 语义裂痕，维护者已选定 QuickJS-ng `libregexp` v0.18.0（MIT），并确立对齐 TS/C++ 规范与分页接口方向。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL Core 实施者、独立审计者、矩阵测试维护者及上游 OpenFSN-OFSC 7.3 集成方。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 ECMA-262 方法语义、编码规则、分页推进、ES2025 `escape`、已知边界及 V8/test262 预言机；DSL 类型、C ABI 符号与回调预算硬顶归 [Spec 0001](./0001-regexp-api-and-semantics-contract.md)。
## scope [范围与边界]
> 要求：明确规格覆盖的功能范围、技术边界、与相邻系统的接口分界。列出不在范围内的内容。

| 维度 | 本规格覆盖范围 | 不在本规格（或非目标） |
|---|---|---|
| 核心语义 | ES2025 8 标志（`d/g/i/m/s/u/v/y`）、CESU-8/UTF-8 切换、`exec`/`test`/`search`/`replace`/`matchAll`/`split`、重复具名组与 `escape` | DSL 签名与预算硬顶（[Spec 0001](./0001-regexp-api-and-semantics-contract.md)）；函数替换器回调（归 OFSC 组装） |
| 双层预言机 | ES2024 及之前由 Node 22 (V8) 实时差分；ES2025 三项与 V8 12.4 已知单条缺陷用锁定 test262/ECMA 黄金向量；1 MB 性能、250 层嵌套与 ASan/fuzz | 手写主观预期替代标准预言机 |
## requirements [需求定义]
> 要求：按功能域或优先级列出具体需求条目。每条需求应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

- [ ] R01：8 个标志按集合解析，语法、编码、捕获与索引见 principles。
- [ ] R02：exec/test/search、字符串替换和两类分页按下表处理零宽、越界、代理中点及未参与捕获。
- [ ] R03：拼接所有页面（split 传剩余 limit）的结果与同一操作的未分页标准预期相等；预算或编码失败不返回部分结果。
- [ ] R04：以固定 test262/标准及 V8 输入校验语义，以独立的 OFSL 预期校验资源和传输错误。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目定义本规格的硬约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/regexp-ecma-no-custom-dialect: 以 ECMA-262 2025 为语义目标，各方法映射可逐条核对；knownBoundaries 所列传输差异和上游语法偏差须经维护者明确裁定，登记本身不授予通过; bind=feature/regexp-ecma-semantics
- policy/regexp-ecma-stateless-pagination: 在批准的可表示范围内，matchAll/split 从 0 开始并沿返回游标续调的拼接结果等于未分页预期，单页节点帽 65536; bind=feature/regexp-ecma-semantics
- policy/regexp-ecma-oracle-verification: 矩阵向量预期必须来自双层标准预言机（ES2024 Node 22 V8 实时差分 + ES2025 官方 test262 锁定黄金向量），偏离须逐条记录并按已知边界审定; bind=feature/regexp-oracle-tests
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列可追踪功能。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/regexp-ecma-semantics: pending: 基于 libregexp 的 CESU-8/UTF-8 编码、ECMA-262 全方法对齐、分页游标与 ES2025 escape 实现; type=code; files=docs/regexp/spec/0002-regexp-ecma-semantics-and-verification.md; tests=docs/regexp/spec/0002-regexp-ecma-semantics-and-verification.md
- feature/regexp-oracle-tests: pending: V8 差分生成脚本、test262 正则子集、1 MB 性能基线、WASM 250 层嵌套与带预算 fuzz 冒烟; type=code; files=docs/regexp/spec/0002-regexp-ecma-semantics-and-verification.md; tests=docs/regexp/spec/0002-regexp-ecma-semantics-and-verification.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论与时间戳。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/regexp-spec2-v4-0-audit-r1: fail: 独立源码与Node 22实测复审检出2P0（exec/test误拦截/ug中段代理回退反向违背ECMA-262与V8、replace起点越界自相矛盾）、P1-4上游XXX语法宽松未建档及P2细节，已完成0.4.0整改待新独立复审; covers=policy/regexp-ecma-no-custom-dialect,policy/regexp-ecma-stateless-pagination,policy/regexp-ecma-oracle-verification; reviewed=independent-auditor-v6; datetime=2026-12-07T06:30:00+08:00
- test/regexp-spec2-v3-audit-r1: fail: 独立深审检出4项语义P0（非u/v孤立代理输出、exec命中nextIndex与matchAll非前瞻游标、libregexp中段代理回退致/ug分歧与split下溢、split中limit==0优先于len==0）及escape小写hex/硬上限P2，已完成0.3.0整改待独立复审; covers=policy/regexp-ecma-no-custom-dialect,policy/regexp-ecma-stateless-pagination,policy/regexp-ecma-oracle-verification; reviewed=independent-auditor-v5; datetime=2026-12-06T20:42:00+08:00
- test/regexp-spec2-v2-audit-pass: pass: 新独立只读审计子代理定向复核签发PASS（顺带将otherPunctuators计数由15更正为16）; covers=policy/regexp-ecma-no-custom-dialect,policy/regexp-ecma-stateless-pagination,policy/regexp-ecma-oracle-verification; reviewed=research-auditor-v4; datetime=2026-12-06T16:37:55+08:00
- test/regexp-spec2-v4-audit-r1: fail: 新独立审计检出双层预言机、split分页3漏洞、escape反引号、未命中/越界/GetSubstitution等项，已完成0.2.0修正待复核; covers=policy/regexp-ecma-no-custom-dialect,policy/regexp-ecma-stateless-pagination,policy/regexp-ecma-oracle-verification; reviewed=research-auditor-v4; datetime=2026-12-06T16:24:44+08:00
- test/regexp-spec2-draft: pending: Spec 0002 初稿已起草，待新独立只读子代理审计签发 PASS 后进入节点 A 确认; covers=policy/regexp-ecma-no-custom-dialect,policy/regexp-ecma-stateless-pagination,policy/regexp-ecma-oracle-verification; reviewed=OFSL-engineer; datetime=2026-12-06T15:54:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

正文修订 0.5.1，SpecV1 元数据保留原值（正式入口未开放对应更新字段）。G1a 抽取已落位，RFC-0039 为 proposed，G1b 待准入。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

完成预算、owner 与 ECMA 边界决议，获 RFC 批准及节点 A 确认后实施。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

恢复 sticky 懒编译、完整分页结束规则与性能样本，明确已知偏差须审批。历史验收记录保留原结论，当前产品运行与三端交付待取证。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 0.5.1 | 2026-12-07 | 恢复 sticky 懒编译、完整分页结束规则与性能样本，明确已知偏差须审批。
- 0.5.0 | 2026-12-07 | 补齐分页续调、UTF-16 边界与独立预言机验收。
- 0.4.0 | 2026-12-07 | 闭环独立复审 2 P0 + P1-4 + P2：恢复 `exec`/`test` 对 `/ug`·`/vg` 中段代理的 ECMA-262 原生回退，理清 `replace` 起点/越界语义，补录 `libregexp` 两处 `XXX` 语法宽松边界与 V8 12.4 裸字面量 Bug，明确 `lre_is_space`、`$<name>` 无具名组规则及 124B ASCII 组名硬顶。
- 0.3.0 | 2026-12-06 | 闭环独立深审全部 P0/P2：冻结非 u/v 孤立代理输出统一 -2、exec 命中态 nextIndex 与 matchAll 非前瞻游标、u/v 中段代理防回退/防下溢、split 优先判 limit==0、replaceAll=false 含 g 语义、escape 小写 hex 与 libregexp 其余 3 项硬上限。
- 0.2.0 | 2026-12-06 | 闭环新独立审计全部 P0/P1/P2：双层预言机、split 原子步与空串/limit 规则、lre_get_alloc_count、escape 补反引号、冻结未命中/越界/GetSubstitution 边界与分页复杂度口径。
- 0.1.0 | 2026-12-06 | 拆分创建 Spec 0002：冻结 libregexp 下的 ECMA-262 语义对齐、无状态分页游标、ES2025 escape、极简已知边界与 V8/test262 差分验证基线。

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### escapeAndOracle [ES2025 escape 与双层预言机]

escape 按 ES2025 EncodeForRegExpEscape：首个 ASCII 字母/数字用小写十六进制，语法字符和 / 加反斜杠，五个控制字符用短转义，其余规定的 16 个标点包括反引号，空格/空白/行终结用相应十六进制。复用 lre_is_space，U+0085 保持原字。Unicode 标量输入按码点遍历。上游 JS 的孤立代理到达 TS TextEncoder 时已替换，按传输边界取预期。

规范固定 [ECMA-262 2025 文本处理](https://tc39.es/ecma262/2025/multipage/text-processing.html)。ES2024 及以前以 Node 22.14.0 的 V8 作实时参照，记录实际 V8 版本；标准优先。ES2025 的 escape、重复具名组与内联修饰符使用 [test262 固定快照](https://github.com/tc39/test262/tree/6a73fa8f114611269ce4442e8f19a31239cb3827/test/built-ins/RegExp) 下 escape、named-groups、regexp-modifiers 三组。向量记录来源文件、输入、规范预期及 OFSL 的字段/错误映射；覆盖正向、语法负例与隔离偏差。

### knownBoundaries [已知边界]

1. 输入 C ABI 接受合法 UTF-8（可含 NUL），坏字节 -2；TS TextEncoder 对孤立代理转 U+FFFD。输出裸串接受 NUL，Canonical JSON 中需要编码 NUL 的字段返回 -2（ofstd_canonical_json.h 的 parseCanonicalControlEscape）。孤立代理或不存在的 UTF-8 字节界按 encodingAndFlags 处理。不能由此宣称覆盖任意 ECMAScript String。
2. 编译超出上游可表示范围返回 -22001。capture_count 包括组 0，最多 254 个显式捕获；寄存器数、具名组 scope 受 255 上限约束。128 字节组名暂存区按每次写入前预留 UTF8_CHAR_LEN_MAX+1 校验，最多 124 个 ASCII 字节；末字符四字节时可至 127 字节。
3. 上游注明两处可能多接受语法：重复具名组检查（libregexp.c:2037）及 v 类含字符串的静态判定（:1565）。差分记录标准拒绝与实际接受，按精确向量登记，不将引擎宽松改写为标准；严格符合性须经维护者裁决。
4. Node 22.14.0/V8 12.4 的字面量快速路径在 Unicode 模式代理中点的历史分歧以 ES2025 RegExpBuiltinExec 和对应固定输入取预期，升级后重新比对。函数替换器及 JS lastIndex 属性归 OFSC。g/y 的 JS test 要回写 lastIndex；OFSL test 仅返布尔，桥可在可表示范围用 exec.nextIndex，未命中清零。若只需布尔而 exec 的捕获/输出预算会失败，现有十方法无法保证完整 JS 行为，需维护者裁定最小游标投影及 String 方法回写 lastIndex 的映射。

### verificationMatrix [三端基线]

| 门禁 | 可判定结果 |
|---|---|
| 三端同向量 | Windows/Linux 用生成 C++ SDK，真实浏览器用 TS→WASM；对照锁定预期而非端间互相比相同。覆盖具名及重复名、缺失/空、d 索引、u/v 中点、不同 flags 的零宽、NUL、孤立代理及已知上游偏差。 |
| 分页与替换 | 多页拼接等于一次标准结果；带捕获分隔符、软页长 1、limit 在捕获中耗尽、空输入/尾段、字节或节点恰到边界；替换含前后缀、双位回退、未知名称、未命中原串仍受输出帽。 |
| 安全与性能 | 分开记录纯 wrapper 转换与引擎执行，单页输入整串转换 O(N)，P 页最多重做 P 次，此式不约束匹配复杂度。固定 1 MiB 正常工作负载验证默认预算，既定 `(a+)+$` 30 B 不匹配样本以默认预算在 Release 返回 -22004 且 <100 ms，冻结机器/输入/计时范围，ASan 验证错误和释放。WASM 栈深 250、ASan/UBSan、1 万次生命周期及有界 fuzz 分别出证。无捕获扁平组测试深度，另测 254/255 个捕获的编译硬顶。并发表现另验 owner 隔离、失效和竞态。 |

## principles [设计原则]
> 要求：列出本规格的设计原则或决策约束。每条原则须可独立理解，建议用表格或列表；可用 ### 子节按主题分组。

### encodingAndFlags [编码、分配与捕获组]

`d/g/i/m/s/u/v/y` 显式映射 `libregexp.h` 的同义标志；重复、未知或 u+v 返回 -22002。u/v 模式传 UTF-8，其余模式按 UTF-16 码元编码为 CESU-8；模式有结尾 NUL，长度显式传入并覆盖内嵌 NUL。匹配输入使用对齐的 UTF-16 存储（含空串有效基址），以码元为 cindex/clen、cbuf_type=1；调用前查范围与整数宽度。capture 数组按 alloc_count 分配；只解释前 2×capture_count 项，其余为 VM 寄存器。split 首次需要时以原模式追加 y 懒编译 sticky 字节码，预算/验证同 compile，成功后缓存；原 flags 已有 y 则复用。索引由有效捕获指针换算为相对输入首部的码元数，end 为开区间。

N 为括号捕获数。命中时 groups 长 N+1，groups[0]=fullMatch，groups[k] 对应第 k 组（未参与 null，参与空串为 ""）；groupNames 长 N，位置 k−1 对应第 k 组，匿名位置为空串，保留重复名。组名作为数据键，含 __proto__ 等合法名字；声明序由 groupNames 重建，不能依赖 canonical map 的键序。没有具名组时 namedGroups=null，否则每个名字都存在，未参与为 null，同名按组号升序以非 null 值覆盖，已知宽松例见附录。`d` 开启时 indices 长 2×(N+1)，单位 UTF-16，未参与为 [-1,-1]，否则 indices=[]。index/endIndex 为整场匹配的 UTF-16 范围，startUtf8/endUtf8 为原始 UTF-8 字节界。代理对中点没有对应字节界：需要输出该界或孤立代理字符串的 DTO 整体报 -2，涵盖零宽命中；test/search 只输出布尔/码元位置。replace/split 按最终对外字符串逐项判定，未输出的内部捕获不造成误拒。

### lastIndexAndPagination [游标、中段代理、GetSubstitution 与分页]

| 操作 | 起点、返回和推进 |
|---|---|
| exec / test | 无隐式 lastIndex，null 初值为 0。无 g/y 忽略起点；g/y 越界未命中。u/v 的 g/y 在代理中点保留引擎回到前一码元的行为。命中 nextIndex 为 g/y 的 endIndex，否则为 0；exec 本身不对空匹配推进。未命中 matched=false，字符串为空、数值为 0、各数组为空、namedGroups=null。 |
| search | 从 0 开始，守 sticky，返回匹配首码元位置或 -1。 |
| replace | replaceAll=true 要求 g，否则 -2。有 g 从 0 替换全部，无 g/y 从 0 仅替一次，只有 y 且无 g 使用显式起点；越界返回原串。全局空匹配按 AdvanceStringIndex 前进。GetSubstitution 支持 $$、$&、美元加反引号（前缀）、美元加单引号（后缀）、$n/$nn（先合法双位、再单位，含 $01）和 $<name>。$0/$00 保留，缺右尖括号或无具名组时按字面处理，有具名组但名称缺失或未参与时替空串。 |
| matchAll | 须有 g；maxMatches 默认 256，0 为 -2。匹配后 cursor=end，零宽按 AdvanceStringIndex 推进（u/v 按码点，其余按码元）。到尾后仍允许末尾零宽一次；未命中或 cursor>len 返回 done=true、nextIndex=0。数量目标达成且 cursor≤len 原样返 cursor，允许下一页为空。 |
| split | 忽略原 g，保持其他标志并使用 sticky。p 是尚未发出的段首，q 是本轮尝试位置；初始 p=q=start??0。q<len 时，失败或命中末端 e==p 则按 AdvanceStringIndex 推进 q，否则发 input[p:q] 与捕获 1..N，再 p=q=e。退出循环发尾段 input[p:len]。空输入仅调用一次匹配，命中得 []，否则 [""]；非空 p==len 的待发尾段为 ""。 |

分页调用须保持同一句柄、输入、语义选项。先校验分页大小、split 游标越界与 u/v 中段游标（-2），非 u/v 允许码元游标；matchAll 起点越界返回空终页。每次分页匹配起点须不小于本页起点。split 的 limit 是本次剩余可发项数，null=2³²−1，0 在参数校验后、匹配/空输入规则前返回空终页，避免编译 sticky。每步先按剩余 limit 截断（含捕获），耗尽即终页；调用方以已收数量扣减后续 limit。maxItems 是软页长，一步的段与捕获原子发射，首步可超软目标。节点/字节硬帽计入页对象、元数据和数组，单步/单条在空页亦放不下报 -22007，否则返回已有项并在该步前续调（split 返回段首 p，matchAll 返回该次搜索前的 cursor）。每个非终页至少输出一项并前进，done=true 固定 nextIndex=0，尾段只发一次。续调保留原输入，任意非零初始游标仅表示原输入中的起始位置，标准全串等价性从 0 开始验证。
