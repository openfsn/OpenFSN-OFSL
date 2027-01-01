import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { loadNativeLibraryFacts, loadNativeLibraryPlan } from '../../scripts/native/native-library-plan.mjs';
import { planNativeBuildTargets, planNativeGeneratorSteps } from '../../scripts/native/build-module-native.mjs';
import { resolveModuleSdkDependencyUnits } from '../../scripts/generator/load-sdk-targets.mjs';
import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { currentOfslNativePlatform } from '../../scripts/lib/ofslBuildPlatforms.mjs';

const rootDir = resolve(import.meta.dirname, '../..');
const readJson = (path) => JSON.parse(readFileSync(resolve(rootDir, path), 'utf8'));
const config = readJson('openfsn.package.json');
const modulesRegistry = readJson('ofsl/registry/modules.json');
const ofstdUnits = modulesRegistry.sdkCompositions.ofstd.contractUnits;
const allUnits = [...ofstdUnits, 'crypto_primitives', 'platform'];
const cmakeTools = resolveCmakeTools();
// 工具链字段只作包计划结构夹具；真实源集合仍由生产 CMake -P 入口采集，不启动编译器。
const nativeFacts = loadNativeLibraryFacts({ rootDir, config, modulesRegistry, moduleNames: allUnits,
  cmakeTools, configuration: { compiler: 'fixture-compiler', runtimeLibrary: 'fixture-crt', configuration: 'fixture' } });

function plan(moduleNames) {
  return loadNativeLibraryPlan({ rootDir, config, modulesRegistry, nativeFacts, moduleNames });
}

test('Native 事实按真实宿主收集 Platform PAL 源', () => {
  const host = currentOfslNativePlatform();
  const palRecords = [...nativeFacts.units.platform.sourceOwners, ...nativeFacts.units.platform.sharedCore]
    .filter((record) => record.source.includes('/cpp/pal/platform/'))
    .sort((left, right) => left.source.localeCompare(right.source));
  const expectedRecords = ['app_directory', 'capability_list', 'environment', 'environment_info', 'process_info', 'runtime_info', 'system_info']
    .map((name) => ({
      source: resolve(rootDir, `cpp/pal/platform/${host}/${name}_${host}.cpp`).replaceAll('\\', '/'),
      owner: 'platform',
    }))
    .sort((left, right) => left.source.localeCompare(right.source));
  assert.deepEqual(palRecords, expectedRecords);
});

for (const unit of ['execution', 'collections', 'synchronization']) {
  test(`${unit} 从真实 Native 生成源补齐 MemoryBuffer，不扩张请求库和构建 target`, () => {
    const result = plan([unit]);
    assert.deepEqual(result.moduleNames, [unit]);
    assert.deepEqual(result.libraries.map((library) => library.id), [unit]);
    assert.deepEqual(result.generatedInputModules, ['memory_buffer']);
    const sources = [...result.libraries[0].sourceOwners, ...result.libraries[0].sharedCore];
    assert.ok(sources.some((record) => record.source === 'generated/cpp/memory_buffer/memory_buffer_c_api.cpp'));
    assert.equal(sources.some((record) => record.source.endsWith('MemoryBuffer.cpp')), false);
    const sdkDependencyModules = resolveModuleSdkDependencyUnits(result.moduleNames);
    const steps = planNativeGeneratorSteps({ moduleNames: result.moduleNames, sdkDependencyModules,
      generatedInputModules: result.generatedInputModules });
    assert.deepEqual(steps, [['scripts/generator/generate-from-idl.mjs', '--modules', `memory_buffer,${unit}`]]);
    const targets = planNativeBuildTargets({ moduleNames: result.moduleNames, libraries: result.libraries });
    assert.ok(targets.includes(`ofsl_${unit}_shared`));
    assert.ok(targets.every((target) => !target.startsWith('ofsl_memory_buffer_')));
  });
}

test('重复依赖和完整 OFSTD 集合去重，保留原生成与严格检查步骤', () => {
  const partial = plan(['execution', 'collections', 'synchronization']);
  assert.deepEqual(partial.generatedInputModules, ['memory_buffer']);
  const complete = plan(ofstdUnits);
  assert.deepEqual(complete.generatedInputModules, []);
  const steps = planNativeGeneratorSteps({ moduleNames: complete.moduleNames,
    sdkDependencyModules: ['memory_buffer'], generatedInputModules: ['memory_buffer'] });
  assert.equal(steps.length, 2);
  assert.deepEqual(steps[0], ['scripts/generator/generate-from-idl.mjs', '--modules',
    ['memory_buffer', ...ofstdUnits.filter((unit) => unit !== 'memory_buffer')].join(',')]);
  assert.deepEqual(steps[1], [steps[0][0], '--check', ...steps[0].slice(1)]);
});

test('独立 unit 与仅 Core 依赖不额外生成 SDK', () => {
  for (const unit of ['numeric', 'foundation', 'crypto_primitives']) assert.deepEqual(plan([unit]).generatedInputModules, []);
  assert.ok(plan(['crypto_primitives']).libraries[0].sharedCore.some((record) => record.owner === 'binary'));
});

test('真实源事实出现未注册生成目录时在生成前拒绝', () => {
  const changed = structuredClone(nativeFacts);
  changed.units.execution.sourceOwners.push({ source: 'generated/cpp/unknown_unit/unit.cpp', owner: 'execution' });
  assert.throws(() => loadNativeLibraryPlan({ rootDir, config, modulesRegistry, nativeFacts: changed,
    moduleNames: ['execution'] }), /Native 生成输入包含未知契约单元：unknown_unit/u);
});
