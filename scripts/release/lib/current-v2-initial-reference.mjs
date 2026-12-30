import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, posix, relative, resolve, win32 } from 'node:path';
import { resolveHistoricalOfslOutputLayout } from '../../lib/ofsl-output-layout.mjs';
import { readRepositoryVersion } from '../../lib/ofsl-contract-utils.mjs';
import {
  baselineWasmPath, currentV2ProfileUnits, currentV2UnitSourcePaths, projectCurrentV2Unit,
} from './current-v2-baseline-collect.mjs';
import {
  INITIAL_REFERENCE_MECHANISM, captureInitialMechanicalEvidence, describeBaselineBytes,
  readBaselineGit, readBaselineGitFile, validateInitialMechanicalEvidence,
} from './current-v2-initial-evidence.mjs';
import {
  assertManagedPath, assertReleaseVersion, assertSafePathForWrite, readBinary, repoRoot,
  sha256OfCanonicalJson, sortKeysDeep, writeCanonicalJson,
} from './release-utils.mjs';
import { verifyArchiveDocOperationChains } from './release-archive-layout.mjs';

export const INITIAL_REFERENCE_PLAN = 'docs/_tooling/plan/0046-openfsn-ecosystem-config-version-artifact-plan.md';
const decisionPath = 'docs/root/decision/0001-plan0042-g0-post-cutover-readback-contract-decision.md';
const kind = 'approved-initial-reference';

