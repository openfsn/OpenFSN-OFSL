// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-wasm
// 验证真实构建入口的参数/写入边界，不以此代替真实浏览器构建。
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
  rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { runCommandResult } from '../../framework/run-command.mjs';
import { main as buildWasm } from '../../../scripts/wasm/build-module-wasm.mjs';
import { resolveOfslOutputLayout } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { assertOwnedDirectoryTree } from '../../../scripts/fs/assert-owned-path.mjs';
import { resolveCmakeTools } from '../../../scripts/cmake/resolve-cmake-tools.mjs';

const sourceRoot = resolve(import.meta.dirname, '../../..');
const cmakeOutputLimit = 1024 * 1024;
const stopAtTools = new Error('参数验证完成，测试不启动工具');
const timing = {
  run(phase, fn) {
    if (phase === 'check' || phase === 'tools') throw stopAtTools;
    return typeof fn === 'function' ? fn() : undefined;
  },
};
function withRoot(run) {
  const root = mkdtempSync(resolve(sourceRoot, 'temp/database-opfs-guard-'));
  writeFileSync(resolve(root, 'README.md'), '# database OPFS 构建参数测试\n\n仅供此测试临时使用。\n');
  try { run(root); } finally {
    assertOwnedDirectoryTree({baseRoot: resolve(sourceRoot, 'temp'), target: root, label: 'database OPFS 参数测试目录'});
    rmSync(root, {recursive: true});
  }
}
function invoke(root, extra = []) {
  return buildWasm({args: ['--module', 'database', '--output-root', root,
    '--output-target', 'web', ...extra], environment: {}, timing});
}
function writeDirectCheck(root) {
  const script = resolve(root, 'direct-check.cmake');
  writeFileSync(script, [
    'cmake_minimum_required(VERSION 3.24)',
    'set(OFSL_DATABASE_OPFS_VALIDATION ON)',
    'set(EMSCRIPTEN ON)',
    'set(OFSL_OUTPUT_MODE development)',
    'set(OFSL_OUTPUT_TARGET web)',
    'set(OFSL_CANDIDATE_ID "")',
    'set(OFSL_MODULES database)',
    'set(_ofsl_generated_output_default "${OFSL_GENERATED_OUTPUT_ROOT}")',
    'set(OFSL_TEST_GUARD_ROOT "${OFSL_ROOT}")',
    'set(OFSL_ROOT "${OFSL_CHECK_REPO_ROOT}")',
    'include("${OFSL_CHECK_REPO_ROOT}/cmake/ofsl-native-module.cmake")',
    'set(OFSL_ROOT "${OFSL_TEST_GUARD_ROOT}")',
    'ofsl_add_wasm_module(database)',
    '',
  ].join('\n'));
  return script;
}

test('OPFS 验证只接受 database 和 development 的独立 temp 根', () => withRoot((root) => {
  assert.throws(() => buildWasm({args: ['--module', 'crypto', '--output-root', root,
    '--database-opfs-validation'], environment: {}, timing}), /仅允许单模块/);
  assert.throws(() => invoke(root, ['--mode', 'release', '--candidate-id', 'g0-test',
    '--database-opfs-validation']), /仅允许单模块/);
  assert.throws(() => invoke(root, ['--database-opfs-validation', '--database-opfs-validation']), /只能指定一次/);
  assert.equal(existsSync(resolve(root, '.ofsl-database-opfs-validation.json')), false, '非法输入不得写验证标记');
}));

test('OPFS 验证标记与普通 WASM receipt 不得混用', () => withRoot((root) => {
  const layout = resolveOfslOutputLayout({sourceRoot, outputBaseRoot: root, mode: 'development', outputTarget: 'web'});
  const wasmRoot = resolve(layout.paths.generated, 'wasm/database');
  mkdirSync(wasmRoot, {recursive: true});
  const receipt = resolve(wasmRoot, 'wasm-input-receipt.json');
  writeFileSync(receipt, '受保护的现有 receipt\n');
  assert.throws(() => invoke(root, ['--database-opfs-validation']), /存在普通 WASM receipt/);
  assert.equal(readFileSync(receipt, 'utf8'), '受保护的现有 receipt\n');
  assert.equal(existsSync(resolve(root, '.ofsl-database-opfs-validation.json')), false);
}));

test('合法验证在工具运行前标记受控槽，且不产生普通 receipt', () => withRoot((root) => {
  assert.throws(() => invoke(root, ['--database-opfs-validation']), (error) => error === stopAtTools);
  assert.equal(readFileSync(resolve(root, '.ofsl-database-opfs-validation.json'), 'utf8'),
    '{"kind":"ofsl-database-opfs-validation","version":1}\n');
  const layout = resolveOfslOutputLayout({sourceRoot, outputBaseRoot: root, mode: 'development', outputTarget: 'web'});
  assert.equal(existsSync(resolve(layout.paths.generated, 'wasm/database/wasm-input-receipt.json')), false);
}));

