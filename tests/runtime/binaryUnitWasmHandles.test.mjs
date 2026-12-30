// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1-binary-unit-model
// 真实 2.20.0 Web SDK 与 WASM 产物同/跨 binaryUnit 句柄共享正向用例及跨 binaryUnit 隔离拒绝负向用例。

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  OFSLError,
  OfslWasmModule,
  loadOfslWasm,
} from '@openfsn/ofsl-runtime';
import { resolveFilesystemPermissionPayload } from '../framework/filesystem-permission-context.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const version = JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8')).version;
const devSlotRoot = resolve(
  process.env.OFSL_WEB_BINARY_UNIT_SLOT_ROOT
    ?? resolve(repoRoot, 'dist/web', `dev-${version}`),
);
const modulesRoot = resolve(devSlotRoot, 'openfsn_modules/openfsn');

const cryptoPkgRoot = resolve(modulesRoot, 'ofsl-crypto');
const cryptoGmPkgRoot = resolve(modulesRoot, 'ofsl-crypto-gm');
const fsPkgRoot = resolve(modulesRoot, 'ofsl-filesystem');
const fsAclPkgRoot = resolve(modulesRoot, 'ofsl-filesystem-acl');

const hasDeliveredWebAssets = [
  resolve(cryptoPkgRoot, 'wasm/ofsl_crypto.wasm'),
  resolve(cryptoPkgRoot, 'js/Assets.js'),
  resolve(cryptoPkgRoot, 'js/CryptoPrimitives.js'),
  resolve(cryptoPkgRoot, 'js/units/crypto_stream/CryptoStream.js'),
  resolve(cryptoGmPkgRoot, 'wasm/ofsl_crypto_gm.wasm'),
  resolve(fsPkgRoot, 'wasm/ofsl_filesystem.wasm'),
  resolve(fsPkgRoot, 'js/Assets.js'),
  resolve(fsPkgRoot, 'js/FilesystemIo.js'),
  resolve(fsPkgRoot, 'js/units/filesystem_meta/FilesystemMeta.js'),
  resolve(fsAclPkgRoot, 'wasm/ofsl_filesystem_acl.wasm'),
].every((filePath) => existsSync(filePath));

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const toHex = (bytes) => Buffer.from(bytes).toString('hex');

test('严格模式 Assets.js 与 assetIdentity.binaryUnit 驱动同 binaryUnit 多单元共享唯一真实 WASM 实例', {
  skip: !hasDeliveredWebAssets && `未发现已构建 Web 交付槽：${devSlotRoot}`,
}, async () => {
  const cryptoAssets = await import(pathToFileURL(resolve(cryptoPkgRoot, 'js/Assets.js')).href);
  const fsAssets = await import(pathToFileURL(resolve(fsPkgRoot, 'js/Assets.js')).href);

  const primLoc = cryptoAssets.resolveWasmAsset('crypto_primitives');
  const streamLoc = cryptoAssets.resolveWasmAsset('crypto_stream');
  assert.equal(primLoc.assetIdentity.binaryUnit, 'ofsl_crypto');
  assert.equal(streamLoc.assetIdentity.binaryUnit, 'ofsl_crypto');

  const [primWasm, streamWasm] = await Promise.all([
    loadOfslWasm('crypto_primitives', {
      moduleUrl: primLoc.moduleUrl,
      assetIdentity: primLoc.assetIdentity,
    }),
    loadOfslWasm('crypto_stream', {
      moduleUrl: streamLoc.moduleUrl,
      assetIdentity: streamLoc.assetIdentity,
    }),
  ]);
  assert.equal(primWasm, streamWasm, 'strict 模式下同 binaryUnit(ofsl_crypto) 必须共享唯一实例');
  assert.equal(primWasm.binaryUnit, 'ofsl_crypto');

  const ioLoc = fsAssets.resolveWasmAsset('filesystem_io');
  const metaLoc = fsAssets.resolveWasmAsset('filesystem_meta');
  assert.equal(ioLoc.assetIdentity.binaryUnit, 'ofsl_filesystem');
  assert.equal(metaLoc.assetIdentity.binaryUnit, 'ofsl_filesystem');

  const [ioWasm, metaWasm] = await Promise.all([
    loadOfslWasm('filesystem_io', {
      moduleUrl: ioLoc.moduleUrl,
      assetIdentity: ioLoc.assetIdentity,
    }),
    loadOfslWasm('filesystem_meta', {
      moduleUrl: metaLoc.moduleUrl,
      assetIdentity: metaLoc.assetIdentity,
    }),
  ]);
  assert.equal(ioWasm, metaWasm, 'strict 模式下同 binaryUnit(ofsl_filesystem) 必须共享唯一实例');
  assert.equal(ioWasm.binaryUnit, 'ofsl_filesystem');

  await primWasm.teardown();
  await ioWasm.teardown();
});

