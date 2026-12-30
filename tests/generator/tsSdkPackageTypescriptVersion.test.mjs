import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { resolveTsSdkTypeScriptVersion } from '../../scripts/generator/lib/emit-context-module-metadata.mjs';
import { readJson } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { resolveOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan.mjs';

const moduleName = 'crypto_primitives';
const module = readJson('ofsl/registry/modules.json').modules[moduleName];
const repositoryPackage = readJson('package.json');
const productConfig = readJson('openfsn.package.json');

test('生成的 TS SDK package.json 复用仓库 TypeScript SemVer 范围', () => {
  const failures = [];
  const context = buildEmitContext({
    idl: readJson(`ofsl/idl/${moduleName}/${moduleName}.json`),
    requestedModuleName: moduleName,
    sdkSurface: module.sdkSurface,
    sdkTargetIds: module.sdkTargets,
    deliveryProfile: 'module',
    coreBinding: module.coreBinding,
    packageLicense: productConfig.license,
    apiPath: productConfig.api,
  }, failures);

  assert.ok(context, `crypto_primitives 的实际 Generator 上下文必须成功：${failures.join('\n')}`);
  const rendered = renderTemplate('generator/templates/ts_sdk/package.json.ejs', context, failures);
  assert.deepEqual(failures, [], `TS SDK package 模板必须成功渲染：${failures.join('\n')}`);

  const manifest = JSON.parse(rendered);
  assert.equal(
    manifest.devDependencies?.typescript,
    repositoryPackage.devDependencies?.typescript,
    'TS SDK 必须复用 OFSL 根 package.json 的 TypeScript SemVer 范围',
  );
  assert.equal(manifest.license, productConfig.license);
  assert.ok(manifest.files.includes('docs/api'));
  assert.equal(manifest.exports['./api'], `./${productConfig.api}`);
});

test('SDK package 清单没有真实 license 时拒绝渲染', () => {
  const failures = [];
  const context = buildEmitContext({
    idl: readJson(`ofsl/idl/${moduleName}/${moduleName}.json`),
    requestedModuleName: moduleName,
    sdkSurface: module.sdkSurface,
    sdkTargetIds: module.sdkTargets,
    deliveryProfile: 'module',
    coreBinding: module.coreBinding,
    apiPath: 'reference/public/base.api.json',
  }, failures);

  assert.ok(context, `crypto_primitives 的实际 Generator 上下文必须成功：${failures.join('\n')}`);
  assert.equal(renderTemplate('generator/templates/ts_sdk/package.json.ejs', context, failures), '');
  assert.ok(failures.some((failure) => failure.includes('license')));
});

test('OFSTD package 清单保留独立包 SemVer 与 runtime 依赖范围', () => {
  const profile = readJson('ofsl/registry/modules.json').modules.foundation;
  for (const version of ['2.1.0', '2.1.0-rc.1', '2.1.0-rc.1+build.42']) {
    const config = structuredClone(productConfig);
    config.extensions['openfsn.ofsl'].options.native = { libraryGroups: [] };
    config.extensions['openfsn.ofsl'].options.packages = {
      'composition:ofstd': { version, dependencies: { 'support:runtime': { range: '^3.2.0', kinds: ['sdk', 'runtime'] } } },
      'support:runtime': { version: '3.2.0' },
    };
    const packagePlan = resolveOfslPackagePlan({
      config,
      modulesRegistry: readJson('ofsl/registry/modules.json'),
      supportPackages: {
        runtime: readJson('packages/ofsl-runtime/package.json'),
        'consumer-kit': readJson('packages/ofsl-consumer-kit/package.json'),
      },
    });
    assert.equal(packagePlan.valid, true, JSON.stringify(packagePlan.diagnostics));
    const failures = [];
    const context = buildEmitContext({
      idl: readJson('ofsl/idl/foundation/foundation.json'),
      requestedModuleName: 'foundation',
      sdkSurface: profile.sdkSurface,
      sdkTargetIds: profile.sdkTargets,
      coreBinding: profile.coreBinding,
      packageLicense: productConfig.license,
      apiPath: productConfig.api,
      packagePlan,
    }, failures);
    assert.ok(context);
    assert.deepEqual(failures, []);
    assert.equal(context.repoVersion, productConfig.version);
    assert.equal(context.runtimeVersion, '3.2.0');
    const rendered = renderTemplate('generator/templates/foundation/package.json.ejs', context, failures);
    assert.deepEqual(failures, []);
    const manifest = JSON.parse(rendered);
    assert.equal(manifest.version, version);
    assert.equal(manifest.dependencies['@openfsn/ofsl-runtime'], '^3.2.0');
  }
});

test('SDK package 清单按配置目录携带 API catalog', () => {
  const failures = [];
  const context = buildEmitContext({
    idl: readJson(`ofsl/idl/${moduleName}/${moduleName}.json`),
    requestedModuleName: moduleName,
    sdkSurface: module.sdkSurface,
    sdkTargetIds: module.sdkTargets,
    deliveryProfile: 'module',
    coreBinding: module.coreBinding,
    packageLicense: productConfig.license,
    apiPath: 'reference/public/base.api.json',
  }, failures);
  const rendered = renderTemplate('generator/templates/ts_sdk/package.json.ejs', context, failures);

  assert.deepEqual(failures, []);
  const manifest = JSON.parse(rendered);
  assert.ok(manifest.files.includes('reference/public'));
  assert.equal(manifest.exports['./api'], './reference/public/base.api.json');
});

test('非 TS target 上下文不增加 TypeScript package 前置', () => {
  const failures = [];
  const context = buildEmitContext({
    idl: readJson(`ofsl/idl/${moduleName}/${moduleName}.json`),
    requestedModuleName: moduleName,
    sdkSurface: module.sdkSurface,
    sdkTargetIds: ['cpp_sdk'],
    deliveryProfile: 'module',
    coreBinding: module.coreBinding,
    packageLicense: productConfig.license,
    apiPath: productConfig.api,
  }, failures);

  assert.ok(context, `crypto_primitives 的 C++ SDK 上下文必须成功：${failures.join('\n')}`);
  assert.equal(context.tsSdkTypeScriptVersion, undefined);
  assert.deepEqual(failures, []);
});

test('TS SDK TypeScript 版本缺失或不是 SemVer 范围时 fail-fast', () => {
  for (const packageManifest of [
    {},
    { devDependencies: { typescript: 'latest' } },
    { devDependencies: { typescript: 'workspace:^5.8.3' } },
  ]) {
    const failures = [];
    assert.equal(resolveTsSdkTypeScriptVersion(packageManifest, failures), undefined);
    assert.deepEqual(failures, [
      'package.json devDependencies.typescript 必须是精确 SemVer 或 ^/~ SemVer 范围',
    ]);
  }

  for (const versionRange of ['5.8.3', '^5.8.3', '~5.8.3', '^5.8.3-beta.1']) {
    const failures = [];
    assert.equal(
      resolveTsSdkTypeScriptVersion({ devDependencies: { typescript: versionRange } }, failures),
      versionRange,
    );
    assert.deepEqual(failures, []);
  }
});
