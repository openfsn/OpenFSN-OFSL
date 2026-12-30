// 已验收候选的本地版本分发：只派生包元数据与路径清单，禁止重新生成或编译。
import assert from 'node:assert/strict';
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { assertOwnedPath } from '../fs/assert-owned-path.mjs';
import { repoRoot } from './sdk-packages.mjs';
import { readNpmPackageMetadata } from '../release/lib/npm-package-metadata.mjs';
import { inspectFrozenCandidate, jsonBytes, regularFiles, safeRelative, sha256, slash } from './versioned-delivery-candidate.mjs';
import { resolveOfslOutputLayout } from '../lib/ofsl-output-layout.mjs';
import { resolveNativeConsumerTarget } from '../native/native-artifact-specs.mjs';
import { isNativeDeliveryAsset } from './build-consumer-manifest.mjs';

export function derivePackageMetadata(bytes) {
  const value = JSON.parse(bytes);
  if (!Object.hasOwn(value.openfsn ?? {}, 'v2Status')) return bytes;
  const { v2Status: _removed, ...metadata } = value.openfsn;
  value.openfsn = { ...metadata, sdkLayout: 'owner-parts' };
  return jsonBytes(value);
}

export function collectSdkDeliveryPlatforms({ profiles, sdkBytes }) {
  return [...new Set(profiles.flatMap((profile) => {
    const consumer = JSON.parse(sdkBytes.get(`${profile}/consumer/consumer-manifest.json`));
    return consumer.nativeAssets.map((asset) => `${asset.platform}-${asset.arch}`);
  }))].sort();
}

export function resolveSdkDeliveryTarget({ profiles, sdkBytes, expectedTarget } = {}) {
  const targets = new Set();
  for (const profile of profiles) {
    const consumer = JSON.parse(sdkBytes.get(`${profile}/consumer/consumer-manifest.json`));
    if (!Array.isArray(consumer.nativeAssets)) throw new Error('交付缺少资产声明');
    let web = false;
    let native = false;
    for (const asset of consumer.nativeAssets) {
      const path = safeRelative(asset.path);
      const bytes = sdkBytes.get(`${profile}/${path}`);
      if (!Buffer.isBuffer(bytes) || bytes.length !== asset.bytes || sha256(bytes) !== asset.sha256) {
        throw new Error(`交付资产原字节与 manifest 不一致：${profile}/${path}`);
      }
      if (asset.kind === 'wasm_module') {
        if (asset.platform !== 'wasm32' || asset.arch !== 'wasm32' || !path.endsWith('.wasm')) {
          throw new Error('WASM 资产目标或路径不一致');
        }
        web = true;
        continue;
      }
      const demoMatch = /^modules\/([a-z][a-z0-9_]*)\/(?:c|cpp)\/bin\/linux-x64\/ofsl_\1_demo$/u.exec(path);
      const posixDemo = asset.kind === 'file' && asset.platform === 'linux' && asset.arch === 'x64'
        && demoMatch && isNativeDeliveryAsset(path, [demoMatch[1]]);
      if (!posixDemo && !['native_dynamic_library', 'native_static_or_import_library', 'native_demo_executable'].includes(asset.kind)) {
        throw new Error('交付资产类型无效');
      }
      const target = resolveNativeConsumerTarget(asset.platform, asset.arch);
      if (!path.split('/').some((part) => [target.deliveryDirectory, target.releasePlatform, target.outputTarget].includes(part))) {
        throw new Error('Native 资产路径与目标不一致');
      }
      const extension = posixDemo ? '' : asset.kind === 'native_dynamic_library' ? target.sharedExtension
        : asset.kind === 'native_static_or_import_library' ? (asset.platform === 'windows' ? '.lib' : '.a') : '.exe';
      if (!path.toLowerCase().endsWith(extension)) throw new Error('Native 资产类型与文件扩展名不一致');
      native = true;
      targets.add(target.outputTarget);
    }
    if (!web || !native) throw new Error(`profile ${profile} 必须包含实际 Web 与 Native 资产`);
  }
  if (targets.size !== 1) throw new Error('交付必须明确且仅包含一个 Native 目标');
  const target = [...targets][0];
  if (expectedTarget !== undefined && expectedTarget !== target) throw new Error('交付路径目标与实际 Native 资产不一致');
  return target;
}

