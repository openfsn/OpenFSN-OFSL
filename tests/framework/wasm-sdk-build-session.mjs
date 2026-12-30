// 仅在同次运行内复用正式 producer 已成功编译的 SDK；不保存跨运行缓存或证明。
import assert from 'node:assert/strict';
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { runnerLayoutArguments } from './ofslRunnerLayout.mjs';
import { assertTypeScriptSdkPaths } from '../../scripts/sdk/typeScriptSdkPaths.mjs';
import {
  resolveTypeScriptSdkCompilerOptions,
  synchronizeTypeScriptSdkPackageDependencies,
} from '../../scripts/sdk/build-sdk.mjs';
import { findOfslPackage, loadOfslPackagePlan, projectOfslPackageManifest } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { validateV2TsSdkRuntimeArtifacts } from '../../scripts/generator/lib/ts-sdk-sharding.mjs';
import { assertOwnedPath } from '../../scripts/fs/assert-owned-path.mjs';
import { parseModuleFilter, withTemporaryPackageVersions } from '../../scripts/sdk/sdk-packages.mjs';
import { writePackageWasmAssetResolver } from '../../scripts/sdk/materialize-package-assets.mjs';
import { loadPackageApi } from '@openfsn/package-config/api';

const sessions = new WeakMap();
const compiledFile = (path) => /\.(?:js|d\.ts)(?:\.map)?$/u.test(path);

export function runWasmSdkBuildSession({ repoRoot, outputLayout, buildModule, moduleNames, runCommand, deadline }) {
  assert.ok(typeof buildModule === 'string' && buildModule.length > 0, 'WASM SDK producer 必须显式选择 module/composition');
  const producerUnits = parseModuleFilter(['--module', buildModule], { rootDir: repoRoot });
  const selection = [...moduleNames];
  assert.ok(selection.length > 0 && new Set(selection).size === selection.length,
    'WASM SDK producer unit 选择必须非空且无重复');
  for (const unit of selection) assert.ok(producerUnits.includes(unit),
    `WASM SDK producer ${buildModule} 未选择 unit：${unit}`);
  const before = captureInputs(repoRoot, outputLayout, selection, false);
  const output = runCommand([
    'scripts/sdk/build-sdk.mjs', '--module', buildModule, ...runnerLayoutArguments(outputLayout.paths),
  ], { deadline, label: `wasm ${buildModule === 'ofstd' ? 'OFSTD' : buildModule} TypeScript SDK build` });
  assertSnapshotsEqual(before, captureInputs(repoRoot, outputLayout, selection, false));
  let packagePlan;
  for (const moduleName of selection) {
    const packageRoot = resolve(outputLayout.paths.generated, 'ts', moduleName);
    const metadata = JSON.parse(readFileSync(resolve(packageRoot, 'package.json'), 'utf8'));
    if (!Object.hasOwn(metadata.exports ?? {}, './assets') && !existsSync(resolve(packageRoot, 'Assets.js'))) continue;
    packagePlan ??= loadOfslPackagePlan({ rootDir: repoRoot });
    const plannedPackage = findOfslPackage(packagePlan, metadata.name);
    assert.equal(metadata.version, plannedPackage.version, 'WASM 包计划与实际 package.json 版本不一致');
    const apiEntry = metadata.exports?.['./api'];
    assert.ok(typeof apiEntry === 'string' && apiEntry.startsWith('./'), '本次 SDK 包资产缺少正式 API binding 来源');
    const { catalog } = loadPackageApi({ packageRoot, apiPath: apiEntry.slice(2) });
    const bindings = catalog.bindings.filter((binding) => binding.format === 'wasm').map((binding) => {
      assert.match(binding.id, /^wasm:[a-z][a-z0-9_]*$/u, '本次 SDK WASM binding 缺少契约单元身份');
      return { ...binding, moduleName: binding.id.slice('wasm:'.length) };
    });
    assert.deepEqual(bindings.map((binding) => binding.moduleName).sort(), [...plannedPackage.units].sort(),
      '本次 SDK 包资产 binding 与包计划单元集合不一致');
    // 已进入正式包生命周期的 resolver 须随本轮 receipt 刷新，再绑定来源字节。
    withTemporaryPackageVersions([{ dir: packageRoot, name: metadata.name }], packagePlan, () => {
      writePackageWasmAssetResolver({ packageRoot, bindings,
        wasmAssetSource: { sourceRoot: repoRoot, generatedRoot: outputLayout.paths.generated, packagePlan } });
    });
  }
  const session = Object.freeze({});
  const dependencies = new Map(selection.map((unit) => [unit, sdkDependencyUnits(repoRoot, outputLayout, unit)]));
  const allUnits = [...new Set([...dependencies.values()].flat())];
  sessions.set(session, {
    repoRoot: resolve(repoRoot), binding: layoutBinding(outputLayout),
    moduleNames: new Set(selection), dependencies,
    snapshot: captureInputs(repoRoot, outputLayout, allUnits, true, selection),
  });
  return { output, session };
}

