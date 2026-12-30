import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { stableValue } from '../../scripts/lib/ofsl-package-plan.mjs';
import { createModuleSetBuildPlan } from '../../scripts/cmake/module-set-build-plan.mjs';
import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { readCurrentBuildCaches, resolveCurrentBuildBinding } from '../../scripts/cmake/current-build-cache.mjs';
import { resolveModuleProfile, resolveModuleSdkDependencyUnits } from '../../scripts/generator/load-sdk-targets.mjs';
import { resolveOfslNativeOutputRoots, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runWithVcvars } from '../../scripts/native/run-with-vcvars.mjs';
import { readNativeCompileInputs } from '../../scripts/native/native-compile-inputs.mjs';

const root = resolve(import.meta.dirname, '../..');
const impact = await import('../../scripts/ci/ofsl-ci-impact.mjs').catch(() => ({}));
const evidenceApi = await import('../../scripts/ci/ofsl-ci-evidence.mjs').catch(() => ({}));

function facts() {
  return {
    units: {
      logger: { inputs: ['cpp/core/logger/logger.cpp'], dependencies: ['binary'] },
      binary: { inputs: ['cpp/core/binary/binary.cpp'], dependencies: [] },
      crypto: { inputs: ['cpp/core/crypto/crypto.cpp'], dependencies: ['binary'] },
      memory: { inputs: ['cpp/core/memory/memory.cpp'], dependencies: [] },
      filesystem: { inputs: ['cpp/core/filesystem/filesystem.cpp'], dependencies: [] },
      math: { inputs: ['ofsl/dsl/modules/math/math.ofsl.ts'], dependencies: [] },
    },
    packages: { 'composition:ofstd': { units: ['binary', 'memory', 'math'], dependencies: {} } },
    stages: [
      { name: 'logger', units: ['logger'], inputs: [], complete: true },
      { name: 'crypto', units: ['crypto'], inputs: [], complete: true },
      { name: 'ofstd', units: ['binary', 'memory', 'math'], inputs: [], complete: true },
      { name: 'filesystem', units: ['filesystem'], inputs: [], complete: true },
      { name: 'fixture-a', units: [], inputs: ['tests/fixtures/a.json'], complete: true },
      { name: 'fixture-b', units: [], inputs: ['tests/fixtures/b.json'], complete: true },
    ],
    globalInputs: ['scripts/ci/ofsl-ci.mjs'],
    unknownInputs: ['cpp/core/missing.hpp'],
  };
}

