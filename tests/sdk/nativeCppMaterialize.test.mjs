import assert from 'node:assert/strict';
import {
  existsSync,
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import test from 'node:test';

import { repoRoot } from '../../scripts/sdk/sdk-packages.mjs';
import { runReleaseProcess } from '../../scripts/release/lib/release-utils.mjs';
import { releaseGitEnvironment } from '../../scripts/release/lib/release-git-environment.mjs';
import {
  nativeBinaryArtifactSpecs,
  resolveNativeCppSdkMode,
} from '../../scripts/native/native-artifact-specs.mjs';
import {
  expectedMaterializedPaths,
  runMaterialize,
} from '../../scripts/sdk/materialize-delivery.mjs';
import { resolveOfslLayoutPath, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { shouldMaterializeNetworkCppComposition } from '../../scripts/sdk/materialize-selection.mjs';
import { listCppSdkOwnerHeaderClosure } from '../../scripts/sdk/materialize-delivery-inventory.mjs';
import { loadModulesRegistry } from '../../scripts/generator/load-sdk-targets.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { buildPermissionCatalog } from '../../scripts/generator/lib/permission-catalog.mjs';
import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { permissionCatalogDirectory } from '../../scripts/sdk/permission-catalog-delivery.mjs';
import { materializeSdkCompositionCpp } from '../../scripts/sdk/materialize-sdk-composition.mjs';
const taskTempRoot = resolve(import.meta.dirname, '../../temp/p48-family-header-20261021');
mkdirSync(taskTempRoot, { recursive: true });
if (!existsSync(resolve(taskTempRoot, 'README.md'))) {
  writeFileSync(resolve(taskTempRoot, 'README.md'), '# Plan0048 family 公开头闭包测试\n\n归属：nativeCppMaterialize 测试夹具；只清理本测试创建的唯一子目录。\n', { encoding: 'utf8', flag: 'wx' });
}

const fixtureRoots = new Set();
let fixtureRoot;
let sourceRoot;
let deliveryRoot;
let fixtureLayout;
const packageConfig = readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8');
const moduleName = 'platform';
const cppSdkMode = resolveNativeCppSdkMode({ unit: moduleName });
const cppOwnerHeaderPaths = [
  'owners/device/PlatformDevice.hpp',
  'owners/shared/PlatformCapability.hpp',
];

const coreInputs = [
  'cpp/c_api/ofsn_platform.h',
  'cpp/runtime/ofsn_alloc.h',
  'cpp/runtime/ofsn_authority.h',
  'cpp/runtime/ofsn_context.h',
  'cpp/runtime/ofsn_policy.h',
  'cpp/runtime/ofsn_random.h',
  'cpp/runtime/ofsn_runtime.h',
  'cpp/runtime/ofsn_runtime_debug.h',
  'cpp/runtime/ofsn_security_limits.h',
  'cpp/runtime/ofsn_status.h',
  'dist/cpp_sdk/platform/Platform.hpp',
  'dist/cpp_sdk/platform/PlatformTypes.hpp',
  'dist/cpp_sdk/platform/Platform.cpp',
];

function writeFixtureFile(relativePath, contents = `${relativePath}\n`) {
  const target = resolveOfslLayoutPath(fixtureLayout, relativePath);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, contents, 'utf8');
}

function copyTrackedNativePlanInputs(targetRoot) {
  const libraryUnits = [
    'uri',
    'regexp',
    'crypto_gm',
    'process',
    'filesystem_acl',
    'filesystem_io',
    'filesystem_meta',
    'filesystem_watch',
    'filesystem_lock',
    'filesystem_glob',
  ];
  const listed = runReleaseProcess('git', [
    'ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', 'cmake',
    ...libraryUnits.map((unit) => `cpp/core/${unit}`),
    ...libraryUnits.map((unit) => `cpp/pal/${unit}`),
    ...libraryUnits.map((unit) => `ofsl/idl/${unit}/${unit}.json`),
  ], {
    cwd: repoRoot,
    env: releaseGitEnvironment(),
  });
  assert.equal(listed.status, 0, listed.stderr);
  const paths = listed.stdout.split('\0').filter(Boolean);
  for (const required of ['cmake/ofsl-native-plan.cmake', 'cmake/ofsl-runtime-objects.cmake',
    'cmake/ofsl-module.cmake', 'cmake/ofsl-network-native-targets.cmake', 'cmake/ofsl-native-module.cmake',
    'cpp/core/uri/uri_core.cpp', 'cpp/core/uri/uri_anchor.cpp', 'ofsl/idl/uri/uri.json']) {
    assert.ok(paths.includes(required), `Native SourceRoot 夹具缺少 tracked 输入：${required}`);
  }
  for (const path of paths) {
    const input = resolve(repoRoot, path);
    const info = lstatSync(input);
    assert.ok(info.isFile() && !info.isSymbolicLink(), `Native SourceRoot 夹具输入必须为本仓普通文件：${path}`);
    const output = resolve(targetRoot, path);
    mkdirSync(dirname(output), { recursive: true });
    copyFileSync(input, output);
  }
}

function writePermissionFixtureInputs(moduleNames) {
  const registry = loadModulesRegistry({ rootDir: sourceRoot });
  for (const currentModuleName of moduleNames) {
    const descriptor = registry.modules[currentModuleName];
    const idlPath = resolve(sourceRoot, descriptor.idl);
    mkdirSync(dirname(idlPath), { recursive: true });
    writeFileSync(idlPath, readFileSync(resolve(repoRoot, descriptor.idl)));
    const failures = [];
    const context = buildEmitContext({
      idl: JSON.parse(readFileSync(idlPath, 'utf8')),
      requestedModuleName: currentModuleName,
      sdkSurface: descriptor.sdkSurface,
      coreBinding: descriptor.coreBinding,
      sdkTargetIds: [],
    }, failures);
    assert.deepEqual(failures, [], '权限夹具必须使用当前 IDL 和原 Generator');
    const catalogPath = resolve(fixtureLayout.paths.generated, permissionCatalogDirectory, `${currentModuleName}.json`);
    mkdirSync(dirname(catalogPath), { recursive: true });
    writeFileSync(catalogPath, `${JSON.stringify(buildPermissionCatalog([context]))}\n`, 'utf8');
  }
}

function createNativeCppFixture({
  umbrellaHeader,
  ownerHeaderOverrides = {},
  omitOwnerHeaders = [],
  idlModuleNames = [moduleName],
} = {}) {
  const tempRoot = taskTempRoot;
  const tempRootStat = lstatSync(tempRoot);
  assert.equal(tempRootStat.isDirectory(), true, '项目 temp 必须是普通目录');
  assert.equal(tempRootStat.isSymbolicLink(), false, '项目 temp 不得是 Junction/link');
  fixtureRoot = mkdtempSync(resolve(tempRoot, 'native-cpp-materialize-'));
  fixtureRoots.add(fixtureRoot);
  writeFileSync(
    resolve(fixtureRoot, 'README.md'),
    '# native-cpp 物化测试夹具\n\n此唯一临时目录由 `tests/sdk/nativeCppMaterialize.test.mjs` 创建，仅供本次测试输入和输出使用。\n',
    { encoding: 'utf8', flag: 'wx' },
  );
  sourceRoot = resolve(fixtureRoot, 'input');
  deliveryRoot = resolve(fixtureRoot, 'delivery');
  mkdirSync(sourceRoot, { recursive: true });
  copyTrackedNativePlanInputs(sourceRoot);
  writeFileSync(resolve(sourceRoot, 'openfsn.package.json'), packageConfig, 'utf8');
  for (const name of ['runtime', 'consumer-kit']) {
    const target = resolve(sourceRoot, `packages/ofsl-${name}/package.json`);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, readFileSync(resolve(repoRoot, `packages/ofsl-${name}/package.json`)));
  }
  for (const registryName of ['modules.json', 'sdk-targets.json']) {
    const target = resolve(sourceRoot, 'ofsl', 'registry', registryName);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(
      target,
      readFileSync(resolve(repoRoot, 'ofsl', 'registry', registryName), 'utf8'),
      'utf8',
    );
  }
  fixtureLayout = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: sourceRoot });
  writePermissionFixtureInputs(idlModuleNames);
  for (const relativePath of coreInputs) {
    writeFixtureFile(relativePath, relativePath.startsWith('cpp/runtime/')
      ? readFileSync(resolve(repoRoot, relativePath))
      : relativePath === 'dist/cpp_sdk/platform/Platform.hpp'
      ? umbrellaHeader ?? '#pragma once\n#include "owners/device/PlatformDevice.hpp"\n'
      : `${relativePath}\n`);
  }
  if (!omitOwnerHeaders.includes(cppOwnerHeaderPaths[0])) {
    writeFixtureFile(
      `dist/cpp_sdk/${moduleName}/${cppOwnerHeaderPaths[0]}`,
      '#pragma once\n#include "../shared/PlatformCapability.hpp"\n',
    );
  }
  if (!omitOwnerHeaders.includes(cppOwnerHeaderPaths[1])) {
    writeFixtureFile(`dist/cpp_sdk/${moduleName}/${cppOwnerHeaderPaths[1]}`, '#pragma once\n');
  }
  for (const [relativePath, contents] of Object.entries(ownerHeaderOverrides)) {
    writeFixtureFile(`dist/cpp_sdk/${moduleName}/${relativePath}`, contents);
  }
  writeFixtureFile(
    'dist/cpp_sdk/platform/Platform.sources.json',
    `${JSON.stringify({
      format: 'ofsl.cpp-sdk-sources.v1',
      module: moduleName,
      surface: 'Platform',
      sources: ['Platform.cpp'],
      privateSupport: [],
    }, null, 2)}\n`,
  );
  for (const spec of nativeBinaryArtifactSpecs({ unit: moduleName, cppSdkMode: 'none' })) {
    writeFixtureFile(spec.path, `c-native ${spec.role}\n`);
  }
  for (const spec of nativeBinaryArtifactSpecs({ unit: moduleName, cppSdkMode })) {
    writeFixtureFile(spec.path, `cpp-native ${spec.role}\n`);
  }
}

