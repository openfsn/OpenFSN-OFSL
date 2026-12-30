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
const fixturePath = resolve(repoRoot, 'tests/modules/platform/ramInfoCoreFixture.cpp');
const corePath = resolve(repoRoot, 'cpp/core/platform/ram_info_core.cpp');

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
    return ['/nologo', '/std:c++20', '/EHsc', '/W4', '/WX', '/utf-8', `/I${includeRoot}`, fixturePath, corePath, `/Fo:${tempDir}\\`, `/Fe:${executablePath}`];
  }
  return ['-std=c++20', '-Wall', '-Wextra', '-Werror', `-I${includeRoot}`, fixturePath, corePath, '-pthread', '-o', executablePath];
}

function compileAndRun() {
  const compiler = findCompiler();
  assert.ok(compiler, '需要可用的 C++20 编译器来运行 RAMCore fixture');
  const tempDir = mkdtempSync(resolve(repoRoot, 'temp/platform-p006-core-'));
  const executablePath = resolve(tempDir, process.platform === 'win32' ? 'ram-info-fixture.exe' : 'ram-info-fixture');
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
    records.set(name, { status: Number(status), calls: Number(calls), outLength: Number(outLength), payload: Buffer.from(payloadHex, 'hex') });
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
  assert.equal(text, JSON.stringify(value), `${name} 必须输出 canonical JSON`);
  assert.deepEqual(Object.keys(value), ['data', 'meta']);
  assert.deepEqual(value.data, expectedData);
  assert.deepEqual(value.meta, {
    ageMs: 0,
    coverage: expectedIssues.length === 0 ? 1 : 2,
    issues: expectedIssues,
    observedAtUtc: '2024-09-05T19:33:20.123Z',
    source: 1,
    visibility: expectedVisibility,
  });
}

test('P006 RAMCore fake PAL 覆盖数值、null、关系、输入、PAL失败与两阶段 ABI', () => {
  const records = readRecords(compileAndRun());
  resultOf(records, 'query_complete_write', {
    availableBytes: '8589934592',
    installedBytes: '17179869184',
    swapFreeBytes: '4294967296',
    swapTotalBytes: '8589934592',
    usableBytes: '12884901888',
  }, []);
  resultOf(records, 'query_partial_write', {
    availableBytes: null,
    installedBytes: null,
    swapFreeBytes: null,
    swapTotalBytes: '8589934592',
    usableBytes: '12884901888',
  }, [
    { code: -5, field: 'installedBytes', message: 'RAM 信息不可用', reason: 1, severity: 2 },
    { code: -5, field: 'availableBytes', message: 'RAM 信息不可用', reason: 1, severity: 2 },
    { code: -5, field: 'swapFreeBytes', message: 'RAM 信息不可用', reason: 1, severity: 2 },
  ]);
  resultOf(records, 'query_unavailable_write', {
    availableBytes: null,
    installedBytes: null,
    swapFreeBytes: null,
    swapTotalBytes: null,
    usableBytes: null,
  }, [
    { code: -5, field: 'installedBytes', message: 'RAM 信息不可用', reason: 1, severity: 2 },
    { code: -5, field: 'usableBytes', message: 'RAM 信息不可用', reason: 1, severity: 2 },
    { code: -5, field: 'availableBytes', message: 'RAM 信息不可用', reason: 1, severity: 2 },
    { code: -5, field: 'swapTotalBytes', message: 'RAM 信息不可用', reason: 1, severity: 2 },
    { code: -5, field: 'swapFreeBytes', message: 'RAM 信息不可用', reason: 1, severity: 2 },
  ], 4);
  resultOf(records, 'query_oversized_write', {
    availableBytes: '9007199254740992',
    installedBytes: '18446744073709551615',
    swapFreeBytes: '4294967296',
    swapTotalBytes: '8589934592',
    usableBytes: '18014398509481984',
  }, []);
  resultOf(records, 'query_overflow_write', {
    availableBytes: '8589934592',
    installedBytes: null,
    swapFreeBytes: '4294967296',
    swapTotalBytes: '8589934592',
    usableBytes: '12884901888',
  }, [
    { code: -999, field: 'installedBytes', message: 'RAM 来源数值溢出', reason: 7, severity: 3 },
  ]);
  resultOf(records, 'query_relation_write', {
    availableBytes: null,
    installedBytes: '10',
    swapFreeBytes: null,
    swapTotalBytes: '5',
    usableBytes: null,
  }, [
    { code: -999, field: 'usableBytes', message: 'usableBytes 大于 installedBytes', reason: 7, severity: 3 },
    { code: -999, field: 'availableBytes', message: 'availableBytes 大于 usableBytes', reason: 7, severity: 3 },
    { code: -999, field: 'swapFreeBytes', message: 'swapFreeBytes 大于 swapTotalBytes', reason: 7, severity: 3 },
  ]);
  assert.equal(records.get('query_relation_probe')?.status, -3);
  for (const name of ['query_complete', 'query_partial', 'query_unavailable', 'query_relation', 'query_oversized', 'query_overflow', 'max_age_60000']) {
    assert.equal(records.get(`${name}_probe`)?.status, -3);
    assert.equal(records.get(`${name}_short`)?.status, -3);
    assert.ok(records.get(`${name}_short`)?.payload.every((value) => value === 0xa5));
  }
  for (const name of ['max_age_60001', 'empty_query', 'unknown_query_field', 'noncanonical_query', 'query_type_error']) {
    assert.equal(records.get(name)?.status, -2, `${name} 必须返回 invalid arg`);
    assert.equal(records.get(name)?.calls, 0, `${name} 失败不得调用 PAL`);
  }
  assert.equal(records.get('pal_failure')?.status, -7);
  assert.equal(records.get('pal_failure')?.calls, 1);
  assert.equal(records.get('query_pointer')?.status, -1);
  assert.equal(records.get('output_pointer')?.status, -1);
  assert.equal(records.get('out_length_pointer')?.status, -1);
});