test('CI 从当前目标版本的真实 Ninja 缓存读取 include，其他布局无法证明时保持保守', () => {
  const parent = resolve(root, 'temp');
  const source = mkdtempSync(resolve(parent, 'ci-current-cache-'));
  writeFileSync(resolve(source, 'README.md'), '本测试独占的真实 Ninja include 夹具，结束后清理。\n');
  try {
    mkdirSync(resolve(source, 'ofsl/registry'), { recursive: true });
    mkdirSync(resolve(source, 'cpp/core/logger'), { recursive: true });
    for (const file of ['openfsn.package.json', 'ofsl/registry/modules.json']) {
      writeFileSync(resolve(source, file), readFileSync(resolve(root, file)));
    }
    writeFileSync(resolve(source, 'package.json'), '{"scripts":{}}\n');
    writeFileSync(resolve(source, 'CMakeLists.txt'), 'cmake_minimum_required(VERSION 3.20)\nproject(Probe LANGUAGES C CXX)\nadd_library(probe STATIC cpp/core/logger/logger.cpp)\n');
    writeFileSync(resolve(source, 'cpp/core/logger/logger.cpp'), '#include "logger.hpp"\nint probe() { return value; }\n');
    writeFileSync(resolve(source, 'cpp/core/logger/logger.hpp'), 'constexpr int value = 3;\n');
    const layout = resolveOfslOutputLayout({ sourceRoot: source });
    const binding = resolveCurrentBuildBinding({ layout, lane: 'native' });
    assert.equal(binding.generator, 'Ninja', '真实 include 夹具需要 Ninja');
    const modules = ['logger'];
    const plan = createModuleSetBuildPlan({ root: source, lane: 'native', modules,
      sdkSurfaces: [resolveModuleProfile('logger').sdkSurface], sdkDependencyModules: resolveModuleSdkDependencyUnits(modules),
      outputLayout: layout, ...binding, toolchainIdentity: binding.toolchainIdentity });
    const nativeRoot = resolveOfslNativeOutputRoots(layout, { configurationKey: binding.configurationKey }).build;
    const tools = resolveCmakeTools({ absolutePaths: true, allowRelativeOverrides: true });
    const args = ['-S', source, '-B', plan.buildDir, '-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${tools.ninja}`,
      '-DOFSL_MODULE=logger', `-DOFSL_SDK_SURFACE=${resolveModuleProfile('logger').sdkSurface}`, '-DOFSL_TARGET_WASM=OFF',
      `-DOFSL_GENERATED_OUTPUT_ROOT=${layout.paths.generated}`, `-DOFSL_NATIVE_OUTPUT_ROOT=${nativeRoot}`,
      `-DOFSL_OUTPUT_BASE_ROOT=${layout.paths.outputBaseRoot}`, `-DOFSL_OUTPUT_MODE=${layout.paths.mode}`,
      `-DOFSL_CANDIDATE_ID=${layout.paths.candidateId ?? ''}`, `-DOFSL_OUTPUT_TARGET=${layout.paths.outputTarget}`];
    if (binding.configuration) args.push('-DCMAKE_BUILD_TYPE=Release',
      `-DOFSL_NATIVE_CONFIGURATION_KEY=${binding.configuration.key}`, `-DCMAKE_C_COMPILER=${binding.toolchain.compiler}`,
      `-DCMAKE_CXX_COMPILER=${binding.toolchain.compiler}`, `-DCMAKE_LINKER=${binding.toolchain.linker}`,
      `-DCMAKE_MSVC_RUNTIME_LIBRARY=${binding.configuration.runtimeLibrary}`);
    else args.push('-DCMAKE_BUILD_TYPE=Release');
    if (process.platform === 'win32') {
      const result = runWithVcvars({ cwd: source, vcvars: resolveNativeTools().vcvars,
        commands: [`"${tools.cmake}" ${args.map((arg) => `"${arg}"`).join(' ')}`, `"${tools.cmake}" --build "${plan.buildDir}"`],
        label: 'CI 当前身份 include 夹具', timeout: 60_000 });
      assert.equal(result.status, 0, result.stderr);
    } else for (const command of [args, ['--build', plan.buildDir]]) {
      const result = spawnSync(tools.cmake, command, { cwd: source, encoding: 'utf8', timeout: 60_000 });
      assert.equal(result.status, 0, result.stderr);
    }
    const nativeFacts = { units: { logger: { sourceOwners: [{ source: 'cpp/core/logger/logger.cpp' }], sharedCore: [], dependencies: [] } } };
    const collect = (selectedLayout) => impact.collectCiImpactFacts({ sourceRoot: source, stages: [], nativeFacts,
      packagePlan: { valid: true, packages: {} }, layout: selectedLayout });
    assert.equal(readFileSync(resolve(plan.buildDir, 'CMakeCache.txt'), 'utf8').match(/^CMAKE_MAKE_PROGRAM:[^=]*=(.*)$/mu)?.[1]?.trim().replaceAll('\\', '/').toLowerCase(),
      tools.ninja.replaceAll('\\', '/').toLowerCase(), 'producer 的 CMake 缓存须绑定可信 Ninja 绝对路径');
    const discovered = readCurrentBuildCaches({ layout, lane: 'native', binding });
    assert.deepEqual(discovered.map(({ buildDir }) => buildDir), [plan.buildDir]);
    const cachePath = resolve(plan.buildDir, 'CMakeCache.txt');
    const releaseCache = readFileSync(cachePath, 'utf8');
    if (!binding.configuration) {
      assert.equal(releaseCache.match(/^CMAKE_BUILD_TYPE:STRING=(.*)$/mu)?.[1]?.trim(), 'Release');
      for (const buildType of ['', 'Debug']) {
        const staleCache = releaseCache.replace(/^CMAKE_BUILD_TYPE:STRING=.*$/mu, `CMAKE_BUILD_TYPE:STRING=${buildType}`);
        assert.notEqual(staleCache, releaseCache, 'fixture 必须包含 CMake build type');
        writeFileSync(cachePath, staleCache);
        assert.deepEqual(readCurrentBuildCaches({ layout, lane: 'native', binding }), [],
          `POSIX ${buildType || '空值'} cache 不得作为当前 Release 构建复用`);
        const staleFacts = collect(layout);
        const staleLane = staleFacts.units.logger.includeLanes.find(({ lane }) => lane === 'native');
        assert.equal(staleLane.complete, false);
        assert.equal(impact.selectCiImpact({ facts: staleFacts,
          modifiedPaths: ['cpp/core/logger/logger.hpp'] }).conservative, true);
      }
      writeFileSync(cachePath, releaseCache);
    }
    const windowsLayout = resolveOfslOutputLayout({ sourceRoot: source, outputTarget: 'windows-x64' });
    const compilerPath = (name) => releaseCache.match(new RegExp(`^${name}:[^=]*=(.*)$`, 'mu'))?.[1]?.trim();
    const windowsCompilers = ['CMAKE_C_COMPILER', 'CMAKE_CXX_COMPILER'].map((name) => ({
      path: compilerPath(name), version: 'fixture',
    }));
    assert.ok(windowsCompilers.every(({ path }) => path), '真实编译器路径用于构造多配置reader夹具');
    const windowsToolchainIdentity = { cmake: tools.cmake, ninja: null, generator: 'Visual Studio 17 2022',
      compilers: windowsCompilers, environment: {} };
    const windowsBinding = resolveCurrentBuildBinding({ layout: windowsLayout, lane: 'native', platform: 'win32',
      resolveTools: () => ({ vcvars: null }), resolveToolchain: () => null,
      resolveCmake: () => ({ cmake: tools.cmake, ninja: null }),
      resolvePosixIdentity: () => windowsToolchainIdentity });
    assert.equal(windowsBinding.generator, 'Visual Studio 17 2022');
    assert.equal(windowsBinding.configuration, null);
    const windowsModules = ['logger'];
    const windowsSurface = resolveModuleProfile('logger').sdkSurface;
    const windowsDependencies = resolveModuleSdkDependencyUnits(windowsModules);
    const windowsPlan = createModuleSetBuildPlan({ root: source, lane: 'native', modules: windowsModules,
      sdkSurfaces: [windowsSurface], sdkDependencyModules: windowsDependencies,
      outputLayout: windowsLayout, ...windowsBinding, toolchainIdentity: windowsBinding.toolchainIdentity });
    const windowsNativeRoot = resolveOfslNativeOutputRoots(windowsLayout, { configurationKey: null }).build;
    mkdirSync(windowsPlan.buildDir, { recursive: true });
    const windowsCache = [
      `CMAKE_HOME_DIRECTORY:INTERNAL=${source}`,
      `CMAKE_GENERATOR:INTERNAL=${windowsBinding.generator}`,
      'CMAKE_BUILD_TYPE:STRING=',
      `CMAKE_C_COMPILER:FILEPATH=${windowsCompilers[0].path}`,
      `CMAKE_CXX_COMPILER:FILEPATH=${windowsCompilers[1].path}`,
      `OFSL_MODULE:STRING=${windowsModules[0]}`,
      `OFSL_OUTPUT_BASE_ROOT:UNINITIALIZED=${windowsLayout.paths.outputBaseRoot}`,
      `OFSL_GENERATED_OUTPUT_ROOT:UNINITIALIZED=${windowsLayout.paths.generated}`,
      `OFSL_NATIVE_OUTPUT_ROOT:UNINITIALIZED=${windowsNativeRoot}`,
      `OFSL_OUTPUT_MODE:UNINITIALIZED=${windowsLayout.paths.mode}`,
      `OFSL_CANDIDATE_ID:STRING=${windowsLayout.paths.candidateId ?? ''}`,
      `OFSL_OUTPUT_TARGET:STRING=${windowsLayout.paths.outputTarget}`,
      'OFSL_TARGET_WASM:BOOL=OFF',
      `OFSL_SDK_SURFACE:STRING=${windowsSurface}`,
      `OFSL_SDK_DEPENDENCY_MODULES:STRING=${windowsDependencies.join(';')}`,
    ].join('\n') + '\n';
    writeFileSync(resolve(windowsPlan.buildDir, 'CMakeCache.txt'), windowsCache);
    const windowsDiscovered = readCurrentBuildCaches({ layout: windowsLayout, lane: 'native', binding: windowsBinding });
    assert.deepEqual(windowsDiscovered.map(({ buildDir }) => buildDir), [windowsPlan.buildDir],
      '无单配置 build type 的 Windows VS generator 仍沿原多配置binding验证');
    const compile = readNativeCompileInputs({ sourceRoot: source, buildDir: plan.buildDir, ninja: tools.ninja });
    assert.equal(compile.complete, true, compile.reasons.join('\n'));
    assert.ok(compile.inputs.includes(resolve(source, 'cpp/core/logger/logger.hpp')));
    const current = collect(layout);
    assert.ok(current.units.logger.inputs.includes('cpp/core/logger/logger.hpp'), '读取实际编译出的 include');
    assert.equal(current.units.logger.includeLanes.find(({ lane }) => lane === 'native').complete, true);
    const other = resolveOfslOutputLayout({ sourceRoot: source, mode: 'release', candidateId: 'other', outputTarget: layout.paths.outputTarget });
    const absent = collect(other);
    assert.equal(absent.units.logger.inputs.includes('cpp/core/logger/logger.hpp'), false);
    assert.equal(absent.units.logger.includeLanes.find(({ lane }) => lane === 'native').complete, false);
    assert.equal(impact.selectCiImpact({ facts: absent, modifiedPaths: ['cpp/core/logger/logger.hpp'] }).conservative, true);
  } finally { assert.ok(source.startsWith(`${parent}\\`) || source.startsWith(`${parent}/`)); rmSync(source, { recursive: true }); }
});

