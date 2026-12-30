import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  lstatSync,
  readFileSync,
  readdirSync,
} from 'node:fs';
import { resolve } from 'node:path';

import {
  baselinePaths,
  baselineSourcePaths,
  collectCurrentAbi,
  collectCurrentIdl,
  assertSafeParentChain,
} from '../extract-baseline.mjs';
import {
  diffAbi,
  diffIdl,
} from '../diff-baseline.mjs';
import { expectedReleaseVersion } from '../module-profiles.mjs';
import {
  collectToolVersions,
  gitCommit,
  gitWorktreeStatus,
  readText,
  repoRoot,
  sortKeysDeep,
  validateAgainstSchema,
  validateToolVersions,
  writeCanonicalJson,
  sha256OfCanonicalJson,
} from './release-utils.mjs';
import { REQUIRED_NATIVE_RUNTIME_PLATFORMS, validateRequiredNativeReleaseReceipts } from './native-artifacts.mjs';
import { REQUIRED_WASM_BROWSERS } from './wasm-artifacts.mjs';
import { validateReceiptReferences } from '../../../tests/ofstd/release/check-artifact-readback.mjs';

export {
  createCurrentV2BaselineSnapshot, currentV2BaselinePaths, currentV2ProfileUnits, inspectCurrentV2BaselineSnapshot,
  promoteCurrentV2Baseline, readbackCurrentV2Baseline, resolveCurrentV2BaselineContext, validateCurrentV2BaselineRecord,
} from './current-v2-baseline.mjs';

export const BASELINE_VERSION = '1.0.0';
export const BASELINE_AGAINST_VERSION = '0.8.0';
export const BASELINE_MODULE = 'foundation';
export const BASELINE_FILE_KEYS = Object.freeze(['idl', 'c_api_symbols', 'wasm_exports']);
export const BASELINE_SOURCE_KEYS = Object.freeze(['idl', 'c_api', 'wasm_exports', 'wasm_binary']);

export const CANDIDATE_BASELINE_ROOT = `temp/ofstd-release/${BASELINE_VERSION}/baseline`;
export const CANDIDATE_RECORD_PATH = `${CANDIDATE_BASELINE_ROOT}/baseline-record.json`;
export const IMMUTABLE_RECORD_PATH = `${CANDIDATE_BASELINE_ROOT}/immutable-baseline-record.json`;

const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const COMMIT_PATTERN = /^[0-9a-f]{40}$/;
const ZERO_COMMIT = '0'.repeat(40);
const IDL_SCHEMA_PATH = 'ofsl/schema/idl.v1.schema.json';

export function candidateBaselinePaths(moduleName = BASELINE_MODULE) {
  return {
    idl: `${CANDIDATE_BASELINE_ROOT}/idl/${moduleName}.json`,
    c_api_symbols: `${CANDIDATE_BASELINE_ROOT}/abi/${moduleName}/c_api_symbols.json`,
    wasm_exports: `${CANDIDATE_BASELINE_ROOT}/abi/${moduleName}/wasm_exports.json`,
  };
}

export function immutableBaselinePaths(version = BASELINE_VERSION, moduleName = BASELINE_MODULE) {
  const paths = baselinePaths(version, moduleName);
  return {
    idl: paths[0],
    c_api_symbols: paths[1],
    wasm_exports: paths[2],
  };
}