test('直接 CMake 拒绝真实 Junction 导致验证路径越界', {skip: process.platform !== 'win32'}, () => withRoot((root) => {
  const script = writeDirectCheck(root);
  for (const kind of ['generated', 'database', 'temp']) {
    const fixture = resolve(root, kind);
    const outside = resolve(fixture, 'outside');
    const fixtureRoot = kind === 'temp' ? resolve(fixture, 'fake-source') : sourceRoot;
    const validation = kind === 'temp' ? resolve(fixtureRoot, 'temp/validation') : resolve(fixture, 'validation');
    const generated = resolve(validation, 'gen');
    const build = resolve(validation, 'build');
    const link = kind === 'temp' ? resolve(fixtureRoot, 'temp')
      : kind === 'generated' ? generated : resolve(generated, 'wasm/database');
    mkdirSync(outside, {recursive: true});
    mkdirSync(dirname(link), {recursive: true});
    writeFileSync(resolve(outside, 'sentinel.txt'), '受保护的合成哨兵\n');
    let linked = false;
    try {
      symlinkSync(outside, link, 'junction');
      linked = true;
      mkdirSync(build, {recursive: true});
      writeFileSync(resolve(validation, '.ofsl-database-opfs-validation.json'),
        '{"kind":"ofsl-database-opfs-validation","version":1}\n');
      const before = readdirSync(outside).sort();
      const result = runCommandResult('cmake', [
        `-DOFSL_CHECK_REPO_ROOT=${sourceRoot}`, `-DOFSL_ROOT=${fixtureRoot}`,
        `-DOFSL_OUTPUT_BASE_ROOT=${validation}`, `-DOFSL_GENERATED_OUTPUT_ROOT=${generated}`,
        '-P', script,
      ], {cwd: build, timeout: 15000, windowsHide: true, maxBuffer: cmakeOutputLimit});
      assert.equal(result.error, undefined, `${kind}: ${result.error?.message ?? ''}`);
      assert.notEqual(result.status, 0, `${kind}: 直接 CMake 必须拒绝 Junction`);
      const output = `${result.stdout}\n${result.stderr}`;
      assert.match(output, kind === 'temp' ? /\[OFSL_DB_OPFS_ROOT_GUARD\]/ : /\[OFSL_DB_OPFS_PATH_GUARD\]/,
        `${kind}: 必须由隔离 guard 拒绝`);
      assert.ok(output.toLowerCase().includes(link.replaceAll('\\', '/').toLowerCase()), `${kind}: 必须指出实际 Junction`);
      assert.equal(readFileSync(resolve(outside, 'sentinel.txt'), 'utf8'), '受保护的合成哨兵\n');
      assert.deepEqual(readdirSync(outside).sort(), before, `${kind}: 不得在链接目标创建文件`);
    } finally {
      if (linked) {
        assert.equal(lstatSync(link).isSymbolicLink(), true, '只移除夹具创建的 Junction');
        assert.equal(realpathSync.native(link).toLowerCase(), realpathSync.native(outside).toLowerCase(),
          '移除前必须核对 Junction 目标');
        unlinkSync(link);
      }
    }
  }
}));

test('直接 CMake 拒绝多配置和覆盖单配置验证输出目录', () => withRoot((root) => {
  const script = writeDirectCheck(root);
  const validation = resolve(root, 'validation');
  const generated = resolve(validation, 'gen');
  const build = resolve(validation, 'build');
  const outside = resolve(root, 'outside');
  mkdirSync(generated, {recursive: true});
  mkdirSync(build, {recursive: true});
  mkdirSync(outside, {recursive: true});
  writeFileSync(resolve(validation, '.ofsl-database-opfs-validation.json'),
    '{"kind":"ofsl-database-opfs-validation","version":1}\n');
  writeFileSync(resolve(outside, 'sentinel.txt'), '受保护的合成哨兵\n');
  for (const [configuration, configArg, override, expected] of [
    ['Release', '-DCMAKE_BUILD_TYPE=Release', 'RUNTIME_OUTPUT_DIRECTORY_RELEASE', /\[OFSL_DB_OPFS_CONFIG_OVERRIDE\]/],
    ['CustomSingle', '-DCMAKE_BUILD_TYPE=CustomSingle', 'RUNTIME_OUTPUT_DIRECTORY_CUSTOMSINGLE', /\[OFSL_DB_OPFS_CONFIG_OVERRIDE\]/],
    ['Archive', '-DCMAKE_BUILD_TYPE=Release', 'ARCHIVE_OUTPUT_DIRECTORY_RELEASE', /\[OFSL_DB_OPFS_CONFIG_OVERRIDE\]/],
    ['Library', '-DCMAKE_BUILD_TYPE=Release', 'LIBRARY_OUTPUT_DIRECTORY', /\[OFSL_DB_OPFS_CONFIG_OVERRIDE\]/],
    ['CustomMulti', '-DCMAKE_CONFIGURATION_TYPES=Debug;CustomMulti', 'RUNTIME_OUTPUT_DIRECTORY_CUSTOMMULTI', /\[OFSL_DB_OPFS_MULTICONFIG\]/],
    ['OffDirect', '-DCMAKE_CONFIGURATION_TYPES=OFF', 'RUNTIME_OUTPUT_DIRECTORY_OFF', /\[OFSL_DB_OPFS_MULTICONFIG\]/],
  ]) {
    const result = runCommandResult('cmake', [
      `-DOFSL_CHECK_REPO_ROOT=${sourceRoot}`, `-DOFSL_ROOT=${sourceRoot}`,
      `-DOFSL_OUTPUT_BASE_ROOT=${validation}`, `-DOFSL_GENERATED_OUTPUT_ROOT=${generated}`,
      configArg, `-DCMAKE_${override}=${outside}`,
      '-P', script,
    ], {cwd: build, timeout: 15000, windowsHide: true, maxBuffer: cmakeOutputLimit});
    assert.equal(result.error, undefined, result.error?.message ?? '');
    assert.notEqual(result.status, 0, `${configuration}: 必须拒绝覆盖`);
    assert.match(`${result.stdout}\n${result.stderr}`, expected);
    if (configuration !== 'CustomMulti' && configuration !== 'OffDirect') {
      assert.ok(`${result.stdout}\n${result.stderr}`.includes(`CMAKE_${override}`), `${configuration}: 必须指出被拒变量`);
    }
    assert.equal(readFileSync(resolve(outside, 'sentinel.txt'), 'utf8'), '受保护的合成哨兵\n');
    assert.deepEqual(readdirSync(outside), ['sentinel.txt']);
  }
}));

