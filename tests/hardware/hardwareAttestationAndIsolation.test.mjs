// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave2-hardware-attestation
// HW-L4 hardware_attestation 权限/限流/输入校验/WASM -5/TS2684 Web 负向编译与 device_identity 绝对隔离验收测试。
import assert from 'node:assert/strict';
import { createPublicKey, verify as cryptoVerify } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { resolveNativeCmakeToolchain } from '../../scripts/native/native-cmake-toolchain.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { compileTypeScriptProject, createTypeScriptCompilationBatch } from '../../scripts/sdk/typeScriptCompiler.mjs';
import { projectWebDeclarationTree } from '../../scripts/sdk/web-declaration-projection.mjs';
import { runTestProcess } from '../framework/run-test-process.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function currentTarget() {
  if (process.platform === 'win32') return 'windows-x64';
  if (process.platform === 'linux') return 'linux-x64';
  return null;
}

function writeText(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

function stripCppComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .replace(/\/\/[^\n]*/gu, '');
}

function buildModuleThreeSlotPackage(workspace, { moduleName, packageName, rootEntry, idl }) {
  const genOutRoot = join(workspace, `gen-${moduleName}`);
  const genRoot = join(genOutRoot, 'gen');
  const genRes = runGenerator({
    moduleName,
    outputRoot: genOutRoot,
    generatedRoot: genRoot,
    outputTarget: 'web',
  });
  assert.deepEqual(genRes.failures, [], `${moduleName} Web IDL 生成失败：${genRes.failures.join('; ')}`);

  const pkgRoot = join(workspace, 'node_modules', packageName);
  const tsDir = join(pkgRoot, 'ts');
  const jsDir = join(pkgRoot, 'js');
  const defaultTypesDir = join(pkgRoot, 'types/default');
  const webTypesDir = join(pkgRoot, 'types/web');
  mkdirSync(tsDir, { recursive: true });
  mkdirSync(jsDir, { recursive: true });
  mkdirSync(defaultTypesDir, { recursive: true });

  cpSync(join(genRoot, 'ts', moduleName), tsDir, { recursive: true });

  const batch = createTypeScriptCompilationBatch({ typescriptApi: ts });
  compileTypeScriptProject({
    tsconfigPath: join(tsDir, 'tsconfig.json'),
    typescriptApi: ts,
    compilationBatch: batch,
    compilerOptions: {
      rootDir: tsDir,
      outDir: jsDir,
      declarationDir: defaultTypesDir,
    },
  });

  const projection = projectWebDeclarationTree({
    defaultTypesDir,
    webTypesDir,
    unitIdls: [idl],
    rootUnit: moduleName,
  });

  const makeEntry = (stem) => ({
    'ofsl-web': { types: `./types/web/${stem}.d.ts`, default: `./js/${stem}.js` },
    browser: { types: `./types/web/${stem}.d.ts`, default: `./js/${stem}.js` },
    'openfsn-src': `./ts/${stem}.ts`,
    default: { types: `./types/default/${stem}.d.ts`, default: `./js/${stem}.js` },
  });

  writeText(
    join(pkgRoot, 'package.json'),
    `${JSON.stringify({
      name: packageName,
      version: idl.idlVersion ?? '2.2.0',
      type: 'module',
      peerDependencies: { typescript: '>=5.8.3' },
      exports: {
        '.': makeEntry(rootEntry),
        './package.json': './package.json',
      },
    }, null, 2)}\n`,
  );

  return { pkgRoot, projection };
}

function runConsumerTypeCheck(entryFile, customConditions) {
  const options = {
    target: ts.ScriptTarget.ES2022,
    lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts'],
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
    customConditions,
  };
  const host = ts.createCompilerHost(options);
  const program = ts.createProgram([entryFile], options, host);
  return ts.getPreEmitDiagnostics(program);
}

function formatDiagnostics(diagnostics) {
  return diagnostics
    .map((diag) => `TS${diag.code}: ${ts.flattenDiagnosticMessageText(diag.messageText, ' ')}`)
    .join('\n');
}

