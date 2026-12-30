// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-wasm
// database 浏览器验收共用的受控资产与 Worker 入口。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { sourceRoot } from '../../runtime/browserAuthorizationHostSupport.mjs';
import { resolveOfslOutputLayout } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { validateMaterializationRoots } from '../../../scripts/fs/materialization-roots.mjs';
import { assertOwnedPath } from '../../../scripts/fs/assert-owned-path.mjs';
import { prepareGeneratedFacadeAssets } from './generatedFacadeSupport.mjs';

export function requiredPath(name) {
  assert.ok(process.env[name], `必须提供 ${name}`);
  return resolve(process.env[name]);
}

export async function withAssets(run, {generatedFacadePaths = null} = {}) {
  const outputRoot = requiredPath('OFSL_DATABASE_G0_OUTPUT_ROOT');
  validateMaterializationRoots(outputRoot, sourceRoot);
  assertOwnedPath({baseRoot: resolve(sourceRoot, 'temp'), target: outputRoot, label: 'database G0 输出根'});
  const layout = resolveOfslOutputLayout({sourceRoot, outputBaseRoot: outputRoot, mode: 'development', outputTarget: 'web'});
  const wasmRoot = resolve(layout.paths.generated, 'wasm/database');
  const marker = resolve(outputRoot, '.ofsl-database-opfs-validation.json');
  assertOwnedPath({baseRoot: outputRoot, target: marker, label: 'database G0 验证标记'});
  assertOwnedPath({baseRoot: outputRoot, target: wasmRoot, label: 'database G0 WASM 输出'});
  assert.equal(readFileSync(marker, 'utf8'), '{"kind":"ofsl-database-opfs-validation","version":1}\n', '必须读取受控验证槽');
  assert.throws(() => lstatSync(resolve(wasmRoot, 'wasm-input-receipt.json')), {code: 'ENOENT'}, '验证槽不能带普通 receipt');
  const officialRoot = requiredPath('OFSL_DATABASE_G0_OFFICIAL_WASM_ROOT');
  const files = new Map([
    ['/database.js', [resolve(wasmRoot, 'database.js'), 'text/javascript']],
    ['/database.wasm', [resolve(wasmRoot, 'database.wasm'), 'application/wasm']],
    ['/opfsWorker.mjs', [resolve(import.meta.dirname, 'opfsWorker.mjs'), 'text/javascript']],
    ['/privateOpfsAdapter.mjs', [resolve(import.meta.dirname, 'privateOpfsAdapter.mjs'), 'text/javascript']],
    ['/vendor/whwasmutil.js', [resolve(officialRoot, 'common/whwasmutil.js'), 'text/javascript']],
    ['/vendor/jaccwabyt.js', [resolve(officialRoot, 'jaccwabyt/jaccwabyt.js'), 'text/javascript']],
    ['/vendor/sqlite3-vfs-helper.mjs', [requiredPath('OFSL_DATABASE_G0_HELPER_JS'), 'text/javascript']],
    ['/vendor/sqlite3-vfs-opfs.mjs', [requiredPath('OFSL_DATABASE_G0_OPFS_JS'), 'text/javascript']],
    ['/vendor/sqlite3-opfs-async-proxy.js', [resolve(officialRoot, 'api/sqlite3-opfs-async-proxy.js'), 'text/javascript']],
    ['/database-idl.json', [resolve(sourceRoot, 'ofsl/idl/database/database.json'), 'application/json']],
    ['/database-smoke.json', [resolve(sourceRoot, 'tests/modules/database/vectors/smoke.json'), 'application/json']],
  ]);
  const runtimeRoot = resolve(sourceRoot, 'packages/ofsl-runtime/dist');
  for (const entry of readdirSync(runtimeRoot, {withFileTypes: true})) {
    if (entry.isFile() && entry.name.endsWith('.js')) {
      files.set(`/runtime/${entry.name}`, [resolve(runtimeRoot, entry.name), 'text/javascript']);
    }
  }
  for (const route of ['/database.js', '/database.wasm']) {
    const file = files.get(route)[0];
    assertOwnedPath({baseRoot: outputRoot, target: file, label: 'database G0 WASM 文件'});
    assert.equal(lstatSync(file).isFile(), true, `${route} 必须是验证根内普通文件`);
  }
  // 在启动浏览器前核实全部固定资产可读；服务端不接受任意文件路径。
  const content = new Map([...files].map(([path, [file, type]]) => [path, [readFileSync(file), type]]));
  const vfs=content.get('/vendor/sqlite3-vfs-opfs.mjs')[0].toString('utf8');
  const needle="while('not-equal'!==Atomics.wait(state.sabOPView, state.opIds.rc, -1)){";
  if(!vfs.includes(needle)) throw Error('上游等待点缺失');
  const entry="const opRun = (op,...args)=>{";
  if(!vfs.includes(entry)) throw Error('上游 opRun 缺失');
  let altered=vfs.replace(entry,entry+`
      if((op==='xLock'||op==='xRead'||op==='xSync') && globalThis.__ofslAsyncifyEnabled) return globalThis.__ofslAsyncify.handleSleep((wake)=>{
        const opNdx=state.opIds[op];state.s11n.serialize(...args);Atomics.store(state.sabOPView,state.opIds.rc,-1);Atomics.store(state.sabOPView,state.opIds.whichOp,opNdx);Atomics.notify(state.sabOPView,state.opIds.whichOp); if(globalThis.__captureDispatch) globalThis.__ofslDispatchCount=(globalThis.__ofslDispatchCount||0)+1;
        (async()=>{while(Atomics.load(state.sabOPView,state.opIds.rc)===-1){const wait=Atomics.waitAsync(state.sabOPView,state.opIds.rc,-1);if(wait.async)await wait.value;}const rc=Atomics.load(state.sabOPView,state.opIds.rc);if(op==='xRead'&&globalThis.__ofslHoldReadMs){const hold=globalThis.__ofslHoldReadMs;globalThis.__ofslHoldReadMs=0;self.postMessage({phase:'real-read-held'});await new Promise(resolve=>setTimeout(resolve,hold));}const f=__openFiles[args[0]];if(op==='xSync'&&globalThis.__ofslG0SyncHoldMs>0&&f&&(f.flags&capi.SQLITE_OPEN_MAIN_DB)){const hold=globalThis.__ofslG0SyncHoldMs;globalThis.__ofslG0SyncHoldMs=0;self.postMessage({phase:'main-sync-delayed',writes:globalThis.__ofslMainWrites,rc});await new Promise(resolve=>setTimeout(resolve,hold));}wake(rc);})().catch(e=>{console.error('ASYNCIFY_WAKE_ERROR',e?.stack||String(e));setTimeout(()=>{throw e})});
      });`);
  const lockStatement="rc = opRun('xLock', pFile, lockType);";
  if(!altered.includes(lockStatement)) throw Error('上游 xLock 缺失');
  altered=altered.replace(lockStatement,lockStatement+"\n          if(globalThis.__ofslAsyncifyEnabled && globalThis.__ofslAsyncify.state===1) return rc;");
  const readStatement="rc = opRun('xRead',pFile, n, Number(offset64));";
  if(!altered.includes(readStatement)) throw Error('上游 xRead 缺失');
  altered=altered.replace(readStatement,readStatement+"\n          if(globalThis.__ofslAsyncifyEnabled && globalThis.__ofslAsyncify.state===1) return rc;" );
  const writeStatement="rc = opRun('xWrite', pFile, n, Number(offset64));";
  if(!altered.includes(writeStatement)) throw Error('上游 xWrite 缺失');
  altered=altered.replace(writeStatement,"if(globalThis.__captureDispatch && (f.flags & capi.SQLITE_OPEN_MAIN_DB)) globalThis.__ofslMainWrites=(globalThis.__ofslMainWrites||0)+1;\n          "+writeStatement);
  content.set('/vendor/sqlite3-vfs-opfs.mjs',[Buffer.from(altered),'text/javascript']);

  if (generatedFacadePaths) {
    const generatedContent = await prepareGeneratedFacadeAssets({repoRoot: sourceRoot,
      generatedRoot: layout.paths.generated, compiledRoot: generatedFacadePaths.compiledRoot});
    for (const [path, entry] of generatedContent) {
      assert.equal(content.has(path), false, `生成 facade 路由不得覆盖已有资产：${path}`);
      content.set(path, entry);
    }
  }
  const assetSha256 = Object.fromEntries([
    '/database.js', '/database.wasm', '/vendor/whwasmutil.js', '/vendor/jaccwabyt.js',
    '/vendor/sqlite3-vfs-helper.mjs', '/vendor/sqlite3-vfs-opfs.mjs', '/vendor/sqlite3-opfs-async-proxy.js',
  ].map((path) => [path, createHash('sha256').update(content.get(path)[0]).digest('hex')]));
  const server = createServer((request, response) => {
    const path = new URL(request.url, 'http://127.0.0.1').pathname;
    const isolated = path !== '/unisolated' && path !== '/opaque.html';
    const headers = {'Cache-Control': 'no-store'};
    if (isolated) {
      headers['Cross-Origin-Opener-Policy'] = 'same-origin';
      headers['Cross-Origin-Embedder-Policy'] = 'require-corp';
    }
    if (path === '/' || path === '/unisolated' || path === '/opaque.html') {
      headers['Content-Type'] = 'text/html; charset=utf-8';
      const frame = path === '/opaque.html'
        ? '<iframe id="opaque" sandbox="allow-scripts" srcdoc="<!doctype html><p>opaque OPFS probe</p>"></iframe>' : '';
      response.writeHead(200, headers).end(`<!doctype html><title>database OPFS G0</title>${frame}`);
      return;
    }
    const entry = content.get(path);
    if (!entry) { response.writeHead(404, headers).end('未找到'); return; }
    headers['Content-Type'] = entry[1];
    response.writeHead(200, headers).end(entry[0]);
  });
  await new Promise((done, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', done);
  });
  try { return await run(`http://127.0.0.1:${server.address().port}`, wasmRoot, assetSha256); }
  finally { await new Promise((done, reject) => server.close((error) => error ? reject(error) : done())); }
}

