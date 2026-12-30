import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

import { TYPED_ARGS_KIND, bytesToHex, decodeInput } from './decode-input.mjs';
import { loadModuleIdl } from './load-idl.mjs';
import {
  createPersistentSubprocessJsonInvoker,
  parseSubprocessJsonResponse,
  spawnSubprocessJsonInvoke,
} from './adapters/subprocess-json.mjs';

const TEST_PERSISTENT_DEADLINE_MS = 5000;

function fixturePersistentDeadline() {
  return Date.now() + TEST_PERSISTENT_DEADLINE_MS;
}

const echoRequestScript = `
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  flush();
});
process.stdin.on('end', () => {
  flush();
  process.exit(0);
});

function flush() {
  let newlineIndex = buffer.indexOf("\\n");
  while (newlineIndex >= 0) {
    const line = buffer.slice(0, newlineIndex).trim();
    buffer = buffer.slice(newlineIndex + 1);
    newlineIndex = buffer.indexOf("\\n");
    if (!line) {
      continue;
    }
    const req = JSON.parse(line);
  if (typeof req.input === 'string') {
    process.stdout.write(JSON.stringify({ ok: true, bytes: req.input }) + "\\n");
    continue;
  }
  process.stdout.write(JSON.stringify({ ok: true, json: JSON.stringify(req) }) + "\\n");
  }
}
`;

test('spawnSubprocessJsonInvoke 保持旧 bytes hex 请求协议', () => {
  const result = spawnSubprocessJsonInvoke({
    executable: process.execPath,
    args: ['-e', echoRequestScript],
    method: 'echo',
    inputBytes: new Uint8Array([0x00, 0xff, 0x10]),
    cwd: process.cwd(),
    moduleName: 'composite',
    label: 'unit subprocess',
  });

  assert.equal(bytesToHex(result), '00ff10');
});

test('spawnSubprocessJsonInvoke 将 typed args 编码为 JSON 请求', () => {
  const typedInput = decodeInput(
    {
      args: {
        profile: {
          name: 'alice',
          blob: { hex: '00ff' },
          tags: ['seed'],
        },
        note: null,
      },
    },
    { params: ['profile', 'note'] },
  );

  const result = spawnSubprocessJsonInvoke({
    executable: process.execPath,
    args: ['-e', echoRequestScript],
    method: 'projectProfile',
    inputBytes: typedInput,
    cwd: process.cwd(),
    moduleName: 'composite',
    label: 'unit subprocess',
  });

  assert.deepEqual(JSON.parse(result), {
    method: 'projectProfile',
    inputKind: TYPED_ARGS_KIND,
    argNames: ['profile', 'note'],
    args: [
      {
        name: 'alice',
        blob: { $ofslBytesHex: '00ff' },
        tags: ['seed'],
      },
      null,
    ],
  });
});

test('createPersistentSubprocessJsonInvoker 复用 typed args JSON 请求协议', async () => {
  const typedInput = decodeInput(
    {
      args: {
        profile: {
          name: 'alice',
          blob: { hex: '00ff' },
          tags: ['seed'],
        },
        note: null,
      },
    },
    { params: ['profile', 'note'] },
  );

  const invoker = createPersistentSubprocessJsonInvoker({
    executable: process.execPath,
    args: ['-e', echoRequestScript],
    cwd: process.cwd(),
    moduleName: 'composite',
    label: 'unit persistent subprocess',
    deadline: fixturePersistentDeadline(),
  });

  try {
    const result = await invoker.invoke('projectProfile', typedInput);
    assert.deepEqual(JSON.parse(result), {
      method: 'projectProfile',
      inputKind: TYPED_ARGS_KIND,
      argNames: ['profile', 'note'],
      args: [
        {
          name: 'alice',
          blob: { $ofslBytesHex: '00ff' },
          tags: ['seed'],
        },
        null,
      ],
    });
  } finally {
    await invoker.close();
  }
});

test('createPersistentSubprocessJsonInvoker 业务错误后仍可继续接收后续响应', async () => {
  const sequentialResponseScript = `
let buffer = '';
let requestIndex = 0;
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  flush();
});

function flush() {
  let newlineIndex = buffer.indexOf("\\n");
  while (newlineIndex >= 0) {
    const line = buffer.slice(0, newlineIndex).trim();
    buffer = buffer.slice(newlineIndex + 1);
    newlineIndex = buffer.indexOf("\\n");
    if (!line) continue;
    const request = JSON.parse(line);
    if (requestIndex++ === 0) {
      process.stdout.write(JSON.stringify({
        ok: false,
        error: {
          code: -2,
          name: 'OFSN_ERR_INVALID_ARG',
          module: 'numeric',
          message: '业务负例',
        },
      }) + "\\n");
      continue;
    }
    process.stdout.write(JSON.stringify({
      ok: true,
      value: { continued: true, method: request.method },
    }) + "\\n");
  }
}
`;
  const invoker = createPersistentSubprocessJsonInvoker({
    executable: process.execPath,
    args: ['-e', sequentialResponseScript],
    cwd: process.cwd(),
    moduleName: 'numeric',
    label: 'unit persistent business error',
    deadline: fixturePersistentDeadline(),
  });

  try {
    await assert.rejects(
      () => invoker.invoke('convert-invalid-type-sentinel', new Uint8Array()),
      (error) => error.code === -2
        && error.name === 'OFSN_ERR_INVALID_ARG'
        && error.module === 'numeric'
        && error.details.message === '业务负例',
    );
    await assert.doesNotReject(async () => {
      const result = await invoker.invoke('parse-zero-decimal', new Uint8Array());
      assert.deepEqual(result, { continued: true, method: 'parse-zero-decimal' });
    });
  } finally {
    await invoker.close();
  }
});

