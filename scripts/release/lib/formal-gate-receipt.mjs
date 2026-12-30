// formal gate receipt 的唯一结构与路径校验入口。
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';

import { assertManagedPath, assertRegularFilePath, assertSafePathForWrite, readBinary, repoRoot, sha256OfCanonicalJson } from './release-utils.mjs';
import { verifyOfslCiExecution, resolveCiEvidenceBoundaryRoot } from '../../ci/ofsl-ci.mjs';
import { resolveOfslOutputLayout } from '../../lib/ofsl-output-layout.mjs';

export const FORMAL_GATE_RECEIPT_TYPE = 'formal-gate-receipt';
const DIGEST = /^[0-9a-f]{64}$/;
const COMMIT = /^[0-9a-f]{40}$/;

const UNDERLYING_TYPES = Object.freeze({
  native: 'HOST_NATIVE_RECEIPT',
  wasm: 'HOST_WASM_RECEIPT',
  'active-sdk': 'SDK_PACKAGE_RECEIPT',
  offline: 'FRESH_OFFLINE_CONSUMER_RECEIPT',
});

function isInside(root, candidate) {
  const relation = relative(root, candidate);
  return relation === '' || (relation !== '..' && !relation.startsWith(`..${requireSeparator(candidate)}`) && !isAbsolute(relation));
}

function requireSeparator(path) {
  return path.includes('\\') ? '\\' : '/';
}

function safeRelativePath(path) {
  return typeof path === 'string' && path.length > 0 && !isAbsolute(path) && !/^[A-Za-z]:/u.test(path)
    && !/[\\\0]/u.test(path) && path.split('/').every((part) => part && part !== '.' && part !== '..');
}

function ordinaryReceiptEvidence(layout, paths, rootDir) {
  const root = resolve(rootDir);
  const selected = layout?.paths;
  if (!selected || selected.mode !== 'release' || typeof selected.candidateId !== 'string'
    || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(selected.candidateId)
    || typeof selected.sourceRoot !== 'string' || !isAbsolute(selected.sourceRoot) || relative(root, resolve(selected.sourceRoot)) !== ''
    || typeof selected.outputBaseRoot !== 'string' || !isAbsolute(selected.outputBaseRoot)) {
    throw new Error('普通 formal receipt 缺少当前 Source/release layout 绑定');
  }
  const outputRoot = resolve(selected.outputBaseRoot);
  const sourceOutputRoot = relative(root, outputRoot).replaceAll('\\', '/') || '.';
  if (sourceOutputRoot !== '.' && !safeRelativePath(sourceOutputRoot)) throw new Error('普通 formal receipt outputRoot 越出 Source');
  assertManagedPath(sourceOutputRoot, { rootDir: root, kind: 'directory' });
  if (!Array.isArray(paths)) throw new Error('普通 formal receipt 必须显式指定原件引用路径集合');
  const seen = new Set();
  const underlyingReceiptReferences = paths.map((path) => {
    if (!safeRelativePath(path) || path.includes(':') || (process.platform === 'win32' && path.split('/').some((part) => /[. ]$/u.test(part)))) {
      throw new Error(`普通 formal receipt 原件路径无效：${path}`);
    }
    const identity = process.platform === 'win32' ? path.toLowerCase() : path;
    if (seen.has(identity)) throw new Error(`普通 formal receipt 原件路径重复：${path}`);
    seen.add(identity);
    const bytes = readBinary(relative(root, resolve(outputRoot, path)), { rootDir: root });
    return { path, sha256: createHash('sha256').update(bytes).digest('hex'), sizeBytes: bytes.length };
  });
  return { outputRoot, sourceLayout: { mode: 'release', candidateId: selected.candidateId, sourceOutputRoot }, underlyingReceiptReferences };
}

