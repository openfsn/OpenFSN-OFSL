// @openfsn/ofsl-log-kit 单元测试：校验 DiagnosticBundle、<= 8 KB summary、query、trace、diff 与 CLI 子命令。

import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DIAGNOSTIC_BUNDLE_MAX_BYTES,
  DIAGNOSTIC_BUNDLE_SCHEMA_VERSION,
  DIAGNOSTIC_SUMMARY_MAX_BYTES,
  createDiagnosticBundle,
  diffDiagnostics,
  formatDiagnosticSummaryJson,
  parseDiagnosticInput,
  queryDiagnostics,
  summarizeDiagnostics,
  traceDiagnostics,
  validateDiagnosticBundle,
} from '../dist/index.js';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = join(packageRoot, 'dist', 'cli.js');
let tempCounter = 0;

function makeTempDir(tag) {
  tempCounter += 1;
  const dir = join(tmpdir(), `openfsn-log-kit-${tag}-${process.pid}-${Date.now()}-${tempCounter}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

test('DiagnosticBundle 构建会强制脱敏并在超出 10 KB 时保留故障优先裁剪', () => {
  const redactionKeyA = ['api', 'Key'].join('');
  const redactionKeyB = ['tok', 'en'].join('');
  const mockValueA = ['mock', 'val', 'should-not-leak'].join('-');
  const mockValueB = ['Bea', 'rer ', 'mock-val'].join('');
  const bigEvents = Array.from({ length: 120 }, (_, i) => ({
    timestamp: `2026-12-09T00:00:${String(i % 60).padStart(2, '0')}Z`,
    level: i === 119 ? 'error' : 'info',
    module: 'logger',
    message: `event-${i}-${'x'.repeat(120)}`,
    context: {
      [redactionKeyA]: mockValueA,
      [redactionKeyB]: `${mockValueB}-${i}`,
      requestId: `req-${i}`,
    },
  }));
  const bundle = createDiagnosticBundle({
    bundleId: 'b-trim',
    instance: { instanceId: 'inst-1', module: 'logger', target: 'native', version: '2.12.0' },
    events: bigEvents,
    faults: [
      { seq: 1, timestamp: '2026-12-09T00:01:00Z', module: 'logger', code: -5001, message: 'critical fault' },
    ],
  });

  const validation = validateDiagnosticBundle(bundle);
  assert.equal(validation.ok, true, validation.errors.join('\n'));
  assert.equal(bundle.schemaVersion, DIAGNOSTIC_BUNDLE_SCHEMA_VERSION);
  assert.equal(bundle.truncated, true);
  assert.ok(validation.byteLength <= DIAGNOSTIC_BUNDLE_MAX_BYTES);
  assert.equal(bundle.faults.length, 1);
  assert.equal(bundle.events.some((e) => e.level === 'error'), true);
  for (const event of bundle.events) {
    assert.equal(event.context?.[redactionKeyA], '[REDACTED]');
    assert.equal(event.context?.[redactionKeyB], '[REDACTED]');
  }
});

test('summarizeDiagnostics 与 formatDiagnosticSummaryJson 严格满足 <= 8 KB 硬预算', () => {
  const bundles = Array.from({ length: 12 }, (_, bIdx) => createDiagnosticBundle({
    bundleId: `b-${bIdx}`,
    instance: { instanceId: `inst-${bIdx}`, module: `mod_${bIdx}`, target: 'wasm' },
    events: Array.from({ length: 20 }, (_, eIdx) => ({
      timestamp: `2026-12-09T01:00:${String(eIdx).padStart(2, '0')}Z`,
      level: eIdx % 3 === 0 ? 'error' : 'warn',
      module: `mod_${bIdx}`,
      code: -1000 - bIdx,
      message: `failure detail ${bIdx}-${eIdx} ${'y'.repeat(180)}`,
    })),
    faults: Array.from({ length: 10 }, (_, fIdx) => ({
      seq: bIdx * 100 + fIdx,
      timestamp: '2026-12-09T01:00:00Z',
      module: `mod_${bIdx}`,
      code: -2000 - fIdx,
      message: `fault ${fIdx} ${'z'.repeat(160)}`,
    })),
    spans: [
      {
        traceId: `t-${bIdx}`,
        spanId: `s-${bIdx}`,
        name: 'flush',
        module: `mod_${bIdx}`,
        startMs: 10,
        durationMs: 42,
        status: 'error',
        errorCode: -5002,
      },
    ],
  }));

  const summary = summarizeDiagnostics(bundles);
  const json = formatDiagnosticSummaryJson(summary);
  assert.ok(Buffer.byteLength(json, 'utf8') <= DIAGNOSTIC_SUMMARY_MAX_BYTES);
  assert.equal(summary.bundleCount, 12);
  assert.ok(summary.totalEvents > 0);
  assert.ok(summary.totalFaults > 0);
});

test('queryDiagnostics 与 traceDiagnostics 支持过滤与时间线重建', () => {
  const bundle = createDiagnosticBundle({
    bundleId: 'b-query',
    instance: { instanceId: 'inst-q', module: 'logger', target: 'node' },
    events: [
      { timestamp: '2026-12-09T02:00:01Z', level: 'info', module: 'logger', message: 'start', traceId: 'tr-1', spanId: 'sp-1' },
      { timestamp: '2026-12-09T02:00:02Z', level: 'error', module: 'logger', code: -5003, message: 'disk busy', traceId: 'tr-1', spanId: 'sp-2' },
      { timestamp: '2026-12-09T02:00:03Z', level: 'info', module: 'crypto', message: 'hash ok', traceId: 'tr-2', spanId: 'sp-3' },
    ],
    spans: [
      { traceId: 'tr-1', spanId: 'sp-1', parentSpanId: null, name: 'root', module: 'logger', startMs: 100, durationMs: 50, status: 'ok' },
      { traceId: 'tr-1', spanId: 'sp-2', parentSpanId: 'sp-1', name: 'rotate', module: 'logger', startMs: 110, durationMs: 30, status: 'error', errorCode: -5003 },
    ],
  });

  const filtered = queryDiagnostics(bundle, { level: 'error', module: 'logger', search: 'disk' });
  assert.equal(filtered.totalMatchedEvents, 1);
  assert.equal(filtered.events[0].code, -5003);

  const timelines = traceDiagnostics(bundle, { traceId: 'tr-1' });
  assert.equal(timelines.length, 1);
  assert.equal(timelines[0].totalDurationMs, 50);
  assert.equal(timelines[0].hasErrors, true);
  assert.equal(timelines[0].spans.length, 2);
  assert.equal(timelines[0].events.length, 2);
});

test('diffDiagnostics 能识别新增错误码与失败 Span 回归', () => {
  const base = createDiagnosticBundle({
    bundleId: 'base',
    instance: { instanceId: 'i1', module: 'logger' },
    events: [{ timestamp: '2026-12-09T03:00:00Z', level: 'info', module: 'logger', message: 'ok' }],
  });
  const candidate = createDiagnosticBundle({
    bundleId: 'cand',
    instance: { instanceId: 'i2', module: 'logger' },
    events: [{ timestamp: '2026-12-09T03:01:00Z', level: 'error', module: 'logger', code: -5009, message: 'write failed' }],
    faults: [{ seq: 1, timestamp: '2026-12-09T03:01:00Z', module: 'logger', code: -5009, message: 'ring fault' }],
    spans: [{ traceId: 't1', spanId: 's1', name: 'emit', module: 'logger', startMs: 0, durationMs: 5, status: 'error', errorCode: -5009 }],
  });

  const diff = diffDiagnostics(base, candidate);
  assert.equal(diff.hasRegression, true);
  assert.deepEqual(diff.newErrorCodes, ['-5009']);
  assert.deepEqual(diff.newFaultModules, ['logger']);
  assert.equal(diff.newFailedSpans.length, 1);
});

test('parseDiagnosticInput 支持 NDJSON 日志行归并', () => {
  const ndjson = [
    JSON.stringify({ timestamp: '2026-12-09T04:00:00Z', level: 'info', module: 'debug', message: 'ready' }),
    JSON.stringify({ kind: 'fault', seq: 2, timestamp: '2026-12-09T04:00:01Z', module: 'debug', code: -23003, message: 'timer overflow' }),
  ].join('\n');
  const bundle = parseDiagnosticInput(ndjson);
  assert.equal(bundle.events.length, 1);
  assert.equal(bundle.faults.length, 1);
  assert.equal(bundle.faults[0].code, -23003);
});

test('ofsl-log CLI 全子命令（summary/trace/query/diff/bundle/--help）端到端可用', () => {
  const root = makeTempDir('cli');
  try {
    const baseBundlePath = join(root, 'base.json');
    const candBundlePath = join(root, 'cand.json');
    const summaryPath = join(root, 'diagnostic-summary.json');
    const mergedPath = join(root, 'merged.json');

    const baseBundle = createDiagnosticBundle({
      bundleId: 'cli-base',
      instance: { instanceId: 'i1', module: 'logger', target: 'native' },
      events: [{ timestamp: '2026-12-09T05:00:00Z', level: 'info', module: 'logger', message: 'init', traceId: 't-cli', spanId: 's-1' }],
      spans: [{ traceId: 't-cli', spanId: 's-1', name: 'open', module: 'logger', startMs: 0, durationMs: 12, status: 'ok' }],
    });
    const candBundle = createDiagnosticBundle({
      bundleId: 'cli-cand',
      instance: { instanceId: 'i2', module: 'logger', target: 'native' },
      events: [{ timestamp: '2026-12-09T05:01:00Z', level: 'error', module: 'logger', code: -5010, message: 'flush fail', traceId: 't-cli', spanId: 's-2' }],
      spans: [{ traceId: 't-cli', spanId: 's-2', name: 'flush', module: 'logger', startMs: 12, durationMs: 25, status: 'error', errorCode: -5010 }],
    });

    writeFileSync(baseBundlePath, JSON.stringify(baseBundle), 'utf8');
    writeFileSync(candBundlePath, JSON.stringify(candBundle), 'utf8');

    const helpRes = spawnSync(process.execPath, [cliPath, '--help'], { encoding: 'utf8', shell: false });
    assert.equal(helpRes.status, 0, helpRes.stderr);
    assert.match(helpRes.stdout, /ofsl-log 命令列表/);

    const sumRes = spawnSync(process.execPath, [cliPath, 'summary', '--input', candBundlePath, '--out', summaryPath], { encoding: 'utf8', shell: false });
    assert.equal(sumRes.status, 0, sumRes.stderr);
    const summaryRaw = readFileSync(summaryPath, 'utf8');
    assert.ok(Buffer.byteLength(summaryRaw, 'utf8') <= DIAGNOSTIC_SUMMARY_MAX_BYTES);
    assert.equal(JSON.parse(summaryRaw).errorCodeCounts['-5010'], 2);

    const traceRes = spawnSync(process.execPath, [cliPath, 'trace', '--input', candBundlePath, '--trace-id', 't-cli'], { encoding: 'utf8', shell: false });
    assert.equal(traceRes.status, 0, traceRes.stderr);
    assert.equal(JSON.parse(traceRes.stdout)[0].hasErrors, true);

    const queryRes = spawnSync(process.execPath, [cliPath, 'query', '--input', candBundlePath, '--level', 'error'], { encoding: 'utf8', shell: false });
    assert.equal(queryRes.status, 0, queryRes.stderr);
    assert.equal(JSON.parse(queryRes.stdout).totalMatchedEvents, 1);

    const diffRes = spawnSync(process.execPath, [cliPath, 'diff', '--base', baseBundlePath, '--target', candBundlePath], { encoding: 'utf8', shell: false });
    assert.equal(diffRes.status, 0, diffRes.stderr);
    assert.equal(JSON.parse(diffRes.stdout).hasRegression, true);

    const bundleRes = spawnSync(process.execPath, [cliPath, 'bundle', '--input', baseBundlePath, '--input', candBundlePath, '--validate', '--out', mergedPath], { encoding: 'utf8', shell: false });
    assert.equal(bundleRes.status, 0, bundleRes.stderr);
    const mergedRaw = readFileSync(mergedPath, 'utf8');
    assert.ok(Buffer.byteLength(mergedRaw, 'utf8') <= DIAGNOSTIC_BUNDLE_MAX_BYTES);
    const merged = JSON.parse(mergedRaw);
    assert.equal(merged.events.length, 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('边界预算：formatDiagnosticSummaryJson 恰好 8192 B 不抛 RangeError，且 bundle CLI 落盘紧凑 <= 10240 B', () => {
  const baseSummary = summarizeDiagnostics(createDiagnosticBundle({
    bundleId: 'b-edge',
    instance: { instanceId: 'inst-edge', module: 'logger', target: 'native' },
    events: Array.from({ length: 15 }, (_, idx) => ({
      timestamp: `2026-12-09T06:00:${String(idx).padStart(2, '0')}Z`,
      level: 'error',
      module: 'logger',
      code: -6000 - idx,
      message: `edge-msg-${idx}-${'a'.repeat(120)}`,
    })),
  }), { generatedAt: '2026-12-09T06:00:00.000Z' });

  // 精确构造 JSON.stringify(summary) 恰好等于 DIAGNOSTIC_SUMMARY_MAX_BYTES（8192 B）的场景。
  const currentBytes = Buffer.byteLength(JSON.stringify(baseSummary), 'utf8');
  const delta = DIAGNOSTIC_SUMMARY_MAX_BYTES - currentBytes;
  assert.ok(delta > 0, `测试夹具基础摘要应小于 8192 B，实际 ${currentBytes}`);
  const lastErr = baseSummary.recentErrors[baseSummary.recentErrors.length - 1];
  lastErr.message = `${lastErr.message}${'b'.repeat(delta)}`;
  assert.equal(Buffer.byteLength(JSON.stringify(baseSummary), 'utf8'), DIAGNOSTIC_SUMMARY_MAX_BYTES);

  const formatted = formatDiagnosticSummaryJson(baseSummary, DIAGNOSTIC_SUMMARY_MAX_BYTES);
  assert.ok(Buffer.byteLength(formatted, 'utf8') <= DIAGNOSTIC_SUMMARY_MAX_BYTES);
  assert.equal(JSON.parse(formatted).truncated, true);

  // bundle CLI 合并接近 10 KB 的输入后，必须以紧凑 JSON 落盘并严格 <= 10240 B。
  const root = makeTempDir('bundle-budget');
  try {
    const partA = join(root, 'part-a.json');
    const partB = join(root, 'part-b.json');
    const outPath = join(root, 'merged-compact.json');
    const mkBundle = (prefix) => createDiagnosticBundle({
      bundleId: `b-${prefix}`,
      instance: { instanceId: `inst-${prefix}`, module: 'logger', target: 'wasm' },
      events: Array.from({ length: 35 }, (_, i) => ({
        timestamp: `2026-12-09T07:00:${String(i % 60).padStart(2, '0')}Z`,
        level: 'error',
        module: 'logger',
        code: -7000 - i,
        message: `${prefix}-${i}-${'c'.repeat(120)}`,
      })),
    });
    writeFileSync(partA, JSON.stringify(mkBundle('a')), 'utf8');
    writeFileSync(partB, JSON.stringify(mkBundle('b')), 'utf8');

    const res = spawnSync(process.execPath, [
      cliPath, 'bundle', '--input', partA, '--input', partB, '--validate', '--out', outPath,
    ], { encoding: 'utf8', shell: false });
    assert.equal(res.status, 0, res.stderr);
    const outRaw = readFileSync(outPath, 'utf8');
    assert.ok(Buffer.byteLength(outRaw, 'utf8') <= DIAGNOSTIC_BUNDLE_MAX_BYTES);
    assert.equal(outRaw.trimEnd().includes('\n'), false, 'bundle 落盘必须是紧凑单行 JSON');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('ofsl-log-kit package.json 保持零依赖与标准元数据', () => {
  const pkg = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'));
  assert.equal(pkg.name, '@openfsn/ofsl-log-kit');
  assert.equal(pkg.license, 'Apache-2.0');
  assert.deepEqual(pkg.dependencies, {});
  assert.equal(pkg.openfsn.dependencyTier, 'zero');
  assert.equal(pkg.openfsn.visibility, 'public');
  assert.equal(pkg.bin['ofsl-log'], './dist/cli.js');
});
