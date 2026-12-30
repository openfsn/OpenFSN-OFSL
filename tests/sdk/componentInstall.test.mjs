import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs, { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { formatDeliverySlot } from '@openfsn/package-config/directory-roots';
import { createOfslOutputLayoutEnvironment, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { resolveNativeArtifactTarget } from '../../scripts/native/native-artifact-specs.mjs';
import { runReleaseProcess } from '../../scripts/release/lib/release-utils.mjs';
import { sealComponentCandidate } from '../../scripts/sdk/component-delivery.mjs';
import { readDeliveryReceipt, readPlatformIndex, updatePlatformIndex } from '../../scripts/sdk/component-delivery-index.mjs';
import { installComponents } from '../../scripts/sdk/install-components.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const tempRoot = resolve(repoRoot, 'temp');
mkdirSync(tempRoot, { recursive: true });
assert.equal(lstatSync(tempRoot).isSymbolicLink(), false);
assert.equal(realpathSync(tempRoot), tempRoot);
const taskRoot = mkdtempSync(join(tempRoot, 'component-install-'));
writeFileSync(join(taskRoot, 'README.md'), '本目录是组件安装定向测试独占夹具，可由该测试清理。\n');
after(() => {
  assert.ok(relative(tempRoot, taskRoot) && !relative(tempRoot, taskRoot).startsWith(`..${sep}`));
  assert.equal(realpathSync(taskRoot), taskRoot);
  rmSync(taskRoot, { recursive: true });
});
const bytes = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const describe = (path, data) => ({ path, bytes: data.length, sha256: sha256(data) });
function put(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
}
function slotName(stage, version, candidateId) {
  if (stage === 'release') return version;
  if (stage === 'development') return `dev-${version}`;
  return `rc-${version}-${sha256(Buffer.from(candidateId)).slice(0, 16)}`;
}
function fixture(label, { stage = 'release', version = '2.8.3', candidateId = null, target = 'web' } = {}) {
  const root = join(taskRoot, label);
  const platformRoot = join(root, 'dist', target);
  const slotRoot = join(platformRoot, slotName(stage, version, candidateId));
  const projectRoot = join(root, 'consumer');
  mkdirSync(slotRoot, { recursive: true });
  mkdirSync(projectRoot, { recursive: true });
  const config = {
    schemaVersion: 1, name: '@openfsn/example', version: '1.0.0',
    directories: {
      source: ['src'],
      output: { default: 'dist', targets: {}, slots: { development: 'dev-{version}', candidate: 'rc-{version}-{candidateKey}', release: '{version}' }, archives: 'archives', evidence: 'evidence' },
      build: { default: 'build', targets: {}, slot: '{version}-{key}', generated: 'gen', libraries: 'lib', sdk: 'sdk' },
      modules: { default: 'openfsn_modules', targets: {}, web: { js: 'js', ts: 'ts', wasm: 'wasm' }, native: { include: 'include', lib: 'lib', bin: 'bin' } },
    },
    dependencies: { '@openfsn/feature': '2.8.3' },
    build: { mode: 'development', platforms: ['web'] },
  };
  put(join(projectRoot, 'openfsn.package.json'), bytes(config));
  const receipt = { schemaVersion: 1, kind: 'openfsn-delivery', stage, target, version, candidateId, packages: [] };
  function component(name, packageVersion, dependencies = {}, extraFiles = {}) {
    const rootPath = `openfsn_modules/${name.slice(1)}`;
    const packageRoot = join(slotRoot, ...rootPath.split('/'));
    const files = { 'js/index.mjs': Buffer.from('export const answer = 42;\n'), 'ts/index.d.ts': Buffer.from('export declare const answer: number;\n'), ...extraFiles };
    const rows = Object.entries(files).map(([path, content]) => {
      put(join(packageRoot, ...path.split('/')), content);
      return describe(path, content);
    });
    const manifest = { schemaVersion: 1, kind: 'component-package', name, version: packageVersion, target, dependencies,
      sdks: { js: { entry: 'js/index.mjs' }, ts: { declarations: 'ts/index.d.ts' } }, files: rows };
    const manifestBytes = bytes(manifest);
    put(join(packageRoot, 'openfsn.package.json'), manifestBytes);
    const archivePath = `archives/${name.split('/')[1]}-${packageVersion}.tgz`;
    const archiveBytes = Buffer.from(`模拟归档 ${name} ${packageVersion}\n`);
    put(join(slotRoot, ...archivePath.split('/')), archiveBytes);
    const row = { name, version: packageVersion, root: rootPath,
      manifest: describe(`${rootPath}/openfsn.package.json`, manifestBytes), archive: describe(archivePath, archiveBytes) };
    receipt.packages.push(row);
    return { root: packageRoot, row, manifest, manifestBytes };
  }
  const runtime = component('@openfsn/runtime', '2.8.1');
  const feature = component('@openfsn/feature', '2.8.3', { '@openfsn/runtime': '2.8.1' });
  const unused = component('@openfsn/unused', '9.0.0');
  const receiptPath = join(slotRoot, 'delivery-receipt.json');
  const writeReceipt = () => put(receiptPath, bytes(receipt));
  writeReceipt();
  return { root, platformRoot, slotRoot, projectRoot, receipt, receiptPath, writeReceipt, runtime, feature, unused, config,
    indexPath: join(platformRoot, 'openfsn.index.json') };
}

function bindPackage(f, component, metadata, extraFiles = {}) {
  for (const [path, content] of Object.entries({ ...extraFiles, 'package.json': bytes(metadata) })) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content);
    put(join(component.root, ...path.split('/')), data);
    component.manifest.files.push(describe(path, data));
  }
  const manifestBytes = bytes(component.manifest);
  put(join(component.root, 'openfsn.package.json'), manifestBytes);
  component.row.manifest = describe(component.row.manifest.path, manifestBytes);
  f.writeReceipt();
}

