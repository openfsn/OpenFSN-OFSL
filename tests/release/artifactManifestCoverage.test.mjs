import assert from 'node:assert/strict';
import { createHash as hash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';

import { buildManifest, collectManifestArtifacts, expectedArtifacts, validateOfstdArtifactManifest } from '../../scripts/release/build-manifest.mjs';
import { fileExists, loadSchema, readText, repoRoot, sha256OfFile, validateAgainstSchema, writeCanonicalJson } from '../../scripts/release/lib/release-utils.mjs';
import { buildModuleStagePlan, parseArgs } from '../../scripts/build/build-all.mjs';
import { findOfslPackage, loadOfslPackagePlan, ofslNpmDependencies } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { createOfslOutputLayoutEnvironment, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';

const codegenKitVersion = JSON.parse(readFileSync(resolve(repoRoot, 'packages/codegen-kit/package.json'), 'utf8')).version;
const sourceVersion = JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8')).version;
const sourcePackagePlan = loadOfslPackagePlan({ rootDir: repoRoot });
const sourcePackageVersion = (id) => findOfslPackage(sourcePackagePlan, id).version;

function createLayoutTemp(prefix, parent = resolve(repoRoot, 'temp')) {
  mkdirSync(parent, { recursive: true });
  return mkdtempSync(resolve(parent, prefix));
}

function writePackageFixture(directory, name, version) {
  const content = Buffer.from(`${JSON.stringify({ name, version })}\n`);
  const header = Buffer.alloc(512);
  header.write('package/package.json', 0, 'utf8');
  header.write('0000644\0', 100, 'ascii');
  header.write('0000000\0', 108, 'ascii');
  header.write('0000000\0', 116, 'ascii');
  header.write(`${content.length.toString(8).padStart(11, '0')}\0`, 124, 'ascii');
  header.write('00000000000\0', 136, 'ascii');
  header.fill(0x20, 148, 156);
  header[156] = '0'.charCodeAt(0);
  header.write('ustar\0', 257, 'ascii');
  const checksum = [...header].reduce((sum, byte) => sum + byte, 0);
  header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
  const padding = Buffer.alloc((512 - content.length % 512) % 512);
  const filename = `${name.replace(/^@/u, '').replace('/', '-')}-${version}.tgz`;
  writeFileSync(resolve(directory, filename), gzipSync(Buffer.concat([header, content, padding, Buffer.alloc(1024)])));
  return `dist/_artifacts/${filename}`;
}

function fixturePackagePlan(version, overrides = {}, supportVersion = version) {
  const config = JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8'));
  config.version = version;
  config.extensions['openfsn.ofsl'].options.packages = overrides;
  return loadOfslPackagePlan({ rootDir: repoRoot, config, supportPackages: {
    runtime: { name: '@openfsn/ofsl-runtime', version: supportVersion },
    'consumer-kit': { name: '@openfsn/ofsl-consumer-kit', version: supportVersion },
  } });
}

test('布局测试可在尚不存在的父目录中自举独占临时根', () => {
  const workspace = createLayoutTemp('layout-bootstrap-');
  try {
    const freshParent = resolve(workspace, 'not-yet-created');
    assert.equal(existsSync(freshParent), false);
    let child;
    assert.doesNotThrow(() => { child = createLayoutTemp('fixture-', freshParent); });
    assert.equal(existsSync(child), true);
    assert.notEqual(relative(freshParent, child), '');
  } finally {
    const relation = relative(resolve(repoRoot, 'temp'), workspace);
    assert.notEqual(relation, '');
    assert.notEqual(relation, '..');
    assert.equal(isAbsolute(relation), false);
    assert.equal(relation.startsWith(`..${sep}`), false);
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('普通 OFSTD 只接纳来源包计划中的其他 active profile 且保持候选精确集', () => {
  const outputRoot = createLayoutTemp('ofstd-packages-');
  try {
    writeFileSync(resolve(outputRoot, 'README.md'), 'OFSTD 物理 npm 归档集合测试。\n');
    const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: outputRoot });
    const deliveryRoot = resolve(layout.paths.sdk, 'modules/ofstd');
    mkdirSync(layout.paths.packages, { recursive: true });
    const owned = [
      ['@openfsn/ofstd', sourcePackageVersion('composition:ofstd')],
      ...['numeric', 'math', 'binary', 'memory_buffer', 'text_codec', 'collections', 'time', 'deterministic_random', 'atomic', 'synchronization', 'execution', 'debug']
        .map((unit) => [`@openfsn/ofsl-${unit}`, sourcePackageVersion(`unit:${unit}`)]),
      ['@openfsn/ofsl-runtime', sourcePackageVersion('support:runtime')],
      ['@openfsn/ofsl-consumer-kit', sourcePackageVersion('support:consumer-kit')],
      ['@openfsn/codegen-kit', codegenKitVersion],
    ];
    const siblings = [
      ['@openfsn/ofsl-crypto', sourcePackageVersion('composition:crypto')],
      ['@openfsn/ofsl-filesystem', sourcePackageVersion('composition:filesystem')],
      ['@openfsn/ofsl-logger', sourcePackageVersion('unit:logger')],
    ];
    const expectedPackages = owned.map(([name, version]) => writePackageFixture(layout.paths.packages, name, version)).sort();
    const otherProfiles = siblings.map(([name, version]) => writePackageFixture(layout.paths.packages, name, version)).sort();
    const rejectedPackages = [
      ...owned.map(([name]) => writePackageFixture(layout.paths.packages, name, '9.9.9')),
      ...siblings.map(([name]) => writePackageFixture(layout.paths.packages, name, '9.9.9')),
      writePackageFixture(layout.paths.packages, '@openfsn/ofsl-foundation', sourceVersion),
      writePackageFixture(layout.paths.packages, '@openfsn/ofsl-unknown', sourceVersion),
    ].sort();
    const options = { moduleName: 'ofstd', outputRoot, deliveryRoot, layout };
    const collected = collectManifestArtifacts(sourceVersion, options);
    assert.deepEqual(collected.artifacts.filter(({ kind }) => kind === 'package').map(({ path }) => path).sort(), expectedPackages);
    assert.deepEqual(collected.unexpectedPackages.map(({ path }) => path).sort(), rejectedPackages);

    const result = buildManifest(sourceVersion, options);
    const unexpected = result.deliveryFailures.filter((failure) => failure.startsWith('发现未登记 OFSTD package：'))
      .map((failure) => failure.slice('发现未登记 OFSTD package：'.length)).sort();
    assert.deepEqual(unexpected, rejectedPackages);
    const readback = JSON.parse(readFileSync(resolve(outputRoot, result.path), 'utf8'));
    assert.deepEqual(readback.artifacts.filter(({ kind }) => kind === 'package').map(({ path }) => path).sort(), expectedPackages);

    const candidateManifest = { releaseVersion: sourceVersion, requiredProfiles: [{ profile: 'ofstd' }, { profile: 'crypto' }] };
    const candidate = collectManifestArtifacts(sourceVersion, { ...options, candidateManifest });
    assert.deepEqual(candidate.artifacts.filter(({ kind }) => kind === 'package').map(({ path }) => path).sort(), expectedPackages);
    assert.deepEqual(candidate.unexpectedPackages.map(({ path }) => path).sort(),
      [...rejectedPackages, ...otherProfiles.filter((path) => !path.includes('ofsl-crypto-'))].sort());
  } finally {
    const relation = relative(resolve(repoRoot, 'temp'), outputRoot);
    assert.notEqual(relation, '');
    assert.notEqual(relation, '..');
    assert.equal(isAbsolute(relation), false);
    assert.equal(relation.startsWith(`..${sep}`), false);
    rmSync(outputRoot, { recursive: true, force: true });
  }
});

test('普通模块只允许准确 active profile 包并阻断其他实体包', () => {
  const outputRoot = createLayoutTemp('module-packages-');
  try {
    writeFileSync(resolve(outputRoot, 'README.md'), '普通模块物理 npm 归档集合测试。\n');
    const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: outputRoot });
    mkdirSync(layout.paths.packages, { recursive: true });
    const modules = [
      ['@openfsn/ofsl-crypto', sourcePackageVersion('composition:crypto')],
      ['@openfsn/ofsl-filesystem', sourcePackageVersion('composition:filesystem')],
      ['@openfsn/ofsl-logger', sourcePackageVersion('unit:logger')],
    ];
    const ofstd = [
      ['@openfsn/ofstd', sourcePackageVersion('composition:ofstd')],
      ...['numeric', 'math', 'binary', 'memory_buffer', 'text_codec', 'collections', 'time', 'deterministic_random', 'atomic', 'synchronization', 'execution', 'debug']
        .map((unit) => [`@openfsn/ofsl-${unit}`, sourcePackageVersion(`unit:${unit}`)]),
    ];
    const shared = [
      ['@openfsn/ofsl-runtime', sourcePackageVersion('support:runtime')],
      ['@openfsn/ofsl-consumer-kit', sourcePackageVersion('support:consumer-kit')],
      ['@openfsn/codegen-kit', codegenKitVersion],
    ];
    const paths = new Map([...modules, ...ofstd, ...shared].map(([name, version]) =>
      [name, writePackageFixture(layout.paths.packages, name, version)]));
    const rejected = [
      ...[...modules, ...ofstd, ...shared].map(([name]) => writePackageFixture(layout.paths.packages, name, '9.9.9')),
      writePackageFixture(layout.paths.packages, '@openfsn/ofsl-foundation', sourceVersion),
      writePackageFixture(layout.paths.packages, '@openfsn/ofsl-unknown', sourceVersion),
      writePackageFixture(layout.paths.packages, '@openfsn/ofsl-crypto-node', sourceVersion),
      writePackageFixture(layout.paths.packages, '@openfsn/ofsl-unknown-node', sourceVersion),
    ].sort();

    for (const [name] of modules) {
      const moduleName = name.slice('@openfsn/ofsl-'.length);
      const options = { moduleName, outputRoot, deliveryRoot: resolve(layout.paths.sdk, `modules/${moduleName}`), layout };
      const collected = collectManifestArtifacts(sourceVersion, options);
      const expectedPackages = [...shared.map(([sharedName]) => paths.get(sharedName)), paths.get(name)].sort();
      assert.deepEqual(collected.artifacts.filter(({ kind }) => kind === 'package').map(({ path }) => path).sort(), expectedPackages);
      assert.deepEqual(collected.unexpectedPackages.map(({ path }) => path).sort(), rejected);
    }

    const options = { moduleName: 'crypto', outputRoot, deliveryRoot: resolve(layout.paths.sdk, 'modules/crypto'), layout };
    const result = buildManifest(sourceVersion, options);
    assert.ok(result.deliveryFailures.every((failure) => failure.startsWith('发现未登记 package：')));
    const unexpected = result.deliveryFailures.map((failure) => failure.slice('发现未登记 package：'.length)).sort();
    assert.deepEqual(unexpected, rejected);
    const readback = JSON.parse(readFileSync(resolve(outputRoot, result.path), 'utf8'));
    assert.deepEqual(readback.artifacts.filter(({ kind }) => kind === 'package').map(({ path }) => path).sort(),
      [...shared.map(([name]) => paths.get(name)), paths.get('@openfsn/ofsl-crypto')].sort());
  } finally {
    const relation = relative(resolve(repoRoot, 'temp'), outputRoot);
    assert.notEqual(relation, '');
    assert.notEqual(relation, '..');
    assert.equal(isAbsolute(relation), false);
    assert.equal(relation.startsWith(`..${sep}`), false);
    rmSync(outputRoot, { recursive: true, force: true });
  }
});

test('当前 suite 的 release 产物使用各包真实版本和 runtime 依赖', () => {
  const plan = sourcePackagePlan;
  const runtimeVersion = findOfslPackage(plan, 'support:runtime').version;
  assert.equal(plan.suiteVersion, sourceVersion);
  for (const name of ['ofstd', 'crypto', 'filesystem', 'logger', 'database']) {
    const paths = new Set(expectedArtifacts(sourceVersion, { moduleName: name }).map(({ path }) => path));
    for (const support of ['runtime', 'consumer-kit']) {
      const supportVersion = findOfslPackage(plan, `support:${support}`).version;
      const wrongVersion = supportVersion === sourceVersion ? '9.9.9' : sourceVersion;
      assert.equal(paths.has(`dist/_artifacts/openfsn-ofsl-${support}-${supportVersion}.tgz`), true);
      assert.equal(paths.has(`dist/_artifacts/openfsn-ofsl-${support}-${wrongVersion}.tgz`), false);
    }
    const descriptor = findOfslPackage(
      plan,
      name === 'ofstd'
        ? 'composition:ofstd'
        : (name === 'crypto' || name === 'filesystem') ? `composition:${name}` : `unit:${name}`,
    );
    const artifactName = descriptor.name.replace(/^@/u, '').replace('/', '-');
    assert.equal(paths.has(`dist/_artifacts/${artifactName}-${descriptor.version}.tgz`), true);
    assert.equal(ofslNpmDependencies(plan, descriptor)['@openfsn/ofsl-runtime'], runtimeVersion);
  }
  const ofstdPaths = new Set(expectedArtifacts(sourceVersion, { moduleName: 'ofstd' }).map(({ path }) => path));
  const numeric = findOfslPackage(plan, 'unit:numeric');
  assert.equal(ofstdPaths.has(`dist/_artifacts/openfsn-ofsl-numeric-${numeric.version}.tgz`), true);
  assert.equal(ofslNpmDependencies(plan, numeric)['@openfsn/ofsl-runtime'], runtimeVersion);
  assert.equal(ofstdPaths.has(`dist/_artifacts/openfsn-codegen-kit-${codegenKitVersion}.tgz`), true);
  const independent = fixturePackagePlan('2.8.2', {
    'support:runtime': { version: '2.8.1' }, 'support:consumer-kit': { version: '2.8.1' },
    'unit:numeric': { version: '2.8.3' },
  }, '2.8.1');
  const independentPaths = new Set(expectedArtifacts('2.8.2', { moduleName: 'ofstd', packagePlan: independent }).map(({ path }) => path));
  assert.equal(independentPaths.has('dist/_artifacts/openfsn-ofsl-numeric-2.8.3.tgz'), true);
  assert.equal(independentPaths.has('dist/_artifacts/openfsn-ofsl-numeric-2.8.2.tgz'), false);
  assert.throws(() => expectedArtifacts('2.0.0', { moduleName: 'ofstd', packagePlan: independent }), /Source 包计划版本/u);
});

test('普通 module 计划与真实 manifest 收集复用同一版本化输出布局', () => {
  const outputRoot = createLayoutTemp('module-layout-');
  try {
    writeFileSync(resolve(outputRoot, 'README.md'), '本目录由普通交付布局测试独占。\n');
    const args = parseArgs(['--version', sourceVersion, '--module', 'ofstd', '--output-root', outputRoot]);
    const plan = buildModuleStagePlan({ ...args, environment: {} });
    const layout = plan.outputLayout;
    const deliveryRoot = resolve(layout.paths.sdk, 'modules/ofstd');
    assert.equal(layout.paths.sourceRoot, repoRoot);
    assert.equal(layout.paths.version, sourceVersion);
    assert.equal(layout.paths.outputBaseRoot, outputRoot);
    assert.equal(plan.deliveryRoot, deliveryRoot);
    const stageArgs = (name) => plan.stages.find((stage) => stage.name === name).nodeArgs;
    for (const name of ['materialize:sdk', 'test:ofstd-consumer', 'artifact-version-consistency']) {
      const values = stageArgs(name);
      assert.equal(values[values.indexOf('--delivery-root') + 1], deliveryRoot);
    }
    assert.ok(stageArgs('check:release').includes(`--delivery-root=${deliveryRoot}`));
    assert.ok(stageArgs('check:release').includes(`--output-root=${outputRoot}`));
    mkdirSync(layout.paths.packages, { recursive: true });
    const codegenBytes = Buffer.from('真实物理目录测试\n');
    writeFileSync(resolve(layout.paths.packages, `openfsn-codegen-kit-${codegenKitVersion}.tgz`), codegenBytes);
    const result = collectManifestArtifacts(sourceVersion, { moduleName: 'ofstd', outputRoot, deliveryRoot, layout });
    const artifact = result.artifacts.find(({ path }) => path === `dist/_artifacts/openfsn-codegen-kit-${codegenKitVersion}.tgz`);
    assert.equal(artifact.sha256, hash('sha256').update(codegenBytes).digest('hex'));
    assert.equal(result.missing.includes(artifact.path), false);
  } finally {
    const relation = relative(resolve(repoRoot, 'temp'), outputRoot);
    assert.notEqual(relation, '..');
    assert.equal(isAbsolute(relation), false);
    assert.equal(relation.startsWith(`..${sep}`), false);
    rmSync(outputRoot, { recursive: true, force: true });
  }
});

test('普通 release 模式绑定候选布局且模块 manifest 只收本次真实包身份', () => {
  const outputRoot = createLayoutTemp('release-layout-');
  try {
    writeFileSync(resolve(outputRoot, 'README.md'), 'release 布局与包集合测试。\n');
    const args = parseArgs(['--version', sourceVersion, '--module', 'crypto', '--output-root', outputRoot,
      '--mode', 'release', '--candidate-id', 'fixture-a']);
    const plan = buildModuleStagePlan({ ...args, environment: {} });
    const { paths } = plan.outputLayout;
    assert.equal(paths.mode, 'release');
    assert.equal(paths.candidateId, 'fixture-a');
    assert.equal(paths.runRoot, outputRootForCandidate(outputRoot, 'fixture-a', paths.outputTarget));
    assert.equal(plan.deliveryRoot, resolve(paths.sdk, 'modules/crypto'));
    assert.ok(plan.stages.find(({ name }) => name === 'check:release').nodeArgs.includes(`--output-root=${outputRoot}`));
    mkdirSync(paths.packages, { recursive: true });
    const runtimeVersion = findOfslPackage(sourcePackagePlan, 'support:runtime').version;
    const consumerKitVersion = findOfslPackage(sourcePackagePlan, 'support:consumer-kit').version;
    const cryptoVersion = findOfslPackage(sourcePackagePlan, 'composition:crypto').version;
    const loggerVersion = findOfslPackage(sourcePackagePlan, 'unit:logger').version;
    const wrongRuntimeVersion = runtimeVersion === sourceVersion ? '9.9.9' : sourceVersion;
    const wrongCryptoVersion = cryptoVersion === runtimeVersion ? '9.9.9' : runtimeVersion;
    for (const name of [`openfsn-ofsl-runtime-${runtimeVersion}.tgz`, `openfsn-ofsl-runtime-${wrongRuntimeVersion}.tgz`,
      `openfsn-ofsl-consumer-kit-${consumerKitVersion}.tgz`, `openfsn-ofsl-crypto-${cryptoVersion}.tgz`, `openfsn-ofsl-crypto-${wrongCryptoVersion}.tgz`,
      `openfsn-ofsl-logger-${loggerVersion}.tgz`]) {
      writeFileSync(resolve(paths.packages, name), `fixture ${name}\n`);
    }
    const collected = collectManifestArtifacts(sourceVersion, {
      moduleName: 'crypto', outputRoot, deliveryRoot: plan.deliveryRoot, layout: plan.outputLayout,
    });
    const packages = collected.artifacts.filter(({ kind }) => kind === 'package').map(({ path }) => path).sort();
    assert.deepEqual(packages, [
      `dist/_artifacts/openfsn-ofsl-consumer-kit-${consumerKitVersion}.tgz`,
      `dist/_artifacts/openfsn-ofsl-crypto-${cryptoVersion}.tgz`,
      `dist/_artifacts/openfsn-ofsl-runtime-${runtimeVersion}.tgz`,
    ]);
    assert.deepEqual(collected.unexpectedPackages.map(({ path }) => path).sort(), [
      `dist/_artifacts/openfsn-ofsl-crypto-${wrongCryptoVersion}.tgz`, `dist/_artifacts/openfsn-ofsl-runtime-${wrongRuntimeVersion}.tgz`,
    ]);
    const manifest = buildManifest(sourceVersion, { moduleName: 'crypto', outputRoot, deliveryRoot: plan.deliveryRoot, layout: plan.outputLayout });
    assert.equal(manifest.deliveryFailures.length, 2);
    assert.ok(manifest.deliveryFailures.join('\n').includes(`openfsn-ofsl-crypto-${wrongCryptoVersion}.tgz`));
    assert.ok(manifest.deliveryFailures.join('\n').includes(`openfsn-ofsl-runtime-${wrongRuntimeVersion}.tgz`));
  } finally {
    const relation = relative(resolve(repoRoot, 'temp'), outputRoot);
    assert.notEqual(relation, '..');
    assert.equal(isAbsolute(relation), false);
    assert.equal(relation.startsWith(`..${sep}`), false);
    rmSync(outputRoot, { recursive: true, force: true });
  }
});

test('普通构建拒绝错 Source、版本、候选、路径与参数且失败前不写入', () => {
  const root = createLayoutTemp('layout-guards-');
  try {
    writeFileSync(resolve(root, 'README.md'), '布局拒绝边界测试。\n');
    const before = readdirSync(root);
    const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: root, mode: 'release', candidateId: 'fixture-a' });
    const environment = createOfslOutputLayoutEnvironment(layout, {});
    assert.throws(() => buildModuleStagePlan({ version: '2.8.1', module: 'ofstd', outputRoot: root, environment: {} }), /版本.*不一致/u);
    assert.throws(() => buildModuleStagePlan({ version: sourceVersion, module: 'ofstd', outputRoot: root,
      environment: { OPENFSN_OFSL_OUTPUT_LAYOUT: JSON.stringify({ ...JSON.parse(environment.OPENFSN_OFSL_OUTPUT_LAYOUT), sourceRoot: root }) } }), /SourceRoot.*不一致/u);
    assert.throws(() => buildModuleStagePlan({ version: sourceVersion, module: 'ofstd', outputRoot: repoRoot, environment }), /outputBaseRoot.*不一致/u);
    assert.throws(() => buildModuleStagePlan({ version: sourceVersion, module: 'ofstd', outputRoot: root, candidateId: 'fixture-b', environment }), /candidateId.*不一致/u);
    assert.throws(() => parseArgs(['--module', 'ofstd', '--output-root', root, '--output-root', root]), /只能指定一次/u);
    assert.throws(() => parseArgs(['--module', 'ofstd', '--mode=release', '--mode=development']), /只能指定一次/u);
    const deliveryRoot = resolve(layout.paths.sdk, 'modules/ofstd');
    assert.throws(() => collectManifestArtifacts(sourceVersion, { moduleName: 'ofstd', outputRoot: root, layout, deliveryRoot: 'dist/sdk/modules/ofstd' }), /绝对物理路径/u);
    assert.throws(() => collectManifestArtifacts(sourceVersion, { moduleName: 'ofstd', outputRoot: root, layout, deliveryRoot: resolve(root, 'wrong') }), /不在布局 sdk 根内/u);
    assert.throws(() => collectManifestArtifacts(sourceVersion, { moduleName: 'ofstd', outputRoot: root, layout,
      deliveryRoot: resolve(layout.paths.sdk, 'modules/crypto') }), /布局 profile 不一致/u);
    const wrongCandidate = resolve(outputRootForCandidate(root, 'fixture-b'), 'sdk/modules/ofstd');
    assert.throws(() => collectManifestArtifacts(sourceVersion, { moduleName: 'ofstd', outputRoot: root, layout,
      deliveryRoot: wrongCandidate }), /不在布局 sdk 根内/u);
    assert.throws(() => collectManifestArtifacts('2.8.1', { moduleName: 'ofstd', outputRoot: root, layout, deliveryRoot }), /Source 包计划版本/u);
    const child = spawnSync(process.execPath, ['scripts/build/build-all.mjs', '--version', '2.8.1', '--module', 'ofstd', '--output-root', root], {
      cwd: repoRoot, env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'OPENFSN_OFSL_OUTPUT_LAYOUT')), encoding: 'utf8', shell: false, timeout: 30_000, maxBuffer: 1024 * 1024,
    });
    assert.equal(child.status, 1);
    assert.match(child.stderr, /版本.*不一致/u);
    assert.deepEqual(readdirSync(root), before);
  } finally {
    const relation = relative(resolve(repoRoot, 'temp'), root);
    assert.notEqual(relation, '..');
    assert.equal(isAbsolute(relation), false);
    assert.equal(relation.startsWith(`..${sep}`), false);
    rmSync(root, { recursive: true, force: true });
  }
});

