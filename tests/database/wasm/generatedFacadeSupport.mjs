// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-wasm
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {lstatSync, mkdtempSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {assertOwnedPath} from '../../../scripts/fs/assert-owned-path.mjs';
import {withAuthorizationBrowser} from '../../runtime/browserAuthorizationHostSupport.mjs';

export function createGeneratedFacadePaths(repoRoot, evidenceBaseRoot) {
  const tempRoot = resolve(repoRoot, 'temp');
  const base = resolve(evidenceBaseRoot);
  assertOwnedPath({baseRoot: tempRoot, target: base, label: 'database facade 证据父目录', allowBase: true});
  const stat = lstatSync(base);
  assert.ok(stat.isDirectory() && !stat.isSymbolicLink(), 'database facade 证据父目录必须是普通目录');
  const taskRoot = mkdtempSync(resolve(base, 'database-generated-facade-'));
  assertOwnedPath({baseRoot: tempRoot, target: taskRoot, label: 'database facade 本轮目录'});
  writeFileSync(resolve(taskRoot, 'README.md'),
    '# Database generated facade 验证\n\n归属：本轮 OFSL database G0；evidence 保存浏览器结果，ts-compiled 保存受控生成 SDK 的独立编译输出。未完成的故障证据按原合同保留。\n', 'utf8');
  return {taskRoot, evidenceRoot: resolve(taskRoot, 'evidence'), compiledRoot: resolve(taskRoot, 'ts-compiled')};
}

export async function prepareGeneratedFacadeAssets({repoRoot, generatedRoot, compiledRoot}) {
  assertOwnedPath({baseRoot: resolve(repoRoot, 'temp'), target: compiledRoot, label: 'database facade 编译输出'});
  try { lstatSync(compiledRoot); throw new Error(`拒绝覆盖已有 facade 编译输出：${compiledRoot}`); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const {compileTypeScriptSdkPackage} = await import('../../../scripts/sdk/build-sdk.mjs');
  compileTypeScriptSdkPackage({root: repoRoot, generatedRoot,
    sourceRoot: resolve(generatedRoot, 'ts/database'), outputRoot: compiledRoot, entryTsFile: 'Database.ts'});

  const content = new Map();
  const remapped = new Set();
  for (const subdirectory of ['', 'owners']) {
    const directory = resolve(compiledRoot, subdirectory);
    const info = lstatSync(directory);
    assert.ok(info.isDirectory() && !info.isSymbolicLink(), `编译产物目录必须是普通目录：${directory}`);
    for (const name of readdirSync(directory).sort()) {
      if (!/^[A-Za-z0-9_.-]+\.js$/u.test(name)) continue;
      const file = resolve(directory, name);
      const fileInfo = lstatSync(file);
      assert.ok(fileInfo.isFile() && !fileInfo.isSymbolicLink(), `编译 JS 必须是普通文件：${file}`);
      const path = `/generated-facade/${subdirectory ? `${subdirectory}/` : ''}${name}`;
      const source = readFileSync(file, 'utf8');
      const mapped = source.replace(/(\bfrom\s*['"])@openfsn\/ofsl-runtime(['"])/gu, '$1/runtime/index.js$2');
      if (mapped !== source) remapped.add(path);
      assert.ok(!mapped.includes("'@openfsn/ofsl-runtime'") && !mapped.includes('"@openfsn/ofsl-runtime"'),
        `编译 JS 存在未映射的 Runtime bare specifier：${path}`);
      content.set(path, [Buffer.from(mapped, 'utf8'), 'text/javascript']);
    }
  }
  for (const path of ['/generated-facade/Database.js', '/generated-facade/owners/Database.js',
    '/generated-facade/owners/DatabaseSession.js']) assert.ok(content.has(path), `缺少生成 facade 产物：${path}`);
  for (const path of ['/generated-facade/owners/Database.js', '/generated-facade/owners/DatabaseSession.js']) {
    assert.ok(remapped.has(path), `生成 facade 必须映射至同一 Runtime：${path}`);
  }
  content.set('/generatedFacadeWorkerSupport.mjs',
    [readFileSync(resolve(import.meta.dirname, 'generatedFacadeWorkerSupport.mjs')), 'text/javascript']);
  return content;
}

export async function runGeneratedFacadeBrowserTest({repoRoot, paths, origin, wasmRoot, assetSha256, runWorker}) {
  const expectedSourceId = /^#define\s+SQLITE_SOURCE_ID\s+"([^"]+)"/mu
    .exec(readFileSync(resolve(repoRoot, 'third_party/sqlite3/sqlite3.h'), 'utf8'))?.[1];
  assert.ok(expectedSourceId, '读取同仓 SQLite 头的 sourceId');
  const vector = JSON.parse(readFileSync(resolve(repoRoot, 'tests/modules/database/vectors/smoke.json'), 'utf8'))
    .find((item) => item.id === 'sqlite-file-persists-after-dispose-and-reopen');
  assert.ok(vector, '读取 Native 同源 database smoke 向量');
  const expected = (id) => {
    const found = vector.steps.find((item) => item.id === id);
    assert.ok(found, `共享向量缺少步骤 ${id}`);
    return found.expect.json;
  };

  return withAuthorizationBrowser('database-generated-facade', async ({page, report}) => {
    report.assets = {wasmRoot, generatedRoot: resolve(wasmRoot, '../..'),
      compiledRoot: paths.compiledRoot, sha256: assetSha256};
    report.console = [];
    page.on('console', (message) => {
      if (['warning', 'error'].includes(message.type())) report.console.push({type: message.type(), text: message.text()});
    });
    page.on('pageerror', (error) => report.console.push({type: 'pageerror', text: error.message}));
    const path = `/database-generated-${randomUUID()}.sqlite3`;
    const assertWorker = (label, actual) => {
      assert.equal(actual.ok, true, `${label}: ${JSON.stringify(actual.error)}`);
      assert.equal(actual.environment.crossOriginIsolated, true, `${label} 须启用 COOP/COEP`);
      assert.equal(actual.environment.sharedArrayBuffer, true, `${label} 须获得真实 SAB`);
      assert.equal(actual.ready, true, `${label} 的 OPFS VFS 必须就绪`);
      assert.equal(actual.sqliteSourceId, expectedSourceId, `${label} 的 SQLite 必须与本仓同源`);
      assert.equal(actual.result.wasmSha256, assetSha256['/database.wasm'], `${label} 须加载受控 WASM 字节`);
      assert.equal(actual.result.vectorId, vector.id);
      assert.equal(actual.result.sameRuntime, true);
      assert.equal(actual.result.generatedSession, true);
      assert.equal(actual.result.validOpenCalls, 1, `${label} 须恰好调用一次真实 WASM open`);
      assert.equal(actual.result.openExportRestored, true, `${label} 须恢复真实 WASM open 导出`);
      assert.equal(actual.result.disposed, true, `${label} 须经生成 Session dispose`);
    };
    await page.goto(origin);
    report.write = await runWorker(page, 'facade-write', path);
    assertWorker('写入 Worker', report.write);
    assert.equal(report.write.result.fileExistsBeforeOpen, false);
    assert.equal(report.write.result.invalid.error.isTypeError, true);
    assert.equal(report.write.result.invalid.error.name, 'TypeError');
    assert.match(report.write.result.invalid.error.message, /unknown field serverRole/u);
    assert.equal(report.write.result.invalid.openCalls, 0, '未知字段不得调用真实 WASM open');
    assert.equal(report.write.result.invalid.fileExistsAfterInvalid, false, '未知字段不得创建 OPFS 主文件');
    assert.deepEqual(report.write.result.dtoTypes, {schemaAffectedRows: 'bigint', writeAffectedRows: 'bigint'});
    assert.deepEqual(report.write.result.schema, expected('schema'));
    assert.deepEqual(report.write.result.write, expected('write-bound-value'));
    assert.deepEqual(report.write.result.query, expected('read-bound-value'));

    await page.reload();
    report.reloadRead = await runWorker(page, 'facade-read', path);
    assertWorker('重开 Worker', report.reloadRead);
    assert.equal(report.reloadRead.result.fileExistsBeforeOpen, true, 'reload 后主文件必须保留');
    assert.equal(report.reloadRead.result.wasmSha256, report.write.result.wasmSha256);
    assert.equal(report.reloadRead.sqliteSourceId, report.write.sqliteSourceId);
    assert.deepEqual(report.reloadRead.result.query, expected('read-after-reopen'));
    report.cleanup = await page.evaluate(async (filename) => {
      const root = await navigator.storage.getDirectory();
      await root.removeEntry(filename);
      return {removedSyntheticDatabases: 1};
    }, path.slice(1));
  }, {evidenceRoot: paths.evidenceRoot});
}