test('SQLite Native 单轨验证只接受独立 Native 候选槽', () => {
  const output = join(taskRoot, 'database-validation');
  mkdirSync(output);
  const target = resolveNativeArtifactTarget().outputTarget;
  for (const options of [
    { outputTarget: target, mode: 'development' },
    { outputTarget: 'web', mode: 'release', candidateId: 'db-native-test' },
  ]) {
    const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: output, ...options });
    const args = ['--output-target', options.outputTarget, '--mode', options.mode,
      ...(options.candidateId ? ['--candidate-id', options.candidateId] : [])];
    const result = runReleaseProcess(process.execPath, [
      'scripts/sdk/pack.mjs', '--database-native-validation', '--module', 'database', '--output-root', output, ...args,
    ], { cwd: repoRoot, env: createOfslOutputLayoutEnvironment(layout) });
    assert.ifError(result.error);
    assert.notEqual(result.status, 0);
    assert.match(String(result.stderr), /SQLite Native 验证仅允许独立候选槽/u);
  }
});

test('SQLite 验证标记候选禁止进入固定交付，未准入的 staged sourceRoot 也拒绝提升', () => {
  const target = resolveNativeArtifactTarget().outputTarget;
  const { version } = JSON.parse(readFileSync(join(repoRoot, 'openfsn.package.json'), 'utf8'));
  const identity = { stage: 'candidate', version, candidateId: 'db-native-test' };
  const slot = join(taskRoot, 'database-seal', target, formatDeliverySlot(identity));
  const receiptPath = join(slot, 'delivery-receipt.json');
  const receipt = {
    schemaVersion: 1, kind: 'openfsn-delivery', target, ...identity, sourceCommit: 'a'.repeat(40),
    packages: [{ name: '@openfsn/ofsl-database', version, root: 'openfsn_modules/openfsn/ofsl-database',
      manifest: { path: 'openfsn_modules/openfsn/ofsl-database/openfsn.package.json' },
      archive: { path: 'archives/database.zip' } }],
  };
  put(receiptPath, bytes({ ...receipt, purpose: 'database-native-validation' }));
  assert.throws(() => sealComponentCandidate(slot, { sourceRoot: repoRoot }), /验证候选禁止提升为固定交付/u);
  put(receiptPath, bytes({ ...receipt, purpose: 'database-web-validation' }));
  assert.throws(() => sealComponentCandidate(slot, { sourceRoot: repoRoot }), /验证快照禁止提升为固定交付|禁止提升为固定交付/u);
  const stagedRoot = join(taskRoot, 'database-staged-source');
  const stagedRegistry = JSON.parse(readFileSync(join(repoRoot, 'ofsl/registry/modules.json'), 'utf8'));
  stagedRegistry.activeProfiles = stagedRegistry.activeProfiles.filter((item) => item !== 'database');
  stagedRegistry.modules.database.stage = 'staged';
  put(join(stagedRoot, 'ofsl/registry/modules.json'), bytes(stagedRegistry));
  const stagedSlot = join(stagedRoot, 'dist', target, formatDeliverySlot(identity));
  put(join(stagedSlot, 'delivery-receipt.json'), bytes(receipt));
  assert.throws(() => sealComponentCandidate(stagedSlot, { sourceRoot: stagedRoot }), /固定交付要求 database 已准入/u);
});

