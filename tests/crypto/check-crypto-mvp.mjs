import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';

const root = new URL('../..', import.meta.url);

const CRYPTO_SPLIT_UNITS = [
  { unit: 'crypto_primitives', surface: 'CryptoPrimitives', errorBase: -1000 },
  { unit: 'crypto_symmetric', surface: 'CryptoSymmetric', errorBase: -1100 },
  { unit: 'crypto_asymmetric', surface: 'CryptoAsymmetric', errorBase: -1200 },
  { unit: 'crypto_stream', surface: 'CryptoStream', errorBase: -1300 },
  { unit: 'crypto_gm', surface: 'CryptoGm', errorBase: -1400 },
  { unit: 'crypto_pqc', surface: 'CryptoPqc', errorBase: -1500 },
  { unit: 'crypto_x509', surface: 'CryptoX509', errorBase: -1600 },
];

const CRYPTO_PRIMITIVES_IDL_ERRORS = [
  { name: 'INVALID_CIPHERTEXT', value: 1 },
  { name: 'INVALID_KEY', value: 2 },
  { name: 'UNSUPPORTED_ALGORITHM', value: 3 },
  { name: 'INVALID_STATE', value: 4 },
];

const CRYPTO_PRIMITIVES_ERROR_MAPPINGS = [
  { code: -1001, symbol: 'OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_CIPHERTEXT', message: 'invalid ciphertext' },
  { code: -1002, symbol: 'OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY', message: 'invalid key' },
  { code: -1003, symbol: 'OFSN_CRYPTO_PRIMITIVES_ERR_UNSUPPORTED_ALGORITHM', message: 'unsupported algorithm' },
  { code: -1004, symbol: 'OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_STATE', message: 'invalid state' },
];

const BLOCKED_CRYPTO_PUBLIC_API_TERMS = [
  { label: 'scrypt', pattern: /\bscrypt\b/i },
  { label: 'bcrypt', pattern: /\bbcrypt\b/i },
  { label: 'ML-KEM', pattern: /\b(?:ml[-_]?kem|mlkem)\b/i },
  { label: 'ML-DSA', pattern: /\b(?:ml[-_]?dsa|mldsa)\b/i },
];
const LEGACY_SDK_SURFACE_PATTERN = /\b(?:OFSLCryptoSdk|CryptoSdk)\b/;

const generatedRoot = mkdtempSync(join(tmpdir(), 'ofsl-crypto-generated-'));
const distGeneratedRoot = resolveOfslOutputLayout({
  sourceRoot: fileURLToPath(root),
  outputBaseRoot: generatedRoot,
  outputTarget: 'web',
  environment: {},
}).paths.generated;
function resolveGeneratedPath(path) {
  return path.startsWith('dist/') ? resolve(distGeneratedRoot, path.slice('dist/'.length)) : resolve(generatedRoot, path);
}
const legacySdkPaths = [
  'dist/ts/crypto/OFSLCryptoSdk.ts',
  'dist/ts/crypto/CryptoSdk.ts',
  'dist/cpp_sdk/crypto/OFSLCryptoSdk.hpp',
  'dist/cpp_sdk/crypto/OFSLCryptoSdk.cpp',
  'dist/cpp_sdk/crypto/CryptoSdk.hpp',
  'dist/cpp_sdk/crypto/CryptoSdk.cpp',
];
before(() => {
  runNode(['scripts/generator/generate-from-idl.mjs', '--out-dir', generatedRoot]);
});

after(() => {
  rmSync(generatedRoot, { recursive: true, force: true });
});

test('compiler and generator checks are deterministic', () => {
  runNode(['scripts/compiler/compile-dsl.mjs', '--check', '--profile', 'v2']);
  runNode(['scripts/generator/generate-from-idl.mjs', '--check', '--out-dir', generatedRoot]);
});