export function validateBaselineRecord(record, { expectedKind = null } = {}) {
  const reasons = [];
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return { status: 'NO-GO', reasons: ['baseline record 缺失或不是对象'] };
  }
  if (record.schemaVersion !== '1.0.0') reasons.push('baseline record schemaVersion 必须为 1.0.0');
  if (!['candidate-baseline', 'immutable-baseline'].includes(record.kind)) reasons.push('baseline record kind 无效');
  if (expectedKind && record.kind !== expectedKind) reasons.push(`baseline record kind 必须为 ${expectedKind}`);
  if (record.releaseVersion !== BASELINE_VERSION) reasons.push('baseline releaseVersion 不匹配 1.0.0');
  if (record.module !== 'ofstd' || record.canonicalModule !== BASELINE_MODULE) reasons.push('baseline record 未绑定 ofstd/foundation');
  if (record.against !== BASELINE_AGAINST_VERSION) reasons.push('baseline against 必须固定为 0.8.0');
  if (!isRealCommit(record.commit)) reasons.push('baseline record commit 无效或为 zero commit');
  if (record.worktreeStatus !== '') reasons.push('baseline record 必须绑定 clean checkout');
  if (!record.toolVersions || typeof record.toolVersions !== 'object' || Object.keys(record.toolVersions).length === 0) {
    reasons.push('baseline record 缺少 toolVersions');
  } else reasons.push(...validateToolVersions(record.toolVersions));

  const expectedPaths = record.kind === 'candidate-baseline'
    ? candidateBaselinePaths(record.canonicalModule)
    : immutableBaselinePaths(record.releaseVersion, record.canonicalModule);
  const files = record.files;
  if (!files || typeof files !== 'object' || Array.isArray(files)) {
    reasons.push('baseline record files 缺失');
  } else {
    const actualKeys = Object.keys(files).sort();
    const expectedKeys = [...BASELINE_FILE_KEYS].sort();
    if (JSON.stringify(actualKeys) !== JSON.stringify(expectedKeys)) reasons.push('baseline files 存在缺失或额外路径');
    for (const key of BASELINE_FILE_KEYS) {
      const file = files[key];
      if (!file || typeof file !== 'object' || file.path !== expectedPaths[key]) {
        reasons.push(`baseline file 路径无效或缺失：${key}`);
        continue;
      }
      if (!SHA256_PATTERN.test(file.sha256 ?? '') || isZeroHash(file.sha256)) reasons.push(`baseline file sha256 无效：${key}`);
      if (!Number.isInteger(file.sizeBytes) || file.sizeBytes <= 0) reasons.push(`baseline file sizeBytes 无效：${key}`);
      if (file.schemaVersion !== '1.0.0') reasons.push(`baseline file schemaVersion 无效：${key}`);
    }
  }

  const sourceDigests = record.sourceDigests;
  if (!sourceDigests || typeof sourceDigests !== 'object' || Array.isArray(sourceDigests)) {
    reasons.push('baseline record sourceDigests 缺失');
  } else {
    const actualKeys = Object.keys(sourceDigests).sort();
    const expectedKeys = [...BASELINE_SOURCE_KEYS].sort();
    if (JSON.stringify(actualKeys) !== JSON.stringify(expectedKeys)) reasons.push('sourceDigests 存在缺失或额外来源');
    for (const key of BASELINE_SOURCE_KEYS) {
      const entries = sourceDigests[key];
      if (!Array.isArray(entries) || entries.length === 0) {
        reasons.push(`sourceDigests 为空：${key}`);
        continue;
      }
      for (const entry of entries) {
        if (!entry || !isSafeRepoPath(entry.path)) reasons.push(`source digest 路径无效：${key}`);
        if (!SHA256_PATTERN.test(entry?.sha256 ?? '') || isZeroHash(entry?.sha256)) reasons.push(`source digest sha256 无效：${key}`);
        if (!Number.isInteger(entry?.sizeBytes) || entry.sizeBytes <= 0) reasons.push(`source digest sizeBytes 无效：${key}`);
      }
    }
    if (record.canonicalModule === BASELINE_MODULE) {
      const expectedSources = baselineSourcePaths(BASELINE_MODULE);
      const expectedByKey = {
        idl: expectedSources.idlSources,
        c_api: expectedSources.capiHeaders,
        wasm_exports: Array.isArray(expectedSources.wasmExports) ? expectedSources.wasmExports : [expectedSources.wasmExports],
        wasm_binary: Array.isArray(expectedSources.wasmBinaries) ? expectedSources.wasmBinaries : [expectedSources.wasmBinaries],
      };
      for (const key of BASELINE_SOURCE_KEYS) {
        const actual = (sourceDigests[key] ?? []).map((entry) => entry?.path);
        const expected = expectedByKey[key];
        if (new Set(actual).size !== actual.length
          || actual.length !== expected.length
          || JSON.stringify([...actual].sort()) !== JSON.stringify([...expected].sort())) {
          reasons.push(`sourceDigests ${key} 必须精确覆盖 baselineSourcePaths（禁止 duplicate/extra/missing）`);
        }
      }
    }
  }

  const addOnly = record.addOnly;
  if (!addOnly || addOnly.status !== 'GO' || addOnly.against !== BASELINE_AGAINST_VERSION || !Array.isArray(addOnly.findings) || addOnly.findings.length > 0) {
    reasons.push('baseline add-only evidence 必须为 0.8.0/GO 且无 findings');
  }
  return { status: reasons.length === 0 ? 'GO' : 'NO-GO', reasons };
}

