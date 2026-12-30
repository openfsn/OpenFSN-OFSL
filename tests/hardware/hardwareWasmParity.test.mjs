// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave2-hardware-pkg-and-seal
// v2.21 hardware 与 device_identity 真实 Web/WASM 产物增量验收及 P5 同向量闭环测试：
// 验证 ofsl_hardware.wasm 缺权 -9 / 持权 -5（6 维 Web 合同）与 ofsl_device_identity.wasm 纯计算全向量一致性。
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { configureOfslRuntime, loadOfslWasm, OFSLError } from '@openfsn/ofsl-runtime';

import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { resolveModuleBinaryUnit } from '../../scripts/generator/load-sdk-targets.mjs';
import { readRepositoryVersion } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { compileTypeScriptProject, createTypeScriptCompilationBatch } from '../../scripts/sdk/typeScriptCompiler.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const utf8Encoder = new TextEncoder();

const OFSN_ERR_INVALID_ARG = -2;
const OFSN_ERR_NOT_SUPPORTED = -5;
const OFSN_ERR_PERMISSION_DENIED = -9;

function findBuiltWasmArtifact(unitName) {
  const binaryUnit = resolveModuleBinaryUnit(unitName, { rootDir: repoRoot });
  const wasmNames = [...new Set([binaryUnit, unitName])];
  const candidates = [];

  const defaultLayout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: 'web' });
  for (const wasmName of wasmNames) {
    candidates.push({
      binaryUnit,
      wasmPath: resolve(defaultLayout.paths.generated, `wasm/${wasmName}/${wasmName}.wasm`),
      gluePath: resolve(defaultLayout.paths.generated, `wasm/${wasmName}/${wasmName}.js`),
    });
  }

  const repositoryVersion = readRepositoryVersion({ sourceRoot: repoRoot });
  const buildWebRoot = resolve(repoRoot, 'build/web');
  if (existsSync(buildWebRoot)) {
    for (const entry of readdirSync(buildWebRoot, { withFileTypes: true })) {
      if (entry.isDirectory() && (entry.name.startsWith(`${repositoryVersion}-`) || entry.name.startsWith(`dev-${repositoryVersion}`))) {
        for (const wasmName of wasmNames) {
          candidates.push({
            binaryUnit,
            wasmPath: resolve(buildWebRoot, entry.name, `gen/wasm/${wasmName}/${wasmName}.wasm`),
            gluePath: resolve(buildWebRoot, entry.name, `gen/wasm/${wasmName}/${wasmName}.js`),
          });
        }
      }
    }
  }

  const pkgSubdir = unitName.replaceAll('_', '-');
  const distWasmDir = resolve(repoRoot, `dist/web/dev-${repositoryVersion}/openfsn_modules/openfsn/ofsl-${pkgSubdir}/wasm`);
  for (const wasmName of wasmNames) {
    candidates.push({
      binaryUnit,
      wasmPath: resolve(distWasmDir, `${wasmName}.wasm`),
      gluePath: resolve(distWasmDir, `${wasmName}.wasm.js`),
    });
    candidates.push({
      binaryUnit,
      wasmPath: resolve(distWasmDir, `${wasmName}.wasm`),
      gluePath: resolve(distWasmDir, `${wasmName}.js`),
    });
  }

  const existing = candidates
    .filter((item) => existsSync(item.wasmPath) && existsSync(item.gluePath))
    .sort((left, right) => statSync(right.wasmPath).mtimeMs - statSync(left.wasmPath).mtimeMs);
  return existing[0] ?? null;
}

