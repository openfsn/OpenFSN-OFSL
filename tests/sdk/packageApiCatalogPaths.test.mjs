import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import test from 'node:test';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { writePackageApiCatalog } from '../../scripts/sdk/package-api-catalog.mjs';
import { repoRoot } from '../config/testSupport.mjs';

const taskRoot = resolve(repoRoot, 'temp/p42-catalog-remaining-backend-testing-20261014');
fs.mkdirSync(taskRoot, { recursive: true });
assert.equal(fs.lstatSync(taskRoot).isSymbolicLink(), false);
try {
  fs.writeFileSync(join(taskRoot, 'README.md'), 'Plan0042 catalog 路径测试独占目录；保留原始证据，只清理本任务夹具，不改旧 temp 或冻结证据。\n', { flag: 'wx' });
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
}
const registry = JSON.parse(fs.readFileSync(join(repoRoot, 'ofsl/registry/modules.json'), 'utf8'));
const packageIdentity = { name: '@openfsn/catalog-path-fixture', version: '2.0.0' };
const entry = '中文Case/Source.h';
const declaration = '中文Case/Declarations.h';
const defaultApiPath = 'docs/api/base.api.json';
const linkType = process.platform === 'win32' ? 'junction' : 'dir';

function makeContext() {
  const module = registry.modules.crypto_primitives;
  const failures = [];
  const context = buildEmitContext({
    idl: JSON.parse(fs.readFileSync(join(repoRoot, module.idl), 'utf8')),
    requestedModuleName: 'crypto_primitives', sdkSurface: module.sdkSurface,
    sdkTargetIds: module.sdkTargets, coreBinding: module.coreBinding,
  }, failures);
  assert.deepEqual(failures, []);
  return context;
}

function fixture({ apiPath = defaultApiPath, root } = {}) {
  const packageRoot = root ?? fs.mkdtempSync(join(taskRoot, 'fixture-'));
  fs.mkdirSync(join(packageRoot, '中文Case'), { recursive: true });
  const emitContext = makeContext();
  const packageJson = { ...packageIdentity, type: 'module', exports: { './api': `./${apiPath}` },
    files: [dirname(apiPath).replaceAll('\\', '/'), '中文Case'] };
  fs.writeFileSync(join(packageRoot, 'package.json'), `${JSON.stringify(packageJson, null, 2)}\n`);
  const symbols = emitContext.publicOwnerModels.flatMap((owner) => owner.functions.map((fn) => fn.cSymbol));
  fs.writeFileSync(join(packageRoot, declaration), `${symbols.map((name) => `void ${name}(void);`).join('\n')}\n`);
  fs.writeFileSync(join(packageRoot, entry), '#include "Declarations.h"\n');
  return { packageRoot, emitContext, apiPath, bindings: [{ id: 'c', language: 'c', format: 'header', entry, declaration }] };
}

function writeCatalog(value, overrides = {}) {
  return writePackageApiCatalog({ ...value, surfaceKind: 'package', packageIdentity, ...overrides });
}

function snapshot(value, result) {
  const catalog = JSON.parse(fs.readFileSync(join(value.packageRoot, value.apiPath), 'utf8'));
  const paths = [value.apiPath, value.apiPath.replace(/([^/]+)\.json$/u, '.$1.generated.json'),
    ...catalog.includes.map((include) => `${dirname(value.apiPath).replaceAll('\\', '/')}/${include.file}`)].sort();
  return {
    files: paths.map((path) => [path, fs.readFileSync(join(value.packageRoot, path)).toString('base64')]),
    packageJsonRaw: fs.readFileSync(join(value.packageRoot, 'package.json')).toString('base64'),
    returnMetadata: result,
  };
}

function removeFixture(root) {
  const absolute = resolve(root);
  assert.ok(absolute.startsWith(`${taskRoot}\\`) || absolute.startsWith(`${taskRoot}/`));
  const check = (path) => {
    assert.equal(fs.lstatSync(path).isSymbolicLink(), false, `夹具链接必须先移除：${path}`);
    for (const child of fs.readdirSync(path, { withFileTypes: true })) {
      assert.equal(child.isSymbolicLink(), false, `夹具链接必须先移除：${child.name}`);
      if (child.isDirectory()) check(join(path, child.name));
    }
  };
  check(absolute);
  fs.rmSync(absolute, { recursive: true });
}

