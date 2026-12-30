// candidate dirty-state owner：把同一 DAG 产生的精确派生路径登记给 release readback，源码漂移立即阻断。
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { assertOfslMutableEvidencePath, resolveOfslOutputLayoutBinding } from '../lib/ofsl-output-layout.mjs';
import { repoRoot } from '../lib/ofsl-contract-utils.mjs';
import { validateMaterializationRoots } from '../fs/materialization-roots.mjs';
import { releaseGitEnvironment } from '../release/lib/release-git-environment.mjs';
import { isOrdinaryV2ReleaseVersion } from '../release/lib/release-version-classification.mjs';

export const CANDIDATE_DIRTY_STATE_ENV = 'OPENFSN_CANDIDATE_DIRTY_STATE_FILE';

const INITIAL_PATHS = new Set([
  'reports/migrations/v2/candidate-manifest.json',
  'reports/migrations/v2/cutover-receipt.json',
]);

const GENERATED_PREFIXES = [
  'dist/',
  'ofsl/idl/',
  'ofsl/ir/',
  'reports/release/',
];

const GENERATED_EXACT_PATHS = new Set([
  ...INITIAL_PATHS,
  'cpp/runtime/ofsn_abi.h',
  'reports/migrations/v2/generator-artifacts.json',
  'reports/migrations/v2/generator-observation.json',
]);

export function initializeCandidateDirtyState({ rootDir, candidateId, sourceCommit, layout = null, environment = process.env }) {
  const binding = resolveCandidateLayout({ rootDir, candidateId, layout, environment });
  const statePath = candidateStatePath(binding);
  assertStateFilePath(statePath);
  if (existsSync(statePath)) throw new Error(`candidate dirty-state 已存在，禁止覆盖：${statePath}`);
  for (const path of [
    `reports/build/build-all-${binding.version}.json`, 'reports/build/ci-execution-reference.json',
    `reports/release/${binding.version}/artifact_manifest.json`, `reports/release/${binding.version}/audit_report.json`,
  ]) {
    if (candidateMarkerExists(resolve(binding.outputBaseRoot, path))) {
      throw new Error('候选报告根已有原件，必须使用专属 output-root');
    }
  }
  const currentCommit = gitCommitAt(rootDir);
  if (currentCommit !== sourceCommit) {
    throw new Error(`candidate HEAD ${currentCommit} 与 source commit ${sourceCommit} 不一致`);
  }
  const dirtyPaths = worktreeStatusPaths(rootDir);
  const unexpected = isOrdinaryV2ReleaseVersion(binding.version) ? dirtyPaths
    : dirtyPaths.filter((path) => !INITIAL_PATHS.has(path));
  if (unexpected.length > 0) {
    throw new Error(`candidate 初始 checkout 含非受管改动：${unexpected.join(', ')}`);
  }
  writeState(statePath, {
    candidateId, sourceCommit, sourceRoot: binding.sourceRoot, outputBaseRoot: binding.outputBaseRoot, outputTarget: binding.outputTarget,
    paths: dirtyPaths, passedStages: [],
  }, { exclusive: true });
  environment[CANDIDATE_DIRTY_STATE_ENV] = statePath;
  return statePath;
}

export function ensureOrdinaryCandidateOwner(layout, { environment = process.env } = {}) {
  const paths = layout?.paths ?? layout;
  if (paths?.mode !== 'release' || !isOrdinaryV2ReleaseVersion(paths.version)) return null;
  validateOrdinaryCandidateRoot(paths);
  const statePath = resolveStatePath(environment, paths.sourceRoot, layout);
  if (statePath) {
    assertCandidateWritable(layout, { environment });
    return statePath;
  }
  assertCandidateWritable(layout, { environment });
  assertCandidateEvidencePaths(paths.sourceRoot, [candidateStatePath(paths)], null);
  assertFreshCandidateBase(paths.outputBaseRoot);
  const sourceCommit = gitCommitAt(paths.sourceRoot);
  if (!/^[0-9a-f]{40}$/u.test(sourceCommit)) throw new Error('普通候选 Source 缺少有效 Git HEAD');
  return initializeCandidateDirtyState({ rootDir: paths.sourceRoot, candidateId: paths.candidateId,
    sourceCommit, layout, environment });
}

