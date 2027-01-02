<div align="center">

**English** | [简体中文](README.zh-CN.md)

<img src="docs/assets/screenshots/01-hero-banner.png" alt="OpenFSN Standard Library (OFSL) — Cross-Platform C++20 & WebAssembly Standard Library" width="100%" />

# OpenFSN Standard Library (OFSL)

**One TypeScript Contract. One C++20 Core. Pure C ABI 1.0.0, Header-Only Zero-STL C++20 & TypeScript/WASM SDKs.**

[![Version](https://img.shields.io/badge/version-v3.0.0-0A7EA4?style=flat-square)](openfsn.package.json)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square)](LICENSE)
[![Contract Units](https://img.shields.io/badge/contract%20units-81-6366F1?style=flat-square)](ofsl/registry/modules.json)
[![Active Profiles](https://img.shields.io/badge/active%20profiles-41-8B5CF6?style=flat-square)](openfsn.package.json)
[![Public APIs](https://img.shields.io/badge/public%20APIs-954-10B981?style=flat-square)](ofsl/registry/modules.json)
[![Targets](https://img.shields.io/badge/targets-Header--Only%20C%2B%2B20%20%7C%20C%20ABI%201.0.0%20%7C%20TS%2FWASM-F59E0B?style=flat-square)](#platform--target-support-matrix)
[![Security](https://img.shields.io/badge/security-Zero--Trust%20Capability-EF4444?style=flat-square)](#zero-trust-security--automated-gates)

[Architecture](#architecture-pipeline) · [41 Profiles & 81 Units](#41-active-profiles--81-contract-units) · [Code Examples](#c20-native-vs-typescriptwasm-code-examples) · [Quick Start](#quick-start-standalone) · [Security & Licensing](#license-boundaries--third-party-compliance) · [FAQ](#developer-faq--use-cases) · [`llms.txt`](llms.txt)

</div>

---

## What Is OFSL?

**OpenFSN Standard Library (OFSL)** is a cross-platform, language-grade standard library foundation built for modern desktop, server, edge, and browser applications. Instead of maintaining separate C++, Rust, and JavaScript implementations that silently drift in edge cases, error codes, or security checks, OFSL defines every public capability once in a **restricted TypeScript DSL (`.ofsl.ts`)**. A deterministic compiler and template generator lower each contract into a **pure C ABI (`1.0.0`) binary boundary**, a **100% Header-Only, zero-STL, zero-exception (`noexcept`) C++20 SDK**, and a **pure TypeScript / WebAssembly (WASM) SDK** backed by **one shared C++20 Core**.

OFSL is designed for teams building cross-platform applications, compilers, runtimes, mini-app hosts, and security-sensitive tooling that need batteries-included cryptography (including NIST FIPS 203/204/205 post-quantum algorithms), HTTP/2/3/QUIC/WebSocket networking, SQLite/OPFS/MariaDB storage, deterministic math/binary/text codecs, machine-readable API Catalog v2 metadata, and fine-grained zero-trust capability permissions—with byte-for-byte observable parity between Native and WebAssembly.

---

## Why Choose OFSL?

| Dimension | Traditional Native (`Boost` / ad-hoc C++) | Traditional JS/TS (`Node.js` / npm packages) | Manual `Emscripten` Porting | **OpenFSN Standard Library (OFSL v3.0.0)** |
|---|---|---|---|---|
| **Single Source of Truth** | Headers & docs drift across languages | JS-only; native apps must re-implement | Hand-written glue & ABI drift | **One `.ofsl.ts` contract** compiles deterministically to IR → IDL → C ABI `1.0.0`, Header-Only C++20 SDK, TS/WASM SDK & API Catalog v2 |
| **Native ↔ Web Parity** | No browser/WASM story | Browser polyfills diverge from Node APIs | Manual wrappers & inconsistent errors | **Single C++20 Core** shared by Native and 38 declared `binaryUnit` multi-WASM isolation boundaries (84 `.wasm` on Web); identical Tier-1 P5 parity |
| **ABI, CRT & Exception Safety** | C++ ABI & STL break across `/MT`/`/MD`/compilers | N/A | Easy to mix `malloc`/`_malloc`/`new` | **Pure C ABI `1.0.0` only binary boundary (P3)**: 0 static C++ wrappers, 100% Header-Only zero-STL `noexcept` C++20 SDK (`/EHs-c-` & `-fno-exceptions`, all 4 Win CRT quadrants `/MT`/`/MD`/`/MTd`/`/MDd`), `ofsn_alloc`/`ofsn_free` & quartet P6 isolation |
| **Zero-Trust Permissions** | Ambient OS authority by default | Package-level full host access | Ad-hoc JS checks easily bypassed | **Contract-declared `attributes.requires` (P14)** enforced per call via physical-`binaryUnit`-scoped `ofsn_context_t` |
| **Cryptography & Networking** | Complex manual linking of 10+ libs | Split across OpenSSL, WebCrypto & pure JS | Heavy monolithic WASM bundles | **81 modular units across 38 `binaryUnit`s (H3)**, Botan 3.7.1 + AWS-LC + libcurl + nghttp2/3 + ngtcp2; 7 network consumer packages cleanly closed |
| **Supply Chain & Licensing** | Transitive dependency sprawl | Deep npm dependency trees | Unaudited third-party patches | **21 read-only vendored C/C++ libs**, zero runtime JS deps in core packages, strict Apache-2.0 / LGPL dynamic boundary |

---

## Live Browser WASM Demo

Every browser-compatible OFSL `binaryUnit` compiles into an isolated `.wasm` module (84 `.wasm` binaries delivered on Web, including the isolated OPFS `-pthread` variant `ofsl_filesystem_opfs.wasm`) loaded via `@openfsn/ofsl-runtime`, running the exact same C++20 Core logic inside Chromium, Firefox, and WebKit—including OPFS-backed filesystem/SQLite storage, SHA-256/AEAD/Post-Quantum cryptography, and deterministic binary/text codecs.

<p align="center">
  <img src="docs/assets/screenshots/02-browser-wasm-live-demo.png" alt="OFSL Live Browser WASM Demo running C++20 Core in browser" width="100%" />
</p>

---

## Single Contract → Dual-Track SDK

In OFSL, developers never hand-edit generated IR, IDL, C headers, or SDK wrappers. A single `.ofsl.ts` contract declares methods, value types, error codes, platform target support, and `attributes.requires` capability permissions; the deterministic toolchain emits pure C ABI `1.0.0`, Header-Only C++20 SDK, pure TS/JS/WASM SDK, and API Catalog v2 (`docs/api/base.api.json` + `fragments/part-*.api.json`) from the same verified IDL.

<p align="center">
  <img src="docs/assets/screenshots/03-dsl-to-dual-sdk-showcase.png" alt="Single .ofsl.ts contract generating C ABI, C++20 SDK, and TypeScript/WASM SDK" width="100%" />
</p>

---

## Architecture Pipeline

```mermaid
flowchart LR
  DSL[".ofsl.ts Contract\n(Single Writing Surface · H1)"] --> Compiler["DSL Compiler\n(AST & Semantic Lowering)"]
  Compiler --> IR["Internal JSON IR"]
  IR --> Verify["VerifyIRPass\n(Single Verification · H2)"]
  Verify --> IDL["Stable External JSON IDL"]
  IDL --> Gen["Generator\n(TypeScript + EJS · P2)"]
  Gen --> CAPI["Pure C ABI 1.0.0 Headers\n(ofsn_*.h · P3)"]
  Gen --> CPPSDK["100% Header-Only C++20 SDK\n(Zero-STL · noexcept · P4)"]
  Gen --> TSSDK["Pure TS / JS SDK + API v2\n(ts/ · js/ · types/{default,web}/)"]
  Gen --> WasmGlue["Per-binaryUnit WASM Glue\n(38 binaryUnits · H3)"]
  CAPI --> Core["C++20 Core + PAL\n(Exception Dual Boundary · H5)"]
  Core --> NativeLib["Pure C ABI Shared / Import Libs\n(Win/Linux x64 · 0 static wrappers)"]
  Core --> WasmBin["84 Isolated .wasm Binaries\n(WebAssembly.validate verified)"]
  NativeLib --> CPPSDK
  WasmBin --> TSSDK
  WasmGlue --> TSSDK
```

### Four Architectural Layers

1. **Contract & Verification Layer (`ofsl/`)**: Restricted `.ofsl.ts` contracts compile into internal JSON IR, pass a single authoritative `VerifyIRPass` (H2/P10), and emit stable JSON IDL alongside JSON Schemas and registries (`modules.json`, `errors.json`, `sdk-targets.json`).
2. **Deterministic Generator & API Catalog v2 Layer (`generator/`, `packages/ofsl-generator/`, `packages/package-config/`)**: Pure transport layer (TS + EJS) that never re-parses DSL or invents semantics (P2/P15). Emits C ABI `1.0.0` headers, 100% Header-Only zero-STL `noexcept` C++20 SDK (`ofsn_cpp_sdk_base.hpp` + `ofsn_cpp_json.hpp`), pure TypeScript/JavaScript SDKs, Emscripten WASM exports, and API Catalog v2 (`docs/api/base.api.json` + `<= 32 KiB` `fragments/part-*.api.json` via `@openfsn/package-config@2.0.0` with v1/v2 dual-read compatibility).
3. **Single Semantic Core, PAL & Exception Dual Boundary (`cpp/core/`, `cpp/pal/`, `cpp/runtime/`)**: All algorithms, state machines, security limits, and error normalization live here once (P4/H5). Native Core (`/EHsc`), Emscripten WASM (`-fexceptions -sDISABLE_EXCEPTION_CATCHING=0`), `cpp/core/`, `cpp/pal/`, and third-party libraries (Botan/SOCI/etc.) retain C++ exceptions internally, while the C API glue boundary catches 100% of exceptions and translates them into `ofsn_status_t`—keeping public C ABI `1.0.0` and the Header-Only C++20 SDK strictly `noexcept`.
4. **Pure Delivery & `binaryUnit` Runtime Layer (`packages/ofsl-runtime/`, `scripts/sdk/`)**: Emits pure SDK slots (`ts/`, `js/`, `types/default/`, `types/web/`, `wasm/`), enforces `binaryUnit` multi-WASM & physical-DLL isolation (`RFC-0055`, H3/P9), delivers pure C ABI `1.0.0` native targets (`OFSL::<unit>` with zero `*_cpp_sdk_static.{lib,a}` wrappers), and prevents Web targets from silently degrading unsupported Native-only APIs (`tsc` compile-time diagnostics + WASM `-5` fail-closed fallback).

---

## C++20 Native vs TypeScript/WASM Parity

Under identical test vectors, Native C++20 libraries and WebAssembly/TypeScript SDKs produce identical outputs, error codes, and boundary behavior (Tier-1 P5 parity).

<p align="center">
  <img src="docs/assets/screenshots/04-dual-track-parity-terminal.png" alt="OFSL C++20 Native vs TypeScript/WASM Parity Test Execution" width="100%" />
</p>

### C++20 Native vs TypeScript/WASM Code Examples

All headers, namespaces, classes, value types, and method signatures below are taken verbatim from `v3.0.0` generated deliverables (`@openfsn/ofsl-binary`, `@openfsn/ofsl-crypto`, `@openfsn/ofsl-crypto-pqc`). The C++20 SDK is **100% Header-Only, zero-STL, and `noexcept`**, returning `openfsn::Result<T>` / `openfsn::Status` instead of throwing `OFSLError` or requiring `<vector>`/`<string>`/`<span>`.

#### 1. Deterministic Binary Codec (`@openfsn/ofsl-binary` — Zero Capability Required)

<table>
<tr><th>TypeScript / WASM</th><th>C++20 Native (Header-Only · Zero-STL · <code>noexcept</code>)</th></tr>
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

#### 2. Zero-Trust SHA-256 & Post-Quantum ML-KEM-768 (`@openfsn/ofsl-crypto` & `@openfsn/ofsl-crypto-pqc`)

Every sensitive cryptographic operation accepts a host-bound `openfsn::OfslContext` carrying explicit capability grants (`crypto_primitives.sha256`, `crypto_pqc.pqc`) verified on every call inside the Core/Runtime boundary. On Native, each physical `binaryUnit` DLL maintains its own `ofsn_context_t*` registry (`RFC-0055`), so distinct physical DLLs receive distinct `ofsn_context_t*` handles.

<table>
<tr><th>TypeScript / WASM</th><th>C++20 Native (Header-Only · Zero-STL · <code>noexcept</code>)</th></tr>
<tr>
<td>

```ts
import type { OfslContext } from '@openfsn/ofsl-runtime';
import { SHA256 } from '@openfsn/ofsl-crypto';
import { MLKEM } from '@openfsn/ofsl-crypto-pqc';

export async function runCryptoDemo(ctx: OfslContext) {
  const payload = new TextEncoder().encode('hello-ofsl');
  const digest = await SHA256.digest(ctx, payload);

  // NIST FIPS 203 Post-Quantum KEM (ML-KEM-512 / 768 / 1024)
  const keyPair = await MLKEM.generateKeyPair(ctx, 'ML-KEM-768');
  const enc = await MLKEM.encapsulate(ctx, 'ML-KEM-768', keyPair.publicKey);
  const shared = await MLKEM.decapsulate(
    ctx,
    'ML-KEM-768',
    keyPair.privateKey,
    enc.ciphertext,
  );
  // shared matches enc.sharedSecret byte-for-byte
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

  // NIST FIPS 203 Post-Quantum KEM (ML-KEM-512 / 768 / 1024)
  const auto keyPair = openfsn::crypto::pqc::MLKEM::generateKeyPair(pqcCtx, "ML-KEM-768");
  if (!keyPair.ok()) return openfsn::Status::failure(keyPair.error());

  const auto enc = openfsn::crypto::pqc::MLKEM::encapsulate(
      pqcCtx, "ML-KEM-768", keyPair.value().publicKey);
  if (!enc.ok()) return openfsn::Status::failure(enc.error());

  const auto shared = openfsn::crypto::pqc::MLKEM::decapsulate(
      pqcCtx, "ML-KEM-768", keyPair.value().privateKey, enc.value().ciphertext);
  if (!shared.ok()) return openfsn::Status::failure(shared.error());

  // shared.value() == enc.value().sharedSecret (guaranteed identical across Native & WASM)
  return shared.value() == enc.value().sharedSecret
      ? openfsn::Status::success()
      : openfsn::Status::failure("crypto_pqc", OFSN_ERR_INTERNAL);
}
```

</td>
</tr>
</table>

---

## 41 Active Profiles & 81 Contract Units

`v3.0.0` delivers **81 contract units** (80 production capability units + 1 internal `composite` contract-verification unit) mapped across **38 declared `binaryUnit` physical isolation boundaries** (`RFC-0055`), **954 service methods** (+ 5 `foundation` global portable symbols), and **41 active delivery profiles** registered in [`ofsl/registry/modules.json`](ofsl/registry/modules.json) and [`openfsn.package.json`](openfsn.package.json).

| Domain | Active Profiles | Contract Units (80 Production + 1 Verification) | Primary Capabilities & Backing Engine |
|---|---|---|---|
| **Core Standard Library (`ofstd`)** | `ofstd` (1) | `foundation`, `numeric`, `math`, `binary`, `memory_buffer`, `text_codec`, `collections`, `time`, `deterministic_random`, `atomic`, `synchronization`, `execution`, `debug`, `text_utils` (14) | Deterministic math (`musl-libm`), WHATWG `TextCodec` (`lexbor`), IANA TZ/civil calendar (`cctz` + `iana-tzdata`), Unicode (`libunicode`), buffers, atomics, locks, thread/async runtime |
| **Extended Collections & Async** | `collections_concurrent`, `json`, `execution_channel`, `execution_timer` (4) | `collections_concurrent`, `json`, `execution_channel`, `execution_timer` (4) | Concurrent containers, strict bounded JSON codec, typed async channels, deterministic timers |
| **Cryptography & Post-Quantum** | `crypto`, `crypto_gm`, `crypto_pqc`, `crypto_x509` (4) | `crypto_primitives`, `crypto_symmetric`, `crypto_asymmetric`, `crypto_stream`, `crypto_otp`, `crypto_jose`, `crypto_gm`, `crypto_pqc`, `crypto_x509` (9) | SHA-2/3/BLAKE2b/Argon2id/HKDF, AES-GCM/ChaCha20-Poly1305/SIV, Ed25519/X25519/ECDSA/RSA, streaming hash/cipher, TOTP/HOTP, JWS/JWE/JWT, SM2/SM3/SM4, **FIPS 203 ML-KEM / FIPS 204 ML-DSA / FIPS 205 SLH-DSA**, X.509 (`Botan 3.7.1`) |
| **Networking & Modern Protocols** | `network`, `network_http`, `network_websocket`, `network_server`, `network_quic`, `network_tls` (6) | `network_capability`, `network_dns`, `network_tcp`, `network_udp`, `network_cidr`, `network_http`, `network_websocket`, `network_server`, `network_quic`, `network_tls` (10) | SSRF-guarded CIDR/IP, DNS, TCP/UDP, **HTTP/1.1 & HTTP/2 (`libcurl` + `nghttp2` + `llhttp`)**, **HTTP/3 & QUIC (`ngtcp2` + `nghttp3`)**, WebSocket, TLS (`AWS-LC`), Native async I/O (`libuv`, closed via `ofsl-network-runtime`), browser Gateway |
| **Database, Storage & Cache** | `database`, `storage`, `cache`, `config` (4) | `database`, `storage`, `cache`, `config` (4) | SQLite3 (`SOCI` + OPFS WASM), dynamic `libmariadb` (LGPL-isolated), KV storage, tenant-isolated cache, layered config |
| **Filesystem & Low-Level I/O** | `filesystem`, `filesystem_acl`, `filesystem_mmap` (3) | `filesystem_io`, `filesystem_meta`, `filesystem_watch`, `filesystem_lock`, `filesystem_glob`, `filesystem_acl`, `filesystem_mmap` (7) | Sandboxed/OPFS sync & async file I/O (with isolated `ofsl_filesystem_opfs.wasm` `-pthread` build), metadata, watcher, file locks, globbing, Windows/POSIX private ACLs, memory-mapped files |
| **System, Hardware & App Platform** | `platform`, `secret_store`, `app_shell`, `hardware`, `device_identity`, `process`, `terminal`, `ipc` (8) | `platform`, `secret_store`, `device_biometrics`, `hardware_keystore`, `app_shell`, `app_lifecycle`, `app_connectivity`, `app_permissions`, `app_deeplink`, `hardware`, `hardware_attestation`, `hardware_peripherals`, `device_identity`, `process`, `terminal`, `ipc` (16) | OS info/signals/power, biometrics & hardware keystore, app lifecycle/connectivity/permissions/deep-link, hardware inventory & attestation, controlled child process, TTY/terminal, local IPC |
| **Data Formats, Text & Compression** | `format`, `intl`, `language`, `regexp`, `uri`, `compression`, `compression_xz_bzip2`, `archive` (8) | `format_csv`, `format_xml`, `format_html`, `format_toml_ini`, `format_cbor`, `format_msgpack`, `intl`, `language`, `regexp`, `uri`, `compression`, `compression_xz_bzip2`, `archive` (13) | Zero-OSS hardened CSV/XML/HTML-sanitizer/TOML/INI/CBOR/MessagePack, Intl, language tools, ECMA RegExp (`QuickJS-ng libregexp`), RFC 3986 URI, `zlib`/`brotli`/`zstd`/`0BSD liblzma`/`bzip2`, TAR/ZIP archives |
| **ID, Logging & Observability** | `id`, `logger`, `observability` (3) | `id_snowflake`, `logger`, `observability` (3) | Distributed Snowflake IDs, structured logger, W3C TraceContext, metrics & path-redacted stacktraces |
| **Contract Verification Unit** | *(internal test profile)* | `composite` (1) | Multi-unit value-passing and schema projection self-test unit |

---

## Tri-Platform Artifacts, Pure SDK Slots & API Catalog v2

OFSL enforces strict output purity (`check:sdk-purity`, `check:no-python-scripts`, `check:package-ts-standard`) and zero-CRT/STL native coupling (`RFC-0064`):

- **Web / WASM (61 Packages)**: Pure TypeScript source (`ts/`), pure JavaScript runtime (`js/`), target-specific type definitions (`types/default/` and `types/web/`), 84 isolated `.wasm` binaries (`wasm/`, keeping `ofsl_filesystem.wasm` non-pthread and isolating OPFS `-pthread` in `ofsl_filesystem_opfs.wasm`), plus machine-readable API Catalog v2 (`docs/api/base.api.json` + `<= 32 KiB` `fragments/part-*.api.json`).
- **Native Windows & Linux x64 (59 Packages = 58 Functional + `ofsl-network-runtime`)**: Pure C ABI `1.0.0` shared/import libraries (`0` `*_cpp_sdk_static.{lib,a}` static wrappers), 100% Header-Only zero-STL `noexcept` C++20 headers (`ofsn_cpp_sdk_base.hpp`, `ofsn_cpp_json.hpp`, and owner `.hpp` headers across 1,748 self-contained headers), CMake packages (`OFSL::<unit>` directly targeting pure C ABI), and API Catalog v2 (`docs/api/base.api.json` + `<= 32 KiB` `fragments/*.api.json` with inline `cSymbol`, prototypes, marshaling, permissions, resources, and error codes).

<p align="center">
  <img src="docs/assets/screenshots/05-tri-platform-packages-purity.png" alt="OFSL Tri-Platform Release Artifacts and Pure SDK Slots" width="100%" />
</p>

---

## Platform & Target Support Matrix

OFSL distinguishes strictly between targets verified on real hosts (`v3.0.0` local formal delivery slots with `stage: release`, `status: local-component-delivery`, while `RG-Public` public release remains `pending` and historical `2.25.1` frozen slots remain read-only intact) and targets whose architecture/contracts are declared and awaiting real hardware verification:

| Target Platform / Lane | Output Target ID | `v3.0.0` Verification Status | Verified Evidence & Scope |
|---|---|---|---|
| **Windows x64 (Native)** | `windows-x64` | **Verified (`v3.0.0`, Local Formal Delivery)** | 41 profiles / 59 native packages; `v3NativeNoExceptionSmoke.test.mjs` **4/4 PASS** (0 static wrapper libs, 1,748 headers with 0 forbidden symbols & 0 dangling includes, 58 API v2 / 2,506 symbols, 7/7 network closures, 59/59 C11, 58/58 C++20 `/EHs-c-`, 4/4 Win CRT `/MT`/`/MD`/`/MTd`/`/MDd`) |
| **Linux x64 (Native)** | `linux-x64` | **Verified (`v3.0.0`, Local Formal Delivery)** | 41 profiles / 59 native packages / 2,708 files; Unified CMake single-tree 4 configures; `verify-v3-native-packages.mjs --platform linux` **3 gates 0 errors** (59/59 GCC C11, 58/58 `g++ -std=c++20 -fno-exceptions`, 1,748 headers, 58 API v2 / 2,506 symbols, 7/7 network closures) |
| **Web / WASM** | `web` | **Verified (`v3.0.0`, Local Formal Delivery)** | 41 profiles / 61 packages; Unified CMake single-tree build sped up to **17m40s (~6x)**; `check:sdk-purity` **60/60 PASS**, **84/84 `.wasm`** pass `WebAssembly.validate` (including isolated OPFS `-pthread` variant `ofsl_filesystem_opfs.wasm`), **59/59** Web API v2 (**2,759 symbols**, **89/89** async `operationSymbols`) |
| **macOS** | `macos-arm64` / `macos-x64` | **`pending` (Real Host Pending)** | Target support matrix & contract metadata declared; awaiting real macOS host acceptance |
| **Linux ARM64** | `linux-arm64` | **`pending` (Real Host Pending)** | Target support matrix & contract metadata declared; awaiting real ARM64 host acceptance |
| **Android** | `android-arm64` | **`pending` (Real Device Pending)** | Target support matrix & contract metadata declared; awaiting real Android acceptance |
| **iOS** | `ios-arm64` | **`pending` (Real Device Pending)** | Target support matrix & contract metadata declared; awaiting real iOS acceptance |

> **Web Capability Honesty (No Silent Degradation)**: Capabilities physically unavailable in browsers (e.g., native process spawning, raw sockets, OS ACLs) are surfaced as explicit `tsc` compile-time diagnostics via `./types/web/*.d.ts` and fail-closed at runtime with `-5` (`UNSUPPORTED`), without weakening Native APIs.

---

## Quick Start (Standalone)

Clone and run directly on your own machine—no internal ecosystem workspace, private registry, or proprietary CLI is required.

### Prerequisites

- **Required (Contracts, Compiler, Generator & Tooling CI)**:
  - [Node.js](https://nodejs.org/) `>= 22` (includes `npm >= 10`)
- **Optional (Native C++20 Builds & Matrix Tests)**:
  - CMake `>= 3.24`, Ninja, and a C++20 compiler (Windows MSVC 2022 / Linux GCC 13+ / Clang; supports `/EHs-c-` & `-fno-exceptions`)
- **Optional (WebAssembly Builds & Browser Parity Tests)**:
  - Emscripten SDK (`emcc` / `em++`)

### 1. Install & Verify Contract / Tooling Pipeline

```bash
git clone https://github.com/openfsn/OpenFSN-OFSL.git
cd OpenFSN-OFSL

# Install workspace dev dependencies
npm install

# Build internal TypeScript workspace packages (packages/*)
npm run build:packages

# Validate all JSON Schemas, registries, IR, and IDL
npm run validate:schema

# Verify deterministic DSL compilation and code generation (fresh checkout emits once first)
npm run check:compiler
npm run emit:generator
npm run check:generator

# Run executable contract test suite
npm run test

# Run full tooling CI (metadata, DAG, template contracts, SDK purity, no-Python gate)
npm run ci:tooling
```

### 2. Build & Verify `v3.0.0` Native or Web/WASM Profiles

```bash
# Build Web (WASM + pure TS/JS SDK) for selected profiles
npm run build:profiles -- --profile ofstd --profile crypto --output-target web

# Build Linux x64 Native libraries & Header-Only C++20 SDK
npm run build:profiles -- --profile ofstd --profile filesystem --output-target linux-x64

# Build Windows x64 Native libraries & Header-Only C++20 SDK (PowerShell + npm 10 uses '--')
npm run build:profiles '--' --profile ofstd --profile filesystem --output-target windows-x64

# Pack a single module into the default development slot (dist/<target>/dev-3.0.0/)
npm run pack:sdk -- --module filesystem --output-target web

# Verify v3.0.0 native deliverables (0 static wrappers, C11, C++20 -fno-exceptions / /EHs-c-, API v2, Win 4-CRT matrix)
node scripts/quality/verify-v3-native-packages.mjs
node --test tests/release/v3NativeNoExceptionSmoke.test.mjs
```

> **Native Consumer CMake Integration**: Pass `-DOFSL_LINKAGE=shared` and link `OFSL::<unit>` directly—zero `*_cpp_sdk_static` wrappers needed. Consumers compile cleanly with `/std:c++20 /EHs-c-` (any Windows `/MT`/`/MD`/`/MTd`/`/MDd` CRT) or `-std=c++20 -fno-exceptions` (Linux GCC/Clang). See [`0002-ofsc-v3-c-abi-consumer-guide.md`](docs/_tooling/universal/0002-ofsc-v3-c-abi-consumer-guide.md).

### Useful Quality & Architecture Gates

| Command | Purpose |
|---|---|
| `npm run check:package-metadata` | Validates `openfsn.package.json`, `package.json` sync, version sync & ecosystem delivery tests |
| `npm run check:sdk-target-registry` | Verifies SDK target registry, templates & adapter completeness |
| `npm run check:module-dependency-dag` | Enforces acyclic module dependency graph and layer boundaries |
| `npm run check:security-limits` / `check:security-matrix` | Verifies SSOT security bounds and threat-model coverage |
| `npm run check:sdk-purity` | Ensures `ts/`, `js/`, and `types/{default,web}/` slots remain strictly unmixed |
| `npm run check:no-python-scripts` | Verifies zero OFSL-authored Python scripts in first-party tooling |
| `node scripts/quality/verify-v3-native-packages.mjs` | Runs v3.0.0 59-package zero-STL, zero-exception, C11, API v2 & Win 4-CRT verification (`--platform win32\|linux`) |

---

## Zero-Trust Security & Automated Gates

OFSL enforces defense-in-depth across contract design, memory boundaries, input parsing, and CI verification:

- **Explicit Capability Declarations (P14) & Physical `binaryUnit` Scoping**: Sensitive methods must declare `attributes.requires` in `.ofsl.ts`; runtime calls require a host-bound `ofsn_context_t` verified per operation without trusting OS UID, PID, or self-reported identities, scoped strictly per physical `binaryUnit` / DLL (`RFC-0055`).
- **Exception Dual Boundary (`RFC-0064`)**: Public C ABI `1.0.0` and the Header-Only C++20 SDK never throw exceptions (`noexcept`); internal exceptions inside `cpp/core/`, `cpp/pal/`, Native Core (`/EHsc`), and Emscripten WASM (`-fexceptions -sDISABLE_EXCEPTION_CATCHING=0`) are 100% caught and translated to `ofsn_status_t` at the C API glue boundary.
- **Hardened Parsers & Security Limits**: Bounded recursion depth, node/byte budgets, checked overflow arithmetic, SSRF private/loopback/metadata IP blocking (`169.254.169.254`, `fd00:ec2::254`), and RAII secret zeroization (`secure_zero`).
- **Allocator Isolation (P6)**: Distinguishing product `3.0.0` from C ABI `1.0.0`, `ofsn_alloc.h` provides both `ofsn_alloc`/`ofsn_free` and the v2 allocator quartet (`ofsn_malloc`/`ofsn_calloc`/`ofsn_realloc`/`ofsn_free`) from the same source; v3.0.0 Header-Only C++ SDK and WASM Runtime uniformly use `ofsn_alloc`/`ofsn_free`, never mixing host `malloc`, WASM `_malloc`, or C++ `new/delete`.
- **Zero Exposed Third-Party Handles**: Underlying C/C++ library handles, legacy weak ciphers, and unsafe toggles remain private inside `cpp/core/` and `cpp/pal/`.

<p align="center">
  <img src="docs/assets/screenshots/06-security-architecture-gates.png" alt="OFSL Zero-Trust Security Model and Automated CI Gate Results" width="100%" />
</p>

See [`SECURITY.md`](SECURITY.md) for responsible disclosure (`ofsl@openfsn.org`) and [`docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md`](docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md) for full baseline limits.

---

## License Boundaries & Third-Party Compliance

- **Primary License**: **Apache License 2.0** ([`LICENSE`](LICENSE)), including explicit patent grant and patent retaliation termination (Section 3).
- **Attribution Notice**: Upstream Apache-2.0 `NOTICE` attributions (AWS-LC, s2n-bignum, Lexbor, CCTZ) and compliance boundaries are consolidated in **[`NOTICE`](NOTICE)**.
- **Full Third-Party Inventory**: All **21 production vendored components** (version, commit/tag, SPDX identifier, and license text) are documented in **[`THIRD_PARTY_NOTICES`](THIRD_PARTY_NOTICES)**.

### Key Third-Party License Boundaries

1. **MariaDB Connector/C (`third_party/mariadb-connector-c`, `LGPL-2.1-or-later`)**: Integrated strictly as an independent **dynamically linked** shared library (`libmariadb`) for trusted Native builds only—never statically linked into OFSL Core or SDK binaries. Users retain full LGPL rights to inspect, modify, and replace `libmariadb`, with unmodified upstream source vendored in-tree.
2. **XZ Utils (`third_party/xz`, `0BSD` subset)**: The unmodified upstream source tree is retained for auditability, but [`cmake/ofsl-lzma.cmake`](cmake/ofsl-lzma.cmake) compiles and links **exclusively the `0BSD`-licensed `liblzma` library subset**, excluding all upstream GPL/LGPL CLI binaries and scripts.
3. **Jitter Entropy RNG inside AWS-LC**: Explicitly distributed under its dual-license **3-Clause BSD** election (NOT GPL-2.0), matching `third_party/aws-lc/LICENSE`.
4. **Standalone Test Server**: `third_party/mariadb-server/` (if provisioned locally for integration tests) is `.gitignore`d, runs strictly as an external process over local TCP, and is never linked into OFSL libraries or packages.

---

## Developer FAQ & Use Cases

<details>
<summary><strong>1. How is OFSL different from compiling Boost or Node.js modules to WebAssembly?</strong></summary>

Boost targets C++ only and has no TypeScript/WASM contract layer or browser capability model; Node.js modules assume POSIX/V8 APIs that break or diverge in browsers. OFSL starts from a single `.ofsl.ts` contract, implements semantics once in C++20 Core, and generates pure C ABI `1.0.0`, a 100% Header-Only zero-STL `noexcept` C++20 SDK, and isolated multi-WASM TypeScript SDKs that pass identical cross-platform test vectors.
</details>

<details>
<summary><strong>2. Why did OFSL v3.0.0 move to a 100% Header-Only, zero-STL, zero-exception C++20 SDK?</strong></summary>

Static C++ wrapper libraries (`*_cpp_sdk_static`) and STL/exception signatures coupled consumers to specific Windows `/MT`/`/MD`/`/MTd`/`/MDd` CRTs and compiler STL ABIs. By delivering a 100% Header-Only C++20 SDK (`ofsn_cpp_sdk_base.hpp` + `ofsn_cpp_json.hpp`, full `noexcept`, `Result<T>`/`Status`) directly over pure C ABI `1.0.0` shared/import libraries (`RFC-0064`), any C++20 consumer—including MSVC `/EHs-c-` across all 4 CRT quadrants and GCC/Clang `-fno-exceptions`—links cleanly without ABI mismatches while keeping C ABI `1.0.0` and Web TS/WASM 100% compatible.
</details>

<details>
<summary><strong>3. Do I have to ship all 81 units if I only need cryptography or binary codecs?</strong></summary>

No. OFSL enforces **`binaryUnit` multi-WASM isolation (`RFC-0055` / H3)** and granular profile packaging. The 81 contract units map across 38 declared `binaryUnit` isolation boundaries (plus standalone unit binaries; 84 `.wasm` delivered on Web), so you can consume `@openfsn/ofsl-crypto`, `@openfsn/ofsl-crypto-pqc`, `@openfsn/ofsl-binary`, or any of the 41 active profiles independently.
</details>

<details>
<summary><strong>4. Does OFSL support NIST Post-Quantum Cryptography (ML-KEM / ML-DSA / SLH-DSA) in both Native C++ and WebAssembly?</strong></summary>

Yes. `@openfsn/ofsl-crypto-pqc` wraps Botan 3.7.1's FIPS 203 (`ML-KEM-512/768/1024`), FIPS 204 (`ML-DSA`), and FIPS 205 (`SLH-DSA`) through the single C++20 Core, providing identical APIs and verified parity across Windows x64, Linux x64, and Browser/Node WebAssembly.
</details>

<details>
<summary><strong>5. How does OFSL handle browser-impossible capabilities like child processes or raw TCP sockets?</strong></summary>

OFSL never silently stubs or downgrades Native-only features. Web type definitions (`types/web/*.d.ts`) trigger explicit TypeScript compile-time errors when targeting browsers, and the WASM runtime enforces a fail-closed `-5` (`UNSUPPORTED`) status code. For browser networking and database storage, OFSL provides a managed WebSocket/HTTP Gateway (`packages/ofsl-network-gateway/`) and OPFS-backed SQLite/Filesystem support (with OPFS `-pthread` isolated in `ofsl_filesystem_opfs.wasm`).
</details>

<details>
<summary><strong>6. Can I use OFSL safely in commercial closed-source products under Apache-2.0?</strong></summary>

Yes. OFSL itself is Apache-2.0, and 20 of its 21 production vendored C/C++ libraries use permissive licenses (Apache-2.0, MIT, BSD-2/3-Clause, 0BSD, ISC, Zlib, BSL-1.0, curl, public domain/blessing). The sole LGPL component (`mariadb-connector-c`, `LGPL-2.1-or-later`) is optional and strictly isolated as a dynamically linked shared library (`libmariadb`) so standard LGPL dynamic-linking compliance is preserved out of the box.
</details>

<details>
<summary><strong>7. How do I contribute a new method or fix a bug?</strong></summary>

Never edit generated files under `ofsl/ir/`, `ofsl/idl/`, `cpp/c_api/`, or `dist/`. Edit the authoritative contract under `ofsl/dsl/modules/<unit>/<unit>.ofsl.ts`, run `npm run emit:compiler && npm run emit:generator`, implement the logic in `cpp/core/<unit>/`, and add dual-track Native + WASM parity vectors. See [`CONTRIBUTING.md`](CONTRIBUTING.md) for full guidelines.
</details>

---

## Repository Structure & Documentation

```text
OpenFSN-OFSL/
├── ofsl/                # Authoritative contracts: DSL (.ofsl.ts), JSON Schemas, Registries, IR & IDL
├── cpp/                 # Single C++20 semantic core: core/, pal/ (platform adapters), runtime/, c_api/
├── generator/           # Deterministic TypeScript + EJS code generator & template contracts
├── cmake/               # Cross-platform Native / WASM CMake modules & Layer-0 third-party targets
├── packages/            # First-party TS packages (ofsl-runtime, package-config@2.0.0, dsl-compiler, generator, etc.)
├── scripts/             # Compiler, generator, packaging, CI, quality gates & release scripts
├── tests/               # Executable contract tests, v3 zero-exception smoke, Native/WASM parity & fuzz suites
├── examples/            # Standalone consumer examples (ofstd-v2, network-v2, platform-v2, etc.)
├── third_party/         # Read-only vendored upstream C/C++ sources (21 production libraries)
├── docs/                # Architecture specs (SPEC/META), RFCs, development plans & visual assets
├── openfsn.package.json # Product metadata, version (3.0.0), directory layout & 41 activeProfiles
├── LICENSE / NOTICE / THIRD_PARTY_NOTICES
├── SECURITY.md / CONTRIBUTING.md / CODE_OF_CONDUCT.md
└── llms.txt             # Machine-readable project summary for AI coding assistants & search engines
```

### Key Documentation Entry Points

- **Architecture Truth**: [`docs/architecture/OFSL-Architecture.md`](docs/architecture/OFSL-Architecture.md) · [`docs/architecture/OFSL-Core.md`](docs/architecture/OFSL-Core.md)
- **v3.0.0 Decisions & Plans**: [`RFC-0064`](docs/rfc/RFC-0064-v3-header-only-zero-stl-cpp-sdk-and-api-v2.md) · [`RFC-0055`](docs/rfc/RFC-0055-binary-unit-model-and-h3-p9-boundary-revision.md) · [`Plan0052`](docs/_tooling/plan/0052-v3-header-only-cpp-sdk-api-v2-and-native-closure-plan.md)
- **DSL / IDL / Compiler / C ABI Specs**: [`SPEC-DSL.md`](docs/architecture/SPEC-DSL.md) · [`SPEC-IDL-IR.md`](docs/architecture/SPEC-IDL-IR.md) · [`SPEC-Compiler.md`](docs/architecture/SPEC-Compiler.md) · [`SPEC-CAPI.md`](docs/architecture/SPEC-CAPI.md)
- **SDK & Runtime / PAL Specs**: [`SPEC-SDK.md`](docs/architecture/SPEC-SDK.md) · [`SPEC-Runtime-PAL.md`](docs/architecture/SPEC-Runtime-PAL.md)
- **Security Hardening Baseline**: [`0003-ofsl-security-hardening-and-limits-baseline.md`](docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md)
- **v3.0.0 Consumer Guide & Development Index**: [`0002-ofsc-v3-c-abi-consumer-guide.md`](docs/_tooling/universal/0002-ofsc-v3-c-abi-consumer-guide.md) · [`docs/development/README.md`](docs/development/README.md)
- **Community & Governance**: [`CONTRIBUTING.md`](CONTRIBUTING.md) · [`SECURITY.md`](SECURITY.md) · [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)
