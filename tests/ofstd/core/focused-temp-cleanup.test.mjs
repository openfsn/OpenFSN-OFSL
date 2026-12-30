import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const cases = [
  ['tests/ofstd/check-memory-core.mjs', ['tests', 'memory-core']],
  ['tests/ofstd/check-collections-value-core.mjs', ['tests', 'collections-value-core']],
  ['tests/ofstd/check-time-random-core.mjs', ['tests', 'time-random-core']],
  ['tests/ofstd/check-atomic-synchronization-core.mjs', ['tests', 'atomic-synchronization-core']],
  ['tests/ofstd/check-atomic-synchronization-lifecycle.mjs', ['tests', 'atomic-synchronization-lifecycle']],
];

test('regression：五个 focused Core/C ABI 检查不新增 temp focused 叶目录', { timeout: 180_000 }, () => {
  for (const [script, segments] of cases) {
    const directory = resolve(root, 'temp', ...segments);
    const before = focusedLeaves(directory);
    const result = spawnSync(process.execPath, [script], {
      cwd: root,
      encoding: 'utf8',
      shell: false,
      timeout: 90_000,
      windowsHide: true,
    });
    assert.equal(result.status, 0, `${script} 失败\n${[result.stdout, result.stderr, result.error?.message].filter(Boolean).join('\n')}`);
    assert.deepEqual(focusedLeaves(directory).filter((leaf) => !before.includes(leaf)), [], `${script} 残留新的 focused 临时目录`);
  }
});

function focusedLeaves(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('focused-'))
    .map((entry) => entry.name)
    .sort();
}