export function validateFreezePrerequisites({
  commit,
  worktreeStatus,
  readJson = readJsonFile,
} = {}) {
  const reasons = [];
  if (!isRealCommit(commit)) reasons.push('freeze source commit 无效或为 zero commit');
  if (worktreeStatus !== '') reasons.push(`freeze checkout 非 clean：${worktreeStatus ?? 'unknown'}`);
  if (arguments[0]?.receipts !== undefined || arguments[0]?.requiredReceipts !== undefined) {
    reasons.push('freeze receipts 必须由 managed canonical receipt graph 内部加载，禁止 caller 注入');
  } else if (reasons.length === 0) {
    reasons.push(...loadManagedReceiptGraph({ commit, readJson }).reasons);
  }
  return {
    status: reasons.length === 0 ? 'GO' : 'NO-GO',
    reasons,
    commit,
  };
}

export function createCandidateBaseline({
  moduleName = BASELINE_MODULE,
  against = BASELINE_AGAINST_VERSION,
  readCommit = gitCommit,
  readWorktreeStatus = gitWorktreeStatus,
  readTools = collectToolVersions,
  collectIdl = collectCurrentIdl,
  collectAbi = collectCurrentAbi,
  readJson = readJsonFile,
  writeJson = writeCanonicalJson,
  pathInfo = inspectFile,
} = {}) {
  if (moduleName !== BASELINE_MODULE) throw new Error('OFSTD baseline 只支持 canonical module=foundation');
  if (against !== BASELINE_AGAINST_VERSION) throw new Error('OFSTD baseline against 必须固定为 0.8.0');
  const commit = readCommit();
  const worktreeStatus = readWorktreeStatus();
  if (!isRealCommit(commit)) throw new Error('candidate baseline 禁止绑定无效或 zero commit');
  if (worktreeStatus !== '') throw new Error(`candidate baseline 禁止 dirty checkout：${worktreeStatus ?? 'unknown'}`);

  const idl = collectIdl({ moduleName });
  const abi = collectAbi({ moduleName });
  const previousIdl = readJson(`baseline/idl/${against}/${moduleName}.json`);
  const previousAbi = {
    capiSymbols: readJson(`baseline/abi/${against}/${moduleName}/c_api_symbols.json`),
    wasmExports: readJson(`baseline/abi/${against}/${moduleName}/wasm_exports.json`),
  };
  const findings = [];
  diffIdl(previousIdl, idl, findings);
  diffAbi(previousAbi, abi, findings, { expectedVersion: expectedReleaseVersion(moduleName) });
  if (findings.length > 0) throw new Error(`candidate baseline add-only NO-GO：${findings.map((item) => item.message).join(' | ')}`);

  const paths = candidateBaselinePaths(moduleName);
  const sourcePaths = baselineSourcePaths(moduleName);
  const candidateValues = { idl, c_api_symbols: abi.capiSymbols, wasm_exports: abi.wasmExports };
  const sourceDigests = {
    idl: describeFiles(sourcePaths.idlSources, pathInfo),
    c_api: describeFiles(sourcePaths.capiHeaders, pathInfo),
    wasm_exports: describeFiles(Array.isArray(sourcePaths.wasmExports) ? sourcePaths.wasmExports : [sourcePaths.wasmExports], pathInfo),
    wasm_binary: describeFiles(Array.isArray(sourcePaths.wasmBinaries) ? sourcePaths.wasmBinaries : [sourcePaths.wasmBinaries], pathInfo),
  };
  const files = {};
  for (const key of BASELINE_FILE_KEYS) {
    assertSafeParentChain(paths[key]);
    writeJson(paths[key], candidateValues[key]);
    files[key] = describeFile(paths[key], pathInfo, { schemaVersion: '1.0.0' });
  }
  const record = {
    schemaVersion: '1.0.0',
    kind: 'candidate-baseline',
    releaseVersion: BASELINE_VERSION,
    module: 'ofstd',
    canonicalModule: moduleName,
    against,
    commit,
    worktreeStatus,
    toolVersions: readTools(),
    files,
    sourceDigests,
    addOnly: { status: 'GO', against, findings: [] },
  };
  assertSafeParentChain(CANDIDATE_RECORD_PATH);
  writeJson(CANDIDATE_RECORD_PATH, record);
  const readback = readbackBaseline({ recordPath: CANDIDATE_RECORD_PATH, expectedCommit: commit, liveWorktreeStatus: worktreeStatus, pathInfo });
  if (readback.status !== 'GO') throw new Error(`candidate baseline readback NO-GO：${readback.reasons.join(' | ')}`);
  return { status: 'GO', record, recordPath: CANDIDATE_RECORD_PATH, readback };
}