test('Web 根据清单绑定的 npm exports 映射公开子路径并排除 Node 专用入口', () => {
  const f = fixture('package-exports');
  const paths = {
    'js/browser.mjs': 'export const browser = true;\n',
    'js/FilesystemTypes.js': 'export {};\n', 'ts/FilesystemTypes.d.ts': 'export {};\n',
    'js/Assets.js': 'export {};\n', 'ts/Assets.d.ts': 'export {};\n',
    'js/units/numeric/Numeric.js': 'export {};\n', 'ts/units/numeric/Numeric.d.ts': 'export {};\n',
    'js/node-only.js': 'export {};\n', 'docs/api.json': '{}\n',
  };
  bindPackage(f, f.feature, { name: '@openfsn/feature', version: '2.8.3', exports: {
    '.': { types: './ts/index.d.ts', browser: './js/browser.mjs', import: './js/index.mjs' },
    './FilesystemTypes': { types: './ts/FilesystemTypes.d.ts', default: './js/FilesystemTypes.js' },
    './assets': { types: './ts/Assets.d.ts', default: './js/Assets.js' },
    './numeric': { browser: { types: './ts/units/numeric/Numeric.d.ts', import: './js/units/numeric/Numeric.js' } },
    './api': './docs/api.json', './node-only': { node: './js/node-only.js' },
  } }, paths);
  bindPackage(f, f.runtime, { name: '@openfsn/runtime', version: '2.8.1', openfsn: { supportedHosts: ['node', 'cli'] },
    exports: { '.': { import: './js/index.mjs' } } });
  updatePlatformIndex({ platformRoot: f.platformRoot, receiptPath: f.receiptPath });
  const result = installComponents({ projectRoot: f.projectRoot, indexPath: f.indexPath, version: '2.8.3' });
  const { imports } = result.references.importMap;
  const { paths: typePaths } = result.references.typescript;
  assert.equal(imports['@openfsn/feature'], './openfsn_modules/openfsn/feature/js/browser.mjs');
  assert.equal(imports['@openfsn/feature/FilesystemTypes'], './openfsn_modules/openfsn/feature/js/FilesystemTypes.js');
  assert.equal(imports['@openfsn/feature/assets'], './openfsn_modules/openfsn/feature/js/Assets.js');
  assert.equal(imports['@openfsn/feature/numeric'], './openfsn_modules/openfsn/feature/js/units/numeric/Numeric.js');
  assert.equal(imports['@openfsn/feature/api'], './openfsn_modules/openfsn/feature/docs/api.json');
  assert.deepEqual(typePaths['@openfsn/feature/FilesystemTypes'], ['./openfsn_modules/openfsn/feature/ts/FilesystemTypes.d.ts']);
  assert.deepEqual(typePaths['@openfsn/feature/assets'], ['./openfsn_modules/openfsn/feature/ts/Assets.d.ts']);
  assert.deepEqual(typePaths['@openfsn/feature/numeric'], ['./openfsn_modules/openfsn/feature/ts/units/numeric/Numeric.d.ts']);
  assert.equal(Object.hasOwn(imports, '@openfsn/feature/node-only'), false);
  assert.equal(Object.hasOwn(imports, '@openfsn/runtime'), false);
});

