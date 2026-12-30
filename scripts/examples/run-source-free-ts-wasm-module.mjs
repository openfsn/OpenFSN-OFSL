#!/usr/bin/env node
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  npmArtifactFileName,
  resolveProjectNpmCacheEnvironment,
  runShell as runCheckedCommand,
} from '../sdk/sdk-packages.mjs';
import {
  ConsumerEnvironmentUnavailableError,
  classifyConsumerFailure,
  createArtifactManifestBinding,
  createGitSourceTreeBinding,
  loadCandidateArtifactManifestBinding,
} from '../evidence/consumer-receipt.mjs';
import { resolveOfslOutputLayoutBinding } from '../lib/ofsl-output-layout.mjs';
import { classifyOfslNpmAlias, isOfslDependencyName } from '../lib/ofsl-npm-dependency-identity.mjs';
import { findOfslPackage, loadOfslPackagePlan, ofslNpmDependencies } from '../lib/ofsl-package-plan-loader.mjs';
import { satisfiesSemVerRange } from '../lib/ofsl-semver.mjs';
import { assertOwnedPath } from '../fs/assert-owned-path.mjs';
import { readNpmPackageMetadata } from '../release/lib/npm-package-metadata.mjs';
import { safeRelative } from '../sdk/versioned-delivery-candidate.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const defaultTempRoot = resolve(root, 'temp/examples/ts-wasm');
const tscPath = resolve(root, 'node_modules/typescript/bin/tsc');
const defaultRuntimePackageName = '@openfsn/ofsl-runtime';

export class TsWasmConsumerPrerequisiteError extends Error {}
export class TsWasmConsumerEnvironmentUnavailableError extends ConsumerEnvironmentUnavailableError {}

