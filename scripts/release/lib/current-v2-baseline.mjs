// 当前 V2 baseline 记录、路径和逐单元身份由现有 release owner 统一管理。
import { createHash } from 'node:crypto';
import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { pathsOverlap } from '@openfsn/package-config/internal';
import { diffCurrentV2 } from '../diff-baseline.mjs';
import { readRepositoryVersion } from '../../lib/ofsl-contract-utils.mjs';
import { loadOfslPackagePlan } from '../../lib/ofsl-package-plan-loader.mjs';
import * as archiveOwner from './release-archive-layout.mjs';
import { baselineWasmPath, collectCurrentV2Unit, currentV2ProfileUnits, currentV2UnitSourcePaths } from './current-v2-baseline-collect.mjs';
import { bindCurrentBaselineTargets } from './current-v2-baseline-targets.mjs';
import { readBaselineGit } from './current-v2-initial-evidence.mjs';
import {
  initialReferenceRecordPath, readApprovedInitialReference, verifyInitialReferenceReview,
} from './current-v2-initial-reference.mjs';
import { assertManagedPath, assertRegularFilePath, assertReleaseVersion, assertSafePathForWrite, repoRoot, sha256OfCanonicalJson, sortKeysDeep, validateAgainstSchema, writeCanonicalJson } from './release-utils.mjs';

export { currentV2ProfileUnits, currentV2UnitSourcePaths } from './current-v2-baseline-collect.mjs';

export const CURRENT_V2_BASELINE_SCHEMA = 'ofsl/schema/release-baseline-record.v2.schema.json';
export const CURRENT_V2_CONFIGURATION_INPUTS = Object.freeze([
  'openfsn.package.json', 'package.json', 'ofsl/registry/modules.json', 'ofsl/registry/sdk-targets.json',
  'packages/ofsl-runtime/package.json', 'packages/ofsl-consumer-kit/package.json',
]);

export function currentV2BaselinePaths(version, profile, units = currentV2ProfileUnits(profile), options = {}) {
  assertReleaseVersion(version);
  const expectedUnits = currentV2ProfileUnits(profile, options);
  if (JSON.stringify(units) !== JSON.stringify(expectedUnits)) throw new Error('V2 baseline unit 与 active profile 不一致');
  const root = `reports/release/${version}/baseline/${profile}`;
  const candidate = {};
  const immutable = {};
  for (const unit of units) {
    candidate[unit] = {
      idl: `${root}/idl/${unit}.json`,
      c_api_symbols: `${root}/abi/${unit}/c_api_symbols.json`,
      wasm_exports: `${root}/abi/${unit}/wasm_exports.json`,
    };
    immutable[unit] = {
      idl: `baseline/idl/${version}/${unit}.json`,
      c_api_symbols: `baseline/abi/${version}/${unit}/c_api_symbols.json`,
      wasm_exports: `baseline/abi/${version}/${unit}/wasm_exports.json`,
    };
  }
  return {
    candidateRecord: `${root}/baseline-record.json`,
    immutableRecord: `baseline/release/${version}/${profile}/baseline-record.json`,
    candidate,
    immutable,
  };
}