export function approvedInitialReference({ rootDir = repoRoot, commit } = {}) {
  const owner = commit ?? readBaselineGit(rootDir, ['rev-parse', '--verify', 'HEAD']).trim();
  const plan = readBaselineGitFile(rootDir, owner, INITIAL_REFERENCE_PLAN).toString('utf8');
  const section = plan.split(/^### initialV2BaselineProposal[^\n]*\n/mu)[1]?.split(/^#{2,3} /mu)[0] ?? '';
  const match = /批准使用该([^\s]+)基准[\s\S]*?Source\s+([^\s]+)\s+commit\s+`([0-9a-f]{40})`[\s\S]*?已批([0-9]+)行摘要SHA256\s+`([0-9a-f]{64})`/gu;
  const approvals = [...section.matchAll(match)];
  if (approvals.length !== 1 || approvals[0][1] !== approvals[0][2]) {
    throw new Error('Plan0046 未包含唯一获批的 initial reference');
  }
  const [, version, , sourceCommit, rows, sourceApprovalDigest] = approvals[0];
  assertReleaseVersion(version);
  const decision = readBaselineGitFile(rootDir, owner, decisionPath).toString('utf8');
  const policies = decision.split(/\r?\n/u).filter((line) => line.startsWith('- policy/current-source-approval:'));
  if (policies.length !== 1 || !policies[0].includes(`sourceApprovalDigest=${sourceApprovalDigest};`)
      || !policies[0].includes(`${rows}行`)) {
    throw new Error('Plan0046 与 Decision0001 的批准摘要或行数不一致');
  }
  readBaselineGit(rootDir, ['merge-base', '--is-ancestor', sourceCommit, owner]);
  return { version, sourceCommit, rows: Number(rows), sourceApprovalDigest, owner };
}

export function initialReferenceRecordPath(version, profile) {
  assertReleaseVersion(version);
  if (!/^[a-z][a-z0-9_]*$/u.test(profile ?? '')) throw new Error('initial reference profile 无效');
  return `baseline/initial-reference/${version}/${profile}/reference-record.json`;
}

function temporaryRoot(sourceRoot, path, { allowMissing = false } = {}) {
  if (!isAbsolute(path ?? '')) throw new Error('initial reference 必须显式指定绝对路径');
  const rel = relative(sourceRoot, path).replaceAll('\\', '/');
  if (!rel.startsWith('temp/')) throw new Error('initial reference 输出必须位于 Source 的 temp/** 内');
  assertManagedPath(rel, { rootDir: sourceRoot, kind: 'directory', allowMissing });
  return resolve(path);
}

function checkedHistoricalSource(rootDir, sourceRoot, approval) {
  const historical = temporaryRoot(rootDir, sourceRoot);
  const top = readBaselineGit(historical, ['rev-parse', '--show-toplevel']).trim();
  if (relative(historical, top) || readBaselineGit(historical, ['rev-parse', '--verify', 'HEAD']).trim() !== approval.sourceCommit
      || readBaselineGit(historical, ['status', '--porcelain=v1']).trim()
      || readRepositoryVersion({ rootDir: historical }) !== approval.version) {
    throw new Error('initial reference 必须绑定已批准的 clean 历史 Source');
  }
  return historical;
}

function historicalBuildLayout(rootDir, { sourceRoot, referenceOutputRoot, candidateId }, approval) {
  const historical = checkedHistoricalSource(rootDir, sourceRoot, approval);
  const buildRoot = temporaryRoot(historical, referenceOutputRoot);
  const layout = resolveHistoricalOfslOutputLayout({
    sourceRoot: historical, outputBaseRoot: buildRoot, mode: 'release', candidateId,
  });
  if (!layout.paths.historicalReadOnly || layout.paths.outputTarget !== undefined) {
    throw new Error('历史 Source 制品必须使用获批版本的原双轨布局');
  }
  return { layout, build: { sourceRoot: historical, outputRoot: buildRoot, candidateId: layout.paths.candidateId } };
}

function same(left, right) {
  return JSON.stringify(sortKeysDeep(left)) === JSON.stringify(sortKeysDeep(right));
}

function fromHistoricalGit(rootDir, approval, path, workingTree) {
  const bytes = readBaselineGitFile(rootDir, approval.sourceCommit, path);
  if (workingTree && !bytes.equals(readBinary(path, { rootDir }))) {
    throw new Error(`initial reference 历史 Source 原字节与获批 Git blob 不一致：${path}`);
  }
  return { bytes, descriptor: describeBaselineBytes(path, bytes) };
}

function sourceInputs(unit, rootDir, approval, workingTree) {
  const paths = currentV2UnitSourcePaths(unit);
  const fromGit = (path) => fromHistoricalGit(rootDir, approval, path, workingTree);
  const idl = fromGit(paths.idl);
  const headers = paths.headers.map(fromGit);
  return {
    paths,
    idl: JSON.parse(idl.bytes.toString('utf8')),
    headers: headers.map(({ bytes }) => bytes.toString('utf8')),
    descriptors: {
      dsl: fromGit(paths.dsl).descriptor, ir: fromGit(paths.ir).descriptor,
      idl: idl.descriptor, headers: headers.map(({ descriptor }) => descriptor),
    },
  };
}

function unitFiles(prefix, unit) {
  return {
    idl: `${prefix}/idl/${unit}.json`,
    c_api_symbols: `${prefix}/abi/${unit}/c_api_symbols.json`,
    wasm_exports: `${prefix}/abi/${unit}/wasm_exports.json`,
  };
}

function unitOutput(values) {
  return { idl: values.idl, c_api_symbols: values.capiSymbols, wasm_exports: values.wasmExports };
}

function wasmEvidencePath(prefix, unit, key) {
  return `${prefix}/inputs/${unit}/${key === 'wasmExports' ? 'exports.cmake' : `${unit}.wasm`}`;
}

function streamPath(prefix, name, stream) {
  return `${prefix}/evidence/${name}.${stream}`;
}

function canonicalBytes(value) {
  return Buffer.from(`${JSON.stringify(sortKeysDeep(value), null, 2)}\n`);
}

function readDescriptor(root, path, expected) {
  const bytes = readBinary(path, { rootDir: root });
  if (!same(expected, describeBaselineBytes(path, bytes))) {
    throw new Error(`initial reference 原件摘要或路径不匹配：${path}`);
  }
  return bytes;
}

export function collectApprovedInitialReference({
  rootDir = repoRoot, version, sourceRoot, referenceOutputRoot, outputRoot, candidateId, profile,
} = {}) {
  const approval = approvedInitialReference({ rootDir });
  if (version !== approval.version) throw new Error('initial reference 版本不等于 Plan0046 批准版本');
  const { layout, build } = historicalBuildLayout(rootDir, { sourceRoot, referenceOutputRoot, candidateId }, approval);
  const { sourceRoot: historical, outputRoot: buildRoot } = build;
  const destination = temporaryRoot(rootDir, outputRoot, { allowMissing: true });
  if (!relative(historical, destination) || relative(historical, destination).split(/[\\/]/u)[0] !== '..') {
    throw new Error('initial reference 禁止在历史 Source 内写入证据');
  }
  const units = currentV2ProfileUnits(profile, { rootDir: historical });
  if (!same(units, currentV2ProfileUnits(profile, { rootDir }))) {
    throw new Error('initial reference 与当前 active profile unit 不一致');
  }

  const recordPath = initialReferenceRecordPath(version, profile);
  const prefix = posix.dirname(recordPath);
  const output = new Map();
  const enqueue = (path, bytes) => {
    output.set(path, bytes);
    return describeBaselineBytes(path, bytes);
  };
  const mechanism = INITIAL_REFERENCE_MECHANISM.map((path) => fromHistoricalGit(historical, approval, path, true).descriptor);
  const mechanicalEvidence = captureInitialMechanicalEvidence(build, units, approval).map(({ entry, stdout, stderr }) => ({
    ...entry, stdout: enqueue(streamPath(prefix, entry.name, 'stdout'), stdout),
    stderr: enqueue(streamPath(prefix, entry.name, 'stderr'), stderr),
  }));

  const inputs = {};
  const files = {};
  for (const unit of units) {
    const source = sourceInputs(unit, historical, approval, true);
    const wasm = {};
    inputs[unit] = { ...source.descriptors };
    for (const key of ['wasmExports', 'wasmBinary']) {
      const input = baselineWasmPath(layout, source.paths[key]);
      wasm[key] = readBinary(input, { rootDir: buildRoot });
      inputs[unit][key] = enqueue(wasmEvidencePath(prefix, unit, key), wasm[key]);
    }
    const values = unitOutput(projectCurrentV2Unit(unit, {
      idl: source.idl, headers: source.headers, exportsText: wasm.wasmExports.toString('utf8'), binary: wasm.wasmBinary,
    }));
    files[unit] = Object.fromEntries(Object.entries(unitFiles(prefix, unit)).map(([key, path]) =>
      [key, enqueue(path, canonicalBytes(values[key]))]));
  }

  const record = {
    schemaVersion: '2.0.0', kind, status: 'COLLECTED_UNREVIEWED', releaseVersion: version, profile, units,
    sourceCommit: approval.sourceCommit, sourceApprovalDigest: approval.sourceApprovalDigest,
    reviewFromCommit: approval.owner, build, mechanism, mechanicalEvidence, inputs, files,
  };
  record.referenceDigest = sha256OfCanonicalJson(record);
  mkdirSync(destination, { recursive: true });
  for (const path of [...output.keys(), recordPath]) {
    assertSafePathForWrite(path, { rootDir: destination });
    if (existsSync(resolve(destination, path))) throw new Error(`initial reference 已存在，禁止覆盖：${path}`);
  }
  for (const [path, bytes] of output) {
    const absolute = resolve(destination, path);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, bytes, { flag: 'wx' });
  }
  writeCanonicalJson(recordPath, record, { rootDir: destination, exclusive: true });
  const readback = readApprovedInitialReference({ rootDir, version, profile, outputRoot: destination });
  return { status: record.status, recordPath, referenceDigest: readback.record.referenceDigest, units };
}

