// WHY：NodeNext barrel 使用 .js specifier，必须由唯一 TypeScript 编译步骤闭合 owner 分片。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { resolveEmitJobs, runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import {
  listActiveModuleNames,
  loadModulesRegistry,
  resolveModuleBinaryUnit,
} from '../../scripts/generator/load-sdk-targets.mjs';
import { parseOutputLayout } from '../../scripts/sdk/sdk-packages.mjs';
import {
  readV2TsSdkRuntimeArtifactPlan,
  reconcileV2TsSdkArtifacts,
  validateV2TsSdkRuntimeArtifacts,
} from '../../scripts/generator/lib/ts-sdk-sharding.mjs';
import {
  compileTypeScriptSdkPackage,
  createPreferredTypeScriptEnvironment,
  createTypeScriptCompilationBatch,
  loadManagedTypeScript,
  resolveSdkBuildModuleNames,
  resolveTypeScriptSdkCompilerOptions,
  synchronizeTypeScriptSdkPackageDependencies,
} from '../../scripts/sdk/build-sdk.mjs';
import { expectedMaterializedPaths as expectedSdkMaterializedPaths } from '../../scripts/sdk/materialize-delivery.mjs';
import { findOfslPackage, loadOfslPackagePlan, ofslNpmDependencies } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import {
  createOfslOutputLayoutBinding,
  OFSL_OUTPUT_LAYOUT_BINDING_ENV,
  resolveOfslLayoutPath,
  resolveOfslOutputLayout,
} from '../../scripts/lib/ofsl-output-layout.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const outputLayout = parseOutputLayout([], { rootDir: repoRoot, defaultOutputTarget: 'web' });
const generatedPath = (logicalPath) => resolveOfslLayoutPath(outputLayout, logicalPath);

let fixtureCompilation;

function fixtureCompilerOptions() {
  if (!fixtureCompilation) {
    const { toolchain } = createPreferredTypeScriptEnvironment({ root: repoRoot });
    const typescriptApi = loadManagedTypeScript(toolchain.typescriptRoot);
    // 与正式 SDK CLI 一样，一个 worker 共用受管工具身份与标准库解析批次。
    fixtureCompilation = {
      toolchain,
      typescriptApi,
      compilationBatch: createTypeScriptCompilationBatch({ typescriptApi }),
    };
  }
  return fixtureCompilation;
}

test('v2 SDK 编译默认覆盖 modules.json active，--all-modules 保留完整 compatibility 物化入口', () => {
  // 从 modules.json 派生集合，避免新增模块时维护数量与 compatibility 魔数。
  const registry = loadModulesRegistry();
  const registeredModules = Object.keys(registry.modules ?? {}).sort();
  const activeFailures = [];
  const activeModules = listActiveModuleNames(activeFailures);
  const defaultModules = resolveSdkBuildModuleNames([], activeFailures);
  const allModules = resolveSdkBuildModuleNames(['--all-modules']);
  assert.deepEqual(defaultModules, activeModules);
  assert.deepEqual(activeFailures, []);
  assert.deepEqual(allModules, registeredModules);
  assert.equal(defaultModules.length, activeModules.length);
  assert.equal(allModules.length, registeredModules.length);
  const nonActiveModules = registeredModules.filter((moduleName) => !activeModules.includes(moduleName));
  assert.ok(nonActiveModules.length > 0, 'modules.json 必须保留至少一个非 active compatibility 模块');
  assert.deepEqual(
    allModules.filter((moduleName) => !defaultModules.includes(moduleName)),
    nonActiveModules,
  );
});

test('staged Network unit 仅在显式 profile 编译，仍复用唯一 TypeScript SDK 派生链', () => {
  const failures = [];
  assert.deepEqual(resolveSdkBuildModuleNames(['--module', 'network_http'], failures), ['network_http']);
  assert.deepEqual(failures, []);
});

test('Network family consumer 编译通过 canonical package specifier 解析唯一 owner TS 入口', (t) => {
  const fixture = createGeneratedOutputFixture(['network_dns', 'network_capability']);
  t.after(() => cleanupRepoTempDir(repoRoot, fixture.root));
  const sourceRoot = resolve(fixture.generatedRoot, 'ts', 'network_dns');
  const ownerEntry = resolve(fixture.generatedRoot, 'ts', 'network_capability', 'Network.ts');
  const options = resolveTypeScriptSdkCompilerOptions({
    root: repoRoot,
    sourceRoot,
    generatedRoot: fixture.generatedRoot,
  });
  assert.deepEqual(options, {
    paths: {
      '@openfsn/ofsl-network': [ownerEntry.replaceAll('\\', '/')],
    },
  });
  assert.deepEqual(withOutputLayoutBinding(fixture.layout, () => resolveTypeScriptSdkCompilerOptions({
    root: repoRoot,
    sourceRoot,
  })), options, '省略 generatedRoot 时必须由 Source 配置派生同一物理路径');
  assert.equal(resolveTypeScriptSdkCompilerOptions({
    root: repoRoot,
    sourceRoot: resolve(fixture.generatedRoot, 'ts', 'network_capability'),
    generatedRoot: fixture.generatedRoot,
  }), undefined);
});