export function validateCurrentV2BaselineRecord(record, {
  version, profile, against, expectedCommit, expectedOutputRoot, candidateId,
  expectedKind = 'candidate-baseline', rootDir = repoRoot, expectedLayout, expectedReference,
} = {}) {
  const failures = [];
  const initial = record?.against?.kind === 'approved-initial-reference';
  let units, paths, expectedPath;
  try {
    units = currentV2ProfileUnits(profile, { rootDir });
    paths = currentV2BaselinePaths(version, profile, units, { rootDir });
    expectedPath = initial && against ? initialReferenceRecordPath(against, profile)
      : `baseline/release/${against}/${profile}/baseline-record.json`;
    const schema = JSON.parse(readFileSync(resolve(rootDir, CURRENT_V2_BASELINE_SCHEMA), 'utf8'));
    failures.push(...validateAgainstSchema(record, schema));
  } catch (error) {
    return [`V2 baseline 记录上下文无效：${error.message}`];
  }
  if (!record || typeof record !== 'object') return [...failures, 'V2 baseline record 缺失'];
  if (record.kind !== expectedKind || record.releaseVersion !== version || record.profile !== profile) failures.push('V2 baseline kind/version/profile 不匹配');
  if (record.commit !== expectedCommit || !/^[0-9a-f]{40}$/u.test(expectedCommit ?? '') || /^0{40}$/u.test(expectedCommit ?? '')) failures.push('V2 baseline source commit 不匹配');
  if (record.layout?.mode !== 'release' || record.layout?.candidateId !== candidateId || record.layout?.outputRoot !== expectedOutputRoot || !isSafeRelativeRoot(expectedOutputRoot)) failures.push('V2 baseline layout 不匹配');
  if (expectedLayout && !sameRecord(record.layout, expectedLayout)) failures.push('V2 baseline 目标或 Web 交付绑定不匹配');
  if (JSON.stringify(record.units) !== JSON.stringify(units)) failures.push('V2 baseline units 不等于 active profile');
  if (!against || against === 'none' || against === version || record.against?.version !== against
      || record.against?.record?.path !== expectedPath
      || (initial && (!isSafeRelativeRoot(record.against.outputRoot)
        || !record.against.outputRoot.startsWith('temp/') || !record.against.referenceDigest))
      || (!initial && (record.against?.outputRoot !== undefined || record.against?.referenceDigest !== undefined))) {
    failures.push('V2 baseline against 必须绑定独立的正式版本或获批初始参考');
  }
  if (expectedReference && !sameRecord(record.against, expectedReference)) failures.push('V2 baseline 独立参考原件不匹配');
  const configPaths = (Array.isArray(record.configuration) ? record.configuration : []).map((item) => item?.path);
  if (JSON.stringify(configPaths) !== JSON.stringify(CURRENT_V2_CONFIGURATION_INPUTS)) failures.push('V2 baseline configuration 来源集合不匹配');
  for (const field of ['files', 'sourceDigests']) {
    if (JSON.stringify(Object.keys(record[field] ?? {}).sort()) !== JSON.stringify([...units].sort())) failures.push(`V2 baseline ${field} unit 集合不匹配`);
  }
  for (const unit of units) {
    const expectedFiles = expectedKind === 'immutable-baseline' ? paths.immutable[unit] : paths.candidate[unit];
    for (const [key, path] of Object.entries(expectedFiles)) {
      if (record.files?.[unit]?.[key]?.path !== path) failures.push(`V2 baseline file 路径不匹配：${unit}/${key}`);
    }
    const sourcePaths = currentV2UnitSourcePaths(unit);
    const sources = record.sourceDigests?.[unit];
    for (const key of ['dsl', 'ir', 'idl', 'wasmExports', 'wasmBinary']) {
      if (sources?.[key]?.path !== sourcePaths[key]) failures.push(`V2 baseline source 路径不匹配：${unit}/${key}`);
    }
    if (JSON.stringify((sources?.headers ?? []).map((item) => item?.path)) !== JSON.stringify(sourcePaths.headers)) failures.push(`V2 baseline header 集合不匹配：${unit}`);
  }
  if (expectedKind === 'candidate-baseline' && record.promotion) failures.push('candidate snapshot 禁止声明 promotion');
  if (expectedKind === 'immutable-baseline' && !record.promotion) failures.push('immutable baseline 缺少 candidate 原件与 required receipts');
  return failures;
}

