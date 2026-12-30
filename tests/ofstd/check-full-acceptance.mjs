#!/usr/bin/env node
// OFSTD 唯一 L1-L7 证据聚合入口；不替代各 lane 的语义测试或 release gate。
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  collectToolVersions,
  gitCommit,
  gitWorktreeStatus,
  repoRoot,
  runReleaseProcess,
  writeCanonicalJson,
  loadSchema,
  validateAgainstSchema,
} from '../../scripts/release/lib/release-utils.mjs';
import {
  expandTemplatesForModule,
  loadModulesRegistry,
  loadSdkTargetsRegistry,
  resolveModuleSdkSurface,
} from '../../scripts/generator/load-sdk-targets.mjs';
import { tsPackage } from '../../scripts/sdk/sdk-packages.mjs';
import { expectedArtifacts, validateOfstdArtifactManifest, validateOfstdConsumerManifest } from '../../scripts/release/build-manifest.mjs';
import { ofstdReleaseUnits, parseReleaseModule } from '../../scripts/release/module-profiles.mjs';
import { readRepositoryVersion } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { createReleaseReceipt, ofstdReleaseConfiguration, releaseReceiptMatches, REQUIRED_OFSTD_RELEASE_GATE_NAMES } from '../../scripts/release/lib/release-binding.mjs';

export const REQUIRED_EVIDENCE_LEVELS = Object.freeze(['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7']);

export const REQUIRED_RELEASE_GATE_NAMES = Object.freeze([...REQUIRED_OFSTD_RELEASE_GATE_NAMES]);

export const OFSTD_EVIDENCE_COMMANDS = Object.freeze([
  { level: 'L1', path: 'tests/ofstd/contracts/check-prerequisites.mjs', args: [] },
  { level: 'L1', path: 'tests/ofstd/contracts/check-surface-inventory.mjs', args: [] },
  { level: 'L1', path: 'tests/ofstd/check-abi-capability.mjs', args: [] },
  { level: 'L2', path: 'tests/ofstd/generator/check-reproducibility.mjs', args: [] },
  { level: 'L3', path: 'tests/ofstd/core/check-core-conformance.mjs', args: [] },
  { level: 'L3', path: 'tests/ofstd/capi/check-capi-conformance.mjs', args: [] },
  { level: 'L4', path: 'tests/ofstd/native/check-native.mjs', args: ['--build'] },
  { level: 'L4', path: 'tests/ofstd/wasm/check-wasm.mjs', args: [] },
  { level: 'L4', path: 'tests/ofstd/wasm/check-parity.mjs', args: [] },
  { level: 'L5', path: 'tests/ofstd/sdk/check-sdk-runtime-matrix.mjs', args: [] },
  { level: 'L5', path: 'tests/modules/ofstd/check-matrix.mjs', args: [] },
  { level: 'L6', path: 'tests/ofstd/fuzz/check-fuzz.mjs', args: [] },
  { level: 'L6', path: 'tests/ofstd/sanitizer/check-sanitizers.mjs', args: [] },
  { level: 'L6', path: 'tests/ofstd/stress/check-stress.mjs', args: [] },
  { level: 'L7', path: 'tests/ofstd/abi/check-baseline.mjs', args: [] },
  { level: 'L7', path: 'tests/ofstd/consumer/check-fresh-offline.mjs', args: ['--release-version', readRepositoryVersion()] },
]);

const OUTPUT_LIMIT = 4000;

function truncate(value) {
  return String(value ?? '').trim().slice(-OUTPUT_LIMIT);
}

function commandLabel(command) {
  return `node ${command.path}${command.args.length > 0 ? ` ${command.args.join(' ')}` : ''}`;
}

function expandWorktreePath(pathText) {
  const absolutePath = resolve(repoRoot, pathText);
  try {
    if (!statSync(absolutePath).isDirectory()) return [pathText];
    const files = [];
    const visit = (currentPath, relativePath) => {
      for (const entry of readdirSync(currentPath, { withFileTypes: true })) {
        const entryRelativePath = `${relativePath}/${entry.name}`.replaceAll('\\', '/');
        const entryAbsolutePath = resolve(currentPath, entry.name);
        if (entry.isDirectory()) visit(entryAbsolutePath, entryRelativePath);
        else files.push(entryRelativePath);
      }
    };
    visit(absolutePath, pathText.replaceAll('\\', '/').replace(/\/$/, ''));
    return files.length > 0 ? files : [pathText];
  } catch {
    return [pathText];
  }
}

