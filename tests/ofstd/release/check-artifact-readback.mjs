#!/usr/bin/env node
// OFSTD artifact manifest readback：只读重扫 source S 的 manifest、磁盘文件与 release receipts。
// 生成 manifest 的 owner 仍是 scripts/release/lib/ofstd-artifacts.mjs；本 checker 不生成或修改 manifest。
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, isAbsolute, parse, relative, resolve, sep } from 'node:path';

import {
  REQUIRED_NATIVE_RUNTIME_PLATFORMS,
  expectedNativeArtifactSpecs,
  validateNativeReleaseReceipt,
} from '../../../scripts/release/lib/native-artifacts.mjs';
import {
  expectedArtifacts as ownerExpectedArtifacts,
  optionalArtifacts as ownerOptionalArtifacts,
  validateOfstdArtifactManifest,
} from '../../../scripts/release/lib/ofstd-artifacts.mjs';
import { REQUIRED_WASM_BROWSERS, expectedWasmArtifactSpecs, validateWasmReleaseReceipt } from '../../../scripts/release/lib/wasm-artifacts.mjs';
import { ofstdReleaseUnits } from '../../../scripts/release/module-profiles.mjs';
import { validateFormalGateReceipt } from '../../../scripts/release/lib/formal-gate-receipt.mjs';
import { readFinalCandidateRawReceipt } from '../../../scripts/release/lib/candidate-release-gates.mjs';
import { verifySdkReceiptReadback } from '../../../scripts/release/lib/sdk-package-artifacts.mjs';
import { verifyFreshOfflineConsumerReceipt } from './fresh-offline-consumers-receipt.mjs';
import { validateCompatibilityReceipt } from './compatibility-regression-model.mjs';
import { assertReleaseOutputLayoutMode, resolveReleaseArtifactPath, resolveReleaseOutputLayout } from '../../../scripts/release/lib/ofsl-release-layout.mjs';
import { permissionCatalogEntries, readPermissionCatalogBytes } from '../../../scripts/sdk/permission-catalog-delivery.mjs';
import { listActiveModuleNames, listActiveProfileNames } from '../../../scripts/generator/load-sdk-targets.mjs';
import {
  assertReleaseVersion,
  assertRegularFilePath,
  collectToolVersions,
  gitCommit,
  gitWorktreeStatus,
  loadSchema,
  repoRoot,
  sha256OfCanonicalJson,
  validateAgainstSchema,
  validateToolVersions,
} from '../../../scripts/release/lib/release-utils.mjs';

const MANIFEST_SCHEMA = 'ofsl/schema/artifact-manifest.v1.schema.json';
const COMMIT_PATTERN = /^[0-9a-f]{40}$/;
const DIGEST_PATTERN = /^[0-9a-f]{64}$/;

export function validateFinalCandidateReadback(context) {
  const { status, failures } = readFinalCandidateRawReceipt(context);
  return { status, failures };
}