export function readbackBaseline({
  recordPath = CANDIDATE_RECORD_PATH,
  expectedCommit = gitCommit(),
  liveWorktreeStatus = gitWorktreeStatus(),
  readJson = readJsonFile,
  pathInfo = inspectFile,
  collectIdl = collectCurrentIdl,
  collectAbi = collectCurrentAbi,
} = {}) {
  const reasons = [];
  let record;
  try {
    record = readJson(recordPath);
  } catch (error) {
    return { status: 'NO-GO', reasons: [`baseline record 无法读取：${error.message}`] };
  }
  const structural = validateBaselineRecord(record);
  reasons.push(...structural.reasons);
  if (!isRealCommit(expectedCommit) || record?.commit !== expectedCommit) reasons.push('baseline record commit 与当前 source 不一致');
  if (liveWorktreeStatus !== '') reasons.push(`readback checkout 非 clean：${liveWorktreeStatus ?? 'unknown'}`);
  if (pathInfo === inspectFile) {
    try {
      reasons.push(...validateToolVersions(record?.toolVersions, { expected: collectToolVersions() }));
    } catch (error) {
      reasons.push(`当前工具版本无法重算：${error.message}`);
    }
  }
  for (const key of BASELINE_FILE_KEYS) {
    const file = record?.files?.[key];
    if (!file) continue;
    verifyCanonicalFile(file, key, reasons, pathInfo);
  }
  verifyRecollectedBaseline({ record, readJson, collectIdl, collectAbi, reasons });
  verifyBaselineDirectoryLayout(record, reasons);
  for (const [key, entries] of Object.entries(record?.sourceDigests ?? {})) {
    for (const entry of entries ?? []) verifySourceDigest(entry, key, reasons, pathInfo, record?.commit);
  }
  return { status: reasons.length === 0 ? 'GO' : 'NO-GO', reasons, record };
}