export function normalizeWorktreeStatus(status, allowedPaths = []) {
  if (status === null || status === undefined) return status;
  const allowed = new Set(allowedPaths.map((path) => path.replaceAll('\\', '/')));
  return String(status)
    .split(/\r?\n/)
    .filter(Boolean)
    .filter((line) => {
      const statusCode = line.slice(0, 2);
      const pathText = line.slice(2).trimStart().replaceAll('\\', '/');
      const paths = pathText.includes(' -> ') ? pathText.split(' -> ') : [pathText];
      if (statusCode !== '??' && !paths.every((path) => allowsTrackedGeneratedStatus(path))) return true;
      const files = paths.flatMap((path) => expandWorktreePath(path));
      return !files.every((path) => allowed.has(path.replace(/\/$/, '')));
    })
    .join('\n');
}

function allowsTrackedGeneratedStatus(path) {
  const normalized = path.replaceAll('\\', '/').replace(/\/$/, '');
  return normalized.startsWith('reports/release/') || normalized.startsWith('dist/sdk/');
}

export function generatedOutputPaths(version) {
  const paths = new Set([
    `reports/release/${version}/audit_report.json`,
    `reports/release/${version}/artifact_manifest.json`,
    `reports/release/${version}/ofstd_acceptance_report.json`,
    ...expectedArtifacts(version, { moduleName: 'ofstd' }).map((artifact) => artifact.path),
  ]);
  const units = ofstdReleaseUnits();
  for (const moduleName of units) {
    const failures = [];
    for (const [, output] of expandTemplatesForModule({ moduleName, failures })) {
      if (failures.length > 0 || !output.startsWith('dist/')) continue;
      paths.add(output);
      if (output.startsWith('dist/ts/') && output.endsWith('.ts')) {
        paths.add(output.slice(0, -3) + '.js');
        paths.add(output.slice(0, -3) + '.d.ts');
      }
    }
    paths.add(`dist/wasm/${moduleName}/${moduleName}.wasm`);
    paths.add(`dist/wasm/${moduleName}/${moduleName}.js`);
    paths.add(`dist/wasm/${moduleName}/exports.cmake`);
    paths.add(`dist/wasm/${moduleName}/package.json`);
    addSourceTree(paths, 'packages/ofsl-runtime', `dist/ts/${moduleName}/node_modules/@openfsn/ofsl-runtime`);
    for (const spec of tsPackage(moduleName).copies) {
      if (spec.from?.startsWith('dist/')) paths.add(spec.from);
      if (spec.to) paths.add(`dist/ts/${moduleName}/${spec.to}`);
    }
  }
  for (const moduleName of units.filter((name) => name !== 'foundation')) {
    const sdkSurface = resolveModuleSdkSurface(moduleName);
    for (const name of [
      `${sdkSurface}.js`, `${sdkSurface}.d.ts`, `${sdkSurface}Types.js`, `${sdkSurface}Types.d.ts`,
      `${moduleName}.wasm.js`, `${moduleName}.wasm`,
    ]) {
      paths.add(`dist/ts/foundation/units/${moduleName}/${name}`);
    }
  }
  addOfstdDeliveryPaths(paths, units);
  return [...paths].sort();
}

function addOfstdDeliveryPaths(paths, units) {
  paths.add('dist/sdk/README.md');
  paths.add('dist/sdk/manifest.json');
  paths.add('dist/sdk/consumer/README.md');
  paths.add('dist/sdk/consumer/consumer-manifest.json');
  paths.add('dist/sdk/consumer/native-assets.json');

  for (const moduleName of units) {
    const surface = resolveModuleSdkSurface(moduleName);
    addDeliveryCorePaths(paths, moduleName);
    addDeliveryCppPaths(paths, moduleName, surface);
    addDeliveryWasmPaths(paths, moduleName);
    addDeliveryTsPaths(paths, moduleName, surface);
    addDeliveryJsPaths(paths, moduleName, surface);
    addDeliveryNativePaths(paths, moduleName, `modules/${moduleName}/c`);
    addDeliveryNativePaths(paths, moduleName, `modules/${moduleName}/cpp`);
  }
}

