import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import test from 'node:test';
import { runTestProcess } from '../framework/run-test-process.mjs';
import { materializeCompositionCmakeConfig, materializeUnitCmakeConfig } from '../../scripts/sdk/materialize-cmake-config.mjs';
import { loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { nativeBinaryArtifactSpecs, resolveNativeArtifactTarget } from '../../scripts/native/native-artifact-specs.mjs';
import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';

const root = resolve(import.meta.dirname, '../..');
const fixtureRoot = resolve(root, 'temp/p48-dll-list-20261021');
mkdirSync(fixtureRoot, { recursive: true });
if (!existsSync(resolve(fixtureRoot, 'README.md'))) {
  writeFileSync(resolve(fixtureRoot, 'README.md'), 'Plan0048 CMake 运行库清单聚焦夹具；各测试只清理自己创建的 cmake-* 子目录。\n', { encoding: 'utf8', flag: 'wx' });
}
const fixture = mkdtempSync(resolve(fixtureRoot, 'cmake-'));
const scope = resolve(fixture, 'package');
const config = JSON.parse(readFileSync(resolve(root, 'openfsn.package.json'), 'utf8'));
config.version = '2.0.0';
config.extensions['openfsn.ofsl'].options.packages = {
  'support:runtime': { version: '2.0.0' },
  'support:consumer-kit': { version: '2.0.0' },
};
const plan = loadOfslPackagePlan({ rootDir: root, config });
const library = plan.nativeLibraries.find((item) => item.units.includes('crypto_primitives'));
const target = resolveNativeArtifactTarget();
const tools = resolveCmakeTools();
function write(path, text) {
  mkdirSync(resolve(path, '..'), { recursive: true });
  writeFileSync(path, text, 'utf8');
}
function seed() {
  write(resolve(fixture, 'README.md'), '本目录为 Plan0048 CMake 包消费聚焦夹具，仅测试本身负责清理。\n');
  write(resolve(scope, 'include/CryptoPrimitives.hpp'), '#pragma once\n');
  for (const spec of nativeBinaryArtifactSpecs({ unit: 'crypto_primitives', library })) {
    write(resolve(scope, spec.deliveryKind, spec.deliveryDirectory, spec.path.split('/').at(-1)), 'fixture\n');
  }
}
function configure(name, options = []) {
  const consumer = resolve(fixture, name);
  write(resolve(consumer, 'CMakeLists.txt'), `cmake_minimum_required(VERSION 3.21)\nproject(Consumer NONE)\nif(NOT DEFINED FIXTURE_VERSION)\nset(FIXTURE_VERSION 2.0.0)\nendif()\nif(NOT DEFINED FIXTURE_COMPONENT)\nset(FIXTURE_COMPONENT crypto_primitives)\nendif()\nfind_package(OFSL \${FIXTURE_VERSION} EXACT CONFIG REQUIRED COMPONENTS \${FIXTURE_COMPONENT})\nget_target_property(links OFSL::\${FIXTURE_COMPONENT} INTERFACE_LINK_LIBRARIES)\nfile(WRITE "\${CMAKE_BINARY_DIR}/links.txt" "\${links}")\nget_target_property(compile_options OFSL::\${FIXTURE_COMPONENT} INTERFACE_COMPILE_OPTIONS)\nfile(WRITE "\${CMAKE_BINARY_DIR}/compile-options.txt" "\${compile_options}")\nif(DEFINED FIXTURE_SECOND_LINKAGE)\nset(OFSL_LINKAGE \${FIXTURE_SECOND_LINKAGE})\nfind_package(OFSL \${FIXTURE_VERSION} EXACT CONFIG REQUIRED COMPONENTS \${FIXTURE_COMPONENT})\nendif()\n`);
  return runTestProcess(tools.cmake, ['-S', consumer, '-B', resolve(consumer, 'build'),
    ...(tools.ninja ? ['-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${tools.ninja}`] : []),
    `-DCMAKE_PREFIX_PATH=${scope}`, '-DOFSL_LINKAGE=shared', ...options], { cwd: consumer, encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024 });
}
test.after(() => rmSync(fixture, { recursive: true, force: true }));

test('正式 C++ 前缀可 find_package 并携带纯 C ABI Core 依赖闭包（零 cpp_sdk_static）', () => {
  seed();
  materializeUnitCmakeConfig({ scopeRoot: scope, unit: 'crypto_primitives', packagePlan: plan });
  const result = configure('ok');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const links = readFileSync(resolve(fixture, 'ok/build/links.txt'), 'utf8');
  assert.match(links, /ofsl_crypto_primitives_selected_native/u);
  assert.doesNotMatch(links, /cpp_sdk_static/u);
  const compileOptions = readFileSync(resolve(fixture, 'ok/build/compile-options.txt'), 'utf8');
  assert.deepEqual(compileOptions.split(';'), [
    '$<$<COMPILE_LANG_AND_ID:C,MSVC>:/utf-8>',
    '$<$<COMPILE_LANG_AND_ID:CXX,MSVC>:/utf-8>',
  ]);
  const config = readFileSync(resolve(scope, 'lib/cmake/OFSL/OFSLConfig.cmake'), 'utf8');
  assert.match(config, /ofsl_crypto_primitives_shared/u);
  assert.doesNotMatch(config, /cpp_sdk_static|cpp\/core|build\/native|D:\\/u);
});

test('CMake 包区分平台、架构和版本，不把产品版本当 C ABI', () => {
  seed();
  materializeUnitCmakeConfig({ scopeRoot: scope, unit: 'crypto_primitives', packagePlan: plan, sourceRoot: root });
  const badPlatform = configure('bad-platform', [`-DCMAKE_SYSTEM_NAME=${process.platform === 'win32' ? 'Linux' : 'Windows'}`]);
  assert.notEqual(badPlatform.status, 0);
  assert.match(badPlatform.stdout + badPlatform.stderr, /OFSL 平台不兼容/u);
  const badArch = configure('bad-arch', [`-DCMAKE_SYSTEM_NAME=${process.platform === 'win32' ? 'Windows' : 'Linux'}`, '-DCMAKE_SYSTEM_PROCESSOR=arm64']);
  assert.notEqual(badArch.status, 0);
  assert.match(badArch.stdout + badArch.stderr, /OFSL 架构不兼容/u);
  const badAbi = configure('bad-abi', ['-DOFSL_REQUIRED_C_ABI_VERSION=9.0.0']);
  assert.notEqual(badAbi.status, 0);
  assert.match(badAbi.stdout + badAbi.stderr, /OFSL C ABI 版本不兼容/u);
  const badVersion = configure('bad-version', ['-DFIXTURE_VERSION=99.0.0']);
  assert.notEqual(badVersion.status, 0);
  assert.match(badVersion.stdout + badVersion.stderr, /requested version "99\.0\.0"/u);
});

test('运行库列表逐文件复制多个 DLL 和含空格路径，空列表无副作用', () => {
  seed();
  materializeUnitCmakeConfig({ scopeRoot: scope, unit: 'crypto_primitives', packagePlan: plan });
  const runtime = resolve(fixture, 'runtime copy');
  const destination = resolve(runtime, 'destination with spaces');
  const list = resolve(runtime, 'runtime files.txt');
  const sources = [resolve(runtime, 'source one/first.dll'), resolve(runtime, 'source two/second file.dll')];
  sources.forEach((path, index) => write(path, `运行库 ${index}\n`));
  mkdirSync(destination, { recursive: true });
  function copy() {
    return runTestProcess(tools.cmake, [`-DOFSL_RUNTIME_LIST=${list}`, `-DOFSL_RUNTIME_DEST=${destination}`,
      '-P', resolve(scope, 'lib/cmake/OFSL/OFSLRuntimeDependencies.cmake')],
    { cwd: runtime, encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024 });
  }
  write(list, `${sources.map((path) => path.replaceAll('\\', '/')).join('\n')}\n`);
  const copied = copy();
  assert.equal(copied.status, 0, copied.stdout + copied.stderr);
  for (const path of sources) assert.equal(readFileSync(resolve(destination, basename(path)), 'utf8'), readFileSync(path, 'utf8'));
  write(list, '\n');
  const empty = copy();
  assert.equal(empty.status, 0, empty.stdout + empty.stderr);
  assert.deepEqual(readdirSync(destination).sort(), sources.map((path) => basename(path)).sort());
  sources.forEach((path, index) => assert.equal(readFileSync(resolve(destination, basename(path)), 'utf8'), `运行库 ${index}\n`));
});

test('CMake 包拒绝缺失的 Native 资产和错误 linkage，不隐式切换路径', () => {
  seed();
  materializeUnitCmakeConfig({ scopeRoot: scope, unit: 'crypto_primitives', packagePlan: plan });
  const wrong = configure('wrong-linkage', ['-DOFSL_LINKAGE=static']);
  assert.notEqual(wrong.status, 0);
  assert.match(wrong.stdout + wrong.stderr, /OFSL.*linkage/u);
  rmSync(resolve(scope, 'bin', target.deliveryDirectory, process.platform === 'win32' ? 'ofsl_crypto_primitives.dll' : `libofsl_crypto_primitives${target.sharedExtension}`));
  const missing = configure('missing');
  assert.notEqual(missing.status, 0);
  assert.match(missing.stdout + missing.stderr, /OFSL Native\s+资产缺失/u);
});

test('OFSTD 正式组合前缀从同交付树接入全部 12 个契约单元', () => {
  const sdk = resolve(fixture, 'complete-sdk');
  const units = plan.packages['composition:ofstd'].units;
  for (const unit of units) {
    const unitRoot = resolve(sdk, 'modules', unit, 'cpp');
    const unitLibrary = plan.nativeLibraries.find((item) => item.units.includes(unit));
    write(resolve(unitRoot, 'include/Fixture.hpp'), '#pragma once\n');
    for (const spec of nativeBinaryArtifactSpecs({ unit, library: unitLibrary })) {
      write(resolve(unitRoot, spec.deliveryKind, spec.deliveryDirectory, spec.path.split('/').at(-1)), 'fixture\n');
    }
    materializeUnitCmakeConfig({ scopeRoot: unitRoot, unit, packagePlan: plan });
  }
  materializeCompositionCmakeConfig({ deliveryRoot: sdk, compositionName: 'ofstd', packagePlan: plan });
  const result = configure('ofstd', [`-DCMAKE_PREFIX_PATH=${resolve(sdk, 'compositions/ofstd/cpp')}`, '-DFIXTURE_COMPONENT=ofstd']);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(readFileSync(resolve(fixture, 'ofstd/build/links.txt'), 'utf8').split(';'), units.map((unit) => `OFSL::${unit}`));
});

test('静态正式包只读取受管依赖元数据，传播全部 archive 和系统库', () => {
  const staticRoot = resolve(fixture, 'static-sdk');
  const staticPlan = structuredClone(plan);
  const staticLibrary = staticPlan.nativeLibraries.find((item) => item.units.includes('crypto_primitives'));
  staticLibrary.linkage = 'static';
  staticLibrary.targets = { static: 'ofsl_crypto_primitives_static' };
  const closure = { format: 'ofsl.native-static-link.v1', library: 'crypto_primitives', units: ['crypto_primitives'],
    archives: [{ target: 'fixture_support', path: `dependencies/fixture/${process.platform === 'win32' ? 'fixture.lib' : 'libfixture.a'}` }],
    systemLibraries: process.platform === 'win32' ? ['bcrypt'] : ['m'] };
  write(resolve(staticRoot, 'include/CryptoPrimitives.hpp'), '#pragma once\n');
  write(resolve(staticRoot, `lib/${target.deliveryDirectory}/ofsl_crypto_primitives_static.link.json`), `${JSON.stringify(closure)}\n`);
  for (const spec of nativeBinaryArtifactSpecs({ unit: 'crypto_primitives', library: staticLibrary, staticLinkClosure: closure })) {
    if (spec.role !== 'static-link-metadata') write(resolve(staticRoot, spec.deliveryKind, spec.deliveryDirectory, spec.path.split('/').at(-1)), 'fixture\n');
  }
  materializeUnitCmakeConfig({ scopeRoot: staticRoot, unit: 'crypto_primitives', packagePlan: staticPlan });
  const result = configure('static', [`-DCMAKE_PREFIX_PATH=${staticRoot}`, '-DOFSL_LINKAGE=static']);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const config = readFileSync(resolve(staticRoot, 'lib/cmake/OFSL/OFSLConfig.cmake'), 'utf8');
  assert.match(config, /fixture(?:\.lib|\.a)/u);
  assert.match(config, new RegExp(closure.systemLibraries[0]));
  staticLibrary.linkage = 'both';
  staticLibrary.targets.shared = library.targets.shared;
  for (const spec of nativeBinaryArtifactSpecs({ unit: 'crypto_primitives', library: staticLibrary, staticLinkClosure: closure })) {
    if (spec.role !== 'static-link-metadata') write(resolve(staticRoot, spec.deliveryKind, spec.deliveryDirectory, spec.path.split('/').at(-1)), 'fixture\n');
  }
  materializeUnitCmakeConfig({ scopeRoot: staticRoot, unit: 'crypto_primitives', packagePlan: staticPlan });
  const conflict = configure('linkage-conflict', [`-DCMAKE_PREFIX_PATH=${staticRoot}`, '-DFIXTURE_SECOND_LINKAGE=static']);
  assert.notEqual(conflict.status, 0);
  assert.match(conflict.stdout + conflict.stderr, /OFSL.*linkage.*冲突/u);
});

test('同 profile 合库的多个公开单元复用同一受管 Core target', () => {
  const sdk = resolve(fixture, 'grouped-sdk');
  const grouped = structuredClone(plan);
  const units = ['crypto_primitives', 'numeric'];
  const groupedLibrary = { ...library, id: 'paired', units, targets: { shared: 'ofsl_paired' },
    consumerTargets: ['ofsl_crypto_primitives_shared', 'ofsl_numeric_shared'] };
  grouped.nativeLibraries = [...grouped.nativeLibraries.filter((item) => !item.units.some((unit) => units.includes(unit))), groupedLibrary];
  grouped.packages['composition:paired'] = { ...grouped.packages['composition:ofstd'], units };
  for (const unit of units) {
    const unitRoot = resolve(sdk, 'modules', unit, 'cpp');
    write(resolve(unitRoot, 'include/Fixture.hpp'), '#pragma once\n');
    for (const spec of nativeBinaryArtifactSpecs({ unit, library: groupedLibrary })) {
      write(resolve(unitRoot, spec.deliveryKind, spec.deliveryDirectory, spec.path.split('/').at(-1)), 'fixture\n');
    }
    materializeUnitCmakeConfig({ scopeRoot: unitRoot, unit, packagePlan: grouped,
      libraryScopeRoot: resolve(sdk, 'modules/crypto_primitives/cpp') });
  }
  materializeCompositionCmakeConfig({ deliveryRoot: sdk, compositionName: 'paired', packagePlan: grouped });
  const result = configure('paired', [`-DCMAKE_PREFIX_PATH=${resolve(sdk, 'compositions/paired/cpp')}`, '-DFIXTURE_COMPONENT=paired']);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