function outputRootForCandidate(root, id, outputTarget = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: root }).paths.outputTarget) {
  const candidateKey = hash('sha256').update(id).digest('hex').slice(0, 16);
  return resolve(root, `dist/${outputTarget}/rc-${sourceVersion}-${candidateKey}`);
}

test('0.1.0 release manifest 强制覆盖 OFSC 基础包与 required crypto 资产', () => {
  const paths = new Set(expectedArtifacts('0.1.0', { packagePlan: fixturePackagePlan('0.1.0') }).map((artifact) => artifact.path));
  for (const path of [
    `dist/_artifacts/openfsn-codegen-kit-${codegenKitVersion}.tgz`,
    'dist/_artifacts/openfsn-ofsl-consumer-kit-0.1.0.tgz',
    'dist/_artifacts/openfsn-ofsl-runtime-0.1.0.tgz',
    'dist/_artifacts/openfsn-ofsl-crypto-0.1.0.tgz',
    'dist/sdk/manifest.json',
    'dist/sdk/consumer/consumer-manifest.json',
    'dist/sdk/consumer/native-assets.json',
    'dist/wasm/ofsl_crypto/ofsl_crypto.wasm',
    'cpp/c_api/ofsn_crypto_primitives.h',
  ]) {
    assert.equal(paths.has(path), true, `missing expected release artifact: ${path}`);
  }
});