test('npm exports 越界、缺少清单绑定或包身份不符时拒绝且不写入', () => {
  for (const kind of ['越界', '未声明', '错误名称', '错误版本']) {
    const f = fixture(`exports-invalid-${kind}`);
    const metadata = { name: '@openfsn/feature', version: '2.8.3', exports: { '.': './js/index.mjs' } };
    if (kind === '越界') metadata.exports['./bad'] = '../outside.js';
    if (kind === '未声明') metadata.exports['./bad'] = './js/missing.js';
    if (kind === '错误名称') metadata.name = '@openfsn/other';
    if (kind === '错误版本') metadata.version = '2.8.2';
    bindPackage(f, f.feature, metadata);
    updatePlatformIndex({ platformRoot: f.platformRoot, receiptPath: f.receiptPath });
    assert.throws(() => installComponents({ projectRoot: f.projectRoot, indexPath: f.indexPath, version: '2.8.3' }));
    assert.equal(existsSync(join(f.projectRoot, 'openfsn_modules')), false);
    assert.equal(existsSync(join(f.projectRoot, 'openfsn.lock.json')), false);
  }
});

test('固定槽索引支持真实 CLI 安装依赖闭包、读取 SDK 和重复验证', async () => {
  const f = fixture('happy');
  const updated = updatePlatformIndex({ platformRoot: f.platformRoot, receiptPath: f.receiptPath });
  assert.equal(updated.indexPath, f.indexPath);
  assert.equal(readPlatformIndex({ indexPath: f.indexPath }).index.target, 'web');
  assert.equal(readDeliveryReceipt({ receiptPath: f.receiptPath }).packages.length, 3);
  const args = [resolve(repoRoot, 'scripts/sdk/install-components.mjs'), '--project-root', f.projectRoot, '--index', f.indexPath, '--version', '2.8.3'];
  const run = () => runReleaseProcess(process.execPath, args, { cwd: repoRoot, windowsHide: true });
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  const result = JSON.parse(first.stdout);
  assert.deepEqual(result.packages.map((pkg) => pkg.name), ['@openfsn/feature', '@openfsn/runtime']);
  assert.equal(result.references.importMap.imports['@openfsn/feature'], './openfsn_modules/openfsn/feature/js/index.mjs');
  assert.deepEqual(result.references.typescript.paths['@openfsn/feature'], ['./openfsn_modules/openfsn/feature/ts/index.d.ts']);
  const installed = join(f.projectRoot, 'openfsn_modules', 'openfsn', 'feature');
  assert.deepEqual(readFileSync(join(installed, 'js/index.mjs')), readFileSync(join(f.feature.root, 'js/index.mjs')));
  assert.equal((await import(pathToFileURL(join(installed, 'js/index.mjs')).href)).answer, 42);
  assert.equal(existsSync(join(f.projectRoot, 'openfsn_modules/openfsn/unused')), false);
  assert.equal(existsSync(join(f.projectRoot, 'node_modules')), false);
  const lock = readFileSync(join(f.projectRoot, 'openfsn.lock.json'));
  const second = run();
  assert.equal(second.status, 0, second.stderr);
  assert.deepEqual(readFileSync(join(f.projectRoot, 'openfsn.lock.json')), lock);
  const relocated = join(f.root, 'relocated', 'web');
  mkdirSync(dirname(relocated), { recursive: true });
  cpSync(f.platformRoot, relocated, { recursive: true, errorOnExist: true });
  const again = installComponents({ projectRoot: f.projectRoot, indexPath: join(relocated, 'openfsn.index.json'), version: '2.8.3' });
  assert.equal(again.alreadyInstalled, true);
  assert.deepEqual(readFileSync(join(f.projectRoot, 'openfsn.lock.json')), lock);
});