function verifyRecollectedBaseline({ record, readJson, collectIdl, collectAbi, reasons }) {
  if (!record || record.canonicalModule !== BASELINE_MODULE) return;
  try {
    const currentIdl = collectIdl({ moduleName: BASELINE_MODULE });
    const currentAbi = collectAbi({ moduleName: BASELINE_MODULE });
    const expected = {
      idl: readJson(record.files.idl.path),
      c_api_symbols: readJson(record.files.c_api_symbols.path),
      wasm_exports: readJson(record.files.wasm_exports.path),
    };
    if (!sameCanonicalValue(expected.idl, currentIdl)) reasons.push('readback IDL 与 Git S/current source 重算结果不一致');
    if (!sameCanonicalValue(expected.c_api_symbols, currentAbi.capiSymbols)) reasons.push('readback C ABI 与 Git S/current source 重算结果不一致');
    if (!sameCanonicalValue(expected.wasm_exports, currentAbi.wasmExports)) reasons.push('readback WASM exports 与 Git S/current source 重算结果不一致');

    const previousIdl = readJson(`baseline/idl/${BASELINE_AGAINST_VERSION}/${BASELINE_MODULE}.json`);
    const previousAbi = {
      capiSymbols: readJson(`baseline/abi/${BASELINE_AGAINST_VERSION}/${BASELINE_MODULE}/c_api_symbols.json`),
      wasmExports: readJson(`baseline/abi/${BASELINE_AGAINST_VERSION}/${BASELINE_MODULE}/wasm_exports.json`),
    };
    const findings = [];
    diffIdl(previousIdl, currentIdl, findings);
    diffAbi(previousAbi, currentAbi, findings, { expectedVersion: expectedReleaseVersion(BASELINE_MODULE) });
    if (findings.length > 0) reasons.push(`readback against ${BASELINE_AGAINST_VERSION} add-only NO-GO：${findings.map((item) => item.message).join(' | ')}`);
    if (record.addOnly?.status === 'GO' && findings.length > 0) reasons.push('record 自声明 addOnly=GO 不能覆盖实际 breaking diff');
  } catch (error) {
    reasons.push(`readback 无法从 Git S/current source 重算 baseline：${error.message}`);
  }
}

function sameCanonicalValue(left, right) {
  return JSON.stringify(sortKeysDeep(left)) === JSON.stringify(sortKeysDeep(right));
}

export function promoteCandidateBaseline({
  candidateRecordPath = CANDIDATE_RECORD_PATH,
  readJson = readJsonFile,
  writeJson = writeCanonicalJson,
  readCommit = gitCommit,
  readWorktreeStatus = gitWorktreeStatus,
  pathInfo = inspectFile,
  ...options
} = {}) {
  if (Object.hasOwn(options, 'receipts') || Object.hasOwn(options, 'requiredReceipts')) {
    throw new Error('promoteCandidateBaseline 禁止 caller 传入 receipts/requiredReceipts；必须使用 managed canonical receipt graph');
  }
  const commit = readCommit();
  const worktreeStatus = readWorktreeStatus();
  const prerequisiteResult = validateFreezePrerequisites({ commit, worktreeStatus });
  if (prerequisiteResult.status !== 'GO') throw new Error(`immutable baseline premature freeze：${prerequisiteResult.reasons.join(' | ')}`);
  const candidate = readbackBaseline({ recordPath: candidateRecordPath, expectedCommit: commit, liveWorktreeStatus: worktreeStatus, readJson, pathInfo });
  if (candidate.status !== 'GO' || candidate.record?.kind !== 'candidate-baseline') throw new Error(`candidate baseline 不可提升：${candidate.reasons.join(' | ')}`);
  const paths = immutableBaselinePaths();
  for (const key of BASELINE_FILE_KEYS) {
    assertSafeParentChain(paths[key]);
    if (pathInfo(paths[key]).symlink || pathInfo(paths[key]).exists) throw new Error(`immutable baseline 已存在或为 symlink：${paths[key]}`);
  }
  for (const key of BASELINE_FILE_KEYS) {
    const value = readJson(candidate.record.files[key].path);
    writeJson(paths[key], value);
  }
  const record = {
    ...candidate.record,
    kind: 'immutable-baseline',
    files: Object.fromEntries(BASELINE_FILE_KEYS.map((key) => [key, describeFile(paths[key], pathInfo, { schemaVersion: '1.0.0' })])),
  };
  assertSafeParentChain(IMMUTABLE_RECORD_PATH);
  writeJson(IMMUTABLE_RECORD_PATH, record);
  const readback = readbackBaseline({ recordPath: IMMUTABLE_RECORD_PATH, expectedCommit: commit, liveWorktreeStatus: worktreeStatus, readJson, pathInfo });
  if (readback.status !== 'GO') throw new Error(`immutable baseline readback NO-GO：${readback.reasons.join(' | ')}`);
  return { status: 'GO', record, recordPath: IMMUTABLE_RECORD_PATH, readback };
}