export function assertWasmSdkBuildSession(session, { repoRoot, outputLayout, moduleName }, { verifyBytes = true } = {}) {
  const record = sessions.get(session);
  assert.ok(record, 'WASM SDK 缺少本次正式 producer 成功来源');
  assert.equal(resolve(repoRoot), record.repoRoot, 'WASM SDK producer sourceRoot 不一致');
  assert.deepEqual(layoutBinding(outputLayout), record.binding, 'WASM SDK producer 输出绑定不一致');
  assert.ok(record.moduleNames.has(moduleName), `WASM SDK producer 未构建 unit：${moduleName}`);
  if (verifyBytes) {
    const units = record.dependencies.get(moduleName);
    const current = captureInputs(repoRoot, outputLayout, units, true, [moduleName]);
    const prefixes = units.map((unit) => resolve(outputLayout.paths.generated, 'ts', unit));
    const registry = JSON.parse(record.snapshot.get(resolve(repoRoot, 'ofsl/registry/modules.json')).toString('utf8'));
    const binaryUnit = registry.modules[moduleName]?.binaryUnit ?? moduleName;
    const wasmPrefix = resolve(outputLayout.paths.generated, 'wasm', binaryUnit);
    const idls = new Set(units.map((unit) => resolve(repoRoot, registry.modules[unit].idl)));
    const expected = new Map([...record.snapshot].filter(([path]) => {
      const fromGenerated = relative(outputLayout.paths.generated, path);
      if (fromGenerated !== '..' && !fromGenerated.startsWith('..')) {
        return prefixes.some((prefix) => inside(prefix, path)) || inside(wasmPrefix, path);
      }
      if (inside(resolve(repoRoot, 'ofsl/idl'), path)) return idls.has(path);
      return true;
    }));
    assertSnapshotsEqual(expected, current);
  }
}

export function stageBuiltWasmSdk(session, { repoRoot, outputLayout, moduleName, materializedTsRoot, outputRoot }) {
  assertWasmSdkBuildSession(session, { repoRoot, outputLayout, moduleName });
  const sourceRoot = resolve(outputLayout.paths.generated, 'ts', moduleName);
  const runtimeRoot = resolve(repoRoot, 'packages/ofsl-runtime');
  for (const target of [materializedTsRoot, outputRoot]) {
    assertOwnedPath({ baseRoot: resolve(repoRoot, 'temp'), target, label: '本次 SDK 隔离目录' });
  }
  const packageJson = JSON.parse(readFileSync(resolve(sourceRoot, 'package.json'), 'utf8'));
  const entry = packageJson.exports?.['.']?.['openfsn-src'];
  assertTypeScriptSdkPaths({ root: repoRoot, source: sourceRoot, output: outputRoot,
    entry: typeof entry === 'string' ? entry.slice(2) : entry, sameDirectory: false,
    runtimeSource: runtimeRoot, runtimeOwnerRoot: repoRoot });
  const sourceFiles = collectFiles(sourceRoot);
  const materializedDist = resolve(materializedTsRoot, 'dist');
  const materializedFiles = collectFiles(materializedDist);
  for (const [path, bytes] of sourceFiles) {
    const staged = resolve(materializedDist, relative(sourceRoot, path));
    if (!compiledFile(path) && !materializedFiles.has(staged)) continue;
    assertOrdinaryFile(staged);
    assert.ok(bytes.equals(readFileSync(staged)), `物化 SDK 与本次 producer 字节不一致：${staged}`);
  }
  const materializedRuntime = resolve(materializedTsRoot, 'runtime');
  const runtimeFiles = collectFiles(resolve(runtimeRoot, 'dist'));
  for (const [path, bytes] of runtimeFiles) {
    const staged = resolve(materializedRuntime, 'dist', relative(resolve(runtimeRoot, 'dist'), path));
    assertOrdinaryFile(staged);
    assert.ok(bytes.equals(readFileSync(staged)), `物化 Runtime 与本次 producer 字节不一致：${staged}`);
  }
  const packagePlan = loadOfslPackagePlan({ rootDir: repoRoot });
  assert.deepEqual(JSON.parse(readFileSync(resolve(materializedRuntime, 'package.json'), 'utf8')),
    projectOfslPackageManifest(JSON.parse(readFileSync(resolve(runtimeRoot, 'package.json'), 'utf8')), packagePlan),
    '物化 Runtime 包身份与原 owner 不一致');
  // 保持原隔离包布局：源码来自 producer，已核对的重叠资产只从本轮物化目录复制一次。
  copyOrdinaryTree(sourceRoot, outputRoot,
    (path) => !compiledFile(path) && !materializedFiles.has(resolve(materializedDist, relative(sourceRoot, path))));
  copyOrdinaryTree(materializedDist, outputRoot);
  copyOrdinaryTree(materializedRuntime, resolve(outputRoot, 'node_modules/@openfsn/ofsl-runtime'));
  const compilerOptions = resolveTypeScriptSdkCompilerOptions({ root: repoRoot, sourceRoot,
    generatedRoot: outputLayout.paths.generated });
  synchronizeTypeScriptSdkPackageDependencies({ directory: outputRoot, compilerOptions,
    packagePlan, packageId: `unit:${moduleName}` });
  const failures = [];
  const artifactPlan = validateV2TsSdkRuntimeArtifacts(outputRoot, failures);
  assert.equal(failures.length, 0, failures.join('；'));
  assert.ok(artifactPlan, `本次 producer 缺少 SDK owner artifact plan：${moduleName}`);
  return { sourceRoot, outputRoot, artifactPlan };
}

