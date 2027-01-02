<div align="center">

**English** | [简体中文](README.zh-CN.md)

# OpenFSN Standard Library (OFSL)

**Write Once, Run Everywhere — One TypeScript DSL contract (`.ofsl.ts`) lowers deterministically into a stable C11 ABI (`1.0.0`), a 100% Header-Only zero-STL `noexcept` C++20 SDK, and a pure Browser/Node TypeScript/WASM SDK backed by a single C++20 Core—100% standalone-first with built-in post-quantum crypto, HTTP/2/3/QUIC, SQLite/OPFS, and zero-trust capabilities.**

[![Version](https://img.shields.io/badge/version-v3.0.0-0A7EA4?style=flat-square)](openfsn.package.json)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square)](LICENSE)
[![C11 ABI](https://img.shields.io/badge/C11%20ABI-1.0.0-0284C7?style=flat-square)](docs/architecture/SPEC-CAPI.md)
[![C++20 SDK](https://img.shields.io/badge/C%2B%2B20-Header--Only%20Zero--STL%20noexcept-7C3AED?style=flat-square)](#32-c20-native-sdk-100-header-only--zero-stl--noexcept)
[![TS/WASM](https://img.shields.io/badge/TS%2FWASM-Pure%203--Slot%20%2B%2084%20WASM-F59E0B?style=flat-square)](#platform--target-support-matrix)
[![Scale](https://img.shields.io/badge/scale-41%20Profiles%20%7C%2081%20Units%20%7C%20954%20APIs-10B981?style=flat-square)](ofsl/registry/modules.json)
[![Security](https://img.shields.io/badge/security-Zero--Trust%20Capability-EF4444?style=flat-square)](#zero-trust-security--license-boundaries)

[What You Can Build](#what-you-can-build-with-ofsl) · [60s Quick Start](#60-second-local-quick-start) · [3 Ways to Consume](#three-ways-to-consume-ofsl) · [OpenFSN Ecosystem](#openfsn-ecosystem--standalone-first) · [41 Profiles & 81 Units](#41-active-profiles--81-contract-units) · [FAQ](#developer--ai-faq) · [`llms.txt`](llms.txt)

</div>

---

## What You Can Build with OFSL

Stop stitching together incompatible C++ libraries, Node.js-only built-ins, browser polyfills, and divergent npm packages. **OFSL v3.0.0** gives you **41 active profiles / 81 contract units / 954 public service APIs** (+ 5 `foundation` global portable symbols) with **byte-for-byte parity** across Browser WASM, Node.js, C++20 Native, and C11 ABI:

| Use-Case Scenario | Exact OFSL Packages | Core Engine | Ready-to-Use Capabilities |
|---|---|---|---|
| **Modern & Post-Quantum Cryptography** | `@openfsn/ofsl-crypto`, `ofsl-crypto-pqc`, `ofsl-crypto-gm`, `ofsl-crypto-x509` | Botan 3.7.1 + AWS-LC | SHA-2/3, BLAKE2b, Argon2id, HKDF, AES-GCM, ChaCha20-Poly1305/SIV, Ed25519/X25519/ECDSA/RSA, JWS/JWE/JWT, TOTP, SM2/SM3/SM4, **NIST FIPS 203 ML-KEM / FIPS 204 ML-DSA / FIPS 205 SLH-DSA**, X.509 |
| **HTTP/2/3, QUIC & WebSocket Networking** | `@openfsn/ofsl-network`, `ofsl-network-http`, `ofsl-network-quic`, `ofsl-network-websocket`, `ofsl-network-server`, `ofsl-network-tls` | libcurl + nghttp2 + nghttp3 + ngtcp2 + llhttp + AWS-LC + libuv | HTTP/1.1 & HTTP/2, HTTP/3 & QUIC, WebSocket, TCP/UDP, DNS, SSRF-guarded CIDR/IP, controlled browser Gateway |
| **SQLite/OPFS & Sandboxed Filesystem** | `@openfsn/ofsl-database`, `ofsl-filesystem`, `ofsl-filesystem-acl`, `ofsl-filesystem-mmap`, `ofsl-storage`, `ofsl-cache` | SOCI + SQLite3 + dynamic `libmariadb` + OPFS `-pthread` | SQLite3 + browser OPFS (`ofsl_filesystem_opfs.wasm`), sync/async sandboxed I/O, directory watch, file locks, globbing, Windows/POSIX ACLs, mmap, tenant-isolated cache |
| **Zero-OSS Hardened Parsers & Compression** | `@openfsn/ofsl-format`, `ofsl-json`, `ofsl-regexp`, `ofsl-uri`, `ofsl-compression`, `ofsl-compression-xz-bzip2`, `ofsl-archive` | QuickJS-ng `libregexp` + `zlib`/`brotli`/`zstd`/`0BSD liblzma`/`bzip2` | Bounded CSV/XML/HTML-sanitizer/TOML/INI/CBOR/MessagePack/JSON, ECMA RegExp, RFC 3986 URI, TAR/ZIP archives |
| **Deterministic Stdlib, Time & Observability** | `@openfsn/ofstd`, `ofsl-intl`, `ofsl-language`, `ofsl-id`, `ofsl-logger`, `ofsl-observability` | `musl-libm` + `lexbor` + `cctz` + `iana-tzdata` + `libunicode` | Deterministic math, WHATWG `TextCodec`, IANA TZ/civil calendar, Unicode, Snowflake IDs, W3C TraceContext, path-redacted stacktraces |
| **System, Hardware, Process & IPC** | `@openfsn/ofsl-platform`, `ofsl-secret-store`, `ofsl-hardware`, `ofsl-app-shell`, `ofsl-device-identity`, `ofsl-process`, `ofsl-terminal`, `ofsl-ipc`, `ofsl-config` | Native PAL + Web capability diagnostics | OS info/power, biometrics & hardware keystore, device attestation, controlled child processes, TTY, local IPC, layered config |

---

## 60-Second Local Quick Start

### Path A: Zero C++ Toolchain (60s Contract, Schema & Executable Test Verification)

Requires only [Node.js](https://nodejs.org/) `>= 22` (`npm >= 10`):

```bash
git clone https://github.com/openfsn/OpenFSN-OFSL.git
cd OpenFSN-OFSL
npm install && npm run build:packages
npm run validate:schema && npm run check:compiler && npm run test
```

Observed output from a clean checkout:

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

Run `npm run check:generator` (after `npm run emit:generator` on a fresh checkout) and `npm run ci:tooling` for full metadata, DAG, SDK purity, template contract, and zero-Python verification without a C++ or Emscripten toolchain.

### Path B: Build & Run WASM, Browser, Native C++20 & HTTP/2 E2E Demos

```bash
# Build & test Cryptography WASM module in Node.js
npm run build:wasm && npm run test:crypto-wasm

# Run Browser Cryptography WASM smoke test page (tests/crypto/browser/wasm-smoke.html)
npm run test:crypto-wasm-browser

# Build & test Cryptography C++20 Native Core
npm run build:native && npm run test:crypto-native

# Run HTTP/1.1 & HTTP/2 client/server E2E test suite
npm run test:network-http2-e2e

# Build arbitrary active profiles (PowerShell + npm 10 uses '--')
npm run build:profiles -- --profile ofstd --profile crypto --output-target web
npm run build:profiles -- --profile ofstd --profile filesystem --output-target linux-x64
npm run build:profiles '--' --profile ofstd --profile filesystem --output-target windows-x64

# Verify all 59 v3.0.0 Native packages (0 static wrappers, C11, C++20 -fno-exceptions / /EHs-c-, API v2, Win 4-CRT)
node scripts/quality/verify-v3-native-packages.mjs --version 3.0.0
node --test tests/release/v3NativeNoExceptionSmoke.test.mjs
```

### Runnable Demos & Browser Test Pages in This Repository

| Demo / Test Page | Description |
|---|---|
| [`examples/network-v2/chat/`](examples/network-v2/chat/) | Full-stack Network Demo: Native C++ HTTP/WebSocket Server + Native C++ Client + browser live chat [`examples/network-v2/chat/web/index.html`](examples/network-v2/chat/web/index.html) |
| [`tests/crypto/browser/wasm-smoke.html`](tests/crypto/browser/wasm-smoke.html) | Interactive browser Cryptography WASM smoke test page |
| [`tests/config/browser/wasm-typed-sdk.html`](tests/config/browser/wasm-typed-sdk.html) & [`tests/uri/browser/wasm-typed-sdk.html`](tests/uri/browser/wasm-typed-sdk.html) | Browser typed SDK verification pages |
| [`examples/quickstart/`](examples/quickstart/) | Minimal copy-paste Node ESM/WASM & C++ Native consumer example |
| [`examples/ofstd-v2/`](examples/ofstd-v2/) | OFSTD 11-unit per-package standalone TypeScript/Web/C++ examples |
| [`examples/platform-v2/`](examples/platform-v2/) | System info, zero-trust permissions & Chromium/Firefox/WebKit browser examples |
| [`examples/id_snowflake-v2/`](examples/id_snowflake-v2/) | Distributed Snowflake ID C++ & TypeScript example |

---

## Three Ways to Consume OFSL

All symbols, headers, types, and signatures below are verified verbatim against `v3.0.0` deliverables (`dist/{windows-x64,web}/3.0.0/openfsn_modules/openfsn/`).

### 3.1 TypeScript / JavaScript SDK (Browser & Node WASM)

Every Web package separates pure TypeScript, pure ESM JavaScript, target-aware `.d.ts`, isolated `.wasm`, and machine-readable API v2 metadata:

```text
@openfsn/ofsl-<pkg>/
├── ts/                    # Pure TypeScript sources (owners/, module entry)
├── js/                    # Pure JavaScript ESM runtime (Assets.js, module entry)
├── types/
│   ├── default/           # Universal / Node.js .d.ts declarations
│   └── web/               # Browser .d.ts (compile-time errors for Native-only APIs)
├── wasm/                  # Isolated .wasm + JS glue (OPFS -pthread isolated in ofsl_filesystem_opfs.wasm)
├── docs/api/
│   ├── base.api.json      # Machine-readable API Catalog v2 (schemaVersion: 2)
│   └── fragments/         # <= 32 KiB sharded symbol/C-ABI/permission metadata
└── package.json           # Conditional exports ("ofsl-web", "browser", "openfsn-src", "default")
```

```ts
// 1. Deterministic Binary Codec (@openfsn/ofsl-binary — zero capability required)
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

// 2. Zero-Trust SHA-256 & Post-Quantum ML-KEM-768
export async function runCryptoDemo(ctx: OfslContext) {
  const digest = await SHA256.digest(ctx, new TextEncoder().encode('hello-ofsl'));
  const keyPair = await MLKEM.generateKeyPair(ctx, 'ML-KEM-768');
  const enc = await MLKEM.encapsulate(ctx, 'ML-KEM-768', keyPair.publicKey);
  const shared = await MLKEM.decapsulate(ctx, 'ML-KEM-768', keyPair.privateKey, enc.ciphertext);
  return { digest, shared }; // shared equals enc.sharedSecret byte-for-byte
}
```

### 3.2 C++20 Native SDK (100% Header-Only · Zero-STL · `noexcept`)

OFSL `v3.0.0` completely abolishes `*_cpp_sdk_static.{lib,a}`, `OFSLError`, and STL containers from all public C++ headers (`ofsn_cpp_sdk_base.hpp` + `ofsn_cpp_json.hpp`). `OFSL::<unit>` links directly to pure C ABI `1.0.0` shared/import libraries—compiling cleanly with `/EHs-c-` (any Windows `/MT`/`/MD`/`/MTd`/`/MDd` CRT) or `-fno-exceptions` (Linux GCC/Clang):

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
// 1. Deterministic Binary Codec (Binary.hpp — zero STL, noexcept)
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
// 2. Zero-Trust SHA-256 & Post-Quantum ML-KEM-768 (RFC-0055 per-DLL context scoping)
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

### 3.3 Pure C11 ABI `1.0.0` & API Catalog v2 (Rust / Go / Zig / C / Compilers / AI Agents)

All 59 native packages expose a stable pure C11 ABI (`1.0.0`), paired with `docs/api/base.api.json` (`schemaVersion: 2`, `@openfsn/package-config@2.0.0`, `<= 32 KiB` `fragments/part-*.api.json`) containing inline `cSymbol`, `prototype`, parameter marshaling, `contextParameterIndex`, `resource` `create`/`destroy` pairs, `error` codes, and `permissions.requires`—letting FFI generators, compilers (such as OFSC), and AI agents bind OFSL without reading C++ source code:

```c
#include "ofsn_abi.h"
#include "ofsn_crypto_primitives.h"

int run_c11_demo(const ofsn_context_t* crypto_ctx) {
  ofsn_version_t ver = 0;
  if (ofsn_version_get(&ver) != OFSN_OK) return 1;

  const uint8_t msg[] = "hello-ofsl";
  uint8_t digest[32];
  uint64_t out_len = 0;
  /* crypto_ctx is created via ofsl_crypto_primitives' ofsn_context_create_from_json */
  const ofsn_status_t st = ofsn_sha256(
      crypto_ctx, msg, sizeof(msg) - 1, digest, sizeof(digest), &out_len);
  return (st == OFSN_OK && out_len == 32U) ? 0 : 2;
}
```

---

## OpenFSN Ecosystem & Standalone-First

- **100% Standalone-First (Zero Ecosystem Lock-In)**: OFSL does **not** require OFSC or OFSUI. Any standalone C++20, C11, Rust/Go/Zig, TypeScript, Browser, or Node.js application can install and use one or more OFSL packages independently.
- **OpenFSN Full-Stack Synergy (`OFSL + OFSC + OFSUI`)**:
  - **OFSL (This Repository)**: Cross-platform language-grade standard library foundation.
  - **OFSC (OpenFSN Compiler)**: Directly consumes OFSL's `docs/api/base.api.json` v2 contracts and pure C ABI `1.0.0` to compile high-level TypeScript business code to Native and Web targets.
  - **OFSUI (OpenFSN UI)**: Cross-platform unified UI layer. Together, **`OFSL + OFSC + OFSUI`** deliver true full-stack "write once, run everywhere" apps across desktop, server, and Web browsers.

### Self-Extensible in 3 Steps

1. **Declare Contract**: Write one restricted TypeScript file under `ofsl/dsl/modules/<unit>/<unit>.ofsl.ts` (methods, value types, `attributes.requires`, `targetSupport`).
2. **Generate Artifacts**: Run `npm run emit:compiler && npm run emit:generator` to emit C11 ABI headers, Header-Only C++20 SDK, pure TS/WASM SDK, and API Catalog v2.
3. **Implement Core Once**: Implement semantics in `cpp/core/<unit>/` (and optional OS/browser PAL in `cpp/pal/`) with dual-track vectors—shipping Native + Web SDKs from one source of truth.

---

## Why Choose OFSL?

| Dimension | Traditional C++ (`Boost` / OpenSSL) | Traditional JS/TS (`Node.js` / npm) | Manual `Emscripten` Porting | **OFSL v3.0.0** |
|---|---|---|---|---|
| **Single Source of Truth** | Headers & docs drift across languages | JS-only; native apps rewrite everything | Hand-written glue & ABI drift | **One `.ofsl.ts` contract** → C11 ABI `1.0.0`, Header-Only C++20 SDK, TS/WASM SDK & API Catalog v2 |
| **Native ↔ Web Parity** | No browser/WASM story | Browser polyfills diverge from Node APIs | Inconsistent wrappers & error codes | **Write Once, Run Everywhere**: 1 C++20 Core across Native + 38 `binaryUnit`s (84 `.wasm`) |
| **ABI, CRT & Exceptions** | STL & exceptions break across `/MT`/`/MD` | N/A | Easy to mix `malloc`/`_malloc`/`new` | **Pure C ABI `1.0.0` (P3)**, 0 static wrappers, Header-Only zero-STL `noexcept` C++20 (`/EHs-c-`, `-fno-exceptions`, all 4 Win CRTs), `ofsn_alloc`/`ofsn_free` P6 isolation |
| **Zero-Trust Permissions** | Ambient OS authority by default | Full process/host access | Ad-hoc JS checks easily bypassed | **Contract `attributes.requires` (P14)** enforced per call via physical-`binaryUnit`-scoped `ofsn_context_t` |
| **Supply Chain & License** | Transitive dependency sprawl | Deep npm dependency trees | Unaudited upstream patches | **21 read-only vendored C/C++ libs**, zero runtime JS deps in core packages, strict Apache-2.0 / LGPL dynamic boundary |

---

## Architecture Pipeline & Key Invariants

```mermaid
flowchart LR
  DSL[".ofsl.ts Contract (H1)"] --> Compiler["DSL Compiler"] --> IR["JSON IR"] --> Verify["VerifyIRPass (H2)"] --> IDL["JSON IDL"]
  IDL --> Gen["Generator (TS + EJS · P2)"]
  Gen --> CAPI["Pure C11 ABI 1.0.0 (ofsn_*.h · P3)"]
  Gen --> CPPSDK["Header-Only C++20 SDK (Zero-STL · noexcept)"]
  Gen --> TSSDK["Pure TS/JS SDK + API v2 (ts/ js/ types/)"]
  Gen --> WasmGlue["Per-binaryUnit WASM Glue (38 binaryUnits · H3)"]
  CAPI --> Core["C++20 Core + PAL (Exception Dual Boundary · H5)"]
  Core --> NativeLib["Pure C ABI Shared/Import Libs (59 Pkgs · 0 static wrappers)"]
  Core --> WasmBin["84 Isolated .wasm Binaries"]
  NativeLib --> CPPSDK
  WasmBin --> TSSDK
  WasmGlue --> TSSDK
```

- **Exception Dual Boundary (`RFC-0064`)**: Public C11 ABI `1.0.0` and Header-Only C++20 SDK are strictly `noexcept`; internal `cpp/core/`, `cpp/pal/`, third-party libs (Botan/SOCI), Native Core (`/EHsc`), and Emscripten WASM (`-fexceptions -sDISABLE_EXCEPTION_CATCHING=0`) retain exceptions internally and catch/translate 100% of them to `ofsn_status_t` at the C API glue boundary.
- **`binaryUnit` Physical Isolation (`RFC-0055` / H3 & P9)**: 81 units map across 38 declared `binaryUnit`s + standalone units; same-`binaryUnit` shares instances/handles, while cross-`binaryUnit` passes values/controlled streams only and isolates `ofsn_context_t*` per physical DLL.
- **P6 Memory Allocator (`ofsn_alloc.h`)**: Distinguishing product `3.0.0` from C ABI `1.0.0`, `ofsn_alloc.h` provides both `ofsn_alloc`/`ofsn_free` and the quartet (`ofsn_malloc`/`calloc`/`realloc`/`free`); v3.0.0 C++ SDK & WASM Runtime uniformly use `ofsn_alloc`/`ofsn_free`, never mixing host `malloc`, `_malloc`, or `new/delete`.

---

## 41 Active Profiles & 81 Contract Units

Registered in [`ofsl/registry/modules.json`](ofsl/registry/modules.json) and [`openfsn.package.json`](openfsn.package.json):

| Domain | Profiles (41) | Contract Units (80 Production + 1 Verification) | Backing Engines |
|---|---|---|---|
| **Core Stdlib (`ofstd`)** | `ofstd` (1) | `foundation`, `numeric`, `math`, `binary`, `memory_buffer`, `text_codec`, `collections`, `time`, `deterministic_random`, `atomic`, `synchronization`, `execution`, `debug`, `text_utils` (14) | `musl-libm`, `lexbor`, `cctz` + `iana-tzdata`, `libunicode` |
| **Collections & Async** | `collections_concurrent`, `json`, `execution_channel`, `execution_timer` (4) | `collections_concurrent`, `json`, `execution_channel`, `execution_timer` (4) | Bounded JSON, concurrent containers, async channels, timers |
| **Crypto & PQC** | `crypto`, `crypto_gm`, `crypto_pqc`, `crypto_x509` (4) | `crypto_primitives`, `crypto_symmetric`, `crypto_asymmetric`, `crypto_stream`, `crypto_otp`, `crypto_jose`, `crypto_gm`, `crypto_pqc`, `crypto_x509` (9) | `Botan 3.7.1` (AES-GCM, ChaCha20, Ed25519, JOSE, SM2/3/4, **ML-KEM/ML-DSA/SLH-DSA**, X.509) |
| **Networking** | `network`, `network_http`, `network_websocket`, `network_server`, `network_quic`, `network_tls` (6) | `network_capability`, `network_dns`, `network_tcp`, `network_udp`, `network_cidr`, `network_http`, `network_websocket`, `network_server`, `network_quic`, `network_tls` (10) | `libcurl`, `nghttp2`, `nghttp3`, `ngtcp2`, `llhttp`, `AWS-LC`, `libuv` (`ofsl-network-runtime`), browser Gateway |
| **Data & Config** | `database`, `storage`, `cache`, `config` (4) | `database`, `storage`, `cache`, `config` (4) | `SOCI` + `SQLite3` (OPFS WASM), dynamic `libmariadb`, KV storage, tenant cache, layered config |
| **Filesystem** | `filesystem`, `filesystem_acl`, `filesystem_mmap` (3) | `filesystem_io`, `filesystem_meta`, `filesystem_watch`, `filesystem_lock`, `filesystem_glob`, `filesystem_acl`, `filesystem_mmap` (7) | Sandboxed/OPFS I/O (`ofsl_filesystem_opfs.wasm`), watch, lock, glob, ACL, mmap |
| **System & Hardware** | `platform`, `secret_store`, `app_shell`, `hardware`, `device_identity`, `process`, `terminal`, `ipc` (8) | `platform`, `secret_store`, `device_biometrics`, `hardware_keystore`, `app_shell`, `app_lifecycle`, `app_connectivity`, `app_permissions`, `app_deeplink`, `hardware`, `hardware_attestation`, `hardware_peripherals`, `device_identity`, `process`, `terminal`, `ipc` (16) | OS info/power, biometrics, keystore, app lifecycle, device attestation, child process, TTY, IPC |
| **Formats & Compression** | `format`, `intl`, `language`, `regexp`, `uri`, `compression`, `compression_xz_bzip2`, `archive` (8) | `format_csv`, `format_xml`, `format_html`, `format_toml_ini`, `format_cbor`, `format_msgpack`, `intl`, `language`, `regexp`, `uri`, `compression`, `compression_xz_bzip2`, `archive` (13) | Hardened parsers, `QuickJS-ng libregexp`, RFC 3986 URI, `zlib`/`brotli`/`zstd`/`0BSD liblzma`/`bzip2`, TAR/ZIP |
| **ID & Observability** | `id`, `logger`, `observability` (3) | `id_snowflake`, `logger`, `observability` (3) | Snowflake IDs, structured logger, W3C TraceContext, metrics & redacted stacktraces |
| **Self-Test** | *(internal)* | `composite` (1) | Multi-unit value-passing & schema verification unit |

---

## Platform & Target Support Matrix

Local formal delivery slots for `v3.0.0` (`stage: release`, `status: local-component-delivery`) are sealed and verified; `RG-Public` public release & extended hostless targets remain `pending`, and historical `2.25.1` frozen slots remain read-only intact:

| Target Platform | Output ID | `v3.0.0` Status | Verified Scope & Metrics |
|---|---|---|---|
| **Windows x64** | `windows-x64` | **Verified (`v3.0.0`, Local Formal Delivery)** | 41 profiles / 59 native packages; `v3NativeNoExceptionSmoke.test.mjs` **4/4 PASS** (0 static wrappers, 1,748 headers 0 forbidden/dangling, 58 API v2 / 2,506 symbols, 7/7 network closures, 59/59 C11, 58/58 C++20 `/EHs-c-`, 4/4 Win CRT `/MT`/`/MD`/`/MTd`/`/MDd`) |
| **Linux x64** | `linux-x64` | **Verified (`v3.0.0`, Local Formal Delivery)** | 41 profiles / 59 native packages / 2,708 files; Unified CMake single-tree 4 configures; `verify-v3-native-packages.mjs --platform linux` **3 gates 0 errors** (59/59 GCC C11, 58/58 `g++ -std=c++20 -fno-exceptions`, 1,748 headers, 58 API v2 / 2,506 symbols, 7/7 network closures) |
| **Web / WASM** | `web` | **Verified (`v3.0.0`, Local Formal Delivery)** | 41 profiles / 61 packages; Unified CMake single-tree **17m40s (~6x speedup)**; `check:sdk-purity` **60/60 PASS**, **84/84 `.wasm`** `WebAssembly.validate` PASS (incl. isolated `ofsl_filesystem_opfs.wasm`), **59/59** Web API v2 (**2,759 symbols**, **89/89** async `operationSymbols`) |
| **macOS / Linux ARM64 / Android / iOS** | `macos-*` / `linux-arm64` / `android-arm64` / `ios-arm64` | **`pending` (Real Host Pending)** | Target support metadata declared; awaiting real host/device acceptance |

> **Web Honesty**: Browser-impossible APIs fail at `tsc` compile time via `./types/web/*.d.ts` and fail closed at runtime (`-5` / `UNSUPPORTED`)—never silently degrading Native capabilities.

---

## Zero-Trust Security & License Boundaries

- **Zero-Trust Security**: Per-call `ofsn_context_t` enforcement of `attributes.requires` (P14), SSRF IP/metadata blocking (`169.254.169.254`, `fd00:ec2::254`), bounded parser depth/byte limits, RAII `secure_zero`, and private third-party handles hidden inside `cpp/{core,pal}/`. Report vulnerabilities per [`SECURITY.md`](SECURITY.md) (`ofsl@openfsn.org`) and see [`0003-ofsl-security-hardening-and-limits-baseline.md`](docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md).
- **Apache-2.0 & Compliance**: Primary license is **[Apache License 2.0](LICENSE)** (with Section 3 patent grant & retaliation termination); attributions in **[`NOTICE`](NOTICE)**; **21 read-only vendored components** cataloged in **[`THIRD_PARTY_NOTICES`](THIRD_PARTY_NOTICES)** (20 permissive + optional **`mariadb-connector-c` (`LGPL-2.1-or-later`)** strictly dynamically linked via `libmariadb`; `third_party/xz` builds only its **`0BSD` `liblzma` subset** via [`cmake/ofsl-lzma.cmake`](cmake/ofsl-lzma.cmake); AWS-LC Jitter Entropy uses **3-Clause BSD**).

---

## Developer & AI FAQ

<details>
<summary><strong>1. How does OFSL differ from Boost, OpenSSL, WebCrypto, or Node.js/npm packages?</strong></summary>

Boost lacks WebAssembly/TS contracts; OpenSSL/WebCrypto differ in APIs, error semantics, and PQC availability; Node.js built-ins break in browsers. OFSL compiles one `.ofsl.ts` contract to a single C++20 Core delivering identical C11 ABI, Header-Only C++20, and multi-WASM TS SDKs across desktop, server, and browser.
</details>

<details>
<summary><strong>2. How does v3.0.0 eliminate C++ exception, STL ABI, and Windows CRT conflicts?</strong></summary>

`RFC-0064` abolished all `*_cpp_sdk_static.{lib,a}` wrapper archives, `OFSLError`, and STL types in public C++ headers. The 100% Header-Only C++20 SDK (`ofsn_cpp_sdk_base.hpp` + `ofsn_cpp_json.hpp`) is strictly `noexcept` and links directly to pure C11 ABI `1.0.0` DLLs/SOs, compiling cleanly under MSVC `/EHs-c-` across all 4 CRT quadrants (`/MT`/`/MD`/`/MTd`/`/MDd`) and GCC/Clang `-fno-exceptions`.
</details>

<details>
<summary><strong>3. Can I consume only one module instead of all 81 units?</strong></summary>

Yes. Under `RFC-0055` (`binaryUnit` isolation across 38 declared `binaryUnit`s / 84 `.wasm` binaries), you can build or import only `@openfsn/ofsl-binary`, `@openfsn/ofsl-crypto-pqc`, or any single profile independently.
</details>

<details>
<summary><strong>4. Does OFSL support NIST Post-Quantum Cryptography in both Native C++ and WASM?</strong></summary>

Yes. `@openfsn/ofsl-crypto-pqc` wraps Botan 3.7.1's FIPS 203 (`ML-KEM-512/768/1024`), FIPS 204 (`ML-DSA`), and FIPS 205 (`SLH-DSA`) through one C++20 Core with verified Native/WASM parity.
</details>

<details>
<summary><strong>5. How does OFSL handle browsers without native sockets, processes, or raw filesystems?</strong></summary>

Web types (`types/web/*.d.ts`) catch unsupported calls at `tsc` compile time and fail closed (`-5`) at runtime. Browser persistence uses OPFS (with `-pthread` isolated in `ofsl_filesystem_opfs.wasm`), and browser networking uses the managed Gateway (`packages/ofsl-network-gateway/`).
</details>

<details>
<summary><strong>6. How do Rust, Go, Zig, compilers, or AI Agents integrate with OFSL?</strong></summary>

Use the pure C11 ABI `1.0.0` (`include/ofsn_*.h`) together with each package's machine-readable `docs/api/base.api.json` (`schemaVersion: 2`) and `fragments/*.api.json`, which inline exact `cSymbol`s, prototypes, marshaling, `contextParameterIndex`, resource `create`/`destroy` pairs, error codes, and `requires` permissions. AI coding agents can start directly from [`llms.txt`](llms.txt).
</details>

<details>
<summary><strong>7. Can commercial closed-source products use OFSL?</strong></summary>

Yes. OFSL is Apache-2.0, 20 of 21 vendored libs are permissive, and optional `mariadb-connector-c` (`LGPL-2.1-or-later`) is strictly dynamically linked (`libmariadb`).
</details>

<details>
<summary><strong>8. Do I need OFSC or OFSUI to use OFSL?</strong></summary>

No. OFSL is 100% standalone-first. OFSC and OFSUI are optional OpenFSN ecosystem layers that pair with OFSL for full-stack TypeScript compilation and UI.
</details>

---

## Repository Structure & Key Documentation

```text
OpenFSN-OFSL/
├── ofsl/                # Contracts: .ofsl.ts DSL, JSON Schemas, Registries, IR & IDL
├── cpp/                 # Single C++20 Core: core/, pal/, runtime/, generated c_api/
├── generator/           # Deterministic TypeScript + EJS generator & template contracts
├── cmake/               # Native / WASM CMake modules & Layer-0 third-party targets
├── packages/            # TS packages (ofsl-runtime, package-config@2.0.0, dsl-compiler, generator, etc.)
├── scripts/             # Compiler, generator, packaging, CI, quality gates & release scripts
├── tests/               # Contract tests, v3 zero-exception smoke, Native/WASM parity & browser tests
├── examples/            # Standalone demos (network-v2/chat, quickstart, ofstd-v2, platform-v2, id_snowflake-v2)
├── third_party/         # Read-only vendored C/C++ sources (21 production libraries)
├── docs/                # Architecture specs, RFCs, plans & v3.0.0 consumer guide
├── openfsn.package.json # Authoritative version (3.0.0), slots & 41 activeProfiles
├── LICENSE / NOTICE / THIRD_PARTY_NOTICES / SECURITY.md / CONTRIBUTING.md / CODE_OF_CONDUCT.md
└── llms.txt             # Machine-readable index for AI coding assistants & search engines
```

- **Architecture & Specs**: [`OFSL-Architecture.md`](docs/architecture/OFSL-Architecture.md) · [`OFSL-Core.md`](docs/architecture/OFSL-Core.md) · [`SPEC-DSL.md`](docs/architecture/SPEC-DSL.md) · [`SPEC-IDL-IR.md`](docs/architecture/SPEC-IDL-IR.md) · [`SPEC-Compiler.md`](docs/architecture/SPEC-Compiler.md) · [`SPEC-CAPI.md`](docs/architecture/SPEC-CAPI.md) · [`SPEC-SDK.md`](docs/architecture/SPEC-SDK.md) · [`SPEC-Runtime-PAL.md`](docs/architecture/SPEC-Runtime-PAL.md)
- **v3.0.0 Decisions & Guides**: [`RFC-0064`](docs/rfc/RFC-0064-v3-header-only-zero-stl-cpp-sdk-and-api-v2.md) · [`RFC-0055`](docs/rfc/RFC-0055-binary-unit-model-and-h3-p9-boundary-revision.md) · [`Plan0052`](docs/_tooling/plan/0052-v3-header-only-cpp-sdk-api-v2-and-native-closure-plan.md) · [`0002-ofsc-v3-c-abi-consumer-guide.md`](docs/_tooling/universal/0002-ofsc-v3-c-abi-consumer-guide.md) · [`docs/development/README.md`](docs/development/README.md)
- **Security & Community**: [`0003-ofsl-security-hardening-and-limits-baseline.md`](docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md) · [`CONTRIBUTING.md`](CONTRIBUTING.md) · [`SECURITY.md`](SECURITY.md) · [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)
