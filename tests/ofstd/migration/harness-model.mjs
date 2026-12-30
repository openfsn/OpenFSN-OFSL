import assert from 'node:assert/strict';

const USAGE_RULES = [
  { category: 'vector-bytes', pattern: /\bstd::vector\b/ },
  { category: 'string-text', pattern: /\bstd::(?:string|string_view|wstring)\b/ },
  { category: 'map-set', pattern: /\bstd::(?:unordered_)?(?:map|set)\b/ },
  { category: 'optional-value', pattern: /\bstd::optional\b/ },
  { category: 'span-view', pattern: /\bstd::span\b/ },
  { category: 'binary-helper', pattern: /\b(?:read|append|write|put)U(?:8|16|32|64)(?:Be|Le)\b/ },
  { category: 'exception-status', pattern: /\b(?:try|catch|throw)\b/ },
];
const EXCLUDED_PATH = /(^|\/)(?:third_party|vendor|node_modules|dist|build|temp)(\/|$)/;
const HISTORICAL_SNAPSHOT_PATH = 'tests/ofstd/migration/behavior-snapshot.json';
const CURRENT_SNAPSHOT_PATH = 'tests/ofstd/migration/behavior-snapshot-rfc0029-current-v1.json';

export function validateHarnessManifest(manifest) {
  assert.equal(manifest?.schemaVersion, '1.0.0', 'harness manifest schemaVersion 无效');
  assert.equal(manifest.runner, 'tests/ofstd/migration/check-harness.mjs', '必须使用唯一共享 runner');
  assert.equal(manifest.inventoryPath, 'tests/ofstd/migration/inventory.json', 'harness inventory 路径漂移');
  assert.equal(manifest.historicalSnapshotPath, HISTORICAL_SNAPSHOT_PATH, 'historical snapshot 路径漂移');
  assert.equal(manifest.currentSnapshotPath, CURRENT_SNAPSHOT_PATH, 'current snapshot selector 漂移');
  assert.notEqual(manifest.historicalSnapshotPath, manifest.currentSnapshotPath, 'historical 与 current snapshot 必须分离');
  assert.equal(manifest.usageReportPath, 'tests/ofstd/migration/usage-report.json', 'harness usage report 路径漂移');
  assert.ok(Array.isArray(manifest.corpusPaths) && manifest.corpusPaths.length > 0, 'harness corpus 不能为空');
  assert.equal(new Set(manifest.corpusPaths).size, manifest.corpusPaths.length, 'harness corpus 不得重复');
  assert.equal(manifest.corpusPaths.some((path) => /migration.*harness/i.test(path)), false, 'corpus 不得指向模块私有 runner');
  return { status: 'valid', corpusCount: manifest.corpusPaths.length };
}
export function scanUsage(files, options = {}) {
  const allowlist = options.allowlist ?? [];
  const usageRules = options.includeStlIncludes
    ? [{ category: 'stl-include', pattern: /#include\s*<(?:vector|string|string_view|map|unordered_map|set|unordered_set|optional|span)>/ }, ...USAGE_RULES]
    : USAGE_RULES;
  const findings = [];
  for (const file of files) {
    const path = file.path.replaceAll('\\', '/');
    if (EXCLUDED_PATH.test(path) || path.startsWith('cpp/core/ofstd/')) continue;
    const lines = file.text.split(/\r?\n/);
    lines.forEach((line, index) => {
      for (const rule of usageRules) {
        if (!rule.pattern.test(line)
          || (rule.category === 'binary-helper' && line.includes('ofsl::ofstd::'))
          || isAllowed(path, rule.category, allowlist, index + 1)) continue;
        findings.push({
          path,
          line: index + 1,
          category: rule.category,
          reason: '普通 Core/Runtime 语义层存在未授权 OFSTD 旁路',
        });
      }
    });
  }
  findings.sort((left, right) => left.path.localeCompare(right.path) || left.line - right.line || left.category.localeCompare(right.category));
  return { findings, scannedFiles: files.length };
}

export function compareBehaviorSnapshots(baseline, current) {
  assert.equal(baseline?.schemaVersion, '1.0.0', 'baseline snapshot schemaVersion 无效');
  assert.equal(current?.schemaVersion, '1.0.0', 'current snapshot schemaVersion 无效');
  assertUniqueCaseIds(baseline.cases, 'baseline');
  assertUniqueCaseIds(current.cases, 'current');
  const baselineCases = baseline.cases.map(toBehaviorCaseFingerprint).sort((left, right) => left.id.localeCompare(right.id));
  const currentCases = current.cases.map(toBehaviorCaseFingerprint).sort((left, right) => left.id.localeCompare(right.id));
  assert.deepEqual(currentCases, baselineCases, '行为 snapshot 的 status/value/wire/ownership 已漂移');
  return { status: 'identical', caseCount: baselineCases.length };
}

export function validateStoredHarnessArtifacts({ manifest, usageReport, usageParts, historicalSnapshot, currentSnapshot, liveSnapshot }) {
  validateHarnessManifest(manifest);
  assert.equal(usageReport?.schemaVersion, '1.0.0', 'usage report schemaVersion 无效');
  assert.match(usageReport?.sourceCommit ?? '', /^[0-9a-f]{40}$/, 'usage report sourceCommit 必须是 40 位 commit');
  assert.match(usageReport?.formalCandidateCommit ?? '', /^[0-9a-f]{40}$/, 'usage report formalCandidateCommit 必须是 40 位 commit');
  assert.equal(usageReport.status, 'baseline-red', 'usage report 必须保持 pre-migration baseline-red');
  assert.equal(usageReport.scanner, 'tests/ofstd/migration/check-harness.mjs', 'usage report scanner 漂移');
  assert.ok(Number.isInteger(usageReport.scannedFiles) && usageReport.scannedFiles > 0, 'usage report scannedFiles 无效');
  assert.ok(Number.isInteger(usageReport.findingCount) && usageReport.findingCount > 0, 'usage report findingCount 无效');
  assert.ok(Array.isArray(usageReport.parts) && usageReport.parts.length > 0, 'usage report parts 不能为空');
  assert.equal(new Set(usageReport.parts).size, usageReport.parts.length, 'usage report parts 不得重复');
  for (const path of usageReport.parts) {
    assert.match(path, /^tests\/ofstd\/migration\/usage-report\/part-\d{3}\.jsonl$/, `usage report part 路径非法: ${path}`);
  }
  assert.ok(Array.isArray(usageParts), 'usage parts 必须是数组');
  assert.equal(usageParts.length, usageReport.parts.length, 'usage report part 数量漂移');
  const findingTotal = usageParts.reduce((sum, part) => {
    assert.ok(Array.isArray(part), 'usage report part 必须是 JSONL finding 数组');
    return sum + part.length;
  }, 0);
  assert.equal(findingTotal, usageReport.findingCount, 'usage report findingCount 与 part 总数不一致');
  validateHistoricalSnapshot(historicalSnapshot);
  const snapshotResult = compareBehaviorSnapshots(currentSnapshot, liveSnapshot);
  return {
    status: 'valid',
    findingCount: usageReport.findingCount,
    caseCount: snapshotResult.caseCount,
  };
}

function validateHistoricalSnapshot(snapshot) {
  assert.equal(snapshot?.schemaVersion, '1.0.0', 'historical snapshot schemaVersion 无效');
  assert.match(snapshot?.sourceCommit ?? '', /^[0-9a-f]{40}$/, 'historical snapshot sourceCommit 无效');
  assert.match(snapshot?.formalCandidateCommit ?? '', /^[0-9a-f]{40}$/, 'historical snapshot formalCandidateCommit 无效');
  assert.equal(snapshot?.source, 'tests/modules/ofstd', 'historical snapshot source 漂移');
  assert.ok(Array.isArray(snapshot?.cases) && snapshot.cases.length > 0, 'historical snapshot cases 不能为空');
  assertUniqueCaseIds(snapshot.cases, 'historical');
}

function isAllowed(path, category, allowlist, line) {
  return allowlist.some((entry) => {
    if (entry.path !== path || typeof entry.reason !== 'string' || entry.reason.trim().length === 0) return false;
    // WHY：支持按类别精确映射行号（categoryLines），避免同文件多类别合并为笛卡尔积放宽拦截。
    if (entry.categoryLines && typeof entry.categoryLines === 'object' && !Array.isArray(entry.categoryLines)) {
      const categoryLines = entry.categoryLines[category];
      return Array.isArray(categoryLines) && categoryLines.includes(line);
    }
    return Array.isArray(entry.categories)
      && entry.categories.includes(category)
      && (!Array.isArray(entry.lines) || entry.lines.includes(line));
  });
}

function assertUniqueCaseIds(cases, label) {
  assert.ok(Array.isArray(cases) && cases.length > 0, `${label} snapshot cases 不能为空`);
  const ids = cases.map((item) => item.id);
  assert.equal(ids.every((id) => typeof id === 'string' && id.length > 0), true, `${label} snapshot case id 无效`);
  assert.equal(new Set(ids).size, ids.length, `${label} snapshot case id 重复`);
}

function toBehaviorCaseFingerprint(item) {
  if (item?.kind !== 'manifest') {
    return {
      id: item?.id,
      unit: item?.unit,
      kind: item?.kind,
      method: item?.method,
      status: item?.status,
      value: item?.value,
      wire: item?.wire,
      ownership: item?.ownership,
      expected: item?.expected,
    };
  }
  const manifest = item.manifest ?? {};
  return {
    id: item.id,
    unit: item.unit,
    kind: item.kind,
    manifest: {
      module: manifest.module,
      idl: manifest.idl,
      sdkSurface: manifest.sdkSurface,
      tier1: manifest.tier1,
      tier2: manifest.tier2,
      suites: manifest.suites,
      sequential: manifest.sequential,
      stateful: manifest.stateful,
      execution: manifest.execution,
      build: manifest.build,
      adapters: manifest.adapters,
      localAdapters: manifest.localAdapters,
    },
  };
}