test('用例 1：静态验证 device_identity 绝对隔离红线（零 CBOR/COSE 代码与零 format_cbor/hardware_attestation 引用）', () => {
  const diDir = resolve(repoRoot, 'cpp/core/device_identity');
  const entries = readdirSync(diDir).filter((name) => /\.(h|hpp|cpp)$/u.test(name)).sort();
  assert.ok(entries.includes('device_identity_attestation.cpp'), '必须存在 device_identity_attestation.cpp');
  for (const name of entries) {
    const raw = readFileSync(join(diDir, name), 'utf8');
    const codeOnly = stripCppComments(raw);
    assert.equal(/\bformat_cbor\b/iu.test(codeOnly), false, `${name} 严禁引用 format_cbor`);
    assert.equal(/\b(?:cbor|cose)\b/iu.test(codeOnly), false, `${name} 严禁包含 CBOR/COSE 解析代码`);
    assert.equal(/hardware_attestation/iu.test(codeOnly), false, `${name} 严禁直接依赖 hardware_attestation`);
  }
});

test('用例 2：hardware_attestation Native P14 权限拒绝、短/全零 nonce 拒绝、30次/分限流与 WASM -5 验证', {
  skip: currentTarget() === null,
  timeout: 180_000,
}, (t) => {
  const target = currentTarget();
  const workDir = mkRepoTempDir(repoRoot, ['hardware-attestation'], 'native-and-wasm');
  writeText(
    join(workDir, 'README.md'),
    '# hardware_attestation 权限、限流与 WASM 兜底测试临时目录\n\n归属：hardwareAttestationAndIsolation.test.mjs；结束自动清理。\n',
  );
  try {
    const genOutRoot = join(workDir, 'gen-ha');
    const genRoot = join(genOutRoot, 'gen');
    const genRes = runGenerator({
      moduleName: 'hardware_attestation',
      outputRoot: genOutRoot,
      generatedRoot: genRoot,
      outputTarget: target,
    });
    assert.deepEqual(genRes.failures, [], `hardware_attestation C API 生成失败：${genRes.failures.join('; ')}`);
    const haCapi = resolve(genRoot, 'cpp/hardware_attestation/hardware_attestation_c_api.cpp');
    assert.ok(existsSync(haCapi), `缺少生成的 C API 胶水：${haCapi}`);

    const palSource = process.platform === 'win32'
      ? resolve(repoRoot, 'cpp/pal/hardware_attestation/windows/hardware_attestation_windows.cpp')
      : resolve(repoRoot, 'cpp/pal/hardware_attestation/linux/hardware_attestation_linux.cpp');

    const sources = [
      haCapi,
      resolve(repoRoot, 'cpp/core/hardware_attestation/hardware_attestation_core.cpp'),
      palSource,
      resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_context.cpp'),
      resolve(repoRoot, 'cpp/runtime/ofsn_debug.cpp'),
      resolve(repoRoot, 'tests/hardware/native/hardware_attestation_native_suite.cpp'),
    ];
    const incDirs = [
      resolve(repoRoot, 'cpp/c_api'),
      resolve(repoRoot, 'cpp/runtime'),
      resolve(repoRoot, 'cpp/core/hardware_attestation'),
      resolve(repoRoot, 'cpp/core/ofstd'),
      resolve(repoRoot, 'cpp/pal/hardware_attestation'),
    ];

    // 同步构造真实硬件证明签发探针：当宿主机具备 TPM 2.0 / PCP 时执行一次真实 attest 并输出 JSON，
    // 由 Node.js node:crypto 独立验真 TPM2_Quote 或 Windows PCP 硬件签名；无硬件时须诚实返回 ATTEST_UNAVAILABLE。
    const probeCpp = join(workDir, 'hw_attest_live_probe.cpp');
    writeText(probeCpp, [
      '#include "ofsn_hardware_attestation.h"',
      '#include "ofsn_context.h"',
      '#include <cstdint>',
      '#include <cstdio>',
      '#include <cstring>',
      'int main() {',
      '  ofsn_context_t* ctx = nullptr;',
      '  const char* p = "[\\"hardware.attest\\"]";',
      '  if (ofsn_context_create_from_json(reinterpret_cast<const std::uint8_t*>(p), std::strlen(p), &ctx) != OFSN_OK) return 1;',
      '  std::uint8_t capBuf[2048]{}; std::uint64_t capLen = 0;',
      '  if (ofsn_hardware_attestation_get_capabilities(ctx, capBuf, sizeof(capBuf), &capLen) != OFSN_OK) return 2;',
      '  std::printf("CAPS:%.*s\\n", static_cast<int>(capLen), reinterpret_cast<const char*>(capBuf));',
      '  const char* req = "{\\"nonceHex\\":\\"a1b2c3d4e5f60718293a4b5c6d7e8f90\\",\\"fingerprintDigestHex\\":\\"11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff\\",\\"principalId\\":\\"u1\\",\\"appId\\":\\"app1\\",\\"keyVersion\\":1,\\"sessionContext\\":\\"sess-live\\",\\"includeRawCbor\\":false}";',
      '  std::uint8_t outBuf[8192]{}; std::uint64_t outLen = 0;',
      '  const ofsn_status_t st = ofsn_hardware_attestation_sign(ctx, reinterpret_cast<const std::uint8_t*>(req), std::strlen(req), outBuf, sizeof(outBuf), &outLen);',
      '  std::printf("STATUS:%d\\n", static_cast<int>(st));',
      '  if (st == OFSN_OK) std::printf("EVIDENCE:%.*s\\n", static_cast<int>(outLen), reinterpret_cast<const char*>(outBuf));',
      '  ofsn_context_destroy(ctx);',
      '  return (st == OFSN_OK || st == OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_UNAVAILABLE) ? 0 : 3;',
      '}',
      '',
    ].join('\n'));

    const verifyLiveAttestOutput = (stdout) => {
      const capsMatch = /^CAPS:(\{.*\})$/mu.exec(stdout);
      if (capsMatch) t.diagnostic(`hardware_attestation CAPS: ${capsMatch[1]}`);
      const statusMatch = /^STATUS:(-?\d+)$/mu.exec(stdout);
      assert.ok(statusMatch, `硬件证明探针缺少 STATUS 输出：\n${stdout}`);
      const st = Number(statusMatch[1]);
      if (st === 0) {
        const evMatch = /^EVIDENCE:(\{.*\})$/mu.exec(stdout);
        assert.ok(evMatch, `硬件证明返回 OK 但缺少 EVIDENCE JSON：\n${stdout}`);
        const ev = JSON.parse(evMatch[1]);
        assert.equal(ev.schemaVersion, 'ofsl.attest.v1');
        assert.equal(ev.attestationLevel, 4, '真实 TPM/PCP 证明等级必须为 HARDWARE_TPM (4)');
        assert.equal(ev.signatureAlgorithm, 'ECDSA_P256_SHA256');
        const claims = JSON.parse(ev.hardwareClaimsJson);
        t.diagnostic(
          `hardware_attestation LIVE OK: providerKind=${ev.providerKind} level=${ev.attestationLevel} `
          + `signingMode=${claims.signingMode} hasQuote=${Boolean(ev.hardwareQuoteHex)} ekCert=${claims.ekCertPresent}`,
        );
        assert.ok(typeof claims.akPublicKeySpkiBase64 === 'string' && claims.akPublicKeySpkiBase64.length > 0, '缺少 akPublicKeySpkiBase64');
        const akPub = createPublicKey({
          key: Buffer.from(claims.akPublicKeySpkiBase64, 'base64'),
          format: 'der',
          type: 'spki',
        });
        const sigBuf = Buffer.from(ev.signatureHex, 'hex');
        if (ev.hardwareQuoteHex) {
          const quoteBuf = Buffer.from(ev.hardwareQuoteHex, 'hex');
          assert.equal(quoteBuf.subarray(0, 4).toString('hex'), 'ff544347', 'TPMS_ATTEST magic 必须为 ff544347');
          assert.equal(cryptoVerify('sha256', quoteBuf, akPub, sigBuf), true, 'Node crypto 验真真实 TPM2_Quote 签名失败');
        } else {
          const digestBuf = Buffer.from(claims.bindingDigestHex, 'hex');
          assert.equal(cryptoVerify('sha256', digestBuf, akPub, sigBuf), true, 'Node crypto 验真真实 Windows PCP 硬件签名失败');
        }
      } else {
        assert.equal(st, -63001, `无硬件时必须诚实返回 ATTEST_UNAVAILABLE (-63001)，实际 ${st}`);
      }
    };

    // 同步构造极简 WASM PAL -5 验证驱动，确保 WASM PAL 入口固定返回 OFSN_ERR_NOT_SUPPORTED (-5)。
    const wasmCheckCpp = join(workDir, 'wasm_pal_check.cpp');
    writeText(wasmCheckCpp, [
      '#include "hardware_attestation_pal.hpp"',
      '#include <cstdio>',
      'int main() {',
      '  ofsl::pal::hardware_attestation::PalCapabilities caps{};',
      '  ofsl::pal::hardware_attestation::PalAttestationInput in{};',
      '  ofsl::pal::hardware_attestation::PalAttestationOutput out{};',
      '  std::uint64_t len = 123;',
      '  if (ofsl::pal::hardware_attestation::probe_platform_capabilities(&caps) != OFSN_ERR_NOT_SUPPORTED) return 1;',
      '  if (ofsl::pal::hardware_attestation::execute_platform_attestation(in, &out) != OFSN_ERR_NOT_SUPPORTED) return 2;',
      '  if (ofsl::pal::hardware_attestation::query_capabilities_json(nullptr, 0, &len) != OFSN_ERR_NOT_SUPPORTED || len != 0) return 3;',
      '  if (ofsl::pal::hardware_attestation::generate_attestation_json(nullptr, 0, nullptr, 0, &len) != OFSN_ERR_NOT_SUPPORTED || len != 0) return 4;',
      '  std::printf("HARDWARE_ATTESTATION_WASM_PAL_MINUS5_OK\\n");',
      '  return 0;',
      '}',
      '',
    ].join('\n'));

    if (process.platform === 'win32') {
      const tools = resolveNativeTools();
      const toolchain = resolveNativeCmakeToolchain({ vcvars: tools.vcvars, cwd: repoRoot });
      const objDir = join(workDir, 'obj-native');
      mkdirSync(objDir, { recursive: true });
      const exePath = join(workDir, 'hardware_attestation_native_suite.exe');
      const compile = runTestProcess(
        toolchain.compiler,
        [
          '/nologo', '/std:c++20', '/EHsc', '/O2', '/MT', '/utf-8', '/DNOMINMAX',
          ...incDirs.map((d) => `/I${d}`),
          ...sources,
          `/Fo${objDir}\\`, `/Fe${exePath}`,
          '/link', 'ncrypt.lib', 'crypt32.lib', 'bcrypt.lib', 'kernel32.lib',
        ],
        { cwd: repoRoot, env: toolchain.executionEnvironment, encoding: 'utf8', timeout: 120_000 },
      );
      assert.equal(compile.error, undefined, `编译 Native 套件异常：${compile.error?.message}`);
      assert.equal(compile.status, 0, `编译 Native 套件失败：\n${compile.stdout ?? ''}\n${compile.stderr ?? ''}`);

      const run = runTestProcess(exePath, [], { cwd: workDir, env: toolchain.executionEnvironment, encoding: 'utf8', timeout: 60_000 });
      assert.equal(run.error, undefined, `运行 Native 套件异常：${run.error?.message}`);
      assert.equal(run.status, 0, `运行 Native 套件失败：\n${run.stdout ?? ''}\n${run.stderr ?? ''}`);
      assert.match(run.stdout ?? '', /HARDWARE_ATTESTATION_NATIVE_SUITE_OK/u);

      const probeExe = join(workDir, 'hw_attest_live_probe.exe');
      const probeObjDir = join(workDir, 'obj-probe');
      mkdirSync(probeObjDir, { recursive: true });
      const probeSources = [...sources.slice(0, -1), probeCpp];
      const compileProbe = runTestProcess(
        toolchain.compiler,
        [
          '/nologo', '/std:c++20', '/EHsc', '/O2', '/MT', '/utf-8', '/DNOMINMAX',
          ...incDirs.map((d) => `/I${d}`),
          ...probeSources,
          `/Fo${probeObjDir}\\`, `/Fe${probeExe}`,
          '/link', 'ncrypt.lib', 'crypt32.lib', 'bcrypt.lib', 'kernel32.lib',
        ],
        { cwd: repoRoot, env: toolchain.executionEnvironment, encoding: 'utf8', timeout: 120_000 },
      );
      assert.equal(compileProbe.status, 0, `编译硬件证明探针失败：\n${compileProbe.stdout ?? ''}\n${compileProbe.stderr ?? ''}`);
      const runProbe = runTestProcess(probeExe, [], { cwd: workDir, env: toolchain.executionEnvironment, encoding: 'utf8', timeout: 60_000 });
      assert.equal(runProbe.status, 0, `运行硬件证明探针失败：\n${runProbe.stdout ?? ''}\n${runProbe.stderr ?? ''}`);
      verifyLiveAttestOutput(runProbe.stdout ?? '');

      const wasmExe = join(workDir, 'wasm_pal_check.exe');
      const wasmObjDir = join(workDir, 'obj-wasm-pal');
      mkdirSync(wasmObjDir, { recursive: true });
      const compileWasmPal = runTestProcess(
        toolchain.compiler,
        [
          '/nologo', '/std:c++20', '/EHsc', '/O2', '/MT', '/utf-8', '/DNOMINMAX',
          ...incDirs.map((d) => `/I${d}`),
          resolve(repoRoot, 'cpp/pal/hardware_attestation/wasm/hardware_attestation_wasm.cpp'),
          wasmCheckCpp,
          `/Fo${wasmObjDir}\\`, `/Fe${wasmExe}`,
        ],
        { cwd: repoRoot, env: toolchain.executionEnvironment, encoding: 'utf8', timeout: 60_000 },
      );
      assert.equal(compileWasmPal.status, 0, `WASM PAL 编译失败：\n${compileWasmPal.stdout ?? ''}\n${compileWasmPal.stderr ?? ''}`);
      const runWasmPal = runTestProcess(wasmExe, [], { cwd: workDir, env: toolchain.executionEnvironment, encoding: 'utf8', timeout: 30_000 });
      assert.equal(runWasmPal.status, 0, `WASM PAL 运行失败：\n${runWasmPal.stdout ?? ''}\n${runWasmPal.stderr ?? ''}`);
      assert.match(runWasmPal.stdout ?? '', /HARDWARE_ATTESTATION_WASM_PAL_MINUS5_OK/u);
    } else {
      const exePath = join(workDir, 'hardware_attestation_native_suite');
      const compile = runTestProcess(
        'c++',
        ['-std=c++20', '-O2', '-pthread', ...incDirs.map((d) => `-I${d}`), ...sources, '-o', exePath],
        { cwd: repoRoot, encoding: 'utf8', timeout: 120_000 },
      );
      assert.equal(compile.status, 0, `Linux 编译失败：\n${compile.stdout ?? ''}\n${compile.stderr ?? ''}`);
      const run = runTestProcess(exePath, [], { cwd: workDir, encoding: 'utf8', timeout: 60_000 });
      assert.equal(run.status, 0, `Linux 运行失败：\n${run.stdout ?? ''}\n${run.stderr ?? ''}`);
      assert.match(run.stdout ?? '', /HARDWARE_ATTESTATION_NATIVE_SUITE_OK/u);

      const probeExe = join(workDir, 'hw_attest_live_probe');
      const probeSources = [...sources.slice(0, -1), probeCpp];
      const compileProbe = runTestProcess(
        'c++',
        ['-std=c++20', '-O2', '-pthread', ...incDirs.map((d) => `-I${d}`), ...probeSources, '-o', probeExe],
        { cwd: repoRoot, encoding: 'utf8', timeout: 120_000 },
      );
      assert.equal(compileProbe.status, 0, `Linux 硬件证明探针编译失败：\n${compileProbe.stdout ?? ''}\n${compileProbe.stderr ?? ''}`);
      const runProbe = runTestProcess(probeExe, [], { cwd: workDir, encoding: 'utf8', timeout: 60_000 });
      assert.equal(runProbe.status, 0, `Linux 硬件证明探针运行失败：\n${runProbe.stdout ?? ''}\n${runProbe.stderr ?? ''}`);
      verifyLiveAttestOutput(runProbe.stdout ?? '');

      const wasmExe = join(workDir, 'wasm_pal_check');
      const compileWasmPal = runTestProcess(
        'c++',
        [
          '-std=c++20', '-O2', ...incDirs.map((d) => `-I${d}`),
          resolve(repoRoot, 'cpp/pal/hardware_attestation/wasm/hardware_attestation_wasm.cpp'),
          wasmCheckCpp, '-o', wasmExe,
        ],
        { cwd: repoRoot, encoding: 'utf8', timeout: 60_000 },
      );
      assert.equal(compileWasmPal.status, 0, `WASM PAL 编译失败：\n${compileWasmPal.stdout ?? ''}\n${compileWasmPal.stderr ?? ''}`);
      const runWasmPal = runTestProcess(wasmExe, [], { cwd: workDir, encoding: 'utf8', timeout: 30_000 });
      assert.equal(runWasmPal.status, 0, `WASM PAL 运行失败：\n${runWasmPal.stdout ?? ''}\n${runWasmPal.stderr ?? ''}`);
      assert.match(runWasmPal.stdout ?? '', /HARDWARE_ATTESTATION_WASM_PAL_MINUS5_OK/u);
    }
  } finally {
    cleanupRepoTempDir(repoRoot, workDir);
  }
});