test('crypto IDL preserves DSL-first contract requirements', () => {
  for (const { unit, surface } of CRYPTO_SPLIT_UNITS) {
    const idl = readJson(`ofsl/idl/${unit}/${unit}.json`);
    assert.equal(idl.module, unit);
    assert.equal(idl.namespace, `ofsl.${unit}`);
    const service = idl.services[surface];
    assert.ok(service, `${unit} IDL 必须包含服务 ${surface}`);
    assert.equal(service.lifecycle.create, true);
    assert.equal(service.lifecycle.destroy, true);
    assert.equal(JSON.stringify(idl).includes('"_'), false);
  }
  const primitives = readJson('ofsl/idl/crypto_primitives/crypto_primitives.json');
  assert.deepEqual(primitives.errors.values, CRYPTO_PRIMITIVES_IDL_ERRORS);
  assert.deepEqual(primitives.services.CryptoPrimitives.functions.sha256.attributes.requires.all, ['crypto_primitives.sha256']);
  assert.equal(primitives.services.CryptoPrimitives.functions.sha256.params[0].type.type, 'bytes');
  assert.equal(primitives.services.CryptoPrimitives.functions.sha256.returns.type, 'bytes');

  const symmetric = readJson('ofsl/idl/crypto_symmetric/crypto_symmetric.json');
  assert.deepEqual(symmetric.services.CryptoSymmetric.functions.aes256GcmEncrypt.attributes.requires.all, ['crypto_symmetric.aes256gcm_encrypt']);
  assert.deepEqual(symmetric.services.CryptoSymmetric.functions.aes256CbcDecrypt.attributes.requires.all, ['crypto_symmetric.aes256cbc_decrypt']);
});

test('generator emits all crypto MVP surfaces', () => {
  const modulesRegistry = readJson('ofsl/registry/modules.json');
  assert.equal(modulesRegistry.sdkCompositions.crypto.sdkSurface, 'Crypto');
  for (const path of legacySdkPaths) {
    assert.equal(existsSync(resolveGeneratedPath(path)), false, `${path} should not exist`);
  }

  for (const { unit, surface } of CRYPTO_SPLIT_UNITS) {
    assert.equal(modulesRegistry.modules[unit].sdkSurface, surface);
    const unitPaths = [
      `cpp/c_api/ofsn_${unit}.h`,
      `cpp/runtime/ofsn_status_${unit}_errors.inc`,
      `dist/cpp/${unit}/${unit}_c_api.cpp`,
      `dist/ts/${unit}/${surface}.ts`,
      `dist/cpp_sdk/${unit}/${surface}.hpp`,
      `dist/cpp_sdk/${unit}/${surface}Types.hpp`,
      `dist/wasm/${unit}/exports.cmake`,
    ];
    for (const path of unitPaths) {
      assert.equal(existsSync(resolveGeneratedPath(path)), true, `${path} should exist`);
    }

    const header = readGeneratedText(`cpp/c_api/ofsn_${unit}.h`);
    const cApiFunctions = collectCApiFunctionSymbols(header);
    assert.ok(cApiFunctions.length > 0, `${unit} C API 头文件必须导出函数`);
    const nativeDefExports = collectNativeDefExports(readGeneratedText(`dist/cpp/${unit}/ofsn_${unit}.def`));
    for (const symbol of cApiFunctions) {
      assert.ok(nativeDefExports.includes(symbol), `Windows native ${unit}.def must export ${symbol}`);
    }

    const tsSdk = readGeneratedText(`dist/ts/${unit}/${surface}.ts`);
    assertNoLegacySdkSurface(`dist/ts/${unit}/${surface}.ts`, tsSdk);
    const cppSdkHeader = readGeneratedText(`dist/cpp_sdk/${unit}/${surface}.hpp`);
    assert.doesNotMatch(cppSdkHeader, /errorName/);
    assertNoLegacySdkSurface(`dist/cpp_sdk/${unit}/${surface}.hpp`, cppSdkHeader);

    const binaryUnit = modulesRegistry.modules[unit].binaryUnit ?? unit;
    const tsPackage = readGeneratedJson(`dist/ts/${unit}/package.json`);
    assert.equal(tsPackage.exports['.']['openfsn-src'], `./${surface}.ts`);
    assert.equal(tsPackage.exports['.'].types, `./${surface}.d.ts`);
    assert.ok(tsPackage.files.includes(`${surface}.js`));
    assert.ok(tsPackage.files.includes(`${binaryUnit}.wasm.js`));
    assert.equal(tsPackage.files.includes(`${unit}.js`), false);
  }

  const primHeader = readGeneratedText('cpp/c_api/ofsn_crypto_primitives.h');
  assert.match(primHeader, /OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_CIPHERTEXT \(-1001\)/);
  assert.match(primHeader, /OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY \(-1002\)/);
  assert.match(primHeader, /ofsn_sha256/);
  assert.match(primHeader, /ofsn_argon2id_derive/);
  assert.match(primHeader, /out_buf, uint64_t out_cap, uint64_t\* out_len/);

  const symHeader = readGeneratedText('cpp/c_api/ofsn_crypto_symmetric.h');
  assert.match(symHeader, /ofsn_aes192gcm_encrypt/);
  assert.match(symHeader, /ofsn_chacha20_poly1305_decrypt/);

  const asymHeader = readGeneratedText('cpp/c_api/ofsn_crypto_asymmetric.h');
  assert.match(asymHeader, /ofsn_rsa_key_generate/);
  assert.match(asymHeader, /ofsn_ecdsa_sign/);
  assert.match(asymHeader, /ofsn_ed25519_sign/);
  assert.match(asymHeader, /ofsn_x25519_derive/);

  const wasmSymExports = readGeneratedText('dist/wasm/crypto_symmetric/exports.cmake');
  assert.match(wasmSymExports, /"_ofsn_aes192gcm_encrypt"/);
  assert.match(wasmSymExports, /"_ofsn_chacha20_poly1305_decrypt"/);

  const runtime = readText('cpp/runtime/ofsn_runtime.cpp');
  assert.match(runtime, /BCryptGenRandom|arc4random_buf|getrandom|\/dev\/urandom/);
  assert.doesNotMatch(runtime, /index \* 17U \+ 91U/);
  assert.doesNotMatch(runtime, /case -1001/);
  assertFoundationRuntimeErrorAggregate(runtime);

  const runtimeErrors = readGeneratedText('cpp/runtime/ofsn_status_crypto_primitives_errors.inc');
  assertCryptoErrorMapping(runtimeErrors, 'crypto_primitives module error mapping', { exact: true });
  const aggregateErrors = readText('cpp/runtime/ofsn_status_all_errors.inc');
  assertCryptoErrorMapping(aggregateErrors, 'Foundation all-errors aggregate');
});

