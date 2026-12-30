import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

const KNOWN_HOSTS = new Set(['windows', 'linux', 'macos', 'android', 'ios', 'web']);
const KNOWN_BROWSERS = new Set(['chromium', 'firefox', 'webkit']);
const EVIDENCE_STATUSES = new Set(['pass', 'blocked', 'fail']);

export function normalizeExecutionTarget(target) {
  const host = String(target?.host ?? '').trim().toLowerCase();
  const browserValue = target?.browser;
  const browser = browserValue === undefined || browserValue === null || browserValue === ''
    ? null
    : String(browserValue).trim().toLowerCase();
  assertKnownHost(host, 'execution target');
  if (browser !== null && !KNOWN_BROWSERS.has(browser)) {
    throw new Error(`execution target 包含未知 browser：${browser}`);
  }
  if (browser !== null && host !== 'web') {
    throw new Error(`execution target 只有 web host 可以声明 browser：host=${host} browser=${browser}`);
  }
  return Object.freeze({ host, ...(browser ? { browser } : {}) });
}

export function executionTargetForPlatform(platform = process.platform) {
  const host = ({ win32: 'windows', linux: 'linux', darwin: 'macos' })[platform];
  if (!host) throw new Error(`当前 Node platform 无法映射到已知 matrix host：${platform}`);
  return normalizeExecutionTarget({ host });
}

export function resolveMatrixCliExecutionTarget(flags, platform = process.platform) {
  const explicitHost = optionValue(flags?.host, '--host');
  const browser = optionValue(flags?.browser, '--browser');
  if (browser && !explicitHost) throw new Error('matrix --browser 必须与 --host=web 同时提供');
  if (!explicitHost) return executionTargetForPlatform(platform);
  return normalizeExecutionTarget({ host: explicitHost, ...(browser ? { browser } : {}) });
}

export function readMatrixEvidenceRows(rootDir, evidenceFile, options = {}) {
  const root = resolve(rootDir);
  if (typeof evidenceFile !== 'string' || evidenceFile.trim() === '') {
    throw new Error('matrix --evidence-file 缺少 JSON 路径');
  }
  const target = resolveRestrictedJsonPath(root, evidenceFile, 'matrix evidence-file');
  const repoPath = relative(root, target).replaceAll('\\', '/');
  let value;
  try {
    value = JSON.parse(readFileSync(target, 'utf8'));
  } catch (error) {
    throw new Error(`matrix evidence-file JSON 无效：${repoPath}：${error.message}`);
  }
  const rows = Array.isArray(value)
    ? value
    : Array.isArray(value?.evidenceRows)
      ? value.evidenceRows
      : Array.isArray(value?.rows)
        ? value.rows
        : Array.isArray(value?.receipts)
          ? value.receipts
          : value && typeof value === 'object' ? [value] : null;
  if (!rows) throw new Error(`matrix evidence-file 不包含 receipt rows：${repoPath}`);
  return rows.map((row) => verifyEvidenceReceipt(root, row, options));
}

function resolveRestrictedJsonPath(root, file, label) {
  if (typeof file !== 'string' || file.trim() === '') throw new Error(`${label} 缺少 JSON 路径`);
  const target = isAbsolute(file) ? resolve(file) : resolve(root, file);
  const relation = relative(root, target);
  if (relation === '..' || relation.startsWith(`..${sep}`) || isAbsolute(relation)) {
    throw new Error(`${label} 越出 repo：${file}`);
  }
  const repoPath = relation.replaceAll('\\', '/');
  if (!repoPath.endsWith('.json') || (!repoPath.startsWith('temp/') && !repoPath.startsWith('reports/'))) {
    throw new Error(`${label} 只允许 repo temp/** 或 reports/** 内 JSON：${repoPath}`);
  }
  if (!existsSync(target)) throw new Error(`${label} 不存在：${repoPath}`);
  const stat = lstatSync(target);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`${label} 必须是普通文件：${repoPath}`);
  const realTarget = realpathSync(target);
  const realRelation = relative(realpathSync(root), realTarget);
  if (realRelation === '..' || realRelation.startsWith(`..${sep}`) || isAbsolute(realRelation)) {
    throw new Error(`${label} 真实路径越出 repo：${repoPath}`);
  }
  return realTarget;
}

