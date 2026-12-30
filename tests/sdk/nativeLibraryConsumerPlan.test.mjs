import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import test from 'node:test';
import { loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { buildNativeConsumerUnitPlans, buildNativeConsumerCMake } from '../ofstd/release/native-consumer-plan.mjs';
import { runNativeSurfaceSmoke } from '../ofstd/release/check-fresh-offline-consumers.mjs';
import { buildConsumers, buildNativeConsumer, copySdk } from '../../scripts/examples/ofstd-v2/build-cpp.mjs';
import { buildNativeLibraryConsumerPlan, nativeConsumerArtifactPath } from '../../scripts/native/native-library-consumer-plan.mjs';
import { createOfslOutputLayoutEnvironment, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { runReleaseProcess } from '../../scripts/release/lib/release-utils.mjs';

const rootDir = resolve(import.meta.dirname, '../..');
const config = JSON.parse(readFileSync(resolve(rootDir, 'openfsn.package.json'), 'utf8'));
const numericStaticClosure = { format: 'ofsl.native-static-link.v1', library: 'numeric', units: ['numeric'],
  archives: [{ target: 'ofsl_runtime', path: 'dependencies/ofsl_runtime/ofsl_runtime.lib' }], systemLibraries: [] };
function packagePlan(linkage = 'shared', grouped = true) {
  const configured = structuredClone(config);
  configured.extensions['openfsn.ofsl'].options.native = {
    defaultLinkage: linkage,
    libraryGroups: grouped ? [{ id: 'logging_numbers', packages: ['unit:logger', 'unit:numeric'] }] : [],
  };
  const nativeFacts = { units: Object.fromEntries(['logger', 'numeric'].map((unit) => [unit, {
    exports: [{ symbol: `ofsn_${unit}`, owner: unit }],
    sourceOwners: [{ source: `cpp/core/${unit}/core.cpp`, owner: unit }], sharedCore: [],
    runtime: 'fixture-runtime', platform: 'win32', arch: 'x64', compiler: 'fixture-msvc', crt: 'MT',
    configuration: 'Release', linkage: 'both', dependencies: [],
  }])) };
  return loadOfslPackagePlan({ rootDir, config: configured, nativeFacts });
}

test('原 OFSTD runner 在查找 package 或调用工具前拒绝越界输出和错版包计划', () => {
  assert.throws(() => buildConsumers(['--package', '不存在的包'], { runRoot: resolve(rootDir, '../foreign') }), /runRoot 必须位于本仓 temp/u);
  assert.throws(() => buildConsumers(['--package', '不存在的包'], { packagePlan: { valid: true, suiteVersion: '999.0.0' } }), /包计划套件版本/u);
});

test('OFSTD C++ 默认读取当前绑定 SDK，并以其 Native manifest 检测文件篡改', () => {
  const parent = resolve(rootDir, 'temp');
  const sandbox = mkdtempSync(resolve(parent, 'ofstd-native-layout-'));
  const previous = process.env.OPENFSN_OFSL_OUTPUT_LAYOUT;
  writeFileSync(resolve(sandbox, 'README.md'), '本测试独占的 Native SDK 布局夹具，结束后清理。\n');
  try {
    const layout = resolveOfslOutputLayout({ sourceRoot: rootDir, outputBaseRoot: sandbox, outputTarget: 'windows-x64' });
    process.env.OPENFSN_OFSL_OUTPUT_LAYOUT = createOfslOutputLayoutEnvironment(layout, {}).OPENFSN_OFSL_OUTPUT_LAYOUT;
    const listed = runReleaseProcess(process.execPath, ['scripts/examples/ofstd-v2/run-cpp.mjs', '--list-json', '--all'],
      { cwd: rootDir, encoding: 'utf8' });
    assert.equal(listed.status, 0, listed.stderr);
    assert.equal(JSON.parse(listed.stdout).cases.length, 11);
    const listedNumeric = runReleaseProcess(process.execPath, ['scripts/examples/ofstd-v2/run-cpp.mjs', '--list-json', '--package', 'numeric', '--output-root', sandbox],
      { cwd: rootDir, encoding: 'utf8' });
    assert.equal(listedNumeric.status, 0, listedNumeric.stderr);
    assert.deepEqual(JSON.parse(listedNumeric.stdout).cases.map((row) => row.unit), ['numeric']);
    assert.equal(existsSync(layout.paths.sdk), false, '列出 case 不应要求或生成 SDK');
    const missing = runReleaseProcess(process.execPath, ['scripts/examples/ofstd-v2/build-cpp.mjs', '--package', 'numeric'],
      { cwd: rootDir, encoding: 'utf8' });
    assert.equal(missing.status, 3, '缺少当前 SDK 应作为前置条件失败');
    assert.ok(missing.stderr.includes(resolve(layout.paths.sdk, 'modules/ofstd')), missing.stderr);
    assert.equal(existsSync(layout.paths.sdk), false, '前置条件失败不得生成 SDK');
    for (const [option, value, key] of [
      ['--output-root', resolve(sandbox, 'other'), 'outputBaseRoot'],
      ['--out-dir', resolve(sandbox, 'other'), 'outputBaseRoot'],
      ['--mode', 'release', 'mode'],
      ['--candidate-id', 'other-candidate', 'candidateId'],
      ['--output-target', 'web-wasm32', 'outputTarget'],
    ]) {
      const result = runReleaseProcess(process.execPath, ['scripts/examples/ofstd-v2/run-cpp.mjs', '--package', 'numeric', option, value],
        { cwd: rootDir, encoding: 'utf8' });
      assert.equal(result.status, 3, result.stderr);
      assert.match(result.stderr, new RegExp(`OFSL CLI ${key} 与输出布局绑定不一致`, 'u'));
    }
    const layoutOnly = runReleaseProcess(process.execPath, ['scripts/examples/ofstd-v2/run-cpp.mjs', '--output-target=web-wasm32'],
      { cwd: rootDir, encoding: 'utf8' });
    assert.equal(layoutOnly.status, 3, layoutOnly.stderr);
    assert.match(layoutOnly.stderr, /OFSL CLI outputTarget 与输出布局绑定不一致/u);
    const plan = packagePlan('shared', false);
    const deliveryRoot = resolve(layout.paths.sdk, 'modules/ofstd');
    const scope = resolve(deliveryRoot, 'modules/numeric/cpp');
    const native = buildNativeLibraryConsumerPlan({ unit: 'numeric', packagePlan: plan, scopeRoot: scope,
      platform: 'win32', arch: 'x64' });
    const paths = [resolve(scope, 'include/Numeric.hpp'), ...native.artifacts.map((item) => nativeConsumerArtifactPath(scope, item))];
    const files = paths.map((file) => {
      mkdirSync(dirname(file), { recursive: true });
      const bytes = Buffer.from('当前绑定 SDK 测试字节');
      writeFileSync(file, bytes);
      return { path: file.slice(deliveryRoot.length + 1).replaceAll('\\', '/'), bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex') };
    });
    const units = JSON.parse(readFileSync(resolve(rootDir, 'ofsl/registry/modules.json'), 'utf8')).sdkCompositions.ofstd.contractUnits;
    assert.equal(units.length, 11);
    const manifest = { modules: units, selection: { profile: 'ofstd', modules: units }, files };
    const manifestPath = resolve(deliveryRoot, 'manifest.json');
    writeFileSync(manifestPath, JSON.stringify(manifest));
    const copied = copySdk({ unit: 'numeric' }, resolve(sandbox, 'consumer'), { packagePlan: plan });
    assert.equal(readFileSync(copied.linkLibrary, 'utf8'), '当前绑定 SDK 测试字节');
    writeFileSync(paths[0], '篡改公开头');
    const options = { runRoot: resolve(sandbox, 'run'), packagePlan: plan };
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, selection: { ...manifest.selection, profile: 'crypto' } }));
    assert.throws(() => buildNativeConsumer('numeric', options), /selection\.profile 与 profile 不一致/u);
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, selection: { ...manifest.selection, modules: units.slice(1) } }));
    assert.throws(() => buildNativeConsumer('numeric', options), /selection\.modules 与 profile 精确集合不一致/u);
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, modules: units.slice(1) }));
    assert.throws(() => buildNativeConsumer('numeric', options), /manifest\.modules 与 profile 精确集合不一致/u);
    writeFileSync(manifestPath, JSON.stringify(manifest));
    assert.throws(() => buildNativeConsumer('numeric', options), /文件与 manifest 不一致/u);
    assert.throws(() => buildConsumers(['--package', 'numeric'], options), /文件与 manifest 不一致/u);
    const checked = runReleaseProcess(process.execPath, ['scripts/examples/ofstd-v2/run-cpp.mjs', '--package', 'numeric',
      '--output-root', sandbox, '--mode=development', '--output-target=windows-x64'],
      { cwd: rootDir, encoding: 'utf8' });
    assert.equal(checked.status, 3, checked.stderr);
    assert.match(checked.stderr, /文件与 manifest 不一致/u);
    const fullManifest = { modules: manifest.modules, selection: manifest.selection, files };
    writeFileSync(manifestPath, JSON.stringify(fullManifest));
    assert.throws(() => buildNativeConsumer('numeric', options), /文件与 manifest 不一致/u);
    assert.throws(() => buildNativeConsumer('numeric', { ...options, deliveryRoot }), /manifest 身份不匹配/u);
    writeFileSync(manifestPath, JSON.stringify({ ...fullManifest, releaseVersion: '999.0.0' }));
    assert.throws(() => buildNativeConsumer('numeric', options), /manifest 身份不匹配/u);
    assert.equal(existsSync(options.runRoot), false);
  } finally {
    if (previous === undefined) delete process.env.OPENFSN_OFSL_OUTPUT_LAYOUT;
    else process.env.OPENFSN_OFSL_OUTPUT_LAYOUT = previous;
    assert.ok(sandbox.startsWith(`${parent}${sep}`));
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test('原 Native-only 示例入口拒绝交付身份错误与消费文件篡改，未调用构建', () => {
  const parent = resolve(rootDir, 'temp/p42-resume-native-20261017/consumer-tests');
  mkdirSync(parent, { recursive: true });
  const sandbox = mkdtempSync(resolve(parent, 'native-manifest-'));
  try {
    const deliveryRoot = resolve(sandbox, 'delivery');
    const scopeRoot = resolve(deliveryRoot, 'modules/numeric/cpp');
    const plan = packagePlan();
    const consumer = buildNativeLibraryConsumerPlan({ unit: 'numeric', packagePlan: plan, scopeRoot });
    const paths = [resolve(scopeRoot, 'include/Numeric.hpp'),
      ...consumer.artifacts.map((artifact) => nativeConsumerArtifactPath(scopeRoot, artifact))];
    const files = paths.map((file) => {
      mkdirSync(dirname(file), { recursive: true });
      const bytes = Buffer.from('明确标记的单元测试占位数据');
      writeFileSync(file, bytes);
      return { path: file.slice(deliveryRoot.length + 1).replaceAll('\\', '/'), bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex') };
    });
    const manifest = { deliverySurface: 'native-cpp', releaseVersion: plan.suiteVersion, modules: ['numeric'], selection: { modules: ['numeric'] }, files };
    const options = { deliveryRoot, runRoot: resolve(sandbox, 'run'), packagePlan: plan };
    writeFileSync(resolve(deliveryRoot, 'manifest.json'), JSON.stringify({ ...manifest, releaseVersion: '999.0.0' }));
    assert.throws(() => buildNativeConsumer('numeric', options), /manifest 身份不匹配/u);
    writeFileSync(resolve(deliveryRoot, 'manifest.json'), JSON.stringify(manifest));
    writeFileSync(paths[0], '篡改公开头');
    assert.throws(() => buildNativeConsumer('numeric', options), /文件与 manifest 不一致/u);
    assert.equal(existsSync(options.runRoot), false);
  } finally { rmSync(sandbox, { recursive: true, force: true }); }
});

test('默认 shared consumer 只要求实际动态 Core 与薄 wrapper，不要求 Core static', () => {
  const [plan] = buildNativeConsumerUnitPlans({ deliveryRoot: resolve(rootDir, 'temp/consumer-delivery'),
    units: ['numeric'], platform: 'windows-x64', packagePlan: packagePlan('shared', false) });
  assert.equal(plan.requiredArtifacts.length, 5);
  assert.ok(plan.requiredArtifacts.every((item) => !item.path.endsWith('ofsl_numeric_static.lib')));
});

test('显式跨模块合库 consumer 精确链接组库，wrapper 保留 unit 归属', () => {
  const plans = buildNativeConsumerUnitPlans({ deliveryRoot: resolve(rootDir, 'temp/consumer-delivery'),
    units: ['logger', 'numeric'], platform: 'windows-x64', packagePlan: packagePlan() });
  for (const plan of plans) {
    assert.match(plan.cppCAbiLibrary, /ofsl_logging_numbers\.lib$/u);
    assert.match(plan.cppDynamic, /ofsl_logging_numbers\.dll$/u);
    assert.match(plan.cppSdkStaticLibrary, new RegExp(`ofsl_${plan.unit}_cpp_sdk_static\\.lib$`, 'u'));
  }
  const cmake = buildNativeConsumerCMake({ unitPlans: plans });
  assert.match(cmake, /ofsl_logging_numbers\.lib/u);
  assert.doesNotMatch(cmake, /ofsl_(?:logger|numeric)\.lib/u);
  assert.doesNotMatch(cmake, /cpp[\\/](?:core|c_api)|cpp[\\/]src[\\/]/u);
});

test('static-only consumer 链接实际 Core 和 Runtime 配套且不复制不存在的 DLL', () => {
  const [plan] = buildNativeConsumerUnitPlans({ deliveryRoot: resolve(rootDir, 'temp/consumer-delivery'),
    units: ['numeric'], platform: 'windows-x64', packagePlan: packagePlan('static', false),
    staticLinkClosures: { numeric: numericStaticClosure } });
  assert.match(plan.cppCAbiLibrary, /ofsl_numeric_static\.lib$/u);
  assert.equal(plan.cppDynamic, null);
  const cmake = buildNativeConsumerCMake({ unitPlans: [plan] });
  assert.match(cmake, /ofsl_runtime\.lib/u);
  assert.doesNotMatch(cmake, /copy_if_different|ofsl_numeric\.dll/u);
});

test('group library 缺失时 Native smoke 在编译前拒绝，不回落 unit 名或源码', () => {
  const parent = resolve(rootDir, 'temp/p42-resume-native-20261017/consumer-tests');
  mkdirSync(parent, { recursive: true });
  const sandbox = mkdtempSync(resolve(parent, 'missing-'));
  writeFileSync(resolve(sandbox, 'README.md'), 'Native 合库消费者缺库拒绝专属夹具。\n');
  try {
    const plan = packagePlan();
    const deliveryRoot = resolve(sandbox, 'delivery');
    const unitPlans = buildNativeConsumerUnitPlans({ deliveryRoot, units: ['numeric'],
      platform: 'windows-x64', packagePlan: plan });
    for (const artifact of unitPlans[0].requiredArtifacts.filter((item) => !item.path.endsWith('ofsl_logging_numbers.lib'))) {
      mkdirSync(dirname(artifact.path), { recursive: true });
      writeFileSync(artifact.path, 'fixture');
    }
    let calls = 0;
    const result = runNativeSurfaceSmoke({ deliveryRoot, configuration: { contractUnits: ['numeric'] },
      idls: { numeric: JSON.parse(readFileSync(resolve(rootDir, 'ofsl/idl/numeric/numeric.json'), 'utf8')) },
      packagePlan: plan, surfaces: ['c', 'cpp'], sandboxRoot: resolve(sandbox, 'consumer'),
      spawn: () => { calls += 1; return { status: 0 }; } });
    assert.equal(calls, 0);
    assert.match(result.failures.join('\n'), /ofsl_logging_numbers\.lib/u);
    assert.equal(result.evidence.reason, 'native-artifact-missing');
  } finally { rmSync(sandbox, { recursive: true, force: true }); }
});

test('原 OFSTD copier 消费 shared/group/static 实际产物，不要求多余 Core static 或假 DLL', () => {
  const parent = resolve(rootDir, 'temp/p42-resume-native-20261017/consumer-tests');
  mkdirSync(parent, { recursive: true });
  const sandbox = mkdtempSync(resolve(parent, 'copy-'));
  writeFileSync(resolve(sandbox, 'README.md'), 'OFSTD 预编译消费者拷贝专属夹具。\n');
  try {
    for (const [linkage, grouped] of [['shared', false], ['shared', true], ['static', false]]) {
      const id = grouped ? 'logging_numbers' : 'numeric';
      const deliveryRoot = resolve(sandbox, `${linkage}-${id}`, 'delivery');
      const scopeRoot = resolve(deliveryRoot, 'modules/numeric/cpp');
      const files = ['include/Numeric.hpp', 'lib/windows-x64/ofsl_numeric_cpp_sdk_static.lib',
        ...(linkage === 'shared' ? [`lib/windows-x64/ofsl_${id}.lib`, `bin/windows-x64/ofsl_${id}.dll`]
          : ['lib/windows-x64/ofsl_numeric_static.lib', 'lib/windows-x64/ofsl_runtime.lib', 'lib/windows-x64/ofsl_numeric_static.link.json'])];
      for (const file of files) {
        mkdirSync(dirname(resolve(scopeRoot, file)), { recursive: true });
        writeFileSync(resolve(scopeRoot, file), 'fixture');
      }
      const sdkRoot = resolve(sandbox, `${linkage}-${id}`, 'consumer');
      const result = copySdk({ unit: 'numeric' }, sdkRoot, { deliveryRoot, packagePlan: packagePlan(linkage, grouped),
        staticLinkClosure: linkage === 'static' ? numericStaticClosure : undefined });
      assert.equal(existsSync(result.linkLibrary), true);
      assert.equal(result.runtimeLibrary === null, linkage === 'static');
      if (linkage === 'shared') assert.equal(existsSync(resolve(sdkRoot, 'modules/numeric/cpp/lib/windows-x64/ofsl_numeric_static.lib')), false);
      if (grouped) {
        assert.match(result.runtimeLibrary, /ofsl_logging_numbers\.dll$/u);
        rmSync(resolve(scopeRoot, 'lib/windows-x64/ofsl_logging_numbers.lib'));
        assert.throws(() => copySdk({ unit: 'numeric' }, sdkRoot, { deliveryRoot, packagePlan: packagePlan() }), /ofsl_logging_numbers\.lib/u);
      }
    }
  } finally { rmSync(sandbox, { recursive: true, force: true }); }
});
