// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave2-six-platform-acceptance
// 通用双轨（Native + WASM）安全语料回归入口：验证 21 个解析器（含 v2.24 clipboard_html/deeplink）
// 语料清单完整性、分档字节预算超限拒止与 20 MiB 压缩炸弹拦截。
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  loadSecurityFuzzManifest,
  runSecurityFuzz,
  SECURITY_FUZZ_MIN_BYTES_BY_PARSER,
  SECURITY_FUZZ_PARSERS,
} from '../../scripts/release/security-fuzz.mjs';
import { repoRoot } from '../../scripts/release/lib/release-utils.mjs';

const laneArg = process.argv.find((arg) => arg.startsWith('--lane='));
const lane = laneArg ? laneArg.slice('--lane='.length) : 'all';

assert.deepEqual(
  [...SECURITY_FUZZ_PARSERS],
  [
    'json', 'uri', 'regexp', 'compression', 'http', 'quic', 'x509', 'sql',
    'smbios', 'edid', 'tpm', 'archive', 'fmt',
    'xml', 'html', 'toml', 'cbor', 'msgpack', 'intl',
    'clipboard_html', 'deeplink',
  ],
  'v2.24 必须完整覆盖 21 个解析器（含 clipboard_html 与 deeplink）',
);

const MIB = 1024 * 1024;
for (const parser of SECURITY_FUZZ_PARSERS) {
  const manifest = loadSecurityFuzzManifest(parser);
  const minInputBytes = SECURITY_FUZZ_MIN_BYTES_BY_PARSER[parser];
  assert.ok(Number.isSafeInteger(minInputBytes) && minInputBytes > 0, `${parser} 缺少分档字节预算定义`);
  assert.ok(manifest.maxInputBytes >= minInputBytes, `${parser} maxInputBytes 必须 >= ${minInputBytes} B`);
  const minSyntheticBytes = parser === 'compression' ? 16 * MIB : minInputBytes;
  assert.ok(
    manifest.syntheticOversizeBytes >= minSyntheticBytes,
    `${parser} syntheticOversizeBytes 必须 >= ${minSyntheticBytes} B`,
  );
  if (parser === 'compression') {
    assert.ok(manifest.maxInputBytes >= 20 * MIB, 'compression 必须覆盖 20 MiB 炸弹预算');
  }
}

const tempRoot = resolve(repoRoot, 'temp');
const beforeTemp = existsSync(tempRoot)
  ? readdirSync(tempRoot).filter((name) => name.startsWith('security-fuzz-')).sort()
  : [];

const result = await runSecurityFuzz({ lane });
if (lane === 'all' || lane === 'native') {
  assert.equal(result.native?.length, SECURITY_FUZZ_PARSERS.length, 'Native 轨必须完成全部 21 个解析器语料回归');
}
if (lane === 'all' || lane === 'wasm') {
  assert.equal(result.wasm?.length, SECURITY_FUZZ_PARSERS.length, 'WASM 轨必须完成全部 21 个解析器语料回归');
}

const afterTemp = existsSync(tempRoot)
  ? readdirSync(tempRoot).filter((name) => name.startsWith('security-fuzz-')).sort()
  : [];
assert.deepEqual(afterTemp, beforeTemp, 'security-fuzz 结束后必须清理全部临时目录');

console.log(`[test:security-fuzz] passed lane=${lane} parsers=${SECURITY_FUZZ_PARSERS.length}`);
