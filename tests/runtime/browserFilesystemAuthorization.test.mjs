// @aiep ofsl-runtime-authorization-system-development-plan#feature/host
// 独立浏览器客户端实测：经公开 @openfsn/ofsl-runtime 的 createBrowserFilesystemAuthority
// 与公开 @openfsn/ofsl-filesystem（File.writeAsync / File.readAsync / 同步接口）驱动真实 filesystem.wasm，
// 验证空策略/显式 deny/只读权限/越界 URI/主动 revoke/活跃句柄 BUSY 传播/显式大序号续号/
// 全 0 token 撤权防脏读/页面 pagehide 终态拒绝与真实异步读写。
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

import { withAuthorizationBrowser } from './browserAuthorizationHostSupport.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');

function resolveWebAssets() {
  const version = JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8')).version;
  const slotRoot = resolve(
    process.env.OFSL_WEB_FS_AUTH_SLOT_ROOT
      ?? resolve(repoRoot, 'dist/web', `dev-${version}`),
  );
  const fsPkgRoot = resolve(slotRoot, 'openfsn_modules/openfsn/ofsl-filesystem');
  const runtimeSrcRoot = process.env.OFSL_WEB_FS_AUTH_USE_DELIVERED_RUNTIME === '1'
    ? resolve(slotRoot, 'openfsn_modules/openfsn/ofsl-runtime/js')
    : resolve(repoRoot, 'packages/ofsl-runtime/dist');
  const catalogPath = resolve(fsPkgRoot, 'metadata/permission-catalog/filesystem.json');
  assert.ok(existsSync(resolve(fsPkgRoot, 'js/FilesystemIo.js')), `缺少公开 filesystem JS SDK：${fsPkgRoot}`);
  assert.ok(existsSync(resolve(fsPkgRoot, 'wasm/ofsl_filesystem.wasm')), `缺少 ofsl_filesystem.wasm：${fsPkgRoot}`);
  assert.ok(existsSync(resolve(runtimeSrcRoot, 'index.js')), `缺少 ofsl-runtime 入口：${runtimeSrcRoot}`);
  assert.ok(existsSync(catalogPath), `缺少 filesystem 权限目录：${catalogPath}`);
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
  return { slotRoot, fsPkgRoot, runtimeSrcRoot, catalogPath, catalog };
}

function contentTypeFor(filePath) {
  const ext = extname(filePath);
  if (ext === '.js' || ext === '.mjs') return 'text/javascript; charset=utf-8';
  if (ext === '.wasm') return 'application/wasm';
  if (ext === '.json') return 'application/json; charset=utf-8';
  return 'application/octet-stream';
}

