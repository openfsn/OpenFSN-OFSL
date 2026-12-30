#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
} from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  sortKeysDeep,
  repoRoot as defaultRepoRoot,
} from '../../../scripts/release/lib/release-utils.mjs';
import { ofstdReleaseUnits } from '../../../scripts/release/module-profiles.mjs';
import { createOfslOutputLayoutEnvironment, resolveOfslOutputLayout } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { findOfslPackage, loadOfslPackagePlan } from '../../../scripts/lib/ofsl-package-plan-loader.mjs';
import { collectSnapshot, collectWasmExportSurface } from './reproducible-build-snapshot.mjs';
export { collectSnapshot, collectWasmExportSurface, compareWasmExportSurface } from './reproducible-build-snapshot.mjs';
import { resolveOfslBuildToolEnvironment, resolveOfslTypeScriptParserIdentities } from '../../../scripts/build/ofslBuildToolEnvironment.mjs';
import { FORMAL_GLOBAL_THEN_SOURCE_TEMP_TYPESCRIPT_SELECTION } from '../../../scripts/sdk/build-sdk.mjs';
import { readRepositoryVersion } from '../../../scripts/lib/ofsl-contract-utils.mjs';
import {
  compareLaneSnapshots,
  createRunId,
  EXTERNAL_MANAGED_EMSDK_VERSION,
  EXTERNAL_MANAGED_TOOL_SOURCE,
  REQUIRED_SNAPSHOT_SCOPE,
  requiredReproducibleBuildCommands,
  TYPESCRIPT_SOURCE,
  validateEmscriptenToolchain,
  validateRunLayout,
  validateReproducibleBuild,
} from './reproducible-build-model.mjs';

export const RELEASE_VERSION = readRepositoryVersion();
export const RELEASE_MODULE = 'ofstd';
export const LANE_IDS = Object.freeze(['lane-a', 'lane-b']);

const EMSDK_ENV_KEYS = Object.freeze([
  'EMSDK',
  'EMCC',
  'EMXX',
  'EMSDK_NODE',
  'EMSDK_PYTHON',
  'EMSDK_UPSTREAM',
  'EM_CONFIG',
  'EM_CACHE',
  'EMSDK_OLD_NODE',
]);

export function createManagedEmscriptenEnvironment({
  root = defaultRepoRoot,
  exists = existsSync,
} = {}) {
  const version = EXTERNAL_MANAGED_EMSDK_VERSION;
  const emsdkRoot = resolve(root, 'temp', 'tools', `emsdk-${version}`);
  const emscriptenRoot = resolve(emsdkRoot, 'upstream', 'emscripten');
  const emcc = resolve(emscriptenRoot, process.platform === 'win32' ? 'emcc.exe' : 'emcc');
  const emxx = resolve(emscriptenRoot, process.platform === 'win32' ? 'em++.exe' : 'em++');
  const emcmakeToolchain = resolve(emscriptenRoot, 'cmake', 'Modules', 'Platform', 'Emscripten.cmake');
  const paths = [['EMSDK', emsdkRoot], ['EMCC', emcc], ['EMXX', emxx], ['emcmakeToolchain', emcmakeToolchain]];
  const missing = paths.filter(([, path]) => !exists(path));
  if (missing.length) throw new Error(`受管 EMSDK 缺少路径：${missing.map(([name, path]) => `${name}=${path}`).join('；')}`);
  const env = { EMSDK: emsdkRoot, EMCC: emcc, EMXX: emxx };
  const toolchain = {
    source: EXTERNAL_MANAGED_TOOL_SOURCE,
    version,
    root: emsdkRoot,
    emscriptenRoot,
    emcc,
    emxx,
    emcmakeToolchain,
    env,
  };
  const validation = validateEmscriptenToolchain({ emscriptenToolchain: toolchain, requireManagedEmscripten: true, expectedEmsdkRoot: emsdkRoot, expectedEmsdkVersion: version });
  if (validation.status !== 'GO') throw new Error(validation.reasons.join('；'));
  return { env, toolchain };
}

function normalizeBuildToolSelection(selection) {
  if (selection?.typescript?.toolchain) return selection;
  if (!selection?.typescript || !selection?.emscripten || !selection.env) throw new Error('统一构建工具选择字段缺失');
  const { emscripten, env } = selection;
  return {
    typescript: { env, toolchain: selection.typescript },
    emscripten: { env, toolchain: { ...emscripten,
      emscriptenRoot: emscripten.emscriptenRoot ?? resolve(emscripten.root, 'upstream', 'emscripten'),
      emcmakeToolchain: emscripten.emcmakeToolchain ?? emscripten.cmakePath,
      sourceRepoRoot: selection.sourceRepoRoot, managedToolsRoot: selection.managedToolsRoot, env,
    } },
  };
}

function samePath(left, right) {
  const first = resolve(left).replaceAll('\\', '/').replace(/\/$/, '');
  const second = resolve(right).replaceAll('\\', '/').replace(/\/$/, '');
  return process.platform === 'win32' ? first.toLowerCase() === second.toLowerCase() : first === second;
}

function isPathInside(parent, candidate) {
  const child = relative(resolve(parent), resolve(candidate));
  return child !== '' && child !== '..' && !child.startsWith(`..${sep}`) && !child.startsWith('/') && !/^[A-Za-z]:/.test(child);
}

