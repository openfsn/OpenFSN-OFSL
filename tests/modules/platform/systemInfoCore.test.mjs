import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

const repoRoot = resolve(import.meta.dirname, '..', '..', '..');
const fixturePath = resolve(repoRoot, 'tests/modules/platform/systemInfoCoreFixture.cpp');
const corePath = resolve(repoRoot, 'cpp/core/platform/system_core.cpp');

function findCompiler() {
  const visualStudioCl = 'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Tools\\MSVC\\14.44.35207\\bin\\Hostx64\\x64\\cl.exe';
  if (existsSync(visualStudioCl)) {
    const visualStudioRoot = 'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools';
    const batchPath = [
      `${visualStudioRoot}\\VC\\Auxiliary\\Build\\vcvars64.bat`,
      `${visualStudioRoot}\\Common7\\Tools\\VsDevCmd.bat`,
    ].find((candidate) => existsSync(candidate));
    if (!batchPath) throw new Error('发现 Visual Studio cl.exe，但未发现可加载的 x64 开发环境脚本');
    return { command: visualStudioCl, kind: 'cl', batchPath, shell: process.env.ComSpec || 'C:\\Windows\\System32\\cmd.exe' };
  }
  const candidates = process.platform === 'win32'
    ? [{ command: 'clang++', kind: 'clang++' }, { command: 'g++', kind: 'g++' }, { command: 'c++', kind: 'c++' }, { command: 'cl', kind: 'cl' }]
    : [{ command: 'clang++', kind: 'clang++' }, { command: 'g++', kind: 'g++' }, { command: 'c++', kind: 'c++' }];
  return candidates.find((candidate) => {
    const result = spawnSync(candidate.command, candidate.kind === 'cl' ? ['/nologo'] : ['--version'], { encoding: 'utf8', shell: false });
    return result.error?.code !== 'ENOENT' ? { ...candidate, env: process.env } : false;
  }) ?? null;
}

function compilerArgs(compiler, executablePath, tempDir) {
  const includeRoot = resolve(repoRoot, 'cpp');
  if (compiler.kind === 'cl') {
    return [
      '/nologo',
      '/std:c++20',
      '/EHsc',
      '/W4',
      '/WX',
      '/utf-8',
      `/I${includeRoot}`,
      fixturePath,
      corePath,
      `/Fo:${tempDir}\\`,
      `/Fe:${executablePath}`,
    ];
  }
  return [
    '-std=c++20',
    '-Wall',
    '-Wextra',
    '-Werror',
    `-I${includeRoot}`,
    fixturePath,
    corePath,
    '-pthread',
    '-o',
    executablePath,
  ];
}

