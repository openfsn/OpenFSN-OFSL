import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { delimiter, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { assertWasmArtifactFreshness } from '../../scripts/wasm/wasm-artifact-freshness.mjs';
import { assertWasmSdkBuildSession } from '../framework/wasm-sdk-build-session.mjs';
import { runExecutionWasmSmoke } from './wasm/runtimeSmoke.mjs';
import { resolveRunnerLayout, runnerLayoutArguments } from '../framework/ofslRunnerLayout.mjs';

const root = resolve(import.meta.dirname, '..', '..');
if (isCliEntry()) {
  const args = process.argv.slice(2);
  const adapterArg = args.find((arg) => arg.startsWith('--adapter='));
  await runExecutionRuntime({
    skipBuild: args.includes('--skip-build'),
    skipNativeBuild: args.includes('--skip-native-build'),
    skipWasmBuild: args.includes('--skip-wasm-build'),
    adapters: adapterArg ? adapterArg.slice('--adapter='.length).split(',').filter(Boolean) : undefined,
    log: console.log,
  });
}

export function runExecutionBuildSteps({
  skipBuild = false,
  skipNativeBuild = false,
  skipWasmBuild = false,
  runNative = false,
  runWasm = false,
  outputLayout = null,
  runCommand = (args) => run(process.execPath, args),
  checkWasmFreshness = (moduleName) => assertWasmArtifactFreshness(moduleName, root, {
    ...(outputLayout ? { generatedRoot: outputLayout.paths.generated } : {}),
  }),
} = {}) {
  const layoutArgs = outputLayout ? runnerLayoutArguments(outputLayout.paths) : [];
  if (!skipBuild && runNative && !skipNativeBuild) {
    runCommand(['scripts/native/build-module-native.mjs', '--module', 'execution', ...layoutArgs]);
  }
  if (!skipBuild && runWasm && !skipWasmBuild) {
    runCommand(['scripts/wasm/build-module-wasm.mjs', '--module', 'execution', ...layoutArgs]);
  }
  if (runWasm) checkWasmFreshness('execution');
  if (!skipBuild && (runNative || runWasm)) {
    runCommand(['scripts/sdk/build-sdk.mjs', '--module', 'execution', ...layoutArgs]);
  }
}

export async function runExecutionRuntime({
  skipBuild = false, skipNativeBuild = false, skipWasmBuild = false,
  adapters = ['cpp', 'wasm'], outputLayout = resolveRunnerLayout({ sourceRoot: root }),
  deadline = Date.now() + 30 * 60 * 1000, wasmSdkBuildSession = null,
  tempRoot, log = () => {},
} = {}) {
  assert.ok(deadline > Date.now(), 'Execution 超过全局 deadline');
  if (wasmSdkBuildSession) assertWasmSdkBuildSession(wasmSdkBuildSession,
    { repoRoot: root, outputLayout, moduleName: 'execution' });
  if (adapters.some((adapter) => !['cpp', 'wasm'].includes(adapter))) {
    throw new Error(`未知 execution adapter：${adapters.join(',')}`);
  }
  const runNative = adapters.includes('cpp');
  const runWasm = adapters.includes('wasm');
  const nativeDir = resolve(outputLayout.paths.libraries, 'native/execution');
  const dll = resolve(nativeDir, nativeLibraryName('ofsl_execution'));
  const nativeExecutable = resolve(nativeDir, nativeExecutableName('execution_cpp_test'));
  const execute = (command, args) => run(command, args, {}, {
    deadline, log, captureOutput: Boolean(wasmSdkBuildSession),
  });

  runExecutionBuildSteps({ skipBuild, skipNativeBuild, skipWasmBuild, runNative, runWasm, outputLayout,
    runCommand: (args) => execute(process.execPath, args) });
  const artifacts = runNative ? [dll, nativeExecutable] : [];
  for (const artifact of artifacts) {
    if (!existsSync(artifact)) throw new Error(`缺少 execution runtime 产物：${artifact}`);
  }
  if (runNative) execute(nativeExecutable, []);
  if (runWasm) {
    if (wasmSdkBuildSession) {
      const smoke = await runExecutionWasmSmoke({ outputLayout, deadline, wasmSdkBuildSession, tempRoot, log });
      assert.equal(smoke?.suite, 'WASM_TS_CALLBACK');
      assert.ok(Number.isInteger(smoke?.checks) && smoke.checks >= 13, `WASM_TS_CALLBACK checks 异常: ${smoke?.checks}`);
    } else execute(process.execPath, ['tests/execution/wasm/runtimeSmoke.mjs', ...runnerLayoutArguments(outputLayout.paths)]);
  }
  assert.ok(deadline > Date.now(), 'Execution 超过全局 deadline');
  log('EXECUTION_ACTIVE_SDK runtime=passed');
  return 1;
}

function isCliEntry() {
  return Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

function run(command, args, extraEnv = {}, { deadline, log = console.log, captureOutput = false } = {}) {
  if (deadline !== undefined) assert.ok(deadline > Date.now(), 'Execution 子命令超过全局 deadline');
  const result = spawnSync(command, args, {
    cwd: root,
    env: { ...process.env, ...extraEnv, PATH: process.env.PATH?.split(delimiter).join(delimiter) },
    encoding: 'utf8',
    stdio: captureOutput ? 'pipe' : 'inherit',
    // 同进程 parity 捕获使用 matrix 子进程既有的 16 MiB 上限；独立 CLI 保持继承输出。
    maxBuffer: captureOutput ? 16 * 1024 * 1024 : undefined,
    timeout: deadline === undefined ? undefined : deadline - Date.now(),
    shell: false,
  });
  const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
  if (output) log(output);
  if (result.error) {
    if (output) throw new Error(`${result.error.message}\n${output}`, { cause: result.error });
    throw result.error;
  }
  if (result.status !== 0) throw new Error(`命令失败（${result.status}）：${command} ${args.join(' ')}${output ? `\n${output}` : ''}`);
}

function nativeExecutableName(baseName) {
  return process.platform === 'win32' ? `${baseName}.exe` : baseName;
}

function nativeLibraryName(baseName) {
  if (process.platform === 'win32') return `${baseName}.dll`;
  if (process.platform === 'darwin') return `lib${baseName}.dylib`;
  return `lib${baseName}.so`;
}