function parseArgs(argv) {
  const result = {
    version: null,
    moduleName: null,
    modelOnly: false,
    dryRun: false,
    allowNonAcceptanceZero: false,
    help: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      result.help = true;
    } else if (arg === '--version') {
      result.version = argv[++index] ?? null;
    } else if (arg.startsWith('--version=')) {
      result.version = arg.slice('--version='.length);
    } else if (arg === '--module') {
      result.moduleName = argv[++index] ?? null;
    } else if (arg.startsWith('--module=')) {
      result.moduleName = arg.slice('--module='.length);
    } else if (arg === '--model-only') {
      result.modelOnly = true;
    } else if (arg === '--dry-run') {
      result.dryRun = true;
    } else if (arg === '--allow-non-acceptance-zero') {
      result.allowNonAcceptanceZero = true;
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }

  if (result.help) return result;
  if (result.version !== RELEASE_VERSION || result.moduleName !== RELEASE_MODULE) {
    throw new Error(`唯一正式入口要求 --version ${RELEASE_VERSION} --module ${RELEASE_MODULE}`);
  }
  if (result.modelOnly && result.dryRun) {
    throw new Error('--model-only 与 --dry-run 不能同时使用');
  }
  if (result.allowNonAcceptanceZero && !result.modelOnly && !result.dryRun) {
    throw new Error('--allow-non-acceptance-zero 仅允许用于 --model-only 或 --dry-run 开发 smoke');
  }
  return result;
}

function printHelp() {
  console.log(`用法：
  node tests/ofstd/release/check-reproducible-build.mjs --version ${RELEASE_VERSION} --module ofstd

选项：
  --model-only  只运行 fail-closed model；明确不构成 GO 或 acceptance。
  --dry-run     只打印双 lane 计划；明确不构成 GO 或 acceptance。
  --allow-non-acceptance-zero 仅开发 smoke 使用；允许上述两种非 acceptance 模式 exit 0。
  --help        显示帮助。

正式入口会在 temp/ofstd-release/${RELEASE_VERSION}/repro 下创建唯一 runRoot，再在其中创建 lane-a/lane-b，
从当前 HEAD clone 两个独立 checkout，每个 lane 使用独立 outputBaseRoot 和同一 candidateId；
依次执行 build-active-profiles.mjs、pack-codegen-kit.mjs 和 check-independent-install.mjs。
`);
}

export function buildNpmInvocation(args, {
  platform = process.platform,
  comSpec = process.env.ComSpec ?? process.env.COMSPEC,
} = {}) {
  const npmArgs = [...args];
  if (platform !== 'win32') return { command: 'npm', args: npmArgs };
  const command = typeof comSpec === 'string' && comSpec.trim().length > 0
    ? comSpec
    : 'cmd.exe';
  return {
    command,
    args: ['/d', '/s', '/c', 'npm.cmd', ...npmArgs],
  };
}

function runCommand(command, args, { cwd, env = process.env } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    encoding: 'utf8',
    shell: false,
    stdio: 'pipe',
  });
  const code = result.error ? null : (result.status ?? 1);
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
  return {
    command,
    args,
    code,
    output,
    error: result.error?.message ?? null,
  };
}

function outputTail(output) {
  return String(output ?? '').trim().split(/\r?\n/).filter(Boolean).slice(-4).join(' | ').slice(0, 1200);
}

function readCurrentCommit(repoRoot) {
  const result = runCommand('git', ['rev-parse', 'HEAD'], { cwd: repoRoot });
  const commit = result.output.split(/\r?\n/)[0]?.trim() ?? '';
  if (result.code !== 0 || !/^[0-9a-f]{40}$/.test(commit)) {
    throw new Error(`无法读取当前完整 HEAD commit：${outputTail(result.output) || result.error || 'unknown'}`);
  }
  return commit;
}

export function validateCleanCheckoutStatus(status) {
  if (typeof status !== 'string') return ['无法核验当前 checkout 状态'];
  const normalized = status.trim();
  return normalized.length === 0
    ? []
    : [`当前 checkout 非 clean，clone 前拒绝 reproducible acceptance：${normalized}`];
}

export function validateAcceptancePreflight({ worktreeStatus } = {}) {
  const reasons = validateCleanCheckoutStatus(worktreeStatus);
  return {
    status: reasons.length === 0 ? 'GO' : 'NO-GO',
    reasons,
  };
}

function assertCleanCheckout(repoRoot) {
  const result = runCommand('git', ['status', '--porcelain=v1', '--untracked-files=all'], { cwd: repoRoot });
  if (result.code !== 0) {
    throw new Error(`无法读取 checkout 状态，拒绝 acceptance：${outputTail(result.output) || result.error || 'unknown'}`);
  }
  const preflight = validateAcceptancePreflight({ worktreeStatus: result.output });
  if (preflight.status !== 'GO') throw new Error(preflight.reasons.join('；'));
}

