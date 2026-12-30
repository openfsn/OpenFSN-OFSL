import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { main as runNetworkMain, runConsumers } from './run-consumers.mjs';
import { isValidSemVer, readRepositoryVersion } from '../../lib/ofsl-contract-utils.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const exampleRoot = path.resolve(root, 'examples/network-v2/packages/@openfsn/ofsl-network/capability');
const vectorsPath = path.resolve(root, 'tests/modules/network/vectors/network-v2-vectors.json');
const packageName = '@openfsn/ofsl-network';
const unit = 'network_capability';
const defaultVersion = readRepositoryVersion({ sourceRoot: root });

class ConsumerBlockedError extends Error {}
class ConsumerContractError extends Error {}

function assertVectorDocument(vectors) {
  if (!vectors || vectors.schemaVersion !== 'ofsl-network-vectors@1') {
    throw new ConsumerContractError(`Network vectors schemaVersion 无效：${vectorsPath}`);
  }
  if (vectors.package !== packageName || vectors.unit !== unit || !isValidSemVer(vectors.version)) {
    throw new ConsumerContractError(`Network vectors package/unit/version 不匹配：${vectorsPath}`);
  }
  if (!Array.isArray(vectors.cases) || vectors.cases.length === 0) {
    throw new ConsumerContractError(`Network vectors 必须声明 cases：${vectorsPath}`);
  }
  const ids = new Set();
  for (const item of vectors.cases) {
    if (!item || typeof item.id !== 'string' || ids.has(item.id)) {
      throw new ConsumerContractError(`Network vectors case id 必须唯一：${item?.id ?? 'unknown'}`);
    }
    ids.add(item.id);
    if (!Array.isArray(item.targets) || item.targets.length === 0
      || item.targets.some((target) => !['typescript', 'cpp', 'provider', 'native-cpp'].includes(target))) {
      throw new ConsumerContractError(`Network vectors case targets 无效：${item.id}`);
    }
    if (!item.expected || !['success', 'error'].includes(item.expected.outcome)
      || (item.unit === vectors.unit && !['pass', 'fail'].includes(item.expected.status))) {
      throw new ConsumerContractError(`Network vectors case expected 无效：${item.id}`);
    }
    if (item.expected.outcome === 'error') {
      const errorLayers = ['error', 'applicationError', 'clientError']
        .filter((field) => Object.hasOwn(item.expected, field));
      if (errorLayers.length !== 1) {
        throw new ConsumerContractError(`Network vectors error layer 必须唯一：${item.id}`);
      }
      const errorLayer = item.expected[errorLayers[0]];
      if (errorLayers[0] === 'error'
        && (!Number.isInteger(errorLayer?.code) || typeof errorLayer.name !== 'string')) {
        throw new ConsumerContractError(`Network vectors foundation error expected 无效：${item.id}`);
      }
      if (errorLayers[0] === 'applicationError'
        && (typeof errorLayer?.code !== 'string' || typeof errorLayer.wire !== 'string')) {
        throw new ConsumerContractError(`Network vectors application error expected 无效：${item.id}`);
      }
      if (errorLayers[0] === 'clientError'
        && (!Number.isInteger(errorLayer?.code) || typeof errorLayer.name !== 'string')) {
        throw new ConsumerContractError(`Network vectors client error expected 无效：${item.id}`);
      }
    }
  }
  return vectors;
}

export function loadNetworkVectors() {
  if (!existsSync(vectorsPath)) throw new ConsumerBlockedError(`缺少 Network vectors：${vectorsPath}`);
  try {
    return assertVectorDocument(JSON.parse(readFileSync(vectorsPath, 'utf8')));
  } catch (error) {
    if (error instanceof ConsumerContractError) throw error;
    throw new ConsumerContractError(`Network vectors 不是有效 JSON：${vectorsPath}`);
  }
}

function vectorCasesForTarget(vectors, target) {
  return vectors.cases.filter((item) => item.unit === vectors.unit && item.targets.includes(target));
}

function assertErrorMatches(actual, expected, caseId) {
  if (!actual || actual.code !== expected.code || actual.name !== expected.name) {
    throw new ConsumerContractError(`${caseId} 捕获错误与 vectors 不一致`);
  }
}

