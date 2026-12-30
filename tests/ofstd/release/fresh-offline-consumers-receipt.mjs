import { assertReleaseVersion, sha256OfCanonicalJson, sha256OfFile } from '../../../scripts/release/lib/release-utils.mjs';
import { existsSync, lstatSync, readFileSync, statSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { validateMaterializationRoots } from '../../../scripts/fs/materialization-roots.mjs';
import { assertReleaseOutputLayoutMode, resolveReleaseOutputLayout } from '../../../scripts/release/lib/ofsl-release-layout.mjs';
import { validateFreshOfflineObservation, validateFreshOfflinePackageMetadata } from './fresh-offline-consumers-model.mjs';
import { findOfslPackage, loadOfslPackagePlan, ofslNpmDependencies } from '../../../scripts/lib/ofsl-package-plan-loader.mjs';
import { calculateReceiptDigest, receiptDigestFailures, RECEIPT_STATUS_GO, RECEIPT_TYPES } from '../../../scripts/release/lib/receipt-contract.mjs';

export const FRESH_OFFLINE_RECEIPT_STATUS = 'FRESH_OFFLINE_CONSUMER_RECEIPT';

export function splitFreshOfflineCandidateArgs(argv, root) {
  const candidateFlags = new Map([
    ['--candidate-id', 'candidateId'],
    ['--expected-commit', 'expectedCommit'],
    ['--output-root', 'outputRoot'],
    ['--artifact-root', 'artifactRoot'],
    ['--receipt-output', 'receiptOutput'],
    ['--mode', 'mode'],
  ]);
  const values = {};
  const standardArgs = [];
  let candidateSeen = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const equalIndex = arg.indexOf('=');
    const flag = equalIndex === -1 ? arg : arg.slice(0, equalIndex);
    const key = candidateFlags.get(flag);
    if (!key) {
      standardArgs.push(arg);
      continue;
    }
    candidateSeen = true;
    values[key] = equalIndex === -1 ? (argv[++index] ?? null) : arg.slice(equalIndex + 1);
  }
  if (!candidateSeen) return { standardArgs, candidate: null };
  if (values.mode === 'release') {
    if (!values.candidateId || !values.outputRoot || values.expectedCommit || values.artifactRoot || values.receiptOutput
        || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(values.candidateId)) {
      throw new Error('普通 release fresh 必须绑定 outputRoot 与 candidateId，禁止注入候选或 receipt');
    }
    return { standardArgs, candidate: null, formal: { formalBinding: { candidateId: values.candidateId, outputRoot: resolve(root, values.outputRoot) } } };
  }
  if (values.mode) throw new Error('fresh/offline --mode 只接受 release');
  const required = ['candidateId', 'expectedCommit', 'outputRoot', 'artifactRoot', 'receiptOutput'];
  if (required.some((key) => !values[key])) throw new Error('candidate fresh/offline 必须同时绑定 candidateId、commit、outputRoot、artifactRoot 与 receiptOutput');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(values.candidateId)) throw new Error('candidate fresh/offline candidateId 格式无效');
  if (!/^[0-9a-f]{40}$/u.test(values.expectedCommit) || /^0{40}$/u.test(values.expectedCommit)) throw new Error('candidate fresh/offline expected commit 无效');
  return {
    standardArgs,
    candidate: {
      artifactRoot: resolve(root, values.artifactRoot),
      candidateBinding: {
        candidateId: values.candidateId,
        sourceCommit: values.expectedCommit,
        outputRoot: resolve(root, values.outputRoot),
      },
      receiptOutput: resolve(root, values.receiptOutput),
    },
  };
}

