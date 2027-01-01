import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import test from 'node:test';
import { loadNativeLibraryPlan } from '../../scripts/native/native-library-plan.mjs';
import { buildNativeConsumerCMake } from '../ofstd/release/native-consumer-plan.mjs';
import { nativeBinaryArtifactSpecs } from '../../scripts/native/native-artifact-specs.mjs';
import { readNativeStaticLinkClosure, validateNativeStaticLinkClosure } from '../../scripts/native/native-static-link-closure.mjs';
import { readNativeCmakeArtifacts, materializeNativeCmakeArtifacts } from '../../scripts/native/build-module-native.mjs';
import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { captureVcvarsEnvironment } from '../../scripts/native/run-with-vcvars.mjs';

const rootDir = resolve(import.meta.dirname, '../..');
const parent = resolve(rootDir, 'temp/p42-resume-native-20261017/static-dependencies');

test('依赖 archive 不能占用纯 C ABI Core 或 import library 的扁平化交付名', () => {
  const library = { id: 'security', units: ['crypto', 'logger'], linkage: 'both' };
  for (const filename of ['ofsl_security_static.lib', 'libofsl_security_static.a', 'OFSL_SECURITY.lib']) {
    const closure = { format: 'ofsl.native-static-link.v1', library: 'security', units: library.units,
      archives: [{ target: 'backend', path: `dependencies/backend/${filename}` }], systemLibraries: [] };
    assert.throws(() => validateNativeStaticLinkClosure(closure, library), /交付文件名冲突/u, filename);
  }
  assert.doesNotThrow(() => validateNativeStaticLinkClosure({ format: 'ofsl.native-static-link.v1',
    library: 'security', units: library.units, archives: [{ target: 'backend', path: 'dependencies/backend/ofsl_security.lib' }],
    systemLibraries: [] }, { ...library, linkage: 'static' }));
});

test('static crypto/group artifact 集合包含实际外部 archive，shared 不泄漏静态依赖', () => {
  const library = { id: 'security', units: ['crypto', 'logger'], linkage: 'both' };
  const staticLinkClosure = { format: 'ofsl.native-static-link.v1', library: 'security', units: library.units,
    archives: [{ target: 'ofsl_runtime', path: 'dependencies/ofsl_runtime/ofsl_runtime.lib' },
      { target: 'ofsl_botan', path: 'dependencies/ofsl_botan/botan.lib' }],
    systemLibraries: ['bcrypt', 'crypt32', 'user32', 'ws2_32'] };
  const specs = nativeBinaryArtifactSpecs({ unit: 'crypto', platform: 'win32', arch: 'x64', library, staticLinkClosure });
  assert.ok(specs.some((spec) => spec.path.endsWith('/dependencies/ofsl_botan/botan.lib')));
  assert.equal(specs.filter((spec) => spec.path.endsWith('ofsl_runtime.lib')).length, 1);
  assert.ok(specs.some((spec) => spec.role === 'static-link-metadata'));
  const shared = nativeBinaryArtifactSpecs({ unit: 'crypto', platform: 'win32', arch: 'x64',
    library: { ...library, linkage: 'shared' }, staticLinkClosure });
  assert.ok(shared.every((spec) => !['static-link-metadata', 'dependency-static-library'].includes(spec.role)));
});

test('C consumer 保留 .c 编译并用 C++ linker 消费静态 Core', () => {
  const cmake = buildNativeConsumerCMake({ unitPlans: [{ unit: 'numeric',
    library: { linkage: 'static' }, cppIncludeDirs: [], cIncludeDirs: [],
    cppCAbiLibrary: '/sdk/libnumeric.a', cAbiLibrary: '/sdk/libnumeric.a' }] });
  assert.match(cmake, /add_executable\(ofsl_c_consumer_numeric "native-consumer\/numeric\.c"\)/u);
  assert.match(cmake, /set_target_properties\(ofsl_c_consumer_numeric PROPERTIES LINKER_LANGUAGE CXX\)/u);
  assert.doesNotMatch(cmake, /PROPERTIES LANGUAGE CXX/u);
});

