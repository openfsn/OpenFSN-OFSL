// 子进程 JSON 行协议基类：spawn + stdin 一行 JSON + stdout 末行 JSON 响应；供 cpp/php/java/python 薄 adapter 复用。
import { spawn, spawnSync } from 'node:child_process';
import { TextDecoder } from 'node:util';
import { randomBytes } from 'node:crypto';
import {
  TYPED_ARGS_KIND,
  bytesToHex,
  decodeTypedValue,
  hexToBytes,
  isTypedArgsInput,
} from '../decode-input.mjs';
import { resolveFilesystemPermissionPayload } from '../filesystem-permission-context.mjs';

const DEFAULT_MAX_BUFFER = 16 * 1024 * 1024;
const DEFAULT_CLOSE_DEADLINE = 5000;
const DEFAULT_STARTUP_READY_DEADLINE = 15000;
// 父侧无法证明 persistent child 的 read-end EOF；无显式 deadline 时只能用有界请求超时 fail-closed。
const DEFAULT_PERSISTENT_REQUEST_DEADLINE = 500;
const CLEANUP_KILL_GRACE = 1000;
const MAX_FAILURE_DIAGNOSTIC_CHARS = 4096;
const JSON_LINE_PROTOCOL_V2 = 'ofsl.matrix.jsonLine.v2';
const STARTUP_READY_PROTOCOL = 'ofsl.matrix.startupReady';
const JSON_LINE_TYPED_TAGS = Object.freeze(['$ofslU64', '$ofslI64', '$ofslBytesHex']);

class SubprocessBusinessError extends Error {
  constructor(details, moduleName) {
    super(details.message ?? details.name);
    this.code = details.code;
    this.name = details.name;
    this.module = details.module ?? moduleName;
    this.details = details;
  }
}

/**
 * 向子进程发送 JSON 行请求并解析响应为 Uint8Array 或结构化错误。
 * @param {{
 *   executable: string,
 *   args?: string[],
 *   method: string,
 *   inputBytes: Uint8Array | Record<string, unknown>,
 *   cwd: string,
 *   moduleName: string,
 *   label?: string,
 *   security?: { subprocessNoShell?: boolean, maxSubprocessBuffer?: number },
 *   env?: NodeJS.ProcessEnv,
 *   timeout?: number,
 *   vector?: Record<string, unknown>,
 * }} options
 * @returns {Uint8Array}
 */
export function spawnSubprocessJsonInvoke(options) {
  const {
    executable,
    args = [],
    method,
    inputBytes,
    cwd,
    moduleName,
    label = 'matrix',
    security = {},
    env,
    timeout,
    vector = {},
  } = options;

  if (security.subprocessNoShell === false) {
    throw new Error(`${label}: subprocessNoShell MUST be true (shell spawn forbidden)`);
  }

  const line = serializeRequest(createRequestPayload(method, inputBytes, vector));

  const result = spawnSync(executable, args, {
    cwd,
    input: `${line}\n`,
    shell: false,
    maxBuffer: security.maxSubprocessBuffer ?? DEFAULT_MAX_BUFFER,
    timeout,
    env,
  });

  return parseSubprocessJsonResponse({
    stdout: result.stdout,
    stderr: result.stderr,
    status: result.status,
    moduleName,
    label: withVectorLabel(label, vector),
  });
}

/**
 * @param {{ stdout?: string | Buffer, stderr?: string | Buffer, status: number | null, moduleName: string, label: string }}
 */
export function parseSubprocessJsonResponse({ stdout, stderr, status, moduleName, label }) {
  if (status !== 0) {
    const stdoutText = boundedDiagnostic(stdout);
    const stderrText = boundedDiagnostic(stderr);
    throw new Error(
      [
        `${label} 子进程失败 (${status ?? 'unknown'})`,
        stdoutText && `stdout: ${stdoutText}`,
        stderrText && `stderr: ${stderrText}`,
      ]
        .filter(Boolean)
        .join('\n'),
    );
  }

  const stdoutText = decodeUtf8Strict(stdout, `${label} stdout`);
  const lines = stdoutText.split(/\r?\n/);
  if (lines.length === 2 && lines[1] === '') lines.pop();
  if (lines.length !== 1) {
    throw new Error(`${label} stdout 必须恰好包含一条 JSON-line 响应，实际 ${lines.length} 条`);
  }
  const responseLine = lines[0].trim();
  if (responseLine.length === 0) {
    throw new Error(`${label} stdout 不得为空`);
  }

  let payload;
  try {
    payload = JSON.parse(responseLine);
  } catch {
    throw new Error(`${label} 输出非 JSON: ${stdoutText.trim() || decodeUtf8Diagnostic(stderr).trim()}`);
  }
  return decodeResponsePayload(payload, moduleName, label);
}

