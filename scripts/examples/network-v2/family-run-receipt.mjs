import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertReleaseVersion, assertSafePathForWrite, writeCanonicalJson } from '../../release/lib/release-utils.mjs';
import { calculateReceiptDigest, receiptDigestFailures } from '../../release/lib/receipt-contract.mjs';
import { findArtifact, validateLaneContract } from './run-consumers.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const type = 'ofsl.network.family-consumer-run@1';
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const hashPattern = /^[a-f0-9]{64}$/u;
const headPattern = /^[a-f0-9]{40}$/u;
export const CANONICAL_NETWORK_LANES = Object.freeze(['capability', 'dns', 'tcp', 'udp', 'http', 'websocket', 'server']);

function safePath(value) {
  const path = resolve(root, value);
  const fromRoot = relative(root, path);
  const allowed = fromRoot.startsWith(`temp${sep}`) || fromRoot.startsWith(`reports${sep}network${sep}`);
  if (!allowed || fromRoot.split(sep).includes('..')) throw new Error('receipt 必须位于本仓 temp 或 reports/network');
  if (fromRoot.startsWith(`reports${sep}network${sep}2.7.0${sep}`)) throw new Error('禁止写入或重绑定历史 2.7.0 候选');
  assertSafePathForWrite(fromRoot);
  return path;
}

function readablePath(value) {
  if (typeof value !== 'string' || value.length === 0) throw new Error('证据路径缺失');
  const path = resolve(root, value);
  const fromRoot = relative(root, path);
  if (!fromRoot || fromRoot === '..' || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) {
    throw new Error(`证据路径越界：${value}`);
  }
  return { path, relative: fromRoot.replaceAll('\\', '/') };
}

function git(args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', shell: false, windowsHide: true });
  if (result.status !== 0) throw new Error('receipt 源码状态查询失败');
  return result.stdout.trim();
}

function normalizeGitStatusPath(value) {
  const trimmed = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try { return JSON.parse(trimmed).replaceAll('\\', '/'); } catch { return trimmed.slice(1, -1).replaceAll('\\', '/'); }
  }
  return trimmed.replaceAll('\\', '/');
}

export function readReportsWorktreeStatus(receiptPath, { workspaceRoot = root } = {}) {
  const workspace = resolve(workspaceRoot);
  const absoluteReceiptPath = resolve(workspace, receiptPath);
  const receiptRelativePath = relative(workspace, absoluteReceiptPath).replaceAll('\\', '/');
  const allowed = new Set([receiptRelativePath, `${receiptRelativePath}.sha256.json`]);
  const result = spawnSync('git', ['status', '--porcelain=v1', '--untracked-files=all'], {
    cwd: workspace,
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
  });
  if (result.status !== 0) throw new Error('receipt 源码状态查询失败');
  return result.stdout
    .split(/\r?\n/u)
    .filter(Boolean)
    .filter((line) => {
      const statusPath = line.slice(3).trim();
      const paths = statusPath.includes(' -> ') ? statusPath.split(' -> ') : [statusPath];
      return paths.some((item) => !allowed.has(normalizeGitStatusPath(item)));
    })
    .join('\n');
}

function fileEvidence(files, missing, role, candidate) {
  try {
    const resolved = readablePath(candidate);
    if (!existsSync(resolved.path) || !lstatSync(resolved.path).isFile()) throw new Error('文件不存在或不是普通文件');
    const entry = { role, path: resolved.relative, sha256: digest(readFileSync(resolved.path)) };
    if (!files.some((item) => item.role === role && item.path === entry.path)) files.push(entry);
    return entry;
  } catch (error) {
    missing.push(`${role}: ${candidate ?? 'missing'} (${error instanceof Error ? error.message : String(error)})`);
    return null;
  }
}

function materializedFilePath(entryPath, materialized) {
  if (typeof entryPath !== 'string' || isAbsolute(entryPath)) return entryPath;
  return resolve(dirname(materialized.path), entryPath);
}

