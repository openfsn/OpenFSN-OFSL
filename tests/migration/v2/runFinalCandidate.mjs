import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import { writeFormalGateReceipt } from '../../../scripts/release/lib/formal-gate-receipt.mjs';
import {
  assertFinalCandidateRawReceiptAvailable,
  createFinalCandidateRawBinding,
  FINAL_CANDIDATE_RAW_GATE_NAME,
  readFinalCandidateRawReceipt,
} from '../../../scripts/release/lib/candidate-release-gates.mjs';
import { isValidSemVer, readRepositoryVersion } from '../../../scripts/lib/ofsl-contract-utils.mjs';
import { probeVersionCandidates } from '../../../scripts/release/lib/tool-versions.mjs';
import { resolveEmscriptenToolchain } from '../../../scripts/release/lib/emsdk-toolchain.mjs';
import { collectNativeCoverageToolchain } from '../../../scripts/release/lib/llvm-toolchain.mjs';
import {
  CUTOVER_READY_RECEIPT_PATH,
  CUTOVER_RECEIPT_PATH,
  createCutoverAppliedManifest,
  createCutoverReadyReceipt,
  createCutoverReceipt,
  validateCutoverAppliedManifest,
  validateCutoverReadyReceipt,
} from './finalCandidateModel.mjs';
import { createFinalGreen } from './finalCandidateDecision.mjs';
import { buildCandidateStagePlan } from '../../../scripts/build/build-all.mjs';
import { validateMaterializationRoots } from '../../../scripts/fs/materialization-roots.mjs';
import { EXTERNAL_MANAGED_EMSDK_VERSION } from '../../ofstd/release/reproducible-build-model.mjs';
import { assertReleaseOutputLayoutMode, resolveReleaseOutputLayout } from '../../../scripts/release/lib/ofsl-release-layout.mjs';
import {
  resolveOfslBuildToolEnvironment,
  resolveOfslTypeScriptParserIdentities,
} from '../../../scripts/build/ofslBuildToolEnvironment.mjs';

const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const VERSION = readRepositoryVersion({ rootDir: sourceRoot });
let outputRoot = sourceRoot;
let evidenceBoundaryRoot = sourceRoot;
const MANIFEST_PATH = 'reports/migrations/v2/candidate-manifest.json';
const PACKAGE_PATHS = Object.freeze([
  'packages/ofsl-runtime/package.json',
  'packages/ofsl-consumer-kit/package.json',
  'packages/codegen-kit/package.json',
]);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runFinalCandidate(process.argv.slice(2));
}

export function runFinalCandidate(argv) {
  const options = parseFinalCandidateArgs(argv);
  outputRoot = options.outputRoot;
  evidenceBoundaryRoot = options.evidenceBoundaryRoot;
  if (options.mode === '--precutover') writeCutoverReady();
  else if (options.mode === '--apply-cutover') writeCutoverApplied();
  else if (options.mode === '--reissue-cutover') {
    writeCutoverApplied({ predecessorManifestPath: options.predecessorManifestPath });
  } else writeFinalGreen();
}

