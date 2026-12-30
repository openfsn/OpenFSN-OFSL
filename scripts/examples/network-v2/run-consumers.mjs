import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  assertNativeCmakeCacheConfiguration,
  resolveNativeCmakeToolchain,
} from '../../native/native-cmake-toolchain.mjs';
import { runWithVcvars } from '../../native/run-with-vcvars.mjs';
import { parseNativeCmakeToolchainPaths, resolveNativeTools } from '../../native/resolve-native-tools.mjs';
import { assertReleaseVersion, sha256OfFile } from '../../release/lib/release-utils.mjs';
import { preflightLoopbackFixture } from './loopback-fixture.mjs';
import { resolveOfslOutputLayoutBinding } from '../../lib/ofsl-output-layout.mjs';
import { loadModulesRegistry } from '../../generator/load-sdk-targets.mjs';
import { findOfslPackage, loadOfslPackagePlan, ofslNpmDependencies } from '../../lib/ofsl-package-plan-loader.mjs';
import { locateFixedDeliveryPackages, verifyConsumerDependencies } from '../run-source-free-ts-wasm-module.mjs';
import { assertRegularPath, readCurrentBuildCaches, resolveCurrentBuildBinding } from '../../cmake/current-build-cache.mjs';

export { preflightLoopbackFixture };

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const tempRoot = path.resolve(root, 'temp/network-v2/consumers');

const lanes = {
  capability: {
    unit: 'network_capability', composition: 'network', packageName: '@openfsn/ofsl-network', artifact: 'openfsn-ofsl-network',
    packageRoot: 'examples/network-v2/packages/@openfsn/ofsl-network/capability', wasm: 'network_capability.wasm',
    header: 'Network.hpp', target: 'ofsl_network_static', executable: 'ofsl_network_capability_example',
  },
  dns: {
    unit: 'network_dns', composition: 'network', packageName: '@openfsn/ofsl-network', artifact: 'openfsn-ofsl-network',
    packageRoot: 'examples/network-v2/packages/@openfsn/ofsl-network/dns', wasm: 'network_dns.wasm',
    header: 'DNS.hpp', target: 'ofsl_network_static', executable: 'ofsl_network_dns_example',
  },
  tcp: {
    unit: 'network_tcp', composition: 'network', packageName: '@openfsn/ofsl-network', artifact: 'openfsn-ofsl-network',
    packageRoot: 'examples/network-v2/packages/@openfsn/ofsl-network/tcp', wasm: 'network_tcp.wasm',
    header: 'TCP.hpp', target: 'ofsl_network_static', executable: 'ofsl_network_tcp_example',
  },
  udp: {
    unit: 'network_udp', composition: 'network', packageName: '@openfsn/ofsl-network', artifact: 'openfsn-ofsl-network',
    packageRoot: 'examples/network-v2/packages/@openfsn/ofsl-network/udp', wasm: 'network_udp.wasm',
    header: 'UDP.hpp', target: 'ofsl_network_static', executable: 'ofsl_network_udp_example',
  },
  http: {
    unit: 'network_http', composition: 'network_http', packageName: '@openfsn/ofsl-network-http', artifact: 'openfsn-ofsl-network-http',
    packageRoot: 'examples/network-v2/packages/@openfsn/ofsl-network-http', wasm: 'network_http.wasm',
    header: 'HTTP.hpp', target: 'ofsl_network_http_static', executable: 'ofsl_network_http_example', coreArtifact: true,
  },
  websocket: {
    unit: 'network_websocket', composition: 'network_websocket', packageName: '@openfsn/ofsl-network-websocket', artifact: 'openfsn-ofsl-network-websocket',
    packageRoot: 'examples/network-v2/packages/@openfsn/ofsl-network-websocket', wasm: 'network_websocket.wasm',
    header: 'WebSocket.hpp', target: 'ofsl_network_websocket_static', executable: 'ofsl_network_websocket_example', coreArtifact: true,
  },
  server: {
    unit: 'network_server', composition: 'network_server', packageName: '@openfsn/ofsl-network-server', artifact: 'openfsn-ofsl-network-server',
    packageRoot: 'examples/network-v2/packages/@openfsn/ofsl-network-server', wasm: 'network_server.wasm',
    header: 'Server.hpp', target: 'ofsl_network_server_static', executable: 'ofsl_network_server_example', coreArtifact: true,
  },
};

export class ConsumerBlockedError extends Error {}
export class ConsumerContractError extends Error {}

function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 16 * 1024 * 1024,
  });
  return {
    status: result.status,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    error: result.error ? String(result.error.message) : null,
  };
}

function quote(value) { return `"${String(value).replaceAll('"', '\\"')}"`; }

export function appendNativeConsumerToolchainArgs(args, {
  platform = process.platform,
  toolchain = null,
} = {}) {
  if (platform !== 'win32') return [...args];
  if (!toolchain) throw new ConsumerContractError('Network C++ consumer 缺少 producer MSVC toolchain');
  const parsed = parseNativeCmakeToolchainPaths(`${toolchain.compiler}\n${toolchain.linker}`);
  if (parsed.key !== toolchain.key) throw new ConsumerContractError('Network C++ consumer toolset 标识与 compiler/linker 不一致');
  return [
    ...args,
    `-DCMAKE_C_COMPILER=${toolchain.compiler}`,
    `-DCMAKE_CXX_COMPILER=${toolchain.compiler}`,
    `-DCMAKE_LINKER=${toolchain.linker}`,
    '-DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded',
  ];
}

