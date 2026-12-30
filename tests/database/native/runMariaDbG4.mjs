#!/usr/bin/env node
// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-provider
// 真实 MariaDB 11.8.10 LTS G4 构建与验证入口。
// 用法：
//   node tests/database/native/runMariaDbG4.mjs --build-only   # 仅构建并核对动态库链接闭包（不跑测试）
//   node tests/database/native/runMariaDbG4.mjs                # 构建并拉起独立 mariadbd 跑 G4 全量验证
//   node tests/database/native/runMariaDbG4.mjs --build-only --output-target linux-x64 # Ubuntu 24.04 Linux x64，仅构建
// Linux build-only 还必须指定 --openssl-include-dir <与目标运行库匹配的 OpenSSL include 根目录>。
// Linux 静态复核已构建候选：--verify-only --output-target linux-x64（不生成、不配置、不构建、不运行 probe）
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolveCmakeTools } from '../../../scripts/cmake/resolve-cmake-tools.mjs';
import { resolveNativeTools } from '../../../scripts/native/resolve-native-tools.mjs';
import { createNativeCmakeConfiguration, resolveNativeCmakeToolchain, resolvePosixCmakeBuildIdentity } from '../../../scripts/native/native-cmake-toolchain.mjs';
import { resolveOfslNativeOutputRoots, resolveOfslOutputLayoutBinding } from '../../../scripts/lib/ofsl-output-layout.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const buildOnly = process.argv.includes('--build-only');
const skipBuild = process.argv.includes('--skip-build');
const verifyOnly = process.argv.includes('--verify-only');
const taskTempRoot = resolve(root, 'temp/plan0007-linux-mariadb-g4');
const linuxWslDistribution = 'Ubuntu-24.04';

function runChecked(cmd, args, { env = process.env, cwd = root, label = cmd, timeoutMs = 600_000 } = {}) {
  const result = spawnSync(cmd, args, {
    cwd,
    env,
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) {
    const detail = [result.error?.message, result.stdout, result.stderr].filter(Boolean).join('\n');
    throw new Error(`${label} 失败 (exit=${result.status}):\n${detail}`);
  }
  return result;
}

async function allocateLoopbackPort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      server.close((err) => (err ? reject(err) : resolvePort(port)));
    });
  });
}

async function waitForMariaDbReady(mariadbAdminBin, port, password, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const probe = spawnSync(mariadbAdminBin, [
      '--protocol=TCP',
      '--host=127.0.0.1',
      `--port=${port}`,
      '--user=root',
      `--password=${password}`,
      'ping',
    ], { encoding: 'utf8', shell: false, windowsHide: true, timeout: 5_000 });
    if (!probe.error && probe.status === 0 && (probe.stdout ?? '').includes('alive')) {
      return;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`mariadbd 未在 ${timeoutMs}ms 内就绪 (127.0.0.1:${port})`);
}

function resolveCompatibilityId(layout) {
  const catalogPath = resolve(layout.paths.generated, 'metadata/permission-catalog/database.json');
  const raw = readFileSync(catalogPath, 'utf8');
  const parsed = JSON.parse(raw);
  if (typeof parsed.compatibilityId === 'string' && /^[0-9a-f]{64}$/.test(parsed.compatibilityId)) {
    return parsed.compatibilityId;
  }
  throw new Error(`未能在 ${catalogPath} 中读取有效 compatibilityId`);
}

