---
id: ofsl-rfc-0044-archive-module-zero-oss-container
protocol: aiep@1.0
template: DecisionV1
type: doc.decision
status: "accepted"
module: _cross-module
version: "1.1.0"
datetime: "2026-12-25T20:00:00+08:00"
rfc: "0044"
title: archive-module-zero-oss-container
created: "2026-12-25"
owners: OpenFSN
approvers: "OFSL-maintainer"
triggers: new_module, module_dependency, runtime_pal_public_surface
related_prs: none
supersedes: none
superseded_by: none
---

# title [RFC-0044 零新增三方库归档模块 @openfsn/ofsl-archive 与安全容器架构决策]
> 要求：用一句话写清本决策要解决的核心问题和最终取向。文档 H1 必须写成 # title [本地化决策标题]，title 固定不变，方括号内使用简短、可读的本地化标题。

确立独立包 `@openfsn/ofsl-archive`（`binaryUnit: "ofsl_archive"`，`base: 48000`）的方案 A 零新增三方库架构：放弃 `libarchive` 与专有格式 RAR，采用纯内存/流式零 STL 纯 C++ 自研 TAR（USTAR/PAX/GNU）与 ZIP（含 ZIP64 与 Local-CD 一致性校验）容器层，直链仓内 Layer 0 私有压缩目标，落实安全硬顶、路径拒绝清单、6 维合同与双轨 Fuzz 门禁。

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

为 `v2.22`（[Plan0014](../_cross-module/plan/0014-ofsl-v2-22-async-model-and-stdlib-core-plan.md)）准入独立归档模块 `@openfsn/ofsl-archive`，冻结其模块边界、错误号段、零新库自研 TAR/ZIP 容器规范、Layer 0 压缩链接关系、全套安全硬顶与路径拒绝基线、6 维平台合同及 P14 权限边界。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`RFC-0047` 已确立 L2 `compression` 与 Layer 0 私有 `ofsl_zlib` 分层，`v2.18`/`v2.20` 已补齐 `ofsl_zstd`、`ofsl_bzip2`、`ofsl_liblzma`（0BSD 子集）。原草案拟引入 `libarchive` 承载归档格式，经 2026-12-25 核心维护者拍板 **方案 A（`v2.22`–`v2.25` 全程 100% 零新增任何三方开源库）**，维持仓内既有 22 个三方库零新增与零 `third_party/` 修改，放弃 `libarchive` 与专有格式 RAR，并以无 STL 纯 C++ 自研容器直链既有 Layer 0 压缩目标。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL L2 核心库与安全内核工程师、`cpp/core/archive/` 开发者、Generator/CI/Fuzz 维护者及独立安全审计员。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

覆盖 `@openfsn/ofsl-archive` 独立包与独立二进制单元 `ofsl_archive` 的契约边界、支持格式（`.zip`/`.tar`/`.tar.{gz,zst,bz2,xz}`）、内存与流式落盘模式、`SEC-03/13/14/18` 防线及双轨验收。不覆盖 RAR/7z/ISO/CAB 等专有或重型格式、不覆盖压缩底层算法重实现、不反向耦合 L1 `ofstd/binary`、不承担上层安装包管理业务（P11）。

## decision [决策]
> 要求：先用一句话给出核心结论，再展开说明采用什么方案、适用范围、明确不做什么、选择该方案的主要理由。结论必须可执行，避免只写原则。

批准以下五项架构决策，准入 `@openfsn/ofsl-archive` 并放行 `Plan0014` Wave 1B 实施（格式矩阵、安全硬顶与平台权限表详见附录 A–C）：

