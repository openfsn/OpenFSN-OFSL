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
const fixturePath = resolve(repoRoot, 'tests/modules/platform/capabilityListCoreFixture.cpp');
const corePath = resolve(repoRoot, 'cpp/core/platform/capability_list_core.cpp');

function findCompiler() {
  const visualStudioCl = 'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Tools\\MSVC\\14.44.35207\\bin\\Hostx64\\x64\\cl.exe';
  if (existsSync(visualStudioCl)) {
    const visualStudioRoot = 'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools';
    const batchPath = [
      `${visualStudioRoot}\\VC\\Auxiliary\\Build\\vcvars64.bat`,
      `${visualStudioRoot}\\Common7\\Tools\\VsDevCmd.bat`,
    ].find((candidate) => existsSync(candidate));
    if (!batchPath) throw new Error('发现 Visual Studio cl.exe，但未发现可加载的 x64 开发环境脚本');
    return {
      command: visualStudioCl,
      kind: 'cl',
      batchPath,
      shell: process.env.ComSpec || 'C:\\Windows\\System32\\cmd.exe',
    };
  }
  const candidates = process.platform === 'win32'
    ? [{ command: 'clang++', kind: 'clang++' }, { command: 'g++', kind: 'g++' }, { command: 'c++', kind: 'c++' }, { command: 'cl', kind: 'cl' }]
    : [{ command: 'clang++', kind: 'clang++' }, { command: 'g++', kind: 'g++' }, { command: 'c++', kind: 'c++' }];
  return candidates.find((candidate) => {
    const result = spawnSync(candidate.command, candidate.kind === 'cl' ? ['/nologo'] : ['--version'], {
      encoding: 'utf8',
      shell: false,
    });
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
  assert.ok(compiler, '需要可用的 C++20 编译器来运行 CapabilityListCore fixture');
  const tempRoot = resolve(repoRoot, 'temp');
  mkdirSync(tempRoot, { recursive: true });
  const tempDir = mkdtempSync(resolve(tempRoot, 'platform-p025-core-'));
  const executablePath = resolve(tempDir, process.platform === 'win32' ? 'capability-list-fixture.exe' : 'capability-list-fixture');
  try {
    const args = compilerArgs(compiler, executablePath, tempDir);
    let build;
    if (compiler.kind === 'cl' && compiler.batchPath) {
      const script = resolve(tempDir, 'build.cmd');
      const command = [compiler.command, ...args]
        .map((arg) => /[\s"]/u.test(arg) && !arg.startsWith('/Fe:') ? `"${arg}"` : arg)
        .join(' ');
      writeFileSync(script, [
        '@echo off',
        `call "${compiler.batchPath}"`,
        'if errorlevel 1 exit /b 1',
        command,
        'exit /b %errorlevel%',
        '',
      ].join('\r\n'), 'utf8');
      build = spawnSync(compiler.shell, ['/d', '/c', script], {
        cwd: repoRoot,
        encoding: 'utf8',
        shell: false,
      });
    } else {
      build = spawnSync(compiler.command, args, {
        cwd: repoRoot,
        encoding: 'utf8',
        shell: false,
        env: compiler.env,
      });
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
    records.set(name, {
      status: Number(status),
      calls: Number(calls),
      outLength: Number(outLength),
      payload: Buffer.from(payloadHex, 'hex'),
    });
  }
  return records;
}

function decode(records, name) {
  const record = records.get(name);
  assert.ok(record, `fixture 缺少记录：${name}`);
  assert.equal(record.status, 0, `${name} 必须成功`);
  assert.ok(record.calls > 0, `${name} 必须读取静态能力元数据`);
  assert.equal(record.outLength, record.payload.length, `${name} out_len 必须等于 payload 长度`);
  const text = record.payload.toString('utf8');
  const value = JSON.parse(text);
  assert.equal(text, JSON.stringify(value), `${name} 必须为 canonical JSON`);
  assert.deepEqual(Object.keys(value), ['items', 'meta', 'totalCount', 'truncated']);
  return { record, value };
}

function assertMeta(value, { coverage = 1, totalCount = '25', issues = [] } = {}) {
  assert.deepEqual(value.meta, {
    ageMs: 0,
    coverage,
    issues,
    observedAtUtc: '2024-09-05T19:33:20.123Z',
    source: 1,
    visibility: 1,
  });
  assert.equal(value.totalCount, totalCount);
}

test('P025 CapabilityListCore fake PAL 覆盖固定25项、过滤、截断、输入、PAL失败与两阶段 ABI', () => {
  const records = readRecords(compileAndRun());

  const complete = decode(records, 'query_complete_write').value;
  assert.equal(complete.items.length, 25);
  assert.equal(complete.truncated, false);
  assertMeta(complete);
  assert.deepEqual(complete.items[0], {
    available: true,
    category: 13,
    name: 'platform.System.info',
    notes: null,
    reason: null,
    requiresPermission: false,
    source: 1,
    version: null,
  });
  assert.deepEqual(complete.items[5], {
    available: true,
    category: 2,
    name: 'platform.RAM.info',
    notes: null,
    reason: null,
    requiresPermission: false,
    source: 1,
    version: null,
  });
  assert.deepEqual(complete.items[24], {
    available: true,
    category: 13,
    name: 'platform.Capability.list',
    notes: null,
    reason: null,
    requiresPermission: false,
    source: 1,
    version: null,
  });
  assert.equal(complete.items[2].available, false);
  assert.equal(complete.items[2].name, 'platform.Machine.info');
  assert.equal(complete.items[2].reason, '能力尚未接入当前宿主');
  assert.equal(complete.items[2].notes, null);
  assert.equal(complete.items[2].requiresPermission, null);

  const cpu = decode(records, 'query_cpu_write').value;
  assert.equal(cpu.items.length, 1);
  assert.equal(cpu.totalCount, '1');
  assert.equal(cpu.items[0].name, 'platform.CPU.list');
  assertMeta(cpu, { totalCount: '1' });

  const truncated = decode(records, 'query_truncated_write').value;
  assert.equal(truncated.items.length, 3);
  assert.equal(truncated.totalCount, '25');
  assert.equal(truncated.truncated, true);
  assertMeta(truncated, {
    coverage: 2,
    issues: [{
      code: 0,
      field: 'items',
      message: 'items 按 maxItems 截断',
      reason: 5,
      severity: 1,
    }],
  });
  assert.deepEqual(truncated.items.map((item) => item.name), [
    'platform.System.info',
    'platform.Runtime.info',
    'platform.Machine.info',
  ]);

  const fresh = decode(records, 'query_fresh_write').value;
  assertMeta(fresh);

  for (const name of ['query_complete', 'query_cpu', 'query_truncated', 'query_fresh']) {
    assert.equal(records.get(`${name}_probe`)?.status, -3, `${name} probe 必须返回容量不足`);
    assert.equal(records.get(`${name}_short`)?.status, -3, `${name} short 必须返回容量不足`);
    assert.ok(records.get(`${name}_short`)?.payload.every((value) => value === 0xa5));
  }

  for (const name of [
    'empty_query',
    'nonempty_zero_category',
    'nonempty_zero_options',
    'unknown_request_field',
    'missing_options_field',
    'invalid_category',
    'invalid_max_items',
    'invalid_max_age',
    'noncanonical_request',
  ]) {
    assert.equal(records.get(name)?.status, -2, `${name} 必须返回 invalid arg`);
    assert.equal(records.get(name)?.calls, 0, `${name} 失败不得调用 PAL`);
    assert.equal(records.get(name)?.outLength, 0, `${name} 失败不得提交 payload`);
  }

  assert.equal(records.get('pal_failure')?.status, -999);
  assert.equal(records.get('pal_failure')?.calls, 0);
  assert.equal(records.get('pal_failure')?.outLength, 0);
  assert.equal(records.get('pal_failure')?.payload.toString('hex'), 'a5');

  assert.equal(records.get('json_budget')?.status, -6);
  assert.equal(records.get('json_budget')?.outLength, 0);
  assert.equal(records.get('json_budget')?.payload.toString('hex'), 'a5');

  assert.equal(records.get('invalid_pal_text')?.status, -999);
  assert.ok(records.get('invalid_pal_text')?.calls > 0);
  assert.equal(records.get('invalid_pal_text')?.outLength, 0);
  assert.equal(records.get('invalid_pal_text')?.payload.toString('hex'), 'a5');

  for (const name of ['query_pointer', 'output_pointer', 'out_length_pointer']) {
    assert.equal(records.get(name)?.status, -1, `${name} 必须返回 null pointer`);
    assert.equal(records.get(name)?.calls, 0, `${name} 失败不得调用 PAL`);
  }
});