/**
 * 创建持久子进程 invoker：sequential manifest 复用同一进程与 SDK 实例（对标 wasm adapter 缓存）。
 * @param {{
 *   executable: string,
 *   args?: string[],
 *   cwd: string,
 *   moduleName: string,
 *   label?: string,
 *   security?: { subprocessNoShell?: boolean, maxSubprocessBuffer?: number },
 *   env?: NodeJS.ProcessEnv,
 *   deadline?: number,
 *   startupReady?: boolean,
 * }} options
 */
export function createPersistentSubprocessJsonInvoker(options) {
  const {
    executable,
    args = [],
    cwd,
    moduleName,
    label = 'matrix',
    security = {},
    env,
    deadline,
    startupReady = false,
  } = options;
  const hasExplicitDeadline = Number.isFinite(deadline);

  if (security.subprocessNoShell === false) {
    throw new Error(`${label}: subprocessNoShell MUST be true (shell spawn forbidden)`);
  }

  const maxSubprocessBuffer = Number.isSafeInteger(security.maxSubprocessBuffer)
    && security.maxSubprocessBuffer > 0
    ? security.maxSubprocessBuffer
    : DEFAULT_MAX_BUFFER;

  const startupNonce = startupReady ? randomBytes(16).toString('hex') : null;
  const startupDeadline = Math.min(
    Date.now() + DEFAULT_STARTUP_READY_DEADLINE,
    hasExplicitDeadline ? deadline : Infinity,
  );
  const child = spawn(executable, startupReady
    ? [...args, `--matrix-startup-ready=${startupNonce}`]
    : args, {
    cwd,
    shell: false,
    stdio: ['pipe', 'pipe', 'pipe'],
    env,
  });

  let stdoutBuffer = Buffer.alloc(0);
  const stdoutDecoder = new TextDecoder('utf-8', { fatal: true });
  let stderrBuffer = Buffer.alloc(0);
  const stderrDecoder = new TextDecoder('utf-8', { fatal: true });
  /** @type {Array<{ resolve: (value: Uint8Array) => void, reject: (error: Error) => void }>} */
  const pending = [];
  let lifecycle = startupReady ? 'starting' : 'open';
  const startupWaiters = [];
  let startupTimer = null;
  let childClosed = false;
  let closePromise = null;
  let cleanupPromise = null;
  let cleanupResolve = null;
  let cleanupTimer = null;
  let cleanupResult = null;
  /** @type {Error | null} */
  let protocolError = null;
  let stdinCloseExpected = false;
  let childExited = false;
  let terminationState = 'idle';
  /** @type {Error | null} */
  let terminationError = null;
  let terminationScheduled = false;

  function finishStartup(error) {
    if (startupTimer) clearTimeout(startupTimer);
    startupTimer = null;
    for (const waiter of startupWaiters.splice(0)) {
      if (error) waiter.reject(error);
      else waiter.resolve();
    }
  }

  function finishCleanup() {
    if (!cleanupResolve || cleanupResult) return;
    if (!childClosed && terminationState !== 'fallback') {
      terminationState = 'failed';
    }
    cleanupResult = getCleanupSnapshot();
    const resolve = cleanupResolve;
    cleanupResolve = null;
    if (cleanupTimer) {
      clearTimeout(cleanupTimer);
      cleanupTimer = null;
    }
    resolve(cleanupResult);
  }

  function getCleanupSnapshot() {
    const snapshot = {
      state: childClosed ? 'closed' : 'cleanup-failed',
      childClosed,
      pending: pending.length,
      termination: terminationState,
    };
    if (terminationError) snapshot.terminationError = terminationError.message;
    return Object.freeze(snapshot);
  }

  function armCleanupTimer() {
    if (cleanupTimer || childClosed) return;
    cleanupTimer = setTimeout(() => {
      cleanupTimer = null;
      if (childClosed) return;
      if (terminationState === 'requested') {
        fallbackTerminate(new Error(`${label} taskkill 未确认 child close`));
        return;
      }
      finishCleanup();
    }, CLEANUP_KILL_GRACE);
  }

  function fallbackTerminate(error) {
    terminationError ??= error;
    if (childClosed) return;
    terminationState = 'fallback';
    try {
      if (!child.kill()) {
        terminationError ??= new Error(`${label} fallback kill 未能发起`);
      }
    } catch (killError) {
      terminationError ??= killError;
    }
    armCleanupTimer();
  }

  function terminateChild() {
    if (terminationState !== 'idle' || childClosed) return;
    terminationState = 'requested';
    armCleanupTimer();
    if (process.platform === 'win32' && child.pid) {
      let killer;
      try {
        killer = spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], {
          cwd,
          shell: false,
          stdio: 'ignore',
          windowsHide: true,
        });
        killer.once('error', fallbackTerminate);
        killer.once('close', (code, signal) => {
          if (childClosed || code === 0) return;
          fallbackTerminate(new Error(
            `${label} taskkill 失败 (${code ?? signal ?? 'unknown'})`,
          ));
        });
      } catch (error) {
        fallbackTerminate(error);
      }
    } else {
      try {
        if (!child.kill('SIGKILL')) {
          fallbackTerminate(new Error(`${label} 终止子进程失败`));
        }
      } catch (error) {
        fallbackTerminate(error);
      }
    }
  }

  function scheduleChildTermination() {
    if (terminationState !== 'idle' || terminationScheduled || childClosed) return;
    terminationScheduled = true;
    queueMicrotask(() => {
      terminationScheduled = false;
      terminateChild();
    });
  }

  function beginCleanup({ force = false } = {}) {
    if (childClosed) return Promise.resolve(cleanupResult ?? getCleanupSnapshot());
    lifecycle = lifecycle === 'open' || lifecycle === 'starting' ? 'closing' : lifecycle;
    if (!cleanupPromise) {
      cleanupPromise = new Promise((resolve) => {
        cleanupResolve = resolve;
      });
    }
    if (force) {
      scheduleChildTermination();
    } else if (!cleanupTimer) {
      const remaining = Number.isFinite(deadline)
        ? Math.max(1, deadline - Date.now())
        : DEFAULT_CLOSE_DEADLINE;
      cleanupTimer = setTimeout(() => {
        cleanupTimer = null;
        scheduleChildTermination();
      }, remaining);
    }
    return cleanupPromise;
  }

  function settleTerminal(error) {
    protocolError ??= error;
    lifecycle = lifecycle === 'open' || lifecycle === 'starting' ? 'closing' : lifecycle;
    finishStartup(protocolError);
    rejectAllPending(protocolError);
    return protocolError;
  }

  function failProtocol(error) {
    settleTerminal(error);
    beginCleanup({ force: true });
  }

  function createRequestDeadlineError(usesDefaultDeadline) {
    if (usesDefaultDeadline) {
      return new Error(
        `${label} 超过默认 persistent request deadline (${DEFAULT_PERSISTENT_REQUEST_DEADLINE}ms)：`
          + '父侧无法证明 read-end EOF，只能以 bounded request deadline fail-closed',
      );
    }
    return new Error(`${label} 超过全局 deadline`);
  }

  function createChildTerminationError(code, signal) {
    return new Error(
      [
        `${label} 持久子进程提前退出 (${code ?? signal ?? 'unknown'})`,
        decodeUtf8Diagnostic(stderrBuffer).trim(),
      ].filter(Boolean).join('\n'),
    );
  }

  if (startupReady) {
    startupTimer = setTimeout(() => {
      startupTimer = null;
      failProtocol(hasExplicitDeadline && Date.now() >= deadline
        ? createRequestDeadlineError(false)
        : new Error(`${label} startup 超过 ${DEFAULT_STARTUP_READY_DEADLINE}ms 就绪上限`));
    }, Math.max(1, startupDeadline - Date.now()));
  }

  function isReceiving() {
    return lifecycle === 'starting' || lifecycle === 'open';
  }

  child.stdout.on('data', (chunk) => {
    if (!isReceiving()) return;
    const chunkBuffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (stdoutBuffer.byteLength + chunkBuffer.byteLength > maxSubprocessBuffer) {
      failProtocol(new Error(
        `${label} stdout buffer 超过 ${maxSubprocessBuffer} UTF-8 byte 上限`,
      ));
      return;
    }
    try {
      stdoutDecoder.decode(chunkBuffer, { stream: true });
    } catch {
      failProtocol(new Error(`${label} stdout 包含非法 UTF-8`));
      return;
    }
    stdoutBuffer = Buffer.concat([stdoutBuffer, chunkBuffer]);
    flushResponseLines();
  });

  child.stderr.on('data', (chunk) => {
    if (!isReceiving()) return;
    const chunkBuffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (stderrBuffer.byteLength + chunkBuffer.byteLength > maxSubprocessBuffer) {
      failProtocol(new Error(
        `${label} stderr buffer 超过 ${maxSubprocessBuffer} UTF-8 byte 上限`,
      ));
      return;
    }
    try {
      stderrDecoder.decode(chunkBuffer, { stream: true });
    } catch {
      failProtocol(new Error(`${label} stderr 包含非法 UTF-8`));
      return;
    }
    stderrBuffer = Buffer.concat([stderrBuffer, chunkBuffer]);
  });

  child.stdin.on('error', (error) => {
    failProtocol(error);
  });

  child.stdin.on('close', () => {
    if (!isReceiving() || stdinCloseExpected || childExited
      || child.exitCode !== null || child.signalCode !== null) return;
    failProtocol(new Error(`${label} stdin 意外关闭`));
  });

  child.once('exit', (code, signal) => {
    childExited = true;
    if (startupReady && isReceiving()) failProtocol(createChildTerminationError(code, signal));
  });

  child.stdout.once('end', () => {
    if (startupReady && isReceiving()) failProtocol(new Error(`${label} stdout 提前 EOF`));
  });

  child.on('error', (error) => {
    // spawn/error 与 close 之间存在事件间隙，必须先锁存终止状态再处理后续 invoke。
    failProtocol(error);
  });

  child.on('close', (code) => {
    childClosed = true;
    const wasStarting = lifecycle === 'starting';
    lifecycle = 'closed';
    if (!protocolError) {
      try {
        stdoutDecoder.decode();
      } catch {
        settleTerminal(new Error(`${label} stdout 包含非法 UTF-8`));
      }
      try {
        stderrDecoder.decode();
      } catch {
        settleTerminal(new Error(`${label} stderr 包含非法 UTF-8`));
      }
    }
    if (wasStarting || pending.length > 0) {
      settleTerminal(protocolError ?? createChildTerminationError(code, null));
    }
    if (cleanupPromise) {
      cleanupResult = getCleanupSnapshot();
      const resolve = cleanupResolve;
      cleanupResolve = null;
      if (cleanupTimer) {
        clearTimeout(cleanupTimer);
        cleanupTimer = null;
      }
      resolve?.(cleanupResult);
    } else {
      cleanupResult = getCleanupSnapshot();
    }
  });

  function flushResponseLines() {
    const responses = [];
    let newlineIndex;
    while ((newlineIndex = stdoutBuffer.indexOf(0x0a)) >= 0) {
      if (newlineIndex > maxSubprocessBuffer) {
        failProtocol(new Error(
          `${label} stdout buffer 超过 ${maxSubprocessBuffer} UTF-8 byte 上限`,
        ));
        return;
      }
      let rawLine;
      try {
        rawLine = decodeUtf8Strict(
          stdoutBuffer.subarray(0, newlineIndex),
          `${label} stdout`,
        ).trim();
      } catch (error) {
        failProtocol(error);
        return;
      }
      stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
      if (!rawLine) {
        failProtocol(new Error(`${label} stdout 不得包含空 JSON-line`));
        return;
      }
      if (lifecycle === 'starting') {
        let frame;
        try {
          frame = JSON.parse(rawLine);
        } catch {
          failProtocol(new Error(`${label} startup ready 输出非 JSON`));
          return;
        }
        if (frame === null || typeof frame !== 'object' || Array.isArray(frame)
          || Object.keys(frame).length !== 4
          || frame.protocol !== STARTUP_READY_PROTOCOL || frame.version !== 1
          || frame.module !== moduleName || frame.nonce !== startupNonce) {
          failProtocol(new Error(`${label} startup ready 控制帧无效`));
          return;
        }
        if (hasExplicitDeadline && Date.now() >= deadline) {
          failProtocol(createRequestDeadlineError(false));
          return;
        }
        if (Date.now() >= startupDeadline) {
          failProtocol(new Error(`${label} startup 超过 ${DEFAULT_STARTUP_READY_DEADLINE}ms 就绪上限`));
          return;
        }
        lifecycle = 'open';
        finishStartup();
        continue;
      }
      if (responses.length >= pending.length) {
        failProtocol(new Error(`${label} 收到没有对应请求的 JSON-line 响应`));
        return;
      }
      try {
        responses.push({ value: parseResponseLine(rawLine, moduleName, label) });
      } catch (error) {
        if (error instanceof SubprocessBusinessError) {
          responses.push({ error });
          continue;
        }
        failProtocol(error);
        return;
      }
    }
    if (stdoutBuffer.byteLength > maxSubprocessBuffer) {
      failProtocol(new Error(
        `${label} stdout buffer 超过 ${maxSubprocessBuffer} UTF-8 byte 上限`,
      ));
      return;
    }
    for (const response of responses) {
      const waiter = pending.shift();
      if (response.error) waiter?.reject(response.error);
      else waiter?.resolve(response.value);
    }
  }

  function rejectAllPending(error) {
    while (pending.length > 0) {
      pending.shift()?.reject(error);
    }
  }

  function rollbackPending(waiter) {
    const index = pending.indexOf(waiter);
    if (index >= 0) pending.splice(index, 1);
  }

  return {
    invoke: function invoke(method, inputBytes, vector = {}) {
      if (protocolError) return Promise.reject(protocolError);
      if (lifecycle === 'starting') {
        return new Promise((resolve, reject) => startupWaiters.push({ resolve, reject }))
          .then(() => invoke(method, inputBytes, vector));
      }
      if (lifecycle !== 'open') {
        return Promise.reject(new Error(`${label} 持久子进程已关闭`));
      }
      const requestDeadline = hasExplicitDeadline
        ? deadline
        : Date.now() + DEFAULT_PERSISTENT_REQUEST_DEADLINE;
      if (requestDeadline - Date.now() <= 0) {
        const error = createRequestDeadlineError(!hasExplicitDeadline);
        failProtocol(error);
        return Promise.reject(error);
      }
      let line;
      try {
        line = serializeRequest(createRequestPayload(method, inputBytes, vector));
      } catch (error) {
        return Promise.reject(error);
      }
      return new Promise((resolve, reject) => {
        let timer = null;
        let deadlineCheck = null;
        const clearDeadline = () => {
          if (timer) clearTimeout(timer);
          if (deadlineCheck) clearImmediate(deadlineCheck);
          timer = null;
          deadlineCheck = null;
        };
        const waiter = {
          resolve: (value) => {
            if (settled) return;
            settled = true;
            clearDeadline();
            resolve(value);
          },
          reject: (error) => {
            if (settled) return;
            settled = true;
            clearDeadline();
            reject(error);
          },
        };
        let settled = false;
        pending.push(waiter);
        if (Number.isFinite(requestDeadline)) {
          const remaining = requestDeadline - Date.now();
          timer = setTimeout(() => {
            timer = null;
            // timer 可能因宿主同步工作晚触发；先让已就绪的 stdout poll 一轮，再判定真实超时。
            deadlineCheck = setImmediate(() => {
              deadlineCheck = null;
              if (settled) return;
              const error = createRequestDeadlineError(!hasExplicitDeadline);
              failProtocol(error);
            });
          }, remaining);
        }
        const rollbackWrite = (error) => {
          if (error) {
            rollbackPending(waiter);
            waiter.reject(error);
            failProtocol(error);
          }
        };
        try {
          child.stdin.write(`${line}\n`, rollbackWrite);
        } catch (error) {
          rollbackWrite(error);
        }
      });
    },
    async close() {
      if (closePromise) return closePromise;
      if (childClosed) return cleanupResult ?? getCleanupSnapshot();
      const closeError = new Error(`${label} 持久子进程已关闭`);
      if (lifecycle === 'starting') {
        settleTerminal(closeError);
        closePromise = beginCleanup({ force: true });
        return closePromise;
      }
      if (lifecycle === 'open') {
        lifecycle = 'closing';
        stdinCloseExpected = true;
        rejectAllPending(closeError);
        closePromise = beginCleanup();
        try {
          child.stdin.end((error) => {
            if (error) failProtocol(error);
          });
        } catch (error) {
          failProtocol(error);
        }
      } else {
        closePromise = beginCleanup({ force: true });
      }
      return closePromise;
    },
  };
}