// 快照仅表达当前 S 的采样，不签发正式 baseline，也不代替后续独立参考核验。
export function createCurrentV2BaselineSnapshot(options = {}) {
  const context = createContext(options);
  const { version, profile, against, units, paths, sourceRoot, outputRoot, commit, outputRelative, candidateId } = context;
  if (outputRelative === '.') throw new Error('V2 baseline snapshot 不能写入 Source 根；请显式指定隔离 output root 以保持 S clean');
  const reference = readSnapshotReference(context);
  const outputs = [paths.candidateRecord, ...units.flatMap((unit) => Object.values(paths.candidate[unit]))];
  for (const path of outputs) if (existsSync(resolve(outputRoot, path))) throw new Error(`V2 baseline snapshot 已存在，禁止覆盖：${path}`);
  const sourceDigests = {};
  const snapshots = {};
  for (const unit of units) {
    snapshots[unit] = collectCurrentUnit(unit, context);
    sourceDigests[unit] = collectSourceDigests(unit, context);
  }
  const configuration = CURRENT_V2_CONFIGURATION_INPUTS.map((path) => describeSource(path, context));
  const packagePlanDigest = currentPackagePlanDigest(sourceRoot, version);
  const files = {};
  for (const unit of units) {
    files[unit] = {};
    const values = { idl: snapshots[unit].idl, c_api_symbols: snapshots[unit].capiSymbols, wasm_exports: snapshots[unit].wasmExports };
    for (const [key, path] of Object.entries(paths.candidate[unit])) {
      writeCanonicalJson(path, values[key], { rootDir: outputRoot, exclusive: true });
      files[unit][key] = describe(path, outputRoot);
    }
  }
  const record = {
    schemaVersion: '2.0.0', kind: 'candidate-baseline', releaseVersion: version, profile, units,
    commit, worktreeStatus: '', layout: context.binding,
    against: reference.binding, configuration, packagePlanDigest, files, sourceDigests,
  };
  const failures = validateCurrentV2BaselineRecord(record, {
    version, profile, against, expectedCommit: commit, expectedOutputRoot: outputRelative, candidateId, rootDir: sourceRoot,
    expectedLayout: context.binding, expectedReference: reference.binding,
  });
  if (failures.length) throw new Error(`V2 baseline snapshot record 无效：${failures.join('；')}`);
  writeCanonicalJson(paths.candidateRecord, record, { rootDir: outputRoot, exclusive: true });
  const readback = inspectSnapshot(context, reference);
  if (readback.status !== 'SNAPSHOT') throw new Error(`V2 baseline snapshot readback 失败：${readback.reasons.join('；')}`);
  return { status: 'SNAPSHOT', recordPath: paths.candidateRecord, record, readback };
}