async function materializeNativeCpp() {
  await runMaterialize({
    deliverySurface: 'native-cpp',
    skipBuild: true,
    moduleNames: [moduleName],
    deliveryRoot,
    sourceRoot,
    outputRoot: sourceRoot,
    generatedAt: '2026-09-08T00:00:00.000Z',
  });
}

function createFamilyOwnerFixture({ includePath = 'NetworkTypes.hpp' } = {}) {
  const unit = 'network_dns';
  createNativeCppFixture({ idlModuleNames: [unit] });
  for (const [path, contents] of Object.entries({
    'cpp/c_api/ofsn_network_dns.h': '#pragma once\n',
    'dist/cpp_sdk/network_dns/DNS.hpp': '#pragma once\n#include "owners/DNSResolveOptions.hpp"\n',
    'dist/cpp_sdk/network_dns/DNSTypes.hpp': '#pragma once\n',
    'dist/cpp_sdk/network_dns/DNS.cpp': 'namespace openfsn::network_dns {}\n',
    'dist/cpp_sdk/network_dns/owners/DNSResolveOptions.hpp': `#pragma once\n#include "${includePath}"\n`,
    'dist/cpp_sdk/network_capability/Network.hpp': '#pragma once\n#include "owners/NetworkOperationOptions.hpp"\n',
    'dist/cpp_sdk/network_capability/NetworkTypes.hpp': '#pragma once\n',
    'dist/cpp_sdk/network_capability/owners/NetworkOperationOptions.hpp': '#pragma once\n#include "NetworkTypes.hpp"\n',
  })) writeFixtureFile(path, contents);
  writeFixtureFile('dist/cpp_sdk/network_dns/DNS.sources.json', `${JSON.stringify({
    format: 'ofsl.cpp-sdk-sources.v1', module: unit, surface: 'DNS', sources: ['DNS.cpp'], privateSupport: [],
  })}\n`);
  for (const spec of nativeBinaryArtifactSpecs({ unit })) writeFixtureFile(spec.path, `family-native ${spec.role}\n`);
}