function addDeliveryCorePaths(paths, moduleName) {
  const headers = moduleName === 'foundation'
    ? ['ofsn_alloc.h', 'ofsn_abi.h', 'ofsn_random.h', 'ofsn_status.h']
    : [`ofsn_${moduleName}.h`, 'ofsn_alloc.h', 'ofsn_context.h', 'ofsn_runtime.h', 'ofsn_status.h'];
  for (const header of headers) paths.add(`dist/sdk/modules/${moduleName}/c/include/${header}`);
}

function addDeliveryCppPaths(paths, moduleName, surface) {
  const files = moduleName === 'foundation'
    ? ['Foundation.hpp', 'ofsn_alloc.h', 'ofsn_abi.h', 'ofsn_random.h', 'ofsn_status.h']
    : [`${surface}.hpp`, `${surface}.cpp`, `ofsn_${moduleName}.h`, 'ofsn_context.h', 'ofsn_runtime.h', 'ofsn_alloc.h', 'ofsn_status.h'];
  for (const file of files) {
    const directory = file.endsWith('.cpp') ? 'src' : 'include';
    paths.add(`dist/sdk/modules/${moduleName}/cpp/${directory}/${file}`);
  }
}

function addDeliveryWasmPaths(paths, moduleName) {
  for (const file of [`${moduleName}.wasm`, `${moduleName}.js`, 'exports.cmake']) {
    paths.add(`dist/sdk/modules/${moduleName}/wasm/${file}`);
  }
}

function addDeliveryTsPaths(paths, moduleName, surface) {
  for (const file of [
    `src/${surface}.ts`,
    `dist/${surface}.js`,
    `dist/${surface}.d.ts`,
    'package.json',
    'runtime/dist/index.js',
    'runtime/dist/index.d.ts',
    'runtime/package.json',
    `dist/${moduleName}.wasm`,
    `dist/${moduleName}.wasm.js`,
  ]) {
    paths.add(`dist/sdk/modules/${moduleName}/ts/${file}`);
  }
}

function addDeliveryJsPaths(paths, moduleName, surface) {
  for (const file of [
    `${surface}.js`,
    `${surface}.d.ts`,
    'package.json',
    `${moduleName}.wasm`,
    `${moduleName}.wasm.js`,
  ]) {
    paths.add(`dist/sdk/modules/${moduleName}/js/${file}`);
  }
}

function addDeliveryNativePaths(paths, moduleName, scope) {
  const sourceRoot = resolve(repoRoot, 'build', 'native', moduleName);
  const candidates = [
    ['ofsl_', '.lib', 'lib/windows-x64'],
    ['ofsl_', '_static.lib', 'lib/windows-x64'],
    ['ofsl_', '.dll', 'bin/windows-x64'],
    ['ofsl_', '_demo.exe', 'bin/windows-x64'],
    ['libofsl_', '.so', 'bin/linux-x64'],
    ['libofsl_', '_static.a', 'lib/linux-x64'],
    ['ofsl_', '_demo', 'bin/linux-x64'],
  ];
  for (const [prefix, suffix, directory] of candidates) {
    const name = `${prefix}${moduleName}${suffix}`;
    if (existsSync(resolve(sourceRoot, name))) paths.add(`dist/sdk/${scope}/${directory}/${name}`);
  }
}

function addSourceTree(paths, sourceRelative, targetRelative) {
  const source = resolve(repoRoot, sourceRelative);
  if (!existsSync(source)) return;
  const visit = (current, relativePath) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const next = resolve(current, entry.name);
      const nextRelative = `${relativePath}/${entry.name}`.replaceAll('\\', '/');
      if (entry.isDirectory()) visit(next, nextRelative);
      else paths.add(nextRelative);
    }
  };
  visit(source, targetRelative);
}

function commandStatus(result) {
  if (result.error || result.status === null || result.status === undefined) return 'blocked';
  return result.status === 0 ? 'passed' : 'failed';
}