/**
 * @param {string} line
 * @param {string} moduleName
 * @param {string} label
 */
function parseResponseLine(line, moduleName, label) {
  let payload;
  try {
    payload = JSON.parse(line);
  } catch {
    throw new Error(`${label} 输出非 JSON: ${line}`);
  }

  return decodeResponsePayload(payload, moduleName, label);
}

function toBuffer(value) {
  if (value == null) return Buffer.alloc(0);
  return Buffer.isBuffer(value) ? value : Buffer.from(String(value), 'utf8');
}

function decodeUtf8Strict(value, label) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(toBuffer(value));
  } catch {
    throw new Error(`${label} 包含非法 UTF-8`);
  }
}

function decodeUtf8Diagnostic(value) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(toBuffer(value));
  } catch {
    return 'stderr 包含非法 UTF-8';
  }
}

function boundedDiagnostic(value) {
  const text = decodeUtf8Diagnostic(value).trim();
  if (text.length <= MAX_FAILURE_DIAGNOSTIC_CHARS) return text;
  return `${text.slice(0, MAX_FAILURE_DIAGNOSTIC_CHARS)}…[truncated]`;
}

function withVectorLabel(label, vector) {
  const id = vector?.id;
  if (typeof id !== 'string' || id.trim() === '') return label;
  return `${label} vector=${id}`;
}