async function materializeFamilyOwner() {
  await runMaterialize({ deliverySurface: 'native-cpp', skipBuild: true, moduleNames: ['network_dns'],
    deliveryRoot, sourceRoot, outputRoot: sourceRoot, generatedAt: '2026-10-21T00:00:00.000Z' });
}

function createGeneratedFamilyCompositionFixture() {
  createNativeCppFixture();
  const units = ['network_capability', 'network_dns', 'network_tcp', 'network_udp', 'network_cidr', 'network_http'];
  const generated = runGenerator({ moduleNames: units, outputRoot: sourceRoot, generatedRoot: fixtureLayout.paths.generated });
  assert.deepEqual(generated.failures, [], 'composition 输入必须来自当前真实 Generator');
  for (const unit of units) {
    writeFixtureFile(`cpp/c_api/ofsn_${unit}.h`, readFileSync(resolve(repoRoot, `cpp/c_api/ofsn_${unit}.h`)));
    for (const spec of nativeBinaryArtifactSpecs({ unit })) writeFixtureFile(spec.path, `composition-native ${spec.role}\n`);
  }
  const runtimeFiles = process.platform === 'win32'
    ? ['ofsl_network_native_runtime_v1.dll', 'ofsl_network_native_runtime_v1.lib']
    : [`libofsl_network_native_runtime_v1.${process.platform === 'darwin' ? 'dylib' : 'so.1'}`];
  for (const file of runtimeFiles) writeFixtureFile(`build/native/network-providers/${file}`, 'composition runtime fixture\n');
}