function argumentValue(args, name) {
  const inline = args.find((argument) => argument.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = args.indexOf(name);
  if (index < 0) return null;
  if (!args[index + 1] || args[index + 1].startsWith('--')) {
    throw new Error(`${name} 缺少参数值`);
  }
  return args[index + 1];
}

function samePath(left, right) {
  const normalize = (value) => resolve(value).replaceAll('\\', '/').replace(/\/+$/u, '');
  const a = normalize(left);
  const b = normalize(right);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function assertTaskTempRoot(outputRoot) {
  if (!samePath(outputRoot, taskTempRoot)) {
    throw new Error(`Linux G4 输出必须位于本任务临时根：${taskTempRoot}`);
  }
  const tempParent = lstatSync(resolve(root, 'temp'));
  const taskRoot = lstatSync(taskTempRoot);
  if (!tempParent.isDirectory() || tempParent.isSymbolicLink()
      || !taskRoot.isDirectory() || taskRoot.isSymbolicLink()) {
    throw new Error('Linux G4 任务临时根或 temp 父目录不是普通目录');
  }
  const readme = resolve(taskTempRoot, 'README.md');
  if (!existsSync(readme) || !readFileSync(readme, 'utf8').includes('Plan0007 Linux MariaDB G4 task artifacts')) {
    throw new Error(`Linux G4 任务临时根缺少本任务 README：${readme}`);
  }
}

function assertTaskTempPath(path, label) {
  const absolute = resolve(path);
  const pathFromTaskRoot = relative(taskTempRoot, absolute);
  if (!pathFromTaskRoot || pathFromTaskRoot === '..' || pathFromTaskRoot.startsWith(`..${sep}`)
      || isAbsolute(pathFromTaskRoot)) {
    throw new Error(`${label} 越出本任务临时根：${absolute}`);
  }
  const realTaskRoot = realpathSync(taskTempRoot);
  let current = taskTempRoot;
  for (const segment of pathFromTaskRoot.split(sep)) {
    current = resolve(current, segment);
    let stat;
    try {
      stat = lstatSync(current);
    } catch (error) {
      if (error?.code === 'ENOENT') break;
      throw error;
    }
    if (stat.isSymbolicLink()) {
      throw new Error(`${label} 路径包含符号链接/Junction：${current}`);
    }
    if (!stat.isDirectory()) {
      throw new Error(`${label} 的既有路径组件不是目录：${current}`);
    }
    const realCurrent = realpathSync(current);
    const realRelative = relative(realTaskRoot, realCurrent);
    if (realRelative === '..' || realRelative.startsWith(`..${sep}`) || isAbsolute(realRelative)) {
      throw new Error(`${label} 的真实路径越出本任务临时根：${realCurrent}`);
    }
  }
  return absolute;
}

function resolveWindowsPathInWsl(path) {
  const absolutePath = isAbsolute(path) ? path : resolve(root, path);
  return runChecked('wsl.exe', [
    '--distribution', linuxWslDistribution,
    '--exec', 'wslpath', '-u', absolutePath,
  ], { label: 'wslpath (Windows path to Linux path)' }).stdout.trim();
}

function resolveLinuxOpenSslBundle(opensslIncludeDir, opensslMultiarchIncludeDir) {
  if (!opensslIncludeDir || !opensslMultiarchIncludeDir) {
    throw new Error('Linux MariaDB G4 build-only 必须同时传入与 Ubuntu 24.04 匹配的 --openssl-include-dir 和 --openssl-multiarch-include-dir');
  }
  const includePath = resolve(opensslIncludeDir);
  const includeStat = lstatSync(includePath);
  if (!includeStat.isDirectory() || includeStat.isSymbolicLink()) {
    throw new Error(`--openssl-include-dir 必须是普通目录：${includePath}`);
  }
  const includeDir = realpathSync(includePath);
  const header = resolve(includeDir, 'openssl/opensslv.h');
  if (!existsSync(header)) {
    throw new Error(`--openssl-include-dir 缺少 openssl/opensslv.h：${includeDir}`);
  }
  const multiarchPath = resolve(opensslMultiarchIncludeDir);
  const multiarchStat = lstatSync(multiarchPath);
  if (!multiarchStat.isDirectory() || multiarchStat.isSymbolicLink()) {
    throw new Error(`--openssl-multiarch-include-dir 必须是普通目录：${multiarchPath}`);
  }
  const multiarchIncludeDir = realpathSync(multiarchPath);
  const configurationHeader = resolve(multiarchIncludeDir, 'openssl/configuration.h');
  if (!existsSync(configurationHeader)) {
    throw new Error(`--openssl-multiarch-include-dir 缺少 openssl/configuration.h：${multiarchIncludeDir}`);
  }
  const sslLibrary = '/usr/lib/x86_64-linux-gnu/libssl.so.3';
  const cryptoLibrary = '/usr/lib/x86_64-linux-gnu/libcrypto.so.3';
  for (const path of [sslLibrary, cryptoLibrary]) {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new Error(`Ubuntu 24.04 OpenSSL runtime 必须为预期的实际 ELF 文件：${path}`);
    }
  }
  return {
    includeDir,
    multiarchIncludeDir,
    sslLibrary,
    cryptoLibrary,
    headerSha256: createHash('sha256').update(readFileSync(header)).digest('hex'),
    configurationSha256: createHash('sha256').update(readFileSync(configurationHeader)).digest('hex'),
    sslSha256: createHash('sha256').update(readFileSync(sslLibrary)).digest('hex'),
    cryptoSha256: createHash('sha256').update(readFileSync(cryptoLibrary)).digest('hex'),
  };
}

function runLinuxG4BuildFromWindows(args) {
  if (buildOnly === verifyOnly || skipBuild) {
    throw new Error('Windows 调用 Linux MariaDB G4 只允许 --build-only 或 --verify-only，且不允许 --skip-build/运行探针');
  }
  const outputRoot = argumentValue(args, '--output-root') ?? taskTempRoot;
  const opensslIncludeDir = argumentValue(args, '--openssl-include-dir');
  const opensslMultiarchIncludeDir = argumentValue(args, '--openssl-multiarch-include-dir');
  if (!opensslIncludeDir || !opensslMultiarchIncludeDir) {
    throw new Error('Windows → Ubuntu 24.04 Linux G4 build-only 需要 --openssl-include-dir 和 --openssl-multiarch-include-dir');
  }
  assertTaskTempRoot(outputRoot);
  const linuxRoot = resolveWindowsPathInWsl(root);
  const linuxTaskRoot = resolveWindowsPathInWsl(taskTempRoot);
  const linuxOpenSslIncludeDir = resolveWindowsPathInWsl(opensslIncludeDir);
  const linuxOpenSslMultiarchIncludeDir = resolveWindowsPathInWsl(opensslMultiarchIncludeDir);
  const linuxToolsRoot = `${linuxTaskRoot}/tools`;
  const linuxNode = `${linuxToolsRoot}/node`;
  const linuxScript = `${linuxRoot}/tests/database/native/runMariaDbG4.mjs`;
  const nodeStat = lstatSync(resolve(taskTempRoot, 'tools/node'));
  if (!nodeStat.isFile() || nodeStat.isSymbolicLink()) {
    throw new Error(`Linux G4 需要任务 temp 中已核验的 Linux Node ELF：${resolve(taskTempRoot, 'tools/node')}`);
  }
  const linuxPath = [linuxToolsRoot, '/usr/local/sbin', '/usr/local/bin', '/usr/sbin', '/usr/bin', '/sbin', '/bin'].join(':');
  const result = runChecked('wsl.exe', [
    '--distribution', linuxWslDistribution,
    '--cd', linuxRoot,
    '--exec', '/usr/bin/env', `PATH=${linuxPath}`,
    linuxNode, linuxScript,
    buildOnly ? '--build-only' : '--verify-only', '--output-target', 'linux-x64', '--output-root', linuxTaskRoot,
    '--openssl-include-dir', linuxOpenSslIncludeDir,
    '--openssl-multiarch-include-dir', linuxOpenSslMultiarchIncludeDir,
  ], { label: `${linuxWslDistribution} MariaDB G4 ${buildOnly ? '--build-only' : '--verify-only'}`, timeoutMs: 1_800_000 });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
}

function parseElfDynamicSection(path, environment) {
  const output = runChecked('readelf', ['-d', path], {
    env: environment,
    label: `readelf -d (${path})`,
  }).stdout;
  const needed = [...output.matchAll(/\(NEEDED\).*Shared library: \[([^\]]+)\]/gu)].map((match) => match[1]);
  const soname = output.match(/\(SONAME\).*Library soname: \[([^\]]+)\]/u)?.[1] ?? null;
  const rpaths = [...output.matchAll(/\((RPATH|RUNPATH)\).*\[([^\]]+)\]/gu)].map((match) => ({
    kind: match[1],
    value: match[2],
    entries: match[2].split(':').filter(Boolean),
  }));
  return { needed, soname, rpaths, output };
}

