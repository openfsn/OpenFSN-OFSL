// 在 MSVC Developer 环境中执行一条或多条 shell 命令（Windows 专用）。
// 通过临时 .cmd 调用 vcvars64.bat，保证 cl/link 与 node-gyp 能找到工具链。
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, writeSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS } from './native-build-timeout.mjs';
import { createNativeVcvarsSessionBinding, nativeEnvironmentValue, nativeSessionEnvironmentDigest, NATIVE_VCVARS_SESSION_ENV, resolveNativeTools, validateNativeVcvarsSession } from './resolve-native-tools.mjs';

const DEFAULT_NATIVE_COMMAND_TIMEOUT_MS = 60_000;
const DEFAULT_NATIVE_VCVARS_CAPTURE_TIMEOUT_MS = 180_000;
const DEFAULT_NATIVE_FIXTURE_RUN_TIMEOUT_MS = 30_000;
const VCVARS_ENVIRONMENT_MARKER = '__OFSL_VCVARS_ENVIRONMENT_V1__';
const SESSION_TRANSFER_MAX_BYTES = 512 * 1024;
const POSIX_PROCESS_MAX_BYTES = 1024 * 1024;
const POSIX_PROCESS_CLEANUP_MS = 5000;
let inheritedNativeSession;

// 仅显式preload接收本轮父进程的派生状态；普通import不消费stdin或修改process.env。
if (process.execArgv.some((argument, index, args) => argument === '--import'
  && args[index + 1] && resolve(args[index + 1]) === fileURLToPath(import.meta.url))) {
  inheritedNativeSession = await readNativeSessionTransfer();
  resolveNativeExecutionEnvironment({ vcvars: inheritedNativeSession.vcvars, cwd: process.cwd(), env: process.env });
}