function materializeGeneratedComposition(compositionName) {
  return materializeSdkCompositionCpp({ rootDir: sourceRoot, generatedRoot: fixtureLayout.paths.generated,
    nativeRoot: resolve(fixtureLayout.paths.libraries, 'native'), deliveryRoot, compositionName });
}

test.after(() => {
  const tempRoot = taskTempRoot;
  for (const root of fixtureRoots) {
    const resolvedRoot = resolve(root);
    const relativeRoot = relative(tempRoot, resolvedRoot);
    assert.ok(relativeRoot && relativeRoot !== '..' && !relativeRoot.startsWith(`..${sep}`));
    assert.equal(dirname(resolvedRoot), tempRoot, '只清理由本测试直接创建的 temp 子目录');
    const stat = lstatSync(resolvedRoot);
    assert.equal(stat.isDirectory(), true);
    assert.equal(stat.isSymbolicLink(), false, '只清理本测试创建的普通临时目录');
    rmSync(resolvedRoot, { recursive: true, force: true });
  }
});

test('native-cpp 在缺少 WASM/TS/JS 时仍能临时物化 C/C++ 投影', async () => {
  createNativeCppFixture();
  await materializeNativeCpp();

  const manifest = JSON.parse(readFileSync(resolve(deliveryRoot, 'manifest.json'), 'utf8'));
  assert.equal(manifest.deliverySurface, 'native-cpp');
  for (const surface of ['c', 'cpp']) {
    assert.deepEqual(readFileSync(resolve(deliveryRoot, `modules/${moduleName}/${surface}/include/ofsn_policy.h`)),
      readFileSync(resolve(repoRoot, 'cpp/runtime/ofsn_policy.h')), '新公开策略头必须保留真实 Runtime owner 原字节');
  }
  assert.equal(Object.hasOwn(manifest, 'artifactsDir'), false);
  const expected = expectedMaterializedPaths({
    moduleNames: [moduleName],
    sourceRoot,
    deliverySurface: 'native-cpp',
  });
  const expectedOwnerPaths = cppOwnerHeaderPaths.map((path) => `modules/${moduleName}/cpp/include/${path}`);
  const ownerPaths = expected.filter((path) => path.startsWith(`modules/${moduleName}/cpp/include/owners/`));
  const manifestOwnerPaths = manifest.files
    .map((file) => file.path)
    .filter((path) => path.startsWith(`modules/${moduleName}/cpp/include/owners/`));
  assert.deepEqual({ ownerPaths, manifestOwnerPaths }, {
    ownerPaths: expectedOwnerPaths,
    manifestOwnerPaths: expectedOwnerPaths,
  });
  assert.ok(expected.length > 0);
  assert.ok(expected.every((relativePath) => existsSync(resolve(deliveryRoot, relativePath))));
  assert.equal(expected.some((relativePath) => /(?:wasm|ts|js|\.tgz)(?:\/|$)/u.test(relativePath)), false);
  assert.equal(manifest.files.some((file) => /(?:wasm|ts|js|\.tgz)(?:\/|$)/u.test(file.path)), false);
  assert.equal(existsSync(resolve(deliveryRoot, 'consumer')), false);
});