function layoutBinding(layout) {
  return Object.fromEntries(['outputBaseRoot', 'generated', 'mode', 'candidateId']
    .map((key) => [key, layout.paths[key] ?? null]));
}

function captureInputs(root, layout, moduleNames, includeCompiled, wasmUnits = moduleNames) {
  const files = new Map();
  const add = (path) => { assertOrdinaryFile(path); files.set(path, readFileSync(path)); };
  for (const path of ['openfsn.package.json', 'package.json', 'ofsl/registry/modules.json',
    'ofsl/registry/sdk-targets.json', 'ofsl/registry/errors.json', 'ofsl/registry/primitive-types.generated.json',
    'packages/ofsl-runtime/package.json']) add(resolve(root, path));
  const registry = JSON.parse(readFileSync(resolve(root, 'ofsl/registry/modules.json'), 'utf8'));
  for (const unit of moduleNames) {
    add(resolve(root, registry.modules[unit].idl));
    for (const [path, bytes] of collectFiles(resolve(layout.paths.generated, 'ts', unit))) {
      if (includeCompiled || (path.endsWith('.ts') && !path.endsWith('.d.ts')) || path.endsWith('tsconfig.json')) {
        files.set(path, bytes);
      }
    }
  }
  if (includeCompiled) for (const unit of wasmUnits) {
    const binaryUnit = registry.modules[unit]?.binaryUnit ?? unit;
    for (const suffix of ['js', 'wasm']) add(resolve(layout.paths.generated, 'wasm', binaryUnit, `${binaryUnit}.${suffix}`));
  }
  for (const [path, bytes] of collectFiles(resolve(root, 'packages/ofsl-runtime/dist'))) files.set(path, bytes);
  return files;
}

function sdkDependencyUnits(root, layout, unit) {
  const units = new Set([unit]);
  for (const name of units) {
    const options = resolveTypeScriptSdkCompilerOptions({ root,
      sourceRoot: resolve(layout.paths.generated, 'ts', name), generatedRoot: layout.paths.generated });
    for (const path of Object.values(options?.paths ?? {}).flat()) {
      const dependency = relative(resolve(layout.paths.generated, 'ts'), path).split(/[\\/]/u)[0];
      assert.ok(dependency && dependency !== '..', '本次 SDK 依赖越出 generated TS 根');
      units.add(dependency);
    }
  }
  return [...units];
}

function inside(root, path) {
  const child = relative(root, path);
  return child === '' || (child !== '..' && !child.startsWith('..\\') && !child.startsWith('../'));
}

function assertSnapshotsEqual(expected, actual) {
  assert.deepEqual([...actual.keys()].sort(), [...expected.keys()].sort(), '本次 SDK producer 输入/输出集合漂移');
  for (const [path, bytes] of expected) {
    assert.ok(bytes.equals(actual.get(path)), `本次 SDK producer 输入/输出字节漂移：${path}`);
  }
}

function assertOrdinaryFile(path) {
  assertOrdinaryParents(path);
  assert.ok(lstatSync(path).isFile(), `SDK 必须使用普通文件：${path}`);
}

function assertOrdinaryParents(path) {
  let current = resolve(path);
  while (true) {
    const info = lstatSync(current);
    assert.equal(info.isSymbolicLink(), false, `SDK 不得通过 link/reparse 读取：${current}`);
    const parent = dirname(current);
    if (parent === current) return;
    current = parent;
  }
}

function collectFiles(directory) {
  assertOrdinaryParents(directory);
  const files = new Map();
  const visit = (current) => {
    for (const name of readdirSync(current).sort()) {
      if (name === 'node_modules') continue;
      const path = resolve(current, name);
      const info = lstatSync(path);
      assert.equal(info.isSymbolicLink(), false, `SDK 不得包含 link/reparse：${path}`);
      if (info.isDirectory()) visit(path);
      else { assert.ok(info.isFile(), `SDK 包含非普通文件：${path}`); files.set(path, readFileSync(path)); }
    }
  };
  visit(directory);
  return files;
}

function copyOrdinaryTree(source, destination, select = () => true) {
  for (const [path] of collectFiles(source)) {
    if (!select(path)) continue;
    const target = resolve(destination, relative(source, path));
    mkdirSync(dirname(target), { recursive: true });
    cpSync(path, target, { force: false, errorOnExist: true });
  }
}