test('正向：真实生成 SDK 在同 binaryUnit(ofsl_crypto 与 ofsl_filesystem) 下共享单实例、授权上下文与句柄', {
  skip: !hasDeliveredWebAssets && `未发现已构建 Web 交付槽：${devSlotRoot}`,
}, async () => {
  const { SHA256 } = await import(pathToFileURL(resolve(cryptoPkgRoot, 'js/CryptoPrimitives.js')).href);
  const { HashStream } = await import(pathToFileURL(resolve(cryptoPkgRoot, 'js/units/crypto_stream/CryptoStream.js')).href);
  const cryptoUrl = pathToFileURL(resolve(cryptoPkgRoot, 'wasm/ofsl_crypto.wasm.js'));

  const cryptoWasm = await loadOfslWasm('crypto_primitives', {
    binaryUnit: 'ofsl_crypto',
    moduleUrl: cryptoUrl,
  });
  const cryptoCtx = await cryptoWasm.createContext(['crypto_primitives.sha256', 'crypto_stream.stream']);
  const expectedSha256 = createHash('sha256').update('abc').digest('hex');

  try {
    // 经公开生成的 HashStream 与 SHA256 在不手工配置映射的情况下共享同一 ofsl_crypto 实例与 Context。
    const stream = await HashStream.create(cryptoCtx, 'SHA-256', 0);
    await stream.update(cryptoCtx, encoder.encode('abc'));
    const streamDigest = await stream.digest(cryptoCtx);
    const oneShotDigest = await SHA256.digest(cryptoCtx, encoder.encode('abc'));
    assert.equal(toHex(streamDigest), expectedSha256);
    assert.equal(toHex(oneShotDigest), expectedSha256);

    await stream.dispose();
    await assert.rejects(
      () => stream.update(cryptoCtx, encoder.encode('x')),
      (error) => error instanceof OFSLError && error.code === -4,
      '销毁后的 HashStream 句柄再次操作必须返回 -4',
    );
  } finally {
    await cryptoCtx.destroy();
    await cryptoWasm.teardown();
  }

  const { File, WriteRequest, OpenRequest, PathRequest } = await import(
    pathToFileURL(resolve(fsPkgRoot, 'js/FilesystemIo.js')).href
  );
  const { Metadata } = await import(
    pathToFileURL(resolve(fsPkgRoot, 'js/units/filesystem_meta/FilesystemMeta.js')).href
  );
  const fsUrl = pathToFileURL(resolve(fsPkgRoot, 'wasm/ofsl_filesystem.wasm.js'));
  const fsWasm = await loadOfslWasm('filesystem_io', {
    binaryUnit: 'ofsl_filesystem',
    moduleUrl: fsUrl,
  });
  const authPayload = resolveFilesystemPermissionPayload({
    permissions: [
      'filesystem.grant_valid',
      'filesystem.read',
      'filesystem.write',
      'filesystem.stat',
      'filesystem.close',
      'filesystem.scheme.datafile',
    ],
    grants: [{ scheme: 'datafile', root: 'datafile://app/private', mode: 'read-write' }],
  });
  const fsCtx = await fsWasm.createContext(authPayload);
  const uri = 'datafile://app/private/binary-unit-sdk-shared.txt';
  const payloadText = 'ofsl-v220-shared-binary-unit-sdk-handle';
  const payloadBytes = encoder.encode(payloadText);

  let fileHandle = null;
  try {
    await File.writeAll(fsCtx, new WriteRequest({ uri, content: payloadBytes }));
    // filesystem_meta.Metadata 与 filesystem_io.File 通过生成代码内置 binaryUnit 共享同一线性内存与授权 Context。
    const exists = await Metadata.exists(fsCtx, new PathRequest({ uri }));
    assert.equal(exists, true, 'Metadata.exists 必须看见同 binaryUnit File.writeAll 写入的文件');
    const stat = await Metadata.stat(fsCtx, new PathRequest({ uri }));
    assert.equal(stat.size, BigInt(payloadBytes.length));

    fileHandle = await File.open(fsCtx, new OpenRequest({ uri }));
    const readBytes = await File.read(fsCtx, fileHandle, BigInt(payloadBytes.length));
    assert.equal(decoder.decode(readBytes), payloadText);

    const closed = fileHandle;
    await File.close(closed);
    fileHandle = null;
    await assert.rejects(
      () => File.read(fsCtx, closed, 1n),
      (error) => error instanceof OFSLError && error.code === -4,
      '关闭后的 FileHandle 复用必须返回 -4',
    );
  } finally {
    if (fileHandle !== null) await File.close(fileHandle);
    await fsCtx.destroy();
    await fsWasm.teardown();
  }
});