test('native-cpp 缺少 umbrella include 闭包中的 owner header 时拒绝物化', async () => {
  createNativeCppFixture({ omitOwnerHeaders: [cppOwnerHeaderPaths[1]] });
  await assert.rejects(() => materializeNativeCpp(), /owner|头|include|缺少/iu);
  assert.equal(existsSync(resolve(deliveryRoot, 'manifest.json')), false);
});

test('native-cpp 递归物化根头的嵌套根依赖且不重复返回 umbrella', async () => {
  createNativeCppFixture({
    umbrellaHeader: '#pragma once\n#include "RootOwner.hpp"\n#include "owners/device/PlatformDevice.hpp"\n',
    ownerHeaderOverrides: {
      'RootOwner.hpp': '#pragma once\n#include "RootDependency.hpp"\n',
      'RootDependency.hpp': '#pragma once\n#include "Platform.hpp"\n',
    },
  });
  assert.deepEqual(listCppSdkOwnerHeaderClosure(moduleName, 'Platform', fixtureLayout.paths.generated), [
    'RootDependency.hpp', 'RootOwner.hpp', ...cppOwnerHeaderPaths,
  ].sort((left, right) => left.localeCompare(right)));
  await materializeNativeCpp();
  const manifest = JSON.parse(readFileSync(resolve(deliveryRoot, 'manifest.json'), 'utf8'));
  const expected = expectedMaterializedPaths({ moduleNames: [moduleName], sourceRoot, deliverySurface: 'native-cpp' });
  for (const name of ['RootOwner.hpp', 'RootDependency.hpp']) {
    const path = `modules/${moduleName}/cpp/include/${name}`;
    assert.ok(expected.includes(path));
    assert.ok(manifest.files.some((file) => file.path === path));
    assert.equal(readFileSync(resolve(deliveryRoot, path), 'utf8'),
      readFileSync(resolveOfslLayoutPath(fixtureLayout, `dist/cpp_sdk/${moduleName}/${name}`), 'utf8'));
  }
  assert.equal(expected.filter((path) => path === `modules/${moduleName}/cpp/include/Platform.hpp`).length, 1);
});

test('native-cpp 根头嵌套依赖缺少内部 hpp 时必须拒绝物化', async () => {
  createNativeCppFixture({
    umbrellaHeader: '#pragma once\n#include "RootOwner.hpp"\n',
    ownerHeaderOverrides: { 'RootOwner.hpp': '#pragma once\n#include "MissingInternal.hpp"\n' },
  });
  await assert.rejects(() => materializeNativeCpp(), /header.*依赖缺失|头.*缺少|缺少.*头/iu);
  assert.equal(existsSync(resolve(deliveryRoot, 'manifest.json')), false);
});

test('native-cpp 纳入嵌套 owner 裸 sibling 依赖并解析真实模块根头', async () => {
  createNativeCppFixture({
    ownerHeaderOverrides: {
      'owners/device/PlatformDevice.hpp': [
        '#pragma once',
        '#include "Dependency.hpp"',
        '#include "PlatformTypes.hpp"',
        '#include "../shared/PlatformCapability.hpp"',
        '',
      ].join('\n'),
      'owners/device/Dependency.hpp': '#pragma once\n',
    },
  });
  const rootHeader = resolveOfslLayoutPath(fixtureLayout, `dist/cpp_sdk/${moduleName}/PlatformTypes.hpp`);
  assert.equal(lstatSync(rootHeader).isFile(), true);

  await materializeNativeCpp();

  const expected = expectedMaterializedPaths({
    moduleNames: [moduleName],
    sourceRoot,
    deliverySurface: 'native-cpp',
  });
  const dependencyPath = `modules/${moduleName}/cpp/include/owners/device/Dependency.hpp`;
  assert.ok(expected.includes(dependencyPath));
  const manifest = JSON.parse(readFileSync(resolve(deliveryRoot, 'manifest.json'), 'utf8'));
  assert.ok(manifest.files.some((file) => file.path === dependencyPath));
  assert.equal(existsSync(resolve(deliveryRoot, dependencyPath)), true);
});

