import { isAbsolute, resolve } from 'node:path';

import { directoryRoot, directoryRootChoices } from '@openfsn/package-config/directory-roots';
import { isPathInside, isStrictSemVer } from '@openfsn/package-config/internal';
import { resolvePackagePaths } from '@openfsn/package-config/package-paths';
import {
  ALL_NATIVE_OUTPUT_TARGETS,
  ALL_NATIVE_RELEASE_PLATFORMS,
  EXTENDED_NATIVE_OUTPUT_TARGETS,
  resolveNativeArtifactTarget,
} from '../native/native-artifact-specs.mjs';
import { loadOfslPackageConfig } from './ofsl-package-config.mjs';

export const OFSL_OUTPUT_LAYOUT_BINDING_ENV = 'OPENFSN_OFSL_OUTPUT_LAYOUT';
const OUTPUT_TARGETS = new Set([...ALL_NATIVE_OUTPUT_TARGETS, 'web', 'portable']);
const PROTECTED_TARGETS = new Set([...OUTPUT_TARGETS, 'web-wasm32']);
const OUTPUT_TARGET_ALIASES = Object.freeze({
  macos: 'macos-arm64',
  android: 'android-arm64',
  ios: 'ios-arm64',
});

export const OFSL_OUTPUT_TARGETS = Object.freeze([...OUTPUT_TARGETS]);
export const OFSL_EXTENDED_OUTPUT_TARGETS = Object.freeze([...EXTENDED_NATIVE_OUTPUT_TARGETS]);

// RFC-0056 扩展交叉/移动平台别名归一（macos/android/ios -> 对应 canonical arm64 目标，保留 windows 等非法目标报错）。
export function normalizeOfslOutputTarget(outputTarget) {
  if (typeof outputTarget !== 'string') return outputTarget;
  return Object.hasOwn(OUTPUT_TARGET_ALIASES, outputTarget) ? OUTPUT_TARGET_ALIASES[outputTarget] : outputTarget;
}

export function resolveOfslNativeOutputRoots(layout, { configurationKey = null } = {}) {
  const paths = layout?.paths ?? layout;
  requireAbsolutePath(paths?.libraries, 'Native libraries');
  const canonical = resolve(paths.libraries, 'native');
  if (configurationKey === null) return Object.freeze({ canonical, build: canonical });
  if (typeof configurationKey !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/u.test(configurationKey)) {
    throw new TypeError('Native configurationKey 无效');
  }
  return Object.freeze({ canonical, build: resolve(canonical, '.toolchains', configurationKey) });
}

export function resolveOfslOutputLayout({
  sourceRoot,
  outputBaseRoot = sourceRoot,
  mode,
  candidateId,
  outputTarget = resolveNativeArtifactTarget().outputTarget,
} = {}) {
  const normalizedTarget = normalizeOfslOutputTarget(outputTarget);
  if (!OUTPUT_TARGETS.has(normalizedTarget)) {
    throw new Error(`未知 OFSL 输出目标：${outputTarget}`);
  }
  return resolveLayout({ sourceRoot, outputBaseRoot, mode, candidateId, outputTarget: normalizedTarget });
}

// 历史路径仅供原候选和原证据的显式只读解析，不作为生产输出布局。
export function resolveHistoricalOfslOutputLayout({ sourceRoot, outputBaseRoot = sourceRoot, mode, candidateId, outputTarget } = {}) {
  const layout = resolveLayout({ sourceRoot, outputBaseRoot, mode, candidateId, outputTarget, historical: true });
  return { ...layout, paths: { ...layout.paths, historicalReadOnly: true } };
}

export function resolveOfslOutputBaseFromOutputRoot({ sourceRoot, outputRoot, outputTarget }) {
  requireAbsolutePath(sourceRoot, 'sourceRoot');
  requireAbsolutePath(outputRoot, 'outputRoot');
  const { config } = loadOfslPackageConfig({ sourceRoot: resolve(sourceRoot) });
  const segments = directoryRoot(config.directories.output, outputTarget).replaceAll('\\', '/').split('/');
  const base = resolve(outputRoot, ...segments.map(() => '..'));
  if (!samePath(resolve(base, ...segments), outputRoot)) throw new Error('产物根与产品配置不一致');
  assertProductionOutputBase(base, config);
  return base;
}