test('Native 计划事实采集保留 loader 的依赖源 unit 与本次请求并集', () => {
  const config = JSON.parse(readFileSync(resolve(rootDir, 'openfsn.package.json'), 'utf8'));
  const options = config.extensions['openfsn.ofsl'].options;
  options.native = { defaultLinkage: 'shared', libraryGroups: [] };
  options.packages = { 'unit:crypto_primitives': { dependencies: { 'unit:binary': { kinds: ['static', 'build'], range: '^3.0.0' } } } };
  let captured;
  loadNativeLibraryPlan({ rootDir, config, moduleNames: ['numeric'], nativeFactsFactory: (input) => {
    captured = input.moduleNames;
    return { units: { crypto_primitives: { platform: process.platform, dependencies: [{ id: 'unit:binary', kinds: ['static', 'build'] }] } } };
  } });
  assert.deepEqual(new Set(captured), new Set(['crypto_primitives', 'numeric']));
});

test('原 CMake target 闭包经隔离物化后，C 源真实链接 C++ 外部 archive 并拒绝缺失 metadata/archive', (t) => {
  const tools = resolveCmakeTools();
  if (!tools.ninja) return t.skip('该定向夹具需要现有 Ninja');
  mkdirSync(parent, { recursive: true });
  writeFileSync(resolve(parent, 'README.md'), 'Plan0042 I2 静态依赖闭包修复专属定向夹具和原始日志；不改旧证据。\n');
  const sandbox = mkdtempSync(resolve(parent, 'closure-'));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const nativeRoot = resolve(sandbox, 'isolated');
  const canonical = resolve(sandbox, 'canonical');
  const build = resolve(sandbox, 'producer');
  const library = { id: 'security', units: ['crypto', 'logger'], linkage: 'static', targets: { static: 'ofsl_security_static' } };
  const posix = (path) => path.replaceAll('\\', '/');
  const vcvars = process.platform === 'win32' ? resolveNativeTools({ allowMissing: true }).vcvars : null;
  const environment = vcvars ? captureVcvarsEnvironment({ vcvars, cwd: sandbox, temporaryDirectory: parent }) : process.env;
  const invoke = (args) => spawnSync(tools.cmake, args, { cwd: sandbox, env: environment, encoding: 'utf8', timeout: 60_000 });
  writeFileSync(resolve(sandbox, 'backend.cpp'), '#include <string>\nint backend() { return static_cast<int>(std::string("closure").size()); }\n');
  writeFileSync(resolve(sandbox, 'core.cpp'), 'int backend();\nextern "C" int fixture_call(void) { return backend(); }\n');
  writeFileSync(resolve(sandbox, 'runtime.cpp'), 'int runtime_identity() { return 1; }\n');
  writeFileSync(resolve(sandbox, 'CMakeLists.txt'), `cmake_minimum_required(VERSION 3.20)
project(static_closure LANGUAGES C CXX)
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded")
set(OFSL_ROOT "${posix(rootDir)}")
set(OFSL_NATIVE_OUTPUT_ROOT "${posix(nativeRoot)}")
include("${posix(resolve(rootDir, 'cmake/ofsl-native-plan.cmake'))}")
add_library(backend STATIC backend.cpp)
add_library(ofsl_runtime STATIC runtime.cpp)
set_target_properties(ofsl_runtime PROPERTIES OFSL_POLICY_CATALOG_UNITS "crypto;logger" OFSL_POLICY_CATALOG_PATH "metadata/permission-catalog/native-runtime.json")
add_library(ofsl_security_static STATIC core.cpp)
target_link_libraries(ofsl_security_static PUBLIC backend backend ofsl_runtime)
set_target_properties(ofsl_security_static PROPERTIES ARCHIVE_OUTPUT_DIRECTORY "${posix(nativeRoot)}/security")
ofsl_export_native_static_link_closure(security ofsl_security_static "crypto;logger")
`);
  mkdirSync(resolve(build, '.cmake/api/v1/query'), { recursive: true });
  writeFileSync(resolve(build, '.cmake/api/v1/query/codemodel-v2'), '');
  const configured = invoke(['-S', sandbox, '-B', build, '-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${tools.ninja}`, '-DCMAKE_BUILD_TYPE=Release']);
  assert.equal(configured.status, 0, `${configured.stdout}\n${configured.stderr}`);
  const built = invoke(['--build', build, '--target', 'ofsl_security_static']);
  assert.equal(built.status, 0, `${built.stdout}\n${built.stderr}`);
  const artifacts = readNativeCmakeArtifacts({ nativeBuildDir: build, sourceRoot: sandbox, nativeOutputRoot: nativeRoot,
    requestedTargets: ['ofsl_security_static'], libraries: [library] });
  materializeNativeCmakeArtifacts({ artifacts, nativeOutputRoots: { build: nativeRoot, canonical } });
  const closure = readNativeStaticLinkClosure({ nativeRoot: canonical, library });
  assert.equal(closure.archives.length, 2);
  assert.deepEqual(closure.physicalRuntime, { target: 'ofsl_runtime', units: ['crypto', 'logger'],
    policyCatalog: 'metadata/permission-catalog/native-runtime.json' });
  assert.equal(closure.archives.filter(({ target }) => target === 'backend').length, 1);
  const delivery = resolve(sandbox, 'delivery');
  mkdirSync(delivery);
  const specs = nativeBinaryArtifactSpecs({ unit: 'crypto', library, nativeRoot: canonical, cppSdkMode: 'none' });
  for (const spec of specs) copyFileSync(resolve(canonical, spec.path.slice('build/native/'.length)), resolve(delivery, spec.path.split('/').at(-1)));
  const entry = resolve(sandbox, 'consumer.c');
  writeFileSync(entry, 'int fixture_call(void);\nint main(void) { return fixture_call() == 7 ? 0 : 1; }\n');
  const cAbiLibrary = resolve(delivery, specs.find((spec) => spec.role === 'static-library').path.split('/').at(-1));
  const deps = specs.filter((spec) => spec.role === 'dependency-static-library').map((spec) => resolve(delivery, spec.path.split('/').at(-1)));
  const cmake = buildNativeConsumerCMake({ unitPlans: [{ unit: 'crypto', library, cppIncludeDirs: [], cIncludeDirs: [],
    cppCAbiLibrary: cAbiLibrary, cAbiLibrary, cDependencies: deps, cSource: entry }] });
  const consumer = resolve(sandbox, 'consumer');
  mkdirSync(consumer);
  writeFileSync(resolve(consumer, 'CMakeLists.txt'), cmake.replace('"native-consumer/crypto.cpp"', `"${posix(entry)}"`));
  const consumerBuild = resolve(sandbox, 'consumer-build');
  assert.equal(invoke(['-S', consumer, '-B', consumerBuild, '-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${tools.ninja}`, '-DCMAKE_BUILD_TYPE=Release']).status, 0);
  const link = invoke(['--build', consumerBuild, '--target', 'ofsl_c_consumer_crypto', '--verbose']);
  assert.equal(link.status, 0, link.stderr);
  writeFileSync(resolve(parent, 'source-free-link.log'), `${link.stdout}\n${link.stderr}`);
  const run = spawnSync(resolve(consumerBuild, 'bin', `ofsl_c_consumer_crypto${process.platform === 'win32' ? '.exe' : ''}`), [], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const missing = resolve(canonical, closure.archives[0].path);
  rmSync(missing);
  assert.throws(() => readNativeStaticLinkClosure({ nativeRoot: canonical, library }), /ENOENT/u);
  rmSync(resolve(canonical, 'security/ofsl_security_static.link.json'));
  assert.throws(() => readNativeStaticLinkClosure({ nativeRoot: canonical, library }), /ENOENT/u);
  assert.ok(existsSync(resolve(parent, 'source-free-link.log')));
});