export function readbackCurrentV2Baseline(options = {}) {
  const reasons = [];
  let context, reference;
  try {
    context = createContext(options);
    reference = readSnapshotReference(context);
  } catch (error) {
    return { status: 'NO-GO', reasons: [error.message], findings: [] };
  }
  const snapshot = inspectSnapshot(context, reference);
  reasons.push(...snapshot.reasons);
  if (snapshot.status !== 'SNAPSHOT') return { status: 'NO-GO', reasons, findings: [] };
  const { version, profile, against, units, paths, sourceRoot, outputRoot, commit } = context;
  if (reference.initial) {
    let findings = [];
    let review;
    try {
      findings = diffCurrentV2(reference.initial.values, snapshot.values, { units, version });
      reasons.push(...findings.map((item) => item.message));
      review = verifyInitialReferenceReview({ rootDir: sourceRoot, commit, record: reference.initial.record });
    } catch (error) {
      reasons.push(error.message);
    }
    return { status: reasons.length ? 'NO-GO' : 'GO', reasons, findings, recordPath: paths.candidateRecord,
      record: snapshot.record, referenceDigest: reference.initial.record.referenceDigest, review };
  }
  const priorPaths = currentV2BaselinePaths(against, profile, units, { rootDir: sourceRoot });
  const requiredPaths = [priorPaths.immutableRecord, ...units.flatMap((unit) => Object.values(priorPaths.immutable[unit]))];
  if (typeof archiveOwner.verifyHistoricalSourceArchive !== 'function') {
    return { status: 'NO-GO', reasons: ['缺少原 archive owner 的历史 F/S 与 required graph 只读核验，不能信任 against 基准'], findings: [] };
  }
  let proof;
  try {
    proof = archiveOwner.verifyHistoricalSourceArchive({ rootDir: sourceRoot, version: against, headCommit: commit, requiredPaths });
    if (proof?.status !== 'GO' || !Array.isArray(proof.requiredFiles)) throw new Error((proof?.reasons ?? ['历史 archive 未通过']).join('；'));
    if (JSON.stringify(proof.requiredFiles.map((file) => file.path).sort()) !== JSON.stringify([...requiredPaths].sort())) throw new Error('历史 archive 返回的 required 文件集合不匹配');
    for (const reference of proof.requiredFiles) {
      const actual = describeSource(reference.path, context);
      if (JSON.stringify(reference) !== JSON.stringify(actual)) throw new Error(`历史 archive 与当前 S 原字节不一致：${reference.path}`);
    }
    const prior = readCanonical(priorPaths.immutableRecord, sourceRoot);
    reasons.push(...validateCurrentV2BaselineRecord(prior, {
      version: against, profile, against: prior.against?.version, expectedCommit: prior.commit,
      expectedOutputRoot: prior.layout?.outputRoot, candidateId: prior.layout?.candidateId,
      expectedKind: 'immutable-baseline', rootDir: sourceRoot,
    }));
    const previous = {};
    for (const unit of units) {
      previous[unit] = {
        idl: readCanonical(priorPaths.immutable[unit].idl, sourceRoot),
        capiSymbols: readCanonical(priorPaths.immutable[unit].c_api_symbols, sourceRoot),
        wasmExports: readCanonical(priorPaths.immutable[unit].wasm_exports, sourceRoot),
      };
      for (const [key, path] of Object.entries(priorPaths.immutable[unit])) {
        verifyDescription(prior.files?.[unit]?.[key], describeSource(path, context), `against:${unit}:${key}`, reasons);
      }
    }
    const findings = diffCurrentV2(previous, snapshot.values, { units, version });
    if (findings.length) reasons.push(...findings.map((item) => item.message));
    return { status: reasons.length ? 'NO-GO' : 'GO', reasons, findings, recordPath: paths.candidateRecord, record: snapshot.record, referenceArchive: proof.archiveCommit };
  } catch (error) {
    return { status: 'NO-GO', reasons: [...reasons, `V2 独立基准 readback 失败：${error.message}`], findings: [] };
  }
}

