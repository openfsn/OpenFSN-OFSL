import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import childProcess, { spawn } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { buildModuleInstrumentedBinary, compileCppExecutable } from '../../scripts/release/lib/cpp-instrumented-build.mjs';
import { DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS } from '../../scripts/native/native-build-timeout.mjs';
import { runOfstdSanitizerGate } from '../../scripts/release/sanitizerOfstdCpp.mjs';

const repoRoot = resolve('.');
const tempRoot = resolve(repoRoot, 'temp');
mkdirSync(tempRoot, { recursive: true });
const compileFlags = [
  '-std=c++20', '-fexceptions', '-fsanitize=leak', '-fno-omit-frame-pointer',
  '-frounding-math', '-ffp-contract=off', '-O1', '-g', '-DFAKE_COMPILER=1',
];
const linkFlags = [...compileFlags, '-sINITIAL_MEMORY=134217728', '-sEXIT_RUNTIME=1'];

test('剩余编译预算逐TU和link透传，不随下一次调用重置', async (t) => {
  const root = mkdtempSync(join(repoRoot, 'temp', 'bounded-cpp-budget-observation-'));
  writeTempReadme(root, '只控制调度时钟并观察原helper的单次timer参数；真实清树由独立用例验证。');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let clock = 1_000_000;
  let current;
  const observed = [];
  const originalTimer = globalThis.setTimeout;
  const dateMock = t.mock.method(Date, 'now', () => clock);
  const timerMock = t.mock.method(globalThis, 'setTimeout', (callback, delay, ...args) => {
    if (current && current.budget === null) current.budget = delay;
    return originalTimer(callback, delay, ...args);
  });
  const spawnMock = t.mock.method(childProcess, 'spawn', (_command, args) => {
    const sourceIndex = args.indexOf('-c');
    const output = args[args.indexOf('-o') + 1];
    const entry = { phase: sourceIndex < 0 ? 'link' : 'compile',
      source: sourceIndex < 0 ? null : args[sourceIndex + 1], start: clock, budget: null };
    observed.push(entry); current = entry;
    const child = new EventEmitter();
    child.stdout = new PassThrough(); child.stderr = new PassThrough();
    child.exitCode = null; child.signalCode = null; child.unref = () => {};
    queueMicrotask(() => {
      clock = Math.max(clock, entry.start + (entry.phase === 'link' || entry.source === 'e.cpp' ? 1 : 2400));
      mkdirSync(dirname(output), { recursive: true }); writeFileSync(output, entry.phase);
      child.exitCode = 0; child.stdout.end(); child.stderr.end(); child.emit('close', 0, null);
    });
    return child;
  });
  syncBuiltinESMExports();
  let result;
  try {
    result = await compileCppExecutable({ compiler: process.execPath, compileFlags, linkFlags,
      sources: ['a.cpp', 'b.cpp', 'c.cpp', 'd.cpp', 'e.cpp'], outputPath: join(root, 'result.bin'),
      workDir: join(root, 'work'), cwd: root, compileTimeoutMs: 4000, deadline: clock + 20_000 });
  } finally {
    spawnMock.mock.restore(); timerMock.mock.restore(); dateMock.mock.restore(); syncBuiltinESMExports();
  }
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(observed.slice(0, 4).map((entry) => entry.budget), [4000, 4000, 4000, 4000]);
  assert.equal(observed.find((entry) => entry.source === 'e.cpp').budget, 1600, '已用2400ms后，第五TU只能消费余下1600ms');
  assert.equal(observed.find((entry) => entry.phase === 'link').budget, 1599, 'link继续消费同一预算');
});

test('清树持续失败时预算夹具仍回收本次创建的根进程',
  { skip: process.platform !== 'win32' }, async (t) => {
  const root = mkdtempSync(join(repoRoot, 'temp', 'bounded-cpp-owned-fallback-'));
  writeTempReadme(root, '验证测试夹具在清树失败结果后仍按持有的原生进程句柄回收无后代根。');
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const fakeCompiler = join(root, 'fake-compiler.mjs');
  writeFileSync(fakeCompiler, fakeCompilerSource(), 'utf8');
  const originalSpawnSync = childProcess.spawnSync;
  let attempts = 0;
  const taskkillMock = t.mock.method(childProcess, 'spawnSync', (command, args, options) => {
    if (command !== 'taskkill.exe') return originalSpawnSync(command, args, options);
    attempts += 1;
    return { status: null, error: Object.assign(new Error('模拟清树持续超时'), { code: 'ETIMEDOUT' }) };
  });
  syncBuiltinESMExports();
  let roots;
  let result;
  try {
    result = await withOwnedCompilerProcesses(t, fakeCompiler, (owned) => {
      roots = owned;
      return compileCppExecutable({ compiler: process.execPath, prefixArgs: [fakeCompiler],
        compileFlags, linkFlags, sources: ['held.cpp'], outputPath: join(root, 'result.bin'),
        workDir: join(root, 'work'), cwd: root, compileTimeoutMs: 200, deadline: Date.now() + 10_000,
        env: { ...process.env, FAKE_HOLD_SOURCE: '*', FAKE_COMPILER_LOG: join(root, 'commands.jsonl') } });
    });
  } finally { taskkillMock.mock.restore(); syncBuiltinESMExports(); }
  assert.equal(attempts, 3);
  assert.equal(result.code, 'PROCESS_TREE_CLEANUP_FAILED');
  assert.equal(roots.length, 1);
  assert.equal(roots[0].closed, true, '测试结束前必须收到本次根进程的close');
});

