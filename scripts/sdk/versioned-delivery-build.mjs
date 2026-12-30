// 当前全模块本机构建的固定版本交付；复用原 profile/readback 与 CI reader，不重新编译。
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';
import { loadPackageApi } from '@openfsn/package-config/api';
import { parseArgs, resolveProfiles, validateProfileArtifacts } from '../build/build-active-profiles.mjs';
import { verifyOfslCiExecution } from '../ci/ofsl-ci.mjs';
import { assertOwnedPath } from '../fs/assert-owned-path.mjs';
import { loadModulesRegistry } from '../generator/load-sdk-targets.mjs';
import { createOfslOutputLayoutEnvironment, resolveOfslOutputBaseFromOutputRoot, resolveOfslOutputLayoutBinding } from '../lib/ofsl-output-layout.mjs';
import { classifyOfslNpmAlias, isOfslDependencyName } from '../lib/ofsl-npm-dependency-identity.mjs';
import { findOfslPackage, loadOfslPackagePlan, ofslNpmDependencies } from '../lib/ofsl-package-plan-loader.mjs';
import { readNpmPackageMetadata } from '../release/lib/npm-package-metadata.mjs';
import { npmArtifactFileName, repoRoot, resolvePackDescriptors } from './sdk-packages.mjs';
import { deriveSdkCompositionPackageMetadata } from './assemble-sdk-composition-package.mjs';
import { jsonBytes, regularFiles, safeRelative, sha256, slash } from './versioned-delivery-candidate.mjs';
import { assertEmptyDestination, collectSdkDeliveryPlatforms, deriveSdkManifests, repackPackageMetadata, resolveSdkDeliveryTarget, runTar, writeExclusive } from './versioned-delivery.mjs';

export function parseBuildDeliveryArgs(args) {
  const values = {};
  for (let index = 0; index < args.length; index += 1) {
    const [key, ...inline] = args[index].split('=');
    if (!['--from-build', '--ci-execution'].includes(key) || Object.hasOwn(values, key)) {
      throw new Error('本机构建交付只接受 --from-build <runRoot> --ci-execution <execution.json>，禁止混用候选、构建或清理参数');
    }
    const value = inline.length ? inline.join('=') : args[++index];
    if (!value || value.startsWith('--')) throw new Error(`本机构建交付 ${key} 缺少值`);
    values[key] = value;
  }
  if (!values['--from-build'] || !values['--ci-execution']) throw new Error('本机构建交付必须显式提供 --from-build 与 --ci-execution');
  return { runRoot: values['--from-build'], executionPath: values['--ci-execution'] };
}

function readOwned(path, rootDir) {
  assertOwnedPath({ baseRoot: rootDir, target: path, label: '本机构建交付输入' });
  if (!lstatSync(path).isFile()) throw new Error(`本机构建输入必须是普通文件：${path}`);
  return readFileSync(path);
}

function exactSet(actual, expected, label) {
  assert.deepEqual([...actual].sort(), [...expected].sort(), label);
  assert.equal(new Set(actual).size, actual.length, `${label} 含重复项`);
}

function validateArchiveDependencies(manifest, packagePlan, identity) {
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies', 'devDependencies']) {
    const entries = manifest[field] ?? {};
    assert.ok(entries && typeof entries === 'object' && !Array.isArray(entries), `${identity.name} ${field} 依赖必须是对象`);
    for (const [name, spec] of Object.entries(entries)) {
      assert.ok(typeof spec === 'string' && spec === spec.trim()
        && !/^(?:(?:git\+)?file:|link:|workspace:|(?:\.{1,2}|~)[\\/]|[\\/]|[A-Za-z]:)/iu.test(spec),
      `${identity.name} 依赖不得引用本地路径：${name}`);
      const alias = classifyOfslNpmAlias(spec);
      assert.ok(alias !== 'ofsl' && alias !== 'invalid', `${identity.name} 依赖别名无效或指向 OFSL，请使用规范包名：${name}`);
      assert.ok(field === 'dependencies' || !isOfslDependencyName(name), `${identity.name} 的 OFSL 依赖必须位于 dependencies：${name}`);
    }
  }
  const actual = Object.entries(manifest.dependencies ?? {}).filter(([name]) => isOfslDependencyName(name)).sort();
  const expected = Object.entries(ofslNpmDependencies(packagePlan, identity)).sort();
  assert.deepEqual(actual, expected, `${identity.name} 归档依赖与包计划不匹配`);
}

