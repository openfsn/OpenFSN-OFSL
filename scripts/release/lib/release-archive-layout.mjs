// 正式归档从原 candidate 证据恢复 F 内输出布局，禁止读取历史 Source 工作副本。
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';

import { resolveHistoricalOfslOutputLayout } from '../../lib/ofsl-output-layout.mjs';
import { resolveReleaseArtifactPath, resolveReleaseOutputLayout } from './ofsl-release-layout.mjs';
import { assertRegularFilePath, runReleaseProcess, sha256OfCanonicalJson } from './release-utils.mjs';
import { releaseGitEnvironment } from './release-git-environment.mjs';
import { calculateReceiptDigest, receiptContractFailures, receiptDigestFailures } from './receipt-contract.mjs';
import { bindFormalGateReceipt, validateFormalGateReceipt } from './formal-gate-receipt.mjs';
import { calculateExternalReceiptEvidence } from '../../../tests/ofstd/release/fresh-offline-consumers-receipt.mjs';

export const V2_ARCHIVE_PLANS = Object.freeze([
  'docs/_tooling/plan/0042-v2-public-naming-freeze-optimization-plan.md',
  'docs/_tooling/plan/0045-plan0042-batched-closure-goal-plan.md',
  'docs/_tooling/plan/0046-openfsn-ecosystem-config-version-artifact-plan.md',
]);
export const V2_ARCHIVE_DOCUMENTS = Object.freeze([...V2_ARCHIVE_PLANS,
  'docs/development/README.md', 'docs/root/log/0000-index-log.md', 'docs/root/progress/0000-index-progress.md']);

function readArchiveDocOperation(rootDir, path, commit = null) {
  if (!/^\.openfsn\/aiaudit\/doc-ops\/docop_[A-Za-z0-9_-]+\.json$/u.test(path)) return null;
  const value = commit ? JSON.parse(gitArchiveBytes(rootDir, commit, path).toString('utf8')) : rawInput(rootDir, path).value;
  if (value.operation !== 'doc.update.apply' || value.phase !== 'apply' || !V2_ARCHIVE_DOCUMENTS.includes(value.file)
    || path !== `.openfsn/aiaudit/doc-ops/${value.opId}.json`
    || !/^sha256:[0-9a-f]{64}$/u.test(value.beforeHash ?? '') || !/^sha256:[0-9a-f]{64}$/u.test(value.afterHash ?? '')
    || value.previewHash !== value.afterHash || !value.sessionId || value.command?.sessionId !== value.sessionId
    || value.command?.phase !== 'apply' || !value.engineSnapshot?.engineVersion) throw new Error(`archive 官方 doc-op 目标或字节合同无效：${path}`);
  return value;
}

export function isAllowedArchiveDocOperation(rootDir, path) {
  return Boolean(readArchiveDocOperation(rootDir, path));
}

function gitArchiveBytes(rootDir, commit, path) {
  const result = runReleaseProcess('git', ['show', `${commit}:${path}`], {
    cwd: rootDir, env: releaseGitEnvironment(), encoding: null, timeout: 30_000, maxBuffer: 16 * 1024 * 1024,
  });
  if (result.status !== 0 || result.error) throw new Error(`archive doc-op 无法读取 Git 原字节：${path}`);
  return result.stdout;
}

export function verifyArchiveDocOperationChains({ rootDir, sourceCommit, archiveCommit, paths, documents = V2_ARCHIVE_DOCUMENTS }) {
  if (documents.some((path) => !V2_ARCHIVE_DOCUMENTS.includes(path))) throw new Error('archive doc-op 文档超出受管白名单');
  const operations = paths.map((path) => ({ path, value: readArchiveDocOperation(rootDir, path, archiveCommit) })).filter((item) => item.value);
  for (const { path } of operations) {
    const tree = runReleaseProcess('git', ['ls-tree', archiveCommit, '--', path], {
      cwd: rootDir, env: releaseGitEnvironment(), timeout: 30_000,
    });
    if (tree.status !== 0 || !/^(?:100644|100755) blob /u.test(tree.stdout)) throw new Error(`archive doc-op 必须为 Git 普通文件：${path}`);
  }
  const rawGitDigest = (commit, path) => `sha256:${createHash('sha256').update(gitArchiveBytes(rootDir, commit, path)).digest('hex')}`;
  for (const target of documents) {
    const chain = operations.filter((item) => item.value.file === target);
    let current = rawGitDigest(sourceCommit, target);
    const expected = rawGitDigest(archiveCommit, target);
    while (chain.length) {
      const next = chain.filter((item) => item.value.beforeHash === current);
      if (next.length !== 1) throw new Error(`archive doc-op 缺少唯一连续的 before/after 链：${target}`);
      current = next[0].value.afterHash;
      chain.splice(chain.indexOf(next[0]), 1);
    }
    if (current !== expected) throw new Error(`archive doc-op 未覆盖 S→F 原始字节：${target}`);
  }
}

