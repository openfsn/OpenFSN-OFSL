import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import test from 'node:test';
import { createModuleSetBuildPlan } from '../../scripts/cmake/module-set-build-plan.mjs';
import { resolveCurrentBuildBinding } from '../../scripts/cmake/current-build-cache.mjs';
import { resolveModuleProfile, resolveModuleSdkDependencyUnits } from '../../scripts/generator/load-sdk-targets.mjs';
import { resolveOfslNativeOutputRoots, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { createNativeCmakeConfiguration, parseNativeCmakeToolchainPaths } from '../../scripts/native/native-cmake-toolchain.mjs';
import { buildCppIncludeDirs, resolveNativeCryptoBackendLib, resolveWasmCryptoBackendLib } from '../../scripts/release/lib/cpp-instrumented-build.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const sdkSurface = resolveModuleProfile('crypto').sdkSurface;

test('工具绑定可供子进程使用，但序列化不会传播环境或工具配置中的合成敏感值', () => {
  const marker = 'synthetic-private-environment-value';
  const binding = resolveCurrentBuildBinding({ layout: { paths: { sourceRoot: repoRoot } }, lane: 'wasm',
    resolveCmake: () => ({ cmake: 'fixture-cmake', ninja: 'fixture-ninja' }),
    resolvePreferredEmscripten: () => ({ env: { EXAMPLE_SECRET: marker }, toolchain: { fixture: marker } }) });
  assert.equal(binding.environment.EXAMPLE_SECRET, marker);
  assert.equal(binding.toolchainIdentity.fixture, marker);
  assert.equal(JSON.stringify(binding).includes(marker), false);
});

function withFixture(callback) {
  const repositoryTemp = realpathSync(resolve(repoRoot, 'temp'));
  const tempRoot = realpathSync(process.env.OFSL_COVERAGE_TEMP_ROOT ?? repositoryTemp);
  assert.ok(tempRoot === repositoryTemp || tempRoot.startsWith(`${repositoryTemp}${sep}`), '夹具必须位于本项目 temp');
  const root = mkdtempSync(resolve(tempRoot, 'native-crypto-backend-focused-'));
  const write = (path, content) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, { flag: 'wx' });
    return path;
  };
  try {
    write(resolve(root, 'README.md'), '本目录仅为 Native Botan 目录绑定回归夹具；不执行假工具、不构建真实库，测试结束只清理本目录。\n');
    write(resolve(root, 'openfsn.package.json'), readFileSync(resolve(repoRoot, 'openfsn.package.json')));
    write(resolve(root, 'ofsl/registry/modules.json'), readFileSync(resolve(repoRoot, 'ofsl/registry/modules.json')));
    const vcvars = write(resolve(root, 'VS/VC/Auxiliary/Build/vcvars64.bat'), '@exit /b 0\n');
    const compiler = write(resolve(root, 'VS/VC/Tools/MSVC/fixture.2/bin/Hostx64/x64/cl.exe'), Buffer.from([1]));
    const linker = write(resolve(root, 'VS/VC/Tools/MSVC/fixture.2/bin/Hostx64/x64/link.exe'), Buffer.from([2]));
    const toolchain = parseNativeCmakeToolchainPaths(`${compiler}\n${linker}\n`, { vcvars });
    const cmakeTools = { cmake: 'C:/fixture/cmake.exe', ninja: 'C:/fixture/ninja.exe' };
    const configuration = createNativeCmakeConfiguration({ toolchain, nativeTools: { vcvars }, cmakeTools });
    const layout = resolveOfslOutputLayout({ sourceRoot: root, outputTarget: 'windows-x64' });
    const nativeRoot = resolveOfslNativeOutputRoots(layout, { configurationKey: configuration.key }).build;
    const plan = createModuleSetBuildPlan({ root, lane: 'native', modules: ['crypto'], sdkSurfaces: [sdkSurface],
      sdkDependencyModules: resolveModuleSdkDependencyUnits(['crypto']), generator: 'Ninja', outputLayout: layout,
      actualTarget: 'windows-x64', toolchainKey: toolchain.key, configurationKey: configuration.key, toolchainIdentity: configuration });
    const botanBuildDir = resolve(layout.paths.runRoot, 'build', 'native-config-fixture', 'third_party', 'botan');
    const library = resolve(botanBuildDir, 'botan.lib');
    const includeDir = resolve(botanBuildDir, 'build/include/public');
    const cachePath = resolve(plan.buildDir, 'CMakeCache.txt');
    const writeCache = (selectedCompiler = compiler) => write(cachePath, [
      `CMAKE_HOME_DIRECTORY:INTERNAL=${root}`,
      `OFSL_OUTPUT_BASE_ROOT:PATH=${layout.paths.outputBaseRoot}`,
      `OFSL_OUTPUT_MODE:STRING=${layout.paths.mode}`,
      `OFSL_CANDIDATE_ID:STRING=${layout.paths.candidateId ?? ''}`,
      `OFSL_OUTPUT_TARGET:STRING=${layout.paths.outputTarget}`,
      `OFSL_GENERATED_OUTPUT_ROOT:PATH=${layout.paths.generated}`,
      `OFSL_NATIVE_OUTPUT_ROOT:PATH=${nativeRoot}`,
      `OFSL_BOTAN_BUILD_DIR:PATH=${botanBuildDir}`,
      'OFSL_TARGET_WASM:BOOL=OFF', 'OFSL_MODULE:STRING=crypto', `OFSL_SDK_SURFACE:STRING=${sdkSurface}`,
      `CMAKE_C_COMPILER:FILEPATH=${selectedCompiler}`,
      `CMAKE_CXX_COMPILER:FILEPATH=${selectedCompiler}`,
      `CMAKE_LINKER:FILEPATH=${linker}`,
      `CMAKE_MAKE_PROGRAM:FILEPATH=${cmakeTools.ninja}`,
      'CMAKE_GENERATOR:INTERNAL=Ninja',
      'CMAKE_BUILD_TYPE:STRING=Release',
      `CMAKE_MSVC_RUNTIME_LIBRARY:UNINITIALIZED=${configuration.runtimeLibrary}`,
      `OFSL_NATIVE_CONFIGURATION_KEY:STRING=${configuration.key}`,
      '',
    ].join('\n'));
    const calls = [];
    const options = {
      root,
      layout,
      buildRoot: resolve(root, 'build'),
      platform: 'win32',
      resolveCmake: () => cmakeTools,
      resolveTools: value => { calls.push(['tools', value]); return { vcvars }; },
      resolveToolchain: value => {
        calls.push(['toolchain', value]);
        assert.deepEqual(value, { vcvars, cwd: root });
        return toolchain;
      },
    };
    callback({ root, write, writeCache, cachePath, library, includeDir, botanBuildDir, options, calls });
  } finally {
    assert.ok(root.startsWith(`${tempRoot}${sep}`), '仅清理本次创建的夹具');
    rmSync(root, { recursive: true, force: true });
  }
}