export function executeEvidenceCommand(command, { candidateCommit, executeProcess = runReleaseProcess, allowedPaths = [] } = {}) {
  const result = executeProcess(process.execPath, [command.path, ...command.args], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });
  const status = commandStatus(result);
  return {
    level: command.level,
    command: commandLabel(command),
    path: command.path,
    args: [...command.args],
    status,
    exitCode: typeof result.status === 'number' ? result.status : null,
    commit: candidateCommit,
    observedCommit: gitCommit(),
    worktreeStatus: normalizeWorktreeStatus(gitWorktreeStatus(), allowedPaths),
    stdout: truncate(result.stdout),
    stderr: truncate(result.stderr),
    summary: truncate(`${result.stdout ?? ''}\n${result.stderr ?? ''}`),
  };
}

export function collectAcceptanceEvidence({ candidateCommit, commands = OFSTD_EVIDENCE_COMMANDS, executeProcess = runReleaseProcess, allowedPaths = [] } = {}) {
  return commands.map((command) => executeEvidenceCommand(command, { candidateCommit, executeProcess, allowedPaths }));
}

function addReason(reasons, message) {
  if (!reasons.includes(message)) reasons.push(message);
}

function levelEvidencePassed(items, candidateCommit) {
  return items.length > 0 && items.every((item) => (
    item.status === 'passed'
    && item.exitCode === 0
    && item.commit === candidateCommit
    && item.observedCommit === candidateCommit
    && item.worktreeStatus === ''
  ));
}

function validateReceipt(receipt, expected, label, reasons) {
  if (!releaseReceiptMatches(receipt, expected)) {
    addReason(reasons, `${label} 缺少或错配 release receipt binding。`);
  }
}

function commitIsReal(value) {
  return /^[0-9a-f]{40}$/.test(value ?? '') && !/^0{40}$/.test(value);
}

function commandKey(command) {
  return JSON.stringify({ level: command.level, path: command.path, args: command.args });
}

function validateEvidenceCommands(evidence, reasons) {
  if (!Array.isArray(evidence)) {
    addReason(reasons, 'OFSTD evidence 不是数组，不能证明 required command 集合。');
    return;
  }
  const expected = new Map(OFSTD_EVIDENCE_COMMANDS.map((command) => [commandKey(command), command]));
  const seen = new Map();
  for (const item of evidence) {
    const key = commandKey({
      level: item?.level,
      path: item?.path,
      args: Array.isArray(item?.args) ? item.args : null,
    });
    const expectedCommand = expected.get(key);
    if (!expectedCommand) {
      addReason(reasons, `OFSTD evidence 存在未知或格式不匹配的 command：${item?.command ?? 'unknown command'}。`);
      continue;
    }
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    if (count > 1) {
      addReason(reasons, `OFSTD evidence command 重复：${expectedCommand.path}。`);
    }
    if (item.command !== commandLabel(expectedCommand)) {
      addReason(reasons, `OFSTD evidence command 文本与 path/args 不一致：${expectedCommand.path}。`);
    }
  }
  if (evidence.length !== OFSTD_EVIDENCE_COMMANDS.length) {
    addReason(reasons, `OFSTD evidence command 数量不完整：实际 ${evidence.length}，要求 ${OFSTD_EVIDENCE_COMMANDS.length}。`);
  }
  for (const command of OFSTD_EVIDENCE_COMMANDS) {
    if (!seen.has(commandKey(command))) {
      addReason(reasons, `OFSTD evidence command 缺失：${command.path}。`);
    }
  }
}

function sameArray(actual, expected) {
  return Array.isArray(actual) && JSON.stringify(actual) === JSON.stringify(expected);
}

