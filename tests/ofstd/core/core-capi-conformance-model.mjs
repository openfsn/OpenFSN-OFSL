import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

import { loadSurfaceInventoryArchive } from '../contracts/surface-inventory-model.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const EXPECTED_TARGETS = ['ts', 'cpp_sdk'];
const EXPECTED_REQUIREMENTS = [
  'normal',
  'boundary',
  'null-invalid-utf8',
  'integer-overflow',
  'status-exception',
  'buffer-atomicity',
  'allocator-failure',
  'resource-lifecycle',
];

export function loadConformanceSources(root = repoRoot) {
  const index = readJson(root, 'tests/ofstd/contracts/surface-inventory.json');
  const inventory = loadSurfaceInventoryArchive(index, (path) => readText(root, path));
  return {
    root,
    inventory,
    aggregate: readJson(root, 'tests/modules/ofstd/matrix.manifest.json'),
    foundationVectors: readJson(root, 'tests/modules/ofstd/vectors/foundation.json'),
  };
}

export function buildConformancePlan(sources) {
  const units = sources.inventory.units.map((unit) => unit.name);
  const publicEntries = publicEntriesFromInventory(sources.inventory);
  const entriesByUnitAndIdlName = new Map(publicEntries
    .filter((entry) => !entry.global)
    .map((entry) => [`${entry.unit}:${entry.idlName}`, entry]));
  const functionCoverage = publicEntries.map((entry) => functionCoverageEntry(sources.root, entry, entriesByUnitAndIdlName));
  const resourceCoverage = resourceEntriesFromInventory(sources.inventory).map((entry) => ({
    ...entry,
    lifecycleCases: {
      repeatedDestroy: receipt(`lifecycle:${entry.key}:repeated-destroy`, 'direct-raw'),
      useAfterDestroy: receipt(`lifecycle:${entry.key}:use-after-destroy`, 'direct-raw'),
      destroyRace: receipt(`lifecycle:${entry.key}:destroy-race`, 'direct-raw'),
    },
  }));
  const suiteByUnit = new Map(units.map((unit) => [unit, toSuiteName(unit)]));
  const matrixSuites = sources.aggregate.suites ?? [];
  const matrixUnits = units.filter((unit) => !['foundation', 'collections', 'execution'].includes(unit));
  const foundationIds = sources.foundationVectors.map((vector) => vector.id);
  const requirements = [
    requirement('normal', ['foundation-runtime', 'matrix-cpp', 'collections-cpp-runtime', 'execution-cpp-runtime'], [
      'capi-live:numeric:function:convert', 'capi-live:collections:function:valueCreate', 'capi-live:atomic:function:valueCreate',
    ]),
    requirement('boundary', ['matrix-cpp', 'execution-core'], [
      'capi-live:binary:function:writeNumeric', 'capi-live:time:function:durationAdd', 'capi-live:synchronization:function:boundedQueueTake',
    ]),
    requirement('null-invalid-utf8', ['foundation-allocator-failure', 'matrix-cpp'], [
      'raw-null:numeric:function:convert', 'requirement:memory-invalid-utf8:core', 'requirement:memory-invalid-utf8:capi',
    ]),
    requirement('integer-overflow', ['foundation-allocator-failure', 'matrix-cpp', 'execution-core'], [
      'foundation-allocator:allocation-overflow',
    ]),
    requirement('status-exception', ['foundation-allocator-failure', 'execution-core', 'execution-cpp-runtime', 'execution-capi-exception'], [
      'execution-core:callback-exception', 'requirement:execution-capi:callback-exception',
    ]),
    requirement('buffer-atomicity', ['matrix-cpp', 'execution-core'], [
      'vector:binary/write-uint16-big-endian-undersized/cpp', 'execution-core:future-two-phase', 'execution-capi:future-two-phase',
    ]),
    requirement('allocator-failure', ['foundation-allocator-failure', 'execution-core'], [
      'foundation-allocator:allocation-overflow', 'foundation-allocator:null-output',
    ]),
    requirement('resource-lifecycle', ['atomic-synchronization-lifecycle', 'collections-cpp-runtime', 'execution-core'], resourceCoverage.flatMap((entry) => Object.values(entry.lifecycleCases).map((item) => item.id))),
  ];
  return {
    schemaVersion: 'core-capi-conformance-v1',
    units,
    suites: units.map((unit) => suiteByUnit.get(unit)),
    matrixSuites,
    publicFunctions: sources.inventory.summary.publicFunctions,
    resources: sources.inventory.summary.resources,
    functionCoverage,
    resourceCoverage,
    activeSdkTargets: [...sources.inventory.activeSdkTargets],
    coreRoutes: [
      route('foundation-runtime', ['foundation'], 'tests/ofstd/native/foundation_main.cpp', { ids: foundationIds }),
      route('native-core', ['numeric'], 'tests/ofstd/check-numeric-core.mjs'),
      route('native-core', ['math'], 'tests/ofstd/check-math-core.mjs'),
      route('native-core', ['binary'], 'tests/ofstd/check-binary-core.mjs'),
      route('native-core', ['memory'], 'tests/ofstd/check-memory-core.mjs'),
      route('native-core', ['collections'], 'tests/ofstd/check-collections-value-core.mjs'),
      route('native-core', ['time', 'deterministic_random'], 'tests/ofstd/check-time-random-core.mjs'),
      route('native-core', ['atomic', 'synchronization'], 'tests/ofstd/check-atomic-synchronization-core.mjs'),
      route('execution-core', ['execution'], 'tests/ofstd/core/execution-core-conformance.cpp'),
    ],
    capiRoutes: [
      route('foundation-runtime', ['foundation'], 'tests/ofstd/native/foundation_main.cpp', { ids: foundationIds }),
      route('foundation-allocator-failure', ['foundation'], 'tests/ofstd/capi/foundation-allocator-failure.cpp'),
      route('matrix-cpp', matrixUnits, 'tests/framework/matrix-runner.mjs', {
        manifests: matrixUnits.map((unit) => `${unit}.matrix.manifest.json`),
      }),
      route('collections-cpp-runtime', ['collections'], 'tests/collections/checkRuntimeMatrix.mjs'),
      route('atomic-synchronization-lifecycle', ['atomic', 'synchronization'], 'tests/ofstd/check-atomic-synchronization-lifecycle.mjs'),
      route('execution-cpp-runtime', ['execution'], 'tests/execution/native/cpp_main.cpp'),
      route('execution-capi-exception', ['execution'], 'tests/ofstd/capi/execution-capi-exception-receipt.cpp'),
    ],
    requirements,
  };
}

