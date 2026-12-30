import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '../../..');

function run(script, args) {
  const result = spawnSync(process.execPath, [path.join(root, script), ...args], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    shell: false,
  });
  assert.equal(result.status, 0, `${script} ${args.join(' ')} 失败：\n${result.stderr || result.stdout}`);
  return JSON.parse(result.stdout.trim());
}

test('TypeScript 与 C++ 的 case 清单完全一致', () => {
  const ts = run('scripts/examples/ofstd-v2/build-typescript.mjs', ['--list-json', '--all']);
  const cpp = run('scripts/examples/ofstd-v2/run-cpp.mjs', ['--list-json', '--all']);
  assert.deepEqual(ts.cases, cpp.cases);
});

test('TypeScript 与 C++ 的稳定 observation、状态和错误码一致', () => {
  const ts = run('scripts/examples/ofstd-v2/build-typescript.mjs', ['--run', '--all']);
  const cpp = run('scripts/examples/ofstd-v2/run-cpp.mjs', ['--ci-json', '--all']);
  assert.deepEqual(ts.packages.map(({ result }) => result), cpp.results);
});
