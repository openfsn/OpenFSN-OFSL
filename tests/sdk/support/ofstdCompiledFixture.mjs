import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import test from 'node:test';

import { runGenerator } from '../../../scripts/generator/generate-from-idl.mjs';
import { listActiveModuleNames, loadModulesRegistry } from '../../../scripts/generator/load-sdk-targets.mjs';
import { findOfslPackage, loadOfslPackagePlan } from '../../../scripts/lib/ofsl-package-plan-loader.mjs';
import { createOfslOutputLayoutEnvironment, resolveOfslOutputLayout } from '../../../scripts/lib/ofsl-output-layout.mjs';

const repoRoot = resolve(import.meta.dirname, '../../..');
export const sharedCompileFixtureTempRoot = resolve(repoRoot, 'temp/p42-shared-compile-fixture-development-20261014');
mkdirSync(sharedCompileFixtureTempRoot, { recursive: true });
assert.equal(lstatSync(sharedCompileFixtureTempRoot).isSymbolicLink(), false);
try {
  writeFileSync(resolve(sharedCompileFixtureTempRoot, 'README.md'), 'Plan0042 共享编译测试独占目录；before/raw 保留，seed 与各 case 平级并分别清理。\n', { flag: 'wx' });
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
}

let seed;
let seedRoot;
let seedFailure;

function snapshotFiles(root) {
  assert.equal(lstatSync(root).isSymbolicLink(), false, `夹具根不得含 Junction：${root}`);
  const files = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      const stat = lstatSync(path);
      assert.equal(stat.isSymbolicLink(), false, `夹具不得含 symlink/Junction：${path}`);
      if (stat.isDirectory()) visit(path);
      else {
        assert.equal(stat.isFile(), true, `夹具仅允许普通文件：${path}`);
        files.push([relative(root, path).replaceAll('\\', '/'), readFileSync(path)]);
      }
    }
  };
  visit(root);
  return files.sort(([left], [right]) => left.localeCompare(right));
}

function prepareSeed() {
  if (seed) {
    assert.deepEqual(compilerEnvironment(), seed.compilerEnvironment, '共享 seed 的编译工具环境已改变，必须重新编译');
    assertUnchangedProducerInputs(seed.producerInputs);
    return seed;
  }
  if (seedFailure) throw seedFailure;
  try {
    return buildSeed();
  } catch (error) {
    seedFailure = error;
    throw error;
  }
}