test('createPersistentSubprocessJsonInvoker 拒绝冲突或含未知字段的 business error envelope 并锁定协议', async () => {
  const validError = {
    code: -2,
    name: 'OFSN_ERR_INVALID_ARG',
    module: 'numeric',
    message: '业务负例',
  };
  const invalidEnvelopes = [
    { ok: false, error: validError, value: 'conflicting-value' },
    { ok: false, error: validError, json: 'conflicting-json' },
    { ok: false, error: validError, bytes: '00ff' },
    { ok: false, error: { ...validError, unexpected: true } },
  ];

  for (const invalidEnvelope of invalidEnvelopes) {
    const responseScript = `
let buffer = '';
let requestIndex = 0;
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  while (buffer.includes('\\n')) {
    buffer = buffer.slice(buffer.indexOf('\\n') + 1);
    process.stdout.write(JSON.stringify(requestIndex++ === 0
      ? ${JSON.stringify(invalidEnvelope)}
      : { ok: true, value: { continued: true } }) + '\\n');
  }
});
`;
    const invoker = createPersistentSubprocessJsonInvoker({
      executable: process.execPath,
      args: ['-e', responseScript],
      cwd: process.cwd(),
      moduleName: 'numeric',
      label: 'unit malformed business envelope',
      security: { subprocessNoShell: true, maxSubprocessBuffer: 1024 },
      deadline: fixturePersistentDeadline(),
    });

    try {
      let firstError;
      await assert.rejects(
        () => invoker.invoke('malformed-envelope', new Uint8Array()),
        (error) => {
          firstError = error;
          return error.name === 'Error'
            && error.code === undefined
            && /响应异常/.test(error.message);
        },
      );
      await assert.rejects(
        () => invoker.invoke('after-malformed-envelope', new Uint8Array()),
        (error) => error === firstError,
      );
    } finally {
      await invoker.close();
    }
  }
});

test('createPersistentSubprocessJsonInvoker 序列化失败不得污染后续 FIFO waiter', async () => {
  const invoker = createPersistentSubprocessJsonInvoker({
    executable: process.execPath,
    args: ['-e', echoRequestScript],
    cwd: process.cwd(),
    moduleName: 'numeric',
    label: 'unit persistent serialization rollback',
    deadline: fixturePersistentDeadline(),
  });

  try {
    const invalidTypedInput = {
      kind: TYPED_ARGS_KIND,
      names: ['value'],
      values: [1n],
      descriptors: [{ type: 'uint32' }],
      namedTypes: {},
      named: { value: 1n },
    };

    await assert.rejects(
      () => invoker.invoke('invalid-bigint', invalidTypedInput),
      /缺少显式 int64\/uint64 descriptor/,
    );
    assert.equal(
      bytesToHex(await invoker.invoke('valid-after-serialization-failure', new Uint8Array())),
      '',
    );
  } finally {
    await invoker.close();
  }
});

test('createPersistentSubprocessJsonInvoker close 立即回滚 pending 并拒绝写入竞态', async (t) => {
  // 只固定同步竞态窗口；deadline 到期行为由使用真实时钟的独立用例验证。
  const fixedNow = Date.now();
  const dateNowMock = t.mock.method(Date, 'now', () => fixedNow);
  let invoker;
  let pending;
  let closePromise;
  try {
    invoker = createPersistentSubprocessJsonInvoker({
      executable: process.execPath,
      args: ['-e', 'process.stdin.resume(); setInterval(() => {}, 1000);'],
      cwd: process.cwd(),
      moduleName: 'numeric',
      label: 'unit persistent close rollback',
      deadline: Date.now() + 250,
    });

    pending = invoker.invoke('pending-before-close', new Uint8Array());
    closePromise = invoker.close();
  } finally {
    dateNowMock.mock.restore();
  }

  try {
    await assert.rejects(pending, /已关闭/);
    await assert.rejects(
      () => invoker.invoke('write-after-close', new Uint8Array()),
      /已关闭/,
    );
    await closePromise;
  } finally {
    await closePromise;
  }
});