function isAbsoluteOnOrigin(path) {
  return typeof path === 'string' && (posix.isAbsolute(path) || win32.isAbsolute(path));
}

// 独立读回用获批 Git 原件重算 IDL/C 符号，以原始 WASM 实物核对 export 声明。
export function readApprovedInitialReference({ rootDir = repoRoot, version, profile, outputRoot } = {}) {
  const approval = approvedInitialReference({ rootDir });
  const root = temporaryRoot(rootDir, outputRoot);
  const path = initialReferenceRecordPath(version, profile);
  const prefix = posix.dirname(path);
  const bytes = readBinary(path, { rootDir: root });
  const record = JSON.parse(bytes.toString('utf8'));
  const { referenceDigest, ...body } = record;
  const units = currentV2ProfileUnits(profile, { rootDir });
  if (!bytes.equals(canonicalBytes(record)) || record.kind !== kind || record.schemaVersion !== '2.0.0'
      || record.status !== 'COLLECTED_UNREVIEWED' || version !== approval.version || record.releaseVersion !== version
      || record.sourceCommit !== approval.sourceCommit || record.sourceApprovalDigest !== approval.sourceApprovalDigest
      || record.profile !== profile || !same(record.units, units) || referenceDigest !== sha256OfCanonicalJson(body)
      || !/^[0-9a-f]{40}$/u.test(record.reviewFromCommit ?? '') || !isAbsoluteOnOrigin(record.build?.sourceRoot)
      || !isAbsoluteOnOrigin(record.build?.outputRoot) || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(record.build?.candidateId ?? '')) {
    throw new Error('initial reference 记录与获批 Source、profile 或摘要不一致');
  }
  readBaselineGit(rootDir, ['merge-base', '--is-ancestor', record.reviewFromCommit, approval.owner]);
  const originalApproval = approvedInitialReference({ rootDir, commit: record.reviewFromCommit });
  if (originalApproval.sourceCommit !== approval.sourceCommit || originalApproval.version !== version
      || originalApproval.sourceApprovalDigest !== approval.sourceApprovalDigest) {
    throw new Error('initial reference 审查准备提交未绑定同一批准');
  }
  const mechanisms = INITIAL_REFERENCE_MECHANISM.map((key) => fromHistoricalGit(rootDir, approval, key).descriptor);
  if (!same(record.mechanism, mechanisms)
      || !same(Object.keys(record.inputs ?? {}).sort(), [...units].sort())
      || !same(Object.keys(record.files ?? {}).sort(), [...units].sort())) {
    throw new Error('initial reference 机械工具或 unit 集合不一致');
  }
  validateInitialMechanicalEvidence({ record, units, approval,
    readStream: (name, stream, expected) => readDescriptor(root, streamPath(prefix, name, stream), expected) });
  const values = {};
  for (const unit of units) {
    const source = sourceInputs(unit, rootDir, approval, false);
    const { wasmExports, wasmBinary, ...sourceDigests } = record.inputs[unit];
    if (!same(sourceDigests, source.descriptors)) throw new Error(`initial reference Git 原件不一致：${unit}`);
    const exports = readDescriptor(root, wasmEvidencePath(prefix, unit, 'wasmExports'), wasmExports);
    const binary = readDescriptor(root, wasmEvidencePath(prefix, unit, 'wasmBinary'), wasmBinary);
    values[unit] = projectCurrentV2Unit(unit, { idl: source.idl, headers: source.headers, exportsText: exports.toString('utf8'), binary });
    for (const [key, expected] of Object.entries(unitFiles(prefix, unit))) {
      const actual = readDescriptor(root, expected, record.files[unit]?.[key]);
      if (!actual.equals(canonicalBytes(unitOutput(values[unit])[key]))) {
        throw new Error(`initial reference 与独立重算不一致：${unit}/${key}`);
      }
    }
  }
  return { record, descriptor: describeBaselineBytes(path, bytes), values };
}

