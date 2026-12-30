import { existsSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';

const readySchemaVersion = 'ofsl-network-chat-ready@1';
const maximumOutputBytes = 16 * 1024 * 1024;
const stopPromises = new WeakMap();

export class ChatProcessContractError extends Error {}
export class ChatProcessBlockedError extends Error {}

function appendOutput(current, chunk) {
  if (current.length >= maximumOutputBytes) return current;
  const remaining = maximumOutputBytes - current.length;
  return current + chunk.toString('utf8').slice(0, remaining);
}

export function startProcess(command, args, cwd) {
  const child = spawn(command, args, {
    cwd,
    windowsHide: true,
    shell: false,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { stdout = appendOutput(stdout, chunk); });
  child.stderr.on('data', (chunk) => { stderr = appendOutput(stderr, chunk); });
  const exited = new Promise((resolvePromise) => child.once('close', (code, signal) => resolvePromise({ code, signal, stdout, stderr })));
  return { child, exited, get stdout() { return stdout; }, get stderr() { return stderr; } };
}

export function delay(milliseconds) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
}

function endpointPort(value, protocol) {
  let endpoint;
  try {
    endpoint = new URL(value);
  } catch {
    return null;
  }
  if (endpoint.protocol !== protocol || endpoint.hostname !== '127.0.0.1' || !/^\d+$/u.test(endpoint.port)) return null;
  const port = Number(endpoint.port);
  return port >= 1 && port <= 65535 ? port : null;
}

export function validateReadyReceipt(receipt, vectorId, vectorDigest) {
  const httpPort = endpointPort(receipt?.httpEndpoint, 'http:');
  const wsPort = endpointPort(receipt?.wsEndpoint, 'ws:');
  if (receipt?.schemaVersion !== readySchemaVersion
    || receipt.vectorId !== vectorId
    || receipt.vectorDigest !== vectorDigest
    || httpPort === null
    || wsPort === null
    || httpPort === wsPort
    || receipt.provider !== 'ofsl-native') {
    throw new ChatProcessContractError('ready-file 字段或双 listener endpoint 不符合契约');
  }
  return receipt;
}

export function readReadyReceipt(readyFile, vectorId, vectorDigest) {
  if (!existsSync(readyFile)) return null;
  let receipt;
  try {
    receipt = JSON.parse(readFileSync(readyFile, 'utf8'));
  } catch (error) {
    throw new ChatProcessContractError(`ready-file 不是有效 JSON：${error instanceof Error ? error.message : String(error)}`);
  }
  return validateReadyReceipt(receipt, vectorId, vectorDigest);
}

export async function waitForReady(processHandle, readyFile, vectorId, vectorDigest, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const receipt = readReadyReceipt(readyFile, vectorId, vectorDigest);
    if (receipt) return receipt;
    const state = await Promise.race([
      processHandle.exited.then((result) => ({ exited: result })),
      delay(50).then(() => null),
    ]);
    if (state?.exited) {
      const Failure = state.exited.code === 3 ? ChatProcessBlockedError : ChatProcessContractError;
      throw new Failure(`Native Server 在 ready 前退出：${state.exited.stderr || state.exited.code}`);
    }
  }
  throw new ChatProcessContractError(`等待 ready-file 超时：${readyFile}`);
}

async function stopProcessOnce(processHandle, { timeoutMs = 5_000 } = {}) {
  if (!processHandle) return null;
  if (processHandle.child.exitCode !== null) return { ...(await processHandle.exited), forcedKill: false };
  const stdin = processHandle.child.stdin;
  if (stdin && stdin.writable !== false && !stdin.writableEnded && !stdin.destroyed && !stdin.closed) {
    try { stdin.write('STOP\n', () => undefined); } catch {}
  }
  const exited = await Promise.race([processHandle.exited, delay(timeoutMs).then(() => null)]);
  if (exited) return { ...exited, forcedKill: false };
  processHandle.child.kill();
  return { ...(await processHandle.exited), forcedKill: true };
}

export function stopProcess(processHandle, options = {}) {
  if (!processHandle) return Promise.resolve(null);
  const existing = stopPromises.get(processHandle);
  if (existing) return existing;
  const promise = stopProcessOnce(processHandle, options);
  stopPromises.set(processHandle, promise);
  return promise;
}

export async function runSingleJsonProcess(command, args, cwd, options = {}) {
  const {
    label = 'JSON 子进程',
    timeoutMs = 60_000,
    outputGraceMs = 250,
    stopTimeoutMs = 250,
  } = options;
  const processHandle = startProcess(command, args, cwd);
  const deadline = Date.now() + timeoutMs;
  let output = null;
  let execution = null;

  while (Date.now() < deadline) {
    if (/\r?\n/u.test(processHandle.stdout)) {
      output = parseSingleJson(processHandle.stdout, label);
      break;
    }
    const state = await Promise.race([
      processHandle.exited.then((result) => ({ result })),
      delay(10).then(() => null),
    ]);
    if (state?.result) {
      execution = { ...state.result, forcedKill: false };
      output = execution.stdout.trim() ? parseSingleJson(execution.stdout, label) : null;
      return { output, execution, timedOut: false, forcedKillAfterOutput: false };
    }
  }

  if (output !== null) {
    execution = await Promise.race([
      processHandle.exited.then((result) => ({ ...result, forcedKill: false })),
      delay(outputGraceMs).then(() => null),
    ]);
    if (execution) return { output, execution, timedOut: false, forcedKillAfterOutput: false };
    execution = await stopProcess(processHandle, { timeoutMs: stopTimeoutMs });
    return { output, execution, timedOut: false, forcedKillAfterOutput: execution?.forcedKill === true };
  }

  execution = await stopProcess(processHandle, { timeoutMs: stopTimeoutMs });
  return { output: null, execution, timedOut: true, forcedKillAfterOutput: false };
}

export function parseSingleJson(text, label) {
  const lines = text.trim().split(/\r?\n/u).filter(Boolean);
  if (lines.length !== 1) throw new ChatProcessContractError(`${label} stdout 必须只有一个最终 JSON`);
  try {
    return JSON.parse(lines[0]);
  } catch (error) {
    throw new ChatProcessContractError(`${label} stdout 最后一行不是 JSON：${error instanceof Error ? error.message : String(error)}`);
  }
}