export function parseFinalCandidateArgs(argv) {
  let mode = null;
  let predecessorManifestPath = null;
  let requestedOutputRoot = sourceRoot;
  let outputRootSpecified = false;
  let requestedEvidenceBoundaryRoot = sourceRoot;
  let evidenceBoundarySpecified = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--evidence-boundary-root') {
      assert.equal(evidenceBoundarySpecified, false, '--evidence-boundary-root 只能指定一次');
      const value = argv[++index];
      assert.ok(value && !value.startsWith('--'), '--evidence-boundary-root 缺少目录路径');
      requestedEvidenceBoundaryRoot = resolve(sourceRoot, value);
      evidenceBoundarySpecified = true;
      continue;
    }
    if (argument === '--output-root') {
      assert.equal(outputRootSpecified, false, '--output-root 只能指定一次');
      const value = argv[index + 1];
      assert.ok(value && !value.startsWith('--'), '--output-root 缺少目录路径');
      requestedOutputRoot = resolve(sourceRoot, value);
      outputRootSpecified = true;
      index += 1;
      continue;
    }
    if (['--precutover', '--apply-cutover', '--reissue-cutover', '--finalize-green'].includes(argument)) {
      assert.equal(mode, null, '只能指定一种 final candidate 模式');
      mode = argument;
      if (mode === '--reissue-cutover') {
        const value = argv[index + 1];
        assert.ok(value && !value.startsWith('--'), '--reissue-cutover 缺少前序 manifest 路径');
        predecessorManifestPath = value;
        index += 1;
      }
      continue;
    }
    throw new Error(`未知参数：${argument}`);
  }
  assert.ok(mode, '必须指定 final candidate 模式');
  validateMaterializationRoots(requestedOutputRoot, sourceRoot);
  return { mode, sourceRoot, outputRoot: requestedOutputRoot, predecessorManifestPath,
    evidenceBoundaryRoot: requestedEvidenceBoundaryRoot };
}

function writeCutoverReady() {
  const inputs = readPreCutoverInputs();
  const receipt = createCutoverReadyReceipt(inputs);
  validateCutoverReadyReceipt(receipt, inputs);
  writeJsonAtomic(CUTOVER_READY_RECEIPT_PATH, receipt);
  console.log(JSON.stringify({ status: receipt.status, receiptDigest: receipt.receiptDigest }));
}

function writeCutoverApplied({ predecessorManifestPath = null } = {}) {
  assert.equal(process.env.OPENFSN_CANDIDATE_CLEAN, '1',
    '调用方必须先验证 git status clean 并设置 OPENFSN_CANDIDATE_CLEAN=1');
  const predecessor = predecessorManifestPath ? readPredecessorManifestSnapshot(predecessorManifestPath) : null;
  const inputs = readPreCutoverInputs(predecessor);
  if (predecessor) {
    const current = readJson(MANIFEST_PATH);
    assert.equal(current.status, 'cutover-applied', 'reissue-cutover 只允许替换已应用但失效的 candidate');
    assert.equal(current.previousManifestDigest, inputs.candidate.manifestDigest,
      'reissue-cutover predecessor 与 current manifest hash-chain 不一致');
  }
  const cutoverReadyReceipt = readJson(CUTOVER_READY_RECEIPT_PATH);
  validateCutoverReadyReceipt(cutoverReadyReceipt, inputs);
  const packageDigestMap = readPackageDigestMap();
  const sourceCommit = process.env.OPENFSN_CANDIDATE_SOURCE_COMMIT;
  const postCutoverSourceTreeDigest = process.env.OPENFSN_CANDIDATE_SOURCE_TREE_DIGEST;
  assert.match(sourceCommit ?? '', /^[0-9a-f]{40}$/u, 'OPENFSN_CANDIDATE_SOURCE_COMMIT 缺失或无效');
  assert.match(postCutoverSourceTreeDigest ?? '', /^[0-9a-f]{64}$/u,
    'OPENFSN_CANDIDATE_SOURCE_TREE_DIGEST 缺失或无效');
  const toolchain = readToolchain();
  const oldSurfaceNegative = readJson('reports/migrations/v2/generator-artifacts.json').oldSurfaceNegative;
  const cutoverDigest = sha256OfCanonicalJson({
    previousManifestDigest: inputs.candidate.manifestDigest,
    cutoverReadyReceiptDigest: cutoverReadyReceipt.receiptDigest,
    sourceCommit,
    postCutoverSourceTreeDigest,
    packageDigestMap,
    oldSurfaceNegativeDigest: sha256OfCanonicalJson(oldSurfaceNegative),
    toolchain,
    version: VERSION,
  });
  const candidateId = `ofsl-v2-${cutoverDigest.slice(0, 16)}`;
  const transitionInputs = {
    ...inputs,
    cutoverReadyReceipt,
    oldSurfaceNegative,
    postCutoverSourceTreeDigest,
    cutoverDigest,
    sourceCommit,
    toolchain,
    candidateId,
    version: VERSION,
    allowHistoricalEvidence: false,
    allowHistoricalPerformance: false,
  };
  const manifest = createCutoverAppliedManifest(transitionInputs);
  const requiredProfiles = manifest.requiredProfiles;
  const cutoverReceipt = createCutoverReceipt({
    candidate: inputs.candidate,
    cutoverReadyReceipt,
    postCutoverSourceTreeDigest,
    cutoverDigest,
    sourceCommit,
    toolchain,
    candidateId,
    version: VERSION,
    requiredProfiles,
    oldSurface: oldSurfaceNegative,
  });
  assert.equal(manifest.receipts.cutoverReceipt.receiptDigest, cutoverReceipt.receiptDigest,
    'manifest 与 CUTOVER_APPLIED receipt digest 不一致');
  validateCutoverAppliedManifest({
    manifest,
    predecessor: inputs.candidate,
    cutoverReadyReceipt,
    oldSurfaceNegative,
  });
  writeJsonAtomic(CUTOVER_RECEIPT_PATH, cutoverReceipt);
  writeJsonAtomic(MANIFEST_PATH, manifest);
  console.log(JSON.stringify({
    status: manifest.status,
    candidateId,
    sourceCommit,
    manifestDigest: manifest.manifestDigest,
    cutoverReceiptDigest: cutoverReceipt.receiptDigest,
  }));
}