export function validateArtifactManifestReadback({
  rootDir = repoRoot,
  version,
  sourceCommit,
  manifest,
  toolVersions = manifest?.toolVersions,
  actualToolVersions = null,
  expectedArtifacts = null,
  optionalArtifacts = null,
  fileInfo = diskFileInfo,
  outputRoot = rootDir,
  layout = null,
  legacyRootLayout = false,
} = {}) {
  const failures = [];
  const selectedOutputRoot = resolve(outputRoot);
  if (layout) {
    resolveReleaseOutputLayout({ sourceRoot: rootDir, outputRoot: selectedOutputRoot, layout });
    assertReleaseOutputLayoutMode(layout, { mode: 'release' });
  }
  else if (!legacyRootLayout) failures.push('artifact readback 必须绑定当前 OFSL 输出布局或显式 legacyRootLayout');
  const expected = expectedArtifacts ?? ownerExpectedArtifacts(version, { moduleName: 'ofstd', rootDir, outputRoot: selectedOutputRoot, layout });
  const optional = optionalArtifacts ?? ownerOptionalArtifacts('foundation');
  const expectedByPath = new Map([...expected, ...optional].map((item) => [item.path, item]));
  const requiredPaths = new Set(expected.map((item) => item.path));
  const artifacts = Array.isArray(manifest?.artifacts) ? manifest.artifacts : [];

  if (manifest?.version !== version) failures.push('artifact manifest version 与 readback version 不一致');
  if (!COMMIT_PATTERN.test(sourceCommit ?? '') || /^0{40}$/.test(sourceCommit ?? '')) failures.push('source commit S 无效');
  if (manifest?.gitCommit !== sourceCommit) failures.push('artifact manifest gitCommit 未绑定 source commit S');
  if (!['ofstd', 'foundation'].includes(manifest?.module)) failures.push('OFSTD manifest 缺少 module=ofstd/foundation');
  try {
    failures.push(...validateAgainstSchema(manifest, loadSchema(MANIFEST_SCHEMA)).map((failure) => `manifest schema：${failure}`));
  } catch (error) {
    failures.push(`manifest schema 无法读取：${error.message}`);
  }
  failures.push(...validateToolVersions(toolVersions, actualToolVersions ? { expected: actualToolVersions } : {}));
  if (!expectedArtifacts) failures.push(...validateOfstdArtifactManifest(manifest, { rootDir, outputRoot: selectedOutputRoot, layout, verifyFiles: false }));
  if (!expectedArtifacts) {
    try {
      for (const entry of permissionCatalogEntries({ rootDir, moduleNames: ofstdReleaseUnits({ rootDir }), compositionName: 'ofstd',
        nativeRoot: layout ? resolve((layout.paths ?? layout).libraries, 'native') : null })) {
        readPermissionCatalogBytes({ rootDir, generatedRoot: layout?.paths?.generated ?? layout?.generated ?? resolve(rootDir, 'dist'), entry });
      }
    } catch (error) { failures.push(`权限目录 readback 失配：${error.message}`); }
  }

  const seen = new Set();
  for (const artifact of artifacts) {
    const path = artifact?.path;
    if (typeof path !== 'string' || path.length === 0) {
      failures.push('artifact readback 缺少 path');
      continue;
    }
    if (seen.has(path)) failures.push(`artifact readback path 重复：${path}`);
    seen.add(path);
    const expectedArtifact = expectedByPath.get(path);
    if (!expectedArtifact) {
      failures.push(`artifact readback extra path：${path}`);
      continue;
    }
    for (const field of ['kind', 'module', 'platform', 'arch']) {
      if (artifact[field] !== expectedArtifact[field]) failures.push(`artifact readback ${field} 漂移：${path}`);
    }
    const info = readbackFileInfo(rootDir, path, { layout, fileInfo });
    if (!info.exists) {
      failures.push(`artifact readback 文件缺失：${path}`);
      continue;
    }
    if (info.isSymbolicLink || !info.isFile) {
      failures.push(`artifact readback 拒绝 symlink/非普通文件：${path}`);
      continue;
    }
    if (artifact.sha256 !== info.sha256) failures.push(`artifact readback sha256 不一致：${path}`);
    if (artifact.sizeBytes !== info.sizeBytes) failures.push(`artifact readback sizeBytes 不一致：${path}`);
  }
  for (const path of requiredPaths) if (!seen.has(path)) failures.push(`artifact readback required path 缺失：${path}`);
  failures.push(...scanUnexpectedPackageFiles(rootDir, expectedByPath, { layout }));
  failures.push(...scanUnexpectedManagedFiles(rootDir, version, expectedByPath, { layout }));
  for (const entry of manifest?.sbom ?? []) {
    const info = readbackFileInfo(rootDir, entry.path, { layout, fileInfo });
    if (!info.exists || info.isSymbolicLink || !info.isFile) failures.push(`sbom readback 文件不可接受：${entry.path}`);
    else if (entry.sha256 !== info.sha256) failures.push(`sbom readback sha256 不一致：${entry.path}`);
  }
  return { status: failures.length === 0 ? 'GO' : 'NO-GO', failures: [...new Set(failures)] };
}