test('Native Botan 库按所选 toolchain 的原 BuildPlan 定位，不选择旧目录或另一工具链', () => {
  withFixture(({ root, write, writeCache, library, options, calls }) => {
    write(library, Buffer.from([3]));
    writeCache();
    write(resolve(root, 'build/cmake/native-crypto/third_party/botan/botan.lib'), Buffer.from([4]));
    const foreign = createModuleSetBuildPlan({ root, lane: 'native', modules: ['crypto'], sdkSurfaces: [sdkSurface], platform: 'win32', toolchainKey: 'msvc-fixture.9' });
    write(resolve(foreign.buildDir, 'third_party/botan/botan.lib'), Buffer.from([5]));
    assert.equal(resolveNativeCryptoBackendLib(options), library);
    assert.deepEqual(calls.map(([name]) => name), ['tools', 'toolchain']);
    assert.deepEqual(calls[0][1], { allowMissing: true });
  });
});

test('Botan CMakeCache 输出目录不得越过当前版本化 dist 槽', () => {
  withFixture(({ root, writeCache, cachePath, options }) => {
    writeCache();
    const cache = readFileSync(cachePath, 'utf8');
    writeFileSync(cachePath, cache.replace(/^OFSL_BOTAN_BUILD_DIR:PATH=.*$/mu,
      `OFSL_BOTAN_BUILD_DIR:PATH=${resolve(root, 'outside-botan')}`));
    assert.throws(() => resolveNativeCryptoBackendLib(options), /Botan CMake cache 输出目录越过当前版本化 dist 槽/u);
  });
});

