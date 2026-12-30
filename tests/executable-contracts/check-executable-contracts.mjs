// 可执行契约测试（= npm test）：固定两组隔离门禁成对调度，Linux 的 VerifyIR/Numeric 按顺序执行，其余脚本按原顺序运行并断言退出码为 0。
// 把「schema 校验、VerifyIR 规则一致性、错误码注册表一致性、Generator 模板契约」这些门禁
// 统一封装为 node:test 用例，作为发布前可执行契约的回归基线；任一门禁失败则对应用例失败并打印其 stdout/stderr。
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { performance } from 'node:perf_hooks';

const commands = [
  {
    name: 'schema validator accepts executable contract inputs',
    args: [
      'scripts/schema/validate-ofsl-schemas.mjs',
      'ofsl/registry/verify-ir-rules.json',
      'ofsl/registry/errors.json',
      'generator/src/idlc-schema-map.json',
    ],
  },
  {
    name: 'schema keyword coverage regression check',
    args: ['tests/executable-contracts/checkSchemaKeywordCoverage.mjs'],
  },
  {
    name: 'VerifyIR rule registry consistency checker passes',
    args: ['scripts/quality/check-verify-ir-rules.mjs'],
  },
  {
    name: 'VerifyIR rule implementation coverage execution tests pass',
    args: ['tests/executable-contracts/checkVerifyIrExecution.mjs'],
  },
  {
    name: 'error registry consistency checker passes',
    args: ['scripts/quality/check-error-registry.mjs'],
  },
  {
    name: 'package metadata checker passes',
    args: ['scripts/quality/check-package-metadata.mjs'],
  },
  {
    name: 'npm script values are unique',
    args: ['tests/executable-contracts/checkNpmScriptUniqueness.mjs'],
  },
  {
    name: 'generator template contract checker passes',
    args: ['scripts/generator/check-template-contracts.mjs'],
  },
  {
    name: '现役 TS SDK 的 TypeScript 正式版本声明通过',
    args: ['--test', 'tests/generator/tsSdkPackageTypescriptVersion.test.mjs'],
  },
  {
    name: 'Windows Native v2 DEF/header/WASM export surface passes',
    args: ['--test', 'tests/generator/nativeExportSurface.test.mjs'],
  },
  {
    name: 'active/frozen SDK default policy passes',
    args: ['--test', 'tests/build/frozen-sdk-policy.test.mjs'],
  },
  {
    name: 'OFSTD reserved foundation and SDK composition manifest passes',
    args: ['tests/executable-contracts/checkOfstdManifest.mjs'],
  },
  {
    name: 'OFSTD Numeric/Math/Binary generated artifacts pass',
    args: ['tests/executable-contracts/checkOfstdNumericArtifacts.mjs'],
    // v2.20 拆包后 check:generator 渲染 51 模块 / 2,264 产物，并发负载下放宽单命令预算至 360 秒。
    timeoutMs: 360_000,
  },
  {
    name: 'OFSTD Memory generated artifacts pass',
    args: ['tests/executable-contracts/checkOfstdMemoryArtifacts.mjs'],
  },
  {
    name: 'OFSTD Foundation generated artifacts pass',
    args: ['tests/executable-contracts/checkOfstdFoundationArtifacts.mjs'],
  },
  {
    name: 'OFSTD Foundation IDL projection closure passes',
    args: ['tests/executable-contracts/checkOfstdFoundationProjection.mjs'],
  },
  {
    name: 'matrix typed IO framework contract passes',
    args: ['--test', 'tests/framework/matrix-typed-io.test.mjs', 'tests/framework/matrixRunnerOfstdForward.test.mjs'],
  },
  {
    name: 'subprocess JSON typed args protocol contract passes',
    args: ['--test', 'tests/framework/subprocess-json.test.mjs', 'tests/framework/subprocess-startup-ready.test.mjs'],
  },
  {
    name: 'filesystem matrix artifact preflight contract passes',
    args: ['--test', 'tests/modules/filesystem/check-matrix-build-order.test.mjs'],
  },
  {
    name: 'current Generator scope rejects historical schema 1.x inputs',
    args: ['--test', 'tests/generator/currentIdlGenerationScope.test.mjs'],
  },
  {
    name: 'current-schema v2 active composite public TS SDK/runtime-adapter contract passes',
    args: ['tests/executable-contracts/checkActiveCompositePublicSdkRuntime.mjs'],
    // 组合中的每个 Compiler/Generator/tsc 调用已有独立30秒预算，不再限制组合总时长。
    timeoutMs: null,
  },
  {
    name: 'SDK package runner supports npm / npx on shell:false',
    args: ['tests/executable-contracts/checkSdkPackagesShell.mjs'],
  },
];