export function candidateArchiveInputPaths(version) {
  const prefix = `reports/release/${version}`;
  return {
    candidateManifest: `${prefix}/candidate-manifest.json`,
    finalReceipt: `${prefix}/final-receipt.json`,
    finalRawReceipt: `${prefix}/final-raw-receipt.json`,
    sdkReceipt: `${prefix}/formal-gates/active-sdk/receipt.json`,
    freshReceipt: `${prefix}/ofstd-fresh-offline-consumers-receipt.json`,
  };
}

function rawInput(rootDir, path) {
  assertRegularFilePath(path, { rootDir });
  const bytes = readFileSync(resolve(rootDir, path));
  return { value: JSON.parse(bytes.toString('utf8')), sha256: createHash('sha256').update(bytes).digest('hex'), sizeBytes: bytes.length };
}

function safeRelative(path) {
  return typeof path === 'string' && path.length > 0 && !isAbsolute(path) && !/^[A-Za-z]:/u.test(path)
    && !path.includes('\\') && path.split('/').every((part) => part && part !== '.' && part !== '..');
}

export function isSafeSourceOutputRoot(path) {
  return path === '.' || safeRelative(path);
}

export function createCandidateArchiveBinding({ rootDir, version }) {
  if (version !== '2.0.0') throw new Error('candidate archive 仅适用 2.0.0 归档合同');
  const paths = candidateArchiveInputPaths(version);
  const values = Object.fromEntries(Object.entries(paths).map(([key, path]) => [key, rawInput(rootDir, path)]));
  return {
    mode: 'release',
    candidateId: values.candidateManifest.value.candidateId,
    outputRoot: '.',
    sourceOutputRoot: values.finalRawReceipt.value.sourceBinding?.outputRoot,
    inputs: Object.fromEntries(Object.entries(paths).map(([key, path]) => [key, { path, sha256: values[key].sha256 }])),
  };
}