export function validateConsumerExampleOutput(value, label, vectors = loadNetworkVectors()) {
  assertVectorDocument(vectors);
  if (!value || typeof value !== 'object') throw new ConsumerContractError(`${label} 示例输出必须是对象`);
  for (const field of ['schemaVersion', 'package', 'unit', 'version', 'runtime', 'provider', 'cases', 'passed', 'failed', 'status']) {
    if (!Object.hasOwn(value, field)) throw new ConsumerContractError(`${label} 示例输出缺少必需字段：${field}`);
  }
  const expectedVersion = vectors.version ?? defaultVersion;
  if (value.schemaVersion !== 'ofsl-network-example@1' || value.package !== packageName
    || value.unit !== unit || value.version !== expectedVersion) {
    throw new ConsumerContractError(`${label} 示例输出头部不符合 ofsl-network-example@1`);
  }
  if (!value.provider || typeof value.provider !== 'object'
    || typeof value.provider.requested !== 'string'
    || (value.provider.resolved !== null && typeof value.provider.resolved !== 'string')) {
    throw new ConsumerContractError(`${label} 示例输出 provider 不完整`);
  }
  const target = /typescript/iu.test(label) ? 'typescript' : 'cpp';
  const expectedCases = vectorCasesForTarget(vectors, target);
  if (!Array.isArray(value.cases) || value.cases.length !== expectedCases.length) {
    throw new ConsumerContractError(`${label} 示例 cases 数量必须与 vectors 一致`);
  }
  const seen = new Set();
  for (let index = 0; index < expectedCases.length; index += 1) {
    const expected = expectedCases[index];
    const actual = value.cases[index];
    if (!actual || actual.id !== expected.id || seen.has(actual.id)) {
      throw new ConsumerContractError(`${label} 示例 cases 顺序或 id 与 vectors 不一致`);
    }
    seen.add(actual.id);
    if (actual.status !== expected.expected.status || actual.outcome !== expected.expected.outcome) {
      throw new ConsumerContractError(`${actual.id} status/outcome 与 vectors 不一致`);
    }
    if (actual.outcome === 'success') {
      if (!actual.evidence || actual.evidence.unitFound !== true
        || !Number.isInteger(actual.evidence.snapshotCount) || actual.evidence.snapshotCount < 1) {
        throw new ConsumerContractError(`${actual.id} 必须携带真实 Network.info evidence`);
      }
      if (Object.hasOwn(actual, 'errorCode')) throw new ConsumerContractError(`${actual.id} success 不得携带 errorCode`);
    } else {
      assertErrorMatches(actual.errorCode, expected.expected.error, actual.id);
    }
  }
  const passed = value.cases.filter((item) => item.status === 'pass').length;
  const failed = value.cases.filter((item) => item.status === 'fail').length;
  if (value.passed !== passed || value.failed !== failed || value.status !== (failed > 0 ? 'fail' : 'pass')) {
    throw new ConsumerContractError(`${label} passed/failed/status 与 cases 不一致`);
  }
  return value;
}

export function validateProviderProbeOutput(value, vectors = loadNetworkVectors()) {
  assertVectorDocument(vectors);
  if (!value || value.status !== 'pass' || !value.selected?.identity || !Array.isArray(value.cases)) {
    throw new ConsumerContractError('Provider probe 缺少 selected identity、cases 或 pass 状态');
  }
  const expected = vectors.cases.find((item) => item.id === 'NET-CAP-PROVIDER-UNAVAILABLE-001');
  if (!expected || !expected.targets.includes('provider')) {
    throw new ConsumerContractError('vectors 缺少 provider unavailable case');
  }
  if (value.cases.length !== 1 || value.cases[0].id !== expected.id
    || value.cases[0].status !== expected.expected.status || value.cases[0].outcome !== expected.expected.outcome) {
    throw new ConsumerContractError('Provider probe cases 与 vectors 不一致');
  }
  assertErrorMatches(value.cases[0].errorCode, expected.expected.error, expected.id);
  if (value.selected.resolved !== 'native' || value.denied?.error?.code !== -9) {
    throw new ConsumerContractError('Provider probe 未证明 selected native 与 permission denied');
  }
  return value;
}

function isLinkOrReparsePoint(stat) {
  return Boolean(stat?.isSymbolicLink?.() || stat?.isReparsePoint?.());
}

function walkTree(target, fsApi, visitor) {
  const visit = (current) => {
    const stat = fsApi.lstatSync(current);
    if (isLinkOrReparsePoint(stat)) {
      throw new ConsumerContractError(`不得是 symlink/Junction/reparse point：${current}`);
    }
    visitor(current, stat);
    if (!stat.isDirectory()) return;
    for (const entry of fsApi.readdirSync(current, { withFileTypes: true })) {
      visit(path.resolve(current, entry.name));
    }
  };
  visit(target);
}

export function assertNoLinksRecursively(target, label, fsApi = { lstatSync, readdirSync }) {
  try {
    walkTree(target, fsApi, () => {});
  } catch (error) {
    if (error instanceof ConsumerContractError) throw new ConsumerContractError(`${label} ${error.message}`);
    throw error;
  }
  return true;
}

