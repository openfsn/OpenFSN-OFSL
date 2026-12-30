---
id: ofsl-development-python-sdk-development
type: doc.guide
protocol: aiep@1.0
template: GuideV1
status: active
module: docs
version: "1.3"
datetime: "2026-06-28T20:30:00+08:00"
---
# title [Python SDK 开发指南]
> 要求：用一句话概括本指导文档教什么、给谁看。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

本指南教 OFSL 维护者与协作代理如何开发与验证 **Python SDK（ctypes / Native 路径）**：从注册表登记、Generator 模板、ctypes 包装、wheel 打包到 matrix tier-1 测试，禁止纯 Python 重写 Core 算法；release tier-1 仍不含 Python。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 上级受管文档 |
| `overview` | 目的、背景、读者与范围边界 |
| `prerequisites` | 前置阅读、工具链与环境 |
| `steps` | Python SDK 开发步骤（登记 → 模板 → 加载 → 测试） |
| `examples` | ctypes 加载、buffer、子进程矩阵场景 |
| `safetyConstraints` | 禁止项与安全默认值 |
| `validationCommands` | gate 命令与完成定义 |
| `references` | 架构 SSOT 与相关指南 |
| `currentStatus` | 当前实现态与缺口 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[docs/development/README.md](README.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

专册指导 **Python SDK 路径** 的落地：绑定选型为 **ctypes + 同一份 C++ Core 的 Native 动态库**（与 PHP FFI 同属 Native 加载 `.so`，但无 PHP 运行时依赖）；产物由 Generator 发射；开发顺序为 **注册表登记 → python_sdk 模板 → native 构建 → matrix tier-1 adapter**。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

Python 路径属于 **注册表扩展 SDK**（`backend: native_ctypes`）。架构规范见 `SPEC-SDK.md` §13.6F。通用登记见 `SDK-Target-Registry-Development.md`；本文为 **Python / ctypes 专册**。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

Python SDK 模板作者、ctypes 声明维护者、wheel / PyPI 打包维护者、矩阵 adapter 维护者。读完后应能：登记 `python` target；维护 Generator 产出的 ctypes 包装；配置 allowlist 加载；跑 `test:matrix --adapter=python`。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

| 覆盖 | 不覆盖 |
|---|---|
| `dist/python/<module>/` 模板与产物 | C++ Core 算法 |
| ctypes ↔ C API | WASM / runtime |
| PyPI / wheel 内嵌 native | CPython 扩展模块（须 RFC 另立 target） |
| `adapters/python.mjs` | Java JNI（见 Java-SDK-Development.md） |

## prerequisites [前提条件]
> 要求：列出操作前必须具备的环境、工具、权限和知识。每项应可独立检查。

| 前提 | 判定 |
|---|---|
| 注册表已读 | `SDK-Target-Registry-Development.md` 步骤零–二 |
| Python | Python 3.10+ CLI（与 CI 一致） |
| Native 库 | `build/native/<module>/` 已构建 |
| 架构锚点 | `SPEC-SDK.md` §13.6F |

**前置阅读**：

| 文档 | 用途 |
|---|---|
| `SDK-Target-Registry-Development.md` | 登记 `python` target |
| `SPEC-SDK.md` §13.6F | ctypes 强制规则 |
| `SPEC-CAPI.md` | buffer、错误码 |
| `Generator-Development.md` | 模板纪律 |
| `matrix-test-framework.md` | subprocess JSON adapter |

## steps [操作步骤]
> 要求：按执行顺序列出步骤。每步包含操作说明和预期结果。复杂步骤用子节拆分。 可选用 GFM 复选框 `- [ ]` 标注可执行项；流程定义不强制。

### step1Register [步骤一：注册表启用 python target]
> 要求：必须先登记。

- [x] `sdk-targets.json`：`id: python`、`backend: native_ctypes`、`templateGroup: python_sdk`、`matrixAdapter: python`、`matrixInvoke: subprocess_json`、`matrixTierDefault: 1`（`crypto` 已由 RFC 0002 Scope A 升为 matrix tier-1）。
- [x] `security.subprocessNoShell: true`、`nativeLibAllowlistRoot` 指向 `build/native/<module>/`。
- [x] `modules.json` 为 `crypto` 启用 `"python"` 与 `matrix.tier1`。
- 预期：注册表闭合（T1 后）。

### step2Templates [步骤二：Generator 模板（python_sdk 组）]
> 要求：只改模板。

| 模板（目标态） | 产出 |
|---|---|
| `generator/templates/python_sdk/sdk.py.ejs` | `dist/python/<m>/<SdkSurface>.py` |
| `generator/templates/python_sdk/_ffi.py.ejs` | `dist/python/<m>/_ffi.py`（ctypes 声明） |
| `generator/templates/python_sdk/pyproject.toml.ejs` | PyPI 包描述 |
| `generator/templates/matrix_driver/python.ejs` | 矩阵子进程驱动（stdin JSON 行） |

- [x] 公开类 `<SdkSurface>`；文件名等于类名，使用 OpenFSN PascalCase，缩写段全大写，类名与 §13.6D 一致。
- [x] `create()` / `destroy()`；`__del__` 仅兜底。
- [x] 类型注解与 IDL 1:1。
- 预期：`check:generator-template-contracts` 通过。

### step3CtypesBoundary [步骤三：ctypes 边界要点]
> 要求：只包装 C API。

| concern | 规则 |
|---|---|
| 加载 | `ctypes.CDLL(allowlist_path)`；禁任意路径 |
| 签名 | Generator 从 C API 头生成 `argtypes` / `restype` |
| buffer | `bytes` → `ofsn_alloc` + `memmove` → 调用 → 读出 → `ofsn_free` |
| 错误 | `ofsn_status_t != 0` → 抛 `OFSLError` 四字段 |
| 算法 | 禁纯 Python 实现 Core 能力（P4） |

### step4Pack [步骤四：wheel / PyPI（目标态 T4）]
> 要求：`pack.kind: pypi` 从注册表推导。

- [ ] wheel 内 `native/<platform>/libofsl_<m>.so`（或平台等价物）。
- [ ] 包名 `openfsn-ofsl-<module>`。
- 预期：`pip install` 后 allowlist 内加载成功。

### step5Matrix [步骤五：矩阵 tier-1 adapter]
> 要求：subprocess-json，shell:false。

- [x] `tests/framework/adapters/python.mjs` 调 `subprocess-json` 基类。
- [x] 驱动：Generator 产出 `MatrixMain.py`；协议与 `cpp.mjs` / `php.mjs` 一致：`{ method, input: hex }` → `{ ok, bytes }` / `{ ok:false, error }`。
- [x] `npm run test:matrix -- crypto -- --adapter=python`。
- 预期：matrix tier-1 失败须 fail-fast；JSON 输出须校验（E7）；release tier-1 仍不含 Python。

## examples [示例]
> 要求：提供可验证示例。代码、命令或配置类指导应给出完整可运行示例；流程、协作或概念类指导应给出可执行场景示例。每个示例标注输入、操作和预期输出。

### exampleSubprocessProtocol [示例：矩阵驱动 JSON 行]
> 输入 stdin：`{"method":"aes256GcmEncrypt","input":"001122..."}`  
> 预期 stdout 末行：`{"ok":true,"bytes":"..."}` 或 `{"ok":false,"error":{...}}`；adapter 用 `shell: false` spawn Python。

### exampleAllowlist [示例：CDLL 路径]
> 输入：从用户 home 目录 `CDLL("~/libhack.so")`。  
> 预期：判定违规；合法为 `build/native/crypto/libofsl_crypto.so` 或 wheel 内嵌路径。

## safetyConstraints [安全约束]
> 要求：列出执行本教程时的禁止事项与安全注意点。每行写明禁止动作或风险点及对应的安全做法；明确不得在文档或示例中写入真实密钥、令牌、口令等敏感凭据。

| 禁止 | 原因 |
|---|---|
| 纯 Python 密码学 / 业务算法 | P4 |
| `shell: true` 启动矩阵驱动 | E6 |
| 任意路径 `CDLL` | allowlist |
| 依赖 `@openfsn/ofsl-runtime` | P8 |
| cffi / 扩展模块未经 RFC 登记为新 target | 增量注册纪律 |

## validationCommands [验证命令]
> 要求：仅以描述性文本记录读者应自行执行哪些验证命令及预期结果。本节为纯说明，引擎不执行、不解析、不联网，不得演化为可执行槽位。每行写明验证目的与对应命令文本。

| 命令 | 说明 |
|---|---|
| `npm run emit:generator -- --module crypto` | emit python 模板后 |
| `npm run check:sdk-target-registry` | T1 |
| `npm run test:matrix -- crypto -- --adapter=python` | matrix tier-1 |
| `python -c "..."` | 本地 smoke（模板落地后） |

**完成定义（Python 路径）**：

- [x] `python` target 登记且模块启用
- [x] ctypes 只调 `ofsn_*`；OFSLError 四字段
- [x] 矩阵 adapter subprocess `shell: false`
- [x] E1–E8 自检

## references [参考资料]
> 要求：列出相关外部参考资料或权威来源的链接；不要在 references 中重复记录父级文档，父级关系以 parent 节为唯一真源。

### externalReferences [外部参考]
> 要求：列出相关外部参考资料、标准文档或资料入口的链接。

本专册不引入外部 ctypes / PyPI 规范链接；实现规则以仓库内 SSOT 为准。

### authoritativeSources [权威来源]
> 要求：列出可作为依据的权威来源链接；不要记录父级文档。

| 文档 | 用途 |
|---|---|
| `SPEC-SDK.md` §13.6F | Python ctypes 架构规范 |
| `spec-compiler/sdk-target-registry.md` | 注册表 |
| `SDK-Target-Registry-Development.md` | 通用流程 |
| `Java-SDK-Development.md` | 对照 JNI 专册 |
| `modules/_tooling/sdk-target-registry-plan.md` | T4 里程碑 |

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

**指南 active**；python target 已在注册表启用，Generator 模板已产出 `dist/python/crypto/Crypto.py` canonical `<SdkSurface>` 公开类、`_ffi.py`、`MatrixMain.py`、`OFSLError.py` 与 `pyproject.toml`。OpenFSN canonical `<SdkSurface>` 生成状态已落地；剩余未完成边界收束为 wheel / PyPI 打包、发布交付目录与更完整的矩阵验收。

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

T5：wheel / PyPI 打包链（`sdk-packages.mjs` `pythonPackage()`）、发布交付目录与矩阵验收；OpenFSN canonical SDK 命名生成本身已由 `dist/python/crypto/Crypto.py` 证实落地。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

T4 已交付：`python_sdk` 五模板、`python` target、`python.mjs`；`test:matrix --adapter=python --suite=smoke` 15/15。当前 canonical `Crypto.py` 产物已落地，Python 已为 crypto matrix tier-1；剩余缺口为 wheel / PyPI 打包、发布交付目录与 release tier-1 升格（如需，须另走 RFC）。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.3 | 2026-06-29 | 根据 `dist/python/crypto/Crypto.py` 与 RFC 0002 Scope A 证据，更正 Python `<SdkSurface>` 迁移状态为 Generator 已落地，并将 Python 从旧 matrix tier-2 口径更新为 crypto matrix tier-1；剩余缺口限定为 wheel / PyPI 打包、发布交付目录与 release tier-1 升格。
- 1.2 | 2026-06-28 | Python 模板目标态同步 OpenFSN canonical `<SdkSurface>` 命名；当日 currentStatus 记录迁移前状态，后续 1.3 已更新为 Generator 产物落地。
- 1.1 | 2026-06-27 | T4 落地：python_sdk 模板、python.mjs、tier-2 smoke 15/15；步骤勾选与 currentStatus 同步。
- 1.0 | 2026-06-27 | 首版：Python SDK（ctypes）独立开发指南，覆盖登记、模板、ctypes 边界、wheel、矩阵 subprocess adapter。
