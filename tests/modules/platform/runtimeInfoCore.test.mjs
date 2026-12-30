import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

const repoRoot = resolve(import.meta.dirname, '..', '..', '..');
const fixturePath = resolve(repoRoot, 'tests/modules/platform/runtimeInfoCoreFixture.cpp');
const corePath = resolve(repoRoot, 'cpp/core/platform/runtime_core.cpp');
const runtimePath = resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp');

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
      runtimePath,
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
    runtimePath,
    '-pthread',
    '-o',
    executablePath,
  ];
}

function compileAndRun() {
  const compiler = findCompiler();
  assert.ok(compiler, '需要可用的 C++20 编译器来运行 platform Core fixture');
  const tempRoot = resolve(repoRoot, 'temp');
  mkdirSync(tempRoot, { recursive: true });
  const tempDir = mkdtempSync(resolve(tempRoot, 'platform-p002-core-'));
  const executablePath = resolve(tempDir, process.platform === 'win32' ? 'runtime-info-fixture.exe' : 'runtime-info-fixture');
  try {
    const args = compilerArgs(compiler, executablePath, tempDir);
    let build;
    if (compiler.kind === 'cl' && compiler.batchPath) {
      const script = resolve(tempDir, 'build.cmd');
      const command = [compiler.command, ...args].map((arg) => /[\s"]/.test(arg) && !arg.startsWith('/Fe:') ? `"${arg}"` : arg).join(' ');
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

function resultOf(records, name, complete = false) {
  const record = records.get(name);
  assert.ok(record, `fixture 缺少记录：${name}`);
  assert.equal(record.status, 0, `${name} 必须成功`);
  assert.equal(record.calls, 1, `${name} 必须恰好采集一次`);
  assert.equal(record.outLength, record.payload.length, `${name} out_len 必须等于实际 payload 长度`);
  const text = record.payload.toString('utf8');
  const value = JSON.parse(text);
  assert.equal(text, JSON.stringify(value), `${name} 必须输出无空白的确定性 canonical JSON`);
  assert.deepEqual(Object.keys(value), ['data', 'meta'], `${name} 顶层键顺序必须稳定`);
  assert.deepEqual(Object.keys(value.data), [
    'byteOrder',
    'executionKind',
    'pointerBits',
    'processArchitecture',
    'runtimeName',
    'runtimeVersion',
  ]);
  assert.deepEqual(value.data, {
    byteOrder: 'LITTLE',
    executionKind: 'NATIVE',
    pointerBits: 64,
    processArchitecture: 'X64',
    runtimeName: complete ? 'fixture-runtime' : null,
    runtimeVersion: complete ? '1.2.3' : null,
  });
  assert.deepEqual(Object.keys(value.meta), [
    'ageMs',
    'coverage',
    'issues',
    'observedAtUtc',
    'source',
    'visibility',
  ]);
  assert.match(value.meta.observedAtUtc, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u);
  assert.equal(value.meta.ageMs, 0);
  assert.ok(Number.isInteger(value.meta.source) && value.meta.source >= 1 && value.meta.source <= 7);
  assert.equal(value.meta.visibility, 1);
  assert.equal(value.meta.coverage, complete ? 1 : 2);
  assert.deepEqual(value.meta.issues, complete ? [] : [
    {
      code: -5,
      field: 'runtimeName',
      message: '运行时信息不可用',
      reason: 1,
      severity: 2,
    },
    {
      code: -5,
      field: 'runtimeVersion',
      message: '运行时信息不可用',
      reason: 1,
      severity: 2,
    },
  ]);
  return record;
}

test('P002 RuntimeCore fake PAL 覆盖归一、fresh 元数据、canonical JSON 与 ABI 输出优先级', () => {
  const records = readRecords(compileAndRun());
  const nullProbe = records.get('query_null_probe');
  const nullWrite = resultOf(records, 'query_null_write');
  const nullShort = records.get('query_null_short');
  const completeWrite = resultOf(records, 'query_complete_write', true);
  assert.equal(nullProbe?.status, -3, 'query=null probe 必须返回既有 buffer-too-small');
  assert.equal(nullProbe?.calls, 1);
  assert.ok((nullProbe?.outLength ?? 0) > 0);
  assert.equal(nullWrite.outLength, nullProbe.outLength);
  assert.equal(nullShort?.status, -3);
  assert.equal(nullShort?.calls, 1);
  assert.equal(nullShort?.outLength, nullProbe.outLength);
  assert.ok(nullShort?.payload.every((value) => value === 0xa5), 'buffer-too-small 不得写入部分 payload');
  assert.equal(completeWrite.calls, 1);

  const maxAgeProbe = records.get('max_age_60000_probe');
  const maxAgeWrite = resultOf(records, 'max_age_60000_write');
  const maxAgeShort = records.get('max_age_60000_short');
  assert.equal(maxAgeProbe?.status, -3);
  assert.equal(maxAgeWrite.outLength, maxAgeProbe.outLength);
  assert.equal(maxAgeShort?.status, -3);
  assert.equal(maxAgeShort?.outLength, maxAgeProbe.outLength);

  for (const name of [
    'max_age_60001',
    'query_pointer',
    'output_pointer',
    'out_length_pointer',
    'empty_query',
    'nonempty_zero_query',
    'unknown_query_field',
    'noncanonical_query',
    'query_type_error',
  ]) {
    const record = records.get(name);
    assert.ok(record, `fixture 缺少错误记录：${name}`);
    assert.equal(record.calls, 0, `${name} 失败必须在 PAL 前返回`);
    assert.equal(record.outLength, 0, `${name} 失败不得提交 payload`);
  }
  assert.equal(records.get('max_age_60001')?.status, -2);
  assert.equal(records.get('pal_failure')?.status, -5, 'PAL 既有 status 必须原样传播');
  assert.equal(records.get('pal_failure')?.calls, 1);
  assert.equal(records.get('pal_failure')?.outLength, 0);
  assert.equal(records.get('query_pointer')?.status, -1);
  assert.equal(records.get('output_pointer')?.status, -1);
  assert.equal(records.get('out_length_pointer')?.status, -1);
  assert.equal(records.get('empty_query')?.status, -2);
  assert.equal(records.get('nonempty_zero_query')?.status, -2);
  assert.equal(records.get('unknown_query_field')?.status, -2);
  assert.equal(records.get('noncanonical_query')?.status, -2);
  assert.equal(records.get('query_type_error')?.status, -2);
  assert.equal(records.get('query_pointer')?.payload.toString('hex'), 'a5');
  assert.equal(records.get('empty_query')?.payload.toString('hex'), 'a5');
  for (const name of ['nonempty_zero_query', 'unknown_query_field', 'noncanonical_query', 'query_type_error']) {
    assert.equal(records.get(name)?.payload.toString('hex'), 'a5', `${name} 不得写入错误响应`);
  }
});