test('Native 插桩 include 必须来自已绑定 Botan 库的同一生成根', () => {
  withFixture(({ write, writeCache, library, includeDir, options }) => {
    write(library, Buffer.from([3]));
    writeCache();
    write(resolve(includeDir, 'botan/build.h'), '#define BOTAN_TEST_FIXTURE 1\n');
    const selected = resolveNativeCryptoBackendLib(options);
    const includes = buildCppIncludeDirs('crypto', { cryptoBackendLib: selected });
    assert.equal(includes.includes(includeDir), true);
    assert.deepEqual(includes.filter(path => path.replaceAll('\\', '/').includes('third_party/botan')), [includeDir]);
  });
});

test('所选 toolchain 库缺失时，旧 Native 缓存不能冒充当前库', () => {
  withFixture(({ root, write, options }) => {
    write(resolve(root, 'build/cmake/native-crypto/third_party/botan/botan.lib'), Buffer.from([4]));
    assert.equal(resolveNativeCryptoBackendLib(options), null);
  });
});

test('WASM Botan 库和头来自相同当前 producer，其他候选、工具和链接均不可冒充', () => {
  withFixture(({ root, write, options }) => {
    const layout = options.layout;
    const toolchainIdentity = { emcc: 'C:/tool/emcc.bat', emxx: 'C:/tool/em++.bat',
      cmakePath: 'C:/tool/Emscripten.cmake', cmake: 'C:/tool/cmake.exe', ninja: 'C:/tool/ninja.exe', flags: {} };
    const binding = { actualTarget: 'web', generator: 'Ninja', toolchainKey: null,
      configurationKey: null, toolchainIdentity, configuration: null };
    const plan = (selectedLayout, identity = toolchainIdentity) => createModuleSetBuildPlan({ root, lane: 'wasm',
      modules: ['crypto'], sdkSurfaces: [sdkSurface], sdkDependencyModules: resolveModuleSdkDependencyUnits(['crypto']),
      generator: 'Ninja', outputLayout: selectedLayout, actualTarget: 'web', toolchainIdentity: identity });
    const current = plan(layout);
    const botanBuildDir = resolve(layout.paths.runRoot, 'build', 'wasm-config-fixture', 'third_party', 'botan');
    const library = write(resolve(botanBuildDir, 'botan.lib'), 'wasm archive');
    const include = resolve(botanBuildDir, 'build/include/public');
    write(resolve(include, 'botan/build.h'), '#define BOTAN_TEST_FIXTURE 1\n');
    const cache = [
      `CMAKE_HOME_DIRECTORY:INTERNAL=${root}`, `OFSL_OUTPUT_BASE_ROOT:PATH=${layout.paths.outputBaseRoot}`,
      `OFSL_OUTPUT_MODE:STRING=${layout.paths.mode}`, `OFSL_CANDIDATE_ID:STRING=${layout.paths.candidateId ?? ''}`,
      `OFSL_OUTPUT_TARGET:STRING=${layout.paths.outputTarget}`, `OFSL_GENERATED_OUTPUT_ROOT:PATH=${layout.paths.generated}`,
      `OFSL_NATIVE_OUTPUT_ROOT:PATH=${resolve(layout.paths.libraries, 'native')}`,
      `OFSL_BOTAN_BUILD_DIR:PATH=${botanBuildDir}`,
      'OFSL_TARGET_WASM:BOOL=ON', 'OFSL_MODULE:STRING=crypto', `OFSL_SDK_SURFACE:STRING=${sdkSurface}`,
      'CMAKE_GENERATOR:INTERNAL=Ninja', `CMAKE_C_COMPILER:FILEPATH=${toolchainIdentity.emcc}`,
      `CMAKE_CXX_COMPILER:FILEPATH=${toolchainIdentity.emxx}`, `CMAKE_TOOLCHAIN_FILE:FILEPATH=${toolchainIdentity.cmakePath}`,
      `CMAKE_MAKE_PROGRAM:FILEPATH=${toolchainIdentity.ninja}`, '',
    ].join('\n');
    const cachePath = write(resolve(current.buildDir, 'CMakeCache.txt'), cache);
    const other = resolveOfslOutputLayout({ sourceRoot: root, outputTarget: 'windows-x64', mode: 'release', candidateId: 'other' });
    write(resolve(plan(other).buildDir, 'third_party/botan/botan.lib'), 'other candidate');
    write(resolve(plan(layout, { ...toolchainIdentity, flags: { CFLAGS: '-other' } }).buildDir,
      'third_party/botan/botan.lib'), 'other tool');
    write(resolve(root, 'build/cmake/wasm-crypto/third_party/botan/botan.lib'), 'old');
    assert.equal(resolveWasmCryptoBackendLib({ layout, binding }), library);
    assert.deepEqual(buildCppIncludeDirs('crypto', { layout, cryptoBackendLib: library })
      .filter((entry) => entry.replaceAll('\\', '/').includes('third_party/botan')), [include]);
    writeFileSync(cachePath, cache.replace(toolchainIdentity.emxx, 'C:/other/em++.bat'));
    assert.throws(() => resolveWasmCryptoBackendLib({ layout, binding }), /工具身份不一致/u);
    writeFileSync(cachePath, cache);
    const link = resolve(botanBuildDir, '..', 'botan-linked');
    symlinkSync(botanBuildDir, link, process.platform === 'win32' ? 'junction' : 'dir');
    try {
      assert.throws(() => buildCppIncludeDirs('crypto', { layout, cryptoBackendLib: resolve(link, 'botan.lib') }), /无链接/u);
    } finally { unlinkSync(link); }
    const outside = resolve(root, 'other-headers');
    mkdirSync(outside);
    const nestedLink = resolve(include, 'foreign');
    symlinkSync(outside, nestedLink, process.platform === 'win32' ? 'junction' : 'dir');
    try {
      assert.throws(() => buildCppIncludeDirs('crypto', { layout, cryptoBackendLib: library }), /链接/u);
    } finally { unlinkSync(nestedLink); }
  });
});

