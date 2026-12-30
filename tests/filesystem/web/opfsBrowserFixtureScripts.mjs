// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-browser-opfs-provider
// Playwright 双 origin 浏览器 OPFS 验收夹具：
// 提供 Broker origin（带 COOP/COEP 强隔离头）与 Guest origin（独立端口）HTTP 服务及 Worker/Page 脚本。
// 所有业务文件操作均经正式 ofsl_filesystem.wasm 公开 C ABI 与 @openfsn/ofsl-runtime 宿主装配层执行。

import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, resolve } from 'node:path';
import { buildGuestPageHtml } from './opfsGuestPageFixture.mjs';

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8',
});

function buildBrokerWorkerScript({ runtimeIndexUrl, explicitOpfsWasmUrl }) {
  const autoResolveExpr = explicitOpfsWasmUrl
    ? `{ moduleUrl: ${JSON.stringify(explicitOpfsWasmUrl)} }`
    : '{}';
  return `// Broker origin Dedicated Worker：经 @openfsn/ofsl-runtime 自动解析加载正式包内 ofsl_filesystem_opfs.wasm.js
import {
  BROWSER_OPFS_EPOCH_MODE,
  BROWSER_OPFS_FS_PROVIDER_ID,
  BROWSER_VOLATILE_FS_PROVIDER_ID,
  createBrowserFilesystemAuthority,
  createBrowserOpfsBrokerHost,
  installBrowserOpfsBrokerLifecycle,
  loadBrowserOpfsWasm,
  resolveBrowserOpfsWasmUrl,
} from ${JSON.stringify(runtimeIndexUrl)};

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();
const ALL_ACTIONS = [
  'filesystem.close',
  'filesystem.delete',
  'filesystem.link',
  'filesystem.metadata',
  'filesystem.read',
  'filesystem.stat',
  'filesystem.write',
];

let rawInstance = null;
let wasmModule = null;
let resolvedOpfsModuleHref = null;
let brokerHost = null;
let activeSession = null;
let rawContextHandle = 0;
const openedHandles = [];

async function ensureWasmLoaded() {
  if (!rawInstance) {
    const loadOptions = ${autoResolveExpr};
    resolvedOpfsModuleHref = resolveBrowserOpfsWasmUrl(loadOptions).href;
    wasmModule = await loadBrowserOpfsWasm(loadOptions);
    rawInstance = wasmModule.instance;
  }
  return { rawInstance, wasmModule };
}

function allocBytes(wasm, input) {
  const bytes = typeof input === 'number'
    ? new Uint8Array(input)
    : typeof input === 'string'
      ? TEXT_ENCODER.encode(input)
      : input;
  const ptr = wasm._ofsn_alloc(BigInt(bytes.length || 1));
  if (!ptr) throw new Error('ofsn_alloc 失败');
  if (bytes.length > 0) wasm.HEAPU8.set(bytes, ptr);
  return { ptr, len: bytes.length };
}

function readU64(wasm, ptr) {
  return new DataView(wasm.HEAPU8.buffer).getBigUint64(ptr, true);
}

function readU32(wasm, ptr) {
  return new DataView(wasm.HEAPU8.buffer).getUint32(ptr, true);
}

function withAllocs(wasm, fn) {
  const ptrs = [];
  const alloc = (input) => {
    const item = allocBytes(wasm, input);
    ptrs.push(item.ptr);
    return item;
  };
  try {
    return fn(alloc);
  } finally {
    while (ptrs.length > 0) wasm._ofsn_free(ptrs.pop());
  }
}

function opfsRawCfg(targetId, epochId, principal, brokerOrigin = self.location.origin, extra = {}) {
  return {
    schemaVersion: '1', targetId, limits: {}, providerId: BROWSER_OPFS_FS_PROVIDER_ID,
    roots: [{ rootId: 'root', resourceDomain: 'filesystem', uriRoot: 'datafile://root' }],
    initialization: { mode: BROWSER_OPFS_EPOCH_MODE, brokerOrigin, authorityInstanceId: epochId, principalIdentity: principal },
    ...extra,
  };
}

function createRawAuthority(wasm, config) {
  return withAllocs(wasm, (alloc) => {
    const cfg = alloc(JSON.stringify(config));
    const out = alloc(32);
    const len = alloc(8);
    const status = Number(wasm._ofsn_trusted_application_authority_create_v1(
      cfg.ptr, BigInt(cfg.len), out.ptr, 32n, len.ptr,
    ));
    return { status, token: status === 0 ? wasm.HEAPU8.slice(out.ptr, out.ptr + 32) : null };
  });
}

function destroyRawContext(wasm, ownerToken, ctxHandle) {
  if (!ctxHandle) return;
  withAllocs(wasm, (alloc) => {
    const owner = alloc(ownerToken);
    const slot = alloc(4);
    new DataView(wasm.HEAPU8.buffer).setUint32(slot.ptr, ctxHandle, true);
    wasm._ofsn_verified_context_destroy_v1(owner.ptr, 32n, slot.ptr);
  });
}
function sessionArgs(alloc) {
  const ownerBuf = alloc(activeSession.owner);
  return { ownerBuf, ctxHandle: rawContextHandle };
}

function bindRawContext(wasm, authorityToken, ownerToken, grantToken, generation) {
  return withAllocs(wasm, (alloc) => {
    const auth = alloc(authorityToken);
    const owner = alloc(ownerToken);
    const grant = alloc(grantToken);
    const out = alloc(4);
    const status = Number(wasm._ofsn_verified_context_bind_v1(
      auth.ptr, 32n, owner.ptr, 32n, grant.ptr, 32n, BigInt(generation), out.ptr,
    ));
    if (status !== 0) throw Object.assign(new Error('bindRawContext 失败：' + String(status)), { code: status });
    return readU32(wasm, out.ptr);
  });
}

function cSyncWrite(wasm, uri, text) {
  return withAllocs(wasm, (alloc) => {
    const { ownerBuf, ctxHandle } = sessionArgs(alloc);
    const req = alloc(JSON.stringify({ uri }));
    const data = alloc(text);
    const count = alloc(8);
    const status = Number(wasm._ofsn_file_sync_write(
      ctxHandle, ownerBuf.ptr, 32n, req.ptr, BigInt(req.len), data.ptr, BigInt(data.len), count.ptr,
    ));
    return { status, written: status === 0 ? Number(readU64(wasm, count.ptr)) : 0 };
  });
}

function cSyncRead(wasm, uri, cap = 65536) {
  return withAllocs(wasm, (alloc) => {
    const { ownerBuf, ctxHandle } = sessionArgs(alloc);
    const req = alloc(JSON.stringify({ uri }));
    const out = alloc(cap);
    const count = alloc(8);
    const status = Number(wasm._ofsn_file_sync_read(
      ctxHandle, ownerBuf.ptr, 32n, req.ptr, BigInt(req.len), out.ptr, BigInt(cap), count.ptr,
    ));
    const n = status === 0 ? Number(readU64(wasm, count.ptr)) : 0;
    const text = status === 0 ? TEXT_DECODER.decode(wasm.HEAPU8.slice(out.ptr, out.ptr + n)) : '';
    return { status, length: n, text };
  });
}

function cSyncExists(wasm, uri) {
  return withAllocs(wasm, (alloc) => {
    const { ownerBuf, ctxHandle } = sessionArgs(alloc);
    const req = alloc(JSON.stringify({ uri }));
    const exists = alloc(4);
    const status = Number(wasm._ofsn_file_sync_exists(
      ctxHandle, ownerBuf.ptr, 32n, req.ptr, BigInt(req.len), exists.ptr,
    ));
    return { status, exists: status === 0 ? readU32(wasm, exists.ptr) === 1 : false };
  });
}

function cSyncOpen(wasm, uri, mode) {
  return withAllocs(wasm, (alloc) => {
    const { ownerBuf, ctxHandle } = sessionArgs(alloc);
    const req = alloc(JSON.stringify({ mode, uri }));
    const companion = alloc(32);
    const companionLen = alloc(8);
    const handleOut = alloc(4);
    const status = Number(wasm._ofsn_file_sync_open(
      ctxHandle, ownerBuf.ptr, 32n, req.ptr, BigInt(req.len),
      companion.ptr, 32n, companionLen.ptr, handleOut.ptr,
    ));
    if (status !== 0) return { status };
    const rec = { handle: readU32(wasm, handleOut.ptr), companion: wasm.HEAPU8.slice(companion.ptr, companion.ptr + 32) };
    openedHandles.push(rec);
    return { status, handleIndex: openedHandles.length - 1, handle: rec.handle };
  });
}

function cHandleWrite(wasm, rec, text, position = null) {
  return withAllocs(wasm, (alloc) => {
    const { ownerBuf, ctxHandle } = sessionArgs(alloc);
    const comp = alloc(rec.companion);
    const data = alloc(text);
    const pos = alloc(position === null ? 'null' : JSON.stringify(String(position)));
    const count = alloc(8);
    const status = Number(wasm._ofsn_file_handle_write(
      ctxHandle, ownerBuf.ptr, 32n, rec.handle, comp.ptr, 32n,
      data.ptr, BigInt(data.len), 0n, BigInt(data.len), BigInt(data.len),
      pos.ptr, BigInt(pos.len), count.ptr,
    ));
    return { status, written: status === 0 ? Number(readU64(wasm, count.ptr)) : 0 };
  });
}

function cHandleRead(wasm, rec, length, position = null) {
  return withAllocs(wasm, (alloc) => {
    const { ownerBuf, ctxHandle } = sessionArgs(alloc);
    const comp = alloc(rec.companion);
    const pos = alloc(position === null ? 'null' : JSON.stringify(String(position)));
    const out = alloc(length);
    const count = alloc(8);
    const status = Number(wasm._ofsn_file_handle_read(
      ctxHandle, ownerBuf.ptr, 32n, rec.handle, comp.ptr, 32n,
      0n, BigInt(length), BigInt(length), pos.ptr, BigInt(pos.len),
      out.ptr, BigInt(length), count.ptr,
    ));
    const n = status === 0 ? Number(readU64(wasm, count.ptr)) : 0;
    const text = status === 0 ? TEXT_DECODER.decode(wasm.HEAPU8.slice(out.ptr, out.ptr + n)) : '';
    return { status, length: n, text };
  });
}

function cHandleClose(wasm, rec) {
  return withAllocs(wasm, (alloc) => {
    const { ownerBuf, ctxHandle } = sessionArgs(alloc);
    const comp = alloc(rec.companion);
    const status = Number(wasm._ofsn_file_handle_close(
      ctxHandle, ownerBuf.ptr, 32n, rec.handle, comp.ptr, 32n,
    ));
    return { status };
  });
}

function cMkdir(wasm, uri, recursive = true) {
  return withAllocs(wasm, (alloc) => {
    const { ownerBuf, ctxHandle } = sessionArgs(alloc);
    const req = alloc(JSON.stringify({ recursive, uri }));
    const status = Number(wasm._ofsn_directory_sync_create(
      ctxHandle, ownerBuf.ptr, 32n, req.ptr, BigInt(req.len),
    ));
    return { status };
  });
}

function cMkdtemp(wasm, uri) {
  return withAllocs(wasm, (alloc) => {
    const { ownerBuf, ctxHandle } = sessionArgs(alloc);
    const req = alloc(JSON.stringify({ uri }));
    const out = alloc(4096);
    const outLen = alloc(8);
    const status = Number(wasm._ofsn_directory_temp_create(
      ctxHandle, ownerBuf.ptr, 32n, req.ptr, BigInt(req.len), out.ptr, 4096n, outLen.ptr,
    ));
    const n = status === 0 ? Number(readU64(wasm, outLen.ptr)) : 0;
    const createdUri = status === 0 ? TEXT_DECODER.decode(wasm.HEAPU8.slice(out.ptr, out.ptr + n)) : '';
    return { status, uri: createdUri };
  });
}

function cLstat(wasm, uri) {
  return withAllocs(wasm, (alloc) => {
    const { ownerBuf, ctxHandle } = sessionArgs(alloc);
    const req = alloc(JSON.stringify({ uri }));
    const out = alloc(4096);
    const outLen = alloc(8);
    const status = Number(wasm._ofsn_path_link_stat(
      ctxHandle, ownerBuf.ptr, 32n, req.ptr, BigInt(req.len), out.ptr, 4096n, outLen.ptr,
    ));
    const n = status === 0 ? Number(readU64(wasm, outLen.ptr)) : 0;
    const stat = status === 0 ? JSON.parse(TEXT_DECODER.decode(wasm.HEAPU8.slice(out.ptr, out.ptr + n))) : null;
    return { status, stat };
  });
}

function cRmRecursive(wasm, uri) {
  return withAllocs(wasm, (alloc) => {
    const { ownerBuf, ctxHandle } = sessionArgs(alloc);
    const req = alloc(JSON.stringify({ uri }));
    const status = Number(wasm._ofsn_path_recursive_remove(
      ctxHandle, ownerBuf.ptr, 32n, req.ptr, BigInt(req.len),
    ));
    return { status };
  });
}

async function listPhysicalOpfsTree(dirHandle, prefix = '') {
  const entries = [];
  for await (const [name, handle] of dirHandle.entries()) {
    const full = prefix ? prefix + '/' + name : name;
    if (handle.kind === 'directory') {
      entries.push({ path: full, kind: 'directory' });
      entries.push(...await listPhysicalOpfsTree(handle, full));
    } else {
      const file = await handle.getFile();
      entries.push({ path: full, kind: 'file', size: file.size });
    }
  }
  return entries;
}

async function handleInit(msg) {
  const { wasmModule: mod, rawInstance: inst } = await ensureWasmLoaded();
  brokerHost = createBrowserOpfsBrokerHost({
    wasm: mod,
    brokerOrigin: msg.brokerOrigin,
    guestOrigin: msg.guestOrigin,
    targetId: msg.targetId ?? 'browser-opfs-proof-gate',
    roots: msg.roots ?? [{ rootId: 'root', resourceDomain: 'filesystem', uriRoot: 'datafile://root' }],
    limits: msg.limits,
    authorityInstanceId: msg.epochId,
    principalIdentity: msg.principal,
    isolatedBrokerOrigin: msg.isolatedBrokerOrigin ?? true,
  });
  activeSession = await brokerHost.authority.authorizeFilesystemSession({
    compatibilityId: msg.compatibilityId,
    rootId: 'root',
    uri: 'datafile://root',
    scopeKind: 'subtree',
    actions: ALL_ACTIONS,
    principal: msg.principal,
    sessionId: msg.sessionId ?? 'opfs-session-1',
  });
  rawContextHandle = bindRawContext(
    inst,
    brokerHost.authority.authorityToken,
    activeSession.owner,
    activeSession.grant,
    activeSession.generation,
  );
  brokerHost.registerCleanupHook(async () => {
    for (const rec of openedHandles.splice(0)) {
      try { cHandleClose(inst, rec); } catch { /* 句柄可能已关闭 */ }
    }
    if (rawContextHandle) {
      const h = rawContextHandle;
      rawContextHandle = 0;
      try { destroyRawContext(inst, activeSession.owner, h); } catch { /* 忽略已销毁句柄 */ }
    }
  });
  return {
    epochId: brokerHost.epochId,
    origin: self.location.origin,
    crossOriginIsolated: self.crossOriginIsolated === true,
    revision: brokerHost.authority.queryPolicy().revision,
    resolvedOpfsModuleHref,
    binaryUnit: mod.binaryUnit,
  };
}

async function dispatchBusinessAction(req) {
  const p = req.payload ?? {};
  const wasm = rawInstance;
  switch (req.action) {
    case 'writeText':
      return cSyncWrite(wasm, p.uri, p.text);
    case 'readText':
      return cSyncRead(wasm, p.uri, p.cap ?? 65536);
    case 'exists':
      return cSyncExists(wasm, p.uri);
    case 'mkdir':
      return cMkdir(wasm, p.uri, p.recursive ?? true);
    case 'mkdtemp':
      return cMkdtemp(wasm, p.uri);
    case 'lstat':
      return cLstat(wasm, p.uri);
    case 'rmRecursive':
      return cRmRecursive(wasm, p.uri);
    case 'openAndKeepHandle': {
      const opened = cSyncOpen(wasm, p.uri, p.mode ?? 'w');
      if (opened.status !== 0) return opened;
      const rec = openedHandles[opened.handleIndex];
      const w = cHandleWrite(wasm, rec, p.text ?? 'handle-data', 0);
      return { status: w.status, handleIndex: opened.handleIndex, written: w.written };
    }
    case 'testUnsupportedPosix': {
      const symlinkStatus = withAllocs(wasm, (alloc) => {
        const { ownerBuf, ctxHandle } = sessionArgs(alloc);
        const r = alloc(JSON.stringify({ isDirectory: null, linkUri: 'datafile://root/a.lnk', targetUri: 'datafile://root/a.txt' }));
        return Number(wasm._ofsn_symlink_create(ctxHandle, ownerBuf.ptr, 32n, r.ptr, BigInt(r.len)));
      });
      const chmodStatus = withAllocs(wasm, (alloc) => {
        const { ownerBuf, ctxHandle } = sessionArgs(alloc);
        const r = alloc(JSON.stringify({ mode: 0o600, uri: p.existingUri }));
        return Number(wasm._ofsn_path_permissions_update(ctxHandle, ownerBuf.ptr, 32n, r.ptr, BigInt(r.len)));
      });
      const hardLinkStatus = withAllocs(wasm, (alloc) => {
        const { ownerBuf, ctxHandle } = sessionArgs(alloc);
        const r = alloc(JSON.stringify({ existingUri: p.existingUri, newUri: 'datafile://root/hl.txt' }));
        return Number(wasm._ofsn_hard_link_create(ctxHandle, ownerBuf.ptr, 32n, r.ptr, BigInt(r.len)));
      });
      return { symlinkStatus, chmodStatus, hardLinkStatus };
    }
    case 'testSecurityNegatives': {
      // 1. 伪造不同 subjectId 创建 owner 必须返回 -9
      let forgedOwnerCode = 0;
      try {
        brokerHost.authority.createManagedOwner({
          principal: { ...p.principal, subjectId: 'forged-evil-subject' },
          sessionId: 'forged-session',
        });
      } catch (err) {
        forgedOwnerCode = err?.code ?? -1;
      }
      const replay = createRawAuthority(wasm, opfsRawCfg('browser-opfs-proof-gate', brokerHost.epochId, p.principal));
      const forgedOrigin = createRawAuthority(wasm, opfsRawCfg('browser-opfs-proof-gate', 'epoch-forged-origin-0001', p.principal, p.guestOrigin));
      const mariadb = createRawAuthority(wasm, opfsRawCfg('browser-opfs-proof-gate', 'epoch-mariadb-neg-0001', p.principal, self.location.origin, {
        databaseMappings: [{
          logicalDatabaseId: 'db1', resourceDomain: 'filesystem', rootId: 'root', uri: 'datafile://root/db1.sql',
          schemaVersion: '1', backend: 'mariadb', catalog: { schemaVersion: '1', tables: [] },
          mariadb: { host: '127.0.0.1', port: '3306', database: 'app', user: 'u', password: 'p' },
        }],
      }));
      // 5. 路径逃逸与非法控制符必须被阻断（-2）
      const escapeDotDot = cSyncWrite(wasm, 'datafile://root/../escape.txt', 'bad').status;
      const escapeCtrl = cSyncWrite(wasm, 'datafile://root/bad\\u0001name.txt', 'bad').status;
      const escapeAbs = cSyncWrite(wasm, 'datafile://root//abs.txt', 'bad').status;
      return {
        forgedOwnerCode,
        replayStatus: replay.status,
        forgedOriginStatus: forgedOrigin.status,
        mariadbStatus: mariadb.status,
        escapeDotDot,
        escapeCtrl,
        escapeAbs,
      };
    }
    case 'testQuotaPreservesExisting': {
      const keepUri = 'datafile://root/quota-keep.txt';
      const targetUri = 'datafile://root/quota-overflow.txt';
      if (p.phase === 'setup') {
        const w0 = cSyncWrite(wasm, keepUri, 'must-survive-quota');
        const overLimitStatus = withAllocs(wasm, (alloc) => {
          const { ownerBuf, ctxHandle } = sessionArgs(alloc);
          const req = alloc(JSON.stringify({ uri: targetUri }));
          const one = alloc('x');
          const count = alloc(8);
          return Number(wasm._ofsn_file_sync_write(
            ctxHandle, ownerBuf.ptr, 32n, req.ptr, BigInt(req.len), one.ptr, 64n * 1024n * 1024n + 1n, count.ptr,
          ));
        });
        return { setupStatus: w0.status, overLimitStatus };
      }
      if (p.phase === 'overflowWrite') {
        const bigPayload = 'Q'.repeat(p.bytes ?? 524288);
        const quotaWriteStatus = cSyncWrite(wasm, targetUri, bigPayload).status;
        return { quotaWriteStatus };
      }
      const afterKeep = cSyncRead(wasm, keepUri);
      return { afterKeep };
    }
    case 'stress1000': {
      const iterations = p.iterations ?? 260;
      let ops = 0;
      for (let i = 0; i < iterations; i += 1) {
        const uri = 'datafile://root/stress-' + String(i % 8) + '.bin';
        const payload = 'iter-' + String(i) + '-payload';
        const opened = cSyncOpen(wasm, uri, 'w');
        if (opened.status !== 0) return { ok: false, step: 'open', i, status: opened.status };
        const rec = openedHandles.pop();
        ops += 1;
        const wr = cHandleWrite(wasm, rec, payload, 0);
        if (wr.status !== 0 || wr.written !== payload.length) {
          cHandleClose(wasm, rec);
          return { ok: false, step: 'write', i, status: wr.status };
        }
        ops += 1;
        const rd = cHandleRead(wasm, rec, payload.length, 0);
        if (rd.status !== 0 || rd.text !== payload) {
          cHandleClose(wasm, rec);
          return { ok: false, step: 'read', i, status: rd.status, text: rd.text };
        }
        ops += 1;
        const cl = cHandleClose(wasm, rec);
        if (cl.status !== 0) return { ok: false, step: 'close', i, status: cl.status };
        ops += 1;
        const st = cLstat(wasm, uri);
        if (st.status !== 0 || String(st.stat?.size) !== String(payload.length)) {
          return { ok: false, step: 'lstat', i, status: st.status };
        }
        ops += 1;
      }
      return { ok: true, totalOps: ops };
    }
    case 'revokeAndCheckStale': {
      // 保留一个未关闭的句柄引用与已绑定 context，撤销后验证 stale handle / context / grant 均返回 -9
      const opened = cSyncOpen(wasm, 'datafile://root/stale-target.txt', 'w');
      const staleRec = opened.status === 0 ? openedHandles.pop() : null;
      if (staleRec) cHandleWrite(wasm, staleRec, 'before-revoke', 0);
      const savedRawCtx = rawContextHandle;
      await brokerHost.revoke();
      rawContextHandle = savedRawCtx;
      const staleWrite = cSyncWrite(wasm, 'datafile://root/after-revoke.txt', 'denied').status;
      const staleHandleWrite = staleRec ? cHandleWrite(wasm, staleRec, 'denied', 0).status : -999;
      rawContextHandle = 0;
      const stateAfter = brokerHost.authority.queryPolicy().authorityState;
      let rebindCode = 0;
      try {
        await brokerHost.authority.bindVerifiedContext(
          activeSession.owner, activeSession.grant, activeSession.generation,
        );
      } catch (err) {
        rebindCode = err?.code ?? -1;
      }
      await brokerHost.shutdown();
      return { staleWrite, staleHandleWrite, stateAfter, rebindCode };
    }
    case 'inspectPhysicalOpfs': {
      const rootDir = await navigator.storage.getDirectory();
      const entries = await listPhysicalOpfsTree(rootDir);
      return { origin: self.location.origin, entries };
    }
    case 'testConcurrentDualEpochRevoke': {
      // B-3 回归：同 Worker 双 epoch 并发创建（共存已撤销 database bridge 验证零遮蔽），独立 revoke 实时吊销且互不误伤。
      wasm.ofslDatabaseWorkerLifecycle = { bound: true, suspended: true, revoked: true, subscribe: () => () => {} };
      let host1 = null, host2 = null;
      const prevSession = activeSession, prevCtx = rawContextHandle;
      const mkHost = async (targetId, epochId, sid) => {
        const host = createBrowserOpfsBrokerHost({
          wasm: wasmModule, brokerOrigin: self.location.origin, guestOrigin: p.guestOrigin,
          targetId, roots: [{ rootId: 'root', resourceDomain: 'filesystem', uriRoot: 'datafile://root' }],
          authorityInstanceId: epochId, principalIdentity: p.principal, isolatedBrokerOrigin: true,
        });
        const s = await host.authority.authorizeFilesystemSession({
          compatibilityId: p.compatibilityId, rootId: 'root', uri: 'datafile://root',
          scopeKind: 'subtree', actions: ALL_ACTIONS, principal: p.principal, sessionId: sid,
        });
        const ctx = bindRawContext(wasm, host.authority.authorityToken, s.owner, s.grant, s.generation);
        return { host, s, ctx };
      };
      try {
        const e1 = await mkHost('dual-epoch-check-1', p.epoch1, 'dual-sess-1');
        host1 = e1.host;
        const e2 = await mkHost('dual-epoch-check-2', p.epoch2, 'dual-sess-2');
        host2 = e2.host;
        activeSession = e1.s; rawContextHandle = e1.ctx;
        const h1 = cSyncOpen(wasm, 'datafile://root/dual-1.txt', 'w').status === 0 ? openedHandles.pop() : null;
        const w1Before = h1 ? cHandleWrite(wasm, h1, 'e1-ok', 0).status : -999;
        activeSession = e2.s; rawContextHandle = e2.ctx;
        const h2 = cSyncOpen(wasm, 'datafile://root/dual-2.txt', 'w').status === 0 ? openedHandles.pop() : null;
        const w2Before = h2 ? cHandleWrite(wasm, h2, 'e2-ok', 0).status : -999;
        await host1.revoke();
        activeSession = e1.s; rawContextHandle = e1.ctx;
        const w1AfterRevoke1 = h1 ? cHandleWrite(wasm, h1, 'e1-denied', 0).status : -999;
        activeSession = e2.s; rawContextHandle = e2.ctx;
        const w2AfterRevoke1 = h2 ? cHandleWrite(wasm, h2, 'e2-still-ok', 0).status : -999;
        await host2.revoke();
        const w2AfterRevoke2 = h2 ? cHandleWrite(wasm, h2, 'e2-denied', 0).status : -999;
        return { w1Before, w2Before, w1AfterRevoke1, w2AfterRevoke1, w2AfterRevoke2 };
      } finally {
        activeSession = prevSession; rawContextHandle = prevCtx;
        delete wasm.ofslDatabaseWorkerLifecycle;
        if (host1) { try { await host1.shutdown(); } catch {} }
        if (host2) { try { await host2.shutdown(); } catch {} }
      }
    }
    case 'testVolatileStillWorks': {
      // 核实同一 WASM 中 browser-volatile-fs-v1 仍保持易失语义且与 OPFS 无冲突
      const volAuth = createBrowserFilesystemAuthority(wasmModule, {
        providerId: BROWSER_VOLATILE_FS_PROVIDER_ID,
        targetId: 'volatile-check-host',
        roots: [{ rootId: 'vroot', resourceDomain: 'filesystem', uriRoot: 'datafile://vroot' }],
        initialization: { mode: 'new_volatile_epoch' },
      });
      const volSession = await volAuth.authorizeFilesystemSession({
        compatibilityId: p.compatibilityId,
        rootId: 'vroot',
        uri: 'datafile://vroot',
        scopeKind: 'subtree',
        actions: ALL_ACTIONS,
        principal: p.principal,
        sessionId: 'volatile-session-1',
      });
      const prevSession = activeSession;
      const prevCtx = rawContextHandle;
      activeSession = volSession;
      rawContextHandle = bindRawContext(
        wasm, volAuth.authorityToken, volSession.owner, volSession.grant, volSession.generation,
      );
      let writeRes;
      let readRes;
      try {
        writeRes = cSyncWrite(wasm, 'datafile://vroot/volatile-only.txt', 'memfs-volatile');
        readRes = cSyncRead(wasm, 'datafile://vroot/volatile-only.txt');
      } finally {
        const volCtx = rawContextHandle;
        rawContextHandle = prevCtx;
        activeSession = prevSession;
        try { destroyRawContext(wasm, volSession.owner, volCtx); } catch { /* 忽略 */ }
        await volSession.destroy();
        volAuth.shutdown();
      }
      return { writeRes, readRes };
    }
    default:
      throw Object.assign(new Error('未知 action: ' + req.action), { code: -2 });
  }
}

self.onmessage = async (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'init') {
    try {
      const result = await handleInit(msg);
      self.postMessage({ id: msg.id, ok: true, status: 0, result });
    } catch (err) {
      self.postMessage({
        id: msg.id,
        ok: false,
        status: typeof err?.code === 'number' ? err.code : -1,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }
  if (msg.type === 'negativeProbe') {
    // 直接测同源 Worker 拒绝、无 OPFS 拒绝等边界（不进入正常 brokerHost）
    try {
      const { rawInstance: inst } = await ensureWasmLoaded();
      if (msg.kind === 'sameOriginRejected') {
        let tsRejected = false, missingGuestTsRejected = false;
        try { installBrowserOpfsBrokerLifecycle(inst, { brokerOrigin: self.location.origin, guestOrigin: self.location.origin, isolatedBrokerOrigin: true }); } catch { tsRejected = true; }
        try { installBrowserOpfsBrokerLifecycle(inst, { brokerOrigin: self.location.origin, isolatedBrokerOrigin: true }); } catch { missingGuestTsRejected = true; }
        const fakeBridge = (guestOrigin) => ({
          bound: true, suspended: false, revoked: false, isolatedBrokerOrigin: true,
          brokerOrigin: self.location.origin, guestOrigin, subscribe: () => () => {},
        });
        inst.ofslOpfsBrokerLifecycle = fakeBridge(self.location.origin);
        const raw = createRawAuthority(inst, opfsRawCfg('same-origin-neg', 'epoch-same-origin-0001', msg.principal));
        inst.ofslOpfsBrokerLifecycle = fakeBridge(null);
        const missingGuestRaw = createRawAuthority(inst, opfsRawCfg('missing-guest-neg', 'epoch-missing-guest-0001', msg.principal));
        self.postMessage({ id: msg.id, ok: true, result: { tsRejected, cppStatus: raw.status, missingGuestTsRejected, missingGuestCppStatus: missingGuestRaw.status } });
        return;
      }
      if (msg.kind === 'missingOpfsApi') {
        inst.ofslOpfsBrokerLifecycle = {
          bound: true, suspended: false, revoked: false, isolatedBrokerOrigin: true,
          brokerOrigin: self.location.origin, guestOrigin: msg.guestOrigin, subscribe: () => () => {},
        };
        const origGetDir = navigator.storage.getDirectory;
        Object.defineProperty(navigator.storage, 'getDirectory', { configurable: true, writable: true, value: undefined });
        let status = 0;
        try {
          status = createRawAuthority(inst, opfsRawCfg('missing-opfs-neg', 'epoch-missing-opfs-0001', msg.principal)).status;
        } finally {
          Object.defineProperty(navigator.storage, 'getDirectory', { configurable: true, writable: true, value: origGetDir });
        }
        self.postMessage({ id: msg.id, ok: true, result: { status } });
        return;
      }
      self.postMessage({ id: msg.id, ok: false, error: 'unknown negativeProbe kind' });
    } catch (err) {
      self.postMessage({ id: msg.id, ok: false, error: String(err) });
    }
    return;
  }
  if (!brokerHost) {
    self.postMessage({ id: msg.id ?? '', ok: false, status: -9, error: 'Broker 尚未初始化' });
    return;
  }
  const response = await brokerHost.dispatchRpc(msg, dispatchBusinessAction);
  self.postMessage(response);
};
`;
}

