// 独立安装 smoke 只调用生成的公开 owner，OFSTD 通过 Runtime 加载对应 WASM。
import assert from 'node:assert/strict';

export function buildIndependentInstallSmoke(name) {
  if (name === 'crypto') return `
import assert from 'node:assert/strict';
import { loadOfslWasm } from '@openfsn/ofsl-runtime';
import { SHA256 } from '@openfsn/ofsl-crypto';
const observations = {};
const moduleUrl = new URL('crypto.wasm.js', import.meta.resolve('@openfsn/ofsl-crypto'));
const wasm = await loadOfslWasm('crypto', { moduleUrl });
const context = await wasm.createContext(['crypto.sha256']);
assert.equal(context.wasm, wasm, '权限上下文必须属于同一 WASM 实例');
try {
  observations.emptySha256 = toHex(await SHA256.digest(context, new Uint8Array()));
  observations.abcSha256 = toHex(await SHA256.digest(context, new TextEncoder().encode('abc')));
  assert.equal(observations.emptySha256, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(observations.abcSha256, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
} finally {
  await context.destroy();
  wasm.mem.releaseAll();
}
console.log('INDEPENDENT_INSTALL_OBSERVATION ' + JSON.stringify({ profile: 'crypto', values: observations }));
console.log('CRYPTO_ACTIVE_INSTALL_SMOKE passed');
function toHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
`;
  if (name === 'ofstd') return `
import assert from 'node:assert/strict';
import { configureOfslRuntime } from '@openfsn/ofsl-runtime';
import { SecureRandom } from '@openfsn/ofstd';
import createFoundationModule from '@openfsn/ofstd/wasm';
configureOfslRuntime({
  moduleUrls: { foundation: import.meta.resolve('@openfsn/ofstd/wasm') },
  moduleFactories: { foundation: createFoundationModule },
});
const output = new Uint8Array(16);
await SecureRandom.fill(output);
assert.equal(output.length, 16);
assert(output.some((byte) => byte !== 0));
console.log('INDEPENDENT_INSTALL_OBSERVATION ' + JSON.stringify({ profile: 'ofstd', values: { randomBytes: Array.from(output) } }));
console.log('OFSTD_ACTIVE_INSTALL_SMOKE passed');
`;
  if (name === 'filesystem') return `
import assert from 'node:assert/strict';
import { loadOfslWasm, OFSLError } from '@openfsn/ofsl-runtime';
import { Directory, File, Metadata, Path } from '@openfsn/ofsl-filesystem';
import { resolveWasmAsset } from '@openfsn/ofsl-filesystem/assets';
const observations = {};
const observe = (key, value) => {
  observations[key] = value instanceof Uint8Array ? Array.from(value) : typeof value === 'bigint' ? String(value) : value;
  return value;
};
const rejected = (key, predicate) => error => {
  observations[key] = { code: error.code, name: error.name };
  return predicate(error);
};
const asset = resolveWasmAsset('filesystem');
assert.equal(asset.assetIdentity?.unit, 'filesystem');
const wasm = await loadOfslWasm('filesystem', { defaultModuleUrl: asset.moduleUrl });
const root = 'datafile://app/private';
const uri = root + '/installed.txt';
const contexts = [];
const primaryErrors = [];
let auth;
let handle;
try {
  auth = await wasm.createContext([
    'filesystem.grant_valid', 'filesystem.read', 'filesystem.write', 'filesystem.close',
    'filesystem.stat', 'filesystem.list', 'filesystem.delete', 'filesystem.scheme.datafile',
    'filesystem.grant.datafile.read:' + root, 'filesystem.grant.datafile.write:' + root,
  ]);
  contexts.push(auth);
  const denied = await wasm.createContext([]);
  contexts.push(denied);
  const noGrant = await wasm.createContext([
    'filesystem.grant_valid', 'filesystem.read', 'filesystem.scheme.datafile',
  ]);
  contexts.push(noGrant);
  assert.equal(auth.wasm, wasm, '权限上下文必须属于同一 WASM 实例');
  const bytes = new TextEncoder().encode('独立包语义');
  assert.equal(observe('initialExists', await Metadata.exists(auth, { uri })), false);
  assert.deepEqual(observe('writeResult', await File.writeAll(auth, { uri, content: bytes })), new Uint8Array());
  assert.deepEqual(observe('readBytes', await File.readAll(auth, { uri, options: { encoding: 'utf8' } })), bytes);
  assert.deepEqual(observe('entries', await Directory.list(auth, { uri: root })), [{ uri, name: 'installed.txt', kind: 'file' }]);
  assert.equal(observe('size', (await Metadata.stat(auth, { uri })).size), BigInt(bytes.length));
  const permissionDenied = error => error instanceof OFSLError && error.module === 'filesystem' &&
    error.code === -9 && error.name === 'OFSN_ERR_PERMISSION_DENIED';
  await assert.rejects(File.writeAll(denied, { uri, content: new Uint8Array([0]) }), rejected('deniedWrite', permissionDenied));
  await assert.rejects(File.readAll(noGrant, { uri, options: { encoding: 'utf8' } }), rejected('deniedRead', permissionDenied));
  assert.deepEqual(observe('preservedBytes', await File.readAll(auth, { uri, options: { encoding: 'utf8' } })), bytes);
  handle = await File.open(auth, { uri });
  assert.deepEqual(observe('handleBytes', await File.read(auth, handle, 3n)), bytes.slice(0, 3));
  const closedHandle = handle;
  await File.close(auth, handle);
  handle = undefined;
  const closed = error => error instanceof OFSLError && error.module === 'filesystem' && error.code === -4;
  await assert.rejects(File.read(auth, closedHandle, 1n), rejected('closedRead', closed));
  await assert.rejects(File.close(auth, closedHandle), rejected('closedClose', closed));
  await Path.remove(auth, { uri });
  assert.equal(observe('removedExists', await Metadata.exists(auth, { uri })), false);
} catch (error) {
  primaryErrors.push(error);
  throw error;
} finally {
  await cleanup([
    ...(handle ? [() => File.close(auth, handle)] : []),
    ...contexts.reverse().map(context => () => context.destroy()),
    () => wasm.mem.releaseAll(),
  ], primaryErrors);
}
console.log('INDEPENDENT_INSTALL_OBSERVATION ' + JSON.stringify({ profile: 'filesystem', values: observations }));
console.log('FILESYSTEM_ACTIVE_INSTALL_SMOKE passed');
${cleanupSource}`;
  if (name === 'logger') return `
import assert from 'node:assert/strict';
import { loadOfslWasm, OFSLError } from '@openfsn/ofsl-runtime';
import { LoggerSession } from '@openfsn/ofsl-logger';
const observations = { levels: [] };
const rejected = (key, predicate) => error => {
  observations[key] = { code: error.code ?? null, name: error.name };
  return predicate(error);
};
const moduleUrl = new URL('logger.wasm.js', import.meta.resolve('@openfsn/ofsl-logger'));
const wasm = await loadOfslWasm('logger', { moduleUrl });
const contexts = [];
const primaryErrors = [];
let session;
try {
  const auth = await wasm.createContext(['logger.write']);
  contexts.push(auth);
  const denied = await wasm.createContext([]);
  contexts.push(denied);
  assert.equal(auth.wasm, wasm, '权限上下文必须属于同一 WASM 实例');
  session = await LoggerSession.create({ serviceName: 'installed-smoke', minLevel: 3, capacity: 32 });
  for (const level of [0, 1, 2, 3]) {
    const result = await session.emit(auth, {
      level, message: '普通独立安装日志', spanId: null, context: { trace: 'installed' },
    });
    assert.equal(result, undefined);
    observations.levels.push({ level, returnsUndefined: result === undefined });
  }
  const nullResult = await session.emit(auth, { level: 2, message: '无上下文', spanId: null, context: null });
  assert.equal(nullResult, undefined);
  observations.nullContextReturnsUndefined = nullResult === undefined;
  await assert.rejects(session.emit(denied, { level: 2, message: '拒绝日志', spanId: null, context: null }),
    rejected('deniedWrite', error => error instanceof OFSLError && error.module === 'logger' && error.code === -9 &&
      error.name === 'OFSN_ERR_PERMISSION_DENIED'));
  await assert.rejects(session.emit(auth, { level: 4, message: '非法级别', spanId: null, context: null }),
    rejected('sdkInvalid', error => error instanceof RangeError));
  const invalid = new TextEncoder().encode('{"capacity":32,"minLevel":4,"serviceName":"installed-smoke"}');
  await assert.rejects(wasm.callNoHandle('ofsn_logger_session_create', [invalid], { kind: 'resource' }),
    rejected('coreInvalid', error => error instanceof OFSLError && error.module === 'logger' && error.code === -2 &&
      error.name === 'OFSN_ERR_INVALID_ARG'));
} catch (error) {
  primaryErrors.push(error);
  throw error;
} finally {
  await cleanup([
    ...(session ? [() => session.dispose()] : []),
    ...contexts.reverse().map(context => () => context.destroy()),
    () => wasm.mem.releaseAll(),
  ], primaryErrors);
}
console.log('INDEPENDENT_INSTALL_OBSERVATION ' + JSON.stringify({ profile: 'logger', values: observations }));
console.log('LOGGER_ACTIVE_INSTALL_SMOKE passed');
${cleanupSource}`;
  if (name === 'database') return `
import assert from 'node:assert/strict';
import * as db from '@openfsn/ofsl-database';
import { resolveWasmAsset } from '@openfsn/ofsl-database/assets';
import { loadOfslWasm } from '@openfsn/ofsl-runtime';
const expectedExports = [
  'CommitState', 'Database', 'DatabaseValue', 'EntityId', 'EntityMutationResult',
  'EntityRow', 'OpenOptions', 'OperationOutcome', 'Repository', 'Session', 'ValueTag',
];
const exportsPresent = expectedExports.every((key) => key in db);
assert.equal(exportsPresent, true, '独立安装的 @openfsn/ofsl-database 必须导出完整 11 项公开实体 API');
assert.equal(typeof db.Database.open, 'function');
const asset = resolveWasmAsset('database');
assert.equal(asset.assetIdentity?.unit, 'database');
assert.equal(asset.assetIdentity?.packageName, '@openfsn/ofsl-database');
assert.match(asset.assetIdentity?.wasmSha256 ?? '', /^[a-f0-9]{64}$/u);
let rejectedCode = null;
let rejectedCause = null;
await assert.rejects(
  loadOfslWasm('database', asset),
  (error) => {
    rejectedCode = error?.code ?? null;
    rejectedCause = error?.cause?.message ?? null;
    return error?.code === 'OFSL_WASM_FACTORY_FAILED' && /OPFS VFS 未就绪/u.test(rejectedCause ?? '');
  },
);
console.log('INDEPENDENT_INSTALL_OBSERVATION ' + JSON.stringify({
  profile: 'database',
  values: { exportsPresent, assetUnit: asset.assetIdentity.unit, rejectedCode, opfsUnavailable: true },
}));
console.log('DATABASE_ACTIVE_INSTALL_SMOKE passed');
`;
  throw new Error(`不支持的独立安装 smoke profile：${name}`);
}

