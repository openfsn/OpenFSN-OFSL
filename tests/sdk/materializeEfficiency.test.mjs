import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { relative, resolve, sep } from 'node:path';
import test from 'node:test';

import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { loadModulesRegistry } from '../../scripts/generator/load-sdk-targets.mjs';
import { createOfslOutputLayoutEnvironment, resolveOfslOutputLayout, resolveOfslLayoutPath } from '../../scripts/lib/ofsl-output-layout.mjs';
import { nativeBinaryArtifactSpecs, resolveNativeCppSdkMode } from '../../scripts/native/native-artifact-specs.mjs';
import { compileTypeScriptSdkPackage, createPreferredTypeScriptEnvironment, createTypeScriptCompilationBatch, loadManagedTypeScript } from '../../scripts/sdk/build-sdk.mjs';
import { runMaterialize } from '../../scripts/sdk/materialize-delivery.mjs';
import { materializeOfstdPackageAssets } from '../../scripts/sdk/materialize-ofstd-package.mjs';
import { tsPackage } from '../../scripts/sdk/sdk-packages.mjs';
import { writeWasmArtifactReceipt } from '../../scripts/wasm/wasm-artifact-freshness.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const tempRoot = resolve(repoRoot, 'temp');
const fixtureRoot = fs.mkdtempSync(resolve(tempRoot, 'materialize-efficiency-'));
fs.writeFileSync(resolve(fixtureRoot, 'README.md'), '本目录属于 SDK 物化效率测试独占夹具，测试结束后由本测试清理。\n');
test.after(() => {
  assert.ok(fixtureRoot.startsWith(`${tempRoot}${sep}`), '夹具必须位于本仓 temp/**');
  assert.equal(fs.lstatSync(fixtureRoot).isSymbolicLink(), false, '夹具根不得是 symlink/Junction');
  assert.equal(fs.realpathSync(fixtureRoot), resolve(fixtureRoot), '夹具 realpath 必须仍是本次独占目录');
  snapshotFiles(fixtureRoot);
  fs.rmSync(fixtureRoot, { recursive: true, force: false });
});

function writeFixture(path, bytes) {
  fs.mkdirSync(resolve(path, '..'), { recursive: true });
  fs.writeFileSync(path, bytes);
}

function snapshotFiles(root) {
  const files = new Map();
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      assert.equal(entry.isSymbolicLink(), false);
      if (entry.isDirectory()) visit(path);
      else files.set(relative(root, path).replaceAll('\\', '/'), fs.readFileSync(path));
    }
  };
  visit(root);
  return files;
}