export function buildFreshOfflineCommands(version = '1.0.0', deliveryRoot, { artifactRoot = null, candidateBinding = null, formalBinding = null } = {}) {
  if (typeof deliveryRoot !== 'string' || deliveryRoot.length === 0) throw new Error('fresh/offline formal lane 必须显式指定 --delivery-root');
  const packageArgs = ['--version', version, '--module', 'ofstd', '--delivery-root', deliveryRoot];
  if (candidateBinding) packageArgs.push(
    '--artifact-root', resolve(artifactRoot),
    '--reuse-candidate-artifacts',
    '--candidate-id', candidateBinding.candidateId,
    '--expected-commit', candidateBinding.sourceCommit,
    '--output-root', resolve(candidateBinding.outputRoot),
  );
  if (candidateBinding && formalBinding) throw new Error('普通 release 与 candidate fresh 路径互斥');
  if (formalBinding) {
    if (!artifactRoot) throw new Error('普通 release fresh 必须绑定 artifactRoot');
    packageArgs.push('--mode', 'release', '--output-root', resolve(formalBinding.outputRoot), '--candidate-id', formalBinding.candidateId,
      '--receipt-output', resolve(formalBinding.outputRoot, 'reports', 'release', version, 'fresh-sdk-package-receipt.json'));
  }
  return [
    { id: candidateBinding ? 'sdk-package-candidate-readback' : formalBinding ? 'sdk-package-formal-readback' : 'sdk-package-materialization', script: 'tests/ofstd/release/check-sdk-packages.mjs', args: packageArgs },
    { id: 'existing-independent-install', script: 'tests/build/check-independent-install.mjs', args: ['--version', version, '--module', 'ofstd', ...(candidateBinding || formalBinding ? ['--artifact-root', resolve(artifactRoot)] : [])] },
    { id: 'existing-consumer-manifest', script: 'tests/ofstd/consumer/check-fresh-offline.mjs', args: candidateBinding || formalBinding
      ? ['--release-version', version, '--artifact-root', resolve(artifactRoot), '--delivery-root', resolve(deliveryRoot)]
      : ['--release-version', version, '--delivery-root', deliveryRoot] },
  ];
}

export function buildFreshOfflineCandidateBinding({ root, version, candidateBinding, artifactRoot, deliveryRoot, receiptOutput, layout = null, environment = process.env }) {
  const outputRoot = resolve(candidateBinding.outputRoot ?? '');
  const selectedLayout = resolveReleaseOutputLayout({
    sourceRoot: root,
    outputRoot,
    layout,
    args: ['--mode', 'release', '--candidate-id', candidateBinding.candidateId],
    environment,
  });
  assertReleaseOutputLayoutMode(selectedLayout, { mode: 'release', candidateId: candidateBinding.candidateId });
  const expectedArtifactRoot = resolve(selectedLayout.paths.packages);
  const expectedDeliveryRoot = resolve(selectedLayout.paths.sdk, 'modules', 'ofstd');
  const expectedReceiptOutput = resolve(outputRoot, 'reports', 'release', version, 'ofstd-fresh-offline-consumers-receipt.json');
  if (!candidateBinding.candidateId || !/^[0-9a-f]{40}$/u.test(candidateBinding.sourceCommit ?? '') || /^0{40}$/u.test(candidateBinding.sourceCommit ?? '')) {
    throw new Error('candidate fresh/offline binding candidateId/sourceCommit 无效');
  }
  validateMaterializationRoots(outputRoot, root);
  if (!sameFilesystemPath(expectedArtifactRoot, artifactRoot)) throw new Error('candidate fresh/offline artifactRoot 必须绑定布局 packages 目录');
  if (!sameFilesystemPath(expectedDeliveryRoot, deliveryRoot)) throw new Error('candidate fresh/offline deliveryRoot 必须绑定布局 sdk/modules/ofstd 目录');
  if (!receiptOutput || relative(expectedReceiptOutput, resolve(receiptOutput)) !== '') {
    throw new Error('candidate fresh/offline receiptOutput 必须位于 outputRoot/reports/release/<version>');
  }
  return {
    candidateId: candidateBinding.candidateId,
    sourceCommit: candidateBinding.sourceCommit,
    outputRoot: relative(root, outputRoot).replaceAll(sep, '/'),
    artifactRoot: relative(root, expectedArtifactRoot).replaceAll(sep, '/'),
    deliveryRoot: relative(root, expectedDeliveryRoot).replaceAll(sep, '/'),
  };
}

