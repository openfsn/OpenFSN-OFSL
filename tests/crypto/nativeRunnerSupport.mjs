import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { resolveOfslLayoutPath } from '../../scripts/lib/ofsl-output-layout.mjs';
import { getOfslNativeLibraryPlan } from '../../scripts/lib/ofsl-package-plan.mjs';
import { nativeBinaryArtifactSpecs } from '../../scripts/native/native-artifact-specs.mjs';
import { parseRunnerLayoutOptions } from '../framework/ofslRunnerLayout.mjs';

const MAX_CAPTURE_CHARS = 4000;
const MAX_BUFFER_BYTES = 2 * 1024 * 1024;

export const nativeRunnerTimeouts = Object.freeze({
  build: 15 * 60 * 1000,
  baseline: 120 * 1000,
  demo: 120 * 1000,
});

export function parseNativeRunnerArgs(args) {
  const supported = new Set(['--force', '--run-only']);
  const layoutValues = parseRunnerLayoutOptions(args);
  const layoutOptions = new Set(Object.keys(layoutValues));
  const unknown = [];
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (supported.has(argument)) continue;
    const option = argument.includes('=') ? argument.slice(0, argument.indexOf('=')) : argument;
    if (layoutOptions.has(option)) {
      if (!argument.includes('=')) index += 1;
      continue;
    }
    unknown.push(argument);
  }
  if (unknown.length > 0) throw new Error(`不支持的 Native 测试参数：${unknown.join(', ')}`);
  return Object.freeze({
    force: args.includes('--force'),
    runOnly: args.includes('--run-only'),
  });
}

export const CRYPTO_CORE_NATIVE_UNITS = Object.freeze([
  'crypto_primitives',
  'crypto_symmetric',
  'crypto_asymmetric',
  'crypto_stream',
]);

export function resolveCryptoNativeArtifacts({ layout, packagePlan, platform = process.platform, arch = process.arch,
  staticLinkClosure = null } = {}) {
  const libraries = getOfslNativeLibraryPlan(packagePlan, CRYPTO_CORE_NATIVE_UNITS.map((unit) => `unit:${unit}`));
  const nativeRoot = resolve(layout.paths.libraries, 'native');
  const primDir = resolve(nativeRoot, 'crypto_primitives');
  const exeSuffix = platform === 'win32' ? '.exe' : '';
  const unitArtifacts = CRYPTO_CORE_NATIVE_UNITS.flatMap((unit) => {
    const library = libraries.find((item) => item.units.includes(unit));
    if (!library) throw new Error(`Native 包计划没有 ${unit} 所属库`);
    const unitClosure = typeof staticLinkClosure === 'function'
      ? staticLinkClosure(unit, library)
      : staticLinkClosure;
    return nativeBinaryArtifactSpecs({ unit, library, platform, arch, nativeRoot, staticLinkClosure: unitClosure })
      .map((spec) => resolveOfslLayoutPath(layout, spec.path));
  });
  return [
    resolve(primDir, `crypto_primitives_baseline_test${exeSuffix}`),
    resolve(primDir, `ofsl_crypto_primitives_demo${exeSuffix}`),
    ...new Set(unitArtifacts),
  ];
}

export function runNativePlan({ flags, build, artifacts, resourceArtifact, runProcess, exists = existsSync }) {
  if (!flags.runOnly) build(flags.force);
  const resolvedArtifacts = typeof artifacts === 'function' ? artifacts() : artifacts;
  assertNativeArtifacts(resourceArtifact ? [...new Set([...resolvedArtifacts, resourceArtifact])] : resolvedArtifacts, exists);
  if (resolvedArtifacts.length < 2) throw new Error('Native 测试至少需要 Core baseline 与 demo 两个产物');
  return {
    baseline: runProcess(resolvedArtifacts[0], [], 'baseline'),
    demo: runProcess(resolvedArtifacts[1], ['--ci'], 'demo'),
    ...(resourceArtifact ? { resource: runProcess(resourceArtifact, [], 'baseline') } : {}),
  };
}

export function assertNativeArtifacts(artifacts, exists = existsSync) {
  const missing = artifacts.filter((path) => !exists(path));
  if (missing.length > 0) throw new Error(`缺少 active Native 产物：${missing.join(', ')}`);
}

export class NativeCommandError extends Error {
  constructor(diagnostic) {
    super(`Native 子进程失败：${JSON.stringify(diagnostic)}`);
    this.name = 'NativeCommandError';
    this.diagnostic = diagnostic;
  }
}

export function runNativeCommand(command, args, phase, {
  cwd,
  timeoutMs,
  spawn = spawnSync,
} = {}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError(`Native 子进程必须配置正整数 timeout：${phase}`);
  }
  const killSignal = 'SIGTERM';
  let result;
  try {
    result = spawn(command, args, {
      cwd,
      encoding: 'utf8',
      shell: false,
      timeout: timeoutMs,
      killSignal,
      maxBuffer: MAX_BUFFER_BYTES,
    });
  } catch (error) {
    result = { status: null, signal: null, error, stdout: '', stderr: '' };
  }

  const timedOut = result.error?.code === 'ETIMEDOUT';
  const diagnostic = {
    phase,
    command,
    args,
    exitCode: result.status ?? null,
    signal: result.signal ?? null,
    timeout: timedOut,
    timeoutMs,
    stdout: boundedText(result.stdout),
    stderr: boundedText(result.stderr),
    error: result.error
      ? { code: result.error.code ?? null, message: boundedText(result.error.message, 1000) }
      : null,
  };
  if (result.error || result.status !== 0) throw new NativeCommandError(diagnostic);
  return result.stdout ?? '';
}

function boundedText(value, limit = MAX_CAPTURE_CHARS) {
  const text = String(value ?? '');
  if (text.length <= limit) return text;
  return `[前部省略，共 ${text.length} 字符]\n${text.slice(-limit)}`;
}
