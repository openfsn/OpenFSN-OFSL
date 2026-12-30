// 验证生产目录嵌入的原始字节，覆盖平台编译器的字面量长度边界。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { resolveNativeRuntimeCatalog } from '../../scripts/generator/lib/native-runtime-catalog.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { captureVcvarsEnvironment } from '../../scripts/native/run-with-vcvars.mjs';
import { loadModulesRegistry } from '../../scripts/generator/load-sdk-targets.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { buildPermissionCatalog } from '../../scripts/generator/lib/permission-catalog.mjs';

const root = resolve(import.meta.dirname, '../..');
const tempRoot = resolve(process.env.OFSL_POLICY_CATALOG_TEST_TEMP_ROOT ?? join(root, 'temp/policy-catalog-embedding'));
assert.ok(tempRoot.startsWith(`${join(root, 'temp')}/`) || tempRoot.startsWith(`${join(root, 'temp')}\\`),
  '测试临时目录必须位于本仓temp内');
let toolchain;

function fixture(action) {
  mkdirSync(tempRoot, { recursive: true });
  assert.equal(lstatSync(tempRoot).isSymbolicLink(), false);
  try { writeFileSync(join(tempRoot, 'README.md'), '归属：catalog字节嵌入回归；只创建并清理本测试consumer目录。\n', { flag: 'wx' }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  const directory = mkdtempSync(join(tempRoot, 'consumer-'));
  writeFileSync(join(directory, 'README.md'), '本测试创建的独立CMake目录，只验证原始字节嵌入与Native读回。\n');
  try { action(directory); }
  finally { rmSync(directory, { recursive: true, force: true }); }
}

function tools(directory) {
  if (toolchain) return toolchain;
  const cmake = resolveCmakeTools();
  assert.ok(cmake.ninja, '需要现有Ninja工具');
  const env = process.platform === 'win32' ? captureVcvarsEnvironment({
    vcvars: resolveNativeTools().vcvars, cwd: root, temporaryDirectory: directory,
  }) : process.env;
  toolchain = { ...cmake, env };
  return toolchain;
}

function run(command, args, cwd, env) {
  const result = spawnSync(command, args, { cwd, env, shell: false, windowsHide: true,
    timeout: 60_000, maxBuffer: 8 * 1024 * 1024 });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, `${command} ${args.join(' ')}\n${result.stdout}\n${result.stderr}`);
  return result;
}

function cmakePath(path) { return path.replaceAll('\\', '/'); }

test('database验证目录只接受Native独立候选与预检后的精确单元', () => fixture((directory) => {
  const script = join(directory, 'catalog-guard.cmake');
  writeFileSync(script, `set(OFSL_MODULES "\${SELECTED_MODULES}")
include("${cmakePath(join(root, 'cmake/ofsl-policy-catalog.cmake'))}")\n`);
  const { cmake } = resolveCmakeTools();
  const env = { ...process.env, OPENFSN_OFSL_DATABASE_VALIDATION_PURPOSE: 'database-native-validation' };
  const invoke = (overrides = {}, purpose = env.OPENFSN_OFSL_DATABASE_VALIDATION_PURPOSE) => {
    const args = { OFSL_OUTPUT_MODE: 'release', OFSL_CANDIDATE_ID: 'candidate-r4', OFSL_OUTPUT_TARGET: 'windows-x64',
      OFSL_MODULE: 'database', SELECTED_MODULES: 'database', ...overrides };
    return spawnSync(cmake, [...Object.entries(args).map(([key, value]) => `-D${key}=${value}`), '-P', script],
      { cwd: root, env: { ...env, OPENFSN_OFSL_DATABASE_VALIDATION_PURPOSE: purpose }, encoding: 'utf8', windowsHide: true });
  };
  for (const selection of ['database', '']) assert.equal(invoke({ SELECTED_MODULES: selection }).status, 0);
  for (const bad of [
    { SELECTED_MODULES: 'database;filesystem' }, { SELECTED_MODULES: 'filesystem' },
    { OFSL_MODULE: 'filesystem' }, { OFSL_OUTPUT_MODE: 'development' }, { OFSL_CANDIDATE_ID: '' },
    { OFSL_OUTPUT_TARGET: 'web' }, { OFSL_DATABASE_CATALOG_PURPOSE: '' },
  ]) assert.notEqual(invoke(bad).status, 0, JSON.stringify(bad));
  assert.notEqual(invoke({}, 'unexpected').status, 0);
  assert.equal(invoke({ OFSL_DATABASE_CATALOG_PURPOSE: '' }, '').status, 0);
  assert.notEqual(invoke({ OFSL_DATABASE_CATALOG_PURPOSE: 'database-native-validation' }, '').status, 0);
}));

function project(directory, entries, extra = '', tail = '', trace = false) {
  writeFileSync(join(directory, 'probe.cpp'), `#include <cstdio>
#include <cstring>
#if defined(_WIN32)
#include <fcntl.h>
#include <io.h>
#endif
#include OFSN_COMPILED_POLICY_CATALOG_INCLUDE
static_assert(sizeof(kOfsnCompiledPolicyCatalog) == EXPECTED_BYTES + 1);
static_assert(kOfsnCompiledPolicyCatalog[EXPECTED_BYTES] == 0);
int main() {
#if defined(_WIN32)
  if (_setmode(_fileno(stdout), _O_BINARY) == -1) return 2;
#endif
  if (std::strlen(kOfsnCompiledPolicyCatalog) != EXPECTED_CSTRING_BYTES) return 3;
  return std::fwrite(kOfsnCompiledPolicyCatalog, 1, EXPECTED_BYTES, stdout) == EXPECTED_BYTES ? 0 : 4;
}
`);
  writeFileSync(join(directory, 'CMakeLists.txt'), `cmake_minimum_required(VERSION 3.24)
project(PolicyCatalogEmbedding LANGUAGES CXX)
set(CMAKE_CXX_STANDARD 20)
include("${cmakePath(join(root, 'cmake/ofsl-policy-catalog.cmake'))}")
${extra}
${entries.map(({ name, bytes, attachment }) => `add_executable(${name} probe.cpp)
if(MSVC)
  target_compile_options(${name} PRIVATE /utf-8 /W4 /WX)
else()
  target_compile_options(${name} PRIVATE -Wall -Wextra -Werror)
endif()
target_compile_definitions(${name} PRIVATE EXPECTED_BYTES=${bytes.length} EXPECTED_CSTRING_BYTES=${bytes.indexOf(0) < 0 ? bytes.length : bytes.indexOf(0)})
${attachment}`).join('\n')}
${tail}
`);
  const active = tools(directory);
  const binary = join(directory, 'build');
  const configured = run(active.cmake, ['-S', directory, '-B', binary, '-G', 'Ninja',
    `-DCMAKE_MAKE_PROGRAM=${active.ninja}`,
    ...(trace ? ['--trace-expand', `--trace-source=${cmakePath(join(root, 'cmake/ofsl-policy-catalog.cmake'))}`] : [])], root, active.env);
  const started = performance.now();
  run(active.cmake, ['--build', binary, '--parallel', '2'], root, active.env);
  const compileMs = Math.round(performance.now() - started);
  for (const entry of entries) {
    const executable = join(binary, `${entry.name}${process.platform === 'win32' ? '.exe' : ''}`);
    const actual = run(executable, [], root, active.env).stdout;
    assert.deepEqual(actual, entry.bytes, `${entry.name}必须逐字节读回原输入，不得改变编码、转义、换行或NUL`);
    const header = readFileSync(join(binary, `${entry.name}_policy_catalog.inc`));
    const longestLine = Math.max(...header.toString('utf8').split('\n').map((line) => line.length));
    assert.ok(longestLine <= 1024, '生成头文件必须保持有界源码行，避免把字面量限制转成编译器行长限制');
    console.log(JSON.stringify({ name: entry.name, catalogBytes: actual.length, headerBytes: header.length,
      longestLine, compileMs }));
  }
  return configured;
}

test('正式目录通过原CMake attach入口编译并精确读回', () => fixture((directory) => {
  const suppliedRoot = process.env.OFSL_POLICY_CATALOG_TEST_GENERATED_ROOT;
  const generatedRoot = suppliedRoot ? resolve(suppliedRoot) : join(directory, 'generated');
  const units = suppliedRoot ? ['crypto'] : ['crypto', 'filesystem'];
  const mode = suppliedRoot ? 'module' : 'runtime';
  const catalog = resolveNativeRuntimeCatalog({ generatedRoot, units, allowRuntimeAggregate: mode === 'runtime' });
  const bytes = readFileSync(catalog);
  assert.ok(bytes.length > 16_380, '正式目录必须覆盖MSVC单字面量失败长度');
  project(directory, [{ name: 'catalog_probe', bytes,
    attachment: `ofsl_attach_policy_catalog(catalog_probe ${mode} ${units.join(' ')})` }],
  `set(OFSL_ROOT "${cmakePath(root)}")
set(OFSL_GENERATED_OUTPUT_ROOT "${cmakePath(generatedRoot)}")`);
}));

test('同图真实 module owner 在目录末一次解析，Native 静态闭包即时读取 runtime 属性', () => fixture((directory) => {
  const generatedRoot = join(directory, 'generated');
  const registry = loadModulesRegistry({ rootDir: root });
  const entries = ['crypto', 'filesystem'].map((unit) => {
    const descriptor = registry.modules[unit];
    const failures = [];
    const context = buildEmitContext({ idl: JSON.parse(readFileSync(resolve(root, descriptor.idl), 'utf8')),
      requestedModuleName: unit, sdkSurface: descriptor.sdkSurface, coreBinding: descriptor.coreBinding, sdkTargetIds: [] }, failures);
    assert.deepEqual(failures, []);
    const bytes = Buffer.from(`${JSON.stringify(buildPermissionCatalog([context]))}\n`);
    const path = join(generatedRoot, 'metadata/permission-catalog', `${unit}.json`);
    mkdirSync(resolve(path, '..'), { recursive: true });
    writeFileSync(path, bytes);
    return { name: `${unit}_owner`, bytes, attachment: `ofsl_attach_policy_catalog(${unit}_owner module ${unit})
get_target_property(_path ${unit}_owner OFSL_POLICY_CATALOG_PATH)
if(_path)
  message(FATAL_ERROR "module目录必须延迟到当前目录末解析")
endif()
get_target_property(_definitions ${unit}_owner COMPILE_DEFINITIONS)
if(NOT "OFSN_POLICY_CATALOG_SEPARATE=1" IN_LIST _definitions)
  message(FATAL_ERROR "Runtime对象比较依赖的基础宏必须立即设置")
endif()` };
  });
  writeFileSync(join(directory, 'empty.cpp'), 'int empty_archive_member() { return 0; }\n');
  const configured = project(directory, entries, `set(OFSL_ROOT "${cmakePath(root)}")
set(OFSL_GENERATED_OUTPUT_ROOT "${cmakePath(generatedRoot)}")
set(OFSL_NATIVE_OUTPUT_ROOT "\${CMAKE_CURRENT_BINARY_DIR}/native")
include("${cmakePath(join(root, 'cmake/ofsl-native-plan.cmake'))}")
add_library(ofsl_runtime STATIC empty.cpp)
ofsl_attach_policy_catalog(ofsl_runtime runtime filesystem crypto)
add_library(filesystem_static STATIC empty.cpp)
target_link_libraries(filesystem_static PUBLIC ofsl_runtime)
ofsl_export_native_static_link_closure(filesystem filesystem_static filesystem)`, '', true);
  const closure = JSON.parse(readFileSync(join(directory, 'build/native/filesystem/ofsl_filesystem_static.link.json'), 'utf8'));
  assert.deepEqual(closure.physicalRuntime, { target: 'ofsl_runtime', units: ['crypto', 'filesystem'],
    policyCatalog: 'metadata/permission-catalog/native-runtime.json' });
  const invocations = configured.stderr.toString('utf8').split('\n').filter((line) => line.includes('execute_process(COMMAND')
    && line.includes('native-runtime-catalog.mjs'));
  assert.equal(invocations.length, 2, 'runtime 同步一次，其余真实 module owner 共享一次批量进程');
  assert.equal(invocations.filter((line) => line.includes('--batch')).length, 1);
}));

test('CMake 批次对账拒绝缺项、错 owner、模式、集合和路径，不回退目录', () => fixture((directory) => {
  const script = join(directory, 'scripts/generator/lib/native-runtime-catalog.mjs');
  mkdirSync(resolve(script, '..'), { recursive: true });
  writeFileSync(join(directory, 'empty.cpp'), 'int empty_archive_member() { return 0; }\n');
  writeFileSync(join(directory, 'CMakeLists.txt'), `cmake_minimum_required(VERSION 3.24)
project(BatchReconciliation LANGUAGES NONE)
set(OFSL_ROOT "${cmakePath(directory)}")
set(OFSL_GENERATED_OUTPUT_ROOT "${cmakePath(join(directory, 'generated'))}")
include("${cmakePath(join(root, 'cmake/ofsl-policy-catalog.cmake'))}")
add_library(crypto_owner STATIC empty.cpp)
ofsl_attach_policy_catalog(crypto_owner module crypto)
`);
  const expected = { id: 'crypto_owner', mode: 'module', units: ['crypto'], path: '-unsupported' };
  const cases = [[], [{ ...expected, id: 'other_owner' }], [{ ...expected, mode: 'runtime' }],
    [{ ...expected, units: ['filesystem'] }], [{ ...expected, path: null }]];
  for (const [index, response] of cases.entries()) {
    writeFileSync(script, `process.stdout.write(${JSON.stringify(JSON.stringify(response))});\n`);
    const result = spawnSync(tools(directory).cmake, ['-S', directory, '-B', join(directory, `reject-${index}`),
      '-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${tools(directory).ninja}`], { cwd: root, env: tools(directory).env,
      shell: false, windowsHide: true, timeout: 30_000, encoding: 'utf8', maxBuffer: 1024 * 1024 });
    assert.equal(result.error, undefined);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /OFSL Runtime目录批次(?:结果集合不一致|请求身份不一致|路径无效)/u);
  }
}));

test('字节数组跨越MSVC字面量及连接上限并保留特殊字节', () => fixture((directory) => {
  const special = Buffer.concat([Buffer.from('中文🙂\\"\r\n)OFSLcatalog";$<CONFIG>\t\n', 'utf8'),
    Buffer.from([0, 0x01, 0x7f, 0x80, 0xff, 0])]);
  const cases = [Buffer.alloc(0), ...[16_379, 16_380, 16_381, 65_534, 65_535, 65_536, 131_073]
    .map((size) => Buffer.alloc(size, 0x61)), special];
  const entries = cases.map((bytes, index) => {
    const name = `bytes_${index}`;
    const path = join(directory, `${name}.bin`);
    writeFileSync(path, bytes);
    return { name, bytes, attachment: `set(_header "\${CMAKE_CURRENT_BINARY_DIR}/${name}_policy_catalog.inc")
ofsl_generate_policy_catalog_header("${cmakePath(path)}" "\${_header}")
target_compile_definitions(${name} PRIVATE "OFSN_COMPILED_POLICY_CATALOG_INCLUDE=\\"\${_header}\\"")` };
  });
  project(directory, entries);
}));