export function inspectConformancePlan(plan, root = repoRoot) {
  const findings = [];
  if (plan?.schemaVersion !== 'core-capi-conformance-v1') findings.push('schema-version:invalid');
  if (!same(plan?.activeSdkTargets, EXPECTED_TARGETS)) findings.push('active-targets:invalid');
  if (!same(plan?.units, plan?.suites?.map((suite) => fromSuiteName(suite)))) {
    findings.push('units:surface-matrix-mismatch');
  }
  if (!Number.isInteger(plan?.publicFunctions) || plan.publicFunctions <= 0) findings.push('surface:public-functions-invalid');
  if (!Number.isInteger(plan?.resources) || plan.resources <= 0) findings.push('surface:resources-invalid');
  inspectFunctionCoverage(plan, findings);
  inspectResourceCoverage(plan, findings);
  inspectRoutes(plan?.coreRoutes, 'core-routes', root, findings);
  inspectRoutes(plan?.capiRoutes, 'capi-routes', root, findings);

  const requiredUnits = new Set(plan?.units ?? []);
  const coreUnits = new Set((plan?.coreRoutes ?? []).flatMap((entry) => entry.units ?? []));
  const capiUnits = new Set((plan?.capiRoutes ?? []).flatMap((entry) => entry.units ?? []));
  for (const unit of requiredUnits) {
    if (!coreUnits.has(unit)) findings.push(`core-routes:missing-unit:${unit}`);
    if (!capiUnits.has(unit)) findings.push(`capi-routes:missing-unit:${unit}`);
  }
  if (!plan?.coreRoutes?.some((entry) => entry.kind === 'execution-core' && entry.runtime === true)) {
    findings.push('core-routes:execution-direct-core-missing');
  }

  const requirements = new Map((plan?.requirements ?? []).map((entry) => [entry.id, entry]));
  for (const id of EXPECTED_REQUIREMENTS) {
    const entry = requirements.get(id);
    if (!entry) {
      findings.push(`requirements:missing:${id}`);
      continue;
    }
    if (!Array.isArray(entry.runtimeRouteKinds) || entry.runtimeRouteKinds.length === 0) {
      findings.push(`requirements:missing-runtime:${id}`);
    }
    if (!Array.isArray(entry.caseIds) || entry.caseIds.length === 0) {
      findings.push(`requirements:missing-cases:${id}`);
    }
  }
  if (requirements.size !== EXPECTED_REQUIREMENTS.length) findings.push('requirements:unexpected-set');
  const buffer = requirements.get('buffer-atomicity');
  if (!buffer?.runtimeRouteKinds?.includes('matrix-cpp')) findings.push('requirements:two-phase-route-missing');
  const lifecycle = requirements.get('resource-lifecycle');
  if (!lifecycle?.runtimeRouteKinds?.includes('atomic-synchronization-lifecycle')) {
    findings.push('requirements:lifecycle-route-missing');
  }
  if (!requirements.get('allocator-failure')?.runtimeRouteKinds?.includes('foundation-allocator-failure')) {
    findings.push('requirements:allocator-route-missing');
  }
  return [...new Set(findings)];
}

