import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { createOfslOutputLayoutEnvironment, resolveOfslOutputLayout } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { jsonBytes, regularFiles, sha256 } from '../../../scripts/sdk/versioned-delivery-candidate.mjs';
import { runTar } from '../../../scripts/sdk/versioned-delivery.mjs';
import { packOne } from '../../../scripts/sdk/pack.mjs';

export const root = resolve(import.meta.dirname, '../../..');
const taskRoot = resolve(root, 'temp/independent-versions-1103/build-delivery-tests');

export function historicalSourceConfig(config, { output = 'dist' } = {}) {
  return { ...config, directories: {
    source: [...config.directories.source], output, generated: 'generated', build: 'build',
    sdk: 'sdk', libraries: 'lib', packages: '_artifacts',
  } };
}

export function writeDeliveryAssets(put, sdk, unit) {
  const definitions = [
    { path: `modules/${unit}/c/bin/windows-x64/ofsl_${unit}.dll`, kind: 'native_dynamic_library',
      target: 'core_c_api', platform: 'windows', arch: 'x64' },
    { path: `modules/${unit}/js/${unit}.wasm`, kind: 'wasm_module',
      target: 'ts', platform: 'wasm32', arch: 'wasm32' },
  ];
  return definitions.map((asset) => {
    const bytes = Buffer.from(`fixture ${asset.path}\n`);
    put(resolve(sdk, asset.path), bytes);
    return { ...asset, module: unit, package: null, bytes: bytes.length, sha256: sha256(bytes) };
  });
}

