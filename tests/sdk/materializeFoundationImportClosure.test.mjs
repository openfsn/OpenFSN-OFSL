import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { resolve, sep } from 'node:path';
import test from 'node:test';

import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { loadModulesRegistry } from '../../scripts/generator/load-sdk-targets.mjs';
import { createOfslOutputLayoutEnvironment, resolveOfslLayoutPath, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { nativeBinaryArtifactSpecs, resolveNativeCppSdkMode } from '../../scripts/native/native-artifact-specs.mjs';
import { validateSdkImportClosure } from '../../scripts/release/lib/sdk-package-artifacts.mjs';
import { compileTypeScriptSdkPackage, createPreferredTypeScriptEnvironment, createTypeScriptCompilationBatch, loadManagedTypeScript } from '../../scripts/sdk/build-sdk.mjs';
import { expectedMaterializedPaths, runMaterialize } from '../../scripts/sdk/materialize-delivery.mjs';
import { listFoundationTypeScriptArtifacts } from '../../scripts/sdk/materialize-ofstd-package.mjs';
import { buildStagedPackageManifest } from '../../scripts/sdk/materialize-package-manifest.mjs';
import { tsPackage } from '../../scripts/sdk/sdk-packages.mjs';
import { writeWasmArtifactReceipt } from '../../scripts/wasm/wasm-artifact-freshness.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const tempRoot = resolve(repoRoot, 'temp');
const fixtureRoot = fs.mkdtempSync(resolve(tempRoot, 'materialize-foundation-import-closure-'));
fs.writeFileSync(resolve(fixtureRoot, 'README.md'), '本目录属于 Foundation 物化导入闭包测试独占夹具，使用真实 Generator 与 TypeScript 编译；Native/WASM 仅为搬运载体。测试结束后仅清理本目录。\n');
test.after(() => {
  assert.ok(fixtureRoot.startsWith(`${tempRoot}${sep}`));
  assert.equal(fs.lstatSync(fixtureRoot).isSymbolicLink(), false);
  assert.equal(fs.realpathSync(fixtureRoot), fixtureRoot);
  assertNoLinks(fixtureRoot);
  fs.rmSync(fixtureRoot, { recursive: true, force: false });
});

function assertNoLinks(root) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    assert.equal(entry.isSymbolicLink(), false, `夹具清理不得跟随链接：${entry.name}`);
    if (entry.isDirectory()) assertNoLinks(resolve(root, entry.name));
  }
}

function write(path, content) {
  fs.mkdirSync(resolve(path, '..'), { recursive: true });
  fs.writeFileSync(path, content);
}