export function validateReceiptReferences({
  sourceCommit,
  artifactManifestDigest,
  manifestArtifacts = [],
  native = {},
  wasm = null,
  sdk = null,
  fresh = null,
  compatibility = null,
  formal = null,
  requiredNativePlatforms = REQUIRED_NATIVE_RUNTIME_PLATFORMS.map((item) => item.releasePlatform),
  requiredBrowsers = REQUIRED_WASM_BROWSERS,
  version = '1.0.0',
  rootDir = repoRoot,
  layout = null,
  legacyRootLayout = false,
  authorityValidators = {},
  receiptDiscoveryFailures = [],
} = {}) {
  const failures = [];
  if (layout) assertReleaseOutputLayoutMode(layout, { mode: 'release' });
  failures.push(...receiptDiscoveryFailures);
  const manifestByPath = new Map((manifestArtifacts ?? []).map((artifact) => [artifact?.path, artifact]));
  const units = ofstdReleaseUnits({ rootDir });
  const authorities = defaultAuthorityValidators({ rootDir, version, sourceCommit, artifactManifestDigest, units, layout, legacyRootLayout });
  for (const [key, validator] of Object.entries(authorityValidators)) authorities[key] = validator;
  for (const platform of requiredNativePlatforms) {
    const receipt = native?.[platform];
    if (!receipt) {
      failures.push(`required native receipt 缺失：${platform}`);
      continue;
    }
    failures.push(...validateReceiptBinding(receipt, { sourceCommit, artifactManifestDigest, label: `native/${platform}`, receiptType: 'native-artifacts-receipt' }));
    failures.push(...crossCheckReceiptArtifacts(receipt, manifestByPath, `native/${platform}`));
    failures.push(...runAuthority(authorities.native, receipt, { platform, label: `native/${platform}` }));
  }
  if (!wasm) {
    failures.push('required WASM receipt 缺失');
  } else {
    failures.push(...validateReceiptBinding(wasm, { sourceCommit, artifactManifestDigest, label: 'wasm', receiptType: 'wasm-artifacts-receipt' }));
    failures.push(...runAuthority(authorities.wasm, wasm, { label: 'wasm' }));
    failures.push(...crossCheckReceiptArtifacts(wasm, manifestByPath, 'wasm'));
    for (const browser of requiredBrowsers) {
      const evidence = wasm.browser?.[browser];
      if (evidence?.status !== 'passed') failures.push(`required WASM browser/engine 缺失或未通过：${browser}`);
      if (browser === 'safari-equivalent' && (evidence?.engine !== 'webkit' || evidence?.equivalentFor !== 'safari')) {
        failures.push('WASM safari-equivalent 必须绑定 webkit/safari');
      }
    }
  }
  for (const [label, value] of [['sdk', sdk], ['fresh/offline', fresh], ['compatibility', compatibility], ['formal', formal]]) {
    const receipts = Array.isArray(value) ? value : [value];
    if (receipts.length === 0 || receipts.some((receipt) => !receipt)) {
      failures.push(`required ${label} receipt 缺失`);
      continue;
    }
    for (const [index, receipt] of receipts.entries()) {
      const receiptLabel = `${label}${receipts.length > 1 ? `/${index}` : ''}`;
      failures.push(...validateReceiptBinding(receipt, { sourceCommit, artifactManifestDigest, label: receiptLabel, receiptType: receiptTypeFor(label) }));
      failures.push(...runAuthority(authorities[authorityKeyFor(label)], receipt, { label: receiptLabel }));
      failures.push(...crossCheckReceiptArtifacts(receipt, manifestByPath, receiptLabel));
    }
  }
  return { status: failures.length === 0 ? 'GO' : 'NO-GO', failures: [...new Set(failures)] };
}

export function validateReceiptBinding(receipt, { sourceCommit, artifactManifestDigest, label = 'receipt', receiptType } = {}) {
  const failures = [];
  const commit = receipt?.commit ?? receipt?.sourceCommit ?? receipt?.candidateCommit;
  if (commit !== sourceCommit) failures.push(`${label} receipt commit 未绑定 source S`);
  for (const field of ['finalCommit']) if (receipt?.[field] !== undefined && receipt[field] !== sourceCommit) failures.push(`${label} ${field} 未绑定 source S`);
  for (const field of ['worktreeStatus', 'sourceWorktreeStatus', 'finalWorktreeStatus', 'initialWorktreeStatus']) {
    if (receipt?.[field] !== undefined && receipt[field] !== '') failures.push(`${label} ${field} 非 clean`);
  }
  if (receipt?.artifactManifestDigest !== undefined && receipt.artifactManifestDigest !== artifactManifestDigest) {
    failures.push(`${label} artifact manifest digest 漂移`);
  }
  if (receiptType && receipt?.receiptType !== receiptType) failures.push(`${label} receiptType 不精确：期望 ${receiptType}`);
  if (receipt?.status !== 'GO') failures.push(`${label} status 必须为 GO`);
  const digestFields = [
    'receiptDigest',
    'packageArtifactDigest',
    'deliveryArtifactDigest',
    'evidenceDigest',
    'receiptPayloadDigest',
    'deliveryManifestDigest',
    'consumerManifestDigest',
    'deliveryFileSetDigest',
  ];
  if (digestFields.some((field) => receipt?.[field] !== undefined && !DIGEST_PATTERN.test(receipt[field]))) failures.push(`${label} canonical digest 无效`);
  if (!digestFields.some((field) => DIGEST_PATTERN.test(receipt?.[field] ?? '')) && !Array.isArray(receipt?.artifacts)) failures.push(`${label} 缺少 canonical digest/readback 证据`);
  if (receipt?.status === 'NO-GO' || receipt?.result?.status === 'NO-GO') failures.push(`${label} receipt 状态为 NO-GO`);
  return failures;
}

