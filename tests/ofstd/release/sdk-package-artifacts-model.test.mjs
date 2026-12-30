import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import test from 'node:test';

import { loadModulesRegistry } from '../../../scripts/generator/load-sdk-targets.mjs';
import { buildEmitContext } from '../../../scripts/generator/lib/emit-context.mjs';
import { expandTemplates } from '../../../scripts/generator/lib/expand-templates.mjs';
import { renderTemplate } from '../../../scripts/generator/lib/template-renderer.mjs';
import { runGenerator } from '../../../scripts/generator/generate-from-idl.mjs';

import {
  buildOfstdSdkPackagePlan,
  createSdkPackagePlan,
  buildSdkReceiptEvidence,
  isReleaseSemver,
  packageArtifactFileName,
  validateDeliveryManifest,
  validateNativeAllowlist,
  validatePackageMetadata,
  validatePathSafety,
  validateRootScope,
  verifySdkReceiptReadback,
  validateSdkImportClosure,
} from '../../../scripts/release/lib/sdk-package-artifacts.mjs';
import { calculateReceiptDigest } from '../../../scripts/release/lib/receipt-contract.mjs';
import { resolveReleaseOutputLayout } from '../../../scripts/release/lib/ofsl-release-layout.mjs';
import { createOfslOutputLayoutEnvironment } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { findOfslPackage, loadOfslPackagePlan, ofslNpmDependencies } from '../../../scripts/lib/ofsl-package-plan-loader.mjs';
import {
  captureMaterializedNativeAssets,
  expectedMaterializedPaths,
  resolveMaterializedGeneratedAt,
  restoreMissingMaterializedNativeAssets,
} from '../../../scripts/sdk/materialize-delivery.mjs';
import {
  buildPackageGateCommands,
  parseArgs,
  runPackageAcceptance,
  validatePackageGateCommands,
  validateSourceBinding,
} from './check-sdk-packages.mjs';
import { validateDeliverySurfaces } from './fresh-offline-consumers-inspection.mjs';

const repoRoot = resolve(import.meta.dirname, '../../..');
mkdirSync(resolve(repoRoot, 'temp'), { recursive: true });
const fixtureRoot = mkdtempSync(resolve(repoRoot, 'temp', `sdk-package-model-${process.pid}-`));
writeFileSync(resolve(fixtureRoot, 'README.md'), '归属：SDK package model 测试独立夹具，测试结束后清理。\n', { flag: 'wx' });
const sdkPackageArtifactsSource = readFileSync(resolve(repoRoot, 'scripts', 'release', 'lib', 'sdk-package-artifacts.mjs'), 'utf8');

