import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';

import { repoRoot as defaultRepoRoot } from '../../../scripts/release/lib/release-utils.mjs';
import { EXTERNAL_MANAGED_TOOL_SOURCE } from '../../../scripts/sdk/build-sdk.mjs';
import { readRepositoryVersion } from '../../../scripts/lib/ofsl-contract-utils.mjs';
import { compareLaneSnapshots } from './reproducible-build-snapshot.mjs';
export { compareLaneSnapshots, compareReleaseUnitSets } from './reproducible-build-snapshot.mjs';

export const REQUIRED_SNAPSHOT_SCOPE = Object.freeze([
  'ir',
  'idl',
  'headers',
  'glue',
  'sdk',
  'exports',
  'artifacts',
]);
export const TYPESCRIPT_SOURCE = 'CHECKOUT_LOCAL_REQUIRED';
export { EXTERNAL_MANAGED_TOOL_SOURCE };
export const EXTERNAL_MANAGED_EMSDK_VERSION = '6.0.1';
const GLOBAL_TOOL_SOURCE = 'GLOBAL';
const SOURCE_TEMP_TOOL_SOURCE = 'SOURCE_TEMP';

export const DEFAULT_RELEASE_VERSION = readRepositoryVersion();
const DEFAULT_RELEASE_MODULE = 'ofstd';
const RUN_ID_PATTERN = /^run-[0-9a-f]{12}-[0-9]{13}$/;
const FORBIDDEN_PROFILE_ENTRY = 'scripts/build/release.mjs';
const MATERIALIZE_ENTRY = 'scripts/sdk/materialize-delivery.mjs';
const DANGEROUS_PROFILE_FLAG_PATTERNS = Object.freeze([
  /^--include-frozen(?:=|$)/i,
  /^--frozen(?:=|$)/i,
  /^--(?:quick|fast)(?:=|$)/i,
  /^--skip(?:=|[-_]|$)/i,
  /^--no-(?:build|clean|prebuild|test|tests|install|audit|frozen)(?:=|$)/i,
]);

export function requiredReproducibleBuildCommands({
  version = DEFAULT_RELEASE_VERSION,
  moduleName = DEFAULT_RELEASE_MODULE,
  outputRoot,
  candidateId,
} = {}) {
  const layout = ['--output-root', outputRoot, '--mode', 'release', '--candidate-id', candidateId];
  return [
    {
      id: 'build-profile',
      args: ['scripts/build/build-active-profiles.mjs', '--profile', moduleName, '--release-version', version, '--validation-snapshot', ...layout],
    },
    {
      id: 'pack-codegen-kit',
      args: ['scripts/tooling/pack-codegen-kit.mjs', '--output-root', outputRoot],
    },
    {
      id: 'independent-install',
      args: ['tests/build/check-independent-install.mjs', '--version', version, '--module', moduleName, ...layout],
    },
  ];
}

export function normalizeSnapshotPath(value) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error('snapshot 路径必须是非空字符串');
  }
  const slashPath = value.replaceAll('\\', '/');
  const withoutPrefix = slashPath.startsWith('./') ? slashPath.slice(2) : slashPath;
  if (withoutPrefix.length === 0 || withoutPrefix.startsWith('/') || /^[A-Za-z]:\//.test(withoutPrefix)) {
    throw new Error(`snapshot 路径必须是相对路径：${value}`);
  }
  const segments = withoutPrefix.split('/');
  if (segments.some((segment) => segment.length === 0 || segment === '.' || segment === '..')) {
    throw new Error(`snapshot 路径包含非法 segment：${value}`);
  }
  return withoutPrefix;
}

export function createRunId({ commit, timestamp = Date.now() } = {}) {
  if (!/^[0-9a-f]{40}$/.test(String(commit ?? ''))) {
    throw new Error('run id 必须绑定完整 40 位 commit');
  }
  if (!Number.isSafeInteger(timestamp) || !/^\d{13}$/.test(String(timestamp))) {
    throw new Error('run id timestamp 必须是 13 位整数时间');
  }
  return `run-${String(commit).slice(0, 12).toLowerCase()}-${timestamp}`;
}

function sameAbsolutePath(left, right) {
  const normalize = (value) => resolve(value).replaceAll('\\', '/').replace(/\/$/, '');
  const first = normalize(left);
  const second = normalize(right);
  return process.platform === 'win32' ? first.toLowerCase() === second.toLowerCase() : first === second;
}

function isPathInside(parent, candidate) {
  const child = relative(parent, candidate);
  return child !== ''
    && child !== '..'
    && !child.startsWith(`..${sep}`)
    && !isAbsolute(child);
}

function sameTypeScriptPath(left, right) {
  return sameAbsolutePath(left, right);
}

const EMSCRIPTEN_STALE_ENV_KEYS = Object.freeze([
  'EMSDK_NODE',
  'EMSDK_PYTHON',
  'EMSDK_UPSTREAM',
  'EM_CONFIG',
  'EM_CACHE',
  'EMSDK_OLD_NODE',
]);