test('createPersistentSubprocessJsonInvoker 在 read-end EOF 不可观察时以默认 deadline fail-closed', async () => {
  const invoker = createPersistentSubprocessJsonInvoker({
    executable: process.execPath,
    args: ['-e', `
setInterval(() => {}, 1000);
process.stdin.once('data', () => {
  process.stdin.destroy();
});
`],
    cwd: process.cwd(),
    moduleName: 'numeric',
    label: 'unit persistent stdin read-end close',
    security: { subprocessNoShell: true, maxSubprocessBuffer: 1024 },
  });

  let settlementCount = 0;
  let firstError;
  const first = invoker.invoke('stdin-close', new Uint8Array()).then(
    () => {
      settlementCount += 1;
      throw new Error('stdin close invocation unexpectedly resolved');
    },
    (error) => {
      settlementCount += 1;
      firstError = error;
      throw error;
    },
  );
  const second = invoker.invoke('stdin-close-second', new Uint8Array()).then(
    () => {
      settlementCount += 1;
      throw new Error('stdin close invocation unexpectedly resolved');
    },
    (error) => {
      settlementCount += 1;
      throw error;
    },
  );
  const waitForBoundedResult = (promise) => {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('stdin read-end close pending still-pending')), 1500);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  };

  try {
    const requestStartedAt = Date.now();
    await assert.rejects(
      waitForBoundedResult(first),
      (error) => error === firstError
        && /超过默认 persistent request deadline/.test(error.message)
        && /父侧无法证明 read-end EOF/.test(error.message)
        && /bounded request deadline fail-closed/.test(error.message),
    );
    assert.ok(
      Date.now() - requestStartedAt < 1500,
      '默认 persistent request deadline 必须短于现有回归等待窗口',
    );
    await assert.rejects(second, (error) => error === firstError);
    assert.equal(settlementCount, 2);
    await assert.rejects(
      () => invoker.invoke('after-stdin-close', new Uint8Array()),
      (error) => error === firstError,
    );
    assert.equal(settlementCount, 2);
    const cleanupStartedAt = Date.now();
    const cleanup = await invoker.close();
    assert.ok(Date.now() - cleanupStartedAt < 2000, 'read-end EOF fallback cleanup 必须有界');
    assert.equal(cleanup?.state, 'closed');
    assert.equal(cleanup?.childClosed, true);
    assert.equal(cleanup?.pending, 0);
    assert.deepEqual(await invoker.close(), cleanup);
  } finally {
    const closePromise = invoker.close();
    await assert.rejects(first, /已关闭|超过全局 deadline|默认 persistent request deadline/);
    await assert.rejects(second, /已关闭|超过全局 deadline|默认 persistent request deadline/);
    await closePromise;
  }
});

test('createPersistentSubprocessJsonInvoker 在 deadline 到期时先消费已就绪响应', async () => {
  const invoker = createPersistentSubprocessJsonInvoker({
    executable: process.execPath,
    args: ['-e', `
let input = '';
let requestCount = 0;
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  input += chunk;
  let boundary;
  while ((boundary = input.indexOf('\\n')) !== -1) {
    input = input.slice(boundary + 1);
    requestCount += 1;
    const respond = () => process.stdout.write(JSON.stringify({ ok: true, json: requestCount }) + '\\n');
    if (requestCount === 1) respond();
    else setTimeout(respond, 100);
  }
});
`],
    cwd: process.cwd(),
    moduleName: 'numeric',
    label: 'unit persistent ready response deadline race',
    security: { subprocessNoShell: true, maxSubprocessBuffer: 1024 },
  });

  let blockImmediate;
  try {
    assert.equal(await invoker.invoke('warmup', new Uint8Array()), 1);
    const response = invoker.invoke('ready-before-deadline', new Uint8Array());
    blockImmediate = setImmediate(() => {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 600);
    });
    assert.equal(await response, 2);
  } finally {
    if (blockImmediate) clearImmediate(blockImmediate);
    await invoker.close();
  }
});

test('createPersistentSubprocessJsonInvoker 处理大请求 stdin 异步错误且宿主不出现 uncaughtException', () => {
  const adapterUrl = new URL('./adapters/subprocess-json.mjs', import.meta.url).href;
const hostScript = `
const { createPersistentSubprocessJsonInvoker } = await import(${JSON.stringify(adapterUrl)});
const assert = (await import('node:assert/strict')).default;
const invoker = createPersistentSubprocessJsonInvoker({
  executable: process.execPath,
  args: ['-e', "process.stdin.on('data', () => process.exit(0));"],
  cwd: process.cwd(),
  moduleName: 'numeric',
  label: 'unit persistent stdin error host',
  security: { subprocessNoShell: true },
  deadline: Date.now() + ${TEST_PERSISTENT_DEADLINE_MS},
});
try {
  await assert.rejects(
    () => invoker.invoke('large-write', new Uint8Array(8 * 1024 * 1024)),
    /已关闭|write|EOF|destroyed|stdin/i,
  );
  await invoker.close();
  process.stdout.write('handled\\n');
} catch (error) {
  process.stderr.write(String(error?.stack ?? error));
  process.exitCode = 1;
}
`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', hostScript], {
    cwd: process.cwd(),
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
    timeout: 10000,
    windowsHide: true,
  });

  assert.equal(result.status, 0, result.stderr || result.error?.message || 'stdin error host exited unexpectedly');
  assert.match(result.stdout, /handled/);
  assert.doesNotMatch(result.stderr, /uncaughtException|write EOF/i);
});