function verifyEvidenceReceipt(root, row, options) {
  const identity = normalizeEvidenceIdentity(row, 'evidence row');
  const receiptPath = row?.receipt?.path;
  const expectedDigest = String(row?.receipt?.sha256 ?? '').toLowerCase();
  if (!/^[0-9a-f]{64}$/u.test(expectedDigest)) throw new Error(`evidence row receipt.sha256 无效：${identity.id}`);
  if (isAbsolute(String(receiptPath ?? ''))) throw new Error(`evidence row receipt.path 必须是受限相对路径：${identity.id}`);
  const receiptFile = resolveRestrictedJsonPath(root, receiptPath, 'matrix evidence receipt');
  const bytes = readFileSync(receiptFile);
  const actualDigest = createHash('sha256').update(bytes).digest('hex');
  if (actualDigest !== expectedDigest) throw new Error(`evidence row receipt 摘要不匹配：${identity.id}`);
  let receipt;
  try {
    receipt = JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    throw new Error(`matrix evidence receipt JSON 无效：${identity.id}：${error.message}`);
  }
  const status = normalizeEvidenceStatus(receipt?.status);
  if (!EVIDENCE_STATUSES.has(status)) throw new Error(`matrix evidence receipt status 无效：${identity.id}`);
  assertReceiptTarget(receipt, identity);
  assertReceiptScope(receipt, identity, options);
  const binding = assertReceiptBindings(receipt, identity.id);
  assertReceiptOutcome(receipt, status, identity.id);
  return { ...identity, status, binding, receipt: { path: receiptPath.replaceAll('\\', '/'), sha256: expectedDigest } };
}

function assertReceiptScope(receipt, identity, options) {
  if (options.module && receipt?.module !== options.module) {
    throw new Error(`matrix evidence receipt module 错配：${identity.id}`);
  }
  if (receipt?.candidate?.module !== undefined && receipt.candidate.module !== receipt?.module) {
    throw new Error(`matrix evidence receipt candidate/module 错配：${identity.id}`);
  }
  const schemaVersion = String(receipt?.schemaVersion ?? '');
  const receiptAdapter = receipt?.browser || schemaVersion.includes('wasm')
    ? 'wasm'
    : schemaVersion.includes('source-free-cpp') ? 'cpp' : null;
  if (!receiptAdapter || receiptAdapter !== identity.adapter) {
    throw new Error(`matrix evidence receipt adapter 错配：${identity.id}`);
  }
}

export function vectorMatchesExecutionTarget(selector, executionTarget) {
  const target = normalizeExecutionTarget(executionTarget);
  const hosts = normalizeSelectorValues(selector?.hosts, KNOWN_HOSTS, 'host');
  const browsers = normalizeSelectorValues(selector?.browsers, KNOWN_BROWSERS, 'browser');
  if (browsers.length > 0 && (hosts.length === 0 || hosts.some((host) => host !== 'web'))) {
    throw new Error('matrix vector 声明 browsers 时 hosts 必须且只能包含 web');
  }
  if (hosts.length > 0 && !hosts.includes(target.host)) return false;
  if (browsers.length > 0 && !browsers.includes(target.browser ?? '')) return false;
  return true;
}