test('native-cpp 缺少嵌套 owner 裸 sibling 依赖且模块根无同名头时拒绝物化', async () => {
  createNativeCppFixture({
    ownerHeaderOverrides: {
      'owners/device/PlatformDevice.hpp': [
        '#pragma once',
        '#include "Dependency.hpp"',
        '#include "PlatformTypes.hpp"',
        '',
      ].join('\n'),
    },
  });
  assert.equal(
    existsSync(resolveOfslLayoutPath(fixtureLayout, `dist/cpp_sdk/${moduleName}/Dependency.hpp`)),
    false,
  );

  await assert.rejects(() => materializeNativeCpp(), /owner header 依赖缺失/u);
  assert.equal(existsSync(resolve(deliveryRoot, 'manifest.json')), false);
});

test('native-cpp 拒绝逃出 C++ SDK 根目录的 owner include 路径', async () => {
  createNativeCppFixture({
    umbrellaHeader: '#pragma once\n#include "owners/../../../outside.hpp"\n',
  });
  assert.ok(existsSync(resolveOfslLayoutPath(
    fixtureLayout,
    `dist/cpp_sdk/${moduleName}/${cppOwnerHeaderPaths[0]}`,
  )));
  await assert.rejects(() => materializeNativeCpp(), /路径|安全|遍历|owner|include/iu);
  assert.equal(existsSync(resolve(deliveryRoot, 'manifest.json')), false);
});