function toCommandLine(command, args) {
  const values = [command, ...args];
  for (const value of values) {
    if (/["\r\n]/u.test(value)) throw new TsWasmConsumerPrerequisiteError(`命令参数包含禁止字符：${value}`);
  }
  return values.map((value) => `"${value}"`).join(' ');
}

function assertInside(base, target, label) {
  if (!existsSync(base) || !existsSync(target)) {
    throw new TsWasmConsumerPrerequisiteError(`${label} 路径不存在`);
  }
  const pathFromBase = relative(realpathSync(base), realpathSync(target));
  if (!pathFromBase || pathFromBase.startsWith('..') || isAbsolute(pathFromBase)) {
    throw new TsWasmConsumerPrerequisiteError(`${label} 越过隔离目录`);
  }
}

function assertNoLinks(directory, label) {
  if (!existsSync(directory)) return;
  const entries = readdirSync(directory, { withFileTypes: true });
  for (const entry of entries) {
    const path = resolve(directory, entry.name);
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) {
      throw new TsWasmConsumerPrerequisiteError(`${label} 不得包含链接：${path}`);
    }
    if (stat.isDirectory()) assertNoLinks(path, label);
  }
}

function readOption(args, name, { required = false, defaultValue = undefined } = {}) {
  const prefix = `${name}=`;
  const flags = args.filter((value) => value === name || value.startsWith(prefix));
  if (flags.length > 1) throw new TsWasmConsumerPrerequisiteError(`${name} 只能提供一次`);
  if (flags.length === 0) {
    if (required) throw new TsWasmConsumerPrerequisiteError(`必须提供 ${name}`);
    return defaultValue;
  }
  const flag = flags[0];
  const index = args.indexOf(flag);
  const value = flag.startsWith(prefix) ? flag.slice(prefix.length) : args[index + 1];
  if (!value || value.startsWith('--')) throw new TsWasmConsumerPrerequisiteError(`${name} 缺少值`);
  return value;
}

function validateModuleName(value) {
  if (!/^[a-z][a-z0-9_-]*$/u.test(value)) {
    throw new TsWasmConsumerPrerequisiteError(`模块名不是有效标识符：${value}`);
  }
  return value;
}

function validatePackageName(value) {
  if (!/^@openfsn\/[a-z0-9-]+$/u.test(value)) {
    throw new TsWasmConsumerPrerequisiteError(`包名不是有效 OpenFSN 包：${value}`);
  }
  return value;
}

function validateCaseEntry(value) {
  const normalized = value.replace(/\\/gu, '/');
  if (isAbsolute(normalized) || normalized.startsWith('../') || normalized.includes('/../')) {
    throw new TsWasmConsumerPrerequisiteError(`case 入口越过示例目录：${value}`);
  }
  if (!/\.tsx?$/u.test(normalized)) throw new TsWasmConsumerPrerequisiteError(`case 入口必须是 TypeScript 文件：${value}`);
  return normalized;
}

function validateWasmPath(value) {
  const normalized = value.replace(/\\/gu, '/');
  if (isAbsolute(normalized) || normalized.startsWith('../') || normalized.includes('/../') || !/^[A-Za-z0-9._/-]+\.wasm$/u.test(normalized)) {
    throw new TsWasmConsumerPrerequisiteError(`WASM 包内路径无效：${value}`);
  }
  return normalized;
}

export function parseArguments(args = process.argv.slice(2), environment = process.env) {
  const layout = resolveOfslOutputLayoutBinding({ sourceRoot: root, args, environment });
  const module = validateModuleName(readOption(args, '--module', { required: true }));
  const packageName = validatePackageName(readOption(args, '--package', { required: true }));
  const runtimePackageName = validatePackageName(readOption(args, '--runtime-package', {
    defaultValue: defaultRuntimePackageName,
  }));
  if (packageName === runtimePackageName) throw new TsWasmConsumerPrerequisiteError('业务包不能与 runtime 包相同');
  const releaseVersion = readOption(args, '--release-version', { required: true });
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(releaseVersion)) {
    throw new TsWasmConsumerPrerequisiteError(`版本不是有效 semver：${releaseVersion}`);
  }
  const exampleDir = resolve(root, readOption(args, '--example-dir', { required: true }));
  const explicitArtifactDir = readOption(args, '--artifact-dir');
  const artifactDir = explicitArtifactDir === undefined
    ? layout.paths.packages
    : resolve(root, explicitArtifactDir);
  const wasmFile = validateWasmPath(readOption(args, '--wasm-file', { defaultValue: `${module}.wasm` }));
  const caseEntry = validateCaseEntry(readOption(args, '--case-entry', { defaultValue: 'src/case.ts' }));
  const caseExport = readOption(args, '--case-export', { defaultValue: 'runCase' });
  const artifactManifestPath = readOption(args, '--artifact-manifest');
  const artifactManifestDigest = readOption(args, '--artifact-manifest-digest');
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/u.test(caseExport)) {
    throw new TsWasmConsumerPrerequisiteError(`case 导出名无效：${caseExport}`);
  }
  return {
    module,
    packageName,
    runtimePackageName,
    releaseVersion,
    exampleDir,
    artifactDir,
    wasmFile,
    caseEntry,
    caseExport,
    artifactManifestPath,
    artifactManifestDigest,
  };
}

export function verifyConsumerDependencies(manifest, expected, label) {
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies', 'devDependencies']) {
    const entries = manifest[field] ?? {};
    if (!entries || typeof entries !== 'object' || Array.isArray(entries)) throw new TsWasmConsumerPrerequisiteError(`${label} 依赖必须是对象`);
    for (const [name, spec] of Object.entries(entries)) {
      if (typeof spec !== 'string' || spec !== spec.trim()
          || /^(?:(?:git\+)?file:|link:|workspace:|(?:\.{1,2}|~)[\\/]|[\\/]|[A-Za-z]:)/iu.test(spec)) {
        throw new TsWasmConsumerPrerequisiteError(`${label} 依赖不得引用本地路径：${name}`);
      }
      const alias = classifyOfslNpmAlias(spec);
      if (alias === 'ofsl' || alias === 'invalid') throw new TsWasmConsumerPrerequisiteError(`${label} 依赖别名无效或指向 OFSL，请使用规范包名：${name}`);
      if (field !== 'dependencies' && isOfslDependencyName(name)) throw new TsWasmConsumerPrerequisiteError(`${label} 的 OFSL 依赖位置无效：${name}`);
    }
  }
  const actual = Object.entries(manifest.dependencies ?? {}).filter(([name]) => isOfslDependencyName(name)).sort();
  if (JSON.stringify(actual) !== JSON.stringify(Object.entries(expected).sort())) {
    throw new TsWasmConsumerPrerequisiteError(`${label} 依赖与固定交付或包计划不匹配`);
  }
}

