// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-browser-opfs-provider
// Playwright 双 origin 浏览器 OPFS 验收夹具的 Guest origin 页面脚本：
// 提供原生 OPFS 隔离探测与未配置 COOP/COEP 普通页面加载默认非 pthread ofsl_filesystem.wasm 零回归验证。

/** 构造 Guest origin HTML（无 COOP/COEP 隔离头）。 */
export function buildGuestPageHtml({ hasDefaultNonPthreadWasm }) {
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>OFSL Guest Origin</title></head>
<body>
<script type="module">
async function walkDir(dir, prefix = '') {
  const out = [];
  for await (const [name, handle] of dir.entries()) {
    const full = prefix ? prefix + '/' + name : name;
    out.push({ path: full, kind: handle.kind });
    if (handle.kind === 'directory') {
      out.push(...await walkDir(handle, full));
    }
  }
  return out;
}

window.guestOpfsApi = {
  origin() {
    return window.location.origin;
  },
  crossOriginIsolated() {
    return window.crossOriginIsolated === true;
  },
  async testDefaultNonPthreadWasmOnUnisolatedPage({ compatibilityId }) {
    if (!${JSON.stringify(Boolean(hasDefaultNonPthreadWasm))}) {
      return { skipped: true };
    }
    const { default: defaultFactory } = await import('/openfsn_modules/openfsn/ofsl-filesystem/wasm/ofsl_filesystem.wasm.js');
    const {
      BROWSER_OPFS_EPOCH_MODE,
      BROWSER_OPFS_FS_PROVIDER_ID,
      BROWSER_VOLATILE_FS_PROVIDER_ID,
      createBrowserFilesystemAuthority,
      loadOfslWasm,
    } = await import('/openfsn_modules/openfsn/ofsl-runtime/js/index.js');
    const raw = await defaultFactory();
    const mod = await loadOfslWasm('filesystem_io', { binaryUnit: 'ofsl_filesystem', instance: raw });
    // 1. 验证未配置 COOP/COEP 的普通页面加载默认 ofsl_filesystem.wasm 后，volatile FS 100% 正常工作。
    const auth = createBrowserFilesystemAuthority(mod, {
      providerId: BROWSER_VOLATILE_FS_PROVIDER_ID,
      targetId: 'guest-unisolated-volatile',
      roots: [{ rootId: 'groot', resourceDomain: 'filesystem', uriRoot: 'datafile://groot' }],
      initialization: { mode: 'new_volatile_epoch' },
    });
    const session = await auth.authorizeFilesystemSession({
      compatibilityId,
      rootId: 'groot',
      uri: 'datafile://groot',
      scopeKind: 'subtree',
      actions: ['filesystem.read', 'filesystem.write', 'filesystem.close'],
      principal: {
        issuer: 'https://guest-idp.test',
        audience: 'openfsn-ofsl',
        applicationId: 'guest-app',
        subjectId: 'guest-user',
        tenantId: null,
      },
      sessionId: 'guest-volatile-1',
    });
    const enc = new TextEncoder();
    const dec = new TextDecoder();
    const alloc = (input) => {
      const b = typeof input === 'string' ? enc.encode(input) : input;
      const ptr = raw._ofsn_alloc(BigInt(b.length || 1));
      if (b.length > 0) raw.HEAPU8.set(b, ptr);
      return { ptr, len: b.length };
    };
    const bindPtrs = [alloc(auth.authorityToken), alloc(session.owner), alloc(session.grant), alloc(new Uint8Array(4))];
    const bindStatus = Number(raw._ofsn_verified_context_bind_v1(
      bindPtrs[0].ptr, 32n, bindPtrs[1].ptr, 32n, bindPtrs[2].ptr, 32n, BigInt(session.generation), bindPtrs[3].ptr,
    ));
    const ctxHandle = new DataView(raw.HEAPU8.buffer).getUint32(bindPtrs[3].ptr, true);
    for (const p of bindPtrs) raw._ofsn_free(p.ptr);

    const req = alloc(JSON.stringify({ uri: 'datafile://groot/unisolated.txt' }));
    const owner = alloc(session.owner);
    const data = alloc('non-pthread-ok');
    const out = alloc(new Uint8Array(64));
    const cnt = alloc(new Uint8Array(8));
    const writeStatus = Number(raw._ofsn_file_sync_write(
      ctxHandle, owner.ptr, 32n, req.ptr, BigInt(req.len), data.ptr, BigInt(data.len), cnt.ptr,
    ));
    const readStatus = Number(raw._ofsn_file_sync_read(
      ctxHandle, owner.ptr, 32n, req.ptr, BigInt(req.len), out.ptr, 64n, cnt.ptr,
    ));
    const readLen = Number(new DataView(raw.HEAPU8.buffer).getBigUint64(cnt.ptr, true));
    const readText = dec.decode(raw.HEAPU8.slice(out.ptr, out.ptr + readLen));
    const ctxSlot = alloc(new Uint8Array(4));
    new DataView(raw.HEAPU8.buffer).setUint32(ctxSlot.ptr, ctxHandle, true);
    raw._ofsn_verified_context_destroy_v1(owner.ptr, 32n, ctxSlot.ptr);
    for (const p of [req, owner, data, out, cnt, ctxSlot]) raw._ofsn_free(p.ptr);
    await session.destroy();
    auth.shutdown();

    // 2. 默认非 pthread 产物拒绝 browser-opfs-fs-v1 返回 -5。
    const opfsCfg = alloc(JSON.stringify({
      schemaVersion: '1',
      targetId: 'guest-opfs-neg',
      limits: {},
      providerId: BROWSER_OPFS_FS_PROVIDER_ID,
      roots: [{ rootId: 'root', resourceDomain: 'filesystem', uriRoot: 'datafile://root' }],
      initialization: {
        mode: BROWSER_OPFS_EPOCH_MODE,
        brokerOrigin: window.location.origin,
        authorityInstanceId: 'epoch-guest-neg-0001',
        principalIdentity: {
          issuer: 'https://guest-idp.test',
          audience: 'openfsn-ofsl',
          applicationId: 'guest-app',
          subjectId: 'guest-user',
          tenantId: null,
        },
      },
    }));
    const opfsOut = alloc(new Uint8Array(32));
    const opfsLen = alloc(new Uint8Array(8));
    const opfsStatus = Number(raw._ofsn_trusted_application_authority_create_v1(
      opfsCfg.ptr, BigInt(opfsCfg.len), opfsOut.ptr, 32n, opfsLen.ptr,
    ));
    for (const p of [opfsCfg, opfsOut, opfsLen]) raw._ofsn_free(p.ptr);

    return {
      skipped: false,
      crossOriginIsolated: window.crossOriginIsolated === true,
      bindStatus,
      writeStatus,
      readStatus,
      readText,
      opfsStatus,
    };
  },
  async inspectAndWriteOwnOpfs() {
    const root = await navigator.storage.getDirectory();
    const before = await walkDir(root);
    const fh = await root.getFileHandle('guest-own-probe.txt', { create: true });
    const writable = await fh.createWritable();
    await writable.write('guest-only-data');
    await writable.close();
    const after = await walkDir(root);
    return { origin: window.location.origin, before, after };
  },
};
</script>
</body>
</html>`;
}