test('Windows首次清树status=1不能因根退出而降低残余未知',
  { skip: process.platform !== 'win32' }, async (t) => {
  const root = mkdtempSync(join(repoRoot, 'temp', 'bounded-cpp-close-status-'));
  writeTempReadme(root, '控制根退出/close排队次序核验既有status=1失败语义；不启动或清理任何真实进程。');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const child = new EventEmitter();
  child.pid = Number.MAX_SAFE_INTEGER;
  child.exitCode = null; child.signalCode = null;
  child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.unref = () => {};
  let checks = 0;
  const spawnMock = t.mock.method(childProcess, 'spawn', () => child);
  const syncMock = t.mock.method(childProcess, 'spawnSync', (command, args) => {
    assert.equal(command, 'taskkill.exe');
    assert.equal(Number(args[args.indexOf('/PID') + 1]), child.pid);
    checks += 1;
    child.exitCode = 0;
    queueMicrotask(() => child.emit('close', 0, null));
    return { status: 1, stdout: '', stderr: '模拟非零清树与排队的根close' };
  });
  syncBuiltinESMExports();
  let result;
  try {
    result = await compileCppExecutable({ compiler: process.execPath,
      compileFlags, linkFlags, sources: ['race.cpp'], outputPath: join(root, 'result.bin'),
      workDir: join(root, 'work'), cwd: root, compileTimeoutMs: 20, deadline: Date.now() + 10_000 });
  } finally { syncMock.mock.restore(); spawnMock.mock.restore(); syncBuiltinESMExports(); }
  assert.equal(checks, 1);
  assert.equal(result.code, 'PROCESS_TREE_CLEANUP_FAILED', JSON.stringify(result, null, 2));
  assert.equal(result.cleanupFailures[0].residual, 'unknown');
});