export function inspectRuntimeReceipts(plan, receiptIds) {
  const expected = new Set([
    ...(plan?.functionCoverage ?? []).flatMap((entry) => [
      entry.rawCapiBoundaryCase?.id,
      entry.coreBehaviorCase?.id,
      entry.capiBehaviorCase?.id,
    ]),
    ...(plan?.resourceCoverage ?? []).flatMap((entry) => Object.values(entry.lifecycleCases ?? {}).map((item) => item?.id)),
    ...(plan?.requirements ?? []).flatMap((entry) => entry.caseIds ?? []),
  ].filter(Boolean));
  const actual = new Set(receiptIds ?? []);
  return [...expected].filter((id) => !actual.has(id)).map((id) => `runtime-receipt:missing:${id}`);
}

function route(kind, units, path, details = {}) {
  return {
    kind,
    units,
    runtime: true,
    command: { path },
    ...details,
  };
}

function requirement(id, runtimeRouteKinds, caseIds) {
  return { id, runtimeRouteKinds, caseIds };
}

function publicEntriesFromInventory(inventory) {
  const foundation = inventory.units.find((unit) => unit.name === 'foundation');
  const globals = (foundation?.globalSymbols ?? []).map((symbol) => ({
    key: symbol.key,
    unit: 'foundation',
    cSymbol: symbol.name,
    global: true,
    frozenMapping: symbol.mappings?.runtime,
  }));
  const services = inventory.units.flatMap((unit) => (unit.functions ?? []).map((functionEntry) => ({
    key: functionEntry.key,
    unit: unit.name,
    idlName: functionEntry.idlName,
    cSymbol: functionEntry.cSymbol,
    global: false,
    frozenMapping: functionEntry.mappings?.cApiBinding,
    frozenCoreBinding: functionEntry.coreBinding,
  })));
  return [...globals, ...services];
}

function resourceEntriesFromInventory(inventory) {
  return inventory.units.flatMap((unit) => (unit.resources ?? []).map((resource) => ({
    key: resource.key,
    unit: unit.name,
    name: resource.name,
  })));
}

function functionCoverageEntry(root, entry, entriesByUnitAndIdlName) {
  const glueEvidence = glueEvidenceFor(root, entry, entriesByUnitAndIdlName);
  if (entry.global) {
    const cases = FOUNDATION_GLOBAL_CASES[entry.cSymbol];
    return {
      ...entry,
      glueEvidence,
      rawCapiBoundaryCase: receipt(cases.boundary, 'direct-raw'),
      coreBehaviorCase: receipt(`foundation-core:${entry.cSymbol}`, 'runtime-direct'),
      capiBehaviorCase: receipt(cases.behavior, 'direct-raw'),
    };
  }
  return {
    ...entry,
    glueEvidence,
    rawCapiBoundaryCase: receipt(`raw-null:${entry.key}`, 'direct-raw'),
    coreBehaviorCase: receipt(`core:${entry.key}`, 'core-direct'),
    capiBehaviorCase: receipt(`capi-live:${entry.key}`, 'direct-raw'),
  };
}

function receipt(id, path) {
  return { id, path };
}