test('真实 Ninja 多配置生成器拒绝名为 OFF 的配置', () => withRoot((root) => {
  const {cmake, ninja} = resolveCmakeTools({absolutePaths: true, allowRelativeOverrides: true});
  assert.ok(ninja, '真实多配置负例需要现有 Ninja');
  const validation = resolve(root, 'validation');
  const generated = resolve(validation, 'gen');
  const build = resolve(validation, 'build');
  const project = resolve(root, 'project');
  const outside = resolve(root, 'outside');
  for (const directory of [generated, build, project, outside]) mkdirSync(directory, {recursive: true});
  writeFileSync(resolve(validation, '.ofsl-database-opfs-validation.json'),
    '{"kind":"ofsl-database-opfs-validation","version":1}\n');
  writeFileSync(resolve(outside, 'sentinel.txt'), '受保护的合成哨兵\n');
  writeFileSync(resolve(project, 'CMakeLists.txt'), [
    'cmake_minimum_required(VERSION 3.24)',
    'project(ofsl_opfs_multi_guard NONE)',
    'get_property(OFSL_TEST_MULTI GLOBAL PROPERTY GENERATOR_IS_MULTI_CONFIG)',
    'if(NOT OFSL_TEST_MULTI OR NOT "${CMAKE_CONFIGURATION_TYPES}" STREQUAL "OFF")',
    '  message(FATAL_ERROR "[OFSL_DB_OPFS_TEST_PRECONDITION] ${CMAKE_CONFIGURATION_TYPES}")',
    'endif()',
    'set(OFSL_DATABASE_OPFS_VALIDATION ON)',
    'set(EMSCRIPTEN ON)',
    'set(OFSL_OUTPUT_MODE development)',
    'set(OFSL_OUTPUT_TARGET web)',
    'set(OFSL_CANDIDATE_ID "")',
    'set(OFSL_MODULES database)',
    'set(OFSL_ROOT "${OFSL_CHECK_REPO_ROOT}")',
    'set(_ofsl_generated_output_default "${OFSL_GENERATED_OUTPUT_ROOT}")',
    'include("${OFSL_ROOT}/cmake/ofsl-native-module.cmake")',
    'ofsl_add_wasm_module(database)',
    '',
  ].join('\n'));
  const result = runCommandResult(cmake, [
    '-S', project, '-B', build, '-G', 'Ninja Multi-Config', `-DCMAKE_MAKE_PROGRAM=${ninja}`,
    '-DCMAKE_CONFIGURATION_TYPES=OFF', `-DOFSL_CHECK_REPO_ROOT=${sourceRoot}`,
    `-DOFSL_OUTPUT_BASE_ROOT=${validation}`, `-DOFSL_GENERATED_OUTPUT_ROOT=${generated}`,
  ], {timeout: 15000, windowsHide: true, maxBuffer: cmakeOutputLimit});
  assert.equal(result.error, undefined, result.error?.message ?? '');
  assert.notEqual(result.status, 0, '真实多配置生成器必须被拒绝');
  assert.match(`${result.stdout}\n${result.stderr}`, /\[OFSL_DB_OPFS_MULTICONFIG\]/, '必须由验证模式的生成器 guard 拒绝');
  assert.equal(readFileSync(resolve(outside, 'sentinel.txt'), 'utf8'), '受保护的合成哨兵\n');
  assert.deepEqual(readdirSync(outside), ['sentinel.txt']);
}));