function discoverVcvars() {
  return resolveNativeTools({ allowMissing: true }).vcvars;
}

function resolveNetworkNativeToolchain(vcvars) {
  if (process.platform !== 'win32') return null;
  if (!vcvars) throw new ConsumerBlockedError('未发现正式 Native producer 所需的 MSVC x64 vcvars64.bat');
  return resolveNativeCmakeToolchain({ vcvars, cwd: root });
}

// Network 在本机消费当前构建时，将交付原字节绑定回该版本的正式 Native 缓存。
export function verifyNetworkProducerToolchain({ materialized, toolchain, layout = resolveNetworkConsumerLayout(), binding = null }) {
  binding ??= resolveCurrentBuildBinding({ layout, lane: 'native', toolchain });
  const covered = new Set();
  const caches = [];
  for (const { cachePath, modules, nativeRoot } of readCurrentBuildCaches({ layout, lane: 'native', binding, modules: materialized.modules })) {
    const requested = materialized.modules.filter((unit) => modules.includes(unit));
    const runtime = Object.values(materialized.compositions)[0]?.sharedNetworkRuntime;
    if (!runtime || !/^[a-f0-9]{64}$/u.test(runtime.sha256 ?? '') || path.basename(runtime.library ?? '') !== runtime.library) throw new ConsumerContractError('Network producer 缺少共享 runtime 原字节绑定');
    const runtimeFile = path.resolve(nativeRoot, 'network-providers', runtime.library);
    if (!existsSync(runtimeFile)) continue;
    assertRegularPath(runtimeFile);
    if (sha256OfFile(path.relative(root, runtimeFile).replaceAll('\\', '/')) !== runtime.sha256) continue;
    assertNativeCmakeCacheConfiguration({ cachePath, toolchain, runtimeLibrary: 'MultiThreaded$<$<CONFIG:Debug>:Debug>', configuration: 'Release' });
    const roots = [nativeRoot, ...readdirSync(nativeRoot, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => path.resolve(nativeRoot, entry.name))];
    for (const composition of Object.values(materialized.compositions)) {
      for (const entry of composition.files.filter((entry) => /\.(?:dll|lib)$/iu.test(entry.path))) {
        const fileName = path.basename(entry.path);
        const producer = roots.map((directory) => path.resolve(directory, fileName)).find((candidate) => {
          if (!existsSync(candidate)) return false;
          assertRegularPath(candidate);
          return sha256OfFile(path.relative(root, candidate).replaceAll('\\', '/')) === entry.sha256;
        });
        if (!producer) throw new ConsumerContractError(`Native 交付与当前 producer 原字节不一致：${fileName}`);
      }
    }
    for (const unit of requested) {
      if (covered.has(unit)) throw new ConsumerContractError(`Native producer 缓存身份不唯一：${unit}`);
      covered.add(unit);
    }
    caches.push(cachePath);
  }
  const missing = materialized.modules.filter((unit) => !covered.has(unit));
  if (missing.length) throw new ConsumerBlockedError(`缺少与交付原字节匹配的 Native producer 缓存：${missing.join(', ')}`);
  return { caches, toolchain: toolchain.key };
}

export function runConsumerCmake({
  vcvars,
  args,
  cwd,
  platform = process.platform,
  runCommand = run,
  runWithVcvarsCommand = runWithVcvars,
}) {
  if (platform !== 'win32') return runCommand('cmake', args, cwd);
  if (!vcvars) throw new ConsumerBlockedError('未发现可用的 VS x64 vcvars64.bat');
  try {
    const result = runWithVcvarsCommand({
      vcvars,
      cwd,
      commands: [["cmake", ...args.map(quote)].join(' ')],
      label: 'Network source-free consumer CMake',
      timeout: 180_000,
    });
    return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || '', error: null };
  } catch (error) {
    return { status: 1, stdout: '', stderr: error instanceof Error ? error.message : String(error), error: null };
  }
}

export function selectConsumerExecutable(candidates, executableName) {
  return candidates.find((candidate) => {
    const basename = path.basename(candidate);
    return basename === executableName || basename === `${executableName}.exe`;
  });
}

function walk(rootPath) {
  const found = [];
  if (!existsSync(rootPath)) return found;
  if (!lstatSync(rootPath).isDirectory()) return found;
  const visit = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const child = path.join(current, entry.name);
      if (entry.isDirectory()) visit(child);
      else found.push(child);
    }
  };
  visit(rootPath);
  return found;
}

function assertNoLinks(target, label) {
  for (const candidate of [target, ...walk(target)]) {
    const stat = lstatSync(candidate);
    if (stat.isSymbolicLink() || stat.isDirectory() && stat.isReparsePoint?.()) throw new ConsumerContractError(`${label} 禁止 symlink/Junction：${candidate}`);
  }
}

export function resolveNetworkConsumerLayout() {
  return resolveOfslOutputLayoutBinding({ sourceRoot: root, environment: process.env });
}