test('已存在库的 CMake cache 与所选 Native toolchain 不符时拒绝复用', () => {
  withFixture(({ root, write, writeCache, library, options }) => {
    write(library, Buffer.from([3]));
    writeCache(resolve(root, '另一工具链/cl.exe'));
    assert.throws(() => resolveNativeCryptoBackendLib(options), /Native CMake cache toolchain mismatch/u);
  });
});

test('POSIX Native Botan 库绑定目标布局且不探测 MSVC', () => {
  withFixture(({ root, write }) => {
    const layout = resolveOfslOutputLayout({ sourceRoot: root, outputTarget: 'linux-x64' });
    const identity = { cmake: '/tool/cmake', ninja: '/tool/ninja', generator: 'Ninja',
      compilers: [{ path: '/tool/cc' }, { path: '/tool/c++' }], environment: {} };
    const plan = createModuleSetBuildPlan({ root, lane: 'native', modules: ['crypto'], sdkSurfaces: [sdkSurface],
      sdkDependencyModules: resolveModuleSdkDependencyUnits(['crypto']), generator: 'Ninja', outputLayout: layout,
      actualTarget: 'linux-x64', toolchainIdentity: identity });
    const botanBuildDir = resolve(layout.paths.runRoot, 'build', 'posix-native-fixture', 'third_party', 'botan');
    const library = write(resolve(botanBuildDir, 'botan.lib'), Buffer.from([6]));
    write(resolve(plan.buildDir, 'CMakeCache.txt'), [
      `CMAKE_HOME_DIRECTORY:INTERNAL=${root}`, `OFSL_OUTPUT_BASE_ROOT:PATH=${layout.paths.outputBaseRoot}`,
      `OFSL_OUTPUT_MODE:STRING=${layout.paths.mode}`, `OFSL_CANDIDATE_ID:STRING=${layout.paths.candidateId ?? ''}`,
      `OFSL_OUTPUT_TARGET:STRING=${layout.paths.outputTarget}`, `OFSL_GENERATED_OUTPUT_ROOT:PATH=${layout.paths.generated}`,
      `OFSL_NATIVE_OUTPUT_ROOT:PATH=${resolve(layout.paths.libraries, 'native')}`, `OFSL_BOTAN_BUILD_DIR:PATH=${botanBuildDir}`, 'OFSL_TARGET_WASM:BOOL=OFF',
      'OFSL_MODULE:STRING=crypto', `OFSL_SDK_SURFACE:STRING=${sdkSurface}`, 'CMAKE_GENERATOR:INTERNAL=Ninja',
      'CMAKE_C_COMPILER:FILEPATH=/tool/cc', 'CMAKE_CXX_COMPILER:FILEPATH=/tool/c++', 'CMAKE_MAKE_PROGRAM:FILEPATH=/tool/ninja', '',
    ].join('\n'));
    const forbidden = () => { throw new Error('POSIX 不应探测 MSVC'); };
    assert.equal(resolveNativeCryptoBackendLib({ root, layout, platform: 'linux', resolveTools: () => ({}),
      resolveCmake: () => ({ cmake: '/tool/cmake', ninja: '/tool/ninja' }), resolvePosixIdentity: () => identity,
      resolveToolchain: forbidden }), library);
  });
});