export async function runWorker(page, action, path) {
  return page.evaluate(({action, path}) => new Promise((resolveResult, reject) => {
    const worker = new Worker('/opfsWorker.mjs', {type: 'module'});
    const timer = setTimeout(() => { worker.terminate(); reject(new Error('database OPFS Worker 超时')); }, 20000);
    worker.onmessage = ({data}) => { clearTimeout(timer); worker.terminate(); resolveResult(data); };
    worker.onerror = (event) => { clearTimeout(timer); worker.terminate(); reject(new Error(event.message)); };
    worker.postMessage({action, path});
  }), {action, path});
}

export async function startLiveWorkers(page, names) {
  await page.evaluate((workerNames) => {
    window.databaseTestWorkers = new Map(workerNames.map((name) => [name, new Worker('/opfsWorker.mjs', {type: 'module'})]));
  }, names);
}

export async function callLiveWorker(page, name, action, input = {}) {
  if (action === 'live-open' && !input.skipInit) {
    const initialized = await callLiveWorker(page, name, 'live-init', {path: input.path});
    if (!initialized.ok) return initialized;
  }
  return page.evaluate(({name: workerName, action: command, input: values}) => new Promise((resolveResult, reject) => {
    const worker = window.databaseTestWorkers.get(workerName);
    if (!worker) { reject(new Error('数据库验证 Worker 不存在')); return; }
    const timer = setTimeout(() => reject(new Error(`数据库验证操作超时：${command}`)), 45000);
    worker.onmessage = ({data}) => { clearTimeout(timer); resolveResult(data); };
    worker.onerror = (event) => { clearTimeout(timer); reject(new Error(event.message)); };
    worker.postMessage({action: command, ...values});
  }), {name, action, input});
}

export async function terminateLiveWorkers(page) {
  await page.evaluate(() => {
    for (const worker of window.databaseTestWorkers?.values() ?? []) worker.terminate();
    window.databaseTestWorkers?.clear();
  });
}

export function queryText(result) {
  assert.equal(result.ok, true, JSON.stringify(result.error));
  return result.result.rows.map((row) => row[0].textValue);
}