const cleanupSource = `
async function cleanup(actions, primaryErrors) {
  const failures = [...primaryErrors];
  for (const action of actions) {
    try { await action(); } catch (error) { failures.push(error); }
  }
  if (failures.length > primaryErrors.length) {
    throw new AggregateError(failures, '独立安装 smoke 资源清理失败',
      primaryErrors.length ? { cause: primaryErrors[0] } : undefined);
  }
}
`;

export function assertIndependentInstallSmokeOutput(name, result) {
  const fail = (message) => { throw new Error(`${name} 独立安装 smoke 观察报告无效：${message}`); };
  if (!['crypto', 'database', 'filesystem', 'logger', 'ofstd'].includes(name)) fail('未知 profile');
  if (Object.hasOwn(result, 'status') && result.status !== 0) fail('子进程失败');
  const lines = String(result.stdout ?? '').split(/\r?\n/);
  const allowedStderr = name === 'database'
    ? /^(?:Ignoring inability to install OPFS sqlite3_vfs: The OPFS sqlite3_vfs cannot run in the main thread because it requires Atomics\.wait\(\)\.\r?\n)?$/u
    : /^$/u;
  if (!allowedStderr.test(String(result.stderr ?? '')) || lines.length !== 3 || lines[2] !== '' ||
      lines[1] !== `${name.toUpperCase()}_ACTIVE_INSTALL_SMOKE passed` ||
      !lines[0].startsWith('INDEPENDENT_INSTALL_OBSERVATION ')) fail('默认输出不静默或报告/成功标记缺失');
  let observation;
  try { observation = JSON.parse(lines[0].slice('INDEPENDENT_INSTALL_OBSERVATION '.length)); }
  catch { fail('JSON 无法解析'); }
  try {
    assert.deepEqual(Object.keys(observation).sort(), ['profile', 'values']);
    assert.equal(observation.profile, name);
    const values = observation.values;
    if (name === 'crypto') assert.deepEqual(values, {
      emptySha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      abcSha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    });
    if (name === 'ofstd') {
      assert.deepEqual(Object.keys(values), ['randomBytes']);
      assert.equal(values.randomBytes.length, 16);
      assert(values.randomBytes.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255));
      assert(values.randomBytes.some(byte => byte !== 0));
    }
    if (name === 'filesystem') {
      const bytes = Array.from(new TextEncoder().encode('独立包语义'));
      const denied = { code: -9, name: 'OFSN_ERR_PERMISSION_DENIED' };
      const closed = { code: -4, name: 'OFSN_ERR_NOT_INITIALIZED' };
      assert.deepEqual(values, {
        initialExists: false, writeResult: [], readBytes: bytes,
        entries: [{ uri: 'datafile://app/private/installed.txt', name: 'installed.txt', kind: 'file' }],
        size: String(bytes.length), deniedWrite: denied, deniedRead: denied, preservedBytes: bytes,
        handleBytes: bytes.slice(0, 3), closedRead: closed, closedClose: closed, removedExists: false,
      });
    }
    if (name === 'logger') assert.deepEqual(values, {
      levels: [0, 1, 2, 3].map(level => ({ level, returnsUndefined: true })),
      nullContextReturnsUndefined: true,
      deniedWrite: { code: -9, name: 'OFSN_ERR_PERMISSION_DENIED' },
      sdkInvalid: { code: null, name: 'RangeError' },
      coreInvalid: { code: -2, name: 'OFSN_ERR_INVALID_ARG' },
    });
    if (name === 'database') assert.deepEqual(values, {
      exportsPresent: true,
      assetUnit: 'database',
      rejectedCode: 'OFSL_WASM_FACTORY_FAILED',
      opfsUnavailable: true,
    });
  } catch (error) { fail(error.message); }
  return observation;
}