export function validateEmscriptenToolchain({
  emscriptenToolchain = null,
  lanes = [],
  requireManagedEmscripten = false,
  expectedEmsdkRoot = null,
  expectedEmsdkVersion = null,
} = {}) {
  const reasons = [];
  if (!emscriptenToolchain) {
    if (requireManagedEmscripten) reasons.push('formal lane 缺少显式 managed EMSDK env');
    return { status: reasons.length === 0 ? 'GO' : 'NO-GO', reasons };
  }
  const source = emscriptenToolchain.source;
  const legacySource = source === EXTERNAL_MANAGED_TOOL_SOURCE;
  if (![GLOBAL_TOOL_SOURCE, SOURCE_TEMP_TOOL_SOURCE, EXTERNAL_MANAGED_TOOL_SOURCE].includes(source)) {
    reasons.push('formal lane EMSDK source 无效');
  }
  const root = emscriptenToolchain.root;
  const emscriptenRoot = emscriptenToolchain.emscriptenRoot;
  if (typeof root !== 'string' || !isAbsolute(root)) {
    reasons.push('managed EMSDK root 必须是 absolute path');
  }
  if (typeof emscriptenRoot !== 'string' || !isAbsolute(emscriptenRoot)) {
    reasons.push('managed Emscripten root 必须是 absolute path');
  } else if (typeof root === 'string' && isAbsolute(root)
      && !sameAbsolutePath(emscriptenRoot, resolve(root, 'upstream', 'emscripten'))) {
    reasons.push('managed Emscripten root 必须来自 EMSDK/upstream/emscripten');
  }
  if (expectedEmsdkRoot && !sameAbsolutePath(root, expectedEmsdkRoot)) {
    reasons.push('managed EMSDK root 与 formal lane 不一致');
  }
  const version = emscriptenToolchain.version;
    if (typeof version !== 'string' || version.trim() === '') {
    reasons.push('managed EMSDK version 缺失');
  } else {
    if (expectedEmsdkVersion && version !== expectedEmsdkVersion) {
      reasons.push(`managed EMSDK version mismatch：${version}`);
    }
      if (source !== GLOBAL_TOOL_SOURCE && typeof root === 'string' && isAbsolute(root)
          && basename(root).toLowerCase() !== `emsdk-${version}`.toLowerCase()) {
      reasons.push(`managed EMSDK root basename 必须为 emsdk-${version}`);
    }
  }
  const sourceRepoRoot = emscriptenToolchain.sourceRepoRoot;
  const managedToolsRoot = emscriptenToolchain.managedToolsRoot;
  if (!legacySource) {
    if (typeof sourceRepoRoot !== 'string' || !isAbsolute(sourceRepoRoot)) reasons.push('EMSDK Source owner 必须是 absolute path');
    if (typeof managedToolsRoot !== 'string' || !isAbsolute(managedToolsRoot)) reasons.push('EMSDK owner temp/tools 必须是 absolute path');
    if (typeof sourceRepoRoot === 'string' && isAbsolute(sourceRepoRoot)
        && typeof managedToolsRoot === 'string' && isAbsolute(managedToolsRoot)
        && !sameAbsolutePath(managedToolsRoot, resolve(sourceRepoRoot, 'temp', 'tools'))) {
      reasons.push('EMSDK owner temp/tools 与 Source owner 不一致');
    }
    if (source === SOURCE_TEMP_TOOL_SOURCE && typeof managedToolsRoot === 'string' && isAbsolute(managedToolsRoot)
        && typeof version === 'string' && typeof root === 'string' && isAbsolute(root)
        && !sameAbsolutePath(root, resolve(managedToolsRoot, `emsdk-${version}`))) {
      reasons.push('SOURCE_TEMP EMSDK root 必须来自 Source owner temp/tools');
    }
    if (source === GLOBAL_TOOL_SOURCE && typeof managedToolsRoot === 'string' && isAbsolute(managedToolsRoot)
        && typeof root === 'string' && isAbsolute(root) && isPathInside(managedToolsRoot, root)) {
      reasons.push('GLOBAL EMSDK root 不得来自 Source owner temp/tools');
    }
    if (!/^[0-9a-f]{64}$/.test(String(emscriptenToolchain.driverSha256 ?? ''))) {
      reasons.push('EMSDK driver SHA-256 无效');
    }
    if (emscriptenToolchain.hasLink === true || emscriptenToolchain.hasReparsePoint === true) {
      reasons.push('EMSDK toolchain 不得包含 link/reparse');
    }
  }
  const emcc = emscriptenToolchain.emcc;
  const emxx = emscriptenToolchain.emxx;
  const emcmakeToolchain = emscriptenToolchain.emcmakeToolchain;
  for (const [label, value] of [['EMCC', emcc], ['EMXX', emxx], ['emcmake toolchain', emcmakeToolchain]]) {
    if (typeof value !== 'string' || !isAbsolute(value)) {
      reasons.push(`managed ${label} 必须是 absolute path`);
    } else if (typeof emscriptenRoot === 'string' && isAbsolute(emscriptenRoot) && !isPathInside(emscriptenRoot, value)) {
      reasons.push(`managed ${label} 必须位于同一 Emscripten root`);
    }
  }
  if (typeof emscriptenRoot === 'string' && isAbsolute(emscriptenRoot) && typeof emcmakeToolchain === 'string' && isAbsolute(emcmakeToolchain)
      && !sameAbsolutePath(emcmakeToolchain, resolve(emscriptenRoot, 'cmake', 'Modules', 'Platform', 'Emscripten.cmake'))) {
    reasons.push('managed emcmake toolchain 路径不匹配');
  }
  const env = emscriptenToolchain.env;
  if (!env || typeof env !== 'object') {
    reasons.push('managed EMSDK env 缺失');
  } else {
    for (const [key, expected] of [['EMSDK', root], ['EMCC', emcc], ['EMXX', emxx]]) {
      if (typeof env[key] !== 'string' || !sameAbsolutePath(env[key], expected)) {
        reasons.push(`managed EMSDK env ${key} 未绑定受管路径`);
      }
    }
    for (const key of EMSCRIPTEN_STALE_ENV_KEYS) {
      if (typeof env[key] === 'string' && env[key].trim() !== '') {
        reasons.push(`managed EMSDK env 不得保留 stale ${key}`);
      }
    }
  }
  for (const lane of Array.isArray(lanes) ? lanes : []) {
    if (!legacySource && lane?.emsdkSource !== source) reasons.push(`${lane?.id ?? 'unknown'} EMSDK source 不一致`);
    if (typeof lane?.emsdkRoot !== 'string' || typeof root !== 'string' || !sameAbsolutePath(lane.emsdkRoot, root)) reasons.push(`${lane?.id ?? 'unknown'} EMSDK root 不一致`);
    if (lane?.emsdkVersion !== version) reasons.push(`${lane?.id ?? 'unknown'} EMSDK version 不一致`);
    if (typeof lane?.emcc !== 'string' || typeof emcc !== 'string' || !sameAbsolutePath(lane.emcc, emcc)) reasons.push(`${lane?.id ?? 'unknown'} EMCC 不一致`);
    if (typeof lane?.emxx !== 'string' || typeof emxx !== 'string' || !sameAbsolutePath(lane.emxx, emxx)) reasons.push(`${lane?.id ?? 'unknown'} EMXX 不一致`);
    if (typeof lane?.emcmakeToolchain !== 'string' || typeof emcmakeToolchain !== 'string' || !sameAbsolutePath(lane.emcmakeToolchain, emcmakeToolchain)) reasons.push(`${lane?.id ?? 'unknown'} emcmake toolchain 不一致`);
    if (!legacySource && lane?.emsdkDriverSha256 !== emscriptenToolchain.driverSha256) reasons.push(`${lane?.id ?? 'unknown'} EMSDK driver 摘要不一致`);
  }
  return {
    status: reasons.length === 0 ? 'GO' : 'NO-GO',
    reasons,
    source,
    version,
    driverSha256: emscriptenToolchain.driverSha256,
    root,
    emscriptenRoot,
    emcc,
    emxx,
    emcmakeToolchain,
  };
}