export function locateFixedDeliveryPackages({ module, packageNames, releaseVersion, artifactDir }) {
  validateModuleName(module);
  for (const name of packageNames) validatePackageName(name);
  const packagesRoot = resolve(artifactDir);
  const deliveryRoot = dirname(packagesRoot);
  if (basename(packagesRoot) !== 'packages' || !existsSync(deliveryRoot) || lstatSync(deliveryRoot).isSymbolicLink()) {
    throw new TsWasmConsumerPrerequisiteError('固定交付 packages 路径无效');
  }
  assertOwnedPath({ baseRoot: deliveryRoot, target: packagesRoot, label: '固定交付包目录' });
  if (existsSync(resolve(deliveryRoot, '.delivery-in-progress'))) throw new TsWasmConsumerPrerequisiteError('固定交付尚未完成');
  const readFile = (path) => {
    const file = resolve(deliveryRoot, safeRelative(path));
    assertOwnedPath({ baseRoot: deliveryRoot, target: file, label: '固定交付文件' });
    if (!existsSync(file) || !lstatSync(file).isFile()) throw new TsWasmConsumerPrerequisiteError(`固定交付文件缺失：${path}`);
    return readFileSync(file);
  };
  const receipt = JSON.parse(readFile('delivery-receipt.json'));
  if (receipt.schemaVersion !== 'ofsl-versioned-delivery@1'
      || !['local-build-delivery', 'local-versioned-delivery'].includes(receipt.status)
      || receipt.version !== releaseVersion) throw new TsWasmConsumerPrerequisiteError('固定交付 receipt 版本或身份不匹配');
  const unique = (rows, key, label) => {
    if (!Array.isArray(rows)) throw new TsWasmConsumerPrerequisiteError(`固定交付缺少 ${label}`);
    const result = new Map();
    for (const row of rows) {
      if (!row || typeof row[key] !== 'string' || result.has(row[key])) throw new TsWasmConsumerPrerequisiteError(`固定交付 ${label} 存在重复或无效项`);
      result.set(row[key], row);
    }
    return result;
  };
  const rows = unique(receipt.packages, 'name', '包清单');
  const files = unique(receipt.files, 'path', '文件清单');
  const readBound = (path) => {
    const entry = files.get(path);
    const bytes = readFile(path);
    if (!entry || entry.bytes !== bytes.length || entry.sha256 !== createHash('sha256').update(bytes).digest('hex')) {
      throw new TsWasmConsumerPrerequisiteError(`固定交付文件摘要不匹配：${path}`);
    }
    return bytes;
  };
  const profiles = new Map();
  const loadProfile = (profile) => {
    if (!profiles.has(profile)) {
      const consumer = JSON.parse(readBound(`${profile}/consumer/consumer-manifest.json`));
      if (consumer.schemaVersion !== 'ofsl-consumer-manifest@1') throw new TsWasmConsumerPrerequisiteError('固定交付 consumer manifest 身份无效');
      profiles.set(profile, { declared: unique(consumer.packages, 'name', 'consumer 包清单'), modules: consumer.modules });
    }
    return profiles.get(profile);
  };
  const primaryProfile = `sdk/modules/${module}`;
  const primary = loadProfile(primaryProfile);
  if (!primary.declared.has(packageNames[0])) throw new TsWasmConsumerPrerequisiteError(`固定交付 profile 缺少主包：${packageNames[0]}`);
  const modules = primary.modules?.map((item) => item.id);
  const sdkPath = `${primaryProfile}/manifest.json`;
  const sdkBytes = readBound(sdkPath);
  const sdkManifest = JSON.parse(sdkBytes);
  if (!Array.isArray(modules) || modules.some((id) => typeof id !== 'string') || new Set(modules).size !== modules.length
      || sdkManifest.releaseVersion !== releaseVersion || sdkManifest.selection?.profile !== module
      || !Array.isArray(sdkManifest.selection.modules) || sdkManifest.selection.modules.length !== modules.length
      || new Set(sdkManifest.selection.modules).size !== modules.length || !Array.isArray(sdkManifest.modules)
      || sdkManifest.modules.length !== modules.length || new Set(sdkManifest.modules).size !== modules.length
      || modules.some((id) => !sdkManifest.selection.modules.includes(id) || !sdkManifest.modules?.includes(id))) {
    throw new TsWasmConsumerPrerequisiteError('固定交付 SDK manifest 版本或模块集合不匹配');
  }
  const findDeclaration = (name) => {
    if (primary.declared.has(name)) return { profile: primaryProfile, item: primary.declared.get(name) };
    const matches = [];
    for (const file of files.keys()) {
      const match = /^(sdk\/modules\/[a-z0-9_-]+)\/consumer\/consumer-manifest\.json$/u.exec(file);
      if (!match || match[1] === primaryProfile) continue;
      const item = loadProfile(match[1]).declared.get(name);
      if (item) matches.push({ profile: match[1], item });
    }
    if (matches.length !== 1) throw new TsWasmConsumerPrerequisiteError(`固定交付依赖包声明缺失或不唯一：${name}`);
    return matches[0];
  };
  const resolved = new Map();
  const visiting = new Set();
  const visit = (name) => {
    if (resolved.has(name)) return resolved.get(name);
    if (visiting.has(name)) throw new TsWasmConsumerPrerequisiteError(`固定交付依赖循环：${name}`);
    visiting.add(name);
    const row = rows.get(name);
    const { profile, item } = findDeclaration(name);
    if (!row || !item || row.version !== item.version || !satisfiesSemVerRange(row.version, row.version)) {
      throw new TsWasmConsumerPrerequisiteError(`固定交付包版本不匹配：${name}`);
    }
    const expectedPath = `packages/${npmArtifactFileName(name, row.version)}`;
    if (row.path !== expectedPath || item.artifact?.exists !== true || item.artifact.path !== `../../../${expectedPath}`) {
      throw new TsWasmConsumerPrerequisiteError(`固定交付包路径不匹配：${name}`);
    }
    const bytes = readBound(expectedPath);
    const digest = createHash('sha256').update(bytes).digest('hex');
    if (row.sha256 !== digest || (item.artifact.sha256 !== undefined && item.artifact.sha256 !== digest)) {
      throw new TsWasmConsumerPrerequisiteError(`固定交付归档摘要不匹配：${name}`);
    }
    const artifact = resolve(deliveryRoot, expectedPath);
    const manifest = readNpmPackageMetadata(artifact).manifest;
    if (manifest.name !== name || manifest.version !== row.version) throw new TsWasmConsumerPrerequisiteError(`固定交付归档身份或版本不匹配：${name}`);
    if (sha256(artifact) !== digest) throw new TsWasmConsumerPrerequisiteError(`固定交付归档读取期间摘要漂移：${name}`);
    const dependencies = Object.fromEntries(Object.entries(manifest.dependencies ?? {}).filter(([dependency]) => isOfslDependencyName(dependency)));
    verifyConsumerDependencies(manifest, dependencies, name);
    if (item.metadataPath) {
      const metadata = JSON.parse(readBound(`${profile}/${safeRelative(item.metadataPath)}`));
      if (metadata.name !== name || metadata.version !== row.version) throw new TsWasmConsumerPrerequisiteError(`固定交付 metadata 版本不匹配：${name}`);
      verifyConsumerDependencies(metadata, dependencies, `${name} SDK metadata`);
    }
    for (const [dependency, range] of Object.entries(dependencies)) {
      const target = visit(dependency);
      if (!satisfiesSemVerRange(target.identity.version, range)) throw new TsWasmConsumerPrerequisiteError(`固定交付依赖版本不匹配：${name} → ${dependency}`);
    }
    const result = { identity: { name, version: row.version }, artifact, dependencies };
    visiting.delete(name);
    resolved.set(name, result);
    return result;
  };
  return Object.assign(packageNames.map(visit), { sdkProfile: { profile: module, modules,
    path: resolve(deliveryRoot, sdkPath), sha256: createHash('sha256').update(sdkBytes).digest('hex') } });
}

