// 从原 final raw 合同读取冻结候选；此模块只读，不生成候选或重跑验收。
import assert from 'node:assert/strict';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { assertOwnedPath } from '../fs/assert-owned-path.mjs';
import { resolveHistoricalOfslOutputLayout, resolveOfslOutputBaseFromOutputRoot } from '../lib/ofsl-output-layout.mjs';
import { validateFormalGateReceipt } from '../release/lib/formal-gate-receipt.mjs';
import { resolveReleaseArtifactPath } from '../release/lib/ofsl-release-layout.mjs';
import { sha256OfCanonicalJson } from '../release/lib/release-utils.mjs';
import { readNpmPackageMetadata } from '../release/lib/npm-package-metadata.mjs';
import { npmArtifactFileName } from './sdk-packages.mjs';

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const slash = (path) => path.replaceAll('\\', '/');
export const jsonBytes = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);

export function safeRelative(path) {
  if (typeof path !== 'string' || !path || isAbsolute(path) || /^[A-Za-z]:/u.test(path)
    || /[\\\u0000-\u001f<>:"|?*]/u.test(path)
    || path.split('/').some((part) => !part || part === '.' || part === '..' || /[. ]$/u.test(part))) {
    throw new Error(`交付相对路径无效：${path}`);
  }
  return path;
}

export function regularFiles(root, owner = root) {
  const paths = [];
  const visit = (directory) => {
    assertOwnedPath({ baseRoot: owner, target: directory, allowBase: true, label: '交付目录' });
    for (const name of readdirSync(directory).sort()) {
      const path = resolve(directory, name);
      assertOwnedPath({ baseRoot: owner, target: path, label: '交付文件' });
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) throw new Error(`交付拒绝链接：${path}`);
      if (stat.isDirectory()) visit(path);
      else if (stat.isFile()) paths.push(slash(relative(root, path)));
      else throw new Error(`交付拒绝特殊文件：${path}`);
    }
  };
  visit(root);
  return paths;
}