const MAX_SUBPROCESS_OUTPUT_BYTES = 1024 * 1024;
const COMMAND_TIMEOUT_MS = 90_000;
const PARALLEL_PAIR_SELECTORS = [
  [
    ['tests/executable-contracts/checkVerifyIrExecution.mjs'],
    ['tests/executable-contracts/checkOfstdNumericArtifacts.mjs'],
  ],
  [
    ['--test', 'tests/framework/subprocess-json.test.mjs', 'tests/framework/subprocess-startup-ready.test.mjs'],
    ['tests/executable-contracts/checkActiveCompositePublicSdkRuntime.mjs'],
  ],
];
const parallelPairs = findParallelPairs(commands);
const executeCommand = createCommandExecutor(commands, parallelPairs);

test('独立契约命令停滞时在局部预算内失败并等待子进程关闭', async () => {
  const delayed = { name: '局部超时夹具', timeoutMs: 150,
    args: ['-e', 'setTimeout(() => process.exit(0), 1500);'] };
  const sync = runCommandSync(delayed);
  assert.equal(sync.error?.code, 'ETIMEDOUT');
  const pair = await runHotspotPair(delayed, { ...delayed, name: '第二局部超时夹具' });
  for (const result of pair) {
    assert.equal(result.error?.code, 'ETIMEDOUT');
    assert.ok(result.closedAt >= result.startedAt, '超时结果仍须等待真实close');
  }
});

test('连续契约单元累计超出局部预算仍各自成功', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const command = { name: '独立成功夹具', timeoutMs: 1000, args: [] };
  const started = Date.now();
  let kills = 0;
  const spawnFixture = () => {
    const child = new EventEmitter();
    child.pid = 1;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => { kills += 1; child.emit('close', null, 'SIGTERM'); return true; };
    queueMicrotask(() => child.emit('spawn'));
    setTimeout(() => { child.stdout.end('完成'); child.emit('close', 0, null); }, 650);
    return child;
  };
  for (let index = 0; index < 2; index += 1) {
    const pending = runCommandAsync(command, spawnFixture);
    await Promise.resolve();
    t.mock.timers.tick(650);
    const result = await pending;
    assert.equal(result.error, null);
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '完成');
  }
  assert.ok(Date.now() - started > command.timeoutMs, '组合不共享累计截止');
  t.mock.timers.tick(1000);
  assert.equal(kills, 0, '成功close后必须清除该单元的计时器');
});

