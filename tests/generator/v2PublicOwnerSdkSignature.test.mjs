// WHY：v2 SDK 公开签名必须从 logical owner 投影，不能把 C ABI 的物理句柄直接泄漏到语言 SDK。
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { expandTemplates } from '../../scripts/generator/lib/expand-templates.mjs';
import { buildTsSdkOwnerParts } from '../../scripts/generator/lib/emit-context-v2-projection.mjs';
import { toSnakeCase } from '../../scripts/generator/lib/emit-context-format.mjs';
import { buildNamedTypeModels } from '../../scripts/generator/lib/logical-type-model.mjs';
import { reconcileCppSdkArtifacts, renderCppSdkHeaderPlans } from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import { planArtifacts } from '../../scripts/generator/lib/plan-artifacts.mjs';
import { expandV2TsSdkOwnerPlans, isV2TsSdkOwnerPlan, renderV2TsSdkOwnerPlans, validateV2TsSdkArtifactSizes } from '../../scripts/generator/lib/ts-sdk-sharding.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { listActiveModuleNames, loadModulesRegistry } from '../../scripts/generator/load-sdk-targets.mjs';
import { buildV2PublicTypeBindings } from '../../scripts/generator/lib/v2-public-type-bindings.mjs';
import { loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import { findCompiler, runCompiler } from './deferredCallbackFixtures.mjs';
import {
  assertNoPublicEngineProjection,
  assertResourceOwnerSignature,
  assertTsOwnerPartTypeReferences,
  collectExpectedTsOwnerDependencies,
  compareOrdinal,
  createV2ModuleBuilder,
  escapeRegExp,
  readJsonFromRoot,
  requireOwner,
  stripCanonicalTypeRegistry,
} from './v2PublicOwnerSdkSignatureHelpers.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const registry = loadModulesRegistry({ rootDir: root });
const productConfig = readJsonFromRoot(root, 'openfsn.package.json');
const sharedPackagePlan = loadOfslPackagePlan({ rootDir: root });
const activeModules = listActiveModuleNames([], { registry }).sort(compareOrdinal);
const buildV2Module = createV2ModuleBuilder({ root, registry, productConfig, sharedPackagePlan });

test('共享 C 命名按 acronym 词边界投影九个类型 token', () => {
  const golden = [
    ['HTTPBodyKind', 'http_body_kind'],
    ['IPFamily', 'ip_family'],
    ['DNSAddressFamily', 'dns_address_family'],
    ['ServerTLSMode', 'server_tls_mode'],
    ['UTF8', 'utf8'],
    ['ID', 'id'],
    ['WASM', 'wasm'],
    ['SHA256', 'sha256'],
    ['AES256GCM', 'aes256_gcm'],
  ];
  assert.deepEqual(golden.map(([name]) => toSnakeCase(name)), golden.map(([, expected]) => expected));

  const types = Object.fromEntries(golden.map(([name]) => [name, { kind: 'enum', values: [] }]));
  const failures = [];
  const models = buildNamedTypeModels(types, ['cpp_sdk'], failures, { cPrefix: 'ofsn_test' });
  assert.deepEqual(failures, []);
  assert.deepEqual(golden.map(([name, snake]) => models[name].cType === 'ofsn_test_' + snake + '_t'),
    golden.map(() => true));
});

test('逻辑类型投影拒绝大小写或 Unicode 规范等价冲突且保留原始拼写', () => {
  const failures = [];
  const models = buildNamedTypeModels({
    IPFamily: { kind: 'enum', values: [] },
    IpFamily: { kind: 'enum', values: [] },
  }, ['cpp_sdk'], failures, { cPrefix: 'ofsn_network' });
  assert.equal(models.IPFamily.cType, 'ofsn_network_ip_family_t');
  assert.equal(models.IpFamily.cType, 'ofsn_network_ip_family_t');
  assert.ok(failures.some((failure) => /冲突/u.test(failure)), 'C typedef collision must fail fast');
  assert.notEqual(toSnakeCase('\u00C5'), toSnakeCase('A\u030A'), 'composed and decomposed names must stay distinct');

  const normalizationFailures = [];
  buildNamedTypeModels({
    '\u00C5': { kind: 'enum', values: [] },
    'A\u030A': { kind: 'enum', values: [] },
  }, ['cpp_sdk'], normalizationFailures, { cPrefix: 'ofsn_test' });
  assert.ok(normalizationFailures.some((failure) => /Unicode 规范等价冲突/u.test(failure)));
});

test('owner 路径使用命名空间目录与显式 PascalCase 公开类名', () => {
  const crypto = buildTsSdkOwnerParts([
    { owner: 'crypto.symmetric.AES256GCM', className: 'AES256GCM' },
    { owner: 'crypto.hash.SHA256', className: 'SHA256' },
  ], { moduleName: 'crypto' });
  assert.deepEqual(crypto.map(({ owner, className, relativePath, moduleSpecifier }) => [
    owner, className, relativePath, moduleSpecifier,
  ]), [
    ['crypto.hash.SHA256', 'SHA256', 'owners/hash/SHA256.ts', './owners/hash/SHA256'],
    ['crypto.symmetric.AES256GCM', 'AES256GCM', 'owners/symmetric/AES256GCM.ts', './owners/symmetric/AES256GCM'],
  ]);
  const network = buildTsSdkOwnerParts([
    { owner: 'network_capability.IPFamily', className: 'IPFamily' },
  ], { moduleName: 'network_capability' });
  assert.equal(network[0].relativePath, 'owners/IPFamily.ts');
  assert.equal(network[0].className, 'IPFamily');
  assert.throws(() => buildTsSdkOwnerParts([
    { owner: 'example.Owner', className: 'HTTPThing' },
    { owner: 'example.owner', className: 'httpthing' },
  ], { moduleName: 'example' }), /大小写或 Unicode 规范等价冲突/u);
});

test('v2 TypeScript owner 的 WASM URL 从真实分片路径回到模块资产根', () => {
  let resolvedUrls = 0;
  let rootOwnerChecked = false;
  let nestedHashChecked = false;
  let resourceFactoryChecked = false;
  for (const moduleName of activeModules) {
    const { context } = buildV2Module(moduleName);
    for (const part of context.tsSdkOwnerParts) {
      const ownerPath = resolve(root, 'dist', 'ts', moduleName, ...part.relativePath.split('/'));
      const ownerUrl = pathToFileURL(ownerPath);
      const failures = [];
      const source = renderTemplate('generator/templates/ts_sdk/sdk-owner.ejs', {
        ...context,
        tsSdkOwnerPart: part,
      }, failures);
      assert.deepEqual(failures, [], `${moduleName}.${part.owner}: owner template must render`);
      assert.doesNotMatch(source, /\bmoduleUrl:\s*new URL/u,
        `${moduleName}.${part.owner}: 包内资产只能提供默认地址`);
      const urls = [...source.matchAll(/defaultModuleUrl:\s*new globalThis\.URL\('([^']+)',\s*import\.meta\.url\)/gu)];
      const expectedAsset = pathToFileURL(resolve(root, 'dist', 'ts', moduleName, `${context.wasmAssetName}.wasm.js`)).href;
      for (const [, specifier] of urls) {
        assert.equal(new URL(specifier, ownerUrl).href, expectedAsset,
          `${moduleName}.${part.owner}: WASM URL must resolve from ${part.relativePath} to module root`);
        resolvedUrls += 1;
      }
      if (moduleName === 'binary' && part.owner === 'binary.BinaryReader') {
        assert.equal(part.relativePath, 'owners/BinaryReader.ts');
        assert.ok(urls.length > 0, 'root-level owner must load the module WASM asset');
        rootOwnerChecked = true;
      }
      if (moduleName === 'crypto_primitives' && part.owner === 'crypto.hash.SHA256') {
        assert.equal(part.relativePath, 'owners/crypto/hash/SHA256.ts');
        assert.ok(urls.length > 0, 'two-level hash owner must load the module WASM asset');
        nestedHashChecked = true;
      }
      if (moduleName === 'atomic' && part.owner === 'atomic.AtomicValue') {
        const factory = part.functions.find((fn) => fn.method === 'create');
        assert.equal(part.resource, true, 'resource factory example must remain a resource owner');
        assert.ok(factory?.sdk?.v2WasmBody.includes('defaultModuleUrl: new globalThis.URL('),
          'resource factory must resolve the module WASM asset');
        resourceFactoryChecked = true;
      }
    }
  }
  assert.ok(resolvedUrls > 0, 'active v2 owner plans must exercise module WASM URL resolution');
  assert.equal(rootOwnerChecked, true, 'root-level owner case must be present');
  assert.equal(nestedHashChecked, true, 'nested hash owner case must be present');
  assert.equal(resourceFactoryChecked, true, 'resource factory case must be present');
});

test('v2 TypeScript owner named URL uses the host URL constructor for its WASM asset', () => {
  const { context } = buildV2Module('uri');
  const urlOwner = context.tsSdkOwnerParts.find((part) => part.owner === 'uri.URL');
  assert.ok(urlOwner, 'URI candidate must project the public URL owner');
  const parse = urlOwner.functions.find((fn) => fn.method === 'parse');
  assert.ok(parse, 'URL.parse must use the projected method body');
  assert.match(parse.sdk?.v2WasmBody ?? '',
    /defaultModuleUrl:\s*new globalThis\.URL\('\.\.\/uri\.wasm\.js',\s*import\.meta\.url\)/u);
});

test('C++ owner header 按 namespace 与公开类型名物化真实定义并汇总导入', () => {
  const cases = [
    {
      moduleName: 'crypto_symmetric', owner: 'crypto.symmetric.AES256GCM', relativePath: 'owners/crypto/symmetric/AES256GCM.hpp',
      definition: /class AES256GCM final/,
    },
    {
      moduleName: 'crypto_primitives', owner: 'crypto.hash.SHA256', relativePath: 'owners/crypto/hash/SHA256.hpp',
      definition: /class SHA256 final/,
    },
    {
      moduleName: 'network_capability', owner: 'network_capability.IPFamily', relativePath: 'owners/IPFamily.hpp',
      definition: /enum class IPFamily : int32_t/,
    },
  ];
  for (const { moduleName, owner, relativePath, definition } of cases) {
    const { context } = buildV2Module(moduleName);
    const failures = [];
    const aggregatePlan = {
      templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
      relativeOutputPath: `dist/cpp_sdk/${moduleName}/${registry.modules[moduleName].sdkSurface}.hpp`,
      outputPath: resolve(root, 'temp', 'cpp-sdk-owner-headers', moduleName, `${registry.modules[moduleName].sdkSurface}.hpp`),
    };
    const plans = renderCppSdkHeaderPlans(aggregatePlan, context, failures);
    assert.deepEqual(failures, [], `${moduleName}: owner header render failures`);
    const ownerPlan = plans.find((plan) => plan.relativeOutputPath.endsWith(relativePath));
    assert.ok(ownerPlan, `${moduleName}.${owner}: canonical owner header missing`);
    assert.match(ownerPlan.text, definition, `${moduleName}.${owner}: public type definition must live in its header`);
    const aggregate = plans.find((plan) => plan.templatePath === aggregatePlan.templatePath)?.text ?? '';
    assert.ok(aggregate.includes(`#include "${relativePath}"`), `${moduleName}.${owner}: aggregate must include the owner header`);
    assert.doesNotMatch(aggregate, definition, `${moduleName}.${owner}: aggregate must not duplicate the owner definition`);
  }
});

test('C++ owner 与聚合头可独立编译且闭合资源依赖', (t) => {
  const clang = { command: 'clang++', kind: 'clang++' };
  const compiler = runCompiler(clang, ['--version'], root).status === 0 ? clang : findCompiler();
  if (!compiler) return t.skip('本机无可用 C++ 编译器');
  const tempRoot = mkRepoTempDir(root, ['generator', 'cpp-owner-headers'], 'syntax');
  t.after(() => cleanupRepoTempDir(root, tempRoot));
  const targets = [
    ['crypto_symmetric', 'crypto.symmetric.AES256GCM'],
    ['crypto_primitives', 'crypto.hash.SHA256'],
    ['filesystem_io', 'filesystem_io.FileHandle'],
    ['execution', 'execution.Future'],
    ['network_capability', 'network_capability.IPFamily'],
  ];
  const modules = new Map();
  for (const [moduleName] of targets) {
    if (modules.has(moduleName)) continue;
    const { context } = buildV2Module(moduleName);
    const surface = registry.modules[moduleName].sdkSurface;
    const relativeOutputPath = `dist/cpp_sdk/${moduleName}/${surface}.hpp`;
    const failures = [];
    const plans = renderCppSdkHeaderPlans({
      templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
      relativeOutputPath,
      outputPath: resolve(tempRoot, relativeOutputPath),
    }, context, failures);
    assert.deepEqual(failures, [], `${moduleName}: C++ owner header render failures`);
    for (const plan of plans) {
      const outputPath = resolve(tempRoot, plan.relativeOutputPath);
      mkdirSync(dirname(outputPath), { recursive: true });
      writeFileSync(outputPath, plan.text, 'utf8');
    }
    modules.set(moduleName, { plans, surface });
  }

  const compileTargets = targets.map(([moduleName, owner]) => {
    const { plans, surface } = modules.get(moduleName);
    const ownerModel = plans.find((plan) => plan.templatePath.endsWith('sdk-owner.hpp.ejs')
      && plan.relativeOutputPath.endsWith(`/${owner.split('.').at(-1)}.hpp`));
    assert.ok(ownerModel, `${moduleName}.${owner}: canonical owner header missing`);
    return { moduleName, owner, includePath: ownerModel.relativeOutputPath.slice(`dist/cpp_sdk/${moduleName}/`.length) };
  });
  for (const moduleName of modules.keys()) {
    compileTargets.push({ moduleName, owner: `${moduleName} aggregate`, includePath: `${registry.modules[moduleName].sdkSurface}.hpp` });
  }

  let index = 0;
  for (const { moduleName, owner, includePath } of compileTargets) {
    const moduleRoot = resolve(tempRoot, 'dist', 'cpp_sdk', moduleName);
    const sourcePath = resolve(tempRoot, 'translation-units', `${moduleName}-${index++}.cpp`);
    mkdirSync(dirname(sourcePath), { recursive: true });
    writeFileSync(sourcePath, `#include "${includePath}"\nint main() { return 0; }\n`, 'utf8');
    const includeDirectories = [moduleRoot, resolve(root, 'cpp', 'c_api'), resolve(root, 'cpp', 'runtime')];
    const args = compiler.kind === 'cl'
      ? ['/nologo', '/utf-8', '/std:c++20', '/EHs-c-', '/D_HAS_EXCEPTIONS=0', '/Zs', '/W4', '/WX', ...includeDirectories.map((directory) => `/I${directory}`), sourcePath]
      : ['-std=c++20', '-fno-exceptions', '-fsyntax-only', '-Wall', '-Wextra', '-Werror', ...includeDirectories.flatMap((directory) => ['-I', directory]), sourcePath];
    const result = runCompiler(compiler, args, tempRoot);
    assert.equal(result.status, 0, `${moduleName}.${owner}: ${result.error?.message ?? ''}\n${result.stdout}\n${result.stderr}`);
  }
});

test('C++ owner stale 清理拒绝沿 Junction 进入重定向目录', (t) => {
  const tempRoot = mkRepoTempDir(root, ['generator', 'cpp-owner-junction'], 'guard');
  t.after(() => cleanupRepoTempDir(root, tempRoot));
  const moduleRoot = resolve(tempRoot, 'dist', 'cpp_sdk', 'crypto');
  const redirected = resolve(tempRoot, 'redirected-owners');
  const owners = resolve(moduleRoot, 'owners');
  mkdirSync(moduleRoot, { recursive: true });
  mkdirSync(redirected, { recursive: true });
  const staleHeader = resolve(redirected, 'Stale.hpp');
  writeFileSync(staleHeader, 'class Stale {};\n', 'utf8');
  symlinkSync(redirected, owners, process.platform === 'win32' ? 'junction' : 'dir');
  const failures = [];
  reconcileCppSdkArtifacts([{
    templatePath: 'generator/templates/cpp_sdk/sdk-owner.hpp.ejs',
    relativeOutputPath: 'dist/cpp_sdk/crypto/owners/hash/Current.hpp',
    outputPath: resolve(owners, 'hash', 'Current.hpp'),
    text: '#ifndef CURRENT_HPP\n#define CURRENT_HPP\n#endif\n',
  }], { root: tempRoot, failures });
  assert.ok(failures.some((failure) => failure.includes('符号链接')));
  assert.equal(readFileSync(staleHeader, 'utf8'), 'class Stale {};\n');
});

test('Generator 写入前拒绝沿 owner Junction 生成任何产物', (t) => {
  const tempRoot = mkRepoTempDir(root, ['generator', 'cpp-owner-write-preflight'], 'guard');
  t.after(() => cleanupRepoTempDir(root, tempRoot));
  const outputRoot = resolve(tempRoot, 'out');
  const moduleRoot = resolve(outputRoot, 'dist', 'cpp_sdk', 'crypto_primitives');
  const redirected = resolve(outputRoot, 'redirected-owners');
  const owners = resolve(moduleRoot, 'owners');
  mkdirSync(moduleRoot, { recursive: true });
  mkdirSync(redirected, { recursive: true });
  symlinkSync(redirected, owners, process.platform === 'win32' ? 'junction' : 'dir');

  const result = runGenerator({
    moduleName: 'crypto_primitives',
    idlPath: resolve(root, 'ofsl/idl/crypto_primitives/crypto_primitives.json'),
    outputRoot,
  });

  assert.ok(result.failures.some((failure) => /符号链接/u.test(failure)), result.failures.join('\n'));
  assert.deepEqual(readdirSync(redirected), [], '拒绝时不得向 Junction 目标写入 owner 头');
  assert.deepEqual(readdirSync(moduleRoot), ['owners'], '拒绝时不得先写聚合 SDK 头');
  assert.equal(existsSync(resolve(outputRoot, 'dist', 'ts')), false, '拒绝时不得先写其他 target');
});

test('Generator 候选观察报告写入前拒绝沿 Junction 物化', (t) => {
  const tempRoot = mkRepoTempDir(root, ['generator', 'observation-write-preflight'], 'guard');
  t.after(() => cleanupRepoTempDir(root, tempRoot));
  const outputRoot = resolve(tempRoot, 'out');
  const observationRoot = resolve(outputRoot, 'reports', 'migrations', 'v2');
  const redirected = resolve(observationRoot, 'redirected-observation');
  const observationDirectory = resolve(observationRoot, 'generator-observation');
  mkdirSync(redirected, { recursive: true });
  symlinkSync(redirected, observationDirectory, process.platform === 'win32' ? 'junction' : 'dir');

  const result = runGenerator({
    moduleName: 'crypto_primitives',
    idlPath: resolve(root, 'ofsl/idl/crypto_primitives/crypto_primitives.json'),
    outputRoot,
    candidateManifest: true,
  });

  assert.ok(result.failures.some((failure) => /符号链接/u.test(failure)), result.failures.join('\n'));
  assert.deepEqual(readdirSync(redirected), [], '拒绝时不得物化观察分片');
  assert.equal(existsSync(resolve(outputRoot, 'dist')), false, '观察目录检查失败时不得先写 SDK 产物');
});

test('v2 SDK public-owner signatures close all active resource owners without physical self leakage', () => {
  assert.ok(activeModules.length >= 50, 'active generator scope drift');
  for (const moduleName of activeModules) {
    const { context, cppHeader, cppSource, tsSource } = buildV2Module(moduleName);
    for (const owner of context.publicOwnerModels.filter((model) => model.resource)) {
      assertResourceOwnerSignature(owner, cppHeader, cppSource, tsSource);
    }
    assertNoPublicEngineProjection(moduleName, cppHeader, cppSource, tsSource);
  }
});

test('v2 TypeScript SDK owner 分片对 active 集合保持稳定且所有签名仅来自 sdkSignatureModel', () => {
  assert.ok(activeModules.length >= 50, 'active generator scope drift');
  for (const moduleName of activeModules) {
    const { context, tsSource } = buildV2Module(moduleName);
    const parts = context.tsSdkOwnerParts;
    assert.deepEqual(parts.map((part) => part.owner), [...parts].map((part) => part.owner).sort(compareOrdinal),
      `${moduleName}: owner parts must use stable ordinal ordering`);
    for (const part of parts) {
      assert.match(tsSource, new RegExp(`export \\{ ${escapeRegExp(part.className)}`),
        `${moduleName}.${part.owner}: barrel must export the public owner`);
      for (const fn of part.functions) {
        const signature = fn.sdkSignatureModel;
        const prefix = signature.isStatic ? 'static ' : '';
        assert.ok(tsSource.includes(`${prefix}async ${fn.method}(${signature.tsParamList}): Promise<${signature.tsReturnType}>`),
          `${moduleName}.${part.owner}.${fn.method}: TypeScript source must consume sdkSignatureModel`);
      }
    }
  }
});

test('v2 TypeScript SDK owner 分片为 active 集合的跨 owner logical type 引用生成稳定 import', () => {
  assert.ok(activeModules.length >= 50, 'active generator scope drift');
  for (const moduleName of activeModules) {
    const { context } = buildV2Module(moduleName);
    const parts = context.tsSdkOwnerParts;
    const plannedOwners = new Map(parts.map((part) => [part.owner, part]));
    for (const part of parts) {
      const failures = [];
      const source = renderTemplate('generator/templates/ts_sdk/sdk-owner.ejs', {
        ...context,
        tsSdkOwnerPart: part,
      }, failures);
      assert.deepEqual(failures, [], `${moduleName}.${part.owner}: owner part render failures`);
      const dependencyOwners = part.typeDependencies.map((dependency) => dependency.owner);
      const bindings = buildV2PublicTypeBindings(registry, moduleName, []);
      const boundWireTypes = new Set(
        [...bindings.familyValueBindings, ...bindings.canonicalTypeBindings]
          .map((binding) => binding.wireType),
      );
      const expectedDependencies = collectExpectedTsOwnerDependencies(part, context.namedTypeModels, boundWireTypes);
      assert.deepEqual(dependencyOwners, expectedDependencies,
        `${moduleName}.${part.owner}: logical type graph dependencies must be complete`);
      assertTsOwnerPartTypeReferences(moduleName, part, source, expectedDependencies, context.namedTypeModels);
      assert.deepEqual(dependencyOwners, [...dependencyOwners].sort(compareOrdinal),
        `${moduleName}.${part.owner}: type imports must use stable ordinal ordering`);
      assert.equal(new Set(dependencyOwners).size, dependencyOwners.length,
        `${moduleName}.${part.owner}: type imports must be unique`);
      assert.ok(!dependencyOwners.includes(part.owner),
        `${moduleName}.${part.owner}: owner part must not import itself`);
      for (const dependency of part.typeDependencies) {
        assert.ok(plannedOwners.has(dependency.owner),
          `${moduleName}.${part.owner}: dependency must have a planned owner part`);
        const importPrefix = dependency.resource === true ? 'import' : 'import type';
        assert.match(source, new RegExp(`${importPrefix} \\{ ${escapeRegExp(dependency.className)} \\} from '${escapeRegExp(dependency.moduleSpecifier)}';`),
          `${moduleName}.${part.owner}: dependency import must target its planned owner part`);
      }
    }
  }
});

test('v2 TypeScript SDK 将 filesystem ReadFileOptions 机械投影为 ReadOptions', () => {
  const { context } = buildV2Module('filesystem_io');
  const part = context.tsSdkOwnerParts.find((candidate) => candidate.owner === 'filesystem_io.file.ReadRequest');
  assert.ok(part, 'filesystem_io.file.ReadRequest owner part missing');
  const failures = [];
  const source = renderTemplate('generator/templates/ts_sdk/sdk-owner.ejs', {
    ...context,
    tsSdkOwnerPart: part,
  }, failures);
  assert.deepEqual(failures, [], 'filesystem ReadRequest render failures');
  assert.match(source, /readonly options!: ReadOptions;/);
  assert.doesNotMatch(stripCanonicalTypeRegistry(source), /\bReadFileOptions\b/);
});

test('v2 TypeScript SDK owner 分片对缺失目标 fail-fast，并允许确定性的 type-only 循环', () => {
  assert.throws(() => buildTsSdkOwnerParts([{
    owner: 'fixture.Owner',
    className: 'Owner',
    tsTypeDependencies: ['fixture.Missing'],
  }]), /fixture\.Owner: TypeScript owner dependency is not planned: fixture\.Missing/);
  const cyclic = buildTsSdkOwnerParts([
    { owner: 'fixture.Alpha', className: 'Alpha', tsTypeDependencies: ['fixture.Bravo'] },
    { owner: 'fixture.Bravo', className: 'Bravo', tsTypeDependencies: ['fixture.Alpha'] },
  ]);
  assert.deepEqual(cyclic.map((part) => [part.owner, part.typeDependencies.map((dependency) => dependency.owner)]), [
    ['fixture.Alpha', ['fixture.Bravo']],
    ['fixture.Bravo', ['fixture.Alpha']],
  ]);
});

test('v2 TypeScript SDK 通过同一计划分片、barrel 与 package 清单交付 active14 owner 文件', () => {
  for (const moduleName of activeModules) {
    const module = registry.modules[moduleName];
    const { context } = buildV2Module(moduleName);
    const failures = [];
    const basePlans = planArtifacts(expandTemplates({
      moduleName,
      sdkSurface: module.sdkSurface,
      sdkTargetIds: module.sdkTargets,
      deliveryProfile: 'module',
      failures,
    }), root, failures).map((plan) => ({
      ...plan,
      moduleName,
      isV2: true,
      deliveryProfile: 'module',
    }));
    const plans = expandV2TsSdkOwnerPlans(basePlans, context, root, failures)
      .flatMap((plan) => (isV2TsSdkOwnerPlan(plan)
        ? renderV2TsSdkOwnerPlans(plan, context, failures)
        : [{
          ...plan,
          text: renderTemplate(plan.templatePath, {
            ...context,
            ...(plan.templateContext ?? {}),
          }, failures),
        }]));
    const ownerPlans = plans.filter((plan) => plan.templatePath === 'generator/templates/ts_sdk/sdk-owner.ejs'
      && plan.templateContext?.tsSdkOwnerPart?.shardMode !== 'canonical'
      && plan.templateContext?.tsSdkOwnerPart?.shardMode !== 'part');
    const canonicalJsonPlans = plans.filter((plan) => plan.templatePath === 'generator/templates/ts_sdk/sdk-owner.ejs'
      && plan.templateContext?.tsSdkOwnerPart?.shardMode === 'canonical');
    if (context.tsSdkOwnerParts.length > 0) {
      assert.equal(canonicalJsonPlans.length, 1, `${moduleName}: one shared canonical JSON type table plan`);
      assert.equal(canonicalJsonPlans[0].relativeOutputPath,
        `dist/ts/${moduleName}/owners/_internal/CanonicalJsonTypes.ts`,
        `${moduleName}: canonical JSON type table must remain in the internal owner path`);
    } else {
      assert.equal(canonicalJsonPlans.length, 0, `${moduleName}: canonical JSON type table requires owner parts`);
    }
    assert.equal(ownerPlans.length, context.tsSdkOwnerParts.length, `${moduleName}: owner part plan count drift`);
    if (ownerPlans.length === 0) {
      assert.equal(moduleName, 'foundation', 'only Foundation may use the dedicated global TS projection');
      const foundationPlan = plans.find((plan) => plan.templatePath === 'generator/templates/foundation/Foundation.ts.ejs');
      const secureRandomPlan = plans.find((plan) => plan.templatePath === 'generator/templates/foundation/SecureRandom.ts.ejs');
      const foundationPackage = plans.find((plan) => plan.templatePath === 'generator/templates/foundation/package.json.ejs');
      assert.match(foundationPlan?.text ?? '', /export \{ SecureRandom \} from '\.\/SecureRandom';/,
        'Foundation barrel must re-export the canonical SecureRandom module');
      assert.match(secureRandomPlan?.relativeOutputPath ?? '', /^dist\/ts\/foundation\/SecureRandom\.ts$/u,
        'SecureRandom must use its same-name canonical file');
      assert.match(secureRandomPlan?.text ?? '', /export class SecureRandom[\s\S]*static async fill\(buffer: Uint8Array\): Promise<void>/,
        'canonical SecureRandom file must retain the public class and fill method');
      assert.match(secureRandomPlan?.text ?? '', /ofsn_random_fill/,
        'SecureRandom must keep its existing CSPRNG runtime call');
      assert.match(foundationPackage?.text ?? '', /"SecureRandom\.ts"/,
        'Foundation package files must include the canonical source');
      assert.match(foundationPackage?.text ?? '', /"@openfsn\/ofsl-runtime":/,
        'Foundation package must retain its runtime dependency');
      assert.match(foundationPackage?.text ?? '', /"\.\/api":\s*"\.\/docs\/api\/base\.api\.json"/u,
        'Foundation 包的 API export 必须指向配置的 catalog 路径');
      assert.match(foundationPackage?.text ?? '', /"docs\/api"/u,
        'Foundation 包 files 必须收录配置的 catalog 目录');
      assert.doesNotMatch(foundationPackage?.text ?? '', /"owners"/, 'Foundation header-only package must not declare nonexistent owner parts');
      assert.deepEqual(failures, [], `${moduleName}: Foundation v2 projection failures`);
      continue;
    }
    assert.deepEqual(ownerPlans.map((plan) => plan.relativeOutputPath), context.tsSdkOwnerParts
      .map((part) => `dist/ts/${moduleName}/${part.relativePath}`), `${moduleName}: owner part plan must preserve model order`);
    assert.ok(ownerPlans.every((plan) => /^dist\/ts\/[^/]+\/owners\/(?:[A-Za-z0-9_]+\/)*[A-Z][A-Za-z0-9_]*\.ts$/u.test(plan.relativeOutputPath)),
      `${moduleName}: owner part path must remain package-contained`);
    validateV2TsSdkArtifactSizes(plans, failures);
    const packagePlan = plans.find((plan) => plan.templatePath === 'generator/templates/ts_sdk/package.json.ejs');
    const packageMetadata = JSON.parse(packagePlan.text);
    assert.equal(packageMetadata.openfsn.sdkLayout, 'owner-parts', `${moduleName}: 包应声明结构，不能写死验收状态`);
    assert.equal(Object.hasOwn(packageMetadata.openfsn, 'v2Status'), false, `${moduleName}: 验收状态由真实交付证据表达`);
    const tsconfigPlan = plans.find((plan) => plan.templatePath === 'generator/templates/ts_sdk/tsconfig.json.ejs');
    assert.match(packagePlan?.text ?? '', /"owners"/, `${moduleName}: package must include owner parts`);
    assert.match(tsconfigPlan?.text ?? '', /"\*\*\/\*\.ts"/, `${moduleName}: TypeScript build must include owner parts`);
    assert.deepEqual(failures, [], `${moduleName}: v2 TypeScript owner sharding failures`);
  }
});

test('v2 SDK public-owner signatures keep Random, SecureRandom, and RandomSequence semantics distinct', () => {
  const { context, cppHeader, cppSource, tsSource } = buildV2Module('deterministic_random');
  const sequence = requireOwner(context, 'deterministic_random.RandomSequence');
  const random = requireOwner(context, 'deterministic_random.Random');
  const expected = [
    ['RandomSequence', 'create', true, 'uint64_t seed, ::openfsn::deterministic_random::DeterministicRandomAlgorithm algorithm', 'seed: bigint, algorithm: DeterministicRandomAlgorithm'],
    ['RandomSequence', 'next', false, '', ''],
    ['RandomSequence', 'fillBytes', false, 'uint64_t length', 'length: bigint'],
    ['RandomSequence', 'algorithm', false, '', ''],
    ['RandomSequence', 'dispose', false, '', ''],
    ['Random', 'derive', true, 'uint64_t seed', 'seed: bigint'],
  ];
  const byOwner = new Map([
    ['RandomSequence', sequence],
    ['Random', random],
  ]);
  for (const [ownerName, method, isStatic, cppParameters, tsParameters] of expected) {
    const fn = byOwner.get(ownerName).functions.find((candidate) => candidate.method === method);
    assert.ok(fn, `${ownerName}.${method}: missing public SDK method`);
    const signature = fn.sdkSignatureModel;
    assert.equal(signature.isStatic, isStatic, `${ownerName}.${method}: static owner projection drift`);
    assert.equal(signature.cppParamList, cppParameters, `${ownerName}.${method}: C++ parameters drift`);
    assert.equal(signature.tsParamList, tsParameters, `${ownerName}.${method}: TypeScript parameters drift`);
  }
  assert.match(cppHeader, /class RandomSequence final/);
  assert.match(cppSource, /inline ::openfsn::Result<uint64_t> RandomSequence::next\(\) noexcept/);
  assert.match(tsSource, /async next\(\): Promise<bigint>/);
  assert.match(tsSource, /static async derive\(seed: bigint\): Promise<bigint>/);
  assertNoPublicEngineProjection('deterministic_random', cppHeader, cppSource, tsSource);
});