test('组件内容漂移、额外文件和缺失闭包在写入消费目录前拒绝', () => {
  for (const kind of ['内容', '额外文件', '闭包']) {
    const f = fixture(`invalid-${kind}`);
    updatePlatformIndex({ platformRoot: f.platformRoot, receiptPath: f.receiptPath });
    if (kind === '内容') put(join(f.feature.root, 'js/index.mjs'), Buffer.from('内容已变'));
    if (kind === '额外文件') put(join(f.feature.root, 'untracked.txt'), '非清单文件');
    if (kind === '闭包') {
      f.config.dependencies['@openfsn/missing'] = '1.0.0';
      put(join(f.projectRoot, 'openfsn.package.json'), bytes(f.config));
    }
    assert.throws(() => installComponents({ projectRoot: f.projectRoot, indexPath: f.indexPath, version: '2.8.3' }));
    assert.equal(existsSync(join(f.projectRoot, 'openfsn_modules')), false);
    assert.equal(existsSync(join(f.projectRoot, 'openfsn.lock.json')), false);
  }
});

test('已有目标目录与链接不被覆盖或追随', () => {
  const f = fixture('existing');
  updatePlatformIndex({ platformRoot: f.platformRoot, receiptPath: f.receiptPath });
  const outside = join(f.root, 'external');
  mkdirSync(outside);
  put(join(outside, 'keep.txt'), '原有字节');
  symlinkSync(outside, join(f.projectRoot, 'openfsn_modules'), 'junction');
  assert.throws(() => installComponents({ projectRoot: f.projectRoot, indexPath: f.indexPath, version: '2.8.3' }));
  assert.equal(readFileSync(join(outside, 'keep.txt'), 'utf8'), '原有字节');
  assert.equal(existsSync(join(outside, 'openfsn')), false);
});

test('开发槽不能消费，已有锁不允许切换候选身份', () => {
  const dev = fixture('development', { stage: 'development' });
  updatePlatformIndex({ platformRoot: dev.platformRoot, receiptPath: dev.receiptPath });
  assert.throws(() => installComponents({ projectRoot: dev.projectRoot, indexPath: dev.indexPath, version: '2.8.3' }));
  assert.equal(existsSync(join(dev.projectRoot, 'openfsn_modules')), false);
  const fixed = fixture('locked');
  updatePlatformIndex({ platformRoot: fixed.platformRoot, receiptPath: fixed.receiptPath });
  installComponents({ projectRoot: fixed.projectRoot, indexPath: fixed.indexPath, version: '2.8.3' });
  const oldLock = readFileSync(join(fixed.projectRoot, 'openfsn.lock.json'));
  const oldFile = readFileSync(join(fixed.projectRoot, 'openfsn_modules/openfsn/feature/js/index.mjs'));
  assert.throws(() => installComponents({ projectRoot: fixed.projectRoot, indexPath: fixed.indexPath, version: '2.8.3', candidateId: 'other' }));
  assert.deepEqual(readFileSync(join(fixed.projectRoot, 'openfsn.lock.json')), oldLock);
  assert.deepEqual(readFileSync(join(fixed.projectRoot, 'openfsn_modules/openfsn/feature/js/index.mjs')), oldFile);
});

