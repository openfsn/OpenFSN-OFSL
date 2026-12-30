import assert from 'node:assert/strict';
import { Filesystem as FilesystemWasm } from '@openfsn/ofsl-filesystem';
import { Filesystem as FilesystemNode } from '@openfsn/ofsl-filesystem-node';

// 离线消费 smoke 同时覆盖 default-deny 与授权后读写，避免 package proof 只验证安装成功。
const text = new TextEncoder();
const decode = new TextDecoder();
const readRequest = {
  uri: 'datafile://app/private/offline-smoke.txt',
  options: { encoding: 'utf8' },
};
const writeRequest = {
  uri: readRequest.uri,
  content: text.encode('filesystem offline smoke'),
};
const permissions = [
  'filesystem.grant_valid',
  'filesystem.write',
  'filesystem.read',
  'filesystem.scheme.datafile',
  'filesystem.grant.datafile.write:datafile://app/private',
  'filesystem.grant.datafile.read:datafile://app/private',
];

await verifyWasm();
await verifyNode();
console.log('[demo:filesystem] PASS wasm=node granted write/read');

async function verifyWasm() {
  const sdk = await FilesystemWasm.create();
  const auth = await sdk.createContext(permissions);
  try {
    await assertOfslError(
      sdk.readFile(readRequest),
      -9,
      'filesystem WASM default-deny readFile',
    );
    sdk.setPermissionContext(auth);
    await sdk.writeFile(writeRequest);
    assert.equal(
      decode.decode(await sdk.readFile(readRequest)),
      'filesystem offline smoke',
      'filesystem WASM granted write/read',
    );
  } finally {
    sdk.setPermissionContext(null);
    await auth.destroy();
    await sdk.destroy();
  }
}

async function verifyNode() {
  const sdk = await FilesystemNode.create();
  const auth = FilesystemNode.createContext(permissions);
  try {
    await assertOfslError(
      sdk.readFile(readRequest),
      -9,
      'filesystem Node default-deny readFile',
    );
    sdk.setPermissionContext(auth);
    await sdk.writeFile(writeRequest);
    assert.equal(
      decode.decode(await sdk.readFile(readRequest)),
      'filesystem offline smoke',
      'filesystem Node granted write/read',
    );
  } finally {
    sdk.setPermissionContext(null);
    auth.destroy();
    await sdk.destroy();
  }
}

async function assertOfslError(action, code, label) {
  try {
    await action;
  } catch (error) {
    assert.equal(error.code, code, label);
    return;
  }
  assert.fail(`${label} should reject`);
}