function validateOfstdConfiguration(configuration, reasons) {
  let registry;
  try {
    registry = loadModulesRegistry();
  } catch (error) {
    addReason(reasons, `无法读取 OFSTD composition registry：${error.message}`);
    return;
  }
  let sdkTargets;
  try {
    sdkTargets = loadSdkTargetsRegistry();
  } catch (error) {
    addReason(reasons, `无法读取 SDK target registry：${error.message}`);
    return;
  }
  const composition = registry.sdkCompositions?.ofstd;
  const expectedTargets = composition?.sdkTargets;
  const expectedUnits = composition?.contractUnits;
  const expectedSurface = composition?.sdkSurface;
  const expectedTier1 = composition?.matrix?.tier1 ?? [];
  const expectedTier2 = composition?.matrix?.tier2 ?? [];
  const expectedVectorCoverage = composition?.matrix?.vectorCoverage;
  const frozenTargets = (sdkTargets.targets ?? [])
    .filter((target) => target.supportStatus === 'frozen')
    .map((target) => target.id);
  if (!composition || !Array.isArray(expectedTargets) || !Array.isArray(expectedUnits)) {
    addReason(reasons, 'OFSTD composition registry 缺少 contractUnits 或 active sdkTargets。');
    return;
  }
  if (!sameArray(configuration?.contractUnits, expectedUnits)) {
    addReason(reasons, '聚合配置 contractUnits 未精确复用 OFSTD composition registry。');
  }
  if (configuration?.sdkSurface !== expectedSurface) {
    addReason(reasons, '聚合配置 sdkSurface 未精确复用 OFSTD composition registry。');
  }
  if (!sameArray(configuration?.activeTargets, expectedTargets)) {
    addReason(reasons, '聚合配置 activeTargets 未精确复用 OFSTD composition registry。');
  }
  if (!sameArray(configuration?.tier1, expectedTier1) || !sameArray(configuration?.tier2, expectedTier2)) {
    addReason(reasons, '聚合配置 matrix tier 未精确复用 OFSTD composition registry。');
  }
  if (configuration?.vectorCoverage !== expectedVectorCoverage) {
    addReason(reasons, '聚合配置 vectorCoverage 未精确复用 OFSTD composition registry。');
  }
  if (!sameArray(configuration?.frozenTargets, frozenTargets)) {
    addReason(reasons, '聚合配置 frozenTargets 未从唯一 SDK target registry 精确派生。');
  }

  const allowedAdapters = new Set([...expectedTier1, ...expectedTier2]);
  const targetById = new Map((sdkTargets.targets ?? []).map((target) => [target.id, target]));
  const activeAdapters = [];
  for (const targetId of configuration?.activeTargets ?? []) {
    const target = targetById.get(targetId);
    if (!target) {
      addReason(reasons, `OFSTD active target ${targetId} 不存在于 SDK target registry。`);
      continue;
    }
    if (target.supportStatus !== 'active') {
      addReason(reasons, `OFSTD active target ${targetId} 的 supportStatus=${target.supportStatus ?? 'missing'}，不是 active。`);
    }
    if (!target.matrixAdapter || !allowedAdapters.has(target.matrixAdapter)) {
      addReason(reasons, `OFSTD active target ${targetId} 的 adapter ${target.matrixAdapter ?? 'missing'} 不在 composition matrix。`);
    }
    activeAdapters.push(target.matrixAdapter);
  }
  if (!sameArray(configuration?.activeAdapters, activeAdapters)) {
    addReason(reasons, '聚合配置 activeAdapters 未精确匹配 registry target 的 matrixAdapter。');
  }
}

function validateReleaseAudit(auditReport, reasons, expectedReceipt, version) {
  if (!auditReport || !Array.isArray(auditReport.gates)) {
    return;
  }
  const expectedManifestPath = `reports/release/${version}/artifact_manifest.json`;
  if (auditReport.artifacts?.manifest !== expectedManifestPath) {
    addReason(reasons, `audit report artifact manifest 未绑定最终路径：${auditReport.artifacts?.manifest ?? 'missing'}。`);
  }
  const expected = [...REQUIRED_RELEASE_GATE_NAMES];
  const actual = auditReport.gates.map((gate) => gate?.name);
  const expectedSet = new Set(expected);
  const seen = new Set();
  for (const name of actual) {
    if (!expectedSet.has(name)) {
      addReason(reasons, `audit report 存在未知 required gate：${name ?? 'missing'}。`);
    }
    if (seen.has(name)) {
      addReason(reasons, `audit report required gate 重复：${name ?? 'missing'}。`);
    }
    seen.add(name);
  }
  for (const name of expected) {
    if (!seen.has(name)) {
      addReason(reasons, `audit report required gate 缺失：${name}。`);
    }
  }
  if (actual.length !== expected.length) {
    addReason(reasons, `audit report required gate 数量不完整：实际 ${actual.length}，要求 ${expected.length}。`);
  }
  for (const gate of auditReport.gates) {
    validateReceipt(gate?.receipt, expectedReceipt, `audit gate ${gate?.name ?? 'missing'}`, reasons);
  }
}