function writeFinalGreen() {
  const rawReceiptPath = assertFinalCandidateRawReceiptAvailable({ rootDir: sourceRoot, outputRoot });
  const manifest = readJson(MANIFEST_PATH);
  const buildReport = readJson(`reports/build/build-all-${VERSION}.json`);
  const plan = buildCandidateStagePlan({ version: VERSION, candidateManifest: manifest, outputRoot });
  const expectedStageNames = plan.stages.map(({ name }) => name);
  const layout = resolveReleaseOutputLayout({ sourceRoot, outputRoot });
  assertReleaseOutputLayoutMode(layout, { mode: 'release', candidateId: manifest.candidateId });
  const artifactDigestMap = collectFinalCandidateArtifactDigestMap({ outputRoot, layout, version: VERSION });
  const result = createFinalGreen({ manifest, buildReport, expectedStageNames, artifactDigestMap,
    sourceRoot, outputRoot, evidenceBoundaryRoot });
  writeJsonAtomic('reports/migrations/v2/final-receipt.json', result.receipt);
  writeJsonAtomic(MANIFEST_PATH, result.manifest);
  const rawContext = { rootDir: sourceRoot, outputRoot, layout, expectedCommit: result.manifest.sourceCommit, version: VERSION };
  const rawReceipt = writeFormalGateReceipt({
    receiptPath: rawReceiptPath,
    gateName: FINAL_CANDIDATE_RAW_GATE_NAME,
    commit: result.manifest.sourceCommit,
    command: { argv: [process.execPath, 'tests/migration/v2/runFinalCandidate.mjs', '--finalize-green', '--output-root', outputRoot] },
    exitCode: 0,
    sourceBinding: createFinalCandidateRawBinding(rawContext),
  }, { rootDir: sourceRoot, exclusive: true });
  const rawReadback = readFinalCandidateRawReceipt(rawContext);
  assert.equal(rawReadback.status, 'GO', rawReadback.failures.join('；'));
  console.log(JSON.stringify({
    status: result.manifest.status,
    candidateId: result.manifest.candidateId,
    manifestDigest: result.manifest.manifestDigest,
    finalReceiptDigest: result.receipt.receiptDigest,
    finalRawReceiptPath: rawReceipt.path,
    finalRawReceiptDigest: rawReceipt.receipt.evidenceDigest,
    stageCount: expectedStageNames.length,
    artifactCount: Object.keys(artifactDigestMap).length,
  }));
}