function inspectExistingPath(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return {
    exists: false,
    isSymbolicLink: false,
    isJunction: false,
    isReparsePoint: false,
  };
  let realPath = path;
  try {
    realPath = realpathSync.native(path);
  } catch (error) {
    return {
      exists: true,
      isSymbolicLink: stat.isSymbolicLink(),
      isJunction: false,
      isReparsePoint: stat.isSymbolicLink(),
      error: error.message,
    };
  }
  return {
    exists: true,
    isDirectory: stat.isDirectory(),
    isSymbolicLink: stat.isSymbolicLink(),
    isJunction: !samePath(realPath, path),
    isReparsePoint: stat.isSymbolicLink() || !samePath(realPath, path),
    realPath,
  };
}

function validatePathChain(repoRoot, target) {
  const reasons = [];
  const root = resolve(repoRoot);
  const absoluteTarget = resolve(target);
  if (!isPathInside(root, absoluteTarget) && !samePath(root, absoluteTarget)) {
    return [`路径越出 repo root：${absoluteTarget}`];
  }

  const relativeTarget = relative(root, absoluteTarget);
  let current = root;
  for (const segment of relativeTarget.split(sep).filter(Boolean)) {
    current = resolve(current, segment);
    const info = inspectExistingPath(current);
    if (!info.exists) continue;
    if (info.isSymbolicLink) reasons.push(`路径组件不得是 symlink：${current}`);
    if (info.isJunction) reasons.push(`路径组件不得是 Junction：${current}`);
    if (info.isReparsePoint) reasons.push(`路径组件不得是 reparse point：${current}`);
    if (info.error) reasons.push(`无法核验路径组件真实路径：${current}：${info.error}`);
  }
  return reasons;
}

function assertRunLayout({ repoRoot, reproRoot, runRoot }) {
  const layout = validateRunLayout({
    repoRoot,
    reproRoot,
    runRoot,
    laneIds: LANE_IDS,
    inspectPath: inspectExistingPath,
  });
  const reasons = [
    ...layout.reasons,
    ...validatePathChain(repoRoot, reproRoot),
    ...validatePathChain(repoRoot, runRoot),
    ...layout.lanePaths.flatMap((lanePath) => validatePathChain(repoRoot, lanePath)),
  ];
  if (reasons.length > 0) throw new Error([...new Set(reasons)].join('；'));
  mkdirSync(runRoot, { recursive: true });
}

function assertLaneLocation(repoRoot, runRoot, lanePath) {
  const reasons = [];
  if (!isPathInside(runRoot, lanePath)) reasons.push(`lane 必须位于 runRoot 内：${lanePath}`);
  if (samePath(lanePath, repoRoot) || samePath(lanePath, runRoot)) {
    reasons.push(`lane 不得复用 repo 或 runRoot：${lanePath}`);
  }
  reasons.push(...validatePathChain(repoRoot, lanePath));
  if (inspectExistingPath(lanePath).exists) reasons.push(`lane 已存在，拒绝覆盖：${lanePath}`);
  if (reasons.length > 0) throw new Error(reasons.join('；'));
}

export function buildSandboxEnv(lanePath, { typescriptEnv, emscriptenEnv } = {}) {
  const env = { ...process.env, ...typescriptEnv, ...emscriptenEnv };
  const blocked = new Set([
    'NODE_PATH',
    'NODE_OPTIONS',
    'NPM_CONFIG_PREFIX',
    'NPM_CONFIG_GLOBAL',
    'NPM_CONFIG_USERCONFIG',
    'NPM_CONFIG_GLOBALCONFIG',
    'NPM_CONFIG_INIT_MODULE',
    'INIT_CWD',
    'NPM_CONFIG_OFFLINE', 'NPM_CONFIG_REGISTRY', 'NPM_CONFIG_PREFER_OFFLINE',
    'NPM_CONFIG_AUDIT', 'NPM_CONFIG_FUND', 'NPM_CONFIG_CACHE',
    ...EMSDK_ENV_KEYS,
  ]);
  for (const key of Object.keys(env)) if (blocked.has(key.toUpperCase())) delete env[key];
  for (const key of EMSDK_ENV_KEYS.slice(0, 3)) {
    if (emscriptenEnv?.[key] !== undefined) env[key] = emscriptenEnv[key];
  }
  env.NPM_CONFIG_OFFLINE = 'true';
  env.npm_config_offline = 'true';
  env.NPM_CONFIG_REGISTRY = 'http://127.0.0.1:9/';
  env.npm_config_registry = 'http://127.0.0.1:9/';
  env.NPM_CONFIG_PREFER_OFFLINE = 'false';
  env.npm_config_prefer_offline = 'false';
  env.NPM_CONFIG_AUDIT = 'false';
  env.npm_config_audit = 'false';
  env.NPM_CONFIG_FUND = 'false';
  env.npm_config_fund = 'false';
  env.NPM_CONFIG_CACHE = resolve(lanePath, '.npm-cache');
  env.npm_config_cache = resolve(lanePath, '.npm-cache');
  return env;
}

