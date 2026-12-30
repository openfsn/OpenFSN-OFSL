#!/usr/bin/env node
// release artifact manifest 生成：扫描模块发布产物，逐项算 sha256/sizeBytes，
// 采集 toolVersions 与完整 gitCommit，写 reports/release/<version>/artifact_manifest.json
// 并对 ofsl/schema/artifact-manifest.v1.schema.json 校验（META-Governance-Release §6.4）。
import { readFileSync, readdirSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { DEFAULT_RELEASE_MODULE, assertSupportedReleaseModule, parseReleaseModule } from './module-profiles.mjs';
import { RELEASE_ELIGIBLE_MODULES } from './lib/release-eligible-modules.mjs';
import { releaseBindingAtRoot } from './lib/release-binding.mjs';
import { resolveReleaseArtifactPath, resolveReleaseOutputLayout } from './lib/ofsl-release-layout.mjs';
import { findOfslPackage, loadOfslPackagePlan } from '../lib/ofsl-package-plan-loader.mjs';
import { generateSbom } from '../quality/generate-sbom.mjs';
import { assertCandidateReportWritable, ensureOrdinaryCandidateOwner } from '../build/candidate-dirty-state.mjs';
import { loadModulesRegistry } from '../generator/load-sdk-targets.mjs';
import { npmArtifactFileName } from '../sdk/sdk-packages.mjs';
import {
  expectedArtifacts,
  optionalArtifacts,
  validateOfstdArtifactManifest,
  validateOfstdConsumerManifest,
} from './lib/ofstd-artifacts.mjs';
import {
  collectToolVersions,
  fileExists,
  gitCommit,
  loadSchema,
  repoRoot,
  sha256OfFile,
  sizeOfFile,
  validateAgainstSchema,
  writeCanonicalJson,
  assertReleaseVersion,
  assertManagedPath,
} from './lib/release-utils.mjs';

const MANIFEST_SCHEMA = 'ofsl/schema/artifact-manifest.v1.schema.json';
export { expectedArtifacts, optionalArtifacts, validateOfstdArtifactManifest, validateOfstdConsumerManifest } from './lib/ofstd-artifacts.mjs';

function discoverPackages({ rootDir = repoRoot, artifactRoot = null, layout = null } = {}) {
  const dir = 'dist/_artifacts';
  const physicalRoot = artifactRoot ?? layout?.paths?.packages ?? resolve(rootDir, dir);
  let entries = [];
  try {
    entries = readdirSync(physicalRoot);
  } catch {
    return [];
  }
  return entries
    .filter((name) => name.endsWith('.tgz'))
    .sort()
    .map((name) => ({ path: `${dir}/${name}`, kind: 'package', module: inferPackageModule(name), platform: 'any', arch: 'any' }));
}

function inferPackageModule(name) {
  if (name.startsWith('openfsn-codegen-kit-') || name.startsWith('openfsn-ofsl-consumer-kit-')) {
    return 'tooling';
  }
  if (name.startsWith('openfsn-ofstd-')) {
    return 'foundation';
  }
  const match = /^openfsn-ofsl-([a-z0-9_]+)(?:-node)?-/.exec(name);
  return match?.[1] ?? 'tooling';
}

function readJsonIfExists(repoRelativePath, rootDir = repoRoot) {
  try {
    return JSON.parse(readFileSync(resolve(rootDir, repoRelativePath), 'utf8'));
  } catch {
    return null;
  }
}

function toArtifact(spec, moduleName, { rootDir = repoRoot, outputRoot = rootDir, deliveryRoot, layout = null } = {}) {
  const artifactRoot = artifactRootForPath(spec.path, { rootDir, outputRoot, deliveryRoot, layout });
  const physicalPath = layout ? resolveReleaseArtifactPath(spec.path, { sourceRoot: rootDir, layout }) : resolve(artifactRoot, spec.path);
  const hashPath = relative(rootDir, physicalPath).split(sep).join('/');
  return {
    path: spec.path,
    kind: spec.kind,
    module: spec.module ?? moduleName,
    platform: spec.platform,
    arch: spec.arch,
    sha256: sha256OfFile(hashPath, { rootDir }),
    sizeBytes: sizeOfFile(hashPath, { rootDir }),
  };
}

export function collectManifestArtifacts(version, {
  moduleName = DEFAULT_RELEASE_MODULE,
  deliveryRoot = null,
  outputRoot = repoRoot,
  candidateManifest = null,
  layout: suppliedLayout = null,
} = {}) {
  assertReleaseVersion(version);
  moduleName = assertSupportedReleaseModule(moduleName);
  if (typeof deliveryRoot !== 'string' || deliveryRoot.length === 0) {
    throw new Error('release artifact manifest 必须显式指定 --delivery-root');
  }
  if (typeof outputRoot !== 'string' || outputRoot.length === 0) throw new Error('--output-root 需要目录路径');
  outputRoot = resolve(repoRoot, outputRoot);
  assertManagedPath('.', { rootDir: outputRoot, kind: 'directory' });
  const layout = resolveReleaseOutputLayout({ sourceRoot: repoRoot, outputRoot, layout: suppliedLayout });
  if (layout && !isAbsolute(deliveryRoot)) throw new Error('绑定 OFSL 输出布局时 --delivery-root 必须是绝对物理路径');
  const resolvedDeliveryRoot = layout ? resolve(deliveryRoot) : resolve(outputRoot, deliveryRoot);
  const packagePlan = loadOfslPackagePlan({ rootDir: repoRoot });
  const roots = { rootDir: repoRoot, outputRoot, deliveryRoot: resolvedDeliveryRoot, layout, packagePlan };
  const expected = expectedArtifacts(version, { moduleName, ...roots });
  const missing = expected.filter((spec) => !artifactExists(spec.path, roots)).map((spec) => spec.path);
  const optional = optionalArtifacts(moduleName);
  const discovered = discoverPackages({
    rootDir: outputRoot,
    artifactRoot: layout?.paths?.packages ?? null,
    layout,
  });
  const knownPaths = new Set([...expected, ...optional].map((spec) => spec.path));
  const candidateSiblingPackagePaths = new Set(candidateSiblingPackages(version, candidateManifest, packagePlan).map((spec) => spec.path));
  const registry = loadModulesRegistry({ rootDir: repoRoot });
  const activePackageIds = new Set(registry.activeProfiles.flatMap((profile) => {
    const composition = registry.sdkCompositions?.[profile];
    return composition
      ? [`composition:${profile}`, ...composition.contractUnits.map((unit) => `unit:${unit}`)]
      : [`unit:${profile}`];
  }));
  const activeProfilePackagePaths = new Set(packagePlan.publications
    .filter(({ id, stage }) => stage === 'active' && activePackageIds.has(id))
    .map(({ name, version: packageVersion }) => `dist/_artifacts/${npmArtifactFileName(name, packageVersion)}`));
  const siblingPackagePaths = moduleName === 'foundation' && candidateManifest
    ? candidateSiblingPackagePaths : activeProfilePackagePaths;
  const unexpectedPackages = discovered.filter((spec) => !knownPaths.has(spec.path) && !siblingPackagePaths.has(spec.path));
  const candidates = [...expected, ...optional];
  const present = [...new Map(candidates.map((spec) => [spec.path, spec])).values()]
    .filter((spec) => artifactExists(spec.path, roots));
  const artifacts = present.map((spec) => toArtifact(spec, moduleName, roots)).sort((a, b) => a.path.localeCompare(b.path));
  return { moduleName, outputRoot, deliveryRoot: resolvedDeliveryRoot, layout, artifacts, missing, unexpectedPackages };
}

export function buildManifest(version, {
  moduleName = DEFAULT_RELEASE_MODULE,
  deliveryRoot = null,
  outputRoot = repoRoot,
  requireReleaseBinding = false,
  releaseBinding: expectedReleaseBinding = null,
  candidateManifest = null,
  layout: suppliedLayout = null,
} = {}) {
  const collected = collectManifestArtifacts(version, { moduleName, deliveryRoot, outputRoot, candidateManifest, layout: suppliedLayout });
  moduleName = collected.moduleName;
  outputRoot = collected.outputRoot;
  const { deliveryRoot: resolvedDeliveryRoot, layout, artifacts, missing, unexpectedPackages } = collected;
  const manifestRelPath = `reports/release/${version}/artifact_manifest.json`;
  const sbomRelPath = `reports/release/${version}/sbom.cdx.json`;
  const reportOptions = { sourceRoot: repoRoot, outputRoot, allowUnclaimed: true,
    writePaths: [resolve(outputRoot, manifestRelPath), resolve(outputRoot, sbomRelPath)] };
  assertCandidateReportWritable(layout, reportOptions);
  ensureOrdinaryCandidateOwner(layout);
  assertCandidateReportWritable(layout, { ...reportOptions, allowUnclaimed: false });
  const roots = { rootDir: repoRoot, outputRoot, deliveryRoot: resolvedDeliveryRoot, layout };
  const commit = gitCommit();
  const toolVersions = collectToolVersions();
  const sbomResult = generateSbom(version, { rootDir: repoRoot, outputRoot });
  const manifest = {
    version,
    module: moduleName === 'foundation' ? 'ofstd' : moduleName,
    profile: moduleName === 'foundation' ? 'ofstd' : moduleName,
    gitCommit: commit,
    toolVersions,
    artifacts,
    sbom: [{ path: sbomResult.path, sha256: sbomResult.sha256 }],
  };
  const liveReleaseBinding = releaseBindingAtRoot(version, { rootDir: repoRoot });
  if (requireReleaseBinding && (!liveReleaseBinding
    || (expectedReleaseBinding && JSON.stringify(liveReleaseBinding) !== JSON.stringify(expectedReleaseBinding)))) {
    throw new Error(`source declaration anchor 缺失或 release binding 无效：${version}`);
  }
  const releaseBinding = expectedReleaseBinding ?? liveReleaseBinding;
  if (releaseBinding) manifest.releaseBinding = releaseBinding;
  const schemaFailures = validateAgainstSchema(manifest, loadSchema(MANIFEST_SCHEMA));
  const deliveryFailures = moduleName === 'foundation'
    ? [
      ...validateOfstdConsumerManifest(readJsonIfExists(resolve(resolvedDeliveryRoot, 'consumer', 'consumer-manifest.json'), outputRoot)),
      ...validateOfstdArtifactManifest(manifest, { ...roots, verifyFiles: true }),
      ...unexpectedPackages.map((spec) => `发现未登记 OFSTD package：${spec.path}`),
    ]
    : unexpectedPackages.map((spec) => `发现未登记 package：${spec.path}`);
  assertCandidateReportWritable(layout, { sourceRoot: repoRoot, outputRoot,
    writePaths: [resolve(outputRoot, manifestRelPath), resolve(outputRoot, sbomRelPath)] });
  const path = writeCanonicalJson(`reports/release/${version}/artifact_manifest.json`, manifest, { rootDir: outputRoot });
  return { manifest, path, missing, schemaFailures, deliveryFailures };
}

function artifactRootForPath(path, { rootDir = repoRoot, outputRoot = rootDir, deliveryRoot, layout = null } = {}) {
  if (layout) return rootDir;
  const deliveryPrefix = deliveryRoot ? relative(outputRoot, deliveryRoot).split(sep).join('/') : '';
  if (path.startsWith('dist/_artifacts/')
    || (deliveryPrefix && (path === deliveryPrefix || path.startsWith(`${deliveryPrefix}/`)))) return outputRoot;
  return rootDir;
}

function artifactExists(path, roots) {
  if (!roots.layout) return fileExists(path, { rootDir: artifactRootForPath(path, roots) });
  const physicalPath = resolveReleaseArtifactPath(path, { sourceRoot: roots.rootDir, layout: roots.layout });
  const relativePath = relative(roots.rootDir, physicalPath).split(sep).join('/');
  return fileExists(relativePath, { rootDir: roots.rootDir });
}

function candidateSiblingPackages(version, candidateManifest, packagePlan) {
  if (!candidateManifest || candidateManifest.releaseVersion !== version || !Array.isArray(candidateManifest.requiredProfiles)) return [];
  return candidateManifest.requiredProfiles
    .map((profile) => profile?.profile)
    .filter((profile) => typeof profile === 'string' && profile !== 'ofstd')
    .sort()
    .map((profile) => {
      const id = Object.hasOwn(packagePlan.packages, `composition:${profile}`) ? `composition:${profile}` : `unit:${profile}`;
      const identity = findOfslPackage(packagePlan, id);
      return { path: `dist/_artifacts/${npmArtifactFileName(identity.name, identity.version)}`,
        kind: 'package', module: profile, platform: 'any', arch: 'any' };
    });
}

function main() {
  const args = process.argv.slice(2);
  const version = args.find((arg) => !arg.startsWith('--'));
  const deliveryRootArg = args.find((arg) => arg.startsWith('--delivery-root='));
  const deliveryRootIndex = args.indexOf('--delivery-root');
  const deliveryRoot = deliveryRootArg?.slice('--delivery-root='.length)
    ?? (deliveryRootIndex >= 0 ? args[deliveryRootIndex + 1] : null);
  const outputRoot = parseOutputRoot(args);
  if (!version) {
    const allowedModules = [...RELEASE_ELIGIBLE_MODULES, 'ofstd'].join('|');
    console.error(`usage: node scripts/release/build-manifest.mjs <version> --delivery-root <dir> [--module=${allowedModules}]`);
    process.exit(1);
  }
  if (!deliveryRoot || deliveryRoot.startsWith('--')) {
    console.error('[build:release-manifest] 必须显式指定 --delivery-root；禁止回退到 dist/sdk');
    process.exit(1);
  }
  const moduleName = parseReleaseModule(process.argv.slice(2));
  const layout = resolveReleaseOutputLayout({ sourceRoot: repoRoot, outputRoot, args, environment: process.env });
  const { path, missing, schemaFailures, deliveryFailures, manifest } = buildManifest(version, { moduleName, deliveryRoot, outputRoot, layout });
  console.log(`[build:release-manifest] wrote ${path}（${manifest.artifacts.length} 个产物）`);
  if (missing.length > 0) {
    console.error(`[build:release-manifest] 缺失期望产物: ${missing.join(', ')}`);
  }
  if (schemaFailures.length > 0) {
    for (const failure of schemaFailures) {
      console.error(`[build:release-manifest] schema 校验失败: ${failure}`);
    }
    process.exit(1);
  }
  if (deliveryFailures.length > 0) {
    for (const failure of deliveryFailures) {
      console.error(`[build:release-manifest] consumer manifest 校验失败: ${failure}`);
    }
    process.exit(1);
  }
}

function parseOutputRoot(args) {
  const indexes = args.flatMap((arg, index) => arg === '--output-root' || arg.startsWith('--output-root=') ? [index] : []);
  if (indexes.length > 1) throw new Error('--output-root 只能指定一次');
  if (indexes.length === 0) return repoRoot;
  const index = indexes[0];
  const value = args[index] === '--output-root' ? args[index + 1] : args[index].slice('--output-root='.length);
  if (!value || value.startsWith('--')) throw new Error('--output-root 需要目录路径');
  return resolve(repoRoot, value);
}

if (process.argv[1]?.endsWith('build-manifest.mjs')) {
  main();
}
