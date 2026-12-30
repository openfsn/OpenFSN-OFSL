// @aiep ofsl-cross-module-plan-0006-canonical-context-c-abi-cutover#feature/consumer-migration
// OFSL deferred 宿主编排：只驱动既有 C ABI 生命周期，不承载模块业务语义。

import type {
  OfslDeferredDispatcher,
  OfslDeferredRequestTakeResult,
  OfslHandle,
  OfslWasmCallInput,
} from './runtimeTypes.js';

export interface DeferredRuntimeWasmTarget {
  readonly deferredDispatcher: OfslDeferredDispatcher | null;
  callNoHandle(functionExportName: string, inputs?: unknown[], resultKind?: unknown, options?: unknown): Promise<unknown>;
  callDeferredRequestTake(functionExportName: string, operation: OfslHandle): Promise<OfslDeferredRequestTakeResult>;
  callBytesVector(functionExportName: string, handle: OfslHandle, inputs: Uint8Array[]): Promise<Uint8Array>;
  destroyHandle(destroyExportName: string, handle: OfslHandle): Promise<void>;
}

export interface RunDeferredOptions {
  startExportName: string;
  inputs?: OfslWasmCallInput[];
  dispatcher?: OfslDeferredDispatcher | null;
  resultKind?: string;
  timeoutMs?: number;
}

interface DeferredStartReservation {
  startExportName: string;
  reservations: Set<DeferredStartReservation>;
  reservationsByStart: Map<string, Set<DeferredStartReservation>>;
  scopeKey: string | null;
  active: boolean;
  entries: Set<SharedDeferredCompletionEntry>;
}

interface SharedDeferredParticipant {
  operation: OfslHandle;
  wasm: DeferredRuntimeWasmTarget;
  active: boolean;
}

interface SharedDeferredCompletionEntry {
  key: string;
  startExportName: string;
  scope: OfslDeferredRequestTakeResult['scope'];
  completions: Map<string, SharedDeferredCompletionEntry>;
  participants: Set<SharedDeferredParticipant>;
  reservations: Set<DeferredStartReservation>;
  dispatch: () => Promise<{ output: Uint8Array; status: number }>;
  complete: (
    entry: SharedDeferredCompletionEntry,
    participant: SharedDeferredParticipant,
    result: { output: Uint8Array; status: number },
  ) => Promise<void>;
  makeError: (code: number, name: string, message: string) => Error;
  promise: Promise<void>;
  resolvePromise: () => void;
  rejectPromise: (error: unknown) => void;
  response: { output: Uint8Array; status: number } | null;
  responseReady: boolean;
  dispatchStarted: boolean;
  completeStarted: boolean;
  coreCompleted: boolean;
  completionSettled: boolean;
  acceptingReservations: boolean;
  abandoned: boolean;
}

const OFSN_OK = 0;
const DEFAULT_TIMEOUT_MS = 30000;
const CLEANUP_GRACE_MS = 50;
const sharedDeferredCompletions = new WeakMap<object, Map<string, SharedDeferredCompletionEntry>>();
const deferredStartReservations = new WeakMap<object, Map<string, Set<DeferredStartReservation>>>();

