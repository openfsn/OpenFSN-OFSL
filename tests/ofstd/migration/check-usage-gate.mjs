import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  collectUsageSourceFiles,
  findStaleUsageAllowlistEntries,
  runUsageGate,
  validateUsageAllowlist,
} from '../../../scripts/quality/check-ofstd-usage.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';

const REVIEW_VERSION = '0.9.0';

test('usage gate 只扫描 active Core，staged module 激活前不得污染既有 v0.9 门禁', () => {
  const paths = new Set(collectUsageSourceFiles().map((file) => file.path));
  assert.equal(paths.has('cpp/core/crypto_primitives/crypto_primitives_digest.cpp'), true);
  assert.equal(paths.has('cpp/core/memory_buffer/memory_buffer_core.cpp'), true);

  const fixtureRoot = mkRepoTempDir(process.cwd(), ['tests', 'usage-gate'], 'staged');
  try {
    mkdirSync(resolve(fixtureRoot, 'ofsl/registry'), { recursive: true });
    mkdirSync(resolve(fixtureRoot, 'cpp/core/active_demo'), { recursive: true });
    mkdirSync(resolve(fixtureRoot, 'cpp/core/staged_demo'), { recursive: true });
    mkdirSync(resolve(fixtureRoot, 'cpp/runtime'), { recursive: true });
    writeFileSync(resolve(fixtureRoot, 'ofsl/registry/modules.json'), JSON.stringify({
      modules: { active_demo: { stage: 'active' }, staged_demo: { stage: 'staged' } },
    }), 'utf8');
    writeFileSync(resolve(fixtureRoot, 'cpp/core/active_demo/active_demo_core.cpp'), '// active\n', 'utf8');
    writeFileSync(resolve(fixtureRoot, 'cpp/core/staged_demo/staged_demo_core.cpp'), '// staged\n', 'utf8');
    const fixturePaths = new Set(collectUsageSourceFiles(fixtureRoot).map((file) => file.path));
    assert.equal(fixturePaths.has('cpp/core/active_demo/active_demo_core.cpp'), true);
    assert.equal(fixturePaths.has('cpp/core/staged_demo/staged_demo_core.cpp'), false);
  } finally {
    cleanupRepoTempDir(process.cwd(), fixtureRoot);
  }
});

test('普通 Core 新增 STL 命中必须产生 blocking finding', () => {
  const result = runUsageGate({
    files: [{
      path: 'cpp/core/example/example_core.cpp',
      text: 'std::vector<int> values;\n',
    }],
    allowlist: [],
  });

  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].category, 'vector-bytes');
  assert.equal(result.findings[0].path, 'cpp/core/example/example_core.cpp');
});

test('普通 Core 直接 include 目标 STL 必须产生 blocking finding', () => {
  const result = runUsageGate({
    files: [{
      path: 'cpp/core/example/example_core.h',
      text: '#include <vector>\n',
    }],
    allowlist: [],
  });

  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].category, 'stl-include');
});

test('精确 allowlist 只能放行声明的类别，不能放行同路径其他类别', () => {
  const allowlist = [{
    path: 'cpp/runtime/ofsn_clock_provider.h',
    categories: ['vector-bytes'],
    lines: [1],
    owner: 'M-Runtime',
    reason: '宿主 provider 签名边界',
    reviewByVersion: REVIEW_VERSION,
  }];
  const result = runUsageGate({
    files: [{
      path: 'cpp/runtime/ofsn_clock_provider.h',
      text: 'std::vector<int> values;\nstd::vector<int> newValues;\nstd::map<int, int> lookup;\n',
    }],
    allowlist,
  });

  assert.deepEqual(result.findings.map(({ category, line }) => ({ category, line })), [
    { category: 'vector-bytes', line: 2 },
    { category: 'map-set', line: 3 },
  ]);
});

test('未登记 binary helper 与 throw 旁路必须产生 RED finding', () => {
  const result = runUsageGate({
    files: [{
      path: 'cpp/core/example/example_core.cpp',
      text: 'writeU32Be(buffer, value);\nthrow std::runtime_error("error");\n',
    }],
    allowlist: [],
  });

  assert.deepEqual(result.findings.map(({ category }) => category), ['binary-helper', 'exception-status']);
});

test('过期 allowlist 必须一次性聚合，不能用首个断言遮蔽其余 findings', () => {
  const staleEntries = findStaleUsageAllowlistEntries({
    findings: [{ path: 'cpp/core/example/example_core.cpp', category: 'vector-bytes' }],
    allowlist: [
      { path: 'cpp/core/example/example_core.cpp', categories: ['vector-bytes', 'map-set'] },
      { path: 'cpp/core/other/other_core.cpp', categories: ['string-text'] },
    ],
  });

  assert.deepEqual(staleEntries, [
    'cpp/core/example/example_core.cpp|map-set',
    'cpp/core/other/other_core.cpp|string-text',
  ]);
});

test('third-party 与 OFSTD Core 路径不进入普通语义层 gate', () => {
  const result = runUsageGate({
    files: [
      { path: 'third_party/example/source.cpp', text: 'std::vector<int> upstream;\n' },
      { path: 'cpp/core/ofstd/ofstd_storage.h', text: 'std::map<int, int> storage;\n' },
    ],
    allowlist: [],
  });

  assert.deepEqual(result.findings, []);
});

test('allowlist 缺字段、未知类别、过期版本必须 fail-closed', () => {
  assert.throws(
    () => validateUsageAllowlist({
      schemaVersion: '1.0.0',
      gate: 'ofstd-stl-usage',
      reviewByVersion: REVIEW_VERSION,
      entries: [{ path: 'cpp/core/example.cpp', categories: ['unknown'], reason: '缺 owner' }],
    }, { reviewVersion: REVIEW_VERSION }),
    /未知类别|owner/,
  );
  assert.throws(
    () => validateUsageAllowlist({
      schemaVersion: '1.0.0',
      gate: 'ofstd-stl-usage',
      reviewByVersion: '0.8.0',
      entries: [],
    }, { reviewVersion: REVIEW_VERSION }),
    /过期|reviewByVersion/,
  );
});
