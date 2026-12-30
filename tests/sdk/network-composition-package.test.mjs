#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import {
  assembleSdkCompositionPackage,
  withTemporarySdkCompositionPackageAssembly,
} from '../../scripts/sdk/assemble-sdk-composition-package.mjs';
import {
  materializeSdkCompositionCpp,
  resolveSdkCompositionCppDeliveryPlan,
} from '../../scripts/sdk/materialize-sdk-composition.mjs';
import {
  npmArtifactFileName,
  runShell,
  sdkCompositionTsPackage,
  tsPackage,
  withTemporaryCanonicalNpmPackageNames,
  withTemporaryPackageVersions,
} from '../../scripts/sdk/sdk-packages.mjs';
import { resolveNpmPackEnvironment, resolvePackDescriptors, resolvePackGenerationModules } from '../../scripts/sdk/pack.mjs';
import { loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { nativeStaticLinkMetadataName } from '../../scripts/native/native-static-link-closure.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const units = [
  ['network_capability', 'Network'],
  ['network_dns', 'DNS'],
  ['network_tcp', 'TCP'],
  ['network_udp', 'UDP'],
];
const fixtureUnits = [
  ...units,
  ['network_http', 'HTTP'],
  ['network_websocket', 'WebSocket'],
  ['network_server', 'Server'],
];

function makeFixture() {
  const rootDir = mkRepoTempDir(repoRoot, ['sdk-net'], 'fixture');
  write(rootDir, 'README.md', 'Network SDK 夹具。\n');
  const packageConfig = JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8'));
  packageConfig.version = '2.0.0';
  packageConfig.extensions['openfsn.ofsl'].options.packages = {
    'support:runtime': { version: '2.0.0' },
    'support:consumer-kit': { version: '2.0.0' },
  };
  packageConfig.extensions['openfsn.ofsl'].options.native = { defaultLinkage: 'static', libraryGroups: [] };
  write(rootDir, 'openfsn.package.json', `${JSON.stringify(packageConfig, null, 2)}\n`);
  for (const name of ['runtime', 'consumer-kit']) {
    const metadata = JSON.parse(readFileSync(resolve(repoRoot, `packages/ofsl-${name}/package.json`), 'utf8'));
    write(rootDir, `packages/ofsl-${name}/package.json`, JSON.stringify({ ...metadata, version: '2.0.0' }) + '\n');
  }
  const modules = Object.fromEntries(units.map(([name, sdkSurface]) => [name, { sdkSurface, sdkTargets: ['ts'] }]));
  for (const [name, sdkSurface] of fixtureUnits.slice(units.length)) {
    modules[name] = { sdkSurface, sdkTargets: ['ts'] };
  }
  const sdkCompositions = {
    network: {
      sdkSurface: 'Network',
      contractUnits: units.map(([name]) => name),
      sdkTargets: ['ts', 'cpp_sdk'],
      family: 'network',
      packageName: '@openfsn/ofsl-network',
      identity: { kind: 'sdk_composition', name: 'network', packageName: '@openfsn/ofsl-network' },
    },
    network_http: {
      sdkSurface: 'HTTP',
      contractUnits: ['network_http'],
      sdkTargets: ['ts', 'cpp_sdk'],
      family: 'network',
      packageName: '@openfsn/ofsl-network-http',
      identity: { kind: 'sdk_composition', name: 'network_http', packageName: '@openfsn/ofsl-network-http' },
    },
    network_websocket: {
      sdkSurface: 'WebSocket',
      contractUnits: ['network_websocket'],
      sdkTargets: ['ts', 'cpp_sdk'],
      family: 'network',
      packageName: '@openfsn/ofsl-network-websocket',
      identity: { kind: 'sdk_composition', name: 'network_websocket', packageName: '@openfsn/ofsl-network-websocket' },
    },
    network_server: {
      sdkSurface: 'Server',
      contractUnits: ['network_server'],
      sdkTargets: ['ts', 'cpp_sdk'],
      family: 'network',
      packageName: '@openfsn/ofsl-network-server',
      identity: { kind: 'sdk_composition', name: 'network_server', packageName: '@openfsn/ofsl-network-server' },
    },
  };
  const familyValueBindings = [
    {
      consumerUnit: 'network_http',
      exposure: 'sdk_only',
      ownerUnit: 'network_capability',
      logicalType: 'Header',
      wireType: 'HeaderWire',
    },
  ];
  write(rootDir, 'ofsl/registry/modules.json', `${JSON.stringify({ modules, sdkCompositions, familyValueBindings }, null, 2)}\n`);
  for (const [moduleName, surface] of fixtureUnits) {
    for (const extension of ['js', 'd.ts']) {
      write(rootDir, `dist/ts/${moduleName}/${surface}.${extension}`, `export class ${surface} {}\n`);
      write(rootDir, `dist/ts/${moduleName}/${surface}Types.${extension}`, `export const unit = '${moduleName}';\n`);
      write(rootDir, `dist/ts/${moduleName}/owners/001-${moduleName}.${extension}`, `export const owner = '${surface}';\n`);
    }
    write(rootDir, `dist/ts/${moduleName}/owners/ignored.ts`, '不得进入聚合包\n');
    write(rootDir, `dist/ts/${moduleName}/package.json`, `${JSON.stringify({
      name: `@openfsn/ofsl-${moduleName}`,
      version: '2.0.0',
      type: 'module',
      dependencies: {
        '@openfsn/ofsl-runtime': '2.0.0',
        ...(moduleName === 'network_http' ? { '@openfsn/ofsl-network': '2.0.0' } : {}),
      },
    }, null, 2)}\n`);
    write(rootDir, `dist/wasm/${moduleName}/${moduleName}.js`, `export default async function load${surface}() {}\n`);
    write(rootDir, `dist/wasm/${moduleName}/${moduleName}.wasm`, `wasm:${moduleName}`);
  }
  return rootDir;
}