// 审查登记前显式复跑历史检查。磁盘记录里的路径只用于比对，不用于启动程序。
export function verifyInitialReferenceReplay({ rootDir = repoRoot, outputRoot, sourceRoot, referenceOutputRoot, candidateId, record }) {
  const approval = approvedInitialReference({ rootDir });
  const { layout, build } = historicalBuildLayout(rootDir, { sourceRoot, referenceOutputRoot, candidateId }, approval);
  if (!same(build, record.build)) throw new Error('复验与采集记录的历史制品身份不一致');
  const root = temporaryRoot(rootDir, outputRoot);
  const prefix = posix.dirname(initialReferenceRecordPath(record.releaseVersion, record.profile));
  for (const path of INITIAL_REFERENCE_MECHANISM) fromHistoricalGit(build.sourceRoot, approval, path, true);
  const checks = captureInitialMechanicalEvidence(build, record.units, approval);
  for (const { entry, stdout } of checks) {
    const prior = record.mechanicalEvidence.find(({ name }) => name === entry.name);
    if (!stdout.equals(readDescriptor(root, streamPath(prefix, entry.name, 'stdout'), prior.stdout))) {
      throw new Error(`历史 ${entry.name} 独立复验 stdout 与采集记录不一致`);
    }
  }
  for (const unit of record.units) {
    const { paths } = sourceInputs(unit, build.sourceRoot, approval, true);
    for (const key of ['wasmExports', 'wasmBinary']) {
      const prior = readDescriptor(root, wasmEvidencePath(prefix, unit, key), record.inputs[unit][key]);
      const original = readBinary(baselineWasmPath(layout, paths[key]), { rootDir: build.outputRoot });
      if (!original.equals(prior)) throw new Error(`历史 WASM 复验原字节不一致：${unit}/${key}`);
    }
  }
  checkedHistoricalSource(rootDir, build.sourceRoot, approval);
}

