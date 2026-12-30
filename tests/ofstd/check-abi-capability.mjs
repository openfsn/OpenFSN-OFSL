// ABI snapshot 门禁：拒绝第二前缀并确认版本/capability 类型由 Generator 产出。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { foundationRuntimeVersions, foundationVector } from './foundation-vectors.mjs';

const header = readFileSync(new URL('../../cpp/runtime/ofsn_abi.h', import.meta.url), 'utf8');
const statusHeader = readFileSync(new URL('../../cpp/runtime/ofsn_status.h', import.meta.url), 'utf8');
assert.doesNotMatch(header, /\bofstd_/);
assert.match(header, /typedef uint64_t ofsn_version_t;/);
assert.match(header, /typedef uint32_t ofsn_capability_t;/);
assert.match(header, /ofsn_status_t ofsn_version_get\(ofsn_version_t\* out_version\);/);
assert.match(header, /ofsn_status_t ofsn_capability_query\(/);
assert.doesNotMatch(header, /\bofsn_abi_(?:get|capability_get)\s*\(/);
assert.match(statusHeader, /const char\* ofsn_status_message_get\(ofsn_status_t status\);/);
assert.doesNotMatch(statusHeader, /\bofsn_status_get\s*\(/);
assert.doesNotMatch(header, /ofsn_abi_get_version|ofsn_abi_get_capability_version/);
const expectedVersion = process.argv.find((arg) => arg.startsWith('--expected-version='))?.slice('--expected-version='.length);
if (expectedVersion) {
  const [major, minor, patch] = expectedVersion.split('.').map(Number);
  assert.deepEqual(
    [foundationRuntimeVersions.ofstd.major, foundationRuntimeVersions.ofstd.minor, foundationRuntimeVersions.ofstd.patch],
    [major, minor, patch],
    '生成后的 OFSTD version 必须匹配候选 release version',
  );
}
assert.equal(foundationVector('abi-version').expect.version, foundationRuntimeVersions.abi.encoded);
assert.equal(foundationVector('capability-known').expect.version, foundationRuntimeVersions.ofstd.encoded);

console.log(`[OFSTD ABI] generated type, constant and query surface is closed; abi=${foundationRuntimeVersions.abi.encoded} ofstd=${foundationRuntimeVersions.ofstd.encoded}`);
