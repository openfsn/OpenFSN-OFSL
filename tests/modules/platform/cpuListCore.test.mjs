import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { cleanupRepoTempDir } from '../../framework/temp-root.mjs';
import { runGenerator } from '../../../scripts/generator/generate-from-idl.mjs';
import { resolveOfslOutputLayout } from '../../../scripts/lib/ofsl-output-layout.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..', '..');
const fixturePath = resolve(repoRoot, 'tests/modules/platform/cpuListCoreFixture.cpp');
const corePath = resolve(repoRoot, 'cpp/core/hardware/cpu_list_core.cpp');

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

function compilerArgs(compiler, executablePath, tempDir, canonicalAdapterPath) {
  const includeRoot = resolve(repoRoot, 'cpp');
  const moduleCoreInclude = resolve(repoRoot, 'cpp/core/hardware');
  const generatedCInclude = resolve(repoRoot, 'cpp/c_api');
  const runtimeInclude = resolve(repoRoot, 'cpp/runtime');
  if (compiler.kind === 'cl') {
    return [
      '/nologo',
      '/std:c++20',
      '/EHsc',
      '/W4',
      '/WX',
      '/utf-8',
      `/I${includeRoot}`,
      `/I${moduleCoreInclude}`,
      `/I${generatedCInclude}`,
      `/I${runtimeInclude}`,
      fixturePath,
      corePath,
      canonicalAdapterPath,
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
    `-I${moduleCoreInclude}`,
    `-I${generatedCInclude}`,
    `-I${runtimeInclude}`,
    fixturePath,
    corePath,
    canonicalAdapterPath,
    '-pthread',
    '-o',
    executablePath,
  ];
}

function compileAndRun() {
  const compiler = findCompiler();
  assert.ok(compiler, '需要可用的 C++20 编译器来运行 CPUListCore fixture');
  const tempRoot = resolve(repoRoot, 'temp');
  mkdirSync(tempRoot, { recursive: true });
  const tempDir = mkdtempSync(resolve(tempRoot, 'platform-p005-core-'));
  try {
    writeFileSync(resolve(tempDir, 'README.md'), [
      '# P005 CPUListCore 测试临时输出',
      '',
      '用途：为当前 hardware IDL 生成冷 fixture adapter，并在隔离目录编译 fake PAL 测试。',
      '所有者：本次测试运行。',
      '',
    ].join('\n'), 'utf8');
    const fixtureLayout = resolveOfslOutputLayout({
      sourceRoot: repoRoot,
      outputBaseRoot: tempDir,
      mode: 'development',
    });
    const canonicalAdapterPath = resolve(fixtureLayout.paths.generated, 'cpp/hardware/hardware_canonical_adapter.cpp');
    assert.equal(existsSync(canonicalAdapterPath), false, '冷测试输出根不得复用既有 hardware adapter');

    const generation = runGenerator({
      outputRoot: tempDir,
      generatedRoot: fixtureLayout.paths.generated,
      mode: fixtureLayout.paths.mode,
      candidateId: fixtureLayout.paths.candidateId,
      moduleName: 'hardware',
    });
    assert.deepEqual(generation.failures, [], '真实 Generator 必须从当前 hardware IDL 生成 fixture 依赖');
    assert.deepEqual(generation.jobs.map((job) => job.moduleName), ['hardware'], 'fixture 只生成显式 hardware 单模块');
    assert.ok(existsSync(canonicalAdapterPath), '真实 Generator 必须生成 hardware canonical adapter');

    const buildDirectory = resolve(tempDir, 'native-build');
    mkdirSync(buildDirectory, { recursive: true });
    const executablePath = resolve(buildDirectory, process.platform === 'win32' ? 'cpu-list-fixture.exe' : 'cpu-list-fixture');
    const args = compilerArgs(compiler, executablePath, buildDirectory, canonicalAdapterPath);
    let build;
    if (compiler.kind === 'cl' && compiler.batchPath) {
      const script = resolve(buildDirectory, 'build.cmd');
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
    cleanupRepoTempDir(repoRoot, tempDir);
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

function decoded(records, name) {
  const record = records.get(name);
  assert.ok(record, `fixture 缺少记录：${name}`);
  assert.equal(record.status, 0, `${name} 必须成功`);
  assert.ok(record.calls > 0, `${name} 必须读取 PAL 快照`);
  assert.equal(record.outLength, record.payload.length, `${name} out_len 必须等于 payload 长度`);
  const text = record.payload.toString('utf8');
  const value = JSON.parse(text);
  assert.equal(text, JSON.stringify(value), `${name} 必须为 canonical JSON`);
  assert.deepEqual(Object.keys(value), ['items', 'meta', 'totalCount', 'truncated']);
  return { record, value };
}

function assertMeta(value, { coverage = 1, issues = [] } = {}) {
  assert.deepEqual(value.meta, {
    ageMs: 0,
    coverage,
    issues,
    observedAtUtc: '2024-09-05T19:33:20.123Z',
    source: 1,
    visibility: 1,
  });
}

test('P005 CPUListCore fake PAL 覆盖物理封装、聚合降级、未知字段、uint64、容量边界与错误优先级', () => {
  const records = readRecords(compileAndRun());

  const complete = decoded(records, 'complete_write').value;
  assert.equal(complete.items.length, 1);
  assert.equal(complete.totalCount, '1');
  assert.equal(complete.truncated, false);
  assertMeta(complete);
  assert.deepEqual(complete.items[0], {
    architecture: 'X64',
    baseFrequencyHz: '9007199254740993',
    caches: [],
    instructionSets: [],
    logicalProcessors: 16,
    manufacturer: 'OpenFSN',
    maxFrequencyHz: '18014398509481985',
    model: 'CPU Fixture',
    physicalCores: 8,
  });

  const truncated = decoded(records, 'multiple_truncated_write').value;
  assert.equal(truncated.items.length, 1);
  assert.equal(truncated.totalCount, '2');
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

  const canonicalTruncated = decoded(records, 'unordered_truncated_write').value;
  assert.equal(canonicalTruncated.items.length, 1);
  assert.equal(canonicalTruncated.items[0].model, 'A CPU', '必须按完整 item canonical JSON 字节序排序后再截断');
  assert.equal(canonicalTruncated.totalCount, '2');
  assert.equal(canonicalTruncated.truncated, true);

  const truncatedNull = decoded(records, 'multiple_truncated_null_write').value;
  assert.equal(truncatedNull.items.length, 1);
  assert.equal(truncatedNull.totalCount, '2');
  assert.equal(truncatedNull.truncated, true);
  assertMeta(truncatedNull, {
    coverage: 2,
    issues: [{
      code: 0,
      field: 'items',
      message: 'items 按 maxItems 截断',
      reason: 5,
      severity: 1,
    }],
  });
  assert.ok(
    truncatedNull.meta.issues.every((issue) => !issue.field.startsWith('items[1].')),
    '截断后不得保留不可见 item 的悬空 issue 索引',
  );

  const aggregated = decoded(records, 'aggregated_write').value;
  assert.equal(aggregated.items.length, 1, '聚合来源只能输出单项');
  assert.equal(aggregated.truncated, false);
  assertMeta(aggregated, {
    coverage: 2,
    issues: [{
      code: -5,
      field: 'items',
      message: 'CPU 拓扑来源为聚合信息',
      reason: 5,
      severity: 2,
    }],
  });

  const fresh = decoded(records, 'fresh_write').value;
  assert.equal(fresh.meta.ageMs, 0);

  const unknown = decoded(records, 'unknown_fields_write').value;
  assertMeta(unknown, {
    coverage: 2,
    issues: [
      { code: -5, field: 'items[0].baseFrequencyHz', message: 'CPU 字段不可用', reason: 1, severity: 2 },
      { code: -5, field: 'items[0].maxFrequencyHz', message: 'CPU 字段不可用', reason: 1, severity: 2 },
      { code: -5, field: 'items[0].caches', message: 'CPU 字段不可用', reason: 1, severity: 2 },
    ],
  });
  assert.equal(unknown.items[0].manufacturer, 'OpenFSN');
  assert.equal(unknown.items[0].model, 'Unknown Fixture');
  assert.equal(unknown.items[0].architecture, 'X64');
  assert.equal(unknown.items[0].physicalCores, 8);
  assert.equal(unknown.items[0].logicalProcessors, 16);
  assert.equal(unknown.items[0].baseFrequencyHz, null);
  assert.equal(unknown.items[0].maxFrequencyHz, null);
  assert.equal(unknown.items[0].caches, null);
  assert.deepEqual(unknown.items[0].instructionSets, []);

  const invalidArchitecture = decoded(records, 'invalid_architecture_write').value;
  assert.equal(invalidArchitecture.items[0].architecture, null, '闭集外架构不得进入响应');
  assertMeta(invalidArchitecture, {
    coverage: 2,
    issues: [{
      code: -999,
      field: 'items[0].architecture',
      message: 'CPU 架构来源值非法',
      reason: 7,
      severity: 3,
    }],
  });

  const allEmpty = records.get('all_empty_summary');
  assert.equal(allEmpty?.status, 0);
  assert.equal(allEmpty?.calls, 1);
  assert.equal(allEmpty?.outLength, 9, '全空 item 的九个 nullable 字段都必须有 issue');
  assert.deepEqual([...allEmpty.payload], [4, 2], '全空 item 必须为 UNAVAILABLE/PARTIAL');

  const emptyList = records.get('empty_list_summary');
  assert.equal(emptyList?.status, 0);
  assert.equal(emptyList?.calls, 1);
  assert.equal(emptyList?.outLength, 0);
  assert.deepEqual([...emptyList.payload], [1, 1], '成功观测到空集合必须为 PUBLIC/COMPLETE，不能冒充宿主不支持');

  const nestedUnknown = records.get('nested_unknown_summary');
  assert.equal(nestedUnknown?.status, 0);
  assert.equal(nestedUnknown?.calls, 1);
  assert.equal(nestedUnknown?.outLength, 2);
  assert.equal(
    nestedUnknown?.payload.toString('utf8'),
    'items[0].caches[0].sizeBytes\nitems[0].caches[0].lineBytes\n',
    '嵌套 cache null 字段必须使用可定位路径',
  );

  const boundedSelection = records.get('large_provider_bounded_selection');
  assert.equal(boundedSelection?.status, 0, '大 provider 列表的 canonical 选择不得为全部 items 同时保留排序 key');
  assert.equal(boundedSelection?.calls, 1);
  assert.equal(boundedSelection?.outLength, 4097, 'totalCount 必须保留截断前精确数量');
  assert.equal(boundedSelection?.payload.toString('utf8'), 'CPU 00000', '有界选择必须保持完整 canonical 排序后取首项');

  for (const name of ['complete', 'multiple_truncated', 'unordered_truncated', 'aggregated', 'fresh', 'unknown_fields', 'invalid_architecture']) {
    assert.equal(records.get(`${name}_probe`)?.status, -3, `${name} probe 必须返回 buffer too small`);
    assert.equal(records.get(`${name}_short`)?.status, -3, `${name} short 必须返回 buffer too small`);
    assert.ok(records.get(`${name}_short`)?.payload.every((value) => value === 0xa5));
  }

  assert.equal(records.get('cache_budget_gap_probe')?.status, -3, '合法 depth5 cache 必须先返回所需容量');
  const cacheBudget = decoded(records, 'cache_budget_gap_write').value;
  assertMeta(cacheBudget);
  assert.deepEqual(cacheBudget.items[0], {
    architecture: 'X64',
    baseFrequencyHz: '3200000000',
    caches: [{ level: 3, lineBytes: 64, sizeBytes: '9007199254740993' }],
    instructionSets: [],
    logicalProcessors: 16,
    manufacturer: 'OpenFSN',
    maxFrequencyHz: '4800000000',
    model: 'CacheFixture',
    physicalCores: 8,
  }, 'depth5 cache 必须输出完整 canonical 字段');

  for (const name of ['cache_budget_gap']) {
    assert.equal(records.get(`${name}_probe`)?.status, -3);
    assert.equal(records.get(`${name}_short`)?.status, -3);
    assert.ok(records.get(`${name}_short`)?.payload.every((value) => value === 0xa5));
  }

  assert.equal(records.get('p005_budget_depth5')?.status, 0);
  for (const name of ['p005_budget_depth6', 'p005_budget_nodes4097', 'p005_budget_bytes_over']) {
    assert.equal(records.get(name)?.status, -6, `${name} 必须保持 resource exhausted`);
  }
  assert.equal(records.get('p005_budget_nodes4096')?.status, 0);

  for (const name of [
    'empty_options',
    'nonempty_zero_options',
    'unknown_request_field',
    'missing_options_field',
    'invalid_max_items_zero',
    'invalid_max_items_high',
    'invalid_max_age',
    'noncanonical_options',
  ]) {
    assert.equal(records.get(name)?.status, -2, `${name} 必须返回 invalid arg`);
    assert.equal(records.get(name)?.calls, 0, `${name} 失败不得调用 PAL`);
    assert.equal(records.get(name)?.outLength, 0, `${name} 失败不得提交 payload`);
  }

  assert.equal(records.get('invalid_source')?.status, -999);
  assert.equal(records.get('invalid_source')?.calls, 0, '非法 source 必须在 PAL 采集前失败');
  assert.equal(records.get('pal_failure')?.status, -999);
  assert.equal(records.get('pal_failure')?.calls, 1);
  assert.equal(records.get('pal_failure')?.outLength, 0);
  assert.equal(records.get('pal_failure')?.payload.toString('hex'), 'a5');

  for (const name of ['options_pointer', 'output_pointer', 'out_length_pointer']) {
    assert.equal(records.get(name)?.status, -1, `${name} 必须返回 null pointer`);
    assert.equal(records.get(name)?.calls, 0);
  }
});