function reviewEntries(rootDir, commit, entryId) {
  const text = readBaselineGitFile(rootDir, commit, INITIAL_REFERENCE_PLAN).toString('utf8');
  const records = text.split(/^## acceptanceRecords[^\n]*\n/mu)[1]?.split(/^## /mu)[0] ?? '';
  return records.split(/\r?\n/u).filter((line) => line.startsWith(`- ${entryId}:`));
}

export function verifyInitialReferenceReview({ rootDir = repoRoot, commit = approvedInitialReference({ rootDir }).owner, record }) {
  const from = record.reviewFromCommit;
  if (from === commit) throw new Error('初始参考尚无已提交的独立审查记录');
  readBaselineGit(rootDir, ['merge-base', '--is-ancestor', from, commit]);
  const id = `test/initial-v2-reference-${record.releaseVersion.replaceAll('.', '-')}`;
  const entries = reviewEntries(rootDir, commit, id);
  if (reviewEntries(rootDir, from, id).length || entries.length !== 1) {
    throw new Error('初始参考必须在准备提交后唯一登记独立审查记录');
  }
  const [description, ...fields] = entries[0].split(';');
  const binding = / sourceCommit=([0-9a-f]{40}) references=([a-z][a-z0-9_]*:[0-9a-f]{64}(?:,[a-z][a-z0-9_]*:[0-9a-f]{64})*)$/u.exec(description);
  const references = binding?.[2].split(',').map((entry) => entry.split(':')) ?? [];
  const digests = new Map(references);
  const [covers, reviewed, datetime] = fields.map((field) => field.trim());
  if (!description.startsWith(`- ${id}: pass:`) || binding?.[1] !== record.sourceCommit
      || digests.size !== references.length || digests.get(record.profile) !== record.referenceDigest
      || fields.length !== 3 || !/^covers=policy\/[a-z0-9-]+(?:,policy\/[a-z0-9-]+)*$/u.test(covers)
      || !/^reviewed=independent:[a-zA-Z0-9][a-zA-Z0-9._-]*$/u.test(reviewed)
      || !/^datetime=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/u.test(datetime)
      || Number.isNaN(Date.parse(datetime?.slice('datetime='.length)))) {
    throw new Error('初始参考独立审查记录未绑定获批 Source、摘要或审查者');
  }
  const changed = readBaselineGit(rootDir, ['diff', '--name-only', '--no-renames', '-z', from, commit]).split('\0');
  const planOps = changed.filter((path) => /^\.openfsn\/aiaudit\/doc-ops\/docop_[A-Za-z0-9_-]+\.json$/u.test(path))
    .map((path) => ({ path, value: JSON.parse(readBaselineGitFile(rootDir, commit, path).toString('utf8')) }))
    .filter(({ value }) => value.file === INITIAL_REFERENCE_PLAN);
  if (!planOps.some(({ value }) => value.command?.section === 'acceptanceRecords'
      || value.operations?.some(({ section }) => section === 'acceptanceRecords'))) {
    throw new Error('初始参考独立审查缺少 Plan0046 acceptanceRecords 官方 doc-op');
  }
  const paths = planOps.map(({ path }) => path);
  verifyArchiveDocOperationChains({
    rootDir, sourceCommit: from, archiveCommit: commit, paths, documents: [INITIAL_REFERENCE_PLAN],
  });
  return { fromCommit: from, reviewCommit: commit, plan: INITIAL_REFERENCE_PLAN, entryId: id, docOps: paths };
}