function inspectFunctionCoverage(plan, findings) {
  const entries = plan?.functionCoverage;
  if (!Array.isArray(entries) || entries.length !== plan?.publicFunctions) {
    findings.push('function-coverage:count-mismatch');
    return;
  }
  const keys = new Set();
  for (const entry of entries) {
    if (!entry?.key || keys.has(entry.key)) findings.push(`function-coverage:invalid-key:${entry?.key ?? 'unknown'}`);
    keys.add(entry?.key);
    inspectReceipt(entry?.rawCapiBoundaryCase, `function-coverage:missing-raw:${entry?.key ?? 'unknown'}`, findings);
    inspectReceipt(entry?.coreBehaviorCase, `function-coverage:missing-core:${entry?.key ?? 'unknown'}`, findings);
    inspectReceipt(entry?.capiBehaviorCase, `function-coverage:missing-capi:${entry?.key ?? 'unknown'}`, findings);
    inspectGlueEvidence(entry, findings);
  }
}

function inspectResourceCoverage(plan, findings) {
  const entries = plan?.resourceCoverage;
  if (!Array.isArray(entries) || entries.length !== plan?.resources) {
    findings.push('resource-coverage:count-mismatch');
    return;
  }
  const keys = new Set();
  for (const entry of entries) {
    if (!entry?.key || keys.has(entry.key)) findings.push(`resource-coverage:invalid-key:${entry?.key ?? 'unknown'}`);
    keys.add(entry?.key);
    for (const caseName of ['repeatedDestroy', 'useAfterDestroy', 'destroyRace']) {
      inspectReceipt(entry?.lifecycleCases?.[caseName], `resource-coverage:missing-${caseName}:${entry?.key ?? 'unknown'}`, findings);
    }
    if (Object.keys(entry?.lifecycleCases ?? {}).length !== 3) {
      findings.push(`resource-coverage:lifecycle-cases-incomplete:${entry?.key ?? 'unknown'}`);
    }
  }
}

function inspectReceipt(value, finding, findings) {
  if (!value?.id || !['core-direct', 'runtime-direct', 'direct-raw', 'cpp-sdk-via-capi'].includes(value.path)) findings.push(finding);
}

function inspectGlueEvidence(entry, findings) {
  const evidence = entry?.glueEvidence;
  const key = entry?.key ?? 'unknown';
  if (evidence?.symbol !== entry?.cSymbol) findings.push(`glue-evidence:symbol-mismatch:${key}`);
  if (evidence?.frozenPath !== evidence?.livePath) findings.push(`glue-evidence:path-mismatch:${key}`);
  if (!sameSha256(evidence?.frozenFileSha256, evidence?.liveFileSha256)) {
    findings.push(`glue-evidence:file-hash-mismatch:${key}`);
  }
  if (entry?.global) return;
  if (!sameSha256(evidence?.frozenBodySha256, evidence?.liveBodySha256)) {
    findings.push(`glue-evidence:body-hash-mismatch:${key}`);
  }
  if (!evidence?.frozenCoreCall || !evidence?.liveCoreCall || evidence.frozenCoreCall !== evidence.liveCoreCall) {
    findings.push(`glue-evidence:core-call-mismatch:${key}`);
  }
}

function glueEvidenceFor(root, entry, entriesByUnitAndIdlName) {
  const livePath = entry.global ? 'cpp/runtime/ofsn_runtime.cpp' : `dist/cpp/${entry.unit}/${entry.unit}_c_api.cpp`;
  const source = readText(root, livePath);
  const frozenMapping = entry.frozenMapping ?? {};
  const evidence = {
    symbol: entry.cSymbol,
    frozenPath: frozenMapping.path,
    livePath,
    frozenFileSha256: frozenMapping.sha256,
    liveFileSha256: hashText(source),
  };
  if (entry.global) return evidence;
  const body = functionBody(source, entry.cSymbol);
  const frozenCoreBinding = entry.frozenCoreBinding ?? {};
  const lifecycleSource = frozenCoreBinding.lifecycleSourceFunction
    ? entriesByUnitAndIdlName.get(`${entry.unit}:${frozenCoreBinding.lifecycleSourceFunction}`)
    : entry;
  const coreCallBody = lifecycleSource ? functionBody(source, lifecycleSource.cSymbol) : '';
  return {
    ...evidence,
    frozenBodySha256: frozenCoreBinding.glueBodySha256,
    liveBodySha256: hashText(body),
    frozenCoreCall: normalizeCoreCall(frozenCoreBinding.coreCall),
    liveCoreCall: coreCallFromBody(coreCallBody, frozenCoreBinding.coreCall),
  };
}