export function buildFreshOfflineFormalBinding({ root, version, formalBinding, sourceCommit, artifactRoot, deliveryRoot, layout, environment = process.env }) {
  if (!formalBinding?.candidateId || !/^[0-9a-f]{40}$/u.test(sourceCommit ?? '') || /^0{40}$/u.test(sourceCommit ?? '')) throw new Error('普通 release fresh 缺少 layout/source commit');
  const outputRoot = resolve(formalBinding.outputRoot ?? '');
  const selected = resolveReleaseOutputLayout({ sourceRoot: root, outputRoot, layout,
    args: ['--mode', 'release', '--candidate-id', formalBinding.candidateId], environment });
  assertReleaseOutputLayoutMode(selected, { mode: 'release', candidateId: formalBinding.candidateId });
  validateMaterializationRoots(outputRoot, root);
  if (relative(resolve(root), outputRoot) === '' || selected.paths.version !== version) throw new Error('普通 release fresh 必须绑定独立 outputRoot 和当前 version');
  if (!sameFilesystemPath(resolve(selected.paths.packages), artifactRoot)) throw new Error('普通 release fresh artifactRoot 与 layout 不一致');
  if (!sameFilesystemPath(resolve(selected.paths.sdk, 'modules', 'ofstd'), deliveryRoot)) throw new Error('普通 release fresh deliveryRoot 与 layout 不一致');
  return {
    candidateId: formalBinding.candidateId, sourceCommit,
    outputRoot: relative(root, outputRoot).replaceAll(sep, '/'),
    artifactRoot: relative(root, artifactRoot).replaceAll(sep, '/'),
    deliveryRoot: relative(root, deliveryRoot).replaceAll(sep, '/'),
  };
}

export function writeFormalFreshOfflineReceipt({ root, receiptOutput, receipt, writeReceipt, expectedVersion, expectedCommit, expectedSourceLayout, artifactRoot, deliveryRoot, layout }) {
  const relativePath = relative(root, resolve(receiptOutput)).replaceAll(sep, '/');
  writeReceipt(relativePath, receipt, { rootDir: root, exclusive: true });
  const readback = JSON.parse(readFileSync(receiptOutput, 'utf8'));
  const failures = verifyFreshOfflineConsumerReceipt({
    receipt: readback, expectedVersion, expectedModule: 'ofstd', expectedCommit,
    expectedSourceLayout, root, artifactRoot, deliveryRoot, layout,
  });
  return { receipt: readback, failures };
}

export function writeCandidateFreshOfflineReceipt({ root, receiptOutput, receipt, writeReceipt, expectedVersion, expectedCommit, expectedCandidateBinding, artifactRoot, deliveryRoot, layout = null, legacyRootReadback = false }) {
  const relativePath = relative(root, resolve(receiptOutput)).replaceAll(sep, '/');
  writeReceipt(relativePath, receipt, { rootDir: root, exclusive: true });
  const readback = JSON.parse(readFileSync(receiptOutput, 'utf8'));
  const failures = verifyFreshOfflineConsumerReceipt({
    receipt: readback,
    expectedVersion,
    expectedModule: 'ofstd',
    expectedCommit,
    expectedCandidateBinding,
    root,
    artifactRoot,
    deliveryRoot,
    layout,
    legacyRootReadback,
  });
  return { receipt: readback, failures };
}

export function parseFreshOfflineArgs(argv = [], root) {
  const { standardArgs, candidate, formal } = splitFreshOfflineCandidateArgs(argv, root);
  let version = null;
  let moduleName = null;
  let deliveryRoot = null;
  for (let index = 0; index < standardArgs.length; index += 1) {
    const arg = standardArgs[index];
    if (/^--(?:skip|quick|fast|include-frozen)(?:=|$)/i.test(arg)) throw new Error(`正式 fresh/offline lane 禁止 bypass 参数：${arg}`);
    if (arg === '--version') version = standardArgs[++index] ?? null;
    else if (arg.startsWith('--version=')) version = arg.slice('--version='.length);
    else if (arg === '--module') moduleName = standardArgs[++index] ?? null;
    else if (arg.startsWith('--module=')) moduleName = arg.slice('--module='.length);
    else if (arg === '--delivery-root') deliveryRoot = standardArgs[++index] ?? null;
    else if (arg.startsWith('--delivery-root=')) deliveryRoot = arg.slice('--delivery-root='.length);
    else if (arg === '--help' || arg === '-h') return { help: true };
    else throw new Error(`未知参数：${arg}`);
  }
  try {
    assertReleaseVersion(version);
  } catch {
    throw new Error('唯一正式入口要求 --version <semver> --module ofstd');
  }
  if (moduleName !== 'ofstd' || !deliveryRoot || deliveryRoot.startsWith('--')) {
    throw new Error('唯一正式入口要求 --version <semver> --module ofstd --delivery-root <dir>');
  }
  const parsed = { version, moduleName, deliveryRoot: resolve(root, deliveryRoot), help: false };
  return candidate ? Object.assign(parsed, candidate) : formal ? Object.assign(parsed, formal) : parsed;
}

