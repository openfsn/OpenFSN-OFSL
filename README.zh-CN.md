<div align="center">

[English](README.md) | **简体中文**

<img src="docs/assets/screenshots/01-hero-banner.png" alt="OpenFSN Standard Library (OFSL) — 跨平台 C++20 与 WebAssembly 语言级标准库" width="100%" />

# OpenFSN Standard Library (OFSL)

**一份 TypeScript 契约 · 唯一 C++20 Core · 纯 C ABI 1.0.0 · 零 STL 零异常 Header-Only C++20 与 TS/WASM SDK**

[![版本](https://img.shields.io/badge/version-v3.0.0-0A7EA4?style=flat-square)](openfsn.package.json)
[![协议](https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square)](LICENSE)
[![契约单元](https://img.shields.io/badge/contract%20units-81-6366F1?style=flat-square)](ofsl/registry/modules.json)
[![活跃 Profile](https://img.shields.io/badge/active%20profiles-41-8B5CF6?style=flat-square)](openfsn.package.json)
[![公开方法](https://img.shields.io/badge/public%20APIs-954-10B981?style=flat-square)](ofsl/registry/modules.json)
[![双轨目标](https://img.shields.io/badge/targets-Header--Only%20C%2B%2B20%20%7C%20C%20ABI%201.0.0%20%7C%20TS%2FWASM-F59E0B?style=flat-square)](#平台与目标支持矩阵)
[![安全模型](https://img.shields.io/badge/security-Zero--Trust%20Capability-EF4444?style=flat-square)](#零信任安全模型与自动化门禁)

[架构主链路](#架构主链路) · [41 Profiles / 81 单元全景](#41-个活跃-profile-与-81-个契约单元全景) · [双轨代码示例](#c20-native-与-typescriptwasm-对照代码示例) · [独立快速开始](#独立快速开始) · [许可与三方边界](#开源许可与第三方合规边界) · [开发者 FAQ](#开发者-faq-与典型场景) · [`llms.txt`](llms.txt)

</div>

---

## OFSL 是什么？

**OpenFSN Standard Library (OFSL)** 是面向现代桌面端、服务端、边缘端与浏览器应用的**跨平台语言级标准库底座**。在传统跨平台工程中，团队往往不得不分别维护 C++ 与 JavaScript/TypeScript 多套实现，导致边界行为、错误码、内存语义和安全校验持续漂移。OFSL 采用**单一受限 TypeScript DSL（`.ofsl.ts`）**定义全部公开能力，经确定性 Compiler 与 Generator 自动发射唯一稳定的 **纯 C ABI（`1.0.0`）**、**100% Header-Only 零 STL 零异常（`noexcept`）C++20 SDK** 以及 **纯净 TypeScript / WebAssembly (WASM) SDK**，底层共享**唯一一套 C++20 Core 实现**。

OFSL 专为需要开箱即用、默认线程安全且跨端行为强一致的基础设施、跨平台应用、编译器/运行时及小程序宿主打造：内置现代与后量子密码学（NIST FIPS 203/204/205）、HTTP/2/3/QUIC/WebSocket 网络栈、SQLite/OPFS/MariaDB 数据存储、确定性数学/二进制/文本编解码、机读 API Catalog v2 元数据与契约级零信任权限体系，在 Native 与 WebAssembly 双轨下保证同向量可观察行为一致。

---

## 为什么选择 OFSL？

| 维度 | 传统 C++ 方案（`Boost` / 零散 C++ 库） | 传统 JS/TS 方案（`Node.js` / npm 生态） | 手工 `Emscripten` 移植 | **OpenFSN Standard Library (OFSL v3.0.0)** |
|---|---|---|---|---|
| **单一真相源** | 跨语言头文件、文档与实现各自漂移 | 仅面向 JS；Native 端须重写一套 | 手写胶水代码极易产生 ABI 偏差 | **唯一 `.ofsl.ts` 契约**确定性编译至 IR → IDL → 纯 C ABI `1.0.0`、Header-Only C++20 SDK、TS/WASM SDK 与 API Catalog v2 |
| **Native ↔ Web 一致性** | 无浏览器/WASM 交付体系 | 浏览器 polyfill 与 Node 行为分叉 | 封装与错误语义不统一 | **唯一 C++20 Core** 同时驱动 Native 与 38 个声明 `binaryUnit` 多 WASM 隔离边界（Web 交付 84 `.wasm`），同向量双轨强一致（P5） |
| **ABI、CRT 与异常边界** | C++ ABI 与 STL 随 `/MT`/`/MD`/编译器断裂 | 不适用 | 易混用 `malloc`/`_malloc`/`new` | **纯 C ABI `1.0.0` 唯一原生边界（P3）**：0 静态 C++ 包装库、100% Header-Only 零 STL `noexcept` C++20 SDK（支持 `/EHs-c-` 与 `-fno-exceptions`，Win `/MT`/`/MD`/`/MTd`/`/MDd` 四象限全通），`ofsn_alloc`/`ofsn_free` 与四元组 P6 隔离 |
| **零信任权限模型** | 默认拥有宿主进程全部 OS 权限 | 第三方包默认继承完整运行权限 | JS 侧校验易被绕过 | **契约层声明 `attributes.requires`（P14）**，经物理 `binaryUnit` 专属 `ofsn_context_t` 逐操作校验 |
| **密码学与现代网络栈** | 手动集成 10+ 底层库，构建维护沉重 | 分散于 OpenSSL、WebCrypto 与纯 JS | 容易产成巨型单体 WASM 包 | **81 个模块化契约单元映射到 38 个 `binaryUnit`（H3）**，内置 Botan 3.7.1 + AWS-LC + libcurl + nghttp2/3 + ngtcp2，7 个网络包依赖完整闭合 |
| **供应链与许可合规** | 传递依赖庞杂、版本难以锁定 | 深层 npm 依赖树风险高 | 三方库魔改难以审计升级 | **21 个只读 vendored C/C++ 库**、核心包零 JS 运行时依赖、严格 Apache-2.0 与 LGPL 动态隔离边界 |

---

## 浏览器真实 WASM 运行效果

所有支持浏览器的 OFSL `binaryUnit` 均编译为独立隔离的 `.wasm` 模块（Web 交付 84 个 `.wasm` 二进制，含独立隔离的 OPFS `-pthread` 变体 `ofsl_filesystem_opfs.wasm`），经 `@openfsn/ofsl-runtime` 加载，在 Chromium、Firefox 与 WebKit 中运行与 Native 完全同源的 C++20 Core——涵盖 OPFS 托管文件系统/SQLite 存储、SHA-256/AEAD/后量子密码学以及确定性二进制与文本编解码。

<p align="center">
  <img src="docs/assets/screenshots/02-browser-wasm-live-demo.png" alt="OFSL 浏览器真实 WASM 运行效果截图" width="100%" />
</p>

---

## 一份契约生成全端 SDK

在 OFSL 中，开发者绝不手改生成的 IR、IDL、C 头文件或 SDK 包装层。只需在唯一的 `.ofsl.ts` 契约文件中声明方法、值类型、错误码、目标平台支持矩阵与 `attributes.requires` 权限，确定性工具链即可从同一份已校验 IDL 完整生成纯 C ABI `1.0.0`、Header-Only C++20 SDK、纯净 TS/JS/WASM SDK 与 API Catalog v2（`docs/api/base.api.json` + `fragments/part-*.api.json`）。

<p align="center">
  <img src="docs/assets/screenshots/03-dsl-to-dual-sdk-showcase.png" alt="一份 .ofsl.ts 契约自动生成 C ABI、C++20 SDK 与 TypeScript/WASM SDK" width="100%" />
</p>

---

## 架构主链路

```mermaid
flowchart LR
  DSL[".ofsl.ts 受限 TS 契约\n(单一书写面 · H1)"] --> Compiler["DSL Compiler\n(AST 与语义下沉)"]
  Compiler --> IR["内部稳定 JSON IR"]
  IR --> Verify["VerifyIRPass\n(单次权威校验 · H2)"]
  Verify --> IDL["对外稳定 JSON IDL"]
  IDL --> Gen["Generator\n(TypeScript + EJS · P2)"]
  Gen --> CAPI["纯 C ABI 1.0.0 头文件\n(ofsn_*.h · P3)"]
  Gen --> CPPSDK["100% Header-Only C++20 SDK\n(零 STL · noexcept · P4)"]
  Gen --> TSSDK["纯净 TS / JS SDK + API v2\n(ts/ · js/ · types/{default,web}/)"]
  Gen --> WasmGlue["每 binaryUnit 独立 WASM 胶水\n(38 binaryUnits · H3)"]
  CAPI --> Core["C++20 Core + PAL\n(C++ 异常双边界 · H5)"]
  Core --> NativeLib["纯 C ABI 动态/导入库\n(Win/Linux x64 · 0 静态包装库)"]
  Core --> WasmBin["84 个独立 .wasm 二进制\n(全量 WebAssembly.validate)"]
  NativeLib --> CPPSDK
  WasmBin --> TSSDK
  WasmGlue --> TSSDK
```

### 四层工程职责边界

1. **契约与校验层（`ofsl/`）**：受限 `.ofsl.ts` 契约经 Compiler 转为内部 JSON IR，通过唯一一次 `VerifyIRPass` 校验（H2/P10）后发射对外稳定的 JSON IDL，并与 JSON Schema 及权威注册表（`modules.json`、`errors.json`、`sdk-targets.json`）闭合校验。
2. **确定性生成与 API Catalog v2 层（`generator/`、`packages/ofsl-generator/`、`packages/package-config/`）**：纯搬运层（TypeScript + EJS），绝不重新解析 DSL 或臆造语义（P2/P15）；确定性投影出纯 C ABI `1.0.0` 头文件、100% Header-Only 零 STL 零异常 C++20 SDK（`ofsn_cpp_sdk_base.hpp` + `ofsn_cpp_json.hpp`）、纯净 TypeScript/JavaScript SDK、Emscripten WASM 导出层，以及基于 `@openfsn/package-config@2.0.0`（支持 v1/v2 双读）的 `docs/api/base.api.json` 与 `<= 32 KiB` 分片 `fragments/part-*.api.json`。
3. **唯一语义核心、PAL 与 C++ 异常双边界（`cpp/core/`、`cpp/pal/`、`cpp/runtime/`）**：全部核心算法、状态机、安全预算上限与错误归一化均集中在 Core 实现一次（P4/H5）。底层 `cpp/core/`、`cpp/pal/`、三方库（Botan/SOCI 等）以及 Native Core（`/EHsc`）与 Emscripten WASM（`-fexceptions -sDISABLE_EXCEPTION_CATCHING=0`）内部保留异常机制，并由 C API 胶水边界 100% 捕获拦截转为 `ofsn_status_t`；对外公开面（纯 C ABI 与 Header-Only C++ SDK）绝对零异常（全 `noexcept`）。
4. **纯净交付与 `binaryUnit` 运行时层（`packages/ofsl-runtime/`、`scripts/sdk/`）**：严格按 `ts/`、`js/`、`types/default/`、`types/web/`、`wasm/` 分槽交付；按 `RFC-0055` 强制 `binaryUnit` 多 WASM 与物理 DLL 隔离（H3/P9）；原生 59 包全部以纯 C ABI `1.0.0` 为唯一二进制边界（`OFSL::<unit>` 直连纯 C ABI，废除全部 `*_cpp_sdk_static.{lib,a}`）；对于浏览器物理禁止能力通过 `types/web/*.d.ts` 在 `tsc` 编译期显式报错，同时保留 WASM 运行期 `-5` fail-closed 兜底。

---

## C++20 Native 与 TypeScript/WASM 双轨一致性实测

在完全相同的测试向量输入下，Native C++20 库与 WebAssembly/TypeScript SDK 产出完全一致的结果、错误码与边界行为（Tier-1 P5 一致性门禁）。

<p align="center">
  <img src="docs/assets/screenshots/04-dual-track-parity-terminal.png" alt="OFSL C++20 Native 与 TypeScript/WASM 双轨一致性实测输出" width="100%" />
</p>

### C++20 Native 与 TypeScript/WASM 对照代码示例

下方示例中的全部包名、头文件、命名空间、类名、参数类型与方法签名均直接核对自 `v3.0.0` 真实生成产物（`@openfsn/ofsl-binary`、`@openfsn/ofsl-crypto`、`@openfsn/ofsl-crypto-pqc`）。C++20 SDK 为 **100% Header-Only、零 STL 容器、全 `noexcept`**，通过 `openfsn::Result<T>` / `openfsn::Status` 返回错误状态，彻底废除 `OFSLError` 异常及 `<vector>`/`<string>`/`<span>` 依赖。

#### 1. 确定性二进制编解码（`@openfsn/ofsl-binary` — 零权限纯计算能力）

<table>
<tr><th>TypeScript / WASM</th><th>C++20 Native（Header-Only · 零 STL · <code>noexcept</code>）</th></tr>
<tr>
<td>

```ts
import { configureOfslRuntime } from '@openfsn/ofsl-runtime';
import {
  BinaryReader,
  BinaryType,
  BinaryWriter,
  ByteOrder,
} from '@openfsn/ofsl-binary';

configureOfslRuntime({
  moduleUrls: { binary: new URL('./binary.wasm.js', import.meta.url) },
});

const encoded = await BinaryWriter.writeNumeric(
  BinaryType.UINT16,
  0x1234n,
  ByteOrder.BIG_ENDIAN,
);
const decoded = await BinaryReader.readNumeric(
  encoded,
  0n,
  BinaryType.UINT16,
  ByteOrder.BIG_ENDIAN,
);
// encoded => Uint8Array [0x12, 0x34]
```

</td>
<td>

```cpp
#include "Binary.hpp"

using namespace openfsn::binary;

ofsn_status_t roundTripUint16() noexcept {
  const auto encoded = BinaryWriter::writeNumeric(
      BinaryType::UINT16,
      0x1234U,
      ByteOrder::BIG_ENDIAN);
  if (!encoded.ok()) return encoded.code();

  const auto decoded = BinaryReader::readNumeric(
      encoded.value().view(),
      0U,
      BinaryType::UINT16,
      ByteOrder::BIG_ENDIAN);
  if (!decoded.ok()) return decoded.code();

  // encoded.value() => {0x12, 0x34}, decoded.value().payload == 0x1234
  return decoded.value().payload == 0x1234U ? OFSN_OK : OFSN_ERR_INTERNAL;
}
```

</td>
</tr>
</table>

#### 2. 零信任 SHA-256 摘要与后量子 ML-KEM-768 密钥封装（`@openfsn/ofsl-crypto` & `@openfsn/ofsl-crypto-pqc`）

所有敏感密码学操作均须传入宿主绑定的 `openfsn::OfslContext`，由 Core/Runtime 在每次调用时静默核验契约声明的权限（`crypto_primitives.sha256`、`crypto_pqc.pqc`）。在原生多 DLL 场景下，每个物理 `binaryUnit` 动态库维护独立的 `ofsn_context_t*` 注册表（`RFC-0055`），须分别传入归属对应 DLL 的上下文句柄。

<table>
<tr><th>TypeScript / WASM</th><th>C++20 Native（Header-Only · 零 STL · <code>noexcept</code>）</th></tr>
<tr>
<td>

```ts
import type { OfslContext } from '@openfsn/ofsl-runtime';
import { SHA256 } from '@openfsn/ofsl-crypto';
import { MLKEM } from '@openfsn/ofsl-crypto-pqc';

export async function runCryptoDemo(ctx: OfslContext) {
  const payload = new TextEncoder().encode('hello-ofsl');
  const digest = await SHA256.digest(ctx, payload);

  // NIST FIPS 203 后量子密钥封装（支持 ML-KEM-512 / 768 / 1024）
  const keyPair = await MLKEM.generateKeyPair(ctx, 'ML-KEM-768');
  const enc = await MLKEM.encapsulate(ctx, 'ML-KEM-768', keyPair.publicKey);
  const shared = await MLKEM.decapsulate(
    ctx,
    'ML-KEM-768',
    keyPair.privateKey,
    enc.ciphertext,
  );
  // shared 与 enc.sharedSecret 逐字节相等
  return { digest, shared };
}
```

</td>
<td>

```cpp
#include "CryptoPrimitives.hpp"
#include "CryptoPqc.hpp"

openfsn::Status runCryptoDemo(
    const ofsn_context_t* cryptoRawCtx,
    const ofsn_context_t* pqcRawCtx) noexcept {
  const openfsn::OfslContext cryptoCtx(cryptoRawCtx);
  const openfsn::OfslContext pqcCtx(pqcRawCtx);
  const openfsn::StringView msg("hello-ofsl");

  const auto digest = openfsn::crypto::hash::SHA256::digest(
      cryptoCtx, openfsn::ByteSpan(msg));
  if (!digest.ok()) return openfsn::Status::failure(digest.error());

  // NIST FIPS 203 后量子密钥封装（支持 ML-KEM-512 / 768 / 1024）
  const auto keyPair = openfsn::crypto::pqc::MLKEM::generateKeyPair(pqcCtx, "ML-KEM-768");
  if (!keyPair.ok()) return openfsn::Status::failure(keyPair.error());

  const auto enc = openfsn::crypto::pqc::MLKEM::encapsulate(
      pqcCtx, "ML-KEM-768", keyPair.value().publicKey);
  if (!enc.ok()) return openfsn::Status::failure(enc.error());

  const auto shared = openfsn::crypto::pqc::MLKEM::decapsulate(
      pqcCtx, "ML-KEM-768", keyPair.value().privateKey, enc.value().ciphertext);
  if (!shared.ok()) return openfsn::Status::failure(shared.error());

  // shared.value() == enc.value().sharedSecret（Native 与 WASM 双轨行为完全一致）
  return shared.value() == enc.value().sharedSecret
      ? openfsn::Status::success()
      : openfsn::Status::failure("crypto_pqc", OFSN_ERR_INTERNAL);
}
```

</td>
</tr>
</table>

---

## 41 个活跃 Profile 与 81 个契约单元全景

`v3.0.0` 完整交付 **81 个契约单元**（80 个生产能力单元 + 1 个内部 `composite` 契约校验单元）、**38 个声明 `binaryUnit` 物理隔离边界**（`RFC-0055`）、**954 个服务契约方法**（另含 `foundation` 5 个全局可移植符号）与 **41 个 `activeProfiles`**，权威真相源见 [`ofsl/registry/modules.json`](ofsl/registry/modules.json) 与 [`openfsn.package.json`](openfsn.package.json)。

| 能力领域 | 活跃 Profiles（共 41 个） | 契约单元（80 生产 + 1 内部校验） | 核心能力与底层引擎 |
|---|---|---|---|
| **核心基础标准库 (`ofstd`)** | `ofstd` (1) | `foundation`, `numeric`, `math`, `binary`, `memory_buffer`, `text_codec`, `collections`, `time`, `deterministic_random`, `atomic`, `synchronization`, `execution`, `debug`, `text_utils` (14) | 确定性数学（`musl-libm`）、WHATWG 字符编码（`lexbor`）、IANA 时区与民用历法（`cctz` + `iana-tzdata`）、Unicode（`libunicode`）、内存缓冲、原子/锁、执行模型与文本工具 |
| **扩展数据结构与并发** | `collections_concurrent`, `json`, `execution_channel`, `execution_timer` (4) | `collections_concurrent`, `json`, `execution_channel`, `execution_timer` (4) | 并发容器、严格有界 JSON 编解码、类型化异步通道、确定性定时器 |
| **现代密码学、国密与后量子** | `crypto`, `crypto_gm`, `crypto_pqc`, `crypto_x509` (4) | `crypto_primitives`, `crypto_symmetric`, `crypto_asymmetric`, `crypto_stream`, `crypto_otp`, `crypto_jose`, `crypto_gm`, `crypto_pqc`, `crypto_x509` (9) | SHA-2/3/BLAKE2b/Argon2id/HKDF、AES-GCM/ChaCha20-Poly1305/SIV、Ed25519/X25519/ECDSA/RSA、流式加解密、TOTP/HOTP、JWS/JWE/JWT、SM2/SM3/SM4、**FIPS 203 ML-KEM / FIPS 204 ML-DSA / FIPS 205 SLH-DSA**、X.509（`Botan 3.7.1`） |
| **网络通信与现代协议栈** | `network`, `network_http`, `network_websocket`, `network_server`, `network_quic`, `network_tls` (6) | `network_capability`, `network_dns`, `network_tcp`, `network_udp`, `network_cidr`, `network_http`, `network_websocket`, `network_server`, `network_quic`, `network_tls` (10) | SSRF 防护 CIDR/IP、DNS、TCP/UDP、**HTTP/1.1 & HTTP/2（`libcurl` + `nghttp2` + `llhttp`）**、**HTTP/3 & QUIC（`ngtcp2` + `nghttp3`）**、WebSocket、TLS（`AWS-LC`）、Native 异步事件循环（`libuv`，由 `ofsl-network-runtime` 闭合）、浏览器受控 Gateway |
| **数据库、存储、缓存与配置** | `database`, `storage`, `cache`, `config` (4) | `database`, `storage`, `cache`, `config` (4) | SQLite3（`SOCI` + 浏览器 OPFS WASM）、动态隔离 `libmariadb`（LGPL）、键值存储、多租户隔离缓存、分层配置 |
| **文件系统与底层 I/O** | `filesystem`, `filesystem_acl`, `filesystem_mmap` (3) | `filesystem_io`, `filesystem_meta`, `filesystem_watch`, `filesystem_lock`, `filesystem_glob`, `filesystem_acl`, `filesystem_mmap` (7) | 沙箱/OPFS 同步与异步读写（含独立 `ofsl_filesystem_opfs.wasm` `-pthread` 变体）、元数据、目录监控、文件锁、Glob 匹配、Windows/POSIX 私有 ACL、内存映射文件 |
| **系统、硬件、身份与应用平台** | `platform`, `secret_store`, `app_shell`, `hardware`, `device_identity`, `process`, `terminal`, `ipc` (8) | `platform`, `secret_store`, `device_biometrics`, `hardware_keystore`, `app_shell`, `app_lifecycle`, `app_connectivity`, `app_permissions`, `app_deeplink`, `hardware`, `hardware_attestation`, `hardware_peripherals`, `device_identity`, `process`, `terminal`, `ipc` (16) | OS 信息/信号/电源、生物识别与硬件密钥库、应用生命周期/网络态/权限/深链、硬件信息与设备证明、受控子进程、终端 TTY、本地 IPC |
| **数据格式、国际化与压缩归档** | `format`, `intl`, `language`, `regexp`, `uri`, `compression`, `compression_xz_bzip2`, `archive` (8) | `format_csv`, `format_xml`, `format_html`, `format_toml_ini`, `format_cbor`, `format_msgpack`, `intl`, `language`, `regexp`, `uri`, `compression`, `compression_xz_bzip2`, `archive` (13) | 零新增三方库安全硬化 CSV/XML/HTML 净化/TOML/INI/CBOR/MessagePack、Intl 国际化、语言工具、ECMA 正则（`QuickJS-ng libregexp`）、RFC 3986 URI、`zlib`/`brotli`/`zstd`/`0BSD liblzma`/`bzip2`、TAR/ZIP 归档 |
| **ID 生成、日志与可观测性** | `id`, `logger`, `observability` (3) | `id_snowflake`, `logger`, `observability` (3) | 分布式 Snowflake ID、结构化日志、W3C TraceContext、指标统计与路径自动脱敏堆栈追踪 |
| **内部契约组合校验单元** | *(内部测试 profile)* | `composite` (1) | 跨单元值传递与 Schema 投影自检单元 |

---

## 三端产物、纯净分槽与 API Catalog v2

OFSL 通过自动化门禁（`check:sdk-purity`、`check:no-python-scripts`、`check:package-ts-standard`、`verify-v3-native-packages.mjs`）强制保证产物纯净度与跨编译器解耦（`RFC-0064`）：

- **Web / WASM（61 包）**：严格分槽输出纯 TypeScript 源码（`ts/`）、纯 JavaScript 运行时（`js/`）、分目标声明文件（`types/default/` 与 `types/web/`）、84 个独立 `.wasm` 二进制（`wasm/`，保持默认 `ofsl_filesystem.wasm` 非 pthread 零污染，并将 OPFS `-pthread` 独立隔离至 `ofsl_filesystem_opfs.wasm`），以及 API Catalog v2（`docs/api/base.api.json` + `<= 32 KiB` `fragments/part-*.api.json`）。
- **Native Windows / Linux x64（59 包 = 58 功能包 + `ofsl-network-runtime`）**：唯一暴露纯 C ABI `1.0.0` 动态/导入库（`0` 个 `*_cpp_sdk_static.{lib,a}` 静态包装库），搭配 100% Header-Only 零 STL 零异常 C++20 头文件（`ofsn_cpp_sdk_base.hpp`、`ofsn_cpp_json.hpp` 及 1,748 个自包含公开头）、CMake 配置（`OFSL::<unit>` 直连纯 C ABI 目标）及内联完整 `cSymbol`/原型/编解码/权限/资源/错误码的 API Catalog v2。

<p align="center">
  <img src="docs/assets/screenshots/05-tri-platform-packages-purity.png" alt="OFSL 三端产物与纯净 SDK 分槽结构" width="100%" />
</p>

---

## 平台与目标支持矩阵

OFSL 严格区分**已在真实宿主机完成 `v3.0.0` 本地正式交付槽验收（`stage: release`, `status: local-component-delivery`；`RG-Public` 公开发布仍 `pending`，且历史 `2.25.1` 冻结槽保持只读完好）的平台**，以及**架构声明就绪、尚待真机宿主机验收的平台**：

| 目标平台 / 轨道 | 输出目标标识 | `v3.0.0` 验收状态 | 实测范围与客观边界 |
|---|---|---|---|
| **Windows x64 (Native)** | `windows-x64` | **已实机验收（`v3.0.0` 本地正式交付槽）** | 41 profiles / 59 原生包；`v3NativeNoExceptionSmoke.test.mjs` **4/4 PASS**（0 静态包装库、1,748 头 0 禁词 0 悬空、58 API v2 / 2,506 符号、7/7 网络闭包、59/59 C11、58/58 C++20 `/EHs-c-`、4/4 Win CRT `/MT`/`/MD`/`/MTd`/`/MDd`） |
| **Linux x64 (Native)** | `linux-x64` | **已实机验收（`v3.0.0` 本地正式交付槽）** | 41 profiles / 59 原生包 / 2,708 文件；Unified CMake 单树 4 次 configure；`verify-v3-native-packages.mjs --platform linux` **3 门禁 0 错**（59/59 GCC C11、58/58 `g++ -std=c++20 -fno-exceptions`、1,748 头、58 API v2 / 2,506 符号、7/7 网络闭包） |
| **Web / WASM** | `web` | **已实机验收（`v3.0.0` 本地正式交付槽）** | 41 profiles / 61 包；Unified CMake 单树提速至 **17m40s（~6x）**；`check:sdk-purity` **60/60 PASS**、**84/84 `.wasm`** 通过 `WebAssembly.validate`（含独立 OPFS `-pthread` 变体 `ofsl_filesystem_opfs.wasm`）、**59/59** Web API v2（**2,759 符号**、**89/89** async `operationSymbols`） |
| **macOS** | `macos-arm64` / `macos-x64` | **`pending`（待真机验收）** | 架构与目标支持矩阵声明就绪，尚缺真实 macOS 宿主机验收 |
| **Linux ARM64** | `linux-arm64` | **`pending`（待真机验收）** | 架构与目标支持矩阵声明就绪，尚缺真实 ARM64 宿主机验收 |
| **Android** | `android-arm64` | **`pending`（待真机验收）** | 架构与目标支持矩阵声明就绪，尚缺真机验收 |
| **iOS** | `ios-arm64` | **`pending`（待真机验收）** | 架构与目标支持矩阵声明就绪，尚缺真机验收 |

> **Web 能力诚实边界（绝不静默降级）**：对于浏览器物理禁止的高特权能力（如原生子进程管理、底层原始套接字、OS ACL 等），OFSL 通过 `./types/web/*.d.ts` 在 `tsc` 开发编译期显式报错，并在 WASM 运行期保留 fail-closed（`-5` / `UNSUPPORTED`）兜底，绝不因兼容 Web 而阉割 Native 能力。

---

## 独立快速开始

本仓库可直接克隆到本地独立运行，无需任何内部生态工作区、私服或专有 CLI 工具。

### 环境前置

- **必需（契约、Compiler、Generator 与工具链门禁）**：
  - [Node.js](https://nodejs.org/) `>= 22`（内置 `npm >= 10`）
- **可选（Native C++20 编译与矩阵测试）**：
  - CMake `>= 3.24`、Ninja、C++20 编译器（Windows MSVC 2022 / Linux GCC 13+ / Clang；全面支持 `/EHs-c-` 与 `-fno-exceptions`）
- **可选（WebAssembly 编译与浏览器一致性测试）**：
  - Emscripten SDK（`emcc` / `em++`）

### 1. 克隆安装并验证契约与工具链

```bash
git clone https://github.com/openfsn/OpenFSN-OFSL.git
cd OpenFSN-OFSL

# 安装仓库开发依赖
npm install

# 构建内置 TypeScript 工具包（packages/*）
npm run build:packages

# 校验全仓 JSON Schema、Registry、IR 与 IDL
npm run validate:schema

# 校验 DSL Compiler 与 Generator 确定性输出（全新克隆需先生成一次产物）
npm run check:compiler
npm run emit:generator
npm run check:generator

# 运行核心可执行契约测试
npm run test

# 运行完整工具链 CI（元数据、依赖 DAG、模板契约、SDK 纯净度与零 Python 门禁）
npm run ci:tooling
```

### 2. 构建与验收 `v3.0.0` Native 或 Web/WASM 产物

```bash
# 构建 Web (WASM + 纯净 TS/JS SDK) 目标
npm run build:profiles -- --profile ofstd --profile crypto --output-target web

# 构建 Linux x64 Native 库与 Header-Only C++20 SDK
npm run build:profiles -- --profile ofstd --profile filesystem --output-target linux-x64

# 构建 Windows x64 Native 库与 Header-Only C++20 SDK（PowerShell + npm 10 请用 '--' 传参）
npm run build:profiles '--' --profile ofstd --profile filesystem --output-target windows-x64

# 打包单个模块至默认开发槽（dist/<target>/dev-3.0.0/）
npm run pack:sdk -- --module filesystem --output-target web

# 执行 v3.0.0 原生 59 包零异常/纯 C11/API v2/跨 CRT 校验
node scripts/quality/verify-v3-native-packages.mjs
node --test tests/release/v3NativeNoExceptionSmoke.test.mjs
```

> **Native CMake 消费说明**：下游设置 `-DOFSL_LINKAGE=shared` 后直接 `target_link_libraries(<app> PRIVATE OFSL::<unit>)` 即可，无需任何 `*_cpp_sdk_static` 静态包装库；支持 MSVC `/std:c++20 /EHs-c-`（`/MT`/`/MD`/`/MTd`/`/MDd` 全四象限）与 GCC/Clang `-std=c++20 -fno-exceptions`。完整接入细节见 [`0002-ofsc-v3-c-abi-consumer-guide.md`](docs/_tooling/universal/0002-ofsc-v3-c-abi-consumer-guide.md)。

### 常用工程与质量门禁命令

| 命令 | 用途 |
|---|---|
| `npm run check:package-metadata` | 校验 `openfsn.package.json`、`package.json` 元数据同步、版本同步与生态交付单测 |
| `npm run check:sdk-target-registry` | 校验 SDK target 注册表、模板与适配器完整性 |
| `npm run check:module-dependency-dag` | 强制检查模块依赖有向无环图与分层依赖方向 |
| `npm run check:security-limits` / `check:security-matrix` | 校验安全预算 SSOT 与安全威胁矩阵覆盖率 |
| `npm run check:sdk-purity` | 校验 `ts/`、`js/`、`types/{default,web}/` 纯净分槽无混杂 |
| `npm run check:no-python-scripts` | 校验 OFSL 自有源码与脚本零 Python |
| `node scripts/quality/verify-v3-native-packages.mjs` | 校验 59 原生包零静态包装、1,748 头零 STL/异常/悬空包含、API v2、C11、C++20 无异常与 Win 四 CRT 矩阵（支持 `--platform win32\|linux`） |

---

## 零信任安全模型与自动化门禁

OFSL 在契约设计、内存边界、解析器防爆与自动化 CI 上贯彻纵深防御原则：

- **契约级能力权限声明（P14）与物理 `binaryUnit` 域隔离**：凡涉及敏感资源的方法均须在 `.ofsl.ts` 中显式声明 `attributes.requires`，每次调用必须持有宿主绑定的 `ofsn_context_t` 并逐操作校验，绝不信任同 OS 用户、PID 或自报身份；在原生多 DLL 与多 WASM 下按物理 `binaryUnit` 严格隔离权限上下文（`RFC-0055`）。
- **C++ 异常双边界（`RFC-0064`）**：对外公开面（纯 C ABI `1.0.0` 与 Header-Only C++20 SDK）绝对零异常（全 `noexcept`）；底层 `cpp/core/`、`cpp/pal/`、Native Core（`/EHsc`）与 Emscripten WASM（`-fexceptions -sDISABLE_EXCEPTION_CATCHING=0`）内部捕获 100% 异常并转为 `ofsn_status_t`。
- **硬化解析器与安全预算上限**：内置深度/节点/字节计数预算、64 位溢出检查、SSRF 私网/回环/云元数据（`169.254.169.254`、`fd00:ec2::254`）强制拦截，以及密钥缓冲区的 RAII 安全清零（`secure_zero`）。
- **跨语言分配器隔离（P6）**：区分产品 `3.0.0` 与 C ABI `1.0.0`——`ofsn_alloc.h` 同源提供 `ofsn_alloc`/`ofsn_free` 与四元组（`ofsn_malloc`/`ofsn_calloc`/`ofsn_realloc`/`ofsn_free`）；`v3.0.0` C++ SDK 与 WASM Runtime 统一走 `ofsn_alloc`/`ofsn_free`，严禁混用宿主 `malloc`、WASM `_malloc` 或 C++ `new/delete`。
- **零公开三方库句柄**：所有第三方 C/C++ 库的私有句柄、弱算法与危险开关均严格封禁在 `cpp/core/` 与 `cpp/pal/` 内部。

<p align="center">
  <img src="docs/assets/screenshots/06-security-architecture-gates.png" alt="OFSL 零信任安全架构与自动化门禁验证结果" width="100%" />
</p>

安全漏洞披露请详见 [`SECURITY.md`](SECURITY.md)（联系邮箱 `ofsl@openfsn.org`），完整安全基线见 [`docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md`](docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md)。

---

## 开源许可与第三方合规边界

- **主开源协议**：**[Apache License 2.0](LICENSE)**（明确包含第 3 条专利授权及对等专利诉讼终止条款）。
- **上游归属声明**：依 Apache-2.0 第 4(d) 条聚合的 `NOTICE`（含 AWS-LC、s2n-bignum、Lexbor、CCTZ）与许可边界声明详见根目录 **[`NOTICE`](NOTICE)**。
- **完整三方组件清单**：全部 **21 个生产 vendored 第三方组件**的版本、Commit/Tag、SPDX 标识与许可文本见 **[`THIRD_PARTY_NOTICES`](THIRD_PARTY_NOTICES)**。

### 关键第三方许可隔离声明

1. **MariaDB Connector/C（`third_party/mariadb-connector-c`, `LGPL-2.1-or-later`）**：仅在受控 Native 构建中以独立**动态共享库** `libmariadb` 形式动态链接，绝不静态链接进 OFSL Core 或 SDK；完整保留用户依 LGPL 审阅、修改与动态替换 `libmariadb` 的权利，未修改上游源码已在仓内随附。
2. **XZ Utils（`third_party/xz`, `0BSD` 子集）**：仓内保留完整未修改上游源码以便同源审计，但 [`cmake/ofsl-lzma.cmake`](cmake/ofsl-lzma.cmake) **仅编译并链接 `0BSD` 许可的 `liblzma` 库子集**，明确排除所有上游 GPL/LGPL CLI 工具与脚本。
3. **AWS-LC 内嵌 Jitter Entropy**：遵循上游声明明确采用其双许可中的 **3-Clause BSD** 许可（不适用 GPL-2.0），详见 `third_party/aws-lc/LICENSE`。
4. **独立测试服务器**：`third_party/mariadb-server/`（如本地按需准备）已列入 `.gitignore`，仅作为独立外部进程经本地 TCP 通信，从不链接进任何 OFSL 库或发行包。

---

## 开发者 FAQ 与典型场景

<details>
<summary><strong>1. OFSL 与直接把 Boost 或 Node.js 模块编译成 WebAssembly 有什么本质区别？</strong></summary>

Boost 仅面向 C++ 且没有跨语言契约/浏览器能力模型；Node.js 模块高度依赖 POSIX/V8 宿主接口，在浏览器中常常失效或行为分叉。OFSL 从单一 `.ofsl.ts` 契约出发，在唯一的 C++20 Core 层实现语义，同时交付纯 C ABI `1.0.0`、100% Header-Only 零 STL 零异常 C++20 SDK 与多 WASM 隔离的 TypeScript SDK，并在同一套向量上验证 Native 与 WASM 行为一致。
</details>

<details>
<summary><strong>2. 为什么 OFSL v3.0.0 要升级为 100% Header-Only、零 STL、零异常的 C++20 SDK？</strong></summary>

过去的静态包装库（`*_cpp_sdk_static`）以及 STL/异常签名会将消费者强耦合到固定的 Windows `/MT`/`/MD`/`/MTd`/`/MDd` CRT 与编译器 STL ABI 上。依据 `RFC-0064`，v3.0.0 统一以纯 C ABI `1.0.0` 为唯一原生二进制边界，搭配基于 `ofsn_cpp_sdk_base.hpp` + `ofsn_cpp_json.hpp` 的 100% Header-Only 零 STL `noexcept` C++20 SDK（以 `Result<T>`/`Status` 替代 `OFSLError`），使 MSVC `/EHs-c-`（全四 CRT 象限）与 GCC/Clang `-fno-exceptions` 消费者均可无缝链接，且保持 C ABI `1.0.0` 与 Web TS/WASM 零破坏。
</details>

<details>
<summary><strong>3. 如果我只需要密码学或二进制编解码，是否必须引入全部 81 个单元？</strong></summary>

不需要。OFSL 强制实行 **`binaryUnit` 多 WASM 单元隔离（`RFC-0055` / H3）**与按需分包机制：81 个契约单元映射到 38 个声明 `binaryUnit` 物理隔离边界（Web 交付 84 个 `.wasm`）。你可以只消费 `@openfsn/ofsl-crypto`、`@openfsn/ofsl-crypto-pqc`、`@openfsn/ofsl-binary` 或 41 个 `activeProfiles` 中的任意子集。
</details>

<details>
<summary><strong>4. OFSL 是否在 Native C++ 和浏览器 WebAssembly 中同时支持 NIST 后量子密码（ML-KEM / ML-DSA / SLH-DSA）？</strong></summary>

支持。`@openfsn/ofsl-crypto-pqc` 基于唯一 C++20 Core 封装了 Botan 3.7.1 的 FIPS 203（`ML-KEM-512/768/1024`）、FIPS 204（`ML-DSA`）与 FIPS 205（`SLH-DSA`），在 Windows x64、Linux x64 与浏览器/Node WebAssembly 下提供一致 API 与已验证的双轨一致性。
</details>

<details>
<summary><strong>5. 浏览器物理上做不到的能力（例如子进程管理、原始 TCP 套接字）在 OFSL 中如何处理？</strong></summary>

OFSL 绝不静默降级或阉割 Native 能力。在面向 Web 编译时，`types/web/*.d.ts` 会让 `tsc` 在开发期直接报错；在 WASM 运行期则保留 fail-closed `-5`（`UNSUPPORTED`）返回码。浏览器网络与本地持久化存储分别通过受控 Gateway（`packages/ofsl-network-gateway/`）与 OPFS 托管文件系统/SQLite 承接（其中 OPFS `-pthread` 独立隔离在 `ofsl_filesystem_opfs.wasm`）。
</details>

<details>
<summary><strong>6. 商业闭源项目可以安全采用 Apache-2.0 许可的 OFSL 吗？</strong></summary>

可以。OFSL 本体采用 Apache-2.0，21 个生产 vendored C/C++ 库中的 20 个均为宽松许可（Apache-2.0、MIT、BSD-2/3-Clause、0BSD、ISC、Zlib、BSL-1.0、curl、Public Domain/blessing）；唯一的 LGPL 组件（`mariadb-connector-c`, `LGPL-2.1-or-later`）为可选组件，且严格以独立动态共享库 `libmariadb` 形式隔离链接，开箱即满足 LGPL 动态替换合规要求。
</details>

<details>
<summary><strong>7. 如何为 OFSL 新增接口或修复 Bug？</strong></summary>

严禁手改 `ofsl/ir/`、`ofsl/idl/`、`cpp/c_api/` 或 `dist/` 下的生成物。请只在 `ofsl/dsl/modules/<unit>/<unit>.ofsl.ts` 修改契约，运行 `npm run emit:compiler && npm run emit:generator` 重新生成，在 `cpp/core/<unit>/` 实现核心逻辑，并补充 Native 与 WASM 双轨一致性测试向量。详见 [`CONTRIBUTING.md`](CONTRIBUTING.md)。
</details>

---

## 仓库目录结构与权威文档路由

```text
OpenFSN-OFSL/
├── ofsl/                # 契约真相源：DSL (.ofsl.ts)、JSON Schema、Registry、确定性 IR 与 IDL
├── cpp/                 # 唯一 C++20 语义核心：core/、pal/（平台适配）、runtime/ 与生成 c_api/
├── generator/           # 基于 TypeScript + EJS 的确定性代码生成器与模板契约
├── cmake/               # 跨平台 Native / WASM CMake 构建模块与 Layer 0 三方库私有目标
├── packages/            # 自有 TypeScript 支撑包（ofsl-runtime、package-config@2.0.0、dsl-compiler、generator 等）
├── scripts/             # 编译、生成、打包、CI、质量门禁与发布脚本
├── tests/               # 可执行契约测试、v3 零异常冒烟、Native/WASM 一致性向量、安全与模糊测试套件
├── examples/            # 独立消费者参考示例（ofstd-v2、network-v2、platform-v2 等）
├── third_party/         # 只读 vendored 上游第三方 C/C++ 源码（21 个生产组件，严禁修改上游源码）
├── docs/                # 架构规范（SPEC/META）、RFC、开发计划与可视化运行截图
├── openfsn.package.json # 产品级权威配置、版本（3.0.0）、目录布局与 41 个 activeProfiles
├── LICENSE / NOTICE / THIRD_PARTY_NOTICES
├── SECURITY.md / CONTRIBUTING.md / CODE_OF_CONDUCT.md
└── llms.txt             # 面向 AI 编程助手与搜索引擎的机器可读项目索引
```

### 权威文档入口

- **架构真相源**：[`docs/architecture/OFSL-Architecture.md`](docs/architecture/OFSL-Architecture.md) · [`docs/architecture/OFSL-Core.md`](docs/architecture/OFSL-Core.md)
- **v3.0.0 架构决策与方案**：[`RFC-0064`](docs/rfc/RFC-0064-v3-header-only-zero-stl-cpp-sdk-and-api-v2.md) · [`RFC-0055`](docs/rfc/RFC-0055-binary-unit-model-and-h3-p9-boundary-revision.md) · [`Plan0052`](docs/_tooling/plan/0052-v3-header-only-cpp-sdk-api-v2-and-native-closure-plan.md)
- **DSL / IDL / Compiler / C ABI 规范**：[`SPEC-DSL.md`](docs/architecture/SPEC-DSL.md) · [`SPEC-IDL-IR.md`](docs/architecture/SPEC-IDL-IR.md) · [`SPEC-Compiler.md`](docs/architecture/SPEC-Compiler.md) · [`SPEC-CAPI.md`](docs/architecture/SPEC-CAPI.md)
- **SDK 与 Runtime / PAL 规范**：[`SPEC-SDK.md`](docs/architecture/SPEC-SDK.md) · [`SPEC-Runtime-PAL.md`](docs/architecture/SPEC-Runtime-PAL.md)
- **安全硬化基线**：[`0003-ofsl-security-hardening-and-limits-baseline.md`](docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md)
- **v3.0.0 消费说明与开发索引**：[`0002-ofsc-v3-c-abi-consumer-guide.md`](docs/_tooling/universal/0002-ofsc-v3-c-abi-consumer-guide.md) · [`docs/development/README.md`](docs/development/README.md)
- **社区治理与合规**：[`CONTRIBUTING.md`](CONTRIBUTING.md) · [`SECURITY.md`](SECURITY.md) · [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)