export function inspectFrozenCandidate(candidatePath, { rootDir } = {}) {
  const candidateRoot = resolve(rootDir, candidatePath);
  assertOwnedPath({ baseRoot: rootDir, target: candidateRoot, label: '冻结候选根' });
  if (!existsSync(candidateRoot)) throw new Error(`冻结候选不存在：${candidateRoot}`);
  const candidateId = basename(candidateRoot);
  const version = basename(dirname(candidateRoot));
  const candidatesRoot = dirname(dirname(candidateRoot));
  const targetOrDist = dirname(candidatesRoot);
  const historical = basename(targetOrDist) === 'dist';
  const distRoot = historical ? targetOrDist : dirname(targetOrDist);
  if (!/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/u.test(version)
    || basename(candidatesRoot) !== 'candidates') {
    throw new Error('冻结候选路径必须显式位于历史或平台目标 candidates 目录');
  }
  const discovered = historical ? null : findCandidateRaw({ rootDir, distRoot, candidateRoot, candidateId, version });
  const outputRoot = historical ? dirname(distRoot) : discovered.outputRoot;
  const reportRoot = resolve(outputRoot, 'reports/migrations/v2');
  const read = (name) => {
    const path = resolve(reportRoot, name);
    assertOwnedPath({ baseRoot: rootDir, target: path, label: '原候选证据' });
    if (!lstatSync(path).isFile()) throw new Error(`候选证据不是普通文件：${path}`);
    const bytes = readFileSync(path);
    return { value: JSON.parse(bytes), bytes, path, sha256: sha256(bytes) };
  };
  const raw = discovered?.raw ?? read('final-raw-receipt.json');
  const sourceRoot = resolve(raw.value.sourceBinding?.sourceRoot ?? '');
  assertOwnedPath({ baseRoot: rootDir, target: sourceRoot, allowBase: true, label: '候选 source owner' });
  const outputTarget = historical ? undefined : basename(targetOrDist);
  if (outputTarget !== undefined) {
    assert.equal(resolveOfslOutputBaseFromOutputRoot({ sourceRoot, outputRoot: distRoot, outputTarget }), outputRoot,
      '冻结候选输出根与原 Source 配置不一致');
  }
  const layout = resolveHistoricalOfslOutputLayout({ sourceRoot, outputBaseRoot: outputRoot, mode: 'release', candidateId, outputTarget });
  assert.equal(resolve(layout.paths.runRoot), candidateRoot, '冻结候选版本与原布局不一致');
  const final = read('final-receipt.json');
  const manifest = read('candidate-manifest.json');
  verifyFrozenFinalBinding({ raw, final, manifest, sourceRoot, outputRoot, candidateRoot, candidateId, version });
  const map = final.value.artifacts?.digestMap;
  assert.ok(map && !Array.isArray(map) && Object.keys(map).length, '冻结候选缺少 FINAL artifact 集合');
  assert.equal(final.value.artifacts.aggregateDigest, sha256OfCanonicalJson(map), '冻结候选 artifact aggregate 漂移');
  assert.equal(final.value.artifacts.count, Object.keys(map).length, '冻结候选 artifact count 漂移');
  for (const [path, expected] of Object.entries(map)) {
    safeRelative(path);
    assert.match(expected, /^[0-9a-f]{64}$/u);
    const physical = path.startsWith('reports/') ? resolve(outputRoot, path)
      : resolveReleaseArtifactPath(path, { sourceRoot, layout });
    assertOwnedPath({ baseRoot: rootDir, target: physical, label: '冻结 artifact' });
    if (!lstatSync(physical).isFile() || sha256(readFileSync(physical)) !== expected) throw new Error(`冻结候选 artifact 原字节不一致：${path}`);
  }
  const profiles = manifest.value.requiredProfiles?.map((row) => row.profile);
  assert.ok(Array.isArray(profiles) && profiles.length && new Set(profiles).size === profiles.length, '冻结候选 profile 集合无效');
  const sdkRoot = resolve(candidateRoot, 'sdk/modules');
  assert.deepEqual(readdirSync(sdkRoot).sort(), [...profiles].sort(), '冻结 SDK profile 集合漂移');
  const sdkFiles = regularFiles(sdkRoot, rootDir);
  const packages = new Map();
  for (const profile of profiles) {
    safeRelative(profile);
    const consumer = JSON.parse(readFileSync(resolve(sdkRoot, profile, 'consumer/consumer-manifest.json')));
    assert.ok(Array.isArray(consumer.packages) && consumer.packages.length, '冻结 consumer package 集合缺失');
    for (const item of consumer.packages) {
      assert.match(item.name, /^@openfsn\/(?:ofsl-[a-z0-9_-]+|ofstd)$/u);
      assert.equal(item.version, version, '消费包版本不一致');
      packages.set(item.name, { name: item.name, version, archiveName: npmArtifactFileName(item.name, version) });
    }
  }
  for (const path of sdkFiles) {
    const key = `dist/sdk/modules/${path}`;
    if (!Object.hasOwn(map, key)) throw new Error(`冻结 SDK 文件未由 FINAL 覆盖：${key}`);
  }
  for (const pkg of packages.values()) {
    pkg.source = resolve(candidateRoot, '_artifacts', pkg.archiveName);
    if (!Object.hasOwn(map, `dist/_artifacts/${pkg.archiveName}`)) throw new Error(`消费包未由 FINAL 覆盖：${pkg.archiveName}`);
    const metadata = readNpmPackageMetadata(pkg.source);
    assert.equal(metadata.manifest.name, pkg.name, '原归档包名不一致');
    assert.equal(metadata.manifest.version, version, '原归档版本不一致');
    if (['prepack', 'prepare', 'postpack'].some((key) => metadata.manifest.scripts?.[key])) throw new Error(`交付禁止执行原包 lifecycle：${pkg.name}`);
    pkg.manifest = metadata.manifest;
    pkg.sourceSha256 = map[`dist/_artifacts/${pkg.archiveName}`];
  }
  const deliveredArchiveNames = readdirSync(resolve(candidateRoot, '_artifacts')).filter((name) => name.endsWith(`-${version}.tgz`)).sort();
  assert.deepEqual(deliveredArchiveNames, [...packages.values()].map((pkg) => pkg.archiveName).sort(), '冻结消费包集合与原 consumer manifest 不一致');
  return { candidateRoot, candidateId, version, sourceRoot, outputRoot, layout, sdkRoot, sdkFiles, profiles,
    packages: [...packages.values()].sort((a, b) => a.name.localeCompare(b.name)), raw, final, manifest };
}

function findCandidateRaw({ rootDir, distRoot, candidateRoot, candidateId, version }) {
  const boundary = resolve(rootDir);
  const matches = [];
  for (let outputRoot = dirname(distRoot); ; outputRoot = dirname(outputRoot)) {
    const relation = relative(boundary, outputRoot);
    if (isAbsolute(relation) || relation === '..' || relation.startsWith(`..${sep}`)) {
      throw new Error('候选 raw 证据越过授权根');
    }
    const path = resolve(outputRoot, 'reports/migrations/v2/final-raw-receipt.json');
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (info) {
      assertOwnedPath({ baseRoot: boundary, target: path, label: '原候选 raw 证据' });
      if (info.isSymbolicLink() || !info.isFile()) throw new Error('候选 raw 证据不是普通文件');
      const bytes = readFileSync(path);
      const value = JSON.parse(bytes);
      const binding = value.sourceBinding;
      if (binding?.candidateId === candidateId && binding.releaseVersion === version
          && typeof binding.sourceRoot === 'string' && isAbsolute(binding.sourceRoot)
          && typeof binding.outputRoot === 'string' && typeof binding.deliveryRoot === 'string') {
        const sourceRoot = resolve(binding.sourceRoot);
        assertOwnedPath({ baseRoot: boundary, target: sourceRoot, allowBase: true, label: '候选 source owner' });
        if (resolve(sourceRoot, binding.outputRoot) === outputRoot
            && resolve(sourceRoot, binding.deliveryRoot) === resolve(candidateRoot, 'sdk/modules/ofstd')) {
          matches.push({ outputRoot, raw: { value, bytes, path, sha256: sha256(bytes) } });
        }
      }
    }
    if (outputRoot === boundary) break;
    const parent = dirname(outputRoot);
    if (parent === outputRoot) throw new Error('候选 raw 证据越过授权根');
  }
  if (matches.length !== 1) throw new Error('冻结候选必须唯一匹配原 raw 证据与输出根');
  return matches[0];
}