export function validateTypeScriptToolchain({
  typescriptToolchain = null,
  lanes = [],
  requireManagedTypeScript = false,
  expectedTypeScriptRoot = null,
  expectedTypeScriptVersion = null,
  expectedTypeScriptTreeSha256 = null,
} = {}) {
  const reasons = [];
  if (!typescriptToolchain) {
    if (requireManagedTypeScript) reasons.push('formal lane 缺少显式 managed external TypeScript env');
    return { status: reasons.length === 0 ? 'GO' : 'NO-GO', reasons };
  }
  const source = typescriptToolchain.source;
  const legacySource = source === EXTERNAL_MANAGED_TOOL_SOURCE;
  if (![GLOBAL_TOOL_SOURCE, SOURCE_TEMP_TOOL_SOURCE, EXTERNAL_MANAGED_TOOL_SOURCE].includes(source)) {
    reasons.push('formal lane TypeScript source 无效');
  }
  if (typeof typescriptToolchain.root !== 'string' || !isAbsolute(typescriptToolchain.root)) {
    reasons.push('managed external TypeScript root 必须是 absolute path');
  }
  if (typeof typescriptToolchain.compilerPath !== 'string' || !isAbsolute(typescriptToolchain.compilerPath)) {
    reasons.push('managed external TypeScript compiler 必须是 absolute path');
  } else if (typeof typescriptToolchain.root === 'string'
      && isAbsolute(typescriptToolchain.root)
      && !isPathInside(typescriptToolchain.root, typescriptToolchain.compilerPath)) {
    reasons.push('managed external TypeScript compiler 越出 root');
  }
  if (expectedTypeScriptRoot && !sameTypeScriptPath(typescriptToolchain.root, expectedTypeScriptRoot)) {
    reasons.push('managed external TypeScript root 与 formal lane 不一致');
  }
  if (typeof typescriptToolchain.version !== 'string' || typescriptToolchain.version.trim() === '') {
    reasons.push('managed external TypeScript version 缺失');
  } else if (expectedTypeScriptVersion && typescriptToolchain.version !== expectedTypeScriptVersion) {
    reasons.push(`managed external TypeScript version mismatch：${typescriptToolchain.version}`);
  }
  if (!/^[0-9a-f]{64}$/.test(String(typescriptToolchain.treeSha256 ?? ''))) {
    reasons.push('managed external TypeScript tree SHA-256 无效');
  } else if (expectedTypeScriptTreeSha256 && typescriptToolchain.treeSha256 !== expectedTypeScriptTreeSha256) {
    reasons.push('managed external TypeScript tree SHA-256 mismatch');
  }
  if (typescriptToolchain.hasLink === true || typescriptToolchain.hasReparsePoint === true) {
    reasons.push('managed external TypeScript root tree 不得包含 link/reparse');
  }
  const sourceRepoRoot = typescriptToolchain.sourceRepoRoot;
  const managedToolsRoot = typescriptToolchain.managedToolsRoot;
  if (!legacySource) {
    if (typeof sourceRepoRoot !== 'string' || !isAbsolute(sourceRepoRoot)) reasons.push('TypeScript Source owner 必须是 absolute path');
    if (typeof managedToolsRoot !== 'string' || !isAbsolute(managedToolsRoot)) reasons.push('TypeScript owner temp/tools 必须是 absolute path');
    if (typeof sourceRepoRoot === 'string' && isAbsolute(sourceRepoRoot)
        && typeof managedToolsRoot === 'string' && isAbsolute(managedToolsRoot)
        && !sameAbsolutePath(managedToolsRoot, resolve(sourceRepoRoot, 'temp', 'tools'))) {
      reasons.push('TypeScript owner temp/tools 与 Source owner 不一致');
    }
    if (source === SOURCE_TEMP_TOOL_SOURCE && typeof managedToolsRoot === 'string' && isAbsolute(managedToolsRoot)
        && typeof typescriptToolchain.version === 'string' && typeof typescriptToolchain.root === 'string' && isAbsolute(typescriptToolchain.root)
        && !sameAbsolutePath(typescriptToolchain.root, resolve(managedToolsRoot, `typescript-${typescriptToolchain.version}`))) {
      reasons.push('SOURCE_TEMP TypeScript root 必须来自 Source owner temp/tools');
    }
    if (source === GLOBAL_TOOL_SOURCE && typeof managedToolsRoot === 'string' && isAbsolute(managedToolsRoot)
        && typeof typescriptToolchain.root === 'string' && isAbsolute(typescriptToolchain.root)
        && isPathInside(managedToolsRoot, typescriptToolchain.root)) {
      reasons.push('GLOBAL TypeScript root 不得来自 Source owner temp/tools');
    }
    if (typeof typescriptToolchain.packageBinTsc !== 'string' || typeof typescriptToolchain.compilerPath !== 'string'
        || !sameTypeScriptPath(typescriptToolchain.packageBinTsc, typescriptToolchain.compilerPath)) {
      reasons.push('TypeScript package bin 与所选 CLI 不一致');
    }
  }
  const laneHashes = [];
  for (const lane of Array.isArray(lanes) ? lanes : []) {
    if (lane?.typescriptSource !== source) reasons.push(`${lane?.id ?? 'unknown'} TypeScript source 不一致`);
    if (typeof lane?.typescriptRoot !== 'string' || !sameTypeScriptPath(lane.typescriptRoot, typescriptToolchain.root)) {
      reasons.push(`${lane?.id ?? 'unknown'} TypeScript root 不一致`);
    }
    if (lane?.typescriptCompilerPath && !sameTypeScriptPath(lane.typescriptCompilerPath, typescriptToolchain.compilerPath)) {
      reasons.push(`${lane?.id ?? 'unknown'} TypeScript compiler 不一致`);
    }
    if (lane?.typescriptVersion !== typescriptToolchain.version) {
      reasons.push(`${lane?.id ?? 'unknown'} TypeScript version 不一致`);
    }
    if (typeof lane?.typescriptTreeSha256 !== 'string') {
      reasons.push(`${lane?.id ?? 'unknown'} 缺少 TypeScript tree SHA-256`);
    } else {
      laneHashes.push(lane.typescriptTreeSha256);
      if (lane.typescriptTreeSha256 !== typescriptToolchain.treeSha256) {
        reasons.push(`${lane?.id ?? 'unknown'} TypeScript tree SHA-256 与受管工具不一致`);
      }
    }
  }
  if (laneHashes.length > 1 && new Set(laneHashes).size !== 1) {
    reasons.push('两个 lane 的 TypeScript tree SHA-256 不一致');
  }
  return {
    status: reasons.length === 0 ? 'GO' : 'NO-GO',
    reasons,
    source: typescriptToolchain.source,
    root: typescriptToolchain.root,
    version: typescriptToolchain.version,
    treeSha256: typescriptToolchain.treeSha256,
  };
}