function collectExternalLinks(root) {
  const violations = [];
  const visited = new Set();

  function visit(directory) {
    const normalized = resolve(directory).toLowerCase();
    if (visited.has(normalized)) return;
    visited.add(normalized);
    let entries;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch (error) {
      violations.push(`无法读取 sandbox 路径：${directory}：${error.message}`);
      return;
    }
    for (const entry of entries) {
      if (entry.name === '.git' || entry.name === '.npm-cache') continue;
      const path = resolve(directory, entry.name);
      const info = inspectExistingPath(path);
      if (info.isSymbolicLink || info.isJunction || info.isReparsePoint) {
        if (!info.realPath || !isPathInside(root, info.realPath)) {
          violations.push(`拒绝外部 symlink/Junction/workspace fallback：${path} -> ${info.realPath ?? 'unknown'}`);
        }
        continue;
      }
      if (entry.isDirectory()) visit(path);
    }
  }

  visit(root);
  return violations;
}

function cloneLane(repoRoot, lanePath, commit) {
  const clone = runCommand('git', [
    'clone',
    '--no-local',
    '--no-hardlinks',
    '--no-tags',
    repoRoot,
    lanePath,
  ], { cwd: repoRoot });
  if (clone.code !== 0) {
    throw new Error(`git clone 失败：${outputTail(clone.output) || clone.error || 'unknown'}`);
  }

  const checkout = runCommand('git', ['checkout', '--detach', commit], { cwd: lanePath });
  if (checkout.code !== 0) {
    throw new Error(`sandbox checkout ${commit} 失败：${outputTail(checkout.output) || checkout.error || 'unknown'}`);
  }
  const observed = runCommand('git', ['rev-parse', 'HEAD'], { cwd: lanePath });
  const observedCommit = observed.output.split(/\r?\n/)[0]?.trim() ?? '';
  if (observed.code !== 0 || observedCommit !== commit) {
    throw new Error(`sandbox commit 绑定失败：expected=${commit} observed=${observedCommit || 'missing'}`);
  }
}

function prepareLane({ repoRoot, runRoot, laneId, commit, outputRoot, candidateId, typescriptEnv, emscriptenEnv }) {
  const lanePath = resolve(runRoot, laneId);
  assertLaneLocation(repoRoot, runRoot, lanePath);
  mkdirSync(resolve(runRoot), { recursive: true });
  cloneLane(repoRoot, lanePath, commit);
  assertCleanCheckout(lanePath);

  const env = buildSandboxEnv(lanePath, { typescriptEnv, emscriptenEnv });
  const clean = runCommand(process.execPath, ['scripts/clean/clean-generated.mjs'], { cwd: lanePath, env });
  if (clean.code !== 0) {
    throw new Error(`sandbox 清理生成物失败：${outputTail(clean.output) || clean.error || 'unknown'}`);
  }
  if (existsSync(resolve(lanePath, 'dist'))) {
    throw new Error(`sandbox clean 后仍存在 dist，拒绝使用预存产物：${resolve(lanePath, 'dist')}`);
  }

  const linkViolations = collectExternalLinks(lanePath);
  if (linkViolations.length > 0) throw new Error(linkViolations.join('；'));
  if (existsSync(outputRoot)) throw new Error(`lane 输出根已存在，拒绝复用：${outputRoot}`);
  const pathErrors = validatePathChain(repoRoot, outputRoot);
  if (pathErrors.length) throw new Error(pathErrors.join('；'));
  mkdirSync(outputRoot, { recursive: true });
  const layout = resolveOfslOutputLayout({ sourceRoot: lanePath, outputBaseRoot: outputRoot, mode: 'release', candidateId });
  return { lanePath, env: createOfslOutputLayoutEnvironment(layout, env), commit, layout };
}

function compareExportSurfaces(left, right) {
  const leftText = JSON.stringify(sortKeysDeep(left ?? {}));
  const rightText = JSON.stringify(sortKeysDeep(right ?? {}));
  return leftText === rightText ? [] : ['两个 lane 的 WASM exports surface 不一致'];
}

function packageIdentities(sourceRoot, plan, profile) {
  const codegen = JSON.parse(readFileSync(resolve(sourceRoot, 'packages/codegen-kit/package.json'), 'utf8'));
  return sortKeysDeep({
    suiteVersion: plan.suiteVersion,
    codegen: { name: codegen.name, version: codegen.version, dependencies: codegen.dependencies },
    packages: ['support:runtime', 'support:consumer-kit', `composition:${profile}`]
      .map((id) => findOfslPackage(plan, id)),
  });
}

export function readLaneParserIdentities(sourceRoot, toolchain) {
  const identities = resolveOfslTypeScriptParserIdentities({ sourceRoot, sdkToolchain: toolchain });
  for (const identity of identities) {
    if (isPathInside(sourceRoot, identity.packageRoot)) {
      const errors = validatePathChain(sourceRoot, identity.packageRoot);
      if (errors.length) throw new Error(errors.join('；'));
    } else if (!(toolchain.source === 'GLOBAL' && samePath(identity.packageRoot, toolchain.root))) {
      throw new Error(`TypeScript parser 禁止 workspace/sibling fallback：${identity.packageRoot}`);
    }
  }
  return identities;
}

function loadReleaseUnits(rootDir) {
  const units = ofstdReleaseUnits({ rootDir });
  if (!Array.isArray(units) || units.length === 0 || units.some(
    (unit) => typeof unit !== 'string' || unit.trim().length === 0 || unit !== unit.trim(),
  )) {
    throw new Error('ofstd release profile 未提供有效 contract unit 集合');
  }
  if (new Set(units).size !== units.length) {
    throw new Error('ofstd release profile contract unit 集合不得重复');
  }
  return [...units];
}

