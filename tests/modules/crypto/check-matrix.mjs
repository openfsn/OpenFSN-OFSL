// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// Crypto 组合矩阵编排入口：按 modules.json sdkCompositions.crypto 依次执行拆分后的核心加密单元矩阵。
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadModulesRegistry } from '../../../scripts/generator/load-sdk-targets.mjs';
import { createOfslOutputLayoutEnvironment, resolveOfslLayoutPath } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { parseMatrixCli } from '../../framework/matrix-runner.mjs';
import { resolveRunnerLayout, runnerLayoutArguments } from '../../framework/ofslRunnerLayout.mjs';
import { runTestProcess } from '../../framework/run-test-process.mjs';

const moduleDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(moduleDir, '../../..');
const UNIT_TIMEOUT_MS = 30 * 60 * 1000;

export async function runCryptoCompositionMatrix(argv = process.argv.slice(2)) {
  const registry = loadModulesRegistry();
  const composition = registry.sdkCompositions?.crypto;
  assert.ok(composition, 'modules.json 必须登记 sdkCompositions.crypto');
  const units = composition.contractUnits;
  assert.ok(Array.isArray(units) && units.length > 0, 'sdkCompositions.crypto.contractUnits 不得为空');

  const { flags } = parseMatrixCli(argv);
  const outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot, args: argv });
  const layoutEnv = createOfslOutputLayoutEnvironment(outputLayout);
  const layoutArgs = runnerLayoutArguments(outputLayout.paths);
  const forwardedArgs = stripBuildAndLayoutArgs(argv);

  const adapter = flags.adapter ? String(flags.adapter) : null;
  if (flags.build) {
    if (!adapter || adapter === 'wasm') {
      runStep(
        ['scripts/wasm/build-module-wasm.mjs', '--modules', units.join(','), ...layoutArgs],
        'crypto composition wasm build',
        layoutEnv,
      );
    }
    if (!adapter || adapter === 'cpp') {
      runStep(
        ['scripts/native/build-module-native.mjs', '--modules', units.join(','), ...layoutArgs],
        'crypto composition native build',
        layoutEnv,
      );
    }
  } else if (!adapter || adapter === 'cpp') {
    // 复用既有 Native 构建时，若组合中新增单元尚未生成测试驱动则按需增量补建，避免跳过或阻塞矩阵验证。
    const exeSuffix = process.platform === 'win32' ? '.exe' : '';
    const missingNativeUnits = units.filter(
      (unit) => !existsSync(resolveOfslLayoutPath(outputLayout, `build/native/${unit}/${unit}_cpp_test${exeSuffix}`)),
    );
    if (missingNativeUnits.length > 0) {
      // 传入完整 crypto 组合单元集合以命中预生成 permission-catalog/crypto.json，避免与非组合子集 native-runtime.json 冲突。
      runStep(
        ['scripts/native/build-module-native.mjs', '--modules', units.join(','), ...layoutArgs],
        `crypto composition native build missing=${missingNativeUnits.join(',')}`,
        layoutEnv,
      );
    }
  }

  for (const unit of units) {
    runStep(
      ['tests/framework/matrix-runner.mjs', unit, ...forwardedArgs, ...layoutArgs],
      `crypto matrix unit=${unit}`,
      layoutEnv,
    );
  }
  console.log(`[OFSL crypto composition matrix] units=${units.join(',')} status=passed`);
}

function stripBuildAndLayoutArgs(argv) {
  const pairOptions = new Set(['--output-root', '--mode', '--candidate-id', '--output-target']);
  const out = [];
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--build') continue;
    const eq = argument.indexOf('=');
    const option = eq < 0 ? argument : argument.slice(0, eq);
    if (pairOptions.has(option)) {
      if (eq < 0) index += 1;
      continue;
    }
    if (argument.startsWith('--')) out.push(argument);
  }
  return out;
}

function runStep(args, label, env) {
  const result = runTestProcess(process.execPath, args, {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    timeout: UNIT_TIMEOUT_MS,
    env,
  });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
  if (output) console.log(output);
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${label} exit=${result.status}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runCryptoCompositionMatrix();
}