function validateTypeScriptParserIdentities(identities, expected, lanes, required) {
  const reasons = [];
  if (!required && !identities && !expected) return { status: 'GO', reasons, identities: [] };
  if (!Array.isArray(identities) || identities.length !== 2) {
    reasons.push('必须分别提供 DSL 与 codegen-kit 的 TypeScript parser identity');
    return { status: reasons.length ? 'NO-GO' : 'GO', reasons, identities: [] };
  }
  if (!Array.isArray(expected) || expected.length !== 2) {
    reasons.push('必须提供共享 helper 读回的 TypeScript parser identity 基准');
    return { status: 'NO-GO', reasons, identities };
  }
  if (JSON.stringify(identities) !== JSON.stringify(expected)) reasons.push('TypeScript parser identity 与独立实际基准不一致');
  const logical = (items) => Array.isArray(items)
    ? JSON.stringify(items.map((item) => ({ importer: item?.importer, version: item?.version, treeSha256: item?.treeSha256 }))) : null;
  for (const lane of Array.isArray(lanes) ? lanes : []) {
    if (logical(lane?.typescriptParsers) !== logical(expected)) reasons.push(`${lane?.id ?? 'unknown'} TypeScript parser identity 不一致`);
  }
  return { status: reasons.length ? 'NO-GO' : 'GO', reasons, identities };
}

