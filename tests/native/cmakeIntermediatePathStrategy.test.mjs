import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  existsSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runWithVcvars } from '../../scripts/native/run-with-vcvars.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const helperPath = resolve(repoRoot, 'cmake', 'ofsl-build-paths.cmake');
const toolchain = resolveRegressionToolchain();

test('Windows 长构建路径使用 CMake SHORT 且跨源码根归档字节一致', {
  skip: toolchain.skipReason,
}, async (t) => {
  const fixtureRoot = mkRepoTempDir(repoRoot, ['native'], 'cmake-intermediate-paths');
  t.after(() => cleanupRepoTempDir(repoRoot, fixtureRoot));
  writeFileSync(join(fixtureRoot, 'README.md'), '本目录由 focused CMake 路径回归临时创建，测试结束后删除。\n', 'utf8');

  const versionResult = runCmake(fixtureRoot, ['--version']);
  const version = `${versionResult.stdout ?? ''}\n${versionResult.stderr ?? ''}`
    .match(/cmake version (\d+)\.(\d+)(?:\.(\d+))?/iu);
  assert.ok(version, 'CMake 必须返回可解析版本');
  if (Number(version[1]) < 4 || (Number(version[1]) === 4 && Number(version[2]) < 2)) {
    t.skip(`CMake ${version[1]}.${version[2]} 早于 SHORT 策略支持版本 4.2。`);
    return;
  }

  const sourceRoots = ['source-a', 'source-b'].map((name) => resolve(fixtureRoot, name));
  for (const sourceRoot of sourceRoots) writeFixtureSource(sourceRoot);
  assert.deepEqual(
    readFileSync(join(sourceRoots[0], 'CMakeLists.txt')),
    readFileSync(join(sourceRoots[1], 'CMakeLists.txt')),
    '两份 CMake 项目必须逐字节一致',
  );

  const targetBuildRootLength = 166;
  const archiveDigests = [];
  for (const sourceRoot of sourceRoots) {
    const buildRoot = longBuildRoot(sourceRoot, targetBuildRootLength);
    assert.equal(buildRoot.length, targetBuildRootLength, '长构建根路径长度应覆盖候选构建目录');
    runCmake(sourceRoot, ['-S', sourceRoot, '-B', buildRoot]);

    const cache = readFileSync(join(buildRoot, 'CMakeCache.txt'), 'utf8');
    assert.match(cache, /^CMAKE_INTERMEDIATE_DIR_STRATEGY:STRING=SHORT$/mu);
    const ninja = readFileSync(join(buildRoot, 'build.ninja'), 'utf8');
    assert.match(ninja, /\s[-/]MT(?:\s|$)/u, '真实编译命令应使用静态 MSVC runtime');
    assert.match(ninja, /\/Brepro/u);
    assert.match(ninja, /\/experimental:deterministic/u);
    assert.match(ninja, /\/pathmap:/u);

    runCmake(sourceRoot, ['--build', buildRoot, '--verbose']);
    const objects = collectFiles(buildRoot).filter((path) => path.toLowerCase().endsWith('.obj'));
    assert.ok(objects.length > 0, 'MSVC 应生成至少一个 object');
    assert.ok(objects.every((path) => path.length < 260), 'SHORT 下每个 object 绝对路径必须低于 MAX_PATH');

    const archive = collectFiles(join(buildRoot, 'artifacts'))
      .find((path) => path.toLowerCase().endsWith('ofsl_deterministic_random_static.lib'));
    assert.ok(archive, '应生成正式静态归档');
    archiveDigests.push(createHash('sha256').update(readFileSync(archive)).digest('hex').toUpperCase());
  }
  assert.equal(archiveDigests[0], archiveDigests[1], '等价 Source 的归档 raw SHA-256 必须一致');

  const fullBuildRoot = resolve(sourceRoots[0], 'temp', 'full-override');
  runCmake(sourceRoots[0], [
    '-S', sourceRoots[0], '-B', fullBuildRoot,
    '-DCMAKE_INTERMEDIATE_DIR_STRATEGY:STRING=FULL',
  ]);
  const fullCache = readFileSync(join(fullBuildRoot, 'CMakeCache.txt'), 'utf8');
  assert.match(fullCache, /^CMAKE_INTERMEDIATE_DIR_STRATEGY:STRING=FULL$/mu,
    '显式 FULL 选项必须保留');
});

