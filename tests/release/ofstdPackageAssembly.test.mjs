import assert from 'node:assert/strict';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { buildPermissionCatalog } from '../../scripts/generator/lib/permission-catalog.mjs';
import { expandTemplates } from '../../scripts/generator/lib/expand-templates.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { createGeneratedCSymbolRegistry } from '../../scripts/generator/lib/emit-context-v2-projection.mjs';
import { loadModulesRegistry } from '../../scripts/generator/load-sdk-targets.mjs';
import {
  assembleOfstdPackage,
  withTemporaryOfstdPackageAssembly,
} from '../../scripts/sdk/assemble-ofstd-package.mjs';
import { expectedMaterializedPaths } from '../../scripts/sdk/materialize-delivery.mjs';
import {
  assertOfstdMaterializedPathsExist,
  listFoundationTypeScriptArtifacts,
  materializeOfstdPackageAssets,
} from '../../scripts/sdk/materialize-ofstd-package.mjs';
import { buildStagedPackageManifest } from '../../scripts/sdk/materialize-package-manifest.mjs';
import { loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { getOfslPackage } from '../../scripts/lib/ofsl-package-plan.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const fixtureRoot = resolve(repoRoot, 'temp', `ofstd-package-assembly-${process.pid}`);

test.after(() => rmSync(fixtureRoot, { recursive: true, force: true }));

function packageJsonFixture() {
  return {
    name: '@openfsn/ofstd',
    version: '2.0.0',
    type: 'module',
    exports: {
      '.': {
        'openfsn-src': './Foundation.ts',
        types: './Foundation.d.ts',
        default: './Foundation.js',
      },
      './package.json': './package.json',
    },
    files: ['Foundation.js', 'Foundation.d.ts', 'Foundation.ts'],
  };
}

function collectPackageExportTargets(value, targets = []) {
  if (typeof value === 'string') {
    if (value.startsWith('./')) targets.push(value.slice(2));
    return targets;
  }
  if (Array.isArray(value)) {
    for (const entry of value) collectPackageExportTargets(entry, targets);
    return targets;
  }
  if (value && typeof value === 'object') {
    for (const entry of Object.values(value)) collectPackageExportTargets(entry, targets);
  }
  return targets;
}

test('独立 Foundation full staged 清单可脱离生成目录读回，TS 与 JS 资产范围必须一致', () => {
  const root = resolve(fixtureRoot, 'standalone-readback');
  const tsRoot = resolve(root, 'modules/foundation/ts');
  const jsRoot = resolve(root, 'modules/foundation/js');
  const generatedRoot = resolve(fixtureRoot, 'missing-standalone-generated');
  const manifest = packageJsonFixture();
  const packagePlan = loadOfslPackagePlan({ rootDir: repoRoot });
  const expectedIdentity = getOfslPackage(packagePlan, 'composition:ofstd');
  manifest.name = expectedIdentity.name;
  manifest.version = expectedIdentity.version;
  manifest.exports['./wasm'] = './foundation.wasm.js';
  manifest.files.push('foundation.wasm', 'foundation.wasm.js');
  const tsManifest = buildStagedPackageManifest(manifest, 'ts', { unitProjection: true });
  const jsManifest = buildStagedPackageManifest(manifest, 'js', { unitProjection: true });
  for (const [packageRoot, metadata] of [[tsRoot, tsManifest], [jsRoot, jsManifest]]) {
    mkdirSync(packageRoot, { recursive: true });
    writeFileSync(resolve(packageRoot, 'package.json'), `${JSON.stringify(metadata)}\n`);
    for (const path of metadata.files) {
      mkdirSync(resolve(packageRoot, path, '..'), { recursive: true });
      writeFileSync(resolve(packageRoot, path), 'asset\n');
    }
  }
  assert.equal(existsSync(generatedRoot), false);
  const inspect = (plan = packagePlan) => listFoundationTypeScriptArtifacts(generatedRoot, {
    deliveryRoot: root, compositionName: 'foundation', sourceRoot: repoRoot, packagePlan: plan,
  });
  assert.deepEqual(inspect(), ['Foundation.d.ts', 'Foundation.js', 'Foundation.ts']);
  assert.deepEqual(inspect(null), ['Foundation.d.ts', 'Foundation.js', 'Foundation.ts']);
  for (const [field, value] of [['name', '@wrong/ofstd'], ['version', '999.0.0']]) {
    for (const [packageRoot, metadata] of [[tsRoot, tsManifest], [jsRoot, jsManifest]]) {
      writeFileSync(resolve(packageRoot, 'package.json'), `${JSON.stringify({ ...metadata, [field]: value })}\n`);
    }
    assert.throws(inspect, /Foundation.*身份/u, `两份 staged manifest 的 ${field} 均错误时必须拒绝`);
  }
  for (const [packageRoot, metadata] of [[tsRoot, tsManifest], [jsRoot, jsManifest]]) {
    writeFileSync(resolve(packageRoot, 'package.json'), `${JSON.stringify(metadata)}\n`);
  }
  const unchangedJsManifest = structuredClone(jsManifest);
  jsManifest.files = jsManifest.files.filter((path) => path !== 'Foundation.js');
  writeFileSync(resolve(jsRoot, 'package.json'), `${JSON.stringify(jsManifest)}\n`);
  assert.throws(inspect, /manifest drift/u);
  unchangedJsManifest.exports['.'].default = './Missing.js';
  writeFileSync(resolve(jsRoot, 'package.json'), `${JSON.stringify(unchangedJsManifest)}\n`);
  assert.throws(inspect, /manifest drift/u);

  const intactJsManifest = buildStagedPackageManifest(manifest, 'js', { unitProjection: true });
  writeFileSync(resolve(jsRoot, 'package.json'), `${JSON.stringify(intactJsManifest)}\n`);
  for (const [rootPath, file] of [[tsRoot, 'dist/foundation.wasm.js'], [jsRoot, 'foundation.wasm.js']]) {
    const target = resolve(rootPath, file);
    rmSync(target);
    assert.throws(inspect, /export missing/u);
    writeFileSync(target, 'asset\n');
  }

  for (const missingTarget of [true, false]) {
    const tsMutant = structuredClone(tsManifest);
    const jsMutant = structuredClone(intactJsManifest);
    tsMutant.exports['./numeric'] = missingTarget ? './dist/NeverGenerated.js' : './dist/Foundation.js';
    jsMutant.exports['./numeric'] = missingTarget ? './NeverGenerated.js' : './Foundation.js';
    writeFileSync(resolve(tsRoot, 'package.json'), `${JSON.stringify(tsMutant)}\n`);
    writeFileSync(resolve(jsRoot, 'package.json'), `${JSON.stringify(jsMutant)}\n`);
    assert.throws(inspect, /export/u, '独立 Foundation 不得声明其他 OFSTD 单元的导出键');
  }
});

test('OFSTD 聚合包仅公开生成的 SecureRandom，不注入旧 Foundation 门面', () => {
  prepareAssemblyFixture();
  const packageRoot = resolve(fixtureRoot, 'dist', 'ts', 'foundation');

  assembleOfstdPackage({ rootDir: fixtureRoot });

  const packageJson = JSON.parse(readFileSync(resolve(packageRoot, 'package.json'), 'utf8'));
  const source = readFileSync(resolve(packageRoot, 'Foundation.ts'), 'utf8');
  assert.match(source, /export class SecureRandom/);
  assert.doesNotMatch(source, /export class Foundation|abiVersion\(|randomBytes\(|statusName\(|statusMessage\(|capabilityVersion\(/);
  assert.equal(packageJson.exports['.'].default, './Foundation.js');
  assert.equal(packageJson.exports['.']['openfsn-src'], './Foundation.ts');
  assert.equal(packageJson.exports['./wasm'], './foundation.wasm.js');
  assert.equal(readFileSync(resolve(packageRoot, 'foundation.wasm'), 'utf8'), 'wasm');
  assert.equal(readFileSync(resolve(packageRoot, 'foundation.wasm.js'), 'utf8'), 'glue');
  assert.deepEqual(
    packageJson.files.filter((path) => path !== 'metadata/permission-catalog'),
    ['Foundation.js', 'Foundation.d.ts', 'Foundation.ts', 'foundation.wasm', 'foundation.wasm.js', 'units/'],
  );
  assert.ok(packageJson.files.includes('metadata/permission-catalog'));
  for (const moduleName of loadModulesRegistry().sdkCompositions.ofstd.contractUnits.filter((name) => name !== 'foundation')) {
    assert.ok(packageJson.exports[`./${moduleName}`]);
    assert.ok(packageJson.exports[`./${moduleName}/types`]);
    assert.ok(packageJson.exports[`./${moduleName}/wasm`]);
  }
  assert.equal(packageJson.exports['./foundation/wasm'], undefined);
  for (const independentProfile of ['crypto', 'filesystem', 'logger']) {
    assert.equal(packageJson.exports[`./${independentProfile}`], undefined);
  }
  assert.notEqual(packageJson.files.length, 3);
});

test('OFSTD temporary assembly waits for asynchronous success before restoring', async () => {
  prepareAssemblyFixture();
  const packageRoot = resolve(fixtureRoot, 'dist', 'ts', 'foundation');
  const unitsPath = resolve(packageRoot, 'units');
  const standaloneFoundation = readFileSync(resolve(packageRoot, 'Foundation.ts'), 'utf8');
  let releaseCallback;
  const callbackGate = new Promise((resolveGate) => { releaseCallback = resolveGate; });

  const operation = withTemporaryOfstdPackageAssembly({ rootDir: fixtureRoot }, async () => {
    await callbackGate;
    return existsSync(unitsPath);
  });
  const unitsWhileCallbackIsPending = existsSync(unitsPath);
  releaseCallback();

  assert.equal(await operation, true);
  assert.equal(unitsWhileCallbackIsPending, true);
  assert.equal(readFileSync(resolve(packageRoot, 'Foundation.ts'), 'utf8'), standaloneFoundation);
  assert.equal(existsSync(unitsPath), false);
  assert.equal(existsSync(resolve(packageRoot, 'foundation.wasm')), false);
});

test('OFSTD temporary assembly waits for asynchronous failure and then restores', async () => {
  prepareAssemblyFixture();
  const packageRoot = resolve(fixtureRoot, 'dist', 'ts', 'foundation');
  const unitsPath = resolve(packageRoot, 'units');
  const standaloneFoundation = readFileSync(resolve(packageRoot, 'Foundation.ts'), 'utf8');
  const callbackError = new Error('async callback failed');
  let rejectCallback;
  const callbackGate = new Promise((_, rejectGate) => { rejectCallback = rejectGate; });

  const operation = withTemporaryOfstdPackageAssembly({ rootDir: fixtureRoot }, async () => {
    await callbackGate;
  });
  const unitsWhileCallbackIsPending = existsSync(unitsPath);
  rejectCallback(callbackError);

  await assert.rejects(operation, (error) => error === callbackError);
  assert.equal(unitsWhileCallbackIsPending, true);
  assert.equal(readFileSync(resolve(packageRoot, 'Foundation.ts'), 'utf8'), standaloneFoundation);
  assert.equal(existsSync(unitsPath), false);
  assert.equal(existsSync(resolve(packageRoot, 'foundation.wasm')), false);
});

test('OFSTD materializer required paths follow the assembled package exports for TS and JS', async () => {
  prepareAssemblyFixture();
  const packageRoot = resolve(fixtureRoot, 'dist', 'ts', 'foundation');
  const deliveryRoot = resolve(fixtureRoot, 'sdk');
  const stagedTsRoot = resolve(deliveryRoot, 'modules', 'foundation', 'ts');
  const stagedJsRoot = resolve(deliveryRoot, 'modules', 'foundation', 'js');
  const ofstdModuleNames = loadModulesRegistry({ rootDir: fixtureRoot }).sdkCompositions.ofstd.contractUnits;

  await withTemporaryOfstdPackageAssembly({ rootDir: fixtureRoot }, () => {
    const packageJsonPath = resolve(packageRoot, 'package.json');
    const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
    const jsManifest = buildStagedPackageManifest(packageJson, 'js');
    mkdirSync(stagedTsRoot, { recursive: true });
    mkdirSync(stagedJsRoot, { recursive: true });
    copyFileSync(packageJsonPath, resolve(stagedTsRoot, 'package.json'));
    writeFileSync(resolve(stagedJsRoot, 'package.json'), `${JSON.stringify(jsManifest, null, 2)}\n`, 'utf8');
    const requiredPaths = new Set(expectedMaterializedPaths({
      moduleNames: ['foundation'],
      compositionName: 'ofstd',
      rootDir: repoRoot,
      sourceRoot: fixtureRoot,
      generatedRoot: resolve(fixtureRoot, 'dist'),
    }));
    const stagedPaths = materializeOfstdPackageAssets({
      sourceRoot: fixtureRoot,
      deliveryRoot,
      profileName: 'ofstd',
      deliverySurface: 'full',
      moduleNames: ofstdModuleNames,
    });

    assert.ok(stagedPaths.length > 0, 'OFSTD materializer 必须生成非空 readback requiredPaths');
    assert.ok(stagedPaths.some((path) => path.includes('/units/')), 'OFSTD readback 必须覆盖 units/**');
    for (const target of new Set(collectPackageExportTargets(packageJson.exports))) {
      assert.ok(requiredPaths.has(`modules/foundation/ts/${target}`), `TS export target 未纳入 readback: ${target}`);
      if (target.endsWith('.ts')) {
        assert.equal(requiredPaths.has(`modules/foundation/js/${target}`), false, `js/ 不得保留 TS/d.ts export target: ${target}`);
      } else {
        assert.ok(requiredPaths.has(`modules/foundation/js/${target}`), `JS export target 未纳入 readback: ${target}`);
      }
    }
    for (const path of stagedPaths) assert.equal(existsSync(resolve(deliveryRoot, ...path.split('/'))), true, path);
    assert.throws(() => assertOfstdMaterializedPathsExist({
      deliveryRoot,
      requiredPaths: [...stagedPaths, 'modules/foundation/ts/units/__missing_readback__.js'],
    }), /OFSTD staged package readback 缺少路径：modules\/foundation\/ts\/units\/__missing_readback__\.js/u);
  });
});

test('OFSTD 组装入口对 IDL、C header、Native DEF、WASM exports 的缺失/多余/重复符号 fail-closed', async (t) => {
  const cases = [
    {
      name: 'IDL 缺项：foundation global symbol 删除后旧 header/export 不得被接受',
      mutate: () => mutateFoundationIdl((idl) => { idl.contract.globalSymbols.pop(); }),
    },
    {
      name: 'IDL 多项：新增 global symbol 后 header/export 缺项必须失败',
      mutate: () => mutateFoundationIdl((idl) => {
        const symbol = structuredClone(idl.contract.globalSymbols[0]);
        symbol.name = 'ofsn_runtime_gate_probe';
        symbol.v2.cSymbol = 'ofsn_runtime_gate_probe';
        idl.contract.globalSymbols.push(symbol);
      }),
    },
    {
      name: 'IDL 重复项：重复 foundation symbol 必须失败',
      mutate: () => mutateFoundationIdl((idl) => {
        idl.contract.globalSymbols.push(structuredClone(idl.contract.globalSymbols[0]));
      }),
    },
    {
      name: 'C header 缺项：IDL 声明不能在 header 中缺失',
      mutate: () => mutateNumericHeader((source, symbol) => removeDeclaration(source, symbol)),
    },
    {
      name: 'C header 多项：未由 IDL 声明的函数不能进入 header',
      mutate: () => mutateNumericHeader((source) => `${source}\nofsn_status_t ofsn_numeric_gate_extra(void);\n`),
    },
    {
      name: 'C header 重复项：同一声明不得出现两次',
      mutate: () => mutateNumericHeader((source, symbol) => `${source}\n${findDeclaration(source, symbol)}\n`),
    },
    {
      name: 'Native DEF 缺项：必需 ABI export 不能缺失',
      mutate: () => mutateNumericDef((source, symbols) => removeExport(source, symbols[0])),
    },
    {
      name: 'Native DEF 多项：IDL/header 未声明的 export 必须拒绝',
      mutate: () => mutateNumericDef((source) => `${source}\nofsn_numeric_gate_extra\n`),
    },
    {
      name: 'Native DEF 重复项：export 不得重复',
      mutate: () => mutateNumericDef((source, symbols) => `${source}\n${symbols[0]}\n`),
    },
    {
      name: 'WASM exports 缺项：必需 ABI export 不能缺失',
      mutate: () => mutateNumericWasm((source, symbols) => removeWasmExport(source, symbols[0])),
    },
    {
      name: 'WASM exports 多项：未由 IDL 声明的 export 必须拒绝',
      mutate: () => mutateNumericWasm((source) => source.replace(/\n\)/u, '\n    "_ofsn_numeric_gate_extra"\n)')),
    },
    {
      name: 'WASM exports 重复项：export 不得重复',
      mutate: () => mutateNumericWasm((source, symbols) => source.replace(/\n\)/u, `\n    "_${symbols[0]}"\n)`)),
    },
  ];

  for (const item of cases) {
    await t.test(item.name, () => {
      prepareAssemblyFixture();
      item.mutate();
      assert.throws(() => assembleOfstdPackage({ rootDir: fixtureRoot }));
      assert.equal(
        readFileSync(resolve(fixtureRoot, 'dist', 'ts', 'foundation', 'Foundation.ts'), 'utf8'),
        'export class SecureRandom {}\n',
        'fail-closed 检查必须在重写聚合包前执行',
      );
    });
  }
});

test('Foundation IDL internal symbol 留在 header，但不进入 Native/WASM export surface', () => {
  prepareAssemblyFixture();
  mutateFoundationIdl((idl) => {
    const symbol = structuredClone(idl.contract.globalSymbols[0]);
    symbol.name = 'ofsn_internal_gate_probe';
    symbol.v2.cSymbol = 'ofsn_internal_gate_probe';
    symbol.exposure = 'internal';
    symbol.v2.exposure = 'internal';
    idl.contract.globalSymbols.push(symbol);
  });
  const headerPath = resolve(fixtureRoot, 'cpp', 'runtime', 'ofsn_alloc.h');
  const header = readFileSync(headerPath, 'utf8');
  writeFileSync(headerPath, `${header}\n${findDeclaration(header, 'ofsn_alloc').replace('ofsn_alloc', 'ofsn_internal_gate_probe')}\n`, 'utf8');

  assert.doesNotThrow(() => assembleOfstdPackage({ rootDir: fixtureRoot }));
  const def = readFileSync(resolve(fixtureRoot, 'dist', 'cpp', 'foundation', 'ofsn_foundation.def'), 'utf8');
  const wasm = readFileSync(resolve(fixtureRoot, 'dist', 'wasm', 'foundation', 'exports.cmake'), 'utf8');
  assert.doesNotMatch(def, /ofsn_internal_gate_probe/u);
  assert.doesNotMatch(wasm, /ofsn_internal_gate_probe/u);
});

test('OFSTD pack 与聚合 assembly 调用同一个 ABI surface gate', () => {
  const pack = readFileSync(resolve(repoRoot, 'scripts', 'sdk', 'pack.mjs'), 'utf8');
  const assembly = readFileSync(resolve(repoRoot, 'scripts', 'sdk', 'assemble-ofstd-package.mjs'), 'utf8');
  assert.match(pack, /import \{ assertOfstdAbiSurface, withTemporaryOfstdPackageAssembly \}/u);
  assert.match(pack, /if \(compositionName === 'ofstd'\) assertOfstdAbiSurface\(\{[\s\S]*?generatedRoot: layout\.paths\.generated/u);
  assert.match(assembly, /assertOfstdAbiSurface\(\{ rootDir, generatedRoot, registry \}\)/u);
});

function prepareAssemblyFixture() {
  rmSync(fixtureRoot, { recursive: true, force: true });
  const packageRoot = resolve(fixtureRoot, 'dist', 'ts', 'foundation');
  mkdirSync(packageRoot, { recursive: true });
  for (const path of ['packages/ofsl-runtime/package.json', 'packages/ofsl-consumer-kit/package.json']) {
    const target = resolve(fixtureRoot, path);
    mkdirSync(resolve(target, '..'), { recursive: true });
    copyFileSync(resolve(repoRoot, path), target);
  }
  const fixtureConfig = JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8'));
  fixtureConfig.extensions['openfsn.ofsl'].options.native = { libraryGroups: [] };
  writeFileSync(resolve(fixtureRoot, 'openfsn.package.json'), `${JSON.stringify(fixtureConfig, null, 2)}\n`, 'utf8');
  cpSync(resolve(repoRoot, 'packages', 'ofsl-runtime', 'src'), resolve(fixtureRoot, 'packages', 'ofsl-runtime', 'src'), { recursive: true });
  writeFileSync(resolve(packageRoot, 'package.json'), `${JSON.stringify(packageJsonFixture(), null, 2)}\n`, 'utf8');
  writeFileSync(resolve(packageRoot, 'Foundation.js'), 'export class SecureRandom {}\n', 'utf8');
  writeFileSync(resolve(packageRoot, 'Foundation.d.ts'), 'export declare class SecureRandom {}\n', 'utf8');
  writeFileSync(resolve(packageRoot, 'Foundation.ts'), 'export class SecureRandom {}\n', 'utf8');

  const registry = loadModulesRegistry();
  const units = registry.sdkCompositions?.ofstd?.contractUnits ?? [];
  const registryPath = resolve(fixtureRoot, 'ofsl', 'registry', 'modules.json');
  mkdirSync(resolve(fixtureRoot, 'ofsl', 'registry'), { recursive: true });
  copyFileSync(resolve(repoRoot, 'ofsl', 'registry', 'modules.json'), registryPath);

  const generatedCSymbols = createGeneratedCSymbolRegistry();
  const permissionContexts = [];
  try {
    for (const unit of units) {
      const profile = registry.modules[unit];
      const idlPath = resolve(repoRoot, profile.idl);
      const idl = JSON.parse(readFileSync(idlPath, 'utf8'));
      const fixtureIdlPath = resolve(fixtureRoot, profile.idl);
      mkdirSync(resolve(fixtureIdlPath, '..'), { recursive: true });
      copyFileSync(idlPath, fixtureIdlPath);

      const failures = [];
      const context = buildEmitContext({
        idl,
        requestedModuleName: unit,
        sdkSurface: profile.sdkSurface,
        sdkTargetIds: profile.sdkTargets,
        coreBinding: profile.coreBinding ?? 'method_value',
        generatedCSymbols,
      }, failures);
      assert.ok(context, `${unit} emit context 缺失`);
      assert.deepEqual(failures, [], `${unit} emit context 非法`);
      permissionContexts.push(context);

      const headers = unit === 'foundation'
        ? [...new Set((idl.contract?.globalSymbols ?? []).map((symbol) => symbol.header))]
          .map((header) => `cpp/runtime/ofsn_${header}.h`)
        : [`cpp/c_api/ofsn_${unit}.h`];
      if (unit !== 'foundation') headers.push('cpp/runtime/ofsn_context.h', 'cpp/runtime/ofsn_authority.h', 'cpp/runtime/ofsn_policy.h');
      for (const header of headers) {
        const destination = resolve(fixtureRoot, header);
        mkdirSync(resolve(destination, '..'), { recursive: true });
        copyFileSync(resolve(repoRoot, header), destination);
      }

      if (unit === 'foundation') {
        const plans = expandTemplates({
          moduleName: unit, sdkSurface: profile.sdkSurface,
          sdkTargetIds: ['cpp_sdk'], deliveryProfile: 'module', failures,
        }).filter(([, outputPath]) => outputPath.startsWith('dist/cpp_sdk/foundation/') && outputPath.endsWith('.hpp'));
        for (const [templatePath, outputPath] of plans) {
          const target = resolve(fixtureRoot, outputPath);
          mkdirSync(resolve(target, '..'), { recursive: true });
          writeFileSync(target, `${renderTemplate(templatePath, context, failures).trim()}\n`, 'utf8');
        }
        assert.deepEqual(failures, [], 'Foundation C++ 夹具输入必须沿当前模板组渲染');
        const wasmRoot = resolve(fixtureRoot, 'dist', 'wasm', 'foundation');
        mkdirSync(wasmRoot, { recursive: true });
        writeFileSync(resolve(wasmRoot, 'foundation.wasm'), 'wasm', 'utf8');
        writeFileSync(resolve(wasmRoot, 'foundation.js'), 'glue', 'utf8');
      } else {
        const tsRoot = resolve(fixtureRoot, 'dist', 'ts', unit);
        const wasmRoot = resolve(fixtureRoot, 'dist', 'wasm', unit);
        mkdirSync(tsRoot, { recursive: true });
        mkdirSync(wasmRoot, { recursive: true });
        for (const name of [`${profile.sdkSurface}.js`, `${profile.sdkSurface}.d.ts`, `${profile.sdkSurface}Types.js`, `${profile.sdkSurface}Types.d.ts`]) {
          writeFileSync(resolve(tsRoot, name), `${name}\n`, 'utf8');
        }
        writeFileSync(resolve(wasmRoot, `${unit}.js`), 'glue\n', 'utf8');
        writeFileSync(resolve(wasmRoot, `${unit}.wasm`), 'wasm\n', 'utf8');
      }

      const defRoot = resolve(fixtureRoot, 'dist', 'cpp', unit);
      const exportsRoot = resolve(fixtureRoot, 'dist', 'wasm', unit);
      mkdirSync(defRoot, { recursive: true });
      mkdirSync(exportsRoot, { recursive: true });
      writeFileSync(
        resolve(defRoot, `ofsn_${unit}.def`),
        `LIBRARY ofsl_${unit}\nEXPORTS\n${context.nativeExportSurface.symbols.map((symbol) => `${symbol}\n`).join('')}`,
        'utf8',
      );
      writeFileSync(
        resolve(exportsRoot, 'exports.cmake'),
        `set(OFSL_${unit.toUpperCase()}_WASM_EXPORTS\n${context.nativeExportSurface.symbols.map((symbol) => `    "_${symbol}"\n`).join('')})\n`,
        'utf8',
      );
    }
  } finally {
    generatedCSymbols.clear();
  }
  const catalogRoot = resolve(fixtureRoot, 'dist', 'metadata', 'permission-catalog');
  mkdirSync(catalogRoot, { recursive: true });
  for (const [name, contexts] of [
    ...permissionContexts.map((context) => [context.moduleName, [context]]),
    ['ofstd', permissionContexts],
  ]) {
    writeFileSync(resolve(catalogRoot, `${name}.json`), `${JSON.stringify(buildPermissionCatalog(contexts))}\n`, 'utf8');
  }
}

function mutateFoundationIdl(update) {
  const path = resolve(fixtureRoot, 'ofsl', 'idl', 'foundation', 'foundation.json');
  const idl = JSON.parse(readFileSync(path, 'utf8'));
  update(idl);
  writeFileSync(path, `${JSON.stringify(idl)}\n`, 'utf8');
}

function mutateNumericHeader(update) {
  const idl = JSON.parse(readFileSync(resolve(fixtureRoot, 'ofsl', 'idl', 'numeric', 'numeric.json'), 'utf8'));
  const symbol = Object.values(idl.services).flatMap((service) => Object.values(service.functions ?? []))
    .map((fn) => fn.v2?.cSymbol ?? fn.cSymbol)
    .find(Boolean);
  const path = resolve(fixtureRoot, 'cpp', 'c_api', 'ofsn_numeric.h');
  const source = readFileSync(path, 'utf8');
  writeFileSync(path, update(source, symbol), 'utf8');
}

function mutateNumericDef(update) {
  const path = resolve(fixtureRoot, 'dist', 'cpp', 'numeric', 'ofsn_numeric.def');
  const source = readFileSync(path, 'utf8');
  const symbols = source.split(/\r?\n/u).slice(2).filter(Boolean);
  writeFileSync(path, update(source, symbols), 'utf8');
}

function mutateNumericWasm(update) {
  const path = resolve(fixtureRoot, 'dist', 'wasm', 'numeric', 'exports.cmake');
  const source = readFileSync(path, 'utf8');
  const symbols = [...source.matchAll(/"_(ofsn_[a-z][a-z0-9_]*)"/gu)].map((match) => match[1]);
  writeFileSync(path, update(source, symbols), 'utf8');
}

function removeDeclaration(source, symbol) {
  return source.split(/\r?\n/u).filter((line) => !line.includes(symbol)).join('\n');
}

function findDeclaration(source, symbol) {
  const line = source.split(/\r?\n/u).find((candidate) => candidate.includes(symbol));
  assert.ok(line, `fixture header 缺少 ${symbol}`);
  return line;
}

function removeExport(source, symbol) {
  return source.split(/\r?\n/u).filter((line) => line.trim() !== symbol).join('\n');
}

function removeWasmExport(source, symbol) {
  return source.split(/\r?\n/u).filter((line) => !line.includes(`"_${symbol}"`)).join('\n');
}