function collectCases(value, cases, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 5) return;
  if (Array.isArray(value.cases)) {
    for (const item of value.cases) {
      if (item && typeof item.id === 'string') cases.push({ id: item.id, status: item.status });
    }
  }
  if (typeof value.caseId === 'string') cases.push({ id: value.caseId, status: value.status });
  for (const key of ['ts', 'cpp', 'result', 'results', 'server']) {
    const child = value[key];
    if (Array.isArray(child)) for (const item of child) collectCases(item, cases, depth + 1);
    else collectCases(child, cases, depth + 1);
  }
}

function laneExecutionValue(laneOutput, key) {
  if (laneOutput?.[key]) return laneOutput[key];
  if (laneOutput?.server?.results) return laneOutput.server.results.find((item) => item.lane === laneOutput.lane)?.[key] ?? null;
  return null;
}

function laneRunRoot(laneOutput) {
  if (typeof laneOutput?.runRoot === 'string') return laneOutput.runRoot;
  return laneOutput?.server?.results?.find((item) => item.lane === laneOutput.lane)?.runRoot ?? null;
}

function captureMaterialized(files, missing, materialized, rolePrefix) {
  if (!materialized || typeof materialized !== 'object') {
    missing.push(`${rolePrefix}: materialized manifest missing`);
    return;
  }
  fileEvidence(files, missing, `${rolePrefix}.manifest`, materialized.path);
  for (const manifest of materialized.manifests ?? []) fileEvidence(files, missing, `${rolePrefix}.manifest:${manifest.profile}`, manifest.path);
  for (const entry of materialized.files ?? []) fileEvidence(files, missing, `${rolePrefix}.file:${entry.path}`, materializedFilePath(entry.path, materialized));
}

function captureNative(files, missing, value, rolePrefix) {
  if (!value || typeof value !== 'object') {
    missing.push(`${rolePrefix}: native result missing`);
    return;
  }
  fileEvidence(files, missing, `${rolePrefix}.executable`, value.executable);
  fileEvidence(files, missing, `${rolePrefix}.runtime`, value.nativeRuntime?.path);
  captureMaterialized(files, missing, value.materialized, rolePrefix);
  for (const source of value.sourceFiles ?? []) fileEvidence(files, missing, `${rolePrefix}.source:${source}`, source);
}

function packageArtifactName(packageName) {
  if (typeof packageName !== 'string' || !packageName.startsWith('@openfsn/')) return null;
  return `openfsn-${packageName.slice('@openfsn/'.length)}`;
}