test('filesystem release manifest 强制覆盖 active WASM / C API 资产', () => {
  const paths = new Set(expectedArtifacts('0.1.0', { moduleName: 'filesystem', packagePlan: fixturePackagePlan('0.1.0') }).map((artifact) => artifact.path));
  for (const path of [
    `dist/_artifacts/openfsn-codegen-kit-${codegenKitVersion}.tgz`,
    'dist/_artifacts/openfsn-ofsl-consumer-kit-0.1.0.tgz',
    'dist/_artifacts/openfsn-ofsl-runtime-0.1.0.tgz',
    'dist/_artifacts/openfsn-ofsl-filesystem-0.1.0.tgz',
    'dist/sdk/manifest.json',
    'dist/sdk/consumer/consumer-manifest.json',
    'dist/sdk/consumer/native-assets.json',
    'dist/wasm/ofsl_filesystem/ofsl_filesystem.wasm',
    'cpp/c_api/ofsn_filesystem_io.h',
  ]) {
    assert.equal(paths.has(path), true, `missing expected filesystem release artifact: ${path}`);
  }
});

test('active profile 的 manifest 必须登记原 Generator 权限目录及共享 policy 头', () => {
  const paths = new Set(expectedArtifacts('2.0.0', { moduleName: 'filesystem', packagePlan: fixturePackagePlan('2.0.0') }).map((artifact) => artifact.path));
  assert.equal(paths.has('dist/metadata/permission-catalog/filesystem.json'), true);
  assert.equal(paths.has('dist/metadata/permission-catalog/filesystem_io.json'), true);
  assert.equal(paths.has('cpp/runtime/ofsn_policy.h'), true);
  assert.equal(paths.has('dist/metadata/permission-catalog/crypto.json'), false);
});