function verifyFrozenFinalBinding({ raw, final, manifest, sourceRoot, outputRoot, candidateRoot, candidateId, version }) {
  // 原 reader 绑定自身 Source 根；归档读取复用其 formal 合同并直接核对原 sourceBinding。
  const failures = validateFormalGateReceipt(raw.value, { gateName: 'candidate-final-raw-readback', expectedCommit: raw.value.commit, environment: {} });
  if (failures.length) throw new Error(`冻结候选 final raw 无效：${failures.join('；')}`);
  const binding = raw.value.sourceBinding;
  assert.equal(raw.value.sourceBindingDigest, sha256OfCanonicalJson(binding), '冻结 raw sourceBinding digest 漂移');
  assert.equal(resolve(sourceRoot, binding.outputRoot), outputRoot, '冻结 raw outputRoot 漂移');
  assert.equal(resolve(sourceRoot, binding.deliveryRoot), resolve(candidateRoot, 'sdk/modules/ofstd'), '冻结 raw deliveryRoot 漂移');
  for (const [entry, key, digestKey] of [[manifest, 'finalManifest', 'manifestDigest'], [final, 'finalReceipt', 'receiptDigest']]) {
    const { [digestKey]: declared, ...payload } = entry.value;
    assert.equal(declared, sha256OfCanonicalJson(payload), `冻结 ${key} canonical digest 漂移`);
    assert.equal(binding[key]?.sha256, entry.sha256, `冻结 ${key} raw digest 漂移`);
    assert.equal(binding[key]?.sizeBytes, entry.bytes.length, `冻结 ${key} raw size 漂移`);
    assert.equal(binding[key]?.path, `reports/migrations/v2/${key === 'finalManifest' ? 'candidate-manifest' : 'final-receipt'}.json`, '冻结 raw reference path 漂移');
    assert.equal(binding[key]?.[digestKey], declared, '冻结 raw canonical reference 漂移');
  }
  assert.equal(manifest.value.status, 'final-green');
  assert.equal(final.value.status, 'final-green');
  assert.equal(final.value.receiptName, 'FINAL_GREEN');
  assert.equal(manifest.value.version, version);
  assert.equal(manifest.value.releaseVersion, version);
  assert.equal(final.value.releaseVersion, version);
  assert.equal(binding.releaseVersion, version);
  assert.equal(binding.candidateId, candidateId);
  assert.match(raw.value.commit, /^(?!0{40}$)[0-9a-f]{40}$/u);
  assert.equal(manifest.value.dirtyState?.boundToCommit, true);
  assert.equal(manifest.value.dirtyState.sourceCommit, raw.value.commit);
  assert.equal(binding.commit, raw.value.commit);
  assert.equal(binding.commit, manifest.value.sourceCommit);
  for (const field of ['candidateId', 'migrationRunId', 'sourceCommit', 'sourceTreeDigest', 'cutoverDigest']) {
    const expected = field === 'sourceCommit' ? binding.commit : binding[field];
    assert.equal(manifest.value[field], expected, `冻结 manifest ${field} 漂移`);
    assert.equal(final.value[field], expected, `冻结 final ${field} 漂移`);
    assert.equal(final.value.coverage?.[field], expected, `冻结 coverage ${field} 漂移`);
    if (field.endsWith('Digest') || field === 'migrationRunId') assert.match(expected, /^[0-9a-f]{64}$/u);
  }
  assert.equal(final.value.coverageDigest, sha256OfCanonicalJson(final.value.coverage));
  assert.equal(manifest.value.receipts?.finalReceipt?.receiptDigest, final.value.receiptDigest);
  assert.equal(manifest.value.receipts?.finalReceipt?.coverageDigest, final.value.coverageDigest);
  assert.equal(manifest.value.receiptCoverageDigestMap?.final, final.value.coverageDigest);
  assert.equal(final.value.candidateManifest?.manifestDigest, manifest.value.previousManifestDigest);
  assert.equal(final.value.candidateManifest?.path, 'reports/migrations/v2/candidate-manifest.json', '冻结 final manifest reference path 漂移');
  assert.equal(manifest.value.receipts?.finalReceipt?.path, 'reports/migrations/v2/final-receipt.json', '冻结 manifest final reference path 漂移');
  assert.equal(final.value.candidateManifest?.manifestRevision, manifest.value.manifestRevision - 1);
  assert.equal(binding.finalManifest.manifestRevision, manifest.value.manifestRevision, '冻结 raw manifest revision 漂移');
  assert.ok(Number.isInteger(manifest.value.manifestRevision) && manifest.value.manifestRevision > 1, '冻结 manifest revision 无效');
}
