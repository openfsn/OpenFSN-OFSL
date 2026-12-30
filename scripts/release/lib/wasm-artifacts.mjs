// OFSTD release WASM 制品规格与 receipt 校验；构建与运行仍由既有入口负责。
// 单一职责：声明 WASM/glue/exports 覆盖并对实际检查结果做 fail-closed 校验。

import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

import { resolveReleaseArtifactPath } from './ofsl-release-layout.mjs';
import { assertRegularFilePath, repoRoot } from './release-utils.mjs';
import { RECEIPT_TYPES, receiptContractFailures, resolveTargetContract } from './receipt-contract.mjs';

const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const COMMIT_PATTERN = /^[0-9a-f]{40}$/;
const SEMVER_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export const REQUIRED_WASM_BROWSERS = Object.freeze(['chromium', 'firefox', 'safari-equivalent']);
export const BROWSER_FULL_VECTOR_LEVEL = 'full-vector';

export function wasmArtifactLocation(logicalPath, { rootDir = repoRoot, layout = null } = {}) {
  const sourceRoot = resolve(layout?.paths?.sourceRoot ?? layout?.sourceRoot ?? rootDir);
  const artifactRoot = resolve(layout?.paths?.outputBaseRoot ?? layout?.outputBaseRoot ?? rootDir);
  const absolutePath = resolveReleaseArtifactPath(logicalPath, { sourceRoot, layout });
  const relativePath = relative(artifactRoot, absolutePath);
  if (relativePath.length === 0 || relativePath === '..'
      || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)) {
    throw new Error(`WASM artifact 物理路径越过 outputRoot：${logicalPath}`);
  }
  return { rootDir: artifactRoot, path: layout ? relativePath : logicalPath, absolutePath };
}

export function expectedWasmArtifactSpecs({ units } = {}) {
  if (!Array.isArray(units) || units.length === 0) {
    throw new Error('WASM artifact units 必须是非空数组');
  }
  return units.flatMap((unit) => [
    wasmSpec(unit, `dist/wasm/${unit}/${unit}.wasm`, 'wasm-binary'),
    wasmSpec(unit, `dist/wasm/${unit}/${unit}.js`, 'js-glue'),
    wasmSpec(unit, `dist/wasm/${unit}/exports.cmake`, 'exports-cmake'),
  ]);
}

export function inspectWasmArtifacts(specs, fileInfo) {
  const artifacts = [];
  const failures = [];
  for (const spec of specs ?? []) {
    const info = fileInfo(spec.path);
    if (!info?.exists) {
      failures.push(`artifact 缺失：${spec.path}`);
      continue;
    }
    if (info.isSymbolicLink || info.isJunction || info.isFile === false) {
      failures.push(`artifact 拒绝 symlink/junction/非普通文件：${spec.path}`);
      continue;
    }
    if (!Number.isInteger(info.sizeBytes) || info.sizeBytes <= 0) {
      failures.push(`artifact sizeBytes 无效：${spec.path}`);
      continue;
    }
    if (!SHA256_PATTERN.test(info.sha256 ?? '')) {
      failures.push(`artifact sha256 无效：${spec.path}`);
      continue;
    }
    artifacts.push({ ...spec, sha256: info.sha256, sizeBytes: info.sizeBytes });
  }
  return { artifacts, failures };
}

// exports.cmake 与 binary exports 都由 release-utils 的唯一 parser 读取后传入；
// 此处只负责规范化 Emscripten 的前导下划线并比较集合。
export function validateWasmExports({ unit, cmakeExports, binaryExports } = {}) {
  const failures = [];
  if (!Array.isArray(cmakeExports) || !Array.isArray(binaryExports)) {
    return [`${unit ?? 'unknown'} exports 缺少有效列表`];
  }
  const cmake = normalizeExports(cmakeExports);
  const binary = normalizeExports(binaryExports);
  const duplicateCmake = duplicates(cmake);
  const duplicateBinary = duplicates(binary);
  if (duplicateCmake.length > 0) failures.push(`${unit} exports.cmake 存在重复导出：${duplicateCmake.join(', ')}`);
  if (duplicateBinary.length > 0) failures.push(`${unit} binary exports 存在重复导出：${duplicateBinary.join(', ')}`);
  const missing = cmake.filter((name) => !binary.includes(name));
  const extra = binary.filter((name) => !cmake.includes(name) && !isAllowedAuxiliaryExport(name, cmake));
  if (missing.length > 0) failures.push(`${unit} binary exports 缺失 exports.cmake 导出：${missing.join(', ')}`);
  if (extra.length > 0) failures.push(`${unit} binary exports 存在 exports.cmake 未登记导出：${extra.join(', ')}`);
  return failures;
}