1. **独立高危二进制单元与号段**：准入契约单元 `archive` 与独立包 `@openfsn/ofsl-archive`（`binaryUnit: "ofsl_archive"`，DAG L2，禁反向耦合 L1 `ofstd`），顺延错误号段 `base: 48000`（`[-48000, -48999]`）。遵守 `RFC-0055`（H3/P9 修订）与 `RFC-0054` 流协议，跨二进制仅值传递或受控流桥，禁跨实例句柄与直接 C ABI 调用。
2. **方案 A 零新增三方库自研容器**：放弃 `libarchive` 与 RAR，在 `cpp/core/archive/` 以零 STL 纯内存/流式纯 C++ 自研 **TAR**（USTAR / PAX / GNU 长名只读兼容，写出默认 USTAR/PAX）与 **ZIP**（含 ZIP64，Store `0` / Deflate `8` / Zstd `93`），直链既有 Layer 0 私有静态目标 `ofsl_zlib`、`ofsl_zstd`、`ofsl_bzip2`、`ofsl_liblzma`（`-fvisibility=hidden`，零公开三方符号），支持 `.zip`/`.tar`/`.tar.{gz,zst,bz2,xz}`（含 `.tgz`）。
3. **ZIP Local-CD 一致性校验**：强制校验 Local File Header 与 Central Directory 的路径、方法、CRC32、尺寸与偏移一致，拒绝条目重叠、伪造 EOCD 与重复冲突条目（`SEC-13`）。
4. **安全硬顶与路径/条目拒绝（`SEC-03/13/14`）**：接入 `security-limits.json`（内存 `64 MiB`/`256 MiB`/`10000`、流式落盘 `4 GiB`/硬顶 `64 GiB`、膨胀比 `100:1`/硬顶 `10000:1` 输出 `> 1 MiB` 后判定、`pathDepthMax = 64`，禁嵌套递归展开）；超硬顶返 `OFSN_ERR_INVALID_ARG`，运行超限返 `OFSN_ERR_RESOURCE_EXHAUSTED`。复用 L0 路径原语拒绝 `symlink`/`hardlink`/设备/FIFO/`setuid`/`setgid`/`sticky`/绝对路径/`..`/NUL/Win 保留名与尾随点空格/ADS/UNC/`C:relative`/`\\?\`/`\\.\`。
5. **6 维合同、P14 与 Fuzz 门禁**：内存模式 6 端 `supported`（P5 同向量）；落盘限受管 `FileSystemUri`+`grant`+`O_NOFOLLOW`，声明 P14 `filesystem.{read,write}`，`web` 标 `unsupported`（`TS2684`+`-5`）。解析器全用 `checked_mul_size`，入 `tests/fuzz/archive/corpus/`（16 MiB）双轨 Fuzz 与 Win/WSL ASan+UBSan。

## alternatives [备选方案]
> 要求：用 Markdown 表格比较所有重要方案，包括最终采纳方案。表格列必须为：方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因。是否采纳只能填写 是 或 否。

| 方案名称 | 是否采纳 | 优点 | 缺点 | 结论原因 |
|---|---|---|---|---|
| 方案 A：零新库纯 C++ 零 STL 自研 TAR（USTAR/PAX/GNU）+ ZIP（ZIP64/Local-CD 校验），直链既有 `ofsl_{zlib,zstd,bzip2,liblzma}`，不支持 RAR | 是 | 100% 零新增三方库与零传递依赖；完全掌控 Local-CD 校验、路径拒绝与内存预算；体积小且可直入双轨 Fuzz 与 ASan | 需自有维护 TAR/ZIP 规范实现并放弃 RAR 等长尾专有格式 | 契合通用标准库定位与 2026-12-25 维护者方案 A 零新库拍板，安全可控性最高 |
| 方案 B：离线入仓 `libarchive` 并锁死 6 项 `OFF` 仅链私有压缩目标 | 否 | 现成覆盖更多长尾归档格式 | 引入大量上游 C 代码与构建适配面；历史 CVE 密度高且难以深度定制 Local-CD 一致性语义 | `v2.22` 仅需标准 `.zip`/`.tar.*` 子集，引入完整 `libarchive` 违背方案 A 零新增库原则 |
| 方案 C：将归档能力合并进 L1 `ofstd/binary` 或 L2 `compression` 二进制单元 | 否 | 少建一个包名 | 违反 `RFC-0047` 分层与高危解析器独立二进制隔离原则，增大基础包体积并扩大攻击面 | 违背模块分层与独立高危二进制隔离红线 |

## consequences [影响评估]
> 要求：评估本决策落地后的结果。必须分别说明正面影响、负面风险、缓解措施，并让每项风险至少有一项对应缓解措施。

### positive [正面影响]
> 要求：列出本决策预期带来的正面影响。每项影响应说明受益对象和可观察结果，例如减少重复配置、降低误用概率或提升验收清晰度。

保持全仓 22 个三方库零新增与零 `third_party/` 改动，彻底避免 `libarchive` 的 OpenSSL/libxml2/expat/iconv/ACL 传递依赖与上游 CVE 跟踪负担；ZIP Local-CD 一致性、路径穿越与炸弹硬顶在自研解析器首层原生内建，显著降低 Zip-Slip、解压缩炸弹与解析差异风险；WASM 二进制体积更紧凑。

### negative [负面风险]
> 要求：列出本决策可能带来的负面后果、迁移成本、兼容风险或认知负担。每项风险应具体到会影响谁或哪个流程。

自研 TAR/ZIP 解析器需准确覆盖 USTAR/PAX/GNU 长名、ZIP64 扩展字段与 UTF-8 标志位，若边界或整数偏移校验遗漏可能引发畸形输入越界读写或互操作失败；放弃 RAR 格式需向消费方明确边界以免误解。

### mitigation [缓解措施]
> 要求：针对上一节每项负面风险写出具体缓解措施。每项措施应说明负责人或执行位置、执行动作、完成后如何判断风险已降低。

Wave 1B 强制采用零 STL 显式切片/游标与 64 位 `checked_mul_size` 编写 TAR/ZIP 编解码器，并以主流工具（`tar`/`zip`/Node 互操作向量）建立双向黄金向量对照测试；Wave 2 将全部路径/头部/炸弹用例纳入 `tests/fuzz/archive/corpus/`（16 MiB）双轨 Fuzz 与 Win/WSL 自带 ASan+UBSan 零报告验收，并在 `SPEC-Modules.md` 与 SDK 文档显式声明不支持 RAR。

## structuredRules [约束规则]
> 要求：用单行 policy 条目写出本决策产生的可执行约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须能被人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/rfc0044-independent-binary-and-base: 准入@openfsn/ofsl-archive独立包与独立高危二进制单元ofsl_archive(base=48000,DAG L2禁反向耦合L1)，跨二进制仅值传递或RFC-0054流桥; bind=feature/rfc0044-archive-contract-and-binary,feature/rfc0044-archive-fuzz-and-p5
- policy/rfc0044-zero-oss-tar-zip-container: 采纳方案A零新增三方库，放弃libarchive与RAR，零STL纯C++自研TAR(USTAR/PAX/GNU)与ZIP(ZIP64+Local-CD一致性校验)直链既有Layer 0私有ofsl_{zlib,zstd,bzip2,liblzma}，零公开三方符号且零改third_party/; bind=feature/rfc0044-zero-oss-tar-zip-core,feature/rfc0044-archive-fuzz-and-p5
- policy/rfc0044-security-limits-and-path-deny: 接入security-limits.json(单条目64M/内存总256M/条目10000/流式落盘4G硬顶64G/膨胀比100:1硬顶10000:1输出>1M判定/pathDepthMax=64，禁嵌套展开)，强制拒symlink/hardlink/设备/setuid/保留名/ADS/UNC/C:relative/\\?\\与Local-CD不一致; bind=feature/rfc0044-archive-security-hardening,feature/rfc0044-archive-fuzz-and-p5
- policy/rfc0044-six-dim-p14-and-fuzz-gate: 内存模式6端supported(P5同向量)，落盘模式限受管URI+O_NOFOLLOW且声明P14 filesystem.read/write、web标unsupported(TS2684+-5)；自研解析器纳入tests/fuzz/archive/corpus/(16 MiB)双轨Fuzz与Win/WSL ASan+UBSan零报告; bind=feature/rfc0044-archive-contract-and-binary,feature/rfc0044-archive-security-hardening,feature/rfc0044-archive-fuzz-and-p5

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

accepted（v2.22 已全量实施落地并通过独立只读终审 VERDICT: PASS，100% 零新增外部开源库）

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

作为 `@openfsn/ofsl-archive`（`ofsl_archive`，`base: 48000`）的已落地权威架构决策长期生效，承接 `v2.23`（`Plan0015`）全量流适配与 `v2.25.0` 三端正式固定槽合龙。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

本 RFC 五项零新库归档决策已在 `Plan0014` `v2.22` 全量实施落地并获原独立只读审查官 `VERDICT: PASS`：交付零 STL 纯 C++ 自研 TAR/ZIP 容器（直链既有 `ofsl_{zlib,zstd,bzip2,liblzma}`，含 Local-CD 一致性校验、路径拒绝清单与 `security-limits.json` 硬顶），通过 Win/Web/WSL 14 profiles 编测、双端 ASan+UBSan 0 报告、三轨 13/13 Fuzz、P5 同向量与 `ci:fast` 31/31 PASS；全部 4 项关联 feature 已置 `done`。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.1.0 | 2026-12-25 | `v2.22` 实施验收闭环：同步 `Plan0014` 方案 A 零新库全量交付、Win/Web/WSL 14 profiles、双端 ASan+UBSan 0 报告、三轨 13/13 Fuzz、`ci:fast` 31/31 与原独立只读审查官 `VERDICT: PASS`，4 项关联 feature 全部置 `done` 并登记 `test/rfc0044-v222-verified` `pass`。
- 1.0.0 | 2026-12-25 | 核心维护者正式批准 `RFC-0044`（`status: accepted`）：采纳方案 A 零新增三方库，放弃 `libarchive` 与 RAR，确立 `@openfsn/ofsl-archive`（`ofsl_archive`，`base: 48000`）零 STL 纯 C++ 自研 TAR/ZIP 容器层直链既有 `ofsl_{zlib,zstd,bzip2,liblzma}`、ZIP Local-CD 一致性校验、全套安全硬顶与路径拒绝清单、6 维合同及双轨 Fuzz 门禁。

## featureList [关联功能]
> 要求：用单行 feature 条目列出受本决策影响的功能、文档、代码或配置。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/rfc0044-archive-contract-and-binary: done: 落地archive契约单元、@openfsn/ofsl-archive独立二进制ofsl_archive(base=48000)与6维/P14声明; type=code; files=ofsl/registry/modules.json,ofsl/registry/errors.json,CMakeLists.txt; tests=scripts/ci/ofsl-ci.mjs
- feature/rfc0044-zero-oss-tar-zip-core: done: 落地零STL纯C++自研TAR(USTAR/PAX/GNU)与ZIP(ZIP64+Local-CD校验)直链私有ofsl_{zlib,zstd,bzip2,liblzma}; type=code; files=CMakeLists.txt,cmake/ofsl-zlib.cmake,cmake/ofsl-zstd.cmake,cmake/ofsl-bzip2.cmake,cmake/ofsl-lzma.cmake; tests=scripts/ci/ofsl-ci.mjs
- feature/rfc0044-archive-security-hardening: done: 接入security-limits.json全部归档硬顶与symlink/hardlink/保留名/ADS/UNC/C:relative/设备前缀拒绝防线; type=code; files=ofsl/registry/security-limits.json; tests=scripts/ci/ofsl-ci.mjs
- feature/rfc0044-archive-fuzz-and-p5: done: 落地archive P5六端同向量、16 MiB双轨Fuzz语料、流背压与Win/WSL ASan+UBSan零报告验收; type=code; files=tests/security/security-matrix.json; tests=scripts/ci/ofsl-ci.mjs

## acceptanceRecords [验收记录]
> 要求：用单行 test 条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 必须指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。

- test/rfc0044-v222-verified: pass: Plan0014 v2.22 全量实施 RFC-0044 五项零新库归档容器决策并获原独立只读审查官 VERDICT PASS：独立包 @openfsn/ofsl-archive(binaryUnit=ofsl_archive, base=48000) 零 STL 纯 C++ 自研 TAR(USTAR/PAX/GNU) 与 ZIP(ZIP64+Local-CD 一致性校验) 直链私有 ofsl_{zlib,zstd,bzip2,liblzma}，落实 security-limits.json 全套硬顶与 symlink/hardlink/保留名/ADS/UNC/C:relative 拒绝及 6 维/P14 边界；实测 Win/Web/WSL 14 profiles 编测、Win/WSL 双端 ASan+UBSan 0 报告、三轨 13/13 Fuzz 零崩溃、P5 同向量、64 单元/841 方法 6 维全绿与 ci:fast 31/31 PASS; tests=scripts/ci/ofsl-ci.mjs; covers=policy/rfc0044-independent-binary-and-base,policy/rfc0044-zero-oss-tar-zip-container,policy/rfc0044-security-limits-and-path-deny,policy/rfc0044-six-dim-p14-and-fuzz-gate; reviewed=OFSL-independent-audit; datetime=2026-12-25T20:00:00+08:00
- test/rfc0044-accepted: pass: 核心维护者正式批准RFC-0044生效并采纳方案A零新增三方库：放弃libarchive与RAR，确立ofsl_archive(base=48000)零STL纯C++自研TAR/ZIP直链私有ofsl_{zlib,zstd,bzip2,liblzma}、Local-CD一致性校验、全套安全硬顶与路径拒绝基线、6维合同与双轨Fuzz门禁，放行Plan0014 Wave 1B; covers=policy/rfc0044-independent-binary-and-base,policy/rfc0044-zero-oss-tar-zip-container,policy/rfc0044-security-limits-and-path-deny,policy/rfc0044-six-dim-p14-and-fuzz-gate; reviewed=OFSL-maintainer; datetime=2026-12-25T07:00:00+08:00
- test/rfc0044-wave1-wave2-impl: pending: 待Wave 1B/Wave 2实施完成后完成TAR/ZIP互操作与P5同向量、Zip-Slip/Local-CD/C:relative/炸弹100:1负测、tests/fuzz/archive/corpus/双轨Fuzz及Win/WSL ASan+UBSan零报告验收; covers=policy/rfc0044-independent-binary-and-base,policy/rfc0044-zero-oss-tar-zip-container,policy/rfc0044-security-limits-and-path-deny,policy/rfc0044-six-dim-p14-and-fuzz-gate; reviewed=OFSL-engineer; datetime=2026-12-25T06:55:00+08:00

## references [参考文档]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

- IEEE Std 1003.1 POSIX `pax` / USTAR Archive Interchange Format 与 GNU tar 长名扩展规范
- PKWARE APPNOTE.TXT（ZIP File Format Specification，含 ZIP64 与 Central Directory 规范）
- RFC 1951（DEFLATE）、RFC 1952（GZIP）、RFC 8878（Zstandard）与 XZ File Format Specification

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

- [Plan0011 总路线](../_cross-module/plan/0011-ofsl-v2-20-to-v2-25-master-roadmap-plan.md)
- [Plan0014 v2.22 开发方案](../_cross-module/plan/0014-ofsl-v2-22-async-model-and-stdlib-core-plan.md)
- [Spec0003 安全基线](../_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md)
- [Spec0004 威胁矩阵与修复目录](../_cross-module/spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md)
- [RFC-0047 压缩模块与 Layer 0 分层](RFC-0047-compression-module-and-ofsl-zlib-layer0.md)

## appendix [附录]
> 要求：放置不适合放在正文的补充材料。多项时用 ### subId [本地化标题] 区分。

### formatAndLayer0Map [附录 A：支持格式与既有 Layer 0 压缩目标映射（100% 零新库）]

| 容器格式 | 容器自研层（零 STL 纯 C++） | 直链仓内 Layer 0 私有静态目标 | 读/写能力与边界 |
|---|---|---|---|
| `.zip` | 自研 ZIP + ZIP64 解析/封装 + Local-CD 一致性校验 | `ofsl_zlib`（Deflate `8`）、`ofsl_zstd`（Zstd `93`） | 读写 Store/Deflate/Zstd；禁传统 ZipCrypto 弱加密；拒加密未知方法 |
| `.tar` | 自研 USTAR / PAX / GNU 长名解析，默认 USTAR/PAX 写出 | 无（纯容器） | 读写常规文件与目录；严禁写出或解包链接/设备/特殊权限位 |
| `.tar.gz` / `.tgz` | 自研 TAR 流式管道 | `ofsl_zlib`（GZIP 流） | 流式边解边验总字节与膨胀比 |
| `.tar.zst` | 自研 TAR 流式管道 | `ofsl_zstd`（窗口默认 24 / 硬顶 27） | 同步遵守 `zstdWindowLogMax` 硬顶 |
| `.tar.bz2` | 自研 TAR 流式管道 | `ofsl_bzip2`（纯内存静态目标） | 仅调用内存接口，无 `FILE*` I/O |
| `.tar.xz` | 自研 TAR 流式管道 | `ofsl_liblzma`（0BSD 子集） | 设定解码器内存上限，防字典放大 |
| `.rar` / `.7z` 等 | **不支持** | 无 | 方案 A 永久放弃专有 RAR，显式返 `OFSN_ERR_NOT_SUPPORTED` |

### securityHardLimitsAndDenyList [附录 B：安全硬顶、路径拒绝清单与 Local-CD 校验规范]

| 类别 | 强制约束与阈值（SSOT：`ofsl/registry/security-limits.json`） | 违规/超限响应 |
|---|---|---|
| 内存模式上限 | `archiveMaxEntryBytes = 64 MiB`、`archiveMaxTotalBytes = 256 MiB`、`archiveMaxEntries = 10000` | 配置超硬顶返 `OFSN_ERR_INVALID_ARG`；运行超限返 `OFSN_ERR_RESOURCE_EXHAUSTED` |
| 流式落盘上限 | `archiveStreamMaxTotalBytes` 默认 `4 GiB`、硬顶 `64 GiB`；单块受 `RFC-0054` 流背压约束 | 同上；落盘中途失败必须原子清理或中止写入 |
| 压缩炸弹防线 | `archiveMaxRatio` 默认 `100:1`、硬顶 `10000:1`（累计输出 `> 1 MiB` 后判定）；禁止嵌套归档自动递归解包 | 立即中止并返 `OFSN_ERR_RESOURCE_EXHAUSTED` |
| 条目类型拒绝 | 拒绝 `symlink`、`hardlink`、字符/块设备、FIFO、socket 及 `setuid`/`setgid`/`sticky` 位 | 立即拒绝整包或该条目，不创建任何磁盘对象 |
| 路径穿越与 Win 绕过 | 复用 L0 路径原语：拒绝 `..`、绝对路径、深度 `> pathDepthMax(64)`、NUL/控制符、Win 保留名（`CON`/`PRN`/`AUX`/`NUL`/`COM1..9`/`LPT1..9` 及尾随点空格）、NTFS ADS（`:`）、UNC（`\\server\share`）、`C:relative` 及 `\\?\`/`\\.\` | 一律拒收并返 `archive` 路径违规错误码 |
| ZIP Local-CD 一致性 | 校验 Local File Header 与 Central Directory 的文件名、方法、CRC32、压缩/原始尺寸、偏移完全匹配；按偏移排序校验相邻条目无字节区间重叠 | 不一致或区间重叠立即拒收（防解析差异与伪造条目） |

### targetAndP14Matrix [附录 C：6 维 @ofsl.target_support 与 P14 权限矩阵]

| API 能力域 | P14 `attributes.requires` | `web` 状态与诊断 | Native 5 端边界 |
|---|---|---|---|
| 内存归档（`list`/`extractMemory`/`createMemory` + 内存流） | `[]`（纯计算/内存） | **`supported`** | 全 6 端 `supported`（C++ Core 与 TS/WASM P5 同向量） |
| 流式落盘解包（`extractToManagedUri`） | `["filesystem.write"]`（读源归档另需 `filesystem.read`） | `unsupported`（`TS2684` + `-5`） | 仅接受受管 `FileSystemUri`+`grant`，先验 `O_NOFOLLOW`；Win/Linux 必绿，`macOS`/`aarch64`/无宿主机移动冒烟 `pending` |
| 流式目录打包（`createFromManagedUri`） | `["filesystem.read", "filesystem.write"]` | `unsupported`（`TS2684` + `-5`） | 遍历遵循 `O_NOFOLLOW`、`pathDepthMax(64)` 与 `archiveMaxEntries(10000)`，自动跳过或拒绝符号链接 |
