import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { validateMaterializationRoots } from '../../../scripts/fs/materialization-roots.mjs';
import { createOfslOutputLayoutEnvironment } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { resolveRunnerLayout, runnerLayoutArguments } from '../../framework/ofslRunnerLayout.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const execFileAsync = promisify(execFile);
const steps = [
  {
    name: 'typed-public-surface',
    script: 'tests/ofstd/v2/check-ofstd-binding-surface.mjs',
    kind: 'contract',
    timeout: 60_000,
  },
  {
    name: 'ts-sdk-wasm-parity',
    script: 'tests/ofstd/wasm/check-parity.mjs',
    args: ['--build'],
    kind: 'shared-vectors',
    timeout: 1_800_000,
  },
  {
    name: 'cpp-sdk-native-core',
    script: 'tests/ofstd/v2/check-cpp-sdk-bindings.mjs',
    kind: 'native-binding',
    timeout: 300_000,
  },
];

export function normalizeToolchainEnvironment(environment = process.env) {
  // 双GLOBAL未使用受管工具根，但下游仍需规范后的逻辑路径。
  const usesGlobalToolchains = environment.OPENFSN_TYPESCRIPT_SOURCE === 'GLOBAL'
    && environment.OPENFSN_EMSCRIPTEN_SOURCE === 'GLOBAL';
  for (const name of [
    'EMSDK',
    'EMCC',
    'EMXX',
    'OPENFSN_TYPESCRIPT_ROOT',
    'OPENFSN_TYPESCRIPT_TSC',
    'OPENFSN_MANAGED_TOOLS_ROOT',
    'OPENFSN_SOURCE_REPO_ROOT',
  ]) {
    const configured = environment[name];
    if (!configured) continue;
    const absolute = isAbsolute(configured) ? configured : resolve(repoRoot, configured);
    const mustExist = name !== 'OPENFSN_MANAGED_TOOLS_ROOT' || !usesGlobalToolchains;
    if (mustExist && !existsSync(absolute)) throw new Error(`${name} 路径不存在：${absolute}`);
    environment[name] = absolute;
  }
}

if (isMain(import.meta.url)) await main(process.argv.slice(2));

export function parseOfstdBindingsArgs(args) {
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (['--output-root', '--mode', '--candidate-id'].includes(argument)) {
      assert.ok(args[index + 1] && !args[index + 1].startsWith('--'), `${argument} 必须带值`);
      index += 1;
      continue;
    }
    if (['--output-root=', '--mode=', '--candidate-id='].some((prefix) => argument.startsWith(prefix))) {
      assert.ok(argument.slice(argument.indexOf('=') + 1), `${argument.slice(0, argument.indexOf('='))} 必须带值`);
      continue;
    }
    assert.fail(`未知参数：${argument}`);
  }
  const outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot, args });
  return { outputRoot: outputLayout.paths.outputBaseRoot, outputLayout };
}

async function main(args) {
  try {
    const options = parseOfstdBindingsArgs(args);
    validateMaterializationRoots(options.outputRoot, repoRoot);
    const receipt = await runOfstdBindings({
      outputRoot: options.outputRoot,
      outputLayout: options.outputLayout,
    });
    console.log(JSON.stringify(receipt, null, 2));
    if (receipt.failures.length > 0) {
      const failurePath = resolve(options.outputRoot, 'temp/ofstd/v2-bindings/ofstd-bindings-failure.json');
      mkdirSync(dirname(failurePath), { recursive: true });
      writeFileSync(failurePath, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
      console.error(`OFSTD bindings RED failure receipt: ${failurePath}`);
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    process.exitCode = 1;
  }
}

export async function runOfstdBindings({ outputRoot = repoRoot, outputLayout: suppliedLayout = null } = {}) {
  const outputLayout = suppliedLayout ?? resolveRunnerLayout({
    sourceRoot: repoRoot,
    args: outputRoot === repoRoot ? [] : ['--output-root', resolve(repoRoot, outputRoot)],
  });
  outputRoot = outputLayout.paths.outputBaseRoot;
  validateMaterializationRoots(outputRoot, repoRoot);
  normalizeToolchainEnvironment();
  const registry = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/registry/modules.json'), 'utf8'));
  const composition = registry.sdkCompositions.ofstd;
  const activeUnits = composition.contractUnits;
  const activeTargets = composition.sdkTargets;
  // WHY：Bindings 门禁从 registry/IDL 机械计算公开面，避免另存一份易漂移的方法清单。
  const publicMethods = activeUnits.reduce((count, unit) => {
    const profile = registry.modules[unit];
    const idl = JSON.parse(readFileSync(resolve(repoRoot, profile.idl), 'utf8'));
    return count + Object.values(idl.services?.[profile.sdkSurface]?.functions ?? {})
      .filter((fn) => fn.action !== 'delete').length;
  }, 0);
  const collectionsIdl = JSON.parse(readFileSync(resolve(repoRoot, registry.modules.collections.idl), 'utf8'));
  const collectionCarriers = Object.entries(collectionsIdl.types)
    .filter(([, type]) => type.kind === 'struct' || type.kind === 'resource')
    .map(([name]) => name);
  // parity 完成官方双轨构建后，binding driver 串行消费同输出根的 Native 静态库。
  const results = await runOfstdBindingSteps((step) => runStep(step, outputLayout));
  const failures = results.filter((step) => !step.passed);
  const receipt = {
    schemaVersion: 'ofsl-ofstd-bindings-receipt-v2',
    stage: 'ofstd-bindings',
    activeUnits,
    activeTargets,
    coverage: {
      publicMethods,
      collections: collectionCarriers,
      nativePath: 'C++ SDK -> C ABI -> Core',
      wasmPath: 'TS SDK -> WASM -> C ABI -> Core',
      sharedVectorParity: true,
    },
    steps: results,
    firstFailure: failures[0] ?? null,
    failures,
    greenClaim: failures.length === 0 ? 'OFSTD bindings focused GREEN' : null,
  };
  return receipt;
}

export async function runOfstdBindingSteps(stepRunner = runStep) {
  const results = [];
  for (const step of steps) results.push(await stepRunner(step));
  return results;
}

async function runStep(step, outputLayout) {
  const startedAt = Date.now();
  try {
    const result = await execFileAsync(process.execPath, [
      resolve(repoRoot, step.script),
      ...(step.args ?? []),
      ...runnerLayoutArguments(outputLayout.paths),
    ], {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: step.timeout,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
      env: createOfslOutputLayoutEnvironment(outputLayout),
    });
    return createStepResult(step, startedAt, 0, {
      stdout: result.stdout,
      stderr: result.stderr,
    });
  } catch (error) {
    const status = Number.isInteger(error?.code) ? error.code : 1;
    return createStepResult(step, startedAt, status, {
      stdout: error?.stdout,
      stderr: error?.stderr,
      error: error?.message,
    });
  }
}

export function createStepResult(step, startedAt, status, { stdout, stderr, error = null }) {
  return {
    step: step.name,
    kind: step.kind,
    durationMs: Date.now() - startedAt,
    status,
    passed: status === 0 && !/(?:^\s*#\s*skipped\s+[1-9]\d*|^.*#\s*SKIP\b)/mu.test(`${textOutput(stdout)}\n${textOutput(stderr)}`),
    stdout: textOutput(stdout),
    stderr: textOutput(stderr),
    error: error === null ? null : textOutput(error),
  };
}

function textOutput(value) {
  if (typeof value === 'string') return value;
  if (Buffer.isBuffer(value)) return value.toString('utf8');
  return value == null ? '' : String(value);
}

function isMain(moduleUrl) {
  return process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(moduleUrl);
}