export function promoteCurrentV2Baseline(options = {}) {
  if (Object.hasOwn(options, 'receipts') || Object.hasOwn(options, 'requiredReceipts') || Object.hasOwn(options, 'proof')) {
    throw new Error('V2 promotion 禁止 caller 注入 receipts 或 proof');
  }
  const context = createContext(options);
  if (context.outputRelative === '.') throw new Error('V2 promotion 不能写入 Source 根；请显式指定隔离 output root');
  const readback = readbackCurrentV2Baseline(options);
  if (readback.status !== 'GO') throw new Error(`V2 candidate baseline 不可提升：${readback.reasons.join('；')}`);
  if (typeof archiveOwner.verifyCurrentSourceReceipts !== 'function') throw new Error('缺少原 archive owner 的当前 S required receipt graph 核验');
  const proof = archiveOwner.verifyCurrentSourceReceipts({
    rootDir: context.sourceRoot, version: context.version, profile: context.profile, layout: context.layout, sourceCommit: context.commit,
  });
  if (proof?.status !== 'GO' || !Array.isArray(proof.requiredReceipts) || proof.requiredReceipts.length === 0) {
    throw new Error(`V2 promotion required receipt graph 未闭合：${(proof?.reasons ?? []).join('；')}`);
  }
  for (const reference of proof.requiredReceipts) {
    const actual = describe(reference.path, context.outputRoot);
    if (JSON.stringify(sortKeysDeep(reference)) !== JSON.stringify(sortKeysDeep(actual))) throw new Error(`V2 promotion receipt 原件不匹配：${reference.path}`);
  }
  const destinations = [context.paths.immutableRecord, ...context.units.flatMap((unit) => Object.values(context.paths.immutable[unit]))];
  for (const path of destinations) {
    assertSafePathForWrite(path, { rootDir: context.outputRoot });
    if (existsSync(resolve(context.outputRoot, path))) throw new Error(`immutable V2 baseline 已存在，禁止覆盖：${path}`);
  }
  const files = {};
  for (const unit of context.units) {
    files[unit] = {};
    for (const [key, target] of Object.entries(context.paths.immutable[unit])) {
      const source = context.paths.candidate[unit][key];
      assertRegularFilePath(source, { rootDir: context.outputRoot });
      mkdirSync(dirname(resolve(context.outputRoot, target)), { recursive: true });
      copyFileSync(resolve(context.outputRoot, source), resolve(context.outputRoot, target), constants.COPYFILE_EXCL);
      files[unit][key] = describe(target, context.outputRoot);
      const original = describe(source, context.outputRoot);
      if (files[unit][key].sha256 !== original.sha256 || files[unit][key].sizeBytes !== original.sizeBytes) throw new Error(`immutable baseline 原字节复制失败：${unit}/${key}`);
    }
  }
  const record = {
    ...readback.record, kind: 'immutable-baseline', files,
    promotion: { candidateRecord: describe(context.paths.candidateRecord, context.outputRoot), requiredReceipts: proof.requiredReceipts },
  };
  const failures = validateCurrentV2BaselineRecord(record, {
    version: context.version, profile: context.profile, against: context.against, expectedCommit: context.commit,
    expectedOutputRoot: context.outputRelative, candidateId: context.candidateId, expectedKind: 'immutable-baseline', rootDir: context.sourceRoot,
    expectedLayout: context.binding, expectedReference: readback.record.against,
  });
  if (failures.length) throw new Error(`immutable V2 baseline record 无效：${failures.join('；')}`);
  writeCanonicalJson(context.paths.immutableRecord, record, { rootDir: context.outputRoot, exclusive: true });
  return { status: 'PROMOTED', recordPath: context.paths.immutableRecord, record };
}

// 内部读回只确认快照确实来自当前 S；独立参考及完整 gate 尚未由此证明。
export function inspectCurrentV2BaselineSnapshot(context) {
  try {
    const { status, reasons, record } = inspectSnapshot(context, readSnapshotReference(context));
    return { status, reasons, record };
  } catch (error) {
    return { status: 'NO-GO', reasons: [error.message] };
  }
}

function inspectSnapshot(context, reference) {
  const reasons = [];
  const values = {};
  let record;
  try {
    const { version, profile, against, units, paths, sourceRoot, outputRoot, commit, outputRelative, candidateId } = context;
    record = readCanonical(paths.candidateRecord, outputRoot);
    reasons.push(...validateCurrentV2BaselineRecord(record, {
      version, profile, against, expectedCommit: commit, expectedOutputRoot: outputRelative, candidateId, rootDir: sourceRoot,
      expectedLayout: context.binding, expectedReference: reference.binding,
    }));
    assertExactSnapshotDirectories(context);
    for (const [index, path] of CURRENT_V2_CONFIGURATION_INPUTS.entries()) {
      verifyDescription(record.configuration[index], describeSource(path, context), `configuration:${path}`, reasons);
    }
    if (record.packagePlanDigest !== currentPackagePlanDigest(sourceRoot, version)) reasons.push('package plan 与当前 Source 不一致');
    for (const unit of units) {
      const current = collectCurrentUnit(unit, context);
      values[unit] = current;
      const expectedValues = { idl: current.idl, c_api_symbols: current.capiSymbols, wasm_exports: current.wasmExports };
      for (const [key, path] of Object.entries(paths.candidate[unit])) {
        verifyDescription(record.files?.[unit]?.[key], describe(path, outputRoot), `${unit}:${key}`, reasons);
        const stored = readCanonical(path, outputRoot);
        if (JSON.stringify(sortKeysDeep(stored)) !== JSON.stringify(sortKeysDeep(expectedValues[key]))) reasons.push(`${unit}:${key} 与当前 Source/layout 重采集结果不一致`);
      }
      const currentSources = collectSourceDigests(unit, context);
      if (JSON.stringify(sortKeysDeep(record.sourceDigests?.[unit])) !== JSON.stringify(sortKeysDeep(currentSources))) reasons.push(`${unit} source digest 不匹配`);
    }
  } catch (error) {
    reasons.push(`V2 baseline snapshot readback 失败：${error.message}`);
  }
  return { status: reasons.length === 0 ? 'SNAPSHOT' : 'NO-GO', reasons, record, values };
}

