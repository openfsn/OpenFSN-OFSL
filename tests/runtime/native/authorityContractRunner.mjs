// @aiep ofsl-plan-0005-filesystem-original-chain-cross-platform#feature/filesystem-security
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runNativeFixture } from '../../../scripts/native/run-with-vcvars.mjs';
import { resolveEmscriptenToolchain } from '../../../scripts/cmake/resolve-cmake-tools.mjs';
import { runCommandResult } from '../../framework/run-command.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const source = resolve(root, 'tests/runtime/native/authorityContract.cpp');
const sources = [source, ...['ofsn_runtime.cpp', 'ofsn_debug.cpp', 'ofsn_context.cpp', 'ofsn_authority.cpp',
  'ofsn_authority_tokens.cpp', 'ofsn_authority_operations.cpp', 'ofsn_policy.cpp', 'ofsn_policy_database.cpp',
  'ofsn_policy_json.cpp', 'ofsn_policy_model.cpp', 'ofsn_platform_policy.cpp', 'ofsn_policy_host.cpp'].map((name) => resolve(root, 'cpp/runtime', name))];
sources.push(...['filesystem_provider.cpp', 'filesystem_provider_linux.cpp', 'filesystem_provider_windows.cpp', 'filesystem_provider_wasm.cpp']
  .map((name) => resolve(root, 'cpp/pal/filesystem', name)));
const includes = [root, resolve(root, 'cpp/runtime'), resolve(root, 'cpp/c_api')];
const suiteResults = new Map();
const suiteEvidenceParts = ['p49-development-20261023', 'resumed-runtime-efficiency-r9', 'suite'];

export function runAuthorityContractSuite(target) {
  // 仅共享当前测试进程本次新编译后的结果；退出进程即失效，不读取旧产物。
  if (!suiteResults.has(target)) {
    suiteResults.set(target, runAuthorityContract(target, 'authority-policy-suite', {
      suite: true, evidenceParts: suiteEvidenceParts,
    }));
  }
  const result = suiteResults.get(target);
  return { authority: { ...result, run: result.run }, policy: { ...result, run: result.policyRun } };
}