test('用例 3：hardware_attestation 在 Web 类型槽触发精确 TS2684，device_identity.verifyAttestation 全 4 槽 0 错误通过', {
  timeout: 120_000,
}, () => {
  assert.match(ts.version, /^5\.9\./u, `必须锁定受管 TypeScript 5.9.x（实际：${ts.version}）`);

  const workspace = mkRepoTempDir(repoRoot, ['hardware-attestation'], 'web-ts2684');
  writeText(
    join(workspace, 'README.md'),
    '# hardware_attestation Web TS2684 负测临时目录\n\n归属：hardwareAttestationAndIsolation.test.mjs；结束自动清理。\n',
  );
  try {
    const srcRuntime = resolve(repoRoot, 'packages/ofsl-runtime');
    const dstRuntime = join(workspace, 'node_modules/@openfsn/ofsl-runtime');
    mkdirSync(dstRuntime, { recursive: true });
    cpSync(join(srcRuntime, 'package.json'), join(dstRuntime, 'package.json'));
    cpSync(join(srcRuntime, 'dist'), join(dstRuntime, 'dist'), { recursive: true });

    const haIdl = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/idl/hardware_attestation/hardware_attestation.json'), 'utf8'));
    const diIdl = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/idl/device_identity/device_identity.json'), 'utf8'));

    const haBuild = buildModuleThreeSlotPackage(workspace, {
      moduleName: 'hardware_attestation',
      packageName: '@openfsn/ofsl-hardware-attestation',
      rootEntry: 'HardwareAttestation',
      idl: haIdl,
    });
    const diBuild = buildModuleThreeSlotPackage(workspace, {
      moduleName: 'device_identity',
      packageName: '@openfsn/ofsl-device-identity',
      rootEntry: 'DeviceIdentity',
      idl: diIdl,
    });

    assert.ok(haBuild.projection.transformedFiles >= 1, 'hardware_attestation 必须注入 Web unsupported 约束');
    assert.equal(diBuild.projection.transformedFiles, 0, 'device_identity 不得注入 Web unsupported 约束');

    writeText(
      join(workspace, 'package.json'),
      JSON.stringify({ name: 'hw-attest-web-consumer', private: true, type: 'module' }),
    );

    const haConsumer = join(workspace, 'consumer-ha-web.ts');
    writeText(haConsumer, [
      'import type { OfslContext } from "@openfsn/ofsl-runtime";',
      'import { HardwareAttestation, type HardwareAttestationRequest } from "@openfsn/ofsl-hardware-attestation";',
      '',
      'export async function callHardwareAttest(ctx: OfslContext) {',
      '  const req: HardwareAttestationRequest = {',
      '    nonceHex: "a1b2c3d4e5f60718293a4b5c6d7e8f90",',
      '    fingerprintDigestHex: "1".repeat(64),',
      '    principalId: "user-1",',
      '    appId: "app-1",',
      '    keyVersion: 1,',
      '    sessionContext: "session-1",',
      '    includeRawCbor: false,',
      '  };',
      '  await HardwareAttestation.getCapabilities(ctx);',
      '  await HardwareAttestation.attest(ctx, req);',
      '}',
      '',
    ].join('\n'));

    const haFuncs = haIdl.services.HardwareAttestation.functions;
    const expectedReasons = [
      haFuncs.getCapabilities.attributes.targetSupport.webReason,
      haFuncs.attest.attributes.targetSupport.webReason,
    ];

    for (const condition of ['ofsl-web', 'browser']) {
      const diags = runConsumerTypeCheck(haConsumer, [condition]);
      const ts2684 = diags.filter((diag) => diag.code === 2684);
      assert.equal(ts2684.length, 2, `${condition} 下必须精确触发 2 处 TS2684：\n${formatDiagnostics(diags)}`);
      assert.equal(diags.length, 2, `${condition} 下不得出现其他类型错误：\n${formatDiagnostics(diags)}`);
      const texts = ts2684.map((diag) => ts.flattenDiagnosticMessageText(diag.messageText, '\n'));
      for (let i = 0; i < expectedReasons.length; i += 1) {
        assert.ok(texts[i].includes('不支持 Web 目标：'), `${condition} 缺少不支持提示：${texts[i]}`);
        assert.ok(texts[i].includes(expectedReasons[i]), `${condition} 缺少 webReason：${texts[i]}`);
      }
    }

    for (const conditions of [[], ['openfsn-src']]) {
      const diags = runConsumerTypeCheck(haConsumer, conditions);
      assert.equal(diags.length, 0, `default/src 条件下 hardware_attestation 必须 0 错误：\n${formatDiagnostics(diags)}`);
    }

    const diConsumer = join(workspace, 'consumer-di-verify-attest.ts');
    writeText(diConsumer, [
      'import {',
      '  AttestationVerificationLevel,',
      '  DeviceIdentity,',
      '  type AttestationVerificationInput,',
      '  type AttestationVerificationPolicy,',
      '} from "@openfsn/ofsl-device-identity";',
      '',
      'export async function callVerifyAttestation() {',
      '  const input: AttestationVerificationInput = {',
      '    schemaVersion: "ofsl.attest.v1",',
      '    attestationLevel: AttestationVerificationLevel.TRUSTED_ENVIRONMENT,',
      '    issuedAtUnixSec: 1767000000n,',
      '    nonceHex: "a1b2c3d4e5f60718293a4b5c6d7e8f90",',
      '    fingerprintDigestHex: "1".repeat(64),',
      '    principalId: "u1",',
      '    appId: "a1",',
      '    keyVersion: 1,',
      '    sessionContext: "s1",',
      '    signatureHex: "00",',
      '    signatureAlgorithm: "ECDSA_P256_SHA256",',
      '    certificateChainPem: [],',
      '    certificateChainDerBase64: [],',
      '    hardwareQuoteHex: null,',
      '    hardwareClaimsJson: "{}",',
      '  };',
      '  const policy: AttestationVerificationPolicy = {',
      '    trustedRootCaPems: [],',
      '    authoritativeNowUnixSec: 1767000000n,',
      '    minAcceptedTimestampUnixSec: 1766999000n,',
      '    maxClockSkewSec: 300,',
      '    revokedSerialHexList: [],',
      '    revokedSpkiSha256HexList: [],',
      '    minSecurityLevel: AttestationVerificationLevel.TRUSTED_ENVIRONMENT,',
      '    expectedNonceHex: input.nonceHex,',
      '    expectedFingerprintDigestHex: input.fingerprintDigestHex,',
      '    expectedPrincipalId: "u1",',
      '    expectedAppId: "a1",',
      '    minKeyVersion: 1,',
      '    expectedSessionContext: "s1",',
      '  };',
      '  return DeviceIdentity.verifyAttestation(input, policy);',
      '}',
      '',
    ].join('\n'));

    for (const conditions of [[], ['openfsn-src'], ['ofsl-web'], ['browser']]) {
      const diags = runConsumerTypeCheck(diConsumer, conditions);
      assert.equal(diags.length, 0, `device_identity.verifyAttestation 在全槽必须 0 错误：\n${formatDiagnostics(diags)}`);
    }
  } finally {
    cleanupRepoTempDir(repoRoot, workspace);
  }
});