function normalizeWindowsExtendedPrefix(value) {
  const candidate = String(value).replaceAll('/', '\\');
  if (/^\\\\\?\\UNC\\/iu.test(candidate)) return `\\\\${candidate.slice(8)}`;
  if (/^\\\\\?\\[A-Za-z]:\\/u.test(candidate)) return candidate.slice(4);
  return candidate;
}

function absolutePathFlavor(value) {
  const source = String(value);
  const windowsCandidate = normalizeWindowsExtendedPrefix(source);
  if (/^(?:[A-Za-z]:\\|\\\\[^\\]+\\[^\\]+)/u.test(windowsCandidate)) return 'win32';
  if (source.startsWith('/')) return 'posix';
  return null;
}

function normalizeLexicalAbsolutePath(value) {
  const flavor = absolutePathFlavor(value);
  if (!flavor) return null;
  if (flavor === 'win32') {
    const nativePath = path.win32.normalize(normalizeWindowsExtendedPrefix(value));
    const nativeRoot = path.win32.parse(nativePath).root;
    const trimmed = nativePath.length > nativeRoot.length ? nativePath.replace(/[\\/]+$/u, '') : nativePath;
    return { flavor, value: trimmed.replaceAll('\\', '/').toLowerCase() };
  }
  const nativePath = path.posix.normalize(String(value));
  const trimmed = nativePath.length > 1 ? nativePath.replace(/\/+$/u, '') : nativePath;
  return { flavor, value: trimmed };
}

function normalizeAbsolutePath(value) {
  const lexical = normalizeLexicalAbsolutePath(value);
  if (!lexical) return null;
  const nativeFlavor = process.platform === 'win32' ? 'win32' : 'posix';
  if (lexical.flavor !== nativeFlavor) return lexical;
  const nativePath = lexical.flavor === 'win32' ? lexical.value.replaceAll('/', '\\') : lexical.value;
  if (!existsSync(nativePath)) return lexical;
  try {
    return normalizeLexicalAbsolutePath(realpathSync.native(nativePath));
  } catch (error) {
    throw new ConsumerContractError(`无法解析 C++ trace 真实路径：${value}`);
  }
}

function pathIsWithin(parent, candidate) {
  const base = normalizeAbsolutePath(parent);
  const child = normalizeAbsolutePath(candidate);
  if (!base || !child || base.flavor !== child.flavor) return false;
  return child.value === base.value || child.value.startsWith(`${base.value}/`);
}

function resolvePortablePath(parent, relativePath) {
  const flavor = absolutePathFlavor(parent);
  if (flavor === 'win32') return path.win32.resolve(parent, relativePath);
  if (flavor === 'posix') return path.posix.resolve(parent, relativePath.replaceAll('\\', '/'));
  return path.resolve(parent, relativePath);
}