function decodeResponsePayload(response, moduleName, label) {
  const decoded = decodeTypedValue(response);
  if (decoded == null || typeof decoded !== 'object' || Array.isArray(decoded)) {
    throw new Error(`${label} 响应异常: ${JSON.stringify(response)}`);
  }

  if (decoded.ok === false) {
    const details = decoded.error;
    const keys = Object.keys(decoded);
    if (keys.length !== 2
      || !Object.hasOwn(decoded, 'ok')
      || !Object.hasOwn(decoded, 'error')
      || !isBusinessErrorDetails(details)) {
      throw new Error(`${label} 响应异常: ${JSON.stringify(response)}`);
    }
    throw new SubprocessBusinessError(details, moduleName);
  }

  if (decoded.ok === true) {
    const keys = Object.keys(decoded);
    const payloadKeys = ['value', 'json', 'bytes'].filter((key) => Object.hasOwn(decoded, key));
    if (keys.length !== 2 || !Object.hasOwn(decoded, 'ok') || payloadKeys.length !== 1) {
      throw new Error(`${label} 响应异常: ${JSON.stringify(response)}`);
    }
    if (payloadKeys[0] === 'value') return decoded.value;
    if (payloadKeys[0] === 'json') return decoded.json;
    if (typeof decoded.bytes === 'string') return hexToBytes(decoded.bytes);
  }
  throw new Error(`${label} 响应异常: ${JSON.stringify(response)}`);
}