function validateOrdinaryCandidateRoot(paths) {
  for (const root of [repoRoot, paths.sourceRoot]) {
    const relation = relative(resolve(root, 'temp'), paths.outputBaseRoot);
    if (!relation || isAbsolute(relation) || relation === '..' || relation.startsWith(`..${sep}`)) {
      throw new Error('普通候选必须使用项目 temp 内的独立 fresh 输出根');
    }
  }
  let existing = resolve(paths.outputBaseRoot);
  for (;;) {
    try { lstatSync(existing); break; } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const parent = dirname(existing);
      if (parent === existing) throw error;
      existing = parent;
    }
  }
  validateMaterializationRoots(paths.sourceRoot, paths.sourceRoot);
  validateMaterializationRoots(existing, existing);
}

function assertFreshCandidateBase(path) {
  assertEvidenceWritePath(path);
  let entries;
  try { entries = readdirSync(path, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  for (const entry of entries) {
    if (entry.name !== 'README.md' || !entry.isFile()) throw new Error('普通候选首次登记需要 fresh 输出根');
  }
}

export function recordCandidateStagePassed({ rootDir, stageName, layout = null, environment = process.env }) {
  const statePath = resolveStatePath(environment, rootDir, layout);
  if (!statePath) return;
  if (typeof stageName !== 'string' || stageName.length === 0) throw new Error('candidate stageName 无效');
  const state = readState(statePath);
  if (gitCommitAt(rootDir) !== state.sourceCommit) throw new Error('candidate DAG 运行期间 HEAD 发生变化');
  writeState(statePath, {
    ...state,
    passedStages: [...new Set([...state.passedStages, stageName])],
  });
}

export function assertCandidateStagePassed({ rootDir, stageName, layout = null, expectedCandidateId, environment = process.env }) {
  const statePath = resolveStatePath(environment, rootDir, layout);
  if (!statePath) throw new Error('candidate stage readback 缺少受管 dirty-state');
  const state = readState(statePath);
  if (expectedCandidateId !== undefined && state.candidateId !== expectedCandidateId) {
    throw new Error('candidate stage readback candidateId 与 manifest 不一致');
  }
  if (gitCommitAt(rootDir) !== state.sourceCommit) throw new Error('candidate stage readback HEAD 漂移');
  if (!state.passedStages.includes(stageName)) throw new Error(`candidate stage 尚未通过：${stageName}`);
  return {
    candidateId: state.candidateId, sourceCommit: state.sourceCommit, stageName,
    sourceRoot: state.sourceRoot, outputBaseRoot: state.outputBaseRoot,
  };
}

export function recordCandidateDirtyState({ rootDir, layout = null, environment = process.env }) {
  const statePath = resolveStatePath(environment, rootDir, layout);
  if (!statePath) return;
  const state = readState(statePath);
  if (gitCommitAt(rootDir) !== state.sourceCommit) {
    throw new Error('candidate DAG 运行期间 HEAD 发生变化');
  }
  const dirtyPaths = worktreeStatusPaths(rootDir);
  const unexpected = dirtyPaths.filter((path) => !isManagedCandidateOutput(path));
  if (unexpected.length > 0) {
    throw new Error(`candidate stage 改写了非派生路径：${unexpected.join(', ')}`);
  }
  writeState(statePath, { ...state, paths: [...new Set([...state.paths, ...dirtyPaths])].sort() });
}

export function normalizedCandidateWorktreeStatus(status, { rootDir, layout = null, environment = process.env } = {}) {
  const statePath = resolveStatePath(environment, rootDir, layout);
  if (!statePath) return status;
  const state = readState(statePath);
  const currentCommit = gitCommitAt(rootDir);
  if (currentCommit !== state.sourceCommit) return `candidate HEAD ${currentCommit} 与 ${state.sourceCommit} 不一致`;
  const allowed = new Set(state.paths);
  return String(status ?? '')
    .split(/\r?\n/u)
    .filter(Boolean)
    .filter((line) => !statusLinePaths(line).every((path) => allowed.has(path)))
    .join('\n');
}

export function worktreeStatusPaths(rootDir) {
  const result = spawnSync('git', ['status', '--porcelain=v1', '--untracked-files=all'], {
    cwd: rootDir,
    env: releaseGitEnvironment(),
    encoding: 'utf8',
    shell: false,
  });
  if (result.error || result.status !== 0) throw new Error('无法读取 candidate git status');
  return String(result.stdout ?? '')
    .split(/\r?\n/u)
    .filter(Boolean)
    .flatMap(statusLinePaths);
}

export function isManagedCandidateOutput(path) {
  return GENERATED_EXACT_PATHS.has(path) || GENERATED_PREFIXES.some((prefix) => path.startsWith(prefix));
}

function statusLinePaths(line) {
  const pathText = line.slice(2).trimStart().replaceAll('\\', '/');
  return pathText.split(' -> ').map((path) => path.replace(/^"|"$/gu, ''));
}

function resolveCandidateLayout({ rootDir, candidateId, layout, environment }) {
  const supplied = layout?.paths ?? layout;
  if (supplied && relative(resolve(rootDir), resolve(supplied.sourceRoot)) !== '') {
    throw new Error('candidate dirty-state layout sourceRoot 与当前 Source 不一致');
  }
  const args = supplied ? [
    '--output-root', supplied.outputBaseRoot, '--mode', supplied.mode, '--candidate-id', supplied.candidateId,
    ...(supplied.outputTarget ? ['--output-target', supplied.outputTarget] : []),
  ] : [];
  const { paths } = resolveOfslOutputLayoutBinding({ sourceRoot: resolve(rootDir), args, environment });
  if (paths.mode !== 'release' || !paths.candidateId) throw new Error('candidate dirty-state 必须绑定当前 release layout');
  if (candidateId !== undefined && paths.candidateId !== candidateId) {
    throw new Error('candidate dirty-state candidateId 与当前 layout 不一致');
  }
  return paths;
}

function candidateStatePath(binding) {
  return resolve(binding.outputBaseRoot, 'reports', 'build', 'candidate-dirty-state.json');
}

function resolveStatePath(environment, rootDir, layout) {
  const supplied = Object.hasOwn(environment, CANDIDATE_DIRTY_STATE_ENV);
  const value = environment[CANDIDATE_DIRTY_STATE_ENV];
  if (supplied && (typeof value !== 'string' || !value)) throw new Error(`${CANDIDATE_DIRTY_STATE_ENV} 不能为空`);
  const paths = layout?.paths ?? layout;
  if (!supplied && (paths?.mode !== 'release' || !isOrdinaryV2ReleaseVersion(paths.version))) return null;
  const binding = resolveCandidateLayout({ rootDir, layout, environment });
  const selected = supplied ? value : candidateStatePath(binding);
  assertStateFilePath(selected);
  if (!supplied && !existsSync(selected)) return null;
  if (!isAbsolute(selected)) throw new Error(`${CANDIDATE_DIRTY_STATE_ENV} 必须为绝对路径`);
  const path = resolve(selected);
  if (relative(candidateStatePath(binding), path) !== '') throw new Error('candidate dirty-state 路径与当前 Output layout 不一致');
  assertStateFilePath(path);
  if (!existsSync(path)) throw new Error(`candidate dirty-state 文件不存在：${path}`);
  const state = readState(path);
  if (state.candidateId !== binding.candidateId
      || typeof state.sourceRoot !== 'string' || !isAbsolute(state.sourceRoot)
      || relative(binding.sourceRoot, resolve(state.sourceRoot)) !== ''
      || typeof state.outputBaseRoot !== 'string' || !isAbsolute(state.outputBaseRoot)
      || relative(binding.outputBaseRoot, resolve(state.outputBaseRoot)) !== ''
      || (state.outputTarget !== undefined && state.outputTarget !== binding.outputTarget)) {
    throw new Error('candidate dirty-state sourceRoot/outputBaseRoot/candidateId 与当前 layout 不一致');
  }
  return path;
}

export function assertCandidateWritable(layout, { environment = process.env } = {}) {
  const paths = layout?.paths ?? layout;
  if (paths?.mode !== 'release') return;
  if (paths.historicalReadOnly || !paths.outputTarget || !paths.candidateId) throw new Error('历史或未绑定候选禁止写入');
  const reportRoot = resolve(paths.outputBaseRoot, 'reports/migrations/v2');
  for (const name of ['candidate-manifest.json', 'final-receipt.json', 'final-raw-receipt.json']) {
    const path = resolve(reportRoot, name);
    if (!candidateMarkerExists(path)) continue;
    assertStateFilePath(path);
    const value = JSON.parse(readFileSync(path, 'utf8'));
    const binding = value.sourceBinding ?? value;
    const candidateId = binding.candidateId ?? value.candidateId;
    const outputTarget = binding.outputTarget ?? value.outputTarget;
    const sourceRoot = binding.sourceRoot ?? value.sourceRoot;
    const outputRoot = binding.outputBaseRoot ?? binding.outputRoot ?? value.outputBaseRoot;
    const deliveryRoot = binding.deliveryRoot ?? value.deliveryRoot;
    const targetMatches = outputTarget === paths.outputTarget
      || (outputTarget === undefined && typeof sourceRoot === 'string' && typeof deliveryRoot === 'string'
        && relative(resolve(paths.sdk), resolve(sourceRoot, deliveryRoot)).split(/[\\/]/u)[0] !== '..'
        && !isAbsolute(relative(resolve(paths.sdk), resolve(sourceRoot, deliveryRoot))));
    if (candidateId === paths.candidateId && targetMatches
        && typeof sourceRoot === 'string' && isAbsolute(sourceRoot) && relative(paths.sourceRoot, resolve(sourceRoot)) === ''
        && typeof outputRoot === 'string' && relative(paths.outputBaseRoot, resolve(sourceRoot, outputRoot)) === ''
        && (name !== 'candidate-manifest.json' || value.status === 'final-green')) {
      throw new Error('冻结候选禁止写入');
    }
  }
  const statePath = resolveStatePath(environment, paths.sourceRoot, layout);
  if (statePath) {
    const state = readState(statePath);
    if (state.outputTarget !== paths.outputTarget || state.sourceCommit !== gitCommitAt(paths.sourceRoot)) {
      throw new Error('候选的 DAG 目标或 Source 身份不一致');
    }
    if (isOrdinaryV2ReleaseVersion(paths.version) && worktreeStatusPaths(paths.sourceRoot).length > 0) {
      throw new Error('普通候选 Source 存在未提交改动，禁止写入');
    }
  }
  if (!statePath && hasCandidateSdkManifest(paths.sdk)) throw new Error('已物化候选缺少当前 DAG 写入绑定，禁止覆盖');
}

export function assertCandidateReportWritable(layout, { environment = process.env, sourceRoot, outputRoot, writePaths,
  allowUnclaimed = false } = {}) {
  const paths = layout?.paths ?? layout;
  const source = resolve(sourceRoot ?? paths?.sourceRoot);
  const output = resolve(outputRoot ?? paths?.outputBaseRoot);
  let ownerStatePath = null;
  if (paths?.mode === 'release') {
    assertCandidateWritable(layout, { environment });
    ownerStatePath = resolveStatePath(environment, paths.sourceRoot, layout);
    if (!ownerStatePath && !(allowUnclaimed && isOrdinaryV2ReleaseVersion(paths.version))) {
      throw new Error('候选报告写入必须绑定专属 output-root 与当前 DAG');
    }
    if (ownerStatePath) {
      const state = readState(ownerStatePath);
      if (state.outputTarget !== paths.outputTarget || state.sourceCommit !== gitCommitAt(paths.sourceRoot)) {
        throw new Error('候选报告目标或 Source 身份不一致');
      }
    }
  }
  assertCandidateEvidencePaths(source, writePaths ?? [resolve(output, 'reports')], ownerStatePath, layout);
}

function assertCandidateEvidencePaths(source, writePaths, ownerStatePath, layout) {
  for (const target of writePaths) {
    const path = resolve(target);
    assertOfslMutableEvidencePath({ sourceRoot: source, path, layout });
    assertEvidenceWritePath(path);
    for (let current = path; ; current = dirname(current)) {
      if (basename(current).toLowerCase() === 'reports') {
        const base = dirname(current);
        const owner = candidateStatePath({ outputBaseRoot: base });
        const markers = [owner, ...['candidate-manifest.json', 'final-receipt.json', 'final-raw-receipt.json']
          .map((name) => resolve(current, 'migrations/v2', name))];
        const occupied = markers.some((marker) => {
          assertStateFilePath(marker);
          return candidateMarkerExists(marker);
        });
        if (occupied && (!ownerStatePath || relative(ownerStatePath, owner) !== '')) {
          throw new Error('候选报告根已由其他身份占用，禁止写入');
        }
      }
      if (dirname(current) === current) break;
    }
  }
}

function assertEvidenceWritePath(path) {
  for (let current = path; ; current = dirname(current)) {
    let info;
    try { info = lstatSync(current); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (info?.isSymbolicLink() || (info && !(info.isFile() || info.isDirectory()))
        || (info && current !== path && !info.isDirectory())) {
      throw new Error(`证据写入路径不得经过链接或非普通目录：${current}`);
    }
    if (dirname(current) === current) break;
  }
}

function hasCandidateSdkManifest(sdkRoot) {
  const readDirectory = (path) => {
    try {
      const info = lstatSync(path);
      if (info.isSymbolicLink() || !info.isDirectory()) throw new Error(`候选 SDK 路径不是普通目录：${path}`);
      return readdirSync(path, { withFileTypes: true });
    } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  };
  if (candidateMarkerExists(resolve(sdkRoot, 'manifest.json'))) return true;
  const modules = resolve(sdkRoot, 'modules');
  for (const entry of readDirectory(modules)) {
    if (entry.isSymbolicLink()) throw new Error('候选 SDK profile 不得是链接');
    if (entry.isDirectory() && candidateMarkerExists(resolve(modules, entry.name, 'manifest.json'))) return true;
  }
  return false;
}

function candidateMarkerExists(path) {
  try {
    const info = lstatSync(path);
    if (info.isSymbolicLink() || !info.isFile()) throw new Error(`候选标志不是普通文件：${path}`);
    return true;
  } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

function assertStateFilePath(path) {
  for (let current = path; ; current = dirname(current)) {
    let entry;
    try { entry = lstatSync(current); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (entry?.isSymbolicLink() || (entry && !(current === path ? entry.isFile() : entry.isDirectory()))) {
      throw new Error(`candidate dirty-state 路径不是受管普通文件/目录：${current}`);
    }
    if (dirname(current) === current) break;
  }
}

function readState(path) {
  const value = JSON.parse(readFileSync(path, 'utf8'));
  if (!/^[0-9a-f]{40}$/u.test(value.sourceCommit ?? '') || !Array.isArray(value.paths)
      || value.paths.some((path) => typeof path !== 'string' || path.length === 0)) {
    throw new Error('candidate dirty-state 文件无效');
  }
  if (!Array.isArray(value.passedStages)
      || value.passedStages.some((stage) => typeof stage !== 'string' || stage.length === 0)) {
    throw new Error('candidate dirty-state passedStages 无效');
  }
  return value;
}

function writeState(path, value, { exclusive = false } = {}) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', flag: exclusive ? 'wx' : 'w' });
}

function gitCommitAt(rootDir) {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], {
    cwd: rootDir, env: releaseGitEnvironment(), encoding: 'utf8', shell: false,
  });
  return String(result.stdout ?? '').trim();
}
