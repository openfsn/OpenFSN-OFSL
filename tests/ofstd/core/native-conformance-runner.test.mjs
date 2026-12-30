import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

import {
  createDeadline,
  parseDirectCoreCapiReceipts,
  parseFoundationReceipts,
  parseRequirementReceipts,
  runChecked,
} from './native-conformance-runner.mjs';

const entries = [
  { key: 'numeric:function:convert' },
];

test('mutation：Core 与 C ABI 行为 receipt 必须绑定正确 lane 和 caseId', () => {
  const valid = [
    'OFSTD_RECEIPT id=core:numeric:function:convert path=core-direct outcome=success status=0 caseId=core:numeric:function:convert ok=1',
    'OFSTD_RECEIPT id=capi-live:numeric:function:convert path=direct-raw outcome=success status=0 caseId=capi-live:numeric:function:convert ok=1',
  ].join('\n');
  assert.deepEqual([...parseDirectCoreCapiReceipts(valid, entries)].sort(), [
    'capi-live:numeric:function:convert',
    'core:numeric:function:convert',
  ]);

  const swappedLane = valid.replace('id=core:numeric:function:convert path=core-direct',
    'id=core:numeric:function:convert path=direct-raw');
  assert.throws(() => parseDirectCoreCapiReceipts(swappedLane, entries), /receipt 不完整或断言失败/);

  const swappedCase = valid.replace('caseId=capi-live:numeric:function:convert', 'caseId=core:numeric:function:convert');
  assert.throws(() => parseDirectCoreCapiReceipts(swappedCase, entries), /receipt 不完整或断言失败/);
});

test('mutation：Foundation receipt 必须来自运行时 stdout，不能由向量 id 补写', () => {
  const vector = { id: 'alloc-nonzero' };
  const valid = [
    'OFSTD_RECEIPT id=foundation-vector:alloc-nonzero path=direct-raw outcome=success status=0 caseId=foundation-vector:alloc-nonzero ok=1',
    'OFSTD_RECEIPT id=foundation-core:ofsn_alloc path=runtime-direct outcome=success status=0 caseId=foundation-core:ofsn_alloc ok=1',
  ].join('\n');
  assert.deepEqual([...parseFoundationReceipts(valid, vector)].sort(), [
    'foundation-core:ofsn_alloc',
    'foundation-vector:alloc-nonzero',
  ]);
  assert.throws(() => parseFoundationReceipts(
    valid.replace(/\nOFSTD_RECEIPT id=foundation-core:[^\n]+/, ''),
    vector,
  ), /Foundation receipt 不完整或断言失败/);
});

test('mutation：requirement receipt 必须来自运行时 stdout，不能由 harness id 补写', () => {
  const id = 'requirement:memory-invalid-utf8:capi';
  const valid = `OFSTD_RECEIPT id=${id} path=direct-raw outcome=specified-negative status=-2 caseId=${id} ok=1`;
  assert.deepEqual([...parseRequirementReceipts(valid, new Set([id]), 'requirement')], [id]);
  assert.throws(() => parseRequirementReceipts('', new Set([id]), 'requirement'), /receipt 不完整或断言失败/);
});

test('negative：runner deadline 超时必须清理精确子进程树', () => {
  assert.throws(() => runChecked({
    executable: process.execPath,
    args: ['-e', 'setTimeout(() => {}, 5000)'],
    cwd: process.cwd(),
    deadline: createDeadline(100),
    label: 'timeout regression',
}), /timeout，已清理子进程树/);
});

test('negative：runner deadline 必须清理真实 descendant process tree', { skip: process.platform !== 'win32' }, async () => {
  const parentScript = [
    "const { spawn } = require('node:child_process');",
    `const child = spawn(process.execPath, ['-e', ${JSON.stringify('setTimeout(() => {}, 10000)')}], { stdio: 'ignore' });`,
    "process.stdout.write(`descendant=${child.pid}\\n`);",
    'setTimeout(() => {}, 10000);',
  ].join('');
  let failure;
  try {
    runChecked({
      executable: process.execPath,
      args: ['-e', parentScript],
      cwd: process.cwd(),
      deadline: createDeadline(1500),
      label: 'descendant timeout regression',
    });
  } catch (error) {
    failure = error;
  }
  assert.match(failure?.message ?? '', /timeout，已清理子进程树/);
  const pid = Number(failure?.message.match(/descendant=(\d+)/)?.[1] ?? 0);
  assert.ok(pid > 0, 'timeout 输出必须包含真实 descendant pid');
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const result = spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/NH'], {
      encoding: 'utf8',
      shell: false,
      windowsHide: true,
    });
    if (!result.stdout.includes(String(pid))) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.fail(`descendant process 未被清理：${pid}`);
});