function defaultAuthorityValidators({ rootDir, version, sourceCommit, units, layout, legacyRootLayout }) {
  const artifactRoot = layout?.paths.packages ?? (legacyRootLayout ? resolve(rootDir, 'dist', '_artifacts') : null);
  const deliveryRoot = layout
    ? resolve(layout.paths.sdk, 'modules', 'ofstd')
    : legacyRootLayout ? resolve(rootDir, 'dist', 'sdk') : null;
  const physicalRoot = layout ? null : rootDir;
  const missingLayout = () => ['当前 receipt readback 缺少输出布局；历史归档必须显式启用 legacyRootLayout'];
  return {
    native: (receipt, { platform }) => validateNativeReleaseReceipt(receipt, {
      version,
      commit: sourceCommit,
      platform: REQUIRED_NATIVE_RUNTIME_PLATFORMS.find((item) => item.releasePlatform === platform)?.platform ?? platform,
      arch: REQUIRED_NATIVE_RUNTIME_PLATFORMS.find((item) => item.releasePlatform === platform)?.arch,
      expectedArtifactPaths: expectedNativeArtifactSpecs({ units, requiredPlatforms: [REQUIRED_NATIVE_RUNTIME_PLATFORMS.find((item) => item.releasePlatform === platform)] }).map((item) => item.path),
      rootDir: physicalRoot,
    }),
    wasm: (receipt) => validateWasmReleaseReceipt(receipt, { version, commit: sourceCommit, expectedUnits: units, expectedArtifactPaths: expectedWasmArtifactSpecs({ units }).map((item) => item.path), rootDir: physicalRoot }),
    sdk: (receipt) => artifactRoot && deliveryRoot
      ? verifySdkReceiptReadback({ receipt, packageSpecs: receipt.packageSpecs ?? [], artifactRoot, deliveryRoot }).failures
      : missingLayout(),
    fresh: (receipt) => artifactRoot && deliveryRoot
      ? verifyFreshOfflineConsumerReceipt({ receipt, expectedCommit: sourceCommit, artifactRoot, deliveryRoot, layout })
      : missingLayout(),
    compatibility: (receipt) => validateCompatibilityReceipt(receipt, { currentCommit: sourceCommit, liveWorktreeStatus: '' }).reasons ?? [],
    formal: (receipt) => validateFormalGateReceipt(receipt, { expectedCommit: sourceCommit }),
  };
}

function runAuthority(validator, receipt, context) {
  if (typeof validator !== 'function') return [`${context.label} 缺少 authority readback validator`];
  try {
    const result = validator(receipt, context);
    if (Array.isArray(result)) return result.map((failure) => `${context.label} authority：${failure}`);
    if (result?.status === 'NO-GO') return (result.failures ?? result.reasons ?? ['authority readback NO-GO']).map((failure) => `${context.label} authority：${failure}`);
    return [];
  } catch (error) {
    return [`${context.label} authority readback 异常：${error.message}`];
  }
}

function crossCheckReceiptArtifacts(receipt, manifestByPath, label) {
  const failures = [];
  for (const artifact of receipt?.artifacts ?? receipt?.packageArtifacts ?? []) {
    const path = artifact?.path;
    if (typeof path !== 'string') continue;
    const manifestArtifact = manifestByPath.get(path);
    if (!manifestArtifact) {
      failures.push(`${label} artifact 不在 manifest expected entries：${path}`);
      continue;
    }
    const hash = artifact.sha256 ?? artifact.hash;
    const size = artifact.sizeBytes ?? artifact.bytes;
    if (hash !== manifestArtifact.sha256 || size !== manifestArtifact.sizeBytes) failures.push(`${label} artifact 与 manifest hash/size 不一致：${path}`);
  }
  return failures;
}