test('真实 Foundation 物化的 TS 源码、运行与声明以及 JS 均包含完整根级导入闭包', async () => {
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: fixtureRoot, mode: 'development' });
  const registry = loadModulesRegistry({ rootDir: repoRoot });
  const moduleNames = registry.sdkCompositions.ofstd.contractUnits;
  fs.mkdirSync(layout.paths.packages, { recursive: true });
  const generated = runGenerator({ moduleNames, outputRoot: fixtureRoot, generatedRoot: layout.paths.generated, mode: layout.paths.mode, packageLicense: layout.config.license, apiPath: layout.config.api });
  assert.deepEqual(generated.failures, []);
  const { toolchain } = createPreferredTypeScriptEnvironment({ root: repoRoot, environment: { ...process.env, ...createOfslOutputLayoutEnvironment(layout) } });
  const typescriptApi = loadManagedTypeScript(toolchain.typescriptRoot);
  const compilationBatch = createTypeScriptCompilationBatch({ typescriptApi });
  for (const moduleName of moduleNames) {
    const sdkPackage = tsPackage(moduleName, { rootDir: repoRoot, registryRoot: repoRoot, generatedRoot: layout.paths.generated });
    compileTypeScriptSdkPackage({ sourceRoot: sdkPackage.dir, outputRoot: sdkPackage.dir, entryTsFile: sdkPackage.tsEntry, root: repoRoot, generatedRoot: layout.paths.generated, toolchain, typescriptApi, compilationBatch });
    const family = registry.modules[moduleName].family;
    const cppSdkMode = resolveNativeCppSdkMode({ unit: moduleName, family });
    for (const spec of [...nativeBinaryArtifactSpecs({ unit: moduleName, cppSdkMode: 'none' }), ...nativeBinaryArtifactSpecs({ unit: moduleName, family, cppSdkMode })]) {
      write(resolveOfslLayoutPath(layout, spec.path), '仅用于物化测试的 Native 搬运载体\n');
    }
    write(resolveOfslLayoutPath(layout, `dist/wasm/${moduleName}/${moduleName}.wasm`), Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]));
    write(resolveOfslLayoutPath(layout, `dist/wasm/${moduleName}/${moduleName}.js`), 'export default function createFixtureWasm() {}\n');
    // 仅绑定本测试搬运载体，不作为真实 WASM 执行或生产证据。
    writeWasmArtifactReceipt(moduleName, repoRoot, { generatedRoot: layout.paths.generated });
  }

  await runMaterialize({ moduleNames, profileName: 'ofstd', sourceRoot: repoRoot, outputRoot: fixtureRoot, mode: layout.paths.mode, skipBuild: true, generatedAt: '2026-10-19T00:00:00.000Z' });
  assert.deepEqual(validateSdkImportClosure(layout.paths.sdk), [], '原 release closure guard 必须接受全部 11 unit 的真实物化结果');
  for (const side of ['ts', 'js']) {
    const catalogRoot = resolve(layout.paths.sdk, `modules/foundation/${side}/metadata/permission-catalog`);
    assert.deepEqual(fs.readdirSync(catalogRoot).sort(), [...moduleNames, 'ofstd'].map((name) => `${name}.json`).sort());
    for (const name of [...moduleNames, 'ofstd']) {
      assert.deepEqual(fs.readFileSync(resolve(catalogRoot, `${name}.json`)), fs.readFileSync(resolve(layout.paths.generated, `metadata/permission-catalog/${name}.json`)));
    }
  }

  const sourcePackageRoot = resolve(layout.paths.generated, 'ts/foundation');
  const manifest = JSON.parse(fs.readFileSync(resolve(sourcePackageRoot, 'package.json'), 'utf8'));
  const rootArtifacts = manifest.files.filter((path) => !path.includes('/') && /\.(?:ts|js)$/u.test(path) && !path.endsWith('.wasm.js'));
  assert.ok(rootArtifacts.includes('Status.js'), '必须覆盖原始缺失的真实 Generator owner');
  const legacyPaths = [];
  for (const artifact of rootArtifacts) {
    const sourceOnly = artifact.endsWith('.ts') && !artifact.endsWith('.d.ts');
    const declOnly = artifact.endsWith('.d.ts');
    const targets = [`modules/foundation/ts/${sourceOnly ? 'src' : 'dist'}/${artifact}`, ...(!sourceOnly && !declOnly ? [`modules/foundation/js/${artifact}`] : [])];
    for (const target of targets) {
      assert.deepEqual(fs.readFileSync(resolve(layout.paths.sdk, target)), fs.readFileSync(resolve(sourcePackageRoot, artifact)), `必须保留 Generator 原字节：${target}`);
      legacyPaths.push(target);
    }
    if (declOnly) {
      assert.equal(fs.existsSync(resolve(layout.paths.sdk, `modules/foundation/js/${artifact}`)), false, `js/ 槽位不得保留声明文件：${artifact}`);
    }
  }
  const inventory = expectedMaterializedPaths({ rootDir: repoRoot, sourceRoot: repoRoot, generatedRoot: layout.paths.generated, nativeRoot: resolve(layout.paths.libraries, 'native'), moduleNames, compositionName: 'ofstd', deliveryRoot: layout.paths.sdk });
  for (const target of legacyPaths) assert.ok(inventory.includes(target), `复制与 inventory 必须同源：${target}`);
  for (const artifact of rootArtifacts.filter((path) => path.endsWith('.ts') && !path.endsWith('.d.ts'))) {
    const source = fs.readFileSync(resolve(sourcePackageRoot, artifact), 'utf8');
    for (const [, importPath] of source.matchAll(/from\s+['"]\.\/([^'"]+?)(?:\.js)?['"]/gu)) {
      assert.ok(fs.existsSync(resolve(layout.paths.sdk, `modules/foundation/ts/src/${importPath}.ts`)), `TS 源码相对导入必须有原始源码：${artifact} -> ${importPath}`);
    }
  }
  for (const surface of ['src', 'dist']) {
    const prefix = `modules/foundation/ts/${surface}/`;
    const actual = fs.readdirSync(resolve(layout.paths.sdk, prefix)).filter((path) => /\.(?:ts|js)$/u.test(path) && !path.endsWith('.wasm.js')).map((path) => `${prefix}${path}`).sort();
    assert.deepEqual(inventory.filter((path) => path.startsWith(prefix) && /\.(?:ts|js)$/u.test(path) && !path.endsWith('.wasm.js')).sort(), actual, 'TS 根级 inventory 必须与真实物化集合精确一致');
  }
  assert.ok(inventory.every((path) => fs.existsSync(resolve(layout.paths.sdk, path))), '所有 inventory 路径必须实际存在');
  fs.renameSync(sourcePackageRoot, resolve(fixtureRoot, 'restored-foundation-input'));
  const independentReadback = expectedMaterializedPaths({ rootDir: repoRoot, sourceRoot: repoRoot, generatedRoot: layout.paths.generated, nativeRoot: resolve(layout.paths.libraries, 'native'), moduleNames, compositionName: 'ofstd', deliveryRoot: layout.paths.sdk });
  assert.deepEqual(independentReadback, inventory, '独立 delivery 读回应以已物化清单保持同一闭包，不再读取临时生成包');
});

