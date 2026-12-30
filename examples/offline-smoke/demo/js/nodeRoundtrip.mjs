import { Crypto } from '@openfsn/ofsl-crypto-node';

const input = new TextEncoder().encode(process.argv.slice(2).join(' ') || 'ofsl node demo');
const sdk = await Crypto.create();
const auth = Crypto.createContext(['crypto.sha256']);
try {
  // 离线 demo 必须显式绑定权限，避免以旧无 Context 入口绕过 default-deny 语义。
  sdk.setPermissionContext(auth);
  const digest = await sdk.sha256(input);
  assertDigest(digest, 'node async');
  const digestSync = sdk.sha256Sync(input);
  assertDigest(digestSync, 'node sync');
  console.log(`[demo:node] PASS inputLen=${input.byteLength} digestLen=${digest.byteLength}`);
} finally {
  sdk.setPermissionContext(null);
  auth.destroy();
  await sdk.destroy();
}

function assertDigest(actual, label) {
  if (actual.byteLength !== 32) {
    throw new Error(`${label} digest length mismatch`);
  }
}