function receiptTypeFor(label) {
  if (label === 'sdk') return 'sdk-package-receipt';
  if (label === 'fresh/offline') return 'fresh-offline-consumers-receipt';
  if (label === 'compatibility') return 'compatibility-regression-receipt';
  if (label === 'formal') return 'formal-gate-receipt';
  return undefined;
}

function authorityKeyFor(label) {
  if (label === 'fresh/offline') return 'fresh';
  return label;
}

export function main(argv = process.argv.slice(2)) {
  const legacyRootLayout = argv.includes('--legacy-root-layout');
  const args = argv.filter((argument) => argument !== '--legacy-root-layout');
  const version = parseVersion(args);
  if (parseModule(args) !== 'ofstd') return failResult(['artifact readback 仅支持 --module ofstd']);
  if (legacyRootLayout && args.some((argument) => ['--output-root', '--out-dir', '--mode', '--candidate-id'].includes(String(argument).split('=')[0]))) {
    return failResult(['legacyRootLayout 历史只读模式不能与当前输出布局参数混用']);
  }
  const status = gitWorktreeStatus();
  if (status === null) return failResult(['无法读取 git status，禁止 artifact readback']);
  if (status !== '') return failResult([`当前 checkout 非 clean，禁止 artifact readback 且不得写 receipt：${status}`]);
  const sourceCommit = gitCommit();
  try {
    const layout = resolveReleaseOutputLayout({
      sourceRoot: repoRoot,
      args,
      environment: legacyRootLayout ? {} : process.env,
      legacyRootLayout,
    });
    if (layout) assertReleaseOutputLayoutMode(layout, { mode: 'release' });
    const outputRoot = layout?.paths.outputBaseRoot ?? repoRoot;
    const manifestPath = `reports/release/${version}/artifact_manifest.json`;
    const manifest = readJsonAt(outputRoot, manifestPath);
    const actualToolVersions = collectToolVersions();
    const manifestResult = validateArtifactManifestReadback({
      rootDir: repoRoot,
      outputRoot,
      layout,
      legacyRootLayout,
      version,
      sourceCommit,
      manifest,
      actualToolVersions,
    });
    const artifactManifestDigest = sha256OfCanonicalJson(manifest);
    const receipts = loadReceiptReferences(version, { outputRoot, layout, legacyRootLayout });
    const receiptResult = validateReceiptReferences({
      sourceCommit,
      artifactManifestDigest,
      manifestArtifacts: manifest.artifacts,
      rootDir: repoRoot,
      layout,
      legacyRootLayout,
      ...receipts,
    });
    const finalCandidate = layout ? validateFinalCandidateReadback({
      rootDir: repoRoot, outputRoot, layout, expectedCommit: sourceCommit, version,
    }) : null;
    const result = {
      status: manifestResult.status === 'GO' && receiptResult.status === 'GO'
        && (!finalCandidate || finalCandidate.status === 'GO') ? 'GO' : 'NO-GO',
      sourceCommit,
      manifest: manifestResult,
      receipts: receiptResult,
      ...(finalCandidate ? { finalCandidate } : {}),
    };
    // FINAL_GREEN 已封存 release 根；独立读回只输出结果，避免改变原 artifact map。
    console.log(JSON.stringify({ ok: result.status === 'GO', ...result }, null, 2));
    return result.status === 'GO' ? 0 : 1;
  } catch (error) {
    return failResult([error.message]);
  }
}