function compileUnitJsSdk(workspace, { unitName, entryFile, compilationBatch }) {
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: 'web' });
  let sourceTsDir = resolve(layout.paths.generated, 'ts', unitName);
  if (!existsSync(resolve(sourceTsDir, 'tsconfig.json'))) {
    const genOutRoot = join(workspace, `gen-${unitName}`);
    const genRoot = join(genOutRoot, 'gen');
    const genRes = runGenerator({
      moduleName: unitName,
      outputRoot: genOutRoot,
      generatedRoot: genRoot,
      outputTarget: 'web',
    });
    assert.deepEqual(genRes.failures, [], `${unitName} TS SDK 生成失败：${genRes.failures.join('; ')}`);
    sourceTsDir = join(genRoot, 'ts', unitName);
  }

  const pkgDir = join(workspace, 'sdk', unitName);
  const tsDir = join(pkgDir, 'ts');
  const jsDir = join(pkgDir, 'js');
  const dtsDir = join(pkgDir, 'types');
  mkdirSync(tsDir, { recursive: true });
  mkdirSync(jsDir, { recursive: true });
  mkdirSync(dtsDir, { recursive: true });
  cpSync(sourceTsDir, tsDir, { recursive: true });

  // 故意不在 workspace 放重复的 @openfsn/ofsl-runtime，确保动态加载的公开 SDK 与测试共享同一 Runtime 单例。
  writeFileSync(join(pkgDir, 'package.json'), `${JSON.stringify({ type: 'module' }, null, 2)}\n`, 'utf8');

  compileTypeScriptProject({
    tsconfigPath: join(tsDir, 'tsconfig.json'),
    typescriptApi: ts,
    compilationBatch,
    compilerOptions: {
      rootDir: tsDir,
      outDir: jsDir,
      declarationDir: dtsDir,
    },
  });

  return resolve(jsDir, entryFile);
}

async function expectOfslErrorCode(promise, expectedCode, label) {
  await assert.rejects(
    promise,
    (err) => {
      assert.ok(err instanceof OFSLError, `${label} 必须抛出 OFSLError（实际：${String(err)}）`);
      assert.equal(
        err.code,
        expectedCode,
        `${label} 错误码不匹配（预期 ${expectedCode}，实际 ${err.code}：${err.message}）`,
      );
      return true;
    },
    `${label} 未按预期拒绝`,
  );
}

function makeComp(kind, digestHex, weight, uniqueSignal, degraded, sourceTag) {
  return { kind, digestHex, weight, uniqueSignal, degraded, sourceTag };
}

function makeSnap(confidence, insufficientEntropy, uniqueSignalCount, totalWeight, tpmAvailable, tpmRateLimited, componentDigests) {
  return {
    schemaVersion: 'ofsl.fp.v1',
    blacklistVersion: '2026.12.v1',
    confidence,
    insufficientEntropy,
    uniqueSignalCount,
    totalWeight,
    tpmAvailable,
    tpmRateLimited,
    componentDigests,
  };
}