test('native-cpp 拒绝经外部 Junction/link 读取 owner header', async (context) => {
  createNativeCppFixture();
  const ownersPath = resolveOfslLayoutPath(fixtureLayout, `dist/cpp_sdk/${moduleName}/owners`);
  const linkedOwnersPath = resolve(fixtureRoot, 'linked-owner-headers');
  renameSync(ownersPath, linkedOwnersPath);
  try {
    symlinkSync(linkedOwnersPath, ownersPath, process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    if (!['EPERM', 'EACCES', 'ENOSYS'].includes(error.code)) throw error;
    context.skip(`当前宿主无法创建真实 Junction/link：${error.code}`);
    return;
  }
  try {
    await assert.rejects(() => materializeNativeCpp(), /链接|junction|symbolic|link|owners.*普通目录/iu);
    assert.equal(existsSync(resolve(deliveryRoot, 'manifest.json')), false);
  } finally {
    assert.equal(lstatSync(ownersPath).isSymbolicLink(), true);
    rmSync(ownersPath);
  }
});

test('native-cpp 缺少当前宿主 Native artifact 时 fail-closed', async () => {
  createNativeCppFixture();
  const missing = nativeBinaryArtifactSpecs({ unit: moduleName, cppSdkMode }).at(-1).path;
  rmSync(resolveOfslLayoutPath(fixtureLayout, missing), { force: true });

  await assert.rejects(
    () => materializeNativeCpp(),
    /缺少 SDK 交付输入/u,
  );
  assert.equal(existsSync(resolve(deliveryRoot, 'manifest.json')), false);
});

test('native-cpp 事务失败时恢复之前的交付快照', async () => {
  createNativeCppFixture();
  await materializeNativeCpp();
  const manifestBefore = readFileSync(resolve(deliveryRoot, 'manifest.json'), 'utf8');
  const headerPath = resolve(deliveryRoot, 'modules', moduleName, 'cpp', 'include', 'Platform.hpp');
  const headerBefore = readFileSync(headerPath, 'utf8');

  rmSync(resolve(sourceRoot, 'cpp/c_api/ofsn_platform.h'), { force: true });
  await assert.rejects(() => materializeNativeCpp(), /缺少 SDK 交付输入/u);
  assert.equal(readFileSync(resolve(deliveryRoot, 'manifest.json'), 'utf8'), manifestBefore);
  assert.equal(readFileSync(headerPath, 'utf8'), headerBefore);
});

test('native-cpp 不得写入正式 dist/sdk，必须使用 temp/** 交付根', async () => {
  createNativeCppFixture();
  await assert.rejects(
    () => runMaterialize({
      deliverySurface: 'native-cpp',
      skipBuild: true,
      moduleNames: [moduleName],
      deliveryRoot: resolve(repoRoot, 'dist', 'sdk'),
      sourceRoot,
      outputRoot: sourceRoot,
    }),
    /native-cpp.*temp|正式.*dist\/sdk/u,
  );
});

test('默认 full 物化仍要求 WASM 输入', async () => {
  createNativeCppFixture();
  await assert.rejects(
    () => runMaterialize({
      skipBuild: true,
      moduleNames: [moduleName],
      deliveryRoot,
      sourceRoot,
      outputRoot: sourceRoot,
    }),
    /缺少 SDK 交付输入.*dist\/wasm/u,
  );
});

test('native-cpp 选择真实 network composition 时不声明 composition 交付产物', () => {
  createFamilyOwnerFixture();
  const compositionRoot = 'dist/cpp_sdk/network_http';
  writeFixtureFile(`${compositionRoot}/HTTP.hpp`, '#pragma once\n#include "owners/HTTPVersionPreference.hpp"\n');
  writeFixtureFile(`${compositionRoot}/HTTPTypes.hpp`, '#pragma once\n');
  writeFixtureFile(`${compositionRoot}/HTTP.cpp`, 'namespace openfsn::network_http {}\n');
  writeFixtureFile(`${compositionRoot}/owners/HTTPVersionPreference.hpp`, '#pragma once\n#include "NetworkTypes.hpp"\n');
  writeFixtureFile(
    `${compositionRoot}/HTTP.sources.json`,
    `${JSON.stringify({
      format: 'ofsl.cpp-sdk-sources.v1',
      module: 'network_http',
      surface: 'HTTP',
      sources: ['HTTP.cpp'],
      privateSupport: [],
    }, null, 2)}\n`,
  );
  assert.equal(shouldMaterializeNetworkCppComposition('network_http', sourceRoot), true);
  const paths = expectedMaterializedPaths({
    rootDir: sourceRoot,
    moduleNames: ['network_http'],
    compositionName: 'network_http',
    sourceRoot,
    generatedRoot: fixtureLayout.paths.generated,
    deliverySurface: 'native-cpp',
  });
  assert.equal(paths.some((path) => path.startsWith('compositions/')), false);
});

test('native-cpp 按既有 family 绑定验证原 owner 闭包，不要求 consumer 伪造同名头', async () => {
  createFamilyOwnerFixture();
  await materializeFamilyOwner();
  const expected = expectedMaterializedPaths({ rootDir: sourceRoot, moduleNames: ['network_dns'], sourceRoot,
    generatedRoot: fixtureLayout.paths.generated, deliverySurface: 'native-cpp' });
  const manifest = JSON.parse(readFileSync(resolve(deliveryRoot, 'manifest.json'), 'utf8'));
  const localOwner = 'modules/network_dns/cpp/include/owners/DNSResolveOptions.hpp';
  assert.ok(expected.includes(localOwner));
  assert.ok(manifest.files.some((file) => file.path === localOwner));
  assert.equal(readFileSync(resolve(deliveryRoot, localOwner), 'utf8'), '#pragma once\n#include "NetworkTypes.hpp"\n');
  assert.equal(expected.some((path) => path.endsWith('/Network.hpp')), false);
  assert.equal(existsSync(resolveOfslLayoutPath(fixtureLayout, 'dist/cpp_sdk/network_dns/Network.hpp')), false);
});

test('native-cpp family 未知头即使另一模块有同名文件也拒绝', async () => {
  createFamilyOwnerFixture({ includePath: 'Unknown.hpp' });
  writeFixtureFile('dist/cpp_sdk/network_capability/Unknown.hpp', '#pragma once\n');
  await assert.rejects(() => materializeFamilyOwner(), /owner header 依赖缺失/u);
  assert.equal(existsSync(resolve(deliveryRoot, 'manifest.json')), false);
});

test('native-cpp family 缺少原 owner 根头或递归依赖时拒绝', async () => {
  for (const missing of ['Network.hpp', 'owners/NetworkOperationOptions.hpp']) {
    createFamilyOwnerFixture();
    rmSync(resolveOfslLayoutPath(fixtureLayout, `dist/cpp_sdk/network_capability/${missing}`));
    await assert.rejects(() => materializeFamilyOwner(), /header.*缺失/u);
    assert.equal(existsSync(resolve(deliveryRoot, 'manifest.json')), false);
  }
});

test('native-cpp family 绑定的 owner 未注册时拒绝，不猜测其他模块', async () => {
  createFamilyOwnerFixture();
  const registryPath = resolve(sourceRoot, 'ofsl/registry/modules.json');
  const registry = JSON.parse(readFileSync(registryPath, 'utf8'));
  registry.familyValueBindings.find((binding) => binding.consumerUnit === 'network_dns').ownerUnit = 'network_unknown';
  writeFileSync(registryPath, `${JSON.stringify(registry)}\n`, 'utf8');
  await assert.rejects(() => materializeFamilyOwner(), /public owner 声明无效|包计划预检失败/u);
  assert.equal(existsSync(resolve(deliveryRoot, 'manifest.json')), false);
});

test('native-cpp family owner 根头大小写和越界路径不允许回退', async () => {
  for (const includePath of ['network.hpp', '../../network_capability/Network.hpp']) {
    createFamilyOwnerFixture({ includePath });
    await assert.rejects(() => materializeFamilyOwner(), /header.*缺失|越出模块目录/u);
    assert.equal(existsSync(resolve(deliveryRoot, 'manifest.json')), false);
  }
  createFamilyOwnerFixture();
  const path = resolveOfslLayoutPath(fixtureLayout, 'dist/cpp_sdk/network_capability/Network.hpp');
  renameSync(path, resolve(dirname(path), 'network.hpp'));
  await assert.rejects(() => materializeFamilyOwner(), /大小写不规范/u);
});

test('native-cpp family owner 目录为 Junction/link 时拒绝', async (context) => {
  createFamilyOwnerFixture();
  const ownerRoot = resolveOfslLayoutPath(fixtureLayout, 'dist/cpp_sdk/network_capability');
  const linkedRoot = resolve(fixtureRoot, 'linked-family-owner');
  renameSync(ownerRoot, linkedRoot);
  try {
    symlinkSync(linkedRoot, ownerRoot, process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    if (!['EPERM', 'EACCES', 'ENOSYS'].includes(error.code)) throw error;
    context.skip(`当前宿主无法创建真实 Junction/link：${error.code}`);
    return;
  }
  try {
    await assert.rejects(() => materializeFamilyOwner(), /模块目录必须是普通目录/u);
    assert.equal(existsSync(resolve(deliveryRoot, 'manifest.json')), false);
  } finally {
    assert.equal(lstatSync(ownerRoot).isSymbolicLink(), true);
    rmSync(ownerRoot);
  }
});

test('composition 实际物化真实 Generator 的全部 unit 与外部 family owner 公开头闭包', () => {
  createGeneratedFamilyCompositionFixture();
  const networkHeader = resolve(fixtureLayout.paths.generated, 'cpp_sdk/network_capability/Network.hpp');
  assert.match(readFileSync(networkHeader, 'utf8'), /#include "owners\//u);
  for (const compositionName of ['network', 'network_http']) {
    const plan = materializeGeneratedComposition(compositionName);
    const ownerUnits = [...plan.units.map(({ moduleName, sdkSurface }) => [moduleName, sdkSurface]),
      ...plan.publicOwnerUnits.map((unit) => [unit, 'Network'])];
    for (const [unit, surface] of ownerUnits) {
      const headers = listCppSdkOwnerHeaderClosure(unit, surface, fixtureLayout.paths.generated, sourceRoot);
      assert.ok(headers.some((header) => header.startsWith('owners/')), `${unit} 必须有真实 owner 分片`);
      for (const header of [`${surface}.hpp`, ...headers]) {
        const path = `include/OpenFSN/OFSL/${header}`;
        assert.ok(plan.entries.some((entry) => entry.to === path), `composition 计划缺少 ${unit}/${header}`);
        assert.equal(readFileSync(resolve(plan.destinationDir, path), 'utf8'),
          readFileSync(resolve(fixtureLayout.paths.generated, 'cpp_sdk', unit, header), 'utf8'));
      }
    }
    assert.equal(new Set(plan.entries.map(({ to }) => to.toLowerCase())).size, plan.entries.length);
  }
});

test('composition 不能静默覆盖不同 unit 的同名公开头', () => {
  createGeneratedFamilyCompositionFixture();
  writeFixtureFile('dist/cpp_sdk/network_dns/DNS.hpp', '#pragma once\n#include "owners/NetworkOperationOptions.hpp"\n');
  writeFixtureFile('dist/cpp_sdk/network_dns/owners/NetworkOperationOptions.hpp', '#pragma once\n// 不同源码 owner，不得覆盖。\n');
  assert.throws(() => materializeGeneratedComposition('network'), /头.*冲突|header.*冲突/u);
  assert.equal(existsSync(resolve(deliveryRoot, 'compositions/network/cpp/composition.json')), false);
});