await test('执行契约 runner 两个固定 pair 各自重叠并等待全部关闭', async () => {
  const fixtures = [
    { name: 'runner fixture before', args: ['-e', "process.stdout.write('before\\n');"] },
    {
      name: 'runner fixture pair one first',
      args: ['-e', "process.stdout.write('pair one first stdout'); process.stderr.write('pair one first stderr'); setTimeout(() => process.exit(7), 120);"],
    },
    { name: 'runner fixture between pair one commands', args: ['-e', "process.stdout.write('between one commands\\n');"] },
    { name: 'runner fixture pair one second', args: ['-e', "setTimeout(() => process.stdout.write('pair one second stdout'), 120);"] },
    { name: 'runner fixture between pairs', args: ['-e', "process.stdout.write('between pairs\\n');"] },
    { name: 'runner fixture pair two first', args: ['-e', "process.stdout.write('pair two first stdout'); setTimeout(() => process.stdout.write(' done'), 80);"] },
    { name: 'runner fixture between pair two commands', args: ['-e', "process.stdout.write('between two commands\\n');"] },
    { name: 'runner fixture pair two second', args: ['-e', "setTimeout(() => process.stdout.write('pair two second stdout'), 80);"] },
    { name: 'runner fixture after pairs', args: ['-e', "process.stdout.write('after pairs\\n');"] },
  ];
  const fixturePairs = [[fixtures[1], fixtures[3]], [fixtures[5], fixtures[7]]];
  const runFixture = createCommandExecutor(fixtures, fixturePairs);
  const results = new Map();

  for (const command of fixtures) results.set(command, await runFixture(command));

  const [firstPair, secondPair] = fixturePairs.map((pair) => pair.map((command) => results.get(command)));
  const [first, second] = firstPair;
  const [third, fourth] = secondPair;
  const before = results.get(fixtures[0]);
  const betweenFirst = results.get(fixtures[2]);
  const betweenPairs = results.get(fixtures[4]);
  const betweenSecond = results.get(fixtures[6]);
  const after = results.get(fixtures[8]);
  const firstPairStart = Math.min(first.startedAt, second.startedAt);
  const firstPairClose = Math.max(first.closedAt, second.closedAt);
  const secondPairStart = Math.min(third.startedAt, fourth.startedAt);
  const secondPairClose = Math.max(third.closedAt, fourth.closedAt);

  assert.equal(first.status, 7);
  assert.equal(second.status, 0);
  assert.equal(first.stdout, 'pair one first stdout');
  assert.equal(first.stderr, 'pair one first stderr');
  assert.equal(second.stdout, 'pair one second stdout');
  assert.equal(third.status, 0);
  assert.equal(fourth.status, 0);
  assert.equal(third.stdout, 'pair two first stdout done');
  assert.equal(fourth.stdout, 'pair two second stdout');
  assert.match(formatCommandFailure(fixturePairs[0][0], first), /exitCode=7/);
  assert.match(formatCommandFailure(fixturePairs[0][0], first), /pair one first stdout/);
  assert.ok(first.startedAt < second.closedAt && second.startedAt < first.closedAt,
    '第一组隔离 fixture 子进程必须真实重叠');
  assert.ok(third.startedAt < fourth.closedAt && fourth.startedAt < third.closedAt,
    '第二组隔离 fixture 子进程必须真实重叠');
  assert.ok(before.closedAt <= firstPairStart, '前置串行命令必须在第一组启动前结束');
  assert.ok(betweenFirst.startedAt >= firstPairClose, '第一组内部串行命令必须等待第一组全部关闭');
  assert.ok(betweenPairs.startedAt >= betweenFirst.closedAt && betweenPairs.closedAt <= secondPairStart,
    '两组 pair 之间的命令必须串行且不与 pair 重叠');
  assert.ok(betweenSecond.startedAt >= secondPairClose, '第二组内部串行命令必须等待第二组全部关闭');
  assert.ok(after.startedAt >= betweenSecond.closedAt, '后置串行命令必须保持原序');
  assert.ok(firstPairClose <= secondPairStart, '两组 pair 不得相互重叠');
  assert.equal(maxActiveProcesses([...results.values()]), 2, '执行器最多只能重叠两个进程');
  assert.throws(() => createCommandExecutor(fixtures, [[fixturePairs[0][0]], fixturePairs[1]]), /每组必须恰好包含两个不同/);
  assert.throws(() => createCommandExecutor(fixtures, [[fixturePairs[0][0], fixturePairs[0][0]], fixturePairs[1]]), /每组必须恰好包含两个不同/);
  assert.throws(() => createCommandExecutor(fixtures, [fixturePairs[0], [fixtures[3], fixturePairs[1][1]]]), /不得跨组重用命令/);
  assert.throws(() => createCommandExecutor(fixtures, [...fixturePairs].reverse()), /pair 组必须按命令顺序且不可交错/);
  assert.throws(() => findParallelPairs(commands.filter((command) => command !== parallelPairs[0][0])), /selector 必须恰好匹配一项/);
  assert.throws(() => findParallelPairs([...commands, parallelPairs[0][0]]), /selector 必须恰好匹配一项/);
  assert.throws(() => findParallelPairs(commands, [
    PARALLEL_PAIR_SELECTORS[0],
    [PARALLEL_PAIR_SELECTORS[0][1], PARALLEL_PAIR_SELECTORS[1][1]],
  ]), /不得跨组重用命令/);
  assert.throws(() => findParallelPairs(commands, [
    [PARALLEL_PAIR_SELECTORS[0][1], PARALLEL_PAIR_SELECTORS[0][0]],
    PARALLEL_PAIR_SELECTORS[1],
  ]), /pair 组必须按命令顺序且不可交错/);
  assert.throws(() => findParallelPairs(commands, [...PARALLEL_PAIR_SELECTORS].reverse()), /pair 组必须按命令顺序且不可交错/);

  const [launchFailure, launchedSibling] = await runHotspotPair(
    { name: 'runner fixture launch failure', executable: '', args: [] },
    { name: 'runner fixture after launch failure', args: ['-e', "process.stdout.write('launch sibling closed');"] },
  );
  assert.equal(launchFailure.status, null);
  assert.ok(launchFailure.error);
  assert.equal(launchedSibling.status, 0);
  assert.equal(launchedSibling.stdout, 'launch sibling closed');

  const signal = await runCommandAsync(
    { name: 'runner fixture signal', args: [] },
    createSignalFixture,
  );
  assert.equal(signal.status, null);
  assert.equal(signal.signal, 'SIGTERM');
  assert.equal(signal.stdout, 'signal stdout');
  assert.equal(signal.stderr, 'signal stderr');
  assert.match(formatCommandFailure({ name: 'runner fixture signal', args: [] }, signal), /signal=SIGTERM/);

  const overflow = await runCommandAsync(
    { name: 'runner fixture output overflow', args: ['-e', "process.stdout.write('x'.repeat(1024 * 1024 + 32));"] },
  );
  assert.ok(overflow.error?.message.includes('1 MiB'));
  assert.ok(Buffer.byteLength(overflow.stdout, 'utf8') <= MAX_SUBPROCESS_OUTPUT_BYTES);
});