function buildSeed() {
  seedRoot = mkdtempSync(resolve(sharedCompileFixtureTempRoot, 'ofstd-seed-'));
  writeFileSync(resolve(seedRoot, 'README.md'), '同一 Node:test worker 内一次真实 Generator 与官方 SDK CLI 编译的独占 seed；case 只能复制，不得修改。\n');
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: seedRoot, mode: 'development' });
  const registry = loadModulesRegistry({ rootDir: repoRoot });
  const moduleNames = listActiveModuleNames([], { registry });
  const ofstdModuleNames = registry.sdkCompositions.ofstd.contractUnits;
  const environment = compilerEnvironment();
  const generated = runGenerator({
    moduleNames,
    outputRoot: seedRoot,
    generatedRoot: layout.paths.generated,
    mode: layout.paths.mode,
    packageLicense: layout.config.license,
    apiPath: layout.config.api,
  });
  assert.deepEqual(generated.failures, [], 'OFSTD API 回归必须先通过真实 Generator 输入与模板');
  assert.equal(generated.jobs.length, moduleNames.length);
  assert.deepEqual(generated.jobs.map(({ moduleName }) => moduleName).sort(), [...moduleNames].sort());
  const producerInputs = captureProducerInputs(generated, registry);
  const inputSnapshots = new Map(moduleNames.map((name) => [name, snapshotFiles(resolve(layout.paths.generated, 'ts', name))]));
  const inputRoot = resolve(seedRoot, 'uncompiled-ts');
  cpSync(resolve(layout.paths.generated, 'ts'), inputRoot, { recursive: true });
  const sdkBuildEnv = createOfslOutputLayoutEnvironment(layout);
  const sdkBuild = spawnSync(process.execPath, [
    'scripts/sdk/build-sdk.mjs', '--output-root', seedRoot, '--mode', layout.paths.mode,
  ], {
    cwd: repoRoot,
    env: { ...process.env, OPENFSN_OFSL_OUTPUT_LAYOUT: sdkBuildEnv.OPENFSN_OFSL_OUTPUT_LAYOUT },
    shell: false,
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(sdkBuild.error, undefined, `官方 SDK build 启动失败：${sdkBuild.error?.message ?? ''}`);
  assert.equal(sdkBuild.status, 0, `官方 SDK build 失败：${sdkBuild.stderr ?? sdkBuild.stdout}`);
  assertUnchangedProducerInputs(producerInputs);
  const compiledPackages = [...sdkBuild.stdout.matchAll(/^\[OFSL sdk\] 编译 (.+) …$/gmu)].map(([, name]) => name);
  const packagePlan = loadOfslPackagePlan({ rootDir: repoRoot });
  const expectedPackages = moduleNames.map((name) => findOfslPackage(
    packagePlan,
    name === 'foundation' ? 'composition:ofstd' : `unit:${name}`,
  ).name);
  assert.deepEqual(compiledPackages.sort(), expectedPackages.sort(), '官方 CLI 必须实际编译完整 active unit 集合各一次');
  console.log(`[共享 active 编译夹具] Generator jobs=${generated.jobs.length} activeUnits=${moduleNames.length}\n${sdkBuild.stdout}`);
  seed = {
    layout, moduleNames, ofstdModuleNames, generated, inputRoot, inputSnapshots, producerInputs, compilerEnvironment: environment,
    compiledSnapshot: snapshotFiles(layout.paths.generated),
    cApiSnapshot: snapshotFiles(resolve(seedRoot, 'cpp/c_api')),
    compiledPackageSnapshots: new Map(moduleNames.map((name) => [name, snapshotFiles(resolve(layout.paths.generated, 'ts', name))])),
  };
  return seed;
}

function compilerEnvironment() {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => (
    /^OPENFSN_(?:TYPESCRIPT_|SOURCE_REPO_ROOT$|MANAGED_TOOLS_ROOT$)/u.test(name)
    || ['path', 'appdata', 'npm_config_prefix', 'node_options'].includes(name.toLowerCase())
  )).sort(([left], [right]) => left.localeCompare(right)));
}

function captureProducerInputs(generated, registry) {
  const paths = new Set([
    'package.json', 'openfsn.package.json', 'generator/src/idlc-schema-map.json',
    'ofsl/schema/idl.v2.schema.json', 'ofsl/schema/idl.v2.1.schema.json', 'packages/ofsl-runtime/package.json',
    ...Object.values(registry.modules).map(({ idl }) => idl).filter(Boolean),
  ]);
  for (const plan of generated.artifactPlans) {
    if (plan.artifactKind === 'permission-catalog') {
      assert.equal(Object.hasOwn(plan, 'templatePath'), false, '权限目录不得伪造模板来源');
      assert.equal(plan.relativeOutputPath, `dist/metadata/permission-catalog/${plan.moduleName}.json`);
      for (const path of [
        'ofsl/schema/permission-catalog.v1.schema.json',
        'scripts/generator/lib/permission-catalog.mjs',
        'scripts/compiler/lib/canonicalize-ir.mjs',
        'scripts/compiler/lib/permission-metadata.mjs',
      ]) paths.add(path);
      continue;
    }
    assert.equal(plan.artifactKind, undefined, `未知 Generator artifactKind：${plan.artifactKind}`);
    assert.ok(typeof plan.templatePath === 'string' && plan.templatePath.length > 0,
      `普通 Generator artifact 缺少 templatePath：${plan.relativeOutputPath}`);
    paths.add(plan.templatePath);
  }
  for (const directory of ['ofsl/registry', 'cpp/runtime', 'packages/ofsl-runtime/dist']) {
    for (const [path] of snapshotFiles(resolve(repoRoot, directory))) paths.add(`${directory}/${path}`);
  }
  return new Map([...paths].sort().map((path) => [resolve(repoRoot, path), readFileSync(resolve(repoRoot, path))]));
}