export async function runDeferred(
  wasm: DeferredRuntimeWasmTarget,
  {
    startExportName,
    inputs = [],
    dispatcher,
    resultKind = 'bytes',
    timeoutMs = DEFAULT_TIMEOUT_MS,
  }: RunDeferredOptions,
  makeError: (code: number, name: string, message: string) => Error = defaultDeferredError,
  sharedInstance: object = wasm,
): Promise<Uint8Array> {
  const resolvedDispatcher = dispatcher ?? wasm?.deferredDispatcher;
  const requestTakeExportName = startExportName.replace(/_start$/u, '_request_take');
  const completeExportName = startExportName.replace(/_start$/u, '_complete');
  const pollExportName = startExportName.replace(/_start$/u, '_poll');
  const resultExportName = startExportName.replace(/_start$/u, '_take');
  const cancelExportName = startExportName.replace(/_start$/u, '_cancel');
  const closeExportName = startExportName.replace(/_start$/u, '_destroy');
  const deadline = Date.now() + normalizeTimeout(timeoutMs);
  const startReservation = reserveDeferredStart(sharedInstance, startExportName);
  let timeoutError: Error | undefined;
  let rawOperation: OfslHandle | null = null;
  let completed = false;
  let timedOut = false;
  let cleanupPromise: Promise<unknown> | null = null;
  let sharedCompletionEntry: SharedDeferredCompletionEntry | null = null;
  let sharedCompletionParticipant: SharedDeferredParticipant | null = null;

  const getTimeoutError = (): Error => {
    if (!timeoutError) timeoutError = makeError(-7, 'OFSN_ERR_BUSY', 'deferred operation timed out');
    return timeoutError;
  };
  const takeCompletedOperation = (): Promise<Uint8Array> => {
    completed = true;
    void resultKind;
    return awaitWithinDeadline(
      () => wasm.callBytesVector(resultExportName, rawOperation!, []),
      deadline,
      getTimeoutError,
    );
  };
  const cleanupOperation = (forceCancel: boolean): Promise<unknown> => {
    if (!isOperationHandle(rawOperation)) return Promise.resolve();
    if (cleanupPromise) return cleanupPromise;

    const calls: Array<Promise<unknown>> = [];
    if (forceCancel || !completed) {
      calls.push(invokeCleanupCall(() => wasm.callNoHandle(cancelExportName, [rawOperation], 'void')));
    }
    // WHY：超时路径不能等待 cancel 的迟到 promise，destroy 必须立即发出以封闭句柄生命周期。
    calls.push(invokeCleanupCall(() => wasm.destroyHandle(closeExportName, rawOperation!)));
    cleanupPromise = Promise.race([
      Promise.allSettled(calls),
      new Promise((resolve) => setTimeout(resolve, CLEANUP_GRACE_MS)),
    ]);
    return cleanupPromise;
  };
  const cleanupLateStart = (lateOperation: unknown): void => {
    if (!isOperationHandle(lateOperation)) return;
    rawOperation = lateOperation;
    timedOut = true;
    void cleanupOperation(true);
  };

  try {
    rawOperation = await awaitWithinDeadline(
      () => wasm.callNoHandle(startExportName, inputs, { kind: 'resource' }) as Promise<OfslHandle>,
      deadline,
      getTimeoutError,
      cleanupLateStart,
    );
    if (!isOperationHandle(rawOperation)) {
      throw makeError(-999, 'OFSN_ERR_INTERNAL', 'deferred operation start returned no handle');
    }

    const initialState = (await awaitWithinDeadline(
      () => wasm.callNoHandle(pollExportName, [rawOperation], {
        outputs: [{ name: 'state', kind: 'int32' }],
      }),
      deadline,
      getTimeoutError,
    )) as { state: unknown };
    if (Number(initialState.state) !== 0) {
      return await takeCompletedOperation();
    }
    if (typeof resolvedDispatcher !== 'function') {
      throw new TypeError('deferred dispatcher must be registered before the operation starts');
    }

    let request: OfslDeferredRequestTakeResult;
    try {
      request = await awaitWithinDeadline(
        () => wasm.callDeferredRequestTake(requestTakeExportName, rawOperation!),
        deadline,
        getTimeoutError,
      );
    } catch (error) {
      if ((error as { name?: string } | null)?.name !== 'OFSN_ERR_INVALID_ARG') throw error;
      const terminalState = (await awaitWithinDeadline(
        () => wasm.callNoHandle(pollExportName, [rawOperation], {
          outputs: [{ name: 'state', kind: 'int32' }],
        }),
        deadline,
        getTimeoutError,
      )) as { state: unknown };
      if (Number(terminalState.state) === 0) throw error;
      return await takeCompletedOperation();
    }
    const sharedCompletion = joinSharedDeferredCompletion(
      sharedInstance,
      startExportName,
      request.scope,
      rawOperation,
      wasm,
      startReservation,
      async () => {
        const response = await resolvedDispatcher(request.requestBytes, request.scope);
        const output = response instanceof Uint8Array ? response : response?.output;
        const status = response instanceof Uint8Array ? OFSN_OK : Number(response?.status ?? OFSN_OK);
        if (!(output instanceof Uint8Array)) {
          throw new TypeError('deferred dispatcher must return Uint8Array or { output, status }');
        }
        return { output, status };
      },
      async (entry, participant, result) => {
        await participant.wasm.callNoHandle(completeExportName, [
          participant.operation,
          entry.scope.ownerToken,
          entry.scope.generation,
          entry.scope.requestToken,
          entry.scope.causalToken,
          result.output,
          result.status,
        ], 'void');
      },
      makeError,
    );
    sharedCompletionEntry = sharedCompletion.entry;
    sharedCompletionParticipant = sharedCompletion.participant;
    await awaitWithinDeadline(
      () => sharedCompletion.promise,
      deadline,
      getTimeoutError,
    );
    completed = true;

    // WHY：sharedCompletion.promise 已在 Core 完成 complete，常规路径首轮即非 PENDING；
    // 若宿主机异步桥延迟，首次允许微任务重检，此后必须让渡宏任务以确保 I/O、Timer 与 Worker 宏任务绝不被微任务自旋饿死。
    let pendingPolls = 0;
    while (true) {
      const state = (await awaitWithinDeadline(
        () => wasm.callNoHandle(pollExportName, [rawOperation], {
          outputs: [{ name: 'state', kind: 'int32' }],
        }),
        deadline,
        getTimeoutError,
      )) as { state: unknown };
      if (Number(state.state) !== 0) break;
      pendingPolls += 1;
      await awaitWithinDeadline(
        () => yieldDeferredPollTurn(pendingPolls),
        deadline,
        getTimeoutError,
      );
    }
    // resultKind 当前仅由生成层声明，bytes carrier 已是唯一既有边界转换；不在 runtime 增加第二套转换。
    void resultKind;
    return await awaitWithinDeadline(
      () => wasm.callBytesVector(resultExportName, rawOperation!, []),
      deadline,
      getTimeoutError,
    );
  } catch (error) {
    if (error === timeoutError) timedOut = true;
    throw error;
  } finally {
    releaseDeferredStartReservation(startReservation);
    leaveSharedDeferredCompletion(sharedCompletionEntry, sharedCompletionParticipant);
    if (isOperationHandle(rawOperation)) {
      await cleanupOperation(timedOut || !completed);
    }
  }
}