function writeJson(path, value) {
  mkdirSync(resolve(path, '..'), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function writeFoundationCppInputs(generatedRoot) {
  const module = loadModulesRegistry({ rootDir: repoRoot }).modules.foundation;
  const failures = [];
  const context = buildEmitContext({
    idl: JSON.parse(readFileSync(resolve(repoRoot, module.idl), 'utf8')),
    requestedModuleName: 'foundation', sdkSurface: module.sdkSurface,
    sdkTargetIds: module.sdkTargets, coreBinding: module.coreBinding, deliveryProfile: 'module',
  }, failures);
  const plans = expandTemplates({
    moduleName: 'foundation', sdkSurface: module.sdkSurface,
    sdkTargetIds: ['cpp_sdk'], deliveryProfile: 'module', failures,
  }).filter(([, outputPath]) => outputPath.startsWith('dist/cpp_sdk/foundation/') && outputPath.endsWith('.hpp'));
  for (const [templatePath, outputPath] of plans) {
    const target = resolve(generatedRoot, outputPath.slice('dist/'.length));
    mkdirSync(resolve(target, '..'), { recursive: true });
    writeFileSync(target, `${renderTemplate(templatePath, context, failures).trim()}\n`, 'utf8');
  }
  assert.deepEqual(failures, [], 'Foundation C++ 夹具输入必须沿当前模板组渲染');
}

function writeFixturePackage(name = '@openfsn/ofsl-numeric', version = '1.0.0', dependencies = { '@openfsn/ofsl-runtime': version }) {
  const packageRoot = resolve(fixtureRoot, 'packages', 'numeric');
  mkdirSync(packageRoot, { recursive: true });
  writeJson(resolve(packageRoot, 'package.json'), {
    name,
    version,
    type: 'module',
    exports: {
      '.': { types: './Numeric.d.ts', default: './Numeric.js' },
      './package.json': './package.json',
    },
    files: ['Numeric.js', 'Numeric.d.ts'],
    dependencies,
  });
  writeFileSync(resolve(packageRoot, 'Numeric.js'), 'export class Numeric {}\n', 'utf8');
  writeFileSync(resolve(packageRoot, 'Numeric.d.ts'), 'export declare class Numeric {}\n', 'utf8');
  const artifactRoot = resolve(fixtureRoot, 'artifacts');
  mkdirSync(artifactRoot, { recursive: true });
  const artifactPath = resolve(artifactRoot, packageArtifactFileName(name, version));
  writeFileSync(artifactPath, 'fixture package\n', 'utf8');
  return { packageRoot, artifactRoot, artifactPath };
}

test.after(() => rmSync(fixtureRoot, { recursive: true, force: true }));

test('release SemVer 接受 prerelease 与 build 双后缀并拒绝非法 prerelease', () => {
  assert.equal(isReleaseSemver('2.1.0-rc.1+build.42'), true);
  assert.equal(isReleaseSemver('2.1.0-rc.01+build.42'), false);
  assert.equal(isReleaseSemver('2.1.0-rc..1+build.42'), false);
});

test('OFSTD package plan 从候选 layout 读取 generated package 与 artifact', () => {
  const layout = resolveReleaseOutputLayout({
    sourceRoot: repoRoot,
    outputRoot: resolve(fixtureRoot, 'output'),
    args: ['--mode', 'release', '--candidate-id', `layout-${process.pid}`],
    environment: {},
  });
  const sourcePlan = loadOfslPackagePlan({ rootDir: repoRoot });
  const version = sourcePlan.suiteVersion;
  const numericIdentity = findOfslPackage(sourcePlan, 'unit:numeric');
  const numericDependencies = ofslNpmDependencies(sourcePlan, numericIdentity);
  const firstPlan = buildOfstdSdkPackagePlan({ version, rootDir: repoRoot, layout });
  const numericPackage = firstPlan.packageSpecs.find((spec) => spec.module === 'numeric' && spec.target === 'ts');
  assert.ok(numericPackage, 'candidate plan must contain the numeric TS package');
  assert.equal(numericPackage.sourcePath, relative(repoRoot, resolve(layout.paths.generated, 'ts', 'numeric')).replaceAll('\\', '/'));
  assert.equal(numericPackage.version, numericIdentity.version);
  assert.deepEqual(numericPackage.dependencies, numericDependencies);

  mkdirSync(layout.paths.packages, { recursive: true });
  for (const spec of firstPlan.packageSpecs) {
    writeFileSync(resolve(layout.paths.packages, spec.artifactPath), `candidate:${spec.name}\n`, 'utf8');
  }
  const candidatePackageRoot = resolve(layout.paths.generated, 'ts', 'numeric');
  writeJson(resolve(candidatePackageRoot, 'package.json'), {
    name: numericPackage.name,
    version: numericIdentity.version,
    type: 'module',
    exports: { '.': { types: './Numeric.d.ts', default: './Numeric.js' } },
    files: ['Numeric.js', 'Numeric.d.ts'],
    dependencies: numericDependencies,
  });
  writeFileSync(resolve(candidatePackageRoot, 'Numeric.js'), 'export class Numeric {}\n', 'utf8');
  writeFileSync(resolve(candidatePackageRoot, 'Numeric.d.ts'), 'export declare class Numeric {}\n', 'utf8');
  const plan = buildOfstdSdkPackagePlan({ version, rootDir: repoRoot, layout });
  assert.equal(plan.status, 'GO', plan.failures.join('\n'));
  const resolvedNumericPackage = plan.packageSpecs.find((spec) => spec.module === 'numeric' && spec.target === 'ts');
  assert.equal(resolvedNumericPackage.artifact.sha256.length, 64);
  assert.deepEqual(validatePackageMetadata({
    packageRoot: candidatePackageRoot,
    artifactRoot: layout.paths.packages,
    spec: resolvedNumericPackage,
    expectedVersion: version,
  }), []);
});

test('delivery manifest 与 fresh surface 校验读取候选 generatedRoot 的 owner 清单', () => {
  const layout = resolveReleaseOutputLayout({
    sourceRoot: repoRoot,
    outputRoot: resolve(fixtureRoot, 'surface-output'),
    args: ['--mode', 'release', '--candidate-id', `surface-${process.pid}`],
    environment: {},
  });
  const generatedPackage = resolve(layout.paths.generated, 'ts', 'foundation');
  const ownerStem = `CandidateOnly${process.pid}`;
  writeJson(resolve(generatedPackage, 'package.json'), {
    openfsn: { sdkLayout: 'owner-parts' },
    exports: { '.': { 'openfsn-src': './Foundation.ts' } },
    files: ['Foundation.ts'],
  });
  writeFileSync(resolve(generatedPackage, 'Foundation.ts'), `export { Candidate } from './owners/${ownerStem}.js';\n`, 'utf8');
  writeFoundationCppInputs(layout.paths.generated);
  const sourceGeneratedRoot = resolve(layout.paths.generated, '..', 'source-generated');
  writeJson(resolve(sourceGeneratedRoot, 'ts', 'foundation', 'package.json'), {
    openfsn: { sdkLayout: 'owner-parts' },
    exports: { '.': { 'openfsn-src': './Foundation.ts' } },
    files: ['Foundation.ts'],
  });
  writeFileSync(resolve(sourceGeneratedRoot, 'ts', 'foundation', 'Foundation.ts'), 'export class SecureRandom {}\n', 'utf8');
  writeFoundationCppInputs(sourceGeneratedRoot);
  const configuration = { module: 'ofstd', contractUnits: ['foundation'], activeTargets: ['ts', 'cpp_sdk'] };
  const requiredPaths = expectedMaterializedPaths({
    moduleNames: configuration.contractUnits,
    rootDir: repoRoot,
    sourceRoot: repoRoot,
    generatedRoot: layout.paths.generated,
  });
  const ownerPath = `modules/foundation/ts/src/owners/${ownerStem}.ts`;
  assert.ok(requiredPaths.includes(ownerPath));
  assert.equal(expectedMaterializedPaths({ moduleNames: ['foundation'], rootDir: repoRoot, generatedRoot: sourceGeneratedRoot }).includes(ownerPath), false);

  const deliveryRoot = resolve(fixtureRoot, 'candidate-delivery');
  const files = requiredPaths.filter((path) => path !== ownerPath).map((path) => {
    const absolutePath = resolve(deliveryRoot, path);
    mkdirSync(resolve(absolutePath, '..'), { recursive: true });
    const body = /^modules\/foundation\/(?:ts|js)\/package\.json$/u.test(path)
      ? readFileSync(resolve(generatedPackage, 'package.json'), 'utf8')
      : `candidate:${path}\n`;
    writeFileSync(absolutePath, body, 'utf8');
    const bytes = readFileSync(absolutePath);
    return { path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  });
  writeJson(resolve(deliveryRoot, 'manifest.json'), { module: 'ofstd', modules: ['foundation'], files });

  const manifestFailures = validateDeliveryManifest({ deliveryRoot, configuration, rootDir: repoRoot, generatedRoot: layout.paths.generated });
  assert.match(manifestFailures.join('\n'), new RegExp(ownerStem));
  const surfaces = validateDeliverySurfaces({ deliveryRoot, configuration, rootDir: repoRoot, generatedRoot: layout.paths.generated });
  assert.match(surfaces.failures.join('\n'), new RegExp(ownerStem));
});

test('SDK package model 暴露唯一 plan 入口与契约', () => {
  assert.equal(typeof createSdkPackagePlan, 'function');
  assert.equal(typeof packageArtifactFileName, 'function');
});

test('SDK package artifact gate 只依赖 active target registry', () => {
  assert.doesNotMatch(sdkPackageArtifactsSource, /frozenTargets|includeFrozen|endsWith\('-node'\)|frozen descriptor/u);
});

test('路径安全模型拒绝 traversal、绝对路径和重复 package/artifact', () => {
  assert.equal(validatePathSafety('modules/numeric/ts/package.json'), true);
  assert.equal(validatePathSafety('../outside.json'), false);
  assert.equal(validatePathSafety('C:/outside.json'), false);
  assert.equal(validatePathSafety('modules\\numeric\\package.json'), false);

  const result = createSdkPackagePlan({
    version: '1.0.0',
    configuration: {
      module: 'ofstd',
      contractUnits: ['foundation', 'numeric'],
      activeTargets: ['ts', 'cpp_sdk'],
    },
    packageDescriptors: [
      { kind: 'npm', pkg: { name: '@openfsn/ofsl-numeric', dir: resolve(fixtureRoot, 'numeric') }, moduleName: 'numeric' },
      { kind: 'npm', pkg: { name: '@openfsn/ofsl-numeric', dir: resolve(fixtureRoot, 'numeric-duplicate') }, moduleName: 'numeric' },
    ],
  });
  assert.equal(result.status, 'NO-GO');
  assert.match(result.failures.join('\n'), /重复|duplicate/i);
});

test('package plan 从真实 tgz 计算 canonical sha256/size，缺 artifact 必须 NO-GO', () => {
  const sourcePlan = loadOfslPackagePlan({ rootDir: repoRoot });
  const numeric = findOfslPackage(sourcePlan, 'unit:numeric');
  const fixture = writeFixturePackage(numeric.name, numeric.version, ofslNpmDependencies(sourcePlan, numeric));
  for (const id of ['support:runtime', 'support:consumer-kit']) {
    const descriptor = findOfslPackage(sourcePlan, id);
    writeFileSync(resolve(fixture.artifactRoot, packageArtifactFileName(descriptor.name, descriptor.version)), 'fixture support\n', 'utf8');
  }
  const configuration = {
    module: 'ofstd', contractUnits: ['numeric'],
    activeTargets: loadModulesRegistry({ rootDir: repoRoot }).sdkCompositions.ofstd.sdkTargets,
  };
  const result = createSdkPackagePlan({
    version: sourcePlan.suiteVersion,
    rootDir: repoRoot,
    artifactRoot: fixture.artifactRoot,
    configuration,
    packageDescriptors: [{ kind: 'npm', pkg: { name: '@openfsn/ofsl-numeric', dir: fixture.packageRoot }, moduleName: 'numeric' }],
  });
  assert.equal(result.status, 'GO', result.failures.join('\n'));
  const spec = result.packageSpecs.find((entry) => entry.name === '@openfsn/ofsl-numeric');
  assert.equal(spec.artifact.path, packageArtifactFileName(numeric.name, numeric.version));
  assert.equal(spec.artifact.sizeBytes, 16);
  assert.equal(spec.artifact.sha256, createHash('sha256').update('fixture package\n').digest('hex'));
  rmSync(fixture.artifactPath);
  const missing = createSdkPackagePlan({
    version: sourcePlan.suiteVersion, rootDir: repoRoot, artifactRoot: fixture.artifactRoot,
    configuration,
    packageDescriptors: [{ kind: 'npm', pkg: { name: '@openfsn/ofsl-numeric', dir: fixture.packageRoot }, moduleName: 'numeric' }],
  });
  assert.equal(missing.status, 'NO-GO');
  assert.ok(missing.failures.some((failure) => failure.includes(`${numeric.name} package artifact 缺失：${spec.artifact.path}`)));
});

test('SDK artifact symlink 与 delivery import closure symlink 必须 NO-GO', () => {
  const fixture = writeFixturePackage();
  const artifactOutside = resolve(fixtureRoot, 'artifact-outside.tgz');
  writeFileSync(artifactOutside, 'fixture package\n', 'utf8');
  rmSync(fixture.artifactPath);
  let artifactLstat = lstatSync;
  try {
    symlinkSync(artifactOutside, fixture.artifactPath, 'file');
  } catch (error) {
    assert.equal(error.code, 'EPERM');
    artifactLstat = (candidate) => candidate === fixture.artifactPath
      ? { isSymbolicLink: () => true, isDirectory: () => false, isFile: () => false }
      : lstatSync(candidate);
  }
  const artifactFailures = validatePackageMetadata({
    packageRoot: fixture.packageRoot,
    artifactRoot: fixture.artifactRoot,
    spec: {
      name: '@openfsn/ofsl-numeric',
      version: '1.0.0',
      target: 'ts',
      module: 'numeric',
      artifact: {
        path: packageArtifactFileName('@openfsn/ofsl-numeric', '1.0.0'),
        sha256: createHash('sha256').update('fixture package\n').digest('hex'),
        sizeBytes: 16,
      },
    },
    expectedVersion: '1.0.0',
    lstatFn: artifactLstat,
  });
  assert.match(artifactFailures.join('\n'), /symlink|junction|普通文件|artifact/i);
  const junctionFailures = validatePackageMetadata({
    packageRoot: fixture.packageRoot,
    artifactRoot: fixture.artifactRoot,
    spec: {
      name: '@openfsn/ofsl-numeric', version: '1.0.0', target: 'ts', module: 'numeric',
      artifact: { path: packageArtifactFileName('@openfsn/ofsl-numeric', '1.0.0'), sha256: '0'.repeat(64), sizeBytes: 16 },
    },
    expectedVersion: '1.0.0',
    lstatFn: (candidate) => candidate === fixture.artifactPath
      ? { isSymbolicLink: () => true, isDirectory: () => true, isFile: () => false }
      : lstatSync(candidate),
  });
  assert.match(junctionFailures.join('\n'), /symlink|junction|普通文件|artifact/i);

  const deliveryRoot = resolve(fixtureRoot, 'symlink-closure-delivery');
  mkdirSync(deliveryRoot, { recursive: true });
  const source = resolve(fixtureRoot, 'closure-outside.js');
  writeFileSync(source, 'export const value = 1;\n', 'utf8');
  const closureLink = resolve(deliveryRoot, 'Numeric.js');
  let closureLstat = lstatSync;
  try {
    symlinkSync(source, closureLink, 'file');
  } catch (error) {
    assert.equal(error.code, 'EPERM');
    writeFileSync(closureLink, 'synthetic link placeholder\n', 'utf8');
    closureLstat = (candidate) => candidate === closureLink
      ? { isSymbolicLink: () => true, isDirectory: () => false, isFile: () => false }
      : lstatSync(candidate);
  }
  const closureFailures = validateSdkImportClosure(deliveryRoot, { lstatFn: closureLstat });
  assert.match(closureFailures.join('\n'), /symlink|junction|普通文件|closure/i);
  const junctionClosureFailures = validateSdkImportClosure(deliveryRoot, {
    lstatFn: (candidate) => candidate === closureLink
      ? { isSymbolicLink: () => true, isDirectory: () => true, isFile: () => false }
      : lstatSync(candidate),
  });
  assert.match(junctionClosureFailures.join('\n'), /symlink|junction|普通文件|closure/i);
});

test('package plan 严格绑定 root active targets，未注册 descriptor fail-closed', () => {
  const fixture = writeFixturePackage();
  const descriptor = { kind: 'npm', pkg: { name: '@openfsn/ofsl-numeric-node', dir: fixture.packageRoot }, moduleName: 'numeric', target: 'node' };
  const unregistered = createSdkPackagePlan({
    version: '1.0.0', rootDir: repoRoot, artifactRoot: fixture.artifactRoot,
    configuration: { module: 'ofstd', contractUnits: ['numeric'], activeTargets: ['ts', 'cpp_sdk'] },
    packageDescriptors: [descriptor],
  });
  assert.match(unregistered.failures.join('\n'), /target/i);
  const forged = createSdkPackagePlan({
    version: '1.0.0', rootDir: repoRoot, artifactRoot: fixture.artifactRoot,
    configuration: { module: 'ofstd', contractUnits: ['numeric'], activeTargets: ['ts', 'node'] },
    packageDescriptors: [],
  });
  assert.match(forged.failures.join('\n'), /active targets|modules\.json/);
});

test('SDK receipt readback 重新计算 package/delivery/consumer digest，tamper 必须 NO-GO', () => {
  const fixture = writeFixturePackage();
  const deliveryRoot = resolve(fixtureRoot, 'receipt-delivery');
  mkdirSync(deliveryRoot, { recursive: true });
  writeFileSync(resolve(deliveryRoot, 'payload.txt'), 'payload\n', 'utf8');
  const payload = readFileSync(resolve(deliveryRoot, 'payload.txt'));
  const consumerManifest = { schemaVersion: 'test', targets: [], nativeAssets: [] };
  writeJson(resolve(deliveryRoot, 'consumer', 'consumer-manifest.json'), consumerManifest);
  const consumerBytes = readFileSync(resolve(deliveryRoot, 'consumer', 'consumer-manifest.json'));
  writeJson(resolve(deliveryRoot, 'manifest.json'), {
    module: 'ofstd', modules: [], files: [
      { path: 'payload.txt', bytes: payload.length, sha256: createHash('sha256').update(payload).digest('hex') },
      { path: 'consumer/consumer-manifest.json', bytes: consumerBytes.length, sha256: createHash('sha256').update(consumerBytes).digest('hex') },
    ],
  });
  const packageSpecs = [{ name: '@openfsn/ofsl-numeric', module: 'numeric', target: 'ts', artifact: {
    path: packageArtifactFileName('@openfsn/ofsl-numeric', '1.0.0'),
    sha256: createHash('sha256').update('fixture package\n').digest('hex'), sizeBytes: 16,
  } }];
  const evidence = buildSdkReceiptEvidence({ packageSpecs, artifactRoot: fixture.artifactRoot, deliveryRoot });
  const receipt = { ...evidence, receiptType: 'sdk-package-receipt', status: 'GO', sourceCommit: 'a'.repeat(40) };
  receipt.receiptDigest = calculateReceiptDigest(receipt);
  assert.equal(verifySdkReceiptReadback({ receipt, packageSpecs, artifactRoot: fixture.artifactRoot, deliveryRoot }).status, 'GO');
  writeFileSync(resolve(deliveryRoot, 'payload.txt'), 'tampered\n', 'utf8');
  assert.equal(verifySdkReceiptReadback({ receipt, packageSpecs, artifactRoot: fixture.artifactRoot, deliveryRoot }).status, 'NO-GO');
  writeFileSync(resolve(deliveryRoot, 'payload.txt'), 'payload\n', 'utf8');
  writeFileSync(resolve(deliveryRoot, 'renamed.txt'), 'payload\n', 'utf8');
  assert.equal(verifySdkReceiptReadback({ receipt, packageSpecs, artifactRoot: fixture.artifactRoot, deliveryRoot }).status, 'NO-GO');
  rmSync(resolve(deliveryRoot, 'renamed.txt'));
  rmSync(resolve(deliveryRoot, 'payload.txt'));
  assert.equal(verifySdkReceiptReadback({ receipt, packageSpecs, artifactRoot: fixture.artifactRoot, deliveryRoot }).status, 'NO-GO');
  writeFileSync(fixture.artifactPath, 'tampered package\n', 'utf8');
  assert.equal(verifySdkReceiptReadback({ receipt, packageSpecs, artifactRoot: fixture.artifactRoot, deliveryRoot }).status, 'NO-GO');
});

test('root mismatch、缺 delivery surface 和反向磁盘扫描均 fail-closed', () => {
  assert.match(validateRootScope({ rootDir: fixtureRoot }).join('\n'), /rootDir|checkout/);
  const deliveryRoot = resolve(fixtureRoot, 'surface-delivery');
  mkdirSync(resolve(deliveryRoot, 'modules', 'numeric', 'extra'), { recursive: true });
  writeFileSync(resolve(deliveryRoot, 'modules', 'numeric', 'extra', 'unlisted.txt'), 'extra\n', 'utf8');
  writeJson(resolve(deliveryRoot, 'manifest.json'), { module: 'ofstd', modules: ['numeric'], files: [] });
  const failures = validateDeliveryManifest({
    deliveryRoot,
    rootDir: repoRoot,
    configuration: { module: 'ofstd', contractUnits: ['numeric'], activeTargets: ['ts'], frozenTargets: [] },
  });
  assert.match(failures.join('\n'), /surface|required|未登记/);
});

test('native allowlist 接受 exe 与 Linux extensionless demo，拒绝未知扩展', () => {
  const deliveryRoot = resolve(fixtureRoot, 'native-delivery');
  mkdirSync(resolve(deliveryRoot, 'modules', 'numeric', 'c', 'bin', 'linux-x64'), { recursive: true });
  for (const [directory, name] of [['', 'ofsl_numeric_demo.exe'], ['linux-x64', 'ofsl_numeric_demo'], ['', 'ofsl_numeric_unregistered']]) {
    writeFileSync(resolve(deliveryRoot, 'modules', 'numeric', 'c', 'bin', directory, name), 'native\n', 'utf8');
  }
  writeJson(resolve(deliveryRoot, 'manifest.json'), { module: 'ofstd', modules: ['numeric'], files: [
    { path: 'modules/numeric/c/bin/ofsl_numeric_demo.exe' },
    { path: 'modules/numeric/c/bin/linux-x64/ofsl_numeric_demo' },
    { path: 'modules/numeric/c/bin/ofsl_numeric_unregistered' },
  ] });
  const failures = validateNativeAllowlist({
    deliveryRoot,
    configuration: { contractUnits: ['numeric'] },
    consumerManifest: { nativeAssets: [
      { path: 'modules/numeric/c/bin/ofsl_numeric_demo.exe', target: 'core_c_api' },
      { path: 'modules/numeric/c/bin/linux-x64/ofsl_numeric_demo', target: 'core_c_api' },
      { path: 'modules/numeric/c/bin/ofsl_numeric_unregistered', target: 'core_c_api' },
    ] },
  });
  assert.match(failures.join('\n'), /owner 生成|扩展未登记/);
});

test('WASM nativeAssets 严格绑定 ts owner，缺失与额外集合均 fail-closed', () => {
  const deliveryRoot = resolve(fixtureRoot, 'wasm-native-delivery');
  mkdirSync(resolve(deliveryRoot, 'modules', 'numeric', 'wasm'), { recursive: true });
  writeFileSync(resolve(deliveryRoot, 'modules', 'numeric', 'wasm', 'numeric.wasm'), 'wasm\n', 'utf8');
  writeJson(resolve(deliveryRoot, 'manifest.json'), { module: 'ofstd', modules: ['numeric'], files: [
    { path: 'modules/numeric/wasm/numeric.wasm' },
  ] });
  const base = { deliveryRoot, configuration: { contractUnits: ['numeric'] } };
  const wrongTarget = validateNativeAllowlist({
    ...base,
    consumerManifest: { nativeAssets: [{ path: 'modules/numeric/wasm/numeric.wasm', target: 'cpp_sdk' }] },
  });
  assert.match(wrongTarget.join('\n'), /target 未精确绑定 owner/);
  const missing = validateNativeAllowlist({ ...base, consumerManifest: { nativeAssets: [] } });
  assert.match(missing.join('\n'), /缺少 owner 文件/);
  writeFileSync(resolve(deliveryRoot, 'modules', 'numeric', 'wasm', 'extra.wasm'), 'extra\n', 'utf8');
  const extra = validateNativeAllowlist({
    ...base,
    consumerManifest: { nativeAssets: [
      { path: 'modules/numeric/wasm/numeric.wasm', target: 'ts' },
      { path: 'modules/numeric/wasm/extra.wasm', target: 'ts' },
    ] },
  });
  assert.match(extra.join('\n'), /未由 delivery owner 生成/);
});

test('foundation template 明确声明仓库 runtime 版本依赖，materialize 保留 manifest 自排除', () => {
  const template = readFileSync(resolve(repoRoot, 'generator', 'templates', 'foundation', 'package.json.ejs'), 'utf8');
  assert.match(template, /@openfsn\/ofsl-runtime/);
  const materialize = readFileSync(resolve(repoRoot, 'scripts', 'sdk', 'materialize-delivery.mjs'), 'utf8');
  assert.match(materialize, /relativePath === 'manifest\.json'/);
  assert.match(materialize, /deliveryModule/);
  assert.match(materialize, /copyGeneratedTypesSidecar/);
});

test('非 Foundation C/C++ delivery 必须包含 runtime 聚合头的完整传递依赖', () => {
  const outputRoot = resolve(fixtureRoot, 'atomic-inventory');
  mkdirSync(outputRoot, { recursive: true });
  writeFileSync(resolve(outputRoot, 'README.md'), '归属：Atomic inventory 生成输入夹具；由测试结束钩子清理。\n', 'utf8');
  const layout = resolveReleaseOutputLayout({ sourceRoot: repoRoot, outputRoot, environment: {} });
  const generated = runGenerator({ moduleNames: ['atomic'], outputRoot, generatedRoot: layout.paths.generated });
  assert.deepEqual(generated.failures, [], 'Atomic inventory 夹具必须来自当前 Generator');
  const paths = expectedMaterializedPaths({ moduleNames: ['atomic'], generatedRoot: layout.paths.generated });
  assert.ok(paths.includes('modules/atomic/c/include/ofsn_random.h'));
  assert.ok(paths.includes('modules/atomic/cpp/include/ofsn_random.h'));
  assert.ok(paths.includes('modules/atomic/cpp/include/AtomicTypes.hpp'));
});

test('TS SDK materialized internal import closure 缺少 Types sidecar 必须 NO-GO', () => {
  const root = resolve(fixtureRoot, 'closure-delivery');
  mkdirSync(resolve(root, 'modules', 'numeric', 'ts', 'dist'), { recursive: true });
  writeFileSync(resolve(root, 'modules', 'numeric', 'ts', 'dist', 'Numeric.js'), "import { NumericKind } from './NumericTypes.js';\n", 'utf8');
  const failures = validateSdkImportClosure(root);
  assert.match(failures.join('\n'), /NumericTypes|import closure|依赖/i);
});

test('TS SDK runtime relative import closure 缺少 canonicalJson.js 必须 NO-GO', () => {
  const root = resolve(fixtureRoot, 'runtime-closure-delivery');
  mkdirSync(resolve(root, 'modules', 'numeric', 'ts', 'runtime', 'src'), { recursive: true });
  writeFileSync(resolve(root, 'modules', 'numeric', 'ts', 'runtime', 'src', 'index.js'), "import { decodeOfslCanonicalJson } from './canonicalJson.js';\n", 'utf8');
  const failures = validateSdkImportClosure(root);
  assert.match(failures.join('\n'), /canonicalJson|import closure|依赖/i);
});

test('TS SDK relative import closure 越出 delivery root 即使目标存在也必须 NO-GO', () => {
  const root = resolve(fixtureRoot, 'closure-traversal-delivery');
  mkdirSync(resolve(root, 'modules', 'numeric', 'ts', 'dist'), { recursive: true });
  writeFileSync(resolve(fixtureRoot, 'outside.js'), 'export const outside = true;\n', 'utf8');
  writeFileSync(
    resolve(root, 'modules', 'numeric', 'ts', 'dist', 'Numeric.js'),
    "import { outside } from '../../../../../outside.js';\nexport { outside };\n",
    'utf8',
  );
  const failures = validateSdkImportClosure(root);
  assert.match(failures.join('\n'), /delivery root|越出|import closure|outside/i);
});

test('有效 package metadata、类型声明、runtime dependency 和 artifact SHA/size 通过', () => {
  const fixture = writeFixturePackage();
  const artifact = {
    path: packageArtifactFileName('@openfsn/ofsl-numeric', '1.0.0'),
    sha256: createHash('sha256').update('fixture package\n').digest('hex'),
    sizeBytes: 16,
  };
  const failures = validatePackageMetadata({
    packageRoot: fixture.packageRoot,
    artifactRoot: fixture.artifactRoot,
    spec: {
      name: '@openfsn/ofsl-numeric',
      version: '1.0.0',
      target: 'ts',
      module: 'numeric',
      requiresRuntime: true,
      artifact,
    },
    expectedVersion: '1.0.0',
  });
  assert.deepEqual(failures, []);
});

test('package metadata 缺 runtime、入口或类型，artifact 摘要不一致时 fail-closed', () => {
  const fixture = writeFixturePackage();
  const packageJsonPath = resolve(fixture.packageRoot, 'package.json');
  const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
  packageJson.dependencies = {};
  packageJson.exports['.'].default = './Missing.js';
  packageJson.exports['.'].types = './Missing.d.ts';
  writeJson(packageJsonPath, packageJson);
  const failures = validatePackageMetadata({
    packageRoot: fixture.packageRoot,
    artifactRoot: fixture.artifactRoot,
    spec: {
      name: '@openfsn/ofsl-numeric',
      version: '1.0.0',
      target: 'ts',
      module: 'numeric',
      artifact: { path: packageArtifactFileName('@openfsn/ofsl-numeric', '1.0.0'), sha256: '0'.repeat(64), sizeBytes: 0 },
    },
    expectedVersion: '1.0.0',
  });
  assert.match(failures.join('\n'), /runtime|入口|类型|sha256|size/i);
});

test('delivery manifest 对重复路径、漏项、路径越界和 SHA/size 漂移 fail-closed', () => {
  const deliveryRoot = resolve(fixtureRoot, 'delivery');
  mkdirSync(deliveryRoot, { recursive: true });
  writeFileSync(resolve(deliveryRoot, 'ok.txt'), 'ok\n', 'utf8');
  writeJson(resolve(deliveryRoot, 'manifest.json'), {
    module: 'ofstd',
    modules: ['foundation', 'numeric'],
    files: [
      { path: 'ok.txt', bytes: 0, sha256: '0'.repeat(64) },
      { path: 'ok.txt', bytes: 3, sha256: createHash('sha256').update('ok\n').digest('hex') },
      { path: '../outside.txt', bytes: 1, sha256: '0'.repeat(64) },
    ],
  });
  const failures = validateDeliveryManifest({
    deliveryRoot,
    configuration: {
      module: 'ofstd',
      contractUnits: ['foundation', 'numeric'],
      activeTargets: ['ts', 'cpp_sdk'],
    },
  });
  assert.match(failures.join('\n'), /重复|越界|bytes|sha256|缺少|missing/i);
});

test('正式 checker 参数与命令链 fail-closed，dirty source 不得写 receipt', () => {
  const deliveryRoot = resolve(repoRoot, 'temp', 'delivery-candidates', '1.0.0', 'ofstd');
  assert.deepEqual(parseArgs(['--version', '1.0.0', '--module', 'ofstd', '--delivery-root', deliveryRoot]), {
    version: '1.0.0', moduleName: 'ofstd', deliveryRoot, help: false,
  });
  assert.deepEqual(parseArgs(['--version', '2.0.0', '--module', 'ofstd', '--delivery-root', deliveryRoot]), {
    version: '2.0.0', moduleName: 'ofstd', deliveryRoot, help: false,
  });
  assert.throws(() => parseArgs(['--version', 'not-semver', '--module', 'ofstd', '--delivery-root', deliveryRoot]), /唯一正式入口/);
  assert.throws(() => parseArgs(['--version', '2.0.0', '--module', 'crypto', '--delivery-root', deliveryRoot]), /唯一正式入口/);
  assert.throws(() => parseArgs(['--version', '2.0.0', '--module', 'ofstd']), /唯一正式入口/);
  const commands = buildPackageGateCommands('1.0.0', deliveryRoot);
  assert.deepEqual(validatePackageGateCommands(commands, '1.0.0', deliveryRoot), []);
  assert.match(validatePackageGateCommands([...commands, { id: 'bypass', path: 'x', args: ['--skip-clean'] }], '1.0.0', deliveryRoot).join('\n'), /bypass|精确/);
  assert.deepEqual(validateSourceBinding({ commit: 'a'.repeat(40), status: '' }, { commit: 'a'.repeat(40), status: '' }), []);
  assert.match(validateSourceBinding({ commit: 'a'.repeat(40), status: ' M source.ts' }, { commit: 'a'.repeat(40), status: '' }).join('\n'), /clean/);
});

test('普通 release SDK 绑定唯一 layout 并读回已构建包，不进入旧 candidate 分支', () => {
  const outputRoot = resolve(repoRoot, 'temp/current-v2-baseline-1103/sdk-layout');
  const deliveryRoot = resolve(outputRoot, 'dist/candidates/2.8.2/sdk-id/sdk/modules/ofstd');
  const parsed = parseArgs(['--version', '2.8.2', '--module', 'ofstd', '--delivery-root', deliveryRoot,
    '--mode', 'release', '--output-root', outputRoot, '--candidate-id', 'sdk-id']);
  assert.equal(parsed.formalRelease, true);
  assert.equal(parsed.outputRoot, outputRoot);
  assert.equal(parsed.candidateId, 'sdk-id');
  assert.notEqual(parsed.reuseCandidateArtifacts, true);
  const commands = buildPackageGateCommands('2.8.2', deliveryRoot, { formalRelease: true });
  assert.deepEqual(commands.map((item) => item.id), ['formal-version-sync-readback']);
  assert.ok(!commands.flatMap((item) => item.args).includes('--reuse-candidate-artifacts'));
  assert.throws(() => parseArgs(['--version', '2.8.2', '--module', 'ofstd', '--delivery-root', deliveryRoot,
    '--mode', 'release', '--output-root', outputRoot]), /candidateId|candidate-id|layout/u);
});

test('开发组合 SDK 门禁沿用父进程的独立输出根', () => {
  const outputRoot = resolve(fixtureRoot, 'isolated-sdk-output');
  const layout = resolveReleaseOutputLayout({ sourceRoot: repoRoot, outputRoot, environment: {} });
  const environment = createOfslOutputLayoutEnvironment(layout, {});
  const deliveryRoot = resolve(layout.paths.sdk, 'modules', 'ofstd');
  const result = runPackageAcceptance({
    version: layout.paths.version, deliveryRoot, environment, writeStage: false,
    spawn(command, args, options) {
      if (command === 'git') {
        const stdout = args.includes('--show-toplevel') ? repoRoot : args.includes('HEAD') ? 'a'.repeat(40) : '';
        return { status: 0, stdout };
      }
      assert.equal(options.env.OPENFSN_OFSL_OUTPUT_LAYOUT, environment.OPENFSN_OFSL_OUTPUT_LAYOUT);
      assert.equal(args[0], 'scripts/sdk/pack.mjs');
      assert.ok(args.includes('--validation-snapshot'));
      return { status: 71 };
    },
  });
  assert.deepEqual(result.failures, ['pack-ofstd exit=71']);
  assert.equal(existsSync(outputRoot), false);
});

test('重复物化保留同版本交付时间，避免 tracked manifest 每次写脏', () => {
  const existing = JSON.stringify({ generatedAt: '2026-08-22T11:18:36.451Z' });
  assert.equal(resolveMaterializedGeneratedAt(existing, '2099-01-01T00:00:00.000Z'), '2026-08-22T11:18:36.451Z');
  assert.equal(resolveMaterializedGeneratedAt('{broken', '2099-01-01T00:00:00.000Z'), '2099-01-01T00:00:00.000Z');
  assert.equal(resolveMaterializedGeneratedAt('{}', '2099-01-01T00:00:00.000Z'), '2099-01-01T00:00:00.000Z');
});

test('增量物化只补回缺失的跨宿主 native 资产', () => {
  const root = resolve(fixtureRoot, 'cross-host-delivery');
  const deliveryRoot = resolve(root, 'dist', 'sdk');
  const linuxAsset = resolve(deliveryRoot, 'modules/foundation/c/bin/linux-x64/libofsl_foundation.so');
  const windowsAsset = resolve(deliveryRoot, 'modules/foundation/c/bin/windows-x64/ofsl_foundation.dll');
  mkdirSync(resolve(linuxAsset, '..'), { recursive: true });
  mkdirSync(resolve(windowsAsset, '..'), { recursive: true });
  writeFileSync(linuxAsset, 'linux-old', 'utf8');
  writeFileSync(windowsAsset, 'windows-old', 'utf8');

  const preserved = captureMaterializedNativeAssets(deliveryRoot);
  rmSync(deliveryRoot, { recursive: true, force: true });
  mkdirSync(resolve(windowsAsset, '..'), { recursive: true });
  writeFileSync(windowsAsset, 'windows-new', 'utf8');
  restoreMissingMaterializedNativeAssets(deliveryRoot, preserved);
  assert.equal(readFileSync(windowsAsset, 'utf8'), 'windows-new');
  assert.equal(readFileSync(linuxAsset, 'utf8'), 'linux-old');
  assert.equal(existsSync(resolve(deliveryRoot, 'README.md')), false);
});