function verifyLinuxG4BuildArtifacts({ databaseOutDir, environment, opensslBundle }) {
  const probeExe = resolve(databaseOutDir, 'database_mariadb_g4_test');
  const databaseLibrary = resolve(databaseOutDir, 'libofsl_database.so');
  for (const path of [probeExe, databaseLibrary]) {
    if (!existsSync(path)) throw new Error(`Linux G4 预期 ELF 构建产物缺失：${path}`);
  }
  const mariaFiles = readdirSync(databaseOutDir).filter((name) => /^libmariadb\.so(?:\.|$)/u.test(name));
  if (mariaFiles.length === 0) throw new Error(`Linux G4 输出目录缺少 Connector/C 动态库：${databaseOutDir}`);

  const probe = parseElfDynamicSection(probeExe, environment);
  const database = parseElfDynamicSection(databaseLibrary, environment);
  if (!probe.needed.includes('libofsl_database.so')) {
    throw new Error(`Linux G4 探针未动态依赖 libofsl_database.so：${probe.output}`);
  }
  const mariadbNeeded = database.needed.find((name) => /^libmariadb\.so(?:\.|$)/u.test(name));
  if (!mariadbNeeded) throw new Error(`ofsl_database.so 未动态依赖 MariaDB Connector/C：${database.output}`);
  if (!mariaFiles.includes(mariadbNeeded)) {
    throw new Error(`Connector/C DT_NEEDED=${mariadbNeeded}，但同目录没有对应 SONAME 文件（实际文件：${mariaFiles.join(', ')}）`);
  }
  for (const [label, facts, requiresOrigin] of [
    ['database', database, true],
    ['probe', probe, true],
  ]) {
    const entries = facts.rpaths.flatMap((rpath) => rpath.entries);
    if (requiresOrigin && !entries.includes('$ORIGIN')) {
      throw new Error(`${label} 缺少相对 $ORIGIN RPATH/RUNPATH；readelf -d：\n${facts.output}`);
    }
    for (const entry of entries) {
      if (isAbsolute(entry)) {
        throw new Error(`${label} 的 RPATH/RUNPATH 含绝对路径 ${entry}；readelf -d：\n${facts.output}`);
      }
      if (entry !== '$ORIGIN' && !entry.startsWith('$ORIGIN/')) {
        throw new Error(`${label} 的 RPATH/RUNPATH 不是基于 $ORIGIN 的相对闭包：${entry}`);
      }
    }
  }

  const connectorPath = resolve(databaseOutDir, mariadbNeeded);
  const connector = parseElfDynamicSection(connectorPath, environment);
  for (const rpath of connector.rpaths) {
    for (const entry of rpath.entries) {
      if (isAbsolute(entry)) {
        throw new Error(`Connector/C ${rpath.kind} 含绝对路径 ${entry}；readelf -d：\n${connector.output}`);
      }
      if (entry !== '$ORIGIN' && !entry.startsWith('$ORIGIN/')) {
        throw new Error(`Connector/C ${rpath.kind} 不是基于 $ORIGIN 的相对闭包：${entry}`);
      }
    }
  }
  if (connector.soname && connector.soname !== mariadbNeeded) {
    throw new Error(`Connector/C DT_SONAME=${connector.soname} 与消费者 DT_NEEDED=${mariadbNeeded} 不一致`);
  }
  const expectedOpenSslRuntime = [
    { name: 'libssl.so.3', sha256: opensslBundle.sslSha256 },
    { name: 'libcrypto.so.3', sha256: opensslBundle.cryptoSha256 },
  ];
  for (const library of expectedOpenSslRuntime) {
    if (!connector.needed.includes(library.name)) {
      throw new Error(`libmariadb 未动态依赖匹配的 ${library.name}：${connector.output}`);
    }
  }
  const systemLibraries = runChecked('ldconfig', ['-p'], {
    env: environment,
    label: 'ldconfig -p (Linux static OpenSSL candidates)',
  }).stdout;
  const openSslRuntimePaths = [];
  for (const library of expectedOpenSslRuntime) {
    const name = library.name;
    const match = systemLibraries.match(new RegExp(`\\s${name.replaceAll('.', '\\.')}\\s+.*=>\\s+([^\\s]+)`, 'u'));
    if (!match || !existsSync(match[1])) {
      throw new Error(`OpenSSL DT_NEEDED=${library.name} 无法由当前 Linux 系统库缓存解析`);
    }
    const resolvedPath = realpathSync(match[1]);
    const actualSha256 = createHash('sha256').update(readFileSync(resolvedPath)).digest('hex');
    if (actualSha256 !== library.sha256) {
      throw new Error(`OpenSSL runtime ${library.name} 与构建时核验的 Ubuntu 24.04 系统库内容不一致：${resolvedPath}`);
    }
    openSslRuntimePaths.push(`${library.name}=${resolvedPath}`);
  }
  console.log('[MariaDB-G4] Linux build-only ELF 静态核对通过：');
  console.log(`  probe: ${probeExe}`);
  console.log(`  database DT_NEEDED: ${database.needed.join(', ')}`);
  console.log(`  database RPATH/RUNPATH: ${database.rpaths.map(({ kind, value }) => `${kind}=${value}`).join('; ') || '(无)'}`);
  console.log(`  Connector/C SONAME: ${connector.soname ?? '(未声明)'}`);
  console.log(`  Connector/C TLS NEEDED: ${connector.needed.filter((name) => /^lib(?:ssl|crypto)\.so(?:\.|$)/u.test(name)).join(', ')}`);
  console.log(`  OpenSSL static system candidates (not loader observation): ${openSslRuntimePaths.join(', ')}`);
  console.log(`  probe RPATH/RUNPATH: ${probe.rpaths.map(({ kind, value }) => `${kind}=${value}`).join('; ') || '(无)'}`);
  return { probeExe, databaseOutDir };
}

