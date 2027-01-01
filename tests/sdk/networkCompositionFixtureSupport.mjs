// Network composition 打包与物化测试夹具辅助：提供独立临时目录、清单、版本计划与 C++ 物化输入。
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { nativeStaticLinkMetadataName } from '../../scripts/native/native-static-link-closure.mjs';
import { mkRepoTempDir } from '../framework/temp-root.mjs';

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const units = [
  ['network_capability', 'Network'],
  ['network_dns', 'DNS'],
  ['network_tcp', 'TCP'],
  ['network_udp', 'UDP'],
];
export const fixtureUnits = [
  ...units,
  ['network_http', 'HTTP'],
  ['network_websocket', 'WebSocket'],
  ['network_server', 'Server'],
];

export function write(rootDir, relativePath, content) {
  const path = resolve(rootDir, relativePath);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

export function makeFixture() {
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

export function independentVersionPlan(rootDir, id) {
  const config = JSON.parse(readFileSync(resolve(rootDir, 'openfsn.package.json'), 'utf8'));
  config.extensions['openfsn.ofsl'].options.packages = {
    [id]: { version: '2.1.0' },
    ...(id === 'unit:network_http' ? { 'composition:network': { version: '3.0.0' } } : {}),
  };
  return loadOfslPackagePlan({ rootDir, config });
}

export function listFiles(rootDir, relativePath = '') {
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

export function withFixtureNpmCache(rootDir, callback) {
  const previousCache = process.env.npm_config_cache;
  process.env.npm_config_cache = resolve(rootDir, 'temp', 'npm-cache');
  try {
    return callback();
  } finally {
    if (previousCache === undefined) delete process.env.npm_config_cache;
    else process.env.npm_config_cache = previousCache;
  }
}

export function lockFailure(code) {
  const error = new Error('fixture package.json lock');
  error.code = code;
  return error;
}

export function packageJsonTransactionTemporaryFiles(packageJsonPath) {
  return readdirSync(dirname(packageJsonPath))
    .filter((name) => name.startsWith('package.json.ofsl-txn-'));
}

export function writeCppMaterializeInputs(rootDir) {
  for (const name of ['ofsn_alloc.h', 'ofsn_authority.h', 'ofsn_context.h', 'ofsn_policy.h', 'ofsn_random.h', 'ofsn_runtime.h', 'ofsn_runtime_debug.h', 'ofsn_status.h', 'ofsn_cpp_sdk_base.hpp', 'ofsn_cpp_json.hpp']) {
    write(rootDir, `cpp/runtime/${name}`, `runtime:${name}\n`);
  }
  const runtimeArchive = { target: 'ofsl_runtime', path: 'dependencies/ofsl_runtime/ofsl_runtime.lib' };
  write(rootDir, `build/native/${runtimeArchive.path}`, 'runtime\n');
  for (const [moduleName, surface] of fixtureUnits) {
    write(rootDir, `dist/cpp_sdk/${moduleName}/${surface}.hpp`, `header:${surface}\n`);
    write(rootDir, `dist/cpp_sdk/${moduleName}/${surface}Types.hpp`, `types:${surface}\n`);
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
