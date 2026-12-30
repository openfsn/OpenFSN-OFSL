// @aiep ofsl-runtime-authorization-system-development-plan#feature/host
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runNativeFixture } from '../../scripts/native/run-with-vcvars.mjs';
import { mkRepoTempDirIn } from '../framework/temp-root.mjs';
import { filesystemTestRoot, inspectFixtureChildren, runTrustedProvider } from './native/trustedProviderRunner.mjs';
for (const target of ['native','wasm']) test(`受信文件Provider ${target}真实I/O`, {
  timeout:150000, skip:process.platform !== 'win32' && !(process.platform === 'linux' && target === 'native') ? '本测试 target 未在当前宿主准入' : false,
}, () => {
  const result = runTrustedProvider(target);
  assert.equal(result.compile.status, 0, result.compile.stderr);
  assert.equal(result.run?.status, 0, result.run?.stderr);
  assert.equal(result.remainingCheckStatus,0);
  assert.deepEqual(result.remaining,[]);
});

test('POSIX Native 标准头优先且保留第三方与项目诊断边界', {
  timeout: 150000, skip: process.platform === 'win32' ? '本回归针对 POSIX 编译器' : false,
}, () => {
  const root = resolve(import.meta.dirname, '../..');
  const directory = mkRepoTempDirIn(root, filesystemTestRoot(), 'native-include-order');
  writeFileSync(resolve(directory, 'README.md'), '真实 POSIX 标准头顺序与诊断边界回归；失败原件保留。\n');
  const vendor = resolve(directory, 'vendor');
  mkdirSync(vendor);
  writeFileSync(resolve(vendor, 'vector'), '#error 标准头被第三方同名头遮蔽\n');
  writeFileSync(resolve(vendor, 'ofsl_fixture_vendor.hpp'),
    'static int vendor_unused() { return 7; }\ninline int vendor_value() { return 23; }\n');
  const source = resolve(directory, 'standard.cpp');
  writeFileSync(source, '#include <vector>\n#include <ofsl_fixture_vendor.hpp>\n#include <cstdio>\nint main() { const std::vector<int> values{3, 4}; std::printf("%d\\n", values[0] + values[1] + vendor_value()); }\n');
  const accepted = runNativeFixture({ cwd: directory, sources: [source], systemIncludeDirectories: [vendor],
    output: resolve(directory, 'standard-test'), compileTimeout: 60000, runTimeout: 30000 });
  assert.equal(accepted.compile.status, 0, accepted.compile.stderr);
  assert.equal(accepted.run?.status, 0, accepted.run?.stderr);
  assert.equal(accepted.run.stdout, '30\n');
  assert.equal(accepted.run.stderr, '');

  const warningSource = resolve(directory, 'project-warning.cpp');
  writeFileSync(warningSource, '#include <ofsl_fixture_vendor.hpp>\nstatic int project_unused() { return 1; }\nint main() { return vendor_value() == 23 ? 0 : 1; }\n');
  const rejected = runNativeFixture({ cwd: directory, sources: [warningSource], systemIncludeDirectories: [vendor],
    output: resolve(directory, 'project-warning-test'), compileTimeout: 60000, runTimeout: 30000 });
  assert.equal(rejected.compile.status, 1, rejected.compile.stderr);
  assert.match(rejected.compile.stderr, /project_unused/u);
  assert.match(rejected.compile.stderr, /unused[- ]function/u);
  assert.equal(rejected.run, null);
});