function buildBrokerPageHtml({ runtimeIndexUrl, opfsWasmUrl }) {
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>OFSL OPFS Broker Origin</title></head>
<body>
<script type="module">
import wasmFactory from ${JSON.stringify(opfsWasmUrl)};
import {
  BROWSER_OPFS_EPOCH_MODE,
  BROWSER_OPFS_FS_PROVIDER_ID,
  createBrowserOpfsWorkerBridge,
} from ${JSON.stringify(runtimeIndexUrl)};

const sessions = new Map();
let seq = 0;

window.opfsBrokerApi = {
  originInfo() {
    return {
      origin: window.location.origin,
      crossOriginIsolated: window.crossOriginIsolated === true,
    };
  },

  async testMainThreadFailClosed(principal) {
    // RFC-0049 附录第 7 条：Window 主线程（即便处于 COOP/COEP）调用 browser-opfs-fs-v1 必须返回 -5 且零回退。
    const inst = await wasmFactory();
    const cfgBytes = new TextEncoder().encode(JSON.stringify({
      schemaVersion: '1',
      targetId: 'main-thread-neg',
      limits: {},
      providerId: BROWSER_OPFS_FS_PROVIDER_ID,
      roots: [{ rootId: 'root', resourceDomain: 'filesystem', uriRoot: 'datafile://root' }],
      initialization: {
        mode: BROWSER_OPFS_EPOCH_MODE,
        brokerOrigin: window.location.origin,
        authorityInstanceId: 'epoch-main-thread-0001',
        principalIdentity: principal,
      },
    }));
    const cfgPtr = inst._ofsn_alloc(BigInt(cfgBytes.length));
    const outPtr = inst._ofsn_alloc(32n);
    const lenPtr = inst._ofsn_alloc(8n);
    try {
      inst.HEAPU8.set(cfgBytes, cfgPtr);
      return Number(inst._ofsn_trusted_application_authority_create_v1(
        cfgPtr, BigInt(cfgBytes.length), outPtr, 32n, lenPtr,
      ));
    } finally {
      inst._ofsn_free(cfgPtr);
      inst._ofsn_free(outPtr);
      inst._ofsn_free(lenPtr);
    }
  },

  async runWorkerNegativeProbe(kind, extra) {
    const worker = new Worker('/broker-worker.mjs', { type: 'module' });
    const id = 'neg-' + String(++seq);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { worker.terminate(); reject(new Error('negativeProbe 超时')); }, 15000);
      worker.onmessage = (e) => {
        if (e.data?.id !== id) return;
        clearTimeout(timer);
        worker.terminate();
        resolve(e.data);
      };
      worker.onerror = (e) => {
        clearTimeout(timer);
        worker.terminate();
        reject(new Error(e.message || 'worker error'));
      };
      worker.postMessage({ type: 'negativeProbe', id, kind, ...extra });
    });
  },

  async startWorkerSession(opts) {
    const worker = new Worker('/broker-worker.mjs', { type: 'module' });
    const initId = 'init-' + String(++seq);
    const initRes = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { worker.terminate(); reject(new Error('Worker init 超时')); }, 20000);
      const onMsg = (e) => {
        if (e.data?.id !== initId) return;
        clearTimeout(timer);
        worker.removeEventListener('message', onMsg);
        resolve(e.data);
      };
      worker.addEventListener('message', onMsg);
      worker.addEventListener('error', (e) => {
        clearTimeout(timer);
        worker.terminate();
        reject(new Error(e.message || 'Worker init 异常'));
      }, { once: true });
      worker.postMessage({
        type: 'init',
        id: initId,
        brokerOrigin: window.location.origin,
        guestOrigin: opts.guestOrigin,
        epochId: opts.epochId,
        principal: opts.principal,
        compatibilityId: opts.compatibilityId,
        sessionId: opts.sessionId,
        limits: opts.limits,
      });
    });
    if (!initRes.ok) {
      worker.terminate();
      return { ok: false, status: initRes.status, error: initRes.error };
    }
    const bridge = createBrowserOpfsWorkerBridge({
      worker,
      brokerOrigin: window.location.origin,
      epochId: opts.epochId,
      callerOrigin: opts.guestOrigin,
      requestTimeoutMs: 60000,
    });
    const sessionKey = 'sess-' + String(++seq);
    sessions.set(sessionKey, { worker, bridge, epochId: opts.epochId });
    return { ok: true, sessionKey, init: initRes.result };
  },

  async callSession(sessionKey, action, payload) {
    const item = sessions.get(sessionKey);
    if (!item) throw new Error('未知 sessionKey');
    // 记录 Window 事件循环帧计数，实证主线程全程异步非阻塞
    let rafTicks = 0;
    let running = true;
    const tick = () => {
      rafTicks += 1;
      if (running) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    try {
      const result = await item.bridge.invoke(action, payload);
      running = false;
      return { ok: true, result, rafTicks };
    } catch (err) {
      running = false;
      return { ok: false, code: err?.code, error: err?.message ?? String(err), rafTicks };
    }
  },

  async sendRawRpc(sessionKey, rawRequest) {
    const item = sessions.get(sessionKey);
    if (!item) throw new Error('未知 sessionKey');
    return new Promise((resolve) => {
      const onMsg = (e) => {
        if (e.data?.id !== rawRequest.id) return;
        item.worker.removeEventListener('message', onMsg);
        resolve(e.data);
      };
      item.worker.addEventListener('message', onMsg);
      item.worker.postMessage(rawRequest);
    });
  },

  async closeWorkerSession(sessionKey) {
    const item = sessions.get(sessionKey);
    if (!item) return;
    sessions.delete(sessionKey);
    try { await item.bridge.revokeEpoch(); } catch { /* 已撤销则忽略 */ }
    item.bridge.dispose({ terminateWorker: true });
  },

  async terminateWorkerAbruptly(sessionKey) {
    const item = sessions.get(sessionKey);
    if (!item) return;
    sessions.delete(sessionKey);
    item.bridge.dispose({ terminateWorker: true });
  },
};
</script>
</body>
</html>`;
}

function serveStaticUnderRoot(reqUrl, urlPrefix, rootDir, extraHeaders, res) {
  if (!reqUrl.startsWith(urlPrefix)) return false;
  const rel = reqUrl.slice(urlPrefix.length);
  if (!rel || rel.includes('..') || rel.includes('\\')) {
    res.writeHead(403).end();
    return true;
  }
  const file = resolve(rootDir, ...rel.split('/'));
  if (!existsSync(file)) {
    res.writeHead(404).end('not found');
    return true;
  }
  const contentType = MIME_TYPES[extname(file)] ?? 'application/octet-stream';
  res.writeHead(200, { ...extraHeaders, 'Content-Type': contentType });
  res.end(readFileSync(file));
  return true;
}

/**
 * 启动双 origin 本地测试服务：
 * - 若传入 openfsnModulesRoot（正式打包的 openfsn_modules/openfsn 目录），按真实交付布局同时提供
 *   @openfsn/ofsl-filesystem（含默认非 pthread 与独立 OPFS 双产物）与 @openfsn/ofsl-runtime，
 *   验证 Broker Worker 零配置自动解析包内 ofsl_filesystem_opfs.wasm.js 与普通 Guest 非隔离页加载默认产物；
 * - 否则按 wasmDir + runtimeDistDir 兼容独立构建目录验收。
 */
export async function startDualOriginOpfsServers({
  wasmDir,
  runtimeDistDir,
  openfsnModulesRoot = null,
}) {
  const brokerHeaders = {
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Cache-Control': 'no-store',
  };
  const usePackedLayout = Boolean(openfsnModulesRoot);
  const runtimeIndexUrl = usePackedLayout
    ? '/openfsn_modules/openfsn/ofsl-runtime/js/index.js'
    : '/runtime/index.js';
  const opfsWasmUrl = usePackedLayout
    ? '/openfsn_modules/openfsn/ofsl-filesystem/wasm/ofsl_filesystem_opfs.wasm.js'
    : '/wasm/ofsl_filesystem_opfs.js';
  const brokerWorkerJs = buildBrokerWorkerScript({
    runtimeIndexUrl,
    explicitOpfsWasmUrl: usePackedLayout ? null : opfsWasmUrl,
  });
  const brokerHtml = buildBrokerPageHtml({ runtimeIndexUrl, opfsWasmUrl });
  const guestHtml = buildGuestPageHtml({ hasDefaultNonPthreadWasm: usePackedLayout });

  const brokerServer = createServer((req, res) => {
    const rawUrl = (req.url ?? '/').split('?')[0];
    if (rawUrl === '/' || rawUrl === '/broker.html') {
      res.writeHead(200, { ...brokerHeaders, 'Content-Type': MIME_TYPES['.html'] });
      res.end(brokerHtml);
      return;
    }
    if (rawUrl === '/broker-worker.mjs') {
      res.writeHead(200, { ...brokerHeaders, 'Content-Type': MIME_TYPES['.mjs'] });
      res.end(brokerWorkerJs);
      return;
    }
    if (usePackedLayout && serveStaticUnderRoot(rawUrl, '/openfsn_modules/openfsn/', openfsnModulesRoot, brokerHeaders, res)) {
      return;
    }
    if (rawUrl === '/wasm/ofsl_filesystem_opfs.js' || rawUrl === '/wasm/ofsl_filesystem_opfs.wasm') {
      const file = resolve(wasmDir, rawUrl.slice('/wasm/'.length));
      if (!existsSync(file)) { res.writeHead(404).end('not found'); return; }
      res.writeHead(200, { ...brokerHeaders, 'Content-Type': MIME_TYPES[extname(file)] });
      res.end(readFileSync(file));
      return;
    }
    if (runtimeDistDir && serveStaticUnderRoot(rawUrl, '/runtime/', runtimeDistDir, brokerHeaders, res)) {
      return;
    }
    res.writeHead(404).end('not found');
  });

  const guestHeaders = { 'Cache-Control': 'no-store' };
  const guestServer = createServer((req, res) => {
    const rawUrl = (req.url ?? '/').split('?')[0];
    if (rawUrl === '/' || rawUrl === '/guest.html') {
      res.writeHead(200, { ...guestHeaders, 'Content-Type': MIME_TYPES['.html'] });
      res.end(guestHtml);
      return;
    }
    if (usePackedLayout && serveStaticUnderRoot(rawUrl, '/openfsn_modules/openfsn/', openfsnModulesRoot, guestHeaders, res)) {
      return;
    }
    res.writeHead(404).end('not found');
  });

  await Promise.all([
    new Promise((r) => brokerServer.listen(0, '127.0.0.1', r)),
    new Promise((r) => guestServer.listen(0, '127.0.0.1', r)),
  ]);
  const brokerPort = brokerServer.address().port;
  const guestPort = guestServer.address().port;
  return {
    brokerOrigin: `http://127.0.0.1:${brokerPort}`,
    guestOrigin: `http://127.0.0.1:${guestPort}`,
    async close() {
      await Promise.all([
        new Promise((r) => brokerServer.close(() => r())),
        new Promise((r) => guestServer.close(() => r())),
      ]);
    },
  };
}