function validateReceipt(receipt, label, commit, acceptedStatuses, reasons) {
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) {
    reasons.push(`${label} required receipt 缺失`);
    return;
  }
  const receiptCommit = receipt.commit ?? receipt.sourceCommit ?? receipt.candidateCommit ?? receipt.result?.commit;
  if (!isRealCommit(receiptCommit) || receiptCommit !== commit) reasons.push(`${label} receipt commit 不匹配`);
  const status = receipt.status ?? receipt.result?.status;
  if (!acceptedStatuses.includes(status)) reasons.push(`${label} receipt status=${status ?? 'missing'} 非 required GO`);
  const receiptWorktreeStatus = receipt.worktreeStatus ?? receipt.sourceWorktreeStatus ?? receipt.result?.worktreeStatus;
  if (receiptWorktreeStatus !== '') reasons.push(`${label} receipt checkout 非 clean`);
}

function loadManagedReceiptGraph({ commit, readJson }) {
  const reasons = [];
  const readOptional = (path) => {
    try { return readJson(path); } catch { return null; }
  };
  const manifest = readOptional('reports/release/1.0.0/artifact_manifest.json');
  if (!manifest) reasons.push('managed artifact manifest 缺失');
  const manifestDigest = manifest ? sha256OfCanonicalJson(manifest) : null;
  if (manifest) {
    try {
      reasons.push(...validateToolVersions(manifest.toolVersions, { expected: collectToolVersions() }));
    } catch (error) {
      reasons.push(`managed toolVersions 无法绑定当前六类工具：${error.message}`);
    }
  }

  const native = Object.fromEntries(REQUIRED_NATIVE_RUNTIME_PLATFORMS.map((target) => [
    target.releasePlatform,
    readOptional(`temp/ofstd-release/1.0.0/native/${target.platform}-${target.arch}/native-artifacts-receipt.json`),
  ]));
  const wasm = readOptional('temp/ofstd-release/1.0.0/wasm/wasm-artifacts-receipt.json');
  const sdk = findManagedReceipt('temp/ofstd-release/1.0.0/sdk', readOptional);
  const fresh = findManagedReceipt('temp/ofstd-release/1.0.0/consumer', readOptional);
  const compatibility = readOptional('temp/ofstd-release/1.0.0/evidence/compat/compatibility-regression-receipt.json');
  const audit = readOptional('reports/release/1.0.0/audit_report.json');
  const formal = audit?.gates?.map((gate) => gate.receipt).filter(Boolean) ?? null;
  const r3 = readOptional('reports/release/1.0.0/ofstd_release_freeze.json');

  reasons.push(...validateReceiptReferences({
    sourceCommit: commit,
    artifactManifestDigest: manifestDigest,
    native,
    wasm,
    sdk,
    fresh,
    compatibility,
    formal,
    requiredNativePlatforms: REQUIRED_NATIVE_RUNTIME_PLATFORMS.map((item) => item.releasePlatform),
    requiredBrowsers: REQUIRED_WASM_BROWSERS,
  }).failures);
  validateManagedReceiptShape('R3', r3, commit, manifestDigest, reasons);
  if (r3?.status !== 'GO' && r3?.status !== 'R3_READY') reasons.push('R3 receipt status 必须为 GO/R3_READY');
  return { status: reasons.length === 0 ? 'GO' : 'NO-GO', reasons };
}