function smokeSnapshot(hash, units) {
  return {
    scope: [...REQUIRED_SNAPSHOT_SCOPE],
    files: REQUIRED_SNAPSHOT_SCOPE.map((scope, index) => ({
      scope,
      path: `model-smoke/${scope}/artifact-${index}.bin`,
      sha256: hash,
    })),
    units: [...units],
  };
}

function runModelSmoke(repoRoot, reproRoot, runRoot, releaseUnits, candidateId) {
  const hashA = 'a'.repeat(64);
  const hashB = 'b'.repeat(64);
  const inspectDirectory = () => ({
    exists: true,
    isDirectory: true,
    isSymbolicLink: false,
    isJunction: false,
  });
  const makeLane = (id, sandboxPath, overrides = {}) => ({
    ...plannedLane({ repoRoot, runRoot, laneId: id, version: RELEASE_VERSION, moduleName: RELEASE_MODULE, candidateId }),
    preexistingPaths: [],
    snapshot: smokeSnapshot(hashA, releaseUnits),
    ...overrides,
  });
  const valid = validateReproducibleBuild({
    repoRoot,
    reproRoot,
    runRoot,
    inspectPath: inspectDirectory,
    candidateId,
    lanes: [
      makeLane('lane-a', resolve(runRoot, 'lane-a')),
      makeLane('lane-b', resolve(runRoot, 'lane-b')),
    ],
    releaseUnits,
  });
  const comparatorPositive = compareLaneSnapshots(smokeSnapshot(hashA, releaseUnits), smokeSnapshot(hashA, releaseUnits), {
    requiredUnits: releaseUnits,
  });
  const comparatorNegative = compareLaneSnapshots(smokeSnapshot(hashA, releaseUnits), smokeSnapshot(hashB, releaseUnits), {
    requiredUnits: releaseUnits,
  });
  const parameterNegative = validateReproducibleBuild({
    repoRoot,
    reproRoot,
    runRoot,
    inspectPath: inspectDirectory,
    candidateId,
    lanes: [
      makeLane('lane-a', resolve(runRoot, 'lane-a'), {
        commands: [{ command: 'node', args: ['scripts/sdk/pack.mjs', '--skip-build'] }],
        buildArgs: ['node', 'scripts/sdk/pack.mjs', '--skip-build'],
      }),
      makeLane('lane-b', resolve(runRoot, 'lane-b')),
    ],
    releaseUnits,
  });
  const reasons = [];
  if (valid.status !== 'GO') reasons.push(`model positive smoke 非 GO：${valid.reasons.join('；')}`);
  if (comparatorPositive.status !== 'GO') reasons.push('comparator positive smoke 非 GO');
  if (comparatorNegative.status !== 'NO-GO') reasons.push('comparator negative smoke 未 fail-closed');
  if (parameterNegative.status !== 'NO-GO') reasons.push('parameter negative smoke 未 fail-closed');
  return {
    status: reasons.length === 0 ? 'PASS' : 'FAIL',
    reasons,
    comparator: comparatorNegative.status,
    parameterGuard: parameterNegative.status,
  };
}

function laneCommands(version, moduleName, outputRoot, candidateId) {
  return requiredReproducibleBuildCommands({ version, moduleName, outputRoot, candidateId })
    .map((spec) => ({ command: process.execPath, args: [...spec.args] }));
}

function plannedLane({ repoRoot, runRoot, laneId, version, moduleName, candidateId, typescriptToolchain, emscriptenToolchain, parsers }) {
  const sandboxPath = resolve(runRoot, laneId);
  const outputRoot = resolve(sandboxPath, 'temp', 'repro-output');
  const commands = laneCommands(version, moduleName, outputRoot, candidateId);
  return {
    id: laneId,
    sandboxPath,
    outputRoot,
    layoutBinding: { sourceRoot: sandboxPath, outputBaseRoot: outputRoot, mode: 'release', candidateId },
    commands,
    buildArgs: commands.flatMap((command) => [command.command, ...command.args]),
    preexistingPaths: [],
    snapshot: null,
    allowNetwork: false,
    networkFallback: false,
    allowWorkspaceFallback: false,
    workspaceFallback: false,
    typescriptSource: typescriptToolchain?.source ?? TYPESCRIPT_SOURCE,
    typescriptRoot: typescriptToolchain?.root, typescriptCompilerPath: typescriptToolchain?.compilerPath,
    typescriptVersion: typescriptToolchain?.version, typescriptTreeSha256: typescriptToolchain?.treeSha256,
    typescriptParsers: parsers,
    emsdkSource: emscriptenToolchain?.source, emsdkRoot: emscriptenToolchain?.root, emsdkVersion: emscriptenToolchain?.version,
    emcc: emscriptenToolchain?.emcc, emxx: emscriptenToolchain?.emxx,
    emcmakeToolchain: emscriptenToolchain?.emcmakeToolchain, emsdkDriverSha256: emscriptenToolchain?.driverSha256,
    repoRoot,
  };
}

