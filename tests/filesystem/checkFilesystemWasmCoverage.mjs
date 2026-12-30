import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { runModuleMatrix } from '../framework/matrix-runner.mjs';
import { resolveFilesystemPermissionPayload } from '../framework/filesystem-permission-context.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const buildArgs = process.argv.includes('--build') ? ['--build'] : [];
await runModuleMatrix(resolve(repoRoot, 'tests/modules/filesystem'), { argv: ['--adapter=wasm', ...buildArgs] });

test('canonical Filesystem 值类通过原 SDK 文件方法与 canonical codec 往返', async () => {
  const coverageRoot = process.env.OFSL_COVERAGE_TEMP_ROOT;
  assert.ok(coverageRoot, '本入口必须由覆盖率 owner 提供工作根');
  const roots = readdirSync(coverageRoot).filter((name) => name.startsWith('ofsl-matrix-filesystem-'));
  assert.equal(roots.length, 1, '复用原矩阵唯一 current-sdk，不重新物化第二套交付');
  const sdkRoot = resolve(coverageRoot, roots[0], 'current-sdk');
  const pkg = JSON.parse(readFileSync(resolve(sdkRoot, 'package.json'), 'utf8'));
  assert.equal(pkg.exports['.'].default, './Filesystem.js');
  const sdk = await import(pathToFileURL(resolve(sdkRoot, 'Filesystem.js')).href);
  const runtime = await import(pathToFileURL(resolve(sdkRoot, 'node_modules/@openfsn/ofsl-runtime/dist/index.js')).href);
  const types = {
    ...JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/idl/filesystem_io/filesystem_io.json'), 'utf8')).types,
    ...JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/idl/filesystem_meta/filesystem_meta.json'), 'utf8')).types,
  };
  const wasm = await runtime.loadOfslWasm('filesystem', { moduleUrl: pathToFileURL(resolve(sdkRoot, 'filesystem.wasm.js')) });
  const auth = await wasm.createContext(resolveFilesystemPermissionPayload({
    permissions: ['filesystem.grant_valid', 'filesystem.read', 'filesystem.write', 'filesystem.stat', 'filesystem.list', 'filesystem.copy', 'filesystem.delete', 'filesystem.move', 'filesystem.cross_scheme_move', 'filesystem.close', 'filesystem.scheme.datafile'],
    grants: [{ scheme: 'datafile', root: 'datafile://app/private', mode: 'read-write' }],
  }));
  const sourceUri = 'datafile://app/private/coverage-values.txt';
  const copyUri = 'datafile://app/private/coverage-copy.txt';
  const movedUri = 'datafile://app/private/coverage-moved.txt';
  const content = new TextEncoder().encode('openfsn');
  function roundTrip(type, value) {
    const canonical = runtime.encodeOfslCanonicalJson({ type }, value, { types, profile: 'v2' });
    const decoded = runtime.decodeOfslCanonicalJson({ type }, canonical, { types, profile: 'v2' });
    assert.equal(runtime.encodeOfslCanonicalJson({ type }, decoded, { types, profile: 'v2' }), canonical);
    return decoded;
  }
  let handle = null;
  try {
    const write = new sdk.WriteRequest({ uri: sourceUri, content });
    assert.deepEqual(roundTrip('WriteFileRequest', write).content, content);
    await sdk.File.writeAll(auth, write);
    const readOptions = new sdk.ReadOptions({ encoding: 'utf8' });
    assert.equal(roundTrip('ReadFileOptions', readOptions).encoding, 'utf8');
    const read = new sdk.ReadRequest({ uri: sourceUri, options: readOptions });
    assert.deepEqual(await sdk.File.readAll(auth, read), content);
    const path = new sdk.PathRequest({ uri: sourceUri });
    assert.equal(await sdk.Metadata.exists(auth, path), true);
    const stat = new sdk.FileStat(await sdk.Metadata.stat(auth, path));
    assert.equal(roundTrip('FileStat', stat).size, 7n);
    const entries = await sdk.Directory.list(auth, new sdk.PathRequest({ uri: 'datafile://app/private' }));
    const entry = entries.find((value) => value.uri === sourceUri);
    assert.equal(roundTrip('DirectoryEntry', new sdk.Entry(entry)).name, 'coverage-values.txt');
    const copy = new sdk.CopyRequest({ sourceUri, targetUri: copyUri, overwrite: false });
    assert.equal(roundTrip('CopyRequest', copy).overwrite, false);
    await sdk.Path.copy(auth, copy);
    const moveOptions = new sdk.MoveOptions({ allowNonAtomic: false });
    assert.equal(roundTrip('MoveOptions', moveOptions).allowNonAtomic, false);
    await sdk.Path.move(auth, new sdk.MoveRequest({ sourceUri: copyUri, targetUri: movedUri, options: moveOptions }));
    assert.equal(await sdk.Metadata.exists(auth, new sdk.PathRequest({ uri: copyUri })), false);
    assert.deepEqual(await sdk.File.readAll(auth, new sdk.ReadRequest({ uri: movedUri, options: new sdk.ReadOptions({ encoding: 'utf8' }) })), content);
    handle = await sdk.File.open(auth, new sdk.OpenRequest({ uri: movedUri }));
    await assert.rejects(sdk.File.read(auth, handle, 7), RangeError);
    await assert.rejects(sdk.File.read(auth, handle, 9223372036854775808n), RangeError);
    await assert.rejects(sdk.File.read(auth, handle, -9223372036854775809n), RangeError);
    assert.deepEqual(await sdk.File.read(auth, handle, 7n), content);
    const closedHandle = handle;
    await sdk.File.close(handle);
    handle = null;
    await assert.rejects(sdk.File.read(auth, closedHandle, 1n), (error) => error.code === -4 && error.name === 'OFSN_ERR_NOT_INITIALIZED');
  } finally {
    try {
      if (handle !== null) await sdk.File.close(handle);
    } finally {
      await auth.destroy();
    }
  }
});