test('crypto 边界 guard 防止旧历史 SDK 表面回流', () => {
  const splitUnits = [
    'crypto_primitives',
    'crypto_symmetric',
    'crypto_asymmetric',
    'crypto_stream',
    'crypto_gm',
    'crypto_pqc',
    'crypto_x509',
  ];
  const publicSurfaces = [
    ...splitUnits.map((unit) => ({
      name: `${unit} DSL 公开方法与权限声明`,
      values: collectDslPublicSurface(readText(`ofsl/dsl/modules/${unit}/${unit}.ofsl.ts`)),
    })),
    ...splitUnits.map((unit) => ({
      name: `${unit} C++ Core 公开声明`,
      values: collectCorePublicDeclarations(readText(`cpp/core/${unit}/${unit}_core.h`)),
    })),
  ];

  for (const surface of publicSurfaces) {
    assertNoLegacySdkSurface(surface.name, surface.values.join('\n'));
  }

  const rfc0003 = readText('docs/rfc/0003-crypto-rsa-ec-batch1.md');
  const rfc0003Status = rfc0003.match(/^status:\s*(\w+)\s*$/m)?.[1];
  assert.equal(rfc0003Status, 'proposed');

  const rfcIndex = readText('docs/rfc/README.md');
  const rfc0003IndexLine = rfcIndex
    .split(/\r?\n/)
    .find((line) => line.includes('0003-crypto-rsa-ec-batch1.md') && line.trim().startsWith('| ['));
  assert.ok(rfc0003IndexLine, 'RFC README 必须登记 RFC 0003');
  assert.match(rfc0003IndexLine, /\|\s*proposed\s*\|$/);
});

