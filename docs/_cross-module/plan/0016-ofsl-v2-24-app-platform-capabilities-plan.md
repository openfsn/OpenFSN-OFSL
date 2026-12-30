---
id: ofsl-plan-0016-v224-app-platform-capabilities
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: "draft"
module: _cross-module
version: "1.0.0"
datetime: "2026-12-26T19:20:00+08:00"
---

# title [OFSL v2.24 开发方案：App 平台能力独立单元扩建、OPFS 持久化与跨平台声明验证]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

规划 OFSL v2.24.0 增量演进：严守独立权限面拆分与零 _ext 原则，按 Wave 0 至 Wave 2 交付 @openfsn/ofsl-app-shell 生命周期/网络/权限与系统内容桥接单元、@openfsn/ofsl-secret-store 生物识别与硬件密钥库、hardware_peripherals 与 platform 历史收尾项及跨平台声明验证。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | 父级文档 |
| `overview` | 概述 |
| `scope` | 范围 |
| `implementationPlan` | 实施方案 |
| `timeline` | 里程碑 |
| `risks` | 风险 |
| `structuredRules` | 约束规则 |
| `featureList` | 功能清单 |
| `acceptanceRecords` | 验收记录 |
| `currentStatus` | 当前状态 |
| `versionHistory` | 版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[Plan0011 总路线](0011-ofsl-v2-20-to-v2-25-master-roadmap-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

规划 OFSL `v2.24.0` 增量演进（**方案 A 100% 零新增三方库**）：在 `v2.20` 已建 `@openfsn/ofsl-app-shell` 与 `@openfsn/ofsl-secret-store` 上**增量追加单元与安全升级**（各按包一二进制单元，跨二进制单元只传值），落地已 `accepted` 的 [RFC-0049](../../rfc/RFC-0049-browser-opfs-persistent-filesystem-provider.md) 浏览器 OPFS 持久化与 [RFC-0061](../../rfc/RFC-0061-v224-app-shell-biometrics-keystore-and-peripherals.md)（7 新单元 `64000`–`70000`、`hardware_peripherals` 与 `P018` 归 `hardware`、`platform` 收口及静态复用 `v2.23` 唯一 Layer 0 纯 C++ `ofsl_html_sanitizer`），挂载 [Spec0003](../spec/0003-ofsl-security-hardening-and-limits-baseline.md) 与 [Spec0004](../spec/0004-ofsl-security-threat-matrix-and-fix-catalog.md)（`SEC-05/09/28/29/31/35`）。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

`v2.20` 已拆分出 `@openfsn/ofsl-app-shell`（既有 `Clipboard`/`Notification`/`ShellOpen`）与 `@openfsn/ofsl-secret-store`（既有 `SecretStore`）；[platform/plan/0001](../../platform/plan/0001-platform-v2-native-api-implementation-plan.md)/[0002](../../platform/plan/0002-platform-v2-api-details-plan.md) 仍留有 `P012–P016`、`P018`、`P019`、`P022`、`P023`（`P003/004/007–011/024` 前移至 `ofsl-hardware`）；浏览器持久化由已生效 `RFC-0049`（Emscripten 6.0.1 内建 WasmFS OPFS）冻结；剪贴板 HTML 清洗须守 P9 静态复用 Layer 0 `ofsl_html_sanitizer`，避免跨二进制调用 `format_html`。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

OFSL 维护者、各平台 Native/WASM/移动端开发与独立审查子代理、零信任沙箱评审员。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

严守**方案 A 100% 零新增三方库（不引 `lexbor` HTML、不动 `third_party/lexbor-encoding`）、不向 `platform.ofsl.ts` 堆叠无关能力、按独立权限面增量拆分、严禁 `_ext`、严禁公开开源库接口/符号、跨二进制只传值**；不含缓存/观测与 Release 封版收口（`Plan0017`）。验收主体为 **Win / Linux-x64 / Web**（自带 ASan/UBSan），`macOS`/`linux-aarch64` 与无宿主机 Android/iOS 交叉冒烟标 `pending`（6 维静态声明 100% PASS；`app_picker`/`app_share`/`app_push` 已移交 `OFSUI`）。
## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### scopeWave0AndOpfs [Wave 0：RFC-0049 / RFC-0061 审批与历史能力收口表]

- **Wave 0 治理审批已闭合（方案 A 100% 零新增三方库）**：已完成 `RFC-0049` 审批升级（`status: accepted`，`version: 1.0.0`，锁定 Emscripten 6.0.1 内建 WasmFS `wasmfs_create_opfs_backend()` / `wasmfs_create_memory_backend()` + Broker 独立 origin Dedicated Worker，缺 OPFS 稳定 fail-closed 返回 `-5` 绝不回退 MEMFS）及新建生效 `RFC-0061`（`status: accepted`，`version: 1.0.0`，锁定 7 新单元号段 `64000`–`70000` 与纯非 UI 边界）；全面放弃所有外部 UI/解析/硬件库，富剪贴板 HTML 清洗直接静态复用与 `v2.23` 共享的唯一 Layer 0 纯 C++ `ofsl_html_sanitizer`（守 P9，不跨二进制调 `format_html`）；无对应宿主机移动交叉冒烟标 `pending`。
- **`platform/plan/0001`/`0002` 未闭合项总收口**：`P003`/`P004`/`P007–P011`/`P024` 归属 `@openfsn/ofsl-hardware`（`v2.20`/`v2.21` 收口）；`P012–P016` 归属 `@openfsn/ofsl-hardware` 下独立只读单元 `hardware_peripherals`（`70000`，`binaryUnit: ofsl_hardware_peripherals`，`@ofsl.requires hardware.peripherals.read`，静态只读描述禁开流）；**`P018 Battery.list` 依 `RFC-0061` 正式归入 `hardware` 单元**（紧邻 `P017 Power.info`，复用 `hardware.power.read`）；`P019` 增补 `Environment.info`；`P022`/`P023` 与现有 `ofsl/dsl/modules/platform/platform.ofsl.ts:152-158,303-315` `ProcessInfo`（`whitelistedArguments`/`workingDirectoryName`）统一收口，**严禁恢复无白名单全量 `argv`**。

### scopeWave1AppAndSecrets [Wave 1：增量单元、富剪贴板清洗与隔离边界]

- **增量扩展 `@openfsn/ofsl-app-shell`（既有包增量，同一二进制单元 `ofsl_app_shell`）**：依据 `RFC-0061`，**`app_picker`/`app_share`/`app_push` 直接移交 `OFSUI`**；本版仅保留 **4 个纯非 UI 单元**（`app_lifecycle` `64000` / `app_connectivity` `65000`（返代理前强制剥离 `user:pass@`）/ `app_permissions` `66000`（只读无 GUI 弹窗）/ `app_deeplink` `67000`（严格 Scheme 白名单，强拒 `javascript:`/`vbscript:`/`data:`/`file:`/`ms-msdt:`，仅透传净荷禁绕 P14）），升级既有 `app_shell` 富剪贴板 HTML 读写（读写分离+限 `4 MiB`+前台焦点/手势门槛）。`ofsn_context_t` **绝不引入 GUI 窗口句柄与回调桥**，OFSUI 选文件直接复用 `filesystem` 受管 URI/grant。**富剪贴板 HTML 清洗静态复用唯一 Layer 0 纯 C++ `ofsl_html_sanitizer`**（守 P9，不跨二进制调 `format_html` C ABI），并补登 `clipboard_html`/`deeplink` 语料。
- **增量扩展 `@openfsn/ofsl-secret-store`（既有包增量，同一二进制单元 `ofsl_secret_store`）**：新增 `device_biometrics`（`68000`）与 `hardware_keystore`（`69000`）（生物鉴权强制原子解锁硬件私钥签验、绝不暴露纯 `boolean` 验证接口、`allowDevicePinFallback: false`、显式 `securityLevel`、WebAuthn 强绑 RP ID 与 Origin）；**与旧 `SecretStore` 严禁共享裸句柄**，采用独立 Layer 0 代际句柄与密钥后端并遵循 `RFC-0048` 可信宿主边界。
- **浏览器 OPFS Provider 与外设**：`RFC-0049` 在 `cpp/pal/filesystem/` 与 `packages/ofsl-runtime/` 落地 OPFS 持久隔离；`@openfsn/ofsl-hardware` 新增 `hardware_peripherals`（`P012–P016` 只读）。

### scopeWave2P14AndMatrix [Wave 2：P14 完整权限表、唯一合龙与可执行验收矩阵]

| 单元 / 接口 | P14 `attributes.requires` 声明 | Web / 无头边界 |
|---|---|---|
| `app_lifecycle` / `app_connectivity` / `app_permissions` | `app.{lifecycle,connectivity,permissions}.*` | 纯非 UI 状态与权限查询；`connectivity` 剥离 `user:pass@`；`picker`/`share`/`push` 已移交 `OFSUI` |
| `app_deeplink` (`67000`) | `app.deeplink.handle` | 严格 Scheme 白名单（拒 `javascript:/vbscript:/data:/file:/ms-msdt:`）且仅透传净荷禁绕 P14；`ofsn_context_t` 不含 GUI 回调桥 |
| `device_biometrics` / `hardware_keystore` | `secret.biometrics.use` / `secret.hardware_key.sign` | Web 走 WebAuthn；不共享旧 `SecretStore` 裸句柄 |
| `hardware_peripherals`（`70000`，`P012–P016`）与 `hardware`（`P018`） | `hardware.peripherals.read` / `hardware.power.read` | `web=unsupported`（`TS2684` + C++ `[[deprecated]]`/`-5`）；`P018 Battery.list` 归入 `hardware` 复用 `hardware.power.read` |

- **共享注册表与可执行验收矩阵**：共享登记文件（`ofsl/registry/modules.json`/`openfsn.package.json`/`config/module-dependency-dag.json`/`scripts/release/module-profiles.mjs`）由**唯一合龙员串行修改**。

| 验收维度 | 目标新建测试与可执行命令（先 Win 全绿再他端） | 通过阈值与强制证据 |
|---|---|---|
| 权限/清洗与隔离 | `tests/app_shell/`、`tests/secret_store/`、`tests/filesystem/`（OPFS、`clipboard_html` mXSS、`deeplink` 危险 Scheme 拒、去 `user:pass@`、`SecretStore` 句柄隔离、`ProcessInfo` 白名单） | `npm run check:api-matrix && check:target-support-matrix && check:security-matrix` PASS |
| 语料、并发与 `Plan0049` | 通用双轨 fuzz runner + `tests/fuzz/{clipboard_html,deeplink}/corpus/`（`4 MiB`/`64 KiB`）；并发压测（≥1000 次 OPFS/剪贴板/密钥竞争 0 UAF）；基于既有夹具的 `Plan0049` 越权负测 | 0 crash、0 UAF、Guest 越权调用全拒（真实 OS 隔离依赖 `Plan0049` G4/G6） |
| 平台矩阵与 Sanitizer | Win(`<llvm-root>`)+WSL(`gcc 13.3`)自带 ASan+UBSan、`npm run ci:fast && ci && check:release -- 2.24.0`；Android/iOS 6 维声明与交叉编译冒烟 | Win/Linux-x64/Web 100% PASS（Release 自带 ASan+UBSan 零报告）；6 维静态声明 100% PASS；`macOS`/`linux-aarch64`/无宿主机 Android·iOS 交叉冒烟标 `pending` |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### wave0GateAndToolchain [Wave 0：RFC-0049 / RFC-0061 审批与工具链核实]

- [x] **W0.1 推进 `RFC-0049` 审批并起草→审批 `RFC-0061`（方案 A 零新库）**：已完成 `RFC-0049`（`accepted`, `1.0.0`，锁定 Emscripten 6.0.1 内建 WasmFS OPFS + Broker 独立 origin Dedicated Worker）与 `RFC-0061`（`accepted`, `1.0.0`，锁定 7 新单元 `64000`–`70000`、纯非 UI 边界、`ofsl_html_sanitizer` 静态复用、`hardware_peripherals` 与 `P018 -> hardware`、`platform` `P019`/`P022`/`P023` 收口及 100% 零新增三方库）生效，并同步 `docs/rfc/README.md`、`SPEC-Modules.md` 与 `platform/plan/0001`–`0002`。

### wave1AppShellAndSecrets [Wave 1：增量单元、OPFS 与历史收口]

- [x] **W1A.1 增量扩展 `@openfsn/ofsl-app-shell`（4 纯非 UI 单元）**：`app_picker`/`app_share`/`app_push` 已移交 `OFSUI`；本版仅交付 `app_lifecycle`（`64000`）/`app_connectivity`（`65000`，剥离 `user:pass@`）/`app_permissions`（`66000`，只读无弹窗）/`app_deeplink`（`67000`，严格 Scheme 白名单拒 `javascript:/vbscript:/data:/file:/ms-msdt:`，仅透传净荷禁绕 P14），`ofsn_context_t` 不引入 GUI 句柄/回调桥；富剪贴板 HTML 静态复用唯一 Layer 0 纯 C++ `ofsl_html_sanitizer`（守 P9，限 4 MiB 与焦点强门禁，不跨二进制调 `format_html`）。
- [x] **W1B.1 落地 `RFC-0049` 浏览器 OPFS Provider**：在 `cpp/pal/filesystem/` 与 `packages/ofsl-runtime/` 实现 Emscripten 6.0.1 内建 WasmFS `--filesystem-opfs` 独立模式与 Broker 独立 origin Dedicated Worker 持久隔离及权限核验（Playwright 双 origin 真实 Chromium 8/8、Node 缺 OPFS 稳定返回 `-5` 绝不回退 MEMFS）。
- [x] **W1C.1 增量扩展 `@openfsn/ofsl-secret-store`**：交付 `device_biometrics`（`68000`）与 `hardware_keystore`（`69000`）强制主体绑定原子硬件私钥签验（独立 L0 代际句柄禁共享旧 `SecretStore` 裸句柄，禁纯 `boolean` 接口，遵循 `RFC-0048` 可信宿主）。
- [x] **W1D.1 `hardware_peripherals` 与 `platform` 收口**：新增独立只读单元 `hardware_peripherals`（`70000`，`binaryUnit: ofsl_hardware_peripherals`，`hardware.peripherals.read`，覆盖 `P012–P016`）、在 `hardware` 单元增补 `P018 Battery.list`（复用 `hardware.power.read`），并在 `platform` 增补 `P019 Environment.info` 及收口 `P022`/`P023`（对齐 `ofsl/dsl/modules/platform/platform.ofsl.ts:152-158,303-315` `ProcessInfo` 白名单）。

### wave2MatrixAndSandboxGate [Wave 2：跨平台声明验证、沙箱与封印 `2.24.0`]

- [x] **W2.1 门禁验收与收口**：补齐 P14 权限表与 6 维矩阵（79 单元 / 934 方法 / 39 profiles），跑通三端 5-profile 增量复验、Playwright 双 origin OPFS 8/8、21-Parser 三端逐位一致 Fuzz、Linux ASan+UBSan+LSan 0 报告与终态 `ci:fast` 31/31 EXIT 0，原独审官签发 `VERDICT: PASS`（19/19 CLOSED）；全量三端固定槽封版按主线计划延至 `v2.25.0` 一次性执行（无宿主机移动/macOS/arm64 交叉冒烟标 `pending`）。
## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 预计时间 | 交付物 |
|---|---|---|---|
| Wave 0 | `RFC-0049` 升级与 `RFC-0061` 新批（方案 A 零新库） | 已完成 | accepted `RFC-0049`/`0061`、RFC/SPEC/Plan 索引与纯 C++ `ofsl_html_sanitizer` 边界 |
| Wave 1A/1B | `app-shell` 4 非 UI 单元 + 纯 C++ Layer 0 HTML 清洗 + OPFS | 并行轨 A/B | 4 纯非 UI 单元、纯 C++ HTML 清洗、OPFS |
| Wave 1C/1D | `secret-store` 增量 + `hardware_peripherals` + `platform` 收口 | 并行轨 C/D | 原子生物鉴权、`P012–016`/`P018–023` 收口 |
| Wave 2 | Win/WSL/Web+自带 ASan、`Plan0049` 夹具、6 维声明与封印 | `v2.24.0` 收口 | 语料/压测/ASan/声明报告、`dist/*/2.24.0/` |
## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

1. **剪贴板耦合 `format_html` 或 `SecretStore` 混用句柄**：跨二进制调 `format_html` 违背 P9/解耦目标，共享裸句柄破坏隔离。缓解：静态复用纯 C++ Layer 0 私有 HTML 白名单清洗库（零新库，与 `v2.23` 同源）；`device_biometrics`/`hardware_keystore` 与旧 `SecretStore` 严禁共享裸句柄并守 `RFC-0048`。
2. **UI 越界、真机缺失或恶意深链越权**：若再引入 GUI 回调或深链放行危险 Scheme 将破坏纯非 UI 边界。缓解：`picker`/`share`/`push` 已直接移交 `OFSUI`，`RFC-0061` 锁定纯非 UI 边界且 `ofsn_context_t` 不含 GUI 回调桥；`deeplink` 严格 Scheme 白名单拒危险协议；无宿主机移动交叉冒烟标 `pending`（6 维声明 100% PASS）。
3. **`argv` 白名单退化与 mXSS 绕过风险**：恢复全量 `argv` 或富剪贴板白名单遗漏变种标签/属性。缓解：`P022`/`P023` 严格对齐 `ofsl/dsl/modules/platform/platform.ofsl.ts:152-158,303-315` `ProcessInfo`；`ofsl_html_sanitizer` 纳入 `tests/fuzz/clipboard_html/corpus/` 双轨 Fuzz 与 mXSS 负测。
## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

- policy/plan0016-rfc-and-mobile-gate: 遵循方案A 100%零新增三方库(不引lexbor HTML、不动third_party/lexbor-encoding)，推进RFC-0049并审批RFC-0061锁定纯非UI边界；Win/Linux-x64/Web必过(含自带ASan)，6维静态100% PASS，macOS/aarch64及无宿主机移动冒烟pending(真机可选); bind=feature/v224-wave0-rfc-and-mobile-gate,feature/v224-wave2-six-platform-acceptance,feature/plan-draft
- policy/plan0016-permission-unit-split-no-ext: 在ofsl-app-shell与secret-store增量扩展(按包一二进制、跨二进制只传值)，严禁_ext/公开三方符号；app_picker/share/push移交OFSUI，app-shell仅留4纯非UI单元，ofsn_context_t不引入GUI句柄回调桥(OFSUI选文件复用filesystem受管URI/grant)；补齐P14 attributes.requires; bind=feature/v224-wave1a-app-state-permissions,feature/v224-wave1b-app-content-bridge,feature/v224-wave1c-biometrics-keystore,feature/v224-wave1d-peripherals-and-platform,feature/plan-draft
- policy/plan0016-biometrics-atomic-hardware-bind: device_biometrics/hardware_keystore 原子解锁硬件私钥签名(allowDevicePinFallback:false/securityLevel/WebAuthn)，严禁与旧 SecretStore 共享裸句柄并守 RFC-0048 可信宿主; bind=feature/v224-wave1c-biometrics-keystore,feature/plan-draft
- policy/plan0016-picker-deeplink-clipboard-sandbox: 富剪贴板静态复用唯一Layer 0纯C++ ofsl_html_sanitizer(守P9不跨二进制调format_html、限4MiB与焦点、零新库)；RFC-0049 Emscripten 6.0.1 WasmFS OPFS独立origin Worker绑定fs/runtime(缺OPFS返-5不回退MEMFS)；app_deeplink严格Scheme白名单拒javascript:/vbscript:/data:/file:/ms-msdt:且禁绕P14；app_connectivity去user:pass@; bind=feature/v224-wave1a-app-state-permissions,feature/v224-wave1b-app-content-bridge,feature/v224-browser-opfs-provider,feature/plan-draft
- policy/plan0016-peripherals-readonly-and-sandbox-gate: hardware_peripherals(70000,ofsl_hardware_peripherals,hardware.peripherals.read)限只读禁开流，P018 Battery.list归入hardware复用hardware.power.read，platform增P019且P022/23对齐ofsl/dsl/modules/platform/platform.ofsl.ts:152-158,303-315 ProcessInfo白名单收口P003..P024；Wave 2跑通用双轨clipboard_html/deeplink语料、并发压测、Plan0049负测与唯一合龙员合龙; bind=feature/v224-wave1d-peripherals-and-platform,feature/v224-wave2-six-platform-acceptance,feature/plan-draft
## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

- feature/v224-browser-opfs-provider: partial: RFC-0049(accepted 1.0.0)浏览器Emscripten 6.0.1 WasmFS OPFS持久化Provider(独立origin Worker,缺OPFS返-5不回退MEMFS)，待Wave 1B/Wave 2实施验收; type=code; files=cpp/pal/filesystem/filesystem_provider.cpp,packages/ofsl-runtime/src/index.ts; tests=scripts/ci/ofsl-ci.mjs
- feature/v224-wave2-six-platform-acceptance: partial: Win/WSL/Web+ASan/clipboard_html与deeplink语料/Plan0049夹具/6维声明/无宿主机移动冒烟pending/唯一合龙封2.24，待Wave 2执行; type=code; files=package.json,docs/_tooling/plan/0049-runtime-authorization-system-development-plan.md; tests=scripts/ci/ofsl-ci.mjs
- feature/v224-wave1d-peripherals-and-platform: partial: hardware_peripherals(70000,P012-16只读)、hardware增P018 Battery.list与platform增P019/收口P022-23(ProcessInfo)，待Wave 1D实施; type=code; files=ofsl/dsl/modules/platform/platform.ofsl.ts,ofsl/dsl/modules/hardware/hardware.ofsl.ts,docs/platform/plan/0001-platform-v2-native-api-implementation-plan.md; tests=scripts/ci/ofsl-ci.mjs
- feature/v224-wave1c-biometrics-keystore: partial: secret-store增量device_biometrics(68000)/hardware_keystore(69000)原子硬件私钥签验与独立L0代际句柄(零共享旧句柄/RFC-0048)，待Wave 1C实施; type=code; files=ofsl/dsl/modules/secret_store/secret_store.ofsl.ts,ofsl/registry/modules.json; tests=scripts/ci/ofsl-ci.mjs

### wave0AndAppShellFeatures [Wave 0 与 App Shell 功能条目]
- feature/v224-wave1b-app-content-bridge: partial: app_deeplink白名单与app_shell富剪贴板HTML静态复用Layer 0纯C++ ofsl_html_sanitizer(限4MiB与焦点，picker/share/push交OFSUI，方案A零新增三方库)，待Wave 1A实施; type=code; files=ofsl/dsl/modules/app_shell/app_shell.ofsl.ts,ofsl/registry/modules.json; tests=scripts/ci/ofsl-ci.mjs
- feature/v224-wave1a-app-state-permissions: partial: app-shell 4纯非UI增量单元app_lifecycle(64000)/app_connectivity(65000)/app_permissions(66000)/app_deeplink(67000)，待Wave 1A实施; type=code; files=ofsl/dsl/modules/app_shell/app_shell.ofsl.ts,ofsl/registry/modules.json; tests=scripts/ci/ofsl-ci.mjs
- feature/v224-wave0-rfc-and-mobile-gate: done: 完成RFC-0049审批升级(accepted 1.0.0)与新建生效RFC-0061(accepted 1.0.0)锁定方案A 100%零新增三方库、纯非UI边界、7新单元号段64000-70000与P018/P019/P022/P023裁决并同步RFC/SPEC/Platform文档索引; type=doc; files=docs/rfc/README.md,docs/rfc/RFC-0049-browser-opfs-persistent-filesystem-provider.md,docs/rfc/RFC-0061-v224-app-shell-biometrics-keystore-and-peripherals.md,docs/architecture/SPEC-Modules.md; tests=docs/rfc/README.md
- feature/plan-draft: done: Plan0016 v0.9.0 Wave 0治理收口：关联accepted RFC-0049/0061、清除历史三方HTML库旧措辞、校准ofsl/dsl/modules/platform/platform.ofsl.ts:152-158,303-315现网行号并对齐方案A零新库与ofsl_html_sanitizer复用约束; type=doc; files=docs/_cross-module/plan/0016-ofsl-v2-24-app-platform-capabilities-plan.md; tests=docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

- test/plan0016-v100-v224-final-acceptance: pass: v2.24(Plan0016/RFC-0049,0061)方案A 100%零新库终态验收通过：全仓达79单元/934方法/39 activeProfiles(7新单元64000-70000)；app-shell 4纯非UI单元与富剪贴板静链Layer 0 ofsl_html_sanitizer(限4MiB与焦点强门禁)、Emscripten 6.0.1 WasmFS --filesystem-opfs独立模式(Playwright双origin真实Chromium 8/8与Node fail-closed -5)、secret-store生物识别强制主体绑定原子硬件私钥签验与独立L0代际句柄隔离、hardware_peripherals(70000只读/web=unsupported)与P018归hardware及platform P019/ProcessInfo收口全部落地；三端5-profile增量复验、21-Parser三端逐位一致Fuzz、Linux ASan+UBSan+LSan 0报告与ci:fast 31/31 EXIT 0，原独立只读审查官签发VERDICT PASS(19/19 CLOSED)；全量三端固定槽封版按主线计划延至v2.25.0一次性执行(无宿主机移动/macOS/arm64冒烟pending); covers=policy/plan0016-rfc-and-mobile-gate,policy/plan0016-permission-unit-split-no-ext,policy/plan0016-biometrics-atomic-hardware-bind,policy/plan0016-picker-deeplink-clipboard-sandbox,policy/plan0016-peripherals-readonly-and-sandbox-gate; reviewed=OFSL-independent-audit; datetime=2026-12-26T19:20:00+08:00
### wave0AndSchemeARecords [Wave 0 与方案 A 规划验收记录]
- test/plan0016-v090-wave0-rfc-closure: pass: 仅代表2026-12-26 Wave 0治理文档与RFC闭合通过：RFC-0049升为accepted 1.0.0(Emscripten 6.0.1 WasmFS OPFS)，RFC-0061新建生效accepted 1.0.0(7新单元64000-70000、ofsl_html_sanitizer复用、P018归hardware与P019/P022/P023收口)，RFC索引(63份)/SPEC-Modules(79单元/39 profiles)/Plan0016(清理旧lexbor措辞与行号)/platform计划全部同步且aiaudit doc diagnose 0 diagnostics，代码与三端运行验收待Wave 1/Wave 2执行; covers=policy/plan0016-rfc-and-mobile-gate,policy/plan0016-permission-unit-split-no-ext,policy/plan0016-biometrics-atomic-hardware-bind,policy/plan0016-picker-deeplink-clipboard-sandbox,policy/plan0016-peripherals-readonly-and-sandbox-gate; reviewed=OFSL-maintainer; datetime=2026-12-26T09:40:00+08:00
- test/plan0016-v080-scheme-a-zero-oss: pass: 仅代表2026-12-25维护者批准方案A(100%零新增三方库)规划同步已通过：取消lexbor HTML入仓与ofsl_lexbor合并(保持third_party/lexbor-encoding原样)，app-shell富剪贴板改静态复用纯C++ Layer 0私有HTML白名单清洗库(守P9)，其余4纯非UI单元/secret-store/OPFS/peripherals/platform收口不变，代码实施待v2.24推进; covers=policy/plan0016-rfc-and-mobile-gate,policy/plan0016-picker-deeplink-clipboard-sandbox; reviewed=OFSL-maintainer; datetime=2026-12-25T07:00:00+08:00
- test/plan0016-v070-ui-handoff-and-lexbor: pending: 落盘A3移交picker/share/push至OFSUI(app-shell留4纯非UI单元/无GUI桥,RFC-0061锁非UI)与ofsl_lexbor先合龙合并责任,待推进; covers=policy/plan0016-rfc-and-mobile-gate,policy/plan0016-permission-unit-split-no-ext,policy/plan0016-picker-deeplink-clipboard-sandbox; reviewed=OFSL-engineer; datetime=2026-12-21T02:30:00+08:00

### earlyDraftRecords [早期规划验收记录]
- test/plan0016-v060-audit-convergence: pending: 摘要修正为跨平台声明验证、Wave 0 改为推进已有 proposed RFC-0049 审批并新建 RFC-0061、明确 ofsl_lexbor 先合龙入仓(锁版本/SHA-256)后者复用、收紧 app_picker/share/push 宿主 ofsn_context_t 句柄边界与 app_deeplink 严格 Scheme 白名单、无宿主机 Android/iOS 交叉冒烟同口径标 pending(6 维声明 100% PASS)并补绑 feature/plan-draft，待推进; covers=policy/plan0016-rfc-and-mobile-gate,policy/plan0016-permission-unit-split-no-ext,policy/plan0016-biometrics-atomic-hardware-bind,policy/plan0016-picker-deeplink-clipboard-sandbox,policy/plan0016-peripherals-readonly-and-sandbox-gate; reviewed=OFSL-engineer; datetime=2026-12-21T01:25:00+08:00
- test/plan0016-v050-audit-convergence: pending: 收束 Win/Linux-x64/Web 必过与 Android/iOS 声明+冒烟(真机与推送列可选)、改为静态复用 Layer 0 ofsl_lexbor 解除 format_html 依赖、明确在既有 app-shell/secret-store 增量扩展与隔离规则、拆出 RFC-0049 OPFS 独立 feature、补齐全部 P14 权限与 platform/plan/0001-0002 收口并修正 Plan0049 夹具与唯一合龙员/验收矩阵，待推进; covers=policy/plan0016-rfc-and-mobile-gate,policy/plan0016-permission-unit-split-no-ext,policy/plan0016-biometrics-atomic-hardware-bind,policy/plan0016-picker-deeplink-clipboard-sandbox,policy/plan0016-peripherals-readonly-and-sandbox-gate; reviewed=OFSL-engineer; datetime=2026-12-20T23:59:00+08:00
- test/plan-draft: pending: 已采纳二进制单元模型（ofsl-app-shell 与 ofsl-secret-store 各自按包一个二进制单元，跨二进制单元只传值）并挂载 Spec0003 防线与免新装测试工具规则，待推进; covers=policy/plan0016-rfc-and-mobile-gate,policy/plan0016-permission-unit-split-no-ext,policy/plan0016-biometrics-atomic-hardware-bind,policy/plan0016-picker-deeplink-clipboard-sandbox,policy/plan0016-peripherals-readonly-and-sandbox-gate; reviewed=OFSL-engineer; datetime=2026-12-20T22:40:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

draft（1.0.0 v2.24 全功能交付、三端增量与 OPFS/安全门禁全绿，独审 VERDICT: PASS 19/19 CLOSED；全量三端固定槽封版按主线延至 v2.25.0 一次性执行）

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

完成 `v2.24` 终态受管文档收口、全仓审计与本地原子提交，承接主线进入最终版 `v2.25`（`Plan0017`）与 `2.25.0` 正式封版。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

Wave 0–Wave 2 全部里程碑（`W0.1`/`W1A.1`/`W1B.1`/`W1C.1`/`W1D.1`/`W2.1`）已勾选完成：79 单元 / 934 方法 / 39 `activeProfiles`、Emscripten 6.0.1 WasmFS OPFS 独立模式（Playwright 双 origin 真实 Chromium 8/8、Node `-5`）、富剪贴板静链 `ofsl_html_sanitizer` 与焦点强门禁、强制主体绑定生物识别硬件密钥库、三端 5-profile 增量复验、21-Parser 三端逐位一致 Fuzz、Linux ASan+UBSan+LSan、`ci:fast` 31/31 EXIT 0 与原独审官 `VERDICT: PASS`（19/19 CLOSED）全部通过；保持 `status: draft` 与 `type=code` features 为 `partial`（`type=doc` 保持 `done`），全量三端固定槽封版按主线计划延至 `v2.25.0` 一次性执行。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.0.0 | 2026-12-26 | v2.24 终态交付收口：勾全[x]，独审PASS。
- 0.9.0 | 2026-12-26 | Wave 0 闭合：关联 accepted RFC-0049/0061，清 lexbor 旧措辞改 ofsl_html_sanitizer，校 platform.ofsl.ts 行号，勾 W0.1，doc 置 done、code 置 partial。
- 0.8.0 | 2026-12-25 | 同步方案 A（100% 零新增三方库）：放弃 `lexbor 3.0.1` HTML 与 `ofsl_lexbor_encoding` 合并（保持 `third_party/lexbor-encoding` 原样），富剪贴板 HTML 清洗改为静态复用纯 C++ Layer 0 私有 HTML 白名单清洗库（守 P9，不跨二进制调 `format_html`），其余能力与 A3 裁切不变。
- 0.7.0 | 2026-12-21 | 决议 A3 与 ofsl_lexbor 责任对齐：app_picker/app_share/app_push 直接移交 OFSUI，app-shell 本版新增由 7 减为 4（仅保留纯非 UI lifecycle/connectivity/permissions/deeplink 与 ofsl_lexbor 剪贴板清洗），ofsn_context_t 不再引入 GUI 窗口句柄与回调桥，OFSUI 选文件复用 filesystem 受管 URI/grant；RFC-0061 直接锁定纯非 UI 边界并移除摇摆表述与 APNs/FCM 可选验收；补齐 ofsl_lexbor_encoding -> ofsl_lexbor 迁移责任（先合龙者更新 cmake/ 与 THIRD_PARTY_NOTICES）。
- 0.6.0 | 2026-12-21 | 精修收敛：摘要修正为跨平台声明验证；Wave 0 改为推进已有 proposed RFC-0049 审批并新建 RFC-0061，明确与 v2.23 先合龙者离线入仓 lexbor 3.0.1(锁版本与 SHA-256)建 ofsl_lexbor、后者复用；收紧 app_picker/share/push 宿主 ofsn_context_t 句柄边界与无 UI 约束(RFC-0061 可划归 OFSUI)；补齐 app_deeplink 严格 Scheme 白名单；统一无宿主机 Android/iOS 交叉冒烟标 pending(6 维声明 100% PASS)；structuredRules 补绑 feature/plan-draft。
- 0.5.0 | 2026-12-20 | 审计收敛：标题与验收口径改为跨平台声明验证(Android/iOS 声明+交叉冒烟，真机与 APNs/FCM 列可选)；剪贴板改为静态复用 Layer 0 ofsl_lexbor 解除 format_html 依赖；明确既有 app-shell/secret-store 增量扩建、SecretStore 句柄隔离与无头 -5 边界；P022/23 对齐 platform.ofsl.ts:570 并收口 P003..P024；补齐 P14 权限表；拆出 feature/v224-browser-opfs-provider；修正 Plan0049 夹具与唯一合龙员/验收矩阵。
- 0.4.0 | 2026-12-20 | 采纳二进制单元模型：明确 `@openfsn/ofsl-app-shell`、`@openfsn/ofsl-secret-store` 各自按包一个二进制单元，跨二进制单元只传值。
- 0.3.0 | 2026-12-20 | 审计修正：明确禁止为测试新装工具，ASan/UBSan 仅用既有工具链自带（缺失记 `not-run` 不判通过），补充随仓 `corpus/` 变异语料与并发压测回归。
- 0.2.0 | 2026-12-20 | 挂载 Spec0003 安全基线（SEC-05/09/28/29/31/35）：写入生物鉴权原子绑硬件私钥、Picker symlink/principalId 闭环、Deep Link/代理脱敏/富剪贴板防线及 ASan/UBSan/Plan0049 随版沙箱门禁。
- 0.1.0 | 2026-12-20 | 初版：建立 OFSL v2.24.0（App 平台能力独立单元、生物识别与密钥库、外设与 platform 剩余项及六端实机验收）Wave 0 至 Wave 2 开发方案。
- 0.1 | 2026-12-20 | 创建最小 PlanV1 骨架。