export function validateWasmReleaseReceipt(receipt, {
  version,
  commit,
  expectedArtifactPaths,
  expectedUnits,
  configuration,
  requiredBrowsers = REQUIRED_WASM_BROWSERS,
  rootDir = null,
  layout = null,
} = {}) {
  const failures = [];
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) {
    return ['WASM artifact receipt 缺失或不是对象'];
  }
  if (!SEMVER_PATTERN.test(version ?? '') || !SEMVER_PATTERN.test(receipt.version ?? '')) failures.push('version 必须是严格 SemVer');
  if (receipt.version !== version) failures.push('version 不匹配');
  failures.push(...receiptContractFailures(receipt, { type: RECEIPT_TYPES.wasm, commit }));
  if (receipt.module !== 'ofstd' || receipt.canonicalModule !== 'foundation') {
    failures.push('WASM receipt 未绑定 module=ofstd/canonicalModule=foundation');
  }
  if (!isRealCommit(receipt.commit) || receipt.commit !== commit) failures.push('commit 不匹配或无效');
  if (receipt.worktreeStatus !== '') failures.push('receipt 必须绑定 clean checkout');
  if (receipt.finalCommit !== receipt.commit) failures.push('receipt 最终 commit 与 source commit 不一致');
  if (receipt.finalWorktreeStatus !== '') failures.push('receipt 最终 checkout 必须 clean');
  const configUnits = configuration?.contractUnits ?? expectedUnits;
  const sourceRoot = rootDir ?? layout?.paths?.sourceRoot ?? layout?.sourceRoot ?? repoRoot;
  const targetContract = resolveTargetContract({ rootDir: sourceRoot, configuration });
  const configActiveTargets = targetContract.activeTargets;
  const configFrozenTargets = targetContract.frozenTargets;
  if (!Array.isArray(configUnits) || !sameExactUnitSet(receipt.units, configUnits)) failures.push('WASM units 未精确绑定 OFSTD contractUnits（重复或额外 unit）');
  if (!sameCanonicalArray(receipt.activeTargets, configActiveTargets)) failures.push('active targets 未绑定唯一 SDK target registry');
  if (!sameCanonicalArray(receipt.frozenTargetsNotStartedByDefault, configFrozenTargets)) {
    failures.push('frozen targets 未证明默认不启动');
  }

  const browser = receipt.browser;
  if (!Array.isArray(requiredBrowsers)
    || JSON.stringify([...requiredBrowsers].sort()) !== JSON.stringify([...REQUIRED_WASM_BROWSERS].sort())) {
    failures.push('requiredBrowsers 必须固定为 Chromium/Firefox/Safari');
  }
  if (!browser || typeof browser !== 'object' || Array.isArray(browser)) {
    failures.push('browser receipt 缺失');
  } else {
    for (const browserName of requiredBrowsers) {
      const status = browser[browserName]?.status;
      if (status !== 'passed') failures.push(`${browserName} required browser 未通过：${status ?? 'missing'}`);
      if (browserName === 'safari-equivalent' && (browser[browserName]?.engine !== 'webkit' || browser[browserName]?.equivalentFor !== 'safari')) {
        failures.push('safari-equivalent 必须明确 engine=webkit、equivalentFor=safari');
      }
    }
  }

  validateEvidence(receipt, configUnits, configActiveTargets, configFrozenTargets, failures);
  if (receipt.browserCoverageLevel !== BROWSER_FULL_VECTOR_LEVEL) failures.push('browser coverageLevel 必须明确为 full-vector');
  failures.push(...validateBrowserCoverage(receipt, requiredBrowsers));
  if (receipt.browserFullCapabilityStatus !== 'passed') failures.push('browser full-capability 未通过，WASM receipt 不得为 GO');

  const artifacts = Array.isArray(receipt.artifacts) ? receipt.artifacts : [];
  const seen = new Set();
  for (const artifact of artifacts) {
    if (typeof artifact?.path !== 'string' || artifact.path.length === 0) {
      failures.push('artifact 缺少 path');
      continue;
    }
    if (seen.has(artifact.path)) failures.push(`artifact 重复：${artifact.path}`);
    seen.add(artifact.path);
    if (!SHA256_PATTERN.test(artifact.sha256 ?? '')) failures.push(`artifact sha256 无效：${artifact.path}`);
    if (!Number.isInteger(artifact.sizeBytes) || artifact.sizeBytes <= 0) {
      failures.push(`artifact sizeBytes 无效：${artifact.path}`);
    }
    try {
      if (!rootDir && !layout) continue;
      const location = wasmArtifactLocation(artifact.path, { rootDir: sourceRoot, layout });
      assertRegularFilePath(location.path, { rootDir: location.rootDir });
      const bytes = readFileSync(location.absolutePath);
      const actualHash = createHash('sha256').update(bytes).digest('hex');
      const actualSize = lstatSync(location.absolutePath).size;
      if (artifact.sha256 !== actualHash) failures.push(`artifact sha256 与磁盘不一致：${artifact.path}`);
      if (artifact.sizeBytes !== actualSize) failures.push(`artifact sizeBytes 与磁盘不一致：${artifact.path}`);
    } catch (error) {
      failures.push(`artifact readback 不可接受：${artifact.path}（${error.message}）`);
    }
  }
  for (const path of expectedArtifactPaths ?? []) {
    if (!seen.has(path)) failures.push(`artifact 缺失：${path}`);
  }
  for (const path of seen) {
    if (Array.isArray(expectedArtifactPaths) && !expectedArtifactPaths.includes(path)) {
      failures.push(`artifact 非预期：${path}`);
    }
  }

  const exportsEntries = Array.isArray(receipt.exports) ? receipt.exports : [];
  const exportsByUnit = new Map(exportsEntries.map((entry) => [entry?.unit, entry]));
  if (exportsEntries.length !== exportsByUnit.size || !sameExactUnitSet(exportsEntries.map((entry) => entry?.unit), configUnits)) {
    failures.push('WASM exports unit 集合存在重复或额外 unit');
  }
  for (const unit of configUnits ?? []) {
    const entry = exportsByUnit.get(unit);
    if (!entry || !Array.isArray(entry.cmake) || !Array.isArray(entry.binary)) {
      failures.push(`WASM exports receipt 缺失：${unit}`);
      continue;
    }
    failures.push(...validateWasmExports({
      unit,
      cmakeExports: entry.cmake,
      binaryExports: entry.binary,
    }));
  }
  return failures;
}