function extractAbsolutePaths(trace) {
  const tokens = String(trace).match(/"[^"]*"|'[^']*'|[^\s"']+/gu) ?? [];
  const candidates = [];
  for (const token of tokens) {
    const unquoted = token.replace(/^["']|["']$/gu, '');
    const windowsPathIndex = unquoted.search(/[A-Za-z]:[\\/]/u);
    const uncPathIndex = unquoted.search(/\\\\[^\\/]+[\\/][^\\/]+/u);
    const posixPathIndex = unquoted.indexOf('/');
    const start = windowsPathIndex >= 0
      ? windowsPathIndex
      : (uncPathIndex >= 0 ? uncPathIndex : posixPathIndex);
    if (start < 0) continue;
    const candidate = unquoted.slice(start).replace(/[),;]+$/u, '');
    if (absolutePathFlavor(candidate)) candidates.push(candidate);
  }
  return candidates;
}

export function assertSourceFreeTrace(trace, projectRoot = root) {
  const forbidden = ['cpp', 'cpp/core', 'cpp/c_api', 'cpp/runtime', 'cpp/pal', 'dist/cpp', 'dist/cpp_sdk', 'scripts/generator'];
  const hits = [];
  for (const candidate of extractAbsolutePaths(trace)) {
    for (const relativeRoot of forbidden) {
      const forbiddenRoot = resolvePortablePath(projectRoot, relativeRoot);
      if (pathIsWithin(forbiddenRoot, candidate)) hits.push(candidate);
    }
  }
  if (hits.length > 0) throw new ConsumerContractError(`C++ compile/link trace 命中 OFSL 实现源码：${hits.join(', ')}`);
  return hits;
}

export function assertNoWorkspaceLeakageTrace(trace, options = {}) {
  const projectRoot = options.projectRoot ?? root;
  const allowedRoots = options.allowedRoots ?? [];
  const hits = [];
  for (const [lineNumber, line] of String(trace).split(/\r?\n/u).entries()) {
    for (const candidate of extractAbsolutePaths(line)) {
      if (!pathIsWithin(projectRoot, candidate) || allowedRoots.some((allowed) => pathIsWithin(allowed, candidate))) continue;
      hits.push({ lineNumber: lineNumber + 1, path: candidate });
    }
  }
  if (hits.length > 0) throw new ConsumerContractError(`C++ compile/link trace 命中未授权 workspace 路径：${hits.map((hit) => hit.path).join(', ')}`);
  return hits;
}

export function assertCppConsumerTrace(trace, options = {}) {
  const consumerRoot = options.consumerRoot;
  if (!consumerRoot) throw new ConsumerContractError('C++ trace 校验缺少 consumerRoot');
  const implementationSourceHits = assertSourceFreeTrace(trace, options.projectRoot ?? root);
  const workspaceLeakageHits = assertNoWorkspaceLeakageTrace(trace, {
    projectRoot: options.projectRoot ?? root,
    allowedRoots: [options.exampleRoot ?? exampleRoot, consumerRoot],
  });
  if (!/ofsl_network_static/iu.test(String(trace))) {
    throw new ConsumerContractError('C++ compile/link trace 未证明 OpenFSNOFSLNetwork aggregate target 链接');
  }
  if (!/main\.cpp/iu.test(String(trace))) throw new ConsumerContractError('C++ compile trace 未证明示例 main.cpp 是唯一业务编译入口');
  return { implementationSourceHits, workspaceLeakageHits, linkedLibraries: ['ofsl_network_static'] };
}

export function resolveNetworkCppConsumerLayout({ sdkRoot, platform = process.platform, arch = process.arch }) {
  if (!sdkRoot) throw new ConsumerContractError('C++ consumer layout 缺少 sdkRoot');
  if (!['win32', 'linux', 'darwin'].includes(platform)) {
    throw new ConsumerContractError(`不支持的 C++ consumer 平台：${platform}/${arch}`);
  }
  const resolvedRoot = path.resolve(sdkRoot);
  return {
    sdkRoot: resolvedRoot,
    includeRoot: path.resolve(resolvedRoot, 'include'),
    header: path.resolve(resolvedRoot, 'include/OpenFSN/OFSL/Network.hpp'),
    packageConfig: path.resolve(resolvedRoot, 'lib/cmake/OpenFSNOFSLNetwork/OpenFSNOFSLNetworkConfig.cmake'),
    target: 'ofsl_network_static',
  };
}

export function validateNetworkCppConsumerLayout(layout) {
  if (!layout || typeof layout !== 'object' || typeof layout.sdkRoot !== 'string') {
    throw new ConsumerContractError('C++ consumer layout 无效');
  }
  if (!existsSync(layout.sdkRoot)) throw new ConsumerBlockedError(`缺少 composition C++ SDK：${layout.sdkRoot}`);
  assertNoLinksRecursively(layout.sdkRoot, 'composition C++ SDK');
  for (const [label, target] of [['public header', layout.header], ['OpenFSNOFSLNetwork CMake package', layout.packageConfig]]) {
    if (!existsSync(target)) throw new ConsumerBlockedError(`缺少 Network ${label}：${target}`);
    if (!pathIsWithin(layout.sdkRoot, target)) throw new ConsumerContractError(`Network ${label} 路径越界：${target}`);
  }
  return layout;
}

export function resolveOfflineTgzInstallPlan({ runRoot, artifacts }) {
  const resolvedRunRoot = path.resolve(runRoot);
  const allowedTempRoot = path.resolve(root, 'temp/network-v2');
  if (!pathIsWithin(allowedTempRoot, resolvedRunRoot)) {
    throw new ConsumerContractError(`离线 consumer 必须位于 ${allowedTempRoot}`);
  }
  if (!Array.isArray(artifacts) || artifacts.length < 2) throw new ConsumerContractError('离线 consumer 至少需要 Network 与 runtime 两个 tgz');
  return { runRoot: resolvedRunRoot, artifacts: artifacts.map((artifact) => path.resolve(artifact)) };
}

export function runFoundationConsumers(args = process.argv.slice(2)) {
  const normalized = args.filter((arg) => arg !== '--');
  if (normalized.length > 0 && !normalized.includes('--ci-json')) {
    throw new ConsumerContractError('用法：run-foundation-consumers.mjs -- --ci-json');
  }
  return runConsumers(['--lane', 'capability']);
}

export function main(args = process.argv.slice(2)) {
  try {
    return runNetworkMain(['--lane', 'capability', ...args.filter((arg) => arg !== '--')]);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return error instanceof ConsumerContractError ? 2 : 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