export function findArtifact(name, artifactVersion, options = {}) {
  const artifactsRoot = path.resolve(options.artifactsRoot ?? resolveNetworkConsumerLayout().paths.packages);
  const artifact = path.resolve(artifactsRoot, `${name}-${artifactVersion}.tgz`);
  if (!existsSync(artifact)) throw new ConsumerBlockedError(`缺少正式 tgz：${artifact}`);
  assertNoLinks(artifact, '正式 tgz');
  return artifact;
}

function verifyMaterializedPrefix(compositionName, manifest, deliveryRoot) {
  const prefix = path.resolve(deliveryRoot, 'compositions', compositionName, 'cpp');
  if (!existsSync(prefix)) throw new ConsumerBlockedError(`缺少已物化 CMake package：${prefix}`);
  assertNoLinks(prefix, `${compositionName} CMake package`);
  const expectedFiles = new Map((manifest.files ?? []).map((entry) => [entry.path, entry]));
  const prefixRelative = `compositions/${compositionName}/cpp/`;
  const expectedPrefixFiles = [...expectedFiles.keys()].filter((entry) => entry.startsWith(prefixRelative));
  if (expectedPrefixFiles.length === 0) throw new ConsumerContractError(`SDK manifest 缺少 ${compositionName} CMake package 文件清单`);
  for (const relativePath of expectedPrefixFiles) {
    const absolutePath = path.resolve(deliveryRoot, relativePath);
    if (!absolutePath.startsWith(deliveryRoot + path.sep)) throw new ConsumerContractError(`SDK manifest 文件越界：${relativePath}`);
    if (!existsSync(absolutePath)) throw new ConsumerBlockedError(`物化 CMake package 缺少 manifest 文件：${absolutePath}`);
    assertNoLinks(absolutePath, `${compositionName} CMake package 文件`);
    const actualHash = sha256OfFile(path.relative(root, absolutePath).replaceAll('\\', '/'));
    if (actualHash !== expectedFiles.get(relativePath).sha256) {
      throw new ConsumerContractError(`物化 CMake package 文件摘要漂移：${relativePath}`);
    }
  }
  const compositionManifest = path.resolve(prefix, 'composition.json');
  if (!existsSync(compositionManifest)) throw new ConsumerBlockedError(`CMake package 缺少 composition.json：${compositionManifest}`);
  const compositionManifestRelative = path.relative(root, compositionManifest).replaceAll('\\', '/');
  const compositionManifestEntry = expectedFiles.get(`compositions/${compositionName}/cpp/composition.json`);
  if (!compositionManifestEntry) throw new ConsumerContractError(`SDK manifest 缺少 ${compositionName} composition.json 摘要`);
  const compositionManifestHash = sha256OfFile(compositionManifestRelative);
  if (compositionManifestHash !== compositionManifestEntry.sha256) {
    throw new ConsumerContractError(`CMake package composition.json 摘要漂移：${compositionName}`);
  }
  return {
    name: compositionName,
    path: prefix,
    sha256: compositionManifestHash,
    sharedNetworkRuntime: JSON.parse(readFileSync(compositionManifest, 'utf8')).sharedNetworkRuntime,
    files: expectedPrefixFiles.map((relativePath) => ({
      path: path.resolve(deliveryRoot, relativePath),
      sha256: expectedFiles.get(relativePath).sha256,
    })),
  };
}

export function verifyConsumerRuntime(executable, materialized, platform = process.platform) {
  const runtimes = Object.values(materialized.compositions).map((composition) => composition.sharedNetworkRuntime);
  if (!runtimes.length || runtimes.some((runtime) => !runtime || !/^[a-f0-9]{64}$/u.test(runtime.sha256))) {
    throw new ConsumerContractError('CMake 交付缺少 shared runtime 摘要');
  }
  const expected = runtimes[0];
  if (runtimes.some((runtime) => runtime.sha256 !== expected.sha256 || runtime.library !== expected.library)) {
    throw new ConsumerContractError('四包 shared runtime 摘要或名称不一致');
  }
  if (platform !== 'win32') return { platform, sha256: expected.sha256, verification: 'materialized-prefix' };
  if (expected.library !== 'ofsl_network_native_runtime_v1.dll') throw new ConsumerContractError('Windows runtime DLL 名称不符合交付契约');
  const dll = path.resolve(path.dirname(executable), expected.library);
  if (!existsSync(dll)) throw new ConsumerContractError(`EXE 旁缺少 shared runtime DLL：${dll}`);
  assertNoLinks(dll, 'consumer runtime DLL');
  const actual = sha256OfFile(path.relative(root, dll).replaceAll('\\', '/'));
  if (actual !== expected.sha256) throw new ConsumerContractError('EXE 旁 shared runtime DLL 摘要不匹配');
  return { platform, path: dll, sha256: actual, verification: 'exe-directory' };
}