export function assertOfslMutableEvidencePath({ sourceRoot, path, layout }) {
  requireAbsolutePath(sourceRoot, 'sourceRoot');
  requireAbsolutePath(path, '证据写入路径');
  const paths = layout?.paths ?? layout;
  if (paths?.modules && !paths.historicalReadOnly && samePath(paths.sourceRoot, sourceRoot)
      && isPathInside(paths.sdk, path)) return;
  const { config } = loadOfslPackageConfig({ sourceRoot: resolve(sourceRoot) });
  assertProductionOutputBase(path, config, { allowDevelopment: true });
}

function resolveLayout({ sourceRoot, outputBaseRoot, mode, candidateId, outputTarget, historical = false }) {
  if (typeof sourceRoot !== 'string' || !isAbsolute(sourceRoot)) {
    throw new TypeError('OFSL 输出布局必须提供绝对 sourceRoot');
  }
  if (typeof outputBaseRoot !== 'string' || !isAbsolute(outputBaseRoot)) {
    throw new TypeError('OFSL 输出布局必须提供绝对 outputBaseRoot');
  }
  const absoluteSourceRoot = resolve(sourceRoot);
  const absoluteOutputBaseRoot = resolve(outputBaseRoot);
  const { config, warnings } = loadOfslPackageConfig({ sourceRoot: absoluteSourceRoot });
  assertFixedOfslRegistryReferences(config);
  if (!historical) assertProductionOutputBase(absoluteOutputBaseRoot, config);
  const paths = resolvePackagePaths(config, {
    sourceRoot: absoluteSourceRoot,
    outputBaseRoot: absoluteOutputBaseRoot,
    mode: mode ?? config.build.mode,
    candidateId,
    outputTarget,
    historical,
  });
  if (!historical) {
    if (!samePath(absoluteOutputBaseRoot, paths.outputBaseRoot)) throw new Error('生产输出根不得经过链接');
    for (const root of [paths.outputRoot, paths.build]) {
      assertProductionOutputBase(root, config);
    }
  }
  return { config, warnings, paths };
}

function assertProductionOutputBase(outputBaseRoot, config, { allowDevelopment = false } = {}) {
  const parts = resolve(outputBaseRoot).replaceAll('\\', '/').toLowerCase().split('/').filter(Boolean);
  if (process.platform === 'win32' && parts.some((part) => /[. ]$/u.test(part))) {
    throw new Error('生产输出根路径片段不得以点或空格结尾');
  }
  const rootNames = (value, standard) => [...new Set([...directoryRootChoices(value), standard])]
    .map((path) => path.replaceAll('\\', '/').toLowerCase().split('/'));
  const outputNames = rootNames(config.directories.output, 'dist');
  const buildNames = rootNames(config.directories.build, 'build');
  const matches = (name, index) => name.every((segment, offset) => parts[index + offset] === segment);
  const legacy = new Set(['development', 'candidates', 'releases', 'sdk', 'native', 'cpp', 'cpp_sdk', 'ts', 'wasm', 'metadata', '_artifacts']);
  for (let index = 0; index < parts.length; index += 1) {
    for (const name of outputNames) {
      if (!matches(name, index)) continue;
      const next = parts[index + name.length];
      const mode = parts[index + name.length + 1];
      const development = mode === 'development' || (mode?.startsWith('dev-') && isStrictSemVer(mode.slice(4)));
      const protectedSlot = development || ['candidates', 'releases'].includes(mode)
        || mode?.startsWith('rc-') || isStrictSemVer(mode);
      if ((legacy.has(next) && !(allowDevelopment && next === 'development'))
          || (PROTECTED_TARGETS.has(next) && protectedSlot && !(allowDevelopment && development))) {
        throw new Error('生产输出根不得位于已有产物或候选目录内');
      }
    }
    for (const name of buildNames) {
      const target = parts[index + name.length];
      if (matches(name, index) && (target === 'native' || PROTECTED_TARGETS.has(target))) {
        throw new Error('生产输出根不得位于已有构建产物目录内');
      }
    }
  }
}

function assertFixedOfslRegistryReferences(config) {
  const options = config.extensions?.['openfsn.ofsl']?.options;
  const fixedReferences = {
    moduleRegistry: 'ofsl/registry/modules.json',
    sdkTargetRegistry: 'ofsl/registry/sdk-targets.json',
  };
  for (const [name, expected] of Object.entries(fixedReferences)) {
    if (options?.[name] !== expected) {
      throw new Error(`OFSL ${name} 必须引用固定 SSOT：${expected}`);
    }
  }
}