test('Linux Native 超时回收实际子进程且不产生晚写', {
  timeout: 90000, skip: process.platform !== 'linux' ? '本回归针对 Linux 进程组' : false,
}, async () => {
  const root = resolve(import.meta.dirname, '../..');
  const directory = mkRepoTempDirIn(root, filesystemTestRoot(), 'native-timeout-tree');
  writeFileSync(resolve(directory, 'README.md'), '本轮真实 Linux fork 超时清树回归；失败原件保留。\n');
  const source = resolve(directory, 'fork.cpp');
  const binary = resolve(directory, 'fork-test');
  const identity = resolve(directory, 'child.txt');
  const late = resolve(directory, 'late-write');
  writeFileSync(source, `#include <unistd.h>\n#include <csignal>\n#include <cstdio>\nint main(int argc, char** argv) {\n  if (argc != 3) return 2;\n  const auto child = fork();\n  if (child < 0) return 3;\n  if (child == 0) {\n    std::signal(SIGTERM, SIG_IGN);\n    close(0); close(1); close(2);\n    auto* output = std::fopen(argv[1], "w");\n    if (!output) _exit(4);\n    std::fprintf(output, "%ld %ld\\n", static_cast<long>(getpid()), static_cast<long>(getpgrp()));\n    std::fclose(output);\n    sleep(8);\n    output = std::fopen(argv[2], "w");\n    if (output) { std::fputs("late", output); std::fclose(output); }\n    _exit(0);\n  }\n  std::fputs("超时前输出", stdout); std::fflush(stdout);\n  std::fputs("超时前错误", stderr); std::fflush(stderr);\n  for (;;) pause();\n}\n`);
  const result = runNativeFixture({ cwd: directory, sources: [source], output: binary,
    runArguments: [identity, late], compileTimeout: 60000, runTimeout: 3000 });
  assert.equal(result.compile.status, 0, result.compile.stderr);
  assert.ok(existsSync(identity), '真实子进程必须记录自身身份');
  const [pid, group] = readFileSync(identity, 'utf8').trim().split(/\s+/u).map(Number);
  assert.ok(Number.isSafeInteger(pid) && pid > 0 && Number.isSafeInteger(group) && group > 0);
  const inspect = () => {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
      const fields = stat.slice(stat.lastIndexOf(')') + 2).split(/\s+/u);
      return { state: fields[0], start: fields[19], executable: readlinkSync(`/proc/${pid}/exe`) };
    } catch (error) { if (error.code === 'ENOENT' || error.code === 'ESRCH') return null; throw error; }
  };
  const remaining = inspect();
  try {
    assert.notEqual(result.run?.status, 0, '超时必须报告失败');
    assert.match(result.run.stderr, /超时/u);
    assert.match(result.run.stderr, /超时前输出/u);
    assert.match(result.run.stderr, /超时前错误/u);
    assert.equal(remaining, null, '超时返回前真实子进程必须退出');
    await new Promise((done) => setTimeout(done, 8500));
    assert.equal(existsSync(late), false, '回收后不得产生晚写');
  } finally {
    const current = inspect();
    if (remaining && current && current.start === remaining.start && current.executable === binary) {
      process.kill(pid, 'SIGKILL');
    }
  }
});

test('Linux Native 监督保持输出、退出码及原输出上限', {
  timeout: 90000, skip: process.platform !== 'linux' ? '本回归针对 Linux 进程组' : false,
}, () => {
  const root = resolve(import.meta.dirname, '../..');
  const directory = mkRepoTempDirIn(root, filesystemTestRoot(), 'native-output-limit');
  writeFileSync(resolve(directory, 'README.md'), '本轮 Linux Native 监督输出与边界回归；失败原件保留。\n');
  const source = resolve(directory, 'output.cpp');
  const binary = resolve(directory, 'output-test');
  writeFileSync(source, `#include <cstdio>\n#include <cstring>\nint main(int argc, char** argv) {\n  if (argc == 2 && std::strcmp(argv[1], "overflow") == 0) {\n    char block[4096]{};\n    for (int i = 0; i < 257; ++i) std::fwrite(block, 1, sizeof(block), stdout);\n    return 0;\n  }\n  std::fputs("标准输出", stdout);\n  std::fputs("标准错误", stderr);\n  return 17;\n}\n`);
  const run = (args) => runNativeFixture({ cwd: directory, sources: [source], output: binary,
    runArguments: args, compileTimeout: 60000, runTimeout: 30000 });
  const normal = run([]);
  assert.equal(normal.compile.status, 0, normal.compile.stderr);
  assert.equal(normal.run.status, 17);
  assert.equal(normal.run.stdout, '标准输出');
  assert.equal(normal.run.stderr, '标准错误');
  const overflow = run(['overflow']);
  assert.equal(overflow.compile.status, 0, overflow.compile.stderr);
  assert.notEqual(overflow.run.status, 0, '超过原 1 MiB 输出上限必须失败');
  assert.match(overflow.run.stderr, /输出超过上限/u);
  assert.ok(Buffer.byteLength(overflow.run.stderr) <= 1024 * 1024 + 1024, '超限结果不能无界增长');
});