export function assertRequiredEvidenceRows(requiredRows, evidenceRows) {
  assert.ok(Array.isArray(requiredRows), 'required evidence rows 必须是数组');
  assert.ok(Array.isArray(evidenceRows), 'evidence rows 必须是数组');
  const required = new Map();
  for (const row of requiredRows) {
    const normalized = normalizeEvidenceIdentity(row, 'required evidence row');
    const key = evidenceKey(normalized);
    if (required.has(key)) throw new Error(`required evidence row 重复：${key}`);
    required.set(key, normalized);
  }
  const observed = new Map();
  for (const row of evidenceRows) {
    const normalized = normalizeEvidenceIdentity(row, 'evidence row');
    if (!EVIDENCE_STATUSES.has(row?.status)) {
      throw new Error(`evidence row status 无效，禁止 skip：${String(row?.status)}`);
    }
    const key = evidenceKey(normalized);
    if (observed.has(key)) throw new Error(`evidence row 重复：${key}`);
    observed.set(key, { status: row.status, row });
  }
  const missing = [...required.keys()].filter((key) => !observed.has(key));
  if (missing.length > 0) throw new Error(`required evidence rows 缺失或目标错配：${missing.join(', ')}`);
  const counts = { pass: 0, blocked: 0 };
  for (const key of required.keys()) {
    const status = observed.get(key).status;
    if (status === 'fail') throw new Error(`required evidence row 真实失败：${key}`);
    counts[status] += 1;
  }
  assertAggregateEvidenceBindings([...required.keys()].map((key) => observed.get(key).row));
  return counts;
}

export function assertAggregateEvidenceBindings(rows) {
  assert.ok(Array.isArray(rows) && rows.length > 0, 'required aggregate evidence rows 不得为空');
  const fields = ['sourceTreeDigest', 'sourceHead', 'releaseVersion', 'artifactManifestDigest', 'candidateModule', 'candidateReleaseVersion'];
  const baseline = rows[0]?.binding;
  if (!baseline || fields.some((field) => typeof baseline[field] !== 'string' || baseline[field] === '')) {
    throw new Error('required aggregate evidence binding 不完整');
  }
  for (const row of rows.slice(1)) {
    for (const field of fields) {
      if (row?.binding?.[field] !== baseline[field]) throw new Error(`required aggregate ${field} 不一致：${row?.id ?? '<unknown>'}`);
    }
  }
  return { ...baseline };
}

function normalizeEvidenceIdentity(row, label) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error(`${label} 必须是对象`);
  const id = String(row.id ?? '').trim();
  const adapter = String(row.adapter ?? '').trim();
  if (!id) throw new Error(`${label}.id 不得为空`);
  if (!/^[a-z][a-z0-9_-]*$/u.test(adapter)) throw new Error(`${label}.adapter 无效：${adapter}`);
  return { id, adapter, ...normalizeExecutionTarget(row) };
}

function evidenceKey(row) {
  return [row.id, row.host, row.browser ?? '-', row.adapter].join('|');
}

function normalizeSelectorValues(values, known, label) {
  if (values === undefined) return [];
  if (!Array.isArray(values) || values.length === 0) throw new Error(`matrix vector ${label}s 必须是非空数组`);
  const normalized = values.map((value) => String(value).trim().toLowerCase());
  if (new Set(normalized).size !== normalized.length) throw new Error(`matrix vector ${label}s 包含重复项`);
  const unknown = normalized.filter((value) => !known.has(value));
  if (unknown.length > 0) throw new Error(`matrix vector 包含未知 ${label}：${unknown.join(', ')}`);
  return normalized;
}

function assertKnownHost(host, label) {
  if (!KNOWN_HOSTS.has(host)) throw new Error(`${label} 包含未知 host：${host || '<empty>'}`);
}

function normalizeEvidenceStatus(status) {
  if (status === 'passed') return 'pass';
  if (status === 'failed') return 'fail';
  return status;
}

function assertReceiptTarget(receipt, identity) {
  const browser = receipt?.target?.browser ?? receipt?.browser?.engine;
  let host = receipt?.target?.host ?? receipt?.host;
  if (!host && browser) host = 'web';
  if (!host && typeof receipt?.environment?.platform === 'string') {
    host = ({ win32: 'windows', darwin: 'macos', linux: 'linux' })[receipt.environment.platform];
  }
  const target = normalizeExecutionTarget({ host, ...(browser ? { browser } : {}) });
  if (target.host !== identity.host || (target.browser ?? null) !== (identity.browser ?? null)) {
    throw new Error(`matrix evidence receipt 目标错配：${identity.id}`);
  }
}