export function readCandidateArchiveLayout({ rootDir, version, sourceCommit, expectedSourceTree, archiveBinding, auditReport }) {
  if (version !== '2.0.0') {
    if (archiveBinding) throw new Error('旧 release lane 不得声明 candidateArchive');
    return null;
  }
  if (!archiveBinding || archiveBinding.mode !== 'release' || archiveBinding.outputRoot !== '.') throw new Error('v2 archive 必须显式绑定 F 本地 release 输出布局');
  if (!safeRelative(archiveBinding.sourceOutputRoot)) throw new Error('candidate archive sourceOutputRoot 必须为安全相对路径');
  const paths = candidateArchiveInputPaths(version);
  const values = {};
  for (const [key, path] of Object.entries(paths)) {
    const declared = archiveBinding.inputs?.[key];
    if (declared?.path !== path) throw new Error(`candidate archive ${key} 路径不符合版本归档合同`);
    values[key] = rawInput(rootDir, path);
    if (declared.sha256 !== values[key].sha256) throw new Error(`candidate archive ${key} 原始字节摘要不一致`);
  }
  const candidate = values.candidateManifest.value;
  const final = values.finalReceipt.value;
  const raw = values.finalRawReceipt.value;
  const sdk = values.sdkReceipt.value;
  const fresh = values.freshReceipt.value;
  const candidateId = archiveBinding.candidateId;
  if (!/^[0-9a-f]{64}$/u.test(expectedSourceTree ?? '') || candidate.sourceTreeDigest !== expectedSourceTree
    || final.sourceTreeDigest !== expectedSourceTree || raw.sourceBinding?.sourceTreeDigest !== expectedSourceTree) throw new Error('candidate archive sourceTreeDigest 未绑定 source S 的权威 tree');
  if (candidate.status !== 'final-green' || candidate.sourceCommit !== sourceCommit || candidate.candidateId !== candidateId) throw new Error('candidate archive manifest 未绑定同一 FINAL_GREEN/source/candidate');
  if (final.status !== 'final-green' || final.sourceCommit !== sourceCommit || final.candidateId !== candidateId || final.releaseVersion !== version) throw new Error('candidate archive final receipt 未绑定同一版本/source/candidate');
  const { manifestDigest, ...candidatePayload } = candidate;
  if (manifestDigest !== sha256OfCanonicalJson(candidatePayload) || final.receiptDigest !== calculateReceiptDigest(final)
    || candidate.receipts?.finalReceipt?.receiptDigest !== final.receiptDigest) throw new Error('candidate archive final/manifest 原摘要链不一致');
  if (candidate.version !== version || candidate.releaseVersion !== version || candidate.againstVersion !== '0.8.0'
    || candidate.candidateInputs?.againstVersion !== candidate.againstVersion || candidate.candidateInputs?.candidateId !== candidateId
    || candidate.candidateInputs?.cutoverDigest !== candidate.cutoverDigest || final.cutoverDigest !== candidate.cutoverDigest) throw new Error('candidate archive baseline/cutover 冻结身份不一致');
  for (const [name, reference] of [['cutover-ready-receipt', 'cutoverReadyReceipt'], ['cutover-receipt', 'cutoverReceipt']]) {
    const grant = rawInput(rootDir, `reports/release/${version}/${name}.json`).value;
    if (grant.receiptDigest !== calculateReceiptDigest(grant) || grant.receiptDigest !== candidate.receipts?.[reference]?.receiptDigest
      || grant.releaseVersion !== version) throw new Error(`candidate archive ${name} 原授权摘要不一致`);
    const expectedStatus = name === 'cutover-receipt' ? 'cutover-applied' : 'cutover-ready';
    if (grant.status !== expectedStatus || (name === 'cutover-receipt' && grant.sourceCommit !== sourceCommit)) throw new Error(`candidate archive ${name} 状态或 source 授权不一致`);
    if (name === 'cutover-receipt' && grant.cutoverDigest !== candidate.cutoverDigest) throw new Error('candidate archive cutover 授权不属于当前候选');
  }
  const rawFailures = validateFormalGateReceipt(raw, { gateName: 'candidate-final-raw-readback', expectedCommit: sourceCommit, environment: {} });
  if (rawFailures.length) throw new Error(`candidate archive final raw receipt 无效：${rawFailures.join('；')}`);
  const original = raw.sourceBinding;
  if (original.releaseVersion !== version || original.candidateId !== candidateId || original.outputRoot !== archiveBinding.sourceOutputRoot || !isAbsolute(original.sourceRoot ?? '')) throw new Error('candidate archive final raw 的原输出/source/candidate 绑定不一致');
  for (const [key, bindingKey] of [['candidateManifest', 'finalManifest'], ['finalReceipt', 'finalReceipt']]) {
    if (original[bindingKey]?.sha256 !== values[key].sha256 || original[bindingKey]?.sizeBytes !== values[key].sizeBytes) throw new Error(`candidate archive ${key} 不等于 final raw 绑定的原输入字节`);
  }
  const sdkFailures = validateFormalGateReceipt(sdk, { gateName: 'active-sdk', expectedCommit: sourceCommit, environment: {} });
  if (sdkFailures.length) throw new Error(`candidate archive active-sdk receipt 无效：${sdkFailures.join('；')}`);
  const auditSdk = auditReport?.gates?.find((gate) => gate.name === 'active-sdk')?.receipt;
  const commonBinding = Object.fromEntries(['version', 'commit', 'worktreeStatus', 'artifactManifestDigest', 'configurationDigest', 'releaseBinding'].map((key) => [key, auditSdk?.[key]]));
  if (sha256OfCanonicalJson(auditSdk) !== sha256OfCanonicalJson(bindFormalGateReceipt(sdk, commonBinding))) throw new Error('candidate archive SDK receipt 与原 audit active-sdk 不一致');
  const freshFailures = [...receiptContractFailures(fresh, { type: 'fresh-offline-consumers-receipt', commit: sourceCommit }), ...receiptDigestFailures(fresh)];
  if (freshFailures.length || fresh.version !== version) throw new Error(`candidate archive fresh receipt 无效：${freshFailures.join('；')}`);
  const originalPrefix = `${archiveBinding.sourceOutputRoot}/dist/candidates/${version}/${candidateId}`;
  if (original.deliveryRoot !== `${originalPrefix}/sdk/modules/ofstd`
    || fresh.candidateBinding?.sourceCommit !== sourceCommit || fresh.candidateBinding?.candidateId !== candidateId
    || fresh.candidateBinding?.outputRoot !== archiveBinding.sourceOutputRoot
    || fresh.candidateBinding?.deliveryRoot !== original.deliveryRoot || fresh.candidateBinding?.artifactRoot !== `${originalPrefix}/_artifacts`) throw new Error('candidate archive fresh/raw 的原布局相对结构不一致');
  const layout = resolveReleaseOutputLayout({ sourceRoot: rootDir, outputRoot: rootDir,
    layout: resolveHistoricalOfslOutputLayout({ sourceRoot: rootDir, outputBaseRoot: rootDir, mode: 'release', candidateId }), environment: {} });
  const finalArtifacts = final.artifacts?.digestMap;
  if (!finalArtifacts || Array.isArray(finalArtifacts) || typeof finalArtifacts !== 'object' || Object.keys(finalArtifacts).length === 0
    || final.artifacts.aggregateDigest !== sha256OfCanonicalJson(finalArtifacts)) throw new Error('candidate archive FINAL artifact 集合或摘要无效');
  for (const [path, expected] of Object.entries(finalArtifacts)) {
    if (!safeRelative(path) || !/^[0-9a-f]{64}$/u.test(expected ?? '')) throw new Error('candidate archive FINAL artifact 路径或摘要无效');
    const physical = resolveReleaseArtifactPath(path, { sourceRoot: rootDir, layout });
    assertRegularFilePath(relative(rootDir, physical), { rootDir });
    if (createHash('sha256').update(readFileSync(physical)).digest('hex') !== expected) throw new Error(`candidate archive FINAL artifact 原始字节不一致：${path}`);
  }
  const deliveryRoot = resolve(layout.paths.sdk, 'modules/ofstd');
  for (const [entries, parent] of [[fresh.packageArtifacts, layout.paths.packages], [fresh.deliveryFiles, deliveryRoot]]) {
    if (!Array.isArray(entries) || entries.length === 0) throw new Error('candidate archive fresh 实物集合缺失');
    for (const entry of entries) {
      if (!safeRelative(entry.path)) throw new Error('candidate archive fresh 实物路径非法');
      assertRegularFilePath(relative(rootDir, resolve(parent, entry.path)), { rootDir });
    }
  }
  const external = calculateExternalReceiptEvidence({ receipt: fresh, root: rootDir, layout });
  if (external.failures.length || fresh.packageArtifactDigest !== external.packageArtifactDigest || fresh.deliveryArtifactDigest !== external.deliveryArtifactDigest) throw new Error(`candidate archive fresh 实物摘要无效：${external.failures.join('；')}`);
  const consumerPath = relative(rootDir, resolve(deliveryRoot, 'consumer/consumer-manifest.json')).replaceAll('\\', '/');
  assertRegularFilePath(consumerPath, { rootDir });
  return { layout, outputRoot: rootDir, deliveryRoot, consumerPath,
    sdkReceiptDigest: calculateReceiptDigest(sdk), freshReceiptDigest: calculateReceiptDigest(fresh),
    sourceRoot: original.sourceRoot, sourceOutputRoot: archiveBinding.sourceOutputRoot,
    archiveRelocation: { rootDir, sourceRoot: original.sourceRoot, sourceOutputRoot: archiveBinding.sourceOutputRoot, sourceCommit, layout } };
}