function functionBody(source, symbol) {
  const symbolStart = source.indexOf(`${symbol}(`);
  if (symbolStart < 0) throw new Error(`C ABI glue 中缺少公开符号：${symbol}`);
  const start = source.lastIndexOf('\n', symbolStart) + 1;
  const open = source.indexOf('{', symbolStart);
  if (open < 0) throw new Error(`C ABI glue 函数体缺少起始括号：${symbol}`);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) {
        const newlineLength = source[index + 1] === '\r' ? 2 : source[index + 1] === '\n' ? 1 : 0;
        return source.slice(start, index + 1 + newlineLength);
      }
    }
  }
  throw new Error(`C ABI glue 函数体未闭合：${symbol}`);
}

function coreCallFromBody(body, frozenCoreCall) {
  const candidates = coreCallCandidates(body);
  const frozen = normalizeCoreCall(frozenCoreCall);
  return candidates.find((candidate) => candidate === frozen) ?? candidates[0] ?? '';
}

function coreCallCandidates(body) {
  const pattern = /(?:ofsl::[A-Za-z0-9_:]+|(?:ctx|owner)->core\.[A-Za-z0-9_]+|envelope->close_payload)\s*\(/g;
  const candidates = [];
  for (const match of body.matchAll(pattern)) {
    const open = match.index + match[0].lastIndexOf('(');
    const call = balancedCall(body, match.index, open);
    if (call) candidates.push(normalizeCoreCall(call));
  }
  return [...new Set(candidates)];
}

function balancedCall(source, start, open) {
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '(') depth += 1;
    if (source[index] === ')') {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  return '';
}

function normalizeCoreCall(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, '') : '';
}

function hashText(value) {
  return createHash('sha256').update(value).digest('hex');
}

function sameSha256(left, right) {
  return typeof left === 'string' && /^[0-9a-f]{64}$/.test(left) && left === right;
}

const FOUNDATION_GLOBAL_CASES = {
  ofsn_alloc: { boundary: 'foundation-vector:alloc-zero', behavior: 'foundation-vector:alloc-nonzero' },
  ofsn_free: { boundary: 'foundation-vector:free-null', behavior: 'foundation-vector:free-null' },
  ofsn_status_message: { boundary: 'foundation-vector:status-unknown', behavior: 'foundation-vector:status-known' },
  ofsn_status_name: { boundary: 'foundation-vector:status-unknown', behavior: 'foundation-vector:status-known' },
  ofsn_random_bytes: { boundary: 'foundation-vector:random-zero', behavior: 'foundation-vector:random-nonzero' },
  ofsn_abi_get_version: { boundary: 'foundation-vector:abi-version', behavior: 'foundation-vector:abi-version' },
  ofsn_abi_get_capability_version: { boundary: 'foundation-vector:capability-unknown', behavior: 'foundation-vector:capability-known' },
};

function inspectRoutes(routes, label, root, findings) {
  if (!Array.isArray(routes) || routes.length === 0) {
    findings.push(`${label}:missing`);
    return;
  }
  for (const entry of routes) {
    if (!entry?.runtime) findings.push(`${label}:non-runtime:${entry?.kind ?? 'unknown'}`);
    if (!Array.isArray(entry?.units) || entry.units.length === 0) findings.push(`${label}:units-invalid:${entry?.kind ?? 'unknown'}`);
    const path = entry?.command?.path;
    if (typeof path !== 'string' || !existsSync(resolve(root, path))) {
      findings.push(`command:missing:${path ?? 'unknown'}`);
    }
    if (entry.kind !== 'matrix-cpp') continue;
    for (const manifest of entry.manifests ?? []) {
      if (
        typeof manifest !== 'string'
        || !/^[a-z0-9_]+\.matrix\.manifest\.json$/.test(manifest)
        || !existsSync(resolve(root, 'tests/modules/ofstd', manifest))
      ) {
        findings.push(`matrix-manifest:invalid:${manifest ?? 'unknown'}`);
      }
    }
  }
}

function toSuiteName(unit) {
  return unit.replaceAll('_', '-');
}

function fromSuiteName(suite) {
  return String(suite).replaceAll('-', '_');
}

function same(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function readJson(root, path) {
  return JSON.parse(readText(root, path));
}

function readText(root, path) {
  return readFileSync(resolve(root, path), 'utf8');
}
