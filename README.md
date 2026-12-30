<div align="center">

**English** | [简体中文](README.zh-CN.md)

<img src="docs/assets/screenshots/01-hero-banner.png" alt="OpenFSN Standard Library (OFSL) — Cross-Platform C++20 & WebAssembly Standard Library" width="100%" />

# OpenFSN Standard Library (OFSL)

**One TypeScript Contract. One C++20 Core. Deterministic Native C++ & WebAssembly/TypeScript SDKs.**

[![Version](https://img.shields.io/badge/version-v2.25.1-0A7EA4?style=flat-square)](openfsn.package.json)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square)](LICENSE)
[![Contract Units](https://img.shields.io/badge/contract%20units-81-6366F1?style=flat-square)](ofsl/registry/modules.json)
[![Active Profiles](https://img.shields.io/badge/active%20profiles-41-8B5CF6?style=flat-square)](openfsn.package.json)
[![Public APIs](https://img.shields.io/badge/public%20APIs-954-10B981?style=flat-square)](ofsl/registry/modules.json)
[![Targets](https://img.shields.io/badge/targets-C%2B%2B20%20Native%20%7C%20TS%2FWASM-F59E0B?style=flat-square)](#platform--target-support-matrix)
[![Security](https://img.shields.io/badge/security-Zero--Trust%20Capability-EF4444?style=flat-square)](#zero-trust-security--automated-gates)

[Architecture](#architecture-pipeline) · [41 Profiles & 81 Units](#41-active-profiles--81-contract-units) · [Code Examples](#c20-native-vs-typescriptwasm-code-examples) · [Quick Start](#quick-start-standalone) · [Security & Licensing](#license-boundaries--third-party-compliance) · [FAQ](#developer-faq--use-cases) · [`llms.txt`](llms.txt)

</div>

---

## What Is OFSL?

**OpenFSN Standard Library (OFSL)** is a cross-platform, language-grade standard library foundation built for modern desktop, server, edge, and browser applications. Instead of maintaining separate C++, Rust, and JavaScript implementations that silently drift in edge cases, error codes, or security checks, OFSL defines every public capability once in a **restricted TypeScript DSL (`.ofsl.ts`)**. A deterministic compiler and template generator lower each contract into a **stable C ABI**, a **Native C++20 SDK**, and a **pure TypeScript / WebAssembly (WASM) SDK** backed by **one shared C++20 Core**.

OFSL is designed for teams building cross-platform applications, compilers, runtimes, mini-app hosts, and security-sensitive tooling that need batteries-included cryptography (including NIST FIPS 203/204/205 post-quantum algorithms), HTTP/2/3/QUIC/WebSocket networking, SQLite/OPFS/MariaDB storage, deterministic math/binary/text codecs, and fine-grained zero-trust capability permissions—with byte-for-byte observable parity between Native and WebAssembly.

---

## Why Choose OFSL?

| Dimension | Traditional Native (`Boost` / ad-hoc C++) | Traditional JS/TS (`Node.js` / npm packages) | Manual `Emscripten` Porting | **OpenFSN Standard Library (OFSL)** |
|---|---|---|---|---|
| **Single Source of Truth** | Headers & docs drift across languages | JS-only; native apps must re-implement | Hand-written glue & ABI drift | **One `.ofsl.ts` contract** compiles deterministically to IR → IDL → C ABI, C++20 SDK & TS/WASM SDK |
| **Native ↔ Web Parity** | No browser/WASM story | Browser polyfills diverge from Node APIs | Manual wrappers & inconsistent errors | **Single C++20 Core** shared by Native and multi-WASM units; identical test vectors (tier-1 P5 parity) |
| **ABI & Memory Safety** | C++ ABI breaks across compilers/STL | N/A | Easy to mix `malloc`/`_malloc`/`new` | **C ABI only (P3)**, no STL across ABI, strict v2 allocator quartet (`ofsn_malloc`/`ofsn_calloc`/`ofsn_realloc`/`ofsn_free`) isolation (P6) |
| **Zero-Trust Permissions** | Ambient OS authority by default | Package-level full host access | Ad-hoc JS checks easily bypassed | **Contract-declared `attributes.requires` (P14)** enforced per call via host-bound `ofsn_context_t` |
| **Cryptography & Networking** | Complex manual linking of 10+ libs | Split across OpenSSL, WebCrypto & pure JS | Heavy monolithic WASM bundles | **81 modular units** (independent `.wasm` per unit, H3), Botan 3.7.1 + AWS-LC + libcurl + nghttp2/3 + ngtcp2 |
| **Supply Chain & Licensing** | Transitive dependency sprawl | Deep npm dependency trees | Unaudited third-party patches | **21 read-only vendored C/C++ libs**, zero runtime JS deps in core packages, strict Apache-2.0 / LGPL dynamic boundary |

---

## Live Browser WASM Demo

Every browser-compatible OFSL contract unit compiles into an isolated `.wasm` module loaded via `@openfsn/ofsl-runtime`, running the exact same C++20 Core logic inside Chromium, Firefox, and WebKit—including OPFS-backed filesystem/SQLite storage, SHA-256/AEAD/Post-Quantum cryptography, and deterministic binary/text codecs.

<p align="center">
  <img src="docs/assets/screenshots/02-browser-wasm-live-demo.png" alt="OFSL Live Browser WASM Demo running C++20 Core in browser" width="100%" />
</p>

---

## Single Contract → Dual-Track SDK

In OFSL, developers never hand-edit generated IR, IDL, C headers, or SDK wrappers. A single `.ofsl.ts` contract declares methods, value types, error codes, platform target support, and `attributes.requires` capability permissions; the deterministic toolchain emits every target artifact from the same verified IDL.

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
  Gen --> CAPI["Stable C ABI Headers\n(ofsn_*.h · P3)"]
  Gen --> CPPSDK["Native C++20 SDK\n(Thin Wrapper · P4)"]
  Gen --> TSSDK["Pure TS / JS SDK\n(ts/ · js/ · types/{default,web}/)"]
  Gen --> WasmGlue["Per-Unit WASM Glue\n(Multi-WASM Isolation · H3)"]
  CAPI --> Core["C++20 Core + PAL\n(Single Semantic Layer · H5)"]
  Core --> NativeLib["Native Static / Shared Libs\n(Windows x64 / Linux x64)"]
  Core --> WasmBin["Isolated .wasm Binaries\n(WebAssembly.validate verified)"]
  NativeLib --> CPPSDK
  WasmBin --> TSSDK
  WasmGlue --> TSSDK
```

### Four Architectural Layers

1. **Contract & Verification Layer (`ofsl/`)**: Restricted `.ofsl.ts` contracts compile into internal JSON IR, pass a single authoritative `VerifyIRPass` (H2/P10), and emit stable JSON IDL alongside JSON Schemas and registries (`modules.json`, `errors.json`, `sdk-targets.json`).
2. **Deterministic Generator Layer (`generator/`, `packages/ofsl-generator/`)**: Pure transport layer (TS + EJS) that never re-parses DSL or invents semantics (P2/P15); emits C ABI headers, C++20 SDK headers/sources, pure TypeScript/JavaScript SDKs, and Emscripten WASM exports.
3. **Single Semantic Core & PAL (`cpp/core/`, `cpp/pal/`, `cpp/runtime/`)**: All algorithms, state machines, security limits, and error normalization live here once (P4/H5). Native and WASM share the same Core and error model; platform-specific OS/browser I/O is strictly isolated in `cpp/pal/`.
4. **Pure Delivery & Runtime Layer (`packages/ofsl-runtime/`, `scripts/sdk/`)**: Emits pure SDK slots (`ts/`, `js/`, `types/default/`, `types/web/`, `wasm/`), enforces multi-WASM handle isolation (H3/P9), and prevents Web targets from silently degrading unsupported Native-only APIs (`tsc` compile-time diagnostics + WASM `-5` fail-closed fallback).

---

## C++20 Native vs TypeScript/WASM Parity

Under identical test vectors, Native C++20 libraries and WebAssembly/TypeScript SDKs produce identical outputs, error codes, and boundary behavior (Tier-1 P5 parity).

<p align="center">
  <img src="docs/assets/screenshots/04-dual-track-parity-terminal.png" alt="OFSL C++20 Native vs TypeScript/WASM Parity Test Execution" width="100%" />
</p>

### C++20 Native vs TypeScript/WASM Code Examples

All symbols, namespaces, method signatures, and parameter types below are taken verbatim from `v2.25.1` generated SDK deliverables (`@openfsn/ofsl-binary`, `@openfsn/ofsl-crypto`, `@openfsn/ofsl-crypto-pqc`).

#### 1. Deterministic Binary Codec (`@openfsn/ofsl-binary` — Zero Capability Required)

<table>
<tr><th>TypeScript / WASM</th><th>C++20 Native</th></tr>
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
#include <cstdint>
#include <span>

using namespace openfsn::binary;

const auto encoded = BinaryWriter::writeNumeric(
    BinaryType::UINT16,
    0x1234,
    ByteOrder::BIG_ENDIAN);

const auto decoded = BinaryReader::readNumeric(
    std::span<const std::uint8_t>(encoded),
    0,
    BinaryType::UINT16,
    ByteOrder::BIG_ENDIAN);
// encoded => {0x12, 0x34}, decoded.payload == 0x1234
```

</td>
</tr>
</table>

#### 2. Zero-Trust SHA-256 & Post-Quantum ML-KEM-768 (`@openfsn/ofsl-crypto` & `@openfsn/ofsl-crypto-pqc`)

Every sensitive cryptographic operation accepts a host-bound `OfslContext` carrying explicit capability grants (`crypto_primitives.sha256`, `crypto_pqc.pqc`) verified on every call inside the Core/Runtime boundary.

<table>
<tr><th>TypeScript / WASM</th><th>C++20 Native</th></tr>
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
#include <cstdint>
#include <span>
#include <string_view>

void runCryptoDemo(const ofsn_context_t* rawCtx) {
  openfsn::crypto_primitives::OfslContext hashCtx(rawCtx);
  openfsn::crypto_pqc::OfslContext pqcCtx(rawCtx);

  const std::string_view msg = "hello-ofsl";
  const auto digest = openfsn::crypto::hash::SHA256::digest(
      hashCtx,
      std::span<const std::uint8_t>(
          reinterpret_cast<const std::uint8_t*>(msg.data()), msg.size()));

  // NIST FIPS 203 Post-Quantum KEM (ML-KEM-512 / 768 / 1024)
  const auto keyPair = openfsn::crypto::pqc::MLKEM::generateKeyPair(pqcCtx, "ML-KEM-768");
  const auto enc = openfsn::crypto::pqc::MLKEM::encapsulate(pqcCtx, "ML-KEM-768", keyPair.publicKey);
  const auto shared = openfsn::crypto::pqc::MLKEM::decapsulate(
      pqcCtx, "ML-KEM-768", keyPair.privateKey, enc.ciphertext);
  // shared == enc.sharedSecret (guaranteed identical across Native & WASM)
}
```

</td>
</tr>
</table>

---

## 41 Active Profiles & 81 Contract Units

`v2.25.1` ships **81 contract units** (80 production capability units + 1 internal `composite` contract-verification unit), **954 public methods**, and **41 active delivery profiles** registered in [`ofsl/registry/modules.json`](ofsl/registry/modules.json) and [`openfsn.package.json`](openfsn.package.json).

| Domain | Active Profiles | Contract Units (80 Production + 1 Verification) | Primary Capabilities & Backing Engine |
|---|---|---|---|
| **Core Standard Library (`ofstd`)** | `ofstd` (1) | `foundation`, `numeric`, `math`, `binary`, `memory_buffer`, `text_codec`, `collections`, `time`, `deterministic_random`, `atomic`, `synchronization`, `execution`, `debug`, `text_utils` (14) | Deterministic math (`musl-libm`), WHATWG `TextCodec` (`lexbor`), IANA TZ/civil calendar (`cctz` + `iana-tzdata`), Unicode (`libunicode`), buffers, atomics, locks, thread/async runtime |
| **Extended Collections & Async** | `collections_concurrent`, `json`, `execution_channel`, `execution_timer` (4) | `collections_concurrent`, `json`, `execution_channel`, `execution_timer` (4) | Concurrent containers, strict bounded JSON codec, typed async channels, deterministic timers |
| **Cryptography & Post-Quantum** | `crypto`, `crypto_gm`, `crypto_pqc`, `crypto_x509` (4) | `crypto_primitives`, `crypto_symmetric`, `crypto_asymmetric`, `crypto_stream`, `crypto_otp`, `crypto_jose`, `crypto_gm`, `crypto_pqc`, `crypto_x509` (9) | SHA-2/3/BLAKE2b/Argon2id/HKDF, AES-GCM/ChaCha20-Poly1305/SIV, Ed25519/X25519/ECDSA/RSA, streaming hash/cipher, TOTP/HOTP, JWS/JWE/JWT, SM2/SM3/SM4, **FIPS 203 ML-KEM / FIPS 204 ML-DSA / FIPS 205 SLH-DSA**, X.509 (`Botan 3.7.1`) |
| **Networking & Modern Protocols** | `network`, `network_http`, `network_websocket`, `network_server`, `network_quic`, `network_tls` (6) | `network_capability`, `network_dns`, `network_tcp`, `network_udp`, `network_cidr`, `network_http`, `network_websocket`, `network_server`, `network_quic`, `network_tls` (10) | SSRF-guarded CIDR/IP, DNS, TCP/UDP, **HTTP/1.1 & HTTP/2 (`libcurl` + `nghttp2` + `llhttp`)**, **HTTP/3 & QUIC (`ngtcp2` + `nghttp3`)**, WebSocket, TLS (`AWS-LC`), Native async I/O (`libuv`), browser Gateway |
| **Database, Storage & Cache** | `database`, `storage`, `cache`, `config` (4) | `database`, `storage`, `cache`, `config` (4) | SQLite3 (`SOCI` + OPFS WASM), dynamic `libmariadb` (LGPL-isolated), KV storage, tenant-isolated cache, layered config |
| **Filesystem & Low-Level I/O** | `filesystem`, `filesystem_acl`, `filesystem_mmap` (3) | `filesystem_io`, `filesystem_meta`, `filesystem_watch`, `filesystem_lock`, `filesystem_glob`, `filesystem_acl`, `filesystem_mmap` (7) | Sandboxed/OPFS sync & async file I/O, metadata, watcher, file locks, globbing, Windows/POSIX private ACLs, memory-mapped files |
| **System, Hardware & App Platform** | `platform`, `secret_store`, `app_shell`, `hardware`, `device_identity`, `process`, `terminal`, `ipc` (8) | `platform`, `secret_store`, `device_biometrics`, `hardware_keystore`, `app_shell`, `app_lifecycle`, `app_connectivity`, `app_permissions`, `app_deeplink`, `hardware`, `hardware_attestation`, `hardware_peripherals`, `device_identity`, `process`, `terminal`, `ipc` (16) | OS info/signals/power, biometrics & hardware keystore, app lifecycle/connectivity/permissions/deep-link, hardware inventory & attestation, controlled child process, TTY/terminal, local IPC |
| **Data Formats, Text & Compression** | `format`, `intl`, `language`, `regexp`, `uri`, `compression`, `compression_xz_bzip2`, `archive` (8) | `format_csv`, `format_xml`, `format_html`, `format_toml_ini`, `format_cbor`, `format_msgpack`, `intl`, `language`, `regexp`, `uri`, `compression`, `compression_xz_bzip2`, `archive` (13) | Zero-OSS hardened CSV/XML/HTML-sanitizer/TOML/INI/CBOR/MessagePack, Intl, language tools, ECMA RegExp (`QuickJS-ng libregexp`), RFC 3986 URI, `zlib`/`brotli`/`zstd`/`0BSD liblzma`/`bzip2`, TAR/ZIP archives |
| **ID, Logging & Observability** | `id`, `logger`, `observability` (3) | `id_snowflake`, `logger`, `observability` (3) | Distributed Snowflake IDs, structured logger, W3C TraceContext, metrics & path-redacted stacktraces |
| **Contract Verification Unit** | *(internal test profile)* | `composite` (1) | Multi-unit value-passing and schema projection self-test unit |

---

## Tri-Platform Artifacts & Pure SDK Slots

OFSL enforces strict output purity (`check:sdk-purity`, `check:no-python-scripts`, `check:package-ts-standard`). Each Web SDK package separates pure TypeScript source (`ts/`), pure JavaScript runtime (`js/`), target-specific type definitions (`types/default/` and `types/web/`), and isolated `.wasm` binaries (`wasm/`). Native releases deliver version-isolated C/C++ public headers, static/shared libraries, and CMake packages.

<p align="center">
  <img src="docs/assets/screenshots/05-tri-platform-packages-purity.png" alt="OFSL Tri-Platform Release Artifacts and Pure SDK Slots" width="100%" />
</p>

---

## Platform & Target Support Matrix

OFSL distinguishes strictly between targets verified on real hosts (`v2.25.1` fixed-slot release with 100% SHA-256 readback) and targets whose architecture/contracts are declared and awaiting real hardware verification:

| Target Platform / Lane | Output Target ID | `v2.25.1` Verification Status | Verified Evidence & Scope |
|---|---|---|---|
| **Windows x64 (Native)** | `windows-x64` | **Verified (`v2.25.1`)** | 41 profiles / 59 packages / 2,562 manifest files (2,621 total on disk incl. top-level package descriptors); full SHA-256 readback (0 drift), MSVC + LLVM ASan/UBSan & CI green |
| **Linux x64 (Native)** | `linux-x64` | **Verified (`v2.25.1`)** | 41 profiles / 59 packages / 2,472 manifest files (2,531 total on disk); bit-for-bit reproducible on ext4, GCC 13+ & POSIX tests green |
| **Web / WASM** | `web` | **Verified (`v2.25.1`)** | 41 profiles / 61 packages / 5,639 manifest files (5,700 total on disk) / 84 `.wasm` binaries passing `WebAssembly.validate`, OPFS dual variants & `check:sdk-purity` PASS |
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
  - CMake `>= 3.24`, Ninja, and a C++20 compiler (Windows MSVC 2022 / Linux GCC 13+ / Clang)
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

### 2. Build Native or Web/WASM Profiles

```bash
# Build Web (WASM + pure TS/JS SDK) for selected profiles
npm run build:profiles -- --profile ofstd --profile crypto --output-target web

# Build Linux x64 Native libraries & C++20 SDK
npm run build:profiles -- --profile ofstd --profile filesystem --output-target linux-x64

# Build Windows x64 Native libraries & C++20 SDK (PowerShell + npm 10 uses '--')
npm run build:profiles '--' --profile ofstd --profile filesystem --output-target windows-x64

# Pack a single module into the default development slot (dist/<target>/dev-2.25.1/)
npm run pack:sdk -- --module filesystem --output-target web
```

### Useful Quality & Architecture Gates

| Command | Purpose |
|---|---|
| `npm run check:package-metadata` | Validates `openfsn.package.json`, `package.json` sync, version sync & ecosystem delivery tests |
| `npm run check:sdk-target-registry` | Verifies SDK target registry, templates & adapter completeness |
| `npm run check:module-dependency-dag` | Enforces acyclic module dependency graph and layer boundaries |
| `npm run check:security-limits` / `check:security-matrix` | Verifies SSOT security bounds and threat-model coverage |
| `npm run check:sdk-purity` | Ensures `ts/`, `js/`, and `types/{default,web}/` slots remain strictly unmixed |
| `npm run check:no-python-scripts` | Verifies zero OFSL-authored Python scripts in first-party tooling |

---

## Zero-Trust Security & Automated Gates

OFSL enforces defense-in-depth across contract design, memory boundaries, input parsing, and CI verification:

- **Explicit Capability Declarations (P14)**: Sensitive methods must declare `attributes.requires` in `.ofsl.ts`; runtime calls require a host-bound `ofsn_context_t` verified per operation without trusting OS UID, PID, or self-reported identities.
- **Hardened Parsers & Security Limits**: Bounded recursion depth, node/byte budgets, checked overflow arithmetic, SSRF private/loopback/metadata IP blocking (`169.254.169.254`, `fd00:ec2::254`), and RAII secret zeroization (`secure_zero`).
- **Allocator Isolation (P6)**: v2 cross-language buffers strictly use the allocator quartet (`ofsn_malloc`/`ofsn_calloc`/`ofsn_realloc`/`ofsn_free`), never mixing host `malloc`, WASM `_malloc`, or C++ `new/delete`.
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

Boost targets C++ only and has no TypeScript/WASM contract layer or browser capability model; Node.js modules assume POSIX/V8 APIs that break or diverge in browsers. OFSL starts from a single `.ofsl.ts` contract, implements semantics once in C++20 Core, and generates both Native C++20 SDKs and isolated multi-WASM TypeScript SDKs that pass identical cross-platform test vectors.
</details>

<details>
<summary><strong>2. Do I have to ship all 81 units if I only need cryptography or binary codecs?</strong></summary>

No. OFSL enforces **multi-WASM isolation (H3)** and granular profile packaging. You can build and consume only `@openfsn/ofsl-crypto`, `@openfsn/ofsl-crypto-pqc`, `@openfsn/ofsl-binary`, or any of the 41 active profiles independently—each contract unit produces its own standalone `.wasm` module and Native library target.
</details>

<details>
<summary><strong>3. Does OFSL support NIST Post-Quantum Cryptography (ML-KEM / ML-DSA / SLH-DSA) in both Native C++ and WebAssembly?</strong></summary>

Yes. `@openfsn/ofsl-crypto-pqc` wraps Botan 3.7.1's FIPS 203 (`ML-KEM-512/768/1024`), FIPS 204 (`ML-DSA`), and FIPS 205 (`SLH-DSA`) through the single C++20 Core, providing identical APIs and verified parity across Windows x64, Linux x64, and Browser/Node WebAssembly.
</details>

<details>
<summary><strong>4. How does OFSL handle browser-impossible capabilities like child processes or raw TCP sockets?</strong></summary>

OFSL never silently stubs or downgrades Native-only features. Web type definitions (`types/web/*.d.ts`) trigger explicit TypeScript compile-time errors when targeting browsers, and the WASM runtime enforces a fail-closed `-5` (`UNSUPPORTED`) status code. For browser networking and database storage, OFSL provides a managed WebSocket/HTTP Gateway (`packages/ofsl-network-gateway/`) and OPFS-backed SQLite/Filesystem support.
</details>

<details>
<summary><strong>5. Can I use OFSL safely in commercial closed-source products under Apache-2.0?</strong></summary>

Yes. OFSL itself is Apache-2.0, and 20 of its 21 production vendored C/C++ libraries use permissive licenses (Apache-2.0, MIT, BSD-2/3-Clause, 0BSD, ISC, Zlib, BSL-1.0, curl, public domain/blessing). The sole LGPL component (`mariadb-connector-c`, `LGPL-2.1-or-later`) is optional and strictly isolated as a dynamically linked shared library (`libmariadb`) so standard LGPL dynamic-linking compliance is preserved out of the box.
</details>

<details>
<summary><strong>6. How do I contribute a new method or fix a bug?</strong></summary>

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
├── packages/            # First-party TS packages (ofsl-runtime, dsl-compiler, generator, package-config, etc.)
├── scripts/             # Compiler, generator, packaging, CI, quality gates & release scripts
├── tests/               # Executable contract tests, Native/WASM parity vectors, security & fuzz suites
├── examples/            # Standalone consumer examples (ofstd-v2, network-v2, platform-v2, etc.)
├── third_party/         # Read-only vendored upstream C/C++ sources (21 production libraries)
├── docs/                # Architecture specs (SPEC/META), RFCs, development plans & visual assets
├── openfsn.package.json # Product metadata, version (2.25.1), directory layout & 41 activeProfiles
├── LICENSE / NOTICE / THIRD_PARTY_NOTICES
├── SECURITY.md / CONTRIBUTING.md / CODE_OF_CONDUCT.md
└── llms.txt             # Machine-readable project summary for AI coding assistants & search engines
```

### Key Documentation Entry Points

- **Architecture Truth**: [`docs/architecture/OFSL-Architecture.md`](docs/architecture/OFSL-Architecture.md) · [`docs/architecture/OFSL-Core.md`](docs/architecture/OFSL-Core.md)
- **DSL / IDL / Compiler / C ABI Specs**: [`SPEC-DSL.md`](docs/architecture/SPEC-DSL.md) · [`SPEC-IDL-IR.md`](docs/architecture/SPEC-IDL-IR.md) · [`SPEC-Compiler.md`](docs/architecture/SPEC-Compiler.md) · [`SPEC-CAPI.md`](docs/architecture/SPEC-CAPI.md)
- **SDK & Runtime / PAL Specs**: [`SPEC-SDK.md`](docs/architecture/SPEC-SDK.md) · [`SPEC-Runtime-PAL.md`](docs/architecture/SPEC-Runtime-PAL.md)
- **Security Hardening Baseline**: [`0003-ofsl-security-hardening-and-limits-baseline.md`](docs/_cross-module/spec/0003-ofsl-security-hardening-and-limits-baseline.md)
- **Development Index & Consumer Handbook**: [`docs/development/README.md`](docs/development/README.md) · [`0004-ofsl-package-consumer-handbook.md`](docs/root/universal/0004-ofsl-package-consumer-handbook.md)
- **Community & Governance**: [`CONTRIBUTING.md`](CONTRIBUTING.md) · [`SECURITY.md`](SECURITY.md) · [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)