// 注入仅供隔离夹具验证数据边界；CLI 始终调用原 owner 的真实 readback 与 full CI verifier。
export function inspectBuiltVersion(args, { rootDir = repoRoot, environment = process.env,
  verifyCi = verifyOfslCiExecution, validateProfile = validateProfileArtifacts } = {}) {
  const selected = parseBuildDeliveryArgs(args);
  const runRoot = resolve(rootDir, selected.runRoot);
  assertOwnedPath({ baseRoot: rootDir, target: runRoot, label: '本机构建根' });
  if (!existsSync(runRoot)) throw new Error(`本机构建不存在：${runRoot}`);
  const parent = dirname(runRoot);
  const targetRoot = basename(parent) === 'development' ? dirname(parent) : parent;
  const outputTarget = basename(targetRoot);
  const outputBaseRoot = resolveOfslOutputBaseFromOutputRoot({ sourceRoot: rootDir, outputRoot: dirname(targetRoot), outputTarget });
  const layout = resolveOfslOutputLayoutBinding({ sourceRoot: rootDir,
    args: ['--output-root', outputBaseRoot, '--mode', 'development', '--output-target', outputTarget], environment });
  assert.equal(runRoot, resolve(layout.paths.runRoot), '本机构建必须为当前版本与目标的 development 布局');
  const version = layout.config.version;
  const registry = loadModulesRegistry({ rootDir });
  const profiles = resolveProfiles(parseArgs(['--all-profiles'], { registry }).profiles, registry);
  exactSet(profiles.flatMap((profile) => profile.moduleNames), Object.keys(registry.modules), '全部 contractUnit 集合不一致');
  const sdkRoot = resolve(layout.paths.sdk, 'modules');
  assertOwnedPath({ baseRoot: rootDir, target: sdkRoot, label: '本机构建 SDK 根' });
  exactSet(readdirSync(sdkRoot), profiles.map((profile) => profile.name), '本机构建 profile 集合不完整');
  const sdkBytes = new Map();
  const identities = new Map();
  const packagePlan = loadOfslPackagePlan({ rootDir, config: layout.config });
  const rememberIdentity = (name) => {
    const identity = findOfslPackage(packagePlan, name);
    identities.set(name, identity);
  };
  rememberIdentity('@openfsn/ofsl-runtime');
  rememberIdentity('@openfsn/ofsl-consumer-kit');
  for (const profile of profiles) {
    const profileRoot = resolve(sdkRoot, profile.name);
    const files = regularFiles(profileRoot, rootDir);
    const manifestBytes = readOwned(resolve(profileRoot, 'manifest.json'), rootDir);
    const manifest = JSON.parse(manifestBytes);
    assert.equal(manifest.releaseVersion, version, '本机构建 SDK 版本不一致');
    assert.ok(!manifest.deliverySurface || manifest.deliverySurface === 'full', '本机构建 SDK 必须为 full surface');
    exactSet(files.filter((path) => path !== 'manifest.json'), manifest.files?.map((file) => safeRelative(file.path)) ?? [], `SDK 文件集合漂移：${profile.name}`);
    for (const entry of manifest.files) {
      const bytes = readOwned(resolve(profileRoot, safeRelative(entry.path)), rootDir);
      assert.equal(bytes.length, entry.bytes, `SDK 文件大小漂移：${profile.name}/${entry.path}`);
      assert.equal(sha256(bytes), entry.sha256, `SDK 文件原字节漂移：${profile.name}/${entry.path}`);
      sdkBytes.set(`${profile.name}/${entry.path}`, bytes);
    }
    sdkBytes.set(`${profile.name}/manifest.json`, manifestBytes);
    validateProfile(profile, { rootDir, releaseVersion: version, layout });
    const descriptors = resolvePackDescriptors({ moduleNames: profile.moduleNames,
      compositionName: profile.kind === 'composition' ? profile.name : null, rootDir, generatedRoot: layout.paths.generated });
    for (const descriptor of descriptors) {
      rememberIdentity(descriptor.pkg.name);
    }
    const consumer = JSON.parse(sdkBytes.get(`${profile.name}/consumer/consumer-manifest.json`));
    const expected = ['@openfsn/ofsl-runtime', '@openfsn/ofsl-consumer-kit',
      ...descriptors.map((descriptor) => descriptor.pkg.name)];
    exactSet(consumer.packages?.map((pkg) => pkg.name) ?? [], expected, `consumer 包集合漂移：${profile.name}`);
    for (const pkg of consumer.packages) assert.equal(pkg.version, findOfslPackage(packagePlan, pkg.name).version, 'consumer 包版本漂移');
  }
  resolveSdkDeliveryTarget({ profiles: profiles.map((profile) => profile.name), sdkBytes,
    expectedTarget: layout.paths.outputTarget });
  const artifactsRoot = resolve(layout.paths.packages);
  assertOwnedPath({ baseRoot: rootDir, target: artifactsRoot, label: '本机构建包根' });
  const archiveNames = [...identities.values()].map((identity) => npmArtifactFileName(identity.name, identity.version));
  exactSet(regularFiles(artifactsRoot, rootDir).filter((path) => path.endsWith('.tgz')), archiveNames, '本机构建消费包精确集合不一致');
  const packages = [...identities.values()].sort((a, b) => a.name.localeCompare(b.name)).map((identity) => {
    const archiveName = npmArtifactFileName(identity.name, identity.version);
    const source = resolve(artifactsRoot, archiveName);
    const bytes = readOwned(source, rootDir);
    const metadata = readNpmPackageMetadata(source);
    assert.equal(metadata.manifest.name, identity.name, '归档包名不一致');
    assert.equal(metadata.manifest.version, identity.version, '归档版本不一致');
    assert.equal(metadata.manifest.openfsn?.v2Status, undefined, '新构建包禁止旧 v2Status');
    validateArchiveDependencies(metadata.manifest, packagePlan, identity);
    return { name: identity.name, version: identity.version, archiveName, source, bytes, sourceSha256: sha256(bytes),
      composition: identity.id.startsWith('composition:'), manifest: metadata.manifest };
  });
  const executionPath = resolve(rootDir, selected.executionPath);
  assert.equal(basename(executionPath), 'execution.json', '本机构建交付必须读取原 execution.json');
  const executionBytes = readOwned(executionPath, rootDir);
  const execution = JSON.parse(executionBytes);
  assert.equal(execution.profile, 'full', '本机构建交付只接受 full CI');
  const coverage = verifyCi({ sourceRoot: rootDir, profile: 'full', evidencePath: executionPath,
    environment: createOfslOutputLayoutEnvironment(layout, environment), layout });
  assert.equal(coverage.executionComplete, true, `full CI 未完整执行：${coverage.executionIncompleteReasons?.join('；') ?? ''}`);
  exactSet([...(coverage.executedStages ?? []), ...(coverage.verifiedReusedStages ?? [])], coverage.requiredStages, 'full CI 必需 stage 覆盖缺失');
  const evidenceBytes = new Map([['execution.json', executionBytes]]);
  // 本次全量运行必须自包含，不能将历史 reused 链冒充此次真实执行。
  assert.equal(coverage.verifiedReusedStages.length, 0, '本机构建交付必须使用此次完整执行，不能复用旧 CI');
  for (const stage of execution.stages) {
    for (const raw of Object.values(stage.raw ?? {})) {
      const path = safeRelative(raw.path);
      const bytes = readOwned(resolve(dirname(executionPath), path), rootDir);
      assert.equal(bytes.length, raw.bytes, 'CI raw 大小漂移');
      assert.equal(sha256(bytes), raw.sha256, 'CI raw 原字节漂移');
      evidenceBytes.set(path, bytes);
    }
  }
  assert.equal(sha256(readOwned(executionPath, rootDir)), sha256(executionBytes), 'CI execution 读取期间漂移');
  return { rootDir, layout, runRoot, sdkRoot, version, profiles: profiles.map((profile) => profile.name),
    units: profiles.flatMap((profile) => profile.moduleNames), sdkBytes, packages, executionPath, evidenceBytes, coverage };
}