function captureLaneArtifacts(files, missing, descriptor, version) {
  const labels = [...(descriptor.requiredArtifacts ?? []), '@openfsn/ofsl-runtime tgz'];
  const packageNames = new Set(labels.filter((label) => label.endsWith(' tgz')).map((label) => label.slice(0, -4)));
  for (const packageName of packageNames) {
    const artifactName = packageArtifactName(packageName);
    if (!artifactName) {
      missing.push(`artifact:${packageName}: package 名不合法`);
      continue;
    }
    try {
      fileEvidence(files, missing, `artifact:${artifactName}`, findArtifact(artifactName, version));
    } catch (error) {
      missing.push(`artifact:${artifactName}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

function captureTypeScript(files, missing, laneOutput, descriptor, rolePrefix) {
  const ts = laneExecutionValue(laneOutput, 'ts');
  fileEvidence(files, missing, `${rolePrefix}.wasm`, ts?.wasm);
  fileEvidence(files, missing, `${rolePrefix}.glue`, ts?.glue);
  const runRoot = laneRunRoot(laneOutput);
  if (typeof runRoot !== 'string') {
    missing.push(`${rolePrefix}: runRoot missing`);
    return;
  }
  fileEvidence(files, missing, `${rolePrefix}.package`, join(runRoot, 'typescript', 'node_modules', ...descriptor.package.split('/'), 'package.json'));
  fileEvidence(files, missing, `${rolePrefix}.lock`, join(runRoot, 'typescript', 'package-lock.json'));
  if (laneOutput.cpp && descriptor.requiredArtifacts?.some((item) => item.includes('@openfsn/ofsl-network tgz'))) {
    fileEvidence(files, missing, `${rolePrefix}.core-package`, join(runRoot, 'typescript', 'node_modules', '@openfsn', 'ofsl-network', 'package.json'));
  }
}

function captureGateway(files, missing, output) {
  const server = output?.lanes?.find((item) => item.lane === 'server');
  const gateway = server?.gateway;
  const result = gateway?.result;
  const dependency = gateway?.dependency;
  if (!gateway || !dependency) {
    missing.push('gateway: execution evidence missing');
    return { observations: {}, dependency: null };
  }
  fileEvidence(files, missing, 'gateway.dependencyArtifact', dependency.artifactPath);
  for (const artifact of gateway.artifacts ?? []) fileEvidence(files, missing, `gateway.artifact:${artifact.path}`, artifact.path);
  if (typeof gateway.runRoot !== 'string') {
    missing.push('gateway: runRoot missing');
  } else {
    for (const packageEntry of gateway.packages ?? []) fileEvidence(files, missing, `gateway.package:${packageEntry.name}`, join(gateway.runRoot, 'node_modules', ...packageEntry.name.split('/'), 'package.json'));
    fileEvidence(files, missing, 'gateway.lock', join(gateway.runRoot, 'package-lock.json'));
    for (const relativePath of Object.keys(dependency.files ?? {})) fileEvidence(files, missing, `gateway.dependencyFile:${relativePath}`, join(gateway.runRoot, 'node_modules', ...dependency.name.split('/'), relativePath));
  }
  return {
    observations: result?.observations ?? {},
    deployment: result?.deployment ?? null,
    packages: [...(gateway.packages ?? [])].map((item) => ({ name: item.name, version: item.version, manifestSha256: item.manifestSha256 })),
    artifacts: [...(gateway.artifacts ?? [])].map((item) => ({ path: item.path, sha256: item.sha256 })),
    lockSha256: gateway.lockSha256 ?? null,
    dependency: {
      name: dependency.name,
      version: dependency.version,
      sourceCommit: dependency.sourceCommit,
      sha256: dependency.sha256,
      files: { ...(dependency.files ?? {}) },
    },
  };
}

function canonicalRequiredCases(failures) {
  const result = [];
  for (const lane of CANONICAL_NETWORK_LANES) {
    try {
      const contract = validateLaneContract(lane);
      const descriptorFile = readablePath(contract.descriptorPath);
      const descriptorBytes = readFileSync(descriptorFile.path);
      const descriptor = JSON.parse(descriptorBytes.toString('utf8'));
      if (!Array.isArray(descriptor.caseIds) || descriptor.caseIds.length === 0) throw new Error('descriptor.caseIds 缺失');
      result.push({
        lane,
        unit: descriptor.unit,
        descriptorPath: descriptorFile.relative,
        descriptorSha256: digest(descriptorBytes),
        caseIds: [...descriptor.caseIds],
        descriptor,
      });
    } catch (error) {
      failures.push(`canonical descriptor 读取失败：${lane}：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return result;
}

export function collectFamilyEvidence(output, version) {
  const files = [];
  const missing = [];
  const requiredCases = [];
  const lanes = [];
  for (const laneOutput of output?.lanes ?? []) {
    let contract;
    try {
      contract = validateLaneContract(laneOutput.lane);
    } catch (error) {
      missing.push(`descriptor:${laneOutput.lane}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    const descriptor = contract.descriptor;
    const descriptorEntry = fileEvidence(files, missing, `descriptor:${laneOutput.lane}`, contract.descriptorPath);
    requiredCases.push({ lane: laneOutput.lane, unit: descriptor.unit, descriptorPath: descriptorEntry?.path, descriptorSha256: descriptorEntry?.sha256, caseIds: [...descriptor.caseIds] });
    const actualCases = [];
    collectCases(laneOutput, actualCases);
    const uniqueCases = [...new Map(actualCases.map((item) => [item.id, item])).values()];
    captureLaneArtifacts(files, missing, descriptor, version);
    captureTypeScript(files, missing, laneOutput, descriptor, `lane:${laneOutput.lane}.typescript`);
    captureNative(files, missing, laneExecutionValue(laneOutput, 'cpp'), `lane:${laneOutput.lane}.native`);
    lanes.push({ lane: laneOutput.lane, unit: descriptor.unit, status: laneOutput.status, requiredCaseIds: [...descriptor.caseIds], actualCases: uniqueCases });
  }
  const familyCpp = output?.familyCpp;
  captureNative(files, missing, familyCpp, 'familyCpp');
  const gateway = captureGateway(files, missing, output);
  return {
    source: { head: git(['rev-parse', 'HEAD']), object: 'commit' },
    requiredCases,
    lanes,
    familyCpp: familyCpp ? { status: familyCpp.status, sourceFiles: [...(familyCpp.sourceFiles ?? [])] } : null,
    gateway,
    files,
    missing: [...new Set(missing)],
  };
}

function verifyEvidenceFile(entry, failures) {
  if (!entry || typeof entry !== 'object' || typeof entry.path !== 'string' || !hashPattern.test(entry.sha256 ?? '')) {
    failures.push('文件证据字段缺失');
    return;
  }
  try {
    const resolved = readablePath(entry.path);
    if (!existsSync(resolved.path) || !lstatSync(resolved.path).isFile()) throw new Error('文件不存在或不是普通文件');
    if (digest(readFileSync(resolved.path)) !== entry.sha256) throw new Error('原始摘要不匹配');
  } catch (error) {
    failures.push(`文件证据读回失败：${entry.role ?? entry.path}：${error instanceof Error ? error.message : String(error)}`);
  }
}

function verifyRequiredCases(evidence, failures, formal, canonical) {
  if (!Array.isArray(evidence?.requiredCases)) {
    failures.push('required case 集合缺失');
    return;
  }
  const requiredByLane = new Map(evidence.requiredCases.map((item) => [item.lane, item]));
  if (formal && (evidence.requiredCases.length !== canonical.length || requiredByLane.size !== canonical.length)) failures.push('formal receipt required case 集合不完整');
  for (const expected of canonical) {
    const required = requiredByLane.get(expected.lane);
    if (!required) {
      if (formal) failures.push(`formal receipt 缺少 required case：${expected.lane}`);
      continue;
    }
    if (required.unit !== expected.unit || required.descriptorPath !== expected.descriptorPath
      || required.descriptorSha256 !== expected.descriptorSha256
      || JSON.stringify(required.caseIds) !== JSON.stringify(expected.caseIds)) {
      failures.push(`required case canonical 定义漂移：${expected.lane}`);
    }
  }
  if (!formal) {
    for (const required of evidence.requiredCases) {
      if (!Array.isArray(required.caseIds) || !required.caseIds.length || typeof required.descriptorPath !== 'string') failures.push(`required case 描述符缺失：${required?.lane ?? 'unknown'}`);
    }
  }
  const laneByName = new Map((evidence.lanes ?? []).map((item) => [item.lane, item]));
  for (const expected of canonical) {
    const lane = laneByName.get(expected.lane);
    if (formal && (!lane || JSON.stringify(lane.requiredCaseIds) !== JSON.stringify(expected.caseIds))) failures.push(`formal receipt lane required case 未绑定 descriptor：${expected.lane}`);
  }
  for (const lane of evidence.lanes ?? []) {
    const required = new Set(lane.requiredCaseIds ?? []);
    const actual = new Map((lane.actualCases ?? []).map((item) => [item.id, item.status]));
    for (const id of required) {
      if (!actual.has(id)) {
        if (formal) failures.push(`required case 未执行：${lane.lane}/${id}`);
      } else if (formal && actual.get(id) !== 'pass') failures.push(`required case 未通过：${lane.lane}/${id}`);
    }
    for (const id of actual.keys()) if (!required.has(id)) failures.push(`actualcaseId 不在 descriptor：${lane.lane}/${id}`);
  }
}

function requireEvidenceRole(fileByRole, role, failures) {
  if (!fileByRole.has(role)) failures.push(`formal receipt 缺少文件证据：${role}`);
}

function requireBoundPath(fileByRole, role, candidate, failures) {
  if (typeof candidate !== 'string') {
    failures.push(`文件证据返回路径缺失：${role}`);
    return;
  }
  try {
    const expected = readablePath(candidate).relative;
    if (fileByRole.get(role)?.path !== expected) failures.push(`文件证据路径未绑定实际返回值：${role}`);
  } catch (error) {
    failures.push(`文件证据路径无法读回：${role}：${error instanceof Error ? error.message : String(error)}`);
  }
}

function verifyFormalCrossBinding(receipt, evidence, canonical, fileByRole, failures) {
  const outputLanes = Array.isArray(receipt.output?.lanes) ? receipt.output.lanes : [];
  const outputByLane = new Map(outputLanes.map((item) => [item.lane, item]));
  const evidenceLanes = Array.isArray(evidence.lanes) ? evidence.lanes : [];
  const evidenceByLane = new Map(evidenceLanes.map((item) => [item.lane, item]));
  if (outputLanes.length !== CANONICAL_NETWORK_LANES.length || outputByLane.size !== CANONICAL_NETWORK_LANES.length) failures.push('formal receipt output lane 集合不完整');
  if (evidenceLanes.length !== CANONICAL_NETWORK_LANES.length || evidenceByLane.size !== CANONICAL_NETWORK_LANES.length) failures.push('formal receipt evidence lane 集合不完整');
  for (const expected of canonical) {
    const outputLane = outputByLane.get(expected.lane);
    const lane = evidenceByLane.get(expected.lane);
    if (!outputLane || !lane) continue;
    if (outputLane.status !== 'pass' || lane.status !== outputLane.status || lane.unit !== expected.unit) failures.push(`formal receipt lane 状态或 unit 不一致：${expected.lane}`);
    const actualCases = [];
    collectCases(outputLane, actualCases);
    const actual = [...new Map(actualCases.map((item) => [item.id, item])).values()].sort((a, b) => a.id.localeCompare(b.id));
    const recorded = [...(lane.actualCases ?? [])].sort((a, b) => String(a.id).localeCompare(String(b.id)));
    if (JSON.stringify(actual) !== JSON.stringify(recorded)) failures.push(`formal receipt actual cases 未与 output 对账：${expected.lane}`);
    requireEvidenceRole(fileByRole, `descriptor:${expected.lane}`, failures);
    requireBoundPath(fileByRole, `descriptor:${expected.lane}`, expected.descriptorPath, failures);
    const ts = laneExecutionValue(outputLane, 'ts');
    const packageRoot = laneRunRoot(outputLane);
    requireEvidenceRole(fileByRole, `lane:${expected.lane}.typescript.wasm`, failures);
    requireEvidenceRole(fileByRole, `lane:${expected.lane}.typescript.glue`, failures);
    requireEvidenceRole(fileByRole, `lane:${expected.lane}.typescript.package`, failures);
    requireEvidenceRole(fileByRole, `lane:${expected.lane}.typescript.lock`, failures);
    requireBoundPath(fileByRole, `lane:${expected.lane}.typescript.wasm`, ts?.wasm, failures);
    requireBoundPath(fileByRole, `lane:${expected.lane}.typescript.glue`, ts?.glue, failures);
    requireBoundPath(fileByRole, `lane:${expected.lane}.typescript.package`, typeof packageRoot === 'string' ? join(packageRoot, 'typescript', 'node_modules', ...expected.descriptor.package.split('/'), 'package.json') : null, failures);
    requireBoundPath(fileByRole, `lane:${expected.lane}.typescript.lock`, typeof packageRoot === 'string' ? join(packageRoot, 'typescript', 'package-lock.json') : null, failures);
    const native = laneExecutionValue(outputLane, 'cpp');
    requireEvidenceRole(fileByRole, `lane:${expected.lane}.native.executable`, failures);
    requireEvidenceRole(fileByRole, `lane:${expected.lane}.native.runtime`, failures);
    requireEvidenceRole(fileByRole, `lane:${expected.lane}.native.manifest`, failures);
    requireBoundPath(fileByRole, `lane:${expected.lane}.native.executable`, native?.executable, failures);
    requireBoundPath(fileByRole, `lane:${expected.lane}.native.runtime`, native?.nativeRuntime?.path, failures);
    requireBoundPath(fileByRole, `lane:${expected.lane}.native.manifest`, native?.materialized?.path, failures);
    for (const label of [...(expected.descriptor.requiredArtifacts ?? []), '@openfsn/ofsl-runtime tgz']) {
      if (!label.endsWith(' tgz')) continue;
      const artifactName = packageArtifactName(label.slice(0, -4));
      if (artifactName) requireEvidenceRole(fileByRole, `artifact:${artifactName}`, failures);
    }
  }
  const family = receipt.output?.familyCpp;
  if (!family || family.status !== 'pass' || evidence.familyCpp?.status !== family.status) failures.push('formal receipt familyCpp 输出与证据不一致');
  requireEvidenceRole(fileByRole, 'familyCpp.executable', failures);
  requireEvidenceRole(fileByRole, 'familyCpp.runtime', failures);
  requireEvidenceRole(fileByRole, 'familyCpp.manifest', failures);
  requireBoundPath(fileByRole, 'familyCpp.executable', family?.executable, failures);
  requireBoundPath(fileByRole, 'familyCpp.runtime', family?.nativeRuntime?.path, failures);
  requireBoundPath(fileByRole, 'familyCpp.manifest', family?.materialized?.path, failures);
  const server = outputByLane.get('server');
  const gateway = server?.gateway;
  const gatewayEvidence = evidence.gateway;
  const observations = gateway?.result?.observations;
  const requiredObservations = ['managementDenied', 'tokenDenied', 'sdkPermissionDeniedWithoutListener', 'quotaDenied', 'httpRoundTrip', 'resourcesReclaimed'];
  if (!gateway || requiredObservations.some((key) => observations?.[key] !== true)) failures.push('formal receipt output Gateway observations 不完整');
  if (!gatewayEvidence || requiredObservations.some((key) => gatewayEvidence.observations?.[key] !== true)) failures.push('formal receipt Gateway evidence observations 不完整');
  if (gateway) {
    requireEvidenceRole(fileByRole, 'gateway.dependencyArtifact', failures);
    requireEvidenceRole(fileByRole, 'gateway.lock', failures);
    requireBoundPath(fileByRole, 'gateway.dependencyArtifact', gateway.dependency?.artifactPath, failures);
    requireBoundPath(fileByRole, 'gateway.lock', typeof gateway.runRoot === 'string' ? join(gateway.runRoot, 'package-lock.json') : null, failures);
    if (!Array.isArray(gateway.artifacts) || gateway.artifacts.length === 0) failures.push('formal receipt Gateway artifacts 缺失');
    if (!Array.isArray(gateway.packages) || gateway.packages.length === 0) failures.push('formal receipt Gateway packages 缺失');
    for (const artifact of gateway.artifacts ?? []) {
      requireEvidenceRole(fileByRole, `gateway.artifact:${artifact.path}`, failures);
      requireBoundPath(fileByRole, `gateway.artifact:${artifact.path}`, artifact.path, failures);
    }
    for (const packageEntry of gateway.packages ?? []) {
      const packagePath = typeof gateway.runRoot === 'string' ? join(gateway.runRoot, 'node_modules', ...packageEntry.name.split('/'), 'package.json') : null;
      requireEvidenceRole(fileByRole, `gateway.package:${packageEntry.name}`, failures);
      requireBoundPath(fileByRole, `gateway.package:${packageEntry.name}`, packagePath, failures);
    }
    for (const relativePath of Object.keys(gateway.dependency?.files ?? {})) {
      const dependencyPath = typeof gateway.runRoot === 'string' ? join(gateway.runRoot, 'node_modules', ...gateway.dependency.name.split('/'), relativePath) : null;
      requireEvidenceRole(fileByRole, `gateway.dependencyFile:${relativePath}`, failures);
      requireBoundPath(fileByRole, `gateway.dependencyFile:${relativePath}`, dependencyPath, failures);
    }
  }
}

function verifySemanticEvidence(receipt, failures) {
  const evidence = receipt.evidence;
  if (!evidence || typeof evidence !== 'object') {
    failures.push('执行证据缺失');
    return;
  }
  if (evidence.source?.head !== receipt.sourceHead || evidence.source?.object !== 'commit') failures.push('source HEAD 证据不一致');
  try {
    if (git(['rev-parse', 'HEAD']) !== receipt.sourceHead) failures.push('source HEAD 已漂移');
    if (git(['cat-file', '-t', `${receipt.sourceHead}^{commit}`]) !== 'commit') failures.push('source HEAD 不是可验证 git commit');
  } catch (error) {
    failures.push(`source HEAD git 对象读回失败：${error instanceof Error ? error.message : String(error)}`);
  }
  for (const entry of evidence.files ?? []) verifyEvidenceFile(entry, failures);
  if (!Array.isArray(evidence.files)) failures.push('文件证据集合缺失');
  const fileByRole = new Map();
  for (const entry of evidence.files ?? []) {
    if (fileByRole.has(entry.role)) failures.push(`文件证据 role 重复：${entry.role}`);
    fileByRole.set(entry.role, entry);
  }
  const canonical = canonicalRequiredCases(failures);
  const dependency = evidence.gateway?.dependency;
  if (dependency) {
    if (!headPattern.test(dependency.sourceCommit ?? '')) failures.push('Gateway dependency source commit 缺失');
    if (fileByRole.get('gateway.dependencyArtifact')?.sha256 !== dependency.sha256) failures.push('Gateway dependency artifact 摘要未绑定');
    for (const [relativePath, expected] of Object.entries(dependency.files ?? {})) {
      if (fileByRole.get(`gateway.dependencyFile:${relativePath}`)?.sha256 !== expected) failures.push(`Gateway dependency 文件摘要未绑定：${relativePath}`);
    }
  }
  for (const artifact of evidence.gateway?.artifacts ?? []) {
    if (fileByRole.get(`gateway.artifact:${artifact.path}`)?.sha256 !== artifact.sha256) failures.push(`Gateway artifact 摘要未绑定：${artifact.path}`);
  }
  for (const packageEntry of evidence.gateway?.packages ?? []) {
    if (fileByRole.get(`gateway.package:${packageEntry.name}`)?.sha256 !== packageEntry.manifestSha256) failures.push(`Gateway 安装包摘要未绑定：${packageEntry.name}`);
  }
  if (evidence.gateway?.lockSha256 && fileByRole.get('gateway.lock')?.sha256 !== evidence.gateway.lockSha256) failures.push('Gateway package-lock 摘要未绑定');
  verifyRequiredCases(evidence, failures, !receipt.diagnostic, canonical);
  if (!receipt.diagnostic && evidence.missing?.length) failures.push(`正式回执存在缺失证据：${evidence.missing.join('; ')}`);
  if (!receipt.diagnostic) {
    const expected = ['capability', 'dns', 'tcp', 'udp', 'http', 'websocket', 'server'];
    const observed = (evidence.lanes ?? []).map((item) => item.lane);
    if (JSON.stringify(observed) !== JSON.stringify(expected)) failures.push('正式回执未完整包含七条 lane');
    if ((evidence.lanes ?? []).some((item) => item.status !== 'pass')) failures.push('正式回执存在未通过 lane');
    if (evidence.familyCpp?.status !== 'pass') failures.push('正式回执缺少通过的 familyCpp');
    const observations = evidence.gateway?.observations;
    const requiredObservations = ['managementDenied', 'tokenDenied', 'sdkPermissionDeniedWithoutListener', 'quotaDenied', 'httpRoundTrip', 'resourcesReclaimed'];
    if (!observations || requiredObservations.some((key) => observations[key] !== true)) failures.push('Gateway 六项 observations 未全部为 true');
    verifyFormalCrossBinding(receipt, evidence, canonical, fileByRole, failures);
  }
}

export function preflightFamilyRunReceipt(directory, args, { diagnostic = false } = {}) {
  const path = safePath(resolve(root, directory, 'family.json'));
  safePath(`${path}.sha256.json`);
  if (existsSync(path) || existsSync(`${path}.sha256.json`)) throw new Error('receipt 已存在，拒绝覆盖');
  const inReports = relative(root, path).startsWith(`reports${sep}`);
  const worktreeStatus = git(['status', '--porcelain=v1', '--untracked-files=all']);
  if (inReports && (diagnostic || worktreeStatus)) throw new Error('reports receipt 必须来自完整真实入口及 clean source');
  if (inReports && args.some((arg) => arg === '--ts-only' || arg === '--cpp-only')) throw new Error('reports receipt 禁止用单宿主诊断代替完整消费');
  return { path, worktreeStatus };
}

export function writeFamilyRunReceipt(directory, output, args, { diagnostic = false } = {}) {
  assertReleaseVersion(output.version);
  const { path, worktreeStatus } = preflightFamilyRunReceipt(directory, args, { diagnostic });
  const payload = {
    schema: type, claim: 'consumer-execution-only', candidate: false,
    diagnostic, version: output.version, status: output.status,
    sourceHead: git(['rev-parse', 'HEAD']), worktreeStatus,
    command: [process.execPath, 'scripts/examples/network-v2/run-family-consumers.mjs', ...args],
    exitCode: output.status === 'pass' ? 0 : output.status === 'blocked' ? 3 : 1,
    output, evidence: collectFamilyEvidence(output, output.version),
  };
  const receipt = { ...payload, receiptDigest: calculateReceiptDigest(payload) };
  if (!diagnostic) {
    const failures = [];
    verifySemanticEvidence(receipt, failures);
    if (failures.length) throw new Error(`正式 receipt 证据不完整：${failures.join('; ')}`);
  }
  writeCanonicalJson(relative(root, path), receipt, { exclusive: true });
  writeCanonicalJson(relative(root, `${path}.sha256.json`), { file: 'family.json', sha256: digest(readFileSync(path)) }, { exclusive: true });
  return path;
}

export function verifyFamilyRunReceipt(value) {
  const path = safePath(value);
  safePath(`${path}.sha256.json`);
  const inReports = relative(root, path).startsWith(`reports${sep}`);
  const raw = readFileSync(path);
  const expected = JSON.parse(readFileSync(`${path}.sha256.json`, 'utf8'));
  if (expected.file !== 'family.json' || digest(raw) !== expected.sha256) throw new Error('receipt 校验失败：原始字节摘要不匹配');
  const receipt = JSON.parse(raw.toString('utf8'));
  const failures = receiptDigestFailures(receipt);
  if (receipt.schema !== type || receipt.candidate !== false || receipt.claim !== 'consumer-execution-only') failures.push('执行回执类型错误');
  if (!['pass', 'fail', 'blocked'].includes(receipt.status) || receipt.output?.status !== receipt.status) failures.push('执行状态不一致');
  if (!headPattern.test(receipt.sourceHead ?? '')) failures.push('source HEAD缺失');
  assertReleaseVersion(receipt.version);
  if (receipt.output?.version !== receipt.version) failures.push('版本不一致');
  const expectedExitCode = receipt.status === 'pass' ? 0 : receipt.status === 'blocked' ? 3 : 1;
  if (receipt.exitCode !== expectedExitCode) failures.push('退出码不一致');
  if (typeof receipt.diagnostic !== 'boolean' || typeof receipt.worktreeStatus !== 'string') failures.push('来源诊断字段缺失');
  if (inReports && receipt.diagnostic) failures.push('diagnostic receipt 禁止写入 reports');
  if (inReports && receipt.worktreeStatus !== '') failures.push('正式 reports receipt 的 source 必须 clean');
  if (inReports) {
    try {
      if (readReportsWorktreeStatus(path) !== '') failures.push('正式 reports receipt 读回时当前 source 已 dirty');
    } catch (error) {
      failures.push(`正式 reports receipt 无法读回当前 source 状态：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  verifySemanticEvidence(receipt, failures);
  if (failures.length) throw new Error(`receipt 校验失败：${failures.join('; ')}`);
  return { status: 'pass', receiptPath: path, candidate: false, claim: receipt.claim, executionStatus: receipt.status, receipt };
}