test('crypto generic AES-GCM contract surfaces encrypt/decrypt and INVALID_CIPHERTEXT mapping', () => {
  const primitives = readJson('ofsl/idl/crypto_primitives/crypto_primitives.json');
  const symmetric = readJson('ofsl/idl/crypto_symmetric/crypto_symmetric.json');
  assert.deepEqual(symmetric.services.CryptoSymmetric.functions.aes256GcmEncrypt.attributes.requires.all, ['crypto_symmetric.aes256gcm_encrypt']);
  assert.deepEqual(symmetric.services.CryptoSymmetric.functions.aes256GcmDecrypt.attributes.requires.all, ['crypto_symmetric.aes256gcm_decrypt']);

  // 错误码契约形态：crypto_primitives 模块本地错误码 1–4，并在 C API 头映射为 -1001..-1004。
  assert.deepEqual(primitives.errors.values, CRYPTO_PRIMITIVES_IDL_ERRORS);
  const header = readGeneratedText('cpp/c_api/ofsn_crypto_primitives.h');
  assert.match(header, /OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_CIPHERTEXT \(-1001\)/);
  assert.match(header, /OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY \(-1002\)/);

  // 错误码 → 符号名 / 消息映射形态：由 Generator 产出的 .inc 注入 runtime，跨语言错误对象据此呈现。
  const runtimeErrors = readGeneratedText('cpp/runtime/ofsn_status_crypto_primitives_errors.inc');
  assertCryptoErrorMapping(runtimeErrors, 'crypto_primitives module error mapping', { exact: true });
});

function runNode(args) {
  const result = spawnSync(process.execPath, args, {
    cwd: root,
    encoding: 'utf8',
    shell: false,
  });
  assert.equal(
    result.status,
    0,
    [`node ${args.join(' ')}`, result.stdout.trim(), result.stderr.trim()].filter(Boolean).join('\n'),
  );
}

function readJson(path) {
  return JSON.parse(readText(path));
}

function readText(path) {
  return readFileSync(new URL(path, root), 'utf8');
}

function readGeneratedJson(path) {
  return JSON.parse(readGeneratedText(path));
}

function readGeneratedText(path) {
  const mainPath = resolveGeneratedPath(path);
  const mainText = readFileSync(mainPath, 'utf8');
  const match = /^dist\/cpp\/([a-z0-9_]+)\/\1_c_api\.cpp$/.exec(path);
  if (!match) return mainText;
  const moduleName = match[1];
  const partPattern = new RegExp(`^${moduleName}_c_api\\.part-\\d{3}\\.cpp$`);
  const parts = readdirSync(dirname(mainPath))
    .filter((name) => partPattern.test(name))
    .sort()
    .map((name) => readFileSync(resolve(dirname(mainPath), name), 'utf8'));
  return [mainText, ...parts].join('\n');
}