test('Core-only、真实共享源及单 DSL 的反向依赖闭包不依赖目录猜测', () => {
  assert.equal(typeof impact.selectCiImpact, 'function', '缺少原 CI 影响计算接口');
  const select = (paths) => impact.selectCiImpact({ facts: facts(), modifiedPaths: paths });
  assert.deepEqual(select(['cpp/core/logger/logger.cpp']).units, ['logger']);
  assert.deepEqual(select(['cpp/core/binary/binary.cpp']).units, ['binary', 'crypto', 'logger']);
  assert.deepEqual(select(['cpp/core/memory/memory.cpp']).units, ['memory']);
  assert.deepEqual(select(['ofsl/dsl/modules/math/math.ofsl.ts']).units, ['math']);
  assert.deepEqual(select(['cpp/core/logger/logger.cpp']).stages, ['logger']);
});

test('fixture只使实际消费stage失效；未知owner、include和runner扩大', () => {
  assert.equal(typeof impact.selectCiImpact, 'function');
  const select = (paths) => impact.selectCiImpact({ facts: facts(), modifiedPaths: paths });
  assert.deepEqual(select(['tests/fixtures/a.json']).stages, ['fixture-a']);
  for (const path of ['new-owner.cpp', 'cpp/core/missing.hpp', 'scripts/ci/ofsl-ci.mjs']) {
    assert.equal(select([path]).conservative, true);
    assert.equal(select([path]).stages.length, facts().stages.length);
  }
  const incomplete = facts();
  incomplete.stages[1].complete = false;
  assert.deepEqual(impact.selectCiImpact({ facts: incomplete, modifiedPaths: ['tests/fixtures/a.json'] }).stages, ['fixture-a']);
  assert.deepEqual(impact.selectCiImpact({ facts: incomplete, modifiedPaths: ['tests/fixtures/a.json'] }).unprovenStages, ['crypto']);
  incomplete.includeGraphComplete = false;
  incomplete.units.logger.inputs.push('cpp/core/logger/logger.hpp');
  assert.equal(impact.selectCiImpact({ facts: incomplete, modifiedPaths: ['cpp/core/logger/logger.hpp'] }).conservative, true);
  incomplete.packagePlanComplete = false;
  assert.equal(impact.selectCiImpact({ facts: incomplete, modifiedPaths: ['cpp/core/logger/logger.cpp'] }).conservative, true);
});

