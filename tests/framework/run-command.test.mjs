import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { runCommandResult } from './run-command.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const tempRoot = realpathSync(resolve(repoRoot, 'temp'));
const parent = realpathSync(process.env.OFSL_COMMAND_JOB_TEST_PARENT ?? tempRoot);
const parentRelative = relative(tempRoot, parent);
if (parentRelative === '..' || parentRelative.startsWith(`..${sep}`) || isAbsolute(parentRelative)) {
  throw new Error('命令进程树回归的临时父目录必须在本仓 temp 内');
}
const windows = { skip: process.platform !== 'win32' ? 'Windows Job 回归仅在 Windows 宿主执行' : false };

function testDirectory() {
  const directory = mkdtempSync(join(parent, 'command-job-'));
  writeFileSync(join(directory, 'README.md'), '本目录仅承载本次命令进程树回归夹具及其合成输出。\n');
  return directory;
}

function matchingProcesses(identities, fixture) {
  if (identities.length === 0) return [];
  const filter = identities.map(({ pid }) => `ProcessId = ${pid}`).join(' OR ');
  const script = `[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); `
    + `$p=@(Get-CimInstance Win32_Process -Filter '${filter}' | ForEach-Object { `
    + `[pscustomobject]@{pid=$_.ProcessId;start=$_.CreationDate.ToUniversalTime().ToString('o');command=$_.CommandLine} }); `
    + `ConvertTo-Json -InputObject $p -Compress`;
  const query = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
    { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.equal(query.status, 0, `进程身份查询失败：${query.error?.code ?? query.status}`);
  const observed = JSON.parse(query.stdout.trim());
  return identities.filter(({ pid, seenAt }) => observed.some((item) => {
    const started = Date.parse(item.start);
    return item.pid === pid && started <= seenAt && seenAt - started < 5000
      && item.command?.toLowerCase().includes(fixture.toLowerCase());
  })).map(({ role }) => role);
}

const fixtureSource = String.raw`
const { spawn } = require('node:child_process');
const { existsSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const [role, directory] = process.argv.slice(2);
const stop = join(directory, 'stop');
if (existsSync(stop)) process.exit(0);
writeFileSync(join(directory, role + '.json'), JSON.stringify({ role, pid: process.pid, ppid: process.ppid, seenAt: Date.now() }));
if (role !== 'grandchild') {
  const next = role === 'root' ? 'child' : 'grandchild';
  spawn(process.execPath, [__filename, next, directory], { stdio: 'ignore', windowsHide: true });
} else {
  setTimeout(() => writeFileSync(join(directory, 'late-write'), 'late'), 6000);
}
setInterval(() => { if (existsSync(stop)) process.exit(0); }, 50);
setTimeout(() => process.exit(0), 12000);
`;

test('受管命令超时回收真实多代子进程并阻止迟写，独立同名进程仍存活',
  { ...windows, timeout: 45000 }, async () => {
    const directory = testDirectory();
    const fixture = join(directory, 'fixture.cjs');
    const batch = join(directory, 'compile.cmd');
    writeFileSync(fixture, fixtureSource);
    writeFileSync(batch, `@echo off\r\n"${process.execPath}" "${fixture}" root "${directory}"\r\nexit /b %errorlevel%\r\n`);
    const sentinel = spawn(process.execPath, ['-e', 'process.stdout.write("ready\\n"); setTimeout(() => {}, 30000)'],
      { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    let identities = [];
    try {
      await Promise.race([
        once(sentinel.stdout, 'data'),
        once(sentinel, 'exit').then(() => { throw new Error('独立哨兵提前退出'); }),
        delay(5000).then(() => { throw new Error('独立哨兵启动超时'); }),
      ]);
      const result = runCommandResult('cmd.exe', ['/d', '/s', '/c', batch], {
        cwd: directory, env: { ...process.env, TEMP: directory, TMP: directory },
        timeout: 3000, windowsHide: true, managedTree: true,
      });
      const returnedAt = Date.now();
      for (const role of ['root', 'child', 'grandchild']) {
        const identity = join(directory, `${role}.json`);
        assert.ok(existsSync(identity), `缺少真实多代握手：${role}`);
        identities.push(JSON.parse(readFileSync(identity, 'utf8')));
      }
      assert.equal(identities[1].ppid, identities[0].pid);
      assert.equal(identities[2].ppid, identities[1].pid);
      assert.equal(result.error?.code, 'ETIMEDOUT');
      assert.equal(result.status, null);
      assert.equal(result.signal, 'SIGTERM');
      assert.ok(returnedAt - identities[0].seenAt < 4500, '目标命令不得在局部截止后继续运行');
      const alive = matchingProcesses(identities, fixture);
      await delay(Math.max(0, identities[2].seenAt + 6500 - Date.now()));
      await new Promise((resolveImmediate) => setImmediate(resolveImmediate));
      assert.deepEqual({ alive, late: existsSync(join(directory, 'late-write')) }, { alive: [], late: false });
      assert.equal(sentinel.exitCode, null, '独立同名 Node 进程不得被误杀');
      assert.doesNotThrow(() => process.kill(sentinel.pid, 0));
    } finally {
      writeFileSync(join(directory, 'stop'), 'stop');
      for (const role of ['root', 'child', 'grandchild']) {
        const path = join(directory, `${role}.json`);
        if (existsSync(path) && !identities.some((item) => item.role === role)) identities.push(JSON.parse(readFileSync(path, 'utf8')));
      }
      let safeToRemove = false;
      try {
        const deadline = Date.now() + 15000;
        let remaining = matchingProcesses(identities, fixture);
        while (remaining.length && Date.now() < deadline) {
          await delay(100);
          remaining = matchingProcesses(identities, fixture);
        }
        assert.deepEqual(remaining, [], '测试自有夹具必须退出后才能清理');
        safeToRemove = true;
      } finally {
        if (sentinel.exitCode === null) sentinel.kill();
        if (sentinel.exitCode === null) await once(sentinel, 'exit');
        if (safeToRemove) rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      }
    }
  });

test('受管命令保持参数、目录、环境、输出和非零退出语义', { ...windows, timeout: 45000 }, () => {
  const directory = testDirectory();
  try {
    const cwd = join(directory, '目录 space');
    mkdirSync(cwd);
    const source = 'process.stdout.write(JSON.stringify({cwd:process.cwd(),args:process.argv.slice(1),empty:process.env.OFSL_EMPTY,value:process.env.OFSL_SYNTHETIC}));process.stderr.write("错误流");process.exit(17)';
    const args = ['-e', source, '空 格', 'quote"value', 'trailing\\', ''];
    const options = { cwd, env: { ...process.env, TEMP: directory, TMP: directory, OFSL_EMPTY: '',
      OFSL_SYNTHETIC: 'synthetic 值="\\' }, timeout: 10000, windowsHide: true };
    const original = runCommandResult(process.execPath, args, options);
    const managed = runCommandResult(process.execPath, args, { ...options, managedTree: true });
    assert.equal(original.status, 17);
    assert.equal(managed.status, original.status);
    assert.equal(managed.signal, original.signal);
    assert.equal(managed.error, undefined);
    assert.equal(managed.stdout, original.stdout);
    assert.equal(managed.stderr, original.stderr);

    const exitArgs = ['-e', 'process.exit(-1)'];
    const exitOriginal = runCommandResult(process.execPath, exitArgs, options);
    const exitManaged = runCommandResult(process.execPath, exitArgs, { ...options, managedTree: true });
    assert.equal(exitOriginal.error, undefined);
    assert.equal(exitOriginal.signal, null);
    assert.notEqual(exitOriginal.status, 0);
    assert.equal(exitManaged.status, exitOriginal.status, '无符号退出码必须与普通命令一致');
    assert.equal(exitManaged.signal, exitOriginal.signal);
    assert.equal(exitManaged.error, exitOriginal.error);

    const minimalOptions = { cwd, env: { TEMP: directory, TMP: directory, OFSL_EMPTY: '',
      OFSL_SYNTHETIC: 'synthetic' }, timeout: 10000, windowsHide: true };
    const envSource = 'process.stdout.write(JSON.stringify({keys:Object.keys(process.env).sort(),empty:process.env.OFSL_EMPTY,value:process.env.OFSL_SYNTHETIC}))';
    const minimalOriginal = runCommandResult(process.execPath, ['-e', envSource], minimalOptions);
    const minimalManaged = runCommandResult(process.execPath, ['-e', envSource], { ...minimalOptions, managedTree: true });
    assert.equal(minimalOriginal.status, 0);
    assert.equal(minimalManaged.status, 0);
    assert.equal(minimalManaged.stdout, minimalOriginal.stdout, '精简环境和空值必须保持原进程合同');

    const urlOptions = { ...minimalOptions, cwd: pathToFileURL(`${cwd}${sep}`) };
    const urlOriginal = runCommandResult(process.execPath, ['-e', 'process.stdout.write(process.cwd())'], urlOptions);
    const urlManaged = runCommandResult(process.execPath, ['-e', 'process.stdout.write(process.cwd())'], { ...urlOptions, managedTree: true });
    assert.equal(urlManaged.status, 0);
    assert.equal(urlManaged.stdout, urlOriginal.stdout, 'file URL 工作目录必须与原入口一致');

    const equalsOptions = { ...minimalOptions, env: { ...minimalOptions.env, 'a=b': 'synthetic' } };
    const equalsArgs = ['-e', 'process.stdout.write(process.env.a)'];
    const equalsOriginal = runCommandResult(process.execPath, equalsArgs, equalsOptions);
    const equalsManaged = runCommandResult(process.execPath, equalsArgs, { ...equalsOptions, managedTree: true });
    assert.equal(equalsOriginal.stdout, 'b=synthetic');
    assert.equal(equalsManaged.stdout, equalsOriginal.stdout, '环境键内等号的行为须与原入口一致');

    const pathOriginal = runCommandResult('cmd.exe', ['/d', '/c', 'exit', '/b', '7'], minimalOptions);
    const pathManaged = runCommandResult('cmd.exe', ['/d', '/c', 'exit', '/b', '7'], { ...minimalOptions, managedTree: true });
    assert.equal(pathOriginal.status, 7);
    assert.equal(pathManaged.status, pathOriginal.status, '命令搜索必须使用同一环境 PATH');
  } finally {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('受管命令保留启动失败和输出上限错误', { ...windows, timeout: 45000 }, () => {
  const directory = testDirectory();
  const options = { cwd: directory, env: { ...process.env, TEMP: directory, TMP: directory },
    timeout: 10000, windowsHide: true, managedTree: true };
  try {
    const missing = runCommandResult('__ofsl_missing_command__.exe', [], options);
    assert.equal(missing.status, null);
    assert.equal(missing.error?.code, 'ENOENT');
    const emptyKey = runCommandResult(process.execPath, ['-e', ''], { ...options, env: { '': 'synthetic' } });
    assert.equal(emptyKey.status, null);
    assert.equal(emptyKey.error?.code, 'EINVAL');
    const output = runCommandResult(process.execPath,
      ['-e', 'process.stdout.write("x".repeat(8192));setTimeout(()=>{},30000)'], { ...options, maxBuffer: 128 });
    assert.equal(output.status, null);
    assert.equal(output.signal, 'SIGTERM');
    assert.equal(output.error?.code, 'ENOBUFS');
    assert.ok(output.stdout.length > 128, '必须保留触发输出上限的原始输出');
    const errorOutput = runCommandResult(process.execPath,
      ['-e', 'process.stderr.write("e".repeat(8192));setTimeout(()=>{},30000)'], { ...options, maxBuffer: 128 });
    assert.equal(errorOutput.status, null);
    assert.equal(errorOutput.error?.code, 'ENOBUFS');
    assert.ok(errorOutput.stderr.length > 128, '标准错误输出超限也必须明确失败并保留原始输出');
    const unlimited = runCommandResult(process.execPath, ['-e', 'process.stdout.write("ok")'], { ...options, maxBuffer: 0 });
    assert.equal(unlimited.status, 0);
    assert.equal(unlimited.stdout, 'ok', 'maxBuffer 为零时应沿用原入口的无限制语义');

    const marker = join(directory, 'should-not-start');
    const originalNow = Date.now;
    let expired;
    try {
      Date.now = () => originalNow() - 31000;
      expired = runCommandResult(process.execPath,
        ['-e', 'require("node:fs").writeFileSync(process.argv[1],"started")', marker], options);
    } finally { Date.now = originalNow; }
    assert.equal(expired.status, null);
    assert.equal(expired.error?.code, 'EJOBINIT');
    assert.equal(existsSync(marker), false, '初始化准入已过期时不得启动目标命令');
  } finally {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('受管命令按双流合计限制输出字节', { ...windows, timeout: 45000 }, () => {
  const directory = testDirectory();
  const options = { cwd: directory, env: { ...process.env, TEMP: directory, TMP: directory },
    timeout: 10000, windowsHide: true };
  const outputArgs = (count) => ['-e', `const fs=require('node:fs');fs.writeSync(1,'x'.repeat(${count}));`
    + `fs.writeSync(2,'e'.repeat(${count}));setTimeout(()=>{},500)`];
  try {
    const original = runCommandResult(process.execPath, outputArgs(100), { ...options, maxBuffer: 128 });
    const managed = runCommandResult(process.execPath, outputArgs(100), { ...options, maxBuffer: 128, managedTree: true });
    for (const [name, result] of [['普通命令', original], ['受管命令', managed]]) {
      assert.equal(result.error?.code, 'ENOBUFS', `${name}双流合计超限时必须失败`);
      assert.equal(result.status, null);
      assert.equal(result.signal, 'SIGTERM');
      assert.equal(result.stdout, 'x'.repeat(100));
      assert.equal(result.stderr, 'e'.repeat(100));
    }

    for (const managedTree of [false, true]) {
      const boundary = runCommandResult(process.execPath, outputArgs(64), { ...options, maxBuffer: 128, managedTree });
      assert.equal(boundary.status, 0, '双流合计恰好等于上限时必须成功');
      assert.equal(boundary.stdout, 'x'.repeat(64));
      assert.equal(boundary.stderr, 'e'.repeat(64));
      const unlimited = runCommandResult(process.execPath, outputArgs(100), { ...options, maxBuffer: 0, managedTree });
      assert.equal(unlimited.status, 0, 'maxBuffer 为零时双流输出不受限制');
      assert.equal(unlimited.stdout, 'x'.repeat(100));
      assert.equal(unlimited.stderr, 'e'.repeat(100));
    }
  } finally {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