export function createOfslOutputLayoutBinding(layout) {
  const paths = layout?.paths ?? layout;
  if (!paths || typeof paths !== 'object') throw new TypeError('OFSL 输出绑定需要已解析的布局');
  if (paths.historicalReadOnly || typeof paths.outputTarget !== 'string') throw new Error('历史布局不能绑定生产输出');
  return Object.freeze({
    sourceRoot: paths.sourceRoot,
    outputBaseRoot: paths.outputBaseRoot,
    mode: paths.mode,
    candidateId: paths.candidateId,
    outputTarget: paths.outputTarget,
  });
}

export function createOfslOutputLayoutEnvironment(layout, environment = process.env) {
  return {
    ...environment,
    [OFSL_OUTPUT_LAYOUT_BINDING_ENV]: JSON.stringify(createOfslOutputLayoutBinding(layout)),
  };
}

export function resolveOfslOutputLayoutBinding({
  sourceRoot,
  args = [],
  environment = process.env,
  defaultOutputTarget,
} = {}) {
  requireAbsolutePath(sourceRoot, 'sourceRoot');
  const absoluteSourceRoot = resolve(sourceRoot);
  const cli = parseOutputLayoutOptions(args, absoluteSourceRoot);
  const binding = readOutputLayoutBinding(environment);
  if (binding && !samePath(binding.sourceRoot, absoluteSourceRoot)) {
    throw new Error(`OFSL SourceRoot 与输出布局绑定不一致：${absoluteSourceRoot} != ${binding.sourceRoot}`);
  }
  for (const key of ['outputBaseRoot', 'mode', 'candidateId', 'outputTarget']) {
    if (binding && cli[key] !== undefined) {
      const cliValue = key === 'outputTarget' ? normalizeOfslOutputTarget(cli[key]) : cli[key];
      const matches = key === 'outputBaseRoot'
        ? samePath(cliValue, binding[key])
        : cliValue === binding[key];
      if (!matches) throw new Error(`OFSL CLI ${key} 与输出布局绑定不一致`);
    }
  }
  const outputBaseRoot = cli.outputBaseRoot ?? binding?.outputBaseRoot ?? absoluteSourceRoot;
  requireAbsolutePath(outputBaseRoot, 'outputBaseRoot');
  return resolveOfslOutputLayout({
    sourceRoot: absoluteSourceRoot,
    outputBaseRoot: resolve(outputBaseRoot),
    mode: cli.mode ?? binding?.mode,
    candidateId: cli.candidateId ?? binding?.candidateId ?? undefined,
    outputTarget: cli.outputTarget ?? binding?.outputTarget ?? defaultOutputTarget,
  });
}

function readOutputLayoutBinding(environment) {
  const raw = environment?.[OFSL_OUTPUT_LAYOUT_BINDING_ENV];
  if (raw === undefined) return null;
  let value;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    throw new Error(`OFSL 输出布局绑定不是有效 JSON：${error.message}`);
  }
  const keys = ['candidateId', 'mode', 'outputBaseRoot', 'outputTarget', 'sourceRoot'];
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).sort().join(',') !== keys.join(',')) {
    throw new Error('OFSL 输出布局绑定对象字段必须精确为 sourceRoot/outputBaseRoot/mode/candidateId/outputTarget');
  }
  requireAbsolutePath(value.sourceRoot, '绑定 sourceRoot');
  requireAbsolutePath(value.outputBaseRoot, '绑定 outputBaseRoot');
  if (!OUTPUT_TARGETS.has(value.outputTarget)) throw new Error('OFSL 输出布局绑定目标无效');
  if (!['development', 'release'].includes(value.mode)) throw new Error('OFSL 输出布局绑定 mode 无效');
  if (value.candidateId !== null && (typeof value.candidateId !== 'string' || value.candidateId.length === 0)) {
    throw new Error('OFSL 输出布局绑定 candidateId 无效');
  }
  if (value.mode === 'release' && value.candidateId === null) {
    throw new Error('release 输出布局绑定必须包含 candidateId');
  }
  if (value.mode === 'development' && value.candidateId !== null) {
    throw new Error('development 输出布局绑定不得包含 candidateId');
  }
  return {
    sourceRoot: resolve(value.sourceRoot),
    outputBaseRoot: resolve(value.outputBaseRoot),
    mode: value.mode,
    candidateId: value.candidateId,
    outputTarget: value.outputTarget,
  };
}