function isBusinessErrorDetails(details) {
  return details != null
    && typeof details === 'object'
    && !Array.isArray(details)
    && Object.keys(details).every((key) => ['code', 'name', 'module', 'message'].includes(key))
    && Object.hasOwn(details, 'code')
    && Object.hasOwn(details, 'name')
    && Number.isInteger(details.code)
    && typeof details.name === 'string'
    && details.name.length > 0
    && (details.module === undefined || typeof details.module === 'string')
    && (details.message === undefined || typeof details.message === 'string');
}

function createRequestPayload(method, inputBytes, vector = {}) {
  const extra = {};
  if (vector?.context) {
    extra.context = normalizePermissionContext(vector.context);
  }
  if (vector?.lifecycle) {
    extra.lifecycle = vector.lifecycle;
  }
  if (isTypedArgsInput(inputBytes)) {
    return {
      method,
      inputKind: TYPED_ARGS_KIND,
      argNames: inputBytes.names,
      args: inputBytes.values.map((value, index) => encodeMatrixJsonValue(
        value,
        inputBytes.descriptors?.[index],
        inputBytes.namedTypes,
      )),
      ...extra,
    };
  }

  return {
    method,
    input: bytesToHex(inputBytes),
    ...extra,
  };
}

function serializeRequest(taggedRequest) {
  // 常量保留在发送路径，确保所有子进程复用同一 tagged JSON-line v2 定义。
  assertJsonLineV2Protocol();
  return JSON.stringify(encodeMatrixJsonValue(taggedRequest));
}