function assertReceiptBindings(receipt, id) {
  const sourceDigest = receipt?.source?.checkout?.digest;
  const sourceHead = receipt?.source?.checkout?.head;
  const artifactDigest = receipt?.artifactManifest?.digest;
  if (!/^[0-9a-f]{64}$/u.test(String(sourceDigest ?? ''))) throw new Error(`matrix evidence receipt 缺少 source digest：${id}`);
  if (!/^[0-9a-f]{40}$/u.test(String(sourceHead ?? ''))) throw new Error(`matrix evidence receipt 缺少 source HEAD：${id}`);
  if (!/^[0-9a-f]{64}$/u.test(String(artifactDigest ?? ''))) throw new Error(`matrix evidence receipt 缺少 artifact digest：${id}`);
  if (receipt?.candidate?.sourceTreeDigest !== sourceDigest) throw new Error(`matrix evidence receipt candidate/source digest 错配：${id}`);
  if (receipt?.candidate?.artifactManifestDigest !== artifactDigest) throw new Error(`matrix evidence receipt candidate/artifact digest 错配：${id}`);
  if (receipt?.candidate?.module !== receipt?.module) throw new Error(`matrix evidence receipt candidate/module 错配：${id}`);
  if (receipt?.candidate?.releaseVersion !== receipt?.releaseVersion) throw new Error(`matrix evidence receipt candidate/releaseVersion 错配：${id}`);
  return {
    sourceTreeDigest: sourceDigest,
    sourceHead,
    releaseVersion: receipt.releaseVersion,
    artifactManifestDigest: artifactDigest,
    candidateModule: receipt.candidate.module,
    candidateReleaseVersion: receipt.candidate.releaseVersion,
  };
}

function assertReceiptOutcome(receipt, status, id) {
  const expectedExitCode = status === 'pass' ? 0 : status === 'blocked' ? 3 : 1;
  const resultStatus = String(receipt?.result?.status ?? '').toLowerCase();
  if (resultStatus !== status) throw new Error(`matrix evidence receipt status/result.status 错配：${id}`);
  if (receipt?.exitCode !== expectedExitCode) throw new Error(`matrix evidence receipt 顶层 exitCode 错配：${id}`);
  if (receipt?.command?.exitCode !== expectedExitCode) throw new Error(`matrix evidence receipt command.exitCode 错配：${id}`);
  const exitCodes = [receipt.command.exitCode];
  for (const command of receipt?.commands ?? []) {
    if (!Number.isInteger(command?.exitCode)) throw new Error(`matrix evidence receipt commands.exitCode 缺失：${id}`);
    exitCodes.push(command.exitCode);
  }
  if (status === 'pass' && (exitCodes.length === 0 || exitCodes.some((code) => code !== 0))) {
    throw new Error(`matrix evidence receipt pass 缺少全零退出码：${id}`);
  }
  if (status === 'blocked') {
    if (typeof receipt?.reason !== 'string' || receipt.reason.trim() === '') throw new Error(`matrix evidence receipt blocked 缺少 reason：${id}`);
    if (!receipt?.environment || typeof receipt.environment !== 'object') throw new Error(`matrix evidence receipt blocked 缺少环境盘点：${id}`);
    if (exitCodes.length === 0 || !exitCodes.includes(3)) throw new Error(`matrix evidence receipt blocked 缺少 exitCode=3：${id}`);
  }
}

function optionValue(value, option) {
  if (value === undefined || value === null || value === false) return null;
  if (value === true || typeof value !== 'string' || value.trim() === '') {
    throw new Error(`matrix ${option} 缺少值`);
  }
  return value;
}