test('Network extension SDK 将 canonical owner package 写入正式依赖', (t) => {
  const packagePlan = loadOfslPackagePlan({ rootDir: repoRoot });
  const extension = findOfslPackage(packagePlan, 'unit:network_http');
  const runtime = findOfslPackage(packagePlan, 'support:runtime');
  const owner = findOfslPackage(packagePlan, 'composition:network');
  const expectedDependencies = {
    '@openfsn/ofsl-runtime': runtime.version,
    '@openfsn/ofsl-network': owner.version,
  };
  assert.deepEqual(ofslNpmDependencies(packagePlan, extension), expectedDependencies);
  const fixture = createGeneratedOutputFixture(['network_http']);
  t.after(() => cleanupRepoTempDir(repoRoot, fixture.root));
  assert.deepEqual(
    JSON.parse(readFileSync(resolve(fixture.generatedRoot, 'ts', 'network_http', 'package.json'), 'utf8')).dependencies,
    expectedDependencies,
  );
  const directory = mkdtempSync(resolve(repoRoot, 'temp', 'network-extension-dependency-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(resolve(directory, 'package.json'), JSON.stringify({
    name: '@openfsn/ofsl-network-http',
    version: extension.version,
    dependencies: { '@openfsn/ofsl-runtime': runtime.version },
  }), 'utf8');
  const dependencies = synchronizeTypeScriptSdkPackageDependencies({
    directory,
    compilerOptions: { paths: { '@openfsn/ofsl-network': ['owner.ts'] } },
  });
  assert.deepEqual(dependencies, ['@openfsn/ofsl-network']);
  assert.deepEqual(JSON.parse(readFileSync(resolve(directory, 'package.json'), 'utf8')).dependencies, expectedDependencies);
});