export function resolveFormalReceiptPath(receiptPath, { rootDir = repoRoot, lstatFn } = {}) {
  if (typeof receiptPath !== 'string' || receiptPath.trim().length === 0) {
    throw new Error('formal gate receipt path 缺失。');
  }
  const root = resolve(rootDir);
  const candidate = isAbsolute(receiptPath) ? resolve(receiptPath) : resolve(root, receiptPath);
  const tempRoot = resolve(root, 'temp');
  const reportsRoot = resolve(root, 'reports');
  if (!isInside(root, candidate) || (!isInside(tempRoot, candidate) && !isInside(reportsRoot, candidate))) {
    throw new Error(`formal gate receipt path 必须位于 repo temp/reports 受管根内：${receiptPath}`);
  }
  assertSafePathForWrite(relative(root, candidate), { rootDir: root, ...(lstatFn ? { lstatFn } : {}) });
  return candidate;
}

export function createFormalGateReceipt({
  gateName,
  commit,
  command,
  exitCode,
  stdout = '',
  structuredResult = null,
  sourceBinding,
  ciExecution,
}) {
  if (typeof gateName !== 'string' || gateName.length === 0) throw new Error('formal gate receipt gateName 缺失。');
  if (!COMMIT.test(commit ?? '') || /^0{40}$/.test(commit)) throw new Error('formal gate receipt commit 必须绑定真实 source commit S。');
  if (!command || !Array.isArray(command.argv) || command.argv.length === 0) throw new Error('formal gate receipt command.argv 缺失。');
  if (exitCode !== 0) throw new Error('formal gate receipt 只能记录 exitCode=0 的 GO 结果。');
  const binding = sourceBinding ?? { commit, worktreeStatus: '' };
  if (!binding || typeof binding !== 'object' || Array.isArray(binding) || binding.commit !== commit) {
    throw new Error('formal gate receipt sourceBinding.commit 必须与顶层 commit 一致。');
  }
  const receipt = {
    receiptType: FORMAL_GATE_RECEIPT_TYPE,
    gateName,
    status: 'GO',
    commit,
    command: { argv: [...command.argv], path: command.path ?? command.argv[0] },
    exitCode,
    stdoutDigest: sha256OfCanonicalJson(String(stdout)),
    structuredResultDigest: sha256OfCanonicalJson(structuredResult),
    sourceBinding: binding,
    sourceBindingDigest: sha256OfCanonicalJson(binding),
    ...(ciExecution ? { ciExecution } : {}),
  };
  receipt.evidenceDigest = sha256OfCanonicalJson(receipt);
  return receipt;
}

export function bindFormalGateReceipt(receipt, commonBinding) {
  const bound = { ...receipt, ...commonBinding };
  const { evidenceDigest: _evidenceDigest, ...withoutDigest } = bound;
  return { ...bound, evidenceDigest: sha256OfCanonicalJson(withoutDigest) };
}

export function writeFormalGateReceipt({ receiptPath, ...options }, { rootDir = repoRoot, exclusive = false } = {}) {
  const absolutePath = resolveFormalReceiptPath(receiptPath, { rootDir });
  const { ordinaryLayout, underlyingReceiptPaths, ...receiptOptions } = options;
  let receipt = createFormalGateReceipt(receiptOptions);
  if (ordinaryLayout !== undefined || underlyingReceiptPaths !== undefined) {
    const { outputRoot, sourceLayout, underlyingReceiptReferences } = ordinaryReceiptEvidence(ordinaryLayout, underlyingReceiptPaths, rootDir);
    if (!isInside(outputRoot, absolutePath)) throw new Error('普通 formal receipt 路径必须位于绑定 outputRoot 内');
    if (underlyingReceiptReferences.some(({ path }) => relative(absolutePath, resolve(outputRoot, path)) === '')) {
      throw new Error('普通 formal receipt 不得覆盖引用的原件');
    }
    receipt = bindFormalGateReceipt(receipt, { sourceLayout, underlyingReceiptReferences });
  }
  mkdirSync(dirname(absolutePath), { recursive: true });
  writeFileSync(absolutePath, `${JSON.stringify(receipt, null, 2)}\n`, { encoding: 'utf8', flag: exclusive ? 'wx' : 'w' });
  return { path: absolutePath, receipt };
}