test('createPersistentSubprocessJsonInvoker 按 UTF-8 byte 限制 stdout 并清理子进程', async () => {
  const invoker = createPersistentSubprocessJsonInvoker({
    executable: process.execPath,
    args: ['-e', `process.stdout.write('界'.repeat(20)); setInterval(() => {}, 1000);`],
    cwd: process.cwd(),
    moduleName: 'numeric',
    label: 'unit persistent stdout limit',
    security: { subprocessNoShell: true, maxSubprocessBuffer: 32 },
    deadline: fixturePersistentDeadline(),
  });

  try {
    await assert.rejects(
      () => invoker.invoke('probe', new Uint8Array()),
      /stdout buffer.*32.*byte/,
    );
    await assert.rejects(() => invoker.invoke('after-overflow', new Uint8Array()), /已关闭|stdout buffer/);
  } finally {
    await invoker.close();
  }
});

test('createPersistentSubprocessJsonInvoker 在同一 stdout chunk append 前拒绝总 byte 超限', async () => {
  const invoker = createPersistentSubprocessJsonInvoker({
    executable: process.execPath,
    args: ['-e', `
let buffer = '';
const responses = [];
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  while (buffer.includes('\\n')) {
    const index = buffer.indexOf('\\n');
    responses.push(JSON.parse(buffer.slice(0, index)));
    buffer = buffer.slice(index + 1);
  }
  if (responses.length === 2) {
    const line = JSON.stringify({ ok: true, json: 'x'.repeat(24) });
    process.stdout.write(line + '\\n' + line + '\\n');
  }
});
`],
    cwd: process.cwd(),
    moduleName: 'numeric',
    label: 'unit persistent chunk limit',
    security: { subprocessNoShell: true, maxSubprocessBuffer: 64 },
    deadline: fixturePersistentDeadline(),
  });

  try {
    const first = invoker.invoke('first', new Uint8Array());
    const second = invoker.invoke('second', new Uint8Array());
    await assert.rejects(first, /stdout buffer.*64.*byte/);
    await assert.rejects(second, /stdout buffer.*64.*byte/);
  } finally {
    await invoker.close();
  }
});

test('createPersistentSubprocessJsonInvoker 按 UTF-8 byte 限制 stderr 并清理子进程', async () => {
  const invoker = createPersistentSubprocessJsonInvoker({
    executable: process.execPath,
    args: ['-e', `process.stderr.write('界'.repeat(20)); setInterval(() => {}, 1000);`],
    cwd: process.cwd(),
    moduleName: 'numeric',
    label: 'unit persistent stderr limit',
    security: { subprocessNoShell: true, maxSubprocessBuffer: 32 },
    deadline: fixturePersistentDeadline(),
  });

  try {
    await assert.rejects(
      () => invoker.invoke('probe', new Uint8Array()),
      /stderr buffer.*32.*byte/,
    );
    await assert.rejects(() => invoker.invoke('after-overflow', new Uint8Array()), /已关闭|stderr buffer/);
  } finally {
    await invoker.close();
  }
});

test('createPersistentSubprocessJsonInvoker 在 child error 后保持 fail-closed 状态', async () => {
  const missingExecutable = `${process.cwd()}\\temp\\ofsl-missing-child-error\\missing-executable`;
  const invoker = createPersistentSubprocessJsonInvoker({
    executable: missingExecutable,
    cwd: process.cwd(),
    moduleName: 'numeric',
    label: 'unit persistent child error',
    security: { subprocessNoShell: true, maxSubprocessBuffer: 1024 },
    deadline: fixturePersistentDeadline(),
  });

  try {
    const first = invoker.invoke('probe', new Uint8Array());
    let firstError;
    await assert.rejects(first, (error) => {
      firstError = error;
      return /ENOENT|spawn/.test(error.message);
    });
    await assert.rejects(
      () => invoker.invoke('after-child-error', new Uint8Array()),
      (error) => error === firstError,
    );
  } finally {
    await invoker.close();
  }
});

test('createPersistentSubprocessJsonInvoker 拒绝 malformed business error 并终止协议', async () => {
  const malformedErrors = [
    [],
    {},
    { code: 1 },
    { name: 'InvalidArgument' },
    { code: '1', name: 'InvalidArgument' },
    { code: 1, name: '' },
    { code: 1, name: 'InvalidArgument', module: 1 },
    { code: 1, name: 'InvalidArgument', message: 1 },
  ];

  for (const malformedError of malformedErrors) {
    const errorJson = JSON.stringify(malformedError);
    const invoker = createPersistentSubprocessJsonInvoker({
      executable: process.execPath,
      args: ['-e', `
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  while (buffer.includes('\\n')) {
    buffer = buffer.slice(buffer.indexOf('\\n') + 1);
    process.stdout.write(JSON.stringify({ ok: false, error: ${errorJson} }) + '\\n');
  }
});
`],
      cwd: process.cwd(),
      moduleName: 'numeric',
      label: 'unit malformed business error',
      security: { subprocessNoShell: true, maxSubprocessBuffer: 1024 },
      deadline: fixturePersistentDeadline(),
    });

    try {
      await assert.rejects(
        () => invoker.invoke('malformed', new Uint8Array()),
        /响应异常/,
      );
      await assert.rejects(() => invoker.invoke('after-malformed', new Uint8Array()), /响应异常|已关闭/);
    } finally {
      await invoker.close();
    }
  }
});