test('已知Core源的owner缺口只扩大到缺失unit，header只扩大到未证include的unit', () => {
  const input = facts();
  input.sourceFactsComplete = false;
  input.incompleteSourceUnits = ['memory'];
  assert.deepEqual(impact.selectCiImpact({ facts: input, modifiedPaths: ['cpp/core/logger/logger.cpp'] }).units,
    ['logger', 'memory']);
  input.sourceFactsComplete = true;
  input.includeGraphComplete = false;
  for (const [id, unit] of Object.entries(input.units)) unit.includesComplete = id !== 'memory';
  input.units.logger.inputs.push('cpp/core/logger/logger.hpp');
  assert.deepEqual(impact.selectCiImpact({ facts: input, modifiedPaths: ['cpp/core/logger/logger.hpp'] }).units,
    ['logger', 'memory']);
});

test('生产依赖采集沿既有npm script/import和实际fixture文件引用', () => {
  const tempRoot = resolve(root, 'temp/p42-resume-incremental-20261017');
  mkdirSync(tempRoot, { recursive: true });
  const dir = mkdtempSync(resolve(tempRoot, 'ci-impact-inputs-'));
  writeFileSync(resolve(dir, 'README.md'), '本测试独占，验证原CI依赖发现，结束后清理。\n');
  try {
    mkdirSync(resolve(dir, 'tests/fixtures'), { recursive: true });
    writeFileSync(resolve(dir, 'package.json'), JSON.stringify({ scripts: { a: 'node tests/a.mjs', b: 'node tests/b.mjs' } }));
    writeFileSync(resolve(dir, 'tests/a.mjs'), 'import "./helper.mjs";\n');
    writeFileSync(resolve(dir, 'tests/helper.mjs'), 'export const path = "./fixtures/a.json";\n');
    writeFileSync(resolve(dir, 'tests/b.mjs'), 'export const path = "./fixtures/b.json";\n');
    for (const name of ['a', 'b']) writeFileSync(resolve(dir, `tests/fixtures/${name}.json`), '{}\n');
    const stageFacts = impact.collectStageInputs({ sourceRoot: dir, stages: ['a', 'b'] });
    assert.ok(stageFacts[0].inputs.includes('tests/helper.mjs'));
    assert.ok(stageFacts[0].inputs.includes('tests/fixtures/a.json'));
    assert.equal(stageFacts[1].inputs.includes('tests/fixtures/a.json'), false);
    assert.deepEqual(impact.selectCiImpact({ facts: { units: {}, stages: stageFacts },
      modifiedPaths: ['tests/fixtures/a.json'] }).stages, ['a']);
  } finally {
    assert.ok(resolve(dir).startsWith(`${resolve(tempRoot)}\\`) || resolve(dir).startsWith(`${resolve(tempRoot)}/`));
    rmSync(dir, { recursive: true });
  }
});