export function aggregateAcceptanceEvidence({
  version,
  candidateCommit,
  currentCommit,
  worktreeStatus,
  evidence = [],
  manifest,
  auditReport,
  releaseGate,
  configuration,
  toolVersions,
} = {}) {
  const reasons = [];
  if (!commitIsReal(candidateCommit)) {
    addReason(reasons, 'candidate commit 不是完整 40 位 commit，不能绑定证据。');
  }
  if (/^0{40}$/.test(currentCommit ?? '')) {
    addReason(reasons, 'current commit 是 git 读取失败的 40 个零占位，不能绑定证据。');
  }
  if (currentCommit !== candidateCommit) {
    addReason(reasons, `当前 HEAD ${currentCommit || 'missing'} 与候选 commit ${candidateCommit || 'missing'} 不一致。`);
  }
  if (worktreeStatus === null || worktreeStatus === undefined) {
    addReason(reasons, '无法读取 git worktree 状态，不能证明 checkout clean。');
  } else if (worktreeStatus !== '') {
    addReason(reasons, `当前 checkout 非 clean：${worktreeStatus}`);
  }
  if (configuration?.module !== 'ofstd') {
    addReason(reasons, '聚合配置未绑定 module=ofstd。');
  }
  validateOfstdConfiguration(configuration, reasons);
  if (!version) {
    addReason(reasons, '缺少外层请求 version，不能绑定 release evidence。');
  }
  if (!toolVersions || Object.keys(toolVersions).length === 0) {
    addReason(reasons, '缺少工具版本快照。');
  }

  const expectedReceipt = manifest && configuration && version
    ? createReleaseReceipt({
      version,
      artifactManifest: manifest,
      configuration,
      commit: candidateCommit,
      worktreeStatus,
    })
    : null;

  validateEvidenceCommands(evidence, reasons);

  for (const level of REQUIRED_EVIDENCE_LEVELS) {
    const levelItems = evidence.filter((item) => item.level === level);
    if (levelItems.length === 0) {
      addReason(reasons, `${level} required evidence 缺失或未运行。`);
      continue;
    }
    for (const item of levelItems) {
      if (!item.command || !item.path) {
        addReason(reasons, `${level} required evidence 缺少原始命令。`);
      }
      if (expectedReceipt) validateReceipt(item.receipt, expectedReceipt, `${level} evidence ${item.command ?? 'unknown command'}`, reasons);
    }
    if (!levelEvidencePassed(levelItems, candidateCommit)) {
      for (const item of levelItems) {
        if (item.commit !== candidateCommit || item.observedCommit !== candidateCommit) {
          addReason(reasons, `${level} evidence 绑定了不同 commit：${item.command ?? 'unknown command'}`);
        }
        if (item.worktreeStatus !== '') {
          addReason(reasons, `${level} evidence 的 item.worktreeStatus 非 clean：${item.command ?? 'unknown command'}`);
        }
        if (item.status !== 'passed' || item.exitCode !== 0) {
          addReason(reasons, `${level} required gate ${item.status ?? 'not-run'}：${item.command ?? 'unknown command'} exitCode=${item.exitCode ?? 'null'}`);
        }
      }
    }
  }

  if (/^0{40}$/.test(manifest?.gitCommit ?? '')) {
    addReason(reasons, 'artifact manifest gitCommit 是 git 读取失败的 40 个零占位，不能绑定证据。');
  }
  if (!manifest || manifest.gitCommit !== candidateCommit) {
    addReason(reasons, `artifact manifest 旧或缺失：gitCommit=${manifest?.gitCommit ?? 'missing'}，候选=${candidateCommit ?? 'missing'}。`);
  }
  for (const failure of validateOfstdArtifactManifest(manifest)) {
    addReason(reasons, `artifact manifest ${failure}`);
  }
  const { consumerManifest: _consumerManifest, ...artifactManifest } = manifest ?? {};
  for (const failure of validateAgainstSchema(artifactManifest, loadSchema('ofsl/schema/artifact-manifest.v1.schema.json'))) {
    addReason(reasons, `artifact manifest schema ${failure}`);
  }
  if (manifest?.version !== version) {
    addReason(reasons, `artifact manifest version=${manifest?.version ?? 'missing'} 与请求 version=${version ?? 'missing'} 不一致。`);
  }
  for (const failure of validateOfstdConsumerManifest(manifest?.consumerManifest)) {
    addReason(reasons, `consumer manifest ${failure}`);
  }
  if (!auditReport) {
    addReason(reasons, 'audit report 缺失，不能声明 GO。');
  } else {
    if (auditReport.version !== version) {
      addReason(reasons, `audit report version=${auditReport.version ?? 'missing'} 与请求 version=${version ?? 'missing'} 不一致。`);
    }
    validateReleaseAudit(auditReport, reasons, expectedReceipt, version);
    if (auditReport.status !== 'passed') {
      addReason(reasons, `audit report status=${auditReport.status ?? 'missing'}。`);
    }
    if (!Array.isArray(auditReport.gates) || auditReport.gates.length === 0) {
      addReason(reasons, 'audit report required gates 缺失或未运行。');
    } else {
      for (const gate of auditReport.gates) {
        if (gate.status !== 'passed') {
          addReason(reasons, `audit report gate ${gate.name ?? 'unknown'}=${gate.status ?? 'not-run'}。`);
        }
      }
    }
    for (const item of auditReport.blockingItems ?? []) {
      if (item.severity === 'ERROR') {
        addReason(reasons, `audit report 存在 ERROR：${item.code ?? 'unknown'} ${item.message ?? ''}`.trim());
      }
    }
  }
  if (expectedReceipt) validateReceipt(releaseGate?.receipt, expectedReceipt, 'release gate', reasons);
  if (!releaseGate || releaseGate.status !== 'passed' || releaseGate.exitCode !== 0) {
    addReason(reasons, `release gate ${releaseGate?.status ?? 'not-run'}：exitCode=${releaseGate?.exitCode ?? 'null'}。`);
  }

  const passedLevels = REQUIRED_EVIDENCE_LEVELS.filter((level) => levelEvidencePassed(
    evidence.filter((item) => item.level === level),
    candidateCommit,
  ));
  const status = reasons.length === 0 ? 'GO' : 'NO-GO';
  const resolvedVersion = version ?? 'unknown';
  return {
    status,
    reasons,
    candidateCommit,
    currentCommit,
    worktreeStatus,
    requiredLevels: [...REQUIRED_EVIDENCE_LEVELS],
    passedLevels,
    claimCeiling: status === 'GO'
      ? `仅可声明 OFSTD v${resolvedVersion} GO；不得由本入口移交或启动 Plan 0032/0033。`
      : `仅可声明 OFSTD v${resolvedVersion} NO-GO；不得声明技术 GO、解锁 Plan 0032/0033 或生成外向 release。`,
  };
}

