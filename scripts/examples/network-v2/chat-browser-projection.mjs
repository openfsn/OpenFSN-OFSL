import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ChatProcessBlockedError,
  ChatProcessContractError,
  runSingleJsonProcess,
} from './chat-process-lifecycle.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const browserRunnerPath = path.resolve(root, 'tests/browser/checkNetworkV2Chat.mjs');
const browserProjectionOverallTimeoutMs = 60_000;

export async function runBrowserProjection(options, vector, ready, broadcastReceiverVector) {
  const args = [
    browserRunnerPath,
    '--release-version', options.releaseVersion,
    '--browser', options.browser,
    '--http-endpoint', ready.httpEndpoint,
    '--ws-endpoint', ready.wsEndpoint,
    '--vector-id', vector.id,
    '--vector-json', JSON.stringify({ cases: [vector] }),
    '--ci-json',
  ];
  if (broadcastReceiverVector) {
    args.push('--broadcast-receiver-vector-json', JSON.stringify(broadcastReceiverVector));
  }
  const timeoutMs = Math.max(
    browserProjectionOverallTimeoutMs,
    (vector.timeoutMs ?? 10_000) * 2 + 15_000,
  );
  const execution = await runSingleJsonProcess(process.execPath, args, root, {
    label: `browser ${options.browser} ${vector.id}`,
    timeoutMs,
    outputGraceMs: 1_000,
    stopTimeoutMs: 1_000,
  });
  if (execution.timedOut) {
    throw new ChatProcessBlockedError(`browser ${options.browser} ${vector.id} 超过 overall timeout ${timeoutMs}ms`);
  }
  if (!execution.output) {
    throw new ChatProcessContractError(
      `browser ${options.browser} ${vector.id} 未输出最终 JSON：${execution.execution?.stderr || '无 stderr'}`,
    );
  }
  return {
    ...execution.output,
    lifecycle: {
      timeoutMs,
      forcedKillAfterOutput: execution.forcedKillAfterOutput,
      exit: execution.execution?.code ?? null,
      signal: execution.execution?.signal ?? null,
      stderr: execution.execution?.stderr || undefined,
    },
  };
}