test('原runCiProfile实跑捕获超过pipe上限的raw，并保留失败停止与timeout', async () => {
  const { runOfslCiExecution } = await import('../../scripts/ci/ofsl-ci.mjs');
  const tempRoot = resolve(root, 'temp/p42-resume-incremental-20261017');
  mkdirSync(tempRoot, { recursive: true });
  const dir = mkdtempSync(resolve(tempRoot, 'ci-runner-contract-'));
  writeFileSync(resolve(dir, 'README.md'), '本测试独占，保存原CI runner定向验证raw，验证结束清理。\n');
  try {
    const execute = (stages, extra = {}) => runOfslCiExecution({ profile: 'focused', stages,
      cwd: root, failFast: true, env: process.env, ...extra }, {
      sourceRoot: root, evidenceParent: dir, captureIdentity: stageIdentity, replayOutput: false,
      captureCases: (stage, result) => [{ id: stage.name, state: result.status === 0 ? 'passed' : 'failed' }],
    });
    const large = execute([{ name: 'large', command: process.execPath,
      args: ['--eval', 'process.stdout.write("x".repeat(17 * 1024 * 1024)); process.stderr.write("真实stderr\\n");'] }]);
    assert.equal(large.ok, true);
    const largeRecord = JSON.parse(readFileSync(large.evidencePath, 'utf8'));
    assert.equal(largeRecord.stages[0].raw.stdout.bytes, 17 * 1024 * 1024);
    assert.equal(readFileSync(resolve(large.evidenceRoot, largeRecord.stages[0].raw.stderr.path), 'utf8'), '真实stderr\n');
    assert.equal(largeRecord.formalReuseEnabled, false);
    assert.deepEqual(largeRecord.stages[0].cases, [{ id: 'large', state: 'passed' }]);
    const failed = execute([
      { name: 'fail', command: process.execPath, args: ['--eval', 'process.exit(7)'] },
      { name: 'unreached', command: process.execPath, args: ['--eval', 'process.exit(0)'] },
    ]);
    const failedRecord = JSON.parse(readFileSync(failed.evidencePath, 'utf8'));
    assert.equal(failed.ok, false);
    assert.equal(failedRecord.stages[0].exitCode, 7);
    assert.deepEqual(failedRecord.notExecuted, ['unreached']);
    const timeout = execute([{ name: 'timeout', command: process.execPath,
      args: ['--eval', 'setTimeout(() => {}, 10000)'] }], { stageTimeoutMs: () => 100 });
    const timeoutRecord = JSON.parse(readFileSync(timeout.evidencePath, 'utf8'));
    assert.equal(timeoutRecord.stages[0].exitCode, 124);
    assert.equal(timeoutRecord.stages[0].timeoutMs, 100);
  } finally {
    assert.ok(resolve(dir).startsWith(`${resolve(tempRoot)}\\`) || resolve(dir).startsWith(`${resolve(tempRoot)}/`));
    rmSync(dir, { recursive: true });
  }
});