function runLane({ repoRoot, runRoot, laneId, commit, version, moduleName, candidateId, releaseUnits, typescript, parsers, expectedPackages }) {
  const lane = plannedLane({
    repoRoot,
    runRoot,
    laneId,
    version,
    moduleName,
    candidateId,
    typescriptToolchain: typescript.toolchain,
    emscriptenToolchain: typescript.emscripten?.toolchain,
    parsers,
  });
  try {
    const prepared = prepareLane({
      repoRoot,
      runRoot,
      laneId,
      commit,
      outputRoot: lane.outputRoot,
      candidateId,
      typescriptEnv: typescript.env,
      emscriptenEnv: typescript.emscripten?.env,
    });
    if (prepared.layout.config.version !== version) throw new Error('lane Source 版本与请求不一致');
    const packagePlan = loadOfslPackagePlan({ rootDir: prepared.lanePath, config: prepared.layout.config });
    if (JSON.stringify(packageIdentities(prepared.lanePath, packagePlan, moduleName)) !== JSON.stringify(expectedPackages)) {
      throw new Error('lane Source 包计划与原 Source 不一致');
    }
    if (JSON.stringify(loadReleaseUnits(prepared.lanePath)) !== JSON.stringify(releaseUnits)) throw new Error('lane Source unit 集合不一致');
    lane.typescriptParsers = readLaneParserIdentities(prepared.lanePath, typescript.toolchain);
    lane.commandResults = [];
    for (const command of lane.commands) {
      const result = runCommand(command.command, command.args, { cwd: prepared.lanePath, env: prepared.env });
      lane.commandResults.push(result);
      if (result.code !== 0) {
        lane.failure = `${command.args[0]} 阻塞：${outputTail(result.output) || result.error || `exit=${result.code}`}`;
        return lane;
      }
    }
    lane.buildResult = lane.commandResults.at(-1);

    const options = { layout: prepared.layout, packagePlan, releaseUnits, profile: moduleName };
    const snapshotResult = collectSnapshot(prepared.lanePath, options);
    const exportResult = collectWasmExportSurface(prepared.lanePath, options);
    lane.snapshot = snapshotResult.snapshot;
    lane.snapshotReasons = [...snapshotResult.reasons, ...exportResult.reasons];
    lane.exportSurface = exportResult.surface;
    const linkViolations = collectExternalLinks(prepared.lanePath);
    lane.snapshotReasons.push(...linkViolations);
    if (lane.snapshotReasons.length > 0) lane.failure = lane.snapshotReasons.join('；');
  } catch (error) {
    lane.failure = error.message;
  }
  return lane;
}

function toolchainModelOptions(typescript, emscripten, parsers) {
  return {
    requireManagedTypeScript: true, typescriptToolchain: typescript.toolchain, typescriptParsers: parsers,
    expectedTypeScriptParsers: parsers, requireTypeScriptParsers: true,
    expectedTypeScriptRoot: typescript.toolchain.root, expectedTypeScriptVersion: typescript.toolchain.version,
    expectedTypeScriptTreeSha256: typescript.toolchain.treeSha256,
    requireManagedEmscripten: true, emscriptenToolchain: emscripten.toolchain,
    expectedEmsdkRoot: emscripten.toolchain.root, expectedEmsdkVersion: emscripten.toolchain.version,
  };
}

function modelOnlyResult({ repoRoot, reproRoot, runRoot, commit, version, moduleName, candidateId, mode, allowNonAcceptanceZero, releaseUnits, typescript, emscripten, parsers }) {
  const lanes = LANE_IDS.map((laneId) => plannedLane({
    repoRoot,
    runRoot,
    laneId,
    version,
    moduleName,
    candidateId,
    typescriptToolchain: typescript.toolchain,
    emscriptenToolchain: emscripten.toolchain,
    parsers,
  }));
  const model = validateReproducibleBuild({
    repoRoot, reproRoot, runRoot, lanes, requiredSnapshotScope: REQUIRED_SNAPSHOT_SCOPE, releaseUnits, version, moduleName, candidateId,
    ...toolchainModelOptions(typescript, emscripten, parsers),
  });
  return {
    status: 'NO-GO',
    acceptanceRan: false,
    mode,
    commit,
    reproRoot,
    runRoot,
    lanes,
    model,
    typescriptSource: typescript.toolchain.source,
    typescriptVersion: typescript.toolchain.version,
    typescriptTreeSha256: typescript.toolchain.treeSha256,
    typescriptToolRoot: typescript.toolchain.root,
    emsdkVersion: emscripten.toolchain.version,
    emsdkRoot: emscripten.toolchain.root,
    emcc: emscripten.toolchain.emcc,
    emxx: emscripten.toolchain.emxx,
    emcmakeToolchain: emscripten.toolchain.emcmakeToolchain,
    sourceRepoRoot: typescript.toolchain.sourceRepoRoot,
    managedToolsRoot: typescript.toolchain.managedToolsRoot,
    toolchainReceipt: 'NOT-RECORDED',
    selfCheck: runModelSmoke(repoRoot, reproRoot, runRoot, releaseUnits, candidateId),
    allowNonAcceptanceZero,
    reasons: [`${mode} 仅为计划/model 检查，不构成 GO 或 acceptance`],
  };
}