function readPreCutoverInputs(candidateOverride = null) {
  const candidate = candidateOverride ?? readJson(MANIFEST_PATH);
  const modulesReceipt = readJson('reports/migrations/v2/modules-receipt.json');
  return {
    candidate,
    contractReceipt: readJson('reports/migrations/v2/contract-receipt.json'),
    ofstdReceipt: readJson('reports/migrations/v2/ofstd-receipt.json'),
    modulesReceipt,
    deletionAllowlist: readJson('reports/migrations/v2/modules-deletion-allowlist.json'),
    profileClosure: modulesReceipt.profileClosure,
    targetDecisions: candidate.targetDecisions,
    root: outputRoot,
    sourceRoot,
    allowHistoricalEvidence: false,
    allowHistoricalPerformance: false,
  };
}

export function readPackageDigestMap() {
  return Object.fromEntries(PACKAGE_PATHS.map((path) => {
    const value = readJsonAt(sourceRoot, path);
    if (path === 'packages/codegen-kit/package.json') {
      assert.equal(isValidSemVer(value.version), true, 'codegen-kit component version 缺失或无效');
    } else {
      assert.equal(value.version, VERSION, `${path} 尚未与 VERSION SSOT 同步`);
    }
    return [path, sha256OfCanonicalJson(value)];
  }));
}

export function readToolchain(env = process.env, nativeCoverageOptions = {}) {
  const selected = resolveOfslBuildToolEnvironment({
    root: sourceRoot,
    environment: env,
    browsers: ['chromium', 'firefox', 'webkit'],
    requireBoundBrowsers: true,
    expectedEmscriptenVersion: EXTERNAL_MANAGED_EMSDK_VERSION,
  });
  const typescript = selected.typescript;
  assert.match(typescript.version ?? '', /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/u, 'SDK TypeScript 版本缺失或无效');
  const [dslParser, codegenParser] = resolveOfslTypeScriptParserIdentities({
    sourceRoot,
    sdkToolchain: typescript,
  });
  const emscripten = selected.emscripten;
  const playwright = selected.playwright;
  const browserEngineToolchain = Object.fromEntries(Object.entries(playwright.browsers).flatMap(([browser, identity]) => ([
    [`playwright${browser[0].toUpperCase()}${browser.slice(1)}ExecutablePath`, identity.executablePath],
    [`playwright${browser[0].toUpperCase()}${browser.slice(1)}ExecutableSha256`, identity.executableSha256],
  ])));
  return {
    arch: process.arch,
    emscripten: emscripten.version,
    emscriptenSource: emscripten.source,
    emscriptenRoot: emscripten.root,
    emscriptenDriverSha256: emscripten.driverSha256,
    emscriptenEmccPath: emscripten.emccScript,
    emscriptenEmccSha256: emscripten.emccSha256,
    emscriptenEmxxPath: emscripten.emxxScript,
    emscriptenEmxxSha256: emscripten.emxxSha256,
    emscriptenCmakePath: emscripten.cmakePath,
    emscriptenCmakeSha256: emscripten.cmakeSha256,
    nativeCoverageDigest: collectNativeCoverageToolchain({ ...nativeCoverageOptions, env }).digest,
    node: process.version,
    platform: process.platform,
    playwrightSource: playwright.source,
    playwrightRoot: playwright.packageRoot,
    playwrightVersion: playwright.version,
    playwrightTreeSha256: playwright.treeSha256,
    playwrightCacheRoot: playwright.cacheRoot,
    ...browserEngineToolchain,
    typescript: typescript.version,
    typescriptSdkSource: typescript.source,
    typescriptSdkRoot: typescript.root,
    typescriptSdkSourceRepoRoot: typescript.sourceRepoRoot,
    typescriptSdkManagedToolsRoot: typescript.managedToolsRoot,
    typescriptSdkCompilerPath: typescript.compilerPath,
    typescriptSdkTreeSha256: typescript.treeSha256,
    typescriptParserDslRoot: dslParser.packageRoot,
    typescriptParserDslEntryPath: dslParser.entryPath,
    typescriptParserDslVersion: dslParser.version,
    typescriptParserDslTreeSha256: dslParser.treeSha256,
    typescriptParserCodegenKitRoot: codegenParser.packageRoot,
    typescriptParserCodegenKitEntryPath: codegenParser.entryPath,
    typescriptParserCodegenKitVersion: codegenParser.version,
    typescriptParserCodegenKitTreeSha256: codegenParser.treeSha256,
  };
}