function copyFixtureTree(source, destination) {
  const info = fs.lstatSync(source);
  assert.equal(info.isSymbolicLink(), false, `fixture copy 禁止链接：${source}`);
  if (info.isDirectory()) {
    fs.mkdirSync(destination);
    for (const entry of fs.readdirSync(source)) {
      copyFixtureTree(join(source, entry), join(destination, entry));
    }
    return;
  }
  assert.equal(info.isFile(), true, `fixture copy 仅接受普通文件或目录：${source}`);
  fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL);
}

function snapshotFixtureTree(root) {
  const entries = [];
  const visit = (directory) => {
    for (const name of fs.readdirSync(directory)) {
      const path = join(directory, name);
      const info = fs.lstatSync(path);
      assert.equal(info.isSymbolicLink(), false, `fixture snapshot 禁止链接：${path}`);
      const relativePath = relative(root, path).replaceAll('\\', '/');
      if (info.isDirectory()) {
        entries.push([relativePath, 'directory']);
        visit(path);
      } else {
        assert.equal(info.isFile(), true, `fixture snapshot 仅接受普通文件或目录：${path}`);
        entries.push([relativePath, `file:${fs.readFileSync(path).toString('base64')}`]);
      }
    }
  };
  visit(root);
  return entries.sort(([left], [right]) => left.localeCompare(right));
}

test('catalog Unicode 和 Windows case 保留真实 C 声明、默认输出与公开返回', (context) => {
  const value = fixture();
  context.after(() => removeFixture(value.packageRoot));
  value.bindings = Array.from({ length: 4 }, (_, index) => ({ ...value.bindings[0], id: `c:${index}` }));
  const first = writeCatalog(value);
  assert.ok(first.catalog.includes.length > 0, '真实公开 C 符号必须实际触发分类 fragment');
  const sha256 = first.symbols.find((symbol) => symbol.id === 'ofsl:crypto_primitives:method:crypto.hash.SHA256:digest:ofsn_sha256');
  assert.equal(sha256.name, 'digest');
  assert.deepEqual(sha256.bindings.map(({ name, declaration: path }) => [name, path]),
    Array.from({ length: 4 }, () => ['ofsn_sha256', declaration]));
  assert.deepEqual(Object.keys(first).sort(), ['catalog', 'symbols', 'warnings']);
  assert.ok(first.catalog.bindings.every((binding) => binding.entry === entry));
  assert.equal(JSON.stringify(first).includes(value.packageRoot), false, '公开返回不得新增 canonical 绝对路径');
  const firstBytes = snapshot(value, first);
  for (const packageRoot of process.platform === 'win32'
    ? [value.packageRoot, value.packageRoot.toUpperCase(), value.packageRoot.toLowerCase()] : [value.packageRoot]) {
    const output = writeCatalog({ ...value, packageRoot });
    assert.deepEqual(snapshot(value, output), firstBytes);
  }
});

test('catalog 安全创建多层 Unicode 输出目录并保持包身份原始字节', (context) => {
  const value = fixture({ apiPath: '资料Case/嵌套/api/catalog.json' });
  context.after(() => removeFixture(value.packageRoot));
  const packageRaw = fs.readFileSync(join(value.packageRoot, 'package.json'));
  const output = writeCatalog(value);
  assert.equal(output.symbols.some((symbol) => symbol.name === 'digest' && symbol.owner === 'crypto.hash.SHA256'), true);
  assert.ok(fs.statSync(join(value.packageRoot, value.apiPath)).isFile());
  assert.deepEqual(fs.readFileSync(join(value.packageRoot, 'package.json')), packageRaw);
});

test('catalog 拒绝真实 header Junction、越界路径和非普通 header', (context) => {
  for (const kind of ['junction', 'escape', 'directory']) {
    const sandbox = fs.mkdtempSync(join(taskRoot, 'header-negative-'));
    const value = fixture({ root: join(sandbox, 'package') });
    const outside = join(sandbox, 'outside');
    fs.mkdirSync(outside);
    const outsideBytes = fs.readFileSync(join(value.packageRoot, declaration));
    fs.writeFileSync(join(outside, 'Declarations.h'), outsideBytes);
    const link = join(value.packageRoot, 'linked');
    try {
      if (kind === 'junction') {
        fs.symlinkSync(outside, link, linkType);
        value.bindings[0].entry = 'linked/Declarations.h';
        const packagePath = join(value.packageRoot, 'package.json');
        const metadata = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
        metadata.files.push('linked');
        fs.writeFileSync(packagePath, `${JSON.stringify(metadata, null, 2)}\n`);
      } else if (kind === 'escape') value.bindings[0].entry = '../outside/Declarations.h';
      else value.bindings[0].entry = '中文Case';
      assert.throws(() => writeCatalog(value), kind === 'escape'
        ? /bindings\[0\]\.entry 必须是包内相对 POSIX 路径/u : /binding header 必须是包内普通文件/u);
      assert.equal(fs.existsSync(join(value.packageRoot, defaultApiPath)), false);
      assert.deepEqual(fs.readFileSync(join(outside, 'Declarations.h')), outsideBytes);
    } finally {
      if (kind === 'junction') fs.unlinkSync(link);
      removeFixture(sandbox);
    }
  }
});