function resolveRegressionToolchain() {
  if (process.platform !== 'win32') return { skipReason: '该回归需要 Windows 宿主与 MSVC。' };
  const native = resolveNativeTools({ allowMissing: true });
  if (!native.vcvars) return { skipReason: `MSVC 不可用：${native.failures.join('；')}` };
  let cmakeTools;
  try {
    cmakeTools = resolveCmakeTools();
  } catch (error) {
    return { skipReason: `CMake 不可用：${error.message}` };
  }
  if (!cmakeTools.ninja) return { skipReason: 'Ninja 不可用。' };
  return { cmake: cmakeTools.cmake, ninja: cmakeTools.ninja, vcvars: native.vcvars };
}

function writeFixtureSource(sourceRoot) {
  mkdirSync(join(sourceRoot, 'src'), { recursive: true });
  const cmakeLists = [
    'cmake_minimum_required(VERSION 3.24)',
    'include("${OFSL_BUILD_PATHS_HELPER}")',
    'cmake_policy(SET CMP0091 NEW)',
    'set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded")',
    'project(OfslIntermediatePathFixture LANGUAGES CXX)',
    'file(TO_NATIVE_PATH "${CMAKE_SOURCE_DIR}" OFSL_SOURCE_NATIVE)',
    'add_library(ofsl_deterministic_random_static STATIC src/deterministic_random_generated_core_anchor.cpp)',
    'target_compile_options(ofsl_deterministic_random_static PRIVATE /Brepro /experimental:deterministic "/pathmap:${OFSL_SOURCE_NATIVE}=.")',
    'set_property(TARGET ofsl_deterministic_random_static PROPERTY STATIC_LIBRARY_OPTIONS /Brepro)',
    'set_target_properties(ofsl_deterministic_random_static PROPERTIES ARCHIVE_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/artifacts")',
    '',
  ].join('\n');
  writeFileSync(join(sourceRoot, 'CMakeLists.txt'), cmakeLists, 'utf8');
  writeFileSync(
    join(sourceRoot, 'src', 'deterministic_random_generated_core_anchor.cpp'),
    'extern "C" int ofsn_deterministic_random_generated_core_anchor() { return 46; }\n',
    'utf8',
  );
}

function runCmake(cwd, argumentsList) {
  const configure = !['--build', '--version'].includes(argumentsList[0]);
  const commandArguments = configure
    ? [toolchain.cmake, '-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${toolchain.ninja}`,
      `-DOFSL_BUILD_PATHS_HELPER=${helperPath}`, ...argumentsList]
    : [toolchain.cmake, ...argumentsList];
  const command = commandArguments.map(quoteCmdArgument).join(' ');
  return runWithVcvars({
    vcvars: toolchain.vcvars,
    cwd,
    commands: [command],
    label: 'CMake 长路径 focused 回归',
    timeout: 120_000,
    temporaryDirectory: resolve(cwd, 'temp', 'vcvars'),
  });
}

function longBuildRoot(sourceRoot, targetLength) {
  const prefix = resolve(sourceRoot, 'temp');
  const tailLength = targetLength - prefix.length - 1;
  assert.ok(tailLength > 0 && tailLength < 200, '测试路径尾段必须可安全创建');
  return resolve(prefix, 'p'.repeat(tailLength));
}

function collectFiles(directory) {
  const paths = [];
  if (!directory || !existsSync(directory)) return paths;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) paths.push(...collectFiles(path));
    else if (entry.isFile()) paths.push(path);
  }
  return paths;
}

function quoteCmdArgument(value) {
  return /[\s"]/u.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}