export function locateFormalArtifacts({
  module,
  packageName,
  runtimePackageName = defaultRuntimePackageName,
  releaseVersion,
  artifactDir = resolveOfslOutputLayoutBinding({ sourceRoot: root }).paths.packages,
}) {
  if (typeof module !== 'string' || typeof packageName !== 'string' || typeof releaseVersion !== 'string') {
    throw new TsWasmConsumerPrerequisiteError('定位正式 tgz 需要 module、packageName 和 releaseVersion');
  }
  const packagePlan = loadOfslPackagePlan({ rootDir: root });
  if (basename(resolve(artifactDir)) === 'packages' || releaseVersion !== packagePlan.suiteVersion) {
    const [modulePackage, runtimePackage] = locateFixedDeliveryPackages({ module, packageNames: [packageName, runtimePackageName], releaseVersion, artifactDir });
    return { module, packageName, runtimePackageName, module: modulePackage.artifact, runtime: runtimePackage.artifact,
      moduleIdentity: modulePackage.identity, runtimeIdentity: runtimePackage.identity,
      moduleDependencies: modulePackage.dependencies, runtimeDependencies: runtimePackage.dependencies };
  }
  const moduleIdentity = findOfslPackage(packagePlan, packageName);
  const runtimeIdentity = findOfslPackage(packagePlan, runtimePackageName);
  const paths = {
    module: resolve(artifactDir, npmArtifactFileName(packageName, moduleIdentity.version)),
    runtime: resolve(artifactDir, npmArtifactFileName(runtimePackageName, runtimeIdentity.version)),
  };
  const missing = Object.entries(paths)
    .filter(([, path]) => !existsSync(path))
    .map(([name, path]) => `${name}: ${path}`);
  if (missing.length > 0) {
    throw new TsWasmConsumerPrerequisiteError(`缺少正式 tgz，请先打包模块与 runtime：${missing.join('；')}`);
  }
  return { module, packageName, runtimePackageName, ...paths,
    moduleIdentity, runtimeIdentity, packagePlan, moduleDependencies: ofslNpmDependencies(packagePlan, moduleIdentity),
    runtimeDependencies: ofslNpmDependencies(packagePlan, runtimeIdentity) };
}