test('v2.21 hardware 与 device_identity 真实 WASM 产物 Web 合同与 P5 同向量闭环', { timeout: 120_000 }, async () => {
  const hwBinaryUnit = resolveModuleBinaryUnit('hardware', { rootDir: repoRoot });
  const diBinaryUnit = resolveModuleBinaryUnit('device_identity', { rootDir: repoRoot });
  assert.equal(hwBinaryUnit, 'ofsl_hardware', 'hardware 必须映射到 binaryUnit=ofsl_hardware');
  assert.equal(diBinaryUnit, 'ofsl_device_identity', 'device_identity 必须映射到 binaryUnit=ofsl_device_identity');

  const hwArtifact = findBuiltWasmArtifact('hardware');
  const diArtifact = findBuiltWasmArtifact('device_identity');
  assert.ok(hwArtifact, '未找到已构建的 ofsl_hardware.wasm 产物，请先执行 Web 增量构建');
  assert.ok(diArtifact, '未找到已构建的 ofsl_device_identity.wasm 产物，请先执行 Web 增量构建');

  const hwRawFactory = (await import(pathToFileURL(hwArtifact.gluePath).href)).default;
  const diRawFactory = (await import(pathToFileURL(diArtifact.gluePath).href)).default;
  const hwWasmBytes = readFileSync(hwArtifact.wasmPath);
  const diWasmBytes = readFileSync(diArtifact.wasmPath);

  configureOfslRuntime({
    moduleFactories: {
      hardware: () => hwRawFactory({ wasmBinary: hwWasmBytes }),
      device_identity: () => diRawFactory({ wasmBinary: diWasmBytes }),
    },
  });

  const workspace = mkRepoTempDir(repoRoot, ['hardware-v221'], 'wasm-parity');
  writeFileSync(
    join(workspace, 'README.md'),
    '# v2.21 hardware/device_identity WASM P5 同向量测试临时目录\n\n归属：hardwareWasmParity.test.mjs，测试结束自动清理。\n',
    'utf8',
  );

  let hwWasm = null;
  let diWasm = null;
  try {
    const batch = createTypeScriptCompilationBatch({ typescriptApi: ts });
    const hwEntryPath = compileUnitJsSdk(workspace, { unitName: 'hardware', entryFile: 'Hardware.js', compilationBatch: batch });
    const diEntryPath = compileUnitJsSdk(workspace, { unitName: 'device_identity', entryFile: 'DeviceIdentity.js', compilationBatch: batch });

    const hwSdk = await import(pathToFileURL(hwEntryPath).href);
    const diSdk = await import(pathToFileURL(diEntryPath).href);
    const { Hardware, Identifier, IdentifierKind } = hwSdk;
    const { DeviceIdentity, FingerprintConfidence, HardwareComponentKind } = diSdk;

    hwWasm = await loadOfslWasm('hardware', { binaryUnit: hwBinaryUnit });
    diWasm = await loadOfslWasm('device_identity', { binaryUnit: diBinaryUnit });

    // =========================================================================
    // 第一部分：hardware WASM (ofsl_hardware) 缺权 -9 优先与持权 -5（Web 6 维合同）
    // =========================================================================
    const scopeSalt = new Uint8Array(32);
    for (let i = 0; i < 32; i += 1) scopeSalt[i] = (0x11 + i * 5) & 0xFF;

    const fpOptions = { includeDeepSignals: true, includeTpm: true, maxAgeMs: 0 };
    const emptyCtx = await hwWasm.createContext([]);
    const partialCtx = await hwWasm.createContext(['hardware.inventory.read']);
    const fullCtx = await hwWasm.createContext([
      'hardware.inventory.read',
      'hardware.inventory.deep.read',
      'hardware.integrity.read',
      'hardware.fingerprint.read',
      'hardware.identifier.raw.read',
    ]);

    try {
      // 1A. 缺权调用全部 5 个新方法必须优先触发 C glue OFSN_ERR_PERMISSION_DENIED (-9)
      await expectOfslErrorCode(Hardware.inventory(emptyCtx, null), OFSN_ERR_PERMISSION_DENIED, 'Hardware.inventory 缺权');
      await expectOfslErrorCode(Hardware.inventoryDeep(emptyCtx, null), OFSN_ERR_PERMISSION_DENIED, 'Hardware.inventoryDeep 缺权');
      await expectOfslErrorCode(Hardware.integritySignals(emptyCtx, null), OFSN_ERR_PERMISSION_DENIED, 'Hardware.integritySignals 缺权');
      await expectOfslErrorCode(Hardware.fingerprint(emptyCtx, scopeSalt, fpOptions), OFSN_ERR_PERMISSION_DENIED, 'Hardware.fingerprint 缺权');
      await expectOfslErrorCode(Identifier.list(emptyCtx, [IdentifierKind.OS_MACHINE_ID], null), OFSN_ERR_PERMISSION_DENIED, 'Identifier.list 缺权');

      // 交叉权限核验：仅持 inventory.read 调用 inventoryDeep 仍须 -9，调用 inventory 则进入 PAL 返回 -5
      await expectOfslErrorCode(Hardware.inventoryDeep(partialCtx, null), OFSN_ERR_PERMISSION_DENIED, 'Hardware.inventoryDeep 跨权限');
      await expectOfslErrorCode(Hardware.inventory(partialCtx, null), OFSN_ERR_NOT_SUPPORTED, 'Hardware.inventory 单权限 Web -5');

      // 1B. 持对应 hardware.* 权限调用全部 5 个新方法均须按 6 维 Web 合同返回 OFSN_ERR_NOT_SUPPORTED (-5)
      await expectOfslErrorCode(Hardware.inventory(fullCtx, null), OFSN_ERR_NOT_SUPPORTED, 'Hardware.inventory 持权 Web -5');
      await expectOfslErrorCode(Hardware.inventoryDeep(fullCtx, null), OFSN_ERR_NOT_SUPPORTED, 'Hardware.inventoryDeep 持权 Web -5');
      await expectOfslErrorCode(Hardware.integritySignals(fullCtx, null), OFSN_ERR_NOT_SUPPORTED, 'Hardware.integritySignals 持权 Web -5');
      await expectOfslErrorCode(Hardware.fingerprint(fullCtx, scopeSalt, fpOptions), OFSN_ERR_NOT_SUPPORTED, 'Hardware.fingerprint 持权 Web -5');
      await expectOfslErrorCode(
        Identifier.list(fullCtx, [IdentifierKind.OS_MACHINE_ID], null),
        OFSN_ERR_NOT_SUPPORTED,
        'Identifier.list 持权 Web -5',
      );
    } finally {
      await emptyCtx.destroy();
      await partialCtx.destroy();
      await fullCtx.destroy();
    }

    // =========================================================================
    // 第二部分：device_identity WASM (ofsl_device_identity) P5 同向量闭环
    // =========================================================================
    const h1 = '1'.repeat(64);
    const h2 = '2'.repeat(64);
    const h3 = '3'.repeat(64);
    const h4 = '4'.repeat(64);
    const h4Alt = 'a'.repeat(64);
    const h1Alt = 'b'.repeat(64);

    // 向量 1：正常高置信度快照（TPM_EK_DIGEST + SYSTEM_SERIAL + DISK_SERIAL）
    const highSnap = makeSnap(FingerprintConfidence.HIGH, false, 3, 75, true, false, [
      makeComp(HardwareComponentKind.TPM_EK_DIGEST, h1, 35, true, false, 'tpm'),
      makeComp(HardwareComponentKind.SYSTEM_SERIAL, h2, 25, true, false, 'sys'),
      makeComp(HardwareComponentKind.DISK_SERIAL, h4, 15, true, false, 'dsk'),
    ]);
    const evHigh = await DeviceIdentity.evaluate(highSnap);
    assert.equal(evHigh.valid, true, '高置信度快照必须 valid=true');
    assert.equal(evHigh.confidence, FingerprintConfidence.HIGH, '高置信度快照 confidence=HIGH(3)');
    assert.equal(evHigh.insufficientEntropy, false, '高置信度快照 insufficientEntropy=false');
    assert.equal(evHigh.uniqueSignalCount, 3, '高置信度快照 uniqueSignalCount=3');
    assert.equal(evHigh.totalWeight, 75, '高置信度快照 totalWeight=75 (35+25+15)');
    assert.equal(evHigh.validComponentCount, 3, '高置信度快照 validComponentCount=3');
    assert.equal(evHigh.tpmPresent, true, '高置信度快照 tpmPresent=true');
    assert.deepEqual(evHigh.reasons, [], '高置信度快照无降级原因');

    // 向量 2：权重防篡改向量（伪造 weight=9999 / totalWeight=99999 / confidence=LOW）
    const tamperedSnap = makeSnap(FingerprintConfidence.LOW, true, 0, 99999, false, false, [
      makeComp(HardwareComponentKind.SYSTEM_SERIAL, h2, 9999, false, false, 'sys'),
      makeComp(HardwareComponentKind.MAINBOARD_SERIAL, h3, 9999, false, false, 'brd'),
    ]);
    const evTampered = await DeviceIdentity.evaluate(tamperedSnap);
    assert.equal(evTampered.valid, true, '防篡改重算后 valid=true');
    assert.equal(evTampered.totalWeight, 45, '防篡改重算 totalWeight 必须纠正为权威权重 45 (25+20)');
    assert.equal(evTampered.uniqueSignalCount, 2, '防篡改重算 uniqueSignalCount=2');
    assert.equal(evTampered.confidence, FingerprintConfidence.HIGH, '防篡改重算 confidence=HIGH(3)');
    assert.equal(evTampered.insufficientEntropy, false, '防篡改重算 insufficientEntropy=false');

    // 向量 2B：置信度阈值状态机回归（U=2,W=25 -> MEDIUM(2)；U=2,W=40 -> HIGH(3)）
    const w25Snap = makeSnap(FingerprintConfidence.HIGH, false, 2, 25, false, false, [
      makeComp(HardwareComponentKind.DISK_SERIAL, h4, 15, true, false, 'dsk'),
      makeComp(HardwareComponentKind.PERMANENT_MAC, h1, 10, true, false, 'mac'),
    ]);
    const evW25 = await DeviceIdentity.evaluate(w25Snap);
    assert.equal(evW25.valid, true, 'U=2,W=25 必须 valid=true');
    assert.equal(evW25.uniqueSignalCount, 2, 'U=2,W=25 uniqueSignalCount=2');
    assert.equal(evW25.totalWeight, 25, 'U=2,W=25 totalWeight=25');
    assert.equal(evW25.confidence, FingerprintConfidence.MEDIUM, 'U=2,W=25 必须判定 MEDIUM(2) 而非 HIGH(3)');

    const w40Snap = makeSnap(FingerprintConfidence.MEDIUM, false, 2, 40, false, false, [
      makeComp(HardwareComponentKind.SYSTEM_SERIAL, h2, 25, true, false, 'sys'),
      makeComp(HardwareComponentKind.DISK_SERIAL, h4, 15, true, false, 'dsk'),
    ]);
    const evW40 = await DeviceIdentity.evaluate(w40Snap);
    assert.equal(evW40.valid, true, 'U=2,W=40 必须 valid=true');
    assert.equal(evW40.uniqueSignalCount, 2, 'U=2,W=40 uniqueSignalCount=2');
    assert.equal(evW40.totalWeight, 40, 'U=2,W=40 totalWeight=40');
    assert.equal(evW40.confidence, FingerprintConfidence.HIGH, 'U=2,W=40 必须判定 HIGH(3)');

    // 向量 2C：双份相同非法 schemaVersion（"evil.v999"）严禁判 matched=true
    const evilSnap = { ...tamperedSnap, schemaVersion: 'evil.v999' };
    const evEvil = await DeviceIdentity.evaluate(evilSnap);
    assert.equal(evEvil.valid, false, 'evil.v999 快照 evaluate 必须 valid=false');
    assert.ok(evEvil.reasons.includes('unsupported_schema_version'), 'evil.v999 evaluate 必须含 unsupported_schema_version');
    const cmpEvil = await DeviceIdentity.compare(evilSnap, evilSnap, null);
    assert.equal(cmpEvil.matched, false, '两份 evil.v999 快照 compare 严禁判 matched=true');
    assert.ok(cmpEvil.reasons.includes('unsupported_schema_version'), '两份 evil.v999 compare 必须含 unsupported_schema_version');

    // 向量 3：最低熵门槛向量（仅 OS_MACHINE_ID + CPU_SIGNATURE，Unique=0）
    const lowSnap = makeSnap(FingerprintConfidence.HIGH, false, 9, 999, false, false, [
      makeComp(HardwareComponentKind.OS_MACHINE_ID, h1, 500, true, false, 'os'),
      makeComp(HardwareComponentKind.CPU_SIGNATURE, h2, 500, true, false, 'cpu'),
    ]);
    const evLow = await DeviceIdentity.evaluate(lowSnap);
    assert.equal(evLow.valid, false, 'Unique=0 快照必须 valid=false');
    assert.equal(evLow.insufficientEntropy, true, 'Unique=0 快照必须 insufficientEntropy=true');
    assert.equal(evLow.confidence, FingerprintConfidence.LOW, 'Unique=0 快照必须 confidence=LOW(1)');
    assert.equal(evLow.uniqueSignalCount, 0, 'Unique=0 快照 uniqueSignalCount=0');

    const cmpLowDefault = await DeviceIdentity.compare(lowSnap, lowSnap, null);
    assert.equal(cmpLowDefault.matched, false, '低熵快照默认策略必须拒匹配');
    assert.equal(cmpLowDefault.insufficientEntropy, true);
    assert.ok(cmpLowDefault.reasons.includes('insufficient_entropy'), '低熵拒匹配 reasons 须含 insufficient_entropy');

    // 验证 allowDegradedFallback 开关精确隔离语义
    const cmpLowNoFallback = await DeviceIdentity.compare(lowSnap, lowSnap, {
      minMatchScorePermille: 700,
      minMatchedUniqueSignals: 0,
      requireTpmMatchIfPresent: true,
      allowDegradedFallback: false,
      maxChangedComponents: null,
    });
    assert.equal(cmpLowNoFallback.matched, false, 'allowDegradedFallback=false 须拒绝低熵快照');
    assert.ok(cmpLowNoFallback.reasons.includes('insufficient_entropy'));

    const cmpLowWithFallback = await DeviceIdentity.compare(lowSnap, lowSnap, {
      minMatchScorePermille: 700,
      minMatchedUniqueSignals: 0,
      requireTpmMatchIfPresent: true,
      allowDegradedFallback: true,
      maxChangedComponents: null,
    });
    assert.equal(cmpLowWithFallback.matched, true, 'allowDegradedFallback=true 且放宽唯一信号门槛时允许降级匹配');
    assert.equal(cmpLowWithFallback.matchScorePermille, 1000);
    assert.equal(cmpLowWithFallback.insufficientEntropy, true);

    // 向量 4：compare 精确阈值边界向量（完全对齐 Native 套件 842‰ / 843‰ / TPM 策略）
    const storedSnap = makeSnap(FingerprintConfidence.HIGH, false, 4, 95, true, false, [
      makeComp(HardwareComponentKind.TPM_EK_DIGEST, h1, 35, true, false, 'tpm'),
      makeComp(HardwareComponentKind.SYSTEM_SERIAL, h2, 25, true, false, 'sys'),
      makeComp(HardwareComponentKind.MAINBOARD_SERIAL, h3, 20, true, false, 'brd'),
      makeComp(HardwareComponentKind.DISK_SERIAL, h4, 15, true, false, 'dsk'),
    ]);
    const diskChangedSnap = makeSnap(FingerprintConfidence.HIGH, false, 4, 95, true, false, [
      makeComp(HardwareComponentKind.TPM_EK_DIGEST, h1, 35, true, false, 'tpm'),
      makeComp(HardwareComponentKind.SYSTEM_SERIAL, h2, 25, true, false, 'sys'),
      makeComp(HardwareComponentKind.MAINBOARD_SERIAL, h3, 20, true, false, 'brd'),
      makeComp(HardwareComponentKind.DISK_SERIAL, h4Alt, 15, true, false, 'dsk'),
    ]);
    const tpmChangedSnap = makeSnap(FingerprintConfidence.HIGH, false, 4, 95, true, false, [
      makeComp(HardwareComponentKind.TPM_EK_DIGEST, h1Alt, 35, true, false, 'tpm'),
      makeComp(HardwareComponentKind.SYSTEM_SERIAL, h2, 25, true, false, 'sys'),
      makeComp(HardwareComponentKind.MAINBOARD_SERIAL, h3, 20, true, false, 'brd'),
      makeComp(HardwareComponentKind.DISK_SERIAL, h4, 15, true, false, 'dsk'),
    ]);
    const noTpmSnap = makeSnap(FingerprintConfidence.HIGH, false, 3, 60, false, true, [
      makeComp(HardwareComponentKind.SYSTEM_SERIAL, h2, 25, true, false, 'sys'),
      makeComp(HardwareComponentKind.MAINBOARD_SERIAL, h3, 20, true, false, 'brd'),
      makeComp(HardwareComponentKind.DISK_SERIAL, h4, 15, true, false, 'dsk'),
    ]);

    const cmpDiskDefault = await DeviceIdentity.compare(storedSnap, diskChangedSnap, null);
    assert.equal(cmpDiskDefault.matched, true, '单硬盘变更默认策略匹配');
    assert.equal(cmpDiskDefault.matchScorePermille, 842, '单硬盘变更千分比必须精确等于 842‰ (80/95)');
    assert.deepEqual(cmpDiskDefault.changedKinds, [HardwareComponentKind.DISK_SERIAL]);
    assert.equal(cmpDiskDefault.tpmMatched, true);

    const cmpExact842 = await DeviceIdentity.compare(storedSnap, diskChangedSnap, {
      allowDegradedFallback: false,
      maxChangedComponents: 1,
      minMatchScorePermille: 842,
      minMatchedUniqueSignals: 1,
      requireTpmMatchIfPresent: true,
    });
    assert.equal(cmpExact842.matched, true, 'minMatchScorePermille=842 精确边界匹配');

    const cmpReject843 = await DeviceIdentity.compare(storedSnap, diskChangedSnap, {
      allowDegradedFallback: false,
      maxChangedComponents: 1,
      minMatchScorePermille: 843,
      minMatchedUniqueSignals: 1,
      requireTpmMatchIfPresent: true,
    });
    assert.equal(cmpReject843.matched, false, 'minMatchScorePermille=843 精确边界拒绝');
    assert.ok(cmpReject843.reasons.includes('score_below_threshold'));

    const cmpZeroChanged = await DeviceIdentity.compare(storedSnap, diskChangedSnap, {
      allowDegradedFallback: false,
      maxChangedComponents: 0,
      minMatchScorePermille: 700,
      minMatchedUniqueSignals: 1,
      requireTpmMatchIfPresent: true,
    });
    assert.equal(cmpZeroChanged.matched, false, 'maxChangedComponents=0 必须拒绝');
    assert.ok(cmpZeroChanged.reasons.includes('too_many_changed_components'));

    const cmpTpmMismatch = await DeviceIdentity.compare(storedSnap, tpmChangedSnap, null);
    assert.equal(cmpTpmMismatch.matched, false, '默认策略 TPM 不一致拒绝');
    assert.equal(cmpTpmMismatch.tpmMatched, false);
    assert.ok(cmpTpmMismatch.reasons.includes('tpm_mismatch'));

    const cmpTpmRelaxed = await DeviceIdentity.compare(storedSnap, tpmChangedSnap, {
      allowDegradedFallback: false,
      maxChangedComponents: null,
      minMatchScorePermille: 600,
      minMatchedUniqueSignals: 1,
      requireTpmMatchIfPresent: false,
    });
    assert.equal(cmpTpmRelaxed.matched, true, 'requireTpmMatchIfPresent=false 允许放宽匹配');

    const cmpMissingTpm = await DeviceIdentity.compare(storedSnap, noTpmSnap, null);
    assert.equal(cmpMissingTpm.matched, true, '缺失 TPM 降级匹配');
    assert.equal(cmpMissingTpm.tpmMatched, null, '缺失 TPM 时 tpmMatched=null');
    assert.deepEqual(cmpMissingTpm.missingInCurrentKinds, [HardwareComponentKind.TPM_EK_DIGEST]);
    assert.ok(cmpMissingTpm.reasons.includes('tpm_rate_limited_degraded'));

    // 向量 5：非法输入向量（非 64 位小写 hex digestHex、未知枚举、越界 minMatchScorePermille=1001）
    const badUpperHexSnap = makeSnap(FingerprintConfidence.HIGH, false, 1, 25, false, false, [
      makeComp(HardwareComponentKind.SYSTEM_SERIAL, 'A'.repeat(64), 25, true, false, 's'),
    ]);
    await expectOfslErrorCode(DeviceIdentity.evaluate(badUpperHexSnap), OFSN_ERR_INVALID_ARG, '大写 hex digestHex');

    const badShortHexSnap = makeSnap(FingerprintConfidence.HIGH, false, 1, 25, false, false, [
      makeComp(HardwareComponentKind.SYSTEM_SERIAL, '1234abcd', 25, true, false, 's'),
    ]);
    await expectOfslErrorCode(DeviceIdentity.evaluate(badShortHexSnap), OFSN_ERR_INVALID_ARG, '短 hex digestHex');

    await expectOfslErrorCode(
      DeviceIdentity.compare(storedSnap, diskChangedSnap, {
        allowDegradedFallback: false,
        maxChangedComponents: null,
        minMatchScorePermille: 1001,
        minMatchedUniqueSignals: 1,
        requireTpmMatchIfPresent: true,
      }),
      OFSN_ERR_INVALID_ARG,
      '越界 minMatchScorePermille=1001',
    );

    // 未知枚举在公开 TS SDK canonical 编解码边界须立即拒止，同时直接透传原始 JSON 验证 WASM Core 同样返回 -2
    const badKindSnap = makeSnap(FingerprintConfidence.HIGH, false, 1, 25, false, false, [
      makeComp(11, h2, 25, true, false, 's'),
    ]);
    const badConfSnap = makeSnap(4, false, 1, 25, false, false, [
      makeComp(HardwareComponentKind.SYSTEM_SERIAL, h2, 25, true, false, 's'),
    ]);
    await assert.rejects(DeviceIdentity.evaluate(badKindSnap), '公开 SDK 必须拒绝未知 HardwareComponentKind=11');
    await assert.rejects(DeviceIdentity.evaluate(badConfSnap), '公开 SDK 必须拒绝未知 FingerprintConfidence=4');

    for (const [label, rawJson] of [
      ['WASM Core 未知枚举 kind=11', JSON.stringify(badKindSnap)],
      ['WASM Core 未知枚举 confidence=4', JSON.stringify(badConfSnap)],
      ['WASM Core 未知额外字段 extra', JSON.stringify({ extra: 1, ...storedSnap })],
    ]) {
      await expectOfslErrorCode(
        diWasm.callNoHandle('ofsn_device_identity_inspect', [utf8Encoder.encode(rawJson)], { kind: 'utf8_json', optional: false }),
        OFSN_ERR_INVALID_ARG,
        label,
      );
    }
  } finally {
    if (hwWasm) await hwWasm.teardown();
    if (diWasm) await diWasm.teardown();
    cleanupRepoTempDir(repoRoot, workspace);
  }
});
