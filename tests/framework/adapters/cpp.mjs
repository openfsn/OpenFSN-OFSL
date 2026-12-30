// C++ SDK 薄 Adapter：子进程调 crypto_cpp_test --matrix（JSON 行协议），禁止内含算法。
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSdkTargetsRegistry } from '../../../scripts/generator/load-sdk-targets.mjs';
import { createPersistentSubprocessJsonInvoker, spawnSubprocessJsonInvoke } from './subprocess-json.mjs';
import { prepareFilesystemProviderEnv } from '../filesystem-provider-root.mjs';
import { scenarioMethodName } from '../ofstd-stateful-kat.mjs';
import { normalizeJsonMatrixValue } from '../json-matrix-value.mjs';
import { resolveOfslOutputLayoutBinding, resolveOfslLayoutPath } from '../../../scripts/lib/ofsl-output-layout.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '../../..');
const isWindows = process.platform === 'win32';
const exeSuffix = isWindows ? '.exe' : '';

/**
 * @param {import('../adapter-context.mjs').AdapterContext} ctx
 */
export async function createAdapter(ctx) {
  const moduleName = ctx.module;
  const layout = ctx.outputLayout ?? resolveOfslOutputLayoutBinding({
    sourceRoot: repoRoot,
    args: process.argv.slice(2),
    environment: process.env,
  });
  const target = loadSdkTargetsRegistry().targets?.find((entry) => entry.matrixAdapter === 'cpp');
  const adapterCfg = ctx.manifest.adapters?.cpp ?? {};
  const exeRel = adapterCfg.executable ?? `build/native/${moduleName}/${moduleName}_cpp_test${exeSuffix}`;
  const exePath = adapterCfg.executable
    ? resolve(repoRoot, exeRel)
    : resolveOfslLayoutPath(layout, exeRel);

  if (!existsSync(exePath)) {
    throw new Error(`C++ matrix 驱动不存在: ${exePath}；请先 --build 或 npm run build:native`);
  }

  const subprocessArgs = ['--matrix'];
  const subprocessBase = {
    executable: exePath,
    args: subprocessArgs,
    cwd: repoRoot,
    moduleName,
    label: 'cpp matrix',
    security: target?.security,
    env: {
      ...process.env,
      ...prepareFilesystemProviderEnv(ctx),
    },
  };

  /** @type {ReturnType<typeof createPersistentSubprocessJsonInvoker> | null} */
  let persistentInvoker = null;
  if (ctx.manifest.sequential || ctx.persistentSequence === true) {
    persistentInvoker = createPersistentSubprocessJsonInvoker({
      ...subprocessBase,
      deadline: ctx.deadline,
      startupReady: adapterCfg.startupReady === true,
    });
  }

  return {
    async invoke(method, args, vector = {}) {
      const invokedMethod = scenarioMethodName(vector?.scenario, method);
      let result;
      if (vector?.provider) {
        result = spawnSubprocessJsonInvoke({
          ...subprocessBase,
          timeout: Number.isFinite(ctx.deadline) ? Math.max(1, ctx.deadline - Date.now()) : undefined,
          env: {
            ...process.env,
            ...prepareFilesystemProviderEnv(ctx, vector),
          },
          method: invokedMethod,
          inputBytes: args,
          vector,
        });
      } else if (persistentInvoker) {
        result = await persistentInvoker.invoke(invokedMethod, args, vector);
      } else {
        result = spawnSubprocessJsonInvoke({
          ...subprocessBase,
          method: invokedMethod,
          inputBytes: args,
          vector,
          timeout: Number.isFinite(ctx.deadline) ? Math.max(1, ctx.deadline - Date.now()) : undefined,
        });
      }
      return vector?.expect && 'json' in vector.expect
        ? normalizeJsonMatrixValue(result, vector.expect.json)
        : result;
    },
    _exePath: exePath,
    _persistentInvoker: persistentInvoker,
  };
}

/** @param {Awaited<ReturnType<typeof createAdapter>>} handle */
export async function destroyAdapter(handle) {
  if (handle?._persistentInvoker) {
    await handle._persistentInvoker.close();
  }
}