test('Foundation 独立读回显式读取 staged 清单并拒绝缺失、非法路径、两份清单漂移与链接', () => {
  const generatedRoot = resolve(fixtureRoot, 'readback/missing-generated');
  const deliveryRoot = resolve(fixtureRoot, 'readback/delivery');
  const tsRoot = resolve(deliveryRoot, 'modules/foundation/ts');
  const jsRoot = resolve(deliveryRoot, 'modules/foundation/js');
  const artifacts = ['Facade.ts', 'Facade.js', 'Facade.d.ts'];
  const manifest = { name: '@openfsn/ofstd', files: [...artifacts, 'foundation.wasm.js'] };
  const writeManifests = (metadata = manifest, { projectJs = true } = {}) => {
    write(resolve(tsRoot, 'package.json'), `${JSON.stringify(metadata)}\n`);
    const jsMetadata = projectJs ? buildStagedPackageManifest(metadata, 'js') : metadata;
    write(resolve(jsRoot, 'package.json'), `${JSON.stringify(jsMetadata)}\n`);
  };
  writeManifests();
  const physicalPaths = artifacts.flatMap((artifact) => artifact === 'Facade.ts'
    ? [resolve(tsRoot, 'src', artifact)]
    : artifact.endsWith('.d.ts')
      ? [resolve(tsRoot, 'dist', artifact)]
      : [resolve(tsRoot, 'dist', artifact), resolve(jsRoot, artifact)]);
  for (const path of physicalPaths) write(path, 'export {};\n');
  const inspect = () => listFoundationTypeScriptArtifacts(generatedRoot, { deliveryRoot });
  assert.equal(fs.existsSync(generatedRoot), false);
  assert.deepEqual(inspect(), [...artifacts].sort());
  assert.throws(() => listFoundationTypeScriptArtifacts(generatedRoot), /generated package root missing/u, '生产上下文不得回退读取 staged');
  for (const path of [...physicalPaths, resolve(tsRoot, 'package.json'), resolve(jsRoot, 'package.json')]) {
    fs.renameSync(path, `${path}.saved`);
    try {
      assert.throws(inspect, /missing/u, `独立读回必须拒绝缺失产物：${path}`);
    } finally {
      fs.renameSync(`${path}.saved`, path);
    }
  }
  for (const path of ['../escape.js', 'units/../../escape.js', 'units\\escape.js', '/outside.js']) {
    writeManifests({ name: '@openfsn/ofstd', files: [...artifacts, path] }, { projectJs: false });
    assert.throws(inspect, /relative|invalid|escapes/u, '不得在 staged 上下文先过滤非法路径');
  }
  writeManifests();
  write(resolve(jsRoot, 'package.json'), `${JSON.stringify({ files: ['Other.js'] })}\n`);
  assert.throws(inspect, /manifest drift/u);
  writeManifests();
  const sourceDirectory = resolve(tsRoot, 'src');
  const outsideRoot = resolve(fixtureRoot, 'readback/outside');
  fs.mkdirSync(outsideRoot, { recursive: true });
  fs.renameSync(sourceDirectory, `${sourceDirectory}.saved`);
  fs.symlinkSync(outsideRoot, sourceDirectory, 'junction');
  try {
    assert.throws(inspect, /symlink|junction/u);
  } finally {
    fs.unlinkSync(sourceDirectory);
    fs.renameSync(`${sourceDirectory}.saved`, sourceDirectory);
  }
  assert.deepEqual(fs.readdirSync(outsideRoot), [], '独立读回不得写入链接目标');
});