test('共享编译夹具保留权限目录 producer 输入并拒绝未知或损坏的 artifact', () => {
  const catalogPlan = { artifactKind: 'permission-catalog', moduleName: 'crypto_primitives',
    relativeOutputPath: 'dist/metadata/permission-catalog/crypto_primitives.json' };
  const registry = { modules: { crypto_primitives: { idl: 'ofsl/idl/crypto_primitives/crypto_primitives.json' } } };
  const inputs = captureProducerInputs({ artifactPlans: [catalogPlan,
    { templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs' }] }, registry);
  for (const path of ['ofsl/idl/crypto_primitives/crypto_primitives.json', 'ofsl/schema/idl.v2.1.schema.json',
    'ofsl/schema/permission-catalog.v1.schema.json', 'scripts/generator/lib/permission-catalog.mjs',
    'generator/templates/cpp_sdk/sdk.hpp.ejs']) {
    assert.deepEqual(inputs.get(resolve(repoRoot, path)), readFileSync(resolve(repoRoot, path)), path);
  }
  for (const [plan, expected] of [
    [{ relativeOutputPath: 'dist/ts/crypto_primitives/CryptoPrimitives.ts' }, /缺少 templatePath/u],
    [{ artifactKind: 'unknown' }, /未知 Generator artifactKind/u],
    [{ ...catalogPlan, templatePath: undefined }, /不得伪造模板来源/u],
  ]) assert.throws(() => captureProducerInputs({ artifactPlans: [plan] }, registry), expected);
});

export function assertUnchangedProducerInputs(inputs) {
  for (const [path, bytes] of inputs) {
    assert.equal(lstatSync(path).isSymbolicLink(), false, `共享 seed 的 Source 输入不得替换为链接：${path}`);
    assert.deepEqual(readFileSync(path), bytes, `共享 seed 的 Source 输入已改变，必须重新生成并编译：${path}`);
  }
}

function assertCasePath(path) {
  const subpath = relative(sharedCompileFixtureTempRoot, path);
  assert.ok(subpath && !isAbsolute(subpath) && subpath !== '..' && !subpath.startsWith(`..${sep}`), 'case 必须位于独占 temp/**');
  assert.ok(!path.startsWith(`${seedRoot}${sep}`) && path !== seedRoot, 'case 不得写入独占 seed');
  let directory = path;
  while (directory !== sharedCompileFixtureTempRoot) {
    assert.equal(lstatSync(directory).isSymbolicLink(), false, `case 路径不得含 Junction：${directory}`);
    directory = resolve(directory, '..');
  }
}

export function copyCompiledOfstdFixture(layout, moduleNames) {
  const current = prepareSeed();
  assert.deepEqual(moduleNames, current.ofstdModuleNames, 'materialize 必须使用完整 OFSTD registry contractUnits');
  mkdirSync(layout.paths.generated, { recursive: true });
  assertCasePath(layout.paths.generated);
  assert.deepEqual(snapshotFiles(current.layout.paths.generated), current.compiledSnapshot, '独占 seed 不得被 case 修改');
  const selected = new Set(moduleNames);
  const artifactPlans = current.generated.artifactPlans.filter(({ moduleName, artifactKind }) => (
    selected.has(moduleName) || (artifactKind === 'permission-catalog' && moduleName === 'ofstd')
  ));
  const catalogFiles = new Set(artifactPlans.filter(({ artifactKind }) => artifactKind === 'permission-catalog')
    .map(({ moduleName }) => `${moduleName}.json`));
  const isSelectedPath = (path) => {
    const parts = path.split('/');
    if (parts.length < 2) return true;
    if (parts[0] === 'metadata') {
      return parts[1] === 'permission-catalog' && (parts.length === 2 || catalogFiles.has(parts.slice(2).join('/')));
    }
    return selected.has(parts[1]);
  };
  cpSync(current.layout.paths.generated, layout.paths.generated, {
    recursive: true,
    filter: (path) => isSelectedPath(relative(current.layout.paths.generated, path).replaceAll('\\', '/')),
  });
  const expected = current.compiledSnapshot.filter(([path]) => isSelectedPath(path));
  assert.deepEqual(snapshotFiles(layout.paths.generated), expected, 'materialize 必须复制同次官方编译的完整 OFSTD 原字节');
  const cApiSourceRoot = resolve(current.layout.paths.outputBaseRoot, 'cpp/c_api');
  assert.deepEqual(snapshotFiles(cApiSourceRoot), current.cApiSnapshot, '独占 seed 的公开 C 头不得被 case 修改');
  const cApiPaths = new Set(artifactPlans.filter(({ relativeOutputPath }) => relativeOutputPath.startsWith('cpp/c_api/'))
    .map(({ relativeOutputPath }) => relativeOutputPath.slice('cpp/c_api/'.length)));
  const expectedCApi = current.cApiSnapshot.filter(([path]) => cApiPaths.has(path));
  assert.equal(expectedCApi.length, cApiPaths.size, '公开 C 头必须齐备于同次 Generator 的 seed');
  const cApiTargetRoot = resolve(layout.paths.outputBaseRoot, 'cpp/c_api');
  mkdirSync(cApiTargetRoot, { recursive: true });
  assertCasePath(cApiTargetRoot);
  for (const [path] of expectedCApi) cpSync(resolve(cApiSourceRoot, path), resolve(cApiTargetRoot, path));
  assert.deepEqual(snapshotFiles(cApiTargetRoot), expectedCApi, 'materialize 必须复制同次 Generator 的所选公开 C 头原字节');
  return {
    ...current.generated,
    jobs: current.generated.jobs.filter(({ moduleName }) => selected.has(moduleName)),
    artifactPlans,
    totalTemplates: artifactPlans.length,
  };
}

export function copyGeneratedActiveProfileInputs(layout, moduleNames) {
  const current = prepareSeed();
  assert.deepEqual([...moduleNames].sort(), [...current.moduleNames].sort(), 'pack 必须使用完整 active profile unit 集合');
  const targetRoot = resolve(layout.paths.generated, 'ts');
  mkdirSync(targetRoot, { recursive: true });
  assertCasePath(targetRoot);
  for (const moduleName of moduleNames) {
    assert.deepEqual(snapshotFiles(resolve(current.inputRoot, moduleName)), current.inputSnapshots.get(moduleName), '未编译 seed 输入不得被 case 修改');
  }
  cpSync(current.inputRoot, targetRoot, { recursive: true });
  for (const moduleName of moduleNames) {
    assert.deepEqual(snapshotFiles(resolve(targetRoot, moduleName)), current.inputSnapshots.get(moduleName), `${moduleName} 必须复制同次 Generator 全部编译前输入原字节`);
  }
  return current.generated;
}

export function reuseCompiledActiveProfilePackage(moduleName, packageRoot) {
  const current = prepareSeed();
  assert.ok(current.inputSnapshots.has(moduleName), `共享 seed 未包含 active unit：${moduleName}`);
  assertCasePath(packageRoot);
  const inputs = snapshotFiles(packageRoot);
  assert.deepEqual(inputs, current.inputSnapshots.get(moduleName), `${moduleName} 编译前全部输入字节必须与同次 seed 一致`);
  const compiledRoot = resolve(current.layout.paths.generated, 'ts', moduleName);
  const compiled = snapshotFiles(compiledRoot);
  assert.deepEqual(compiled, current.compiledPackageSnapshots.get(moduleName), '独占 seed 不得被 case 修改');
  const inputByPath = new Map(inputs);
  const unchangedInputPaths = new Set(compiled
    .filter(([path, bytes]) => inputByPath.get(path)?.equals(bytes))
    .map(([path]) => path));
  cpSync(compiledRoot, packageRoot, {
    recursive: true,
    filter: (path) => !unchangedInputPaths.has(relative(compiledRoot, path).replaceAll('\\', '/')),
  });
  assert.deepEqual(snapshotFiles(packageRoot), compiled, `${moduleName} 必须复制完整官方编译包与 runtime 闭包`);
  console.log(`[共享 active 编译夹具] ${moduleName} 输入字节一致 files=${inputs.length} bytes=${inputs.reduce((sum, [, bytes]) => sum + bytes.length, 0)}`);
}

test.after(() => {
  if (!seedRoot) return;
  assert.ok(seedRoot.startsWith(`${sharedCompileFixtureTempRoot}${sep}`));
  snapshotFiles(seedRoot);
  rmSync(seedRoot, { recursive: true, force: false });
});