export function readMaterializedSdkManifest(releaseVersion, compositions = [], { fixedProfile } = {}) {
  try { assertReleaseVersion(releaseVersion); }
  catch (error) { throw new ConsumerContractError(error.message); }
  const layout = resolveNetworkConsumerLayout();
  if (!fixedProfile && releaseVersion !== layout.config.version) throw new ConsumerContractError(`物化 SDK 版本与 Source 配置不一致：${releaseVersion} != ${layout.config.version}`);
  const registry = loadModulesRegistry();
  const requested = compositions.length ? [...new Set(compositions)] : ['network', 'network_http', 'network_websocket', 'network_server'];
  if (fixedProfile && (requested.length !== 1 || fixedProfile.profile !== requested[0])) throw new ConsumerContractError('固定交付 profile 身份不一致');
  const result = { version: releaseVersion, modules: [], compositions: {}, manifests: [], files: [] };
  for (const composition of requested) {
    const descriptor = registry.sdkCompositions?.[composition];
    if (descriptor?.family !== 'network') throw new ConsumerContractError(`未知 Network composition：${composition}`);
    const deliveryRoot = fixedProfile ? path.dirname(fixedProfile.path) : path.resolve(layout.paths.sdk, 'modules', composition);
    const manifestPath = path.resolve(deliveryRoot, 'manifest.json');
    if (!existsSync(manifestPath)) throw new ConsumerBlockedError(`缺少已物化 SDK manifest：${manifestPath}`);
    assertNoLinks(manifestPath, 'SDK manifest');
    if (fixedProfile && sha256OfFile(path.relative(root, manifestPath).replaceAll('\\', '/')) !== fixedProfile.sha256) throw new ConsumerContractError('固定交付 SDK manifest 摘要漂移');
    let manifest;
    try { manifest = JSON.parse(readFileSync(manifestPath, 'utf8')); }
    catch (error) { throw new ConsumerContractError(`SDK manifest JSON 无法解析：${error.message}`); }
    if (manifest.releaseVersion !== releaseVersion) throw new ConsumerContractError(`物化 SDK manifest 版本漂移：${manifest.releaseVersion ?? 'missing'} != ${releaseVersion}`);
    const expected = fixedProfile?.modules ?? descriptor.contractUnits;
    const selected = manifest.selection?.modules;
    if (manifest.selection?.profile !== composition || !Array.isArray(selected)
      || selected.length !== expected.length || new Set(selected).size !== expected.length
      || expected.some((unit) => !selected.includes(unit) || !manifest.modules?.includes(unit))) {
      throw new ConsumerContractError(`SDK manifest 与 Network profile 精确集合不一致：${composition}`);
    }
    const prefix = verifyMaterializedPrefix(composition, manifest, deliveryRoot);
    const sha256 = sha256OfFile(path.relative(root, manifestPath).replaceAll('\\', '/'));
    result.manifests.push({ profile: composition, path: manifestPath, sha256 });
    result.compositions[composition] = prefix;
    result.modules.push(...expected);
    result.files.push(...prefix.files);
  }
  result.modules = [...new Set(result.modules)];
  result.path = result.manifests[0].path;
  result.sha256 = result.manifests[0].sha256;
  return result;
}