function assertFoundationRuntimeErrorAggregate(runtime) {
  assert.match(runtime, /#define OFSN_STATUS_ALL_ERRORS_INCLUDE <ofsn_status_all_errors\.inc>/);
  assert.match(runtime, /#define OFSN_STATUS_ALL_ERRORS_INCLUDE "ofsn_status_all_errors\.inc"/);
  const includes = matchAllGroups(runtime, /#include ("ofsn_status_[^"]+_errors\.inc"|OFSN_STATUS_ALL_ERRORS_INCLUDE)/g);
  assert.deepEqual(includes, [
    '"ofsn_status_global_errors.inc"',
    'OFSN_STATUS_ALL_ERRORS_INCLUDE',
    '"ofsn_status_global_errors.inc"',
    'OFSN_STATUS_ALL_ERRORS_INCLUDE',
  ], 'Foundation runtime 必须在 message/name 两分支仅复用 global 与唯一 all-errors 聚合');
  assert.doesNotMatch(runtime, /#include "ofsn_status_(?!global_errors|all_errors)[^"]+_errors\.inc"/,
    'Foundation runtime 不得直接持有业务 module error include');
}

function assertCryptoErrorMapping(source, label, { exact = false } = {}) {
  const messageCases = errorMappingBranch(source, 'OFSN_STATUS_MESSAGE_CASES', label);
  const nameCases = errorMappingBranch(source, 'OFSN_STATUS_NAME_CASES', label);
  for (const mapping of CRYPTO_PRIMITIVES_ERROR_MAPPINGS) {
    assert.match(messageCases, new RegExp(`case ${mapping.code}: return "${mapping.message}";`),
      `${label} 必须以 numeric case 闭合 ${mapping.symbol} message`);
    assert.match(nameCases, new RegExp(`case ${mapping.code}: return "${mapping.symbol}";`),
      `${label} 必须以同一 numeric case 闭合 ${mapping.symbol} name`);
  }
  assert.doesNotMatch(source, /case OFSN_CRYPTO_PRIMITIVES_ERR_/,
    `${label} 不得回退到依赖业务 C 宏的 symbolic case`);
  if (exact) {
    const expectedCodes = CRYPTO_PRIMITIVES_ERROR_MAPPINGS.map(({ code }) => String(code));
    assert.deepEqual(matchAllGroups(messageCases, /case (-\d+):/g), expectedCodes,
      `${label} message 分支必须恰好闭合 crypto numeric 值集`);
    assert.deepEqual(matchAllGroups(nameCases, /case (-\d+):/g), expectedCodes,
      `${label} name 分支必须恰好闭合 crypto numeric 值集`);
  }
}

function errorMappingBranch(source, macro, label) {
  const blocks = [...source.matchAll(new RegExp(`#ifdef ${macro}\\s*([\\s\\S]*?)#endif`, 'g'))];
  assert.equal(blocks.length, 1, `${label} 必须恰好包含一个 ${macro} 分支`);
  return blocks[0][1];
}

function assertNoLegacySdkSurface(surfaceName, text) {
  assert.doesNotMatch(text, LEGACY_SDK_SURFACE_PATTERN, `${surfaceName} 必须保持 canonical Crypto SDK 公开面`);
}

function assertNoBlockedCryptoPublicApiTerms(surfaceName, values) {
  for (const value of values) {
    for (const term of BLOCKED_CRYPTO_PUBLIC_API_TERMS) {
      assert.doesNotMatch(value, term.pattern, `${surfaceName} 暴露了未批准的 ${term.label} 公开 API：${value}`);
    }
  }
}

function collectDslPublicSurface(text) {
  return unique([
    ...matchAllGroups(text, /export default abstract class\s+([A-Za-z_]\w*)/g),
    ...matchAllGroups(text, /abstract\s+([A-Za-z_]\w*)\s*\(/g),
    ...matchAllGroups(text, /@ofsl\.requires\s+([A-Za-z0-9_.-]+)/g),
    ...matchAllGroups(text, /@ofsl\.throws\s+([A-Z0-9_]+)/g),
  ]);
}

function collectIdlPublicSurface(idl) {
  const values = [idl.module, idl.namespace];
  for (const [typeName, typeDef] of Object.entries(idl.types ?? {})) {
    values.push(typeName, typeDef?.kind);
  }
  for (const errorDef of idl.errors?.values ?? []) {
    values.push(errorDef.name);
  }
  for (const [serviceName, service] of Object.entries(idl.services ?? {})) {
    values.push(serviceName);
    for (const [functionName, functionDef] of Object.entries(service.functions ?? {})) {
      values.push(functionName, ...(functionDef.attributes?.requires ?? []));
      for (const param of functionDef.params ?? []) {
        values.push(param.name, param.type?.type);
      }
      values.push(functionDef.returns?.type);
    }
  }
  return unique(values.filter(Boolean).map(String));
}

function collectCApiPublicSymbols(text) {
  return unique(matchAllGroups(text, /\b(ofsn_crypto_[A-Za-z0-9_]+|OFSN_CRYPTO_ERR_[A-Z0-9_]+)\b/g));
}

function collectCApiFunctionSymbols(text) {
  return unique(matchAllGroups(text, /\bofsn_status_t\s+(ofsn_[A-Za-z0-9_]+)\s*\(/g));
}

function collectNativeDefExports(text) {
  return unique(
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => /^ofsn_[A-Za-z0-9_]+$/.test(line)),
  );
}

function collectCorePublicDeclarations(text) {
  const stripped = stripCppComments(text);
  return unique([
    ...matchAllGroups(stripped, /\bclass\s+([A-Za-z_]\w*)\b/g),
    ...matchAllGroups(stripped, /\b([A-Za-z_]\w*)\s*\([^;{}]*\)\s*(?:const\s*)?;/g),
  ]);
}

function stripCppComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

function matchAllGroups(text, pattern) {
  return [...text.matchAll(pattern)].map((match) => match[1]);
}

function unique(values) {
  return [...new Set(values)];
}