for (const command of commands) {
  await test(command.name, async (t) => {
    const result = await executeCommand(command);
    const completedPair = executeCommand.completedPairFor(command);
    if (completedPair) {
      const timings = completedPair.map(({ command: pairedCommand, result: pairedResult }) => ({
        name: pairedCommand.name,
        startedAt: pairedResult.startedAt,
        closedAt: pairedResult.closedAt,
        status: pairedResult.status,
        signal: pairedResult.signal,
      }));
      t.diagnostic(`固定 pair 子进程时序：${JSON.stringify(timings)}`);
      if (
        isLinuxSequentialPair(completedPair.map(({ command: pairedCommand }) => pairedCommand))
        && timings.every(({ startedAt }) => Number.isFinite(startedAt))
      ) {
        assert.ok(timings[1].startedAt >= timings[0].closedAt, 'Linux 固定 pair 须等首个子进程关闭后再启动第二个子进程');
      }
    }
    assert.equal(
      result.status === 0 && result.signal === null && !result.error,
      true,
      formatCommandFailure(command, result),
    );
  });
}

function findParallelPairs(commandList, selectors = PARALLEL_PAIR_SELECTORS) {
  if (!Array.isArray(selectors) || selectors.length !== 2) {
    throw new Error('runner 必须配置恰好两个固定并行 pair');
  }
  const pairs = selectors.map((selectorPair) => {
    if (!Array.isArray(selectorPair) || selectorPair.length !== 2) {
      throw new Error('runner 每组 selector 必须恰好包含两个不同命令');
    }
    return selectorPair.map((selector) => {
      const matches = commandList.filter((command) => sameArgs(command.args, selector));
      if (matches.length !== 1) {
        throw new Error(`runner selector 必须恰好匹配一项：${selector.join(' ')}`);
      }
      return matches[0];
    });
  });
  return validateParallelPairs(commandList, pairs);
}

