import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { resolveOfslOutputLayout, resolveOfslLayoutPath } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { loadOfslPackagePlan } from '../../../scripts/lib/ofsl-package-plan-loader.mjs';
import { buildNativeLibraryConsumerPlan } from '../../../scripts/native/native-library-consumer-plan.mjs';
import { createCppSdkBindingLinkPlan, cppSdkBindingCompileArguments } from './check-cpp-sdk-bindings.mjs';

const root = resolve(import.meta.dirname, '../../..');
const outputLayout = resolveOfslOutputLayout({ sourceRoot: root, outputBaseRoot: resolve(root, 'temp/binding-link-plan'), mode: 'development' });
const registry = JSON.parse(readFileSync(resolve(root, 'ofsl/registry/modules.json'), 'utf8'));
const units = registry.sdkCompositions.ofstd.contractUnits;

function packagePlan(linkage = 'shared', grouped = false) {
  const config = JSON.parse(readFileSync(resolve(root, 'openfsn.package.json'), 'utf8'));
  config.extensions['openfsn.ofsl'].options.native = {
    defaultLinkage: linkage,
    libraryGroups: grouped ? [{ id: 'binding_numbers', packages: ['unit:numeric', 'unit:math'] }] : [],
  };
  const nativeFacts = { units: Object.fromEntries(units.map((unit) => [unit, {
    exports: [{ symbol: `ofsn_${unit}`, owner: unit }],
    sourceOwners: [{ source: `cpp/core/${unit}/core.cpp`, owner: unit }], sharedCore: [],
    runtime: 'fixture-runtime', platform: 'win32', arch: 'x64', compiler: 'fixture-msvc', crt: 'MT',
    configuration: 'Release', linkage: 'both', dependencies: [],
  }])) };
  return loadOfslPackagePlan({ rootDir: root, config, nativeFacts });
}

for (const platform of ['win32', 'linux', 'darwin']) {
  test(`${platform} 默认 shared 只编译 driver，沿正式 owner 链接 wrapper/Core 并携带运行库`, () => {
    const configured = packagePlan();
    const plan = createCppSdkBindingLinkPlan({ root, outputLayout, packagePlan: configured, platform, arch: 'x64', exists: () => true });
    assert.deepEqual(plan.units, units);
    const consumers = units.filter((unit) => unit !== 'foundation').map((unit) =>
      buildNativeLibraryConsumerPlan({ unit, packagePlan: configured, platform, arch: 'x64' }));
    const artifactPath = (artifact) => resolveOfslLayoutPath(outputLayout, artifact.path);
    assert.deepEqual(new Set(plan.libraries), new Set(consumers.flatMap((consumer) =>
      [consumer.wrapperArtifact, consumer.linkArtifact].map(artifactPath))));
    assert.deepEqual(plan.runtimeLibraries, consumers.map((consumer) => artifactPath(consumer.runtimeArtifact)));
    assert.equal(plan.libraries.length, 24);
    assert.equal(plan.libraries.some((path) => /[\\/]runtime[\\/]|_static\.(?:lib|a)$/u.test(path) && !path.includes('_cpp_sdk_static.')), false);
    assert.deepEqual(plan.systemLibraries, []);
    const args = cppSdkBindingCompileArguments(plan, { executable: resolve(outputLayout.paths.outputBaseRoot, 'driver'), platform });
    assert.deepEqual(args.filter((argument) => argument.endsWith('.cpp')), [resolve(root, 'tests/ofstd/v2/native/ofstd_cpp_sdk_binding_test.cpp')]);
    assert.equal(args.some((argument) => /(?:_core|_c_api)\.cpp$/u.test(argument)), false);
    if (platform === 'win32') {
      for (const argument of ['/MP4', '/MT', '/std:c++20', '/EHsc']) assert.ok(args.includes(argument));
      assert.equal(args.includes('bcrypt.lib'), false);
    } else {
      assert.ok(args.includes('-pthread'));
      assert.ok(args.includes('-std=c++20'));
      assert.ok(args.includes(platform === 'linux' ? '-Wl,-rpath,$ORIGIN' : '-Wl,-rpath,@loader_path'));
      assert.equal(args.includes('-Wl,--start-group'), platform === 'linux');
      assert.equal(args.includes('-Wl,--end-group'), platform === 'linux');
      if (platform === 'linux') {
        assert.ok(args.indexOf('-Wl,--start-group') < args.indexOf(plan.libraries[0]));
        assert.ok(args.indexOf('-Wl,--end-group') > args.indexOf(plan.libraries.at(-1)));
      }
    }
  });
}

for (const linkage of ['shared', 'both', 'static']) {
  test(`${linkage} 显式合库去重且静态依赖只来自正式 closure`, () => {
    const configured = packagePlan(linkage, true);
    const staticLinkClosures = Object.fromEntries(configured.nativeLibraries.flatMap((library) => library.units.map((unit) => [unit, {
      format: 'ofsl.native-static-link.v1', library: library.id, units: library.units,
      archives: [{ target: 'ofsl_runtime', path: 'dependencies/ofsl_runtime/ofsl_runtime.lib' }], systemLibraries: ['bcrypt'],
    }])));
    const plan = createCppSdkBindingLinkPlan({ root, outputLayout, packagePlan: configured,
      staticLinkClosures: linkage === 'static' ? staticLinkClosures : {},
      platform: 'win32', arch: 'x64', exists: () => true });
    const groupSuffix = linkage === 'static' ? 'ofsl_binding_numbers_static.lib' : 'ofsl_binding_numbers.lib';
    assert.equal(plan.libraries.filter((path) => path.endsWith(groupSuffix)).length, 1);
    assert.equal(plan.libraries.some((path) => /ofsl_(?:numeric|math)(?:_static)?\.lib$/u.test(path)), false);
    assert.equal(plan.libraries.filter((path) => path.endsWith('ofsl_runtime.lib')).length, linkage === 'static' ? 1 : 0);
    assert.equal(plan.runtimeLibraries.length, linkage === 'static' ? 0 : 11);
    assert.deepEqual(plan.systemLibraries, linkage === 'static' ? ['bcrypt'] : []);
    const args = cppSdkBindingCompileArguments(plan, { executable: 'driver.exe', platform: 'win32' });
    assert.equal(args.includes('bcrypt.lib'), linkage === 'static');
  });
}

test('缺少正式 Core、wrapper 或共享运行库时拒绝，不能退回源码或旧 runtime 路径', () => {
  for (const missing of ['ofsl_memory_buffer.lib', 'ofsl_memory_buffer_cpp_sdk_static.lib', 'ofsl_memory_buffer.dll']) {
    assert.throws(() => createCppSdkBindingLinkPlan({ root, outputLayout, packagePlan: packagePlan(),
      platform: 'win32', arch: 'x64', exists: (path) => !path.endsWith(missing) }), /官方产物缺失/u);
  }
});