export function runAuthorityContract(target = 'native', phase = 'verification', options = {}) {
  let fixtureSources = options.suite
    ? [resolve(root, 'tests/runtime/native/authorityContractSuite.cpp'), source,
      resolve(root, 'tests/runtime/native/authorizationPolicy.cpp'), ...sources.slice(1)]
    : options.source ? [resolve(root, options.source), ...sources.slice(1)] : sources;
  const evidenceParts = options.evidenceParts ?? ['p49-development-20261023', 'runtime', 'authority-contract'];
  const evidence = resolve(root, 'temp', ...evidenceParts);
  mkdirSync(evidence, { recursive: true });
  writeFileSync(resolve(evidence, 'README.md'), '# RFC0031 Runtime功能测试证据\n\n归属：本轮测试子任务。保留RED/GREEN原始日志；只清理本任务创建的临时构建目录。功能bootstrap不代表宿主认证或OS/Browser隔离通过。\n', 'utf8');
  const tempDir = mkRepoTempDir(root, evidenceParts, `${target}-build`);
  const startedAt = new Date().toISOString();
  const runnerIdentity = readRunnerIdentity();
  let result;
  let preserveFailure = true;
  try {
    if (options.suite && target === 'native' && process.platform !== 'win32') {
      fixtureSources = fixtureSources.map((path) => {
        if (![source, resolve(root, 'tests/runtime/native/authorizationPolicy.cpp')].includes(path)) return path;
        const wrapper = resolve(tempDir, path === source ? 'authority-contract.cpp' : 'authorization-policy.cpp');
        writeFileSync(wrapper, `#define OFSL_RUNTIME_CONTRACT_SUITE 1\n#include ${JSON.stringify(path)}\n`, 'utf8');
        return wrapper;
      });
    }
    const output = resolve(tempDir, target === 'wasm' ? 'authority.cjs'
      : process.platform === 'win32' ? 'authority.exe' : 'authority');
    const runArguments = options.suite ? ['authority'] : [];
    if (target === 'native') {
      result = runNativeFixture({ cwd: tempDir, sources: fixtureSources, includeDirectories: includes,
        output, runArguments,
        env: options.suite && process.platform === 'win32' ? { ...process.env,
          CL: [process.env.CL, '/DOFSL_RUNTIME_CONTRACT_SUITE=1', '/MP4'].filter(Boolean).join(' ') } : process.env,
        linkLibraries: process.platform === 'win32' ? ['bcrypt.lib'] : [],
        label: 'RFC0031 Runtime Native', compileTimeout: options.compileTimeout ?? 180_000 });
    } else if (target === 'wasm') {
      const tools = resolveEmscriptenToolchain();
      const args = ['-std=c++20', '-Wall', '-Wextra', '-Werror', '-fexceptions', ...fixtureSources,
        ...(options.suite ? ['-DOFSL_RUNTIME_CONTRACT_SUITE=1'] : []),
        ...includes.flatMap((directory) => ['-I', directory]), '-sENVIRONMENT=node', '-sEXIT_RUNTIME=1',
        '-sALLOW_MEMORY_GROWTH=1', '-sWASM_ASYNC_COMPILATION=0', '-o', output];
      let command = tools.emxx;
      let compileArgs = args;
      if (process.platform === 'win32' && /\.(?:bat|cmd)$/iu.test(command)) {
        const batch = resolve(tempDir, 'compile-wasm.cmd');
        writeFileSync(batch, ['@echo off', `call "${command}" ${args.map(quote).join(' ')}`,
          'exit /b %errorlevel%', ''].join('\r\n'), 'utf8');
        command = 'cmd.exe';
        compileArgs = ['/d', '/s', '/c', batch];
      }
      const compile = runCommandResult(command, compileArgs, { cwd: tempDir, env: { ...tools.env,
        TEMP: tempDir, TMP: tempDir, TMPDIR: tempDir, EMCC_TEMP_DIR: tempDir },
        timeout: options.compileTimeout ?? 180_000, windowsHide: true });
      const run = compile.status === 0 ? runCommandResult(process.execPath, [output, ...runArguments], {
        cwd: tempDir, timeout: 30_000, windowsHide: true }) : null;
      result = { compile, run };
    } else throw new Error(`未知Runtime测试target：${target}`);
    if (options.suite) {
      result.policyRun = result.compile.status === 0 ? runCommandResult(
        target === 'wasm' ? process.execPath : output,
        target === 'wasm' ? [output, 'policy'] : ['policy'],
        { cwd: tempDir, timeout: 30_000, windowsHide: true }) : null;
    }
    const record = { target, phase, runnerIdentity, parentPid: process.pid, startedAt, finishedAt: new Date().toISOString(),
      sources: fixtureSources, compileConcurrency: options.suite && target === 'native' && process.platform === 'win32' ? 4 : 1,
      compile: processRecord(result.compile), run: result.run && processRecord(result.run),
      ...(options.suite ? { policyRun: result.policyRun && processRecord(result.policyRun) } : {}) };
    const log = resolve(evidence, `${phase}-${target}-${Date.now()}.json`);
    writeFileSync(log, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
    preserveFailure = result.compile.status !== 0 || result.run?.status !== 0
      || (options.suite && result.policyRun?.status !== 0);
    return { ...result, evidence: log };
  } finally {
    if (preserveFailure) {
      writeFileSync(resolve(evidence, 'retained-failure-' + Date.now() + '.json'),
        JSON.stringify({ tempDir, owner: runnerIdentity, reason: '失败或异常，保留本轮原始夹具' }, null, 2) + '\n', 'utf8');
    } else try { cleanupRepoTempDir(root, tempDir); }
    catch (error) {
      if (!['EBUSY', 'EPERM', 'ENOTEMPTY'].includes(error.code)) throw error;
      writeFileSync(resolve(evidence, `${phase}-${target}-retained-${Date.now()}.json`),
        `${JSON.stringify({ tempDir, reason: error.message, owner: runnerIdentity })}\n`, 'utf8');
    }
  }
}

function processRecord(result) {
  return { pid: result.pid ?? null, status: result.status, signal: result.signal ?? null,
    error: result.error?.message ?? null, stdout: result.stdout, stderr: result.stderr,
    reaped: Number.isInteger(result.status) || typeof result.signal === 'string' };
}
function readRunnerIdentity() {
  const base = { pid: process.pid, parentPid: process.ppid, creation: null };
  if (process.platform !== 'win32') return { ...base, creation: new Date(Date.now() - process.uptime() * 1000).toISOString() };
  const result = runCommandResult('powershell.exe', ['-NoProfile', '-Command',
    `Get-CimInstance Win32_Process -Filter 'ProcessId = ${process.pid}' | Select-Object ProcessId,ParentProcessId,CreationDate | ConvertTo-Json -Compress`],
  { cwd: root, timeout: 20_000, windowsHide: true });
  if (result.status !== 0) throw new Error(`无法记录本次Runtime测试进程身份：${result.stderr}`);
  const identity = JSON.parse(result.stdout.trim());
  return { pid: identity.ProcessId, parentPid: identity.ParentProcessId, creation: identity.CreationDate };
}
function quote(value) { return `"${value.replaceAll('"', '""')}"`; }

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = runAuthorityContract(process.argv[2] ?? 'native', process.argv[3] ?? 'verification');
  process.stdout.write(`${JSON.stringify(result)}\n`);
  process.exitCode = result.compile.error || result.compile.status !== 0 ? 2 : (result.run?.status ?? 2);
}