function createRunRoot(releaseVersion) {
  const runRoot = resolve(defaultTempRoot, `run-${releaseVersion}-${Date.now()}-${process.pid}`);
  mkdirSync(runRoot, { recursive: true });
  return runRoot;
}

function installFormalArtifacts(artifacts, runRoot, receipt) {
  const environment = resolveProjectNpmCacheEnvironment(process.env, root);
  for (const name of Object.keys(environment)) {
    if (name.toLowerCase().includes('npm_config_workspace')) delete environment[name];
  }
  delete environment.npm_config_userconfig;
  delete environment.NPM_CONFIG_USERCONFIG;
  environment.NPM_CONFIG_USERCONFIG = resolve(runRoot, 'npmrc');
  environment.NODE_PATH = '';
  mkdirSync(environment.NPM_CONFIG_CACHE, { recursive: true });
  writeFileSync(environment.NPM_CONFIG_USERCONFIG, '', 'utf8');
  const npmArgs = ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--prefix', runRoot, artifacts.module, artifacts.runtime];
  const command = { name: 'npm-install', command: 'npm', args: npmArgs, exitCode: 1 };
  receipt.commands.push(command);
  try {
    runCheckedCommand(toCommandLine('npm', npmArgs), runRoot, { environment });
    command.exitCode = 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new TsWasmConsumerPrerequisiteError(`正式 tgz 离线安装失败：${message}`);
  }
  assertNoLinks(resolve(runRoot, 'node_modules'), '隔离 node_modules');
}