function inspectFilesystemPath(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return { exists: false };
  let realPath = path;
  try {
    realPath = realpathSync.native(path);
  } catch {
    return { exists: false };
  }
  return {
    exists: true,
    isDirectory: stat.isDirectory(),
    isSymbolicLink: stat.isSymbolicLink(),
    isJunction: !sameAbsolutePath(realPath, path),
    realPath,
  };
}

function inspectLayoutTopology(path, label, topology) {
  const reasons = [];
  if (!topology || typeof topology !== 'object') {
    return [`无法核验 ${label} 拓扑：${path}`];
  }
  if (topology.isSymbolicLink) reasons.push(`${label} 不得是 symlink：${path}`);
  if (topology.isJunction) reasons.push(`${label} 不得是 Junction：${path}`);
  if (topology.isReparsePoint || topology.isReparse) reasons.push(`${label} 不得是 reparse point：${path}`);
  if (topology.realPath && !sameAbsolutePath(topology.realPath, path)) {
    reasons.push(`${label} 真实路径漂移：${path} -> ${topology.realPath}`);
  }
  if (topology.exists && topology.isDirectory === false) reasons.push(`${label} 必须是目录：${path}`);
  return reasons;
}

export function validateRunLayout({
  repoRoot = defaultRepoRoot,
  reproRoot,
  runRoot,
  version = DEFAULT_RELEASE_VERSION,
  laneIds = ['lane-a', 'lane-b'],
  inspectPath = inspectFilesystemPath,
} = {}) {
  const reasons = [];
  let root;
  let repro;
  let run;
  try {
    root = resolve(repoRoot);
    repro = resolve(reproRoot);
    run = resolve(runRoot);
  } catch {
    return {
      status: 'NO-GO',
      reasons: ['repo root、repro root 或 runRoot 路径无效'],
      reproRoot: null,
      runRoot: null,
      lanePaths: [],
    };
  }

  const tempRoot = resolve(root, 'temp');
  const expectedRepro = resolve(root, 'temp', 'ofstd-release', version, 'repro');
  if (!sameAbsolutePath(repro, expectedRepro)) {
    reasons.push(`repro root 必须绑定当前版本路径：${expectedRepro}`);
  }
  if (!isPathInside(tempRoot, repro)) reasons.push(`repro root 必须位于 repo/temp 内：${repro}`);
  if (sameAbsolutePath(repro, root) || sameAbsolutePath(repro, tempRoot)) {
    reasons.push(`repro root 不得使用 repo 或 temp root：${repro}`);
  }
  if (!isPathInside(repro, run) || sameAbsolutePath(run, repro)) {
    reasons.push(`runRoot 必须位于 repro root 的子目录内：${run}`);
  }
  const runName = basename(run);
  if (!RUN_ID_PATTERN.test(runName)) reasons.push(`runRoot 名称不是安全固定格式：${runName}`);
  if (!sameAbsolutePath(run, resolve(repro, runName))) {
    reasons.push(`runRoot 必须是 repro root 的直接子目录：${run}`);
  }

  let reproInfo;
  let runInfo;
  try {
    reproInfo = inspectPath(repro);
    runInfo = inspectPath(run);
  } catch (error) {
    reasons.push(`无法核验 repro/runRoot 拓扑：${error.message}`);
  }
  reasons.push(...inspectLayoutTopology(repro, 'repro root', reproInfo));
  reasons.push(...inspectLayoutTopology(run, 'runRoot', runInfo));
  if (runInfo?.exists) reasons.push(`runRoot 已存在，拒绝复用：${run}`);

  const expectedLaneIds = Array.isArray(laneIds) ? laneIds : [];
  if (expectedLaneIds.length !== 2 || expectedLaneIds.some((id) => !/^[a-z0-9-]+$/.test(String(id)))) {
    reasons.push('run lane id 必须是两个安全名称');
  }
  const lanePaths = expectedLaneIds.map((laneId) => resolve(run, String(laneId)));
  for (const [index, lanePath] of lanePaths.entries()) {
    const laneId = expectedLaneIds[index];
    if (!isPathInside(run, lanePath)) reasons.push(`lane 必须位于 runRoot 内：${lanePath}`);
    let laneInfo;
    try {
      laneInfo = inspectPath(lanePath);
    } catch (error) {
      reasons.push(`无法核验 ${laneId} 拓扑：${error.message}`);
      continue;
    }
    reasons.push(...inspectLayoutTopology(lanePath, `${laneId}`, laneInfo));
    if (laneInfo?.exists) reasons.push(`${laneId} lane 已存在，拒绝覆盖：${lanePath}`);
  }
  return {
    status: reasons.length === 0 ? 'GO' : 'NO-GO',
    reasons,
    reproRoot: repro,
    runRoot: run,
    lanePaths,
  };
}

