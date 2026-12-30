# SQLite 3.46.1 Web OPFS 固定源料

## 来源、身份与许可

本目录保存从 SQLite 官方完整源码归档中逐字节提取的 Web OPFS 上游输入，以及官方 `c-pp.c` 原文件。源归档为 [sqlite-src-3460100.zip](https://sqlite.org/2024/sqlite-src-3460100.zip)，版本 `3.46.1`，`SOURCE_ID`（`manifest.uuid`）为 `c9c2ab54ba1f5f46360f1b4f35d849cd3f080e6fc2b6c60e91b16c63f69a1e33`。完整源码 ZIP SHA-256 为 `DEF3FC292EB9ECC444F6C1950E5C79D8462ED5E7B3D605FD6152D145E1D5ABB4`；这是归档实测值，SQLite 发布页未给该 ZIP 的官方 SHA-256。

此摘要对应**完整源码 ZIP**。它不同于父目录 [`../.ofsl-vendor-marker.json`](../.ofsl-vendor-marker.json) 记录的 `sqlite-amalgamation-3460100.zip` SHA-256 `77823cb110929c2bcb0f5d48e4833b5c59a8a6e40cdea3936b99e199dbbe5784`。

归档根 `LICENSE.md` 已按原字节保存在本目录；SQLite 官方源文件保留原始许可声明与文件头。下表所列文件均逐字节来自该归档；复制只作机械固化，不修改 SQLite、bootstrap 或 OPFS 实现。

## 固定文件和上游入口

| 本目录文件 | 官方源码路径 | 用途 / 入口 |
|---|---|---|
| `api/sqlite3-wasm.c` | `ext/wasm/api/sqlite3-wasm.c` | 官方 Emscripten C wrapper；自身包含 `SQLITE_C` 指定的 `sqlite3.c`，是 Web `ofsl_sqlite` 唯一 SQLite 引擎源。不得再把 `sqlite3.c` 编入同一目标。 |
| `api/EXPORTED_FUNCTIONS.sqlite3-api` | `ext/wasm/api/EXPORTED_FUNCTIONS.sqlite3-api` | 官方 bootstrap 所需的 SQLite C API 导出清单；合并到 database WASM 模块导出。 |
| `api/EXPORTED_RUNTIME_METHODS.sqlite3-api` | `ext/wasm/api/EXPORTED_RUNTIME_METHODS.sqlite3-api` | 官方 bootstrap 所需的 Emscripten 运行时方法清单；与 OFSL 的 `HEAPU8`、`addFunction`、`removeFunction` 一起启用。 |
| `api/pre-js.c-pp.js` | `ext/wasm/api/pre-js.c-pp.js` | 官方 Emscripten 前置 glue；由 `c-pp` 选择 `es6-module` 分支并作为 `--pre-js` 输入。 |
| `api/post-js-header.js` | `ext/wasm/api/post-js-header.js` | 官方 postRun bootstrap 外壳头部。 |
| `api/sqlite3-api-prologue.js` | `ext/wasm/api/sqlite3-api-prologue.js` | 官方 SQLite API bootstrap 与异步初始化队列。 |
| `api/sqlite3-api-glue.js` | `ext/wasm/api/sqlite3-api-glue.js` | 官方 SQLite C API 与 JS glue 绑定。 |
| `api/sqlite3-api-cleanup.js` | `ext/wasm/api/sqlite3-api-cleanup.js` | 官方 bootstrap 收尾；在 Emscripten Module 上安装 `Module.sqlite3`。 |
| `api/post-js-footer.js` | `ext/wasm/api/post-js-footer.js` | 官方 postRun bootstrap 外壳尾部。 |
| `api/sqlite3-vfs-opfs.c-pp.js` | `ext/wasm/api/sqlite3-vfs-opfs.c-pp.js` | `GNUmakefile` 的 SQLite API 组装输入；由官方 `c-pp` 选择 `es6-module` 代码，提供标准 `opfs` VFS。 |
| `api/sqlite3-vfs-helper.c-pp.js` | `ext/wasm/api/sqlite3-vfs-helper.c-pp.js` | 官方 API 组装中的 VFS helper；与 bootstrap 和 OPFS VFS 一起进入 Module glue。 |
| `api/sqlite3-opfs-async-proxy.js` | `ext/wasm/api/sqlite3-opfs-async-proxy.js` | 标准 OPFS VFS 所用的异步代理 Worker 入口。 |
| `common/whwasmutil.js` | `ext/wasm/common/whwasmutil.js` | SQLite WASM API bootstrap 的公共工具入口。 |
| `jaccwabyt/jaccwabyt.js` | `ext/wasm/jaccwabyt/jaccwabyt.js` | SQLite WASM API bootstrap 的结构体/ABI 绑定入口。 |
| `c-pp.c` | `ext/wasm/c-pp.c` | SQLite 官方 JS C-Minus 预处理器源码；仅编译为本机工具，不是产品代码。 |
| `LICENSE.md` | `LICENSE.md` | 完整源码归档根许可原文。 |

上游构建入口是归档内 `ext/wasm/GNUmakefile` 的 `bin.c-pp` 配方、`sqlite3-api.jses` 组装段和 `sqlite3-wasm.c` 单源配方。`scripts/wasm/build-module-wasm.mjs` 在现有 WASM 构建目录编译官方 `c-pp`、预处理前置 glue 与 OPFS VFS，并按官方次序组装 postRun bootstrap。Web database 只编译 `sqlite3-wasm.c`；该 wrapper 内含 `sqlite3.c`，严禁另将 `sqlite3.c` 加入 Emscripten target。host `c-pp` 为解析 SQLite C 输入而单独编译 `sqlite3.c`，不构成第二个产品引擎。无需保留完整 ZIP 或临时解压树。

## Windows 本机 `c-pp` 手工复跑示例

本机已核实的宿主编译器为 `E:\Emscripten\upstream\bin\clang.exe`（Emscripten 6.0.1 内的 host clang，`x86_64-pc-windows-msvc`），通过 `--driver-mode=cl` 使用已安装 VS 2022 Build Tools / MSVC 14.44.35207 的链接环境。请在已有 VS Developer PowerShell/等效 `vcvars` 环境中运行；不需要下载或安装工具。SQLite 官方 C 文件使用 `__attribute__((noreturn))`，此处用 host clang 编译官方 c-pp；不要将其替换为 `emcc`。

从仓库根目录运行。可执行文件和 object 均只写到 `temp/dbw/official-c-pp/`：

```powershell
$repo = 'D:\wamp\www\openFSN\OpenFSN-OFSL'
$vendor = Join-Path $repo 'third_party\sqlite3\wasm'
$sqlite = Join-Path $repo 'third_party\sqlite3'
$out = Join-Path $repo 'temp\dbw\official-c-pp'
$objects = Join-Path $out 'objects'
New-Item -ItemType Directory -Force -Path $objects | Out-Null
$fo = "/Fo:$objects\"
$fe = "/Fe:$(Join-Path $out 'c-pp.exe')"
& 'E:\Emscripten\upstream\bin\clang.exe' --driver-mode=cl /nologo /Od $fo $fe `
  '/DCMPP_DEFAULT_DELIM="//#"' "/I$sqlite" `
  /DSQLITE_OMIT_LOAD_EXTENSION /DSQLITE_OMIT_DEPRECATED /DSQLITE_OMIT_UTF16 `
  /DSQLITE_OMIT_SHARED_CACHE /DSQLITE_OMIT_WAL /DSQLITE_THREADSAFE=0 /DSQLITE_TEMP_STORE=3 `
  (Join-Path $vendor 'c-pp.c') (Join-Path $sqlite 'sqlite3.c')
if ($LASTEXITCODE -ne 0) { throw "官方 c-pp 编译失败: $LASTEXITCODE" }
& (Join-Path $out 'c-pp.exe') -f (Join-Path $vendor 'api\sqlite3-vfs-opfs.c-pp.js') `
  -o (Join-Path $out 'sqlite3-vfs-opfs.es6-module.js') -Dtarget=es6-module
if ($LASTEXITCODE -ne 0) { throw "官方 OPFS 预处理失败: $LASTEXITCODE" }
```

手工复跑只用于核对官方预处理输入；正式 database WASM 构建由 `scripts/wasm/build-module-wasm.mjs` 生成前置 glue 和 OPFS VFS 输入。不要把预处理产物写回本目录。以上命令复用已有 `third_party/sqlite3` amalgamation，不生成另一份 `sqlite3.wasm`。

## 受控 G0 验证路径

测试脚本的路径变量示例（绝对路径均落在本仓；派生文件在 `temp/`）：

```powershell
$repo = 'D:\wamp\www\openFSN\OpenFSN-OFSL'
$vendor = Join-Path $repo 'third_party\sqlite3\wasm'
$out = Join-Path $repo 'temp\dbw\official-c-pp'
$validation = Join-Path $repo 'temp\dbw\database-opfs-validation'
$env:OFSL_DATABASE_G0_OUTPUT_ROOT = $validation
$env:OFSL_DATABASE_G0_OFFICIAL_WASM_ROOT = $vendor
$env:OFSL_DATABASE_G0_HELPER_JS = Join-Path $vendor 'api\sqlite3-vfs-helper.c-pp.js'
$env:OFSL_DATABASE_G0_OPFS_JS = Join-Path $out 'sqlite3-vfs-opfs.es6-module.js'
$env:OFSL_DATABASE_G0_EVIDENCE_ROOT = Join-Path $repo 'temp'
node scripts/wasm/build-module-wasm.mjs --module database --output-root $validation --mode development --output-target web --database-opfs-validation
node --test tests/database/wasm/opfsBrowser.test.mjs
```

`--database-opfs-validation` 只允许 `database` / `development` / `web` 且输出根位于本仓独立 `temp/` 目录。该模式写入验证 marker 并构建受控 G0 输入，不写 `wasm-input-receipt.json`，不产生正式 SDK/package receipt，也不代表 G3、release 或可发布固定槽通过。正式包 receipt 必须由对应已验收的正式 build/pack/materialize/readback 流程生成；不能把此验证槽、临时 JS 或浏览器结果冒充包交付。