function write(rootDir, relativePath, content) {
  const path = resolve(rootDir, relativePath);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

function independentVersionPlan(rootDir, id) {
  const config = JSON.parse(readFileSync(resolve(rootDir, 'openfsn.package.json'), 'utf8'));
  config.extensions['openfsn.ofsl'].options.packages = {
    [id]: { version: '2.1.0' },
    ...(id === 'unit:network_http' ? { 'composition:network': { version: '3.0.0' } } : {}),
  };
  return loadOfslPackagePlan({ rootDir, config });
}

function listFiles(rootDir, relativePath = '') {
  const root = resolve(rootDir, relativePath);
  if (!existsSync(root)) return [];
  const result = [];
  const visit = (directory, prefix) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) visit(path, relative);
      else result.push(relative);
    }
  };
  visit(root, '');
  return result.sort();
}

function withFixtureNpmCache(rootDir, callback) {
  const previousCache = process.env.npm_config_cache;
  process.env.npm_config_cache = resolve(rootDir, 'temp', 'npm-cache');
  try {
    return callback();
  } finally {
    if (previousCache === undefined) delete process.env.npm_config_cache;
    else process.env.npm_config_cache = previousCache;
  }
}

function lockFailure(code) {
  const error = new Error('fixture package.json lock');
  error.code = code;
  return error;
}

function packageJsonTransactionTemporaryFiles(packageJsonPath) {
  return readdirSync(dirname(packageJsonPath))
    .filter((name) => name.startsWith('package.json.ofsl-txn-'));
}

function writeCppMaterializeInputs(rootDir) {
  for (const name of ['ofsn_alloc.h', 'ofsn_authority.h', 'ofsn_context.h', 'ofsn_policy.h', 'ofsn_random.h', 'ofsn_runtime.h', 'ofsn_runtime_debug.h', 'ofsn_status.h']) {
    write(rootDir, `cpp/runtime/${name}`, `runtime:${name}\n`);
  }
  const runtimeArchive = { target: 'ofsl_runtime', path: 'dependencies/ofsl_runtime/ofsl_runtime.lib' };
  write(rootDir, `build/native/${runtimeArchive.path}`, 'runtime\n');
  for (const [moduleName, surface] of fixtureUnits) {
    write(rootDir, `dist/cpp_sdk/${moduleName}/${surface}.hpp`, `header:${surface}\n`);
    write(rootDir, `dist/cpp_sdk/${moduleName}/${surface}Types.hpp`, `types:${surface}\n`);
    write(rootDir, `dist/cpp_sdk/${moduleName}/${surface}.cpp`, `source:${surface}\n`);
    write(rootDir, `dist/cpp_sdk/${moduleName}/${surface}.sources.json`, `${JSON.stringify({
      format: 'ofsl.cpp-sdk-sources.v1',
      module: moduleName,
      surface,
      sources: [`${surface}.cpp`],
      privateSupport: [],
    }, null, 2)}\n`);
    write(rootDir, `cpp/c_api/ofsn_${moduleName}.h`, `c-api:${moduleName}\n`);
    write(rootDir, `build/native/${moduleName}/ofsl_${moduleName}_static.lib`, `unit:${moduleName}\n`);
    write(rootDir, `build/native/${moduleName}/${nativeStaticLinkMetadataName({ id: moduleName })}`, `${JSON.stringify({
      format: 'ofsl.native-static-link.v1',
      library: moduleName,
      units: [moduleName],
      archives: [runtimeArchive],
      systemLibraries: ['bcrypt'],
    }, null, 2)}\n`);
  }
  write(rootDir, 'build/native/network-providers/ofsl_network_native_runtime_v1.dll', 'network-runtime\n');
  write(rootDir, 'build/native/network-providers/ofsl_network_native_runtime_v1.lib', 'network-runtime-import\n');
}