function reserveDeferredStart(sharedInstance: object, startExportName: string): DeferredStartReservation {
  let reservationsByStart = deferredStartReservations.get(sharedInstance);
  if (!reservationsByStart) {
    reservationsByStart = new Map();
    deferredStartReservations.set(sharedInstance, reservationsByStart);
  }
  let reservations = reservationsByStart.get(startExportName);
  if (!reservations) {
    reservations = new Set();
    reservationsByStart.set(startExportName, reservations);
  }
  const reservation: DeferredStartReservation = {
    startExportName,
    reservations,
    reservationsByStart,
    scopeKey: null,
    active: true,
    entries: new Set(),
  };
  reservations.add(reservation);

  // WHY：scope 尚不可用时只登记候选；Core 结果返回后必须按真实 scope 精确归属。
  const completions = sharedDeferredCompletions.get(sharedInstance);
  if (completions) {
    for (const entry of completions.values()) {
      if (entry.startExportName === startExportName && entry.acceptingReservations && !entry.coreCompleted) {
        attachDeferredStartReservation(entry, reservation);
      }
    }
  }
  return reservation;
}

function releaseDeferredStartReservation(reservation: DeferredStartReservation): void {
  if (!reservation?.active) return;
  reservation.active = false;
  for (const entry of [...reservation.entries]) {
    detachDeferredStartReservation(entry, reservation);
    maybeRetireSharedDeferredCompletion(entry);
  }
  reservation.reservations.delete(reservation);
  if (reservation.reservations.size === 0
      && reservation.reservationsByStart.get(reservation.startExportName) === reservation.reservations) {
    reservation.reservationsByStart.delete(reservation.startExportName);
  }
}

function joinSharedDeferredCompletion(
  sharedInstance: object,
  startExportName: string,
  scope: OfslDeferredRequestTakeResult['scope'],
  operation: OfslHandle,
  wasm: DeferredRuntimeWasmTarget,
  reservation: DeferredStartReservation,
  dispatch: () => Promise<{ output: Uint8Array; status: number }>,
  complete: SharedDeferredCompletionEntry['complete'],
  makeError: (code: number, name: string, message: string) => Error,
) {
  let completions = sharedDeferredCompletions.get(sharedInstance);
  if (!completions) {
    completions = new Map();
    sharedDeferredCompletions.set(sharedInstance, completions);
  }
  const key = `${startExportName}:${scope.ownerToken}:${scope.generation}:${scope.requestToken}:${scope.causalToken}`;
  let entry = completions.get(key);
  if (!entry) {
    entry = createSharedDeferredCompletion(completions, startExportName, key, scope, dispatch, complete, makeError);
    completions.set(key, entry);
    const reservations = deferredStartReservations.get(sharedInstance)?.get(startExportName);
    if (reservations) {
      for (const candidate of reservations) {
        if (candidate.scopeKey === null || candidate.scopeKey === key) {
          attachDeferredStartReservation(entry, candidate);
        }
      }
    }
  }
  bindDeferredStartReservation(reservation, key);
  attachDeferredStartReservation(entry, reservation);
  const participant: SharedDeferredParticipant = { operation, wasm, active: true };
  entry.participants.add(participant);
  startSharedDeferredDispatch(entry);
  tryCompleteSharedDeferredCompletion(entry);
  return { entry, participant, promise: entry.promise };
}