export function fixture(t, profile = 'crypto', { suite = '2.8.0', support = suite, separateOutput = true } = {}) {
  mkdirSync(taskRoot, { recursive: true });
  if (!existsSync(resolve(taskRoot, 'README.md'))) writeFileSync(resolve(taskRoot, 'README.md'), '# 本机构建分发夹具\n仅验证分发边界；CI verifier 与 profile readback 用显式测试替身，不作为真实 full CI 证据。\n', { flag: 'wx' });
  const owner = mkdtempSync(resolve(taskRoot, 'case-'));
  t.after(() => rmSync(owner, { recursive: true }));
  const put = (path, value) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, typeof value === 'object' && !Buffer.isBuffer(value) ? jsonBytes(value) : value);
  };
  const config = historicalSourceConfig(JSON.parse(readFileSync(resolve(root, 'openfsn.package.json'))));
  config.version = suite;
  config.extensions['openfsn.ofsl'].options.profiles = [profile];
  config.extensions['openfsn.ofsl'].options.packages = {
    'support:runtime': { version: support }, 'support:consumer-kit': { version: support },
  };
  put(resolve(owner, 'openfsn.package.json'), config);
  const registry = JSON.parse(readFileSync(resolve(root, 'ofsl/registry/modules.json')));
  const units = registry.sdkCompositions[profile]?.contractUnits ?? [profile];
  registry.modules = Object.fromEntries(units.map((unit) => [unit, registry.modules[unit]]));
  registry.sdkCompositions = registry.sdkCompositions[profile] ? { [profile]: registry.sdkCompositions[profile] } : {};
  registry.activeProfiles = [profile];
  registry.familyValueBindings = [];
  put(resolve(owner, 'ofsl/registry/modules.json'), registry);
  put(resolve(owner, 'ofsl/registry/sdk-targets.json'), readFileSync(resolve(root, 'ofsl/registry/sdk-targets.json')));
  const outputBaseRoot = separateOutput ? resolve(owner, 'output') : owner;
  const layout = resolveOfslOutputLayout({ sourceRoot: owner, outputBaseRoot, mode: 'development', outputTarget: 'windows-x64' });
  const runRoot = layout.paths.runRoot;
  const releasesRoot = resolve(layout.paths.outputRoot, layout.paths.outputTarget, 'releases');
  const sdk = resolve(runRoot, 'sdk/modules', profile);
  const archiveRoot = resolve(runRoot, '_artifacts');
  const supports = ['@openfsn/ofsl-runtime', '@openfsn/ofsl-consumer-kit'];
  const businessNames = registry.sdkCompositions[profile]?.packageName
    ? [registry.sdkCompositions[profile].packageName]
    : units.map((unit) => unit === 'foundation' ? '@openfsn/ofstd' : `@openfsn/ofsl-${unit}`);
  const names = [...businessNames, ...supports];
  const versionOf = (name) => supports.includes(name) ? support : suite;
  const metadata = new Map();
  const repack = (name) => {
    const packageRoot = resolve(owner, `package-staging/${name.split('/')[1]}/package`);
    mkdirSync(archiveRoot, { recursive: true });
    runTar(['-czf', resolve(archiveRoot, `${name.slice(1).replace('/', '-')}-${versionOf(name)}.tgz`),
      '-C', dirname(packageRoot), ...regularFiles(packageRoot).map((path) => `package/${path}`)], owner);
  };
  for (const name of names) {
    const pkg = { name, version: versionOf(name), type: 'module', exports: { '.': './entry.js' },
      ...(!supports.includes(name) ? { dependencies: { '@openfsn/ofsl-runtime': support } } : {}) };
    if (!supports.includes(name)) pkg.exports['./api'] = './docs/api/base.api.json';
    metadata.set(name, pkg);
    if (supports.includes(name)) put(resolve(owner, `packages/${name.split('/')[1]}/package.json`), pkg);
    const packageRoot = resolve(owner, `package-staging/${name.split('/')[1]}/package`);
    put(resolve(packageRoot, 'package.json'), pkg);
    put(resolve(packageRoot, 'entry.js'), 'export const value = 42;\r\n');
    if (!supports.includes(name)) put(resolve(packageRoot, 'docs/api/base.api.json'), {
      schemaVersion: 1, package: { name, version: pkg.version },
      bindings: [{ id: 'js', language: 'javascript', format: 'module', entry: 'entry.js' }], symbols: [],
      includes: [{ category: 'public', file: 'fragments/part-0001.api.json' }],
    });
    if (!supports.includes(name)) put(resolve(packageRoot, 'docs/api/fragments/part-0001.api.json'), {
      schemaVersion: 1, symbols: [{ id: 'public.value', kind: 'constant', name: 'value', bindings: [{ id: 'js', name: 'value' }] }],
    });
    repack(name);
  }
  for (const [index, name] of businessNames.entries()) {
    const unit = units[index];
    put(resolve(sdk, `modules/${unit}/ts/package.json`), metadata.get(names[index]));
    put(resolve(sdk, `modules/${unit}/ts/entry.js`), 'export const value = 42;\r\n');
  }
  const assets = writeDeliveryAssets(put, sdk, units[0]);
  const sourcePath = (path) => relative(owner, path).replaceAll('\\', '/');
  put(resolve(sdk, 'consumer/consumer-manifest.json'), {
    schemaVersion: 'ofsl-consumer-manifest@1', assetRoot: '..',
    modules: units.map((id) => ({ id })),
    packages: names.map((name, index) => ({ name, version: versionOf(name),
      directory: sourcePath(supports.includes(name) ? resolve(owner, 'packages', name.split('/')[1]) : resolve(sdk, 'modules', units[index], 'ts')),
      artifact: { path: sourcePath(resolve(archiveRoot, `${name.slice(1).replace('/', '-')}-${versionOf(name)}.tgz`)), exists: true } })),
    routes: [], nativeAssets: assets, source: { sdkManifest: sourcePath(resolve(sdk, 'manifest.json')) }, assets,
  });
  put(resolve(sdk, 'consumer/native-assets.json'), { schemaVersion: 'ofsl-native-assets@1', sourceConsumerManifest: 'consumer-manifest.json', assets });
  const refreshManifest = () => put(resolve(sdk, 'manifest.json'), {
    releaseVersion: suite, modules: units, selection: { profile, modules: units },
    artifactsDir: '../../../_artifacts', files: regularFiles(sdk).filter((path) => path !== 'manifest.json').map((path) => {
      const bytes = readFileSync(resolve(sdk, path));
      return { path, bytes: bytes.length, sha256: sha256(bytes) };
    }),
  });
  refreshManifest();
  const executionPath = resolve(owner, 'temp/fixture-ci/execution.json');
  const raw = Buffer.from('夹具：分发数据边界验证，不是实际 full CI\n');
  put(resolve(dirname(executionPath), 'fixture.stdout.raw'), raw);
  put(resolve(dirname(executionPath), 'fixture.stderr.raw'), Buffer.alloc(0));
  put(executionPath, { profile: 'full', fixtureOnly: true, stages: [{ name: 'fixture-only', raw: {
    stdout: { path: 'fixture.stdout.raw', bytes: raw.length, sha256: sha256(raw) },
    stderr: { path: 'fixture.stderr.raw', bytes: 0, sha256: sha256(Buffer.alloc(0)) },
  } }] });
  const options = { rootDir: owner, environment: createOfslOutputLayoutEnvironment(layout), packOne, validateProfile() {}, verifyCi() {
    return { executionComplete: true, executionMetadataComplete: false,
      requiredStages: ['fixture-only'], executedStages: ['fixture-only'], verifiedReusedStages: [] };
  } };
  return { owner, outputBaseRoot, runRoot, releasesRoot, sdk, archiveRoot, executionPath, put, refreshManifest, repack, options,
    args: ['--from-build', runRoot, '--ci-execution', executionPath] };
}
