<div align="center">

[English](README.md) | **简体中文**

# OpenFSN Standard Library (OFSL)

**一套代码多平台运行（Write Once, Run Everywhere）— 一份 TypeScript 契约（`.ofsl.ts`）确定性生成纯 C11 ABI（`1.0.0`）、100% Header-Only 零 STL 零异常 C++20 SDK 与纯净浏览器/Node WASM SDK，底层共享唯一 C++20 Core——100% 独立可用，开箱替代碎片化 TS/JS/Node.js 接口并内置后量子密码、HTTP/2/3/QUIC、SQLite/OPFS 与零信任权限。**

[![版本](https://img.shields.io/badge/version-v3.0.0-0A7EA4?style=flat-square)](openfsn.package.json)
[![协议](https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square)](LICENSE)
[![C11 ABI](https://img.shields.io/badge/C11%20ABI-1.0.0-0284C7?style=flat-square)](docs/architecture/SPEC-CAPI.md)
[![C++20 SDK](https://img.shields.io/badge/C%2B%2B20-Header--Only%20Zero--STL%20noexcept-7C3AED?style=flat-square)](#32-c20-native-sdk100-header-only--零-stl--全-noexcept)
[![TS/WASM](https://img.shields.io/badge/TS%2FWASM-Pure%203--Slot%20%2B%2084%20WASM-F59E0B?style=flat-square)](#平台与目标支持矩阵)
[![规模](https://img.shields.io/badge/scale-41%20Profiles%20%7C%2081%20Units%20%7C%20954%20APIs-10B981?style=flat-square)](ofsl/registry/modules.json)
[![安全](https://img.shields.io/badge/security-Zero--Trust%20Capability-EF4444?style=flat-square)](#零信任安全与开源合规边界)

[你能用 OFSL 做什么](#你能用-ofsl-做什么) · [60 秒本地跑起来](#60-秒本地跑起来) · [三种消费方式](#三种-sdk-消费方式) · [OpenFSN 生态与独立使用](#openfsn-生态组合与独立使用) · [41 Profiles / 81 单元](#41-个活跃-profile-与-81-个契约单元全景) · [FAQ](#开发者与-ai-faq) · [`llms.txt`](llms.txt)

</div>

---

## 你能用 OFSL 做什么

告别东拼西凑不兼容的 C++ 三方库、Node.js 专有接口、浏览器 polyfill 与碎片化 npm 包。**OFSL v3.0.0** 开箱提供 **41 个活跃 Profile / 81 个契约单元 / 954 个公开服务 API**（另含 `foundation` 5 个全局符号），在浏览器 WASM、Node.js、C++20 Native 与纯 C11 ABI 下保证**同向量、同错误码、同行为**：

| 高频业务场景 | 精确包名 | 底层引擎 | 开箱即用能力 |
|---|---|---|---|
| **现代与后量子密码学** | `@openfsn/ofsl-crypto`、`ofsl-crypto-pqc`、`ofsl-crypto-gm`、`ofsl-crypto-x509` | Botan 3.7.1 + AWS-LC | SHA-2/3、BLAKE2b、Argon2id、HKDF、AES-GCM、ChaCha20-Poly1305/SIV、Ed25519/X25519/ECDSA/RSA、JWS/JWE/JWT、TOTP、SM2/SM3/SM4、**NIST FIPS 203 ML-KEM / FIPS 204 ML-DSA / FIPS 205 SLH-DSA**、X.509 |
| **HTTP/2/3/QUIC 与 WebSocket 网络** | `@openfsn/ofsl-network`、`ofsl-network-http`、`ofsl-network-quic`、`ofsl-network-websocket`、`ofsl-network-server`、`ofsl-network-tls` | libcurl + nghttp2 + nghttp3 + ngtcp2 + llhttp + AWS-LC + libuv | HTTP/1.1 & HTTP/2、HTTP/3 & QUIC、WebSocket、TCP/UDP、DNS、SSRF 防护 CIDR/IP、浏览器受控 Gateway |
| **SQLite/OPFS 与沙箱文件系统** | `@openfsn/ofsl-database`、`ofsl-filesystem`、`ofsl-filesystem-acl`、`ofsl-filesystem-mmap`、`ofsl-storage`、`ofsl-cache` | SOCI + SQLite3 + 动态 `libmariadb` + OPFS `-pthread` | SQLite3 + 浏览器 OPFS（`ofsl_filesystem_opfs.wasm`）、同步/异步沙箱读写、目录监控、文件锁、Glob、Win/POSIX ACL、mmap、多租户缓存 |
| **零三方依赖硬化解析器与压缩** | `@openfsn/ofsl-format`、`ofsl-json`、`ofsl-regexp`、`ofsl-uri`、`ofsl-compression`、`ofsl-compression-xz-bzip2`、`ofsl-archive` | QuickJS-ng `libregexp` + `zlib`/`brotli`/`zstd`/`0BSD liblzma`/`bzip2` | 有界防爆 CSV/XML/HTML 净化/TOML/INI/CBOR/MessagePack/JSON、ECMA 正则、RFC 3986 URI、TAR/ZIP 归档 |
| **确定性基础标准库、时间与观测** | `@openfsn/ofstd`、`ofsl-intl`、`ofsl-language`、`ofsl-id`、`ofsl-logger`、`ofsl-observability` | `musl-libm` + `lexbor` + `cctz` + `iana-tzdata` + `libunicode` | 确定性数学、WHATWG `TextCodec`、IANA 时区历法、Unicode、Snowflake ID、W3C TraceContext、路径脱敏堆栈 |
| **跨平台硬件、进程、IPC 与配置** | `@openfsn/ofsl-platform`、`ofsl-secret-store`、`ofsl-hardware`、`ofsl-app-shell`、`ofsl-device-identity`、`ofsl-process`、`ofsl-terminal`、`ofsl-ipc`、`ofsl-config` | 原生 PAL + Web 能力诊断 | OS 信息/电源、生物识别与硬件密钥库、设备证明、受控子进程、TTY、本地 IPC、分层配置 |

---

## 60 秒本地跑起来

### 路线 A：零 C++ 工具链（60 秒验证契约、Schema 与可执行测试）

仅需 [Node.js](https://nodejs.org/) `>= 22`（内置 `npm >= 10`）：

```bash
git clone https://github.com/openfsn/OpenFSN-OFSL.git
cd OpenFSN-OFSL
npm install && npm run build:packages
npm run validate:schema && npm run check:compiler && npm run test
```

仓内实测真实输出：

```text
[OFSL contract check] validated 188 JSON file(s) and 21 schema file(s)
[OFSL contract check] DSL compiler check matched 81 module artifact pair(s)
...
1..49
# tests 49
# pass 49
# fail 0
# skipped 0
```

全新克隆先运行 `npm run emit:generator` 后，即可运行 `npm run check:generator` 与 `npm run ci:tooling` 跑通元数据、依赖 DAG、SDK 纯净度、模板契约与零 Python 门禁。

### 路线 B：立即实测加密 WASM / 浏览器 / Native C++20 / HTTP/2 端到端

```bash
# 构建并实测加密 WASM（Node.js）
npm run build:wasm && npm run test:crypto-wasm

# 运行浏览器加密 WASM 实测页（tests/crypto/browser/wasm-smoke.html）
npm run test:crypto-wasm-browser

# 构建并实测 C++20 Native 加密核心
npm run build:native && npm run test:crypto-native

# 运行 HTTP/1.1 & HTTP/2 客户端/服务端端到端实测
npm run test:network-http2-e2e

# 按需构建任意活跃 Profile（Windows PowerShell + npm 10 请用 '--' 传参）
npm run build:profiles -- --profile ofstd --profile crypto --output-target web
npm run build:profiles -- --profile ofstd --profile filesystem --output-target linux-x64
npm run build:profiles '--' --profile ofstd --profile filesystem --output-target windows-x64

# 执行 v3.0.0 全量 59 原生包零异常/C11/API v2/Win 四 CRT 门禁
node scripts/quality/verify-v3-native-packages.mjs --version 3.0.0
node --test tests/release/v3NativeNoExceptionSmoke.test.mjs
```

### 仓内真实可运行示例与浏览器测试页

| 示例 / 浏览器测试页 | 说明 |
|---|---|
| [`examples/network-v2/chat/`](examples/network-v2/chat/) | 完整网络聊天演示：Native C++ HTTP/WebSocket Server + Native Client + 浏览器实时聊天页 [`examples/network-v2/chat/web/index.html`](examples/network-v2/chat/web/index.html) |
| [`tests/crypto/browser/wasm-smoke.html`](tests/crypto/browser/wasm-smoke.html) | 浏览器密码学 WASM 冒烟测试页 |
| [`tests/config/browser/wasm-typed-sdk.html`](tests/config/browser/wasm-typed-sdk.html) & [`tests/uri/browser/wasm-typed-sdk.html`](tests/uri/browser/wasm-typed-sdk.html) | 浏览器类型化 SDK 测试页 |
| [`examples/quickstart/`](examples/quickstart/) | 最小可复制 Node ESM/WASM + C++ Native 消费示例 |
| [`examples/ofstd-v2/`](examples/ofstd-v2/) | OFSTD 11 单元逐包 TS/Web/C++ 独立消费示例 |
| [`examples/platform-v2/`](examples/platform-v2/) | 系统信息、零信任权限与 Chromium/Firefox/WebKit 浏览器示例 |
| [`examples/id_snowflake-v2/`](examples/id_snowflake-v2/) | 分布式 Snowflake ID C++ & TypeScript 示例 |

---

## 三种 SDK 消费方式

下方全部头文件、命名空间、类型与方法签名均直接核对自 `v3.0.0` 真实交付物（`dist/{windows-x64,web}/3.0.0/openfsn_modules/openfsn/`）。

### 3.1 TypeScript / JavaScript SDK（浏览器 & Node WASM）

每个 Web 包严格按纯净分槽交付源码、运行时、分目标类型、独立 `.wasm` 与机读 API v2 目录：

```text
@openfsn/ofsl-<pkg>/
├── ts/                    # 纯 TypeScript 源码（owners/ 与模块入口）
├── js/                    # 纯 JavaScript ESM 运行时（Assets.js 与模块入口）
├── types/
│   ├── default/           # Node / 通用 .d.ts 声明
│   └── web/               # 浏览器 .d.ts（Native 专属能力在 tsc 编译期显式报错）
├── wasm/                  # 独立 .wasm + JS 胶水（OPFS -pthread 隔离在 ofsl_filesystem_opfs.wasm）
├── docs/api/
│   ├── base.api.json      # 机读 API Catalog v2（schemaVersion: 2）
│   └── fragments/         # <= 32 KiB 分片符号/C-ABI/权限元数据
└── package.json           # 四条件 exports（"ofsl-web"、"browser"、"openfsn-src"、"default"）
```

```ts
// 1. 确定性二进制编解码（@openfsn/ofsl-binary — 零权限纯计算）
import { configureOfslRuntime, type OfslContext } from '@openfsn/ofsl-runtime';
import { BinaryReader, BinaryType, BinaryWriter, ByteOrder } from '@openfsn/ofsl-binary';
import { SHA256 } from '@openfsn/ofsl-crypto';
import { MLKEM } from '@openfsn/ofsl-crypto-pqc';

configureOfslRuntime({
  moduleUrls: { binary: new URL('./binary.wasm.js', import.meta.url) },
});

const encoded = await BinaryWriter.writeNumeric(BinaryType.UINT16, 0x1234n, ByteOrder.BIG_ENDIAN);
const decoded = await BinaryReader.readNumeric(encoded, 0n, BinaryType.UINT16, ByteOrder.BIG_ENDIAN);
// encoded => Uint8Array [0x12, 0x34], decoded.payload === 0x1234n

// 2. 零信任 SHA-256 摘要与后量子 ML-KEM-768 密钥封装
export async function runCryptoDemo(ctx: OfslContext) {
  const digest = await SHA256.digest(ctx, new TextEncoder().encode('hello-ofsl'));
  const keyPair = await MLKEM.generateKeyPair(ctx, 'ML-KEM-768');
  const enc = await MLKEM.encapsulate(ctx, 'ML-KEM-768', keyPair.publicKey);
  const shared = await MLKEM.decapsulate(ctx, 'ML-KEM-768', keyPair.privateKey, enc.ciphertext);
  return { digest, shared }; // shared 与 enc.sharedSecret 逐字节相等
}
```

### 3.2 C++20 Native SDK（100% Header-Only · 零 STL · 全 `noexcept`）

OFSL `v3.0.0` 彻底废除 `*_cpp_sdk_static.{lib,a}` 静态包装库、`OFSLError` 异常及公开 STL 容器依赖（底座头 `ofsn_cpp_sdk_base.hpp` + `ofsn_cpp_json.hpp`）。`OFSL::<unit>` 直连纯 C11 ABI `1.0.0` 动态/导入库，全面支持 MSVC `/EHs-c-`（`/MT`/`/MD`/`/MTd`/`/MDd` 四象限全通）与 GCC/Clang `-fno-exceptions`：

```cmake
cmake_minimum_required(VERSION 3.21)
cmake_policy(SET CMP0091 NEW)
project(OfslV3Consumer LANGUAGES CXX)
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(OFSL_LINKAGE shared)

find_package(OFSLOfstd 3.0.0 EXACT REQUIRED CONFIG HINTS "${OFSL_ROOT}/ofstd")
add_executable(app main.cpp)
target_link_libraries(app PRIVATE OFSL::ofstd)
if(MSVC)
  target_compile_options(app PRIVATE /std:c++20 /EHs-c- /W4 /WX /utf-8)
else()
  target_compile_options(app PRIVATE -std=c++20 -fno-exceptions -Wall -Wextra -Werror)
endif()
ofsl_copy_runtime_dependencies(app)
```

```cpp
// 1. 确定性二进制编解码（Binary.hpp — 零 STL、全 noexcept）
#include "Binary.hpp"

using namespace openfsn::binary;

ofsn_status_t roundTripUint16() noexcept {
  const auto encoded = BinaryWriter::writeNumeric(BinaryType::UINT16, 0x1234U, ByteOrder::BIG_ENDIAN);
  if (!encoded.ok()) return encoded.code();

  const auto decoded = BinaryReader::readNumeric(
      encoded.value().view(), 0U, BinaryType::UINT16, ByteOrder::BIG_ENDIAN);
  if (!decoded.ok()) return decoded.code();
  return decoded.value().payload == 0x1234U ? OFSN_OK : OFSN_ERR_INTERNAL;
}
```

```cpp
// 2. 零信任 SHA-256 与后量子 ML-KEM-768（按 RFC-0055 物理 DLL 隔离传入独立上下文）
#include "CryptoPrimitives.hpp"
#include "CryptoPqc.hpp"

openfsn::Status runCryptoDemo(
    const ofsn_context_t* cryptoRawCtx,
    const ofsn_context_t* pqcRawCtx) noexcept {
  const openfsn::OfslContext cryptoCtx(cryptoRawCtx);
  const openfsn::OfslContext pqcCtx(pqcRawCtx);
  const openfsn::StringView msg("hello-ofsl");

  const auto digest = openfsn::crypto::hash::SHA256::digest(cryptoCtx, openfsn::ByteSpan(msg));
  if (!digest.ok()) return openfsn::Status::failure(digest.error());

  const auto keyPair = openfsn::crypto::pqc::MLKEM::generateKeyPair(pqcCtx, "ML-KEM-768");
  if (!keyPair.ok()) return openfsn::Status::failure(keyPair.error());

  const auto enc = openfsn::crypto::pqc::MLKEM::encapsulate(
      pqcCtx, "ML-KEM-768", keyPair.value().publicKey);
  if (!enc.ok()) return openfsn::Status::failure(enc.error());

  const auto shared = openfsn::crypto::pqc::MLKEM::decapsulate(
      pqcCtx, "ML-KEM-768", keyPair.value().privateKey, enc.value().ciphertext);
  if (!shared.ok()) return openfsn::Status::failure(shared.error());

  return shared.value() == enc.value().sharedSecret
      ? openfsn::Status::success()
      : openfsn::Status::failure("crypto_pqc", OFSN_ERR_INTERNAL);
}
```

### 3.3 纯 C11 ABI `1.0.0` 与机读 API Catalog v2（Rust / Go / Zig / C / 编译器 / AI Agent）

59 个原生包全部暴露稳定纯 C11 ABI（`1.0.0`），并随包附带 `docs/api/base.api.json`（`schemaVersion: 2`，由 `@openfsn/package-config@2.0.0` 约束，`<= 32 KiB` 分片 `fragments/part-*.api.json`），内联 `cSymbol`、函数原型、参数编解码、`contextParameterIndex`、资源 `create`/`destroy` 配对、错误码及 `permissions.requires`——Rust/Go/Zig 绑定器、编译器（如 OFSC）与 AI Agent 无需读取源码即可自动生成绑定：

```c
#include "ofsn_abi.h"
#include "ofsn_crypto_primitives.h"

int run_c11_demo(const ofsn_context_t* crypto_ctx) {
  ofsn_version_t ver = 0;
  if (ofsn_version_get(&ver) != OFSN_OK) return 1;

  const uint8_t msg[] = "hello-ofsl";
  uint8_t digest[32];
  uint64_t out_len = 0;
  /* crypto_ctx 由 ofsl_crypto_primitives 的 ofsn_context_create_from_json 创建 */
  const ofsn_status_t st = ofsn_sha256(
      crypto_ctx, msg, sizeof(msg) - 1, digest, sizeof(digest), &out_len);
  return (st == OFSN_OK && out_len == 32U) ? 0 : 2;
}
```

---

## OpenFSN 生态组合与独立使用

- **100% 独立可用（Standalone-First，零生态绑定）**：**OFSL 完全不依赖 OFSC 或 OFSUI**。任何纯 C++20、纯 C11、Rust/Go/Zig、TypeScript、浏览器或 Node.js 项目均可独立引入任意一个或多个 OFSL 包开箱即用。
- **OpenFSN 跨平台生态组合（`OFSL + OFSC + OFSUI`）**：
  - **OFSL（本库）**：跨平台语言级标准库底座。
  - **OFSC（OpenFSN Compiler）**：直接消费 OFSL 的 `docs/api/base.api.json` v2 契约与纯 C ABI `1.0.0`，将上层 TypeScript 业务代码编译对接至原生与 Web 端。
  - **OFSUI（OpenFSN UI）**：跨平台统一界面层。**`OFSL + OFSC + OFSUI`** 三者组合，共同实现真正的“一套代码全栈跨平台应用开发”（桌面、服务端、Web 浏览器无缝运行）。

### 轻松自主扩展新模块（3 步走）

1. **写一份契约**：在 `ofsl/dsl/modules/<unit>/<unit>.ofsl.ts` 声明方法、值类型、`attributes.requires` 与 `targetSupport`。
2. **自动生成全端绑定**：运行 `npm run emit:compiler && npm run emit:generator`，确定性发射纯 C ABI、Header-Only C++20 SDK、纯净 TS/WASM SDK 与 API Catalog v2。
3. **一次核心实现**：在 `cpp/core/<unit>/` 实现唯一核心逻辑（平台宿主 I/O 放 `cpp/pal/`）并补齐双轨测试向量，一次开发同时交付 Native + Web 全平台 SDK。

---

## 为什么选择 OFSL？

| 维度 | 传统 C++（`Boost` / OpenSSL） | 传统 JS/TS（`Node.js` / npm） | 手工 `Emscripten` 移植 | **OFSL v3.0.0** |
|---|---|---|---|---|
| **单一真相源** | 头文件与实现跨语言漂移 | 仅面向 JS；Native 须重写 | 手写胶水易产生 ABI 偏差 | **唯一 `.ofsl.ts` 契约** → C11 ABI `1.0.0`、Header-Only C++20 SDK、TS/WASM SDK 与 API v2 |
| **跨端行为一致** | 无浏览器/WASM 交付体系 | 浏览器 polyfill 与 Node 分叉 | 封装与错误码不统一 | **一套代码多平台运行**：唯一 C++20 Core 驱动 Native 与 38 `binaryUnit`（84 `.wasm`） |
| **ABI、CRT 与异常** | STL 与异常随 `/MT`/`/MD` 断裂 | 不适用 | 易混用 `malloc`/`_malloc`/`new` | **纯 C ABI `1.0.0`（P3）**、0 静态包装、Header-Only 零 STL `noexcept`（`/EHs-c-`、`-fno-exceptions`、Win 四 CRT）、`ofsn_alloc`/`ofsn_free` P6 隔离 |
| **零信任权限** | 默认拥有完整进程 OS 权限 | 三方包默认继承全部权限 | JS 侧校验易被绕过 | **契约声明 `attributes.requires`（P14）**，按物理 `binaryUnit` 专属 `ofsn_context_t` 逐调用核验 |
| **供应链与合规** | 传递依赖庞杂、编译慢 | 深层 npm 依赖树风险高 | 三方库魔改难审计 | **21 个只读 vendored C/C++ 库**、核心包零运行时 JS 依赖、Apache-2.0 与 LGPL 动态隔离 |

---

## 架构主链路与核心不变量

```mermaid
flowchart LR
  DSL[".ofsl.ts 契约 (H1)"] --> Compiler["DSL Compiler"] --> IR["JSON IR"] --> Verify["VerifyIRPass (H2)"] --> IDL["JSON IDL"]
  IDL --> Gen["Generator (TS + EJS · P2)"]
  Gen --> CAPI["纯 C11 ABI 1.0.0 (ofsn_*.h · P3)"]
  Gen --> CPPSDK["Header-Only C++20 SDK (零 STL · noexcept)"]
  Gen --> TSSDK["纯净 TS/JS SDK + API v2 (ts/ js/ types/)"]
  Gen --> WasmGlue["每 binaryUnit 独立 WASM 胶水 (38 binaryUnits · H3)"]
  CAPI --> Core["C++20 Core + PAL (C++ 异常双边界 · H5)"]
  Core --> NativeLib["纯 C ABI 动态/导入库 (59 包 · 0 静态包装库)"]
  Core --> WasmBin["84 个独立 .wasm 二进制"]
  NativeLib --> CPPSDK
  WasmBin --> TSSDK
  WasmGlue --> TSSDK
```

- **C++ 异常双边界（`RFC-0064`）**：对外公开面（纯 C11 ABI `1.0.0` 与 Header-Only C++20 SDK）绝对零异常（全 `noexcept`）；底层 `cpp/core/`、`cpp/pal/`、三方库（Botan/SOCI）、Native Core（`/EHsc`）与 Emscripten WASM（`-fexceptions -sDISABLE_EXCEPTION_CATCHING=0`）内部保留异常，由 C API 胶水边界 100% 捕获转为 `ofsn_status_t`。
- **`binaryUnit` 物理隔离（`RFC-0055` / H3 & P9）**：81 个契约单元映射到 38 个声明 `binaryUnit` 隔离边界（及独立单元二进制）；同 `binaryUnit` 内共享实例与受控句柄，跨 `binaryUnit` 仅传值或受控流，原生多 DLL 各自维护独立 `ofsn_context_t*` 注册表。
- **P6 内存分配器（`ofsn_alloc.h`）**：区分产品 `3.0.0` 与 C ABI `1.0.0`——`ofsn_alloc.h` 同源提供 `ofsn_alloc`/`ofsn_free` 与四元组（`ofsn_malloc`/`calloc`/`realloc`/`free`）；`v3.0.0` C++ SDK 与 WASM Runtime 统一使用 `ofsn_alloc`/`ofsn_free`，严禁混用宿主 `malloc`、`_malloc` 或 `new/delete`。

---

## 41 个活跃 Profile 与 81 个契约单元全景

权威真相源见 [`ofsl/registry/modules.json`](ofsl/registry/modules.json) 与 [`openfsn.package.json`](openfsn.package.json)：

| 能力领域 | 活跃 Profiles（41） | 契约单元（80 生产 + 1 内部校验） | 底层引擎与能力 |
|---|---|---|---|
| **核心标准库 (`ofstd`)** | `ofstd` (1) | `foundation`, `numeric`, `math`, `binary`, `memory_buffer`, `text_codec`, `collections`, `time`, `deterministic_random`, `atomic`, `synchronization`, `execution`, `debug`, `text_utils` (14) | `musl-libm`、`lexbor`、`cctz` + `iana-tzdata`、`libunicode` |
| **扩展容器与并发** | `collections_concurrent`, `json`, `execution_channel`, `execution_timer` (4) | `collections_concurrent`, `json`, `execution_channel`, `execution_timer` (4) | 有界 JSON、并发容器、异步通道、确定性定时器 |
| **密码学与后量子** | `crypto`, `crypto_gm`, `crypto_pqc`, `crypto_x509` (4) | `crypto_primitives`, `crypto_symmetric`, `crypto_asymmetric`, `crypto_stream`, `crypto_otp`, `crypto_jose`, `crypto_gm`, `crypto_pqc`, `crypto_x509` (9) | `Botan 3.7.1`（AES-GCM、ChaCha20、Ed25519、JOSE、SM2/3/4、**ML-KEM/ML-DSA/SLH-DSA**、X.509） |
| **现代网络栈** | `network`, `network_http`, `network_websocket`, `network_server`, `network_quic`, `network_tls` (6) | `network_capability`, `network_dns`, `network_tcp`, `network_udp`, `network_cidr`, `network_http`, `network_websocket`, `network_server`, `network_quic`, `network_tls` (10) | `libcurl`、`nghttp2`、`nghttp3`、`ngtcp2`、`llhttp`、`AWS-LC`、`libuv`（`ofsl-network-runtime`）、浏览器 Gateway |
| **数据与配置** | `database`, `storage`, `cache`, `config` (4) | `database`, `storage`, `cache`, `config` (4) | `SOCI` + `SQLite3`（OPFS WASM）、动态 `libmariadb`、KV 存储、多租户缓存、分层配置 |
| **文件系统** | `filesystem`, `filesystem_acl`, `filesystem_mmap` (3) | `filesystem_io`, `filesystem_meta`, `filesystem_watch`, `filesystem_lock`, `filesystem_glob`, `filesystem_acl`, `filesystem_mmap` (7) | 沙箱/OPFS I/O（`ofsl_filesystem_opfs.wasm`）、监控、文件锁、Glob、ACL、mmap |
| **系统与硬件** | `platform`, `secret_store`, `app_shell`, `hardware`, `device_identity`, `process`, `terminal`, `ipc` (8) | `platform`, `secret_store`, `device_biometrics`, `hardware_keystore`, `app_shell`, `app_lifecycle`, `app_connectivity`, `app_permissions`, `app_deeplink`, `hardware`, `hardware_attestation`, `hardware_peripherals`, `device_identity`, `process`, `terminal`, `ipc` (16) | OS 信息/电源、生物识别、密钥库、应用生命周期、设备证明、受控子进程、TTY、IPC |
| **格式与压缩** | `format`, `intl`, `language`, `regexp`, `uri`, `compression`, `compression_xz_bzip2`, `archive` (8) | `format_csv`, `format_xml`, `format_html`, `format_toml_ini`, `format_cbor`, `format_msgpack`, `intl`, `language`, `regexp`, `uri`, `compression`, `compression_xz_bzip2`, `archive` (13) | 硬化解析器、`QuickJS-ng libregexp`、RFC 3986 URI、`zlib`/`brotli`/`zstd`/`0BSD liblzma`/`bzip2`、TAR/ZIP |
| **ID 与可观测** | `id`, `logger`, `observability` (3) | `id_snowflake`, `logger`, `observability` (3) | Snowflake ID、结构化日志、W3C TraceContext、指标与脱敏堆栈 |
| **自检单元** | *(内部)* | `composite` (1) | 跨单元值传递与 Schema 校验自检 |

---

## 平台与目标支持矩阵

`v3.0.0` 本地正式交付槽（`stage: release`, `status: local-component-delivery`）已完成封印验收；`RG-Public` 公开发布与扩展无宿主机平台保持 `pending`，历史 `2.25.1` 冻结槽只读完好：

| 目标平台 | 输出标识 | `v3.0.0` 验收状态 | 实测指标 |
|---|---|---|---|
| **Windows x64** | `windows-x64` | **已实机验收（`v3.0.0` 本地正式槽）** | 41 profiles / 59 原生包；`v3NativeNoExceptionSmoke.test.mjs` **4/4 PASS**（0 静态包装库、1,748 头 0 禁词 0 悬空、58 API v2 / 2,506 符号、7/7 网络闭包、59/59 C11、58/58 C++20 `/EHs-c-`、4/4 Win CRT `/MT`/`/MD`/`/MTd`/`/MDd`） |
| **Linux x64** | `linux-x64` | **已实机验收（`v3.0.0` 本地正式槽）** | 41 profiles / 59 原生包 / 2,708 文件；Unified CMake 单树 4 次 configure；`verify-v3-native-packages.mjs --platform linux` **3 门禁 0 错**（59/59 GCC C11、58/58 `g++ -std=c++20 -fno-exceptions`、1,748 头、58 API v2 / 2,506 符号、7/7 网络闭包） |
| **Web / WASM** | `web` | **已实机验收（`v3.0.0` 本地正式槽）** | 41 profiles / 61 包；Unified CMake 单树 **17m40s（约 6x 提速）**；`check:sdk-purity` **60/60 PASS**、**84/84 `.wasm`** 通过 `WebAssembly.validate`（含独立 `ofsl_filesystem_opfs.wasm`）、**59/59** Web API v2（**2,759 符号**、**89/89** async `operationSymbols`） |
| **macOS / Linux ARM64 / Android / iOS** | `macos-*` / `linux-arm64` / `android-arm64` / `ios-arm64` | **`pending`（待真机验收）** | 目标支持元数据声明就绪，尚待真实宿主机/真机验收 |

> **Web 能力诚实边界**：浏览器不可用能力通过 `./types/web/*.d.ts` 在 `tsc` 编译期报错，并在 WASM 运行期 `-5`（`UNSUPPORTED`）fail-closed 兜底，绝不阉割 Native。

---

## 零信任安全与开源合规边界

- **零信任安全**：敏感接口经 `attributes.requires` 声明并通过 `ofsn_context_t` 逐次校验（P14）、SSRF 私网/云元数据拦截（`169.254.169.254`、`fd00:ec2::254`）、硬化解析深度/字节预算、RAII `secure_zero` 清零与零公开三方库句柄。漏洞披露详见 [`SECURITY.md`](SECURITY.md)（`ofsl@openfsn.org`），完整基线见 [`0003-ofsl-security-hardening-and-limits-baseline.md`](docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md)。
- **Apache-2.0 与三方隔离**：主协议为 **[Apache License 2.0](LICENSE)**（含第 3 条专利授权及对等终止条款）；上游归属见 **[`NOTICE`](NOTICE)**；全部 **21 个只读 vendored 组件**见 **[`THIRD_PARTY_NOTICES`](THIRD_PARTY_NOTICES)**（20 个宽松许可；可选 **`mariadb-connector-c` (`LGPL-2.1-or-later`)** 严格动态链接 `libmariadb`；`third_party/xz` 仅编译 **`0BSD` `liblzma` 子集**，见 [`cmake/ofsl-lzma.cmake`](cmake/ofsl-lzma.cmake)；AWS-LC Jitter Entropy 采用 **3-Clause BSD**）。

---

## 开发者与 AI FAQ

<details>
<summary><strong>1. OFSL 与 Boost、OpenSSL、WebCrypto 或普通 Node.js/npm 包有何区别？</strong></summary>

Boost 不覆盖 Web/TS；OpenSSL 与 WebCrypto 接口及错误码割裂；Node.js 模块无法原生跑在浏览器。OFSL 用一份 `.ofsl.ts` 契约与唯一 C++20 Core，在桌面、服务端与浏览器下提供可观察行为一致的纯 C11 ABI、Header-Only C++20 SDK 与多 WASM TS SDK。
</details>

<details>
<summary><strong>2. v3.0.0 如何做到 C++ 零异常、零 STL 冲突且跨 Windows 四 CRT 无感链接？</strong></summary>

依据 `RFC-0064`，v3.0.0 彻底废除 `*_cpp_sdk_static.{lib,a}`、`OFSLError` 及公开头文件中的 STL 容器；100% Header-Only C++20 SDK（`ofsn_cpp_sdk_base.hpp` + `ofsn_cpp_json.hpp`）全接口声明 `noexcept` 并直连纯 C11 ABI `1.0.0` 动态库，因此兼容 MSVC `/EHs-c-`（`/MT`/`/MD`/`/MTd`/`/MDd` 全四象限）与 GCC/Clang `-fno-exceptions`。
</details>

<details>
<summary><strong>3. 可以只按需引入单个模块而不用全量接入 81 个单元吗？</strong></summary>

可以。OFSL 按 `RFC-0055` 将 81 个契约单元隔离在 38 个声明 `binaryUnit`（Web 交付 84 个 `.wasm`），你可以独立消费 `@openfsn/ofsl-binary`、`@openfsn/ofsl-crypto-pqc` 或任意单个 Profile。
</details>

<details>
<summary><strong>4. 是否在 Native C++ 和浏览器 WASM 中同时支持 NIST 后量子密码？</strong></summary>

支持。`@openfsn/ofsl-crypto-pqc` 基于唯一 C++20 Core 封装 Botan 3.7.1 的 FIPS 203（`ML-KEM-512/768/1024`）、FIPS 204（`ML-DSA`）与 FIPS 205（`SLH-DSA`），Native 与 WASM 双轨行为一致。
</details>

<details>
<summary><strong>5. 浏览器不支持原始套接字或子进程时如何处理？</strong></summary>

`types/web/*.d.ts` 在 `tsc` 开发期直接报错，WASM 运行期返回 `-5`；持久化由 OPFS（`-pthread` 隔离于 `ofsl_filesystem_opfs.wasm`）承接，网络通过受控 Gateway（`packages/ofsl-network-gateway/`）承接。
</details>

<details>
<summary><strong>6. Rust / Go / Zig、编译器或 AI Agent 如何接入 OFSL？</strong></summary>

直接消费纯 C11 ABI `1.0.0`（`include/ofsn_*.h`）及每个包内的机读目录 `docs/api/base.api.json`（`schemaVersion: 2`）与 `fragments/*.api.json`（内联 `cSymbol`、原型、编解码、`contextParameterIndex`、资源配对、错误码与权限）；AI 助手可直接读取 [`llms.txt`](llms.txt)。
</details>

<details>
<summary><strong>7. 商业闭源项目能否安全采用 OFSL？</strong></summary>

可以。OFSL 本体为 Apache-2.0，21 个 vendored 组件中 20 个为宽松许可，唯一的 `LGPL-2.1-or-later` 组件（`mariadb-connector-c`）为可选项且严格动态链接 `libmariadb`。
</details>

<details>
<summary><strong>8. 使用 OFSL 是否必须搭配 OFSC 或 OFSUI？</strong></summary>

不需要。OFSL 100% 独立可用；需要全栈 TypeScript 编译与跨端 UI 时再选配 `OFSL + OFSC + OFSUI`。
</details>

---

## 仓库结构与权威文档入口

```text
OpenFSN-OFSL/
├── ofsl/                # 契约真相源：.ofsl.ts DSL、JSON Schema、Registry、IR 与 IDL
├── cpp/                 # 唯一 C++20 核心：core/、pal/、runtime/ 与生成 c_api/
├── generator/           # TypeScript + EJS 确定性代码生成器与模板契约
├── cmake/               # Native / WASM CMake 构建模块与 Layer 0 三方库私有目标
├── packages/            # 自有 TS 支撑包（ofsl-runtime、package-config@2.0.0、dsl-compiler、generator 等）
├── scripts/             # 编译、生成、打包、CI、门禁与发布脚本
├── tests/               # 契约测试、v3 零异常冒烟、双轨一致性与浏览器测试页
├── examples/            # 独立示例（network-v2/chat、quickstart、ofstd-v2、platform-v2、id_snowflake-v2）
├── third_party/         # 只读 vendored 上游源码（21 个生产组件）
├── docs/                # 架构规范、RFC、计划与 v3.0.0 消费说明
├── openfsn.package.json # 权威版本（3.0.0）、目录布局与 41 个 activeProfiles
├── LICENSE / NOTICE / THIRD_PARTY_NOTICES / SECURITY.md / CONTRIBUTING.md / CODE_OF_CONDUCT.md
└── llms.txt             # 面向 AI 编程助手与搜索引擎的机器可读项目索引
```

- **架构与规范**：[`OFSL-Architecture.md`](docs/architecture/OFSL-Architecture.md) · [`OFSL-Core.md`](docs/architecture/OFSL-Core.md) · [`SPEC-DSL.md`](docs/architecture/SPEC-DSL.md) · [`SPEC-IDL-IR.md`](docs/architecture/SPEC-IDL-IR.md) · [`SPEC-Compiler.md`](docs/architecture/SPEC-Compiler.md) · [`SPEC-CAPI.md`](docs/architecture/SPEC-CAPI.md) · [`SPEC-SDK.md`](docs/architecture/SPEC-SDK.md) · [`SPEC-Runtime-PAL.md`](docs/architecture/SPEC-Runtime-PAL.md)
- **v3.0.0 决策与消费指引**：[`RFC-0064`](docs/rfc/RFC-0064-v3-header-only-zero-stl-cpp-sdk-and-api-v2.md) · [`RFC-0055`](docs/rfc/RFC-0055-binary-unit-model-and-h3-p9-boundary-revision.md) · [`Plan0052`](docs/_tooling/plan/0052-v3-header-only-cpp-sdk-api-v2-and-native-closure-plan.md) · [`0002-ofsc-v3-c-abi-consumer-guide.md`](docs/_tooling/universal/0002-ofsc-v3-c-abi-consumer-guide.md) · [`docs/development/README.md`](docs/development/README.md)
- **安全与社区治理**：[`0003-ofsl-security-hardening-and-limits-baseline.md`](docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md) · [`CONTRIBUTING.md`](CONTRIBUTING.md) · [`SECURITY.md`](SECURITY.md) · [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)
