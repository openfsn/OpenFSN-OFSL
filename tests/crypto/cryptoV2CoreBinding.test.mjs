// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const root = resolve(import.meta.dirname, '../..');

test('crypto 7 单元 Core 拆分实现就位，SHA256Context 与 crypto_ext 已清理', () => {
  const unitHeaders = [
    ['crypto_primitives', 'CryptoPrimitivesCore'],
    ['crypto_symmetric', 'CryptoSymmetricCore'],
    ['crypto_asymmetric', 'CryptoAsymmetricCore'],
  ];
  for (const [unit, className] of unitHeaders) {
    const headerPath = resolve(root, `cpp/core/${unit}/${unit}_core.h`);
    assert.equal(existsSync(headerPath), true, `缺少 Core 头：${headerPath}`);
    const header = readFileSync(headerPath, 'utf8');
    assert.match(header, new RegExp(`class\\s+${className}\\b`));
  }

  for (const unit of ['crypto_stream', 'crypto_gm', 'crypto_pqc', 'crypto_x509']) {
    const headerPath = resolve(root, `cpp/core/${unit}/${unit}_core.h`);
    assert.equal(existsSync(headerPath), true, `缺少 Core 头：${headerPath}`);
  }

  assert.equal(existsSync(resolve(root, 'cpp/core/crypto')), false, '旧 cpp/core/crypto 目录应已删除');
  assert.equal(existsSync(resolve(root, 'cpp/core/crypto_ext')), false, '旧 cpp/core/crypto_ext 目录应已删除');
});

test('crypto_stream HashStream/HmacStream/AeadStream 绑定完整生命周期与 ownerCleanup', () => {
  const streamHeader = readFileSync(resolve(root, 'cpp/core/crypto_stream/crypto_stream_core.h'), 'utf8');
  const streamSource = readFileSync(resolve(root, 'cpp/core/crypto_stream/crypto_stream_core.cpp'), 'utf8');
  for (const symbol of [
    'ownerCleanup',
    'hashStreamCreate',
    'hashStreamUpdate',
    'hashStreamDigest',
    'hashStreamDestroy',
    'hmacStreamCreate',
    'hmacStreamUpdate',
    'hmacStreamFinalize',
    'hmacStreamDestroy',
    'aeadStreamCreate',
    'aeadStreamUpdate',
    'aeadStreamFinish',
    'aeadStreamDestroy',
  ]) {
    assert.match(streamHeader, new RegExp(`ofsn_status_t\\s+${symbol}\\b`), `crypto_stream_core.h 缺少 ${symbol}`);
    assert.match(streamSource, new RegExp(`ofsn_status_t\\s+${symbol}\\b`), `crypto_stream_core.cpp 缺少 ${symbol}`);
  }
});

test('SHA256 锚点保留在 crypto_primitives 同一原语实现中', () => {
  const primitivesHeader = readFileSync(resolve(root, 'cpp/core/crypto_primitives/crypto_primitives_core.h'), 'utf8');
  const primitivesAnchor = readFileSync(resolve(root, 'cpp/core/crypto_primitives/crypto_primitives_anchor.cpp'), 'utf8');
  assert.match(primitivesHeader, /ofsn_status_t\s+sha256\s*\(/);
  assert.match(primitivesAnchor, /CryptoPrimitivesCore::sha256/);
});