export function resolveCurrentV2BaselineContext(options = {}) {
  return createContext(options);
}

function createContext({ version, profile, against, layout, rootDir, wasmLayout, initialReferenceRoot }) {
  assertReleaseVersion(version);
  assertReleaseVersion(against);
  if (against === version || Number(against.split('.')[0]) < 2) throw new Error('当前 V2 必须显式选择不同的正式 V2 against');
  const sourceRoot = resolve(rootDir ?? repoRoot);
  const output = layout?.paths ?? layout;
  if (!output || !isAbsolute(output.sourceRoot ?? '') || relative(sourceRoot, output.sourceRoot)
      || output.mode !== 'release' || !output.candidateId || output.version !== version) throw new Error('V2 baseline Source/version/release layout 不一致');
  if (readRepositoryVersion({ rootDir: sourceRoot }) !== version) throw new Error('V2 baseline version 与唯一 Source 版本不一致');
  const outputRoot = resolve(output.outputBaseRoot);
  const outputRelative = relative(sourceRoot, outputRoot).replaceAll('\\', '/') || '.';
  if (!isSafeRelativeRoot(outputRelative)) throw new Error('V2 baseline output root 越出 Source');
  const commit = readBaselineGit(sourceRoot, ['rev-parse', '--verify', 'HEAD']).trim();
  if (!/^[0-9a-f]{40}$/u.test(commit) || /^0{40}$/u.test(commit) || readBaselineGit(sourceRoot, ['status', '--porcelain=v1']).trim()) throw new Error('V2 baseline 要求有效且 clean 的 Source S');
  const units = currentV2ProfileUnits(profile, { rootDir: sourceRoot });
  const paths = currentV2BaselinePaths(version, profile, units, { rootDir: sourceRoot });
  if (initialReferenceRoot !== undefined) {
    const webRoot = (wasmLayout?.paths ?? wasmLayout)?.outputBaseRoot;
    if (!isAbsolute(initialReferenceRoot) || pathsOverlap(outputRoot, initialReferenceRoot)
        || (webRoot && pathsOverlap(webRoot, initialReferenceRoot))) {
      throw new Error('初始参考必须显式使用独立于当前 Native/Web 候选的绝对根');
    }
  }
  const { wasm, identity: binding } = bindCurrentBaselineTargets({
    layout, wasmLayout, sourceRoot, commit, profile, units, bindDelivery: initialReferenceRoot !== undefined,
  });
  return { version, profile, against, layout, sourceRoot, outputRoot, outputRelative, candidateId: output.candidateId,
    commit, units, paths, wasm, wasmLayout, binding, initialReferenceRoot };
}

function readSnapshotReference(context) {
  const { against, profile, units, sourceRoot, initialReferenceRoot } = context;
  if (initialReferenceRoot !== undefined) {
    const initial = readApprovedInitialReference({ rootDir: sourceRoot, version: against, profile, outputRoot: initialReferenceRoot });
    return { initial, binding: { version: against, kind: 'approved-initial-reference', record: initial.descriptor,
      outputRoot: relative(sourceRoot, initialReferenceRoot).replaceAll('\\', '/'), referenceDigest: initial.record.referenceDigest } };
  }
  const path = currentV2BaselinePaths(against, profile, units, { rootDir: sourceRoot }).immutableRecord;
  const descriptor = describeSource(path, context);
  const record = readCanonical(path, sourceRoot);
  if (record.kind !== 'immutable-baseline' || record.releaseVersion !== against
      || record.profile !== profile || !sameRecord(record.units, units)) {
    throw new Error('against record 不是同 profile 的 immutable V2 baseline');
  }
  return { binding: { version: against, record: descriptor } };
}