export function readEmscriptenVersion(env = process.env) {
  const toolchain = resolveEmscriptenToolchain({ root: sourceRoot, env });
  assert.ok(toolchain.available, `Emscripten 工具不可用：${toolchain.missing.join(', ')}`);
  return probeVersionCandidates([{
    command: `${toolchain.emxx} ${[...toolchain.emxxPrefixArgs, '--version'].join(' ')}`,
    executable: toolchain.emxx,
    args: [...toolchain.emxxPrefixArgs, '--version'],
  }], { env: toolchain.env, root: sourceRoot }).version;
}

function readJson(path) {
  return readJsonAt(outputRoot, path);
}

function readJsonAt(base, path) {
  return JSON.parse(readFileSync(resolve(base, path), 'utf8'));
}

function readPredecessorManifestSnapshot(path) {
  assert.ok(typeof path === 'string' && path.length > 0, 'predecessor manifest snapshot 路径缺失');
  const snapshotPath = resolve(outputRoot, path);
  const allowedRoot = relative(sourceRoot, outputRoot) === '' ? resolve(sourceRoot, 'temp') : outputRoot;
  const relation = relative(allowedRoot, snapshotPath);
  if (relation === '' || relation === '..'
    || relation.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`)) {
    const boundary = relative(sourceRoot, outputRoot) === '' ? '仓库 temp/**' : '当前隔离输出根';
    throw new Error(`predecessor manifest snapshot 必须位于${boundary}内`);
  }
  return JSON.parse(readFileSync(snapshotPath, 'utf8'));
}

function writeJsonAtomic(path, value) {
  const target = resolve(outputRoot, path);
  mkdirSync(dirname(target), { recursive: true });
  const pending = `${target}.pending`;
  writeFileSync(pending, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  renameSync(pending, target);
}

export function collectFinalCandidateArtifactDigestMap({ outputRoot: selectedOutputRoot, layout, version = VERSION } = {}) {
  const baseRoot = resolve(selectedOutputRoot ?? outputRoot);
  const selectedLayout = assertReleaseOutputLayoutMode(layout, { mode: 'release' });
  assert.equal(resolve(selectedLayout.paths.outputBaseRoot), baseRoot, 'final candidate layout 必须绑定当前 outputRoot base');
  const roots = [
    { logical: 'dist/_artifacts', physical: selectedLayout.paths.packages },
    { logical: 'dist/sdk', physical: selectedLayout.paths.sdk },
    { logical: `reports/release/${version}`, physical: resolve(baseRoot, 'reports', 'release', version) },
  ];
  const entries = roots.flatMap(({ logical, physical }) => listFiles(physical)
    .map((path) => [`${logical}/${relative(physical, path).replaceAll('\\', '/')}`, sha256File(path)]));
  assert.ok(entries.length > 0, 'final candidate 缺少可绑定 artifacts');
  assert.equal(new Set(entries.map(([path]) => path)).size, entries.length, 'final candidate artifact logical path 重复');
  return Object.fromEntries(entries.sort(([left], [right]) => left.localeCompare(right)));
}

function listFiles(path) {
  if (!statSafe(path)?.isDirectory()) return [];
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    const child = resolve(path, entry.name);
    if (entry.isDirectory()) return listFiles(child);
    return entry.isFile() ? [child] : [];
  });
}

function statSafe(path) {
  try { return statSync(path); } catch { return null; }
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}