function readExample(lane) {
  const descriptorPath = path.resolve(root, lane.packageRoot, 'example.json');
  const descriptor = JSON.parse(readFileSync(descriptorPath, 'utf8'));
  if (descriptor.unit !== lane.unit || descriptor.target !== lane.executable) throw new ConsumerContractError(`${lane.unit} example.json identity 漂移`);
  for (const relativePath of [descriptor.typescript, descriptor.cpp, descriptor.cmake]) {
    if (!existsSync(path.resolve(root, lane.packageRoot, relativePath))) throw new ConsumerBlockedError(`缺少 ${lane.unit} 示例输入：${relativePath}`);
  }
  const cmake = readFileSync(path.resolve(root, lane.packageRoot, descriptor.cmake), 'utf8');
  if (!/find_package\(OpenFSNOFSLNetwork CONFIG REQUIRED\)/u.test(cmake)) throw new ConsumerContractError(`${lane.unit} CMake 未使用 OpenFSNOFSLNetwork package config`);
  if (!new RegExp(`target_link_libraries\\([^)]*\\b${lane.target}\\b`, 'u').test(cmake)) throw new ConsumerContractError(`${lane.unit} CMake 未链接 ${lane.target}`);
  if (/SDK_ROOT|[A-Za-z]:[\\/].*\\b(?:cpp|dist)\\b|_cpp_sdk_static|\b(?:cl|link)(?:\.exe)?\b|add_subdirectory|FetchContent|cpp[\\/]core|dist[\\/]cpp_sdk/u.test(cmake)) throw new ConsumerContractError(`${lane.unit} CMake 含绝对路径、源码或旁路编译链`);
  const cpp = readFileSync(path.resolve(root, lane.packageRoot, descriptor.cpp), 'utf8');
  if (!cpp.includes(`<OpenFSN/OFSL/${lane.header}>`)) throw new ConsumerContractError(`${lane.unit} C++ 示例未从公开头消费`);
  if (/cpp[\\/](?:core|c_api)|dist[\\/](?:cpp|cpp_sdk)|_cpp_sdk_static|#include\s*[<"](?:curl|libwebsockets)/iu.test(cpp)) throw new ConsumerContractError(`${lane.unit} C++ 示例泄漏实现源码或第三方 API`);
  const typescript = readFileSync(path.resolve(root, lane.packageRoot, descriptor.typescript), 'utf8');
  const packageImport = new RegExp(`from ['"]${lane.packageName.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}(?:/[^'"]+)?['"]`, 'u');
  if (!packageImport.test(typescript)) throw new ConsumerContractError(`${lane.unit} TS 示例未从正式 package surface import`);
  return { descriptor, descriptorPath, cmake, cpp, typescript };
}

function npmInstall(runRoot, artifacts) {
  writeFileSync(path.resolve(runRoot, 'package.json'), `${JSON.stringify({ name: `network-v2-${path.basename(runRoot)}`, private: true, type: 'module' }, null, 2)}\n`, 'utf8');
  const npmCli = process.platform === 'win32' ? path.resolve(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js') : null;
  if (npmCli && !existsSync(npmCli)) throw new ConsumerBlockedError(`缺少 npm-cli.js：${npmCli}`);
  const cache = path.resolve(runRoot, '.npm-cache');
  mkdirSync(cache, { recursive: true });
  const args = [
    ...(npmCli ? [npmCli] : []), 'install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund',
    '--workspaces=false', '--install-links=false', '--package-lock=true', '--cache', cache, '--prefix', runRoot,
    ...artifacts,
  ];
  const result = run(npmCli ? process.execPath : 'npm', args, runRoot);
  if (result.error || result.status !== 0) throw new ConsumerBlockedError(`正式 tgz 离线安装失败：${result.stderr || result.stdout || result.error || '未知错误'}`);
  assertNoLinks(runRoot, '离线 consumer');
  const lockPath = path.resolve(runRoot, 'package-lock.json');
  if (!existsSync(lockPath)) throw new ConsumerBlockedError(`离线 consumer 缺少 package-lock.json：${lockPath}`);
  const lockText = readFileSync(lockPath, 'utf8');
  if (/workspace:|(?:^|["'])link:/mu.test(lockText)) throw new ConsumerContractError('离线 consumer provenance 禁止 workspace/link 依赖');
  return { result };
}

function installedPackageRoot(runRoot, packageName, expectedVersion) {
  const packageRoot = path.resolve(runRoot, 'node_modules', ...packageName.split('/'));
  if (!existsSync(path.resolve(packageRoot, 'package.json'))) throw new ConsumerBlockedError(`离线安装后缺少 ${packageName}`);
  const manifest = JSON.parse(readFileSync(path.resolve(packageRoot, 'package.json'), 'utf8'));
  if (manifest.name !== packageName || manifest.version !== expectedVersion) throw new ConsumerContractError(`${packageName}@${expectedVersion} package identity 漂移`);
  return packageRoot;
}

function findWasm(packageRoot, name) {
  const matches = walk(packageRoot).filter((candidate) => path.basename(candidate) === name);
  if (matches.length !== 1) throw new ConsumerBlockedError(`正式 package 内必须恰好存在一个 ${name}`);
  return matches[0];
}

function findWasmGlue(packageRoot, name) {
  const glueName = `${name}.js`;
  const matches = walk(packageRoot).filter((candidate) => path.basename(candidate) === glueName);
  if (matches.length !== 1) throw new ConsumerBlockedError(`正式 package 内必须恰好存在一个 ${glueName}`);
  return matches[0];
}

function stageVersionedTypeScriptExample(example, sourceRoot, releaseVersion) {
  const source = readFileSync(path.resolve(path.dirname(example.descriptorPath), example.descriptor.typescript), 'utf8');
  const staged = source.replace(/const VERSION = '[^']+';/u, `const VERSION = '${releaseVersion}';`);
  if (staged === source) throw new ConsumerContractError(`${example.descriptor.unit} TypeScript 示例缺少可参数化的版本报告`);
  writeFileSync(path.resolve(sourceRoot, 'case.ts'), staged, 'utf8');
}

function stageVersionedCppProject(lane, example, runRoot, releaseVersion) {
  const sourceProjectRoot = path.resolve(root, lane.packageRoot, 'cpp');
  const stagedProjectRoot = path.resolve(runRoot, 'cpp-source');
  cpSync(sourceProjectRoot, stagedProjectRoot, { recursive: true });
  const sourcePath = path.resolve(root, lane.packageRoot, example.descriptor.cpp);
  const stagedSourcePath = path.resolve(stagedProjectRoot, path.relative(sourceProjectRoot, sourcePath));
  const source = readFileSync(stagedSourcePath, 'utf8');
  const staged = source.replace(/("version":"?)[0-9]+\.[0-9]+\.[0-9]+/gu, `$1${releaseVersion}`);
  writeFileSync(stagedSourcePath, staged, 'utf8');
  return stagedProjectRoot;
}

function runTypeScript(lane, example, runRoot, packages, releaseVersion) {
  const tsRoot = path.resolve(runRoot, 'typescript');
  const sourceRoot = path.resolve(tsRoot, 'src');
  const buildRoot = path.resolve(tsRoot, 'build');
  mkdirSync(sourceRoot, { recursive: true });
  npmInstall(tsRoot, packages.map(({ artifact }) => artifact));
  const roots = new Map(packages.map(({ identity, dependencies }) => {
    const installed = installedPackageRoot(tsRoot, identity.name, identity.version);
    const manifest = JSON.parse(readFileSync(path.resolve(installed, 'package.json'), 'utf8'));
    verifyConsumerDependencies(manifest, dependencies, identity.name);
    return [identity.name, installed];
  }));
  const packageRoot = roots.get(lane.packageName);
  stageVersionedTypeScriptExample(example, sourceRoot, releaseVersion);
  writeFileSync(path.resolve(tsRoot, 'tsconfig.json'), `${JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext', strict: true, skipLibCheck: true, rootDir: 'src', outDir: 'build' }, include: ['src/**/*.ts'] }, null, 2)}\n`, 'utf8');
  const tsc = path.resolve(root, 'node_modules/typescript/bin/tsc');
  if (!existsSync(tsc)) throw new ConsumerBlockedError(`缺少 TypeScript compiler：${tsc}`);
  const typecheck = run(process.execPath, [tsc, '-p', path.resolve(tsRoot, 'tsconfig.json')], tsRoot);
  if (typecheck.error || typecheck.status !== 0) return { status: 'fail', typecheck };
  const wasm = findWasm(packageRoot, lane.wasm);
  const glue = findWasmGlue(packageRoot, lane.wasm);
  const launcher = path.resolve(tsRoot, 'run-case.mjs');
  writeFileSync(launcher, `import { pathToFileURL } from 'node:url';\nconst { runCase } = await import('./build/case.js');\nconst result = await runCase(pathToFileURL(process.argv[2]));\nprocess.stdout.write(JSON.stringify(result) + '\\n');\nprocess.exitCode = result.status === 'pass' ? 0 : 1;\n`, 'utf8');
  const execution = run(process.execPath, [launcher, glue], tsRoot);
  if (execution.error || execution.status !== 0) return { status: 'fail', execution, wasm, glue };
  const output = execution.stdout.trim().split(/\r?\n/u).at(-1);
  const result = JSON.parse(output);
  if (result.version !== releaseVersion) return { status: 'fail', result, wasm, glue, reason: `TypeScript 示例版本报告漂移：${result.version ?? 'missing'} != ${releaseVersion}` };
  return { status: result.status === 'pass' ? 'pass' : 'fail', result, wasm, glue };
}

export function classifyCmakeFailure(configure, build) {
  if (!configure || configure.error || configure.status === null) return 'blocked';
  if (configure.status !== 0) return 'fail';
  if (!build || build.error || build.status === null) return 'blocked';
  if (build.status !== 0) return 'fail';
  return null;
}

function runCpp(lane, example, runRoot, releaseVersion, fixedProfile) {
  const projectRoot = stageVersionedCppProject(lane, example, runRoot, releaseVersion);
  const buildRoot = path.resolve(runRoot, 'cpp-build');
  const vcvars = discoverVcvars();
  const nativeToolchain = resolveNetworkNativeToolchain(vcvars);
  const materialized = readMaterializedSdkManifest(releaseVersion, [lane.composition], { fixedProfile });
  if (nativeToolchain) materialized.producer = verifyNetworkProducerToolchain({ materialized, toolchain: nativeToolchain });
  const prefix = materialized.compositions[lane.composition].path;
  const configureArgs = appendNativeConsumerToolchainArgs([
    '-S', projectRoot,
    '-B', buildRoot,
    '-G', 'Ninja',
    '-DCMAKE_BUILD_TYPE=Release',
    `-DCMAKE_PREFIX_PATH=${prefix}`,
  ], { toolchain: nativeToolchain });
  const configure = runConsumerCmake({ vcvars, args: configureArgs, cwd: root });
  if (configure.status === 0 && nativeToolchain) {
    assertNativeCmakeCacheConfiguration({
      cachePath: path.resolve(buildRoot, 'CMakeCache.txt'),
      toolchain: nativeToolchain,
      generator: 'Ninja',
      generatorInstance: '',
      generatorToolset: '',
      runtimeLibrary: 'MultiThreaded',
    });
  }
  const build = configure.status === 0 ? runConsumerCmake({ vcvars, args: ['--build', buildRoot, '--config', 'Release', '--verbose'], cwd: root }) : null;
  const buildStatus = classifyCmakeFailure(configure, build);
  if (buildStatus) return { status: buildStatus, configure, build, prefix, materialized };
  const executable = selectConsumerExecutable(walk(buildRoot), lane.executable);
  if (!executable) throw new ConsumerBlockedError(`构建成功但缺少 ${lane.executable}`);
  const nativeRuntime = verifyConsumerRuntime(executable, materialized);
  const execution = run(executable, ['--ci-json'], path.dirname(executable));
  if (execution.error || execution.status !== 0) return { status: 'fail', execution, executable, materialized };
  const output = execution.stdout.trim().split(/\r?\n/u).at(-1);
  const result = JSON.parse(output);
  if (result.version !== undefined && result.version !== releaseVersion) return { status: 'fail', execution, executable, result, materialized, reason: `C++ 示例版本报告漂移：${result.version} != ${releaseVersion}` };
  return { status: result.status === 'pass' ? 'pass' : 'fail', delivery: 'materialized-cmake', execution, executable, result, materialized, nativeRuntime };
}

export function runFamilyCppConsumer(releaseVersion) {
  if (!isNetworkV2ReleaseVersion(releaseVersion)) {
    throw new ConsumerContractError('family C++ consumer 必须提供有效 --release-version');
  }
  const runRoot = path.resolve(tempRoot, `family-${Date.now()}-${process.pid}`);
  const buildRoot = path.resolve(runRoot, 'cpp-build');
  const projectRoot = path.resolve(root, 'examples/network-v2/integration/cpp');
  mkdirSync(runRoot, { recursive: true });
  const compositionNames = ['network', 'network_http', 'network_websocket', 'network_server'];
  const materialized = readMaterializedSdkManifest(releaseVersion, compositionNames);
  const prefixes = Object.fromEntries(compositionNames.map((composition) => [composition, materialized.compositions[composition].path]));
  const vcvars = discoverVcvars();
  const nativeToolchain = resolveNetworkNativeToolchain(vcvars);
  if (nativeToolchain) materialized.producer = verifyNetworkProducerToolchain({ materialized, toolchain: nativeToolchain });
  const configureArgs = appendNativeConsumerToolchainArgs([
    '-S', projectRoot,
    '-B', buildRoot,
    '-G', 'Ninja',
    '-DCMAKE_BUILD_TYPE=Release',
    '-DCMAKE_EXPORT_COMPILE_COMMANDS=ON',
    `-DOFSL_NETWORK_PREFIX=${prefixes.network}`,
    `-DOFSL_NETWORK_HTTP_PREFIX=${prefixes.network_http}`,
    `-DOFSL_NETWORK_WEBSOCKET_PREFIX=${prefixes.network_websocket}`,
    `-DOFSL_NETWORK_SERVER_PREFIX=${prefixes.network_server}`,
  ], { toolchain: nativeToolchain });
  const configure = runConsumerCmake({ vcvars, args: configureArgs, cwd: root });
  if (configure.status === 0 && nativeToolchain) {
    assertNativeCmakeCacheConfiguration({
      cachePath: path.resolve(buildRoot, 'CMakeCache.txt'),
      toolchain: nativeToolchain,
      generator: 'Ninja',
      generatorInstance: '',
      generatorToolset: '',
      runtimeLibrary: 'MultiThreaded',
    });
  }
  const build = configure.status === 0
    ? runConsumerCmake({ vcvars, args: ['--build', buildRoot, '--config', 'Release', '--verbose'], cwd: root })
    : null;
  const buildStatus = classifyCmakeFailure(configure, build);
  if (buildStatus) {
    return { status: buildStatus, version: releaseVersion, configure, build, prefixes, materialized, runRoot };
  }
  const compileCommandsPath = path.resolve(buildRoot, 'compile_commands.json');
  if (!existsSync(compileCommandsPath)) throw new ConsumerBlockedError('family EXE 缺少 compile_commands.json');
  const compileCommands = JSON.parse(readFileSync(compileCommandsPath, 'utf8'));
  const sourceFiles = compileCommands.map((entry) => path.resolve(entry.file));
  const expectedSource = path.resolve(projectRoot, 'main.cpp');
  if (sourceFiles.length !== 1 || sourceFiles[0] !== expectedSource) {
    throw new ConsumerContractError(`family EXE 编译清单必须只包含公开消费者 main.cpp：${sourceFiles.join(', ')}`);
  }
  const executable = selectConsumerExecutable(walk(buildRoot), 'ofsl_network_family_example');
  if (!executable) throw new ConsumerBlockedError('构建成功但缺少 ofsl_network_family_example.exe');
  const nativeRuntime = verifyConsumerRuntime(executable, materialized);
  const execution = run(executable, ['--ci-json'], path.dirname(executable));
  if (execution.error || execution.status !== 0) return { status: 'fail', version: releaseVersion, execution, executable, sourceFiles, materialized, runRoot };
  const output = execution.stdout.trim().split(/\r?\n/u).at(-1);
  const result = JSON.parse(output);
  if (result.version !== undefined && result.version !== releaseVersion) {
    return { status: 'fail', version: releaseVersion, execution, executable, result, sourceFiles, prefixes, materialized, runRoot, reason: `family C++ 示例版本报告漂移：${result.version} != ${releaseVersion}` };
  }
  return { status: result.status === 'pass' ? 'pass' : 'fail', delivery: 'materialized-cmake', version: releaseVersion, execution, executable, result, sourceFiles, prefixes, materialized, nativeRuntime, runRoot };
}

export function resolveNetworkPackageArtifacts(releaseVersion, names, { packagePlan, artifactDir, module } = {}) {
  packagePlan ??= loadOfslPackagePlan({ rootDir: root });
  if (artifactDir && (path.basename(artifactDir) === 'packages' || releaseVersion !== packagePlan.suiteVersion)) {
    return locateFixedDeliveryPackages({ module, packageNames: names, releaseVersion, artifactDir });
  }
  if (releaseVersion !== packagePlan.suiteVersion) throw new ConsumerContractError('Network 套件版本与包计划不匹配');
  return names.map((name) => {
    const identity = findOfslPackage(packagePlan, name);
    return { identity, dependencies: ofslNpmDependencies(packagePlan, identity),
      artifact: findArtifact(identity.name.slice(1).replace('/', '-'), identity.version, { artifactsRoot: artifactDir }) };
  });
}

export function resolveNetworkArtifactDir(args) {
  const flags = args.filter((arg) => arg === '--artifact-dir' || arg.startsWith('--artifact-dir='));
  if (flags.length > 1) throw new ConsumerContractError('--artifact-dir 只能提供一次');
  if (!flags.length) return undefined;
  const flag = flags[0];
  const value = flag === '--artifact-dir' ? args[args.indexOf(flag) + 1] : flag.slice('--artifact-dir='.length);
  if (!value || value.startsWith('--')) throw new ConsumerContractError('--artifact-dir 缺少值');
  return path.resolve(root, value);
}

export function resolveNetworkV2ReleaseVersion(args = process.argv.slice(2)) {
  const occurrences = [];
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--release-version') occurrences.push(args[index + 1]);
    else if (argument.startsWith('--release-version=')) occurrences.push(argument.slice('--release-version='.length));
  }
  if (occurrences.length === 1 && (occurrences[0] === undefined || occurrences[0].startsWith('--'))) {
    throw new ConsumerContractError('--release-version 缺少值');
  }
  if (occurrences.length !== 1) {
    throw new ConsumerContractError('Network consumer --release-version 必须恰好提供一个有效 semver');
  }
  try {
    return assertReleaseVersion(occurrences[0]);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ConsumerContractError(`Network consumer --release-version 必须恰好提供一个有效 semver：${detail}`);
  }
}

export function isNetworkV2ReleaseVersion(value) {
  try {
    assertReleaseVersion(value);
    return true;
  } catch {
    return false;
  }
}

export function parseArguments(args = process.argv.slice(2)) {
  if (args.includes('--all')) return Object.keys(lanes);
  const index = args.indexOf('--lane');
  if (index >= 0 && lanes[args[index + 1]]) return [args[index + 1]];
  return null;
}

export function parseExecutionMode(args = process.argv.slice(2)) {
  const tsOnly = args.includes('--ts-only');
  const cppOnly = args.includes('--cpp-only');
  if (tsOnly && cppOnly) return null;
  return { tsOnly, cppOnly };
}

export function validateLaneContract(laneName) {
  const lane = lanes[laneName];
  if (!lane) throw new ConsumerContractError(`未知 Network lane：${laneName}`);
  return { lane: laneName, composition: lane.composition, ...readExample(lane) };
}

export function runConsumers(args = process.argv.slice(2), { fixturePreflight = preflightLoopbackFixture, packagePlan } = {}) {
  const selected = parseArguments(args);
  const mode = parseExecutionMode(args);
  if (!selected || !mode) return { status: 'usage', results: [] };
  const releaseVersion = resolveNetworkV2ReleaseVersion(args);
  const artifactDir = resolveNetworkArtifactDir(args);
  if (!mode.cppOnly) packagePlan ??= loadOfslPackagePlan({ rootDir: root });
  const results = [];
  for (const laneName of selected) {
    const lane = { ...lanes[laneName], version: releaseVersion };
    const runRoot = path.resolve(tempRoot, `${laneName}-${Date.now()}-${process.pid}`);
    mkdirSync(runRoot, { recursive: true });
    try {
      const example = readExample(lane);
      const names = [lane.packageName, ...(lane.coreArtifact ? ['@openfsn/ofsl-network'] : []), '@openfsn/ofsl-runtime'];
      const artifacts = mode.cppOnly && (!artifactDir || path.basename(artifactDir) !== 'packages') ? null : resolveNetworkPackageArtifacts(releaseVersion, names,
        { packagePlan, artifactDir, module: lane.composition });
      const fixture = fixturePreflight(laneName);
      if (fixture?.status === 'blocked') {
      results.push({ lane: laneName, unit: lane.unit, version: releaseVersion, status: 'blocked', reason: fixture.reason, fixture: fixture.fixture, runRoot });
        continue;
      }
      const ts = mode.cppOnly ? null : runTypeScript(lane, example, runRoot, artifacts, releaseVersion);
      const cpp = mode.tsOnly ? null : runCpp(lane, example, runRoot, releaseVersion, artifacts?.sdkProfile);
      const execution = [ts, cpp].filter(Boolean);
      const laneStatus = execution.some((result) => result.status === 'fail')
        ? 'fail'
        : execution.some((result) => result.status === 'blocked')
          ? 'blocked'
          : 'pass';
      results.push({ lane: laneName, unit: lane.unit, version: releaseVersion, status: laneStatus, ts, cpp, fixture: fixture?.fixture ?? null, runRoot });
    } catch (error) {
      results.push({ lane: laneName, unit: lane.unit, version: releaseVersion, status: error instanceof ConsumerBlockedError ? 'blocked' : 'fail', reason: error instanceof Error ? error.message : String(error), runRoot });
    }
  }
  const status = results.some((result) => result.status === 'fail') ? 'fail' : results.some((result) => result.status === 'blocked') ? 'blocked' : 'pass';
  return { status, results };
}

export function main(args = process.argv.slice(2)) {
  try {
    const output = runConsumers(args);
    if (output.status === 'usage') {
      process.stderr.write('用法：run-consumers.mjs --lane <capability|dns|tcp|udp|http|websocket|server> 或 --all [--ts-only|--cpp-only]\n');
      return 2;
    }
    process.stdout.write(`${JSON.stringify(output)}\n`);
    return output.status === 'pass' ? 0 : output.status === 'blocked' ? 3 : 1;
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return error instanceof ConsumerContractError ? 2 : 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