const hash = (value) => createHash('sha256').update(value).digest('hex');
function stageIdentity() {
  const files = { 'input.cpp': hash('input') };
  return {
    inputs: { complete: true, files }, dependencies: { complete: true, units: ['logger'] },
    tools: { complete: true, files: { node: hash('node') } },
    config: { complete: true, files: { config: hash('config') } },
    environment: { digest: hash('environment') }, outputs: { complete: true, files: { output: hash('output') } },
  };
}

test('复用必须有完整成功raw及逐项一致的当前身份；拒缺失、篡改、失败、skip和缺覆盖', () => {
  assert.equal(typeof evidenceApi.verifyCiExecutionEvidence, 'function', '缺少严格执行证据核验接口');
  const tempRoot = resolve(root, 'temp/p42-resume-incremental-20261017');
  mkdirSync(tempRoot, { recursive: true });
  const dir = mkdtempSync(resolve(tempRoot, 'ci-evidence-contract-'));
  writeFileSync(resolve(dir, 'README.md'), '本测试独占，验证结束清理。\n');
  try {
    const text = '真实成功输出\n';
    for (const file of ['stdout.raw', 'stderr.raw']) writeFileSync(resolve(dir, file), text);
    const raw = Object.fromEntries(['stdout', 'stderr'].map((name) => [name, {
      path: `${name}.raw`, sha256: hash(text), bytes: Buffer.byteLength(text),
    }]));
    const entry = { name: 'logger', state: 'passed', kind: 'executed', exitCode: 0, skipped: false,
      command: process.execPath, args: ['--test'], cwd: root, identity: stageIdentity(), raw, cases: [{ id: 'case-a', state: 'passed' }] };
    const stable = hash(JSON.stringify(stableValue(Object.fromEntries(Object.entries(entry.identity).filter(([field]) => field !== 'outputs')))));
    entry.identityStability = { complete: true, before: stable, after: stable };
    const record = { stages: [entry] };
    const current = { stages: [{ name: 'logger', command: entry.command, args: entry.args, cwd: root, identity: stageIdentity() }] };
    const verify = (value = record, now = current, extra = {}) => evidenceApi.verifyCiExecutionEvidence({
      evidence: value, current: now, evidenceRoot: dir, requiredStages: ['logger'], requiredCases: ['case-a'], ...extra,
    });
    assert.equal(verify().ok, true);
    for (const field of ['inputs', 'dependencies', 'tools', 'config', 'environment', 'outputs']) {
      const changed = structuredClone(current);
      changed.stages[0].identity[field].changed = true;
      assert.equal(verify(record, changed).ok, false, field);
      const missing = structuredClone(record);
      delete missing.stages[0].identity[field];
      assert.equal(verify(missing).ok, false, `缺 ${field}`);
    }
    for (const mutation of [
      (item) => { item.state = 'failed'; }, (item) => { item.skipped = true; },
      (item) => { item.exitCode = 1; }, (item) => { item.identity.inputs.complete = false; },
      (item) => { item.cases[0].state = 'skipped'; }, (item) => { delete item.raw.stderr; },
      (item) => { item.cwd = resolve(root, 'temp'); },
      (item) => { item.identity.outputs.files.output = null; },
      (item) => { item.raw.stdout.path = '../escaped.raw'; },
    ]) {
      const changed = structuredClone(record); mutation(changed.stages[0]);
      assert.equal(verify(changed).ok, false);
    }
    assert.equal(verify(record, current, { requiredStages: ['logger', 'missing'] }).ok, false);
    assert.equal(verify(record, current, { requiredCases: ['missing'] }).ok, false);
    writeFileSync(resolve(dir, 'stdout.raw'), '篡改');
    assert.equal(verify().ok, false);
    rmSync(resolve(dir, 'stderr.raw'));
    assert.equal(verify().ok, false);
  } finally {
    assert.equal(resolve(dir).startsWith(`${resolve(tempRoot)}\\`) || resolve(dir).startsWith(`${resolve(tempRoot)}/`), true);
    rmSync(dir, { recursive: true });
  }
});