function readInstalledPackage(requireFrom, identity, expectedDependencies, runRoot) {
  const { name: packageName, version: expectedVersion } = identity;
  let entry;
  try {
    entry = requireFrom.resolve(packageName);
  } catch (error) {
    const packageRoot = resolve(runRoot, 'node_modules', ...packageName.split('/'));
    const packageJsonPath = resolve(packageRoot, 'package.json');
    if (!existsSync(packageJsonPath)) throw error;
    const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
    const importTarget = packageJson.exports?.['.']?.import ?? packageJson.exports?.['.']?.default;
    if (typeof importTarget !== 'string') throw error;
    entry = resolve(packageRoot, importTarget);
  }
  let packageRoot = dirname(entry);
  let packageJson = null;
  while (packageRoot !== runRoot) {
    const packageJsonPath = resolve(packageRoot, 'package.json');
    if (existsSync(packageJsonPath)) {
      const candidate = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
      if (candidate.name === packageName) {
        packageJson = candidate;
        break;
      }
    }
    const parent = dirname(packageRoot);
    if (parent === packageRoot) break;
    packageRoot = parent;
  }
  if (!packageJson) throw new TsWasmConsumerPrerequisiteError(`${packageName} 缺少 package.json`);
  if (packageJson.version !== expectedVersion) throw new TsWasmConsumerPrerequisiteError(`${packageName} 版本不匹配`);
  assertInside(runRoot, packageRoot, `${packageName} 安装目录`);
  if (lstatSync(packageRoot).isSymbolicLink()) throw new TsWasmConsumerPrerequisiteError(`${packageName} 不得为链接目录`);
  assertInside(packageRoot, entry, `${packageName} public entry`);
  verifyConsumerDependencies(packageJson, expectedDependencies, packageName);
  return { packageRoot, packageJson, entry };
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function stringifyJsonProjection(value, space) {
  return JSON.stringify(value, (_key, item) => typeof item === 'bigint' ? item.toString() : item, space);
}

function createInstalledArtifactEvidence(runRoot, artifacts, options, modulePackage, runtimePackage) {
  const wasmGlue = resolve(modulePackage.packageRoot, options.wasmFile.replace(/\.wasm$/u, '.wasm.js'));
  const wasmBinary = resolve(modulePackage.packageRoot, options.wasmFile);
  assertInside(runRoot, wasmGlue, 'WASM glue');
  assertInside(runRoot, wasmBinary, 'WASM binary');
  return {
    packages: {
      [options.module]: {
        name: options.packageName,
        artifact: artifacts.module,
        artifactSha256: sha256(artifacts.module),
        entry: modulePackage.entry,
      },
      runtime: {
        name: options.runtimePackageName,
        artifact: artifacts.runtime,
        artifactSha256: sha256(artifacts.runtime),
        entry: runtimePackage.entry,
      },
    },
    wasm: {
      glue: wasmGlue,
      binary: wasmBinary,
      sha256: sha256(wasmBinary),
    },
    wasmGlue,
  };
}

async function buildTypescript(runRoot, receipt) {
  const { createPreferredTypeScriptEnvironment,
    TYPESCRIPT_EXTERNAL_ENV_KEYS, TYPESCRIPT_SOURCE_ENV_KEY } = await import('../sdk/build-sdk.mjs');
  const hasExplicitBinding = Boolean(process.env[TYPESCRIPT_SOURCE_ENV_KEY])
    || TYPESCRIPT_EXTERNAL_ENV_KEYS.some((key) => (process.env[key] ?? '').trim() !== '');
  let compilerPath;
  if (!hasExplicitBinding && existsSync(tscPath)) {
    compilerPath = tscPath;
  } else {
    try {
      compilerPath = createPreferredTypeScriptEnvironment({ root, environment: process.env }).toolchain.compilerPath;
    } catch (error) {
      if (hasExplicitBinding || !(error instanceof Error) || !error.message.startsWith('没有可用的 TypeScript 工具：')) throw error;
      throw new TsWasmConsumerEnvironmentUnavailableError(`缺少 TypeScript compiler：${error.message}`);
    }
  }
  const args = [compilerPath, '-p', resolve(runRoot, 'typescript/tsconfig.json')];
  const command = { name: 'typescript-build', command: process.execPath, args, exitCode: 1 };
  receipt.commands.push(command);
  try {
    runCheckedCommand(toCommandLine(process.execPath, args), runRoot);
    command.exitCode = 0;
  } catch (error) {
    throw error;
  }
}

function compiledCasePath(caseEntry) {
  const normalized = caseEntry.replace(/\\/gu, '/').replace(/\.tsx?$/u, '.js');
  return normalized.startsWith('src/') ? `typescript/build/${normalized.slice('src/'.length)}` : `typescript/${normalized}`;
}

async function runCompiledCase(runRoot, receipt, options) {
  const casePath = resolve(runRoot, compiledCasePath(options.caseEntry));
  assertInside(runRoot, casePath, '编译后 case 入口');
  const caseModule = await import(`${pathToFileURL(casePath).href}?run=${Date.now()}`);
  const caseFunction = caseModule[options.caseExport];
  if (typeof caseFunction !== 'function') throw new Error(`case 未导出函数：${options.caseExport}`);
  const payload = await caseFunction(pathToFileURL(receipt.wasmGlue));
  if (!payload || typeof payload.status !== 'string' || payload.status.toLowerCase() !== 'pass') throw new Error('TS/WASM 示例未返回 PASS JSON');
  return payload;
}

export async function runSourceFreeTsWasmModule(options = {}) {
  const normalized = options.module ? options : parseArguments([]);
  const runRoot = createRunRoot(normalized.releaseVersion);
  const receiptPath = resolve(runRoot, 'consumer-receipt.json');
  const receipt = {
    schemaVersion: 'ofsl-ts-wasm-consumer@1',
    source: {
      kind: 'formal-tgz',
      checkout: createGitSourceTreeBinding(root),
    },
    module: normalized.module,
    releaseVersion: normalized.releaseVersion,
    caseEntry: normalized.caseEntry,
    status: 'fail',
    packages: {},
    wasm: null,
    commands: [],
    environment: {
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.version,
    },
    target: { host: 'web' },
    command: { exitCode: 1 },
  };
  let result = null;
  try {
    const artifacts = locateFormalArtifacts(normalized);
    assertInside(root, normalized.exampleDir, '示例目录');
    assertNoLinks(normalized.exampleDir, '示例目录');
    if (existsSync(resolve(normalized.exampleDir, 'node_modules'))) {
      throw new TsWasmConsumerPrerequisiteError('示例目录不得携带 node_modules');
    }
    mkdirSync(resolve(runRoot, 'node_modules'), { recursive: true });
    writeFileSync(resolve(runRoot, 'package.json'), `${JSON.stringify({
      name: 'ofsl-ts-wasm-consumer-run',
      private: true,
      type: 'module',
    }, null, 2)}\n`, 'utf8');
    cpSync(normalized.exampleDir, resolve(runRoot, 'typescript'), { recursive: true, errorOnExist: false });
    installFormalArtifacts(artifacts, runRoot, receipt);
    const requireFrom = createRequire(resolve(runRoot, 'package.json'));
    const modulePackage = readInstalledPackage(requireFrom, artifacts.moduleIdentity, artifacts.moduleDependencies, runRoot);
    const runtimePackage = readInstalledPackage(requireFrom, artifacts.runtimeIdentity, artifacts.runtimeDependencies, runRoot);
    Object.assign(receipt, createInstalledArtifactEvidence(runRoot, artifacts, normalized, modulePackage, runtimePackage));
    await buildTypescript(runRoot, receipt);
    const caseCommand = { name: 'execute-case', command: process.execPath, args: [normalized.caseEntry], exitCode: 1 };
    receipt.commands.push(caseCommand);
    result = await runCompiledCase(runRoot, receipt, normalized);
    caseCommand.exitCode = 0;
    receipt.result = result;
    receipt.status = 'pass';
  } catch (error) {
    receipt.status = classifyConsumerFailure(error);
    receipt.reason = error instanceof Error ? error.message : String(error);
    receipt.result = { status: receipt.status, reason: receipt.reason };
  }
  const artifactFiles = [];
  for (const pkg of Object.values(receipt.packages)) {
    if (pkg?.artifact && existsSync(pkg.artifact)) {
      const bytes = readFileSync(pkg.artifact);
      artifactFiles.push({ path: relative(root, pkg.artifact).replaceAll('\\', '/'), sha256: sha256(pkg.artifact), bytes: bytes.length });
    }
  }
  if (receipt.wasm?.binary && existsSync(receipt.wasm.binary)) {
    const bytes = readFileSync(receipt.wasm.binary);
    artifactFiles.push({ path: relative(runRoot, receipt.wasm.binary).replaceAll('\\', '/'), sha256: receipt.wasm.sha256, bytes: bytes.length });
  }
  const consumedArtifacts = createArtifactManifestBinding(artifactFiles);
  receipt.consumedArtifacts = consumedArtifacts;
  if (normalized.artifactManifestPath) {
    try {
      receipt.artifactManifest = loadCandidateArtifactManifestBinding({
        rootDir: root,
        manifestPath: normalized.artifactManifestPath,
        moduleName: normalized.module,
        releaseVersion: normalized.releaseVersion,
        sourceHead: receipt.source.checkout.head,
        expectedDigest: normalized.artifactManifestDigest,
      });
    } catch (error) {
      receipt.status = 'fail';
      receipt.reason = error instanceof Error ? error.message : String(error);
      receipt.result = { status: 'fail', reason: receipt.reason };
      receipt.artifactManifest = consumedArtifacts;
    }
  } else {
    receipt.artifactManifest = consumedArtifacts;
  }
  receipt.candidate = {
    module: normalized.module,
    releaseVersion: normalized.releaseVersion,
    sourceTreeDigest: receipt.source.checkout.digest,
    artifactManifestDigest: receipt.artifactManifest.digest,
  };
  receipt.command.exitCode = receipt.status === 'pass' ? 0 : receipt.status === 'blocked' ? 3 : 1;
  receipt.exitCode = receipt.command.exitCode;
  writeFileSync(receiptPath, `${stringifyJsonProjection(receipt, 2)}\n`, 'utf8');
  return { ...normalized, runRoot, receipt, result };
}

export async function main(args = process.argv.slice(2)) {
  try {
    const output = await runSourceFreeTsWasmModule(parseArguments(args));
    process.stdout.write(`${stringifyJsonProjection({ ...(output.result ?? {}), status: output.receipt.status, runRoot: output.runRoot })}\n`);
    return output.receipt.status === 'pass' ? 0 : output.receipt.status === 'blocked' ? 3 : 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    return error instanceof ConsumerEnvironmentUnavailableError ? 3 : 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main();