export function runReproducibleBuild({
  repoRoot = defaultRepoRoot,
  version = RELEASE_VERSION,
  moduleName = RELEASE_MODULE,
  mode = 'acceptance',
  allowNonAcceptanceZero = false,
  testToolchainFactory = null,
} = {}) {
  if (!['acceptance', 'model-only', 'dry-run'].includes(mode)) throw new Error(`构建模式无效：${mode}`);
  if (testToolchainFactory !== null && testToolchainFactory !== undefined && typeof testToolchainFactory !== 'function') {
    throw new Error('testToolchainFactory 必须是函数');
  }
  if (mode === 'acceptance' && testToolchainFactory) throw new Error('正式 acceptance 禁止注入测试工具链');
  const reproRoot = resolve(repoRoot, 'temp', 'ofstd-release', version, 'repro');
  const releaseUnits = loadReleaseUnits(repoRoot);
  if (version !== readRepositoryVersion({ sourceRoot: repoRoot }) || moduleName !== RELEASE_MODULE) {
    throw new Error('请求版本或 profile 与 Source 合同不一致');
  }
  if (mode === 'acceptance') assertCleanCheckout(repoRoot);
  const testToolchains = testToolchainFactory?.({ repoRoot });
  const toolchains = normalizeBuildToolSelection(testToolchains
    ?? resolveOfslBuildToolEnvironment({
      root: repoRoot,
      browser: null,
      expectedEmscriptenVersion: EXTERNAL_MANAGED_EMSDK_VERSION,
      typescriptSelectionMode: FORMAL_GLOBAL_THEN_SOURCE_TEMP_TYPESCRIPT_SELECTION,
    }));
  const { typescript, emscripten } = toolchains;
  const parsers = resolveOfslTypeScriptParserIdentities({ sourceRoot: repoRoot, sdkToolchain: typescript.toolchain });
  const commit = readCurrentCommit(repoRoot);
  const candidateId = `repro-${commit.slice(0, 12)}`;
  const runRoot = resolve(reproRoot, createRunId({ commit }));
  if (mode === 'model-only' || mode === 'dry-run') {
    return modelOnlyResult({ repoRoot, reproRoot, runRoot, commit, version, moduleName, candidateId, mode, allowNonAcceptanceZero, releaseUnits, typescript, emscripten, parsers });
  }

  const expectedPackages = packageIdentities(repoRoot, loadOfslPackagePlan({ rootDir: repoRoot }), moduleName);
  assertRunLayout({ repoRoot, reproRoot, runRoot });
  const lanes = [];
  for (const laneId of LANE_IDS) {
    lanes.push(runLane({ repoRoot, runRoot, laneId, commit, version, moduleName, candidateId, releaseUnits, typescript: { ...typescript, emscripten }, parsers, expectedPackages }));
    if (lanes.at(-1).failure) break;
  }

  const model = validateReproducibleBuild({
    repoRoot, reproRoot, runRoot, lanes, requiredSnapshotScope: REQUIRED_SNAPSHOT_SCOPE, releaseUnits, version, moduleName, candidateId,
    ...toolchainModelOptions(typescript, emscripten, parsers),
  });
  const reasons = [
    ...lanes.flatMap((lane) => lane.snapshotReasons ?? (lane.failure ? [lane.failure] : [])),
    ...model.reasons,
  ];
  if (lanes.length === 2 && lanes.every((lane) => lane.exportSurface)) {
    reasons.push(...compareExportSurfaces(lanes[0].exportSurface, lanes[1].exportSurface));
  } else {
    reasons.push('两个 lane 都必须完成真实 WASM exports 采集');
  }
  const buildCompleted = lanes.length === 2
    && lanes.every((lane) => lane.commandResults?.length === lane.commands?.length)
    && lanes.every((lane) => lane.commandResults.every((command) => command.code === 0));
  return {
    status: buildCompleted && model.status === 'GO' && reasons.length === 0 ? 'GO' : 'NO-GO',
    acceptanceRan: lanes.some((lane) => lane.commandResults?.length > 0),
    mode: 'acceptance',
    commit,
    reproRoot,
    runRoot,
    lanes,
    model,
    typescriptSource: typescript.toolchain.source,
    typescriptVersion: typescript.toolchain.version,
    typescriptTreeSha256: typescript.toolchain.treeSha256,
    typescriptToolRoot: typescript.toolchain.root,
    emsdkVersion: emscripten.toolchain.version,
    emsdkRoot: emscripten.toolchain.root,
    emcc: emscripten.toolchain.emcc,
    emxx: emscripten.toolchain.emxx,
    emcmakeToolchain: emscripten.toolchain.emcmakeToolchain,
    sourceRepoRoot: typescript.toolchain.sourceRepoRoot,
    managedToolsRoot: typescript.toolchain.managedToolsRoot,
    toolchainReceipt: 'NOT-RECORDED',
    reasons,
  };
}