test('release artifact manifest 的 SDK 路径绑定显式 candidate delivery root', () => {
  const deliveryRoot = 'temp/delivery-candidates/1.0.0/filesystem';
  const paths = new Set(expectedArtifacts('1.0.0', { moduleName: 'filesystem', deliveryRoot, packagePlan: fixturePackagePlan('1.0.0') }).map((artifact) => artifact.path));
  assert.equal(paths.has(`${deliveryRoot}/manifest.json`), true);
  assert.equal(paths.has(`${deliveryRoot}/consumer/consumer-manifest.json`), true);
  assert.equal(paths.has('dist/sdk/manifest.json'), false);
  assert.equal(paths.has('dist/sdk/consumer/consumer-manifest.json'), false);
  assert.throws(() => buildManifest('1.0.0', { moduleName: 'filesystem' }), /必须显式指定 --delivery-root/);
});

test('release manifest 不得把 composite Node 物化误报成 formal release 产物', () => {
  const paths = expectedArtifacts('0.1.0', { packagePlan: fixturePackagePlan('0.1.0') }).map((artifact) => artifact.path);
  for (const path of paths) {
    assert.equal(path.includes('/composite/'), false, `unexpected composite artifact in formal release manifest: ${path}`);
  }
});

test('artifact manifest schema 允许 logger profile 且继续拒绝非法 module', () => {
  const schema = loadSchema('ofsl/schema/artifact-manifest.v1.schema.json');
  const manifest = {
    version: '2.0.0',
    module: 'logger',
    profile: 'logger',
    gitCommit: 'a'.repeat(40),
    toolVersions: { node: '22.14.0' },
    artifacts: [{
      path: 'dist/wasm/logger/logger.wasm',
      kind: 'wasm',
      module: 'logger',
      platform: 'web',
      arch: 'wasm32',
      sha256: 'b'.repeat(64),
      sizeBytes: 0,
    }],
    sbom: [],
  };

  assert.deepEqual(validateAgainstSchema(manifest, schema), []);
  assert.notDeepEqual(validateAgainstSchema({ ...manifest, module: 'invalid' }, schema), []);
});