export function runTar(args, cwd) {
  const result = spawnSync('tar', args, { cwd, shell: false, timeout: 30_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
  if (result.error || result.status !== 0) throw new Error(`版本交付 tar 失败：${result.error?.message ?? result.stderr?.toString('utf8')}`);
}

export function writeExclusive(root, path, bytes) {
  const target = resolve(root, safeRelative(path));
  assertOwnedPath({ baseRoot: root, target, label: '版本交付写入' });
  mkdirSync(dirname(target), { recursive: true });
  assertOwnedPath({ baseRoot: root, target, label: '版本交付写入' });
  writeFileSync(target, bytes, { flag: 'wx' });
}

export function assertEmptyDestination(root, rootDir) {
  assertOwnedPath({ baseRoot: rootDir, target: root, label: '版本交付根' });
  if (existsSync(root) && (!lstatSync(root).isDirectory() || readdirSync(root).length)) throw new Error(`版本交付根已存在且非空，禁止覆盖：${root}`);
}

export function parseCandidateArgs(args) {
  if (args.length === 1 && args[0].startsWith('--from-candidate=') && args[0].slice(17)) return args[0].slice(17);
  if (args.length === 2 && args[0] === '--from-candidate' && args[1] && !args[1].startsWith('--')) return args[1];
  throw new Error('冻结候选交付只接受 --from-candidate <path>，禁止混用构建、输出或清理参数');
}

export function repackPackageMetadata({ pkg, derived, staging, target, rootDir, packOne }) {
  assert.equal(typeof packOne, 'function', 'metadata 派生须使用正式 packOne');
  const unpackRoot = resolve(staging, `metadata-${basename(pkg.archiveName, '.tgz')}`);
  mkdirSync(unpackRoot);
  // 调用方先以 readNpmPackageMetadata 验证归档成员路径、类型及重复项。
  runTar(['-xzf', pkg.source, '-C', unpackRoot], staging);
  const packageRoot = resolve(unpackRoot, 'package');
  const original = new Map(regularFiles(packageRoot, rootDir).map((path) => [path, sha256(readFileSync(resolve(packageRoot, path)))]));
  writeFileSync(resolve(packageRoot, 'package.json'), derived);
  packOne({ name: pkg.name, dir: packageRoot }, 'npm', dirname(target), {
    stagingRoot: resolve(staging, 'pack'),
    environment: { ...process.env, NPM_CONFIG_IGNORE_SCRIPTS: 'true', npm_config_ignore_scripts: 'true' },
  });
  readNpmPackageMetadata(target);
  const readbackRoot = resolve(unpackRoot, 'readback');
  mkdirSync(readbackRoot);
  runTar(['-xzf', target, '-C', readbackRoot], staging);
  const readbackPackage = resolve(readbackRoot, 'package');
  assert.deepEqual(regularFiles(readbackPackage, rootDir).sort(), [...original.keys()].sort(), `交付包成员集合变化：${pkg.name}`);
  for (const [path, expected] of original) {
    assert.equal(sha256(readFileSync(resolve(readbackPackage, path))), path === 'package.json' ? sha256(derived) : expected,
      `交付包 payload 字节变化：${pkg.name}/${path}`);
  }
  return { payloadFiles: original.size - 1, sourceMetadataSha256: original.get('package.json'), packageRoot: readbackPackage };
}

export async function deliverFrozenCandidate(args, { packOne, rootDir = repoRoot } = {}) {
  const selected = parseCandidateArgs(args);
  const candidate = inspectFrozenCandidate(selected, { rootDir });
  const sdkBytes = new Map(candidate.sdkFiles.map((path) => {
    const bytes = readFileSync(resolve(candidate.sdkRoot, path));
    assert.equal(sha256(bytes), candidate.final.value.artifacts.digestMap[`dist/sdk/modules/${path}`], `冻结 SDK 在交付读取时漂移：${path}`);
    return [path, bytes];
  }));
  const target = resolveSdkDeliveryTarget({ profiles: candidate.profiles, sdkBytes,
    expectedTarget: candidate.layout.paths.outputTarget });
  const deliveryLayout = resolveOfslOutputLayout({ sourceRoot: candidate.sourceRoot, outputBaseRoot: rootDir,
    outputTarget: target });
  if (deliveryLayout.paths.version !== candidate.version) throw new Error('冻结候选版本与原 Source 不一致');
  const destination = resolve(deliveryLayout.paths.outputRoot, target, 'releases', candidate.version);
  assertEmptyDestination(destination, rootDir);
  // 所有候选与 SDK 实物已预检，目标以 mkdir 独占；失败保留现场而不回滚或覆写。
  mkdirSync(dirname(destination), { recursive: true });
  if (existsSync(destination)) {
    writeFileSync(resolve(destination, '.delivery-in-progress'), '', { flag: 'wx' });
  } else {
    mkdirSync(destination);
    writeFileSync(resolve(destination, '.delivery-in-progress'), '', { flag: 'wx' });
  }
  const taskRoot = resolve(rootDir, 'temp/versioned-delivery');
  assertOwnedPath({ baseRoot: rootDir, target: taskRoot, label: '版本交付独占暂存' });
  mkdirSync(taskRoot, { recursive: true });
  if (!existsSync(resolve(taskRoot, 'README.md'))) writeFileSync(resolve(taskRoot, 'README.md'), '# 版本交付暂存\n每次运行使用独占子目录；成功后只清理自己的子目录，失败保留现场。\n', { flag: 'wx' });
  const staging = mkdtempSync(resolve(taskRoot, 'delivery-'));
  writeFileSync(resolve(staging, 'README.md'), '# 版本交付暂存\n本目录仅存本次冻结候选元数据派生与归档字节比对；失败保留现场。\n', { flag: 'wx' });
  const packageRows = [];
  const changes = [];
  for (const [path, bytes] of sdkBytes) {
    if (!path.endsWith('/package.json')) continue;
    const derived = derivePackageMetadata(bytes);
    if (!bytes.equals(derived)) {
      sdkBytes.set(path, derived);
      changes.push({ path: `sdk/modules/${path}`, reason: 'package-layout-metadata', sourceSha256: sha256(bytes), sha256: sha256(derived) });
    }
  }
  mkdirSync(resolve(destination, 'packages'));
  for (const pkg of candidate.packages) {
    const target = resolve(destination, 'packages', pkg.archiveName);
    assertOwnedPath({ baseRoot: destination, target, label: '版本交付包' });
    assert.equal(sha256(readFileSync(pkg.source)), pkg.sourceSha256, `冻结包在交付读取时漂移：${pkg.name}`);
    const sourceMetadata = jsonBytes(pkg.manifest);
    const derived = derivePackageMetadata(sourceMetadata);
    let payloadFiles;
    if (!sourceMetadata.equals(derived)) {
      const projected = repackPackageMetadata({ pkg, derived, staging, target, rootDir, packOne });
      payloadFiles = projected.payloadFiles;
      changes.push({ path: `packages/${pkg.archiveName}!package.json`, reason: 'package-layout-metadata',
        sourceSha256: projected.sourceMetadataSha256, sha256: sha256(derived) });
    } else {
      copyFileSync(pkg.source, target, constants.COPYFILE_EXCL);
    }
    const delivered = readNpmPackageMetadata(target).manifest;
    assert.equal(delivered.name, pkg.name);
    assert.equal(delivered.version, candidate.version);
    assert.equal(delivered.openfsn?.v2Status, undefined);
    packageRows.push({ name: pkg.name, version: candidate.version, path: `packages/${pkg.archiveName}`,
      sourceSha256: pkg.sourceSha256, sha256: sha256(readFileSync(target)), ...(payloadFiles === undefined ? {} : { unchangedPayloadFileCount: payloadFiles }) });
  }
  deriveSdkManifests({ candidate, sdkBytes, changes, packageRows });
  for (const [path, bytes] of sdkBytes) writeExclusive(destination, `sdk/modules/${path}`, bytes);
  for (const [name, file] of [['candidate-manifest.json', candidate.manifest], ['final-receipt.json', candidate.final], ['final-raw-receipt.json', candidate.raw]]) {
    writeExclusive(destination, `evidence/${name}`, file.bytes);
  }
  const platforms = collectSdkDeliveryPlatforms({ profiles: candidate.profiles, sdkBytes });
  const receipt = {
    schemaVersion: 'ofsl-versioned-delivery@1', status: 'local-versioned-delivery', version: candidate.version,
    scope: '已验收候选的本地版本分发；未重跑 A/B，不代表全平台安全或网络发布',
    source: { candidateId: candidate.candidateId, sourceCommit: candidate.final.value.sourceCommit,
      sourceTreeDigest: candidate.final.value.sourceTreeDigest, candidatePath: slash(relative(rootDir, candidate.candidateRoot)),
      inputs: Object.fromEntries([['manifest', candidate.manifest], ['final', candidate.final], ['raw', candidate.raw]].map(([name, file]) => [name, { sha256: file.sha256, bytes: file.bytes.length }])) },
    outputTarget: target, platforms, packages: packageRows, metadataChanges: changes,
    files: [...regularFiles(destination, rootDir)].filter((path) => path !== '.delivery-in-progress').map((path) => {
      const bytes = readFileSync(resolve(destination, path));
      return { path, bytes: bytes.length, sha256: sha256(bytes) };
    }),
  };
  writeExclusive(destination, 'README.md', Buffer.from(`# OFSL ${candidate.version} 本地版本交付\n\n固定包位于 packages/；完整 SDK 位于 sdk/modules/<profile>/。包含平台：${platforms.join('、')}。\n\n包名、版本、相对路径和原件/派生 SHA-256 见 delivery-receipt.json。可整体迁移本版本目录；消费不依赖原 temp 路径。\n\n本目录只派生原候选的包布局元数据与交付清单，未重跑 A/B，不代表全平台安全或网络发布。原证据字节保存在 evidence/。\n`));
  const readmeBytes = readFileSync(resolve(destination, 'README.md'));
  receipt.files.push({ path: 'README.md', bytes: readmeBytes.length, sha256: sha256(readmeBytes) });
  writeExclusive(destination, 'delivery-receipt.json', jsonBytes(receipt));
  // 成功后仅清除此运行自己创建的暂存及锁文件；失败均保留。
  assertOwnedPath({ baseRoot: taskRoot, target: staging, label: '本次版本交付暂存清理' });
  rmSync(staging, { recursive: true });
  rmSync(resolve(destination, '.delivery-in-progress'));
  console.log(`[OFSL sdk] 本地版本交付完成：${destination}（${packageRows.length} 个固定版本消费包）`);
  return { destination, receipt };
}

export function deriveSdkManifests({ candidate, sdkBytes, changes, packageRows, archiveDigests = false }) {
  for (const profile of candidate.profiles) {
    const prefix = `${profile}/`;
    const packageDirectories = new Map();
    for (const [path, bytes] of sdkBytes) {
      if (path.startsWith(prefix) && path.endsWith('/package.json')) {
        const name = JSON.parse(bytes).name;
        // 同名 ts/js 副本优先正式 TypeScript 入口。
        if (!packageDirectories.has(name) || path.includes('/ts/')) packageDirectories.set(name, slash(dirname(path.slice(prefix.length))));
      }
    }
    const update = (path, transform) => {
      const before = sdkBytes.get(path);
      assert.ok(before, `SDK 派生清单缺失：${path}`);
      const after = jsonBytes(transform(JSON.parse(before)));
      sdkBytes.set(path, after);
      if (!before.equals(after)) changes.push({ path: `sdk/modules/${path}`, reason: 'relocatable-delivery-manifest', sourceSha256: sha256(before), sha256: sha256(after) });
    };
    const packageRow = (name) => packageRows.find((row) => row.name === name)
      ?? (() => { throw new Error(`交付包缺失：${name}`); })();
    const packageArtifact = (name) => ({ path: `../../../${packageRow(name).path}`, exists: true,
      ...(archiveDigests ? { sha256: packageRow(name).sha256 } : {}) });
    update(`${profile}/consumer/consumer-manifest.json`, (consumer) => {
      delete consumer.consumerHints;
      consumer.source = { sdkManifest: 'manifest.json' };
      for (const pkg of consumer.packages) {
        if (packageDirectories.has(pkg.name)) {
          pkg.directory = packageDirectories.get(pkg.name);
          pkg.metadataPath = `${pkg.directory}/package.json`;
        } else {
          delete pkg.directory;
          delete pkg.metadataPath;
        }
        pkg.artifact = packageArtifact(pkg.name);
      }
      for (const route of consumer.routes) if (route.artifact) route.artifact = packageArtifact(route.packageName);
      refreshFileReferences(consumer, profile, sdkBytes);
      return consumer;
    });
    update(`${profile}/consumer/native-assets.json`, (manifest) => {
      manifest.sourceConsumerManifest = 'consumer-manifest.json';
      refreshFileReferences(manifest, profile, sdkBytes);
      return manifest;
    });
    update(`${profile}/manifest.json`, (manifest) => {
      manifest.artifactsDir = '../../../packages';
      refreshFileReferences(manifest, profile, sdkBytes);
      return manifest;
    });
  }
}

function refreshFileReferences(value, profile, files) {
  if (!value || typeof value !== 'object') return;
  if (typeof value.path === 'string' && typeof value.sha256 === 'string') {
    const bytes = files.get(`${profile}/${value.path}`);
    if (bytes) {
      value.sha256 = sha256(bytes);
      if (Object.hasOwn(value, 'bytes')) value.bytes = bytes.length;
    }
  }
  for (const nested of Object.values(value)) if (typeof nested === 'object') refreshFileReferences(nested, profile, files);
}
