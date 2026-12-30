// Crypto matrix 的负例由同一 vector 表描述，C++ JSON-line 必须可表达全部已声明 OFSL 错误。
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { normalizeError } from '../../framework/assert-expect.mjs';
import { parseSubprocessJsonResponse } from '../../framework/adapters/subprocess-json.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const vectorRoot = resolve(repoRoot, 'tests/modules/crypto/vectors');
const driverPath = resolve(repoRoot, 'tests/crypto/native/cpp_main.cpp');

test('Crypto 全部 matrix 负例均可经 C++ JSON-line 归一为声明的 OFSL 错误', () => {
  const rows = loadNegativeVectors();
  assert.ok(rows.length > 0, 'Crypto matrix 必须保留负例');
  for (const row of rows) {
    let actual;
    assert.throws(
      () => parseSubprocessJsonResponse({
        stdout: `${JSON.stringify({
          ok: false,
          error: { ...row.expect.error, module: 'crypto', message: 'vector error' },
        })}\n`,
        stderr: '',
        status: 0,
        moduleName: 'crypto',
        label: `crypto matrix vector=${row.id}`,
      }),
      (error) => {
        actual = normalizeError(error, 'crypto');
        return true;
      },
    );
    assert.deepEqual(actual, { error: { ...row.expect.error, module: 'crypto' } },
      `${row.id}: C++/WASM 必须消费同一 vector error`);
  }
});

test('Crypto C++ matrix driver 覆盖完整负例错误集合，未知异常仍 fail-closed', () => {
  const source = readFileSync(driverPath, 'utf8');
  const kinds = new Set(loadNegativeVectors().map((row) => `${row.expect.error.code}:${row.expect.error.name}`));
  for (const kind of kinds) {
    const [, name] = kind.split(':');
    assert.match(source, new RegExp(`"${name}"`, 'u'),
      `driver 缺少 matrix error mapping: ${kind}`);
  }
  for (const exceptionName of ['InvalidCiphertext', 'InvalidKey', 'UnsupportedCurve']) {
    assert.match(source, new RegExp(`catch \\(const (?:ofsl::crypto_[a-z_]+::)?${exceptionName}& err\\)`, 'u'),
      `driver 必须把 ${exceptionName} 转为业务 JSON`);
  }
  assert.match(source, /catch \(const std::exception& err\)[\s\S]*return 1;/u,
    '未知异常必须维持非零 fail-closed，而非伪装为可校验业务错误');
});

function loadNegativeVectors() {
  return readdirSync(vectorRoot)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .flatMap((name) => JSON.parse(readFileSync(resolve(vectorRoot, name), 'utf8')))
    .filter((row) => row.expect?.error?.code !== undefined && typeof row.expect.error.name === 'string');
}