function validateSandbox({ repoRoot, reproRoot, runRoot, lane, inspectPath }) {
  const reasons = [];
  let sandboxPath;
  try {
    sandboxPath = resolve(lane?.sandboxPath);
  } catch {
    reasons.push(`${lane?.id ?? 'unknown'} sandbox 路径无效`);
    return { reasons, sandboxPath: null };
  }

  const tempRoot = resolve(repoRoot, 'temp');
  if (!isPathInside(tempRoot, reproRoot)) {
    reasons.push(`repro root 必须位于 repo/temp 内：${reproRoot}`);
  }
  if (!isPathInside(reproRoot, runRoot) || sameAbsolutePath(runRoot, reproRoot)) {
    reasons.push(`runRoot 必须位于 repro root 的子目录内：${runRoot}`);
  }
  if (sameAbsolutePath(sandboxPath, repoRoot)) {
    reasons.push(`sandbox 不得使用 repo root：${sandboxPath}`);
  }
  if (sameAbsolutePath(sandboxPath, runRoot)) {
    reasons.push(`sandbox 不得使用 runRoot：${sandboxPath}`);
  }
  if (!isPathInside(runRoot, sandboxPath)) {
    reasons.push(`sandbox 越出 runRoot：${sandboxPath}`);
  }

  let topology;
  try {
    topology = inspectPath(sandboxPath);
  } catch (error) {
    reasons.push(`无法核验 sandbox 拓扑：${sandboxPath}：${error.message}`);
    return { reasons, sandboxPath };
  }
  if (!topology?.exists) reasons.push(`sandbox 必须已存在：${sandboxPath}`);
  if (topology?.isDirectory === false) reasons.push(`sandbox 必须是目录：${sandboxPath}`);
  if (topology?.isSymbolicLink) reasons.push(`sandbox 不得是 symlink：${sandboxPath}`);
  if (topology?.isJunction) reasons.push(`sandbox 不得是 Junction：${sandboxPath}`);
  if (topology?.realPath && !sameAbsolutePath(topology.realPath, sandboxPath)) {
    reasons.push(`sandbox 真实路径漂移：${sandboxPath} -> ${topology.realPath}`);
  }
  return { reasons, sandboxPath };
}

function validatePreexistingPaths(lane) {
  const reasons = [];
  if (lane?.preexistingDist === true || lane?.distExists === true) {
    reasons.push(`${lane?.id ?? 'unknown'} 禁止使用预存 dist`);
  }
  if (!Array.isArray(lane?.preexistingPaths)) {
    reasons.push(`${lane?.id ?? 'unknown'} preexistingPaths 必须是数组`);
    return reasons;
  }
  for (const path of lane.preexistingPaths) {
    let normalized;
    try {
      normalized = normalizeSnapshotPath(path);
    } catch {
      reasons.push(`${lane.id} preexisting path 无效：${path}`);
      continue;
    }
    if (normalized === 'dist' || normalized.startsWith('dist/')) {
      reasons.push(`${lane.id} 禁止使用预存 dist：${normalized}`);
    }
  }
  return reasons;
}