export function receiptEvidencePayload(receipt) {
  return {
    targets: receipt.targets,
    surfaces: receipt.surfaces,
    nativeSurfaceSmoke: receipt.nativeSurfaceSmoke,
    packages: receipt.packages,
    smoke: receipt.smoke,
    scans: receipt.scans,
  };
}

export function receiptDigestPayload(receipt) {
  const {
    packageArtifactDigest: ignoredPackageArtifactDigest,
    deliveryArtifactDigest: ignoredDeliveryArtifactDigest,
    evidenceDigest: ignoredEvidenceDigest,
    receiptPayloadDigest: ignoredReceiptPayloadDigest,
    receiptDigest: ignoredReceiptDigest,
    ...payload
  } = receipt;
  return payload;
}

export function calculateFreshOfflineReceiptDigests(receipt) {
  const packageArtifacts = [...(receipt.packageArtifacts ?? [])].sort((left, right) => String(left.name).localeCompare(String(right.name)));
  const deliveryFiles = [...(receipt.deliveryFiles ?? [])].sort((left, right) => String(left.path).localeCompare(String(right.path)));
  const digests = {
    packageArtifactDigest: sha256OfCanonicalJson(packageArtifacts),
    deliveryArtifactDigest: sha256OfCanonicalJson(deliveryFiles),
    evidenceDigest: sha256OfCanonicalJson(receiptEvidencePayload(receipt)),
    receiptPayloadDigest: sha256OfCanonicalJson(receiptDigestPayload(receipt)),
  };
  return { ...digests, receiptDigest: calculateReceiptDigest({ ...receipt, ...digests }) };
}

export function calculateExternalReceiptEvidence({ receipt, root = null, artifactRoot = null, deliveryRoot = null, layout = null, legacyRootReadback = false } = {}) {
  if (layout) assertReleaseOutputLayoutMode(layout, { mode: 'release' });
  const expectedArtifactRoot = layout ? layout.paths.packages : null;
  const expectedDeliveryRoot = layout ? resolve(layout.paths.sdk, 'modules', 'ofstd') : null;
  const resolvedArtifactRoot = expectedArtifactRoot ?? artifactRoot ?? (legacyRootReadback && root ? resolve(root, 'dist', '_artifacts') : null);
  const resolvedDeliveryRoot = expectedDeliveryRoot ?? deliveryRoot ?? (legacyRootReadback && root ? resolve(root, 'dist', 'sdk') : null);
  const failures = [];
  if (expectedArtifactRoot && artifactRoot && !sameFilesystemPath(expectedArtifactRoot, artifactRoot)) failures.push('candidate package artifactRoot 与布局不一致');
  if (expectedDeliveryRoot && deliveryRoot && !sameFilesystemPath(expectedDeliveryRoot, deliveryRoot)) failures.push('candidate deliveryRoot 与布局不一致');
  const packageArtifacts = scanExternalEntries(receipt?.packageArtifacts ?? [], resolvedArtifactRoot, 'sizeBytes', 'package artifact', failures);
  const deliveryFiles = scanExternalEntries(receipt?.deliveryFiles ?? [], resolvedDeliveryRoot, 'bytes', 'delivery file', failures);
  return {
    failures,
    packageArtifacts,
    deliveryFiles,
    packageArtifactDigest: sha256OfCanonicalJson(packageArtifacts),
    deliveryArtifactDigest: sha256OfCanonicalJson(deliveryFiles),
  };
}

function sameFilesystemPath(left, right) {
  if (typeof right !== 'string' || right.length === 0) return false;
  const normalize = (value) => resolve(value).replaceAll('\\', '/').replace(/\/$/u, '');
  const first = normalize(left);
  const second = normalize(right);
  return process.platform === 'win32'
    ? first.toLowerCase() === second.toLowerCase()
    : first === second;
}