test('负向：跨 binaryUnit 复用真实实例、传活跃句柄与跨实例 Context 均严格拒绝且不损坏原句柄', {
  skip: !hasDeliveredWebAssets && `未发现已构建 Web 交付槽：${devSlotRoot}`,
}, async () => {
  const cryptoUrl = pathToFileURL(resolve(cryptoPkgRoot, 'wasm/ofsl_crypto.wasm.js'));
  const cryptoGmUrl = pathToFileURL(resolve(cryptoGmPkgRoot, 'wasm/ofsl_crypto_gm.wasm.js'));
  const fsUrl = pathToFileURL(resolve(fsPkgRoot, 'wasm/ofsl_filesystem.wasm.js'));
  const fsAclUrl = pathToFileURL(resolve(fsAclPkgRoot, 'wasm/ofsl_filesystem_acl.wasm.js'));

  const cryptoWasm = await loadOfslWasm('crypto_stream', { binaryUnit: 'ofsl_crypto', moduleUrl: cryptoUrl });
  const fsWasm = await loadOfslWasm('filesystem_io', { binaryUnit: 'ofsl_filesystem', moduleUrl: fsUrl });
  const isolatedCryptoWasm = await loadOfslWasm('crypto_stream', { binaryUnit: 'ofsl_crypto', moduleUrl: cryptoUrl, noCache: true });
  const isolatedFsWasm = await loadOfslWasm('filesystem_io', { binaryUnit: 'ofsl_filesystem', moduleUrl: fsUrl, noCache: true });
  const fsAclWasm = await loadOfslWasm('filesystem_acl', { binaryUnit: 'ofsl_filesystem_acl', moduleUrl: fsAclUrl });
  const cryptoGmWasm = await loadOfslWasm('crypto_gm', { binaryUnit: 'ofsl_crypto_gm', moduleUrl: cryptoGmUrl });

  const authPayload = resolveFilesystemPermissionPayload({
    permissions: [
      'filesystem.grant_valid',
      'filesystem.read',
      'filesystem.write',
      'filesystem.close',
      'filesystem.scheme.datafile',
    ],
    grants: [{ scheme: 'datafile', root: 'datafile://app/private', mode: 'read-write' }],
  });
  const cryptoCtx = await cryptoWasm.createContext(['crypto_stream.stream']);
  const isolatedCryptoCtx = await isolatedCryptoWasm.createContext(['crypto_stream.stream']);
  const fsCtx = await fsWasm.createContext(authPayload);
  const isolatedFsCtx = await isolatedFsWasm.createContext(authPayload);

  try {
    // 1. Runtime 层禁止将真实底层实例跨 binaryUnit 绑定。
    assert.throws(
      () => new OfslWasmModule('filesystem_acl', fsWasm.instance, 'ofsl_filesystem_acl'),
      TypeError,
    );
    await assert.rejects(
      () => loadOfslWasm('crypto_stream', { instance: fsWasm.instance, binaryUnit: 'ofsl_crypto' }),
      TypeError,
    );

    // 2. 创建跨 binaryUnit 真实有效句柄。
    const hCrypto1 = await cryptoWasm.callNoHandle(
      'ofsn_hash_stream_create',
      [cryptoCtx, encoder.encode('SHA-256'), 0],
      { kind: 'resource' },
    );
    const hCrypto2 = await cryptoWasm.callNoHandle(
      'ofsn_hash_stream_create',
      [cryptoCtx, encoder.encode('SHA-256'), 0],
      { kind: 'resource' },
    );

    const { File, WriteRequest, OpenRequest } = await import(
      pathToFileURL(resolve(fsPkgRoot, 'js/FilesystemIo.js')).href
    );
    const uri = 'datafile://app/private/cross-bu-isolation.txt';
    await File.writeAll(fsCtx, new WriteRequest({ uri, content: encoder.encode('isolated') }));
    const openJson = JSON.stringify({ uri });
    const hFs = await fsWasm.callNoHandle(
      'ofsn_file_open',
      [fsCtx, encoder.encode(openJson)],
      { kind: 'resource' },
    );

    // 3. 跨 binaryUnit 传入活跃句柄，线性内存与代际句柄表均返回 -4 拒绝。
    await assert.rejects(
      () => isolatedFsWasm.callNoHandle('ofsn_file_read', [isolatedFsCtx, hCrypto2, 4n], 'bytes'),
      (error) => error instanceof OFSLError && error.code === -4,
      'ofsl_crypto 句柄传入 ofsl_filesystem 必须返回 -4',
    );
    await assert.rejects(
      () => isolatedCryptoWasm.callNoHandle('ofsn_hash_stream_update', [isolatedCryptoCtx, hFs, encoder.encode('abc')], 'void'),
      (error) => error instanceof OFSLError && error.code === -4,
      'ofsl_filesystem 句柄传入 ofsl_crypto 必须返回 -4',
    );
    await assert.rejects(
      () => isolatedFsWasm.callNoHandle('ofsn_file_close', [hFs], 'void'),
      (error) => error instanceof OFSLError && error.code === -4,
      '跨独立线性内存 close 句柄必须返回 -4',
    );

    // 4. 跨 binaryUnit 传入 OfslContext 必须被 Runtime 直接拒绝。
    await assert.rejects(
      () => fsAclWasm.callNoHandle('ofsn_acl_get', [fsCtx, encoder.encode(openJson)], { kind: 'utf8_json', optional: false }),
      /cannot cross WASM instances/u,
    );
    await assert.rejects(
      () => cryptoGmWasm.callNoHandle('ofsn_sm3', [fsCtx, encoder.encode('abc')], 'bytes'),
      /cannot cross WASM instances/u,
    );

    // 5. 负向拒绝不得损坏原实例中活跃句柄。
    await cryptoWasm.callNoHandle('ofsn_hash_stream_update', [cryptoCtx, hCrypto2, encoder.encode('abc')], 'void');
    const intactDigest = await cryptoWasm.callNoHandle('ofsn_hash_stream_complete', [cryptoCtx, hCrypto2], 'bytes');
    assert.equal(toHex(intactDigest), createHash('sha256').update('abc').digest('hex'));

    const intactRead = await fsWasm.callNoHandle('ofsn_file_read', [fsCtx, hFs, 8n], 'bytes');
    assert.equal(decoder.decode(intactRead), 'isolated');

    await cryptoWasm.destroyHandle('ofsn_hash_stream_destroy', hCrypto1);
    await cryptoWasm.destroyHandle('ofsn_hash_stream_destroy', hCrypto2);
    await fsWasm.callNoHandle('ofsn_file_close', [hFs], 'void');
  } finally {
    await cryptoCtx.destroy();
    await isolatedCryptoCtx.destroy();
    await fsCtx.destroy();
    await isolatedFsCtx.destroy();
    await cryptoWasm.teardown();
    await fsWasm.teardown();
    await isolatedCryptoWasm.teardown();
    await isolatedFsWasm.teardown();
    await fsAclWasm.teardown();
    await cryptoGmWasm.teardown();
  }
});