function collectCurrentUnit(unit, context) {
  return collectCurrentV2Unit({ unit, layout: context.layout, wasmLayout: context.wasmLayout, rootDir: context.sourceRoot });
}

function sameRecord(left, right) {
  return JSON.stringify(sortKeysDeep(left)) === JSON.stringify(sortKeysDeep(right));
}

function describe(path, rootDir) {
  assertRegularFilePath(path, { rootDir });
  const bytes = readFileSync(resolve(rootDir, path));
  if (!bytes.length) throw new Error(`V2 baseline 输入为空：${path}`);
  return { path, sha256: createHash('sha256').update(bytes).digest('hex'), sizeBytes: bytes.length };
}

function describeSource(path, context) {
  const value = describe(path, context.sourceRoot);
  const bytes = readBaselineGit(context.sourceRoot, ['show', `${context.commit}:${path}`], null);
  if (bytes.length !== value.sizeBytes || createHash('sha256').update(bytes).digest('hex') !== value.sha256) throw new Error(`source 原字节未绑定 Git S：${path}`);
  return value;
}

function collectSourceDigests(unit, context) {
  const paths = currentV2UnitSourcePaths(unit);
  const outputDescriptor = (logical) => {
    const wasmRoot = (context.wasm.paths ?? context.wasm).outputBaseRoot;
    return { ...describe(baselineWasmPath(context.wasm, logical), wasmRoot), path: logical };
  };
  return {
    dsl: describeSource(paths.dsl, context), ir: describeSource(paths.ir, context), idl: describeSource(paths.idl, context),
    headers: paths.headers.map((path) => describeSource(path, context)),
    wasmExports: outputDescriptor(paths.wasmExports), wasmBinary: outputDescriptor(paths.wasmBinary),
  };
}

function currentPackagePlanDigest(rootDir, version) {
  const plan = loadOfslPackagePlan({ rootDir });
  if (plan.suiteVersion !== version) throw new Error('package plan suite 版本不匹配');
  return sha256OfCanonicalJson(plan.publications);
}

function readCanonical(path, rootDir) {
  assertRegularFilePath(path, { rootDir });
  const text = readFileSync(resolve(rootDir, path), 'utf8');
  const value = JSON.parse(text);
  if (text !== `${JSON.stringify(sortKeysDeep(value), null, 2)}\n`) throw new Error(`baseline JSON 非 canonical：${path}`);
  return value;
}

function verifyDescription(expected, actual, label, reasons) {
  if (JSON.stringify(expected) !== JSON.stringify(actual)) reasons.push(`${label} path/hash/size 不匹配`);
}

function assertExactSnapshotDirectories(context) {
  const prefix = `reports/release/${context.version}/baseline/${context.profile}`;
  const roots = [
    [prefix, ['abi', 'baseline-record.json', 'idl']],
    [`${prefix}/idl`, context.units.map((unit) => `${unit}.json`)],
    [`${prefix}/abi`, context.units],
    ...context.units.map((unit) => [`${prefix}/abi/${unit}`, ['c_api_symbols.json', 'wasm_exports.json']]),
  ];
  for (const [path, expected] of roots) {
    assertManagedPath(path, { rootDir: context.outputRoot, kind: 'directory' });
    const actual = readdirSync(resolve(context.outputRoot, path)).sort();
    if (JSON.stringify(actual) !== JSON.stringify([...expected].sort())) throw new Error(`snapshot 目录缺项或包含额外路径：${path}`);
  }
}

function isSafeRelativeRoot(path) {
  return typeof path === 'string' && path.length > 0 && !path.includes('\\') && !path.startsWith('/')
    && !/^[A-Za-z]:/u.test(path) && (path === '.' || path.split('/').every((part) => part && part !== '.' && part !== '..'));
}