function scanExternalEntries(entries, root, sizeField, label, failures) {
  if (!root) {
    failures.push(`${label} readback 缺少实际 root`);
    return [];
  }
  const rootPath = resolve(root);
  return [...entries].sort((left, right) => String(left.path).localeCompare(String(right.path))).map((entry) => {
    const file = resolve(rootPath, String(entry.path ?? ''));
    const filePath = file.toLowerCase();
    const rootPrefix = `${rootPath.toLowerCase()}${sep}`;
    if (filePath !== rootPath.toLowerCase() && !filePath.startsWith(rootPrefix)) {
      failures.push(`${label} 路径越界：${entry.path}`);
      return { ...entry };
    }
    if (!existsSync(file)) {
      failures.push(`${label} 磁盘文件缺失：${entry.path}`);
      return { ...entry };
    }
    const metadata = lstatSync(file);
    if (!metadata.isFile()) {
      failures.push(`${label} 磁盘条目不是普通文件：${entry.path}`);
      return { ...entry };
    }
    const actualSha256 = sha256OfFile(file);
    const actualSize = statSync(file).size;
    if (entry.sha256 !== actualSha256 || entry[sizeField] !== actualSize) {
      failures.push(`${label} 磁盘 sha256/size 与 receipt 不一致：${entry.path}`);
    }
    return { ...entry, sha256: actualSha256, [sizeField]: actualSize };
  });
}

export function receiptObservationProjection(receipt) {
  return {
    activeTargets: receipt?.activeTargets ?? [],
    targets: receipt?.targets ?? {},
    surfaces: Object.fromEntries((receipt?.surfaces ?? []).map((surface) => [surface.id, { status: surface.status }])),
    packages: receipt?.packages ?? [],
    paths: receipt?.paths ?? [],
    smoke: receipt?.smoke ?? {},
  };
}