test('POSIX 缓存编译器与可信工具指向同一真实文件时接受，不同文件拒绝', () => {
  withFixture(({ root, write }) => {
    const actualC = write(resolve(root, 'compilers/cc'), '真实 C 编译器夹具');
    const actualCxx = write(resolve(root, 'compilers/cxx'), '真实 C++ 编译器夹具');
    const otherCxx = write(resolve(root, 'compilers/other'), '不同编译器夹具');
    const alias = resolve(root, 'compiler-alias');
    symlinkSync(resolve(root, 'compilers'), alias, process.platform === 'win32' ? 'junction' : 'dir');
    try {
      const layout = resolveOfslOutputLayout({ sourceRoot: root, outputTarget: 'linux-x64' });
      const identity = { cmake: 'C:/tool/cmake', ninja: 'C:/tool/ninja', generator: 'Ninja',
        compilers: [{ path: resolve(alias, 'cc') }, { path: resolve(alias, 'cxx') }], environment: {} };
      const plan = createModuleSetBuildPlan({ root, lane: 'native', modules: ['crypto'], sdkSurfaces: [sdkSurface],
        sdkDependencyModules: resolveModuleSdkDependencyUnits(['crypto']), generator: 'Ninja', outputLayout: layout,
        actualTarget: 'linux-x64', toolchainIdentity: identity });
      const botanBuildDir = resolve(layout.paths.runRoot, 'build', 'posix-compiler-fixture', 'third_party', 'botan');
      const library = write(resolve(botanBuildDir, 'botan.lib'), 'archive');
      const cache = [
        `CMAKE_HOME_DIRECTORY:INTERNAL=${root}`, `OFSL_OUTPUT_BASE_ROOT:PATH=${layout.paths.outputBaseRoot}`,
        `OFSL_OUTPUT_MODE:STRING=${layout.paths.mode}`, `OFSL_CANDIDATE_ID:STRING=${layout.paths.candidateId ?? ''}`,
        `OFSL_OUTPUT_TARGET:STRING=${layout.paths.outputTarget}`, `OFSL_GENERATED_OUTPUT_ROOT:PATH=${layout.paths.generated}`,
        `OFSL_NATIVE_OUTPUT_ROOT:PATH=${resolve(layout.paths.libraries, 'native')}`, `OFSL_BOTAN_BUILD_DIR:PATH=${botanBuildDir}`, 'OFSL_TARGET_WASM:BOOL=OFF',
        'OFSL_MODULE:STRING=crypto', `OFSL_SDK_SURFACE:STRING=${sdkSurface}`, 'CMAKE_GENERATOR:INTERNAL=Ninja',
        `CMAKE_C_COMPILER:FILEPATH=${actualC}`, `CMAKE_CXX_COMPILER:FILEPATH=${actualCxx}`,
        `CMAKE_MAKE_PROGRAM:FILEPATH=${identity.ninja}`, '',
      ].join('\n');
      const cachePath = write(resolve(plan.buildDir, 'CMakeCache.txt'), cache);
      const options = { root, layout, platform: 'linux', resolveTools: () => ({}),
        resolveCmake: () => ({ cmake: identity.cmake, ninja: identity.ninja }), resolvePosixIdentity: () => identity };
      assert.equal(resolveNativeCryptoBackendLib(options), library);
      writeFileSync(cachePath, cache.replace(`CMAKE_CXX_COMPILER:FILEPATH=${actualCxx}`, `CMAKE_CXX_COMPILER:FILEPATH=${otherCxx}`));
      assert.throws(() => resolveNativeCryptoBackendLib(options), /CMAKE_CXX_COMPILER/u);
      const withoutCxx = cache.replace(`CMAKE_CXX_COMPILER:FILEPATH=${actualCxx}\n`, '')
        + 'CMAKE_CACHE_MAJOR_VERSION:INTERNAL=4\nCMAKE_CACHE_MINOR_VERSION:INTERNAL=2\nCMAKE_CACHE_PATCH_VERSION:INTERNAL=3\n';
      writeFileSync(cachePath, withoutCxx);
      assert.throws(() => resolveNativeCryptoBackendLib(options), /CMAKE_CXX_COMPILER/u);
      const compilerFile = write(resolve(plan.buildDir, 'CMakeFiles/4.2.3/CMakeCXXCompiler.cmake'),
        `set(CMAKE_CXX_COMPILER "${actualCxx}")\n`);
      assert.equal(resolveNativeCryptoBackendLib(options), library);
      for (const content of [
        `set(CMAKE_CXX_COMPILER "${otherCxx}")\n`,
        `set(CMAKE_CXX_COMPILER "${actualCxx}")\nset(CMAKE_CXX_COMPILER "${actualCxx}")\n`,
        `set(CMAKE_CXX_COMPILER "${actualCxx}" "${otherCxx}")\n`,
      ]) {
        writeFileSync(compilerFile, content);
        assert.throws(() => resolveNativeCryptoBackendLib(options), /CMAKE_CXX_COMPILER/u);
      }
      writeFileSync(compilerFile, `set(CMAKE_CXX_COMPILER "${actualCxx}")\n`);
      writeFileSync(cachePath, withoutCxx + 'CMAKE_CACHE_PATCH_VERSION:INTERNAL=3\n');
      assert.throws(() => resolveNativeCryptoBackendLib(options), /CMAKE_CACHE_PATCH_VERSION/u);
      writeFileSync(cachePath, cache + `CMAKE_CXX_COMPILER:FILEPATH=${actualCxx}\n`);
      assert.throws(() => resolveNativeCryptoBackendLib(options), /CMAKE_CXX_COMPILER/u);
      writeFileSync(cachePath, cache.replace(`CMAKE_CXX_COMPILER:FILEPATH=${actualCxx}`, `CMAKE_CXX_COMPILER:FILEPATH=${otherCxx}`));
      assert.throws(() => resolveNativeCryptoBackendLib(options), /CMAKE_CXX_COMPILER/u);
      const alternate = resolve(plan.buildDir, 'CMakeFiles/4.2.4');
      symlinkSync(resolve(plan.buildDir, 'CMakeFiles/4.2.3'), alternate, process.platform === 'win32' ? 'junction' : 'dir');
      try {
        writeFileSync(cachePath, withoutCxx.replace('CMAKE_CACHE_PATCH_VERSION:INTERNAL=3', 'CMAKE_CACHE_PATCH_VERSION:INTERNAL=4'));
        assert.throws(() => resolveNativeCryptoBackendLib(options), /无链接/u);
      } finally { unlinkSync(alternate); }
      writeFileSync(cachePath, withoutCxx.replace(`CMAKE_C_COMPILER:FILEPATH=${actualC}\n`, ''));
      write(resolve(plan.buildDir, 'CMakeFiles/4.2.3/CMakeCCompiler.cmake'), `set(CMAKE_C_COMPILER "${actualC}")\n`);
      assert.equal(resolveNativeCryptoBackendLib(options), library);
    } finally { unlinkSync(alias); }
  });
});

test('其他模块 include 不因 Crypto 库绑定而增加 Botan 路径', () => {
  assert.deepEqual(buildCppIncludeDirs('filesystem', { cryptoBackendLib: '/非该模块/botan.lib' }), buildCppIncludeDirs('filesystem'));
});