test('createPersistentSubprocessJsonInvoker 按同一 stdout chunk 的顺序分发并发响应', async () => {
  const invoker = createPersistentSubprocessJsonInvoker({
    executable: process.execPath,
    args: ['-e', `
let buffer = '';
const requests = [];
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  while (buffer.includes('\\n')) {
    const index = buffer.indexOf('\\n');
    const request = JSON.parse(buffer.slice(0, index));
    buffer = buffer.slice(index + 1);
    requests.push(request);
  }
  if (requests.length === 2) {
    process.stdout.write(requests.map((request, index) => JSON.stringify({
      ok: true,
      value: { index, method: request.method },
    })).join('\\n') + '\\n');
  }
});
`],
    cwd: process.cwd(),
    moduleName: 'numeric',
    label: 'unit persistent fifo',
    security: { subprocessNoShell: true, maxSubprocessBuffer: 1024 },
    deadline: fixturePersistentDeadline(),
  });

  try {
    const first = invoker.invoke('first', new Uint8Array());
    const second = invoker.invoke('second', new Uint8Array());
    assert.deepEqual(await Promise.all([first, second]), [
      { index: 0, method: 'first' },
      { index: 1, method: 'second' },
    ]);
  } finally {
    await invoker.close();
  }
});

test('createPersistentSubprocessJsonInvoker 支持跨 data chunk 的 partial JSON-line', async () => {
  const invoker = createPersistentSubprocessJsonInvoker({
    executable: process.execPath,
    args: ['-e', `
process.stdin.once('data', () => {
  process.stdout.write('{"ok":true,"json":"par');
  setTimeout(() => process.stdout.write('tial"}\\n'), 10);
});
`],
    cwd: process.cwd(),
    moduleName: 'numeric',
    label: 'unit persistent partial line',
    security: { subprocessNoShell: true, maxSubprocessBuffer: 1024 },
    deadline: fixturePersistentDeadline(),
  });

  try {
    assert.equal(await invoker.invoke('partial', new Uint8Array()), 'partial');
  } finally {
    await invoker.close();
  }
});

test('createPersistentSubprocessJsonInvoker 严格拒绝跨 data chunk 的非法 UTF-8 stdout', async () => {
  const invoker = createPersistentSubprocessJsonInvoker({
    executable: process.execPath,
    args: ['-e', `
process.stdin.once('data', () => {
  process.stdout.write(Buffer.from('{"ok":true,"json":"', 'utf8'));
  setTimeout(() => process.stdout.write(
    Buffer.from([0xe2, 0x28, 0xa1, 0x22, 0x7d, 0x0a]),
    () => process.exit(0),
  ), 10);
});
`],
    cwd: process.cwd(),
    moduleName: 'numeric',
    label: 'unit persistent invalid utf8 stdout',
    security: { subprocessNoShell: true, maxSubprocessBuffer: 1024 },
    deadline: fixturePersistentDeadline(),
  });

  try {
    let firstError;
    await assert.rejects(invoker.invoke('invalid-utf8', new Uint8Array()), (error) => {
      firstError = error;
      return /非法 UTF-8/.test(error.message);
    });
    await assert.rejects(
      () => invoker.invoke('after-invalid-utf8', new Uint8Array()),
      (error) => error === firstError,
    );
  } finally {
    await invoker.close();
  }
});

test('createPersistentSubprocessJsonInvoker 对非法 JSON-line fail-closed', async () => {
  const invoker = createPersistentSubprocessJsonInvoker({
    executable: process.execPath,
    args: ['-e', `process.stdin.once('data', () => process.stdout.write('not-json\\n'));`],
    cwd: process.cwd(),
    moduleName: 'numeric',
    label: 'unit persistent invalid json',
    security: { subprocessNoShell: true, maxSubprocessBuffer: 1024 },
    deadline: fixturePersistentDeadline(),
  });

  try {
    let firstError;
    await assert.rejects(invoker.invoke('invalid', new Uint8Array()), (error) => {
      firstError = error;
      return /输出非 JSON/.test(error.message);
    });
    await assert.rejects(
      () => invoker.invoke('after-invalid', new Uint8Array()),
      (error) => error === firstError,
    );
  } finally {
    await invoker.close();
  }
});

test('createPersistentSubprocessJsonInvoker 对无对应请求的响应 fail-closed', async () => {
  const invoker = createPersistentSubprocessJsonInvoker({
    executable: process.execPath,
    args: ['-e', `process.stdin.once('data', () => process.stdout.write(
      '{"ok":true,"json":"first"}\\n{"ok":true,"json":"extra"}\\n',
    ));`],
    cwd: process.cwd(),
    moduleName: 'numeric',
    label: 'unit persistent unmatched response',
    security: { subprocessNoShell: true, maxSubprocessBuffer: 1024 },
    deadline: fixturePersistentDeadline(),
  });

  try {
    let firstError;
    await assert.rejects(invoker.invoke('unmatched', new Uint8Array()), (error) => {
      firstError = error;
      return /没有对应请求/.test(error.message);
    });
    await assert.rejects(
      () => invoker.invoke('after-unmatched', new Uint8Array()),
      (error) => error === firstError,
    );
  } finally {
    await invoker.close();
  }
});