test('catalog 拒绝真实输出 Junction、非目录父路径和非普通输出文件', () => {
  for (const kind of ['junction', 'parent-file', 'output-directory']) {
    const sandbox = fs.mkdtempSync(join(taskRoot, 'output-negative-'));
    const value = fixture({ root: join(sandbox, 'package') });
    const outside = join(sandbox, 'outside');
    fs.mkdirSync(outside);
    const sentinel = Buffer.from('外部文件不得改变\n');
    fs.writeFileSync(join(outside, 'sentinel'), sentinel);
    const docs = join(value.packageRoot, 'docs');
    try {
      if (kind === 'junction') fs.symlinkSync(outside, docs, linkType);
      else if (kind === 'parent-file') fs.writeFileSync(docs, sentinel);
      else fs.mkdirSync(join(value.packageRoot, defaultApiPath), { recursive: true });
      assert.throws(() => writeCatalog(value), /拒绝使用 symlink\/Junction API 路径|API 输出父路径不是目录|拒绝覆盖非普通 API 文件/u);
      assert.deepEqual(fs.readFileSync(join(outside, 'sentinel')), sentinel);
      assert.equal(fs.existsSync(join(outside, 'api')), false);
    } finally {
      if (kind === 'junction') fs.unlinkSync(docs);
      removeFixture(sandbox);
    }
  }
});

test('catalog header lstat 后真实 Junction 置换仍拒绝越界', () => {
  const sandbox = fs.mkdtempSync(join(taskRoot, 'header-swap-'));
  const value = fixture({ root: join(sandbox, 'package') });
  const inspected = join(value.packageRoot, '中文Case');
  const outside = join(sandbox, 'outside');
  fs.mkdirSync(outside);
  for (const name of ['Source.h', 'Declarations.h']) fs.copyFileSync(join(inspected, name), join(outside, name));
  const outsideBytes = fs.readFileSync(join(outside, 'Declarations.h'));
  const original = fs.lstatSync;
  let replaced = false;
  try {
    fs.lstatSync = function observeLstat(path, ...args) {
      const info = original.call(this, path, ...args);
      if (!replaced && resolve(String(path)) === inspected) {
        replaced = true;
        fs.renameSync(inspected, join(value.packageRoot, 'original-header'));
        fs.symlinkSync(outside, inspected, linkType);
      }
      return info;
    };
    syncBuiltinESMExports();
    assert.throws(() => writeCatalog(value), /binding header 越出包根/u);
    assert.equal(replaced, true, '必须实际置换真实目录');
    assert.deepEqual(fs.readFileSync(join(outside, 'Declarations.h')), outsideBytes);
    assert.equal(fs.existsSync(join(value.packageRoot, defaultApiPath)), false);
  } finally {
    fs.lstatSync = original;
    syncBuiltinESMExports();
    if (replaced) fs.unlinkSync(inspected);
    removeFixture(sandbox);
  }
});

test('catalog 输出父目录 lstat 后真实 Junction 置换仍拒绝越界', () => {
  const sandbox = fs.mkdtempSync(join(taskRoot, 'output-inspect-swap-'));
  const value = fixture({ root: join(sandbox, 'package') });
  const inspected = join(value.packageRoot, 'docs');
  const outside = join(sandbox, 'outside');
  fs.mkdirSync(inspected);
  fs.mkdirSync(outside);
  const original = fs.lstatSync;
  let replaced = false;
  try {
    fs.lstatSync = function observeLstat(path, ...args) {
      const info = original.call(this, path, ...args);
      if (!replaced && resolve(String(path)) === inspected) {
        replaced = true;
        fs.renameSync(inspected, join(value.packageRoot, 'original-docs'));
        fs.symlinkSync(outside, inspected, linkType);
      }
      return info;
    };
    syncBuiltinESMExports();
    assert.throws(() => writeCatalog(value), /API 输出父路径越出包根/u);
    assert.equal(replaced, true, '必须实际置换已检查的输出目录');
    assert.deepEqual(fs.readdirSync(outside), []);
  } finally {
    fs.lstatSync = original;
    syncBuiltinESMExports();
    if (replaced) fs.unlinkSync(inspected);
    removeFixture(sandbox);
  }
});