async function buildLinuxMariaDbG4() {
  if (buildOnly === verifyOnly || skipBuild) {
    throw new Error('Linux MariaDB G4 只允许 --build-only 或静态 --verify-only，且不允许 --skip-build/运行 probe');
  }
  if (process.platform !== 'linux' || process.arch !== 'x64') {
    throw new Error(`Linux G4 需要 Linux x64，当前为 ${process.platform}/${process.arch}`);
  }
  const osRelease = readFileSync('/etc/os-release', 'utf8');
  if (!/^VERSION_ID="?24\.04"?$/mu.test(osRelease)) {
    throw new Error('Linux G4 计划目标为 Ubuntu 24.04 x64；其他发行版仅可作为受控诊断，不能通过此入口构建正式 G4 候选');
  }
  const outputRoot = argumentValue(process.argv.slice(2), '--output-root') ?? taskTempRoot;
  assertTaskTempRoot(outputRoot);
  const opensslBundle = resolveLinuxOpenSslBundle(
    argumentValue(process.argv.slice(2), '--openssl-include-dir'),
    argumentValue(process.argv.slice(2), '--openssl-multiarch-include-dir'),
  );
  const environment = {
    ...process.env,
    PATH: [resolve(taskTempRoot, 'tools'), process.env.PATH ?? ''].filter(Boolean).join(':'),
  };
  const cmakeTools = resolveCmakeTools({ absolutePaths: true, allowRelativeOverrides: true, env: environment });
  const generator = cmakeTools.ninja ? 'Ninja' : 'Unix Makefiles';
  const toolchainIdentity = resolvePosixCmakeBuildIdentity({ cmakeTools, generator, environment });
  const configurationKey = `config-${createHash('sha256').update(JSON.stringify({
    ...toolchainIdentity,
    target: 'linux-x64',
    configuration: 'Release',
    openssl: {
      includeDir: opensslBundle.includeDir,
      multiarchIncludeDir: opensslBundle.multiarchIncludeDir,
      headerSha256: opensslBundle.headerSha256,
      configurationSha256: opensslBundle.configurationSha256,
      sslSha256: opensslBundle.sslSha256,
      cryptoSha256: opensslBundle.cryptoSha256,
    },
  })).digest('hex').slice(0, 16)}`;
  const layout = resolveOfslOutputLayoutBinding({
    sourceRoot: root,
    args: ['--output-root', outputRoot, '--output-target', 'linux-x64'],
    environment,
  });
  const nativeOutputRoots = resolveOfslNativeOutputRoots(layout, { configurationKey });
  const nativeOutputRoot = assertTaskTempPath(nativeOutputRoots.build, 'Linux Native 输出根');
  const generatedOutputRoot = assertTaskTempPath(layout.paths.generated, 'Linux Generator 输出根');
  const buildDir = assertTaskTempPath(resolve(layout.paths.build, 'cmake', 'mariadb-g4', configurationKey), 'Linux G4 CMake 工作目录');

  if (buildOnly) {
    runChecked(process.execPath, [
      resolve(root, 'scripts/generator/generate-from-idl.mjs'),
      '--module', 'database',
      '--out-dir', layout.paths.outputBaseRoot,
      '--mode', layout.paths.mode,
      '--output-target', layout.paths.outputTarget,
    ], { env: environment, label: 'generator(database, Linux x64 temp)' });

    const configureArgs = [
    '-S', root,
    '-B', buildDir,
    ...(cmakeTools.ninja ? ['-G', generator, `-DCMAKE_MAKE_PROGRAM=${cmakeTools.ninja}`] : []),
    '-DCMAKE_BUILD_TYPE=Release',
    `-DOFSL_OUTPUT_BASE_ROOT=${layout.paths.outputBaseRoot}`,
    `-DOFSL_OUTPUT_MODE=${layout.paths.mode}`,
    '-DOFSL_OUTPUT_TARGET=linux-x64',
    `-DOFSL_NATIVE_CONFIGURATION_KEY=${configurationKey}`,
    `-DOFSL_NATIVE_OUTPUT_ROOT=${nativeOutputRoot}`,
    `-DOFSL_GENERATED_OUTPUT_ROOT=${generatedOutputRoot}`,
    '-DOFSL_MODULE=database',
    '-DOFSL_TARGET_WASM=OFF',
    '-DOFSL_DATABASE_ENABLE_MARIADB=ON',
    '-DOFSL_ENABLE_BOTAN=ON',
    '-DOFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION=OFF',
    `-DOPENSSL_INCLUDE_DIR=${opensslBundle.includeDir}`,
    `-DOPENSSL_MULTIARCH_INCLUDE_DIR=${opensslBundle.multiarchIncludeDir}`,
    `-DOPENSSL_SSL_LIBRARY=${opensslBundle.sslLibrary}`,
    `-DOPENSSL_CRYPTO_LIBRARY=${opensslBundle.cryptoLibrary}`,
    ];
    runChecked(cmakeTools.cmake, configureArgs, {
      env: environment,
      label: 'cmake configure (Linux MariaDB ON)',
      timeoutMs: 1_800_000,
    });
    runChecked(cmakeTools.cmake, [
      '--build', buildDir,
      '--target', 'ofsl_database_shared', 'ofsl_database_mariadb_g4_test',
      '--parallel',
    ], {
      env: environment,
      label: 'cmake build (Linux database shared + MariaDB G4 probe)',
      timeoutMs: 1_800_000,
    });
  }
  const databaseOutDir = assertTaskTempPath(resolve(nativeOutputRoot, 'database'), 'Linux MariaDB output directory');
  verifyLinuxG4BuildArtifacts({ databaseOutDir, environment, opensslBundle });
  console.log(verifyOnly
    ? '[MariaDB-G4] Ubuntu 24.04 --verify-only 静态复核完成；未生成、配置、构建、启动 MariaDB 或运行 probe。'
    : '[MariaDB-G4] Ubuntu 24.04 --build-only 完成；未启动 MariaDB、未运行 probe。');
}