export function runWithVcvars({
  vcvars,
  cwd,
  commands,
  label = 'native build',
  env = process.env,
  timeout = DEFAULT_NATIVE_COMMAND_TIMEOUT_MS,
  maxBuffer,
  temporaryDirectory,
}) {
  if (!vcvars) {
    throw new Error('vcvars path is required');
  }
  if (!Array.isArray(commands) || commands.length === 0) {
    throw new Error('commands must be a non-empty array');
  }

  const normalizedTimeout = validateTimeout('timeout', timeout);
  env = resolveNativeExecutionEnvironment({ vcvars, cwd, env });
  const inheritedSession = hasNativeSession(env);
  if (!inheritedSession) env = nativeInitializationEnvironment(env);
  const tempParent = resolveVcvarsTemporaryParent(cwd, temporaryDirectory);
  mkdirSync(tempParent, { recursive: true });
  const tempDir = mkdtempSync(join(tempParent, 'ofsl-vcvars-'));
  const batchPath = join(tempDir, 'run.cmd');
  const body = [
    '@echo off',
    'setlocal EnableExtensions',
    ...(inheritedSession ? [] : [`call "${vcvars}"`, 'if errorlevel 1 exit /b 1']),
    ...commands,
    'exit /b %ERRORLEVEL%',
  ].join('\r\n');
  writeFileSync(batchPath, body, 'utf8');

  try {
    const result = spawnSync('cmd.exe', ['/d', '/s', '/c', batchPath], {
      cwd,
      encoding: 'utf8',
      shell: false,
      env,
      timeout: normalizedTimeout,
      maxBuffer,
      windowsHide: true,
    });
    if (result.error !== undefined || result.status !== 0) {
      throw new Error(formatNativeFailure(label, result, normalizedTimeout));
    }
    return result;
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

export function captureVcvarsEnvironment(options = {}) {
  const { vcvars, cwd, timeout = DEFAULT_NATIVE_VCVARS_CAPTURE_TIMEOUT_MS } = options;
  if (!vcvars) throw new Error('必须提供 vcvars 路径');
  validateTimeout('timeout', timeout);
  const env = resolveNativeExecutionEnvironment({ vcvars, cwd, env: options.env ?? process.env });
  if (hasNativeSession(env)) return { ...env };
  return captureRawVcvarsEnvironment({ ...options, env });
}

function captureRawVcvarsEnvironment({
  vcvars,
  cwd,
  env = process.env,
  timeout = DEFAULT_NATIVE_VCVARS_CAPTURE_TIMEOUT_MS,
  temporaryDirectory,
} = {}) {
  if (!vcvars) {
    throw new Error('必须提供 vcvars 路径');
  }

  const normalizedTimeout = validateTimeout('timeout', timeout);
  env = nativeInitializationEnvironment(env);
  const tempParent = resolveVcvarsTemporaryParent(cwd, temporaryDirectory);
  mkdirSync(tempParent, { recursive: true });
  const tempDir = mkdtempSync(join(tempParent, 'ofsl-vcvars-environment-'));
  const batchPath = join(tempDir, 'capture.cmd');
  const capturePath = join(tempDir, 'capture-environment.mjs');

  try {
    writeFileSync(capturePath, [
      `process.stdout.write(${JSON.stringify(VCVARS_ENVIRONMENT_MARKER)} + JSON.stringify(process.env) + '\\n');`,
      '',
    ].join('\n'), 'utf8');
    writeFileSync(batchPath, [
      '@echo off',
      'setlocal EnableExtensions',
      `call "${vcvars}" >nul 2>&1`,
      'if errorlevel 1 exit /b 1',
      `${quoteCmdArgument(process.execPath)} ${quoteCmdArgument(capturePath)}`,
      'exit /b %ERRORLEVEL%',
    ].join('\r\n'), 'utf8');

    const result = spawnSync('cmd.exe', ['/d', '/s', '/c', batchPath], {
      cwd,
      encoding: 'utf8',
      shell: false,
      env,
      timeout: normalizedTimeout,
      windowsHide: true,
    });
    if (result.error !== undefined || result.status !== 0) {
      const reason = result.error?.code ?? `exit ${result.status}`;
      throw new Error(`vcvars 环境捕获失败（${reason}）`);
    }

    const captureRecords = result.stdout.split(/\r?\n/u)
      .filter((line) => line.startsWith(VCVARS_ENVIRONMENT_MARKER));
    if (captureRecords.length !== 1) {
      throw new Error('vcvars 环境捕获响应无效');
    }
    let captured;
    try {
      captured = JSON.parse(captureRecords[0].slice(VCVARS_ENVIRONMENT_MARKER.length));
    } catch {
      throw new Error('vcvars 环境捕获响应无效');
    }
    if (
      captured === null
      || typeof captured !== 'object'
      || Array.isArray(captured)
      || Object.values(captured).some((value) => typeof value !== 'string')
    ) {
      throw new Error('vcvars 环境捕获响应无效');
    }
    return captured;
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

// 每个wave owner显式fresh一次；继承packet不能把旧会话带入新一轮。
export function initializeNativeVcvarsSession(options = {}) {
  const env = Object.fromEntries(Object.entries(options.env ?? process.env)
    .filter(([name]) => name.toUpperCase() !== NATIVE_VCVARS_SESSION_ENV));
  const captured = captureRawVcvarsEnvironment({ ...options, env });
  const binding = createNativeVcvarsSessionBinding({ vcvars: options.vcvars, cwd: options.cwd, env: captured });
  return { ...captured, [NATIVE_VCVARS_SESSION_ENV]: JSON.stringify(binding) };
}


// 传输只包含vcvars产生的差量，父进程原环境仍由原CI完整身份约束。
export function createNativeVcvarsSessionTransfer({ environment, baseEnvironment = process.env }) {
  try {
    const binding = JSON.parse(nativeEnvironmentValue(environment, NATIVE_VCVARS_SESSION_ENV));
    validateNativeVcvarsSession({ vcvars: binding.vcvars, cwd: process.cwd(), env: environment });
    const changes = Object.fromEntries(Object.entries(environment)
      .filter(([name, value]) => nativeEnvironmentValue(baseEnvironment, name) !== value));
    const removed = Object.keys(baseEnvironment)
      .filter((name) => !Object.keys(environment).some((key) => key.toUpperCase() === name.toUpperCase()));
    return { schemaVersion: 1, vcvars: binding.vcvars,
      baseEnvironmentDigest: nativeSessionEnvironmentDigest(baseEnvironment), changes, removed };
  } catch {
    throw new Error('Native vcvars 会话传输准备失败：绑定或环境无效');
  }
}

function resolveNativeExecutionEnvironment({ vcvars, cwd, env }) {
  let executionEnvironment = env;
  if (inheritedNativeSession) {
    const transfer = inheritedNativeSession;
    if (nativeSessionEnvironmentDigest(env) !== transfer.baseEnvironmentDigest
      || resolve(vcvars).toLowerCase() !== resolve(transfer.vcvars).toLowerCase()) {
      throw new Error('Native vcvars 会话父环境或所选工具已漂移');
    }
    const removed = new Set([...transfer.removed, ...Object.keys(transfer.changes)].map((name) => name.toUpperCase()));
    executionEnvironment = { ...Object.fromEntries(Object.entries(env)
      .filter(([name]) => !removed.has(name.toUpperCase()))), ...transfer.changes };
  }
  if (hasNativeSession(executionEnvironment)) validateNativeVcvarsSession({ vcvars, cwd, env: executionEnvironment });
  return executionEnvironment;
}

async function readNativeSessionTransfer() {
  try {
    const raw = await new Promise((accept, reject) => {
      const chunks = [];
      let size = 0;
      let settled = false;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        process.stdin.removeListener('data', data);
        process.stdin.removeListener('end', end);
        process.stdin.removeListener('error', failed);
        if (error) { process.stdin.destroy(); reject(error); }
        else accept(Buffer.concat(chunks).toString('utf8'));
      };
      const data = (chunk) => {
        size += chunk.length;
        if (size > SESSION_TRANSFER_MAX_BYTES) finish(new Error('size'));
        else chunks.push(chunk);
      };
      const end = () => finish();
      const failed = () => finish(new Error('stream'));
      const timer = setTimeout(() => finish(new Error('timeout')), DEFAULT_NATIVE_COMMAND_TIMEOUT_MS);
      process.stdin.on('data', data).once('end', end).once('error', failed);
    });
    const transfer = JSON.parse(raw);
    if (!transfer || Object.keys(transfer).sort().join(',') !== 'baseEnvironmentDigest,changes,removed,schemaVersion,vcvars'
      || transfer.schemaVersion !== 1 || typeof transfer.vcvars !== 'string' || !transfer.vcvars
      || !/^[a-f0-9]{64}$/u.test(transfer.baseEnvironmentDigest)
      || !transfer.changes || typeof transfer.changes !== 'object' || Array.isArray(transfer.changes)
      || Object.entries(transfer.changes).some(([name, value]) => !name || /[=\u0000]/u.test(name)
        || typeof value !== 'string' || value.includes('\u0000'))
      || !Array.isArray(transfer.removed) || transfer.removed.some((name) => typeof name !== 'string' || !name || /[=\u0000]/u.test(name))) {
      throw new Error('schema');
    }
    return transfer;
  } catch {
    throw new Error('Native vcvars 会话传输失败：包缺失、无效或超过限定');
  }
}

// 仅在既有 vcvars 会话中拼接受限 MSVC 参数，避免测试各自持有 shell 命令文本。
export function runMsvcCompile({
  vcvars,
  cwd,
  sources,
  includeDirectories = [],
  output,
  linkLibraries = [],
  label = 'MSVC compile',
  env = process.env,
  timeout = DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS,
  temporaryDirectory,
}) {
  const sourcePaths = validateMsvcArguments('sources', sources, { minimum: 1 });
  const includePaths = validateMsvcArguments('includeDirectories', includeDirectories);
  const libraryNames = validateMsvcArguments('linkLibraries', linkLibraries);
  const outputPath = validateMsvcArguments('output', [output], { minimum: 1 })[0];
  const objectDirectory = resolve(dirname(outputPath), `${basename(outputPath)}.objects`);
  mkdirSync(objectDirectory, { recursive: true });
  const argumentsList = [
    '/nologo', '/std:c++20', '/EHsc', '/utf-8', '/W4', '/WX',
    ...sourcePaths,
    ...includePaths.map((path) => `/I${path}`),
    `/Fo:${objectDirectory}\\`,
    `/Fe:${outputPath}`,
    '/link', ...libraryNames,
  ];
  return runWithVcvars({
    vcvars,
    cwd,
    commands: [`cl.exe ${argumentsList.map(quoteCmdArgument).join(' ')}`],
    label,
    env,
    timeout,
    temporaryDirectory,
  });
}

export function runNativeSyntaxCheck({
  cwd,
  sources,
  includeDirectories = [],
  extraArguments = [],
  timeout = DEFAULT_NATIVE_COMMAND_TIMEOUT_MS,
}) {
  const workingDirectory = resolve(validateNativeFixtureString('cwd', cwd));
  const sourcePaths = validateNativeFixtureStrings('sources', sources, { minimum: 1 })
    .map((source) => resolve(workingDirectory, source));
  const includePaths = validateNativeFixtureStrings('includeDirectories', includeDirectories)
    .map((directory) => resolve(workingDirectory, directory));
  const normalizedExtraArguments = validateMsvcArguments('extraArguments', extraArguments);
  const normalizedTimeout = validateTimeout('timeout', timeout);
  let command;
  let env = process.env;
  let compilerArguments;
  if (process.platform === 'win32') {
    const tools = resolveNativeTools();
    env = captureVcvarsEnvironment({
      vcvars: tools.vcvars, cwd: workingDirectory, temporaryDirectory: workingDirectory, timeout: normalizedTimeout,
    });
    command = 'cl.exe';
    compilerArguments = ['/nologo', '/std:c++20', '/EHsc', '/utf-8', '/Zs'];
  } else {
    command = ['clang++', 'g++', 'c++'].find((candidate) => runNativeProcess(candidate, ['--version'], {
      cwd: workingDirectory, env, timeout: Math.min(normalizedTimeout, 10_000),
    }).status === 0);
    if (!command) {
      return sourcePaths.map((source) => ({ source, ...failedNativeResult('未找到可用 C++20 编译器') }));
    }
    compilerArguments = ['-std=c++20', '-fsyntax-only'];
  }
  const includes = includePaths.map((directory) => process.platform === 'win32' ? `/I${directory}` : `-I${directory}`);
  return sourcePaths.map((source) => ({
    source,
    ...runNativeProcess(command, [...compilerArguments, ...normalizedExtraArguments, ...includes, source], {
      cwd: workingDirectory, env, timeout: normalizedTimeout,
    }),
  }));
}

export function runNativeFixture({
  cwd,
  sources,
  includeDirectories = [],
  systemIncludeDirectories = [],
  output,
  linkLibraries = [],
  runArguments = [],
  label = 'native fixture',
  env = process.env,
  compileTimeout = DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS,
  runTimeout = DEFAULT_NATIVE_FIXTURE_RUN_TIMEOUT_MS,
}) {
  const job = normalizeNativeFixtureJob({
    cwd,
    sources,
    includeDirectories,
    systemIncludeDirectories,
    output,
    linkLibraries,
    runArguments,
    label,
    compileTimeout,
    runTimeout,
  });
  const compile = process.platform === 'win32'
    ? compileMsvcFixture(job, env)
    : compilePosixFixture(job, env);
  if (compile.status !== 0) {
    return { compile, run: null };
  }
  return {
    compile,
    run: runNativeProcess(job.output, job.runArguments, {
      cwd: job.cwd,
      env,
      timeout: job.runTimeout,
    }),
  };
}

function compileMsvcFixture(job, env) {
  const tools = resolveNativeTools({ allowMissing: true });
  if (!tools.vcvars) {
    return failedNativeResult(`MSVC vcvars64.bat 不可用：${tools.failures.join('; ')}`);
  }
  try {
    return runMsvcCompile({
      vcvars: tools.vcvars,
      cwd: job.cwd,
      sources: job.sources,
      includeDirectories: [...job.includeDirectories, ...job.systemIncludeDirectories],
      output: job.output,
      linkLibraries: job.linkLibraries,
      label: job.label,
      env,
      timeout: job.compileTimeout,
      temporaryDirectory: job.cwd,
    });
  } catch (error) {
    return failedNativeResult(error instanceof Error ? error.message : String(error));
  }
}

function compilePosixFixture(job, env) {
  for (const compiler of ['clang++', 'g++', 'c++']) {
    if (runNativeProcess(compiler, ['--version'], { env, timeout: Math.min(job.compileTimeout, DEFAULT_NATIVE_COMMAND_TIMEOUT_MS) }).status !== 0) continue;
    return runNativeProcess(compiler, [
      '-std=c++20', '-Wall', '-Wextra', '-Werror', '-pthread', ...job.sources,
      ...job.includeDirectories.flatMap((directory) => ['-I', directory]),
      // 标准头优先，避免反复探测第三方 9p 路径。
      ...job.systemIncludeDirectories.flatMap((directory) => ['-idirafter', directory]),
      '-o', job.output, ...job.linkLibraries,
    ], { cwd: job.cwd, env, timeout: job.compileTimeout });
  }
  return failedNativeResult('未找到可用 C++20 编译器');
}

function normalizeNativeFixtureJob({
  cwd,
  sources,
  includeDirectories,
  systemIncludeDirectories,
  output,
  linkLibraries,
  runArguments,
  label,
  compileTimeout,
  runTimeout,
}) {
  return {
    cwd: validateNativeFixtureString('cwd', cwd),
    sources: validateNativeFixtureStrings('sources', sources, { minimum: 1 }),
    includeDirectories: validateNativeFixtureStrings('includeDirectories', includeDirectories),
    systemIncludeDirectories: validateNativeFixtureStrings('systemIncludeDirectories', systemIncludeDirectories),
    output: validateNativeFixtureString('output', output),
    linkLibraries: validateNativeFixtureStrings('linkLibraries', linkLibraries),
    runArguments: validateNativeFixtureStrings('runArguments', runArguments),
    label: validateNativeFixtureString('label', label),
    compileTimeout: validateTimeout('compileTimeout', compileTimeout),
    runTimeout: validateTimeout('runTimeout', runTimeout),
  };
}

function validateNativeFixtureStrings(name, values, { minimum = 0 } = {}) {
  if (!Array.isArray(values) || values.length < minimum) {
    throw new Error(`${name} must contain at least ${minimum} fixed argument(s)`);
  }
  return values.map((value) => validateNativeFixtureString(name, value));
}

function validateNativeFixtureString(name, value) {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\u0000')) {
    throw new Error(`${name} must contain non-empty strings without NUL`);
  }
  return value;
}

function validateTemporaryDirectory(value) {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\u0000')) {
    throw new Error('temporaryDirectory must be a non-empty path without NUL');
  }
  return value;
}

function resolveVcvarsTemporaryParent(cwd, temporaryDirectory) {
  return temporaryDirectory === undefined
    ? resolve(validateTemporaryDirectory(cwd), 'temp', 'native')
    : validateTemporaryDirectory(temporaryDirectory);
}

function nativeInitializationEnvironment(env) {
  return Object.keys(env).some((name) => name.toUpperCase() === 'VSCMD_SKIP_SENDTELEMETRY')
    ? env : { ...env, VSCMD_SKIP_SENDTELEMETRY: '1' };
}

function hasNativeSession(env) {
  return Object.keys(env).some((name) => name.toUpperCase() === NATIVE_VCVARS_SESSION_ENV);
}

function validateTimeout(name, value) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive finite millisecond value`);
  }
  return value;
}

function runNativeProcess(executable, argumentsList, { cwd, env, timeout = DEFAULT_NATIVE_COMMAND_TIMEOUT_MS } = {}) {
  const normalizedTimeout = validateTimeout('timeout', timeout);
  if (process.platform === 'linux') {
    return runLinuxNativeProcess(executable, argumentsList, { cwd, env, timeout: normalizedTimeout });
  }
  const result = spawnSync(executable, argumentsList, {
    cwd,
    env,
    encoding: 'utf8',
    shell: false,
    timeout: normalizedTimeout,
    windowsHide: true,
  });
  if (result.error !== undefined) {
    return failedNativeResult(formatNativeFailure(executable, result, normalizedTimeout));
  }
  return result;
}

function runLinuxNativeProcess(executable, argumentsList, { cwd, env, timeout }) {
  const actualEnvironment = env ?? process.env;
  const supervisorEnvironment = { ...actualEnvironment };
  const nodeOptions = Object.hasOwn(supervisorEnvironment, 'NODE_OPTIONS') ? supervisorEnvironment.NODE_OPTIONS : null;
  delete supervisorEnvironment.NODE_OPTIONS;
  const supervisor = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--linux-native-supervisor'], {
    cwd, env: supervisorEnvironment, encoding: 'utf8', shell: false, windowsHide: true,
    input: JSON.stringify({ executable, argumentsList, timeout, nodeOptions }),
    timeout: timeout < 2_147_000_000 ? timeout + 15000 : 0,
    maxBuffer: 3 * POSIX_PROCESS_MAX_BYTES,
  });
  let packet;
  try {
    if (supervisor.error || supervisor.status !== 0) throw new Error('监督进程未完成');
    packet = JSON.parse(supervisor.stdout);
    if (!packet || !Number.isInteger(packet.pid) || typeof packet.stdout !== 'string'
        || typeof packet.stderr !== 'string') throw new Error('监督进程响应无效');
  } catch (error) {
    const cleanup = cleanupLinuxSupervisorGroup(supervisor.stderr);
    return failedNativeResult(`${executable} failed: Linux 监督进程异常，${cleanup ? '已请求回收进程组' : '进程组状态未确认'}：${error.message}`);
  }
  const result = { pid: packet.pid, status: packet.status, signal: packet.signal,
    stdout: Buffer.from(packet.stdout, 'base64').toString('utf8'),
    stderr: Buffer.from(packet.stderr, 'base64').toString('utf8') };
  result.output = [null, result.stdout, result.stderr];
  if (packet.error) {
    result.error = Object.assign(new Error(packet.error.message), { code: packet.error.code });
    return failedNativeResult(formatNativeFailure(executable, result, timeout));
  }
  return result;
}

function cleanupLinuxSupervisorGroup(stderr) {
  const match = /(?:^|\n)OFSL_LINUX_GROUP_V1 (\d+) (\d+)(?:\n|$)/u.exec(stderr ?? '');
  if (!match) return false;
  const pid = Number(match[1]);
  if (!Number.isSafeInteger(pid) || pid <= 1) return false;
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(/\s+/u);
    if (fields[19] !== match[2]) return false;
  } catch { return false; }
  try { process.kill(-pid, 'SIGKILL'); return true; }
  catch (error) { return error.code === 'ESRCH'; }
}

async function superviseLinuxNativeProcess() {
  const request = JSON.parse(readFileSync(0, 'utf8'));
  if (request.internalAnchor === true) {
    runLinuxGroupAnchor(request);
    return;
  }
  const buffers = { stdout: [], stderr: [] };
  const sizes = { stdout: 0, stderr: 0 };
  let child, taskTimer, cleanupTimer, settled = false, failure = null, closed = false;
  let groupStart = null, cleanupStarted = false, targetExit = null, control = '';
  const finish = (status, signal, error = failure) => {
    if (settled) return;
    settled = true;
    clearTimeout(taskTimer); clearTimeout(cleanupTimer);
    child?.stdin?.destroy(); child?.stdout?.destroy(); child?.stderr?.destroy(); child?.stdio?.[3]?.destroy(); child?.unref();
    process.stdout.write(JSON.stringify({ pid: child?.pid ?? 0, status, signal,
      stdout: Buffer.concat(buffers.stdout).toString('base64'),
      stderr: Buffer.concat(buffers.stderr).toString('base64'), error }));
  };
  const failCleanup = () => finish(null, null, { code: 'EPROCESSCLEANUP', message: 'Linux 子进程组清理未确认' });
  const anchorIdentity = () => {
    if (!Number.isInteger(child?.pid) || child.pid <= 1) return null;
    try {
      const stat = readFileSync(`/proc/${child.pid}/stat`, 'utf8');
      const fields = stat.slice(stat.lastIndexOf(')') + 2).split(/\s+/u);
      if (Number(fields[1]) !== process.pid || Number(fields[2]) !== child.pid
          || Number(fields[3]) !== child.pid || !/^\d+$/u.test(fields[19] ?? '')) return null;
      return fields[19];
    } catch { return null; }
  };
  const beginCleanup = () => {
    if (cleanupStarted || settled) return;
    cleanupStarted = true;
    const current = anchorIdentity();
    if (!current || (groupStart !== null && current !== groupStart)) { failCleanup(); return; }
    groupStart ??= current;
    try { process.kill(-child.pid, 'SIGKILL'); }
    catch { failCleanup(); return; }
    cleanupTimer = setTimeout(failCleanup, POSIX_PROCESS_CLEANUP_MS);
  };
  const stop = (code, message) => {
    if (settled) return;
    failure ??= { code, message };
    beginCleanup();
  };
  const append = (name, chunk) => {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    const remaining = POSIX_PROCESS_MAX_BYTES - sizes[name];
    if (remaining > 0) buffers[name].push(bytes.subarray(0, remaining));
    sizes[name] += bytes.length;
    if (sizes[name] > POSIX_PROCESS_MAX_BYTES) stop('ENOBUFS', '子进程输出超过上限');
  };
  try {
    child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--linux-native-supervisor'], {
      env: process.env, shell: false, detached: true, stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
    });
  } catch (error) {
    finish(null, null, { code: error.code ?? 'ESPAWN', message: error.message });
    return;
  }
  child.once('spawn', () => {
    groupStart = anchorIdentity();
    if (!groupStart) { failCleanup(); return; }
    process.stderr.write(`OFSL_LINUX_GROUP_V1 ${child.pid} ${groupStart}\n`);
  });
  child.stdin.on('error', () => stop('ESUPERVISOR', 'Linux 进程组锚点输入失败'));
  child.stdin.end(JSON.stringify({ ...request, internalAnchor: true }));
  child.stdout.on('data', (chunk) => append('stdout', chunk));
  child.stderr.on('data', (chunk) => append('stderr', chunk));
  child.stdio[3].on('data', (chunk) => {
    control += chunk.toString('utf8');
    if (control.length > 16384) { stop('ESUPERVISOR', 'Linux 进程组锚点响应超限'); return; }
    let newline;
    while ((newline = control.indexOf('\n')) !== -1) {
      const line = control.slice(0, newline);
      control = control.slice(newline + 1);
      let message;
      try { message = JSON.parse(line); }
      catch { stop('ESUPERVISOR', 'Linux 进程组锚点响应无效'); return; }
      if (message?.type === 'exit' && !targetExit
          && (Number.isInteger(message.status) || message.status === null)
          && (typeof message.signal === 'string' || message.signal === null)) {
        targetExit = { status: message.status, signal: message.signal };
        beginCleanup();
      } else if (message?.type === 'error' && typeof message.code === 'string' && typeof message.message === 'string') {
        stop(message.code, message.message);
      } else { stop('ESUPERVISOR', 'Linux 进程组锚点响应无效'); }
    }
  });
  child.once('error', (error) => { failure ??= { code: error.code ?? 'ESPAWN', message: error.message }; });
  child.once('close', () => {
    closed = true;
    clearTimeout(taskTimer);
    if (!Number.isInteger(child.pid)) { finish(null, null); return; }
    if (!cleanupStarted) { failCleanup(); return; }
    const confirm = () => {
      if (settled) return;
      try { process.kill(-child.pid, 0); setTimeout(confirm, 25); }
      catch (error) {
        if (error.code === 'ESRCH') finish(targetExit?.status ?? null, targetExit?.signal ?? null);
        else failCleanup();
      }
    };
    confirm();
  });
  const deadline = Date.now() + request.timeout;
  const armTimeout = () => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) stop('ETIMEDOUT', '子进程超时');
    else taskTimer = setTimeout(armTimeout, Math.min(remaining, 2_147_483_647));
  };
  armTimeout();
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
    process.once(signal, () => { if (!closed) stop('EINTERRUPTED', '监督进程收到终止信号'); });
  }
}

function runLinuxGroupAnchor(request) {
  const env = { ...process.env };
  if (request.nodeOptions !== null) env.NODE_OPTIONS = request.nodeOptions;
  // 锚点保持进程组身份，直到监督器确认身份并结束整个进程组。
  setInterval(() => {}, 2_147_483_647);
  const report = (message) => writeSync(3, `${JSON.stringify(message)}\n`);
  const target = spawn(request.executable, request.argumentsList, {
    env, shell: false, stdio: ['ignore', 'inherit', 'inherit'],
  });
  target.once('error', (error) => report({ type: 'error', code: error.code ?? 'ESPAWN', message: error.message }));
  target.once('exit', (status, signal) => report({ type: 'exit', status, signal }));
}

function failedNativeResult(stderr) {
  return { status: 1, stdout: '', stderr, error: null };
}

function formatNativeFailure(label, result, timeout) {
  const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
  const cause = result.error?.code === 'ETIMEDOUT'
    ? `超过 ${timeout}ms 超时`
    : result.error?.message;
  return `${label} failed${cause ? `: ${cause}` : ''}${output ? `\n${output}` : ''}`;
}

function validateMsvcArguments(name, values, { minimum = 0 } = {}) {
  if (!Array.isArray(values) || values.length < minimum) {
    throw new Error(`${name} must contain at least ${minimum} fixed argument(s)`);
  }
  return values.map((value) => {
    if (typeof value !== 'string' || value.length === 0 || /[\u0000\r\n&|<>^]/u.test(value)) {
      throw new Error(`${name} must contain safe fixed argument strings`);
    }
    return value;
  });
}

function quoteCmdArgument(value) {
  return /[\s"]/u.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

if (process.platform === 'linux' && process.argv[1]
    && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
    && process.argv[2] === '--linux-native-supervisor') {
  try { await superviseLinuxNativeProcess(); }
  catch (error) { process.stderr.write(`Linux 监督进程失败：${error.message}\n`); process.exitCode = 1; }
}