for (const exitCode of [0, 17]) test(`Linux Native 已退出父进程 ${exitCode} 回收同组后代`, {
  timeout: 15000, skip: process.platform !== 'linux' ? '本回归针对 Linux 进程组' : false,
}, async () => {
  const root = resolve(import.meta.dirname, '../..');
  const directory = mkRepoTempDirIn(root, filesystemTestRoot(), `native-exit-${exitCode}`);
  writeFileSync(resolve(directory, 'README.md'), '真实 Linux 父进程退出后代回收回归；失败原件保留。\n');
  const identityPath = resolve(directory, 'child.json');
  const late = resolve(directory, 'late-write');
  const descendantSource = [
    "const fs = require('node:fs')",
    "const [identity, late] = process.argv.slice(1)",
    "const stat = fs.readFileSync('/proc/self/stat', 'utf8')",
    "const fields = stat.slice(stat.lastIndexOf(')') + 2).split(/\\s+/u)",
    "const record = {pid:process.pid, group:Number(fields[2]), start:fields[19], executable:fs.readlinkSync('/proc/self/exe')}",
    "fs.writeFileSync(identity + '.tmp', JSON.stringify(record))",
    "fs.renameSync(identity + '.tmp', identity)",
    "setTimeout(() => fs.writeFileSync(late, 'late'), 2500)",
  ].join(';');
  const parentSource = [
    "const {spawn} = require('node:child_process')",
    "const {existsSync} = require('node:fs')",
    "const [identity, late, exitCode] = process.argv.slice(1)",
    "spawn(process.execPath, ['-e', " + JSON.stringify(descendantSource) + ", identity, late], {stdio:'ignore'})",
    "const poll = setInterval(() => { if (existsSync(identity)) { clearInterval(poll); process.stdout.write('标准输出', () => process.stderr.write('标准错误', () => process.exit(Number(exitCode)))) } }, 10)",
    "setTimeout(() => process.exit(99), 5000).unref()",
  ].join(';');
  const supervisor = spawnSync(process.execPath, [resolve(root, 'scripts/native/run-with-vcvars.mjs'), '--linux-native-supervisor'], {
    cwd: directory, input: JSON.stringify({ executable: process.execPath,
      argumentsList: ['-e', parentSource, identityPath, late, String(exitCode)], timeout: 8000, nodeOptions: null }),
    encoding: 'utf8', timeout: 12000,
  });
  const identity = existsSync(identityPath) ? JSON.parse(readFileSync(identityPath, 'utf8')) : null;
  const inspect = (subject = identity) => {
    if (!subject) return null;
    try {
      const stat = readFileSync(`/proc/${subject.pid}/stat`, 'utf8');
      const fields = stat.slice(stat.lastIndexOf(')') + 2).split(/\s+/u);
      if (fields[19] !== subject.start || fields[0] === 'Z') return null;
      return { group: Number(fields[2]), start: fields[19], executable: readlinkSync(`/proc/${subject.pid}/exe`) };
    } catch (error) { if (error.code === 'ENOENT' || error.code === 'ESRCH') return null; throw error; }
  };
  try {
    assert.equal(supervisor.status, 0, supervisor.stderr);
    assert.ok(identity, '真实后代必须记录自身身份');
    const packet = JSON.parse(supervisor.stdout);
    assert.equal(identity.group, packet.pid, '后代必须属于本轮进程组');
    assert.equal(packet.status, exitCode);
    assert.equal(packet.signal, null);
    assert.equal(packet.error, null);
    assert.equal(Buffer.from(packet.stdout, 'base64').toString('utf8'), '标准输出');
    assert.equal(Buffer.from(packet.stderr, 'base64').toString('utf8'), '标准错误');
    assert.equal(inspect(), null, '监督器返回前同组活动后代必须退出');
    await new Promise((done) => setTimeout(done, 3000));
    assert.equal(existsSync(late), false, '回收后不得产生晚写');
    if (exitCode === 0) {
      const probePath = resolve(directory, 'probe-child.json');
      const probeLate = resolve(directory, 'probe-late-write');
      const probe = spawnSync(process.execPath, ['-e', parentSource, probePath, probeLate, '0'], {
        cwd: directory, detached: true, encoding: 'utf8', timeout: 8000,
      });
      const probeIdentity = existsSync(probePath) ? JSON.parse(readFileSync(probePath, 'utf8')) : null;
      try {
        assert.equal(probe.status, 0, probe.stderr);
        assert.ok(probeIdentity, '观测夹具必须记录后代身份');
        assert.equal(probeIdentity.group, probe.pid);
        const observation = inspectFixtureChildren([probe.pid]);
        assert.equal(observation.remainingCheckStatus, 0);
        const orphan = observation.remaining.find((item) => item.ProcessId === probeIdentity.pid);
        assert.ok(orphan, '后置检查必须发现已重收养的同组活动后代');
        assert.notEqual(orphan.ParentProcessId, probe.pid);
      } finally {
        const current = inspect(probeIdentity);
        if (current && current.group === probeIdentity.group && current.start === probeIdentity.start
            && current.executable === probeIdentity.executable) {
          try { process.kill(probeIdentity.pid, 'SIGKILL'); }
          catch (error) { if (error.code !== 'ESRCH') throw error; }
        }
      }
    }
  } finally {
    const current = inspect();
    if (current && current.group === identity.group && current.start === identity.start
        && current.executable === identity.executable) {
      try { process.kill(identity.pid, 'SIGKILL'); }
      catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
  }
});
