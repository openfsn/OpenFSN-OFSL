---
id: ofsl-rfc-0059-format-zero-oss-parsers-and-html-sanitizer
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: _cross-module
version: "1.1.0"
datetime: "2026-12-26T09:05:00+08:00"
rfc: "0059"
title: format-zero-oss-parsers-and-html-sanitizer
created: "2026-12-26"
owners: OpenFSN
approvers: "OFSL-maintainer"
triggers: new_module, module_dependency, runtime_pal_public_surface
related_prs: none
supersedes: none
superseded_by: none
---

# title [RFC-0059 v2.23 零新增三方库 @openfsn/ofsl-format 6 独立高危纯 C++ 解析器、Layer 0 HTML 清洗库与 config 多源升级决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

确立 `v2.23` 方案 A 100% 零新增三方库下的结构化格式家族与配置升级架构：以紧凑无 STL 纯 C++ 安全自研 `@openfsn/ofsl-format` 6 个独立高危二进制单元（`format_csv`/`format_xml`/`format_html`/`format_toml_ini`/`format_cbor`/`format_msgpack`，错误号段 `56000`–`61000`）、沉淀唯一私有 Layer 0 纯 C++ HTML 词法白名单清洗静态库 `ofsl_html_sanitizer`（供 `v2.24` 富剪贴板静态复用，严守 P9），并按值升级 `config` 多源优先级与环境变量快照（严禁将高危解析器链入 `ofsl_config`）。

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
| `featureList` | 关联功能 |
| `acceptanceRecords` | 验收记录 |
| `references` | 参考文档 |
| `appendix` | 附录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSL 项目架构](../architecture/OFSL-Architecture.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

为 `v2.23`（[Plan0015](../_cross-module/plan/0015-ofsl-v2-23-format-intl-and-attestation-plan.md)）冻结 `@openfsn/ofsl-format` 6 个高危结构化格式解析单元的独立二进制隔离、零新增三方库纯 C++ 安全自研边界、跨版本共享 Layer 0 HTML 白名单清洗库 `ofsl_html_sanitizer` 复用协议，以及 `config` 多源优先级与环境变量快照的按值隔离升级规则。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`v2.20`–`v2.22` 已确立 `binaryUnit` 物理隔离（`RFC-0055`）、6 维平台矩阵（`RFC-0056`）与全仓统一安全限额 SSOT（`ofsl/registry/security-limits.json`）。2026-12-25 核心维护者正式批准 **方案 A（`v2.21`–`v2.25` 全程 100% 零新增三方开源库）**，维持仓内既有 22 个三方库零新增与零 `third_party/` 改动。据此全面放弃原候选 `pugixml`/`toml++`/`libcbor`/`mpack`/`lexbor` HTML DOM（`third_party/lexbor-encoding` 保持原样不动），改用紧凑无 STL 纯 C++ 安全自研实现全量格式解析与白名单清洗，并将不可信解析与 `config` 核心彻底隔离。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL `format`/`config`/安全内核研发人员、CMake 与 Generator 维护者、双轨 Fuzz 回归工程师及独立安全审查员。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 `@openfsn/ofsl-format` 6 个独立二进制单元（`56000`–`61000`）、唯一私有 Layer 0 静态库 `ofsl_html_sanitizer`、`config` 多源优先级与环境变量快照升级（扩展 `RFC-0037`），以及 `SEC-04`/`09`/`13`/`14`/`18` 对应限额与防线。不覆盖 `intl`/`language`/`HW-L4` 硬件证明（见 [RFC-0060](RFC-0060-intl-zero-icu4c-and-hw-l4-attestation.md)）、完整浏览器 DOM/CSSOM/XSLT/XPath 引擎、远程配置中心或任何新增三方开源库。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

批准以下四项零新库架构决策并放行 `Plan0015` Wave 1A 实施（单元号段、限额细节与 6 维/Fuzz 矩阵详见附录 A–C）：

1. **100% 零新增三方库**：全面放弃 `pugixml`/`toml++`/`libcbor`/`mpack`/`lexbor` HTML DOM，严禁改动 `third_party/`（`third_party/lexbor-encoding` 保持原样），零公开开源符号、零 Rust/Python。
2. **`@openfsn/ofsl-format` 6 个独立高危纯 C++ 无 STL 二进制单元（`56000`–`61000`）**：经 `sdkCompositions.format` 组合 6 个独立单元与独立 `.wasm`，全 6 维 `supported`、`requires: []`，严守 H3/P9 零跨单元 C ABI 互调，统一接入 `security-limits.json`（深度 `<= 64`、节点 `<= 100,000`、体积 `<= 16 MiB`）：
   - `format_csv`（`56000`）：RFC 4180 编解码；防公式注入（首字符 `=`/`+`/`-`/`@`/`\t`/`\r` 转义，`SEC-04`）与严格 CRLF/孤立代理项校验。
   - `format_xml`（`57000`）：无 DTD 安全 XML 1.0 子集；词法层严禁 `<!DOCTYPE`/`<!ENTITY`/XXE/`XInclude` 与重复属性（`SEC-09`）。
   - `format_html`（`58000`）：调用私有 Layer 0 `ofsl_html_sanitizer` 执行严格词法白名单清洗与规范重序列化。
   - `format_toml_ini`（`59000`）：TOML v1.0/INI 解析输出规范 UTF-8 JSON；原生限深 `<= 64`、拒重复键与非法 CRLF/孤立代理项，报错强制脱敏。
   - `format_cbor`（`60000`）与 `format_msgpack`（`61000`）：全流式定长游标；强制 `len <= remaining` 预检、64 位 `checked_mul_size` 与 L0 `O(1)` 有界容器防 OOM（`SEC-13`/`18`）；`format_cbor` 兼作 `HW-L4`（`RFC-0060`）不可信 CBOR/COSE 隔离解码器。
3. **唯一私有 Layer 0 静态库 `ofsl_html_sanitizer`**：以无 STL 纯 C++ 词法状态机实现白名单 HTML 清洗（`CXX_VISIBILITY_PRESET hidden`），供 `format_html` 与 `v2.24` 富剪贴板（`clipboard_html`）静态复用（零跨模块 C ABI 调用）；防 mXSS，剥离 `<script>`/`<iframe>`/`<object>`/`<embed>`/`<style>`、全量 `on*` 事件、`javascript:`/`vbscript:`/`data:` 危险 Scheme、SVG/MathML 与 CSS `expression()`/`url()` 注入。
4. **`config` 多源优先级与环境快照按值升级（扩展 `RFC-0037`）**：支持显式优先级合并与调用方按值注入的不可变环境变量快照（禁隐式扫全量 `environ` 或 shell 插值）；消费 TOML/INI 时须先经 `format_toml_ini` 产出规范 JSON 再按值传入，**严禁将任何高危解析器源码或静态库链入 `ofsl_config`**。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 方案 A：100% 零新库紧凑无 STL 纯 C++ 自研 6 独立二进制单元 + Layer 0 私有 `ofsl_html_sanitizer` + `config` 按值隔离消费 | 是 | 零新增三方库与零 `third_party/` 改动；原生内建 `security-limits.json` 与 `O(1)` 分配器；彻底隔离高危解析攻击面且与 `v2.24` 静态复用无 P9 违规 | 需自建全量边界向量与 5 解析器双轨 Fuzz 语料库；不提供完整浏览器 DOM/XSLT/DTD 特性 | 完美契合维护者方案 A 零新库拍板、安全默认收口与标准库轻量化目标 |
| 方案 B：引入 `pugixml`/`toml++`/`libcbor`/`mpack`/`lexbor` HTML 5 个外部库 | 否 | 上手快、规范特性宽泛 | 新增 5 个三方供应链/CVE 维护面与构建成本，需补丁或重封装防 DTD/OOM，违反方案 A 零新库决议 | 违背 2026-12-25 维护者方案 A 拍板，高危特性（DTD/完整 DOM）反而扩大攻击面 |
| 方案 C：将 6 个格式解析器合并为单一 `ofsl_format` 二进制或直接链入 `ofsl_config` | 否 | 产物文件数略少 | 单一解析器缺陷污染同内存空间与配置核心，违背高危解析独立隔离原则并膨胀单 `.wasm` 体积 | 违背 `Plan0015` 独立高危二进制边界与最小攻击面要求 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

维持全仓 22 个三方库零新增与零外部供应链隐患；6 个高危解析单元各自独立 `.wasm`/二进制，单个解析器异常绝不波及 `config` 或其他单元；`ofsl_html_sanitizer` 作为唯一 Layer 0 私有静态库使 `v2.23` `format_html` 与 `v2.24` 富剪贴板共享同一份经双轨 Fuzz 锤炼的白名单清洗内核，显著降低维护成本与 mXSS 回归风险。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

无 STL 纯 C++ 自研 6 类解析器面对极端嵌套、畸形 UTF-8、mXSS 嵌套注释/实体变异或 CBOR/MsgPack 伪造长度时可能出现指针越界、解析歧义或与 RFC 边界偏差；`config` 按值消费 `format_toml_ini` JSON 产物要求调用方显式编排两步调用，轻微增加多格式接入胶水代码量。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

Wave 1A 在每个解析器统一强制只读定长游标、64 位 `checked_mul_size`、显式深度/节点/字节计数与 L0 `O(1)` 分配器；Wave 2 建立 `tests/fuzz/{xml,html,toml,cbor,msgpack}/corpus/` 双轨（Native+WASM，最高 `16 MiB` 炸弹输入）变异语料库并实跑 Win(`<llvm-root>`) + WSL(`gcc 13.3`) 自带 ASan+UBSan 零报告，同步补齐 P5 六端同向量测试与 mXSS/XXE/CSV 公式注入负向套件；在 TS/C++ SDK 文档给出 `format_toml_ini -> config` 显式组合范例。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc0059-zero-oss-six-isolated-units: 遵循方案A 100%零新增三方库(放弃pugixml/toml++/libcbor/mpack/lexbor HTML，不动third_party/lexbor-encoding)；@openfsn/ofsl-format包含6个独立高危无STL纯C++二进制单元(format_csv 56000/format_xml 57000/format_html 58000/format_toml_ini 59000/format_cbor 60000/format_msgpack 61000)，全6维supported、P14 requires=[]、严守H3/P9零跨单元C ABI调用与统一security-limits.json硬顶(深度<=64/节点<=100000/体积<=16MiB); bind=feature/rfc0059-format-text-parsers,feature/rfc0059-html-sanitizer-l0,feature/rfc0059-format-binary-parsers
- policy/rfc0059-xml-csv-toml-hardening: format_xml词法层严禁DTD/ENTITY/XXE/XInclude；format_csv强制防公式注入(=+-@\t\r)并严格校验CRLF与孤立UTF-16代理项；format_toml_ini原生限深<=64、拒重复键与非法CRLF且错误诊断强制脱敏; bind=feature/rfc0059-format-text-parsers,feature/rfc0059-config-multisource-and-gate
- policy/rfc0059-html-sanitizer-layer0: 沉淀唯一DAG Layer 0私有无STL纯C++静态库ofsl_html_sanitizer(隐藏符号)，供format_html与v2.24富剪贴板静态复用且零跨模块C ABI调用；严格词法白名单与规范重建防mXSS，强制剥离script/iframe/object/embed/style、on*事件、javascript:/vbscript:/data:危险Scheme、SVG/MathML及CSS expression/url注入; bind=feature/rfc0059-html-sanitizer-l0,feature/rfc0059-config-multisource-and-gate
- policy/rfc0059-binary-parsers-and-config-isolation: format_cbor与format_msgpack强制所有长度前缀len<=remaining预检、64位checked_mul_size与O(1)有界分配器防OOM；config升级多源优先级与显式环境变量快照(禁隐式扫environ)且仅按值消费format_toml_ini规范JSON，严禁将任何高危解析器源码或静态库链入ofsl_config; bind=feature/rfc0059-format-binary-parsers,feature/rfc0059-config-multisource-and-gate

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted（v2.23 1.1.0 终态交付完成，4/4 feature 全部 done，独审 VERDICT: PASS）

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

已达成 `v2.23` 零新库实施与验收目标，冻结 6 个独立高危格式单元、Layer 0 `ofsl_html_sanitizer` 供 `v2.24` 富剪贴板静态复用及 `config` 按值多源隔离基线。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

4/4 关联功能全部置 `done`：`format_{csv,xml,html,toml_ini,cbor,msgpack}` 6 独立二进制与 `.wasm`、Layer 0 `ofsl_html_sanitizer` 及 `config` 多源环境快照隔离均已落地，经 19-Parser 三端 Fuzz、Win/WSL ASan+UBSan+LSan、`ci:fast` 31/31 与独立只读审查 `VERDICT: PASS`（26/26 CLOSED）验收闭合。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1.0 | 2026-12-26 | `v2.23` 终态验收闭合：4/4 `featureList` 置 `done`，追加终态 `pass` 记录（6 独立 `.wasm`、Layer 0 `ofsl_html_sanitizer`、`config` 按值隔离、19-Parser 三端 Fuzz、ASan+UBSan+LSan、`ci:fast` 31/31 与独审 `VERDICT: PASS`），保持 `status: accepted`。
- 1.0.0 | 2026-12-26 | 正式生效（`status: accepted`，基于 2026-12-25 核心维护者批准的方案 A 零新增三方库决议）：冻结 `@openfsn/ofsl-format` 6 个独立高危纯 C++ 无 STL 二进制单元（`56000`–`61000`）、唯一私有 Layer 0 `ofsl_html_sanitizer` 静态库、`config` 多源优先级与环境变量快照按值隔离升级及全部 `SEC-04`/`09`/`13`/`14`/`18` 防线，放行 `Plan0015` Wave 1A。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc0059-format-text-parsers: done: 落地零新库无STL纯C++独立二进制单元format_csv(56000防公式注入/CRLF/代理项)、format_xml(57000无DTD/XXE/XInclude)与format_toml_ini(59000限深<=64/拒重复键/脱敏); type=code; files=ofsl/registry/modules.json,ofsl/registry/errors.json,ofsl/registry/security-limits.json; tests=scripts/ci/ofsl-ci.mjs
- feature/rfc0059-html-sanitizer-l0: done: 落地唯一Layer 0私有静态库ofsl_html_sanitizer(词法白名单防mXSS/script/iframe/on*/javascript:/data:/SVG/MathML/CSS expression)与format_html(58000)，供v2.24富剪贴板静态复用; type=code; files=ofsl/registry/modules.json,ofsl/registry/errors.json,ofsl/registry/security-limits.json; tests=scripts/ci/ofsl-ci.mjs
- feature/rfc0059-format-binary-parsers: done: 落地零新库无STL纯C++独立二进制单元format_cbor(60000，含HW-L4不可信CBOR/COSE隔离解析)与format_msgpack(61000)，落实len<=remaining预检与O(1)有界分配器防OOM; type=code; files=ofsl/registry/modules.json,ofsl/registry/errors.json,ofsl/registry/security-limits.json; tests=scripts/ci/ofsl-ci.mjs
- feature/rfc0059-config-multisource-and-gate: done: 升级config多源优先级与显式环境变量快照(按值消费format_toml_ini规范JSON，禁链入高危解析器)，完成P5六端同向量、5解析器双轨语料与Win/WSL自带ASan+UBSan验收; type=code; files=ofsl/dsl/modules/config/config.ofsl.ts,tests/security/security-matrix.json; tests=scripts/ci/ofsl-ci.mjs

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0059-v223-final-acceptance: pass: v2.23(Plan0015)零新库实施终态验收通过：@openfsn/ofsl-format 6独立单元(format_csv/xml/html/toml_ini/cbor/msgpack 56000-61000)独立.wasm构建与P5双轨全绿，唯一Layer 0私有静态库ofsl_html_sanitizer零符号泄漏且config按值隔离零链入高危解析器，19-Parser三端逐位一致Fuzz、Win/WSL双端ASan+UBSan+LSan 0报告与ci:fast 31/31通过，原独立只读审查官签发VERDICT PASS(26/26 CLOSED); tests=scripts/ci/ofsl-ci.mjs; covers=policy/rfc0059-zero-oss-six-isolated-units,policy/rfc0059-xml-csv-toml-hardening,policy/rfc0059-html-sanitizer-layer0,policy/rfc0059-binary-parsers-and-config-isolation; reviewed=OFSL-independent-audit; datetime=2026-12-26T09:05:00+08:00
- test/rfc0059-accepted: pass: 依据2026-12-25核心维护者批准的方案A零新增三方库决议正式生效RFC-0059：冻结@openfsn/ofsl-format 6个独立高危无STL纯C++二进制单元(56000-61000)、唯一私有Layer 0 ofsl_html_sanitizer静态库及config多源优先级/环境快照按值隔离边界，放行Plan0015 Wave 1A，不代替代码实现或验收; covers=policy/rfc0059-zero-oss-six-isolated-units,policy/rfc0059-xml-csv-toml-hardening,policy/rfc0059-html-sanitizer-layer0,policy/rfc0059-binary-parsers-and-config-isolation; reviewed=OFSL-maintainer; datetime=2026-12-26T00:05:00+08:00
- test/rfc0059-wave1-wave2-impl: pending: 待Wave 1A与Wave 2实施后完成6单元P5六端同向量、XXE/mXSS/CSV公式注入/TOML 64层/CBOR与MsgPack伪造长度负测、config不链入高危解析器检查、5解析器16MiB双轨语料及Win/WSL自带ASan+UBSan零报告验收; covers=policy/rfc0059-zero-oss-six-isolated-units,policy/rfc0059-xml-csv-toml-hardening,policy/rfc0059-html-sanitizer-layer0,policy/rfc0059-binary-parsers-and-config-isolation; reviewed=OFSL-engineer; datetime=2026-12-26T00:04:00+08:00

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

- RFC 4180（CSV 格式规范）、W3C XML 1.0（无 DTD 安全子集约束）、TOML v1.0.0、RFC 8949（CBOR）与 MessagePack 规范
- OWASP XXE Prevention / XSS Filter Evasion / CSV Injection 安全防护基线

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

- [Plan0011 总路线](../_cross-module/plan/0011-ofsl-v2-20-to-v2-25-master-roadmap-plan.md)
- [Plan0015 v2.23 开发方案](../_cross-module/plan/0015-ofsl-v2-23-format-intl-and-attestation-plan.md)
- [Spec0003 安全基线](../_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md)
- [Spec0004 威胁矩阵与修复目录](../_cross-module/spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md)
- [RFC-0037 Config 模块](RFC-0037-config-module.md)
- [RFC-0055 二进制单元模型](RFC-0055-binary-unit-model-and-h3-p9-boundary-revision.md)
- [RFC-0060 零 ICU4C Intl 与 HW-L4 证明](RFC-0060-intl-zero-icu4c-and-hw-l4-attestation.md)

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### formatUnitAllocation [附录 A：@openfsn/ofsl-format 6 独立二进制单元与号段表]

| 契约单元 | 所属包 | `binaryUnit` | 错误号段 `base` | 零新库实现与安全焦点 |
|---|---|---|---|---|
| `format_csv` | `@openfsn/ofsl-format` | `ofsl_format_csv` | `56000` | 无 STL 纯 C++；公式注入防护（`=+-@\t\r`）、严格 CRLF 与孤立代理项拒收 |
| `format_xml` | `@openfsn/ofsl-format` | `ofsl_format_xml` | `57000` | 无 STL 纯 C++ 无 DTD 安全 XML 子集；词法层拒 `<!DOCTYPE`/`<!ENTITY`/XXE/`XInclude` |
| `format_html` | `@openfsn/ofsl-format` | `ofsl_format_html` | `58000` | 静链私有 Layer 0 `ofsl_html_sanitizer`；严格白名单与规范重序列化防 mXSS |
| `format_toml_ini` | `@openfsn/ofsl-format` | `ofsl_format_toml_ini` | `59000` | 无 STL 纯 C++；输出规范 JSON、限深 `<=64`、拒重复键/非法 CRLF、错误脱敏 |
| `format_cbor` | `@openfsn/ofsl-format` | `ofsl_format_cbor` | `60000` | 无 STL 纯 C++；`len<=remaining`+`O(1)` 分配器防 OOM；兼作 `HW-L4` 隔离解码 |
| `format_msgpack` | `@openfsn/ofsl-format` | `ofsl_format_msgpack` | `61000` | 无 STL 纯 C++；`len<=remaining`+`checked_mul_size`+`O(1)` 分配器防 OOM |

### sanitizerAndLimitsDetail [附录 B：安全限额与 Layer 0 静态库复用边界]

- **统一安全限额（对齐 `ofsl/registry/security-limits.json`）**：`structuredMaxDepth.format = 64`、`structuredMaxNodes.format = 100,000`、`structuredMaxBytes.format = 16,777,216`（16 MiB），超参数硬顶返 `OFSN_ERR_INVALID_ARG`（-2），累计超限返 `OFSN_ERR_RESOURCE_EXHAUSTED`（-6）；`config` 沿用 `structuredMaxBytes.config`（`1 MiB` / `4 MiB`）、`structuredMaxDepth.config`（`64` / `256`）、`structuredMaxNodes.config`（`65,536` / `100,000`）。
- **`ofsl_html_sanitizer` DAG 边界**：位于 DAG Layer 0（`cmake/ofsl-html-sanitizer.cmake`），仅提供私有 C++ 内部头文件与隐藏符号静态库；允许 `core/format_html`（`v2.23`）与 `core/clipboard_html`（`v2.24`）静态链接，严禁暴露给 SDK、严禁产生跨 `binaryUnit` C ABI 依赖；严格剥离 `<script>`/`<iframe>`/`<object>`/`<embed>`/`<style>`/`<base>`/`<meta>`、全量 `on*` 事件属性、`javascript:`/`vbscript:`/`data:` 危险 Scheme、`<svg>`/`<math>` 与 CSS `expression()`/`url()`/`@import` 注入。
- **`config` 多源升级规则**：支持显式优先级序列合并与不可变环境变量快照（由调用方按值传入前缀/白名单筛选结果，禁隐式扫 `environ`）；`ofsl_config` 静态链接闭包严禁出现 `format_toml_ini` 或任何 `ofsl_format_*` 对象文件。

### sixDimAndFuzzMatrix [附录 C：6 维平台合同与双轨 Fuzz 验收基线]

| 能力域 | P14 `attributes.requires` | 6 维 `@ofsl.target_support` | 双轨语料与必测负例 |
|---|---|---|---|
| `format_{csv,xml,html,toml_ini,cbor,msgpack}` | `[]` | 全 6 端 `supported`（P5 同向量） | `tests/fuzz/{xml,html,toml,cbor,msgpack}/corpus/`（`16 MiB`）+ XXE/mXSS/公式注入/65 层/伪造超大长度 + Win/WSL ASan+UBSan |
| `config`（多源与环境快照） | `[]` | 全 6 端 `supported`（P5 同向量） | 优先级覆盖/显式 null 区分/环境快照注入/超限拒收 + 链接闭包无高危解析器静态检查 |