test('network composition 组装精确身份、公开 owner/types 与四单元 WASM glue', () => {
  const rootDir = makeFixture();
  try {
    const descriptor = assembleSdkCompositionPackage({ rootDir, compositionName: 'network' });
    assert.equal(descriptor.name, '@openfsn/ofsl-network');
    assert.equal(descriptor.dir, resolve(rootDir, 'dist', 'ts', 'network'));
    const packageJson = JSON.parse(readFileSync(resolve(descriptor.dir, 'package.json'), 'utf8'));
    assert.equal(packageJson.name, '@openfsn/ofsl-network');
    assert.equal(packageJson.version, '2.0.0');
    assert.equal(packageJson.license, JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8')).license);
    assert.ok(packageJson.files.includes('docs/api'));
    assert.equal(packageJson.exports['./api'], './docs/api/base.api.json');
    assert.deepEqual(packageJson.dependencies, { '@openfsn/ofsl-runtime': '2.0.0' });
    assert.equal(packageJson.exports['.'].default, './units/network_capability/Network.js');
    for (const [moduleName, surface] of units) {
      assert.equal(packageJson.exports[`./${surface}`].default, `./units/${moduleName}/${surface}.js`);
      assert.equal(packageJson.exports[`./${surface}Types`].types, `./units/${moduleName}/${surface}Types.d.ts`);
      assert.equal(packageJson.exports[`./${moduleName}/wasm`], `./units/${moduleName}/${moduleName}.wasm.js`);
      assert.ok(existsSync(resolve(descriptor.dir, `units/${moduleName}/${moduleName}.wasm`)));
      assert.ok(existsSync(resolve(descriptor.dir, `units/${moduleName}/${moduleName}.wasm.js`)));
      const ownerPath = resolve(descriptor.dir, `units/${moduleName}/owners/001-${moduleName}.js`);
      assert.ok(existsSync(resolve(dirname(ownerPath), `../${moduleName}.wasm.js`)));
    }
    assert.equal(existsSync(resolve(descriptor.dir, 'Network.js')), false);
    assert.ok(listFiles(rootDir, 'dist/ts/network').every((name) =>
      !name.endsWith('.ts') || name.endsWith('.d.ts')));
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test('composition 公开 API 路径', () => {
  const rootDir = makeFixture();
  try {
    const configPath = resolve(rootDir, 'openfsn.package.json');
    const config = JSON.parse(readFileSync(configPath));
    config.api = 'reference/catalog/public.json';
    writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
    const descriptor = assembleSdkCompositionPackage({ rootDir, compositionName: 'network' });
    const metadata = JSON.parse(readFileSync(resolve(descriptor.dir, 'package.json')));
    assert.equal(metadata.exports['./api'], './reference/catalog/public.json');
    assert.ok(metadata.files.includes('reference/catalog'));
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test('network composition 临时组装与独立 package version 均完整回滚', () => {
  const rootDir = makeFixture();
  try {
    write(rootDir, 'dist/ts/network/sentinel.txt', 'existing\n');
    const before = listFiles(rootDir, 'dist/ts/network');
    withTemporarySdkCompositionPackageAssembly({ rootDir, compositionName: 'network' }, (descriptor) => {
      assert.equal(readFileSync(resolve(descriptor.dir, 'package.json'), 'utf8').includes('2.0.0'), true);
      withTemporaryPackageVersions([descriptor], independentVersionPlan(rootDir, 'composition:network'), () => {
        const packageJson = JSON.parse(readFileSync(resolve(descriptor.dir, 'package.json'), 'utf8'));
        assert.equal(packageJson.version, '2.1.0');
        assert.equal(packageJson.dependencies['@openfsn/ofsl-runtime'], '2.0.0');
        assert.equal(npmArtifactFileName(descriptor.name, packageJson.version), 'openfsn-ofsl-network-2.1.0.tgz');
        const packOutput = resolve(rootDir, 'temp', 'network-pack-output');
        mkdirSync(packOutput, { recursive: true });
        withFixtureNpmCache(rootDir, () => {
          runShell(`npm pack --pack-destination "${packOutput}"`, descriptor.dir);
        });
        assert.ok(existsSync(resolve(packOutput, 'openfsn-ofsl-network-2.1.0.tgz')));
      });
      const restored = JSON.parse(readFileSync(resolve(descriptor.dir, 'package.json'), 'utf8'));
      assert.equal(restored.version, '2.0.0');
      assert.equal(restored.dependencies['@openfsn/ofsl-runtime'], '2.0.0');
    });
    assert.deepEqual(listFiles(rootDir, 'dist/ts/network'), before);
    assert.equal(readFileSync(resolve(rootDir, 'dist/ts/network/sentinel.txt'), 'utf8'), 'existing\n');
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test('composition 缺单元或 source link 时 fail-fast 且不留下半组装目录', (t) => {
  const missingRoot = makeFixture();
  try {
    rmSync(resolve(missingRoot, 'dist/wasm/network_udp/network_udp.wasm'), { force: true });
    assert.throws(
      () => assembleSdkCompositionPackage({ rootDir: missingRoot, compositionName: 'network' }),
      /network_udp\.wasm/,
    );
    assert.equal(existsSync(resolve(missingRoot, 'dist/ts/network')), false);
  } finally {
    rmSync(missingRoot, { recursive: true, force: true });
  }

  const linkRoot = makeFixture();
  try {
    const source = resolve(linkRoot, 'dist', 'ts', 'network_dns');
    const linked = resolve(linkRoot, 'dist', 'ts', 'network_dns-real');
    renameSync(source, linked);
    try {
      symlinkSync(linked, source, 'junction');
    } catch (error) {
      t.diagnostic(`当前环境不能创建 Junction fixture：${error.code ?? error.message}`);
      return;
    }
    assert.throws(
      () => assembleSdkCompositionPackage({ rootDir: linkRoot, compositionName: 'network' }),
      /symlink|Junction|link/u,
    );
    assert.equal(existsSync(resolve(linkRoot, 'dist/ts/network')), false);
  } finally {
    rmSync(linkRoot, { recursive: true, force: true });
  }
});

test('pack 生成闭包补齐单 network_server 的声明 SDK owner，保持所选 unit 不变', () => {
  const selected = Object.freeze(['network_server']);
  assert.deepEqual(resolvePackGenerationModules(selected), ['network_server', 'network_capability']);
  assert.deepEqual(selected, ['network_server']);
});

test('pack 生成闭包去重 owner，且不扩展无 SDK 依赖的 unit', () => {
  const selected = Object.freeze(['network_server', 'network_capability', 'network_server']);
  assert.deepEqual(resolvePackGenerationModules(selected), ['network_server', 'network_capability']);
  assert.deepEqual(selected, ['network_server', 'network_capability', 'network_server']);
  assert.deepEqual(resolvePackGenerationModules(['crypto']), ['crypto']);
});

test('pack 生成闭包直接消费注入 registry 的 owner 声明', () => {
  const registry = { modules: { consumer: {} }, sdkCompositions: {}, activeProfiles: ['consumer'], familyValueBindings: [
    { consumerUnit: 'consumer', ownerUnit: 'owner' },
    { consumerUnit: 'consumer', ownerUnit: 'owner' },
    { consumerUnit: 'unselected', ownerUnit: 'unrelated' },
  ] };
  assert.deepEqual(resolvePackGenerationModules(['consumer'], { registry }), ['consumer', 'owner']);
});

test('pack descriptor 对 network 聚合为单包且同名 single-unit composition 使用连字符身份', () => {
  const rootDir = makeFixture();
  try {
    const generatedRoot = resolve(rootDir, 'dist');
    const networkDescriptor = sdkCompositionTsPackage('network', { rootDir, registryRoot: rootDir, generatedRoot });
    assert.equal(networkDescriptor.name, '@openfsn/ofsl-network');
    assert.equal(npmArtifactFileName(networkDescriptor.name, '2.1.0'), 'openfsn-ofsl-network-2.1.0.tgz');
    assert.deepEqual(
      resolvePackDescriptors({ moduleNames: units.map(([name]) => name), compositionName: 'network', rootDir, generatedRoot })
        .map(({ pkg }) => pkg.name),
      ['@openfsn/ofsl-network'],
    );
    const httpDescriptor = tsPackage('network_http', { rootDir, registryRoot: rootDir, generatedRoot });
    assert.equal(httpDescriptor.name, '@openfsn/ofsl-network-http');
    const httpPackagePath = resolve(httpDescriptor.dir, 'package.json');
    assert.equal(JSON.parse(readFileSync(httpPackagePath, 'utf8')).name, '@openfsn/ofsl-network_http');
    const packOutput = resolve(rootDir, 'temp', 'npm-pack-output');
    mkdirSync(packOutput, { recursive: true });
    withTemporaryCanonicalNpmPackageNames([httpDescriptor], () => {
      assert.equal(JSON.parse(readFileSync(httpPackagePath, 'utf8')).name, '@openfsn/ofsl-network-http');
      withTemporaryPackageVersions([httpDescriptor], independentVersionPlan(rootDir, 'unit:network_http'), () => {
        const temporaryPackage = JSON.parse(readFileSync(httpPackagePath, 'utf8'));
        assert.equal(temporaryPackage.dependencies['@openfsn/ofsl-network'], '3.0.0');
        withFixtureNpmCache(rootDir, () => {
          runShell(`npm pack --pack-destination "${packOutput}"`, httpDescriptor.dir);
          assert.ok(existsSync(resolve(packOutput, 'openfsn-ofsl-network-http-2.1.0.tgz')));
        });
      });
    });
    const restoredHttpPackage = JSON.parse(readFileSync(httpPackagePath, 'utf8'));
    assert.equal(restoredHttpPackage.name, '@openfsn/ofsl-network_http');
    assert.equal(restoredHttpPackage.dependencies['@openfsn/ofsl-network'], '2.0.0');
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test('临时 package 名称恢复遇到 EPERM 时有界重试并精确保留原始字节', () => {
  const rootDir = makeFixture();
  try {
    const descriptor = tsPackage('network_http', { rootDir, registryRoot: rootDir, generatedRoot: resolve(rootDir, 'dist') });
    const packageJsonPath = resolve(descriptor.dir, 'package.json');
    const original = readFileSync(packageJsonPath, 'utf8');
    const delays = [];
    let restoreAttempts = 0;
    withTemporaryCanonicalNpmPackageNames([descriptor], () => {
      assert.equal(JSON.parse(readFileSync(packageJsonPath, 'utf8')).name, '@openfsn/ofsl-network-http');
    }, {
      renameFile(source, destination) {
        if (destination === packageJsonPath && readFileSync(source, 'utf8') === original && restoreAttempts++ === 0) {
          throw lockFailure('EPERM');
        }
        renameSync(source, destination);
      },
      sleep(milliseconds) {
        delays.push(milliseconds);
      },
    });
    assert.deepEqual(delays, [50]);
    assert.equal(readFileSync(packageJsonPath, 'utf8'), original);
    assert.deepEqual(packageJsonTransactionTemporaryFiles(packageJsonPath), []);
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test('临时 package version 对 apply 与持续数秒的恢复锁使用原子替换，并清理临时文件', () => {
  const rootDir = makeFixture();
  try {
    const descriptor = tsPackage('network_http', { rootDir, registryRoot: rootDir, generatedRoot: resolve(rootDir, 'dist') });
    const packageJsonPath = resolve(descriptor.dir, 'package.json');
    const original = readFileSync(packageJsonPath, 'utf8');
    const delays = [];
    const applyLockCodes = ['UNKNOWN', 'EPERM', 'EBUSY'];
    const restoreLockCodes = ['UNKNOWN', 'EPERM', 'EBUSY', 'UNKNOWN', 'EPERM', 'EBUSY', 'UNKNOWN'];
    let applyAttempts = 0;
    let restoreAttempts = 0;
    withTemporaryPackageVersions([descriptor], independentVersionPlan(rootDir, 'unit:network_http'), () => {
      assert.equal(JSON.parse(readFileSync(packageJsonPath, 'utf8')).version, '2.1.0');
    }, {
      renameFile(source, destination) {
        if (destination === packageJsonPath) {
          const isRestore = readFileSync(source, 'utf8') === original;
          const lockCodes = isRestore ? restoreLockCodes : applyLockCodes;
          const attempt = isRestore ? restoreAttempts++ : applyAttempts++;
          if (attempt < lockCodes.length) throw lockFailure(lockCodes[attempt]);
        }
        renameSync(source, destination);
      },
      sleep(milliseconds) {
        delays.push(milliseconds);
      },
    });
    assert.equal(applyAttempts, applyLockCodes.length + 1);
    assert.equal(restoreAttempts, restoreLockCodes.length + 1);
    assert.ok(delays.reduce((total, milliseconds) => total + milliseconds, 0) >= 3000,
      '持续约数秒的 Windows 读锁必须仍在有界恢复窗口内');
    assert.equal(readFileSync(packageJsonPath, 'utf8'), original);
    assert.deepEqual(packageJsonTransactionTemporaryFiles(packageJsonPath), []);
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test('临时 package version 的操作与恢复同时失败时报告聚合错误', () => {
  const rootDir = makeFixture();
  try {
    const descriptor = tsPackage('network_http', { rootDir, registryRoot: rootDir, generatedRoot: resolve(rootDir, 'dist') });
    const packageJsonPath = resolve(descriptor.dir, 'package.json');
    const original = readFileSync(packageJsonPath, 'utf8');
    const delays = [];
    assert.throws(
      () => withTemporaryPackageVersions([descriptor], independentVersionPlan(rootDir, 'unit:network_http'), () => {
        throw new Error('模拟 npm pack 失败');
      }, {
        renameFile(source, destination) {
          if (destination === packageJsonPath && readFileSync(source, 'utf8') === original) throw lockFailure('UNKNOWN');
          renameSync(source, destination);
        },
        sleep(milliseconds) {
          delays.push(milliseconds);
        },
      }),
      (error) => {
        assert.ok(error instanceof AggregateError);
        assert.match(error.message, /事务失败，且恢复未完成/u);
        assert.equal(error.errors.length, 2);
        assert.match(error.errors[0].message, /模拟 npm pack 失败/u);
        assert.ok(error.errors[1] instanceof AggregateError);
        assert.match(error.errors[1].message, /1 个文件可能仍受污染/u);
        assert.match(error.errors[1].errors[0].message, /UNKNOWN: fixture package\.json lock/u);
        return true;
      },
    );
    assert.equal(delays.length, 9);
    assert.equal(delays.reduce((total, milliseconds) => total + milliseconds, 0), 5550);
    assert.deepEqual(packageJsonTransactionTemporaryFiles(packageJsonPath), []);
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test('npm pack 强制使用项目内 cache，不能继承用户级 cache', () => {
  const defaultEnvironment = resolveNpmPackEnvironment({}, repoRoot);
  assert.equal(defaultEnvironment.NPM_CONFIG_CACHE, resolve(repoRoot, 'temp', 'npm-cache'));
  assert.equal(Object.hasOwn(defaultEnvironment, 'npm_config_cache'), false);

  const lowerCaseEnvironment = resolveNpmPackEnvironment({ npm_config_cache: 'C:/fixture-cache' }, repoRoot);
  assert.equal(lowerCaseEnvironment.NPM_CONFIG_CACHE, resolve(repoRoot, 'temp', 'npm-cache'));
  assert.equal(Object.hasOwn(lowerCaseEnvironment, 'npm_config_cache'), false);

  const explicitEnvironment = resolveNpmPackEnvironment({
    NPM_CONFIG_CACHE: 'C:/explicit-cache',
    npm_config_cache: 'C:/ignored-cache',
    Npm_Config_Cache: 'C:/mixed-case-cache',
  }, repoRoot);
  assert.equal(explicitEnvironment.NPM_CONFIG_CACHE, resolve(repoRoot, 'temp', 'npm-cache'));
  assert.equal(Object.hasOwn(explicitEnvironment, 'npm_config_cache'), false);
  assert.equal(Object.hasOwn(explicitEnvironment, 'Npm_Config_Cache'), false);
});

test('network C++ composition materialize 采用公开 include layout、单元库与 package config', () => {
  const rootDir = makeFixture();
  const deliveryRoot = resolve(rootDir, 'temp', 'sdk');
  try {
    writeCppMaterializeInputs(rootDir);
    const plan = resolveSdkCompositionCppDeliveryPlan({
      rootDir,
      deliveryRoot,
      compositionName: 'network',
      platform: 'win32',
      arch: 'x64',
    });
    assert.equal(plan.destinationDir, resolve(deliveryRoot, 'compositions/network/cpp'));
    assert.deepEqual(plan.units, units.map(([moduleName, sdkSurface]) => ({
      moduleName,
      sdkSurface,
      sources: [`${sdkSurface}.cpp`],
      privateSupport: [],
    })));
    materializeSdkCompositionCpp({
      rootDir,
      deliveryRoot,
      compositionName: 'network',
      platform: 'win32',
      arch: 'x64',
    });
    for (const [moduleName, surface] of units) {
      assert.ok(existsSync(resolve(plan.destinationDir, `include/OpenFSN/OFSL/${surface}.hpp`)));
      assert.ok(existsSync(resolve(plan.destinationDir, `include/OpenFSN/OFSL/${surface}Types.hpp`)));
      assert.ok(existsSync(resolve(plan.destinationDir, `include/OpenFSN/OFSL/ofsn_${moduleName}.h`)));
      assert.ok(existsSync(resolve(plan.destinationDir, `lib/windows-x64/ofsl_${moduleName}_static.lib`)));
      assert.ok(existsSync(resolve(plan.destinationDir, `lib/windows-x64/${nativeStaticLinkMetadataName({ id: moduleName })}`)));
      assert.ok(existsSync(resolve(plan.destinationDir, `share/OpenFSN/OFSL/manifests/${moduleName}/${surface}.sources.json`)));
    }
    for (const path of [
      'lib/windows-x64/ofsl_runtime.lib',
      'include/OpenFSN/OFSL/ofsn_authority.h',
      'include/OpenFSN/OFSL/ofsn_policy.h',
      'lib/windows-x64/ofsl_network_native_runtime_v1.dll',
      'lib/windows-x64/ofsl_network_native_runtime_v1.lib',
    ]) assert.ok(existsSync(resolve(plan.destinationDir, path)), path);
    assert.equal(existsSync(resolve(plan.destinationDir, 'lib/windows-x64/providers')), false);
    const config = readFileSync(resolve(
      plan.destinationDir,
      'lib/cmake/OpenFSNOFSLNetwork/OpenFSNOFSLNetworkConfig.cmake',
    ), 'utf8');
    assert.match(config, /add_library\(ofsl_network_static INTERFACE IMPORTED\)/u);
    assert.match(config, /add_library\(ofsl_network_native_runtime SHARED IMPORTED GLOBAL\)/u);
    assert.match(config, /IMPORTED_IMPLIB "\$\{_ofsl_network_root\}\/lib\/windows-x64\/ofsl_network_native_runtime_v1\.lib"/u);
    assert.match(config, /function\(ofsl_network_copy_runtime_dll consumer_target\)/u);
    assert.match(config, /INTERFACE_INCLUDE_DIRECTORIES "\$\{_ofsl_network_root\}\/include"/u);
    assert.doesNotMatch(config, /INTERFACE_INCLUDE_DIRECTORIES "\$\{_ofsl_network_root\}\/include\/OpenFSN\/OFSL"/u);
    for (const [moduleName] of units) {
      assert.match(config, new RegExp(`add_library\\(ofsl_${moduleName}_static STATIC IMPORTED\\)`, 'u'));
      assert.match(config, /INTERFACE_LINK_LIBRARIES "ofsl_runtime_static;ofsl_network_native_runtime"/u);
    }
    assert.doesNotMatch(config, /ofsl_network_(?:libuv|libcurl|civetweb|mbedtls|mbedx509|mbedcrypto)_static/u);
    assert.doesNotMatch(config, /winhttp|find_package/iu);
    assert.equal(config.endsWith('\n\n'), false);
    assert.equal(config, `${config.trimEnd()}\n`);
    assert.doesNotMatch(config, /_cpp_sdk_static/u);
    assert.equal(listFiles(plan.destinationDir).some((name) => name.endsWith('.cpp')), false);
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test('非 Network composition 不强制依赖 shared runtime DLL 或导入库', () => {
  const rootDir = makeFixture();
  const deliveryRoot = resolve(rootDir, 'temp', 'sdk');
  try {
    const registryPath = resolve(rootDir, 'ofsl/registry/modules.json');
    const registry = JSON.parse(readFileSync(registryPath, 'utf8'));
    registry.sdkCompositions.non_network = {
      sdkSurface: 'CapabilityOnly',
      contractUnits: ['network_capability'],
      sdkTargets: ['cpp_sdk'],
      packageName: '@openfsn/ofsl-non-network',
      identity: {
        kind: 'sdk_composition',
        name: 'non_network',
        packageName: '@openfsn/ofsl-non-network',
      },
    };
    write(rootDir, 'ofsl/registry/modules.json', `${JSON.stringify(registry, null, 2)}\n`);
    writeCppMaterializeInputs(rootDir);
    rmSync(resolve(rootDir, 'build/native/network-providers/ofsl_network_native_runtime_v1.dll'));
    rmSync(resolve(rootDir, 'build/native/network-providers/ofsl_network_native_runtime_v1.lib'));
    const plan = materializeSdkCompositionCpp({
      rootDir,
      deliveryRoot,
      compositionName: 'non_network',
      platform: 'win32',
      arch: 'x64',
    });
    assert.equal(plan.networkNativeRuntime, null);
    const manifest = JSON.parse(readFileSync(resolve(plan.destinationDir, 'composition.json'), 'utf8'));
    assert.equal(Object.hasOwn(manifest, 'sharedNetworkRuntime'), false);
    const config = readFileSync(resolve(
      plan.destinationDir,
      'lib/cmake/OpenFSNOFSLNetwork/OpenFSNOFSLNetworkConfig.cmake',
    ), 'utf8');
    assert.match(config, /INTERFACE_LINK_LIBRARIES "ofsl_runtime_static"/u);
    assert.doesNotMatch(config,
      /add_library\(ofsl_network_native_runtime|ofsl_network_copy_runtime_dll|INTERFACE_LINK_LIBRARIES "ofsl_runtime_static;ofsl_network_native_runtime"/u);
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test('network HTTP C++ composition 携带 canonical owner 的公开类型头', () => {
  const rootDir = makeFixture();
  const deliveryRoot = resolve(rootDir, 'temp', 'sdk');
  try {
    writeCppMaterializeInputs(rootDir);
    write(rootDir, 'dist/cpp_sdk/network_http/HTTP.hpp', '#include "NetworkTypes.hpp"\n');
    write(rootDir, 'dist/cpp_sdk/network_http/HTTPTypes.hpp', '#include "NetworkTypes.hpp"\n');
    write(rootDir, 'dist/cpp_sdk/network_http/HTTP.cpp', 'source:HTTP\n');
    write(rootDir, 'dist/cpp_sdk/network_http/HTTP.sources.json', `${JSON.stringify({
      format: 'ofsl.cpp-sdk-sources.v1',
      module: 'network_http',
      surface: 'HTTP',
      sources: ['HTTP.cpp'],
      privateSupport: [],
    }, null, 2)}\n`);
    write(rootDir, 'cpp/c_api/ofsn_network_http.h', 'c-api:network_http\n');
    write(rootDir, 'build/native/network_http/ofsl_network_http_static.lib', 'unit:network_http\n');

    const plan = materializeSdkCompositionCpp({
      rootDir,
      deliveryRoot,
      compositionName: 'network_http',
      platform: 'win32',
      arch: 'x64',
    });
    assert.deepEqual(plan.publicOwnerUnits, ['network_capability']);
    assert.ok(existsSync(resolve(plan.destinationDir, 'include/OpenFSN/OFSL/Network.hpp')));
    assert.ok(existsSync(resolve(plan.destinationDir, 'include/OpenFSN/OFSL/NetworkTypes.hpp')));
    assert.ok(existsSync(resolve(plan.destinationDir, 'include/OpenFSN/OFSL/ofsn_network_capability.h')));
    const manifest = JSON.parse(readFileSync(resolve(plan.destinationDir, 'composition.json'), 'utf8'));
    assert.deepEqual(manifest.publicOwnerUnits, ['network_capability']);
    assert.equal(Object.hasOwn(manifest, 'networkProviderStaticLibraries'), false);
    assert.equal(existsSync(resolve(plan.destinationDir, 'lib/windows-x64/providers')), false);
    const config = readFileSync(resolve(
      plan.destinationDir,
      'lib/cmake/OpenFSNOFSLNetwork/OpenFSNOFSLNetworkConfig.cmake',
    ), 'utf8');
    assert.match(config, /INTERFACE_LINK_LIBRARIES "ofsl_runtime_static;ofsl_network_native_runtime"/u);
    assert.doesNotMatch(config, /ofsl_network_(?:libuv|libcurl|civetweb|mbedtls|mbedx509|mbedcrypto)_static/u);
    assert.doesNotMatch(config, /winhttp|find_package/iu);
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test('network C++ composition materialize 缺任一单元库输入时 fail-fast', () => {
  const rootDir = makeFixture();
  const deliveryRoot = resolve(rootDir, 'temp', 'sdk');
  try {
    writeCppMaterializeInputs(rootDir);
    rmSync(resolve(rootDir, 'build/native/network_udp/ofsl_network_udp_static.lib'));
    assert.throws(
      () => materializeSdkCompositionCpp({
        rootDir,
        deliveryRoot,
        compositionName: 'network',
        platform: 'win32',
        arch: 'x64',
      }),
      /ofsl_network_udp_static\.lib/,
    );
    assert.equal(existsSync(resolve(deliveryRoot, 'compositions/network/cpp')), false);
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test('四个 network composition 携带 shared runtime 原始摘要，CMake 拒绝同名不同 hash', () => {
  const firstRoot = makeFixture();
  const secondRoot = makeFixture();
  const firstDeliveryRoot = resolve(firstRoot, 'temp', 'sdk');
  const secondDeliveryRoot = resolve(secondRoot, 'temp', 'sdk');
  const cmakeRoot = mkRepoTempDir(repoRoot, ['sdk-net'], 'cmake');
  try {
    writeCppMaterializeInputs(firstRoot);
    writeCppMaterializeInputs(secondRoot);
    write(secondRoot, 'build/native/network-providers/ofsl_network_native_runtime_v1.lib', 'network-runtime-import-different\n');
    const compositionNames = ['network', 'network_http', 'network_websocket', 'network_server'];
    const firstPlans = compositionNames.map((compositionName) => materializeSdkCompositionCpp({
      rootDir: firstRoot,
      deliveryRoot: resolve(firstDeliveryRoot, compositionName),
      compositionName,
      platform: 'win32',
      arch: 'x64',
    }));
    const secondPlan = materializeSdkCompositionCpp({
      rootDir: secondRoot,
      deliveryRoot: secondDeliveryRoot,
      compositionName: 'network',
      platform: 'win32',
      arch: 'x64',
    });
    const firstPlan = firstPlans[0];
    const firstManifest = JSON.parse(readFileSync(resolve(firstPlan.destinationDir, 'composition.json'), 'utf8'));
    const secondManifest = JSON.parse(readFileSync(resolve(secondPlan.destinationDir, 'composition.json'), 'utf8'));
    const firstRuntime = resolve(firstPlan.destinationDir, 'lib/windows-x64/ofsl_network_native_runtime_v1.dll');
    const firstImport = resolve(firstPlan.destinationDir, 'lib/windows-x64/ofsl_network_native_runtime_v1.lib');
    assert.equal(firstManifest.sharedNetworkRuntime.sha256, createHash('sha256').update(readFileSync(firstRuntime)).digest('hex'));
    assert.equal(firstManifest.sharedNetworkRuntime.importLibrarySha256,
      createHash('sha256').update(readFileSync(firstImport)).digest('hex'));
    assert.equal(secondManifest.sharedNetworkRuntime.sha256, firstManifest.sharedNetworkRuntime.sha256);
    assert.equal(secondManifest.sharedNetworkRuntime.importLibrarySha256 === firstManifest.sharedNetworkRuntime.importLibrarySha256, false);
    assert.ok(existsSync(firstRuntime));
    assert.ok(existsSync(resolve(firstPlan.destinationDir, 'lib/windows-x64/ofsl_network_native_runtime_v1.lib')));
    for (const plan of firstPlans) {
      const manifest = JSON.parse(readFileSync(resolve(plan.destinationDir, 'composition.json'), 'utf8'));
      assert.deepEqual(manifest.sharedNetworkRuntime, firstManifest.sharedNetworkRuntime);
      assert.equal(
        readFileSync(resolve(plan.destinationDir, 'lib/windows-x64/ofsl_network_native_runtime_v1.dll'), 'utf8'),
        'network-runtime\n',
      );
    }

    const writeCmakeIncludeFixture = (name, configPaths) => {
      write(cmakeRoot, 'CMakeLists.txt', [
        'cmake_minimum_required(VERSION 3.21)',
        `project(${name} LANGUAGES NONE)`,
        ...configPaths.map((path) => `include("${path.replaceAll('\\', '/')}")`),
        '',
      ].join('\n'));
      return spawnSync('cmake', ['-S', cmakeRoot, '-B', resolve(cmakeRoot, name), '-G', 'Ninja'], {
        encoding: 'utf8',
        windowsHide: true,
      });
    };
    const firstConfig = resolve(firstPlan.destinationDir, 'lib/cmake/OpenFSNOFSLNetwork/OpenFSNOFSLNetworkConfig.cmake');
    const sameHashConfigure = writeCmakeIncludeFixture('same-hash', [
      firstConfig,
      resolve(firstPlans[1].destinationDir, 'lib/cmake/OpenFSNOFSLNetwork/OpenFSNOFSLNetworkConfig.cmake'),
    ]);
    assert.equal(sameHashConfigure.status, 0, `${sameHashConfigure.stdout}\n${sameHashConfigure.stderr}`);
    const conflictConfigure = writeCmakeIncludeFixture('different-hash', [
      firstConfig,
      resolve(secondPlan.destinationDir, 'lib/cmake/OpenFSNOFSLNetwork/OpenFSNOFSLNetworkConfig.cmake'),
    ]);
    assert.notEqual(conflictConfigure.status, 0, `${conflictConfigure.stdout}\n${conflictConfigure.stderr}`);
    assert.match(`${conflictConfigure.stdout}\n${conflictConfigure.stderr}`, /导入库|SHA-256|ofsl_network_native_runtime/iu);
  } finally {
    rmSync(firstRoot, { recursive: true, force: true });
    rmSync(secondRoot, { recursive: true, force: true });
    rmSync(cmakeRoot, { recursive: true, force: true });
  }
});

test('network C++ composition 的 runtime copy helper 通过真实 CMake 构建复制 DLL', (t) => {
  if (process.platform !== 'win32') {
    t.skip('runtime DLL copy helper 只在 Windows 目标上执行真实复制验证');
    return;
  }
  const vswhere = [
    process.env['ProgramFiles(x86)']
      ? resolve(process.env['ProgramFiles(x86)'], 'Microsoft Visual Studio/Installer/vswhere.exe')
      : null,
    'C:/Program Files (x86)/Microsoft Visual Studio/Installer/vswhere.exe',
  ].find((candidate) => candidate && existsSync(candidate));
  if (!vswhere) {
    t.skip('未发现 Visual Studio 实例查询工具，无法执行真实 CMake C 编译');
    return;
  }
  const vswhereResult = spawnSync(vswhere, [
    '-latest', '-products', '*',
    '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
    '-property', 'installationPath',
  ], { encoding: 'utf8', windowsHide: true });
  const installationPath = vswhereResult.status === 0 ? vswhereResult.stdout.trim() : '';
  const vcvars = installationPath
    ? resolve(installationPath, 'VC/Auxiliary/Build/vcvars64.bat')
    : null;
  if (!vcvars || !existsSync(vcvars)) {
    t.skip('Visual Studio 实例缺少 x64 C 编译环境脚本，无法执行真实 CMake 构建');
    return;
  }
  const rootDir = makeFixture();
  const deliveryRoot = resolve(rootDir, 'temp', 'sdk');
  const cmakeRoot = mkRepoTempDir(repoRoot, ['sdk-net'], 'copy');
  let passed = false;
  try {
    writeCppMaterializeInputs(rootDir);
    const plan = materializeSdkCompositionCpp({
      rootDir,
      deliveryRoot,
      compositionName: 'network',
      platform: 'win32',
      arch: 'x64',
    });
    const config = resolve(plan.destinationDir, 'lib/cmake/OpenFSNOFSLNetwork/OpenFSNOFSLNetworkConfig.cmake');
    write(cmakeRoot, 'consumer.c', 'int main(void) { return 0; }\n');
    write(cmakeRoot, 'CMakeLists.txt', [
      'cmake_minimum_required(VERSION 3.21)',
      'project(network_runtime_copy LANGUAGES C)',
      `include("${config.replaceAll('\\', '/')}")`,
      'add_executable(network_consumer consumer.c)',
      'ofsl_network_copy_runtime_dll(network_consumer)',
      '',
    ].join('\n'));
    const buildRoot = resolve(cmakeRoot, 'build');
    let scriptIndex = 0;
    const runCmake = (args) => {
      const scriptName = `cmake-${scriptIndex++}`;
      const scriptPath = resolve(cmakeRoot, `${scriptName}.cmd`);
      const commandLine = args.map((arg) => `"${String(arg).replaceAll('"', '""')}"`).join(' ');
      writeFileSync(scriptPath, [
        '@echo off',
        `call "${vcvars}"`,
        'if errorlevel 1 exit /b %errorlevel%',
        `cmake ${commandLine}`,
        'exit /b %errorlevel%',
        '',
      ].join('\r\n'), 'utf8');
      const result = spawnSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/c', scriptPath], {
        windowsHide: true,
      });
      for (const stream of ['stdout', 'stderr']) {
        writeFileSync(resolve(cmakeRoot, `${scriptName}.${stream}`), result[stream] ?? '');
      }
      return result;
    };
    const configure = runCmake(['-S', cmakeRoot, '-B', buildRoot, '-G', 'Ninja']);
    assert.equal(configure.status, 0, `${configure.stdout}\n${configure.stderr}`);
    const build = runCmake(['--build', buildRoot]);
    assert.equal(build.status, 0, `${build.stdout}\n${build.stderr}`);
    assert.ok(
      listFiles(cmakeRoot).some((name) => name.endsWith('ofsl_network_native_runtime_v1.dll')),
      listFiles(cmakeRoot).join('\n'),
    );
    passed = true;
  } finally {
    if (passed) {
      cleanupRepoTempDir(repoRoot, rootDir);
      cleanupRepoTempDir(repoRoot, cmakeRoot);
    } else {
      console.error(`保留未完成的 CMake 夹具：${rootDir}；${cmakeRoot}`);
    }
  }
});