function compileAndRun() {
  const compiler = findCompiler();
  assert.ok(compiler, '需要可用的 C++20 编译器来运行 SystemCore fixture');
  const tempRoot = resolve(repoRoot, 'temp');
  mkdirSync(tempRoot, { recursive: true });
  const tempDir = mkdtempSync(resolve(tempRoot, 'platform-p001-core-'));
  const executablePath = resolve(tempDir, process.platform === 'win32' ? 'system-info-fixture.exe' : 'system-info-fixture');
  try {
    const args = compilerArgs(compiler, executablePath, tempDir);
    let build;
    if (compiler.kind === 'cl' && compiler.batchPath) {
      const script = resolve(tempDir, 'build.cmd');
      const command = [compiler.command, ...args].map((arg) => /[\s"]/u.test(arg) && !arg.startsWith('/Fe:') ? `"${arg}"` : arg).join(' ');
      writeFileSync(script, [`@echo off`, `call "${compiler.batchPath}"`, 'if errorlevel 1 exit /b 1', command, 'exit /b %errorlevel%', ''].join('\r\n'), 'utf8');
      build = spawnSync(compiler.shell, ['/d', '/c', script], { cwd: repoRoot, encoding: 'utf8', shell: false });
    } else {
      build = spawnSync(compiler.command, args, { cwd: repoRoot, encoding: 'utf8', shell: false, env: compiler.env });
    }
    assert.equal(build.status, 0, [build.error?.message, build.stdout, build.stderr].filter(Boolean).join('\n'));
    const run = spawnSync(executablePath, [], { cwd: repoRoot, encoding: 'utf8', shell: false });
    assert.equal(run.status, 0, [run.error?.message, run.stdout, run.stderr].filter(Boolean).join('\n'));
    return run.stdout;
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function readRecords(stdout) {
  const records = new Map();
  for (const line of stdout.trim().split(/\r?\n/u).filter(Boolean)) {
    const [name, status, calls, outLength, payloadHex = ''] = line.split('\t');
    assert.ok(name && status !== undefined && calls !== undefined && outLength !== undefined, `fixture 输出格式非法：${line}`);
    records.set(name, {
      status: Number(status),
      calls: Number(calls),
      outLength: Number(outLength),
      payload: Buffer.from(payloadHex, 'hex'),
    });
  }
  return records;
}

function resultOf(records, name, expectedData, expectedIssues, expectedVisibility = 1) {
  const record = records.get(name);
  assert.ok(record, `fixture 缺少记录：${name}`);
  assert.equal(record.status, 0, `${name} 必须成功`);
  assert.equal(record.calls, 1, `${name} 必须恰好采集一次`);
  assert.equal(record.outLength, record.payload.length, `${name} out_len 必须等于实际 payload 长度`);
  const text = record.payload.toString('utf8');
  const value = JSON.parse(text);
  assert.equal(text, JSON.stringify(value), `${name} 必须输出无空白的确定性 canonical JSON`);
  assert.deepEqual(Object.keys(value), ['data', 'meta']);
  assert.deepEqual(Object.keys(value.data), ['buildNumber', 'family', 'kernelName', 'kernelVersion', 'name', 'version']);
  assert.deepEqual(value.data, expectedData);
  assert.deepEqual(value.meta, {
    ageMs: 0,
    coverage: expectedIssues.length === 0 ? 1 : 2,
    issues: expectedIssues,
    observedAtUtc: '2024-09-05T19:33:20.123Z',
    source: 1,
    visibility: expectedVisibility,
  });
  return record;
}

test('P001 SystemCore fake PAL 覆盖完整、部分未知、全不可用、输入错误、PAL失败、容量与固定时间', () => {
  const records = readRecords(compileAndRun());
  resultOf(records, 'query_complete_write', {
    buildNumber: '26100',
    family: 'Windows',
    kernelName: 'Windows NT',
    kernelVersion: '10.0.26100',
    name: 'Windows 11',
    version: '10.0',
  }, []);
  resultOf(records, 'query_partial_write', {
    buildNumber: null,
    family: 'Linux',
    kernelName: 'Linux',
    kernelVersion: null,
    name: null,
    version: '6.8',
  }, [
    { code: -5, field: 'name', message: '系统信息不可用', reason: 1, severity: 2 },
    { code: -5, field: 'buildNumber', message: '系统信息不可用', reason: 1, severity: 2 },
    { code: -5, field: 'kernelVersion', message: '系统信息不可用', reason: 1, severity: 2 },
  ]);
  assert.equal(records.get('query_complete_probe')?.status, -3);
  assert.equal(records.get('query_complete_probe')?.calls, 1);
  assert.equal(records.get('query_partial_probe')?.status, -3);
  assert.equal(records.get('query_partial_probe')?.calls, 1);
  assert.equal(records.get('query_complete_short')?.status, -3);
  assert.equal(records.get('query_partial_short')?.status, -3);
  assert.ok(records.get('query_complete_short')?.payload.every((value) => value === 0xa5));
  assert.ok(records.get('query_partial_short')?.payload.every((value) => value === 0xa5));

  resultOf(records, 'query_unavailable_write', {
    buildNumber: null,
    family: null,
    kernelName: null,
    kernelVersion: null,
    name: null,
    version: null,
  }, [
    { code: -5, field: 'family', message: '系统信息不可用', reason: 1, severity: 2 },
    { code: -5, field: 'name', message: '系统信息不可用', reason: 1, severity: 2 },
    { code: -5, field: 'version', message: '系统信息不可用', reason: 1, severity: 2 },
    { code: -5, field: 'buildNumber', message: '系统信息不可用', reason: 1, severity: 2 },
    { code: -5, field: 'kernelName', message: '系统信息不可用', reason: 1, severity: 2 },
    { code: -5, field: 'kernelVersion', message: '系统信息不可用', reason: 1, severity: 2 },
  ], 4);
  const unavailable = records.get('query_unavailable_probe');
  assert.equal(unavailable?.status, -3);
  assert.equal(unavailable?.calls, 1);
  assert.equal(records.get('query_unavailable_short')?.status, -3);
  assert.ok(records.get('query_unavailable_short')?.payload.every((value) => value === 0xa5));

  resultOf(records, 'max_age_60000_write', {
    buildNumber: '26100',
    family: 'Windows',
    kernelName: 'Windows NT',
    kernelVersion: '10.0.26100',
    name: 'Windows 11',
    version: '10.0',
  }, []);
  assert.equal(records.get('max_age_60000_probe')?.status, -3);

  assert.equal(records.get('budget_exhausted')?.status, -6);
  assert.equal(records.get('budget_exhausted')?.calls, 1);
  assert.equal(records.get('budget_exhausted')?.outLength, 0);
  assert.equal(records.get('budget_exhausted')?.payload.toString('hex'), 'a5');

  for (const name of ['max_age_60001', 'empty_query', 'unknown_query_field', 'noncanonical_query', 'query_type_error']) {
    assert.equal(records.get(name)?.status, -2, `${name} 必须返回 invalid arg`);
    assert.equal(records.get(name)?.calls, 0, `${name} 失败不得调用 PAL`);
    assert.equal(records.get(name)?.outLength, 0, `${name} 失败不得提交 payload`);
    assert.equal(records.get(name)?.payload.toString('hex'), 'a5');
  }
  assert.equal(records.get('pal_failure')?.status, -7);
  assert.equal(records.get('pal_failure')?.calls, 1);
  assert.equal(records.get('pal_failure')?.outLength, 0);
  assert.equal(records.get('pal_failure')?.payload.toString('hex'), 'a5');
  for (const name of ['query_pointer', 'output_pointer', 'out_length_pointer']) {
    assert.equal(records.get(name)?.status, -1, `${name} 必须优先返回 null pointer`);
    assert.equal(records.get(name)?.calls, 0, `${name} 失败不得调用 PAL`);
    assert.equal(records.get(name)?.outLength, 0, `${name} 失败不得提交 payload`);
  }
  assert.equal(records.get('query_pointer')?.payload.toString('hex'), 'a5');
  assert.equal(records.get('output_pointer')?.payload.length, 0);
  assert.equal(records.get('out_length_pointer')?.payload.toString('hex'), 'a5');
});