test('生产身份采集使用根相对路径、真实工具字节及环境摘要，不输出凭据', () => {
  const identity = evidenceApi.captureCiInputs({ sourceRoot: root,
    inputPaths: [resolve(root, 'scripts/ci/ofsl-ci.mjs')], configPaths: ['package.json'],
    environment: { TOKEN: 'never-persist-this-secret', PATH: 'known-path' }, environmentKeys: ['PATH'],
    dependencies: { complete: true, units: [] }, toolsComplete: true,
    outputRoot: root, outputPaths: ['package.json'],
  });
  assert.deepEqual(Object.keys(identity.inputs.files), ['scripts/ci/ofsl-ci.mjs']);
  assert.equal(JSON.stringify(identity).includes('never-persist-this-secret'), false);
  assert.equal(JSON.stringify(identity).includes('known-path'), false);
  assert.equal(Object.values(identity.tools.files).length, 1);
  assert.match(Object.values(identity.tools.files)[0], /^[a-f0-9]{64}$/u);
});

test('CI 文件身份逐次读取实际字节，保持缺失、非目录父级、链接与越界边界', () => {
  const tempRoot = resolve(root, 'temp/p42-resume-incremental-20261017');
  mkdirSync(tempRoot, { recursive: true });
  const dir = mkdtempSync(resolve(tempRoot, 'ci-file-identities-'));
  writeFileSync(resolve(dir, 'README.md'), '本测试独占，验证结束清理。\n');
  try {
    const file = resolve(dir, 'input.txt');
    writeFileSync(file, '初始字节\n');
    const paths = ['missing.txt', 'input.txt', 'input.txt', 'absent/child', 'input.txt/child'];
    const first = evidenceApi.captureCiFileIdentities({ root: dir, paths });
    assert.deepEqual(first, { 'absent/child': null, 'input.txt': hash('初始字节\n'),
      'input.txt/child': null, 'missing.txt': null });
    writeFileSync(file, '当前字节\n');
    assert.equal(evidenceApi.captureCiFileIdentities({ root: dir, paths })['input.txt'], hash('当前字节\n'));
    assert.throws(() => evidenceApi.captureCiFileIdentities({ root: dir, paths: ['../escaped.txt'] }));
    mkdirSync(resolve(dir, 'target'));
    writeFileSync(resolve(dir, 'target/input.txt'), '链接目标\n');
    assert.throws(() => evidenceApi.captureCiFileIdentities({ root: dir, paths: ['target'] }), /不是普通文件/u);
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    symlinkSync(resolve(dir, 'target'), resolve(dir, 'linked'), linkType);
    assert.throws(() => evidenceApi.captureCiFileIdentities({ root: dir, paths: ['linked/input.txt'] }), /不能穿过链接/u);
    assert.throws(() => evidenceApi.captureCiFileIdentities({ root: resolve(dir, 'linked'), paths: ['input.txt'] }),
      /根不能穿过链接/u);
    symlinkSync(resolve(dir, 'missing-target'), resolve(dir, 'dangling'), linkType);
    assert.deepEqual(evidenceApi.captureCiFileIdentities({ root: dir, paths: ['dangling'] }), { dangling: null });
  } finally {
    assert.ok(resolve(dir).startsWith(`${resolve(tempRoot)}${process.platform === 'win32' ? '\\' : '/'}`));
    rmSync(dir, { recursive: true });
  }
});