export function validateFormalGateReceipt(receipt, options = {}) {
  try {
    return validateFormalGateReceiptUnsafe(receipt, options);
  } catch (error) {
    return [`formal gate receipt malformed：${error.message}`];
  }
}

export function validateUnderlyingGateEvidence(gateName, receipt, {
  expectedCommit = null,
  expectedDigest = null,
  expectedType = UNDERLYING_TYPES[gateName] ?? null,
  expectedGateName = null,
  requireDigest = true,
  authorityValidator = null,
  authorityContext = {},
} = {}) {
  try {
    const reasons = [];
    if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) {
      return [`underlying ${gateName} receipt 必须是对象。`];
    }
    const actualType = receipt.receiptType ?? receipt.type ?? null;
    if (expectedType && actualType !== expectedType) reasons.push(`underlying ${gateName} receipt type=${actualType ?? 'missing'} 不匹配 ${expectedType}。`);
    if (expectedGateName && receipt.gateName !== expectedGateName) reasons.push(`underlying ${gateName} receipt gateName=${receipt.gateName ?? 'missing'} 不匹配 ${expectedGateName}。`);
    const status = receipt.status ?? receipt.result?.status;
    if (['NO-GO', 'failed', 'blocked', 'skipped', 'not-run', 'not_delivered'].includes(status)) reasons.push(`underlying ${gateName} receipt status=${status} 非 GO。`);
    if (expectedCommit) {
      const commit = receipt.commit ?? receipt.sourceCommit ?? receipt.candidateCommit ?? receipt.finalCommit;
      if (commit !== expectedCommit) reasons.push(`underlying ${gateName} receipt commit=${commit ?? 'missing'} 与 source 不一致。`);
    }
    const digest = receipt.receiptDigest ?? receipt.evidenceDigest ?? receipt.digest ?? null;
    if (expectedDigest && digest !== expectedDigest) reasons.push(`underlying ${gateName} receipt digest 与 expected digest 不一致。`);
    if (requireDigest && !digest) reasons.push(`underlying ${gateName} receipt 缺少 evidence digest。`);
    if (digest !== null && !DIGEST.test(digest)) reasons.push(`underlying ${gateName} receipt digest 格式无效。`);
    if (typeof authorityValidator === 'function') {
      const validation = authorityValidator(receipt, {
        gateName,
        expectedCommit,
        expectedDigest,
        ...authorityContext,
      });
      if (Array.isArray(validation)) reasons.push(...validation);
      else if (validation?.status && validation.status !== 'GO') reasons.push(...(validation.reasons ?? [`underlying ${gateName} authority validator 未达到 GO。` ]));
    }
    return reasons;
  } catch (error) {
    return [`underlying ${gateName} receipt malformed：${error.message}`];
  }
}