export function loadReceiptReferences(version, { outputRoot = repoRoot, layout = null, legacyRootLayout = false } = {}) {
  if (layout) {
    assertReleaseOutputLayoutMode(layout, { mode: 'release' });
    const report = readJsonIfExists(`reports/release/${version}/audit_report.json`, outputRoot);
    const gates = new Map((report?.gates ?? []).map((gate) => [gate.name, gate]));
    const sdk = gates.get('active-sdk')?.receipt ?? null;
    const fresh = readJsonIfExists(`reports/release/${version}/ofstd-fresh-offline-consumers-receipt.json`, outputRoot);
    return {
      native: Object.fromEntries(REQUIRED_NATIVE_RUNTIME_PLATFORMS.map((target) => [
        target.releasePlatform,
        readJsonIfExists(`temp/ofstd-release/${version}/native/${target.platform}-${target.arch}/native-artifacts-receipt.json`),
      ])),
      wasm: readJsonIfExists(`temp/ofstd-release/${version}/wasm/wasm-artifacts-receipt.json`),
      sdk,
      fresh,
      compatibility: readJsonIfExists(`temp/ofstd-release/${version}/evidence/compat/compatibility-regression-receipt.json`),
      formal: readFormalReceipts(version, outputRoot),
      receiptDiscoveryFailures: [
        ...(!sdk ? ['required receipt 缺失：reports/release/<version>/audit_report.json gates/active-sdk'] : []),
        ...(!fresh ? ['required receipt 缺失：reports/release/<version>/ofstd-fresh-offline-consumers-receipt.json'] : []),
      ],
    };
  }
  if (!legacyRootLayout) throw new Error('历史 Source-root receipt 发现必须显式启用 legacyRootLayout');
  const native = Object.fromEntries(REQUIRED_NATIVE_RUNTIME_PLATFORMS.map((target) => [
    target.releasePlatform,
    readJsonIfExists(`temp/ofstd-release/${version}/native/${target.platform}-${target.arch}/native-artifacts-receipt.json`, repoRoot),
  ]));
  const sdk = findReceipt(`temp/ofstd-release/${version}/sdk`, repoRoot);
  const fresh = findReceipt(`temp/ofstd-release/${version}/consumer`, repoRoot);
  return {
    native,
    wasm: readJsonIfExists(`temp/ofstd-release/${version}/wasm/wasm-artifacts-receipt.json`, repoRoot),
    sdk: sdk.receipt,
    fresh: fresh.receipt,
    compatibility: readJsonIfExists(`temp/ofstd-release/${version}/evidence/compat/compatibility-regression-receipt.json`, repoRoot),
    formal: readFormalReceipts(version, repoRoot),
    receiptDiscoveryFailures: [...sdk.failures, ...fresh.failures],
  };
}

function readFormalReceipts(version, outputRoot = repoRoot) {
  const report = readJsonIfExists(`reports/release/${version}/audit_report.json`, outputRoot);
  return report?.gates?.map((gate) => gate.receipt).filter(Boolean) ?? null;
}

function findReceipt(relativeDirectory, rootDir) {
  const root = resolve(rootDir, relativeDirectory);
  const paths = [];
  walkReceiptFiles(root, paths);
  if (paths.length === 0) return { receipt: null, failures: [`required receipt 缺失：${relativeDirectory}`] };
  if (paths.length !== 1) return { receipt: null, failures: [`required receipt 必须精确一个：${relativeDirectory}（实际 ${paths.length}）`] };
  return { receipt: readJson(paths[0]), failures: [] };
}

function walkReceiptFiles(directory, paths) {
  try {
    const stat = lstatSync(directory);
    if (stat.isSymbolicLink()) return;
    if (stat.isFile() && directory.endsWith('receipt.json')) {
      paths.push(directory);
      return;
    }
    if (!stat.isDirectory()) return;
    for (const entry of readdirSync(directory).sort()) walkReceiptFiles(resolve(directory, entry), paths);
  } catch {
    // 缺 receipt 由上层 required surface 明确报告。
  }
}

function scanUnexpectedPackageFiles(rootDir, expectedByPath, { layout = null } = {}) {
  const failures = [];
  const directory = layout ? resolve(layout.paths.packages) : resolve(rootDir, 'dist', '_artifacts');
  try {
    for (const name of readdirSync(directory).sort()) {
      if (name.endsWith('.tgz')) {
        const path = `dist/_artifacts/${name}`;
        if (!expectedByPath.has(path)) failures.push(`artifact readback extra package path：${path}`);
      }
    }
  } catch {
    // expected artifact 缺失由逐项 readback 报告。
  }
  return failures;
}

