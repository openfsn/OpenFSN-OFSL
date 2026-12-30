// 测试框架统一持有子进程安全边界，场景脚本只负责组合真实 SDK 行为。
import { randomBytes } from 'node:crypto';
import { rmSync, statSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getSystemErrorMap } from 'node:util';

const jobHelper = join(dirname(fileURLToPath(import.meta.url)), 'windows-command-job.ps1');
const JOB_INITIALIZATION_MS = 30000;
const JOB_CLEANUP_MS = 15000;
const DEFAULT_MAX_BUFFER = 1024 * 1024;
const requiredWindowsEnvironment = ['HOMEDRIVE', 'HOMEPATH', 'LOGONSERVER', 'PATH', 'SYSTEMDRIVE',
  'SYSTEMROOT', 'TEMP', 'USERDOMAIN', 'USERNAME', 'USERPROFILE', 'WINDIR'];

export function runCommand(executable, args, label, options) {
  const result = runCommandResult(executable, args, options);
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
  if (output) console.log(output);
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${label} exit=${result.status}`);
}

export function runCommandResult(executable, args, options = {}) {
  if (options.managedTree) return runWindowsJob(executable, args, options);
  return spawnSync(executable, args, {
    cwd: options.cwd,
    env: options.env,
    encoding: 'utf8',
    shell: false,
    timeout: options.timeout,
    windowsHide: options.windowsHide,
    maxBuffer: options.maxBuffer,
  });
}

function windowsEnvironment(environment) {
  const entries = new Map();
  for (const name of Object.keys(environment).sort()) {
    const value = environment[name];
    if (value === undefined || entries.has(name.toUpperCase())) continue;
    if (name.includes('\0') || String(value).includes('\0')) {
      throw Object.assign(new TypeError('子进程环境变量包含非法字符'), { code: 'ERR_INVALID_ARG_VALUE' });
    }
    entries.set(name.toUpperCase(), [name, String(value)]);
  }
  for (const name of requiredWindowsEnvironment) {
    if ([...entries.values()].some(([key]) => key.split('=', 1)[0].toUpperCase() === name)) continue;
    const actual = Object.keys(process.env).find((key) => key.toUpperCase() === name);
    if (actual && process.env[actual]) entries.set(name, [name, process.env[actual]]);
  }
  return entries;
}

function commandError(executable, args, code, details = {}) {
  const error = new Error(`spawnSync ${executable} ${code}`);
  const errno = [...getSystemErrorMap()].find(([, value]) => value[0] === code)?.[0];
  Object.assign(error, { errno, code, syscall: `spawnSync ${executable}`, path: executable, spawnargs: args }, details);
  return error;
}

function failedCommand(executable, args, code, details = {}) {
  return { pid: 0, output: [null, null, null], stdout: null, stderr: null, status: null, signal: null,
    error: commandError(executable, args, code, details) };
}

function runWindowsJob(executable, args, options) {
  if (process.platform !== 'win32') return failedCommand(executable, args, 'EJOBUNSUPPORTED');
  const requestedCwd = options.cwd instanceof URL ? fileURLToPath(options.cwd) : options.cwd;
  const cwd = resolve(requestedCwd ?? process.cwd());
  const environment = windowsEnvironment(options.env ?? process.env);
  if (environment.has('')) return failedCommand(executable, args, 'EINVAL');
  try { if (!statSync(cwd).isDirectory()) return failedCommand(executable, args, 'ENOENT'); }
  catch { return failedCommand(executable, args, 'ENOENT'); }
  const timeout = options.timeout ?? 0;
  const maxBuffer = options.maxBuffer ?? DEFAULT_MAX_BUFFER;
  if (!Number.isSafeInteger(timeout) || timeout < 0 || typeof maxBuffer !== 'number' || Number.isNaN(maxBuffer) || maxBuffer < 0) {
    throw Object.assign(new RangeError('受管命令的 timeout 或 maxBuffer 超出有效范围'), { code: 'ERR_OUT_OF_RANGE' });
  }
  const unlimitedOutput = maxBuffer === 0 || maxBuffer === Infinity;
  const marker = randomBytes(16);
  const request = { executable, args: args.map(String), cwd,
    environment: [...environment.values()].map(([name, value]) => `${name}=${value}`),
    timeout, maxBuffer: unlimitedOutput || maxBuffer > Number.MAX_SAFE_INTEGER ? '9223372036854775807' : Math.floor(maxBuffer),
    windowsHide: Boolean(options.windowsHide),
    initializationDeadline: Date.now() + JOB_INITIALIZATION_MS, cleanupMs: JOB_CLEANUP_MS,
    marker: marker.toString('base64') };
  const helperEnvironment = { ...process.env };
  for (const name of ['TEMP', 'TMP']) {
    const entry = environment.get(name);
    if (entry) helperEnvironment[name] = entry[1];
  }
  const helper = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', jobHelper], {
    input: Buffer.from(JSON.stringify(request), 'utf8'), encoding: null, windowsHide: true,
    env: helperEnvironment, timeout: timeout ? JOB_INITIALIZATION_MS + timeout + JOB_CLEANUP_MS + 5000 : 0,
    maxBuffer: unlimitedOutput || maxBuffer > Number.MAX_SAFE_INTEGER - 131072 ? 0 : Math.ceil(maxBuffer) + 131072,
  });
  const raw = helper.stdout ?? Buffer.alloc(0);
  const markerStart = raw.length - marker.length;
  if (helper.error || helper.status !== 0 || markerStart < 4 || !raw.subarray(markerStart).equals(marker)) {
    const result = failedCommand(executable, args, 'EJOBSUPERVISOR', {
      phase: 'supervisor', supervisorCode: helper.error?.code ?? helper.status,
    });
    result.stdout = raw.toString('utf8');
    result.stderr = (helper.stderr ?? Buffer.alloc(0)).toString('utf8');
    result.output = [null, result.stdout, result.stderr];
    return result;
  }
  const metaLength = raw.readUInt32LE(markerStart - 4);
  const metaStart = markerStart - 4 - metaLength;
  if (metaStart < 0) return failedCommand(executable, args, 'EJOBSUPERVISOR', { phase: 'protocol' });
  const fields = raw.subarray(metaStart, markerStart - 4).toString('utf8').split('|');
  if (fields.length !== 5) return failedCommand(executable, args, 'EJOBSUPERVISOR', { phase: 'protocol' });
  const [pidText, statusText, failure, phase, nativeText] = fields;
  const pid = Number(pidText);
  const nativeCode = Number(nativeText);
  const stdout = raw.subarray(0, metaStart).toString('utf8');
  const stderr = (helper.stderr ?? Buffer.alloc(0)).toString('utf8');
  const result = { pid, output: [null, stdout, stderr], stdout, stderr,
    status: failure ? null : Number(statusText), signal: null };
  if (failure) {
    const codes = { TIMEOUT: 'ETIMEDOUT', BUFFER: 'ENOBUFS', CLEANUP: 'EJOBCLEANUP',
      INITIALIZATION: 'EJOBINIT', SETUP: 'EJOBSETUP', SUPERVISOR: 'EJOBSUPERVISOR',
      SPAWN: [2, 3, 267].includes(nativeCode) ? 'ENOENT' : nativeCode === 5 ? 'EACCES' : 'EJOBSPAWN' };
    const code = codes[failure] ?? 'EJOBSUPERVISOR';
    result.error = commandError(executable, args, code, { phase, nativeCode });
    if (failure === 'TIMEOUT' || failure === 'BUFFER') result.signal = 'SIGTERM';
    if (!pid && failure === 'SPAWN') Object.assign(result, { output: [null, null, null], stdout: null, stderr: null });
  }
  return result;
}

export function cleanupAfterNativeUnload({ tempDir, cwd, defer }) {
  if (!defer || process.platform !== 'win32') {
    rmSync(tempDir, { recursive: true, force: true });
    return;
  }
  const cleanupSource = [
    "import { rmSync } from 'node:fs';",
    "setTimeout(() => rmSync(process.argv[1], { recursive: true, force: true }), 250);",
  ].join('\n');
  const child = spawn(process.execPath, ['--input-type=module', '-e', cleanupSource, tempDir], {
    cwd,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    shell: false,
  });
  child.unref();
}