function readJsonIfExists(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

function releaseGateResult(version, against) {
  const result = runReleaseProcess(process.execPath, [
    'scripts/release/release-gate.mjs',
    version,
    `--against=${against}`,
    '--module=ofstd',
  ], { cwd: repoRoot, encoding: 'utf8', shell: false });
  return {
    command: `node scripts/release/release-gate.mjs ${version} --against=${against} --module=ofstd`,
    status: result.error || result.status === null ? 'blocked' : result.status === 0 ? 'passed' : 'failed',
    exitCode: typeof result.status === 'number' ? result.status : null,
    stdout: truncate(result.stdout),
    stderr: truncate(result.stderr),
    summary: truncate(`${result.stdout ?? ''}\n${result.stderr ?? ''}`),
  };
}

function parseRequest(args) {
  const version = args.find((arg) => !arg.startsWith('--'));
  const againstArg = args.find((arg) => arg.startsWith('--against='));
  if (!version || !againstArg || !againstArg.slice('--against='.length)) {
    throw new Error('usage: node tests/ofstd/check-full-acceptance.mjs <version> --against=<baseline>');
  }
  parseReleaseModule(['--module=ofstd']);
  return { version, against: againstArg.slice('--against='.length) };
}

function main() {
  let request;
  try {
    request = parseRequest(process.argv.slice(2));
  } catch (error) {
    console.error(`[OFSTD full acceptance] ${error.message}`);
    process.exitCode = 1;
    return;
  }

  const candidateCommit = gitCommit();
  const initialWorktreeStatus = gitWorktreeStatus();
  const configuration = ofstdReleaseConfiguration();
  const releaseGate = initialWorktreeStatus === ''
    ? releaseGateResult(request.version, request.against)
    : { command: 'node scripts/release/release-gate.mjs ...', status: 'not-run', exitCode: null, summary: '初始 checkout dirty，release gate 未运行。' };
  const allowedPaths = generatedOutputPaths(request.version);
  const evidence = initialWorktreeStatus === ''
    ? collectAcceptanceEvidence({ candidateCommit, allowedPaths })
    : OFSTD_EVIDENCE_COMMANDS.map((command) => ({
      level: command.level,
      command: commandLabel(command),
      path: command.path,
      args: [...command.args],
      status: 'not-run',
      exitCode: null,
      commit: candidateCommit,
      observedCommit: candidateCommit,
      worktreeStatus: initialWorktreeStatus,
      stdout: '',
      stderr: '',
      summary: '初始 checkout dirty，required gate 未运行。',
    }));
  const currentCommit = gitCommit();
  const currentWorktreeStatus = normalizeWorktreeStatus(gitWorktreeStatus(), allowedPaths);
  const manifestPath = `${repoRoot}/reports/release/${request.version}/artifact_manifest.json`;
  const auditPath = `${repoRoot}/reports/release/${request.version}/audit_report.json`;
  const manifest = readJsonIfExists(manifestPath);
  const consumerManifest = readJsonIfExists(`${repoRoot}/dist/sdk/consumer/consumer-manifest.json`);
  const auditReport = readJsonIfExists(auditPath);
  const manifestWithConsumer = manifest ? { ...manifest, consumerManifest } : manifest;
  const releaseReceipt = manifestWithConsumer
    ? createReleaseReceipt({
      version: request.version,
      artifactManifest: manifestWithConsumer,
      configuration,
      commit: candidateCommit,
      worktreeStatus: currentWorktreeStatus,
    })
    : null;
  const boundReleaseGate = releaseReceipt ? { ...releaseGate, receipt: releaseReceipt } : releaseGate;
  const boundEvidence = releaseReceipt ? evidence.map((item) => ({ ...item, receipt: releaseReceipt })) : evidence;
  const result = aggregateAcceptanceEvidence({
    version: request.version,
    candidateCommit,
    currentCommit,
    worktreeStatus: currentWorktreeStatus,
    evidence: boundEvidence,
    manifest: manifestWithConsumer,
    auditReport,
    releaseGate: boundReleaseGate,
    configuration,
    toolVersions: collectToolVersions(),
  });
  const report = {
    version: request.version,
    module: 'ofstd',
    baseline: request.against,
    candidateCommit,
    environment: {
      worktreeStatus: currentWorktreeStatus,
      toolVersions: collectToolVersions(),
      configuration,
    },
    evidence: boundEvidence,
    releaseGate: boundReleaseGate,
    manifest: manifest ? { path: `reports/release/${request.version}/artifact_manifest.json`, gitCommit: manifest.gitCommit, artifactCount: manifest.artifacts?.length ?? 0, consumerManifest: consumerManifest ? 'dist/sdk/consumer/consumer-manifest.json' : null } : null,
    audit: auditReport ? { path: `reports/release/${request.version}/audit_report.json`, status: auditReport.status, blockingItems: auditReport.blockingItems?.length ?? 0, gates: auditReport.gates ?? [] } : null,
    result,
  };
  const reportPath = writeCanonicalJson(`reports/release/${request.version}/ofstd_acceptance_report.json`, report);
  console.log(`[OFSTD full acceptance] ${result.status} report=${reportPath} candidate=${candidateCommit}`);
  for (const reason of result.reasons) console.error(`[OFSTD full acceptance] ${reason}`);
  process.exitCode = result.status === 'GO' ? 0 : 1;
}

if (process.argv[1]?.endsWith('check-full-acceptance.mjs')) {
  main();
}