function scanUnexpectedManagedFiles(rootDir, version, expectedByPath, { layout = null } = {}) {
  const failures = [];
  const managedRoots = layout ? buildLayoutManagedRoots(rootDir, expectedByPath, layout, version) : [
    'dist/_artifacts',
    'dist/native',
    'dist/wasm',
    'dist/metadata/permission-catalog',
    'cpp/c_api',
    'cpp/runtime',
    `temp/ofstd-release/${version}/native`,
    `temp/ofstd-release/${version}/wasm`,
  ].map((path) => [path, resolve(rootDir, path)]);
  const allowed = new Set(expectedByPath.keys());
  // generated 根可共存兄弟 profile；包内目录仍由交付 owner 精确限制为本包集合。
  if ([...expectedByPath.keys()].some((path) => path.startsWith('dist/metadata/permission-catalog/'))) {
    try {
      for (const name of [...listActiveModuleNames([], { rootDir }), ...listActiveProfileNames({ rootDir })]) {
        allowed.add(`dist/metadata/permission-catalog/${name}.json`);
      }
    } catch (error) { failures.push(`权限目录 registry 无法读取：${error.message}`); }
  }
  for (const target of REQUIRED_NATIVE_RUNTIME_PLATFORMS) {
    allowed.add(`temp/ofstd-release/${version}/native/${target.platform}-${target.arch}/native-artifacts-receipt.json`);
  }
  allowed.add(`temp/ofstd-release/${version}/wasm/wasm-artifacts-receipt.json`);
  for (const [logicalRoot, absoluteRoot] of managedRoots) {
    scanManagedTree(absoluteRoot, rootDir, allowed, failures, logicalRoot, absoluteRoot);
  }
  return failures;
}

function buildLayoutManagedRoots(rootDir, expectedByPath, layout, version) {
  const roots = new Map([
    ['dist/_artifacts', resolve(layout.paths.packages)],
    ['dist/metadata/permission-catalog', resolve(layout.paths.generated, 'metadata/permission-catalog')],
    ['cpp/c_api', resolve(rootDir, 'cpp/c_api')],
    ['cpp/runtime', resolve(rootDir, 'cpp/runtime')],
    [`temp/ofstd-release/${version}/native`, resolve(rootDir, 'temp', 'ofstd-release', version, 'native')],
    [`temp/ofstd-release/${version}/wasm`, resolve(rootDir, 'temp', 'ofstd-release', version, 'wasm')],
  ]);
  const platformRoots = new Map();
  const addMappedModuleRoot = (logicalRoot) => {
    const marker = resolveReleaseArtifactPath(`${logicalRoot}/__readback_root__`, { sourceRoot: rootDir, layout });
    roots.set(logicalRoot, dirname(marker));
  };
  for (const logicalPath of expectedByPath.keys()) {
    const generated = /^dist\/(cpp|cpp_sdk|ts|wasm)\/([^/]+)\//u.exec(logicalPath);
    if (generated) addMappedModuleRoot(`dist/${generated[1]}/${generated[2]}`);
    const hostNative = /^build\/native\/([^/]+)\//u.exec(logicalPath);
    if (hostNative) addMappedModuleRoot(`build/native/${hostNative[1]}`);
    const platformNative = /^dist\/native\/([^/]+)\/(build\/native|dist\/cpp_sdk)\/([^/]+)\//u.exec(logicalPath);
    if (platformNative) {
      const [, platform, collection, moduleName] = platformNative;
      const moduleRoot = resolveReleaseArtifactPath(
        `dist/native/${platform}/${collection}/${moduleName}/__readback_root__`,
        { sourceRoot: rootDir, layout },
      );
      platformRoots.set(`dist/native/${platform}/${collection}`, dirname(dirname(moduleRoot)));
    }
  }
  for (const [logicalRoot, physicalRoot] of platformRoots) roots.set(logicalRoot, physicalRoot);
  return [...roots];
}

function scanManagedTree(directory, rootDir, allowed, failures, logicalRoot, logicalBase = resolve(rootDir, logicalRoot)) {
  try {
    const metadata = lstatSync(directory);
    if (metadata.isSymbolicLink()) {
      failures.push(`managed release root 拒绝 symlink：${toLogicalRelative(rootDir, directory, logicalRoot, logicalBase)}`);
      return;
    }
    if (metadata.isFile()) {
      const relative = toLogicalRelative(rootDir, directory, logicalRoot, logicalBase);
      if (!allowed.has(relative)) failures.push(`managed release extra file：${relative}`);
      return;
    }
    if (!metadata.isDirectory()) return;
    for (const entry of readdirSync(directory).sort()) scanManagedTree(resolve(directory, entry), rootDir, allowed, failures, logicalRoot, logicalBase);
  } catch {
    // 缺失 root 由逐项 required readback 报告。
  }
}

function toRelative(rootDir, absolute) {
  return absolute.slice(resolve(rootDir).length + 1).replaceAll('\\', '/');
}