test('createPersistentSubprocessJsonInvoker 的 close timeout 有界且后续调用关闭', async () => {
  const invoker = createPersistentSubprocessJsonInvoker({
    executable: process.execPath,
    args: ['-e', 'process.stdin.resume(); setInterval(() => {}, 1000);'],
    cwd: process.cwd(),
    moduleName: 'numeric',
    label: 'unit persistent close timeout',
    security: { subprocessNoShell: true, maxSubprocessBuffer: 1024 },
    deadline: Date.now() + 250,
  });

  const startedAt = Date.now();
  await invoker.close();
  assert.ok(Date.now() - startedAt < 2000, 'close 必须在有界 deadline 内结束');
  await assert.rejects(() => invoker.invoke('after-close', new Uint8Array()), /已关闭/);
});

test('createPersistentSubprocessJsonInvoker 在全局 deadline 内拒绝并异步清理 timeout', async () => {
  const invoker = createPersistentSubprocessJsonInvoker({
    executable: process.execPath,
    args: ['-e', 'process.stdin.resume(); setInterval(() => {}, 1000);'],
    cwd: process.cwd(),
    moduleName: 'numeric',
    label: 'unit persistent deadline timeout',
    security: { subprocessNoShell: true, maxSubprocessBuffer: 1024 },
    deadline: Date.now() + 50,
  });

  try {
    const startedAt = Date.now();
    let timeoutError;
    const first = invoker.invoke('timeout-first', new Uint8Array());
    const second = invoker.invoke('timeout-second', new Uint8Array());
    await assert.rejects(first, (error) => {
      timeoutError = error;
      return /超过全局 deadline/.test(error.message);
    });
    await assert.rejects(second, (error) => error === timeoutError);
    assert.ok(
      Date.now() - startedAt < 250,
      'timeout 公共调用必须在 deadline 后的有界短窗口内拒绝，不能同步等待 taskkill',
    );
    await assert.rejects(
      () => invoker.invoke('after-timeout', new Uint8Array()),
      (error) => error === timeoutError || /已关闭|超过全局 deadline/.test(error.message),
    );
    const cleanup = await invoker.close();
    assert.equal(cleanup?.state, 'closed');
    assert.equal(cleanup?.childClosed, true);
    assert.equal(cleanup?.pending, 0);
    const repeatedCleanup = await invoker.close();
    assert.deepEqual(repeatedCleanup, cleanup);
  } finally {
    await invoker.close();
  }
});

test('createPersistentSubprocessJsonInvoker 聚合跨 data chunk 的 stderr UTF-8 诊断', async () => {
  const invoker = createPersistentSubprocessJsonInvoker({
    executable: process.execPath,
    args: ['-e', `
process.stdin.once('data', () => {
  process.stderr.write(Buffer.from([0xe7]));
  setTimeout(() => process.stderr.write(
    Buffer.from([0x95, 0x8c]),
    () => process.exit(7),
  ), 10);
});
`],
    cwd: process.cwd(),
    moduleName: 'numeric',
    label: 'unit persistent stderr utf8',
    security: { subprocessNoShell: true, maxSubprocessBuffer: 1024 },
    deadline: fixturePersistentDeadline(),
  });

  try {
    await assert.rejects(
      () => invoker.invoke('stderr-utf8', new Uint8Array()),
      (error) => error.message.includes('界') && !error.message.includes('\uFFFD'),
    );
  } finally {
    await invoker.close();
  }
});

test('createPersistentSubprocessJsonInvoker 对跨 data chunk 的非法 stderr UTF-8 fail-closed', async () => {
  const invoker = createPersistentSubprocessJsonInvoker({
    executable: process.execPath,
    args: ['-e', `
process.stdin.once('data', () => {
  process.stderr.write(Buffer.from([0xe2]));
  setTimeout(() => {
    process.stderr.write(Buffer.from([0x28]));
    process.stdout.write('{"ok":true,"value":"unexpected"}\\n{"ok":true,"value":"unexpected"}\\n');
  }, 10);
});
`],
    cwd: process.cwd(),
    moduleName: 'numeric',
    label: 'unit persistent invalid stderr utf8',
    security: { subprocessNoShell: true, maxSubprocessBuffer: 1024 },
    deadline: fixturePersistentDeadline(),
  });

  try {
    const first = invoker.invoke('invalid-stderr-first', new Uint8Array());
    const second = invoker.invoke('invalid-stderr-second', new Uint8Array());
    let firstError;
    await assert.rejects(first, (error) => {
      firstError = error;
      return /stderr.*非法 UTF-8/.test(error.message) && !error.message.includes('\uFFFD');
    });
    await assert.rejects(second, (error) => error === firstError);
    await assert.rejects(() => invoker.invoke('after-invalid-stderr', new Uint8Array()), (error) => error === firstError);
  } finally {
    await invoker.close();
  }
});

