import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { sha256File } from './checkBotanBaselineLock.mjs';

const root = resolve(import.meta.dirname, '../..');
const CRYPTO_UNITS = [
  'crypto_primitives',
  'crypto_symmetric',
  'crypto_asymmetric',
  'crypto_stream',
  'crypto_gm',
  'crypto_pqc',
  'crypto_x509',
];

test('拆分后 7 单元矩阵向量只调用对应单元 IDL 中未删除的公开函数（如 IDL 已生成）', () => {
  const violations = [];
  for (const unit of CRYPTO_UNITS) {
    const matrixRoot = resolve(root, 'tests/modules', unit);
    const manifest = JSON.parse(readFileSync(resolve(matrixRoot, 'matrix.manifest.json'), 'utf8'));
    const idlPath = resolve(root, manifest.idl);
    if (!existsSync(idlPath)) continue;
    const idl = JSON.parse(readFileSync(idlPath, 'utf8'));
    const service = Object.values(idl.services ?? {})[0];
    const functions = service?.functions ?? {};
    const vectorPaths = manifest.suites.map((suite) => resolve(matrixRoot, 'vectors', `${suite}.json`));
    for (const vectorPath of vectorPaths) {
      const vectors = JSON.parse(readFileSync(vectorPath, 'utf8'));
      for (const vector of vectors) {
        const steps = Array.isArray(vector.steps) ? vector.steps : [vector];
        for (const step of steps) {
          const declaration = functions[step.method];
          if (
            !declaration
            || declaration.action === 'delete'
            || typeof declaration.publicMethod !== 'string'
            || declaration.publicMethod.length === 0
            || typeof declaration.publicOwner !== 'string'
            || declaration.publicOwner.length === 0
          ) {
            violations.push(`${unit}:${vector.id}:${step.method}`);
          }
        }
      }
    }
  }
  assert.deepEqual(violations, [], '7 单元 matrix 向量不得调用未知或已删除的公开函数');

  const lockRoot = resolve(root, 'tests/modules/crypto');
  const lock = JSON.parse(readFileSync(resolve(lockRoot, 'botan-migration-baseline-lock.json'), 'utf8'));
  const { checksums } = JSON.parse(readFileSync(resolve(lockRoot, 'botan-migration-baseline-checksums.json'), 'utf8'));
  assert.deepEqual(
    Object.fromEntries(lock.lockedFiles.map((entry) => [entry.path, sha256File(entry.path)])),
    Object.fromEntries(lock.lockedFiles.map((entry) => [entry.path, checksums[entry.path]])),
    'Botan 冻结基线不得因增量覆盖向量而漂移',
  );
});

test('已退役 Crypto 接口与 _ext 残余目录保持清理状态', () => {
  assert.equal(existsSync(resolve(root, 'ofsl/dsl/modules/crypto/crypto.ofsl.ts')), false, '旧 crypto.ofsl.ts 应已删除');
  assert.equal(existsSync(resolve(root, 'ofsl/dsl/modules/crypto_ext')), false, '旧 crypto_ext DSL 目录应已删除');
  assert.equal(existsSync(resolve(root, 'tests/modules/crypto_ext')), false, '旧 crypto_ext matrix 目录应已删除');
  assert.equal(existsSync(resolve(root, 'tests/crypto_ext')), false, '旧 crypto_ext 测试目录应已删除');
});