function createSharedDeferredCompletion(
  completions: Map<string, SharedDeferredCompletionEntry>,
  startExportName: string,
  key: string,
  scope: OfslDeferredRequestTakeResult['scope'],
  dispatch: () => Promise<{ output: Uint8Array; status: number }>,
  complete: SharedDeferredCompletionEntry['complete'],
  makeError: (code: number, name: string, message: string) => Error,
): SharedDeferredCompletionEntry {
  let resolvePromise!: () => void;
  let rejectPromise!: (error: unknown) => void;
  const promise = new Promise<void>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  const entry: SharedDeferredCompletionEntry = {
    key,
    startExportName,
    scope,
    completions,
    participants: new Set(),
    reservations: new Set(),
    dispatch,
    complete,
    makeError,
    promise,
    resolvePromise,
    rejectPromise,
    response: null,
    responseReady: false,
    dispatchStarted: false,
    completeStarted: false,
    coreCompleted: false,
    completionSettled: false,
    acceptingReservations: true,
    abandoned: false,
  };
  promise.then(
    () => settleSharedDeferredCompletion(entry),
    () => settleSharedDeferredCompletion(entry),
  );
  return entry;
}

function attachDeferredStartReservation(entry: SharedDeferredCompletionEntry, reservation: DeferredStartReservation): void {
  if (!reservation?.active || (reservation.scopeKey !== null && reservation.scopeKey !== entry.key)) return;
  entry.reservations.add(reservation);
  reservation.entries.add(entry);
}

function detachDeferredStartReservation(entry: SharedDeferredCompletionEntry, reservation: DeferredStartReservation): void {
  entry.reservations.delete(reservation);
  reservation.entries.delete(entry);
}

function bindDeferredStartReservation(reservation: DeferredStartReservation, key: string): void {
  if (!reservation?.active) return;
  reservation.scopeKey = key;
  for (const entry of [...reservation.entries]) {
    if (entry.key === key) continue;
    detachDeferredStartReservation(entry, reservation);
    maybeRetireSharedDeferredCompletion(entry);
  }
}

function startSharedDeferredDispatch(entry: SharedDeferredCompletionEntry): void {
  if (entry.dispatchStarted || entry.abandoned) return;
  entry.dispatchStarted = true;
  Promise.resolve().then(entry.dispatch).then(
    (response) => {
      if (entry.abandoned) return;
      entry.response = hasActiveSharedDeferredParticipant(entry)
        ? response
        : hasDeferredStartReservation(entry)
          ? { ...response, output: new Uint8Array(response.output) }
          : null;
      if (entry.response === null) {
        abandonSharedDeferredCompletion(entry);
        return;
      }
      entry.responseReady = true;
      tryCompleteSharedDeferredCompletion(entry);
    },
    (error) => {
      if (!entry.abandoned) entry.rejectPromise(error);
    },
  ).catch((error) => {
    if (!entry.abandoned) entry.rejectPromise(error);
  });
}

function tryCompleteSharedDeferredCompletion(entry: SharedDeferredCompletionEntry): void {
  if (entry.abandoned || entry.coreCompleted || entry.completionSettled
      || entry.completeStarted || !entry.responseReady || !entry.response) return;
  const participant = [...entry.participants].find((candidate) => candidate.active);
  if (!participant) {
    if (!hasDeferredStartReservation(entry)) abandonSharedDeferredCompletion(entry);
    return;
  }
  entry.completeStarted = true;
  let completion: Promise<void>;
  try {
    // WHY：当前 Core 立即消费输入 bytes；迟到 waiter 的缓存分支已单独复制响应。
    completion = entry.complete(entry, participant, entry.response);
  } catch (error) {
    entry.completeStarted = false;
    entry.rejectPromise(error);
    return;
  }
  Promise.resolve(completion).then(
    () => {
      entry.completeStarted = false;
      entry.coreCompleted = true;
      entry.acceptingReservations = false;
      entry.resolvePromise();
    },
    (error) => {
      entry.completeStarted = false;
      entry.rejectPromise(error);
    },
  );
}

function leaveSharedDeferredCompletion(
  entry: SharedDeferredCompletionEntry | null,
  participant: SharedDeferredParticipant | null,
): void {
  if (!entry || !participant || !participant.active) return;
  participant.active = false;
  entry.participants.delete(participant);
  maybeRetireSharedDeferredCompletion(entry);
}