function normalizedEntry(value) {
  return String(value ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

function commandContainsEntry(command, entry) {
  return Array.isArray(command?.args)
    && command.args.some((arg) => normalizedEntry(arg) === entry);
}

function commandEntry(command) {
  return Array.isArray(command?.args)
    ? normalizedEntry(command.args.find((arg) => normalizedEntry(arg).endsWith('.mjs')))
    : '';
}

function isDangerousProfileFlag(value) {
  return DANGEROUS_PROFILE_FLAG_PATTERNS.some((pattern) => pattern.test(String(value ?? '')));
}

function isAllowedMaterializeSkipBuild(value, entry) {
  return entry === MATERIALIZE_ENTRY && String(value) === '--skip-build';
}

function isNodeExecutable(value) {
  if (typeof value !== 'string' || value.length === 0) return false;
  const normalized = value.replaceAll('\\', '/');
  const basename = normalized.slice(normalized.lastIndexOf('/') + 1).toLowerCase();
  return value === process.execPath
    || (!normalized.includes('/') && (basename === 'node' || basename === 'node.exe'));
}

function normalizeCommandArgument(value) {
  const normalized = normalizedEntry(value);
  for (const option of ['--module', '--release-version', '--version']) {
    if (normalized.startsWith(`${option}=`)) {
      return [option, normalized.slice(option.length + 1)];
    }
  }
  return [normalized];
}

function normalizeCommandArguments(args) {
  return args.flatMap((arg) => normalizeCommandArgument(arg));
}

function commandArgumentsMatch(actual, expected) {
  return JSON.stringify(normalizeCommandArguments(actual))
    === JSON.stringify(normalizeCommandArguments(expected));
}

function validateCommandProfile(lane, { version, moduleName, candidateId }) {
  const reasons = [];
  if (!Array.isArray(lane.commands) || lane.commands.length === 0) {
    reasons.push(`${lane.id ?? 'unknown'} commands 必须是非空数组`);
    return reasons;
  }

  for (const command of lane.commands) {
    if (!command || typeof command !== 'object') {
      reasons.push(`${lane.id ?? 'unknown'} command 必须是对象`);
      continue;
    }
    if (typeof command.command !== 'string' || command.command.length === 0) {
      reasons.push(`${lane.id ?? 'unknown'} command.command 必须是非空字符串`);
    } else if (!isNodeExecutable(command.command)) {
      reasons.push(`${lane.id ?? 'unknown'} command executable 必须是 process.execPath/node`);
    }
    if (!Array.isArray(command.args)) {
      reasons.push(`${lane.id ?? 'unknown'} command.args 必须是数组`);
      continue;
    }
    if (command.args.some((arg) => normalizedEntry(arg) === FORBIDDEN_PROFILE_ENTRY)) {
      reasons.push(`${lane.id ?? 'unknown'} 禁止使用假 profile：${FORBIDDEN_PROFILE_ENTRY}`);
    }
    const entry = command.args.find((arg) => normalizedEntry(arg).endsWith('.mjs'));
    for (const arg of command.args) {
      if (isDangerousProfileFlag(arg) && !isAllowedMaterializeSkipBuild(arg, normalizedEntry(entry))) {
        reasons.push(`${lane.id ?? 'unknown'} ${normalizedEntry(entry) || 'command'} 禁止危险 quick/skip/frozen 参数：${arg}`);
      }
    }
    const hasSkipBuild = command.args.some((arg) => /^--skip-build(?:=|$)/.test(String(arg)));
    if (hasSkipBuild && normalizedEntry(entry) !== MATERIALIZE_ENTRY) {
      reasons.push(`${lane.id ?? 'unknown'} 只有 materialize-delivery.mjs 可以使用 --skip-build`);
    }
  }

  const requiredCommands = requiredReproducibleBuildCommands({ version, moduleName, outputRoot: lane.outputRoot, candidateId });
  if (lane.commands.length !== requiredCommands.length) {
    reasons.push(`${lane.id ?? 'unknown'} command profile 必须恰好包含三个 acceptance harness entrypoint`);
  }
  for (const [commandIndex, required] of requiredCommands.entries()) {
    const command = lane.commands[commandIndex];
    if (!command || !commandContainsEntry(command, required.args[0])) {
      reasons.push(`${lane.id ?? 'unknown'} command 顺序必须为 profile -> tooling pack -> independent-install，缺少或错位：${required.id}`);
      continue;
    }
    if (commandEntry(command) !== required.args[0]) {
      reasons.push(`${lane.id ?? 'unknown'} command 顺序错误：期望 ${required.args[0]}`);
      continue;
    }
    if (!commandArgumentsMatch(command.args, required.args)) {
      reasons.push(`${lane.id ?? 'unknown'} ${required.id} 参数必须严格匹配 version/module 与 acceptance profile`);
    }
  }
  return reasons;
}

function validateBuildArgs(lane) {
  if (!Array.isArray(lane?.buildArgs) || !Array.isArray(lane?.commands)) return [];
  if (lane.commands.some((command) => !command || typeof command.command !== 'string' || !Array.isArray(command.args))) {
    return [];
  }
  const expected = lane.commands.flatMap((command) => [command.command, ...command.args]);
  if (JSON.stringify(normalizeCommandArguments(lane.buildArgs)) !== JSON.stringify(normalizeCommandArguments(expected))) {
    return [`${lane.id ?? 'unknown'} buildArgs 必须与严格 command profile 完全一致`];
  }
  return [];
}

function validateLane(lane, options) {
  const reasons = [];
  if (!lane || typeof lane !== 'object') return { reasons: ['lane 必须是对象'], sandboxPath: null };
  if (typeof lane.id !== 'string' || lane.id.length === 0) reasons.push('lane id 必须是非空字符串');
  if (!Array.isArray(lane.buildArgs)) {
    reasons.push(`${lane.id ?? 'unknown'} buildArgs 必须是数组`);
  } else {
    if (lane.buildArgs.some((arg) => normalizedEntry(arg) === FORBIDDEN_PROFILE_ENTRY)) {
      reasons.push(`${lane.id ?? 'unknown'} buildArgs 禁止使用假 profile：${FORBIDDEN_PROFILE_ENTRY}`);
    }
    const hasSkipBuild = lane.buildArgs.some((arg) => /^--skip-build(?:=|$)/.test(String(arg)));
    const hasMaterializeEntry = lane.buildArgs.some(
      (arg) => normalizedEntry(arg) === MATERIALIZE_ENTRY,
    );
    const skipBuildCount = lane.buildArgs.filter((arg) => String(arg) === '--skip-build').length;
    if (hasSkipBuild && !hasMaterializeEntry) {
      reasons.push(`${lane.id ?? 'unknown'} buildArgs 的 --skip-build 必须绑定 materialize-delivery.mjs`);
    }
    for (const arg of lane.buildArgs) {
      if (isDangerousProfileFlag(arg) && !(skipBuildCount === 1 && isAllowedMaterializeSkipBuild(arg, MATERIALIZE_ENTRY))) {
        reasons.push(`${lane.id ?? 'unknown'} buildArgs 禁止危险 quick/skip/frozen 参数：${arg}`);
      }
    }
  }
  if (lane.allowNetwork === true || lane.networkFallback === true) {
    reasons.push(`${lane.id ?? 'unknown'} 禁止 network fallback`);
  }
  try {
    const expectedOutput = resolve(lane.sandboxPath, 'temp', 'repro-output');
    if (!sameAbsolutePath(lane.outputRoot, expectedOutput)) reasons.push(`${lane.id} outputRoot 必须是 lane 独占的 temp/repro-output`);
    const binding = lane.layoutBinding;
    if (!binding || !sameAbsolutePath(binding.sourceRoot, lane.sandboxPath)
      || !sameAbsolutePath(binding.outputBaseRoot, expectedOutput) || binding.mode !== 'release'
      || binding.candidateId !== options.candidateId) reasons.push(`${lane.id} layout 绑定不一致`);
  } catch { reasons.push(`${lane.id ?? 'unknown'} outputRoot/layout 无效`); }
  reasons.push(...validateCommandProfile(lane, options));
  reasons.push(...validateBuildArgs(lane));
  if (lane.allowWorkspaceFallback === true || lane.workspaceFallback === true) {
    reasons.push(`${lane.id ?? 'unknown'} 禁止 workspace fallback`);
  }
  reasons.push(...validatePreexistingPaths(lane));
  const sandbox = validateSandbox({ ...options, lane });
  reasons.push(...sandbox.reasons);
  return { reasons, sandboxPath: sandbox.sandboxPath };
}

export function validateReproducibleBuild(request = {}) {
  const {
    repoRoot = defaultRepoRoot,
    reproRoot, runRoot, lanes,
    requiredSnapshotScope = REQUIRED_SNAPSHOT_SCOPE,
    releaseUnits,
    inspectPath = inspectFilesystemPath,
    moduleName = DEFAULT_RELEASE_MODULE, candidateId,
    requireManagedTypeScript, requireManagedEmscripten,
    typescriptToolchain, emscriptenToolchain,
    typescriptParsers, expectedTypeScriptParsers, requireTypeScriptParsers,
    expectedTypeScriptRoot, expectedTypeScriptVersion, expectedTypeScriptTreeSha256,
    expectedEmsdkRoot, expectedEmsdkVersion,
  } = request;
  const version = Object.hasOwn(request, 'version') ? request.version : DEFAULT_RELEASE_VERSION;
  const buildVersion = typeof version === 'string' && version.trim() !== '' ? version : '';
  const reasons = buildVersion === '' ? ['version 必须是非空字符串'] : [];
  if (typeof candidateId !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/u.test(candidateId)) reasons.push('candidateId 必须是安全名称');
  const parserResult = validateTypeScriptParserIdentities(typescriptParsers, expectedTypeScriptParsers, lanes, requireTypeScriptParsers);
  reasons.push(...parserResult.reasons);
  const laneIds = Array.isArray(lanes) ? lanes.map((lane) => lane?.id) : [];
  if (!Array.isArray(lanes) || lanes.length !== 2) {
    reasons.push('reproducible build 必须提供恰好两个 lane');
  }
  if (!Array.isArray(requiredSnapshotScope) || requiredSnapshotScope.length === 0) {
    reasons.push('required snapshot scope 不能为空');
  }
  let root, repro, run;
  try {
    root = resolve(repoRoot);
    repro = reproRoot === undefined ? resolve(root, 'temp', 'ofstd-release', buildVersion, 'repro') : resolve(reproRoot);
    run = runRoot === undefined ? resolve(repro, 'run-model-aaaaaaaaaaaa-1700000000000') : resolve(runRoot);
  } catch {
    reasons.push('repo root 或 sandbox root 路径无效');
    return {
      status: 'NO-GO',
      reasons,
      laneIds,
      snapshot: { status: 'NO-GO', paths: [] },
      typescriptParsers: parserResult,
    };
  }
  const laneResults = Array.isArray(lanes)
    ? lanes.map((lane) => validateLane(lane, {
      repoRoot: root,
      reproRoot: repro,
      runRoot: run,
      inspectPath,
      version: buildVersion,
      moduleName,
      candidateId,
    }))
    : [];
  const ids = laneIds.filter((id) => typeof id === 'string');
  if (new Set(ids).size !== ids.length) reasons.push('两个 lane id 不得重复');
  const sandboxPaths = laneResults.map((result) => result.sandboxPath).filter(Boolean);
  if (sandboxPaths.length === 2 && (
    sameAbsolutePath(sandboxPaths[0], sandboxPaths[1])
    || isPathInside(sandboxPaths[0], sandboxPaths[1])
    || isPathInside(sandboxPaths[1], sandboxPaths[0])
  )) {
    reasons.push('两个 lane 必须使用互不嵌套的独立 sandbox');
  }
  for (const result of laneResults) reasons.push(...result.reasons);

  const tsResult = validateTypeScriptToolchain({
    typescriptToolchain,
    lanes,
    requireManagedTypeScript,
    expectedTypeScriptRoot,
    expectedTypeScriptVersion,
    expectedTypeScriptTreeSha256,
  });
  reasons.push(...tsResult.reasons);

  const emsdkResult = validateEmscriptenToolchain({
    emscriptenToolchain,
    lanes,
    requireManagedEmscripten,
    expectedEmsdkRoot,
    expectedEmsdkVersion,
  });
  reasons.push(...emsdkResult.reasons);

  const snapshotResult = laneResults.length === 2 && lanes.every((lane) => lane?.snapshot)
    ? compareLaneSnapshots(lanes[0].snapshot, lanes[1].snapshot, {
      requiredSnapshotScope,
      requiredUnits: releaseUnits,
    })
    : { status: 'NO-GO', reasons: ['两个 lane 都必须提供 snapshot'], paths: [] };
  reasons.push(...snapshotResult.reasons);
  return {
    status: reasons.length === 0 ? 'GO' : 'NO-GO',
    reasons,
    laneIds,
    snapshot: {
      status: snapshotResult.status,
      paths: snapshotResult.paths,
    },
    typescript: tsResult,
    typescriptParsers: parserResult,
    emscripten: emsdkResult,
  };
}