test('spawnSubprocessJsonInvoke 将 BigInt 编码为 typed tag', () => {
  const typedInput = {
    kind: TYPED_ARGS_KIND,
    names: ['unsigned', 'signed'],
    values: [18446744073709551615n, -9223372036854775808n],
    descriptors: [{ type: 'uint64' }, { type: 'int64' }],
    namedTypes: {},
    named: {
      unsigned: 18446744073709551615n,
      signed: -9223372036854775808n,
    },
  };

  const result = spawnSubprocessJsonInvoke({
    executable: process.execPath,
    args: ['-e', echoRequestScript],
    method: 'typedIntegers',
    inputBytes: typedInput,
    cwd: process.cwd(),
    moduleName: 'numeric',
    label: 'unit subprocess bigint',
  });

  assert.deepEqual(JSON.parse(result).args, [
    { $ofslU64: '18446744073709551615' },
    { $ofslI64: '-9223372036854775808' },
  ]);
});

test('spawnSubprocessJsonInvoke 按 v2 named type descriptor 递归编码全部 int64/uint64 carrier', () => {
  const timeIdl = loadModuleIdl(process.cwd(), 'ofsl/idl/time/time.json').raw;
  const functions = timeIdl.services.Time.functions;
  const cases = [
    {
      label: 'Duration 参数',
      descriptor: functions.durationNormalize.params[0].type,
      value: { seconds: -1n, nanoseconds: 999999999 },
      expected: { seconds: { $ofslI64: '-1' }, nanoseconds: 999999999 },
    },
    {
      label: 'Instant 参数',
      descriptor: functions.instantCompare.params[0].type,
      value: { kind: 1, seconds: 7n, nanoseconds: 11, domainHi: 0n, domainLo: 9n },
      expected: { kind: 1, seconds: { $ofslI64: '7' }, nanoseconds: 11, domainHi: { $ofslU64: '0' }, domainLo: { $ofslU64: '9' } },
    },
    {
      label: 'ClockInfo 返回类型',
      descriptor: functions.clockGetInfo.returns,
      value: { supported: true, resolution: { seconds: 1n, nanoseconds: 0 }, version: 42n },
      expected: { supported: true, resolution: { seconds: { $ofslI64: '1' }, nanoseconds: 0 }, version: { $ofslU64: '42' } },
    },
  ];

  for (const item of cases) {
    const result = spawnSubprocessJsonInvoke({
      executable: process.execPath,
      args: ['-e', echoRequestScript],
      method: 'typedV2Descriptor',
      inputBytes: {
        kind: TYPED_ARGS_KIND,
        names: ['value'],
        values: [item.value],
        descriptors: [item.descriptor],
        namedTypes: timeIdl.types,
        named: { value: item.value },
      },
      cwd: process.cwd(),
      moduleName: 'time',
      label: `unit subprocess ${item.label}`,
    });
    assert.deepEqual(JSON.parse(result).args, [item.expected], `${item.label} 必须保留 IDL 声明的 64 位 carrier`);
  }
});

test('spawnSubprocessJsonInvoke 递归解析 optional named struct 内的 int64/uint64 carrier', () => {
  const descriptor = {
    type: 'optional',
    item: { type: 'NestedIntegerEnvelope' },
  };
  const namedTypes = {
    NestedIntegerEnvelope: {
      kind: 'struct',
      fields: [
        { name: 'unsigned', type: { type: 'uint64' } },
        { name: 'signed', type: { type: 'int64' } },
      ],
    },
  };
  const result = spawnSubprocessJsonInvoke({
    executable: process.execPath,
    args: ['-e', echoRequestScript],
    method: 'optionalNestedIntegers',
    inputBytes: {
      kind: TYPED_ARGS_KIND,
      names: ['value', 'empty'],
      values: [
        { unsigned: 18446744073709551615n, signed: -9223372036854775808n },
        null,
      ],
      descriptors: [descriptor, descriptor],
      namedTypes,
      named: {},
    },
    cwd: process.cwd(),
    moduleName: 'typed_fixture',
    label: 'unit subprocess optional nested descriptor',
  });

  assert.deepEqual(JSON.parse(result).args, [
    {
      unsigned: { $ofslU64: '18446744073709551615' },
      signed: { $ofslI64: '-9223372036854775808' },
    },
    null,
  ]);
});

test('spawnSubprocessJsonInvoke 保持同步 spawnSync maxBuffer fail-closed', () => {
  assert.throws(
    () => spawnSubprocessJsonInvoke({
      executable: process.execPath,
      args: ['-e', "process.stdout.write('x'.repeat(1024));"],
      method: 'overflow',
      inputBytes: new Uint8Array(),
      cwd: process.cwd(),
      moduleName: 'numeric',
      label: 'unit sync max buffer',
      security: { subprocessNoShell: true, maxSubprocessBuffer: 32 },
    }),
    /子进程失败/,
  );
});