function settleSharedDeferredCompletion(entry: SharedDeferredCompletionEntry): void {
  entry.completionSettled = true;
  maybeRetireSharedDeferredCompletion(entry);
}

function hasDeferredStartReservation(entry: SharedDeferredCompletionEntry): boolean {
  for (const reservation of entry.reservations) {
    if (reservation.active && (reservation.scopeKey === null || reservation.scopeKey === entry.key)) return true;
  }
  return false;
}

function hasActiveSharedDeferredParticipant(entry: SharedDeferredCompletionEntry): boolean {
  return [...entry.participants].some((participant) => participant.active);
}

function maybeRetireSharedDeferredCompletion(entry: SharedDeferredCompletionEntry): void {
  if (hasActiveSharedDeferredParticipant(entry) || hasDeferredStartReservation(entry) || entry.completeStarted) return;
  entry.acceptingReservations = false;
  if (!entry.completionSettled) abandonSharedDeferredCompletion(entry);
  else if (entry.completions.get(entry.key) === entry) entry.completions.delete(entry.key);
}

function abandonSharedDeferredCompletion(entry: SharedDeferredCompletionEntry): void {
  if (entry.abandoned) return;
  entry.abandoned = true;
  entry.acceptingReservations = false;
  if (entry.completions.get(entry.key) === entry) entry.completions.delete(entry.key);
  entry.rejectPromise(entry.makeError(-7, 'OFSN_ERR_BUSY', '没有仍有效的 deferred 等待者'));
}

function awaitWithinDeadline<T>(
  operation: () => T | Promise<T>,
  deadline: number,
  timeoutFactory: () => Error,
  onLateSettle?: (value: T | undefined, error: unknown) => void,
): Promise<T> {
  const pending = Promise.resolve().then(operation);
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const lateSettle = (value: T | undefined, error: unknown): void => {
      if (!onLateSettle) return;
      try {
        Promise.resolve(onLateSettle(value, error)).catch(() => {});
      } catch {
        // 迟到清理不得覆盖原始超时或回调错误。
      }
    };
    const finish = (isResolve: boolean, value: unknown): void => {
      if (timedOut) {
        lateSettle(isResolve ? (value as T) : undefined, isResolve ? undefined : value);
        return;
      }
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      if (isResolve) resolve(value as T);
      else reject(value);
    };
    pending.then(
      (value) => finish(true, value),
      (error) => finish(false, error),
    );
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      timedOut = true;
      reject(timeoutFactory());
      return;
    }
    timer = setTimeout(() => {
      if (settled) return;
      timedOut = true;
      settled = true;
      reject(timeoutFactory());
    }, remaining);
  });
}

function invokeCleanupCall(operation: () => unknown): Promise<unknown> {
  try {
    return Promise.resolve(operation()).catch(() => undefined);
  } catch {
    return Promise.resolve();
  }
}

function isOperationHandle(value: unknown): value is OfslHandle {
  return value !== null && value !== undefined && value !== 0 && value !== 0n;
}

function defaultDeferredError(code: number, name: string, message: string): Error {
  const error = new Error(message);
  return Object.assign(error, { code, name });
}

function normalizeTimeout(timeoutMs: unknown): number {
  if (typeof timeoutMs !== 'number' || !Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) return DEFAULT_TIMEOUT_MS;
  return timeoutMs;
}

// 首次 PENDING 允许单拍微任务重检；持续 PENDING 必须让渡真实宏任务，防止饿死宿主事件循环与 deadline 定时器。
function yieldDeferredPollTurn(pendingPolls: number): Promise<void> {
  if (pendingPolls <= 1) {
    return Promise.resolve();
  }
  const host = globalThis as {
    setImmediate?: (callback: () => void) => unknown;
    MessageChannel?: new () => {
      port1: { onmessage: (() => void) | null; close(): void };
      port2: { postMessage(value: unknown): void; close(): void };
    };
  };
  if (typeof host.setImmediate === 'function') {
    return new Promise<void>((resolve) => {
      host.setImmediate!(() => resolve());
    });
  }
  if (typeof host.MessageChannel === 'function') {
    return new Promise<void>((resolve) => {
      const channel = new host.MessageChannel!();
      channel.port1.onmessage = () => {
        channel.port1.close();
        channel.port2.close();
        resolve();
      };
      channel.port2.postMessage(undefined);
    });
  }
  const backoffMs = Math.min(16, 1 << Math.min(pendingPolls - 2, 4));
  return new Promise<void>((resolve) => {
    setTimeout(resolve, backoffMs);
  });
}