test('受管索引不覆盖变更过的固定槽，也拒绝重名和大小写路径别名', () => {
  const f = fixture('frozen');
  updatePlatformIndex({ platformRoot: f.platformRoot, receiptPath: f.receiptPath });
  const indexBytes = readFileSync(f.indexPath);
  put(join(f.slotRoot, ...f.feature.row.archive.path.split('/')), '已变更归档');
  assert.throws(() => updatePlatformIndex({ platformRoot: f.platformRoot, receiptPath: f.receiptPath }));
  assert.deepEqual(readFileSync(f.indexPath), indexBytes);
  const duplicate = fixture('duplicate');
  duplicate.receipt.packages.push(duplicate.receipt.packages[0]);
  duplicate.writeReceipt();
  assert.throws(() => readDeliveryReceipt({ receiptPath: duplicate.receiptPath }));
  const alias = fixture('alias');
  alias.feature.manifest.files.push({ ...alias.feature.manifest.files[0], path: 'JS/index.mjs' });
  const manifestBytes = bytes(alias.feature.manifest);
  put(join(alias.feature.root, 'openfsn.package.json'), manifestBytes);
  alias.feature.row.manifest = describe(alias.feature.row.manifest.path, manifestBytes);
  alias.writeReceipt();
  assert.throws(() => readDeliveryReceipt({ receiptPath: alias.receiptPath }));
  const foreignIndex = fixture('index-alias');
  const aliasPath = join(foreignIndex.platformRoot, 'Openfsn.index.json');
  put(aliasPath, '不属于本次任务的文件');
  assert.throws(() => updatePlatformIndex({ platformRoot: foreignIndex.platformRoot, receiptPath: foreignIndex.receiptPath }));
  assert.equal(readFileSync(aliasPath, 'utf8'), '不属于本次任务的文件');
});

// Windows 下连续覆写新建的 openfsn.index.json 时可能遭遇杀毒/索引器瞬时占用导致 rename EPERM，仅对这类瞬时系统锁做有限次退避重试。
function updatePlatformIndexWithWinRetry(options) {
  const retryDelay = new Int32Array(new SharedArrayBuffer(4));
  for (let attempt = 0; ; attempt += 1) {
    try {
      return updatePlatformIndex(options);
    } catch (error) {
      if (process.platform !== 'win32' || !['EPERM', 'EBUSY'].includes(error?.code) || attempt >= 5) {
        throw error;
      }
      Atomics.wait(retryDelay, 0, 0, 50 * (attempt + 1));
    }
  }
}

test('不同固定槽并存并可显式消费候选', () => {
  const fixed = fixture('several');
  const candidate = fixture('candidate-source', { stage: 'candidate', candidateId: 'proof-1' });
  updatePlatformIndexWithWinRetry({ platformRoot: fixed.platformRoot, receiptPath: fixed.receiptPath });
  const candidateSlot = join(fixed.platformRoot, basename(candidate.slotRoot));
  cpSync(candidate.slotRoot, candidateSlot, { recursive: true, errorOnExist: true });
  updatePlatformIndexWithWinRetry({ platformRoot: fixed.platformRoot, receiptPath: join(candidateSlot, 'delivery-receipt.json') });
  assert.equal(readPlatformIndex({ indexPath: fixed.indexPath }).index.slots.length, 2);
  const result = installComponents({ projectRoot: fixed.projectRoot, indexPath: fixed.indexPath, version: '2.8.3', candidateId: 'proof-1' });
  assert.equal(result.stage, 'candidate');
  assert.equal(result.candidateId, 'proof-1');
  const lock = JSON.parse(readFileSync(join(fixed.projectRoot, 'openfsn.lock.json'), 'utf8'));
  assert.equal(lock.slot.candidateId, 'proof-1');
});

test('安装仅读所选槽内的依赖闭包', () => {
  const fixed = fixture('selected-slot');
  const dev = fixture('unselected-slot', { stage: 'development', version: '2.8.4' });
  updatePlatformIndexWithWinRetry({ platformRoot: fixed.platformRoot, receiptPath: fixed.receiptPath });
  const devSlot = join(fixed.platformRoot, basename(dev.slotRoot));
  cpSync(dev.slotRoot, devSlot, { recursive: true, errorOnExist: true });
  updatePlatformIndexWithWinRetry({ platformRoot: fixed.platformRoot, receiptPath: join(devSlot, 'delivery-receipt.json') });
  put(join(devSlot, 'delivery-receipt.json'), '无关开发槽发生变化');
  put(join(fixed.unused.root, 'js/index.mjs'), '无关组件发生变化');
  const installed = installComponents({ projectRoot: fixed.projectRoot, indexPath: fixed.indexPath, version: '2.8.3' });
  assert.deepEqual(installed.packages.map(({ name }) => name), ['@openfsn/feature', '@openfsn/runtime']);
});

