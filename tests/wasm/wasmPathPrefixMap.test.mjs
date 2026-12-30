import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, test } from 'node:test';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import { runTestProcess } from '../framework/run-test-process.mjs';
import { resolveCmakeTools, resolveEmscriptenToolchain } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { resolveEmscriptenToolchain as resolveCompilerToolchain } from '../../scripts/release/lib/emsdk-toolchain.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const wasmCmake = readFileSync(resolve(repoRoot, 'cmake/wasm.cmake'), 'utf8');
const compileOptions = wasmCmake.match(/set\(OFSL_WASM_COMPILE_OPTIONS\b([\s\S]*?)^\)/mu)?.[1] ?? '';
const pathMapOptions = wasmCmake.match(/set\(OFSL_WASM_PATH_PREFIX_MAP_OPTIONS\b([\s\S]*?)^\)/mu)?.[1] ?? '';
let fixtureRoot;
let cmakeTools;
let toolchain;
let compilerToolchain;
let toolchainError;
let cmakeError;

try {
  toolchain = resolveEmscriptenToolchain();
  compilerToolchain = resolveCompilerToolchain({ root: repoRoot, env: toolchain.env });
  assert.ok(compilerToolchain.available, `Emscripten 编译入口不可用：${compilerToolchain.missing.join(', ')}`);
} catch (error) {
  toolchainError = error;
}
try {
  cmakeTools = resolveCmakeTools();
} catch (error) {
  cmakeError = error;
}

after(() => {
  if (fixtureRoot) cleanupRepoTempDir(repoRoot, fixtureRoot);
});