function validateManagedReceiptShape(label, receipt, commit, manifestDigest, reasons) {
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) {
    reasons.push(`${label} managed receipt 缺失`);
    return;
  }
  if (receipt.commit !== commit && receipt.sourceCommit !== commit && receipt.candidateCommit !== commit) reasons.push(`${label} receipt commit 未绑定 source S`);
  if (receipt.worktreeStatus !== '') reasons.push(`${label} receipt 必须绑定 clean checkout`);
  if (receipt.artifactManifestDigest !== manifestDigest) reasons.push(`${label} receipt manifest digest 不匹配`);
  if (typeof receipt.schemaVersion !== 'string' || receipt.schemaVersion.length === 0) reasons.push(`${label} receipt schemaVersion 缺失`);
  if (!['GO', 'R3_READY', 'passed', 'frozen'].includes(receipt.status)) reasons.push(`${label} receipt status 无效`);
}

function findManagedReceipt(directory, readOptional) {
  const absolute = resolve(repoRoot, directory);
  try {
    const stat = lstatSync(absolute);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return null;
    const files = readdirSync(absolute, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('receipt.json'))
      .map((entry) => `${directory}/${entry.name}`)
      .sort();
    return files.length > 0 ? readOptional(files[0]) : null;
  } catch {
    return null;
  }
}

function describeFiles(paths, pathInfo) {
  return paths.map((path) => describeFile(path, pathInfo));
}

function describeFile(path, pathInfo, extra = {}) {
  const info = pathInfo(path);
  if (!info.exists || info.symlink || info.sizeBytes <= 0) throw new Error(`baseline source 缺失、zero 或 symlink：${path}`);
  return { path, sha256: info.sha256, sizeBytes: info.sizeBytes, ...extra };
}

function inspectFile(path) {
  const absolutePath = resolve(repoRoot, path);
  try {
    const stat = lstatSync(absolutePath);
    if (stat.isSymbolicLink()) return { exists: true, symlink: true, sizeBytes: stat.size, sha256: null };
    if (!stat.isFile()) return { exists: false, symlink: false, sizeBytes: 0, sha256: null };
    const bytes = readFileSync(absolutePath);
    return {
      exists: true,
      symlink: false,
      sizeBytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      text: bytes.toString('utf8'),
    };
  } catch {
    return { exists: false, symlink: false, sizeBytes: 0, sha256: null };
  }
}

function verifyCanonicalFile(file, key, reasons, pathInfo) {
  const info = pathInfo(file.path);
  if (!info.exists) {
    reasons.push(`baseline file 缺失：${key}`);
    return;
  }
  if (info.symlink) reasons.push(`baseline file 禁止 symlink：${key}`);
  if (info.sizeBytes <= 0) reasons.push(`baseline file zero size：${key}`);
  if (info.sha256 !== file.sha256 || info.sizeBytes !== file.sizeBytes) reasons.push(`baseline file digest/size tamper：${key}`);
  if (typeof info.text === 'string') {
    let value;
    try {
      value = JSON.parse(info.text);
    } catch {
      reasons.push(`baseline file JSON 无效：${key}`);
      return;
    }
    const canonical = `${JSON.stringify(sortKeysDeep(value), null, 2)}\n`;
    if (info.text !== canonical) reasons.push(`baseline file 非 canonical JSON：${key}`);
    if (key === 'idl') {
      const schemaErrors = validateAgainstSchema(value, readJsonFile(IDL_SCHEMA_PATH));
      if (schemaErrors.length > 0) reasons.push(`baseline IDL schema invalid：${schemaErrors.join('; ')}`);
    }
    if (key === 'c_api_symbols' && (!Array.isArray(value.symbols) || !Array.isArray(value.constants))) reasons.push('baseline C API symbols schema invalid');
    if (key === 'wasm_exports' && (!Array.isArray(value.exports) || value.exports.length === 0)) reasons.push('baseline WASM exports schema invalid/empty');
  }
}