function validateBrowserCoverage(receipt, requiredBrowsers) {
  const failures = [];
  failures.push(...validateCoverageShape(receipt.browserCoverage, 'browser full-vector coverage'));
  for (const browserName of requiredBrowsers ?? []) {
    const evidence = receipt.browser?.[browserName];
    if (evidence?.coverageLevel !== BROWSER_FULL_VECTOR_LEVEL) {
      failures.push(`${browserName} browser coverageLevel 必须为 full-vector`);
    }
    failures.push(...validateCoverageShape(evidence?.coverage, `${browserName} browser full-vector coverage`));
    if (sameCoverage(receipt.browserCoverage, evidence?.coverage) === false && isCoverageObject(receipt.browserCoverage) && isCoverageObject(evidence?.coverage)) {
      failures.push(`${browserName} browser coverage 必须与 receipt 总覆盖一致`);
    }
  }
  return failures;
}

function validateCoverageShape(coverage, label) {
  const failures = [];
  if (!isCoverageObject(coverage)) return [`${label} 缺失或不是对象`];
  const dimensions = ['foundation', 'vectorCorpus', 'collections', 'execution', 'multiWasmIsolation'];
  for (const key of dimensions) {
    if (!Number.isInteger(coverage[key]) || coverage[key] < 0) failures.push(`${label}.${key} 必须是非负整数`);
  }
  if (!Number.isInteger(coverage.total) || coverage.total < 0) {
    failures.push(`${label}.total 必须是非负整数`);
  } else if (dimensions.every((key) => Number.isInteger(coverage[key]))) {
    const expectedTotal = dimensions.slice(0, 4).reduce((sum, key) => sum + coverage[key], 0);
    if (coverage.total !== expectedTotal) failures.push(`${label}.total 与分项计数不一致`);
  }
  if (!isCoverageObject(coverage.skipped)) {
    failures.push(`${label}.skipped 缺失或不是对象`);
  } else {
    for (const [key, value] of Object.entries(coverage.skipped)) {
      if (!Number.isInteger(value) || value < 0) failures.push(`${label}.skipped.${key} 必须是非负整数`);
    }
  }
  return failures;
}

function isCoverageObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sameCoverage(actual, expected) {
  if (!isCoverageObject(actual) || !isCoverageObject(expected)) return false;
  const keys = new Set([...Object.keys(actual), ...Object.keys(expected)]);
  return [...keys].every((key) => {
    const left = actual[key];
    const right = expected[key];
    if (isCoverageObject(left) || isCoverageObject(right)) return sameCoverage(left, right);
    return left === right;
  });
}

export function wasmReceiptPath({ version }) {
  if (!SEMVER_PATTERN.test(version ?? '')) throw new Error('WASM receipt version 必须是严格 SemVer');
  return `temp/ofstd-release/${version}/wasm/wasm-artifacts-receipt.json`;
}

function wasmSpec(module, path, role) {
  return { path, kind: 'wasm', module, platform: 'web', arch: 'wasm32', role };
}

function normalizeExports(exports) {
  return exports.map(normalizeExportName).sort();
}

function normalizeExportName(name) {
  if (name.startsWith('_ofsn_')) return name.slice(1);
  if (name === '_malloc' || name === '_free') return name.slice(1);
  return name;
}

function isAllowedAuxiliaryExport(name, cmake) {
  return name === 'free' && cmake.includes('ofsn_free');
}

function duplicates(values) {
  const seen = new Set();
  const result = new Set();
  for (const value of values) {
    if (seen.has(value)) result.add(value);
    seen.add(value);
  }
  return [...result].sort();
}

function isRealCommit(value) {
  return COMMIT_PATTERN.test(value ?? '') && !/^0{40}$/.test(value ?? '');
}

function sameArray(actual, expected) {
  return Array.isArray(actual) && JSON.stringify(actual) === JSON.stringify(expected);
}

function sameCanonicalArray(actual, expected) {
  return Array.isArray(actual) && Array.isArray(expected)
    && JSON.stringify([...actual].sort()) === JSON.stringify([...expected].sort());
}

function sameExactUnitSet(actual, expected) {
  return Array.isArray(actual)
    && Array.isArray(expected)
    && actual.length === expected.length
    && new Set(actual).size === actual.length
    && JSON.stringify(actual) === JSON.stringify(expected);
}

function validateEvidence(receipt, units, activeTargets, frozenTargets, failures) {
  if (!receipt.wasmCheck || receipt.wasmCheck.lane !== 'wasm') failures.push('wasmCheck 证据缺失或 lane 不正确');
  if (!receipt.parityCheck || receipt.parityCheck.lane !== 'parity') failures.push('parityCheck 证据缺失或 lane 不正确');
  if (receipt.parityCheck && receipt.parityCheck.foundationMemoryIsolation !== true) failures.push('parityCheck 未证明 multi-wasm memory isolation');
  const glue = Array.isArray(receipt.glue) ? receipt.glue : [];
  if (!sameExactUnitSet(glue.map((entry) => entry?.unit), units)) failures.push('glue 证据未精确覆盖 OFSTD units');
  const wasmCheck = receipt.wasmCheck;
  const parityCheck = receipt.parityCheck;
  if (wasmCheck && (!sameCanonicalArray(wasmCheck.activeTargets, activeTargets) || !sameCanonicalArray(wasmCheck.frozenTargetsNotStartedByDefault, frozenTargets))) {
    failures.push('wasmCheck target boundary 与 registry 不一致');
  }
  if (parityCheck && (!sameCanonicalArray(parityCheck.activeTargets, activeTargets) || !sameCanonicalArray(parityCheck.frozenTargetsNotStartedByDefault, frozenTargets))) {
    failures.push('parityCheck target boundary 与 registry 不一致');
  }
}