test('fresh output-root 实际接收 artifact hash/readback 与 release 报告写入', () => {
  const outputRoot = mkdtempSync(resolve(repoRoot, 'temp/plan0042-release-output-root-'));
  const deliveryRoot = resolve(outputRoot, 'dist/sdk/modules/crypto');
  const canonicalPaths = [
    resolve(repoRoot, 'reports/release/2.0.0/artifact_manifest.json'),
    resolve(repoRoot, 'reports/release/2.0.0/audit_report.json'),
  ];
  const canonicalBefore = canonicalPaths.map((path) => existsSync(path) ? readFileSync(path) : null);
  try {
    writeFileSync(resolve(outputRoot, 'README.md'), '中文说明：本测试仅验证 fresh output-root 的读写路由。\n', 'utf8');
    const packagePlan = fixturePackagePlan('2.0.0');
    const expected = expectedArtifacts('2.0.0', { moduleName: 'crypto', outputRoot, deliveryRoot, packagePlan });
    const codegenPackagePath = `dist/_artifacts/openfsn-codegen-kit-${codegenKitVersion}.tgz`;
    assert.equal(expected.some((spec) => spec.path === codegenPackagePath), true);
    assert.equal(expected.some((spec) => spec.path === 'dist/_artifacts/openfsn-codegen-kit-2.0.0.tgz'), false);
    for (const spec of expected) {
      if (!spec.path.startsWith('dist/_artifacts/') && !spec.path.startsWith('dist/sdk/modules/crypto/')) continue;
      const path = resolve(outputRoot, spec.path);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, Buffer.from(`candidate fixture: ${spec.path}\n`, 'utf8'));
    }
    const packagePath = 'dist/_artifacts/openfsn-ofsl-crypto-2.0.0.tgz';
    const packageBytes = readFileSync(resolve(outputRoot, packagePath));
    const codegenBytes = readFileSync(resolve(outputRoot, codegenPackagePath));
    assert.equal(fileExists(packagePath, { rootDir: outputRoot }), true);
    assert.equal(sha256OfFile(packagePath, { rootDir: outputRoot }), hash('sha256').update(packageBytes).digest('hex'));
    assert.match(readText('dist/sdk/modules/crypto/manifest.json', { rootDir: outputRoot }), /candidate fixture/u);

    const codegen = expected.find((spec) => spec.path === codegenPackagePath);
    const readbackFailures = validateOfstdArtifactManifest({
      version: '2.0.0', module: 'ofstd', gitCommit: 'a'.repeat(40), toolVersions: {},
      artifacts: [{ ...codegen, sha256: hash('sha256').update(codegenBytes).digest('hex'), sizeBytes: codegenBytes.length }],
    }, { rootDir: repoRoot, outputRoot, deliveryRoot, packagePlan, verifyFiles: true });
    assert.equal(readbackFailures.some((failure) => failure.includes(codegenPackagePath) && /sha256|sizeBytes/.test(failure)), false);
    assert.equal(readbackFailures.some((failure) => failure.includes(`缺失当前 OFSTD 预期产物：${codegenPackagePath}`)), false);

    const reportPath = writeCanonicalJson('reports/release/2.0.0/artifact_manifest.json', { version: '2.0.0', artifacts: [{ ...codegen, sha256: hash('sha256').update(codegenBytes).digest('hex'), sizeBytes: codegenBytes.length }] }, { rootDir: outputRoot });
    assert.equal(reportPath, 'reports/release/2.0.0/artifact_manifest.json');
    assert.equal(JSON.parse(readText(reportPath, { rootDir: outputRoot })).artifacts[0].path, codegenPackagePath);
  } finally {
    canonicalPaths.forEach((path, index) => {
      assert.equal(existsSync(path), canonicalBefore[index] !== null);
      if (canonicalBefore[index] !== null) assert.deepEqual(readFileSync(path), canonicalBefore[index]);
    });
    const relation = relative(resolve(repoRoot, 'temp'), outputRoot);
    assert.notEqual(relation, '..');
    assert.equal(relation.startsWith(`..${sep}`), false);
    rmSync(outputRoot, { recursive: true, force: true });
  }
});