function verifySourceDigest(entry, key, reasons, pathInfo, commit) {
  const info = pathInfo(entry.path);
  if (!info.exists) reasons.push(`source digest 文件缺失：${key}:${entry.path}`);
  else if (info.symlink) reasons.push(`source digest 禁止 symlink：${key}:${entry.path}`);
  else if (info.sha256 !== entry.sha256 || info.sizeBytes !== entry.sizeBytes) reasons.push(`source digest/size mismatch：${key}:${entry.path}`);
  if (pathInfo === inspectFile && info.exists && !info.symlink) {
    const tree = readGitTreeFile(commit, entry.path);
    if (!tree || tree.sha256 !== info.sha256 || tree.sizeBytes !== info.sizeBytes) reasons.push(`source digest 未绑定 Git source S：${key}:${entry.path}`);
  }
}

function verifyBaselineDirectoryLayout(record, reasons) {
  const paths = record?.kind === 'candidate-baseline'
    ? candidateBaselinePaths(record.canonicalModule)
    : immutableBaselinePaths(record.releaseVersion, record.canonicalModule);
  const roots = record?.kind === 'candidate-baseline'
    ? [
      { path: CANDIDATE_BASELINE_ROOT, expected: ['baseline-record.json', 'idl', 'abi'] },
      { path: `${CANDIDATE_BASELINE_ROOT}/idl`, expected: ['foundation.json'] },
      { path: `${CANDIDATE_BASELINE_ROOT}/abi`, expected: ['foundation'] },
      { path: `${CANDIDATE_BASELINE_ROOT}/abi/foundation`, expected: ['c_api_symbols.json', 'wasm_exports.json'] },
    ]
    : [
      { path: 'baseline/idl/1.0.0', expected: ['foundation.json'] },
      { path: 'baseline/abi/1.0.0/foundation', expected: ['c_api_symbols.json', 'wasm_exports.json'] },
    ];
  for (const root of roots) {
    verifySafeParentChain(root.path, reasons);
    const absolutePath = resolve(repoRoot, root.path);
    let entries;
    try {
      const stat = lstatSync(absolutePath);
      if (stat.isSymbolicLink()) {
        reasons.push(`baseline directory 禁止 symlink：${root.path}`);
        continue;
      }
      entries = readdirSync(absolutePath, { withFileTypes: true });
    } catch {
      reasons.push(`baseline directory 缺失：${root.path}`);
      continue;
    }
    const actual = entries.map((entry) => entry.name).sort();
    const expected = [...root.expected].sort();
    if (JSON.stringify(actual) !== JSON.stringify(expected)) reasons.push(`baseline directory 存在缺失或额外路径：${root.path}`);
  }
  for (const key of BASELINE_FILE_KEYS) {
    if (!paths[key]) reasons.push(`baseline path missing：${key}`);
  }
}

function verifySafeParentChain(relativePath, reasons) {
  try {
    assertSafeParentChain(relativePath);
  } catch (error) {
    reasons.push(`baseline parent layout 非普通目录：${relativePath}（${error.message}）`);
  }
}

function readJsonFile(path) {
  return JSON.parse(readText(path));
}

function readGitTreeFile(commit, path) {
  if (!isRealCommit(commit) || !isSafeRepoPath(path)) return null;
  const result = spawnSync('git', ['show', `${commit}:${path}`], {
    cwd: repoRoot,
    encoding: null,
    shell: false,
  });
  if (result.error || result.status !== 0 || !Buffer.isBuffer(result.stdout)) return null;
  return {
    sha256: createHash('sha256').update(result.stdout).digest('hex'),
    sizeBytes: result.stdout.length,
  };
}

function isRealCommit(value) {
  return COMMIT_PATTERN.test(value ?? '') && value !== ZERO_COMMIT;
}

function isZeroHash(value) {
  return /^0+$/.test(value ?? '');
}

function isSafeRepoPath(value) {
  return typeof value === 'string'
    && value.length > 0
    && !value.includes('..')
    && !value.startsWith('/')
    && !/^[A-Za-z]:[\\/]/.test(value);
}