test('Native CMake 与 Web WASM 引用仅指向清单资产', () => {
  for (const target of ['web', 'windows-x64']) {
    const f = fixture(`surfaces-${target}`, { target });
    const files = target === 'web'
      ? { 'wasm/core.wasm': Buffer.from([0, 97, 115, 109]), 'wasm/core.wasm.js': Buffer.from('export default {};\n') }
      : { 'include/api.h': Buffer.from('#pragma once\n'), 'OFSLConfig.cmake': Buffer.from('set(OFSL_FOUND TRUE)\n') };
    for (const [path, data] of Object.entries(files)) {
      put(join(f.feature.root, ...path.split('/')), data);
      f.feature.manifest.files.push(describe(path, data));
    }
    if (target === 'web') f.feature.manifest.sdks.wasm = { units: { core: { binary: 'wasm/core.wasm', loader: 'wasm/core.wasm.js' } } };
    else {
      f.feature.manifest.sdks.c = { headers: ['include/api.h'] };
      f.feature.manifest.sdks.cmake = { config: 'OFSLConfig.cmake', targets: ['OFSL::Core'] };
    }
    const manifestBytes = bytes(f.feature.manifest);
    put(join(f.feature.root, 'openfsn.package.json'), manifestBytes);
    f.feature.row.manifest = describe(f.feature.row.manifest.path, manifestBytes);
    f.writeReceipt();
    updatePlatformIndex({ platformRoot: f.platformRoot, receiptPath: f.receiptPath });
    const result = installComponents({ projectRoot: f.projectRoot, indexPath: f.indexPath, version: '2.8.3' });
    if (target === 'web') {
      assert.equal(result.packages[0].sdks.wasm.units.core.binary, 'wasm/core.wasm');
      assert.deepEqual(readFileSync(join(f.projectRoot, 'openfsn_modules/openfsn/feature/wasm/core.wasm')), files['wasm/core.wasm']);
    } else {
      assert.deepEqual(result.references.cmake, [{ name: '@openfsn/feature', config: './openfsn_modules/openfsn/feature/OFSLConfig.cmake', targets: ['OFSL::Core'] }]);
      assert.deepEqual(readFileSync(join(f.projectRoot, 'openfsn_modules/openfsn/feature/include/api.h')), files['include/api.h']);
    }
  }
});

test('锁文件写入发生 I/O 失败时撤销本次创建的组件与目录', () => {
  const f = fixture('failed-write');
  updatePlatformIndex({ platformRoot: f.platformRoot, receiptPath: f.receiptPath });
  const originalOpen = fs.openSync;
  const originalWrite = fs.writeFileSync;
  const lockPath = join(f.projectRoot, 'openfsn.lock.json');
  let lockFd;
  fs.openSync = function (path, ...args) {
    const fd = originalOpen.call(this, path, ...args);
    if (path === lockPath) lockFd = fd;
    return fd;
  };
  fs.writeFileSync = function (path, ...args) {
    if (lockFd !== undefined && path === lockFd) throw Object.assign(new Error('模拟磁盘写入失败'), { code: 'ENOSPC' });
    return originalWrite.call(this, path, ...args);
  };
  syncBuiltinESMExports();
  try {
    assert.throws(() => installComponents({ projectRoot: f.projectRoot, indexPath: f.indexPath, version: '2.8.3' }), /磁盘写入失败/u);
  } finally {
    fs.openSync = originalOpen;
    fs.writeFileSync = originalWrite;
    syncBuiltinESMExports();
  }
  assert.equal(existsSync(lockPath), false);
  assert.equal(existsSync(join(f.projectRoot, 'openfsn_modules')), false);
});