test('有界 C++ 调度按源编译一次、保序链接并清理失败进程树', async (t) => {
  const testRoot = mkdtempSync(join(tempRoot, 'bounded-cpp-build-test-'));
  writeTempReadme(testRoot, '此目录仅承载有界 C++ 编译 helper 的 fake compiler 测试输入和输出。测试结束时只清理本目录。');
  t.after(() => rmSync(testRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

  const fakeCompiler = join(testRoot, 'fake-compiler.mjs');
  writeFileSync(fakeCompiler, fakeCompilerSource(), 'utf8');

  await t.test('最多四个翻译单元并行，所有源只编译一次且按原序链接', async () => {
    const root = join(testRoot, 'success');
    mkdirSync(root, { recursive: true });
    writeTempReadme(root, '此目录承载成功编译、link 参数与源序断言的临时数据。');
    const logPath = join(root, 'commands.jsonl');
    const sources = ['a.cpp', 'b.cpp', 'c.cpp', 'd.cpp', 'e.cpp', 'f.cpp', 'g.cpp'];
    const result = await compileCppExecutable({
      compiler: process.execPath,
      prefixArgs: [fakeCompiler],
      compileFlags,
      linkFlags,
      sources,
      outputPath: join(root, 'result.bin'),
      workDir: join(root, 'work'),
      cwd: root,
      env: { ...process.env, FAKE_COMPILER_LOG: logPath, FAKE_COMPILE_DELAY_MS: '250' },
      deadline: Date.now() + 15_000,
    });

    assert.equal(result.ok, true, result.message);
    assert.equal(result.compileTimeoutMs, DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS);
    const commands = readCommands(logPath);
    const compiles = commands.filter((entry) => entry.phase === 'compile');
    const links = commands.filter((entry) => entry.phase === 'link');
    assert.deepEqual(compiles.map((entry) => entry.source).sort(), [...sources].sort());
    assert.equal(compiles.length, sources.length, '每个源文件必须且只能编译一次');
    assert.equal(links.length, 1, '全部对象只能链接一次');

    const intervals = commands.flatMap((entry) => entry.phase === 'compile'
      ? [{ at: entry.startedAt, delta: 1 }, { at: entry.finishedAt, delta: -1 }]
      : []);
    intervals.sort((left, right) => left.at - right.at || left.delta - right.delta);
    let active = 0;
    let maximum = 0;
    for (const event of intervals) {
      active += event.delta;
      maximum = Math.max(maximum, active);
    }
    assert.ok(maximum >= 2, `编译调度应并发，实际峰值为 ${maximum}`);
    assert.ok(maximum <= 4, `编译调度不得超过 4 个 TU，实际峰值为 ${maximum}`);

    for (const entry of compiles) {
      assertIncludesAll(entry.args, compileFlags);
    }
    const linkArgs = links[0].args;
    assertIncludesAll(linkArgs, linkFlags);
    const linkedObjects = linkArgs.filter((arg) => /tu-\d{3}\.o$/.test(arg));
    assert.equal(linkedObjects.length, sources.length);
    assert.deepEqual(linkedObjects, sources.map((_, index) => join(result.buildDirectory, `tu-${String(index).padStart(3, '0')}.o`)));
    assert.equal(existsSync(join(result.buildDirectory, 'README.md')), true, '临时编译目录须先有用途说明');
  });

  await t.test('编译预算必须是正安全整数且拒绝时不启动编译', async () => {
    const root = join(testRoot, 'invalid-cap');
    for (const compileTimeoutMs of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '700000', null]) {
      const result = await compileCppExecutable({
        compiler: process.execPath, prefixArgs: [fakeCompiler], compileFlags, linkFlags,
        sources: ['a.cpp'], outputPath: join(root, 'result.bin'), workDir: root,
        cwd: testRoot, deadline: Date.now() + 10_000, compileTimeoutMs,
      });
      assert.equal(result.ok, false, String(compileTimeoutMs));
      assert.equal(result.code, 'INVALID_INPUT');
      assert.match(result.message, /compileTimeoutMs/);
      assert.equal(existsSync(root), false, '参数拒绝不得创建目录或启动编译');
    }
  });

  for (const scenario of [
    { name: '短编译预算限制较长父期限', cap: 300, parent: 10_000, delay: 900, sources: ['a.cpp'], stage: 'compile' },
    { name: '更短父期限优先于编译预算', cap: 10_000, parent: 300, delay: 900, sources: ['a.cpp'], stage: 'compile' },
    { name: '所有 TU 共用一次编译预算', cap: 4000, parent: 20_000, delay: 2400, sources: ['a.cpp', 'b.cpp', 'c.cpp', 'd.cpp', 'e.cpp'], stage: 'compile' },
    { name: '链接继续使用 TU 已消耗的编译预算', cap: 4000, parent: 20_000, delay: 2400, sources: ['a.cpp'], stage: 'link' },
  ]) await t.test(scenario.name, async () => {
    const root = join(testRoot, 'cap-' + scenario.stage + '-' + scenario.cap + '-' + scenario.sources.length + '-' + scenario.parent);
    mkdirSync(root, { recursive: true });
    writeTempReadme(root, '验证整次 TU 编译与链接共用期限，父期限更短时优先。');
    const startedAt = Date.now();
    const result = await withOwnedCompilerProcesses(t, fakeCompiler, () => compileCppExecutable({
      compiler: process.execPath, prefixArgs: [fakeCompiler], compileFlags, linkFlags,
      sources: scenario.sources, outputPath: join(root, 'result.bin'), workDir: join(root, 'work'), cwd: root,
      env: { ...process.env, FAKE_COMPILER_LOG: join(root, 'commands.jsonl'), FAKE_COMPILE_DELAY_MS: String(scenario.delay),
        ...(scenario.stage === 'link' ? { FAKE_HOLD_LINK: '1' } : { FAKE_HOLD_SOURCE: scenario.sources.at(-1) }) },
      deadline: startedAt + scenario.parent, compileTimeoutMs: scenario.cap,
    }));
    assert.equal(result.ok, false);
    assert.equal(result.code, 'ETIMEDOUT', JSON.stringify(result, null, 2));
    assert.equal(result.stage, scenario.stage);
    assert.equal(result.compileTimeoutMs, scenario.cap);
    assert.ok(result.effectiveTimeoutMs <= Math.min(scenario.cap, scenario.parent));
    assert.ok(result.effectiveTimeoutMs > 0);
    assert.ok(result.elapsedMs >= result.effectiveTimeoutMs);
    if (scenario.stage === 'compile') assert.equal(existsSync(join(root, 'result.bin')), false);
  });

  await t.test('翻译单元失败时返回失败且不执行链接', async () => {
    const root = join(testRoot, 'failure');
    mkdirSync(root, { recursive: true });
    writeTempReadme(root, '此目录承载翻译单元失败且禁止链接断言的临时数据。');
    const logPath = join(root, 'commands.jsonl');
    const sources = ['ok-a.cpp', 'fail.cpp', 'ok-c.cpp'];
    const result = await withOwnedCompilerProcesses(t, fakeCompiler, () => compileCppExecutable({
      compiler: process.execPath,
      prefixArgs: [fakeCompiler],
      compileFlags,
      linkFlags,
      sources,
      outputPath: join(root, 'result.bin'),
      workDir: join(root, 'work'),
      cwd: root,
      env: { ...process.env, FAKE_COMPILER_LOG: logPath, FAKE_FAIL_SOURCE: 'fail.cpp', FAKE_COMPILE_DELAY_MS: '20',
        FAKE_HOLD_SOURCE: '*' },
      deadline: Date.now() + 10_000,
    }));

    assert.equal(result.ok, false);
    assert.equal(result.code, 'COMPILER_FAILED', result.output);
    assert.equal(result.source, 'fail.cpp');
    assert.equal(readCommands(logPath).some((entry) => entry.phase === 'link'), false);
  });

  await t.test('编译器成功退出但未生成对象文件时必须失败且不链接', async () => {
    const root = join(testRoot, 'missing-object');
    mkdirSync(root, { recursive: true });
    writeTempReadme(root, '此目录承载编译器未生成对象文件时 fail-closed 的断言。');
    const logPath = join(root, 'commands.jsonl');
    const result = await compileCppExecutable({
      compiler: process.execPath,
      prefixArgs: [fakeCompiler],
      compileFlags,
      linkFlags,
      sources: ['missing.cpp'],
      outputPath: join(root, 'result.bin'),
      workDir: join(root, 'work'),
      cwd: root,
      env: { ...process.env, FAKE_COMPILER_LOG: logPath, FAKE_SKIP_OUTPUT_SOURCE: 'missing.cpp' },
      deadline: Date.now() + 10_000,
    });

    assert.equal(result.ok, false);
    assert.equal(result.code, 'COMPILER_FAILED');
    assert.equal(result.stage, 'compile');
    assert.equal(readCommands(logPath).some((entry) => entry.phase === 'link'), false);
  });

  await t.test('链接器成功退出但未生成最终程序时必须失败', async () => {
    const root = join(testRoot, 'missing-output');
    mkdirSync(root, { recursive: true });
    writeTempReadme(root, '此目录承载链接器未生成最终程序时 fail-closed 的断言。');
    const logPath = join(root, 'commands.jsonl');
    const result = await compileCppExecutable({
      compiler: process.execPath,
      prefixArgs: [fakeCompiler],
      compileFlags,
      linkFlags,
      sources: ['linked.cpp'],
      outputPath: join(root, 'result.bin'),
      workDir: join(root, 'work'),
      cwd: root,
      env: { ...process.env, FAKE_COMPILER_LOG: logPath, FAKE_SKIP_LINK_OUTPUT: '1' },
      deadline: Date.now() + 10_000,
    });

    assert.equal(result.ok, false);
    assert.equal(result.code, 'COMPILER_FAILED');
    assert.equal(result.stage, 'link');
    assert.equal(existsSync(join(root, 'result.bin')), false);
  });

  await t.test('deadline 超时时清理 fake compiler 的全部活跃子进程', async () => {
    const root = join(testRoot, 'timeout');
    mkdirSync(root, { recursive: true });
    writeTempReadme(root, '此目录承载超时进程树 PID 记录和 fake compiler 输出。');
    const logPath = join(root, 'commands.jsonl');
    const pidPrefix = join(root, 'owned');
    const sources = ['hang-a.cpp', 'hang-b.cpp'];
    const originalSpawnSync = childProcess.spawnSync;
    let injectedTimeouts = 0;
    const taskkillMock = process.platform === 'win32' ? t.mock.method(childProcess, 'spawnSync', (command, args, options) => {
      if (command === 'taskkill.exe' && injectedTimeouts === 0) {
        injectedTimeouts += 1;
        return { status: null, error: Object.assign(new Error('模拟实际捕获的 taskkill 5 秒超时'), { code: 'ETIMEDOUT' }) };
      }
      return originalSpawnSync(command, args, options);
    }) : null;
    syncBuiltinESMExports();
    let result;
    try {
      result = await compileCppExecutable({
        compiler: process.execPath,
        prefixArgs: [fakeCompiler],
        compileFlags,
        linkFlags,
        sources,
        outputPath: join(root, 'result.bin'),
        workDir: join(root, 'work'),
        cwd: root,
        env: {
          ...process.env,
          FAKE_COMPILER_LOG: logPath,
          FAKE_HANG_SOURCE: '*',
          FAKE_TREE_PREFIX: pidPrefix,
        },
        deadline: Date.now() + 3_000,
      });
    } finally {
      taskkillMock?.mock.restore();
      syncBuiltinESMExports();
    }

    assert.equal(injectedTimeouts, process.platform === 'win32' ? 1 : 0);
    assert.equal(result.ok, false);
    assert.equal(result.code, 'ETIMEDOUT');
    const pidFiles = sources.flatMap((source) => ['parent', 'child', 'grandchild'].map((name) => `${pidPrefix}.${source}.${name}`));
    assert.deepEqual(pidFiles.filter((path) => !existsSync(path)), [], '超时用 fake compiler 应在 deadline 前记录全部活跃进程树');
    const pids = pidFiles.map((path) => Number(readFileSync(path, 'utf8')));
    assert.ok(pids.every((pid) => Number.isInteger(pid) && pid > 0));
    await waitForExit(pids);
    assert.deepEqual(pids.filter(isProcessAlive), [], '超时后不得残留 fake compiler 子进程');
  });

  if (process.platform === 'win32') await t.test('主编译失败后兄弟清树持续超时必须提升失败并明确残余未知', async () => {
    const root = join(testRoot, 'cleanup-failure');
    mkdirSync(root, { recursive: true });
    writeTempReadme(root, '此目录验证清树持续超时的失败终态，最后按创建身份清理本测试独占树。');
    const pidPrefix = join(root, 'owned');
    const originalSpawnSync = childProcess.spawnSync;
    const originalSpawn = childProcess.spawn;
    let hangProcess;
    const spawnMock = t.mock.method(childProcess, 'spawn', (command, args, options) => {
      const child = originalSpawn(command, args, options);
      if (command === process.execPath && args.includes(fakeCompiler) && args.includes('hang.cpp')) hangProcess = child;
      return child;
    });
    let killAttempts = 0;
    const taskkillMock = t.mock.method(childProcess, 'spawnSync', (command, args, options) => {
      if (command !== 'taskkill.exe') return originalSpawnSync(command, args, options);
      killAttempts += 1;
      return { status: null, error: Object.assign(new Error('模拟持续清树超时'), { code: 'ETIMEDOUT' }) };
    });
    syncBuiltinESMExports();
    let result;
    let compilationError;
    try {
      result = await compileCppExecutable({
        compiler: process.execPath, prefixArgs: [fakeCompiler], compileFlags, linkFlags,
        sources: ['bad.cpp', 'hang.cpp'], outputPath: join(root, 'result.bin'), workDir: join(root, 'work'), cwd: root,
        env: { ...process.env, FAKE_COMPILER_LOG: join(root, 'commands.jsonl'),
          FAKE_FAIL_SOURCE: 'bad.cpp', FAKE_WAIT_TREE_PREFIX: `${pidPrefix}.hang.cpp`,
          FAKE_HANG_START_DELAY_MS: '2000',
          FAKE_HANG_SOURCE: 'hang.cpp', FAKE_TREE_PREFIX: pidPrefix },
        deadline: Date.now() + 10_000,
      });
    } catch (error) {
      compilationError = error;
      throw error;
    } finally {
      taskkillMock.mock.restore();
      spawnMock.mock.restore();
      syncBuiltinESMExports();
      try {
        const pids = ['parent', 'child', 'grandchild']
          .map((name) => `${pidPrefix}.hang.cpp.${name}`)
          .filter(existsSync).map((path) => Number(readFileSync(path, 'utf8')));
        if (pids.length === 0 && hangProcess?.exitCode === null) pids.push(hangProcess.pid);
        if (pids.length > 0) {
          const cleanup = cleanupOwnedFixtureTree(pids, originalSpawnSync);
          assert.deepEqual(cleanup.remaining, [], '失败用例清理后不得有身份仍匹配的残余进程');
        }
      } catch (cleanupError) {
        if (compilationError) throw new AggregateError([compilationError, cleanupError], '编译异常与夹具清理异常');
        throw cleanupError;
      }
    }
    assert.equal(result.ok, false);
    assert.equal(result.code, 'PROCESS_TREE_CLEANUP_FAILED');
    assert.equal(result.originalFailure.code, 'COMPILER_FAILED');
    assert.equal(result.originalFailure.exitCode, 23);
    assert.equal(result.cleanupFailures[0].residual, 'unknown');
    assert.equal(result.cleanupFailures[0].error, 'ETIMEDOUT');
    assert.equal(killAttempts, 3);
    assert.equal(result.cleanupFailures.length, 1);
    const ready = JSON.parse(readFileSync(`${pidPrefix}.hang.cpp.ready`, 'utf8'));
    const failed = readCommands(join(root, 'commands.jsonl')).find((entry) => entry.source === 'bad.cpp');
    assert.ok(ready.readyAt - ready.startedAt >= 2000, '启动延迟必须超过旧 1500ms 假设');
    assert.ok(failed.finishedAt >= ready.readyAt, '主编译只能在三层进程树就绪后失败');
    const pids = ['parent', 'child', 'grandchild'].map((name) => Number(readFileSync(`${pidPrefix}.hang.cpp.${name}`, 'utf8')));
    await waitForExit(pids);
    assert.deepEqual(pids.filter(isProcessAlive), [], '失败用例的独占进程树必须由测试最终清理');
  });

  await t.test('sanitizer runner 保留编译 failed 与 deadline blocked 分类', async () => {
    const failureRoot = join(testRoot, 'gate-failure');
    mkdirSync(failureRoot, { recursive: true });
    writeTempReadme(failureRoot, '此目录承载 sanitizer failed 分类 fake compiler 输出。');
    const failure = await runOfstdSanitizerGate({
      toolchainOverride: {
        available: true,
        emxx: process.execPath,
        emxxPrefixArgs: [fakeCompiler],
        node: process.execPath,
        env: {
          ...process.env,
          FAKE_COMPILER_LOG: join(failureRoot, 'commands.jsonl'),
          FAKE_FAIL_SOURCE: '*',
        },
      },
      deadlineMs: 10_000,
    });
    assert.equal(failure.status, 'failed');
    assert.equal(failure.blocking.code, 'TEST_MATRIX_FAILED');
    assert.match(failure.summary, /numeric ASAN 编译失败/);

    const timeoutRoot = join(testRoot, 'gate-timeout');
    mkdirSync(timeoutRoot, { recursive: true });
    writeTempReadme(timeoutRoot, '此目录承载 sanitizer timeout 分类 fake compiler 与进程记录。');
    const timeout = await runOfstdSanitizerGate({
      toolchainOverride: {
        available: true,
        emxx: process.execPath,
        emxxPrefixArgs: [fakeCompiler],
        node: process.execPath,
        env: {
          ...process.env,
          FAKE_COMPILER_LOG: join(timeoutRoot, 'commands.jsonl'),
          FAKE_HANG_SOURCE: '*',
          FAKE_TREE_PREFIX: join(timeoutRoot, 'owned'),
        },
      },
      deadlineMs: 1_500,
    });
    assert.equal(timeout.status, 'blocked', timeout.summary);
    assert.equal(timeout.blocking.code, 'ENVIRONMENT_BLOCKED');
    assert.match(timeout.summary, /numeric ASAN 编译超过全局 deadline/);
  });
});

test('同步 Native 插桩全部 TU 与链接共用唯一 700 秒预算', (t) => {
  const tempRoot = resolve(repoRoot, 'temp');
  mkdirSync(tempRoot, { recursive: true });
  const workDir = mkdtempSync(join(tempRoot, 'bounded-native-budget-test-'));
  writeTempReadme(workDir, '同步 Native 编译预算的独占 mock 夹具，不运行真实编译器。');
  t.after(() => rmSync(workDir, { recursive: true, force: true }));
  const calls = [];
  let now = 100_000;
  let advance = 1000;
  const clock = t.mock.method(Date, 'now', () => now);
  const compiler = t.mock.method(childProcess, 'spawnSync', (command, args, options) => {
    calls.push({ command, args, timeout: options.timeout });
    now += advance;
    return { status: 0, stdout: '', stderr: '' };
  });
  syncBuiltinESMExports();
  try {
    const options = { moduleName: 'numeric', driverSource: 'tests/numeric/native/cpp_main.cpp',
      toolchain: { clangxx: 'fake-clang++', isWindows: false },
      workDir, compileFlags: ['-O1'] };
    const result = buildModuleInstrumentedBinary(options);
    assert.equal(result.ok, true, result.error);
    assert.ok(calls.length >= 2);
    assert.equal(calls.at(-1).args.includes('-c'), false, '最后必须执行链接');
    assert.deepEqual(calls.map(({ timeout }) => timeout), calls.map((_, index) => DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS - index * advance));
    calls.length = 0;
    advance = 300_000;
    const timeout = buildModuleInstrumentedBinary(options);
    assert.equal(timeout.ok, false);
    assert.match(timeout.error, /整次编译预算/);
    assert.equal(calls.length, 3, '耗尽整次预算后不得继续启动下一 TU 或链接');
    assert.ok(calls.every(({ args }) => args.includes('-c')));
    assert.deepEqual(calls.map(({ timeout }) => timeout), [0, 1, 2].map((index) => DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS - index * advance));
  } finally {
    compiler.mock.restore();
    clock.mock.restore();
    syncBuiltinESMExports();
  }
});

async function withOwnedCompilerProcesses(t, fakeCompiler, run) {
  const roots = [];
  const originalSpawn = childProcess.spawn;
  const spawnMock = t.mock.method(childProcess, 'spawn', (command, args, options) => {
    const child = originalSpawn(command, args, options);
    if (command === process.execPath && args.includes(fakeCompiler)) {
      const entry = { child, closed: false };
      roots.push(entry);
      child.once('close', () => { entry.closed = true; });
    }
    return child;
  });
  syncBuiltinESMExports();
  let failure;
  try { return await run(roots); }
  catch (error) { failure = error; throw error; }
  finally {
    spawnMock.mock.restore(); syncBuiltinESMExports();
    try {
      // 此包装仅用于无后代的预算夹具，使用原生ChildProcess句柄，不按旧PID重开目标。
      await Promise.all(roots.filter((entry) => !entry.closed).map(({ child }) => new Promise((resolveClose, reject) => {
        const timer = setTimeout(() => reject(new Error(`夹具根进程关闭未确认：${child.pid}`)), 5000);
        child.once('close', () => { clearTimeout(timer); resolveClose(); });
        try { child.kill('SIGKILL'); }
        catch (error) { clearTimeout(timer); reject(error); }
      })));
    } catch (error) {
      if (failure) throw new AggregateError([failure, error], '编译断言与夹具清理同时失败');
      throw error;
    }
  }
}

function fakeCompilerSource() {
  return String.raw`import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (process.argv[2] === '--child') {
  const grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  writeFileSync(process.env.FAKE_TREE_ACTIVE_PREFIX + '.child', String(process.pid));
  writeFileSync(process.env.FAKE_TREE_ACTIVE_PREFIX + '.grandchild', String(grandchild.pid));
  setInterval(() => {}, 1000);
} else {
  const args = process.argv.slice(2);
  const compileIndex = args.indexOf('-c');
  const outputIndex = args.indexOf('-o');
  const phase = compileIndex >= 0 ? 'compile' : 'link';
  const source = compileIndex >= 0 ? args[compileIndex + 1] : null;
  const output = args[outputIndex + 1];
  const entry = { phase, source, args, pid: process.pid, startedAt: Date.now() };

  if ((phase === 'link' && process.env.FAKE_HOLD_LINK === '1')
    || (phase === 'compile' && source !== process.env.FAKE_FAIL_SOURCE && process.env.FAKE_FAIL_SOURCE !== '*'
      && (source === process.env.FAKE_HOLD_SOURCE || process.env.FAKE_HOLD_SOURCE === '*'))) {
    // 预算/失败场景保持待清理根存活，不能让自然退出与清树竞争而改变断言前提。
    setTimeout(() => process.exit(0), 30_000);
  } else if (source === process.env.FAKE_HANG_SOURCE || process.env.FAKE_HANG_SOURCE === '*') {
    const safeSource = source.replace(/[^A-Za-z0-9_.-]/g, '_');
    process.env.FAKE_TREE_ACTIVE_PREFIX = process.env.FAKE_TREE_PREFIX + '.' + safeSource;
    writeFileSync(process.env.FAKE_TREE_ACTIVE_PREFIX + '.parent', String(process.pid));
    setTimeout(async () => {
      spawn(process.execPath, [fileURLToPath(import.meta.url), '--child'], {
        stdio: 'ignore',
        env: process.env,
      });
      await waitForTree(process.env.FAKE_TREE_ACTIVE_PREFIX);
      writeFileSync(process.env.FAKE_TREE_ACTIVE_PREFIX + '.ready', JSON.stringify({ startedAt: entry.startedAt, readyAt: Date.now() }));
      setInterval(() => {}, 1000);
    }, Number(process.env.FAKE_HANG_START_DELAY_MS || 0));
  } else {
    const delay = Number(process.env.FAKE_COMPILE_DELAY_MS || 0);
    setTimeout(async () => {
      if (process.env.FAKE_WAIT_TREE_PREFIX) {
        await waitForTree(process.env.FAKE_WAIT_TREE_PREFIX);
        while (!existsSync(process.env.FAKE_WAIT_TREE_PREFIX + '.ready')) await new Promise((resume) => setTimeout(resume, 20));
      }
      if (source === process.env.FAKE_FAIL_SOURCE || process.env.FAKE_FAIL_SOURCE === '*') {
        appendFileSync(process.env.FAKE_COMPILER_LOG, JSON.stringify({ ...entry, finishedAt: Date.now() }) + '\n');
        process.exit(23);
      }
      if ((phase === 'compile' && source === process.env.FAKE_SKIP_OUTPUT_SOURCE)
        || (phase === 'link' && process.env.FAKE_SKIP_LINK_OUTPUT === '1')) {
        appendFileSync(process.env.FAKE_COMPILER_LOG, JSON.stringify({ ...entry, finishedAt: Date.now() }) + '\n');
        return;
      }
      mkdirSync(output.substring(0, Math.max(output.lastIndexOf('/'), output.lastIndexOf('\\'))), { recursive: true });
      writeFileSync(output, phase);
      appendFileSync(process.env.FAKE_COMPILER_LOG, JSON.stringify({ ...entry, finishedAt: Date.now() }) + '\n');
    }, delay);
  }
}

async function waitForTree(prefix) {
  while (!['parent', 'child', 'grandchild'].every((name) => existsSync(prefix + '.' + name))) {
    await new Promise((resume) => setTimeout(resume, 20));
  }
}`;
}

function readCommands(path) {
  return readFileSync(path, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}

function writeTempReadme(directory, description) {
  writeFileSync(join(directory, 'README.md'), `# 临时测试目录\n\n${description}\n`, 'utf8');
}

function assertIncludesAll(actual, expected) {
  for (const value of expected) assert.ok(actual.includes(value), `缺少编译参数 ${value}`);
}

function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

async function waitForExit(pids) {
  for (let attempt = 0; attempt < 30 && pids.some(isProcessAlive); attempt++) {
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
  }
}

function cleanupOwnedFixtureTree(pids, run) {
  assert.ok(pids.length >= 1 && pids.length <= 3 && new Set(pids).size === pids.length && pids.every((pid) => Number.isInteger(pid) && pid > 0));
  const query = pids.map((pid) => `ProcessId=${pid}`).join(' OR ');
  const command = `
$ErrorActionPreference = 'Stop'
$ordered = @(${pids.join(',')})
$owned = @(Get-CimInstance Win32_Process -Filter '${query}')
$expectedParent = ${process.pid}
foreach ($id in $ordered) {
  $entry = @($owned | Where-Object ProcessId -eq $id)
  if ($entry.Count -ne 1 -or $entry[0].ParentProcessId -ne $expectedParent) { throw '测试进程树身份不匹配，拒绝清理' }
  $expectedParent = $id
}
$processes = @()
try {
  foreach ($id in $ordered) {
    $entry = $owned | Where-Object ProcessId -eq $id
    $target = [Diagnostics.Process]::GetProcessById($id)
    $processes += $target
    [void]$target.Handle
    if ($target.StartTime.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.ffffff') -ne $entry.CreationDate.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.ffffff')) {
      throw '测试进程创建身份不匹配，拒绝清理'
    }
  }
  if (${pids.length < 3 ? '$true' : '$false'}) {
    # 部分启动时仍持有根进程句柄，由正式 taskkill 清理尚未来得及记录的后代。
    & (Join-Path $env:SystemRoot 'System32/taskkill.exe') /PID $ordered[0] /T /F | Out-Null
    if ($LASTEXITCODE -ne 0) { throw '部分启动的测试进程树清理失败' }
  }
  # 持有已核对身份的原生句柄，避免重复 CIM 查询和按 PID 重开进程。
  [array]::Reverse($processes)
  foreach ($target in $processes) {
    if (-not $target.HasExited) { $target.Kill() }
  }
  $watch = [Diagnostics.Stopwatch]::StartNew()
  $remaining = @()
  foreach ($target in $processes) {
    $waitMs = [Math]::Max(0, 5000 - [int]$watch.ElapsedMilliseconds)
    if (-not $target.WaitForExit($waitMs)) { $remaining += $target.Id }
  }
  @{ remaining = @($remaining) } | ConvertTo-Json -Compress
} finally {
  foreach ($target in $processes) { $target.Dispose() }
}
`;
  const result = run(join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-Command', command], { encoding: 'utf8', shell: false, windowsHide: true, timeout: 20_000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}