export function prepareBuiltPackageApi(pkg, { rootDir, apiPath, staging }) {
  assert.equal(sha256(readOwned(pkg.source, rootDir)), pkg.sourceSha256, '构建归档在预检后漂移');
  if (['@openfsn/ofsl-runtime', '@openfsn/ofsl-consumer-kit'].includes(pkg.name)) return null;
  // 独立预检入口同样先执行归档安全准入，禁止在未验证路径或成员类型时解包。
  const manifest = readNpmPackageMetadata(pkg.source).manifest;
  assert.equal(manifest.name, pkg.name, '归档包名不一致');
  assert.equal(manifest.version, pkg.version, '归档版本不一致');
  const unpack = resolve(staging, basename(pkg.archiveName, '.tgz'));
  mkdirSync(unpack);
  runTar(['-xzf', pkg.source, '-C', unpack], staging);
  const packageRoot = resolve(unpack, 'package');
  const before = readFileSync(resolve(packageRoot, 'package.json'));
  const derived = pkg.composition ? deriveSdkCompositionPackageMetadata(before, { apiPath }) : before;
  const exported = JSON.parse(derived).exports?.['./api'];
  assert.equal(typeof exported, 'string', `消费包未公开 ./api：${pkg.name}`);
  const catalogPath = safeRelative(exported.replace(/^\.\//u, ''));
  // 身份、fragments 和 bindings 均由原正式 reader 验证，不能从目录存在推断合法。
  loadPackageApi({ packageRoot, apiPath: catalogPath });
  assert.equal(sha256(readOwned(pkg.source, rootDir)), pkg.sourceSha256, '构建归档在 API 读取期间漂移');
  return { before, derived, catalogPath };
}

export async function deliverBuiltVersion(args, options = {}) {
  const build = inspectBuiltVersion(args, options);
  const { rootDir, version, sdkBytes, packages } = build;
  if (build.layout.paths.fixed) {
    throw new Error('新固定目录需要 openfsn_modules 组件交付；当前入口仅支持原 SDK 布局');
  }
  const destination = resolve(build.layout.paths.outputRoot, build.layout.paths.outputTarget, 'releases', version);
  assertEmptyDestination(destination, rootDir);
  if (existsSync(destination)) throw new Error(`版本交付根已存在，禁止覆盖：${destination}`);
  const taskRoot = resolve(rootDir, 'temp/versioned-delivery');
  assertOwnedPath({ baseRoot: rootDir, target: taskRoot, label: '本机构建交付暂存' });
  mkdirSync(taskRoot, { recursive: true });
  if (!existsSync(resolve(taskRoot, 'README.md'))) writeFileSync(resolve(taskRoot, 'README.md'), '# 版本交付暂存\n每次运行使用独占子目录；成功后只清理自己的子目录，失败保留现场。\n', { flag: 'wx' });
  const staging = mkdtempSync(resolve(taskRoot, 'build-delivery-'));
  writeFileSync(resolve(staging, 'README.md'), '# 本机构建交付预检\n仅用于本次包 API 原入口读取；不运行脚本、不编译，失败保留现场。\n', { flag: 'wx' });
  const projections = new Map(packages.map((pkg) => [pkg.name, prepareBuiltPackageApi(pkg,
    { rootDir, apiPath: build.layout.config.api, staging })]));
  // 校验完成前不创建正式目录；读取后的内存字节是本次交付唯一输入。
  const metadataChanges = [];
  const archiveRoot = resolve(staging, 'archives');
  mkdirSync(archiveRoot);
  for (const pkg of packages) {
    const projection = projections.get(pkg.name);
    if (!projection || projection.before.equals(projection.derived)) continue;
    assert.equal(sha256(readOwned(pkg.source, rootDir)), pkg.sourceSha256, '构建归档在 metadata 派生前漂移');
    const target = resolve(archiveRoot, pkg.archiveName);
    const projected = repackPackageMetadata({ pkg, derived: projection.derived, staging, target, rootDir, packOne: options.packOne });
    loadPackageApi({ packageRoot: projected.packageRoot, apiPath: projection.catalogPath });
    pkg.deliveryBytes = readFileSync(target);
    pkg.unchangedPayloadFileCount = projected.payloadFiles;
    metadataChanges.push({ path: `packages/${pkg.archiveName}!package.json`, reason: 'public-api-export',
      sourceSha256: projected.sourceMetadataSha256, sha256: sha256(projection.derived) });
    assert.equal(sha256(readOwned(pkg.source, rootDir)), pkg.sourceSha256, '构建归档在 metadata 派生期间漂移');
  }
  for (const pkg of packages) assert.equal(sha256(readOwned(pkg.source, rootDir)), pkg.sourceSha256, '构建归档在最终交付前漂移');
  for (const [path, bytes] of sdkBytes) assert.equal(sha256(readOwned(resolve(build.sdkRoot, path), rootDir)), sha256(bytes), `SDK 在预检后漂移：${path}`);
  for (const [path, bytes] of build.evidenceBytes) assert.equal(sha256(readOwned(resolve(dirname(build.executionPath), path), rootDir)), sha256(bytes), `CI 在预检后漂移：${path}`);
  for (const [path, bytes] of sdkBytes) {
    if (!path.endsWith('/package.json')) continue;
    const pkg = packages.find((item) => item.composition && item.name === JSON.parse(bytes).name);
    if (!pkg) continue;
    const derived = deriveSdkCompositionPackageMetadata(bytes, { apiPath: build.layout.config.api });
    if (!bytes.equals(derived)) {
      sdkBytes.set(path, derived);
      metadataChanges.push({ path: `sdk/modules/${path}`, reason: 'public-api-export', sourceSha256: sha256(bytes), sha256: sha256(derived) });
    }
  }
  assertEmptyDestination(destination, rootDir);
  mkdirSync(dirname(destination), { recursive: true });
  assertOwnedPath({ baseRoot: rootDir, target: destination, label: '本机构建交付根' });
  mkdirSync(destination);
  writeExclusive(destination, '.delivery-in-progress', Buffer.alloc(0));
  const packageRows = packages.map((pkg) => {
    const path = `packages/${pkg.archiveName}`;
    const bytes = pkg.deliveryBytes ?? pkg.bytes;
    writeExclusive(destination, path, bytes);
    return { name: pkg.name, version: pkg.version, path, sourceSha256: pkg.sourceSha256, sha256: sha256(bytes),
      ...(pkg.unchangedPayloadFileCount === undefined ? {} : { unchangedPayloadFileCount: pkg.unchangedPayloadFileCount }) };
  });
  deriveSdkManifests({ candidate: build, sdkBytes, changes: metadataChanges, packageRows, archiveDigests: true });
  for (const [path, bytes] of sdkBytes) writeExclusive(destination, `sdk/modules/${path}`, bytes);
  for (const [path, bytes] of build.evidenceBytes) writeExclusive(destination, `evidence/ci/${path}`, bytes);
  const scope = '本机全部 profile 的构建、SDK 与消费包固定交付，保留原构建 payload 与资产身份，仅投影公共 metadata 和路径清单；未改变包保留原 tgz 字节；full CI 为当前 Source 的本机执行，不证明原包已绑定当前 receipt；固定包按自身 manifest、Assets 及消费者结果验收；不代表 2.0 frozen A/B、raw GO 或 2.8 全平台正式 release';
  writeExclusive(destination, 'README.md', Buffer.from(`# OFSL ${version} 本机构建交付\n\n${scope}。\n\n固定包位于 packages/；完整 SDK 位于 sdk/modules/<profile>/。包名、版本与字节摘要见 delivery-receipt.json；可以整体迁移本版本目录。\n`));
  const receipt = { schemaVersion: 'ofsl-versioned-delivery@1', status: 'local-build-delivery', version, scope,
    outputTarget: build.layout.paths.outputTarget,
    platforms: collectSdkDeliveryPlatforms({ profiles: build.profiles, sdkBytes }), profiles: build.profiles, contractUnits: build.units,
    source: { kind: 'local-build', runRoot: slash(relative(rootDir, build.runRoot)),
      ciExecution: { path: slash(relative(rootDir, build.executionPath)), sha256: sha256(build.evidenceBytes.get('execution.json')) } },
    ciCoverage: build.coverage, packages: packageRows, metadataChanges,
    files: regularFiles(destination, rootDir).filter((path) => path !== '.delivery-in-progress').map((path) => {
      const bytes = readFileSync(resolve(destination, path));
      return { path, bytes: bytes.length, sha256: sha256(bytes) };
    }) };
  writeExclusive(destination, 'delivery-receipt.json', jsonBytes(receipt));
  assertOwnedPath({ baseRoot: taskRoot, target: staging, label: '本次交付预检暂存清理' });
  rmSync(staging, { recursive: true });
  rmSync(resolve(destination, '.delivery-in-progress'));
  console.log(`[OFSL sdk] 本机构建版本交付完成：${destination}（${packages.length} 个消费包）`);
  return { destination, receipt };
}