function sameArgs(left, right) {
  return left.length === right.length && left.every((argument, index) => argument === right[index]);
}

function isLinuxSequentialPair(pair) {
  return process.platform === 'linux'
    && pair.length === PARALLEL_PAIR_SELECTORS[0].length
    && pair.every((command, index) => sameArgs(command.args, PARALLEL_PAIR_SELECTORS[0][index]));
}

function validateParallelPairs(commandList, pairs) {
  if (!Array.isArray(pairs) || pairs.length !== 2) {
    throw new Error('runner 必须配置恰好两个固定并行 pair');
  }
  const selected = new Set();
  let previousPairLastIndex = -1;
  for (const pair of pairs) {
    if (
      !Array.isArray(pair)
      || pair.length !== 2
      || pair[0] === pair[1]
      || pair.some((command) => commandList.filter((item) => item === command).length !== 1)
    ) {
      throw new Error('runner 每组必须恰好包含两个不同且唯一的命令');
    }
    if (pair.some((command) => selected.has(command))) {
      throw new Error('runner 并行 pair 不得跨组重用命令');
    }
    pair.forEach((command) => selected.add(command));
    const firstIndex = commandList.indexOf(pair[0]);
    const secondIndex = commandList.indexOf(pair[1]);
    if (firstIndex >= secondIndex || firstIndex <= previousPairLastIndex) {
      throw new Error('runner pair 组必须按命令顺序且不可交错');
    }
    previousPairLastIndex = secondIndex;
  }
  return pairs;
}

function createCommandExecutor(commandList, pairs) {
  const orderedPairs = validateParallelPairs(commandList, pairs);
  const pairByFirstCommand = new Map(orderedPairs.map((pair) => [pair[0], pair]));
  const pairSecondCommands = new Set(orderedPairs.map((pair) => pair[1]));
  const resultsByCommand = new Map();
  const completedPairs = new Map();
  let nextIndex = 0;
  const execute = async (command) => {
    if (commandList[nextIndex] !== command) {
      throw new Error(`runner 命令顺序异常：期望 ${commandList[nextIndex]?.name ?? '无后续命令'}`);
    }
    nextIndex += 1;

    const pair = pairByFirstCommand.get(command);
    if (pair) {
      const results = isLinuxSequentialPair(pair)
        ? [
          await startCommand(pair[0]).catch(createFailureResult),
          await startCommand(pair[1]).catch(createFailureResult),
        ]
        : await runHotspotPair(pair[0], pair[1]);
      resultsByCommand.set(pair[0], results[0]);
      resultsByCommand.set(pair[1], results[1]);
      completedPairs.set(command, pair.map((pairedCommand, index) => ({
        command: pairedCommand,
        result: results[index],
      })));
      return resultsByCommand.get(command);
    }
    if (pairSecondCommands.has(command)) {
      if (!resultsByCommand.has(command)) throw new Error('runner 并行命令缺少已收齐的结果');
      return resultsByCommand.get(command);
    }
    return runCommandSync(command);
  };
  execute.completedPairFor = (command) => completedPairs.get(command) ?? null;
  return execute;
}

async function runHotspotPair(first, second) {
  const settled = await Promise.allSettled([startCommand(first), startCommand(second)]);
  return settled.map((outcome) => outcome.status === 'fulfilled'
    ? outcome.value
    : createFailureResult(outcome.reason));
}

function startCommand(command) {
  try {
    return Promise.resolve(runCommandAsync(command));
  } catch (error) {
    return Promise.reject(error);
  }
}

function runCommandSync(command) {
  const startedAt = performance.now();
  let result;
  try {
    result = spawnSync(process.execPath, command.args, {
      cwd: new URL('../..', import.meta.url),
      encoding: 'utf8',
      shell: false,
      timeout: command.timeoutMs === null ? undefined : command.timeoutMs ?? COMMAND_TIMEOUT_MS,
    });
  } catch (error) {
    return createFailureResult(error, startedAt);
  }
  return {
    status: result.status,
    signal: result.signal ?? null,
    error: result.error ?? null,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    startedAt,
    closedAt: performance.now(),
  };
}