function printResult(result) {
  const modeLabel = result.mode === 'acceptance' ? 'acceptance' : `${result.mode}/non-acceptance`;
  console.log(`[OFSTD reproducible] ${result.status} mode=${modeLabel} version=${RELEASE_VERSION} module=${RELEASE_MODULE}`);
  if (result.selfCheck) {
    console.log(`[OFSTD reproducible] modelSmoke=${result.selfCheck.status} comparatorNegative=${result.selfCheck.comparator} parameterGuard=${result.selfCheck.parameterGuard}`);
    console.log(`[OFSTD reproducible] NON_ACCEPTANCE_MODE=${result.mode} allowNonAcceptanceZero=${result.allowNonAcceptanceZero ? 'ENABLED' : 'DISABLED'}`);
  }
  if (result.commit) console.log(`[OFSTD reproducible] sourceCommit=${result.commit}`);
  if (result.reproRoot) console.log(`[OFSTD reproducible] reproRoot=${result.reproRoot}`);
  if (result.runRoot) console.log(`[OFSTD reproducible] runRoot=${result.runRoot}`);
  console.log(`[OFSTD reproducible] sourceRepoRoot=${result.sourceRepoRoot ?? 'NOT-RECORDED'} managedToolsRoot=${result.managedToolsRoot ?? 'NOT-RECORDED'}`);
  console.log(`[OFSTD reproducible] typescriptSource=${result.typescriptSource ?? TYPESCRIPT_SOURCE} version=${result.typescriptVersion ?? 'checkout-local'} hash=${result.typescriptTreeSha256 ?? 'not-recorded'} typescriptToolRoot=${result.typescriptToolRoot ?? 'NOT-RECORDED'}`);
  console.log(`[OFSTD reproducible] typescriptParsers=${JSON.stringify(result.model?.typescriptParsers?.identities ?? [])}`);
  const emscripten = result.model?.emscripten;
  console.log(`[OFSTD reproducible] emsdkSource=${emscripten?.source ?? 'NOT-RECORDED'} emsdkVersion=${result.emsdkVersion ?? 'NOT-RECORDED'} driverSha256=${emscripten?.driverSha256 ?? 'NOT-RECORDED'} emsdkRoot=${result.emsdkRoot ?? 'NOT-RECORDED'} emcc=${result.emcc ?? 'NOT-RECORDED'} emxx=${result.emxx ?? 'NOT-RECORDED'} emcmakeToolchain=${result.emcmakeToolchain ?? 'NOT-RECORDED'}`);
  console.log(`[OFSTD reproducible] toolchainReceipt=${result.toolchainReceipt ?? 'NOT-RECORDED'}`);
  for (const lane of result.lanes ?? []) {
    console.log(`[OFSTD reproducible] ${lane.id} sandbox=${lane.sandboxPath} outputRoot=${lane.outputRoot} candidateId=${lane.layoutBinding.candidateId}`);
    if (result.mode !== 'acceptance') {
      for (const command of lane.commands ?? []) {
        console.log(`[OFSTD reproducible] ${lane.id} planned=${command.command} ${command.args.join(' ')}`);
      }
    }
    for (const [index, command] of (lane.commandResults ?? []).entries()) {
      console.log(`[OFSTD reproducible] ${lane.id} command-${index + 1} exit=${command.code ?? 'spawn-failed'}${outputTail(command.output) ? ` tail=${outputTail(command.output)}` : ''}`);
    }
    if (lane.failure) console.error(`[OFSTD reproducible] ${lane.id} NO-GO ${lane.failure}`);
  }
  console.log(`[OFSTD reproducible] realAcceptance=${result.acceptanceRan ? 'RUN' : 'NOT-RUN'}`);
  if (result.mode !== 'acceptance') {
    console.log(`[OFSTD reproducible] snapshotScopes=${REQUIRED_SNAPSHOT_SCOPE.join(',')}`);
    console.log('[OFSTD reproducible] networkFallback=DISABLED workspaceFallback=DISABLED sandboxCreation=NOT-RUN buildExecution=NOT-RUN acceptanceStatus=NO-GO');
  }
  for (const reason of [...new Set(result.reasons ?? [])]) console.error(`[OFSTD reproducible] NO-GO ${reason}`);
  if (result.mode !== 'acceptance') console.log('[OFSTD reproducible] 以上结果不是 GO，也不是正式 acceptance。');
}

export function main(argv = process.argv.slice(2)) {
  try {
    const args = parseArgs(argv);
    if (args.help) {
      printHelp();
      return 0;
    }
    const mode = args.modelOnly ? 'model-only' : args.dryRun ? 'dry-run' : 'acceptance';
    const result = runReproducibleBuild({
      repoRoot: defaultRepoRoot,
      version: args.version,
      moduleName: args.moduleName,
      mode,
      allowNonAcceptanceZero: args.allowNonAcceptanceZero,
    });
    printResult(result);
    if (mode !== 'acceptance') {
      return result.selfCheck?.status === 'PASS' && args.allowNonAcceptanceZero ? 0 : 2;
    }
    return result.status === 'GO' ? 0 : 1;
  } catch (error) {
    console.error(`[OFSTD reproducible] NO-GO ${error.message}`);
    console.error('[OFSTD reproducible] sourceRepoRoot=NOT-RECORDED managedToolsRoot=NOT-RECORDED');
    console.error('[OFSTD reproducible] typescriptToolRoot=NOT-RECORDED hash=NOT-RECORDED');
    console.error('[OFSTD reproducible] toolchainReceipt=NOT-RECORDED');
    console.error(`[OFSTD reproducible] realAcceptance=NOT-RUN`);
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