function resolveSafeStaticFile(baseDir, relPath) {
  if (!relPath || relPath.includes('..') || relPath.includes('\\') || relPath.includes('\0')) return null;
  const resolvedBase = resolve(baseDir);
  const full = resolve(resolvedBase, relPath);
  const rel = relative(resolvedBase, full);
  if (!rel || rel.startsWith('..') || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  if (!existsSync(full) || !statSync(full).isFile()) return null;
  return full;
}

async function withWebClientServer(assets, run) {
  const importMap = JSON.stringify({
    imports: {
      '@openfsn/ofsl-runtime': '/runtime/index.js',
      '@openfsn/ofsl-filesystem': '/filesystem/js/FilesystemIo.js',
      '@openfsn/ofsl-filesystem/filesystem_meta': '/filesystem/js/units/filesystem_meta/FilesystemMeta.js',
    },
  });
  const html = `<!doctype html><meta charset="utf-8"><title>OFSL Web 文件授权独立客户端</title><script type="importmap">${importMap}</script>`;
  const server = createServer((req, res) => {
    const pathname = (req.url ?? '/').split('?')[0];
    if (pathname === '/' || pathname === '/next') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
      return;
    }
    let file = null;
    if (pathname.startsWith('/runtime/')) {
      file = resolveSafeStaticFile(assets.runtimeSrcRoot, pathname.slice('/runtime/'.length));
    } else if (pathname.startsWith('/filesystem/')) {
      file = resolveSafeStaticFile(assets.fsPkgRoot, pathname.slice('/filesystem/'.length));
    }
    if (!file) {
      res.writeHead(404).end('Not Found');
      return;
    }
    res.writeHead(200, { 'Content-Type': contentTypeFor(file) }).end(readFileSync(file));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  try {
    return await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((done) => server.close(done));
  }
}

test('Node 非浏览器环境下公开 createBrowserFilesystemAuthority 严格 fail-closed 返回 -5 且禁止直接 new', async () => {
  const assets = resolveWebAssets();
  const runtime = await import(pathToFileURL(resolve(assets.runtimeSrcRoot, 'index.js')).href);
  const { default: factory } = await import(pathToFileURL(resolve(assets.fsPkgRoot, 'wasm/ofsl_filesystem.wasm.js')).href);
  const instance = await factory({ wasmBinary: readFileSync(resolve(assets.fsPkgRoot, 'wasm/ofsl_filesystem.wasm')) });
  const wasm = new runtime.OfslWasmModule('filesystem_io', instance, 'ofsl_filesystem');
  try {
    assert.equal(typeof globalThis.window, 'undefined', 'Node 环境不得伪造 window');
    assert.throws(
      () => new runtime.OfslBrowserFilesystemAuthority(),
      TypeError,
      '禁止绕过 createBrowserFilesystemAuthority 直接构造',
    );
    assert.throws(
      () => runtime.createBrowserFilesystemAuthority(wasm),
      (error) => error instanceof runtime.OFSLError && error.code === -5,
      'Node 环境调用 browser-volatile-fs-v1 必须抛出 -5 OFSN_ERR_NOT_SUPPORTED',
    );
  } finally {
    await wasm.teardown();
  }
});

test('独立 Chromium 浏览器客户端经公开入口实测授权、拒绝、状态机边界与 File.writeAsync/readAsync 读写', { timeout: 120_000 }, async (t) => {
  const assets = resolveWebAssets();
  const evidenceRoot = resolve(repoRoot, 'temp/web-fs-auth-browser-test');
  t.after(() => rmSync(evidenceRoot, { recursive: true, force: true }));

  await withWebClientServer(assets, async (origin) => {
    await withAuthorizationBrowser('web-fs-auth-async', async ({ page, report }) => {
      const pageErrors = [];
      page.on('pageerror', (error) => pageErrors.push(error.message));
      await page.goto(origin);

      const outcome = await page.evaluate(async ({ compatibilityId }) => {
        const runtime = await import('@openfsn/ofsl-runtime');
        const fsSdk = await import('@openfsn/ofsl-filesystem');
        const fsMetaSdk = await import('@openfsn/ofsl-filesystem/filesystem_meta');
        const { default: wasmFactory } = await import('/filesystem/wasm/ofsl_filesystem.wasm.js');
        const enc = new TextEncoder();
        const dec = new TextDecoder();

        const expectCode = async (expected, fn, label) => {
          try {
            await fn();
            throw new Error(`${label} 未抛出预期错误码 ${expected}`);
          } catch (error) {
            if (error?.code !== expected) {
              throw new Error(`${label} 预期 code=${expected}，实际 code=${error?.code} message=${error?.message}`);
            }
            return error.code;
          }
        };

        const rawInstance = await wasmFactory({ locateFile: (path) => `/filesystem/wasm/${path}` });
        const sharedFactory = () => rawInstance;
        runtime.configureOfslRuntime({
          moduleFactories: {
            filesystem_io: sharedFactory,
            filesystem_meta: sharedFactory,
            filesystem_watch: sharedFactory,
            filesystem_lock: sharedFactory,
          },
        });
        const wasm = await runtime.loadOfslWasm('filesystem_io', { binaryUnit: 'ofsl_filesystem' });
        const { File } = fsSdk;
        const { File: MetaFile } = fsMetaSdk;

        const authority = runtime.createBrowserFilesystemAuthority(wasm, {
          targetId: 'ofsc-browser-client-test',
          limits: { policyPublicationBurst: '4', policyPublicationsPerSecond: '10', ownerRotationBurst: '8' },
          roots: [{ rootId: 'root', resourceDomain: 'filesystem', uriRoot: 'datafile://root' }],
        });
        const initialPolicy = authority.queryPolicy();

        // 1. 初始空策略（revision=1）下，issueGrant 必须返回 -9 拒绝
        const emptyOwner = authority.createManagedOwner({ sessionId: 'empty-session' });
        const emptyPolicyRejectCode = await expectCode(
          -9,
          () => authority.issueGrant(emptyOwner, { uri: 'datafile://root', scopeKind: 'subtree' }),
          '空策略下 issueGrant 拒绝',
        );
        authority.closeOwner(emptyOwner);

        // 2. 显式大序号 publishPolicy 与失败不污染本地状态测试
        const explicitPub = authority.publishPolicy({
          compatibilityId,
          operationSequence: 10n,
          groups: [],
          bindings: [],
        });
        const badPublishCode = await expectCode(
          -2,
          () => authority.publishPolicy({
            compatibilityId: '0000000000000000000000000000000000000000000000000000000000000000',
            groups: [],
            bindings: [],
          }),
          '错误 compatibilityId 发布失败不得污染状态',
        );

        // 3. 显式 deny 策略拒绝（验证在大序号 10 之后自动续号 11 成功）
        const denySessionRejectCode = await expectCode(
          -9,
          () => authority.authorizeFilesystemSession({
            compatibilityId,
            uri: 'datafile://root',
            scopeKind: 'subtree',
            effect: 'deny',
            sessionId: 'deny-session',
          }),
          '显式 deny 策略授权拒绝',
        );

        // 4. 显式 allow 授权并实测 File.writeAsync / File.readAsync（含覆盖、偏移、大块与同步互通）
        const rwSession = await authority.authorizeFilesystemSession({
          compatibilityId,
          uri: 'datafile://root',
          scopeKind: 'subtree',
          actions: runtime.DEFAULT_BROWSER_FILESYSTEM_ACTIONS,
          sessionId: 'rw-session',
        });
        const fileUri = 'datafile://root/ofsc-async.bin';
        const w1 = await File.writeAsync(rwSession.context, rwSession.owner, { uri: fileUri, offset: 0n, truncate: true }, enc.encode('0123456789'));
        const w2 = await File.writeAsync(rwSession.context, rwSession.owner, { uri: fileUri, offset: 4n, truncate: false }, enc.encode('ABC'));
        const fullRead = dec.decode(await File.readAsync(rwSession.context, rwSession.owner, { uri: fileUri, offset: 0n, length: null }));
        const sliceRead = dec.decode(await File.readAsync(rwSession.context, rwSession.owner, { uri: fileUri, offset: 2n, length: 5n }));
        const syncExists = await MetaFile.existsSync(rwSession.context, rwSession.owner, { uri: fileUri });
        const syncRead = dec.decode(await File.readSync(rwSession.context, rwSession.owner, { uri: fileUri }));

        // 260 KiB 大块异步读写一致性
        const big = new Uint8Array(260 * 1024 + 37);
        for (let i = 0; i < big.length; i += 1) big[i] = (i * 131 + 17) & 0xff;
        const bigUri = 'datafile://root/ofsc-async-big.bin';
        const wBig = await File.writeAsync(rwSession.context, rwSession.owner, { uri: bigUri, offset: 0n, truncate: true }, big);
        const bigRead = await File.readAsync(rwSession.context, rwSession.owner, { uri: bigUri, offset: 0n, length: null });
        let bigMatches = bigRead.byteLength === big.byteLength;
        for (let i = 0; bigMatches && i < big.length; i += 1) {
          if (bigRead[i] !== big[i]) bigMatches = false;
        }

        // 5. 越界 URI 拒绝（-9）与缺文件错误（-8033 OFSN_FILESYSTEM_ERR_OPEN_NOT_FOUND）
        const outOfScopeCode = await expectCode(
          -9,
          () => File.readAsync(rwSession.context, rwSession.owner, { uri: 'datafile://other/forbidden.bin', offset: 0n, length: null }),
          '越界 URI 拒绝',
        );
        const missingFileCode = await expectCode(
          -8033,
          () => File.readAsync(rwSession.context, rwSession.owner, { uri: 'datafile://root/not-exist.bin', offset: 0n, length: null }),
          '缺失文件错误码',
        );

        // 6. 活跃文件句柄期间 session.destroy() 不得吞掉 -7 BUSY，关闭句柄后可正常销毁
        const handleAuthority = runtime.createBrowserFilesystemAuthority(wasm, {
          targetId: 'ofsc-handle-busy-test',
          limits: { policyPublicationBurst: '4', policyPublicationsPerSecond: '10', ownerRotationBurst: '8' },
          roots: [{ rootId: 'root', resourceDomain: 'filesystem', uriRoot: 'datafile://root' }],
        });
        const handleSession = await handleAuthority.authorizeFilesystemSession({
          compatibilityId,
          uri: 'datafile://root',
          scopeKind: 'subtree',
          actions: runtime.DEFAULT_BROWSER_FILESYSTEM_ACTIONS,
          sessionId: 'handle-session',
        });
        await File.writeSync(handleSession.context, handleSession.owner, { uri: 'datafile://root/busy.bin' }, enc.encode('hi'));
        const extraCtx = await handleAuthority.bindVerifiedContext(handleSession.owner, handleSession.grant, handleSession.generation);
        const openHandle = await File.openSync(extraCtx, handleSession.owner, { uri: 'datafile://root/busy.bin', mode: 'r' });
        const busyDestroyCode = await expectCode(-7, () => handleSession.destroy(), '存在活跃句柄时 destroy 必须传播 -7 BUSY');
        await openHandle.close(extraCtx, handleSession.owner);
        await extraCtx.destroy();
        await Promise.all([handleSession.destroy(), handleSession.destroy()]);
        // 全 0 token revokeGrant 幂等返回 0n，不得读未初始化堆内存
        const zeroRevoke = handleAuthority.revokeGrant(new Uint8Array(32), 1n);
        handleAuthority.shutdown();
        handleAuthority.shutdown();
        const closedQueryCode = await expectCode(-4, () => handleAuthority.queryPolicy(), 'shutdown 后 queryPolicy 返回 -4');
        const closedRevokeCode = await expectCode(-4, () => handleAuthority.revokeGrant(new Uint8Array(32), 1n), 'shutdown 后 revokeGrant 返回 -4');

        // 7. 只读权限策略：读允许、写拒绝（-9）且内容未被修改；主动 revoke 后立即拒绝
        const roSession = await authority.authorizeFilesystemSession({
          compatibilityId,
          uri: 'datafile://root',
          scopeKind: 'subtree',
          actions: ['filesystem.read', 'filesystem.stat'],
          sessionId: 'ro-session',
        });
        const roRead = dec.decode(await File.readAsync(roSession.context, roSession.owner, { uri: fileUri, offset: 0n, length: null }));
        const roWriteRejectCode = await expectCode(
          -9,
          () => File.writeAsync(roSession.context, roSession.owner, { uri: fileUri, offset: 0n, truncate: true }, enc.encode('TAMPER')),
          '只读授权禁止写',
        );
        const afterRoWriteAttempt = dec.decode(await File.readAsync(roSession.context, roSession.owner, { uri: fileUri, offset: 0n, length: null }));
        const revokedInfo = roSession.revoke();
        const secondRevoke = roSession.revoke();
        const revokedReadCode = await expectCode(
          -9,
          () => File.readAsync(roSession.context, roSession.owner, { uri: fileUri, offset: 0n, length: null }),
          '撤权后读拒绝',
        );
        const revokedBindCode = await expectCode(
          -9,
          () => authority.bindVerifiedContext(roSession.owner, roSession.grant, roSession.generation),
          '撤权后重绑旧 grant 拒绝',
        );
        await roSession.destroy();

        // 8. 保留活跃 rwSession 供真实导航 pagehide 终态失活验证
        window.__ofslWebAuthTest = { authority, rwSession, File, fileUri };
        window.addEventListener('pagehide', () => {
          try {
            const state = authority.queryPolicy();
            let bindAfterPagehide = 0;
            try {
              const raw = wasm.call((mem) => {
                const a = mem.alloc(32); mem.write(a, authority.authorityToken);
                const o = mem.alloc(32); mem.write(o, rwSession.owner);
                const g = mem.alloc(32); mem.write(g, rwSession.grant);
                const out = mem.alloc(wasm.ptrSize);
                return Number(wasm.getExport('ofsn_verified_context_bind_v1')(a, 32n, o, 32n, g, 32n, rwSession.generation, out));
              });
              bindAfterPagehide = raw;
            } catch (err) {
              bindAfterPagehide = err?.code ?? -1;
            }
            authority.shutdown();
            sessionStorage.setItem('ofslWebAuthPagehide', JSON.stringify({
              authorityState: state.authorityState,
              bindAfterPagehide,
              authorityClosed: authority.closed,
            }));
          } catch (error) {
            sessionStorage.setItem('ofslWebAuthPagehide', JSON.stringify({ error: error.message }));
          }
        }, { once: true });

        return {
          providerId: authority.providerId,
          initialRevision: initialPolicy.revision,
          initialState: initialPolicy.authorityState,
          emptyPolicyRejectCode,
          explicitPubSeq: String(explicitPub.operationSequence ?? ''),
          badPublishCode,
          denySessionRejectCode,
          w1: String(w1),
          w2: String(w2),
          fullRead,
          sliceRead,
          syncExists,
          syncRead,
          wBig: String(wBig),
          bigLength: big.length,
          bigMatches,
          outOfScopeCode,
          missingFileCode,
          busyDestroyCode,
          zeroRevokeGen: String(zeroRevoke.generation),
          closedQueryCode,
          closedRevokeCode,
          roRead,
          roWriteRejectCode,
          afterRoWriteAttempt,
          revokedGeneration: String(revokedInfo.generation),
          secondRevokeUndefined: secondRevoke === undefined,
          revokedReadCode,
          revokedBindCode,
        };
      }, { compatibilityId: assets.catalog.compatibilityId });

      assert.deepEqual(pageErrors, [], `页面不应出现未捕获错误：${pageErrors.join('; ')}`);
      assert.equal(outcome.providerId, 'browser-volatile-fs-v1');
      assert.equal(outcome.initialRevision, '1');
      assert.equal(outcome.initialState, 'active');
      assert.equal(outcome.emptyPolicyRejectCode, -9);
      assert.equal(outcome.badPublishCode, -2);
      assert.equal(outcome.denySessionRejectCode, -9);
      assert.equal(outcome.w1, '10');
      assert.equal(outcome.w2, '3');
      assert.equal(outcome.fullRead, '0123ABC789');
      assert.equal(outcome.sliceRead, '23ABC');
      assert.equal(outcome.syncExists, true);
      assert.equal(outcome.syncRead, '0123ABC789');
      assert.equal(outcome.wBig, String(outcome.bigLength));
      assert.equal(outcome.bigMatches, true);
      assert.equal(outcome.outOfScopeCode, -9);
      assert.equal(outcome.missingFileCode, -8033);
      assert.equal(outcome.busyDestroyCode, -7);
      assert.equal(outcome.zeroRevokeGen, '0');
      assert.equal(outcome.closedQueryCode, -4);
      assert.equal(outcome.closedRevokeCode, -4);
      assert.equal(outcome.roRead, '0123ABC789');
      assert.equal(outcome.roWriteRejectCode, -9);
      assert.equal(outcome.afterRoWriteAttempt, '0123ABC789');
      assert.equal(outcome.secondRevokeUndefined, true);
      assert.equal(outcome.revokedReadCode, -9);
      assert.equal(outcome.revokedBindCode, -9);

      await page.goto(`${origin}/next`);
      const pagehide = await page.evaluate(() => JSON.parse(sessionStorage.getItem('ofslWebAuthPagehide') ?? 'null'));
      assert.ok(pagehide && !pagehide.error, `pagehide 校验异常：${JSON.stringify(pagehide)}`);
      assert.equal(pagehide.authorityState, 'closing');
      assert.equal(pagehide.bindAfterPagehide, -9);
      assert.equal(pagehide.authorityClosed, true);
      report.webFsAuthOutcome = { ...outcome, pagehide };
    }, { evidenceRoot });
  });
});