function runCommandAsync(command, spawnProcess = spawn) {
  return new Promise((resolve) => {
    const stdout = { chunks: [], bytes: 0 };
    const stderr = { chunks: [], bytes: 0 };
    let startedAt = null;
    let closedAt = null;
    let processError = null;
    let overflowError = null;
    let overflowKillRequested = false;
    let settled = false;
    let timeoutTimer;
    let child;

    const finish = (status, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      closedAt ??= performance.now();
      resolve({
        status,
        signal: signal ?? null,
        error: overflowError ?? processError,
        stdout: Buffer.concat(stdout.chunks).toString('utf8'),
        stderr: Buffer.concat(stderr.chunks).toString('utf8'),
        startedAt,
        closedAt,
      });
    };

    try {
      child = spawnProcess(command.executable ?? process.execPath, command.args, {
        cwd: new URL('../..', import.meta.url),
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (error) {
      processError = error;
      finish(null, null);
      return;
    }

    const capture = (target, chunk, label) => {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      const remaining = MAX_SUBPROCESS_OUTPUT_BYTES - target.bytes;
      if (bytes.byteLength <= remaining) {
        target.chunks.push(bytes);
        target.bytes += bytes.byteLength;
        return;
      }

      if (remaining > 0) target.chunks.push(bytes.subarray(0, remaining));
      target.bytes = MAX_SUBPROCESS_OUTPUT_BYTES;
      overflowError ??= new Error(`子进程 ${label} 输出超出 1 MiB maxBuffer，已终止并等待关闭`);
      if (!overflowKillRequested) {
        overflowKillRequested = true;
        try {
          child.kill();
        } catch (error) {
          processError ??= error;
        }
      }
    };

    child.stdout?.on('data', (chunk) => capture(stdout, chunk, 'stdout'));
    child.stderr?.on('data', (chunk) => capture(stderr, chunk, 'stderr'));
    child.stdout?.on('error', (error) => { processError ??= error; });
    child.stderr?.on('error', (error) => { processError ??= error; });
    child.once('spawn', () => { startedAt = performance.now(); });
    child.once('error', (error) => {
      processError ??= error;
      if (child.pid == null) finish(null, null);
    });
    child.once('close', (status, signal) => finish(status, signal));
    if (command.timeoutMs !== null) {
      const timeoutMs = command.timeoutMs ?? COMMAND_TIMEOUT_MS;
      timeoutTimer = setTimeout(() => {
        const error = new Error(`${command.name} 单条命令超出 ${timeoutMs}ms 局部预算`);
        error.code = 'ETIMEDOUT';
        processError ??= error;
        try { child.kill(); } catch (killError) { processError ??= killError; }
      }, timeoutMs);
    }
  });
}

function createFailureResult(error, startedAt = null) {
  return {
    status: null,
    signal: null,
    error,
    stdout: '',
    stderr: '',
    startedAt,
    closedAt: performance.now(),
  };
}

function formatCommandFailure(command, result) {
  return [
    `Command failed: node ${command.args.join(' ')}`,
    `exitCode=${result.status}`,
    result.signal ? `signal=${result.signal}` : '',
    result.error ? `error=${result.error.message}` : '',
    result.stdout.trim(),
    result.stderr.trim(),
  ].filter(Boolean).join('\n');
}

function maxActiveProcesses(results) {
  const events = results.flatMap((result) => [
    { time: result.startedAt, delta: 1 },
    { time: result.closedAt, delta: -1 },
  ]).sort((left, right) => left.time - right.time || left.delta - right.delta);
  let active = 0;
  let maximum = 0;
  for (const event of events) {
    active += event.delta;
    maximum = Math.max(maximum, active);
  }
  return maximum;
}

function createSignalFixture() {
  const child = new EventEmitter();
  child.pid = 1;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  queueMicrotask(() => {
    child.emit('spawn');
    child.stdout.write('signal stdout');
    child.stderr.write('signal stderr');
    child.stdout.end();
    child.stderr.end();
    child.emit('close', null, 'SIGTERM');
  });
  return child;
}
