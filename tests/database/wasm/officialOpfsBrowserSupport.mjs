// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-wasm
// 从 Web 组件包根读取固定资产，不调用 G0 私有 OPFS bridge。
import assert from 'node:assert/strict';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { sourceRoot } from '../../runtime/browserAuthorizationHostSupport.mjs';
import { resolveOfslOutputLayout } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { assertOwnedPath } from '../../../scripts/fs/assert-owned-path.mjs';

function collectDatabaseFacadeFiles(jsRoot) {
  const results = [];
  const walk = (directory, prefix = '') => {
    for (const entry of readdirSync(directory, {withFileTypes: true})) {
      const target = resolve(directory, entry.name);
      assertOwnedPath({baseRoot: jsRoot, target, label: `database facade asset ${prefix}${entry.name}`});
      const info = lstatSync(target);
      assert.ok(!info.isSymbolicLink(), `database facade 资产不得是符号链接：${prefix}${entry.name}`);
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (info.isDirectory()) walk(target, rel);
      else if (info.isFile() && entry.name.endsWith('.js')) results.push(rel);
    }
  };
  walk(jsRoot);
  assert.ok(results.includes('Database.js'), 'database Web 包 JS 目录必须包含 Database.js');
  return results.sort();
}

function assertPackageRootOwned(target, label) {
  const tempRoot = resolve(sourceRoot, 'temp');
  const distRoot = resolve(sourceRoot, 'dist');
  try {
    assertOwnedPath({baseRoot: tempRoot, target, label});
    return tempRoot;
  } catch {
    assertOwnedPath({baseRoot: distRoot, target, label});
    return distRoot;
  }
}

export function requiredPackageRoot() {
  assert.ok(process.env.OFSL_DATABASE_OPFS_WEB_PACKAGE_ROOT,
    '必须提供 OFSL_DATABASE_OPFS_WEB_PACKAGE_ROOT');
  const packageRoot = resolve(process.env.OFSL_DATABASE_OPFS_WEB_PACKAGE_ROOT);
  assertPackageRootOwned(packageRoot, 'database Web 包根');
  const info = lstatSync(packageRoot);
  assert.ok(info.isDirectory() && !info.isSymbolicLink(), 'database Web 包根必须是仓内受管普通目录');
  return packageRoot;
}

function requiredDatabasePermissionCatalog(packageRoot, version) {
  const bundledPath = resolve(packageRoot, 'metadata', 'permission-catalog', 'database.json');
  let catalogPath = null;
  try {
    assertOwnedPath({baseRoot: packageRoot, target: bundledPath, label: 'database 包内 permission catalog'});
    const bundledInfo = lstatSync(bundledPath);
    if (bundledInfo.isFile() && !bundledInfo.isSymbolicLink()) catalogPath = bundledPath;
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  if (!catalogPath) {
    const outputRoot = resolve(packageRoot, '..', '..', '..', '..', '..', '..');
    assertOwnedPath({baseRoot: resolve(sourceRoot, 'temp'), target: outputRoot,
      label: 'database Web validation output root'});
    const buildsRoot = resolve(outputRoot, 'build', 'web');
    assertOwnedPath({baseRoot: outputRoot, target: buildsRoot, label: 'database Web build metadata root'});
    const buildsInfo = lstatSync(buildsRoot);
    assert.ok(buildsInfo.isDirectory() && !buildsInfo.isSymbolicLink(),
      'database Web build metadata root 必须是仓内临时普通目录');
    const candidates = readdirSync(buildsRoot, {withFileTypes: true})
      .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink() && entry.name.startsWith(`${version}-`))
      .filter((entry) => {
        try {
          const info = lstatSync(resolve(buildsRoot, entry.name, 'gen', 'metadata', 'permission-catalog', 'database.json'));
          return info.isFile() && !info.isSymbolicLink();
        } catch (error) {
          if (error?.code === 'ENOENT') return false;
          throw error;
        }
      });
    assert.equal(candidates.length, 1, 'packageRoot 所属输出槽必须唯一对应一个 Web build metadata');
    catalogPath = resolve(buildsRoot, candidates[0].name, 'gen', 'metadata', 'permission-catalog', 'database.json');
    assertOwnedPath({baseRoot: buildsRoot, target: catalogPath, label: 'database permission catalog'});
    const catalogInfo = lstatSync(catalogPath);
    assert.ok(catalogInfo.isFile() && !catalogInfo.isSymbolicLink(), 'database permission catalog 必须是普通文件');
  }
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
  assert.equal(catalog.schema, 'ofsl.permission-catalog@1');
  assert.equal(catalog.schemaVersion, '1');
  assert.ok(/^[0-9a-f]{64}$/u.test(catalog.compatibilityId),
    'database permission catalog compatibilityId 必须是 64 位小写十六进制');
  return catalog;
}