function validateFormalGateReceiptUnsafe(receipt, {
  gateName,
  expectedCommit,
  expectedSourceBinding,
  rootDir = repoRoot,
  environment = process.env,
  evidenceBoundaryRoot,
  expectedCandidateStage,
  expectedCandidateLayout,
  expectedOrdinaryLayout,
  expectedUnderlyingPaths,
  archiveRelocation = null,
} = {}) {
  const reasons = [];
  if (!receipt || receipt.receiptType !== FORMAL_GATE_RECEIPT_TYPE) reasons.push('receipt type 不是 formal-gate-receipt。');
  if (receipt?.gateName !== gateName) reasons.push(`receipt gateName=${receipt?.gateName ?? 'missing'} 与 required gate=${gateName} 不一致。`);
  if (receipt?.status !== 'GO') reasons.push(`receipt ${gateName ?? receipt?.gateName ?? 'unknown'} status 必须为 GO。`);
  if (!COMMIT.test(receipt?.commit ?? '') || /^0{40}$/.test(receipt?.commit ?? '')) reasons.push('receipt commit 缺失或不是真实 source commit S。');
  if (expectedCommit && receipt?.commit !== expectedCommit) reasons.push('receipt commit 与 expectedCommit 不一致。');
  if (!Array.isArray(receipt?.command?.argv) || receipt.command.argv.length === 0) reasons.push('receipt command.argv 缺失。');
  if (receipt?.exitCode !== 0) reasons.push('receipt exitCode 必须为 0。');
  if (!DIGEST.test(receipt?.stdoutDigest ?? '') || !DIGEST.test(receipt?.structuredResultDigest ?? '')) reasons.push('receipt stdout/structured-result digest 缺失。');
  if (!receipt?.sourceBinding || !DIGEST.test(receipt.sourceBindingDigest ?? '')) reasons.push('receipt source binding/digest 缺失。');
  if (receipt?.sourceBinding?.commit !== receipt?.commit) reasons.push('receipt sourceBinding.commit 与顶层 commit 不一致。');
  if (expectedSourceBinding && sha256OfCanonicalJson(receipt.sourceBinding) !== sha256OfCanonicalJson(expectedSourceBinding)) reasons.push('receipt source binding 与当前 source 不一致。');
  const hasOrdinaryEvidence = Object.hasOwn(receipt ?? {}, 'sourceLayout') || Object.hasOwn(receipt ?? {}, 'underlyingReceiptReferences');
  if (hasOrdinaryEvidence || expectedOrdinaryLayout !== undefined || expectedUnderlyingPaths !== undefined) {
    try {
      if (!expectedOrdinaryLayout || !Array.isArray(expectedUnderlyingPaths)) throw new Error('缺少权威 layout 或原件引用路径集合');
      const expected = ordinaryReceiptEvidence(expectedOrdinaryLayout, expectedUnderlyingPaths, rootDir);
      if (!receipt?.sourceLayout || sha256OfCanonicalJson(receipt.sourceLayout) !== sha256OfCanonicalJson(expected.sourceLayout)) {
        reasons.push('普通 formal receipt sourceLayout 与权威 layout 不一致。');
      }
      if (!Array.isArray(receipt?.underlyingReceiptReferences)
        || sha256OfCanonicalJson(receipt.underlyingReceiptReferences) !== sha256OfCanonicalJson(expected.underlyingReceiptReferences)) {
        reasons.push('普通 formal receipt 原件引用、hash 或 size 与权威原件不一致。');
      }
    } catch (error) { reasons.push(`普通 formal receipt 原件引用核验失败：${error.message}`); }
  }
  const argv = receipt?.command?.argv;
  const canonicalCi = argv?.[0] === 'candidate-stage-readback' && argv?.[1] === 'ci';
  const requiresCi = expectedCandidateStage === 'ci' || Object.hasOwn(receipt ?? {}, 'ciExecution') || canonicalCi;
  if (expectedCandidateStage && (argv?.[0] !== 'candidate-stage-readback' || argv?.[1] !== expectedCandidateStage)) {
    reasons.push(`formal ${expectedCandidateStage === 'ci' ? 'CI' : 'candidate'} 命令与权威 stage=${expectedCandidateStage} 不一致。`);
  }
  if (requiresCi) {
    try {
      if (!canonicalCi) throw new Error('formal CI 必须使用 canonical candidate-stage-readback ci 命令');
      const option = (name) => {
        const indexes = receipt.command.argv.flatMap((value, index) => value === name ? [index] : []);
        if (indexes.length !== 1) throw new Error(`formal CI ${name} 必须显式且唯一`);
        const value = receipt.command.argv[indexes[0] + 1];
        if (typeof value !== 'string' || !value || value.startsWith('--')) throw new Error(`formal CI ${name} 缺少值`);
        return value;
      };
      const sourceRoot = option('--source-root');
      const outputBaseRoot = option('--output-root');
      const candidateId = option('--candidate-id');
      const expectedSourceRoot = archiveRelocation?.sourceRoot ?? rootDir;
      if (!isAbsolute(sourceRoot) || resolve(sourceRoot) !== resolve(expectedSourceRoot) || !isAbsolute(outputBaseRoot)) throw new Error('formal CI Source/Output 必须绑定当前绝对路径');
      if (archiveRelocation && (resolve(archiveRelocation.rootDir) !== resolve(rootDir)
        || archiveRelocation.sourceCommit !== receipt.commit
        || resolve(outputBaseRoot) !== resolve(sourceRoot, archiveRelocation.sourceOutputRoot))) throw new Error('archive CI 原 Source/Output 与已绑定布局不一致');
      const expectedPaths = expectedCandidateLayout?.paths;
      if (expectedPaths && (resolve(sourceRoot) !== resolve(expectedPaths.sourceRoot)
        || resolve(outputBaseRoot) !== resolve(expectedPaths.outputBaseRoot) || candidateId !== expectedPaths.candidateId)) {
        throw new Error('formal CI Source/Output/candidate 与权威 layout 不一致');
      }
      const boundary = archiveRelocation ? option('--ci-evidence-boundary-root') : resolveCiEvidenceBoundaryRoot({ sourceRoot: rootDir, environment, evidenceBoundaryRoot });
      if (archiveRelocation && (!isAbsolute(boundary) || relative(boundary, sourceRoot).split(/[\\/]/u).includes('..'))) throw new Error('archive CI 原证据边界未包含原 Source');
      if (option('--ci-evidence-boundary-root') !== boundary) throw new Error('formal CI 证据边界与权威调用不一致');
      if (!receipt.ciExecution?.reference) throw new Error('formal CI 缺少原执行 reference');
      const layout = archiveRelocation?.layout ?? resolveOfslOutputLayout({ sourceRoot, outputBaseRoot, candidateId, mode: 'release' });
      if (layout.paths.candidateId !== candidateId) throw new Error('archive CI candidateId 与归档布局不一致');
      const cacheKey = archiveRelocation ? sha256OfCanonicalJson({ sourceRoot, boundary, candidateId, reference: receipt.ciExecution.reference }) : null;
      if (archiveRelocation) archiveRelocation.coverageCache ??= new Map();
      const coverage = archiveRelocation?.coverageCache.get(cacheKey) ?? verifyOfslCiExecution({ sourceRoot: archiveRelocation ? sourceRoot : rootDir, reference: receipt.ciExecution?.reference,
        layout, environment: archiveRelocation ? {} : environment, evidenceBoundaryRoot: boundary, archiveRelocation });
      if (archiveRelocation) archiveRelocation.coverageCache.set(cacheKey, coverage);
      if (!coverage.executionComplete) throw new Error(`formal CI 原执行不完整：${coverage.executionIncompleteReasons.join('；')}`);
      if (sha256OfCanonicalJson(coverage) !== sha256OfCanonicalJson(receipt.ciExecution)) reasons.push('formal CI 覆盖摘要与原执行文件不一致。');
    } catch (error) { reasons.push(`formal CI 原件核验失败：${error.message}`); }
  }
  const { evidenceDigest, ...withoutDigest } = receipt ?? {};
  if (!DIGEST.test(evidenceDigest ?? '') || sha256OfCanonicalJson(withoutDigest) !== evidenceDigest) reasons.push('receipt evidenceDigest 校验失败。');
  return reasons;
}

export function readFormalGateReceipt(receiptPath, options = {}) {
  const absolutePath = resolveFormalReceiptPath(receiptPath, options);
  const root = resolve(options.rootDir ?? repoRoot);
  try {
    assertRegularFilePath(relative(root, absolutePath), { rootDir: root, ...(options.lstatFn ? { lstatFn: options.lstatFn } : {}) });
  } catch (error) {
    return { path: absolutePath, receipt: null, reasons: [`formal gate receipt 路径不可读：${error.message}`] };
  }
  let receipt;
  try {
    receipt = JSON.parse(readFileSync(absolutePath, 'utf8'));
  } catch (error) {
    return { path: absolutePath, receipt: null, reasons: [`formal gate receipt 无法读取：${error.message}`] };
  }
  return {
    path: absolutePath,
    receipt,
    reasons: validateFormalGateReceipt(receipt, options),
  };
}