test('catalog mkdir 后真实 Junction 置换仍拒绝越界', () => {
  const sandbox = fs.mkdtempSync(join(taskRoot, 'output-mkdir-swap-'));
  const value = fixture({ root: join(sandbox, 'package') });
  const inspected = join(value.packageRoot, 'docs');
  const outside = join(sandbox, 'outside');
  fs.mkdirSync(outside);
  const original = fs.mkdirSync;
  let replaced = false;
  try {
    fs.mkdirSync = function observeMkdir(path, ...args) {
      const result = original.call(this, path, ...args);
      if (!replaced && resolve(String(path)) === inspected) {
        replaced = true;
        fs.renameSync(inspected, join(value.packageRoot, 'original-docs'));
        fs.symlinkSync(outside, inspected, linkType);
      }
      return result;
    };
    syncBuiltinESMExports();
    assert.throws(() => writeCatalog(value), /API 输出目录越出包根或不是目录/u);
    assert.equal(replaced, true, '必须实际置换新建的输出目录');
    assert.deepEqual(fs.readdirSync(outside), []);
  } finally {
    fs.mkdirSync = original;
    syncBuiltinESMExports();
    if (replaced) fs.unlinkSync(inspected);
    removeFixture(sandbox);
  }
});

test('catalog 既有输出文件 lstat 后真实 Junction 置换仍拒绝越界', () => {
  const sandbox = fs.mkdtempSync(join(taskRoot, 'output-file-swap-'));
  const value = fixture({ root: join(sandbox, 'package') });
  writeCatalog(value);
  const directory = join(value.packageRoot, 'docs/api');
  const inspected = join(directory, '.base.api.generated.json');
  const outside = join(sandbox, 'outside');
  fs.mkdirSync(outside);
  for (const name of fs.readdirSync(directory)) copyFixtureTree(join(directory, name), join(outside, name));
  const outsideRaw = snapshotFixtureTree(outside);
  const original = fs.lstatSync;
  let replaced = false;
  try {
    fs.lstatSync = function observeLstat(path, ...args) {
      const info = original.call(this, path, ...args);
      if (!replaced && resolve(String(path)) === inspected) {
        replaced = true;
        fs.renameSync(directory, join(value.packageRoot, 'original-api'));
        fs.symlinkSync(outside, directory, linkType);
      }
      return info;
    };
    syncBuiltinESMExports();
    assert.throws(() => writeCatalog(value), /API 输出文件越出包根/u);
    assert.equal(replaced, true, '必须在普通文件 lstat 后实际置换父目录');
    assert.deepEqual(snapshotFixtureTree(outside), outsideRaw);
  } finally {
    fs.lstatSync = original;
    syncBuiltinESMExports();
    if (replaced) fs.unlinkSync(directory);
    removeFixture(sandbox);
  }
});

test('catalog 旧 ownership 重写保留 fragment 和 package.json 原始字节并拒绝损坏', (context) => {
  const value = fixture();
  context.after(() => removeFixture(value.packageRoot));
  value.bindings = Array.from({ length: 4 }, (_, index) => ({ ...value.bindings[0], id: `c:${index}` }));
  const first = writeCatalog(value);
  assert.ok(first.catalog.includes.length > 0);
  const before = snapshot(value, first);
  const unknown = join(value.packageRoot, 'docs/api/fragments/part-9999.api.json');
  const unknownRaw = Buffer.from('{"未归属":true}\r\n');
  fs.writeFileSync(unknown, unknownRaw);
  const managed = join(value.packageRoot, 'docs/api', first.catalog.includes[0].file);
  const original = fs.readFileSync(managed);
  fs.writeFileSync(managed, Buffer.concat([original, Buffer.from(' ')]));
  assert.throws(() => writeCatalog(value), /API catalog 摘要不匹配：docs\/api\/fragments\/part-0001\.api\.json/u);
  assert.deepEqual(fs.readFileSync(managed), Buffer.concat([original, Buffer.from(' ')]));
  fs.writeFileSync(managed, original);
  const output = writeCatalog(value);
  assert.deepEqual(snapshot(value, output), before);
  assert.deepEqual(fs.readFileSync(unknown), unknownRaw);
});
