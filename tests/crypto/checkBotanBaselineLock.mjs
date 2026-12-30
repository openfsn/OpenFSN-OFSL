// Botan 迁移 baseline lock：校验 smoke.json / attack.json 未在未批准情况下漂移。
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const lockPath = resolve(repoRoot, 'tests/modules/crypto/botan-migration-baseline-lock.json');

export function canonicalizeUtf8Text(text) {
  return text.replace(/\r\n?/g, '\n');
}

export function sha256CanonicalUtf8Text(data) {
  const text = Buffer.isBuffer(data) ? data.toString('utf8') : data;
  return createHash('sha256').update(canonicalizeUtf8Text(text), 'utf8').digest('hex');
}

export function sha256File(relPath) {
  const abs = resolve(repoRoot, relPath);
  const data = readFileSync(abs);
  return sha256CanonicalUtf8Text(data);
}

const checksumsPath = resolve(repoRoot, 'tests/modules/crypto/botan-migration-baseline-checksums.json');

function main() {
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
  const update = process.argv.includes('--update');

  /** @type {Record<string, string>} */
  let expected = {};
  if (existsSync(checksumsPath)) {
    expected = JSON.parse(readFileSync(checksumsPath, 'utf8')).checksums ?? {};
  }

  /** @type {Record<string, string>} */
  const actual = {};
  for (const entry of lock.lockedFiles) {
    actual[entry.path] = sha256File(entry.path);
  }

  if (update) {
    writeFileSync(
      checksumsPath,
      JSON.stringify(
        {
          schema: 'ofsl.crypto.botan-migration-baseline-checksums@1',
          updatedAt: new Date().toISOString(),
          checksums: actual,
        },
        null,
        2,
      ) + '\n',
    );
    console.log(`[botan-baseline-lock] 已更新 ${checksumsPath}`);
    process.exit(0);
  }

  if (!existsSync(checksumsPath)) {
    console.error(
      '[botan-baseline-lock] 缺少 checksums 文件。请先运行: npm run check:botan-baseline-lock -- --update',
    );
    process.exit(1);
  }

  const mismatches = [];
  for (const entry of lock.lockedFiles) {
    const path = entry.path;
    if (expected[path] !== actual[path]) {
      mismatches.push({ path, expected: expected[path], actual: actual[path] });
    }
  }

  if (mismatches.length > 0) {
    console.error('[botan-baseline-lock] 向量基线已漂移（须 RFC-0006 wire breaking 批准后才能改）:');
    for (const m of mismatches) {
      console.error(`  ${m.path}\n    expected: ${m.expected}\n    actual:   ${m.actual}`);
    }
    process.exit(1);
  }

  console.log('[botan-baseline-lock] smoke.json + attack.json 基线一致');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main();
}