test('v2 C++ SDK direct buffer 首次探测接受规范的 BUFFER_TOO_SMALL', (t) => {
  const fixture = createGeneratedOutputFixture(['network_websocket']);
  t.after(() => cleanupRepoTempDir(repoRoot, fixture.root));
  const runtimeBase = readFileSync(
    resolve(repoRoot, 'cpp', 'runtime', 'ofsn_cpp_sdk_base.hpp'),
    'utf8',
  );
  const emitter = readFileSync(
    resolve(repoRoot, 'scripts', 'generator', 'lib', 'emit-context-sdk-v2-cpp-methods.mjs'),
    'utf8',
  );
  const generated = readFileSync(
    resolve(fixture.generatedRoot, 'cpp_sdk', 'network_websocket', 'owners', 'WebSocketConnection.hpp'),
    'utf8',
  );
  assert.match(runtimeBase, /st != OFSN_OK && st != OFSN_ERR_BUFFER_TOO_SMALL/u,
    'v3 Header-Only 共享底座必须接受首次长度探测返回 BUFFER_TOO_SMALL');
  assert.match(emitter, /::openfsn::detail::callBytesOutput\(/u,
    'Generator 必须通过共享两阶段缓冲协议发射 direct buffer 输出');
  assert.match(generated, /::openfsn::detail::callBytesOutput\(/u,
    '正式 WebSocket Header-Only C++ SDK 必须继承该两阶段缓冲协议');
  assert.equal(existsSync(resolve(fixture.generatedRoot, 'cpp_sdk', 'network_websocket', 'WebSocket.part-000.cpp')), false,
    'v3 Header-Only 模式不得再生成 WebSocket.part-000.cpp');
});

test('active v2 barrel 的 owner runtime import 必须有同源 TS/JS/d.ts 产物', () => {
  const registry = loadModulesRegistry();
  const failures = [];
  for (const moduleName of listActiveModuleNames()) {
    const surface = registry.modules[moduleName].sdkSurface;
    const directory = generatedPath(`dist/ts/${moduleName}`);
    const artifactPlan = validateV2TsSdkRuntimeArtifacts(directory, failures);
    const packageJson = JSON.parse(readFileSync(resolve(directory, 'package.json'), 'utf8'));
    if (packageJson.openfsn?.sdkLayout !== 'owner-parts') continue;
    assert.ok(artifactPlan, `${moduleName}: v2 runtime artifact plan missing`);
    assert.equal(packageJson.exports['.'].default, `./${surface}.js`);
    assert.equal(packageJson.exports['.'].types, `./${surface}.d.ts`);
    assert.equal(packageJson.files.includes('owners'), artifactPlan.ownerParts.length !== 0,
      `${moduleName}: package owners declaration must match the shared barrel runtime import plan`);
    if (moduleName !== 'foundation') {
      const wasmAssetName = resolveModuleBinaryUnit(moduleName, { registry });
      assert.equal(packageJson.files.includes(`${wasmAssetName}.wasm`), true,
        `${moduleName}: v2 package 必须包含 WASM binary`);
      assert.equal(packageJson.files.includes(`${wasmAssetName}.wasm.js`), true,
        `${moduleName}: v2 package 必须包含 WASM glue`);
    }
    for (const ownerPart of artifactPlan.ownerParts) {
      assertOwnerArtifactTriples(ownerPart);
    }
  }
  assert.deepEqual(failures, []);
});

test('network_http owner 声明由当前计划、命名空间路径与受管 TypeScript 编译闭合', () => {
  const fixture = createGeneratedOutputFixture(['network_http', 'network_capability']);
  const { root } = fixture;
  try {
    const generatedRoot = fixture.generatedRoot;
    const moduleName = 'network_http';
    const module = loadModulesRegistry().modules[moduleName];
    const failures = [];
    const context = buildEmitContext({
      idl: JSON.parse(readFileSync(resolve(repoRoot, module.idl), 'utf8')),
      requestedModuleName: moduleName,
      sdkSurface: module.sdkSurface,
      sdkTargetIds: module.sdkTargets,
      deliveryProfile: 'module',
      coreBinding: module.coreBinding,
      packageLicense: fixture.layout.config.license,
      apiPath: fixture.layout.config.api,
    }, failures);
    assert.deepEqual(failures, [], 'fresh network_http Generator context failures');
    const ownerPlan = fixture.result.artifactPlans.find((plan) => plan.relativeOutputPath
      .replaceAll('\\', '/') === `dist/ts/${moduleName}/owners/HTTP.ts`);
    assert.ok(ownerPlan, '正式 Generator 必须计划 network_http HTTP owner source');
    assert.equal(ownerPlan.templatePath.replaceAll('\\', '/'), 'generator/templates/ts_sdk/sdk-owner.ejs');
    const sourceRoot = resolve(generatedRoot, 'ts', moduleName);
    const outputRoot = resolve(root, 'package');
    const ownerModel = context.tsSdkOwnerParts.find((part) => part.className === 'HTTP');
    assert.equal(ownerModel?.relativePath, 'owners/HTTP.ts');
    const sourceOwner = resolve(sourceRoot, ownerModel.relativePath);
    assert.equal(existsSync(sourceOwner), true, '正式 Generator 必须物化 network_http owner source');
    const sourceBefore = readFileSync(sourceOwner, 'utf8');
    const result = compileTypeScriptSdkPackage({
      ...fixtureCompilerOptions(),
      root: repoRoot,
      sourceRoot,
      outputRoot,
      generatedRoot,
    });
    const compileFailures = [];
    const plan = validateV2TsSdkRuntimeArtifacts(outputRoot, compileFailures);
    assert.ok(plan, 'network_http 必须解析为 v2 TypeScript runtime artifact plan');
    const owner = plan.ownerParts.find((part) => part.importSpecifier === './owners/HTTP');
    assert.ok(owner, 'network_http owner 必须出现在 runtime artifact plan');
    assertOwnerArtifactTriples(owner);
    const dependencyDeclarations = owner.artifacts.filter((path) => path.endsWith('.d.ts')
      && path !== `owners/${owner.stem}.d.ts`);
    assert.ok(dependencyDeclarations.length > 0, 'network_http owner 的声明闭包必须包含直接 owner 之外的类型依赖');
    for (const declarationPath of owner.artifacts.filter((path) => path.endsWith('.d.ts'))) {
      assert.ok(readFileSync(resolve(outputRoot, declarationPath), 'utf8').trim().length > 0,
        `network_http owner declaration must be readable and nonempty: ${declarationPath}`);
    }
    assert.equal(result.outputRoot, outputRoot);
    assert.deepEqual(compileFailures, []);
    assert.equal(readFileSync(sourceOwner, 'utf8'), sourceBefore,
      '隔离 profile 编译不得手改或回填 generated dist source');
  } finally {
    cleanupRepoTempDir(repoRoot, root);
  }
});

test('extensionless TS owner imports emit NodeNext and Bundler compatible package declarations', () => {
  const root = mkRepoTempDir(repoRoot, ['sdk-declaration-node-resolution'], 'fixture');
  try {
    const sourceRoot = resolve(root, 'sdk-source');
    const consumerRoot = resolve(root, 'consumer');
    const outputRoot = resolve(consumerRoot, 'node_modules', '@openfsn', 'ofsl-declaration-fixture');
    const sourceEntry = "export { Directory } from './owners/Directory';\nexport type { Entry } from './owners/Entry';\n";
    mkdirSync(resolve(sourceRoot, 'ts', 'owners'), { recursive: true });
    mkdirSync(resolve(consumerRoot, 'src'), { recursive: true });
    mkdirSync(dirname(outputRoot), { recursive: true });
    writeFileSync(resolve(sourceRoot, 'package.json'), JSON.stringify({
      name: '@openfsn/ofsl-declaration-fixture',
      type: 'module',
      openfsn: { sdkLayout: 'owner-parts' },
      exports: {
        '.': {
          'openfsn-src': './ts/Filesystem.ts',
          default: { types: './types/default/Filesystem.d.ts', default: './js/Filesystem.js' },
        },
      },
    }, null, 2), 'utf8');
    writeFileSync(resolve(sourceRoot, 'tsconfig.json'), JSON.stringify({
      compilerOptions: {
        target: 'ES2022',
        module: 'ES2022',
        moduleResolution: 'Bundler',
        declaration: true,
        rootDir: 'ts',
        outDir: 'js',
        declarationDir: 'types/default',
        strict: true,
        types: [],
      },
      include: ['ts/**/*.ts'],
    }, null, 2), 'utf8');
    writeFileSync(resolve(sourceRoot, 'ts/Filesystem.ts'), sourceEntry, 'utf8');
    writeFileSync(resolve(sourceRoot, 'ts/owners/Directory.ts'), [
      "import type { Entry } from './Entry';",
      'export class Directory { readonly entries!: Entry[]; }',
      '',
    ].join('\n'), 'utf8');
    writeFileSync(resolve(sourceRoot, 'ts/owners/Entry.ts'), 'export interface Entry { name: string; }\n', 'utf8');

    compileTypeScriptSdkPackage({ ...fixtureCompilerOptions(), sourceRoot, outputRoot });

    assert.equal(readFileSync(resolve(outputRoot, 'ts/Filesystem.ts'), 'utf8'), sourceEntry,
      'ts/ source barrel remains unchanged and extensionless');
    assert.match(readFileSync(resolve(outputRoot, 'types/default/Filesystem.d.ts'), 'utf8'),
      /from ['"]\.\/owners\/Directory\.js['"]/u);
    assert.match(readFileSync(resolve(outputRoot, 'types/default/Filesystem.d.ts'), 'utf8'),
      /from ['"]\.\/owners\/Entry\.js['"]/u);
    assert.match(readFileSync(resolve(outputRoot, 'types/default/owners/Directory.d.ts'), 'utf8'),
      /from ['"]\.\/Entry\.js['"]/u);
    assert.match(readFileSync(resolve(outputRoot, 'js/Filesystem.js'), 'utf8'),
      /from ['"]\.\/owners\/Directory\.js['"]/u);

    writeFileSync(resolve(consumerRoot, 'package.json'), JSON.stringify({ type: 'module' }), 'utf8');
    writeFileSync(resolve(consumerRoot, 'src/index.ts'),
      "import type { Directory } from '@openfsn/ofsl-declaration-fixture';\nexport type ConsumerDirectory = Directory;\n", 'utf8');
    const tsc = resolve(repoRoot, 'node_modules/typescript/bin/tsc');
    for (const [name, module, moduleResolution] of [
      ['nodenext', 'NodeNext', 'NodeNext'],
      ['bundler', 'ESNext', 'Bundler'],
    ]) {
      const configPath = resolve(consumerRoot, `tsconfig.${name}.json`);
      writeFileSync(configPath, JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module,
          moduleResolution,
          strict: true,
          noEmit: true,
          skipLibCheck: false,
          types: [],
        },
        include: ['src'],
      }, null, 2), 'utf8');
      const result = spawnSync(process.execPath, [tsc, '--project', configPath, '--pretty', 'false'], {
        cwd: consumerRoot,
        encoding: 'utf8',
        windowsHide: true,
      });
      assert.equal(result.error, undefined, `${name} tsc launch failed: ${result.error?.message ?? ''}`);
      assert.equal(result.status, 0, `${name} consumer typecheck failed:\n${result.stdout}\n${result.stderr}`);
    }
  } finally {
    cleanupRepoTempDir(repoRoot, root);
  }
});

test('materialized SDK 清单必须包含 v2 owner 分片，支撑浏览器 ESM import', (t) => {
  const fixture = createGeneratedOutputFixture(['numeric']);
  t.after(() => cleanupRepoTempDir(repoRoot, fixture.root));
  const paths = expectedSdkMaterializedPaths({
    rootDir: repoRoot,
    moduleNames: ['numeric'],
    sourceRoot: repoRoot,
    generatedRoot: fixture.generatedRoot,
  });
  for (const path of [
    'modules/numeric/ts/src/owners/NumericArithmetic.ts',
    'modules/numeric/ts/dist/owners/NumericArithmetic.js',
    'modules/numeric/ts/dist/owners/NumericArithmetic.d.ts',
    'modules/numeric/js/owners/NumericArithmetic.js',
  ]) {
    assert.equal(paths.includes(path), true, `missing materialized owner artifact: ${path}`);
  }
  assert.equal(paths.includes('modules/numeric/js/owners/NumericArithmetic.d.ts'), false, 'js/ 槽位不得包含 owner .d.ts');
});

test('v2 owner runtime artifact 缺失报告包含 unit、import 与规范化路径', () => {
  const root = mkdtempSync(resolve(repoRoot, 'temp', 'v2-owner-runtime-plan-'));
  try {
    const directory = resolve(root, 'dist', 'ts', 'example');
    const owners = resolve(directory, 'owners');
    mkdirSync(owners, { recursive: true });
    writeFileSync(resolve(directory, 'package.json'), JSON.stringify({
      openfsn: { sdkLayout: 'owner-parts' },
      exports: { '.': { 'openfsn-src': './Example.ts' } },
    }), 'utf8');
    writeFileSync(resolve(directory, 'Example.ts'), "export { Current } from './owners/001-example_Current.js';\n", 'utf8');
    for (const path of ['Example.js', 'Example.d.ts', 'owners/001-example_Current.ts', 'owners/001-example_Current.js']) {
      writeFileSync(resolve(directory, path), '', 'utf8');
    }
    const failures = [];
    const plan = readV2TsSdkRuntimeArtifactPlan(directory, failures);
    assert.ok(plan, 'example runtime artifact plan missing');
    validateV2TsSdkRuntimeArtifacts(directory, failures);
    assert.deepEqual(failures, ['unit=example import=./owners/001-example_Current.js missing=owners/001-example_Current.d.ts']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('v2 owner runtime artifact plan 的 unit 只来自已解析 package directory', () => {
  const root = mkdtempSync(resolve(repoRoot, 'temp', 'v2-owner-runtime-unit-'));
  try {
    const rows = [
      { directoryName: 'example', packageName: '@openfsn/not-the-unit', expectedUnit: 'example' },
      { directoryName: 'missing-source', packageName: '@openfsn/example', expectedUnit: 'missing-source' },
    ];
    for (const row of rows) {
      const directory = resolve(root, row.directoryName);
      writeV2RuntimePlanFixture(directory, row.packageName);
      const failures = [];
      const plan = readV2TsSdkRuntimeArtifactPlan(directory, failures);
      assert.ok(plan, `${row.directoryName}: runtime artifact plan missing`);
      assert.deepEqual(failures, []);
      assert.equal(plan.unit, row.expectedUnit, `${row.directoryName}: unit 必须来自唯一 plan directory`);
      const validatedPlan = validateV2TsSdkRuntimeArtifacts(directory, failures);
      assert.ok(validatedPlan, `${row.directoryName}: validated runtime artifact plan missing`);
      assert.deepEqual(failures, []);
      assert.deepEqual(validatedPlan.ownerParts.map(({ importSpecifier, artifacts }) => ({ importSpecifier, artifacts })), [{
        importSpecifier: './owners/001-example_Alpha.js',
        artifacts: ownerArtifactPaths([
          'owners/001-example_Alpha',
          'owners/001-example_AlphaDependency',
        ]),
      }], `${row.directoryName}: type-only owner dependency 必须进入精确闭包并为每项生成 TS/JS/d.ts`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('隔离 TypeScript SDK 编译复用受管链，owner 产物不泄漏 checkout 且缺失 fail-fast', () => {
  const root = mkRepoTempDir(repoRoot, ['tests', 'v2-owner-isolated-sdk'], 'fixture');
  try {
    const source = resolve(root, 'source');
    const output = resolve(root, 'consumer');
    writeV2SdkFixture(source, { missingOwnerSource: false });
    const result = compileTypeScriptSdkPackage({ ...fixtureCompilerOptions(), sourceRoot: source, outputRoot: output });
    assert.equal(result.outputRoot, output);
    const failures = [];
    const plan = validateV2TsSdkRuntimeArtifacts(output, failures);
    assert.ok(plan, 'isolated v2 runtime artifact plan missing');
    assert.equal(plan.ownerParts.length, 2, 'fixture must exercise a multi-owner barrel');
    assert.deepEqual(failures, []);
    for (const path of [
      'Example.js', 'Example.d.ts',
      'owners/alpha/Alpha.ts', 'owners/alpha/Alpha.js', 'owners/alpha/Alpha.d.ts',
      'owners/beta/Beta.ts', 'owners/beta/Beta.js', 'owners/beta/Beta.d.ts',
    ]) {
      const text = readFileSync(resolve(output, path), 'utf8').replaceAll('\\', '/');
      assert.equal(text.includes(repoRoot.replaceAll('\\', '/')), false, `isolated output leaks checkout path: ${path}`);
    }
    assert.throws(
      () => compileTypeScriptSdkPackage({ sourceRoot: source, outputRoot: resolve(repoRoot, 'dist', 'ts', 'isolated-invalid') }),
      /隔离 TypeScript SDK output root 必须位于 repo\/temp/,
      'isolated compiler output must remain under repo/temp',
    );

    const missingSource = resolve(root, 'missing-source');
    writeV2SdkFixture(missingSource, { missingOwnerSource: true });
    assert.throws(
      () => compileTypeScriptSdkPackage({ ...fixtureCompilerOptions(), sourceRoot: missingSource, outputRoot: missingSource }),
      /v2 TypeScript SDK owner source missing=owners\/alpha\/Alpha\.ts/,
      'unique compiler chain must reject a missing owner source before compiling its runtime closure',
    );
  } finally {
    cleanupRepoTempDir(repoRoot, root);
  }
});

test('SDK 删除防护保留空目录暂存、嵌套入口与同根重复编译', () => {
  const root = mkRepoTempDir(repoRoot, ['plan0042-deletion-forensics-20261015', 'safety-fix', 'fixtures'], 'nested-entry');
  const source = resolve(root, 'source');
  const output = resolve(root, 'output');
  mkdirSync(resolve(source, 'nested'), { recursive: true });
  mkdirSync(output);
  writeFileSync(resolve(source, 'nested/Entry.ts'), 'export class Entry {}\n', 'utf8');
  writeFileSync(resolve(source, 'tsconfig.json'), JSON.stringify({
    compilerOptions: { target: 'ES2022', module: 'NodeNext', declaration: true, types: [] },
    include: ['**/*.ts'],
  }), 'utf8');
  writeFileSync(resolve(source, 'package.json'), JSON.stringify({
    type: 'module', exports: { '.': { 'openfsn-src': './nested/Entry.ts' } },
  }), 'utf8');
  compileTypeScriptSdkPackage({ ...fixtureCompilerOptions(), sourceRoot: source, outputRoot: output });
  for (const suffix of ['js', 'd.ts']) {
    assert.match(readFileSync(resolve(output, `nested/Entry.${suffix}`), 'utf8'), /class Entry/);
  }
  const existingJs = readFileSync(resolve(output, 'nested/Entry.js'));
  compileTypeScriptSdkPackage({ ...fixtureCompilerOptions(), sourceRoot: output, outputRoot: output });
  assert.deepEqual(readFileSync(resolve(output, 'nested/Entry.js')), existingJs);
});

test('SDK 删除防护在任何写入前拒绝链接、未知输出及非法入口并保留原始字节', async (t) => {
  const cases = [
    'output-parent', 'output-link', 'source-link', 'node_modules', '@openfsn', 'ofsl-runtime',
    'occupied-output', 'missing-tsconfig', 'entry-escape', 'package-entry-escape', 'entry-link', 'derived-link',
  ];
  for (const scenario of cases) {
    await t.test(scenario, () => {
      const root = mkRepoTempDir(repoRoot, ['plan0042-deletion-forensics-20261015', 'safety-fix', 'fixtures'], scenario);
      let source = resolve(root, 'source');
      let output = source;
      let entryTsFile;
      writeV2SdkFixture(source, { missingOwnerSource: false });
      const preserved = new Map();
      const remember = (path, bytes) => {
        mkdirSync(dirname(path), { recursive: true });
        if (bytes !== undefined) writeFileSync(path, bytes);
        preserved.set(path, readFileSync(path));
      };
      for (const path of ['Example.ts', 'tsconfig.json', 'package.json']) remember(resolve(source, path));
      remember(resolve(source, 'Example.js'), Buffer.from('原有 JS\r\n'));
      remember(resolve(source, 'Example.d.ts'), Buffer.from('原有声明\r\n'));
      const link = (target, path) => {
        mkdirSync(dirname(path), { recursive: true });
        symlinkSync(target, path, 'junction');
      };
      if (scenario === 'output-parent') {
        link(root, resolve(root, 'alias'));
        output = resolve(root, 'alias', 'source');
      } else if (scenario === 'output-link') {
        output = resolve(root, 'alias');
        link(source, output);
      } else if (scenario === 'source-link') {
        link(source, resolve(root, 'alias'));
        source = resolve(root, 'alias');
        output = source;
      } else if (['node_modules', '@openfsn', 'ofsl-runtime'].includes(scenario)) {
        const owner = resolve(root, 'runtime-owner');
        const victim = scenario === 'ofsl-runtime' ? owner : resolve(owner, 'ofsl-runtime');
        for (let index = 0; index < 16; index += 1) remember(resolve(victim, `${index}.txt`), Buffer.from(`源码 ${index}\r\n`));
        if (scenario === 'node_modules') {
          mkdirSync(resolve(owner, '@openfsn'), { recursive: true });
          remember(resolve(owner, '@openfsn/ofsl-runtime/dirty.txt'), Buffer.from('runtime 源字节\r\n'));
        }
        link(owner, resolve(source, 'node_modules', ...(scenario === 'node_modules' ? [] : ['@openfsn']), ...(scenario === 'ofsl-runtime' ? ['ofsl-runtime'] : [])));
      } else if (scenario === 'occupied-output' || scenario === 'missing-tsconfig') {
        output = resolve(root, 'other-worktrees');
        remember(resolve(output, 'worktree-a/dirty.txt'), Buffer.from('未提交 A\r\n'));
        remember(resolve(output, 'worktree-b/dirty.txt'), Buffer.from('未提交 B\r\n'));
        if (scenario === 'missing-tsconfig') {
          rmSync(resolve(source, 'tsconfig.json'));
          preserved.delete(resolve(source, 'tsconfig.json'));
        }
      } else if (scenario === 'entry-escape' || scenario === 'package-entry-escape') {
        remember(resolve(root, 'outside.js'), Buffer.from('外部 JS\r\n'));
        remember(resolve(root, 'outside.d.ts'), Buffer.from('外部声明\r\n'));
        if (scenario === 'entry-escape') entryTsFile = '../outside.ts';
        else {
          const path = resolve(source, 'package.json');
          const pkg = JSON.parse(readFileSync(path, 'utf8'));
          pkg.exports['.']['openfsn-src'] = './../outside.ts';
          remember(path, JSON.stringify(pkg));
        }
      } else if (scenario === 'entry-link') {
        const target = resolve(root, 'entry-owner');
        remember(resolve(target, 'Entry.ts'), Buffer.from('export {};\n'));
        remember(resolve(target, 'Entry.js'), Buffer.from('外部入口\r\n'));
        link(target, resolve(source, 'nested'));
        entryTsFile = 'nested/Entry.ts';
      } else {
        const target = resolve(root, 'derived-owner');
        remember(resolve(target, 'dirty.txt'), Buffer.from('派生路径目标\r\n'));
        rmSync(resolve(source, 'Example.js'));
        preserved.delete(resolve(source, 'Example.js'));
        link(target, resolve(source, 'Example.js'));
      }
      let failure;
      try { compileTypeScriptSdkPackage({ sourceRoot: source, outputRoot: output, entryTsFile }); }
      catch (error) { failure = error; }
      for (const [path, bytes] of preserved) {
        assert.equal(existsSync(path), true, `${scenario}: 原文件被删除：${path}`);
        assert.deepEqual(readFileSync(path), bytes, `${scenario}: 原文件字节改变：${path}`);
      }
      assert.ok(failure, `${scenario}: 危险调用必须拒绝`);
      assert.match(failure.message, /拒绝|不得|缺少 tsconfig|入口/);
    });
  }
});

function writeV2SdkFixture(directory, { missingOwnerSource }) {
  const alphaDirectory = resolve(directory, 'owners', 'alpha');
  const betaDirectory = resolve(directory, 'owners', 'beta');
  mkdirSync(alphaDirectory, { recursive: true });
  mkdirSync(betaDirectory, { recursive: true });
  writeFileSync(resolve(directory, 'package.json'), JSON.stringify({
    name: '@openfsn/example',
    type: 'module',
    openfsn: { sdkLayout: 'owner-parts' },
    exports: { '.': { 'openfsn-src': './Example.ts' } },
  }, null, 2), 'utf8');
  writeFileSync(resolve(directory, 'tsconfig.json'), JSON.stringify({
    compilerOptions: {
      target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext', declaration: true, strict: true, types: [],
    },
    include: ['**/*.ts'],
  }, null, 2), 'utf8');
  writeFileSync(resolve(directory, 'Example.ts'), [
    "export { Alpha } from './owners/alpha/Alpha.js';",
    "export { Beta } from './owners/beta/Beta.js';",
    '',
  ].join('\n'), 'utf8');
  if (missingOwnerSource) {
    writeFileSync(resolve(alphaDirectory, 'Alpha.d.ts'), 'export declare class Alpha {}\n', 'utf8');
  } else {
    writeFileSync(resolve(alphaDirectory, 'Alpha.ts'), "import type { Beta } from '../beta/Beta.js';\nexport class Alpha { value!: Beta; }\n", 'utf8');
  }
  writeFileSync(resolve(betaDirectory, 'Beta.ts'), 'export class Beta {}\n', 'utf8');
}

function writeV2RuntimePlanFixture(directory, packageName) {
  const owners = resolve(directory, 'owners');
  mkdirSync(owners, { recursive: true });
  writeFileSync(resolve(directory, 'package.json'), JSON.stringify({
    name: packageName,
    type: 'module',
    openfsn: { sdkLayout: 'owner-parts' },
    exports: { '.': { 'openfsn-src': './Example.ts' } },
  }, null, 2), 'utf8');
  writeFileSync(resolve(directory, 'Example.ts'), "export { Alpha } from './owners/001-example_Alpha.js';\n", 'utf8');
  writeFileSync(resolve(directory, 'Example.js'), '', 'utf8');
  writeFileSync(resolve(directory, 'Example.d.ts'), '', 'utf8');
  writeFileSync(resolve(owners, '001-example_Alpha.ts'), [
    "import type { AlphaDependency } from './001-example_AlphaDependency.js';",
    'export class Alpha { value!: AlphaDependency; }',
    '',
  ].join('\n'), 'utf8');
  writeFileSync(resolve(owners, '001-example_AlphaDependency.ts'), 'export interface AlphaDependency { value: string; }\n', 'utf8');
  for (const stem of ['001-example_Alpha', '001-example_AlphaDependency']) {
    for (const extension of ['.js', '.d.ts']) writeFileSync(resolve(owners, `${stem}${extension}`), `// ${stem}${extension}\n`, 'utf8');
  }
}

function assertOwnerArtifactTriples(ownerPart) {
  const artifacts = ownerPart.artifacts;
  assert.deepEqual(artifacts, [...new Set(artifacts)].sort(),
    `${ownerPart.importSpecifier}: owner artifacts must be unique and sorted`);
  const stems = new Set();
  for (const artifact of artifacts) {
    assert.equal(artifact.includes('\\'), false, `${ownerPart.importSpecifier}: artifact paths must be normalized`);
    assert.ok(artifact.startsWith('owners/'), `${ownerPart.importSpecifier}: artifact must stay inside package owners/: ${artifact}`);
    const extension = artifact.endsWith('.d.ts') ? '.d.ts'
      : artifact.endsWith('.ts') ? '.ts'
        : artifact.endsWith('.js') ? '.js'
          : null;
    assert.ok(extension, `${ownerPart.importSpecifier}: unsupported owner artifact: ${artifact}`);
    const stem = artifact.slice(0, -extension.length);
    assert.equal(stem.split('/').some((segment) => segment === '' || segment === '.' || segment === '..'), false,
      `${ownerPart.importSpecifier}: artifact must remain package-local: ${artifact}`);
    stems.add(stem);
  }
  assert.ok(stems.has(`owners/${ownerPart.stem}`),
    `${ownerPart.importSpecifier}: closure must include its direct owner`);
  assert.deepEqual(artifacts, ownerArtifactPaths(stems),
    `${ownerPart.importSpecifier}: every owner closure source must have paired TS/JS/d.ts artifacts`);
  return stems;
}

function ownerArtifactPaths(stems) {
  return [...stems].flatMap((stem) => [`${stem}.ts`, `${stem}.js`, `${stem}.d.ts`]).sort();
}

test('v2 owner 重生成会失效当前派生物，要求唯一 TypeScript 编译步骤重新输出', (t) => {
  const root = mkdtempSync(resolve(repoRoot, 'temp', 'v2-owner-parts-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = resolve(root, 'dist', 'ts', 'example');
  const owners = resolve(directory, 'owners', 'network');
  mkdirSync(owners, { recursive: true });
  writeFileSync(resolve(directory, 'package.json'), JSON.stringify({
    openfsn: { sdkLayout: 'owner-parts' },
    exports: { '.': { 'openfsn-src': './Example.ts' } },
  }), 'utf8');
  writeFileSync(resolve(directory, 'Example.ts'), "export { Current } from './owners/network/Current.js';\n", 'utf8');
  for (const extension of ['.js', '.d.ts']) writeFileSync(resolve(directory, `Example${extension}`), '', 'utf8');
  for (const stem of ['Current', 'Stale']) {
    for (const extension of ['.ts', '.js', '.d.ts']) writeFileSync(resolve(owners, `${stem}${extension}`), '', 'utf8');
  }
  const plans = [
    {
      templatePath: 'generator/templates/ts_sdk/sdk.ejs',
      relativeOutputPath: 'dist/ts/example/Example.ts',
      outputPath: resolve(directory, 'Example.ts'),
      moduleName: 'example',
      isV2: true,
      deliveryProfile: 'module',
    },
    {
      templatePath: 'generator/templates/ts_sdk/sdk-owner.ejs',
      relativeOutputPath: 'dist/ts/example/owners/network/Current.ts',
      outputPath: resolve(owners, 'Current.ts'),
      moduleName: 'example',
      isV2: true,
      deliveryProfile: 'module',
    },
  ];
  const failures = [];
  reconcileV2TsSdkArtifacts(plans, { root, failures });
  assert.deepEqual(failures, []);
  assert.equal(existsSync(resolve(owners, 'Current.ts')), true);
  for (const extension of ['.js', '.d.ts']) {
    assert.equal(existsSync(resolve(owners, `Current${extension}`)), false,
      `当前 owner 的 ${extension} 必须在重新生成后由 TypeScript 编译重建`);
  }
  for (const extension of ['.ts', '.js', '.d.ts']) {
    assert.equal(existsSync(resolve(owners, `Stale${extension}`)), false);
  }
});

test('v2 owner 清理拒绝沿 Junction 进入重定向目录', (t) => {
  const root = mkdtempSync(resolve(repoRoot, 'temp', 'v2-owner-junction-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = resolve(root, 'dist', 'ts', 'example');
  const redirected = resolve(root, 'redirected-owners');
  const owners = resolve(directory, 'owners');
  mkdirSync(directory, { recursive: true });
  mkdirSync(redirected, { recursive: true });
  writeFileSync(resolve(redirected, 'Stale.ts'), 'export class Stale {}\n', 'utf8');
  symlinkSync(redirected, owners, process.platform === 'win32' ? 'junction' : 'dir');

  const plans = [
    {
      templatePath: 'generator/templates/ts_sdk/sdk.ejs',
      relativeOutputPath: 'dist/ts/example/Example.ts',
      outputPath: resolve(directory, 'Example.ts'),
      moduleName: 'example',
      isV2: true,
      deliveryProfile: 'module',
    },
    {
      templatePath: 'generator/templates/ts_sdk/sdk-owner.ejs',
      relativeOutputPath: 'dist/ts/example/owners/network/Current.ts',
      outputPath: resolve(owners, 'network', 'Current.ts'),
      moduleName: 'example',
      isV2: true,
      deliveryProfile: 'module',
    },
  ];
  const failures = [];
  reconcileV2TsSdkArtifacts(plans, { root, failures });
  assert.ok(failures.some((failure) => failure.includes('符号链接')));
  assert.equal(readFileSync(resolve(redirected, 'Stale.ts'), 'utf8'), 'export class Stale {}\n');
});

test('v2 owner 派生物失效拒绝沿 namespace Junction 删除外部副本', (t) => {
  const root = mkRepoTempDir(repoRoot, ['v2-owner-junction'], 'derived');
  t.after(() => cleanupRepoTempDir(repoRoot, root));
  const directory = resolve(root, 'dist', 'ts', 'example');
  const owners = resolve(directory, 'owners');
  const redirected = resolve(root, 'redirected-owner');
  mkdirSync(owners, { recursive: true });
  mkdirSync(redirected, { recursive: true });
  const derivedPath = resolve(redirected, 'Current.js');
  writeFileSync(derivedPath, 'export class Current {}\n', 'utf8');
  symlinkSync(redirected, resolve(owners, 'network'), process.platform === 'win32' ? 'junction' : 'dir');
  const plans = [
    {
      templatePath: 'generator/templates/ts_sdk/sdk.ejs',
      relativeOutputPath: 'dist/ts/example/Example.ts',
      outputPath: resolve(directory, 'Example.ts'),
      moduleName: 'example',
      isV2: true,
      deliveryProfile: 'module',
    },
    {
      templatePath: 'generator/templates/ts_sdk/sdk-owner.ejs',
      relativeOutputPath: 'dist/ts/example/owners/network/Current.ts',
      outputPath: resolve(owners, 'network', 'Current.ts'),
      moduleName: 'example',
      isV2: true,
      deliveryProfile: 'module',
    },
  ];
  const failures = [];
  reconcileV2TsSdkArtifacts(plans, { root, failures });
  assert.ok(failures.some((failure) => failure.includes('符号链接')));
  assert.equal(readFileSync(derivedPath, 'utf8'), 'export class Current {}\n');
});

function createGeneratedOutputFixture(moduleNames) {
  const root = mkRepoTempDir(repoRoot, ['tests', 'v2-owner-parts-generator'], 'output');
  try {
    const layout = resolveOfslOutputLayout({
      sourceRoot: repoRoot,
      outputBaseRoot: root,
      mode: 'development',
    });
    const jobFailures = [];
    const jobs = resolveEmitJobs({ allModules: true }, jobFailures);
    const selectedJobs = jobs.filter((job) => moduleNames.includes(job.moduleName));
    assert.deepEqual(jobFailures, [], 'current IDL Generator jobs 必须可解析');
    assert.deepEqual(
      selectedJobs.map((job) => job.moduleName).sort(),
      [...moduleNames].sort(),
      'fixture 只能生成显式请求的 current IDL 模块',
    );
    const result = runGenerator({
      jobs: selectedJobs,
      outputRoot: root,
      generatedRoot: layout.paths.generated,
      packageLicense: layout.config.license,
      apiPath: layout.config.api,
      mode: layout.paths.mode,
    });
    assert.deepEqual(result.failures, [], `fresh Generator fixture failures: ${moduleNames.join(', ')}`);
    assert.ok(result.totalTemplates > 0, 'fresh Generator fixture 必须实际渲染模板');
    return { root, layout, generatedRoot: layout.paths.generated, result };
  } catch (error) {
    cleanupRepoTempDir(repoRoot, root);
    throw error;
  }
}

function withOutputLayoutBinding(layout, callback) {
  const hadBinding = Object.hasOwn(process.env, OFSL_OUTPUT_LAYOUT_BINDING_ENV);
  const previousBinding = process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
  process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV] = JSON.stringify(createOfslOutputLayoutBinding(layout));
  try {
    return callback();
  } finally {
    if (hadBinding) process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV] = previousBinding;
    else delete process.env[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
  }
}