function buildMariaDbServerBinaries() {
  const layout = resolveOfslOutputLayoutBinding({ sourceRoot: root, args: [], environment: process.env });
  const cmakeTools = resolveCmakeTools({ absolutePaths: true, allowRelativeOverrides: true });
  const nativeTools = resolveNativeTools({ allowMissing: false });
  const toolchain = resolveNativeCmakeToolchain({ vcvars: nativeTools.vcvars, cwd: root });
  const env = toolchain.executionEnvironment;
  const configuration = createNativeCmakeConfiguration({ toolchain, cmakeTools, nativeTools });
  const nativeOutputRoots = resolveOfslNativeOutputRoots(layout, { configurationKey: configuration.key });

  // 1. 先确保 database 的生成物存在（走正式 Generator，不手改生成物）。
  runChecked(process.execPath, [
    resolve(root, 'scripts/generator/generate-from-idl.mjs'),
    '--module', 'database',
    '--out-dir', layout.paths.outputBaseRoot,
    '--mode', layout.paths.mode,
    '--output-target', layout.paths.outputTarget,
  ], { env, label: 'generator(database)' });

  // 2. 在版本化构建槽内配置并编译开启 OFSL_DATABASE_ENABLE_MARIADB=ON 的 Native 目标。
  const buildDir = resolve(nativeOutputRoots.build, '../mariadb-g4-native-cmake');
  const configureArgs = [
    '-S', root,
    '-B', buildDir,
    ...(cmakeTools.ninja ? ['-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${cmakeTools.ninja}`] : []),
    `-DCMAKE_BUILD_TYPE=${configuration.configuration}`,
    `-DOFSL_OUTPUT_BASE_ROOT=${layout.paths.outputBaseRoot}`,
    `-DOFSL_OUTPUT_MODE=${layout.paths.mode}`,
    `-DOFSL_NATIVE_CONFIGURATION_KEY=${configuration.key}`,
    '-DOFSL_MODULE=database',
    '-DOFSL_DATABASE_ENABLE_MARIADB=ON',
  ];
  if (!skipBuild) {
    runChecked(cmakeTools.cmake, configureArgs, { env, label: 'cmake configure (MariaDB ON)' });
    runChecked(cmakeTools.cmake, [
      '--build', buildDir,
      '--target', 'ofsl_database_shared', 'ofsl_database_mariadb_g4_test',
      '--parallel',
    ], { env, label: 'cmake build (ofsl_database_shared + ofsl_database_mariadb_g4_test)' });
  }

  const databaseOutDir = resolve(nativeOutputRoots.build, 'database');
  const probeExe = resolve(databaseOutDir, 'database_mariadb_g4_test.exe');
  const databaseDll = resolve(databaseOutDir, 'ofsl_database.dll');
  const mariadbDll = resolve(databaseOutDir, 'libmariadb.dll');
  for (const file of [probeExe, databaseDll, mariadbDll]) {
    if (!existsSync(file)) throw new Error(`预期构建产物缺失：${file}`);
  }

  // 分别核对 ofsl_database.dll 与 database_mariadb_g4_test.exe 各自真实动态依赖 libmariadb.dll。
  const dllDumpbinOut = runChecked('dumpbin', ['/NOLOGO', '/DEPENDENTS', databaseDll], {
    env,
    label: 'dumpbin /DEPENDENTS (ofsl_database.dll)',
  }).stdout;
  if (!/libmariadb\.dll/i.test(dllDumpbinOut)) {
    throw new Error(`ofsl_database.dll 未动态依赖 LGPL-2.1 libmariadb.dll:\n${dllDumpbinOut}`);
  }
  const exeDumpbinOut = runChecked('dumpbin', ['/NOLOGO', '/DEPENDENTS', probeExe], {
    env,
    label: 'dumpbin /DEPENDENTS (database_mariadb_g4_test.exe)',
  }).stdout;
  if (!/ofsl_database\.dll/i.test(exeDumpbinOut) || !/libmariadb\.dll/i.test(exeDumpbinOut)) {
    throw new Error(`database_mariadb_g4_test.exe 动态依赖闭包不完整:\n${exeDumpbinOut}`);
  }
  const dumpbinOut = `${dllDumpbinOut}\n${exeDumpbinOut}`;
  const sha256 = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
  console.log('[MariaDB-G4] 构建产物核对通过：');
  console.log(`  ofsl_database.dll:          ${databaseDll} (sha256=${sha256(databaseDll).slice(0, 16)}...)`);
  console.log(`  libmariadb.dll (LGPL-2.1):  ${mariadbDll} (sha256=${sha256(mariadbDll).slice(0, 16)}...)`);
  console.log(`  database_mariadb_g4_test:   ${probeExe}`);
  console.log('[MariaDB-G4] dumpbin /DEPENDENTS 节选：');
  for (const line of dumpbinOut.split(/\r?\n/u)) {
    if (/Dump of file|libmariadb|ofsl_database|bcrypt|ws2_32|secur32|crypt32/i.test(line)) {
      console.log(`  ${line.trim()}`);
    }
  }
  return { probeExe, databaseOutDir, env, layout };
}

async function runG4AgainstOfficialMariaDbServer({ probeExe, databaseOutDir, env, layout }) {
  const serverBinDir = resolve(root, 'third_party/mariadb-server/windows-x64/bin');
  const installDbBin = resolve(serverBinDir, 'mariadb-install-db.exe');
  const mariadbdBin = resolve(serverBinDir, 'mariadbd.exe');
  const mariadbCliBin = resolve(serverBinDir, 'mariadb.exe');
  const mariadbAdminBin = resolve(serverBinDir, 'mariadb-admin.exe');
  for (const bin of [installDbBin, mariadbdBin, mariadbCliBin, mariadbAdminBin]) {
    if (!existsSync(bin)) throw new Error(`缺少官方预编译 MariaDB Server 工具：${bin}`);
  }

  const runRoot = resolve(root, 'temp/mariadb-g4-test');
  rmSync(runRoot, { recursive: true, force: true });
  const dataDir = resolve(runRoot, 'data');
  const hostRootDir = resolve(runRoot, 'host-root');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(hostRootDir, { recursive: true });
  writeFileSync(resolve(runRoot, 'README.md'),
    '# MariaDB G4 临时测试目录\n\n- 归属：Batch 2A G4 真实服务端验证\n- 用途：独立 mariadbd 11.8.10 临时数据目录与宿主根目录\n- 保留条件：测试结束自动清理。\n',
    'utf8');

  const port = await allocateLoopbackPort();
  const rootPassword = `ofsl_${randomBytes(12).toString('hex')}`;
  const dbName = 'ofsl_g4_test';

  let serverProc = null;
  let serverLog = '';
  try {
    console.log(`[MariaDB-G4] 初始化临时 MariaDB 11.8.10 实例 (127.0.0.1:${port})...`);
    runChecked(installDbBin, [
      `--datadir=${dataDir}`,
      `--password=${rootPassword}`,
    ], { label: 'mariadb-install-db' });

    serverProc = spawn(mariadbdBin, [
      `--datadir=${dataDir}`,
      `--port=${port}`,
      '--bind-address=127.0.0.1',
      '--skip-grant-tables=0',
      '--console',
    ], { cwd: runRoot, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    serverProc.stdout.on('data', (chunk) => { serverLog += chunk.toString('utf8'); });
    serverProc.stderr.on('data', (chunk) => { serverLog += chunk.toString('utf8'); });

    await waitForMariaDbReady(mariadbAdminBin, port, rootPassword);
    console.log('[MariaDB-G4] mariadbd 11.8.10 已就绪，创建测试库并执行 G4 探针...');

    runChecked(mariadbCliBin, [
      '--protocol=TCP',
      '--host=127.0.0.1',
      `--port=${port}`,
      '--user=root',
      `--password=${rootPassword}`,
      '-e',
      `CREATE DATABASE \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`,
    ], { label: 'create database' });

    const compatibilityId = resolveCompatibilityId(layout);
    const probeRes = spawnSync(probeExe, [
      '127.0.0.1',
      String(port),
      dbName,
      'root',
      rootPassword,
      hostRootDir,
      compatibilityId,
    ], { cwd: databaseOutDir, env, encoding: 'utf8', shell: false, windowsHide: true, timeout: 60_000 });
    if (probeRes.stdout) process.stdout.write(probeRes.stdout);
    if (probeRes.stderr) process.stderr.write(probeRes.stderr);
    if (probeRes.error || probeRes.status !== 0) {
      throw new Error(`database_mariadb_g4_test 执行失败 (exit=${probeRes.status})`);
    }
  } finally {
    if (serverProc && serverProc.exitCode === null) {
      spawnSync(mariadbAdminBin, [
        '--protocol=TCP',
        '--host=127.0.0.1',
        `--port=${port}`,
        '--user=root',
        `--password=${rootPassword}`,
        'shutdown',
      ], { encoding: 'utf8', shell: false, windowsHide: true, timeout: 10_000 });
      const waitDeadline = Date.now() + 8_000;
      while (serverProc.exitCode === null && Date.now() < waitDeadline) {
        await new Promise((r) => setTimeout(r, 200));
      }
      if (serverProc.exitCode === null) {
        serverProc.kill('SIGKILL');
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    try {
      rmSync(runRoot, { recursive: true, force: true });
    } catch (cleanupErr) {
      console.warn(`[MariaDB-G4] 临时目录清理重试前提示：${cleanupErr.message}`);
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  const outputTarget = argumentValue(args, '--output-target');
  if (process.platform === 'win32' && outputTarget === 'linux-x64') {
    runLinuxG4BuildFromWindows(args);
    return;
  }
  if (process.platform === 'linux') {
    if (outputTarget && outputTarget !== 'linux-x64') {
      throw new Error(`Linux G4 不能构建目标 ${outputTarget}`);
    }
    await buildLinuxMariaDbG4();
    return;
  }
  if (verifyOnly) throw new Error('--verify-only 只用于 Linux x64 静态 ELF 复核');
  if (process.platform !== 'win32') {
    throw new Error(`MariaDB G4 不支持平台：${process.platform}/${process.arch}`);
  }
  if (outputTarget && outputTarget !== 'windows-x64') {
    throw new Error(`Windows G4 不能构建目标 ${outputTarget}`);
  }
  const built = buildMariaDbServerBinaries();
  if (buildOnly) {
    console.log('[MariaDB-G4] --build-only 完成，尚未执行测试（等待测试前确认）。');
    return;
  }
  await runG4AgainstOfficialMariaDbServer(built);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