function parseOutputLayoutOptions(args, sourceRoot) {
  if (!Array.isArray(args)) throw new TypeError('OFSL 输出布局 CLI 参数必须是数组');
  const values = {};
  for (let index = 0; index < args.length; index += 1) {
    const argument = String(args[index]);
    const separatorIndex = argument.indexOf('=');
    const option = separatorIndex < 0 ? argument : argument.slice(0, separatorIndex);
    const key = option === '--output-root' || option === '--out-dir'
      ? 'outputBaseRoot'
      : option === '--mode' ? 'mode' : option === '--candidate-id' ? 'candidateId'
        : option === '--output-target' ? 'outputTarget' : null;
    if (!key) continue;
    const value = separatorIndex < 0 ? args[index + 1] : argument.slice(separatorIndex + 1);
    if (values[key] !== undefined) throw new Error(`OFSL ${option} 只能指定一次`);
    if (typeof value !== 'string' || value.length === 0 || value.startsWith('--')) {
      throw new Error(`OFSL ${option} 缺少值`);
    }
    values[key] = key === 'outputBaseRoot' ? resolve(sourceRoot, value) : value;
    if (separatorIndex < 0) index += 1;
  }
  return values;
}

function requireAbsolutePath(value, label) {
  if (typeof value !== 'string' || !isAbsolute(value)) {
    throw new TypeError(`OFSL ${label} 必须是绝对路径`);
  }
}

function samePath(left, right) {
  const first = resolve(left).replaceAll('\\', '/').replace(/\/$/u, '');
  const second = resolve(right).replaceAll('\\', '/').replace(/\/$/u, '');
  return process.platform === 'win32'
    ? first.toLowerCase() === second.toLowerCase()
    : first === second;
}

export function resolveOfslLayoutPath(layout, logicalPath) {
  const paths = layout?.paths ?? layout;
  if (!paths || typeof paths !== 'object') throw new TypeError('OFSL 逻辑路径映射需要已解析的输出布局');
  if (typeof logicalPath !== 'string' || logicalPath.length === 0
      || isAbsolute(logicalPath) || /^[A-Za-z]:/u.test(logicalPath)) {
    throw new TypeError('OFSL 逻辑路径必须是非空相对路径');
  }
  const normalized = logicalPath.replaceAll('\\', '/');
  const parts = normalized.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..')) {
    throw new TypeError(`OFSL 逻辑路径包含不安全片段：${logicalPath}`);
  }
  const [rootName, category, ...rest] = parts;
  if (rootName === 'dist') {
    if (parts.length === 1) return resolve(paths.outputRoot);
    if (['cpp', 'cpp_sdk', 'ts', 'wasm', 'metadata'].includes(category)) return resolve(paths.generated, category, ...rest);
    if (category === 'sdk') return resolve(paths.sdk, ...rest);
    if (category === '_artifacts') return resolve(paths.packages, ...rest);
    if (category === 'native') {
      const [platform, collection, nestedRoot, ...artifactPath] = rest;
      if (!ALL_NATIVE_RELEASE_PLATFORMS.some((target) => target.releasePlatform === platform)
          || artifactPath.length === 0) {
        throw new Error(`未知 OFSL native dist 逻辑路径：${logicalPath}`);
      }
      if (collection === 'build' && nestedRoot === 'native') {
        return resolve(paths.libraries, 'native', platform, ...artifactPath);
      }
      if (collection === 'dist' && nestedRoot === 'cpp_sdk') {
        return resolve(paths.generated, 'cpp_sdk', platform, ...artifactPath);
      }
      throw new Error(`未知 OFSL native dist 逻辑路径：${logicalPath}`);
    }
    throw new Error(`未知 OFSL dist 逻辑类别：${category}`);
  }
  if (rootName === 'build') {
    if (category === 'native') return resolve(paths.libraries, 'native', ...rest);
    return resolve(paths.build, ...parts.slice(1));
  }
  if (rootName === 'cpp' && category === 'c_api') {
    return resolve(paths.outputBaseRoot, ...parts);
  }
  return resolve(paths.sourceRoot, ...parts);
}
