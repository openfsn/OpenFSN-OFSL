// 将单目标 SDK 包交付到版本槽，再登记平台索引。
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';
import { assertCandidateWritable, ensureOrdinaryCandidateOwner } from '../build/candidate-dirty-state.mjs';
import { assertOwnedDirectoryTree, assertOwnedPath } from '../fs/assert-owned-path.mjs';
import {
  listActiveModuleNames,
  loadModulesRegistry,
} from '../generator/load-sdk-targets.mjs';
import {
  createOfslOutputLayoutEnvironment,
  resolveOfslOutputBaseFromOutputRoot,
  resolveOfslOutputLayout,
} from '../lib/ofsl-output-layout.mjs';
import { loadOfslPackagePlan } from '../lib/ofsl-package-plan-loader.mjs';
import { resolveNativeArtifactTarget } from '../native/native-artifact-specs.mjs';
import { loadNativeLibraryPlan } from '../native/native-library-plan.mjs';
import { moduleListIncludesFilesystemOpfs } from './sdk-packages.mjs';
import { assertOfslBuildPlatformSelection, currentOfslNativePlatform } from '../lib/ofslBuildPlatforms.mjs';
import { releaseGitEnvironment } from '../release/lib/release-git-environment.mjs';
import { runReleaseProcess } from '../release/lib/release-utils.mjs';
import { readBoundFile } from './component-delivery-files.mjs';
import { readDeliveryComponent, readDeliveryReceipt, readPlatformIndex, updatePlatformIndex } from './component-delivery-index.mjs';
import { installComponents } from './install-components.mjs';
import { sha256, slash } from './versioned-delivery-candidate.mjs';

const receiptName = 'delivery-receipt.json';
const renameRetryWaitSignal = new Int32Array(new SharedArrayBuffer(4));
const RENAME_RETRY_DELAYS_MS = [50, 100, 200, 400, 800, 1500];

// Windows 杀毒或索引器在刚写完 DLL/ZIP 目录后可能短暂占用句柄，触发瞬时 EPERM/EBUSY；做有界重试。
function renameSyncWithRetry(source, destination) {
  for (let attempt = 0; attempt <= RENAME_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      renameSync(source, destination);
      return;
    } catch (error) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(error?.code) || attempt === RENAME_RETRY_DELAYS_MS.length) {
        throw error;
      }
      Atomics.wait(renameRetryWaitSignal, 0, 0, RENAME_RETRY_DELAYS_MS[attempt]);
    }
  }
}

function readSourceCommit(sourceRoot) {
  const result = runReleaseProcess('git', ['rev-parse', 'HEAD'], { cwd: sourceRoot, env: releaseGitEnvironment() });
  if (result.error) throw result.error;
  const commit = result.stdout?.trim();
  assert.ok(result.status === 0 && /^[a-f0-9]{40}$/u.test(commit ?? ''), '无法确认组件交付的 Source HEAD');
  return commit;
}

function createTaskRoot(sourceRoot) {
  const parent = resolve(sourceRoot, 'temp');
  assertOwnedPath({ baseRoot: sourceRoot, target: parent, label: '组件交付暂存根' });
  mkdirSync(parent, { recursive: true });
  const task = mkdtempSync(resolve(parent, 'sd-'));
  writeFileSync(resolve(task, 'README.md'), '# OFSL 组件交付暂存\n\n本目录归一次交付。提交失败时保留本次暂存和已替换的开发槽，便于核查。\n', { flag: 'wx' });
  return task;
}

function makeStagedSlot(task, destination) {
  const stage = resolve(task, basename(dirname(destination)), basename(destination));
  mkdirSync(stage, { recursive: true });
  return stage;
}