test('WASM Release 编译会映射源文件与头文件的 __FILE__', {
  skip: toolchainError || cmakeError ? '未发现可用 Emscripten / CMake toolchain' : false,
}, () => {
  const sourcePrefix = '-ffile-prefix-map=${CMAKE_SOURCE_DIR}=.';
  const buildPrefix = '-ffile-prefix-map=${CMAKE_BINARY_DIR}=.';
  assert.ok(pathMapOptions.includes(sourcePrefix));
  assert.ok(pathMapOptions.includes(buildPrefix));
  assert.ok(compileOptions.includes('-fexceptions'), '现有 WASM 模块 compile options 丢失 -fexceptions');
  assert.match(wasmCmake, /target_compile_options\(\$\{target\} PRIVATE \$\{OFSL_WASM_COMPILE_OPTIONS\}\)/u);

  fixtureRoot = mkRepoTempDir(repoRoot, ['tests', 'wasm-path-prefix-map'], 'compile');
  writeFileSync(resolve(fixtureRoot, 'README.md'), '本目录由 wasmPathPrefixMap.test.mjs 临时创建，用于验证 Release Emscripten 编译中的源文件和头文件 __FILE__ 前缀映射；测试结束后自动删除。\n', 'utf8');
  const sourceRoot = resolve(fixtureRoot, 'source');
  const buildRoot = resolve(fixtureRoot, 'build');
  const sourceDir = resolve(sourceRoot, 'src');
  const headerDir = resolve(buildRoot, 'third_party', 'botan');
  mkdirSync(sourceDir, { recursive: true });
  mkdirSync(headerDir, { recursive: true });
  const sourcePath = resolve(sourceDir, 'path-prefix-map.cpp');
  const headerPath = resolve(headerDir, 'path-prefix-map.hpp');
  writeFileSync(headerPath, 'extern "C" __attribute__((used)) const char* ofsl_header_path = __FILE__;\n', 'utf8');
  writeFileSync(sourcePath, '#include "path-prefix-map.hpp"\nextern "C" __attribute__((used)) const char* ofsl_source_path = __FILE__;\n', 'utf8');

  const baselinePath = resolve(buildRoot, 'baseline.o');
  compileFixture(sourcePath, headerDir, baselinePath, buildRoot, []);
  const baseline = normalizePathText(readFileSync(baselinePath).toString('latin1'));
  assert.ok(baseline.includes(normalizePathText(sourcePath)), '未映射基线应保留源文件 __FILE__ 绝对路径');
  assert.ok(baseline.includes(normalizePathText(headerPath)), '未映射基线应保留头文件 __FILE__ 绝对路径');

  const mappedPath = resolve(buildRoot, 'mapped.o');
  const prefixMaps = [
    sourcePrefix.replace('${CMAKE_SOURCE_DIR}', sourceRoot.replaceAll('\\', '/')),
    buildPrefix.replace('${CMAKE_BINARY_DIR}', buildRoot.replaceAll('\\', '/')),
  ];
  compileFixture(sourcePath, headerDir, mappedPath, buildRoot, prefixMaps);
  const mapped = normalizePathText(readFileSync(mappedPath).toString('latin1'));
  assert.ok(!mapped.includes(normalizePathText(sourcePath)), '映射产物仍包含源文件 __FILE__ 绝对路径');
  assert.ok(!mapped.includes(normalizePathText(headerPath)), '映射产物仍包含头文件 __FILE__ 绝对路径');

  assert.ok(cmakeTools.ninja, '轻量 CMake fixture 需要 Ninja 生成 compile_commands.json');
  writeFileSync(resolve(sourceRoot, 'CMakeLists.txt'), [
    'cmake_minimum_required(VERSION 3.24)',
    'project(WasmPathPrefixMapFixture LANGUAGES CXX)',
    'include("${OFSL_ROOT}/cmake/wasm.cmake")',
    'add_library(ofsl_botan STATIC "${CMAKE_CURRENT_SOURCE_DIR}/src/path-prefix-map.cpp")',
    'target_include_directories(ofsl_botan PRIVATE "${CMAKE_BINARY_DIR}/third_party/botan")',
    'target_compile_features(ofsl_botan PRIVATE cxx_std_20)',
    'ofsl_apply_wasm_path_prefix_map_options(ofsl_botan)',
    'set_target_properties(ofsl_botan PROPERTIES',
    '  ARCHIVE_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/botan-artifact"',
    '  PREFIX ""',
    '  SUFFIX ".lib"',
    '  OUTPUT_NAME "botan")',
    '',
  ].join('\n'), 'utf8');

  runCmake([
    '-S', sourceRoot.replaceAll('\\', '/'),
    '-B', buildRoot.replaceAll('\\', '/'),
    '-G', 'Ninja',
    `-DCMAKE_MAKE_PROGRAM=${cmakeTools.ninja.replaceAll('\\', '/')}`,
    `-DCMAKE_TOOLCHAIN_FILE=${toolchain.toolchainFile.replaceAll('\\', '/')}`,
    `-DCMAKE_C_COMPILER=${toolchain.emcc.replaceAll('\\', '/')}`,
    `-DCMAKE_CXX_COMPILER=${toolchain.emxx.replaceAll('\\', '/')}`,
    '-DCMAKE_BUILD_TYPE=Release',
    '-DCMAKE_EXPORT_COMPILE_COMMANDS=ON',
    '-DCMAKE_TRY_COMPILE_TARGET_TYPE=STATIC_LIBRARY',
    `-DOFSL_ROOT=${repoRoot.replaceAll('\\', '/')}`,
  ], 'CMake configure');

  const compileCommands = JSON.parse(readFileSync(resolve(buildRoot, 'compile_commands.json'), 'utf8'));
  const botanCompile = compileCommands.find((entry) => normalizePathText(entry.file) === normalizePathText(sourcePath));
  assert.ok(botanCompile, 'CMake compile database 未包含独立 ofsl_botan 源文件');
  const command = normalizePathText(botanCompile.command ?? botanCompile.arguments.join(' '));
  assert.ok(
    command.includes(normalizePathText(`-ffile-prefix-map=${sourceRoot}=.`)),
    'CMake 未将源码前缀映射传给独立库',
  );
  assert.ok(
    command.includes(normalizePathText(`-ffile-prefix-map=${buildRoot}=.`)),
    'CMake 未将构建前缀映射传给独立库',
  );
  assert.match(command, /-std=(?:gnu\+\+|c\+\+)20/u, 'CMake Release 编译未使用 C++20');
  assert.ok(command.includes('-o3'), 'CMake Release 编译未使用 -O3');
  assert.ok(command.includes('-dndebug'), 'CMake Release 编译未使用 -DNDEBUG');

  runCmake(['--build', buildRoot.replaceAll('\\', '/'), '--config', 'Release', '--target', 'ofsl_botan'], 'CMake build');
  const archiveCandidates = [
    resolve(buildRoot, 'botan-artifact', 'botan.lib'),
    resolve(buildRoot, 'botan-artifact', 'Release', 'botan.lib'),
  ];
  const archivePath = archiveCandidates.find((path) => existsSync(path));
  assert.ok(archivePath, 'CMake 未生成独立 ofsl_botan 静态库');
  const botanArtifact = normalizePathText(readFileSync(archivePath).toString('latin1'));
  assert.ok(!botanArtifact.includes(normalizePathText(sourcePath)), 'CMake 独立库仍包含源文件 __FILE__ 绝对路径');
  assert.ok(!botanArtifact.includes(normalizePathText(headerPath)), 'CMake 独立库仍包含头文件 __FILE__ 绝对路径');

  const botanCmake = readFileSync(resolve(repoRoot, 'third_party/botan/CMakeLists.txt'), 'utf8');
  assert.match(
    botanCmake,
    /ofsl_apply_wasm_path_prefix_map_options\(ofsl_botan\)/u,
    '独立 Botan target 未使用共享 WASM 路径映射选项',
  );
  assert.doesNotMatch(
    botanCmake,
    /OFSL_WASM_COMPILE_OPTIONS/u,
    'Botan target 不应接收完整 WASM compile options',
  );
});

function compileFixture(sourcePath, headerDir, outputPath, cwd, prefixMaps) {
  const emxx = compilerToolchain.emxx;
  const args = [
    ...compilerToolchain.emxxPrefixArgs,
    '-std=c++20', '-O3', '-DNDEBUG', '-fexceptions', ...prefixMaps,
    '-I', headerDir.replaceAll('\\', '/'),
    '-c', sourcePath.replaceAll('\\', '/'),
    '-o', outputPath.replaceAll('\\', '/'),
  ];
  const result = runTestProcess(emxx, args, {
    cwd: cwd.replaceAll('\\', '/'),
    encoding: 'utf8',
    env: compilerToolchain.env,
    timeout: 30_000,
  });
  assert.equal(result.error, undefined, `Emscripten 启动失败：${result.error?.message ?? ''}`);
  assert.equal(result.status, 0, `Emscripten 编译失败：${result.stderr ?? result.stdout ?? ''}`);
}

function runCmake(args, stage) {
  const result = runTestProcess(cmakeTools.cmake, args, {
    cwd: repoRoot,
    encoding: 'utf8',
    env: toolchain.env,
    timeout: 90_000,
  });
  assert.equal(result.error, undefined, `${stage} 启动失败：${result.error?.message ?? ''}`);
  assert.equal(result.status, 0, `${stage} 失败：${result.stderr ?? result.stdout ?? ''}`);
}

function normalizePathText(value) {
  return value.replaceAll('\\', '/').toLowerCase();
}