function toLogicalRelative(rootDir, absolute, logicalRoot, logicalBase) {
  if (logicalRoot === undefined) return toRelative(rootDir, absolute);
  const relativePath = relative(logicalBase, absolute).replaceAll('\\', '/');
  return relativePath ? `${logicalRoot}/${relativePath}` : logicalRoot;
}

function diskFileInfo(rootDir, relativePath) {
  const absolute = safePath(rootDir, relativePath);
  if (!absolute) return { exists: false, isFile: false, isSymbolicLink: false };
  return diskAbsoluteFileInfo(absolute);
}

function readbackFileInfo(rootDir, logicalPath, { layout, fileInfo }) {
  if (!layout) return fileInfo(rootDir, logicalPath);
  const absolute = resolveReleaseArtifactPath(logicalPath, { sourceRoot: rootDir, layout });
  return fileInfo === diskFileInfo
    ? diskAbsoluteFileInfo(absolute)
    : fileInfo(rootDir, relative(rootDir, absolute).split(sep).join('/'));
}

function diskAbsoluteFileInfo(absolute) {
  try {
    const root = parse(absolute).root;
    const parts = relative(root, absolute).split(sep).filter(Boolean);
    let current = root;
    for (const [index, part] of parts.entries()) {
      current = resolve(current, part);
      const metadata = lstatSync(current);
      if (metadata.isSymbolicLink()) return { exists: true, isFile: false, isSymbolicLink: true };
      if (index < parts.length - 1 && !metadata.isDirectory()) return { exists: false, isFile: false, isSymbolicLink: false };
    }
    const metadata = lstatSync(absolute);
    if (!metadata.isFile() || metadata.isSymbolicLink()) {
      return { exists: true, isFile: metadata.isFile(), isSymbolicLink: metadata.isSymbolicLink() };
    }
    const bytes = readFileSync(absolute);
    return {
      exists: true,
      isFile: true,
      isSymbolicLink: false,
      sizeBytes: metadata.size,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  } catch (error) {
    if (/symlink|junction/i.test(error.message)) return { exists: true, isFile: false, isSymbolicLink: true };
    return { exists: false, isFile: false, isSymbolicLink: false };
  }
}

function safePath(rootDir, relativePath) {
  if (typeof relativePath !== 'string' || relativePath.length === 0 || relativePath.startsWith('/') || relativePath.startsWith('\\') || /^[A-Za-z]:[\\/]/.test(relativePath) || relativePath.split(/[\\/]/).includes('..')) return null;
  const root = resolve(rootDir);
  const absolute = resolve(root, relativePath);
  return absolute === root || absolute.startsWith(`${root}${sep}`) ? absolute : null;
}

function readJson(relativePath) {
  if (isAbsolute(relativePath)) {
    const info = diskAbsoluteFileInfo(relativePath);
    if (!info.isFile || info.isSymbolicLink) throw new Error(`readback JSON 不是普通文件：${relativePath}`);
    return JSON.parse(readFileSync(relativePath, 'utf8'));
  }
  return readJsonAt(repoRoot, relativePath);
}

function readJsonAt(rootDir, relativePath) {
  const absolute = safePath(rootDir, relativePath);
  if (!absolute) throw new Error(`readback JSON 路径越界：${relativePath}`);
  assertRegularFilePath(relativePath, { rootDir });
  return JSON.parse(readFileSync(absolute, 'utf8'));
}

function readJsonIfExists(relativePath, rootDir = repoRoot) {
  try {
    return readJsonAt(rootDir, relativePath);
  } catch {
    return null;
  }
}

function parseVersion(argv) {
  const value = argv.find((arg) => arg.startsWith('--version='))?.slice('--version='.length)
    ?? (argv.includes('--version') ? argv[argv.indexOf('--version') + 1] : '1.0.0');
  assertReleaseVersion(value);
  return value;
}

function parseModule(argv) {
  return argv.find((arg) => arg.startsWith('--module='))?.slice('--module='.length)
    ?? (argv.includes('--module') ? argv[argv.indexOf('--module') + 1] : 'ofstd');
}

function failResult(failures) {
  const result = { ok: false, status: 'NO-GO', failures: [...new Set(failures)] };
  console.error(JSON.stringify(result, null, 2));
  return 1;
}

if (process.argv[1]?.endsWith('check-artifact-readback.mjs')) process.exitCode = main();