function writeReceipt(stage, receipt) {
  writeFileSync(resolve(stage, receiptName), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
}

function makeSlotDirectories(stage, slot, directories) {
  for (const directory of directories) mkdirSync(resolve(stage, relative(slot, directory)), { recursive: true });
}

function moveGeneratedBuildCache({ sourceRoot, destination, targetBuildRoot }) {
  assertOwnedDirectoryTree({ baseRoot: sourceRoot, target: destination, label: '本次组件构建输出' });
  const entries = readdirSync(destination, { withFileTypes: true });
  assert.deepEqual(entries.map(({ name }) => name), ['build'], '组件输出槽在发布前仅允许包含本次构建生成的 build 缓存');
  const buildRoot = resolve(destination, 'build');
  assert.equal(existsSync(targetBuildRoot), false, '组件交付暂存已包含 build 路径');
  assertOwnedDirectoryTree({ baseRoot: sourceRoot, target: buildRoot, label: '本次组件构建缓存' });
  renameSync(buildRoot, targetBuildRoot);
  try {
    rmdirSync(destination);
  } catch (error) {
    try {
      renameSync(targetBuildRoot, buildRoot);
    } catch (restoreError) {
      throw new AggregateError([error, restoreError], `无法恢复组件构建缓存：${destination}`);
    }
    throw error;
  }
}

function restoreGeneratedBuildCache({ sourceRoot, destination, targetBuildRoot }) {
  if (!existsSync(targetBuildRoot)) return;
  if (existsSync(destination)) {
    assertOwnedDirectoryTree({ baseRoot: sourceRoot, target: destination, label: '组件构建缓存恢复槽' });
    assert.deepEqual(readdirSync(destination), [], `拒绝恢复构建缓存到非空输出槽：${destination}`);
  } else {
    assertOwnedDirectoryTree({ baseRoot: sourceRoot, target: destination, label: '组件构建缓存恢复槽' });
    mkdirSync(destination, { recursive: true });
  }
  renameSync(targetBuildRoot, resolve(destination, 'build'));
}

function publishSlot({ sourceRoot, destination, stage, task, replaceDevelopment = false, adoptGeneratedBuildCache = false }) {
  assertOwnedDirectoryTree({ baseRoot: sourceRoot, target: stage, label: '本次组件包暂存' });
  const next = readDeliveryReceipt({ receiptPath: resolve(stage, receiptName) });
  if (adoptGeneratedBuildCache && next.receipt.stage === 'release') {
    throw new Error('固定交付槽禁止接管构建缓存目录');
  }
  const platformRoot = dirname(destination);
  assertOwnedPath({ baseRoot: sourceRoot, target: destination, label: '组件交付槽' });
  mkdirSync(platformRoot, { recursive: true });
  const lock = resolve(platformRoot, '.ofsl-delivery-write');
  writeFileSync(lock, basename(task), { flag: 'wx' });
  const prior = resolve(task, 'previous');
  // WHY：仅 development 槽保留增量 Botan 构建缓存；candidate 槽必须剥离未登记的中间 build 目录。
  const adoptedBuildTarget = next.receipt.stage === 'development'
    ? resolve(stage, 'build')
    : resolve(task, 'discarded-build');
  let movedPrior = false;
  let movedGeneratedBuildCache = false;
  let published = false;
  try {
    assertOwnedPath({ baseRoot: sourceRoot, target: destination, label: '组件交付槽' });
    if (existsSync(destination)) {
      const onlyBuildCache = !existsSync(resolve(destination, receiptName))
        && JSON.stringify(readdirSync(destination)) === JSON.stringify(['build']);
      if (adoptGeneratedBuildCache && onlyBuildCache) {
        moveGeneratedBuildCache({ sourceRoot, destination, targetBuildRoot: adoptedBuildTarget });
        movedGeneratedBuildCache = true;
      } else {
        if (!replaceDevelopment) throw new Error(`固定组件槽已存在，禁止覆盖：${destination}`);
        const old = readDeliveryReceipt({ receiptPath: resolve(destination, receiptName) });
        assert.equal(old.receipt.stage, 'development', '拒绝替换非开发槽');
        assert.equal(old.receipt.target, next.receipt.target, '开发槽目标不一致');
        assert.equal(old.receipt.version, next.receipt.version, '开发槽版本不一致');
        const previousPackages = new Map(old.packages.map(({ manifest }) => [manifest.name, manifest]));
        for (const { manifest } of next.packages) {
          const priorPackage = previousPackages.get(manifest.name);
          if (priorPackage?.version === manifest.version) {
            assert.equal(priorPackage.profile, manifest.profile, `同名同版本的不同 profile 须各用独立输出根：${manifest.name}`);
          }
        }
        renameSyncWithRetry(destination, prior);
        movedPrior = true;
      }
    }
    renameSyncWithRetry(stage, destination);
    published = true;
    return updatePlatformIndex({ platformRoot, receiptPath: resolve(destination, receiptName) });
  } catch (error) {
    if (published) renameSync(destination, stage);
    if (movedPrior) renameSync(prior, destination);
    if (movedGeneratedBuildCache) restoreGeneratedBuildCache({ sourceRoot, destination, targetBuildRoot: adoptedBuildTarget });
    throw error;
  } finally {
    unlinkSync(lock);
  }
}

function mergeProfile({ from, into, rows, packages, evidence, selection }) {
  for (const row of rows) {
    const previous = packages.get(row.name);
    if (previous) {
      assert.deepEqual(row, previous, `同槽组件身份或字节冲突：${row.name}`);
      continue;
    }
    for (const path of [row.root, row.archive.path]) {
      const destination = resolve(into, path);
      assertOwnedPath({ baseRoot: into, target: destination, label: row.name });
      mkdirSync(dirname(destination), { recursive: true });
      if (existsSync(destination)) throw new Error(`组件路径重复：${destination}`);
      renameSyncWithRetry(resolve(from, path), destination);
    }
    packages.set(row.name, row);
  }
  const sourceEvidence = resolve(from, evidence);
  if (existsSync(sourceEvidence)) renameSyncWithRetry(sourceEvidence, resolve(into, evidence, selection));
}

export function assertDatabaseWebValidationSelection({
  layout,
  selections,
  registry = null,
  releaseVersion = null,
  sourceRoot = layout?.paths?.sourceRoot,
} = {}) {
  const paths = layout?.paths;
  if (!paths || paths.mode !== 'development' || paths.outputTarget !== 'web' || paths.candidateId != null
      || releaseVersion != null || !Array.isArray(selections) || selections.length !== 1
      || selections[0]?.compositionName != null
      || !Array.isArray(selections[0]?.moduleNames)
      || selections[0].moduleNames.length !== 1 || selections[0].moduleNames[0] !== 'database') {
    throw new Error('Database Web validation-snapshot 仅允许 development、无 candidate 的单 database Web 目标');
  }
  const tempRoot = resolve(sourceRoot, 'temp');
  assertOwnedPath({ baseRoot: tempRoot, target: paths.outputBaseRoot, label: 'Database Web validation output root' });
  const modulesRegistry = registry ?? loadModulesRegistry({ rootDir: sourceRoot });
  if (modulesRegistry.modules?.database?.stage !== 'staged') {
    throw new Error('Database Web validation-snapshot 仅允许 modules.json 中 staged 的 database');
  }
  return true;
}

export async function buildUnifiedTrackForSelections({
  layout,
  selections,
  registry = null,
  packagePlan = null,
  databaseNativeValidation = false,
  databaseWebValidation = false,
  runCommand = null,
  nativeLibraryPlanFactory = loadNativeLibraryPlan,
} = {}) {
  const {
    collectNativeHeaderDependencyUnits,
    resolveAdmittedComponentCompositions,
    resolveTrackGenerationUnits,
    runNodeCommand,
    validateComponentSelection,
  } = await import('./component-package-build.mjs');
  const executeCommand = runCommand ?? runNodeCommand;
  const { sourceRoot, outputBaseRoot, mode, candidateId, outputTarget } = layout.paths;
  const isWeb = outputTarget === 'web';
  const loadedRegistry = registry ?? loadModulesRegistry({ rootDir: sourceRoot });
  const loadedPlan = packagePlan ?? loadOfslPackagePlan({ rootDir: sourceRoot, config: layout.config, modulesRegistry: loadedRegistry });
  const nativeTarget = isWeb ? null : resolveNativeArtifactTarget();
  const admittedCompositions = resolveAdmittedComponentCompositions({ registry: loadedRegistry, outputTarget, packagePlan: loadedPlan,
    nativeTarget });
  const failures = [];
  const activeUnits = new Set(listActiveModuleNames(failures, { registry: loadedRegistry }));
  if (failures.length) throw new Error(`组件交付只接受当前 active 单元：${failures.join('；')}`);
  for (const selection of selections) {
    validateComponentSelection({
      layout, moduleNames: selection.moduleNames, compositionName: selection.compositionName ?? null,
      registry: loadedRegistry, packagePlan: loadedPlan, activeUnits, admittedCompositions,
      databaseNativeValidation, databaseWebValidation,
    });
  }
  const allModuleNames = [...new Set(selections.flatMap((selection) => selection.moduleNames))];
  const extraNativeHeaderUnits = isWeb ? [] : collectNativeHeaderDependencyUnits({ moduleNames: allModuleNames, packagePlan: loadedPlan });
  const trackPlan = resolveTrackGenerationUnits({
    sourceRoot,
    config: layout.config,
    registry: loadedRegistry,
    packagePlan: loadedPlan,
    moduleNames: allModuleNames,
    extraNativeHeaderUnits,
    isWeb,
    nativeLibraryPlanFactory,
  });
  const common = ['--output-root', outputBaseRoot, '--mode', mode, '--output-target', outputTarget,
    ...(candidateId ? ['--candidate-id', candidateId] : [])];
  const environment = createOfslOutputLayoutEnvironment(layout);
  delete environment.OPENFSN_OFSL_DATABASE_VALIDATION_PURPOSE;
  if (databaseNativeValidation) environment.OPENFSN_OFSL_DATABASE_VALIDATION_PURPOSE = 'database-native-validation';
  else if (databaseWebValidation) environment.OPENFSN_OFSL_DATABASE_VALIDATION_PURPOSE = 'database-web-validation';

  const genSelection = trackPlan.generationUnits.length === 1
    ? ['--module', trackPlan.generationUnits[0]]
    : ['--modules', trackPlan.generationUnits.join(',')];
  executeCommand('scripts/generator/generate-from-idl.mjs', [...genSelection, '--out-dir', outputBaseRoot, ...common.slice(2)],
    { sourceRoot, environment });

  if (isWeb) {
    executeCommand('scripts/wasm/build-module-wasm.mjs',
      [allModuleNames.length === 1 ? '--module' : '--modules', allModuleNames.join(','), '--skip-generate', ...common],
      { sourceRoot, environment });
    if (moduleListIncludesFilesystemOpfs(allModuleNames, { rootDir: sourceRoot, registry: loadedRegistry })) {
      // RFC-0049 双产物变体：独立构建 pthread+WasmFS OPFS 变体，绝不污染默认非 pthread 主树。
      executeCommand('scripts/wasm/build-module-wasm.mjs', ['--module', 'filesystem_io', '--filesystem-opfs', '--skip-generate', ...common],
        { sourceRoot, environment });
    }
    executeCommand('scripts/sdk/build-sdk.mjs',
      [allModuleNames.length === 1 ? '--module' : '--modules', allModuleNames.join(','), ...common],
      { sourceRoot, environment });
    return { registry: loadedRegistry, packagePlan: loadedPlan, activeUnits, admittedCompositions, allModuleNames,
      generationUnits: trackPlan.generationUnits };
  }

  // 仅将全部纯 shared 库合入单一 CMake 主树；含静态库闭包的 uri/regexp/process 留待打包循环逐个最小独立构建，
  // 确保各自 ofsl_runtime.lib 与权限目录零膨胀且跨不同子集无 native-runtime.json 冲突。
  const sharedUnits = [...new Set(trackPlan.sharedLibraries.flatMap((library) => library.units))];
  if (sharedUnits.length > 0) {
    executeCommand('scripts/native/build-module-native.mjs', [
      sharedUnits.length === 1 ? '--module' : '--modules', sharedUnits.join(','),
      ...(sharedUnits.some((unit) => unit.startsWith('network_')) ? ['--enable-network-native-provider-migration'] : []),
      '--delivery-only', '--skip-generate', ...common,
    ], { sourceRoot, environment });
  }
  const staticUnits = [...new Set(trackPlan.staticLibraries.flatMap((library) => library.units))];
  return { registry: loadedRegistry, packagePlan: loadedPlan, activeUnits, admittedCompositions, allModuleNames,
    generationUnits: trackPlan.generationUnits, sharedPhysicalUnits: sharedUnits, staticPhysicalUnits: staticUnits };
}

export async function packComponentDelivery({
  layout,
  selections,
  packOne,
  databaseNativeValidation = false,
  databaseWebValidation = false,
  runCommand = null,
  nativeLibraryPlanFactory = loadNativeLibraryPlan,
}) {
  const { paths } = layout;
  assert.ok(paths.modules && selections.length > 0, '组件打包需要统一目录配置和至少一个 profile');
  if (databaseNativeValidation && databaseWebValidation) throw new Error('Native 与 Web database validation 不能混用');
  if (databaseNativeValidation && (paths.mode !== 'release' || !paths.candidateId || paths.outputTarget === 'web'
    || selections.length !== 1 || selections[0].compositionName || selections[0].moduleNames.join(',') !== 'database')) {
    throw new Error('SQLite Native 验证仅允许独立候选槽和单一 database Native 目标');
  }
  assertOfslBuildPlatformSelection(layout, {
    requiredTargets: [paths.outputTarget === 'web' ? 'web' : currentOfslNativePlatform()],
  });
  const registry = loadModulesRegistry({ rootDir: paths.sourceRoot });
  let databaseWebValidationLock = null;
  if (databaseWebValidation) {
    assertDatabaseWebValidationSelection({ layout, selections, registry, sourceRoot: paths.sourceRoot });
    databaseWebValidationLock = resolve(paths.outputBaseRoot, '.ofsl-database-web-validation-write');
    assertOwnedPath({ baseRoot: paths.outputBaseRoot, target: databaseWebValidationLock,
      label: 'Database Web validation 输出根锁' });
    writeFileSync(databaseWebValidationLock, 'database-web-validation\n', { flag: 'wx' });
  }
  try {
    if (databaseWebValidation && existsSync(paths.runRoot)) {
      throw new Error('Database Web validation-snapshot 不得覆盖现有组件槽');
    }
    if (paths.mode === 'release' && existsSync(paths.runRoot)) throw new Error('候选槽已存在，禁止覆盖');
    const destinationExistedBeforeBuild = existsSync(paths.runRoot);
    ensureOrdinaryCandidateOwner(layout);
    assertCandidateWritable(layout);
    const sourceCommit = readSourceCommit(paths.sourceRoot);
    const task = createTaskRoot(paths.sourceRoot);
    const stage = makeStagedSlot(task, paths.runRoot);
    makeSlotDirectories(stage, paths.runRoot, [paths.modules, paths.packages, paths.evidence]);
    const packages = new Map();
    const packagedSignatures = new Map();
    const evidence = relative(paths.runRoot, paths.evidence);
    const { buildComponentPackages, resolveAdmittedComponentCompositions, runNodeCommand } = await import('./component-package-build.mjs');
    const executeCommand = runCommand ?? runNodeCommand;
    if (typeof executeCommand !== 'function') throw new TypeError('组件交付 runCommand 必须是函数');
    const packagePlan = loadOfslPackagePlan({ rootDir: paths.sourceRoot, config: layout.config, modulesRegistry: registry });
    const useUnifiedPrebuild = selections.length > 1;
    let sharedContext = null;
    if (useUnifiedPrebuild) {
      sharedContext = await buildUnifiedTrackForSelections({
        layout, selections, registry, packagePlan, databaseNativeValidation, databaseWebValidation,
        runCommand: executeCommand, nativeLibraryPlanFactory,
      });
    } else {
      const admittedCompositions = resolveAdmittedComponentCompositions({
        registry, outputTarget: paths.outputTarget,
        nativeTarget: paths.outputTarget === 'web' ? null : resolveNativeArtifactTarget(),
        packagePlan,
      });
      sharedContext = { registry, packagePlan, admittedCompositions };
    }
    for (const [index, selection] of selections.entries()) {
      const from = resolve(task, String(index));
      mkdirSync(from);
      const result = await buildComponentPackages({
        layout, moduleNames: selection.moduleNames, compositionName: selection.compositionName, stagingRoot: from, packOne,
        databaseNativeValidation, databaseWebValidation,
        skipTrackBuild: useUnifiedPrebuild,
        packagedSignatures: useUnifiedPrebuild ? packagedSignatures : null,
        registry: sharedContext.registry,
        packagePlan: sharedContext.packagePlan,
        activeUnits: sharedContext.activeUnits ?? null,
        admittedCompositions: sharedContext.admittedCompositions ?? null,
        runCommand: executeCommand,
        nativeLibraryPlanFactory,
      });
      for (const [name, signature] of result.signatures) packagedSignatures.set(name, signature);
      mergeProfile({ from, into: stage, rows: result.packages, packages, evidence, selection: String(index) });
    }
    assert.equal(readSourceCommit(paths.sourceRoot), sourceCommit, '组件打包期间 Source HEAD 发生变化');
    assertCandidateWritable(layout);
    const receipt = {
      schemaVersion: 1, kind: 'openfsn-delivery', stage: paths.mode === 'release' ? 'candidate' : 'development',
      target: paths.outputTarget, version: paths.version, candidateId: paths.candidateId, sourceCommit,
      ...(databaseNativeValidation ? { purpose: 'database-native-validation' } : {}),
      ...(databaseWebValidation ? { purpose: 'database-web-validation' } : {}),
      packages: [...packages.values()].sort((left, right) => left.name.localeCompare(right.name, 'en')),
    };
    writeReceipt(stage, receipt);
    const result = publishSlot({ sourceRoot: paths.sourceRoot, destination: paths.runRoot, stage, task,
      replaceDevelopment: receipt.stage === 'development',
      adoptGeneratedBuildCache: !destinationExistedBeforeBuild || receipt.stage === 'development' });
    console.log(`[OFSL sdk] ${receipt.target} ${receipt.stage} 交付 ${receipt.packages.length} 包：${paths.runRoot}`);
    return { ...result, receipt, destination: paths.runRoot };
  } finally {
    if (databaseWebValidationLock) unlinkSync(databaseWebValidationLock);
  }
}

function verifyCandidateInstall({ candidate, receipt, indexPath, task }) {
  const projectRoot = resolve(task, 'consumer');
  mkdirSync(projectRoot);
  writeFileSync(resolve(projectRoot, 'openfsn.package.json'), JSON.stringify({
    schemaVersion: 1, name: '@openfsn/ofsl-component-readback', version: receipt.version, private: true,
    directories: { ...candidate.config.directories, source: ['src'] },
    build: { mode: 'development', platforms: candidate.config.build.platforms },
    dependencies: Object.fromEntries(receipt.packages.map(({ name, version }) => [name, version])),
  }, null, 2) + '\n', { flag: 'wx' });
  const installed = installComponents({ projectRoot, indexPath, version: receipt.version, candidateId: receipt.candidateId });
  assert.equal(installed.packages.length, receipt.packages.length, '固定交付验收缺少组件');
  for (const pkg of installed.packages) {
    for (const unit of Object.values(pkg.sdks.wasm?.units ?? {})) {
      const binary = resolve(projectRoot, pkg.root, unit.binary);
      assert.ok(WebAssembly.validate(readFileSync(binary)), `WASM 无法通过二进制验证：${pkg.name}/${unit.binary}`);
    }
  }
  return readFileSync(resolve(projectRoot, 'openfsn.lock.json'));
}

function assertFixedCandidateBinding(fixedRoot, fixed, source, sourceBytes) {
  const sourceDigest = sha256(sourceBytes);
  assert.ok(fixed.stage === 'release' && fixed.status === 'local-component-delivery'
    && fixed.sourceCandidateId === source.candidateId && fixed.sourceReceipt?.sha256 === sourceDigest
    && fixed.installEvidence && fixed.sourceCommit === source.sourceCommit, `固定版本已由不同身份占用：${fixedRoot}`);
  assert.deepEqual(fixed.packages, source.packages, '固定槽组件与原候选发生漂移');
  const lock = JSON.parse(readBoundFile(fixedRoot, fixed.installEvidence, '固定槽隔离安装证据'));
  assert.ok(lock.schemaVersion === 1 && lock.kind === 'openfsn-lock' && lock.target === source.target
    && lock.slot?.stage === 'candidate' && lock.slot.version === source.version
    && lock.slot.candidateId === source.candidateId && lock.slot.receipt?.sha256 === sourceDigest, '固定槽隔离安装证据身份不一致');
  const identityRows = (rows) => rows.map(({ name, version, archive, manifest }) => ({ name, version, archive, manifest }))
    .sort((left, right) => left.name.localeCompare(right.name, 'en'));
  assert.deepEqual(identityRows(lock.packages), identityRows(source.packages), '固定槽隔离安装证据缺少原候选组件');
}

export function sealComponentCandidate(candidateRoot, { sourceRoot, outputBaseRoot = sourceRoot }) {
  assertOwnedDirectoryTree({ baseRoot: sourceRoot, target: candidateRoot, label: '组件候选' });
  const sourceReceiptPath = resolve(candidateRoot, receiptName);
  const source = readDeliveryReceipt({ receiptPath: sourceReceiptPath, verifyPackages: false });
  const { receipt, receiptBytes } = source;
  assert.notEqual(receipt.purpose, 'database-native-validation', 'SQLite Native 验证候选禁止提升为固定交付');
  assert.notEqual(receipt.purpose, 'database-web-validation', 'Database Web validation-snapshot 禁止提升为固定交付');
  assert.equal(receipt.stage, 'candidate', '固定版本只接受指定的组件候选');
  assert.match(receipt.sourceCommit ?? '', /^[a-f0-9]{40}$/u, '组件候选缺少 Source commit');
  if (receipt.packages.some(({ name }) => name === '@openfsn/ofsl-database')) {
    const failures = [];
    const active = listActiveModuleNames(failures, { rootDir: sourceRoot });
    assert.ok(failures.length === 0 && active.includes('database'), 'SQLite 固定交付要求 database 已准入');
  }
  for (const row of receipt.packages) readDeliveryComponent(source, row);
  const indexPath = resolve(dirname(candidateRoot), 'openfsn.index.json');
  const { index } = readPlatformIndex({ indexPath });
  const indexed = index.slots.find((slot) => slot.stage === 'candidate' && slot.version === receipt.version
    && slot.candidateId === receipt.candidateId);
  assert.equal(indexed?.receipt.sha256, sha256(receiptBytes), '候选未由平台索引绑定');
  const candidateBase = resolveOfslOutputBaseFromOutputRoot({
    sourceRoot, outputRoot: dirname(dirname(candidateRoot)), outputTarget: receipt.target,
  });
  const candidate = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: candidateBase,
    mode: 'release', candidateId: receipt.candidateId, outputTarget: receipt.target });
  assert.equal(candidate.paths.runRoot, candidateRoot, '候选与当前项目配置目录不一致');
  assert.equal(receipt.version, candidate.paths.version, '候选产品版本与当前项目配置不一致');
  const delivery = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot, outputTarget: receipt.target, mode: 'development' });
  const fixed = delivery.paths.fixed;
  if (existsSync(fixed.root)) {
    const fixedReceiptPath = resolve(fixed.root, receiptName);
    const current = readDeliveryReceipt({ receiptPath: fixedReceiptPath }).receipt;
    assertFixedCandidateBinding(fixed.root, current, receipt, receiptBytes);
    const registration = updatePlatformIndex({ platformRoot: dirname(fixed.root), receiptPath: fixedReceiptPath });
    return { ...registration, receipt: current, destination: fixed.root, alreadyDelivered: true };
  }
  const task = createTaskRoot(sourceRoot);
  const lockBytes = verifyCandidateInstall({ candidate, receipt, indexPath, task });
  const stage = makeStagedSlot(task, fixed.root);
  for (const [from, to] of [
    [candidate.paths.modules, fixed.modules], [candidate.paths.packages, fixed.archives], [candidate.paths.evidence, fixed.evidence],
  ]) {
    const path = resolve(stage, relative(fixed.root, to));
    mkdirSync(dirname(path), { recursive: true });
    cpSync(from, path, { recursive: true, force: false, errorOnExist: true });
  }
  const sourceEvidence = resolve(stage, relative(fixed.root, fixed.evidence), 'candidate-receipt.json');
  writeFileSync(sourceEvidence, receiptBytes, { flag: 'wx' });
  const installEvidence = resolve(dirname(sourceEvidence), 'installed.lock.json');
  writeFileSync(installEvidence, lockBytes, { flag: 'wx' });
  const fixedReceipt = { ...receipt, stage: 'release', candidateId: null, sourceCandidateId: receipt.candidateId,
    status: 'local-component-delivery',
    sourceReceipt: { path: slash(relative(stage, sourceEvidence)), bytes: receiptBytes.length, sha256: sha256(receiptBytes) },
    installEvidence: { path: slash(relative(stage, installEvidence)), bytes: lockBytes.length, sha256: sha256(lockBytes) } };
  writeReceipt(stage, fixedReceipt);
  const result = publishSlot({ sourceRoot, destination: fixed.root, stage, task });
  console.log(`[OFSL sdk] ${receipt.target} 本机固定交付：${fixed.root}`);
  return { ...result, receipt: fixedReceipt, destination: fixed.root };
}