function assertJsonLineV2Protocol() {
  if (JSON_LINE_PROTOCOL_V2 !== 'ofsl.matrix.jsonLine.v2' || JSON_LINE_TYPED_TAGS.length !== 3) {
    throw new Error('JSON-line 传输协议版本配置无效');
  }
}

function normalizePermissionContext(context) {
  if (typeof context?.rawJson === 'string') {
    return context;
  }
  return {
    ...context,
    permissions: JSON.parse(resolveFilesystemPermissionPayload(context)),
  };
}

function encodeMatrixJsonValue(value, descriptor, namedTypes = {}) {
  const logicalType = resolveMatrixLogicalType(descriptor, namedTypes);
  if (typeof value === 'bigint') {
    if (logicalType?.type === 'uint64') return { $ofslU64: value.toString() };
    if (logicalType?.type === 'int64') return { $ofslI64: value.toString() };
    throw new Error('BigInt matrix transport 缺少显式 int64/uint64 descriptor');
  }
  if (typeof value === 'string') return value;
  if (value instanceof Uint8Array) {
    return { $ofslBytesHex: bytesToHex(value) };
  }
  if (value instanceof ArrayBuffer) {
    return { $ofslBytesHex: bytesToHex(new Uint8Array(value)) };
  }
  if (ArrayBuffer.isView(value)) {
    return { $ofslBytesHex: bytesToHex(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)) };
  }
  if (Array.isArray(value)) {
    const itemDescriptor = logicalType?.items ?? logicalType?.item;
    return value.map((item) => encodeMatrixJsonValue(item, itemDescriptor, namedTypes));
  }
  if (value != null && typeof value === 'object') {
    const fields = Array.isArray(logicalType?.fields)
      ? new Map(logicalType.fields.map((field) => [field.name, field.type]))
      : null;
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, encodeMatrixJsonValue(
        item,
        fields?.get(key) ?? logicalType?.values ?? logicalType?.value,
        namedTypes,
      )]),
    );
  }
  return value;
}

function resolveMatrixLogicalType(descriptor, namedTypes) {
  let current = descriptor;
  const visited = new Set();
  while (current != null && typeof current === 'object' && typeof current.type === 'string') {
    if (current.type === 'optional') {
      current = current.item;
      continue;
    }
    const namedType = namedTypes?.[current.type];
    if (namedType?.kind === 'alias') {
      if (visited.has(current.type)) {
        throw new Error(`matrix typed descriptor 存在循环 named alias 引用: ${current.type}`);
      }
      visited.add(current.type);
      current = namedType.target;
      continue;
    }
    if (namedType?.kind !== 'struct') return current;
    if (visited.has(current.type)) {
      throw new Error(`matrix typed descriptor 存在循环 named struct 引用: ${current.type}`);
    }
    visited.add(current.type);
    current = namedType;
  }
  return current;
}