test('full 与 wasm-ts 物化当次 owner 闭包且重跑刷新旧交付字节', async () => {
  const outputRoot = resolve(fixtureRoot, 'numeric');
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: outputRoot, mode: 'development' });
  fs.mkdirSync(layout.paths.packages, { recursive: true });
  const generated = runGenerator({ moduleNames: ['numeric'], outputRoot, generatedRoot: layout.paths.generated, mode: layout.paths.mode, packageLicense: layout.config.license, apiPath: layout.config.api });
  assert.deepEqual(generated.failures, []);
  const { toolchain } = createPreferredTypeScriptEnvironment({ root: repoRoot, environment: { ...process.env, ...createOfslOutputLayoutEnvironment(layout) } });
  const typescriptApi = loadManagedTypeScript(toolchain.typescriptRoot);
  const compilationBatch = createTypeScriptCompilationBatch({ typescriptApi });
  const sdkPackage = tsPackage('numeric', { rootDir: repoRoot, registryRoot: repoRoot, generatedRoot: layout.paths.generated });
  compileTypeScriptSdkPackage({
    sourceRoot: sdkPackage.dir,
    outputRoot: sdkPackage.dir,
    entryTsFile: sdkPackage.tsEntry,
    root: repoRoot,
    generatedRoot: layout.paths.generated,
    toolchain,
    typescriptApi,
    compilationBatch,
  });
  const profile = loadModulesRegistry({ rootDir: repoRoot }).modules.numeric;
  const cppSdkMode = resolveNativeCppSdkMode({ unit: 'numeric', family: profile.family });
  for (const spec of [...nativeBinaryArtifactSpecs({ unit: 'numeric', cppSdkMode: 'none' }), ...nativeBinaryArtifactSpecs({ unit: 'numeric', family: profile.family, cppSdkMode })]) {
    writeFixture(resolveOfslLayoutPath(layout, spec.path), Buffer.from('物化回归 Native 载体\n'));
  }
  for (const [suffix, bytes] of [['wasm', Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0])], ['js', 'export default function createFixtureWasm() {}\n']]) {
    writeFixture(resolveOfslLayoutPath(layout, `dist/wasm/numeric/numeric.${suffix}`), bytes);
  }
  // receipt 仅绑定本测试合成载体，不证明真实 WASM 可执行。
  writeWasmArtifactReceipt('numeric', repoRoot, { generatedRoot: layout.paths.generated });

  const originalCopy = fs.cpSync;
  const originalCopyFile = fs.copyFileSync;
  const ownerCopies = new Map();
  const fileCopies = new Map();
  let directoryCopies = 0;
  let recursiveFileCopies = 0;
  let recursiveCopyDepth = 0;
  let observeCopies = true;
  const recordCopy = (source, target) => {
    const path = relative(layout.paths.sdk, target).replaceAll('\\', '/');
    if (path.startsWith('../')) return;
    if (fs.lstatSync(source).isFile()) fileCopies.set(path, (fileCopies.get(path) ?? 0) + 1);
    if (/^modules\/numeric\/(?:ts\/(?:src|dist)|js)\/owners\//u.test(path)) ownerCopies.set(path, (ownerCopies.get(path) ?? 0) + 1);
  };
  fs.cpSync = (source, target, ...args) => {
    recordCopy(source, target);
    if (resolve(target).startsWith(`${layout.paths.sdk}${sep}`)) {
      if (fs.lstatSync(source).isDirectory()) {
        directoryCopies += 1;
        assert.equal(args[0]?.recursive, true, '目录必须保留递归复制');
      } else if (fs.lstatSync(source).isFile() && !fs.existsSync(target)) recursiveFileCopies += 1;
    }
    recursiveCopyDepth += 1;
    try {
      return originalCopy(source, target, ...args);
    } finally {
      recursiveCopyDepth -= 1;
    }
  };
  fs.copyFileSync = (source, target, ...args) => {
    if (observeCopies && recursiveCopyDepth === 0 && resolve(target).startsWith(`${layout.paths.sdk}${sep}`)) {
      recordCopy(source, target);
      assert.equal(args[0], fs.constants.COPYFILE_EXCL, '新普通目标必须拒绝覆盖并发创建的目标');
    }
    return originalCopyFile(source, target, ...args);
  };
  syncBuiltinESMExports();
  try {
    for (let iteration = 0; iteration < 2; iteration += 1) {
      ownerCopies.clear();
      fileCopies.clear();
      directoryCopies = 0;
      recursiveFileCopies = 0;
      await runMaterialize({ moduleNames: ['numeric'], profileName: 'numeric', sourceRoot: repoRoot, outputRoot, mode: layout.paths.mode, skipBuild: true, generatedAt: '2026-10-13T00:00:00.000Z' });
      for (const side of ['c', 'cpp', 'ts', 'js']) {
        const path = `modules/numeric/${side}/metadata/permission-catalog/numeric.json`;
        assert.deepEqual(fs.readFileSync(resolve(layout.paths.sdk, path)), fs.readFileSync(resolve(layout.paths.generated, 'metadata/permission-catalog/numeric.json')));
      }
      for (const side of ['ts', 'js']) {
        const manifest = JSON.parse(fs.readFileSync(resolve(layout.paths.sdk, `modules/numeric/${side}/package.json`), 'utf8'));
        assert.ok(manifest.files.includes('metadata/permission-catalog'), 'staged 包必须实际打包根目录权限目录');
      }
      for (const side of ['c', 'cpp']) {
        assert.deepEqual(fs.readFileSync(resolve(layout.paths.sdk, `modules/numeric/${side}/include/ofsn_policy.h`)), fs.readFileSync(resolve(repoRoot, 'cpp/runtime/ofsn_policy.h')));
      }
      assert.ok(fileCopies.size > 0, '必须实际复制普通文件');
      assert.equal(recursiveFileCopies, 0, '新普通文件目标不应使用递归 cp');
      assert.ok(directoryCopies > 0, '目录必须实际使用原递归 cp');
      assert.ok(ownerCopies.size > 0, '必须实际搬运 Generator owner 闭包');
      for (const [path, count] of ownerCopies) {
        assert.equal(count, 1, `同一正式物化中的 owner 目标不得重复搬运：${path}`);
        const ownerPath = path.slice(path.indexOf('/owners/') + 1);
        assert.deepEqual(fs.readFileSync(resolve(layout.paths.sdk, path)), fs.readFileSync(resolve(layout.paths.generated, 'ts', 'numeric', ownerPath)));
        assert.equal(fs.statSync(resolve(layout.paths.sdk, path)).mode, fs.statSync(resolve(layout.paths.generated, 'ts', 'numeric', ownerPath)).mode, '复制必须保持源文件权限');
        if (iteration === 0) fs.writeFileSync(resolve(layout.paths.sdk, path), '上次旧交付字节\n');
      }
    }
  } finally {
    observeCopies = false;
    fs.cpSync = originalCopy;
    fs.copyFileSync = originalCopyFile;
    syncBuiltinESMExports();
  }
  const deliverySnapshot = snapshotFiles(layout.paths.sdk);
  const manifestPath = resolve(layout.paths.sdk, 'manifest.json');
  const originalManifest = fs.readFileSync(manifestPath);
  for (const interruption of ['写入中断', '并发创建']) {
    let copyInterrupted = false;
    let collidedSource;
    let originalSource;
    fs.copyFileSync = (source, target, ...args) => {
      if (!copyInterrupted && resolve(target).startsWith(`${layout.paths.sdk}${sep}`) && relative(layout.paths.sdk, target).replaceAll('\\', '/').includes('/owners/')) {
        copyInterrupted = true;
        if (interruption === '并发创建') {
          collidedSource = source;
          originalSource = fs.readFileSync(source);
          fs.linkSync(source, target);
          return originalCopyFile(source, target, ...args);
        }
        originalCopyFile(source, target, ...args);
        throw new Error('测试注入普通文件复制中断');
      }
      return originalCopyFile(source, target, ...args);
    };
    syncBuiltinESMExports();
    try {
      await assert.rejects(() => runMaterialize({ moduleNames: ['numeric'], profileName: 'numeric', sourceRoot: repoRoot, outputRoot, mode: layout.paths.mode, skipBuild: true }), interruption === '并发创建' ? { code: 'EEXIST' } : /测试注入普通文件复制中断/u);
      assert.equal(copyInterrupted, true, '必须在真实普通文件复制路径注入故障');
      if (collidedSource) assert.deepEqual(fs.readFileSync(collidedSource), originalSource, '并发 hardlink 目标不得改写源文件');
      assert.deepEqual(fs.readFileSync(manifestPath), originalManifest, '复制失败必须恢复 manifest 原字节');
      assert.deepEqual(snapshotFiles(layout.paths.sdk), deliverySnapshot, '复制失败必须恢复完整已有交付原字节');
    } finally {
      fs.copyFileSync = originalCopyFile;
      syncBuiltinESMExports();
    }
  }
  await assert.rejects(() => runMaterialize({ moduleNames: ['math'], profileName: 'math', sourceRoot: repoRoot, outputRoot, deliveryRoot: layout.paths.sdk, mode: layout.paths.mode, skipBuild: true }), /现有 SDK delivery manifest identity 不匹配/u);
  assert.deepEqual(fs.readFileSync(manifestPath), originalManifest, 'identity 不匹配必须保留现有 manifest 原字节');
  assert.deepEqual(snapshotFiles(layout.paths.sdk), deliverySnapshot, 'identity 不匹配不得改变既有交付');
  await assert.rejects(() => runMaterialize({ moduleNames: ['numeric'], profileName: 'numeric', sourceRoot: repoRoot, outputRoot, deliveryRoot: layout.paths.sdk, mode: layout.paths.mode, releaseVersion: layout.config.version, skipBuild: true }), /现有 SDK delivery manifest identity 不匹配/u);
  assert.deepEqual(fs.readFileSync(manifestPath), originalManifest, '相同选择的版本冲突必须保留 manifest 原字节');
  assert.deepEqual(snapshotFiles(layout.paths.sdk), deliverySnapshot, '相同选择的版本冲突不得改变既有交付');
  const packagePath = resolve(layout.paths.generated, 'ts', 'numeric', 'package.json');
  const originalPackage = fs.readFileSync(packagePath);
  const packageJson = JSON.parse(originalPackage.toString('utf8'));
  packageJson.exports['.']['openfsn-src'] = './Missing.ts';
  fs.writeFileSync(packagePath, `${JSON.stringify(packageJson)}\n`);
  try {
    await assert.rejects(() => runMaterialize({ moduleNames: ['numeric'], profileName: 'numeric', sourceRoot: repoRoot, outputRoot, mode: layout.paths.mode, skipBuild: true }), /source barrel 不存在或越界/u);
    assert.deepEqual(snapshotFiles(layout.paths.sdk), deliverySnapshot, '当次 source owner plan 失效必须拒绝并恢复已有交付原字节');
  } finally {
    fs.writeFileSync(packagePath, originalPackage);
  }
  for (const path of new Set([...nativeBinaryArtifactSpecs({ unit: 'numeric', cppSdkMode: 'none' }), ...nativeBinaryArtifactSpecs({ unit: 'numeric', family: profile.family, cppSdkMode })].map((spec) => spec.path))) {
    fs.rmSync(resolveOfslLayoutPath(layout, path));
  }
  const projectionRoot = resolve(outputRoot, 'wasm-ts');
  const request = { moduleNames: ['numeric'], profileName: 'numeric', sourceRoot: repoRoot,
    outputRoot, deliveryRoot: projectionRoot, deliverySurface: 'wasm-ts', mode: layout.paths.mode, skipBuild: true };
  for (let iteration = 0; iteration < 2; iteration += 1) {
    await runMaterialize(request);
    const manifest = JSON.parse(fs.readFileSync(resolve(projectionRoot, 'manifest.json'), 'utf8'));
    assert.equal(manifest.deliverySurface, 'wasm-ts');
    assert.equal(manifest.files.some(({ path }) => /\/(?:c|cpp|js)\/|^consumer\//u.test(path)), false);
    const tsRoot = resolve(projectionRoot, 'modules/numeric/ts');
    assert.deepEqual(fs.readFileSync(resolve(tsRoot, 'metadata/permission-catalog/numeric.json')),
      fs.readFileSync(resolve(layout.paths.generated, 'metadata/permission-catalog/numeric.json')));
    for (const path of ['src/owners', 'dist/owners']) {
      const owners = snapshotFiles(resolve(tsRoot, path));
      assert.ok(owners.size > 0, '投影必须保留真实 owner 闭包');
      for (const [file, bytes] of owners) {
        assert.deepEqual(bytes, fs.readFileSync(resolve(layout.paths.generated, 'ts/numeric/owners', file)));
        if (iteration === 0) fs.writeFileSync(resolve(tsRoot, path, file), '旧投影字节\n');
      }
    }
  }
  const projectionSnapshot = snapshotFiles(projectionRoot);
  const permissionSource = resolve(layout.paths.generated, 'metadata/permission-catalog/numeric.json');
  const permissionBytes = fs.readFileSync(permissionSource);
  try {
    fs.writeFileSync(permissionSource, Buffer.concat([permissionBytes, Buffer.from('\n')]));
    await assert.rejects(() => runMaterialize(request), /权限目录.*字节不一致/u);
    assert.deepEqual(snapshotFiles(projectionRoot), projectionSnapshot, '权限目录失鲜拒绝后必须恢复投影原字节');
  } finally { fs.writeFileSync(permissionSource, permissionBytes); }
});

test('OFSTD 单次 assets 物化只遍历一次已校验 manifest 文件树', () => {
  const generatedRoot = resolve(fixtureRoot, 'manifest', 'generated');
  const packageRoot = resolve(generatedRoot, 'ts', 'foundation');
  const deliveryRoot = resolve(fixtureRoot, 'manifest', 'sdk');
  const manifest = { name: '@openfsn/ofstd', files: ['owners/'], exports: { './owner': './owners/Owner.js' } };
  writeFixture(resolve(packageRoot, 'package.json'), `${JSON.stringify(manifest)}\n`);
  writeFixture(resolve(packageRoot, 'owners', 'Owner.js'), 'export class Owner {}\n');
  for (const surface of ['ts', 'js']) writeFixture(resolve(deliveryRoot, 'modules', 'foundation', surface, 'package.json'), `${JSON.stringify(manifest)}\n`);
  const originalReadDirectory = fs.readdirSync;
  let sourceTreeReads = 0;
  fs.readdirSync = (path, ...args) => {
    if (resolve(path) === resolve(packageRoot, 'owners')) sourceTreeReads += 1;
    return originalReadDirectory(path, ...args);
  };
  syncBuiltinESMExports();
  try {
    const requiredPaths = materializeOfstdPackageAssets({ sourceRoot: repoRoot, generatedRoot, deliveryRoot, profileName: 'ofstd', deliverySurface: 'full', moduleNames: loadModulesRegistry({ rootDir: repoRoot }).sdkCompositions.ofstd.contractUnits });
    assert.equal(sourceTreeReads, 1, '同一次物化应复用已校验文件集，而非重新扫描原包');
    assert.deepEqual(requiredPaths, ['modules/foundation/js/owners/Owner.js', 'modules/foundation/js/package.json', 'modules/foundation/ts/owners/Owner.js', 'modules/foundation/ts/package.json']);
    for (const surface of ['ts', 'js']) assert.deepEqual(fs.readFileSync(resolve(deliveryRoot, 'modules', 'foundation', surface, 'owners', 'Owner.js')), fs.readFileSync(resolve(packageRoot, 'owners', 'Owner.js')));
  } finally {
    fs.readdirSync = originalReadDirectory;
    syncBuiltinESMExports();
  }
});