test('Foundation 清单沿用 manifest 并拒绝缺少源码、运行或声明输入及非法路径', () => {
  const generatedRoot = resolve(fixtureRoot, 'manifest/generated');
  const packageRoot = resolve(generatedRoot, 'ts/foundation');
  const artifacts = ['Facade.ts', 'Facade.js', 'Facade.d.ts'];
  const manifestPath = resolve(packageRoot, 'package.json');
  const manifest = { files: [...artifacts, 'foundation.wasm', 'foundation.wasm.js', 'units/', 'docs/api'] };
  write(manifestPath, `${JSON.stringify(manifest)}\n`);
  for (const artifact of [...artifacts, 'foundation.wasm.js']) write(resolve(packageRoot, artifact), 'export {};\n');
  assert.deepEqual(listFoundationTypeScriptArtifacts(generatedRoot), [...artifacts].sort(), 'WASM glue 保持既有独立物化入口');
  for (const artifact of artifacts) {
    const path = resolve(packageRoot, artifact);
    fs.renameSync(path, `${path}.saved`);
    try {
      assert.throws(() => listFoundationTypeScriptArtifacts(generatedRoot), /missing/u, `${artifact} 缺失必须拒绝`);
    } finally {
      fs.renameSync(`${path}.saved`, path);
    }
  }
  for (const path of ['../escape.js', 'units/../../escape.js', 'units\\escape.js', '/outside.js']) {
    write(manifestPath, `${JSON.stringify({ files: [...artifacts, path] })}\n`);
    assert.throws(() => listFoundationTypeScriptArtifacts(generatedRoot), /relative|invalid|escapes/u, '不得先过滤掉非法路径');
  }
});

test('Foundation 根目录或根级产物为真实 Junction 时必须拒绝且不跟随', () => {
  const generatedRoot = resolve(fixtureRoot, 'links/generated');
  const outsideRoot = resolve(fixtureRoot, 'links/outside');
  const packageRoot = resolve(generatedRoot, 'ts/foundation');
  fs.mkdirSync(outsideRoot, { recursive: true });
  fs.mkdirSync(resolve(generatedRoot, 'ts'), { recursive: true });
  fs.symlinkSync(outsideRoot, packageRoot, 'junction');
  try {
    assert.throws(() => listFoundationTypeScriptArtifacts(generatedRoot), /普通目录|symlink|junction/u);
  } finally {
    fs.unlinkSync(packageRoot);
  }
  write(resolve(packageRoot, 'package.json'), '{"files":["Owner.js"]}\n');
  const artifact = resolve(packageRoot, 'Owner.js');
  fs.symlinkSync(outsideRoot, artifact, 'junction');
  try {
    assert.throws(() => listFoundationTypeScriptArtifacts(generatedRoot), /普通文件|symlink|junction/u);
  } finally {
    fs.unlinkSync(artifact);
  }
  assert.deepEqual(fs.readdirSync(outsideRoot), [], '拒绝链接不得写入链接目标');
});