export async function withOfficialWebPackageAssets(packageRoot, run, {omitOpfsProxy = false} = {}) {
  const layout = resolveOfslOutputLayout({sourceRoot, outputBaseRoot: resolve(sourceRoot, 'temp'),
    mode: 'development', outputTarget: 'web'});
  const wasmDirectory = layout.config.directories.modules.web.wasm.replaceAll('\\', '/');
  const jsDirectory = layout.config.directories.modules.web.js.replaceAll('\\', '/');
  const wasmRoot = resolve(packageRoot, ...wasmDirectory.split('/'));
  const jsRoot = resolve(packageRoot, ...jsDirectory.split('/'));
  assertOwnedPath({baseRoot: packageRoot, target: wasmRoot, label: 'database Web 包 WASM 目录'});
  assertOwnedPath({baseRoot: packageRoot, target: jsRoot, label: 'database Web 包 JS 目录'});
  for (const [label, path] of [['WASM', wasmRoot], ['JS', jsRoot]]) {
    const info = lstatSync(path);
    assert.ok(info.isDirectory() && !info.isSymbolicLink(), `database Web 包 ${label} 目录必须是普通目录`);
  }
  const packageManifest = JSON.parse(readFileSync(resolve(packageRoot, 'package.json'), 'utf8'));
  const projectVersion = JSON.parse(readFileSync(resolve(sourceRoot, 'openfsn.package.json'), 'utf8')).version;
  assert.equal(packageManifest.name, '@openfsn/ofsl-database', '必须使用正式 database 组件包');
  assert.equal(packageManifest.version, projectVersion, 'database 组件包必须与当前版本源一致');
  assert.ok(packageManifest.files?.includes(wasmDirectory), 'Web 组件 manifest 必须包含 WASM 目录');
  assert.ok(packageManifest.files?.includes(jsDirectory), 'Web 组件 manifest 必须包含 JS 目录');
  const permissionCatalog = requiredDatabasePermissionCatalog(packageRoot, projectVersion);

  const files = new Map([
    ['/database.js', [resolve(wasmRoot, 'database.js'), 'text/javascript']],
    ['/database.wasm', [resolve(wasmRoot, 'database.wasm'), 'application/wasm']],
    ['/sqlite3-opfs-async-proxy.js', [resolve(wasmRoot, 'sqlite3-opfs-async-proxy.js'), 'text/javascript']],
    ['/officialOpfsWorker.mjs', [resolve(import.meta.dirname, 'officialOpfsWorker.mjs'), 'text/javascript']],
    ['/officialOpfsG3WorkerActions.mjs', [resolve(import.meta.dirname, 'officialOpfsG3WorkerActions.mjs'), 'text/javascript']],
    ['/officialOpfsG3PageHarness.mjs', [resolve(import.meta.dirname, 'officialOpfsG3PageHarness.mjs'), 'text/javascript']],
  ]);
  if (omitOpfsProxy) files.delete('/sqlite3-opfs-async-proxy.js');
  for (const relative of collectDatabaseFacadeFiles(jsRoot)) {
    const path = resolve(jsRoot, ...relative.split('/'));
    assertOwnedPath({baseRoot: jsRoot, target: path, label: `database facade asset ${relative}`});
    files.set(`/database-sdk/${relative.replaceAll('\\', '/')}`, [path, 'text/javascript']);
  }
  const runtimePackageRoot = resolve(packageRoot, '..', 'ofsl-runtime');
  assertPackageRootOwned(runtimePackageRoot, '正式 Runtime Web 包根');
  const runtimePackageInfo = lstatSync(runtimePackageRoot);
  assert.ok(runtimePackageInfo.isDirectory() && !runtimePackageInfo.isSymbolicLink(),
    'Runtime Web 包根必须是同一交付槽中的普通目录');
  const runtimePackageManifest = JSON.parse(readFileSync(resolve(runtimePackageRoot, 'package.json'), 'utf8'));
  assert.equal(runtimePackageManifest.name, '@openfsn/ofsl-runtime', '必须使用正式 Runtime 组件包');
  assert.equal(runtimePackageManifest.version, packageManifest.dependencies?.['@openfsn/ofsl-runtime'],
    'database 组件必须使用 receipt 闭包锁定的 Runtime 版本');
  assert.ok(runtimePackageManifest.files?.includes('js'), 'Runtime 组件 manifest 必须包含 JS 目录');
  const runtimeRoot = resolve(runtimePackageRoot, 'js');
  assertOwnedPath({baseRoot: runtimePackageRoot, target: runtimeRoot, label: 'Runtime Web 包 JS 目录'});
  const runtimeInfo = lstatSync(runtimeRoot);
  assert.ok(runtimeInfo.isDirectory() && !runtimeInfo.isSymbolicLink(), 'Runtime Web 包 JS 目录必须是普通目录');
  for (const entry of readdirSync(runtimeRoot, {withFileTypes: true})) {
    if (entry.isFile() && entry.name.endsWith('.js')) {
      files.set(`/runtime/${entry.name}`, [resolve(runtimeRoot, entry.name), 'text/javascript']);
    }
  }

  const content = new Map([...files].map(([route, [path, type]]) => {
    const info = lstatSync(path);
    assert.ok(info.isFile() && !info.isSymbolicLink(), `Web consumer 资产必须是普通文件：${route}`);
    const bytes = readFileSync(path);
    if (!route.startsWith('/database-sdk/')) return [route, [bytes, type]];
    const source = bytes.toString('utf8');
    const mapped = source.replace(/(\bfrom\s*['"])@openfsn\/ofsl-runtime(['"])/gu, '$1/runtime/index.js$2');
    assert.ok(!mapped.includes("'@openfsn/ofsl-runtime'") && !mapped.includes('"@openfsn/ofsl-runtime"'),
      `database facade 存在未映射的 Runtime bare specifier：${route}`);
    return [route, [Buffer.from(mapped, 'utf8'), type]];
  }));
  const proxyRequests = [];
  const server = createServer((request, response) => {
    const path = new URL(request.url, 'http://127.0.0.1').pathname;
    const isolated = path !== '/unisolated' && path !== '/opaque.html';
    const headers = {'Cache-Control': 'no-store'};
    if (isolated) {
      headers['Cross-Origin-Opener-Policy'] = 'same-origin';
      headers['Cross-Origin-Embedder-Policy'] = 'require-corp';
    }
    if (path === '/' || path === '/unisolated' || path === '/opaque.html') {
      const body = path === '/opaque.html'
        ? '<!doctype html><title>OFSL opaque origin</title><iframe id="opaque" sandbox="allow-scripts" srcdoc="<!doctype html><p>opaque</p>"></iframe>'
        : '<!doctype html><title>OFSL database Web package</title>';
      response.writeHead(200, {...headers, 'Content-Type': 'text/html; charset=utf-8'}).end(body);
      return;
    }
    const entry = content.get(path);
    if (path === '/sqlite3-opfs-async-proxy.js') proxyRequests.push({path, status: entry ? 200 : 404});
    if (!entry) { response.writeHead(404, headers).end('未找到'); return; }
    response.writeHead(200, {...headers, 'Content-Type': entry[1]}).end(entry[0]);
  });
  await new Promise((done, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', done);
  });
  try { return await run(`http://127.0.0.1:${server.address().port}`, wasmRoot, permissionCatalog, proxyRequests); }
  finally { await new Promise((done, reject) => server.close((error) => error ? reject(error) : done())); }
}