test('spawnSubprocessJsonInvoke 的非零退出诊断必须绑定 vector 且有界保留 stdout/stderr', () => {
  assert.throws(
    () => spawnSubprocessJsonInvoke({
      executable: process.execPath,
      args: ['-e', "process.stdout.write('o'.repeat(5000)); process.stderr.write('driver-stderr'); process.exit(1);"],
      method: 'negative',
      inputBytes: new Uint8Array(),
      cwd: process.cwd(),
      moduleName: 'crypto',
      label: 'cpp matrix',
      vector: { id: 'unsupported-curve' },
    }),
    (error) => {
      assert.match(error.message, /cpp matrix vector=unsupported-curve 子进程失败 \(1\)/);
      assert.match(error.message, /stdout: o+/);
      assert.match(error.message, /\[truncated\]/);
      assert.match(error.message, /stderr: driver-stderr/);
      assert.ok(error.message.length < 4300, '非零退出诊断必须有界');
      return true;
    },
  );
});

test('parseSubprocessJsonResponse 解码 typed value envelope', () => {
  const result = parseSubprocessJsonResponse({
    stdout: `${JSON.stringify({
      ok: true,
      value: {
        unsigned: { $ofslU64: '18446744073709551615' },
        signed: { $ofslI64: '-1' },
        payload: { $ofslBytesHex: '00ff' },
      },
    })}\n`,
    stderr: '',
    status: 0,
    moduleName: 'numeric',
    label: 'unit typed response',
  });

  assert.equal(result.unsigned, 18446744073709551615n);
  assert.equal(result.signed, -1n);
  assert.equal(bytesToHex(result.payload), '00ff');
});

test('parseSubprocessJsonResponse 保持合法 value/json/bytes success envelope', () => {
  assert.deepEqual(parseSubprocessJsonResponse({
    stdout: '{"ok":true,"value":{"kind":"value"}}\n',
    stderr: '',
    status: 0,
    moduleName: 'numeric',
    label: 'unit canonical value',
  }), { kind: 'value' });
  assert.equal(parseSubprocessJsonResponse({
    stdout: '{"ok":true,"json":"json-payload"}\n',
    stderr: '',
    status: 0,
    moduleName: 'numeric',
    label: 'unit canonical json',
  }), 'json-payload');
  assert.equal(bytesToHex(parseSubprocessJsonResponse({
    stdout: '{"ok":true,"bytes":"00ff"}\n',
    stderr: '',
    status: 0,
    moduleName: 'numeric',
    label: 'unit canonical bytes',
  })), '00ff');
});

test('createPersistentSubprocessJsonInvoker 拒绝冲突多 payload 与未知 success 字段并关闭协议', async () => {
  const invalidEnvelopes = [
    { ok: true, json: 'json-payload', bytes: '00ff' },
    { ok: true, value: 'value-payload', json: 'json-payload' },
    { ok: true, value: 'value-payload', bytes: '00ff' },
    { ok: true, json: 'json-payload', metadata: 'unknown' },
  ];

  for (const envelope of invalidEnvelopes) {
    const responseLine = `${JSON.stringify(envelope)}\n`;
    const invoker = createPersistentSubprocessJsonInvoker({
      executable: process.execPath,
      args: ['-e', `process.stdin.once('data', () => process.stdout.write(${JSON.stringify(responseLine)}));`],
      cwd: process.cwd(),
      moduleName: 'numeric',
      label: 'unit invalid success envelope',
      security: { subprocessNoShell: true, maxSubprocessBuffer: 1024 },
      deadline: fixturePersistentDeadline(),
    });

    try {
      let firstError;
      await assert.rejects(invoker.invoke('invalid-success-envelope', new Uint8Array()), (error) => {
        firstError = error;
        return /响应异常/.test(error.message);
      });
      await assert.rejects(
        () => invoker.invoke('after-invalid-success-envelope', new Uint8Array()),
        (error) => error === firstError,
      );
    } finally {
      await invoker.close();
    }
  }
});

test('parseSubprocessJsonResponse 拒绝额外空 JSON-line', () => {
  assert.throws(
    () => parseSubprocessJsonResponse({
      stdout: '{"ok":true,"json":null}\n\n',
      stderr: '',
      status: 0,
      moduleName: 'numeric',
      label: 'unit strict stdout',
    }),
    /恰好包含一条 JSON-line/,
  );
});

test('createPersistentSubprocessJsonInvoker 在首次响应中拒绝尾随空 JSON-line', async () => {
  const invoker = createPersistentSubprocessJsonInvoker({
    executable: process.execPath,
    args: ['-e', `process.stdin.on('data', () => process.stdout.write('{"ok":true,"json":null}\\n\\n'));`],
    cwd: process.cwd(),
    moduleName: 'numeric',
    label: 'unit persistent strict stdout',
    deadline: fixturePersistentDeadline(),
  });

  try {
    await assert.rejects(
      () => invoker.invoke('probe', new Uint8Array()),
      /stdout 不得包含空 JSON-line/,
    );
  } finally {
    await invoker.close();
  }
});