test('createAffectedCiPlan 命中 network_http / network_server 时仅在 native lane 追加迁移参数', async () => {
  const { createAffectedCiPlan } = await import('../../scripts/ci/ofsl-ci.mjs');
  const networkFacts = {
    units: {
      network_http: {
        inputs: ['cpp/core/network/http.cpp'],
        dependencies: [],
        build: { native: 'scripts/native/build-module-native.mjs', wasm: 'scripts/wasm/build-module-wasm.mjs' },
      },
      network_server: {
        inputs: ['cpp/core/network/server.cpp'],
        dependencies: [],
        build: { native: 'scripts/native/build-module-native.mjs', wasm: 'scripts/wasm/build-module-wasm.mjs' },
      },
    },
    packages: {},
    stages: [],
  };
  const plan = createAffectedCiPlan({
    sourceRoot: root,
    stages: [],
    facts: networkFacts,
    modifiedPaths: ['cpp/core/network/http.cpp', 'cpp/core/network/server.cpp'],
  });
  for (const unit of ['network_http', 'network_server']) {
    const nativeStage = plan.stages.find((item) => item.name === `build:native:unit:${unit}`);
    assert.ok(nativeStage, `缺少 ${unit} 的 native 构建 stage`);
    assert.deepEqual(nativeStage.args, [
      'scripts/native/build-module-native.mjs',
      '--module',
      unit,
      '--enable-network-native-provider-migration',
    ]);
    for (const lane of ['wasm', 'sdk']) {
      const otherStage = plan.stages.find((item) => item.name === `build:${lane}:unit:${unit}`);
      assert.ok(otherStage, `缺少 ${unit} 的 ${lane} 构建 stage`);
      assert.equal(otherStage.args.includes('--enable-network-native-provider-migration'), false);
    }
  }
});