export function verifyFreshOfflineConsumerReceipt({
  receipt,
  expectedVersion = null,
  expectedModule = null,
  expectedCommit = null,
  readGit = null,
  requirements = null,
  expectedObservation = null,
  expectedCommandResults = null,
  root = null,
  artifactRoot = null,
  deliveryRoot = null,
  layout = null,
  legacyRootReadback = false,
  expectedCandidateBinding = null,
  expectedSourceLayout = null,
  expectedExternalDigests = null,
  validateObservation = validateFreshOfflineObservation,
} = {}) {
  const failures = [];
  if (!receipt || receipt.receiptType !== RECEIPT_TYPES.fresh) failures.push('fresh/offline receiptType 无效');
  if (receipt?.status !== RECEIPT_STATUS_GO || receipt?.laneStatus !== FRESH_OFFLINE_RECEIPT_STATUS) failures.push('fresh/offline receipt status/laneStatus 无效');
  if (expectedVersion && receipt?.version !== expectedVersion) failures.push('fresh/offline receipt version 与 expected version 不一致');
  if (expectedModule && receipt?.module !== expectedModule) failures.push('fresh/offline receipt module 与 expected module 不一致');
  if (!receipt?.commit || receipt.commit !== receipt?.finalCommit) failures.push('fresh/offline receipt commit/finalCommit 不一致');
  if (receipt?.sourceWorktreeStatus !== '' || receipt?.finalWorktreeStatus !== '') failures.push('fresh/offline receipt source 必须 clean');
  failures.push(...receiptDigestFailures(receipt, { label: 'fresh/offline receipt' }));
  if (expectedCommit && receipt?.commit !== expectedCommit) failures.push('fresh/offline receipt 未绑定 expected clean commit');
  if (expectedCandidateBinding) {
    const actualBinding = receipt?.candidateBinding;
    if (!actualBinding || typeof actualBinding !== 'object' || Array.isArray(actualBinding)) {
      failures.push('fresh/offline receipt 缺少 candidate binding');
    } else {
      for (const key of ['candidateId', 'sourceCommit', 'outputRoot', 'artifactRoot', 'deliveryRoot']) {
        if (actualBinding[key] !== expectedCandidateBinding[key]) failures.push(`fresh/offline receipt candidate binding ${key} 与 expected 不一致`);
      }
      if (actualBinding.sourceCommit !== receipt?.commit) failures.push('fresh/offline receipt candidate binding sourceCommit 与 receipt commit 不一致');
    }
    const commands = new Map((Array.isArray(receipt?.commandResults) ? receipt.commandResults : []).map((command) => [command?.id, command]));
    for (const id of ['sdk-package-candidate-readback', 'existing-independent-install', 'existing-consumer-manifest']) {
      const command = commands.get(id);
      if (!command || command.exitCode !== 0) failures.push(`candidate fresh/offline receipt 缺少成功命令：${id}`);
    }
    const packageCommand = commands.get('sdk-package-candidate-readback');
    const independentCommand = commands.get('existing-independent-install');
    const consumerCommand = commands.get('existing-consumer-manifest');
    const artifactPath = root ? resolve(root, expectedCandidateBinding.artifactRoot) : expectedCandidateBinding.artifactRoot;
    const outputPath = root ? resolve(root, expectedCandidateBinding.outputRoot) : expectedCandidateBinding.outputRoot;
    const deliveryPath = root ? resolve(root, expectedCandidateBinding.deliveryRoot) : expectedCandidateBinding.deliveryRoot;
    const includesPair = (args, flag, value) => Array.isArray(args) && args.some((arg, index) => arg === flag && args[index + 1] === value);
    if (packageCommand) {
      if (packageCommand.script !== 'tests/ofstd/release/check-sdk-packages.mjs') failures.push('candidate fresh/offline SDK package 命令脚本无效');
      if (!packageCommand.args?.includes('--reuse-candidate-artifacts')) failures.push('candidate fresh/offline SDK package 命令未只读复用 candidate artifacts');
      for (const [flag, value] of [
        ['--candidate-id', expectedCandidateBinding.candidateId],
        ['--expected-commit', expectedCandidateBinding.sourceCommit],
        ['--output-root', outputPath],
        ['--artifact-root', artifactPath],
        ['--delivery-root', deliveryPath],
      ]) if (!includesPair(packageCommand.args, flag, value)) failures.push(`candidate fresh/offline SDK package 命令缺少绑定 ${flag}`);
    }
    if (independentCommand) {
      if (independentCommand.script !== 'tests/build/check-independent-install.mjs' || !includesPair(independentCommand.args, '--artifact-root', artifactPath)) {
        failures.push('candidate fresh/offline 独立安装未读取 candidate artifactRoot');
      }
    }
    if (consumerCommand) {
      if (consumerCommand.script !== 'tests/ofstd/consumer/check-fresh-offline.mjs'
        || !includesPair(consumerCommand.args, '--artifact-root', artifactPath)
        || !includesPair(consumerCommand.args, '--delivery-root', deliveryPath)) {
        failures.push('candidate fresh/offline consumer manifest 未读取同一 candidate artifactRoot/deliveryRoot');
      }
    }
  }
  if (expectedSourceLayout) {
    const binding = receipt?.sourceLayout;
    for (const key of ['candidateId', 'sourceCommit', 'outputRoot', 'artifactRoot', 'deliveryRoot']) {
      if (binding?.[key] !== expectedSourceLayout[key]) failures.push(`fresh/offline receipt sourceLayout ${key} 与 expected 不一致`);
    }
    if (binding?.sourceCommit !== receipt?.commit) failures.push('fresh/offline receipt sourceLayout 未绑定当前 commit');
    const commands = new Map((Array.isArray(receipt?.commandResults) ? receipt.commandResults : []).map((command) => [command?.id, command]));
    for (const id of ['sdk-package-formal-readback', 'existing-independent-install', 'existing-consumer-manifest']) {
      if (commands.get(id)?.exitCode !== 0) failures.push(`普通 release fresh 缺少成功命令：${id}`);
    }
    const packageCommand = commands.get('sdk-package-formal-readback');
    const outputPath = root ? resolve(root, expectedSourceLayout.outputRoot) : expectedSourceLayout.outputRoot;
    const artifactPath = root ? resolve(root, expectedSourceLayout.artifactRoot) : expectedSourceLayout.artifactRoot;
    const deliveryPath = root ? resolve(root, expectedSourceLayout.deliveryRoot) : expectedSourceLayout.deliveryRoot;
    const pair = (args, flag, value) => Array.isArray(args) && args.some((arg, index) => arg === flag && args[index + 1] === value);
    if (packageCommand?.script !== 'tests/ofstd/release/check-sdk-packages.mjs'
        || packageCommand.args?.includes('--reuse-candidate-artifacts')
        || !pair(packageCommand.args, '--mode', 'release')
        || !pair(packageCommand.args, '--candidate-id', expectedSourceLayout.candidateId)
        || !pair(packageCommand.args, '--output-root', outputPath)
        || !pair(packageCommand.args, '--delivery-root', deliveryPath)) failures.push('普通 release fresh 的 SDK 命令未绑定同一 layout');
    for (const id of ['existing-independent-install', 'existing-consumer-manifest']) {
      if (!pair(commands.get(id)?.args, '--artifact-root', artifactPath)) failures.push(`普通 release fresh 命令未绑定 artifactRoot：${id}`);
    }
    if (!pair(commands.get('existing-consumer-manifest')?.args, '--delivery-root', deliveryPath)) failures.push('普通 release fresh consumer 命令未绑定 deliveryRoot');
  }
  if (readGit) {
    const current = readGit();
    if (!current || current.commit !== receipt?.commit || current.status !== '') failures.push('fresh/offline receipt readback source commit/status 漂移');
  }
  const expected = calculateFreshOfflineReceiptDigests(receipt);
  for (const field of ['packageArtifactDigest', 'deliveryArtifactDigest', 'evidenceDigest', 'receiptPayloadDigest', 'receiptDigest']) {
    if (receipt?.[field] !== expected[field]) failures.push(`fresh/offline receipt ${field} 重算不一致`);
  }
  const observation = receiptObservationProjection(receipt);
  if (root) {
    try {
      const packagePlan = loadOfslPackagePlan({ rootDir: root });
      if (receipt?.version !== packagePlan.suiteVersion) failures.push('fresh/offline receipt suite version 未绑定 source config');
      const composition = findOfslPackage(packagePlan, 'composition:ofstd');
      const ids = new Set(['support:runtime', 'support:consumer-kit', composition.id]);
      for (const unit of composition.units) {
        const descriptor = packagePlan.packages[`unit:${unit}`];
        if (descriptor.publish) ids.add(descriptor.id);
      }
      const packageSpecs = [...ids].map((id) => {
        const descriptor = findOfslPackage(packagePlan, id);
        return { name: descriptor.name, version: descriptor.version, dependencies: ofslNpmDependencies(packagePlan, descriptor) };
      });
      failures.push(...validateFreshOfflinePackageMetadata(observation.packages, packageSpecs).map((failure) => `fresh/offline receipt source metadata：${failure}`));
    } catch (error) {
      failures.push(`fresh/offline receipt source metadata：${error.message}`);
    }
  }
  if (requirements) {
    failures.push(...validateObservation(observation, requirements).map((failure) => `fresh/offline receipt observation：${failure}`));
  }
  if (expectedObservation && sha256OfCanonicalJson(observation) !== sha256OfCanonicalJson(expectedObservation)) {
    failures.push('fresh/offline receipt observation projection 与写入前 canonical observation 不一致');
  }
  if (expectedCommandResults) {
    if (sha256OfCanonicalJson(receipt?.commandResults ?? []) !== sha256OfCanonicalJson(expectedCommandResults)) {
      failures.push('fresh/offline receipt commandResults 与写入前 canonical commandResults 不一致');
    }
    for (const command of receipt?.commandResults ?? []) {
      if (command.exitCode !== 0) failures.push(`fresh/offline receipt command 未成功：${command.id ?? 'unknown'}`);
    }
  }
  if (artifactRoot || deliveryRoot || layout || expectedExternalDigests) {
    const external = calculateExternalReceiptEvidence({ receipt, root, artifactRoot, deliveryRoot, layout, legacyRootReadback });
    failures.push(...external.failures.map((failure) => `fresh/offline receipt external evidence：${failure}`));
    if (receipt?.packageArtifactDigest !== external.packageArtifactDigest) failures.push('fresh/offline receipt packageArtifactDigest 与磁盘重扫不一致');
    if (receipt?.deliveryArtifactDigest !== external.deliveryArtifactDigest) failures.push('fresh/offline receipt deliveryArtifactDigest 与磁盘重扫不一致');
    if (expectedExternalDigests && (external.packageArtifactDigest !== expectedExternalDigests.packageArtifactDigest || external.deliveryArtifactDigest !== expectedExternalDigests.deliveryArtifactDigest)) {
      failures.push('fresh/offline receipt external digest 与写入前 root evidence 不一致');
    }
  }
  return [...new Set(failures)];
}
