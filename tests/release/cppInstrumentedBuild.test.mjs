import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { test } from 'node:test';
import { CPP_SDK_SOURCE_MANIFEST_FORMAT } from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { buildCppIncludeDirs, buildCppSources, buildInstrumentedObjectPaths, CPP_CORE_SOURCES } from '../../scripts/release/lib/cpp-instrumented-build.mjs';
import { createCoverageWorkDirectory } from '../../scripts/release/coverage-cpp.mjs';
import { createSanitizerWorkDirectory } from '../../scripts/release/sanitizer-cpp.mjs';
import { resolveReleaseOutputLayout } from '../../scripts/release/lib/ofsl-release-layout.mjs';
import { repoRoot } from '../../scripts/release/lib/release-utils.mjs';

const cryptoDriver = 'tests/crypto/native/cpp_core_suite.cpp';
const sdkPrefix = 'dist/cpp_sdk/crypto_primitives/';

function withSdkSourceFixture(action, { moduleName = 'crypto_primitives', surface = 'CryptoPrimitives', partCount = 47 } = {}) {
  const tempRoot = realpathSync(resolve(repoRoot, 'temp'));
  const base = realpathSync(process.env.OFSL_COVERAGE_TEMP_ROOT ?? tempRoot);
  assert.ok(base === tempRoot || base.startsWith(`${tempRoot}${sep}`), '夹具 base 必须位于本仓 temp 内');
  const fixtureRoot = mkdtempSync(resolve(base, 'cpp-sdk-source-plan-'));
  assert.ok(fixtureRoot.startsWith(`${tempRoot}${sep}`), '夹具必须位于本仓 temp 内');
  const sdkDir = resolve(fixtureRoot, `dist/cpp_sdk/${moduleName}/`);
  const sources = [`${surface}.cpp`, ...Array.from({ length: partCount }, (_, index) => `${surface}.part-${String(index).padStart(3, '0')}.cpp`)];
  try {
    mkdirSync(sdkDir, { recursive: true });
    writeFileSync(resolve(fixtureRoot, 'README.md'), '本目录为 C++ 插桩输入选择回归夹具，由本测试独占，结束后清理。\n', 'utf8');
    for (const [index, entry] of sources.entries()) {
      writeFileSync(resolve(sdkDir, entry), `namespace { const int fixtureUnit = ${index}; }\n`, 'utf8');
    }
    writeFileSync(resolve(sdkDir, `${surface}.support.hpp`), '#pragma once\n', 'utf8');
    writeFileSync(resolve(sdkDir, 'MatrixMain.cpp'), 'int main() { return 0; }\n', 'utf8');
    const manifest = { format: CPP_SDK_SOURCE_MANIFEST_FORMAT, module: moduleName, surface, sources, privateSupport: [`${surface}.support.hpp`] };
    writeFileSync(resolve(sdkDir, `${surface}.sources.json`), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    return action({ root: fixtureRoot, sdkDir, sources, manifest });
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
}

test('crypto 插桩构建复用 Native/WASM 的 Binary Core 依赖闭包', () => {
  const sources = buildCppSources('crypto_primitives', 'tests/crypto/native/cpp_core_suite.cpp');
  assert.equal(sources.includes('cpp/core/binary/binary_core.cpp'), true);
  assert.equal(new Set(sources).size, sources.length);
});

test('各模块插桩 SDK include 对齐 CMake 的共享 OFSTD 头文件目录', () => {
  for (const moduleName of ['crypto_primitives', 'filesystem_io', 'numeric', 'collections', 'execution']) {
    const includes = buildCppIncludeDirs(moduleName);
    assert.equal(includes.includes('cpp/core/ofstd'), true, `${moduleName} SDK 必须能解析 ofstd_canonical_json.h`);
    assert.equal(readFileSync(resolve(repoRoot, 'cpp/core/ofstd/ofstd_canonical_json.h')).length > 0, true);
  }
});

test('C++ Core coverage 只统计手填语义源，不把 Generator anchor 计入分母', () => {
  assert.equal(CPP_CORE_SOURCES.some((source) => source.endsWith('_generated_core_anchor.cpp')), false);
  assert.equal(CPP_CORE_SOURCES.includes('cpp/core/crypto_primitives/crypto_primitives_digest.cpp'), true);
});

test('crypto 插桩保全 manifest 全部 48 个生产 SDK 源，矩阵入口由 driver 单列', () => {
  withSdkSourceFixture(({ root, sources }) => {
    const inputs = buildCppSources('crypto_primitives', cryptoDriver, { sdkSourceRoot: root });
    assert.deepEqual(inputs.filter(source => source.startsWith(sdkPrefix)), sources.map(entry => `${sdkPrefix}${entry}`));
    assert.equal(inputs.filter(source => source === cryptoDriver).length, 1);
    const originalInputs = buildCppSources('crypto_primitives', cryptoDriver, { sdkSourceRoot: repoRoot });
    assert.deepEqual(inputs.filter(source => !source.startsWith(sdkPrefix)), originalInputs.filter(source => !source.startsWith(sdkPrefix)));
    assert.equal(new Set(inputs).size, inputs.length);
  });
});

test('filesystem 生命周期插桩纳入 manifest 生产分片并拒绝缺失清单', () => {
  withSdkSourceFixture(({ root, sdkDir, sources }) => {
    const filesystemDriver = 'tests/coverage/filesystem/cpp_main.cpp';
    const filesystemSdkPrefix = 'dist/cpp_sdk/filesystem_io/';
    const inputs = buildCppSources('filesystem_io', filesystemDriver, { includeIntegration: true, sdkSourceRoot: root });
    assert.deepEqual(inputs.filter(source => source.startsWith(filesystemSdkPrefix)), sources.map(entry => `${filesystemSdkPrefix}${entry}`));
    const originalInputs = buildCppSources('filesystem_io', filesystemDriver, { includeIntegration: true, sdkSourceRoot: repoRoot });
    assert.deepEqual(inputs.filter(source => !source.startsWith(filesystemSdkPrefix)), originalInputs.filter(source => !source.startsWith(filesystemSdkPrefix)));
    assert.equal(inputs.filter(source => source === filesystemDriver).length, 1);
    assert.equal(new Set(inputs).size, inputs.length);
    rmSync(resolve(sdkDir, 'FilesystemIo.sources.json'));
    assert.throws(() => buildCppSources('filesystem_io', filesystemDriver, { includeIntegration: true, sdkSourceRoot: root }), /source manifest 缺失/u);
  }, { moduleName: 'filesystem_io', surface: 'FilesystemIo', partCount: 4 });
});

test('filesystem 插桩保全 Native Runtime 实现闭包与直接编译的 inline catalog 模式', () => {
  const nativePlan = readFileSync(resolve(repoRoot, 'cmake/ofsl-native-plan.cmake'), 'utf8');
  const runtimeSection = nativePlan.match(/function\(ofsl_collect_native_unit_sources[^]*?set\(_runtime([^]*?)\n    \)/u)?.[1];
  assert.ok(runtimeSection, '必须读取 Native 唯一 Runtime 源声明');
  const runtimeSources = [...runtimeSection.matchAll(/"\$\{OFSL_ROOT\}\/([^"]+)"/gu)]
    .map((match) => match[1]).filter((source) => !source.endsWith('/ofsn_policy_catalog.cpp'));
  assert.ok(runtimeSources.includes('cpp/runtime/ofsn_authority_operations.cpp'));
  for (const includeIntegration of [false, true]) {
    const sources = buildCppSources('filesystem_io', 'tests/coverage/filesystem/cpp_main.cpp', { includeIntegration });
    assert.deepEqual(sources.filter((source) => runtimeSources.includes(source)).sort(), [...runtimeSources].sort());
    assert.equal(sources.includes('cpp/runtime/ofsn_policy_catalog.cpp'), false, '直接编译保留既有 inline catalog，不引入分离 catalog/Botan 模式');
    assert.equal(new Set(sources).size, sources.length);
  }
});

test('filesystem 插桩以同一 Generator 输出头解析全部当前 C ABI 符号', () => {
  withSdkSourceFixture(({ root }) => {
    const layout = resolveReleaseOutputLayout({
      sourceRoot: repoRoot, outputRoot: root,
      args: ['--mode', 'release', '--candidate-id', 'filesystem-capi-closure-test'], environment: {},
    });
    const generated = runGenerator({ moduleName: 'filesystem_io', outputRoot: root, generatedRoot: layout.paths.generated,
      mode: 'release', candidateId: 'filesystem-capi-closure-test' });
    assert.deepEqual(generated.failures, []);
    const includes = buildCppIncludeDirs('filesystem_io', { layout });
    const headerDirectory = includes.find((directory) => {
      try { return readFileSync(resolve(repoRoot, directory, 'ofsn_filesystem_io.h')).length > 0; } catch { return false; }
    });
    assert.equal(resolve(repoRoot, headerDirectory), resolve(root, 'cpp/c_api'), '输出头必须先于源码旧头解析');
    const header = readFileSync(resolve(repoRoot, headerDirectory, 'ofsn_filesystem_io.h'), 'utf8');
    const idl = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/idl/filesystem_io/filesystem_io.json'), 'utf8'));
    const functions = Object.values(idl.services.FilesystemIo.functions);
    for (const fn of functions) assert.ok(header.includes(`${fn.cSymbol}(`), `当前契约符号 ${fn.cSymbol} 必须可解析`);
    const sources = buildCppSources('filesystem_io', 'tests/coverage/filesystem/cpp_main.cpp', { includeIntegration: true, layout });
    const capi = resolve(layout.paths.generated, 'cpp/filesystem_io/filesystem_io_c_api.cpp');
    assert.equal(sources.includes(capi), true, 'C ABI 实现和头必须属于同一输出');
    assert.match(readFileSync(capi, 'utf8'), /#include "filesystem_io_c_api\.part-000\.cpp"/u, '聚合源保全 Generator 生产分片');
  }, { moduleName: 'filesystem_io', surface: 'FilesystemIo', partCount: 1 });
});

test('filesystem 集成与非集成 coverage 均不注入 Memory source/include 闭包', () => {
  withSdkSourceFixture(({ root }) => {
    const layout = resolveReleaseOutputLayout({
      sourceRoot: repoRoot,
      outputRoot: resolve(root, 'candidate-output'),
      args: ['--mode', 'release', '--candidate-id', 'filesystem-memory-layout-test'],
      environment: {},
    });
    const memoryCapi = resolve(layout.paths.generated, 'cpp', 'memory_buffer', 'memory_buffer_c_api.cpp');
    const memorySdk = resolve(layout.paths.generated, 'cpp_sdk', 'memory_buffer', 'MemoryBuffer.cpp');
    mkdirSync(resolve(layout.paths.generated, 'cpp', 'memory_buffer'), { recursive: true });
    mkdirSync(resolve(layout.paths.generated, 'cpp_sdk', 'memory_buffer'), { recursive: true });
    writeFileSync(memoryCapi, 'extern "C" int ofsn_memory_fixture(void) { return 0; }\n', 'utf8');
    writeFileSync(memorySdk, 'namespace ofsl { int memoryFixture() { return 0; } }\n', 'utf8');

    const forbiddenSources = [
      memoryCapi,
      memorySdk,
      'cpp/core/memory_buffer/memory_buffer_core.cpp',
      'cpp/core/memory_buffer/memory_buffer_generated_core_anchor.cpp',
    ];
    const forbiddenIncludes = [
      resolve(layout.paths.generated, 'cpp_sdk', 'memory_buffer'),
      'cpp/core/memory_buffer',
    ];
    for (const includeIntegration of [false, true]) {
      const inputs = buildCppSources('filesystem_io', 'tests/coverage/filesystem/cpp_main.cpp', {
        includeIntegration,
        layout,
        sdkSourceRoot: root,
      });
      assert.deepEqual(
        inputs.filter((source) => forbiddenSources.includes(source)),
        [],
        `includeIntegration=${includeIntegration} 不得注入 MemoryBuffer sources`,
      );
      const includes = buildCppIncludeDirs('filesystem_io', { includeIntegration, layout });
      assert.deepEqual(
        includes.filter((include) => forbiddenIncludes.includes(include)),
        [],
        `includeIntegration=${includeIntegration} 不得注入 MemoryBuffer includes`,
      );
    }
  }, { moduleName: 'filesystem_io', surface: 'FilesystemIo', partCount: 1 });
});

test('显式矩阵 driver 保留一次，不按 Main 名称宽泛排除输入', () => {
  withSdkSourceFixture(({ root, sources }) => {
    const matrixDriver = `${sdkPrefix}MatrixMain.cpp`;
    const inputs = buildCppSources('crypto_primitives', matrixDriver, { sdkSourceRoot: root });
    assert.deepEqual(inputs.filter(source => source.startsWith(sdkPrefix)), [...sources.map(entry => `${sdkPrefix}${entry}`), matrixDriver]);
    assert.equal(inputs.filter(source => source === matrixDriver).length, 1);
  });
});

test('SDK 目录存在但 source manifest 缺失时拒绝目录推断', () => {
  withSdkSourceFixture(({ root, sdkDir }) => {
    const manifestPath = resolve(sdkDir, 'CryptoPrimitives.sources.json');
    assert.ok(readFileSync(manifestPath).length > 0);
    rmSync(manifestPath);
    assert.throws(() => buildCppSources('crypto_primitives', cryptoDriver, { sdkSourceRoot: root }), /source manifest 缺失/u);
  });
});

test('coverage 插桩对象路径适配 Windows 绝对源路径并隔离同名翻译单元', () => {
  withSdkSourceFixture(({ root }) => {
    const layout = resolveReleaseOutputLayout({
      sourceRoot: repoRoot,
      outputRoot: resolve(root, 'candidate-output'),
      args: ['--mode', 'release', '--candidate-id', 'coverage-object-path-test'],
      environment: {},
    });
    const generatedSource = resolve(layout.paths.generated, 'cpp', 'crypto_primitives', 'crypto_primitives_c_api.cpp');
    mkdirSync(resolve(layout.paths.generated, 'cpp', 'crypto_primitives'), { recursive: true });
    writeFileSync(generatedSource, 'namespace { const int generatedSource = 1; }\n', 'utf8');
    const productionInputs = buildCppSources('crypto_primitives', cryptoDriver, { layout });
    assert.equal(productionInputs[0], generatedSource, '插桩输入必须来自 release layout 的生成 C API 源');

    const firstDuplicate = resolve(root, 'same-name-one', 'crypto_primitives_c_api.cpp');
    const secondDuplicate = resolve(root, 'same-name-two', 'crypto_primitives_c_api.cpp');
    mkdirSync(resolve(root, 'same-name-one'), { recursive: true });
    mkdirSync(resolve(root, 'same-name-two'), { recursive: true });
    writeFileSync(firstDuplicate, 'namespace { const int duplicateSource = 1; }\n', 'utf8');
    writeFileSync(secondDuplicate, 'namespace { const int duplicateSource = 2; }\n', 'utf8');
    const workDir = resolve(root, 'object-output');
    const objectPaths = buildInstrumentedObjectPaths([
      productionInputs[0],
      firstDuplicate.replaceAll('\\', '/'),
      secondDuplicate.replaceAll('\\', '/'),
    ], workDir);

    assert.deepEqual(objectPaths, [
      resolve(workDir, 'tu-000.obj'),
      resolve(workDir, 'tu-001.obj'),
      resolve(workDir, 'tu-002.obj'),
    ]);
    assert.equal(new Set(objectPaths).size, 3, '不同翻译单元必须生成互不冲突的对象路径');
    assert.ok(objectPaths.every((path) => resolve(path, '..') === workDir), '对象文件必须留在本次插桩工作目录');
  }, { partCount: 1 });
});

test('C++ coverage 临时目录限制在本仓 temp 并写入 LF 自述', () => {
  withSdkSourceFixture(({ root }) => {
    const workDir = createCoverageWorkDirectory(root);
    try {
      assert.equal(resolve(workDir, '..'), root);
      assert.throws(() => createCoverageWorkDirectory(repoRoot), /必须位于本仓 temp 内/u);
      const readme = readFileSync(resolve(workDir, 'README.md'));
      assert.equal(readme.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), false);
      assert.equal(readme.includes(0x0d), false);
      assert.equal(readme.at(-1), 0x0a);
      assert.match(readme.toString('utf8'), /C\+\+ coverage gate/u);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }, { partCount: 1 });
});

test('crypto sanitizer 临时目录不受 TMP/TEMP 诱导并留在指定本仓 temp 子目录', () => {
  withSdkSourceFixture(({ root }) => {
    const parent = resolve(root, 'sanitizer');
    mkdirSync(parent);
    const previous = { TMP: process.env.TMP, TEMP: process.env.TEMP, TMPDIR: process.env.TMPDIR };
    let workDir;
    let defaultWorkDir;
    try {
      for (const key of Object.keys(previous)) process.env[key] = root;
      defaultWorkDir = createSanitizerWorkDirectory();
      assert.equal(resolve(defaultWorkDir, '..'), resolve(repoRoot, 'temp'));
      workDir = createSanitizerWorkDirectory(parent);
      assert.equal(resolve(workDir, '..'), parent);
      assert.equal(lstatSync(workDir).isDirectory(), true);
      assert.equal(lstatSync(workDir).isSymbolicLink(), false);
      const second = createSanitizerWorkDirectory(parent);
      try {
        assert.notEqual(second, workDir, '每次 gate 必须拥有独立工作目录');
      } finally {
        rmSync(second, { recursive: true, force: true });
      }
      const readme = readFileSync(resolve(workDir, 'README.md'));
      assert.equal(readme.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), false);
      assert.equal(readme.includes(0x0d), false);
      assert.equal(readme.at(-1), 0x0a);
      assert.match(readme.toString('utf8'), /C\+\+ sanitizer gate/u);
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      if (workDir) rmSync(workDir, { recursive: true, force: true });
      if (defaultWorkDir) rmSync(defaultWorkDir, { recursive: true, force: true });
    }
  }, { partCount: 1 });
});

test('crypto sanitizer 临时目录拒绝本仓 temp 外路径与非目录且不写入', () => {
  withSdkSourceFixture(({ root }) => {
    assert.throws(() => createSanitizerWorkDirectory(repoRoot), /必须位于本仓 temp 内/u);
    const file = resolve(root, 'file');
    writeFileSync(file, '目录边界夹具\n', 'utf8');
    assert.throws(() => createSanitizerWorkDirectory(file), /必须是普通目录/u);
    assert.equal(readFileSync(file, 'utf8'), '目录边界夹具\n');
    const missing = resolve(root, 'missing');
    assert.throws(() => createSanitizerWorkDirectory(missing), { code: 'ENOENT' });
    assert.equal(existsSync(missing), false);
  }, { partCount: 1 });
});

test('crypto sanitizer 临时目录拒绝直接链接及祖先 Junction', () => {
  withSdkSourceFixture(({ root }) => {
    const target = resolve(root, 'target');
    const linked = resolve(root, 'linked');
    mkdirSync(resolve(target, 'child'), { recursive: true });
    symlinkSync(target, linked, process.platform === 'win32' ? 'junction' : 'dir');
    try {
      assert.throws(() => createSanitizerWorkDirectory(linked), /必须是普通目录/u);
      assert.throws(() => createSanitizerWorkDirectory(resolve(linked, 'child')), /必须是普通目录/u);
      assert.deepEqual(readdirSync(target), ['child']);
      assert.deepEqual(readdirSync(resolve(target, 'child')), []);
    } finally {
      rmSync(linked);
    }
  }, { partCount: 1 });
});
